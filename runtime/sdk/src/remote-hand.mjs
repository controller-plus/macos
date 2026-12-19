// Host-side position estimate. All distances are metres; all times are milliseconds.
import {rotateVector} from './remote.mjs';

const G = 9.80665;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const add = (a, b) => a.map((v, i) => v + b[i]);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const mul = (a, k) => a.map(v => v * k);
const dot = (a, b) => a.reduce((v, n, i) => v + n * b[i], 0);
const unit = a => mul(a, 1 / Math.max(1e-12, Math.hypot(...a)));
const dense = (a, length, valid) => {
  if (!Array.isArray(a) || a.length !== length) return false;
  for (let i = 0; i < length; i++) if (!Object.hasOwn(a, i) || !valid(a[i])) return false;
  return true;
};
const vector = a => dense(a, 3, v => Number.isFinite(v) && Math.abs(v) <= 100);
const direction = (yaw, pitch) => [Math.sin(yaw) * Math.cos(pitch), Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch)];

/** One JSON value per player. The chest centre is the origin; +Y faces the screen. */
export function createRemoteHand({hand = 'right', scale = 1} = {}) {
  if (!['left', 'right'].includes(hand)) throw new TypeError('Hand must be left or right');
  if (!Number.isFinite(scale) || scale < .5 || scale > 2) throw new RangeError('Hand scale must be between 0.5 and 2');
  const state = {hand, scale, time: null, quietSince: null, still: false,
    acceleration: null, residualAcceleration: null, history: null,
    driftVelocity: [0, 0, 0], deviation: [0, 0, 0], velocity: [0, 0, 0],
    orientation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2]};
  return {...state, ...position(state, state.orientation, state.deviation)};
}

function arm(state, q) {
  const side = state.hand === 'right' ? 1 : -1, k = state.scale;
  const top = rotateVector(q, [0, 1, 0]);
  // A forward preference removes the yaw singularity of an upright handle.
  // Rotation spreads over shoulder, elbow and wrist; roll stays at the wrist.
  const yaw = clamp(Math.atan2(top[0], .35 + Math.max(-.2, top[1])), -1.5, 1.5);
  const pitch = Math.asin(clamp(top[2], -1, 1));
  const shoulder = [side * .19 * k, .03 * k, 0];
  const upperPitch = -.18 - .50 * Math.abs(pitch) + .1 * pitch;
  const forePitch = Math.max(upperPitch + .06, pitch * .70);
  const elbow = add(shoulder, mul(direction(yaw * .5 + side * .12, upperPitch), .30 * k));
  const wrist = add(elbow, mul(direction(yaw * .95, forePitch), .27 * k));
  return {shoulder, elbow, wrist, top, phone: add(wrist, mul(top, .08 * k))};
}

function constrainWrist(point, shoulder, top, k) {
  let wrist = [...point];
  // The chest is behind the arm. Never let measured drift pull the wrist through it.
  const minimumY = (.11 + .08 * Math.max(0, -top[1])) * k;
  wrist[1] = Math.max(minimumY, wrist[1]);
  let reach = sub(wrist, shoulder), length = Math.hypot(...reach);
  // Keep a small bend at extension and prevent folding the forearm into the shoulder.
  if (length < .16 * k) {reach = mul(reach, .16 * k / length); wrist = add(shoulder, reach); length = .16 * k;}
  if (length > .568 * k) {reach = mul(reach, .568 * k / length); wrist = add(shoulder, reach);}
  if (wrist[1] < minimumY) {
    reach[1] = minimumY - shoulder[1];
    const radial = Math.hypot(reach[0], reach[2]), maximum = Math.sqrt((.568 * k) ** 2 - reach[1] ** 2);
    reach[0] *= Math.min(1, maximum / radial); reach[2] *= Math.min(1, maximum / radial);
    wrist = add(shoulder, reach);
  }
  return wrist;
}

function position(state, q, deviation) {
  const model = arm(state, q), k = state.scale, offset = mul(model.top, .08 * k);
  const baseline = add(constrainWrist(model.wrist, model.shoulder, model.top, k), offset);
  const solve = fraction => {
    const wrist = constrainWrist(sub(add(baseline, mul(deviation, fraction)), offset), model.shoulder, model.top, k);
    const reach = sub(wrist, model.shoulder), length = Math.hypot(...reach);
    const axis = unit(reach), along = (.30 ** 2 * k * k - .27 ** 2 * k * k + length ** 2) / (2 * length);
    const bend = Math.sqrt(Math.max(0, (.30 * k) ** 2 - along ** 2));
    let pole = sub(sub(model.elbow, model.shoulder), mul(axis, dot(sub(model.elbow, model.shoulder), axis)));
    if (Math.hypot(...pole) < 1e-8) {
      const down = [state.hand === 'right' ? .25 : -.25, 0, -1];
      pole = sub(down, mul(axis, dot(down, axis)));
      if (Math.hypot(...pole) < 1e-8) pole = sub([0, 1, 0], mul(axis, axis[1]));
    }
    const elbow = add(add(model.shoulder, mul(axis, along)), mul(unit(pole), bend));
    const phone = add(wrist, offset);
    return {shoulder: model.shoulder, elbow, wrist, phone, arm: baseline, deviation: sub(phone, baseline)};
  };
  const clear = (a, b) => {
    // Exact segment clearance against the chest's front and sides, not point probes.
    const dx = b[0] - a[0];
    if (Math.abs(dx) < 1e-12) return Math.abs(a[0]) >= .16 * k || Math.min(a[1], b[1]) >= .07 * k - 1e-10;
    const crossings = [(-.16 * k - a[0]) / dx, (.16 * k - a[0]) / dx].sort((x, y) => x - y);
    const lo = Math.max(0, crossings[0]), hi = Math.min(1, crossings[1]);
    return lo > hi || Math.min(a[1] + (b[1] - a[1]) * lo, a[1] + (b[1] - a[1]) * hi) >= .07 * k - 1e-10;
  };
  const safe = pose => Math.hypot(...pose.deviation) <= .35 + 1e-10 && clear(pose.shoulder, pose.elbow) && clear(pose.elbow, pose.wrist) && clear(pose.wrist, pose.phone);
  let result = solve(1);
  if (!safe(result)) {
    // Retain as much of a measured stroke as the arm can reach around the chest.
    let lo = 0, hi = 1; result = solve(0);
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2, candidate = solve(mid);
      if (safe(candidate)) {lo = mid; result = candidate;} else hi = mid;
    }
  }
  return result;
}

/** CENTER starts a new inertial window; the Remote itself has already centred heading. */
export function centerRemoteHand(state) {
  return {...state, time: null, quietSince: null, still: false, acceleration: null,
    residualAcceleration: null, history: null,
    driftVelocity: [0, 0, 0], velocity: [0, 0, 0], ...position(state, state.orientation, [0, 0, 0])};
}

/** Pure update from the host's ordinary {input,time} event. Does not mutate either argument. */
export function updateRemoteHand(state, {input, time}) {
  if (!Number.isFinite(time) || time < 0 || time > Number.MAX_SAFE_INTEGER) throw new RangeError('Hand time must be nonnegative safe milliseconds');
  const motion = input?.motion, raw = motion?.orientation;
  if (!dense(raw, 4, Number.isFinite) || Math.abs(Math.hypot(...raw) - 1) > .02) return centerRemoteHand(state);
  const q = mul(raw, 1 / Math.hypot(...raw));
  const dt = state.time === null ? 0 : (time - state.time) / 1000;
  const measured = vector(motion.accel) && vector(motion.gyro);
  const restart = dt <= 0 || dt > .25 || !measured || !state.acceleration;
  const acceleration = measured ? mul(rotateVector(q, motion.accel), G) : null;
  const model = position(state, q, [0, 0, 0]);
  const previousDt = !restart && state.history ? (state.time - state.history.time) / 1000 : 0;
  const secondDifference = (current, previous, older) => mul(sub(mul(sub(current, previous), 1 / dt), mul(sub(previous, older), 1 / previousDt)), 2 / (dt + previousDt));
  let residualAcceleration = null;
  if (previousDt > 0) {
    const modelAcceleration = secondDifference(model.arm, state.arm, state.history.arm);
    // A second divided difference is centred at the middle sample on a regular
    // clock. For irregular intervals its effective time shifts by (dt-prevDt)/3.
    // Compare measured and model acceleration at that same time, then integrate
    // the delayed residual, never the acceleration already moving the arm.
    const shift = (dt - previousDt) / 3;
    const measuredAt = shift >= 0 ? add(state.acceleration, mul(sub(acceleration, state.acceleration), shift / dt))
      : add(state.acceleration, mul(sub(state.acceleration, state.history.acceleration), shift / previousDt));
    residualAcceleration = sub(measuredAt, modelAcceleration);
  }
  const quiet = measured && Math.hypot(...motion.gyro) < .18 && Math.hypot(...motion.accel) < .065;
  const quietSince = quiet ? (restart ? time : state.quietSince ?? time) : null;
  const still = quietSince !== null && time - quietSince >= 80;
  let deviation = restart ? [0, 0, 0] : [...state.deviation];
  let driftVelocity = restart ? [0, 0, 0] : [...state.driftVelocity];
  if (!restart) {
    if (still) {
      deviation = mul(deviation, Math.exp(-dt / .14)); driftVelocity = [0, 0, 0];
    } else {
      // A bounded complementary filter: the arm supplies the absolute low frequencies,
      // acceleration the short relative stroke. Small substeps make 30–120 Hz agree.
      const steps = Math.ceil(dt * 480), h = dt / steps;
      for (let i = 0; i < steps; i++) {
        const previous = state.residualAcceleration || residualAcceleration || [0, 0, 0];
        const a = previous.map((v, j) => v + ((residualAcceleration?.[j] ?? 0) - v) * (i + .5) / steps);
        const force = a.map((v, j) => v - 1.2 * driftVelocity[j] - 2.25 * deviation[j]);
        deviation = add(deviation, add(mul(driftVelocity, h), mul(force, h * h / 2)));
        driftVelocity = add(driftVelocity, mul(force, h));
        const distance = Math.hypot(...deviation);
        if (distance > .35) {
          deviation = mul(deviation, .35 / distance);
          const outward = dot(driftVelocity, unit(deviation));
          if (outward > 0) driftVelocity = sub(driftVelocity, mul(unit(deviation), outward));
        }
      }
    }
  }
  const pose = position(state, q, deviation);
  const key = still ? 'arm' : 'phone';
  // Three positions give velocity at the current sample, rather than a secant
  // half a sample behind a fast stroke. Use the actual constrained phone path.
  let velocity = restart ? [0, 0, 0] : mul(sub(pose[key], state[key]), 1 / dt);
  if (previousDt > 0) velocity = add(velocity, mul(secondDifference(pose[key], state[key], state.history[key]), dt / 2));
  const history = restart ? null : {time: state.time, arm: state.arm, phone: state.phone, acceleration: state.acceleration};
  return {...state, ...pose, orientation: q, time, acceleration, residualAcceleration, history, quietSince, still, driftVelocity, velocity};
}
