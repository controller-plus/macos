import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { ALLOWED_KEYS } from "./web/preset-model.mjs";
import { steamLibrary } from "./steam.mjs";
import { MAX_REMEMBERED_PHONES } from "./limits.mjs";
import { everydayPages, APPS, osOf, COLORS } from "./web/deck-catalog.mjs";

const MODIFIERS = new Set(["ctrl", "alt", "shift", "cmd", "win", "ControlLeft", "ControlRight", "AltLeft", "AltRight", "ShiftLeft", "ShiftRight"]);
const HOTKEYS = new Set([...ALLOWED_KEYS, ...MODIFIERS, ...Array.from({ length: 12 }, (_, i) => `F${i + 13}`)]);
export const validDeckId = (v) => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/.test(v) && v !== "prototype" && !Object.hasOwn(Object.prototype, v);
const newId = () => crypto.randomBytes(12).toString("hex");
const copy = (v) => structuredClone(v);
function check(ok, message = "Invalid deck.") { if (!ok) throw new Error(message); }
function shape(v, required, optional = []) {
  check(v && typeof v === "object" && !Array.isArray(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v)) && required.every(k => Object.hasOwn(v, k)) && Object.keys(v).every(k => required.includes(k) || optional.includes(k)));
}
function printable(v, max, empty = false) {
  return typeof v === "string" && (empty || v.trim().length > 0) && Array.from(v).length <= max && !/[\p{C}\p{Zl}\p{Zp}]/u.test(v);
}
function list(v, max, min = 0) { check(Array.isArray(v) && v.length >= min && v.length <= max && Object.keys(v).length === v.length); }
function id(v) { if (v === undefined) return newId(); check(validDeckId(v), "Invalid deck, page or key ID."); return v; }
export function validateAction(a, nested = false) {
  check(a && typeof a.type === "string", "Invalid action.");
  switch (a.type) {
    case "hotkey":
      // An empty list is a key whose hotkey is not recorded yet: it saves and does nothing.
      shape(a, ["type", "keys"]); list(a.keys, 8, 0);
      if (a.keys.length) check(a.keys.every(k => HOTKEYS.has(k)) && new Set(a.keys).size === a.keys.length && a.keys.filter(k => !MODIFIERS.has(k)).length === 1, "Choose modifiers and one allowed key.");
      break;
    case "text":
      shape(a, ["type", "text"]);
      check(typeof a.text === "string" && a.text.length <= 1024 && !/[\x00-\x08\x0b-\x1f\x7f\p{Cs}]/u.test(a.text), "Use at most 1024 characters of text."); break;
    case "media": shape(a, ["type", "key"]); check(["play-pause", "next", "previous"].includes(a.key)); break;
    case "volume":
      shape(a, ["type", "op"], ["value"]); check(["up", "down", "mute", "set"].includes(a.op));
      check(a.op === "set" ? Number.isFinite(a.value) && a.value >= 0 && a.value <= 1 : !Object.hasOwn(a, "value"), "Volume must be between 0 and 1."); break;
    case "mic": shape(a, ["type", "op"]); check(["toggle", "mute", "unmute"].includes(a.op)); break;
    case "open": {
      shape(a, ["type", "target"]); shape(a.target, ["kind", "value"]);
      check(["app", "url", "file"].includes(a.target.kind), "Invalid open target.");
      if (a.target.value === "") break; // not chosen yet: saves and does nothing
      check(printable(a.target.value, 4096) && a.target.value.trim() === a.target.value, "Invalid open target.");
      if (a.target.kind === "url") {
        let url; try { url = new URL(a.target.value); } catch { throw new Error("Invalid URL."); }
        check(["http:", "https:", "steam:"].includes(url.protocol) && !!url.hostname && !url.username && !url.password, "URL scheme is not allowed.");
      } else if (a.target.kind === "file") check(path.posix.isAbsolute(a.target.value) || path.win32.isAbsolute(a.target.value), "Use an absolute file path.");
      else check(!/^[\-\/\\]/.test(a.target.value) && !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(a.target.value) || path.win32.isAbsolute(a.target.value) || path.posix.isAbsolute(a.target.value), "Invalid app target.");
      break;
    }
    case "steam":
      shape(a, ["type", "op"], ["appId"]); check(["launch", "library", "bigpicture"].includes(a.op));
      check(a.op === "launch" ? !Object.hasOwn(a, "appId") || typeof a.appId === "string" && /^[1-9][0-9]{0,9}$/.test(a.appId) : !Object.hasOwn(a, "appId"), "Invalid Steam app ID."); break;
    case "page": shape(a, ["type", "page"]); check(validDeckId(a.page)); break;
    case "multi":
      shape(a, ["type", "steps"]); check(!nested, "Multi-actions cannot be nested."); list(a.steps, 16);
      for (const step of a.steps) { shape(step, ["action", "delay"]); check(Number.isInteger(step.delay) && step.delay >= 0 && step.delay <= 10000); validateAction(step.action, true); }
      break;
    case "obs": {
      const fields = { scene: ["scene"], "mute-toggle": ["input"], "source-toggle": ["scene", "source"], chapter: ["name"] };
      const simple = ["stream-toggle", "stream-start", "stream-stop", "record-toggle", "record-pause", "replay-save", "virtualcam-toggle", "studio-transition"];
      check(simple.includes(a.op) || Object.hasOwn(fields, a.op));
      const names = fields[a.op] ?? []; shape(a, ["type", "op", ...names]);
      check(names.every(k => printable(a[k], 256))); break;
    }
    case "counter":
      shape(a, ["type", "id", "op"], ["step"]); check(validDeckId(a.id) && ["add", "sub", "reset"].includes(a.op));
      if (a.step !== undefined) check(a.op !== "reset" && Number.isInteger(a.step) && a.step >= 1 && a.step <= 1000000); break;
    case "timer":
      shape(a, ["type", "id", "op"], ["seconds"]); check(validDeckId(a.id) && ["start", "stop", "reset"].includes(a.op));
      if (a.seconds !== undefined) check(a.op !== "stop" && Number.isInteger(a.seconds) && a.seconds >= 1 && a.seconds <= 86400); break;
    case "streamerbot":
      shape(a, ["type", "action", "name"]); check(typeof a.action === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(a.action) && !["__proto__", "constructor", "prototype"].includes(a.action) && printable(a.name, 256)); break;
    case "light":
      shape(a, ["type", "device", "op"], ["value"]); check(validDeckId(a.device) && ["toggle", "on", "off", "brightness"].includes(a.op));
      check(a.op === "brightness" ? Number.isInteger(a.value) && a.value >= 0 && a.value <= 100 : !Object.hasOwn(a, "value")); break;
    case "sound":
      shape(a, ["type", "file", "mode"], ["volume"]); check(validDeckId(a.file) && ["play", "toggle", "loop"].includes(a.mode));
      if (a.volume !== undefined) check(Number.isFinite(a.volume) && a.volume >= 0 && a.volume <= 1); break;
    default: throw new Error("Unknown action type.");
  }
  return copy(a);
}
export function validateDeck(value) {
  shape(value, ["name", "pages"], ["id", "columns", "rows", "autoFollow", "base", "creator", "style"]);
  // Version 3: glass keys (dark glass, lit pictures). Dark, the default, is not written.
  if(value.style!==undefined)check(value.style==="glass");
  check(printable(value.name, 24), "Deck names use 1 to 24 printable characters.");
  if(value.creator!==undefined)check(typeof value.creator==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(value.creator));
  if(value.base!==undefined)check(STARTER_IDS.includes(value.base));
  if(value.autoFollow !== undefined)check(typeof value.autoFollow === "boolean");
  const columns = value.columns ?? 5, rows = value.rows ?? 3;
  check(Number.isInteger(columns) && columns >= 3 && columns <= 8 && Number.isInteger(rows) && rows >= 2 && rows <= 5, "Use 3–8 columns and 2–5 rows.");
  list(value.pages, 12, 1);
  const pages = value.pages.map(p => {
    shape(p, ["name", "keys"], ["id", "followApp", "proOwner"]); check(printable(p.name, 24)); list(p.keys, 32);
    if (p.followApp !== undefined) {
      shape(p.followApp, [], ["mac", "windows", "linux"]);
      // One app, or (version 3) a list: a Browser page follows Chrome and Safari alike.
      const app = v => printable(v, 256) && v.trim() === v;
      check(Object.keys(p.followApp).length > 0 && Object.values(p.followApp).every(v => app(v) || Array.isArray(v) && v.length >= 1 && v.length <= 16 && Object.keys(v).length === v.length && v.every(app) && new Set(v).size === v.length));
    }
    if(p.proOwner!==undefined)check(typeof p.proOwner==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(p.proOwner));
    const keys = p.keys.map(k => {
      shape(k, ["label", "action"], ["id", "icon", "color", "image", "toggle", "light", "hold", "double", "proOwners"]);
      check(printable(k.label, 14, true), "Key labels use at most 14 printable characters.");
      if(k.proOwners!==undefined){shape(k.proOwners,[],['action','hold','double']);check(Object.values(k.proOwners).every(id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(id)));}
      if (k.icon !== undefined) check(typeof k.icon === "string" && /^[a-z][a-z0-9_-]{0,31}$/.test(k.icon), "Invalid key icon.");
      if (k.color !== undefined) check(typeof k.color === "string" && /^#[a-f0-9]{6}$/i.test(k.color));
      if (k.image !== undefined) check(typeof k.image === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(k.image));
      if (k.toggle !== undefined) check(["mic", "mute"].includes(k.toggle));
      if (k.light !== undefined) check(validLight(k.light), "Invalid key light rule.");
      return { ...copy(k), id: id(k.id), action: validateAction(k.action), ...(k.hold === undefined ? {} : { hold: validateAction(k.hold) }), ...(k.double === undefined ? {} : { double: validateAction(k.double) }) };
    });
    check(new Set(keys.map(k => k.id)).size === keys.length, "Duplicate key ID.");
    return { ...copy(p), id: id(p.id), keys };
  });
  const ids = new Set(pages.map(p => p.id)); check(ids.size === pages.length, "Duplicate page ID.");
  for (const p of pages) for (const k of p.keys) for (const a of keyActions(k)) if (a.type === "page") check(ids.has(a.page), "Page action refers to a missing page.");
  return { id: id(value.id), name: value.name, columns, rows, pages, ...(value.creator?{creator:value.creator}:{}), ...(value.base?{base:value.base}:{}), ...(value.autoFollow === undefined ? {} : {autoFollow:value.autoFollow}), ...(value.style ? {style:value.style} : {}) };
}
/** The starter decks' ids: Everyday first (version 3), then the one-purpose decks of 1.12. */
export const STARTER_IDS = Object.freeze(["home", "media", "browser", "meetings", "desktop", "streaming", "steam"]);
/** Whether a page follows this app (a page names one app per computer, or a list of them). */
export function followsApp(page, platform, appId) {
  const want = page?.followApp?.[osOf(platform)];
  if (!want || !appId) return false;
  const same = platform === "win32" ? (a => a.toLowerCase() === String(appId).toLowerCase()) : (a => a === appId);
  return (Array.isArray(want) ? want : [want]).some(same);
}
/** Apps a starter can open or follow on a Mac, found by their usual place (no app is run). */
export async function installedStarterApps(platform = process.platform, { home = process.env.HOME || "", exists } = {}) {
  if (osOf(platform) !== "mac") return null;
  const found = new Set(), check = exists || (async file => { try { await fs.access(file); return true; } catch { return false; } });
  for (const app of Object.values(APPS)) {
    if (!app.mac || !app.path) continue;
    for (const root of ["/Applications", "/System/Applications", home && path.join(home, "Applications")].filter(Boolean)) if (await check(path.join(root, app.path))) { found.add(app.mac); break; }
  }
  return found;
}
export function validLight(v) {
  return ["mic", "mute", "obs-live", "obs-rec", "obs-replay"].includes(v) || typeof v === "string" && /^(obs-scene:|obs-mute:)/.test(v) && printable(v.slice(v.indexOf(":") + 1), 256);
}
export function keyActions(key) {
  return [key.action, key.hold, key.double].filter(Boolean).flatMap(a => a.type === "multi" ? a.steps.map(s => s.action) : [a]);
}
export function validateChoice(v) {
  shape(v, ["kind"], ["deckId"]); check(["gamepad", "deck", "trackpad", "keyboard"].includes(v.kind));
  check(v.kind === "deck" ? validDeckId(v.deckId) : !Object.hasOwn(v, "deckId")); return copy(v);
}
export const STARTER_APPS = {
 browser: {mac:['com.google.Chrome','com.apple.Safari','org.mozilla.firefox','com.microsoft.edgemac'],windows:['chrome.exe','msedge.exe','firefox.exe'],linux:['google-chrome','chromium','firefox']},
 desktop:{mac:['com.apple.finder'],windows:['explorer.exe'],linux:['org.gnome.Nautilus','dolphin']},
 media: {mac:['com.apple.Music','com.spotify.client'],windows:['Spotify.exe'],linux:['spotify']},
 meetings: {mac:['us.zoom.xos'],windows:['Zoom.exe'],linux:['zoom']},
};
export function starterDecks(platform = process.platform, games = [], installed = null) {
  const key = (id, label, action, extra = {}) => ({ id, label, action, ...extra });
  const volume = [key("down", "Volume down", { type: "volume", op: "down" }, { icon: "volume-down" }), key("up", "Volume up", { type: "volume", op: "up" }, { icon: "volume-up" }), key("mute", "Mute", { type: "volume", op: "mute" }, { icon: "speaker-off", toggle: "mute" }), key("mic", "Microphone", { type: "mic", op: "toggle" }, { icon: "mic", toggle: "mic" })];
  const deck = (id, name, keys) => ({ id, name, columns: 5, rows: 3, pages: [{ id: "main", name, keys }] });
  const mod = platform === "darwin" ? "cmd" : "ctrl";
  const browser = [["new", "New tab", [mod, "KeyT"], "plus"], ["close", "Close tab", [mod, "KeyW"], "cross"], ["reopen", "Reopen tab", [mod, "shift", "KeyT"], "tab"], ["back", "Back", platform === "darwin" ? [mod, "BracketLeft"] : ["alt", "ArrowLeft"], "left"], ["forward", "Forward", platform === "darwin" ? [mod, "BracketRight"] : ["alt", "ArrowRight"], "right"], ["refresh", "Refresh", [mod, "KeyR"], "refresh"]].map(([id, label, keys, icon]) => key(id, label, { type: "hotkey", keys }, { icon }));
  // Steam keys wear the blue of everything that opens, like the editor's "Add my Steam games".
  const steamBlue = { color: COLORS.steam };
  const steamKeys = [key("library", "Library", { type: "steam", op: "library" }, { icon: "home", ...steamBlue }), key("bigpicture", "Big Picture", { type: "steam", op: "bigpicture" }, { icon: "eye", ...steamBlue }), ...games.slice(0, 178).map(g => key("app-" + g.appId, Array.from(g.name.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "")).slice(0, 14).join(""), { type: "steam", op: "launch", appId: String(g.appId) }, { icon: "gamepad", ...steamBlue }))];
  const steam = deck("steam", "Steam", []);
  steam.pages = Array.from({ length: Math.ceil(steamKeys.length / 15) }, (_, i) => ({ id: "games-" + i, name: i ? "Games " + (i + 1) : "Steam", keys: steamKeys.slice(i * 15, i * 15 + 15) }));
  const media = deck("media", "Media", [key("play", "Play / pause", {type:"media",key:"play-pause"},{icon:"play"}),key("previous","Previous",{type:"media",key:"previous"},{icon:"skip-prev"}),key("next","Next",{type:"media",key:"next"},{icon:"skip-next"}),...volume]);
  const usefulBrowser = [browser[3],browser[4],browser[0],browser[1],browser[2],key("find","Find",{type:"hotkey",keys:[mod,"KeyF"]},{icon:"eye"})];
  usefulBrowser.forEach(k=>k.color=k.id==="close"?COLORS.close:COLORS.nav);
  const meetings=deck("meetings","Meetings",[
    key("mic","Mute mic",{type:"hotkey",keys:platform==='darwin'?['cmd','shift','KeyA']:['alt','KeyA']},{icon:"mic",color:COLORS.talk}),
    key("camera","Camera",{type:"hotkey",keys:platform==='darwin'?['cmd','shift','KeyV']:['alt','KeyV']},{icon:"camera",color:COLORS.camera})
  ]);
  const desktop=deck("desktop","Desktop", platform==='darwin'?[
    key("mission","Mission Ctrl",{type:"hotkey",keys:['ctrl','ArrowUp']},{icon:"eye"}),
    key("show","Show desktop",{type:"hotkey",keys:['F11']},{icon:"home"}),
    key("screen","Screenshot",{type:"hotkey",keys:['cmd','shift','Digit5']},{icon:"camera",color:COLORS.capture}),
    key("lock","Lock screen",{type:"hotkey",keys:['ctrl','cmd','KeyQ']},{icon:"lock",color:COLORS.close}),
    key("search","Spotlight",{type:"hotkey",keys:['cmd','Space']},{icon:"star",color:COLORS.find})
  ]:[]);
  // Everyday: Home's fifteen keys, then a page for each app it knows on this computer.
  const everyday={id:"home",name:"Everyday",columns:5,rows:4,pages:everydayPages(platform,installed)};
  const starters=[everyday,media,deck('browser','Browser',usefulBrowser),meetings,desktop,deck('streaming','Streaming',[...volume].reverse()),steam];
  for(const d of starters)if(['media','browser','meetings','desktop'].includes(d.id)){d.columns=6;d.rows=2;}
  return starters.map(validateDeck);
}
const empty = () => ({ version: 3, decks: null, choices: {} });
export function createDeckStore({ initial = empty(), platform, games = [], installed = null, write = async () => {}, clock = Date.now, warning = "" } = {}) {
  const starters = starterDecks(platform, games, installed);
  function validateState(s) {
    shape(s, ["version", "decks", "choices"], ["values"]); check([1, 2, 3].includes(s.version));
    const decks = s.decks === null ? null : (check(Array.isArray(s.decks)&&s.decks.length<=32+starters.length,"Keep at most 32 of your own decks."), s.decks.map(validateDeck));
    check(!decks || decks.filter(d=>!starters.some(b=>b.id===d.id)).length<=32, "Keep at most 32 of your own decks.");
    const ids = new Set((decks ?? starters).map(d => d.id)); check(ids.size === (decks ?? starters).length);
    check(s.choices && typeof s.choices === "object" && !Array.isArray(s.choices) && Object.keys(s.choices).length <= MAX_REMEMBERED_PHONES);
    const choices = {};
    for (const [pairing, choice] of Object.entries(s.choices)) {
      check(/^[A-Za-z0-9_-]{1,64}$/.test(pairing) && !["__proto__", "constructor", "prototype"].includes(pairing));
      choices[pairing] = validateChoice(choice); check(choice.kind !== "deck" || ids.has(choice.deckId));
    }
    const values = Object.hasOwn(s, "values") ? s.values : {};
    shape(values, [], [...ids]);
    for (const v of Object.values(values)) {
      shape(v, ["counters", "timers"]);
      for (const [kind, entries] of Object.entries(v)) {
        check(entries && typeof entries === "object" && !Array.isArray(entries) && Object.keys(entries).length <= 128 && Object.keys(entries).every(validDeckId));
        shape(entries, [], Object.keys(entries));
        for (const entry of Object.values(entries)) {
          if (kind === "counters") check(Number.isSafeInteger(entry));
          else { shape(entry, ["seconds", "remaining", "deadline"]); check(Number.isInteger(entry.seconds) && entry.seconds >= 1 && entry.seconds <= 86400 && Number.isInteger(entry.remaining) && entry.remaining >= 0 && entry.remaining <= 86400 && (entry.deadline === null || Number.isSafeInteger(entry.deadline) && entry.deadline >= 0)); }
        }
      }
    }
    return { version: 3, decks, choices, values: copy(values) };
  }
  // Validate the source before migration; adding starters cannot make old data corrupt.
  initial=validateState(copy(initial));
  if(initial.decks)for(const id of ['meetings','desktop'])if(!initial.decks.some(d=>d.id===id))initial.decks.push(copy(starters.find(d=>d.id===id)));
  // Everyday comes first in a library that was saved before it existed.
  if(initial.decks&&!initial.decks.some(d=>d.id==='home'))initial.decks.unshift(copy(starters[0]));
  let state = validateState(initial), pending = Promise.resolve();
  // Told once a write that added a deck has been saved (usage data counts it; see bridge.mjs).
  const watchers = new Set();
  const listDecks = () => copy(state.decks ?? starters);
  const get = id => listDecks().find(d => d.id === id) ?? null;
  function change(edit, isCurrent = () => true) {
    const task = pending.then(async () => {
      if (!isCurrent()) return;
      let made = null;
      const next = copy(state), result = edit(next, (e) => { made = e; }), checked = validateState(next);
      await write(checked);
      // A controller switch can lose authority while its disk write is pending.
      // Restore the previous saved state before the next serialized edit runs.
      if (!isCurrent()) { await write(state); return; }
      state = checked;
      if (made) for (const watcher of watchers) try { watcher(made); } catch {}
      return copy(result);
    });
    pending = task.catch(() => {}); return task;
  }
  return {
    list: listDecks, get, warning, snapshot:()=>copy(state), starters:()=>copy(starters),
    /** fn({mode, source, count}) after a deck was added and saved; returns a function that stops it. */
    onCreated(fn) { watchers.add(fn); return () => watchers.delete(fn); },
    // source: how a deck that is not in the library yet was made (copy, import, starter); "new" otherwise.
    save(value, { source = "new" } = {}) { const deck = validateDeck(value); return change((next, created) => { next.decks ??= copy(starters); const i = next.decks.findIndex(d => d.id === deck.id); if (i < 0) { next.decks.push(deck); created({ mode: "deck", source: ["copy", "import", "starter"].includes(source) ? source : "new", count: 1 }); } else next.decks[i] = deck; return deck; }); },
    remove(id) { return change(next => { next.decks ??= copy(starters); const before = next.decks.length; next.decks = next.decks.filter(d => d.id !== id); delete next.values[id]; for (const p of Object.keys(next.choices)) if (next.choices[p].deckId === id) next.choices[p] = { kind: "gamepad" }; return next.decks.length !== before; }); },
    values(id) {
      const v = copy(Object.hasOwn(state.values, id) ? state.values[id] : { counters: {}, timers: {} });
      for (const t of Object.values(v.timers)) { t.remaining = t.deadline === null ? t.remaining : Math.max(0, Math.ceil((t.deadline - clock()) / 1000)); t.running = t.deadline !== null && t.remaining > 0; }
      return v;
    },
    updateValue(deckId, action) {
      const a = validateAction(action); check(["counter", "timer"].includes(a.type));
      return change(next => {
        check((next.decks ?? starters).some(d => d.id === deckId), "Missing deck.");
        const v = next.values[deckId] ??= { counters: {}, timers: {} };
        if (a.type === "counter") { const n = v.counters[a.id] ?? 0; v.counters[a.id] = a.op === "reset" ? 0 : n + (a.op === "sub" ? -1 : 1) * (a.step ?? 1); }
        else {
          const t = v.timers[a.id] ??= { seconds: a.seconds ?? 60, remaining: a.seconds ?? 60, deadline: null };
          if (t.deadline !== null) t.remaining = Math.max(0, Math.ceil((t.deadline - clock()) / 1000));
          if (a.seconds !== undefined) { t.seconds = a.seconds; t.remaining = a.seconds; }
          if (a.op === "reset") { t.remaining = t.seconds; t.deadline = null; }
          else if (a.op === "stop") t.deadline = null;
          else if (t.deadline === null || t.remaining === 0 || a.seconds !== undefined) { if (!t.remaining) t.remaining = t.seconds; t.deadline = clock() + t.remaining * 1000; }
        }
        return v;
      });
    },
    assign(pairing, choice, isCurrent) { const checked = validateChoice(choice); return change(next => { if (!Object.hasOwn(next.choices, pairing) && Object.keys(next.choices).length >= MAX_REMEMBERED_PHONES) delete next.choices[Object.keys(next.choices)[0]]; check(pairing !== "__proto__"); next.choices[pairing] = checked; }, isCurrent); },
    choiceFor: pairing => copy(Object.hasOwn(state.choices, pairing) ? state.choices[pairing] : { kind: "gamepad" }),
    choices: () => copy(state.choices),
    forget: pairing => change(next => { delete next.choices[pairing]; }),
    flush: () => pending,
  };
}
export async function openDecks(directory, options = {}) {
  const games = options.games ?? await (options.steamLibrary ?? steamLibrary)();
  const installed = options.installed !== undefined ? options.installed : await installedStarterApps(options.platform ?? process.platform);
  options = { ...options, installed };
  if (!directory) return createDeckStore({ ...options, games });
  // decks-3.json is this build's file. It is made once from decks-2.json (1.12) or decks.json
  // (1.11), and those are never written again, so going back finds them exactly as they were.
  const file = path.join(directory, "decks-3.json"), older = [[path.join(directory, "decks-2.json"), 2], [path.join(directory, "decks.json"), 1]];
  const read = async (name, version) => {
    const stat = await fs.lstat(name); check(stat.isFile() && stat.size <= 16 * 1024 * 1024);
    const value = JSON.parse(await fs.readFile(name, "utf8")); check(value.version === version);
    return createDeckStore({...options,games,initial:value}).snapshot();
  };
  const write = async state => {
    const serialized = JSON.stringify(state) + "\n";
    check(Buffer.byteLength(serialized) <= 16 * 1024 * 1024, "Deck storage is full.");
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = file + "." + newId() + ".tmp";
    try { await fs.writeFile(temporary, serialized, { flag: "wx", mode: 0o600 }); await fs.rename(temporary, file); }
    finally { await fs.rm(temporary, { force: true }); }
  };
  let initial, warning = "", blocked = false;
  const unreadable = name => { warning += (warning ? " " : "") + "Could not read " + path.basename(name) + ". Your saved files have been kept."; blocked = true; };
  try { initial = await read(file, 3); }
  catch (error) {
    if (error.code !== "ENOENT") unreadable(file);
    for (const [name, version] of older) {
      try { initial = await read(name, version); break; }
      catch (oldError) { if (oldError.code !== "ENOENT") unreadable(name); }
    }
    initial ??= empty();
    // Neither a failed migration nor an unreadable newer file may move or replace
    // the only copy an older build understands. Recovery stays read-only.
    if (!blocked) await write(createDeckStore({...options,games,initial}).snapshot());
  }
  return createDeckStore({...options,games,initial,warning,write:blocked?async()=>{throw Error(warning + " Restore a readable deck file before saving changes.");}:write});
}
