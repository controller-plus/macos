// WheelSurface / FlightSurface geometry in the apps' 460-unit canvas.
import { screenFit, hardwareBounds } from "./gamepad-layout.mjs";
import { BUTTONS } from "../src/controls.mjs";

/** Wrap before shrinking. Letter width stays at least 60% of the font's normal proportions;
 * unusually long text uses a smaller font instead of increasingly narrow letters.
 * LCDs may also wrap long tokens at grapheme boundaries. Nothing is dropped or ellipsized. */
export function fitWrappedText(text, width, height, size, measure, { maxLines = Infinity, lineSpacing = 1.2, breakWords = false } = {}) {
  text = String(text ?? "").trim();
  width = Math.max(.01, width); height = Math.max(.01, height);
  const base = Math.min(size, height / lineSpacing), min = base * .6;
  const wrap = (s, room) => text.split(/\n/).flatMap(paragraph => {
    const lines = []; let line = "";
    for (let word of paragraph.trim().split(/\s+/)) {
      const next = line ? line + " " + word : word;
      if (line && measure(next, s) > room) { lines.push(line); line = ""; }
      // Ordinary words fit by reducing the font first. Break only tokens that would still
      // be too wide at the normal minimum, such as a 24-character player name.
      if (breakWords && measure(word, base * .6) > width && measure(word, s) > room) {
        const chars = typeof Intl.Segmenter === "function" ? [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(word)].map(g => g.segment) : [...word];
        let chunk = "";
        for (const char of chars) {
          if (chunk && measure(chunk + char, s) > room) { lines.push(chunk); chunk = ""; }
          chunk += char;
        }
        word = chunk;
      }
      line = line ? line + " " + word : word;
    }
    lines.push(line); return lines;
  });
  if (!text) return { lines: [], size, scaleX: 1, lineHeight: size * lineSpacing, width: 0, height: 0 };
  // Vertical fit is a hard bound, including unusually short fixed-height parts.
  let s = base, lines, count;
  for (;;) {
    count = Math.max(1, Math.min(maxLines, Math.floor((height + 1e-6) / (s * lineSpacing))));
    lines = wrap(s, width);
    if (lines.length <= count && lines.every(line => measure(line, s) <= width)) break;
    if (s <= min) break;
    s = Math.max(min, s - base * .05);
  }
  let scaleX = 1;
  if (lines.length > count || lines.some(line => measure(line, s) > width)) {
    // Explicit newlines remain line boundaries unless the part cannot contain them.
    if (text.split(/\n/).length > count) text = text.replace(/\s+/g, " ");
    const fitsAt = (font, room) => {
      const limit = Math.max(1, Math.min(maxLines, Math.floor((height + 1e-6) / (font * lineSpacing))));
      const wrapped = wrap(font, room);
      return wrapped.length <= limit && wrapped.every(line => measure(line, font) <= room);
    };
    // A single long name or a one-line title can exhaust wrapping. Reduce both font axes
    // together before allowing more than 40% horizontal narrowing.
    if (!fitsAt(s, width / .6)) {
      let low = 0, high = s;
      for (let i = 0; i < 36; i++) { const mid = (low + high) / 2; if (fitsAt(mid, width / .6)) low = mid; else high = mid; }
      s = low;
      count = Math.max(1, Math.min(maxLines, Math.floor((height + 1e-6) / (s * lineSpacing))));
    }
    let lo = width, hi = Math.max(width, measure(text.replace(/\s+/g, " "), s));
    for (let i = 0; i < 36; i++) { const mid = (lo + hi) / 2, ls = wrap(s, mid); if (ls.length <= count && ls.every(line => measure(line, s) <= mid)) hi = mid; else lo = mid; }
    lines = wrap(s, hi + 1e-7); scaleX = Math.min(1, width / Math.max(hi, ...lines.map(line => measure(line, s))));
  }
  return { lines, size: s, scaleX, lineHeight: s * lineSpacing,
    width: Math.max(...lines.map(line => measure(line, s))) * scaleX, height: lines.length * s * lineSpacing };
}

/** Fit the entire steering sweep, including the rounded paddle tips, between bezel and floor. */
export function wheelFit(radius, designY, bezelBottom, floor, lock = 45) {
  const up = Math.sin(Math.min(90, 16 + lock) * Math.PI / 180);
  const down = Math.sin(Math.max(0, Math.min(90, lock - 16)) * Math.PI / 180);
  const envelope = r => [Math.max(r, up * (r + 20) + 18), Math.max(r, down * (r + 20) + 18)];
  const top = bezelBottom + 6, available = floor - top;
  let lo = 0, hi = radius;
  for (let i = 0; i < 40; i++) { const r = (lo + hi) / 2; if (envelope(r).reduce((a,b)=>a+b,0) <= available) lo = r; else hi = r; }
  const R = envelope(radius).reduce((a,b)=>a+b,0) <= available ? radius : lo;
  const [above, below] = envelope(R);
  return { R, cy: Math.max(top + above, Math.min(designY, floor - below)), above, below };
}

/** Dash slop stops at the midpoint to the next key. Artwork and LCD geometry stay unchanged. */
export function dashTargets(L) {
  const names = ["menu", "select", "start", "center"], half = 22 / L.scale;
  return Object.fromEntries(names.map((name, i) => {
    const r = L[name], [x,y] = r.center;
    const left = Math.max(x - Math.max(r.w / 2, half), i ? (L[names[i-1]].center[0]+x)/2 : L.bounds.left);
    const right = Math.min(x + Math.max(r.w / 2, half), i<3 ? (L[names[i+1]].center[0]+x)/2 : L.bounds.right);
    const top = Math.max(0, y - Math.max(r.h / 2, half)), bottom = Math.min(L.H, y + Math.max(r.h / 2, half));
    return [name, {x:left,y:top,w:right-left,h:bottom-top}];
  }));
}

/** The visible +/- caps turn with the rim (paintWheelRim uses these same angles).
 * Keep at least a 44 CSS-pixel touch diameter, including on a small phone. */
export function wheelPaddles(L, steer = 0, half = 45) {
  return [196, -16].map((degrees, i) => {
    const angle = (degrees + steer * half) * Math.PI / 180;
    return { id: BUTTONS[4 + i], center: [L.cx + Math.cos(angle) * (L.R + 12), L.cy + Math.sin(angle) * (L.R + 12)], r: Math.max(26, 22 / L.scale) };
  });
}

export function surfaceLayout(width, height, insets = {}, mode = "wheel") {
  const fit = screenFit(width, height, insets, 460), [W, H] = fit.size;
  const cx = W / 2, edge = fit.side + 10, dy = Math.max(0, (H - 460) / 2);
  const rect = (x, y, w, h) => ({ x, y, w, h });
  const bounds = hardwareBounds(fit), floor = bounds.bottom;
  const L = { W, H, fit, bounds, scale: fit.scale, side: fit.side, bottom: fit.bottom, mode, podRadius: 30, dashRadius: 20 };
  const wheel = mode === "wheel", row = wheel ? 62 : 60;
  for (const [name, dx, w, h] of [["menu",-260,40,40],["select",-192,60,24],["start",192,60,24],["center",260,40,40]])
    L[name] = { ...rect(cx + dx - w / 2, row - h / 2, w, h), center: [cx + dx, row] };
  L.center.label = wheel ? "CENTER" : "LEVEL";
  L.hood = wheel ? rect(cx-154,8,308,140) : rect(cx-170,8,340,126);
  L.wings = rect(bounds.left,32,bounds.right-bounds.left,76);
  L.bezel = wheel ? rect(cx-128,32,256,92) : rect(cx-138,38,276,82);
  L.glass = rect(L.bezel.x+10,L.bezel.y+8,L.bezel.w-20,L.bezel.h-16);
  if (wheel) {
    // Reserve a proper printed label below the pedal recess (12-unit lip + 6-unit gap).
    const pedalBottom = Math.min(432+dy,floor-38);
    L.brake = rect(edge+10,pedalBottom-254,106,254);
    L.gas = rect(W-edge-116,pedalBottom-266,106,266);
    const lx = edge+198, rx = W-edge-198, keyR = 32;
    L.keys = [[BUTTONS[0],rx,340+dy,keyR],[BUTTONS[1],rx,246+dy,keyR],[BUTTONS[2],lx,340+dy,keyR],[BUTTONS[3],lx,246+dy,keyR]];
    L.cx = cx; L.cy = 306+dy;
    L.R = Math.min(182, Math.max(118, cx-(lx+keyR+14)-10-24));
    Object.assign(L, wheelFit(L.R,L.cy,L.bezel.y+L.bezel.h,floor));
    L.thick = Math.max(32,L.R*.22); L.innerR = L.R-L.thick; L.hubR = Math.max(36,L.R*.25);
    const left = lx+54, right = rx-54;
    L.pods = [rect(bounds.left,114,left-bounds.left,floor-114),rect(right,114,bounds.right-right,floor-114)];
    L.pedalLabels = [L.brake,L.gas].map(p=>({x:p.x+p.w/2,y:p.y+p.h+25,size:14,spacing:1.4}));
    L.meters = [rect(L.brake.x+122,L.brake.y+12,10,L.brake.h-24),rect(L.gas.x-26,L.gas.y+12,10,L.gas.h-24)];
  } else {
    L.lever = rect(edge+88,Math.min(404+dy,floor-52)-232,34,232);
    const keyShift = Math.min(0,floor-24-(438+dy));
    L.fire = { x: W-edge-116, y: 304+dy+keyShift, r: 58 };
    L.keys = [[BUTTONS[3],L.fire.x-112,Math.max(192,200+dy+keyShift),30],[BUTTONS[2],L.fire.x-138,304+dy+keyShift,30],[BUTTONS[1],L.fire.x-112,408+dy+keyShift,30]];
    const min = L.lever.x+L.lever.w+164, max = L.fire.x-138-30-32;
    L.plateSize = Math.min(300,Math.max(200,max-min));
    L.cx = (min+max)/2; L.cy = 292+dy; L.R = L.plateSize*.44;
    L.plate = rect(L.cx-L.plateSize/2,L.cy-L.plateSize/2,L.plateSize,L.plateSize);
    // The throttle console ends 8 units before the hood on narrow screens rather than stepping
    // around it; its scale and names keep their room.
    const left = Math.min(L.lever.x+L.lever.w+150, L.hood.x-8), right = L.fire.x-196;
    L.pods = [rect(bounds.left,114,left-bounds.left,floor-114),rect(right,142,bounds.right-right,floor-142)];
    L.throttleLabel = {x:L.lever.x+L.lever.w/2,y:L.lever.y+L.lever.h+38,size:12,spacing:1.2};
    L.screwOffset = L.plateSize/2-26;
  }
  return L;
}

/** Round each console in its own outline. Where its inner corner meets the hood, an
 *  eight-unit socket follows the hood; no clip or off-screen rectangle creates the seam. */
export function tracePod(L,index,p) {
  const b=L.pods[index],mirror=index===1;
  const outer=mirror?L.W-b.x-b.w:b.x,inner=outer+b.w,top=b.y,bottom=b.y+b.h,r=L.podRadius,k=.5522847498307936;
  const cut=L.hood.x-8,low=L.hood.y+L.hood.h+8;
  if(inner<=cut || top>=low){p.roundRect(b.x,b.y,b.w,b.h,r);return p;}
  const x=v=>mirror?L.W-v:v;
  const move=(a,c)=>p.moveTo(x(a),c),line=(a,c)=>p.lineTo(x(a),c);
  const curve=(a,c,d,e,f,g)=>p.bezierCurveTo(x(a),c,x(d),e,x(f),g);
  const cr=Math.min(20,(cut-outer)/2,(low-top)/2);
  move(outer+r,top);line(cut-cr,top);
  curve(cut-cr+k*cr,top,cut,top+cr-k*cr,cut,top+cr);
  line(cut,low-8);curve(cut,low,inner,low,inner,low+cr);
  line(inner,bottom-r);curve(inner,bottom-r+k*r,inner-r+k*r,bottom,inner-r,bottom);
  line(outer+r,bottom);curve(outer+r-k*r,bottom,outer,bottom-r+k*r,outer,bottom-r);
  line(outer,top+r);curve(outer,top+r-k*r,outer+r-k*r,top,outer+r,top);
  p.closePath();return p;
}

/** One continuous glareshield, with rounded wing ends and a raised central hood. */
export function traceDash(L,p) {
  const h=L.hood,w=L.wings,r=L.dashRadius,hr=24,bottom=w.y+w.h;
  p.moveTo(w.x+r,w.y); p.lineTo(h.x-12,w.y);
  p.bezierCurveTo(h.x,w.y,h.x,h.y,h.x+hr,h.y);
  p.lineTo(h.x+h.w-hr,h.y); p.bezierCurveTo(h.x+h.w,h.y,h.x+h.w,w.y,h.x+h.w+12,w.y);
  p.lineTo(w.x+w.w-r,w.y); p.arc(w.x+w.w-r,w.y+r,r,-Math.PI/2,0);
  p.lineTo(w.x+w.w,bottom-r); p.arc(w.x+w.w-r,bottom-r,r,0,Math.PI/2);
  p.lineTo(h.x+h.w+12,bottom);
  p.bezierCurveTo(h.x+h.w,bottom,h.x+h.w,h.y+h.h,h.x+h.w-hr,h.y+h.h);
  p.lineTo(h.x+hr,h.y+h.h); p.bezierCurveTo(h.x,h.y+h.h,h.x,bottom,h.x-12,bottom);
  p.lineTo(w.x+r,bottom);p.arc(w.x+r,bottom-r,r,Math.PI/2,Math.PI);
  p.lineTo(w.x,w.y+r);p.arc(w.x+r,w.y+r,r,Math.PI,Math.PI*1.5);p.closePath();return p;
}

import { validateInstruments } from "../src/protocol.mjs";

/** Accept each valid field independently; invalid readouts fall back to local input. */
export function gamepadInstruments(view) {
  const v = view?.kind === "gamepad" ? view.instruments : null;
  const extra = { lcd: null, attitude: null };
  for (const key of ["lcd", "attitude"]) {
    try { if (v?.[key] != null) extra[key] = validateInstruments({ [key]: v[key] })[key]; } catch {}
  }
  return { rpm: typeof v?.rpm === "number" && Number.isFinite(v.rpm) && v.rpm >= 0 && v.rpm <= 1 ? v.rpm : null,
    shift: v?.shift === true, stall: v?.stall === true, ...extra };
}
export function wheelLights(instruments, gas, { attract = false, chase = 0, blink = true } = {}) {
  const lit = Math.round((instruments.rpm ?? gas)*10);
  return Array.from({length:10}, (_,i) => instruments.shift ? blink
    : instruments.rpm === null && gas < .02 && attract ? i === chase%10 || i === 9-chase%10 : i < lit);
}
