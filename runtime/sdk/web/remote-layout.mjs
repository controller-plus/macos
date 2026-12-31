/** The Remote's sculpted body in a width x height box of CSS pixels, as SVG path data: the one
 *  outline its shell, its finish and the glow behind it (body-glow.mjs) are all drawn from. Its
 *  waist leaves the thumb pad and the screens, 26 pixels from the box, clear of its bright rim;
 *  sideways the lower corners are tighter, because a screen reaches into one of them. */
export const remoteOutline = (w, h) => {
  const corner = w > h * 1.12 ? 50 : 72, bend = corner * 7 / 12;
  return `M44 3H${w-44}Q${w-3} 3 ${w-3} 48V${h*.31}C${w-3} ${h*.43} ${w-22} ${h*.47} ${w-19} ${h*.58}L${w-12} ${h*.84}C${w-9} ${h*.96} ${w-bend} ${h-3} ${w-corner} ${h-3}H${corner}C${bend} ${h-3} 9 ${h*.96} 12 ${h*.84}L19 ${h*.58}C22 ${h*.47} 3 ${h*.43} 3 ${h*.31}V48Q3 3 44 3Z`;
};
export const remoteBodyPath = (w, h) => new Path2D(remoteOutline(w, h));

// Pack the whole raised deck, including collars and a clear 0.3-diameter margin.
// Sizes are in CSS pixels. Browser checks sample the rendered shell and rounded deck.
export function remoteLayout(width, height, { hand = "right", buttons = 2, stick = false, stickHand = "same", deckTop = null } = {}) {
  const landscape = width > height * 1.12;
  const sign = hand === "left" ? -1 : 1;
  // A stick for the other thumb (stickHand: "other"): on a phone held sideways like a gun, the
  // hand that supports its far end walks while the hand at the near end aims and fires. The
  // stick then leaves the keys' deck for the very corner of the far end, where that thumb lands:
  // a controller's stick, as large as one (a well of 150 pixels at full size). Nothing comes
  // within 40 pixels of its well; the status screens and the small keys move over and narrow to
  // make room, to 200 pixels at the least, and on a shorter phone everything shrinks together.
  // Upright (Kaan, 13 Nov: "is it too hard to make this change" with an arrow from the deck's
  // stick to the top left corner, "and a regular size joystick"), the stick is in the top corner
  // too, the same size: held like a gun with the screen kept upright, that is where the far
  // hand's thumb lands. The four small keys move beside it, two by two, 40 pixels clear of its
  // well; the status screen keeps its whole width below them, then the aim glass, then FIRE and
  // CALIBRATE low by the hand. Where the screen is too narrow for a 100-pixel well and two
  // 52-pixel keys (their words shrink to fit), the stick stays on the deck.
  if (stick && stickHand === "other" && !landscape) {
    const WELL = 150, CLEAR = 40, KEY = 52, GAP = 8, s = Math.min(1, (width - 26 - 28 - CLEAR - 2 * KEY - GAP) / WELL);
    if (WELL * s >= 100) {
      const r = WELL * s / 2, right = hand === "right", block = 2 * 44 + GAP;
      // The screens start 40 pixels under the well too (a thumb that slips off the stick must not
      // open the status screen's details); the rest moves down as far as the small keys' row left.
      const headerY = 24 + Math.max(2 * r, block) + CLEAR, shift = headerY - (14 + 52);
      // The rest as it would be without the stick, moved down by the stick's row.
      const below = remoteLayout(width, height - shift, { hand, buttons, stick: false }), move = r => ({ ...r, y: r.y + shift });
      const controls = Object.fromEntries(Object.entries(below.controls).map(([id, c]) => [id, { ...c, y: c.y + shift }]));
      controls.stick = { x: right ? 28 + r : width - 28 - r, y: 24 + r, size: 2 * r, rim: 0 };
      const keysX = right ? 28 + 2 * r + CLEAR : 26, keysWidth = width - 26 - 28 - 2 * r - CLEAR;
      return { ...below, scale: below.scale, controls,
        header: { ...below.header, y: headerY },
        keys: { x: keysX, y: 24 + r - block / 2, width: keysWidth, height: block, columns: 2 },
        aim: move(below.aim), deck: move(below.deck),
        pad: { x: right ? 4 : width - 28 - 2 * r - CLEAR / 2, y: 4, width: 24 + 2 * r + CLEAR / 2, height: 2 * r + 46, radius: 0 } };
    }
  }
  if (stick && stickHand === "other" && landscape) {
    const keys = remoteLayout(width, height, { hand, buttons, stick: false });
    const WELL = 150, CLEAR = 40, LEAST = 200, deckUnits = keys.deck.width / keys.scale;
    const s = Math.min(keys.scale, (width - 26 - 14 - 28 - CLEAR - LEAST) / (deckUnits + WELL)), f = s / keys.scale;
    if (Math.min(...Object.values(keys.controls).map(c => c.size * f)) >= 44 && WELL * s >= 100) {
      const r = WELL * s / 2, right = hand === "right", deckWidth = deckUnits * s;
      const deckX = right ? width - 26 - deckWidth : 26, deckY = Math.min(12, (height - keys.deck.height * f) / 2);
      const controls = Object.fromEntries(Object.entries(keys.controls).map(([id, c]) => [id, { x: deckX + (c.x - keys.deck.x) * f, y: deckY + (c.y - keys.deck.y) * f, size: c.size * f, rim: c.rim * f }]));
      controls.stick = { x: right ? 28 + r : width - 28 - r, y: 24 + r, size: 2 * r, rim: 0 };
      const from = right ? 28 + 2 * r + CLEAR : deckX + deckWidth + 14, to = right ? deckX - 14 : width - 28 - 2 * r - CLEAR;
      const railWidth = Math.min(330, to - from), railX = (from + to - railWidth) / 2;
      return { ...keys, scale: s, controls, header: { ...keys.header, x: railX, width: railWidth }, keys: { ...keys.keys, x: railX, width: railWidth },
        aim: { ...keys.aim, x: railX, width: railWidth }, deck: { x: deckX, y: deckY, width: deckWidth, height: keys.deck.height * f, radius: keys.deck.radius * f },
        // Where a thumb takes the stick: its corner of the shell, up to half way across the clear gap.
        pad: { x: right ? 4 : width - 28 - 2 * r - CLEAR / 2, y: 4, width: 24 + 2 * r + CLEAR / 2, height: 2 * r + 46, radius: 0 } };
    }
  }
  let scale = Math.min(1.24, width / 330, height / 760);
  let railX, railWidth, deckX, deckY, packed;
  // Two keys and no stick is a trigger and a second key (a light gun's FIRE): the first key is
  // larger and sits by the edge of the hand that holds the phone, where that thumb lands
  // without stretching; the second is smaller and further in. Upright that is low on the phone.
  // Sideways the phone is held like a gun, on its long edge with the thumb coming over the top
  // edge at the hand's end: the trigger is then the upper key (`high`), at the top.
  const trigger = buttons === 2 && !stick, sizeA = trigger ? 150 : 124, sizeB = 80;
  const pack = (dx, dy, horizontal = false, compact = "", high = false) => {
    const faceX = horizontal && stick ? compact === "narrow" ? 106 : compact === "short" ? 114 : buttons === 2 ? 132 : 148 : 0;
    const faceY = stick ? horizontal ? compact === "narrow" ? 43 : compact === "short" ? 20 : 24 : 148 : 0;
    const controls = [
      ...(stick ? [{ id: "stick", x: 0, y: 0, size: 108, rim: 6 }] : []),
      { id: "a", x: faceX + (buttons === 2 ? dx : 0), y: faceY + (buttons === 2 && !high ? dy : 0), size: sizeA, rim: 10 },
      ...(buttons === 2 ? [{ id: "b", x: faceX, y: faceY + (high ? dy : 0), size: sizeB, rim: 10 }] : []),
    ];
    // The margin stays above 16 CSS pixels even at the smallest 44px key. A trigger keeps only
    // that least margin of the deck around it (30 units, 16 pixels at its smallest), so it
    // reaches for the edge.
    for (const c of controls) c.clearance = c.size / 2 + c.rim + (trigger && c.id === "a" ? 30 : c.size * .31 + 5);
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
    const minimumScale = 44 / (buttons === 2 ? sizeB : stick ? 108 : 124);
    const portraitScale = Math.max(deckTop == null ? minimumScale : 100 / sizeA,remoteLayout(Math.min(520, height - 16), width + 24, { hand, buttons, stick }).scale);
    const candidates = [
      ...(trigger ? [pack(height < 330 ? 150 : 92, height < 330 ? 58 : 138, false, "", true), ...[[104,120],[118,104],[150,30],[154,22]].map(([x,y]) => pack(x, y, true, "", true))]
        : [pack(height < 330 ? 132 : 82, height < 330 ? 58 : 132, !(stick && height < 330 && buttons === 2)),
          ...[[96,112],[110,100],[136,32],[140,24],...(stick?[[68,107]]:[])].map(([x,y]) => pack(x, y, true))]),
      ...(stick && buttons === 2 ? [pack(86,93,true,"short"),pack(70,106,true,"narrow")] : []),
      ...(stick ? [pack(136,32), pack(140,24)] : []),
    ];
    if (deckTop != null) {
      // On a short sideways Remote, yield rail width before shrinking A below 100.
      const least = 100 / sizeA;
      const fit = candidates.filter(c => c.height * least <= height - 64);
      if (fit.length) railWidth = Math.min(railWidth, width - 58 - Math.min(...fit.map(c => c.width)) * least);
    }
    const fit = candidate => Math.min(portraitScale, (width - railWidth - 58) / candidate.width, (height - 64) / candidate.height);
    packed = candidates.find(candidate => fit(candidate) >= portraitScale - .001)
      ?? candidates.reduce((best, candidate) => fit(candidate) > fit(best) ? candidate : best);
    scale = fit(packed);
    railX = hand === "right" ? 26 : width - 26 - railWidth;
    const areaLeft = hand === "right" ? railX + railWidth + 6 : 26;
    const areaRight = hand === "right" ? width - 26 : railX - 6;
    // A trigger's deck sits at the top and against the end the hand holds; the others in the middle.
    deckX = trigger ? (hand === "right" ? areaRight - packed.width * scale : areaLeft) : (areaLeft + areaRight - packed.width * scale) / 2;
    deckY = trigger ? Math.min(12, (height - packed.height * scale) / 2) : (height - packed.height * scale) / 2;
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
    const availableBottom = height - (height >= 650 && (deckTop == null || height - deckTop > 260) ? 72 : 38);
    const candidates = trigger ? [pack(92, 138), pack(104, 120), pack(118, 104), pack(150, 30), pack(154, 22)]
      : buttons === 2 ? [pack(82, 132), pack(96, 112), pack(110, 100), pack(136, 32), pack(140, 24)] : [pack(0, 0)];
    if (stick) candidates.push(pack(82, 132, true),pack(68,107,true));
    if (stick && buttons === 2) candidates.push(pack(86,93,true,"short"),pack(70,106,true,"narrow"));
    // Keep a useful motion window and full touch targets. A short phone packs the
    // thumb deck sideways; it never turns the 3D display back into an aim strip.
    let best;
    const limit = deckTop == null ? scale : 1.24;
    for (const top of deckTop == null ? [aimTop + aimHeight + 14, aimTop + 142] : [deckTop]) {
      for (const candidate of candidates) {
        const size = Math.min(limit, (width - 52) / candidate.width, (availableBottom - top) / candidate.height);
        if (Math.min(...candidate.controls.map(c => c.size * size)) < 44) continue;
        // Keep the generous diagonal when it fits at the intended key size.
        if (!best || size > best.scale + .001) best = { packed: candidate, scale: size, top };
        if (size >= limit - .001) break;
      }
      if (best) break;
    }
    if (!best) {
      const candidate = candidates.at(-1);
      const top = deckTop ?? aimTop + 142;
      best = { packed: candidate, scale: Math.min(limit, (width - 52) / candidate.width, (availableBottom - top) / candidate.height), top };
    }
    ({ packed, scale } = best);
    const availableTop = best.top;
    if (deckTop == null) aimHeight = availableTop - aimTop - 14;
    // A trigger's deck sits low and against the side of the hand; the others high and in the middle.
    deckY = availableTop + Math.max(0, availableBottom - availableTop - packed.height * scale) * (trigger ? .8 : .22);
    // A little toward the hand that holds the phone, as far as the pad keeps the screens' own margin.
    const side = (width - packed.width * scale) / 2;
    deckX = trigger ? (sign === 1 ? width - 26 - packed.width * scale : 26) : side + sign * Math.min(8, width * .015, Math.max(0, side - 26));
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

/** CENTER, VIEW, MOTION and MENU, where the page shows them inside a layout's `keys`: one row, the other
 *  way round for the left hand, or two by two beside a stick in the corner. */
export function remoteSmallKeys({ keys }, hand = "right") {
  const columns = keys.columns || 4, gap = columns === 2 ? 8 : 6, width = (keys.width - gap * (columns - 1)) / columns;
  const names = columns === 3 ? ["center", "close", "menu"] : ["center", "view", "motion", "menu"];
  return Object.fromEntries(names.map((id, i) => {
    const at = columns !== 2 && hand === "left" ? columns - 1 - i : i;
    return [id, { x: keys.x + at % columns * (width + gap), y: keys.y + Math.floor(at / columns) * (44 + gap), width, height: 44 }];
  }));
}

/** Where a finish leaves the body plain, each part in its own shape: under the screens, the small keys, the thumb
 *  pad and the printed name. */
export function remoteBacking(l, width, height, hand = "right") {
  const middle = l.landscape ? l.deck.x + l.deck.width / 2 : width / 2;
  return [{ ...l.header, radius: 14 }, ...(l.aim ? [{ ...l.aim, radius: 14 }] : []), l.deck, ...Object.values(remoteSmallKeys(l, hand)).map(k => ({ ...k, radius: 22 })),
    { x: middle - 52, y: height - 26, width: 104, height: 18, radius: 9 }];
}
