import { validChoice } from "./web/locale.mjs";
import { noUsage } from "./usage.mjs";
import { knownFeature, PHONE_SETTINGS, MODES as USAGE_MODES } from "./web/usage-catalog.mjs";
import { createConnectionLog, createStateWatcher, diagnosticSnapshot, problemReport, phoneCodes, computerCodes, codeInfo, PROBLEM_CODES } from "./diagnostics.mjs";
import { settingAllows, cleanSavedLooks } from "./sdk/web/look-mix.mjs";
import { TypingQueue } from './typing-queue.mjs';
import net from "node:net";
import http from "node:http";
import https from "node:https";
import crypto from "node:crypto";
import os from "node:os";
import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { WebSocketServer } from "ws";
import QRCode from "qrcode";
import {
  parseFrame,
  validateHello,
  compareVersions,
  applyInput,
  VERSION,
  MAX_FRAME_BYTES,
  joinURL,
  manifest as makeManifest,
} from "./sdk/src/protocol.mjs";
import { NEUTRAL, deadzone } from "./sdk/src/controls.mjs";
import { cameraLink } from "./camera-link.mjs";
import { validateFeedback, KIND, decodeInput, decodePing, encodePong, frameKind, seqNewer } from "./sdk/src/host-tools.mjs";
import { installXboxDriver } from "./windows-driver.mjs";
import { createPresetStore, presetOutput, createStickTaps } from "./presets.mjs";
import { stickKeys } from "./web/stick-keys.mjs";
import { repeatGap, quickerRepeat } from "./web/key-repeat.mjs";
import { createDeckStore, validateChoice, validDeckId, starterDecks, followsApp } from "./decks.mjs";
// The phone's deck and trackpad: the same builder the Deck editor previews with.
import { deckSurface, trackpadSurface, keyboardSurface } from "./web/deck-surface.mjs";
// Apps older than the surfaces release get an "update" note instead of a screen they cannot draw.
import { supportsSurfaces, viewFor } from "./sdk/src/surface.mjs";
import { run as runDeckAction, audioState } from "./deck-actions.mjs";
import { steamLibrary } from "./steam.mjs";
import { installedApps, appIcon, appIdsIn } from "./apps.mjs";
import { createGameLinks } from "./game-links.mjs";
import { osOf } from "./web/deck-catalog.mjs";
import { validId, validName, presetCaptions, presetFaceLabels, presetLabelSet, layoutUsesMouse, supportedKeys, usesPad, usesSystem, hasDoubleTap, padReady, startingPresetId, fromPadConfig, noGamepadText, isModifier, extraIds, drawnParts, reachableTable } from "./web/preset-model.mjs";
import { partsView } from "./sdk/web/gamepad-parts.mjs";
import { createDeckServices } from "./deck-services.mjs";
import { createDeckAPI } from "./deck-api.mjs";
import { proSetting, settingsKeys, supportedSettings, legacySettingAllowed } from "./web/look-model.mjs";
import { actionNeedsPro } from "./web/pro-model.mjs";
import { STARTER_APPS } from "./decks.mjs";
import { memoryPhoneSettings } from "./phone-settings.mjs";
import { enrichDeckSurface } from "./deck-live.mjs";
import { remoteInput, sameInput } from "./remote.mjs";
import { PointerFeel, ScrollFeel } from "./pointer-feel.mjs";
import { createProfileStore } from './profiles.mjs';
import { modeId } from './web/profile-model.mjs';
import { createPlayNow, isFirstPress } from './play-now.mjs';

// 128-bit secrets (22 characters): far beyond guessing, and a less dense QR code. Every client
// accepts 20 to 128 characters.
const token = () => crypto.randomBytes(16).toString("base64url");
const equal = (a, b) =>
  typeof a === "string" &&
  typeof b === "string" &&
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
export { pickLocalAddress, localAddress } from "./local-address.mjs";
import { localAddress } from "./local-address.mjs";
const mime = {
  ".html": "text/html; charset=utf-8",
  ".mjs": "text/javascript",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".wav": "audio/wav",
  ".wasm": "application/wasm",
};
const SYSTEM_KEYS = new Set([
  "Space",
  "Enter",
  "Escape",
  "Backspace",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "MediaPlayPause",
  "MediaNext",
  "MediaPrevious",
  "VolumeUp",
  "VolumeDown",
  "VolumeMute",
]);
// A controller's own settings, as it describes them: rows of { id, title, value, options:
// [[value, title], ...], help? }. Bounded (32 rows of 96 options: finishes are many), printable,
// and the value must be one of the options.
const SETTING_ID = /^[a-z][a-z0-9-]{0,31}$/;
const settingText = (v, max) => typeof v === "string" && v.length > 0 && v.length <= max && !/\p{C}/u.test(v);
// Printed letters for a remapped pad: physical face button i sends output j where buttons[j] === i.
const FACE_POSITIONS = ["face.south", "face.east", "face.west", "face.north"], FACE_NAMES = ["A", "B", "X", "Y"];
export function faceLabels(buttons) {
  const sent = FACE_POSITIONS.map((_, i) => buttons.indexOf(i));
  if (sent.every((j, i) => j === i) || sent.some((j) => j < 0 || j > 3)) return {};
  return { faceLabels: Object.fromEntries(FACE_POSITIONS.map((face, i) => [face, FACE_NAMES[sent[i]]])) };
}
function presetCaptionsView(preset, buttons) {
  const captions = presetCaptions(preset, buttons);
  return captions ? { captions } : {};
}
function faceLabelsView(preset, buttons) {
  const labels = presetFaceLabels(preset, buttons);
  return labels ? { faceLabels: labels } : {};
}

export function validSettings(rows) {
  if (!Array.isArray(rows) || rows.length > 32) return null;
  const out = [], ids = new Set();
  for (const r of rows) {
    if (!r || typeof r !== "object" || typeof r.id !== "string" || !SETTING_ID.test(r.id) || ids.has(r.id) || !settingText(r.title, 32) || r.type!=='color' && !Array.isArray(r.options) || r.type!=='color' && (!r.options.length || r.options.length > 96)) return null;
    if(r.type==='color'){
      if(!/^#[a-f0-9]{6}$/i.test(r.value) || !/^(controller|shell|lcd|button|accent|background|text)-colou?r$/.test(r.id))return null;
      ids.add(r.id);out.push({id:r.id,title:r.title,type:'color',value:r.value});continue;
    }
    const options = [];
    for (const o of r.options) {
      if (!Array.isArray(o) || o.length !== 2 || !settingText(o[0], 32) || !settingText(o[1], 48)) return null;
      options.push([o[0], o[1]]);
    }
    if (!options.some((o) => o[0] === r.value)) return null;
    ids.add(r.id);
    out.push({ id: r.id, title: r.title, value: r.value, options, ...(r.id === "look-body" && r.custom === "color" || r.id === "look-buttons" && r.custom === "colors4" ? {custom:r.custom}:{}), ...(r.id === "finish" && r.looks ? {looks:cleanSavedLooks(r.looks)}:{}), ...(settingText(r.help, 160) ? { help: r.help } : {}) });
  }
  return out;
}
// Connection state is determined by ownership. A retained route and its
// candidate are one state until commit, cancellation or disposal consumes it.
export function desktopConnectionState(p) {
  if (p?.handoff) return "candidate";
  if (p?.ws?.readyState !== 1) return "disconnected";
  return p.ws.remote ? "remote" : "direct";
}
export function createCompanion({
  updates = null,
  port = 4320,
  host = "0.0.0.0",
  asset,
  helper,
  helperArgs = [],
  spawnHelper = spawn,
  onEvent = () => {},
  // Usage data (usage.mjs): counts features and codes; it alone decides whether anything is sent.
  usage = noUsage,
  onJoinRequests = () => {},
  clock = Date.now,
  startHelper = true,
  tls = null,
  tlsPort = 0,
  renewIdentity = tls?.renew,
  allowedHostnames = [],
  platform = process.platform,
  installDriver = () => installXboxDriver({ asset, platform }),
  gamepadFallback = null,
  pairings = null,
  languagePreference = null,
  // Whether a new phone waits for the owner to let it in (the app passes its saved choice).
  phoneSettings = memoryPhoneSettings(),
  presets = createPresetStore(),
  profiles = createProfileStore(),
  decks = createDeckStore({ platform }),
  readSteamLibrary = steamLibrary,
  // Profiles that switch by game (game-links.mjs), the names the front-app source gives a Steam
  // game's apps, and Controller+'s own names there (its window in front does not end a game).
  gameLinks = createGameLinks(),
  readGameApps = (folder) => appIdsIn(folder, { platform }),
  ownApps = [],
  // The Deck editor's app picker: the installed apps, and a folder for their icons (null: none).
  readApps = installedApps,
  appIconCache = null,
  actionRunner = runDeckAction,
  actionExecFile,
  deckDirectory = null,
  deckServiceOptions = {},
  // Reaching this computer from other networks: (handlers) => controller (see remote.mjs).
  remote = null,
  // The code under the QR that phones can type: ({ link, onChange }) => controller (join-code.mjs).
  // Without it the studio shows the room code, as before.
  joinCode = null,
  WebSocketServerImpl = WebSocketServer,
  computer = {
    name: os.hostname().replace(/\.local$/i, "").slice(0, 48) || "Computer",
    os: { darwin: "macOS", win32: "Windows" }[process.platform] || "Linux",
  },
} = {}) {
  const ownerToken = token(),
    room = crypto.randomBytes(3).toString("hex").toUpperCase();
  let securePort = tlsPort;
  let joinToken = token(),
    monitorTimer = null,
    backend = {
      os: { darwin: "macOS", win32: "Windows", linux: "Linux" }[platform],
      gamepadAvailable: false,
      systemEnabled: false,
      phase: "starting",
    },
    child,
    expiry = clock() + 12 * 3600000;
  const seats = new Map(),
    clients = new Set(),
    failedPads = new Map();
  let nextSeat = 1;
  let closing = false, actionPending = Promise.resolve(), steamCache = null, appsCache = null;
  let trackpadOwner = null;
  let playNow = null, playNowTimer = null, playNowAt = 0;
  let frontApp = {}, audio = {};
  // The game in front for profiles that switch by game: the app in front, except that
  // Controller+'s own window coming forward leaves the game that was in front (the studio is
  // where its profile is changed). Usage counts automatic switches at most once a minute.
  let gameFront = {}, gameCounted = {};
  let liveTimer = null, liveLast = 0, pendingActions = 0, audioChanged = false;
  // Sounds the helper says are playing (by sound file ID), so deleting their key stops them.
  const playingSounds = new Set();
  const deckServices = createDeckServices({ ...deckServiceOptions, directory: deckDirectory, platform, onChange: scheduleDeckViews });
  function scheduleDeckViews() {
    if (closing || liveTimer) return;
    liveTimer = setTimeout(() => {
      liveTimer = null; liveLast = Date.now();
      if (audioChanged) { audioChanged = false; broadcast(); }
      else for (const p of seats.values()) if (deckGranted(p) && assignedDeck(p)) send(p.ws, { type: "view", view: view(p) });
      for (const ws of clients) if (ws.role === "host") send(ws, { type: "deck-state", obs: deckServices.obs.state(), status: deckServices.obs.status(), values: deckValues() });
    }, Math.max(0, 250 - (Date.now() - liveLast)));
    liveTimer.unref();
  }
  let installingDriver = false;
  let remoteCtl = null, joinCodeCtl = null;
  // Saying what is happening (diagnostics.mjs): a log of connection steps for Connection details
  // and Report a problem. The watcher writes what changed each time the studio's state is sent,
  // and tells usage data which codes appeared and which phones joined.
  const connectionLog = createConnectionLog({ clock });
  connectionLog.add("", `Controller+ ${updates?.status().currentVersion || "development copy"} started.`);
  // Profiles added and saved, counted where each store saves them (one count per creation,
  // whichever page or phone asked).
  const unwatchCreated = [presets, profiles, decks].map((store) => store.onCreated?.((made) => usage.profileCreated?.(made)));
  // Usage data counts the codes that say something is limited or wrong; a link that is linked or
  // connecting (R1, R2) is the normal state of every launch.
  const watchState = createStateWatcher(connectionLog, { onCode: (code, route) => { if (code !== "R1" && code !== "R2") usage.code(code, route); }, onJoin: (route, app) => usage.join({ route, app }) });
  const playerNumber = p => /^p[1-8]$/.test(p?.id) ? Number(p.id.slice(1)) : null;
  // Each seat as Connection details sees it: no names, pairing data or input.
  const diagnosticRows = () => [...seats.values()].filter(p => !p.kicked).map(p => ({ id: p.id, connected: !!p.ws, approved: !!p.approved, remote: !!p.remoteId,
    route: p.remoteId ? p.route || "relay" : "local", pingMs: p.pingMs ?? null, inputProblem: inputProblem(p), app: p.app, network: p.network, mode: studioMode(p) }));
  const remoteStatus = () => remoteCtl?.status() || { state: "off" };
  // Before listen() starts the relay its state means nothing yet (no R5 for a link about to open).
  let listening = false;
  const watchedRemote = () => listening ? remoteStatus() : {};
  const diagnostics = () => diagnosticSnapshot({ players: diagnosticRows(), backend, remote: remoteStatus(), local: { address: localAddress(), port, securePort: secureServer ? securePort : null },
    entries: connectionLog.read(), build: { version: updates?.status().currentVersion, channel: updates?.status().channel }, platform, clock });
  // A phone that was turned away: logged once in ten seconds per reason, with its shared code.
  const refusalNotes = new Map();
  function noteRefusal(reason) {
    const entry = { room_full: ["J5", "A phone could not join: all 8 seats are in use."], unauthorized: ["S3", "A phone tried a join code that is no longer valid."],
      pairing_revoked: ["J3", "A phone this computer forgot tried to reconnect. It needs to scan this computer's code again."] }[reason];
    if (!entry || clock() - (refusalNotes.get(reason) ?? -Infinity) < 10000) return;
    refusalNotes.set(reason, clock());
    connectionLog.add(...entry);
    usage.code(entry[0]);
  }
  // Which studio feature an owner's action used, in fixed words (web/usage-catalog.mjs).
  function countAction(body) {
    const a = body.action, f = (area, action) => usage.feature(area, action);
    const simple = { "let-in": ["phones", "let-in"], remove: ["phones", "remove"], forget: ["phones", "forget"], rotate: ["phones", "new-code"],
      "studio-select": ["profiles", "choose"], "studio-copy": ["profiles", "copy"], "studio-rename": ["profiles", "rename"], "studio-delete": ["profiles", "delete"],
      "studio-reset": ["profiles", "reset"], "studio-import": ["profiles", "import"], "studio-give": ["profiles", "give"], "studio-follow": ["profiles", "follow-app"],
      "studio-default": ["profiles", "default"], "studio-page": ["profiles", "page"], mode: ["profiles", "choose"], "preset-delete": ["profiles", "delete"], "preset-reset": ["profiles", "reset"],
      "open-pro": ["pro", "open"], "play-now-open": ["play", "open"], "play-now-restart": ["play", "restart"], "play-now-close": ["play", "close"],
      "accessibility-open": ["setup", "accessibility-open"], "accessibility-fix": ["setup", "accessibility-fix"], "install-xbox-driver": ["setup", "install-driver"] }[a];
    if (simple) f(...simple);
    // Linking a game counts how it was picked, never which game.
    if (a === "studio-game-link") f("profiles", "game-link-" + (["app", "steam", "front"].includes(body.source) ? body.source : "app"));
    if (a === "studio-game-unlink") f("profiles", "game-unlink");
    if (a === "ask-new-phones") f("phones", body.enabled ? "ask-new-on" : "ask-new-off");
    if (a === "allow-system") f("phones", body.preset === true ? "allow-layout" : body.enabled ? "allow-mouse" : "deny-mouse");
    if (a === "studio-select" || a === "controller") usage.mode(USAGE_MODES.includes(body.mode ?? body.kind) ? body.mode ?? body.kind : body.mode === "keys" ? "gamepad" : null);
    if (a === "studio-edit") {
      let keys = false;
      try { keys = body.mode === "gamepad" && !!body.preset && usesSystem(body.preset); } catch {}
      f("profiles", body.mode === "gamepad" ? keys ? "edit-keys" : "edit-gamepad" : "edit");
    }
    if (a === "phone-settings" && body.set && typeof body.set === "object")
      for (const id of Object.keys(body.set).slice(0, 32)) if (PHONE_SETTINGS.includes(id)) f("settings", id);
  }
  // Events from the studio page: its Look studio and its own buttons (Connection details, Report
  // a problem), checked word by word and counted under this computer's install ID. The page's own
  // install ID and first launch are ignored: the runtime keeps those.
  const LOOK_EVENTS = { look_mix_preview: "mix-preview", look_mix_set: "mix-set", look_surprise: "surprise", look_saved: "saved" };
  const PAGE_FEATURES = new Set(["support:details-open", "support:details-copy", "support:report-open", "support:report-copy", "support:report-email", "phones:away-code", "phones:try-without-phone", "phones:qr-enlarge"]);
  function studioEvents(body) {
    if (!Array.isArray(body.events) || body.events.length > 50) return null;
    let accepted = 0;
    for (const e of body.events) {
      if (!e || typeof e.n !== "string") continue;
      if (Object.hasOwn(LOOK_EVENTS, e.n)) { usage.feature("look", LOOK_EVENTS[e.n], e.p); accepted++; }
      else if (e.n === "feature_use" && knownFeature(e.p?.area, e.p?.action) && PAGE_FEATURES.has(e.p.area + ":" + e.p.action)) { usage.feature(e.p.area, e.p.action); accepted++; }
    }
    return accepted;
  }
  const hostPolicy = () => new Set([
    "localhost",
    "127.0.0.1",
    "[::1]",
    ...Object.values(os.networkInterfaces())
      .flat()
      .filter((x) => x?.family === "IPv4")
      .map((x) => x.address),
    os.hostname(),
    ...allowedHostnames,
  ]);
  let allowedHosts = hostPolicy();
  let certificate = tls ? new crypto.X509Certificate(tls.cert) : null;
  const keyPin = () => certificate ? crypto.createHash("sha256").update(certificate.publicKey.export({ type: "spki", format: "der" })).digest("base64url") : null;
  const covered = address => certificate && Date.parse(certificate.validFrom) <= Date.now() && Date.parse(certificate.validTo) > Date.now() &&
    !!(net.isIP(address) ? certificate.checkIP(address) : certificate.checkHost(address));
  const directAddress = () => { const address = localAddress(); return covered(address) && allowedHosts.has(address) ? address : null; };
  let identityRefresh = null, identityCheckedAt = 0, identityAddress = localAddress();
  async function refreshIdentity() {
    if (!tls || !renewIdentity || closing) return;
    if (identityRefresh) return identityRefresh;
    identityRefresh = (async () => {
      const address = localAddress();
      if (covered(address) && Date.parse(certificate.validTo) > Date.now() + 30 * 86400000) {
        allowedHosts = hostPolicy();
        if (identityAddress !== address) { identityAddress = address; broadcast(); }
        return;
      }
      const next = await renewIdentity();
      if (closing) return;
      const renewed = new crypto.X509Certificate(next.cert);
      if (!renewed.publicKey.export({ type: "spki", format: "der" }).equals(certificate.publicKey.export({ type: "spki", format: "der" })))
        throw new Error("Certificate renewal must keep this computer’s key.");
      // Install TLS and host policy before any view can publish the new address.
      secureServer.setSecureContext({ key: next.key, cert: next.cert });
      tls = next; certificate = renewed; allowedHosts = hostPolicy(); identityAddress = address;
      broadcast();
    })();
    try { await identityRefresh; } finally { identityRefresh = null; identityCheckedAt = clock(); }
  }
  const isLocal = (req) =>
    ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
  const allowedOrigin = (o) => {
    if (!o) return true;
    try {
      const u = new URL(o);
      return (
        ["http:", "https:"].includes(u.protocol) &&
        allowedHosts.has(u.hostname) &&
        [port, securePort].includes(
          Number(u.port || (u.protocol === "https:" ? 443 : 80)),
        )
      );
    } catch {
      return false;
    }
  };
  const send = (ws, data) => {
    return ws.readyState === 1 && ws.send(JSON.stringify({ v: 1, ...data })) !== false;
  };
  // Gamepads go to a fallback (OpenJoystickDriver on macOS) when this build may not create them.
  const fallback = gamepadFallback ? gamepadFallback((frame) => processNative(frame)) : null;
  let fallbackActive = false;
  function useFallback() {
    if (!fallback || fallbackActive) return false;
    fallbackActive = true;
    failedPads.clear();
    return true;
  }
  let helperBlocked = false;
  const native = (data) => {
    // One final boundary covers every keyboard/mouse producer, including late
    // async work. Native gamepad frames deliberately keep reaching other apps.
    if (playNow && data.type === "system") return false;
    let accepted = !startHelper;
    if (fallbackActive && ["input", "neutral", "remove"].includes(data.type)) { fallback.handle(data); accepted = true; }
    else if (child?.stdin.writable && !child.stdin.destroyed)
      { if (!child.stdin.write(JSON.stringify(data) + "\n")) helperBlocked = true; accepted = true; }
    onEvent(data);
    return accepted;
  };
  const typingQueue = new TypingQueue({clock, enabled: () => !playNow && !closing && !helperBlocked && backend.systemEnabled && (!startHelper || !!child?.stdin.writable && !child.stdin.destroyed), send: data => {
    // Utility pulses share the physical hold union, including holds acquired
    // while this command waited behind an edit. Only edits may bypass it.
    if (data.action === "tap" && heldKeys.has(data.key)) {
      queueMicrotask(() => typingQueue.acknowledge(data.typingId));
      return true;
    }
    native(data);
    if (!startHelper) queueMicrotask(() => typingQueue.acknowledge(data.typingId));
    return !helperBlocked;
  }});
  function typeCommand(p, data, work, fail) {
    if (helperBlocked || !typingQueue.submit(p.id, {type:"system",...data}, work)) {
      fail("helper_busy", "Typing stopped because the computer is busy. Reconnect to continue.", true);
      return false;
    }
    return true;
  }
  const manifest = () => ({
    ...makeManifest(
      {
        id: "Controller+.desktop",
        name: "Your computer",
        controls: { axes: 4, buttons: 16 },
        privateView: "gamepad",
      },
      `http://${localAddress()}:${port}`,
      room,
    ),
    policy: { allowOurRelay: false, desktopControl: true },
  });
  // The QR code is the local link first. When this computer has a relay room, the link carries it
  // compactly as relay=<room>~<token> (plus relayorigin when the relay is not controller.plus), so
  // an updated app that cannot reach the local address joins wss://<relay>/relay/ws instead.
  // Older apps and phone browsers ignore the extra fields.
  const qrLink = () => {
    const url = new URL(
      joinURL(`http://${(tls ? directAddress() : localAddress()) || "127.0.0.1"}:${port}`, room, joinToken),
    );
    const params = new URLSearchParams(url.hash.slice(1));
    if (tls && securePort) {
      params.set("tlsPort", String(securePort));
      params.set("pin", tls.fingerprint);
      params.set("key", keyPin());
    }
    const away = remoteCtl?.status().joinURL;
    if (away) {
      const link = new URL(away), fields = new URLSearchParams(link.hash.slice(1));
      params.set("relay", fields.get("room") + "~" + fields.get("token"));
      if (link.origin !== "https://controller.plus") params.set("relayorigin", link.origin);
    }
    url.hash = params.toString();
    return url.href;
  };
  // A new join code (New code, or the old one turning twelve hours old): the QR's token and its
  // relay link. Older codes stop letting new phones in; phones here and remembered phones stay.
  function newJoinCode() {
    joinToken = token();
    expiry = clock() + 12 * 3600000;
    remoteCtl?.rotate();
    // The typed code changes with the QR: the old one is deleted at controller.plus and stops
    // working at once, and the new one is registered there.
    joinCodeCtl?.rotate();
  }
  // A phone that is not on this network: the same seat as a local one, reached through the relay
  // room. Its socket stand-in turns the frames the bridge sends into relay-room calls.
  function remoteSocket(rid) {
    return {
      remote: true,
      rid,
      readyState: 1,
      secure: false,
      local: false,
      lastView: "",
      send(raw) {
        let f;
        try {
          f = JSON.parse(raw);
        } catch {
          return;
        }
        if (f.type === "view") {
          const key = JSON.stringify(f.view);
          if (key === this.lastView) return;
          this.lastView = key;
          remoteCtl?.view(rid, f.view);
        } else if (f.type === "feedback") {
          const { v, type, ...frame } = f;
          return remoteCtl?.feedback(rid, frame) ?? false;
        }
        // Pings, welcomes and errors belong to the phone's own relay session.
      },
      close() {
        if (this.readyState === 3) return;
        this.readyState = 3;
        remoteCtl?.remove(rid);
      },
      terminate() {
        this.close();
      },
    };
  }
  // What a phone learns about this computer when it joins. With a relay address, a phone that
  // pairs can come back from any network (remote.mjs, computer join).
  function computerInfo() {
    const s = remoteCtl?.status();
    return s?.computer ? { ...computer, relay: { origin: s.origin, id: s.computer } } : computer;
  }
  // Left, right and middle click on every platform's helper.
  const presetMouseButtons = [0, 1, 2];
  const presetCatalog = () => ({ ...presets.snapshot(), startingId: startingPreset().id, mouseButtons: presetMouseButtons, supportedKeys: supportedKeys(backend), ...(backend.os ? { nativeAvailable: padReady(backend) } : {}) });
  // A phone uses the profile somebody chose for it. Until then it follows the starting profile:
  // the Gamepad starter where this computer can create a gamepad, Arrows and Space where it
  // cannot, so a first press always does something and nothing is substituted silently.
  const startingPreset = () => presets.get(startingPresetId(backend));
  // The profile somebody chose for this phone (its own), and the one it uses now: while a game
  // linked to a profile is in front, a Pro phone of the Controller kind uses that profile.
  const ownPreset = (p) => presets.get(p.profile.presetId) || startingPreset();
  const activePreset = (p) => (p.game && presets.get(p.game.id)) || ownPreset(p);
  // The profile as this phone can press it. A built controller's hidden controls keep their saved
  // targets but send nothing, so they never make a gamepad or ask for Accessibility: what the phone
  // draws decides (qa/parts/CONTRACT.md). Play Now draws its own controller with every control.
  const outputPreset = (p) => { const preset = activePreset(p); return playNow ? preset : reachableTable(preset, drawnParts(p.settings, preset), p.profile.buttons); };
  // A phone that lists the shapes among its button letters can draw them (the contract in
  // qa/studio-one-page/CONTRACT.md). Every other phone keeps its letters.
  const drawsShapes = (p) => !!p.settings?.some(row => row.id === "labels" && row.options?.some(option => option[0] === "playstation"));
  // One kind for gamepad buttons, keys and the mouse together: the Controller ("gamepad").
  const studioMode = p => controllerChoice(p).kind;
  const studioProfile = (p, mode = studioMode(p)) => {
    if (mode === 'gamepad') return activePreset(p);
    if (mode === 'deck') return decks.get(controllerChoice(p).deckId || p.deckProfileId || profiles.idFor(p.pairingId,'deck')) || decks.list()[0];
    return profiles.get(p.studioProfiles?.[mode]) || profiles.choice(p.pairingId,mode);
  };
  const starterList = () => decks.starters?.() || starterDecks(platform);
  const studioLibrary = () => [
    ...profiles.list(),
    ...presets.snapshot().presets.map(p=>({...p,mode:'gamepad',builtin:p.id===p.base})),
    ...(starters=>decks.list().map(p=>({...p,mode:'deck',base:p.base||(starters.some(d=>d.id===p.id)?p.id:'media'),builtin:starters.some(d=>d.id===p.id)})))(starterList()),
  ];
  // The games linked to profiles (the names the studio shows, never sent anywhere else), and
  // the game in front now with the profile it brings, for "Use for the game in front now".
  const gameCatalog = () => {
    const os = osOf(platform), link = gameFront.id ? gameLinks.forApp(platform, gameFront.id) : null;
    return {
      links: gameLinks.list().filter(l => l.mode === 'gamepad' && l.app[os]?.length && presets.get(l.profile)).map(l => ({ id: l.id, profile: l.profile, name: l.name, apps: l.app[os], ...(l.steam ? { steam: l.steam } : {}) })),
      front: gameFront.id ? { id: gameFront.id, name: gameFront.name || gameFront.id, profile: link && presets.get(link.profile) ? link.profile : null } : null,
      supported: backend.frontAppSupported !== false,
    };
  };
  const studioCatalog = () => ({warnings:[...new Set([decks.warning,profiles.warning,presets.snapshot().warning,gameLinks.warning].filter(Boolean))],profiles:studioLibrary(), defaults:{mode:'gamepad',id:(presets.default()||startingPreset()).id,chosen:!!presets.default()}, games:gameCatalog()});
  const rememberedPhones = () => (pairings?.list() || []).map(x=>{
    const seat=[...seats.values()].find(s=>s.pairingId===x.id), saved=presets.assigned(x.id)||startingPreset(), choice=decks.choiceFor(x.id);
    const mode=choice.kind;
    const profile=mode==='gamepad'?saved:mode==='deck'?decks.get(choice.deckId):profiles.choice(x.id,mode);
    return {...x,live:!!seat?.ws,seatId:seat?.id,mode,profileId:profile?.id,profileName:profile?.name,controller:choice};
  });
  function inputProblem(p) {
    if (!p.ws) return { code: "disconnected", text: "Reconnect this phone to continue.", hint: "Reconnect to your computer." };
    if (!p.approved) return null;
    const choice = controllerChoice(p), mapped = choice.kind === "gamepad" && usesSystem(outputPreset(p));
    if (["stopped", "unavailable"].includes(backend.phase)) return { code: "helper", text: "Computer input stopped. Reopen Controller+ to reconnect the input helper.", hint: "Reopen Controller+ on your computer." };
    if ((mapped || choice.kind !== "gamepad") && backend.os === "macOS" && !backend.systemEnabled)
      return { code: "accessibility", text: "macOS has not allowed Controller+ to press keys or move the pointer.", hint: "Allow Controller+ in Accessibility on your Mac." };
    if(choice.kind!=='gamepad' && (!p.ws.secure || p.ws.remote))return {code:'direct',text:'This mode needs the phone app on this Wi-Fi.',hint:'Open the phone app on this Wi-Fi and scan this computer’s code.'};
    if (mapped && layoutUsesMouse(outputPreset(p))) {
      if (!p.ws.secure || p.ws.remote) return { code: "direct", text: "This layout needs an encrypted direct connection. Open the phone app on this Wi-Fi and scan this computer's code.", hint: "Mouse needs an encrypted direct connection on this Wi-Fi." };
      if (!p.layoutApproved && !p.presetMouseAllowed) return { code: "layout-approval", text: "Allow this layout to move the pointer and click. This phone joined automatically.", hint: "Allow this layout on your computer to use the mouse." };
    }
    if ((mapped || choice.kind !== "gamepad") && backend.os && !backend.systemEnabled) return { code: "system", text: "Computer input is unavailable. Check the input helper's permissions, then try again.", hint: "Check input permissions on your computer." };
    // A profile that sends gamepad buttons explains itself where no gamepad can be made.
    if (choice.kind === "gamepad" && usesPad(outputPreset(p)) && backend.phase === "ready" && !padReady(backend))
      return { code: "gamepad", text: noGamepadText(backend.os), hint: "Gamepad buttons are off on this computer. Choose keys there." };
    if (choice.kind !== "gamepad" && !supportsSurfaces(p.app)) return { code: "old-app", text: "Update Controller+ on this phone to use this control.", hint: "Update Controller+ on this phone." };
    if (p.systemRequested && !p.systemAllowed) return { code: "system-approval", text: "This phone is asking for mouse, keyboard and media control. Allow it below.", hint: "Allow mouse, keyboard and media on your computer." };
    return null;
  }
  const baseController = p => p.pairingId ? decks.choiceFor(p.pairingId) : p.controller;
  const controllerChoice = p => {const base=baseController(p);return base.kind==='deck' && p.followDeckId && decks.get(p.followDeckId)?{kind:'deck',deckId:p.followDeckId}:base;};
  const localController = p => !!p.ws?.secure && !p.ws.remote && !p.kicked && controllerChoice(p).kind !== "gamepad";
  const deckGranted = p => localController(p) && (controllerChoice(p).kind === "deck" || backend.systemEnabled && (controllerChoice(p).kind !== "keyboard" || backend.textInput !== false));
  // Relative helpers already use the OS's acceleration. Only an explicit
  // position-posting capability enables our physical trackpad conversion.
  const positionTrackpad = () => backend.pointerMode === "position";
  function cancelTrackpad(p, emit = true) {
    const frames = p.trackpadFeel?.scroll.cancel() || [];
    if (emit) for (const frame of frames) native(frame);
    delete p.trackpadFeel;
    if (trackpadOwner === p) trackpadOwner = null;
  }
  function trackpad(p) {
    for (const other of seats.values())
      if (other !== p && other.controllerChange?.trackpad) release(other);
    if (trackpadOwner && trackpadOwner !== p) release(trackpadOwner);
    trackpadOwner = p;
    return p.trackpadFeel ||= { pointer: new PointerFeel(backend.trackpadFeel), scroll: new ScrollFeel(backend.trackpadFeel) };
  }
  const assignedDeck = p => controllerChoice(p).kind === "deck" ? decks.get(controllerChoice(p).deckId) : null;
  // Every change of a phone's deck page goes through here. Leaving a page retires the actions
  // started on it (a macro waiting out a delay), so coming back to the same page cannot revive them.
  function turnDeckPage(p, id) {
    if (p.deckPage === id) return;
    if (p.deckPage !== undefined) {
      // Only the deck's own actions belong to a page. The connection's ordered hand-over queue
      // does not: clearing it here left a relay-to-direct hand-over unfinished until new input.
      p.actionGeneration = (p.actionGeneration || 0) + 1;
      // A retired action's key-up will be refused, so let go of what it holds now. Only this
      // phone's deck contribution: a key another phone or control also holds stays down.
      if (p.deckKeys?.size || p.deckMouse?.size) { p.deckKeys = new Set(); p.deckMouse = new Set(); reconcile(); }
    }
    p.deckPage = id;
  }
  const proAccess=(p,owner)=>!owner||p.pro===true||[p.pairingId,p.proIdentity].includes(owner);
  function currentPage(p, deck = assignedDeck(p)) {
    if (!deck) return null;
    if (!deck.pages.some(page => page.id === p.deckPage&&proAccess(p,page.proOwner))) turnDeckPage(p, deck.pages[0].id);
    return deck.pages.find(page => page.id === p.deckPage);
  }
  function followApp(p) {
    const base=baseController(p);if(base.kind!=='deck' || !p.approved || !p.ws?.secure || p.ws.remote){delete p.followDeckId;return;}
    const field = { darwin: "mac", win32: "windows", linux: "linux" }[platform];
    if(p.followSuppressed!==frontApp.id)delete p.followSuppressed;
    const own=decks.get(base.deckId)?.pages.some(page=>page.followApp);
    const match=own?null:decks.list().find(d=>d.autoFollow!==false && STARTER_APPS[d.id]?.[field]?.some(id=>id.toLowerCase()===frontApp.id?.toLowerCase()));
    const targetId=p.followSuppressed===frontApp.id?null:match?.id;
    if(p.followDeckId!==targetId){if(p.followDeckId || targetId){turnDeckPage(p,undefined);}p.followDeckId=targetId;}
    const deck=assignedDeck(p);if(!deck)return;
    const target = deck.pages.find(page => proAccess(p,page.proOwner) && followsApp(page, platform, frontApp.id));
    if (target) { if (!p.followReturn) p.followReturn = currentPage(p, deck).id; turnDeckPage(p, target.id); }
    else if (p.followReturn) { turnDeckPage(p, p.followReturn); delete p.followReturn; currentPage(p, deck); }
  }
  // Profiles that switch by game (Pro on the phone). While a game linked to a profile is in
  // front, every Pro phone of the Controller kind uses that profile; when it leaves, each goes
  // back to its own. A profile chosen by hand for a phone while the game is in front wins until
  // the game leaves (like a deck's followSuppressed). Only the game's name reaches the phone.
  const ownApp = app => !!app.id && ownApps.some(id => osOf(platform) === "windows" ? id.toLowerCase() === app.id.toLowerCase() : id === app.id);
  function gameTarget(p) {
    if (p.pro !== true || !p.approved || p.kicked || studioMode(p) !== "gamepad" || !gameFront.id || p.gameSuppressed === gameFront.id) return null;
    const link = gameLinks.forApp(platform, gameFront.id, "gamepad"), preset = link && presets.get(link.profile);
    // A game whose profile is the phone's own changes nothing on it.
    return preset && preset.id !== ownPreset(p).id ? { id: preset.id, app: gameFront.id, name: Array.from(gameFront.name || link.name).slice(0, 24).join("") } : null;
  }
  /** Re-evaluates one phone. Returns "game" (switched to a game's profile), "back" or null. */
  function followGame(p) {
    if (p.gameSuppressed !== undefined && p.gameSuppressed !== gameFront.id) delete p.gameSuppressed;
    const target = gameTarget(p), was = p.game;
    if (target ? was?.id === target.id && was.app === target.app : !was) { if (target) was.name = target.name; return null; }
    const before = was?.id || ownPreset(p).id;
    if (target) p.game = target; else delete p.game;
    if ((p.game?.id || ownPreset(p).id) !== before) {
      // What the old profile held lets go once, the way any change of a phone's profile does
      // (an owner's edit): keys and mouse buttons (a key another phone holds stays down), the
      // gamepad, rumble, and a hand-over to a direct connection in progress. Nothing is pressed
      // again until the phone reports its controls under the new profile.
      releaseStudioOutput(p, "gamepad");
      p.extras = new Set();
      p.gameKeysAllowed = usesSystem(activePreset(p));
      applyPhoneProfile(p);
    }
    // From the first switch on this connection the phone's view names what it uses (view()).
    if (target) p.namedByGame = true;
    return target ? "game" : "back";
  }
  function followGames() {
    const moved = new Set();
    for (const p of seats.values()) { const result = followGame(p); if (result) moved.add(result); }
    if (moved.size) permission();
    for (const kind of moved) if (clock() - (gameCounted[kind] ?? -Infinity) >= 60000) { gameCounted[kind] = clock(); usage.feature("profiles", kind === "game" ? "game-switch" : "game-return"); }
    return moved;
  }
  // A profile chosen by hand for this phone while a game is in front wins until that game leaves.
  function chosenByHand(p) {
    if (!gameFront.id) return;
    if (p.game) usage.feature("profiles", "game-keep");
    p.gameSuppressed = gameFront.id;
  }
  const deckValues = () => Object.fromEntries(decks.list().map(d => [d.id, decks.values(d.id)]));
  const deckCatalog = () => ({ decks: decks.list(), choices: decks.choices(), values: deckValues() });
  // Proof identifies a pairing; only the current store can grant its seat approval.
  function approvePairing(p, pairingId) {
    if (!pairingId || !pairings?.key(pairingId)) return false;
    p.pairingId = pairingId;
    p.approved = true;
    return true;
  }
  function newSeat(name, pairingId) {
    // What somebody chose for this phone; a new phone takes what the owner set for new phones.
    const chosen = pairingId ? presets.assigned(pairingId) : presets.default();
    const slot = Array.from({ length: 8 }, (_, i) => i).find(
      (i) => ![...seats.values()].some((p) => p.slot === i),
    );
    // The phone shows its seat id as its player number ("p1" is Player 1), so a seat takes its
    // slot's number: a phone that comes back after its old seat expired is Player 1 again, not 2.
    let id = "p" + (slot + 1);
    while (seats.has(id)) id = "p" + nextSeat++;
    const p = {
      id,
      slot,
      pairingCode: String(crypto.randomInt(1000, 10000)),
      name: String(name || "Player")
        .replace(/[\x00-\x1f\p{Cf}]/gu, "")
        .slice(0, 24),
      profile: {
        ...(chosen ? { presetId: chosen.id } : {}),
        // Phones send shaped input: tilt has its own dead zone and smoothing, a touch stick
        // rests at exactly zero, and games add their own stick dead zone. A second one here
        // swallowed small wheel and flight movements (a 20 degree turn lost a fifth of its
        // value), so it stays off unless the owner sets one through the profile API.
        deadzone: 0,
        invertY: false,
        buttons: Array.from({ length: 16 }, (_, i) => i),
      },
      controller: decks.choiceFor(pairingId),
      studioProfiles: {},
      proIdentity: token(),
      // A paired phone comes straight back; a new one waits for the owner when they ask.
      approved: !phoneSettings.askNewPhones,
      layoutApproved: presets.layoutApproved(pairingId),
      gameKeysAllowed: usesSystem(chosen || startingPreset()),
      systemAllowed: false,
      presetMouseAllowed: false,
      systemRequested: false,
      gamepadCreated: false,
      input: NEUTRAL(),
      firstPressAt: null,
      firstMinuteDismissed: false,
    };
    seats.set(id, p);
    if (pairingId) approvePairing(p, pairingId);
    return p;
  }
  let stateRevision=0;
  const state = (owner = false) => ({
    type: "state",
    room: {
      id: room,
      name: "Your computer",
      revision: ++stateRevision,
      players: [...seats.values()]
        .filter((p) => !p.kicked)
        .map((p) => ({
          id: p.id,
          name: p.name,
          connected: !!p.ws,
          approved: !!p.approved,
          ...(owner ? {firstPressAt:p.firstPressAt,firstMinuteDismissed:p.firstMinuteDismissed} : {}),
          systemAllowed: p.systemAllowed,
          presetMouseAllowed: p.presetMouseAllowed,
          layoutApproved: !!p.layoutApproved,
          inputProblem: inputProblem(p),
          effectivePresetId: activePreset(p).id,
          systemRequested: p.systemRequested,
          gameKeysAllowed: !!p.gameKeysAllowed,
          secure: !!p.ws?.secure,
          remote: !!p.remoteId,
          route: p.remoteId ? p.route || "relay" : "local",
          gamepadCreated: p.gamepadCreated,
          // presetId and mode as 1.12.0 named them: the profile in use, and "gamepad" unless it presses keys.
          profile: { ...p.profile, presetId: activePreset(p).id, mode: usesSystem(activePreset(p)) ? activePreset(p).id : "gamepad" },
          controller: controllerChoice(p),
          drawsScreens: supportsSurfaces(p.app),
          // The Controller+ app (where Pro is sold) or a phone browser.
          inApp: ["ios", "android"].includes(p.app?.platform),
          // Keep the version on the host. Only the owner needs a compatibility hint.
          ...(owner && ["ios", "android"].includes(p.app?.platform) && compareVersions(p.app?.version,"1.26.0") < 0
            ? { legacyKeyboards: true } : {}),
          presetName: activePreset(p).name,
          mode: studioMode(p),
          studioProfileId: studioProfile(p)?.id,
          // A controller's own profile: choosing the Controller again is a choice made by hand.
          lastProfiles: Object.fromEntries(['gamepad','trackpad','keyboard','deck'].map(mode=>[mode,mode==='gamepad'?ownPreset(p).id:studioProfile(p,mode)?.id])),
          labelShapes: drawsShapes(p),
          // The deck's newer icons (search, copy, screenshot...): drawn by phones that say so.
          newIcons: !!p.surfaceFeatures?.includes("surface-icons-2"),
          pingMs: p.pingMs ?? null,
          ...(owner && p.approved && p.ws?.remote ? {
            canRetryDirect: !!remoteCtl?.canRetryDirect?.(p.remoteId),
            network: p.network || "unknown"
          } : {}),
          ...(p.remoteConnection ? { connection: { ...p.remoteConnection }, reservedUntil: p.ws ? null : p.until } : {}),
          ...(owner ? { status: phoneCodes({ connected: !!p.ws, approved: !!p.approved, remote: !!p.remoteId, pingMs: p.pingMs, inputProblem: inputProblem(p) }).map(code => codeInfo(code, backend.os)) } : {}),
          ...(owner ? { pairingId:p.pairingId, pairingCode: p.pairingCode, settings: p.settings?supportedSettings(p.settings,p.settingsKeys):null, settingsKeys:p.settingsKeys ?? null, pro:p.pro ?? null, proIdentities:[p.pairingId,p.proIdentity].filter(Boolean), canOpenPro:!!p.ws?.secure && !p.ws.remote && p.approved && ["ios","android"].includes(p.app?.platform) && typeof p.pro==='boolean',
            // The game in front whose profile this phone uses now, and the profile it goes back to.
            game: p.game && activePreset(p).id === p.game.id ? { name: p.game.name, profileId: p.game.id } : null, ownProfileId: ownPreset(p).id } : {}),
        })),
    },
    game: null,
    ...(owner ? {playNow: playNow?.game.public || null} : {}),
    tier: "local",
  });
  const surfaceOptions = p => ({ quick: p.surfaceFeatures?.includes("surface-quick"), live: p.surfaceFeatures?.includes("surface-keyboard-live"), flash: p.surfaceFlash || null, language:studioProfile(p,'keyboard')?.config.language || 'auto' });
  const view = (p) => {
    if (!p.approved)
      return { kind: "gamepad", title: computer.name, completeControls: true, labels: "standard", hint: "Waiting for " + computer.name + " to let you in.", desktop: true };
    // A paired phone on the relay can find this computer again after its LAN address changes.
    // The hint carries no credentials; the phone must still pin the computer's certificate.
    // The relay room's player id can differ from this computer's stable paired seat id.
    const address = directAddress();
    const direct = p.remoteId && p.pairingId && address && securePort
      ? { direct: { host: address, port: securePort }, playerId: p.id } : {};
    if (playNow) return {...playNow.view(p.id), ...direct};
    const unavailable = controllerChoice(p).kind !== "gamepad" && !deckGranted(p);
    const wanted = { deck: "The button deck", trackpad: "The trackpad", keyboard: "The keyboard" }[controllerChoice(p).kind] || "This controller";
    const fallbackNotice = unavailable ? { notice: { code: "D6", level: "info", text: p.ws?.remote || !p.ws?.secure
      ? "Using Gamepad. " + wanted + " needs a direct connection to this computer on the same Wi-Fi."
      : controllerChoice(p).kind === "keyboard" && backend.textInput === false
        ? "Using Gamepad. This computer cannot type text from the phone."
        : "Using Gamepad. Allow Controller+ in Accessibility on this computer to use Trackpad or Keyboard." } } : {};
    if (deckGranted(p)) {
      const deck = assignedDeck(p);
      if (deck) {
        const states = { mic: audio.micMuted === true, mute: audio.muted === true, ...(Number.isFinite(audio.volume) ? { volume: audio.volume } : {}), obs: deckServices.obs.state(), ...decks.values(deck.id) };
        return { ...surfaceProblem(viewFor(enrichDeckSurface(deckSurface(deck, deck.pages.indexOf(currentPage(p, deck)), { front: frontApp.name || "", states, pro:p.pro===true, identities:[p.pairingId,p.proIdentity].filter(Boolean), newIcons:p.surfaceFeatures?.includes("surface-icons-2") }), deck, states), p.app), p), desktop: true, ...direct };
      }
      if (controllerChoice(p).kind === "trackpad") return { ...surfaceProblem(viewFor(trackpadSurface(surfaceOptions(p)), p.app), p), desktop: true, ...direct };
      if (controllerChoice(p).kind === "keyboard") return { ...surfaceProblem(viewFor(keyboardSurface(surfaceOptions(p)), p.app), p), desktop: true, ...direct };
    }
    return p.systemAllowed && p.systemRequested && backend.systemEnabled
      ? {
          kind: "desktop",
          title: "Your computer",
          textInput: backend.textInput !== false,
          text: activePreset(p).name + ": mouse, keyboard and media controls are enabled for this phone.",
        }
      : {
          kind: "gamepad",
          title: "Your computer",
          completeControls: true,
          // A controller built from parts: a phone that follows the game draws it; an older phone
          // reads completeControls and shows the nearest built-in layout.
          ...(activePreset(p).parts ? partsView(activePreset(p).parts) : {}),
          // The lettering of the family games see; a phone whose letters follow the game prints
          // it. Shapes go only to a phone that says it can draw them.
          labels: presetLabelSet(activePreset(p), drawsShapes(p)),
          // The letter each face button sends, when the owner moved one (or the phone swaps A
          // and B itself): then the letters must say what each button really sends.
          ...faceLabels(p.profile.buttons),
          ...faceLabelsView(activePreset(p), p.profile.buttons),
          ...(activePreset(p).shape ? {modes:[activePreset(p).shape]} : {}),
          // A control that presses a key prints that key beside it on the phone ("Space", "WASD").
          ...presetCaptionsView(activePreset(p), p.profile.buttons),
          hint: inputProblem(p)?.hint || (
            !usesPad(outputPreset(p)) || p.gamepadCreated
              ? activePreset(p).name + ": ready to play."
              : activePreset(p).name + ": paired. Check controller setup on your computer."),
          // A phone that switched by game: the phone apps show these words for a moment when they
          // change ("Rocket League · Racing", then its own profile's name when the game leaves). A
          // phone that never switched keeps its usual words.
          ...(p.namedByGame ? { modeName: p.game ? p.game.name + " · " + activePreset(p).name : activePreset(p).name } : {}),
          desktop: true,
          ...fallbackNotice,
          ...direct,
        };
  };
  function surfaceProblem(view, p) {
    const problem = inputProblem(p);
    if (!problem) return view;
    const next = structuredClone(view);
    function mark(part) {
      if (part?.type === "lcd") { part.sub = problem.hint; return true; }
      return part?.children?.some(mark);
    }
    if (next.surface) mark(next.surface.root);
    return { ...next, hint: problem.hint };
  }
  // The computer's gamepad for a phone exists only while that phone's profile sends a gamepad
  // signal: a profile of keys alone leaves no gamepad behind for games to find. A phone that
  // is away for a moment keeps its gamepad until its seat goes (games handle unplugging badly).
  function syncPad(p) {
    if (!p.padSent || p.approved && !deckGranted(p) && usesPad(outputPreset(p)) && padReady(backend)) return;
    p.padSent = false; p.gamepadCreated = false; p.padPulses = new Map();
    stopRumble(p);
    native({ type: "remove", player: p.slot });
  }
  function broadcast() {
    // The typed code names the QR's link: a new relay room or address is registered with it.
    joinCodeCtl?.sync();
    try { watchState({ players: diagnosticRows(), backend, remote: watchedRemote() }); } catch {}
    for (const p of seats.values()) syncPad(p);
    playNow?.sync([...seats.values()]);
    onJoinRequests(state().room.players);
    for (const ws of clients) {
      send(ws, state(ws.role === "host"));
      if (ws.role === "host")
        send(ws, {
          type: "desktop-status",
          revision: stateRevision,
          backend,
          presets: presetCatalog(),
          studio: studioCatalog(),
          ...deckCatalog(),
          joinURL: qrLink(),
          expires: expiry,
          askNewPhones: phoneSettings.askNewPhones,
          remote: remoteCtl?.status() || { state: "off" },
          joinCode: joinCodeCtl?.status() ?? null,
          phones: rememberedPhones(),
          // Remembered or forgotten phones that are not on disk yet, as the owner should read it.
          pairingsProblem: pairings?.problem?.message || null,
          usage: usage.status(),
          codes: computerCodes(backend, watchedRemote()).map(code => codeInfo(code, backend.os)),
        });
      // A removed phone's socket stays here until it finishes closing: it has no seat to show.
      else if (ws.seat && seats.has(ws.seat))
        send(ws, { type: "view", view: view(seats.get(ws.seat)) });
    }
    // Remote phones get their view only when it changes (their socket stand-in compares).
    for (const p of seats.values()) if (p.ws?.remote) send(p.ws, { type: "view", view: view(p) });
  }
  let heldKeys = new Set(), heldMouse = new Set();
  // A held key repeats as a keyboard's does: further key-downs marked as repeats while the key
  // stays down, at the pace its control chose (web/key-repeat.mjs). Without them a game, menu or
  // list that moves one step per key press took one step and stopped. Only keys of a profile
  // repeat; the helper presses nothing for a repeat of a key it does not hold.
  const repeating = new Map();
  let repeatTimer = null;
  const heldRepeat = (key) => { let best = null; for (const seat of seats.values()) if (seat.profileKeys?.has(key)) best = quickerRepeat(best, seat.profileRepeats?.get(key)); return best; };
  function repeatKeys() {
    if (repeatTimer) { clearTimeout(repeatTimer); repeatTimer = null; }
    // A Linux desktop repeats a held key itself (the helper's device has no repeat of its own).
    if (backend.os === "Linux") { repeating.clear(); return; }
    const now = clock(); let due = Infinity;
    for (const [key, state] of repeating) {
      if (!heldKeys.has(key)) { repeating.delete(key); continue; }
      const how = heldRepeat(key);
      if (!how) continue;
      if (now - state.at >= repeatGap(how.mode, state.count, how.level)) {
        native({ type: "system", action: "key", key, down: true, repeat: true });
        state.count++; state.at = now;
      }
      due = Math.min(due, state.at + repeatGap(how.mode, state.count, how.level));
    }
    if (due < Infinity && !closing) { repeatTimer = setTimeout(repeatKeys, Math.max(1, due - now)); repeatTimer.unref?.(); }
  }
  function reconcile(clickCounts = {}) {
    const keys = new Set(), mouse = new Set();
    const available = new Set(supportedKeys(backend));
    for (const seat of seats.values()) {
      for (const key of [...(seat.profileKeys || []), ...(seat.pulseKeys || [])]) if (available.has(key)) keys.add(key);
      for (const key of [...(seat.systemKeys || []), ...(seat.deckKeys || [])]) keys.add(key);
      for (const button of [...(seat.profileMouse || []), ...(seat.systemMouse || []), ...(seat.pulseMouse || []), ...(seat.deckMouse || [])]) mouse.add(button);
    }
    // A key comes up before the modifiers it was pressed with (Ctrl + C lets go of C first).
    const lifted = [...heldKeys].filter(key => !keys.has(key));
    for (const key of [...lifted.filter(key => !isModifier(key)), ...lifted.filter(isModifier)]) native({ type: "system", action: "key", key, down: false });
    for (const button of heldMouse) if (!mouse.has(button)) native({ type: "system", action: "click", button, down: false, ...(clickCounts[button] ? { count: clickCounts[button] } : {}) });
    for (const key of keys) if (!heldKeys.has(key)) { native({ type: "system", action: "key", key, down: true }); repeating.set(key, { count: 0, at: clock() }); }
    for (const button of mouse) if (!heldMouse.has(button)) native({ type: "system", action: "click", button, down: true, ...(clickCounts[button] ? { count: clickCounts[button] } : {}) });
    heldKeys = keys;
    heldMouse = mouse;
    repeatKeys();
  }
  function retireInputWork(p, keepChange = false) {
    p.actionGeneration = (p.actionGeneration || 0) + 1;
    typingQueue.discard(p.id);
    if (!keepChange) { delete p.controllerChange; p.switching = false; }
    if (p.handoff) {
      p.handoff.pending = [];
      p.handoff.inputInvalidated = true;
    }
  }
  function clearInputWork(p, invalidateActions = true, keepChange = false) {
    if (invalidateActions) retireInputWork(p, keepChange);
    p.profileKeys = new Set();
    p.profileMouse = new Set();
    p.systemKeys = new Set();
    p.systemMouse = new Set();
    p.pulseKeys = new Set();
    p.pulseMouse = new Set();
    p.padPulses = new Map();
    p.deckKeys = new Set();
    p.deckMouse = new Set();
    p.extras = new Set();
    p.mouseRemainder = [0, 0];
    p.scrollRemainder = [0, 0];
    p.stickTaps = createStickTaps();
    p.stickHeld = [{},{}];
    p.doubleClickHeld = new Set();
  }
  function release(p, invalidateActions = true) {
    // The input watchdog releases physical holds. A still-authorized gesture's
    // bounded inertia has its own decay and must not stop at that idle timeout.
    const keepInertia = !invalidateActions && p.trackpadFeel?.scroll.momentum && p.approved
      && backend.systemEnabled && deckGranted(p) && controllerChoice(p).kind === "trackpad" && p.ws?.readyState === 1;
    if (!keepInertia) cancelTrackpad(p);
    stopRumble(p);
    clearInputWork(p, invalidateActions);
    reconcile();
    if (p.neutral) return;
    p.neutral = true;
    p.input = NEUTRAL();
    delete p.inputSocket;
    // The control test shows the release too (a phone that left must not look held).
    p.monitor = { axes: [0, 0, 0, 0], buttons: Array(16).fill(0) };
    scheduleMonitor();
    // Reconciliation already released this phone. A redundant helper-wide reset
    // would discard another phone's queued typing when its reply comes back, and
    // would end another phone's trackpad scroll that is still going (fingers
    // moving, or the glide after they lift) while that phone keeps scrolling.
    const scrolling = trackpadOwner && trackpadOwner !== p && (trackpadOwner.trackpadFeel?.scroll.active || trackpadOwner.trackpadFeel?.scroll.momentum);
    if (!keepInertia && !scrolling && (p.systemAllowed || p.presetMouseAllowed || p.gameKeysAllowed) && !heldKeys.size && !heldMouse.size
        && !typingQueue.inFlight && !typingQueue.pending.length)
      native({ type: "system", action: "release" });
    native({ type: "neutral", player: p.slot });
  }
  function choosePreset(p, preset) {
    release(p);
    p.profile.presetId = preset.id;
    p.gameKeysAllowed = usesSystem(activePreset(p));
    p.systemRequested = false;
  }
  const mouseAllowed = (p) => p.approved && (p.layoutApproved || p.presetMouseAllowed) && p.inputSocket === p.ws && !!p.ws?.secure && !p.ws?.remote;
  const liveInput = (p) => p.ws?.readyState === 1 && !p.kicked && !p.neutral &&
    (p.ws.remote || clock() - p.lastInput <= 1000);
  function forgetNativeHolds(keepChange = false) {
    typingQueue.reset();
    heldKeys.clear();
    heldMouse.clear();
    for (const p of seats.values()) {
      cancelTrackpad(p, false);
      stopRumble(p);
      clearInputWork(p, true, keepChange);
      p.neutral = true;
      p.input = NEUTRAL();
      delete p.inputSocket;
      p.monitor = { axes: [0, 0, 0, 0], buttons: Array(16).fill(0) };
    }
    scheduleMonitor();
  }
  function restoreSystemInput() {
    // Clear every seat before reconciling the union, including stale desktop events.
    for (const p of seats.values()) {
      p.profileKeys = new Set();
      p.profileMouse = new Set();
      if (!liveInput(p) || (!deckGranted(p) && (!p.systemAllowed || !p.systemRequested || !p.ws.secure || p.ws.remote))) {
        p.systemKeys = new Set();
        p.systemMouse = new Set();
      }
    }
    if (!backend.systemEnabled) return;
    for (const p of seats.values())
      if (liveInput(p) && usesSystem(outputPreset(p))) deliver(p, false);
    reconcile();
  }
  function shapedInput(p) {
    return {
      axes: p.input.axes.map((x, i) => deadzone(x, p.profile.deadzone) * (p.profile.invertY && (i === 1 || i === 3) ? -1 : 1)),
      buttons: p.profile.buttons.map((i) => p.input.buttons[i]),
    };
  }
  // Freshness belongs to the connection whose input is delivered, including
  // while a candidate owns p.ws. Queued candidate traffic is never activity.
  function inputActivity(p) {
    const owner = p.handoff?.ws || p.ws;
    const remote = owner?.remote && remoteCtl?.inputActivity?.(owner.rid);
    // Older adapters own their watchdog and report a neutral snapshot on loss.
    // Without their activity API, do not impose the local socket's timeout.
    return { owner, age: remote ? remote.age : owner?.remote && !remoteCtl?.inputActivity ? 0 : clock() - p.lastInput,
      window: owner?.remote ? 1200 : 1000 };
  }
  let permissionRequested;
  // Allow access was pressed for a phone that is still a gamepad: macOS is asked, then checked
  // until it says yes, so the phone's other modes open.
  let accessWanted = false;
  const wantsAccess = () => accessWanted && [...seats.values()].some(p => p.approved && p.ws);
  function permission(newCause = false) {
    const enabled = wantsAccess() || [...seats.values()].some(
      (p) => p.approved && (p.systemAllowed || p.presetMouseAllowed || usesSystem(outputPreset(p)) || localController(p)) && p.ws,
    );
    if (!newCause && permissionRequested === enabled) return;
    permissionRequested = enabled;
    native({
      type: "system-permission",
      enabled,
      ...(backend.os === "macOS" && backend.accessibilityAsked ? { prompt: false } : {}),
    });
  }
  function refreshDeckState(p) {
    if (!deckGranted(p)) return;
    native({ type: "front-app" });
    if (platform !== "linux") native({ type: "audio", op: "state" });
    else if (startHelper || actionExecFile) actionPending = actionPending.then(() => closing ? null : audioState({ execFile: actionExecFile, onState: processNative })).catch(() => {});
  }
  // Retain refused stops even if their seat or handoff is retired meanwhile.
  const pendingRumbleStops = new Map();
  const rumbleTarget = ws => ws.remote ? ws.rid : ws;
  function retryRumbleStops() {
    for (const [target, queued] of pendingRumbleStops) {
      // A kept remote seat gets a new facade on resume. Resolve its current
      // transport on every retry, and keep the stop while the seat is offline.
      const seat = queued.remote ? remoteSeat(target) : null;
      const ws = queued.remote ? [seat?.ws, seat?.handoff?.ws].find(socket => socket?.remote && socket.rid === target) : queued;
      if (queued.remote && seat && (!ws || ws.readyState !== 1)) continue;
      if (!ws || ws.readyState !== 1 || send(ws, { type: "feedback", ...validateFeedback({ mode: "stop", channel: "vibration" }) }))
        pendingRumbleStops.delete(target);
    }
  }
  function stopRumble(p) {
    if (!p.rumble) return;
    delete p.rumble;
    for (const ws of [p.ws, p.handoff?.ws])
      if (ws) pendingRumbleStops.set(rumbleTarget(ws), ws);
    retryRumbleStops();
  }
  function sendRumble(p) {
    if (!p.ws || !p.rumble) return;
    // The candidate cannot play feedback until welcome. Refresh the old route too so
    // the phone's existing vibration does not expire while that welcome is in flight.
    for (const ws of [p.ws, p.handoff?.ws])
      if (ws && send(ws, {
        type: "feedback",
        ...validateFeedback({ mode: "rumble", low: p.rumble.low, high: p.rumble.high, durationMs: 250 }),
      })) pendingRumbleStops.delete(rumbleTarget(ws));
    p.rumble.sentAt = clock();
  }
  // A handoff has exactly three exits. Only commit may acknowledge success;
  // cancellation restores the old route, and disposal releases its resources.
  function settleHandoff(p, outcome) {
    const previous = p.handoff;
    if (desktopConnectionState(p) !== "candidate") return false;
    if (outcome === "commit" && previous.drain && !previous.ended) return false;
    const candidate = previous.candidate;
    // Remove ownership before any close callback can reenter this seat.
    delete p.handoff;
    if (outcome === "cancel") {
      p.remoteId = previous.remoteId;
      if (previous.ws.readyState === 1) {
        p.ws = previous.ws; p.remoteId = previous.remoteId; p.route = previous.route;
      } else { release(p); p.ws = null; p.until = previous.expired ? clock() - 1 :
        Number.isSafeInteger(previous.reservedUntil) ? previous.reservedUntil : clock() + 300000; }
      p.systemAllowed = false; p.presetMouseAllowed = false; p.systemRequested = false;
      candidate?.terminate();
      sendRumble(p);
      permission(); broadcast();
    } else {
      previous.ws.close();
      if (outcome === "commit") { delete p.remoteConnection; send(candidate, { type: "handoff" }); }
      else candidate?.terminate();
    }
    return true;
  }
  const finishHandoff = p => settleHandoff(p, "commit");
  const discardHandoff = p => settleHandoff(p, "dispose");
  const abandonHandoff = p => settleHandoff(p, "cancel");
  function directInput(p, input) {
    if (!["candidate", "direct"].includes(desktopConnectionState(p))) return;
    input = remoteInput(input);
    if (!input) return;
    const h = p.handoff;
    if (h?.drain && !h.ended) {
      h.pending.push(input);
      h.drainDeadline ||= clock() + 1000;
      return;
    }
    if (h && !finishHandoff(p)) return;
    p.input = input; p.lastInput = clock(); p.neutral = false;
    p.inputSocket = p.ws;
    deliver(p);
  }
  function commitDrained(p, expired = false) {
    const h = p.handoff;
    if (!h) return;
    // With nothing queued yet, the new route's first input commits. A queue that was retired
    // (a reset, an owner edit) has nothing left to wait for: its proven fence alone finishes
    // the route, and nothing old is replayed. Without a fence the deadlines decide, as before.
    if (!h.pending.length && !(h.inputInvalidated && h.ended)) return;
    const pending = h.pending;
    // Without an ordered marker the old route can no longer vouch for a held input.
    if (expired) release(p, false);
    // Legacy timeout is an explicit neutral boundary; strong drains must prove
    // their ordered boundary and are cancelled by the watchdog instead.
    if (expired) h.ended = true;
    if (!finishHandoff(p)) return;
    const generation = p.actionGeneration;
    for (const input of pending) {
      if (p.actionGeneration !== generation) break;
      directInput(p, input);
    }
  }
  function endRemote(p, ended) {
    // Relay removal and takeover share close code 4003. Send the owner's decision first,
    // including to the old route while a direct welcome is still in flight.
    for (const ws of [p.ws, p.handoff?.ws])
      if (ws?.remote) send(ws, { type: "view", view: { kind: "gamepad", desktop: true, ended } });
  }
  // Windows and Linux take whole pointer steps and wheel notches. What a slow finger leaves over
  // waits for its next movement. As on a stick, 40 points of finger travel are one notch (a phone
  // sends 1.7/3 of a point, see pointer-feel.mjs), and Windows also scrolls by parts of a notch.
  // The page follows the finger both ways: a wheel turned right moves the page left.
  function relativeTrackpad(p, action, dx, dy) {
    if (backend.os !== "Windows" && backend.os !== "Linux") return native({ type: "system", action, x: dx, y: dy });
    const scroll = action === "scroll", parts = scroll && backend.os === "Windows" ? 120 : 1;
    const units = scroll ? 3 / 1.7 / 40 * parts : 1, rest = scroll ? (p.trackpadScrollRest ||= [0, 0]) : (p.trackpadMoveRest ||= [0, 0]);
    const whole = [scroll ? -dx : dx, dy].map((value, i) => { rest[i] += value * units; const n = Math.trunc(rest[i]); rest[i] -= n; return n; });
    // One command moves the pointer by at most 200.
    while (whole[0] || whole[1]) {
      const [x, y] = whole.map((n, i) => { const part = Math.max(-200, Math.min(200, n)); whole[i] -= part; return part / parts || 0; });
      native({ type: "system", action, x, y });
    }
  }
  // Turns a phone's latest input into gamepad, game-key or monitor output.
  // A gamepad button pressed for a moment (a stick tap that waited to see if a second tap
  // follows). It joins the phone's next gamepad frames and lets go by itself.
  function pulsePad(p, button) {
    const pulse = {};
    (p.padPulses ||= new Map()).set(button, pulse);
    const timer = setTimeout(() => {
      if (p.padPulses?.get(button) !== pulse) return;
      p.padPulses.delete(button);
      if (!closing && seats.get(p.id) === p && !p.neutral) deliver(p);
    }, 70);
    timer.unref?.();
  }
  function pulseTarget(p, target) {
    if (!target || !p.approved) return;
    if (target.type === "pad") return pulsePad(p, target.button);
    if (!backend.systemEnabled) return;
    const generation = p.actionGeneration, ws = p.ws;
    const current = () => !closing && backend.systemEnabled && p.approved && p.ws === ws && p.actionGeneration === generation;
    if (target.type === "key") {
      if (!supportedKeys(backend).includes(target.code) || heldKeys.has(target.code)) return;
      // The key's modifiers go down before it and come up after it (Cmd+C on a stick's double tap).
      const mods = (target.mods || []).filter(code => supportedKeys(backend).includes(code) && code !== target.code);
      p.pulseKeys ||= new Set();
      for (const code of mods) p.pulseKeys.add(code);
      p.pulseKeys.add(target.code);
      reconcile();
      p.pulseKeys.delete(target.code);
      reconcile();
      if (mods.length) { for (const code of mods) p.pulseKeys.delete(code); reconcile(); }
    } else if (target.type === "wheel") {
      // One step of the wheel per press. macOS scrolls in pixels; the other helpers in notches.
      if (mouseAllowed(p)) native({ type: "system", action: "scroll", x: 0, y: (target.step === "up" ? 1 : -1) * (backend.os === "macOS" ? 40 : 1) });
    } else if (mouseAllowed(p)) {
      const button = target.button ?? 0;
      if (heldMouse.has(button)) return;
      for (let count = 1; count <= (target.type === "double-click" ? 2 : 1); count++) {
        if (!current()) return;
        (p.pulseMouse ||= new Set()).add(button);
        // Only an explicit Double click overrides the helper's timed click sequence.
        reconcile(target.type === "double-click" ? { [button]: count } : {});
        p.pulseMouse.delete(button);
        reconcile(target.type === "double-click" ? { [button]: count } : {});
      }
    }
  }
  function deckNative(p, frame, isCurrent) {
    if (!isCurrent()) return false;
    if (frame.type !== "system") return native(frame);
    if (!backend.systemEnabled) return false;
    // Deck pulses own a separate contribution, just like mapped pulses. An up
    // from a macro cannot remove this phone's sustained system or mapped hold.
    if (frame.action === "key" || frame.action === "click") {
      const field = frame.action === "key" ? "deckKeys" : "deckMouse";
      const value = frame.action === "key" ? frame.key : frame.button;
      p[field] ||= new Set();
      if (frame.down) p[field].add(value); else p[field].delete(value);
      reconcile();
      return true;
    }
    if (frame.action === "hotkey") {
      const aliases = { cmd: "MetaLeft", win: "MetaLeft", ctrl: "ControlLeft", alt: "AltLeft", shift: "ShiftLeft" };
      // Modifiers go down before the key they modify and come up after it, whatever order the
      // deck lists them in ("W, Cmd" from an imported deck must still be Cmd+W, not a typed W).
      const listed = [...new Set(frame.keys.map(key => aliases[key] || key))], modifier = key => /^(Meta|Control|Alt|Shift)(Left|Right)$/.test(key);
      const keys = [...listed.filter(modifier), ...listed.filter(key => !modifier(key))];
      p.deckKeys ||= new Set();
      for (const key of keys) { if (!isCurrent() || !backend.systemEnabled) return false; p.deckKeys.add(key); reconcile(); }
      for (const key of keys.reverse()) { p.deckKeys.delete(key); reconcile(); }
      return true;
    }
    return native(frame);
  }
  // One table, two outputs: what the phone holds on the computer's keyboard and mouse (only
  // while `system` allows it), and what its gamepad shows.
  function mappedOutput(p, preset, axes, buttons, system = true) {
    const taps = (p.stickTaps ||= createStickTaps()).update(preset, buttons, clock());
    if (taps.doubleTaps.length) p.doubleTapMonitor = taps.doubleTaps;
    const held = p.stickHeld ||= [{},{}];
    const extras = [...(p.extras || [])], output = presetOutput(preset, axes, taps.buttons, mouseAllowed(p), 0, extras, held);
    if (system) {
      p.profileKeys = output.keys;
      p.profileRepeats = output.repeats;
      p.profileMouse = new Set([...output.mouse].filter(button => presetMouseButtons.includes(button)));
    }
    const pulses = taps.pulses.filter(target => system || target.type === "pad");
    const double = new Set();
    // A double click and a wheel step happen once per press, not for as long as it is held.
    const check = (target, down, id) => {
      if (down && ["double-click", "wheel"].includes(target?.type)) {
        double.add(id);
        if (system && !p.doubleClickHeld?.has(id)) pulses.push(target);
      }
    };
    preset.buttons.forEach((t, i) => check(t, taps.buttons[i] > .5, "b" + i));
    preset.dpad.forEach((t, i) => check(t, buttons[i + 12] > .5, "d" + i));
    preset.sticks.forEach((s, i) => { if (s.mode === "keys") stickKeys(axes[i*2],axes[i*2+1],held[i]).forEach((on,d) => check(s.directions[d],on,"s"+i+d)); });
    for (const id of extras) check(preset.extras?.[id], true, "x:" + id);
    p.doubleClickHeld = double;
    return { pulses, pad: output.pad };
  }
  function sendPad(p, pad) {
    for (const button of p.padPulses?.keys() || []) pad.buttons[button] = 1;
    if ((!playNow || controllerChoice(p).kind === 'gamepad') && (!p.systemRequested || playNow) && (failedPads.get(p.slot) || 0) < clock()) {
      p.padSent = true;
      native({ type: "input", player: p.slot, axes: pad.axes, buttons: pad.buttons });
    }
  }
  function deliver(p, reconcileKeys = true) {
    // A phone waiting for the owner sends nothing to this computer.
    if (!p.approved || !playNow && deckGranted(p)) return;
    if (isFirstPress(p.input)) firstPress(p);
    p.deliveredAt = clock();
    const { axes, buttons } = shapedInput(p), preset = outputPreset(p);
    // Keys and the mouse need the computer's permission; the gamepad needs a gamepad. A profile
    // that mixes them sends each part that can work.
    const system = usesSystem(preset) && !playNow && backend.systemEnabled && !p.systemRequested;
    const pad = usesPad(preset) && padReady(backend);
    const output = system || pad ? mappedOutput(p, preset, axes, buttons, system) : null;
    if (output && reconcileKeys) {
      if (system) reconcile();
      for (const target of output.pulses) pulseTarget(p, target);
    }
    if (pad) sendPad(p, output.pad);
    // The input test on this computer's page shows each phone live: its latest state at most
    // every 16 ms, and always the last one, so a released stick shows released.
    p.monitor = { ...(pad ? { axes: output.pad.axes, buttons: output.pad.buttons, raw:p.input } : { axes, buttons, raw:p.input }), ...(p.extras?.size ? { extras: [...p.extras] } : {}) };
    scheduleMonitor();
  }
  function scheduleMonitor() {
    if (monitorTimer) return;
    monitorTimer = setTimeout(flushMonitor, 16);
    monitorTimer.unref?.();
  }
  function flushMonitor() {
    monitorTimer = null;
    for (const seat of seats.values()) {
      if (!seat.monitor) continue;
      const { axes, buttons, raw, extras } = seat.monitor;
      seat.monitor = null;
      for (const owner of clients)
        if (owner.role === "host")
          send(owner, { type: "input-monitor", player: seat.id, axes, buttons, ...(raw?{raw}:{}), ...(extras?{extras}:{}), ...(seat.doubleTapMonitor?.length ? { doubleTaps: seat.doubleTapMonitor } : {}) });
      seat.doubleTapMonitor = [];
    }
  }
  function firstPress(p) {
    if (!p.approved || p.firstPressAt !== null) return;
    p.firstPressAt = clock();
    // Onboarding is owner UI state; a press must not replace the phone's view.
    for (const ws of clients) if (ws.role === 'host') send(ws, state(true));
  }
  function clearPlayNowOutput() {
    // Retire holds, queued typing, delayed deck actions and trackpad inertia at
    // both boundaries. Input received during a race must never replay on exit.
    for (const p of seats.values()) {
      cancelTrackpad(p);
      clearInputWork(p);
      if (controllerChoice(p).kind !== 'gamepad' || usesSystem(activePreset(p))) {
        p.neutral = true;
        p.input = NEUTRAL();
        delete p.inputSocket;
      }
    }
    typingQueue.reset();
    reconcile();
  }
  function startPlayNow() {
    if (playNow) return;
    clearPlayNowOutput();
    // Flush helper-side utility work before announcing that the race is open.
    native({type: 'system', action: 'release'});
    playNow = createPlayNow(clock());
    playNow.sync([...seats.values()]);
    playNowAt = clock();
    playNowTimer = setInterval(() => {
      const now = clock();
      const state = playNow.tick([...seats.values()], (now - playNowAt) / 1000);
      playNowAt = now;
      for (const effect of playNow.feedback()) {
        const p = seats.get(effect.playerId);
        if (!p?.approved || !p.ws || p.neutral) continue;
        send(p.ws, {type:'feedback', ...validateFeedback({mode:'cue',cue:effect.cue,volume:.65})});
        if (effect.rumble) send(p.ws, {type:'feedback', ...validateFeedback({mode:'rumble',...effect.rumble})});
      }
      for (const ws of clients) if (ws.role === 'host' && ws.bufferedAmount < 256 * 1024)
        send(ws, {type: 'play-now', game: state});
    }, 1000 / 30);
    playNowTimer.unref();
    broadcast();
  }
  function stopPlayNow() {
    if (!playNow) return;
    clearInterval(playNowTimer);
    playNowTimer = null;
    for (const p of seats.values()) if (p.approved && p.ws)
      send(p.ws, {type:'feedback', ...validateFeedback({mode:'stop',channel:'all'})});
    clearPlayNowOutput();
    playNow = null;
    broadcast();
  }
  // Forgetting succeeds only once the pairing file no longer lists the phone; otherwise its key
  // would work again after a restart. The phone is refused at once either way, and the owner
  // sees the storage problem (pairingsProblem) with a Try again key until a write succeeds.
  async function forgetPairing(pairing, ended = "pairing_revoked") {
    // Revoking the pairing must not depend on a separate preset-file write succeeding.
    pairings?.remove(pairing);
    const durable = pairings?.flush?.();
    durable?.catch(() => {});
    remoteCtl?.revokePairing?.(pairing);
    for (const p of seats.values())
      if (p.pairingId === pairing) {
        endRemote(p, ended);
        discardHandoff(p);
        release(p);
        p.controller = { kind: "gamepad" };
        p.systemAllowed = false; p.presetMouseAllowed = false; p.systemRequested = false;
        p.layoutApproved = false;
        p.approved = false;
        followGame(p);
        p.pendingRemember = false;
        delete p.resume;
        p.pairingId = null;
        if (p.ws) send(p.ws, { type: "unpaired" });
      }
    broadcast();
    permission();
    // Cleanup runs alongside the pairing write; its failure is reported only after that write.
    const cleanup = (async () => Promise.all([presets.forget(pairing), decks.forget(pairing), profiles.forget(pairing)]))();
    cleanup.catch(() => {});
    try { await durable; }
    catch (error) { broadcast(); throw error; }
    await cleanup;
  }
  const pairingsNotSaved = (e) => e?.code === "pairings_not_saved";
  async function assignController(p, choice, switched = false) {
    const ws = p.ws, pairing = p.pairingId, ownedTrackpad = trackpadOwner === p;
    release(p);
    const change = p.controllerChange = { trackpad: ownedTrackpad };
    p.switching = true;
    const isCurrent = () => p.controllerChange === change && !closing && !p.kicked
      && p.pairingId === pairing && p.ws === ws
      && (!switched || p.approved && ws?.secure && !ws.remote);
    try {
      if (pairing) await decks.assign(pairing, choice, isCurrent);
      if (!isCurrent()) return;
      release(p);
      p.controller = choice; delete p.deckPage; delete p.followReturn;
      p.systemRequested = false; p.systemAllowed = false; p.presetMouseAllowed = false;
      if (switched) p.surfaceFlash = { id: "switch-" + (p.surfaceSwitchSerial = (p.surfaceSwitchSerial || 0)+1), text: choice.kind === "keyboard" ? "Keyboard" : "Trackpad", tone: "normal" };
      else delete p.surfaceFlash;
      followApp(p); followGame(p); permission(true); refreshDeckState(p); broadcast();
    } finally {
      if (p.controllerChange === change) { delete p.controllerChange; p.switching = false; }
    }
  }
  // A studio edit retires its own output class. Other controls and queued typing
  // on the same phone keep their authority; lifecycle changes still use release().
  function releaseStudioOutput(p,mode){
    if(mode==='deck'){
      retireInputWork(p);p.deckKeys=new Set();p.deckMouse=new Set();reconcile();return;
    }
    if(mode==='gamepad'){
      // Everything this phone's table was holding lets go once: its keys and mouse buttons
      // (a key another phone also holds stays down) and its gamepad.
      p.profileKeys=new Set();p.profileMouse=new Set();p.pulseKeys=new Set();p.pulseMouse=new Set();p.padPulses=new Map();
      p.stickTaps=createStickTaps();p.doubleClickHeld=new Set();p.mouseRemainder=[0,0];p.scrollRemainder=[0,0];reconcile();
      stopRumble(p);native({type:'neutral',player:p.slot});
      p.neutral=true;p.input=NEUTRAL();delete p.inputSocket;
      p.monitor={axes:[0,0,0,0],buttons:Array(16).fill(0)};scheduleMonitor();
      if(p.handoff){p.handoff.pending=[];p.handoff.inputInvalidated=true;}
    }
  }
  async function adoptStudioProfile(p,mode,next,changed){
    if(studioMode(p)!==mode){if(mode==='gamepad')p.profile.presetId=next.id;else if(mode==='deck')p.deckProfileId=next.id;else p.studioProfiles[mode]=next.id;if(p.pairingId){if(mode==='gamepad')await presets.assign(p.pairingId,next.id);else if(mode==='deck')await profiles.reference(p.pairingId,mode,next.id);else await profiles.assign(p.pairingId,next.id);}return;}
    if(changed || studioProfile(p,mode)?.id!==next.id)releaseStudioOutput(p,mode);
    if(mode==='gamepad'){
      if(p.pairingId)await presets.assign(p.pairingId,next.id);
      p.profile.presetId=next.id;p.gameKeysAllowed=usesSystem(next);applyPhoneProfile(p);
    }else if(mode==='deck'){
      const choice={kind:'deck',deckId:next.id};if(p.pairingId){await decks.assign(p.pairingId,choice);await profiles.reference(p.pairingId,'deck',next.id);}
      p.controller=choice;p.deckProfileId=next.id;delete p.followDeckId;p.followSuppressed=frontApp.id;currentPage(p,next);
    }else {p.studioProfiles[mode]=next.id;if(p.pairingId)await profiles.assign(p.pairingId,next.id);applyPhoneProfile(p);}
  }
  async function rememberStudio(p, pairing) {
    for (const id of Object.values(p.studioProfiles || {})) await profiles.assign(pairing,id);
    // Only a profile somebody chose is saved: a phone nobody chose for keeps following the start.
    if (p.profile.presetId) await presets.assign(pairing,p.profile.presetId);
    if (controllerChoice(p).deckId) await profiles.reference(pairing,'deck',controllerChoice(p).deckId);
  }
  function applyPhoneProfile(p) {
    if (!p.ws || studioMode(p)!=='gamepad')return;
    // A controller built from parts shows on the phone at once: a phone whose own Layout is not
    // Follow the game is set back to it when the profile's parts change (or the profile is given).
    const parts=activePreset(p).parts, built=parts?JSON.stringify(parts):'', layout=p.settings?.find(s=>s.id==='layout');
    if(layout && built!==(p.partsApplied||'')){
      p.partsApplied=built;
      if(parts && layout.value!=='auto' && layout.options.some(([id])=>id==='auto'))send(p.ws,{type:'settings',set:{layout:'auto'}});
    }
    // A profile made from an old key layout names no shape: the phone keeps its own.
    const shape=activePreset(p).shape;
    if(shape && p.settings?.some(s=>s.id==='mode' && s.options.some(([id])=>id===shape)) && p.settings.find(s=>s.id==='mode').value!==shape)
      send(p.ws,{type:'settings',set:{mode:shape}});
  }
  async function selectStudio(p,mode,id,grant=false) {
    mode=modeId(mode);
    if(['trackpad','keyboard','deck'].includes(mode) && (!p.ws || p.kicked) && controllerChoice(p).kind!==mode)throw Error('Choose a phone that is here now to allow control of this computer.');
    const target=studioLibrary().find(p=>p.mode===mode && p.id===id);
    if(!target)throw Error('Choose a profile for this mode.');
    chosenByHand(p);
    if(mode==='gamepad') {
      if (controllerChoice(p).kind!=='gamepad') await assignController(p,{kind:'gamepad'});
      const preset=presets.get(id);
      if(p.pairingId)await presets.assign(p.pairingId,preset.id);
      choosePreset(p,preset);followGame(p);
      // The owner choosing keys or the mouse for this phone, at the computer, is the approval.
      if(grant && usesSystem(preset)){p.layoutApproved=true;if(p.pairingId)await presets.grantLayout(p.pairingId);}
    } else {
      await assignController(p,{kind:mode,...(mode==='deck'?{deckId:id}:{})});
      if(mode==='deck'){delete p.followDeckId;p.followSuppressed=frontApp.id;p.deckProfileId=id;if(p.pairingId)await profiles.reference(p.pairingId,mode,id);}
      else {p.studioProfiles[mode]=id;if(p.pairingId)await profiles.assign(p.pairingId,id);}
    }
    applyPhoneProfile(p);permission(true);
  }
  async function selectRemembered(pairing,mode,id) {
    mode=modeId(mode);
    if(!pairings?.key(pairing))throw Error('Choose a remembered phone.');
    if(['trackpad','keyboard','deck'].includes(mode) && decks.choiceFor(pairing).kind!==mode)throw Error('Choose a phone that is here now to allow control of this computer.');
    const retained=[...seats.values()].find(p=>p.pairingId===pairing);
    if(retained){await selectStudio(retained,mode,id,false);return;}
    if(mode==='gamepad'){
      await decks.assign(pairing,{kind:'gamepad'});await presets.assign(pairing,id);
    } else {
      await decks.assign(pairing,{kind:mode,...(mode==='deck'?{deckId:id}:{})});
      if(mode==='deck')await profiles.reference(pairing,mode,id);else await profiles.assign(pairing,id);
    }
  }
  // A game to link, picked the way the Deck's app chooser picks apps (never an identifier typed):
  // an app from this computer's list, a Steam game (its apps' names, read from its folder), or
  // the game in front now (the last app in front other than Controller+ itself).
  async function gameToLink(body) {
    if (body.source === "app") {
      if (!appsCache || clock() - appsCache.at > 60000) appsCache = { at: clock(), list: await readApps().catch(() => []) };
      const app = appsCache.list.find(a => a.value === body.app);
      if (!app) throw Error("Choose an app from the list.");
      return { name: app.name, apps: [app.value] };
    }
    if (body.source === "steam") {
      if (typeof body.steam !== "string" || !/^[1-9][0-9]{0,9}$/.test(body.steam)) throw Error("Choose a Steam game.");
      if (!steamCache?.some(g => g.appId === body.steam)) steamCache = await readSteamLibrary().catch(() => []);
      const game = steamCache.find(g => g.appId === body.steam);
      if (!game) throw Error("Choose a Steam game from the list.");
      const apps = await readGameApps(game.installDir).catch(() => []);
      if (!apps.length) throw Error("Start " + game.name + ", then use “Use for the game in front now”.");
      return { name: game.name, apps, steam: game.appId };
    }
    if (body.source === "front") {
      if (native({ type: "front-app" })) await new Promise(resolve => setTimeout(resolve, 300));
      if (!gameFront.id) throw Error(backend.frontAppSupported === false ? "This computer cannot tell which game is in front." : "Switch to the game, then try again.");
      return { name: gameFront.name || gameFront.id, apps: [gameFront.id] };
    }
    throw Error("Choose a game.");
  }
  function uniqueStudioName(name,mode){const max=mode==='deck'?24:40,names=new Set(studioLibrary().filter(p=>p.mode===mode).map(p=>p.name));let result=name.slice(0,max);for(let n=2;names.has(result);n++){const suffix=' '+n;result=name.slice(0,max-suffix.length)+suffix;}return result;}
  async function studioAction(body,p) {
    const mode=modeId(body.mode) || (p && studioMode(p)), id=body.id || (p && studioProfile(p,mode)?.id);
    // Only a controller's profile may be the start for phones that join later (the grant rule).
    const startWith=()=>{if(mode!=='gamepad')throw Error('Choose a phone that is here now to allow control of this computer.');return presets.setDefault(body.automatic===true?null:id);};
    if(body.name!==undefined&&(!validName(body.name)||mode==='deck'&&body.name.length>24))throw Error('Use 1 to '+(mode==='deck'?24:40)+' printable characters for the name.');
    let source=studioLibrary().find(q=>q.mode===mode && q.id===id);
    if(!source)throw Error('Choose a profile for this mode.');
    if(body.action==='studio-page'){
      if(!p || mode!=='deck' || controllerChoice(p).deckId!==id)throw Error('Choose the deck on this phone.');
      const page=decks.get(id).pages.find(page=>page.id===body.pageId);if(!page || !proAccess(p,page.proOwner))throw Error('Choose an available page.');
      turnDeckPage(p,page.id);
    } else if(body.action==='studio-follow'){
      if(mode!=='deck')throw Error('Choose a deck.');
      const next={...decks.get(id),autoFollow:body.enabled===true};await decks.save(next);
      for(const q of seats.values()){delete q.followSuppressed;followApp(q);}
    } else if(body.action==='studio-select') {
      if(p)await selectStudio(p,mode,id,true);else await selectRemembered(body.pairing,mode,id);
    } else if(body.action==='studio-give') {
      if(body.to==='later')await startWith();
      else {
        const targets=body.to==='all'?[...seats.values()].filter(q=>q.ws?.readyState===1 && q.approved && !q.kicked):[seats.get(body.to)];
        if(!targets.length || targets.some(q=>!q?.approved || q.kicked || q.ws?.readyState!==1))throw Error('Choose a connected phone.');
        for(const q of targets)await selectStudio(q,mode,id,false);
      }
    } else if(body.action==='studio-default')await startWith();
    else if(body.action==='studio-game-link') {
      // Pro on this phone: the profile switches on by itself while the game is in front.
      if(mode!=='gamepad')throw Error('Choose a controller profile.');
      if(p?.pro!==true)throw Object.assign(Error('Switching by game comes with Pro in the phone app.'),{status:403,error:'pro_required'});
      await gameLinks.link({mode,profile:id,...await gameToLink(body)},platform);
      followGames();
    } else if(body.action==='studio-game-unlink') {
      const link=gameLinks.get(body.link);
      if(mode!=='gamepad' || !link || link.profile!==id)throw Error('Choose a game this profile is for.');
      await gameLinks.unlink(link.id);
      followGames();
    }
    else if(body.action==='studio-delete') {
      if(source.builtin)throw Error('Built-in profiles stay in the library.');
      // Phones that used it go back to the starter it was made from; the games it was for go
      // with it, and phones that used it for a game go back to their own.
      if(mode==='gamepad'){await presets.action({action:'preset-delete',id});for(const q of seats.values())if(q.profile.presetId===id)choosePreset(q,presets.get(source.base));await gameLinks.removeProfile(id);followGames();}
      else if(mode==='deck'){for(const q of seats.values())if(controllerChoice(q).deckId===id)await selectStudio(q,'deck',starterList()[0].id,false);await decks.remove(id);}
      else {await profiles.remove(id);for(const q of seats.values())if(q.studioProfiles?.[mode]===id){release(q);delete q.studioProfiles[mode];}}
    }
    else if(['studio-copy','studio-rename','studio-reset','studio-edit','studio-import'].includes(body.action)) {
      const copy=body.action==='studio-copy' || body.action==='studio-import', reset=body.action==='studio-reset';
      let next;
      // A gamepad profile of 1.12.0 ({type, shape, buttons, sticks, ...}) written into the one table.
      const fromOld=config=>fromPadConfig(config,{id:source.id,name:body.name||source.name,base:source.base});
      if(mode==='gamepad' && body.action==='studio-import'){
        const imported=body.config!==undefined?fromOld(body.config):{...body.preset};delete imported.mode;delete imported.builtin;
        const data=Array.isArray(body.preset?.presets)?body.preset:{version:1,presets:[imported]};
        const result=await presets.action({action:'preset-import',data});
        next=presets.get(result.id);
      } else if(mode==='gamepad'){
        const saved=presets.get(id);
        // The whole table arrives; values left out are at their defaults (see validatePreset).
        const edited=reset?{...presets.get(source.base),id:source.id,name:body.name||source.name}:body.config!==undefined?fromOld(body.config):body.preset?{...body.preset,id:source.id,base:source.base,name:body.name||body.preset.name||source.name}:{...saved,name:body.name||source.name};
        // A profile's kind follows from its table. Older versions stored an empty table with kind "gamepad"
        // to mean the native gamepad; an edit that turns everything off must stay off.
        delete edited.mode;delete edited.builtin;if(!reset)delete edited.kind;
        const result=await presets.action({action:'preset-edit',id,copy,name:copy||source.builtin?uniqueStudioName(body.name||(source.builtin?'My '+source.name:source.name),mode):body.name||edited.name,preset:edited});
        next=presets.get(result.id);
        // Saving a profile that did not change releases nothing; a changed control lets go of what it held.
        const changed=JSON.stringify({...next,name:''})!==JSON.stringify({...saved,name:''});
        // Every phone using it now lets go: its own profile, or the one it uses for a game in front.
        if(result.id===id && changed)for(const q of seats.values())if(activePreset(q).id===id){releaseStudioOutput(q,'gamepad');q.gameKeysAllowed=usesSystem(next);applyPhoneProfile(q);}
      } else if(mode==='deck') {
        const author=p||{pairingId:body.pairing,pro:false};
        const imported=body.deck?.version===1&&body.deck.deck?body.deck.deck:body.deck;
        const d={...source,...(imported || {}),id:source.id,name:body.name || source.name};delete d.mode;delete d.builtin;
        // A deck without a style has Dark keys: the Glass one it replaces does not lend it its own.
        if(imported&&!imported.style)delete d.style;
        if(copy || source.builtin){delete d.id;d.name=uniqueStudioName(body.name||'My '+source.name,mode);const creator=p?.pairingId||p?.proIdentity||body.pairing;if(creator)d.creator=creator;}else if(source.creator)d.creator=source.creator;else delete d.creator;
        if(reset){const original=starterList().find(d=>d.id===source.base) || starterList()[0];d.pages=original.pages;d.columns=original.columns;d.rows=original.rows;}
        if(author.pro!==true){
          const original=decks.get(id),owned=decks.list().filter(d=>d.creator&&[author.pairingId,author.proIdentity].includes(d.creator));
          if(!d.id && owned.length)throw Error('Extra own decks come with Pro in the phone app.');
          if(d.pages.length>original.pages.length||d.pages.slice(1).some(page=>!original.pages.some(old=>old.id===page.id)))throw Error('Extra pages come with Pro in the phone app.');
          if(d.style==='glass'&&original.style!=='glass')throw Error('Glass keys come with Pro in the phone app.');
          for(const page of d.pages)for(const key of page.keys)for(const slot of ['action','hold','double']){
            const a=key[slot],old=original.pages.flatMap(p=>p.keys).find(k=>k.id===key.id)?.[slot];
            if(actionNeedsPro(a) && JSON.stringify(a)!==JSON.stringify(old))throw Error('This action comes with Pro in the phone app.');
          }
        }
        if(p){const previous=decks.get(id);for(const [index,page]of d.pages.entries()){const old=previous.pages.find(old=>old.id===page.id);if(index===0)delete page.proOwner;else if(old?.proOwner)page.proOwner=old.proOwner;else if(!old)page.proOwner=p.pairingId||p.proIdentity;else delete page.proOwner;}for(const page of d.pages)for(const key of page.keys){
          const before=previous.pages.flatMap(page=>page.keys).find(k=>k.id===key.id),owners={...(before?.proOwners||{})};
          for(const slot of ['action','hold','double']){const a=key[slot];if(!actionNeedsPro(a))delete owners[slot];else if(JSON.stringify(a)!==JSON.stringify(before?.[slot]))owners[slot]=p.pairingId||p.proIdentity;}
          if(Object.keys(owners).length)key.proOwners=owners;else delete key.proOwners;
        }}
        // Existing oversized pages remain readable; an edit cannot add invisible cells.
        const previous=decks.get(id);
        for(const page of d.pages){const old=previous.pages.find(p=>p.id===page.id);if(page.keys.length>d.columns*d.rows && (page.keys.length>(old?.keys.length||0)||d.columns!==previous.columns||d.rows!==previous.rows))throw Error('This page is full. Add a page or remove a button.');}
        next=await decks.save(d,{source:body.action==='studio-import'?'import':copy?'copy':'starter'});
        // Removing the selected page returns to its predecessor, including shared phones.
        for(const q of seats.values())if(controllerChoice(q).deckId===id && q.deckPage && !next.pages.some(page=>page.id===q.deckPage)){
          const index=previous.pages.findIndex(page=>page.id===q.deckPage);
          const previousId=previous.pages.slice(0,index).reverse().find(page=>next.pages.some(n=>n.id===page.id))?.id||next.pages[0].id;
          turnDeckPage(q,previousId);
        }
        if(next.id===id && !copy && body.action!=='studio-rename')for(const q of seats.values())if(controllerChoice(q).deckId===id)releaseStudioOutput(q,'deck');
      } else {
        next=await profiles.edit(id,{config:body.config,name:copy||source.builtin?uniqueStudioName(body.name||'My '+source.name,mode):body.name,copy,reset,source:body.action==='studio-import'?'import':null});
        if(next.id===id && body.action!=='studio-rename')for(const q of seats.values())if(studioMode(q)===mode && studioProfile(q,mode)?.id===id){releaseStudioOutput(q,mode);applyPhoneProfile(q);}
      }
      if(next.id!==id){
        // Changing the built-in profile a game brought, while that game is in front, changes the
        // game's profile: the game takes the new copy, and the phone's own profile stays.
        if(p&&mode==='gamepad'&&!copy&&p.game?.id===id&&activePreset(p).id===id){await gameLinks.retarget(id,next.id,platform,p.game.app);followGames();}
        else if(p){if(body.action==='studio-copy'&&studioMode(p)!==mode)await selectStudio(p,mode,next.id,false);else {chosenByHand(p);await adoptStudioProfile(p,mode,next,!copy&&body.action!=='studio-rename');followGame(p);}}
        else if(body.pairing)await selectRemembered(body.pairing,mode,next.id);
      }
      // The owner setting keys or the mouse for this phone, at the computer, approves them for it.
      if(mode==='gamepad'&&body.action==='studio-edit'&&(body.preset||body.config)&&p&&studioMode(p)==='gamepad'&&usesSystem(next)){p.layoutApproved=true;if(p.pairingId)await presets.grantLayout(p.pairingId);}
      source=next;
    } else throw Error('Unknown profile action.');
    broadcast();return {ok:true,id:source.id,room:state(true).room,studio:studioCatalog(),presets:presetCatalog(),decks:decks.list()};
  }
  function typingBudget(p, work = 1) {
    const now = clock(); p.typingTimes = (p.typingTimes || []).filter(t => now-t.at < 1000);
    if(p.typingTimes.length >= 240 || p.typingTimes.reduce((n,t)=>n+t.work,0)+work > 12288) return false;
    p.typingTimes.push({at:now,work}); return true;
  }
  function reconcileLayouts(previous) {
    for (const p of seats.values()) {
      if (previous.get(p.id) !== activePreset(p).id) release(p);
      p.gameKeysAllowed = usesSystem(activePreset(p));
    }
    permission();

  }
  function actionBudget(p) {
    const now = clock(); p.deckTimes = (p.deckTimes || []).filter(at => now - at < 1000);
    if (p.deckTimes.length >= 100) return false;
    p.deckTimes.push(now); return true;
  }
  const eventShape = (v, fields) => v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === fields.length && fields.every(k => Object.hasOwn(v, k));
  function monitorSurface(p,event,detail={}){
    firstPress(p);
    const at=clock();if(at-(p.lastSurfaceMonitor??-Infinity)<16 && ['pointer','scroll'].includes(event))return;p.lastSurfaceMonitor=at;
    for(const owner of clients)if(owner.role==='host')send(owner,{type:'surface-monitor',player:p.id,event,...detail});
  }
  function deckEvent(p, f, fail) {
    if (!deckGranted(p)) return;
    const d = f.payload, choice = controllerChoice(p);
    if(p.switching && f.event !== "surface-switch") return;
    if(f.event === "surface-switch") {
      if (!p.surfaceFeatures?.includes("surface-quick") || !["trackpad","keyboard"].includes(choice.kind)) return;
      if(!eventShape(d,["from","to"]) || !["trackpad","keyboard"].includes(d.from) || !["trackpad","keyboard"].includes(d.to) || d.from === d.to) return fail("invalid_action","Invalid controller switch.");
      if(choice.kind !== d.from || p.switching) return;
      if(clock() - (p.lastSurfaceSwitch ?? -Infinity) < 300) return fail("rate_limited","Too many controller switches.");
      p.lastSurfaceSwitch = clock();
      assignController(p,{kind:d.to},true).catch(() => fail("action_failed","The controller choice could not be saved."));
      return;
    }
    if (f.event === "deck-page" || f.event === "deck-key") {
      const deck = assignedDeck(p); if (!deck) return;
      const page = currentPage(p, deck);
      if (f.event === "deck-page") {
        let target;
        if (eventShape(d, ["delta"]) && [-1, 1].includes(d.delta)) target = deck.pages[(deck.pages.indexOf(page) + d.delta + deck.pages.length) % deck.pages.length];
        else if (eventShape(d, ["page"]) && validDeckId(d.page)) target = deck.pages.find(page => page.id === d.page);
        else return fail("invalid_action", "Invalid page.");
        if(target&&!proAccess(p,target.proOwner))return fail('pro_required','Get Pro in the phone app for this page.');
        if (target) { turnDeckPage(p, target.id); send(p.ws, { type: "view", view: view(p) }); }
        return;
      }
      if (!(eventShape(d, ["page", "key"]) || eventShape(d, ["page", "key", "gesture"]) && ["tap", "hold", "double"].includes(d.gesture)) || !validDeckId(d.page) || !validDeckId(d.key)) return fail("invalid_action", "Invalid deck key.");
      if (d.page !== page.id) return; // A key from the previous screen cannot act.
      const key = page.keys.find(key => key.id === d.key); if (!key) return;
      const gesture = !d.gesture || d.gesture === "tap" ? "action" : d.gesture, action = key[gesture];
      if (!action) return;
      const owner=key.proOwners?.[gesture];
      if(actionNeedsPro(action)&&!proAccess(p,owner))return fail('pro_required','Get Pro in the phone app to use this button.');
      if (!actionBudget(p)) return fail("rate_limited", "The computer is busy. Try this action again in a moment.");
      p.lastInput = clock(); p.neutral = false;monitorSurface(p,'deck-key',{key:key.id,page:page.id,label:key.label});
      if (action.type === 'page'&&!proAccess(p,deck.pages.find(page=>page.id===action.page)?.proOwner))return fail('pro_required','Get Pro in the phone app for this page.');
      if (action.type === "page") { usage.feature("deck", "press-page"); turnDeckPage(p, action.page); send(p.ws, { type: "view", view: view(p) }); return; }
      const canRun = a => (!["hotkey", "text", "media"].includes(a.type) || backend.systemEnabled)&&(a.type!=="page"||proAccess(p,deck.pages.find(page=>page.id===a.page)?.proOwner));
      if (!canRun(action)) return fail("system_not_authorized", "System controls are unavailable.");
      if (pendingActions >= 64 || (p.actionCount ?? 0) >= 32) return fail("rate_limited", "The computer is busy. Try this action again in a moment.");
      usage.feature("deck", "press-" + action.type);
      const ws = p.ws, generation = p.actionGeneration;
      const isCurrent = () => !closing && p.ws === ws && deckGranted(p) && p.actionGeneration === generation && controllerChoice(p).deckId === deck.id && currentPage(p)?.id === page.id && JSON.stringify(assignedDeck(p)?.pages.find(x => x.id === page.id)?.keys.find(x => x.id === key.id)) === JSON.stringify(key);
      // Each phone's actions run in order (one phone's long multi-action never holds up another
      // phone's deck); recheck the assignment at execution, including edits/revocation.
      pendingActions++; p.actionCount = (p.actionCount ?? 0) + 1;
      const run = (p.actionChain ?? Promise.resolve()).then(async () => {
        if (!isCurrent() || !canRun(action)) return;
        const result = await actionRunner(action, { native: frame => deckNative(p, frame, isCurrent), platform, execFile: actionExecFile, onState: processNative, ...deckServices, decks, deckId: deck.id, isCurrent, canRun, onChange: scheduleDeckViews, onPage: target => { if (isCurrent()) { turnDeckPage(p, target); send(p.ws, { type: "view", view: view(p) }); } } });
        if (!result.ok) fail(result.error || "action_failed", "The action could not run.");
      }).catch(() => fail("action_failed", "The action could not run.")).finally(() => { pendingActions--; p.actionCount--; });
      p.actionChain = run;
      // Shutdown waits for every phone's actions.
      actionPending = Promise.allSettled([actionPending, run]);
      return;
    }
    // The trackpad moves, clicks and scrolls; the keyboard types text; both press a few keys.
    const typing = choice.kind === "keyboard", keyEvents = ["trackpad-key", "type-text", "keyboard-input"];
    if (!(choice.kind === "trackpad" || (typing && keyEvents.includes(f.event))) || !backend.systemEnabled) return;
    const active = () => { p.lastInput = clock(); p.neutral = false;monitorSurface(p,f.event,{...(typeof d.key==='string'?{key:d.key}:{}),...(typeof d.text==='string'&&d.text.length===1?{key:d.text}:{}),label:typing?'Keyboard input':'Trackpad input'}); };
    if (f.event === "keyboard-input") {
      if(!typing || !p.surfaceFeatures?.includes("surface-keyboard-live")) return;
      const key = eventShape(d,["key"]) && ["Backspace","Enter","Tab","Escape","ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(d.key) && { Backspace:"Backspace", Enter:"Enter", Tab:"Tab", Escape:"Escape", ArrowLeft:"ArrowLeft", ArrowRight:"ArrowRight", ArrowUp:"ArrowUp", ArrowDown:"ArrowDown" }[d.key];
      const edit = eventShape(d,["deleteBefore","text"]) && Number.isInteger(d.deleteBefore) && d.deleteBefore >= 0 && d.deleteBefore <= 64 && typeof d.text === "string" && Array.from(d.text).length <= 256 && !/[\p{Cc}\p{Cs}]/u.test(d.text) && (d.deleteBefore || d.text.length);
      if(eventShape(d,["key"]) && typeof d.key === "string" && !key) return;
      if(!key && !edit) return fail("invalid_action","Invalid keyboard input.");
      if(edit && d.text && backend.textInput === false) return fail("text_unavailable","This computer cannot type text from the phone.");
      const work = key ? 1 : d.deleteBefore + Array.from(d.text).length;
      if(!typingBudget(p,work)) return fail("rate_limited","Typing stopped: too much text at once. Reconnect to continue.",true);
      if(typeCommand(p,key ? {action:"tap",key} : {action:"edit",delete:d.deleteBefore,text:d.text},work,fail)) active();
    } else if (f.event === "type-text") {
      if (!typing) return;
      if (!typing || !eventShape(d, ["text"]) || typeof d.text !== "string" || !d.text.length || Array.from(d.text).length > 256 || /[\p{Cc}\p{Cs}]/u.test(d.text)) return fail("invalid_action", "Invalid text.");
      if (backend.textInput === false) return fail("text_unavailable", "This computer cannot type text from the phone.");
      if (!typingBudget(p, Array.from(d.text).length)) return fail("rate_limited", "Typing stopped: too much text at once. Reconnect to continue.", true);
      if(typeCommand(p,{action:"edit",delete:0,text:d.text},Array.from(d.text).length,fail))active();
    } else if (f.event === "pointer" || f.event === "scroll") {
      const bound = f.event === "pointer" ? 200 : 50;
      if (!eventShape(d, ["dx", "dy"]) || ![d.dx, d.dy].every(n => Number.isFinite(n) && Math.abs(n) <= bound)) return fail("invalid_action", "Invalid pointer movement.");
      active();
      if (positionTrackpad()) {
        const feel = trackpad(p), now = clock();
        if (f.event === "pointer") {
          if (feel.fingers === 0 || feel.fingers >= 2) return;
          for (const frame of feel.scroll.cancel()) native(frame);
          const speed=studioProfile(p,'trackpad').config.speed;
          const delta = feel.pointer.move(d.dx*speed, d.dy*speed, now);
          if (delta.x || delta.y) native({ type: "system", action: "move", trackpad: true, ...delta });
        } else for (const frame of feel.scroll.move(d.dx, d.dy, now)) native(frame);
      } else {const speed=f.event==='pointer'?studioProfile(p,'trackpad').config.speed:1;relativeTrackpad(p, f.event === "pointer" ? "move" : "scroll", d.dx*speed, d.dy*speed);}
    } else if (f.event === "trackpad-touch") {
      const shape = eventShape(d, ["fingers"]) || eventShape(d, ["fingers", "cancelled"]) && d.cancelled === true && d.fingers === 0;
      if (!shape || !Number.isInteger(d.fingers) || d.fingers < 0 || d.fingers > 5) return fail("invalid_action", "Invalid pointer movement.");
      active();
      if (positionTrackpad()) {
        const feel = trackpad(p);
        if (feel.fingers !== d.fingers) feel.pointer.resetMotion();
        feel.fingers = d.fingers;
        for (const frame of feel.scroll.touch(d.fingers, clock(), d.cancelled)) native(frame);
        if (d.cancelled) { p.systemMouse?.clear(); reconcile(); }
      }
    } else if (f.event === "click") {
      if (!eventShape(d, ["button", "down"]) || ![0, 1, 2].includes(d.button) || typeof d.down !== "boolean") return fail("invalid_action", "Invalid click.");
      active();
      if (positionTrackpad()) for (const frame of trackpad(p).scroll.cancel()) native(frame);
      // Phones number buttons like the web (0 left, 1 middle, 2 right); the helpers use 0 left,
      // 1 right, 2 middle.
      const button = [0, 2, 1][d.button];
      p.systemMouse ||= new Set(); if (d.down) p.systemMouse.add(button); else p.systemMouse.delete(button); reconcile();
    } else if (f.event === "trackpad-key") {
      const KEYS = { escape: "Escape", enter: "Enter", backspace: "Backspace", tab: "Tab", ...(typing ? { "arrow-left":"ArrowLeft", "arrow-right":"ArrowRight", "arrow-up":"ArrowUp", "arrow-down":"ArrowDown" } : {}) };
      if (!eventShape(d, ["key"]) || typeof d.key !== "string") return fail("invalid_action", "Invalid trackpad key.");
      if (["left", "right"].includes(d.key) ? typing : !Object.hasOwn(KEYS, d.key)) return;
      if (!typingBudget(p)) return fail("rate_limited", "Typing stopped: too many keys. Reconnect to continue.", true);
      active();
      if (!typing && positionTrackpad()) for (const frame of trackpad(p).scroll.cancel()) native(frame);
      const mouse = ["left", "right"].includes(d.key), value = mouse ? (d.key === "left" ? 0 : 1) : KEYS[d.key];
      if (!mouse) typeCommand(p,{action:"tap",key:value},1,fail);
      else { const held = p.systemMouse ||= new Set();if (!held.has(value)) { held.add(value); reconcile(); held.delete(value); reconcile(); } }
    }
  }
  // A phone's event frame: unpair, feedback results, desktop mode and approved system controls.
  function playerEvent(p, f, fail, source) {
    // Only ordinary controller input is retained from the old relay. Its events must
    // never inherit the candidate socket’s local permissions.
    if (source !== p.ws) return;
    // A phone waiting for the owner can only leave.
    if (!p.approved && f.event !== "unpair") return;
    if (f.event === "unpair") {
      if (p.pairingId) forgetPairing(p.pairingId).catch((e) => {
        if (!pairingsNotSaved(e)) backend.presetError = "Phone forgotten, but its saved preset choice could not be removed.";
        broadcast();
      });
      else send(p.ws, { type: "unpaired" });
      return;
    }
    if (f.event === "feedback-result") {
      if (
        typeof f.payload?.id === "string" &&
        f.payload.id.length <= 64 &&
        ["played", "fallback", "unavailable", "rate_limited"].includes(
          f.payload.status,
        )
      )
        onEvent({ type: "feedback-result", player: p.id, ...f.payload });
      return;
    }
    if (playNow) return;
    if (["deck-key", "deck-page", "pointer", "click", "scroll", "trackpad-touch", "trackpad-key", "type-text", "keyboard-input", "surface-switch"].includes(f.event)) return deckEvent(p, f, fail);
    if (deckGranted(p)) return;
    if (f.event === "part-keys") {
      // The buttons of a built controller that have no gamepad button: the complete list held
      // now (qa/parts/CONTRACT.md). Ids the profile has no target table for are ignored.
      const held = f.payload?.held;
      if (!Array.isArray(held) || held.length > 18 || held.some(id => typeof id !== "string" || id.length > 32)) return;
      const known = new Set(extraIds(activePreset(p).parts)), next = new Set(held.filter(id => known.has(id)));
      if (next.size === (p.extras?.size || 0) && [...next].every(id => p.extras.has(id))) return;
      p.extras = next;
      if (!p.neutral || next.size) { p.neutral = false; deliver(p); }
      return;
    }
    if (f.event === "desktop-mode") {
      if (controllerChoice(p).kind !== "gamepad") return;
      // Mouse and keyboard stay with phones on this network (see allow-system).
      if (p.ws?.remote) return;
      if (p.presetMouseAllowed && !p.systemAllowed)
        return fail("system_not_authorized", "Approve Mouse & keys on your computer first.");
      p.systemRequested = f.payload?.enabled === true;
      release(p);
      broadcast();
      return;
    }
    if (
      f.event === "system" &&
      p.systemAllowed &&
      p.systemRequested &&
      backend.systemEnabled &&
      p.ws?.secure &&
      !p.ws?.remote
    ) {
      const d = f.payload || {},
        allowed = ["move", "scroll", "click", "key", "text", "release"];
      if (!allowed.includes(d.action)) return;
      const out = { type: "system", action: d.action };
      if (d.action === "move" || d.action === "scroll") {
        if (!Number.isFinite(d.x) || !Number.isFinite(d.y))
          return fail("invalid_action", "Invalid pointer movement.");
        out.x = Math.max(-200, Math.min(200, d.x));
        out.y = Math.max(-200, Math.min(200, d.y));
      }
      if (d.action === "click") {
        out.button = d.button === 1 ? 1 : 0;
        out.down = d.down === true;
      }
      if (d.action === "key") {
        if (typeof d.key !== "string") return fail("invalid_action", "Invalid key.");
        if (!SYSTEM_KEYS.has(d.key)) return;
        out.key = d.key;
        out.down = d.down === true;
      }
      if (d.action === "text") {
        if (typeof d.text !== "string" || d.text.length > 256)
          return fail("invalid_action", "Text is too long.");
        out.text = d.text;
      }
      p.neutral = false;
      p.lastInput = clock();
      if (out.action === "key" || out.action === "click") {
        const field = out.action === "key" ? "systemKeys" : "systemMouse";
        const value = out.action === "key" ? out.key : out.button;
        p[field] ||= new Set();
        if (out.down) p[field].add(value); else p[field].delete(value);
        reconcile();
      } else if (out.action === "release") release(p);
      else if (out.action === "move" || out.action === "scroll") relativeTrackpad(p, out.action, out.x, out.y);
      else native(out);
      return;
    }
    // Extension events and controls for another screen are intentionally ignored.
    return;
  }
  // Phones reaching this computer through its relay room. The SDK expires legacy
  // input; the watchdog below expires the separately negotiated button stream.
  const remoteSeat = (rid) => [...seats.values()].find((s) =>
    (s.remoteId === rid || s.handoff?.remoteId === rid) && !s.kicked);
  if (typeof remote === "function")
    remoteCtl = remote({
      pairingKey: (pairing) => pairings?.key(pairing) || null,
      keyPin,
      admitted: (pairing) => pairings?.touch(pairing),
      join(rid, name, info = {}) {
        if (info.pairing && !pairings?.key(info.pairing)) return void remoteCtl?.remove(rid);
        let p = remoteSeat(rid);
        // A remembered phone keeps its seat whichever way it arrives; the newest connection wins.
        if (!p && info?.pairing) {
          p = [...seats.values()].find((s) => s.pairingId === info.pairing && !s.kicked);
        }
        // Resolve the previous incarnation before installing its successor,
        // regardless of whether lookup used the remote id or the pairing.
        if (p?.handoff) abandonHandoff(p);
        if (p?.ws && !p.ws.remote) p.ws.close(4001, "Resumed");
        else if (p?.ws?.remote && p.ws.rid !== rid) p.ws.close();
        if (!p) {
          if (seats.size >= 8) return void remoteCtl?.remove(rid);
          p = newSeat(name, info?.pairing);
        }
        p.remoteId = rid;
        if (info?.pairing) approvePairing(p, info.pairing);
        else if (p.pairingId && !approvePairing(p, p.pairingId)) p.approved = false;
        // The relay passes on which app the phone is (the Controller+ app or a phone browser).
        p.app = info?.app && typeof info.app === "object" ? { platform: String(info.app.platform || "").slice(0, 16), version: String(info.app.version || "").slice(0, 16) } : null;
        release(p);
        p.systemAllowed = false;
        p.presetMouseAllowed = false;
        p.systemRequested = false;
        p.ws = remoteSocket(rid);
        p.route = "relay";
        p.pingMs = null;
        p.remoteConnection = info.connection ? { ...info.connection } : null;
        p.lastSeen = p.lastInput = clock();
        p.until = clock() + 300000;
        permission();
        broadcast();
      },
      input(rid, input) {
        const p = remoteSeat(rid);
        input = remoteInput(input);
        if (!p?.ws || !input) return;
        p.input = input;
        p.lastSeen = p.lastInput = clock();
        p.neutral = false;
        p.inputSocket = p.handoff?.remoteId === rid ? p.handoff.ws : p.ws;
        deliver(p);
      },
      reconnect(rid) {
        const p = remoteSeat(rid);
        if (!p) return;
        // A candidate belongs to the socket incarnation that received its hello.
        // Retain the seat and pairing, but retire its old input and boundary.
        if (p.handoff?.remoteId === rid) abandonHandoff(p);
        release(p);
      },
      contract(rid) {
        // An offer/answer boundary releases the old contract, but cannot bind
        // a pending candidate's fence to the replacement peer.
        const p = remoteSeat(rid);
        if (p) release(p);
      },
      activate(rid, peer) {
        const h = remoteSeat(rid)?.handoff;
        if (h?.remoteId === rid && h.peerCap) {
          // The first offer may follow the direct hello. Once bound, a later
          // replacement peer must still fail the captured boundary check.
          h.peer ||= peer;
          h.peerDrain = true;
        }
      },
      leave(rid, info = {}) {
        const p = remoteSeat(rid);
        if (!p?.ws) return;
        if (p.handoff?.remoteId === rid) {
          // Keep the candidate's bounded attempt, but a departed connection can
          // no longer own a hold. Only the candidate's own input may restore it.
          p.handoff.ws.readyState = 3;
          p.handoff.reservedUntil = info.reservedUntil;
          release(p);
          return;
        }
        release(p);
        p.ws.readyState = 3;
        p.ws = null;
        p.until = Number.isSafeInteger(info.reservedUntil) ? info.reservedUntil : clock() + 300000;
        p.systemAllowed = false;
        p.presetMouseAllowed = false;
        permission();
        broadcast();
      },
      route(rid, route, roundTripMs) {
        const p = remoteSeat(rid);
        if (!p) return;
        if (p.remoteId !== rid || !p.ws?.remote) return;
        // A ping from the previous path is never evidence for the new path.
        if (p.route !== route) p.pingMs = null;
        if (Number.isFinite(roundTripMs)) p.pingMs = roundTripMs;
        p.route = route;
        broadcast();
      },
      connection(rid, connection) {
        const p = remoteSeat(rid);
        if (!p) return;
        if (p.remoteId !== rid) return;
        // Retain the phone's own report, including seat reservation. Only put
        // a reading beside the active path when the transports match.
        p.remoteConnection = { ...connection };
        p.network = connection.network;
        const transport = ({ lan: "local", p2p: "peer" })[p.route] || p.route;
        if (connection.route === transport) p.pingMs = connection.pingMs;
        broadcast();
      },
      removed(rid) {
        const p = remoteSeat(rid);
        if (!p) return;
        if (p.handoff) { p.handoff.expired = true; return; }
        if (p.ws?.readyState === 1) return;
        release(p);
        native({ type: "remove", player: p.slot });
        seats.delete(p.id);
        broadcast();
      },
      event(rid, event, payload, source) {
        const p = remoteSeat(rid);
        if (!p?.ws) return;
        try {
          if (p.handoff?.remoteId === rid && event === "handoff-end") {
            const h = p.handoff;
            if (h.drain && payload?.token === h.drain && Number.isInteger(payload.seq) && payload.seq >= 0 && payload.seq <= 0xffffffff) {
              // A reset or owner edit may have retired the queued contract. Its fence is proven
              // exactly as any other (a replacement peer cannot stand in for the candidate's),
              // and then finishes the route without replaying the old peer edges.
              const retired = h.inputInvalidated === true;
              h.peerDrain ||= h.peerCap && remoteCtl?.peerDrain?.(rid)?.active;
              if (h.peerDrain) {
                if (payload.peer === true && !source?.peer) return;
                const transitions = remoteCtl?.drainPeer?.(rid, payload, source, h.peer);
                if (!transitions) return;
                if (!retired) for (const input of transitions) {
                  const checked = remoteInput(input);
                  if (!checked) return;
                  p.input = checked; p.lastInput = clock(); p.neutral = false;
                  p.inputSocket = h.ws;
                  deliver(p);
                }
              } else {
                if (source?.peer) return;
                // Round-2 phones report the socket sequence (often zero), even
                // when the final state used a peer. Preserve that marker contract.
                if (!h.peer) {
                  const activity = remoteCtl?.inputActivity?.(rid);
                  if (activity?.seq != null && activity.seq !== payload.seq) return;
                }
              }
              h.ended = true; if (!retired) h.lastSequence = payload.seq;
              commitDrained(p);
            }
            return;
          }
          playerEvent(p, { event, payload }, () => {}, p.handoff?.remoteId === rid ? p.handoff.ws : p.ws);
        } catch {}
      },
      change() {
        broadcast();
      },
    });
  if (typeof joinCode === "function")
    joinCodeCtl = joinCode({ link: () => qrLink(), onChange: () => { if (listening) broadcast(); } });
  function processNative(frame) {
    if (frame.type === "typing-ack") { typingQueue.acknowledge(frame.typingId); return; }
    const previousControllers = ["capabilities", "system-permission"].includes(frame.type)
      ? new Map([...seats.values()].map(p => [p, deckGranted(p)])) : null;
    if (frame.type === "sound-state") {
      if (typeof frame.id === "string" && validDeckId(frame.id)) { if (frame.playing === true) playingSounds.add(frame.id); else playingSounds.delete(frame.id); }
      return;
    }
    if (frame.type === "audio-state") {
      audio = { ...(Number.isFinite(frame.volume) && frame.volume >= 0 && frame.volume <= 1 ? { volume: frame.volume } : {}), ...(typeof frame.muted === "boolean" ? { muted: frame.muted } : {}), ...(typeof frame.micMuted === "boolean" ? { micMuted: frame.micMuted } : {}) };
      backend.audio = audio; audioChanged = true; scheduleDeckViews(); return;
    }
    if (frame.type === "front-app") {
      if (frame.supported === false) { frontApp = {}; backend.frontAppSupported = false; }
      else {
        if (typeof frame.id !== "string" || frame.id.length > 256 || typeof frame.name !== "string" || frame.name.length > 256) return;
        frontApp = { id: frame.id, name: frame.name }; backend.frontAppSupported = true;
      }
      backend.frontApp = frontApp;
      if (!ownApp(frontApp)) gameFront = frontApp;
      for (const p of seats.values()) followApp(p);
      followGames();
      broadcast(); return;
    }
    if (frame.type === "system-reset") {
      // The helper answers every "release" the bridge sends with a reset of its own. The bridge
      // sends a release only while nothing is held, and the helper handles requests in order, so
      // whatever was pressed while the answer was on its way was pressed after that reset and is
      // still down. The answer changes nothing: forgetting those holds left a key held down on
      // the computer, and it must not retire a controller change in progress either (an owner's
      // choice being saved, a phone's quick switch). Only whether input is allowed may change.
      if (frame.reason === "release") {
        if (typeof frame.enabled === "boolean" && frame.enabled !== backend.systemEnabled) { backend.systemEnabled = frame.enabled; restoreSystemInput(); }
        return;
      }
      // Any other reset (a helper starting or stopping, access taken away) let go of everything.
      forgetNativeHolds();
      if (typeof frame.enabled === "boolean") backend.systemEnabled = frame.enabled;
      if (frame.reason === "shutdown") backend.systemEnabled = false;
      restoreSystemInput();
      // A fresh helper starts disabled. Restore only the owner's existing grants.
      if (frame.reason === "startup") permission(true);
      return;
    }
    if (frame.type === "rumble") {
      if (!Number.isInteger(frame.player) || frame.player < 0 || frame.player > 7) return;
      let feedback;
      try {
        feedback = validateFeedback({ mode: "rumble", low: frame.low, high: frame.high, durationMs: 250 });
      } catch { return; }
      const p = [...seats.values()].find((p) => p.slot === frame.player);
      if (!p?.ws || p.neutral || !usesPad(outputPreset(p)) || p.systemRequested) return;
      if (!feedback.low && !feedback.high) stopRumble(p);
      else {
        p.rumble = { low: feedback.low, high: feedback.high, sentAt: p.rumble?.sentAt ?? -Infinity };
        if (clock() - p.rumble.sentAt >= 125) sendRumble(p);
      }
      return; // Motor changes do not need owner/state broadcasts.
    }
    if (frame.type === "capabilities") {
      permissionRequested = undefined;
      const oldFeel = JSON.stringify(backend.trackpadFeel), oldMode = backend.pointerMode;
      const previous = new Map([...seats.values()].map(p => [p.id, activePreset(p).id]));
      backend = { ...backend, error: undefined, errorCode: undefined, ...frame, phase: "ready" };
      if (frame.systemEnabled === false) for (const p of seats.values()) release(p);
      if (oldMode !== backend.pointerMode || oldFeel !== JSON.stringify(backend.trackpadFeel))
        for (const p of seats.values()) {
          if (oldMode !== backend.pointerMode) cancelTrackpad(p);
          else if (p.trackpadFeel) {
            p.trackpadFeel.pointer.configure(backend.trackpadFeel);
            for (const out of p.trackpadFeel.scroll.cancel()) native(out);
            p.trackpadFeel.scroll = new ScrollFeel(backend.trackpadFeel);
          }
        }
      if (frame.gamepadEntitled === false) useFallback();
      if (fallbackActive) backend = { ...backend, gamepadBackend: fallback.name, gamepadAvailable: true };
      if (frame.gamepadAvailable) failedPads.clear();
      reconcileLayouts(previous);
      reconcile();
    }
    if (frame.type === "system-permission") {
      backend.systemEnabled = frame.enabled;
      // What macOS allows, apart from what is in use: a phone that is a gamepad turns unused key
      // output off, which must not lock its other modes.
      backend.systemAvailable = frame.granted ?? frame.enabled;
      if (frame.enabled) accessWanted = false;
      if (frame.permissionRequired) backend.accessibilityAsked = true;
      if (!frame.enabled)
        for (const p of seats.values()) {
          release(p);
        }
      else restoreSystemInput();
      if (frame.enabled && backend.accessibilityFix?.state === "working") finishAccessibilityFix("done", "Access is allowed. This phone can control your Mac.");
    }
    if (frame.type === "accessibility-fix" && frame.state === "done" && backend.accessibilityFix?.state === "working")
      finishAccessibilityFix("done", frame.message || "Permission cleared. Switch Controller+ on in Accessibility.");
    if (frame.type === "device")
      for (const p of seats.values())
        if (p.slot === frame.player) {
          p.gamepadCreated = frame.created;
          if (!frame.created) stopRumble(p);
          else failedPads.delete(p.slot);
        }
    if (frame.type === "error" && frame.code === "hid_unavailable" && useFallback()) {
      backend = { ...backend, error: undefined, errorCode: undefined, gamepadBackend: fallback.name, gamepadAvailable: true };
      broadcast();
      return;
    }
    if (frame.type === "error") {
      backend.error = frame.message || frame.code;
      backend.errorCode = frame.code;
      if (["accessibility_reset_failed", "accessibility_reset_unavailable"].includes(frame.code))
        finishAccessibilityFix("failed", frame.message || "Permission could not be cleared. Follow the steps below.");
      if (frame.code === "gamepad_rumble_unavailable")
        for (const p of seats.values())
          if (p.slot === frame.player) stopRumble(p);
      if (
        [
          "hid_unavailable",
          "driver_required",
          "gamepad_create_failed",
          "gamepad_update_failed",
          "uinput_permission",
          "uinput_create_failed",
          "vjoy_busy",
          "vjoy_configuration_required",
        ].includes(frame.code)
      ) {
        if (!Number.isInteger(frame.player)) {
          const previous = new Map([...seats.values()].map(p => [p.id, activePreset(p).id]));
          backend.gamepadAvailable = false;
          reconcileLayouts(previous);
        }
        for (const p of seats.values())
          if (!Number.isInteger(frame.player) || frame.player === p.slot) {
            failedPads.set(p.slot, clock() + 5000);
            stopRumble(p);
          }
      }
    }
    if (previousControllers) for (const [p, granted] of previousControllers)
      if (granted !== deckGranted(p)) release(p);
    broadcast();
  }
  function finishAccessibilityFix(state, message) {
    backend.accessibilityFix = { state, message };
  }
  // A helper that stops by itself is started again, so phones keep playing without anyone going
  // to the computer. One that stops again after three restarts within a minute cannot run here,
  // and stays off.
  const HELPER_RESTARTS = 3, HELPER_WINDOW = 60000;
  let helperStops = [], helperRestartTimer;
  function restartStoppedHelper() {
    const now = clock();
    helperStops = helperStops.filter(at => now - at < HELPER_WINDOW);
    if (closing || helperStops.length >= HELPER_RESTARTS) return;
    helperStops.push(now);
    backend.phase = "starting";
    helperRestartTimer = setTimeout(() => { if (!closing && !child) startNativeHelper(); }, 250 * 2 ** helperStops.length);
    helperRestartTimer.unref?.();
  }
  let restartForPermission = false, permissionProbe = null, permissionProbeAt = clock(), permissionRestartTimer;
  function startNativeHelper() {
    child = spawnHelper(helper, helperArgs, {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    const helperProcess = child;
    helperBlocked = false; typingQueue.reset();
    child.stdin.on("error", () => {
      if (child !== helperProcess) return;
      helperBlocked = true; typingQueue.reset();
    });
    child.stdin.on("drain", () => {
      if (child !== helperProcess) return;
      helperBlocked = false; typingQueue.drain();
    });
    let buffer = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      if (child !== helperProcess) return;
      buffer += chunk;
      if (buffer.length > 65536) {
        buffer = "";
        return;
      }
      for (;;) {
        const end = buffer.indexOf("\n");
        if (end < 0) break;
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        try {
          processNative(JSON.parse(line));
        } catch {}
      }
    });
    child.stderr.on("data", () => {});
    child.on("error", () => {
      if (child !== helperProcess) return;
      for (const p of seats.values()) stopRumble(p);
      forgetNativeHolds();
      child = null;
      if (backend.accessibilityFix?.state === "working") finishAccessibilityFix("failed", "The input helper could not start. Follow the steps below to allow access.");
      backend = {
        os: { darwin: "macOS", win32: "Windows", linux: "Linux" }[platform],
        phase: "unavailable",
        systemEnabled: false,
        accessibilityAsked: backend.accessibilityAsked,
        accessibilityFix: backend.accessibilityFix,
        error: "The native input helper could not start.",
      };
      broadcast();
    });
    child.on("exit", () => {
      if (child !== helperProcess) return;
      clearTimeout(permissionRestartTimer);
      forgetNativeHolds();
      for (const p of seats.values()) {
        stopRumble(p);
        p.gamepadCreated = false;
      }
      child = null;
      backend.phase = "stopped";
      backend.gamepadAvailable = false;
      backend.systemEnabled = false;
      if (backend.accessibilityFix?.state === "working") finishAccessibilityFix("failed", "The input helper stopped before finishing. Follow the steps below to allow access.");
      if (restartForPermission && !closing) {
        restartForPermission = false;
        backend.phase = "starting";
        startNativeHelper();
        return;
      }
      restartStoppedHelper();
      broadcast();
    });
  }
  // The normal helper checks trust each second. A bounded, read-only fresh process
  // also checks every five seconds while denied, covering macOS's cached TCC state.
  function probeAccessibility() {
    if (!startHelper || !helper || !child || permissionProbe || clock() - permissionProbeAt < 5000) return;
    permissionProbeAt = clock();
    const probe = permissionProbe = spawnHelper(helper, [...helperArgs, "--accessibility-probe"], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    let output = "";
    const timeout = setTimeout(() => probe.kill(), 2000); timeout.unref?.();
    const finish = () => { clearTimeout(timeout); if (permissionProbe === probe) permissionProbe = null; };
    probe.stdout.setEncoding("utf8");
    probe.stdout.on("data", chunk => { if (output.length < 2048) output += chunk; });
    probe.on("error", finish);
    probe.on("close", () => {
      finish();
      if (closing || backend.systemEnabled || restartForPermission || !child) return;
      try {
        const result = JSON.parse(output.trim());
        if (result.type !== "accessibility-probe" || result.trusted !== true) return;
      } catch { return; }
      restartForPermission = true;
      // EOF shuts down the helper cleanly; the exit handler restores its existing grants.
      const previous = child;
      permissionRestartTimer = setTimeout(() => { if (restartForPermission && child === previous) previous.kill(); }, 1500);
      permissionRestartTimer.unref?.();
      child.stdin.end();
    });
  }
  if (startHelper && helper) startNativeHelper();
  else
    backend = { phase: "test", gamepadAvailable: false, systemEnabled: false };
  function json(res, status, data) {
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(data));
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    // controller.plus: the phone page's ENTER CODE looks a typed code up there.
    // wasm-unsafe-eval: the phone page's practice games are WebAssembly. It allows no JavaScript eval.
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self' https://controller.plus ws: wss:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    );
    try {
      const url = new URL(req.url, "http://localhost"),
        hostname = new URL("http://" + req.headers.host).hostname;
      if (!allowedHosts.has(hostname) || !allowedOrigin(req.headers.origin))
        return json(res, 403, { error: "origin_denied" });
      if (url.pathname === "/health")
        return json(res, 200, {
          ok: true,
          version: updates?.status().currentVersion || "development",
          platform: process.platform,
        });
      if (url.pathname.startsWith("/api/")) {
        if (
          !isLocal(req) ||
          !equal(req.headers.authorization, "Bearer " + ownerToken)
        )
          return json(res, 403, { error: "owner_required" });
        if (url.pathname === "/api/ui-language" && req.method === "GET")
          return json(res, 200, { language: languagePreference?.value ?? "auto", system: languagePreference?.system ?? null });
        if (url.pathname === "/api/updates" && req.method === "GET")
          return json(res, 200, updates?.status() || { enabled: false, channel: "development", currentVersion: null });
        if (url.pathname === "/api/updates/check" && req.method === "POST") {
          usage.feature("updates", "check");
          return json(res, 200, updates ? await updates.check(true) : { enabled: false });
        }
        if (url.pathname === "/api/updates/install" && req.method === "POST") {
          if (!(await updates?.install())) return json(res, 409, { error: "update_not_ready", message: "No update is ready to install." });
          usage.feature("updates", "install");
          return json(res, 202, updates.status());
        }
        if (await deckAPI(req, res, url)) return;
        if (url.pathname === "/api/qr" && req.method === "GET") {
          // ?away=1: the relay link alone, for a phone browser on another network.
          const away = url.searchParams.get("away") === "1";
          const original = away ? remoteCtl?.status().joinURL : qrLink();
          // Only the picture changes. Typed codes continue to resolve to the direct link.
          const link = cameraLink(original, joinCodeCtl?.status(), away);
          if (!link) return json(res, 404, { error: "not_available" });
          const svg = await QRCode.toString(link, {
            type: "svg",
            margin: 2,
            width: 300,
            // A code on a screen is never smudged: the lowest correction level keeps it less dense.
            errorCorrectionLevel: "L",
          });
          res.writeHead(200, {
            "Content-Type": "image/svg+xml",
            "Cache-Control": "no-store",
          });
          return res.end(svg);
        }
        if (url.pathname === "/api/status" && req.method === "GET")
          return json(res, 200, {
            ...state(true),
            backend,
            presets: presetCatalog(),
            studio: studioCatalog(),
            phones: rememberedPhones(),
            ...deckCatalog(),
            joinURL: qrLink(),
            joinCode: joinCodeCtl?.status() ?? null,
            askNewPhones: phoneSettings.askNewPhones,
            manifest: manifest(),
            usage: usage.status(),
          });
        if (url.pathname === "/api/diagnostics" && req.method === "GET") return json(res, 200, diagnostics());
        if (url.pathname === "/api/report" && req.method === "GET") return json(res, 200, problemReport(diagnostics()));
        if (url.pathname === "/api/decks" && req.method === "GET") return json(res, 200, deckCatalog());
        if (url.pathname === "/api/apps" && req.method === "GET") {
          // Installed apps for the picker, read again at most once a minute.
          if (!appsCache || clock() - appsCache.at > 60000 || url.searchParams.has("refresh")) appsCache = { at: clock(), list: await readApps().catch(() => []) };
          return json(res, 200, appsCache.list.map((a) => ({ id: a.id, name: a.name, value: a.value, icon: a.icon && appIconCache ? "/api/apps/icon/" + a.id : null })));
        }
        if (url.pathname.startsWith("/api/apps/icon/") && req.method === "GET") {
          const id = url.pathname.slice("/api/apps/icon/".length), app = appsCache?.list.find((a) => a.id === id);
          const png = app && /^[0-9a-f]{16}$/.test(id) ? await appIcon(app, { cache: appIconCache, platform }).catch(() => null) : null;
          if (!png) return json(res, 404, { error: "not_found" });
          res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "private, max-age=86400" });
          return res.end(png);
        }
        if (url.pathname === "/api/front-app" && req.method === "GET") {
          // "Pick the app" in the Deck editor: ask the helper for the app in front, briefly wait.
          const asked = native({ type: "front-app" });
          if (asked) await new Promise((resolve) => setTimeout(resolve, 400));
          const field = { darwin: "mac", win32: "windows", linux: "linux" }[platform];
          return json(res, 200, { supported: asked && backend.frontAppSupported !== false && !!frontApp.id, platform: field, id: frontApp.id || "", name: frontApp.name || "" });
        }
        if (url.pathname === "/api/steam/library" && req.method === "GET") {
          steamCache = await readSteamLibrary();
          return json(res, 200, steamCache.map(g => ({ appId: g.appId, name: g.name, ...(g.art ? { art: "/api/steam/art/" + g.appId } : {}) })));
        }
        if (url.pathname.startsWith("/api/steam/art/") && req.method === "GET") {
          const appId = url.pathname.slice("/api/steam/art/".length);
          if (!/^[1-9][0-9]{0,9}$/.test(appId)) return json(res, 404, { error: "not_found" });
          steamCache ??= await readSteamLibrary();
          const art = steamCache.find(g => g.appId === appId)?.art;
          if (!art || !path.isAbsolute(art) || !(await fs.stat(art)).isFile() || (await fs.stat(art)).size > 10 * 1024 * 1024) return json(res, 404, { error: "not_found" });
          const picture = await fs.readFile(art);
          res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "no-store" }); return res.end(picture);
        }
        if (url.pathname.startsWith("/api/decks/") && req.method === "DELETE") {
          const id = url.pathname.slice("/api/decks/".length);
          if (!validDeckId(id)) return json(res, 400, { error: "invalid_deck" });
          for (const seat of seats.values()) if (controllerChoice(seat).deckId === id) { release(seat); seat.controller = { kind: "gamepad" }; }
          const removed = await decks.remove(id); stopOrphanSounds(); permission(true); broadcast();
          if (removed) usage.feature("deck", "delete");
          return json(res, removed ? 200 : 404, { ok: removed });
        }
        if (["/api/action", "/api/decks", "/api/events", "/api/ui-language"].includes(url.pathname) && req.method === "POST") {
          if (
            !String(req.headers["content-type"]).startsWith("application/json")
          )
            return json(res, 415, { error: "json_required" });
          let raw = "";
          req.setEncoding("utf8"); // a character can be split between two chunks
          for await (const chunk of req) {
            raw += chunk;
            if (Buffer.byteLength(raw) > (url.pathname === "/api/ui-language" ? 256 : url.pathname === "/api/decks" ? 1048576 : url.pathname === "/api/events" ? 32768 : 131072))
              return json(res, 413, { error: "too_large" });
          }
          let body;
          try {
            body = JSON.parse(raw);
          } catch {
            return json(res, 400, { error: "invalid_json" });
          }
          if (!body || typeof body !== "object")
            return json(res, 400, { error: "invalid_action" });
          if (url.pathname === "/api/ui-language") {
            if (Array.isArray(body) || Object.keys(body).length !== 1 || !validChoice(body.language))
              return json(res, 400, { error: "invalid_language" });
            if (!languagePreference) return json(res, 503, { error: "preference_unavailable" });
            await languagePreference.set(body.language);
            return json(res, 200, { language: languagePreference.value });
          }
          if (url.pathname === "/api/events") {
            const accepted = studioEvents(body);
            if (accepted === null) return json(res, 400, { error: "invalid_events" });
            return json(res, 202, { accepted });
          }
          if (url.pathname === "/api/action") res.once("finish", () => { if (res.statusCode < 300) try { countAction(body); } catch {} });
          if (url.pathname === "/api/decks") {
            let saved;
            try { saved = await decks.save(body); }
            catch (error) { return json(res, error.code ? 500 : 400, { error: error.code ? "deck_save_failed" : "invalid_deck" }); }
            usage.feature("deck", "save");
            for (const seat of seats.values()) if (controllerChoice(seat).deckId === saved.id) { release(seat); currentPage(seat); followApp(seat); }
            stopOrphanSounds(); broadcast(); return json(res, 200, saved);
          }
          if (body.action === "usage-data") {
            if (typeof body.enabled !== "boolean") return json(res, 400, { error: "invalid_setting" });
            try { await usage.setEnabled(body.enabled); }
            catch (error) { broadcast(); return json(res, 500, { error: "setting_not_saved", message: error.message, usage: usage.status() }); }
            broadcast();
            return json(res, 200, { ok: true, usage: usage.status() });
          }
          // The studio has the Share usage data switch on screen.
          if (body.action === "usage-seen") { await usage.shown(); return json(res, 200, { ok: true, usage: usage.status() }); }
          const p = seats.get(body.playerId);
          if(Object.hasOwn(body,'playerId') && (!p || p.kicked))return json(res,400,{error:'unknown_phone',message:'Choose a phone that exists.'});
          const phoneAction=['retry-direct','controller','preset-edit-phone','mode','profile','allow-system','let-in','remove','phone-settings','open-pro','first-minute-dismiss','play-now-open','play-now-restart'].includes(body.action);
          if(phoneAction&&!p)return json(res,400,{error:'unknown_phone',message:'Choose a phone that exists.'});
          if(typeof body.action==='string'&&body.action.startsWith('studio-')&&!p&&body.action!=='studio-default'&&!pairings?.key(body.pairing))return json(res,400,{error:'unknown_phone',message:'Choose a phone that exists.'});
          if (body.action === "retry-direct") {
            if (!p?.approved || !p.ws?.remote || !p.remoteId || p.handoff || !["relay", "turn"].includes(p.route))
              return json(res, 409, { error: "route_changed", message: "Check the current phone connection." });
            const started = !!remoteCtl?.retryDirect?.(p.remoteId);
            if (started) connectionLog.add("", "Requested a direct connection for Player " + playerNumber(p) + ".", playerNumber(p));
            return json(res, 200, { started });
          }
          if (body.action === 'first-minute-dismiss' && p?.approved) {
            p.firstMinuteDismissed = true;
            for (const ws of clients) if (ws.role === 'host') send(ws, state(true));
            return json(res, 200, {ok: true});
          }
          if (body.action === 'play-now-open' || body.action === 'play-now-restart') {
            if (!p?.approved || p.ws?.readyState !== 1 || p.kicked) return json(res, 409, {error: 'phone_disconnected'});
            if (![...clients].some(ws => ws.role === 'host' && ws.readyState === 1))
              return json(res, 409, {error:'studio_disconnected',message:'Reconnect the studio to play.'});
            if (body.action === 'play-now-restart') stopPlayNow();
            p.firstMinuteDismissed = true;
            startPlayNow();
            return json(res, 200, {ok: true});
          }
          if (body.action === 'play-now-close') {
            stopPlayNow();
            return json(res, 200, {ok: true});
          }
          if(typeof body.action==='string' && body.action.startsWith('studio-')) {
            try{return json(res,200,await studioAction(body,p));}
            catch(error){if(error.status)return json(res,error.status,{error:error.error,message:error.message});return json(res,error.code?500:400,{error:'profile_save_failed',message:error.code?'The profile could not be saved. Try again.':error.message});}
          }
          if (body.action === "controller" && p) {
            let choice;
            try { choice = validateChoice({ kind: body.kind, ...(Object.hasOwn(body, "deckId") ? { deckId: body.deckId } : {}) }); }
            catch { return json(res, 400, { error: "invalid_controller" }); }
            if (choice.kind === "deck" && !decks.get(choice.deckId)) return json(res, 400, { error: "invalid_deck" });
            if (choice.kind !== "gamepad" && !p.ws) return json(res, 409, { error: "phone_disconnected" });
            if (choice.kind !== "gamepad" && (!p.ws.secure || p.ws.remote)) return json(res, 409, { error: "secure_phone_required" });
            await assignController(p,choice);
            return json(res, 200, { ok: true });
          }
          if (["accessibility-open", "accessibility-fix"].includes(body.action)) {
            if (backend.os !== "macOS") return json(res, 400, { error: "mac_only" });
            if (body.action === "accessibility-fix") {
              if (backend.accessibilityFix?.state === "working") return json(res, 409, { error: "fix_in_progress", message: "Fix it is already running." });
              backend.accessibilityFix = { state: "working", message: "Clearing this app's old permission…" };
            }
            accessWanted = !backend.systemEnabled;
            // macOS lists Controller+ only after it was asked once.
            if (body.action === "accessibility-open" && !backend.accessibilityAsked) permission(true);
            backend.accessibilityAsked = true;
            const accepted = native({ type: body.action });
            if (!accepted && body.action === "accessibility-fix") finishAccessibilityFix("failed", "The input helper is unavailable. Follow the steps below to allow access.");
            permission(true); broadcast(); return json(res, 200, { ok: true });
          }
          if (body.action === "preset-edit-phone" && p) {
            let result;
            try { result = await presets.action({ action: "preset-edit", id: body.preset?.id, preset: body.preset, copy: activePreset(p).id !== body.preset?.id, name: body.preset?.name !== presets.get(body.preset?.id)?.name ? body.preset?.name : ('My '+body.preset?.name).slice(0,40), pairing: p.pairingId }, { implicit: true }); }
            catch (error) { return json(res, 400, { error: "invalid_preset", message: error.message }); }
            p.ownedPresetId = result.id;
            chosenByHand(p);
            for(const q of seats.values())if(q===p || q.profile.presetId===result.id)choosePreset(q,presets.get(result.id));else if(q.game?.id===result.id)releaseStudioOutput(q,'gamepad');
            followGames();
            p.layoutApproved = true;
            if (p.pairingId) await presets.grantLayout(p.pairingId);
            permission(true); broadcast(); return json(res, 200, { ok: true, ...result, presets: presetCatalog() });
          }
          if (typeof body.action === "string" && body.action.startsWith("preset-")) {
            let result;
            const removed = body.action === "preset-delete" ? presets.get(body.id) : null;
            try { result = await presets.action(body); }
            catch (error) { return json(res, error.code ? 500 : 400, { error: "invalid_preset", message: error.code ? "Profiles could not be saved. Check the state folder and try again." : error.message }); }
            if (["preset-save", "preset-reset", "preset-delete"].includes(body.action)) {
              for (const seat of seats.values())
                if (seat.profile.presetId === body.id)
                  choosePreset(seat, presets.get(body.id) || presets.get(removed?.base) || startingPreset());
                // A phone using it for a game in front lets go of what the old version held.
                else if (seat.game?.id === body.id) releaseStudioOutput(seat, "gamepad");
              if (body.action === "preset-delete") await gameLinks.removeProfile(body.id).catch(() => {});
              followGames();
              permission(true);
            }
            broadcast();
            return json(res, 200, { ok: true, ...result, presets: presetCatalog() });
          } else if (body.action === "install-xbox-driver") {
            // This branch is behind the loopback + owner-token checks above.
            // No WebSocket/phone command can invoke it or choose an executable.
            if (platform !== "win32")
              return json(res, 400, { error: "windows_only" });
            if (installingDriver)
              return json(res, 409, { error: "driver_install_in_progress" });
            if (backend.os !== "Windows" || backend.vigemBus !== "missing")
              return json(res, 409, { error: "driver_install_not_needed" });
            installingDriver = true;
            backend.driverInstall = "installing";
            broadcast();
            try {
              const result = await installDriver();
              backend.driverInstall = result.restartRequired ? "restart-required" : "finished";
            } catch {
              backend.driverInstall = "failed";
              return json(res, 500, {
                error: "driver_install_failed",
                message: "Driver setup did not finish. Approve the Windows prompt and try again.",
              });
            } finally {
              installingDriver = false;
              native({ type: "probe" });
              broadcast();
            }
          } else if (body.action === "rotate") {
            newJoinCode();
            connectionLog.add("", "New join code. Older codes no longer let new phones in.");
          } else if (body.action === "let-in" && p) {
            // The owner lets a waiting phone in. Its input starts from rest; an app that asked to
            // be remembered receives its key on this live, pinned connection.
            if (!p.approved) {
              if (p.pendingRemember && pairings?.full && !pairings.has?.(p.pendingRemember.device)) delete p.pendingRemember;
              p.approved = true;
              p.layoutApproved = true;
              if (p.pairingId) await presets.grantLayout(p.pairingId);
              release(p);
              p.input = NEUTRAL();
              followGame(p);
              // The credential travels only over the encrypted direct connection.
              if (p.pendingRemember && p.ws?.secure && !p.ws.remote) {
                if (p.pairingUpdates) {
                  const issued = pairings.create(p.pendingRemember);
                  const choice = controllerChoice(p);
                  p.pairingId = issued.id;
                  delete p.pendingRemember;
                  // The phone gets its credential even if a saved choice could not be written.
                  await Promise.all([decks.assign(issued.id, choice), presets.grantLayout(issued.id), rememberStudio(p,issued.id)])
                    .catch(() => { backend.presetError = "This phone's choices could not be saved."; });
                  // The phone keeps its key only once it is on disk: a key the next start would
                  // refuse is never handed out. The phone stays in this session either way.
                  const remembered = await pairings.flush().then(() => true, () => false);
                  if (!remembered && pairings.key(issued.id)) {
                    pairings.remove(issued.id);
                    pairings.flush().catch(() => {});
                    if (p.pairingId === issued.id) p.pairingId = null;
                    await Promise.all([presets.forget(issued.id), decks.forget(issued.id), profiles.forget(issued.id)]).catch(() => {});
                  } else if (p.approved && p.pairingId === issued.id && pairings.key(issued.id))
                    send(p.ws, { type: "paired", pairing: issued, computer: computerInfo(), keyPin: keyPin() });
                } else p.ws.close(1012, "Let in");
              }
              permission(true);
            }
          } else if (body.action === "ask-new-phones") {
            if (typeof body.enabled !== "boolean") return json(res, 400, { error: "invalid_setting" });
            try { await phoneSettings.set({ askNewPhones: body.enabled }); }
            catch { return json(res, 500, { error: "setting_not_saved", message: "The setting could not be saved." }); }
          } else if (body.action === "allow-system" && p) {
            if (!p.ws) return json(res, 409, { error: "phone_disconnected" });
            // Mouse, keyboard and typing travel as events through the relay for a phone on
            // another network, so they stay limited to phones on this computer's network.
            if (body.enabled === true && p.ws.remote)
              return json(res, 409, {
                error: "local_network_required",
                message: "Mouse and keyboard control works for phones on the same network as this computer.",
              });
            if (body.enabled === true && !p.ws.secure)
              return json(res, 409, {
                error: "secure_phone_required",
                message:
                  "Use the native phone app for encrypted mouse and keyboard control.",
              });
            for (const other of seats.values())
              if (body.enabled === true && other !== p && (other.systemAllowed || other.presetMouseAllowed)) {
                other.neutral = false;
                release(other);
                other.systemAllowed = false;
                other.presetMouseAllowed = false;
                other.systemRequested = false;
              }
            release(p);
            if (body.preset === true) {
              p.presetMouseAllowed = body.enabled === true;
              p.layoutApproved = body.enabled === true;
              if (p.pairingId) await presets.grantLayout(p.pairingId, p.layoutApproved);
              if (p.presetMouseAllowed) p.systemRequested = false;
            } else {
              p.systemAllowed = body.enabled === true;
              p.systemRequested = p.systemAllowed;
            }
            permission(true);
          } else if (body.action === "mode" && p) {
            const id = body.presetId ?? body.mode;
            const preset = validId(id) && presets.get(id);
            if (!preset) return json(res, 400, { error: "invalid_mode", message: "Choose an existing preset." });
            // Only the local owner can choose a preset. A phone supplies control positions,
            // never key names, mappings or preset IDs. This owner choice approves the layout.
            if (p.pairingId) await presets.assign(p.pairingId, preset.id);
            chosenByHand(p);
            choosePreset(p, preset);
            followGame(p);
            p.layoutApproved = true;
            if (p.pairingId) await presets.grantLayout(p.pairingId);
            permission(true);
          } else if (body.action === "profile" && p) {
            const d = body.profile;
            if (
              !d ||
              !Number.isFinite(d.deadzone) ||
              d.deadzone < 0 ||
              d.deadzone > 0.4 ||
              !Array.isArray(d.buttons) ||
              d.buttons.length !== 16 ||
              d.buttons.some((n) => !Number.isInteger(n) || n < 0 || n > 15)
            )
              return json(res, 400, { error: "invalid_profile" });
            release(p);
            p.profile = {
              ...(p.profile.presetId ? { presetId: p.profile.presetId } : {}),
              deadzone: d.deadzone,
              invertY: d.invertY === true,
              buttons: [...d.buttons],
            };
          } else if(body.action==='open-pro' && p){
            if(!p.approved || !p.ws?.secure || p.ws.remote || !['ios','android'].includes(p.app?.platform) || typeof p.pro!=='boolean')return json(res,409,{error:'phone_cannot_open_pro',message:'Open Get Pro in the phone app.'});
            send(p.ws,{type:'open-pro',...(body.source==='mix'?{source:'mix'}:{})});
          } else if (body.action === "phone-settings" && p) {
            // The owner sets the phone's own settings: only rows and choices the phone offered.
            if(!p.ws)return json(res,409,{error:'phone_disconnected',message:'Reconnect this phone to change its look.'});
            const set = body.set, entries = set && typeof set === "object" && !Array.isArray(set) ? Object.entries(set) : [];
            if (!p.settings || !entries.length || entries.length > 32 || entries.some(([id, value]) => !p.settings.some((r) => r.id === id && settingAllows(r,value))))
              return json(res, 400, { error: "invalid_settings", message: "That setting is not available on this phone." });
            if (!p.ws) return json(res, 409, { error: "phone_disconnected", message: "The phone is not connected." });
            if(entries.some(([id,value])=>proSetting(id,value,p.settings,set) && p.pro!==true && !legacySettingAllowed(p,id,value)))return json(res,403,{error:'pro_required',message:'Get Pro in the phone app to use this look.'});
            if(entries.some(([id])=>p.settingsKeys && !p.settingsKeys.includes(id)))return json(res,400,{error:'unsupported_setting',message:'Update the phone app to use this setting.'});
            send(p.ws, { type: "settings", set: Object.fromEntries(entries) });
          } else if (body.action === "forget" && typeof body.pairing === "string") {
            if (pairings?.key(body.pairing)) connectionLog.add("J3", "You forgot a remembered phone. It needs to scan this computer's code to pair again.");
            try { await forgetPairing(body.pairing); }
            catch (e) {
              if (pairingsNotSaved(e))
                return json(res, 500, { error: "pairings_not_saved", short: "Not forgotten for good: this phone could connect again after Controller+ restarts.", message: "This phone is blocked until Controller+ quits, but it is still saved and would connect again after a restart. " + e.message });
              return json(res, 500, { error: "preset_cleanup_failed", message: "Phone forgotten, but its saved preset choice could not be removed." });
            }
          } else if (body.action === "save-pairings") {
            // Try again: write the remembered phones as they are now.
            try { await pairings?.flush?.(); }
            catch (e) { broadcast(); return json(res, 500, { error: "pairings_not_saved", short: "Still not saved.", message: e.message }); }
          } else if (body.action === "remove" && p) {
            // Revoke admission before closing the seat, even if preset cleanup fails.
            if (p.pairingId) {
              try { await forgetPairing(p.pairingId, "removed"); }
              catch (e) { if (!pairingsNotSaved(e)) backend.presetError = "Phone removed, but its saved preset choice could not be removed."; }
            }
            connectionLog.add("J2", playerNumber(p) ? `You removed Player ${playerNumber(p)}.` : "You removed a phone.", playerNumber(p));
            watchState.forget(p.id);
            endRemote(p, "removed");
            discardHandoff(p);
            release(p);
            p.kicked = true;
            p.resume = null;
            const away = !p.ws && p.remoteId;
            p.ws?.close(4003, "Removed");
            // A phone that is away has no connection to close. Its seat in the relay room goes too, or it would resume into it.
            if (away) remoteCtl?.remove(away);
            native({ type: "remove", player: p.slot });
            seats.delete(p.id);
            joinToken = token();
            // The QR code carries the relay link too: renew it so a removed phone cannot return.
            remoteCtl?.rotate();
            // Nor by typing the code it saw: a new code names the new link.
            joinCodeCtl?.rotate();
            permission(true);
          } else return json(res, 400, { error: "invalid_action" });
          broadcast();
          return json(res, 200, { ok: true });
        }
        return json(res, 404, { error: "not_found" });
      }
      if (req.method !== "GET" && req.method !== "HEAD")
        return json(res, 405, { error: "method_not_allowed" });
      const pathname = decodeURIComponent(url.pathname);
      if (
        pathname.includes("..") ||
        pathname.includes("\\") ||
        pathname.split("/").some((p) => p.startsWith("."))
      )
        return json(res, 404, { error: "not_found" });
      const key =
        pathname === "/join"
          ? "sdk/web/controller.html"
          : pathname === "/" || pathname === "/desktop"
            ? "web/desktop.html"
            : pathname.replace(/^\//, "");
      if (!/^(sdk\/(web|src|assets|vendor|examples\/games)\/|web\/)/.test(key))
        return json(res, 404, { error: "not_found" });
      const data = await asset(key);
      res.writeHead(200, {
        "Content-Type": mime[path.extname(key)] || "application/octet-stream",
        "Cache-Control": "no-cache",
      });
      res.end(req.method === "HEAD" ? undefined : data);
    } catch (error) {
      // An answer that has started cannot start again: that error would have no handler.
      if (res.headersSent) return res.destroy();
      json(res, error.code === "ENOENT" ? 404 : 500, {
        error: "request_failed",
      });
    }
  });
  const deckAPI = createDeckAPI({ services: deckServices, decks, platform, json, changed() { stopOrphanSounds(); broadcast(); } });
  // A looping sound plays until its key is pressed again. When no saved key plays it any more
  // (its key or deck was deleted, or the action changed), stop it.
  function stopOrphanSounds() {
    if (!playingSounds.size) return;
    const used = new Set();
    for (const d of decks.list()) for (const page of d.pages) for (const key of page.keys) for (const a of [key.action, key.hold, key.double]) {
      for (const x of a?.type === "multi" ? a.steps.map((s) => s.action) : [a]) if (x?.type === "sound") used.add(x.file);
    }
    for (const id of [...playingSounds]) if (!used.has(id)) { playingSounds.delete(id); native({ type: "sound-stop", id }); }
  }
  const secureServer = tls
    ? https.createServer(
        { key: tls.key, cert: tls.cert, minVersion: "TLSv1.2" },
        server.listeners("request")[0],
      )
    : null;
  const wss = new WebSocketServerImpl({
    noServer: true,
    maxPayload: MAX_FRAME_BYTES,
    perMessageDeflate: false,
  });
  let attempts = new Map();
  const upgrade = (req, socket, head) => {
    // Node leaves an upgrade's errors to this listener, and one that nobody handles ends the app.
    // An address or a host no URL parser accepts is an ordinary thing to receive on a network.
    socket.on("error", () => {});
    const key = req.socket.remoteAddress,
      now = clock();
    let a = attempts.get(key);
    if (!a || now - a.time > 60000) {
      a = { time: now, n: 0 };
      attempts.set(key, a);
    }
    let ours = false;
    try {
      ours = allowedHosts.has(new URL("http://" + req.headers.host).hostname) &&
        allowedOrigin(req.headers.origin) &&
        new URL(req.url, "http://local").pathname === "/ws";
    } catch {}
    if (++a.n > 60 || clients.size >= 32 || !ours) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.local = isLocal(req);
      ws.secure = !!req.socket.encrypted;
      wss.emit("connection", ws);
    });
  };
  server.on("upgrade", upgrade);
  secureServer?.on("upgrade", upgrade);
  wss.on("connection", (ws) => {
    clients.add(ws);
    let n = 0,
      window = clock();
    const timer = setTimeout(() => {
      if (!ws.role) ws.close(4000, "Pair first");
    }, 5000);
    ws.on("error", () => {});
    // The same refusal is not sent on every touch, and not swallowed for good either: a player
    // who tries again a few seconds later is told again.
    const refusals = new Map();
    const fail = (code, message, close = false) => {
      const key = code + "\n" + message, now = clock();
      if (!close && now - (refusals.get(key) ?? -Infinity) < 3000) return;
      refusals.set(key, now);
      send(ws, { type: "error", code, message });
      if (close) ws.close(4003, code);
    };
    ws.on("message", (raw, isBinary) => {
      if (ws.readyState !== 1) return;
      try {
        if (clock() - window > 1000) {
          n = 0;
          window = clock();
        }
        const frameSeat = ws.seat && seats.get(ws.seat);
        const frameLimit = ws.secure && !ws.remote && frameSeat?.ws === ws && frameSeat.approved && !frameSeat.kicked ? 1024 : 150;
        if (++n > frameLimit) return fail("rate_limited", "Too many messages.", true);

        if (isBinary) {
          // Compact input and pings (wire format 1) from a phone that negotiated them.
          const p = ws.seat && seats.get(ws.seat);
          if (!p || p.ws !== ws || !p.wire) return fail("invalid_binary", "Invalid controller message.", true);
          p.lastSeen = clock();
          const kind = frameKind(raw);
          if (kind === KIND.PING) return void ws.send(encodePong(decodePing(raw).id));
          if (kind !== KIND.INPUT) return fail("invalid_binary", "Invalid controller message.", true);
          const { seq, input } = decodeInput(raw);
          if (p.wseq !== undefined && seq !== p.wseq && !seqNewer(seq, p.wseq)) return;
          // A duplicate from the live direct connection is a checked refresh.
          // A candidate's packet only becomes activity when directInput commits.
          if (seq === p.wseq) {
            if (!sameInput(input, p.wpacket)) return;
            if (p.neutral && !p.handoff) { directInput(p, p.wpacket); return; }
            if (!p.handoff) p.lastInput = clock();
            return;
          }
          p.wseq = seq;
          p.wpacket = input;
          directInput(p, input);
          return;
        }
        const f = parseFrame(raw);
        if (ws.seat) {
          const live = seats.get(ws.seat);
          if (live) live.lastSeen = clock();
        }
        if (!ws.role) {
          validateHello(f);
          if (f.features !== undefined && (!Array.isArray(f.features) || f.features.length > 24
              || f.features.some(name => typeof name !== "string" || name.length > 48)))
            return fail("invalid_hello", "Invalid controller features.", true);
          // A remembered phone has no current room code; its pairing key admits it instead.
          if (f.room !== room && !(f.role === "player" && f.pairing)) {
            if (f.role === "player") noteRefusal("unauthorized");
            return fail("room_expired", "This pairing code has expired.", true);
          }
          if (f.role === "host") {
            if (!ws.local || !equal(f.token, ownerToken))
              return fail(
                "unauthorized",
                "Desktop owner access required.",
                true,
              );
            ws.role = "host";
          } else if (f.role === "player") {
            let p,
              remembered = null,
              handoff = null;
            if (f.pairing) {
              if (!ws.secure)
                return fail("secure_phone_required", "Reconnect from the Controller+ app.", true);
              remembered = pairings?.verify(f.pairing.id, f.pairing.secret) || null;
              if (!remembered) {
                noteRefusal("pairing_revoked");
                return fail("pairing_revoked", "This computer no longer remembers this phone. Scan its code again.", true);
              }
              p = [...seats.values()].find((s) => s.pairingId === remembered.id && !s.kicked);
              // A second hello cannot resolve another candidate's boundary.
              // Keep that candidate and its retained connection as one owner.
              if (desktopConnectionState(p) === "candidate")
                return fail("invalid_resume", "This seat moved to another connection.", true);
              if (p?.approved && p.ws?.remote && p.ws.readyState === 1) {
                const activity = remoteCtl?.inputActivity?.(p.remoteId);
                if (activity) p.lastInput = Math.max(p.lastInput, clock() - activity.age);
                handoff = { ws: p.ws, candidate: ws, remoteId: p.remoteId, route: p.route, deadline: clock() + 4000,
                  peer: remoteCtl?.peerRoute?.(p.remoteId),
                  peerCap: f.features?.includes("peer-drain"),
                  peerDrain: f.features?.includes("peer-drain") && remoteCtl?.peerDrain?.(p.remoteId)?.active,
                  relayStamp: activity?.stamp, drain: f.features?.includes("relay-drain") ? token() : null, pending: [] };
              } else {
                p?.ws?.close(4001, "Resumed");
              }
            }
            if (!p && f.resume) {
              p = [...seats.values()].find(
                (p) =>
                  equal(p.resume, f.resume) &&
                  !p.kicked &&
                  (p.ws || p.until > clock()),
              );
              if (!p && !remembered)
                return fail(
                  "invalid_resume",
                  "Reconnect ticket expired.",
                  true,
                );
              if (desktopConnectionState(p) === "candidate")
                return fail("invalid_resume", "This seat moved to another connection.", true);
              p?.ws?.close(4001, "Resumed");
            }
            // At the remembered-phones bound a phone still joins; it is simply not remembered.
            const canRemember = !!f.remember && ws.secure && pairings && (!pairings.full || pairings.has?.(f.remember.device));
            if (!p) {
              if (!remembered && (clock() > expiry || !equal(f.token, joinToken))) {
                noteRefusal("unauthorized");
                return fail("unauthorized", "Scan the current QR code.", true);
              }
              if (seats.size >= 8) {
                noteRefusal("room_full");
                return fail("room_full", "All controller slots are in use.", true);
              }
              p = newSeat(f.name, remembered?.id);
            }
            if (!handoff) release(p);
            else p.handoff = handoff;
            p.systemAllowed = false;
            p.presetMouseAllowed = false;
            p.systemRequested = false;
            p.ws = ws;
            p.surfaceFeatures = ["surface-quick","surface-keyboard-live","surface-icons-2"].filter(name => f.features?.includes(name));
            // Returning local controls replace the temporary remote gamepad.
            if (handoff && deckGranted(p)) release(p);
            p.pro=null;p.settingsKeys=null;
            p.app = f.app && typeof f.app === "object" ? { platform: String(f.app.platform || "").slice(0, 16), version: String(f.app.version || "").slice(0, 16) } : null;
            followApp(p);
            // A connection proves Pro again (its status frame) before a game's profile returns.
            delete p.namedByGame; followGame(p);
            permission();
            // Back on this network: the seat is a local one again.
            delete p.remoteId;
            if (!handoff) delete p.remoteConnection;
            delete p.route;
            p.lastSeen = clock();
            p.resume = token();
            p.until = clock() + 300000;
            if (!handoff) p.lastInput = clock();
            p.seq = -1;
            ws.role = "player";
            ws.seat = p.id;
            if (remembered && !approvePairing(p, remembered.id))
              return fail("pairing_revoked", "This computer no longer remembers this phone. Scan its code again.", true);
            if (!remembered && p.pairingId && !approvePairing(p, p.pairingId)) p.approved = false;
            // A phone that joined by QR over the encrypted connection and asked to be
            // remembered gets a pairing key, shown to it once.
            let issued = null;
            // A phone the owner has not let in yet is remembered only once it is let in.
            p.pairingUpdates = f.pairingUpdates === 1;
            if (!remembered && canRemember && !p.approved) p.pendingRemember = { device: f.remember.device, name: f.remember.name || p.name, platform: f.remember.platform };
            // A seat resumed over a plain connection is never handed a credential later (Let in).
            if (!ws.secure) delete p.pendingRemember;
            if (!remembered && canRemember && p.approved) {
              delete p.pendingRemember;
              // A phone remembered again on its own seat replaces its credential: Remove must
              // not leave an earlier one of this same seat valid.
              if (p.pairingId) pairings.remove?.(p.pairingId);
              issued = pairings.create({
                device: f.remember.device,
                name: f.remember.name || p.name,
                platform: f.remember.platform,
              });
              // This welcome carries the key at once (older phones expect it here). If the
              // file cannot be written, the owner sees why and the store keeps retrying.
              pairings.flush?.().catch(() => broadcast());
              const previousChoice = controllerChoice(p);
              p.pairingId = issued.id;
              decks.assign(issued.id, previousChoice).catch(() => { backend.deckError = "This phone's controller choice could not be saved."; broadcast(); });
              Promise.all([rememberStudio(p,issued.id), ...(p.layoutApproved ? [presets.grantLayout(issued.id)] : [])]).catch(() => {
                backend.presetError = "This phone's preset could not be saved.";
                broadcast();
              });
            }
            refreshDeckState(p);
            p.wire = f.wire === 1;
            p.wseq = undefined;
            p.wpacket = p.jpacket = undefined;
            send(ws, {
              type: "welcome",
              role: "player",
              room,
              playerId: p.id,
              // Understands "status" frames (the phone's network) and "settings" frames (the
              // controller's own settings, which the owner can see and set from this computer).
              features: p.surfaceFeatures,
              status: 1,
              settings: 1,
              pro:1,
              eventRate: 100,
              ...(p.wire ? { wire: 1 } : {}),
              resume: p.resume,
              pending: !p.approved,
              ...(!p.approved ? { pairingCode: p.pairingCode } : {}),
              computer: computerInfo(),
              ...(ws.secure ? { keyPin: keyPin() } : {}),
              ...(issued ? { pairing: issued } : {}),
              manifest: manifest(),
              tier: "local",
              connection: { route: "local" },
              ...(handoff ? { handoff: true, ...(handoff.drain ? { handoffDrain: handoff.drain, ...(f.features?.includes("peer-drain") ? { peerDrain: true } : {}) } : {}) } : {}),
            });
            if (handoff) sendRumble(p);
          } else
            return fail(
              "forbidden",
              "This companion accepts controller connections.",
              true,
            );
          clearTimeout(timer);
          if (ws.role === "host")
            send(ws, {
              type: "welcome",
              room,
              role: "host",
              manifest: manifest(),
              tier: "local",
              connection: { route: "local" },
            });
          broadcast();
          return;
        }
        const p = seats.get(ws.seat);
        if (p && p.ws !== ws)
          return fail(
            "invalid_resume",
            "This seat moved to another connection.",
            true,
          );
        if (f.type === "input" && p) {
          if (!Number.isInteger(f.seq) || f.seq < p.seq) return;
          const input = applyInput(f.seq === p.seq ? p.jpacket : p.handoff?.pending.at(-1) || p.input, f);
          if (f.seq === p.seq) {
            if (!sameInput(input, p.jpacket)) return;
            if (p.neutral && !p.handoff) { directInput(p, p.jpacket); return; }
            if (!p.handoff) p.lastInput = clock();
            return;
          }
          p.seq = f.seq;
          p.jpacket = input;
          directInput(p, input);
          return;
        }
        if (f.type === "event" && p) return playerEvent(p, f, fail, ws);
        // The phone's network (Wi-Fi, mobile data). Phones on this computer's network are local;
        // a phone that reports mobile data joined from elsewhere.
        if (f.type === "status" && p) {
          if(p.approved && p.ws===ws && ws.secure && !ws.remote && ['ios','android'].includes(p.app?.platform)){
            // Pro on this phone turns its game profiles on (and off): ask which app is in front.
            if(typeof f.pro==='boolean' && f.pro!==p.pro){p.pro=f.pro;if(p.pro)native({type:'front-app'});followGame(p);permission();}
            if(f.settingsKeys!==undefined)try{p.settingsKeys=settingsKeys(f.settingsKeys);}catch{}
            broadcast();
          }
          if (["wifi", "cellular", "ethernet", "other", "unknown"].includes(f.network)) p.network = f.network;
          return;
        }
        if (f.type === "settings" && p) {
          const rows = validSettings(f.settings);
          if (!rows) return; // A newer settings schema is not a player error.
          p.settings = rows;
          if(!p.settingsReceived){p.settingsReceived=true;applyPhoneProfile(p);}
          // What the phone draws decides whether its keys need Accessibility (outputPreset); the
          // broadcast's pad check removes a gamepad no drawn control sends to.
          permission();
          broadcast();
          return;
        }
        if (f.type === "pong") {
          if (p && f.at === p.pingAt) {
            p.pingMs = Math.max(0, clock() - p.pingAt);
            p.pingAt = null;
            broadcast();
          }
          return;
        }
        if (f.type === "ping") return send(ws, { type: "pong", at: f.at });
        // Unknown extension frames do not break older/newer controller combinations.
      } catch (error) {
        fail(
          error.code || "invalid_frame",
          error.message || "Invalid message.",
          true,
        );
      }
    });
    ws.on("close", () => {
      clearTimeout(timer);
      clients.delete(ws);
      if (ws.role === 'host' && ![...clients].some(c => c.role === 'host')) stopPlayNow();
      const p = seats.get(ws.seat);
      if (p?.ws === ws) {
        if (p.handoff) { abandonHandoff(p); return; }
        release(p);
        p.ws = null;
        p.until = clock() + 300000;
        p.systemAllowed = false;
        p.presetMouseAllowed = false;
        permission();
      }
      broadcast();
    });
  });
  // A phone is dropped after five seconds of silence while this computer runs. A tick that comes
  // late means this process was held up (asleep, suspended or starved of CPU): the phones' replies
  // from that time are still waiting to be read, so every phone gets a fresh five seconds.
  let watchdogTick = performance.now(), heardSince = -Infinity;
  const watchdog = setInterval(() => {
    const tick = performance.now();
    if (tick - watchdogTick > 1000) heardSince = clock();
    watchdogTick = tick;
    // The code people type comes back right after this computer wakes.
    joinCodeCtl?.sync();
    // An expired code is replaced at once, so the code on screen (small or large) always lets a
    // phone in. Before, it stayed on screen and refused every phone that scanned it.
    if (clock() > expiry) {
      newJoinCode();
      connectionLog.add("", "The join code was twelve hours old. A new one replaced it.");
      broadcast();
    }
    if (
      [...seats.values()].some(
        (p) => ((p.systemAllowed || p.presetMouseAllowed || p.gameKeysAllowed) && liveInput(p)) || (deckGranted(p) && clock() - p.lastSeen < 5000),
      )
    )
      native({ type: "system-heartbeat" });
    if (tls && clock() - identityCheckedAt > 1000 && !identityRefresh) {
      identityCheckedAt = clock();
      void refreshIdentity().catch(() => {}); // An uncovered address is never advertised on failure.
    }
    for (const p of seats.values()) {
      if (p.handoff && clock() >= p.handoff.deadline) abandonHandoff(p);
      if (p.handoff?.drainDeadline && clock() >= p.handoff.drainDeadline) {
        p.handoff.peerDrain ||= p.handoff.peerCap && remoteCtl?.peerDrain?.(p.handoff.remoteId)?.active;
        // A negotiated button stream cannot be replaced by an unproved snapshot.
        // Keep the bounded deadline, but restore its working route on drain failure.
        if (p.handoff.peerDrain && !p.handoff.ended) abandonHandoff(p);
        else commitDrained(p, true);
      }
      if (p.ws && !p.ws.remote) {
        if (clock() - (p.lastPing || 0) > 2000) {
          p.lastPing = clock();
          p.pingAt = clock();
          send(p.ws, { type: "ping", at: p.pingAt });
        }
        if (clock() - Math.max(p.lastSeen, heardSince) > 5000) {
          p.ws.terminate();
          continue;
        }
      }
      const activity = inputActivity(p);
      if (activity.age > activity.window || activity.owner?.readyState !== 1) {
        if (activity.owner?.remote) remoteCtl?.expireInput?.(activity.owner.rid);
        // An already neutral retained snapshot needs no synthetic release
        // while its boundary is pending. A held snapshot still expires.
        const held = p.input.axes.some(v => v !== 0) || p.input.buttons.some(v => v !== 0);
        if (!p.handoff || held || activity.owner?.readyState !== 1) release(p, false);
      } else if (!p.neutral && clock() - (p.deliveredAt ?? -Infinity) >= 250) {
        // The native helper has its own watchdog. Refresh its checked current
        // snapshot while the authoritative connection is fresh. Reconciliation
        // keeps key/button effects deduplicated; ordered history is untouched.
        deliver(p);
      }
      if (!p.ws && p.until < clock()) {
        native({ type: "remove", player: p.slot });
        seats.delete(p.id);
      }
    }
    if (attempts.size > 256)
      attempts = new Map(
        [...attempts].filter(([, v]) => clock() - v.time < 60000),
      );
  }, 250);
  watchdog.unref();
  let lastTimerView = "";
  const deckTicker = setInterval(() => {
    const shown = [...seats.values()].filter(p => deckGranted(p) && assignedDeck(p));
    deckServices.obs.setVisible(shown.length > 0);
    const timers = JSON.stringify(shown.map(p => decks.values(controllerChoice(p).deckId).timers));
    if (timers !== lastTimerView) { lastTimerView = timers; scheduleDeckViews(); }
  }, 250);
  deckTicker.unref();
  const rumbleTimer = setInterval(() => {
    retryRumbleStops();
    for (const p of seats.values())
      // Refresh each tick. A barely early tick must not skip a whole interval and
      // let the phone's 250 ms effect expire, especially while changing routes.
      if (p.rumble) sendRumble(p);
  }, 125);
  rumbleTimer.unref();
  const permissionTimer = setInterval(() => {
    if (backend.os === "macOS" && !backend.systemEnabled && (wantsAccess() || [...seats.values()].some(p => p.approved && p.ws && (usesSystem(outputPreset(p)) || localController(p))))) {
      native({ type: "system-permission", enabled: true, prompt: false });
      probeAccessibility();
    }
  }, 1000);
  permissionTimer.unref();
  let mouseAt = clock();
  const mouseTimer = setInterval(() => {
    const now = clock(), elapsed = now - mouseAt;
    mouseAt = now;
    if (playNow) return;
    for (const p of seats.values()) {
      if (!p.approved || deckGranted(p) || p.neutral || p.systemRequested || !liveInput(p)) continue;
      const preset = outputPreset(p), system = usesSystem(preset) && backend.systemEnabled;
      // Keys follow the phone between its messages; a stick tap that waited for a second tap
      // is sent when the wait ends, to the keyboard or to the gamepad.
      if (!system && !(hasDoubleTap(preset) && usesPad(preset) && padReady(backend))) continue;
      const { axes, buttons } = shapedInput(p);
      const { pulses, pad } = mappedOutput(p, preset, axes, buttons, system);
      if (system) reconcile();
      for (const target of pulses) pulseTarget(p, target);
      if (pulses.some(target => target.type === "pad")) sendPad(p, pad);
      if (!system || !mouseAllowed(p)) continue;
      const output = presetOutput(preset, axes, buttons, true, elapsed);
      for (const [field, action] of [["movement", "move"], ["scroll", "scroll"]]) {
        const remainder = field === "movement" ? (p.mouseRemainder ||= [0, 0]) : (p.scrollRemainder ||= [0, 0]);
        // macOS scrolls in pixels, and to the left for positive numbers; the Windows/Linux helpers
        // use wheel notches, to the right.
        const units = i => field !== "scroll" ? 1 : backend.os !== "macOS" ? 1 / 40 : i ? 1 : -1;
        const delta = output[field].map((value, i) => { remainder[i] += value * units(i); const whole = Math.trunc(remainder[i]); remainder[i] -= whole; return whole; });
        if (delta[0] || delta[1]) native({ type: "system", action, x: delta[0], y: delta[1] });
      }
    }
  }, 16);
  mouseTimer.unref();
  const trackpadTimer = setInterval(() => {
    const p = trackpadOwner;
    if (!p) return;
    if (!positionTrackpad() || !backend.systemEnabled || !p.approved || !deckGranted(p)
        || controllerChoice(p).kind !== "trackpad" || p.ws?.readyState !== 1) { cancelTrackpad(p); return; }
    for (const frame of p.trackpadFeel.scroll.tick(clock())) native(frame);
  }, 16);
  trackpadTimer.unref();
  return {
    server,
    seats,
    getBackend: () => backend,
    getPlayNow: () => playNow?.game.public || null,
    ownerToken,
    room,
    qrLink,
    refreshIdentity,
    native,
    view,
    // Feeds one message as if the native helper sent it (tests and diagnostics).
    helperMessage: (frame) => processNative(frame),
    async listen() {
      await deckServices.initialize();
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, resolve);
      });
      port = server.address().port;
      if (secureServer) {
        await new Promise((resolve, reject) => {
          secureServer.once("error", reject);
          secureServer.listen(securePort, host, resolve);
        });
        securePort = secureServer.address().port;
      }
      connectionLog.add("", `Phones on this Wi-Fi connect on port ${port}` + (secureServer ? `; the phone app's encrypted port is ${securePort}.` : "."));
      listening = true;
      remoteCtl?.start();
      joinCodeCtl?.start();
      try { watchState({ players: diagnosticRows(), backend, remote: watchedRemote() }); } catch {}
      return {
        port,
        tlsPort: securePort,
        ownerURL: `http://localhost:${port}/desktop#${new URLSearchParams({ room, token: ownerToken })}`,
        joinURL: qrLink(),
      };
    },
    async close() {
      closing = true;
      for (const stop of unwatchCreated) stop?.();
      // The typed code is deleted on quit (its request runs while the rest closes).
      const codeDeleted = joinCodeCtl?.close();
      stopPlayNow();
      if (monitorTimer) clearTimeout(monitorTimer);
      if (repeatTimer) clearTimeout(repeatTimer);
      clearInterval(watchdog);
      clearInterval(rumbleTimer);
      clearInterval(mouseTimer);
      clearInterval(trackpadTimer);
      clearInterval(permissionTimer);
      permissionProbe?.kill();
      clearTimeout(permissionRestartTimer);
      clearTimeout(helperRestartTimer);
      clearInterval(deckTicker);
      clearTimeout(liveTimer);
      await deckServices.close();
      remoteCtl?.close();
      for (const p of seats.values()) { discardHandoff(p); release(p); p.ws = null; }
      native({ type: "system-permission", enabled: false });
      fallback?.close();
      const helperChild = child;
      const helperExit = helperChild && helperChild.exitCode === null ? new Promise(resolve => {
        const timer = setTimeout(() => helperChild.kill("SIGKILL"), 1500);
        helperChild.once("exit", () => { clearTimeout(timer); resolve(); });
        helperChild.stdin.end();
      }) : Promise.resolve();
      for (const ws of clients) ws.terminate();
      await new Promise((r) => wss.close(r));
      await new Promise((r) => server.close(r));
      if (secureServer) await new Promise((r) => secureServer.close(r));
      await Promise.all([presets.flush(), profiles.flush(), decks.flush(), gameLinks.flush(), pairings?.flush?.(), actionPending, helperExit, codeDeleted]);
      if (monitorTimer) clearTimeout(monitorTimer);
    },
  };
}
