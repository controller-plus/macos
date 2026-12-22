// Which of a stick's four keys are down, as [up, down, left, right].
// Once the stick is pushed a third of the way out, the circle is cut into eight equal slices:
// four press one key, and the four between them press two keys at once (up and right, and so
// on). A diagonal push therefore moves diagonally however far the stick is pushed; with one
// threshold per axis it did so only near the edge.
export const STICK_KEYS_START = 0.35;
export function stickKeys(x, y, held) {
  // Keep the original entry threshold. A small return margin prevents key
  // repeats from restarting as a thumb rests near a sector boundary.
  if (!(Math.hypot(x,y) > (held?.angle != null ? .30 : STICK_KEYS_START))) {
    if (held) held.angle = null;
    return [false,false,false,false];
  }
  let angle = Math.atan2(-y,x);
  const slice = Math.PI/8;
  if (held) {
    const delta = angle - held.angle;
    if (held.angle != null && Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta))) <= 26*Math.PI/180) angle=held.angle;
    held.angle = Math.round(angle / (2*slice)) * 2*slice;
  }
  return [angle > slice && angle < 7 * slice, angle < -slice && angle > -7 * slice, Math.abs(angle) > 5 * slice, Math.abs(angle) < 3 * slice];
}
