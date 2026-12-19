// Which of a stick's four keys are down, as [up, down, left, right].
// Once the stick is pushed a third of the way out, the circle is cut into eight equal slices:
// four press one key, and the four between them press two keys at once (up and right, and so
// on). A diagonal push therefore moves diagonally however far the stick is pushed; with one
// threshold per axis it did so only near the edge.
export const STICK_KEYS_START = 0.35;
export function stickKeys(x, y) {
  if (!(Math.hypot(x, y) > STICK_KEYS_START)) return [false, false, false, false];
  const angle = Math.atan2(-y, x), slice = Math.PI / 8; // up is negative y
  return [angle > slice && angle < 7 * slice, angle < -slice && angle > -7 * slice, Math.abs(angle) > 5 * slice, Math.abs(angle) < 3 * slice];
}
