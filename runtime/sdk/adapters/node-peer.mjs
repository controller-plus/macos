// Peer links for Node hosts: an RTCPeerConnection built on node-datachannel's native binding.
//
// The SDK's PeerLink (src/peer.mjs) uses a small part of the W3C API: two pre-negotiated data
// channels, offer/answer, trickle ICE, connection states and the selected candidate pair. This
// adapter provides exactly that over libdatachannel, so a Node game server or the Controller+
// desktop app can answer the peer links phones open.
//
//   import nodeDataChannel from "node-datachannel";          // or a binding loaded yourself
//   import { nodePeerConnection } from "@controller-plus/sdk/node-peer";
//   const RTCPeerConnection = nodePeerConnection(nodeDataChannel);
//   const room = await createRoom({ game, WebSocketImpl: WebSocket, RTCPeerConnectionImpl: RTCPeerConnection });
//   process.on("exit", () => RTCPeerConnection.cleanup());
//
// The binding is passed in rather than imported, so applications decide how the native module
// is built and loaded. Limits: data channels only; TURN over UDP only (libjuice relays UDP);
// no ICE restart (a phone that needs one opens a new link instead); setConfiguration is a no-op.

const loggers = new WeakSet();
let counter = 0;

/** Converts W3C iceServers into libdatachannel servers. TCP and TLS TURN entries are skipped. */
export function nativeIceServers(list = []) {
  const out = [], seen = new Set();
  for (const server of Array.isArray(list) ? list : []) {
    const urls = Array.isArray(server?.urls) ? server.urls : [server?.urls];
    for (const url of urls) {
      if (typeof url !== "string" || url.length > 512) continue;
      const m = /^(stun|turns?):(\[[0-9a-f:.]+\]|[^:?\s]+)(?::(\d{1,5}))?(?:\?transport=(udp|tcp))?$/i.exec(url.trim());
      if (!m) continue;
      const scheme = m[1].toLowerCase(), hostname = m[2].replace(/^\[|\]$/g, ""), transport = (m[4] || "udp").toLowerCase();
      const port = Number(m[3] || (scheme === "turns" ? 5349 : 3478));
      if (!(port > 0 && port < 65536)) continue;
      let entry;
      if (scheme === "stun") entry = { hostname, port };
      else {
        if (scheme === "turns" || transport !== "udp") continue;
        if (typeof server.username !== "string" || typeof server.credential !== "string") continue;
        entry = { hostname, port, username: server.username, password: server.credential, relayType: "TurnUdp" };
      }
      const key = JSON.stringify(entry);
      if (!seen.has(key)) {
        seen.add(key);
        out.push(entry);
      }
    }
  }
  return out;
}

const arrayBuffer = (buffer) => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
const bytes = (data) => {
  if (typeof Buffer !== "undefined" && Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  throw new TypeError("Data channel messages are strings or binary.");
};

class Channel {
  constructor(native, label, init) {
    this.native = native;
    this.label = label;
    this.id = init.id ?? null;
    this.negotiated = !!init.negotiated;
    this.ordered = init.ordered !== false;
    this.binaryType = "arraybuffer";
    this.readyState = "connecting";
    this.onopen = this.onclose = this.onerror = this.onmessage = null;
    native.onOpen(() => {
      if (this.readyState === "closed") return;
      this.readyState = "open";
      this.onopen?.({ type: "open" });
    });
    native.onClosed(() => {
      if (this.readyState === "closed") return;
      this.readyState = "closed";
      this.onclose?.({ type: "close" });
    });
    native.onError((message) => this.onerror?.({ type: "error", error: new Error(String(message)) }));
    native.onMessage((message) => {
      const data = typeof message === "string" ? message : this.binaryType === "arraybuffer" ? arrayBuffer(message) : message;
      this.onmessage?.({ type: "message", data });
    });
    try {
      if (native.isOpen()) this.readyState = "open";
    } catch {}
  }
  get bufferedAmount() {
    try {
      return this.native.bufferedAmount();
    } catch {
      return 0;
    }
  }
  send(data) {
    if (this.readyState !== "open") throw new Error("InvalidStateError: the data channel is not open.");
    if (typeof data === "string") this.native.sendMessage(data);
    else this.native.sendMessageBinary(bytes(data));
  }
  close() {
    if (this.readyState === "closed" || this.readyState === "closing") return;
    this.readyState = "closing";
    try {
      this.native.close();
    } catch {}
  }
}

/** Returns an RTCPeerConnection class backed by node-datachannel's binding. */
export function nodePeerConnection(binding, { log = "Warning" } = {}) {
  if (typeof binding?.PeerConnection !== "function")
    throw new TypeError("nodePeerConnection needs node-datachannel's native binding.");
  if (log && typeof binding.initLogger === "function" && !loggers.has(binding)) {
    loggers.add(binding);
    try {
      binding.initLogger(log);
    } catch {}
  }

  return class RTCPeerConnection {
    static cleanup() {
      try {
        binding.cleanup?.();
      } catch {}
    }
    constructor(config = {}) {
      this.native = new binding.PeerConnection("cp-" + ++counter, {
        iceServers: nativeIceServers(config.iceServers),
        disableAutoNegotiation: true,
      });
      this.localDescription = null;
      this.remoteDescription = null;
      this.connectionState = "new";
      this.iceConnectionState = "new";
      this.iceGatheringState = "new";
      this.signalingState = "stable";
      this.onicecandidate = this.onconnectionstatechange = this.oniceconnectionstatechange = null;
      this.onicegatheringstatechange = this.onsignalingstatechange = this.ondatachannel = null;
      this.waiting = null;
      this.closed = false;
      const pc = this.native;
      pc.onLocalDescription((sdp, type) => {
        this.localDescription = { type: String(type).toLowerCase(), sdp: String(sdp) };
        const waiting = this.waiting;
        this.waiting = null;
        waiting?.resolve();
      });
      pc.onLocalCandidate((candidate, mid) => {
        if (this.closed) return;
        // Browsers want "candidate:..." without the SDP attribute prefix.
        const text = String(candidate).replace(/^a=/, "");
        this.onicecandidate?.({ type: "icecandidate", candidate: { candidate: text, sdpMid: mid || "0", sdpMLineIndex: 0 } });
      });
      pc.onStateChange((state) => {
        this.connectionState = state;
        this.onconnectionstatechange?.({ type: "connectionstatechange" });
      });
      pc.onIceStateChange((state) => {
        this.iceConnectionState = state;
        this.oniceconnectionstatechange?.({ type: "iceconnectionstatechange" });
      });
      pc.onGatheringStateChange((state) => {
        this.iceGatheringState = state;
        this.onicegatheringstatechange?.({ type: "icegatheringstatechange" });
        if (state === "complete") this.onicecandidate?.({ type: "icecandidate", candidate: null });
      });
      pc.onSignalingStateChange?.((state) => {
        this.signalingState = state;
        this.onsignalingstatechange?.({ type: "signalingstatechange" });
      });
      pc.onDataChannel?.((native) => {
        this.ondatachannel?.({ type: "datachannel", channel: new Channel(native, native.getLabel?.() ?? "", { id: native.getId?.() }) });
      });
    }
    createDataChannel(label, init = {}) {
      const options = {};
      if (init.negotiated) options.negotiated = true;
      if (Number.isInteger(init.id)) options.id = init.id;
      if (init.ordered === false) options.unordered = true;
      if (Number.isInteger(init.maxRetransmits)) options.maxRetransmits = init.maxRetransmits;
      else if (Number.isInteger(init.maxPacketLifeTime)) options.maxPacketLifeTime = init.maxPacketLifeTime;
      if (typeof init.protocol === "string") options.protocol = init.protocol;
      return new Channel(this.native.createDataChannel(String(label), options), String(label), init);
    }
    // libdatachannel writes the description when it is set, so these return a description to set.
    async createOffer() {
      return { type: "offer", sdp: "" };
    }
    async createAnswer() {
      return { type: "answer", sdp: "" };
    }
    setLocalDescription(description = {}) {
      if (this.closed) return Promise.reject(new Error("InvalidStateError: the connection is closed."));
      const type = description.type || (this.remoteDescription?.type === "offer" ? "answer" : "offer");
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          if (this.waiting?.resolve === done) this.waiting = null;
          reject(new Error("The local description was not produced."));
        }, 5000);
        timer.unref?.();
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        this.waiting = { resolve: done };
        try {
          this.native.setLocalDescription(type);
        } catch (error) {
          clearTimeout(timer);
          this.waiting = null;
          reject(error);
        }
      });
    }
    async setRemoteDescription(description) {
      if (this.closed) throw new Error("InvalidStateError: the connection is closed.");
      if (!description || !["offer", "answer"].includes(description.type) || typeof description.sdp !== "string")
        throw new TypeError("A remote description needs type offer or answer and sdp.");
      this.native.setRemoteDescription(description.sdp, description.type);
      this.remoteDescription = { type: description.type, sdp: description.sdp };
    }
    async addIceCandidate(candidate) {
      if (this.closed) return;
      const text = typeof candidate === "string" ? candidate : candidate?.candidate;
      if (!text) return; // end of candidates
      this.native.addRemoteCandidate(String(text), String((typeof candidate === "object" && candidate?.sdpMid) || "0"));
    }
    setConfiguration() {}
    async getStats() {
      const report = new Map();
      let pair = null;
      try {
        pair = this.native.getSelectedCandidatePair();
      } catch {}
      if (pair?.local && pair?.remote) {
        let rtt = -1, sent = null, received = null;
        try {
          rtt = this.native.rtt();
          sent = this.native.bytesSent();
          received = this.native.bytesReceived();
        } catch {}
        const candidate = (c, type) => ({
          id: type === "local-candidate" ? "L" : "R",
          type,
          candidateType: c.type,
          address: c.address,
          port: c.port,
          protocol: String(c.transportType || "").toLowerCase().startsWith("tcp") ? "tcp" : "udp",
          ...(c.type === "relay" && type === "local-candidate" ? { relayProtocol: "udp" } : {}),
        });
        report.set("T", { id: "T", type: "transport", selectedCandidatePairId: "CP" });
        report.set("CP", {
          id: "CP",
          type: "candidate-pair",
          localCandidateId: "L",
          remoteCandidateId: "R",
          state: "succeeded",
          nominated: true,
          selected: true,
          ...(rtt >= 0 ? { currentRoundTripTime: rtt / 1000 } : {}),
          bytesSent: sent,
          bytesReceived: received,
        });
        report.set("L", candidate(pair.local, "local-candidate"));
        report.set("R", candidate(pair.remote, "remote-candidate"));
      }
      return report;
    }
    close() {
      if (this.closed) return;
      this.closed = true;
      this.waiting = null;
      try {
        this.native.close();
      } catch {}
      this.connectionState = "closed";
      this.iceConnectionState = "closed";
      this.signalingState = "closed";
    }
  };
}
