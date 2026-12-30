// Controller surfaces: game-like phone UIs that a game (or the desktop app) describes and every
// Controller+ controller draws in its own theme, full screen, with no scrolling and no app chrome.
//
// A game sends a view { kind: "surface", surface } instead of hand-made screens. The surface is a
// small tree of hardware-like parts:
//
//   lcd       the controller's screen: turn lamp, title, big text, a second line, a timer, a meter,
//             rotating tips, short flashes, and the text being typed on a keyboard part.
//   keys      a tray of rubber keys: game events, gamepad buttons, or drawing tools.
//   canvas    a drawing bay with paper; strokes go to the game as events.
//   keyboard  drawn keys for text, in the player's language; typing shows on the LCD.
//   row, column, spacer   arrange the parts; children share space by weight or take a fixed size.
//
// Everything here is plain data and arithmetic so the iOS and Android renderers can mirror it.
// Sizes are design units: surfaceFit supplies portrait and landscape canvases.

import { compareVersions, ProtocolError } from "./protocol.mjs";

export const SURFACE_VERSION = 1;
/** The first Controller+ app versions that draw surfaces. Browser controllers always do. */
export const SURFACE_APPS = Object.freeze({ ios: "1.0.0", android: "1.0.0" });
export const SURFACE_TEXT_LIMITS = Object.freeze({ title: 80, text: 512, sub: 256, label: 96, meterLabel: 24, tip: 256, flash: 120, cover: 80 });
const PARTS = new Set(["lcd", "keys", "canvas", "keyboard", "trackpad", "spacer"]);
/**
 * Icons drawn by controllers that announce the `surface-icons-2` feature. Send them only to a
 * player whose session negotiated it; an older controller drops an icon it does not know and
 * shows the key's label instead.
 */
export const SURFACE_ICONS_2 = Object.freeze(["search", "screenshot", "copy", "paste", "cut", "save", "folder", "windows", "desktop", "code", "slides", "hand", "share", "call-end", "globe", "settings", "trash", "music"]);
const GROUPS = new Set(["row", "column"]);
const ICONS = new Set(["undo", "clear", "check", "cross", "back", "next", "play", "pause", "up", "down", "left", "right", "star", "heart", "eye", "lock", "bell", "mic", "mic-off", "speaker", "speaker-off", "volume-up", "volume-down", "plus", "minus", "skip-next", "skip-prev", "refresh", "gamepad", "tab", "home", "camera", "chat", "dot", "keyboard", "trackpad", ...SURFACE_ICONS_2]);
const TONES = new Set(["normal", "good", "bad", "alert", "dim"]);

// ---------------------------------------------------------------------------------------------
// Builders: what games write.

/** A surface view. `root` is a part or a row/column of parts. `volumeKeys` ({ up, down }, the ids of
 * keys on this surface) asks an Android phone to press those keys with its volume buttons too. */
export function surface({ id, root, turn = null, accent = null, minApp = null, feedback = null, volumeKeys = null }) {
  return { kind: "surface", surface: { v: SURFACE_VERSION, id: String(id), root, ...(turn ? { turn } : {}), ...(accent ? { accent } : {}) }, ...(minApp ? { minApp } : {}), ...(feedback ? { feedback } : {}), ...(volumeKeys ? { volumeKeys } : {}) };
}
export const row = (children, options = {}) => ({ type: "row", children, ...options });
export const column = (children, options = {}) => ({ type: "column", children, ...options });
export const spacer = (options = {}) => ({ type: "spacer", ...options });
export const lcd = (options = {}) => ({ type: "lcd", ...options });
export const keys = (list, options = {}) => ({ type: "keys", keys: list, ...options });
export const canvas = (options = {}) => ({ type: "canvas", ...options });
export const keyboard = (options = {}) => ({ type: "keyboard", ...options });
export const trackpad = (options = {}) => ({ type: "trackpad", ...options });

/** Drawing tools as keys for a keys part next to a canvas: ink colours, brush widths, undo, clear. */
export function drawingTools({ colors = [], widths = [], undo = true, clear = true } = {}) {
  return [
    ...colors.map((color, i) => ({ id: "ink-" + i, tool: "color", value: color, color, toggle: "ink", selected: i === 0, label: "" })),
    ...widths.map((width, i) => ({ id: "width-" + width, tool: "width", value: width, toggle: "width", selected: i === Math.floor(widths.length / 2), icon: "dot", size: width })),
    ...(undo ? [{ id: "undo", tool: "undo", icon: "undo" }] : []),
    ...(clear ? [{ id: "clear", tool: "clear", icon: "clear", color: "#d93a3f" }] : []),
  ];
}

// ---------------------------------------------------------------------------------------------
// Validation: controllers draw only what they understand, and never trust sizes or text blindly.

const str = (v, max = 120) => (typeof v === "string" ? v.slice(0, max) : v == null ? "" : String(v).slice(0, max));
const num = (v, lo, hi, fallback) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback);
const color = (v) => (typeof v === "string" && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v) ? v : null);

/** A clean copy of a surface description, or null when it cannot be drawn. */
export function normalizeSurface(input, { onWarning = warning => console.warn(warning.message), strict = false } = {}) {
  const invalid = (path, reason) => {
    if (strict) throw Object.assign(new ProtocolError("invalid_view", `${path}: ${reason}`), { path });
    return null;
  };
  if (!input || typeof input !== "object" || Array.isArray(input)) return invalid("surface", "Expected a surface object.");
  if (input.v !== SURFACE_VERSION) return invalid("surface.v", "Unsupported surface version.");
  if (!input.root) return invalid("surface.root", "Expected a drawable part.");
  let budget = 160; // parts and keys in total
  const text = (value, field, path) => {
    const limit = SURFACE_TEXT_LIMITS[field], original = value == null ? "" : String(value);
    if (original.length > limit) onWarning?.(Object.assign(new RangeError(`Surface ${String(input.id)}: ${path} has ${original.length} characters; the limit is ${limit}. Shorten it or split it across parts.`), { code: "surface_text_too_long", path, limit, length: original.length }));
    return str(value, limit);
  };
  function node(n, depth, path = "root") {
    if (!n || typeof n !== "object" || Array.isArray(n)) return invalid(`surface.${path}`, "Expected a part object.");
    if (depth > 6 || --budget < 0) return invalid(`surface.${path}`, "Surface exceeds the part or depth budget.");
    const base = { type: n.type, weight: num(n.weight, 0, 50, 1), ...(n.size != null ? { size: num(n.size, 8, 2000, 40) } : {}), ...(n.id != null ? { id: str(n.id, 40) } : {}) };
    if (GROUPS.has(n.type)) {
      if (strict && (!Array.isArray(n.children) || !n.children.length || n.children.length > 12)) return invalid(`surface.${path}.children`, "Expected 1 to 12 child parts.");
      const children = (Array.isArray(n.children) ? n.children : []).slice(0, 12).map((c, i) => node(c, depth + 1, `${path}.children[${i}]`)).filter(Boolean);
      return children.length ? { ...base, gap: num(n.gap, 0, 80, 14), children } : invalid(`surface.${path}.children`, "Expected drawable child parts.");
    }
    if (!PARTS.has(n.type)) return invalid(`surface.${path}.type`, "Unknown surface part.");
    if (n.type === "spacer") return base;
    if (n.type === "lcd") {
      const out = { ...base, title: text(n.title, "title", path + ".title"), text: text(n.text, "text", path + ".text"), sub: text(n.sub, "sub", path + ".sub") };
      if (n.quick && typeof n.quick === "object" && typeof n.quick.id === "string" && typeof n.quick.label === "string" && typeof n.quick.event === "string" && ICONS.has(n.quick.icon)) out.quick = { id: str(n.quick.id, 40), label: str(n.quick.label, 80), icon: n.quick.icon, event: str(n.quick.event, 48), payload: n.quick.payload && typeof n.quick.payload === "object" && !Array.isArray(n.quick.payload) ? n.quick.payload : {} };
      if (n.timer && typeof n.timer === "object") out.timer = { left: num(n.timer.left, 0, 86400, 0), total: num(n.timer.total, 1, 86400, 60) };
      if (n.meter && typeof n.meter === "object") out.meter = { label: text(n.meter.label, "meterLabel", path + ".meter.label"), value: num(n.meter.value, 0, 1e9, 0), max: num(n.meter.max, 1, 1e9, 1) };
      if (Array.isArray(n.tips)) out.tips = n.tips.slice(0, 12).map((t, i) => text(t, "tip", `${path}.tips[${i}]`)).filter(Boolean);
      if (n.flash && typeof n.flash === "object") out.flash = { text: text(n.flash.text, "flash", path + ".flash.text"), tone: TONES.has(n.flash.tone) ? n.flash.tone : "normal", id: str(n.flash.id ?? n.flash.text, 40) };
      if (n.entry) out.entry = true;
      // A secret (a role, a hand): covered until the player holds the screen.
      if (n.secret) { out.secret = true; out.cover = text(n.cover || "Hold to see", "cover", path + ".cover"); }
      if (n.pages && typeof n.pages === "object") out.pages = { index: Math.round(num(n.pages.index, 0, 63, 0)), count: Math.round(num(n.pages.count, 1, 64, 1)) };
      if (TONES.has(n.tone)) out.tone = n.tone;
      return out;
    }
    if (n.type === "keys") {
      if (strict && (!Array.isArray(n.keys) || !n.keys.length || n.keys.length > 32)) return invalid(`surface.${path}.keys`, "Expected 1 to 32 keys.");
      const list = (Array.isArray(n.keys) ? n.keys : []).slice(0, 32).map((k, i) => {
        if (!k || typeof k !== "object" || Array.isArray(k) || --budget < 0) return invalid(`surface.${path}.keys[${i}]`, "Invalid key or exceeded part budget.");
        const key = { id: str(k.id ?? "key-" + i, 40), label: text(k.label, "label", `${path}.keys[${i}].label`) };
        if (ICONS.has(k.icon)) key.icon = k.icon;
        if (color(k.color)) key.color = color(k.color);
        if (k.repeat === true) key.repeat = true;
        if (typeof k.event === "string") { key.event = str(k.event, 48); if (k.payload && typeof k.payload === "object") key.payload = k.payload; }
        if (Number.isInteger(k.button) && k.button >= 0 && k.button <= 15) key.button = k.button;
        if (["color", "width", "undo", "clear"].includes(k.tool)) { key.tool = k.tool; key.value = k.tool === "color" ? color(k.value) : num(k.value, 1, 24, 4); }
        if (typeof k.toggle === "string") key.toggle = str(k.toggle, 20);
        if (k.value != null && !key.tool) key.value = str(k.value, 40); // tools keep their typed value
        // A confirm key: sends its event with { target } = the value of the key picked in `send`.
        if (typeof k.send === "string") key.send = str(k.send, 20);
        if (k.selected) key.selected = true;
        if (k.disabled) key.disabled = true;
        // A screen key filled with its colour: a vivid keycap rather than a lit display.
        if (k.fill && key.color) key.fill = true;
        // A short live value on the key (LIVE 1:02:11, REC, a count, a countdown).
        if (typeof k.badge === "string" && k.badge.trim()) {
          key.badge = str(k.badge.trim(), 12);
          if (["alert", "good"].includes(k.badgeTone)) key.badgeTone = k.badgeTone;
        }
        // Gestures the sender also wants on this key: a hold, a double tap (sent as payload.gesture).
        if (Array.isArray(k.gestures)) { const g = ["hold", "double"].filter((x) => k.gestures.includes(x)); if (g.length) key.gestures = g; }
        if (k.size != null) key.size = num(k.size, 1, 24, 4);
        // An image on a screen key: a small inline picture (phase 2 draws it; GIFs animate).
        if (typeof k.image === "string" && /^data:image\/(png|gif|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(k.image) && k.image.length <= 90000) key.image = k.image;
        return key;
      }).filter(Boolean);
      if (!list.length) return invalid(`surface.${path}.keys`, "Expected drawable keys.");
      return { ...base, keys: list, shape: ["round", "square", "tile", "screen", "paddle"].includes(n.shape) ? n.shape : "round", ...(Number.isInteger(n.columns) ? { columns: Math.max(1, Math.min(8, n.columns)) } : {}) };
    }
    if (n.type === "canvas") {
      return { ...base, aspect: num(n.aspect, 0.5, 3, 1.5), event: str(n.event || "stroke", 32), enabled: n.enabled !== false, ...(n.clearEvent ? { clearEvent: str(n.clearEvent, 32) } : {}), ...(n.undoEvent ? { undoEvent: str(n.undoEvent, 32) } : {}), ink: n.ink && typeof n.ink === "object" ? { value: num(n.ink.value, 0, 1e6, 0), max: num(n.ink.max, 1, 1e6, 1) } : null };
    }
    if (n.type === "trackpad") {
      // A drawn trackpad: one finger moves, a tap clicks, two fingers scroll or right-click.
      return { ...base, event: str(n.event || "pointer", 32), clickEvent: str(n.clickEvent || "click", 32), scrollEvent: str(n.scrollEvent || "scroll", 32), ...(typeof n.touchEvent === "string" && n.touchEvent ? { touchEvent: str(n.touchEvent, 32) } : {}), enabled: n.enabled !== false };
    }
    if (n.type === "keyboard") {
      return { ...base, ...(typeof n.input?.event === "string" ? { input: { event: str(n.input.event, 48) } } : {}), language: str(n.language || "auto", 20), charset: ["letters", "text", "digits"].includes(n.charset) ? n.charset : "letters", maxLength: num(n.maxLength, 1, 64, 24), ...(n.slots != null ? { slots: num(n.slots, 1, 24, 6) } : {}), submit: { event: str(n.submit?.event || "submit", 32), label: str(n.submit?.label || "ENTER", 10) }, enabled: n.enabled !== false };
    }
    return invalid(`surface.${path}`, "Expected a drawable part.");
  }
  const root = node(input.root, 0);
  if (!root) return null;
  const turn = input.turn && typeof input.turn === "object" ? { you: !!input.turn.you, name: str(input.turn.name, 24), color: color(input.turn.color) || "#5ee08a" } : null;
  return { v: SURFACE_VERSION, id: str(input.id, 60), root, ...(turn ? { turn } : {}), ...(color(input.accent) ? { accent: color(input.accent) } : {}) };
}

// ---------------------------------------------------------------------------------------------
// Layout: the surface fills the screen; parts get rectangles in design units.

/** Surfaces have a portrait canvas too. Keep landscape controllers in their existing units.
 * `square` marks a nearly square phone, such as an opened foldable. */
export function surfaceFit(width, height, insets = {}) {
  if (!(width > 1 && height > 1)) return { size: [940, 450], scale: 0, side: 12, bottom: 8, corner: 0, square: false };
  const aspect = width / height, w = height > width ? 450 : Math.max(940, 450 * aspect);
  const scale = width / w, sidePx = Math.max(insets.left || 0, insets.right || 0), bottomPx = insets.bottom || 0;
  const short = Math.min(width, height);
  return { size: [w, w / aspect], scale, side: Math.max(12, sidePx / scale), bottom: Math.max(8, bottomPx / scale),
    corner: sidePx || bottomPx ? 52 / scale : 0, square: short < 740 && Math.max(width, height) / short < 1.6 };
}

/** The body of a surface, [x, y, w, h]: a controller of its own with black all round it, clear of the
 * island, the corners and the home bar, like the gamepad's. Its parts keep inside it. */
export function surfaceBody(fit) {
  const [W, H] = fit.size, side = Math.max(12, fit.side || 0), top = 8;
  return [side, top, W - side * 2, H - top - Math.max(8, fit.bottom || 0)];
}
/** The edge of the body around its parts. */
const BODY_ROOM = [14, 13];

// A row folds when its parts would be too narrow to use. Sizes are preferences, not a reason
// to stretch a key; spare portrait height belongs to screens, paper and trackpads.
function minimumWidth(n) {
  if (n.type === "row") return n.children.reduce((sum,c) => sum + (c.size ?? minimumWidth(c)), 0) + (n.gap ?? 14) * (n.children.length - 1);
  if (n.type === "column") return Math.max(...n.children.map(minimumWidth));
  if (n.type === "keys") return n.shape === "paddle" ? 96 : 24 + (n.columns || Math.min(3, n.keys.length)) * 56 + ((n.columns || Math.min(3, n.keys.length)) - 1) * 12;
  if (n.type === "keyboard") return n.charset === "digits" ? 180 : 320;
  return n.type === "spacer" ? 0 : 220;
}
const horizontalGroup = (n,w) => n.type === "row" && (w >= 600 || minimumWidth(n) <= w);
function preferredHeight(n,w) {
  if (n.type === "row" || n.type === "column") {
    if (horizontalGroup(n,w)) return Math.max(...n.children.map(c => preferredHeight(c,(w-(n.gap ?? 14)*(n.children.length-1))/n.children.length)));
    return n.children.reduce((sum,c) => sum + (c.size ?? preferredHeight(c,w)),0) + (n.gap ?? 14)*(n.children.length-1);
  }
  if (n.type === "keyboard") return Math.min(300, w * (n.charset === "digits" ? 1.1 : .62));
  if (n.type === "keys") {
    const columns = n.columns || Math.min(n.keys.length, Math.max(1, Math.floor((w-12)/84)));
    const rows = Math.ceil(n.keys.length/columns), cap = n.shape === "screen" ? 132 : n.shape === "paddle" ? 96 : n.keys.length === 1 && n.shape === "round" ? 190 : 96;
    return 24 + rows * Math.min(cap, Math.max(24,(w-24-12*(columns-1))/columns)) + 12*(rows-1);
  }
  if (n.type === "canvas") return w/(n.aspect || 1.5);
  if (n.type === "lcd" || n.type === "trackpad") return Infinity;
  return n.size ?? 0;
}

// Reserve room for the contents of a folded group before sharing its spare height.
// Otherwise a fixed key tray can consume its sibling trackpad's entire allocation.
function minimumHeight(n,w) {
  if (n.type === "row" || n.type === "column") {
    const gap = n.gap ?? 14;
    if (horizontalGroup(n,w)) return Math.max(...n.children.map(c => minimumHeight(c,(w-gap*(n.children.length-1))/n.children.length)));
    return n.children.reduce((sum,c) => sum + (c.size ?? minimumHeight(c,w)),0) + gap*(n.children.length-1);
  }
  if (n.type === "keyboard") return Math.min(137,preferredHeight(n,w));
  if (n.type === "keys") {
    const columns = n.columns || Math.min(3,n.keys.length), rows = Math.ceil(n.keys.length/columns);
    return 24 + rows*24 + (rows-1)*12;
  }
  if (n.type === "lcd") return 80;
  if (n.type === "trackpad" || n.type === "canvas") return 96;
  return 0;
}

/**
 * Where everything goes. `fit` is surfaceFit(...) output: size [w, h] and the side/bottom keep-outs.
 * Returns { content, parts: [{ node, rect: [x, y, w, h], path }] }. Rows and columns split their
 * length between children: fixed `size` first, then by `weight`. A canvas keeps its aspect and
 * centres in its slot. Nothing ever exceeds the content box, so nothing scrolls.
 */
export function layoutSurface(desc, fit) {
  const [W, H] = fit.size, [bodyX, bodyY, bodyW, bodyH] = surfaceBody(fit), [roomX, roomY] = BODY_ROOM;
  const content = [bodyX + roomX, bodyY + roomY, bodyW - roomX * 2, bodyH - roomY * 2];
  const parts = [];
  // Reserve physical key space before honouring a game's preferred part sizes: a narrow palette or a
  // short confirm tray must not shrink its rubber keys. Sizes are CSS pixels times `unit`.
  // `hard` asks only for the 44 px a finger needs, not for the preferred size of a lone key, a display
  // or paper.
  const unit = 1 / (fit.scale || 1), keyMinimum = 44 * unit;
  // A single game action has the same presence as a face key. A key beside a display, such as a
  // deck's page keys, needs a finger's 44 px and no more.
  const keySize = (n, hard) => (!hard && n.keys.length === 1 && !n.keys[0].tool && n.shape !== "paddle" ? 64 : 44) * unit;
  /** The least length of a part along one axis, in a room of [width, height]. */
  function floor(n, horizontal, room, hard = false) {
    if (n.type === "row" || n.type === "column") {
      const gaps = (n.gap ?? 14) * (n.children.length - 1), across = horizontalGroup(n, room[0]);
      if (across && !horizontal) {
        // A tray that is short of height can use another column. Measure the row by the height at which
        // the least widths of all its children fit together. It is never lower than one whole key.
        const least = width => Math.max(...n.children.map(c => floor(c, false, [width, room[1]], hard)));
        let low = least(Infinity), high = Math.max(low, least(room[0]));
        for (let i = 0; i < 24; i++) {
          const height = (low + high) / 2;
          if (n.children.reduce((sum, c) => sum + floor(c, true, [room[0], height], hard), 0) + gaps <= room[0]) high = height; else low = height;
        }
        return high;
      }
      const sizes = n.children.map(c => floor(c, horizontal, room, hard));
      return across === horizontal ? sizes.reduce((a,b)=>a+b,0) + gaps : Math.max(...sizes);
    }
    if (n.type === "keys") {
      const key = keySize(n, hard), count = n.keys.length, columns = Math.min(n.columns || count, count);
      let cells = horizontal ? columns : Math.ceil(count / columns);
      if (!n.columns || n.keys.every(k => k.tool)) {
        // keyGrid chooses the columns of these: as many cells as fit across the other way.
        const fits = Math.max(1, Math.floor((Math.max(0, room[horizontal ? 1 : 0] - 24) + 12) / (key + 12)));
        cells = Math.max(1, n.columns && horizontal ? columns : 1, Math.ceil(count / fits));
      }
      return 24 + cells * key + (cells - 1) * 12;
    }
    if (n.type === "lcd") {
      const preferred = (horizontal ? 140 : n.quick ? 104 : 54) * unit;
      return hard && !n.quick ? Math.min(preferred, horizontal ? 220 : 80) : preferred;
    }
    if (n.type === "keyboard") return horizontal
      ? Math.max(minimumWidth(n),(n.charset === "digits" ? 3 : 10)*keyMinimum+83)
      : Math.max(137,4*keyMinimum+41);
    if (n.type === "canvas" || n.type === "trackpad") {
      const preferred = (horizontal ? 144 : 96) * unit;
      return hard ? Math.min(preferred, horizontal ? 220 : 96) : preferred;
    }
    return 0;
  }
  // A nearly square phone has height to spare: a deck's keys may stand a little taller there.
  function roomy(n) {
    if (n.shape === "screen" && !!n.roomy !== !!fit.square) n.roomy = !!fit.square;
    return n;
  }
  /** The width a part can use in a room: keys end at their widest proportions, paper at its shape. */
  function usable(n, w, h) {
    if (n.type === "keys") return Math.min(w, keyTray(roomy(n), [0, 0, w, h])[2]);
    if (n.type === "canvas") return Math.min(w, h * (n.aspect || 1.5));
    if (n.type !== "column") return w;
    // A lone key fits any width, so it follows the grid it stands with.
    const { spans } = divide(n, [0, 0, w, h]), ends = n.children.map((c, i) => usable(c, w, spans[i]));
    const grids = ends.filter((v, i) => n.children[i].type !== "keys" || n.children[i].keys.length > 1);
    return Math.max(...(grids.length ? grids : ends));
  }
  /** How a row or a column shares its room between its parts. */
  function divide(n, rect) {
    const horizontal = horizontalGroup(n,rect[2]), length = horizontal ? rect[2] : rect[3], gap = Math.min(n.gap ?? 14, length / Math.max(1,n.children.length-1));
    const free = Math.max(0, length - gap * (n.children.length - 1));
    const fixed = n.children.reduce((a, c) => a + (c.size ?? 0), 0);
    const weights = n.children.reduce((a, c) => a + (c.size != null ? 0 : c.weight ?? 1), 0) || 1;
    const scale = fixed > free ? free / fixed : 1, rest = Math.max(0, free - fixed * scale);
    const floors = n.children.map(c => !horizontal && c.size == null ? minimumHeight(c,rect[2]) : 0);
    const floorTotal = floors.reduce((sum,h) => sum+h,0), floorScale = floorTotal > rest ? rest/floorTotal : 1;
    const spareHeight = Math.max(0,rest-floorTotal*floorScale);
    let spans = n.children.map((c,i) => c.size != null ? c.size * scale : floors[i]*floorScale + (spareHeight * (c.weight ?? 1)) / weights);
    if (W > H) {
      // When the preferred floors do not all fit (a short landscape phone), every part first gives
      // up its preference evenly, down to its hard floor, before anything shrinks below that: a big
      // lone key never squeezes a keyboard's keys under 44 px.
      const room = [rect[2],rect[3]], soft = n.children.map(c=>floor(c,horizontal,room)), hard = n.children.map(c=>floor(c,horizontal,room,true));
      const softTotal = soft.reduce((a,b)=>a+b,0), hardTotal = hard.reduce((a,b)=>a+b,0);
      const give = softTotal > free && softTotal > hardTotal ? Math.min(1,(softTotal-free)/(softTotal-hardTotal)) : 0;
      const minima = soft.map((v,i)=>v-(v-hard[i])*give), total = minima.reduce((a,b)=>a+b,0);
      const shrink = Math.min(1,free/Math.max(1,total));
      spans = minima.map(v=>v*shrink);
      let extra = Math.max(0,free-total);
      const wanted = n.children.map((c,i)=>c.size == null ? 0 : Math.max(0,c.size-spans[i]));
      const wantedTotal = wanted.reduce((a,b)=>a+b,0), share = Math.min(1,extra/Math.max(1,wantedTotal));
      spans = spans.map((v,i)=>v+wanted[i]*share);extra-=wantedTotal*share;
      const flexible = n.children.reduce((sum,c)=>sum+(c.size == null ? c.weight ?? 1 : 0),0);
      if(flexible)spans=spans.map((v,i)=>v+(n.children[i].size == null ? extra*(n.children[i].weight ?? 1)/flexible : 0));
      else if(extra)spans=spans.map(v=>v+extra/spans.length);
      // Paper already fills its shape. The width it leaves goes to the tools beside it.
      const paper = horizontal ? n.children.findIndex(c=>c.type === "canvas") : -1, trays = n.children.filter(c=>c.type === "keys").length;
      const unused = paper < 0 || !trays ? 0 : Math.max(0,spans[paper]-rect[3]*(n.children[paper].aspect || 1.5));
      if(unused)spans=spans.map((v,i)=>i===paper?v-unused:n.children[i].type === "keys"?v+unused/trays:v);
      // The same on a wide body: the width that keys cannot use goes to a display, a pad or a big key
      // beside them. A key beside a display, such as a page key, stays as it is.
      if (horizontal) {
        const used = n.children.map((c,i)=>usable(c,spans[i],rect[3])), left = spans.reduce((sum,v,i)=>sum+v-used[i],0);
        const takers = left < 1 ? [] : n.children.map((c,i)=>i).filter(i=>!["spacer","row"].includes(n.children[i].type) && n.children[i].shape !== "paddle"
          && used[i] > spans[i]-1 && usable(n.children[i],spans[i]+left,rect[3]) > spans[i]+1);
        if (takers.length) spans = spans.map((v,i)=>takers.includes(i) ? usable(n.children[i],v+left/takers.length,rect[3]) : used[i]);
      }
    }
    if (!horizontal) {
      let spare = 0;
      n.children.forEach((c,i) => {
        // A deck row has narrow paging keys around a wide grid. An equal-width estimate
        // understates the grid's height and gives that space to the LCD instead.
        const deckRow = c.type === "row" && c.children.some(n=>n.type === "keys" && n.shape === "screen");
        // In landscape every tray fills the body. Only paper keeps its shape there.
        const fills = deckRow || W > H && c.type !== "canvas";
        const cap = fills ? Infinity : Math.max(preferredHeight(c,rect[2]), W > H ? floor(c,false,[rect[2],rect[3]]) : 0);
        if (c.size == null && spans[i] > cap) { spare += spans[i]-cap; spans[i] = cap; }
      });
      const screens = n.children.map((c,i) => preferredHeight(c,rect[2]) === Infinity ? i : -1).filter(i => i >= 0);
      if (screens.length) for (const i of screens) spans[i] += spare/screens.length;
      else if (spare && rect[2] < 600) {
        // A tray-only column stays centred, rather than putting a large empty gap below it.
        rect = [...rect]; rect[1] += spare/2;
      }
    }
    return { horizontal, gap, spans, rect };
  }
  function place(n, room, path) {
    if (n.type === "row" || n.type === "column") {
      const { horizontal, gap, spans, rect } = divide(n, room);
      // Parts that all end before the room does stand in its middle.
      const over = horizontal && W > H ? Math.max(0, rect[2] - spans.reduce((sum, v) => sum + v, 0) - gap * (spans.length - 1)) : 0;
      let at = horizontal ? rect[0] + over / 2 : rect[1];
      n.children.forEach((c, i) => {
        const span = spans[i];
        const r = horizontal ? [at, rect[1], span, rect[3]] : [rect[0], at, rect[2], span];
        place(c, r, path.concat(i));
        at += span + gap;
      });
      return;
    }
    if (n.type === "spacer") return;
    let r = room;
    if (n.type === "canvas") {
      // The paper's frame ends where the key trays beside it end.
      const [x, y, w, h] = room, a = n.aspect || 1.5;
      const cw = Math.max(1, Math.min(w - 18, (h - 18) * a)), ch = cw / a;
      r = [x + (w - cw) / 2, y + (h - ch) / 2, cw, ch];
    }
    if (n.quick) n.quick.minimum = 44 / Math.max(fit.scale, 0.001);
    if (n.type === "keys") roomy(n);
    parts.push({ node: n, rect: r, path: path.join(".") });
  }
  place(desc.root, content, []);
  // One MENU key per surface: on the top LCD (the right-most of those level with it).
  const lcds = parts.filter((p) => p.node.type === "lcd");
  if (lcds.length) {
    const top = Math.min(...lcds.map((p) => p.rect[1]));
    const chosen = lcds.filter((p) => p.rect[1] - top < 1).sort((a, b) => b.rect[0] - a.rect[0])[0];
    chosen.menu = true;
  }
  return { content, parts };
}

/** The tray a keys part sits in: hugging its key cluster, centred in the part's slot. */
export function keyTray(part, rect) {
  const grid = keyGrid(part, rect);
  if (!grid.length) return rect;
  const xs = grid.map((g) => g.rect[0]), ys = grid.map((g) => g.rect[1]);
  const x1 = Math.max(...grid.map((g) => g.rect[0] + g.rect[2])), y1 = Math.max(...grid.map((g) => g.rect[1] + g.rect[3]));
  const pad = 12, x0 = Math.min(...xs), y0 = Math.min(...ys);
  return [Math.max(rect[0], x0 - pad), Math.max(rect[1], y0 - pad), Math.min(rect[2], x1 - x0 + pad * 2), Math.min(rect[3], y1 - y0 + pad * 2)];
}

/** Key rectangles inside a keys part: a grid of keys as large as fit, packed and centred. */
export function keyGrid(part, rect) {
  const list = part.keys, n = list.length, [x, y, w, h] = rect, pad = 12, gap = 12;
  const inner = [x + pad, y + pad, w - pad * 2, h - pad * 2];
  let columns = part.columns;
  if (!columns || list.every(key => key.tool)) {
    // The most square keys: try each column count and keep the biggest key.
    let best = 1, bestSize = 0;
    for (let c = 1; c <= n; c++) {
      const rows = Math.ceil(n / c), size = Math.min((inner[2] - gap * (c - 1)) / c, (inner[3] - gap * (rows - 1)) / rows);
      if (size > bestSize) { bestSize = size; best = c; }
    }
    columns = best;
  }
  const rows = Math.ceil(n / columns), round = part.shape === "round";
  let cw = (inner[2] - gap * (columns - 1)) / columns, ch = (inner[3] - gap * (rows - 1)) / rows;
  // Round keys are circles. Every other key fills its cell: wide rather than square.
  if (round) cw = ch = Math.min(cw, ch, n === 1 ? 190 : 96); // a lone round key is a big buzzer
  else if (part.shape === "screen") { ch = Math.min(ch, cw * (part.roomy ? 1.25 : 1.1)); cw = Math.min(cw, ch * 1.75); }
  else if (part.shape === "paddle") { ch = Math.min(ch, 100); cw = Math.min(cw, ch * 3.5); }
  else if (part.shape === "tile" && n === 1) ch = Math.min(ch, cw * 1.8); // the one key that matters
  else { ch = Math.min(ch, cw, 132); cw = Math.min(cw, ch * (part.shape === "tile" ? 3.6 : list.some(key => key.icon) ? 1 : 1.9)); }
  const blockW = columns * cw + gap * (columns - 1), blockH = rows * ch + gap * (rows - 1);
  const bx = inner[0] + (inner[2] - blockW) / 2, by = inner[1] + (inner[3] - blockH) / 2;
  return list.map((key, i) => {
    const c = i % columns, r = Math.floor(i / columns);
    // A short last row is centred.
    const inRow = r === rows - 1 ? n - columns * (rows - 1) : columns, offset = ((columns - inRow) * (cw + gap)) / 2;
    return { key, rect: [bx + offset + c * (cw + gap), by + r * (ch + gap), cw, ch] };
  });
}

/** Keyboard artwork, shared by painting and hit testing. Wide control keys retain their units. */
export function keyboardGrid(rows, rect, { direction = "ltr" } = {}) {
  const [x,y,w,h] = rect, pad = Math.min(10,w*.1,h*.1);
  const units = Math.max(1,...rows.map(r => r.reduce((sum,k) => sum + (k.width || 1),0)));
  const gap = Math.min(7,(w-pad*2)/(units*2),(h-pad*2)/(Math.max(1,rows.length)*2));
  let unit = Math.max(0,(w-pad*2-gap*(units-1))/units);
  const kh = Math.max(0,Math.min((h-pad*2-gap*(rows.length-1))/Math.max(1,rows.length),unit*1.3,96));
  unit = Math.min(unit,kh*1.3);
  const top = y + (h-(rows.length*kh+gap*(rows.length-1)))/2, out = [];
  rows.forEach((row,ri) => {
    const rowUnits = row.reduce((sum,k) => sum+(k.width || 1),0), rowWidth = rowUnits*unit+gap*(rowUnits-1);
    let at = x+(w-rowWidth)/2;
    for (const key of direction === "rtl" ? [...row].reverse() : row) {
      const width = (key.width || 1)*unit+gap*((key.width || 1)-1);
      out.push({key,rect:[at,top+ri*(kh+gap),width,kh]}); at += width+gap;
    }
  });
  return out;
}

/** Which layout path and key a point (design units) is on. */
export function hitSurface(layout, point) {
  const [px, py] = point;
  for (const p of layout.parts) {
    const [x, y, w, h] = p.rect;
    if (px >= x && px <= x + w && py >= y && py <= y + h) return p;
  }
  return null;
}

/** Seconds left on a timer that counted down since it was received (`at` in ms). */
export function timerLeft(timer, receivedAt, now) {
  return Math.max(0, timer.left - Math.max(0, now - receivedAt) / 1000);
}

/** Whether a phone's app (from its join event: { platform, version }) draws surfaces. */
export function supportsSurfaces(app) {
  if (!app || !app.platform || app.platform === "web" || app.platform === "browser") return true;
  const min = SURFACE_APPS[app.platform];
  return !!min && typeof app.version === "string" && compareVersions(app.version, min) >= 0;
}

/**
 * The view to send one phone. A surface view may carry `legacy`, the older view for apps that do
 * not draw surfaces yet; they get that (or a plain "update" note), everyone else the surface.
 */
export function viewFor(view, app, { viewResults = false } = {}) {
  if (view?.kind !== "surface") {
    const next = supportsSurfaces(app) ? asSurface(view) : view;
    return view?.notice === undefined ? next : { ...next, notice: view.notice };
  }
  // Phones reporting view results choose their own fallback and report what they drew.
  if (viewResults) return view;
  if (supportsSurfaces(app)) { const { legacy, ...rest } = view; return rest; }
  const fallback = view.legacy || { kind: "waiting", title: "Update Controller+", text: "Update the Controller+ app to play this game." };
  return { ...fallback, ...(view.id === undefined ? {} : { id: view.id }), ...(view.notice === undefined ? {} : { notice: view.notice }), ...(view.feedback === undefined || typeof fallback.feedback === "string" ? {} : {feedback:view.feedback}) };
}

/**
 * The generic older views, drawn as surfaces for phones that can: a game that still sends
 * "waiting" or "choices" looks like the rest of the controller, with no change on its side.
 * Anything else (the gamepad, game-specific kinds) passes through unchanged.
 */
export function asSurface(view) {
  if (view?.kind === "waiting") {
    return { ...surface({ id: "waiting/" + (view.title || "") + "/" + (view.text || ""), root: lcd({ title: view.title || "", text: view.text || "Please wait", sub: view.sub || "" }) }), ...(view.id === undefined ? {} : { id: view.id }), ...(view.notice === undefined ? {} : { notice: view.notice }), ...(view.feedback === undefined ? {} : {feedback:view.feedback}), legacy: view };
  }
  if (view?.kind === "choices") {
    const list = (view.choices || []).slice(0, 12), ask = view.text || view.title || "Choose";
    const done = !!view.submitted, columns = list.length <= 4 ? 2 : 3;
    const root = done
      ? lcd({ title: view.title || "", text: view.status || "Your choice is in", sub: ask })
      : column([
          lcd({ size: 92, title: view.title || "", text: ask }),
          // Answer pads in the face buttons' colours, like a game show (a game's own colour wins).
          keys(list.map((c, i) => ({ id: "c-" + i, label: String(c.label || c.id), event: c.event || "choice", payload: { target: c.id }, color: c.color || (list.length <= 4 ? ["#d93a3f", "#3f6fd9", "#f2b51d", "#2f9b55"][i] : undefined) })).map((k) => (k.color ? k : (({ color, ...rest }) => rest)(k))), { shape: "tile", columns }),
        ]);
    return { ...surface({ id: "choices/" + (view.title || "") + "/" + ask + (done ? "/done" : ""), root }), ...(view.id === undefined ? {} : { id: view.id }), ...(view.feedback === undefined ? {} : {feedback:view.feedback}), legacy: view };
  }
  return view;
}

const record = v => v !== null && typeof v === "object" && !Array.isArray(v);
const patchId = (v, max) => typeof v === "string" && v.length > 0 && v.length <= max && !["__proto__", "constructor", "prototype"].includes(v);
const badPatch = () => { throw new ProtocolError("invalid_surface_patch", "Invalid surface patch."); };
/** Strict, bounded updates to display fields only; null restores the field's default. */
export function validateSurfacePatch(patch) {
  if (!record(patch) || !patchId(patch.surface, 60) || Object.keys(patch).some(k => !["surface", "parts", "keys"].includes(k))) badPatch();
  const out = { surface: patch.surface };
  let count = 0;
  for (const group of ["parts", "keys"]) {
    if (patch[group] === undefined) continue;
    if (!record(patch[group])) badPatch();
    const entries = [];
    for (const [id, fields] of Object.entries(patch[group])) {
      if (++count > 160 || !patchId(id, 40) || !record(fields)) badPatch();
      const clean = {};
      for (const [key, value] of Object.entries(fields)) {
        const lengths = group === "parts" ? { title: SURFACE_TEXT_LIMITS.title, text: SURFACE_TEXT_LIMITS.text, sub: SURFACE_TEXT_LIMITS.sub } : { label: SURFACE_TEXT_LIMITS.label, badge: 12 };
        const display = group === "parts" && ["meter", "flash"].includes(key);
        const valid = Object.hasOwn(lengths, key)
          ? typeof value === "string" && value.length <= lengths[key]
          : display ? validLCDDisplay(key, value) : group === "keys" && (["selected", "disabled"].includes(key) ? typeof value === "boolean"
            : key === "color" ? !!color(value) : key === "badgeTone" && ["normal", "alert", "good"].includes(value));
        const known = Object.hasOwn(lengths, key) || display || group === "keys" && ["selected", "disabled", "color", "badgeTone"].includes(key);
        if (!known || value !== null && !valid) badPatch();
        clean[key] = display && value !== null ? { ...value } : value;
      }
      entries.push([id, clean]);
    }
    out[group] = Object.fromEntries(entries);
  }
  if (new TextEncoder().encode(JSON.stringify(out)).length > 14000) badPatch();
  return out;
}

function validLCDDisplay(key, value) {
  if (!record(value)) return false;
  const rules = key === "meter"
    ? { label: v => typeof v === "string" && v.length <= SURFACE_TEXT_LIMITS.meterLabel, value: v => Number.isFinite(v) && v >= 0 && v <= 1e9, max: v => Number.isFinite(v) && v >= 1 && v <= 1e9 }
    : { text: v => typeof v === "string" && v.length <= SURFACE_TEXT_LIMITS.flash, tone: v => TONES.has(v), id: v => typeof v === "string" && v.length <= 40 };
  return Object.entries(value).every(([field, v]) => Object.hasOwn(rules, field) && rules[field](v));
}

/** Immutable merge into a saved view. A different surface returns null. Unknown or ambiguous
 * target IDs fail, so an update cannot quietly change the wrong display. */
export function mergeSurfacePatch(view, patch) {
  patch = validateSurfacePatch(patch);
  if (view?.kind !== "surface" || view.surface?.id !== patch.surface) return null;
  if (!normalizeSurface(view.surface)) badPatch();
  const next = structuredClone(view), parts = new Map(), keys = new Map();
  const remember = (map, id, node) => map.set(id, map.has(id) ? null : node);
  let budget = 160;
  function visit(node, depth = 0) {
    if (!record(node) || depth > 6 || --budget < 0) badPatch();
    if (GROUPS.has(node.type)) for (const child of (node.children || []).slice(0, 12)) visit(child, depth + 1);
    if (node.type === "lcd" && node.id != null) remember(parts, String(node.id).slice(0, 40), node);
    if (node.type === "keys") (node.keys || []).slice(0, 32).forEach((key, i) => {
      if (--budget < 0 || !record(key)) badPatch();
      remember(keys, String(key.id ?? "key-" + i).slice(0, 40), key);
    });
  }
  visit(next.surface.root);
  for (const [group, targets] of [["parts", parts], ["keys", keys]]) {
    for (const [id, fields] of Object.entries(patch[group] || {})) {
      const target = targets.get(id);
      if (!target) badPatch();
      for (const [key, value] of Object.entries(fields)) {
        if (value === null) delete target[key];
        else target[key] = value;
      }
    }
  }
  return next;
}
