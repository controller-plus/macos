// Aiming a Remote at the screen, like a light gun. The player holds the phone like a gun: most
// often on its long edge with the screen to the side and a thumb on the trigger key, but also
// flat like a TV remote, or upright with the screen towards them. Shots at marked spots of the
// screen (its middle and its four corners, or two opposite corners for a quicker line-up) say
// which line of the phone is the barrel and line the pointing up with that screen at that
// distance; after them the aim is where the phone points. Plain data in and out: a game keeps the map and the filter state in its own
// saved state. The numbers are documented in docs/remote.md (Aim at the screen).
const DEG = Math.PI / 180;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const rotate = ([x, y, z, w], [a, b, c]) => [
  (1 - 2 * (y * y + z * z)) * a + 2 * (x * y - w * z) * b + 2 * (x * z + w * y) * c,
  2 * (x * y + w * z) * a + (1 - 2 * (x * x + z * z)) * b + 2 * (y * z - w * x) * c,
  2 * (x * z - w * y) * a + 2 * (y * z + w * x) * b + (1 - 2 * (x * x + y * y)) * c];
const angles = v => !!v && Number.isFinite(v.yaw) && Number.isFinite(v.pitch);

/** Where a game draws the four corner targets of a line-up, clockwise from the top left:
 *  fractions of the screen, x right and y down. With the shot at the middle first, five shots.
 *  Four corners measure each half of the screen on its own (seen from one side of the room, the
 *  near half of a screen looks larger than the far half) and each half twice, so one shaky shot
 *  counts for less. This is the line-up to use unless a quick start matters more. */
export const AIM_CORNERS = Object.freeze([Object.freeze([.1, .14]), Object.freeze([.9, .14]), Object.freeze([.9, .86]), Object.freeze([.1, .86])]);
/** The quicker line-up of two corner targets: the top left one and the bottom right one, which
 *  mirror each other about the middle of the screen. With the shot at the middle first, three. */
export const AIM_TARGETS = Object.freeze([AIM_CORNERS[0], AIM_CORNERS[2]]);

// The six lines of a phone that can lead, in its own axes: x to the right of the screen, y to
// its top, z out of the glass.
const LINES = Object.freeze({ top: [0, 1, 0], bottom: [0, -1, 0], back: [0, 0, -1], front: [0, 0, 1], right: [1, 0, 0], left: [-1, 0, 0] });
// An input (its motion.orientation) or the orientation itself.
const pose = input => {
  const q = Array.isArray(input) ? input : input?.motion?.orientation;
  if (!Array.isArray(q) || q.length !== 4 || !q.every(Number.isFinite)) return null;
  const n = Math.hypot(...q);
  return Math.abs(n - 1) > .01 ? null : q.map(v => v / n);
};
/**
 * A first guess, from one pose, at the line of the phone the player points with: 'top' while
 * its top edge is within 60° of level, however the phone is rolled about it (on its side like a
 * gun, or flat like a TV remote), and 'back' for a phone held upright with its screen towards
 * the player. One pose cannot tell which end of the phone leads, or a phone on its long edge
 * from one held up like a camera: a game that lines up with shots reads the line from them
 * with aimBarrel. Null without a valid pose.
 */
export function aimAxis(input) {
  const q = pose(input);
  if (!q) return null;
  return Math.abs(rotate(q, LINES.top)[2]) <= Math.sin(60 * DEG) ? 'top' : 'back';
}
/**
 * The line of the phone the player points with, read from the three shots of a line-up: the
 * poses held for the shot at the middle of the screen, at the top left target and at the bottom
 * right one. However the phone is held (on its long edge like a gun with either end forward,
 * flat like a TV remote, upright with the screen to the player, sideways like a camera), the
 * barrel is the line that stayed near level and tipped down from the top left target to the
 * bottom right one. A line across the barrel does not tip when the player aims lower: it only
 * turns with the wrist. The long axis of the phone wins a near tie. Returns 'top', 'bottom',
 * 'back', 'front', 'right' or 'left'; the guess of aimAxis when the phone did not tip between
 * the two corner shots; null without three valid poses.
 */
export function aimBarrel(centre, first, second) {
  const poses = [centre, first, second].map(pose);
  if (poses.some(q => !q)) return null;
  let best = null;
  for (const [name, line] of Object.entries(LINES)) {
    const at = poses.map(q => rotate(q, line)), pitch = at.map(v => Math.asin(Math.max(-1, Math.min(1, v[2]))));
    // A line that points up or down has no heading to aim with.
    if (pitch.some(angle => Math.abs(angle) > 60 * DEG)) continue;
    // Every line of the phone turns right with it. A phone that clearly turned left between the
    // two corner shots took them the wrong way round: the barrel then tipped up, not down.
    const turn = wrap(Math.atan2(at[2][0], at[2][1]) - Math.atan2(at[1][0], at[1][1])), order = turn < -2 * DEG ? -1 : 1;
    const tipped = (pitch[1] - pitch[2]) * order, rank = tipped * (name === 'top' || name === 'bottom' ? 1.25 : 1);
    if (!best || rank > best.rank) best = { name, tipped, rank };
  }
  if (best && best.tipped >= 2 * DEG) return best.name;
  // The phone did not tip between the corner shots. One pose says which line; of its two ends,
  // the one that tipped the right way at all, however little.
  const guess = aimAxis(centre);
  if (guess !== 'top') return guess;
  const tip = q => rotate(q, LINES.top)[2];
  return tip(poses[1]) >= tip(poses[2]) ? 'top' : 'bottom';
}
/**
 * Where the phone points, in the Remote's centred world: yaw to the right and pitch upward, in
 * radians. `axis` is the line of the phone that points, as aimBarrel names it ('top', 'bottom',
 * 'back', 'front', 'right', 'left'), or a direction in the phone's own axes. Rolling the phone
 * about that line changes nothing. `input` is an input or its orientation. Null without a valid
 * pose, and when the line points straight up or down (no heading there).
 */
export function remoteAim(input, axis = 'back') {
  const q = pose(input);
  if (!q) return null;
  const line = Array.isArray(axis) ? axis : LINES[axis] || LINES.back;
  const b = rotate(q, line), flat = Math.hypot(b[0], b[1]);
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
 * targets (`first` at targets[0], top left; `second` at targets[1], bottom right). The screen is
 * taken as flat and upright with the player in front of its middle; it may be any size, at any
 * height and at any distance.
 *
 * `centre` is the pointing held for a shot at the middle of the screen: it says where straight
 * ahead is, and the map is then set so that the three shots together sit on their three spots
 * as well as they can. Without it straight ahead is halfway between the two shots.
 *
 * `least` is the smallest size the screen is taken to be: `{width, height}` in radians, as seen
 * from the player. With it the map is never refused for shots that are too close together (a
 * small or distant screen, a player who moved their hand instead of turning the phone, a second
 * shot on the wrong side of the first): the screen is taken as that size around the shots, and
 * the map says so in `short` (`{x, y}`, true where that happened). A hand cannot hold a phone
 * steady enough for a screen that looks smaller than about 16° by 9°.
 *
 * `aspect` is the shape of the screen the targets are fractions of, width over height (16 / 9
 * for a 16:9 picture). With it, a side that the shots measured at less than 0.6 of what the
 * other side and that shape say is taken from the other side instead, and marked in `short`:
 * a player who turned the phone but hardly tipped it still gets a screen of the right shape.
 *
 * Without `least` the two shots must be those two corners: the second 4° to 120° to the right
 * of the first and 2.5° to 100° below it, else null. Null too when a shot points more than 80°
 * to a side of straight ahead.
 */
export function aimMap(first, second, options = {}) {
  // The list form: aimMap([...shots], options), two shots (AIM_TARGETS) or four (AIM_CORNERS).
  if (Array.isArray(first)) {
    const opts = second || {};
    if (first.length === 4) return cornersMap(first, opts);
    if (first.length === 2) return aimMap(first[0], first[1], { ...opts, targets: opts.targets || AIM_TARGETS });
    return null;
  }
  const { targets = AIM_TARGETS, centre = null, least = null, aspect = 0 } = options;
  if (!angles(first) || !angles(second) || (centre && !angles(centre))) return null;
  const [[u1, v1], [u2, v2]] = targets;
  const right = wrap(second.yaw - first.yaw), down = first.pitch - second.pitch;
  if (!least && !(right >= 4 * DEG && right <= 120 * DEG && down >= 2.5 * DEG && down <= 100 * DEG)) return null;
  // Straight ahead is the heading of the screen's middle column: where the middle shot pointed,
  // or halfway between the two shots for targets that mirror each other.
  const yaw = centre ? centre.yaw : wrap(first.yaw + right * (.5 - u1) / (u2 - u1));
  const a = onWall(yaw, first), b = onWall(yaw, second), c = centre ? onWall(yaw, centre) : null;
  if (!a || !b || (centre && !c)) return null;
  let wide = b[0] - a[0], tall = a[1] - b[1];
  const short = { x: false, y: false };
  if (aspect > 0) {
    // The whole screen as each side measured it, one unit away.
    const fullWide = wide / (u2 - u1), fullTall = tall / (v2 - v1);
    if (fullWide > 0 && !(fullTall >= .6 * fullWide / aspect)) { tall = fullWide / aspect * (v2 - v1); short.y = true; }
    else if (fullTall > 0 && !(fullWide >= .6 * fullTall * aspect)) { wide = fullTall * aspect * (u2 - u1); short.x = true; }
  }
  if (least) {
    // The part of the screen between the two targets, for a screen of the least size.
    const leastWide = (u2 - u1) * 2 * Math.tan(least.width / 2), leastTall = (v2 - v1) * 2 * Math.tan(least.height / 2);
    if (!(wide >= leastWide)) { wide = leastWide; short.x = true; }
    if (!(tall >= leastTall)) { tall = leastTall; short.y = true; }
  } else if (!(wide > 1e-6) || !(tall > 1e-6)) return null;
  const x = (u2 - u1) / wide, y = (v2 - v1) / tall;
  // The spot of the wall that is the middle of the screen: what each shot says it is, averaged.
  const middles = [[a, u1, v1], [b, u2, v2], ...(c ? [[c, .5, .5]] : [])].map(([p, u, v]) => [p[0] + (.5 - u) / x, p[1] + (v - .5) / y]);
  const mean = i => middles.reduce((n, m) => n + m[i], 0) / middles.length;
  return { yaw, x, y, right: mean(0), up: mean(1), ...(short.x || short.y ? { short } : {}) };
}

/**
 * The map from four corner shots and the one at the middle (`aimMap([...four], {centre, ...})`):
 * the shots at the corners of `targets` (AIM_CORNERS, clockwise from the top left). Each half of
 * the screen gets its own size, from the two corners on that side: `sides` is how many screen
 * widths (left, right) or heights (top, bottom) one unit of the wall a unit away is, either side
 * of the middle. The middle is where the shot at it pointed, so `centre` is needed. `least` and
 * `aspect` work as for two corners, on the whole screen; a half that the shots measured the wrong
 * way round, or not at all, is taken from the other half and marked in `short`. `x` and `y` are
 * the halves' mean, for a game that reads one size. Null without five valid shots or when one
 * points more than 80° to a side of straight ahead.
 */
function cornersMap(shots, { targets = AIM_CORNERS, centre = null, least = null, aspect = 0 } = {}) {
  if (shots.length !== 4 || !shots.every(angles) || !angles(centre) || targets.length !== 4) return null;
  const yaw = centre.yaw, c = onWall(yaw, centre), at = shots.map(s => onWall(yaw, s));
  if (!c || at.some(p => !p)) return null;
  // One half: the wall the corners on that side measured from the middle, against the screen
  // between them and the middle. `sign` turns a step towards that side into a positive one.
  const half = (pick, axis, sign) => {
    let wall = 0, screen = 0;
    targets.forEach((t, i) => { if (pick(t)) { wall += sign * (at[i][axis] - c[axis]); screen += Math.abs(t[axis] - .5); } });
    return wall > 1e-6 ? screen / wall : NaN;
  };
  const sides = { left: half(t => t[0] < .5, 0, -1), right: half(t => t[0] > .5, 0, 1), top: half(t => t[1] < .5, 1, 1), bottom: half(t => t[1] > .5, 1, -1) };
  const short = { x: false, y: false };
  for (const [a, b, axis] of [['left', 'right', 'x'], ['top', 'bottom', 'y']]) {
    const okA = sides[a] > 0, okB = sides[b] > 0;
    if (okA && !okB) { sides[b] = sides[a]; short[axis] = true; }
    else if (okB && !okA) { sides[a] = sides[b]; short[axis] = true; }
    else if (!okA && !okB) { if (!least) return null; sides[a] = sides[b] = NaN; short[axis] = true; }
  }
  // The whole screen, one unit away, as the halves measured it.
  const wideOf = () => .5 / sides.left + .5 / sides.right, tallOf = () => .5 / sides.top + .5 / sides.bottom;
  const resize = (a, b, size, now) => { const k = now / size; sides[a] *= k; sides[b] *= k; };
  if (least) {
    const leastWide = 2 * Math.tan(least.width / 2), leastTall = 2 * Math.tan(least.height / 2);
    if (!(sides.left > 0)) { sides.left = sides.right = 1 / leastWide; }
    if (!(sides.top > 0)) { sides.top = sides.bottom = 1 / leastTall; }
  }
  if (aspect > 0) {
    const wide = wideOf(), tall = tallOf();
    if (!(tall >= .6 * wide / aspect)) { resize('top', 'bottom', wide / aspect, tall); short.y = true; }
    else if (!(wide >= .6 * tall * aspect)) { resize('left', 'right', tall * aspect, wide); short.x = true; }
  }
  if (least) {
    const leastWide = 2 * Math.tan(least.width / 2), leastTall = 2 * Math.tan(least.height / 2);
    if (!(wideOf() >= leastWide)) { resize('left', 'right', leastWide, wideOf()); short.x = true; }
    if (!(tallOf() >= leastTall)) { resize('top', 'bottom', leastTall, tallOf()); short.y = true; }
  }
  return { yaw, x: (sides.left + sides.right) / 2, y: (sides.top + sides.bottom) / 2, right: c[0], up: c[1], sides, ...(short.x || short.y ? { short } : {}) };
}

/** The point on the screen the phone points at: fractions, x right and y down. Outside 0…1 is
 *  off the screen. Null when the phone points away from the screen (more than 80° to a side). */
export function aimPoint(map, pointing) {
  if (!map || !angles(pointing)) return null;
  const at = onWall(map.yaw, pointing);
  if (!at) return null;
  const dx = at[0] - map.right, dy = at[1] - map.up, s = map.sides;
  return [.5 + (s ? (dx < 0 ? s.left : s.right) : map.x) * dx, .5 - (s ? (dy > 0 ? s.top : s.bottom) : map.y) * dy];
}

/** The same map with `pointing` as the middle of the screen: after CENTER, or to follow the
 *  slow creep of a gyro's heading. The size of the screen is kept. */
export function aimCentre(map, pointing) {
  if (!map || !angles(pointing)) return map;
  const turn = Math.atan(map.right);
  return { ...map, yaw: wrap(pointing.yaw - turn), up: Math.tan(pointing.pitch) / Math.cos(turn) };
}

/**
 * Steadies a hand without making the aim lag: light smoothing while the phone is almost still,
 * none to speak of while it turns (a one-euro filter on each angle). Call once per pose with the
 * time since the last one in seconds; pass the previous result back as `previous`. A first pose,
 * or a gap of more than a quarter of a second, starts again from the pose itself.
 * `calm` is the cut-off in hertz at rest (5: about 30 milliseconds behind a still hand), `quick`
 * adds hertz per radian a second of turning, and `sense` is the cut-off of the turning speed
 * itself. A phone's fused orientation carries almost no noise of its own; what is left to
 * steady is the hand.
 */
export function steadyAim(previous, pointing, dt, { calm = 5, quick = 60, sense = 8 } = {}) {
  if (!angles(pointing)) return previous || null;
  const fresh = { yaw: pointing.yaw, pitch: pointing.pitch, rawYaw: pointing.yaw, rawPitch: pointing.pitch, yawRate: 0, pitchRate: 0 };
  if (!angles(previous) || !(dt > 0) || dt > .25) return fresh;
  const blend = hz => 1 - Math.exp(-2 * Math.PI * hz * dt);
  const one = (value, raw, rate, now, turn) => {
    const speed = rate + ((turn ? wrap(now - raw) : now - raw) / dt - rate) * blend(sense);
    const step = turn ? wrap(now - value) : now - value;
    return [value + step * blend(calm + quick * Math.abs(speed)), speed];
  };
  const [yaw, yawRate] = one(previous.yaw, previous.rawYaw ?? previous.yaw, previous.yawRate || 0, pointing.yaw, true);
  const [pitch, pitchRate] = one(previous.pitch, previous.rawPitch ?? previous.pitch, previous.pitchRate || 0, pointing.pitch, false);
  return { yaw: wrap(yaw), pitch, rawYaw: pointing.yaw, rawPitch: pointing.pitch, yawRate, pitchRate };
}
