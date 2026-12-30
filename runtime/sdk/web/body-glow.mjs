// The controller never sits directly on the black screen. Under the body, and under nothing
// else, a painter draws one soft dark-grey glow that follows the body's outline: strongest at
// the outline and gone 34 design points out, so the screen far from the body stays black.
//
// The glow is background. It does not animate, does not react to presses and is not a Pro
// feature. A view paints it once per layout into a retained layer and never per frame.
// The numbers here are shared with the phone apps.

export const BODY_GLOW = Object.freeze({ color: "#41414c", opacity: .9, extent: 34, ramp: .7 });

/** Opacity at `distance` design points outside the outline. With `s = distance / 34` and
 *  `m = 2 / 1.7`: a straight ramp `.9 (1 - m s)` for the first 70% of the way, then
 *  `.9 m (1 - s)^2 / .6`, which meets the ramp at its own slope and lands on zero flat. The ramp
 *  keeps the steepest change small; the landing leaves no edge where the glow ends. */
export function bodyGlowAlpha(distance) {
  const s = Math.min(1, Math.max(0, distance) / BODY_GLOW.extent), k = BODY_GLOW.ramp, m = 2 / (1 + k);
  return BODY_GLOW.opacity * (s <= k ? 1 - m * s : m * (1 - s) * (1 - s) / (2 * (1 - k)));
}

/** Bodies whose own edge is the glow's grey: their glow moves by this many levels on every
 *  channel, the smallest step that separates them. Slate's shadowed lower edge is the plain
 *  glow's grey along the whole bottom of the pad, and Smoke's along the wheel's dash.
 *  tests/body-glow.test.mjs proves the list. */
export const BODY_GLOW_SHIFTS = Object.freeze({ slate: -5, smoke: 5 });

const channels = color => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
const translucent = color => typeof color === "string" && color.length === 9 && color.slice(7).toLowerCase() !== "ff";

/** A game may name its player's colour (`playerColor` in a view). The glow takes it on every
 *  view then, so people in one room see at once whose phone is whose. The glow also sets a dark
 *  body apart from the black screen, and a pale body has to keep its own edge: the colour's hue
 *  stays, its brightness is brought between the plain glow's and `PLAYER_GLOW_BRIGHTEST`. Black has no hue
 *  to show and leaves the plain glow. */
export const PLAYER_GLOW_BRIGHTEST = 150;
const luma = ([r, g, b]) => .2126 * r + .7152 * g + .0722 * b;
export function playerGlowColor(color) {
  if (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color)) return null;
  const own = channels(color), light = luma(own), least = luma(channels(BODY_GLOW.color));
  if (light < 4) return null;
  const by = Math.min(PLAYER_GLOW_BRIGHTEST, Math.max(least, light)) / light;
  const scaled = own.map(v => Math.min(255, v * by)), short = least - luma(scaled);
  // A pure red or blue is dark even at full strength: some white makes up the rest.
  const white = short > 0 ? short / (255 - luma(scaled)) : 0;
  return "#" + scaled.map(v => Math.round(v + (255 - v) * white).toString(16).padStart(2, "0")).join("");
}
let player = null;
const painters = new Set();
/** The colour from the view that is shown now; anything else goes back to the plain glow. */
export function setPlayerGlow(color) {
  const next = playerGlowColor(color);
  if (next === player) return;
  player = next;
  for (const paint of painters) paint();
}
/** `paint` runs when the player's colour changes. Returns how to stop that. */
export function onPlayerGlow(paint) { painters.add(paint); return () => painters.delete(paint); }

/** The glow colour for a theme or a finish id, as `#rrggbb`: the player's, if the game names one. */
export function bodyGlowColor(theme = null) {
  if (player) return player;
  const id = typeof theme === "string" ? theme : theme?.bodyId;
  const shift = BODY_GLOW_SHIFTS[id] || 0;
  return "#" + channels(BODY_GLOW.color).map(v => Math.max(0, Math.min(255, v + shift)).toString(16).padStart(2, "0")).join("");
}

/** True when the shell or its shoulders are see-through plastic. Such parts must keep the black
 *  screen behind them, or the glow would show through and change an approved finish. */
export const seeThroughBody = theme => !!theme && [theme.top, theme.bottom, theme.bumper, theme.trigger].some(translucent);

// One field pixel per design point carries the whole falloff; a sharper target stretches it.
const FIELD_DENSITY = 1;
// Four antialiased contours per field pixel: their blend lands on the profile at pixel centres.
const CONTOUR = .25;
const list = value => value == null ? [] : Array.isArray(value) ? value : [value];

/** The falloff as a small white bitmap whose opacity is the profile at full 8-bit depth: 255
 *  inside the silhouette, fading outside it. It holds no colour, so one field serves every
 *  finish, and stretching it loses nothing: the colour is laid on afterwards, at the target's
 *  own resolution. `matrix` maps design units to field pixels; `unit` is one glow point. */
function glowField(paths, width, height, matrix, unit) {
  const field = document.createElement("canvas"); field.width = width; field.height = height;
  const f = field.getContext("2d", { willReadFrequently: true });
  f.fillStyle = "#000"; f.fillRect(0, 0, width, height);
  f.setTransform(matrix); f.lineJoin = "round"; f.lineCap = "round";
  // Opaque greys, widest contour first: translucent strokes would add up their 8-bit rounding.
  const outline = new Path2D(); for (const path of paths) outline.addPath(path);
  const pixels = Math.hypot(matrix.a, matrix.b) * unit;
  const count = Math.max(8, Math.ceil(BODY_GLOW.extent * pixels / CONTOUR)), step = BODY_GLOW.extent / count;
  for (let i = count; i > 0; i--) {
    const grey = Math.round(255 * bodyGlowAlpha((i - .5) * step) / BODY_GLOW.opacity);
    f.strokeStyle = `rgb(${grey} ${grey} ${grey})`; f.lineWidth = 2 * i * step * unit; f.stroke(outline);
  }
  // Separate fills: one fill of paths wound opposite ways would cancel where they overlap.
  f.fillStyle = "#fff"; for (const path of paths) f.fill(path);
  const image = f.getImageData(0, 0, width, height), data = image.data, size = width * height;
  // Where a contour's edge falls inside a pixel differs from pixel to pixel along a slanted
  // outline. A 1-2-1 average each way evens that out and leaves a straight ramp as it is.
  const a = new Float32Array(size), b = new Float32Array(size);
  for (let i = 0; i < size; i++) a[i] = data[i * 4];
  for (let y = 0; y < height; y++) for (let x = 0, i = y * width; x < width; x++, i++) b[i] = (a[x ? i - 1 : i] + 2 * a[i] + a[x + 1 < width ? i + 1 : i]) / 4;
  for (let y = 0; y < height; y++) for (let x = 0, i = y * width; x < width; x++, i++) {
    data[i * 4 + 3] = Math.round((b[y ? i - width : i] + 2 * b[i] + b[y + 1 < height ? i + width : i]) / 4);
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = 255;
  }
  f.putImageData(image, 0, 0);
  return field;
}

/**
 * The falloff around `silhouette` (a Path2D or several: the body's own paths) as a retained
 * bitmap for the whole of the context's canvas, in the context's current design units. Make it
 * when the layout or the size changes, and at no other time.
 *
 * `unit` is one glow point in context units, for a body laid out in other units (the Remote).
 */
export function bodyGlowField(ctx, silhouette, unit = 1) {
  const paths = list(silhouette), canvas = ctx.canvas, m = ctx.getTransform();
  if (!paths.length || !canvas.width || !canvas.height) return null;
  const density = Math.min(1, FIELD_DENSITY / (Math.hypot(m.a, m.b) * unit || 1));
  const width = Math.max(1, Math.ceil(canvas.width * density)), height = Math.max(1, Math.ceil(canvas.height * density));
  const kx = width / canvas.width, ky = height / canvas.height;
  return glowField(paths, width, height, new DOMMatrix([m.a * kx, m.b * ky, m.c * kx, m.d * ky, m.e * kx, m.f * ky]), unit);
}

/**
 * Lay a retained falloff over the whole canvas in the theme's glow colour. The canvas must be
 * clear: the glow is the first thing painted on a layer, under everything else.
 *
 * `cut` lists see-through parts, in the context's design units: the glow stops at their edge
 * instead of passing under them.
 */
export function drawBodyGlow(ctx, field, theme = null, cut = null) {
  if (!field) return;
  const { width, height } = ctx.canvas;
  ctx.save();
  for (const path of list(cut)) {
    const outside = new Path2D(); outside.rect(-1e5, -1e5, 2e5, 2e5); outside.addPath(path); ctx.clip(outside, "evenodd");
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "low";
  ctx.drawImage(field, 0, 0, width, height);
  // The colour goes on where the falloff is, at this canvas's resolution and with its opacity.
  ctx.globalCompositeOperation = "source-in"; ctx.globalAlpha = BODY_GLOW.opacity; ctx.fillStyle = bodyGlowColor(theme);
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

/** Both steps at once, for a layer of its own: clears the canvas and paints the glow on it. */
export function paintBodyGlow(ctx, silhouette, theme = null, { cut = null, unit = 1 } = {}) {
  const field = bodyGlowField(ctx, silhouette, unit);
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height); ctx.restore();
  drawBodyGlow(ctx, field, theme, cut);
  if (field) field.width = field.height = 0;
}

/** How many canvas pixels per CSS pixel a full-bleed glow layer needs. The browser stretches a
 *  soft glow from two; only a cut edge has to be as sharp as the body's own. */
export function bodyGlowDensity(dpr, sharp = false) {
  return sharp ? dpr : Math.min(dpr, 2);
}
