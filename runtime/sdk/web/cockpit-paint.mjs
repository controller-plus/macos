// The big buttons of a game's own Wheel and Flight (a view's `cockpit`), and its engine START key.
// Every button is drawn in its own 200-unit square, centre at zero, so the apps use the same numbers.
import { shade, circle, fill, linear, radial, shadow, inner, drop, recess, text } from "./gamepad-paint.mjs";
import { mix } from "./finish-catalogue.mjs";

const TAU = Math.PI * 2, rad = d => d * Math.PI / 180;
const at = (r, deg) => [Math.cos(rad(deg)) * r, Math.sin(rad(deg)) * r];
function stroke(ctx, p, color, width) { ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(p); }
function arc(r, from, to) { const p = new Path2D(); p.arc(0, 0, r, rad(from), rad(to)); return p; }
/** A flat ring from radius a to b. */
function ring(a, b) { const p = new Path2D(); p.arc(0, 0, b, 0, TAU); p.closePath(); p.moveTo(a, 0); p.arc(0, 0, a, TAU, 0, true); p.closePath(); return p; }

export const CHARGE_LIGHTS = 24;
/** The charge ring starts at the bottom and runs clockwise: light i's middle, in degrees. */
const lightAngle = i => 90 + (i + .5) * 360 / CHARGE_LIGHTS;

/** Where the thumb rests: a dished well in the console, painted once with the console. */
export function paintBigWell(ctx, key, t) {
  recess(ctx, circle(key.x, key.y, key.r), t.recess, key.y - key.r, key.r * 2, 1.2);
}

// The words on both racing buttons are stickers: heavy, slanted, white with a dark edge.
function sticker(ctx, word, room, { fillColor = "#ffffff", edge = "#0b0b0e", glow = null } = {}) {
  const font = size => `900 ${size}px ui-rounded,"SF Pro Rounded",system-ui,sans-serif`;
  let size = 54; ctx.save(); ctx.font = font(size);
  const wide = ctx.measureText(word).width; if (wide > room) size *= room / wide;
  ctx.font = font(size); ctx.textAlign = "center"; ctx.textBaseline = "alphabetic"; ctx.lineJoin = "round";
  const m = ctx.measureText(word), y = ((m.actualBoundingBoxAscent || size * .72) - (m.actualBoundingBoxDescent || 0)) / 2;
  ctx.transform(1, 0, -.16, 1, 0, 0);
  if (glow) { ctx.save(); shadow(ctx, 16, 0, 0, glow); ctx.strokeStyle = edge; ctx.lineWidth = size * .24; ctx.strokeText(word, 0, y); ctx.restore(); }
  ctx.strokeStyle = edge; ctx.lineWidth = size * .24; ctx.strokeText(word, 0, y);
  ctx.fillStyle = fillColor; ctx.fillText(word, 0, y); ctx.restore();
}

/** The part of the tyre that turns: tread, red band, rim and spokes. */
function tireWheel(ctx) {
  const tread = new Path2D(), blocks = 40, step = 360 / blocks;
  for (let i = 0; i < blocks; i++) { const a = i * step; tread.arc(0, 0, 94, rad(a), rad(a + step * .66)); tread.arc(0, 0, 88.5, rad(a + step * .72), rad(a + step * .94)); }
  tread.closePath(); fill(ctx, tread, "#1d1d22");
  for (let i = 0; i < blocks; i++) { const a = i * step + step * .33, [x, y] = at(93, a), [u, v] = at(83, a + 4), p = new Path2D(); p.moveTo(x, y); p.lineTo(u, v); stroke(ctx, p, "#0000008c", 1.6); }
  radial(ctx, ring(56, 87), ["#0d0d10", "#26262c", "#303037", "#1c1c21", "#0f0f12"], 0, 0, 87, [.64, .72, .84, .95, 1]);
  stroke(ctx, circle(0, 0, 83), "#ffffff14", 1.2); stroke(ctx, circle(0, 0, 60), "#ffffff1f", 1.4);
  for (const from of [24, 204]) stroke(ctx, arc(71.5, from, from + 132), "#e23b41", 7);
  // Behind the spokes: the dark drum, a steel disc and its red caliper.
  fill(ctx, circle(0, 0, 56), "#0e0e11"); fill(ctx, ring(20, 43), "#4a4c54"); stroke(ctx, circle(0, 0, 36), "#2c2d33", 2);
  stroke(ctx, arc(37, -62, -10), "#b3262d", 13);
  for (let k = 0; k < 5; k++) {
    const a = k * 72 - 90, p = new Path2D(), [ax, ay] = at(8, a - 90), [bx, by] = at(8, a + 90), [cx, cy] = at(53, a);
    const [nx, ny] = at(6.5, a - 90); p.moveTo(ax, ay); p.lineTo(cx + nx, cy + ny); p.lineTo(cx - nx, cy - ny); p.lineTo(bx, by); p.closePath();
    fill(ctx, p, "#c3c5cc"); stroke(ctx, p, "#00000059", 1.2);
    const slot = new Path2D(), [sx, sy] = at(20, a), [ex, ey] = at(47, a); slot.moveTo(sx, sy); slot.lineTo(ex, ey); ctx.lineCap = "round"; stroke(ctx, slot, "#6d6f78", 3.4); ctx.lineCap = "butt";
  }
  stroke(ctx, circle(0, 0, 53.5), "#d5d7dc", 5); stroke(ctx, circle(0, 0, 50.6), "#7b7d86", 1.4); stroke(ctx, circle(0, 0, 56.4), "#0000008c", 1.6);
  const hub = circle(0, 0, 13); fill(ctx, hub, "#d93a3f"); stroke(ctx, hub, "#7c1a1e", 2);
}
/** Smoke off the tread while it slides, `now` in milliseconds. */
function smoke(ctx, now) {
  for (let i = 0; i < 7; i++) {
    const k = ((now / 620 + i / 7) % 1), side = i % 2 ? 1 : -1, x = side * (26 + k * 74), y = 84 - k * 26 + (i % 3) * 5, r = 9 + k * 25, a = Math.round((1 - k) * .42 * 255).toString(16).padStart(2, "0");
    const p = circle(x, y, r); radial(ctx, p, ["#ffffff" + a, "#ffffff00"], x, y, r);
  }
}
/** The turbine's blades, which turn. `lit`: there is enough charge. */
function blades(ctx, lit, color) {
  for (let k = 0; k < 12; k++) {
    const a = k * 30, p = new Path2D(), [x0, y0] = at(15, a), [x1, y1] = at(69, a + 24), [c0x, c0y] = at(44, a - 6), [x2, y2] = at(69, a + 41), [x3, y3] = at(15, a + 17), [c1x, c1y] = at(44, a + 14);
    p.moveTo(x0, y0); p.quadraticCurveTo(c0x, c0y, x1, y1); p.arc(0, 0, 69, rad(a + 24), rad(a + 41)); p.lineTo(x2, y2); p.quadraticCurveTo(c1x, c1y, x3, y3); p.closePath();
    radial(ctx, p, lit ? [mix(color, "#ffffff", .1), mix(color, "#ffffff", .55), mix(color, "#0a1626", .25)] : ["#262b33", "#5a6370", "#333a44"], 0, 0, 69, [.15, .62, 1]);
    const edge = new Path2D(); edge.moveTo(x0, y0); edge.quadraticCurveTo(c0x, c0y, x1, y1); stroke(ctx, edge, lit ? "#ffffff8c" : "#ffffff2b", 1.3);
  }
}
const BLUE = "#1f8dff", CYAN = "#7deaff";
/** The charge ring: 24 lights in a dark track, and a mark where the button starts to work. Up to that mark
 *  the lights only show how far it is, in grey; from there on they shine. */
function chargeRing(ctx, charge, needs, ready) {
  const track = ring(83, 97); fill(ctx, track, "#0b0c10"); inner(ctx, track, 4, 0, 2, "#000000d9", "evenodd");
  const lit = Math.round(charge * CHARGE_LIGHTS);
  for (let i = 0; i < CHARGE_LIGHTS; i++) {
    const a = lightAngle(i), p = arc(90, a - 5.4, a + 5.4), on = i < lit, c = ready ? mix(BLUE, CYAN, i / (CHARGE_LIGHTS - 1)) : "#8792a1";
    ctx.save(); if (on && ready) shadow(ctx, 6, 0, 0, c); stroke(ctx, p, on ? c : "#ffffff17", 7.5); ctx.restore();
  }
  if (needs > 0 && needs < 1) { const a = 90 + needs * 360, p = new Path2D(); p.moveTo(...at(82, a)); p.lineTo(...at(98, a)); stroke(ctx, p, "#ffffffd9", 2.6); }
}
function boostStatic(ctx, charge, needs, ready) {
  chargeRing(ctx, charge, needs, ready);
  // The metal ring that holds the turbine, then the dark duct with the light behind the blades.
  const rim = ring(71, 82), g = ctx.createLinearGradient(0, -82, 0, 82);
  for (const [i, c] of ["#f1f2f5", "#a4a7b0", "#5d6069", "#b4b7bf"].entries()) g.addColorStop([0, .38, .68, 1][i], c);
  ctx.fillStyle = g; ctx.fill(rim, "evenodd"); stroke(ctx, circle(0, 0, 82), "#000000a6", 1.6); stroke(ctx, circle(0, 0, 71), "#000000bf", 2);
  radial(ctx, circle(0, 0, 71), ready ? ["#0b2b52", "#0a1c38", "#050b16"] : ["#11151c", "#0c0f15", "#07090d"], 0, 0, 71, [0, .6, 1]);
}
function flame(ctx, now) {
  const pulse = .92 + .08 * Math.sin(now / 38), p = circle(0, 0, 71);
  ctx.save(); ctx.globalAlpha = .92; radial(ctx, p, ["#ffffff", "#c9f7ff", "#38b6ff", "#1f6dff66", "#1f6dff00"], 0, 0, 71 * pulse, [0, .2, .52, .8, 1]); ctx.restore();
}
/** A cone over the blades' roots. */
function cone(ctx) { const p = circle(0, 0, 17); radial(ctx, p, ["#e8eaee", "#8b8f99", "#3a3d45"], -5, -6, 24); stroke(ctx, p, "#0000008c", 1.4); }
/** The light from above on the whole upper half: no edge of its own across what is under it. */
function gloss(ctx, r) { linear(ctx, circle(0, 0, r), ["#ffffff47", "#ffffff12", "#ffffff00", "#00000038"], 0, -r, 0, r, [0, .3, .52, 1]); }

const isReady = (key, full) => full > 0 && full >= (key.needs || 0) - 1e-6;
/** Whether a turbine burns, as in the game: from the press on once it is ready, and then until it is let go or
 *  empty. `was` is the answer of the frame before. */
export function burns(key, was, { down, charge = null }) {
  const full = charge ?? 1;
  return key.look === "boost" && !!down && full > 0 && (!!was || isReady(key, full));
}

/** One big button. `state`: down, charge (0 to 1, or null without one), burning (see burns()), angle (how far
 *  its wheel has turned, in degrees), now. `cache(id, key, rect, paint)` keeps a part as a picture between frames;
 *  `plain` paints a button in the player's own finish. */
export function paintBigKey(ctx, key, state, { cache, plain }) {
  const { x, y, r, look, label, needs = 0 } = key, { down = false, charge = null, angle = 0, now = 0, burning = burns(key, false, state) } = state;
  if (look === "plain" || look === "fire") return plain(key, down);
  const s = r / 100 * (down ? .975 : 1), box = 104, whole = { x: -box, y: -box, w: box * 2, h: box * 2 };
  // A picture is kept at the button's own size, so it stays as sharp as everything around it.
  const part = (name, id, paint) => cache(`${key.button}/${name}`, id, { x: whole.x, y: whole.y, w: whole.w, h: whole.h }, paint, r / 100);
  ctx.save(); ctx.translate(x, y + (down ? 2 : 0)); ctx.scale(s, s);
  if (look === "tire") {
    ctx.save(); shadow(ctx, down ? 5 : 11, 0, down ? 2 : 7, "#000000a6"); fill(ctx, circle(0, 0, 90), "#141418"); ctx.restore();
    ctx.save(); ctx.rotate(rad(angle)); part("wheel", "", tireWheel); ctx.restore();
    if (down) { ctx.save(); shadow(ctx, 16, 0, 0, "#ff4238"); stroke(ctx, circle(0, 0, 71.5), "#ff6a5cd9", 6); ctx.restore(); }
    part("over", String(down), off => { gloss(off, 90); sticker(off, label, 168, { glow: down ? "#ff4238" : null }); });
    if (down) smoke(ctx, now);
  } else {
    const full = charge ?? 1, ready = isReady(key, full), lit = Math.round(full * CHARGE_LIGHTS), from = charge === null ? 0 : needs;
    ctx.save(); shadow(ctx, down ? 5 : 11, 0, down ? 2 : 7, "#000000a6"); fill(ctx, circle(0, 0, 97), "#0b0c10"); ctx.restore();
    if (burning) { ctx.save(); shadow(ctx, 26, 0, 0, "#38b6ff"); stroke(ctx, circle(0, 0, 90), "#38b6ff80", 10); ctx.restore(); }
    part("base", `${lit}/${ready}/${from}`, off => boostStatic(off, lit / CHARGE_LIGHTS, from, ready));
    ctx.save(); ctx.rotate(rad(angle)); part("blades", String(ready), off => blades(off, ready, "#2f95ff")); ctx.restore();
    if (burning) flame(ctx, now);
    part("over", `${ready}/${burning}`, off => {
      if (!burning) cone(off); gloss(off, 71);
      sticker(off, label, 158, burning ? { edge: "#04245c", glow: "#ffffff" } : ready ? { edge: "#06142b" } : { fillColor: "#a9b6c6", edge: "#0b0e14" });
    });
  }
  ctx.restore();
}
/** How fast a button's wheel turns now, in degrees a second: at once while held, then it runs out. A turbine
 *  turns while it burns. */
export function spinSpeed(key, speed, state, dt) {
  const { look } = key, { down, burning = burns(key, false, state) } = state, turning = look === "tire" ? down : burning;
  if (!["tire", "boost"].includes(look)) return 0;
  const top = look === "tire" ? 900 : 1080;
  return turning ? Math.min(top, speed + top * 6 * dt) : speed < 8 ? 0 : speed * Math.exp(-3.2 * dt);
}

/** START as a car's engine key: a red cap in a metal ring. It turns into DISCONNECT when the game is gone. */
export function paintEngineWell(ctx, L, t) {
  const [x, y] = L.start.center, r = L.start.w / 2 + 4; recess(ctx, circle(x, y, r), t.recess, y - r, r * 2, .9);
}
export function paintEngineKey(ctx, L, { down = false, missing = false } = {}) {
  const [x, y] = L.start.center, r = L.start.w / 2, c = "#d8242c";
  ctx.save(); ctx.translate(x, y + (down ? 1.5 : 0));
  const outer = circle(0, 0, r); drop(ctx, outer, down ? 2 : 6, down ? 1 : 4, "#0009");
  linear(ctx, outer, ["#f3f4f6", "#9b9ea7", "#565962", "#b9bcc4"], 0, -r, 0, r, [0, .4, .7, 1]);
  const cap = circle(0, 0, r - 5.5), base = shade(c, down ? -.24 : 0);
  radial(ctx, cap, [shade(base, .38), base, shade(base, -.42)], -r * .25, -r * .35, r * 1.5, [0, .45, 1]);
  inner(ctx, cap, 5, 0, -3, "#0000005e"); stroke(ctx, cap, "#4a0b0f", 1.6);
  const shine = new Path2D(); shine.ellipse(0, -r * .42, r * .56, r * .3, 0, 0, TAU); linear(ctx, shine, [down ? "#ffffff30" : "#ffffff80", "#ffffff00"], 0, -r * .74, 0, -r * .1);
  text(ctx, missing ? "DISCONNECT" : "START", 0, .5, 15, "#fff", { maxWidth: r * 1.5 });
  ctx.restore();
}

/** The game's lines for the wide display, without a meter that a ring beside it shows already: older phones have no
 *  ring, so games send the boost as a line too, "BOOST [####------]". */
export function dashLines(lines, big, charge) {
  const ringed = big.filter(key => key.look === "boost" && charge?.[key.button] != null).map(key => key.label.toUpperCase());
  return lines.filter(line => !ringed.includes(/^(.+?) \[[#-]+\]$/.exec(line.trim())?.[1].toUpperCase()));
}
/** The wide display of a game's own dash: one, two or three lines, the first the largest. */
export function paintDashReadout(ctx, { x, y, w, h }, ink, lines) {
  const rows = lines.slice(0, 3).map(line => line.slice(0, 20).trim()), pad = w * .035;
  while (rows.length && !rows[rows.length - 1]) rows.pop();
  const shares = [[1], [.6, .4], [.4, .3, .3]][Math.max(0, rows.length - 1)], most = [[.62], [.74, .66], [.72, .7, .7]][Math.max(0, rows.length - 1)];
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip(); ctx.fillStyle = ink; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  let top = y;
  rows.forEach((line, i) => {
    const row = h * shares[i]; let size = row * most[i];
    for (let k = 0; k < 4; k++) { ctx.font = `800 ${size}px Pixel,monospace`; const wide = ctx.measureText(line).width; if (wide <= w - 2 * pad) break; size *= (w - 2 * pad) / wide * .99; }
    ctx.fillText(line, x + w / 2, top + row / 2 + size * .04); top += row;
  });
  ctx.restore();
}
