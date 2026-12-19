// A deck as the surface the phone draws. Shared by the bridge (what phones get) and the Deck
// editor's live preview (what the owner sees), so the two are always the same picture.
// The relative import resolves to the runtime's SDK copy both in Node and in the browser.
import {actionNeedsPro} from "./pro-model.mjs";
import {phoneIcon, NEW_ICONS} from "./deck-catalog.mjs";
import { surface, row, column, lcd, keys, trackpad, keyboard } from "../sdk/src/surface.mjs";

export const DECK_ICONS = ["mic", "mic-off", "speaker", "speaker-off", "volume-up", "volume-down", "play", "pause", "skip-prev", "skip-next", "camera", "chat", "star", "heart", "gamepad", "tab", "cross", "refresh", "home", "lock", "bell", "eye", "plus", "minus", "check", "left", "right", "up", "down", "undo", "dot", "keyboard", ...NEW_ICONS];
/** A key without a colour of its own takes its action's, so every deck is colourful from the start. */
export const ACTION_COLORS = {
  media: "#22b46b", volume: "#ff8a3d", mic: "#a855f7", hotkey: "#3b82f6", text: "#ec4899", open: "#14b8a6",
  steam: "#1b8fd8", page: "#64748b", obs: "#ef4444", multi: "#f59e0b", counter: "#22c55e", timer: "#06b6d4",
  streamerbot: "#8b5cf6", light: "#eab308", sound: "#f472b6",
};
/** Key colours in the editor: vivid keycaps, plus Steam blue, white and slate. */
/** The colour a key shows: its own, or its action's. */
export const keyColor = (k) => k.color || ACTION_COLORS[k.action?.type] || "#3b82f6";
export const DECK_COLORS = ["#ef4444", "#f97316", "#f59e0b", "#eab308", "#84cc16", "#22c55e", "#14b8a6", "#06b6d4", "#3b82f6", "#6366f1", "#8b5cf6", "#d946ef", "#ec4899", "#66c0f4", "#e9edf5", "#334155"];

/**
 * The surface for one deck page. `states` lights toggle keys ({ mic: true } when the microphone
 * is muted, { mute: true } when the sound is) and carries the volume (0..1) when known; `front`
 * names the app in front when known.
 */
export function deckSurface(deck, pageIndex = 0, { front = "", states = {}, editing = false, pro = false, identities = [], newIcons = false } = {}) {
  const pages = deck.pages?.length ? deck.pages : [{ id: "page", name: "Page", keys: [] }];
  const index = Math.max(0, Math.min(pages.length - 1, pageIndex)), page = pages[index];
  const columns = clamp(deck.columns || 5, 3, 8), rows = clamp(deck.rows || 3, 2, 5);
  const cells = page.keys.slice(0, columns * rows).map((k) => ({
    id: k.id,
    label: k.label || "",
    ...(actionNeedsPro(k.action)&&k.proOwners?.action&&!pro&&!identities.includes(k.proOwners.action)?{badge:"PRO"}:{}),
    // Older phones draw the nearest icon they know (a magnifier is an eye there).
    ...(phoneIcon(k.icon, newIcons) ? { icon: phoneIcon(k.icon, newIcons) } : {}),
    // A vivid keycap in its own colour (or its action's); glass decks light the picture instead.
    // Glass is a Pro look of the phone that draws it: a free phone given a glass deck draws Bright
    // keys, as its own Keys choice would, and the deck stays glass for Pro phones.
    color: keyColor(k),
    ...(deck.style === "glass" && pro ? {} : { fill: true }),
    // Only an inline picture travels to the phone; stored images (asset ids) come with phase 2.
    ...(typeof k.image === "string" && k.image.startsWith("data:image/") ? { image: k.image } : {}),
    ...(k.toggle && states[k.toggle] ? { selected: true } : {}),
    // The phone also watches for a hold or a double tap when the key has an action for it.
    ...(k.hold || k.double ? { gestures: [...(k.hold ? ["hold"] : []), ...(k.double ? ["double"] : [])] } : {}),
    event: "deck-key",
    payload: { page: page.id, key: k.id },
  }));
  // The phone draws exactly the keys a page has, as big as fit, a short last row centred: never
  // rows of empty wells. In the editor one more key adds a key while the page has room.
  const room = cells.length < columns * rows;
  if (editing && room) cells.push({ id: "add", icon: "plus", label: "Add", color: "#6f6c75", event: "deck-add", payload: { index: cells.length } });
  if (!cells.length) cells.push({ id: "empty", label: "No keys yet", disabled: true });
  const paging = pages.length > 1, lockedPage=page=>page.proOwner&&!pro&&!identities.includes(page.proOwner);
  return withLegacy("decks", surface({
    id: `deck/${deck.id}/${page.id}`,
    accent: "#5ee08a",
    root: column([
      // The page in big letters (the deck's name above it only when they differ), the app in
      // front, and the computer's volume as a meter, so volume keys show what they did.
      lcd({
        size: 70,
        title: deck.name && deck.name.toLowerCase() !== (page.name || "").toLowerCase() ? deck.name : "",
        text: page.name || deck.name || "Deck",
        sub: !page.keys.length ? "Add keys on your computer" : front ? `${front} in front` : "",
        ...(Number.isFinite(states.volume) ? { meter: { label: states.mute ? "Muted" : "Vol", value: states.mute ? 0 : states.volume, max: 1 } } : {}),
        ...(paging ? { pages: { index, count: pages.length } } : {}),
      }),
      row([
        ...(paging ? [keys([{ id: "page-prev", icon: "left", ...(lockedPage(pages[(index-1+pages.length)%pages.length])?{badge:"PRO"}:{}), event: "deck-page", payload: { delta: -1 } }], { size: 52, shape: "paddle" })] : []),
        keys(cells, { shape: "screen", columns: Math.min(columns, cells.length) }),
        ...(paging ? [keys([{ id: "page-next", icon: "right", ...(lockedPage(pages[(index+1)%pages.length])?{badge:"PRO"}:{}), event: "deck-page", payload: { delta: 1 } }], { size: 52, shape: "paddle" })] : []),
      ]),
    ]),
  }));
}

/** What an app older than the surfaces release shows instead (see viewFor). */
const withLegacy = (what, view) => ({ ...view, legacy: { kind: "waiting", title: "Update Controller+", text: `Update Controller+ on this phone to use ${what}.` } });

/** Trackpad and keys: for older games and the desktop itself. */
export function trackpadSurface({ quick = false, flash = null } = {}) {
  return withLegacy("the trackpad", surface({
    id: "desktop/trackpad",
    accent: "#5ee08a",
    root: column([
      lcd({ size: quick ? 120 : 60, title: "Trackpad", sub: "Tap to click · two fingers scroll · hold to drag", ...(quick ? { quick: switchKey("trackpad","keyboard") } : {}), ...(flash ? { flash } : {}) }),
      row([
        trackpad({ weight: 3, touchEvent: "trackpad-touch" }),
        keys([
          { id: "left", label: "Click", event: "trackpad-key", payload: { key: "left" } },
          { id: "right", label: "Right", event: "trackpad-key", payload: { key: "right" } },
          { id: "esc", label: "Esc", event: "trackpad-key", payload: { key: "escape" } },
          { id: "enter", label: "Enter", color: "#2f9b55", event: "trackpad-key", payload: { key: "enter" } },
        ], { size: 150, shape: "square", columns: 1 }),
      ]),
    ]),
  }));
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || lo)));

/**
 * Computer keyboard. Capable phones send every press; older phones keep SEND.
 * The surface keyboard defaults to collect-and-submit for games.
 */
const switchKey = (from,to) => ({ id: "surface-switch", label: "Use " + to, icon: to, event: "surface-switch", payload: { from, to } });
export function keyboardSurface({ quick = false, live = false, flash = null, language = 'auto' } = {}) {
  return withLegacy("the keyboard", surface({
    id: "desktop/keyboard",
    accent: "#5ee08a",
    root: column([
      row([
        lcd({ entry: true, title: live ? "Keyboard" : "", sub: live ? "Typing on your computer" : "Type, then SEND types it on your computer", weight: 3, ...(quick ? { quick: switchKey("keyboard","trackpad") } : {}), ...(flash ? { flash } : {}) }),
        keys([
          { id: "backspace", label: "Delete", event: live ? "keyboard-input" : "trackpad-key", payload: { key: live ? "Backspace" : "backspace" }, ...(live ? { repeat: true } : {}) },
          { id: "tab", label: "Tab", event: live ? "keyboard-input" : "trackpad-key", payload: { key: live ? "Tab" : "tab" } },
          { id: "esc", label: "Esc", event: live ? "keyboard-input" : "trackpad-key", payload: { key: live ? "Escape" : "escape" } },
          { id: "enter", label: "Enter", color: "#2f9b55", event: live ? "keyboard-input" : "trackpad-key", payload: { key: live ? "Enter" : "enter" } },
          ...(live ? ["left","down","up","right"].map(direction => ({ id: "arrow-"+direction, icon: direction, label: "", event: "keyboard-input", payload: { key: "Arrow"+direction[0].toUpperCase()+direction.slice(1) }, repeat: true })) : []),
        ], { shape: "tile", columns: 4, weight: 2 }),
      ], { size: live || quick ? 128 : 96 }),
      keyboard({ charset: "text", language, maxLength: 64, submit: { event: "type-text", label: "SEND" }, ...(live ? { input: { event: "keyboard-input" } } : {}) }),
    ]),
  }));
}

