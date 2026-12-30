import { NEUTRAL, quantize } from "./controls.mjs";
import { MOTION_REVISION } from "./motion-compatibility.mjs";
import { connectionInfo } from "./connection-info.mjs";
import { VERSION, parseJoinURL, MAX_FRAME_BYTES, FEATURES, NETWORKS, negotiateFeatures, validateInputAt, validateMotionState, validateViewResult, validateRemoteEvent } from "./protocol.mjs";
import { ConnectionUpdates } from "./player-connection.mjs";
import { validateSurfacePatch } from "./surface.mjs";
import { supportsSurfacePatch } from "./surface-patches.mjs";
import { validateFeedback, validateCatalog } from "./feedback.mjs";
import { WIRE_VERSION, KIND, InputPacer, encodePing, encodePong, decodeInput, decodePing, decodePong, frameKind } from "./wire.mjs";
import { PeerLink, PEER_EXTENSIONS } from "./peer.mjs";
import { privateView } from "./instruments.mjs";
import { ReadoutQueue, RetryQueue, SendQueue, sendBounded, priorityFrame, priorityBinary } from "./output.mjs";
import { RELAY_SOCKET_PATH, relayOrigin, relaySocketURL, sharedRelayDirectory } from "./relays.mjs";

// How input is paced on each route: analog coalescing, an extra copy where packets can be lost,
// the refresh of a held state and the ping interval. On a paid relay (turn) every packet is
// billed: analog is capped at 25 updates a second, button changes go once over the reliable
// channel (retransmitted only if actually lost) and pings are less frequent. A Pro session
// (premium tier) sends up to 120 updates a second on relays, ours and Cloudflare's. Input goes
// out only when it changes, so the rate follows the phone: a 120 Hz screen reports touches
// 120 times a second, a 60 Hz one 60. Measured over Cloudflare TURN in Chrome; see
// https://controller.plus/docs/how-it-connects.html.
// Direct links (lan, p2p) cost nothing to use, so every change goes out, up to 120 times a
// second, and a one-step analog wobble waits only 30 ms.
export const PACING = Object.freeze({
  socket: { minIntervalMs: 16, repeatsMs: [], refreshMs: 400, pingMs: 2000, settleMs: 50 },
  socketPro: { minIntervalMs: 8, repeatsMs: [], refreshMs: 400, pingMs: 2000, settleMs: 40 },
  lan: { minIntervalMs: 8, repeatsMs: [30], refreshMs: 400, pingMs: 2000, settleMs: 30 },
  p2p: { minIntervalMs: 8, repeatsMs: [40], refreshMs: 400, pingMs: 2000, settleMs: 30 },
  turn: { minIntervalMs: 40, repeatsMs: [], refreshMs: 450, pingMs: 4000, reliableEdges: true },
  turnPro: { minIntervalMs: 8, repeatsMs: [], refreshMs: 400, pingMs: 2000, reliableEdges: true },
});
const PEER_ROUTE = { lan: "local", p2p: "peer", turn: "turn" };
const FINAL_ERRORS = new Set(["invalid_resume", "unauthorized", "invalid_token", "token_rejected", "room_expired", "room_closed", "host_left", "closed", "kicked", "removed", "room_full", "pairing_revoked", "unpaired", "app_update_required", "invalid_hello", "version_unsupported", "version_mismatch", "computer_offline", "computer_not_found", "secure_phone_required", "approval_refused", "refused", "denied", "resumed_elsewhere", "seat_moved", "moved"]);
const APPROVAL_ERRORS = new Set(["pending", "approval_required", "waiting_approval"]);
// A socket can stop answering without closing: the Wi-Fi dropped, the computer slept. Its close
// event may take minutes, so ping intervals with nothing heard are counted instead: after two the
// connection is slow, after four (about eight seconds) it is replaced. Same rule as the apps.
const QUIET_SLOW = 2, QUIET_LOST = 4;
const ROUTE_RANK = { local: 0, peer: 1, developer: 2, turn: 3, relay: 3 };

/**
 * One phone (or game host) connection. A player connects to the address in the QR over a
 * WebSocket; when the game offers it, input moves to a direct WebRTC link and falls back to the
 * WebSocket on its own. Callers only see input(), events and the connection state.
 */
export class Session {
  // One move to another relay per connection attempt (contract rule 4): never a loop.
  #moved = false;
  #cancelHandshake = null;
  constructor({
    endpoint,
    room,
    token,
    role = "player",
    name = "Player",
    capabilities = ["input.touch"],
    resume = null,
    WebSocketImpl = globalThis.WebSocket,
    reconnect = true,
    pairingMethod = "link",
    wire = true,
    features = FEATURES,
    peer = true,
    RTCPeerConnectionImpl = globalThis.RTCPeerConnection,
    // Which controller app this is ({ platform, version }), so a game that needs a newer app can
    // say so. The browser controller sends { platform: "web", version: SDK_VERSION }.
    app = null,
    pathCheckIntervalMs = 30000,
    // A relay may answer a phone's hello with { type: "relay-moved", origin } when the room
    // lives on another relay. relayMove(origin) says whether to follow it (once per attempt):
    // by default, when controller.plus lists that relay (src/relays.mjs). false never follows.
    relayMove,
  }) {
    Object.assign(this, { endpoint, room, token, role, name, capabilities, resume, WebSocketImpl, reconnect, pairingMethod, app });
    this.relayMove = relayMove === undefined ? origin => sharedRelayDirectory().trust(origin) : relayMove;
    this.network = null;
    this.wireEnabled = wire;
    this.offeredFeatures = negotiateFeatures(features);
    this.features = new Set();
    this.peerEnabled = peer && typeof RTCPeerConnectionImpl === "function";
    this.RTCPeerConnectionImpl = RTCPeerConnectionImpl;
    this.listeners = new Map();
    this.closed = false;
    this.attempt = 0;
    this.connectionAttempt = 0;
    this.lastState = NEUTRAL();
    this.established = false;
    this.ready = false;
    this.wire = false;
    this.peer = null;
    this.probe = null;
    this.peerOffer = null;
    this.pathCheckIntervalMs = pathCheckIntervalMs;
    this.lastPathCheck = -Infinity;
    this.connectionReports = new ConnectionUpdates((_, connection) => {
      if (!this.ready || this.role !== "player") return false;
      const socket = this.features.has("connection-info"), peer = this.peer?.handoff;
      const sentSocket = socket && this.send({ type: "status", connection });
      const sentPeer = peer && this.peer.sendControl({ type: "connection-info", connection });
      return sentSocket || sentPeer || !socket && !peer;
    });
    this.inputPath = "socket";
    this.jsonSeq = 0;
    this.pendingPings = new Map();
    this.quiet = 0;
    this.pingsAnswered = false;
    this.slowPingReplies = 0;
    this.nextPing = 0;
    this.readoutCommands = new ReadoutQueue((playerId, patch) => this.#sendJSON({ type: "command", command: "instruments", payload: { playerId, patch } }));
    this.statusUpdates = new RetryQueue(kind => {
      if (!this.ready) return true;
      if (kind === "settings") return !this.settingsFrames || this.#sendJSON({ type: "settings", settings: this.settingRows });
      if (kind === "ice") {
        if (!this.probe) return true;
        return this.relayAsked = this.#sendJSON({ type: "ice" });
      }
      if (kind === "motion") {
        if (!this.features.has("motion-state")) return true;
        const sent = this.#sendJSON({ type: "status", motion: this.motionState });
        if (sent) this.sentMotionState = this.motionState;
        return sent;
      }
      if (!this.statusFrames) return true;
      const sent = this.#sendJSON({ type: "status", network: this.network });
      if (sent) this.sentNetwork = this.network;
      return sent;
    });
    this.pingCount = 0;
    this.pacer = new InputPacer({ send: (bytes, options) => this.#sendInput(bytes, options) });
    this.inputBacklog = new SendQueue(frame => this.#writeInput(frame.bytes, frame.options), {
      later: (fn, ms) => this.pacer.setTimer(fn, ms), cancel: timer => this.pacer.clearTimer(timer),
    });
    this.notices = new SendQueue(frame => this.send(frame));
    this.pongs = new SendQueue(frame => frame instanceof Uint8Array ? this.sendBinary(frame) : this.send(frame));
    this.pacer.configure(this.pacingFor("socket"));
    this.metrics = connectionInfo(endpoint, { pairing: pairingMethod, state: "disconnected" });
  }
  on(event, callback) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(callback);
    return () => this.listeners.get(event)?.delete(callback);
  }
  emit(event, value) {
    this.listeners.get(event)?.forEach((fn) => fn(value));
  }
  connect() {
    this.#moved = false;
    return this.#connect();
  }
  #connect() {
    this.closed = false;
    this.finalError = false;
    this.ready = false;
    // Detach transports before renegotiating: an old RTC attempt can open after its socket
    // has been replaced, and must never inherit the next connection's feature agreement.
    this.pacer.stop();
    this.readoutCommands.close();
    this.statusUpdates.close();
    this.notices.close(); this.pongs.close();
    this.sentMotionState = this.sentNetwork = undefined;
    this.#stopPeer(false);
    this.peerOffer = null;
    this.connectionReports.close();
    this.features.clear();
    clearTimeout(this.retryTimer);
    clearInterval(this.pingTimer);
    this.pendingPings.clear();
    this.connectionAttempt++;
    this.emit("step", { step: "connecting", attempt: this.connectionAttempt });
    this.updateConnection({ state: this.established ? "reconnecting" : "connecting", roundTripMs: null });
    const previous = this.socket;
    if (previous && previous.readyState < 2) previous.close(1000, "Reconnecting");
    return new Promise((resolve, reject) => {
      const socket = (this.socket = new this.WebSocketImpl(this.endpoint));
      socket.binaryType = "arraybuffer";
      let welcomed = false,
        settled = false,
        // A relay move owns this socket's outcome while its target is checked.
        moving = false,
        closedWith = null,
        ended = false;
      const fail = (error) => {
        if (!settled) {
          settled = true;
          reject(error);
        }
      };
      const timer = setTimeout(() => {
        socket.close();
        fail(new Error("Connection timed out."));
      }, 8000);
      // Closing a pending socket need not produce a close event promptly.
      // Retire its timer now, without changing how a later close is reported.
      this.#cancelHandshake = () => {
        clearTimeout(timer);
        fail(new Error("Connection closed before joining."));
      };
      // The relay says this room lives on another relay: follow it once when that relay is
      // trusted; otherwise fail exactly as a relay that does not hold the room (4003).
      const moved = async (origin) => {
        moving = true;
        clearTimeout(timer);
        const target = relayOrigin(origin);
        let follow = false;
        if (target && !this.#moved) {
          try { follow = (await this.relayMove(target)) === true; } catch {}
        }
        if (this.closed || this.socket !== socket) {
          // Closed or replaced meanwhile: end this socket as any other.
          moving = false;
          if (closedWith) finish(closedWith.code, closedWith.reason);
          else if (socket.readyState < 2) socket.close(1000, "Leaving");
          return;
        }
        if (!follow) {
          moving = false;
          finish(4003, "Unknown session");
          if (socket.readyState < 2) socket.close(4003, "Unknown session");
          return;
        }
        this.#moved = true;
        const previous = this.endpoint;
        this.endpoint = relaySocketURL(target);
        if (socket.readyState < 2) socket.close(1000, "Moved");
        settled = true;
        this.emit("relay-moved", { origin: target, endpoint: this.endpoint, previous });
        this.#connect().then(resolve, reject);
      };
      socket.addEventListener("open", () => {
        if (this.socket !== socket || this.closed) return;
        this.emit("step", { step: "open", attempt: this.connectionAttempt });
        socket.send(
          JSON.stringify({
            v: VERSION,
            type: "hello",
            role: this.role,
            room: this.room,
            token: this.token,
            name: this.name,
            capabilities: this.capabilities,
            ...(this.role === "player" ? { motionRevision: MOTION_REVISION } : {}),
            ...(this.app ? { app: this.app } : {}),
            ...(this.network ? { network: this.network } : {}),
            ...(this.resume ? { resume: this.resume } : {}),
            ...(this.wireEnabled ? { wire: WIRE_VERSION } : {}),
            ...(this.offeredFeatures.length ? { features: this.offeredFeatures } : {}),
            ...(this.peerEnabled ? { peer: ["webrtc"] } : {}),
          }),
        );
      });
      socket.addEventListener("message", (event) => {
        if (this.socket !== socket || this.closed || moving) return;
        this.quiet = 0;
        let text = null;
        if (typeof event.data === "string") text = event.data;
        else {
          const bytes = new Uint8Array(event.data);
          if (bytes[0] !== 0x7b) return void (welcomed && this.#binary(bytes, "socket"));
          text = new TextDecoder().decode(bytes);
        }
        let frame;
        try {
          if (text.length > MAX_FRAME_BYTES * 16) throw new Error();
          frame = JSON.parse(text);
          if (frame?.type === "relay-moved") {
            // Only as the answer to a phone's hello on a relay's socket.
            if (!welcomed && this.role === "player" && this.relayMove && (frame.v === undefined || frame.v === VERSION) &&
                new URL(this.endpoint).pathname === RELAY_SOCKET_PATH) moved(frame.origin);
            return;
          }
          if (frame.v !== VERSION || typeof frame.type !== "string") return;
        } catch {
          return;
        }
        if (frame.type === "approval" || frame.type === "error" && APPROVAL_ERRORS.has(frame.code)) {
          clearTimeout(timer);
          this.emit("approval", { pairingCode: frame.pairingCode });
          return;
        }
        if (frame.type === "welcome") {
          welcomed = true;
          settled = true;
          this.#cancelHandshake = null;
          this.ready = true;
          this.established = true;
          clearTimeout(timer);
          this.attempt = 0;
          this.emit("step", { step: "joined", attempt: this.connectionAttempt });
          this.connectionAttempt = 0;
          this.lastState = NEUTRAL();
          this.playerId = frame.playerId;
          this.pairingCode = frame.pairingCode;
          if (frame.resume) this.resume = frame.resume;
          this.route = frame.connection?.route;
          this.tier = frame.tier;
          this.wire = this.wireEnabled && frame.wire === WIRE_VERSION;
          this.features = new Set(negotiateFeatures(frame.features, this.offeredFeatures));
          this.inputPath = "socket";
          this.pacer.reset();
          this.sentJSONMotion = false;
          this.jsonFrame = null;
          this.pacer.configure(this.pacingFor("socket"));
          this.updateConnection({ state: "connected", roundTripMs: null });
          this.statusFrames = frame.status === 1;
          this.relayAsked = false;
          // A computer that shows and sets this controller's own settings (see reportSettings).
          this.settingsFrames = frame.settings === 1;
          this.emit("welcome", frame);
          if (this.motionState) this.reportMotion(this.motionState);
          if (this.network !== null && this.statusFrames) this.statusUpdates.update("network");
          if (this.settingRows) this.reportSettings(this.settingRows);
          this.#startPings();
          this.#watchPath();
          this.#reportConnection();
          if (frame.peer) this.#startPeer(frame.peer);
          resolve(frame);
          return;
        }
        if (frame.type === "error" && !welcomed) {
          this.reconnect = false;
          this.finalError = true;
          clearTimeout(timer);
          fail(Object.assign(new Error(frame.message), { code: frame.code }));
        }
        this.#frame(frame);
      });
      socket.addEventListener("error", () => {
        if (!welcomed && !moving) fail(new Error("Could not connect."));
      });
      socket.addEventListener("close", (event) => {
        clearTimeout(timer);
        if (moving) closedWith = { code: event.code, reason: event.reason || "" };
        else finish(event.code, event.reason || "");
      });
      const finish = (code, reason) => {
        if (ended) return;
        ended = true;
        if (this.socket === socket) {
          this.#cancelHandshake = null;
          clearInterval(this.pingTimer);
        }
        if (!welcomed) fail(new Error("Connection closed before joining."));
        if (this.socket !== socket) return;
        this.ready = false;
        this.pacer.stop();
        this.readoutCommands.close();
        this.statusUpdates.close();
        this.notices.close(); this.pongs.close();
        this.sentMotionState = this.sentNetwork = undefined;
        this.#stopPeer(false);
        this.connectionReports.close();
        this.lastState = NEUTRAL();
        // A relay that heard nothing for a while lets go of the connection, not of the seat: come back for it (4010; older relays say 4003).
        const silent = code === 4003 && reason === "Connection timed out";
        if (!silent && [4001,4003,4004,4005,1009].includes(code) || reason === "Removed") { this.reconnect = false; this.finalError = true; }
        this.updateConnection({
          state: [4001,4005].includes(code) ? "moved" : this.closed || !this.established || this.finalError ? "disconnected" : "reconnecting",
          roundTripMs: null,
        });
        this.emit("disconnected", { code, reason });
        if (!this.closed && this.reconnect && this.established) {
          // Quick at first, so a relay update is a short pause, then slower. Half of the wait is random:
          // everybody comes back, but not in the same instant.
          const delay = Math.min(5000, 400 * 1.5 ** this.attempt++) * (0.5 + Math.random() / 2);
          this.emit("step", { step: "retry", attempt: this.connectionAttempt + 1, delayMs: delay });
          this.retryTimer = setTimeout(() => this.connect().catch((error) => this.emit("error", { code: error.code, message: error.message })), delay);
        }
      };
      this.endSocket = finish;
    });
  }
  // Every JSON frame after the welcome, from the socket.
  #frame(frame) {
    if (frame.type === "surface-patch") {
      if (!this.features.has("surface-patch")) return;
      try {
        const patch = validateSurfacePatch(frame.patch);
        if (!supportsSurfacePatch(this.features, patch)) return;
        this.emit("surface-patch", patch);
        this.emit("message", { ...frame, patch });
      } catch {}
      return;
    }
    if (frame.type === "ping" && Number.isFinite(frame.at)) {
      if (!this.pongs.add({ type: "pong", at: frame.at })) this.socket?.close(4008, "Slow connection");
      return;
    }
    if (frame.type === "pong") {
      this.pingsAnswered = true;
      this.#sample("s" + frame.at);
      return;
    }
    if (frame.type === "state" && frame.tier) {
      const changed = frame.tier !== this.tier;
      this.tier = frame.tier;
      this.updateConnection({ state: this.metrics.state, roundTripMs: this.metrics.roundTripMs });
      if (changed) this.pacer.configure(this.pacingFor());
    }
    if (frame.type === "error" && FINAL_ERRORS.has(frame.code)) {
      this.reconnect = false;
      this.finalError = true;
      this.ready = false;
      this.pacer.stop();
      this.#stopPeer(false);
      clearInterval(this.pingTimer);
    }
    if (this.role === "player") {
      if (frame.type === "peer") {
        if (frame.retry === true) {
          if (["relay", "turn"].includes(this.metrics.route)) this.checkPath();
          return;
        }
        if (frame.available === false) { this.peerOffer = null; this.#stopPeer(false); }
        else this.#startPeer(frame);
        return;
      }
      if (frame.type === "signal") {
        const link = [this.peer, this.probe].find(p => p?.id === frame.link);
        link?.receive(frame.data);
        return;
      }
      if (frame.type === "ice") {
        clearTimeout(this.probe?.iceTimer);
        if (this.probe && Array.isArray(frame.iceServers) && frame.iceServers.length) this.probe.restart(frame.iceServers);
        else this.#discardProbe();
        return;
      }
    }
    this.emit(frame.type, frame);
    this.emit("message", frame);
  }
  // Binary frames from the socket (relayed input for a game) or the peer link.
  #binary(bytes, path) {
    const kind = frameKind(bytes);
    try {
      if (kind === KIND.PONG) return this.#sample((path === "peer" ? "p" : "s") + decodePong(bytes).id);
      if (kind === KIND.PING) {
        const { id } = decodePing(bytes);
        if (path === "peer") this.peer?.reply(encodePong(id));
        else if (!this.pongs.add(encodePong(id))) this.socket?.close(4008, "Slow connection");
        return;
      }
    } catch {
      return;
    }
    this.emit("binary", { bytes, path });
  }
  #sample(key) {
    const start = this.pendingPings.get(key);
    if (start === undefined) return;
    if ((this.inputPath === "peer") !== key.startsWith("p")) { this.pendingPings.delete(key); return; }
    const sample = performance.now() - start;
    // A single late pong during the first render still has a measured time, but cannot
    // establish sustained delay. Count only replies received on the active route.
    this.slowPingReplies = sample >= 120 ? Math.min(2, this.slowPingReplies + 1) : 0;
    this.pendingPings.delete(key);
    this.updateConnection({
      state: "connected",
      roundTripMs: this.metrics.roundTripMs === null ? sample : this.metrics.roundTripMs * 0.7 + sample * 0.3,
    });
  }
  /** Pacing for a route: the socket, or a peer link's lan, p2p or turn (Pro: up to 120 a second). */
  pacingFor(path = this.inputPath, route = this.peer?.route) {
    if (path !== "peer") return this.tier === "premium" ? PACING.socketPro : PACING.socket;
    if (route === "turn" && this.tier === "premium") return PACING.turnPro;
    return PACING[route] || PACING.p2p;
  }
  #startPings(quiet = 0) {
    this.slowPingReplies = 0;
    this.quiet = quiet;
    clearInterval(this.pingTimer);
    this.ping();
    const pacing = this.pacingFor();
    this.pingTimer = setInterval(() => this.#pingDue(), pacing.pingMs);
    this.pingTimer.unref?.();
  }
  // One ping interval passed. Only the socket is judged here: a direct link has its own checks,
  // and a host that never answered a ping cannot be told from a silent one.
  #pingDue() {
    if (this.ready && this.inputPath !== "peer" && this.pingsAnswered) {
      this.quiet++;
      if (this.quiet >= QUIET_LOST && !this.playsDirectly?.()) {
        const socket = this.socket;
        this.endSocket(1006, "No answer");
        try { socket.close(); } catch {}
        return;
      }
      if (this.quiet >= QUIET_SLOW) this.updateConnection({ state: "degraded", roundTripMs: null });
    }
    this.ping();
  }
  updateConnection(change) {
    const onPeer = this.inputPath === "peer" && this.peer?.route;
    this.metrics = connectionInfo(this.endpoint, {
      route: onPeer ? PEER_ROUTE[this.peer.route] : this.route,
      transport: onPeer ? "WebRTC" : undefined,
      tier: this.tier,
      pairing: this.pairingMethod,
      ...change,
    });
    this.emit("connection", this.metrics);
    this.#reportConnection();
  }
  #reportConnection() {
    if (!this.ready || this.role !== "player") return;
    this.connectionReports.update("player", { route: this.metrics.route, network: this.network ?? "unknown",
      pingMs: this.metrics.roundTripMs === null ? null : Math.min(65534, Math.max(0, Math.round(this.metrics.roundTripMs))) });
  }
  #watchPath() {
    if (this.unwatchPath || this.role !== "player") return;
    const nav = globalThis.navigator, doc = globalThis.document;
    const changed = () => {
      const network = nav?.connection?.type;
      if (NETWORKS.includes(network)) this.setNetwork(network);
      else this.setNetwork("unknown");
      this.checkPath();
    };
    const online = () => {
      // Coming back is when a silent connection is most likely: judge it within two intervals.
      if (this.ready) { this.#startPings(QUIET_SLOW); this.checkPath(); }
      else if (!this.closed && this.reconnect && this.established && (!this.socket || this.socket.readyState > 1))
        this.connect().catch(error => this.emit("error", { message: error.message }));
    };
    const visible = () => { if (doc?.visibilityState === "visible") online(); };
    nav?.connection?.addEventListener?.("change", changed);
    globalThis.addEventListener?.("online", online);
    doc?.addEventListener?.("visibilitychange", visible);
    this.pathTimer = setInterval(() => {
      if (doc?.hidden || !this.ready || !["relay", "turn"].includes(this.metrics.route)) return;
      this.checkPath();
    }, this.pathCheckIntervalMs);
    this.pathTimer.unref?.();
    this.unwatchPath = () => {
      nav?.connection?.removeEventListener?.("change", changed);
      globalThis.removeEventListener?.("online", online);
      doc?.removeEventListener?.("visibilitychange", visible);
      clearInterval(this.pathTimer); this.unwatchPath = null;
    };
  }
  /** Try a fresh direct link while the current route keeps carrying input. No seat change. */
  checkPath() {
    if (!this.ready || !this.peerOffer || this.probe || this.handoff || this.socketReturn ||
        this.inputBacklog.pending.length || performance.now() - this.lastPathCheck < 2000) return false;
    // An older peer host replaces its connection as soon as it sees an offer. Do not disrupt it.
    if (this.peer?.open && !this.peer.handoff) return false;
    this.lastPathCheck = performance.now();
    this.#startPeer(this.peerOffer);
    return true;
  }
  ping() {
    if (!this.ready) return;
    const now = performance.now();
    const keep = this.pacingFor().pingMs * 3.5;
    for (const [key, time] of this.pendingPings) if (now - time > keep) this.pendingPings.delete(key);
    if (this.pendingPings.size >= 3) this.updateConnection({ state: "degraded", roundTripMs: null });
    this.pingCount++;
    if (this.inputPath === "peer" && this.peer?.open) {
      const id = (this.nextPing = (this.nextPing + 1) & 0xffff);
      if (this.peer.sendInput(encodePing(id, this.metrics.roundTripMs))) this.pendingPings.set("p" + id, now);
      if (this.pingCount % 5 === 0) this.#peerHousekeeping();
      return;
    }
    const at = (this.nextPing = this.nextPing + 1);
    if (this.send({ type: "ping", at })) this.pendingPings.set("s" + at, now);
  }
  // Every ten seconds on a peer link: notice a changed route, and report TURN traffic so the
  // service can keep paid relays inside their budget.
  async #peerHousekeeping() {
    const link = this.peer;
    const info = await link?.refreshRoute();
    if (!info || link !== this.peer || info.route !== "turn") return;
    const total = (info.bytesSent || 0) + (info.bytesReceived || 0);
    if (this.pingCount % 15 === 0 && total > (this.turnReported || 0)) {
      if (this.send({ type: "usage", turnBytes: total - (this.turnReported || 0) })) this.turnReported = total;
    }
  }
  #startPeer(offer) {
    if (!this.peerEnabled || this.role !== "player" || !this.ready) return;
    this.peerOffer = { ice: Array.isArray(offer?.ice) ? offer.ice : [] };
    if (this.probe || this.peer?.open && !this.peer.handoff) return;
    // Each attempt has its own id, so the game can tell a fresh link from an ICE restart.
    const id = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join("");
    const socket = this.socket;
    let link;
    try { link = new PeerLink({
      role: "offer",
      extensions: PEER_EXTENSIONS,
      iceServers: Array.isArray(offer?.ice) ? offer.ice : [],
      RTCPeerConnectionImpl: this.RTCPeerConnectionImpl,
      signal: (data) => {
        // A detached bye still belongs to this socket; no queued signaling crosses reconnect.
        if (!this.ready || this.socket !== socket || this.peer !== link && this.probe !== link && !data.bye) return true;
        return this.send({ type: "signal", link: id, data });
      },
      onInput: (bytes) => link === this.peer && this.#binary(bytes, "peer"),
      onControl: (frame) => this.#peerControl(frame, link),
      onState: (state) => this.#peerState(link, state),
    }); } catch { return; }
    link.id = id;
    this.probe = link;
    this.emit("path-check", { phase: "checking" });
    link.start().catch(() => this.#peerState(link, "failed"));
  }
  #stopPeer(notify) {
    clearTimeout(this.pathRetryTimer);
    this.socketReturn = null;
    this.inputBacklog.close();
    this.#cancelHandoff(false, notify);
    this.#discardProbe(notify);
    const link = this.peer;
    this.peer = null;
    if (link) link.close(notify && this.ready);
    this.linkId = null;
    if (this.inputPath === "peer") this.#usePath("socket");
  }
  #peerState(link, state, refresh = true) {
    if (link === this.probe) {
      if (state === "open" && !link.checking) {
        link.checking = true;
        link.refreshRoute().then(() => {
          if (link !== this.probe || !link.open) return;
          link.probeAt = performance.now();
          link.reply({ type: "path-probe" });
          // Silence is never capability negotiation. Only a received legacy answer permits
          // first-link compatibility; a supporting or still-unknown host keeps the old path.
          link.checkTimer = setTimeout(() => {
            if (link !== this.probe || this.handoff) return;
            if (link.remoteExtensions && !link.remoteExtensions.has("path-handoff") &&
                !link.handoff && !this.peer?.open && link.route) this.#adoptPeer(link, false);
            else this.#discardProbe();
          }, 700);
          link.checkTimer.unref?.();
        });
      } else if (state === "failed") {
        if (this.handoff?.link === link) this.#discardProbe();
        else if (!this.peer?.open && !this.relayAsked && this.route === "relay") {
          this.statusUpdates.update("ice");
          link.iceTimer = setTimeout(() => { if (this.probe === link) this.#discardProbe(); }, 2000);
          link.iceTimer.unref?.();
        } else this.#discardProbe();
      } else if (state === "closed") this.#discardProbe();
      return;
    }
    if (link !== this.peer) return;
    if (state !== "open") {
      // The first fallback state will prime the relay watchdog, retire either remote owner,
      // then repeat unchanged. Defer the latest-state refresh until queued edges replay.
      if (this.ready) this.socketReturn = { ids: [link.id, link.previousLinkId].filter(Boolean), next: 0, prime: null };
      // A peer repeat carries its own state; the JSON cache can predate peer adoption.
      this.jsonFrame = null;
      this.peer = null; this.linkId = null; link.close(false);
      if (this.inputPath === "peer") this.#usePath("socket", false, false);
      this.#cancelHandoff(true);
      this.#discardProbe();
      if (refresh) this.#refreshInput();
      // What ended the direct link may have ended the socket too: it has two intervals to answer.
      this.quiet = QUIET_SLOW;
      if (!this.checkPath()) {
        clearTimeout(this.pathRetryTimer);
        this.pathRetryTimer = setTimeout(() => this.checkPath(), Math.max(1, Math.ceil(2000 - (performance.now() - this.lastPathCheck)) + 1));
        this.pathRetryTimer.unref?.();
      }
      return;
    } else if (this.inputPath !== "peer") this.#usePath("peer");
    if (this.inputPath === "peer") {
      this.pacer.configure(this.pacingFor("peer", link.route));
      const changed = this.pingRoute !== link.route;
      if (changed) this.pendingPings.clear();
      this.updateConnection({ state: "connected", roundTripMs: changed ? null : this.metrics.roundTripMs });
      if (changed) {
        this.pingRoute = link.route;
        this.#startPings();
      }
    }
  }
  #discardProbe(notify = true) {
    const link = this.probe;
    if (!link) return;
    // Notify while this link still owns its signaling identity, before detaching callbacks.
    if (notify && this.ready && !this.notices.add({ type: "signal", link: link.id, data: { bye: true } }))
      this.socket?.close(4008, "Slow connection");
    this.probe = null;
    this.statusUpdates.forget("ice");
    clearTimeout(link.checkTimer);
    clearTimeout(link.iceTimer);
    link.close(false);
    if (this.handoff?.link === link) this.#cancelHandoff(true, notify);
  }
  #beginHandoff(link) {
    if (link !== this.probe || !link.open || !link.route || this.handoff) return;
    if (!this.#betterPath(link)) return this.#discardProbe();
    clearTimeout(link.checkTimer);
    // The snapshot and drain marker follow every earlier edge on the old reliable route.
    this.pacer.flush(this.features.has("input-time") ? { at: performance.now() } : {});
    if (this.pacer.retry !== null || this.inputBacklog.pending.length || this.socketReturn) return this.#discardProbe();
    this.handoff = { link, queue: [] };
    this.handoff.timer = setTimeout(() => this.#cancelHandoff(true), 1000);
    this.handoff.timer.unref?.();
    const marker = { type: "path-drain", link: link.id };
    const sent = this.inputPath === "peer" && this.peer?.handoff
      ? this.peer.sendControl(marker)
      : this.send({ type: "event", event: "sdk-path-drain", payload: { link: link.id } });
    if (!sent) this.#cancelHandoff(true);
  }
  #betterPath(link) {
    const candidate = PEER_ROUTE[link.route];
    if (this.peer?.open || this.inputPath === "socket" && this.ready) {
      const rank = ROUTE_RANK[candidate] ?? 9, current = ROUTE_RANK[this.metrics.route] ?? 9;
      const fasterRelay = candidate === "turn" && this.metrics.route === "relay" &&
        this.metrics.roundTripMs !== null && link.probeRtt + 5 < this.metrics.roundTripMs;
      if (rank > current || rank === current && !fasterRelay) return false;
    }
    return true;
  }
  #cancelHandoff(replay, notify = true) {
    const pending = this.handoff;
    if (!pending) return;
    this.handoff = null; clearTimeout(pending.timer);
    // A drain owns the candidate's completion deadline. Cancelling it must also close the
    // candidate, so neither late acknowledgements nor future checks can strand an open link.
    if (this.probe === pending.link) this.#discardProbe(notify);
    const active = this.peer;
    if (replay) this.#replayInput(pending.queue);
    if (replay && active && this.peer !== active) this.#refreshInput();
  }
  #adoptPeer(link, handoff) {
    if (link !== this.probe || !link.open) return;
    if (this.socketReturn || this.inputBacklog.pending.length) return this.#discardProbe();
    if (!this.#betterPath(link)) return this.#discardProbe();
    if (handoff && !link.sendControl({ type: "path-active" })) return this.#discardProbe();
    const previous = this.peer, queued = this.handoff?.queue ?? [];
    clearTimeout(this.handoff?.timer);
    this.handoff = null;
    clearTimeout(link.checkTimer);
    this.probe = null; this.peer = link; this.linkId = link.id;
    link.handoff = handoff;
    // Sending path-active does not confirm game-side promotion. The previous peer can
    // still own input when socket fallback overtakes it, even after we close it locally.
    // This drain confirmed the previous peer's activation, so older IDs are no longer needed.
    link.previousLinkId = previous?.id;
    this.inputPath = "peer";
    // Drain every queued state before refreshing the latest held state on the new route.
    this.#replayInput(queued);
    previous?.close(false);
    if (this.peer !== link) { this.#refreshInput(); return; }
    this.#usePath("peer", true);
    // A queued send or the refresh itself can synchronously retire the adopted link.
    if (this.peer !== link) return;
    this.turnReported = 0;
    this.emit("path-check", { phase: "upgraded", route: this.metrics.route });
  }
  #usePath(path, force = false, refresh = true) {
    if (this.inputPath === path && !force) return;
    this.inputPath = path;
    this.pendingPings.clear();
    this.pacer.configure(this.pacingFor(path));
    this.updateConnection({ state: this.ready ? "connected" : this.metrics.state, roundTripMs: null });
    this.emit("route", this.metrics);
    if (refresh) this.#refreshInput();
  }
  #refreshInput() {
    if (this.ready) {
      const timing = this.features.has("input-time") ? { at: performance.now() } : {};
      this.pacer.update(this.lastState, timing);
      this.pacer.flush(timing);
      this.pingRoute = this.inputPath === "peer" ? this.peer?.route : null;
      this.#startPings();
    }
  }
  #peerControl(frame, link) {
    if (link === this.probe && frame.type === "path-ready") {
      link.handoff = true;
      link.probeRtt = performance.now() - link.probeAt;
      this.#beginHandoff(link);
      return;
    }
    if (link === this.probe && frame.type === "path-drained") {
      if (this.handoff?.link === link) this.#adoptPeer(link, true);
      return;
    }
    if (link !== this.peer) return;
    if (frame.type !== "feedback") return;
    try {
      const valid = validateFeedback(frame);
      this.emit("feedback", { v: VERSION, type: "feedback", ...valid });
    } catch {}
  }
  #sendInput(bytes, { repeat, edge, replay = false }) {
    if (this.handoff) {
      if (this.handoff.queue.length >= 256) this.#cancelHandoff(true);
      else { this.handoff.queue.push({ bytes: new Uint8Array(bytes), options: { repeat, edge } }); return true; }
    }
    const frame = () => ({ bytes: new Uint8Array(bytes), options: { repeat, edge, replay: true } });
    if (this.inputBacklog.pending.length || this.socketReturn) return this.inputBacklog.add(frame());
    const peer = this.peer;
    const sent = this.#writeInput(bytes, { repeat, edge });
    // A failed peer write may have partly returned to the socket. Own that exact state
    // before refreshing newer input; the pacer may otherwise supersede its retry.
    const owned = !sent && this.socketReturn ? this.inputBacklog.add(frame()) : sent;
    if (peer && this.peer !== peer && !replay) this.#refreshInput();
    return owned;
  }
  #replayInput(frames) {
    // A handoff owns at most 256 frames. Transfer the whole list before any send can
    // synchronously fall back and append a latest-state refresh behind these edges.
    if (!this.inputBacklog.add(...frames.map(frame => ({ ...frame, options: { ...frame.options, replay: true } }))))
      this.socket?.close(4008, "Slow connection");
  }
  #writeInput(bytes, { repeat, edge }) {
    if (this.inputPath === "peer" && this.peer) {
      // Keeping full states on one ordered channel prevents a newer analog packet from
      // overtaking and erasing a short button press on the reliable channel.
      const reliable = this.peer.handoff || edge && this.pacingFor("peer", this.peer.route).reliableEdges;
      if (reliable ? this.peer.sendReliable(bytes) : this.peer.sendInput(bytes, { priority: edge })) return true;
      // Keep ownership of this frame, including during a detached replay. A newer
      // refresh would otherwise erase a queued tap or overtake its binary sequence.
      this.#peerState(this.peer, "failed", false);
    }
    if (repeat && this.inputPath === "peer") return false;
    if (!this.ready || this.socket?.readyState !== 1) return false;
    return this.#sendSocketInput(bytes, repeat, edge);
  }
  // Returns whether the transport accepted the frame, so the pacer can retry the current state.
  #sendSocketInput(bytes, repeat, edge) {
    if (this.wire) return this.#writeSocketInput(bytes, edge || priorityBinary(bytes));
    // A game that predates wire format 1 receives the full state as JSON, built from these
    // bytes (a replayed frame carries its own state). Repeats keep their original state,
    // sequence and touch time, including when an analog update is waiting in the pacer.
    // They refresh liveness without adding clock samples.
    // Backlog ownership copies the bytes, so object identity cannot identify a repeat.
    const wireSeq = bytes[1] | bytes[2] << 8;
    if (!this.jsonFrame || this.jsonFrame.wireSeq !== wireSeq) {
      const { input: state, at } = decodeInput(bytes, { timing: this.features.has("input-time") });
      const frame = { type: "input", seq: this.jsonSeq++, axes: state.axes, buttons: state.buttons };
      if (this.features.has("input-time")) frame.at = at;
      if (state.motion) frame.motion = state.motion;
      // Every superseding frame keeps a motion clear until the transport accepts one.
      else if (this.sentJSONMotion) frame.motion = { accel: [0, 0, 0], gyro: [0, 0, 0] };
      this.jsonFrame = { frame: structuredClone(frame), hasMotion: !!state.motion, wireSeq };
    }
    const { frame, hasMotion } = this.jsonFrame;
    // Earlier JSON hosts ignored duplicate seq before refreshing liveness. Keep their
    // increasing counter; negotiated timed peers can retain seq and skip duplicate samples.
    return this.#writeSocketInput(repeat && !this.features.has("input-time") ? { ...frame, seq: this.jsonSeq++ } : frame, true, hasMotion);
  }
  #writeSocketInput(frame, priority = true, hasMotion = false) {
    const write = (value = frame, urgent = priority, motion = hasMotion) => {
      const sent = value instanceof Uint8Array ? sendBounded(this.socket, value, urgent) : this.send(value);
      if (sent && !(value instanceof Uint8Array)) this.sentJSONMotion = motion;
      return sent;
    };
    const returning = this.socketReturn;
    if (returning) {
      // Refresh the relay's input watchdog while the game still protects its peer, then retire
      // the peer; reuse exactly this state/sequence after retirement, never jump to lastState.
      // Nothing is retired until the refresh went out, and the notices use the reserve kept for
      // releases: a refused notice would let a late activation take the seat back.
      if (!returning.prime) {
        if (!write()) return false;
        returning.prime = { frame, priority, hasMotion };
      }
      while (returning.next < returning.ids.length * 2) {
        const id = returning.ids[Math.floor(returning.next / 2)];
        // This existing authenticated event route is independent of SDP/ICE/bye budgets.
        // New hosts consume it internally; older hosts still rely on the ordinary bye.
        const notice = returning.next % 2 === 0
          ? { type: "signal", link: id, data: { bye: true } }
          : { type: "event", event: "sdk-path-return", payload: { link: id } };
        if (!this.#sendNotice(notice)) return false;
        returning.next++;
      }
      const prime = returning.prime;
      if (!write(prime.frame, prime.priority, prime.hasMotion)) return false;
      this.socketReturn = null;
      return true;
    }
    return write();
  }
  #sendNotice(frame) {
    return this.ready && sendBounded(this.socket, JSON.stringify({ v: VERSION, ...frame }), true);
  }
  send(frame) {
    if (!this.ready || this.socket?.readyState !== 1) return false;
    if (frame.type === "command") {
      const { command, payload } = frame;
      if (command === "instruments") return this.readoutCommands.update(payload?.playerId, payload?.patch);
      if (command === "view") {
        const view = privateView(payload?.view);
        frame = { ...frame, payload: { ...payload, view } };
      }
      if (command === "view" || command === "remove") {
        const sent = this.#sendJSON(frame);
        if (sent) this.readoutCommands.forget(payload?.playerId);
        return sent;
      }
    }
    return this.#sendJSON(frame);
  }
  #sendJSON(frame) {
    if (!this.ready) return false;
    const data = JSON.stringify({ v: VERSION, ...frame });
    if (new TextEncoder().encode(data).byteLength > MAX_FRAME_BYTES) return false;
    return sendBounded(this.socket, data, priorityFrame(frame));
  }
  /** Sends binary bytes over the socket (a game answering on behalf of the relay path). */
  sendBinary(bytes) {
    if (this.ready && this.socket?.readyState === 1) {
      return sendBounded(this.socket, bytes, priorityBinary(bytes));
    }
    return false;
  }
  /** Reports the phone's network ("wifi", "cellular", ...) so the game can see it on this player. */
  setNetwork(network) {
    network = NETWORKS.includes(network) ? network : "unknown";
    const changed = network !== this.network;
    this.network = network;
    if (changed) { this.#reportConnection(); this.checkPath(); }
    if (network === this.sentNetwork) { this.statusUpdates.forget("network"); return; }
    // Only to servers that said they understand it (older desktop apps would refuse the frame).
    if (this.ready && this.statusFrames) this.statusUpdates.update("network");
  }
  /**
   * Reports the controller's own settings to a computer that understands them (its welcome says
   * `settings: 1`), as rows: { id, title, value, options: [[value, title], ...], help? }. The
   * computer's owner may answer { type: "settings", set: { id: value } }, emitted as "settings".
   * Sent again after every reconnection.
   */
  reportSettings(rows) {
    this.settingRows = rows;
    if (this.ready && this.settingsFrames) this.statusUpdates.update("settings");
  }
  input(input, force = false, { at = performance.now() } = {}) {
    validateInputAt(at);
    this.lastState = quantize(input);
    if (!this.ready) return;
    this.pacer.update(this.lastState, this.features.has("input-time") ? { at } : {});
    if (force) this.pacer.flush(this.features.has("input-time") ? { at } : {});
  }
  event(event, payload = {}) {
    if (["swing", "flick", "remote-center"].includes(event)) validateRemoteEvent(event, payload);
    return this.send({ type: "event", event, payload });
  }
  /** What the phone drew, after its renderer finished. Diagnostic only. */
  viewResult(id, status) {
    const result = validateViewResult({ id, status });
    return this.features.has("view-result") && this.send({ type: "view-result", ...result });
  }
  /** Keep the latest state and report changes; replay it after a negotiated reconnect. */
  reportMotion(motion) {
    const clean = validateMotionState(motion);
    this.motionState = clean;
    if (JSON.stringify(clean) === JSON.stringify(this.sentMotionState)) { this.statusUpdates.forget("motion"); return false; }
    return this.ready && this.features.has("motion-state") && this.statusUpdates.update("motion");
  }
  command(command, payload = {}) {
    return this.send({ type: "command", command, payload });
  }
  registerFeedbackCatalog(entries) {
    return this.send({
      type: "command",
      command: "feedback-catalog",
      payload: { entries: validateCatalog(entries, this.endpoint) },
    });
  }
  playFeedback(playerId, cue, options = {}) {
    return this.send({
      type: "command",
      command: "feedback",
      payload: { playerId, ...validateFeedback({ ...options, mode: "cue", cue }) },
    });
  }
  rumble(playerId, options) {
    return this.send({
      type: "command",
      command: "feedback",
      payload: { playerId, ...validateFeedback({ ...options, mode: "rumble" }) },
    });
  }
  stopFeedback(playerId, channel = "all") {
    return this.send({
      type: "command",
      command: "feedback",
      payload: { playerId, ...validateFeedback({ mode: "stop", channel }) },
    });
  }
  neutralize() {
    if (this.role === "player") this.input(NEUTRAL(), true);
    else this.lastState = NEUTRAL();
  }
  close() {
    this.neutralize();
    this.closed = true;
    this.#cancelHandshake?.();
    this.#cancelHandshake = null;
    this.readoutCommands.close();
    this.statusUpdates.close();
    clearTimeout(this.retryTimer);
    clearInterval(this.pingTimer);
    this.pacer.stop();
    this.#stopPeer(true);
    // Shutdown notices (such as a probe's bye from the teardown above) get one attempt: no retry
    // may outlive the session, since it can never be ready again.
    this.notices.close(); this.pongs.close();
    this.connectionReports.close();
    this.unwatchPath?.();
    this.socket?.close(1000, "Leaving");
    this.ready = false;
  }
  static fromQR(qr, options = {}) {
    return new Session({ ...parseJoinURL(qr), ...options });
  }
}
