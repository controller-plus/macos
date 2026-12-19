import { validateInstruments } from "./protocol.mjs";
import { KIND, decodeInput, frameKind } from "./wire.mjs";

// Normal traffic leaves 16 KiB for releases, pongs and feedback stops. Include the next
// message's bytes in the check; testing only bufferedAmount allows one large overshoot.
export const OUTPUT_BUFFER_BYTES = 262144;
export const OUTPUT_RESERVE_BYTES = 16384;
export function sendBounded(transport, data, priority = false) {
  if (![1, "open"].includes(transport?.readyState)) return false;
  const bytes = typeof data === "string" ? new TextEncoder().encode(data).byteLength : data.byteLength;
  const limit = OUTPUT_BUFFER_BYTES - (priority ? 0 : OUTPUT_RESERVE_BYTES);
  if (!Number.isFinite(bytes) || bytes + (transport.bufferedAmount || 0) > limit) return false;
  try { transport.send(data); return true; } catch { return false; }
}
export function priorityFrame(frame) {
  return ["input", "device-input", "device-left", "ping", "pong", "view-result"].includes(frame.type) ||
    frame.type === "command" && frame.command === "remove" ||
    (frame.type === "feedback" || frame.type === "command" && frame.command === "feedback") &&
    (frame.mode === "stop" || frame.payload?.mode === "stop");
}

/** Own accepted work until each send succeeds. New work waits behind the refused head.
 * The caller retains anything refused by this queue, and cancels it when its owner leaves. */
export class SendQueue {
  constructor(send, { later = setTimeout, cancel = clearTimeout, limit = 512, byteLimit = Infinity, sizeOf = () => 0 } = {}) {
    Object.assign(this, { send, later, cancel, limit, byteLimit, sizeOf });
    this.pending = [];
    this.timer = null;
    this.flushing = false;
  }
  add(...items) {
    const full = () => this.pending.length + items.length > this.limit ||
      [...this.pending, ...items].reduce((sum, item) => sum + this.sizeOf(item), 0) > this.byteLimit;
    // A transport that drained since the last attempt takes its accepted work first; only a
    // queue that is still full after that refuses (and the owner treats the socket as stuck).
    if (full() && this.pending.length) this.flush();
    if (full()) return false;
    this.pending.push(...items);
    this.flush();
    return true;
  }
  flush() {
    if (this.flushing) return;
    if (this.timer !== null) this.cancel(this.timer);
    this.timer = null;
    this.flushing = true;
    try {
      while (this.pending.length) {
        const item = this.pending[0];
        if (this.send(item) === false) break;
        // Sending can synchronously close the owner and clear this queue.
        if (this.pending[0] === item) this.pending.shift();
      }
    } finally { this.flushing = false; }
    if (this.pending.length) {
      this.timer = this.later(() => { this.timer = null; this.flush(); }, 50);
      this.timer?.unref?.();
    }
  }
  close() {
    if (this.timer !== null) this.cancel(this.timer);
    this.timer = null;
    this.pending.length = 0;
  }
}

/** Retry current state, never a history of rejected frames. Callers restrict keys to their
 * seated players (or the two status kinds), so each kind retains at most one slot per seat.
 * Offline views live in the roster and are replayed on reconnect, without a polling timer. */
export class RetryQueue {
  constructor(send, { later = setTimeout, cancel = clearTimeout } = {}) {
    Object.assign(this, { send, later, cancel });
    this.pending = new Set();
    this.timer = null;
  }
  has(id) { return this.pending.has(id); }
  update(id) {
    this.pending.add(id);
    const sent = this.send(id) !== false;
    if (sent) this.pending.delete(id);
    this.schedule();
    return sent;
  }
  schedule() {
    if (!this.pending.size) {
      if (this.timer !== null) this.cancel(this.timer);
      this.timer = null;
    } else if (this.timer === null) {
      this.timer = this.later(() => {
        this.timer = null;
        for (const id of [...this.pending]) if (this.send(id) !== false) this.pending.delete(id);
        this.schedule();
      }, 50);
      this.timer.unref?.();
    }
  }
  forget(id) { this.pending.delete(id); this.schedule(); }
  close() {
    if (this.timer !== null) this.cancel(this.timer);
    this.timer = null;
    this.pending.clear();
  }
}
export function priorityBinary(bytes) {
  if (frameKind(bytes) !== KIND.INPUT) return true;
  try {
    const { input } = decodeInput(bytes, { timing: true });
    return input.axes.every(v => v === 0) && input.buttons.every(v => v === 0) && !input.motion;
  } catch { return false; }
}

/** Merge readout fields before serialization, at 20 Hz per player and 100 Hz in total.
 * There are at most 32 slots, each with the five bounded instrument fields. A blocked send
 * keeps its final patch for retry; reconnect/close discards it instead of replaying old work. */
export class ReadoutQueue {
  constructor(send, { now = () => performance.now(), later = setTimeout, cancel = clearTimeout } = {}) {
    Object.assign(this, { send, now, later, cancel });
    this.entries = new Map();
    this.nextAt = -Infinity;
    this.timer = null;
  }
  update(id, patch) {
    patch = validateInstruments(patch);
    if (typeof id !== "string" || !id.length || id.length > 64) return false;
    let entry = this.entries.get(id);
    if (!entry) {
      if (this.entries.size >= 32) {
        const idle = [...this.entries].find(([, value]) => value.patch === null);
        if (!idle) return false;
        this.entries.delete(idle[0]);
      }
      this.entries.set(id, entry = { at: -Infinity, patch: null });
    }
    entry.patch = { ...entry.patch, ...patch };
    this.flush();
    return true;
  }
  flush() {
    if (this.timer !== null) { this.cancel(this.timer); this.timer = null; }
    const now = this.now();
    for (const [id, entry] of this.entries) {
      if (entry.patch === null || Math.max(entry.at + 50, this.nextAt) > now) continue;
      if (this.send(id, entry.patch) !== false) {
        entry.patch = null;
        entry.at = now;
        // Move the serviced slot behind the other players, including when calls arrive at 60 Hz.
        this.entries.delete(id); this.entries.set(id, entry);
      }
      this.nextAt = now + 10;
      break;
    }
    let next = Infinity;
    for (const entry of this.entries.values()) if (entry.patch !== null) next = Math.min(next, Math.max(entry.at + 50, this.nextAt));
    if (next !== Infinity) {
      this.timer = this.later(() => { this.timer = null; this.flush(); }, Math.max(1, Math.ceil(next - this.now())));
      this.timer.unref?.();
    }
  }
  forget(id) { this.entries.delete(id); }
  close() {
    if (this.timer !== null) this.cancel(this.timer);
    this.timer = null; this.entries.clear(); this.nextAt = -Infinity;
  }
}
