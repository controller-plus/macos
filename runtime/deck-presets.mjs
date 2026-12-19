import crypto from "node:crypto";
import { validateDeck, keyActions } from "./decks.mjs";
import { exact } from "./deck-settings.mjs";
const newId = () => crypto.randomBytes(12).toString("hex");
const short = (s, max = 14) => Array.from(s.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "")).slice(0, max).join("");
const unset = () => ({ type: "hotkey", keys: [] });
export function streamingDeck({ scenes = [], inputs = [] } = {}) {
  const mic = inputs.find(n => /mic/i.test(n)) ?? inputs[0], brb = scenes.find(n => /brb|be right back/i.test(n)) ?? scenes[0];
  const key = (label, action, extra = {}) => ({ label, action, ...extra });
  const obs = (op, extra = {}) => ({ type: "obs", op, ...extra });
  const live = { name: "Go Live", keys: [
    key("Stream", obs("stream-start"), { hold: obs("stream-stop"), light: "obs-live", icon: "camera" }),
    key("Record", obs("record-toggle"), { light: "obs-rec", icon: "camera" }),
    key("Pause", obs("record-pause"), { light: "obs-rec", icon: "pause" }),
    key("Replay", obs("replay-save"), { light: "obs-replay", icon: "refresh" }),
    key("Chapter", obs("chapter", { name: "Chapter" }), { icon: "plus" }),
    key("Mic mute", mic ? obs("mute-toggle", { input: mic }) : { type: "mic", op: "toggle" }, { light: mic ? `obs-mute:${mic}` : "mic", icon: "mic" }),
    key("BRB", brb ? obs("scene", { scene: brb }) : unset(), { ...(brb ? { light: `obs-scene:${brb}` } : {}), icon: "pause" }),
  ] };
  const scenePages = Math.min(9, Math.max(1, Math.ceil(scenes.length / 15))), audioPages = Math.min(10 - scenePages, Math.max(1, Math.ceil(inputs.length / 15)));
  const pages = [live];
  for (let i = 0; i < scenePages; i++) pages.push({ name: i ? `Scenes ${i + 1}` : "Scenes", keys: scenes.slice(i * 15, i * 15 + 15).map(scene => key(short(scene), obs("scene", { scene }), { light: `obs-scene:${scene}`, icon: "camera" })) });
  for (let i = 0; i < audioPages; i++) pages.push({ name: i ? `Audio ${i + 1}` : "Audio", keys: inputs.slice(i * 15, i * 15 + 15).map(input => key(short(input), obs("mute-toggle", { input }), { light: `obs-mute:${input}`, icon: "speaker-off" })) });
  pages.push({ name: "Counters", keys: ["Deaths", "Wins"].map(name => key(name, { type: "counter", id: name.toLowerCase(), op: "add" }, { hold: { type: "counter", id: name.toLowerCase(), op: "sub" }, double: { type: "counter", id: name.toLowerCase(), op: "reset" }, icon: name === "Wins" ? "star" : "cross" })) });
  return validateDeck({ name: "Streaming", columns: 5, rows: 3, pages });
}
export function discordPreset(decks, op, platform = process.platform, reserved = []) {
  if (!["mute", "deafen"].includes(op)) throw new Error("invalid_discord_preset");
  const used = new Set(decks.flatMap(d => d.pages.flatMap(p => p.keys.flatMap(k => keyActions(k).filter(a => a.type === "hotkey").flatMap(a => a.keys)))));
  for (const key of reserved) used.add(key);
  // macOS has public virtual keycodes through F20. Do not silently map F21–F24 to other keys.
  const key = Array.from({ length: platform === "darwin" ? 8 : 12 }, (_, i) => `F${i + 13}`).find(k => !used.has(k));
  if (!key) throw new Error("discord_hotkeys_exhausted");
  return { action: { type: "hotkey", keys: [key] }, key, instructions: `In Discord: User Settings › Keybinds › Add a keybind › Toggle ${op === "mute" ? "Mute" : "Deafen"} › press the key on your deck` };
}
function portable(value) {
  const deck = validateDeck(value);
  function action(a) {
    if (a.type === "multi") return { ...a, steps: a.steps.map(s => ({ ...s, action: action(s.action) })) };
    if (a.type === "sound") return unset();
    if (a.type === "open" && a.target.kind !== "url") return { ...a, target: { ...a.target, value: "" } };
    return a;
  }
  for (const page of deck.pages) { delete page.followApp; for (const key of page.keys) { delete key.image; for (const gesture of ["action", "hold", "double"]) if (key[gesture]) key[gesture] = action(key[gesture]); } }
  return deck;
}
export const exportDeck = deck => ({ version: 1, deck: portable(deck) });
export function importDeck(value) {
  if (value && Object.hasOwn(value, "version")) { exact(value, ["version", "deck"]); if (value.version !== 1) throw new Error("invalid_deck"); value = value.deck; }
  const deck = portable(value), pageIds = new Map(deck.pages.map(p => [p.id, newId()])), counterIds = new Map(), timerIds = new Map();
  function action(a) {
    if (a.type === "multi") { a.steps.forEach(s => action(s.action)); return; }
    if (a.type === "page") a.page = pageIds.get(a.page);
    if (["counter", "timer"].includes(a.type)) { const ids = a.type === "counter" ? counterIds : timerIds; if (!ids.has(a.id)) ids.set(a.id, newId()); a.id = ids.get(a.id); }
  }
  deck.id = newId();
  for (const page of deck.pages) { page.id = pageIds.get(page.id); for (const key of page.keys) { key.id = newId(); for (const a of [key.action, key.hold, key.double].filter(Boolean)) action(a); } }
  return validateDeck(deck);
}
