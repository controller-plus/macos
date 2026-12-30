// The drawing of a parts layout (gamepad-parts.mjs). Every element is painted by the pad's own
// painter, one element at a time: a D-pad, a stick or a button here is the very code that draws
// the built-in layouts, so each finish, the effects under the controls and the pressed light
// hold without a second copy. Only the six's dish and the nine's plate are new, and they are
// built from the same recess the built-in dish and grooves use.
import { BUTTONS } from "../src/controls.mjs";
import { FACE_IDS, PILL_ANGLE, innerTrigger, shoulderPath } from "./gamepad-layout.mjs";
import { centreOf, controlName, RUBBER } from "./gamepad-parts.mjs";
import { readableInk } from "./look-mix.mjs";
import { paintShellDetails, paintControls, circle, roundRect, pill, recess, shade, isLight } from "./gamepad-paint.mjs";

/** A layout with nothing on it, for one element at a time. */
const BLANK = Object.freeze({ partOnly: true, kind: "compact", hasDpad: false, dpad: [0, 0], arm: 0, recess: 0, face: [0, 0], dish: 0, radius: 0, faceRadius: 0,
  faces: [null, null, null, null], twoButtons: false, leftStick: null, rightStick: null, well: 0, cap: 0 });
/** The built-in face slots (top, right, bottom, left) a diamond's or a pair's caps sit in. */
const facesOf = e => e.shape === "two" ? [null, e.caps[1].center, e.caps[0].center, null] : [3, 1, 0, 2].map(i => e.caps[i].center);
/** A structure tile may tint one side (the studio's accent on the part an option changes). */
function themeOf(t, side) {
  const tint = t.sideTint?.[side];
  return tint ? { ...t, dpad: tint, stick: tint, buttons: [tint, tint, tint, tint], labels: ["#ffffff", "#ffffff", "#ffffff", "#ffffff"], buttonRims: null, mixed: false, fx: "none", buttonFX: "none" } : t;
}
/** The finish with its D-pad's rubber on the buttons, for those without a colour of their own. The
 *  letter is light, or dark where a finish has a light D-pad (Arcade, the golds). In Neon the D-pad
 *  has a line in the accent colour round it, and so do these: its rubber is as dark as its body. */
export function rubberButtons(t) {
  const cap = shade(t.dpad, .12), ink = t.mixed ? readableInk(cap) : isLight(cap) ? "#26232c" : "#f3efe6";
  const rims = t.mixed ? t.buttonRims : (t.buttonFX ?? t.fx) === "neon" ? Array(4).fill(t.accent) : null;
  return { ...t, buttons: Array(4).fill(cap), labels: Array(4).fill(ink), buttonRims: rims };
}
/** A band along an arc with round ends: the groove one of the six's rows sits in. */
function arcBand(pivot, radius, from, to, half) {
  const p = new Path2D(), end = a => [pivot[0] + Math.cos(a) * radius, pivot[1] + Math.sin(a) * radius];
  p.arc(pivot[0], pivot[1], radius + half, from, to);
  p.arc(...end(to), half, to, to + Math.PI);
  p.arc(pivot[0], pivot[1], radius - half, to, from, true);
  p.arc(...end(from), half, from + Math.PI, from + Math.PI * 2);
  p.closePath();
  return p;
}
function paintSixDish(ctx, e, t) {
  const [x, y] = e.center;
  recess(ctx, circle(x, y, e.dish), t.dish, y - e.dish, e.dish * 2);
  for (const row of e.rows) {
    // The arc's own top and bottom, for the groove's shading.
    let top = Infinity, bottom = -Infinity;
    for (let i = 0; i <= 8; i++) { const a = row.from + (row.to - row.from) * i / 8, py = row.pivot[1] + Math.sin(a) * row.radius; top = Math.min(top, py); bottom = Math.max(bottom, py); }
    recess(ctx, arcBand(row.pivot, row.radius, row.from, row.to, row.half), shade(t.dish, -.12), top - row.half, bottom - top + row.half * 2, .8);
  }
}
function paintNinePlate(ctx, e, t) {
  const [x, y] = e.center, { half, corner } = e.plate;
  recess(ctx, roundRect(x - half, y - half, half * 2, half * 2, corner), t.dish, y - half, half * 2);
  for (const cap of e.caps) recess(ctx, circle(...cap.center, e.well), shade(t.dish, -.12), cap.center[1] - e.well, e.well * 2, .8);
}

/** Recesses, dishes, wells, the screen and the printed words: the shell's fixed details. */
export function paintPartsShell(ctx, l, t) {
  for (const e of l.pods) {
    const theme = themeOf(t, e.side);
    if (e.type === "dpad") paintShellDetails(ctx, { ...BLANK, hasDpad: true, dpad: e.center, recess: e.recess }, theme);
    else if (e.type === "stick") paintShellDetails(ctx, { ...BLANK, leftStick: e.center, well: e.well }, theme);
    else if (e.shape === "six") paintSixDish(ctx, e, theme);
    else if (e.shape === "nine") paintNinePlate(ctx, e, theme);
    else paintShellDetails(ctx, { ...BLANK, kind: "classic", face: e.center, dish: e.dish, faces: facesOf(e), twoButtons: e.shape === "two", faceRadius: e.cap }, theme);
  }
  paintShellDetails(ctx, centreOf(l), t);
}

const held = (input, id) => { const i = BUTTONS.indexOf(id); return i >= 0 ? (input.buttons?.[i] || 0) > .5 : Array.isArray(input.extra) ? input.extra.includes(id) : !!input.extra?.[id]; };
const NEUTRAL_AXES = Object.freeze([0, 0, 0, 0]);
/** D-pads, sticks, buttons, then the small keys and triggers, each with its own pressed state. */
export function paintPartsControls(ctx, l, t, input, labels, menuDown = false, options = {}) {
  for (const c of l.controls.filter(c => c.kind !== "button")) {
    const e = c.element, theme = themeOf(t, c.side);
    if (c.kind === "dpad") {
      // The first D-pad shows the D-pad buttons; one that steers the right stick shows that stick.
      const buttons = Array(16).fill(0), x = input.axes?.[2] || 0, y = input.axes?.[3] || 0;
      const down = c.sends === "dpad" ? [12, 13, 14, 15].map(i => (input.buttons?.[i] || 0) > .5) : [y < -.35, y > .35, x < -.35, x > .35];
      down.forEach((on, i) => { buttons[12 + i] = on ? 1 : 0; });
      paintControls(ctx, { ...BLANK, kind: "classic", hasDpad: true, dpad: e.center, arm: e.arm }, theme, { axes: NEUTRAL_AXES, buttons }, labels);
    } else {
      // The built-in left slot draws axes 0 and 1 and L3; the right slot axes 2 and 3 and R3.
      const right = c.sends === "stick.right";
      paintControls(ctx, { ...BLANK, kind: c.press ? "complete" : "classic", [right ? "rightStick" : "leftStick"]: e.center, well: e.well, cap: e.cap }, theme, input, labels);
    }
  }
  // Buttons from the top row down, so a cap always covers the shadow of the one above it.
  const buttons = l.controls.filter(c => c.kind === "button").sort((a, b) => a.center[1] - b.center[1] || a.center[0] - b.center[0]);
  const dark = buttons.some(c => c.color === RUBBER) ? rubberButtons(t) : t;
  for (const c of buttons) {
    const at = c.color === RUBBER ? 0 : c.color, slot = FACE_IDS[at], state = Array(16).fill(0), faces = [null, null, null, null];
    faces[at] = c.center; state[BUTTONS.indexOf(slot)] = held(input, c.target) ? 1 : 0;
    paintControls(ctx, { ...BLANK, kind: "classic", faces, faceRadius: c.cap }, themeOf(c.color === RUBBER ? dark : t, c.side), { axes: NEUTRAL_AXES, buttons: state }, { [slot]: controlName(c, labels) });
  }
  paintControls(ctx, centreOf(l), t, input, labels, menuDown, options);
}

/** Everything that sits on the shell: finish effects are kept off these outlines. */
export function partsFittings(l) {
  const out = [];
  for (const e of l.pods) {
    if (e.plate) out.push(roundRect(e.center[0] - e.plate.half - 2, e.center[1] - e.plate.half - 2, e.plate.half * 2 + 4, e.plate.half * 2 + 4, e.plate.corner + 2));
    else out.push(circle(...e.center, e.radius + 2));
    // The diamond's and the pair's grooves reach a little past their dish.
    if (["diamond", "two"].includes(e.shape)) for (const cap of e.caps) out.push(circle(...cap.center, e.cap + 14));
  }
  out.push(roundRect(...l.lcd, 18));
  for (const c of [l.select, l.start].filter(Boolean)) out.push(pill(c, l.pillLength + 8, l.pillThickness + 8, PILL_ANGLE));
  out.push(circle(...l.menu, l.menuRadius + 3));
  if (l.triggers && l.triggerStyle === "inner") for (const left of [true, false]) { const tr = innerTrigger(l, left); out.push(pill(tr.center, tr.length + 16, tr.thickness + 16, tr.angle)); }
  if (l.kind !== "compact" && l.shoulderRow !== "none") for (const left of [true, false]) {
    out.push(shoulderPath(l, left, false));
    if (l.triggers && l.triggerStyle === "stacked") out.push(shoulderPath(l, left, true));
  }
  return out;
}
/** The outline of each part control, for pixel checks and pictures of what is pressed. */
export function partsOutlines(l) {
  return l.controls.flatMap(c => c.kind === "dpad"
    ? [["up", -90], ["down", 90], ["left", 180], ["right", 0]].map(([name, angle]) => {
        const p = new Path2D(); p.addPath(roundRect(c.arm * .2, -c.arm * .3, c.arm * .75, c.arm * .6, 2), new DOMMatrix().translate(...c.center).rotate(angle));
        return { id: c.target + "." + name, control: c.id, path: p };
      })
    : [{ id: c.target, control: c.id, path: circle(...c.center, c.cap) }]);
}
