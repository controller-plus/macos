import { spanish, pairingText, pairingLabel, attemptText, noCodeText } from "./pairing-language.mjs";
import { createLookStore, mixTheme, mixRows, finishOf, settingAllows, LOOK_HELP, PARTS, SWATCHES } from "./look-mix.mjs";
import {FINISH_SHELVES,FINISHES,finishName} from "./finish-catalogue.mjs";
import { surfaceSteps } from "./surface-transition.mjs";
import { DesktopEventQueue } from "./desktop-events.mjs";
import { FeedbackPlayer } from "./feedback.mjs";
import { Session } from "../src/client.mjs";
import {
  BUTTONS,
  NEUTRAL,
  CLASSIC_LABELS,
  STANDARD_LABELS,
  fromGamepad,
  clamp,
} from "../src/controls.mjs";
import { browserGamepads } from "../src/browser-gamepads.mjs";
import { parseJoinURL, SDK_VERSION } from "../src/protocol.mjs";
import { RELAY_SOCKET_PATH, sharedRelayDirectory } from "../src/relays.mjs";
import { SHAPE_LABELS, shapeLabels, labelSet, spokenLabel, leaveMarkSVG } from "./face-shapes.mjs";
import { privateSurface, PRIVATE_VIEW_KINDS } from "./private-views.mjs";
import { dashTargets, endTargets } from "./surface-layout.mjs";
import { dpadTargets, FACE_IDS } from "./gamepad-layout.mjs";
import { createSurface, padTilt, usableGravity, gravityFromOrientation } from "./surfaces.mjs";
import { gamepadInstruments } from "./surface-layout.mjs";
import { createSurfaceView, testViewportPoint, testViewportRect } from "./surface.mjs";
import { isSurfaceRelease } from "./trackpad-gesture.mjs";
import { createGamepad, pressKind } from "./gamepad.mjs";
import { setPlayerGlow } from "./body-glow.mjs";
import { createLookTilt } from "./look-tilt.mjs";
import { normalizeParts, partsOfLayout, namedLayout, nearestLayout, partRows, sideChoice, withSide, under, FIRST_IDS, PART_HELP, PART_SHORT, SHOULDER_SHORT } from "./gamepad-parts.mjs";
import { createPressFeedback } from "./press-feedback.mjs";
import { safeAreaReader } from "./safe-area.mjs";
import { createConsoleMenu, createGameMenu } from "./console-menu.mjs";
import { usableMenu } from "../src/cockpit.mjs";
import { flush, track } from "./telemetry.mjs";
import { typedCode, lookupJoinCode, pageJoinLink, localLink, JOIN_CODE_TEXT, CODE_LENGTH } from "./join-code.mjs";
import { inputTime } from "./input-time.mjs";
import { applySurfacePatch } from "./surface-patch.mjs";
import { normalizeSurface } from "../src/surface.mjs";
import { createRemote, requestMotionPermission, REMOTE_CAPS } from "./remote.mjs";
import { createPractice, supportsPractice } from "./practice.mjs";
import { createPracticeDisplay } from "./practice-display.mjs";
import { fitPracticeLabel, practiceButton, practiceReminder } from "./practice-key.mjs";
import { controllerPicture } from "./controller-picture.mjs";
import { createStatusUI, dropLateClicks, statusForError, statusForClose, STATUS_CODES } from "./status.mjs";
import { bindLCDScroll } from "./lcd-scroll.mjs";
import { validateRemoteView } from "../src/protocol.mjs";
import { desktopSurface, desktopEvent } from "./desktop.mjs";
import { createSettingsConsent, settingsPeer, originLine, connectionHost } from "./settings-consent.mjs";

// Self-hosted pages check the relay list only when a link or move names an unknown relay.
if (/(^|\.)controller\.plus$/.test(location.hostname)) {
  if (location.protocol === "https:") sharedRelayDirectory().refresh();
  const about = document.createElement("a");
  about.className = "entry-about";
  about.href = "/?site";
  about.textContent = "What is Controller+?";
  document.querySelector(".entry-shell")?.append(about);
}
// Behave like a controller: block selection, long-press menus, drags, pinch and double-tap
// zoom everywhere except text fields.
const editable = (target) => target instanceof Element && !!target.closest("input, textarea, [contenteditable='true']");
for (const type of ["contextmenu", "selectstart", "dragstart"])
  document.addEventListener(type, (event) => {
    if (!editable(event.target)) event.preventDefault();
  });
for (const type of ["gesturestart", "gesturechange", "dblclick"])
  document.addEventListener(type, (event) => event.preventDefault(), { passive: false });
// CSS touch-action prevents double-tap zoom without cancelling a button's synthetic click.
const volatileStorage=new Map();
function storeRead(kind,key){const id=kind+":"+key;if(volatileStorage.has(id))return volatileStorage.get(id);try{return globalThis[kind].getItem(key)}catch{return null}}
function storeWrite(kind,key,value){volatileStorage.set(kind+":"+key,value);try{globalThis[kind].setItem(key,value)}catch{}}
function storeRemove(kind,key){volatileStorage.set(kind+":"+key,null);try{globalThis[kind].removeItem(key)}catch{}}
const $ = (id) => document.getElementById(id);
if (spanish) {
  $("name-prompt").lang = "es";
  $("name-form").querySelector("label").textContent = "Tu nombre";
  $("join-name").placeholder = "Jugador";
  $("enter-code-key").textContent = "INGRESAR CÓDIGO";
  $("leave-room").textContent = "Desconectar";
  $("change-name").textContent = "Cambiar nombre";
  scanKey("SCAN QR", "Scan QR code");
}
let gamepad = null, remote = null, drawn = null, activeStatus = null, surfaceNeedsView = true;
const padStatus = { name: "PLAYER", route: "CONNECTING", hint: "", cellular: false, connected: false, link: "off", quality: 0 };
// The status light and signal dots: how the link is, and how good (by round trip).
function linkStatus(info) {
  const link = info.state === "connected" ? (info.roundTripMs >= 120 ? "slow" : "ok") : info.state === "degraded" ? "slow" : info.state === "moved" ? "lost" : "connecting";
  const ms = info.roundTripMs, quality = info.state === "degraded" ? 1 : info.state !== "connected" ? 0 : ms == null ? 2 : ms <= 40 ? 3 : ms <= 100 ? 2 : 1;
  return { link, quality };
}
const input = NEUTRAL();
let feedbackPlayer = null;
const warnedFeedback = new Set();
let feedbackWarningText = "";
function warnGameFeedback(channels, view = latestView) {
  if (!view || !Array.isArray(channels)) return;
  const game = view.title || view.legacy?.title || view.surface?.id?.split("/")[0] || gameName;
  const missing = [...new Set(channels)].filter(channel => ["rumble","sound"].includes(channel)
    && feedbackPlayer?.preferences[channel === "rumble" ? "vibration" : "sound"] === false
    && !warnedFeedback.has(`${session?.room}/${game}/${channel}`));
  if (!missing.length) return;
  for (const channel of missing) warnedFeedback.add(`${session?.room}/${game}/${channel}`);
  // The way to both switches, by the name of the list they stand in.
  const way = "MENU > " + pairingLabel(MENU_LISTS.find(list => list.sections.includes("FEEL")).title).toUpperCase();
  feedbackWarningText = [...missing.map(channel => channel === "rumble" ? "RUMBLE IS OFF" : "SOUND IS OFF"), way].join("\n");
  statusUI.setMessage(feedbackWarningText, 3500);
}
// The player's button sound and haptics, on every press, anywhere on the page.
const pressFeedback = createPressFeedback({
  vibrate: navigator.vibrate ? ms => {
    if (!(performance.now() < feedbackPlayer?.vibratingUntil)) navigator.vibrate(ms);
  } : null,
  read: (k) => storeRead("localStorage", k), write: (k, v) => storeWrite("localStorage", k, v) });
// How the gamepad looks: Auto follows the game; any other choice is the player's and wins.
// "parts" is the player's own combination of parts (gamepad-parts.mjs). Computers that do not
// know parts are told the nearest built-in layout instead (settingRows).
const LAYOUT_STYLES = ["auto", "full", "classic", "stick", "two", "parts"];
let computerPeer = false;
// Saved settings change only here or from a computer the player allowed on this phone.
const settingsConsent = createSettingsConsent();
let joinOrigin = { endpoint: "", relay: false };
let session = null,
  skin = "classic",
  layoutStyle = LAYOUT_STYLES.includes(storeRead("localStorage", "controller-layout")) ? storeRead("localStorage", "controller-layout") : "auto",
  // Pro finishes animate unless the phone asks for reduced motion or the player turned it off.
  animation = (storeRead("localStorage", "controller-animation") ?? String(!matchMedia("(prefers-reduced-motion: reduce)").matches)) === "true",
  latestView = null,
  latestState = null,
  waitingForController = false,
  waitingStatus = { code: "G1", extra: "" },
  resendAfterView = false,
  hostPresent = null,
  viewKey = "",
  cameraStream = null,
  cameraRequest = 0,
  cameraPending = false,
  scanFrame = null,
  tilt = false,
  tiltValue = 0,
  motionWanted = null,
  selectedDial = 0;
const capabilities = [
  "input.touch",
  "view.private",
  "input.drawing",
  "input.text",
  "input.gamepad",
  "input.remote",
  "output.feedback.v1",
  "output.audio",
  ...(navigator.vibrate ? ["output.haptics"] : []),
];
const node = (tag, className, text) => {
  const x = document.createElement(tag);
  if (className) x.className = className;
  if (text !== undefined) x.textContent = text;
  return x;
};
// Status messages go to the screen-reader line and, briefly, onto the pad's LCD.
let lcdTimer = 0;
function controllerStatus() {
  if (preview && !practice.active) {
    if (controlMode === "remote") return { ...padStatus, label: "", route: "", practiceHint };
    return { ...padStatus, practiceHint, hostMissing: false, notice: false, hint: "",
      label: pairingLabel(practiceHint ? "NO COMPUTER HERE?" : "SCAN QR CODE"),
      route: practiceHint ? pairingLabel("PRESS PRACTICE") + (controlMode === "gamepad" ? "" : " →") : pairingLabel("ON YOUR GAME OR COMPUTER") };
  }
  return { ...padStatus, practiceHint: false, onNoticePage: page => statusUI.noticePage(page), hostMissing: hostPresent === false || !!terminalCode, ended: terminalCode,
    ...(hostPresent === false ? { route: "WAITING FOR GAME", connected: false, link: "lost", quality: 0 } : {}) };
}
let gamePlays = false, gameMenu = null; // gameMenu: a game's own open menu, on the menu console
const menuInput = NEUTRAL();
function updatePadStatus(values = {}) {
  Object.assign(padStatus, values);
  const status = controllerStatus();
  gamepad?.setStatus(status);
  surface?.setStatus({...status, attract: !session?.ready && !practice.active});
  remote?.setStatus(status);
  // Only this phone dropping or going offline can leave its screen stale (it may have missed views); while the game
  // is merely absent, the screen is blocked and comes back as it was when the game returns (the
  // relay does not resend an identical view, so waiting for one would leave the keys dead).
  if (!session?.ready || terminalCode || !navigator.onLine) surfaceNeedsView = true;
  // A gas that stays never outlives this: at zero when the game or the link goes, and when it comes.
  if (gamePlays !== surfaceCanPlay()) { gamePlays = !gamePlays; surface?.dropGas(); }
  // Without the game its menu is gone too: the controller comes back and says what happened.
  if (gameMenu && !surfaceCanPlay()) showGamepad();
  surfaceSteps([()=>drawn?.setConnection(surfaceStatus(), surfaceNeedsView || !surfaceCanPlay(), testConnectionPaused)]);
}
function surfaceCanPlay() { return !!session?.ready && navigator.onLine && !terminalCode && hostPresent !== false && !waitingForController; }
function surfaceStatus() {
  // A game's own screen paints connection states only (they carry a code); transient messages such
  // as a welcome or a player joining stay in the controller's status glass and never cover the
  // game's LCD while the player uses it (a guess being typed, a role).
  const status = activeStatus?.code || activeStatus?.text === feedbackWarningText || activeStatus?.text === announcedMode ? activeStatus : null;
  // The status glass shows that transient message in one page: let its lifetime run from there.
  if (!status && activeStatus?.text && ["surface","desktop",...PRIVATE_VIEW_KINDS].includes(latestView?.kind)) statusUI.noticePage({ hint: activeStatus.text, page: 0, pages: 1 });
  return { ...(status || (surfaceNeedsView ? { code: "G1", text: computerPeer ? "Waiting for the computer’s controller." : STATUS_CODES.G1[0], action: computerPeer ? "Keep Controller+ open on the computer." : STATUS_CODES.G1[1] } : {})),
    onNoticePage: page => statusUI.noticePage(page) };
}
function updateHostPresence(value) {
  // Older relays have no host flag. Only an explicit boolean changes what we know.
  if (typeof value !== "boolean" || value === hostPresent) return;
  hostPresent = value;
  neutralize();
  if (!value) statusUI.setMessage(null);
  updatePadStatus();
  statusUI.show(value ? null : "G2", "", "host");
  if (value && latestView?.menu) showGamepad();
}
// A local message (an error, a permission notice) shows over a game's readout until it clears;
// the game's own hint (local: false) does not hide its readout.
function setStatus(text, { local = true } = {}) {
  if(activeStatus){text=`${activeStatus.code ? activeStatus.code + " · " : ""}${activeStatus.text} ${activeStatus.action || ""}`.trim();local=true;}
  $("status-line").textContent = text;
  clearTimeout(lcdTimer);
  const hint = text === "Ready" ? "" : text;
  updatePadStatus({ hint, notice: local && !!hint });
  if (padStatus.hint && !activeStatus) lcdTimer = setTimeout(() => updatePadStatus({ hint: "", notice: false }), Math.max(7000, text.length * 100));
}
// The flight throttle stays where the player left it. After everything was let go, the game gets
// its position again as soon as it can: with the first view of a new connection, or back in this window.
let surfaceReleased = false;
function resendSurface() {
  if (!surfaceReleased || !surface || $("surface").hidden || document.hidden) return;
  surfaceReleased = false; surface.resend();
}
window.addEventListener("focus", resendSurface);
function neutralize() {
  if (latestView?.kind === "desktop")
    sendControllerEvent("system", { action: "release" });
  gamepad?.neutral();
  gameMenu?.neutral();
  surface?.neutral(); surfaceReleased = true;
  remote?.neutral();
  input.axes.fill(0);
  input.buttons.fill(0);
  // No phantom motion: a zero motion object made a released phone look held, so it never went
  // quiet and letting go was not sent with its extra copies. Tilt adds motion back on its next sample.
  delete input.motion;
  // A stick can disappear while held when a shelf flick changes the game's controls.
  if (practice.mode === "gamepad") practice.update(input);
  document
    .querySelectorAll(".pressed")
    .forEach((x) => x.classList.remove("pressed"));
  session?.neutralize();
}
// Mobile data, where the browser can tell (Chrome on Android): a quiet orange mark on the pad's
// screen and, once, a short reminder that Wi-Fi is faster. No dialogs. The game sees it too.
const NETWORK = { wifi: "wifi", cellular: "cellular", ethernet: "ethernet", none: "unknown", unknown: "unknown" };
function networkType() {
  const t = navigator.connection?.type;
  return t ? NETWORK[t] || "other" : null;
}
let cellularHinted = false;
function applyNetwork() {
  const net = networkType() || "unknown";
  session?.setNetwork(net);
  document.documentElement.classList.toggle("cellular", net === "cellular");
  updatePadStatus({ cellular: net === "cellular" });
  if (net === "cellular" && !cellularHinted) {
    cellularHinted = true;
    setStatus("On mobile data · Wi-Fi is usually faster");
  } else if (net !== "cellular" && $("status-line").textContent === "On mobile data · Wi-Fi is usually faster") {
    setStatus(latestView?.hint || "Ready", { local: false });
  }
}
navigator.connection?.addEventListener?.("change", applyNetwork);
function setConnection(text, offline = false) {
  $("connection").textContent = text;
  $("connection").classList.toggle("offline", offline);
}
function sendInput(force = false, timing) {
  if (practice.active || preview || hostPresent === false || waitingForController || $("options").open || $("connection-sheet").open || $("name-prompt").open || !$("entry").hidden || document.hidden) return;
  // While a game's menu is open the game hears the menu's keys and nothing else.
  if (gameMenu) { session?.input(menuInput, force, timing); return; }
  gamepad?.update(input);
  session?.input(input, force, timing);
}
// The face letters: the player's choice, or the game's ("Follow game"). A computer that remapped
// the face buttons sends the letter each one now sends (faceLabels).
const FACES = ["face.south", "face.east", "face.west", "face.north"];
const faceLabelsOf = (view) => view?.faceLabels && FACES.every((f) => typeof view.faceLabels[f] === "string" && /^[A-Z0-9][A-Z0-9 -]{0,7}$/.test(view.faceLabels[f])) ? view.faceLabels : null;
// Letters the computer or game sets (a computer that swaps A and B) win over the player's lettering.
// PlayStation shapes: the player's choice, or the game's when the letters follow the game. With
// shapes shown, the letters a computer sends (A B X Y) are drawn as their shapes.
const activeLabels = () => labelSet($("label-select").value, latestView?.labels);
function labels(){const set=activeLabels(),given=faceLabelsOf(latestView);if(given)return set==="playstation"?shapeLabels(given):given;return set==="playstation"?SHAPE_LABELS:set==="standard"?STANDARD_LABELS:CLASSIC_LABELS;}
// Flight uses a dedicated action key until the game names the four buttons.
function surfaceLabels() {
  const map = labels();
  return controlMode === "flight" && !faceLabelsOf(latestView) ? {...map, "face.south": "FIRE"} : map;
}
// The player's own parts, kept when Layout is "parts".
let ownParts = (() => { try { return normalizeParts(JSON.parse(storeRead("localStorage", "controller-parts") || "null")); } catch { return null; } })();
if (layoutStyle === "parts" && !ownParts) layoutStyle = "auto";
// Auto: the game decides (Indigo and Crystal previously included both sticks too).
const autoComplete = () => latestView?.completeControls === true || latestView?.kind === "remote" && latestView.stick === true || ["classic_dual", "indigo", "crystal"].includes(skin);
/** The left part, right part and shoulder row the pad shows now, whoever chose them. */
function effectiveParts() {
  if (layoutStyle === "parts" && ownParts) return ownParts;
  if (layoutStyle !== "auto") return partsOfLayout(layoutStyle);
  const asked = normalizeParts(latestView?.parts);
  if (asked) return latestView.layout === "compact" ? { ...asked, shoulders: "none" } : asked;
  if (latestView?.layout === "compact") return { left: latestView.move === "dpad" ? "dpad" : "stick", right: (latestView.buttons?.length || 0) > 2 ? "buttons-4" : "buttons-2", shoulders: "none" };
  return partsOfLayout(autoComplete() ? "full" : "classic");
}
let heldParts = [], partsTimer = 0;
/** Part buttons with no gamepad button of their own travel as one list, refreshed while held. */
function sendParts(held) {
  heldParts = held;
  clearInterval(partsTimer); partsTimer = 0;
  if (session?.ready && hostPresent !== false && !waitingForController) sendControllerEvent("part-keys", { held });
  if (held.length) partsTimer = setInterval(() => {
    if (!session?.ready || hostPresent === false || waitingForController) return;
    // The host's input watchdog covers these too: keep the input stream alive and repeat the list.
    session.input(input, true); sendControllerEvent("part-keys", { held: heldParts });
  }, 400);
}
/** What the pad is made of now: the player's layout or the game's, and the names the game gives its controls. */
function padBuild() {
  const compact = layoutStyle === "auto" && latestView?.layout === "compact" ? latestView : null;
  let parts = layoutStyle === "parts" ? ownParts : layoutStyle === "auto" ? normalizeParts(latestView?.parts) : null;
  // A built-in combination without names or colours of its own is today's layout, on today's path.
  const named = parts && !compact && !parts.names && !parts.colors ? namedLayout(parts) : null;
  if (named) parts = null;
  const style = named || layoutStyle;
  const complete = !compact && (style === "auto" ? autoComplete() : style === "full");
  return { compact, parts, complete, style, captions: latestView?.captions || {} };
}
/** The pad's controls without their names and colours. */
const padShape = ({ compact, parts, complete, style }) => JSON.stringify([complete, style,
  compact && [compact.move, compact.start, (compact.buttons || []).map(b => b.id)], parts && [parts.left, parts.right, parts.shoulders]]);
let shownShape = "";
function renderPad() {
  neutralize();
  gamepad?.destroy();
  const build = practice.active ? {} : padBuild();
  const { compact, complete, style, captions } = build, parts = preview ? null : build.parts;
  shownShape = padShape(build);
  const pad = $("pad");
  pad.dataset.skin = skin;
  pad.dataset.layout = practice.active ? "practice" : parts ? "parts" : compact ? "compact" : complete ? "complete" : "classic";
  const own = latestState?.room?.players.find(p => p.id === session?.playerId);
  padStatus.name = own?.name || session?.playerId || "PLAYER";
  gamepad = createGamepad({
    home: previewKey(), practice: practice.active ? { display: practiceDisplay, sticks: practice.core.sticks } : null,
    element: pad, feel, onTick: kind => pressFeedback.tap(kind), complete, compact, parts, onParts: sendParts, captions, twoButtons: !complete && style === "two", analog: !complete && style === "stick",
    triggerStyle: storeRead("localStorage", "controller-triggers") || "inner",
    skin: skin === "classic_dual" ? "classic" : skin, theme:mixTheme(looks.look), labels, animation,
    onChange: (next, timing) => {
      if (practice.active) return practice.update(next);
      if (preview) return previewInput(next.buttons);
      input.axes = [...next.axes];
      if (tilt && motionReceiving) input.axes[0] = tiltValue;
      input.buttons = next.buttons; sendInput(false, timing);
    },
    onMenu: () => $("settings-button").click(),
    onDisconnect: practice.active ? closePractice : leaveRoom,
    onPress: kind => pressFeedback.press(kind),
    onDraw: viewDrawn,
  });
  gamepad.setTurn(turn);
  gamepad.setStatus(controllerStatus());
  gamepad.setPaused($("options").open || !$("entry").hidden || pad.hidden);
  lookTilt.refresh();
  // The part rows say what the pad shows now.
  reportSettings();
}
// A shiny look's light follows the phone while the gamepad shows it (look-tilt.mjs). It listens to
// deviceorientation only: where motion needs a permission that was not given, nothing arrives and
// the look keeps its still light. A look never asks for motion.
const lookTilt = createLookTilt({
  active: () => !practice.active && !!gamepad?.shiny && animation && !$("pad").hidden && $("entry").hidden && !$("options").open,
  turn: () => turn,
  onLight: light => gamepad?.setLight(light),
});
// Wheel, flight and gamepad share the session and positional input mapping.
let controlMode = ["wheel", "flight", "remote"].includes(storeRead("localStorage", "controller-mode")) ? storeRead("localStorage", "controller-mode") : "gamepad";
// The modes of the game now on screen, so a new game can pick its own controller (see the gamepad view).
let gameModesKey = "", gameModesTitle = "";
// The game that picked a shape for its own play is over: the player's own shape comes back.
function endGameMode() {
  gameModesKey = ""; gameModesTitle = "";
  if (controlMode !== ownControlMode()) setControlMode(ownControlMode(), { game: true });
}
let surface = null;
let gameName = "Not connected", gameVersion = "Not provided", playerNumber = null, connectionStep = "Opening connection", connectionStarted = performance.now(), terminalCode = null;
const reportNames = new Set();
let entryStatusCode = "", keepEntryScroll = false;
const practiceEnabled = supportsPractice(globalThis.controllerPlusOptions?.practice !== false &&
  document.querySelector('meta[name="controller-plus-practice"]')?.content !== "false");
let practiceDisplay = null, joining = false, preview = false, practiceHint = false;
const practice = createPractice({
  read: key => storeRead("localStorage", key), write: (key, value) => storeWrite("localStorage", key, value),
  labels, track, feedback: () => feedbackPlayer,
  caps: mode => {
    const { buttons } = mixTheme(looks.look);
    const slots = mode === "remote" ? REMOTE_CAPS : FACES.map(id => FACE_IDS.indexOf(id));
    return slots.map(i => buttons[i]);
  },
  changed: () => queueMicrotask(() => {
    if (practice.mode === "gamepad" && !!gamepad?.layout.leftStick !== practice.core.sticks) renderPad();
    if (["wheel", "flight"].includes(practice.mode)) showPracticeKeys();
  }),
});
const canPractice = () => practiceEnabled && !session && !joining && !practice.active && !practice.pending;
// The row keeps its place while a game is being joined, so the display does not move.
function showEntryPractice() {
  entryExtras.hidden = !practiceEnabled;
  entryExtras.style.visibility = canPractice() ? "" : "hidden";
}
function pressPractice() { pressFeedback.unlock(); pressFeedback.press("small"); openPractice(); }
const previewKey = () => preview && canPractice() ? practiceButton(pressPractice) : null;
function previewInput(buttons) {
  if (buttons[8]) $("scan-button").click();
  else if (buttons[9]) enterCode();
}
function showPracticeKeys() {
  surface.setPractice(practice.active ? { display: practiceDisplay, keys: practice.bigKeys, close: closePractice } : null, previewKey());
}
// On iPhone these requests must start while the player's gesture is still active.
let practiceMotion = false;
function practicePermission(mode) {
  if (mode !== "gamepad" && !practiceMotion && motionWanted == null && motionAvailable())
    return requestMotionPermission().catch(() => false);
}
function usePracticeMotion(mode, permission) {
  const display = practiceDisplay;
  permission?.then(granted => {
    if (!granted || practiceDisplay !== display || practice.mode !== mode || motionWanted === false) return;
    practiceMotion = true;
    if (mode === "remote") remote?.toggleMotion({ enabled: true, allowed: true });
    else surface?.keepTilt();
  });
}
async function openPractice() {
  if (!canPractice()) return;
  const mode = controlMode;
  $("options").close();
  neutralize();
  stopCamera();
  feedbackPlayer = new FeedbackPlayer({ local: true });
  feedbackPlayer.preferences = { sound: $("sound-toggle").checked, vibration: $("vibration-toggle").checked };
  feedbackPlayer.unlock().catch(() => {});
  const permission = practicePermission(mode);
  try {
    if (!await practice.open(mode)) return;
  } catch {
    stopPractice();
    statusUI.setMessage(pairingLabel("Practice could not load. Try again."), 5000);
    return;
  }
  showEntryPractice();
  practiceDisplay = createPracticeDisplay(practice, () => turn, () => remote?.motion.receiving);
  if (mode !== controlMode) practice.boot(controlMode);
  usePracticeMotion(mode, permission);
  screenChanges();
  $("entry").hidden = true;
  $("pad").hidden = true;
  showGamepad();
}
function closePractice() {
  if (!practice.active) return;
  practice.close();
  if (!practice.active) stopPractice(preview);
  else neutralize();
}
function stopPractice(returnToBody = false) {
  if (!preview && !practice.active && !practice.pending && !practiceDisplay && !feedbackPlayer?.local) return;
  preview = returnToBody;
  releasePracticeMotion();
  // A status change can lay the Remote out again while the session is being cleared.
  remote?.setPractice(null);
  practice.stop();
  practiceDisplay?.destroy();
  practiceDisplay = null;
  showEntryPractice();
  if (feedbackPlayer?.local) { feedbackPlayer.dispose(); feedbackPlayer = null; }
  $("options").close();
  $("entry").hidden = preview;
  $("pad").hidden = true;
  gamepad?.destroy(); gamepad = null; shownShape = "";
  hideSurface(); surface?.setPractice(null);
  hideRemote();
  document.documentElement.classList.remove("playing-pad");
  if (preview) showGamepad();
  else { entryStatus(statusUI.current); applyTurn(false); }
  resetReminder();
}
// MENU > Scan QR code during a game: the game goes on underneath. Its next screens do not close
// the scan screen, and BACK returns to it, until another game is joined or this one ends.
let scanningInGame = false;
const keepScanScreen = () => scanningInGame && (practice.active || !!session?.established && !session.closed && !terminalCode);
const showScanBack = () => $("entry").classList.toggle("in-game", keepScanScreen());
const entryScroll = bindLCDScroll($("entry-viewport"), $("entry-up"), $("entry-down"), { keepPosition: () => keepEntryScroll });
// With nothing to report, or only a passing message, the scan screen asks for its one job in big
// letters, SCAN QR CODE, with an arrow at the lime key that does it (Kaan, 18 Dec 2026: people
// missed the scan key and gave up; the answer is the key itself, not an app button).
function entryStatus(value) {
  keepEntryScroll = ["N3","N4","N6"].includes(value?.code) && value.code === entryStatusCode;
  entryStatusCode = value?.code || "";
  const prompt = !value?.code;
  $("entry").classList.toggle("scan-prompt", prompt);
  $("entry-title").textContent = prompt ? pairingText("SCAN QR CODE", "LEE EL CÓDIGO QR") : pairingText("Connection", "Conexión");
  $("entry-code").textContent = value?.code || "";
  $("entry-code").hidden = !value?.code;
  $("join-message").textContent = value?.text || pairingText("ON YOUR GAME OR COMPUTER", "DEL JUEGO O LA COMPUTADORA");
  const noCode = prompt && !scanningInGame ? noCodeText(location.hostname) : "";
  $("camera-note").textContent = value?.action || noCode;
  $("entry").classList.toggle("no-code", !!noCode);
  if (!keepEntryScroll) entryScroll.reset();
  showScanBack();
}
// The arrow on the glass stands straight above SCAN QR, wherever the key row puts the key.
const entryGlass = document.querySelector(".entry-glass");
function placeScanPointer() {
  const glass = entryGlass.getBoundingClientRect(), key = $(practiceHint ? "entry-practice" : "open-camera").getBoundingClientRect();
  if (!glass.width || !key.width) return;
  const x = key.left + key.width / 2 - glass.left - entryGlass.clientLeft;
  entryGlass.style.setProperty("--scan-x", Math.round(Math.max(16, Math.min(entryGlass.clientWidth - 16, x))) + "px");
}
new ResizeObserver(placeScanPointer).observe($("entry"));
function showWaitingStatus() { statusUI.show(waitingStatus.fromNotice ? null : waitingStatus.code, waitingStatus.extra); }
const statusUI = createStatusUI({
  getPicture: controllerPicture,
  onPress: () => { pressFeedback.unlock(); pressFeedback.press("small"); },
  onDisconnect: leaveRoom,
  canRetry: () => !!session?.ready && !!session.peerOffer && ["relay", "turn"].includes(session.metrics.route),
  onRetry: () => session?.checkPath(),
  getContext: () => ({ computer: computerPeer || !!latestView?.desktop || latestView?.kind === "desktop" || gameName === "Your computer", platform: navigator.userAgentData?.platform || navigator.platform || "Unknown", os: navigator.userAgent, model: navigator.userAgentData?.model || "Not provided by this browser", network: !navigator.onLine ? "None" : ({wifi:"Wi-Fi",cellular:"Mobile data",ethernet:"Ethernet"})[networkType()] || "Not provided by this browser", game: gameName, gameVersion, route: padStatus.route, player: playerNumber ?? "Not assigned", mode: controlMode, privateNames: [...reportNames] }),
  onStatus: value => { activeStatus=value;entryStatus(value);updatePadStatus({ code: value?.code || "" });setStatus(value?.text || latestView?.hint || "Ready",{local:!!value}); },
  onPause: () => { neutralize(); practiceDisplay?.setPaused(true); gamepad?.setPaused(true); surface?.setPaused(true); drawn?.setPaused(true); remote?.setPaused(true); $("options").close(); },
});
$("open-details").onclick = () => statusUI.open();
$("settings-guide").onclick = () => statusUI.open("settings");
$("contact-help").onclick = () => statusUI.open("help");
// REPORT A PROBLEM opens the report to read, edit and send (or the contact screen when the page has
// no support address); statusUI.report() only builds the text.
$("entry-help").onclick = () => statusUI.open(statusUI.supportEmail ? "report" : "help");
window.addEventListener("offline",()=>{neutralize();if(!terminalCode)statusUI.show("N1");});
window.addEventListener("online",()=>{
  if(terminalCode)return;
  if(session?.ready) { if (waitingForController) showWaitingStatus(); else statusUI.show(null); }
  else if(!session)statusUI.show(null);
  // Session owns retry and path selection. An online event does not reopen a working socket.
});
$("connection-sheet").addEventListener("close", () => applyTurn());
$("motion-retry").onclick = () => {
  $("connection-sheet").close();
  applyTurn();
  remote?.toggleMotion({ retry: true });
};
// Motion that the player allowed stays on when a game changes the controller in their hands: a wheel that
// asks again in the middle of a race costs the corner. Whoever turned it off keeps it off.
function onMotionChoice(on) {
  motionWanted = on;
  if (on) practiceMotion = false;
  else releasePracticeMotion();
}
// Wheel and Flight tilt from the start anyway. The Remote goes back to what the player chose.
function releasePracticeMotion() {
  if (!practiceMotion) return;
  practiceMotion = false;
  if (remote?.enabled) remote.toggleMotion({ enabled: false, allowed: true });
}
function showRemote() {
  $("remote").hidden = false;
  // Release a fullscreen lock inherited from the gamepad when entering Remote.
  if (document.fullscreenElement) { try { screen.orientation?.unlock?.(); } catch {} }
  if (!remote) remote = createRemote({ element: $("remote"), read: key => storeRead("localStorage", key), labelSet: activeLabels,
    onChange: (next, timing) => {
      if (practice.mode === "remote") return practice.update(next, Number(screen.orientation?.angle ?? globalThis.orientation ?? 0));
      if (controlMode !== "remote" || !["gamepad","remote"].includes(latestView?.kind)) return; input.axes = next.axes; input.buttons = next.buttons; if (next.motion) input.motion = next.motion; else delete input.motion; sendInput(false,timing); },
    onEvent: (event,payload) => {
      if (practice.active) return practice.remoteEvent(event, payload);
      if (session?.ready && hostPresent !== false && !waitingForController) sendControllerEvent(event,payload);
    },
    onMotion: motion => { if (controlMode === "remote") publishMotion(motion); }, onMotionChoice,
    onStatus: code => { if (controlMode === "remote" && !practice.active) statusUI.show(code,"","motion"); },
    onDisconnect: leaveRoom,
    onMenu: () => $("settings-button").click(), onDetails: () => statusUI.open(), onMotionHelp: () => statusUI.open("motion"), onPress: kind => pressFeedback.press(kind), onCentre: () => pressFeedback.tap("small"),
  });
  statusUI.setRemote(true);
  remote.setPractice(practice.active ? { display: practiceDisplay, close: closePractice } : null, previewKey());
  remote.setTheme(mixTheme(looks.look),animation);
  remote.setVisible(true);
  remote.setView(latestView); remote.setStatus(controllerStatus());
  if ((motionWanted || practiceMotion) && !remote.enabled) remote.toggleMotion({ enabled: true, allowed: true });
  remote.setPaused($("options").open || $("connection-sheet").open || !$("entry").hidden || document.hidden);
  syncRemoteSettings();
  reportSettings();
  requestAnimationFrame(viewDrawn);
}
function hideRemote() { statusUI.setRemote(false); $("remote").hidden = true; remote?.setPaused(true); remote?.setVisible(false); statusUI.show(null,"","motion"); document.documentElement.classList.remove("playing-remote"); }
let surfaceButtons = Array(16).fill(0);
function readFeel() {
  const option=(key,values,initial)=>{
    const n=Number(storeRead("localStorage","controller-feel-"+key) ?? initial);
    return values.includes(n) ? n : initial;
  };
  return { relative:option("relative",[0,1],0), tick:option("tick",[0,1],0), analog:option("analog",[0,1],0),
    half:option("half",[30,45,67.5,90],45), zone:option("zone",[0,.02,.05,.08],.02),
    invert:option("invert",[0,1],0), flightRange:option("flightRange",[60,40,25],40),
    smoothing:option("smoothing",[0,1,2,3],0), trigger:option("trigger",[0,1],0), gasStays:option("gasStays",[0,1],1) };
}
const feel = readFeel();
function surfaceInput({ axes, buttons }, timing) {
  if ($("options").open || !$("entry").hidden || document.hidden) return;
  // Wheel and flight keys click and tap like the pad's (pedals count as shoulders).
  const on = (v, i) => i !== 6 && i !== 7 && v > .5;
  const fresh = buttons.flatMap((v, i) => on(v, i) && !on(surfaceButtons[i] || 0, i) ? [pressKind(i)] : []);
  surfaceButtons = [...buttons];
  if (fresh.length) pressFeedback.press(["button", "shoulder", "dpad", "small"].find((k) => fresh.includes(k)));
  if (["wheel","flight"].includes(practice.mode)) return practice.update({ axes, buttons });
  if (preview) return previewInput(buttons);
  if (!["gamepad","remote"].includes(latestView?.kind) || !["wheel","flight"].includes(controlMode)) return;
  axes.forEach((v, i) => (input.axes[i] = v));
  buttons.forEach((v, i) => (input.buttons[i] = v));
  sendInput(false,timing);
}
function showSurface() {
  $("surface").hidden = false;
  if (!surface) {
    surface = createSurface({ canvas: $("surface"), motionChoice: motionWanted, feel, onPress: kind => pressFeedback.press(kind), onTick: kind => pressFeedback.tap(kind), mode: controlMode, theme:mixTheme(looks.look), animation, labels: surfaceLabels, onChange: surfaceInput, onMotion: hardwareMotionChanged, onMotionChoice, onDraw: viewDrawn, onMenu: () => { pressFeedback.press("small"); $("settings-button").click(); }, onDisconnect: () => { pressFeedback.press("small"); leaveRoom(); }, insets: safeAreaReader() });
    // A wheel or flight surface made while the page is already turned (portrait) starts turned too:
    // applyTurn only reaches renderers when the angle changes (playtest QA2-02).
    surface.setTurn(turn);
  }
  else if (surface.mode !== controlMode) surface.setMode(controlMode);
  surface.keepTilt(practiceMotion || motionWanted);
  surface.setView(latestView);
  showPracticeKeys();
  surface.setStatus({...controllerStatus(), attract: !session?.ready && !practice.active});
  surface.setPaused($("options").open || !$("entry").hidden);
  resendSurface();
}
// A game's own open menu (a view's `menu`): the menu console takes the controller's place, whichever it is.
const gameMenuBox = document.createElement("div");
gameMenuBox.id = "game-menu"; gameMenuBox.className = "pad"; gameMenuBox.hidden = true;
$("pad").after(gameMenuBox);
function showGameMenu(menu) {
  $("pad").hidden = true; $("private-view").hidden = true; hideSurface();
  if (gameMenu) { gameMenu.set(menu); return; }
  // Nothing held on the controller that leaves carries over into the list.
  neutralize(); menuInput.buttons.fill(0); gameMenuBox.hidden = false;
  gameMenu = createGameMenu({ element: gameMenuBox, menu, paired: pairedInput(), theme: () => mixTheme(looks.look), animation: () => animation, onDraw: viewDrawn,
    onPress: kind => pressFeedback.press(kind), onMenu: () => $("settings-button").click(), onRow: row => sendControllerEvent("menu", { row }),
    onChange: (buttons, timing) => { menuInput.buttons = buttons; sendInput(false, timing); } });
  gameMenu.setTurn(turn);
}
function hideGameMenu() {
  if (!gameMenu) return;
  gameMenu.destroy(); gameMenu = null; gameMenuBox.hidden = true; gameMenuBox.replaceChildren();
  // A key held as the menu closes belongs to the menu. On a paired gamepad it counts again once it was let go;
  // its sticks and triggers are positions and count at once.
  menuButtons = new Set((pairedInput()?.buttons || []).flatMap((v, i) => v && i !== 6 && i !== 7 ? [i] : []));
  neutralize();
}
function hideSurface() {
  if ($("surface").hidden) return;
  $("surface").hidden = true;
  surface?.neutral();
  surface?.setPractice(null);
}
const desktopEvents=new DesktopEventQueue({emit:frame=>session?.event(frame.name,frame.payload),canSend:()=>!!session?.ready,overflow:()=>statusUI.show("V2")});
let desktopController="";
function sendControllerEvent(name,payload={}) {
  if((computerPeer||latestView?.desktop||latestView?.kind==="desktop")&&["trackpad-key","type-text","deck-key"].includes(name))desktopEvents.send({name,payload});
  else session?.event(name,payload);
}
let reportedControlMode = null;
function reportControlMode(force = false) {
  if (computerPeer || latestView?.desktop || !session?.ready || !(latestView?.kind === 'remote' || latestView?.kind === 'gamepad' && latestView.modes?.includes(controlMode))) return;
  const payload = {mode: controlMode, ...(controlMode === 'remote' ? {hand: storeRead('localStorage', 'controller-remote-hand') || latestView.hand || 'right'} : {})};
  const signature = JSON.stringify(payload);
  if (force || reportedControlMode !== signature) {
    reportedControlMode = signature;
    sendControllerEvent('controller-mode', payload);
  }
}
// The player's own shape is saved; a game's choice (Sky Slalom's Flight, a racket game's Remote)
// lasts for that game only and is never saved (Kaan, 18 Dec 2026).
function ownControlMode() {
  const saved = storeRead("localStorage", "controller-mode");
  return ["wheel", "flight", "remote"].includes(saved) ? saved : "gamepad";
}
function setControlMode(mode, { game = false } = {}) {
  const wasRemote = controlMode === "remote";
  controlMode = ["wheel", "flight", "remote"].includes(mode) ? mode : "gamepad";
  if (!game) storeWrite("localStorage", "controller-mode", controlMode);
  $("mode-select").value = controlMode;
  $("mode-button").textContent = { gamepad: "Gamepad", wheel: "Wheel", flight: "Flight", remote: "Remote" }[controlMode];
  $("mode-button").classList.remove("suggest");
  neutralize();
  if (practice.active && practice.mode !== controlMode) {
    surface?.setPractice(null);
    remote?.setPractice(null);
    practice.boot(controlMode);
    usePracticeMotion(controlMode, practicePermission(controlMode));
  }
  // The ordinary browser landing page remains the scanner. Choosing a shape in its
  // menu lets the player use that controller before there is a game.
  if (!game && canPractice() && $("options").open) {
    preview = true;
    $("entry").hidden = true;
  }
  if (practice.active || preview || ["gamepad","remote"].includes(latestView?.kind)) { $("pad").hidden = true; showGamepad(); }
  reportMotionState();
  reportControlMode();
  // Remote settings use a different set of parts. Rebuild an open console in both directions.
  if ($("options").open && wasRemote !== (controlMode === "remote")) openConsole("Mode");
}
function showGamepad() {
  hideDrawn();
  document.documentElement.classList.add("playing-pad");
  document.documentElement.classList.toggle("playing-remote",controlMode === "remote");
  const menu = controlMode !== "remote" && surfaceCanPlay() ? usableMenu(latestView?.menu) : null;
  gamepad?.setPaused(controlMode !== "gamepad" || !!menu);
  if (menu) {
    hideRemote(); showGameMenu(menu); applyTurn();
    return;
  }
  hideGameMenu();
  if (controlMode === "remote") {
    $("pad").hidden = true; $("private-view").hidden = true; hideSurface(); showRemote();
  } else if (controlMode !== "gamepad") {
    hideRemote();
    $("pad").hidden = true;
    $("private-view").hidden = true;
    showSurface();
  } else {
    hideRemote();
    hideSurface();
    if ($("pad").hidden) {
      $("pad").hidden = false;
      $("private-view").hidden = true;
      renderPad();
    }
  }
  // A game made for the wheel or the flight stick suggests it once.
  const suggested = (latestView?.modes || []).find((m) => ["wheel","flight","remote"].includes(m)) || (latestView?.kind === "remote" || latestView?.motion === "remote" ? "remote" : null);
  $("mode-button").hidden = false;
  $("mode-button").classList.toggle("suggest", !!suggested && controlMode === "gamepad");
  if (suggested && controlMode === "gamepad" && !latestView?.modes?.includes("gamepad") && !storeRead("sessionStorage", "mode-tip:" + suggested)) {
    storeWrite("sessionStorage", "mode-tip:" + suggested, "1");
    setStatus(`This game is made for ${suggested} mode. Choose it in MENU.`);
    $("mode-button").dataset.next = suggested;
  }
  applyTurn();
}
// A drawn surface (src/surface.mjs): the game's own controller, painted like the pad and full
// screen, with no page header. Keys, the drawing paper and the keyboard send game events.
// Read before the page tidies its address (the join token is removed from it).
const TEST_HOOK = new URLSearchParams(location.search).has("test");
let testError = null;
let testConnectionPaused = false, testReconnectEnabled = true;
const testFeedback = TEST_HOOK ? [] : null;
let testFeedbackSequence = 0;
const testCopy = value => value == null ? null : structuredClone(value);
function testOutput() {
  const headless = /HeadlessChrome\//.test(navigator.userAgent);
  return { headless, audioAPI: !!(globalThis.AudioContext || globalThis.webkitAudioContext),
    audioState: feedbackPlayer?.audio?.state || "uninitialized", soundEnabled: feedbackPlayer?.preferences.sound ?? true,
    vibrationAPI: typeof navigator.vibrate === "function", vibrationEnabled: feedbackPlayer?.preferences.vibration ?? true,
    // API availability and a 'played' receipt cannot verify hardware. Headless has none.
    physicalSound: headless ? false : null, physicalVibration: headless ? false : null };
}
function testSnapshot() {
  return { version: 1, practice: practice.active ? { phase: practice.core.phase, game: practice.core.game().id } : null, connected: !!session?.ready && $("entry").hidden, connection: testCopy(session?.metrics), network: session?.network ?? "unknown",
    playerId: session?.playerId || null, room: session?.room || null, viewKind: latestView?.kind || null,
    mode: controlMode, rotation: turn, view: testCopy(latestView), state: testCopy(latestState?.game),
    error: testError, output: testOutput(), status: testCopy(statusUI.current), details: testCopy(statusUI.details.entries) };
}
function testControls() {
  if (!$("entry").hidden || $("options").open) return [];
  if (!$("remote").hidden) return remote?.targets() || [];
  if (!$("drawn").hidden) {
    // Explicit key IDs are preferred. Paths disambiguate duplicate IDs and keyboards.
    const targets = drawn?.targets() || [], counts = new Map();
    for (const t of targets) counts.set(t.id, (counts.get(t.id) || 0) + 1);
    return targets.map(t => ({ ...t, id: counts.get(t.id) > 1 ? t.path || t.id : t.id }));
  }
  if (!$("pad").hidden) return gamepad?.targets() || [];
  if (gameMenu) return gameMenu.targets();
  if (!$("surface").hidden && surface) {
    const l = surface.layout, bounds = $("surface").getBoundingClientRect(), out = [];
    const point = p => testViewportPoint(p.map(v => v * l.scale), bounds, turn);
    const vector = p => point(p).map((v, i) => v - point([0, 0])[i]);
    const add = (id, kind, label, r, extra = {}) => {
      const rect = testViewportRect([r.x * l.scale, r.y * l.scale, r.w * l.scale, r.h * l.scale], bounds, turn);
      out.push({ id, kind, label, rect, center: [rect[0] + rect[2] / 2, rect[1] + rect[3] / 2], ...extra });
    };
    const circle = (x, y, r) => ({ x: x - r, y: y - r, w: r * 2, h: r * 2 });
    const track = id => {
      const value = surface.valueTracks[id];
      return { track: { ...value, start: point(value.start), end: point(value.end) } };
    };
    const gone = hostPresent === false || !!terminalCode, leave = l.cockpit ? "start" : "select";
    for (const [id, field, label] of [["options", "menu", "Menu"], ["menu.select", "select", "Select"], ["menu.start", "start", "Start"], ["calibrate", "center", l.center.label]])
      if (l[field]) add(id, field === "menu" ? "menu" : "button", l.practice && field === "select" ? pairingLabel("Back") : gone && field === leave ? "Disconnect" : label, dashTargets(l)[field]);
    for (const [id, x, y, r] of l.keys) add(id, "button", spokenLabel(labels()[id]) || id, circle(x, y, r));
    for (const key of l.big) add(key.button, "button", key.label, circle(key.x, key.y, key.r));
    for (const end of endTargets(l)) if (!l.home || end.id !== "shoulder.right") add(end.id, "button", end.id === "shoulder.left" ? "L" : "R", end);
    if (l.cross) for (const {id, center: [x,y], width, height} of dpadTargets({ dpad: l.cross.center, arm: l.cross.arm, screen: l })) add(id, "button", id.replace("dpad.", "D-pad "), { x: x - width / 2, y: y - height / 2, w: width, h: height });
    if (controlMode === "wheel") {
      add("trigger.left", "pedal", "Brake", l.brake, track("trigger.left"));
      add("trigger.right", "pedal", "Gas", l.gas, track("trigger.right"));
      add("wheel", "wheel", "Wheel", circle(l.cx, l.cy, l.R), { arc: { center: point([l.cx, l.cy]), start: vector([0, -l.R * .8]), right: vector([l.R * .8, 0]) } });
    } else {
      if (l.fire) add("face.south", "button", faceLabelsOf(latestView) ? spokenLabel(surfaceLabels()["face.south"]) : "Fire", circle(l.fire.x, l.fire.y, l.fire.r));
      add("throttle", "lever", "Throttle", l.lever, track("throttle"));
      add("trigger.left", "pedal", "Brake", { ...l.lever, y: l.lever.y + l.lever.h, h: l.brakeRoom }, track("trigger.left"));
      add("stick.left", "stick", "Flight stick", circle(l.cx, l.cy, l.R), { drag: { x: vector([l.R * .6, 0]), y: vector([0, l.R * .6]) } });
    }
    return out;
  }
  return [];
}
if (TEST_HOOK) window.controllerPlusTest = Object.freeze({
  version: 1, snapshot: testSnapshot, controls: testControls, feedback: () => testCopy(testFeedback),
  async disconnect() {
    if (testConnectionPaused) return;
    if (!session?.ready) throw new Error("The phone must be connected before disconnect()");
    testConnectionPaused = true;
    testReconnectEnabled = session.reconnect;
    session.reconnect = false;
    clearTimeout(session.retryTimer);
    // Do not call Session.close(): that deliberately releases input before leaving.
    const socket = session.socket;
    await new Promise((resolve, reject) => {
      const closed = () => { clearTimeout(timer); socket.removeEventListener("close", closed); resolve(); };
      const timer = setTimeout(() => { socket.removeEventListener("close", closed); reject(new Error("The phone socket did not disconnect")); }, 10000);
      socket.addEventListener("close", closed);
      socket.close();
    });
  },
  async reconnect() {
    if (!testConnectionPaused) return;
    if (!session || session.closed) throw new Error("The phone session is closed");
    await session.connect();
    session.reconnect = testReconnectEnabled;
    testConnectionPaused = false;
  },
  settings(){return settingRows();},
  // The rows of the phone's own menu, the first page's and then each list's, and one of them changed as its left and right keys would.
  menuRows(){return [null,...MENU_LISTS].flatMap(list=>consoleSettings(list).map(row=>({title:row.title,value:row.value??null,list:list?.title??null})));},
  async menuChange(title,direction=1){const row=[null,...MENU_LISTS].flatMap(list=>consoleSettings(list)).find(row=>row.title===title);if(!row?.change)throw new RangeError("No such menu row");row.change(direction);await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));},
  async setSetting(id, value) {
    if(id.startsWith("part-") || Object.values(feelIds).includes(id)){const r=settingRows().find(r=>r.id===id);if(!r?.options.some(o=>o[0]===value))throw new RangeError("Invalid controller setting");applySettings({[id]:value});await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));return;}
    if(id.startsWith("look-")){const r=settingRows().find(r=>r.id===id);if(!settingAllows(r,value))throw new RangeError("Invalid look setting");applySettings({[id]:value});await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));return;}
    const row = SETTING_CONTROLS.find(([key]) => key === id), el = row && $(row[1]);
    if (id === "tilt") {
      if (typeof value !== "boolean") throw new TypeError("Tilt must be a boolean");
      if (tiltOn() === value) return;
    } else {
      if (!el) throw new Error(`Unknown controller setting '${id}'`);
      if (el.type === "checkbox") {
        if (typeof value !== "boolean") throw new TypeError(`Setting '${id}' must be a boolean`);
        if (el.checked === value) return;
      } else {
        if (typeof value !== "string" || ![...el.options].some(option => option.value === value)) throw new RangeError(`Invalid value for controller setting '${id}'`);
        if (el.value === value) return;
      }
    }
    // MENU's open/close handlers pause input and restore portrait rotation too.
    const opened = !$("options").open;
    if (opened) $("settings-button").click();
    try {
      if (id === "tilt") {
        $("motion-button").click();
        const deadline = performance.now() + 1000;
        while (tiltOn() !== value) {
          if (performance.now() >= deadline) throw new Error("The browser did not enable the requested tilt setting");
          await new Promise(resolve => setTimeout(resolve, 20));
        }
      } else {
        if (el.type === "checkbox") el.checked = value;
        else el.value = value;
        el.dispatchEvent(new Event("change"));
      }
    } finally {
      if (opened) $("close-options").click();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
  },
  orientation({ alpha = 0, beta, gamma }) {
    if (!Number.isFinite(alpha) || alpha < 0 || alpha >= 360 || !Number.isFinite(beta) || Math.abs(beta) > 180 || !Number.isFinite(gamma) || Math.abs(gamma) > 90)
      throw new RangeError("Orientation needs alpha in [0, 360), beta in [-180, 180] and gamma in [-90, 90]");
    if (typeof DeviceOrientationEvent !== "function") throw new Error("Device orientation events are unavailable in this browser");
    // Synthetic DOM samples exercise the browser listeners, not sensors or permissions.
    window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha, beta, gamma, absolute: false }));
  },
  motion(sample) {
    const { t, ...init } = sample;
    const event = new DeviceMotionEvent("devicemotion", init);
    if (t !== undefined) { if (!Number.isFinite(t) || t < 0) throw new RangeError("Motion time must be nonnegative"); Object.defineProperty(event,"timeStamp",{value:t}); }
    window.dispatchEvent(event);
  },
  diagnostics: () => ({ current: testCopy(statusUI.current), entries: testCopy(statusUI.details.entries), report: statusUI.report(), support: !!statusUI.supportEmail }),
  ready({ timeoutMs = 10000 } = {}) {
    return new Promise((resolve, reject) => {
      const deadline = performance.now() + timeoutMs;
      const poll = () => {
        const state = testSnapshot();
        if (state.error) return reject(new Error(state.error));
        if (state.connected && state.viewKind) return resolve({ playerId: state.playerId, room: state.room, viewKind: state.viewKind });
        if (performance.now() >= deadline) return reject(new Error($("join-message").textContent || $("status-line").textContent || "Controller did not become ready"));
        setTimeout(poll, 20);
      };
      poll();
    });
  },
});
function showDrawn(view, actions = {}) {
  const root = document.documentElement;
  root.classList.remove("playing-pad");
  root.classList.add("playing-surface");
  gamepad?.setPaused(true);
  hideGameMenu();
  hideSurface();
  $("pad").hidden = true;
  $("private-view").hidden = true;
  $("rotate-hint").hidden = true;
  $("mode-button").hidden = true;
  $("drawn").hidden = false;
  showGameOrigin();
  const look = skin === "classic_dual" ? "classic" : skin;
  if (!drawn || drawn.look !== look) {
    surfaceSteps([()=>drawn?.setPaused(true),()=>drawn?.destroy()]);
    $("drawn").replaceChildren();
    drawn = createSurfaceView({theme:mixTheme(looks.look),animation,
      element: $("drawn"), skin: look,
      onEvent: (name, payload) => {
        if (!(surfaceCanPlay() && !surfaceNeedsView || isSurfaceRelease(payload))) return;
        if(name === "surface-switch")track("mode_change",{mode:payload?.to,source:"surface-quick"});
        if (latestView?.kind === "desktop") desktopEvent(name, payload, (event,data) => sendControllerEvent(event,data));
        else if (latestView?.kind === "keypad" && ["select", "private-back"].includes(name)) {
          selectedDial = name === "select" ? payload.index : Math.max(0, selectedDial - 1);
          if (name === "select") sendControllerEvent(name, payload);
          updateView(latestView);
        } else if (latestView?.kind === "secret-role" && name === "private-choice-page" && Number.isInteger(payload?.page)) {
          privateChoicePage = payload.page;
          updateView(latestView);
        } else if (latestView?.kind === "drawing" && name === "private-ink-page" && Number.isInteger(payload?.page)) {
          privatePalettePage = payload.page;
          // A local page change must not restore stale public strokes over the artist's work.
          drawn.show(privateDescription(latestView), { cssInk: true, rawText: true });
        } else if (latestView?.kind === "drawing" && name === "stroke") {
          // Older drawing packets send only points, ink and width (no surface stroke ID).
          const { points, color, width } = payload;
          sendControllerEvent(name, { points, color, width });
        } else sendControllerEvent(name, payload);
      },
      // Keys that stand for gamepad buttons (a HOLD key) press them for as long as they are held.
      onButton: (index, down, timing) => { if (down && (!surfaceCanPlay() || surfaceNeedsView)) return; input.buttons[index] = down ? 1 : 0; sendInput(true, timing); },
      onMenu: () => { pressFeedback.press("small"); $("settings-button").click(); },
      onPress: (kind) => pressFeedback.press(kind),
      onDraw: viewDrawn,
    });
    drawn.look = look;
    // Automated checks (tests and the capture scripts) reach the surface through this hook.
    if (TEST_HOOK) window.__drawnForTest = drawn;
  }
  surfaceSteps([()=>drawn.setTurn(turn)]);
  drawn.show(view, { actions, maxTextLength: latestView?.kind === "desktop" ? 256 : null, rawText: latestView?.kind === "drawing", cssInk: latestView?.kind === "drawing" });
  drawn.setConnection(surfaceStatus(), surfaceNeedsView || !surfaceCanPlay(), testConnectionPaused);
  if (latestState?.game) drawn.state(latestState.game, { authoritativeCanvas: latestView?.kind === "drawing" });
  applyTurn();
}
// A game-drawn screen (keys, text entry, private views) always says, outside the game's own
// content, where it is connected and that typed text goes to that game, with a local Disconnect.
// The host's own `computer`, desktop or name claims never hide or rename it: the line is the
// verified address, and a typing screen (a drawn keyboard or the desktop keyboard) says text goes there.
function showGameOrigin() {
  $("game-origin").hidden = !session;
  let typing = latestView?.kind === "desktop";
  try { typing ||= JSON.stringify(latestView ?? null).includes('"type":"keyboard"'); } catch {}
  $("game-origin-text").textContent = originLine({ ...joinOrigin, gameName, typing });
}
function hideDrawn() {
  document.documentElement.classList.remove("playing-surface");
  $("game-origin").hidden = true;
  if ($("drawn").hidden) return;
  $("drawn").hidden = true;
}
let shownHint = null, viewSerial = 0, pendingViewResult = null, privateViewSerial = 0, privateChoicePage = 0, privatePalettePage = 0;
const privateDescription = view => privateSurface(view, { id: "private/" + privateViewSerial, state: latestState?.game, selectedDial, choicePage: privateChoicePage, palettePage: privatePalettePage });
function viewDrawn() {
  if (!pendingViewResult || document.hidden) return;
  const receipt=pendingViewResult;pendingViewResult=null;
  requestAnimationFrame(()=>{if(receipt.serial===viewSerial)session?.viewResult?.(receipt.id,receipt.status);});
}
function renderView(view) {
  if (session) stopPractice();
  const id=view?.id, notice=view?.notice, feedback=view?.feedback; let status="shown";
  const supported=v=>{if(v?.kind==="remote"){try{validateRemoteView(v);return true;}catch{return false;}}return v&&["gamepad","surface","waiting","choices","secret-role","drawing","keypad","desktop"].includes(v.kind)&&(v.kind!=="surface"||!!normalizeSurface(v.surface));};
  if(!supported(view)){
    if(supported(view?.legacy)){view=view.legacy;status="fallback";}
    else {view={kind:"waiting",title:"Controller unavailable",text:"This controller is not available."};status="unsupported";}
  }
  const controller=view.surface?.id||view.kind;
  if(controller!==desktopController){desktopEvents.reset();desktopController=controller;}
  const serial=++viewSerial;
  if (status === "unsupported") statusUI.show("V3");
  else if (statusUI.current?.code === "G1" || statusUI.current?.code === "V3") statusUI.show(null);
  statusUI.setNotice(notice || view.notice || null);
  const waiting = view.kind === "waiting";
  const approval = (notice || view.notice)?.code === "J1";
  if (waiting || approval) neutralize();
  waitingForController = waiting || approval;
  if (waiting) waitingStatus = status === "unsupported" ? { code: "V3", extra: "" }
    : approval || waitingStatus.code === "J1" ? { code: "J1", extra: "", fromNotice: approval }
    : { code: "G1", extra: [view.title, view.text].filter(Boolean).join(" ") };
  else if (approval) waitingStatus = { code: "J1", extra: "", fromNotice: true };
  if (!waiting && !approval) {
    waitingStatus = { code: "G1", extra: "" };
    statusUI.setApproval(null);
    if (statusUI.current?.code === "J1") statusUI.show(null);
  }
  pendingViewResult=typeof id==="string"&&id.length>0&&id.length<=64?{id,status,serial}:null;
  if (waiting) {
    if (!terminalCode) showWaitingStatus();
    latestView = view;
    if (gameMenu) showGamepad();
  queueMicrotask(()=>announceMode(view));
    requestAnimationFrame(viewDrawn);
    return;
  }
  if (approval && !terminalCode) showWaitingStatus();
  if (["surface","desktop",...PRIVATE_VIEW_KINDS].includes(view.kind) && !approval && session?.ready && !terminalCode && navigator.onLine) surfaceNeedsView = false;
  if (!keepScanScreen()) $("entry").hidden = true;
  renderViewContent(view, id);
  warnGameFeedback(feedback, view);
  if (resendAfterView && !waitingForController) { resendAfterView = false; sendInput(true); }
  // Canvas renderers acknowledge only after their actual paint (including font readiness).
  if(!["gamepad","remote","surface","desktop",...PRIVATE_VIEW_KINDS].includes(view.kind))requestAnimationFrame(()=>{if(serial===viewSerial)viewDrawn();});
}
function renderViewContent(view, requestId = view.id) {
  const wasGamepad = latestView?.kind === "gamepad";
  const changedControls=["completeControls","labels","layout","move","start","buttons","captions","faceLabels","parts"].some(key=>JSON.stringify(latestView?.[key])!==JSON.stringify(view[key]));
  if (latestView?.kind !== view.kind || latestView?.phase !== view.phase)
    neutralize();
  latestView = view;
  setPlayerGlow(view.playerColor);
  if (!["gamepad","remote"].includes(view.kind)) hideRemote();
  if (view.kind === "remote" && !storeRead("localStorage","controller-mode") && controlMode !== "remote") {
    controlMode="remote";$("mode-select").value="remote";$("mode-button").textContent="Remote";
    gameModesTitle = view.title || ""; gameModesKey = gameModesKey || gameModesTitle + "|remote";
  }
  // The game's name for this player ("P1 RED") takes the typed name's place on the screen; a
  // label the protocol would refuse is not drawn.
  const label = ["gamepad","remote"].includes(view.kind) && typeof view.playerLabel === "string" && /^[\x20-\x7e]{1,16}$/.test(view.playerLabel) ? view.playerLabel : "";
  updatePadStatus({ lcd: gamepadInstruments(view).lcd, label });
  $("desktop-button").hidden = !view.desktop && view.kind !== "desktop";
  const key = JSON.stringify([
    view.kind,
    view.id,
    requestId,
    view.phase,
    view.round,
    view.clue,
    view.role,
    view.artist,
    view.prompt,
    view.choices,
    view.submitted,
    view.fragment,
    view.result,
  ]);
  if (PRIVATE_VIEW_KINDS.includes(view.kind)) {
    if (key !== viewKey) { privateViewSerial++; privateChoicePage = 0; privatePalettePage = 0; }
    viewKey = key;
    showDrawn(privateDescription(view));
    return;
  }
  if (view.kind === "surface" || view.kind === "desktop") {
    viewKey = key;
    showDrawn(view.kind === "desktop" ? desktopSurface(view) : view, view.kind === "desktop" ? { "desktop-exit": leaveRoom } : {});
    return;
  }
  if (["gamepad","remote"].includes(view.kind)) {
    viewKey = key;
    // The game picks its controller (Kaan: Sky Slalom could turn on flight mode by itself): when a
    // game's list of modes first arrives, switch to its preferred one. A choice the player makes
    // during that game stands while the game supports it; one it cannot use gives way.
    const modes = Array.isArray(view.modes) ? view.modes.filter((m) => ["gamepad", "wheel", "flight", "remote"].includes(m)) : [];
    if (modes.length) {
      const modesKey = (view.title || "") + "|" + modes.join(",");
      if (modesKey !== gameModesKey) { gameModesKey = modesKey; gameModesTitle = view.title || ""; shownHint = null; if (controlMode !== modes[0]) setControlMode(modes[0], { game: true }); else surface?.dropGas(); }
      else if (!modes.includes(controlMode)) setControlMode(modes[0], { game: true });
    } else if (gameModesKey && (view.title || "") !== gameModesTitle) endGameMode();
    reportControlMode();
    if (changedControls && !$("pad").hidden) {
      const build = padBuild();
      // Other names or colours on the same controls: what the player holds stays held.
      if (gamepad && padShape(build) === shownShape) gamepad.rename(build); else renderPad();
    }
    showGamepad();
    // Readouts resend the whole view up to 20 times a second: set the hint only when it changes
    // (or the gamepad is new), so its own timer and local messages are not reset.
    const hint = view.hint || "Ready";
    if (!wasGamepad || hint !== shownHint) { shownHint = hint; setStatus(hint, { local: false }); }
    return;
  }
}
let announcedMode = "";
function announceMode(view) {
  if(view.kind==="waiting")return;
  const id=view.surface?.id||"",profile=view.profileName||(view.captions&&view.hint?.endsWith(" preset active.")?view.hint.slice(0,-15):"");
  const name=id==="desktop/trackpad"?"Trackpad":id==="desktop/keyboard"?"Keyboard":id.startsWith("deck/")?"Button deck":["gamepad","remote"].includes(view.kind)?view.modeName||(profile?"Keys and mouse · "+profile:controlMode==="gamepad"?"Game controller":controlMode):view.title||id.split("/")[0]||"Game screen";
  if(name===announcedMode)return;announcedMode=name;statusUI.setMessage(name,2600);
}
function updateView(view) {
  if (view.kind === "drawing") drawn?.state(latestState?.game, { authoritativeCanvas: true });
  else if (["keypad", "secret-role"].includes(view.kind)) drawn?.show(privateDescription(view));
}
function remember() {
  if (!session) return;
  storeWrite("sessionStorage", 
    "tap-seat:" + session.room,
    JSON.stringify({ endpoint: session.endpoint, resume: session.resume }),
  );
}
const LAST_JOIN = "tap-last-join";
// The join link on the relay the session ended up on (it differs only after a relay move).
function movedLink(link, endpoint, current) {
  if (current === endpoint) return link;
  try { const url = new URL(link), now = new URL(current); url.protocol = now.protocol === "wss:" ? "https:" : "http:"; url.host = now.host; return url.href; }
  catch { return link; }
}
let namePrompt = null;
function playerName(value) { return String(value || "").replace(/[\p{Cc}\p{Cf}]/gu,"").trim().slice(0,24) || "Player"; }
function rememberName(value) {
  const name=playerName(value);storeWrite("localStorage","tap-player-name",name);$("player-name").value=name;
  if(session)session.name=name;updatePadStatus({name});menuConsole?.refresh();return name;
}
function askName(edit = false) {
  if(namePrompt)return namePrompt;
  const dialog=$("name-prompt"),field=$("join-name");field.value=edit?$("player-name").value:"";
  $("name-title").textContent = pairingText("What should the game call you?", "¿Cómo quieres que te llame el juego?");
  $("name-play").textContent = edit ? pairingText("Save", "Guardar") : pairingText("Play", "Jugar");
  $("name-skip").textContent = edit ? pairingLabel("Cancel") : pairingText("Skip", "Omitir");
  namePrompt=new Promise(resolve=>{
    const finish=value=>{dialog.close();namePrompt=null;applyTurn();resolve(value);};
    $("name-form").onsubmit=e=>{e.preventDefault();finish(rememberName(field.value));};
    $("name-skip").onclick=()=>finish(edit?null:rememberName("Player"));
    dialog.oncancel=e=>{e.preventDefault();finish(edit?null:rememberName("Player"));};
  });
  dialog.showModal();if(session)applyTurn();field.focus({preventScroll:true});return namePrompt;
}
async function editName() {
  $("options").close();neutralize();
  const name=await askName(true);if(!name)return;
  // Send the edited name in a hello with the existing resume ticket.
  let saved;try{saved=JSON.parse(storeRead("sessionStorage",LAST_JOIN)||"null");}catch{}
  if(saved?.url)await join(saved.url,saved.method);
}
$("change-name").addEventListener("click",editName);
async function join(value, pairingMethod = "link", resumeRetried = false) {
  stopPractice();
  joining = true;
  showEntryPractice();
  resetReminder();
  let attemptSession;
  if (cameraStream || cameraPending) stopCamera();
  // Any join (a link opened in this tab, say) shows its progress on the scan screen.
  if (enteringCode()) leaveCode();
  scanningInGame = false; showScanBack();
  computerPeer = false;
  endSettingsConsent();
  desktopEvents.reset();desktopController="";
  statusUI.resetRefusals();
  endGameMode();
  terminalCode=null;hostPresent=null;latestState=null;waitingForController=true;surfaceNeedsView=true;resendAfterView=false;waitingStatus={code:"G1",extra:""};statusUI.setApproval(null);statusUI.setNotice(null);statusUI.show(null,"","host");statusUI.setMessage(null);updatePadStatus();
  connectionStarted=performance.now();statusUI.show(null);statusUI.details.add("Reading the join code.");
  // Joining is no time to point at SCAN QR.
  $("entry").classList.remove("scan-prompt");
  $("entry-title").textContent = pairingText("Connection", "Conexión");
  $("join-message").textContent = pairingText("Joining…", "Entrando…");
  $("join-message").classList.remove("error");
  if (TEST_HOOK) testError = null;
  try {
    let qr;
    try { qr = parseJoinURL(value); } catch { throw Object.assign(new Error("Invalid game code."), { code: "invalid_qr" }); }
    // A relay on another site is joined only when controller.plus lists it (a fresh list is
    // fetched at once, at most once a minute); this page's own site needs no list.
    if (qr.origin !== location.origin && new URL(qr.endpoint).pathname === RELAY_SOCKET_PATH && !(await sharedRelayDirectory().trust(qr.origin)))
      throw Object.assign(new Error("Invalid game code."), { code: "invalid_qr" });
    if(!storeRead("localStorage","tap-player-name"))await askName();
    let saved=null;try{saved=JSON.parse(storeRead("sessionStorage", "tap-seat:"+qr.room)||"null")}catch{}
    joinOrigin = { endpoint: qr.endpoint, relay: new URL(qr.endpoint).pathname === RELAY_SOCKET_PATH };
    feedbackPlayer?.dispose();
    session?.close();
    warnedFeedback.clear();feedbackWarningText = "";
    feedbackPlayer = new FeedbackPlayer({
      endpoint: qr.endpoint,
      scope: qr.room,
      visual: () => {
        $("status-line").animate(
          [{ opacity: 1 }, { opacity: 0.3 }, { opacity: 1 }],
          { duration: 140 },
        );
      },
      result: (result) => {
        if (TEST_HOOK) {
          const entry = testFeedback.findLast(x => x.id === result.id && !x.result);
          if (entry) { entry.result = testCopy(result); entry.output = testOutput(); }
        }
        sendControllerEvent("feedback-result", result);
      },
    });
    try { const prefs=JSON.parse(storeRead("localStorage","controller-plus-feedback")||"{}");for(const channel of ["sound","vibration"])if(typeof prefs[channel]==="boolean")feedbackPlayer.preferences[channel]=prefs[channel]; } catch {}
    feedbackPlayer.unlock();
    session = new Session({
      ...qr,
      pairingMethod,
      name: $("player-name").value || "Player",
      capabilities,
      resume: saved?.endpoint === qr.endpoint ? saved.resume : null,
      app: { platform: "web", version: SDK_VERSION },
    });
    session.network = networkType();
    const currentSession=session;attemptSession=currentSession;
    // A relay that is being updated is away for a few seconds. The first connection waits for it, as the phone
    // apps do: a try without an answer is repeated for 15 seconds. A refusal is final at once.
    let waitingForRelay=joinOrigin.relay;
    const giveUpAt=performance.now()+15000;
    // Usage counts: the join (and whether a scanned QR brought the phone here), then 2 minutes of
    // play every 2 minutes while this controller is connected.
    let playTimer = null;
    currentSession.on("welcome", () => {
      if (session !== currentSession) return;
      track("join", { method: pairingMethod === "qr" || pairingMethod === "camera" ? "qr" : pairingMethod || "link" });
      applyNetwork();
      clearInterval(playTimer);
      playTimer = setInterval(() => (session === currentSession && currentSession.ready ? track("play_minutes", { minutes: 2 }) : clearInterval(playTimer)), 120000);
    });
    const subscribe=(event,callback)=>currentSession.on(event,frame=>{if(session===currentSession)callback(frame)});
    // The room lives on another relay, which controller.plus lists: its sounds come from there.
    subscribe("relay-moved", ({ endpoint }) => { if (feedbackPlayer) feedbackPlayer.endpoint = endpoint; });
    let previousConnection="";
    subscribe("step", step => {
      connectionStep=({connecting:"Opening connection",open:"Connection open; asking to join",joined:"Connected",retry:"Waiting before trying again"})[step.step] || "Connecting";
      statusUI.details.add(`${connectionStep} · attempt ${step.attempt}${step.delayMs ? " · retry in " + step.delayMs + " ms" : ""}`,step.step==="retry"?"N3":"");
      if(!terminalCode&&["connecting","open","retry"].includes(step.step))statusUI.show(currentSession.established?"N3":"N6",attemptText(step.attempt, connectionStep, currentSession.metrics.label));
    });
    subscribe("approval", frame => { neutralize();waitingForController=true;waitingStatus={code:"J1",extra:""};statusUI.setApproval(frame.pairingCode);showWaitingStatus(); });
    subscribe("connection", (info) => {
      // A dropped link ends this connection's settings permission; the next welcome asks again.
      if(!["connected","degraded"].includes(info.state)){desktopEvents.reset();endSettingsConsent();}
      const attempt=currentSession.connectionAttempt || 1;
      if(info.state==="reconnecting"&&connectionStep==="Connected")connectionStep="Waiting before trying again";
      const text =
        info.state === "connected"
          ? pairingLabel(info.label) + " · " + info.pingLabel
          : info.state === "degraded"
            ? pairingText("Connection slow", "Conexión lenta")
            : info.state === "reconnecting"
              ? pairingText("Reconnecting · attempt ", "Reconectando · intento ") + attempt + " · " + pairingLabel(connectionStep).toLowerCase()
              : info.state === "moved"
                ? pairingText("Connected elsewhere", "Conectado en otro dispositivo")
                : pairingText("Connecting…", "Conectando…");
      setConnection(text, info.state !== "connected");
      const routeLabel=info.label || "Game server", key=info.state+":"+info.route;
      const detailKey=key+":"+info.pingLabel;
      if(detailKey!==previousConnection){statusUI.details.add(`${text} · ${routeLabel} · ${Math.round(performance.now()-connectionStarted)} ms since join started`,info.state==="reconnecting"?"N3":"");previousConnection=detailKey;}
      if (!terminalCode) {
        if (!navigator.onLine) statusUI.show("N1");
        else if (info.state === "reconnecting") statusUI.show("N3",attemptText(attempt, connectionStep, routeLabel));
        else if (info.state === "degraded" || info.state === "connected" && info.roundTripMs >= 120 && currentSession.slowPingReplies >= 2) statusUI.show("N4",`Ping ${info.pingLabel}.`);
        else if (info.state === "moved") {terminalCode="J6";statusUI.show("J6");}
        else if (info.state === "connected" && waitingForController) showWaitingStatus();
        else if (info.state === "connected") statusUI.show(null);
        else if (info.state === "disconnected" && waitingForRelay) statusUI.show("N6",attemptText(attempt, "Waiting before trying again", routeLabel));
        else if (info.state === "disconnected" && !currentSession.closed) statusUI.show("N2");
        else if (info.state === "connecting") statusUI.show("N6",attemptText(attempt, connectionStep, routeLabel));
      }
      // The pad's LCD is small: short route names there, full labels in connection info.
      const short = (info.label || "Link").toUpperCase(); // SAME WI-FI, DIRECT, VIA SERVER, PRO SERVER...
      updatePadStatus({ route: info.state === "connected" ? short + " · " + info.pingLabel : text, connected: info.state === "connected", ...linkStatus(info) });
      $("connection-details").textContent =
        (session?.playerId ? session.playerId.toUpperCase() + " · " : "") +
        ({ qr: "QR scan", code: "Typed code" }[info.pairing] || "Join link") +
        " · " +
        info.transport +
        " · " +
        "Ping " +
        info.pingLabel;
    });
    let welcomed = false;
    subscribe("welcome", (frame) => {
      desktopEvents.configure(frame.eventRate);
      terminalCode=null;computerPeer=!!frame.computer || frame.manifest?.policy?.desktopControl === true || frame.manifest?.game?.id === "Controller+.desktop";gameName=frame.computer?.name || frame.manifest?.game?.name || "Game";gameVersion=frame.manifest?.game?.version || "Not provided";
      playerNumber=/^p([1-9][0-9]*)$/.exec(currentSession.playerId || "")?.[1] || null;
      updatePadStatus({player:playerNumber});statusUI.details.add(frame.computer ? "Connected to the computer. Waiting for its controller." : "Joined the game. Waiting for its controller.");waitingForController=true;waitingStatus={code:frame.pending === true || frame.pending !== false && frame.pairingCode ? "J1":"G1",extra:""};showWaitingStatus();
      if (waitingStatus.code === "J1") statusUI.setApproval(frame.pairingCode);
      if (settingsConsent.begin(settingsPeer(qr.endpoint, qr.room), { canAsk: computerPeer && currentSession.settingsFrames }).needsConsent) askSettingsConsent();
      shareSettings();
      keepAwake();
      feedbackPlayer?.setActive(true);
      if (!testConnectionPaused) neutralize();
      remember();
      if (latestView && latestView.kind !== "waiting" && !keepScanScreen()) $("entry").hidden = true;
      if (!testConnectionPaused) viewKey = "";
      else resendAfterView = true;
      reportMotionState(true);
      reportedControlMode = null;
      reportControlMode(true);
      if(welcomed || frame.resumed || saved?.endpoint===qr.endpoint && saved?.resume)showWelcome();
      welcomed = true;
    });
    subscribe("path-check", info => {
      if (info.phase === "checking") statusUI.details.add("Trying a direct connection.");
      if (info.phase === "upgraded") statusUI.details.add(`Connection improved · ${currentSession.metrics.label} · ping ${currentSession.metrics.pingLabel}.`);
    });
    subscribe("state", (frame) => {
      const previousPlayers = latestState?.room?.players;
      latestState = frame;
      updateHostPresence(frame.room.host);
      if (previousPlayers && hostPresent !== false) {
        const before = new Map(previousPlayers.filter(p => p.id !== session.playerId).map(p => [p.id, p]));
        const after = new Map(frame.room.players.filter(p => p.id !== session.playerId).map(p => [p.id, p]));
        const changes = [];
        for (const [id, p] of after) if (p.connected !== false && (!before.has(id) || before.get(id).connected === false)) changes.push(playerName(p.name) + " joined.");
        for (const [id, p] of before) if (p.connected !== false && (!after.has(id) || after.get(id).connected === false)) changes.push(playerName(p.name) + " left.");
        // Who joined or left shows on the screen, except over the game's own lines (they matter
        // more there); it is always in Connection details.
        if (changes.length) { if (padStatus.lcd?.length) statusUI.details.add(changes.join(" ")); else statusUI.setMessage(changes.join(" ")); }
      }
      for(const p of frame.room.players)if(p.id!==session.playerId&&typeof p.name==="string")reportNames.add(p.name.slice(0,24));
      if (latestView?.kind === "surface") drawn?.state(frame.game);
      else if (latestView) updateView(latestView);
      const own = frame.room.players.find(p => p.id === session.playerId);
      gameName=frame.room.name || gameName;
      updatePadStatus({ name: own?.name || session.playerId,player:playerNumber });
    });
    subscribe("view", (frame) => renderView(frame.view));
    subscribe("surface-patch", patch => {
      if(latestView?.kind!=="surface"||drawn?.id!==patch.surface)return;
      if(drawn.patch(patch))applySurfacePatch(latestView.surface,patch);
    });
    // Only a computer that offered it (its welcome) and that the player allowed on this phone.
    subscribe("settings", (frame) => { if (!currentSession.settingsFrames) return; const set = settingsConsent.receive(frame.set); if (set) applySettings(set); });
    subscribe("feedback-catalog", (frame) =>
      feedbackPlayer.register(frame.entries),
    );
    subscribe("feedback", (frame) => {
      if (frame.mode !== "stop") warnGameFeedback(frame.mode === "rumble" ? ["rumble"] : ["rumble","sound"]);
      if (TEST_HOOK) {
        testFeedback.push({ sequence: ++testFeedbackSequence, receivedAt: Date.now(), id: frame.id || null, frame: testCopy(frame), result: null, output: testOutput() });
        if (testFeedback.length > 1000) testFeedback.shift();
      }
      feedbackPlayer.play(frame);
    });
    subscribe("haptic", frame => {
      warnGameFeedback(["rumble"]);
      feedbackPlayer.play({mode:"rumble",low:clamp(Number.isFinite(frame.intensity)?frame.intensity:.5,0,1),high:0,durationMs:120});
    });
    subscribe("disconnected", ({ reason, code } = {}) => {
      // Removed by the game: a reload must not bring this phone back.
      if (reason === "Removed") storeRemove("sessionStorage", LAST_JOIN);
      const closedCode = statusForClose(code, reason);
      if (!terminalCode && closedCode) { terminalCode=closedCode;statusUI.show(closedCode); }
      if (terminalCode) { storeRemove("sessionStorage", LAST_JOIN); storeRemove("sessionStorage", "tap-seat:" + qr.room); updatePadStatus(); }
      feedbackPlayer?.setActive(false);
      if (!testConnectionPaused) neutralize();
      setConnection(terminalCode ? terminalCode + pairingText(" · Not connected", " · Sin conexión")
        : pairingText("N3 · Reconnecting · attempt ", "N3 · Reconectando · intento ") + (currentSession.connectionAttempt || 1), true);
    });
    // A game that needs a newer controller says so (it applies to the installed apps; this page is
    // always the latest, so a reload is the update).
    subscribe("update-required", (frame) => {
      terminalCode="V1";statusUI.show("V1", typeof frame.minimum === "string" && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(frame.minimum) ? `This game needs Controller+ ${frame.minimum} or newer.` : "");
      currentSession.reconnect = false;
      storeRemove("sessionStorage", LAST_JOIN);
      storeRemove("sessionStorage", "tap-seat:" + qr.room);
      neutralize();
      $("join-message").classList.add("error");
      if (TEST_HOOK) testError = $("join-message").textContent;
    });
    subscribe("error", (frame) => {
      const code=frame.code?statusForError(frame.code):!navigator.onLine?"N1":currentSession.established?"N3":"N2";
      if(["S3","J2","J3","J4","J5","J6","J7","V1","N5","D6"].includes(code) || code === "C1" && !currentSession.established)terminalCode=code;
      if (frame.message && !["V1","J1"].includes(code)) statusUI.showRefusal(frame);
      else statusUI.show(code,code==="N3"?attemptText(currentSession.connectionAttempt || 1, "", currentSession.metrics.label):"");
      if (terminalCode) { currentSession.reconnect=false;storeRemove("sessionStorage", LAST_JOIN);storeRemove("sessionStorage", "tap-seat:" + qr.room);updatePadStatus(); }
      // The seat or the room is gone (or this phone was removed): a reload shows the join form.
      if (["invalid_resume", "room_expired", "unauthorized", "kicked", "room_full"].includes(frame.code)) storeRemove("sessionStorage", LAST_JOIN);
      if (TEST_HOOK) testError = frame.message;
      if (frame.code === "invalid_resume") {
        storeRemove("sessionStorage", "tap-seat:" + qr.room);
        if (TEST_HOOK) testError = $("join-message").textContent;
      }
    });
    for (let tries = 0; ; tries++) {
      try { await currentSession.connect(); waitingForRelay=false; break; } catch (error) {
        const pause = Math.min(5000, 400 * 1.5 ** tries) * (0.5 + Math.random() / 2);
        waitingForRelay = waitingForRelay && !error.code && !currentSession.finalError && performance.now() + pause < giveUpAt;
        if (!waitingForRelay || session !== currentSession) throw error;
        await new Promise(resolve => setTimeout(resolve, pause));
        if (session !== currentSession) return;
      }
    }
    if(session!==currentSession)return;
    // The invitation leaves the address bar (no sharing it by accident) but stays in this tab, so
    // a reload (browsers reload background tabs) brings the phone back to its seat.
    history.replaceState(null, "", pageAddress());
    // After a move, a reload goes straight to the relay that holds the room.
    storeWrite("sessionStorage", LAST_JOIN, JSON.stringify({ url: movedLink(value, qr.endpoint, currentSession.endpoint), method: pairingMethod, at: Date.now() }));
    stopCamera();
    storeWrite("localStorage", "tap-player-name", $("player-name").value);
  } catch (error) {
    if(attemptSession&&session!==attemptSession)return;
    if(error.code==="invalid_resume"&&!resumeRetried){statusUI.details.add("The saved seat expired. Joining once with the current code.","S3");return join(value,pairingMethod,true);}
    const code=error.code?statusForError(error.code):!navigator.onLine?"N1":"N2";
    if(!terminalCode) {
      if(error.code && !["V1","J1"].includes(code))statusUI.showRefusal(error);
      else statusUI.show(code);
    }
    entryStatus(statusUI.current);
    $("join-message").classList.add("error");
    if (TEST_HOOK) testError = $("join-message").textContent;
    setConnection("Not connected", true);
  } finally {
    joining = false;
    showEntryPractice();
    resetReminder();
  }
}
// This page's address without an invitation. controller.plus hands a computer's link to the controller
// at /j?browser#…; once joined or left it takes the controller's own address, /join, so a reload brings
// the controller back rather than the join screen.
function pageAddress() {
  return (location.pathname === "/j" ? "/join" : location.pathname) + (TEST_HOOK ? "?test" : "");
}
// A scanned QR, a typed code's link or a link given to the page: what this page can join it with
// (join-code.mjs pageJoinLink), so a code joins exactly as the QR it names would. A computer's
// controller.plus link (/j#…&local=…) joins as its local link. replace: the page's own address
// opens another page in its place, so Back does not land on a page that leaves again.
function joinLink(link, method = "link", { replace = false } = {}) {
  stopPractice();
  const target = pageJoinLink(link);
  if (target.open) { if (replace) location.replace(target.open); else location.assign(target.open); return; }
  $("join-link").value = target.join;
  return join(target.join, method);
}
$("join-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const link = $("join-link").value.trim();
  if (link) joinLink(link);
});
$("player-name").value = storeRead("localStorage", "tap-player-name") || "Player";
$("player-name").addEventListener("change",e=>rememberName(e.target.value));
function showWelcome() {
  statusUI.setMessage(pairingText("Welcome back, ", "Hola de nuevo, ") + playerName(session?.name || $("player-name").value));
}
function stopCamera() {
  ++cameraRequest;
  cameraPending = false;
  cancelAnimationFrame(scanFrame);
  cameraStream?.getTracks().forEach((t) => t.stop());
  cameraStream = null;
  $("camera").srcObject = null;
  $("camera-area").hidden = true;
  scanKey("SCAN QR", "Scan QR code");
  resetReminder();
}
// SCAN QR's printed word follows the camera: CANCEL while the browser asks, STOP while it films.
function scanKey(word, spoken) {
  $("scan-word").textContent = pairingLabel(word);
  $("open-camera").setAttribute("aria-label", pairingLabel(spoken));
  $("entry").classList.toggle("camera-on", word !== "SCAN QR");
}
async function scan() {
  if (!practice.active) stopPractice();
  if (cameraPending || cameraStream) {
    stopCamera();
    return;
  }
  // The camera shows on the scan screen, never behind the code entry.
  if (enteringCode()) leaveCode();
  if (!navigator.mediaDevices?.getUserMedia) {
    statusUI.show("S4");
    $("camera-note").textContent =
      "Use your phone’s normal camera to open the game QR. No camera? Press ENTER CODE.";
    return;
  }
  const request = ++cameraRequest;
  cameraPending = true;
  scanKey("CANCEL", "Cancel");
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });
    if (request !== cameraRequest) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    cameraPending = false;
    cameraStream = stream;
    if (["S1", "S4"].includes(statusUI.current?.code)) statusUI.show(null);
    $("camera-area").hidden = false;
    scanKey("STOP", "Stop camera");
    const video = $("camera");
    video.srcObject = cameraStream;
    await video.play();
    if (request !== cameraRequest) return;
    const canvas = $("scan-canvas"),
      ctx = canvas.getContext("2d", { willReadFrequently: true });
    let lastScan = 0;
    async function frame(time) {
      if (request !== cameraRequest) return;
      if (time - lastScan < 100) {
        scanFrame = requestAnimationFrame(frame);
        return;
      }
      lastScan = time;
      if (video.readyState >= 2) {
        canvas.width = Math.min(960, video.videoWidth);
        canvas.height = Math.round(
          (video.videoHeight * canvas.width) / video.videoWidth,
        );
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const found = globalThis.jsQR?.(image.data, image.width, image.height, {
          inversionAttempts: "dontInvert",
        });
        if (found) {
          try {
            parseJoinURL(found.data);
            stopPractice();
            const url=new URL(localLink(found.data)??found.data),fields=new URLSearchParams(url.hash.slice(1));
            // A code seen earlier that was not a Controller+ code no longer applies to this one. Cleared
            // first: clearing a status writes the LCD heading back, and the heading is this code's name.
            if(statusUI.current?.code==="S2")statusUI.show(null);
            $("entry").classList.remove("scan-prompt");
            $("entry-title").textContent=fields.get("name")||fields.get("title")||url.hostname;
            const recognizedStream=cameraStream;
            await new Promise(resolve=>setTimeout(resolve,700));
            if(cameraStream!==recognizedStream)return;
            stopCamera();
            await joinLink(found.data, "qr");
            return;
          } catch { statusUI.show("S2"); }
        }
      }
      scanFrame = requestAnimationFrame(frame);
    }
    scanFrame = requestAnimationFrame(frame);
  } catch (error) {
    if (request !== cameraRequest) return;
    stopCamera();
    statusUI.show(error.name==="NotAllowedError"||error.name==="SecurityError"?"S1":"S4");
    $("camera-note").textContent =
      "Camera access was not available. Use your phone’s camera, or press ENTER CODE.";
  }
}
$("open-camera").addEventListener("click", scan);
// ENTER CODE: the LCD takes the six characters a Controller+ computer shows under its QR code
// (join-code.mjs). JOIN asks controller.plus for that computer's link and joins with it exactly as
// with its scanned QR; BACK returns to the scan screen. The code itself is never stored, and the
// usage count carries only the answer.
const codeInput = $("code-input"), codeCells = [...document.querySelectorAll(".code-cell")];
let codeLookup = null;
function showTypedCode() {
  const value = typedCode(codeInput.value);
  if (codeInput.value !== value) codeInput.value = value;
  codeCells.forEach((cell, i) => {
    cell.textContent = value[i] || "";
    cell.classList.toggle("filled", i < value.length);
    cell.classList.toggle("cursor", i === value.length);
  });
  $("code-join").disabled = value.length !== CODE_LENGTH || !!codeLookup;
}
function codeMessage(text = "", error = false) {
  $("code-message").textContent = text;
  $("code-message").classList.toggle("error", error);
}
const enteringCode = () => $("entry").classList.contains("entering-code");
// Enter code opened from the menu: its BACK goes one step back, to that menu row.
let codeFromMenu = false;
function enterCode() {
  if (!practice.active) stopPractice();
  codeFromMenu = false;
  stopCamera();
  $("entry").classList.add("entering-code");
  showTypedCode();
  codeInput.focus({ preventScroll: true });
}
function leaveCode() {
  // BACK cancels a lookup in flight: its answer is dropped when it arrives, so a new entry needs
  // its own six characters and JOIN (independent review of 0.10.0, P2-01).
  codeLookup = null;
  $("entry").classList.remove("entering-code");
  resetReminder();
  codeInput.blur();
  codeMessage();
  codeFromMenu = false;
}
$("enter-code-key").addEventListener("click", enterCode);
$("code-back").addEventListener("click", () => {
  const backToMenu = codeFromMenu && !session;
  leaveCode();
  if (backToMenu) {
    if (practice.active) $("entry").hidden = true;
    openMenu("Enter code");
  }
});
codeInput.addEventListener("input", () => { if (!codeLookup) codeMessage(); showTypedCode(); });
$("code-entry").addEventListener("submit", async (event) => {
  event.preventDefault();
  const code = typedCode(codeInput.value);
  if (code.length !== CODE_LENGTH || codeLookup) return;
  codeMessage(JOIN_CODE_TEXT.checking);
  const lookup = (codeLookup = lookupJoinCode(code));
  showTypedCode();
  const found = await lookup;
  // Cancelled by BACK, or replaced by a newer attempt, while it was asked: drop the answer.
  if (codeLookup !== lookup) return;
  codeLookup = null;
  showTypedCode();
  // A link that is no Controller+ join link is an answer this page cannot use, as in the apps.
  let result = found.result;
  if (result === "ok") { try { parseJoinURL(found.link); } catch { result = "error"; } }
  // Counted as ok, miss or limited only, never with the code.
  if (["ok", "miss", "limited"].includes(result)) track("join_code", { result });
  if (!enteringCode()) return;
  // Not found, too many tries, no internet or no usable answer: the code stays, ready to be corrected.
  if (result !== "ok") { codeMessage(JOIN_CODE_TEXT[result], true); codeInput.focus({ preventScroll: true }); return; }
  codeInput.value = "";
  leaveCode();
  await joinLink(found.link, "code");
});
const entryPractice = $("entry-practice"), entryExtras = entryPractice.parentElement;
practiceButton(pressPractice, entryPractice);
if (practiceEnabled) new ResizeObserver(() => fitPracticeLabel(entryPractice)).observe(entryPractice);
document.querySelector("h1.practice-words").textContent = pairingLabel("NO COMPUTER HERE?");
document.querySelector("p.practice-words").textContent = pairingLabel("PRESS PRACTICE");
const resetReminder = practiceEnabled ? practiceReminder(
  () => canPractice() && !document.hidden && !document.querySelector("dialog[open]") &&
    (preview || $("entry").matches(".scan-prompt:not([hidden],.camera-on,.entering-code)")),
  value => {
    practiceHint = value;
    $("entry").classList.toggle("practice-hint", value);
    if (preview) updatePadStatus();
    else placeScanPointer();
  }) : () => {};
resetReminder();
$("options").addEventListener("close", resetReminder);
$("connection-sheet").addEventListener("close", resetReminder);
$("entry-menu").textContent = pairingLabel("MENU");
$("entry-menu").onclick = () => { pressFeedback.press("small"); openMenu(); };
showEntryPractice();
$("entry-remote").onclick = () => {
  stopCamera();
  setControlMode("remote");
  preview = canPractice();
  $("entry").hidden = true;
  if (!session) {
    statusUI.setMessage(null); statusUI.show(null); statusUI.setNotice(null);
    updatePadStatus({ name: $("player-name").value.trim() || "PLAYER", player: null, route: "", connected: false, hint: "", link: "off", code: "" });
  }
  showGamepad();
};
$("scan-button").addEventListener("click", () => {
  neutralize();
  $("options").close();
  scanningInGame = !!session || practice.active; showScanBack();
  $("entry").hidden = false;
  scan();
});
$("entry-back").addEventListener("click", () => {
  stopCamera();
  scanningInGame = false; showScanBack();
  // What the camera or a wrong code had to say does not follow the player into the game.
  if (["S1", "S2", "S4"].includes(statusUI.current?.code)) { if (waitingForController) showWaitingStatus(); else statusUI.show(null); }
  $("entry").hidden = true;
});
// MENU and DISCONNECT change the screen as the finger lifts. The rest of that tap presses nothing on the new one.
const screenChanges = dropLateClicks(document);
// MENU opens the first page; BACK from a row's own screen (Enter code) reopens it on that row.
function openMenu(at) {
  screenChanges();
  surface?.setPaused(true);
  remote?.setPaused(true);
  neutralize();
  showTilt();
  $("leave-room").hidden = !session;
  $("leave-room").nextElementSibling.hidden = !session;
  $("options").showModal();
  openConsole(at);
  applyTurn();
}
$("settings-button").addEventListener("click", () => openMenu());
$("close-options").addEventListener("click", () => $("options").close());
for (const id of ["game-origin-leave", "leave-room"]) $(id).insertAdjacentHTML("afterbegin", leaveMarkSVG(true));
$("game-origin-leave").addEventListener("click", () => { pressFeedback.press("small"); leaveRoom(); });
$("mode-select").value = controlMode;
$("mode-button").textContent = { gamepad: "Gamepad", wheel: "Wheel", flight: "Flight", remote: "Remote" }[controlMode];
$("mode-select").addEventListener("change", (e) => setControlMode(e.target.value));
// The settings a computer can show and set (the owner configures each phone from the desktop
// app): the panel's own choices, by id. Selects list their options; checkboxes are on or off.
const SETTING_CONTROLS = [
  ["mode", "mode-select", "Mode"], ["layout", "layout-style", "Layout"], ["finish", "skin-select", "Finish"],
  ["hand", "remote-hand", "Hand"], ["buttons", "remote-buttons", "Remote buttons"], ["stick", "remote-stick", "Stick"],
  ["effects", "animation-toggle", "Effects"], ["triggers", "trigger-style", "Triggers"], ["labels", "label-select", "Button letters"],
  ["button-sound", "press-sound", "Button sound"], ["button-haptics", "press-haptics", "Button haptics"],
  ["game-rumble", "vibration-toggle", "Game rumble"], ["game-sounds", "sound-toggle", "Game sounds"],
];
function syncRemoteSettings() {
  $("remote-hand").value=storeRead("localStorage","controller-remote-hand") || latestView?.hand || "right";
  $("remote-buttons").value=(storeRead("localStorage","controller-remote-buttons") || latestView?.kind==="remote"&&latestView.buttons.length || 2)==1?"one":"two";
  $("remote-stick").value=storeRead("localStorage","controller-remote-stick") || (latestView?.kind==="remote"&&latestView.stick?"on":"off");
}
syncRemoteSettings();
for(const [id,key] of [["remote-hand","hand"],["remote-buttons","buttons"],["remote-stick","stick"]])$(id).addEventListener("change",e=>{
  storeWrite("localStorage","controller-remote-"+key,key==="buttons"?e.target.value==="one"?"1":"2":e.target.value);
  neutralize();remote?.refresh();
  if(key === 'hand') reportControlMode();
});
const feelIds = {gasStays:"gas",relative:"stick-origin",tick:"stick-tick",analog:"trigger-drag",half:"wheel-turn",zone:"dead-zone",flightRange:"sensitivity",trigger:"flight-trigger",invert:"pitch",smoothing:"smoothing"};
function feelRows(update) {
  const rows=[];
  const setting=(key,title,values,labels,help)=>{
    const id=feelIds[key];
    const code=v=>key==="relative" ? (v?"relative":"fixed") : key==="invert" ? (v?"inverted":"normal") : key==="gasStays" ? (v?"stays":"springs") :
      values.length===2 ? (v?"on":"off") : String(key==="half"?v*2:v);
    const row={id,title,help,value:code(feel[key]),options:values.map((v,i)=>[code(v),labels[i]])};
    rows.push(row);
    if(update && Object.hasOwn(update,id)){
      const value=values.find(v=>code(v)===update[id]);
      if(value===undefined || value===feel[key])return;
      feel[key]=value;
      storeWrite("localStorage","controller-feel-"+key,String(value));
      surface?.configure(feel);
    }
  };
  if(controlMode==="gamepad"){
    setting("relative","Left stick",[0,1],["Fixed","Relative"],"Start near center to move from where your thumb lands.");
    setting("tick","Center tick",[0,1],["Off","On"],"Feel a tap when you move a stick back to center.");
    setting("analog","Trigger drag",[0,1],["Off","On"],"Hold L2 or R2 and slide down to ease off.");
  }
  if(controlMode==="wheel")setting("gasStays","Gas pedal",[1,0],["Stays","Returns"],"Stays: it holds where you leave it, so your right thumb is free. Returns: it goes back to zero when you let go, and the buttons move to your left thumb.");
  if(controlMode==="wheel" || controlMode==="gamepad" && tilt){
    setting("half","Wheel turn",[30,45,67.5,90],["60°","90°","135°","180°"],"Total travel from full left to full right.");
    setting("zone","Dead zone",[0,.02,.05,.08],["Off","2%","5%","8%"],"Ignore tiny turns near straight ahead.");
  }
  if(controlMode==="flight"){
    setting("invert","Pitch",[0,1],["Normal","Inverted"],"Swap climbing and diving.");
    setting("flightRange","Sensitivity",[60,40,25],["Low","Normal","High"],"How far to tilt for a full turn.");
    setting("trigger","Throttle R2",[0,1],["Off","On"],"Also send throttle on the right trigger.");
  }
  if(controlMode==="wheel"||controlMode==="flight")setting("smoothing","Smoothing",[0,1,2,3],["Off","Light","Normal","Strong"],"Steady small turns. More smoothing adds delay.");
  return rows;
}
function settingRows() {
  return SETTING_CONTROLS.flatMap(([id, control, title]) => {
    const el = $(control);
    if (!el) return [];
    if (el.type === "checkbox") return [{ id, title, value: el.checked ? "on" : "off", options: [["on", "On"], ["off", "Off"]] }];
    // A row's option names drop the hints after " · ", except a finish keeps what tells two
    // finishes apart ("Classic, two sticks") and drops only "included" or "Pro preview".
    const name = (o) => id === "finish" ? o.textContent.replace(/ · (included|Pro preview)$/, "").replace(" · ", ", ") : o.textContent.split(" · ")[0];
    // "Your own" stays on this controller: a computer is told the nearest built-in layout, and one
    // that knows parts reads the three part rows after it.
    if (id === "layout") return [{ id, title, value: el.value === "parts" ? nearestLayout(effectiveParts()) : el.value, options: [...el.options].filter(o => o.value !== "parts").map((o) => [o.value, name(o)]) }, ...partRows(effectiveParts())];
    return [{ id, title, value: el.value, options: [...el.options].map((o) => [o.value, name(o)]), ...(id==="finish"?{looks:looks.saved}:{}) }];
  }).flatMap(row=>row.id==="finish"?[row,...mixRows(looks.look)]:[row]).concat(feelRows());
}
/** A part row changed: the combination becomes the player's own, starting from what is shown. */
function chooseParts(change) {
  const next = normalizeParts({ ...effectiveParts(), ...change });
  if (!next) return;
  const named = namedLayout(next);
  layoutStyle = named || "parts";
  if (!named) { ownParts = next; storeWrite("localStorage", "controller-parts", JSON.stringify(next)); }
  storeWrite("localStorage", "controller-layout", layoutStyle);
  $("layout-style").value = layoutStyle;
  neutralize();
  if (!$("pad").hidden) renderPad();
}
let settingsTimer = 0;
function reportSettings() { clearTimeout(settingsTimer); settingsTimer = setTimeout(shareSettings, 80); }
// A computer sees these rows only once the player allowed it here; until then it is told nothing.
function shareSettings() { if (session && settingsConsent.allowed) session.reportSettings(settingRows()); }
function askSettingsConsent() {
  $("consent-origin").textContent = connectionHost(joinOrigin.endpoint);
  if (!$("settings-consent").open) $("settings-consent").showModal();
}
function endSettingsConsent() { settingsConsent.end(); if ($("settings-consent").open) $("settings-consent").close(); }
$("consent-allow").addEventListener("click", () => { $("settings-consent").close(); const held = settingsConsent.allow(); shareSettings(); if (held) applySettings(held); });
$("consent-deny").addEventListener("click", () => { $("settings-consent").close(); settingsConsent.deny(); });
function applySettings(set) {
  if (!set || typeof set !== "object") return;
  const changes=Object.fromEntries(Object.entries(set).filter(([id,value])=>(id==="finish"||PARTS.some(p=>id==="look-"+p))&&settingAllows(settingRows().find(r=>r.id===id),value)));
  if(changes.finish==="classic_dual"){layoutStyle="full";$("layout-style").value="full";storeWrite("localStorage","controller-layout","full");}
  if(Object.keys(changes).length)looks.set(changes);
  if(changes.finish==="classic_dual"&&!$("pad").hidden)renderPad();
  if(set["look-surprise"]==="random")looks.surprise();
  if(set["look-save"]==="save")openLookSave();
  for (const [id, control] of SETTING_CONTROLS) {
    if(id==="finish")continue;
    const el = $(control), value = set[id];
    if (!el || !Object.hasOwn(set, id) || typeof value !== "string") continue;
    if (el.type === "checkbox") { if (value !== "on" && value !== "off") continue; el.checked = value === "on"; }
    else if ([...el.options].some((o) => o.value === value)) el.value = value;
    else continue;
    el.dispatchEvent(new Event("change"));
  }
  const sides = Object.fromEntries([["part-left", "left"], ["part-right", "right"], ["part-shoulders", "shoulders"]].filter(([id]) => typeof set[id] === "string" && settingRows().find(r => r.id === id)?.options.some(o => o[0] === set[id])).map(([id, key]) => [key, set[id]]));
  if (Object.keys(sides).length) chooseParts(sides);
  feelRows(set);
  reportSettings();
}
for (const [, control] of SETTING_CONTROLS) $(control)?.addEventListener("change", reportSettings);
$("mode-button").addEventListener("click", () => {
  const order = ["gamepad", "wheel", "flight", "remote"], next = $("mode-button").dataset.next;
  delete $("mode-button").dataset.next;
  setControlMode(next && next !== controlMode ? next : order[(order.indexOf(controlMode) + 1) % order.length]);
});
$("skin-select").addEventListener("change", (e) => {
  if(e.target.value!=="mix"){const chosen=e.target.value;if(chosen==="classic_dual"){layoutStyle="full";$("layout-style").value="full";storeWrite("localStorage","controller-layout","full");}looks.set({finish:chosen});if(!$("pad").hidden)renderPad();}
});
$("trigger-style").value = storeRead("localStorage", "controller-triggers") === "stacked" ? "stacked" : "inner";
$("trigger-style").addEventListener("change", e => {
  storeWrite("localStorage", "controller-triggers", e.target.value);
  neutralize(); if(!$("pad").hidden)renderPad();
});
$("layout-style").append(new Option("Your own", "parts"));
$("layout-style").value = layoutStyle;
$("layout-style").addEventListener("change", (e) => {
  layoutStyle = LAYOUT_STYLES.includes(e.target.value) ? e.target.value : "auto";
  storeWrite("localStorage", "controller-layout", layoutStyle);
  neutralize();
  if(!$("pad").hidden)renderPad();
});
$("press-sound").value = pressFeedback.sound;
$("press-sound").addEventListener("change", (e) => { pressFeedback.unlock(); pressFeedback.sound = e.target.value; pressFeedback.press("button"); });
$("press-haptics").value = String(pressFeedback.haptics);
$("press-haptics").addEventListener("change", (e) => { pressFeedback.haptics = e.target.value; pressFeedback.press("button"); });
// Browsers that cannot vibrate (Safari on iPhone) do not offer button haptics.
$("press-haptics-row").hidden = $("press-haptics-hint").hidden = !pressFeedback.canVibrate;
$("animation-toggle").checked = animation;
$("animation-toggle").addEventListener("change", (e) => {
  animation = e.target.checked;surface?.setTheme(mixTheme(looks.look),animation);drawn?.setTheme(mixTheme(looks.look),animation);remote?.setTheme(mixTheme(looks.look),animation);
  storeWrite("localStorage", "controller-animation", String(animation));
  if(!$("pad").hidden)renderPad();
});
function leaveRoom() {
  neutralize();
  hideGameMenu();
  // Only an explicit exit expresses intent. Socket loss, a reload and changing tabs keep the seat.
  // Send before closing the socket. The host may choose to release this player's seat.
  if (session?.ready && session.role === "player" && !computerPeer && !latestView?.desktop && latestView?.kind !== "desktop") {
    try { session.event("controller-leave"); } catch { /* a failed link must never prevent leaving */ }
  }
  if (session) storeRemove("sessionStorage", "tap-seat:" + session.room);
  storeRemove("sessionStorage", LAST_JOIN);
  feedbackPlayer?.dispose();
  feedbackPlayer = null;
  const previous = session;
  session = null;
  showEntryPractice();
  resetReminder();
  previous?.close();
  endSettingsConsent();
  $("game-origin").hidden = true;
  testConnectionPaused = false;
  $("options").close();
  $("connection-sheet").close();
  endGameMode();
  $("entry").hidden = false;
  hostPresent = null;
  latestState = latestView = null; waitingForController=false;resendAfterView=false;viewKey = ""; shownHint = null;
  statusUI.setMessage(null);statusUI.show(null,"","host");
  updatePadStatus({ route: "NOT CONNECTED", connected: false, hint: "", link: "off", quality: 0 });
  setConnection("Not connected");
  terminalCode=null;statusUI.show(null);statusUI.setNotice(null);hideRemote();gameName="Not connected";playerNumber=null;setPlayerGlow(null);
  hideSurface();hideDrawn();
  $("pad").hidden = true;$("private-view").hidden = true;
  document.documentElement.classList.remove("playing-pad");
  $("join-link").value = "";statusUI.setApproval(null);statusUI.setMessage("Disconnected. Scan a game QR to play again.", 7000);
  history.replaceState(null, "", pageAddress());
  wakeLock?.release().catch(() => {});
  applyTurn(false);
}
$("leave-room").addEventListener("click", leaveRoom);
$("desktop-button").addEventListener("click", () => {
  neutralize();
  sendControllerEvent("desktop-mode", { enabled: true });
  $("options").close();
  setStatus("Approve mouse and keyboard access on your computer.");
  statusUI.show("D5");
});
// One tilt switch for every mode: the gamepad tilts its left stick; the wheel and the flight
// stick have their own sensor path.
const hardwareTilt = () => (["wheel", "flight"].includes(controlMode) && surface ? surface : null);
const tiltOn = () => controlMode === "remote" ? !!remote?.enabled : hardwareTilt()?.state.tilt ?? tilt;
const motionAvailable = () => globalThis.isSecureContext !== false && !!(globalThis.DeviceMotionEvent || globalThis.DeviceOrientationEvent);
let motionPermission = typeof globalThis.DeviceOrientationEvent?.requestPermission === "function" || typeof globalThis.DeviceMotionEvent?.requestPermission === "function" ? "needs-permission" : null;
let motionReceiving=false,motionWatchdog=0,lastMotionSent="",lastPoseAt=-Infinity, gravitySign=0;
function publishMotion(motion,force=false) {
  const key=JSON.stringify(motion);if(force||key!==lastMotionSent){lastMotionSent=key;session?.reportMotion?.(motion);}
}
function reportMotionState(force=false) {
  publishMotion(controlMode === "remote" && remote ? remote.motion : hardwareTilt()?.motion || {tilt:!motionAvailable()?"unavailable":tilt?"on":motionPermission||"off",receiving:tilt&&motionReceiving&&!document.hidden},force);
}
function hardwareMotionChanged(motion) { if(["wheel","flight"].includes(controlMode))publishMotion(motion);showTilt(); }
function motionSample() {
  motionReceiving=true;clearTimeout(motionWatchdog);reportMotionState();
  motionWatchdog=setTimeout(losePadTilt,1200);
}
function losePadTilt() {
  clearTimeout(motionWatchdog); tiltValue=0;
  const was = motionReceiving;
  motionReceiving = false;
  if (was && controlMode==="gamepad") {
    input.axes[0]=0; delete input.motion; sendInput(true);
  }
  reportMotionState();
}
function showTilt() {
  $("motion-button").textContent = controlMode==="remote" ? tiltOn()?"Turn motion off":"Enable motion" : tiltOn() ? "Turn tilt off" : "Turn tilt on";
  menuConsole?.refresh();
}
$("motion-button").addEventListener("click", async () => {
  if(controlMode==="remote") { await remote?.toggleMotion({ enabled: !remote.enabled }); return showTilt(); }
  const hardware = hardwareTilt();
  if (hardware) {
    if (hardware.state.tilt) hardware.disableTilt();
    else {
      await hardware.enableTilt();
      if (!hardware.state.tilt) setStatus("Motion permission was not granted. Touch controls still work.");
    }
    return showTilt();
  }
  try {
    if(!motionAvailable()) { reportMotionState(); return showTilt(); }
    if(!tilt){
      for(const api of [globalThis.DeviceOrientationEvent,globalThis.DeviceMotionEvent])if(typeof api?.requestPermission==="function"&&(await api.requestPermission())!=="granted")throw new Error();
      motionPermission=null;
    }
    tilt=!tilt;onMotionChoice(tilt);motionReceiving=false;clearTimeout(motionWatchdog);
    tiltValue = 0; gravitySign=0; lastPoseAt=-Infinity;
    if(!tilt){input.axes[0]=0;delete input.motion;sendInput(true);}
  } catch {
    tilt=false;motionReceiving=false;motionPermission="denied";
    setStatus("Motion permission was not granted. Touch controls still work.");
  }
  reportMotionState();showTilt();
});
window.addEventListener("deviceorientation", (event) => {
  if (
    !tilt ||
    controlMode !== "gamepad" ||
    document.hidden ||
    !$("entry").hidden ||
    $("options").open ||
    $("connection-sheet").open ||
    ![event.beta,event.gamma].every(Number.isFinite)
  )
    return;
  lastPoseAt=performance.now();
  const g = gravityFromOrientation(event.beta,event.gamma);
  if (!usableGravity(g)) return losePadTilt();
  motionSample();
  tiltValue = padTilt(g,Number(screen.orientation?.angle ?? globalThis.orientation ?? 0)+turn,feel);
  input.axes[0] = tiltValue;
  sendInput(false,{at:inputTime(event)});
});
window.addEventListener("devicemotion", (event) => {
  if (controlMode !== "gamepad" || !tilt || document.hidden || !$("entry").hidden || $("options").open || $("connection-sheet").open)
    return;
  const a = event.accelerationIncludingGravity,
    r = event.rotationRate;
  if (a && [a.x,a.y,a.z].every(Number.isFinite) && performance.now()-lastPoseAt > 500) {
    if (!usableGravity(a)) return losePadTilt();
    const rotation=Number(screen.orientation?.angle ?? globalThis.orientation ?? 0)+turn;
    const up=(90-rotation)*Math.PI/180;
    if (!gravitySign) gravitySign=a.x*Math.cos(up)+a.y*Math.sin(up)>=0?-1:1;
    const g={x:gravitySign*a.x,y:gravitySign*a.y,z:gravitySign*a.z};
    tiltValue=padTilt(g,rotation,feel);
    input.axes[0]=tiltValue;
    motionSample();
    if (!r) sendInput(false,{at:inputTime(event)});
  }
  if (a && r && [a.x,a.y,a.z,r.alpha,r.beta,r.gamma].some(Number.isFinite)) {
    if (!motionReceiving) return;
    input.motion = {
      accel: [a.x || 0, a.y || 0, a.z || 0],
      gyro: [
        ((r.alpha || 0) * Math.PI) / 180,
        ((r.beta || 0) * Math.PI) / 180,
        ((r.gamma || 0) * Math.PI) / 180,
      ],
    };
    sendInput(false,{at:inputTime(event)});
  }
});
document.addEventListener("visibilitychange",()=>{if(document.hidden){motionReceiving=false;clearTimeout(motionWatchdog);}applyTurn();reportMotionState();});
const keys = {
  ArrowUp: 12,
  ArrowDown: 13,
  ArrowLeft: 14,
  ArrowRight: 15,
  Space: 0,
  ShiftLeft: 1,
  KeyX: 2,
  KeyY: 3,
};
window.addEventListener("keydown", (event) => {
  // Typing fields keep their keys. A focused pad control handles Space/Enter itself; any other
  // focused button keeps Space/Enter for its own click, but every other key still plays.
  const ownKey = event.code === "Space" || event.code === "Enter";
  if (event.target.matches("input,textarea,select") || (ownKey && event.target.matches("button:not(.pad-control),.practice-action")) || !$("entry").hidden || $("options").open || $("connection-sheet").open || !practice.active && latestView?.kind !== "gamepad")
    return;
  if (keys[event.code] !== undefined) {
    event.preventDefault();
    // A key still down from before a menu came or went repeats: that is no press.
    if (event.repeat) return;
    if (gameMenu) return gameMenu.key(keys[event.code], true, inputTime(event));
    if (controlMode === "gamepad" && gamepad) return gamepad.key(BUTTONS[keys[event.code]], true, event.code, inputTime(event));
    input.buttons[keys[event.code]] = 1;
    sendInput();
  }
});
window.addEventListener("keyup", (event) => {
  if (keys[event.code] !== undefined) {
    if (gameMenu) return gameMenu.key(keys[event.code], false, inputTime(event));
    if (controlMode === "gamepad" && gamepad) return gamepad.key(BUTTONS[keys[event.code]], false, event.code, inputTime(event));
    input.buttons[keys[event.code]] = 0;
    sendInput();
  }
});
window.addEventListener("blur", neutralize);
window.addEventListener("pagehide", event => {
  // The page's usual flush can run before this last round ends. A cached page can resume.
  if (!event.persisted && (practice.active || practice.pending)) { stopPractice(); flush(); }
  neutralize();
  stopCamera();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    neutralize();
    stopCamera();
  }
});
let physicalActive = false, menuButtons = new Set(); // menuButtons: still down on a paired gamepad since a menu closed
function pairedInput() {
  const pad = [...browserGamepads()].find(pad => pad && pad.connected !== false);
  return pad ? fromGamepad(pad) : null;
}
setInterval(() => {
  if (
    !session ||
    session.socket?.readyState !== 1 ||
    document.hidden ||
    !$("entry").hidden ||
    $("options").open
    || $("connection-sheet").open
  )
    return;
  if (gameMenu) gameMenu.paired(pairedInput());
  // Physical input is mirrored by the drawn controls; active touch/keyboard input wins.
  else if (!gamepad?.active && controlMode === "gamepad" && latestView?.kind === "gamepad") {
    const p = pairedInput();
    if (p) {
      for (const i of menuButtons) if (p.buttons[i]) p.buttons[i] = 0; else menuButtons.delete(i);
      input.axes = p.axes;
      input.buttons = p.buttons;
      physicalActive = true;
    } else if (physicalActive) {
      physicalActive = false; neutralize();
    }
  }
  // Unchanged input sends nothing; the session's pacer refreshes held buttons by itself.
  sendInput();
}, 33);
window.addEventListener("resize", () => applyTurn());
// The page's own address may carry a computer's controller.plus link (a phone without the app sent
// here from its join screen): it joins as the local link it stands for, like a scanned one.
if (location.hash) {
  $("join-link").value = location.href;
  joinLink(location.href, /[#&]via=qr(?:&|$)/.test(location.hash) ? "qr" : "link", { replace: true });
} else if (new URLSearchParams(location.search).get("qr")) {
  $("join-link").value = new URLSearchParams(location.search).get("qr");
} else {
  // A reload of a joined controller: take the same seat again (its resume ticket is kept too).
  let last = null;
  try { last = JSON.parse(storeRead("sessionStorage", LAST_JOIN) || "null"); } catch {}
  if (typeof last?.url === "string" && Date.now() - (last.at || 0) < 6 * 3600000) {
    $("join-link").value = last.url;
    join(last.url, ["qr", "code"].includes(last.method) ? last.method : "link");
  } else storeRemove("sessionStorage", LAST_JOIN);
}
// A new join link opened in this tab (a second QR scan, say) changes only the #fragment, so the
// page does not reload: leave the old room and join the new one.
window.addEventListener("hashchange", () => {
  if (!/[#&]room=/.test(location.hash)) return;
  $("join-link").value = location.href;
  joinLink(location.href, /[#&]via=qr(?:&|$)/.test(location.hash) ? "qr" : "link", { replace: true });
});

document.addEventListener("pointerdown", () => { feedbackPlayer?.unlock(); pressFeedback.unlock(); }, {
  passive: true,
});
window.addEventListener("blur", () => feedbackPlayer?.setActive(false));
window.addEventListener("focus", () => feedbackPlayer?.setActive(true));
document.addEventListener("visibilitychange", () =>
  feedbackPlayer?.setActive(!document.hidden),
);
window.addEventListener("pagehide", () => feedbackPlayer?.setActive(false));
for (const channel of ["sound", "vibration"]) {
  const toggle = $(channel + "-toggle");
  try {
    toggle.checked =
      JSON.parse(storeRead("localStorage", "controller-plus-feedback") || "{}")[
        channel
      ] !== false;
  } catch {}
  toggle.addEventListener("change", () => {
    storeWrite("localStorage", "controller-plus-feedback", JSON.stringify({sound:$("sound-toggle").checked,vibration:$("vibration-toggle").checked}));
    if (feedbackPlayer) feedbackPlayer.configure(channel, toggle.checked);
    else
      try {
        const preferences = JSON.parse(
          storeRead("localStorage", "controller-plus-feedback") || "{}",
        );
        preferences[channel] = toggle.checked;
        storeWrite("localStorage", 
          "controller-plus-feedback",
          JSON.stringify(preferences),
        );
      } catch {}
  });
}
$("clear-sounds").addEventListener("click", () => {
  feedbackPlayer?.clearCache();
  setStatus("Downloaded sounds cleared.");
});

// Appearance is owned by this browser controller, including preview rollback and saved mixes.
let mixMessage = '', mixNoticeActive=false;
const looks = createLookStore({ read:key=>storeRead('localStorage',key), write:(key,value)=>storeWrite('localStorage',key,value), track,
  change:(look,state)=>{
    skin=finishOf(look);syncFinishChoices();
    const theme=mixTheme(look);gamepad?.setTheme(theme);gameMenu?.setTheme(theme,animation);surface?.setTheme(theme,animation);drawn?.setTheme(theme,animation);remote?.setTheme(theme,animation);
    practice.setCaps();
    mixMessage=state.preview?'Preview · Get Pro in the phone app to keep this look.':state.ended?'Preview ended · Get Pro in the phone app to keep this look.':state.saved?'Look saved on this controller.':'';
    const note=document.querySelector('.mix-notice');if(note)note.textContent=mixMessage;
    if(mixNoticeActive&&!state.ended){statusUI.setMessage(null);mixNoticeActive=false;}
    if(state.ended&&!$('options').open){statusUI.setMessage('Preview ended. Get Pro in the phone app to keep this look.',4000);mixNoticeActive=true;}
    menuConsole?.refresh();reportSettings();
  }
});
function syncFinishChoices(){
  const select=$('skin-select'),saved=looks.saved;
  select.replaceChildren();
  if(saved.length){const group=document.createElement('optgroup');group.label='My looks';for(const l of saved)group.append(new Option(l.name,l.id));select.append(group);}
  select.append(new Option('Mix','mix'));
  for(const shelf of FINISH_SHELVES){const group=document.createElement('optgroup');group.label=shelf.name+(shelf.pro?' · Pro preview':'');for(const id of shelf.finishes)group.append(new Option(finishName(id),id));if(!shelf.pro)group.append(new Option('Classic · two sticks','classic_dual'));select.append(group);}
  select.value=skin;
}
if(storeRead('localStorage','controller-skin')==='classic_dual'&&layoutStyle==='auto'){
  layoutStyle='full';$('layout-style').value='full';storeWrite('localStorage','controller-layout','full');
}
skin=finishOf(looks.look);syncFinishChoices();
$('label-select').value=storeRead('localStorage','controller-labels')||'auto';
function lookDialog(title){
  document.querySelector('.look-dialog')?.remove();
  const dialog=document.createElement('dialog');dialog.className='look-dialog';const form=document.createElement('form');form.method='dialog';
  const heading=document.createElement('h2');heading.textContent=title;form.append(heading);dialog.append(form);document.body.append(dialog);
  const close=document.createElement('button');close.type='button';close.textContent='Cancel';close.onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});return {dialog,form,close};
}
function ownColours(part){
  const {dialog,form,close}=lookDialog(part==='body'?'Own colour':'Own colours'),theme=mixTheme(looks.look),inputs=[];
  for(const [i,c] of (part==='body'?[theme.top.slice(0,7)]:theme.buttons).entries()){
    const label=document.createElement('label');label.textContent=part==='body'?'Body':['Top button','Right button','Bottom button','Left button'][i];
    const input=document.createElement('input');input.type='color';input.value=c;input.setAttribute('aria-label',label.textContent);label.append(input);form.append(label);inputs.push(input);
    const swatches=document.createElement('div');swatches.className='look-swatches';swatches.setAttribute('role','group');swatches.setAttribute('aria-label',label.firstChild.textContent+' swatches');
    for(const colour of SWATCHES){const key=document.createElement('button');key.type='button';key.style.background=colour;key.setAttribute('aria-label',colour);key.setAttribute('aria-pressed',String(colour===input.value));key.onclick=()=>{input.value=colour;for(const b of swatches.children)b.setAttribute('aria-pressed',String(b===key));};swatches.append(key);}form.append(swatches);
  }
  const apply=document.createElement('button');apply.textContent='Try these colours';form.append(apply,close);
  form.onsubmit=e=>{e.preventDefault();looks.set({['look-'+part]:inputs.map(i=>i.value).join(',')});dialog.close();};dialog.showModal();
}
function openLookSave(){
  const savedLook=looks.look,{dialog,form,close}=lookDialog('Save this look'),name=document.createElement('input');name.maxLength=24;name.required=true;name.placeholder='Look name';name.setAttribute('aria-label','Look name');form.append(name);
  let slots;if(looks.saved.length===6){const label=document.createElement('label');label.textContent='Replace a saved look';slots=document.createElement('select');slots.setAttribute('aria-label','Replace a saved look');for(const l of looks.saved)slots.append(new Option(l.name,l.id));label.append(slots);form.append(label);}
  const save=document.createElement('button');save.textContent='Save';form.append(save,close);
  form.onsubmit=e=>{e.preventDefault();if(looks.save(name.value,slots?.value,savedLook))dialog.close();};dialog.showModal();name.focus();
}
$("label-select").addEventListener("change",e=>{
  try{storeWrite("localStorage", "controller-labels",e.target.value)}catch{}
  practice.setCaps();
  if(!$("pad").hidden)renderPad();
  remote?.refresh();
});

// A phone held as a controller must not dim or lock mid-game.
let wakeLock = null;
async function keepAwake() {
  try {
    if (!wakeLock && navigator.wakeLock && document.visibilityState === "visible") {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => (wakeLock = null));
    }
  } catch {}
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && session?.ready) keepAwake();
});

// ---------- Rotation lock friendly gamepad ----------
// A phone held sideways with rotation lock on still shows a portrait page. Instead of asking the
// player to unlock rotation, the gamepad (header included) is drawn turned 90 degrees to fill the
// portrait screen, the way AirConsole does. The direction follows gravity when the browser
// reports it, and the flip button switches it. Android also gets fullscreen + landscape lock.
let turn = 0;
let turnSide = Number(storeRead("localStorage", "controller-plus-turn")) === -90 ? -90 : 90;
const turnBox = document.createElement("div");
turnBox.id = "turn";
document.body.prepend(turnBox);
turnBox.append(document.querySelector("header.top"), $("play"));
// Phones only (a narrow desktop window or a portrait tablet keeps the normal layout). The options
// dialog and the scanner sit outside the turned box, so the pad stays upright while they are open.
// Touch screens show the controller in landscape, as the apps do: a phone or a tablet held
// upright gets it turned (a tablet's tall screen would otherwise stretch the controller).
const phoneScreen = () => matchMedia("(pointer: coarse)").matches;
function applyTurn(isGamepad = !$("pad").hidden || !$("surface").hidden || !!gameMenu || (["surface",...PRIVATE_VIEW_KINDS].includes(latestView?.kind) && !$("drawn").hidden)) {
  const portrait = innerHeight > innerWidth;
  const covered = $("options").open || $("connection-sheet").open || $("name-prompt").open || $("settings-consent").open || !$("entry").hidden || document.hidden;
  practiceDisplay?.setPaused(covered);
  gamepad?.setPaused(covered || $("pad").hidden);
  gameMenu?.setPaused(covered);
  surfaceSteps([()=>drawn?.setPaused(covered || $("drawn").hidden)]);
  surface?.setPaused(covered || $("surface").hidden);
  remote?.setPaused(covered || $("remote").hidden);
  const gameScreen = !$("drawn").hidden;
  const next = isGamepad && portrait && (phoneScreen() || gameScreen) && !covered ? turnSide : 0;
  $("rotate-hint").hidden = true;
  lookTilt.refresh();
  if (next === turn) return;
  turn = next;
  // Apply the dimensions before either renderer reads clientWidth/clientHeight. In rotation
  // lock the final logical size can equal the old one, so ResizeObserver need not fire again.
  document.documentElement.dataset.turn = String(turn);
  surface?.setTurn(turn);
  if (tilt) { gravitySign=0; losePadTilt(); }
  gamepad?.setTurn(turn);
  gameMenu?.setTurn(turn);
  surfaceSteps([()=>drawn?.setTurn(turn)]);
  neutralize?.();
}
const flip = document.createElement("button");
flip.id = "flip-button";
flip.type = "button";
flip.setAttribute("aria-label", "Flip the controller");
flip.textContent = "⟲";
let gravityFollows = true; // a manual flip wins over gravity for the rest of the session
flip.addEventListener("click", () => {
  gravityFollows = false;
  turnSide = -turnSide;
  storeWrite("localStorage", "controller-plus-turn", String(turnSide));
  turn = 0;
  applyTurn();
});
// These existing actions live in MENU while the canvas pad is visible.
const padTools = node("div", "pad-tools");
const scanOption = node("button", "hardware", "Scan a game QR");
scanOption.type = "button";
scanOption.addEventListener("click", () => $("scan-button").click());
flip.textContent = "Flip the controller";
flip.classList.add("hardware");
flip.addEventListener("click", () => $("options").close());
padTools.append(scanOption, flip);
$("options").insertBefore(padTools, $("close-options"));
// Gravity: phone turned so its top points left (gamma < 0) wants the page turned clockwise.
window.addEventListener("deviceorientation", (e) => {
  if (!gravityFollows || typeof e.gamma !== "number" || Math.abs(e.gamma) < 35 || Math.abs(e.beta ?? 0) > 40) return;
  const side = e.gamma < 0 ? 90 : -90;
  if (side !== turnSide && turn) {
    turnSide = side;
    turn = 0;
    applyTurn();
  }
});
// Android Chrome: the first tap on the gamepad goes fullscreen and locks landscape, so no turning is
// needed. Browsers only allow fullscreen from a touch when it ends (pointerup), not when it starts.
async function lockLandscape() {
  if (!/Android/i.test(navigator.userAgent) || !document.documentElement.requestFullscreen || !screen.orientation?.lock) return document.removeEventListener("pointerup", lockLandscape, true);
  if (controlMode === "remote" || $("pad").hidden && $("surface").hidden || document.fullscreenElement) return;
  document.removeEventListener("pointerup", lockLandscape, true);
  try {
    await document.documentElement.requestFullscreen({ navigationUI: "hide" });
    await screen.orientation.lock("landscape");
  } catch {}
}
document.addEventListener("pointerup", lockLandscape, true);
$("options").addEventListener("close", () => applyTurn());
new MutationObserver(() => { if (!$("entry").hidden) screenChanges(); applyTurn(); resetReminder(); }).observe($("entry"), { attributes: true, attributeFilter: ["hidden"] });


// Settings take the native handheld shape; every original setting/action remains available.
let menuConsole = null;
const consoleBox = node("div", "pad console-pad");
consoleBox.id = "console-pad";
$("options").append(consoleBox);
const settingHelp = { ...LOOK_HELP, ...PART_HELP, mode: "Gamepad, wheel, flight or one-hand Remote.", hand:"The hand holding your Remote. Controls mirror for the left hand.", buttons:"One or two buttons under your thumb in Remote.", stick:"Add a stick under your thumb in Remote.", layout: "Auto follows the game. Any other choice is yours.", finish: "Choose a complete finish, or one of your saved looks.", effects: "Optional skin animation.", triggers: "L2 and R2 inside the shell or above the shoulders.", labels: "Letters with A or B at the bottom, or PlayStation shapes.", "button-sound": "A short click every time you press a key.", "button-haptics": "A short vibration you feel on every press.", "game-rumble": "Vibration the game sends.", "game-sounds": "Sounds the game sends." };
// The menu's first page has what people open it for: the ways in and out, then the controller's shape.
// Everything else sits in four short lists, one press away, so no list is longer than a dozen rows or so
// (29 Dec 2026). A list's title and help are its row's on the first page.
const MENU_LISTS = [
  { title: "Controls", sections: ["PLAY"], help: "Choose your buttons and sticks, their letters and how tilting works." },
  { title: "Look", sections: ["LOOK"], help: "The body, buttons, screen and effects of your controller." },
  { title: "Sound and vibration", sections: ["FEEL"], help: "What you hear and feel when you press a button." },
  { title: "Help and more", sections: ["CONNECTION", "ABOUT"], help: "Your name, the guide, how to contact us, connection details and privacy." },
];
let menuList = null;   // the open list, null on the first page
/** The rows on the glass, in this page's own words where they are translated. Values can be players' names.
 *  The bar on top names the list, so its rows need no headings. */
function consoleSettings(list = menuList) {
  const all = consoleRows(), of = section => all.filter(row => row.section === section);
  const rows = list ? list.sections.flatMap(of) : [...of(""), ...MENU_LISTS.map(next => ({ title: next.title, help: next.help,
    value: next.title === "Look" ? of("LOOK")[0].value : undefined, activate: () => showMenuPage(next) }))];
  return rows.map(row => ({ ...row, section: "", title: pairingLabel(row.title), help: pairingLabel(row.help) }));
}
/** Every row of the menu: the first page's have no section, the others say which list they stand in. */
function consoleRows() {
  const rows = [], add = (section, title, help, more) => rows.push({ section, title, help, ...more });
  const press = id => () => $(id).click();
  if (!$("leave-room").hidden) add("", gameName === "Not connected" ? pairingText("Disconnect from game", "Desconectarse del juego") : pairingText("Disconnect from ", "Desconectarse de ") + gameName,
    "Leave this game and go back to scanning.", { activate: press("leave-room") });
  add("", "Scan QR code", "Scan the QR code on your game or computer.", { activate: press("scan-button") });
  // Something to do with the computer, so it stands with the ways in and out. A game has no use for it.
  if (!$("desktop-button").hidden) add("", "Mouse & keyboard", "Control your computer.", { activate: press("desktop-button") });
  // Before any game, the two ways in come first, as in the apps.
  if (!session) add("", "Enter code", "Type the six characters under the QR code.", { activate: () => { $("options").close(); $("entry").hidden = false; enterCode(); codeFromMenu = true; } });
  for (const row of settingRows()) {
    const {id}=row,section=id==="mode"?"":id==="finish"||id==="effects"||id.startsWith("look-")?"LOOK":/sound|haptic|rumble/.test(id)?"FEEL":"PLAY";
    if((["layout","triggers"].includes(id)||id.startsWith("part-"))&&controlMode!=="gamepad")continue;
    if(id==="triggers"&&effectiveParts().shoulders!=="lr-triggers")continue;
    if(["hand","buttons","stick"].includes(id)&&controlMode!=="remote")continue;
    if(controlMode==="remote"&&["layout","triggers","labels"].includes(id))continue;
    // Tilt on a gamepad shares Wheel's dead zone. It is set there: this list already has thirteen rows.
    if(id==="dead-zone"&&controlMode==="gamepad")continue;
    // A side is chosen as its first part and the one under it: two rows here for the report's one
    // (where "Nine buttons over stick" is a part of its own). The second is there when something fits under.
    const sideRow=id.match(/^part-(left|right)$/);
    if(sideRow){
      const side=sideRow[1],choice=sideChoice(effectiveParts(),side);
      const pick=(title,help,ids,value,next)=>{if(ids.length>1)add(section,title,help,{value:PART_SHORT[value],change:direction=>{
        const parts=next(ids[(ids.indexOf(value)+direction+ids.length)%ids.length]);if(parts)applySettings({[id]:parts[side]});}});};
      pick(row.title,settingHelp[id],FIRST_IDS,choice.first,first=>withSide(effectiveParts(),side,first,choice.second));
      pick(side==="left"?"Left second part":"Right second part",settingHelp[id+"-2"],["none",...under(choice.first)],choice.second,second=>withSide(effectiveParts(),side,choice.first,second));
      continue;
    }
    // The LCD has short names for parts, and says "Your own" for a combination that has no name.
    const shown=id.startsWith("part-")?PART_SHORT[row.value]||SHOULDER_SHORT[row.value]:id==="layout"&&layoutStyle==="parts"?"Your own":null;
    if(id === "button-haptics" && !pressFeedback.canVibrate)continue;
    if(id==='look-surprise'||id==='look-save'){add(section,row.title,row.help,{activate:()=>applySettings({[id]:row.value})});continue;}
    add(section, id === "effects" ? row.title + " ★" : row.title, settingHelp[id] || row.help, { value: shown || row.options.find(o=>o[0]===row.value)?.[1] || row.value, change: direction => {
      const options=row.options.filter(([v])=>v!=="mix");if(row.custom)options.push(["own",row.custom==="color"?"Own colour":"Own colours"]);const i=id==="layout"&&layoutStyle==="parts"?-1:options.findIndex(o=>o[0]===row.value),next=options[i<0?(direction<0?options.length-1:0):(i+direction+options.length)%options.length];if(next[0]==="own")ownColours(id.slice(5));else applySettings({[id]:next[0]});
    }});
  }
  if(!$("motion-button").hidden)add("PLAY",controlMode==="remote"?"Motion":"Tilt steering",controlMode==="remote"?"Point and swing with your phone. Touch play works with motion off.":controlMode==="flight"?"Fly by tilting your phone.":"Steer by tilting your phone.",{value:tiltOn()?"On":"Off",activate:press("motion-button"),change:press("motion-button")});
  if(!$("flip-button").hidden&&controlMode!=="remote"&&phoneScreen())add("LOOK","Flip controller","Turn the controller the other way.",{activate:press("flip-button")});
  if(!$("clear-sounds").hidden)add("FEEL","Clear sounds","Clear downloaded sounds.",{activate:press("clear-sounds")});
  add("CONNECTION","Your name","The name the game sees.",{value:$("player-name").value,activate:editName});
  add("CONNECTION","Connection details","Recent connection steps and status codes.",{activate:()=>statusUI.open()});
  add("CONNECTION","Report a problem","Get help with your connection.",{activate:()=>statusUI.open(statusUI.supportEmail ? "report" : "help")});
  add("CONNECTION","Contact & desktop app","Computer setup, downloads and support.",{activate:()=>statusUI.open("help")});
  add("ABOUT","Get Pro","See finishes and effects in the Controller+ app.",{activate:()=>{track("pro_open",{source:mixMessage?"mix":"menu"});statusUI.open("pro");}});
  add("ABOUT","Settings guide","Read what each setting does.",{activate:()=>statusUI.open("settings")});
  add("ABOUT","Version","The browser controller version.",{value:SDK_VERSION,activate:()=>statusUI.setMessage("Controller+ "+SDK_VERSION)});
  return rows;
}
function resizeConsole(){
  if(!menuConsole)return;
  const portrait=controlMode!=="remote" && innerHeight>innerWidth && phoneScreen(),angle=portrait?turnSide:0;
  consoleBox.style.width=(portrait?innerHeight:innerWidth)+"px";consoleBox.style.height=(portrait?innerWidth:innerHeight)+"px";
  consoleBox.style.transform=angle===90?"translateX(100vw) rotate(90deg)":angle===-90?"translateY(100dvh) rotate(-90deg)":"none";
  menuConsole.setTurn(angle);
}
const menuRow=title=>Math.max(0,consoleSettings().findIndex(row=>row.title===pairingLabel(title)));
/** Shows one of the lists, or the first page again with the cursor on the list that was open. */
function showMenuPage(list=null){
  const left=menuList;menuList=list;
  menuConsole?.show(list||!left?0:menuRow(left.title));
}
// Before a game the menu opens on Scan QR code. In a game it opens on Mode, never on Disconnect: pressing OK
// out of habit must not end anything.
function openConsole(at=session || practice.active ? "Mode" : "Scan QR code"){
  menuConsole?.destroy();menuList=null;$("options").classList.add("hardware-console");
  menuConsole=createConsoleMenu({element:consoleBox,rows:()=>consoleSettings(),page:()=>({title:pairingLabel(menuList?.title||"Menu"),version:menuList?"":"v"+SDK_VERSION}),
    onClose:()=>menuList?showMenuPage():$("options").close(),onPress:k=>pressFeedback.press(k),theme:()=>mixTheme(looks.look),animation:()=>animation,remote:controlMode==="remote",cursor:menuRow(at)});
  const note=document.createElement('div');note.className='mix-notice';note.role='status';note.textContent=mixMessage;consoleBox.append(note);
  resizeConsole();
}
// The event comes a frame after closing: a menu opened again by then stays.
$("options").addEventListener("close",()=>{if($("options").open)return;menuConsole?.destroy();menuConsole=null;menuList=null;$("options").classList.remove("hardware-console");});
// The phone's own Back gesture leads the same way as the BACK key.
$("options").addEventListener("cancel",e=>{if(menuList){e.preventDefault();showMenuPage();}});
$("options").addEventListener("change",()=>menuConsole?.refresh());
window.addEventListener("resize",resizeConsole);
