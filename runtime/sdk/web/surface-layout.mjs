// WheelSurface / FlightSurface geometry in the apps' 460-unit canvas.
import { screenFit, hardwareBounds } from "./gamepad-layout.mjs";
import { BUTTONS } from "../src/controls.mjs";

/** Wrap before shrinking. Letter width stays at least 60% of the font's normal proportions;
 * unusually long text uses a smaller font instead of increasingly narrow letters.
 * LCDs may also wrap long tokens at grapheme boundaries. Nothing is dropped or ellipsized.
 * Text goes down to 60% of `size`, or to `least` where that is smaller, before its letters narrow. */
export function fitWrappedText(text, width, height, size, measure, { maxLines = Infinity, lineSpacing = 1.2, breakWords = false, least = Infinity } = {}) {
  text = String(text ?? "").trim();
  width = Math.max(.01, width); height = Math.max(.01, height);
  const base = Math.min(size, height / lineSpacing), min = Math.min(base * .6, least);
  const wrap = (s, room) => text.split(/\n/).flatMap(paragraph => {
    const lines = []; let line = "";
    for (let word of paragraph.trim().split(/\s+/)) {
      const next = line ? line + " " + word : word;
      if (line && measure(next, s) > room) { lines.push(line); line = ""; }
      // Ordinary words fit by reducing the font first. Break only tokens that would still
      // be too wide at the normal minimum, such as a 24-character player name.
      if (breakWords && measure(word, min) > width && measure(word, s) > room) {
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

/** Fit the wheel between bezel and floor, with room around the rim while it turns. */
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

/** Where the touch zone of L (0) or R (1) meets the zone of the dash key beside it. */
const endEdge = (L, i) => i ? (L.center.x + L.center.w + L.ends[1].x) / 2 : (L.ends[0].x + L.ends[0].w + L.menu.x) / 2;

/** Dash slop stops at the midpoint to the next key. Artwork and LCD geometry stay unchanged. */
export function dashTargets(L) {
  const names = ["menu", "select", "start", "center"], half = 22 / L.scale;
  return Object.fromEntries(names.map((name, i) => {
    const r = L[name], [x,y] = r.center;
    const left = Math.max(x - Math.max(r.w / 2, half), i ? (L[names[i-1]].center[0]+x)/2 : endEdge(L,0));
    const right = Math.min(x + Math.max(r.w / 2, half), i<3 ? (L[names[i+1]].center[0]+x)/2 : endEdge(L,1));
    const top = Math.max(0, y - Math.max(r.h / 2, half)), bottom = Math.min(L.H, y + Math.max(r.h / 2, half));
    return [name, {x:left,y:top,w:right-left,h:bottom-top}];
  }));
}

/** L and R at the ends of the dash. Their touch zone reaches to the corner of the screen, where the
 * index finger comes over the edge. */
export function endTargets(L) {
  return L.ends.map((r, i) => {
    const x = i ? Math.max(r.x - 6, endEdge(L, 1)) : 0;
    return { id: BUTTONS[4 + i], x, y: 0, w: i ? L.W - x : Math.min(r.x + r.w + 6, endEdge(L, 0)), h: 126 };
  });
}

/** `gasStays` (wheel): the gas keeps its level and the four buttons lie under the right thumb.
 * Otherwise it springs back like a pedal, and the buttons and the D-pad change sides. */
export function surfaceLayout(width, height, insets = {}, mode = "wheel", { gasStays = true } = {}) {
  const fit = screenFit(width, height, insets, 460), [W, H] = fit.size;
  const cx = W / 2, edge = fit.side + 10, dy = Math.max(0, (H - 460) / 2);
  const rect = (x, y, w, h) => ({ x, y, w, h });
  const bounds = hardwareBounds(fit), floor = bounds.bottom;
  const L = { W, H, fit, bounds, scale: fit.scale, side: fit.side, bottom: fit.bottom, mode, podRadius: 30, dashRadius: 20 };
  const wheel = mode === "wheel", row = 70, wide = bounds.right - bounds.left;
  for (const [name, dx, w, h] of [["menu",-260,40,40],["select",-192,60,24],["start",192,60,24],["center",260,40,40]])
    L[name] = { ...rect(cx + dx - w / 2, row - h / 2, w, h), center: [cx + dx, row] };
  L.center.label = wheel ? "CENTER" : "LEVEL";
  L.hood = wheel ? rect(cx-154,8,308,120) : rect(cx-170,8,340,120);
  L.wings = rect(bounds.left,32,wide,96);
  L.bezel = wheel ? rect(cx-134,33,268,86) : rect(cx-138,37,276,82);
  L.glass = rect(L.bezel.x+10,L.bezel.y+8,L.bezel.w-20,L.bezel.h-16);
  // L and R are set into the ends of the dash. A deep notch on a short wide screen leaves less
  // room before MENU: the keys get narrower there and never touch its well.
  const endW = Math.min(122, L.menu.x-13-bounds.left-11);
  L.ends = [rect(bounds.left+11,45,endW,70),rect(bounds.right-11-endW,45,endW,70)];
  // The thumbs get the room beside the wheel or the instrument: a pedal or the throttle at the
  // edge and a round field next to it. Its printed name still fits below the pedal's well.
  const podW = Math.min(294,cx-bounds.left-130), fieldR = (podW-114)/2, fieldY = (136+floor)/2;
  const left = [bounds.left+podW-8-fieldR,fieldY], right = [W-left[0],fieldY], pedalBottom = Math.min(432+dy,floor-38);
  const edgeRect = i => rect(i ? bounds.right-90 : bounds.left+14,pedalBottom-243,76,243);
  // As wide as a name can get before the console's rounded corner cuts it.
  const name = r => ({ x: r.x+r.w/2, y: r.y+r.h+22, size: 14, maxWidth: r.w+6 });
  const cross = c => ({ center: c, r: fieldR, arm: fieldR*.83 });
  if (wheel) {
    L.gasStays = gasStays;
    L.brake = edgeRect(0); L.gas = edgeRect(1);
    L.gasPlate = 84; L.gasTravel = L.gas.h-L.gasPlate;
    L.cross = cross(gasStays ? left : right);
    const [x,y] = gasStays ? right : left, d = fieldR*.55, keyR = fieldR*.335;
    L.dish = { ...rect(x-fieldR,y-fieldR,fieldR*2,fieldR*2), radius: fieldR };
    L.keys = [[BUTTONS[0],x,y+d,keyR],[BUTTONS[1],x+d,y,keyR],[BUTTONS[2],x-d,y,keyR],[BUTTONS[3],x,y-d,keyR]];
    L.cx = cx; L.cy = 298+dy;
    L.R = Math.min(182, Math.max(112, cx-(bounds.left+podW)-12));
    Object.assign(L, wheelFit(L.R,L.cy,L.bezel.y+L.bezel.h,floor));
    L.thick = Math.max(32,L.R*.22); L.innerR = L.R-L.thick; L.hubR = Math.max(36,L.R*.25);
    L.pods = [rect(bounds.left,136,podW,floor-136),rect(bounds.right-podW,136,podW,floor-136)];
    L.pedalLabels = [L.brake,L.gas].map(r => ({ ...name(r), spacing: 1.4 }));
  } else {
    // The lever runs from zero up to full. Below zero lies the brake it springs back from.
    L.well = edgeRect(0); L.brakeRoom = 46;
    L.lever = rect(L.well.x,L.well.y+28,L.well.w,L.well.h-28-28-L.brakeRoom);
    L.throttleLabel = { ...name(L.well), spacing: .8 };
    L.cross = cross(left);
    const keyShift = Math.min(0,floor-24-(438+dy)), console = W-edge-116;
    L.keys = [[BUTTONS[3],console-112,Math.max(192,200+dy+keyShift),30],[BUTTONS[2],console-138,304+dy+keyShift,30],[BUTTONS[1],console-112,408+dy+keyShift,30]];
    L.dish = { ...rect(L.keys[1][1]-48,L.keys[0][2]-44,122,L.keys[2][2]-L.keys[0][2]+88), radius: 46 };
    L.pods = [rect(bounds.left,136,podW,floor-136),rect(console-196,136,bounds.right-console+196,floor-136)];
    // FIRE stands in the middle of the room beside the dish, as far from it as from the edge.
    L.fire = { x: (L.dish.x+L.dish.w+bounds.right)/2, y: 304+dy+keyShift, r: 58 };
    // The instrument takes the room between the consoles. Below the size it has on a phone with a
    // notch, all of it gets smaller: `dial` scales its ring, its screws and its marks.
    const min = bounds.left+podW+10, max = console-200;
    L.plateSize = Math.min(300,Math.max(160,max-min)); L.dial = Math.min(1,L.plateSize/226);
    L.cx = (min+max)/2; L.cy = 292+dy; L.R = L.plateSize*.44;
    L.plate = rect(L.cx-L.plateSize/2,L.cy-L.plateSize/2,L.plateSize,L.plateSize);
    L.screwOffset = L.plateSize/2-26*L.dial;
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
