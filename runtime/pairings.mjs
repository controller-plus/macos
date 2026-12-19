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
export async function openPairings(directory, { now = Date.now, limit = MAX_REMEMBERED_PHONES } = {}) {
  const file = directory ? path.join(directory, "pairings.json") : null;
  let phones = [];
  if (file)
    try {
      const parsed = JSON.parse(await fs.readFile(file, "utf8"));
      if (Array.isArray(parsed?.phones)) phones = parsed.phones.filter(valid);
    } catch {}
  let writing = Promise.resolve();
  const save = () => {
    if (!file) return writing;
    const snapshot = JSON.stringify({ version: 1, phones });
    writing = writing
      .then(async () => {
        await fs.mkdir(directory, { recursive: true, mode: 0o700 });
        const temporary = file + "." + process.pid + ".tmp";
        await fs.writeFile(temporary, snapshot, { mode: 0o600 });
        await fs.rename(temporary, file);
      })
      .catch(() => {});
    return writing;
  };
  return {
    get full() { return phones.length >= limit; },
    /** Whether this device already has a remembered entry (so remembering it again adds nothing). */
    has(device) { return phones.some((x) => x.device === device); },
    /** Remembers a phone and returns its key once. One device keeps at most its three newest
     * entries (a phone that scans again after losing its credential), so a single phone cannot
     * fill the store by reconnecting; no other device's entry is ever dropped. */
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
    remove(id) {
      const before = phones.length;
      phones = phones.filter((p) => p.id !== id);
      if (phones.length !== before) save();
      return phones.length !== before;
    },
    list() {
      return phones.map(({ id, name, platform, created, lastSeen }) => ({ id, name, platform, created, lastSeen }));
    },
    flush: () => writing,
  };
}
