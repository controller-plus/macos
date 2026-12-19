import "./support/reserved-ports.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { createCompanion } from "../runtime/bridge.mjs";
import { memoryPhoneSettings } from "../runtime/phone-settings.mjs";
import { openPairings } from "../runtime/pairings.mjs";

// "Ask before new phones join": a phone that scans the code cannot press anything on this computer
// until the owner lets it in, wherever it joins from.
let port = 47890;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, label = "condition") { for (let i = 0; i < 200; i++) { if (await check()) return; await pause(10); } assert.fail("Timed out: " + label); }
async function setup(t, { ask = true, remote = null } = {}) {
  const events = [], pairings = await openPairings(null);
  const app = createCompanion({ port: port++, host: "127.0.0.1", pairings, asset: async () => Buffer.from("test"), startHelper: false, onEvent: (e) => events.push(e), phoneSettings: memoryPhoneSettings({ askNewPhones: ask }), ...(remote ? { remote } : {}) });
  const address = await app.listen(), base = `http://127.0.0.1:${address.port}`;
  const token = new URLSearchParams(new URL(address.joinURL).hash.slice(1)).get("token");
  const sockets = [];
  t.after(async () => { for (const s of sockets) s.terminate(); await app.close(); });
  const owner = { Authorization: "Bearer " + app.ownerToken };
  const api = async (body) => { const r = await fetch(base + "/api/action", { method: "POST", headers: { ...owner, "Content-Type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
  const status = async () => (await fetch(base + "/api/status", { headers: owner })).json();
  async function phone(name = "Phone") {
    const frames = [], ws = new WebSocket(`ws://127.0.0.1:${address.port}/ws`); sockets.push(ws);
    ws.on("message", (d) => frames.push(JSON.parse(d))); ws.on("error", () => {});
    await new Promise((r) => ws.once("open", r));
    ws.send(JSON.stringify({ v: 1, type: "hello", role: "player", name, room: app.room, token }));
    await until(() => frames.some((f) => f.type === "welcome"), "welcome");
    let seq = 0;
    const press = (on) => ws.send(JSON.stringify({ v: 1, type: "input", seq: ++seq, axes: [0, 0, 0, 0], buttons: [on ? 1 : 0, ...Array(15).fill(0)] }));
    return { ws, frames, id: frames.find((f) => f.type === "welcome").playerId, press };
  }
  return { app, events, api, status, phone, token, pairings };
}

test("a new phone waits for the owner: nothing it presses reaches the computer until it is let in", async (t) => {
  const c = await setup(t), p = await c.phone("Stranger");
  const seat = () => c.status().then((s) => s.room.players.find((x) => x.id === p.id));
  assert.equal((await seat()).approved, false);
  assert.equal((await c.status()).askNewPhones, true);
  await until(() => p.frames.some((f) => f.type === "view" && /to let you in/.test(f.view.hint || "")), "the phone is told it is waiting");
  p.press(true); await pause(60); p.press(false); await pause(60);
  assert.ok(!c.events.some((e) => e.type === "input"), "no gamepad input from a waiting phone");
  assert.equal((await c.api({ action: "let-in", playerId: p.id })).status, 200);
  assert.equal((await seat()).approved, true);
  p.press(true);
  await until(() => c.events.some((e) => e.type === "input" && e.buttons?.[0] === 1), "input after the owner lets it in");
});

test("without asking (the companion's default), a phone plays at once; the owner can switch it", async (t) => {
  const c = await setup(t, { ask: false }), p = await c.phone();
  assert.equal((await c.status()).room.players[0].approved, true);
  p.press(true);
  await until(() => c.events.some((e) => e.type === "input" && e.buttons?.[0] === 1), "input at once");
  assert.equal((await c.api({ action: "ask-new-phones", enabled: true })).status, 200);
  assert.equal((await c.status()).askNewPhones, true);
  assert.equal((await c.api({ action: "ask-new-phones", enabled: "yes" })).status, 400);
  const next = await c.phone("Second");
  assert.equal((await c.status()).room.players.find((x) => x.id === next.id).approved, false, "the next new phone waits");
  assert.equal((await c.status()).room.players.find((x) => x.id === p.id).approved, true, "a phone already in stays in");
});

test("a waiting phone's events do nothing, and it is not remembered before it is let in", async (t) => {
  const c = await setup(t), p = await c.phone();
  c.app.helperMessage({ type: "system-permission", enabled: true });
  p.ws.send(JSON.stringify({ v: 1, type: "event", event: "system", payload: { action: "key", key: "Enter", down: true } }));
  p.ws.send(JSON.stringify({ v: 1, type: "event", event: "desktop-mode", payload: { enabled: true } }));
  await pause(80);
  assert.ok(!c.events.some((e) => e.type === "system"), "no keys from a waiting phone");
  assert.equal((await c.status()).room.players[0].systemRequested, false, "it cannot even ask for mouse and keyboard");
});

test("a phone from another network waits for the owner like any new phone", async (t) => {
  let handlers;
  const remote = (h) => { handlers = h; return { start() {}, close() {}, status: () => ({ state: "ready" }), view() {}, feedback() {}, remove() {}, rotate() {} }; };
  const c = await setup(t, { ask: true, remote });
  handlers.join("ROOM:p9", "Away phone", { pairing: null, app: null });
  const seat = [...c.app.seats.values()].find((s) => s.remoteId);
  assert.equal(seat.approved, false);
  handlers.input("ROOM:p9", { axes: [0, 0, 0, 0], buttons: [1, ...Array(15).fill(0)] });
  await pause(60);
  assert.ok(!c.events.some((e) => e.type === "input"), "nothing from a waiting phone on another network");
  // A paired phone (it proved its pairing to the relay) comes straight back.
  handlers.join("ROOM:p10", "Paired phone", { pairing: "pairing-1", app: null });
  assert.equal([...c.app.seats.values()].find((s) => s.remoteId === "ROOM:p10"), undefined, "an adapter's unknown pairing id is not proof of current approval");
  const pairing = c.pairings.create({ device: "remembered-relay-phone" });
  handlers.join("ROOM:p10", "Paired phone", { pairing: pairing.id, app: null });
  assert.equal([...c.app.seats.values()].find((s) => s.remoteId === "ROOM:p10").approved, true);
});

test("codes carry 128-bit secrets (22 characters), which every client accepts", async (t) => {
  const c = await setup(t);
  assert.equal(c.token.length, 22);
  assert.match(c.token, /^[A-Za-z0-9_-]{22}$/);
});

test("an app that asks to be remembered is paired only after the owner lets it in", async (t) => {
  const fs = await import("node:fs/promises"), os = await import("node:os"), path = await import("node:path");
  const { localIdentity } = await import("../runtime/identity.mjs");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "let-in-pairing-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const tls = await localIdentity(dir);
  const { openPairings } = await import("../runtime/pairings.mjs");
  const pairings = await openPairings(dir);
  const app = createCompanion({ port: port++, tlsPort: port++, tls, host: "127.0.0.1", asset: async () => Buffer.from("test"), startHelper: false, pairings, phoneSettings: memoryPhoneSettings({ askNewPhones: true }) });
  const address = await app.listen();
  t.after(() => app.close());
  const token = new URLSearchParams(new URL(address.joinURL).hash.slice(1)).get("token");
  const remember = { device: "device-abcdefghijklmnop", name: "Kaan", platform: "iOS" };
  const connect = async (resume) => {
    const frames = [], ws = new WebSocket(`wss://127.0.0.1:${address.tlsPort}/ws`, { ca: tls.cert });
    ws.on("message", (d) => frames.push(JSON.parse(d))); ws.on("error", () => {});
    const closed = new Promise((r) => ws.on("close", (code) => r(code)));
    await new Promise((r) => ws.once("open", r));
    ws.send(JSON.stringify({ v: 1, type: "hello", role: "player", name: "Kaan", room: app.room, token, remember, ...(resume ? { resume } : {}) }));
    await until(() => frames.some((f) => f.type === "welcome"), "welcome");
    return { ws, frames, closed, welcome: frames.find((f) => f.type === "welcome") };
  };
  const first = await connect();
  assert.equal(first.welcome.pairing, undefined, "no pairing key for a phone that is still waiting");
  assert.equal(pairings.list().length, 0);
  const owner = { Authorization: "Bearer " + app.ownerToken, "Content-Type": "application/json" };
  await fetch(`http://127.0.0.1:${address.port}/api/action`, { method: "POST", headers: owner, body: JSON.stringify({ action: "let-in", playerId: first.welcome.playerId }) });
  assert.equal(await first.closed, 1012, "the app is asked to reconnect for its pairing");
  const second = await connect(first.welcome.resume);
  assert.equal(second.welcome.playerId, first.welcome.playerId, "same seat");
  assert.ok(second.welcome.pairing?.id, "paired now that it is let in");
  assert.equal(pairings.list().length, 1);
  second.ws.terminate();
});
