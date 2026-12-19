// Independent implementation of the parametric method described by Apple's
// IOHIDFamily IOHIDAccelerationAlgorithm / IOHIDPointerScrollFilter sources:
// https://github.com/apple-oss-distributions/IOHIDFamily/tree/main/IOHIDEventSystemPlugIns
// No Apple source code is included. Registry coefficients are 16.16 numbers;
// each nonlinear gain is raised WITH its speed term, not used as a coefficient.

const fields = ['HIDAccelIndex', 'HIDAccelGainLinear', 'HIDAccelGainParabolic', 'HIDAccelGainCubic',
  'HIDAccelGainQuartic', 'HIDAccelTangentSpeedLinear', 'HIDAccelTangentSpeedParabolicRoot'];
// Public trackpad curve data, also used on Macs without a connected trackpad.
// Columns: index, linear, parabolic, cubic, quartic, linear tangent, root tangent.
export const DEFAULT_CURVES = Object.freeze([
  [0, 65536, 0, 0, 0, 484966, 1376256],
  [8192, 64881, 32768, 5243, 0, 478413, 1310720],
  [32768, 64225, 43254, 6554, 0, 471859, 1245184],
  [45056, 62915, 54395, 7864, 0, 465306, 1179648],
  [57344, 61604, 65536, 9830, 0, 458752, 1114112],
  [65536, 60293, 75366, 11796, 0, 458752, 1048576],
  [98304, 58327, 85197, 13763, 0, 458752, 983040],
  [131072, 56361, 95027, 15729, 0, 458752, 917504],
  [163840, 54395, 108790, 18350, 0, 458752, 851968],
  [196608, 65536, 123208, 23593, 0, 458752, 786432],
].map(row => Object.freeze(Object.fromEntries(fields.map((key, i) => [key, row[i]])))));

export function selectCurve(rows, setting) {
  let curves = Array.isArray(rows) ? rows.filter(row => row && fields.every(key =>
    row[key] == null || Number.isFinite(row[key]) && row[key] >= 0 && row[key] <= 0x7fffffff)
    && Number.isFinite(row.HIDAccelIndex) && row.HIDAccelGainLinear > 0) : [];
  if (!curves.length) curves = DEFAULT_CURVES;
  curves = [...curves].sort((a, b) => a.HIDAccelIndex - b.HIDAccelIndex);
  const index = (Number.isFinite(setting) ? setting : 0.6875) * 65536;
  const upper = curves.find(row => row.HIDAccelIndex >= index) || curves.at(-1);
  const lower = [...curves].reverse().find(row => row.HIDAccelIndex <= index) || curves[0];
  const weight = upper.HIDAccelIndex === lower.HIDAccelIndex ? 0
    : (index - lower.HIDAccelIndex) / (upper.HIDAccelIndex - lower.HIDAccelIndex);
  return Object.fromEntries(fields.map(key => [key, ((lower[key] || 0) * (1 - weight) + (upper[key] || 0) * weight) / 65536]));
}

function curveFunction(curve) {
  const gains = fields.slice(1, 5).map(key => curve[key]);
  const polynomial = x => gains.reduce((y, gain, i) => y + (gain * x) ** (i + 1), 0);
  const derivative = x => gains.reduce((y, gain, i) => y + (i + 1) * gain ** (i + 1) * x ** i, 0);
  const linear = curve.HIDAccelTangentSpeedLinear, root = curve.HIDAccelTangentSpeedParabolicRoot;
  const tangent = x => polynomial(linear) + derivative(linear) * (x - linear);
  const join = root ? (linear ? tangent(root) : polynomial(root)) : 0;
  const slope = root ? derivative(linear || root) : 0;
  return x => {
    if (root && x > root) return Math.sqrt(Math.max(0, join * join + 2 * join * slope * (x - root)));
    return linear && x > linear ? tangent(x) : polynomial(x);
  };
}

function pointerFunction(settings = {}) {
  const curve = curveFunction(selectCurve(settings.curves, settings.trackingSpeed));
  const reportRate = Number.isFinite(settings.reportRate) && settings.reportRate > 0 ? settings.reportRate : 120;
  const resolution = Number.isFinite(settings.resolution) && settings.resolution > 0 ? settings.resolution : 400;
  return mm => {
    const inches = Math.max(0, mm) / 25.4;
    if (settings.trackingSpeed < 0) return inches * resolution; // macOS's acceleration-disabled preference.
    // IOHID's pointer curve uses a 67 Hz normalization, while report cadence
    // comes from the trackpad (normally 120 Hz). Screen scale is 96/67.
    const deviceVelocity = inches * resolution / reportRate;
    return curve(deviceVelocity / (resolution / 67)) * (96 / 67) * reportRate;
  };
}

// Steady physical speed -> Quartz display-coordinate pixels per second. Retina
// backing pixels must not be multiplied in: CGEvent locations use display points.
export function pointerSpeed(mmPerSecond, settings) {
  return pointerFunction(settings)(mmPerSecond);
}

const FRAME_MS = 1000 / 60;
class MotionWindow {
  samples = [];
  last = null;
  speed = 0;
  add(x, y, at) {
    if (![x, y, at].every(Number.isFinite)) throw new TypeError('Movement and time must be finite');
    let dt = this.last == null ? FRAME_MS : Math.max(0, at - this.last);
    if (dt > 120) { this.clear(); dt = FRAME_MS; }
    this.last = at;
    this.samples.push({ x, y, dt });
    if (this.samples.length > 8) this.samples.shift();
    const total = this.samples.reduce((s, p) => ({ length: s.length + Math.hypot(p.x, p.y), time: s.time + p.dt }), { length: 0, time: 0 });
    const measured = total.length * 1000 / Math.max(FRAME_MS, total.time);
    // Eight intervals plus a short low-pass filter absorb Wi-Fi bunching. A
    // zero interval contributes distance to the window, never an infinite speed.
    this.speed = this.samples.length === 1 ? measured : this.speed + 0.25 * (measured - this.speed);
    return this.speed;
  }
  clear() { this.samples = []; this.last = null; this.speed = 0; }
}

class Fractions {
  x = 0; y = 0;
  take(x, y) {
    this.x += x; this.y += y;
    // Correct arithmetic noise at integral boundaries, symmetrically.
    const whole = n => Math.trunc(n + Math.sign(n) * 1e-10);
    const result = { x: whole(this.x), y: whole(this.y) };
    this.x -= result.x; this.y -= result.y;
    return result;
  }
}

export class PointerFeel {
  window = new MotionWindow();
  fractions = new Fractions();
  constructor(settings) { this.configure(settings); }
  configure(settings) { this.outputSpeed = pointerFunction(settings); }
  resetMotion() { this.window.clear(); }
  move(dx, dy, at) {
    // Existing iOS, Android and web clients send screen points * 1.7. Their
    // viewport scale already cancels design-space coordinates. About 160 pt/in.
    const x = dx / (1.7 * 160), y = dy / (1.7 * 160);
    const speed = this.window.add(x, y, at);
    const pixelsPerInch = speed > 0 ? this.outputSpeed(speed * 25.4) / speed : 0;
    return this.fractions.take(x * pixelsPerInch, y * pixelsPerInch);
  }
}

const scrollFrame = (delta, scrollPhase = 0, momentumPhase = 0) => ({
  type: 'system', action: 'scroll', trackpad: true, ...delta, scrollPhase, momentumPhase,
});
const ZERO = { x: 0, y: 0 };
export class ScrollFeel {
  fractions = new Fractions();
  window = new MotionWindow();
  active = false;
  momentum = null;
  contact = null; // null: legacy client, movement silence is our only lift signal.
  fingers = 0;
  samples = [];
  constructor(settings = {}) { this.natural = settings.naturalScroll !== false; }
  move(dx, dy, at) {
    if (![dx, dy, at].every(Number.isFinite)) throw new TypeError('Movement and time must be finite');
    const frames = [];
    if (this.momentum) frames.push(...this.cancel());
    // Legacy scrolling was divided by three after the same 1.7 multiplier.
    // Restore finger points; Quartz's scroll sign is natural (content follows
    // the finger). Posted events do not apply the global direction for us.
    const sign = this.natural ? 1 : -1, x = dx * 3 / 1.7 * sign, y = dy * 3 / 1.7 * sign;
    if (!x && !y) return frames;
    if (!this.active) { this.samples = []; this.window.clear(); }
    const previous = this.samples.at(-1);
    if (previous && previous.x * x + previous.y * y < 0) { this.samples = []; this.window.clear(); }
    this.window.add(x, y, at);
    this.samples.push({ x, y, at });
    this.samples = this.samples.filter(p => at - p.at <= 100).slice(-8);
    const delta = this.fractions.take(x, y);
    if (delta.x || delta.y || !this.active) frames.push(scrollFrame(delta, this.active ? 2 : 1));
    this.active = true; this.last = at;
    return frames;
  }
  finish(at) {
    if (!this.active) return [];
    this.active = false;
    const frames = [scrollFrame(ZERO, 4)];
    const sum = this.samples.reduce((s, p) => ({ x: s.x + p.x, y: s.y + p.y, distance: s.distance + Math.hypot(p.x, p.y) }), { x: 0, y: 0, distance: 0 });
    const length = Math.hypot(sum.x, sum.y), last = this.samples.at(-1);
    // No inertia for a tap, tiny adjustment, direction reversal, stale lift or
    // a finger that slowed to a stop before leaving the surface.
    if (this.samples.length >= 3 && sum.distance >= 8 && this.window.speed >= 140
        && at - this.last <= 100 && length >= sum.distance * 0.65
        && Math.hypot(last.x, last.y) * 1000 / FRAME_MS >= 70) {
      this.momentum = { x: sum.x / length * this.window.speed, y: sum.y / length * this.window.speed, at, began: at };
      frames.push(scrollFrame(ZERO, 0, 1));
    }
    return frames;
  }
  touch(fingers, at, cancelled = false) {
    // Phones report 2 -> 1 -> 0 even when fingers lift almost together. Keep the
    // recent scroll history through intermediate lifts; only the last lift may flick.
    const lifting = fingers > 0 && fingers <= this.fingers && this.contact === true && this.active;
    const frames = cancelled ? this.cancel() : !fingers ? this.finish(at) : lifting ? [] : this.cancel();
    this.fingers = fingers;
    this.contact = fingers > 0;
    return frames;
  }
  tick(at) {
    const frames = this.active && this.contact == null && at - this.last >= 80 ? this.finish(at) : [];
    const m = this.momentum;
    if (!m || at <= m.at) return frames;
    if (at - m.at > 100) return [...frames, ...this.cancel()]; // Do not replay inertia after a suspended/stalled core.
    const dt = (at - m.at) / 1000;
    // Integrate exponential drag rather than multiplying by a per-frame
    // factor: the same gesture travels equally far at different timer rates.
    const decay = Math.exp(-dt / 0.325);
    const delta = this.fractions.take(m.x * 0.325 * (1 - decay), m.y * 0.325 * (1 - decay));
    m.x *= decay; m.y *= decay; m.at = at;
    if (delta.x || delta.y) frames.push(scrollFrame(delta, 0, 2));
    if (Math.hypot(m.x, m.y) < 3 || at - m.began >= 2500) {
      this.momentum = null; frames.push(scrollFrame(ZERO, 0, 3));
    }
    return frames;
  }
  cancel() {
    const frames = this.momentum ? [scrollFrame(ZERO, 0, 3)] : this.active ? [scrollFrame(ZERO, 8)] : [];
    this.active = false; this.momentum = null; this.samples = []; this.window.clear();
    return frames;
  }
}
