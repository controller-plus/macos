// Shine that follows the phone (Kaan, 21 Dec 2026: "work with accelerometer/gyro - shine differently
// when moved"). Polished metal mirrors the room as the phone turns: leaning it back or forward slides
// the light up or down, rolling it turns the light the other way, as a reflected horizon stays level.
// Glossy and see-through plastics keep their slow sheen and let it follow a move, then drift again.
// The apps use the same numbers (iOS LookTilt.swift, Android LookTilt.kt), so a look shines alike.

/** The light at the usual hold: the designed still look, as the store pictures show it. */
export const REST_LIGHT = Object.freeze({ x: 0, y: 0, mx: 0, my: 0 });
/** Degrees of roll and of lean for the full move, the usual lean (degrees back from upright), the
 *  light's lag and the slow follower's (seconds), and the smallest change worth a redraw. */
export const TILT = Object.freeze({ roll: 25, lean: 25, rest: 40, settle: .12, drift: 1.5, step: .01 });
const clamp = v => Math.max(-1, Math.min(1, v));

/** The light a pose asks for. `g` is gravity, pointing down, in the screen's axes: x to the right
 *  of the picture, y up it, z out of the glass toward the player. Both values run -1 to 1. */
export function tiltTarget([gx, gy, gz]) {
  const n = Math.hypot(gx, gy, gz);
  if (!(n > 0)) return { x: 0, y: 0 };
  const roll = Math.asin(clamp(gx / n)) * 180 / Math.PI, lean = Math.atan2(-gz / n, -gy / n) * 180 / Math.PI;
  return { x: clamp(roll / TILT.roll), y: clamp((lean - TILT.rest) / TILT.lean) };
}

/** Smooths the light so it glides, never jitters. The metal's light (x, y) starts at the still look
 *  and follows the pose with a short lag; the sheen's move (mx, my) is the pose minus a slow
 *  follower, so it is zero once the phone is still. */
export function createLightFilter() {
  let light = null, fast = null, slow = null;
  return {
    step(target, dt) {
      if (!light) { light = { x: 0, y: 0 }; fast = { ...target }; slow = { ...target }; }
      const a = 1 - Math.exp(-Math.max(0, dt) / TILT.settle), b = 1 - Math.exp(-Math.max(0, dt) / TILT.drift);
      for (const k of ["x", "y"]) {
        light[k] += (target[k] - light[k]) * a; fast[k] += (target[k] - fast[k]) * a; slow[k] += (fast[k] - slow[k]) * b;
      }
      return { x: light.x, y: light.y, mx: clamp(fast.x - slow.x), my: clamp(fast.y - slow.y) };
    },
    reset() { light = fast = slow = null; },
  };
}

/** True when the light moved enough to be worth a redraw. */
export const lightMoved = (a, b) => ["x", "y", "mx", "my"].some(k => Math.abs((a?.[k] || 0) - (b?.[k] || 0)) >= TILT.step);

/** Looks whose light follows the phone: polished metal, gold keys, and the glossy and see-through sheens. */
export const reactsToTilt = theme => !!theme && (theme.texture === "metal" || !!theme.keyMetal || ["sheen", "crystal", "afterglow", "indigo"].includes(theme.fx));

/** Gravity in the picture's axes from deviceorientation (beta, gamma in degrees), with the screen
 *  turned `angle` degrees (screen.orientation.angle) and the page turned `turn` degrees more. */
export function screenGravity(beta, gamma, angle = 0, turn = 0) {
  const b = beta * Math.PI / 180, c = gamma * Math.PI / 180;
  const g = [Math.cos(b) * Math.sin(c), -Math.sin(b), -Math.cos(b) * Math.cos(c)];
  const a = ((angle || 0) + (turn || 0)) * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
  return [g[0] * cos - g[1] * sin, g[0] * sin + g[1] * cos, g[2]];
}

/** The browser's tilt for a look. It listens to deviceorientation, which needs no prompt where motion
 *  is free and is silent where it was not granted: a look never asks for motion. `active()` says
 *  when a reacting look is on screen; `onLight` gets each change worth drawing, at most once a frame,
 *  and the still look once the light is no longer followed. */
export function createLookTilt({ active = () => false, turn = () => 0, onLight = () => {}, target = globalThis } = {}) {
  const reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
  const filter = createLightFilter();
  let pose = null, light = REST_LIGHT, frame = 0, last = 0, following = false;
  const on = () => following && !!pose && !reduced?.matches && !globalThis.document?.hidden && active();
  function tick(time) {
    frame = 0;
    if (!on()) return stop();
    const dt = last ? Math.min(.1, (time - last) / 1000) : 1 / 60; last = time;
    const next = filter.step(pose, dt);
    if (lightMoved(next, light)) { light = next; onLight(light); }
    // Keep gliding until the light has caught up with the pose and the sheen's move has settled.
    const settled = Math.abs(next.x - pose.x) < TILT.step / 2 && Math.abs(next.y - pose.y) < TILT.step / 2 && Math.abs(next.mx) < TILT.step / 2 && Math.abs(next.my) < TILT.step / 2;
    if (!settled) frame = requestAnimationFrame(tick); else last = 0;
  }
  function stop() {
    cancelAnimationFrame(frame); frame = 0; last = 0; filter.reset();
    if (light !== REST_LIGHT) { light = REST_LIGHT; onLight(light); }
  }
  const orientation = e => {
    if (!Number.isFinite(e.beta) || !Number.isFinite(e.gamma)) return;
    following = true;
    pose = tiltTarget(screenGravity(e.beta, e.gamma, globalThis.screen?.orientation?.angle ?? globalThis.orientation ?? 0, turn()));
    if (!on()) return stop();
    if (!frame) frame = requestAnimationFrame(tick);
  };
  target.addEventListener?.("deviceorientation", orientation);
  return {
    /** Call when the look, the screen or the page's visibility changed. */
    refresh() { if (!on()) stop(); else if (!frame) frame = requestAnimationFrame(tick); },
    get light() { return light; },
    destroy() { target.removeEventListener?.("deviceorientation", orientation); cancelAnimationFrame(frame); frame = 0; },
  };
}

/** How far a glossy sweep follows a move, as a share of the body's width (at most 0.6 either way). */
export const sheenShift = light => Math.max(-.6, Math.min(.6, (light?.mx || 0) * .6 + (light?.my || 0) * .3));
