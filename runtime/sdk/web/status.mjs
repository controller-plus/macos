import { pairingStatus, pairingText } from "./pairing-language.mjs";
import { leaveMarkSVG } from "./face-shapes.mjs";
import { SDK_VERSION, validateNotice } from "../src/protocol.mjs";
import { bindLCDScroll } from "./lcd-scroll.mjs";
import { LCD_PAGE_MS } from "./lcd-text.mjs";

// Shared code meanings never change. Browser-only situations use additional codes.
export const STATUS_CODES = Object.freeze({
  S1: ["The camera is off for this page.", "Allow camera access in browser settings, or use your phone's camera to scan the game code."],
  S2: ["That is not a Controller+ code.", "Scan the QR on the game or computer screen, or press ENTER CODE."],
  S3: ["This code has expired.", "Scan the code that is on the screen now."],
  S4: ["This page cannot open the camera.", "Use your phone's camera to scan the QR, or press ENTER CODE."],
  J1: ["Waiting for the computer to let you in.", "Click Let in next to this phone on the computer."],
  J2: ["The game or computer removed this phone.", "Scan its code to join again."],
  J3: ["The computer forgot this phone.", "Scan its code to play on it again."],
  J4: ["The game or computer closed the room.", "Open it again and scan its new code."],
  J5: ["This game is full.", "Ask the person running the game to remove a phone, or try again later."],
  J6: ["This controller opened on another screen of this phone.", "Continue there, or scan the current code to join here again."],
  J7: ["The computer did not let this phone in.", "Ask the person at the computer, then scan its code to try again."],
  L1: ["Local Network access is off for Controller+.", "Allow Local Network access in your phone's settings."],
  L2: ["Could not reach the computer on this Wi-Fi.", "Use the same Wi-Fi and allow Controller+ through the computer's firewall. Touch play can use the game server."],
  L3: ["The computer has a new identity.", "Scan its code again to trust it. It may have been reinstalled or reset."],
  L4: ["Connected through the server.", "Trackpad and Keyboard need the local connection. Gamepad buttons work through the server."],
  L5: ["The computer's secure connection could not be verified.", "Check the date on both devices, then scan the computer's current code."],
  N1: ["This phone is offline.", "Check Wi-Fi or mobile data, then try again."],
  N2: ["Cannot reach the server.", "Check your connection and keep the game open. Try again in a minute."],
  N3: ["Reconnecting.", "Keep the game open and check Wi-Fi while this phone reconnects."],
  N4: ["The connection is slow or unstable.", "Move closer to the router, or use Wi-Fi."],
  N5: ["The remembered computer is not online.", "Open Controller+ on it and keep the computer awake."],
  N6: ["Connecting.", "Keep the game or Controller+ open on the computer."],
  N7: ["Controller+ is paused in the background.", "Return to the app to reconnect. Check its battery settings if Android closes it."],
  R1: ["The computer's link to the server is ready.", "You can join from your phone."],
  R2: ["The computer is connecting to the server.", "Keep Controller+ open while it connects."],
  R3: ["The computer is reconnecting to the server.", "Check the computer's internet connection."],
  R4: ["The computer cannot reach the server.", "Check its internet connection and try again."],
  R5: ["The computer's server link is off.", "Turn it on in Controller+ on the computer."],
  D1: ["The computer cannot press keys yet.", "On a Mac, allow Controller+ in System Settings, Privacy & Security, Accessibility."],
  D2: ["The computer has no virtual gamepad, so buttons press game keys.", "Use the game's keyboard controls or set up a supported virtual gamepad."],
  D3: ["The computer cannot press keys right now.", "Quit and reopen Controller+ on the computer."],
  D4: ["The computer's local connection is busy or blocked.", "Quit other copies of Controller+ or allow it through the firewall."],
  D5: ["Waiting for the computer to allow mouse and keyboard.", "Approve the request on the computer."],
  D6: ["Deck, trackpad and keyboard need a direct connection in the Controller+ app.", "Use the app and join the computer's Wi-Fi."],
  V1: ["This controller needs an update to play.", "Reload this page, or update the Controller+ app."],
  V2: ["The computer's Controller+ needs an update for this feature.", "Update Controller+ on the computer."],
  V3: ["This page cannot show the requested controller.", "Reload this page. If it still happens, ask the game maker for a supported controller."],
  M1: ["Motion needs your permission.", "Tap Enable motion and allow access, or drag to aim and use the big button."],
  M2: ["Motion permission was not granted.", "Allow motion in browser settings, or drag to aim and use the big button."],
  M3: ["No motion sensors on this page.", "Drag to aim and use the big button. For motion, try a phone browser with sensor access."],
  M4: ["No motion readings are arriving.", "Move the phone. If aim stays still, drag to aim and use the big button."],
  M5: ["Motion is off.", "Tap Enable motion, or drag to aim and use the big button."],
  G1: ["Waiting for the game's controller.", "Keep the game open. If nothing appears, reload this page."],
  G2: ["Game not responding.", "Waiting for it to return. Press DISCONNECT to leave."],
  C1: ["The game could not accept this controller request.", "Check the computer or game, then try again."],
});
export function computerStatus(code, entry) {
  return ({
    G1: ["Connected. Waiting for the computer's controller.", "Keep Controller+ open on the computer."],
    G2: ["The computer is not responding.", "Waiting for it to return. Press DISCONNECT to leave."],
    J5: ["All controller slots on this computer are in use.", "Remove a phone on the computer, or try again later."],
    C1: ["The computer could not accept this controller request.", "Check Controller+ on the computer, then try again."],
    N2: ["Cannot reach the computer.", "Keep Controller+ open on the computer and check the connection."],
    N3: ["Reconnecting to the computer.", "Keep Controller+ open on the computer while this phone reconnects."],
    N6: ["Connecting to the computer.", "Keep Controller+ open on the computer."],
    V3: ["This page cannot show the computer's controller.", "Reload this page and update Controller+ on the computer."]
  })[code] || entry;
}
export function hostRefusal(frame) {
  const text = typeof frame?.message === "string" ? frame.message.trim() : "";
  // As long as a notice may be, and no longer: these are a host's words on the phone's own card.
  return text && text.length <= 160 && !/[\p{C}]/u.test(text)
    ? {code: statusForError(frame.code), text, action: "", level: "warning"} : null;
}
export function statusForError(code) {
  return ({invalid_qr:"S2",invalid_token:"S3",token_rejected:"S3",unauthorized:"S3",invalid_resume:"S3",room_expired:"J4",room_closed:"J4",host_left:"J4",closed:"J4",kicked:"J2",removed:"J2",room_full:"J5",pairing_revoked:"J3",unpaired:"J3",app_update_required:"V1",invalid_hello:"V1",version_unsupported:"V1",version_mismatch:"V1",pending:"J1",approval_required:"J1",waiting_approval:"J1",resumed_elsewhere:"J6",seat_moved:"J6",moved:"J6",computer_offline:"N5",computer_not_found:"N5",secure_phone_required:"D6",approval_refused:"J7",refused:"J7",denied:"J7"})[code] || "C1";
}
export function statusForClose(code, reason = "") {
  if (reason === "Removed") return "J2";
  // The game said goodbye and took its room along. Any other 4003 is a code that no longer works.
  if (code === 4003 && reason === "Session ended") return "J4";
  // Not heard for a while, the seat still waits (relays before 24 December 2026): the page reconnects.
  if (code === 4003 && reason === "Connection timed out") return null;
  return ({4001:"J6",4005:"J6",4003:"S3",4004:"J4",1009:"V1"})[code] || null;
}
/** Defense in depth for user-supplied names/notices. Logs never receive raw frames/URLs. */
export function reportText(value) {
  return String(value ?? "Unknown").replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/(?:https?|wss?):\/\/\S+|\bwww\.\S+/gi, "[address omitted]")
    .replace(/\b(?:token|secret|resume|pairing|pin|install[-_ ]?id|room)\s*[:=]\s*\S+/gi, "[private value omitted]")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, "[address omitted]")
    .replace(/\b(?:[a-f0-9]{0,4}:){2,}[a-f0-9:.]*(?:%\w+)?/gi, "[address omitted]")
    .replace(/\b[A-Za-z0-9_-]{20,}\b/g, "[identifier omitted]").slice(0, 240);
}
export function supportAddress(value) { return typeof value === "string" && value.length <= 254 && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(value) ? value : null; }
export class ConnectionDetails {
  constructor({ now = () => Date.now(), elapsed = () => performance.now() } = {}) { this.now = now; this.elapsed = elapsed; this.entries = []; this.start = this.elapsed(); }
  add(text, code = "") {
    const entry = { at: new Date(this.now()).toISOString(), ms: Math.max(0, Math.round(this.elapsed() - this.start)), code: /^[A-Z][0-9]{1,2}$/.test(code) ? code : "", text: reportText(text) };
    const last = this.entries.at(-1);
    if (last?.text === entry.text && last.code === entry.code) return;
    this.entries.push(entry); if (this.entries.length > 100) this.entries.shift();
  }
  text() { return this.entries.map(e => `${e.at} · +${e.ms} ms${e.code ? " · " + e.code : ""} · ${e.text}`).join("\n"); }
  report(context = {}) {
    const fields = { App: `Controller+ browser ${SDK_VERSION}`, Platform: context.platform, "OS / browser": context.os, "Device model": context.model || "Not provided by this browser", Network: context.network, "Computer or game": context.game, "Computer or game version": context.gameVersion || "Not provided", Route: context.route, "Player number": context.player, Mode: context.mode, "Current code": context.code || "None" };
    let body = "What happened?\n\nWhat did you expect?\n\nSteps to make it happen:\n1. \n\nPlease attach screenshots or a screen recording.\n\n--- Details below can be edited or deleted ---\n" + Object.entries(fields).map(([k,v]) => `${k}: ${reportText(v)}`).join("\n") + "\n\nConnection details (this page only):\n" + this.text();
    for (const name of context.privateNames || []) if (typeof name === "string" && name.trim()) {
      const escaped=reportText(name).replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
      body=body.replace(new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`,"gu"),"[player name omitted]");
    }
    return body;
  }
}

let touchedAt = -Infinity, watchingTouches = false;
/** A tap ends in a click of its own. When the tap already changed the screen, that click comes a few
 * frames later on a busy phone and lands on whatever the new screen shows under the finger. Returns a
 * function to call as the new screen appears: a click whose touch began before that is then dropped.
 * After a second every click counts again, so a click without a touch (a screen reader) is never locked out. */
export function dropLateClicks(element) {
  if (!watchingTouches) { watchingTouches = true; document.addEventListener("pointerdown", () => { touchedAt = performance.now(); }, true); }
  let openedAt = -Infinity;
  element.addEventListener("click", event => {
    if (event.isTrusted && event.detail && touchedAt < openedAt && performance.now() - openedAt < 1000) { event.preventDefault(); event.stopPropagation(); }
  }, true);
  return () => { openedAt = performance.now(); };
}
export function createStatusUI({ getContext, getPicture, onStatus, onPress = () => {}, onPause = () => {}, onDisconnect = () => {}, canRetry = () => false, onRetry = () => {} }) {
  const details = new ConnectionDetails(), $ = id => document.getElementById(id);
  // The page's own support address. controller.plus's copy of the controller (the one every hosted
  // room's phones open) reports to Controller+ support rather than telling players to find the game's maker.
  const email = supportAddress(globalThis.controllerPlusOptions?.supportEmail ?? document.querySelector('meta[name="controller-plus-support"]')?.content ?? (globalThis.location?.hostname === "controller.plus" ? "hello@controller.plus" : undefined));
  let current = null, notice = null, network = null, host = null, message = null, messageTimer = 0, motion = null, lastDraw, remote = false, mode = "details", approval = "";
  // The same address as words to read, select or copy, and a plain mailto link with nothing filled
  // in. A page without an address (a game that supplied none, or set it empty) shows nothing here.
  for (const box of document.querySelectorAll("[data-support-contact]")) {
    box.hidden = !email;
    if (!email) { box.replaceChildren(); continue; }
    const link = document.createElement("a"), copy = document.createElement("button");
    link.className = "support-address";
    link.href = "mailto:" + email.split("@").map(encodeURIComponent).join("@");
    link.textContent = email;
    link.onclick = event => { if (navigator.webdriver) event.preventDefault(); };
    copy.type = "button"; copy.className = "support-copy"; copy.textContent = "Copy";
    copy.setAttribute("aria-label", "Copy the address " + email);
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(email); copy.textContent = "Copied"; }
      catch { getSelection().selectAllChildren(link); copy.textContent = "Selected"; }
      setTimeout(() => { copy.textContent = "Copy"; }, 2000);
    };
    box.replaceChildren(box.dataset.supportContact + " ", link, " ", copy);
  }
  let displayedCode = "", keepStatusScroll = false;
  const refusals = new Set();
  let messagePages = null, messageStarted = 0, messageDuration = 3500, messageReadInPanel = false;
  const statusScroll = bindLCDScroll($("status-viewport"), $("status-up"), $("status-down"), { keepPosition: () => keepStatusScroll });
  const panelScroll = bindLCDScroll($("panel-viewport"), $("details-up"), $("details-down"));
  const draw = () => {
    // Relay reachability and game presence are independent. Pings and new views cannot
    // clear a missing game; a phone reconnect still takes priority over that status.
    current = (["N4", "G1"].includes(network?.code) ? host || network : network || host) || notice || message || motion;
    if (remote && current?.action?.includes('Enable motion')) current = {...current, action: current.action.replace('Enable motion', 'MOTION')};
    if (current !== message) { clearTimeout(messageTimer); messageTimer = 0; messagePages = null; }
    if (current?.code === "J1" && approval) current = { ...current, text: `Code: ${approval}\n${current.text}`, action: current.action || "Match it with the computer's screen, then click Let in." };
    const key = JSON.stringify([current, notice && network ? notice : null, remote, !!host]);
    if (key === lastDraw) return;
    lastDraw = key;
    keepStatusScroll = ["N3","N4","N6"].includes(current?.code) && current.code === displayedCode;
    displayedCode = current?.code || "";
    $("status-card").hidden = !current && !remote;
    $("status-card").dataset.active = String(!!current);
    $("status-code").textContent = current?.code || "";
    $("status-code").hidden = !current?.code;
    $("status-text").textContent = current?.text || "";
    $("status-action").textContent = current?.action || "";
    $("status-card").dataset.level = current?.level || "info";
    $("view-notice").hidden = !notice || !network;
    $("view-notice").textContent = notice && network ? notice.code + " · " + notice.text : "";
    const disconnect = !!host || ["S3","J2","J3","J4","J5","J6","J7","V1","N5","D6","C1"].includes(network?.code);
    const motionExit = disconnect && !remote;
    $("status-motion").hidden = !remote && !motionExit && (!current || !["M1", "M2", "M4", "M5"].includes(current.code));
    $("status-motion").textContent = motionExit ? pairingText("DISCONNECT", "DESCONECTAR") : remote ? "MOTION" : current?.code === "M4" ? "Motion off" : "Enable motion";
    if (motionExit) $("status-motion").insertAdjacentHTML("afterbegin", leaveMarkSVG(true));
    $("status-motion").classList.toggle("status-disconnect", motionExit);
    $("status-motion").setAttribute("aria-label", motionExit ? pairingText("Disconnect", "Desconectar") : remote ? "Toggle motion" : current?.code === "M4" ? "Turn motion off" : "Enable motion");
    document.documentElement.style.setProperty("--status-bottom", current ? $("status-card").getBoundingClientRect().bottom + "px" : "0px");
    if (!keepStatusScroll) statusScroll.reset();
    onStatus?.(current);
    requestAnimationFrame(readDOMMessage);
  };
  function show(code, extra = "", channel = "network") {
    const base = code ? STATUS_CODES[code] : null;
    const computer = base && getContext().computer;
    const entry = pairingStatus(code, computer ? computerStatus(code, base) : base, computer);
    const action = entry && channel === "motion" && remote ? entry[1].replace("Enable motion", "MOTION") : entry?.[1];
    const value = entry ? { code, text: entry[0] + (extra ? " " + extra : ""), action, level: ["N1", "N2", "J2", "J3", "J4", "S3", "V3"].includes(code) ? "error" : "warning" } : null;
    if (channel === "motion") motion = value;
    else if (channel === "host") host = value;
    else network = value;
    if (value) details.add(value.text + " " + value.action, code);
    draw();
  }
  // A refusal the phone knows gets the phone's own words and next step (the same on every
  // client). Only a refusal it has no words for is shown in the host's words, instead of a
  // line that explains nothing; it is logged once per cause however often it repeats.
  function showRefusal(frame) {
    const code = statusForError(frame?.code), value = code === "C1" ? hostRefusal(frame) : null;
    if (!value) { show(code); return; }
    const key = frame.code + "\n" + value.text, repeated = refusals.has(key);
    if (repeated && network?.text === value.text) return;
    refusals.add(key);
    network = value;
    if (!repeated) details.add(value.text, value.code);
    draw();
  }
  function setNotice(value) {
    if (value) { try { value = validateNotice(value); } catch { return; } }
    const changed = JSON.stringify(notice) !== JSON.stringify(value || null); notice = value || null;
    if (notice && changed) details.add(notice.code === "J1" ? STATUS_CODES.J1.join(" ") : notice.text, notice.code);
    draw();
  }
  function setMessage(text, durationMs = 3500) {
    clearTimeout(messageTimer); messageTimer = 0; messagePages = null; messageStarted = 0; messageDuration = durationMs;
    messageReadInPanel = false;
    message = text ? { code: "", text, action: "", level: "info" } : null;
    draw();
  }
  // A transient notice's lifetime starts at its first paint, and ends only after all
  // pages have actually been painted and the last one has had time to be read.
  function noticePage({ hint, page, pages }) {
    if (!message || current !== message || hint !== message.text || document.hidden || document.querySelector('dialog[open]')) return;
    if (!messagePages || messagePages.count !== pages) {
      clearTimeout(messageTimer); messageTimer = 0;
      messagePages = { count: pages, seen: new Set() }; messageStarted = performance.now();
    }
    messagePages.seen.add(page);
    if (messagePages.seen.size === pages && !messageTimer) {
      messageTimer = setTimeout(() => {
        messageTimer = 0;
        if (document.hidden || document.querySelector('dialog[open]')) { messagePages = null; return; }
        message = null; messagePages = null; draw();
      }, Math.max(LCD_PAGE_MS, messageDuration - (performance.now() - messageStarted)));
    }
  }
  function readDOMMessage() {
    if (!message || current !== message) return;
    if (remote && $("connection-sheet").open && mode === "details") {
      const panel = $("panel-viewport");
      if ($("details-log").textContent.includes(message.text) && panel.scrollTop + panel.clientHeight >= panel.scrollHeight - 2) messageReadInPanel = true;
      return;
    }
    if (remote && messageReadInPanel) return noticePage({ hint: message.text, page: 0, pages: 1 });
    const viewport = !$("entry").hidden ? $("entry-viewport") : null;
    // Remote's longer notices remain pending until read on MENU's details LCD.
    if (viewport?.getClientRects().length) {
      if (viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 2) noticePage({ hint: message.text, page: 0, pages: 1 });
      else { clearTimeout(messageTimer); messageTimer = 0; messagePages = null; }
    }
  }
  for (const id of ["status-viewport", "entry-viewport", "panel-viewport"]) $(id).addEventListener("scroll", readDOMMessage, { passive: true });
  for (const dialog of document.querySelectorAll("dialog")) dialog.addEventListener("close", () => requestAnimationFrame(readDOMMessage));
  window.addEventListener("resize", () => requestAnimationFrame(readDOMMessage));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { clearTimeout(messageTimer); messageTimer = 0; messagePages = null; }
    else requestAnimationFrame(readDOMMessage);
  });
  const report = () => details.report({ ...getContext(), code: current?.code });
  function sizeReport() {
    const field = $("report-preview");
    field.style.height = "0px";
    field.style.height = field.scrollHeight + 4 + "px";
    panelScroll.update();
  }
  function screen(next) {
    mode = next;
    $("connection-sheet").dataset.screen = mode;
    $("details-title").textContent = { details: "Connection details", help: "Contact & desktop app", settings: "Settings guide", motion: "Motion permission", report: "Report a problem", pro: "Controller+ Pro" }[mode];
    $("details-log").hidden = mode !== "details";
    $("connection-details").hidden = mode !== "details";
    $("help-screen").hidden = !["help", "settings", "motion", "pro"].includes(mode);
    $("connection-retry").hidden = mode !== "details" || !canRetry();
    $("motion-retry").hidden = mode !== "motion";
    $("report-preview").hidden = mode !== "report";
    $("panel-details").hidden = mode === "details";
    $("panel-help").hidden = mode === "help";
    $("report-problem").hidden = !email || mode === "report";
    $("copy-report").hidden = !email || !["details", "report"].includes(mode);
    $("send-report").hidden = !email || mode !== "report";
    $("panel-contact").hidden = !email || !["details", "help", "report"].includes(mode);
    $("save-picture").hidden = mode !== "report" || !getPicture || !document.querySelector("#remote:not([hidden]),#pad:not([hidden]),#surface:not([hidden])");
    $("desktop-downloads").hidden = !["help", "pro"].includes(mode);
    $("desktop-downloads").textContent = mode === "pro" ? "Pro page" : "Downloads";
    $("desktop-downloads").href = "https://controller.plus/" + (mode === "pro" ? "pro" : "downloads");
    if (mode === "details") {
      $("details-log").textContent = (current ? [current.code, current.text, current.action].filter(Boolean).join(" · ") + "\n\n" : "") + (details.entries.map(e => e.at.slice(11, 19) + " · +" + e.ms + " ms\n" + (e.code ? e.code + " · " : "") + e.text).join("\n\n") || "No connection steps yet.");
      $("copy-note").textContent = "Recent steps on this page. Join links and pairing keys stay private.";
    } else if (mode === "settings") {
      const guide = [...document.querySelectorAll("#options .guide dt")].map(title => title.textContent.toUpperCase() + "\n" + title.nextElementSibling.textContent);
      guide.splice(2, 0, "REMOTE\nChoose your hand, one or two buttons, and an optional stick. The controls mirror for your other hand.\n\nCENTER\nTap, or hold for half a second, to set forward. Tilt stays visible.\n\nVIEW\nPHONE 3D, TURN SPEED °/s, ACCELERATION g. VIEW changes only the display. °/s means degrees turned in one second. g means acceleration compared with gravity; resting phone reads about zero.\n\nMOTION\nTurn motion on or off. If readings stop, tap MOTION to retry. Drag on the glass to aim with motion off.\n\nMENU\nScan QR, Disconnect, settings and connection details.");
      $("help-screen").textContent = guide.join("\n\n");
      $("copy-note").textContent = "Use the up and down keys to read more.";
    } else if (mode === "motion") {
      $("help-screen").textContent = "MOTION BLOCKED\n\nOpen your browser's settings for this site and allow Motion or Motion & Orientation access. Some browsers put this in Site settings or Motion & Orientation Access.\n\nReturn to this controller, then press RETRY. If your browser requires a reload after changing permission, reload this page and tap MOTION.\n\nThis page cannot open the browser's permission settings for you. Drag on the glass to aim while motion is off.";
      $("copy-note").textContent = "Return here after allowing this site's motion permission.";
    } else if (mode === "pro") {
      $("help-screen").textContent = "CONTROLLER+ PRO\n\nMore than sixty finishes, animated effects and button sounds for your controller.\n\nGet Pro in the Controller+ app for iPhone or Android. The browser controller keeps its free finishes, and games see the same controller with or without Pro.";
      $("copy-note").textContent = "Pro page opens controller.plus in a new tab.";
    } else if (mode === "help") {
      $("help-screen").textContent = "SCAN A GAME QR\n\nPress SCAN QR and allow camera access. If the camera cannot open, use your phone's camera, or press ENTER CODE and type the 6 characters under the QR on your computer. If access was denied, allow Camera in browser settings.\n\nPLAY ON YOUR COMPUTER\n\n1. Install Controller+ on your computer.\n2. Open it and scan its QR code with your phone.\n3. Keep both on the same Wi-Fi for local play.\n\nGames with Controller+ built in can show their own QR code. They do not need the desktop app.\n\nMOTION & TOUCH\n\nDrag on the glass to aim. Use the buttons to play. Motion needs a supported browser, a secure page and permission. CENTER sets forward and keeps tilt visible. VIEW cycles PHONE 3D, TURN SPEED °/s and ACCELERATION g. °/s means degrees turned in one second. g means acceleration compared with gravity; resting phone reads about zero.\n\nCONTACT\n\n" + (email ? "Report a problem to " + email + ". You can read and edit the report before sending it." : "This game has not supplied a support address. Ask the game maker for help.");
      $("copy-note").textContent = "Downloads opens controller.plus in a new tab.";
    } else {
      if (!$("report-preview").value) $("report-preview").value = report();
      $("copy-note").textContent = "Read or edit the report. Copy it or open an email draft. Attach screenshots in your mail app.";
    }
    panelScroll.reset();
    requestAnimationFrame(() => { if (mode === "report") sizeReport(); panelScroll.update(); readDOMMessage(); });
  }
  // The touch that opens the sheet from a menu row (the A key sits under the Done key) must not
  // also press a key on the sheet, which closed Connection details as it opened.
  const sheetOpens = dropLateClicks($("connection-sheet"));
  function open(next = "details") {
    if (!$("connection-sheet").open) sheetOpens();
    onPause();
    $("report-preview").value = "";
    screen(next);
    if (!$("connection-sheet").open) $("connection-sheet").showModal();
    requestAnimationFrame(() => { if (mode === "report") sizeReport(); panelScroll.update(); });
  }
  $("status-details").onclick = () => open();
  $("status-motion").onclick = () => $("status-motion").classList.contains("status-disconnect") ? onDisconnect() : $("motion-button").click();
  $("connection-retry").onclick = () => {
    if (mode !== "details" || !canRetry()) return;
    onRetry();
    $("connection-sheet").close();
  };
  $("close-details").onclick = () => $("connection-sheet").close();
  $("panel-details").onclick = () => screen("details");
  $("panel-help").onclick = () => screen("help");
  $("report-problem").onclick = event => {
    event?.preventDefault?.();
    screen("report");
  };
  $("send-report").onclick = event => {
    if (navigator.webdriver) { event?.preventDefault?.(); $("copy-note").textContent = "Copy the report and send it to " + email + "."; return; }
    const recipient = email.split("@").map(encodeURIComponent).join("@");
    $("send-report").href = "mailto:" + recipient + "?subject=" + encodeURIComponent("Controller+ problem" + (current?.code ? " · " + current.code : "")) + "&body=" + encodeURIComponent($("report-preview").value);
    $("copy-note").textContent = "If no mail app opens, use Copy report. Add screenshots in your mail app.";
  };
  $("copy-report").onclick = async () => {
    if (mode !== "report") screen("report");
    const body = $("report-preview").value;
    try { await navigator.clipboard.writeText(body); $("copy-note").textContent = "Report copied. Paste it into your email and add screenshots."; }
    catch { $("report-preview").focus(); $("report-preview").select(); $("copy-note").textContent = "Select and copy the report on this screen, then paste it into your email."; }
  };
  $("save-picture").onclick = async () => {
    $("save-picture").disabled = true;
    try {
      const blob = await getPicture(), url = URL.createObjectURL(blob), link = document.createElement("a");
      link.href = url; link.download = "controller-picture.png"; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      $("copy-note").textContent = "Controller picture saved. Attach it to your email. It can include the controller's LCD text.";
    } catch {
      $("copy-note").textContent = "This browser could not save the picture. Take a screenshot and attach it to your email.";
    } finally { $("save-picture").disabled = false; }
  };
  $("report-preview").addEventListener("input", sizeReport);
  window.addEventListener("resize", () => { if (mode === "report" && $("connection-sheet").open) sizeReport(); });
  for (const box of [$("status-card"), $("connection-sheet")]) {
    const press = event => { const key = event.target.closest(".console-key"); if (key && !key.disabled) onPress(); };
    box.addEventListener("pointerdown", press);
    box.addEventListener("keydown", event => { if (["Enter", " "].includes(event.key)) press(event); });
  }
  details.add("Controller page opened. Waiting for a join code."); draw();
  return { details, show, showRefusal, resetRefusals() { refusals.clear(); }, setNotice, setMessage, noticePage, open, report,
    setApproval(value) { approval = typeof value === "string" && /^[A-Za-z0-9 -]{1,16}$/.test(value) && /[A-Za-z0-9]/.test(value) ? value.trim() : ""; draw(); },
    setRemote(value) { remote = !!value; draw(); }, get current() { return current; }, get supportEmail() { return email; } };
}
