// The computer's installed apps, for the Deck editor's app picker: owners choose apps by name
// and icon, never by path. Each entry is { id, name, value }: `value` is what an "open app"
// action stores (a bundle ID on macOS, a Start-menu shortcut on Windows, a .desktop file on
// Linux). Nothing here runs an app; deck-actions.mjs does, from the owner's saved deck only.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile as systemExecFile } from "node:child_process";

const run = (execFile, file, args, timeout = 4000) =>
  new Promise((resolve) => execFile(file, args, { shell: false, windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024, encoding: "utf8" }, (error, stdout) => resolve(error ? null : String(stdout))));
const idOf = (value) => crypto.createHash("sha256").update(value).digest("hex").slice(0, 16);
const clean = (name) => String(name || "").replace(/[\p{C}]/gu, "").trim().slice(0, 64);

async function list(dir, depth, match, out = []) {
  if (depth < 0) return out;
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    const full = path.join(dir, e.name);
    if (match(e)) out.push(full);
    else if (e.isDirectory() && !e.name.endsWith(".app")) await list(full, depth - 1, match, out);
  }
  return out;
}

async function macApps({ execFile, home }) {
  const roots = ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities", path.join(home, "Applications")];
  const bundles = [];
  for (const root of roots) bundles.push(...(await list(root, 1, (e) => e.isDirectory() && e.name.endsWith(".app"))));
  const apps = [];
  for (const bundle of [...new Set(bundles)]) {
    const json = await run(execFile, "/usr/bin/plutil", ["-convert", "json", "-o", "-", path.join(bundle, "Contents/Info.plist")]);
    let info; try { info = JSON.parse(json || "null"); } catch { info = null; }
    const id = info?.CFBundleIdentifier;
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)+$/.test(id) || info.LSUIElement === true || info.LSBackgroundOnly === true) continue;
    const name = clean(info.CFBundleDisplayName || info.CFBundleName || path.basename(bundle, ".app"));
    const iconFile = typeof info.CFBundleIconFile === "string" ? info.CFBundleIconFile : typeof info.CFBundleIconName === "string" ? info.CFBundleIconName : "";
    const icns = iconFile ? path.join(bundle, "Contents/Resources", iconFile.endsWith(".icns") ? iconFile : iconFile + ".icns") : "";
    apps.push({ id: idOf(id), name: name || id, value: id, icon: icns });
  }
  return apps;
}

async function windowsApps({ env }) {
  const roots = [path.join(env.ProgramData || "C:\\ProgramData", "Microsoft\\Windows\\Start Menu\\Programs"), path.join(env.APPDATA || "", "Microsoft\\Windows\\Start Menu\\Programs")].filter((r) => path.win32.isAbsolute(r));
  const links = [];
  for (const root of roots) links.push(...(await list(root, 3, (e) => e.isFile() && /\.lnk$/i.test(e.name))));
  return links.filter((l) => !/uninstall|readme|help|documentation|website/i.test(path.basename(l))).map((l) => ({ id: idOf(l), name: clean(path.basename(l).replace(/\.lnk$/i, "")), value: l, icon: "" }));
}

async function linuxApps({ home, env }) {
  const roots = [path.join(env.XDG_DATA_HOME || path.join(home, ".local/share"), "applications"), "/usr/local/share/applications", "/usr/share/applications", "/var/lib/flatpak/exports/share/applications", path.join(home, ".local/share/flatpak/exports/share/applications")];
  const apps = [];
  for (const root of roots) for (const file of await list(root, 1, (e) => e.isFile() && e.name.endsWith(".desktop"))) {
    const text = await fs.readFile(file, "utf8").catch(() => "");
    const entry = text.split(/\n\[/)[0];
    const field = (k) => entry.match(new RegExp("^" + k + "=(.*)$", "m"))?.[1]?.trim() || "";
    if (field("Type") !== "Application" || /^true$/i.test(field("NoDisplay")) || /^true$/i.test(field("Hidden")) || !field("Exec")) continue;
    apps.push({ id: idOf(file), name: clean(field("Name")) || path.basename(file, ".desktop"), value: file, icon: "" });
  }
  return apps;
}

/** The installed apps, sorted by name, without duplicates (same name and launcher). */
export async function installedApps({ platform = process.platform, execFile = systemExecFile, home = os.homedir(), env = process.env } = {}) {
  const found = platform === "darwin" ? await macApps({ execFile, home }) : platform === "win32" ? await windowsApps({ env }) : await linuxApps({ home, env });
  const seen = new Set();
  return found
    .filter((a) => a.name && !seen.has(a.name.toLowerCase() + "\0" + a.value) && seen.add(a.name.toLowerCase() + "\0" + a.value))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

const bundleId = (info) => typeof info?.CFBundleIdentifier === "string" && /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_ -]+)+$/.test(info.CFBundleIdentifier) && info.CFBundleIdentifier.length <= 256 ? info.CFBundleIdentifier : null;
async function readInfo(execFile, bundle) {
  const json = await run(execFile, "/usr/bin/plutil", ["-convert", "json", "-o", "-", path.join(bundle, "Contents/Info.plist")]);
  try { return JSON.parse(json || "null"); } catch { return null; }
}
/**
 * The names this computer's front-app source gives a game installed in `folder` (a Steam game's
 * install folder): on macOS the bundle IDs of the apps inside it, a launcher and its game alike.
 * Windows and Linux report their own kind of name and have no reader yet (an empty list); the
 * studio's "Use for the game in front now" links any game there.
 */
export async function appIdsIn(folder, { platform = process.platform, execFile = systemExecFile } = {}) {
  if (platform !== "darwin" || typeof folder !== "string" || !path.isAbsolute(folder)) return [];
  const bundles = await list(folder, 3, (e) => e.isDirectory() && e.name.endsWith(".app"));
  const ids = [];
  for (const bundle of bundles.slice(0, 32)) { const id = bundleId(await readInfo(execFile, bundle)); if (id && !ids.includes(id)) ids.push(id); }
  return ids.slice(0, 16);
}
/**
 * Controller+'s own names as the front-app source reports them, so its window in front never
 * counts as leaving a game: on macOS the bundle ID of the app this runtime is packaged in. A
 * source checkout (its studio is a browser tab) has none.
 */
export async function ownAppIds({ platform = process.platform, executable = process.execPath, execFile = systemExecFile } = {}) {
  if (platform !== "darwin") return [];
  const at = executable.indexOf(".app/");
  if (at < 0) return [];
  const id = bundleId(await readInfo(execFile, executable.slice(0, at + 4)));
  return id ? [id] : [];
}

/**
 * A small PNG of an app's icon (macOS: converted once with sips and cached), or null. `cache`
 * is a private folder in the state directory.
 */
export async function appIcon(app, { cache, execFile = systemExecFile, platform = process.platform } = {}) {
  if (platform !== "darwin" || !app?.icon || !cache) return null;
  const out = path.join(cache, app.id + ".png");
  const cached = await fs.readFile(out).catch(() => null);
  if (cached) return cached;
  const stat = await fs.stat(app.icon).catch(() => null);
  if (!stat?.isFile() || stat.size > 32 * 1024 * 1024) return null;
  await fs.mkdir(cache, { recursive: true, mode: 0o700 });
  const done = await run(execFile, "/usr/bin/sips", ["-s", "format", "png", "--resampleHeightWidthMax", "96", app.icon, "--out", out], 8000);
  return done === null ? null : fs.readFile(out).catch(() => null);
}
