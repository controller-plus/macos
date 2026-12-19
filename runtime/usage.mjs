// Usage data for the official Controller+ desktop app: which features are used and which
// connection codes people see, so the app can be improved where it fails. Batches go to the
// project's own events API (controller.plus/api/events, shown in /admin) in the background.
//
// What leaves the computer: a random install ID kept in the state folder, a random ID for this
// launch, the app version, the platform word ("desktop") and events built only from the fixed
// words in web/usage-catalog.mjs. Never names, pairing data, keys, typed text, paths, addresses,
// tokens or anything a phone sends.
//
// When: nothing is sent before the studio has shown its "Share usage data" switch on this
// computer, and on the first launch the first batch waits a minute after that. Turning the
// switch off clears what is queued, cancels a request in flight and stops all sending (including
// the download lookup); the choice is kept in two files so a failed save can never turn it back
// on. Self-builds and source runs send nothing unless CONTROLLER_PLUS_USAGE_URL names a server.
//
// Reliability (usage-perf.mjs), only while sharing is on and was shown: every ten minutes of
// helper running time, perf_loop (how late a once-a-second timer woke) and perf_visit (that
// running time, not time anyone spent in the studio). A fatal JavaScript exception leaves one
// small file that the next launch sends as perf_exit; turning sharing off deletes it.
//
// Profiles made: profile_created says a profile was added to this computer's library and saved
// (its mode, whether it was a copy, an import, a built-in's first edit or otherwise new, and how
// many), with a random record ID. The profile stores report it only after their file was written.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import nodeOs from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { validLook, PARTS } from "./sdk/web/look-mix.mjs";
import { OS, ROUTES, APPS, MODES, knownFeature, oneOf } from "./web/usage-catalog.mjs";
import { CODES } from "./diagnostics.mjs";
import { commonFields, createLoopSampler, readExits, watchFatal, newRid } from "./usage-perf.mjs";

const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const ID = /^[A-Za-z0-9_-]{8,64}$/;
// How a new profile was made: an explicit copy, an import, a built-in's first edit or rename, or new.
export const CREATED_SOURCES = Object.freeze(["copy", "import", "starter", "new"]);
const loopback = (url) => url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);

/**
 * Where usage data goes, or null for none. Official builds send to the brand's own server; a
 * self-build or a test may name another server; CONTROLLER_PLUS_USAGE=0 turns it off entirely.
 */
export function usageEndpoint({ official = false, env = process.env, base = "https://controller.plus" } = {}) {
  if (/^(0|off|false|no)$/i.test(env.CONTROLLER_PLUS_USAGE || "")) return null;
  if (env.CONTROLLER_PLUS_USAGE_URL) {
    try {
      const url = new URL(env.CONTROLLER_PLUS_USAGE_URL);
      return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
    } catch { return null; }
  }
  return official ? new URL("/api/events", base).href : null;
}
/**
 * An official download: the packaged app built with `scripts/build.py --official` (the
 * controller.plus downloads), not a recording run. Self-builds and source runs are not.
 */
export const officialBuild = ({ isSea = false, manifest = null, env = process.env } = {}) =>
  isSea === true && manifest?.official === true && env.CONTROLLER_PLUS_HELPER_RECORD !== "1";
/** A faster schedule, for a local test server only. */
export function usageTestTiming(env = process.env) {
  try {
    const url = new URL(env.CONTROLLER_PLUS_USAGE_URL || "");
    const ms = Number(env.CONTROLLER_PLUS_USAGE_TEST_INTERVAL_MS);
    return loopback(url) && Number.isInteger(ms) && ms >= 50 && ms <= 60000 ? { intervalMs: ms, firstDelayMs: ms } : {};
  } catch { return {}; }
}

/**
 * Which kind of run reports: "test" when a test or CONTROLLER_PLUS_USAGE_URL names the server,
 * "production" for the official endpoint, "unknown" otherwise.
 */
export function usageReleaseEnv({ endpoint = null, env = process.env } = {}) {
  if (env.CONTROLLER_PLUS_USAGE_URL || env.NODE_TEST_CONTEXT) return "test";
  return endpoint ? "production" : "unknown";
}

/** The website visit this copy was downloaded from, if the system kept the download address. */
export async function downloadVisitor(executable = process.execPath, platform = process.platform, run = promisify(execFile), read = (p) => fs.readFile(p, "utf8")) {
  const pick = (text) => /[?&]cpv=([A-Za-z0-9_-]{8,64})(?:[&#"\s]|$)/.exec(String(text || ""))?.[1] || null;
  try {
    if (platform === "darwin") {
      // .../Controller+.app/Contents/Resources/controller-plus-core → the app bundle: macOS keeps
      // the download's address with the file ("Where from"), and moving the app keeps it.
      const at = executable.indexOf(".app/");
      if (at < 0) return null;
      const result = await run("/usr/bin/mdls", ["-raw", "-name", "kMDItemWhereFroms", executable.slice(0, at + 4)], { encoding: "utf8", timeout: 1000 });
      return pick(result.stdout);
    }
    if (platform === "win32" && read) return pick(await read(executable + ":Zone.Identifier"));
  } catch {}
  return null;
}

export async function openUsage({
  directory = null,
  version = "0.0.0",
  platform = process.platform,
  endpoint = null,
  fetchImpl = globalThis.fetch,
  clock = Date.now,
  intervalMs = 60000,
  firstDelayMs = 60000,
  timeoutMs = 8000,
  visitor = null,
  releaseEnv = usageReleaseEnv({ endpoint }),
  osRelease = nodeOs.release(),
  perfWindowMs = 600000,
  loopTickMs = 1000,
  monotonic = undefined,
  timers = globalThis,
  watchCrashes = true,
} = {}) {
  const file = directory ? path.join(directory, "usage.json") : null;
  // A second record of "off" that survives a failed save of the main file. It is removed only
  // after turning sharing on has been saved.
  const offFile = directory ? path.join(directory, "usage-off") : null;
  // A fatal exception from an earlier run that has not been delivered yet (usage-perf.mjs).
  const exitFile = directory ? path.join(directory, "usage-exit.json") : null;
  const unreadable = "Usage data is off because its setting could not be read or saved. Check that this computer's Controller+ folder can be written, then turn it on again.";
  let error = null, closed = false, writing = Promise.resolve(), changing = Promise.resolve();
  let state = {};
  if (file) {
    try {
      state = JSON.parse(await fs.readFile(file, "utf8"));
      if (!state || typeof state !== "object" || Array.isArray(state) || typeof state.enabled !== "boolean") throw new Error("invalid");
    } catch (e) { if (e.code !== "ENOENT") { state = {}; error = unreadable; } }
    try { await fs.stat(offFile); state.enabled = false; }
    catch (e) { if (e.code !== "ENOENT") error = unreadable; }
  }
  if (!ID.test(state.install || "")) state.install = "d" + crypto.randomBytes(16).toString("hex");
  if (typeof state.enabled !== "boolean") state.enabled = true;
  const save = () => {
    if (!file) return Promise.resolve();
    const data = JSON.stringify({ install: state.install, enabled: state.enabled, shown: state.shown === true, firstOpenSent: state.firstOpenSent === true }, null, 2) + "\n";
    const temporary = file + "." + process.pid + ".tmp";
    const result = writing.catch(() => {}).then(async () => {
      await fs.mkdir(directory, { recursive: true });
      await fs.writeFile(temporary, data, { mode: 0o600 });
      await fs.rename(temporary, file);
    });
    writing = result;
    return result;
  };
  // Never replace a choice that could not be read with the default.
  if (!error) { try { await save(); } catch { error = unreadable; } }
  const session = "s" + crypto.randomBytes(8).toString("hex");
  const appVersion = VERSION.test(version) ? version : "0.0.0";
  const os = oneOf({ darwin: "mac", win32: "windows", linux: "linux" }[platform], OS, "other");
  const common = commonFields({ os, env: releaseEnv, platform, release: osRelease });
  const perf = { ...common, screen: "desktop" };
  // The first launch on which the switch was ever shown: its first batch waits firstDelayMs.
  let firstShownAt = null, settled = !error, generation = 0, visitorTried = false, foundVisitor = null;
  const queue = [], recentCodes = new Map(), active = new Set();
  const available = () => Boolean(endpoint) && typeof fetchImpl === "function";
  const on = () => !closed && settled && !error && state.enabled === true && available();
  const cancel = () => { queue.length = 0; for (const request of active) request.abort(); };
  // Fatal exits: read from disk once per run, removed from disk once the server has answered.
  let exitsLoaded = false;
  const dropExitFile = () => exitFile ? fs.rm(exitFile, { force: true }).catch(() => {}) : Promise.resolve();
  async function settleExits(rids) {
    if (!rids.length || !exitFile) return;
    try {
      const text = await fs.readFile(exitFile, "utf8").catch(() => null);
      const left = text ? readExits(exitFile, () => text).filter((r) => !rids.includes(r.rid)) : [];
      if (left.length && on()) await fs.writeFile(exitFile, JSON.stringify(left), { mode: 0o600 });
      else await dropExitFile();
    } catch {}
  }
  // The queue keeps the newest 200 events: when it is full, the oldest go.
  const bound = () => { if (queue.length > 200) queue.splice(0, queue.length - 200); };
  function push(n, p) {
    if (!on()) return;
    queue.push(p ? { n, t: clock(), p } : { n, t: clock() });
    bound();
  }
  // No answer, no connection, or a server that is busy, failing or asking us to slow down (408,
  // 429, 5xx): the same request can succeed later. Any other answer is final.
  const temporary = status => status === 408 || status === 429 || status >= 500;
  async function flush() {
    if (!on() || state.shown !== true || active.size) return false;
    if (firstShownAt !== null && clock() - firstShownAt < firstDelayMs) return false;
    if (!state.firstOpenSent && !queue.some((e) => e.n === "first_open")) {
      // Once per install, and only while sharing is on: the visit it was downloaded from.
      if (!visitorTried && visitor) {
        visitorTried = true;
        try { foundVisitor = await (typeof visitor === "function" ? visitor() : visitor); } catch { foundVisitor = null; }
        if (!on()) return false;
      }
      queue.unshift({ n: "first_open", t: clock(), p: { ...common, ...(typeof foundVisitor === "string" && ID.test(foundVisitor) ? { visitor: foundVisitor } : {}) } });
    }
    if (!exitsLoaded && exitFile) {
      exitsLoaded = true;
      let text = null;
      try { text = await fs.readFile(exitFile, "utf8"); } catch {}
      if (!on()) return false;
      for (const r of text ? readExits(exitFile, () => text) : [])
        queue.push({ n: "perf_exit", t: r.t, p: { ...perf, cause: r.cause, count: r.count, ...(r.durationMs !== undefined ? { durationMs: r.durationMs } : {}), ...(r.affectedVersion ? { affectedVersion: r.affectedVersion } : {}), rid: r.rid } });
      bound();
    }
    if (!queue.length) return false;
    const events = queue.splice(0, 50), request = new AbortController(), choice = generation;
    active.add(request);
    const timeout = setTimeout(() => request.abort(), timeoutMs);
    timeout.unref?.();
    let sent = false;
    // Kept for the next try, unless sharing was turned off meanwhile: back ahead of the events
    // that came since, in order, within the queue's bound.
    const keep = () => { if (on() && choice === generation) { queue.unshift(...events); bound(); } };
    try {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ install: state.install, platform: "desktop", version: appVersion, session, events }),
        redirect: "error",
        signal: request.signal,
      });
      sent = response.status >= 200 && response.status < 300;
      const exits = events.filter((e) => e.n === "perf_exit").map((e) => e.p.rid);
      if (sent && events.some((e) => e.n === "first_open") && on()) { state.firstOpenSent = true; await save().catch(() => {}); }
      // A server that cannot take the batch now gets it again on the next try. A batch it refused
      // (any other answer) is dropped: it would be refused again.
      if (!sent && temporary(response.status)) keep();
      else await settleExits(exits);
    } catch {
      // Offline, no answer in time, or cancelled.
      keep();
    } finally {
      clearTimeout(timeout);
      active.delete(request);
    }
    return sent;
  }
  const timer = setInterval(() => { void flush(); }, intervalMs);
  timer.unref?.();
  // Helper running time and loop lateness, measured only while sharing is on and was shown.
  const sampler = createLoopSampler({
    tickMs: loopTickMs, windowMs: perfWindowMs, timers, ...(monotonic ? { now: monotonic } : {}),
    onWindow: ({ elapsedMs, samples, slow, stalls, maxMs }) => {
      push("perf_loop", { ...perf, elapsedMs, samples, slow, stalls, maxMs });
      if (elapsedMs >= 1) push("perf_visit", { ...perf, activeMs: Math.min(3600000, elapsedMs), reason: "interval" });
    },
  });
  const sync = () => { if (on() && state.shown === true) sampler.start(); else sampler.stop(); };
  const unwatch = exitFile && watchCrashes ? watchFatal({ file: exitFile, version: appVersion, clock, eligible: () => on() && state.shown === true }) : () => {};
  // A choice that is off (or unreadable) keeps no exit record from an earlier run.
  if (!on()) void dropExitFile();
  sync();
  push("app_open", common);
  return {
    get install() { return state.install; },
    get session() { return session; },
    get enabled() { return on(); },
    get pending() { return queue.length; },
    status: () => ({ available: available(), enabled: state.enabled === true && !error, shown: state.shown === true, error, install: state.install }),
    /** The studio has shown the switch on screen. */
    async shown() {
      if (state.shown === true || closed) return;
      state.shown = true;
      firstShownAt = clock();
      // A choice that could not be read stays as it is on disk until the owner sets one.
      if (error) return;
      try { await save(); } catch { error = unreadable; cancel(); }
      sync();
    },
    setEnabled(value) {
      const enable = value === true, mine = ++generation;
      settled = false;
      // Off takes effect before any disk work: nothing queued or in flight is sent.
      if (!enable) { state.enabled = false; cancel(); sync(); }
      const result = changing.catch(() => {}).then(async () => {
        try {
          if (!enable && offFile) { await fs.mkdir(directory, { recursive: true }); await fs.writeFile(offFile, "off\n", { mode: 0o600 }); await dropExitFile(); }
          state.enabled = enable;
          await save();
          if (enable && offFile) await fs.rm(offFile, { force: true });
          error = null;
          if (mine === generation) settled = true;
          if (enable) push("feature_use", { area: "usage", action: "on" });
          sync();
        } catch {
          state.enabled = false; error = unreadable; cancel(); sync(); void dropExitFile();
          throw new Error(unreadable);
        }
      });
      changing = result;
      return result;
    },
    /** A feature by its fixed area and action; only look choices carry their catalog parts. */
    feature(area, action, look = null) {
      if (!knownFeature(area, action)) return;
      const parts = area === "look" && look && validLook(look) ? Object.fromEntries(PARTS.map((part) => [part, look[part]])) : {};
      push("feature_use", { area, action, ...parts });
    },
    mode(mode) { if (MODES.includes(mode)) push("mode_change", { mode }); },
    /** A profile genuinely added and saved (from the profile stores, never from a page). */
    profileCreated(made) {
      const { mode, source, count = 1 } = made && typeof made === "object" ? made : {};
      if (!MODES.includes(mode) || !CREATED_SOURCES.includes(source) || !Number.isInteger(count) || count < 1 || count > 1000) return;
      push("profile_created", { mode, source, count, rid: newRid(), ...(os !== "other" ? { os } : {}), env: common.env });
    },
    join({ route, app } = {}) { push("phone_join", { route: oneOf(route, ROUTES, "local"), app: oneOf(app, APPS, "other") }); },
    /** A code the studio showed; each code counts at most once in ten minutes. */
    code(code, route = null) {
      if (!Object.hasOwn(CODES, code) || clock() - (recentCodes.get(code) ?? -Infinity) < 600000) return;
      recentCodes.set(code, clock());
      push("status_code", { code, ...(ROUTES.includes(route) ? { route } : {}) });
    },
    flush,
    async close() { closed = true; clearInterval(timer); sampler.stop(); unwatch(); cancel(); await changing.catch(() => {}); await writing.catch(() => {}); },
  };
}

/** For embedders and tests that do not report: records nothing. */
export const noUsage = Object.freeze({ install: null, session: null, enabled: false, pending: 0, status: () => ({ available: false, enabled: false, shown: false, error: null, install: null }),
  async shown() {}, async setEnabled() {}, feature() {}, mode() {}, profileCreated() {}, join() {}, code() {}, async flush() { return false; }, async close() {} });
