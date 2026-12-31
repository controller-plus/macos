import "./support/reserved-ports.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { WebSocket } from "ws";
import { createCompanion } from "../runtime/bridge.mjs";
import { memoryPhoneSettings } from "../runtime/phone-settings.mjs";
import { openPairings } from "../runtime/pairings.mjs";
import { createJoinCode, drawCode, normalizeCode, CODE_ALPHABET } from "../runtime/join-code.mjs";
import { joinCodeServer } from "./support/join-code-server.mjs";

// The code under the QR that phones can type (JOIN-CODE-CONTRACT.md section 3): the studio shows the
// code it registered at controller.plus (a stand-in server here), renews it, replaces it with the QR,
// deletes it on quit, and shows no code (SCAN THE QR) while controller.plus does not hold it.
let port = 47910;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, label = "condition", tries = 400) { for (let i = 0; i < tries; i++) { if (await check()) return; await pause(10); } assert.fail("Timed out: " + label); }
const LINK = "http://192.168.1.20:4320/join#v=1&room=C093C0&token=abcdefghijklmnopqrstuv";
const puts = (s) => s.requests.filter((r) => r.method === "PUT");
const CODE = /^[ABCDEFGHJKMNPQRTUVWXY23456789]{6}$/;

async function stub(t) { const s = await joinCodeServer({ port: 0 }); t.after(() => s.close()); return s; }
function controller(t, s, { link: first = LINK, ...options } = {}) {
  let link = first;
  const c = createJoinCode({ origin: s.origin, link: () => link, renewMs: 60000, retryMs: [80], settleMs: 20, ...options });
  t.after(() => c.close());
  return { c, setLink: (next) => { link = next; } };
}

test("codes: six characters without 0/O, 1/I/L, S or Z, every character equally likely", () => {
  assert.equal(CODE_ALPHABET, "ABCDEFGHJKMNPQRTUVWXY23456789");
  const counts = new Map();
  for (let i = 0; i < 29000; i++) {
    const code = drawCode();
    assert.match(code, CODE);
    for (const ch of code) counts.set(ch, (counts.get(ch) || 0) + 1);
  }
  assert.equal(counts.size, 29);
  for (const [ch, n] of counts) assert.ok(n > 5300 && n < 6700, `${ch} drawn ${n} times of about 6000`);
  for (const ch of "0O1ILSZ") assert.ok(!counts.has(ch), ch + " is never drawn");
  // Bytes 232-255 would favour the first 24 characters: they are drawn again.
  let calls = 0;
  const biased = (n) => Buffer.from(Array.from({ length: n }, (_, i) => (calls++ === 0 && i < 6 ? 255 : 29 * 3 + 1)));
  assert.equal(drawCode(biased), "BBBBBB");
  assert.equal(normalizeCode(" k7m-q2x "), "K7MQ2X");
  assert.equal(normalizeCode("C093C0"), null);
  assert.equal(normalizeCode("S7MQ2X"), null);
  assert.equal(normalizeCode("K7MQ2Z"), null);
});

test("registers its code with the QR's link and a secret it keeps, and shows exactly that code", async (t) => {
  const s = await stub(t), { c } = controller(t, s);
  assert.equal(c.status().code, null, "nothing shown before it starts");
  c.start();
  await until(() => c.status().state === "ready", "registered");
  const status = c.status();
  assert.deepEqual(Object.keys(status).sort(), ["code", "registered", "state"]);
  assert.equal(status.registered, true);
  assert.deepEqual([...s.codes.keys()], [status.code], "the shown code is the registered one");
  assert.equal((await s.lookup(status.code)).link, LINK);
  const put = puts(s)[0];
  assert.deepEqual(Object.keys(put.body).sort(), ["link", "secret"]);
  assert.match(put.body.secret, /^[A-Za-z0-9_-]{43}$/, "32 random bytes, base64url");
});

test("renews with the same code and secret, and registers a changed link at once", async (t) => {
  const s = await stub(t), { c, setLink } = controller(t, s, { renewMs: 60 });
  c.start();
  await until(() => puts(s).length >= 4, "renewals");
  assert.equal(new Set(puts(s).map((r) => r.code)).size, 1, "the code stays");
  assert.equal(new Set(puts(s).map((r) => r.body.secret)).size, 1, "the secret stays");
  const relay = LINK + "&relay=R4K7Q2~" + "t".repeat(22);
  setLink(relay);
  c.sync();
  await until(async () => (await s.lookup(c.status().code)).link === relay, "the new link is registered");
  assert.equal(c.status().registered, true);
});

test("the defaults: renewed every 2 minutes, forgotten 10 minutes after the last renewal, 5-second requests", async () => {
  const source = await fs.readFile(new URL("../runtime/join-code.mjs", import.meta.url), "utf8");
  assert.match(source, /renewMs = 120000/);
  assert.match(source, /lifetimeMs = 600000/);
  assert.match(source, /timeoutMs = 5000/);
  assert.match(source, /origin = "https:\/\/controller\.plus"/);
});

test("New code deletes the old code at once and registers a new one, in that order", async (t) => {
  const s = await stub(t), { c } = controller(t, s);
  c.start();
  await until(() => c.status().state === "ready", "registered");
  const old = c.status().code;
  c.rotate();
  assert.equal(c.status().code, null, "no code is shown until the new one is registered (SCAN THE QR)");
  await until(() => c.status().state === "ready" && s.codes.has(c.status().code), "new code registered");
  assert.equal((await s.lookup(old)).status, 404, "the old code stopped working");
  const deleted = s.requests.findIndex((r) => r.method === "DELETE" && r.code === old);
  const registered = s.requests.findIndex((r) => r.method === "PUT" && r.code === c.status().code);
  assert.ok(deleted >= 0 && deleted < registered, "deleted before the new one was registered");
  assert.equal(s.requests[deleted].body.secret, s.requests[0].body.secret);
});

test("a New code during a registration on its way never leaves the old code registered", async (t) => {
  const s = await stub(t), { c } = controller(t, s);
  s.control.delayMs = 120;
  c.start();
  await until(() => s.requests.length === 1, "first PUT sent");
  const old = s.requests[0].code;
  c.rotate();
  await until(() => c.status().state === "ready", "new code registered", 600);
  assert.deepEqual([...s.codes.keys()], [c.status().code]);
  assert.equal((await s.lookup(old)).status, 404);
});

test("an old code whose deletion did not get through is deleted once controller.plus answers again", async (t) => {
  const s = await stub(t), { c } = controller(t, s, { retryMs: [100] });
  c.start();
  await until(() => c.status().state === "ready");
  const old = c.status().code;
  s.control.fail = true;
  c.rotate();
  await until(() => c.status().state === "failed", "the server is down");
  assert.ok(s.codes.has(old), "the deletion did not get through");
  s.control.fail = false;
  await until(() => c.status().state === "ready" && !s.codes.has(old), "deleted after recovery", 600);
  assert.deepEqual([...s.codes.keys()], [c.status().code]);
});

test("a code another computer holds is drawn again; the shown code is always the registered one", async (t) => {
  const s = await stub(t);
  let refused = 0;
  s.control.taken = { has: () => refused++ < 3 };
  const { c } = controller(t, s);
  c.start();
  await until(() => c.status().state === "ready", "registered after 3 refusals");
  assert.equal(puts(s).length, 4);
  assert.deepEqual(puts(s).map((r) => r.status), [409, 409, 409, 201]);
  assert.equal(new Set(puts(s).map((r) => r.code)).size, 4, "a new code after every refusal");
  assert.equal(c.status().code, puts(s)[3].code);
  assert.deepEqual([...s.codes.keys()], [c.status().code]);
});

test("a server that refuses every code is retried with new codes and the back-off, never in a storm", async (t) => {
  const s = await stub(t);
  s.control.taken = { has: () => true };
  const { c } = controller(t, s, { maxTaken: 2, retryMs: [150] });
  c.start();
  await until(() => c.status().state === "failed", "gave up after two refusals in a row");
  assert.equal(c.status().code, null, "SCAN THE QR");
  const before = puts(s).length;
  assert.equal(before, 3, "the first code and two more");
  await until(() => puts(s).length > before, "tried again after the back-off");
  assert.ok(new Set(puts(s).map((r) => r.code)).size === puts(s).length, "a new code every time");
});

test("when controller.plus cannot keep the code, none is shown (SCAN THE QR); retries back off; it shows once registered", async (t) => {
  const s = await stub(t);
  s.control.fail = true;
  const { c } = controller(t, s, { retryMs: [150, 300] });
  c.start();
  await until(() => c.status().state === "failed", "failed");
  assert.equal(c.status().code, null, "a code controller.plus does not hold could never be found");
  // The studio's state is sent often; that alone must not send more requests.
  const before = s.requests.length;
  for (let i = 0; i < 20; i++) { c.sync(); await pause(2); }
  assert.ok(s.requests.length <= before + 1, `no request storm: ${s.requests.length - before} more`);
  s.control.fail = false;
  await until(() => c.status().state === "ready", "recovered", 600);
  assert.ok(s.codes.has(c.status().code), "shown once registered");
});

test("a failed renewal of a code the server still holds keeps showing it until it would expire", async (t) => {
  const s = await stub(t), { c } = controller(t, s, { renewMs: 60, retryMs: [60] });
  c.start();
  await until(() => c.status().state === "ready");
  s.control.fail = true;
  await until(() => c.status().state === "failed", "renewal failed");
  assert.equal(c.status().registered, true, "the code is still held for 10 minutes");
  assert.match(c.status().code, CODE);
});

test("a computer that slept past the ten minutes registers its code again as soon as it wakes", async (t) => {
  const s = await stub(t);
  let slept = 0;
  const { c } = controller(t, s, { clock: () => Date.now() + slept });
  c.start();
  await until(() => c.status().state === "ready", "registered");
  const code = c.status().code;
  for (let i = 0; i < 20; i++) c.sync();
  await pause(60);
  assert.equal(puts(s).length, 1, "nothing to do while controller.plus holds the code");
  // Asleep for eleven minutes: controller.plus forgot the code, and the timer that renews it (60 s) slept too.
  slept = 11 * 60000;
  s.codes.clear();
  c.sync(); c.sync();
  assert.equal(c.status().code, null, "no code that controller.plus does not know");
  assert.equal(c.status().state, "registering");
  for (let i = 0; i < 20; i++) c.sync();
  await until(() => c.status().state === "ready", "registered again");
  assert.equal(c.status().code, code, "the same code");
  assert.ok(s.codes.has(code));
  assert.equal(puts(s).length, 2, "registered once");
});

test("quitting deletes the code; one still being registered is cancelled first", async (t) => {
  const s = await stub(t), { c } = controller(t, s);
  c.start();
  await until(() => c.status().state === "ready");
  const code = c.status().code;
  await c.close();
  assert.equal((await s.lookup(code)).status, 404);
  assert.equal(c.status().code, null);
  assert.equal(c.status().state, "off");
  const s2 = await stub(t);
  s2.control.delayMs = 1500;
  const slow = createJoinCode({ origin: s2.origin, link: () => LINK, closeMs: 2500 });
  slow.start();
  await until(() => s2.requests.length === 1);
  const started = Date.now();
  s2.control.delayMs = 0;
  await slow.close();
  assert.ok(Date.now() - started < 1400, "the slow registration did not hold up quitting");
  await until(() => s2.requests.some((r) => r.method === "DELETE"), "deleted");
});

test("nothing is logged with the code or the link", async (t) => {
  const lines = [], saved = { log: console.log, error: console.error, warn: console.warn, info: console.info };
  for (const k of Object.keys(saved)) console[k] = (...a) => lines.push(a.join(" "));
  t.after(() => Object.assign(console, saved));
  const s = await stub(t), { c } = controller(t, s);
  c.start();
  await until(() => c.status().state === "ready");
  c.rotate();
  await until(() => c.status().state === "ready");
  s.control.fail = true;
  c.rotate();
  await until(() => c.status().state === "failed");
  await c.close();
  assert.deepEqual(lines, []);
});

// The bridge: the studio's code is the registered code; New code, removing a phone and quitting.
async function companion(t, s, { ask = true, remote = null } = {}) {
  const pairings = await openPairings(null), events = [];
  const app = createCompanion({ port: port++, host: "127.0.0.1", pairings, asset: async () => Buffer.from("test"), startHelper: false, onEvent: (e) => events.push(e),
    phoneSettings: memoryPhoneSettings({ askNewPhones: ask }), ...(remote ? { remote } : {}),
    joinCode: (handlers) => createJoinCode({ origin: s.origin, retryMs: [80], settleMs: 20, ...handlers }) });
  const address = await app.listen(), base = `http://127.0.0.1:${address.port}`;
  const sockets = [];
  t.after(async () => { for (const ws of sockets) ws.terminate(); await app.close(); });
  const owner = { Authorization: "Bearer " + app.ownerToken };
  const api = async (body) => { const r = await fetch(base + "/api/action", { method: "POST", headers: { ...owner, "Content-Type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
  const status = async () => (await fetch(base + "/api/status", { headers: owner })).json();
  // A phone that joins with the link the typed code gave it, exactly as a scanned QR code would.
  async function phoneFromCode(code, name = "Typed") {
    const found = await s.lookup(code);
    assert.equal(found.status, 200, "the code is found");
    const fields = new URLSearchParams(new URL(found.link).hash.slice(1));
    const frames = [], ws = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
    sockets.push(ws);
    ws.on("message", (d) => frames.push(JSON.parse(d)));
    ws.on("error", () => {});
    await new Promise((r) => ws.once("open", r));
    ws.send(JSON.stringify({ v: 1, type: "hello", role: "player", name, room: fields.get("room"), token: fields.get("token") }));
    await until(() => frames.some((f) => ["welcome", "error"].includes(f.type)), "welcome");
    return { ws, frames, id: frames.find((f) => f.type === "welcome")?.playerId };
  }
  const ready = () => until(async () => (await status()).joinCode?.state === "ready", "registered");
  return { app, events, api, status, base, phoneFromCode, ready };
}

test("the studio shows the registered code, and the code names exactly the QR's link", async (t) => {
  const s = await stub(t), c = await companion(t, s);
  await c.ready();
  const status = await c.status();
  assert.deepEqual([...s.codes.keys()], [status.joinCode.code]);
  assert.equal((await s.lookup(status.joinCode.code)).link, c.app.qrLink());
  assert.equal(status.joinURL, c.app.qrLink());
});

test("a phone that joins by code waits for the same approval as a scanned phone", async (t) => {
  const s = await stub(t), c = await companion(t, s, { ask: true });
  await c.ready();
  const p = await c.phoneFromCode((await c.status()).joinCode.code);
  assert.ok(p.id, "joined");
  const seat = async () => (await c.status()).room.players.find((x) => x.id === p.id);
  assert.equal((await seat()).approved, false, "waits for the owner");
  await until(() => p.frames.some((f) => f.type === "view" && /to let you in/.test(f.view.hint || "")), "told to wait");
  assert.equal((await c.api({ action: "let-in", playerId: p.id })).status, 200);
  assert.equal((await seat()).approved, true);
});

test("New code and removing a phone replace the typed code: the old one stops working at once", async (t) => {
  const s = await stub(t), c = await companion(t, s, { ask: false });
  await c.ready();
  const first = (await c.status()).joinCode.code;
  assert.equal((await c.api({ action: "rotate" })).status, 200);
  // The studio shows SCAN THE QR until the new code is registered, then the new code.
  const shownAfter = async (old) => { let code = null; await until(async () => { code = (await c.status()).joinCode.code; return code && code !== old; }, "a new code shown"); return code; };
  const second = await shownAfter(first);
  await until(() => s.codes.has(second) && !s.codes.has(first), "replaced");
  assert.equal((await s.lookup(first)).status, 404);
  assert.equal((await s.lookup(second)).link, c.app.qrLink(), "the new code names the new QR link");
  const p = await c.phoneFromCode(second, "Player");
  assert.ok(p.id);
  assert.equal((await c.api({ action: "remove", playerId: p.id })).status, 200);
  const third = await shownAfter(second);
  assert.notEqual(third, second, "a removed phone cannot come back by typing the code it saw");
  await until(() => s.codes.has(third) && !s.codes.has(second), "replaced after removing");
});

test("a join code replaced at twelve hours replaces the typed code too: the new one registered, the old one deleted", async (t) => {
  const s = await stub(t), pairings = await openPairings(null);
  let ahead = 0;
  const app = createCompanion({ port: port++, host: "127.0.0.1", pairings, asset: async () => Buffer.from("test"), startHelper: false, clock: () => Date.now() + ahead,
    joinCode: (handlers) => createJoinCode({ origin: s.origin, retryMs: [80], settleMs: 20, ...handlers }) });
  const address = await app.listen();
  t.after(() => app.close());
  const status = async () => (await fetch(`http://127.0.0.1:${address.port}/api/status`, { headers: { Authorization: "Bearer " + app.ownerToken } })).json();
  await until(async () => (await status()).joinCode?.code, "registered");
  const first = (await status()).joinCode.code;
  ahead = 12 * 3600000 + 1000;
  await until(async () => { const now = (await status()).joinCode?.code; return now && now !== first; }, "a new typed code after the expiry", 800);
  const second = (await status()).joinCode.code;
  await until(() => !s.codes.has(first) && s.codes.has(second), "replaced at controller.plus");
  assert.equal((await s.lookup(second)).link, app.qrLink(), "the new code names the new QR link");
  assert.equal((await s.lookup(first)).status, 404);
});

test("a new relay room is registered under the same code", async (t) => {
  const s = await stub(t);
  let handlers, state = { state: "connecting", joinURL: null };
  const remote = (h) => { handlers = h; return { start() {}, close() {}, rotate() {}, status: () => ({ ...state }), view() {}, feedback() { return true; }, remove() {} }; };
  const c = await companion(t, s, { remote });
  await c.ready();
  const code = (await c.status()).joinCode.code;
  state = { state: "ready", joinURL: "https://controller.plus/#v=1&room=R4K7Q2&token=" + "t".repeat(22) + "&path=%2Frelay%2Fws" };
  handlers.change();
  await until(async () => /relay=R4K7Q2(~|%7E)t{22}/.test((await s.lookup(code)).link || ""), "relay registered");
  assert.equal((await c.status()).joinCode.code, code, "same code");
  assert.equal((await s.lookup(code)).link, c.app.qrLink());
});

test("the code names the relay the room is really on, and follows the room when it moves", async (t) => {
  const s = await stub(t);
  let handlers, state = { state: "connecting", joinURL: null };
  const remote = (h) => { handlers = h; return { start() {}, close() {}, rotate() {}, status: () => ({ ...state }), view() {}, feedback() { return true; }, remove() {} }; };
  const c = await companion(t, s, { remote });
  await c.ready();
  const code = (await c.status()).joinCode.code;
  const fields = async () => new URLSearchParams(new URL((await s.lookup(code)).link).hash.slice(1));
  // The nearest listed relay holds the room.
  state = { state: "ready", origin: "https://na1.controller.plus", joinURL: "https://na1.controller.plus/#v=1&room=NA2345&token=" + "n".repeat(22) + "&path=%2Frelay%2Fws" };
  handlers.change();
  await until(async () => (await fields()).get("relayorigin") === "https://na1.controller.plus", "registered on the room's relay");
  assert.equal((await fields()).get("relay"), "NA2345~" + "n".repeat(22));
  // Nobody was in it, so the room moved to controller.plus: the same code now names that room.
  state = { state: "ready", origin: "https://controller.plus", joinURL: "https://controller.plus/#v=1&room=EU2345&token=" + "e".repeat(22) + "&path=%2Frelay%2Fws" };
  handlers.change();
  await until(async () => (await fields()).get("relay") === "EU2345~" + "e".repeat(22), "follows the move");
  assert.equal((await fields()).get("relayorigin"), null, "controller.plus needs no relayorigin");
  assert.equal((await c.status()).joinCode.code, code, "same code");
  assert.equal((await s.lookup(code)).link, c.app.qrLink());
  // Codes are kept at controller.plus whichever relay holds the room.
  assert.ok(s.requests.length > 0 && s.requests.every((r) => r.method !== "PUT" || r.code === code));
});

test("quitting the app deletes its code", async (t) => {
  const s = await stub(t), c = await companion(t, s);
  await c.ready();
  const code = (await c.status()).joinCode.code;
  await c.app.close();
  assert.equal((await s.lookup(code)).status, 404);
});

test("when registration fails the studio keeps the QR and shows no code (SCAN THE QR) until it is registered", async (t) => {
  const s = await stub(t);
  s.control.fail = true;
  const c = await companion(t, s);
  await until(async () => (await c.status()).joinCode?.state === "failed", "failed");
  const status = await c.status();
  assert.equal(status.joinCode.code, null);
  const qr = await fetch(c.base + "/api/qr", { headers: { Authorization: "Bearer " + c.app.ownerToken } });
  assert.equal(qr.status, 200, "the QR code is still there");
  s.control.fail = false;
  await until(async () => (await c.status()).joinCode?.code, "registered as soon as it can", 800);
  assert.ok(s.codes.has((await c.status()).joinCode.code));
});

test("without a typed-code service (tests, self-builds with the relay off) the studio keeps the room code", async (t) => {
  const pairings = await openPairings(null);
  const app = createCompanion({ port: port++, host: "127.0.0.1", pairings, asset: async () => Buffer.from("test"), startHelper: false });
  const address = await app.listen();
  t.after(() => app.close());
  const status = await (await fetch(`http://127.0.0.1:${address.port}/api/status`, { headers: { Authorization: "Bearer " + app.ownerToken } })).json();
  assert.equal(status.joinCode, null);
});

test("the phone page served on this Wi-Fi may look a typed code up at controller.plus", async (t) => {
  const pairings = await openPairings(null);
  const app = createCompanion({ port: port++, host: "127.0.0.1", pairings, asset: async () => Buffer.from("test"), startHelper: false });
  const address = await app.listen();
  t.after(() => app.close());
  const r = await fetch(`http://127.0.0.1:${address.port}/health`);
  assert.match(r.headers.get("content-security-policy"), /connect-src 'self' https:\/\/controller\.plus ws: wss:/);
  // Its practice games are WebAssembly; nothing may run JavaScript from a text.
  assert.match(r.headers.get("content-security-policy"), /script-src 'self' 'wasm-unsafe-eval';/);
});
