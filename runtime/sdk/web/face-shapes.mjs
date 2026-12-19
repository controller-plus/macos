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
/** The word for a label when it is spoken or written out ("Cross"), or the label itself. */
export const spokenLabel = (label) => SHAPE_NAMES[label] || label;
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
/** The same shape for a control that is an element, not a canvas (the Remote's keys). */
export function shapeSVG(shape, size = "1em") {
  const body = { cross: '<path d="M-.31-.31L.31.31M-.31.31L.31-.31"/>', circle: '<circle r=".37"/>', square: '<rect x="-.31" y="-.31" width=".62" height=".62"/>', triangle: '<path d="M0-.42L.364.21H-.364Z"/>' }[shape];
  return body ? `<svg class="face-shape" viewBox="-.52 -.52 1.04 1.04" width="${size}" height="${size}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="${SHAPE_STROKE}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>` : "";
}
