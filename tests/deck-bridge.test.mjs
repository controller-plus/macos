import "./support/reserved-ports.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { createCompanion } from "../runtime/bridge.mjs";
import { createDeckStore, openDecks } from "../runtime/decks.mjs";
import { localIdentity } from "../runtime/identity.mjs";
import { openPairings } from "../runtime/pairings.mjs";
import { normalizeSurface } from "../runtime/sdk/src/surface.mjs";
import { createSecretStore } from "../runtime/deck-secrets.mjs";
import { run } from "../runtime/deck-actions.mjs";
import { fakeOBS, until as asyncUntil } from "./deck-fixtures.mjs";

let port = 47700;
const pause = ms => new Promise(r => setTimeout(r, ms));
async function until(check) { for (let i = 0; i < 150; i++) { if (check()) return; await pause(10); } assert.fail("Expected event did not arrive"); }
async function setup(t, options = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "cp-deck-api-"));
  const tls = await localIdentity(directory), pairings = await openPairings(directory), decks = await openDecks(directory, { games: [] });
  const actions = [], events = [], sockets = [];
  const app = createCompanion({ port: port++, tlsPort: port++, tls, pairings, decks, deckDirectory: directory, deckServiceOptions: { secrets: createSecretStore({ directory, platform: "test" }), lightOptions: { discover: async () => [] } }, host: "127.0.0.1", asset: async () => Buffer.from("test"), startHelper: false, platform: "darwin", onEvent: e => events.push(e), actionRunner: async action => { actions.push(action); return { ok: true }; }, ...options });
  const address = await app.listen(), base = `http://127.0.0.1:${address.port}`, token = new URLSearchParams(new URL(address.joinURL).hash.slice(1)).get("token");
  t.after(async () => { for (const s of sockets) s.terminate(); await app.close(); await pairings.flush(); await fs.rm(directory, { recursive: true, force: true }); });
  async function api(url, body, method = body ? "POST" : "GET", authority = app.ownerToken) {
    const r = await fetch(base + url, { method, headers: { Authorization: "Bearer " + authority, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: await r.json() };
  }
  async function phone(secure = true, extra = {}) {
    const frames = [], ws = new WebSocket(`${secure ? "wss" : "ws"}://127.0.0.1:${secure ? address.tlsPort : address.port}/ws`, secure ? { ca: tls.cert } : {}); sockets.push(ws);
    ws.on("message", data => frames.push(JSON.parse(data))); ws.on("error", () => {});
    await new Promise(resolve => ws.once("open", resolve));
    ws.send(JSON.stringify({ v: 1, type: "hello", role: "player", name: "Test phone", room: app.room, token, ...extra }));
    await until(() => frames.some(f => f.type === "welcome" || f.type === "error"));
    const welcome = frames.find(f => f.type === "welcome"); assert(welcome, JSON.stringify(frames));
    return { ws, frames, welcome, id: welcome.playerId, event: (event, payload) => ws.send(JSON.stringify({ v: 1, type: "event", event, payload })) };
  }
  const choose = (phone, kind = "deck", deckId = "media") => api("/api/action", { action: "controller", playerId: phone.id, kind, ...(kind === "deck" ? { deckId } : {}) });
  return { app, api, phone, choose, decks, pairings, directory, actions, events, base };
}
// The keys of a deck page: the one block of screens, wherever it stands in the layout.
const keysOf = surface => { const find = n => n.shape === "screen" ? n : (n.children || []).map(find).find(Boolean); return find(surface.root); };
test("deck CRUD and Steam endpoints are owner-only and never expose local paths", async t => {
  const c = await setup(t, { readSteamLibrary: async () => [{ appId: "42", name: "Game", installDir: "/private/library/Game", art: path.join(c.directory, "art.jpg") }] });
  await fs.writeFile(path.join(c.directory, "art.jpg"), "image fixture");
  for (const [url, body, method] of [["/api/decks", undefined, "GET"], ["/api/decks", {}, "POST"], ["/api/decks/media", undefined, "DELETE"], ["/api/steam/library", undefined, "GET"], ["/api/steam/art/42", undefined, "GET"]]) assert.equal((await c.api(url, body, method, "bad")).status, 403);
  const catalog = await c.api("/api/decks"); assert.equal(catalog.body.decks.length, 7); assert.deepEqual(catalog.body.choices, {});
  const draft = { name: "Mine", pages: [{ name: "Page", keys: [] }] };
  const saved = await c.api("/api/decks", draft); assert.equal(saved.status, 200); assert(saved.body.id);
  assert.equal((await c.api("/api/decks", { ...draft, extra: true })).status, 400);
  const steam = (await c.api("/api/steam/library")).body; assert.deepEqual(steam, [{ appId: "42", name: "Game", art: "/api/steam/art/42" }]);
  const art = await fetch(c.base + steam[0].art, { headers: { Authorization: "Bearer " + c.app.ownerToken } }); assert.equal(await art.text(), "image fixture");
  assert.equal((await c.api("/api/steam/art/99")).status, 404);
  assert.equal((await c.api("/api/decks/" + saved.body.id, undefined, "DELETE")).status, 200);
});
test("encrypted owner assignment is required; gamepad input cannot act while assigned a Deck", async t => {
  const c = await setup(t), plain = await c.phone(false), phone = await c.phone();
  for (const kind of ["deck", "trackpad"]) assert.equal((await c.choose(plain, kind)).body.error, "secure_phone_required");
  phone.event("deck-key", { page: "main", key: "play" }); await pause(30); assert(!phone.frames.some(f => f.type === "error")); assert.equal(c.actions.length, 0);
  assert.equal((await c.choose(phone)).status, 200); c.app.helperMessage({ type: "system-permission", enabled: true });
  phone.event("deck-key", { page: "main", key: "play" }); await until(() => c.actions.length === 1); assert.deepEqual(c.actions[0], { type: "media", key: "play-pause" });
  c.events.length = 0;
  phone.ws.send(JSON.stringify({ v: 1, type: "input", seq: 1, axes: [1, 0, 0, 0], buttons: Array(16).fill(1) }));
  phone.event("system", { action: "text", text: "bypass" }); phone.event("desktop-mode", { enabled: true });
  await pause(30); assert(!c.events.some(e => e.type === "input" || e.type === "system" && e.action === "text"));
  await c.choose(phone, "gamepad"); phone.event("deck-key", { page: "main", key: "play" }); await pause(20); assert.equal(c.actions.length, 1);
});
test("saved choices survive reconnect and forgetting revokes them", async t => {
  const c = await setup(t), phone = await c.phone(true, { remember: { device: "deck-device-123", name: "Remember me", platform: "iOS" } });
  await c.choose(phone); const pairing = phone.welcome.pairing; await c.decks.flush();
  assert.equal((await c.api("/api/decks")).body.choices[pairing.id].deckId, "media");
  const reopened = await openDecks(c.directory, { games: [] }); assert.equal(reopened.choiceFor(pairing.id).deckId, "media");
  const again = await c.phone(true, { pairing }); assert.equal(again.id, phone.id);
  assert.equal(c.app.view(c.app.seats.get(again.id)).kind, "surface");
  await c.api("/api/action", { action: "forget", pairing: pairing.id });
  assert.equal(c.decks.choiceFor(pairing.id).kind, "gamepad"); assert.equal(c.app.view(c.app.seats.get(again.id)).kind, "gamepad");
  again.event("deck-key", { page: "main", key: "mute" }); await pause(20); assert.equal(c.actions.length, 0);
});
test("views normalize, page keys navigate, front app temporarily switches and toggles reflect helper state", async t => {
  const c = await setup(t), phone = await c.phone(), deck = c.decks.get("media");
  deck.pages.push({ id: "browser", name: "Browser", followApp: { mac: "com.example.Browser" }, keys: [{ id: "back", label: "Back", image: "local-asset", action: { type: "page", page: "main" } }] });
  await c.api("/api/decks", deck); await c.choose(phone);
  const seat = c.app.seats.get(phone.id); let view = c.app.view(seat), normalized = normalizeSurface(view.surface);
  // The phone draws exactly the page's keys: no empty wells after the last one.
  assert(normalized); assert.equal(normalized.id, "deck/media/main"); assert.equal(keysOf(normalized).shape, "screen"); assert.equal(keysOf(normalized).keys.length, deck.pages[0].keys.length);
  assert(keysOf(normalized).keys.every(k => !k.disabled));
  phone.event("deck-page", { delta: 1 }); await until(() => seat.deckPage === "browser");
  view = c.app.view(seat); assert.equal(keysOf(view.surface).keys[0].image, undefined);
  phone.event("deck-key", { page: "main", key: "mute" }); await pause(20); assert.equal(c.actions.length, 0);
  phone.event("deck-key", { page: "browser", key: "back" }); await until(() => seat.deckPage === "main");
  c.app.helperMessage({ type: "front-app", id: "com.example.Browser", name: "Browser" }); assert.equal(seat.deckPage, "browser");
  c.app.helperMessage({ type: "front-app", id: "com.example.Other", name: "Other" }); assert.equal(seat.deckPage, "main");
  c.app.helperMessage({ type: "audio-state", volume: .25, muted: true, micMuted: true });
  const keys = keysOf(c.app.view(seat).surface).keys; assert(keys.find(k => k.id === "mic").selected); assert(keys.find(k => k.id === "mute").selected);
  c.app.helperMessage({ type: "system-permission", enabled: true });
  await c.choose(phone, "trackpad"); normalized = normalizeSurface(c.app.view(seat).surface); assert.equal(normalized.root.children[1].children[0].type, "trackpad");
});
test("events validate IDs and numeric bounds without dropping ordinary action bursts", async t => {
  let now = 10000; const c = await setup(t, { clock: () => now }), phone = await c.phone(); await c.choose(phone);
  for (const payload of [{ page: "main", key: "mute", action: { type: "text", text: "bad" } }, { page: "main", key: 1 }, { page: "main", key: "../mute" }, { page: "unknown", key: "mute" }, { page: "main", key: "unknown" }]) phone.event("deck-key", payload);
  await pause(20); assert.equal(c.actions.length, 0);
  for (let i = 0; i < 21; i++) phone.event("deck-key", { page: "main", key: "mute" });
  await until(() => c.actions.length === 21); assert(!phone.frames.some(f => f.code === "rate_limited")); assert.equal(c.actions.length, 21);
  const second = await c.phone(); await c.choose(second); second.event("deck-key", { page: "main", key: "mute" }); await until(() => c.actions.length === 22);
  now += 1000; phone.event("deck-key", { page: "main", key: "mute" }); await until(() => c.actions.length === 23);
});
test("trackpad requires its own assignment and releases held clicks on revocation", async t => {
  const c = await setup(t), phone = await c.phone(); await c.choose(phone); c.app.helperMessage({ type: "system-permission", enabled: true });
  phone.event("pointer", { dx: 10, dy: 10 }); await pause(20); assert(!c.events.some(e => e.action === "move"));
  await c.choose(phone, "trackpad"); c.events.length = 0;
  for (const [event, payload] of [["pointer", { dx: 201, dy: 0 }], ["pointer", { dx: "1", dy: 0 }], ["pointer", { dx: 1, dy: 0, command: "bad" }], ["scroll", { dx: 0, dy: 51 }], ["click", { button: 3, down: true }], ["click", { button: 1, down: "true" }]]) phone.event(event, payload);
  await pause(20); assert(!c.events.some(e => e.type === "system"));
  // The phone's button 2 is the right button (web numbering); the helper's right button is 1.
  phone.event("pointer", { dx: -200, dy: 200 }); phone.event("scroll", { dx: -50, dy: 50 }); phone.event("click", { button: 2, down: true });
  await until(() => c.events.some(e => e.action === "click" && e.down));
  assert(c.events.some(e => e.action === "click" && e.down && e.button === 1), "a phone's right click is the helper's right button");
  assert(c.events.some(e => e.action === "move" && e.x === -200 && e.y === 200)); assert(c.events.some(e => e.action === "scroll" && e.x === -50));
  phone.event("trackpad-key", { key: "enter" }); await until(() => c.events.some(e => e.action === "tap" && e.key === "Enter"));
  await c.choose(phone, "gamepad"); assert(c.events.some(e => e.action === "click" && e.button === 1 && !e.down));
});
test("the keyboard types text and presses its keys, and nothing else", async t => {
  const c = await setup(t), phone = await c.phone(); c.app.helperMessage({ type: "system-permission", enabled: true });
  phone.event("type-text", { text: "hello" }); await pause(20); assert(!c.events.some(e => ["text", "edit"].includes(e.action)), "not before the owner chooses Keyboard");
  assert.equal((await c.choose(phone, "keyboard")).status, 200);
  const view = c.app.view(c.app.seats.get(phone.id));
  assert.equal(view.surface.id, "desktop/keyboard");
  assert(normalizeSurface(view.surface));
  c.events.length = 0;
  for (const [event, payload] of [["type-text", { text: "" }], ["type-text", { text: "a".repeat(257) }], ["type-text", { text: "line" + String.fromCodePoint(10) }], ["type-text", { text: 7 }], ["type-text", { text: "x", extra: 1 }], ["pointer", { dx: 1, dy: 1 }], ["click", { button: 0, down: true }], ["trackpad-key", { key: "left" }], ["trackpad-key", { key: "delete-all" }]]) phone.event(event, payload);
  await pause(30); assert(!c.events.some(e => e.type === "system"), JSON.stringify(c.events));
  const turkish = "I" + String.fromCodePoint(0x131) + String.fromCodePoint(0x15f) + "k";
  phone.event("type-text", { text: turkish }); phone.event("trackpad-key", { key: "backspace" }); phone.event("trackpad-key", { key: "tab" });
  await until(() => c.events.some(e => e.action === "tap" && e.key === "Tab"));
  assert(c.events.some(e => e.action === "edit" && e.text === turkish));
  assert(c.events.some(e => e.action === "tap" && e.key === "Backspace"));
});
test("queued actions are discarded when their deck is edited, unassigned or disconnected", async t => {
  let resolve, entered = 0; const executed = [];
  const c = await setup(t, { actionRunner: async action => { entered++; if (entered === 1) await new Promise(r => { resolve = r; }); executed.push(action); return { ok: true }; } });
  const phone = await c.phone(); await c.choose(phone);
  phone.event("deck-key", { page: "main", key: "mute" }); await until(() => entered === 1);
  phone.event("deck-key", { page: "main", key: "mic" }); await pause(20);
  await c.choose(phone, "gamepad"); resolve(); await until(() => executed.length === 1); await pause(20); assert.equal(entered, 1);
});
test("deleting an active deck resets its seat and pages wrap in either direction", async t => {
  const c = await setup(t), phone = await c.phone(), deck = c.decks.get("media");
  deck.pages.push({ id: "second", name: "Second", keys: [] }); await c.api("/api/decks", deck); await c.choose(phone);
  const seat = c.app.seats.get(phone.id);
  phone.event("deck-page", { delta: -1 }); await until(() => seat.deckPage === "second");
  phone.event("deck-page", { delta: 1 }); await until(() => seat.deckPage === "main");
  phone.event("deck-page", { delta: 2 }); phone.event("deck-page", { page: "main", delta: 1 }); await pause(20); assert.equal(seat.deckPage, "main");
  assert.equal((await c.api("/api/decks/media", undefined, "DELETE")).status, 200);
  phone.event("deck-key", { page: "main", key: "mute" }); await pause(20); assert.equal(c.actions.length, 0); assert.equal(c.app.view(seat).kind, "gamepad");
});
test("a remembered phone on a remote route cannot inherit local Deck or trackpad authority", async t => {
  let handlers;
  const c = await setup(t, { remote: h => { handlers = h; return { start() {}, close() {}, status: () => ({ state: "off" }), remove() {}, view() {} }; } });
  const phone = await c.phone(true, { remember: { device: "remote-deck-test", platform: "iOS" } });
  await c.choose(phone); const pairing = phone.welcome.pairing.id;
  handlers.join("remote-player", "Remote phone", { pairing });
  const seat = c.app.seats.get(phone.id); assert.equal(c.app.view(seat).kind, "gamepad");
  assert.equal((await c.choose(phone, "trackpad")).body.error, "secure_phone_required");
  handlers.event("remote-player", "deck-key", { page: "main", key: "mute" });
  handlers.event("remote-player", "pointer", { dx: 1, dy: 1 });
  await pause(20); assert.equal(c.actions.length, 0); assert(!c.events.some(e => e.action === "move"));
});

test("glass keys are a Pro look: a free phone given a Pro phone's glass deck draws bright keys, and the deck stays glass", async t => {
  const c = await setup(t), app = { platform: "ios", version: "1.13.0" }, features = ["surface-icons-2"];
  const proPhone = await c.phone(true, { app, features }), freePhone = await c.phone(true, { app, features, name: "Free phone" });
  const seat = phone => c.app.seats.get(phone.id), status = (phone, pro) => phone.ws.send(JSON.stringify({ v: 1, type: "status", pro }));
  const action = async body => { const r = await c.api("/api/action", body); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
  const deckKeys = view => { const out = []; (function walk(n) { if (!n) return; if (Array.isArray(n.keys)) out.push(...n.keys.filter(k => k.event === "deck-key")); for (const child of n.children || []) walk(child); })(view?.surface?.root); return out; };
  const drawn = phone => deckKeys(c.app.view(seat(phone))), received = phone => deckKeys([...phone.frames].reverse().find(f => f.type === "view")?.view);
  const bright = keys => keys.length > 0 && keys.every(k => k.fill === true), glass = keys => keys.length > 0 && keys.every(k => !("fill" in k));
  status(proPhone, true); status(freePhone, false);
  await until(() => seat(proPhone).pro === true && seat(freePhone).pro === false);
  // The Pro phone makes an Everyday copy with glass keys and gives it to the free phone.
  await action({ action: "studio-select", playerId: proPhone.id, mode: "deck", id: "home" });
  const made = await action({ action: "studio-edit", playerId: proPhone.id, mode: "deck", id: "home", deck: { ...structuredClone(c.decks.get("home")), style: "glass" } });
  assert.notEqual(made.id, "home"); assert.equal(c.decks.get(made.id).style, "glass");
  await action({ action: "studio-give", playerId: proPhone.id, mode: "deck", id: made.id, to: freePhone.id });
  assert.equal(seat(freePhone).controller.deckId, made.id);
  assert(bright(drawn(freePhone)), "the free phone gets the free look: Bright keys");
  await until(() => bright(received(freePhone)));
  assert(glass(drawn(proPhone)), "the Pro phone keeps its glass keys");
  assert.equal(c.decks.get(made.id).style, "glass", "the deck itself keeps its glass style");
  // An edit on the free phone keeps the deck glass for Pro phones; the free phone still draws Bright.
  const edited = structuredClone(c.decks.get(made.id)); edited.pages[0].keys[0].label = "Play";
  await action({ action: "studio-edit", playerId: freePhone.id, mode: "deck", id: made.id, deck: edited });
  assert.equal(c.decks.get(made.id).style, "glass"); assert(bright(drawn(freePhone))); assert(glass(drawn(proPhone)));
  // Pro on that phone shows the glass; without it, Bright again.
  status(freePhone, true); await until(() => seat(freePhone).pro === true);
  assert(glass(drawn(freePhone))); await until(() => glass(received(freePhone)));
  status(freePhone, false); await until(() => seat(freePhone).pro === false);
  assert(bright(drawn(freePhone))); await until(() => bright(received(freePhone)));
});
test("apps older than the surfaces release get an update note instead of a deck or the trackpad", async () => {
  const { viewFor, supportsSurfaces } = await import("../runtime/sdk/src/surface.mjs");
  const { deckSurface, trackpadSurface } = await import("../runtime/web/deck-surface.mjs");
  const deck = { id: "media", name: "Media", columns: 5, rows: 3, pages: [{ id: "main", name: "Media", keys: [] }] };
  const old = { platform: "ios", version: "0.1.11" }, current = { platform: "ios", version: "1.0.0" };
  assert.equal(supportsSurfaces(old), false);
  assert.equal(viewFor(deckSurface(deck, 0), old).kind, "waiting");
  assert.match(viewFor(deckSurface(deck, 0), old).text, /decks/);
  assert.match(viewFor(trackpadSurface(), old).text, /trackpad/);
  const drawn = viewFor(deckSurface(deck, 0), current);
  assert.equal(drawn.kind, "surface");
  assert.equal(drawn.legacy, undefined, "capable phones never receive the fallback");
});

test("Pick the app: the owner asks for the app in front; nobody else can", async (t) => {
  const c = await setup(t, { startHelper: false });
  assert.equal((await c.api("/api/front-app", undefined, "GET", "bad")).status, 403);
  const none = await c.api("/api/front-app");
  assert.equal(none.status, 200);
  assert.equal(none.body.platform, "mac");
  c.app.helperMessage({ type: "front-app", id: "com.obsproject.obs-studio", name: "OBS Studio" });
  const picked = await c.api("/api/front-app");
  assert.deepEqual(picked.body, { supported: true, platform: "mac", id: "com.obsproject.obs-studio", name: "OBS Studio" });
});

test("tap, hold and double select only owner actions and missing gestures do nothing", async t => {
  const c = await setup(t), phone = await c.phone(), deck = c.decks.get("media");
  const key = deck.pages[0].keys.find(k => k.id === "mute"); key.hold = { type: "volume", op: "down" }; key.double = { type: "volume", op: "up" };
  await c.api("/api/decks", deck); await c.choose(phone);
  for (const gesture of [undefined, "tap", "hold", "double"]) phone.event("deck-key", { page: "main", key: "mute", ...(gesture ? { gesture } : {}) });
  await until(() => c.actions.length === 4); assert.deepEqual(c.actions.map(a => a.op), ["mute", "mute", "down", "up"]);
  phone.event("deck-key", { page: "main", key: "mic", gesture: "hold" }); phone.event("deck-key", { page: "main", key: "mute", gesture: "execute" }); phone.event("deck-key", { page: "main", key: "mute", gesture: "hold", action: { type: "text", text: "injected" } });
  await pause(30); assert.equal(c.actions.length, 4); assert(phone.frames.some(f => f.code === "invalid_action"));
});
test("multi-actions stay serialized through delays and stop after deck edits or revocation", async t => {
  const seen = []; const c = await setup(t, { actionRunner: (a, context) => run(a, { ...context, native: command => { seen.push(command); return true; } }) });
  const phone = await c.phone(); c.app.helperMessage({ type: "system-permission", enabled: true });
  const deck = c.decks.get("media"); deck.pages[0].keys[0].action = { type: "multi", steps: [{ delay: 0, action: { type: "text", text: "first" } }, { delay: 1100, action: { type: "text", text: "second" } }] };
  await c.api("/api/decks", deck); await c.choose(phone);
  phone.event("deck-key", { page: "main", key: "play" }); phone.event("deck-key", { page: "main", key: "mic" });
  await until(() => seen.length === 3); assert.deepEqual(seen.map(s => s.text || s.op), ["first", "second", "mic-toggle"]);
  phone.event("deck-key", { page: "main", key: "play" }); await until(() => seen.length === 4); deck.name = "Edited"; await c.api("/api/decks", deck); await pause(100); assert.equal(seen.length, 4);
  phone.event("deck-key", { page: "main", key: "play" }); await until(() => seen.length === 5); await c.choose(phone, "gamepad"); await pause(100); assert.equal(seen.length, 5);
});
test("new owner routes protect settings and exports, generate a streaming deck, and push throttled OBS key state", async t => {
  const fake = await fakeOBS(t, 47520), c = await setup(t);
  for (const [url, body] of [["/api/obs"], ["/api/obs", { host: "127.0.0.1", port: 47520, password: "test-only-password" }], ["/api/streamerbot"], ["/api/streamerbot", {}], ["/api/lights"], ["/api/lights", {}], ["/api/sounds", {}], ["/api/decks/streaming", {}], ["/api/decks/import", {}], ["/api/decks/discord", { op: "mute" }], ["/api/decks/media/export"]]) assert.equal((await c.api(url, body, body ? "POST" : "GET", "bad")).status, 403);
  assert.equal((await c.api("/api/obs", { host: "127.0.0.1", port: 47520, password: "test-only-password" })).status, 200);
  let status; await asyncUntil(async () => { status = (await c.api("/api/obs")).body; return status.sources.length === 2; }); assert.equal(status.connected, true);
  const config = await fs.readFile(path.join(c.directory, "deck-connections.json"), "utf8"); assert(!config.includes("test-only-password")); assert.equal((await fs.stat(path.join(c.directory, "obs.credential.json"))).mode & 0o777, 0o600);
  assert.equal((await c.api("/api/obs", { host: "127.0.0.1", port: 47520, password: "", extra: true })).status, 400);
  // Changing only the address keeps the saved password (the form leaves an empty box out).
  assert.equal((await c.api("/api/obs", { host: "127.0.0.1", port: 47520 })).status, 200);
  await fs.access(path.join(c.directory, "obs.credential.json"));
  await asyncUntil(async () => (await c.api("/api/obs")).body.connected === true);
  assert.equal((await c.api("/api/obs")).body.saved.hasPassword, true);
  const saved = await c.api("/api/decks/streaming", {}); assert.equal(saved.status, 200); assert.deepEqual(saved.body.pages.map(p => p.name), ["Go Live", "Scenes", "Audio", "Counters"]);
  const phone = await c.phone(); await c.choose(phone, "deck", saved.body.id); const seat = c.app.seats.get(phone.id);
  const scene = saved.body.pages.find(p => p.name === "Scenes"); phone.event("deck-page", { page: scene.id }); await until(() => seat.deckPage === scene.id);
  let cells = keysOf(c.app.view(seat).surface).keys; assert.equal(cells[0].lit, true);
  phone.frames.length = 0;
  for (let i = 0; i < 50; i++) fake.event("CurrentProgramSceneChanged", { sceneName: "BRB" });
  await until(() => phone.frames.some(f => f.type === "view" && f.view?.surface && keysOf(f.view.surface).keys[1].lit)); await pause(270);
  assert(phone.frames.filter(f => f.type === "view").length <= 3); cells = keysOf(c.app.view(seat).surface).keys; assert.equal(cells[1].lit, true); assert.equal(cells[0].lit, false);
  const exported = await c.api(`/api/decks/${saved.body.id}/export`); const imported = await c.api("/api/decks/import", exported.body); assert.equal(imported.status, 200); assert.notEqual(imported.body.id, saved.body.id);
  const mute = (await c.api("/api/decks/discord", { op: "mute" })).body; assert.equal(mute.key, "F13"); assert.deepEqual((await c.api("/api/lights")).body, []);
  assert.equal((await c.api("/api/decks/discord", { op: "deafen" })).body.key, "F13", "a key that was never saved does not use the range up");
  const media = c.decks.get("media"); media.pages[0].keys.push({ id: "dmute", label: "Mute", action: mute.action }); assert.equal((await c.api("/api/decks", media)).status, 200);
  assert.equal((await c.api("/api/decks/discord", { op: "deafen" })).body.key, "F14", "a saved Discord key is taken");
  await c.api("/api/obs", { host: "127.0.0.1", port: 47520, password: "" }); await assert.rejects(fs.stat(path.join(c.directory, "obs.credential.json")), { code: "ENOENT" });
});
test("sound upload API accepts only bounded audio and returns IDs instead of paths", async t => {
  const c = await setup(t), wav = Buffer.concat([Buffer.from("RIFF0000WAVE"), Buffer.alloc(32)]);
  const send = (body, more = {}) => fetch(c.base + "/api/sounds", { method: "POST", headers: { Authorization: "Bearer " + c.app.ownerToken, "Content-Type": "audio/wav", "X-Filename": "fixture.wav", ...more }, body });
  const good = await send(wav); assert.equal(good.status, 201); const uploaded = await good.json(); assert.equal(uploaded.id, uploaded.file); assert.equal(uploaded.path, undefined);
  // A file with no type (WebKit) passes on its extension and signature; a wrong type or body does not.
  assert.equal((await send(wav, { "Content-Type": "application/octet-stream" })).status, 201);
  assert.equal((await send(Buffer.from("not a sound at all, just text"), { "Content-Type": "application/octet-stream" })).status, 415);
  assert.equal((await send(wav, { "Content-Type": "text/plain" })).status, 415);
  assert.equal((await send(wav, { "X-Filename": "../fixture.wav" })).status, 415);
  assert.equal((await send(Buffer.alloc(10 * 1024 * 1024 + 1))).status, 413);
  const chunked = await fetch(c.base + "/api/sounds", { method: "POST", headers: { Authorization: "Bearer " + c.app.ownerToken, "Content-Type": "audio/wav", "X-Filename": "fixture.wav" }, body: (async function* () { yield Buffer.alloc(6 * 1024 * 1024); yield Buffer.alloc(5 * 1024 * 1024); })(), duplex: "half" }); assert.equal(chunked.status, 413);
  assert.equal((await fs.readdir(path.join(c.directory, "sounds"))).length, 2, "the two accepted uploads, nothing else");
});
test("a playing sound stops once no saved key plays it", async t => {
  const c = await setup(t), id = "a1b2c3d4e5f6a1b2c3d4e5f6", deck = c.decks.get("media");
  deck.pages[0].keys.push({ id: "song", label: "Song", action: { type: "sound", file: id, mode: "loop" } });
  assert.equal((await c.api("/api/decks", deck)).status, 200);
  c.app.helperMessage({ type: "sound-state", id, playing: true });
  assert.equal((await c.api("/api/decks", deck)).status, 200);
  assert(!c.events.some(e => e.type === "sound-stop"), "its key still plays it");
  deck.pages[0].keys = deck.pages[0].keys.filter(k => k.id !== "song");
  assert.equal((await c.api("/api/decks", deck)).status, 200);
  assert.deepEqual(c.events.filter(e => e.type === "sound-stop"), [{ type: "sound-stop", id }]);
});
