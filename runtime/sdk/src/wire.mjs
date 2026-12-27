// Controller+ wire format 1: compact binary frames for the hot path.
//
// JSON stays for rare control messages (hello, views, feedback). Input, ping and pong travel as
// a few bytes, and input is sent only when it changes. The first byte is the frame kind; JSON
// frames always start with "{" (0x7b), so a receiver can tell them apart on any channel.
//
// Input frame, little-endian:
//   0      kind = 1
//   1-2    seq (uint16, wraps; one counter per player across every route)
//   3      flags: 1 sticks, 2 analog triggers, 4 gyro, 8 accel, 16 orientation, 32 input time
//   4-5    buttons (bit i = standard button i pressed, value >= 0.5)
//   [4]    sticks: leftX, leftY, rightX, rightY as int8 (-127..127)
//   [2]    triggers: buttons 6 and 7 as uint8 (0..255), only when they are not plain 0 or 1
//   [6]    gyro x, y, z as int16 (value * 327)
//   [6]    accel x, y, z as int16 (value * 327)
//   [8]    orientation quaternion as int16 (value * 32767)
//   [4]    time: uint32, floor(phone monotonic milliseconds) modulo 2^32, AFTER all motion
// Flag 32 is legal ONLY after negotiating "input-time" in hello/welcome. Other bits must be 0.
// Decoders reject flag 32 unless called with { timing: true }. Repeated seqs keep their stamp.
// A buttons-only state is 6 bytes, with sticks 10, with analog triggers 12.
//
// Ping: kind 2, id (uint16), the sender's smoothed round trip in ms (uint16, 65535 = unknown).
// Pong: kind 3, id (uint16).
// Relayed input (relay to game): kind 4, player id length (uint8), player id (UTF-8), input frame.
import { NEUTRAL } from "./controls.mjs";
import { validateInputAt } from "./protocol.mjs";

export const WIRE_VERSION = 1;
export const KIND = Object.freeze({ INPUT: 1, PING: 2, PONG: 3, RELAYED: 4 });
const STICKS = 1, TRIGGERS = 2, GYRO = 4, ACCEL = 8, ORIENTATION = 16, TIME = 32, KNOWN = 31;
const MOTION_SCALE = 327, QUATERNION_SCALE = 32767;

export class WireError extends Error {
  constructor(message) {
    super(message);
    this.name = "WireError";
    this.code = "invalid_binary";
  }
}

const int8 = (v) => Math.max(-127, Math.min(127, Math.round((Number.isFinite(v) ? v : 0) * 127)));
const uint8 = (v) => Math.max(0, Math.min(255, Math.round((Number.isFinite(v) ? v : 0) * 255)));
const int16 = (v, scale) => {
  const limit = scale === MOTION_SCALE ? 100 * scale : 32767;
  return Math.max(-limit, Math.min(limit, Math.round((Number.isFinite(v) ? v : 0) * scale)));
};
const bytesOf = (data) =>
  data instanceof Uint8Array ? data : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);

/** True when a message is a binary frame rather than JSON text. */
export function isBinaryFrame(data) {
  if (typeof data === "string") return false;
  const b = bytesOf(data);
  return b.length > 0 && b[0] !== 0x7b;
}

/** The frame kind of a binary message, or 0. */
export function frameKind(data) {
  const b = bytesOf(data);
  return b.length ? b[0] : 0;
}

function buttonMask(buttons) {
  let mask = 0;
  for (let i = 0; i < 16; i++) if ((buttons[i] || 0) >= 0.5) mask |= 1 << i;
  return mask;
}

// After a safety release, only adjacent samples can prove a button stayed down.
// Restore either the whole sample or just the holds that precede a new press.
// Never replay an old stick position or consume a new action as part of recovery.
export function recoveryState(previous, next) {
  if (!previous?.buttons || !next?.buttons) return;
  const down = buttonMask(next.buttons);
  const held = down & buttonMask(previous.buttons);
  if (!held) return;
  if (held === down) return next;
  const baseline = NEUTRAL();
  for (let i = 0; i < 16; i++) if (held & (1 << i)) baseline.buttons[i] = next.buttons[i];
  return baseline;
}

/** Encodes an input state ({ axes[4], buttons[16], motion? }) with a sequence number. */
export function encodeInput(input, seq, { at: inputAt } = {}) {
  const axes = input?.axes || [], buttons = input?.buttons || [], motion = input?.motion;
  const mask = buttonMask(buttons);
  const sticks = [0, 1, 2, 3].map((i) => int8(axes[i]));
  const lt = uint8(buttons[6]), rt = uint8(buttons[7]);
  const plain = (v, bit) => (v === 0 && !(mask & bit)) || (v === 255 && mask & bit);
  let flags = 0;
  if (sticks.some((x) => x !== 0)) flags |= STICKS;
  if (!plain(lt, 64) || !plain(rt, 128)) flags |= TRIGGERS;
  if (motion?.gyro) flags |= GYRO;
  if (motion?.accel) flags |= ACCEL;
  if (motion?.orientation) flags |= ORIENTATION;
  if (inputAt !== undefined) { validateInputAt(inputAt); flags |= TIME; }
  const size = 6 + (flags & STICKS ? 4 : 0) + (flags & TRIGGERS ? 2 : 0) + (flags & GYRO ? 6 : 0) + (flags & ACCEL ? 6 : 0) + (flags & ORIENTATION ? 8 : 0) + (flags & TIME ? 4 : 0);
  const out = new Uint8Array(size), view = new DataView(out.buffer);
  out[0] = KIND.INPUT;
  view.setUint16(1, seq & 0xffff, true);
  out[3] = flags;
  view.setUint16(4, mask, true);
  let at = 6;
  if (flags & STICKS) for (const s of sticks) view.setInt8(at++, s);
  if (flags & TRIGGERS) (out[at++] = lt), (out[at++] = rt);
  const vec = (list, scale) => {
    for (let i = 0; i < list.length; i++) view.setInt16(at, int16(list[i], scale), true), (at += 2);
  };
  if (flags & GYRO) vec(motion.gyro.slice(0, 3), MOTION_SCALE);
  if (flags & ACCEL) vec(motion.accel.slice(0, 3), MOTION_SCALE);
  if (flags & ORIENTATION) vec(motion.orientation.slice(0, 4), QUATERNION_SCALE);
  if (flags & TIME) view.setUint32(at, Math.floor(inputAt) % 0x100000000, true);
  return out;
}

/** Decodes { seq, input, at? }. Flag 32 requires { timing: true }; malformed frames throw. */
export function decodeInput(data, { timing = false } = {}) {
  const b = bytesOf(data);
  if (b.length < 6 || b[0] !== KIND.INPUT) throw new WireError("Not an input frame.");
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength), flags = b[3];
  if (flags & ~(KNOWN | (timing ? TIME : 0))) throw new WireError("Unknown input flags.");
  const size = 6 + (flags & STICKS ? 4 : 0) + (flags & TRIGGERS ? 2 : 0) + (flags & GYRO ? 6 : 0) + (flags & ACCEL ? 6 : 0) + (flags & ORIENTATION ? 8 : 0) + (flags & TIME ? 4 : 0);
  if (b.length !== size) throw new WireError("Input frame has the wrong length.");
  const mask = view.getUint16(4, true), input = NEUTRAL();
  for (let i = 0; i < 16; i++) input.buttons[i] = mask & (1 << i) ? 1 : 0;
  let at = 6;
  if (flags & STICKS) for (let i = 0; i < 4; i++) {
    const value = view.getInt8(at++);
    if (value === -128) throw new WireError("Stick value is out of range.");
    input.axes[i] = value / 127;
  }
  if (flags & TRIGGERS) (input.buttons[6] = b[at++] / 255), (input.buttons[7] = b[at++] / 255);
  const vec = (n, scale) => Array.from({ length: n }, () => {
    const v = view.getInt16(at, true) / scale;
    at += 2;
    if (Math.abs(v) > (scale === QUATERNION_SCALE ? 1 : 100)) throw new WireError("Motion value is out of range.");
    return v;
  });
  if (flags & (GYRO | ACCEL | ORIENTATION)) {
    input.motion = {};
    if (flags & GYRO) input.motion.gyro = vec(3, MOTION_SCALE);
    if (flags & ACCEL) input.motion.accel = vec(3, MOTION_SCALE);
    if (flags & ORIENTATION) input.motion.orientation = vec(4, QUATERNION_SCALE);
  }
  return { seq: view.getUint16(1, true), input, ...(flags & TIME ? { at: view.getUint32(at, true) } : {}) };
}

export function encodePing(id, roundTripMs = null) {
  const out = new Uint8Array(5), view = new DataView(out.buffer);
  out[0] = KIND.PING;
  view.setUint16(1, id & 0xffff, true);
  view.setUint16(3, Number.isFinite(roundTripMs) ? Math.max(0, Math.min(65534, Math.round(roundTripMs))) : 65535, true);
  return out;
}
export function decodePing(data) {
  const b = bytesOf(data);
  if (b.length !== 5 || b[0] !== KIND.PING) throw new WireError("Not a ping frame.");
  const view = new DataView(b.buffer, b.byteOffset, 5), rtt = view.getUint16(3, true);
  return { id: view.getUint16(1, true), roundTripMs: rtt === 65535 ? null : rtt };
}
export function encodePong(id) {
  const out = new Uint8Array(3);
  out[0] = KIND.PONG;
  new DataView(out.buffer).setUint16(1, id & 0xffff, true);
  return out;
}
export function decodePong(data) {
  const b = bytesOf(data);
  if (b.length !== 3 || b[0] !== KIND.PONG) throw new WireError("Not a pong frame.");
  return { id: new DataView(b.buffer, b.byteOffset, 3).getUint16(1, true) };
}

/** Wraps a player's frame for the game, as the relay forwards it. */
export function encodeRelayed(playerId, frame) {
  const id = new TextEncoder().encode(playerId), inner = bytesOf(frame);
  if (id.length < 1 || id.length > 64) throw new WireError("Invalid player id.");
  const out = new Uint8Array(2 + id.length + inner.length);
  out[0] = KIND.RELAYED;
  out[1] = id.length;
  out.set(id, 2);
  out.set(inner, 2 + id.length);
  return out;
}
export function decodeRelayed(data) {
  const b = bytesOf(data);
  if (b.length < 3 || b[0] !== KIND.RELAYED || b[1] < 1 || b.length < 2 + b[1] + 1) throw new WireError("Not a relayed frame.");
  return { playerId: new TextDecoder().decode(b.subarray(2, 2 + b[1])), frame: b.subarray(2 + b[1]) };
}

/** True when sequence a is newer than b (uint16 serial-number arithmetic). */
export function seqNewer(a, b) {
  const d = (a - b) & 0xffff;
  return d !== 0 && d < 0x8000;
}

// True when two input frames differ only by one quantization step on sticks or triggers.
function jitterOnly(a, b) {
  if (!b || a.length !== b.length || a[3] !== b[3] || a[3] & ~(STICKS | TRIGGERS) || a[4] !== b[4] || a[5] !== b[5]) return false;
  const sticks = a[3] & STICKS ? 4 : 0;
  for (let i = 6; i < a.length; i++) {
    const signed = i < 6 + sticks;
    const x = signed ? (a[i] << 24) >> 24 : a[i], y = signed ? (b[i] << 24) >> 24 : b[i];
    if (Math.abs(x - y) > 1) return false;
  }
  return true;
}

const neutralState = (input) =>
  !input || (input.axes.every((x) => x === 0) && input.buttons.every((x) => x === 0) && !input.motion);
/**
 * Letting go goes out with extra copies on every route (ms after the release), so a lost packet
 * never leaves a stick or button held on the computer. Same as the Controller+ apps.
 */
export const RELEASE_COPIES_MS = Object.freeze([30, 100, 250]);

/**
 * Decides when input leaves the phone. A changed button goes out at once; analog movement is
 * coalesced to one frame per `minIntervalMs`; on lossy routes the last frame is repeated a
 * couple of times when movement stops; a held (non-neutral) state is refreshed every
 * `refreshMs` so a game can safely release input from a phone that froze. A neutral phone sends
 * nothing at all.
 */
export class InputPacer {
  constructor({ send, now = () => performance.now(), setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (timer) => clearTimeout(timer) } = {}) {
    this.sendFrame = send;
    this.now = now;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.seq = 0;
    this.state = NEUTRAL();
    this.snapshot = null;
    this.sent = null;
    this.sentKey = "";
    this.sentNeutral = true;
    this.lastSentAt = -Infinity;
    this.timers = new Set();
    this.pending = null;
    this.refresh = null;
    this.retry = null;
    this.configure({});
  }
  /**
   * minIntervalMs: analog coalescing; repeatsMs: extra copies on lossy routes; refreshMs:
   * held-state refresh; settleMs: how long a jitter-sized analog change (one step of 1/127 on a
   * stick or 1/255 on a trigger) may wait, so a thumb or a tilted phone held still stays quiet.
   */
  configure({ minIntervalMs = 16, repeatsMs = [], refreshMs = 400, settleMs = 100 } = {}) {
    this.minIntervalMs = minIntervalMs;
    this.repeatsMs = repeatsMs;
    this.refreshMs = refreshMs;
    this.settleMs = settleMs;
  }
  #key(bytes) {
    let key = "";
    for (let i = 3; i < bytes.length; i++) key += String.fromCharCode(bytes[i]);
    return key;
  }
  #arm(delay, fn) {
    const timer = this.setTimer(() => {
      this.timers.delete(timer);
      fn();
    }, delay);
    timer?.unref?.();
    this.timers.add(timer);
    return timer;
  }
  #clear(timer) {
    if (timer) {
      this.clearTimer(timer);
      this.timers.delete(timer);
    }
  }
  #emit(bytes, repeat, edge = false) {
    this.lastSentAt = this.now();
    this.#clear(this.retry);
    this.retry = null;
    if (this.sendFrame(bytes, { repeat, edge }) === false) {
      // Neutral input has no held refresh. Keep its latest packet retryable even when
      // pressure lasts longer than the release copies, and supersede it on the next state.
      this.retry = this.#arm(50, () => this.sent === bytes && this.#emit(bytes, true, edge));
    }
    this.#clear(this.refresh);
    this.refresh = neutralState(this.state) ? null : this.#arm(this.refreshMs, () => this.sent && this.#emit(this.sent, true));
  }
  #sendNow() {
    this.#clear(this.pending);
    this.pending = null;
    const probe = encodeInput(this.state, 0);
    const bytes = encodeInput(this.state, (this.seq = (this.seq + 1) & 0xffff), { at: this.stateAt });
    // An "edge" changes a button: routes that can deliver it reliably do so instead of repeating.
    const edge = !this.sent || bytes[4] !== this.sent[4] || bytes[5] !== this.sent[5];
    const neutral = neutralState(this.state), releasing = neutral && !this.sentNeutral;
    this.sentNeutral = neutral;
    this.snapshot = this.state;
    this.sent = bytes;
    this.sentProbe = probe;
    this.sentAt = this.stateAt;
    this.sentKey = this.#key(probe);
    this.#emit(bytes, false, edge);
    for (const delay of releasing ? RELEASE_COPIES_MS : this.repeatsMs) {
      const copy = bytes;
      this.#arm(delay, () => this.sent === copy && this.#emit(copy, true));
    }
  }
  /** Offer the latest state; it is sent when and if the policy says so. */
  update(input, { at } = {}) {
    if (at !== undefined) validateInputAt(at);
    this.state = { axes: [...input.axes], buttons: [...input.buttons], ...(input.motion ? { motion: structuredClone(input.motion) } : {}) };
    const probe = encodeInput(this.state, 0);
    const key = this.#key(probe);
    // Render-loop refreshes of an unchanged state must not replace a queued touch's timestamp.
    if (key !== this.stateKey) this.stateAt = at;
    this.stateKey = key;
    if (key === this.sentKey) return false;
    const buttonsChanged = !this.sent || probe[4] !== this.sent[4] || probe[5] !== this.sent[5];
    const wait = (jitterOnly(probe, this.sentProbe) ? this.settleMs : this.minIntervalMs) - (this.now() - this.lastSentAt);
    // Compare with what the game last saw, not a queued sample. A lifted stick
    // must stop even if another button remains down. Ignore tiny sign jitter.
    const before = this.snapshot;
    const urgent = before && (
      [0,2].some(i => !input.axes[i] && !input.axes[i+1] && (before.axes[i] || before.axes[i+1])) ||
      input.axes.some((v,i) => v * before.axes[i] < 0 && Math.min(Math.abs(v),Math.abs(before.axes[i])) >= .08) ||
      [6,7].some(i => !input.buttons[i] && before.buttons[i] > 0) ||
      (before.motion && !input.motion));
    if (buttonsChanged || urgent || wait <= 0) {
      this.#sendNow();
      return true;
    }
    // A real move never waits behind a jitter hold-back that is already pending.
    if (this.pending && this.pendingAt > this.now() + wait + 1) {
      this.#clear(this.pending);
      this.pending = null;
    }
    if (!this.pending) {
      this.pendingAt = this.now() + wait;
      this.pending = this.#arm(wait, () => {
        this.pending = null;
        if (this.#key(encodeInput(this.state, 0)) !== this.sentKey) this.#sendNow();
      });
    }
    return false;
  }
  /** Sends the current state immediately, for example after switching routes. */
  flush({ at } = {}) {
    if (at !== undefined) this.stateAt = validateInputAt(at);
    this.#sendNow();
  }
  /** Forget what was sent, so the next update goes out as new. */
  reset() {
    this.stop();
    this.snapshot = null;
    this.sent = null;
    this.sentProbe = null;
    this.stateAt = this.sentAt = undefined;
    this.stateKey = null;
    this.sentKey = "";
    this.sentNeutral = true;
    this.lastSentAt = -Infinity;
  }
  stop() {
    for (const timer of this.timers) this.clearTimer(timer);
    this.timers.clear();
    this.pending = this.refresh = this.retry = null;
  }
}

/**
 * The game-side record of one player's input across every route: newer sequence numbers win,
 * duplicates refresh liveness (and restore a synthetic release), and a frozen phone is released.
 */
export class InputTrack {
  constructor({ staleMs = 1200, now = () => performance.now() } = {}) {
    this.staleMs = staleMs;
    this.now = now;
    this.seq = null;
    this.input = NEUTRAL();
    this.acceptedInput = this.input;
    this.recoveryInput = undefined;
    this.at = -Infinity;
  }
  get recovered() { return this.recoveryInput !== undefined && this.recoveryInput === this.input; }
  /** Returns true when the input changed. */
  apply(seq, input) {
    this.recoveryInput = undefined;
    if (this.seq !== null && seq !== this.seq && !seqNewer(seq, this.seq)) return false;
    this.at = this.now();
    if (seq === this.seq) {
      if (neutralState(this.input) && !neutralState(this.acceptedInput)) {
        this.input = this.acceptedInput;
        this.recoveryInput = this.input;
        return true;
      }
      return false;
    }
    if (this.input !== this.acceptedInput && this.seq !== null && seq === ((this.seq + 1) & 0xffff) && neutralState(this.input)) {
      this.recoveryInput = recoveryState(this.acceptedInput, input);
    }
    this.seq = seq;
    this.input = input;
    this.acceptedInput = input;
    return true;
  }
  /** Replace the state without a sequence number (a relay neutral, a reset). */
  set(input) {
    this.recoveryInput = undefined;
    this.input = input;
    this.at = this.now();
  }
  /** Start over, for a player whose phone reconnected and counts from zero again. */
  restart() {
    this.seq = null;
    this.acceptedInput = this.input;
    this.recoveryInput = undefined;
  }
  /** True when a held state has not been refreshed in time and should be released. */
  stale() {
    return !neutralState(this.input) && this.now() - this.at > this.staleMs;
  }
}
