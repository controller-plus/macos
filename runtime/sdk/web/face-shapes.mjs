// PlayStation shapes on the four face buttons, drawn as paths. A label map names a shape with a
// lowercase word ("cross"); letters and a game's action names are always uppercase, so the two
// never collide. Numbers are in units of the button cap's radius.

/** The shapes by position: cross at the bottom, circle right, square left, triangle on top. */
export const SHAPE_LABELS = Object.freeze({ "face.south": "cross", "face.east": "circle", "face.west": "square", "face.north": "triangle" });
/** What each standard gamepad letter is called on a PlayStation controller. */
export const SHAPE_OF = Object.freeze({ A: "cross", B: "circle", X: "square", Y: "triangle" });
export const SHAPE_NAMES = Object.freeze({ cross: "Cross", circle: "Circle", square: "Square", triangle: "Triangle" });
export const SHAPE_STROKE = 0.15;
export const isShape = (label) => typeof label === "string" && Object.hasOwn(SHAPE_NAMES, label);
/** With shapes shown, A B X Y become their shapes wherever they sit; any other label stays text. */
export function shapeLabels(labels) {
  return Object.fromEntries(Object.entries(labels).map(([id, label]) => [id, SHAPE_OF[label] || label]));
}
/**
 * In the menu the two face keys show what they do, never A / B or Cross / Circle (Kaan, 18 Dec
 * 2026: "on the green one a confirm icon, on the red one a back icon"). A label map names them
 * with these lowercase words, as it names the shapes; each has its cap colour and white ink.
 */
export const MENU_ICONS = Object.freeze({
  // #24884a, not a brighter green: white must read on it under the gloss (the apps measured 2.8:1 on #2f9b55).
  confirm: Object.freeze({ color: "#24884a", ink: "#ffffff", name: "OK" }),
  back: Object.freeze({ color: "#d93a3f", ink: "#ffffff", name: "Back" }),
});
export const isMenuIcon = (label) => typeof label === "string" && Object.hasOwn(MENU_ICONS, label);
/** The word for a label when it is spoken or written out ("Cross", "OK"), or the label itself. */
export const spokenLabel = (label) => SHAPE_NAMES[label] || (isMenuIcon(label) ? MENU_ICONS[label].name : label);
/**
 * Which lettering a controller shows: the player's own choice, or for "auto" what the game or
 * computer suggests (anything unknown counts as classic, as it always has).
 */
export function labelSet(choice, suggested) {
  return choice === "auto" || !choice ? (["standard", "playstation"].includes(suggested) ? suggested : "classic") : choice;
}
/** The centre line of a shape around `c`, for a cap of radius `r`. Stroke it; never fill it. */
export function shapePath(shape, c, r) {
  const [x, y] = c, p = new Path2D();
  if (shape === "cross") { const a = 0.31 * r; p.moveTo(x - a, y - a); p.lineTo(x + a, y + a); p.moveTo(x - a, y + a); p.lineTo(x + a, y - a); }
  else if (shape === "circle") p.arc(x, y, 0.37 * r, 0, Math.PI * 2);
  else if (shape === "square") { const a = 0.31 * r; p.rect(x - a, y - a, a * 2, a * 2); }
  // Centred by its centre of mass (the optical centre), not by its bounding box.
  else if (shape === "triangle") { p.moveTo(x, y - 0.42 * r); p.lineTo(x + 0.364 * r, y + 0.21 * r); p.lineTo(x - 0.364 * r, y + 0.21 * r); p.closePath(); }
  return p;
}
/** Draws one shape in the colour the finish uses for that button's letter. */
export function paintFaceShape(ctx, shape, c, r, color, scale = 1) {
  ctx.save();
  ctx.strokeStyle = color; ctx.lineWidth = SHAPE_STROKE * r * scale; ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.stroke(shapePath(shape, c, r * scale));
  ctx.restore();
}
/** The check mark's centre line around `c`, for a cap of radius `r`: stroked with the shapes' stem. */
export function checkPath(c, r) {
  const [x, y] = c, p = new Path2D();
  p.moveTo(x - 0.36 * r, y + 0.02 * r); p.lineTo(x - 0.10 * r, y + 0.28 * r); p.lineTo(x + 0.38 * r, y - 0.26 * r);
  return p;
}
/**
 * The BACK key's hooked arrow around `c`, `s` being half the radius of the key it is on: a hooked
 * `shaft` to stroke and a `head` to fill, pointing left. The BACK key in MENU's place draws it.
 */
export function backArrow(c, s) {
  const [x, y] = c, shaft = new Path2D(), head = new Path2D();
  shaft.moveTo(x - s * .25, y + s * .7); shaft.lineTo(x + s * .2, y + s * .7);
  shaft.arc(x + s * .2, y + s * .15, s * .55, Math.PI / 2, -Math.PI / 2, true); shaft.lineTo(x - s * .55, y - s * .4);
  head.moveTo(x - s, y - s * .4); head.lineTo(x - s * .4, y - s * .85); head.lineTo(x - s * .4, y + s * .05); head.closePath();
  return { shaft, head };
}
// The same rounded strokes on the red rubber keys and the Remote's small key.
const leavePath = disconnect => disconnect
  ? "M.582 -.58 A.88 .88 0 1 1 -.582 -.58 M0 -1 V-.12"
  : "M-.4 -.95 L-.95 -.4 L-.4 .15 M-.95 -.4 H.4 A.58 .58 0 0 1 .4 .76 H-.25";
export function paintLeaveMark(ctx, [x, y], size, disconnect, down = false) {
  ctx.save();
  ctx.translate(x, y + (down ? 1 : 0));
  ctx.scale(size, size);
  ctx.strokeStyle = "#fffffff2";
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.lineWidth = .42;
  ctx.stroke(new Path2D(leavePath(disconnect)));
  ctx.restore();
}
export function leaveMarkSVG(disconnect) {
  return `<svg viewBox="-1.25 -1.25 2.5 2.5" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width=".42" stroke-linecap="round" stroke-linejoin="round"><path d="${leavePath(disconnect)}"/></svg>`;
}
/** The letters' font on the caps, as gamepad-paint prints a one- or two-letter label: 1.02 r. */
const CAP_LETTER_FONT = '"Arial Rounded MT Bold", ui-rounded, system-ui, sans-serif', CAP_LETTER_SIZE = 1.02;
let markStem = 0;
/**
 * How wide the menu marks' lines are, in cap radii: the stem of the letter they replace (the ink
 * width of the cap font's capital I at the letter's size, as the apps measure it), so a mark
 * weighs what the letter did on every phone's fonts. Measured once; 0.17 where ink cannot be.
 */
export function markStroke(ctx = globalThis.document?.createElement("canvas").getContext("2d")) {
  if (markStem) return markStem;
  let stem = NaN;
  if (ctx?.measureText) {
    ctx.save();
    try { ctx.letterSpacing = "0px"; ctx.font = `800 100px ${CAP_LETTER_FONT}`; const m = ctx.measureText("I"); stem = (m.actualBoundingBoxLeft + m.actualBoundingBoxRight) / 100 * CAP_LETTER_SIZE; }
    finally { ctx.restore(); }
  }
  return markStem = stem > .08 && stem < .3 ? stem : .17;
}
/**
 * Paints a menu key's icon on a cap of radius `r`, its lines as wide as the letter's stem: the
 * check mark, or the back arrow at s = 0.44 r centred as it is (its ink box is centred).
 */
export function paintMenuIcon(ctx, icon, c, r, color, scale = 1) {
  const R = r * scale;
  ctx.save();
  ctx.strokeStyle = ctx.fillStyle = color; ctx.lineWidth = markStroke(ctx) * R; ctx.lineCap = "round"; ctx.lineJoin = "round";
  if (icon === "confirm") ctx.stroke(checkPath(c, R));
  else if (icon === "back") { const arrow = backArrow(c, .44 * R); ctx.stroke(arrow.shaft); ctx.fill(arrow.head); }
  ctx.restore();
}
/** The same icon for a key that is an element (the upright Remote menu's deck and its hint line). */
export function menuIconSVG(icon, size = "1em") {
  // The canvas paths above at r = 1 (the arrow at s = 0.44).
  const body = { confirm: '<path d="M-.36 .02L-.1 .28L.38-.26"/>',
    back: '<path d="M-.11 .308H.088A.242 .242 0 0 0 .088-.176H-.242"/><path d="M-.44-.176L-.176-.374V.022Z" fill="currentColor" stroke="none"/>' }[icon];
  return body ? `<svg class="menu-icon" viewBox="-.52 -.52 1.04 1.04" width="${size}" height="${size}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="${+markStroke().toFixed(4)}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>` : "";
}
/** The same shape for a control that is an element, not a canvas (the Remote's keys). */
export function shapeSVG(shape, size = "1em") {
  const body = { cross: '<path d="M-.31-.31L.31.31M-.31.31L.31-.31"/>', circle: '<circle r=".37"/>', square: '<rect x="-.31" y="-.31" width=".62" height=".62"/>', triangle: '<path d="M0-.42L.364.21H-.364Z"/>' }[shape];
  return body ? `<svg class="face-shape" viewBox="-.52 -.52 1.04 1.04" width="${size}" height="${size}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="${SHAPE_STROKE}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>` : "";
}
