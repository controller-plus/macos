// Drawn surfaces (src/surface.mjs) painted as hardware, with the same modelling kit as the pad:
// moulded shell, recessed bays, rubber keys, LCD glass with pixel type. Nothing here looks like a
// web page: no headers, no form fields, no scrolling. Everything is in design units.
import { paintPlastic, paintFinish, paintEffects, shade, circle, roundRect, fill, linear, radial, shadow, inner, drop, recess, rubber, isLight as light } from "./gamepad-paint.mjs";
import { mix } from "./finish-catalogue.mjs";
import { contrast } from "./look-mix.mjs";
import { keyTray, surfaceBody } from "../src/surface.mjs";
import { fitWrappedText } from "./surface-layout.mjs";

const TAU = Math.PI * 2;
const PAPER = "#f4ecd9", PAPER_EDGE = "#e3d6bb";
const PIXEL = 'Pixel, ui-monospace, "SF Mono", monospace';
const ROUND = '"Arial Rounded MT Bold", ui-rounded, system-ui, sans-serif';

/** Text in the LCD's pixel type or the keys' rounded type, aligned left, centre or right. */
export function label(ctx, word, x, y, size, color, { align = "center", pixel = false, maxWidth, deboss = false, weight = 800 } = {}) {
  if (!word) return 0;
  ctx.font = `${weight} ${size}px ${pixel ? PIXEL : ROUND}`;
  const m = ctx.measureText(word);
  const width = m.width, squeeze = maxWidth && width > maxWidth ? maxWidth / width : 1;
  const shown = width * squeeze, dy = ((m.actualBoundingBoxAscent || size * 0.75) - (m.actualBoundingBoxDescent || 0)) / 2;
  const x0 = align === "left" ? x : align === "right" ? x - shown : x - shown / 2;
  ctx.save();
  ctx.translate(x0, y + dy);
  ctx.scale(squeeze, 1);
  if (deboss) { ctx.fillStyle = "#ffffff55"; ctx.fillText(word, 0, 1.2); }
  ctx.fillStyle = color;
  ctx.fillText(word, 0, 0);
  ctx.restore();
  return shown;
}

const wordWidth = (ctx, word, size, pixel = false) => { ctx.font = `800 ${size}px ${pixel ? PIXEL : ROUND}`; return ctx.measureText(word).width; };

/** The largest size (down to `min`) at which `word` fits `width`. */
export function fitSize(ctx, word, width, size, min = 8, pixel = true) {
  for (let s = size; s > min; s -= 1) {
    ctx.font = `800 ${s}px ${pixel ? PIXEL : ROUND}`;
    if (ctx.measureText(word).width <= width) return s;
  }
  return min;
}

/** `least`: the size a long word goes down to before its letters are made narrower. */
export function paintWrappedLabel(ctx, word, rect, size, color, { pixel = false, maxLines = Infinity, align = "center", deboss = false, breakWords = false, least } = {}) {
  const [x,y,w,h] = rect;
  const fitted = fitWrappedText(word,w,h,size,(text,s) => wordWidth(ctx,text,s,pixel),{maxLines,breakWords,least});
  ctx.save(); ctx.translate(x + (align === "left" ? 0 : w / 2),y + (h - fitted.height) / 2); ctx.scale(fitted.scaleX,1);
  fitted.lines.forEach((line,i) => label(ctx,line,0,fitted.lineHeight*(i+.5),fitted.size,color,{pixel,align,deboss}));
  ctx.restore(); return fitted;
}

// ---------------------------------------------------------------------------------------------
// The static layer: shell, bays, bezels and trays. Painted once per layout.

/** Geometry the LCD needs: glass, the gear key beside it, the turn lamp. */
export function lcdGeometry(rect, withMenu = true, quickKey = null) {
  const [x,y,w,h] = rect, strip = w >= h*1.6;
  const targetSize = quickKey?.minimum || 44;
  const gear = !withMenu ? 0 : quickKey ? Math.max(58,targetSize+8) : strip ? Math.min(58,Math.max(44,h*.62)) : Math.min(58,Math.max(44,w*.3));
  // A low strip keeps a thinner frame above and below, so its words can be large.
  const edge = strip && h < 96 ? 8 : 12;
  const glass = strip || quickKey ? [x+12,y+edge,w-24-gear,h-edge*2] : [x+12,y+12,w-24,h-24-gear];
  const cx=x+w-12-gear/2+4;
  const menu = quickKey ? [cx,y+h/2-targetSize/2] : strip ? [cx,y+h/2] : [x+w/2,y+h-12-gear/2+4];
  return {strip,glass,menu,targetSize,quick:withMenu&&quickKey?[cx,y+h/2+targetSize/2]:null,menuRadius:quickKey?Math.min(16,targetSize*.32):Math.min(19,gear*.34)};
}

/** The well a part sits in. */
function bay({ node, rect }) {
  const [x, y, w, h] = rect;
  if (node.type === "keys") { const tray = keyTray(node, rect); return roundRect(...tray, node.shape === "round" ? Math.min(30, tray[2] / 2) : 22); }
  if (node.type === "canvas") return roundRect(x - 10, y - 10, w + 20, h + 20, 22);
  return roundRect(x, y, w, h, { lcd: 18, trackpad: 24 }[node.type] ?? 22);
}

export function paintSurfaceShell(ctx, layout, fit, t, skin, time=null) {
  const [W, H] = fit.size;
  const outline = surfaceOutline(fit);
  // The gamepad's own body: the finish with its pattern, light and grain. Only the wells stay plain.
  ctx.save(); ctx.clip(outline);
  const body={width:W,height:H,screen:fit,outline};
  paintPlastic(ctx, body, t, t.bodyId||skin);
  for(const part of layout.parts){const mask=new Path2D();mask.rect(0,0,W,H);mask.addPath(bay(part));ctx.clip(mask,'evenodd');}
  paintFinish(ctx,body,t,t.bodyId||skin);if(time!==null)paintEffects(ctx,body,t,t.bodyId||skin,time);
  ctx.restore();
  for (const part of layout.parts) {
    const { node, rect } = part, [x, y, w, h] = rect;
    if (node.type === "lcd") {
      const { glass } = lcdGeometry(rect, !!part.menu, node.quick);
      const bezel = bay(part);
      linear(ctx, bezel, [shade(t.bezel, 0.25), t.bezel, shade(t.bezel, -0.25)], 0, y, 0, y + h);
      inner(ctx, bezel, 4, 0, 3, "#0009");
      const g = roundRect(...glass, 7);
      ctx.fillStyle = t.lcd; ctx.fill(g);
      inner(ctx, g, 5, 0, 2, "#000a");
    } else if (node.type === "keys") {
      const [, ty, , th] = keyTray(node, rect);
      recess(ctx, bay(part), t.recess, ty, th, 1);
    } else if (node.type === "keyboard") {
      recess(ctx, bay(part), t.recess, y, h, 1);
    } else if (node.type === "trackpad") {
      // A glass trackpad set into the shell: dark, faintly lit from above, with a fine edge.
      recess(ctx, bay(part), shade(t.recess, -0.1), y, h, 1.2);
      const pad = roundRect(x + 10, y + 10, w - 20, h - 20, 16);
      linear(ctx, pad, ["#2a2d36", "#1b1d24", "#15171d"], 0, y, 0, y + h);
      radial(ctx, pad, ["#ffffff14", "#ffffff00"], x + w / 2, y + h * 0.15, Math.max(w, h) * 0.6);
      inner(ctx, pad, 6, 0, 3, "#000a"); inner(ctx, pad, 2, 0, -1, "#ffffff1f");
      ctx.save(); ctx.clip(pad); ctx.fillStyle = "#ffffff0d";
      for (let gx = x + 34; gx < x + w - 20; gx += 24) for (let gy = y + 34; gy < y + h - 20; gy += 24) ctx.fillRect(gx, gy, 1.6, 1.6);
      ctx.restore();
    } else if (node.type === "canvas") {
      // A deep bay with a sheet of paper in it.
      recess(ctx, bay(part), shade(t.recess, -0.12), y - 10, h + 20, 1.3);
      const sheet = roundRect(x, y, w, h, 10);
      drop(ctx, sheet, 6, 3, "#0006");
      linear(ctx, sheet, [shade(PAPER, 0.03), PAPER, shade(PAPER, -0.04)], 0, y, 0, y + h);
      ctx.save();
      ctx.clip(sheet);
      let seed = 11;
      const next = (n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed % 10000) / 10000 * n; };
      for (let i = 0; i < (w * h) / 60; i++) { ctx.fillStyle = i % 2 ? "#ffffff30" : "#8a6d3a12"; ctx.fillRect(x + next(w), y + next(h), 1.2, 1.2); }
      ctx.restore();
      inner(ctx, sheet, 6, 0, 2, "#5a46262e");
      ctx.strokeStyle = PAPER_EDGE; ctx.lineWidth = 1; ctx.stroke(sheet);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Keys.

function glyph(ctx, icon, cx, cy, s, color) {
  ctx.save();
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = Math.max(2, s * 0.16); ctx.lineCap = "round"; ctx.lineJoin = "round";
  const p = new Path2D();
  if (icon === "undo") {
    p.arc(cx + s * 0.08, cy + s * 0.08, s * 0.42, Math.PI * 1.05, Math.PI * 0.3, false);
    ctx.stroke(p);
    const head = new Path2D(), ax = cx + s * 0.08 + Math.cos(Math.PI * 1.05) * s * 0.42, ay = cy + s * 0.08 + Math.sin(Math.PI * 1.05) * s * 0.42;
    head.moveTo(ax - s * 0.2, ay - s * 0.02); head.lineTo(ax + s * 0.02, ay + s * 0.22); head.lineTo(ax + s * 0.16, ay - s * 0.12); head.closePath();
    ctx.fill(head);
  } else if (icon === "clear" || icon === "cross") {
    p.moveTo(cx - s * 0.36, cy - s * 0.36); p.lineTo(cx + s * 0.36, cy + s * 0.36);
    p.moveTo(cx + s * 0.36, cy - s * 0.36); p.lineTo(cx - s * 0.36, cy + s * 0.36);
    ctx.stroke(p);
  } else if (icon === "check") {
    p.moveTo(cx - s * 0.4, cy); p.lineTo(cx - s * 0.1, cy + s * 0.32); p.lineTo(cx + s * 0.42, cy - s * 0.34);
    ctx.stroke(p);
  } else if (icon === "back" || icon === "left" || icon === "next" || icon === "right" || icon === "up" || icon === "down") {
    const a = { back: Math.PI, left: Math.PI, next: 0, right: 0, up: -Math.PI / 2, down: Math.PI / 2 }[icon];
    ctx.translate(cx, cy); ctx.rotate(a);
    p.moveTo(-s * 0.2, -s * 0.36); p.lineTo(s * 0.22, 0); p.lineTo(-s * 0.2, s * 0.36);
    ctx.stroke(p);
  } else if (icon === "dot") {
    p.arc(cx, cy, s * 0.5, 0, TAU); ctx.fill(p);
  } else if (icon === "play") {
    p.moveTo(cx - s * 0.26, cy - s * 0.36); p.lineTo(cx + s * 0.38, cy); p.lineTo(cx - s * 0.26, cy + s * 0.36); p.closePath(); ctx.fill(p);
  } else if (icon === "delete") {
    p.moveTo(cx - s * 0.5, cy); p.lineTo(cx - s * 0.2, cy - s * 0.34); p.lineTo(cx + s * 0.5, cy - s * 0.34); p.lineTo(cx + s * 0.5, cy + s * 0.34); p.lineTo(cx - s * 0.2, cy + s * 0.34); p.closePath();
    ctx.lineWidth = Math.max(1.6, s * 0.12); ctx.stroke(p);
    const x = new Path2D(); x.moveTo(cx - s * 0.02, cy - s * 0.14); x.lineTo(cx + s * 0.26, cy + s * 0.14); x.moveTo(cx + s * 0.26, cy - s * 0.14); x.lineTo(cx - s * 0.02, cy + s * 0.14);
    ctx.stroke(x);
  } else if (icon === "shift") {
    p.moveTo(cx, cy - s * 0.42); p.lineTo(cx + s * 0.4, cy + s * 0.02); p.lineTo(cx + s * 0.18, cy + s * 0.02); p.lineTo(cx + s * 0.18, cy + s * 0.38); p.lineTo(cx - s * 0.18, cy + s * 0.38); p.lineTo(cx - s * 0.18, cy + s * 0.02); p.lineTo(cx - s * 0.4, cy + s * 0.02); p.closePath();
    ctx.lineWidth = Math.max(1.6, s * 0.11); ctx.stroke(p);
  } else if (icon === "globe") {
    ctx.lineWidth = Math.max(1.4, s * 0.09);
    p.arc(cx, cy, s * 0.4, 0, TAU); p.moveTo(cx - s * 0.4, cy); p.lineTo(cx + s * 0.4, cy);
    ctx.stroke(p);
    const m = new Path2D(); m.ellipse(cx, cy, s * 0.17, s * 0.4, 0, 0, TAU); ctx.stroke(m);
  } else if (icon === "pause") {
    ctx.fillRect(cx - s * 0.3, cy - s * 0.34, s * 0.2, s * 0.68); ctx.fillRect(cx + s * 0.1, cy - s * 0.34, s * 0.2, s * 0.68);
  } else if (icon === "mic" || icon === "mic-off") {
    // A capsule microphone on a stand; crossed out when off.
    ctx.lineWidth = Math.max(1.8, s * 0.1);
    const cap = new Path2D(); cap.roundRect?.(cx - s * 0.16, cy - s * 0.46, s * 0.32, s * 0.56, s * 0.16); ctx.fill(cap);
    p.arc(cx, cy - s * 0.12, s * 0.3, 0.15 * Math.PI, 0.85 * Math.PI); p.moveTo(cx, cy + s * 0.18); p.lineTo(cx, cy + s * 0.36); p.moveTo(cx - s * 0.18, cy + s * 0.38); p.lineTo(cx + s * 0.18, cy + s * 0.38);
    ctx.stroke(p);
    if (icon === "mic-off") { const x = new Path2D(); x.moveTo(cx - s * 0.42, cy - s * 0.42); x.lineTo(cx + s * 0.42, cy + s * 0.42); ctx.strokeStyle = "#ff5a5a"; ctx.lineWidth = Math.max(2.4, s * 0.13); ctx.stroke(x); }
  } else if (icon === "speaker" || icon === "speaker-off" || icon === "volume-up" || icon === "volume-down") {
    const body = new Path2D();
    body.moveTo(cx - s * 0.46, cy - s * 0.14); body.lineTo(cx - s * 0.24, cy - s * 0.14); body.lineTo(cx, cy - s * 0.38); body.lineTo(cx, cy + s * 0.38); body.lineTo(cx - s * 0.24, cy + s * 0.14); body.lineTo(cx - s * 0.46, cy + s * 0.14); body.closePath();
    ctx.fill(body); ctx.lineWidth = Math.max(1.8, s * 0.09);
    if (icon === "speaker-off") { p.moveTo(cx + s * 0.14, cy - s * 0.16); p.lineTo(cx + s * 0.46, cy + s * 0.16); p.moveTo(cx + s * 0.46, cy - s * 0.16); p.lineTo(cx + s * 0.14, cy + s * 0.16); }
    else if (icon === "volume-up" || icon === "volume-down") { p.moveTo(cx + s * 0.16, cy); p.lineTo(cx + s * 0.48, cy); if (icon === "volume-up") { p.moveTo(cx + s * 0.32, cy - s * 0.16); p.lineTo(cx + s * 0.32, cy + s * 0.16); } }
    else { p.arc(cx + s * 0.04, cy, s * 0.22, -0.3 * Math.PI, 0.3 * Math.PI); p.moveTo(cx + s * 0.04 + Math.cos(-0.3 * Math.PI) * s * 0.38, cy + Math.sin(-0.3 * Math.PI) * s * 0.38); p.arc(cx + s * 0.04, cy, s * 0.38, -0.3 * Math.PI, 0.3 * Math.PI); }
    ctx.stroke(p);
  } else if (icon === "plus" || icon === "minus") {
    p.moveTo(cx - s * 0.36, cy); p.lineTo(cx + s * 0.36, cy); if (icon === "plus") { p.moveTo(cx, cy - s * 0.36); p.lineTo(cx, cy + s * 0.36); }
    ctx.stroke(p);
  } else if (icon === "skip-next" || icon === "skip-prev") {
    ctx.translate(cx, cy); if (icon === "skip-prev") ctx.scale(-1, 1);
    const tri = new Path2D(); tri.moveTo(-s * 0.4, -s * 0.32); tri.lineTo(s * 0.12, 0); tri.lineTo(-s * 0.4, s * 0.32); tri.closePath(); ctx.fill(tri);
    ctx.fillRect(s * 0.18, -s * 0.32, s * 0.14, s * 0.64);
  } else if (icon === "refresh") {
    ctx.lineWidth = Math.max(1.8, s * 0.11);
    p.arc(cx, cy, s * 0.34, -0.15 * Math.PI, 1.5 * Math.PI); ctx.stroke(p);
    const head = new Path2D(), ax = cx + Math.cos(-0.15 * Math.PI) * s * 0.34, ay = cy + Math.sin(-0.15 * Math.PI) * s * 0.34;
    head.moveTo(ax - s * 0.06, ay - s * 0.26); head.lineTo(ax + s * 0.16, ay + s * 0.04); head.lineTo(ax - s * 0.2, ay + s * 0.04); head.closePath(); ctx.fill(head);
  } else if (icon === "gamepad") {
    const body = new Path2D(); body.roundRect?.(cx - s * 0.48, cy - s * 0.24, s * 0.96, s * 0.5, s * 0.24); ctx.lineWidth = Math.max(1.8, s * 0.09); ctx.stroke(body);
    p.moveTo(cx - s * 0.3, cy); p.lineTo(cx - s * 0.1, cy); p.moveTo(cx - s * 0.2, cy - s * 0.1); p.lineTo(cx - s * 0.2, cy + s * 0.1); ctx.stroke(p);
    for (const [dx, dy] of [[0.2, -0.06], [0.32, 0.06]]) { const b = new Path2D(); b.arc(cx + s * dx, cy + s * dy, s * 0.055, 0, TAU); ctx.fill(b); }
  } else if (icon === "keyboard" || icon === "trackpad") {
    const body = new Path2D();body.roundRect(cx-s*.48,cy-s*.34,s*.96,s*.68,s*.09);ctx.stroke(body);
    if(icon==="keyboard") {for(let row=0;row<2;row++)for(let col=0;col<4;col++)ctx.fillRect(cx+s*(-.34+col*.21),cy+s*(-.21+row*.22),s*.12,s*.1);ctx.fillRect(cx-s*.25,cy+s*.2,s*.5,s*.07);}
    else {p.moveTo(cx-s*.43,cy+s*.12);p.lineTo(cx+s*.43,cy+s*.12);p.moveTo(cx,cy+s*.12);p.lineTo(cx,cy+s*.32);ctx.stroke(p);}
  } else if (icon === "tab" || icon === "home") {
    ctx.lineWidth = Math.max(1.6, s * 0.09);
    if (icon === "tab") { const r = new Path2D(); r.roundRect?.(cx - s * 0.44, cy - s * 0.3, s * 0.88, s * 0.62, s * 0.08); ctx.stroke(r); p.moveTo(cx - s * 0.44, cy - s * 0.12); p.lineTo(cx + s * 0.44, cy - s * 0.12); ctx.stroke(p); }
    else { p.moveTo(cx - s * 0.42, cy - s * 0.02); p.lineTo(cx, cy - s * 0.4); p.lineTo(cx + s * 0.42, cy - s * 0.02); p.moveTo(cx - s * 0.28, cy - s * 0.12); p.lineTo(cx - s * 0.28, cy + s * 0.36); p.lineTo(cx + s * 0.28, cy + s * 0.36); p.lineTo(cx + s * 0.28, cy - s * 0.12); ctx.stroke(p); }
  } else if (icon === "camera") {
    const r = new Path2D(); r.roundRect?.(cx - s * 0.46, cy - s * 0.24, s * 0.6, s * 0.48, s * 0.08); ctx.fill(r);
    const lens = new Path2D(); lens.moveTo(cx + s * 0.18, cy - s * 0.08); lens.lineTo(cx + s * 0.46, cy - s * 0.24); lens.lineTo(cx + s * 0.46, cy + s * 0.24); lens.lineTo(cx + s * 0.18, cy + s * 0.08); lens.closePath(); ctx.fill(lens);
  } else if (icon === "chat") {
    const r = new Path2D(); r.roundRect?.(cx - s * 0.44, cy - s * 0.34, s * 0.88, s * 0.56, s * 0.14); ctx.fill(r);
    const tail = new Path2D(); tail.moveTo(cx - s * 0.2, cy + s * 0.2); tail.lineTo(cx - s * 0.3, cy + s * 0.42); tail.lineTo(cx, cy + s * 0.2); tail.closePath(); ctx.fill(tail);
  } else if (icon === "star") {
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? s * 0.2 : s * 0.46; i ? p.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r) : p.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); }
    p.closePath(); ctx.fill(p);
  } else if (icon === "heart") {
    p.moveTo(cx, cy + s * 0.38); p.bezierCurveTo(cx - s * 0.6, cy - s * 0.02, cx - s * 0.3, cy - s * 0.52, cx, cy - s * 0.18); p.bezierCurveTo(cx + s * 0.3, cy - s * 0.52, cx + s * 0.6, cy - s * 0.02, cx, cy + s * 0.38); ctx.fill(p);
  } else if (icon === "lock") {
    const r = new Path2D(); r.roundRect?.(cx - s * 0.32, cy - s * 0.06, s * 0.64, s * 0.46, s * 0.08); ctx.fill(r);
    ctx.lineWidth = Math.max(1.8, s * 0.1); p.arc(cx, cy - s * 0.08, s * 0.22, Math.PI, 0); ctx.stroke(p);
  } else if (icon === "bell") {
    p.moveTo(cx - s * 0.36, cy + s * 0.22); p.quadraticCurveTo(cx - s * 0.3, cy - s * 0.4, cx, cy - s * 0.4); p.quadraticCurveTo(cx + s * 0.3, cy - s * 0.4, cx + s * 0.36, cy + s * 0.22); p.closePath(); ctx.fill(p);
    const c = new Path2D(); c.arc(cx, cy + s * 0.32, s * 0.08, 0, TAU); ctx.fill(c);
  } else if (icon === "eye") {
    p.moveTo(cx - s * 0.48, cy); p.quadraticCurveTo(cx, cy - s * 0.42, cx + s * 0.48, cy); p.quadraticCurveTo(cx, cy + s * 0.42, cx - s * 0.48, cy); ctx.lineWidth = Math.max(1.8, s * 0.09); ctx.stroke(p);
    const pupil = new Path2D(); pupil.arc(cx, cy, s * 0.14, 0, TAU); ctx.fill(pupil);
  } else if (NEW_GLYPHS[icon]) {
    // surface-icons-2: the pictures a deck's shortcuts need (see docs/sdk-surface.md, Icons).
    ctx.lineWidth = Math.max(1.8, s * 0.1);
    NEW_GLYPHS[icon](ctx, cx, cy, s, p);
  }
  ctx.restore();
}

// The pictures phones that announce surface-icons-2 draw (the globe is drawn above, with the
// keyboard's). Units are the glyph size `s` around its centre; strokes are 0.1 s wide with round
// ends, like the icons above.
const rr = (x, y, w, h, r) => { const q = new Path2D(); q.roundRect(x, y, w, h, r); return q; };
const NEW_GLYPHS = {
  search(ctx, cx, cy, s, p) { p.arc(cx - s * 0.08, cy - s * 0.08, s * 0.28, 0, TAU); ctx.stroke(p); const h = new Path2D(); h.moveTo(cx + s * 0.13, cy + s * 0.13); h.lineTo(cx + s * 0.4, cy + s * 0.4); ctx.lineWidth = Math.max(2.2, s * 0.15); ctx.stroke(h); },
  screenshot(ctx, cx, cy, s, p) {
    const e = s * 0.4, l = s * 0.17;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { p.moveTo(cx + sx * e, cy + sy * (e - l)); p.lineTo(cx + sx * e, cy + sy * e); p.lineTo(cx + sx * (e - l), cy + sy * e); }
    ctx.stroke(p); const d = new Path2D(); d.arc(cx, cy, s * 0.12, 0, TAU); ctx.fill(d);
  },
  copy(ctx, cx, cy, s, p) { p.moveTo(cx - s * 0.36, cy + s * 0.26); p.lineTo(cx - s * 0.36, cy - s * 0.4); p.lineTo(cx + s * 0.16, cy - s * 0.4); p.lineTo(cx + s * 0.16, cy - s * 0.24); ctx.stroke(p); ctx.stroke(rr(cx - s * 0.18, cy - s * 0.14, s * 0.54, s * 0.58, s * 0.07)); },
  paste(ctx, cx, cy, s) { ctx.stroke(rr(cx - s * 0.32, cy - s * 0.32, s * 0.64, s * 0.76, s * 0.08)); ctx.fill(rr(cx - s * 0.17, cy - s * 0.45, s * 0.34, s * 0.2, s * 0.06)); },
  cut(ctx, cx, cy, s, p) {
    for (const x of [-0.2, 0.2]) { const c = new Path2D(); c.arc(cx + s * x, cy + s * 0.26, s * 0.13, 0, TAU); ctx.stroke(c); }
    p.moveTo(cx - s * 0.12, cy + s * 0.14); p.lineTo(cx + s * 0.26, cy - s * 0.42); p.moveTo(cx + s * 0.12, cy + s * 0.14); p.lineTo(cx - s * 0.26, cy - s * 0.42); ctx.stroke(p);
  },
  save(ctx, cx, cy, s) { ctx.stroke(rr(cx - s * 0.4, cy - s * 0.4, s * 0.8, s * 0.8, s * 0.1)); ctx.fill(rr(cx - s * 0.2, cy - s * 0.4, s * 0.34, s * 0.24, s * 0.03)); ctx.fill(rr(cx - s * 0.24, cy + s * 0.08, s * 0.48, s * 0.24, s * 0.04)); },
  folder(ctx, cx, cy, s, p) { p.moveTo(cx - s * 0.44, cy - s * 0.3); p.lineTo(cx - s * 0.12, cy - s * 0.3); p.lineTo(cx - s * 0.02, cy - s * 0.18); p.lineTo(cx + s * 0.44, cy - s * 0.18); p.lineTo(cx + s * 0.44, cy + s * 0.34); p.lineTo(cx - s * 0.44, cy + s * 0.34); p.closePath(); ctx.fill(p); },
  windows(ctx, cx, cy, s) { for (const [x, y] of [[-0.44, -0.34], [0.06, -0.34], [-0.44, 0.06], [0.06, 0.06]]) ctx.fill(rr(cx + s * x, cy + s * y, s * 0.38, s * 0.28, s * 0.05)); },
  desktop(ctx, cx, cy, s, p) { ctx.stroke(rr(cx - s * 0.44, cy - s * 0.36, s * 0.88, s * 0.56, s * 0.06)); p.moveTo(cx, cy + s * 0.2); p.lineTo(cx, cy + s * 0.36); p.moveTo(cx - s * 0.2, cy + s * 0.38); p.lineTo(cx + s * 0.2, cy + s * 0.38); ctx.stroke(p); },
  code(ctx, cx, cy, s, p) { p.moveTo(cx - s * 0.16, cy - s * 0.28); p.lineTo(cx - s * 0.44, cy); p.lineTo(cx - s * 0.16, cy + s * 0.28); p.moveTo(cx + s * 0.16, cy - s * 0.28); p.lineTo(cx + s * 0.44, cy); p.lineTo(cx + s * 0.16, cy + s * 0.28); p.moveTo(cx + s * 0.07, cy - s * 0.36); p.lineTo(cx - s * 0.07, cy + s * 0.36); ctx.stroke(p); },
  slides(ctx, cx, cy, s, p) { ctx.stroke(rr(cx - s * 0.44, cy - s * 0.38, s * 0.88, s * 0.56, s * 0.05)); p.moveTo(cx, cy + s * 0.18); p.lineTo(cx, cy + s * 0.42); ctx.stroke(p); const t = new Path2D(); t.moveTo(cx - s * 0.08, cy - s * 0.22); t.lineTo(cx + s * 0.14, cy - s * 0.1); t.lineTo(cx - s * 0.08, cy + s * 0.02); t.closePath(); ctx.fill(t); },
  hand(ctx, cx, cy, s) {
    ctx.fill(rr(cx - s * 0.26, cy - s * 0.04, s * 0.5, s * 0.46, s * 0.17));
    for (const [x, top] of [[-0.25, -0.24], [-0.12, -0.38], [0.01, -0.42], [0.14, -0.34]]) ctx.fill(rr(cx + s * x, cy + s * top, s * 0.11, s * (0.12 - top), s * 0.055));
    ctx.save(); ctx.translate(cx - s * 0.24, cy + s * 0.14); ctx.rotate(-0.7); ctx.fill(rr(-s * 0.32, -s * 0.06, s * 0.32, s * 0.12, s * 0.06)); ctx.restore();
  },
  share(ctx, cx, cy, s, p) { ctx.stroke(rr(cx - s * 0.44, cy - s * 0.32, s * 0.88, s * 0.62, s * 0.07)); p.moveTo(cx, cy + s * 0.16); p.lineTo(cx, cy - s * 0.14); p.moveTo(cx - s * 0.14, cy); p.lineTo(cx, cy - s * 0.15); p.lineTo(cx + s * 0.14, cy); ctx.stroke(p); },
  "call-end"(ctx, cx, cy, s, p) {
    p.moveTo(cx - s * 0.4, cy + s * 0.06); p.quadraticCurveTo(cx, cy - s * 0.3, cx + s * 0.4, cy + s * 0.06); ctx.lineWidth = Math.max(2.4, s * 0.16); ctx.stroke(p);
    for (const side of [-1, 1]) { ctx.save(); ctx.translate(cx + side * s * 0.38, cy + s * 0.1); ctx.rotate(side * 0.5); ctx.fill(rr(-s * 0.1, -s * 0.05, s * 0.2, s * 0.17, s * 0.05)); ctx.restore(); }
  },
  settings(ctx, cx, cy, s, p) {
    for (let i = 0; i < 16; i++) { const a = (i * Math.PI) / 8 - Math.PI / 2, r = s * (i % 2 ? 0.3 : 0.44); for (const o of [-0.36, 0.36]) { const x = cx + Math.cos(a + (Math.PI / 8) * o) * r, y = cy + Math.sin(a + (Math.PI / 8) * o) * r; if (!i && o < 0) p.moveTo(x, y); else p.lineTo(x, y); } }
    p.closePath(); p.arc(cx, cy, s * 0.14, 0, TAU); ctx.fill(p, "evenodd");
  },
  trash(ctx, cx, cy, s, p) { p.moveTo(cx - s * 0.38, cy - s * 0.28); p.lineTo(cx + s * 0.38, cy - s * 0.28); p.moveTo(cx - s * 0.12, cy - s * 0.28); p.lineTo(cx - s * 0.1, cy - s * 0.4); p.lineTo(cx + s * 0.1, cy - s * 0.4); p.lineTo(cx + s * 0.12, cy - s * 0.28); p.moveTo(cx - s * 0.28, cy - s * 0.18); p.lineTo(cx - s * 0.22, cy + s * 0.42); p.lineTo(cx + s * 0.22, cy + s * 0.42); p.lineTo(cx + s * 0.28, cy - s * 0.18); ctx.stroke(p); },
  music(ctx, cx, cy, s, p) { p.moveTo(cx - s * 0.16, cy + s * 0.22); p.lineTo(cx - s * 0.16, cy - s * 0.3); p.lineTo(cx + s * 0.3, cy - s * 0.4); p.lineTo(cx + s * 0.3, cy + s * 0.14); ctx.stroke(p); for (const [x, y] of [[-0.27, 0.25], [0.19, 0.17]]) { const h = new Path2D(); h.ellipse(cx + s * x, cy + s * y, s * 0.14, s * 0.1, -0.35, 0, TAU); ctx.fill(h); } },
};

/** A picture's colour on a key of `ground`: its own, made lighter on a dark key and darker on a light
 * one until it can be seen. A colour that cannot, such as white on a white key, becomes the `ink`. */
export function legible(color, ground, ink) {
  const bright = light(ground);
  for (let step = bright ? 0 : 1; step <= 5; step++) {
    const mixed = mix(color, bright ? "#000000" : "#ffffff", step * .12);
    if (contrast(mixed, ground) >= 3) return mixed;
  }
  return ink;
}

/** One size for all names of a grid whose keys have pictures (`grid` is keyGrid's result): the largest
 * at which each fits its key on one line. Pass it to paintKey as `labelSize`. */
export function gridLabel(ctx, grid) {
  let size = 19;
  for (const { key, rect } of grid) if (key.label && key.icon)
    while (size > 12 && wordWidth(ctx, key.label.toUpperCase(), size) > rect[2] - 16) size -= .5;
  return size;
}

/** A deck's key: dark rubber, like the D-pad. Its picture says the kind in colour, and the whole key
 * lights up while what it stands for is on, so colour always means something. */
function paintDeckKey(ctx, key, [x, y, w, h], t, pressed, selected, labelSize) {
  const lit = key.color, rubberColor = t.dpad, cx = x + w / 2, cap = roundRect(x, y, w, h, Math.min(16, Math.min(w, h) * .17));
  const ink = selected ? (light(lit) ? "#1d1a24" : "#ffffff") : light(rubberColor) ? "#26232c" : "#f3efe6";
  if (selected) { ctx.save(); shadow(ctx, 16, 0, 0, lit); fill(ctx, cap, lit); ctx.restore(); }
  drop(ctx, cap, pressed ? 2 : 6, pressed ? 1 : 4, "#000000a6");
  if (key.disabled) fill(ctx, cap, "#000");
  ctx.translate(0, pressed ? 3 : 0);
  linear(ctx, cap, selected ? [shade(lit, .32), lit, shade(lit, -.28)] : [shade(rubberColor, pressed ? .2 : .7), shade(rubberColor, .15), shade(rubberColor, -.05)], 0, y, 0, y + h);
  inner(ctx, cap, 2.5, 0, 2, pressed ? "#ffffff1f" : "#ffffff4d"); inner(ctx, cap, 4, 0, -3, "#00000073");
  const named = !!key.label;
  if (key.icon) glyph(ctx, key.icon, cx, y + h * (named ? .37 : .5), Math.min(w * .42, h * (named ? .42 : .52)), selected ? ink : legible(lit, rubberColor, ink));
  if (named && key.icon) paintWrappedLabel(ctx, key.label.toUpperCase(), [x + 6, y + h * .64, w - 12, h * .29], labelSize, ink, { maxLines: 1 });
  else if (named) paintWrappedLabel(ctx, key.label.toUpperCase(), [x + 8, y + 8, w - 16, h - 16], Math.min(24, h * .3), ink, { maxLines: 2 });
  if (key.badge) paintBadge(ctx, key.badge.toUpperCase(), key.badgeTone, cx, y + 2, w - 14, h * .8);
}

/** One key, as rubber hardware: round (like the face buttons), square (a keycap) or a tile. */
export function paintKey(ctx, key, rect, t, { shape = "round", pressed = false, selected = false, accent = "#5ee08a", tool = null, labelSize = 16 } = {}) {
  const [x, y, w, h] = rect, cx = x + w / 2, cy = y + h / 2;
  const disabled = !!key.disabled;
  ctx.save();
  // A key that waits, such as an answer to confirm, still shows its name on a cap that has gone dark.
  if (disabled) ctx.globalAlpha = key.label ? 0.68 : 0.42;
  const cast = (path, ...shade) => { drop(ctx, path, ...shade); if (disabled) { ctx.fillStyle = "#000"; ctx.fill(path); } };
  if (shape === "screen" && disabled && !key.label && !key.icon && !key.image) {
    const well=roundRect(x+3,y+3,w-6,h-6,Math.min(14,w*.14));
    ctx.fillStyle=shade(t.rubber,-.5);ctx.fill(well);inner(ctx,well,5,0,3,"#000b");
    ctx.strokeStyle="#ffffff22";ctx.lineWidth=1;ctx.stroke(well);ctx.restore();return;
  }
  if (shape === "screen" && key.fill && key.color && !key.image) { paintDeckKey(ctx, key, rect, t, pressed, selected, labelSize); ctx.restore(); return; }
  if (shape === "round") {
    const r = Math.min(w, h) / 2;
    // A lit ring around the selected tool, like an LED collar.
    if (selected) {
      const ring = circle(cx, cy, r + 5.5);
      ctx.save(); ctx.shadowBlur = 10; ctx.shadowColor = accent; ctx.strokeStyle = accent; ctx.lineWidth = 3.2; ctx.stroke(ring); ctx.restore();
    }
    const base = shade(key.color || (tool === "width" ? t.dpad : t.rubber), pressed ? -0.24 : 0), p = circle(cx, cy, r);
    cast(p, pressed ? 2 : 7, pressed ? 1 : 5);
    ctx.translate(0, pressed ? 3 : 0);
    radial(ctx, p, [shade(base, pressed ? 0.12 : 0.35), base, shade(base, -0.3)], cx - r * 0.3, cy - r * 0.35, r * 1.45);
    inner(ctx, p, 5, 0, -3, "#00000059");
    if (pressed) inner(ctx, p, 7, 0, 5, "#0007");
    ctx.strokeStyle = shade(base, -0.45); ctx.lineWidth = 1.4; ctx.stroke(p);
    const gloss = new Path2D(); gloss.ellipse(cx, cy - r * 0.5, r * 0.6, r * 0.34, 0, 0, TAU);
    linear(ctx, gloss, [pressed ? "#ffffff38" : "#ffffff80", "#ffffff00"], 0, cy - r * 0.86, 0, cy - r * 0.14);
    const ink = light(base) ? "#2a2410" : "#ffffff";
    if (tool === "width") glyph(ctx, "dot", cx, cy, Math.max(4, Math.min(r * 0.9, (key.size || 4) * 2.2)), "#f4ecd9");
    else if (key.icon) glyph(ctx, key.icon, cx, cy, r * 0.95, ink);
    else if (key.label) paintWrappedLabel(ctx,key.label,[cx-r*.73,cy-r*.65,r*1.46,r*1.3],Math.min(32,r*.8),ink,{maxLines:2});
  } else if (shape === "screen") {
    // A small display in a rubber bezel, like a hardware deck's LCD keys. A toggle that is on
    // lights the bezel; pressing sinks the whole key.
    const bezel = roundRect(x, y, w, h, Math.min(16, w * 0.16)), inset = Math.max(5, w * 0.075);
    const glass = roundRect(x + inset, y + inset, w - inset * 2, h - inset * 2, Math.min(10, w * 0.1));
    if (selected) { ctx.save(); ctx.shadowBlur = 14; ctx.shadowColor = key.color || accent; ctx.strokeStyle = key.color || accent; ctx.lineWidth = 3.5; ctx.stroke(roundRect(x - 3, y - 3, w + 6, h + 6, Math.min(18, w * 0.18))); ctx.restore(); }
    cast(bezel, pressed ? 2 : 7, pressed ? 1 : 5, "#00000099");
    ctx.translate(0, pressed ? 3 : 0);
    linear(ctx, bezel, [shade(t.rubber, 0.25), t.rubber, shade(t.rubber, -0.25)], 0, y, 0, y + h);
    inner(ctx, bezel, 2, 0, 2, pressed ? "#ffffff14" : "#ffffff40");
    const lit = key.color || "#e9edf5";
    const gw = w - inset * 2, gh = h - inset * 2, hasLabel = !!key.label;
    let ink = lit;
    if (key.fill) {
      // A vivid keycap: the colour fills the glass, glossy, with white (or dark) art on it.
      linear(ctx, glass, [shade(lit, 0.32), lit, shade(lit, -0.32)], 0, y + inset, 0, y + h - inset);
      radial(ctx, glass, ["#ffffff55", "#ffffff00"], cx - gw * 0.2, y + inset + gh * 0.15, gw * 0.7);
      inner(ctx, glass, 3, 0, -2, "#0000004d");
      inner(ctx, glass, 2, 0, 2, "#ffffff59");
      ink = light(lit) ? "#1d1a24" : "#ffffff";
    } else {
      linear(ctx, glass, ["#1b1e27", "#0f1117"], 0, y, 0, y + h);
      radial(ctx, glass, [lit + "33", lit + "00"], cx, cy - h * 0.1, w * 0.55);
      inner(ctx, glass, 4, 0, 2, "#000c");
    }
    // Short, wide glass: the badge sits at the right end instead of across the top edge.
    const pill = key.badge ? badgeBox(ctx, key.badge.toUpperCase(), gw, gh) : null;
    const inline = !!pill && gw > gh * 1.6 && gh < pill.h * 4 && gw - (pill.w + 10) >= Math.max(24, gw * 0.45), room = inline ? pill.w + 10 : 0, gcx = cx - room / 2, cgw = gw - room;
    const glyphSize = Math.max(0, Math.min(cgw, gh) * 0.42);
    if (key.icon && glyphSize >= 4) glyph(ctx, key.icon, gcx, y + inset + gh * (hasLabel ? 0.34 : 0.5), glyphSize, ink);
    // With an icon the label is a caption; alone (a digit, a word) it fills the glass.
    // A badge across the top edge keeps the label's first line below its pill.
    const below = pill && !inline && !key.icon ? Math.max(0, pill.h * 0.55 + 2 - gh * .12) : 0;
    if (hasLabel) paintWrappedLabel(ctx,key.label.toUpperCase(),[gcx-cgw*.43,y+inset+gh*(key.icon?.60:.12)+below,cgw*.86,gh*(key.icon?.34:.76)-below],key.icon?Math.max(11,gh*.20):Math.max(10,gh*.42),ink,{pixel:false,maxLines:2});
    // Glass glare, then scanlines.
    const glare = new Path2D(); glare.moveTo(x + inset, y + inset); glare.lineTo(x + inset + gw * 0.6, y + inset); glare.lineTo(x + inset, y + inset + gh * 0.45); glare.closePath();
    ctx.save(); ctx.clip(glass); ctx.fillStyle = "#ffffff0d"; ctx.fill(glare); ctx.fillStyle = key.fill ? "#0000000d" : "#0000001a";

    ctx.restore();
    if (key.badge) paintBadge(ctx, key.badge.toUpperCase(), key.badgeTone, inline ? x + inset + gw - 5 - pill.w / 2 : cx, inline ? cy : y + inset, gw, gh);
  } else if (shape === "paddle") {
    // A long side key, moulded like the shoulders: its icon above its name, with tall names along its length.
    const radius = Math.min(w / 2, 22), p = roundRect(x, y, w, h, radius), base = shade(key.color || t.bumper, pressed ? -0.24 : -0.04);
    if (selected) { ctx.save(); ctx.shadowBlur = 10; ctx.shadowColor = accent; ctx.strokeStyle = accent; ctx.lineWidth = 3; ctx.stroke(roundRect(x - 4, y - 4, w + 8, h + 8, radius + 4)); ctx.restore(); }
    cast(p, pressed ? 2 : 7, pressed ? 1 : 5, "#00000080");
    ctx.translate(0, pressed ? 3 : 0);
    linear(ctx, p, [shade(base, 0.14), base, shade(base, -0.16)], x, 0, x + w, 0);
    inner(ctx, p, 3, 0, 2, pressed ? "#ffffff1a" : "#ffffff80"); inner(ctx, p, 5, 0, -3, "#00000033");
    const ink = key.color ? (light(base) ? "#2a2410" : "#ffffff") : t.print;
    const tall = h > w * 1.4, both = !!key.icon && !!key.label;
    // A short paddle has no room for a pill across its top edge and its name: the badge sits at the
    // right end when enough width stays for the icon and name, otherwise the name moves below the pill.
    const pill = key.badge ? badgeBox(ctx, key.badge.toUpperCase(), w - 8, Math.min(h, w)) : null;
    const short = !!pill && !tall && h < pill.h * 4;
    const inline = short && w - (pill.w + 12) >= Math.max(24, w * 0.45);
    const room = inline ? pill.w + 12 : 0, ccx = cx - room / 2, cw = w - room;
    const top = short && !inline ? pill.h * 0.55 + 2 : 0, ch = h - top, ccy = y + top + ch / 2;
    const iconSize=Math.max(0,Math.min(cw*.55,ch*.32,28)), iconY=both?y+top+(tall?Math.max(iconSize*.75+12,ch*.22):ch*.3):ccy;
    if (key.icon && iconSize >= 4) glyph(ctx, key.icon, ccx, iconY, iconSize, ink);
    if (key.label) {
      const along = tall ? (both?ch*.56:ch) : cw, across = tall ? w : (both?ch*.45:ch), labelY=both?y+top+ch*(tall?.65:.77):ccy;
      if (along > 4 && across > 4) {
        ctx.save(); ctx.translate(ccx, labelY); if (tall) ctx.rotate(-Math.PI / 2);
        paintWrappedLabel(ctx,key.label,[-along*.41,-across*.38,along*.82,across*.76],Math.min(across*.46,26),ink,{maxLines:2,deboss:!key.color});
        ctx.restore();
      }
    }
    if (key.badge) paintBadge(ctx, key.badge.toUpperCase(), key.badgeTone, inline ? x + w - 6 - pill.w / 2 : cx, inline ? cy : y + 6, w - 8, Math.min(h, w));
  } else {
    const radius = shape === "tile" ? 16 : Math.min(12, Math.min(w, h) * 0.22), p = roundRect(x, y, w, h, radius);
    if (selected) { ctx.save(); ctx.shadowBlur = 10; ctx.shadowColor = accent; ctx.strokeStyle = accent; ctx.lineWidth = 3; ctx.stroke(roundRect(x - 4, y - 4, w + 8, h + 8, radius + 4)); ctx.restore(); }
    // A coloured key is glossy, like the buttons under the thumb. It has its colour once it can be used.
    const candy = disabled ? null : key.color, base = shade(candy || t.bumper, pressed ? -0.22 : 0);
    cast(p, pressed ? 2 : 6, pressed ? 1 : 4, "#00000080");
    ctx.translate(0, pressed ? 3 : 0);
    if (candy) {
      linear(ctx, p, [shade(base, 0.3), base, shade(base, -0.26)], 0, y, 0, y + h);
      inner(ctx, p, 5, 0, -3, "#00000059");
      ctx.strokeStyle = shade(base, -0.45); ctx.lineWidth = 1.4; ctx.stroke(p);
      linear(ctx, roundRect(x + 6, y + 4, w - 12, h * 0.4, radius * 0.8), [pressed ? "#ffffff30" : "#ffffff73", "#ffffff00"], 0, y + 4, 0, y + 4 + h * 0.4);
    } else {
      linear(ctx, p, [shade(base, 0.16), base, shade(base, -0.14)], 0, y, 0, y + h);
      inner(ctx, p, 2, 0, 2, pressed ? "#ffffff1f" : "#ffffff8c");
      inner(ctx, p, 4, 0, -3, "#00000033");
    }
    const ink = candy ? (light(base) ? "#2a2410" : "#ffffff") : t.print;
    if (key.icon) glyph(ctx, key.icon, cx, cy, Math.min(w, h) * 0.5, ink);
    else if (key.label) {
      // A name stays whole, smaller if need be. Only one that is still too wide at 12 is split.
      const size = Math.min(h * 0.46, shape === "tile" ? 36 : 32), least = Math.min(size * 0.6, 12), room = w * 0.82;
      paintWrappedLabel(ctx, key.label, [x + w * 0.09, y + h * 0.12, room, h * 0.76], size, ink, { maxLines: 2, breakWords: wordWidth(ctx, key.label, least) > room, least, deboss: !key.color });
    }
  }
  ctx.restore();
}
function fitSizeRound(ctx, word, width, size) { return fitSize(ctx, word, width, size, 8, false); }
/** A live value on a key: a pill across the top edge of its glass (LIVE 1:02:11 in red). */
/** The size paintBadge gives a badge: a pill as tall as a quarter of the key (at least 12). */
function badgeBox(ctx, text, gw, gh) {
  const h = Math.max(12, gh * 0.24);
  ctx.save(); ctx.font = `800 ${h * 0.62}px ${PIXEL}`;
  const w = Math.min(gw + h * 0.4, ctx.measureText(text).width + h * 1.2);
  ctx.restore();
  return { w, h };
}
function paintBadge(ctx, text, tone, cx, top, gw, gh) {
  const h = Math.max(12, gh * 0.24), size = h * 0.62;
  ctx.font = `800 ${size}px ${PIXEL}`;
  const w = Math.min(gw + h * 0.4, ctx.measureText(text).width + h * 1.2), pill = roundRect(cx - w / 2, top - h / 2, w, h, h / 2);
  ctx.save();
  ctx.shadowColor = "#00000080"; ctx.shadowBlur = 4; ctx.shadowOffsetY = 1;
  ctx.fillStyle = tone === "alert" ? "#e5383b" : tone === "good" ? "#22b46b" : "#000000b8";
  ctx.fill(pill);
  ctx.restore();
  ctx.save(); ctx.strokeStyle = "#ffffff40"; ctx.lineWidth = 1; ctx.stroke(pill); ctx.restore();
  label(ctx, text, cx, top, size, "#ffffff", { pixel: true, maxWidth: w - h * 0.6 });
}

/** The gear key that opens the controller's menu, set into the LCD's bezel. */
export function paintMenuKey(ctx, center, r, t, down) {
  ctx.save(); ctx.translate(0, down ? 2 : 0);
  rubber(ctx, circle(...center, r), t, center[1] - r, r * 2, down);
  const gear = new Path2D();
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8 - Math.PI / 2, rr = r * (i % 2 ? 0.46 : 0.62);
    for (const offset of [-0.36, 0.36]) {
      const gx = center[0] + Math.cos(a + (Math.PI / 8) * offset) * rr, gy = center[1] + Math.sin(a + (Math.PI / 8) * offset) * rr;
      if (!i && offset < 0) gear.moveTo(gx, gy); else gear.lineTo(gx, gy);
    }
  }
  gear.closePath(); gear.addPath(circle(...center, r * 0.2));
  // Beside a one-row display, such as a deck's, the gear is small and needs the clearer ink.
  ctx.fillStyle = r < 17 ? (light(t.rubber) ? "#2a2410" : "#f4f0ff") : shade(t.print, 0.25); ctx.fill(gear, "evenodd");
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------
// The LCD.

const TONE_INK = { good: "#1d6b2a", bad: "#8a1d16", alert: "#8a5a00" };

/** An ordinary event key below MENU, in the same rubber finish. */
export function paintQuickKey(ctx, center, r, theme, icon, down) {
  ctx.save(); ctx.translate(0,down?2:0); rubber(ctx,circle(...center,r),theme,center[1]-r,r*2,down);
  glyph(ctx,icon,center[0],center[1],r*1.25,light(theme.rubber) ? "#2a2410" : "#f4f0ff");ctx.restore();
}

function segments(ctx, x, y, w, h, fraction, ink, cells = 12) {
  const gap = Math.max(1.5, w / cells * 0.18), cw = (w - gap * (cells - 1)) / cells, on = Math.round(fraction * cells);
  for (let i = 0; i < cells; i++) {
    ctx.fillStyle = i < on ? ink : ink + "22";
    ctx.fillRect(x + i * (cw + gap), y, cw, h);
  }
}

/**
 * The LCD's moving parts. `content` is the lcd part; `live` carries what changes between frames:
 * timer seconds left, the turn, the entry being typed, the current tip and flash, blink phase.
 */
export function paintSurfaceLCD(ctx, rect, t, content, live) {
  const { glass, strip } = lcdGeometry(rect, !!live.menu, content.quick), [gx, gy, gw, gh] = glass, ink = t.ink;
  ctx.save();
  ctx.clip(roundRect(...glass, 7));
  const pad = Math.min(Math.max(8, gh * 0.12), Math.max(8, gw * 0.06));
  // The turn lamp: an LED in the player's colour, blinking while it is your turn.
  const turn = live.turn;
  let titleX = gx + pad;
  if (turn) {
    const lit = !turn.you || live.blink, lamp = circle(gx + pad + 5, gy + pad + 6, 5.2);
    radial(ctx, lamp, lit ? [shade(turn.color, 0.6), turn.color, shade(turn.color, -0.4)] : [ink + "33", ink + "22"], gx + pad + 4, gy + pad + 4, 8);
    if (lit) { ctx.save(); ctx.shadowBlur = 8; ctx.shadowColor = turn.color; ctx.fill(lamp); ctx.restore(); }
    titleX += 16;
  }
  const title = (content.title || (turn ? (turn.you ? "YOUR TURN" : (turn.name || "PLAYER") + "'S TURN") : "")).toUpperCase();
  const large = gh > 170, stats = !!(content.timer || content.meter);
  const side = strip && !large && stats ? Math.min(gw * .26, 190) : 0;
  const textWidth = Math.max(1, gw - pad * 2 - side - (side ? 16 : 0));
  const small = Math.min(large ? 20 : 14, gh * .2);
  const pages = content.pages?.count > 1 ? content.pages : null, pageRoom = pages ? Math.min(textWidth * .3, pages.count * 14 + 10) : 0;
  const titleRoom = textWidth - (titleX - gx - pad) - (large && content.timer ? 130 : 0) - pageRoom;
  paintWrappedLabel(ctx,title,[titleX,gy+pad-2,Math.max(1,titleRoom),small*1.2],small,ink,{pixel:true,maxLines:1,align:"left"});

  const main = (content.text || "").toUpperCase(), word = TONE_INK[content.tone] || ink;
  const sub = content.sub || (live.tip ? "TIP: " + live.tip : "");
  const stacked = !side && !large;
  const timerSize = side ? Math.min(38, gh * .44) : Math.min(26, gh * (stacked ? .14 : .25));
  const barHeight = Math.max(3, Math.min(6, gh * .06));
  const timerBlock = content.timer ? timerSize * 1.4 + barHeight + 6 : 0;
  const meterBlock = content.meter ? small * 1.3 + 4 : 0;
  const bottomStats = stacked ? timerBlock + meterBlock : large && stats ? 30 : 0;
  const statsTop = gy + gh - pad - bottomStats;
  const mainTop = title || large ? gy + pad + small * 1.2 + 3 : gy + pad * .6;
  // The word that matters is the largest on the glass: its height above `below`, and its size there.
  const heightOver = below => Math.max(1, gy + gh - bottomStats - below - mainTop);
  const sizeIn = height => Math.max(12, large ? Math.min(100, gh * .3) : Math.min(48, height * .98));
  // A long name goes down to the size it always had before its letters are made narrower.
  const least = .6 * (large ? Math.min(78, gh * .2) : Math.min(34, gh * .34));
  // A strip is one row: the word as large as the glass allows, its note beside it, the pages at the
  // end. A note without room beside the word stands below it.
  const whole = textWidth - pageRoom, rowHeight = heightOver(pad * .6), rowSize = sizeIn(rowHeight);
  const wide = !sub ? whole : main ? Math.min(wordWidth(ctx, main, rowSize, true), whole * .62) : 0;
  const note = whole - wide - (wide ? 22 : 0);
  const row = strip && !large && !content.entry && (!sub || note > 90);
  if (pages) {
    const n = pages.count, step = Math.min(textWidth * .3, n * 14) / n, size = Math.min(8, step * .6), right = gx + pad + textWidth;
    for (let i = 0; i < n; i++) { ctx.fillStyle = i === pages.index ? ink : ink + "40"; ctx.fillRect(right - (n - i) * step, row ? gy + gh / 2 - size / 2 : gy + pad + 3, size, size); }
  }
  if (row) {
    if (wide) paintWrappedLabel(ctx,main,[gx+pad,mainTop,wide+1,rowHeight],rowSize,word,{pixel:true,breakWords:true,align:"left",least});
    if (sub) paintWrappedLabel(ctx,sub.toUpperCase(),[gx+pad+whole-note,mainTop,note,rowHeight],wide?13:20,ink,{pixel:true,maxLines:3,align:"left"});
  } else {
    const under = sub ? Math.min(small * 2.4, gh * .24) : 0, named = Math.min(titleRoom, wordWidth(ctx, title, small, true)) + 22;
    // A display too low for a typed line above its note has the note at the end of the title's line.
    const beside = content.entry && title && under && heightOver(pad + under + 5) < 12 && titleRoom - named > 90;
    const subHeight = beside ? 0 : under, height = heightOver(beside ? pad * .6 : pad + (sub ? subHeight + 5 : 0)), size = sizeIn(height);
    if (content.entry && live.entry) paintEntry(ctx,gx+pad,mainTop+height/2,textWidth,Math.min(size,height*.8),live.entry,ink,live.blink);
    else paintWrappedLabel(ctx,main,[gx+pad,mainTop,textWidth,height],size,word,{pixel:true,breakWords:true,align:large?"center":"left",least});
    if (beside) label(ctx,sub.toUpperCase(),titleX+titleRoom,gy+pad-2+small*.6,small,ink,{pixel:true,align:"right",maxWidth:titleRoom-named});
    else if (sub) paintWrappedLabel(ctx,sub.toUpperCase(),[gx+pad,gy+gh-pad-bottomStats-subHeight,textWidth,subHeight],small,ink,{pixel:true,maxLines:2,align:large?"center":"left"});
  }
  if(content.timer){
    const left=Math.ceil(live.timerLeft??content.timer.left),low=left<=10&&left>0;
    const sx=side?gx+gw-pad-side:gx+pad,sw=side||gw-pad*2;
    const ty=large?gy+pad+10:side?gy+pad+gh*.16:statsTop+timerSize*.6;
    if(!low||live.blink)label(ctx,`${Math.floor(left/60)}:${String(left%60).padStart(2,"0")}`,large?gx+gw-pad:side?sx+sw:sx+sw/2,ty,large?Math.min(40,gh*.25):timerSize,low?TONE_INK.bad:ink,{pixel:true,align:large||side?"right":"center",maxWidth:large?130:sw});
    segments(ctx,sx,large?gy+gh-pad-6:side?gy+gh*.5:statsTop+timerSize*1.4,sw,barHeight,Math.min(1,(live.timerLeft??content.timer.left)/content.timer.total),ink,14);
  }
  if(content.meter){
    // Beside a timer in a strip's side column the timer's bar sits at mid-height, so the meter takes the bottom row under it.
    const sx=side?gx+gw-pad-side:gx+pad,sw=side||gw-pad*2,y=stacked?statsTop+timerBlock+small*1.05:side&&content.timer?gy+gh-pad:gy+gh-pad-(content.timer?15:5);
    const labelRoom=sw*.45,lw=label(ctx,content.meter.label.toUpperCase(),sx,y-small*.4,small,ink,{pixel:true,align:"left",maxWidth:labelRoom});
    segments(ctx,sx+lw+8,y-small*.8,Math.max(1,sw-lw-8),Math.max(3,small*.8),content.meter.value/content.meter.max,ink,10);
  }
  paintFlashAndScanlines(ctx, glass, t, ink, live);
  ctx.restore();
}

/** A covered secret: hatching over the glass and how to see it. Drawn when not held. */
export function paintSecretCover(ctx, rect, t, cover, menu = true, quick = null) {
  const { glass } = lcdGeometry(rect, menu, quick), [gx, gy, gw, gh] = glass, ink = t.ink;
  ctx.save();
  ctx.clip(roundRect(...glass, 7));
  ctx.fillStyle = t.lcd; ctx.fillRect(gx, gy, gw, gh);
  ctx.strokeStyle = ink + "1f"; ctx.lineWidth = 3;
  for (let x = gx - gh; x < gx + gw; x += 14) { ctx.beginPath(); ctx.moveTo(x, gy + gh); ctx.lineTo(x + gh, gy); ctx.stroke(); }
  const size = Math.max(11, Math.min(22, gh * 0.12));
  glyph(ctx, "eye", gx + gw / 2, gy + gh / 2 - size * 1.3, size * 1.6, ink);
  paintWrappedLabel(ctx, cover.toUpperCase(), [gx + 15, gy + gh / 2, gw - 30, gh * 0.35], size, ink, { pixel: true });
  ctx.fillStyle = "#0000000c";
  for (let i = gy; i < gy + gh; i += 2) ctx.fillRect(gx, i, gw, 0.65);
  ctx.restore();
}

/** A flash (the glass inverts for a moment with a short message), then scanlines over all. */
function paintFlashAndScanlines(ctx, [gx, gy, gw, gh], t, ink, live) {
  if (live.flash) {
    const { text, tone, age } = live.flash, alpha = Math.max(0, Math.min(1, (1.4 - age) / 0.25));
    if (alpha > 0) {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = TONE_INK[tone] || ink;
      ctx.fillRect(gx, gy, gw, gh);
      paintWrappedLabel(ctx,text.toUpperCase(),[gx+12,gy+8,gw-24,gh-16],Math.min(gh>170?72:36,gh*.42),t.lcd,{pixel:true});
      ctx.globalAlpha = 1;
    }
  }
  ctx.fillStyle = "#0000000c";
  for (let i = gy; i < gy + gh; i += 2) ctx.fillRect(gx, i, gw, 0.65);
}

/** Typed text on the LCD: letter slots for a fixed-length answer, or text with a cursor. */
function paintEntry(ctx, x, y, width, size, entry, ink, blink) {
  const chars = [...(entry.graphemes || [])];
  if (entry.slots) {
    const n = entry.slots, gap = Math.max(4, size * 0.22), cell = Math.min(size * 1.05, (width - gap * (n - 1)) / n);
    for (let i = 0; i < n; i++) {
      const cx = x + i * (cell + gap), top = y - cell * 0.55, ch = cell * 1.1;
      // Each letter has a dim cell on the glass; the next one to fill blinks its underline.
      ctx.fillStyle = ink + "14";
      ctx.fillRect(cx, top, cell, ch);
      ctx.fillStyle = i === chars.length && blink ? ink : ink + "66";
      ctx.fillRect(cx, top + ch - Math.max(2.5, cell * 0.1), cell, Math.max(2.5, cell * 0.1));
      if (chars[i]) label(ctx, chars[i].toUpperCase(), cx + cell / 2, y - cell * 0.04, cell * 0.72, ink, { pixel: true });
    }
    return;
  }
  const s = Math.max(10,size);
  ctx.font = `800 ${s}px ${PIXEL}`;
  // Follow the cursor like a hardware text display; long typing never becomes a tiny sentence.
  while (chars.length && ctx.measureText(chars.join("").toUpperCase()+"M").width > width) chars.shift();
  const textValue = chars.join("").toUpperCase();
  const w = label(ctx, textValue, x, y, s, ink, { align: "left", pixel: true, maxWidth: Math.max(1,width-8) });
  if (blink) { ctx.fillStyle = ink; ctx.fillRect(x + w + 3, y - s * 0.5, Math.max(2, s * 0.12), s); }
}

// ---------------------------------------------------------------------------------------------
// The canvas: strokes on the paper.

/** Strokes ({ points: [[x, y] 0..1], color, width }) drawn on the paper at `rect`. */
export function paintStrokes(ctx, rect, strokes, minWidth = 0) {
  const [x, y, w, h] = rect;
  ctx.save();
  ctx.clip(roundRect(x, y, w, h, 10));
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  for (const s of strokes) {
    if (!s.points?.length) continue;
    ctx.strokeStyle = s.color || "#292d37";
    ctx.lineWidth = Math.max(minWidth,((s.width || 4) * w) / 700);
    ctx.beginPath();
    const [p0, ...rest] = s.points;
    ctx.moveTo(x + p0[0] * w, y + p0[1] * h);
    if (!rest.length) ctx.lineTo(x + p0[0] * w + 0.01, y + p0[1] * h);
    for (const p of rest) ctx.lineTo(x + p[0] * w, y + p[1] * h);
    ctx.stroke();
  }
  ctx.restore();
}

/** A quiet sign on paper the player cannot draw on (out of ink, or watching). */
export function paintPaperNote(ctx, rect, text) {
  const [x, y, w, h] = rect;
  ctx.save();
  ctx.fillStyle = "#f4ecd9b3"; ctx.fill(roundRect(x, y, w, h, 10));
  label(ctx, text.toUpperCase(), x + w / 2, y + h / 2, Math.min(22, h * 0.09), "#6b5a3a", { pixel: true, maxWidth: w * 0.8 });
  ctx.restore();
}

/** Whose turn it is: the body's edge in that player's colour. */
export function paintTurnGlow(ctx, fit, color, phase) {
  const edge = surfaceOutline(fit);
  ctx.save();
  ctx.globalAlpha = 0.55 + 0.35 * (0.5 + 0.5 * Math.sin(phase));
  inner(ctx, edge, 14, 0, 0, color);
  ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.stroke(edge);
  ctx.restore();
}

/** A drawn surface's body: the shape its plastic, its turn light and the glow behind it follow. */
export const surfaceOutline = fit => roundRect(...surfaceBody(fit), 44);

/** Fingers on the trackpad: a soft glow where each one touches. */
export function paintTrackpadTouches(ctx, rect, touches, color = "#9fd0ff") {
  const [x, y, w, h] = rect;
  ctx.save();
  ctx.clip(roundRect(x + 10, y + 10, w - 20, h - 20, 16));
  for (const [tx, ty] of touches) radial(ctx, circle(tx, ty, 38), [color + "55", color + "00"], tx, ty, 38);
  ctx.restore();
}
