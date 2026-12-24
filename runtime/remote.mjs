// This computer, reachable from anywhere, with nothing to open on the router.
//
// The desktop app keeps a room on the Controller+ relay. A phone that is not on this network
// joins that room; the relay introduces the two, and they connect peer to peer (WebRTC) when the
// networks allow it, through a nearby relay when they do not, and through the relay itself as
// the last resort. Phones on the same network keep using the local connection first: the QR code
// is the local link, with this room as its fallback.
//
// The room is replaced before its deadline when nobody is playing through it, reopened if the
// relay ends it, and a new join code can be issued at any time (New code, or removing a player).
//
// Phones this computer remembers find it without a QR code: the room is registered under the
// computer's stable relay address, and the computer admits such a phone itself with a challenge
// in both directions keyed by the pairing (computerProof below). The computer proves itself
// first; the relay only ever sees nonces and proofs.
//
// Which relay: the nearest one https://controller.plus/api/relays lists (sdk/src/relays.mjs),
// kept while it answers and timed again after it fails. Every ten minutes the relays are timed
// against it; a relay that has been more than 60 ms faster three times in a row takes the next
// room, and only a room nobody is in moves. CONTROLLER_PLUS_RELAY names one relay instead.
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { RelayRoom } from "./sdk/src/relay-host.mjs";
import { RelayChooser, RelayDirectory, RELAY_TIMING } from "./sdk/src/relays.mjs";
import { validSignal, decodeInput, encodeInput, seqNewer } from "./sdk/src/host-tools.mjs";
import { errorKind } from "./diagnostics.mjs";

const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const epochText = value => typeof value === "string" && value.length >= 1 && value.length <= 64 && !/[^A-Za-z0-9_-]/.test(value);
// The native adapter validates before the SDK can replace a link. Keep these
// limits identical to PeerSignal on both phones, including optional fields.
export function validPeerSignal(data) {
  if (!object(data) || !validSignal(data)) return false;
  try { if (Buffer.byteLength(JSON.stringify(data), "utf8") > 6000) return false; } catch { return false; }
  if (["description", "candidate", "bye"].filter(key => key in data).length !== 1) return false;
  if (data.extensions !== undefined && (!Array.isArray(data.extensions) || data.extensions.length > 64 ||
      !data.extensions.every(x => typeof x === "string" && x.length > 0 && x.length <= 64))) return false;
  if (data.peerDrain !== undefined && (!object(data.peerDrain) || !epochText(data.peerDrain.epoch))) return false;
  if (data.extensions?.includes("peer-drain") && !epochText(data.peerDrain?.epoch)) return false;
  if ("description" in data) return object(data.description) && ["offer", "answer"].includes(data.description.type) &&
    typeof data.description.sdp === "string" && data.description.sdp.length > 0;
  if ("candidate" in data) {
    const c = data.candidate;
    return object(c) && typeof c.candidate === "string" && c.candidate.length > 0 && Buffer.byteLength(c.candidate, "utf8") < 512 &&
      (c.sdpMid === undefined || c.sdpMid === null || typeof c.sdpMid === "string" && c.sdpMid.length <= 256) &&
      (c.sdpMLineIndex === undefined || c.sdpMLineIndex === null || Number.isInteger(c.sdpMLineIndex) && c.sdpMLineIndex >= 0 && c.sdpMLineIndex <= 65535);
  }
  return data.bye === true;
}

export const sameInput = (a, b) => !!a && !!b && a.axes.every((v, i) => v === b.axes[i]) && a.buttons.every((v, i) => v === b.buttons[i]);
// A common inputSeq identifies wire-1 contents. JSON phones retain their raw
// analog values; compare encoded contents without changing the accepted state.
const sameWireInput = (a, b) => !!a && !!b && Buffer.from(encodeInput(a, 0)).equals(Buffer.from(encodeInput(b, 0)));

// Take a checked copy before input enters either the SDK tracker or the native
// button stream. A later button fence must never resurrect a rejected snapshot.
export function remoteInput(input) {
  if (!Array.isArray(input?.axes) || input.axes.length !== 4 ||
      !Array.isArray(input?.buttons) || input.buttons.length !== 16 ||
      ![...input.axes, ...input.buttons].every(v => typeof v === "number" && Number.isFinite(v))) return null;
  return {
    axes: input.axes.map(v => Math.max(-1, Math.min(1, v))),
    buttons: input.buttons.map(v => Math.max(0, Math.min(1, v))),
  };
}

// Native peer-drain extension. A revision identifies buttons alone, not a full
// input snapshot. Receipt of N proves that 1..N were applied in order.
export class OrderedPeerButtons {
  constructor(epoch, input = { axes: [0, 0, 0, 0], buttons: Array(16).fill(0) }, now = () => performance.now()) {
    this.now = now;
    this.epoch = epoch;
    this.revision = 0;
    this.active = false;
    this.input = remoteInput(input) || { axes: [0, 0, 0, 0], buttons: Array(16).fill(0) };
    this.seq = null;
    this.jsonSeq = null;
    this.at = -Infinity;
    this.expired = false;
    this.packet = null;
    this.jsonPacket = null;
  }
  analog(seq, input) {
    return this.snapshot(seq, input);
  }
  legacy(seq, input) {
    return this.snapshot(seq, input, { full: true });
  }
  json(seq, input, inputSeq) {
    // Modern phones put the binary packet identity on JSON fallback too.
    // Its counter must never be compared to the independent JSON counter.
    if (inputSeq !== undefined) {
      if (seq !== undefined && (!Number.isSafeInteger(seq) || seq < 0)) return false;
      return this.snapshot(inputSeq, input, { full: !this.active });
    }
    return this.snapshot(seq, input, { json: true, full: !this.active });
  }
  snapshot(seq, input, { json = false, full = false } = {}) {
    input = remoteInput(input);
    if (!input || (json ? seq !== undefined && (!Number.isSafeInteger(seq) || seq < 0)
      : !Number.isInteger(seq) || seq < 0 || seq > 65535)) return false;
    const previous = json ? this.jsonSeq : this.seq;
    if (seq !== undefined && previous !== null && seq !== previous &&
        (json ? seq < previous : !seqNewer(seq, previous))) return false;
    const changed = seq === undefined || seq !== previous, recovered = this.expired;
    // An identity names immutable input, even after a synthetic release.
    // Ordered buttons may have advanced since this analog packet was accepted.
    if (!changed && !(json ? sameInput(input, this.jsonPacket) : sameWireInput(input, this.packet))) return false;
    if (json) { if (seq !== undefined) this.jsonSeq = seq; }
    else this.seq = seq;
    this.at = this.now();
    this.expired = false;
    if (changed) {
      if (json) this.jsonPacket = input; else this.packet = input;
      this.input = full ? input : { ...input, buttons: this.input.buttons };
    }
    // Expiry released the delivered state, not the ordered history. A checked
    // refresh can restore that state without replaying any button revision.
    return changed || recovered;
  }
  accept(payload) {
    if (payload?.epoch !== this.epoch || !Number.isSafeInteger(payload.revision) || payload.revision < 0 ||
        !Array.isArray(payload.buttons) || payload.buttons.length > 256) return null;
    let next = this.revision, previous = 0;
    const changes = [];
    for (const edge of payload.buttons) {
      if (!Number.isSafeInteger(edge?.revision) || edge.revision <= previous || edge.revision > payload.revision ||
          !Array.isArray(edge.buttons) || edge.buttons.length !== 16 ||
          !edge.buttons.every(x => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 1)) return null;
      previous = edge.revision;
      if (edge.revision <= next) continue;
      if (edge.revision !== next + 1) return null;
      changes.push(edge); next++;
    }
    if (next !== Math.max(this.revision, payload.revision)) return null;
    return changes;
  }
  apply(edge) {
    this.revision = edge.revision;
    this.at = this.now();
    this.expired = false;
    this.input = { ...this.input, buttons: edge.buttons.slice() };
    return this.input;
  }
}

export const DEFAULT_RELAY = "https://controller.plus";
const RETRY_MS = [2000, 5000, 15000, 30000, 60000];
const NONCE = /^[A-Za-z0-9_-]{22,64}$/, PROOF = /^[A-Za-z0-9_-]{43}$/;

/**
 * One side's proof in a computer join. key: SHA-256 of the pairing key's text (what the computer
 * stores, what the phone derives); role: "computer" or "phone"; ids and both nonces as sent.
 */
export function computerProof(key, role, computer, pairing, phoneNonce, computerNonce) {
  return crypto
    .createHmac("sha256", key)
    .update(["controller.plus computer join v1", role, computer, pairing, phoneNonce, computerNonce].join("\n"))
    .digest("base64url");
}
export function keyPinProof(key, computer, pairing, phoneNonce, computerNonce, keyPin) {
  return crypto.createHmac("sha256", key)
    .update(["controller.plus key pin v1", computer, pairing, phoneNonce, computerNonce, keyPin].join("\n"))
    .digest("base64url");
}
const sameText = (a, b) =>
  typeof a === "string" && typeof b === "string" && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** This computer's relay address and the key that holds it, created once in the state folder. */
export async function openRelayIdentity(directory) {
  if (!directory) return null;
  const file = path.join(directory, "relay.json");
  try {
    const saved = JSON.parse(await fs.readFile(file, "utf8"));
    if (/^[A-Za-z0-9_-]{22}$/.test(saved?.id) && /^[A-Za-z0-9_-]{43}$/.test(saved?.key)) return { id: saved.id, key: saved.key };
  } catch {}
  const identity = { id: crypto.randomBytes(16).toString("base64url"), key: crypto.randomBytes(32).toString("base64url") };
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = file + "." + process.pid + ".tmp";
  await fs.writeFile(temporary, JSON.stringify({ version: 1, ...identity }), { mode: 0o600 });
  await fs.rename(temporary, file);
  return identity;
}

/** Text kept in a file of the state folder, written whole (never half-written), owner-only. */
export function fileRelayStorage(file) {
  let writing = Promise.resolve();
  return {
    async read() {
      try { return await fs.readFile(file, "utf8"); } catch { return null; }
    },
    write(text) {
      writing = writing.then(async () => {
        await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
        const temporary = file + "." + process.pid + ".tmp";
        await fs.writeFile(temporary, text, { mode: 0o600 });
        await fs.rename(temporary, file);
      }).catch(() => {});
      return writing;
    },
  };
}

/**
 * The relay list (from controller.plus only) and this computer's relay choice, both kept in the
 * state folder so they survive a restart.
 */
export function openRelayChoice(directory, { fetchImpl = globalThis.fetch, now } = {}) {
  if (!directory) return null;
  const list = new RelayDirectory({ fetchImpl, storage: fileRelayStorage(path.join(directory, "relay-list.json")), ...(now ? { now } : {}) });
  return new RelayChooser({ directory: list, fetchImpl, storage: fileRelayStorage(path.join(directory, "relay-choice.json")), ...(now ? { now } : {}) });
}

export function createRemote({
  // One relay, used as it is (CONTROLLER_PLUS_RELAY, tests). Without it, `relays` chooses.
  relay = null,
  // A RelayChooser (openRelayChoice): the nearest listed relay, kept while it answers.
  relays = null,
  // How often the relay in use is timed against the others.
  checkEveryMs = RELAY_TIMING.recheckMs,
  name = "Computer",
  // { id, key } from openRelayIdentity: lets phones this computer remembers find it.
  identity = null,
  RTCPeerConnectionImpl = null,
  WebSocketImpl = globalThis.WebSocket,
  fetchImpl = globalThis.fetch,
  clock = Date.now,
  monotonic = () => performance.now(),
  renewBeforeMs = 15 * 60000,
  retryMs = RETRY_MS,
  // How long a dropped room may take to come back before a new one replaces it.
  reconnectWindowMs = 12000,
  handlers = {},
} = {}) {
  const on = {
    join() {},
    input() {},
    leave() {},
    route() {},
    connection() {},
    removed() {},
    reconnect() {},
    contract() {},
    activate() {},
    event() {},
    change() {},
    // The stored hash (bytes) of a remembered phone's pairing key, or null.
    pairingKey() {
      return null;
    },
    admitted() {},
    keyPin() { return null; },
    ...handlers,
  };
  let room = null,
    state = "off",
    error = null,
    // Why the last attempt failed, as a known kind (diagnostics.mjs), never the message itself.
    failure = null,
    closed = true,
    timer = null,
    attempt = 0,
    opening = null,
    generation = 0,
    rotationTimer = null,
    checkTimer = null,
    // The relay a room is opening on, until it is open.
    target = null,
    // A relay that just took no room: the next attempt goes to the best of the others.
    refusedBy = null,
    joinURL = null;
  const live = new Set(),
    paired = new Map(),
    keyChallenges = new Map();
  // One owner per socket incarnation. A peer may close while its ordered
  // boundary remains transferable over the socket; resource lifetime and
  // button history are deliberately separate.
  const connections = new Map();
  // A kept relay seat retains its private view across socket incarnations, just
  // as RelayRoom does. Input owners and button epochs still restart separately.
  const privateViews = new Map();
  const connection = id => {
    if (!connections.has(id)) connections.set(id, {
      peer: null, context: null, peers: new Set(), sdkPath: false,
      ordered: null, legacy: new OrderedPeerButtons(null, undefined, monotonic), socketOnly: false, packetIdentity: false,
      // Unknown input stays on the socket until a socket packet proves a common
      // sequence. Legacy JSON pins this socket incarnation, across link changes.
      get state() { return this.socketOnly ? "socket-only" : !this.packetIdentity ? "socket" : !this.ordered ? "legacy" : this.ordered.active ? "ordered" : "offered"; },
    });
    return connections.get(id);
  };
  const orderedInput = id => connections.get(id)?.ordered;
  const receiver = id => { const owner = connections.get(id); return owner?.ordered || owner?.legacy; };
  function retireConnection(id) {
    const previous = connections.get(id);
    connections.delete(id);
    previous?.peer?.close(false);
  }
  function clearConnections() {
    for (const id of [...connections.keys()]) retireConnection(id);
    privateViews.clear();
  }
  // A named relay is fixed; otherwise the chooser decides (with neither, controller.plus).
  const fixed = relay ? new URL(relay).origin : relays ? null : DEFAULT_RELAY;
  // The relay of the current room, else the one a room is opening on, else the last choice.
  const currentOrigin = () => room?.origin ?? target ?? fixed ?? relays?.current ?? DEFAULT_RELAY;

  const status = () => ({
    state,
    code: room?.code ?? null,
    joinURL: state === "ready" ? joinURL : null,
    expires: room?.expires ?? null,
    peer: typeof RTCPeerConnectionImpl === "function",
    relay: new URL(currentOrigin()).host,
    origin: currentOrigin(),
    // The address remembered phones use, once the relay holds it for this computer.
    computer: room?.registered && identity ? identity.id : null,
    error,
    attempt,
    errorKind: failure,
  });
  async function create(origin, withIdentity) {
    const response = await fetchImpl(origin + "/relay/api/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        game: { id: "desktop", name: String(name).slice(0, 48) || "Computer" },
        maxPlayers: 8,
        ...(withIdentity ? { computer: identity } : {}),
      }),
      signal: AbortSignal.timeout(10000),
    });
    const created = await response.json().catch(() => ({}));
    if (!response.ok)
      throw Object.assign(new Error(created.message || `The relay refused the room (${created.error || response.status}).`), {
        code: created.error,
        refused: true,
        status: response.status,
      });
    const next = new RelayRoom(created, WebSocketImpl, {
      peer: typeof RTCPeerConnectionImpl === "function",
      RTCPeerConnectionImpl,
      localControllers: false,
      signalFilter: (frame, existing) => {
        if (!validPeerSignal(frame.data) || frame.data.description && frame.data.description.type !== "offer") return false;
        if (frame.data.description && existing) {
          const epoch = frame.data.extensions?.includes("peer-drain") ? frame.data.peerDrain.epoch : null;
          const previous = existing.offer.extensions?.includes("peer-drain") ? existing.offer.peerDrain.epoch : null;
          // A reoffer cannot change the input contract on an existing peer.
          if (epoch !== previous || !!frame.data.extensions?.includes("path-handoff") !== !!existing.offer.extensions?.includes("path-handoff")) return false;
        }
        return true;
      },
      inputFilter: frame => {
        const input = remoteInput(frame.input), epoch = orderedInput(created.room + ":" + frame.playerId)?.epoch;
        if (!input || (frame.inputSeq !== undefined && (!Number.isInteger(frame.inputSeq) || frame.inputSeq < 0 || frame.inputSeq > 65535 ||
              !epochText(frame.inputEpoch) || frame.inputEpoch !== epoch)) ||
            (frame.inputEpoch !== undefined && frame.inputEpoch !== epoch) ||
            (frame.wire !== undefined && frame.wire !== 1) ||
            (frame.wire === 1 ? !Number.isInteger(frame.seq) || frame.seq < 0 || frame.seq > 65535
              : frame.seq !== undefined && (!Number.isSafeInteger(frame.seq) || frame.seq < 0))) return false;
        frame.input = input;
        return true;
      },
    });
    // Only a relay that confirms the address holds it (an older relay ignores the request).
    next.registered = withIdentity && created.computer === identity.id;
    next.origin = origin;
    try {
      await next.session.connect();
    } catch (e) {
      next.close();
      throw e;
    }
    return next;
  }
  const set = (next, message = null) => {
    state = next;
    error = message;
    on.change(status());
  };
  function schedule(ms, fn) {
    clearTimeout(timer);
    timer = setTimeout(fn, ms);
    timer.unref?.();
  }
  // Player ids restart in every room, so the desktop sees them as "<room code>:<id>": a stranger
  // in a renewed room never inherits a seat kept for someone from the previous one.
  const own = (id) => {
    if (!room || !live.has(id)) return null;
    const at = id.indexOf(":");
    return id.slice(0, at) === room.code ? id.slice(at + 1) : null;
  };
  // Every player of a room that ended has left this computer. A room replaced while phones are
  // still in it releases them, so none waits in a room with no computer behind it.
  function drop(old) {
    clearTimeout(old?.lostTimer);
    clearTimeout(rotationTimer); rotationTimer = null;
    clearConnections();
    paired.clear();
    keyChallenges.clear();
    for (const id of [...live]) {
      live.delete(id);
      try {
        old?.remove(id.slice(id.indexOf(":") + 1));
      } catch {}
      on.leave(id);
    }
    try {
      // End the room on the relay too, so its link stops working at once.
      old?.session.command("end", {});
      old?.close();
    } catch {}
  }
  async function open() {
    if (closed) return;
    if (opening) return opening;
    const current = ++generation;
    set(room ? "renewing" : "connecting");
    opening = (async () => {
      let next, base = null;
      try {
        base = fixed ?? await relays.choose({ exclude: refusedBy });
        if (closed || current !== generation) return;
        target = base;
        try {
          next = await create(base, !!identity);
        } catch (e) {
          // The address is held by another key (only possible if this computer's relay file was
          // replaced): stay reachable by QR code while that clears.
          if (e.code !== "computer_in_use") throw e;
          next = await create(base, false);
        }
      } catch (e) {
        if (closed || current !== generation) return;
        opening = null;
        target = null;
        // A relay that did not answer (a refusal is an answer) is timed against the others again,
        // and the next attempt goes to the best of them.
        refusedBy = null;
        if (base && relays && (!e.refused || e.status >= 500)) { relays.failed(base); refusedBy = base; }
        failure = errorKind(e) || (e.refused ? "HTTP" : null);
        set("error", e.message || "The relay is not reachable.");
        schedule(retryMs[Math.min(attempt++, retryMs.length - 1)], open);
        return;
      }
      if (closed || current !== generation) return void next.close();
      opening = null;
      const old = room;
      room = next;
      target = null;
      refusedBy = null;
      joinURL = next.joinURL;
      attempt = 0;
      failure = null;
      if (old) drop(old);
      watch(next);
      set("ready");
      planRenewal();
      planCheck();
    })();
    return opening;
  }
  // Every ten minutes: is another relay much faster? A due relay takes the next room, and the
  // room moves only while nobody is in it, not even a phone whose seat is kept for it.
  function planCheck() {
    if (!relays || closed || checkTimer) return;
    checkTimer = setTimeout(async () => {
      checkTimer = null;
      if (closed) return;
      let due = null;
      try { due = await relays.check(); } catch {}
      if (closed) return;
      if (due && room && state === "ready" && !opening && due !== room.origin && live.size === 0 && room.players.size === 0) replace();
      planCheck();
    }, checkEveryMs);
    checkTimer.unref?.();
  }
  function watch(r) {
    const key = (id) => r.code + ":" + id;
    const active = id => room === r && live.has(key(id));
    const peersByLink = new WeakMap();
    const socketInputAllowed = id => {
      const owner = connections.get(key(id));
      return !owner?.peer?.open || !owner.context?.isActive() || !owner.sdkPath;
    };
    r.on("reconnect", ({ playerId }) => {
      retireConnection(key(playerId));
      if (active(playerId)) connection(key(playerId));
      if (active(playerId)) on.reconnect(key(playerId));
    });
    function provePacketIdentity(id, owner) {
      if (owner.packetIdentity || owner.socketOnly) return;
      owner.packetIdentity = true;
      if (owner.peer?.open && owner.route) on.route(key(id), owner.route.route, owner.route.roundTripMs);
    }
    function buttons(id, payload, link) {
      const owner = connections.get(key(id)), ordered = owner?.ordered;
      if (!active(id) || !ordered) return false;
      const activating = !ordered.active;
      if (activating) {
        // Begin establishes numbered buttons on the retained socket. Snapshot
        // promotion also requires proof of a common packet identity below.
        if (link || payload?.begin !== true || payload.epoch !== ordered.epoch || payload.revision !== 0 ||
            !Array.isArray(payload.buttons) || payload.buttons.length) return false;
      }
      const changes = ordered.accept(payload);
      if (!changes) return false;
      if (activating && !owner.packetIdentity && !owner.socketOnly) {
        // The phone keeps sending over the socket while its receipt is pending.
        // A begin alone says nothing about the identity on those later packets.
        ordered.begin = payload;
        return false;
      }
      if (activating) {
        ordered.active = true;
        // Activation orders button records; it cannot order independent JSON
        // and peer counters, or remove a socket-only input contract.
        delete ordered.begin;
        on.activate(key(id), ordered.link);
      }
      for (const edge of changes) on.input(key(id), ordered.apply(edge));
      const ack = { epoch: ordered.epoch, revision: ordered.revision };
      // A socket transfer must be acknowledgeable even if the peer is interrupted.
      if (!link?.sendControl({ type: "peer-input-ack", ...ack }))
        r.view(id, { ...(privateViews.get(key(id)) || { kind: "gamepad" }), peerInputAck: ack });
      return true;
    }
    function copyReceiver(epoch, current) {
      const next = new OrderedPeerButtons(epoch, current.input, monotonic);
      for (const field of ["seq", "jsonSeq", "at", "packet", "jsonPacket", "expired"]) next[field] = current[field];
      return next;
    }
    r.on("active-link", ({ playerId, current }) => {
      if (!current || !active(playerId)) return;
      const owner = connection(key(playerId)), meta = peersByLink.get(current.link);
      if (!meta) return;
      const old = owner.ordered, epoch = meta.epoch;
      const maskedRoute = owner.socketOnly || !owner.packetIdentity && !owner.sdkPath;
      // Candidate contracts become live at the SDK promotion boundary. A route
      // event cannot identify this boundary when both peers use the same route.
      if (epoch) {
        const ordered = old?.epoch === epoch ? old : copyReceiver(epoch, receiver(key(playerId)));
        owner.ordered = ordered;
        ordered.link = current.link;
        meta.ordered = ordered;
      } else {
        owner.legacy = copyReceiver(null, receiver(key(playerId)));
        owner.ordered = null;
      }
      owner.peer = current.link;
      owner.context = current;
      owner.sdkPath = meta.seamless;
      // A negotiated drain orders JSON snapshots too; it does not rely on the
      // native phone's common packet identity contract.
      if (meta.seamless) owner.socketOnly = false;
      if (old && old.epoch !== epoch) on.contract(key(playerId));
      // The SDK route can stay unchanged while native identity had hidden it.
      if (maskedRoute && meta.seamless && owner.route)
        on.route(key(playerId), owner.route.route, owner.route.roundTripMs);
    });
    r.on("peer", context => {
      const { playerId: id, link, offer } = context;
      if (!active(id)) return void link.close(false);
      const owner = connection(key(id));
      const seamless = offer.extensions?.includes("path-handoff") === true;
      const epoch = offer.extensions?.includes("peer-drain") ? offer.peerDrain.epoch : null;
      const meta = { context, seamless, epoch, ordered: null };
      peersByLink.set(link, meta);
      owner.peers.add(meta);
      const state = link.onState;
      link.onState = (next, ...args) => {
        if (next === "open" && owner.socketOnly && !seamless) return void link.close(true);
        if (next === "open" && !seamless) context.activateLegacy();
        state(next, ...args);
        if (next === "failed") link.close(false);
        if (["failed", "closed"].includes(next)) owner.peers.delete(meta);
      };
      if (epoch) {
        const signal = link.signal;
        link.signal = out => signal(out.description ? { ...out, extensions: [...(out.extensions || []), "peer-drain"], peerDrain: { epoch } } : out);
      }
      const input = link.onInput, control = link.onControl;
      link.onControl = frame => {
        if (!active(id) || !context.isActive()) return control(frame);
        if (frame.type === "event" && frame.event === "peer-buttons" && meta.ordered) buttons(id, frame.payload, link);
        else if (frame.type === "event" && frame.event === "handoff-end") on.event(key(id), frame.event, frame.payload, { peer: link });
        else control(frame);
      };
      link.onInput = (bytes, source) => {
        // Native reliable records can be UTF-8 JSON. The SDK supplies channel
        // metadata, so no RTC data-channel handler needs replacement.
        if (source.reliable && bytes[0] === 0x7b) {
          try {
            if (bytes.length <= 65536 && active(id)) {
              const frame = JSON.parse(Buffer.from(bytes).toString("utf8"));
              if (frame?.type === "path-probe" || frame?.type === "path-active") control(frame);
              else if (context.isActive()) link.onControl(frame);
            }
          } catch {}
          return;
        }
        if (bytes[0] !== 1) return input(bytes, source);
        const ordered = meta.ordered;
        if (ordered && !ordered.active) return;
        if (!owner.packetIdentity && !seamless) return;
        if (!active(id) || !context.isActive() || !link.open || owner.socketOnly) return;
        try {
          const f = decodeInput(bytes, { timing: r.session.features.has("input-time") && r.players.get(id)?.features.has("input-time") });
          const state = ordered || owner.legacy;
          if (ordered ? state.analog(f.seq, f.input) : state.legacy(f.seq, f.input)) on.input(key(id), state.input);
        } catch {}
      };
    });
    r.on("relay-input", f => {
      const owner = connections.get(key(f.playerId)), ordered = receiver(key(f.playerId));
      if (!ordered || !active(f.playerId) || !socketInputAllowed(f.playerId)) return;
      // Only socket traffic proves the native packet identity contract.
      const accepted = f.wire === 1 ? (ordered.active ? ordered.analog(f.seq, f.input) : ordered.legacy(f.seq, f.input))
        : ordered.json(f.seq, f.input, f.inputSeq);
      if (accepted && (f.wire === 1 || f.inputSeq !== undefined)) provePacketIdentity(f.playerId, owner);
      if (accepted && f.wire !== 1 && f.inputSeq === undefined && !owner.sdkPath) {
        owner.socketOnly = true;
        for (const meta of [...owner.peers]) if (!meta.seamless) meta.context.link.close(true);
      }
      if (accepted) on.input(key(f.playerId), ordered.input);
      if (accepted && ordered.begin) buttons(f.playerId, ordered.begin);
    });
    const challenges = new Map(),
      admitted = new Map(), admittedChallenges = new Map();
    // A remembered phone asks for this computer: prove this computer knows its pairing, then
    // check the phone's proof. Unknown or forgotten pairings are refused.
    r.session.on("admission", (f) => {
      if (room !== r || typeof f.ticket !== "string" || f.ticket.length > 64) return;
      const refuse = () => r.session.command("admit", { ticket: f.ticket, accept: false });
      if (!r.registered || typeof f.pairing !== "string" || !NONCE.test(f.nonce || "")) return refuse();
      const secretHash = on.pairingKey(f.pairing);
      if (!secretHash) return refuse();
      const computerNonce = crypto.randomBytes(18).toString("base64url");
      if (challenges.size >= 16) challenges.delete(challenges.keys().next().value);
      const pin = on.keyPin();
      const keyChallenge = /^[A-Za-z0-9_-]{43}$/.test(pin || "")
        ? { nonce: computerNonce, keyPin: pin, keyProof: keyPinProof(secretHash, identity.id, f.pairing, f.nonce, computerNonce, pin) } : null;
      challenges.set(f.ticket, { pairing: f.pairing, phoneNonce: f.nonce, computerNonce, secretHash, keyChallenge, at: clock() });
      r.session.command("challenge", {
        ticket: f.ticket,
        nonce: computerNonce,
        proof: computerProof(secretHash, "computer", identity.id, f.pairing, f.nonce, computerNonce),
        ...(keyChallenge ? { keyPin: keyChallenge.keyPin, keyProof: keyChallenge.keyProof } : {}),
      });
    });
    r.session.on("admission-proof", (f) => {
      const c = room === r && challenges.get(f.ticket);
      if (!c) return;
      challenges.delete(f.ticket);
      const expected = computerProof(c.secretHash, "phone", identity.id, c.pairing, c.phoneNonce, c.computerNonce);
      const currentKey = on.pairingKey(c.pairing);
      const ok = !!currentKey && Buffer.from(currentKey).equals(c.secretHash) && PROOF.test(f.proof || "") && sameText(f.proof, expected) && clock() - c.at < 15000;
      if (ok) { admitted.set(f.ticket, c.pairing); admittedChallenges.set(f.ticket, c.keyChallenge); }
      r.session.command("admit", { ticket: f.ticket, accept: ok });
    });
    r.session.on("admitted", (f) => {
      const pairing = room === r && admitted.get(f.ticket);
      if (!pairing || !on.pairingKey(pairing) || typeof f.playerId !== "string") return;
      admitted.delete(f.ticket);
      paired.set(key(f.playerId), pairing);
      const keyChallenge = admittedChallenges.get(f.ticket);
      admittedChallenges.delete(f.ticket);
      if (keyChallenge) keyChallenges.set(key(f.playerId), keyChallenge);
      on.admitted(pairing);
    });
    r.revokePairing = pairing => {
      for (const [ticket, proof] of challenges) if (proof.pairing === pairing) {
        challenges.delete(ticket);
        r.session.command("admit", { ticket, accept: false });
      }
      for (const [ticket, id] of admitted) if (id === pairing) {
        admitted.delete(ticket);
        admittedChallenges.delete(ticket);
        r.session.command("admit", { ticket, accept: false });
      }
    };
    r.on("join", ({ playerId, name, app }) => {
      if (room !== r) return;
      live.add(key(playerId));
      connection(key(playerId));
      on.join(key(playerId), name, { pairing: paired.get(key(playerId)) || null, app: app || null,
        connection: { ...r.players.get(playerId).connection } });
    });
    r.on("input", ({ playerId, input }) => {
      if (receiver(key(playerId))) return;
      if (active(playerId)) on.input(key(playerId), input);
    });
    r.on("leave", ({ playerId }) => {
      if (room !== r || !live.delete(key(playerId))) return;
      retireConnection(key(playerId));
      on.leave(key(playerId), { reservedUntil: r.players.get(playerId)?.reservedUntil ?? null });
    });
    r.on("route", ({ playerId, route, roundTripMs }) => {
      if (room === r && live.has(key(playerId))) {
        const owner = connection(key(playerId));
        // A route event on promotion may still carry the last path's measurement.
        if (owner.route && owner.route.route !== route) roundTripMs = null;
        owner.route = { route, roundTripMs };
        on.route(key(playerId), owner.socketOnly || !owner.packetIdentity && !owner.sdkPath ? "relay" : route, roundTripMs);
      }
    });
    r.on("player-connection", ({ playerId, connection }) => {
      if (active(playerId)) on.connection(key(playerId), { ...connection });
    });
    r.on("removed", ({ playerId, reason }) => {
      if (room !== r) return;
      paired.delete(key(playerId));
      keyChallenges.delete(key(playerId));
      privateViews.delete(key(playerId));
      on.removed(key(playerId), reason);
    });
    r.on("event", ({ playerId, event, payload }) => {
      if (!active(playerId)) return;
      if (event === "peer-buttons") buttons(playerId, payload);
      on.event(key(playerId), event, payload);
    });
    // A relay that supports rotation sends the new join token; links built from it stay valid.
    r.session.on("join-token", (f) => {
      if (room !== r || typeof f.token !== "string" || !/^[A-Za-z0-9_-]{20,128}$/.test(f.token)) return;
      const url = new URL(joinURL);
      const params = new URLSearchParams(url.hash.slice(1));
      params.set("token", f.token);
      url.hash = params.toString();
      joinURL = url.href;
      on.change(status());
    });
    r.session.on("error", (f) => {
      // An older relay without rotation: issue the new code by replacing the room.
      if (room === r && f?.code === "forbidden" && r.rotating) {
        r.rotating = false;
        replace();
      }
    });
    r.session.on("disconnected", () => {
      if (room !== r || closed) return;
      if (!r.session.reconnect) return lost(r);
      set("reconnecting");
      // A relay that restarted without handing this room over refuses it forever: if the room
      // is not back soon, open a new one (same computer address, so remembered phones find it).
      clearTimeout(r.lostTimer);
      r.lostTimer = setTimeout(() => { if (room === r && !closed && state !== "ready") lost(r); }, reconnectWindowMs);
      r.lostTimer.unref?.();
    });
    r.session.on("welcome", () => { if (room !== r) return; clearTimeout(r.lostTimer); if (state !== "ready") set("ready"); });
  }
  // The relay ended the room (deadline, restart without handoff, or removal): open a new one.
  function lost(r) {
    clearTimeout(r?.lostTimer);
    if (room !== r) return;
    // The room did not come back: the next one is opened after timing the relays again.
    if (relays && r?.origin) relays.failed(r.origin);
    drop(r);
    room = null;
    joinURL = null;
    set("connecting");
    schedule(retryMs[0], open);
  }
  function replace() {
    if (closed) return;
    const old = room;
    room = null;
    joinURL = null;
    drop(old);
    open();
  }
  // Replace the room before its deadline, at a moment when nobody plays through it.
  function planRenewal() {
    const expires = Date.parse(room?.expires || "");
    if (!Number.isFinite(expires)) return;
    const check = () => {
      if (closed || !room) return;
      const left = Date.parse(room.expires) - clock();
      if (left <= renewBeforeMs && live.size === 0) return void replace();
      schedule(Math.max(30000, Math.min(left - renewBeforeMs, 10 * 60000)), check);
    };
    schedule(Math.max(30000, expires - clock() - renewBeforeMs), check);
  }

  return {
    status,
    start() {
      if (!closed) return;
      closed = false;
      open();
    },
    /** A new join code: old links stop admitting new phones, connected phones stay. */
    rotate() {
      if (!room || state !== "ready") return;
      if (live.size === 0) return void replace();
      room.rotating = true;
      room.session.command("rotate", {});
      clearTimeout(rotationTimer);
      const current = room;
      rotationTimer = setTimeout(() => { current.rotating = false; rotationTimer = null; }, 5000);
      rotationTimer.unref?.();
    },
    inputActivity(id) {
      const ordered = receiver(id);
      if (own(id) && ordered && Number.isFinite(ordered.at))
        return { stamp: ordered.at, age: Math.max(0, ordered.now() - ordered.at), seq: ordered.seq ?? ordered.jsonSeq };
      return null;
    },
    canRetryDirect(id) {
      const pid = own(id);
      return !!pid && !!room.acceptsPeerRetry && !!room.session.ready;
    },
    retryDirect(id) {
      const pid = own(id);
      return !!pid && room.retryDirect(pid);
    },
    peerRoute(id) {
      const pid = own(id);
      const owner = pid && connections.get(id);
      return (owner?.context?.isActive() ? owner.peer : null) || orderedInput(id)?.link || null;
    },
    peerDrain(id) {
      const pid = own(id), ordered = pid && orderedInput(id);
      return ordered ? { epoch: ordered.epoch, revision: ordered.revision, active: ordered.active } : null;
    },
    expireInput(id) {
      const ordered = own(id) && receiver(id);
      if (ordered) ordered.expired = true;
    },
    drainPeer(id, payload, source, expectedPeer) {
      const pid = own(id), ordered = pid && orderedInput(id), link = ordered?.link;
      if (!link || link !== expectedPeer || !ordered?.active ||
          (source?.peer !== link && !(payload.transfer === true && !source?.peer))) return null;
      const changes = ordered.accept(payload);
      if (!changes) return null;
      // Buttons only: never restore axes, motion or a newer packet's full state.
      return changes.map(edge => ordered.apply(edge));
    },
    view(id, view) {
      const pid = own(id);
      // Older relays strip challenge extensions. Retransmit that exact signed challenge
      // only to its admitted pairing; the phone still verifies its current join nonces.
      const ordered = orderedInput(id);
      if (pid) {
        privateViews.set(id, structuredClone(view));
        room.view(pid, { ...view,
        ...(ordered?.active ? { peerInputAck: { epoch: ordered.epoch, revision: ordered.revision } } : {}),
        ...(keyChallenges.has(id) ? { keyChallenge: keyChallenges.get(id) } : {}) });
      }
    },
    /** Sound and vibration: straight over the peer link when it is open, else through the relay. */
    feedback(id, frame) {
      const pid = own(id);
      if (!pid) return false;
      if (frame.mode === "cue") return room.feedback(pid, frame.cue, frame);
      if (frame.mode === "rumble") return room.rumble(pid, frame);
      if (frame.mode === "stop") return room.stopFeedback(pid, frame.channel);
      return false;
    },
    remove(id) {
      // Also a seat the relay keeps for a phone that is away.
      const at = id.indexOf(":"), pid = room && id.slice(0, at) === room.code ? id.slice(at + 1) : null;
      if (!pid || (!live.has(id) && !room.players.has(pid))) return;
      live.delete(id);
      retireConnection(id);
      paired.delete(id);
      keyChallenges.delete(id);
      privateViews.delete(id);
      room.remove(pid);
    },
    revokePairing(pairing) {
      room?.revokePairing?.(pairing);
      for (const [id, value] of paired) if (value === pairing) {
        paired.delete(id);
        keyChallenges.delete(id);
        privateViews.delete(id);
      }
    },
    close() {
      closed = true;
      generation++;
      opening = null;
      target = null;
      clearTimeout(timer);
      clearTimeout(rotationTimer); rotationTimer = null;
      clearTimeout(checkTimer); checkTimer = null;
      const old = room;
      clearTimeout(old?.lostTimer);
      room = null;
      live.clear();
      clearConnections();
      paired.clear();
      keyChallenges.clear();
      try {
        old?.session.command("end", {});
        old?.close();
      } catch {}
      set("off");
    },
  };
}
