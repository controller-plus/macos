/** The Remote's sculpted body in a width x height box of CSS pixels, as SVG path data: the one
 *  outline its shell, its finish and the glow behind it (body-glow.mjs) are all drawn from. */
export const remoteOutline = (w, h) => `M44 3H${w-44}Q${w-3} 3 ${w-3} 48V${h*.31}C${w-3} ${h*.43} ${w-29} ${h*.47} ${w-25} ${h*.58}L${w-16} ${h*.84}C${w-12} ${h*.96} ${w-42} ${h-3} ${w-72} ${h-3}H72C42 ${h-3} 12 ${h*.96} 16 ${h*.84}L25 ${h*.58}C29 ${h*.47} 3 ${h*.43} 3 ${h*.31}V48Q3 3 44 3Z`;
export const remoteBodyPath = (w, h) => new Path2D(remoteOutline(w, h));

// Pack the whole raised deck, including collars and a clear 0.3-diameter margin.
// Sizes are in CSS pixels. Browser checks sample the rendered shell and rounded deck.
export function remoteLayout(width, height, { hand = "right", buttons = 2, stick = false } = {}) {
  const landscape = width > height * 1.12;
  const sign = hand === "left" ? -1 : 1;
  let scale = Math.min(1.24, width / 330, height / 760);
  let railX, railWidth, deckX, deckY, packed;
  const pack = (dx, dy, horizontal = false, compact = "") => {
    const faceX = horizontal && stick ? compact === "narrow" ? 106 : compact === "short" ? 114 : buttons === 2 ? 132 : 148 : 0;
    const faceY = stick ? horizontal ? compact === "narrow" ? 43 : compact === "short" ? 20 : 24 : 148 : 0;
    const controls = [
      ...(stick ? [{ id: "stick", x: 0, y: 0, size: 108, rim: 6 }] : []),
      { id: "a", x: faceX + (buttons === 2 ? dx : 0), y: faceY + (buttons === 2 ? dy : 0), size: 124, rim: 10 },
      ...(buttons === 2 ? [{ id: "b", x: faceX, y: faceY, size: 80, rim: 10 }] : []),
    ];
    // The margin stays above 16 CSS pixels even at the smallest 44px key.
    for (const c of controls) c.clearance = c.size / 2 + c.rim + c.size * .31 + 5;
    const left = Math.min(...controls.map(c => c.x - c.clearance));
    const top = Math.min(...controls.map(c => c.y - c.clearance));
    const right = Math.max(...controls.map(c => c.x + c.clearance));
    const bottom = Math.max(...controls.map(c => c.y + c.clearance));
    return { controls, left, top, width: right - left, height: bottom - top };
  };
  if (landscape) {
    railWidth = Math.min(450, Math.max(234, width * .45));
    // Match the same phone in portrait, including its 20px/24px side gutters
    // and 12px top/bottom gutters. Flatten the deck before shrinking its keys.
    const minimumScale = 44 / (buttons === 2 ? 80 : stick ? 108 : 124);
    const portraitScale = Math.max(minimumScale,remoteLayout(Math.min(520, height - 16), width + 24, { hand, buttons, stick }).scale);
    const candidates = [
      pack(height < 330 ? 132 : 82, height < 330 ? 58 : 132, !(stick && height < 330 && buttons === 2)),
      ...[[96,112],[110,100],[136,32],[140,24],...(stick?[[68,107]]:[])].map(([x,y]) => pack(x, y, true)),
      ...(stick && buttons === 2 ? [pack(86,93,true,"short"),pack(70,106,true,"narrow")] : []),
      ...(stick ? [pack(136,32), pack(140,24)] : []),
    ];
    const fit = candidate => Math.min(portraitScale, (width - railWidth - 48) / candidate.width, (height - 64) / candidate.height);
    packed = candidates.find(candidate => fit(candidate) >= portraitScale - .001)
      ?? candidates.reduce((best, candidate) => fit(candidate) > fit(best) ? candidate : best);
    scale = fit(packed);
    railX = hand === "right" ? 26 : width - 26 - railWidth;
    const areaLeft = hand === "right" ? railX + railWidth + 6 : 22;
    const areaRight = hand === "right" ? width - 22 : railX - 6;
    deckX = (areaLeft + areaRight - packed.width * scale) / 2;
    deckY = (height - packed.height * scale) / 2;
  } else {
    railX = 26;
    railWidth = width - railX * 2;
  }
  const headerTop = landscape ? 10 : 14;
  // Heading, route, three game lines and one notice always have reserved rows.
  // A connection update must never move an active key or the motion glass.
  const headerHeight = height < 600 ? 100 : 104;
  const keysTop = headerTop + headerHeight + 8;
  const aimTop = keysTop + 44 + 8;
  let aimHeight = landscape ? Math.min(320, height - aimTop - 12) : Math.min(290, Math.max(144, height * .30));
  if (!landscape) {
    const availableBottom = height - (height >= 650 ? 72 : 38);
    const candidates = buttons === 2 ? [pack(82, 132), pack(96, 112), pack(110, 100), pack(136, 32), pack(140, 24)] : [pack(0, 0)];
    if (stick) candidates.push(pack(82, 132, true),pack(68,107,true));
    if (stick && buttons === 2) candidates.push(pack(86,93,true,"short"),pack(70,106,true,"narrow"));
    // Keep a useful motion window and full touch targets. A short phone packs the
    // thumb deck sideways; it never turns the 3D display back into an aim strip.
    let best;
    for (const motionHeight of [aimHeight, 128]) {
      for (const candidate of candidates) {
        const size = Math.min(scale, (width - 52) / candidate.width, (availableBottom - aimTop - motionHeight - 14) / candidate.height);
        if (Math.min(...candidate.controls.map(c => c.size * size)) < 44) continue;
        // Keep the generous diagonal when it fits at the intended key size.
        if (!best || size > best.scale + .001) best = { packed: candidate, scale: size, motionHeight };
        if (size >= scale - .001) break;
      }
      if (best) break;
    }
    if (!best) {
      const candidate = candidates.at(-1);
      best = { packed: candidate, scale: Math.min(scale, (width - 52) / candidate.width, (availableBottom - aimTop - 142) / candidate.height), motionHeight: 128 };
    }
    ({ packed, scale, motionHeight: aimHeight } = best);
    const availableTop = aimTop + aimHeight + 14;
    deckY = availableTop + Math.max(0, availableBottom - availableTop - packed.height * scale) * .22;
    deckX = (width - packed.width * scale) / 2 + sign * Math.min(8, width * .015);
  }
  const controls = Object.fromEntries(packed.controls.map(c => [c.id, {
    x: deckX + (sign === 1 ? c.x - packed.left : packed.width - (c.x - packed.left)) * scale,
    y: deckY + (c.y - packed.top) * scale, size: c.size * scale, rim: c.rim * scale,
  }]));
  // Bold 10px CENTER/MOTION legends need 58px keys, including their padding.
  // On a narrow rail the row can extend onto the surrounding shell.
  const keyWidth = Math.max(252, railWidth);
  const keyX = landscape ? hand === "left" ? railX + railWidth - keyWidth : railX : railX - (keyWidth - railWidth) / 2;
  return { landscape, scale, controls, header: { x: railX, y: headerTop, width: railWidth, height: headerHeight },
    keys: { x: keyX, y: keysTop, width: keyWidth, height: 44 },
    aim: { x: railX, y: aimTop, width: railWidth, height: aimHeight },
    deck: { x: deckX, y: deckY, width: packed.width * scale, height: packed.height * scale, radius: 60 * scale } };
}
