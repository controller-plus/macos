import "./support/reserved-ports.mjs";
// The desktop's link for phones elsewhere opens on the nearest relay controller.plus lists
// (relay directory contract, rule 3): stand-in relays with set health-check delays, reached
// through a fetch stand-in, and in-memory sockets. Nothing here touches the network.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRemote, openRelayChoice, openRelayIdentity } from "../runtime/remote.mjs";
import { createCompanion } from "../runtime/bridge.mjs";
import { RELAY_DIRECTORY_URL, RelayChooser, RelayDirectory } from "../runtime/sdk/src/relays.mjs";

const EU = { id: "eu-fsn", region: "eu", name: "Europe", origin: "https://controller.plus" };
const NA = { id: "na-bhs", region: "na", name: "North America", origin: "https://na1.controller.plus" };
const AS = { id: "ap-sg", region: "asia", name: "Asia", origin: "https://sg1.controller.plus" };
const TOKEN = "t".repeat(32);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await check()) return; await pause(10); }
  assert.fail("condition did not become true");
}

/** Relays by origin: health delays (null: down, editable), room refusals, and their sockets. */
function relays({ health, list = [EU, NA, AS], refuse = {} }) {
  const calls = [], sockets = [];
  let rooms = 0;
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    if (String(url) === RELAY_DIRECTORY_URL) { calls.push("LIST"); return new Response(JSON.stringify({ v: 1, relays: list, default: "eu-fsn", maxAgeSeconds: 21600 }), { status: 200 }); }
    if (u.pathname === "/relay/health") {
      calls.push("HEALTH " + u.origin);
      const delay = health[u.origin];
      if (delay == null) throw new TypeError("fetch failed");
      await pause(delay);
      return new Response('{"ok":true}', { status: 200 });
    }
    if (u.pathname === "/relay/api/rooms" && init.method === "POST") {
      calls.push("POST " + u.origin);
      if (refuse[u.origin] === "down") throw new TypeError("fetch failed");
      if (refuse[u.origin]) return new Response(JSON.stringify({ error: "room_limit", message: "Too many rooms." }), { status: refuse[u.origin] });
      const body = JSON.parse(init.body), code = "ROOM" + ++rooms;
      return new Response(JSON.stringify({ room: code, hostToken: TOKEN, endpoint: "wss://" + u.host + "/relay/ws",
        joinURL: u.origin + "/join#v=1&room=" + code + "&token=" + TOKEN + "&path=%2Frelay%2Fws",
        expires: new Date(Date.now() + 6 * 3600000).toISOString(), ...(body.computer ? { computer: body.computer.id } : {}) }), { status: 200 });
    }
    throw new TypeError("fetch failed");
  };
  class RelaySocket {
    readyState = 0; listeners = new Map();
    constructor(url) { this.url = url; sockets.push(this); queueMicrotask(() => { this.readyState = 1; this.emit("open", {}); }); }
    addEventListener(type, fn) { this.listeners.set(type, [...(this.listeners.get(type) || []), fn]); }
    emit(type, value) { for (const fn of this.listeners.get(type) || []) fn(value); }
    frame(f) { this.emit("message", { data: JSON.stringify({ v: 1, ...f }) }); }
    players(list) { this.frame({ type: "state", room: { players: list } }); }
    send(raw) {
      if (typeof raw !== "string") return;
      const f = JSON.parse(raw);
      if (f.type === "hello") queueMicrotask(() => { this.frame({ type: "welcome", role: "host", room: f.room }); this.players([]); });
      if (f.type === "command" && f.command === "end") this.ended = true;
    }
    close(code = 1000) { if (this.readyState === 3) return; this.readyState = 3; queueMicrotask(() => this.emit("close", { code, reason: "" })); }
  }
  return { fetchImpl, RelaySocket, calls, sockets, health,
    posts: () => calls.filter(c => c.startsWith("POST")), timed: origin => calls.filter(c => c === "HEALTH " + origin).length };
}
async function stateFolder(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "relay-choice-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}
function remote(t, net, options) {
  const r = createRemote({ fetchImpl: net.fetchImpl, WebSocketImpl: net.RelaySocket, retryMs: [20, 20, 20], reconnectWindowMs: 50, ...options });
  t.after(() => r.close());
  return r;
}

test("the desktop opens its link on the nearest listed relay and keeps it after a restart", async t => {
  const dir = await stateFolder(t);
  const net = relays({ health: { [EU.origin]: 120, [NA.origin]: 70, [AS.origin]: 10 } });
  const identity = await openRelayIdentity(dir);
  const first = remote(t, net, { relays: openRelayChoice(dir, { fetchImpl: net.fetchImpl }), identity });
  first.start();
  await until(() => first.status().state === "ready");
  assert.deepEqual(net.posts(), ["POST " + AS.origin]);
  for (const r of [EU, NA, AS]) assert.equal(net.timed(r.origin), 3, "three tries for " + r.id);
  assert.equal(first.status().origin, AS.origin);
  assert.equal(first.status().relay, "sg1.controller.plus");
  assert.match(first.status().joinURL, /^https:\/\/sg1\.controller\.plus\/join#/);
  assert.equal(first.status().computer, identity.id, "the relay holds this computer's address");
  assert.equal(net.sockets[0].url, "wss://sg1.controller.plus/relay/ws");
  for (const name of ["relay-list.json", "relay-choice.json"]) {
    await until(() => fs.stat(path.join(dir, name)).then(() => true, () => false));
    const stat = await fs.stat(path.join(dir, name));
    assert.equal(stat.mode & 0o777, 0o600, name + " is owner-only");
  }
  assert.equal(JSON.parse(await fs.readFile(path.join(dir, "relay-choice.json"), "utf8")).origin, AS.origin);
  first.close();
  // A restart: the saved choice is kept while that relay answers; nothing is listed or timed.
  const before = net.calls.length;
  const second = remote(t, net, { relays: openRelayChoice(dir, { fetchImpl: net.fetchImpl }), identity });
  second.start();
  await until(() => second.status().state === "ready");
  assert.deepEqual(net.calls.slice(before), ["POST " + AS.origin]);
});

test("a relay that takes no room hands the link to the best of the others; a refusal stays on it", async t => {
  const net = relays({ health: { [EU.origin]: 60, [NA.origin]: 5, [AS.origin]: 30 }, refuse: { [NA.origin]: "down" } });
  const r = remote(t, net, { relays: openRelayChoice(await stateFolder(t), { fetchImpl: net.fetchImpl }) });
  r.start();
  await until(() => r.status().state === "ready");
  assert.deepEqual(net.posts(), ["POST " + NA.origin, "POST " + AS.origin]);
  assert.equal(r.status().origin, AS.origin);
  // A relay that answers with a refusal (here: too many rooms) is not timed again or left.
  const busy = relays({ health: { [EU.origin]: 60, [NA.origin]: 40, [AS.origin]: 5 }, refuse: { [AS.origin]: 429 } });
  const b = remote(t, busy, { relays: openRelayChoice(await stateFolder(t), { fetchImpl: busy.fetchImpl }) });
  b.start();
  await until(() => busy.posts().length >= 3);
  b.close();
  assert.ok(busy.posts().every(p => p === "POST " + AS.origin), busy.posts().join());
  assert.equal(busy.timed(AS.origin), 3, "timed once, before the first room");
});

test("a lost room is reopened after timing the relays again", async t => {
  const net = relays({ health: { [EU.origin]: 60, [NA.origin]: 30, [AS.origin]: 5 } });
  const r = remote(t, net, { relays: openRelayChoice(await stateFolder(t), { fetchImpl: net.fetchImpl }) });
  r.start();
  await until(() => r.status().state === "ready");
  assert.equal(r.status().origin, AS.origin);
  // Asia stops answering: its room ends and does not come back.
  net.health[AS.origin] = null;
  net.sockets.at(-1).close(4003);
  await until(() => r.status().state === "ready" && r.status().origin === NA.origin);
  assert.deepEqual(net.posts(), ["POST " + AS.origin, "POST " + NA.origin]);
  assert.equal(net.timed(NA.origin), 6, "timed again after the failure");
});

test("a faster relay takes the link only once nobody is in the room", async t => {
  const net = relays({ health: { [EU.origin]: 5, [NA.origin]: 100 }, list: [EU, NA] });
  const directory = new RelayDirectory({ fetchImpl: net.fetchImpl });
  const choice = new RelayChooser({ directory, fetchImpl: net.fetchImpl, timing: { recheckMs: 0 } });
  const r = remote(t, net, { relays: choice, checkEveryMs: 20 });
  r.start();
  await until(() => r.status().state === "ready");
  assert.equal(r.status().origin, EU.origin);
  const socket = net.sockets.at(-1);
  // A phone joins through the relay, then Europe becomes much slower than North America.
  socket.players([{ id: "p1", name: "Phone", connected: true }]);
  net.health[EU.origin] = 90; net.health[NA.origin] = 5;
  await until(() => choice.due === NA.origin, 15000);
  await pause(300);
  assert.equal(r.status().origin, EU.origin, "never moved with a phone in the room");
  assert.deepEqual(net.posts(), ["POST " + EU.origin]);
  // The phone leaves, but its seat is kept: still no move.
  socket.players([{ id: "p1", name: "Phone", connected: false, reservedUntil: Date.now() + 300000 }]);
  await pause(400);
  assert.deepEqual(net.posts(), ["POST " + EU.origin]);
  // The seat is gone: the next check moves the link.
  socket.players([]);
  await until(() => r.status().state === "ready" && r.status().origin === NA.origin, 15000);
  assert.deepEqual(net.posts(), ["POST " + EU.origin, "POST " + NA.origin]);
  assert.equal(socket.ended, true, "the old room ended on its relay");
  assert.equal(choice.current, NA.origin);
  assert.equal(choice.due, null);
});

test("a named relay is used as it is, and the QR code names any relay that is not controller.plus", async t => {
  const net = relays({ health: { [EU.origin]: 5, [NA.origin]: 5, [AS.origin]: 5 } });
  const named = remote(t, net, { relay: "https://custom.example/anything" });
  named.start();
  await until(() => named.status().state === "ready");
  assert.deepEqual(net.calls, ["POST https://custom.example"]);
  assert.equal(named.status().origin, "https://custom.example");
  // The studio's QR code: the local link, with the Asia relay's room as its fallback.
  const asia = relays({ health: { [EU.origin]: 80, [NA.origin]: 80, [AS.origin]: 5 } });
  const app = createCompanion({ port: 49500, host: "127.0.0.1", startHelper: false, asset: async () => Buffer.from("test"),
    remote: handlers => createRemote({ relays: openRelayChoice(null) ?? new RelayChooser({ directory: new RelayDirectory({ fetchImpl: asia.fetchImpl }), fetchImpl: asia.fetchImpl }),
      fetchImpl: asia.fetchImpl, WebSocketImpl: asia.RelaySocket, handlers }) });
  await app.listen();
  t.after(() => app.close());
  await until(() => new URLSearchParams(new URL(app.qrLink()).hash.slice(1)).get("relay"));
  const fields = new URLSearchParams(new URL(app.qrLink()).hash.slice(1));
  assert.equal(fields.get("relayorigin"), AS.origin);
  assert.match(fields.get("relay"), /^ROOM1~t{32}$/);
});
