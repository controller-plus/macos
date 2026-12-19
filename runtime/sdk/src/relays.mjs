// Which relays exist, which ones a client trusts, and which one a host should use.
//
// controller.plus lists every relay at https://controller.plus/api/relays, so a relay added in
// another region needs no update of any app, page or game:
//
//   { "v": 1, "relays": [{ "id": "eu-fsn", "region": "eu", "name": "Europe",
//     "origin": "https://controller.plus" }], "default": "eu-fsn", "maxAgeSeconds": 21600 }
//
// A client trusts controller.plus itself plus every relay of the latest list fetched from that
// address over HTTPS, never a relay that a QR code, a computer, a game or another relay names.
// The list is kept (localStorage in a browser, a file on the desktop), fetched again once it is
// older than maxAgeSeconds, and at once (at most once a minute) when a link names a relay it does
// not list yet. A failed fetch keeps the saved list.
//
// A host that opens a room times every relay's health check and opens it on the nearest one,
// then keeps that relay while it answers (RelayChooser).

export const BUILT_IN_RELAY = "https://controller.plus";
export const RELAY_DIRECTORY_URL = BUILT_IN_RELAY + "/api/relays";
/** Where a relay's WebSocket and health check live, under its origin. */
export const RELAY_SOCKET_PATH = "/relay/ws";
export const RELAY_HEALTH_PATH = "/relay/health";
export const MAX_RELAYS = 64;
export const RELAY_TIMING = Object.freeze({
  /** Default age of a saved list before it is fetched again at launch. */
  maxAgeSeconds: 21600,
  /** The list fetch gives up after this long. */
  directoryTimeoutMs: 5000,
  /** A relay a link names that the list lacks fetches the list again at most this often. */
  onDemandMs: 60000,
  /** Health checks: tries per relay (the best counts) and each one's timeout. */
  tries: 3,
  healthTimeoutMs: 2000,
  /** A relay within this of the fastest ties with it, and a tie goes to the default relay. */
  tieMs: 5,
  /** The relay in use is checked against the others at most this often. */
  recheckMs: 600000,
  /** Moving needs the relay in use to be this much slower than the best ... */
  slowerMs: 60,
  /** ... this many checks in a row. */
  strikes: 3,
});

const ID = /^[a-z0-9-]{1,32}$/, REGION = /^[a-z-]{1,16}$/;
const STORE_KEY = "controller-plus-relays", CHOICE_KEY = "controller-plus-relay-choice";
const plain = value => !!value && typeof value === "object" && !Array.isArray(value);

/** A relay origin in its one accepted form, https://host[:port] (a trailing slash is allowed), or null. */
export function relayOrigin(value) {
  if (typeof value !== "string" || value.length > 200) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || !["", "/"].includes(url.pathname)) return null;
  return value.replace(/\/$/, "").toLowerCase() === url.origin ? url.origin : null;
}

const validName = value => typeof value === "string" && value.length > 0 && [...value].length <= 40 && !/[\p{Cc}\p{Cf}]/u.test(value);

/**
 * A directory checked against the contract: null when it is not one (v other than 1, no relay
 * list). Entries that fail validation and repeated ids or origins are left out; at most 64 are kept.
 */
export function parseRelayDirectory(value) {
  if (!plain(value) || value.v !== 1 || !Array.isArray(value.relays)) return null;
  const relays = [], ids = new Set(), origins = new Set();
  for (const entry of value.relays) {
    if (relays.length >= MAX_RELAYS) break;
    if (!plain(entry) || typeof entry.id !== "string" || !ID.test(entry.id) || typeof entry.region !== "string" || !REGION.test(entry.region)) continue;
    const origin = relayOrigin(entry.origin);
    if (!origin || entry.name !== undefined && !validName(entry.name) || ids.has(entry.id) || origins.has(origin)) continue;
    ids.add(entry.id); origins.add(origin);
    relays.push(Object.freeze({ id: entry.id, region: entry.region, ...(entry.name !== undefined ? { name: entry.name } : {}), origin }));
  }
  const age = value.maxAgeSeconds;
  return Object.freeze({
    v: 1,
    relays: Object.freeze(relays),
    default: relays.some(r => r.id === value.default) ? value.default : null,
    maxAgeSeconds: Number.isFinite(age) && age > 0 ? Math.min(Math.max(Math.round(age), 60), 604800) : RELAY_TIMING.maxAgeSeconds,
  });
}

/** The WebSocket address of a relay, from its origin. */
export function relaySocketURL(origin) {
  const checked = relayOrigin(origin);
  if (!checked) throw new TypeError("Not a relay origin: " + origin);
  return "wss://" + new URL(checked).host + RELAY_SOCKET_PATH;
}

/** Saved text in localStorage, or nothing where storage is blocked or missing. */
export function browserRelayStorage(key = STORE_KEY) {
  const store = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };
  return {
    read() { try { return store()?.getItem(key) ?? null; } catch { return null; } },
    write(text) { try { store()?.setItem(key, text); } catch {} },
  };
}
/** Kept for the life of this program only. */
export function memoryRelayStorage(text = null) {
  return { read: () => text, write(next) { text = next; } };
}

/**
 * The relays this client knows: controller.plus plus the latest list from
 * https://controller.plus/api/relays. Reads and writes its saved copy through `storage`
 * ({ read(): string | null, write(text) }, either may be async).
 */
export class RelayDirectory {
  #fetch; #storage; #now; #timeoutMs; #onDemandMs;
  #saved = null;
  #loading = null;
  #fetching = null;
  #lastFetch = -Infinity;
  constructor({ fetchImpl = globalThis.fetch?.bind(globalThis), storage = null, now = () => Date.now(), timeoutMs = RELAY_TIMING.directoryTimeoutMs, onDemandMs = RELAY_TIMING.onDemandMs } = {}) {
    this.#fetch = fetchImpl;
    this.#storage = storage;
    this.#now = now;
    this.#timeoutMs = timeoutMs;
    this.#onDemandMs = onDemandMs;
  }
  /** Reads the saved copy once. */
  load() {
    return this.#loading ??= (async () => {
      try {
        const text = await this.#storage?.read();
        if (typeof text !== "string" || text.length > 131072) return;
        const saved = JSON.parse(text), directory = parseRelayDirectory(saved?.directory);
        if (directory && Number.isFinite(saved.fetchedAt) && !this.#saved) this.#saved = { directory, fetchedAt: saved.fetchedAt };
      } catch {}
    })();
  }
  /** The saved list as validated, or null before the first fetch. */
  get directory() { return this.#saved?.directory ?? null; }
  get fetchedAt() { return this.#saved?.fetchedAt ?? null; }
  get relays() { return this.#saved?.directory.relays ?? []; }
  /** The list is missing, or older than its maxAgeSeconds. */
  get stale() {
    if (!this.#saved) return true;
    const age = this.#now() - this.#saved.fetchedAt;
    return age < 0 || age >= this.#saved.directory.maxAgeSeconds * 1000;
  }
  /** Is this a relay a client may use? controller.plus always is. */
  isTrusted(origin) {
    const checked = relayOrigin(origin);
    return !!checked && (checked === BUILT_IN_RELAY || this.relays.some(r => r.origin === checked));
  }
  /** At launch: fetches the list when the saved copy is missing or too old (at most once a minute). */
  async refresh() {
    await this.load();
    return this.stale ? this.update({ onDemand: true }) : false;
  }
  /**
   * For an origin a QR code, link, remembered computer or move names: trusted now, or after
   * fetching the list at once (at most once a minute).
   */
  async trust(origin) {
    await this.load();
    if (this.isTrusted(origin)) return true;
    if (!relayOrigin(origin)) return false;
    await this.update({ onDemand: true });
    return this.isTrusted(origin);
  }
  /** Fetches the list now. A fetch for a named relay waits a minute after the last fetch. */
  update({ onDemand = false } = {}) {
    if (this.#fetching) return this.#fetching;
    if (onDemand && this.#now() - this.#lastFetch < this.#onDemandMs && this.#now() >= this.#lastFetch) return Promise.resolve(false);
    this.#lastFetch = this.#now();
    return this.#fetching = this.#download().finally(() => { this.#fetching = null; });
  }
  async #download() {
    if (typeof this.#fetch !== "function") return false;
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = setTimeout(() => controller?.abort(), this.#timeoutMs);
    try {
      const response = await this.#fetch(RELAY_DIRECTORY_URL, {
        cache: "no-store", credentials: "omit", redirect: "error", headers: { Accept: "application/json" },
        ...(controller ? { signal: controller.signal } : {}),
      });
      // Only the list itself: no redirect to another address.
      if (response?.status !== 200 || response.url && response.url !== RELAY_DIRECTORY_URL) return false;
      const text = await response.text();
      if (typeof text !== "string" || text.length > 65536) return false;
      const directory = parseRelayDirectory(JSON.parse(text));
      if (!directory) return false;
      await this.load();
      this.#saved = { directory, fetchedAt: this.#now() };
      try { await this.#storage?.write(JSON.stringify({ v: 1, fetchedAt: this.#saved.fetchedAt, directory })); } catch {}
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * One relay's health check, timed: the best of `tries` answers of 200, in milliseconds, or null
 * when none answered 200 in time.
 */
export async function timeRelayHealth(origin, { fetchImpl = globalThis.fetch?.bind(globalThis), tries = RELAY_TIMING.tries, timeoutMs = RELAY_TIMING.healthTimeoutMs, clock = () => performance.now() } = {}) {
  const checked = relayOrigin(origin);
  if (!checked || typeof fetchImpl !== "function") return null;
  let best = null;
  for (let attempt = 0; attempt < tries; attempt++) {
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = setTimeout(() => controller?.abort(), timeoutMs);
    const started = clock();
    try {
      const response = await fetchImpl(checked + RELAY_HEALTH_PATH, { cache: "no-store", credentials: "omit", redirect: "error", ...(controller ? { signal: controller.signal } : {}) });
      const ms = clock() - started;
      // Read the small body so the next try reuses the connection.
      await response.arrayBuffer?.();
      if (response.status === 200 && ms <= timeoutMs) best = best === null ? ms : Math.min(best, ms);
    } catch {
    } finally {
      clearTimeout(timer);
    }
  }
  return best;
}

/** Every relay timed at once: a Map of origin to milliseconds (null when it did not answer). */
export async function measureRelays(relays, options = {}) {
  const times = await Promise.all(relays.map(async r => [r.origin, await timeRelayHealth(r.origin, options)]));
  return new Map(times);
}

/** The fastest relay that answered, or null. Ties keep the list's order. */
export function fastestRelay(relays, times) {
  let best = null;
  for (const r of relays) {
    const ms = times.get(r.origin);
    if (Number.isFinite(ms) && (!best || ms < best.ms)) best = { origin: r.origin, ms };
  }
  return best;
}

/** The relay for a new room: the fastest that answered; ties and failures go to the default. */
export function pickRelay(relays, times, defaultOrigin, { tieMs = RELAY_TIMING.tieMs } = {}) {
  const best = fastestRelay(relays, times);
  if (!best) return defaultOrigin;
  const fallback = times.get(defaultOrigin);
  return Number.isFinite(fallback) && fallback - best.ms <= tieMs ? defaultOrigin : best.origin;
}

function choiceState(value) {
  if (!plain(value)) return null;
  const origin = relayOrigin(value.origin), due = value.due == null ? null : relayOrigin(value.due);
  if (!origin || value.due != null && !due) return null;
  return {
    origin,
    failed: value.failed === true,
    measuredAt: Number.isFinite(value.measuredAt) ? value.measuredAt : null,
    strikes: Number.isInteger(value.strikes) && value.strikes >= 0 && value.strikes <= 1000 ? value.strikes : 0,
    due,
  };
}

/**
 * The relay a host opens its rooms on. The first room goes to the fastest healthy relay (ties
 * and failures to the default). Later rooms stay on it while it answers; it is timed against
 * the others again after a failure, and the best becomes due when the one in use was more than
 * 60 ms slower three checks in a row (checks at most every ten minutes). A host moves only a
 * room nobody is in.
 */
export class RelayChooser {
  #directory; #storage; #now; #measure; #timing;
  #state = null;
  #loading = null;
  #choosing = null;
  #checking = null;
  constructor({
    directory = new RelayDirectory(),
    fetchImpl = globalThis.fetch?.bind(globalThis),
    storage = null,
    now = () => Date.now(),
    measure = relays => measureRelays(relays, { fetchImpl }),
    timing = {},
  } = {}) {
    this.#directory = directory;
    this.#storage = storage;
    this.#now = now;
    this.#measure = measure;
    this.#timing = { ...RELAY_TIMING, ...timing };
  }
  get directory() { return this.#directory; }
  /** The relay in use (or chosen for the next room), or null before the first choice. */
  get current() { return this.#state?.origin ?? null; }
  /** A faster relay the host should move to once its room is empty, or null. */
  get due() { return this.#state?.due ?? null; }
  load() {
    return this.#loading ??= (async () => {
      try {
        const text = await this.#storage?.read();
        if (typeof text === "string" && text.length <= 4096 && !this.#state) this.#state = choiceState(JSON.parse(text));
      } catch {}
    })();
  }
  /** Relays a host may open rooms on: the list's, or controller.plus when there is none. */
  candidates() {
    const listed = this.#directory.relays;
    return listed.length ? listed : [{ id: "built-in", region: "", origin: BUILT_IN_RELAY }];
  }
  defaultOrigin(candidates = this.candidates()) {
    const directory = this.#directory.directory;
    return candidates.find(r => r.id === directory?.default)?.origin ?? candidates.find(r => r.origin === BUILT_IN_RELAY)?.origin ?? candidates[0].origin;
  }
  /**
   * The relay for a new room. exclude: a relay that just failed to open one; the best of the
   * others is chosen instead (or exclude itself when there is no other).
   */
  choose({ exclude = null } = {}) {
    if (exclude) return this.#choose(relayOrigin(exclude));
    return this.#choosing ??= this.#choose().finally(() => { this.#choosing = null; });
  }
  async #choose(exclude = null) {
    await Promise.all([this.load(), this.#directory.refresh()]);
    const list = this.candidates().filter(r => r.origin !== exclude), listed = origin => list.some(r => r.origin === origin), state = this.#state;
    if (!list.length) return exclude;
    if (state?.due && listed(state.due)) return this.#use(state.due);
    if (state && !state.failed && listed(state.origin)) return state.origin;
    if (list.length === 1) return this.#use(list[0].origin, state?.measuredAt ?? null);
    const times = await this.#measure(list);
    return this.#use(pickRelay(list, times, this.defaultOrigin(list), this.#timing), this.#now());
  }
  #use(origin, measuredAt = this.#now()) {
    this.#state = { origin, failed: false, measuredAt, strikes: 0, due: null };
    this.#save();
    return origin;
  }
  /** The relay stopped answering (a room could not open on it, or its room was lost). */
  failed(origin) {
    if (!this.#state || this.#state.origin !== relayOrigin(origin) || this.#state.failed) return;
    this.#state = { ...this.#state, failed: true };
    this.#save();
  }
  /** The relay answered again (its room came back). */
  answered(origin) {
    if (!this.#state || this.#state.origin !== relayOrigin(origin) || !this.#state.failed) return;
    this.#state = { ...this.#state, failed: false };
    this.#save();
  }
  /**
   * Times the relays against the one in use, at most every ten minutes. Returns the relay that
   * is due (after three checks in a row that found the one in use more than 60 ms slower), or null.
   */
  check() {
    return this.#checking ??= this.#check().finally(() => { this.#checking = null; });
  }
  async #check() {
    await this.load();
    const state = this.#state;
    if (!state) return null;
    const since = this.#now() - (state.measuredAt ?? -Infinity);
    if (since >= 0 && since < this.#timing.recheckMs) return state.due;
    await this.#directory.refresh();
    const list = this.candidates();
    const listed = list.some(r => r.origin === state.origin);
    if (listed && list.length < 2) {
      this.#state = { ...state, measuredAt: this.#now(), strikes: 0, due: null };
      this.#save();
      return null;
    }
    const times = await this.#measure(list);
    if (this.#state !== state) return this.#state?.due ?? null;
    const best = fastestRelay(list, times), mine = times.get(state.origin);
    let strikes = 0, due = null;
    if (!listed) {
      // controller.plus no longer lists it: phones would refuse it, so it is due at once.
      due = pickRelay(list, times, this.defaultOrigin(list), this.#timing);
    } else if (best && best.origin !== state.origin && (!Number.isFinite(mine) || mine - best.ms > this.#timing.slowerMs)) {
      strikes = state.strikes + 1;
      if (strikes >= this.#timing.strikes) due = best.origin;
    }
    this.#state = { ...state, measuredAt: this.#now(), strikes, due };
    this.#save();
    return due;
  }
  #save() {
    try {
      const result = this.#storage?.write(JSON.stringify({ v: 1, ...this.#state }));
      result?.catch?.(() => {});
    } catch {}
  }
}

// One list and one choice per fetch function, so every room and controller of a page or program
// agrees. In a browser both are kept in localStorage.
const directories = new WeakMap(), choosers = new WeakMap(), noFetch = {};
const sharedKey = fetchImpl => typeof fetchImpl === "function" ? fetchImpl : noFetch;
const callable = fetchImpl => typeof fetchImpl === "function" ? (...args) => fetchImpl(...args) : undefined;
const browser = () => typeof globalThis.document !== "undefined";

/** The relay list this page or program shares. */
export function sharedRelayDirectory(fetchImpl = globalThis.fetch) {
  const key = sharedKey(fetchImpl);
  let directory = directories.get(key);
  if (!directory) {
    directory = new RelayDirectory({ fetchImpl: callable(fetchImpl), storage: browser() ? browserRelayStorage() : memoryRelayStorage() });
    directories.set(key, directory);
  }
  return directory;
}
/** The relay choice this page or program shares, for its rooms. */
export function sharedRelayChooser(fetchImpl = globalThis.fetch) {
  const key = sharedKey(fetchImpl);
  let chooser = choosers.get(key);
  if (!chooser) {
    chooser = new RelayChooser({ directory: sharedRelayDirectory(fetchImpl), fetchImpl: callable(fetchImpl), storage: browser() ? browserRelayStorage(CHOICE_KEY) : memoryRelayStorage() });
    choosers.set(key, chooser);
  }
  return chooser;
}
