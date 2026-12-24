import { circle, roundRect, fill, linear, radial, inner, drop, recess, text, shade, paintHeld } from "../sdk/web/gamepad-paint.mjs";
import { isShape, paintFaceShape, SHAPE_OF } from "../sdk/web/face-shapes.mjs";
import { remoteBodyPath, remoteSmallKeys } from "../sdk/web/remote-layout.mjs";
import { axisColors } from "../sdk/web/remote-motion-glass.mjs";
import { rotateVector } from "../sdk/src/remote.mjs";
import { previewRemote } from "./look-remote-layout.mjs";

export { paintFinish } from "../sdk/web/gamepad-paint.mjs";

const LEGEND = "#f2ece1", RING = "#a49e9c", UNDER = "#2d2932";
// The phone figure of PHONE 3D (remote-motion-glass.mjs): the same corner view, the phone tipped up a little,
// as it is while it points at a screen.
const CAMERA = [[.8660254, .5, 0], [.25, -.4330127, -.8660254]], POSE = [Math.sin(Math.PI / 18), 0, 0, Math.cos(Math.PI / 18)];
function phoneFigure(ctx, x, y, w, h, t) {
  const scale = Math.min((w - 36) / 2.7, (h - 44) / 2.9), cx = x + w / 2, cy = y + 22 + 1.35 * scale;
  const at = (v, turned = true) => { const p = turned ? rotateVector(POSE, v) : v; return CAMERA.map((row, i) => (i ? cy : cx) + (row[0] * p[0] + row[1] * p[1] + row[2] * p[2]) * scale); };
  const shape = points => { const p = new Path2D(); points.forEach((v, i) => p[i ? "lineTo" : "moveTo"](...at(v))); p.closePath(); return p; };
  const line = (from, to, color, width) => { ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath(); ctx.moveTo(...from); ctx.lineTo(...to); ctx.stroke(); };
  ctx.save(); ctx.lineJoin = ctx.lineCap = "round";
  ctx.save(); ctx.globalAlpha = .14; for (const n of [-.9, -.45, 0, .45, .9]) { line(at([-.9, n, -1], false), at([.9, n, -1], false), t.ink, 1); line(at([n, -.9, -1], false), at([n, .9, -1], false), t.ink, 1); } ctx.restore();
  const side = (points, color) => { const p = shape(points); fill(ctx, p, color); ctx.strokeStyle = t.ink; ctx.lineWidth = .8; ctx.stroke(p); };
  side([[-.43, -.86, -.075], [.43, -.86, -.075], [.43, -.86, .075], [-.43, -.86, .075]], "#899581");
  side([[.43, -.86, -.075], [.43, .86, -.075], [.43, .86, .075], [.43, -.86, .075]], "#899581");
  side([[-.43, -.86, .075], [.43, -.86, .075], [.43, .86, .075], [-.43, .86, .075]], "#3d4941");
  side([[-.35, -.70, .078], [.35, -.70, .078], [.35, .64, .078], [-.35, .64, .078]], "#dce9bf");
  line(at([-.13, .735, .079]), at([.13, .735, .079]), "#dce9bf", 1.5);
  const from = at([0, 0, 0]);
  axisColors(t).forEach((color, i) => {
    const v = [0, 0, 0]; v[i] = 1.35; const to = at(v), length = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
    line(from, to, color, 2); fill(ctx, circle(...to, 2), color);
    text(ctx, "XYZ"[i], to[0] + (to[0] - from[0]) / length * 11, to[1] + (to[1] - from[1]) / length * 11, 11, color, { pixel: true, weight: 700 });
  });
  const dx = x + w - 20, dy = y + h - 48; line([dx, dy], [dx, dy + 13], t.ink, 1.3); line([dx - 3, dy + 9], [dx, dy + 13], t.ink, 1.3); line([dx + 3, dy + 9], [dx, dy + 13], t.ink, 1.3);
  text(ctx, "DOWN", x + w - 20, y + h - 27, 10, t.ink, { pixel: true, weight: 400 });
  ctx.restore();
}

/** The Remote as the phone shows it in this look (../sdk/web/remote.mjs and remote.css): the same layout, in the
 *  phone's own pixels, so the picture on the computer is the controller in the player's hand. */
export function paintRemote(ctx, W, H, t, options) {
  const { view = {}, name = "PREVIEW", route = "CONTROLLER+", labels = {}, pressed = false, input = { buttons: [] }, handAccent = null, decorate = null } = options;
  const l = previewRemote(W, H, options), { hand, count, scale: s, deck: d } = l, body = remoteBodyPath(W, H);
  ctx.save(); ctx.clip(body);
  linear(ctx, body, [t.top, t.bottom], 0, 0, W * .85, H); ctx.strokeStyle = t.rim; ctx.lineWidth = 5; ctx.stroke(body);
  if (handAccent) { ctx.save(); ctx.fillStyle = handAccent; ctx.globalAlpha = .7; ctx.fillRect(hand === "left" ? 0 : W * .6, H * .55, W * .4, H * .45); ctx.restore(); }
  decorate?.(ctx, body, l); ctx.restore();
  // Letters on a screen: the page's own sizes, from the left or the right, cut with dots where they do not fit.
  const write = (word, x, y, { weight = 400, right = false, room = Infinity } = {}) => {
    ctx.save(); ctx.font = `${weight} 10px Pixel, monospace`; ctx.fillStyle = t.ink; ctx.textAlign = right ? "right" : "left"; ctx.textBaseline = "alphabetic";
    let shown = [...String(word)]; const width = () => ctx.measureText(shown.join("")).width;
    if (width() > room) { shown.push("…"); while (shown.length > 1 && width() > room) shown.splice(-2, 1); }
    ctx.fillText(shown.join(""), x, y); ctx.restore();
  };
  const glass = ({ x, y, width: w, height: h }) => {
    fill(ctx, roundRect(x, y + 2, w, h, 14), "#eee9df"); fill(ctx, roundRect(x, y - 2, w, h, 14), "#8d898a"); fill(ctx, roundRect(x, y, w, h, 14), t.bezel);
    const pane = roundRect(x + 7, y + 7, w - 14, h - 14, 7); fill(ctx, pane, t.lcd); inner(ctx, pane, 5, 0, 2, "#26301e38");
  };
  const top = l.header, aim = l.aim;
  glass(top); fill(ctx, roundRect(top.x + top.width - 8, top.y + 10, 5, 7, 2), "#6dbb71");
  write("REMOTE", top.x + 12, top.y + 19, { weight: 700 }); write(name, top.x + top.width - 19, top.y + 19, { weight: 700, right: true, room: top.width - 92 });
  write(route, top.x + 12, top.y + 33, { room: top.width - 24 });
  glass(aim); write("PHONE 3D", aim.x + 14, aim.y + 21, { weight: 700 }); write("1/3", aim.x + aim.width - 13, aim.y + 21, { right: true });
  phoneFigure(ctx, aim.x + 7, aim.y + 7, aim.width - 14, aim.height - 14, t);
  // The four small keys, MOTION lit as while the phone's motion plays. A narrow row has smaller words.
  for (const [id, k] of Object.entries(remoteSmallKeys(l, hand))) {
    const p = roundRect(k.x, k.y, k.width, k.height, 22), down = !!input[id], on = id === "motion";
    fill(ctx, roundRect(k.x - 2, k.y - 2, k.width + 4, k.height + 4, 24), RING); fill(ctx, roundRect(k.x, k.y + 3, k.width, k.height, 22), UNDER);
    linear(ctx, p, on ? ["#edd18b", "#bd9449"] : ["#68636d", "#39353f"], 0, k.y, 0, k.y + k.height); inner(ctx, p, 0, 0, 2, "#ffffff3b");
    if (down) paintHeld(ctx, p, 3);
    text(ctx, id.toUpperCase(), k.x + k.width / 2, k.y + k.height / 2, k.width < 58 ? Math.max(7, k.width / 5.8) : 10, on ? "#203323" : LEGEND, { pixel: true, weight: 700 });
  }
  if (count || l.stick && !l.pad) {
    const p = roundRect(d.x, d.y, d.width, d.height, d.radius);
    drop(ctx, p, 5, 3, "#615c6233"); fill(ctx, p, t.recess); inner(ctx, p, 2, 1, 2, "#fff9"); inner(ctx, p, 3, -1, -2, "#77716e55");
    ctx.strokeStyle = "#a39d9b"; ctx.lineWidth = 1; ctx.stroke(p);
  }
  const targets = [], shapes = isShape(labels["face.south"]);
  if (l.controls.stick) {
    // A stick as every controller's: a well in the plastic and a ridged cap, which moves with the player's thumb.
    const c = l.controls.stick, well = c.size / 2, r = c.size * .31, held = input.buttons[10] > .5, tone = shade(t.stick, held ? -.2 : 0);
    const x = c.x + (input.axes?.[0] || 0) * (well - r), y = c.y + (input.axes?.[1] || 0) * (well - r), cap = circle(x, y, r), dish = circle(x, y, r * .7);
    recess(ctx, circle(c.x, c.y, well), t.recess, c.y - well, c.size, 1.1);
    drop(ctx, cap, held ? 4 : 10 * s, held ? 2 : 7 * s, "#0000008c"); radial(ctx, cap, [shade(tone, 1.2), shade(tone, .3), tone], x - r * .25, y - r * .35, r * 1.3);
    radial(ctx, dish, [shade(tone, -.3), shade(tone, .6)], x, y - r * .1, r * .75); inner(ctx, dish, 4, 0, 3, "#000b");
    ctx.strokeStyle = "#ffffff14"; ctx.lineWidth = 1.4; ctx.beginPath();
    for (let k = 0; k < 24; k++) { const a = k * Math.PI / 12; ctx.moveTo(x + Math.cos(a) * r * .74, y + Math.sin(a) * r * .74); ctx.lineTo(x + Math.cos(a) * r * .94, y + Math.sin(a) * r * .94); }
    ctx.stroke(); if (t.stickRim) { ctx.strokeStyle = t.stickRim; ctx.lineWidth = 2; ctx.stroke(cap); }
    if (held) paintHeld(ctx, cap, r * .12);
    targets.push({ id: "stick.left", label: "Move stick", center: [c.x, c.y] });
  }
  for (const [i, id] of ["a", "b"].slice(0, count).entries()) {
    const { x, y, size } = l.controls[id], r = size / 2, tone = [2, 1][i], face = ["face.south", "face.east"][i], held = i ? input.buttons[1] > .5 : pressed || input.buttons[0] > .5;
    const given = view.buttons?.[i]?.label || "AB"[i], label = shapes ? SHAPE_OF[given] || given : given, p = circle(x, y, r);
    drop(ctx, circle(x, y, r + 8 * s), 7, held ? 2 : 5, "#0005"); fill(ctx, circle(x, y, r + 10 * s), "#827b80"); fill(ctx, circle(x, y, r + 8 * s), "#56515a");
    fill(ctx, p, t.buttons[tone]); inner(ctx, p, 0, 0, 3, "#ffffff40"); ctx.save(); ctx.clip(p); ctx.strokeStyle = t.buttonRims?.[tone] || t.dpad; ctx.lineWidth = 4; ctx.stroke(p); ctx.restore();
    if (held) paintHeld(ctx, p, 4);
    if (isShape(label)) paintFaceShape(ctx, label, [x, y], r, t.labels[tone]);
    else text(ctx, label, x, y, Math.max(10, (label.length > 8 ? 14 : label.length > 4 ? 20 : label.length > 1 ? 22 : 32) * s), t.labels[tone], { weight: 700, maxWidth: size - 4 - 12 * s });
    targets.push({ id: face, label, center: [x, y] });
  }
  if (!l.landscape && H - d.y - d.height >= 72) {
    ctx.save(); for (const [y, alpha] of [[H - 58, .83], [H - 51, 1], [H - 44, .83]]) { ctx.globalAlpha = alpha; ctx.fillStyle = "#f2eae344"; ctx.fillRect(57 * s, y, W - 114 * s, 1); ctx.fillStyle = "#77716b40"; ctx.fillRect(57 * s, y + 1, W - 114 * s, 1); } ctx.restore();
  }
  text(ctx, "CONTROLLER+", l.landscape ? d.x + d.width / 2 : W / 2, H - 17, 9, t.print, { pixel: true, weight: 400, spacing: .5 });
  return targets;
}

const sprites = { stars: ["..X..", "..X..", "XXWXX", "..X..", "..X.."], hearts: [".XX.XX.", "XWXXXXX", "XXXXXXX", ".XXXXX.", "..XXX..", "...X..."], coins: [".OOOO.", "OYYYYO", "OYWYYO", "OYWYYO", "OYYYYO", ".OOOO."] };
export function paintPixelBurst(ctx, center, color, style, age) {
  const specs = { pixels: [12, 7, 120, 230, 620, .6, Math.PI, 0], stars: [6, 11, 90, 170, 120, .6, Math.PI, 0], hearts: [3, 15, 70, 120, -60, .9, .6, -Math.PI / 2], coins: [2, 15, 220, 280, 760, .75, .35, -Math.PI / 2] };
  const spec = specs[style]; if (!spec || age < 0 || age > spec[5]) return false;
  const [count, size, low, high, gravity, life, spread, direction] = spec;
  ctx.save(); ctx.globalAlpha = Math.min(1, (life - age) / (life * .55));
  for (let i = 0; i < count; i++) {
    const angle = direction - spread + (i + .5) / count * spread * 2, speed = low + (high - low) * ((i * .618 + .3) % 1);
    const x = center[0] + Math.cos(angle) * speed * age, y = center[1] + Math.sin(angle) * speed * age + .5 * gravity * age * age;
    if (style === "pixels") { ctx.fillStyle = shade(color, [0, .35, -.25][i % 3]); ctx.fillRect(Math.round(x), Math.round(y), size, size); }
    else { const sprite = sprites[style], unit = size / sprite[0].length; sprite.forEach((row, yy) => [...row].forEach((c, xx) => { if (c === ".") return; ctx.fillStyle = c === "W" ? "#fff6c4" : c === "O" ? "#c98a00" : c === "Y" ? "#ffd23f" : style === "hearts" ? "#ff4f8b" : shade(color, .45); ctx.fillRect(Math.round(x + xx * unit), Math.round(y + yy * unit), Math.ceil(unit), Math.ceil(unit)); })); }
  }
  ctx.restore(); return true;
}
