import "./support/reserved-ports.mjs";
// Keep test listeners in the reserved local 47xxx range.
let nextTestPort = 47200;
const testPort = () => nextTestPort++;
// Phones on other networks, as the bridge sees them: seats driven by the relay room controller
// (runtime/remote.mjs). A stand-in controller records what the bridge asks of the room.
import test from "node:test";
import assert from "node:assert/strict";
import { createCompanion } from "../runtime/bridge.mjs";
import { parseJoinURL } from "../runtime/sdk/src/protocol.mjs";

const RELAY_LINK = "https://relay.example/join#v=1&room=ABCDEF&token=" + "t".repeat(32) + "&path=%2Frelay%2Fws";
function fakeRoom() {
  const calls = [];
  let handlers,
    status = { state: "off" };
  const controller = {
    status: () => status,
    start: () => calls.push(["start"]),
    rotate: () => calls.push(["rotate"]),
    view: (id, view) => calls.push(["view", id, view]),
    feedback: (id, frame) => (calls.push(["feedback", id, frame]), true),
    remove: (id) => calls.push(["remove", id]),
    close: () => calls.push(["close"]),
  };
  return {
    calls,
    factory: (h) => ((handlers = h), controller),
    get on() {
      return handlers;
    },
    ready() {
      status = { state: "ready", joinURL: RELAY_LINK, code: "ABCDEF" };
      handlers.change(status);
    },
  };
}
async function setup(t, options = {}) {
  const room = fakeRoom(),
    events = [];
  const app = createCompanion({
    port: testPort(),
    host: "127.0.0.1",
    asset: async () => Buffer.from("test"),
    startHelper: false,
    onEvent: (e) => events.push(e),
    remote: room.factory,
    ...options,
  });
  const address = await app.listen();
  t.after(() => app.close());
  const owner = (body) =>
    fetch(`http://127.0.0.1:${address.port}/api/action`, {
      method: "POST",
      headers: { Authorization: "Bearer " + app.ownerToken, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  return { app, room, events, owner };
}
const seatOf = (app, rid) => [...app.seats.values()].find((s) => s.remoteId === rid);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const buttons = (i) => Array.from({ length: 16 }, (_, n) => (n === i ? 1 : 0));

test("the QR code stays a local link and carries the relay room as its fallback", async (t) => {
  const { app, room } = await setup(t);
  assert.deepEqual(room.calls[0], ["start"]);
  assert.equal(new URLSearchParams(new URL(app.qrLink()).hash.slice(1)).get("relay"), null);
  room.ready();
  const link = app.qrLink();
  // Existing apps and phone browsers parse it as before.
  assert.match(parseJoinURL(link).endpoint, /^ws:\/\/[^/]+:\d+\/ws$/);
  // The fallback is compact: room~token, plus the relay origin when it is not controller.plus.
  const fields = new URLSearchParams(new URL(link).hash.slice(1));
  assert.equal(fields.get("relay"), "ABCDEF~" + "t".repeat(32));
  assert.equal(fields.get("relayorigin"), "https://relay.example");
  assert.ok(link.length < 300, "the QR code stays easy to scan");
});

test("a remote phone gets a seat, a gamepad view, delivered input and rumble", async (t) => {
  const { app, room, events } = await setup(t);
  room.ready();
  room.on.join("ABCDEF:p1", "Away phone");
  const seat = seatOf(app, "ABCDEF:p1");
  assert.ok(seat?.ws?.remote);
  assert.equal(seat.name, "Away phone");
  const view = room.calls.find((c) => c[0] === "view" && c[1] === "ABCDEF:p1");
  assert.equal(view[2].kind, "gamepad");
  const views = room.calls.filter((c) => c[0] === "view").length;
  room.on.route("ABCDEF:p1", "p2p", 42);
  assert.equal(room.calls.filter((c) => c[0] === "view").length, views, "an unchanged view is not sent again");
  assert.equal(seat.route, "p2p");
  assert.equal(seat.pingMs, 42);
  room.on.input("ABCDEF:p1", { axes: [1, 0, 0, 0], buttons: buttons(0) });
  assert.ok(events.some((e) => e.type === "input" && e.player === seat.slot && e.buttons[0] === 1));
  app.helperMessage({ type: "rumble", player: seat.slot, low: 0.8, high: 0.2 });
  const felt = room.calls.find((c) => c[0] === "feedback" && c[1] === "ABCDEF:p1");
  assert.equal(felt[2].mode, "rumble");
});

test("the relay room, not the local watchdog, decides when a remote phone is gone", async (t) => {
  let now = 1000;
  const { app, room, events } = await setup(t, { clock: () => now });
  room.ready();
  room.on.join("ABCDEF:p1", "Away phone");
  const seat = seatOf(app, "ABCDEF:p1");
  room.on.input("ABCDEF:p1", { axes: [0, 0, 0, 0], buttons: buttons(2) });
  const before = events.length;
  now += 10000;
  await pause(320);
  assert.ok(seat.ws, "still connected after a silent stretch");
  assert.ok(!events.slice(before).some((e) => e.type === "neutral" && e.player === seat.slot), "held input not released");
  room.on.leave("ABCDEF:p1");
  assert.equal(seat.ws, null);
  assert.ok(events.slice(before).some((e) => e.type === "neutral" && e.player === seat.slot));
  // Coming back through the same room resumes the seat.
  room.on.join("ABCDEF:p1", "Away phone");
  assert.equal(seatOf(app, "ABCDEF:p1").id, seat.id);
});

test("a phone in a newer relay room never inherits a seat kept for someone else", async (t) => {
  const { app, room } = await setup(t);
  room.ready();
  room.on.join("ABCDEF:p1", "First");
  room.on.leave("ABCDEF:p1");
  room.on.join("GHIJKL:p1", "Second");
  assert.notEqual(seatOf(app, "GHIJKL:p1").id, seatOf(app, "ABCDEF:p1").id);
});

test("mouse and keyboard stay with phones on the computer's own network", async (t) => {
  const { app, room, events, owner } = await setup(t);
  room.ready();
  room.on.join("ABCDEF:p1", "Away phone");
  const seat = seatOf(app, "ABCDEF:p1");
  app.helperMessage({ type: "system-permission", enabled: true });
  const refused = await owner({ action: "allow-system", playerId: seat.id, enabled: true });
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).error, "local_network_required");
  room.on.event("ABCDEF:p1", "desktop-mode", { enabled: true });
  room.on.event("ABCDEF:p1", "system", { action: "click", down: true });
  assert.equal(seat.systemRequested, false);
  assert.ok(!events.some((e) => e.type === "system" && e.action === "click"));
  // Game keys are an owner-approved input profile and work for remote phones.
  assert.equal((await owner({ action: "mode", playerId: seat.id, mode: "arrows" })).status, 200);
  room.on.input("ABCDEF:p1", { axes: [-1, 0, 0, 0], buttons: buttons(-1) });
  assert.ok(events.some((e) => e.type === "system" && e.action === "key" && e.key === "ArrowLeft" && e.down));
});

test("new codes and removed phones renew the relay link as well", async (t) => {
  const { app, room, owner } = await setup(t);
  room.ready();
  room.on.join("ABCDEF:p1", "Away phone");
  const seat = seatOf(app, "ABCDEF:p1");
  assert.equal((await owner({ action: "rotate" })).status, 200);
  assert.equal(room.calls.filter((c) => c[0] === "rotate").length, 1);
  assert.equal((await owner({ action: "remove", playerId: seat.id })).status, 200);
  assert.ok(room.calls.some((c) => c[0] === "remove" && c[1] === "ABCDEF:p1"));
  assert.equal(room.calls.filter((c) => c[0] === "rotate").length, 2);
  assert.equal(app.seats.has(seat.id), false);
});

test("a phone removed while it is away loses its seat in the relay room too", async (t) => {
  const { app, room, owner } = await setup(t);
  room.ready();
  room.on.join("ABCDEF:p1", "Here"); room.on.join("ABCDEF:p2", "Locked phone");
  const seat = seatOf(app, "ABCDEF:p2");
  room.on.leave("ABCDEF:p2", { reservedUntil: Date.now() + 300000 });
  assert.equal(seat.ws, null);
  assert.equal((await owner({ action: "remove", playerId: seat.id })).status, 200);
  assert.deepEqual(room.calls.filter((c) => c[0] === "remove").map((c) => c[1]), ["ABCDEF:p2"]);
  assert.equal(app.seats.has(seat.id), false);
});

test("a full computer turns further remote phones away", async (t) => {
  const { app, room } = await setup(t);
  room.ready();
  for (let i = 1; i <= 8; i++) room.on.join("ABCDEF:p" + i, "Phone " + i);
  assert.equal(app.seats.size, 8);
  room.on.join("ABCDEF:p9", "Phone 9");
  assert.ok(room.calls.some((c) => c[0] === "remove" && c[1] === "ABCDEF:p9"));
  assert.equal(app.seats.size, 8);
});

test("closing the computer closes its relay room", async (t) => {
  const { app, room } = await setup(t);
  await app.close();
  assert.ok(room.calls.some((c) => c[0] === "close"));
});

test("relay holds keep the helper alive; reset requires fresh relay input", async t => {
  let now = 10000;
  const { app, room, events, owner } = await setup(t, { clock: () => now });
  room.ready();
  room.on.join("ABCDEF:p1", "Away phone");
  const seat = seatOf(app, "ABCDEF:p1");
  assert.equal((await owner({ action: "mode", playerId: seat.id, mode: "wasd" })).status, 200);
  assert.equal((await owner({ action: "allow-system", playerId: seat.id, preset: true, enabled: true })).status, 409);
  app.helperMessage({ type: "system-permission", enabled: true });
  room.on.input("ABCDEF:p1", { axes: [0, -1, 0, 0], buttons: buttons(-1) });
  let before = events.length;
  now += 10000;
  await pause(320);
  assert(events.slice(before).some(e => e.type === "system-heartbeat"), "relay liveness is independent of the last changed input");
  before = events.length;
  app.helperMessage({ type: "system-reset", enabled: true, reason: "watchdog" });
  assert(!events.slice(before).some(e => e.type === "system" && e.down));
  assert.equal(seat.neutral, true);
  room.on.input("ABCDEF:p1", { axes: [0, -1, 0, 0], buttons: buttons(-1) });
  assert(events.slice(before).some(e => e.type === "system" && e.key === "KeyW" && e.down));
  assert.equal(seat.neutral, false);
  room.on.leave("ABCDEF:p1");
  before = events.length;
  app.helperMessage({ type: "system-reset", enabled: true, reason: "watchdog" });
  await pause(270);
  assert(!events.slice(before).some(e => e.type === "system-heartbeat" || e.type === "system" && e.down));
});
