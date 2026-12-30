import { tr } from './locale.mjs';
// The Deck editor: a phone's deck, edited on a live picture of the phone. The picture is the
// SDK's own surface renderer, so it is exactly what the phone shows; clicking a key on it
// selects that key, "+" adds one, and the paddles turn pages. Changes save as you go.
import { createSurfaceView } from "/sdk/web/surface.mjs";
import { padTheme } from "/sdk/web/gamepad-paint.mjs";
import { paintKey } from "/sdk/web/surface-paint.mjs";
import { deckSurface, DECK_ICONS, DECK_COLORS, keyColor } from "/web/deck-surface.mjs";
import { ALLOWED_KEYS } from "/web/preset-model.mjs";
import { helpButton } from "./help.mjs";
import { confirmDelete } from "./confirm.mjs";

const $ = (id) => document.getElementById(id);
const uid = () => Math.random().toString(36).slice(2, 10);
const el = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children); return n; };
const option = (value, text) => el("option", { value, textContent: text });
const mac = navigator.userAgent.includes("Mac"), windows = navigator.userAgent.includes("Windows");

// What a key can do, grouped as the editor's menu shows it.
const ACTION_GROUPS = [
  ["On this computer", [["hotkey", "Hotkey"], ["text", "Type text"], ["media", "Media"], ["volume", "Volume"], ["mic", "Microphone"]]],
  ["Open", [["open-app", "Open an app"], ["open-url", "Open a website"], ["open-file", "Open a file or folder"], ["steam", "Steam"]]],
  ["Streaming", [["obs", "OBS Studio"], ["streamerbot", "Streamer.bot"], ["sound", "Play a sound"], ["counter", "Counter"], ["timer", "Timer"], ["light", "Key Light"]]],
  ["Deck", [["page", "Go to page"], ["multi", "Several actions"]]],
];
const OBS_OPS = [
  ["scene", "Switch to a scene"], ["stream-toggle", "Start or stop the stream"], ["stream-start", "Start the stream"], ["stream-stop", "Stop the stream"],
  ["record-toggle", "Start or stop recording"], ["record-pause", "Pause or resume recording"], ["replay-save", "Save the replay"],
  ["mute-toggle", "Mute or unmute an input"], ["source-toggle", "Show or hide a source"], ["virtualcam-toggle", "Virtual camera on or off"],
  ["chapter", "Add a chapter marker"], ["studio-transition", "Studio mode: transition"],
];
const LIGHT_RULES = [
  ["", "No light"], ["mic", "While the microphone is muted"], ["mute", "While the sound is muted"], ["obs-live", "While you are live (OBS)"],
  ["obs-rec", "While OBS is recording"], ["obs-replay", "While the replay buffer is on"], ["obs-scene", "While OBS shows a scene..."], ["obs-mute", "While an OBS input is muted..."],
];
const GESTURES = [["action", "Tap"], ["hold", "Hold"], ["double", "Double tap"]];
const KEY_NAMES = { cmd: mac ? "⌘" : "Cmd", ctrl: mac ? "⌃" : "Ctrl", alt: mac ? "⌥" : "Alt", shift: mac ? "⇧" : "Shift", win: "Win" };
const comboText = (keys = []) => keys.length ? keys.map((k) => KEY_NAMES[k] || k.replace(/^Key|^Digit/, "")).join(mac ? "" : " + ") : tr("Not set");

// `image(url)` fetches an owner-only image (with the owner's token) and returns an object URL.
// `upload(url, file)` posts a raw file (a key's sound); `download(url)` returns a Blob (exports).
export function createDeckEditor({ api, changed = () => {}, image = null, upload = null, download = null, askDelete = confirmDelete }) {
  let decks = [], choices = {}, deckId = null, pageIndex = 0, keyId = null, preview = null, saveTimer = 0, recording = null, library = null;
  // Which of the key's actions the inspector shows: the tap, the hold or the double tap.
  let gesture = "action";
  // What OBS, Streamer.bot and the lights last reported (null until asked).
  let obs = null, bot = null, lights = null;
  const deck = () => decks.find((d) => d.id === deckId) || decks[0];
  const page = () => deck()?.pages[pageIndex];
  const key = () => page()?.keys.find((k) => k.id === keyId) || null;

  async function load() {
    if (!await flush()) return { decks, choices };
    const result = await api("GET", "/api/decks");
    decks = result.decks || [];
    choices = result.choices || {};
    if (!decks.some((d) => d.id === deckId)) deckId = decks[0]?.id || null;
    changed(decks, choices);
    return { decks, choices };
  }
  async function open(id) {
    if (!await flush()) return;
    await load();
    if (id) deckId = id;
    pageIndex = 0; keyId = null;
    $("deck-dialog").showModal();
    if (!preview) {
      preview = createSurfaceView({
        element: $("deck-phone"), skin: "classic",
        insets: () => ({ left: 0, right: 0, bottom: 0 }),
        onEvent: (name, payload) => {
          if (name === "deck-key") { if (keyId !== payload.key) gesture = "action"; keyId = payload.key; renderInspector(); renderPreview(); }
          else if (name === "deck-add") addKey();
          else if (name === "deck-page") { pageIndex = Math.max(0, Math.min(deck().pages.length - 1, pageIndex + (payload.delta || 0))); keyId = null; render(); }
        },
      });
    }
    render();
  }

  // ---------------------------------------------------------------------------------------
  // Saving: a short pause after the last change, so typing a label does not save every letter.
  let saveTarget = null, pendingSave = Promise.resolve(true), revision = 0;
  function save(target = deck()) {
    clearTimeout(saveTimer);
    // The deck being edited now: a switch before the timer fires must not save another one.
    saveTarget = target;
    revision++;
    $("deck-saved").textContent = tr("Saving...");
    saveTimer = setTimeout(flush, 450);
  }
  // Saves pending edits at once (before switching decks, building, importing or closing).
  async function flush() {
    clearTimeout(saveTimer);
    const local = saveTarget;
    saveTarget = null;
    if (!local) return pendingSave;
    const data = saveable(local), version = revision;
    pendingSave = pendingSave.then(async () => { try {
      // Keep editing the local deck: replacing it with the server's copy would leave the open
      // inspector holding a stale key, and the next edit would be lost. Only a new deck's id
      // comes back.
      const stored = await api("POST", "/api/decks", data);
      if (stored?.id && local.id !== stored.id) { if (deckId === local.id) deckId = stored.id; local.id = stored.id; }
      if (version === revision) $("deck-saved").textContent = tr("Saved on this computer");
      $("deck-error").textContent = "";
      changed(decks, choices);
      return true;
    } catch (error) {
      if (!saveTarget && version === revision) saveTarget = local;
      $("deck-saved").textContent = tr("Not saved");
      $("deck-error").textContent = error.message;
      return false;
    } });
    return pendingSave;
  }
  function edit(fn) { fn(); renderPreview(); save(); }
  // A choice still to make (a Streamer.bot action, a light, a sound) saves as nothing for now:
  // the computer's copy stays valid while the owner finishes the key here.
  function unfinished(a) {
    if (!a) return false;
    if (a.type === "streamerbot") return !a.action;
    if (a.type === "light") return !a.device;
    if (a.type === "sound") return !a.file;
    return false;
  }
  function saveable(d) {
    const copy = structuredClone(d);
    for (const p of copy.pages) for (const k of p.keys) {
      if (unfinished(k.action)) k.action = { type: "hotkey", keys: [] };
      for (const slot of ["hold", "double"]) if (unfinished(k[slot])) delete k[slot];
      for (const slot of ["action", "hold", "double"]) if (k[slot]?.type === "multi") k[slot].steps = k[slot].steps.filter((st) => !unfinished(st.action));
    }
    return copy;
  }

  // ---------------------------------------------------------------------------------------
  function render() { renderDecks(); renderPages(); renderPreview(); renderInspector(); }
  function renderDecks() {
    $("deck-select").replaceChildren(...decks.map((d) => option(d.id, d.name)));
    $("deck-select").value = deckId;
    const d = deck();
    $("deck-name").value = d?.name || "";
    $("deck-columns").value = String(d?.columns || 5);
    $("deck-rows").value = String(d?.rows || 3);
  }
  function renderPages() {
    const d = deck();
    $("deck-pages").replaceChildren(...(d?.pages || []).map((p, i) => {
      const b = el("button", { type: "button", className: "deck-tab" + (i === pageIndex ? " on" : ""), textContent: p.name || tr("Page ") + (i + 1) });
      b.setAttribute("role", "tab"); b.setAttribute("aria-selected", String(i === pageIndex));
      b.addEventListener("click", () => { pageIndex = i; keyId = null; render(); $("deck-pages").children[i]?.focus({ preventScroll: true }); });
      return b;
    }), (() => { const b = el("button", { type: "button", className: "deck-tab add", textContent: tr("+ Page"), disabled: (d?.pages.length || 0) >= 12 }); b.addEventListener("click", addPage); return b; })());
    const p = page();
    $("page-name").value = p?.name || "";
    $("page-follow-mac").value = p?.followApp?.mac || "";
    $("page-follow-windows").value = p?.followApp?.windows || "";
    $("page-follow-linux").value = p?.followApp?.linux || "";
    $("page-delete").disabled = (d?.pages.length || 0) <= 1;
    $("page-follow-clear").disabled = !p?.followApp;
    $("page-follow-hint").textContent = p?.followApp ? tr("This page switches on when its app is in front.") : tr("Click, then switch to the app within 3 seconds.");
    renderKeyPicker();
  }
  function renderKeyPicker() {
    const p = page(), list = p?.keys || [];
    $("deck-key-select").replaceChildren(option("", list.length ? tr("Choose a key") : tr("No keys yet")), ...list.map((k, i) => option(k.id, (i + 1) + ". " + (k.label || tr("Unnamed key")))));
    $("deck-key-select").value = keyId || "";
    $("deck-add-key").disabled = list.length >= Math.min(32, (deck()?.columns || 5) * (deck()?.rows || 3));
  }
  function renderPreview() {
    if (!preview || !deck()) return;
    const view = deckSurface(deck(), pageIndex, { editing: true });
    // The key being edited wears the lit collar in the picture.
    const keysOf = (n) => n.shape === "screen" ? n : (n.children || []).map(keysOf).find(Boolean), grid = keysOf(view.surface.root);
    for (const k of grid.keys) k.selected = k.id === keyId;
    preview.show(view);
  }

  // ---------------------------------------------------------------------------------------
  // The key inspector.
  function renderInspector() {
    recording?.stop();
    renderKeyPicker();
    const k = key(), box = $("deck-inspector");
    const focused = box.contains?.(document.activeElement) ? document.activeElement?.dataset.focusKey : null;
    box.replaceChildren();
    if (!k) {
      box.append(el("p", { className: "deck-placeholder", textContent: tr("Click a key on the phone to edit it, or + to add one.") }));
      return;
    }
    const labelInput = el("input", { value: k.label || "", maxLength: 14, autocomplete: "off" });
    labelInput.addEventListener("input", () => edit(() => (k.label = labelInput.value)));
    box.append(el("label", { className: "field" }, tr("Label"), labelInput));
    // What the key does: a tap, and if the owner wants, a hold and a double tap.
    const tabs = el("div", { className: "segmented gesture-tabs", role: "tablist" });
    for (const [slot, name] of GESTURES) {
      const b = el("button", { type: "button", className: (slot === gesture ? "on" : "") + (slot !== "action" && k[slot] ? " has" : "") }, el("b", { textContent: name }), el("small", { textContent: summary(k[slot]) }));
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(slot === gesture));
      b.dataset.focusKey = "gesture:" + slot;
      b.addEventListener("click", () => { gesture = slot; renderInspector(); });
      tabs.append(b);
    }
    box.append(el("div", { className: "field" }, tr("When you"), tabs), actionEditor(k, gesture, k));
    // Icons: drawn exactly as the phone draws them.
    const icons = el("div", { className: "icon-grid", role: "radiogroup", ariaLabel: tr("Icon") });
    for (const icon of [null, ...DECK_ICONS]) {
      const b = el("button", { type: "button", className: "icon-choice" + ((k.icon || null) === icon ? " on" : ""), title: icon || tr("No icon") });
      b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String((k.icon || null) === icon));
      b.setAttribute("aria-label", icon ? icon.replaceAll("-", " ") : tr("No icon"));
      b.dataset.focusKey = "icon:" + icon;
      b.append(iconCanvas(icon, keyColor(k)));
      b.addEventListener("click", () => edit(() => { if (icon) k.icon = icon; else delete k.icon; renderInspector(); }));
      icons.append(b);
    }
    box.append(el("div", { className: "field" }, tr("Icon"), icons));
    const colors = el("div", { className: "color-row" });
    for (const color of [null, ...DECK_COLORS]) {
      const b = el("button", { type: "button", className: "swatch" + ((k.color || null) === color ? " on" : ""), title: color || tr("Automatic: the action's colour") });
      b.style.background = color || keyColor({ action: k.action });
      if (!color) { b.textContent = "A"; b.style.color = "#fff"; }
      b.setAttribute("aria-label", color || tr("Use the action's colour"));
      b.setAttribute("aria-pressed", String((k.color || null) === color));
      b.dataset.focusKey = "color:" + color;
      b.addEventListener("click", () => edit(() => { if (color) k.color = color; else delete k.color; renderInspector(); }));
      colors.append(b);
    }
    box.append(el("div", { className: "field" }, tr("Colour"), colors));
    box.append(lightField(k));
    const remove = el("button", { type: "button", className: "btn light", textContent: tr("Remove key") });
    remove.addEventListener("click", () => edit(() => { page().keys = page().keys.filter((x) => x.id !== k.id); keyId = null; renderInspector(); }));
    const left = el("button", { type: "button", className: "btn light", textContent: tr("← Move") }), right = el("button", { type: "button", className: "btn light", textContent: tr("Move →") });
    left.disabled = page().keys[0]?.id === keyId; right.disabled = page().keys.at(-1)?.id === keyId;
    left.addEventListener("click", () => move(-1)); right.addEventListener("click", () => move(1));
    box.append(el("div", { className: "row-buttons" }, left, right, remove));
    if (focused) [...box.querySelectorAll("[data-focus-key]")].find(n => n.dataset.focusKey === focused)?.focus({ preventScroll: true });
  }
  function move(delta) {
    const list = page().keys, i = list.findIndex((x) => x.id === keyId), j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return;
    edit(() => { [list[i], list[j]] = [list[j], list[i]]; });
  }
  // What an action does, in a few words (the gesture tabs show it).
  function summary(a) {
    if (!a) return tr("Nothing");
    const counter = { add: "+" + (a.step ?? 1), sub: "−" + (a.step ?? 1), reset: "Reset" }, timer = { start: "Start", stop: tr("Pause"), reset: "Reset" };
    switch (a.type) {
      case "hotkey": return a.keys?.length ? comboText(a.keys) : tr("Hotkey");
      case "text": return tr("Type text");
      case "media": return { "play-pause": tr("Play / pause"), next: tr("Next track"), previous: tr("Previous") }[a.key] || tr("Media");
      case "volume": return { up: tr("Volume up"), down: tr("Volume down"), mute: tr("Mute"), set: tr("Volume ") + Math.round((a.value ?? 0) * 100) + "%" }[a.op];
      case "mic": return { toggle: tr("Mic on / off"), mute: tr("Mic off"), unmute: tr("Mic on") }[a.op];
      case "open": return { app: tr("Open an app"), url: "Open a website", file: tr("Open a file") }[a.target?.kind] || tr("Open");
      case "steam": return a.op === "launch" ? tr("Launch a game") : a.op === "bigpicture" ? "Big Picture" : tr("Steam library");
      case "page": return tr("Go to a page");
      case "obs": return a.op === "scene" ? tr("Scene: ") + a.scene : (OBS_OPS.find(([v]) => v === a.op)?.[1] || "OBS");
      case "streamerbot": return a.name || "Streamer.bot";
      case "sound": return a.mode === "loop" ? tr("Loop a sound") : tr("Play a sound");
      case "counter": return a.id + " " + counter[a.op];
      case "timer": return a.id + ": " + timer[a.op];
      case "light": return tr("Light: ") + a.op;
      case "multi": return a.steps.length + (a.steps.length === 1 ? " step" : " steps");
      default: return "";
    }
  }
  // The key light: what lights the key on the phone (OBS rules name a scene or an input).
  function lightField(k) {
    const rule = k.light || k.toggle || "", kind = rule.startsWith("obs-scene:") ? "obs-scene" : rule.startsWith("obs-mute:") ? "obs-mute" : rule;
    const pick = el("select", {}, ...LIGHT_RULES.map(([v, t]) => option(v, t)));
    pick.value = kind;
    pick.dataset.focusKey = "key-light";
    pick.addEventListener("change", () => edit(() => {
      delete k.toggle;
      if (!pick.value) delete k.light;
      else if (pick.value === "obs-scene") k.light = "obs-scene:" + (obs?.scenes?.[0] || tr("Scene"));
      else if (pick.value === "obs-mute") k.light = "obs-mute:" + (obs?.inputs?.[0] || "Mic/Aux");
      else k.light = pick.value;
      renderInspector();
    }));
    const box = el("div", { className: "field" }, el("span", {}, tr("Key lights up"), helpButton(tr("Choose when this button glows on the phone, such as while the microphone is muted."))), pick);
    pick.setAttribute("aria-label", tr("When the key lights up"));
    if (kind === "obs-scene" || kind === "obs-mute") {
      const prefix = kind + ":";
      box.append(named(rule.slice(prefix.length), kind === "obs-scene" ? obs?.scenes : obs?.inputs, (v) => { if (v.trim()) k.light = prefix + v; }, kind === "obs-scene" ? tr("Scene in OBS") : tr("Input in OBS")));
      obsStatus();
    }
    return box;
  }
  // A name typed or picked from what OBS reports (scenes, inputs, sources).
  function named(value, names = [], set, label = tr("Name in OBS")) {
    const id = "names-" + uid(), input = el("input", { value: value || "", maxLength: 256, autocomplete: "off", placeholder: tr("Name in OBS") });
    input.setAttribute("aria-label", label);
    input.dataset.focusKey = "named:" + label;
    input.setAttribute("list", id);
    input.addEventListener("input", () => edit(() => set(input.value)));
    return el("span", { className: "named" }, input, el("datalist", { id }, ...(names || []).map((n) => option(n, n))));
  }
  // The menu of what an action slot does, then that action's settings. `holder[slot]` is the
  // action: a key's tap, hold or double tap, or one step of several actions.
  function actionEditor(holder, slot, k, nested = false) {
    const a = holder[slot], wrap = el("div", { className: "action-editor" });
    const type = el("select");
    if (slot === "hold" || slot === "double") type.append(option("", tr("Nothing")));
    for (const [group, items] of ACTION_GROUPS) {
      const og = el("optgroup", { label: group });
      for (const [v, t] of items) if (!(nested && v === "multi")) og.append(option(v, t));
      type.append(og);
    }
    // The three ways to open something are one action ("open") with a kind.
    type.value = !a ? "" : a.type === "open" ? "open-" + (a.target?.kind || "app") : a.type;
    type.addEventListener("change", () => edit(() => { if (type.value) holder[slot] = defaultAction(type.value); else delete holder[slot]; renderInspector(); }));
    type.dataset.actionType = "true";
    type.dataset.focusKey = "action:" + slot;
    wrap.append(el("label", { className: "field" }, nested ? tr("Do") : tr("Action"), type));
    if (a) wrap.append(actionFields(a, k));
    else wrap.append(el("p", { className: "hint", textContent: slot === "hold" ? tr("Choose what holding the key does, for example stop the stream.") : tr("Choose what a double tap does, for example reset a counter.") }));
    return wrap;
  }
  function defaultAction(type) {
    if (type.startsWith("open-")) return { type: "open", target: { kind: type.slice(5), value: "" } };
    if (type === "obs") return obsAction(obs?.connected ? "scene" : "stream-toggle");
    return {
      hotkey: { type, keys: [] }, text: { type, text: "" }, media: { type, key: "play-pause" }, volume: { type, op: "up" }, mic: { type, op: "toggle" },
      steam: { type, op: "library" }, page: { type, page: deck().pages[0]?.id },
      streamerbot: { type, action: "", name: "" }, sound: { type, file: "", mode: "play" }, light: { type, device: "", op: "toggle" },
      counter: { type, id: "count", op: "add" }, timer: { type, id: "timer", op: "start", seconds: 300 }, multi: { type, steps: [] },
    }[type];
  }
  // An OBS action has exactly the fields its operation names, filled with what OBS reports.
  function obsAction(op, from = {}) {
    const a = { type: "obs", op };
    if (op === "scene" || op === "source-toggle") a.scene = from.scene || obs?.scenes?.[0] || tr("Scene");
    if (op === "mute-toggle") a.input = from.input || obs?.inputs?.find((n) => /mic/i.test(n)) || obs?.inputs?.[0] || "Mic/Aux";
    if (op === "source-toggle") a.source = from.source || obs?.sources?.find((x) => x.scene === a.scene)?.source || tr("Camera");
    if (op === "chapter") a.name = from.name || "Chapter";
    return a;
  }
  const replace = (target, next) => { for (const key of Object.keys(target)) delete target[key]; Object.assign(target, next); };
  const isNew = (k) => !k.label || k.label === "New";
  // A counter or timer name becomes its ID: letters, digits, - and _.
  const slug = (v) => v.normalize("NFKD").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^[-_]+/, "").slice(0, 24);
  function actionFields(a, k) {
    const box = el("div", { className: "action-fields" });
    const select = (pairs, value, set) => { const s = el("select", {}, ...pairs.map(([v, t]) => option(v, t))); s.value = value; s.dataset.focusKey = "select:" + pairs.map(([v]) => v).join("|"); s.addEventListener("change", () => edit(() => set(s.value))); return s; };
    if (a.type === "hotkey") {
      const shown = el("span", { className: "combo lcd", textContent: comboText(a.keys) });
      const record = el("button", { type: "button", className: "btn", textContent: tr("Record") });
      record.addEventListener("click", () => startRecording(a, shown, record));
      record.setAttribute("aria-label", tr("Record a keyboard shortcut"));
      box.append(el("div", { className: "field inline" }, tr("Keys"), shown, record), el("p", { className: "hint", textContent: tr("Press Record, then a shortcut on this {0}, for example {1}. Escape cancels.", mac ? "Mac" : "computer", mac ? "⌘W" : "Ctrl + W") }));
    } else if (a.type === "text") {
      const t = el("input", { value: a.text || "", maxLength: 120 });
      t.addEventListener("input", () => edit(() => (a.text = t.value)));
      box.append(el("label", { className: "field" }, tr("Text"), t));
    } else if (a.type === "media") {
      box.append(el("label", { className: "field" }, tr("Key"), select([["play-pause", "Play / pause"], ["next", "Next"], ["previous", "Previous"]], a.key, (v) => (a.key = v))));
    } else if (a.type === "volume") {
      box.append(el("label", { className: "field" }, tr("Sound"), select([["up", "Volume up"], ["down", "Volume down"], ["mute", "Mute or unmute"], ["set", "Set a level"]], a.op, (v) => { a.op = v; if (v === "set") a.value ??= 0.5; else delete a.value; renderInspector(); })));
      if (a.op === "set") {
        const r = el("input", { type: "range", min: 0, max: 100, value: Math.round((a.value ?? 0.5) * 100) });
        r.addEventListener("input", () => edit(() => (a.value = Number(r.value) / 100)));
        box.append(el("label", { className: "field" }, tr("Level"), r));
      }
    } else if (a.type === "mic") {
      box.append(el("label", { className: "field" }, tr("Microphone"), select([["toggle", "Mute or unmute"], ["mute", "Mute"], ["unmute", "Unmute"]], a.op, (v) => (a.op = v))));
    } else if (a.type === "open") {
      a.target ||= { kind: "app", value: "" };
      if (a.target.kind === "app") box.append(appPicker(k, a));
      else {
        const v = el("input", { value: a.target.value || "", maxLength: 300, placeholder: a.target.kind === "url" ? "https://twitch.tv/yourchannel" : mac ? "/Users/you/Movies" : windows ? "C:\\Users\\you\\Videos" : "/home/you/Videos" });
        v.addEventListener("input", () => edit(() => (a.target.value = v.value.trim())));
        box.append(el("label", { className: "field" }, a.target.kind === "url" ? tr("Website address") : tr("File or folder"), v));
      }
    } else if (a.type === "steam") {
      box.append(el("label", { className: "field" }, "Steam", select([["library", "Open the library"], ["bigpicture", "Big Picture"], ["launch", "Launch a game"]], a.op, (v) => { a.op = v; if (v !== "launch") delete a.appId; renderInspector(); })));
      if (a.op === "launch") {
        const games = el("select", {}, option("", library ? tr("Choose a game") : tr("Loading your library…")));
        (library ? Promise.resolve(library) : steamLibrary()).then((list) => {
          games.replaceChildren(option("", list.length ? tr("Choose a game") : tr("No Steam games found")), ...list.map((g) => option(g.appId, g.name)));
          games.value = a.appId || "";
        });
        games.addEventListener("change", () => edit(() => { if (games.value) a.appId = games.value; else delete a.appId; const g = library?.find((x) => x.appId === games.value); if (g && (!k.label || k.label === "New")) k.label = g.name.slice(0, 14); renderInspector(); }));
        box.append(el("label", { className: "field" }, tr("Game"), games));
      }
    } else if (a.type === "page") {
      box.append(el("label", { className: "field" }, tr("Page"), select(deck().pages.map((p, i) => [p.id, p.name || tr("Page ") + (i + 1)]), a.page, (v) => (a.page = v))));
    } else if (a.type === "obs") obsFields(a, k, box, select);
    else if (a.type === "streamerbot") botFields(a, k, box);
    else if (a.type === "sound") soundFields(a, k, box, select);
    else if (a.type === "light") lightActionFields(a, box, select);
    else if (a.type === "counter" || a.type === "timer") tallyFields(a, k, box, select);
    else if (a.type === "multi") multiFields(a, k, box);
    return box;
  }

  // ---------------------------------------------------------------------------------------
  // Streaming actions.
  function obsFields(a, k, box, select) {
    box.append(el("label", { className: "field" }, tr("In OBS"), select(OBS_OPS, a.op, (v) => { replace(a, obsAction(v, a)); renderInspector(); })));
    const label = (v) => { if (isNew(k) && v) k.label = v.slice(0, 14); };
    if (a.op === "scene" || a.op === "source-toggle") box.append(el("label", { className: "field" }, tr("Scene"), named(a.scene, obs?.scenes, (v) => { a.scene = v; if (a.op === "scene") label(v); }, tr("Scene in OBS"))));
    if (a.op === "source-toggle") box.append(el("label", { className: "field" }, tr("Source"), named(a.source, obs?.sources?.filter((x) => x.scene === a.scene).map((x) => x.source), (v) => { a.source = v; label(v); }, tr("Source in OBS"))));
    if (a.op === "mute-toggle") box.append(el("label", { className: "field" }, tr("Input"), named(a.input, obs?.inputs, (v) => { a.input = v; label(v); }, tr("Input in OBS"))));
    if (a.op === "chapter") box.append(el("label", { className: "field" }, tr("Chapter name"), named(a.name, [], (v) => (a.name = v), tr("Chapter name"))));
    const status = el("p", { className: "hint" });
    box.append(status);
    const show = (s) => { status.textContent = s?.connected ? tr("OBS is connected.") : tr("Connect OBS in Streaming tools on the left."); status.classList.toggle("warn", !s?.connected); };
    const wasConnected = obs?.connected;
    show(obs);
    obsStatus(true).then((s) => { show(s); if (s.connected && !wasConnected && ["scene", "mute-toggle", "source-toggle"].includes(a.op)) renderInspector(); });
  }
  function botFields(a, k, box) {
    const s = el("select", {}, option("", tr("Loading Streamer.bot actions...")));
    const status = el("p", { className: "hint" });
    box.append(el("label", { className: "field" }, tr("Action"), s), status);
    const fill = (st) => {
      const actions = st?.actions || [], groups = new Map();
      for (const x of actions) { const g = x.group || tr("Actions"); if (!groups.has(g)) groups.set(g, el("optgroup", { label: g })); groups.get(g).append(option(x.id, x.name)); }
      s.replaceChildren(option("", actions.length ? tr("Choose an action") : tr("No actions to choose yet")), ...groups.values());
      if (a.action && !actions.some((x) => x.id === a.action)) s.append(option(a.action, a.name || a.action));
      s.value = a.action || "";
      status.textContent = st?.connected ? "" : tr("Connect Streamer.bot in Streaming tools on the left.");
      status.classList.toggle("warn", !st?.connected);
    };
    if (bot) fill(bot);
    botStatus(true).then(fill);
    s.addEventListener("change", () => edit(() => {
      const x = bot?.actions?.find((y) => y.id === s.value);
      if (!x) return;
      a.action = x.id; a.name = x.name.slice(0, 256);
      if (isNew(k)) k.label = x.name.slice(0, 14);
    }));
  }
  function soundFields(a, k, box, select) {
    const file = el("input", { type: "file", accept: "audio/*,.wav,.mp3,.ogg,.opus,.flac,.m4a,.aac,.aif,.aiff", hidden: true });
    const state = el("span", { className: "hint", textContent: a.file ? tr("A sound is chosen.") : tr("No sound yet.") });
    const pick = el("button", { type: "button", className: "btn", textContent: a.file ? tr("Choose another") : tr("Choose a sound file") });
    pick.disabled = !upload;
    pick.addEventListener("click", () => file.click());
    file.addEventListener("change", async () => {
      const f = file.files[0];
      if (!f) return;
      state.textContent = tr("Adding ") + f.name + "...";
      try {
        const r = await upload("/api/sounds", f);
        edit(() => { a.file = r.id; if (isNew(k)) k.label = f.name.replace(/\.[^.]+$/, "").slice(0, 14); });
        renderInspector();
      } catch (error) { state.textContent = error.message; }
    });
    box.append(el("div", { className: "field" }, tr("Sound"), el("div", { className: "row-buttons" }, pick, state)), file);
    box.append(el("label", { className: "field" }, tr("Plays"), select([["play", "Once"], ["toggle", "Once, or stops if playing"], ["loop", "On repeat, until pressed again"]], a.mode, (v) => (a.mode = v))));
    const volume = el("input", { type: "range", min: 0, max: 100, value: Math.round((a.volume ?? 1) * 100) });
    volume.addEventListener("input", () => edit(() => { const v = Number(volume.value) / 100; if (v === 1) delete a.volume; else a.volume = v; }));
    box.append(el("label", { className: "field" }, tr("Volume"), volume));
  }
  function lightActionFields(a, box, select) {
    const s = el("select", {}, option("", tr("Looking for lights...")));
    box.append(el("label", { className: "field" }, tr("Light"), s));
    lightList().then((list) => {
      s.replaceChildren(option("", list.length ? tr("Choose a light") : tr("No lights found: add one under Streaming")), ...list.map((d) => option(d.id, (d.name || d.host) + (d.connected ? "" : tr(" (not answering)")))));
      if (a.device && !list.some((d) => d.id === a.device)) s.append(option(a.device, a.device));
      s.value = a.device || "";
    });
    s.addEventListener("change", () => edit(() => (a.device = s.value)));
    box.append(el("label", { className: "field" }, tr("Do"), select([["toggle", "Turn on or off"], ["on", "Turn on"], ["off", "Turn off"], ["brightness", "Set the brightness"]], a.op, (v) => { a.op = v; if (v === "brightness") a.value ??= 60; else delete a.value; renderInspector(); })));
    if (a.op === "brightness") {
      const r = el("input", { type: "range", min: 0, max: 100, value: a.value ?? 60 });
      r.addEventListener("input", () => edit(() => (a.value = Number(r.value))));
      box.append(el("label", { className: "field" }, tr("Brightness"), r));
    }
  }
  // Counters (deaths, wins) and countdown timers: the key shows the value on the phone.
  function tallyFields(a, k, box, select) {
    const counter = a.type === "counter";
    const name = el("input", { value: a.id, maxLength: 24, autocomplete: "off" });
    name.addEventListener("input", () => { const v = slug(name.value); if (v) edit(() => { a.id = v; if (isNew(k)) k.label = name.value.slice(0, 14); }); });
    box.append(el("label", { className: "field" }, counter ? tr("Counter name") : tr("Timer name"), name));
    const ops = counter ? [["add", "Add"], ["sub", tr("Subtract")], ["reset", tr("Reset to 0")]] : [["start", tr("Start, or resume")], ["stop", tr("Pause")], ["reset", "Reset"]];
    box.append(el("label", { className: "field" }, tr("Do"), select(ops, a.op, (v) => {
      a.op = v;
      if (counter && v === "reset") delete a.step;
      if (!counter && v === "stop") delete a.seconds;
      if (!counter && v !== "stop") a.seconds ??= 300;
      renderInspector();
    })));
    if (counter && a.op !== "reset") {
      const step = el("input", { type: "number", min: 1, max: 1000000, value: a.step ?? 1 });
      step.addEventListener("input", () => edit(() => { const v = Math.max(1, Math.min(1000000, Math.round(Number(step.value)) || 1)); if (v === 1) delete a.step; else a.step = v; }));
      box.append(el("label", { className: "field" }, tr("By"), step));
    }
    if (!counter && a.op !== "stop") {
      const minutes = el("input", { type: "number", min: 0, max: 1440, value: Math.floor((a.seconds ?? 300) / 60) });
      const seconds = el("input", { type: "number", min: 0, max: 59, value: (a.seconds ?? 300) % 60 });
      minutes.setAttribute("aria-label", tr("Timer minutes")); seconds.setAttribute("aria-label", tr("Timer seconds"));
      const set = () => edit(() => (a.seconds = Math.max(1, Math.min(86400, Math.round((Number(minutes.value) || 0) * 60 + (Number(seconds.value) || 0))))));
      minutes.addEventListener("input", set); seconds.addEventListener("input", set);
      box.append(el("div", { className: "field" }, tr("Length"), el("div", { className: "time-row" }, minutes, el("span", { textContent: "min" }), seconds, el("span", { textContent: "s" }))));
    }
    box.append(el("p", { className: "hint", textContent: counter ? tr("The key shows the count. Tip: make Hold subtract and Double tap reset.") : tr("The key counts down. Tip: make Hold pause and Double tap reset.") }));
  }
  // Several actions in a row, each after an optional wait.
  function multiFields(a, k, box) {
    const list = el("div", { className: "multi-steps" });
    a.steps.forEach((step, i) => {
      const wait = el("input", { type: "number", min: 0, max: 10, step: 0.1, value: step.delay / 1000 });
      wait.addEventListener("input", () => edit(() => (step.delay = Math.max(0, Math.min(10000, Math.round(Number(wait.value) * 1000) || 0)))));
      const remove = el("button", { type: "button", className: "btn light small", textContent: tr("Remove") });
      remove.addEventListener("click", () => edit(() => { a.steps.splice(i, 1); renderInspector(); }));
      list.append(el("div", { className: "multi-step" },
        el("div", { className: "step-head" }, el("b", { textContent: tr("Step ") + (i + 1) }), el("label", { className: "wait" }, tr("Wait"), wait, "s"), remove),
        actionEditor(step, "action", k, true)));
    });
    const add = el("button", { type: "button", className: "btn", textContent: tr("+ Add a step") });
    add.disabled = a.steps.length >= 16;
    add.addEventListener("click", () => edit(() => { a.steps.push({ action: defaultAction("hotkey"), delay: 0 }); renderInspector(); }));
    box.append(list, add, el("p", { className: "hint", textContent: tr("One press runs every step in order, for example: switch to the BRB scene, mute the mic, start a 5-minute timer.") }));
  }

  // ---------------------------------------------------------------------------------------
  // OBS, Streamer.bot and Key Lights: what they report, and the owner's connection settings.
  async function obsStatus(force) {
    if (!obs || force) obs = await api("GET", "/api/obs").catch(() => ({ connected: false, scenes: [], inputs: [], sources: [] }));
    return obs;
  }
  async function botStatus(force) {
    if (!bot || force) bot = await api("GET", "/api/streamerbot").catch(() => ({ connected: false, actions: [] }));
    return bot;
  }
  async function lightList(force) {
    if (!lights || force) { try { const r = await api("GET", "/api/lights"); lights = Array.isArray(r) ? r : []; } catch { lights = []; } }
    return lights;
  }
  function connection(title, name, status, port, help) {
    const saved = status?.saved || {};
    const host = el("input", { value: saved.host || "127.0.0.1", autocomplete: "off", ariaLabel: title + " host" });
    const portIn = el("input", { type: "number", value: saved.port || port, min: 1, max: 65535, ariaLabel: title + " port" });
    const pass = el("input", { type: "password", autocomplete: "off", placeholder: saved.hasPassword ? tr("Saved (type to change)") : tr("Password, if set"), ariaLabel: title + " password" });
    const go = el("button", { type: "button", className: "btn small", textContent: status?.connected ? tr("Reconnect") : tr("Connect") });
    const note = el("small", { className: "conn-state" + (status?.connected ? " on" : ""), textContent: status?.connected ? tr("Connected") + (status.version ? " · " + status.version : "") : status ? tr("Not connected") : tr("Not checked") });
    const connect = async (body) => {
      go.disabled = true; note.textContent = tr("Connecting...");
      try {
        await api("POST", "/api/" + name, body);
        for (let i = 0; i < 12; i++) {
          await new Promise((r) => setTimeout(r, 500));
          const s = name === "obs" ? await obsStatus(true) : await botStatus(true);
          if (s.connected) break;
        }
      } catch (error) { $("deck-error").textContent = error.message; }
      renderConnections(); renderInspector();
    };
    // An empty box keeps the saved password; Forget clears it.
    const address = () => ({ host: host.value.trim(), port: Number(portIn.value) });
    go.addEventListener("click", () => connect({ ...address(), ...(pass.value ? { password: pass.value } : {}) }));
    const forget = el("button", { type: "button", className: "btn small light", textContent: tr("Forget password") });
    forget.addEventListener("click", () => connect({ ...address(), password: "" }));
    return el("div", { className: "conn" },
      el("div", { className: "conn-head" }, el("span", { className: "conn-dot" + (status?.connected ? " on" : "") }), el("b", { textContent: title }), note),
      el("p", { className: "hint", textContent: help }),
      el("div", { className: "conn-fields" }, host, portIn, pass, go),
      ...(saved.hasPassword ? [el("div", { className: "row-buttons" }, forget)] : []));
  }
  async function renderConnections() {
    const box = $("deck-connections");
    if (!box) return;
    const o = await obsStatus(true);
    const bots = bot ? connection("Streamer.bot", "streamerbot", bot, 8080, "In Streamer.bot: Servers/Clients > WebSocket Server > Start. Then connect here.") : (() => {
      const b = el("button", { type: "button", className: "btn small light", textContent: tr("Check Streamer.bot") });
      b.addEventListener("click", async () => { await botStatus(true); renderConnections(); });
      return el("div", { className: "conn" }, el("div", { className: "conn-head" }, el("span", { className: "conn-dot" }), el("b", { textContent: "Streamer.bot" }), b));
    })();
    const list = lights || [];
    const lightRows = list.map((d) => el("div", { className: "light-row" }, el("span", { className: "conn-dot" + (d.connected ? " on" : "") }), el("span", { textContent: (d.name || tr("Light")) + " · " + d.host })));
    const ip = el("input", { placeholder: "e.g. 192.168.1.40", autocomplete: "off", ariaLabel: tr("Light's network address") });
    const add = el("button", { type: "button", className: "btn small", textContent: tr("Add light") });
    add.addEventListener("click", async () => {
      try { await api("POST", "/api/lights", { host: ip.value.trim() }); await lightList(true); renderConnections(); }
      catch (error) { $("deck-error").textContent = error.message; }
    });
    const find = el("button", { type: "button", className: "btn small light", textContent: lights ? tr("Look again") : tr("Find lights") });
    find.addEventListener("click", async () => { find.disabled = true; find.textContent = tr("Looking..."); await lightList(true); renderConnections(); });
    box.replaceChildren(
      connection("OBS Studio", "obs", o, 4455, "In OBS: Tools > WebSocket Server Settings > Enable. Copy the port and password here."),
      bots,
      el("div", { className: "conn" }, el("div", { className: "conn-head" }, el("span", { className: "conn-dot" + (list.some((d) => d.connected) ? " on" : "") }), el("b", { textContent: tr("Key Lights") }), find),
        ...lightRows, el("label", { className: "field" }, tr("Light's network address"), el("div", { className: "conn-fields" }, ip, add))));
  }

  // ---------------------------------------------------------------------------------------
  // Whole decks: built from OBS, Discord keys, export and import.
  function note(text) { $("deck-note").textContent = text; $("deck-note").hidden = !text; }
  async function buildStreaming() {
    $("deck-error").textContent = "";
    if (!await flush()) return;
    const s = await obsStatus(true);
    if (!s.connected) {
      $("deck-streaming").open = true; renderConnections();
      note(tr("Connect OBS first (below), then build the deck: it reads your scenes and audio."));
      return;
    }
    try {
      const d = await api("POST", "/api/decks/streaming", {});
      await load(); deckId = d.id; pageIndex = 0; keyId = null; render();
      note(tr("Your streaming deck is ready: Go Live, Scenes, Audio and Counters. Hold the stream key to stop."));
    } catch (error) { $("deck-error").textContent = error.message; }
  }
  async function discord(op) {
    try {
      if (page().keys.length >= Math.min(32, (deck().columns || 5) * (deck().rows || 3))) { $("deck-error").textContent = tr("This page is full. Add a page for more keys."); return; }
      if (!await flush()) return;
      const r = await api("POST", "/api/decks/discord", { op });
      const p = page(), k = { id: uid(), label: op === "mute" ? tr("Discord mute") : tr("Deafen"), icon: op === "mute" ? "mic-off" : "speaker-off", color: "#5865f2", action: r.action };
      edit(() => p.keys.push(k));
      keyId = k.id; gesture = "action"; render();
      note(r.instructions);
    } catch (error) { $("deck-error").textContent = error.message; }
  }
  async function exportDeck() {
    try {
      if (!await flush()) return;
      const blob = await download("/api/decks/" + encodeURIComponent(deckId) + "/export");
      const a = el("a", { href: URL.createObjectURL(blob), download: "controller-plus-" + deckId + ".json" });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (error) { $("deck-error").textContent = error.message; }
  }
  async function importDeck(file) {
    try {
      if (file.size > 1048576) throw new Error(tr("Choose a deck file smaller than 1 MB."));
      if (!await flush()) return;
      const d = await api("POST", "/api/decks/import", JSON.parse(await file.text()));
      await load(); deckId = d.id; pageIndex = 0; keyId = null; render();
      note("Imported \u201c" + d.name + tr("\u201d. Sounds, pictures and apps stay on the computer that exported it: choose them again here."));
    } catch (error) { $("deck-error").textContent = error.message.includes("JSON") ? tr("That file is not a Controller+ deck.") : error.message; }
  }
  // Apps by name and icon (the computer lists what is installed): no paths, no bundle IDs.
  let apps = null;
  const icons = new Map(); // app id -> Promise of an object URL
  async function installed() {
    if (!apps) { try { apps = await api("GET", "/api/apps"); } catch { apps = []; } }
    return apps;
  }
  function appTile(app, chosen) {
    const tile = el("button", { type: "button", className: "app-tile" + (chosen ? " chosen" : ""), title: app.name });
    const art = el("span", { className: "app-letter", textContent: app.name.slice(0, 1).toUpperCase() });
    if (app.icon && image) {
      icons.has(app.id) || icons.set(app.id, image(app.icon).catch(() => null));
      icons.get(app.id).then((src) => { if (src) art.replaceWith(el("img", { src, alt: "" })); });
    }
    tile.append(art, el("span", { className: "app-name", textContent: app.name }));
    return tile;
  }
  function appPicker(k, a) {
    const box = el("div", { className: "app-picker" });
    const current = el("div", { className: "app-current" }, el("span", { className: "hint", textContent: tr("Loading your apps…") }));
    const search = el("input", { type: "search", placeholder: tr("Search apps"), className: "app-search", ariaLabel: tr("Search apps") });
    const grid = el("div", { className: "app-grid" });
    box.append(el("div", { className: "field" }, tr("App"), current), search, grid);
    installed().then((list) => {
      const chosen = list.find((x) => x.value === a.target.value);
      current.replaceChildren(chosen ? appTile(chosen, true) : el("span", { className: "hint", textContent: list.length ? tr("Choose an app below.") : tr("No apps found on this computer.") }));
      const show = () => {
        const q = search.value.trim().toLowerCase();
        grid.replaceChildren(...list.filter((x) => !q || x.name.toLowerCase().includes(q)).slice(0, 60).map((x) => {
          const tile = appTile(x, x.value === a.target.value);
          tile.addEventListener("click", () => edit(() => {
            a.target.value = x.value;
            if (!k.label || k.label === "New") k.label = x.name.slice(0, 14);
            renderInspector();
          }));
          return tile;
        }));
      };
      search.addEventListener("input", show);
      show();
    });
    return box;
  }
  function startRecording(action, shown, button) {
    if (recording) recording.stop();
    shown.textContent = tr("Press keys…"); shown.classList.add("recording"); button.disabled = true;
    const onKey = (e) => {
      e.preventDefault(); e.stopPropagation();
      if (["Shift", "Control", "Alt", "Meta"].includes(e.key)) return; // wait for the main key
      if (e.code === "Escape" && !(e.ctrlKey || e.altKey || e.metaKey || e.shiftKey)) return stop(false);
      if (!ALLOWED_KEYS.includes(e.code)) { shown.textContent = tr("That key can't be used"); return; }
      const keys = [...(e.ctrlKey ? ["ctrl"] : []), ...(e.altKey ? ["alt"] : []), ...(e.shiftKey ? ["shift"] : []), ...(e.metaKey ? [mac ? "cmd" : "win"] : []), e.code];
      edit(() => (action.keys = keys));
      stop(true);
    };
    const outside = event => { if (event.target !== button) stop(); };
    function stop() { window.removeEventListener("keydown", onKey, true); window.removeEventListener("blur", stop); document.removeEventListener("pointerdown", outside, true); recording = null; shown.classList.remove("recording"); button.disabled = false; shown.textContent = comboText(action.keys); }
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", stop);
    document.addEventListener("pointerdown", outside, true);
    recording = { stop };
  }
  function iconCanvas(icon, color) {
    const c = el("canvas", { width: 88, height: 88 }), ctx = c.getContext("2d");
    c.style.width = c.style.height = "44px";
    ctx.scale(2, 2);
    paintKey(ctx, { icon: icon || undefined, label: icon ? "" : "Aa", color, fill: true }, [3, 3, 38, 38], padTheme("classic"), { shape: "screen" });
    return c;
  }

  // ---------------------------------------------------------------------------------------
  // Pages, decks and the Steam library.
  function addKey() {
    if (page().keys.length >= Math.min(32, (deck().columns || 5) * (deck().rows || 3))) { $("deck-error").textContent = tr("This page is full. Add a page for more keys."); return; }
    const p = page(), k = { id: uid(), label: "New", icon: "star", action: defaultAction("hotkey") };
    edit(() => p.keys.push(k));
    keyId = k.id;
    renderInspector(); renderPreview();
  }
  function addPage() {
    const d = deck();
    if (d.pages.length >= 12) return;
    edit(() => d.pages.push({ id: uid(), name: "Page " + (d.pages.length + 1), keys: [] }));
    pageIndex = d.pages.length - 1; keyId = null;
    render();
  }
  async function steamLibrary() {
    try { const r = await api("GET", "/api/steam/library"); library = Array.isArray(r) ? r : r.games || []; }
    catch { library = []; }
    return library;
  }
  async function addSteamPages() {
    const list = await steamLibrary(), d = deck(), per = Math.min(32, (d.columns || 5) * (d.rows || 3)) - 1;
    if (!list.length) { $("deck-error").textContent = tr("No installed Steam games were found on this computer."); return; }
    if (d.pages.length >= 12) { $("deck-error").textContent = tr("This deck has 12 pages. Remove a page first."); return; }
    edit(() => {
      for (let i = 0; i < list.length && d.pages.length < 12; i += per) {
        const keys = list.slice(i, i + Math.min(per, 31)).map((g) => ({ id: uid(), label: g.name.slice(0, 14), icon: "gamepad", color: "#66c0f4", action: { type: "steam", op: "launch", appId: g.appId } }));
        if (i === 0) keys.unshift({ id: uid(), label: "Library", icon: "home", color: "#66c0f4", action: { type: "steam", op: "library" } });
        d.pages.push({ id: uid(), name: "Steam " + (Math.floor(i / per) + 1), keys });
      }
    });
    pageIndex = d.pages.findIndex((p) => p.name === "Steam 1");
    render();
  }

  $("deck-select").addEventListener("change", async () => { const next = $("deck-select").value; if (!await flush()) { $("deck-select").value = deckId; return; } deckId = next; pageIndex = 0; keyId = null; render(); });
  $("deck-key-select").addEventListener("change", () => { keyId = $("deck-key-select").value || null; gesture = "action"; renderInspector(); renderPreview(); });
  $("deck-add-key").addEventListener("click", addKey);
  $("deck-name").addEventListener("input", () => edit(() => (deck().name = $("deck-name").value.slice(0, 24))));
  function resizeGrid(field) {
    const value = Number($("deck-" + field).value), d = deck(), columns = field === "columns" ? value : d.columns || 5, rows = field === "rows" ? value : d.rows || 3;
    if (d.pages.some(p => p.keys.length > columns * rows)) { $("deck-" + field).value = d[field]; $("deck-error").textContent = tr("Move or remove keys before making the grid smaller."); return; }
    edit(() => (d[field] = value)); renderKeyPicker();
  }
  $("deck-columns").addEventListener("change", () => resizeGrid("columns"));
  $("deck-rows").addEventListener("change", () => resizeGrid("rows"));
  $("page-name").addEventListener("input", () => edit(() => { page().name = $("page-name").value.slice(0, 24); renderPages(); }));
  // Pick the app: a short countdown while the owner switches to it, then the computer names the
  // app in front and fills this computer's field (the others stay, for decks used on other OSes).
  $("page-follow-pick").addEventListener("click", async () => {
    const targetPage = page();
    const button = $("page-follow-pick"), hint = $("page-follow-hint");
    button.disabled = true;
    for (let s = 3; s > 0; s--) {
      hint.textContent = tr("Switch to the app now… {0}", s); await new Promise((r) => setTimeout(r, 1000));
      if (page() !== targetPage || !$("deck-dialog").open) { button.disabled = false; return; }
    }
    try {
      const front = await api("GET", "/api/front-app");
      if (!front?.supported || !front.id) hint.textContent = tr("This computer cannot tell which app is in front.");
      else if (page() === targetPage && ["mac", "windows", "linux"].includes(front.platform)) {
        const input = $("page-follow-" + front.platform);
        input.value = front.id;
        input.dispatchEvent(new Event("input"));
        hint.textContent = tr("This page now follows {0}.", front.name || front.id);
      }
    } catch (error) { hint.textContent = error.message; }
    button.disabled = false;
  });
  $("page-follow-clear").addEventListener("click", () => edit(() => { delete page().followApp; renderPages(); }));
  for (const os of ["mac", "windows", "linux"]) $("page-follow-" + os).addEventListener("input", () => edit(() => {
    const p = page(), v = $("page-follow-" + os).value.trim();
    p.followApp ||= {};
    if (v) p.followApp[os] = v; else delete p.followApp[os];
    if (!Object.keys(p.followApp).length) delete p.followApp;
  }));
  $("page-delete").addEventListener("click", async () => {
    const id = deckId, removed = page();
    if (!removed || deck().pages.length <= 1 || !await askDelete(tr('Delete “{0}” and its keys?',removed.name))) return;
    // Look the deck and page up again: an import or a build may have replaced the decks (and moved
    // the selection) while the dialog was open. Delete exactly what the dialog named, and save that deck.
    const d = decks.find((x) => x.id === id), index = d ? d.pages.findIndex((p) => p.id === removed.id) : -1;
    if (index < 0 || d.pages.length <= 1) return;
    d.pages.splice(index, 1);
    const redirect = action => { if (action?.type === "page" && action.page === removed.id) action.page = d.pages[0].id; if (action?.type === "multi") action.steps.forEach(step => redirect(step.action)); };
    for (const p of d.pages) for (const k of p.keys) for (const slot of ["action", "hold", "double"]) redirect(k[slot]);
    if (deck() === d) { pageIndex = Math.max(0, Math.min(index - 1, d.pages.length - 1)); keyId = null; }
    renderPreview(); save(d); render();
  });
  $("deck-new").addEventListener("click", async () => {
    if (!await flush()) return;
    const d = { id: "deck-" + uid(), name: "My deck", columns: 5, rows: 3, pages: [{ id: uid(), name: "Page 1", keys: [] }] };
    decks.push(d); deckId = d.id; pageIndex = 0; keyId = null; render(); save();
  });
  $("deck-delete").addEventListener("click", async () => {
    // Delete the deck the dialog names, even if another one is selected meanwhile.
    const id = deckId;
    if (!await askDelete('Delete “' + deck().name + '”? Phones using it will switch to Gamepad.')) return;
    if (!await flush()) return;
    try { await api(tr("DELETE"), "/api/decks/" + encodeURIComponent(id)); await load(); pageIndex = 0; keyId = null; render(); }
    catch (error) { $("deck-error").textContent = error.message; }
  });
  $("deck-steam").addEventListener("click", addSteamPages);
  $("deck-build-streaming").addEventListener("click", buildStreaming);
  $("deck-discord-mute").addEventListener("click", () => discord("mute"));
  $("deck-discord-deafen").addEventListener("click", () => discord("deafen"));
  $("deck-export").addEventListener("click", exportDeck);
  $("deck-import").addEventListener("click", () => $("deck-import-file").click());
  $("deck-import-file").addEventListener("change", () => { const f = $("deck-import-file").files[0]; $("deck-import-file").value = ""; if (f) importDeck(f); });
  $("deck-streaming").addEventListener("toggle", () => { if ($("deck-streaming").open) renderConnections(); });
  async function closeEditor() {
    recording?.stop();
    // An edit made during the request also has to finish before the window closes.
    let version;
    do { version = revision; if (!await flush()) return; } while (version !== revision || saveTarget);
    $("deck-dialog").close();
  }
  $("deck-close").addEventListener("click", closeEditor);
  $("deck-dialog").addEventListener("cancel", event => { event.preventDefault(); closeEditor(); });
  $("deck-dialog").addEventListener("close", () => recording?.stop());
  return { open, load, get decks() { return decks; }, get choices() { return choices; } };
}
