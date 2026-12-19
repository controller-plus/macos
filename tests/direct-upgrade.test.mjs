import "./support/reserved-ports.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { createCompanion, localAddress } from "../runtime/bridge.mjs";
import { localIdentity } from "../runtime/identity.mjs";
import { openPairings } from "../runtime/pairings.mjs";

async function fixture(t, secure = true) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "direct-upgrade-"));
  const tls = secure ? await localIdentity(directory) : null;
  const pairings = await openPairings(directory);
  const calls = [], events = [];
  let on;
  const app = createCompanion({
    port: 49820, tlsPort: secure ? 49821 : 0, tls, pairings,
    host: "127.0.0.1", startHelper: false, asset: async () => Buffer.from("test"),
    onEvent: e => events.push(e),
    remote: handlers => {
      on = handlers;
      return { status: () => ({ state: "ready" }), start() {}, close() {},
        view: (id, view) => calls.push({ id, view }),
        remove: id => calls.push({ removed: id }) };
    },
  });
  const address = await app.listen();
  t.after(async () => { await app.close(); await fs.rm(directory, { recursive: true, force: true }); });
  return { app, on, calls, address, tls, pairings, events };
}

test("only a relayed paired phone learns the current pinned TLS address", async t => {
  const c = await fixture(t);
  const pairing = c.pairings.create({ device: "direct-upgrade-test", name: "Paired" });
  c.on.join("relay:paired", "Paired", { pairing: pairing.id });
  c.on.join("relay:guest", "Guest");
  const paired = [...c.app.seats.values()].find(p => p.remoteId === "relay:paired");
  assert.deepEqual(c.app.view(paired).direct, { host: localAddress(), port: c.address.tlsPort });
  assert.equal(c.app.view(paired).playerId, paired.id, "relay ids differ from the computer's stable seat id");
  assert.equal(c.calls.find(c => c.id === "relay:guest").view.direct, undefined);
  assert.equal(c.calls.find(c => c.id === "relay:guest").view.playerId, undefined);
  const direct = c.app.view({ ...paired, remoteId: undefined });
  assert.equal(direct.direct, undefined, "local phones retain their existing view contract");
  assert.equal(JSON.stringify(c.app.view(paired)).includes(pairing.secret), false);
});

test("a desktop without a TLS listener never advertises a direct upgrade", async t => {
  const c = await fixture(t, false);
  const pairing = c.pairings.create({ device: "direct-upgrade-no-tls" });
  c.on.join("relay:paired", "Paired", { pairing: pairing.id });
  assert.equal(c.calls.find(c => c.id === "relay:paired").view.direct, undefined);
});

test("direct pairing takes over the same seat and late relay input cannot restore a hold", async t => {
  const c = await fixture(t);
  const pairing = c.pairings.create({ device: "direct-upgrade-takeover" });
  c.on.join("relay:paired", "Paired", { pairing: pairing.id });
  const seat = [...c.app.seats.values()][0], held = Array(16).fill(0); held[0] = 1;
  c.on.input("relay:paired", { axes: [0, 0, 0, 0], buttons: held });
  const ws = new WebSocket(`wss://127.0.0.1:${c.address.tlsPort}/ws`, { ca: c.tls.cert });
  t.after(() => ws.terminate());
  const welcome = await new Promise((resolve, reject) => {
    ws.once("error", reject);
    ws.once("open", () => ws.send(JSON.stringify({ v: 1, type: "hello", role: "player", pairing, name: "Paired" })));
    ws.on("message", raw => { const f = JSON.parse(raw); if (f.type === "welcome") resolve(f); });
  });
  assert.equal(welcome.playerId, seat.id);
  assert.equal(welcome.connection.route, "local");
  assert.equal(c.app.seats.size, 1);
  assert.equal(c.app.view(seat).direct, undefined);
  assert.equal(c.calls.some(c => c.removed === "relay:paired"), false);
  ws.send(JSON.stringify({ v: 1, type: "input", seq: 1, axes: [0, 0, 0, 0], buttons: Array(16).fill(0) }));
  for (let i = 0; i < 100 && seat.seq !== 1; i++) await new Promise(r => setTimeout(r, 5));
  assert.equal(seat.seq, 1);
  assert.ok(c.calls.some(c => c.removed === "relay:paired"));
  const count = c.events.length;
  c.on.input("relay:paired", { axes: [0, 0, 0, 0], buttons: held });
  c.on.leave("relay:paired");
  assert.equal(c.events.length, count, "the old route cannot deliver input or disconnect the direct seat");
  assert.equal(seat.input.buttons[0], 0);
  assert.equal(seat.ws.readyState, WebSocket.OPEN);
});
