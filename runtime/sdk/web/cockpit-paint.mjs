// Controller+ cockpit. Local dimensions use a 100-unit mounting radius and positive y down.
import { circle, fill, linear, radial, shadow, drop, recess } from "./gamepad-paint.mjs";
import { paintLeaveMark } from "./face-shapes.mjs";

const rad = a => a * Math.PI / 180;
const at = (r, a) => [Math.cos(rad(a)) * r, Math.sin(rad(a)) * r];
const disc = r => circle(0, 0, r);
function stroke(ctx, path, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke(path);
}
function arc(r, start, end) {
  const p = new Path2D();
  p.arc(0, 0, r, rad(start), rad(end));
  return p;
}
function vertical(ctx, p, a, b, colors, stops) {
  linear(ctx, p, colors, 0, a, 0, b, stops);
}
function shift(ctx, x, y, scale, paint) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  paint();
  ctx.restore();
}

// One fixed patch of blasted aluminium, batched into two clipped fills. Build
// the paths once and keep them registered to the moving part, even when held.
let grit;
function stipple() {
  const r = 86;
  const light = new Path2D(), dark = new Path2D();
  let seed = 37;
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < r * r * 1.25; ++i) {
    const x = (2 * next() - 1) * r, y = (2 * next() - 1) * r;
    const size = .28 + next() * .51;
    (i % 2 ? dark : light).rect(x, y, size, size);
  }
  return { light, dark };
}
function blast(ctx, p) {
  grit ??= stipple();
  ctx.save();
  ctx.clip(p);
  fill(ctx, grit.light, "#ffffff0a");
  fill(ctx, grit.dark, "#0000001c");
  ctx.restore();
}

// A linear gradient perpendicular to a diameter produces two opposing light
// bands on the rim. Their widths here are angular half widths in degrees.
function reflection(ctx, p, r, axis, spread, colors, stops) {
  const [x,y] = at(r * Math.sin(rad(spread)), axis + 90);
  linear(ctx, p, colors, -x, -y, x, y, stops);
}

function steel(ctx, r, width) {
  const p = disc(r);
  vertical(ctx, p, -r, r, ["#c7cbd3","#727783","#9398a2","#444750","#777a82"], [0,.24,.5,.79,1]);
  reflection(ctx, p, r, 113, 42, ["#fff0","#f3f4f7a6","#ffffffef","#ffffff8c","#fff0"], [0,.35,.46,.64,1]);
  reflection(ctx, p, r, 152, 22, ["#06081000","#06081099","#06081000"]);
  reflection(ctx, p, r, 59, 32, ["#fff0","#ffffffd9","#ffffff5c","#fff0"], [0,.47,.6,1]);
  reflection(ctx, p, r, 12, 19, ["#fff0","#ffffff72","#fff0"]);
  for (let i = 1; i < width; i += .74) {
    stroke(ctx, disc(r - i), i % 2 < 1 ? "#13151b4d" : "#ffffff63", .3);
  }
  // A narrow chamfer catches overhead light. The inner bevel faces the other way.
  const outer = ctx.createLinearGradient(0,-r,0,r);
  outer.addColorStop(0,"#ffffffef");
  outer.addColorStop(.5,"#ffffff66");
  outer.addColorStop(1,"#141520ad");
  stroke(ctx, disc(r - .52), outer, 1.05);
  stroke(ctx, disc(r - width + .9), "#0a0c1638", .5);
}

function hex(ctx, x, y, r, angle) {
  shift(ctx, x, y, r / 6, () => {
    vertical(ctx, disc(6.7), -7, 7, ["#020205","#111217","#8c9096"]);
    fill(ctx, disc(5.85), "#090a0d");
    vertical(ctx, disc(5.25), -5, 5, ["#eceff5","#83868f","#44474e","#8e9096"], [0,.34,.8,1]);
    radial(ctx, disc(4.25), ["#494c54","#83858b","#5b5e66"], 0, -2, 7);
    const socket = new Path2D();
    for (let i = 0; i < 6; i++) {
      const pt = at(2.9, angle + 60 * i);
      if (i) socket.lineTo(...pt);
      else socket.moveTo(...pt);
    }
    socket.closePath();
    ctx.save();
    ctx.translate(0, .55);
    fill(ctx, socket, "#ffffff88");
    ctx.restore();
    vertical(ctx, socket, -2.5, 2.5, ["#000104","#101115","#2e3137"]);
  });
}

// Single cut knurl. The cut has two flanks, then runs down the cylindrical
// wall on the lower half of the ring. Keep the reflected light off the root.
function knurl(ctx, outer, innerR, count) {
  const shade = new Path2D(), cut = new Path2D(), step = 360 / count;
  function flank(p, a) {
    const [x,y] = at(outer, a + step * .24);
    p.moveTo(...at(innerR, a));
    p.lineTo(x, y);
    if (y > 0) p.lineTo(x, y + 3.6 * y / outer);
  }
  for (let i = 0; i < count; i++) {
    flank(shade, i * step);
    flank(cut, (i + .36) * step);
  }
  const pitch = outer * Math.PI * 2 / count;
  ctx.save();
  ctx.lineJoin = "round";
  stroke(ctx, shade, "#080b14a6", pitch * .43);
  stroke(ctx, cut, "#ffffff61", pitch * .21);
  ctx.restore();
}

function flange(ctx, small, start) {
  ctx.save();
  ctx.translate(0, 2.6);
  vertical(ctx, disc(95), -95, 95, ["#26272c","#18191d","#08090c"]);
  ctx.restore();
  ctx.save();
  ctx.translate(0, -1.5);
  const rim = start ? 88 : 90.5;
  const face = disc(95);
  vertical(ctx, face, -95, 95, ["#b3b6bb","#656871","#181b20","#34363b"], [0,.31,.78,1]);
  reflection(ctx, face, 95, 120, 30, ["#fff0","#ffffff57","#fff0"]);
  knurl(ctx, 94.8, rim - 1, start ? 96 : small ? 124 : 192);
  fill(ctx, disc(rim + .55), "#15171c");
  const seat = start ? 76 : 82.5;
  steel(ctx, rim, rim - seat);
  vertical(ctx, disc(seat + 1.1), -seat, seat, ["#45464b","#15161b","#f4f6fa"]);
  ctx.restore();
}

// Same upright rounded type and nominal 14-unit floor as the pedal lettering.
// Reduce tracking along with the size, then condense only the remaining excess.
function legend(ctx, word, size, face, scale, ink, lit) {
  const room = face * 1.55;
  ctx.save();
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const measure = (px, tracking) => {
    ctx.font = '700 ' + px + 'px "Arial Rounded MT Bold", ui-rounded, system-ui, sans-serif';
    ctx.letterSpacing = px * tracking + "px";
    return ctx.measureText(word);
  };
  const min = 14 / scale;
  let px = Math.max(min, size), m = measure(px, .092);
  if (m.width > room) {
    const tracking = Math.max(.025, .092 * room / m.width);
    m = measure(px, tracking);
    px = Math.max(min, Math.min(px, px * room / m.width));
    m = measure(px, tracking);
  }
  const l = m.actualBoundingBoxLeft || 0, w = m.actualBoundingBoxRight || m.width;
  const ascent = m.actualBoundingBoxAscent || px * .72, descent = m.actualBoundingBoxDescent || 0;
  const dx = (l - w) / 2, dy = (ascent - descent) / 2;
  // Both upper corners must clear the sloping wall, even on tall scripts.
  const radius = .805 * face;
  const sy = Math.min(1, radius / Math.max(1, ascent + descent));
  const chord = 2 * Math.sqrt(radius ** 2 - ((ascent + descent) * sy / 2) ** 2);
  ctx.scale(Math.min(1, Math.min(room, chord) / Math.max(1, l + w, m.width)), sy);
  ctx.fillStyle = "#000000b0";
  ctx.fillText(word, dx, dy - .85);
  if (lit) shadow(ctx, 3.8, 0, 0, "#fafcff66");
  ctx.fillStyle = ink;
  ctx.fillText(word, dx, dy);
  ctx.restore();
}

function light(ctx, p, width, on, blur = 6, idle = false) {
  ctx.save();
  ctx.lineCap = "round";
  stroke(ctx, p, "#010204", width + 2.4);
  if (on) {
    shadow(ctx, blur, 0, 0, idle ? "#fc243170" : "#f91924db");
    stroke(ctx, p, idle ? "#bc222b" : "#ff3039", width);
    stroke(ctx, p, idle ? "#ff6a65" : "#ffd1b6", width * .42);
  } else stroke(ctx, p, "#393236", width);
  ctx.restore();
}
function slit(ctx, y, half, width, on) {
  const p = new Path2D();
  p.moveTo(-half, y);
  p.lineTo(half, y);
  ctx.save();
  ctx.translate(0, 1);
  ctx.lineCap = "round";
  stroke(ctx, p, "#ffffff46", width + 2.6);
  ctx.restore();
  light(ctx, p, width, on);
}

// One long tick per tenth, with continuous light between the fifty divisions.
const DIVISIONS = 50;
const dial = fraction => 130 + 280 * fraction;
function scalePlate(ctx, needs) {
  vertical(ctx, disc(82.5), -82, 82, ["#37393e","#191b20","#111216","#2b2c31"], [0,.35,.9,1]);
  stroke(ctx, disc(81.6), "#101115", 1.1);
  const track = arc(76.5, dial(0), dial(1));
  stroke(ctx, track, "#050608", 6.8);
  stroke(ctx, track, "#33363c", 4.6);
  const fine = new Path2D(), major = new Path2D();
  for (let i = 0; i <= DIVISIONS; ++i) {
    const a = dial(i / DIVISIONS), mark = i % 5 === 0;
    // The index takes the place of any tick that would pass under its edge.
    if (needs > 0 && Math.abs(a - dial(needs)) < (mark ? 6 : 4)) continue;
    const p = mark ? major : fine;
    p.moveTo(...at(72.2, a));
    p.lineTo(...at(mark ? 64.3 : 68, a));
  }
  stroke(ctx, fine, "#a3a6ab", .95);
  stroke(ctx, major, "#e1e3e6", 1.55);
  hex(ctx, -34, 63, 4.5, 25);
  hex(ctx, 34, 63, 4.5, 5);
  stroke(ctx, disc(61.7), "#ffffff4d", .85);
  fill(ctx, disc(61), "#08090c");
  if (needs > 0) {
    // A fixed index, separated from the charge by a black hairline.
    const p = new Path2D(), a = dial(needs);
    p.moveTo(...at(74.2, a));
    p.lineTo(...at(63.4, a - 4.5));
    p.lineTo(...at(63.4, a + 4.5));
    p.closePath();
    ctx.save();
    ctx.lineJoin = "round";
    stroke(ctx, p, "#08090c", 2.1);
    ctx.restore();
    const [x,y] = at(74,a), [u,v] = at(63,a);
    linear(ctx, p, ["#ffffff","#e8ebf1","#9da0ab"], x,y,u,v,[0,.72,1]);
  }
}

function chargeArc(ctx, charge, on, burning) {
  ctx.save();
  ctx.translate(0, -1.5);
  ctx.lineCap = "butt";
  if (charge > 0) {
    const p = arc(76.5, dial(0), dial(charge));
    ctx.save();
    if (on) shadow(ctx, burning ? 7 : 4, 0, 0, burning ? "#ff1b23" : "#ff1b239a");
    stroke(ctx, p, on ? (burning ? "#ff3039" : "#f6383e") : "#aeb3bb", 4.3);
    if (on) stroke(ctx, p, burning ? "#fff3df" : "#ff8171", burning ? 2.5 : 1.55);
    ctx.restore();
  }
  slit(ctx, 72, 8, 3.5, on);
  ctx.restore();
}

// The red anodising follows the same machining as the black. Across the face
// of a concavity the top wall occludes the light and the lower wall collects it.
function cap(ctx, r, red, down, active) {
  const d = disc(r);
  vertical(ctx, d, -r, r, red ?
    ["#ffc7ba","#e64a49","#941622","#510910","#a81d28"] :
    ["#bac0c7","#727780","#2a2d31","#111216","#3f4147"], [0,.15,.57,.89,1]);
  reflection(ctx,d,r,112,29,["#fff0",red ? "#ffc7b359" : "#ffffff6b","#fff0"]);
  reflection(ctx,d,r,47,26,["#fff0",red ? "#ffafa64a" : "#ffffff4f","#fff0"]);
  const crown = disc(r * .952);
  vertical(ctx, crown, -r, r, red ?
    ["#df4443","#ba1f29","#91131b","#670913"] :
    ["#4c4f55","#27292f","#232429","#111216"]);
  radial(ctx,crown,["#ffffff19","#00000026","#00000000","#ffffff1c"],
    0,0,r * .952,[.9,.93,.982,1]);
  stroke(ctx, disc(r * .931), red ? "#68081166" : "#03030655", .45);
  const b = r * .844, bowl = disc(b);
  vertical(ctx, bowl, -b, b, red ?
    ["#650813","#8f0f18","#b91d27","#d32f36","#ed605a"] :
    ["#090a0d","#17181d","#212227","#32353a","#53565c"], [0,.14,.52,.9,1]);
  radial(ctx, bowl, ["#00000000","#00000000","#00000012","#00000036"], 0, b * .22, b * 1.23, [0,.52,.85,1]);
  radial(ctx, bowl, ["#ffffff00","#ffffff00","#ffffff0c","#00000017"], 0, 0, b, [0,.84,.97,1]);
  const bevel = ctx.createLinearGradient(0,-b,0,b);
  bevel.addColorStop(0,"#00000078");
  bevel.addColorStop(.55,"#ffffff00");
  bevel.addColorStop(1,red ? "#ffb49b94" : "#ffffff60");
  stroke(ctx,disc(b),bevel,.82);
  blast(ctx, d);
  if (down) vertical(ctx, d, -r, r, ["#0000008a","#00000030","#00000033"]);
  if (active) radial(ctx, d, ["#ff182400","#ff352937","#ff564f8c"], 0, 0, r, [.89,.97,1]);
}

function buttonSeat(ctx, { look, r }, needs = 0) {
  const start = look === "start";
  flange(ctx, r < 62, start);
  ctx.save();
  ctx.translate(0, -1.5);
  if (look === "boost") scalePlate(ctx, needs);
  else {
    const bore = start ? 76 : 82.5;
    vertical(ctx, disc(bore), -bore, bore, ["#17171c","#08090b","#313339"]);
    stroke(ctx, disc(bore - 2.5), "#000000a0", 2);
    if (start) light(ctx, disc(72.5), 4.4, true, 5, true);
  }
  ctx.restore();
}

function socket(ctx, size, red, start, down, active) {
  ctx.save();
  ctx.translate(0, -1.5);
  // Underside of the cap. The little rim of light is exposed when it bottoms.
  ctx.save();
  ctx.translate(0, 3.7);
  const wall = disc(size);
  linear(ctx, wall, red ?
    ["#41060a","#931321","#4e080f","#680a13","#8c111a","#400408"] :
    ["#08090d","#34363b","#0c0d10","#141519","#2d3035","#08090a"],
    -size,0,size,0,[0,.11,.38,.68,.9,1]);
  stroke(ctx, wall, "#00000099", .95);
  ctx.restore();
  const lens = disc(start ? 72.5 : size + 3.8);
  if (active) {
    light(ctx, lens, start ? 6.6 : 3.5, true, start ? 12 : 8);
  } else if (down) {
    // Contact without ignition. Only the unlit diffuser comes into view.
    stroke(ctx, lens, "#0b0c0f", 5);
    stroke(ctx, lens, "#858993", 2.5);
  }
  ctx.restore();
}

export function paintBigWell(ctx, { x, y, r }, t) {
  shift(ctx, x, y, r / 100, () => {
    recess(ctx, disc(100), t.recess, -100, 200, 1.1);
    drop(ctx, disc(95), 8, 6, "#000000bf");
    fill(ctx, disc(95), "#0c0d11");
  });
}

const keyBounds = { x: -104, y: -104, w: 208, h: 208 };
const dialBounds = { x: -94, y: -94, w: 188, h: 188, align: true };
const capY = depth => -1.5 - 4.3 + 6.5 * depth;

export function paintBigKey(ctx, key, state, cache) {
  const { x, y, r, look, label, needs = 0 } = key;
  const { down, charge, burning, depth, level } = state;
  const boost = look === "boost", start = look === "start", disconnect = start && label === "DISCONNECT";
  const red = look === "fire" || disconnect;
  const on = boost && (isReady(key, charge ?? 1) || burning);
  const active = boost ? burning : down;
  const size = boost ? 54 : start ? 65 : 73;
  const face = size - (down ? 1.7 : 0);
  const part = (name, id, paint, bounds = key.bounds ?? keyBounds) =>
    cache(key.button + "/" + name, id, bounds, paint, r / 100);
  shift(ctx, x, y, r / 100, () => {
    const threshold = boost && charge != null ? needs : 0;
    part("collar", threshold, off => buttonSeat(off, key, threshold));
    if (boost) part("dial", [level, on, burning].join(), off => chargeArc(off, level, on, burning), dialBounds);
    part(active ? "lit" : down ? "unlit" : "socket", disconnect ? "disconnect" : look, off => socket(off, size, red, start, down, active));

    // Keep both end positions as pictures. Only the face and its lettering travel.
    if (depth !== Number(down)) {
      ctx.translate(0, capY(depth));
      const zoom = (size - 1.7 * depth) / face;
      ctx.scale(zoom, zoom);
      ctx.translate(0, -capY(Number(down)));
    }
    part("cap/" + [down, on, active].join("/"), label, off => {
      off.save();
      off.translate(0, capY(Number(down)));
      cap(off, face, red, down, active);
      const lit = active || on;
      const ink = lit ? "#fff" : boost ? "#878a90" : red ? "#f5e6e2" : "#cdd0d4";
      if (disconnect) {
        paintLeaveMark(off, [0, -20], 17, true);
        off.translate(0, 21);
      }
      legend(off, label, start ? 36 : boost ? 19 : red ? 20.5 : 20, face, r / 100, ink, lit);
      off.restore();
    });
  });
}

const isReady = (key, full) => full > 0 && full >= (key.needs || 0) - 1e-6;
/** Whether boost burns, as in the game: from the press on once it is ready, and then until it is let go or
 *  empty. `was` is the answer of the frame before. */
export function burns(key, was, { down, charge = null }) {
  const full = charge ?? 1;
  return key.look === "boost" && !!down && full > 0 && (!!was || isReady(key, full));
}

// Only the length of the line lags. Readiness and ignition always use the game's charge.
export function advanceKey(state, key, down, charge, ms, reduced) {
  const full = charge ?? 1, target = Number(down);
  const last = state.depth ?? 0, previous = state.level ?? full;
  const changed = state.down !== down || state.charge !== charge;
  state.down = down;
  state.charge = charge;
  state.burning = burns(key, state.burning, state);
  state.depth = reduced ? target : down ? Math.min(1, last + ms / 60) : Math.max(0, last - ms / 120);
  const gap = reduced || previous === full ? 0 : (full - previous) * Math.exp(-ms / 90);
  state.level = Math.abs(gap) < .001 ? full : full - gap;
  return changed || state.depth !== last || state.level !== previous;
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
