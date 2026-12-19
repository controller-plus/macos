import "./support/reserved-ports.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

// Source contract checks only: native helpers must report every reset without running OS input.
const repos = new URL("../../", import.meta.url);
for (const [platform, relative] of [["macos", "Sources/InputHelper.swift"], ["windows", "src/input_helper.c"], ["linux", "src/input_helper.c"]]) {
  test(platform + " helper reports completed resets, permission state and startup", async t => {
    let source;
    try { source = await fs.readFile(new URL(platform + "/" + relative, repos), "utf8"); }
    catch (error) { if (error.code === "ENOENT") return t.skip("Sibling platform source is not in this standalone checkout."); throw error; }
    const swift = platform === "macos", reset = swift ? "resetSystem" : "release_system";
    const start = source.indexOf(swift ? "func resetSystem(" : "static void release_system(");
    const end = source.indexOf(swift ? "func handle(" : "static ", start + 1);
    const body = source.slice(start, end);
    const reporting = body.indexOf("system-reset");
    assert(reporting > body.indexOf(swift ? "heldMouse.removeAll()" : platform === "windows" ? "mouse[0] = mouse[1] = mouse[2] = 0" : "sync_device(system_fd)"));
    assert.match(body, swift ? /"enabled":systemEnabled/ : /system_enabled\s*\?\s*"true"\s*:\s*"false"/);
    assert(body.includes("reason"));
    assert.equal(source.match(/system-reset/g)?.length, 1, "only the reset path emits reset reports");
    for (const reason of ["watchdog", "permission", "shutdown", "startup"])
      assert(source.includes(reset + '("' + reason + '")'), reason + " uses the reporting reset path");
    assert(source.includes(swift ? 'case "release": resetSystem()' : 'release_system("release")'));
    const startup = source.indexOf(reset + '("startup")');
    const probe = source.indexOf(swift ? 'await backend.handle(Report(type:"probe"))' : platform === "windows" ? "probe(vjoy_path);" : 'handle("{\\"type\\":\\"probe\\"}")', startup);
    assert(probe > startup, "startup reports the empty native state before capabilities");
    if (!swift) assert(body.includes("fflush(stdout)"), "watchdog reports cannot stay in a stdio buffer");
  });
}
