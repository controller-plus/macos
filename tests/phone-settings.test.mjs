import "./support/reserved-ports.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { createCompanion, validSettings, faceLabels } from "../runtime/bridge.mjs";

// The owner sees and sets each phone's own settings; Swap A/B shows on the phone.
let port = 47870;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check) { for (let i = 0; i < 150; i++) { if (check()) return; await pause(10); } assert.fail("Expected frame did not arrive"); }
async function setup(t) {
  const app = createCompanion({ port: port++, host: "127.0.0.1", asset: async () => Buffer.from("test"), startHelper: false });
  const address = await app.listen(), base = `http://127.0.0.1:${address.port}`, token = new URLSearchParams(new URL(address.joinURL).hash.slice(1)).get("token");
  const sockets = [];
  t.after(async () => { for (const s of sockets) s.terminate(); await app.close(); });
  const api = async (body) => { const r = await fetch(base + "/api/action", { method: "POST", headers: { Authorization: "Bearer " + app.ownerToken, "Content-Type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  const status = async () => (await (await fetch(base + "/api/status", { headers: { Authorization: "Bearer " + app.ownerToken } })).json()).room.players;
  // The code's current token (removing a phone renews it).
  const currentToken = async () => new URLSearchParams(new URL((await (await fetch(base + "/api/status", { headers: { Authorization: "Bearer " + app.ownerToken } })).json()).joinURL).hash.slice(1)).get("token");
  async function phone(joinToken = token) {
    const frames = [], ws = new WebSocket(`ws://127.0.0.1:${address.port}/ws`); sockets.push(ws);
    ws.on("message", (data) => frames.push(JSON.parse(data))); ws.on("error", () => {});
    await new Promise((resolve) => ws.once("open", resolve));
    ws.send(JSON.stringify({ v: 1, type: "hello", role: "player", name: "Phone", room: app.room, token: joinToken }));
    await until(() => frames.some((f) => f.type === "welcome"));
    const welcome = frames.find((f) => f.type === "welcome");
    return { ws, frames, welcome, id: welcome.playerId, send: (f) => ws.send(JSON.stringify({ v: 1, ...f })) };
  }
  return { app, api, status, phone, currentToken };
}
const ROWS = [
  { id: "mode", title: "Mode", value: "gamepad", options: [["gamepad", "Gamepad"], ["wheel", "Wheel"], ["flight", "Flight"]] },
  { id: "layout", title: "Layout", value: "auto", options: [["auto", "Auto"], ["full", "Full"]], help: "Auto follows the game." },
];

test("a phone reports its settings, the owner sees them and sets one of the phone's own choices", async (t) => {
  const c = await setup(t), phone = await c.phone();
  assert.equal(phone.welcome.settings, 1, "the computer offers settings frames");
  phone.send({ type: "settings", settings: ROWS });
  let seen; for (let i = 0; i < 50 && !seen; i++) { await pause(10); seen = (await c.status())[0].settings; }
  assert.deepEqual(seen, ROWS);
  assert.equal((await c.api({ action: "phone-settings", playerId: phone.id, set: { mode: "wheel" } })).status, 200);
  await until(() => phone.frames.some((f) => f.type === "settings"));
  assert.deepEqual(phone.frames.find((f) => f.type === "settings").set, { mode: "wheel" });
  for (const set of [{ mode: "hover" }, { volume: "11" }, {}, ["mode"], { mode: "wheel", __proto__: null, constructor: "x" }]) {
    const r = await c.api({ action: "phone-settings", playerId: phone.id, set });
    assert.equal(r.status, 400, JSON.stringify(set));
    assert.equal(r.body.error, "invalid_settings");
  }
});

test("settings from phones are bounded and printable, and the value must be offered", () => {
  assert.deepEqual(validSettings(ROWS), ROWS);
  assert.equal(validSettings([{ ...ROWS[0], value: "boat" }]), null);
  assert.equal(validSettings([{ ...ROWS[0], id: "Bad id" }]), null);
  assert.equal(validSettings([ROWS[0], ROWS[0]]), null, "ids are unique");
  assert.equal(validSettings([{ ...ROWS[0], title: "Mode" + String.fromCodePoint(0x202e) }]), null, "no bidi controls");
  assert.equal(validSettings(Array.from({ length: 33 }, (_, i) => ({ ...ROWS[0], id: "row-" + i }))), null);
  const many = Array.from({ length: 96 }, (_, i) => ["f" + i, "Finish " + i]);
  assert.ok(validSettings([{ id: "finish", title: "Finish", value: "f0", options: many }]), "96 finishes fit");
  assert.equal(validSettings([{ id: "finish", title: "Finish", value: "f0", options: [...many, ["f96", "One more"]] }]), null);
  assert.equal(validSettings("mode"), null);
  assert.deepEqual(validSettings([{ ...ROWS[1], help: 7 }]), [{ ...ROWS[1], help: undefined }].map(({ help, ...r }) => r), "a bad help line is dropped");
});

test("Swap A/B prints B on the phone's bottom button", async (t) => {
  const c = await setup(t), phone = await c.phone();
  const seat = c.app.seats.get(phone.id);
  assert.equal(c.app.view(seat).labels, "standard");
  const buttons = Array.from({ length: 16 }, (_, i) => i); [buttons[0], buttons[1]] = [1, 0];
  assert.equal((await c.api({ action: "profile", playerId: phone.id, profile: { deadzone: 0.12, invertY: false, buttons } })).status, 200);
  await until(() => phone.frames.some((f) => f.type === "view" && f.view.faceLabels));
  assert.deepEqual(c.app.view(seat).faceLabels, { "face.south": "B", "face.east": "A", "face.west": "X", "face.north": "Y" });
  assert.equal(c.app.view(seat).labels, "standard", "older apps keep their standard letters");
});

test("face letters follow any face remap and stay off for the default and non-face maps", () => {
  const identity = Array.from({ length: 16 }, (_, i) => i);
  assert.deepEqual(faceLabels(identity), {});
  assert.deepEqual(faceLabels([3, 2, 1, 0, ...identity.slice(4)]).faceLabels, { "face.south": "Y", "face.east": "X", "face.west": "B", "face.north": "A" });
  assert.deepEqual(faceLabels([4, 1, 2, 3, 0, ...identity.slice(5)]), {}, "a face button sending a shoulder gets no letter set");
});

test("a seat's id is its slot's number: a phone that comes back after its seat went is Player 1 again", async (t) => {
  const c = await setup(t), first = await c.phone(), second = await c.phone();
  assert.deepEqual([first.id, second.id], ["p1", "p2"]);
  assert.equal((await c.api({ action: "remove", playerId: first.id })).status, 200);
  const third = await c.phone(await c.currentToken());
  assert.equal(third.id, "p1", "the free first slot is Player 1, not Player 3");
  assert.equal(c.app.seats.get("p1").slot, 0);
  const fourth = await c.phone(await c.currentToken());
  assert.equal(fourth.id, "p3");
  assert.deepEqual([...c.app.seats.values()].map((p) => p.slot).sort(), [0, 1, 2]);
});

test("a key layout prints each control's key on the phone, after the A/B swap", async (t) => {
  const c = await setup(t), phone = await c.phone();
  const seat = c.app.seats.get(phone.id);
  assert.equal(c.app.view(seat).captions, undefined, "a gamepad layout prints nothing");
  assert.equal((await c.api({ action: "mode", playerId: phone.id, presetId: "wasd" })).status, 200);
  await until(() => phone.frames.some((f) => f.type === "view" && f.view.captions));
  const captions = c.app.view(seat).captions;
  assert.equal(captions["face.south"], "Space");
  assert.equal(captions.dpad, "WASD");
  assert.equal(captions["stick.right"], "Mouse");
  const buttons = Array.from({ length: 16 }, (_, i) => i); [buttons[0], buttons[1]] = [1, 0];
  assert.equal((await c.api({ action: "profile", playerId: phone.id, profile: { deadzone: 0, invertY: false, buttons } })).status, 200);
  assert.equal(c.app.view(seat).captions["face.south"], "E", "the bottom button now sends the second key");
  assert.equal(c.app.view(seat).captions["face.east"], "Space");
});

test("the QR's address is the Wi-Fi or Ethernet one, never a VM bridge, VPN tunnel or link-local address", async () => {
  const { pickLocalAddress } = await import("../runtime/bridge.mjs");
  const v4 = (address, internal = false) => ({ family: "IPv4", address, internal });
  // A container's bridge listed first (macOS) must not win over the Wi-Fi.
  assert.equal(pickLocalAddress({ lo0: [v4("127.0.0.1", true)], bridge100: [v4("192.168.64.1")], en0: [v4("192.168.1.20")] }), "192.168.1.20");
  assert.equal(pickLocalAddress({ utun4: [v4("10.8.0.2")], en0: [v4("172.20.10.3")] }), "172.20.10.3", "a VPN tunnel");
  assert.equal(pickLocalAddress({ en5: [v4("169.254.10.2")], tailscale0: [v4("100.101.1.2")], en0: [v4("10.0.0.5")] }), "10.0.0.5");
  assert.equal(pickLocalAddress({ "vEthernet (WSL)": [v4("172.29.80.1")], Ethernet: [v4("192.168.0.9")] }), "192.168.0.9", "Windows' WSL switch");
  assert.equal(pickLocalAddress({ docker0: [v4("172.17.0.1")], eth0: [v4("192.168.2.4")] }), "192.168.2.4", "Linux's Docker bridge");
  // Networks for playing LAN games over the internet: Windows often lists them first.
  assert.equal(pickLocalAddress({ "Radmin VPN": [v4("26.14.7.9")], "Wi-Fi": [v4("192.168.1.30")] }), "192.168.1.30");
  assert.equal(pickLocalAddress({ Hamachi: [v4("25.3.4.5")], Ethernet: [v4("10.0.0.12")] }), "10.0.0.12");
  assert.equal(pickLocalAddress({ "ZeroTier One [8056c2e21c000001]": [v4("10.147.17.5")], "Wi-Fi": [v4("192.168.178.20")] }), "192.168.178.20");
  assert.equal(pickLocalAddress({ "Ethernet 3": [v4("26.14.7.9")], "Wi-Fi": [v4("192.168.1.30")] }), "192.168.1.30", "renamed: its address is no home network's");
  assert.equal(pickLocalAddress({ "OpenVPN TAP-Windows6": [v4("10.8.0.6")], Ethernet: [v4("172.16.4.9")] }), "172.16.4.9");
  assert.equal(pickLocalAddress({ "vEthernet (WSL)": [v4("172.29.80.1")], Ethernet: [v4("130.83.12.9")] }), "130.83.12.9", "a campus network with public addresses");
  assert.equal(pickLocalAddress({ "Radmin VPN": [v4("26.14.7.9")] }), "26.14.7.9", "only that: better than nothing");
  assert.equal(pickLocalAddress({ bridge100: [v4("192.168.64.1")] }), "192.168.64.1", "only a bridge: better than nothing");
  assert.equal(pickLocalAddress({}), "127.0.0.1");
});
