import "./support/reserved-ports.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { createPresetStore, openPresets, presetOutput } from "../runtime/presets.mjs";
import { ALLOWED_KEYS, BUILT_INS, validatePreset, validateTarget } from "../runtime/web/preset-model.mjs";
import { createCompanion } from "../runtime/bridge.mjs";
import { localIdentity } from "../runtime/identity.mjs";
import { openPairings } from "../runtime/pairings.mjs";
import { Session } from "../runtime/sdk/src/client.mjs";

async function barrier(session) {
 const at=Date.now();await new Promise((resolve,reject)=>{
  const socket=session.socket,timer=setTimeout(()=>{socket.removeEventListener('message',read);reject(Error('No test pong'));},2000);
  function read(event){let f;try{f=JSON.parse(String(event.data));}catch{return;}if(f.type==='pong'&&f.at===at){clearTimeout(timer);socket.removeEventListener('message',read);resolve();}}
  socket.addEventListener('message',read);session.send({type:'ping',at});
 });
}

let nextPort = 47400;
const preset = (id = "arrows") => structuredClone(BUILT_INS.find((p) => p.id === id));
const buttons = (...down) => Array.from({ length: 16 }, (_, i) => down.includes(i) ? 1 : 0);
const input = (axes = [0, 0, 0, 0], ...down) => ({ axes, buttons: buttons(...down) });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check) {
  for (let i = 0; i < 100; i++) { if (check()) return; await pause(10); }
  assert.fail("Expected input did not arrive.");
}
async function directory(t) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "cp-presets-"));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  return folder;
}
async function setup(t, options = {}) {
  const events = [], store = options.presets || createPresetStore();
  const app = createCompanion({ port: nextPort++, tlsPort: nextPort++, host: "127.0.0.1", asset: async () => Buffer.from("test"), startHelper: false, onEvent: (e) => events.push(e), presets: store, ...options });
  const address = await app.listen(), base = `http://127.0.0.1:${address.port}`;
  const token = new URLSearchParams(new URL(address.joinURL).hash.slice(1)).get("token");
  t.after(() => app.close());
  const action = async (body, authority = app.ownerToken) => {
    const response = await fetch(base + "/api/action", { method: "POST", headers: { Authorization: "Bearer " + authority, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: response.status, ...await response.json() };
  };
  async function phone(secure = false) {
    const Socket = secure ? class extends WebSocket { constructor(url) { super(url, { ca: options.tls.cert }); } } : WebSocket;
    const session = new Session({ endpoint: `${secure ? "wss" : "ws"}://127.0.0.1:${secure ? address.tlsPort : address.port}/ws`, token, room: app.room, WebSocketImpl: Socket, reconnect: false });
    await session.connect();
    t.after(() => session.close());
    return session;
  }
  return { app, store, events, action, phone, address, base, token };
}
const system = (events, action) => events.filter((e) => e.type === "system" && e.action === action);

test("all built-ins ship the specified positional targets and shared left-stick directions", () => {
  for (const id of ["arrows", "wasd", "retro"]) {
    const p = preset(id);
    assert.deepEqual(p.sticks[0].directions, p.dpad);
    assert.equal(p.sticks[0].mode, "keys");
    assert.deepEqual(validatePreset(p), p);
    assert.equal(p.buttons[10], null);
    assert.equal(p.buttons[11], null);
  }
  const codes = (p) => p.buttons.map((t) => t?.code || (t ? "mouse" + t.button : null));
  assert.deepEqual(codes(preset("arrows")), ["Space", "Enter", "ControlLeft", "AltLeft", "KeyQ", "KeyE", null, null, "Escape", "Enter", null, null]);
  assert.deepEqual(codes(preset("wasd")), ["Space", "KeyE", "KeyR", "KeyF", "KeyQ", "ShiftLeft", "mouse1", "mouse0", "Tab", "Escape", null, null]);
  assert.deepEqual(codes(preset("retro")), ["KeyZ", "KeyX", "KeyA", "KeyS", "KeyQ", "KeyW", null, null, "ShiftRight", "Enter", null, null]);
  assert.equal(preset("wasd").sticks[1].mode, "mouse");
  assert.equal(preset("gamepad").kind, "gamepad");
});

test("validation rejects forbidden keys, malformed targets, hostile names and wrong counts", () => {
  for (const code of ALLOWED_KEYS) assert.deepEqual(validateTarget({ type: "key", code }), { type: "key", code });
  for (const code of ["Meta", "OSLeft", "Command", "Windows", "F21", "Numpad99", "KeyAA", "MediaPlayPause", "Shift"]) assert.throws(() => validateTarget({ type: "key", code }));
  for (const target of ["KeyA", {}, [], { type: "key", code: "KeyA", extra: true }, { type: "mouse", button: "0" }, { type: "mouse", button: -1 }, { type: "mouse", button: 3 }, { type: "mouse", button: 1.5 }]) assert.throws(() => validateTarget(target));
  for (const name of ["", " ", "A".repeat(41), "a\nb", "x" + String.fromCharCode(0x7f), "a" + String.fromCharCode(0x202e) + "b", "a" + String.fromCharCode(0x200b), String.fromCharCode(0xd800)]) assert.throws(() => validatePreset({ ...preset(), name }));
  for (const id of ["", "x".repeat(41), "../path", "__proto__", String.fromCharCode(0x202d)]) assert.throws(() => validatePreset({ ...preset(), id }));
  for (const edit of [p => p.buttons.pop(), p => p.dpad.push(null), p => p.sticks.pop(), p => p.sticks[0].directions.pop(), p => p.sticks[0].mode = "shell", p => p.extra = true, p => p.base = "other"]) {
    const p = preset(); edit(p); assert.throws(() => validatePreset(p));
  }
  const sparse = preset(); delete sparse.buttons[0]; assert.throws(() => validatePreset(sparse));
  assert.equal(validatePreset({ ...preset(), name: "Caf" + String.fromCharCode(0xe9) }).name.length, 4, "printable non-ASCII names are allowed");
});

test("custom presets persist atomically with names, defaults and remembered-phone choices", async t => {
  const folder = await directory(t), store = await openPresets(folder);
  const { id } = await store.action({ action: "preset-duplicate", id: "wasd" });
  const p = store.get(id); p.name = "My old game"; p.buttons[0] = { type: "key", code: "F12" };
  await store.action({ action: "preset-save", id, preset: p });
  await Promise.all([store.action({ action: "preset-default", id }), store.assign("remembered-phone", id)]);
  const reopened = await openPresets(folder);
  assert.deepEqual(reopened.get(id), p);
  assert.equal(reopened.forPhone("remembered-phone").id, id);
  assert.equal(reopened.forPhone("new-phone").id, id);
  assert.deepEqual(await fs.readdir(folder), ["profiles-2.json"], "one new file, no leftover temporary file");
  assert.equal((await fs.stat(path.join(folder, "profiles-2.json"))).mode & 0o777, 0o600);
  await reopened.action({ action: "preset-reset", id });
  assert.equal(reopened.get(id).name, "My old game");
  assert.deepEqual(reopened.get(id).buttons, preset("wasd").buttons);
  await reopened.action({ action: "preset-delete", id });
  // A phone that used a deleted profile goes back to the starter it was made from; new phones
  // return to the automatic start.
  assert.equal(reopened.forPhone("remembered-phone").id, "wasd");
  assert.equal(reopened.snapshot().defaultId, "gamepad");
  assert.equal(reopened.snapshot().defaultChosen, false);
  assert.equal(reopened.default(), null);
});

test("corrupt or invalid files fall back to built-ins, and failed writes do not claim success", async t => {
  const folder = await directory(t);
  for (const content of ["{broken", JSON.stringify({ version: 1, custom: [preset()], defaultId: "arrows", assignments: {} })]) {
    await fs.writeFile(path.join(folder, "presets.json"), content);
    const store = await openPresets(folder);
    assert.equal(store.snapshot().presets.length, 4);
    // The unreadable file is named and kept exactly where it is; nothing is saved until it is restored.
    assert.match(store.snapshot().warning, /Could not read presets\.json/);
    await assert.rejects(store.action({ action: "preset-duplicate", id: "arrows" }), /presets\.json/);
    assert.equal(await fs.readFile(path.join(folder, "presets.json"), "utf8"), content);
    assert.deepEqual(await fs.readdir(folder), ["presets.json"]);
  }
  let fail = true;
  const store = createPresetStore({ write: async () => { if (fail) throw new Error("disk full"); } });
  await assert.rejects(store.action({ action: "preset-duplicate", id: "arrows" }), /disk full/);
  assert.equal(store.snapshot().presets.length, 4);
  fail = false;
  await store.action({ action: "preset-duplicate", id: "arrows" });
  assert.equal(store.snapshot().presets.length, 5, "a failed write does not poison later saves");
});

test("legacy arrows and wasd IDs resolve to new built-ins and survive persistence", async t => {
  const folder = await directory(t), store = await openPresets(folder);
  for (const mode of ["arrows", "wasd"]) {
    assert.deepEqual(store.resolve({ mode }), preset(mode));
    await store.assign(mode + "-phone", mode);
  }
  const reopened = await openPresets(folder);
  assert.equal(reopened.forPhone("arrows-phone").name, "Arrows and Space");
  assert.equal(reopened.forPhone("wasd-phone").name, "WASD and mouse");
});

test("built-ins cannot be changed, imports are validated together and never overwrite IDs", async () => {
  const store = createPresetStore();
  for (const action of ["preset-save", "preset-reset", "preset-delete"]) await assert.rejects(store.action({ action, id: "arrows", preset: preset() }), /Save a starter as a new profile/);
  const before = store.snapshot();
  await assert.rejects(store.action({ action: "preset-import", data: { version: 1, presets: [preset(), { ...preset(), buttons: [] }] } }));
  assert.deepEqual(store.snapshot(), before);
  const imported = await store.action({ action: "preset-import", data: { version: 1, presets: [preset(), preset()] } });
  assert.equal(imported.count, 2);
  assert.equal(new Set(store.snapshot().presets.map(p => p.id)).size, 6);
  await assert.rejects(store.action({ action: "preset-import", data: { version: 1, presets: Array(129).fill(preset()) } }));
  await assert.rejects(store.action({ action: "preset-default", id: "missing" }));
  const copy = store.get(imported.id); copy.buttons[0] = null;
  assert.notEqual(store.get(imported.id).buttons[0], null, "readers cannot mutate the stored preset");
});

test("D-pad and sticks combine keys, off ignores directions, and mouse uses acceleration and permission", () => {
  const p = preset();
  let out = presetOutput(p, [0, -1, 0, 0], buttons(12, 0), false);
  assert.deepEqual([...out.keys].sort(), ["ArrowUp", "Space"]);
  assert(presetOutput(p, [0, 0, 0, 0], buttons(12), false).keys.has("ArrowUp"));
  p.sticks[1] = { mode: "keys", directions: ["KeyI", "KeyK", "KeyJ", "KeyL"].map(code => ({ type: "key", code })) };
  out = presetOutput(p, [0, 0, 1, -1], buttons(), false);
  assert.deepEqual([...out.keys].sort(), ["KeyI", "KeyL"]);
  p.sticks[1].mode = "off";
  assert.equal(presetOutput(p, [0, 0, 1, -1], buttons(), false).keys.size, 0);
  const wasd = preset("wasd");
  out = presetOutput(wasd, [0, 0, 1, 0], buttons(6, 7), false);
  assert.equal(out.mouse.size, 0); assert.deepEqual(out.movement, [0, 0]);
  out = presetOutput(wasd, [0, 0, 1, 0], buttons(6, 7), true, 20);
  assert.deepEqual([...out.mouse], [1, 0]); assert.deepEqual(out.movement, [18, 0]);
  assert(presetOutput(wasd, [0, 0, 0.5, 0], buttons(), true, 20).movement[0] < 9);
  assert.deepEqual(presetOutput(wasd, [0, 0, 0.1, 0], buttons(), true).movement, [0, 0]);
  assert.equal(presetOutput(wasd, [0, 0, 1, 0], buttons(), true, 10).movement[0] * 2, out.movement[0]);
  assert.equal(presetOutput(wasd, [0, 0, 1, 1], buttons(), true, 10000).movement[0] < 46, true);
});

test("bridge delivers down/up, shared directions, releases on switch and disconnect, and names the preset", async t => {
  const c = await setup(t), phone = await c.phone(), views = [];
  phone.on("view", frame => views.push(frame.view));
  c.app.helperMessage({ type: "system-permission", enabled: true });
  assert.equal((await c.action({ action: "mode", playerId: phone.playerId, mode: "arrows" })).status, 200);
  phone.input(input([0, -1, 0, 0], 12, 0), true);
  await until(() => system(c.events, "key").some(e => e.key === "Space" && e.down));
  assert.equal(system(c.events, "key").filter(e => e.key === "ArrowUp" && e.down).length, 1);
  phone.input(input([0, 0, 0, 0], 12), true);
  await until(() => system(c.events, "key").some(e => e.key === "Space" && !e.down));
  assert(!system(c.events, "key").some(e => e.key === "ArrowUp" && !e.down));
  await c.action({ action: "mode", playerId: phone.playerId, mode: "wasd" });
  assert(system(c.events, "key").some(e => e.key === "ArrowUp" && !e.down));
  phone.input(input([1, 0, 0, 0]), true);
  await until(() => system(c.events, "key").some(e => e.key === "KeyD" && e.down));
  phone.close();
  await until(() => system(c.events, "key").some(e => e.key === "KeyD" && !e.down));
  assert(views.some(v => /encrypted direct connection/.test(v.hint)));
});

test("two phones sharing a key do not release each other's input", async t => {
  const c = await setup(t), a = await c.phone(), b = await c.phone();
  c.app.helperMessage({ type: "system-permission", enabled: true });
  for (const phone of [a, b]) { await c.action({ action: "mode", playerId: phone.playerId, mode: "arrows" }); phone.input(input([0, 0, 0, 0], 0), true); }
  await until(() => c.app.seats.get(b.playerId).profileKeys?.has("Space"));
  const count = c.events.length;
  await c.action({ action: "mode", playerId: a.playerId, mode: "gamepad" });
  assert(!system(c.events.slice(count), "key").some(e => e.key === "Space" && !e.down));
  assert(!system(c.events.slice(count), "release").length);
  b.close();
  await until(() => system(c.events.slice(count), "key").some(e => e.key === "Space" && !e.down));
});

test("a phone cannot select, edit or bypass its preset to send an unmapped key", async t => {
  const c = await setup(t), phone = await c.phone();
  c.app.helperMessage({ type: "system-permission", enabled: true });
  await c.action({ action: "mode", playerId: phone.playerId, mode: "arrows" });
  const errors=[];phone.on("error",e=>errors.push(e));
  for (const [event, payload] of [["system", { action: "key", key: "KeyZ", down: true }], ["mode", { mode: "wasd" }], ["preset-save", preset()]]) phone.event(event, payload);
  await barrier(phone);assert.deepEqual(errors,[]);
  assert.equal((await c.action({ action: "preset-duplicate", id: "wasd" }, phone.token)).status, 403);
  assert.equal((await c.action({ action: "mode", playerId: phone.playerId, mode: "unknown" })).status, 400);
  const invalid = preset(); invalid.id = "x"; invalid.buttons[0] = { type: "key", code: "KeyAA" };
  assert.equal((await c.action({ action: "preset-import", data: { version: 1, presets: [invalid] } })).status, 400);
  assert.equal(c.app.seats.get(phone.playerId).profile.presetId, "arrows");
  assert(!system(c.events, "key").some(e => e.key === "KeyZ"));
});

test("browser mouse targets are ignored; encrypted approved phones move continuously and release clicks", async t => {
  const folder = await directory(t), tls = await localIdentity(folder);
  const c = await setup(t, { tls }), browser = await c.phone(), phone = await c.phone(true);
  c.app.helperMessage({ type: "system-permission", enabled: true });
  for (const p of [browser, phone]) await c.action({ action: "mode", playerId: p.playerId, mode: "wasd" });
  browser.input(input([0, 0, 1, 0], 6, 7), true);
  phone.input(input([0, 0, 1, 0], 6, 7), true);
  await pause(60);
  assert(system(c.events, "move").length > 0, "choosing a layout approves the encrypted phone mouse");
  assert.equal(c.app.seats.get(browser.playerId).profileMouse.size, 0);
  assert.equal((await c.action({ action: "allow-system", playerId: browser.playerId, enabled: true })).status, 409);
  assert.equal((await c.action({ action: "allow-system", playerId: browser.playerId, enabled: true, preset: true })).status, 409);
  assert.equal((await c.action({ action: "allow-system", playerId: phone.playerId, enabled: true, preset: true })).status, 200);
  phone.input(input([0, 0, 1, 0], 6, 7), true);
  await until(() => system(c.events, "move").length >= 3);
  assert(system(c.events, "click").some(e => e.button === 0 && e.down));
  assert(system(c.events, "click").some(e => e.button === 1 && e.down));
  await c.action({ action: "allow-system", playerId: phone.playerId, enabled: false, preset: true });
  assert(system(c.events, "click").some(e => e.button === 0 && !e.down));
  const count = system(c.events, "move").length;
  await pause(50);
  assert.equal(system(c.events, "move").length, count);
  phone.close();
  await until(() => !c.app.seats.get(phone.playerId).ws);
  assert.equal(c.app.seats.get(phone.playerId).systemAllowed, false);
  assert.equal(c.app.seats.get(phone.playerId).presetMouseAllowed, false);
});

test("custom right-stick keys, middle click, edits, deletion and default approval go through the owner API", async t => {
  const folder = await directory(t), tls = await localIdentity(folder);
  const c = await setup(t, { tls, platform: "win32" }), created = await c.action({ action: "preset-duplicate", id: "arrows" });
  const p = c.store.get(created.id);
  p.name = "Custom controls";
  p.sticks[1] = { mode: "keys", directions: [null, null, null, { type: "key", code: "F12" }] };
  p.buttons[2] = { type: "mouse", button: 2 };
  assert.equal((await c.action({ action: "preset-save", id: p.id, preset: p })).status, 200);
  await c.action({ action: "preset-default", id: p.id });
  const phone = await c.phone(true), seat = c.app.seats.get(phone.playerId);
  assert.equal(seat.profile.presetId, p.id);
  assert.equal(seat.gameKeysAllowed, true);
  c.app.helperMessage({ type: "system-permission", enabled: true });
  await c.action({ action: "allow-system", playerId: phone.playerId, enabled: true, preset: true });
  phone.input(input([0, 0, 1, 0], 2), true);
  await until(() => system(c.events, "key").some(e => e.key === "F12" && e.down));
  assert(system(c.events, "click").some(e => e.button === 2 && e.down));
  p.sticks[1].mode = "off";
  await c.action({ action: "preset-save", id: p.id, preset: p });
  assert(system(c.events, "key").some(e => e.key === "F12" && !e.down));
  assert(system(c.events, "click").some(e => e.button === 2 && !e.down));
  await c.action({ action: "preset-delete", id: p.id });
  // Its phones go back to the starter it was made from.
  assert.equal(seat.profile.presetId, "arrows");
  assert.equal(c.store.snapshot().defaultId, "gamepad");
  assert.equal(c.store.default(), null);
});

test("saved pairing choices survive a new bridge without restoring mouse permission", async t => {
  const folder = await directory(t), tls = await localIdentity(folder), pairings = await openPairings(folder), store = await openPresets(folder);
  const pairing = pairings.create({ device: "presets-test-phone" });
  await pairings.flush();
  await store.assign(pairing.id, "retro");
  const reopened = await openPresets(folder), c = await setup(t, { tls, pairings, presets: reopened });
  const ws = new WebSocket(`wss://127.0.0.1:${c.address.tlsPort}/ws`, { ca: tls.cert });
  t.after(() => ws.terminate());
  const welcome = new Promise((resolve, reject) => {
    ws.on("error", reject);
    ws.on("message", raw => { const f = JSON.parse(raw); if (f.type === "welcome") resolve(f); });
  });
  ws.on("open", () => ws.send(JSON.stringify({ v: 1, type: "hello", role: "player", pairing })));
  const frame = await welcome, seat = c.app.seats.get(frame.playerId);
  assert.equal(seat.profile.presetId, "retro");
  assert.equal(seat.gameKeysAllowed, true);
  assert.equal(seat.systemAllowed, false);
  assert.equal(seat.presetMouseAllowed, false);
  assert.equal((await c.action({ action: "mode", playerId: seat.id, mode: "wasd" })).status, 200);
  assert.equal((await openPresets(folder)).forPhone(pairing.id).id, "wasd");
  await pairings.flush();
});

test("held keys wait for native permission, receive heartbeats, and release on permission loss", async t => {
  const c = await setup(t), phone = await c.phone();
  await c.action({ action: "mode", playerId: phone.playerId, mode: "retro" });
  phone.input(input([0, 0, 0, 0], 0), true);
  await until(() => !c.app.seats.get(phone.playerId).neutral);
  assert.equal(system(c.events, "key").length, 0);
  c.app.helperMessage({ type: "system-permission", enabled: true });
  assert(system(c.events, "key").some(e => e.key === "KeyZ" && e.down));
  await until(() => c.events.some(e => e.type === "system-heartbeat"));
  c.app.helperMessage({ type: "system-permission", enabled: false });
  assert(system(c.events, "key").some(e => e.key === "KeyZ" && !e.down));
  assert.equal(c.app.seats.get(phone.playerId).gameKeysAllowed, true, "OS permission loss retains the owner layout");
});

test("stale input releases mouse buttons and stops pointer movement", async t => {
  const folder = await directory(t), tls = await localIdentity(folder);
  let now = 10000;
  const c = await setup(t, { tls, clock: () => now }), phone = await c.phone(true);
  await c.action({ action: "mode", playerId: phone.playerId, mode: "wasd" });
  await c.action({ action: "allow-system", playerId: phone.playerId, enabled: true, preset: true });
  c.app.helperMessage({ type: "system-permission", enabled: true });
  phone.input(input([0, 0, 1, 0], 7), true);
  await until(() => system(c.events, "click").some(e => e.down));
  now += 16;
  await until(() => system(c.events, "move").length > 0);
  now += 1100;
  // Stop the test client's normal keepalive without closing the seat yet.
  phone.socket.send = () => {};
  await until(() => c.app.seats.get(phone.playerId).neutral);
  assert(system(c.events, "click").some(e => e.button === 0 && !e.down));
  const count = system(c.events, "move").length;
  await pause(40);
  assert.equal(system(c.events, "move").length, count);
});


test("macOS presets press the middle button as a middle click", async t => {
  const folder = await directory(t), tls = await localIdentity(folder);
  const c = await setup(t, { tls, platform: "darwin" });
  const { id } = await c.action({ action: "preset-duplicate", id: "arrows" });
  const p = c.store.get(id); p.buttons[0] = { type: "mouse", button: 2 };
  await c.action({ action: "preset-save", id, preset: p });
  const phone = await c.phone(true);
  await c.action({ action: "mode", playerId: phone.playerId, presetId: id });
  await c.action({ action: "allow-system", playerId: phone.playerId, enabled: true, preset: true });
  c.app.helperMessage({ type: "system-permission", enabled: true });
  phone.input(input([0, 0, 0, 0], 0, 1), true);
  await until(() => system(c.events, "click").some(e => e.button === 2 && e.down));
  const state = await (await fetch(c.base + "/api/status", { headers: { Authorization: "Bearer " + c.app.ownerToken } })).json();
  assert.deepEqual(state.presets.mouseButtons, [0, 1, 2]);
});

test("an unreadable profile file is kept where it is, named, and never saved over", async t => {
  // The new file, from a newer version or damaged: it is not renamed, replaced or migrated over.
  const folder = await directory(t);
  await fs.writeFile(path.join(folder, "profiles-2.json"), "{from a newer version");
  const store = await openPresets(folder);
  assert.match(store.snapshot().warning, /Could not read profiles-2\.json/);
  await assert.rejects(store.action({ action: "preset-duplicate", id: "arrows" }), /profiles-2\.json/);
  assert.deepEqual(await fs.readdir(folder), ["profiles-2.json"]);
  assert.equal(await fs.readFile(path.join(folder, "profiles-2.json"), "utf8"), "{from a newer version");
  // The same for a file 1.12.0 wrote that cannot be read: it stays, and nothing is written.
  const old = await directory(t);
  await fs.writeFile(path.join(old, "presets.json"), "{damaged");
  const legacy = await openPresets(old);
  assert.match(legacy.snapshot().warning, /Could not read presets\.json/);
  await assert.rejects(legacy.action({ action: "preset-duplicate", id: "arrows" }), /presets\.json/);
  assert.deepEqual(await fs.readdir(old), ["presets.json"]);
});

test("preset mouse approval cannot type, send raw controls or switch to desktop mode", async t => {
  const folder = await directory(t), tls = await localIdentity(folder);
  const c = await setup(t, { tls }), phone = await c.phone(true), errors = [];
  phone.on("error", error => errors.push(error));
  await c.action({ action: "mode", playerId: phone.playerId, mode: "wasd" });
  await c.action({ action: "allow-system", playerId: phone.playerId, enabled: true, preset: true });
  c.app.helperMessage({ type: "system-permission", enabled: true });
  const seat = c.app.seats.get(phone.playerId);
  assert.equal(seat.presetMouseAllowed, true);
  assert.equal(seat.systemAllowed, false);
  assert.equal(seat.systemRequested, false);
  const status = await (await fetch(c.base + "/api/status", { headers: { Authorization: "Bearer " + c.app.ownerToken } })).json();
  assert.equal(status.room.players[0].presetMouseAllowed, true);
  assert.equal(status.room.players[0].systemAllowed, false);
  phone.input(input([0, -1, 0, 0], 7), true);
  await until(() => system(c.events, "click").some(e => e.button === 0 && e.down));
  assert(system(c.events, "key").some(e => e.key === "KeyW" && e.down));
  const before = c.events.length;
  const attempts = [
    ["system", { action: "text", text: "must not be typed" }],
    ...["Escape", "Backspace", "MediaPlayPause", "VolumeUp"].map(key => ["system", { action: "key", key, down: true }]),
    ["system", { action: "click", button: 1, down: true }],
    ["system", { action: "move", x: 12, y: 34 }],
    ["system", { action: "scroll", x: 1, y: 1 }],
    ["system", { action: "release" }],
    ["desktop-mode", { enabled: true }],
    ["desktop-mode", { enabled: false }],
  ];
  for (const [event, payload] of attempts) phone.event(event, payload);
  await barrier(phone);assert.equal(errors.length,1,"Only the explicit request for separate Mouse & keys approval is refused, once");
  assert(errors.every(e => e.code === "system_not_authorized"));
  assert.equal(c.events.slice(before).filter(e => e.type === "system").length, 0);
  assert.equal(seat.systemRequested, false);
  assert(seat.profileKeys.has("KeyW"));
  assert(seat.profileMouse.has(0));

  // Only an explicit desktop approval opens that separate path.
  await c.action({ action: "allow-system", playerId: phone.playerId, enabled: true });
  phone.event("system", { action: "text", text: "approved" });
  phone.event("system", { action: "key", key: "MediaPlayPause", down: true });
  await until(() => system(c.events, "text").some(e => e.text === "approved"));
  assert(system(c.events, "key").some(e => e.key === "MediaPlayPause" && e.down));
  await c.action({ action: "allow-system", playerId: phone.playerId, enabled: false });
  assert.equal(seat.systemAllowed, false);
  assert.equal(seat.presetMouseAllowed, true, "revoking desktop approval leaves the separate preset grant");
  phone.event("system", { action: "text", text: "revoked" });
  await barrier(phone);assert.equal(errors.length,1,"A retired control is silent and cannot type");
  assert(!system(c.events, "text").some(e => e.text === "revoked"));
  c.app.helperMessage({ type: "system-reset", enabled: false, reason: "permission" });
  c.app.helperMessage({ type: "system-permission", enabled: false });
  assert.equal(seat.presetMouseAllowed, true, "OS permission loss retains the owner approval");
});

test("desktop approval stays separate; the owner layout still works after reconnect", async t => {
  const folder = await directory(t), tls = await localIdentity(folder);
  const c = await setup(t, { tls }), phone = await c.phone(true);
  await c.action({ action: "allow-system", playerId: phone.playerId, enabled: true });
  await c.action({ action: "mode", playerId: phone.playerId, mode: "wasd" });
  c.app.helperMessage({ type: "system-permission", enabled: true });
  const seat = c.app.seats.get(phone.playerId);
  assert.equal(seat.systemAllowed, true);
  assert.equal(seat.presetMouseAllowed, false);
  phone.input(input([0, -1, 0, 0], 7), true);
  await until(() => seat.profileKeys?.has("KeyW"));
  assert(system(c.events, "click").some(e=>e.down), "choosing the layout approves its clicks");
  await c.action({ action: "allow-system", playerId: phone.playerId, enabled: true, preset: true });
  class SecureSocket extends WebSocket { constructor(url) { super(url, { ca: tls.cert }); } }
  const resumed = new Session({ endpoint: `wss://127.0.0.1:${c.address.tlsPort}/ws`, room: c.app.room, token: c.token, resume: phone.resume, WebSocketImpl: SecureSocket, reconnect: false });
  t.after(() => resumed.close());
  await resumed.connect();
  assert.equal(resumed.playerId, phone.playerId);
  assert.equal(seat.systemAllowed, false);
  assert.equal(seat.presetMouseAllowed, false);
  assert.equal(seat.systemRequested, false);
});

test("helper resets discard old holds; fresh shared preset input resumes once", async t => {
  const folder = await directory(t), tls = await localIdentity(folder);
  const c = await setup(t, { tls }), a = await c.phone(true), b = await c.phone();
  for (const phone of [a, b]) await c.action({ action: "mode", playerId: phone.playerId, mode: "wasd" });
  await c.action({ action: "allow-system", playerId: a.playerId, enabled: true, preset: true });
  c.app.helperMessage({ type: "system-permission", enabled: true });
  for (const phone of [a, b]) phone.input(input([0, -1, 0, 0], 7), true);
  await until(() => c.app.seats.get(b.playerId).profileKeys?.has("KeyW"));
  for (let i = 0; i < 2; i++) {
    const before = c.events.length;
    c.app.helperMessage({ type: "system-reset", enabled: true, reason: "watchdog" });
    assert.deepEqual(system(c.events.slice(before), "key"), []);
    assert.deepEqual(system(c.events.slice(before), "click"), []);
    for (const phone of [a, b]) phone.input(input([0, -1, 0, 0], 7), true);
    await until(() => c.app.seats.get(b.playerId).profileKeys?.has("KeyW"));
    assert.equal(system(c.events.slice(before), "key").filter(e => e.down).length, 1);
    assert.equal(system(c.events.slice(before), "click").filter(e => e.down).length, 1);
    const restored = c.events.length;
    c.app.helperMessage({ type: "system-permission", enabled: true });
    assert.equal(c.events.slice(restored).filter(e => e.type === "system").length, 0, "permission refresh does not release or double-press held input");
  }
  const startup = c.events.length;
  c.app.helperMessage({ type: "system-reset", enabled: false, reason: "startup" });
  assert.equal(c.events.slice(startup).filter(e => e.type === "system").length, 0);
  c.app.helperMessage({ type: "system-permission", enabled: true });
  assert.equal(system(c.events.slice(startup), "key").length, 0, "permission recovery cannot replay old input");
  for (const phone of [a, b]) phone.input(input([0, -1, 0, 0], 7), true);
  await until(() => c.app.seats.get(b.playerId).profileKeys?.has("KeyW"));
  assert.equal(system(c.events.slice(startup), "key").filter(e => e.key === "KeyW" && e.down).length, 1);
  assert.equal(system(c.events.slice(startup), "click").filter(e => e.button === 0 && e.down).length, 1);
  const before = c.events.length;
  a.input(input(), true);
  await until(() => system(c.events.slice(before), "click").some(e => !e.down));
  assert(!system(c.events.slice(before), "key").some(e => !e.down));
  b.input(input(), true);
  await until(() => system(c.events.slice(before), "key").some(e => e.key === "KeyW" && !e.down));
  const released = c.events.length;
  c.app.helperMessage({ type: "system-reset", enabled: true, reason: "release" });
  assert.equal(c.events.slice(released).filter(e => e.type === "system").length, 0, "acknowledging an empty release does not create a reset loop");
});

test("helper resets do not restore stale, disconnected or revoked preset input", async t => {
  let now = 10000;
  const c = await setup(t, { clock: () => now }), phone = await c.phone();
  await c.action({ action: "mode", playerId: phone.playerId, mode: "wasd" });
  c.app.helperMessage({ type: "system-permission", enabled: true });
  phone.input(input([0, -1, 0, 0]), true);
  const seat = c.app.seats.get(phone.playerId);
  await until(() => seat.profileKeys?.has("KeyW"));
  phone.socket.send = () => {};
  now += 1100;
  let before = c.events.length;
  c.app.helperMessage({ type: "system-reset", enabled: true, reason: "watchdog" });
  assert.equal(system(c.events.slice(before), "key").length, 0);
  assert.equal(seat.profileKeys.size, 0);
  phone.close();
  await until(() => !seat.ws);
  before = c.events.length;
  c.app.helperMessage({ type: "system-reset", enabled: true, reason: "watchdog" });
  assert.equal(system(c.events.slice(before), "key").length, 0);

  const live = await c.phone();
  await c.action({ action: "mode", playerId: live.playerId, mode: "wasd" });
  live.input(input([0, -1, 0, 0]), true);
  await until(() => c.app.seats.get(live.playerId).profileKeys?.has("KeyW"));
  before = c.events.length;
  c.app.helperMessage({ type: "system-reset", enabled: false, reason: "permission" });
  assert.equal(system(c.events.slice(before), "key").length, 0);
  c.app.helperMessage({ type: "system-permission", enabled: false });
  c.app.helperMessage({ type: "system-permission", enabled: true });
  c.app.helperMessage({ type: "system-reset", enabled: true, reason: "watchdog" });
  assert(!system(c.events.slice(before), "key").some(e => e.down));
  assert.equal(c.app.seats.get(live.playerId).gameKeysAllowed, true, "the layout survives OS permission recovery");
});

test("helper startup restores desktop grants and waits for fresh input after permission returns", async t => {
  const folder = await directory(t), tls = await localIdentity(folder);
  const c = await setup(t, { tls }), phone = await c.phone(true);
  await c.action({ action: "allow-system", playerId: phone.playerId, enabled: true });
  c.app.helperMessage({ type: "system-permission", enabled: true });
  phone.event("system", { action: "key", key: "Enter", down: true });
  phone.event("system", { action: "click", button: 1, down: true });
  await until(() => system(c.events, "click").some(e => e.down));
  let before = c.events.length;
  c.app.helperMessage({ type: "system-reset", enabled: true, reason: "watchdog" });
  assert.equal(system(c.events.slice(before), "key").length, 0);
  assert.equal(system(c.events.slice(before), "click").length, 0);
  before = c.events.length;
  c.app.helperMessage({ type: "system-reset", enabled: true, reason: "shutdown" });
  assert.equal(c.events.slice(before).filter(e => e.type === "system").length, 0);
  c.app.helperMessage({ type: "system-reset", enabled: false, reason: "startup" });
  assert(c.events.slice(before).some(e => e.type === "system-permission" && e.enabled));
  assert.equal(c.events.slice(before).filter(e => e.type === "system").length, 0);
  c.app.helperMessage({ type: "system-permission", enabled: true });
  assert.equal(system(c.events.slice(before), "key").length, 0);
  phone.event("system", { action: "key", key: "Enter", down: true });
  phone.event("system", { action: "click", button: 1, down: true });
  await until(() => system(c.events.slice(before), "click").some(e => e.down));
  assert(system(c.events.slice(before), "key").some(e => e.key === "Enter" && e.down));
  assert(system(c.events.slice(before), "click").some(e => e.button === 1 && e.down));
  phone.event("system", { action: "key", key: "Enter", down: false });
  phone.event("system", { action: "click", button: 1, down: false });
  await until(() => system(c.events.slice(before), "click").some(e => !e.down));
  assert(system(c.events.slice(before), "key").some(e => e.key === "Enter" && !e.down));
});
