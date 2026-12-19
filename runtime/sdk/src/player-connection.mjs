// Diagnostics are snapshots, not game input. Keep the last value in a burst and deliver it
// even when no later packet arrives. Seat changes bypass this budget and cancel stale reports.
export const CONNECTION_INTERVAL_MS = 2000;
export function playerConnection(connected, report = {}) {
  return { state: connected ? "connected" : "reconnecting", route: report.route ?? "unknown",
    network: report.network ?? "unknown", pingMs: connected ? report.pingMs ?? null : null };
}
export class ConnectionUpdates {
  constructor(send, { now = () => performance.now(), later = (fn, ms) => setTimeout(fn, ms), cancel = timer => clearTimeout(timer), intervalMs = CONNECTION_INTERVAL_MS } = {}) {
    Object.assign(this, { send, now, later, cancel, intervalMs });
    this.entries = new Map();
  }
  update(id, value, immediate = false) {
    let entry = this.entries.get(id);
    if (!entry) this.entries.set(id, entry = { at: -Infinity, key: "", pending: null, timer: null });
    const key = JSON.stringify(value);
    entry.pending = { ...value };
    if (immediate) { this.cancel(entry.timer); entry.timer = null; }
    if (key === entry.key) {
      entry.pending = null;
      this.cancel(entry.timer); entry.timer = null;
      return;
    }
    const flush = () => {
      entry.timer = null;
      if (!entry.pending) return;
      const latest = entry.pending;
      // Refused attempts consume the reporting budget too, but never the pending value.
      entry.at = this.now();
      if (this.send(id, latest) !== false) {
        entry.key = JSON.stringify(latest);
        if (entry.pending === latest) entry.pending = null;
      }
      if (entry.pending && this.entries.get(id) === entry && entry.timer === null) {
        entry.timer = this.later(flush, this.intervalMs);
        entry.timer?.unref?.();
      }
    };
    const wait = this.intervalMs - (this.now() - entry.at);
    if (immediate || wait <= 0) flush();
    else if (!entry.timer) { entry.timer = this.later(flush, wait); entry.timer?.unref?.(); }
  }
  forget(id) { this.cancel(this.entries.get(id)?.timer); this.entries.delete(id); }
  close() { for (const id of this.entries.keys()) this.forget(id); }
}
