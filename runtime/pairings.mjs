// Phones this computer remembers. A phone that joined by QR over the encrypted connection gets a
// pairing (id + random key) and later reconnects with it, without scanning, until either side
// forgets the other. Only a SHA-256 hash of each key is stored, next to the TLS identity, in a
// file only this user can read.
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { MAX_REMEMBERED_PHONES } from "./limits.mjs";

const hash = (secret) => crypto.createHash("sha256").update(secret).digest("base64url");
const valid = (p) =>
  p && typeof p.id === "string" && typeof p.secret === "string" && typeof p.device === "string";

// The bound refuses new pairings; it never revokes a remembered phone.
const PER_DEVICE = 3;
/** A failed write as the owner should read it: what happened and what to do about it. */
function notSaved(error, directory) {
  const reason = {
    ENOSPC: "The disk is full. Free some space",
    EDQUOT: "The disk is full. Free some space",
    EACCES: "Controller+ is not allowed to write to " + directory + ". Check that folder's permissions",
    EPERM: "Controller+ is not allowed to write to " + directory + ". Check that folder's permissions",
    EROFS: directory + " is on a read-only disk. Make it writable",
  }[error?.code] || "Writing to " + directory + " failed (" + (error?.code || error?.message || "unknown error") + "). Check that disk";
  return Object.assign(new Error(reason + ", then press Try again."), { code: "pairings_not_saved", cause: error });
}

export async function openPairings(directory, { now = Date.now, limit = MAX_REMEMBERED_PHONES, retryMs = 15000 } = {}) {
  const file = directory ? path.join(directory, "pairings.json") : null;
  let phones = [];
  if (file)
    try {
      const parsed = JSON.parse(await fs.readFile(file, "utf8"));
      if (Array.isArray(parsed?.phones)) phones = parsed.phones.filter(valid);
    } catch {}
  // Every change bumps `version`; a write stores whatever is current when it runs, so a later
  // successful write also carries an earlier change whose own write failed. `saved` is the
  // version on disk. Until they match, `problem` holds the last failure and a retry is scheduled.
  let writing = Promise.resolve(), version = 0, saved = 0, problem = null, retry = null;
  const write = async () => {
    if (saved === version) return;
    const target = version, snapshot = JSON.stringify({ version: 1, phones });
    const temporary = file + "." + process.pid + ".tmp";
    try {
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      await fs.writeFile(temporary, snapshot, { mode: 0o600 });
      await fs.rename(temporary, file);
    } catch (error) {
      await fs.rm(temporary, { force: true }).catch(() => {});
      problem = notSaved(error, directory);
      if (!retry && retryMs > 0) {
        retry = setTimeout(() => { retry = null; queue().catch(() => {}); }, retryMs);
        retry.unref?.();
      }
      throw problem;
    }
    saved = Math.max(saved, target);
    if (saved === version) {
      problem = null;
      clearTimeout(retry);
      retry = null;
    }
  };
  // Runs after every earlier write; rejects only when this write itself fails.
  const queue = () => {
    const run = writing.then(write);
    writing = run.catch(() => {});
    return run;
  };
  const save = () => {
    if (!file) return Promise.resolve();
    version++;
    const run = queue();
    run.catch(() => {});
    return run;
  };
  return {
    get full() { return phones.length >= limit; },
    /** Whether this device already has a remembered entry (so remembering it again adds nothing). */
    has(device) { return phones.some((x) => x.device === device); },
    /** Remembers a phone and returns its key once; it is on disk only after `flush()` resolves.
     * One device keeps at most its three newest entries (a phone that scans again after losing
     * its credential), so a single phone cannot fill the store by reconnecting; no other
     * device's entry is ever dropped. */
    create({ device, name = "Phone", platform = "" }) {
      const own = phones.filter((x) => x.device === device).sort((a, b) => b.lastSeen - a.lastSeen);
      // At the bound this device's new entry takes the place of its own oldest one.
      const keep = phones.length - Math.max(0, own.length - (PER_DEVICE - 1)) >= limit ? Math.min(own.length, PER_DEVICE - 1) - 1 : PER_DEVICE - 1;
      for (const old of own.slice(Math.max(0, keep))) phones.splice(phones.indexOf(old), 1);
      if (phones.length >= limit) throw Object.assign(new Error("This computer remembers the maximum number of phones. Remove a phone before pairing another."), { code: "pairings_full" });
      const id = crypto.randomBytes(12).toString("base64url"),
        secret = crypto.randomBytes(32).toString("base64url");
      phones.push({
        id,
        device,
        name: String(name).replace(/[\x00-\x1f\p{Cf}]/gu, "").slice(0, 48) || "Phone",
        platform: String(platform).slice(0, 24),
        secret: hash(secret),
        created: now(),
        lastSeen: now(),
      });
      save();
      return { id, secret };
    },
    /** The remembered phone for this id and key, or null. Constant-time key comparison. */
    verify(id, secret) {
      const p = phones.find((x) => x.id === id);
      if (!p || typeof secret !== "string") return null;
      const a = Buffer.from(p.secret),
        b = Buffer.from(hash(secret));
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
      p.lastSeen = now();
      save();
      return p;
    },
    /**
     * The stored SHA-256 of a remembered phone's key (bytes), or null. A phone joining from
     * another network proves it holds the key with an HMAC over this value (remote.mjs), so the
     * key itself never travels.
     */
    key(id) {
      const p = phones.find((x) => x.id === id);
      if (!p) return null;
      const bytes = Buffer.from(p.secret, "base64url");
      return bytes.length === 32 ? bytes : null;
    },
    /** Marks a remembered phone as just seen (after it proved its pairing another way). */
    touch(id) {
      const p = phones.find((x) => x.id === id);
      if (!p) return;
      p.lastSeen = now();
      save();
    },
    /** Forgets a phone at once for this running app; `flush()` makes that survive a restart. */
    remove(id) {
      const before = phones.length;
      phones = phones.filter((p) => p.id !== id);
      if (phones.length !== before) save();
      return phones.length !== before;
    },
    list() {
      return phones.map(({ id, name, platform, created, lastSeen }) => ({ id, name, platform, created, lastSeen }));
    },
    /** Writes anything not yet on disk. Resolves once the file matches this list; rejects with
     * an owner-readable error (code "pairings_not_saved") when it could not be written. */
    flush: () => (file ? queue() : Promise.resolve()),
    /** The last write failure while the file is behind this list, or null when it is current. */
    get problem() { return saved === version ? null : problem; },
  };
}
