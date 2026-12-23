import "./support/reserved-ports.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseVdf, steamLibrary, steamRoots } from "../runtime/steam.mjs";

test("VDF parser handles nested objects, escapes, comments and legacy library paths", () => {
  const v = parseVdf('// hello\n"libraryfolders" { "0" { "path" "C:\\\\Steam" "apps" { "42" "1" } } "1" "/other" }');
  assert.equal(v.libraryfolders[0].path, "C:\\Steam"); assert.equal(v.libraryfolders[0].apps[42], "1"); assert.equal(v.libraryfolders[1], "/other");
  for (const input of ['"x" {', '"x"', '}', '"x" "unfinished', '"a" {'.repeat(20)]) assert.throws(() => parseVdf(input));
  assert.equal(parseVdf('"__proto__" { "polluted" "true" }').__proto__.polluted, "true"); assert.equal({}.polluted, undefined);
});
test("Steam reads all libraries, deduplicates, filters tools and only returns existing local artwork", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "cp-steam-")); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, "Steam"), other = path.join(dir, "Other library"), old = path.join(dir, "Legacy");
  async function write(file, data) { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); }
  await write(path.join(root, "steamapps/libraryfolders.vdf"), `"libraryfolders" { "0" { "path" ${JSON.stringify(root)} } "1" { "path" ${JSON.stringify(other)} } "2" ${JSON.stringify(old)} }`);
  const manifest = (id, name, install = name, flags = "4") => `"AppState" { "appid" "${id}" "name" "${name}" "installdir" "${install}" "StateFlags" "${flags}" }`;
  for (const [folder, id, name, install, flags] of [[root, "10", "Alpha"], [other, "20", "Beta"], [old, "30", "Gamma"], [other, "10", "Duplicate"], [root, "228980", "Common"], [root, "40", "Proton Experimental"], [root, "50", "Server Dedicated Server"], [root, "60", "Traversal", ".."], [root, "70", "Partial", "Partial", "2"]]) await write(path.join(folder, `steamapps/appmanifest_${id}.acf`), manifest(id, name, install, flags));
  await write(path.join(root, "steamapps/appmanifest_99.acf"), "broken {");
  const art = path.join(root, "appcache/librarycache/20/library_600x900.jpg"); await write(art, "fixture");
  const games = await steamLibrary({ roots: [root, other] });
  assert.deepEqual(games.map(g => g.appId), ["10", "20", "30"]); assert.equal(games[1].art, art); assert.equal(games[0].art, undefined); assert.equal(games[2].installDir, path.join(old, "steamapps/common/Gamma"));
  await fs.rm(art); const header = path.join(root, "appcache/librarycache/20_header.jpg"); await write(header, "header");
  assert.equal((await steamLibrary({ roots: [root] }))[1].art, header);
  assert.deepEqual(await steamLibrary({ roots: [path.join(dir, "missing")] }), []);
});
test("platform discovery uses the registry without a shell and has the documented fallbacks", async () => {
  const calls = []; const execFile = (file, args, options, callback) => { calls.push({ file, args, options }); callback(null, " SteamPath    REG_SZ    D:\\Steam\r\n"); };
  assert.deepEqual(await steamRoots({ platform: "win32", execFile }), ["D:\\Steam"]); assert.equal(calls[0].file, "reg.exe"); assert.equal(calls[0].options.shell, false);
  assert.deepEqual(await steamRoots({ platform: "win32", execFile: (f, a, o, cb) => cb(new Error("missing")) }), ["C:\\Program Files (x86)\\Steam"]);
  assert.deepEqual(await steamRoots({ platform: "darwin", home: "/fixture" }), ["/fixture/Library/Application Support/Steam"]);
  assert.deepEqual(await steamRoots({ platform: "linux", home: "/fixture" }), ["/fixture/.steam/steam", "/fixture/.var/app/com.valvesoftware.Steam/.steam/steam", "/fixture/snap/steam/common/.local/share/Steam"]);
});
