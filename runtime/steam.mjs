import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile as systemExecFile } from "node:child_process";

// Valve's KeyValues subset used by libraryfolders.vdf and appmanifest_*.acf.
export function parseVdf(source) {
  if (typeof source !== "string" || source.length > 4 * 1024 * 1024) throw new Error("Invalid VDF.");
  let at = 0, tokens = 0;
  function token() {
    while (at < source.length) {
      if (/\s/.test(source[at])) { at++; continue; }
      if (source.slice(at, at + 2) === "//") { while (at < source.length && source[at] !== "\n") at++; continue; }
      break;
    }
    if (at === source.length) return null;
    if (++tokens > 200000) throw new Error("VDF is too large.");
    const c = source[at++];
    if (c === "{" || c === "}") return { brace: c };
    let text = "";
    if (c === '"') {
      while (at < source.length) {
        const ch = source[at++];
        if (ch === '"') return { text };
        if (ch === "\\") {
          if (at >= source.length) break;
          const next = source[at++]; text += ({ n: "\n", t: "\t", r: "\r", '"': '"', "\\": "\\" })[next] ?? "\\" + next;
        } else text += ch;
      }
      throw new Error("Unclosed VDF string.");
    }
    text = c;
    while (at < source.length && !/[\s{}]/.test(source[at])) text += source[at++];
    return { text };
  }
  function object(depth = 0) {
    if (depth > 16) throw new Error("VDF is too deep.");
    const result = Object.create(null);
    for (;;) {
      const key = token();
      if (!key) { if (depth) throw new Error("Unclosed VDF object."); return result; }
      if (key.brace === "}") { if (!depth) throw new Error("Unexpected VDF brace."); return result; }
      if (key.brace) throw new Error("Invalid VDF key.");
      const value = token(); if (!value || value.brace === "}") throw new Error("Missing VDF value.");
      result[key.text] = value.brace === "{" ? object(depth + 1) : value.text;
    }
  }
  return object();
}
async function readVdf(file) {
  try { const stat = await fs.stat(file); if (!stat.isFile() || stat.size > 4 * 1024 * 1024) return null; return parseVdf(await fs.readFile(file, "utf8")); } catch { return null; }
}
export async function steamRoots({ platform = process.platform, home = os.homedir(), execFile = systemExecFile } = {}) {
  if (platform === "darwin") return [path.join(home, "Library/Application Support/Steam")];
  if (platform === "win32") {
    const stdout = await new Promise(resolve => execFile("reg.exe", ["query", "HKCU\\Software\\Valve\\Steam", "/v", "SteamPath"], { encoding: "utf8", windowsHide: true, timeout: 3000, shell: false }, (error, out) => resolve(error ? "" : out)));
    const found = String(stdout).match(/SteamPath\s+REG_SZ\s+([^\r\n]+)/i)?.[1].trim();
    return [found || "C:\\Program Files (x86)\\Steam"];
  }
  // Steam's own package, the Flatpak and Ubuntu's snap (what its App Center installs).
  return [path.join(home, ".steam/steam"), path.join(home, ".var/app/com.valvesoftware.Steam/.steam/steam"), path.join(home, "snap/steam/common/.local/share/Steam")];
}
export async function steamLibrary(options = {}) {
  const roots = options.roots ?? await steamRoots(options), libraries = new Set(roots), games = new Map();
  for (const root of roots) {
    const vdf = await readVdf(path.join(root, "steamapps/libraryfolders.vdf")) ?? await readVdf(path.join(root, "config/libraryfolders.vdf"));
    for (const [key, entry] of Object.entries(vdf?.libraryfolders ?? vdf?.LibraryFolders ?? {})) {
      const folder = typeof entry === "string" ? entry : entry?.path;
      if (/^\d+$/.test(key) && typeof folder === "string" && path.isAbsolute(folder)) libraries.add(folder);
    }
  }
  for (const root of libraries) {
    const apps = path.join(root, "steamapps");
    const files = await fs.readdir(apps).catch(() => []);
    for (const file of files.filter(f => /^appmanifest_[1-9][0-9]{0,9}\.acf$/.test(f)).sort()) {
      const m = (await readVdf(path.join(apps, file)))?.AppState;
      if (!m || typeof m.appid !== "string" || !/^[1-9][0-9]{0,9}$/.test(m.appid) || file !== `appmanifest_${m.appid}.acf` || games.has(m.appid) || m.appid === "228980" || typeof m.name !== "string" || !m.name.trim() || /steamworks|redistributable|dedicated server|steam linux runtime|proton|steamworks sdk|source sdk/i.test(m.name) || typeof m.installdir !== "string" || !m.installdir || /[\/\\\x00]/.test(m.installdir) || [".", ".."].includes(m.installdir)) continue;
      // Fully installed manifests set bit 4. Older manifests may omit StateFlags.
      if (m.StateFlags !== undefined && !(Number(m.StateFlags) & 4)) continue;
      const game = { appId: m.appid, name: m.name.slice(0, 256), installDir: path.resolve(apps, "common", m.installdir) };
      const candidates = [...new Set([...roots, root])].flatMap(r => ["_library_600x900.jpg", "/library_600x900.jpg", "_header.jpg", "/header.jpg"].map(suffix => path.resolve(r, "appcache/librarycache", m.appid + suffix)));
      for (const art of candidates) if ((await fs.stat(art).catch(() => null))?.isFile()) { game.art = art; break; }
      games.set(m.appid, game);
    }
  }
  return [...games.values()].sort((a, b) => a.name.localeCompare(b.name) || a.appId.localeCompare(b.appId));
}
