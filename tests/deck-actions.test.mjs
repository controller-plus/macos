import "./support/reserved-ports.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { run } from "../runtime/deck-actions.mjs";

function fake(platform) {
  const native = [], calls = [], states = [];
  const context = { platform, native: c => { native.push(c); }, onState: s => states.push(s), execFile(file, args, options, callback) {
    calls.push({ file, args, options });
    callback(null, args[0] === "get-sink-volume" ? "Volume: front-left: 32768 / 50% / -18.06 dB" : args[0]?.includes("mute") ? "Mute: yes\n" : "");
  } };
  return { context, native, calls, states };
}
test("hotkeys, text and media send exactly the native commands and never launch a process", async () => {
  const f = fake("darwin");
  assert.deepEqual(await run({ type: "hotkey", keys: ["cmd", "shift", "KeyT"] }, f.context), { ok: true });
  assert.deepEqual(f.native.shift(), { type: "system", action: "hotkey", keys: ["cmd", "shift", "KeyT"] });
  assert((await run({ type: "text", text: "Hello\n日本語 \"quote\"" }, f.context)).ok);
  assert.equal(f.native.shift().text, "Hello\n日本語 \"quote\"");
  for (const [key, native] of [["play-pause", "MediaPlayPause"], ["next", "MediaNext"], ["previous", "MediaPrevious"]]) {
    await run({ type: "media", key }, f.context);
    assert.deepEqual(f.native.splice(0), [{ type: "system", action: "key", key: native, down: true }, { type: "system", action: "key", key: native, down: false }]);
  }
  assert.equal(f.calls.length, 0);
});
test("macOS and Windows audio use endpoint commands; page actions carry only an ID", async () => {
  for (const platform of ["darwin", "win32"]) {
    const f = fake(platform);
    for (const [type, ops] of [["volume", ["up", "down", "mute", "set"]], ["mic", ["toggle", "mute", "unmute"]]]) for (const op of ops) {
      const extra = op === "set" ? { value: .4 } : {};
      assert((await run({ type, op, ...extra }, f.context)).ok);
      assert.deepEqual(f.native.pop(), { type: "audio", op: type + "-" + op, ...extra });
    }
    assert.equal(f.calls.length, 0);
    assert.deepEqual(await run({ type: "page", page: "main" }, f.context), { ok: true, page: "main" });
  }
});
test("Linux audio has fixed pactl arguments and reports actual queried state", async () => {
  const cases = [["volume", "up", ["set-sink-volume", "@DEFAULT_SINK@", "+5%"]], ["volume", "down", ["set-sink-volume", "@DEFAULT_SINK@", "-5%"]], ["volume", "mute", ["set-sink-mute", "@DEFAULT_SINK@", "toggle"]], ["volume", "set", ["set-sink-volume", "@DEFAULT_SINK@", "42%"]], ["mic", "toggle", ["set-source-mute", "@DEFAULT_SOURCE@", "toggle"]], ["mic", "mute", ["set-source-mute", "@DEFAULT_SOURCE@", "1"]], ["mic", "unmute", ["set-source-mute", "@DEFAULT_SOURCE@", "0"]]];
  for (const [type, op, args] of cases) {
    const f = fake("linux"); assert((await run({ type, op, ...(op === "set" ? { value: .42 } : {}) }, f.context)).ok);
    assert.deepEqual(f.calls[0].args, args); assert(f.calls.every(c => c.file === "pactl" && c.options.shell === false && c.options.timeout === 5000));
    assert.deepEqual(f.states, [{ type: "audio-state", volume: .5, muted: true, micMuted: true }]);
  }
});
test("open uses argv boundaries and Windows ShellExecute; shell punctuation stays literal", async () => {
  const cases = [["darwin", "app", "com.example.Editor", "open", ["-b", "com.example.Editor"]], ["darwin", "file", "/tmp/a;$(x) & b.txt", "open", ["/tmp/a;$(x) & b.txt"]], ["darwin", "url", "https://example.test/?x=1&y=2", "open", ["https://example.test/?x=1&y=2"]], ["linux", "app", "/usr/share/applications/a.desktop", "gio", ["launch", "/usr/share/applications/a.desktop"]], ["linux", "file", "/tmp/a file.txt", "xdg-open", ["/tmp/a file.txt"]]];
  for (const [platform, kind, value, file, args] of cases) {
    const f = fake(platform); assert((await run({ type: "open", target: { kind, value } }, f.context)).ok); assert.deepEqual([f.calls[0].file, f.calls[0].args, f.calls[0].options.shell], [file, args, false]);
  }
  const f = fake("win32"); const value = 'C:\\Test & literal\\hello.exe';
  assert((await run({ type: "open", target: { kind: "app", value } }, f.context)).ok);
  assert.deepEqual(f.native, [{ type: "open", target: value }]); assert.equal(f.calls.length, 0);
  const alias = []; assert((await run({ type: "open", target: { kind: "url", value: "https://example.test" } }, { platform: "darwin", open: (f, a, o, cb) => { alias.push(a); cb(null); } })).ok); assert.equal(alias.length, 1);
});
test("Steam launch routes are exact, and all rejected actions have zero effects", async () => {
  for (const platform of ["darwin", "win32", "linux"]) for (const [op, value] of [["launch", "steam://rungameid/42"], ["library", "steam://open/games"], ["bigpicture", "steam://open/bigpicture"]]) {
    const f = fake(platform); assert((await run({ type: "steam", op, ...(op === "launch" ? { appId: "42" } : {}) }, f.context)).ok);
    assert.equal(platform === "win32" ? f.native[0].target : f.calls[0].args[0], value);
  }
  for (const action of [{ type: "open", target: { kind: "url", value: "file:///tmp/test" } }, { type: "open", target: { kind: "url", value: "javascript:bad()" } }, { type: "steam", op: "launch", appId: "1&calc" }, { type: "hotkey", keys: ["MetaLeft", "KeyW"] }]) {
    const f = fake("win32"); assert.equal((await run(action, f.context)).ok, false); assert.deepEqual([f.calls, f.native], [[], []]);
  }
  assert.equal((await run({ type: "text", text: "test" }, { native: () => false })).error, "native_unavailable");
  assert.equal((await run({ type: "open", target: { kind: "url", value: "https://example.test" } }, { platform: "linux", execFile: (f, a, o, cb) => cb(new Error("missing tool")) })).error, "action_failed");
});
test("keys that are not set up yet save and do nothing", async () => {
  for (const action of [{ type: "hotkey", keys: [] }, { type: "text", text: "" }, { type: "open", target: { kind: "app", value: "" } }, { type: "steam", op: "launch" }]) {
    const f = fake("darwin"); const result = await run(action, f.context);
    assert.equal(result.ok, true); assert.equal(result.unset, true); assert.deepEqual([f.calls, f.native], [[], []]);
  }
});
