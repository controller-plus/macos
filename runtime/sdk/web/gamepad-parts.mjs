// Build-your-own controllers: a left part, a right part and a shoulder row on the pad's body.
// A side can hold two parts: a stick or a D-pad under its buttons, or one of those two under the
// other. The first sits up and out, under the thumb; the second lower and further in, as on a
// two-stick gamepad. Such a side is a part of its own ("buttons-9-over-stick"), so a phone that
// does not know it ignores the request and shows the nearest built-in layout.
// Pure numbers, no canvas: ids, names, default targets, geometry and fitting. The drawing is in
// gamepad-parts-paint.mjs. The four built-in layouts are named combinations and keep their own
// code path in gamepad-layout.mjs; everything else is laid out here with the same numbers.
import { BUTTONS, STANDARD_LABELS } from "../src/controls.mjs";
import { PILL_ANGLE, PLASTIC_CLEARANCE, BODY_MARGIN, hardwareBounds, screenFit, padScreenFit, padLayout, padTargets, padCaptionBoxes, bodyPolygon, labelCenter, centreNameGap, keyNameGap, MIN_NAME_GAP, innerTrigger, innerTriggerAngle, gentleCurves } from "./gamepad-layout.mjs";

/** The two parts of a side that has two: the upper one, then the one under it. */
const PAIRS = Object.freeze({
  "stick-dpad": ["stick", "dpad"], "stick-buttons": ["buttons-4", "stick"], "dpad-over-stick": ["dpad", "stick"],
  "buttons-2-over-stick": ["buttons-2", "stick"], "buttons-2-over-dpad": ["buttons-2", "dpad"], "buttons-4-over-dpad": ["buttons-4", "dpad"],
  "buttons-6-over-stick": ["buttons-6", "stick"], "buttons-6-over-dpad": ["buttons-6", "dpad"], "buttons-9-over-stick": ["buttons-9", "stick"], "buttons-9-over-dpad": ["buttons-9", "dpad"],
});
/** The first nine are the parts every phone that knows parts has; the rest need second parts. */
export const PART_IDS = Object.freeze(["dpad", "stick", "stick-dpad", "buttons-2", "buttons-4", "buttons-6", "buttons-9", "stick-buttons", "none",
  "dpad-over-stick", "buttons-2-over-stick", "buttons-2-over-dpad", "buttons-4-over-dpad", "buttons-6-over-stick", "buttons-6-over-dpad", "buttons-9-over-stick", "buttons-9-over-dpad"]);
export const SHOULDER_IDS = Object.freeze(["none", "lr", "lr-triggers"]);
/** The parts a picker offers first: one part each. Every other part is one of these with a second under it. */
export const FIRST_IDS = Object.freeze(["dpad", "stick", "buttons-2", "buttons-4", "buttons-6", "buttons-9", "none"]);
/** What a side's second part can be. */
export const SECOND_IDS = Object.freeze(["stick", "dpad"]);
export const PART_NAMES = Object.freeze({
  dpad: "D-pad", stick: "Stick", "stick-dpad": "Stick over D-pad", "buttons-2": "Two buttons", "buttons-4": "Four buttons",
  "buttons-6": "Six buttons", "buttons-9": "Nine buttons", "stick-buttons": "Stick with four buttons", none: "Nothing",
  "dpad-over-stick": "D-pad over stick", "buttons-2-over-stick": "Two buttons over stick", "buttons-2-over-dpad": "Two buttons over D-pad", "buttons-4-over-dpad": "Four buttons over D-pad",
  "buttons-6-over-stick": "Six buttons over stick", "buttons-6-over-dpad": "Six buttons over D-pad", "buttons-9-over-stick": "Nine buttons over stick", "buttons-9-over-dpad": "Nine buttons over D-pad",
});
/** Short enough for one LCD row's value. */
export const PART_SHORT = Object.freeze({
  dpad: "D-pad", stick: "Stick", "stick-dpad": "Stick+Dpad", "buttons-2": "2 buttons", "buttons-4": "4 buttons",
  "buttons-6": "6 buttons", "buttons-9": "9 buttons", "stick-buttons": "Stick+4", none: "Nothing",
  "dpad-over-stick": "Dpad+Stick", "buttons-2-over-stick": "2+Stick", "buttons-2-over-dpad": "2+D-pad", "buttons-4-over-dpad": "4+D-pad",
  "buttons-6-over-stick": "6+Stick", "buttons-6-over-dpad": "6+D-pad", "buttons-9-over-stick": "9+Stick", "buttons-9-over-dpad": "9+D-pad",
});
export const SHOULDER_NAMES = Object.freeze({ none: "No shoulder keys", lr: "L and R", "lr-triggers": "L and R with triggers" });
export const SHOULDER_SHORT = Object.freeze({ none: "None", lr: "L R", "lr-triggers": "L R L2 R2" });
/** Today's layouts are named combinations. */
export const NAMED_PARTS = Object.freeze({
  classic: Object.freeze({ left: "dpad", right: "buttons-4", shoulders: "lr" }),
  full: Object.freeze({ left: "stick-dpad", right: "stick-buttons", shoulders: "lr-triggers" }),
  stick: Object.freeze({ left: "stick", right: "buttons-4", shoulders: "lr" }),
  two: Object.freeze({ left: "dpad", right: "buttons-2", shoulders: "lr" }),
});
export const PART_HELP = Object.freeze({
  "part-left": "What sits under your left thumb.",
  "part-right": "What sits under your right thumb.",
  "part-shoulders": "The keys on top: none, L and R, or with L2 and R2.",
  "part-left-2": "A stick or a D-pad under the left part, further in.",
  "part-right-2": "A stick or a D-pad under the right part, further in.",
});
const SIDES = ["left", "right"];
const DIAMOND = ["face.south", "face.east", "face.west", "face.north"];
/** The colour of a button that has none on a gamepad: the D-pad's dark rubber. */
export const RUBBER = 4;
/** Slot order, the gamepad button each slot takes when it is free, and the printed defaults: the
 *  letters A, B, X and Y have the gamepad's colours, everything else is dark. */
const BUTTON_PARTS = {
  "buttons-2": { natural: ["face.south", "face.east"] },
  "buttons-4": { natural: DIAMOND },
  "buttons-6": { natural: ["face.south", "face.east", null, "face.west", "face.north", null], names: ["A", "B", "C", "X", "Y", "Z"], colors: [1, 2, RUBBER, 0, 3, RUBBER] },
  "buttons-9": { natural: [...DIAMOND, null, null, null, null, null], names: ["1", "2", "3", "4", "5", "6", "7", "8", "9"], colors: Array(9).fill(RUBBER) },
};
/** What can go under a part: a stick or a D-pad under buttons, a D-pad under a stick, a stick under a D-pad. */
export const under = first => BUTTON_PARTS[first] ? [...SECOND_IDS] : first === "stick" ? ["dpad"] : first === "dpad" ? ["stick"] : [];
/**
 * The part that is `first` with `second` under it ("buttons-9" and "stick" give
 * "buttons-9-over-stick"), `first` itself when nothing can or does go under it, null for an
 * unknown first part. Buttons always sit on top: a stick or a D-pad named first goes under them.
 */
export function pairPart(first, second) {
  if (BUTTON_PARTS[second] && SECOND_IDS.includes(first)) [first, second] = [second, first];
  if (!FIRST_IDS.includes(first)) return null;
  return Object.keys(PAIRS).find(id => PAIRS[id][0] === first && PAIRS[id][1] === second) || first;
}
/** The one or two parts on a side, the upper one first; none for an empty side. */
export function sideParts(parts, side) {
  const id = parts?.[side];
  return PAIRS[id] ? [...PAIRS[id]] : !id || id === "none" ? [] : [id];
}
/** A side as a picker shows it: its first part and the one under it, "none" where there is none. */
export function sideChoice(parts, side) {
  const [first = "none", second = "none"] = sideParts(parts, side);
  return { first, second };
}
/** The combination with one side chosen again. A second part that cannot go under the first is left out. */
export const withSide = (parts, side, first, second = "none") => normalizeParts({ ...parts, [side]: pairPart(first, second) });
/** A finish lists its four button colours top, right, bottom, left. */
const FACE_COLOR = { "face.north": 0, "face.east": 1, "face.south": 2, "face.west": 3 };
const TARGET_NAMES = { "shoulder.left": "L", "shoulder.right": "R", "trigger.left": "L2", "trigger.right": "R2", "stick.left.press": "L3", "stick.right.press": "R3" };
const NAME = /^[!-~]{1,3}$/;

export const partsOfLayout = id => NAMED_PARTS[id] ? { ...NAMED_PARTS[id] } : null;
/** The built-in layout a combination is, or null. Names and colours do not matter here. */
export function namedLayout(parts) {
  return Object.keys(NAMED_PARTS).find(id => SIDES.every(s => NAMED_PARTS[id][s] === parts?.[s]) && NAMED_PARTS[id].shoulders === parts?.shoulders) || null;
}
/** The buttons part of a side (a side has at most one), or undefined. */
const buttonsOf = (parts, side) => sideParts(parts, side).find(id => BUTTON_PARTS[id]);
const buttonIds = parts => SIDES.flatMap(side => (BUTTON_PARTS[buttonsOf(parts, side)]?.natural || []).map((_, i) => `part.${side}.${i + 1}`));

/**
 * A checked copy of a `parts` request, or null when it names anything unknown (the request is
 * then ignored as a whole). `shoulders` may be left out (L and R). Names and colours that are
 * malformed, or for a button this combination does not have, are dropped one by one.
 */
export function normalizeParts(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const shoulders = value.shoulders === undefined ? "lr" : value.shoulders;
  if (!PART_IDS.includes(value.left) || !PART_IDS.includes(value.right) || !SHOULDER_IDS.includes(shoulders)) return null;
  const out = { left: value.left, right: value.right, shoulders };
  const ids = new Set(buttonIds(out));
  const pick = (source, valid) => {
    if (!source || typeof source !== "object" || Array.isArray(source)) return null;
    const kept = Object.entries(source).filter(([id, v]) => ids.has(id) && valid(v)).slice(0, 18);
    return kept.length ? Object.fromEntries(kept) : null;
  };
  const names = pick(value.names, v => typeof v === "string" && NAME.test(v));
  const colors = pick(value.colors, v => Number.isInteger(v) && v >= 0 && v <= 3);
  if (names) out.names = names;
  if (colors) out.colors = colors;
  return out;
}
export const sameParts = (a, b) => JSON.stringify(normalizeParts(a)) === JSON.stringify(normalizeParts(b));

/**
 * Every control the two parts add, left side first: its id, what it sends before anyone maps it
 * (a standard control id, or null for an extra button that needs a target), its name and colour.
 * The phone uses this to fill the ordinary input frame, so any game or computer sees a gamepad.
 */
export function partsControls(parts, { body = "grip" } = {}) {
  const shoulders = body === "compact" ? "none" : parts.shoulders;
  const on = Object.fromEntries(SIDES.map(side => [side, sideParts(parts, side)]));
  // The first stick is the left stick wherever it sits; a second one is the right stick.
  const sticks = {}; let count = 0;
  for (const side of SIDES) if (on[side].includes("stick")) sticks[side] = count++ ? "right" : "left";
  // The first D-pad is the D-pad; a second one is the right stick when nothing else is.
  const dpads = {}; let crosses = 0;
  for (const side of SIDES) if (on[side].includes("dpad")) dpads[side] = crosses++ === 0 || count > 1 ? "dpad" : "stick.right";
  const free = [...DIAMOND];
  if (shoulders === "none") free.push("shoulder.left", "shoulder.right");
  if (shoulders !== "lr-triggers") free.push("trigger.left", "trigger.right");
  // A stick that shares its side is the small one of a two-stick gamepad: it clicks (L3, R3).
  const clicking = side => on[side].length === 2 && on[side].includes("stick");
  const clicks = new Set(SIDES.filter(clicking).map(side => `stick.${sticks[side]}.press`));
  for (const id of ["stick.left.press", "stick.right.press"]) if (!clicks.has(id)) free.push(id);
  // Buttons: the right side chooses first. Natural targets, then the next free one, then nothing.
  const sends = {};
  for (const side of ["right", "left"]) {
    const natural = BUTTON_PARTS[buttonsOf(parts, side)]?.natural || [], waiting = [];
    natural.forEach((target, i) => {
      const at = target ? free.indexOf(target) : -1;
      if (at < 0) return void waiting.push(i);
      free.splice(at, 1); sends[side + i] = target;
    });
    for (const i of waiting) sends[side + i] = free.length ? free.shift() : null;
  }
  const out = [];
  for (const side of SIDES) {
    const buttons = buttonsOf(parts, side), spec = BUTTON_PARTS[buttons];
    if (on[side].includes("stick")) out.push({ id: `part.${side}.stick`, side, part: parts[side], kind: "stick", sends: `stick.${sticks[side]}`, press: clicking(side) ? `stick.${sticks[side]}.press` : null });
    if (on[side].includes("dpad")) out.push({ id: `part.${side}.dpad`, side, part: parts[side], kind: "dpad", sends: dpads[side], press: null });
    (spec?.natural || []).forEach((natural, i) => {
      const id = `part.${side}.${i + 1}`;
      out.push({ id, side, part: parts[side], kind: "button", slot: i + 1, sends: sends[side + i], press: null,
        // A fixed name (A B C X Y Z, 1 to 9, or the owner's), or null: the letter of what it sends.
        name: parts.names?.[id] ?? spec.names?.[i] ?? null,
        color: parts.colors?.[id] ?? spec.colors?.[i] ?? FACE_COLOR[natural] });
    });
  }
  return out;
}
/** The ids of the buttons that have no gamepad button to send: they travel in `part-keys`. */
export const partsExtras = (parts, options) => partsControls(parts, options).filter(c => c.kind === "button" && !c.sends).map(c => c.id);
/** What a button's cap shows: its own name, else the letter (or short name) of what it sends. */
export function controlName(control, labels = STANDARD_LABELS) {
  if (control.name != null) return control.name;
  return labels[control.sends] ?? TARGET_NAMES[control.sends] ?? "";
}

/**
 * The built-in layout to show where parts are not known: the combination's own name when it is a
 * built-in one, else `classic` when everything it sends exists on the D-pad layout, else `full`
 * (which has every standard control, so each default target can still be pressed).
 */
export function nearestLayout(parts) {
  const named = namedLayout(parts);
  if (named) return named;
  const classic = new Set([...DIAMOND, "dpad", "shoulder.left", "shoulder.right"]);
  const used = partsControls(parts).flatMap(c => [c.sends, c.press]).filter(Boolean);
  if (parts.shoulders === "lr-triggers") used.push("trigger.left");
  return used.every(id => classic.has(id)) ? "classic" : "full";
}
/**
 * The fields of a gamepad view that ask for these parts, with the fields older phones read
 * filled in so they show the nearest built-in layout. Spread it into the view.
 */
export function partsView(parts, { compact = false, start = false, labels = STANDARD_LABELS } = {}) {
  const checked = normalizeParts(parts);
  if (!checked) throw new TypeError("Unknown controller parts.");
  const view = { parts: checked, completeControls: !["classic", "two"].includes(nearestLayout(checked)) };
  if (!compact) return view;
  const controls = partsControls(checked, { body: "compact" }), first = controls.find(c => c.kind !== "button");
  const buttons = DIAMOND.map(id => controls.find(c => c.sends === id)).filter(Boolean).map(c => ({ id: c.sends, label: controlName(c, labels) || "?" }));
  return { ...view, layout: "compact", move: first?.kind === "dpad" ? "dpad" : "stick", start: !!start, ...(buttons.length ? { buttons } : {}) };
}
/**
 * The three rows a phone adds to its settings report. `parts` is what it would draw now. A phone
 * whose side rows list the two-part sides knows them (see knowsTwoParts). Pickers show a side as
 * sideChoice() and offer under() beneath it.
 */
export function partRows(parts) {
  const sides = PART_IDS.map(id => [id, PART_NAMES[id]]);
  return [
    { id: "part-left", title: "Left side", value: parts.left, options: sides, help: PART_HELP["part-left"] },
    { id: "part-right", title: "Right side", value: parts.right, options: sides, help: PART_HELP["part-right"] },
    { id: "part-shoulders", title: "Shoulders", value: parts.shoulders, options: SHOULDER_IDS.map(id => [id, SHOULDER_NAMES[id]]), help: PART_HELP["part-shoulders"] },
  ];
}
/** The combination a phone that reported its settings would draw, or null (it does not know parts). */
export function partsFromRows(rows) {
  const value = id => rows?.find(r => r.id === id)?.value;
  return normalizeParts({ left: value("part-left"), right: value("part-right"), shoulders: value("part-shoulders") });
}
/** Whether a phone that reported these settings draws two parts on a side (beyond the two it always could). */
export const knowsTwoParts = rows => !!rows?.find(r => r.id === "part-left")?.options?.some(o => o[0] === "dpad-over-stick");
/** Whether a combination has a side that only such a phone draws. */
export const needsTwoParts = parts => SIDES.some(side => PART_IDS.indexOf(parts?.[side]) > 8);

// ---------------------------------------------------------------------------------------------
// Geometry. Sizes are at scale 1 in design units; `out` is +1 on the right side, -1 on the left.

const SIX = { pivot: 300, lean: 18, rows: 90, chord: 92, cap: 38, dish: 152 };
const NINE = { pitch: 84, cap: 33, half: 128, corner: 54, well: 38.5 };
const REACH = { dpad: 140, stick: 140, "buttons-2": 150, "buttons-4": 150, "buttons-6": 152, "buttons-9": 150, none: 140 };
// Two parts on a side sit where the two-stick layout has its own: the upper one's centre this far
// from the screen's edge (its half, and 4), the lower one this much further in. Sticks, D-pads and
// the diamond have that layout's sizes. The pair, the six and the nine are drawn at PAIRED of
// their own size, which sets each inside the circle the diamond's dish fills there (132 units).
const PAIRED = { "buttons-2": .88, "buttons-6": .868, "buttons-9": .832 };
const PAIR_REACH = { stick: 88, dpad: 84, "buttons-2": 136, "buttons-4": 136, "buttons-6": 136, "buttons-9": 136 };
const PAIR_INWARD = { stick: 160, dpad: 160, "buttons-2": 174, "buttons-4": 174, "buttons-6": 174, "buttons-9": 174 };
/** The smallest target a part has at scale 1 (its diameter): the scale floor keeps it at 44 points. */
const TARGET_SIZE = { "buttons-2": 121.58, "buttons-4": 103.04, "buttons-6": 85.12, "buttons-9": 84 };
const PAIR_TARGET_SIZE = { "buttons-2": 121.58 * PAIRED["buttons-2"], "buttons-4": 94.08, "buttons-6": 85.12 * PAIRED["buttons-6"], "buttons-9": 84 * PAIRED["buttons-9"] };
const LCD_MIN = 150, STEP = .02, FLOOR = .5, COMPACT = .9;
const rad = degrees => degrees * Math.PI / 180;

/** The six's caps at scale 1 around [0, 0], right side: top row then bottom row, left to right. */
function sixCaps() {
  const a = rad(SIX.lean), u = [-Math.sin(a), -Math.cos(a)], v = [Math.cos(a), -Math.sin(a)];
  const pivot = [SIX.pivot * Math.sin(a), SIX.pivot * Math.cos(a)], caps = [], rows = [];
  for (const radius of [SIX.pivot + SIX.rows / 2, SIX.pivot - SIX.rows / 2]) {
    const step = 2 * Math.asin(SIX.chord / 2 / radius);
    for (const d of [-step, 0, step]) caps.push([0, 1].map(i => pivot[i] + radius * (Math.cos(d) * u[i] + Math.sin(d) * v[i])));
    rows.push(radius);
  }
  // Centre the six caps on the dish.
  const centre = [0, 1].map(i => caps.reduce((n, c) => n + c[i], 0) / caps.length);
  return { caps: caps.map(c => [c[0] - centre[0], c[1] - centre[1]]), pivot: [pivot[0] - centre[0], pivot[1] - centre[1]], rows };
}
const SIX_SHAPE = sixCaps();

/** One part's element: full size when it has its side to itself, the two-stick size beside another. */
function elementOf(id, role, c, s, base, out) {
  const [x, y] = c, small = role !== "single", k = small ? PAIRED[id] * s : s;
  // The diamond's grooves end 1.25 caps past each cap's centre: a little beyond the small dish.
  const diamond = (dish, spread, cap) => ({ ...base, type: "buttons", shape: "diamond", role, center: c, radius: dish * s, outer: Math.max(dish, spread + cap * 1.25) * s, dish: dish * s, cap: cap * s, spread: spread * s,
    caps: [[0, 1], [1, 0], [-1, 0], [0, -1]].map(([dx, dy], i) => ({ slot: i + 1, center: [x + dx * spread * s, y + dy * spread * s] })) });
  if (id === "dpad") return small ? { ...base, type: "dpad", role, center: c, radius: 80 * s, recess: 80 * s, arm: 62 * s } : { ...base, type: "dpad", role, center: c, radius: 140 * s, recess: 140 * s, arm: 112 * s };
  if (id === "stick") return small ? { ...base, type: "stick", role, center: c, radius: 84 * s, well: 84 * s, cap: 52 * s } : { ...base, type: "stick", role, center: c, radius: 122 * s, well: 122 * s, cap: 74 * s };
  if (id === "buttons-4") return small ? diamond(132, 84, 42) : diamond(150, 92, 46);
  if (id === "buttons-2") return { ...base, type: "buttons", shape: "two", role, center: c, radius: 150 * k, dish: 150 * k, cap: 54.28 * k,
    caps: [{ slot: 1, center: [x - out * 62 * k, y + 40 * k] }, { slot: 2, center: [x + out * 62 * k, y - 40 * k] }] };
  if (id === "buttons-6") {
    // Mirrored on the left so the rows follow that thumb; names stay in reading order.
    const place = p => [x + out * p[0] * k, y + p[1] * k], order = out > 0 ? [0, 1, 2, 3, 4, 5] : [2, 1, 0, 5, 4, 3];
    const caps = order.map((from, i) => ({ slot: i + 1, center: place(SIX_SHAPE.caps[from]) })), pivot = place(SIX_SHAPE.pivot);
    const angle = p => Math.atan2(p[1] - pivot[1], p[0] - pivot[0]);
    return { ...base, type: "buttons", shape: "six", role, center: c, radius: SIX.dish * k, dish: SIX.dish * k, cap: SIX.cap * k, caps,
      rows: SIX_SHAPE.rows.map((radius, r) => ({ pivot, radius: radius * k, from: angle(caps[r * 3].center), to: angle(caps[r * 3 + 2].center), half: (SIX.cap + 5) * k })) };
  }
  if (id === "buttons-9") {
    const half = NINE.half * k, corner = NINE.corner * k;
    return { ...base, type: "buttons", shape: "nine", role, center: c, radius: (half - corner) * Math.SQRT2 + corner, plate: { half, corner }, cap: NINE.cap * k, pitch: NINE.pitch * k, well: NINE.well * k,
      caps: Array.from({ length: 9 }, (_, i) => ({ slot: i + 1, center: [x + (i % 3 - 1) * NINE.pitch * k, y + (Math.floor(i / 3) - 1) * NINE.pitch * k] })) };
  }
  return null;
}
/** A side's elements: one part at the side's middle, or two set diagonally (upper and out, lower and in). */
function elementsOf(parts, side, s, f, alone = false) {
  const stack = sideParts(parts, side);
  if (!stack.length) return [];
  if (alone) stack.length = 1;
  const out = side === "right" ? 1 : -1, edgeX = side === "right" ? f.w - f.edge : f.edge, base = { side, part: parts[side] };
  if (stack.length === 1) return [elementOf(stack[0], "single", [edgeX - out * REACH[stack[0]] * s, f.cy], s, base, out)];
  const x = edgeX - out * PAIR_REACH[stack[0]] * s, inward = Math.max(PAIR_INWARD[stack[0]], PAIR_INWARD[stack[1]]);
  return [elementOf(stack[0], "upper", [x, f.top], s, base, out), elementOf(stack[1], "lower", [x - out * inward * s, f.low], s, base, out)];
}
/** How far a part reaches toward the middle from its upper (or only) element's centre. */
const inwardHalf = e => e.plate ? e.plate.half : e.radius;
/** Points on an element's outline, pushed out by `margin`. */
function outline(e, margin = 0, steps = 48) {
  const radius = (e.outer || e.radius) + margin;
  if (!e.plate) return Array.from({ length: steps }, (_, i) => { const a = i * Math.PI * 2 / steps; return [e.center[0] + Math.cos(a) * radius, e.center[1] + Math.sin(a) * radius]; });
  const { half, corner } = e.plate, inner = half - corner, points = [];
  for (let q = 0; q < 4; q++) {
    const sx = q === 0 || q === 3 ? 1 : -1, sy = q < 2 ? 1 : -1;
    for (let i = 0; i <= 8; i++) { const a = q * Math.PI / 2 + i * Math.PI / 16; points.push([e.center[0] + sx * inner + Math.cos(a) * (corner + margin), e.center[1] + sy * inner + Math.sin(a) * (corner + margin)]); }
  }
  // Straight edges between the corners.
  for (const t of [-.5, 0, .5]) points.push([e.center[0] + t * inner * 2, e.center[1] + half + margin], [e.center[0] + t * inner * 2, e.center[1] - half - margin], [e.center[0] + half + margin, e.center[1] + t * inner * 2], [e.center[0] - half - margin, e.center[1] + t * inner * 2]);
  return points;
}
const insidePolygon = (points, [x, y]) => {
  let yes = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[i], [bx, by] = points[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) yes = !yes;
  }
  return yes;
};
/** How far a point is outside an element's outline (negative inside). */
function away(e, [x, y]) {
  const dx = Math.abs(x - e.center[0]), dy = Math.abs(y - e.center[1]);
  if (!e.plate) return Math.hypot(dx, dy) - e.radius;
  const inner = e.plate.half - e.plate.corner, qx = dx - inner, qy = dy - inner;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - e.plate.corner;
}
/** The gap between an element and an upright box [x, y, w, h] (negative when they overlap, by
 *  the depth they overlap: a square cell inside a box is never a gap of 0). */
function boxGap(e, [x, y, w, h]) {
  const inner = e.plate ? e.plate.half - e.plate.corner : 0, round = e.plate ? e.plate.corner : e.radius;
  const dx = Math.max(x - e.center[0] - inner, e.center[0] - inner - x - w), dy = Math.max(y - e.center[1] - inner, e.center[1] - inner - y - h);
  return (dx < 0 && dy < 0 ? Math.max(dx, dy) : Math.hypot(Math.max(dx, 0), Math.max(dy, 0))) - round;
}
/** The corners of a box centred on c with half sizes hw and hh, turned by `angle` degrees. */
function boxPolygon(c, hw, hh, angle = 0) {
  const a = angle * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
  return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([u, v]) => [c[0] + u * cos - v * sin, c[1] + u * sin + v * cos]);
}
/** A rounded plate is this square grown by its corner radius. */
const plateCore = e => boxPolygon(e.center, e.plate.half - e.plate.corner, e.plate.half - e.plate.corner);
function segmentDistance(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], f = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - f * dx, p[1] - a[1] - f * dy);
}
/** The exact gap between two convex polygons (a segment counts as one); negative, how deep they
 *  overlap (separating axes). */
function polygonGap(a, b) {
  let least = Infinity, apart = false;
  for (const poly of [a, b]) for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (!length) continue;
    const n = [(q[1] - p[1]) / length, (p[0] - q[0]) / length], span = pts => { const d = pts.map(v => v[0] * n[0] + v[1] * n[1]); return [Math.min(...d), Math.max(...d)]; };
    const [a0, a1] = span(a), [b0, b1] = span(b), depth = Math.min(a1, b1) - Math.max(a0, b0);
    if (depth < 0) apart = true;
    least = Math.min(least, depth);
  }
  if (!apart) return -least;
  let gap = Infinity;
  for (const [from, to] of [[a, b], [b, a]]) for (const p of from) for (let i = 0; i < to.length; i++) gap = Math.min(gap, segmentDistance(p, to[i], to[(i + 1) % to.length]));
  return gap;
}
/** The gap between an element and a leaning pill (a segment with round ends). */
function pillGap(e, c, length, thickness, angle) {
  const a = angle * Math.PI / 180, reach = Math.max(0, (length - thickness) / 2);
  const ends = [[c[0] - Math.cos(a) * reach, c[1] - Math.sin(a) * reach], [c[0] + Math.cos(a) * reach, c[1] + Math.sin(a) * reach]];
  if (!e.plate) return segmentDistance(e.center, ...ends) - e.radius - thickness / 2;
  return polygonGap(plateCore(e), ends) - e.plate.corner - thickness / 2;
}
const circleGap = (e, c, r) => away(e, c) - r;
/** The gap between an element and a leaning box (a trigger's touch target). */
function leaningBoxGap(e, c, width, height, angle) {
  if (!e.plate) {
    const a = angle * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
    const dx = e.center[0] - c[0], dy = e.center[1] - c[1], u = dx * cos + dy * sin, v = -dx * sin + dy * cos;
    return Math.hypot(Math.max(Math.abs(u) - width / 2, 0), Math.max(Math.abs(v) - height / 2, 0)) - e.radius;
  }
  return polygonGap(plateCore(e), boxPolygon(c, width / 2, height / 2, angle)) - e.plate.corner;
}
function elementGap(a, b) {
  if (!a.plate || !b.plate) return a.plate ? away(a, b.center) - b.radius : away(b, a.center) - a.radius;
  const inner = a.plate.half - a.plate.corner + b.plate.half - b.plate.corner;
  return Math.hypot(Math.max(Math.abs(a.center[0] - b.center[0]) - inner, 0), Math.max(Math.abs(a.center[1] - b.center[1]) - inner, 0)) - a.plate.corner - b.plate.corner;
}
/** How far a small key's printed name (about 32 x 7.5 units along its lean) stays from an element. */
function nameGap(l, key, e) {
  const a = PILL_ANGLE * Math.PI / 180, at = labelCenter(l, key, keyNameGap(l));
  let gap = Infinity;
  for (let i = -16; i <= 16; i += .5) for (const j of [-3.75, 3.75]) gap = Math.min(gap, away(e, [at[0] + i * Math.cos(a) - j * Math.sin(a), at[1] + i * Math.sin(a) + j * Math.cos(a)]));
  return gap;
}

/** SELECT, MENU and START under the short screen: as low and wide as the parts allow. */
function placeSmallKeys(l, cx, bottom) {
  const circles = l.pods.flatMap(e => e.type === "buttons" ? e.caps.map(c => [c.center, e.cap, e]) : [[e.center, e.type === "dpad" ? e.arm : e.radius, e]]);
  // The elements a key's caption or printed name would touch at this spot.
  const blocked = key => {
    const [x, y, w, h] = [key[0] - 21, key[1] + 43, 42, 12];
    return [...circles.filter(([c, r]) => Math.hypot(Math.max(x - c[0], c[0] - x - w, 0), Math.max(y - c[1], c[1] - y - h, 0)) < r).map(c => c[2]), ...l.pods.filter(e => nameGap(l, key, e) < 4)];
  };
  l.nameGap = centreNameGap(l);
  let best = null;
  for (let dy = 35; dy >= 28; dy--) for (let dx = 66; dx >= 59; dx--) {
    if (blocked([cx - dx, bottom + dy]).length || blocked([cx + dx, bottom + dy]).length) continue;
    const score = (dy - 28) / 7 + (dx - 59) / 7;
    if (!best || score > best.score) best = { dx, dy, score };
  }
  const { dx, dy } = best || { dx: 59, dy: 28 };
  l.select = [cx - dx, bottom + dy]; l.start = [cx + dx, bottom + dy]; l.menu = [cx, bottom + dy + 1];
  // At the closest spot the names' gap closes only as far as keeps them clear of the parts, as on
  // the Two sticks layout (placeCenterKeys).
  while (l.nameGap > MIN_NAME_GAP && l.pods.some(e => nameGap(l, l.select, e) < 4 || nameGap(l, l.start, e) < 4)) l.nameGap -= .5;
  // No clear spot: the closest one stands, as on the Two sticks layout, unless a key's printed
  // name would lie on an element. Those elements are in the way.
  l.keysBlocked = best ? [] : l.pods.filter(e => nameGap(l, l.select, e) < 0 || nameGap(l, l.start, e) < 0);
}
/** L2 and R2 at the short screen's upper corners, raised until their wells clear the parts. */
function placeTriggers(l) {
  const length = 90, thickness = 36, dx = l.lcd[2] / 2 + 52, cx = l.width / 2;
  const gap = (y, grow) => Math.min(Infinity, ...l.pods.map(e => pillGap(e, [cx + (e.side === "right" ? dx : -dx), y], length + grow, thickness + grow, innerTriggerAngle(e.side !== "right"))));
  let y = l.lcd[1] - 2;
  for (let k = 0; k < 20 && gap(y, 0) < 0; k++) y -= 1;
  for (let k = 0; k < 20 && gap(y, 12) < 2; k++) y -= 1;
  l.partTriggers = [true, false].map(left => ({ center: [cx + (left ? -dx : dx), y], length, thickness, angle: innerTriggerAngle(left) }));
  return gap(y, 12) >= 2;
}

function build(parts, { screen, triggerStyle, body, start, scale, alone = {} }) {
  const [w, h] = screen.size, edge = screen.side + 10, floor = h - screen.bottom, cx = w / 2;
  const compact = body === "compact", triggers = !compact && parts.shoulders === "lr-triggers", stacked = triggerStyle === "stacked";
  const cy = compact ? (BODY_MARGIN + floor) / 2 : Math.min(floor - 152, Math.max(250, h * 0.56));
  const top = compact ? cy - 72 : Math.max(202, h * 0.45), low = compact ? cy + 72 : Math.min(floor - 90, top + 160);
  const f = { w, edge, cy, top, low };
  // `alone`: the sides whose second part is left out here (no room on this screen).
  let pods = SIDES.flatMap(side => elementsOf(parts, side, scale[side], f, alone[side]));
  const short = !compact && (pods.some(e => e.role === "lower") || triggers && !stacked);
  const l = {
    kind: compact ? "compact" : short ? "complete" : "classic", parts, body: compact ? "compact" : "grip", pods,
    // The built-in painter and hit tests find nothing in their own slots: every control is a pod.
    hasDpad: false, dpad: [0, 0], arm: 0, recess: 0, face: [0, 0], dish: 0, radius: 0, faceRadius: 0, faces: [null, null, null, null], twoButtons: false,
    leftStick: null, rightStick: null, well: 0, cap: 0,
    triggers, shoulderRow: compact ? "none" : parts.shoulders,
    // Without triggers the style is parked on "stacked", so nothing draws or hits L2 and R2 beside the screen.
    triggerStyle: triggers && !stacked ? "inner" : "stacked",
    screen, width: w, height: h, bounds: hardwareBounds(screen),
  };
  const sideEdge = side => { const first = pods.find(e => e.side === side); return first ? first.center[0] + (side === "left" ? 1 : -1) * inwardHalf(first) : side === "left" ? edge : w - edge; };
  if (compact) {
    Object.assign(l, { lcd: [cx - 92, cy - 116, 184, 88], brand: [cx, cy - 146], brandSize: 23, select: null,
      start: start ? [cx + 55, cy + 114] : null, menu: [cx - (start ? 44 : 0), cy + 110], menuRadius: 23, pillLength: 68, pillThickness: 26, bodyRadius: 84 });
    l.bounds.top = cy - 204; l.bounds.bottom = cy + 204;
  } else if (short) {
    const lcd = [cx - 80, top - 93, 160, 93];
    Object.assign(l, { lcd, brand: [cx, lcd[1] - 22], brandSize: 21, menuRadius: 18, pillLength: 64, pillThickness: 25 });
    placeSmallKeys(l, cx, lcd[1] + lcd[3]);
  } else {
    // The screen takes the room between the two parts, as on the D-pad layout.
    const place = () => {
      const left = sideEdge("left"), right = sideEdge("right");
      const lw = Math.min(236, right - left - 28, 2 * (cx - left - 4), 2 * (right - 4 - cx)), lh = Math.min(160, lw * 0.68);
      return [cx - lw / 2, Math.max(98, h * 0.43 - lh / 2), lw, lh];
    };
    let lcd = place();
    if (lcd[2] < 180) {
      // A narrow screen: both parts move 4 units outward, as the D-pad layout does.
      pods = l.pods = pods.map(e => { const dx = e.side === "left" ? -4 : 4; return { ...e, center: [e.center[0] + dx, e.center[1]],
        ...(e.caps ? { caps: e.caps.map(c => ({ ...c, center: [c.center[0] + dx, c.center[1]] })) } : {}), ...(e.rows ? { rows: e.rows.map(r => ({ ...r, pivot: [r.pivot[0] + dx, r.pivot[1]] })) } : {}) }; });
    }
    const shift = lcd[2] < 200 ? Math.min(15, (200 - lcd[2]) * .5) : 0, bottom = lcd[1] + lcd[3];
    Object.assign(l, { lcd, brand: [cx, lcd[1] - 26], brandSize: 26, select: [cx - 70 + shift, bottom + 44], start: [cx + 70 - shift, bottom + 44], menu: [cx, bottom + 38],
      menuRadius: 20, pillLength: 74, pillThickness: 26 });
  }
  if (!compact) {
    // The shell: each grip's peak over its part's upper element, its base under the lower one.
    const peakY = short ? 58 : 64, b = l.bounds;
    l.grips = SIDES.map(side => {
      const mine = pods.filter(e => e.side === side), out = side === "right" ? 1 : -1;
      const upper = mine.find(e => e.role !== "lower")?.center || [side === "right" ? w - edge - REACH.none : edge + REACH.none, cy];
      const lower = mine.find(e => e.role === "lower")?.center || upper;
      // The Two sticks layout sets the grip's peak 42 units inside its upper stick; an upper
      // D-pad is as small and as far out, and gets the same.
      const small = mine.find(e => e.role === "upper" && e.type !== "buttons");
      const peak = small ? upper[0] - out * 42 : upper[0];
      return { peak: [peak, peakY], side: [side === "left" ? b.left : b.right, upper[1]], base: [lower[0], b.bottom] };
    });
    gentleCurves(l);
    // Under the short screen: lower only the waist, a unit at a time, until the lower wells have
    // their plastic; nothing else moves (as the Two sticks layout does). A lower waist only adds
    // shell, so the first unit that works can be found by halving.
    const lowerWells = pods.filter(e => e.role === "lower");
    const from = l.waist, most = Math.max(0, Math.ceil(b.bottom - 8 - from)), clear = k => { l.waist = from + k; return !offShell(l, lowerWells, PLASTIC_CLEARANCE + .1).length; };
    if (short && lowerWells.length && !clear(0)) {
      let low = 0, high = most;
      if (clear(most)) while (high - low > 1) { const mid = (low + high) >> 1; if (clear(mid)) high = mid; else low = mid; }
      l.waist = from + high;
    }
    if (l.triggers && l.triggerStyle === "inner") l.triggersPlaced = placeTriggers(l);
  }
  // A few numbers other code reads off a layout (bursts, the studio's tags).
  const buttons = pods.find(e => e.type === "buttons"), stick = pods.find(e => e.type === "stick"), cross = pods.find(e => e.type === "dpad");
  Object.assign(l, { faceRadius: buttons?.cap || 0, radius: buttons?.cap || 0, well: stick?.well || 0, cap: stick?.cap || 0, arm: cross?.arm || 0 });
  return l;
}
/** The elements that do not have 6 units of the shell's plastic all round (the built-in layouts
 *  sit at exactly 6 on a notched phone, so the check allows for rounding). */
function offShell(l, elements = l.pods, margin = PLASTIC_CLEARANCE - .08) {
  const shell = bodyPolygon(l);
  return elements.filter(e => outline(e, margin).some(p => !insidePolygon(shell, p)));
}
/** The sides whose part does not fit this layout yet, each with what is in its way. */
function crowded(l) {
  const sides = new Map(), flag = (e, why) => sides.set(e.side || e, why);
  for (const e of offShell(l)) flag(e, "shell");
  const [x, y, w, h] = l.lcd;
  for (const e of l.pods) {
    if (boxGap(e, [x, y, w, h]) < 4 - 1e-6) flag(e, "screen");
    if (boxGap(e, [l.brand[0] - l.brandSize * 3.3, l.brand[1] - l.brandSize * .6, l.brandSize * 6.6, l.brandSize * 1.2]) < 4) flag(e, "name plate");
    // The built-in layouts let a small key come this close on a narrow notched screen.
    for (const key of [l.select, l.start]) if (key && pillGap(e, key, l.pillLength, l.pillThickness, PILL_ANGLE) < -1e-6) flag(e, "small keys");
    if (circleGap(e, l.menu, l.menuRadius) < -1e-6) flag(e, "small keys");
  }
  if (l.kind === "classic" && w < LCD_MIN) for (const side of SIDES) flag(side, "screen");
  if (l.triggersPlaced === false) for (const e of l.pods) flag(e, "triggers");
  // The touch targets of the small keys and of triggers beside the screen (44 points tall, so
  // larger than the keys) stay off every part's own targets too.
  const controls = placedControls(l);
  for (const t of middleTargets(l, controls)) for (const c of controls) if (targetGap(t, c) < -1e-6) flag(c, t.id.startsWith("trigger.") ? "triggers" : "small keys");
  for (const e of l.keysBlocked || []) flag(e, "small keys");
  // The two parts of a side: no target of one reaches into a target of the other. (A D-pad's
  // target is larger than its recess on a small screen: its arrows are 44 points each.)
  for (const a of controls) for (const b of controls) if (a.side === b.side && a.element !== b.element && a.id < b.id && Math.hypot(a.center[0] - b.center[0], a.center[1] - b.center[1]) - a.radius - b.radius < -1e-6) flag(a, "own parts");
  const left = l.pods.filter(e => e.side === "left"), right = l.pods.filter(e => e.side === "right");
  for (const a of left) for (const b of right) if (elementGap(a, b) < 8) { flag(a, "other side"); flag(b, "other side"); }
  for (const e of l.pods) if (e.center[0] - inwardHalf(e) < l.screen.side || e.center[0] + inwardHalf(e) > l.width - l.screen.side) flag(e, "edge");
  return sides;
}
/** How small a side may be drawn on this screen before one of its targets would drop under 44 points. */
function sideScaleFloor(parts, side, screen, alone = false) {
  const stack = sideParts(parts, side);
  if (alone) stack.length = Math.min(stack.length, 1);
  const buttons = stack.find(id => BUTTON_PARTS[id]), size = buttons ? (stack.length === 2 ? PAIR_TARGET_SIZE : TARGET_SIZE)[buttons] : 0;
  return size ? Math.min(1, Math.max(FLOOR, 44 / ((screen.scale || 1) * size))) : .6;
}
/** The same for one part with a side to itself. */
export const partScaleFloor = (part, screen) => sideScaleFloor({ left: part }, "left", screen);

/**
 * The layout of a combination on a screen: the same kind of object padLayout returns, with the
 * parts' elements in `pods` and what the fitting did in `fit`. A built-in combination without
 * names or colours of its own returns today's layout untouched. Where a screen has no room for a
 * side's second part even at its smallest, that part is left out (`fit.dropped` lists the sides)
 * and the side is laid out with its first part alone; every control still sends what the whole
 * combination says.
 */
export function partsLayout(parts, { screen = screenFit(0, 0), triggerStyle = "inner", body = "grip", start = false, exact = false, engine = false } = {}) {
  parts = normalizeParts(parts);
  if (!parts) return null;
  const named = body === "compact" || engine ? null : namedLayout(parts);
  if (named) {
    const builtIn = padLayout({ complete: named === "full", analog: named === "stick", twoButtons: named === "two", triggerStyle, screen });
    // With names or colours of its own the built-in layout keeps its numbers and gains its pods.
    return exact || parts.names || parts.colors ? fromBuiltIn(builtIn, parts) : builtIn;
  }
  const begin = body === "compact" ? COMPACT : 1;
  const fitted = alone => {
    const floors = Object.fromEntries(SIDES.map(side => [side, Math.min(begin, sideScaleFloor(parts, side, screen, alone[side]))]));
    const scale = { left: begin, right: begin }, why = {};
    let l = build(parts, { screen, triggerStyle, body, start, scale, alone }), stuck = null;
    for (let turn = 0; turn < 80; turn++) {
      const found = crowded(l), sides = [...found.keys()].filter(side => parts[side] !== "none");
      if (!sides.length) break;
      for (const side of sides) why[side] = found.get(side);
      const able = sides.filter(side => scale[side] - STEP >= floors[side] - 1e-9);
      if (!able.length) { stuck = sides; break; }
      for (const side of able) scale[side] = Math.round((scale[side] - STEP) * 100) / 100;
      l = build(parts, { screen, triggerStyle, body, start, scale, alone });
    }
    return { l, scale, why, stuck };
  };
  let alone = { left: false, right: false }, done = fitted(alone);
  // No room at the smallest size: second parts are left out, the crowded sides' first. (The two
  // pairs every phone has always had are drawn as they are.)
  const second = side => !alone[side] && PART_IDS.indexOf(parts[side]) > 8;
  while (done.stuck && SIDES.some(second)) {
    const crowdedSides = done.stuck.filter(second), drop = crowdedSides.length ? crowdedSides : SIDES.filter(second);
    alone = { ...alone, ...Object.fromEntries(drop.map(side => [side, true])) };
    done = fitted(alone);
  }
  const { l, scale, why } = done;
  // `scaled`: a side is drawn smaller than its full size here; `tight`: it reached the size where a
  // target is 44 points and still does not fit; `why`: what was in each scaled side's way;
  // `dropped`: the sides whose second part is not drawn on this screen.
  l.fit = { left: scale.left, right: scale.right, scaled: SIDES.some(side => parts[side] !== "none" && scale[side] < begin), tight: !!done.stuck, why, dropped: SIDES.filter(side => alone[side]) };
  l.controls = placedControls(l);
  return l;
}
/** A built-in layout as a parts layout: the same numbers, described as pods. */
function fromBuiltIn(l, parts) {
  const cross = role => ({ side: "left", part: parts.left, type: "dpad", role, center: [...l.dpad], radius: l.recess, recess: l.recess, arm: l.arm });
  const stick = (side, role, center) => ({ side, part: parts[side], type: "stick", role, center: [...center], radius: l.well, well: l.well, cap: l.cap });
  // The built-in face order is top, right, bottom, left; slots are bottom, right, left, top.
  const full = l.kind === "complete", slots = l.twoButtons ? [2, 1] : [2, 1, 3, 0];
  const buttons = { side: "right", part: parts.right, type: "buttons", shape: l.twoButtons ? "two" : "diamond", role: full ? "upper" : "single", center: [...l.face], radius: l.dish, dish: l.dish, cap: l.faceRadius,
    ...(l.twoButtons ? {} : { spread: l.spread, outer: Math.max(l.dish, l.spread + l.faceRadius * 1.25) }), caps: slots.map((face, i) => ({ slot: i + 1, center: [...l.faces[face]] })) };
  const pods = full ? [stick("left", "upper", l.leftStick), cross("lower"), buttons, stick("right", "lower", l.rightStick)]
    : [l.leftStick ? stick("left", "single", l.leftStick) : cross("single"), buttons];
  const out = { ...l, parts, body: "grip", builtIn: true, pods, shoulderRow: parts.shoulders,
    partTriggers: l.triggers && l.triggerStyle === "inner" ? [true, false].map(left => innerTrigger(l, left)) : undefined,
    hasDpad: false, faces: [null, null, null, null], leftStick: null, rightStick: null, dish: 0, face: [0, 0], twoButtons: false,
    triggerStyle: l.triggers && l.triggerStyle === "inner" ? "inner" : "stacked",
    fit: { left: 1, right: 1, scaled: false, tight: false, why: {}, dropped: [] } };
  out.controls = placedControls(out);
  return out;
}
/** What a combination does on a screen: for the studio's note about small phones. */
export function partsFit(parts, width = 667, height = 375, options = {}) {
  const l = partsLayout(parts, { ...options, screen: padScreenFit(width, height, options.insets) });
  return l?.fit || { left: 1, right: 1, scaled: false, tight: false, dropped: [] };
}

/** Every part control with where it is: the list the painter, the hit test and the studio share. */
function placedControls(l) {
  const controls = partsControls(l.parts, { body: l.body }), point = 22 / (l.screen.scale || 1), out = [];
  for (const e of l.pods) {
    if (e.type === "stick") {
      const c = controls.find(c => c.id === `part.${e.side}.stick`);
      out.push({ ...c, target: c.sends, center: e.center, radius: e.well, cap: e.cap, travel: e.well - e.cap * .92, element: e });
    } else if (e.type === "dpad") {
      const c = controls.find(c => c.id === `part.${e.side}.dpad`);
      // The first D-pad keeps the built-in ids; another one has its own.
      const first = !out.some(o => o.kind === "dpad"), size = Math.max(e.arm * .7, 2 * point), reach = Math.max(e.arm * .66, size);
      const target = first ? "dpad" : c.id;
      out.push({ ...c, target, center: e.center, arm: e.arm, element: e,
        radius: Math.max(e.recess, Math.hypot(reach + size / 2, size / 2)),
        directions: [["up", 0, -1, 12], ["down", 0, 1, 13], ["left", -1, 0, 14], ["right", 1, 0, 15]].map(([name, dx, dy, button]) => ({ id: target + "." + name, button, center: [e.center[0] + dx * reach, e.center[1] + dy * reach], width: size, height: size })) });
    } else for (const cap of e.caps) {
      const c = controls.find(c => c.id === `part.${e.side}.${cap.slot}`);
      const near = Math.min(...e.caps.filter(o => o !== cap).map(o => Math.hypot(o.center[0] - cap.center[0], o.center[1] - cap.center[1])));
      out.push({ ...c, target: c.sends || c.id, center: cap.center, cap: e.cap, element: e,
        // The nine's targets are its square cells. Over a second part they are the discs inside
        // the cells: a corner cell's corner would reach into the stick or D-pad below it.
        ...(e.shape === "nine" ? e.role === "single" ? { width: e.pitch, height: e.pitch } : { radius: e.pitch / 2 } : { radius: Math.min(Math.max(e.cap * 1.12, point), near / 2) }) });
    }
  }
  return out;
}
/** A copy of a parts layout that only has the middle: screen, small keys, triggers, shoulders. */
export const centreOf = l => ({ ...l, parts: null, pods: l.pods, centreOnly: true });
/** A part control's target as a shape the gap helpers take: a disc, or the nine's square cell. */
const targetShape = c => c.radius ? { center: c.center, radius: c.radius } : { center: c.center, plate: { half: c.width / 2, corner: 0 } };
const targetGap = (t, c) => t.rect ? boxGap(targetShape(c), t.rect) : leaningBoxGap(targetShape(c), t.center, t.width, t.height, t.angle || 0);
/**
 * The built-in targets of the middle (MENU, SELECT, START, triggers beside the screen) and the
 * shoulder row. SELECT's and START's touch boxes are larger than the keys; where one would reach
 * into a part's target it gives way, still covering its own key: it slides up, or its outer
 * edge moves in. A built-in layout keeps its boxes exactly.
 */
function middleTargets(l, controls) {
  const targets = padTargets(centreOf(l)).filter(t => l.shoulderRow !== "none" || t.kind !== "shoulder");
  if (l.builtIn) return targets;
  const a = PILL_ANGLE * Math.PI / 180, reach = (l.pillLength - l.pillThickness) / 2;
  const keyW = Math.abs(Math.cos(a)) * reach + l.pillThickness / 2, keyH = Math.abs(Math.sin(a)) * reach + l.pillThickness / 2;
  for (const t of targets) {
    if (!["menu.select", "menu.start"].includes(t.id)) continue;
    let [x, y, w, h] = t.rect;
    for (const c of controls) {
      if (boxGap(targetShape(c), [x, y, w, h]) >= 0) continue;
      const half = c.radius ? 0 : c.width / 2, round = c.radius || 0;
      // Slide up: the lowest bottom edge that clears this control over the box's width.
      const dx = Math.max(x - c.center[0] - half, c.center[0] - half - x - w, 0), bottom = c.center[1] - half - Math.sqrt(Math.max(0, round * round - dx * dx)) - .01;
      // Or move the edge that faces the control in, level with the box's height.
      const dy = Math.max(y - c.center[1] - half, c.center[1] - half - y - h, 0), across = half + Math.sqrt(Math.max(0, round * round - dy * dy)) + .01;
      const outward = c.center[0] > t.center[0], edge = outward ? c.center[0] - across : c.center[0] + across;
      if (c.center[1] > t.center[1] && bottom >= t.center[1] + keyH && bottom - h >= 0) y = bottom - h;
      else if (outward ? edge >= t.center[0] + keyW : edge <= t.center[0] - keyW) { if (outward) w = edge - x; else { w = x + w - edge; x = edge; } }
    }
    t.rect = [x, y, w, h];
  }
  return targets;
}

/** Touch targets, in the form padTargets returns them. `target` ids are the standard ids where a control sends one. */
export function partsTargets(l) {
  const targets = [];
  for (const c of l.controls) {
    const base = { id: c.target, control: c.id, sends: c.sends, center: c.center };
    if (c.kind === "button") targets.push({ ...base, kind: "button", cap: c.cap, ...(c.radius ? { radius: c.radius } : { width: c.width, height: c.height }) });
    else if (c.kind === "stick") targets.push({ ...base, kind: "stick", radius: c.radius, cap: c.cap, travel: c.travel, press: c.press });
    else targets.push({ ...base, kind: "dpad", radius: c.radius, arm: c.arm });
  }
  // The middle and the shoulder row are the built-in ones.
  const middle = middleTargets(l, l.controls);
  // Small keys first, as built-in layouts list them after the face buttons.
  return [...targets.filter(t => t.kind === "button"), ...middle.filter(t => t.kind !== "shoulder"), ...targets.filter(t => t.kind !== "button"), ...middle.filter(t => t.kind === "shoulder")];
}
/** The four direction boxes of every D-pad. */
export function partsDpadTargets(l) {
  return l.controls.filter(c => c.kind === "dpad").flatMap(c => c.directions.map(d => ({ id: d.id, center: d.center, width: d.width, height: d.height, pad: c.target, button: d.button })));
}
/** Where a caption is printed. The six and the nine have no room between their rows. */
export function partsCaptionBoxes(l) {
  const out = {};
  for (const c of l.controls) {
    const e = c.element, [x, y] = c.center;
    if (c.kind === "button" && ["diamond", "two"].includes(e.shape)) out[c.target] = [x - c.cap * .9, y + c.cap + 7, c.cap * 1.8, 18];
    else if (c.kind === "dpad") out[c.target] = [x - 70, y + (e.role === "lower" ? -e.recess - 25 : e.recess + 8), 140, 16];
    else if (c.kind === "stick") out[c.target] = [x - 75, y + (e.role === "lower" ? -e.well - 25 : e.well + 8), 150, 16];
  }
  const middle = padCaptionBoxes(centreOf(l));
  for (const [id, box] of Object.entries(middle)) if (l.shoulderRow !== "none" || !/^(shoulder|trigger)\./.test(id)) out[id] = box;
  return out;
}
/** The standard button a control holds down, or -1. */
export const buttonIndex = id => BUTTONS.indexOf(id);
