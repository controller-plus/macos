import {
  BUILTIN_FEEDBACK,
  validateCatalog,
  validateFeedback,
  inspectFeedbackWav,
} from "../src/feedback.mjs";
import { sha256 } from "../vendor/sha256.mjs";

/**
 * A cue's pattern as navigator.vibrate steps (on, off, on, ... in milliseconds). A browser's
 * vibration has one strength, full, so strength becomes length: each pulse lasts its share of its
 * strength (a shot at 0.9 nearly all of it, a reload tick at 0.22 a fifth), never under 8 ms, the
 * shortest a phone's motor is felt at. Without this, every faint tick buzzed as hard as a shot.
 */
export function vibrationSteps(pattern) {
  const pulses = pattern
    .filter((e) => e.intensity > 0 && e.durationMs > 0)
    .map((e) => [e.atMs, e.atMs + Math.max(8, e.durationMs * Math.min(1, e.intensity))])
    .sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [start, end] of pulses) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  const steps = [];
  let at = 0;
  for (const [start, end] of merged) {
    steps.push(Math.round(start - at), Math.round(end - start));
    at = end;
  }
  // The steps begin with a pause; navigator.vibrate's begin with a vibration.
  if (steps[0] === 0) steps.shift();
  else if (steps.length) steps.unshift(0);
  return steps;
}

export class FeedbackCache {
  constructor(limit = 8 * 1024 * 1024) {
    this.limit = limit;
    this.memory = new Map();
    this.bytes = 0;
    this.db = new Promise((resolve) => {
      // Without a database, or where the browser blocks it (open throws), sounds stay in memory.
      try {
        const r = indexedDB.open("controller-plus-feedback", 1);
        r.onupgradeneeded = () =>
          r.result.createObjectStore("audio", { keyPath: "key" });
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  remember(key, data) {
    if (data.byteLength > this.limit) return;
    const old = this.memory.get(key);
    if (old) this.bytes -= old.byteLength;
    this.memory.delete(key);
    this.memory.set(key, data);
    this.bytes += data.byteLength;
    while (this.bytes > this.limit) {
      const first = this.memory.keys().next().value;
      this.bytes -= this.memory.get(first).byteLength;
      this.memory.delete(first);
    }
  }
  async get(key) {
    if (this.memory.has(key)) {
      const data = this.memory.get(key);
      this.remember(key, data);
      return data;
    }
    const db = await this.db;
    if (!db) return null;
    try {
      const row = await new Promise((resolve) => {
        const r = db.transaction("audio").objectStore("audio").get(key);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => resolve(null);
      });
      if (!row) return null;
      const expected = key.split(":").at(-1);
      try {
        if (!/^[a-f0-9]{64}$/.test(expected) || sha256(row.data) !== expected)
          throw new Error();
        inspectFeedbackWav(row.data);
      } catch {
        db.transaction("audio", "readwrite").objectStore("audio").delete(key);
        return null;
      }
      this.remember(key, row.data);
      const tx = db.transaction("audio", "readwrite");
      tx.objectStore("audio").put({ ...row, at: Date.now() });
      return row.data;
    } catch {
      return null;
    }
  }
  async put(key, data) {
    this.remember(key, data);
    const db = await this.db;
    if (!db) return;
    try {
      const rows = await new Promise((resolve) => {
        const rows = [];
        const r = db.transaction("audio").objectStore("audio").openCursor();
        r.onsuccess = () => {
          const c = r.result;
          if (!c) return resolve(rows);
          rows.push({
            key: c.value.key,
            at: c.value.at,
            bytes: c.value.data.byteLength,
          });
          c.continue();
        };
        r.onerror = () => resolve(rows);
      });
      const tx = db.transaction("audio", "readwrite"),
        store = tx.objectStore("audio");
      let total = data.byteLength;
      for (const row of rows) if (row.key !== key) total += row.bytes;
      for (const row of rows.sort((a, b) => a.at - b.at)) {
        if (total <= 32 * 1024 * 1024) break;
        if (row.key !== key) {
          store.delete(row.key);
          total -= row.bytes;
        }
      }
      store.put({ key, data, at: Date.now() });
    } catch {
      /* Private mode and quota errors keep the bounded memory cache. */
    }
  }
  async clear() {
    this.memory.clear();
    this.bytes = 0;
    const db = await this.db;
    if (db)
      try {
        db.transaction("audio", "readwrite").objectStore("audio").clear();
      } catch {}
  }
}
export class FeedbackPlayer {
  constructor({ endpoint, local = false, scope = "", visual = () => {}, result = () => {} }) {
    this.endpoint = endpoint; this.scope=scope;
    this.local = local;
    this.visual = visual;
    this.result = result;
    this.catalog = new Map();
    this.cache = new FeedbackCache();
    this.voices = new Set();
    this.decoded = new Map();
    this.decodedBytes = 0;
    this.requests = new Set();
    this.generation = 0;
    this.catalogGeneration = 0;
    this.active = true;
    this.tokens = 20;
    this.last = performance.now();
    this.impactUntil = this.impactPower = 0;
    this.catalogAt = -Infinity;
    try {
      const saved = JSON.parse(
        localStorage.getItem("controller-plus-feedback") || "null",
      );
      this.preferences = { sound: saved?.sound !== false, vibration: saved?.vibration !== false };
    } catch {
      this.preferences = { sound: true, vibration: true };
    }
  }
  async unlock() {
    if (!this.active || !this.preferences.sound) return;
    const generation = this.catalogGeneration;
    if (!this.audio) {
      const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (Audio) this.audio = new Audio();
    }
    try {
      await this.audio?.resume();
    } catch {}
    if (!this.local && !this.preloaded && generation === this.catalogGeneration) {
      this.preloaded = true;
      for (const [cue, value] of Object.entries(BUILTIN_FEEDBACK)) {
        if (generation !== this.catalogGeneration || !this.preferences.sound) break;
        const sound = {
          ...value.sound,
          url: new URL(
            "/sdk/assets/feedback/" + value.sound.file,
            location.href,
          ).href,
        };
        await this.load("builtin:" + cue + ":" + sound.sha256, sound).catch(
          () => {},
        );
      }
    }
  }
  configure(channel, on) {
    this.stop(channel);
    this.preferences[channel] = !!on;
    if (channel === "sound") {
      if (!on) this.cancelDownloads();
      else {
        this.unlock().catch(() => {});
        this.prefetch().catch(() => {});
      }
    }
    try {
      localStorage.setItem(
        "controller-plus-feedback",
        JSON.stringify(this.preferences),
      );
    } catch {}
  }
  stop(channel = "all") {
    if (channel !== "vibration") this.generation++;
    if (channel !== "vibration") {
      for (const voice of this.voices)
        try {
          voice.stop();
        } catch {}
      this.voices.clear();
    }
    if (channel !== "sound") {
      this.impactUntil = this.impactPower = 0;
      this.vibratingUntil = 0;
      navigator.vibrate?.(0);
    }
  }
  cancelDownloads() {
    this.catalogGeneration++;
    for (const r of this.requests) r.abort();
    this.requests.clear();
    this.preloaded = false;
  }
  setActive(active) {
    this.active = active;
    this.stop();
    if (!active) this.cancelDownloads();
    else this.prefetch();
  }
  async prefetch() {
    const generation = this.catalogGeneration;
    if (!this.active || !this.preferences.sound || navigator.connection?.saveData) return;
    for (const entry of this.catalog.values()) {
      if (generation !== this.catalogGeneration || !this.active) break;
      if (entry.sound) await this.load(this.key(entry), entry.sound).catch(() => {});
    }
  }
  async register(entries) {
    let catalog;
    try {
      catalog = validateCatalog(entries, this.endpoint);
    } catch {
      return;
    }
    const remaining = 1000 - (performance.now() - this.catalogAt);
    if (remaining > 0) {
      clearTimeout(this.catalogTimer);
      this.catalogTimer = setTimeout(
        () => this.register(catalog),
        remaining + 1,
      );
      return;
    }
    this.catalogAt = performance.now();
    this.stop();
    this.cancelDownloads();
    this.catalog = new Map(catalog.map((e) => [e.id, e]));
    await this.prefetch();
  }
  key(entry) {
    return (
      new URL(this.endpoint.replace(/^ws/, "http")).origin +
      ":" + this.scope + ":" +
      entry.id +
      ":" +
      entry.sound.sha256
    );
  }
  async load(key, sound) {
    if (!this.active || !this.preferences.sound) return null;
    const generation = this.catalogGeneration;
    const cached = await this.cache.get(key);
    if (generation !== this.catalogGeneration || !this.active || !this.preferences.sound)
      return null;
    if (cached) {
      try {
        inspectFeedbackWav(cached);
        if (sha256(cached) === sound.sha256) return cached;
      } catch {}
    }
    if (this.requests.size >= 2) return null;
    const controller = new AbortController();
    this.requests.add(controller);
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch(sound.url, {
        signal: controller.signal,
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        cache: "no-store",
      });
      if (
        !response.ok ||
        !["audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave"].includes(
          response.headers.get("content-type")?.split(";")[0],
        )
      )
        return null;
      const reader = response.body.getReader();
      let bytes = 0,
        chunks = [];
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > sound.maxBytes) {
          await reader.cancel();
          return null;
        }
        chunks.push(value);
      }
      const data = new Uint8Array(bytes);
      let at = 0;
      for (const chunk of chunks) {
        data.set(chunk, at);
        at += chunk.length;
      }
      if (sha256(data) !== sound.sha256) return null;
      inspectFeedbackWav(data);
      if (generation !== this.catalogGeneration || !this.active) return null;
      await this.cache.put(key, data);
      return data;
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
      this.requests.delete(controller);
    }
  }
  // Locally rendered and decoded game sounds share one volume switch and voice limit.
  playBuffer(buffer, volume) {
    if (!this.active || !this.preferences.sound || !this.audio || this.voices.size >= 4) return false;
    const voice = this.audio.createBufferSource(), gain = this.audio.createGain();
    gain.gain.value = volume;
    voice.buffer = buffer;
    voice.connect(gain).connect(this.audio.destination);
    voice.onended = () => this.voices.delete(voice);
    this.voices.add(voice);
    voice.start();
    return true;
  }
  vibration(pattern) {
    if (!this.preferences.vibration || !navigator.vibrate) return false;
    const steps = vibrationSteps(pattern);
    if (!steps.length || !navigator.vibrate(steps)) return false;
    this.vibratingUntil = performance.now() + steps.reduce((sum,ms)=>sum+ms,0);
    return true;
  }
  async dispose() {
    clearTimeout(this.catalogTimer);
    this.setActive(false);
    await this.audio?.close().catch(() => {});
    this.decoded.clear();
    const db = await this.cache.db;
    db?.close();
  }
  async clearCache() {
    this.stop();
    this.cancelDownloads();
    this.decoded.clear();
    this.decodedBytes = 0;
    this.preloaded = false;
    await this.cache.clear();
  }
  async decode(key, data) {
    if (this.decoded.has(key)) {
      const buffer = this.decoded.get(key);
      this.decoded.delete(key);
      this.decoded.set(key, buffer);
      return buffer;
    }
    const expected = key.split(":").at(-1);
    if (sha256(data) !== expected)
      throw new Error("Cached audio hash mismatch");
    inspectFeedbackWav(data);
    const buffer = await this.audio.decodeAudioData(
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
    );
    const bytes = buffer.length * buffer.numberOfChannels * 4;
    if (bytes <= 8 * 1024 * 1024) {
      const existing = this.decoded.get(key);
      if (!existing) {
        this.decoded.set(key, buffer);
        this.decodedBytes += bytes;
      }
      while (this.decodedBytes > 8 * 1024 * 1024) {
        const first = this.decoded.keys().next().value,
          b = this.decoded.get(first);
        this.decodedBytes -= b.length * b.numberOfChannels * 4;
        this.decoded.delete(first);
      }
    }
    return buffer;
  }
  async play(raw) {
    let f;
    try {
      f = validateFeedback(raw);
    } catch {
      return;
    }
    if (f.mode === "stop") {
      this.stop(f.channel);
      return;
    }
    if (!this.active || document.hidden) return;
    const now = performance.now();
    this.tokens = Math.min(20, this.tokens + (now - this.last) * 0.01);
    this.last = now;
    if (f.mode === "rumble" && (!f.durationMs || !Math.max(f.low,f.high))) {
      this.stop("vibration");
      if (f.id) this.result({id:f.id, status:"played"});
      return;
    }
    if (this.tokens < 1) {
      if (f.id) this.result({ id: f.id, status: "rate_limited" });
      return;
    }
    this.tokens--;
    if (f.mode === "rumble") {
      const power = Math.max(f.low,f.high);
      if (f.durationMs < 250) {
        if (now < this.impactUntil && power <= this.impactPower + .02) {
          this.impactUntil=Math.max(this.impactUntil,now+80);
          this.tokens++;
          if (f.id) this.result({ id:f.id, status:"rate_limited" });
          return;
        }
        this.impactUntil=now+f.durationMs+35;
        this.impactPower=power;
      } else this.impactUntil=this.impactPower=0;
      // A new Vibration API call replaces the old pattern atomically.
      const supported = this.vibration([
        {
          atMs: 0,
          durationMs: f.durationMs,
          intensity: Math.max(f.low, f.high),
        },
      ]);
      if (f.id)
        this.result({ id: f.id, status: supported ? "played" : "unavailable" });
      return;
    }
    const generation = this.generation,
      custom = this.catalog.get(f.cue),
      fallback =
        BUILTIN_FEEDBACK[custom?.fallback || f.cue] ||
        BUILTIN_FEEDBACK["ui.tap"],
      cue = custom || fallback;
    let usedFallback = !custom && !BUILTIN_FEEDBACK[f.cue];
    const vibrated = this.vibration(
      f.pattern || cue.pattern || fallback.pattern,
    );
    let played = false;
    if (
      this.preferences.sound &&
      this.audio?.state === "running" &&
      this.voices.size < 4
    ) {
      let data = null,
        key = null;
      if (custom?.sound) {
        key = this.key(custom);
        data = await this.cache.get(key);
        usedFallback = !data;
        if (!data) this.load(this.key(custom), custom.sound).catch(() => {});
      }
      if (!data) {
        const name =
          custom?.fallback || (BUILTIN_FEEDBACK[f.cue] ? f.cue : "ui.tap");
        key = "builtin:" + name + ":" + fallback.sound.sha256;
        data = await this.cache.get(key);
        if (!data)
          this.load(key, {
            ...fallback.sound,
            url: new URL(
              "/sdk/assets/feedback/" + fallback.sound.file,
              location.href,
            ).href,
          }).catch(() => {});
      }
      if (
        data &&
        generation === this.generation &&
        this.active &&
        !document.hidden
      ) {
        try {
          const buffer = await this.decode(key, data);
          if (
            generation !== this.generation ||
            !this.active ||
            document.hidden ||
            this.voices.size >= 4
          )
            return;
          played = this.playBuffer(buffer, f.volume);
        } catch {}
      }
    }
    if (generation !== this.generation || !this.active) return;
    this.visual();
    if (f.id)
      this.result({
        id: f.id,
        status: usedFallback
          ? "fallback"
          : played || vibrated
            ? "played"
            : "unavailable",
      });
  }
}
