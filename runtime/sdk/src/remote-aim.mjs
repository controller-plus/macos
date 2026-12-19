// Aiming a Remote at the screen, like a light gun. The player holds the phone upright with its
// screen towards them, so the back of the phone is the barrel. Two shots at two marked corners
// of the screen line the pointing up with that screen at that distance; after them the aim is
// where the phone points. Plain data in and out: a game keeps the map and the filter state in
// its own saved state. The numbers are documented in docs/remote.md (Aim at the screen).
const DEG = Math.PI / 180;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const rotate = ([x, y, z, w], [a, b, c]) => [
  (1 - 2 * (y * y + z * z)) * a + 2 * (x * y - w * z) * b + 2 * (x * z + w * y) * c,
  2 * (x * y + w * z) * a + (1 - 2 * (x * x + z * z)) * b + 2 * (y * z - w * x) * c,
  2 * (x * z - w * y) * a + 2 * (y * z + w * x) * b + (1 - 2 * (x * x + y * y)) * c];
const angles = v => !!v && Number.isFinite(v.yaw) && Number.isFinite(v.pitch);

/** Where a game draws the two calibration targets: fractions of the screen, x right and y down.
 *  The first is the top left one. They mirror each other about the middle of the screen. */
export const AIM_TARGETS = Object.freeze([Object.freeze([.1, .14]), Object.freeze([.9, .86])]);

/**
 * Where the back of the phone points, in the Remote's centred world: yaw to the right and pitch
 * upward, in radians. Rolling the phone about that line changes nothing. Null without a valid
 * pose, and when the back points straight up or down (no heading there).
 */
export function remoteAim(input) {
  const q = input?.motion?.orientation;
  if (!Array.isArray(q) || q.length !== 4 || !q.every(Number.isFinite)) return null;
  const n = Math.hypot(...q);
  if (Math.abs(n - 1) > .01) return null;
  const b = rotate(q.map(v => v / n), [0, 0, -1]), flat = Math.hypot(b[0], b[1]);
  return flat < 1e-6 ? null : { yaw: Math.atan2(b[0], b[1]), pitch: Math.atan2(b[2], flat) };
}

// Where a pointing meets the wall the player faces, one unit away: how far right and how far up
// of the spot straight ahead (`yaw` is the heading of straight ahead). Null when the phone points
// more than 80° to either side: it no longer meets that wall in front.
function onWall(yaw, pointing) {
  const turn = wrap(pointing.yaw - yaw);
  return Math.abs(turn) > 80 * DEG ? null : [Math.tan(turn), Math.tan(pointing.pitch) / Math.cos(turn)];
}

/**
 * The map from pointing angles to the screen, from the angles held for a shot at each of two
 * targets (`first` at targets[0], top left; `second` at targets[1], bottom right). Null when the
 * two shots cannot be those two corners: the second must be 4° to 120° to the right of the first
 * and 2.5° to 100° below it. The screen is taken as flat and upright with the player in front of
 * its middle; it may be any size, at any height and at any distance. A player standing a little
 * to one side loses a few hundredths of the screen's size at its far corners.
 */
export function aimMap(first, second, { targets = AIM_TARGETS } = {}) {
  if (!angles(first) || !angles(second)) return null;
  const [[u1, v1], [u2, v2]] = targets;
  const right = wrap(second.yaw - first.yaw), down = first.pitch - second.pitch;
  if (!(right >= 4 * DEG && right <= 120 * DEG && down >= 2.5 * DEG && down <= 100 * DEG)) return null;
  // Straight ahead is the heading of the screen's middle column: halfway between the two shots
  // for targets that mirror each other.
  const yaw = wrap(first.yaw + right * (.5 - u1) / (u2 - u1));
  const a = onWall(yaw, first), b = onWall(yaw, second);
  if (!a || !b || !(b[0] - a[0] > 1e-6) || !(a[1] - b[1] > 1e-6)) return null;
  const x = (u2 - u1) / (b[0] - a[0]), y = (v2 - v1) / (a[1] - b[1]);
  return { yaw, x, y, right: a[0] + (.5 - u1) / x, up: a[1] - (.5 - v1) / y };
}

/** The point on the screen the phone points at: fractions, x right and y down. Outside 0…1 is
 *  off the screen. Null when the phone points away from the screen (more than 80° to a side). */
export function aimPoint(map, pointing) {
  if (!map || !angles(pointing)) return null;
  const at = onWall(map.yaw, pointing);
  return at && [.5 + map.x * (at[0] - map.right), .5 - map.y * (at[1] - map.up)];
}

/** The same map with `pointing` as the middle of the screen: after CENTER, or to follow the
 *  slow creep of a gyro's heading. The size of the screen is kept. */
export function aimCentre(map, pointing) {
  if (!map || !angles(pointing)) return map;
  const turn = Math.atan(map.right);
  return { ...map, yaw: wrap(pointing.yaw - turn), up: Math.tan(pointing.pitch) / Math.cos(turn) };
}

/**
 * Steadies a hand without making the aim lag: strong smoothing while the phone is almost still,
 * hardly any while it turns (a one-euro filter on each angle). Call once per pose with the time
 * since the last one in seconds; pass the previous result back as `previous`. A first pose, or a
 * gap of more than a quarter of a second, starts again from the pose itself.
 * `calm` is the cut-off in hertz at rest; `quick` adds hertz per radian a second of turning.
 */
export function steadyAim(previous, pointing, dt, { calm = 1.2, quick = 10 } = {}) {
  if (!angles(pointing)) return previous || null;
  const fresh = { yaw: pointing.yaw, pitch: pointing.pitch, rawYaw: pointing.yaw, rawPitch: pointing.pitch, yawRate: 0, pitchRate: 0 };
  if (!angles(previous) || !(dt > 0) || dt > .25) return fresh;
  const blend = hz => 1 - Math.exp(-2 * Math.PI * hz * dt);
  const one = (value, raw, rate, now, turn) => {
    const speed = rate + ((turn ? wrap(now - raw) : now - raw) / dt - rate) * blend(1);
    const step = turn ? wrap(now - value) : now - value;
    return [value + step * blend(calm + quick * Math.abs(speed)), speed];
  };
  const [yaw, yawRate] = one(previous.yaw, previous.rawYaw ?? previous.yaw, previous.yawRate || 0, pointing.yaw, true);
  const [pitch, pitchRate] = one(previous.pitch, previous.rawPitch ?? previous.pitch, previous.pitchRate || 0, pointing.pitch, false);
  return { yaw: wrap(yaw), pitch, rawYaw: pointing.yaw, rawPitch: pointing.pitch, yawRate, pitchRate };
}
