// Shared design units for painting, accessible targets and touch: the same numbers as the
// Controller+ apps (PadDesign.swift). The bounded shell uses tangent cubic curves, a gently
// dipped bridge and two rounded grips. Controls keep their sizes and stay near the safe edges.
import { clamp } from "../src/controls.mjs";
import { partsLayout, partsTargets, partsDpadTargets, partsCaptionBoxes } from "./gamepad-parts.mjs";

export const FACE_IDS = ["face.north", "face.east", "face.south", "face.west"];
/** SELECT and START lean like a classic pad's. */
export const PILL_ANGLE = -22;
export const BODY_MARGIN = 8;
export const PLASTIC_CLEARANCE = 6;
/** The safe sides reserve the island; the bottom also clears the home indicator. */
export const hardwareBounds = screen => ({
  left: Math.max(BODY_MARGIN, screen.side), right: screen.size[0] - Math.max(BODY_MARGIN, screen.side),
  top: BODY_MARGIN, bottom: screen.size[1] - Math.max(BODY_MARGIN, screen.bottom),
});
/** A gamepad keeps a real pad's proportions (Kaan, 11 November 2026): on a screen squarer than
 *  16:9 (a tablet) its canvas stays 16:9, fills the width and sits centred, the glass above and
 *  below it empty, instead of stretching the grips to the screen's height. Phones fill their
 *  screen as before. */
export const PAD_MIN_ASPECT = 16 / 9;

/**
 * The design size that fills a width x height box: 450 units tall, never narrower than 940 units
 * (a squarer screen gets a taller canvas instead). With `minAspect`, a box squarer than that gets
 * a canvas of that shape across its full width, centred `offset` CSS pixels below the box's top.
 * insets are CSS pixels of safe area at the box's left, right and bottom.
 */
export function screenFit(width, height, insets = {}, designHeight = 450, minAspect = 0) {
  if (!(width > 1 && height > 1)) return { size: [990, 450], scale: 0, side: 12, bottom: 8, corner: 0, offset: 0 };
  const aspect = Math.max(width / height, minAspect), w = Math.max(940, designHeight * aspect);
  const size = [w, w / aspect], scale = width / w, k = 1 / scale, offset = aspect > width / height ? (height - size[1] * scale) / 2 : 0;
  // A centred canvas leaves the home indicator in the empty glass below it.
  const sidePx = Math.max(insets.left || 0, insets.right || 0), bottomPx = Math.max(0, (insets.bottom || 0) - offset);
  return {
    size, scale, offset,
    side: Math.max(12, sidePx * k),
    bottom: Math.max(8, bottomPx * k),
    // The screen's own rounded corners (devices with a notch or home bar have them).
    corner: sidePx > 0 || (insets.bottom || 0) > 0 ? 52 * k : 0,
  };
}
/** The fit a gamepad view uses: a real pad's proportions on a tablet. The console menu fills
 *  the screen, its extra height going to its screen. */
export const padScreenFit = (width, height, insets = {}, consoleMode = false) => screenFit(width, height, insets, 450, consoleMode ? 0 : PAD_MIN_ASPECT);

export function padLayout({ complete = false, twoButtons = false, analog = false, compact = null, console: consoleMode = false, triggerStyle = "inner", screen = screenFit(0, 0), parts = null } = {}) {
  // A left part, a right part and a shoulder row (gamepad-parts.mjs). An unknown request is ignored.
  if (parts && !consoleMode) { const built = partsLayout(parts, { screen, triggerStyle, body: compact ? "compact" : "grip", start: compact?.start === true }); if (built) return built; }
  const [w, h] = screen.size, edge = screen.side + 10, floor = h - screen.bottom;
  let l;
  if (compact) {
    // Compact reference geometry: a 408-unit handheld, centred on tall tablet canvases.
    // Face colours and indices always follow the positional ID, even in the sparse layouts.
    const cy = (BODY_MARGIN + floor) / 2, dpad = [edge + 152, cy], face = [w - edge - 160, cy];
    const buttons = FACE_IDS.filter(id => compact.buttons?.some(b => b.id === id));
    l = {
      kind: "compact", dpad, arm: 100, recess: 126, face, spread: 96,
      radius: buttons.length === 1 ? 76 : buttons.length === 2 ? 62 : 50, dish: 160,
      leftStick: compact.move === "dpad" ? null : dpad, rightStick: null, well: 126, cap: 74,
      lcd: [w / 2 - 92, cy - 116, 184, 88], brand: [w / 2, cy - 146], brandSize: 23,
      select: null, start: compact.start === true ? [w / 2 + 55, cy + 114] : null,
      menu: [w / 2 - (compact.start === true ? 44 : 0), cy + 110], menuRadius: 23,
      pillLength: 68, pillThickness: 26, triggers: false, twoButtons: false, buttons,
      compactLabels: Object.fromEntries((compact.buttons || []).map(b => [b.id, String(b.label || "").slice(0, 12)])),
      bodyRadius: 84,
    };
  } else if (consoleMode) {
    const cy = h * .5 + 10, dpad = [edge + 104, cy], face = [w - edge - 116, cy];
    l = {
      kind: "console", gameMenu: consoleMode === "game", dpad, arm: 76, recess: 100, face, spread: 62, radius: 42, dish: 112, twoButtons: true,
      leftStick: null, rightStick: null, well: 0, cap: 0,
      lcd: [dpad[0] + 118, 20, face[0] - 130 - dpad[0] - 118, floor - 36],
      brand: [dpad[0], cy - 144], brandSize: 20,
      // A game's own menu (console: "game") has no use for SELECT, and its small round key is the phone's MENU.
      select: consoleMode === "game" ? null : [dpad[0], Math.min(floor - 34, cy + 140)], start: [face[0], Math.min(floor - 34, cy + 142)],
      menu: [face[0], cy - 152], menuRadius: 20, triggers: false, lobe: 0,
      pillLength: 74, pillThickness: 26,
    };
  } else if (complete) {
    // Sticks and face buttons in the upper row by the edges, D-pad and right stick lower and
    // inward, the screen and SELECT / MENU / START between them.
    const top = Math.max(202, h * 0.45), low = Math.min(floor - 90, top + 160);
    const left = [edge + 84 + 4, top], face = [w - edge - 132 - 4, top];
    // The screen cluster sits 9 units higher than the sticks' row and is 93 tall: START's name
    // stays clear of the right stick's well on narrow (safe-area) screens, the brand keeps its
    // room under the top edge, and SELECT, MENU and START get a clear gap under the screen
    // (Kaan: lower them and space them out a little).
    const lcd = [w / 2 - 80, top - 93, 160, 93];
    l = {
      kind: "complete", dpad: [left[0] + 160, low], arm: 62, recess: 80,
      face, spread: 84, radius: 42, dish: 132, twoButtons: false,
      leftStick: left, rightStick: [face[0] - 174, low], well: 84, cap: 52,
      lcd, brand: [w / 2, lcd[1] - 22], brandSize: 21,
      // SELECT, MENU and START: placed below by placeCenterKeys() for this screen.
      select: [w / 2 - 59, lcd[1] + lcd[3] + 28], start: [w / 2 + 59, lcd[1] + lcd[3] + 28], menu: [w / 2, lcd[1] + lcd[3] + 29],
      menuRadius: 18, triggers: true,
      bumperReach: left[0] + 116, bumperDepth: Math.min(54, top - 132 - 14),
      pillLength: 64, pillThickness: 25,
    };

  } else {
    const cy = Math.min(floor - 152, Math.max(250, h * 0.56));
    const dpad = [edge + 140, cy], face = [w - edge - 150, cy];
    // The screen takes the room between the two clusters.
    const room = (face[0] - 164) - (dpad[0] + 154);
    const lw = Math.min(236, room), lh = Math.min(160, lw * 0.68);
    const lcd = [w / 2 - lw / 2, Math.max(98, h * 0.43 - lh / 2), lw, lh];
    l = {
      kind: "classic", dpad, arm: 112, recess: 140,
      face, spread: 92, radius: 46, dish: 150, twoButtons,
      leftStick: analog ? dpad : null, rightStick: null, well: 122, cap: 74,
      lcd, brand: [w / 2, lcd[1] - 26], brandSize: 26,
      select: [w / 2 - 70, lcd[1] + lcd[3] + 44], start: [w / 2 + 70, lcd[1] + lcd[3] + 44], menu: [w / 2, lcd[1] + lcd[3] + 38],
      menuRadius: 20, triggers: false,
      bumperReach: dpad[0] + 96, bumperDepth: Math.min(68, cy - 140 - 34),
      pillLength: 74, pillThickness: 26,
    };

  }
  if (consoleMode) {
    // The two-button capsule extends beyond its circular dish. Move its column (with MENU and
    // START) and the LCD six units left, preserving the LCD size and leaving plastic at the
    // handheld's right edge.
    l.face[0] -= 6; l.lcd[0] -= 6; l.menu[0] -= 6; l.start[0] -= 6;
  } else if (!compact && !complete && l.lcd[2] < 200) {
    const shift = Math.min(15,(200-l.lcd[2])*.5);
    l.select[0] += shift; l.start[0] -= shift;
    if (l.lcd[2] < 180) { l.dpad[0] -= 4; l.face[0] += 4; }
  }
  l.triggerStyle = triggerStyle === "stacked" ? "stacked" : "inner";
  l.screen = screen;
  l.width = w;
  l.height = h;
  l.faceRadius = l.radius * (l.twoButtons ? 1.18 : 1);
  const [x, y] = l.face;
  l.faces = l.twoButtons ? [null, [x + 62, y - 40], [x - 62, y + 40], null]
    : [[x, y - l.spread], [x + l.spread, y], [x, y + l.spread], [x - l.spread, y]];
  if (compact) {
    l.faces = FACE_IDS.map((id, i) => !l.buttons.includes(id) ? null : l.buttons.length === 1 ? [x, y]
      : l.buttons.length === 2 ? [x + (l.buttons.indexOf(id) ? -70 : 70), y + (l.buttons.indexOf(id) ? 62 : -62)] : l.faces[i]);
  }
  l.hasDpad = compact ? compact.move === "dpad" : !l.leftStick || complete;
  // The full pad's SELECT, MENU and START find their spot now that every control is placed.
  if (complete) placeCenterKeys(l, w / 2, l.lcd[1] + l.lcd[3]);
  l.bounds = hardwareBounds(screen);
  // 84: the apps' console keeps its gold PRO key's well inside this corner.
  if (compact) { l.bounds.top = l.dpad[1] - 204; l.bounds.bottom = l.dpad[1] + 204; }
  else if (consoleMode) l.bodyRadius = 84;
  else {
    const full = l.kind === "complete", b = l.bounds;
    // Peak, side tangent and bottom tangent are independent: no control is scaled to fit a lobe.
    const top = full ? 58 : 64;
    l.grips = [
      { peak: [full ? l.leftStick[0] + 42 : l.dpad[0], top], side: [b.left, full ? l.leftStick[1] : l.dpad[1]], base: [l.dpad[0], b.bottom] },
      { peak: [l.face[0], top], side: [b.right, l.face[1]], base: [full ? l.rightStick[0] : l.face[0], b.bottom] },
    ];
    gentleCurves(l);
    // On a narrow safe canvas, lower wells approach the waist. Lower only the waist until
    // their 6-unit plastic border fits; neither the wells nor the rest of the shell is scaled.
    if (full) while (l.waist < b.bottom-8 && lowerWellsCrossBody(l)) l.waist += 1;
  }
  return l;
}
/** How far the edges between the grips curve inward, as a share of the span between the grips'
 *  peaks (top) and between their bases (bottom), and at most how many units: a mild, natural arc
 *  like a real pad's, the same on every layout (Kaan, 11 November 2026: never a deep dip or a
 *  pinched waist). At most a third of the old 14-unit dip and a quarter of the old 62-unit waist. */
export const TOP_DIP = .007, WAIST_RISE = .024, MOST_DIP = 4.5, MOST_RISE = 15;
/** Sets the bridge's dip (`topDip`, the top edge's height in the middle) and the waist (the
 *  bottom edge's) from the grips. */
export function gentleCurves(l) {
  const [left, right] = l.grips;
  l.topDip = Math.max(left.peak[1], right.peak[1]) + Math.min(MOST_DIP, Math.abs(right.peak[0] - left.peak[0]) * TOP_DIP);
  l.waist = l.bounds.bottom - Math.min(MOST_RISE, Math.abs(right.base[0] - left.base[0]) * WAIST_RISE);
  return l;
}

// SELECT, MENU and START find their spot on each screen (Kaan: responsive on its own, keys at
// their ideal place for the screen's size and shape). [minimum, ideal] offsets from the screen's
// centre line and its bottom edge: as low and as far apart as looks right, never closer than the
// minimum, and only as far as each key's name stays clear of the D-pad and the right stick
// (notched phones keep the minimum; roomy screens get the ideal).
const CENTER_KEYS = { dx: [59, 66], dy: [28, 35] };
function placeCenterKeys(l, cx, screenBottom) {
  l.nameGap = centreNameGap(l);
  let best = null;
  for (let dy = CENTER_KEYS.dy[1]; dy >= CENTER_KEYS.dy[0]; dy--)
    for (let dx = CENTER_KEYS.dx[1]; dx >= CENTER_KEYS.dx[0]; dx--) {
      const select = [cx - dx, screenBottom + dy], start = [cx + dx, screenBottom + dy];
      if (nameClearance(l, select, l.dpad, l.recess) < 4 || nameClearance(l, start, l.rightStick, l.well) < 4) continue;
      // A game's caption under each key (padCaptionBoxes) stays off the controls too.
      if (!captionClear(l, select) || !captionClear(l, start)) continue;
      const score = (dy - CENTER_KEYS.dy[0]) / (CENTER_KEYS.dy[1] - CENTER_KEYS.dy[0]) + (dx - CENTER_KEYS.dx[0]) / (CENTER_KEYS.dx[1] - CENTER_KEYS.dx[0]);
      if (!best || score > best.score) best = { dx, dy, score };
    }
  const { dx, dy } = best || { dx: CENTER_KEYS.dx[0], dy: CENTER_KEYS.dy[0] };
  l.select = [cx - dx, screenBottom + dy]; l.start = [cx + dx, screenBottom + dy]; l.menu = [cx, screenBottom + dy + 1];
  // Where the keys had to take the closest spot (a notched phone), START's name can meet the right
  // stick's well at the design's gap: there the gap closes only as far as keeps both names clear,
  // never under the gap they had before the keys sat in wells.
  while (l.nameGap > MIN_NAME_GAP && (nameClearance(l, l.select, l.dpad, l.recess) < 4 || nameClearance(l, l.start, l.rightStick, l.well) < 4)) l.nameGap -= .5;
}
function captionClear(l, key) {
  const [x, y, w, h] = [key[0] - 21, key[1] + 43, 42, 12];
  const circles = [...l.faces.filter(Boolean).map((c) => [c, l.faceRadius]), [l.dpad, l.arm], [l.leftStick, l.well], [l.rightStick, l.well]];
  return circles.every(([c, r]) => !c || Math.hypot(Math.max(x - c[0], c[0] - x - w, 0), Math.max(y - c[1], c[1] - y - h, 0)) >= r);
}
/** How far a key's printed name (about 32 x 7.5 units, along the lean) stays outside a round well. */
export function nameClearance(l, key, well, radius) {
  const a = PILL_ANGLE * Math.PI / 180, at = labelCenter(l, key, keyNameGap(l));
  let closest = Infinity;
  for (let i = -16; i <= 16; i += .5) for (const j of [-3.75, 3.75]) {
    const p = [at[0] + i * Math.cos(a) - j * Math.sin(a), at[1] + i * Math.sin(a) + j * Math.cos(a)];
    closest = Math.min(closest, Math.hypot(p[0] - well[0], p[1] - well[1]));
  }
  return closest - radius;
}

/** The design canvas fills the box's width at one scale (and its height, unless a tablet's
 *  canvas sits centred); hardware keeps its own black margin. */
export function padViewport(width, height, l) {
  return { scale: l.screen.scale > 0 && width > 1 && height > 1 ? l.screen.scale : 0, x: 0, y: l.screen.offset || 0 };
}

/** SELECT, START and MENU's names are printed flat on the shell, as a controller's are (Kaan, 18
 *  Dec 2026): one size for every name, the full pad's a little smaller and closer to its keys.
 *  The gaps run from the key's edge to the name's centre (labelCenter), and from MENU's edge. */
export const centreNameSize = l => l.kind === "complete" ? 10 : 11;
export const centreNameGap = l => l.kind === "complete" ? 12 : 14;
export const menuNameGap = l => l.kind === "complete" ? 11 : 13;
/** The closest a name may come to its key on a tight screen: where it sat before the wells. */
export const MIN_NAME_GAP = 9;
/** The gap SELECT's and START's names are printed at: the design's, unless the keys sit on a
 *  screen too tight for it (placeCenterKeys, and the parts layouts' placeSmallKeys). */
export const keyNameGap = l => l.nameGap ?? centreNameGap(l);
/** The centre of a key's printed name: straight below it along its lean. */
export function labelCenter(l, c, gap) {
  const a = PILL_ANGLE * Math.PI / 180, d = l.pillThickness / 2 + gap;
  return [c[0] - Math.sin(a) * d, c[1] + Math.cos(a) * d];
}
/** The full DISCONNECT name sits below the key row, clear of MENU and its cap. */
export function padDisconnectLabelBox(l) {
  return l.select ? [l.select[0] - 48, l.select[1] + 28, 96, 14] : null;
}
/** Generous shoulder hit strips at the screen edges. [x, y, w, h]. */
export function shoulderHit(l, left, trigger = false) {
  const f = shoulderFlap(l, left, false), edge = f.innerX;
  const x = left ? -20 : edge, w = left ? edge + 20 : l.width - edge + 20;
  const wells = l.pods ? l.pods.map(e=>[e.center,e.radius]) : [[l.face,l.dish],...[l.leftStick,l.rightStick].filter(Boolean).map(p=>[p,l.well]),...(l.hasDpad?[[l.dpad,l.recess]]:[])];
  let bottom = l.grips[left ? 0 : 1].peak[1] + 36;
  for (const [p,r] of wells) {
    const dx = Math.max(x-p[0],p[0]-(x+w),0);
    if (dx < r) bottom = Math.min(bottom,p[1]-Math.sqrt(r*r-dx*dx)-2);
  }
  if (l.triggers && l.triggerStyle === "inner") {
    const t=innerTrigger(l,left),a=Math.abs(t.angle)*Math.PI/180;
    const height=Math.max(t.thickness+14,44/(l.screen.scale||1));
    bottom=Math.min(bottom,t.center[1]-(Math.sin(a)*(t.length+14)+Math.cos(a)*height)/2-2);
  }
  if (l.triggers && l.triggerStyle === "stacked") return trigger ? [x, -20, w, 52] : [x, 32, w, bottom-32];
  return [x, -20, w, bottom+20];
}
export const bumperRect = (l, left) => shoulderHit(l, left);
/** The printed name sits on the flap's face, where it is widest. */
export function shoulderLabel(l, left, trigger = false) {
  if (trigger && l.triggerStyle === "inner") return innerTrigger(l, left).center;
  const f = shoulderFlap(l, left, trigger), g = l.grips[left ? 0 : 1], sign = left ? 1 : -1;
  // A bumper's name is printed on its front face (between the crease and the shell); a top
  // trigger's on the band it shows above its bumper, a little further out.
  const x = g.peak[0] + sign * f.labelDx, along = f.labelDx / Math.max(1, Math.abs(f.end[0] - g.peak[0]));
  const thick = flap => flap.T + (flap.te - flap.T) * along, edge = bridgeY(l, left, x);
  if (trigger) return [x, edge - thick(f) + flapDepth(f) / 2];
  return [x, edge - (thick(f) - flapDepth(f)) / 2];
}
/** How deep a flap's lit top face is, above its darker front face (thinner on a thin flap). */
export const FLAP_DEPTH = 15;
export const flapDepth = f => Math.min(FLAP_DEPTH, f.T * .36);
/** The size a shoulder's name is printed at: as large as its face allows. */
export function shoulderLabelSize(l, left, trigger = false) {
  const f = shoulderFlap(l, left, trigger), along = f.labelDx / Math.max(1, Math.abs(f.end[0] - l.grips[left ? 0 : 1].peak[0]));
  const face = trigger ? flapDepth(f) : f.T + (f.te - f.T) * along - flapDepth(f);
  return Math.min(trigger ? 17 : 22, face * (trigger ? 1.25 : .95));
}
/** A shoulder is a large flap behind the shell: its outer edge is the grip's own upper curve
 *  stretched upward by T (so it wraps down the outer side, thinning to nothing where the grip
 *  meets the safe edge), and along the top it follows the bridge toward the middle, ending in a
 *  thick rounded end. T is how far it stands above the grip's top. */
export function shoulderFlap(l, left, trigger = false) {
  const g = l.grips[left ? 0 : 1], py = g.peak[1], stacked = l.triggers && l.triggerStyle === "stacked";
  const T = trigger ? py - 10 : stacked ? py - 30 : Math.min(42, py - 18);
  const reach = trigger ? .44 : .5, end = bridgePoint(l, left, reach), te = T * (trigger ? .6 : .7);
  const sign = left ? 1 : -1, cap = te * .9;
  return { T, reach, end, te, cap, innerX: end[0] + sign * cap, labelDx: Math.abs(end[0] - g.peak[0]) * (trigger ? .06 : .22), top: py - T };
}
/** The shell's top edge from a grip's peak (u = 0) to the dip in the middle (u = 1). */
export function bridgePoint(l, left, u) {
  const [px, py] = l.grips[left ? 0 : 1].peak, mid = l.width / 2, s = mid - px, v = 1 - u;
  const P = [[px, py], [px + s * .35, py], [mid - s * .25, l.topDip], [mid, l.topDip]];
  return [0, 1].map(i => v*v*v*P[0][i] + 3*v*v*u*P[1][i] + 3*v*u*u*P[2][i] + u*u*u*P[3][i]);
}
/** The bridge's height at x (between the peak and the middle). */
function bridgeY(l, left, x) {
  let lo = 0, hi = 1;
  const px = l.grips[left ? 0 : 1].peak[0], toward = Math.sign(l.width / 2 - px);
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if ((bridgePoint(l, left, m)[0] - x) * toward < 0) lo = m; else hi = m; }
  return bridgePoint(l, left, (lo + hi) / 2)[1];
}
/** Kept for callers that want a shoulder's box: the flap's visible extent. */
export function shoulderBand(l, left, trigger = false) {
  const f = shoulderFlap(l, left, trigger), g = l.grips[left ? 0 : 1];
  const x0 = Math.min(g.side[0], f.innerX), x1 = Math.max(g.side[0], f.innerX);
  return { x: x0, y: f.top, w: x1 - x0, h: g.peak[1] + 14 - f.top, r: 0 };
}
export function traceShoulder(l, p, left, trigger = false) {
  if (l.shoulderRow === "none") return p; // a parts layout without shoulder keys
  const k = .5522847498307936, g = l.grips[left ? 0 : 1], f = shoulderFlap(l, left, trigger), sign = left ? 1 : -1;
  const [px, py] = g.peak, [sx, sy] = g.side, b = sy - py + f.T, top = py - f.T;
  const q = [f.end[0], f.end[1] - f.te], dq = Math.abs(q[0] - px), r = [q[0] + sign * f.cap, bridgeY(l, left, q[0] + sign * f.cap) + 12];
  // Start just inside the shell below the side point, so the flap's hidden part stays hidden.
  p.moveTo(sx + sign * 12, sy + 10); p.lineTo(sx, sy);
  // Up the outer side: the grip's quarter, stretched up by T.
  p.bezierCurveTo(sx, sy - b * k, px + (sx - px) * k, top, px, top);
  // Along the top toward the middle, following the bridge's fall.
  p.bezierCurveTo(px + sign * dq * .4, top, q[0] - sign * dq * .35, q[1], q[0], q[1]);
  // A thick rounded end that turns down into the shell.
  p.bezierCurveTo(q[0] + sign * f.cap * k, q[1], r[0], r[1] - (r[1] - q[1]) * k, r[0], r[1]);
  // Back through the inside of the shell (hidden by it).
  p.lineTo(px + sign * dq * .3, py + 60); p.closePath();
  return p;
}
export const shoulderPath = (l,left,trigger=false) => traceShoulder(l,new Path2D(),left,trigger);

/** Trace the same bounded cubic outline into a canvas path or a test recorder.
 * Outer quarters use the ellipse tangent constant; bridge and waist keep horizontal tangents and
 * the same gentle curve, top and bottom. */
export function traceBody(l, p) {
  const b = l.bounds;
  if (["console", "compact"].includes(l.kind)) { p.roundRect(b.left,b.top,b.right-b.left,b.bottom-b.top,l.bodyRadius); return p; }
  const [left,right] = l.grips, k = .5522847498307936, mid = l.width/2;
  const top = (g, reverse) => {
    const [x,y]=g.peak, span=mid-x;
    if (!reverse) p.bezierCurveTo(x+span*.35,y,mid-span*.25,l.topDip,mid,l.topDip);
    else p.bezierCurveTo(mid-span*.25,l.topDip,x+span*.35,y,x,y);
  };
  p.moveTo(...left.peak); top(left,false); top(right,true);
  const outer = g => {
    const [x,y]=g.peak,[sx,sy]=g.side,[bx,by]=g.base;
    p.bezierCurveTo(x+(sx-x)*k,y,sx,sy-(sy-y)*k,sx,sy);
    p.bezierCurveTo(sx,sy+(by-sy)*k,bx+(sx-bx)*k,by,bx,by);
  };
  outer(right);
  const rs=right.base[0]-mid,ls=mid-left.base[0];
  p.bezierCurveTo(right.base[0]-rs*.35,b.bottom,mid+rs*.25,l.waist,mid,l.waist);
  p.bezierCurveTo(mid-ls*.25,l.waist,left.base[0]+ls*.35,b.bottom,...left.base);
  const [x,y]=left.peak,[sx,sy]=left.side,[bx,by]=left.base;
  p.bezierCurveTo(bx+(sx-bx)*k,by,sx,sy+(by-sy)*k,sx,sy);
  p.bezierCurveTo(sx,sy-(sy-y)*k,x+(sx-x)*k,y,x,y);
  p.closePath(); return p;
}
export const bodyOutlinePath = l => traceBody(l, new Path2D());
export const bodyPath = l => traceBody(l, new Path2D());
/** The flaps that stand behind the shell, back to front, as [left, trigger] pairs: the bumpers,
 *  and behind them the triggers when those are stacked above. */
// A parts controller may have no shoulder keys at all; then it has no flaps, and the glow does not trace any.
export const shoulderFlaps = l => ["console", "compact"].includes(l.kind) || l.shoulderRow === "none" ? []
  : (l.triggers && l.triggerStyle === "stacked" ? [true, false] : [false]).flatMap(trigger => [[true, trigger], [false, trigger]]);
/** Every path the pad's body is painted from, shoulders and stacked triggers included. Together
 *  they are its silhouette, the shape the glow behind the body follows (body-glow.mjs). */
export const padSilhouette = l => [bodyPath(l), ...shoulderFlaps(l).map(([left, trigger]) => shoulderPath(l, left, trigger))];

/** The body's outline as points (arcs and curves sampled), for layout checks without a canvas. */
export function bodyPolygon(l) {
  const pts = []; let at = [0, 0];
  traceBody(l, {
    moveTo(x, y) { at = [x, y]; pts.push(at); },
    lineTo(x, y) { at = [x, y]; pts.push(at); },
    arc(x, y, r, a, b) {
      if (b < a) b += Math.PI * 2;
      const n = Math.max(1, Math.ceil((b - a) / (Math.PI / 90)));
      for (let i = 1; i <= n; i++) { const t = a + (b - a) * i / n; at = [x + r * Math.cos(t), y + r * Math.sin(t)]; pts.push(at); }
    },
    bezierCurveTo(ax, ay, bx, by, x, y) {
      const s = at;
      for (let i = 1; i <= 64; i++) { const t = i / 64, u = 1 - t; at = [u*u*u*s[0] + 3*u*u*t*ax + 3*u*t*t*bx + t*t*t*x, u*u*u*s[1] + 3*u*u*t*ay + 3*u*t*t*by + t*t*t*y]; pts.push(at); }
    },
    roundRect(x,y,w,h,r) {
      r=Math.min(r,w/2,h/2); this.moveTo(x+r,y); this.lineTo(x+w-r,y);
      this.arc(x+w-r,y+r,r,-Math.PI/2,0); this.lineTo(x+w,y+h-r);
      this.arc(x+w-r,y+h-r,r,0,Math.PI/2); this.lineTo(x+r,y+h);
      this.arc(x+r,y+h-r,r,Math.PI/2,Math.PI); this.lineTo(x,y+r);
      this.arc(x+r,y+r,r,Math.PI,Math.PI*1.5);
    },
    closePath() {},
  });
  return pts;
}
function lowerWellsCrossBody(l) {
  const pts=bodyPolygon(l);
  const inside=([x,y])=>{let yes=false;for(let i=0,j=pts.length-1;i<pts.length;j=i++){
    const [ax,ay]=pts[i],[bx,by]=pts[j];
    if((ay>y)!==(by>y)&&x<(bx-ax)*(y-ay)/(by-ay)+ax)yes=!yes;
  }return yes;};
  return [[l.dpad,l.recess],[l.rightStick,l.well]].some(([c,r])=>{
    for(let k=0;k<180;k++){const a=k*Math.PI/90;
      if(!inside([c[0]+Math.cos(a)*(r+PLASTIC_CLEARANCE+.1),c[1]+Math.sin(a)*(r+PLASTIC_CLEARANCE+.1)]))return true;
    }return false;
  });
}

/** Arc length for the light that travels around the native outline. */
export function bodyOutlineLength(l) {
  let length=0, at=[0,0], start=at;
  const path={
    moveTo(x,y){at=[x,y];start=at;},
    lineTo(x,y){length+=Math.hypot(x-at[0],y-at[1]);at=[x,y];},
    arc(x,y,r,a,b){length+=r*(b-a);at=[x+r*Math.cos(b),y+r*Math.sin(b)];},
    bezierCurveTo(ax,ay,bx,by,x,y){const p=at;for(let i=1;i<=64;i++){const t=i/64,u=1-t;this.lineTo(u*u*u*p[0]+3*u*u*t*ax+3*u*t*t*bx+t*t*t*x,u*u*u*p[1]+3*u*u*t*ay+3*u*t*t*by+t*t*t*y);}},
    roundRect(x,y,w,h,r){r=Math.min(r,w/2,h/2);length=2*(w+h-4*r)+Math.PI*2*r;},
    closePath(){this.lineTo(...start);},
  };
  traceBody(l,path);return length;
}
/** L2 and R2 dip toward the screen, following the shell's top edge down from the grips, as a real
 *  pad's buttons sit (and as in the apps). Never the other way: tipped up toward the middle they
 *  look drawn. */
export const innerTriggerAngle = (left) => (left ? 8 : -8);
/** L2 / R2 inside the shell, either side of the screen's top corners (dual-stick pad). */
export function innerTrigger(l, left) {
  if (l.partTriggers) return l.partTriggers[left ? 0 : 1];
  // L2 / R2 slightly longer and larger than they were (Kaan).
  const length = 90, thickness = 36, dx = l.lcd[2] / 2 + 52;
  // As in the apps, unless a wide safe area pushed the face buttons' dish close: then both rise
  // a little, so R2 keeps clear of the dish.
  let y = l.lcd[1] - 2;
  for (let k = 0; k < 20 && dishGap(l, [l.width / 2 + dx, y], length, thickness, innerTriggerAngle(false)) < 0; k++) y -= 1;
  // The visible recess is 6 units wider than the key. Keep that recess off the face dish too.
  for (let k=0;k<20 && dishGap(l,[l.width/2+dx,y],length+12,thickness+12,innerTriggerAngle(false))<2;k++) y-=1;
  return { center: [l.width / 2 + (left ? -1 : 1) * dx, y], length, thickness, angle: innerTriggerAngle(left) };
}
/** How far a rotated pill stays outside the face buttons' dish (negative when it overlaps). */
function dishGap(l, c, length, thickness, angle) {
  const a = -angle * Math.PI / 180, dx = l.face[0]-c[0], dy = l.face[1]-c[1];
  const x = dx*Math.cos(a)-dy*Math.sin(a), y = dx*Math.sin(a)+dy*Math.cos(a);
  // A pill is a line segment with round caps, not its bounding rectangle. Testing the
  // rectangle used to move both triggers up unnecessarily on the reference phone.
  return Math.hypot(Math.max(0,Math.abs(x)-(length-thickness)/2),y)-thickness/2-l.dish;
}

/** Bounding boxes are in screen coordinates, even when #turn rotates the pad. */
export function padPoint(clientX, clientY, bounds, viewport, turn = 0) {
  let x = clientX - bounds.left, y = clientY - bounds.top;
  if (turn === 90) [x, y] = [y, bounds.width - x];
  if (turn === -90) [x, y] = [bounds.height - y, x];
  return [(x - viewport.x) / viewport.scale, (y - viewport.y) / viewport.scale];
}

export function dpadDirections(point, center, arm, { fourWay = false, held = null } = {}) {
  const x = (point[0] - center[0]) / arm, y = (point[1] - center[1]) / arm;
  if (Math.hypot(x, y) < (held?.octant != null ? .14 : .2)) {
    if (held) held.octant = null;
    return [];
  }
  const angle = Math.atan2(y, x);
  // Menus use four directions: a diagonal would also press left or right, which changes a setting.
  if (fourWay) return [[15], [13], [14], [12]][(Math.round(angle / (Math.PI / 2)) + 4) % 4];
  let octant = (Math.round(angle / (Math.PI / 4)) + 8) % 8;
  if (held) {
    const delta = angle - held.octant * Math.PI / 4;
    if (held.octant != null && Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta))) <= 26 * Math.PI / 180) octant = held.octant;
    held.octant = octant;
  }
  return [[15], [15, 13], [13], [13, 14], [14], [14, 12], [12], [12, 15]][octant];
}

/** Menus: a thumb rocking up and down crosses the left or right side of the cross, so once a
 *  finger (`source`, kept per pointer) has pressed up or down, its left and right are ignored
 *  until it lifts. */
export function menuDirections(dirs, source) {
  if (dirs.includes(12) || dirs.includes(13)) source.vertical = true;
  return source.vertical ? dirs.filter((d) => d !== 14 && d !== 15) : dirs;
}

// Touch input uses the whole well. Painted cap travel varies by layout.
// Match iOS and Android, including the quiet center and outer margin.
export function touchStickVector(point, center, radius) {
  const dx = point[0] - center[0], dy = point[1] - center[1];
  const length = Math.hypot(dx, dy);
  if (!Number.isFinite(radius) || radius <= 0 || !Number.isFinite(length) || length <= radius * .04) return [0, 0];
  const t = Math.min(1, (length / radius - .04) / .92);
  const gain = t * (.8 + .2 * t) / length;
  return [dx * gain, dy * gain];
}

export function stickVector(point, center, travel) {
  const x = (point[0] - center[0]) / travel, y = (point[1] - center[1]) / travel;
  const length = Math.max(1, Math.hypot(x, y));
  return [clamp(x / length), clamp(y / length)];
}

/** Four disjoint direction boxes; the circle includes their corners and diagonal input. */
export function dpadTargets(l) {
  if (l.parts) return partsDpadTargets(l);
  const side=Math.max(l.arm*.7,44/(l.screen.scale||1)),reach=Math.max(l.arm*.66,side);
  return [["dpad.up",0,-1],["dpad.down",0,1],["dpad.left",-1,0],["dpad.right",1,0]].map(([id,dx,dy])=>({id,center:[l.dpad[0]+dx*reach,l.dpad[1]+dy*reach],width:side,height:side}));
}
export function padTargets(l) {
  if (l.parts) return partsTargets(l);
  const circle = (id, center, radius, kind = "button") => ({ id, center, radius, kind });
  const targets = l.faces.flatMap((c, i) => c ? [circle(FACE_IDS[i], c, l.faceRadius * (l.practice ? 1.06 : 1.12))] : []);
  const half = Math.max(l.menuRadius * 1.5, 22 / (l.screen.scale || 1));
  const menuHalf = ["console", "compact"].includes(l.kind) ? half : l.menuRadius;
  const a = l.menu[0]-menuHalf, b = l.menu[0]+menuHalf;
  const box = (id,c,left,right,h,kind="button") => ({id,center:c,rect:[left,Math.max(0,c[1]-h/2),right-left,Math.min(l.height,c[1]+h/2)-Math.max(0,c[1]-h/2)],kind});
  targets.push(box("options",l.menu,l.menu[0]-menuHalf,l.menu[0]+menuHalf,half*2,"menu"));
  const ph = Math.max(l.pillThickness+22,half*2), pw = Math.max(l.pillLength+16,half*2);
  for (const [id,c,left] of [["menu.select",l.select,true],["menu.start",l.start,false]]) {
    if (!c) continue;
    const x0 = c[0]-pw/2, x1=c[0]+pw/2;
    targets.push(box(id,c,l.kind==="console"&&!l.practice?x0:left?x0:Math.max(b,x0),l.kind==="console"&&!l.practice?x1:left?Math.min(a,x1):x1,ph));
  }
  if (l.kind === "complete") {
    for (const left of [true, false]) {
      if (l.triggerStyle === "stacked") continue;
      const t = innerTrigger(l, left);
      targets.push({ id: `trigger.${left ? "left" : "right"}`, center: t.center, width: t.length + 14, height: Math.max(t.thickness + 14,44/(l.screen.scale||1)), angle: t.angle, kind: "button" });
    }
  }
  if (l.hasDpad) targets.push(circle("dpad", l.dpad, Math.max(l.recess,...dpadTargets(l).map(t=>Math.hypot(Math.abs(t.center[0]-l.dpad[0])+t.width/2,Math.abs(t.center[1]-l.dpad[1])+t.height/2))), "dpad"));
  for (const [i, c] of [l.leftStick, l.rightStick].entries())
    if (c) targets.push(circle(`stick.${i ? "right" : "left"}`, c, l.well, "stick"));
  // Bumpers: their band along the top edge, a little generous downward.
  for (const left of ["console", "compact"].includes(l.kind) ? [] : [true, false]) {
    if (l.triggers && l.triggerStyle === "stacked") {
      const rect=shoulderHit(l,left,true), [x,y,w,h]=rect, from=Math.max(0,x), to=Math.min(l.width,x+w), top=Math.max(0,y);
      targets.push({ id: `trigger.${left ? "left" : "right"}`, center: [(from+to)/2,(top+y+h)/2], rect, kind: "shoulder" });
    }
    targets.push({ id: `shoulder.${left ? "left" : "right"}`, center: shoulderLabel(l, left), rect: shoulderHit(l, left), kind: "shoulder" });
  }
  return targets;
}

/** Caption boxes are plain design numbers, shared with ports and geometry checks. */
export function padCaptionBoxes(l) {
  if (l.parts) return partsCaptionBoxes(l);
  const out = {};
  l.faces.forEach((c, i) => { if (c) out[FACE_IDS[i]] = [c[0] - l.faceRadius * .9, c[1] + l.faceRadius + 7, l.faceRadius * 1.8, 18]; });
  if (l.hasDpad) out.dpad = [l.dpad[0] - 70, l.dpad[1] + (l.kind === "complete" ? -l.recess - 25 : l.recess + 8), 140, 16];
  for (const [i, c] of [l.leftStick, l.rightStick].entries()) if (c) out[`stick.${i ? "right" : "left"}`] =
    [c[0] - 75, c[1] + (i ? -l.well - 25 : l.well + 8), 150, 16];
  if (!["console","compact"].includes(l.kind)) {
    for (const left of [true,false]) {
      const c=shoulderLabel(l,left),side=left?"left":"right";
      const x=c[0]+(left?24:-104),y=Math.max(bridgeY(l,left,x),bridgeY(l,left,x+80))+6;
      // As tall as a face button's caption: a key name here was printed at about half that size.
      out[`shoulder.${side}`]=[x,y,80,18];
      if(l.triggers){const t=shoulderLabel(l,left,true);out[`trigger.${side}`]=l.triggerStyle==="inner"?[t[0]-38,t[1]+24,76,18]:[x,y+22,80,18];}
    }
    for(const [id,c]of [["menu.select",l.select],["menu.start",l.start]])out[id]=[c[0]-21,c[1]+43,42,12];
  }
  return out;
}

export function hitPad(l, point) {
  // START's expanded touch box must never steal a landing inside a stick well.
  const targets = padTargets(l);
  const stick = !l.parts && targets.find(t => t.kind === "stick" && Math.hypot(point[0]-t.center[0],point[1]-t.center[1]) <= t.radius);
  return stick || targets.find(t => {
    let x = point[0] - t.center[0], y = point[1] - t.center[1];
    if (t.rect) {
      const [rx, ry, rw, rh] = t.rect;
      return point[0] >= rx && point[0] <= rx + rw && point[1] >= ry && point[1] <= ry + rh;
    }
    if (t.radius) return Math.hypot(x, y) <= t.radius;
    const a = -(t.angle || 0) * Math.PI / 180;
    [x, y] = [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
    return Math.abs(x) <= t.width / 2 && Math.abs(y) <= t.height / 2;
  }) || null;
}
