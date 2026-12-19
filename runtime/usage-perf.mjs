// Reliability and performance summaries for the desktop helper's usage data (usage.mjs decides
// whether anything is recorded or sent). Everything here is a fixed-size counter or a fixed word:
// no messages, stacks, paths, addresses or names, and nothing per input, frame or packet.
//
// The helper loop: one unref'd timer wakes once a second and measures how late it fired against
// the monotonic clock. A late wake means the event loop was busy (>50 ms counts as slow, 700 ms
// or more as a stall). A block that starts and ends between two wakes is not seen, so these are
// lower bounds. A gap of 10 s or more is taken as the computer sleeping, not as a stall, and is
// left out of every count and of the uptime.
//
// A fatal exception: process "uncaughtExceptionMonitor" sees the throw just before Node ends the
// process, and only when no "uncaughtException" handler would keep it alive. It writes one tiny
// file (the cause word, a count, the uptime and a random record ID) so the next launch can send
// it. Ordinary quits, signals, kills and machine crashes write nothing.
import crypto from "node:crypto";
import fsSync from "node:fs";
import { performance } from "node:perf_hooks";

export const LOOP_SLOW_MS = 50;
export const LOOP_STALL_MS = 700;
export const SLEEP_GAP_MS = 10000;
const RID = /^[A-Za-z0-9_-]{8,64}$/;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const ENVS = ["production", "test", "debug", "sideload", "unknown"];
const KEEP = 8;

export const newRid = () => "r" + crypto.randomBytes(12).toString("hex");

/** The release major of the operating system, when the kernel release maps to one honestly. */
export function osMajor(platform, release) {
  const [major, , build] = String(release || "").split(".").map(Number);
  if (!Number.isInteger(major)) return null;
  // Darwin 20-24 is macOS 11-15; Darwin 25 is macOS 26 (Apple renumbered by year).
  if (platform === "darwin") return major >= 25 ? major + 1 : major >= 20 ? major - 9 : major >= 4 ? 10 : null;
  // Windows 11 still reports 10.0; its builds start at 22000.
  if (platform === "win32") return major === 10 ? (build >= 22000 ? 11 : 10) : null;
  // A Linux kernel version is not a distribution release.
  return null;
}

/** The fields every desktop perf event (and the launch events) carry. */
export function commonFields({ os, env, platform, release }) {
  const major = osMajor(platform, release);
  return { os, device: "computer", env: ENVS.includes(env) ? env : "unknown", ...(major && major <= 100 ? { osMajor: major } : {}) };
}

/**
 * The helper's event-loop lateness and running time, in fixed windows. onWindow gets
 * {elapsedMs, samples, slow, stalls, maxMs} once per window that saw at least one wake.
 */
export function createLoopSampler({ onWindow, tickMs = 1000, windowMs = 600000, now = () => performance.now(), timers = globalThis } = {}) {
  let timer = null, last = 0, w = null;
  const reset = () => { w = { elapsed: 0, samples: 0, slow: 0, stalls: 0, max: 0 }; };
  function emit() {
    if (w.samples > 0) onWindow({ elapsedMs: Math.round(w.elapsed), samples: w.samples, slow: w.slow, stalls: w.stalls, maxMs: Math.round(w.max) });
    reset();
  }
  function tick() {
    const at = now(), late = at - last - tickMs;
    last = at;
    if (late < SLEEP_GAP_MS) {
      const lateMs = Math.max(0, late);
      w.elapsed += tickMs + lateMs; w.samples++;
      if (lateMs > LOOP_SLOW_MS) w.slow++;
      if (lateMs >= LOOP_STALL_MS) w.stalls++;
      if (lateMs > w.max) w.max = lateMs;
    }
    if (w.elapsed >= windowMs) emit();
    schedule();
  }
  function schedule() { timer = timers.setTimeout(tick, tickMs); timer?.unref?.(); }
  return {
    get running() { return timer !== null; },
    start() { if (timer) return; reset(); last = now(); schedule(); },
    /** Stops sampling and forgets the partial window. */
    stop() { if (timer) timers.clearTimeout(timer); timer = null; reset(); },
  };
}

/** Records waiting in the fatal-exit file, at most KEEP, each checked field by field. */
export function readExits(file, read = (f) => fsSync.readFileSync(f, "utf8")) {
  try {
    const list = JSON.parse(read(file));
    return Array.isArray(list) ? list.filter(validExit).slice(-KEEP) : [];
  } catch { return []; }
}
function validExit(r) {
  return !!r && typeof r === "object" && RID.test(r.rid) && ["uncaught", "promise"].includes(r.cause)
    && Number.isInteger(r.count) && r.count >= 1 && r.count <= 1000
    && (r.durationMs === undefined || (Number.isInteger(r.durationMs) && r.durationMs >= 0 && r.durationMs <= 3600000))
    && (r.affectedVersion === undefined || VERSION.test(r.affectedVersion))
    && Number.isInteger(r.t) && r.t > 0;
}

/**
 * Watches for a fatal exception. eligible() says whether sharing is on and was shown right now;
 * only then is the file written. Returns a function that removes the listener.
 */
export function watchFatal({ file, eligible, version, clock = Date.now, proc = process, write = (f, d) => fsSync.writeFileSync(f, d, { mode: 0o600 }), read } = {}) {
  let rid = null;
  const listener = (_error, origin) => {
    try {
      // Another handler keeps the process alive: not an exit.
      if (proc.listenerCount("uncaughtException") > 0 || !eligible()) return;
      const cause = origin === "unhandledRejection" ? "promise" : "uncaught";
      const list = readExits(file, read);
      const mine = rid && list.find((r) => r.rid === rid);
      const ms = Math.round(proc.uptime() * 1000);
      if (mine) mine.count = Math.min(1000, mine.count + 1);
      else {
        rid = newRid();
        list.push({ rid, cause, count: 1, t: clock(), ...(ms >= 0 && ms <= 3600000 ? { durationMs: ms } : {}), ...(VERSION.test(version) ? { affectedVersion: version } : {}) });
      }
      write(file, JSON.stringify(list.slice(-KEEP)));
    } catch {}
  };
  proc.on("uncaughtExceptionMonitor", listener);
  return () => proc.off("uncaughtExceptionMonitor", listener);
}
