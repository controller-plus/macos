// Profiles that switch by game (Pro on the phone): which game or app brings which profile.
//
// A link names a game the way this computer's front-app source names it (a bundle ID on macOS,
// what the Windows and Linux helpers report there), per computer kind like a deck page's
// followApp, and the profile its phones switch to while that game is in front. A game has at
// most one profile per kind of phone ("gamepad": the Controller); linking it again moves it.
//
// The links are the "games" section of profiles-2.json. 1.12.0 never reads that file, and the
// other stores keep sections they do not know (profile-file.mjs), so neither notices them.
import crypto from "node:crypto";
import { readDocument, writeSection, unreadableWarning, PROFILE_FILE } from "./profile-file.mjs";
import { osOf } from "./web/deck-catalog.mjs";

export const MAX_GAME_LINKS = 128;
const OSES = ["mac", "windows", "linux"];
const LINK_ID = /^[a-f0-9]{16}$/;
const PROFILE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
// Kinds of phone a link can be for. Only the Controller follows games in this version; a link
// for another kind written by a later version is kept as it is and not used.
const MODE = /^[a-z]{1,16}$/;
const printable = (v, max) => typeof v === "string" && v.trim() === v && v.length > 0 && Array.from(v).length <= max && !/[\p{C}\p{Zl}\p{Zp}]/u.test(v);
const same = (platform) => osOf(platform) === "windows" ? (a, b) => a.toLowerCase() === String(b).toLowerCase() : (a, b) => a === b;
function fail(message = "Invalid game link.") { throw new Error(message); }

export function validateLink(l) {
  if (!l || typeof l !== "object" || Array.isArray(l)) fail();
  const fields = Object.keys(l);
  if (!fields.every((k) => ["id", "mode", "profile", "name", "app", "steam"].includes(k))) fail();
  if (!LINK_ID.test(l.id) || !MODE.test(l.mode) || !PROFILE_ID.test(l.profile) || !printable(l.name, 64)) fail();
  if (l.steam !== undefined && !(typeof l.steam === "string" && /^[1-9][0-9]{0,9}$/.test(l.steam))) fail();
  if (!l.app || typeof l.app !== "object" || Array.isArray(l.app)) fail();
  const app = {};
  for (const [os, ids] of Object.entries(l.app)) {
    if (!OSES.includes(os) || !Array.isArray(ids) || ids.length < 1 || ids.length > 16 || !ids.every((id) => printable(id, 256)) || new Set(ids).size !== ids.length) fail();
    app[os] = [...ids];
  }
  if (!Object.keys(app).length) fail();
  return { id: l.id, mode: l.mode, profile: l.profile, name: l.name, app, ...(l.steam ? { steam: l.steam } : {}) };
}
function validateSection(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || !Array.isArray(value.links) || value.links.length > MAX_GAME_LINKS) fail("Invalid game links.");
  const links = value.links.map(validateLink);
  if (new Set(links.map((l) => l.id)).size !== links.length) fail("Invalid game links.");
  return { links };
}

export function createGameLinks({ initial = { links: [] }, write = async () => {}, warning = "" } = {}) {
  let state = validateSection(initial), pending = Promise.resolve();
  function change(edit) {
    const task = pending.then(async () => {
      const next = structuredClone(state), result = edit(next);
      const checked = validateSection(next);
      await write(checked);
      state = checked;
      return result;
    });
    pending = task.catch(() => {});
    return task;
  }
  // The link a game in front brings for this kind of phone, or null.
  function forApp(platform, appId, mode = "gamepad") {
    if (!appId) return null;
    const os = osOf(platform), match = same(platform);
    return structuredClone(state.links.find((l) => l.mode === mode && (l.app[os] || []).some((id) => match(id, appId))) || null);
  }
  return {
    get warning() { return warning; },
    list: () => structuredClone(state.links),
    get: (id) => structuredClone(state.links.find((l) => l.id === id) || null),
    forApp,
    /**
     * Links a game to `profile`: `apps` are the game's names on this computer's kind. Each of
     * them leaves any other link of this kind of phone first, so a game brings one profile.
     */
    link({ mode = "gamepad", profile, name, apps, steam }, platform) {
      return change((next) => {
        const os = osOf(platform), match = same(platform);
        if (!PROFILE_ID.test(profile || "") || !Array.isArray(apps) || !apps.length) fail("Choose a game.");
        const ids = [...new Set(apps)].slice(0, 16);
        for (const l of next.links) if (l.mode === mode && l.app[os]) {
          l.app[os] = l.app[os].filter((id) => !ids.some((wanted) => match(id, wanted)));
          if (!l.app[os].length) delete l.app[os];
        }
        next.links = next.links.filter((l) => Object.keys(l.app).length && !(steam && l.mode === mode && l.steam === steam && l.profile !== profile));
        // The same game on the same profile (another computer kind's names) is one link.
        let link = next.links.find((l) => l.mode === mode && l.profile === profile && (steam ? l.steam === steam : l.name === printableName(name)));
        if (link) link.app[os] = [...new Set([...(link.app[os] || []), ...ids])].slice(0, 16);
        else {
          if (next.links.length >= MAX_GAME_LINKS) fail("Keep at most " + MAX_GAME_LINKS + " games.");
          link = { id: crypto.randomBytes(8).toString("hex"), mode, profile, name: printableName(name), app: { [os]: ids }, ...(steam ? { steam } : {}) };
          next.links.push(link);
        }
        return structuredClone(link);
      });
    },
    unlink(id) { return change((next) => { const before = next.links.length; next.links = next.links.filter((l) => l.id !== id); return next.links.length !== before; }); },
    /** The game in front's links from one profile to another (an edited built-in became a copy). */
    retarget(from, to, platform, appId, mode = "gamepad") {
      return change((next) => {
        const os = osOf(platform), match = same(platform);
        for (const l of next.links) if (l.mode === mode && l.profile === from && (l.app[os] || []).some((id) => match(id, appId))) l.profile = to;
      });
    },
    /** A deleted profile's links go with it. */
    removeProfile(profile, mode = "gamepad") { return change((next) => { next.links = next.links.filter((l) => !(l.mode === mode && l.profile === profile)); }); },
    flush: () => pending,
  };
}
function printableName(name) {
  const clean = Array.from(String(name || "").replace(/[\p{C}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/g, " ").trim()).slice(0, 64).join("").trim();
  return clean || "Game";
}

export async function openGameLinks(directory) {
  if (!directory) return createGameLinks();
  const current = await readDocument(directory);
  let initial = { links: [] }, warning = "", blocked = false;
  if (current.unreadable) { warning = unreadableWarning(PROFILE_FILE); blocked = true; }
  else if (current.doc?.games !== undefined) {
    try { initial = validateSection(current.doc.games); }
    catch { warning = unreadableWarning(PROFILE_FILE); blocked = true; }
  }
  const save = (section) => writeSection(directory, "games", section);
  return createGameLinks({ initial, warning, write: blocked ? async () => { throw new Error(warning + " Restore a readable file before saving games."); } : save });
}
