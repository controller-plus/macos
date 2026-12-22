// The library of controller profiles (one table each: what every control sends), which phone
// uses which, and the engine that turns a phone's input into gamepad, key and mouse output.
import crypto from "node:crypto";
import { stickKeys, STICK_KEYS_START } from "./web/stick-keys.mjs";
import { quickerRepeat } from "./web/key-repeat.mjs";
import { BUILT_INS, MAX_PRESETS, TYPE_NAMES, validId, validName, validatePreset, fromPadConfig, padConfig, repeatOf, canRepeat } from "./web/preset-model.mjs";
import { MAX_REMEMBERED_PHONES } from "./limits.mjs";
import { PROFILE_FILE, readDocument, readLegacy, writeSection, unreadableWarning } from "./profile-file.mjs";

// Every write of a phone's choice makes room first: past the remembered-phone bound the oldest
// choice goes (its phone falls back to the starting profile; it stays paired).
function room(next, pairing) {
  if (!Object.hasOwn(next.assignments, pairing) && Object.keys(next.assignments).length >= MAX_REMEMBERED_PHONES) delete next.assignments[Object.keys(next.assignments)[0]];
}
// defaultId null: nobody chose what new phones start as (the Gamepad starter where this computer
// can create a gamepad, Arrows and Space where it cannot).
const empty = () => ({ version: 2, custom: [], defaultId: null, assignments: {}, layoutGrants: [] });
const builtin = (id) => BUILT_INS.find((p) => p.id === id);
const PAIRING = /^[A-Za-z0-9_-]{1,64}$/;
function validateLibrary(value) {
  // Two built-in variants of 1.12.0 (PlayStation, Nintendo) can join a full old library.
  if (!value || ![1, 2].includes(value.version) || !Array.isArray(value.custom) || value.custom.length > MAX_PRESETS + 2) throw new Error("Invalid profile library.");
  const custom = value.custom.map(validatePreset), ids = new Set(BUILT_INS.map((p) => p.id));
  for (const p of custom) {
    if (ids.has(p.id)) throw new Error("Profile IDs must be unique.");
    ids.add(p.id);
  }
  // 1.12.0 always wrote "gamepad" here; that was its starting point, not an owner's choice.
  const defaultId = value.version === 1 && value.defaultId === "gamepad" ? null : value.defaultId ?? null;
  if ((defaultId !== null && !ids.has(defaultId)) || !value.assignments || typeof value.assignments !== "object" || Array.isArray(value.assignments) || Object.keys(value.assignments).length > MAX_REMEMBERED_PHONES) throw new Error("Invalid saved profile choices.");
  const assignments = {};
  for (const [pairing, id] of Object.entries(value.assignments)) {
    if (!PAIRING.test(pairing) || pairing === "__proto__" || !ids.has(id)) throw new Error("Invalid phone profile.");
    assignments[pairing] = id;
  }
  const layoutGrants = value.layoutGrants || [];
  if (!Array.isArray(layoutGrants) || layoutGrants.length > MAX_REMEMBERED_PHONES || layoutGrants.some(id => !PAIRING.test(id))) throw new Error("Invalid layout approvals.");
  return { version: 2, custom, defaultId, assignments, layoutGrants };
}

// The two stores of 1.12.0 read into the one library, without loss: every key layout and every
// gamepad profile becomes a profile with the same id and name; each phone keeps what it used.
export function migrateLegacy(oldPresets, oldProfiles) {
  const state = oldPresets ? validateLibrary(oldPresets) : empty();
  const ids = new Set([...BUILT_INS, ...state.custom].map(p => p.id)), padIds = new Map([["pad-xbox", null]]);
  // A key layout that was "the native gamepad" in 1.12.0 (the starter, or a copy of it).
  const wasPad = new Set(["gamepad", ...(oldPresets?.custom || []).filter(p => p?.kind === "gamepad").map(p => p.id)]);
  const variant = (type) => {
    const id = "pad-" + type;
    if (!padIds.has(id)) { state.custom.push(fromPadConfig(padConfig(type), { id, name: TYPE_NAMES[type], base: "gamepad" })); ids.add(id); padIds.set(id, id); }
    return id;
  };
  if (oldProfiles) {
    if (oldProfiles.version !== 1 || !Array.isArray(oldProfiles.custom) || !oldProfiles.assignments || typeof oldProfiles.assignments !== "object") throw new Error("Invalid profile library.");
    for (const raw of oldProfiles.custom) {
      if (raw?.mode !== "gamepad") continue;
      let id = raw.id;
      for (let n = 2; ids.has(id); n++) id = (raw.id + "-" + n).slice(-40);
      state.custom.push(fromPadConfig(raw.config, { id, name: raw.name, base: "gamepad" }));
      ids.add(id); padIds.set(raw.id, id);
    }
  }
  const padChoice = (pairing) => {
    const id = oldProfiles?.assignments?.[pairing]?.gamepad;
    return ["pad-playstation", "pad-nintendo"].includes(id) ? variant(id.slice(4)) : padIds.get(id) ?? null;
  };
  const choice = (pairing, id) => (wasPad.has(id) ? padChoice(pairing) ?? (id === "gamepad" ? null : id) : id);
  const assignments = {};
  for (const [pairing, id] of Object.entries(state.assignments)) { const next = choice(pairing, id); if (next) assignments[pairing] = next; }
  const oldDefault = oldPresets?.defaultId || "gamepad";
  for (const pairing of Object.keys(oldProfiles?.assignments || {}))
    if (PAIRING.test(pairing) && pairing !== "__proto__" && !Object.hasOwn(state.assignments, pairing) && wasPad.has(oldDefault)) { const next = padChoice(pairing); if (next) assignments[pairing] = next; }
  state.assignments = assignments;
  const chosen = oldProfiles?.defaults;
  if (chosen?.mode === "keys" && ids.has(chosen.id)) state.defaultId = chosen.id;
  else if (chosen?.mode === "gamepad") state.defaultId = ["pad-playstation", "pad-nintendo"].includes(chosen.id) ? variant(chosen.id.slice(4)) : padIds.get(chosen.id) ?? null;
  return validateLibrary(state);
}

export function createPresetStore({ initial = empty(), write = async () => {}, warning = "" } = {}) {
  let state = validateLibrary(initial), pending = Promise.resolve();
  // Told once a write that added profiles has been saved (usage data counts them; see bridge.mjs).
  const watchers = new Set();
  const get = (id) => structuredClone(builtin(id) || state.custom.find((p) => p.id === id) || null);
  const snapshot = () => ({ version: 1, presets: structuredClone([...BUILT_INS, ...state.custom]), defaultId: state.defaultId ?? "gamepad", defaultChosen: state.defaultId !== null, warning });
  function change(edit) {
    const operation = pending.then(async () => {
      let made = null;
      const next = structuredClone(state), result = edit(next, (source, count = 1) => { made = { mode: "gamepad", source, count }; });
      const checked = validateLibrary(next);
      if (checked.custom.length > MAX_PRESETS && checked.custom.length > state.custom.length) throw new Error("Keep at most " + MAX_PRESETS + " of your own profiles.");
      await write(checked);
      state = checked;
      warning = "";
      if (made) for (const watcher of watchers) try { watcher(made); } catch {}
      return result;
    });
    pending = operation.catch(() => {});
    return operation;
  }
  const copy = (source, name) => validatePreset({ ...structuredClone(source), id: "p-" + crypto.randomBytes(12).toString("hex"), name });
  const full = (next, adding = 1) => { if (next.custom.length + adding > MAX_PRESETS) throw new Error("Keep at most " + MAX_PRESETS + " of your own profiles."); };
  return {
    get, snapshot,
    get warning() { return warning; },
    /** fn({mode, source, count}) after profiles were added and saved; returns a function that stops it. */
    onCreated(fn) { watchers.add(fn); return () => watchers.delete(fn); },
    // The original mode IDs remain valid, including old profile.mode values.
    resolve(profile = {}) { return get(profile.presetId || profile.mode) || get("gamepad"); },
    /** The profile chosen for this phone, or what new phones start as, or `fallback`. */
    forPhone(pairing, fallback = "gamepad") { return get(state.assignments[pairing]) || get(state.defaultId) || get(fallback); },
    /** Only what somebody chose for this phone (null: it follows the starting profile). */
    assigned: pairing => get(state.assignments[pairing]),
    /** What the owner chose for new phones (null: nobody chose). */
    default: () => get(state.defaultId),
    setDefault(id) { return change(next => { if (id !== null && (!validId(id) || !get(id))) throw new Error("Choose an existing profile."); next.defaultId = id; }); },
    layoutApproved: pairing => state.layoutGrants.includes(pairing),
    grantLayout(pairing, enabled = true) { return change(next => { next.layoutGrants = next.layoutGrants.filter(id => id !== pairing); if (enabled) next.layoutGrants.push(pairing); next.layoutGrants = next.layoutGrants.slice(-MAX_REMEMBERED_PHONES); }); },
    // implicit: a phone saved its own edit, so a copy it makes is a starting point, not a duplicate.
    async action(body, { implicit = false } = {}) {
      return change((next, created) => {
        let id = body.id;
        if (body.action === "preset-import") {
          const data = body.data;
          if (!data || data.version !== 1 || !Array.isArray(data.presets) || data.presets.length < 1 || data.presets.length > MAX_PRESETS) throw new Error("Import a Controller+ profile file.");
          const imported = data.presets.map(validatePreset);
          full(next, imported.length);
          const copies = imported.map((p) => copy(p, p.name));
          next.custom.push(...copies);
          created("import", copies.length);
          return { id: copies[0].id, count: copies.length };
        }
        if (!validId(id) || !get(id)) throw new Error("Choose an existing profile.");
        if (body.action === "preset-edit") {
          const edited = validatePreset(body.preset);
          let p = edited;
          if (body.copy || builtin(id)) {
            full(next);
            p = copy(edited, body.name || edited.name);
            next.custom.push(p);
            created(implicit || !body.copy ? "starter" : "copy");
          } else {
            const index = next.custom.findIndex(p => p.id === id);
            if (edited.id !== id || edited.base !== next.custom[index].base) throw new Error("The profile's starter cannot change.");
            next.custom[index] = p;
          }
          if (body.pairing) { room(next, body.pairing); next.assignments[body.pairing] = p.id; }
          return { id: p.id };
        }
        const index = next.custom.findIndex((p) => p.id === id);
        if (body.action === "preset-default") next.defaultId = id;
        else if (body.action === "preset-duplicate") {
          full(next);
          const source = get(id), name = body.name ?? (Array.from(source.name).slice(0, 35).join("") + " copy");
          if (!validName(name)) throw new Error("Use 1 to 40 printable characters for the name.");
          const p = copy(source, name);
          next.custom.push(p);
          created("copy");
          id = p.id;
        } else {
          if (index < 0) throw new Error("Save a starter as a new profile to change it.");
          if (body.action === "preset-save") {
            const p = validatePreset(body.preset);
            if (p.id !== id || p.base !== next.custom[index].base) throw new Error("A profile's ID and starter cannot change.");
            next.custom[index] = p;
          } else if (body.action === "preset-reset") {
            next.custom[index] = { ...structuredClone(builtin(next.custom[index].base)), id, name: next.custom[index].name };
          } else if (body.action === "preset-delete") {
            // Phones that used it go back to the starter it was made from.
            const base = next.custom[index].base;
            next.custom.splice(index, 1);
            if (next.defaultId === id) next.defaultId = null;
            for (const pairing of Object.keys(next.assignments)) if (next.assignments[pairing] === id) next.assignments[pairing] = base;
          } else throw new Error("Unknown profile action.");
        }
        return { id };
      });
    },
    assign(pairing, id) {
      return change((next) => {
        if (!validId(id) || !get(id)) throw new Error("Choose an existing profile.");
        room(next, pairing);
        next.assignments[pairing] = id;
      });
    },
    forget(pairing) { return change((next) => { delete next.assignments[pairing]; next.layoutGrants = next.layoutGrants.filter(id => id !== pairing); }); },
    flush: () => pending,
  };
}

export async function openPresets(directory) {
  if (!directory) return createPresetStore();
  let initial = null, warning = "", blocked = false, migrated = false;
  const current = await readDocument(directory);
  if (current.unreadable) { warning = unreadableWarning(PROFILE_FILE); blocked = true; }
  else if (current.doc?.controller) {
    try { initial = validateLibrary({ version: 2, ...current.doc.controller }); }
    catch { warning = unreadableWarning(PROFILE_FILE); blocked = true; }
  }
  if (!initial) {
    // First start of this version (or a new file that cannot be read): the profiles 1.12.0 saved.
    const [oldPresets, oldProfiles] = await Promise.all([readLegacy(directory, "presets.json", 131072), readLegacy(directory, "profiles.json")]);
    const old = { "presets.json": oldPresets.value || null, "profiles.json": oldProfiles.value || null };
    const refuse = (name) => { warning += (warning ? " " : "") + unreadableWarning(name); blocked = true; old[name] = null; };
    for (const [name, file] of [["presets.json", oldPresets], ["profiles.json", oldProfiles]]) {
      if (file.unreadable) { refuse(name); continue; }
      // Say which file could not be understood; keep whatever the other one holds.
      try { if (old[name]) migrateLegacy(name === "presets.json" ? old[name] : null, name === "profiles.json" ? old[name] : null); }
      catch { refuse(name); }
    }
    try { initial = migrateLegacy(old["presets.json"], old["profiles.json"]); migrated = !!(old["presets.json"] || old["profiles.json"]); }
    catch { initial = empty(); if (!blocked) refuse("profiles.json"); }
  }
  const save = ({ version, ...section }) => writeSection(directory, "controller", section);
  // Neither a failed migration nor an unreadable new file may move or replace the only copy an
  // older build understands. Recovery stays read-only.
  if (migrated && !blocked) await save(initial);
  return createPresetStore({ initial, warning, write: blocked ? async () => { throw new Error(warning + " Restore a readable file before saving profiles."); } : save });
}

// Input values are already validated by the protocol. Sets keep shared D-pad/stick keys held
// until every control using that key is released. Mouse motion is time based, not packet based.
// `pad` is what the computer's gamepad shows: every control that sends a gamepad button or stick.
// `extras`: the held buttons of a built controller that have no gamepad button (part-keys).
// `repeats`: for each held key that can repeat, how (the control's choice for While held) and how
// far its stick is pushed (`level`, 1 for a button).
export function presetOutput(preset, axes, buttons, mouseAllowed, elapsedMs = 16, extras = [], held = null) {
  const keys = new Set(), repeats = new Map(), mouse = new Set(), movement = [0, 0], scroll = [0, 0];
  const pad = { axes: [0, 0, 0, 0], buttons: Array(16).fill(0) };
  function add(target, value, id, level = 1) {
    if (target?.type === "pad") pad.buttons[target.button] = Math.max(pad.buttons[target.button], value);
    else if (value <= 0.5) return;
    // Modifiers enter the held set before their key, so they go down first.
    else if (target?.type === "key") {
      for (const code of target.mods || []) keys.add(code); keys.add(target.code);
      if (canRepeat(target)) repeats.set(target.code, quickerRepeat(repeats.get(target.code), { mode: repeatOf(preset, id, target), level }));
    }
    else if (target?.type === "mouse" && mouseAllowed) mouse.add(target.button);
  }
  for (let i = 0; i < 12; i++) add(preset.buttons[i], buttons[i] || 0, "b" + i);
  for (let i = 0; i < 4; i++) add(preset.dpad[i], buttons[i + 12] || 0, "d" + i);
  for (const id of extras) if (Object.hasOwn(preset.extras || {}, id)) add(preset.extras[id], 1, "x:" + id);
  preset.sticks.forEach((stick, i) => {
    const x = axes[i * 2], y = axes[i * 2 + 1];
    if (stick.mode === "left" || stick.mode === "right") {
      const zone = stick.deadzone || 0, shaped = v => { const a = Math.abs(v); return a <= zone ? 0 : Math.sign(v) * (a - zone) / (1 - zone); };
      const at = stick.mode === "right" ? 2 : 0, sx = shaped(x), sy = shaped(y) * (stick.invertY ? -1 : 1);
      // Two phone sticks on one gamepad stick: the one pushed further wins.
      if (Math.hypot(sx, sy) > Math.hypot(pad.axes[at], pad.axes[at + 1])) { pad.axes[at] = sx; pad.axes[at + 1] = sy; }
    } else if (stick.mode === "keys") {
      const level = Math.max(0, Math.min(1, (Math.hypot(x, y) - STICK_KEYS_START) / (1 - STICK_KEYS_START)));
      stickKeys(x, y, held?.[i]).forEach((down, d) => { if (down) add(stick.directions[d], 1, "s" + i, level); });
    } else if (["mouse", "scroll"].includes(stick.mode) && mouseAllowed) {
      const magnitude = Math.hypot(x, y);
      if (magnitude <= 0.15) return;
      const speed = (stick.mode === "scroll" ? 400 : 900) * (stick.speed ?? 1) * Math.pow((Math.min(1, magnitude) - 0.15) / 0.85, 2);
      const distance = speed * Math.max(0, Math.min(50, elapsedMs)) / 1000;
      const delta = stick.mode === "scroll" ? scroll : movement;
      delta[0] += x / magnitude * distance;
      delta[1] += (stick.mode === "scroll" ? -y : y) / magnitude * distance;
    }
  });
  for (const i of [6, 7]) pad.buttons[i] = Math.pow(pad.buttons[i], preset.triggerFeel === "soft" ? .65 : preset.triggerFeel === "firm" ? 1.6 : 1);
  return { keys, repeats, mouse, movement, scroll, pad };
}

// Computer-side recognition: unchanged phones already send L3/R3. No delay unless
// this stick has a double-tap assignment. Call on input and on the bridge's ticker.
export function createStickTaps() {
  const state = [{ down: false, first: null }, { down: false, first: null }];
  return { update(preset, buttons, now) {
    const result = [...buttons], pulses = [], doubleTaps = [];
    state.forEach((s, i) => {
      const index = i + 10, down = buttons[index] > 0.5, double = preset.sticks[i].doubleTap;
      if (!double) { s.first = null; s.down = down; return; }
      result[index] = 0;
      if (s.first !== null && now - s.first > 300) {
        if (preset.buttons[index]) pulses.push(preset.buttons[index]);
        s.first = null;
      }
      if (down && !s.down) {
        if (s.first !== null) { pulses.push(double); doubleTaps.push(i); s.first = null; }
        else s.first = now;
      }
      s.down = down;
    });
    return { buttons: result, pulses, doubleTaps };
  } };
}
