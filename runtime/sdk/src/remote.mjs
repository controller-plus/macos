// Remote algorithm 1. The numbers and coordinate conventions are normative in docs/remote.md.
import { clamp } from "./controls.mjs";
import { validateRemoteEvent } from "./protocol.mjs";
export {createRemoteHand, updateRemoteHand, centerRemoteHand} from './remote-hand.mjs';

export {remoteCentre} from './remote-center.mjs';
export {AIM_TARGETS, AIM_CORNERS, remoteAim, aimAxis, aimBarrel, aimMap, aimPoint, aimCentre, steadyAim} from './remote-aim.mjs';
import {remoteCentre, createCentreState, easeRemoteCentre} from './remote-center.mjs';

const RAD = Math.PI / 180;
const unit = q => { const n = Math.hypot(...q); return q.map(v => v / n); };
const conjugate = ([x, y, z, w]) => [-x, -y, -z, w];
export function multiplyQuaternion([x, y, z, w], [a, b, c, d]) {
  return [w*a+x*d+y*c-z*b, w*b-x*c+y*d+z*a, w*c+x*b-y*a+z*d, w*d-x*a-y*b-z*c];
}
export function rotateVector(q, v) { return multiplyQuaternion(multiplyQuaternion(q, [...v, 0]), conjugate(q)).slice(0, 3); }
const zRotation = a => [0, 0, Math.sin(a / 2), Math.cos(a / 2)];
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const valid = (v, n, limit) => Array.isArray(v) && v.length === n && v.every(x => Number.isFinite(x) && Math.abs(x) <= limit);
const headingPitch = q => {
  const f = rotateVector(q, [0, 1, 0]), horizontal = Math.hypot(f[0], f[1]);
  const g = rotateVector(q, [0, 0, -1]);
  const v = horizontal >= Math.hypot(g[0], g[1]) ? f : g;
  return [Math.atan2(v[0], v[1]), Math.atan2(f[2], horizontal)];
};

/** W3C intrinsic Z-X'-Y'' angles, in degrees. No screen/landscape rotation is applied. */
export function browserOrientation({ alpha, beta, gamma }) {
  if (![alpha, beta, gamma].every(Number.isFinite)) return null;
  return unit(multiplyQuaternion(multiplyQuaternion(zRotation(alpha * RAD), [Math.sin(beta * RAD / 2), 0, 0, Math.cos(beta * RAD / 2)]), [0, Math.sin(gamma * RAD / 2), 0, Math.cos(gamma * RAD / 2)]));
}
/** DeviceMotion: beta/x, gamma/y, alpha/z in rad/s; gravity-free acceleration in g. */
export function browserMotion(event, orientation) {
  const r = event.rotationRate;
  if (!r || ![r.beta, r.gamma, r.alpha].every(Number.isFinite)) return null;
  const a = event.acceleration, g = event.accelerationIncludingGravity;
  let accel;
  if (a && [a.x, a.y, a.z].every(Number.isFinite)) accel = [a.x, a.y, a.z].map(x => x / 9.80665);
  else if (orientation && g && [g.x, g.y, g.z].every(Number.isFinite)) {
    const gravity = rotateVector(conjugate(orientation), [0, 0, 1]);
    accel = [g.x, g.y, g.z].map((x, i) => x / 9.80665 - gravity[i]);
  } else return null;
  return { gyro: [r.beta, r.gamma, r.alpha].map(x => clamp(x * RAD, -100, 100)), accel: accel.map(x => clamp(x, -100, 100)) };
}

export class RemoteMotion {
  constructor({ hand = "right" } = {}) {
    this.setHand(hand); this.autoCentre = false; this.reset();
  }
  setHand(hand) { if (!["left", "right"].includes(hand)) throw new TypeError("Hand must be left or right"); this.hand = hand; this.cancel(); }
  reset() { this.newHeading = false; this.centreState = createCentreState(); this.raw = null; this.anchor = null; this.heading = 0; this.pointer = [0, 0]; this.lastT = null; this.blockUntil = -Infinity; this.calmSince = null; this.armed = true; this.cancel(); }
  cancel() { this.swing = null; this.flick = null; }
  /** The sensors start again, and their heading with a new, arbitrary zero: the next sample is straight ahead. Gravity holds the tilt, so its centre stays. */
  restart() { this.cancel(); this.armed = false; this.calmSince = null; this.raw = null; this.newHeading = !!this.anchor; }
  /** Center preserves world Z up. Only yaw is removed from the quaternion; pointer pitch gets a baseline. */
  center(t = this.lastT ?? 0) {
    if (!Number.isFinite(t) || t < 0 || t > Number.MAX_SAFE_INTEGER) throw new RangeError("Center time must be nonnegative safe milliseconds");
    this.anchor = this.raw ? headingPitch(this.raw) : null; this.centreState = createCentreState();
    this.pointer = [0, 0]; this.cancel(); this.armed = false; this.calmSince = null; this.blockUntil = t + 300;
    return { event: "remote-center", payload: { t } };
  }
  sample({ t, orientation, gyro, accel }) {
    if (!Number.isFinite(t) || t < 0 || t > Number.MAX_SAFE_INTEGER || !valid(orientation, 4, 1) || Math.abs(Math.hypot(...orientation) - 1) > .01 || !valid(gyro, 3, 100) || !valid(accel, 3, 100)) throw new TypeError("Invalid Remote motion sample");
    if (this.lastT !== null && t <= this.lastT) return null;
    const dt = this.lastT === null ? 0 : t - this.lastT, gap = dt > 250;
    this.raw = unit(orientation);
    const angles = headingPitch(this.raw); this.heading = angles[0];
    if (!this.anchor) this.anchor = [...angles];
    else if (this.newHeading) { this.anchor[0] = angles[0]; this.centreState = createCentreState(); }
    this.newHeading = false;
    let q = unit(multiplyQuaternion(zRotation(this.anchor[0]), this.raw));
    const correction = easeRemoteCentre(this.centreState, {orientation:q,gyro,accel}, t, this.autoCentre);
    if(correction) {this.anchor[0] = wrap(this.anchor[0] + correction * RAD); q = unit(multiplyQuaternion(zRotation(this.anchor[0]), this.raw));}
    const centre = {...remoteCentre({orientation:q,gyro,accel}, this.centreState), easing:!!correction};
    const target = [clamp(wrap(angles[0] - this.anchor[0]) / (25 * RAD)), clamp(-(angles[1] - this.anchor[1]) / (18 * RAD))];
    const k = this.lastT === null || gap ? 1 : 1 - Math.exp(-dt / 25);
    this.pointer = this.pointer.map((v, i) => v + k * (target[i] - v));
    this.lastT = t;
    if (gap) { this.cancel(); this.armed = false; this.calmSince = null; }
    const events = [], speed = Math.hypot(...gyro), aw = rotateVector(q, accel), gw = rotateVector(q, gyro), f = rotateVector(q, [0, 1, 0]);
    const velocity = [gw[1]*f[2]-gw[2]*f[1], gw[2]*f[0]-gw[0]*f[2], gw[0]*f[1]-gw[1]*f[0]];
    const flickValues = [Math.max(0, aw[1]), Math.max(0, aw[2]), Math.max(0, -aw[2])];
    const strength = Math.max(...flickValues), flickDir = ["forward", "up", "down"][flickValues.indexOf(strength)];
    const swingDir = Math.abs(velocity[0]) >= Math.abs(velocity[2])
      ? ((velocity[0] < 0) === (this.hand === "right") ? "forehand" : "backhand")
      : velocity[2] < 0 ? "overhead" : "underhand";
    const finish = event => { events.push(event); this.cancel(); this.armed = false; this.calmSince = null; this.blockUntil = t + 300; };
    if (!this.armed) {
      if (speed < 2 && strength < .35) this.calmSince ??= t; else this.calmSince = null;
      if (t >= this.blockUntil && this.calmSince !== null && t - this.calmSince >= 100) this.armed = true;
    }
    if (this.armed) {
      if (!this.swing && speed >= 3 && Math.hypot(velocity[0], velocity[2]) >= 2) {
        this.swing = { start: t, peak: speed, t, dir: swingDir, low: null }; this.flick = null;
      }
      if (this.swing) {
        const s = this.swing;
        if (speed > s.peak) Object.assign(s, { peak: speed, t, dir: swingDir });
        if (speed < 2) s.low ??= t; else s.low = null;
        if (t - s.start > 500) { this.cancel(); this.armed = false; this.calmSince = null; this.blockUntil = t + 300; }
        else if (s.low !== null && t - s.low >= 40) {
          if (s.low - s.start >= 40 && s.peak >= 4.5) finish({ event: "swing", payload: { power: clamp((s.peak - 3) / 9, 0, 1), speed: s.peak, dir: s.dir, hand: this.hand, t: s.t } });
          else this.cancel();
        }
      } else {
        if (!this.flick && speed < 3 && strength >= .8) this.flick = { start: t, peak: strength, t, dir: flickDir, low: null };
        if (this.flick) {
          const s = this.flick;
          if (strength > s.peak) Object.assign(s, { peak: strength, t, dir: flickDir });
          if (strength < .35) s.low ??= t; else s.low = null;
          if (t - s.start > 180 || speed >= 3) this.flick = null;
          else if (s.low !== null && t - s.low >= 20) {
            if (s.low - s.start >= 20 && s.peak >= 1.2) finish({ event: "flick", payload: { power: clamp((s.peak - .8) / 2.2, 0, 1), dir: s.dir, t: s.t } });
            else this.flick = null;
          }
        }
      }
    }
    return { centre, pointer: [...this.pointer], motion: { orientation: q, gyro: [...gyro], accel: [...accel] }, events };
  }
}

export function remotePointer(input) { return [2, 3].map(i => clamp(Number.isFinite(input?.axes?.[i]) ? input.axes[i] : 0)); }
/** Centered yaw (right), pitch (up), roll (about device +Y), in radians; null without a valid pose. */
export function remoteAngles(input) {
  const pose = input?.motion?.orientation;
  if (!valid(pose, 4, 1) || Math.abs(Math.hypot(...pose) - 1) > .01) return null;
  const q = unit(pose), forward = rotateVector(q, [0, 1, 0]);
  const right = rotateVector(q, [1, 0, 0]), normal = rotateVector(q, [0, 0, 1]);
  const horizontal = Math.hypot(forward[0], forward[1]);
  // At the pitch poles yaw and roll are coupled. Pick roll = 0 deterministically.
  return { yaw: horizontal < 1e-7 ? Math.atan2(-right[1], right[0]) : Math.atan2(forward[0], forward[1]),
    pitch: Math.atan2(forward[2], horizontal), roll: horizontal < 1e-7 ? 0 : Math.atan2(-right[2], normal[2]) };
}
/** Read a validated swing from the host's ordinary event callback, or null for other events. */
export function remoteSwing(frame) { return frame?.event === "swing" ? validateRemoteEvent("swing", frame.payload) : null; }

/** One instance per seat. Drain gestures once per game tick. See docs/remote.md for fallback use. */
export function createRemotePlayer({ hand = "right" } = {}) {
  if (!["left", "right"].includes(hand)) throw new TypeError("Hand must be left or right");
  let previousA = false, raw = [0, 0], bias = [0, 0], aim = [0, 0], queue = [];
  return {
    get pointer() { return aim.map((v, i) => clamp(v - bias[i])); },
    update(input, { motion = !!input?.motion?.orientation, t = performance.now() } = {}) {
      if (!Number.isFinite(t) || t < 0 || t > Number.MAX_SAFE_INTEGER) throw new RangeError("Input time must be nonnegative safe milliseconds");
      raw = remotePointer(input); aim = input?.axes?.slice(0, 2)?.some(v => Math.abs(v) > .05) && !motion ? input.axes.slice(0, 2).map(v => clamp(v)) : raw;
      const a = (input?.buttons?.[0] ?? 0) >= .5;
      if (a && !previousA && !motion) {
        queue.push({ power: .5, speed: 7.5, dir: "forehand", hand, t: Math.max(0, t), fallback: true, aim: this.pointer });
        if (queue.length > 32) queue.shift();
      }
      previousA = a; return this.pointer;
    },
    event(frame) {
      if (frame?.event === "remote-center") { validateRemoteEvent(frame.event, frame.payload); bias = [0, 0]; aim = [0, 0]; }
      const swing = remoteSwing(frame);
      if (swing) { queue.push({ ...swing, fallback: false, aim: this.pointer }); if (queue.length > 32) queue.shift(); }
    },
    recenter() { bias = [...aim]; return [0, 0]; },
    readSwings() { const result = queue; queue = []; return result; },
    reset() { previousA = false; raw = bias = aim = [0, 0]; queue = []; },
  };
}
