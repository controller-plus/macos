// A WebRTC peer link between a phone and a game, signaled through any existing channel.
//
// The phone always offers and the game always answers. Two pre-negotiated data channels carry
// the traffic: "input" is unordered with no retransmits (binary input, ping and pong, where a
// late packet is worthless) and "control" is ordered and reliable (JSON such as feedback).
// Routes are read from the selected ICE candidate pair:
//   lan  - both ends on the same local network
//   p2p  - direct across the internet
//   turn - through a TURN relay
// Works in browsers and anywhere an RTCPeerConnection implementation is supplied
// (for example node-datachannel's polyfill in Node).

import { SendQueue, sendBounded, priorityFrame, priorityBinary } from "./output.mjs";

const PRIVATE_V4 = /^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/;
const localAddress = (address = "") =>
  address.endsWith(".local") || PRIVATE_V4.test(address) || /^(fe80:|fc|fd|::1$)/i.test(address);

/** Classifies a selected candidate pair from getStats into lan, p2p or turn. */
export function classifyRoute(local, remote) {
  if (!local || !remote) return null;
  if (local.candidateType === "relay" || remote.candidateType === "relay") return "turn";
  // Browsers blank candidate addresses in stats and hide host addresses behind mDNS names
  // that only resolve on the local link, so a host-to-host pair means the same network. Where
  // an address is visible, a private one means the same.
  const address = (c) => c.address || c.ip || "";
  if (local.candidateType === "host" && remote.candidateType === "host") return "lan";
  return localAddress(address(remote)) ? "lan" : "p2p";
}

/** Reads the selected candidate pair from an RTCStatsReport-like map. */
export function selectedPair(report) {
  const stats = new Map();
  report.forEach((value, key) => stats.set(key, value));
  let pair = null;
  for (const s of stats.values())
    if (s.type === "transport" && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId);
  if (!pair)
    for (const s of stats.values())
      if (s.type === "candidate-pair" && (s.selected || (s.nominated && s.state === "succeeded"))) pair = s;
  if (!pair) return null;
  const local = stats.get(pair.localCandidateId), remote = stats.get(pair.remoteCandidateId);
  return {
    route: classifyRoute(local, remote),
    local: local ? { type: local.candidateType, protocol: local.protocol, relayProtocol: local.relayProtocol } : null,
    remote: remote ? { type: remote.candidateType, protocol: remote.protocol } : null,
    roundTripMs: Number.isFinite(pair.currentRoundTripTime) ? pair.currentRoundTripTime * 1000 : null,
    bytesSent: pair.bytesSent ?? null,
    bytesReceived: pair.bytesReceived ?? null,
  };
}

const MAX_SIGNAL_BYTES = 6000;
// End-to-end capabilities in offer/answer data, independent of the relay's feature allowlist.
export const PEER_EXTENSIONS = Object.freeze(["path-handoff"]);

/** Validates signaling data from the other side before it reaches the peer connection. */
export function validSignal(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  let size = 0;
  try {
    size = JSON.stringify(data).length;
  } catch {
    return false;
  }
  if (size > MAX_SIGNAL_BYTES) return false;
  if (data.description) {
    if (data.extensions !== undefined && (!Array.isArray(data.extensions) || data.extensions.length > 16 ||
        data.extensions.some(name => typeof name !== "string" || name.length > 48))) return false;
    return ["offer", "answer"].includes(data.description.type) && typeof data.description.sdp === "string";
  }
  if (data.candidate)
    return typeof data.candidate.candidate === "string" && data.candidate.candidate.length < 512;
  return data.bye === true;
}

export class PeerLink {
  constructor({
    role,
    iceServers = [],
    signal,
    onInput = () => {},
    onControl = () => {},
    onState = () => {},
    RTCPeerConnectionImpl = globalThis.RTCPeerConnection,
    connectTimeoutMs = 7000,
    extensions = [],
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (timer) => clearTimeout(timer),
  }) {
    if (!["offer", "answer"].includes(role)) throw new TypeError("PeerLink role must be offer or answer.");
    if (typeof RTCPeerConnectionImpl !== "function") throw new Error("WebRTC is not available here.");
    this.role = role;
    this.signal = signal;
    this.onInput = onInput;
    this.onControl = onControl;
    this.onState = onState;
    this.RTCPeerConnectionImpl = RTCPeerConnectionImpl;
    this.connectTimeoutMs = connectTimeoutMs;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.signals = new SendQueue(data => this.signal(data), { later: setTimer, cancel: clearTimer });
    this.responses = new SendQueue(({ frame, sent }) => {
      const accepted = frame instanceof Uint8Array ? this.sendInput(frame) : this.sendControl(frame);
      if (accepted) sent?.();
      return accepted;
    }, { later: setTimer, cancel: clearTimer });
    this.iceServers = iceServers;
    this.extensions = PEER_EXTENSIONS.filter(name => extensions.includes(name));
    // null means no accepted remote description yet. An actual legacy description omits
    // extensions; unlike a missing control reply, it completes capability negotiation.
    this.remoteExtensions = null;
    this.pendingDescriptions = 0;
    this.state = "new";
    this.route = null;
    this.pendingCandidates = [];
    this.closed = false;
    this.#create();
  }
  #create() {
    const pc = (this.pc = new this.RTCPeerConnectionImpl({ iceServers: this.iceServers, bundlePolicy: "max-bundle" }));
    this.input = pc.createDataChannel("input", { negotiated: true, id: 0, ordered: false, maxRetransmits: 0 });
    this.control = pc.createDataChannel("control", { negotiated: true, id: 1, ordered: true });
    for (const channel of [this.input, this.control]) {
      channel.binaryType = "arraybuffer";
      channel.onopen = () => this.#update();
      channel.onclose = () => this.#update();
      channel.onerror = () => this.#update();
    }
    this.input.onmessage = (event) => {
      if (typeof event.data !== "string") this.onInput(new Uint8Array(event.data), { reliable: false });
    };
    this.control.onmessage = (event) => {
      // Binary on the reliable channel is input that must not be lost (button changes on paid relays).
      if (typeof event.data !== "string") return void this.onInput(new Uint8Array(event.data), { reliable: true });
      if (event.data.length > 16384) return;
      try {
        const frame = JSON.parse(event.data);
        if (frame && typeof frame.type === "string") this.onControl(frame);
      } catch {}
    };
    pc.onicecandidate = (event) => {
      if (this.closed || !event.candidate?.candidate) return;
      const c = event.candidate;
      this.#signal({ candidate: { candidate: c.candidate, sdpMid: c.sdpMid ?? "0", sdpMLineIndex: c.sdpMLineIndex ?? 0 } });
    };
    pc.onconnectionstatechange = () => this.#update();
    pc.oniceconnectionstatechange = () => this.#update();
  }
  /** Offerer only: begin negotiation. */
  async start() {
    if (this.role !== "offer") return;
    this.#deadline();
    await this.#offer(false);
  }
  async #offer(iceRestart) {
    const offer = await this.pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
    await this.pc.setLocalDescription(offer);
    this.#description();
  }
  #description() {
    if (this.closed) return;
    this.#signal({ description: { type: this.pc.localDescription.type, sdp: this.pc.localDescription.sdp }, extensions: this.extensions });
  }
  #signal(data) {
    if (!this.signals.add(data)) this.#set("failed");
  }
  #deadline() {
    this.clearTimer(this.timer);
    this.timer = this.setTimer(() => {
      if (!this.open && !this.closed) this.#set("failed");
    }, this.connectTimeoutMs);
    this.timer?.unref?.();
  }
  /** Feed signaling data from the other side. */
  async receive(data) {
    if (this.closed || !validSignal(data)) return;
    if (data.bye) return this.close(false);
    const description = !!data.description;
    if (description) this.pendingDescriptions++;
    try {
      if (data.description) {
        if (this.role === "answer" && data.description.type === "offer") {
          this.#deadline();
          await this.pc.setRemoteDescription(data.description);
          this.#extensions(data);
          await this.#drain();
          const answer = await this.pc.createAnswer();
          await this.pc.setLocalDescription(answer);
          this.#description();
        } else if (this.role === "offer" && data.description.type === "answer") {
          await this.pc.setRemoteDescription(data.description);
          this.#extensions(data);
          await this.#drain();
        }
        return;
      }
      if (data.candidate) {
        if (!this.pc.remoteDescription) this.pendingCandidates.push(data.candidate);
        else await this.pc.addIceCandidate(data.candidate);
      }
    } catch {
      // A malformed or out-of-order message only costs this attempt; the session keeps its route.
    } finally {
      if (description) {
        this.pendingDescriptions--;
        // Some RTC implementations open inside setRemoteDescription. Give
        // extensions an open callback after capabilities have been accepted.
        if (!this.closed && this.open && !this.pendingDescriptions) {
          if (this.state !== "open") this.#update();
          else this.onState(this.state, this);
        }
      }
    }
  }
  #extensions(data) {
    this.remoteExtensions = new Set(PEER_EXTENSIONS.filter(name => data.extensions?.includes(name)));
  }
  async #drain() {
    const list = this.pendingCandidates.splice(0);
    for (const c of list) await this.pc.addIceCandidate(c).catch(() => {});
  }
  /** Offerer only: restart ICE, optionally with new servers (for example TURN after a failure). */
  async restart(iceServers) {
    if (this.closed || this.role !== "offer") return;
    if (iceServers) {
      this.iceServers = iceServers;
      this.pc.setConfiguration?.({ iceServers, bundlePolicy: "max-bundle" });
    }
    this.#set("connecting");
    this.#deadline();
    await this.#offer(true).catch(() => this.#set("failed"));
  }
  get open() {
    return !this.closed && this.input?.readyState === "open" && this.control?.readyState === "open" && ["connected", "completed"].includes(this.pc.iceConnectionState);
  }
  #update() {
    if (this.closed) return;
    const ice = this.pc.iceConnectionState;
    if (this.open) {
      this.clearTimer(this.timer);
      if (this.state !== "open") {
        this.#set("open");
        this.refreshRoute();
      }
    } else if ([this.input, this.control].some(channel => ["closing", "closed"].includes(channel.readyState)) ||
        ice === "failed" || this.pc.connectionState === "failed") this.#set("failed");
    else if (this.state === "open") this.#set(ice === "disconnected" ? "interrupted" : "connecting");
    else if (this.state === "new") this.#set("connecting");
  }
  #set(state) {
    if (this.state === state) return;
    this.state = state;
    this.onState(state, this);
  }
  /** Re-reads the selected candidate pair; resolves to { route, roundTripMs, ... } or null. */
  async refreshRoute() {
    try {
      const info = selectedPair(await this.pc.getStats());
      if (info) {
        const changed = info.route !== this.route;
        this.route = info.route;
        this.details = info;
        if (changed) this.onState(this.state, this);
      }
      return info;
    } catch {
      return null;
    }
  }
  sendInput(bytes, { priority = false } = {}) {
    if (!this.open) return false;
    try {
      return sendBounded(this.input, bytes, priority || priorityBinary(bytes));
    } catch {
      return false;
    }
  }
  /** Binary frames that must arrive: reliable, ordered with other control traffic. */
  sendReliable(bytes) {
    if (!this.open) return false;
    try {
      return sendBounded(this.control, bytes, true);
    } catch {
      return false;
    }
  }
  sendControl(frame) {
    if (!this.open) return false;
    try {
      return sendBounded(this.control, JSON.stringify(frame), priorityFrame(frame));
    } catch {
      return false;
    }
  }
  /** Internal replies keep ownership; callers that need immediate acceptance use sendControl. */
  reply(frame, sent) {
    if (this.closed) return false;
    if (this.responses.add({ frame, sent })) return true;
    this.#set("failed");
    return false;
  }
  close(notify = true) {
    if (this.closed) return;
    this.signals.close();
    this.responses.close();
    // A host's signal or state wrapper may throw: the link still closes its channels and RTC
    // connection first, and only then reports the error.
    let failure = null;
    if (notify) {
      try { this.#signal({ bye: true }); } catch (error) { failure = error; }
    }
    this.closed = true;
    this.clearTimer(this.timer);
    try {
      this.input?.close();
      this.control?.close();
      this.pc.close();
    } catch {}
    this.state = "closed";
    try { this.onState("closed", this); } catch (error) { failure ??= error; }
    if (failure) throw failure;
  }
}
