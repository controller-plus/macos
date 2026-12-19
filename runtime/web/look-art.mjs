import { bodyPath, circle, roundRect, fill, linear, radial, recess, rubber, text, shade, paintEffects } from "../sdk/web/gamepad-paint.mjs";
import { faceKey } from "../sdk/web/wheel-flight-paint.mjs";
import { remoteLayout } from "./look-remote-layout.mjs";

export { paintFinish } from "../sdk/web/gamepad-paint.mjs";

// The sculpted Remote uses the phone's packed thumb deck and generous collar clearance.
export function paintRemote(ctx, W, H, t, { hand, remoteButtons, remoteStick, view = {}, pressed = false, input = {buttons:[]}, handAccent = null, decorate = null }) {
  const count = ["off", "0"].includes(String(remoteButtons)) ? 0 : ["1", "one"].includes(String(remoteButtons)) ? 1 : 2;
  const l = remoteLayout(W, H, { hand, buttons: count || 1, stick: remoteStick }), s = l.scale;
  const p = new Path2D(`M44 3H${W-44}Q${W-3} 3 ${W-3} 48V${H*.31}C${W-3} ${H*.43} ${W-29} ${H*.47} ${W-25} ${H*.58}L${W-16} ${H*.84}C${W-12} ${H*.96} ${W-42} ${H-3} ${W-72} ${H-3}H72C42 ${H-3} 12 ${H*.96} 16 ${H*.84}L25 ${H*.58}C29 ${H*.47} 3 ${H*.43} 3 ${H*.31}V48Q3 3 44 3Z`);
  linear(ctx, p, [t.top, t.bottom], 0, 0, W * .85, H); ctx.strokeStyle = t.rim; ctx.lineWidth = 5; ctx.stroke(p);
  if(handAccent){ctx.save();ctx.clip(p);ctx.fillStyle=handAccent;ctx.globalAlpha=.7;ctx.fillRect(hand==="left"?0:W*.6,H*.55,W*.4,H*.45);ctx.restore();}
  if(decorate){ctx.save();ctx.clip(p);decorate(ctx,p,l);ctx.restore();}
  const glass = (r, lines, font = 15) => { const { x, y, width: w, height: h } = r; linear(ctx, roundRect(x, y, w, h, 14), [shade(t.bezel, .2), t.bezel], 0, y, 0, y + h); fill(ctx, roundRect(x + 8, y + 8, w - 16, h - 16, 6), t.lcd); lines.forEach((line, i) => text(ctx, line, x + w / 2, y + h * (i + 1) / (lines.length + 1), font, t.ink, { pixel: true, maxWidth: w - 26 })); };
  glass({ ...l.header, x: l.header.x + (hand === "left" ? 76 : 0), width: l.header.width - 76 }, ["PREVIEW", "CONTROLLER+"], 14);
  for (const [i, label] of ["CENTER", "MENU"].entries()) { const x = hand === "left" ? l.header.x : l.header.x + l.header.width - 60, y = l.header.y + i * (l.header.height + 12) / 2, h = (l.header.height - 12) / 2; rubber(ctx, roundRect(x, y, 60, h, 12), { rubber: "#49434f" }, y, h, i===0?!!input.center:!!input.menu); text(ctx, label, x + 30, y + h / 2, 11, "#fff", { pixel: true }); }
  glass(l.status, ["TOUCH AIM", "DRAG ON THE AIM GLASS"], 14);
  const aim = l.aim; linear(ctx, roundRect(aim.x, aim.y, aim.width, aim.height, 14), ["#485047", "#202925"], 0, aim.y, 0, aim.y + aim.height);
  text(ctx, "+", aim.x + aim.width / 2, aim.y + aim.height / 2, 25, "#b1c19a99", { pixel: true });
  fill(ctx, circle(aim.x + aim.width / 2, aim.y + aim.height / 2, 5), "#d9e8b7");
  const d = l.deck; if (count || remoteStick) linear(ctx, roundRect(d.x, d.y, d.width, d.height, d.radius), t.mixed?[t.recess,t.dish]:["#dbd6cd", "#b9b2ac"], 0, d.y, 0, d.y + d.height);
  const targets = [];
  for (const [name, c] of Object.entries(l.controls)) {
    if (name === "stick") { recess(ctx, circle(c.x, c.y, c.size / 2 + 6 * s), "#302d35", c.y - c.size / 2, c.size); rubber(ctx, circle(c.x, c.y, c.size * .34), { rubber: t.mixed?t.stick:"#49434f" }, c.y - c.size / 2, c.size, input.buttons[10]>.5); targets.push({ id: "stick.left", label: "Move stick", center: [c.x, c.y] }); }
    else if (count && (name === "a" || count === 2)) { const i = name === "a" ? 0 : 1, id = ["face.south", "face.east"][i], label = view.buttons?.find(b => b.id === id)?.label || ["A", "B"][i]; recess(ctx, circle(c.x, c.y, c.size / 2 + 10 * s), "#56515a", c.y - c.size / 2, c.size); faceKey(ctx, [c.x, c.y], c.size / 2, t.buttons[i ? 1 : 2], label, t.labels[i ? 1 : 2], (i?input.buttons[1]>.5:pressed),false,t.mixed,t.buttonRims?.[i?1:2]); targets.push({ id, label, center: [c.x, c.y] }); }
  }
  text(ctx, "CONTROLLER+", W / 2, H - 17, 12, t.print, { pixel: true });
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
