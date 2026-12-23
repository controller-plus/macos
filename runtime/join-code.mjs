// The code people type instead of scanning (the join-code paragraph under "Configuration" in README.md).
//
// Six characters the studio shows under the QR code. controller.plus keeps which join link each
// code names (PUT/DELETE /api/join-codes/<CODE>), so a phone that types the code gets exactly the
// link the QR carries. This computer registers its code when it starts, renews it every 2 minutes
// (the server forgets a code 10 minutes after its last renewal), registers the new link whenever
// the QR's link changes, draws a new code on New code or when a phone is removed (the old code is
// deleted at once), and deletes its code when it quits. Requests run one at a time, in order, so a
// deleted code can never be registered again by a request that was still on its way.
//
// A code is shown only while controller.plus holds it: phones only ask controller.plus, so a code it
// does not keep could never be found. Until it does (starting, a new code, controller.plus out of
// reach) the studio's LCD says SCAN THE QR, and the code appears as soon as it is registered.
// Nothing here logs the code or the link.
import crypto from "node:crypto";

// No 0/O, 1/I/L, and no S or Z, which the LCD's pixel font draws like 5 and 2.
export const CODE_ALPHABET = "ABCDEFGHJKMNPQRTUVWXY23456789";
export const CODE_LENGTH = 6;
const CODE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

/** A new code: every character equally likely (29 symbols; bytes 232-255 are drawn again). */
export function drawCode(random = crypto.randomBytes) {
  const limit = 256 - (256 % CODE_ALPHABET.length);
  let code = "";
  while (code.length < CODE_LENGTH)
    for (const byte of random(CODE_LENGTH * 2)) {
      if (byte >= limit) continue;
      code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
      if (code.length === CODE_LENGTH) break;
    }
  return code;
}

/** The code as a person types it (spaces and dashes ignored, any case), or null. */
export function normalizeCode(value) {
  if (typeof value !== "string" || value.length > 32) return null;
  const code = value.replace(/[\s-]/g, "").toUpperCase();
  return CODE.test(code) ? code : null;
}

export function createJoinCode({
  origin = "https://controller.plus",
  // The QR code's current join link (local addresses with their keys, and the relay room).
  link = () => null,
  fetchImpl = globalThis.fetch,
  clock = Date.now,
  renewMs = 120000,
  lifetimeMs = 600000,
  timeoutMs = 5000,
  retryMs = [5000, 15000, 30000, 60000],
  // Link changes that come together (a new relay room, then its token) are registered once.
  settleMs = 250,
  // A code another computer holds is drawn again at once, at most this many times in a row.
  maxTaken = 8,
  // How long quitting may wait for the code's deletion.
  closeMs = 2500,
  random = crypto.randomBytes,
  onChange = () => {},
} = {}) {
  const base = new URL("/api/join-codes/", origin).href;
  const secret = random(32).toString("base64url");
  let code = drawCode(random),
    state = "off",
    registered = null,
    observed = null,
    started = false,
    closed = false,
    timer = null,
    dueAt = Infinity,
    attempt = 0,
    taken = 0,
    inflight = null,
    queue = Promise.resolve();
  // Replaced codes whose deletion did not get through: deleted again once the server answers.
  // (Their link stopped letting phones in when the QR changed; this only tidies the server.)
  const leftovers = new Set();

  const held = () => !!registered && registered.code === code && clock() - registered.at < lifetimeMs;
  const current = () => held() && registered.link === link();
  // The code to show: held at controller.plus, and not naming a link it could not be told about.
  const shown = () => started && !closed && held() && !(state === "failed" && registered.link !== link());
  const status = () => ({ code: shown() ? code : null, state, registered: current() });
  let last = "";
  function changed() {
    const now = JSON.stringify(status());
    if (now === last) return;
    last = now;
    try { onChange(status()); } catch {}
  }
  const set = (next) => { state = next; changed(); };
  function schedule(ms) {
    if (closed) return;
    clearTimeout(timer);
    dueAt = clock() + ms;
    timer = setTimeout(() => { timer = null; dueAt = Infinity; enqueue(register); }, ms);
    timer.unref?.();
  }
  const enqueue = (job) => (queue = queue.then(job, job));

  async function request(method, which, body) {
    const controller = new AbortController(), stop = setTimeout(() => controller.abort(), timeoutMs);
    stop.unref?.();
    controller.method = method;
    inflight = controller;
    try {
      return await fetchImpl(base + which, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        redirect: "error",
        signal: controller.signal,
      });
    } finally {
      clearTimeout(stop);
      if (inflight === controller) inflight = null;
    }
  }
  function failed() {
    set("failed");
    schedule(retryMs[Math.min(attempt++, retryMs.length - 1)]);
  }
  async function register() {
    if (closed) return;
    const which = code, wanted = link();
    observed = wanted;
    // Nothing to name yet: the bridge calls sync() when the QR's link is there.
    if (!wanted) return void schedule(renewMs);
    // A retry stays "failed" (SCAN THE QR) until it succeeds; a renewal stays "ready".
    if (state !== "failed" && !(held() && registered.link === wanted)) set("registering");
    let response;
    try {
      response = await request("PUT", which, { link: wanted, secret });
    } catch {
      if (which === code && !closed) failed();
      return;
    }
    // Replaced meanwhile (New code): the old code's deletion is queued right behind this request.
    if (which !== code || closed) return;
    if (response.ok) {
      registered = { code: which, link: wanted, at: clock() };
      attempt = 0;
      taken = 0;
      for (const old of leftovers) enqueue(() => remove(old));
      set("ready");
      // A link that changed during the request is registered at once.
      schedule(link() !== wanted ? settleMs : renewMs);
      return;
    }
    if (response.status === 409) {
      // Another computer holds it: a new code, at once; after maxTaken in a row, with the back-off.
      code = drawCode(random);
      registered = null;
      changed();
      if (++taken <= maxTaken) return void schedule(0);
    }
    failed();
  }
  async function remove(which) {
    let gone = false;
    try { gone = (await request("DELETE", which, { secret })).ok; } catch {}
    if (gone || which === code) leftovers.delete(which);
    else if (leftovers.size < 16) leftovers.add(which);
  }

  return {
    status,
    start() {
      if (started || closed) return;
      started = true;
      set("registering");
      schedule(0);
    },
    /** Called whenever the studio's state is sent: registers the QR's link when it changed, and the
     * code again when controller.plus has forgotten it (the computer slept: timers slept too). */
    sync() {
      if (!started || closed) return;
      const now = link();
      if (registered && state === "ready" && !held() && dueAt !== Infinity) {
        set("registering");
        return schedule(settleMs);
      }
      if (now === observed) return;
      observed = now;
      if (current()) return;
      if (dueAt > clock() + settleMs) schedule(settleMs);
    },
    /** New code: the old one is deleted at once and a new one registered. */
    rotate() {
      if (!started || closed) return;
      const old = code;
      code = drawCode(random);
      registered = null;
      taken = 0;
      attempt = 0;
      clearTimeout(timer);
      timer = null;
      dueAt = Infinity;
      set("registering");
      enqueue(() => remove(old));
      enqueue(register);
    },
    /** Quitting: stop renewing and delete the code (waits at most closeMs). */
    async close() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      timer = null;
      state = "off";
      if (!started) return;
      // A registration still on its way is cancelled so the deletion goes out now (an earlier
      // code's deletion is not: it finishes first).
      if (inflight?.method === "PUT") inflight.abort();
      const which = code, all = () => Promise.all([remove(which), ...[...leftovers].map(remove)]);
      const done = (queue = queue.then(all, all));
      let wait;
      await Promise.race([done, new Promise((resolve) => { wait = setTimeout(resolve, closeMs); wait.unref?.(); })]);
      clearTimeout(wait);
    },
  };
}
