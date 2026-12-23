// Button sound and button haptics for every key press, anywhere on the controller page: in a game,
// in menus and before joining. The same settings and the same original synthesized sounds as the
// Controller+ apps (PressFeedback.swift). Separate from the game's own sounds and rumble.
//
// Button sound: Off, Click (plastic keys) or Retro (an old console's blip), made once with WebAudio
// and unlocked by the first touch. Browsers mute it with the phone's silent switch where they do.
// Button haptics: Off, Light, Normal or Strong, as short vibration pulses where the browser can
// vibrate (Android Chrome); the option is hidden elsewhere.

export const SOUNDS = Object.freeze(["off", "click", "retro"]);
export const SOUND_NAMES = Object.freeze({ off: "Off", click: "Click", retro: "Retro" });
export const HAPTIC_NAMES = Object.freeze(["Off", "Light", "Normal", "Strong"]);
export const KINDS = Object.freeze(["button", "dpad", "shoulder", "small"]);

/** A key sound, sample by sample, exactly as the apps make it. */
export function keySoundSamples(style, kind, rate = 44100) {
  const retro = style === "retro";
  const seconds = retro ? (kind === "small" ? 0.03 : 0.05) : (kind === "shoulder" ? 0.05 : 0.035);
  const count = Math.floor(rate * seconds), out = new Float32Array(count);
  let noise = 22222, lowpass = 0;
  for (let i = 0; i < count; i++) {
    const t = i / rate;
    let v;
    if (!retro) {
      const [tick, thump, level] = { dpad: [2600, 150, 0.30], shoulder: [1700, 95, 0.34], small: [3400, 210, 0.20] }[kind] || [2900, 125, 0.32];
      noise = (Math.imul(noise, 1664525) + 1013904223) >>> 0;
      const white = (noise | 0) / 2147483647;
      lowpass = Math.fround(lowpass + Math.fround(white - lowpass) * 0.45);
      const burst = lowpass * Math.exp(-t * 900);
      const ping = Math.sin(2 * Math.PI * tick * t) * Math.exp(-t * 420);
      const body = Math.sin(2 * Math.PI * thump * t) * Math.exp(-t * 95);
      v = level * (0.55 * burst + 0.35 * ping + 0.6 * body);
    } else {
      const [from, to, level] = { dpad: [520, 620, 0.12], shoulder: [330, 392, 0.13], small: [1200, 1250, 0.08] }[kind] || [880, 1320, 0.12];
      const f = from + (to - from) * Math.min(1, t / seconds);
      const phase = (f * t) % 1;
      v = level * (phase < 0.5 ? 1 : -1) * Math.exp(-t * 38);
    }
    // A 2 ms fade in and out so nothing clicks at the edges.
    const edge = Math.min(1, t / 0.002, (seconds - t) / 0.002);
    out[i] = v * Math.max(0, edge);
  }
  return out;
}

/** Vibration length (ms) for a press, or 0: level 0 off, 1 light, 2 normal, 3 strong. */
export function hapticMs(level, kind) {
  if (!(level > 0)) return 0;
  const base = [0, 6, 12, 20][Math.min(3, level)];
  return Math.max(1, Math.round(base * ({ dpad: 0.8, shoulder: 1, small: 0.75 }[kind] ?? 1)));
}

/**
 * The player's press feedback. read/write persist the two settings (localStorage by default).
 * Before these settings existed, Vibration off meant no press vibration either.
 */
export function createPressFeedback({
  read = (key) => { try { return localStorage.getItem(key); } catch { return null; } },
  write = (key, value) => { try { localStorage.setItem(key, value); } catch {} },
  vibrate = globalThis.navigator?.vibrate ? (ms) => globalThis.navigator.vibrate(ms) : null,
  AudioContextImpl = globalThis.AudioContext || globalThis.webkitAudioContext,
} = {}) {
  let audio = null;
  const buffers = new Map();
  const legacyVibrationOff = () => { try { return JSON.parse(read("controller-plus-feedback") || "{}").vibration === false; } catch { return false; } };
  const state = {
    sound: SOUNDS.includes(read("controller-press-sound")) ? read("controller-press-sound") : "click",
    haptics: (() => { const n = Number(read("controller-press-haptics")); return read("controller-press-haptics") !== null && n >= 0 && n <= 3 ? Math.round(n) : legacyVibrationOff() ? 0 : 2; })(),
  };
  function buffer(style, kind) {
    const key = style + "." + kind;
    if (!buffers.has(key) && audio) {
      const samples = keySoundSamples(style, kind, audio.sampleRate), b = audio.createBuffer(1, samples.length, audio.sampleRate);
      b.copyToChannel(samples, 0);
      buffers.set(key, b);
    }
    return buffers.get(key);
  }
  return {
    get canVibrate() { return !!vibrate; },
    /** A quiet haptic cue, without a key sound. Respects the button vibration setting. */
    tap(kind = "small") {
      const ms = hapticMs(state.haptics, kind);
      if (ms && vibrate) try { vibrate(ms); } catch {}
    },
    get sound() { return state.sound; },
    set sound(value) { if (SOUNDS.includes(value)) { state.sound = value; write("controller-press-sound", value); } },
    get haptics() { return state.haptics; },
    set haptics(value) { const n = Math.max(0, Math.min(3, Math.round(Number(value) || 0))); state.haptics = n; write("controller-press-haptics", String(n)); },
    /** Browsers start audio only from a touch, and may stop it later: call this from every pointerdown. */
    unlock() {
      if (!AudioContextImpl) return;
      try {
        audio ||= new AudioContextImpl({ latencyHint: "interactive" });
        // "suspended" before the first touch; "interrupted" on an iPhone after a call or a locked screen.
        if (audio.state !== "running") audio.resume().catch(() => {});
      } catch { audio = null; }
    },
    /** A key went down: a click and a tap, each if it is on. */
    press(kind = "button") {
      if (!KINDS.includes(kind)) kind = "button";
      const ms = hapticMs(state.haptics, kind);
      if (ms && vibrate) try { vibrate(ms); } catch {}
      if (state.sound === "off" || !audio || audio.state !== "running") return;
      const b = buffer(state.sound, kind);
      if (!b) return;
      const source = audio.createBufferSource();
      source.buffer = b;
      source.connect(audio.destination);
      source.start();
    },
  };
}
