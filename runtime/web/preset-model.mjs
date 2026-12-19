// One table per profile: for every control on the phone, what it sends. A control can send a
// gamepad button, a key (with optional modifiers), a mouse button or wheel step, or nothing; a
// stick can be one of the gamepad's sticks, four keys, the pointer, scrolling, or nothing.
// Shared by the owner studio and the bridge. Key names are physical KeyboardEvent.code names.
// A profile may also build the controller itself (`parts`: a left part, a right part and the
// keys on top, qa/parts/CONTRACT.md); `extras` then holds what each of its buttons that has no
// gamepad button of its own sends.
import { normalizeParts, partsExtras, partsControls, partsFromRows, knowsTwoParts, needsTwoParts } from "../sdk/web/gamepad-parts.mjs";
import { BUTTONS as CONTROL_IDS } from "../sdk/src/controls.mjs";
import { REPEAT_MODES } from "./key-repeat.mjs";
export const LEGACY_KEYS = Object.freeze([
  ...Array.from({ length: 26 }, (_, i) => "Key" + String.fromCharCode(65 + i)),
  ...Array.from({ length: 10 }, (_, i) => "Digit" + i),
  ...Array.from({ length: 12 }, (_, i) => "F" + (i + 1)),
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space", "Enter", "Escape", "Tab", "Backspace",
  "ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "AltLeft", "AltRight",
  "Minus", "Equal", "BracketLeft", "BracketRight", "Semicolon", "Quote", "Comma", "Period", "Slash", "Backquote",
]);
// Saved layouts travel between computers. Availability belongs to the helper,
// rather than the file format or the intersection of all platforms' tables.
export const ALLOWED_KEYS = Object.freeze([...LEGACY_KEYS,
  ...Array.from({ length: 8 }, (_, i) => "F" + (i + 13)),
  "MetaLeft", "MetaRight", "Delete", "Home", "End", "PageUp", "PageDown", "Backslash", "CapsLock",
  ...Array.from({ length: 10 }, (_, i) => "Numpad" + i),
  "NumpadDecimal", "NumpadMultiply", "NumpadAdd", "NumpadSubtract", "NumpadDivide", "NumpadEnter", "NumpadEqual", "NumLock",
]);
const keys = new Set(ALLOWED_KEYS);
export function supportedKeys(backend = {}) {
  return Array.isArray(backend.supportedKeys) ? backend.supportedKeys.filter(code => keys.has(code)) : [...LEGACY_KEYS];
}
// Held with a key (Ctrl + C). In this order they go down before the key and come up after it.
export const MODIFIERS = Object.freeze(["ControlLeft", "ControlRight", "AltLeft", "AltRight", "ShiftLeft", "ShiftRight", "MetaLeft", "MetaRight"]);
const modifiers = new Set(MODIFIERS);
export const isModifier = code => modifiers.has(code);
export const DIRECTIONS = Object.freeze(["Up", "Down", "Left", "Right"]);
export const BUTTONS = Object.freeze([
  "South / A", "East / B", "West / X", "North / Y", "L", "R", "L2", "R2", "Select", "Start", "L3", "R3",
]);
// The phone's sixteen controls and the gamepad's sixteen buttons share one order.
export const CONTROL_NAMES = Object.freeze(["A button", "B button", "X button", "Y button", "Left shoulder", "Right shoulder", "Left trigger", "Right trigger", "Select", "Start", "Left stick tap", "Right stick tap", "D-pad up", "D-pad down", "D-pad left", "D-pad right"]);
export const PAD_NAMES = Object.freeze(["A", "B", "X", "Y", "L", "R", "L2", "R2", "Select", "Start", "L3", "R3", "↑", "↓", "←", "→"]);
export const PAD_WORDS = Object.freeze(["A", "B", "X", "Y", "L", "R", "L2", "R2", "Select", "Start", "Left stick press", "Right stick press", "D-pad up", "D-pad down", "D-pad left", "D-pad right"]);
export const SHAPE_NAMES = Object.freeze(["Cross", "Circle", "Square", "Triangle"]);
export const TYPES = Object.freeze(["xbox", "playstation", "nintendo"]);
// What games see: one of the three families, or "none": the computer shows games no gamepad for
// this profile, and its controls send keys and the mouse only.
export const GAME_TYPES = Object.freeze([...TYPES, "none"]);
export const TYPE_NAMES = Object.freeze({ xbox: "Xbox", playstation: "PlayStation", nintendo: "Nintendo", none: "No controller" });
export const SHAPES = Object.freeze([["gamepad", "Gamepad"], ["wheel", "Wheel"], ["flight", "Flight stick"], ["remote", "Motion remote"]]);
export const STICK_MODES = Object.freeze(["left", "right", "keys", "mouse", "scroll", "off"]);
// Old key layouts (at most 32) and old gamepad profiles (at most 96) all fit in the one library.
export const MAX_PRESETS = 128;
const key = (code, mods) => (mods?.length ? { type: "key", code, mods: [...mods] } : { type: "key", code });
const click = (button) => ({ type: "mouse", button });
const pad = (button) => ({ type: "pad", button });
const wheel = (step) => ({ type: "wheel", step });
export const padTarget = pad, keyTarget = key, mouseTarget = click, wheelTarget = wheel;
const arrows = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].map(code => key(code));
const none4 = () => [null, null, null, null];
function builtin(id, name, directions, buttons, right = "off") {
  return {
    id, name, base: id, kind: "keys",
    dpad: directions,
    buttons: Array.from({ length: 12 }, (_, i) => buttons[i] || null),
    sticks: [
      { mode: "keys", directions: structuredClone(directions) },
      { mode: right, directions: none4() },
    ],
  };
}
// Every control to its own gamepad button: the same table a gamepad has.
function gamepadTable(type = "xbox") {
  const face = type === "nintendo" ? [1, 0, 3, 2] : [0, 1, 2, 3];
  return {
    dpad: [12, 13, 14, 15].map(pad),
    buttons: Array.from({ length: 12 }, (_, i) => pad(i < 4 ? face[i] : i)),
    sticks: [{ mode: "left", directions: none4() }, { mode: "right", directions: none4() }],
  };
}
function freeze(value) {
  if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
// The starters, in the order their cartridges are shown. Gamepad is the default.
export const BUILT_INS = freeze([
  { id: "gamepad", name: "Gamepad", base: "gamepad", kind: "gamepad", ...gamepadTable() },
  builtin("arrows", "Arrows and Space", arrows, [key("Space"), key("Enter"), key("ControlLeft"), key("AltLeft"), key("KeyQ"), key("KeyE"), null, null, key("Escape"), key("Enter")]),
  builtin("wasd", "WASD and mouse", ["KeyW", "KeyS", "KeyA", "KeyD"].map(code => key(code)), [key("Space"), key("KeyE"), key("KeyR"), key("KeyF"), key("KeyQ"), key("ShiftLeft"), click(1), click(0), key("Tab"), key("Escape")], "mouse"),
  builtin("retro", "Retro", arrows, [key("KeyZ"), key("KeyX"), key("KeyA"), key("KeyS"), key("KeyQ"), key("KeyW"), null, null, key("ShiftRight"), key("Enter")]),
]);
export function validId(value) { return typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,39}$/.test(value); }
export function validName(value) { return typeof value === "string" && value.length > 0 && value.length <= 40 && value.trim() === value && !/[\p{C}\p{Zl}\p{Zp}]/u.test(value); }
function shape(value, fields) {
  return value && !Array.isArray(value) && typeof value === "object" &&
    Object.keys(value).length === fields.length && fields.every((field) => Object.hasOwn(value, field));
}
export function validateTarget(target) {
  if (target === null) return null;
  if (shape(target, ["type"]) && target.type === "double-click") return { type: "double-click" };
  if (shape(target, ["type", "code"]) && target.type === "key" && keys.has(target.code)) return key(target.code);
  if (shape(target, ["type", "code", "mods"]) && target.type === "key" && keys.has(target.code) && Array.isArray(target.mods) &&
      target.mods.length <= 4 && new Set(target.mods).size === target.mods.length && target.mods.every(m => modifiers.has(m) && m !== target.code))
    return key(target.code, MODIFIERS.filter(m => target.mods.includes(m)));
  if (shape(target, ["type", "button"]) && target.type === "mouse" && Number.isInteger(target.button) && target.button >= 0 && target.button <= 2) return click(target.button);
  if (shape(target, ["type", "button"]) && target.type === "pad" && Number.isInteger(target.button) && target.button >= 0 && target.button <= 15) return pad(target.button);
  if (shape(target, ["type", "step"]) && target.type === "wheel" && ["up", "down"].includes(target.step)) return wheel(target.step);
  throw new Error("Choose a gamepad button, an allowed key, the mouse or Nothing.");
}
function targets(value, count) {
  if (!Array.isArray(value) || value.length !== count || Object.keys(value).length !== count) throw new Error("Every control needs exactly one target.");
  return value.map(validateTarget);
}
const STICK_FIELDS = ["mode", "directions", "speed", "doubleTap", "deadzone", "invertY"];
const PRESET_FIELDS = ["id", "name", "base", "kind", "dpad", "buttons", "sticks", "type", "shape", "triggerFeel", "parts", "extras", "repeat"];
// While held (`repeat`, by control: b0-b11 the buttons, d0-d3 the D-pad, s0 and s1 a stick's four
// keys, x:<id> an extra button). A plain key repeats like a keyboard's, speeding up; a shortcut
// with Ctrl, Alt or Cmd and a modifier on its own are pressed once. Only choices that differ from
// that are saved.
export const canRepeat = target => target?.type === "key" && !isModifier(target.code);
export const repeatDefault = target => (canRepeat(target) && (target.mods || []).every(m => m.startsWith("Shift")) ? "faster" : "none");
export const repeatOf = (preset, id, target) => (!canRepeat(target) ? "none" : REPEAT_MODES.includes(preset?.repeat?.[id]) ? preset.repeat[id] : repeatDefault(target));
function validateRepeat(value, table) {
  if (value === undefined) return null;
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.values(value).some(mode => !REPEAT_MODES.includes(mode))) throw new Error("Choose what each key does while it is held.");
  const out = {};
  for (const [id, mode] of Object.entries(value)) {
    const m = /^(?:b(\d|1[01])|d([0-3])|s([01])|x:(.+))$/.exec(id);
    const targets = !m ? [] : m[1] !== undefined ? [table.buttons[+m[1]]] : m[2] !== undefined ? [table.dpad[+m[2]]]
      : m[3] !== undefined ? (table.sticks[+m[3]].mode === "keys" ? table.sticks[+m[3]].directions : []) : [table.extras?.[m[4]]];
    if (targets.some(t => canRepeat(t) && repeatDefault(t) !== mode)) out[id] = mode;
  }
  return Object.keys(out).length ? out : null;
}
/** Every target a profile can send (stick directions count only while the stick presses keys). */
export function profileTargets(preset) {
  return [...preset.buttons, ...preset.dpad, ...preset.sticks.flatMap(s => [...(s.mode === "keys" ? s.directions : []), s.doubleTap || null]), ...Object.values(preset.extras || {})].filter(Boolean);
}
/** The buttons of a built controller that have no gamepad button of their own, in control order. */
export const extraIds = parts => (parts ? partsExtras(parts) : []);
/**
 * A checked `parts` (the combination, with names and colours of its own buttons) and the targets
 * of its extra buttons. Extras of buttons the combination does not have are dropped, so changing a
 * side keeps every target that still has a button.
 */
function validateParts(value) {
  if (value.parts === undefined) {
    if (value.extras !== undefined) throw new Error("Only a controller you build yourself has extra buttons.");
    return {};
  }
  const parts = normalizeParts(value.parts);
  if (!parts) throw new Error("Choose a part for each side and the keys on top.");
  if (value.extras === undefined) return { parts };
  if (!value.extras || typeof value.extras !== "object" || Array.isArray(value.extras)) throw new Error("Choose a target for each extra button.");
  const allowed = new Set(extraIds(parts));
  const kept = Object.entries(value.extras).filter(([id]) => allowed.has(id)).map(([id, target]) => [id, validateTarget(target)]).filter(([, target]) => target);
  return kept.length ? { parts, extras: Object.fromEntries(kept) } : { parts };
}
// The same table with nothing that sends a gamepad signal: those buttons send nothing and those sticks are off.
function withoutPad(table) {
  const keep = t => (t?.type === "pad" ? null : t), extras = Object.entries(table.extras || {}).filter(([, t]) => t?.type !== "pad");
  const out = { ...table, buttons: table.buttons.map(keep), dpad: table.dpad.map(keep),
    sticks: table.sticks.map(({ doubleTap, ...stick }) => ({ ...stick, ...(["left", "right"].includes(stick.mode) ? { mode: "off" } : {}), ...(doubleTap !== undefined && doubleTap?.type !== "pad" ? { doubleTap } : {}) })) };
  if (extras.length) out.extras = Object.fromEntries(extras); else delete out.extras;
  return out;
}
/** At least one control sends a gamepad signal: the computer keeps a virtual gamepad for this phone. */
export function usesPad(preset) {
  return !!preset && preset.type !== "none" && (preset.sticks.some(s => ["left", "right"].includes(s.mode)) || profileTargets(preset).some(t => t.type === "pad"));
}
/** At least one control presses keys or uses the mouse on the computer. */
export function usesSystem(preset) {
  return !!preset && (preset.sticks.some(s => ["mouse", "scroll"].includes(s.mode)) || profileTargets(preset).some(t => t.type !== "pad"));
}
export const hasDoubleTap = preset => !!preset && preset.sticks.some(s => s.doubleTap);
/**
 * The controls a phone can press while it draws `parts` (qa/parts/CONTRACT.md): its buttons by
 * control index (0-11, the D-pad 12-15), its two sticks (a second D-pad that steers the right
 * stick counts as the right stick) and its extra buttons. The studio's table shows the same rows
 * (partsTable in parts-studio.mjs).
 */
export function partsReach(parts) {
  const buttons = new Set([8, 9]), sticks = [false, false], extras = new Set();
  if (parts.shoulders !== "none") { buttons.add(4); buttons.add(5); }
  if (parts.shoulders === "lr-triggers") { buttons.add(6); buttons.add(7); }
  for (const c of partsControls(parts, { body: "grip" })) {
    if (c.kind === "stick") { const right = c.sends === "stick.right"; sticks[right ? 1 : 0] = true; if (c.press) buttons.add(right ? 11 : 10); }
    else if (c.kind === "dpad") { if (c.sends === "dpad") [12, 13, 14, 15].forEach(i => buttons.add(i)); else sticks[1] = true; }
    else if (c.sends) buttons.add(CONTROL_IDS.indexOf(c.sends));
    else extras.add(c.id);
  }
  return { buttons, sticks, extras };
}
/**
 * The combination a phone draws for a profile, from its settings report: the profile's parts while
 * its Layout follows the computer, its own otherwise (the part rows say which). Null when it draws
 * every control or cannot say: a phone without part rows (an older app shows the nearest built-in
 * layout, and one that reported nothing yet is unknown), a shape other than the gamepad, or a
 * profile that builds nothing (the computer then asks for every control).
 */
export function drawnParts(settings, preset) {
  const value = id => settings?.find(row => row.id === id)?.value;
  if (!settings?.some(row => row.id === "part-left") || (value("mode") ?? "gamepad") !== "gamepad") return null;
  const layout = value("layout");
  if (layout && layout !== "auto") return partsFromRows(settings);
  // A phone app from before two parts on a side ignores such a combination: it shows a built-in layout.
  return preset?.parts && !(needsTwoParts(preset.parts) && !knowsTwoParts(settings)) ? preset.parts : null;
}
/**
 * The profile as a phone that draws `parts` can press it. Controls it does not draw send nothing
 * here, so they ask for no gamepad, keys or mouse (usesPad, usesSystem); the profile itself keeps
 * their targets for a layout that has them. `map` is the seat's button map (output j comes from
 * the phone's button map[j]); a stick's double tap needs the stick's press. No parts: the profile.
 */
export function reachableTable(preset, parts, map = null) {
  if (!preset || !parts) return preset;
  const reach = partsReach(parts), has = j => reach.buttons.has(map ? map[j] : j);
  const sticks = preset.sticks.map((stick, i) => {
    const { doubleTap, ...rest } = stick, shown = reach.sticks[i] ? rest : { mode: "off", directions: none4() };
    return doubleTap && has(10 + i) ? { ...shown, doubleTap } : shown;
  });
  const extras = Object.entries(preset.extras || {}).filter(([id]) => reach.extras.has(id)), out = { ...preset, buttons: preset.buttons.map((t, j) => (has(j) ? t : null)), dpad: preset.dpad.map((t, j) => (has(12 + j) ? t : null)), sticks };
  if (extras.length) out.extras = Object.fromEntries(extras); else delete out.extras;
  return out;
}
// A profile is saved in one canonical form; values at their defaults are left out, so a key
// layout made by an older version is stored exactly as that version wrote it.
export function validatePreset(value) {
  if (!value || Array.isArray(value) || typeof value !== "object" || Object.keys(value).some(k => !PRESET_FIELDS.includes(k)) ||
      !["id", "name", "base", "dpad", "buttons", "sticks"].every(k => Object.hasOwn(value, k)) ||
      !validId(value.id) || !validName(value.name) || !BUILT_INS.some((p) => p.id === value.base) ||
      (value.kind !== undefined && !["gamepad", "keys"].includes(value.kind))) throw new Error("Invalid profile. Names must be 1 to 40 printable characters.");
  if (!Array.isArray(value.sticks) || value.sticks.length !== 2 || Object.keys(value.sticks).length !== 2) throw new Error("A profile needs two sticks.");
  if (value.type !== undefined && !GAME_TYPES.includes(value.type)) throw new Error("Choose Xbox, PlayStation, Nintendo or No controller.");
  if (value.shape !== undefined && !SHAPES.some(([id]) => id === value.shape)) throw new Error("Choose a controller shape.");
  if (value.triggerFeel !== undefined && !["linear", "soft", "firm"].includes(value.triggerFeel)) throw new Error("Choose a trigger feel.");
  const built = validateParts(value);
  let table = {
    ...(built.extras ? { extras: built.extras } : {}),
    dpad: targets(value.dpad, 4), buttons: targets(value.buttons, 12),
    sticks: value.sticks.map((stick) => {
      if (!stick || Object.keys(stick).some(k => !STICK_FIELDS.includes(k)) || !STICK_MODES.includes(stick.mode)) throw new Error("Choose a gamepad stick, keys, the pointer, scrolling or off for each stick.");
      if (stick.speed !== undefined && (!Number.isFinite(stick.speed) || stick.speed < 0.25 || stick.speed > 3)) throw new Error("Choose a speed from 0.25 to 3.");
      if (stick.deadzone !== undefined && (!Number.isFinite(stick.deadzone) || stick.deadzone < 0 || stick.deadzone > 0.4)) throw new Error("Choose a dead zone from 0 to 40%.");
      if (stick.invertY !== undefined && typeof stick.invertY !== "boolean") throw new Error("Choose whether up and down are reversed.");
      return { mode: stick.mode, directions: targets(stick.directions, 4), ...(stick.speed !== undefined ? { speed: stick.speed } : {}), ...(stick.doubleTap !== undefined ? { doubleTap: validateTarget(stick.doubleTap) } : {}),
        ...(stick.deadzone ? { deadzone: stick.deadzone } : {}), ...(stick.invertY ? { invertY: true } : {}) };
    }),
  };
  // Older versions wrote "this phone is a native gamepad" as kind "gamepad" with an empty table.
  if (value.type === "none") table = withoutPad(table);
  else if (value.kind === "gamepad" && !usesPad(table) && !usesSystem(table)) table = { ...gamepadTable(value.type), ...(built.extras ? { extras: built.extras } : {}) };
  const { extras, ...rest } = table, repeat = validateRepeat(value.repeat, table);
  return {
    id: value.id, name: value.name, base: value.base, kind: usesSystem(table) || !usesPad(table) ? "keys" : "gamepad",
    ...(value.type && value.type !== "xbox" ? { type: value.type } : {}), ...(value.shape ? { shape: value.shape } : {}),
    ...(value.triggerFeel && value.triggerFeel !== "linear" ? { triggerFeel: value.triggerFeel } : {}), ...rest,
    ...(built.parts ? { parts: built.parts } : {}), ...(extras ? { extras } : {}), ...(repeat ? { repeat } : {}),
  };
}
export const typeOf = preset => preset?.type || "xbox";
// "What games see": Xbox and PlayStation share one arrangement; Nintendo puts B at the bottom.
// Changing it moves only the face buttons that still send a face button. Keys stay where they are.
// No controller takes every gamepad button and stick out of the table; coming back from it, each
// control that sends nothing gets its own gamepad button again and each stick that is off its stick.
export function retype(preset, type) {
  const was = typeOf(preset);
  let next = structuredClone(preset);
  if (type === "none") next = withoutPad(next);
  else if (was === "none") {
    const home = gamepadTable(type);
    next.buttons = next.buttons.map((t, i) => t || home.buttons[i]); next.dpad = next.dpad.map((t, i) => t || home.dpad[i]);
    next.sticks = next.sticks.map((s, i) => (s.mode === "off" ? { ...s, mode: home.sticks[i].mode } : s));
  } else if ((was === "nintendo") !== (type === "nintendo"))
    for (let i = 0; i < 4; i++) { const t = next.buttons[i]; if (t?.type === "pad" && t.button < 4) t.button = [1, 0, 3, 2][t.button]; }
  if (type === "xbox") delete next.type; else next.type = type;
  return next;
}
// The gamepad profile format of 1.12.0 ({type, shape, buttons[16], sticks, swapSticks, triggerFeel}).
export function padConfig(type = "xbox") {
  const buttons = Array.from({ length: 16 }, (_, i) => i);
  if (type === "nintendo") buttons.splice(0, 4, 1, 0, 3, 2);
  return { type, shape: "gamepad", buttons, sticks: [{ deadzone: 0, invertY: false }, { deadzone: 0, invertY: false }], swapSticks: false, triggerFeel: "linear" };
}
export function validPadConfig(c) {
  return !!c && typeof c === "object" && TYPES.includes(c.type) && SHAPES.some(([id]) => id === c.shape) && Array.isArray(c.buttons) && c.buttons.length === 16 &&
    c.buttons.every(v => Number.isInteger(v) && v >= -1 && v <= 15) && Array.isArray(c.sticks) && c.sticks.length === 2 &&
    c.sticks.every(s => s && Number.isFinite(s.deadzone) && s.deadzone >= 0 && s.deadzone <= .4 && typeof s.invertY === "boolean") && typeof c.swapSticks === "boolean" &&
    (c.triggerFeel === undefined || ["linear", "soft", "firm"].includes(c.triggerFeel));
}
/** Writes a 1.12.0 gamepad configuration into a profile's table. Key and mouse targets of `onto` are replaced. */
export function fromPadConfig(config, onto) {
  if (!validPadConfig(config)) throw new Error("Choose a gamepad button or Nothing for each control.");
  const all = config.buttons.map(b => (b < 0 ? null : pad(b)));
  return validatePreset({
    id: onto.id, name: onto.name, base: onto.base, type: config.type, shape: config.shape, triggerFeel: config.triggerFeel || "linear",
    buttons: all.slice(0, 12), dpad: all.slice(12),
    sticks: config.sticks.map((s, i) => ({ mode: (config.swapSticks ? 1 - i : i) ? "right" : "left", directions: none4(), deadzone: s.deadzone, invertY: s.invertY })),
  });
}
/** The same profile as a 1.12.0 gamepad configuration, for callers that still read one. Controls that send keys read as Nothing. */
export function toPadConfig(preset) {
  const all = [...preset.buttons, ...preset.dpad].map(t => (t?.type === "pad" ? t.button : -1));
  return { type: typeOf(preset), shape: preset.shape || "gamepad", buttons: all, sticks: preset.sticks.map(s => ({ deadzone: s.deadzone || 0, invertY: !!s.invertY })),
    swapSticks: preset.sticks[0].mode === "right" && preset.sticks[1].mode === "left", triggerFeel: preset.triggerFeel || "linear" };
}
export function keyLabel(code) {
  return ({ MetaLeft: "Left Command / Win", MetaRight: "Right Command / Win", PageUp: "Page Up", PageDown: "Page Down", CapsLock: "Caps Lock", NumLock: "Num Lock / Clear", Backslash: "\\", ControlLeft: "Left Ctrl", ControlRight: "Right Ctrl", ShiftLeft: "Left Shift", ShiftRight: "Right Shift", AltLeft: "Left Alt", AltRight: "Right Alt", Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/", Backquote: "`" })[code] || code.replace(/^Numpad/, "Pad ").replace(/^(Key|Digit|Arrow)/, "");
}
const MOD_SHORT = { ControlLeft: "Ctrl", ControlRight: "Ctrl", AltLeft: "Alt", AltRight: "Alt", ShiftLeft: "Shift", ShiftRight: "Shift", MetaLeft: "Cmd / Win", MetaRight: "Cmd / Win" };
export const modifierLabel = code => MOD_SHORT[code] || keyLabel(code);
/** A gamepad button's name in the family games see ("A", "Cross", "L2", "D-pad up"). */
export function padLabel(button, type = "xbox") { return type === "playstation" && button < 4 ? SHAPE_NAMES[button] : PAD_WORDS[button]; }
export function targetLabel(target, type = "xbox") {
  return !target ? "Nothing" : target.type === "double-click" ? "Double click" : target.type === "mouse" ? ["Left click", "Right click", "Middle click"][target.button]
    : target.type === "wheel" ? (target.step === "up" ? "Scroll up" : "Scroll down") : target.type === "pad" ? padLabel(target.button, type)
    : [...(target.mods || []).map(modifierLabel), keyLabel(target.code)].join(" + ");
}
export const stickLabel = (stick, type = "xbox") => stick.mode === "left" ? "Left stick" : stick.mode === "right" ? "Right stick" : stick.mode === "mouse" ? "Moves the pointer" : stick.mode === "scroll" ? "Scrolls"
  : stick.mode === "keys" ? (crossCaption(stick.directions) || "Nothing") : "Nothing";
export function nativeReady(backend = {}) {
  return backend.gamepadAvailable === true && !(backend.os === "macOS" && backend.gamepadEntitled === false);
}
// Why gamepad buttons do nothing on a computer that cannot create a gamepad, in one sentence.
const NO_GAMEPAD = {
  macOS: "This copy of Controller+ cannot create a gamepad on this Mac. Buttons set to a gamepad button do nothing; keys and the mouse work.",
  Windows: "This PC needs the gamepad driver. Buttons set to a gamepad button do nothing until it is installed; keys and the mouse work.",
  Linux: "This computer has not let Controller+ create a gamepad. Buttons set to a gamepad button do nothing; keys and the mouse work.",
};
export const noGamepadText = (os) => NO_GAMEPAD[os] || NO_GAMEPAD.Linux;
/** This computer can create a gamepad (a helper that has not said which system it is counts as able). */
export const padReady = (backend = {}) => !backend.os || nativeReady(backend);
// What a phone starts as when nobody has chosen for it: the Gamepad starter where this computer
// can create a gamepad, Arrows and Space where it cannot, so the first press always does something.
export const startingPresetId = (backend = {}) => (padReady(backend) ? "gamepad" : "arrows");
export function layoutUsesMouse(preset) {
  return !!preset && (preset.sticks.some(s => ["mouse", "scroll"].includes(s.mode)) || profileTargets(preset).some(t => ["mouse", "double-click", "wheel"].includes(t.type)));
}
// What each phone control does on the computer's keyboard and mouse, as the short captions a
// gamepad view prints beside the controls (the phone's own A/B swap included: `map` is the seat's
// button map, where output button j comes from phone button map[j]). Controls that send a gamepad
// button print nothing: the button's own letter already says it.
const CAPTION_IDS = ["face.south", "face.east", "face.west", "face.north", "shoulder.left", "shoulder.right", "trigger.left", "trigger.right", "menu.select", "menu.start"];
const SHORT = { "Left Ctrl": "Ctrl", "Right Ctrl": "Ctrl", "Left Shift": "Shift", "Right Shift": "Shift", "Left Alt": "Alt", "Right Alt": "Alt", Escape: "Esc", Backspace: "Bksp", "Left click": "Click", "Right click": "R-click", "Middle click": "M-click", "Double click": "Dbl-click", "Scroll up": "Wheel up", "Scroll down": "Wheel dn", "Left Command / Win": "Cmd", "Right Command / Win": "Cmd" };
const short = (target) => { if (target.type === "key" && target.mods?.length) return [...target.mods.map(m => SHORT[keyLabel(m)] || modifierLabel(m)), SHORT[keyLabel(target.code)] || keyLabel(target.code)].join("+"); const name = targetLabel(target); return SHORT[name] || name; };
const sendsSystem = target => !!target && target.type !== "pad";
function crossCaption(directions) {
  const codes = directions.map((t) => (t?.type === "key" && !t.mods ? t.code : "")).join();
  if (codes === "ArrowUp,ArrowDown,ArrowLeft,ArrowRight") return "Arrows";
  if (codes === "KeyW,KeyS,KeyA,KeyD") return "WASD";
  const set = directions.filter(sendsSystem).map(short);
  return set.length ? set.join(" ") : null;
}
export function presetCaptions(preset, map = Array.from({ length: 16 }, (_, i) => i)) {
  if (!preset || !usesSystem(preset)) return null;
  const from = (k) => { const j = map.indexOf(k); return j < 0 ? null : j; };
  const out = {};
  CAPTION_IDS.forEach((id, k) => { const j = from(k), t = j === null ? null : preset.buttons[j]; if (sendsSystem(t)) out[id] = short(t); });
  // The D-pad: phone buttons 12-15 send the layout's directions (after the seat's map).
  const dpad = crossCaption([12, 13, 14, 15].map((k) => { const j = from(k); return j === null || j < 12 ? null : preset.dpad[j - 12]; }));
  if (dpad) out.dpad = dpad;
  for (const [i, side] of [[0, "left"], [1, "right"]]) {
    const stick = preset.sticks[i];
    const name = stick?.mode === "mouse" ? "Mouse" : stick?.mode === "scroll" ? "Scroll" : stick?.mode === "keys" ? crossCaption(stick.directions) : null;
    const index = from(10 + i), tap = index === null ? null : index < 12 ? preset.buttons[index] : preset.dpad[index - 12];
    const caption = [name, sendsSystem(tap) ? "Tap " + short(tap) : null, sendsSystem(stick?.doubleTap) ? "2× " + short(stick.doubleTap) : null].filter(Boolean).join(" · ");
    if (caption) out["stick." + side] = caption;
  }
  return Object.keys(out).length ? out : null;
}
// The letters a phone prints on its four face buttons. A phone prints its own lettering for the
// family games see; these are sent only when the table differs from that family's own arrangement
// (the owner moved a face button, or the phone swaps A and B itself), because then the letters
// must say what each button really sends.
const FACE_POSITIONS = ["face.south", "face.east", "face.west", "face.north"], FACE_LETTERS = ["A", "B", "X", "Y"];
const PAD_PRINT = ["A", "B", "X", "Y", "L", "R", "L2", "R2", "SELECT", "START", "L3", "R3", "UP", "DOWN", "LEFT", "RIGHT"];
export function presetFaceLabels(preset, map = Array.from({ length: 16 }, (_, i) => i)) {
  if (!preset) return null;
  const home = typeOf(preset) === "nintendo" ? [1, 0, 3, 2] : [0, 1, 2, 3];
  const sent = FACE_POSITIONS.map((_, i) => { const j = map.indexOf(i); return j < 0 ? null : j < 12 ? preset.buttons[j] : preset.dpad[j - 12]; });
  if (!sent.some(t => t?.type === "pad") || sent.every((t, i) => t?.type === "pad" && t.button === home[i])) return null;
  return Object.fromEntries(FACE_POSITIONS.map((face, i) => [face, sent[i]?.type === "pad" ? PAD_PRINT[sent[i].button] : sent[i] ? FACE_LETTERS[home[i]] : "OFF"]));
}
/** The lettering a phone that follows the game should use for this profile. */
export const presetLabelSet = (preset, shapes = false) => (typeOf(preset) === "nintendo" ? "classic" : typeOf(preset) === "playstation" && shapes ? "playstation" : "standard");
