import { BUILTIN_FEEDBACK } from "./feedback-cues.mjs";
export { BUILTIN_FEEDBACK };
export const FEEDBACK_LIMITS = Object.freeze({
  entries: 32,
  assetBytes: 2 * 1024 * 1024,
  cacheBytes: 32 * 1024 * 1024,
  patternEvents: 16,
  patternMs: 2000,
  rumbleMs: 5000,
});
const id = (value) =>
  typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(value);
const number = (value, low, high) =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= low &&
  value <= high;
export function validatePattern(pattern) {
  if (!Array.isArray(pattern) || pattern.length > 16)
    throw new Error("A haptic pattern needs at most 16 events.");
  return pattern
    .map((e) => {
      if (
        !e ||
        !number(e.atMs, 0, 2000) ||
        !number(e.durationMs, 1, 2000) ||
        e.atMs + e.durationMs > 2000 ||
        !number(e.intensity, 0, 1) ||
        !number(e.sharpness ?? 0.5, 0, 1)
      )
        throw new Error("Invalid haptic event.");
      return {
        atMs: e.atMs,
        durationMs: e.durationMs,
        intensity: e.intensity,
        sharpness: e.sharpness ?? 0.5,
      };
    })
    .sort((a, b) => a.atMs - b.atMs);
}
export function validateFeedback(message) {
  if (!message || typeof message !== "object")
    throw new Error("Invalid feedback.");
  const result = message.id === undefined ? {} : { id: message.id };
  if (message.id !== undefined && !id(message.id))
    throw new Error("Invalid feedback id.");
  if (message.mode === "stop") {
    if (!["all", "sound", "vibration"].includes(message.channel ?? "all"))
      throw new Error("Invalid feedback channel.");
    return { ...result, mode: "stop", channel: message.channel ?? "all" };
  }
  if (message.mode === "rumble") {
    if (
      !number(message.low, 0, 1) ||
      !number(message.high, 0, 1) ||
      !number(message.durationMs, 0, 5000)
    )
      throw new Error("Invalid rumble.");
    return {
      ...result,
      mode: "rumble",
      low: message.low,
      high: message.high,
      durationMs: message.durationMs,
    };
  }
  if (
    message.mode !== "cue" ||
    !id(message.cue) ||
    !number(message.volume ?? 1, 0, 1)
  )
    throw new Error("Invalid feedback cue.");
  return {
    ...result,
    mode: "cue",
    cue: message.cue,
    volume: message.volume ?? 1,
    ...(message.pattern ? { pattern: validatePattern(message.pattern) } : {}),
  };
}
export function validateCatalog(entries, endpoint) {
  if (!Array.isArray(entries) || entries.length > 32)
    throw new Error("A feedback catalog accepts at most 32 entries.");
  const base = new URL(new URL(endpoint.replace(/^ws/, "http")).origin + "/");
  let total = 0;
  const names = new Set();
  const normalized = entries.map((entry) => {
    if (
      !entry ||
      !id(entry.id) ||
      names.has(entry.id) ||
      Object.hasOwn(BUILTIN_FEEDBACK, entry.id)
    )
      throw new Error("Invalid or duplicate custom cue.");
    names.add(entry.id);
    if (typeof entry.fallback !== "string" || !Object.hasOwn(BUILTIN_FEEDBACK, entry.fallback))
      throw new Error("A custom cue needs a built-in fallback.");
    const result = {
      id: entry.id,
      fallback: entry.fallback,
      ...(entry.pattern ? { pattern: validatePattern(entry.pattern) } : {}),
    };
    if (entry.sound) {
      const s = entry.sound,
        u = new URL(s.url, base);
      if (
        typeof s.url !== "string" ||
        s.url.length > 2048 ||
        u.origin !== base.origin ||
        u.username ||
        u.password ||
        u.hash ||
        !["http:", "https:"].includes(u.protocol) ||
        s.mime !== "audio/wav" ||
        !/^[a-f0-9]{64}$/.test(s.sha256) ||
        !Number.isInteger(s.maxBytes) ||
        s.maxBytes < 44 ||
        s.maxBytes > FEEDBACK_LIMITS.assetBytes
      )
        throw new Error(
          "Custom audio must be a bounded, hashed PCM WAV on the connected game origin.",
        );
      total += s.maxBytes;
      result.sound = {
        url: u.href,
        mime: s.mime,
        sha256: s.sha256,
        maxBytes: s.maxBytes,
      };
    }
    if (total > FEEDBACK_LIMITS.cacheBytes)
      throw new Error("Catalog exceeds 32 MiB.");
    return result;
  });
  if (new TextEncoder().encode(JSON.stringify(normalized)).byteLength > 14000)
    throw new Error("Catalog metadata exceeds the message budget.");
  return normalized;
}
// Strict PCM16 WAV parsing avoids platform codec differences and unbounded decoded audio.
export function inspectFeedbackWav(buffer) {
  const a = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer),
    v = new DataView(a.buffer, a.byteOffset, a.byteLength),
    str = (p, n) => String.fromCharCode(...a.subarray(p, p + n));
  if (
    a.length < 44 ||
    a.length > FEEDBACK_LIMITS.assetBytes ||
    str(0, 4) !== "RIFF" ||
    str(8, 4) !== "WAVE" ||
    v.getUint32(4, true) + 8 !== a.length
  )
    throw new Error("Invalid feedback WAV.");
  let format = null,
    data = null;
  for (let p = 12; p + 8 <= a.length;) {
    const size = v.getUint32(p + 4, true),
      start = p + 8;
    if (start + size > a.length) throw new Error("Truncated WAV.");
    const key = str(p, 4);
    if (key === "fmt ") {
      if (format) throw new Error("Duplicate WAV format.");
      if (
        size < 16 ||
        v.getUint16(start, true) !== 1 ||
        v.getUint16(start + 14, true) !== 16
      )
        throw new Error("Use PCM16 WAV.");
      format = {
        channels: v.getUint16(start + 2, true),
        sampleRate: v.getUint32(start + 4, true),
        block: v.getUint16(start + 12, true),
      };
    }
    if (key === "data") {
      if (data || !format) throw new Error("Duplicate or unordered WAV data.");
      data = { offset: start, bytes: size };
    }
    p = start + size + (size % 2);
  }
  if (
    !format ||
    !data ||
    ![1, 2].includes(format.channels) ||
    format.sampleRate < 8000 ||
    format.sampleRate > 48000 ||
    format.block !== format.channels * 2 ||
    data.bytes % format.block ||
    data.bytes / (format.sampleRate * format.block) > 5
  )
    throw new Error(
      "Feedback WAV must be mono/stereo, 8–48 kHz and at most five seconds.",
    );
  return {
    ...format,
    ...data,
    duration: data.bytes / (format.sampleRate * format.block),
  };
}
