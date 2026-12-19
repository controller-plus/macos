import "./support/reserved-ports.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createDeckStore, openDecks, validateDeck, validateAction, starterDecks } from "../runtime/decks.mjs";

const sample = () => ({ name: "Tools", pages: [{ name: "Main", keys: [{ label: "Close", action: { type: "hotkey", keys: ["ctrl", "KeyW"] } }] }] });
async function folder(t) { const d = await fs.mkdtemp(path.join(os.tmpdir(), "cp-decks-")); t.after(() => fs.rm(d, { recursive: true, force: true })); return d; }
test("deck store assigns IDs, isolates copies, materializes starters and persists choices atomically", async t => {
  const d = await folder(t), store = await openDecks(d, { games: [], platform: "darwin", installed: null });
  assert.equal(store.list().length, 7);
  const media = store.get("media"); media.name = "My media";
  await store.save(media); assert.equal(store.list().length, 7); assert.equal(starterDecks()[0].name, "Everyday"); assert.equal(starterDecks()[1].name, "Media");
  const created = await store.save(sample()); assert(created.id && created.pages[0].id && created.pages[0].keys[0].id);
  created.name = "Changed outside"; assert.equal(store.get(created.id).name, "Tools");
  assert.deepEqual(store.choiceFor("new"), { kind: "gamepad" });
  await Promise.all([store.assign("phone-a", { kind: "deck", deckId: created.id }), store.assign("phone-b", { kind: "trackpad" })]);
  const again = await openDecks(d, { games: [], installed: null }); assert.equal(again.choiceFor("phone-a").deckId, created.id);
  assert.equal(again.get("media").name, "My media");
  assert.equal((await fs.stat(path.join(d, "decks-3.json"))).mode & 0o777, 0o600);
  assert.deepEqual(await fs.readdir(d), ["decks-3.json"]);
  await again.forget("phone-b"); assert.equal(again.choiceFor("phone-b").kind, "gamepad");
  assert(await again.remove(created.id)); assert.equal(again.choiceFor("phone-a").kind, "gamepad"); assert.equal(await again.remove("missing"), false);
});
test("corrupt decks are preserved and write failure does not change state or poison the queue", async t => {
  const d = await folder(t); await fs.writeFile(path.join(d, "decks.json"), "{broken");
  const store = await openDecks(d, { games: [], installed: null }); assert.equal(store.list().length, 7);
  assert.equal(await fs.readFile(path.join(d, "decks.json"), "utf8"), "{broken"); assert.match(store.warning,/decks.json/); await assert.rejects(store.save(sample()),/Could not read/);
  let fail = true; const memory = createDeckStore({ write: async () => { if (fail) throw new Error("disk full"); } });
  await assert.rejects(memory.save(sample()), /disk full/); assert.equal(memory.list().length, 7);
  fail = false; await memory.save(sample()); assert.equal(memory.list().length, 8);
  await assert.rejects(memory.assign("__proto__", { kind: "trackpad" }));
  await assert.rejects(memory.assign("phone", { kind: "deck", deckId: "missing" }));
});
test("strict deck schema validates bounds, duplicate IDs, references, images and unknown fields", () => {
  const valid = validateDeck(sample()); assert.equal(valid.columns, 5); assert.equal(valid.rows, 3);
  for (const mutate of [d => d.columns = 2, d => d.columns = 9, d => d.rows = 1, d => d.rows = 6, d => d.name = "x".repeat(25), d => d.pages[0].keys[0].label = "x".repeat(15), d => d.pages = [], d => d.pages = Array(13).fill(d.pages[0]), d => d.pages[0].keys = Array(33).fill(d.pages[0].keys[0]), d => d.pages[0].keys[0].color = "red", d => d.pages[0].keys[0].image = "../file", d => d.pages[0].followApp = { bad: "app" }, d => d.extra = true, d => d.pages[0].keys[0].action.extra = "ignored", d => d.pages[0].keys[0].action = { type: "page", page: "missing" }, d => delete d.pages[0].keys[0], d => d.name = "a\nb", d => d.id = "../x"]) { const d = sample(); mutate(d); assert.throws(() => validateDeck(d)); }
  const duplicate = structuredClone(valid); duplicate.pages.push(structuredClone(duplicate.pages[0])); assert.throws(() => validateDeck(duplicate));
  const keys = structuredClone(valid); keys.pages[0].keys.push(structuredClone(keys.pages[0].keys[0])); assert.throws(() => validateDeck(keys));
  const bounds = sample(); bounds.columns = 8; bounds.rows = 5;
  bounds.pages = Array.from({ length: 12 }, (_, i) => ({ id: "p" + i, name: "Page", keys: Array.from({ length: 32 }, (_, j) => ({ id: "k" + j, label: "Key", action: { type: "page", page: "p0" } })) }));
  assert.equal(validateDeck(bounds).pages[11].keys.length, 32);
});
test("action validation rejects commands, extra fields, nonfinite levels and disallowed schemes", () => {
  const bad = [{ type: "shell", command: "echo bad" }, { type: "hotkey", keys: ["MetaLeft", "KeyW"] }, { type: "hotkey", keys: ["ctrl"] }, { type: "hotkey", keys: ["ctrl", "KeyW", "KeyT"] }, { type: "volume", op: "set", value: NaN }, { type: "volume", op: "set", value: 2 }, { type: "volume", op: "up", value: .5 }, { type: "text", text: "a\0b" }, { type: "text", text: "x".repeat(1025) }, { type: "steam", op: "launch", appId: "12;open" }, { type: "steam", op: "library", appId: "12" }];
  for (const value of ["javascript:alert(1)", "data:text/plain,hi", "file:///etc/passwd", "mailto:user@example.test", "https://user:pass@example.test", "--help"]) bad.push({ type: "open", target: { kind: "url", value } });
  for (const a of bad) assert.throws(() => validateAction(a), JSON.stringify(a));
  for (const keys of [["cmd", "KeyW"], ["win", "KeyR"], ["ControlLeft", "ShiftRight", "KeyT"]]) assert.deepEqual(validateAction({ type: "hotkey", keys }).keys, keys);
});
test("starters use platform modifiers and fit installed Steam games into twelve pages", () => {
  for (const [platform, mod] of [["darwin", "cmd"], ["win32", "ctrl"], ["linux", "ctrl"]]) {
    const decks = starterDecks(platform, Array.from({ length: 200 }, (_, i) => ({ appId: String(100 + i), name: "Installed game " + i })));
    assert.equal(decks.find(d => d.id === "browser").pages[0].keys.find(k=>k.id==="new").action.keys[0], mod);
    const steam = decks.find(d => d.id === "steam"); assert.equal(steam.pages.length, 12); assert.equal(steam.pages[0].keys[2].action.appId, "100");
  }
});
