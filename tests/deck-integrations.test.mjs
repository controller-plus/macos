import "./support/reserved-ports.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { WebSocketServer } from "ws";
import { createOBS } from "../runtime/obs.mjs";
import { createStreamerBot } from "../runtime/streamerbot.mjs";
import { createLights, discoverLights } from "../runtime/lights.mjs";
import { fakeOBS, pause, until } from "./deck-fixtures.mjs";

test("OBS identifies with v5 auth, fills pickers, performs every operation, keeps events and reconnects", async t => {
  const fake = await fakeOBS(t, 47500); let changes = 0;
  const obs = createOBS({ onChange: () => changes++, retryMin: 20, retryMax: 60, timeout: 500, pollMs: 40 }); t.after(() => obs.close());
  obs.configure({ host: "127.0.0.1", port: 47500, password: "test-only-password" });
  await until(() => obs.status().sources.length === 2);
  assert.equal(fake.identifications[0].rpcVersion, 1); assert(!JSON.stringify(obs.status()).includes("password"));
  assert.deepEqual(obs.status().scenes, ["Game", "BRB"]); assert.deepEqual(obs.status().inputs, ["Microphone", "Music"]);
  assert.equal(obs.state().recording, true); assert.equal(obs.state().replayActive, true);
  assert(!fake.requests.some(r => r.requestType === "GetStats"));
  for (const op of ["scene", "stream-toggle", "stream-start", "stream-stop", "record-toggle", "record-pause", "replay-save", "mute-toggle", "source-toggle", "virtualcam-toggle", "chapter", "studio-transition"]) {
    await obs.run({ type: "obs", op, ...({ scene: { scene: "BRB" }, "mute-toggle": { input: "Microphone" }, "source-toggle": { scene: "Game", source: "Camera" }, chapter: { name: "Round 2" } }[op] ?? {}) });
  }
  assert(fake.requests.some(r => r.requestType === "SetSceneItemEnabled" && r.requestData.sceneItemEnabled === false));
  assert(fake.requests.some(r => r.requestType === "CreateRecordChapter" && r.requestData.chapterName === "Round 2"));
  await assert.rejects(obs.request("FixtureFailure"), /request_failed/);
  fake.event("CurrentProgramSceneChanged", { sceneName: "BRB" }); fake.event("InputMuteStateChanged", { inputName: "Microphone", inputMuted: true }); fake.event("RecordStateChanged", { outputActive: true, outputState: "OBS_WEBSOCKET_OUTPUT_PAUSED" });
  await until(() => obs.state().recordPaused); assert.equal(obs.state().scene, "BRB"); assert.equal(obs.state().muted.Microphone, true);
  obs.setVisible(true); await until(() => obs.state().stats.kbps > 0); assert.equal(obs.state().stats.fps, 60); assert.equal(obs.state().stats.droppedFrames, 3); assert(obs.state().stats.streamDuration > 120);
  obs.setVisible(false); await pause(20); const statsCount = fake.requests.filter(r => r.requestType === "GetStats").length; await pause(90); assert.equal(fake.requests.filter(r => r.requestType === "GetStats").length, statsCount);
  fake.disconnect(); await until(() => fake.connections === 2 && obs.status().connected && obs.status().sources.length === 2); assert.equal(fake.identifications.length, 2); assert(changes > 4);
  obs.close(); const connections = fake.connections; await pause(80); assert.equal(fake.connections, connections);
});
test("OBS supports an unauthenticated server and fails closed for bad passwords", async t => {
  await fakeOBS(t, 47501, { authenticate: false });
  const obs = createOBS({ retryMin: 20, timeout: 300 }); t.after(() => obs.close()); obs.configure({ host: "127.0.0.1", port: 47501 }); await until(() => obs.status().connected);
  const fake = await fakeOBS(t, 47502); const bad = createOBS({ retryMin: 20, retryMax: 40, timeout: 100 }); t.after(() => bad.close()); bad.configure({ host: "127.0.0.1", port: 47502, password: "wrong-test-password" });
  await until(() => fake.connections >= 2); assert.equal(bad.status().connected, false); assert.equal(fake.requests.length, 0); assert.equal(bad.status().error, "obs_disconnected");
});
test("Streamer.bot authenticates, lists and runs action IDs, then reconnects", async t => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 47503 }); await new Promise(r => server.once("listening", r));
  const frames = [], sockets = new Set(); let connections = 0;
  const hash = v => crypto.createHash("sha256").update(v).digest("base64");
  server.on("connection", ws => {
    connections++; sockets.add(ws); ws.on("error", () => {}); ws.on("close", () => sockets.delete(ws)); let authed = false;
    ws.send(JSON.stringify({ event: { source: "Websocket", type: "Hello" }, data: { authentication: { salt: "salt", challenge: "challenge" } } }));
    ws.on("message", raw => { const f = JSON.parse(raw); frames.push(f); if (f.request === "Authenticate") authed = f.authentication === hash(hash("test-bot-passwordsalt") + "challenge"); ws.send(JSON.stringify({ id: f.id, status: authed ? "ok" : "error", ...(f.request === "GetActions" ? { actions: [{ id: "test-action-id", name: "Cheer", group: "Stream" }] } : {}) })); });
  });
  t.after(async () => { for (const ws of sockets) ws.terminate(); await new Promise(r => server.close(r)); });
  const bot = createStreamerBot({ retryMin: 20, timeout: 300 }); t.after(() => bot.close()); bot.configure({ host: "127.0.0.1", port: 47503, password: "test-bot-password" });
  await until(() => bot.status().connected); assert.deepEqual(bot.status().actions, [{ id: "test-action-id", name: "Cheer", group: "Stream" }]);
  await bot.run({ action: "test-action-id" }); assert.deepEqual(frames.at(-1).action, { id: "test-action-id" });
  for (const ws of sockets) ws.terminate(); await until(() => connections === 2 && bot.status().connected); assert.equal(frames.filter(f => f.request === "Authenticate").length, 2);
});
test("Key Light discovery parses platform output and HTTP actions preserve other settings", async t => {
  let state = { numberOfLights: 1, lights: [{ on: 0, brightness: 30, temperature: 200 }] }; const methods = [];
  const server = http.createServer(async (req, res) => { assert.equal(req.url, "/elgato/lights"); methods.push(req.method); if (req.method === "PUT") { let data = ""; for await (const b of req) data += b; state = JSON.parse(data); } res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(state)); });
  await new Promise(r => server.listen(47504, "127.0.0.1", r)); t.after(() => new Promise(r => server.close(r)));
  const lights = createLights({ discover: async () => [{ name: "Test light", host: "127.0.0.1", port: 47504 }] }); const [device] = await lights.list();
  assert.equal(device.brightness, 30); assert.equal(device.connected, true);
  for (const [op, value] of [["toggle"], ["off"], ["on"], ["brightness", 80]]) await lights.run({ device: device.id, op, ...(value ? { value } : {}) });
  assert.equal(state.lights[0].on, 1); assert.equal(state.lights[0].brightness, 80); assert.equal(state.lights[0].temperature, 200); assert.equal(methods.filter(m => m === "PUT").length, 4);
  assert.throws(() => lights.register({ host: "127.0.0.1/path" })); await assert.rejects(lights.run({ device: "missing", op: "on" }));
  const mac = await discoverLights({ platform: "darwin", command: async (_, args) => args[0] === "-B" ? "12:00:00 Add 2 4 local. _elg._tcp. Studio Light\n" : "Studio Light._elg._tcp.local. can be reached at test-light.local.:9123" });
  assert.deepEqual(mac, [{ name: "Studio Light", host: "test-light.local", port: 9123 }]);
  const linux = await discoverLights({ platform: "linux", command: async () => "=;eth0;IPv4;K\\195\\182y\\032Light\\.2;_elg._tcp;local;light.local;127.0.0.1;9123;\n" });
  assert.equal(linux[0].name, "Köy Light.2");
  assert.equal(linux[0].host, "127.0.0.1"); assert.deepEqual(await discoverLights({ platform: "win32", command: () => assert.fail("No Windows discovery command") }), []);
});
