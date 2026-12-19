// Adapted from the Controller+ SDK. Copyright 2026 Controller+ contributors.
// See ../sdk/LICENSE.md for the SDK terms.
// Pack the whole raised deck, including collars and a clear 0.3-diameter margin.
// Sizes are in CSS pixels. Browser checks sample the rendered shell and rounded deck.
export function remoteLayout(width, height, { hand = "right", buttons = 2, stick = false } = {}) {
  const landscape = width > height * 1.12;
  const sign = hand === "left" ? -1 : 1;
  let scale = Math.min(1.24, width / 350, height / 780);
  let railX, railWidth, deckX, deckY, packed;
  const pack = (dx, dy, horizontal = false) => {
    const controls = [
      ...(stick ? [{ id: "stick", x: 0, y: 0, size: 108, rim: 6 }] : []),
      { id: "a", x: horizontal && stick ? 130 : 0, y: !horizontal && stick ? 124 : 0, size: 96, rim: 10 },
      ...(buttons === 2 ? [{ id: "b", x: (horizontal && stick ? 130 : 0) + dx, y: (!horizontal && stick ? 124 : 0) + dy, size: 76, rim: 10 }] : []),
    ];
    for (const c of controls) c.clearance = c.size / 2 + c.rim + c.size * .31 + 2;
    const left = Math.min(...controls.map(c => c.x - c.clearance));
    const top = Math.min(...controls.map(c => c.y - c.clearance));
    const right = Math.max(...controls.map(c => c.x + c.clearance));
    const bottom = Math.max(...controls.map(c => c.y + c.clearance));
    return { controls, left, top, width: right - left, height: bottom - top };
  };
  if (landscape) {
    railWidth = Math.min(410, Math.max(208, width * .43 - 26));
    packed = pack(58, 96, true);
    scale = Math.min(1.24, (width - railWidth - 80) / packed.width, (height - 74) / Math.max(260, packed.height));
    railX = hand === "right" ? 24 : width - 24 - railWidth;
    const areaLeft = hand === "right" ? railX + railWidth + 22 : 28;
    const areaRight = hand === "right" ? width - 28 : railX - 22;
    deckX = (areaLeft + areaRight - packed.width * scale) / 2;
    deckY = (height - packed.height * scale) / 2;
  } else {
    railX = Math.max(28, 24 * scale);
    railWidth = width - railX * 2;
  }
  const headerTop = landscape ? 20 : 24 * scale;
  const headerHeight = Math.max(94, 112 * scale);
  const statusTop = headerTop + headerHeight + 22 * scale;
  const statusHeight = Math.max(94, 88 * scale);
  const aimHeight = landscape ? Math.max(44, Math.min(100 * scale, height - statusTop - statusHeight - 40))
    : Math.max(44, Math.min(100 * scale, (height - 590) * .3));
  const aimTop = statusTop + statusHeight + 10;
  if (!landscape) {
    const availableTop = aimTop + aimHeight + 14;
    const availableBottom = height - 52 * scale;
    const candidates = buttons === 2 ? [[64, 100], [82, 80], [106, 32], [112, 0]] : [[0, 0]];
    for (const [dx, dy] of candidates) {
      packed = pack(dx, dy);
      if (packed.height * scale <= availableBottom - availableTop && packed.width * scale <= width - 64) break;
    }
    scale = Math.min(scale, (width - 64) / packed.width, (availableBottom - availableTop) / packed.height);
    const preferredY = height * (stick ? .51 : .60) + packed.top * scale;
    deckY = Math.max(availableTop, Math.min(preferredY, availableBottom - packed.height * scale));
    deckX = (width - packed.width * scale) / 2 + sign * Math.min(8, width * .015);
  }
  const controls = Object.fromEntries(packed.controls.map(c => [c.id, {
    x: deckX + (sign === 1 ? c.x - packed.left : packed.width - (c.x - packed.left)) * scale,
    y: deckY + (c.y - packed.top) * scale, size: c.size * scale, rim: c.rim * scale,
  }]));
  return { landscape, scale, controls, header: { x: railX, y: headerTop, width: railWidth, height: headerHeight },
    status: { x: railX, y: statusTop, width: railWidth, height: statusHeight },
    aim: { x: railX, y: aimTop, width: railWidth - 60, height: aimHeight },
    deck: { x: deckX, y: deckY, width: packed.width * scale, height: packed.height * scale, radius: 60 * scale } };
}
