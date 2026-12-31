// Practice uses the same coordinate systems as the controls. Only the picture is measured in
// physical pixels. Snap its origin as well as its size so a column never straddles two pixels.
import { hardwareBounds, padLayout, shoulderFlap } from "./gamepad-layout.mjs";
import { remoteLayout } from "./remote-layout.mjs";

function display(cx, top, roomW, roomH, density, side, end, w = 192, h = 128) {
  const z = Math.max(1, Math.floor(Math.min(roomW * density / w, roomH * density / h)));
  const glass = { x: Math.round(cx * density - w * z / 2) / density, y: Math.round((top + end) * density) / density,
    w: w * z / density, h: h * z / density };
  const bezel = { x: glass.x - side, y: glass.y - end, w: glass.w + 2 * side, h: glass.h + 2 * end };
  return { glass, bezel, z };
}

// Only the foot is behind the shell. The touch target includes the empty glass above
// the cartridge, including the space above a centred tablet pad.
export function practiceKey(l) {
  const gap = trigger => shoulderFlap(l, false, trigger).innerX - shoulderFlap(l, true, trigger).innerX;
  const room = l.triggers && l.triggerStyle === "stacked" ? Math.min(gap(false), gap(true)) : gap(false);
  const w = Math.min(172, room - 24), y = Math.max(10, l.topDip - 42), h = l.topDip + 10 - y;
  return { x: (l.width - w) / 2, y, w, h, center: [l.width / 2, (y + l.topDip) / 2],
    hitHeight: Math.max(40, (l.screen.offset || 0) + (y + h) * l.screen.scale) };
}

export function scanPadLayout(options) {
  const l = padLayout(options);
  return { ...l, home: practiceKey(l) };
}

export function practicePadLayout(screen, dpr, sticks = false, acceptEast = true) {
  const l = padLayout({ screen, console: "game" }), b = l.bounds;
  const width = b.right - b.left, height = b.bottom - b.top, cx = (b.left + b.right) / 2;
  const panel = display(cx, b.top + 12, width - 2 * 214 - 28, height - 172, (screen.scale || 1) * dpr, 14, 11);
  const f = panel.bezel, row = f.y + f.h + 34;
  const y = b.top + height * .55, dpad = [b.left + 114, y], x = b.right - 118, face = [x, y];
  // Keep the classic row's pitch and lean. Centre the brand in the plastic below the names.
  // Where the picture loses a whole zoom step keep the print close to its keys.
  const brandY = Math.min(row + 82, (row + 40 + b.bottom) / 2);
  const faces = [[x, y - 58], [x + 58, y], [x, y + 58], [x - 58, y]];
  if (sticks) {
    // Leave 16 above the well for the groove and the shadow. A stays on the outside
    // whichever lettering the player picked. The positional IDs carry the player's colours.
    const dx = acceptEast ? 28 : -28;
    faces.splice(0, 4, null, [x + dx, y - 136], [x - dx, y - 136], null);
  }
  return { ...l, ...panel, practice: true, lcd: [f.x, f.y, f.w, f.h], brand: [cx, brandY], brandSize: 20,
    select: [cx - 70, row], menu: [cx, row], start: [cx + 70, row],
    hasDpad: !sticks, dpad, arm: 74, recess: 98, face, faces, spread: 58, radius: 38, dish: 102,
    twoButtons: sticks, faceRadius: sticks ? 24 : 38, well: 96, cap: 58,
    leftStick: sticks ? dpad : null, rightStick: sticks ? face : null };
}

// Start from surfaceLayout's cockpit so the pedals, their travel and the printed names
// remain exactly where they are on a connected controller. Each key retains its core slot.
export function practiceSurfaceLayout(base, dpr, keys) {
  const b = hardwareBounds(base.fit), width = b.right - b.left, height = b.bottom - b.top;
  const cx = (b.left + b.right) / 2, wheel = base.mode === "wheel";
  // Reserve the two eight-unit seams before choosing a zoom. Split spare width evenly
  // between the consoles, leaving any excess beyond 250 as black beside the housing.
  const panel = display(cx, b.top + 2, width - 2 * (222 + 8) - 24, Math.min(290, .62 * height), (base.scale || 1) * dpr, 12, 12);
  const pod = Math.min(250, (width - panel.bezel.w - 16) / 2), gap = width - 2 * pod;
  const pods = [b.left, b.right - pod].map(x => ({ x, y: b.top, w: pod, h: height }));
  const L = { ...base, ...panel, practice: true, hood: panel.bezel, pods, cx, big: [] };
  for (const [i, name] of ["menu", "center", "start", "select"].entries()) {
    const x = pods[i >> 1].x + pod * (i % 2 ? .72 : .28), y = b.top + 38;
    L[name] = { ...base[name], x: x - 20, y: y - 20, w: 40, h: 40, center: [x, y] };
  }
  // The names finish at 76. Start the thumb area ten below. The pedal well runs from
  // 6 to 98 from the outside edge, so the gap beside it begins at 98.
  const top = b.top + 86, middle = (top + b.bottom) / 2, available = b.bottom - top;
  const pair = keys.some(k => k.slot === 2);
  for (const key of keys) {
    const right = key.slot !== 0;
    if (wheel || !right) {
      const dx = (pod + 98) / 2;
      L.big.push({ ...key, x: right ? b.right - dx : b.left + dx, y: middle, r: Math.min(56, (pod - 98) / 2 - 10) });
    } else {
      // Put the secondary flight key above the main one, one thumb-width further in.
      // Two equal vertical lanes keep the collars apart even on a short phone.
      const extra = key.slot === 2, shift = pair ? (extra ? -1 : 1) : 0;
      L.big.push({ ...key, x: b.right - pod / 2 + shift * 16, y: middle + shift * available / 4,
        r: Math.min(extra ? 56 : 84, pod / 2 - Math.abs(shift) * 16 - 10, available / (pair ? 4 : 2) - 10) });
    }
  }
  const bottom = panel.bezel.y + panel.bezel.h;
  if (wheel) {
    const R = Math.min(gap / 2 - 10, 176), thick = Math.max(32, R * .22);
    Object.assign(L, { R, cy: bottom + 14 + R, thick, innerR: R - thick, hubR: Math.max(36, R * .25) });
  } else {
    // The complete square, screws included, fits between two eight-unit seams.
    const size = Math.min(150, gap - 16, b.bottom - bottom - 16), dial = size / 226, cy = (bottom + b.bottom) / 2;
    Object.assign(L, { cy, plateSize: size, dial, R: size * .44, screwOffset: size / 2 - 26 * dial,
      plate: { x: cx - size / 2, y: cy - size / 2, w: size, h: size } });
  }
  return L;
}

export function practiceRemoteLayout(width, height, hand, dpr) {
  // Sideways the deck is independent of the display, so we can size it straight away.
  const normal = remoteLayout(width, height, { hand, deckTop: 0 }), rail = normal.header;
  // Keep the Remote's own seven-unit frame, eight-unit key gap and 44-unit row.
  // Upright, reserve a short deck (the 150-unit trigger scaled to 100) and room for
  // the brand. Sideways the deck has its own rail, so the glass can use the full height.
  const footer = normal.landscape ? 14 : 14 + 230 * 100 / 150 + 38;
  const panel = display(rail.x + rail.width / 2, rail.y, rail.width - 14,
    height - rail.y - 14 - 8 - 44 - footer, dpr, 7, 7, 160, 144);
  const { x, y, w, h } = panel.bezel;
  const keys = { x: rail.x, y: y + h + 8, width: rail.width, height: 44, columns: 3 };
  // Let the existing thumb-deck packer choose the most generous diagonal that fits.
  const l = normal.landscape ? normal : remoteLayout(width, height, { hand, deckTop: keys.y + keys.height + 14 });
  return { ...l, ...panel, practice: true, header: { x, y, width: w, height: h }, keys, aim: null };
}
