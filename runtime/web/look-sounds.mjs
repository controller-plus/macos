import { keySoundSamples } from "../sdk/web/press-feedback.mjs";

// The native app's original sound packs. These formulas also keep offline previews available.
export const PREVIEW_SOUNDS = ["click", "retro", "bubble", "laser", "coin", "chiptune", "mechanical", "wood", "drums", "typewriter", "chime", "toy"];
export function previewSamples(style, kind = "button", rate = 44100) {
  if (!PREVIEW_SOUNDS.includes(style)) return null;
  if (["click", "retro"].includes(style)) return keySoundSamples(style, kind, rate);
  const k = { button: 0, dpad: 1, shoulder: 2, small: 3 }[kind] || 0;
  const seconds = style === "chime" ? .35 : style === "drums" ? [.12, .14, .22, .06][k] : style === "coin" ? .16 : ["laser", "toy"].includes(style) ? .13 : style === "bubble" ? .08 : .06;
  const out = new Float32Array(Math.floor(rate * seconds)), dt = 1 / rate;
  let noise = 77777, lowpass = 0, phase = 0;
  const white = () => { noise = (Math.imul(noise, 1664525) + 1013904223) >>> 0; return (noise | 0) / 2147483647; };
  const square = f => { phase = (phase + f * dt) % 1; return phase < .5 ? 1 : -1; };
  for (let i = 0; i < out.length; i++) {
    const t = i * dt; let v = 0, f;
    switch (style) {
      case "bubble": f = [300, 260, 200, 420][k] * (1 + t * 40); phase += f * dt; v = .42 * Math.sin(2 * Math.PI * phase) * Math.exp(-t * 55); break;
      case "laser": v = .11 * square([1900, 1500, 1200, 2400][k] * Math.exp(-t * 22)) * Math.exp(-t * 14); break;
      case "coin": v = .1 * square((t < .05 ? [988, 784, 659, 1319] : [1319, 1047, 880, 1760])[k]) * (t < .05 ? 1 : Math.exp(-(t - .05) * 18)); break;
      case "chiptune": v = .1 * square([523.25, 392, 329.63, 1046.5][k]) * Math.exp(-t * 30); break;
      case "mechanical": lowpass += (white() - lowpass) * .6; v = .5 * lowpass * Math.exp(-t * 600) + .35 * Math.sin(2 * Math.PI * [180, 210, 150, 260][k] * t) * Math.exp(-t * 120) + .2 * Math.sin(2 * Math.PI * 4200 * t) * Math.exp(-t * 900); break;
      case "wood": f = [820, 980, 640, 1200][k]; v = .45 * (Math.sin(2 * Math.PI * f * t) + .5 * Math.sin(2 * Math.PI * f * 2.76 * t)) * Math.exp(-t * 85); break;
      case "drums":
        if (k === 2 || k === 1) { f = k === 2 ? 55 + 120 * Math.exp(-t * 30) : 140 + 60 * Math.exp(-t * 25); phase += f * dt; v = (k === 2 ? .8 : .6) * Math.sin(2 * Math.PI * phase) * Math.exp(-t * (k === 2 ? 18 : 22)); }
        else if (k === 0) { lowpass += (white() - lowpass) * .7; v = .45 * lowpass * Math.exp(-t * 32) + .3 * Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 40); }
        else v = .25 * white() * Math.exp(-t * 120);
        break;
      case "typewriter": lowpass += (white() - lowpass) * .85; v = .55 * lowpass * Math.exp(-t * 220) + .15 * Math.sin(2 * Math.PI * 2100 * t) * Math.exp(-t * 300); break;
      case "chime": f = [880, 659.25, 523.25, 1318.5][k]; v = .16 * (Math.sin(2 * Math.PI * f * t) + .45 * Math.sin(2 * Math.PI * f * 2.4 * t) + .2 * Math.sin(2 * Math.PI * f * 5.95 * t)) * Math.exp(-t * 9); break;
      case "toy": f = [1400, 1200, 950, 1700][k] * (1 + .12 * Math.sin(2 * Math.PI * 28 * t)) * (1 + t * 3); phase += f * dt; v = .22 * Math.sin(2 * Math.PI * phase) * Math.exp(-t * 16); break;
    }
    out[i] = Math.max(-1, Math.min(1, v)) * Math.max(0, Math.min(1, t / .002, (seconds - t) / .004));
  }
  return out;
}
