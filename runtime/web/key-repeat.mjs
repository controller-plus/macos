// What a key does while the button or stick that presses it stays held.
// A keyboard repeats a held key; a key pressed for a phone used to go down once and stay, so
// anything that moves one step per key press (many browser games, menus, lists, text) took one
// step and stopped. The key stays down in every mode, so a game that reads held keys (walking in
// a shooter) keeps moving whichever is chosen.
export const REPEAT_MODES = Object.freeze(["faster", "steady", "none"]);
export const REPEAT_NAMES = Object.freeze({ faster: "Repeats, speeding up", steady: "Repeats steadily", none: "No repeat" });
// Speeding up: the first repeat waits long enough that a quick press is exactly one step, then
// each wait is shorter, down to a keyboard's fastest. A stick pushed only a little settles on a
// slow pace, so single steps stay easy; pushed all the way it reaches the fastest.
const FIRST = 260, SHRINK = 0.72, FASTEST = 30, GENTLEST = 120;
// Steadily: a keyboard's own pattern, one wait and then one pace.
const STEADY_FIRST = 300, STEADY = 50;
/**
 * Milliseconds from a key's last press to its next repeat, after `count` repeats so far.
 * `level` is how far a stick is pushed, 0 at the edge of the zone that presses the key to 1 at
 * the rim; a button is 1. Infinity: the key does not repeat.
 */
export function repeatGap(mode, count, level = 1) {
  if (mode === "steady") return count ? STEADY : STEADY_FIRST;
  if (mode !== "faster") return Infinity;
  const pace = GENTLEST + (FASTEST - GENTLEST) * Math.max(0, Math.min(1, level));
  return Math.max(pace, FIRST * SHRINK ** count);
}
/** Of two ways a key is held at once (two controls press the same key), the one that repeats more. */
export function quickerRepeat(a, b) {
  const rank = r => REPEAT_MODES.length - REPEAT_MODES.indexOf(r.mode);
  return !a ? b : !b ? a : rank(b) > rank(a) || (rank(b) === rank(a) && b.level > a.level) ? b : a;
}
