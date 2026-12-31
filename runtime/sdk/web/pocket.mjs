// Runs the Pocket games in a browser: the WebAssembly core, its picture on a canvas, its sounds, and the words in the player's language.
// The URL follows this module even when the game serves it under its own path.
export const MODES = { gamepad: 0, wheel: 1, flight: 2, remote: 3 };
export const KEYS = { up: 1, down: 2, left: 4, right: 8, a: 16, b: 32, x: 64, y: 128, l: 256, r: 512, start: 1024, select: 2048 };
const FLOATS = ["steer", "gas", "brake", "roll", "pitch", "throttle", "lx", "ly", "rx", "ry", "tilt_x", "tilt_y", "swing"];
const PALETTE = ["#d6e2b0", "#b7c88e", "#90a66e", "#637c50", "#3b5239", "#1a281f", "#f7f6dc", "#db483b", "#8c2930", "#ef903c", "#f8cf5a", "#4b92c4", "#2a4778", "#92d8d0", "#f1c097", "#86563b", "#5ca84b", "#be638c"];

export async function createPocket({ source = new URL("./pocket.wasm", import.meta.url), translate = (s) => s, font = "Pixel", onSound = null, onBuzz = null, onTick = null, seed } = {}) {
  const bytes = source instanceof Uint8Array || source instanceof ArrayBuffer ? source : await (await fetch(source)).arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, {}), x = instance.exports, mem = x.memory;
  const decoder = new TextDecoder(), strings = new Map(), words = new Map();
  function text(at) {
    if (!strings.has(at)) {
      const b = new Uint8Array(mem.buffer, at);
      strings.set(at, decoder.decode(b.subarray(0, b.indexOf(0))));
    }
    return strings.get(at);
  }
  // A sentence names the player's own keys: letters, or the cross and the circle.
  const LETTERS = { A: "A", B: "B" }, SIGNS = { A: "\u2715", B: "\u25cb" };
  let printed = LETTERS;
  const named = (sentence, names = printed) => translate(sentence).replace(/\{([AB])\}/g, (_, key) => names[key]);
  let due = 0, frame, pen, picture;
  const taps = [], swings = [];
  function resetInput() { due = taps.length = swings.length = 0; }
  let audio = null; const cache = new Map();
  function sound(id, context) {
    if (cache.get(id)?.sampleRate !== context.sampleRate) {
      const n = x.sound_render(id, context.sampleRate);
      const b = context.createBuffer(1, n, context.sampleRate);
      b.copyToChannel(new Float32Array(mem.buffer, x.sound_data(), n), 0);
      cache.set(id, b);
    }
    return cache.get(id);
  }
  function play(id) {
    if (onSound) return onSound(id, sound);
    if (!audio) return;
    const s = audio.createBufferSource(), g = audio.createGain(); s.buffer = sound(id, audio); g.gain.value = .35; s.connect(g).connect(audio.destination); s.start();
  }
  const p = {
    /** Sounds need a touch or a key first. */
    wake() { audio ??= new (globalThis.AudioContext || globalThis.webkitAudioContext)(); if (audio.state === "suspended") audio.resume(); },
    boot(mode) {
      resetInput();
      words.clear();
      x.boot(MODES[mode] ?? mode, seed ?? (Date.now() | 1));
    },
    resetInput, choose: (i) => x.choose(i), begin: () => x.begin(),
    leave() { resetInput(); x.leave(); }, pause: () => x.pause(),
    shapes(on) { printed = on ? SIGNS : LETTERS; words.clear(); x.shapes(on ? 1 : 0); },
    button: (index, rgb) => x.button(index, rgb),
    /** A game's sentence for a screen reader, which cannot read the two signs. */
    spoken: (sentence) => named(sentence, printed === SIGNS ? { A: translate("Cross"), B: translate("Circle") } : LETTERS),
    tap(tx, ty) { taps.push([Math.round(tx), Math.round(ty)]); }, swing(v) { swings.push(Math.min(2, Math.max(.4, v))); },
    step(seconds, c = {}) {
      if (seconds > .25) { resetInput(); return 0; }
      due = Math.min(due + Math.max(0, seconds) * 60, 6);
      let ticks = 0;
      for (; due >= 1; due--, ticks++) {
        const at = x.pad(), f = new Float32Array(mem.buffer, at, FLOATS.length), i = new Int32Array(mem.buffer, at + FLOATS.length * 4, 6);
        FLOATS.forEach((n, k) => { f[k] = c[n] || 0; });
        if (!ticks && c.gasPeak > f[1]) f[1] = c.gasPeak;
        f[12] = swings.shift() || 0;
        i[0] = c.keys | (ticks ? 0 : c.pulse);
        const tap = taps.shift();
        i[3] = tap ? 1 : 0;
        if (tap) { i[4] = tap[0]; i[5] = tap[1]; }
        x.tick();
        for (let s; (s = x.next_sound()) >= 0;) play(s);
        for (let b; (b = x.next_buzz()) > 0;) {
          if (onBuzz) onBuzz(b);
          else globalThis.navigator?.vibrate?.([0, 8, 16, 30][b]);
        }
        onTick?.();
      }
      return ticks;
    },
    get score() { return x.score(); },
    /** How full BOOST is, 0 to 1. The line on its key shows it. */
    get charge() { return x.charge(); },
    get width() { return x.width(); }, get height() { return x.height(); }, get phase() { return x.phase(); }, get choice() { return x.choice(); }, get count() { return x.count(); }, get sticks() { return !!x.wants_sticks(); },
    game: (i = x.choice()) => ({ id: text(x.game_id(i)), name: text(x.game_name(i)), how: text(x.game_how(i)), best: x.best(i) }), setBest: (i, v) => x.set_best(i, v),
    keys: () => [0, 1, 2].map((i) => ({ slot: i, code: x.key_code(i), label: text(x.key_label(i)), look: text(x.key_look(i)), needs: x.key_needs(i) })).filter((k) => k.code),
    /** The picture, enlarged without blur into the rectangle, and the words over it. */
    draw(ctx, dx, dy, dw, dh) {
      if (!frame) { frame = document.createElement("canvas"); pen = frame.getContext("2d"); }
      const w = x.width(), h = x.height(); if (frame.width !== w || frame.height !== h || !picture) { frame.width = w; frame.height = h; picture = pen.createImageData(w, h); }
      picture.data.set(new Uint8ClampedArray(mem.buffer, x.rgba(), w * h * 4)); pen.putImageData(picture, 0, 0);
      const z = dw / w; ctx.save(); ctx.imageSmoothingEnabled = false; ctx.drawImage(frame, dx, dy, dw, dh); ctx.textBaseline = "top";
      for (let i = 0, n = x.words(); i < n; i++) {
        const at = x.word_at(i), v = new DataView(mem.buffer, at), id = v.getInt16(0, true), size = v.getUint8(8), align = v.getUint8(9), number = v.getInt32(12, true), room = v.getInt16(6, true) * z;
        if (!words.has(id)) words.set(id, named(text(x.word(id))).toUpperCase());
        const s = words.get(id).replace("{0}", number); let px = size * z; ctx.font = `${size > 8 ? "bold " : ""}${px}px ${font}, monospace`;
        const wide = ctx.measureText(s).width; if (wide > room) { px *= room / wide; ctx.font = `${size > 8 ? "bold " : ""}${px}px ${font}, monospace`; }
        ctx.fillStyle = PALETTE[v.getUint8(10)] || "#000"; ctx.textAlign = ["left", "center", "right"][align]; ctx.fillText(s, dx + v.getInt16(2, true) * z, dy + v.getInt16(4, true) * z + (size * z - px) / 2 - px * .02);
      }
      ctx.restore();
    },
  };
  return p;
}
