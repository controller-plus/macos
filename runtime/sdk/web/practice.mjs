// Only this host knows about rounds. The four controllers keep their usual touch,
// sensor and key handlers, and have no connection to a session while practising.
import { BUTTONS, clamp, STANDARD_LABELS } from "../src/controls.mjs";
import { rotateVector } from "../src/remote.mjs";
import { createPocket, KEYS } from "./pocket.mjs";
import { pairingLabel } from "./pairing-language.mjs";

export const SHELF = 0, PLAY = 1, RESULT = 2, PAUSED = 3;
const MINUTES_2 = 2 * 60 * 60; // steps

// validate() alone can succeed under a policy that forbids compilation. Compile only
// the empty module header until the player actually asks for the games.
export function supportsPractice(enabled = true) {
  if (!enabled) return false;
  try {
    new WebAssembly.Module(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0));
    return true;
  } catch { return false; }
}

// Use the same position-to-key map for a press and its picture. With Nintendo
// lettering A and X are on the right and top. The Remote always sends A then B.
const letters = { A: 0, B: 1, X: 2, Y: 3, cross: 0, circle: 1, square: 2, triangle: 3 };
const keyIndex = (mode, labels, i) => mode === "gamepad" && i < 4 ? letters[labels[BUTTONS[i]]] : i;
const bits = [KEYS.a, KEYS.b, KEYS.x, KEYS.y, KEYS.l, KEYS.r, 0, 0, KEYS.select, KEYS.start,
  0, 0, KEYS.up, KEYS.down, KEYS.left, KEYS.right];

export function practiceControls(mode, { axes, buttons }, labels = STANDARD_LABELS) {
  let keys = 0;
  for (let i = 0; i < bits.length; i++) {
    if (buttons[i] > .5) keys |= bits[keyIndex(mode, labels, i)];
  }
  if (mode === "wheel") return { keys, steer: axes[0], gas: buttons[7], brake: buttons[6] };
  if (mode === "flight") return { keys, roll: axes[0], pitch: axes[1], throttle: -axes[3] };
  if (mode === "remote") return { keys };
  return { keys, lx: axes[0], ly: axes[1], rx: axes[2], ry: axes[3] };
}

// The Remote reports its pose in device axes. Rotate gravity into the screen's axes,
// with the positive y direction towards the player, before measuring the two slopes.
export function tableSlopes([x, y, z, w], angle = 0) {
  const [gx, gy] = rotateVector([-x, -y, -z, w], [0, 0, -1]);
  const a = angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return [gx * c - gy * s, -gx * s - gy * c].map(v => Math.asin(clamp(v)) * 180 / Math.PI);
}

export function createPractice({ load = createPocket, read, write, track, labels, caps = () => [], feedback, changed, translate = pairingLabel }) {
  let core, mode = null, generation = 0, pending = false, round, choice, phase, played = 0, blocked = false;
  let controls = {}, pulse = 0, gas = 0, zero, slopes, drag;
  const bestKey = id => "controller-practice-best:" + id;
  const finish = () => {
    if (!round) return;
    const { game, ticks } = round;
    track("practice_end", { mode, game, seconds: Math.round(ticks / 60), score: core.score });
    round = null;
  };
  function reset() {
    controls = {};
    pulse = gas = 0;
    drag = null;
    core?.resetInput();
  }
  function tick() {
    if (core.choice !== choice) {
      choice = core.choice;
      zero = null;
      changed();
    }
    if (core.phase !== phase) {
      phase = core.phase;
      if (phase === PLAY && !round) {
        zero = slopes;
        round = { game: core.game().id, ticks: 0 };
        track("practice_play", { mode, game: round.game });
      } else if (phase === RESULT) {
        const { id, best } = core.game();
        if (best > (Number(read(bestKey(id))) || 0)) write(bestKey(id), String(best));
        finish();
      }
    }
    if (phase === PLAY && round) round.ticks++;
    if (++played % MINUTES_2 === 0) track("practice_minutes", { minutes: 2, mode });
  }
  function setCaps() {
    if (!mode) return;
    const names = labels();
    core.shapes(names["face.south"] === "cross");
    caps(mode).forEach((color, i) => core.button(keyIndex(mode, names, i), parseInt(color.slice(1, 7), 16)));
  }
  function boot(next) {
    finish();
    reset();
    mode = next;
    core.boot(mode);
    for (let i = 0; i < core.count; i++) core.setBest(i, Math.max(0, Number(read(bestKey(core.game(i).id))) || 0));
    setCaps();
    slopes = zero = null;
    choice = core.choice;
    phase = SHELF;
    track("practice_start", { mode });
    // The first step samples the resting controls. A fast first press must still have an edge.
    core.step(1 / 60);
  }
  const practice = {
    get active() { return mode !== null; }, get pending() { return pending; },
    get mode() { return mode; }, get core() { return mode ? core : null; },
    get bigKeys() {
      return core.keys().map(key => ({ ...key, label: translate(key.label), button: BUTTONS[bits.indexOf(key.code)] }));
    },
    async open(next) {
      const ticket = ++generation;
      pending = true;
      try {
        const loaded = core ?? await load({ translate, onTick: tick,
          onSound(id, render) {
            const f = feedback();
            if (!f?.active || !f.preferences.sound || !f.audio) return;
            // Losing the audio device must not stop the game clock.
            try { f.playBuffer(render(id, f.audio), .35); } catch {}
          },
          onBuzz(strength) {
            const f = feedback();
            if (!f?.active || !f.preferences.vibration) return;
            try { f.vibration([{ atMs: 0, durationMs: [0, 8, 16, 30][strength], intensity: 1 }]); } catch {}
          } });
        // A link can arrive while the WebAssembly module is still in flight.
        if (ticket !== generation) return false;
        core = loaded;
        blocked = false;
        boot(next);
        return true;
      } catch (error) {
        if (ticket !== generation) return false;
        throw error;
      } finally {
        if (ticket === generation) pending = false;
      }
    },
    boot, setCaps,
    setPaused(value) {
      if (!mode || value === blocked) return;
      blocked = value;
      reset();
      if (!blocked) setCaps();
    },
    update(input, angle = 0) {
      if (!mode || blocked) return;
      controls = practiceControls(mode, input, labels());
      // A tap can press and release entirely between two animation frames.
      pulse |= controls.keys;
      if (mode === "wheel") gas = Math.max(gas, controls.gas);
      if (mode === "remote") {
        slopes = input.motion ? tableSlopes(input.motion.orientation, angle) : null;
        if (slopes) drag = null;
        zero ??= slopes;
      }
    },
    remoteEvent(name, payload) {
      if (mode !== "remote" || blocked) return;
      if (name === "swing") core.swing(.4 + 1.6 * payload.power);
      if (name === "remote-center") { zero = slopes; drag = null; }
    },
    drag(x, y) { drag = [clamp(x), clamp(y)]; },
    step(seconds) {
      if (!mode || blocked) return 0;
      if (mode === "remote") {
        const tilt = drag || (slopes && zero ? slopes.map((v, i) => clamp((v - zero[i]) / 25)) : [0, 0]);
        [controls.tilt_x, controls.tilt_y] = tilt;
      }
      controls.pulse = pulse;
      controls.gasPeak = gas;
      const ticks = core.step(seconds, controls);
      if (ticks || seconds > .25) pulse = gas = 0;
      return ticks;
    },
    close() {
      if (mode && core.phase !== SHELF) {
        finish();
        reset();
        core.leave();
        phase = SHELF;
        core.step(1 / 60);
        return;
      }
      practice.stop();
    },
    stop() {
      ++generation;
      pending = false;
      finish();
      reset();
      mode = null;
    },
  };
  return practice;
}
