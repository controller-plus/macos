import "./support/reserved-ports.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createDeckStore, openDecks, validateDeck, validateAction } from "../runtime/decks.mjs";
import { run } from "../runtime/deck-actions.mjs";
import { keyState, enrichDeckSurface } from "../runtime/deck-live.mjs";
import { deckSurface } from "../runtime/web/deck-surface.mjs";
import { streamingDeck, exportDeck, importDeck, discordPreset } from "../runtime/deck-presets.mjs";
import { createSecretStore } from "../runtime/deck-secrets.mjs";
import { createSounds, MAX_SOUND_BYTES } from "../runtime/deck-sounds.mjs";
import { connectionSettings } from "../runtime/deck-settings.mjs";
import { pause } from "./deck-fixtures.mjs";
const draft = () => ({ name: "Test", pages: [{ name: "Main", keys: [{ label: "Count", action: { type: "counter", id: "wins", op: "add" }, hold: { type: "counter", id: "wins", op: "sub" }, double: { type: "counter", id: "wins", op: "reset" }, light: "obs-live" }] }] });
async function folder(t) { const directory = await fs.mkdtemp(path.join(os.tmpdir(), "cp-streaming-")); t.after(() => fs.rm(directory, { recursive: true, force: true })); return directory; }

// The keys of a deck page: the one block of screens, wherever it stands in the layout.
const keysOf = surface => { const find = n => n.shape === 'screen' ? n : (n.children || []).map(find).find(Boolean); return find(surface.root); };
test("streaming schemas enforce exact shapes, bounded values, no nested multi-actions and all gesture references", () => {
  assert(validateDeck(draft()));
  const good = [{ type: "multi", steps: [{ delay: 10000, action: { type: "obs", op: "stream-start" } }] }, { type: "timer", id: "break", op: "start", seconds: 86400 }, { type: "sound", file: "sound-id", mode: "loop", volume: 0 }, { type: "light", device: "studio", op: "brightness", value: 100 }, { type: "streamerbot", action: "a-b", name: "Action" }];
  for (const a of good) { assert.deepEqual(validateAction(a), a); assert.throws(() => validateAction({ ...a, password: "not-allowed" })); }
  const bad = [
    { type: "multi", steps: [{ delay: 0, action: good[0] }] }, { type: "multi", steps: Array(17).fill(good[0].steps[0]) },
    { type: "multi", steps: [{ delay: -1, action: { type: "media", key: "next" } }] }, { type: "multi", steps: [{ delay: 10001, action: { type: "media", key: "next" } }] },
    { type: "obs", op: "__proto__" }, { type: "obs", op: "scene", scene: "" }, { type: "obs", op: "scene", scene: "x".repeat(257) }, { type: "obs", op: "stream-start", scene: "No" },
    { type: "counter", id: "__proto__", op: "add" }, { type: "counter", id: "wins", op: "add", step: NaN }, { type: "counter", id: "wins", op: "reset", step: 2 },
    { type: "counter", id: "toString", op: "add" }, { type: "timer", id: "hasOwnProperty", op: "start" },
    { type: "timer", id: "break", op: "start", seconds: 86401 }, { type: "timer", id: "break", op: "stop", seconds: 1 },
    { type: "light", device: "studio", op: "on", value: 2 }, { type: "sound", file: "../escape", mode: "play" }, { type: "sound", file: "ok", mode: "play", volume: 2 },
  ];
  for (const a of bad) assert.throws(() => validateAction(a), JSON.stringify(a));
  for (const light of ["obs-live", "obs-rec", "obs-replay", "obs-scene:Game", "obs-mute:Mic", "mic", "mute"]) { const d = draft(); d.pages[0].keys[0].light = light; assert(validateDeck(d)); }
  for (const light of ["obs-mute:", "obs-scene:\n", "invalid", "obs-live:extra"]) { const d = draft(); d.pages[0].keys[0].light = light; assert.throws(() => validateDeck(d)); }
  const missing = draft(); missing.pages[0].keys[0].hold = { type: "multi", steps: [{ delay: 0, action: { type: "page", page: "missing" } }] }; assert.throws(() => validateDeck(missing), /missing page/);
  assert.throws(() => validateAction(JSON.parse('{"type":"counter","id":"wins","op":"add","__proto__":{}}')));
  for (let n = 13; n <= 24; n++) assert.deepEqual(validateAction({ type: "hotkey", keys: [`F${n}`] }).keys, [`F${n}`]);
  assert.deepEqual(validateAction({ type: "multi", steps: [] }), { type: "multi", steps: [] });
});
test("counter and countdown values persist, resume by wall clock and remain scoped to a deck", async t => {
  const directory = await folder(t); let now = 100000;
  const store = await openDecks(directory, { games: [], clock: () => now }), deck = await store.save(draft());
  for (const op of ["add", "add", "sub"]) await store.updateValue(deck.id, { type: "counter", id: "wins", op, step: 2 });
  assert.equal(store.values(deck.id).counters.wins, 2);
  await store.updateValue(deck.id, { type: "timer", id: "break", op: "start", seconds: 10 }); now += 3100;
  assert.equal(store.values(deck.id).timers.break.remaining, 7); assert.equal(store.values(deck.id).timers.break.running, true);
  const reopened = await openDecks(directory, { games: [], clock: () => now }); assert.equal(reopened.values(deck.id).counters.wins, 2); assert.equal(reopened.values(deck.id).timers.break.remaining, 7);
  await reopened.updateValue(deck.id, { type: "timer", id: "break", op: "stop" }); now += 2000; assert.equal(reopened.values(deck.id).timers.break.remaining, 7);
  await reopened.updateValue(deck.id, { type: "timer", id: "break", op: "start" }); now += 8000; assert.equal(reopened.values(deck.id).timers.break.running, false); assert.equal(reopened.values(deck.id).timers.break.remaining, 0);
  await reopened.updateValue(deck.id, { type: "timer", id: "break", op: "reset" }); assert.equal(reopened.values(deck.id).timers.break.remaining, 10);
  await reopened.updateValue(deck.id, { type: "counter", id: "wins", op: "reset" }); assert.equal(reopened.values(deck.id).counters.wins, 0);
  assert.deepEqual(reopened.values("media"), { counters: {}, timers: {} });
  await reopened.remove(deck.id); assert.deepEqual(reopened.values(deck.id), { counters: {}, timers: {} });
  assert.equal((await fs.stat(path.join(directory, "decks-3.json"))).mode & 0o777, 0o600);
});
test("multi-actions wait before each step, stop on failure or revocation, and persist values through the runner", async () => {
  const decks = createDeckStore(), deck = await decks.save(draft()), seen = [];
  const multi = { type: "multi", steps: [{ action: { type: "counter", id: "wins", op: "add" }, delay: 0 }, { action: { type: "text", text: "two" }, delay: 35 }] };
  const start = Date.now(); assert((await run(multi, { decks, deckId: deck.id, native: c => seen.push(c) })).ok); assert(Date.now() - start >= 30); assert.equal(decks.values(deck.id).counters.wins, 1); assert.equal(seen[0].text, "two");
  let current = true; const work = run(multi, { decks, deckId: deck.id, native: c => seen.push(c), isCurrent: () => current }); await pause(5); current = false; assert.equal((await work).cancelled, true); assert.equal(seen.length, 1);
  const result = await run({ type: "multi", steps: [{ delay: 0, action: { type: "text", text: "blocked" } }, { delay: 0, action: { type: "counter", id: "wins", op: "add" } }] }, { decks, deckId: deck.id, native: () => false }); assert.equal(result.ok, false); assert.equal(decks.values(deck.id).counters.wins, 2);
  const a = { type: "obs", op: "stream-start" }; await run(a, { obs: { run: value => seen.push(value) } }); assert.deepEqual(seen.at(-1), a);
  assert.equal((await run({ type: "hotkey", keys: ["F24"] }, { platform: "darwin", native: () => assert.fail("unsupported key must not be sent") })).error, "unsupported_hotkey");
});
test("surface enrichment provides light aliases, active scenes, recording, uptime and value badges without actions", () => {
  const states = { mic: true, mute: false, obs: { live: true, recording: true, recordPaused: true, replayActive: true, scene: "Game", muted: { Microphone: true }, stats: { streamDuration: 3731, fps: 60 } }, counters: { wins: 4 }, timers: { break: { remaining: 93, running: true } } };
  for (const light of ["mic", "obs-live", "obs-rec", "obs-replay", "obs-scene:Game", "obs-mute:Microphone"]) assert.equal(keyState({ light }, states).lit, true);
  assert.equal(keyState({ toggle: "mic" }, states).selected, true); assert.equal(keyState({ light: "mute", toggle: "mic" }, states).lit, false);
  assert.equal(keyState({ light: "obs-live" }, states).badge, "LIVE 1:02:11"); assert.equal(keyState({ light: "obs-rec" }, states).badge, "PAUSED");
  assert.equal(keyState({ light: "obs-live" }, states).badgeTone, "alert"); assert.equal(keyState({ light: "obs-rec" }, states).badgeTone, undefined);
  assert.equal(keyState({ action: { type: "timer", id: "break" } }, states).badge, "1:33");
  const deck = validateDeck(draft()), original = deckSurface(deck), view = enrichDeckSurface(structuredClone(original), deck, states), cell = keysOf(view.surface).keys[0];
  assert.equal(cell.badge, "4"); assert.equal(cell.lit, true); assert.equal(cell.action, undefined); assert.deepEqual(cell.payload, { page: deck.pages[0].id, key: deck.pages[0].keys[0].id }); assert.equal(view.surface.root.children.length, original.surface.root.children.length);
});
test("streaming deck stays within existing limits; Discord chooses unused platform-supported F keys", () => {
  const deck = streamingDeck({ scenes: Array.from({ length: 400 }, (_, i) => `Scene ${i}`), inputs: Array.from({ length: 400 }, (_, i) => `Microphone ${i}`) });
  assert.equal(deck.pages.length, 12); assert(deck.pages.every(p => p.keys.length <= deck.columns * deck.rows)); assert.equal(deck.pages[0].keys[0].action.op, "stream-start"); assert.equal(deck.pages[0].keys[0].hold.op, "stream-stop");
  const d = draft(); d.pages[0].keys[0].hold = { type: "hotkey", keys: ["F13"] }; assert.equal(discordPreset([validateDeck(d)], "deafen").key, "F14");
  const full = { name: "Used", pages: [{ name: "Keys", keys: Array.from({ length: 8 }, (_, i) => ({ label: "Used", action: { type: "hotkey", keys: [`F${i + 13}`] } })) }] };
  assert.throws(() => discordPreset([validateDeck(full)], "mute", "darwin"), /exhausted/); assert.equal(discordPreset([validateDeck(full)], "mute", "win32").key, "F21");
});
test("portable decks remove local assets and settings and regenerate every ID including page references", () => {
  const deck = validateDeck({ id: "share", name: "Share", pages: [{ id: "main", name: "Main", followApp: { mac: "com.test.Private" }, keys: [
    { id: "sound", label: "Sound", image: "asset-id", action: { type: "sound", file: "sound-id", mode: "play" } },
    { id: "nav", label: "Next", action: { type: "multi", steps: [{ delay: 0, action: { type: "page", page: "next" } }] }, hold: { type: "open", target: { kind: "file", value: "/private/example.txt" } } },
  ] }, { id: "next", name: "Next", keys: [{ id: "count", label: "Wins", action: { type: "counter", id: "wins", op: "add" }, double: { type: "counter", id: "wins", op: "reset" } }] }] });
  const exported = exportDeck(deck), imported = importDeck(exported);
  assert(!JSON.stringify(exported).includes("/private")); assert.equal(exported.deck.pages[0].followApp, undefined); assert.equal(exported.deck.pages[0].keys[0].image, undefined); assert.deepEqual(exported.deck.pages[0].keys[0].action, { type: "hotkey", keys: [] });
  assert.notEqual(imported.id, deck.id); assert.notEqual(imported.pages[0].keys[0].id, "sound"); assert.equal(imported.pages[0].keys[1].action.steps[0].action.page, imported.pages[1].id); assert.notEqual(imported.pages[1].keys[0].action.id, "wins"); assert.equal(imported.pages[1].keys[0].action.id, imported.pages[1].keys[0].double.id);
  assert.throws(() => importDeck({ ...exported, settings: { password: "not-accepted" } }));
});
test("credential backends use stdin, private fallback files and explicit clearing without real keychain access", async t => {
  const directory = await folder(t), calls = []; let stored = "";
  const secrets = createSecretStore({ directory, platform: "darwin", service: "plus.controller.test-only", command: async (file, args, input) => { calls.push({ file, args, input }); if (args[0] === "-i") stored = "test secret"; return args[0] === "find-generic-password" ? stored + "\n" : ""; } });
  assert.equal(await secrets.save("obs", "test secret"), "keychain"); assert(!JSON.stringify(calls[0].args).includes("test secret")); assert.equal(await secrets.read("obs", "keychain"), "test secret"); assert.equal(await secrets.save("obs", "", "keychain"), "none"); assert(calls.some(c => c.args[0] === "delete-generic-password"));
  const fallback = createSecretStore({ directory, platform: "linux", command: async () => { throw new Error("test unavailable"); } });
  assert.equal(await fallback.save("obs", "fixture only"), "file"); assert.equal(await fallback.read("obs", "file"), "fixture only"); assert.equal((await fs.stat(path.join(directory, "obs.credential.json"))).mode & 0o777, 0o600);
  assert.equal(await fallback.save("obs", "", "file"), "none"); await assert.rejects(fs.stat(path.join(directory, "obs.credential.json")), { code: "ENOENT" });
  const dpapiCalls = [], dpapi = createSecretStore({ directory, platform: "win32", command: async (_, args, input) => { dpapiCalls.push(args); return input; } });
  assert.equal(await dpapi.save("streamerbot", "test windows"), "dpapi"); assert.equal(await dpapi.read("streamerbot", "dpapi"), "test windows"); assert(dpapiCalls[0].at(-1).includes("CurrentUser"));
  for (const value of [{ host: "http://127.0.0.1", port: 4455, password: "" }, { host: "127.0.0.1", port: 0, password: "" }, { host: "127.0.0.1", port: 4455, password: "line\nbreak" }]) assert.throws(() => connectionSettings(value));
});
test("sound uploads cap streamed bytes, inspect signatures, isolate file IDs and never send paths from phones", async t => {
  const directory = await folder(t), sounds = createSounds({ directory }), wav = Buffer.concat([Buffer.from("RIFF0000WAVE"), Buffer.alloc(32)]);
  const result = await sounds.upload(Readable.from([wav]), "test.wav", "audio/wav"); assert.equal(result.file, result.id); const file = await sounds.resolve(result.id); assert.equal(path.dirname(file), path.join(directory, "sounds")); assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  const sent = []; assert((await run({ type: "sound", file: result.id, mode: "loop", volume: .25 }, { sounds, native: c => sent.push(c) })).ok); assert.deepEqual(sent, [{ type: "sound", id: result.id, file, mode: "loop", volume: .25 }]);
  await assert.rejects(sounds.upload(Readable.from([Buffer.alloc(MAX_SOUND_BYTES), Buffer.alloc(1)]), "test.wav", "audio/wav"), /too_large/);
  for (const [name, type, bytes] of [["../escape.wav", "audio/wav", wav], ["test.exe", "audio/wav", wav], ["test.wav", "text/plain", wav], ["test.wav", "audio/wav", Buffer.from("not audio data")]]) await assert.rejects(sounds.upload(Readable.from([bytes]), name, type), /invalid_audio/);
  await assert.rejects(sounds.resolve("../escape")); const id = "a".repeat(24); await fs.symlink(file, path.join(directory, "sounds", id + ".wav")); await assert.rejects(sounds.resolve(id), /not_found/);
});
