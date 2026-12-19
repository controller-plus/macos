import "./support/reserved-ports.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { ALLOWED_KEYS, LEGACY_KEYS } from "../runtime/web/preset-model.mjs";

// Each independent desktop repository checks its own native table. In a workspace with all
// three repositories, also compare every native injector against the same public allowlist.
const repos = new URL("../../", import.meta.url);
for (const [platform, relative] of [["macos", "Sources/InputHelper.swift"], ["windows", "src/input_helper.c"], ["linux", "src/input_helper.c"]]) {
  test(platform + " native key table covers every preset key with distinct left/right modifiers", async t => {
    let source;
    try { source = await fs.readFile(platform === "macos" ? new URL("../" + relative, import.meta.url) : new URL(platform + "/" + relative, process.env.PLATFORM_SOURCE_ROOT ? new URL("file://" + process.env.PLATFORM_SOURCE_ROOT + "/") : repos), "utf8"); }
    catch (error) { if (error.code === "ENOENT") return t.skip("Sibling platform source is not in this standalone checkout."); throw error; }
    const entries = platform === "macos"
      ? [...source.matchAll(/"([A-Za-z0-9]+)":\s*(\d+)/g)].map(m => [m[1], m[2]])
      : [...source.matchAll(/\{"([A-Za-z0-9]+)",\s*([A-Z_0-9]+|'[A-Z0-9]')\}/g)].map(m => [m[1], m[2]]);
    const table = new Map(entries);
    for (const key of platform === "macos" ? ALLOWED_KEYS : LEGACY_KEYS) assert(table.has(key), platform + " is missing " + key);
    for (const modifier of ["Shift", "Control", "Alt"]) assert.notEqual(table.get(modifier + "Left"), table.get(modifier + "Right"));
    // Older sibling helpers offer their shared table until they advertise supportedKeys; one that
    // advertises its own list (Windows and Linux since 1.11) may press the left and right system keys.
    if (platform !== "macos" && !/supportedKeys/.test(source)) for (const key of ["Meta", "MetaLeft", "MetaRight", "OSLeft", "OSRight"]) assert(!table.has(key));
    else if (platform !== "macos") { assert(!table.has("Meta") && !table.has("OSLeft") && !table.has("OSRight")); if (table.has("MetaLeft")) assert.notEqual(table.get("MetaLeft"), table.get("MetaRight")); }
    else for (const key of ["MetaLeft", "MetaRight", "Delete", "Home", "End", "PageUp", "PageDown", "NumpadEnter", "Numpad9"]) assert(table.has(key));
    if (platform === "linux") {
      assert.match(source, /UI_SET_KEYBIT,key_codes\[k\]\.code/, "uinput enables the whole key table");
      assert.match(source, /UI_SET_KEYBIT,BTN_MIDDLE/);
    }
    if (platform === "windows") {
      assert.match(source, /KEYEVENTF_EXTENDEDKEY/);
      assert.match(source, /MOUSEEVENTF_MIDDLEUP/);
    }
  });
}
