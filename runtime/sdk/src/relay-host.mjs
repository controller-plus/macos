// Host a game with no server of your own.
//
// Works in a browser page (including a file opened from disk) and in Node 22+.
//
//   import { createRoom } from "https://controller.plus/sdk/src/relay-host.mjs";
//   const room = await createRoom({ game: { id: "space-race", name: "Space Race" } });
//   document.querySelector("img#qr").src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(room.qrSVG);
//   room.on("join", ({ playerId, name, resumed }) => resumed ? resumeShip(playerId) : addShip(playerId, name));
//   room.on("input", ({ playerId, input }) => steer(playerId, input.axes[0], input.buttons[0]));
//   room.on("disconnect", ({ playerId }) => pauseShip(playerId));
//   room.on("removed", ({ playerId }) => removeShip(playerId));
//
// input.axes: [leftX, leftY, rightX, rightY], each -1..1 (down and right are positive).
// input.buttons: 16 values 0..1 in the standard gamepad order (0 = bottom face button).
//
// How players reach the game is handled for you. Phones meet the game through the Controller+
// relay, then connect peer to peer (WebRTC) whenever the two networks allow it; the relay only
// carries the introduction, and input if no direct route works. Gamepads plugged into this
// computer join as players too (localControllers: false turns that off). The "route" event
// tells you how each phone is connected: "lan", "p2p", "turn" (a nearby relay) or "relay".
//
// The room opens on the nearest relay controller.plus lists (src/relays.mjs), and later rooms
// stay on that relay while it answers; createRoom({ relay }) names one instead.
//
// If your game already has a server, ControllerHost (adapters/node-host.mjs) accepts phones
// directly.
import { Session } from "./client.mjs";
import { sharedRelayChooser } from "./relays.mjs";
import { motionRevision, normalizeMotionInput } from "./motion-compatibility.mjs";
import { PeerLink, PEER_EXTENSIONS, validSignal } from "./peer.mjs";
import { KIND, InputTrack, recoveryState, decodeInput, decodeRelayed, decodePing, encodePong, frameKind } from "./wire.mjs";
import { NEUTRAL, fromGamepad } from "./controls.mjs";
import { browserGamepads } from "./browser-gamepads.mjs";
import { validateRequires, FEATURES, negotiateFeatures, validateMotionState, validateViewResult, validateEvent, validateConnectionReport } from "./protocol.mjs";
import { ConnectionUpdates, playerConnection } from "./player-connection.mjs";
import { InputClock } from "./timing.mjs";
import { validateFeedback } from "./feedback.mjs";
import { viewFor, validateSurfacePatch, mergeSurfacePatch } from "./surface.mjs";
import { SurfacePatchUpdates, supportsSurfacePatch } from "./surface-patches.mjs";
import { InstrumentUpdates, mergeInstruments, privateView } from "./instruments.mjs";
import { RetryQueue } from "./output.mjs";
// Re-exported so a game needs one import: movement(input) -> [x, y] from the stick and D-pad.
export { movement, BUTTONS, NEUTRAL } from "./controls.mjs";
export { trackPlayers, hasVolumeKeys } from "./players.mjs";
export { remotePointer, remoteAngles, remoteSwing, createRemotePlayer } from "./remote.mjs";

export const DEFAULT_RELAY = "https://controller.plus";
// A relay that could not be reached (no answer, or a server error): another may take the room.
const unreachable = new WeakSet();

// A chooser may serve other games, and a custom fetch may ignore its signal. Stop
// waiting in either case. Only cancel resources owned by this particular attempt.
function cancellation(signal) {
  return signal.reason === undefined ? new DOMException("Room creation cancelled.", "AbortError") : signal.reason;
}

async function cancellable(signal, start, cancel) {
  if (signal.aborted) throw cancellation(signal);
  let onAbort;
  const stopped = new Promise((_, reject) => {
    onAbort = () => {
      reject(cancellation(signal));
      cancel?.();
    };
  });
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([stopped, start()]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

// The address of the page a browser game runs on, without its query and fragment. Local pages,
// engines and servers send none.
function gamePage() {
  const at = globalThis.document?.location;
  return at?.protocol === "https:" ? at.origin + at.pathname : null;
}

export async function createRoom({
  game,
  maxPlayers,
  // A relay origin to open the room on. Without one, the nearest relay controller.plus lists.
  relay,
  // A RelayChooser (src/relays.mjs) to share between hosts; by default one per page or program.
  relays,
  allowedOrigins,
  WebSocketImpl = globalThis.WebSocket,
  fetchImpl = globalThis.fetch,
  signal,
  peer = true,
  RTCPeerConnectionImpl = globalThis.RTCPeerConnection,
  localControllers = true,
  // The oldest Controller+ app this game works with, e.g. { controller: "0.2.0" } (or one per
  // platform). Phones on an older app are told to update, and the game gets an "outdated" event.
  requires,
  features = FEATURES,
  signalFilter,
  inputFilter,
} = {}) {
  if (!game || typeof game.id !== "string" || typeof game.name !== "string")
    throw new TypeError('createRoom needs game: { id: "my-game", name: "My Game" }.');
  const needs = validateRequires(requires ?? game.requires);
  const checkCancelled = () => { if (signal?.aborted) throw cancellation(signal); };
  const wait = (start, cancel) => signal ? cancellable(signal, start, cancel) : start();
  checkCancelled();
  const page = gamePage();
  const open = async (base) => {
    checkCancelled();
    // Bound both waiting for headers and reading the body. A custom fetch implementation
    // may ignore the abort signal, so a late response must also lose the race.
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    let response, timer, onAbort;
    const deadline = new Promise((_, reject) => {
      onAbort = () => {
        reject(cancellation(signal));
        controller?.abort();
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      timer = setTimeout(() => {
        const error = new Error("Room creation timed out.");
        error.code = "room_timeout";
        // A refusal is final even if its error body never arrives.
        if (!response || response.ok || response.status >= 500) unreachable.add(error);
        reject(error);
        controller?.abort();
      }, 8000);
    });
    try {
      try {
        response = await Promise.race([fetchImpl(base + "/relay/api/rooms", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          ...(controller ? { signal: controller.signal } : {}),
          body: JSON.stringify({
            game: { id: game.id, name: game.name, ...(needs ? { requires: needs } : {}) },
            ...(maxPlayers ? { maxPlayers } : {}),
            ...(allowedOrigins ? { allowedOrigins } : {}),
            ...(page ? { page } : {}),
          }),
        }), deadline]);
      } catch (error) {
        checkCancelled();
        if (error && typeof error === "object" && error.name !== "AbortError") unreachable.add(error);
        throw error;
      }
      checkCancelled();
      const created = await Promise.race([response.json().catch(() => ({})), deadline]);
      checkCancelled();
      if (!response.ok) {
        const error = new Error(created.message || `The relay refused the room (${created.error || response.status}).`);
        error.code = created.error || "relay_error";
        if (response.status >= 500) unreachable.add(error);
        throw error;
      }
      return created;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  };
  // A named relay is used as it is. Otherwise the nearest listed relay, and once more on the
  // best of the others if that relay does not answer (a refusal is final).
  const chooser = relay === undefined || relay === null ? relays ?? sharedRelayChooser(fetchImpl) : null;
  let base = chooser ? await wait(() => chooser.choose()) : new URL(relay).origin;
  let created;
  try {
    created = await open(base);
  } catch (error) {
    checkCancelled();
    if (!chooser || !unreachable.has(error)) throw error;
    chooser.failed(base);
    const next = await wait(() => chooser.choose({ exclude: base }));
    if (next === base) throw error;
    created = await open(base = next);
  }
  checkCancelled();
  const room = new RelayRoom(created, WebSocketImpl, { peer, RTCPeerConnectionImpl, localControllers, game, features, signalFilter, inputFilter });
  if (chooser) {
    // The relay is measured again only after it stopped answering; a room never moves.
    room.session.on("disconnected", () => { if (!room.closed) chooser.failed(base); });
    room.session.on("welcome", () => chooser.answered(base));
  }
  // Close on the abort event itself, before a late welcome can activate the session.
  const closePending = () => { try { room.close(); } catch {} };
  try {
    await wait(() => room.session.connect(), closePending);
    checkCancelled();
  } catch (error) {
    if (!signal?.aborted) chooser?.failed(base);
    // Stop the half-built room's timers and listeners; the relay ends a room nobody joined soon.
    closePending();
    checkCancelled();
    throw error;
  }
  // At most every ten minutes, time the relays in the background for the next room.
  chooser?.check().catch(() => {});
  return room;
}

const linkId = (value) => typeof value === "string" && /^[a-z0-9]{4,16}$/.test(value);

// An unplugged local gamepad keeps its seat as long as a dropped phone does.
const LOCAL_PAD_KEEP_MS = 300000;
export class RelayRoom {
  #roomState = "open";
  #seatStates = new WeakMap();
  #listenerErrors = null;
  #retiringPeers = new Set();
  constructor(created, WebSocketImpl, { peer = true, RTCPeerConnectionImpl = globalThis.RTCPeerConnection, localControllers = true, game, features = FEATURES, signalFilter, inputFilter } = {}) {
    this.code = created.room;
    // The relay this room lives on (its origin), from the room's socket address.
    this.relay = (() => { try { const u = new URL(created.endpoint); return (u.protocol === "wss:" ? "https://" : "http://") + u.host; } catch { return null; } })();
    this.joinURL = created.joinURL;
    // Six characters a player can type under ENTER CODE instead of scanning; null from an older
    // relay or when it could not register one. code is the room's id on the relay, not for typing.
    this.joinCode = typeof created.joinCode === "string" ? created.joinCode : null;
    this.qrSVG = created.qrSVG;
    this.expires = created.expires;
    this.players = new Map();
    this.signalFilter = signalFilter;
    this.inputFilter = inputFilter;
    this.connectionUpdates = new ConnectionUpdates((playerId, connection) => !this.#present(playerId) || this.#dispatch(() => this.#emit("player-connection", { playerId, connection })));
    this.views = new Map();
    this.sentViews = new Map();
    this.screens = new Map();
    this.viewUpdates = new RetryQueue(id => {
      if (!this.#present(id) || this.replayViews) return true;
      return this.#sendView(id, this.views.get(id));
    });
    this.removalUpdates = new RetryQueue(id => {
      if (this.closed || this.replayViews || this.#seatState(this.players.get(id)) !== "removal-pending") return true;
      return this.session.command("remove", { playerId: id });
    });
    this.defaultView = { kind: "gamepad", ...(game ? { title: game.name } : {}) };
    this.instrumentUpdates = new InstrumentUpdates(id => {
      const view = this.views.get(id);
      return !view || !this.#present(id) || this.replayViews || this.#sendView(id, view);
    });
    this.surfaceUpdates = new SurfacePatchUpdates((id, patch) => {
      const player = this.players.get(id);
      if (!this.#present(id, player) || this.replayViews) return;
      if (supportsSurfacePatch(this.session.features, patch)) {
        const sent = this.session.command("surface-patch", { playerId: id, patch });
        if (sent !== false && this.#present(id, player)) this.sentViews.delete(id);
        return sent;
      }
      return this.#sendView(id, this.views.get(id));
    });
    this.listeners = new Map();
    this.links = new Map();
    this.pendingLinks = new Map();
    this.tracks = new Map();
    this.clocks = new Map();
    this.jsonSequences = new Map();
    this.ice = [];
    this.RTCPeerConnectionImpl = RTCPeerConnectionImpl;
    this.peerEnabled = peer && typeof RTCPeerConnectionImpl === "function";
    this.session = new Session({
      endpoint: created.endpoint,
      room: created.room,
      token: created.hostToken,
      role: "host",
      WebSocketImpl,
      reconnect: true,
      wire: true,
      peer: this.peerEnabled,
      RTCPeerConnectionImpl,
      features,
    });
    const s = this.session;
    // Phones on a direct link keep playing when only the relay stops answering; the socket is
    // then left to close on its own.
    s.playsDirectly = () => [...this.links.values()].some(entry => entry.link.open);
    const on = (type, callback) => s.on(type, value => this.#dispatch(() => callback(value)));
    on("welcome", (f) => {
      this.viewUpdates.close();
      this.removalUpdates.close();
      this.sentViews.clear();
      this.clocks.clear();
      this.jsonSequences.clear();
      this.acceptsPeerRetry = f.peerRetry === 1 && !!f.peer;
      this.ice = Array.isArray(f.peer?.ice) ? f.peer.ice : [];
      // Views changed while the host was offline go out again once the roster says who is still
      // seated (seats can expire or be removed meanwhile).
      this.replayViews = true;
    });
    on("state", (frame) => this.#finish(() => {
      const list = frame.room?.players || [];
      const replay = this.replayViews;
      this.replayViews = false;
      this.#roster(list);
      if (this.closed) return;
      if (replay) {
        for (const playerId of this.removing) this.removalUpdates.update(playerId);
        for (const playerId of this.views.keys()) {
          this.instrumentUpdates.cancelPending(playerId);
          this.surfaceUpdates.cancelPending(playerId);
          this.viewUpdates.update(playerId);
        }
      }
    }));
    on("device-input", (f) => this.#relayInput(f));
    on("binary", ({ bytes, path }) => {
      if (path !== "socket" || frameKind(bytes) !== KIND.RELAYED) return;
      try {
        const { playerId, frame } = decodeRelayed(bytes);
        if (this.players.has(playerId)) this.#frame(playerId, frame, null);
      } catch {}
    });
    on("signal", (f) => this.#signal(f));
    on("device-left", (f) => this.#left(f));
    on("player-event", (f) => {
      const player = this.players.get(f.playerId);
      if (!this.#live(f.playerId, player)) return;
      try { validateEvent(f); } catch { return; }
      if (f.event === "sdk-path-drain") { this.#drained(f.playerId, f.payload?.link); return; }
      if (f.event === "sdk-path-return") {
        // The relay supplies playerId from the authenticated seat. Retire its exact
        // link, including a candidate whose queued activation arrives after fallback.
        const pending = this.pendingLinks.get(f.playerId);
        if (pending && pending.id === f.payload?.link) this.#dropPendingLink(f.playerId, false);
        const entry = this.links.get(f.playerId);
        if (entry && entry.id === f.payload?.link) entry.link.close(false);
        return;
      }
      this.#emit("event", { playerId: f.playerId, event: f.event, payload: f.payload });
      if (!this.#live(f.playerId, player)) return;
      const p = f.payload;
      // A phone's answer to a feedback request with an id (what it did, not proof of output).
      if (f.event === "feedback-result" && p && typeof p.id === "string" && p.id.length <= 64 && ["played", "fallback", "unavailable", "rate_limited"].includes(p.status))
        this.#emit("feedback-result", { playerId: f.playerId, id: p.id, status: p.status });
    });
    // A phone whose Controller+ app is older than this game needs: it was told to update.
    on("player-outdated", (f) => this.#emit("outdated", { name: f.name, app: f.app ?? null, minimum: f.minimum, url: f.url }));
    on("status", f => {
      const player = this.players.get(f.playerId);
      if (!this.#live(f.playerId, player)) return;
      if (s.features.has("motion-state") && f.motion !== undefined) {
        try { this.#motion(f.playerId, validateMotionState(f.motion)); } catch {}
      }
      if (!this.#live(f.playerId, player)) return;
      if (s.features.has("connection-info") && f.connection !== undefined) {
        try { this.#connection(f.playerId, validateConnectionReport(f.connection)); } catch {}
      }
    });
    on("view-result", f => {
      if (!s.features.has("view-result") || !this.#live(f.playerId)) return;
      try { this.#emit("view-result", { playerId: f.playerId, ...validateViewResult(f) }); } catch {}
    });
    on("error", (f) => this.#emit("error", f));
    on("connection", (info) => this.#emit("connection", info));
    on("disconnected", () => this.#finish(errors => {
      this.viewUpdates.close();
      this.removalUpdates.close();
      this.instrumentUpdates.close();
      this.surfaceUpdates.close();
      this.replayViews = true;
      this.sentViews.clear();
      for (const id of new Set([...this.links.keys(), ...this.pendingLinks.keys()])) this.#attempt(errors, () => this.#dropLink(id, false));
      for (const [id, p] of this.players) if (p.source === "phone" && this.#present(id, p)) {
        this.#track(id).set(NEUTRAL()); this.#input(id, NEUTRAL());
        if (!this.#present(id, p)) continue;
        p.connection = playerConnection(false, p.connection);
        this.connectionUpdates.update(id, p.connection, true);
      }
    }));
    this.sweep = setInterval(() => this.#dispatch(() => {
      for (const [id, track] of this.tracks)
        if (this.#present(id) && track.stale()) {
          track.set(NEUTRAL());
          this.#input(id, track.input);
        }
    }), 250);
    this.sweep.unref?.();
    if (localControllers) this.#watchGamepads();
  }
  // join, leave, input, event, route, error, connection
  on(type, callback) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(callback);
    return () => this.listeners.get(type)?.delete(callback);
  }
  get lifecycle() { return this.#roomState; }
  get closed() { return this.#roomState !== "open"; }
  // Compatibility snapshot; seat lifecycle is the only source of removal state.
  get removing() { return new Set([...this.players].filter(([, p]) => this.#seatState(p) === "removal-pending").map(([id]) => id)); }
  #seatState(player) { return player ? this.#seatStates.get(player) ?? "present" : "retired"; }
  #installPlayer(id, player) {
    this.#seatStates.set(player, "present");
    Object.defineProperty(player, "lifecycle", { get: () => this.#seatState(player) });
    this.players.set(id, player);
    return player;
  }
  #present(id, player = this.players.get(id)) {
    return !this.closed && !!player && this.players.get(id) === player && this.#seatState(player) === "present";
  }
  #live(id, player = this.players.get(id)) { return this.#present(id, player) && !!player.connected; }
  #ownsPeer(id, entry) {
    return !!entry && this.#live(id, entry.player) && !entry.link.closed &&
      (this.links.get(id) === entry || this.pendingLinks.get(id) === entry);
  }
  #dispatch(callback) { return this.closed ? false : callback(); }
  #attempt(errors, callback) {
    try { return callback(); }
    catch (error) { errors.push(error); }
  }
  // Lifecycle work completes before listener errors leave its outermost operation.
  #finish(callback) {
    if (this.#listenerErrors) return callback(this.#listenerErrors);
    const errors = [];
    this.#listenerErrors = errors;
    let result;
    try { result = callback(errors); }
    finally { this.#listenerErrors = null; }
    if (errors.length) throw new AggregateError(errors, errors.map(error => error?.message ?? String(error)).join("; "));
    return result;
  }
  #emit(type, value, errors = this.#listenerErrors, valid) {
    const id = value?.playerId;
    const player = this.players.get(id);
    valid ??= type === "peer" ? () =>
      [this.links.get(id), this.pendingLinks.get(id)].some(entry => entry?.context === value && this.#ownsPeer(id, entry))
      : type === "active-link" ? () => value.current ? value.current.isActive() : this.#roomState !== "closed" && !this.links.has(id)
      : type === "relay-input" ? () => this.#live(id, player)
      : id === undefined ? () => !this.closed : () => this.#present(id, player);
    for (const callback of this.listeners.get(type) || []) {
      if (!valid()) return false;
      if (errors) this.#attempt(errors, () => callback(value));
      else callback(value);
    }
    return valid();
  }
  #track(id) {
    let track = this.tracks.get(id);
    if (!track) this.tracks.set(id, (track = new InputTrack()));
    return track;
  }
  #input(playerId, sample, at, recovery, p = this.players.get(playerId)) {
    if (!this.#present(playerId, p)) return;
    let input;
    try { input = normalizeMotionInput(sample, p.motionRevision); } catch { return; }
    const received = performance.now();
    let time = received;
    if (at !== undefined && this.session.features.has("input-time")) {
      let clock = this.clocks.get(playerId);
      if (!clock) this.clocks.set(playerId, clock = new InputClock());
      time = clock.sample(at, received);
    }
    const event = { playerId, name: p.name, input, source: p.source || "phone", time };
    if (!recovery) return this.#emit("input", event);
    if (recovery === sample) return this.#emit("input", { ...event, recovered: true });
    // A listener can replace a player or release the controls in the first callback.
    const owner = this.links.get(playerId);
    const current = () => this.#live(playerId, p) && this.links.get(playerId) === owner &&
      this.tracks.get(playerId)?.input === sample;
    this.#finish(errors => {
      this.#emit("input", { ...event, input: recovery, recovered: true }, errors, current);
      if (current()) this.#emit("input", event, errors, current);
    });
  }
  /** Ask only the currently seated phone to try a direct path. The relay remains live. */
  retryDirect(playerId) {
    const player = this.players.get(playerId);
    if (!this.acceptsPeerRetry || !this.session.ready || !this.#live(playerId, player) ||
        player.source !== "phone" || !Number.isSafeInteger(player.link) ||
        !["relay", "turn"].includes(player.route) || this.pendingLinks.has(playerId)) return false;
    return this.session.command("retry-peer", { playerId, link: player.link });
  }

  clock(playerId) { return this.clocks.get(playerId)?.read() ?? null; }
  #connection(playerId, report, immediate = false) {
    const p = this.players.get(playerId);
    if (!this.#present(playerId, p)) return;
    const network = report.network ?? p.network ?? "unknown";
    if (network !== p.network) { p.network = network; this.#emit("status", { playerId, name: p.name, network }); }
    if (!this.#present(playerId, p)) return;
    p.connection = playerConnection(p.connected, { ...p.connection, ...report, network });
    this.connectionUpdates.update(playerId, p.connection, immediate);
  }
  #motion(playerId, motion) {
    const p = this.players.get(playerId);
    if (this.#present(playerId, p) && JSON.stringify(p.motion) !== JSON.stringify(motion)) {
      p.motion = motion;
      this.#emit("status", { playerId, motion: { ...motion } }, null);
    }
  }
  #roster(list) {
    return this.#finish(errors => {
      const previous = new Map(this.players);
      for (const p of list) {
        if (this.closed) return;
        // A nested roster may already have installed a newer lifetime for this
        // seat. Neither this row nor this snapshot's expiry sweep owns it.
        if (this.players.get(p.id) !== previous.get(p.id)) continue;
        this.#attempt(errors, () => this.#rosterPlayer(p));
      }
      for (const [id, gone] of previous) {
        if (this.closed) return;
        if (this.players.get(id) === gone && gone.source === "phone" && !list.some(p => p.id === id))
          this.#attempt(errors, () => this.#removePlayer(id, gone, this.#seatState(gone) === "removal-pending" ? "removed" : "expired"));
      }
    });
  }
  #rosterPlayer(p) {
    const known = this.players.get(p.id);
    // A pending removal cannot be undone by another roster or socket incarnation.
    if (known && !this.#present(p.id, known)) return;
    const wasConnected = known?.connected, oldNetwork = known?.network ?? "unknown", oldState = known?.connection?.state;
    const resumed = known && (p.link !== undefined && p.link !== known.link || p.connected && !known.connected);
    if (resumed) {
      this.#emit("reconnect", { playerId: p.id, previousLink: known.link, link: p.link });
      if (!this.#present(p.id, known)) return;
      this.#seatStates.set(known, "retired");
      this.#track(p.id).restart(); this.clocks.delete(p.id); this.jsonSequences.delete(p.id);
    }
    let report = resumed ? {} : known?.connection ?? {};
    if (p.connection && this.session.features.has("connection-info")) {
      try { report = validateConnectionReport(p.connection); } catch {}
    }
    const network = p.connection?.network ?? p.network ?? report.network ?? "unknown";
    const reservedUntil = p.connected ? null : Number.isSafeInteger(p.reservedUntil) ? p.reservedUntil : known?.reservedUntil ?? null;
    const next = { id: p.id, name: p.name, connected: p.connected, link: p.link, source: "phone", app: p.app ?? null, motionRevision: motionRevision(p.motionRevision), network, reservedUntil,
      // What the phone can do, where the relay passes it on.
      capabilities: Array.isArray(p.capabilities) ? p.capabilities.filter(c => typeof c === "string").slice(0, 32) : [],
      connection: playerConnection(p.connected, { ...report, network }),
      route: resumed ? "relay" : known?.route || "relay", roundTripMs: resumed ? null : known?.roundTripMs ?? null, features: new Set(negotiateFeatures(p.features)) };
    // Metadata updates keep the same lifetime; reconnect retires the old one.
    const player = known && !resumed ? Object.assign(known, next) : this.#installPlayer(p.id, next);
    if (resumed) {
      this.#dropLink(p.id, false);
      if (!this.#present(p.id, player)) return;
      this.#track(p.id).set(NEUTRAL()); this.#input(p.id, NEUTRAL());
    }
    if (!this.#present(p.id, player)) return;
    if (p.motion && this.session.features.has("motion-state")) {
      try { this.#motion(p.id, validateMotionState(p.motion)); } catch {}
    }
    if (!this.#present(p.id, player)) return;
    if (known && oldNetwork !== network) this.#emit("status", { playerId: p.id, name: p.name, network });
    if (!this.#present(p.id, player)) return;
    this.connectionUpdates.update(p.id, player.connection, !known || resumed || p.connected !== wasConnected || oldState !== player.connection.state);
    if (!this.#present(p.id, player)) return;
    if (p.connected && !wasConnected) this.#emit("join", { playerId: p.id, name: p.name, source: "phone", app: p.app ?? null, capabilities: [...player.capabilities], network: p.network ?? "unknown", resumed: !!known });
    if (!this.#present(p.id, player)) return;
    if (!p.connected && wasConnected) {
      this.#dropLink(p.id, false);
      if (!this.#present(p.id, player)) return;
      this.#track(p.id).set(NEUTRAL()); this.#input(p.id, NEUTRAL());
      if (!this.#present(p.id, player)) return;
      this.#emit("leave", { playerId: p.id, name: p.name });
      if (!this.#present(p.id, player)) return;
      this.#emit("disconnect", { playerId: p.id, name: p.name, reservedUntil });
    }
  }
  #forgetPlayer(id) {
    this.connectionUpdates.forget(id);
    this.views.delete(id);
    this.sentViews.delete(id);
    this.viewUpdates.forget(id);
    this.removalUpdates.forget(id);
    this.session.readoutCommands.forget(id);
    this.instrumentUpdates.forget(id);
    this.surfaceUpdates.forget(id);
    this.tracks.delete(id);
    this.clocks.delete(id);
    this.jsonSequences.delete(id);
  }
  #removePlayer(id, player, reason) {
    this.#seatStates.set(player, "removed");
    this.players.delete(id);
    this.#forgetPlayer(id);
    this.#dropLink(id, false);
    const valid = () => !this.closed && !this.players.has(id) && this.#seatState(player) === "removed";
    try {
      if (player.connected) this.#emit("leave", { playerId: id, name: player.name }, this.#listenerErrors, valid);
      this.#emit("removed", { playerId: id, name: player.name, reason }, this.#listenerErrors, valid);
    } finally { this.#seatStates.set(player, "retired"); }
  }
  // Input the relay sends as JSON: phones that predate wire format 1, and the relay's own
  // release of a phone that left. A phone on a direct link is not overruled by the relay.
  #relayInput(f) {
    const player = this.#acceptRelayInput(f);
    if (!player || this.links.get(f.playerId)?.link.open) return;
    const track = this.#track(f.playerId);
    if (f.wire === 1 && f.seq !== undefined) {
      const repeat = track.seq === f.seq;
      if (track.apply(f.seq, f.input)) this.#input(f.playerId, track.input, repeat ? undefined : f.at, track.recoveryInput, player);
      return;
    }
    if (f.seq !== undefined) {
      const previous = this.jsonSequences.get(f.playerId);
      if (previous && f.seq < previous.seq) return;
      const repeat = f.seq === previous?.seq;
      if (repeat && JSON.stringify(track.input) === JSON.stringify(f.input)) {
        // Refresh liveness without replaying the input or sampling its old timestamp.
        track.set(track.input);
        return;
      }
      let recovery;
      if (repeat) recovery = f.input;
      else if (previous && track.input !== previous.input && f.seq === previous.seq + 1 &&
          track.input.buttons.every(v => v === 0)) recovery = recoveryState(previous.input, f.input);
      track.set(f.input);
      if (!repeat) this.jsonSequences.set(f.playerId, { seq: f.seq, input: f.input });
      this.#input(f.playerId, f.input, repeat ? undefined : f.at, recovery, player);
      return;
    }
    track.set(f.input);
    this.#input(f.playerId, f.input, f.at, f.recovered === true ? f.input : undefined, player);
  }
  #acceptRelayInput(frame) {
    const player = this.players.get(frame.playerId);
    if (!this.#live(frame.playerId, player)) return false;
    try { if (this.inputFilter && this.inputFilter(frame) !== true) return false; } catch { return false; }
    if (!this.#live(frame.playerId, player)) return false;
    // Extensions need duplicate packets for liveness and native socket fallback,
    // including while a peer owns the SDK's snapshot stream.
    this.#emit("relay-input", frame);
    return this.#live(frame.playerId, player) && player;
  }
  #frame(playerId, bytes, link) {
    const player = this.players.get(playerId);
    const owner = link && [this.links.get(playerId), this.pendingLinks.get(playerId)].find(entry => entry?.link === link);
    if (!this.#live(playerId, player) || link && !this.#ownsPeer(playerId, owner)) return;
    const kind = frameKind(bytes);
    try {
      if (kind === KIND.INPUT) {
        let { seq, input, at } = decodeInput(bytes, { timing: this.session.features.has("input-time") && this.players.get(playerId)?.features.has("input-time") });
        if (!link) {
          const frame = { playerId, input, wire: 1, seq, ...(at === undefined ? {} : { at }) };
          if (!this.#acceptRelayInput(frame)) return;
          if (!this.#live(playerId, player)) return;
          input = frame.input;
        }
        const pending = this.pendingLinks.get(playerId);
        if (link && pending?.link === link) {
          // Negotiated handoffs activate only after the old stream's drain, never on input.
          // A phone that predates handoff still promotes its first link with its first input.
          if (pending.handoff || link.pendingDescriptions || !link.remoteExtensions || link.remoteExtensions.has("path-handoff")) return;
          if (!this.#promoteLink(playerId, pending)) return;
        }
        if (!this.#live(playerId, player) || link && (this.links.get(playerId) !== owner || !this.#ownsPeer(playerId, owner))) return;
        const track = this.#track(playerId);
        const repeat = track.seq === seq;
        if (track.apply(seq, input)) this.#input(playerId, track.input, repeat ? undefined : at, track.recoveryInput, player);
      } else if (kind === KIND.PING && link) {
        const { id, roundTripMs } = decodePing(bytes);
        link.reply(encodePong(id));
        if (!this.#ownsPeer(playerId, owner)) return;
        const p = player;
        if (p && roundTripMs !== null && p.roundTripMs !== roundTripMs) {
          p.roundTripMs = roundTripMs;
          this.#emit("route", { playerId, route: p.route, roundTripMs });
          if (!this.#live(playerId, player) || !this.#ownsPeer(playerId, owner) || this.links.get(playerId) !== owner) return;
          this.#connection(playerId, { pingMs: roundTripMs });
        }
      }
    } catch {}
  }
  #signal(f) {
    const playerId = f.playerId;
    const player = this.players.get(playerId);
    // The whole signal is checked before any link is created or replaced: a malformed offer must never
    // close a working peer or clear its history (direct-upgrade review 8).
    if (!this.#live(playerId, player) || !this.peerEnabled || !linkId(f.link) || !validSignal(f.data)) return;
    const data = f.data;
    let entry = [this.links.get(playerId), this.pendingLinks.get(playerId)].find(e => e?.id === f.link);
    try { if (this.signalFilter && this.signalFilter(f, entry?.context ?? null) !== true) return; } catch { return; }
    if (!this.#live(playerId, player) || entry && !this.#ownsPeer(playerId, entry)) return;
    if (data?.bye) {
      if (this.pendingLinks.get(playerId) === entry && entry) this.#dropPendingLink(playerId, false);
      else if (entry) this.#dropLink(playerId, false);
      return;
    }
    if (!entry) {
      if (!data?.description || data.description.type !== "offer") return;
      this.#dropPendingLink(playerId, false);
      if (!this.#live(playerId, player)) return;
      const id = f.link;
      const socket = this.session.socket;
      let created;
      const link = new PeerLink({
        role: "answer",
        extensions: PEER_EXTENSIONS,
        iceServers: this.ice,
        RTCPeerConnectionImpl: this.RTCPeerConnectionImpl,
        signal: (out) => !this.#ownsPeer(playerId, created) || !this.session.ready || this.session.socket !== socket ||
          this.session.command("signal", { playerId, link: id, data: out }),
        onInput: (bytes) => this.#dispatch(() => (this.links.get(playerId)?.link === link || this.pendingLinks.get(playerId)?.link === link) && this.#frame(playerId, bytes, link)),
        onControl: (frame) => this.#dispatch(() => this.#pathControl(playerId, link, frame)),
        onState: (state) => this.#dispatch(() => this.#linkState(playerId, link, state)),
      });
      entry = { id, link, player };
      this.pendingLinks.set(playerId, entry);
      created = entry;
      entry.context = Object.freeze({
        playerId, linkId: id, offer: data, link,
        get extensions() { return link.remoteExtensions === null ? null : new Set(link.remoteExtensions); },
        isActive: () => this.#ownsPeer(playerId, created) && this.links.get(playerId) === created,
        activateLegacy: () => this.#dispatch(() => {
          // This compatibility seam never bypasses the negotiated path drain.
          // Judge the current accepted description, never the first offer. An
          // in-flight reoffer also blocks activation until its outcome is known.
          if (!this.#ownsPeer(playerId, created) || !link.open || link.pendingDescriptions || !link.remoteExtensions || link.remoteExtensions.has("path-handoff") || created.handoff ||
              this.pendingLinks.get(playerId) !== created) return false;
          return this.#promoteLink(playerId, created);
        }),
      });
      this.#emit("peer", entry.context);
    }
    if (this.#ownsPeer(playerId, entry)) entry.link.receive(data);
  }
  #linkState(playerId, link, state) {
    const entry = this.links.get(playerId);
    if (entry?.link !== link) {
      const pending = this.pendingLinks.get(playerId);
      if (pending?.link === link && ["failed", "closed"].includes(state)) {
        this.#dropPendingLink(playerId, false);
      } else if (pending?.link === link && this.#ownsPeer(playerId, pending) && state === "open" && !pending.activationTimer) {
        // Opening clears PeerLink's connection deadline, but the phone may cancel
        // before activation and its signaling bye may never reach this host.
        pending.activationTimer = setTimeout(() => this.#dispatch(() => {
          if (this.pendingLinks.get(playerId) === pending) this.#dropPendingLink(playerId, true);
        }), 7000);
        pending.activationTimer.unref?.();
      }
      return;
    }
    if (state === "failed" || state === "closed") {
      return this.#finish(errors => {
        this.links.delete(playerId);
        this.#retiringPeers.add(link);
        this.#emit("active-link", { playerId, previous: entry.context, current: null });
        this.#attempt(errors, () => link.close(false));
        this.#retiringPeers.delete(link);
        if (!this.links.has(playerId)) this.#relayRoute(playerId, entry.player);
      });
    }
    if (!this.#ownsPeer(playerId, entry)) return;
    const p = entry.player, route = state === "open" ? link.route || "p2p" : "relay";
    if (p.route !== route) {
      p.route = route;
      this.#emit("route", { playerId, route, roundTripMs: p.roundTripMs });
      if (!this.#ownsPeer(playerId, entry) || this.links.get(playerId) !== entry) return;
      this.#connection(playerId, { route: ({ lan: "local", p2p: "peer" })[route] || route, pingMs: null });
    }
  }
  #pathControl(playerId, link, frame) {
    const entry = [this.links.get(playerId), this.pendingLinks.get(playerId)].find(e => e?.link === link);
    if (!this.#ownsPeer(playerId, entry)) return;
    if (frame.type === "path-probe") {
      entry.handoff = true;
      link.reply({ type: "path-ready" });
    } else if (frame.type === "path-drain" && entry.handoff) this.#drained(playerId, frame.link);
    else if (frame.type === "path-active" && entry.drained && this.pendingLinks.get(playerId) === entry) this.#promoteLink(playerId, entry);
    else if (frame.type === "connection-info" && entry.handoff && this.links.get(playerId) === entry) {
      try { this.#connection(playerId, validateConnectionReport(frame.connection)); } catch {}
    }
  }
  #drained(playerId, id) {
    const entry = this.pendingLinks.get(playerId);
    if (!this.#ownsPeer(playerId, entry) || entry.id !== id || !entry.handoff || !entry.link.open || entry.drained || entry.drainPending) return;
    entry.drainPending = true;
    entry.link.reply({ type: "path-drained" }, () => {
      if (!this.#ownsPeer(playerId, entry) || this.pendingLinks.get(playerId) !== entry) return;
      entry.drainPending = false;
      entry.drained = true;
    });
  }
  #promoteLink(playerId, entry) {
    if (!this.#ownsPeer(playerId, entry) || this.pendingLinks.get(playerId) !== entry || !entry.link.open) return false;
    return this.#finish(errors => {
      const old = this.links.get(playerId);
      clearTimeout(entry.activationTimer); entry.activationTimer = null;
      this.pendingLinks.delete(playerId);
      this.links.set(playerId, entry);
      if (old) this.#retiringPeers.add(old.link);
      // Publish the new owner before retiring the old peer, even on the same route.
      this.#emit("active-link", { playerId, previous: old?.context ?? null, current: entry.context });
      this.#attempt(errors, () => old?.link.close(false));
      if (old) this.#retiringPeers.delete(old.link);
      if (!entry.context.isActive()) return false;
      this.#linkState(playerId, entry.link, "open");
      return entry.context.isActive();
    });
  }
  #dropPendingLink(playerId, notify) {
    const pending = this.pendingLinks.get(playerId);
    if (!pending) return;
    this.pendingLinks.delete(playerId);
    clearTimeout(pending.activationTimer); pending.activationTimer = null;
    this.#retiringPeers.add(pending.link);
    try { pending.link.close(notify); }
    finally { this.#retiringPeers.delete(pending.link); }
  }
  #dropLink(playerId, notify) {
    return this.#finish(errors => {
      const entry = this.links.get(playerId), pending = this.pendingLinks.get(playerId);
      this.links.delete(playerId);
      this.pendingLinks.delete(playerId);
      if (entry) this.#retiringPeers.add(entry.link);
      if (pending) this.#retiringPeers.add(pending.link);
      if (pending) { clearTimeout(pending.activationTimer); pending.activationTimer = null; }
      if (entry) this.#emit("active-link", { playerId, previous: entry.context, current: null });
      if (pending) {
        this.#attempt(errors, () => pending.link.close(notify));
        this.#retiringPeers.delete(pending.link);
      }
      if (!entry) return;
      this.#attempt(errors, () => entry.link.close(notify));
      this.#retiringPeers.delete(entry.link);
      if (!this.links.has(playerId)) this.#relayRoute(playerId, entry.player);
    });
  }
  #relayRoute(playerId, p) {
    if (this.#present(playerId, p) && p.route !== "relay") {
      p.route = "relay";
      this.#emit("route", { playerId, route: "relay", roundTripMs: p.roundTripMs });
      if (!this.#present(playerId, p) || this.links.has(playerId)) return;
      this.#connection(playerId, { route: "relay", pingMs: null });
    }
  }
  #left({ playerId, reservedUntil, reason }, notifyPeer = false) {
    const p = this.players.get(playerId);
    if (!this.#present(playerId, p) && this.#seatState(p) !== "removal-pending") return;
    return this.#finish(() => {
      if (reason === "removed") {
        this.#seatStates.set(p, "removal-pending");
        this.#forgetPlayer(playerId);
      }
      this.#dropLink(playerId, notifyPeer);
      if (this.closed || this.players.get(playerId) !== p) return;
      this.tracks.get(playerId)?.set(NEUTRAL());
      if (!p.connected) return;
      p.connected = false;
      p.reservedUntil = Number.isSafeInteger(reservedUntil) ? reservedUntil : null;
      p.connection = playerConnection(false, p.connection);
      if (this.#seatState(p) === "removal-pending") {
        this.#emit("leave", { playerId, name: p.name }, this.#listenerErrors,
          () => !this.closed && this.players.get(playerId) === p && this.#seatState(p) === "removal-pending");
        return;
      }
      this.connectionUpdates.update(playerId, p.connection, true);
      if (!this.#present(playerId, p)) return;
      this.#input(playerId, NEUTRAL());
      if (!this.#present(playerId, p)) return;
      this.#emit("leave", { playerId, name: p.name });
      if (this.#present(playerId, p)) this.#emit("disconnect", { playerId, name: p.name, reservedUntil: p.reservedUntil });
    });
  }
  // Gamepads plugged into this computer are players too, with the same input shape as phones.
  #watchGamepads() {
    const nav = globalThis.navigator;
    if (typeof nav?.getGamepads !== "function" || typeof globalThis.addEventListener !== "function") return;
    const local = new Map();
    // An unplugged pad keeps its seat like a dropped phone: disconnect now, the same seat back when it
    // returns to the same slot, removed only when the kept time runs out or the game removes it.
    this.keptPads = new Map();
    let running = false;
    const frame = globalThis.requestAnimationFrame || ((fn) => setTimeout(fn, 16));
    const poll = () => this.#dispatch(() => this.#finish(() => {
      if (this.closed) return;
      const pads = [...browserGamepads(nav)].filter((pad) => pad?.connected);
      for (const pad of pads) {
        if (this.closed) return;
        const id = "pad" + (pad.index + 1);
        let entry = local.get(id);
        if (!entry) {
          const name = (pad.id.replace(/\s*\(.*$/, "").trim() || "Gamepad").slice(0, 24);
          entry = { key: "" };
          local.set(id, entry);
          const kept = this.players.get(id);
          if (kept?.source === "gamepad" && !kept.connected) {
            clearTimeout(this.keptPads.get(id));
            this.keptPads.delete(id);
            Object.assign(kept, { connected: true, reservedUntil: null, connection: playerConnection(true, { route: "local" }) });
            this.connectionUpdates.update(id, kept.connection, true);
            if (!this.#present(id, kept)) continue;
            this.#emit("join", { playerId: id, name: kept.name, source: "gamepad", resumed: true });
          } else {
            this.#installPlayer(id, { id, name, connected: true, source: "gamepad", route: "local", network: "unknown", roundTripMs: null, reservedUntil: null, connection: playerConnection(true, { route: "local" }) });
            this.#emit("join", { playerId: id, name, source: "gamepad" });
          }
        }
        if (!this.#live(id)) continue;
        const input = fromGamepad(pad);
        const key = input.axes.map((x) => x.toFixed(3)).join() + "|" + input.buttons.map((x) => x.toFixed(3)).join();
        if (key !== entry.key) {
          entry.key = key;
          this.#input(id, input);
        }
      }
      for (const id of [...local.keys()])
        if (!pads.some((pad) => "pad" + (pad.index + 1) === id)) {
          local.delete(id);
          const p = this.players.get(id);
          if (!this.#present(id, p)) continue;
          const reservedUntil = Date.now() + LOCAL_PAD_KEEP_MS;
          Object.assign(p, { connected: false, reservedUntil, connection: playerConnection(false, p.connection) });
          this.connectionUpdates.update(id, p.connection, true);
          if (!this.#present(id, p)) continue;
          this.#emit("input", { playerId: id, name: p.name, input: NEUTRAL(), source: "gamepad", time: performance.now() });
          if (!this.#present(id, p)) continue;
          this.#emit("leave", { playerId: id, name: p.name });
          if (!this.#present(id, p)) continue;
          this.#emit("disconnect", { playerId: id, name: p.name, reservedUntil });
          if (!this.#present(id, p)) continue;
          const timer = setTimeout(() => this.#dispatch(() => this.#dropPad(id, "expired")), LOCAL_PAD_KEEP_MS);
          timer.unref?.();
          this.keptPads.set(id, timer);
        }
      running = local.size > 0 && !this.closed;
      if (running) frame(poll);
    }));
    this.gamepadListener = () => {
      if (!running && !this.closed) {
        running = true;
        frame(poll);
      }
    };
    globalThis.addEventListener("gamepadconnected", this.gamepadListener);
    this.gamepadListener();
  }
  // Show something on one phone only. Kinds: "gamepad" (default controls), "choices"
  // (title, text and buttons; a press arrives as an "event"), "secret-role" (hold-to-reveal
  // role with optional vote buttons), "waiting" (title and text).
  // A drawn "surface" (src/surface.mjs) goes to phones that draw surfaces; older apps get the
  // view's `legacy` instead.
  view(playerId, view) {
    view = privateView(viewFor(view, this.players.get(playerId)?.app, { viewResults: this.players.get(playerId)?.features?.has("view-result") }));
    if (!this.#present(playerId) || this.players.get(playerId).source !== "phone") return;
    this.instrumentUpdates.cancelPending(playerId);
    this.surfaceUpdates.cancelPending(playerId);
    this.viewUpdates.forget(playerId);
    // Only seated phones have views to replay (a gamepad on this computer has none, and a view
    // finishing after its phone was removed must not keep a seat that no longer exists).
    const seated = this.players.get(playerId)?.source === "phone";
    if (seated) this.views.set(playerId, view);
    if (view.kind === "surface" && view.surface.id && this.sentViews.get(playerId) === JSON.stringify(view)) return;
    if (seated) this.viewUpdates.update(playerId);
    else this.#sendView(playerId, view);
  }
  #sendView(playerId, view) {
    const player = this.players.get(playerId);
    if (!view || !this.#present(playerId, player) || player.source !== "phone") return true;
    if (view.kind === "surface" && view.surface.id && this.sentViews.get(playerId) === JSON.stringify(view)) return true;
    const sent = this.session.command("view", { playerId, view });
    if (sent !== false && this.#present(playerId, player)) this.sentViews.set(playerId, JSON.stringify(view));
    if (sent !== false) this.#countScreen(playerId);
    return sent;
  }
  // A game that sends a full screen every frame hears it once, in the developer's console.
  #countScreen(playerId) {
    if (!this.screens) return;
    const now = performance.now(), count = this.screens.get(playerId);
    if (!count || now - count.from > 1000) return void this.screens.set(playerId, { from: now, sent: 1 });
    if (++count.sent <= 40) return;
    this.screens = null;
    console.warn("Controller+: this game sends a phone more than 40 full screens a second, and the relay passes on the newest 20. Send a screen when it changes, and a text, badge or meter with patchSurface(): https://controller.plus/docs/shipping.html#send-only-what-changed");
  }
  instruments(playerId, patch) {
    mergeInstruments(null, patch);
    const p = this.players.get(playerId), view = this.views.get(playerId) ?? this.defaultView;
    if (!this.#present(playerId, p) || p.source !== "phone" || view.kind !== "gamepad") return false;
    const instruments = mergeInstruments(view.instruments, patch);
    const next = privateView({ ...view, instruments });
    if (JSON.stringify(view.instruments ?? {}) === JSON.stringify(instruments)) return true;
    this.views.set(playerId, next);
    if (this.viewUpdates.has(playerId)) this.viewUpdates.update(playerId);
    else this.instrumentUpdates.update(playerId);
    return true;
  }
  patchSurface(playerId, patch) {
    patch = validateSurfacePatch(patch);
    const p = this.players.get(playerId);
    if (!this.#present(playerId, p) || p.source !== "phone") return false;
    const merged = mergeSurfacePatch(this.views.get(playerId), patch);
    if (!merged) return false;
    const next = privateView(merged);
    if (JSON.stringify(this.views.get(playerId)) === JSON.stringify(next)) return true;
    if (this.viewUpdates.has(playerId)) {
      this.views.set(playerId, next);
      this.surfaceUpdates.cancelPending(playerId);
      this.viewUpdates.update(playerId);
      return true;
    }
    this.surfaceUpdates.update(playerId, patch, () => { this.views.set(playerId, next); });
    return true;
  }
  // Public state the phones can read (for example a score or the current question).
  state(value) {
    return !this.closed && this.session.command("state", { state: value });
  }
  #direct(playerId, feedback) {
    const entry = this.links.get(playerId);
    return this.#ownsPeer(playerId, entry) && !!entry.link.open && entry.link.sendControl({ type: "feedback", ...feedback });
  }
  // A built-in sound and vibration cue, such as "game.win", "game.hit" or "ui.confirm".
  // With options.id the phone answers with a feedback-result event.
  feedback(playerId, cue, options = {}) {
    const feedback = validateFeedback({ ...options, mode: "cue", cue });
    const player = this.players.get(playerId);
    if (!this.#live(playerId, player) || player.source !== "phone") return false;
    if (this.#direct(playerId, feedback)) return true;
    return this.#live(playerId, player) && this.session.playFeedback(playerId, cue, options);
  }
  // Vibration: low and high motor strength 0..1 for durationMs (up to 5000).
  rumble(playerId, { low = 0.6, high = 0.3, durationMs = 150, id } = {}) {
    const options = { low, high, durationMs, ...(id === undefined ? {} : { id }) };
    const feedback = validateFeedback({ ...options, mode: "rumble" });
    const player = this.players.get(playerId);
    if (!this.#live(playerId, player) || player.source !== "phone") return false;
    if (this.#direct(playerId, feedback)) return true;
    return this.#live(playerId, player) && this.session.rumble(playerId, options);
  }
  stopFeedback(playerId, channel = "all") {
    const feedback = validateFeedback({ mode: "stop", channel });
    const player = this.players.get(playerId);
    if (!this.#live(playerId, player) || player.source !== "phone") return false;
    if (this.#direct(playerId, feedback)) return true;
    return this.#live(playerId, player) && this.session.stopFeedback(playerId, channel);
  }
  remove(playerId) {
    return this.#dispatch(() => this.#finish(() => {
      const player = this.players.get(playerId);
      if (!this.#present(playerId, player)) return;
      if (player.source === "gamepad") return this.#dropPad(playerId, "removed");
      if (player.source !== "phone") return;
      // Stop local control now. The roster still owns the final removed event.
      // The same transition handles a relay notice so leave cannot fire twice.
      this.#left({ playerId, reason: "removed" }, true);
      if (!this.closed && this.players.get(playerId) === player && this.#seatState(player) === "removal-pending") this.removalUpdates.update(playerId);
    }));
  }
  #dropPad(id, reason) {
    clearTimeout(this.keptPads?.get(id));
    this.keptPads?.delete(id);
    const p = this.players.get(id);
    if (!this.#present(id, p) || p.source !== "gamepad" || reason === "expired" && p.connected) return;
    this.#removePlayer(id, p, reason);
  }
  close({ keep = false } = {}) {
    if (this.closed) return;
    // Ending the room frees it on the relay at once, so it stops counting against this network's
    // open rooms. { keep: true } leaves it open for a page that attaches to it again after a reload.
    if (!keep) try { this.session.command("end"); } catch {}
    this.#roomState = "closing";
    return this.#finish(errors => {
      for (const player of this.players.values()) this.#seatStates.set(player, "retired");
      for (const timer of this.keptPads?.values() || []) clearTimeout(timer);
      this.keptPads?.clear();
      for (const queue of [this.instrumentUpdates, this.surfaceUpdates, this.connectionUpdates, this.viewUpdates, this.removalUpdates])
        this.#attempt(errors, () => queue.close());
      for (const map of [this.views, this.sentViews, this.tracks, this.clocks, this.jsonSequences]) map.clear();
      clearInterval(this.sweep);
      if (this.gamepadListener) this.#attempt(errors, () => globalThis.removeEventListener?.("gamepadconnected", this.gamepadListener));
      for (const id of new Set([...this.links.keys(), ...this.pendingLinks.keys()])) this.#attempt(errors, () => this.#dropLink(id, true));
      // Ownership callbacks run before old-peer closure. A nested shutdown also
      // owns peers temporarily outside both link maps during that notification.
      for (const link of this.#retiringPeers) this.#attempt(errors, () => link.close(true));
      this.#retiringPeers.clear();
      this.#attempt(errors, () => this.session.close());
      this.#roomState = "closed";
    });
  }
}
