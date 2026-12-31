import { paintPlastic, paintFinish, paintEffects, roundRect, shade } from "./gamepad-paint.mjs";
import { practiceRemoteLayout } from "./practice-layout.mjs";
import { pairingLabel } from "./pairing-language.mjs";
import { remoteLayout, remoteOutline, remoteBodyPath, remoteBacking } from "./remote-layout.mjs";
import { paintBodyGlow, bodyGlowColor, bodyGlowDensity, onPlayerGlow, seeThroughBody, BODY_GLOW } from "./body-glow.mjs";
import { createMotionGlass } from "./remote-motion-glass.mjs";
import { createCentreHold } from "./remote-centre-feedback.mjs";
import { LCD_PAGE_MS } from "./lcd-text.mjs";
import { touchStickVector } from "./gamepad-layout.mjs";
import { NEUTRAL, clamp } from "../src/controls.mjs";
import { remoteCentre, RemoteMotion, browserOrientation, browserMotion, multiplyQuaternion } from "../src/remote.mjs";
import { inputTime } from "./input-time.mjs";
import { SHAPE_OF, shapeSVG, spokenLabel, leaveMarkSVG } from "./face-shapes.mjs";
import { validateInstruments } from "../src/protocol.mjs";

// The Remote's main and second caps use the east and south colours in every lettering.
export const REMOTE_CAPS = [1, 2];

// Safari needs both requests to start during the gesture that enables motion.
export async function requestMotionPermission() {
  const results = await Promise.all([globalThis.DeviceOrientationEvent, globalThis.DeviceMotionEvent].map(api =>
    typeof api?.requestPermission === "function" ? api.requestPermission() : "granted"));
  return results.every(result => result === "granted");
}

// The room is over for this phone, unlike a game that is away for a moment.
const ENDED = { J2: "REMOVED FROM GAME", J4: "GAME CLOSED" };
export function createRemote({ element, read, onChange, onEvent, onMotion, onMotionChoice = () => {}, onStatus, onMenu, onDetails, onMotionHelp, onPress = () => {}, onCentre = () => {}, onDisconnect = () => {}, demonstration = false, labelSet = () => "standard" }) {
  const detector = new RemoteMotion(), state = NEUTRAL(), abort = new AbortController();
  let home = null, practice = null, paused = true, enabled = false, receiving = false, pose = null, watchdog = null, view = null, touches = new Map(), flashTimer, lastReport = "", sampling = "off";
  // Chrome's orientation sensor while it delivers (startSensor, below), and when it last did.
  let sensor = null, sensorAt = -Infinity;
  const needsPermission = () => [globalThis.DeviceOrientationEvent, globalThis.DeviceMotionEvent].some(api => typeof api?.requestPermission === "function");
  const available = () => globalThis.isSecureContext !== false && !!globalThis.DeviceOrientationEvent && !!globalThis.DeviceMotionEvent;
  let permission = needsPermission() ? "needs-permission" : "off";
  const make = (tag, cls, text, parent = element) => { const e = document.createElement(tag); e.className = cls; if (text) e.textContent = text; parent.append(e); return e; };
  element.className = "remote";
  const shell = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  shell.classList.add("remote-shell"); shell.setAttribute("aria-hidden", "true"); element.append(shell);
  // The glow behind the body: the bottom layer, painted when the layout changes and never per frame.
  const glow = make("canvas", "remote-glow"); glow.setAttribute("aria-hidden", "true"); let glowKey = "";
  const lookCanvas=make("canvas","remote-look");let lookTheme=null,lookAnimation=false,lookFrame=0,lookGeometry=null;
  const reduced=matchMedia("(prefers-reduced-motion: reduce)");
  make("div", "remote-grip-texture");
  make("div", "remote-deck"); const padDeck = make("div", "remote-deck remote-pad"); padDeck.hidden = true;
  const header = make("div", "remote-top");
  const lcd = make("button", "remote-lcd", "", header); lcd.type = "button"; lcd.setAttribute("aria-label", "Connection details");
  const lamp = make("span", "remote-lamp", "", lcd), heading = make("span", "remote-status-heading", "", lcd);
  make("span", "remote-heading", "REMOTE", heading);
  const name = make("span", "remote-name", "", heading), nickname = make("span", "remote-nickname", "PLAYER", name), seat = make("span", "remote-seat", "", name);
  const route = make("span", "remote-route", "", lcd), routeName = make("span", "remote-route-name", "NOT CONNECTED", route), routePing = make("span", "remote-route-ping", "", route);
  const readout = make("span", "remote-readout", "", lcd);
  const lines = Array.from({ length: 3 }, () => make("span", "remote-readout-line", "", readout));
  const notice = make("span", "remote-notice", "", lcd);
  const centreLamp = make("span", "remote-centre", "CENTER", lcd);
  centreLamp.setAttribute('aria-live','polite'); heading.insertBefore(centreLamp,name);
  let centreState = {centred:false};
  const centreHold = createCentreHold(), pointing = () => view?.hold === "point";
  function paintCentre(result = null) {
    centreState=demonstration ? remoteCentre(null) : result ?? remoteCentre(state.motion,centreState);
    glass.setCentre(centreState);
    // hold: 'point' (a phone pointed at the screen like a TV remote): no lamp, cue or tick for the
    // upright pose, which would contradict the game's own instructions.
    centreLamp.style.visibility=pointing()?'hidden':'';
    const prompt=!centreState.centred && centreState.tiltOff<=(centreLamp.dataset.state==='prompt'?18:12) && centreState.still;
    const word=centreState.centred?'CENTERED':prompt?(centreState.headingOff>0?'← CENTER?':'CENTER? →'):'CENTER';
    if(centreLamp.textContent!==word)centreLamp.textContent=word;
    centreLamp.dataset.state=centreState.centred?'lit':prompt?'prompt':'dark';
    centreLamp.setAttribute('aria-label',centreState.centred?'Centred':prompt?'Turn toward centre or press CENTER':'Not centred');
  }
  const keys = make("div", "remote-keys");
  const center = make("button", "remote-small", "CENTER", keys); center.type = "button"; center.dataset.remoteControl = "calibrate";
  center.setAttribute("aria-description", "Set forward while keeping tilt. Tap or hold for half a second.");
  let viewLabel = "Show turn speed in degrees per second";
  const page = make("button", "remote-small remote-view", "VIEW", keys); page.type = "button"; page.dataset.remoteControl = "remote.view"; page.setAttribute("aria-label", viewLabel);
  const viewKey = page;   // (paintLCD has a `page` of its own: the LCD's)
  const motion = document.getElementById("status-motion");
  const originalMotionClick = motion.onclick;
  motion.classList.add("remote-small"); motion.dataset.remoteControl = "remote.motion"; keys.append(motion);
  const menu = make("button", "remote-small", "MENU", keys); menu.type = "button"; menu.dataset.remoteControl = "options";
  const ready = document.querySelector(".remote-ready"), hint = document.querySelector(".remote-hint");
  const aim = make("div", "remote-aim"); aim.setAttribute("aria-label", "Motion display. Drag to aim when motion is off."); aim.dataset.remoteControl = "remote.aim";
  const glass = createMotionGlass(aim);
  glass.setDemonstration(demonstration);
  const flash = make("div", "remote-flash", "", aim); flash.setAttribute("role", "status");

  const well = make("div", "remote-well");
  const stick = make("button", "remote-stick", "", well); stick.type = "button"; stick.dataset.remoteControl = "stick.left"; stick.setAttribute("aria-label", "Move stick"); const cap = make("span", "remote-stick-cap", "", stick);
  const a = make("button", "remote-key remote-a", "A", well); a.type = "button"; a.dataset.remoteControl = "face.south";
  const b = make("button", "remote-key remote-b", "B", well); b.type = "button"; b.dataset.remoteControl = "face.east";
  make("div", "remote-brand", "CONTROLLER+");
  const statusCard = document.getElementById("status-card");
  let status = {}, shellSize = "", noticeTimer = 0, noticeText = "", noticeStarted = 0, visible = false;
  const pref = (key, fallback) => read("controller-remote-" + key) ?? fallback;
  // The player's saved Remote settings (hand, one or two keys, a stick) apply to any Remote,
  // with one exception: a game that puts the stick under the other thumb (stickHand: "other")
  // needs that stick and its keys as it names them, so they are shown as asked.
  const config = () => {
    if (practice) return { hand: pref("hand", "right"), buttons: 2, stick: false };
    const fixed = view?.stickHand === "other" && view.stick === true && Array.isArray(view.buttons);
    return { hand: pref("hand", view?.hand || "right"), buttons: fixed ? view.buttons.length : Number(pref("buttons", view?.buttons?.length || 2)),
      stick: fixed || String(pref("stick", view?.stick ? "on" : "off")) === "on", stickHand: fixed ? "other" : "same" };
  };
  function paintLook(now=performance.now()) {
    cancelAnimationFrame(lookFrame);lookFrame=0;
    if(!lookTheme||!lookGeometry)return;
    const {w,h,l,hand,path}=lookGeometry,t=lookTheme,moving=!practice&&lookAnimation&&!reduced.matches&&t.fx!=='none',ctx=lookCanvas.getContext('2d');
    // A still body is drawn at the screen's own density, up to 3x; one redrawn every frame at 2x.
    const dpr=Math.min(devicePixelRatio||1,moving?2:3);
    lookCanvas.width=Math.round(w*dpr);lookCanvas.height=Math.round(h*dpr);ctx.scale(dpr,dpr);ctx.save();ctx.clip(path);
    const gradient=ctx.createLinearGradient(0,0,w*.85,h);gradient.addColorStop(0,t.top);gradient.addColorStop(1,t.bottom);ctx.fillStyle=gradient;ctx.fill(path);
    ctx.strokeStyle=t.rim;ctx.lineWidth=5;ctx.stroke(path);
    // The LCD, motion glass, thumb deck and printed brand keep a stable backing.
    for(const r of remoteBacking(l,w,h,hand)){const mask=new Path2D();mask.rect(0,0,w,h);mask.addPath(roundRect(r.x,r.y,r.width,r.height,r.radius));ctx.clip(mask,'evenodd');}
    const body={width:w,height:h,outline:path};paintFinish(ctx,body,t,t.bodyId||'classic');if(moving)paintEffects(ctx,body,t,t.bodyId||'classic',now);ctx.restore();
    if(visible&&!document.hidden&&moving)lookFrame=requestAnimationFrame(paintLook);
  }
  function applyLook(t) {
    shell.style.opacity='0';
    Object.assign(lcd.style,{background:t.lcd,color:t.ink,borderColor:t.bezel});
    Object.assign(aim.style,{background:t.lcd,color:t.ink,borderColor:t.bezel});glass.setTheme(t);
    Object.assign(flash.style,{background:t.lcd,color:t.ink});
    for (const panel of element.querySelectorAll('.remote-deck:not(.remote-pad)')) panel.style.background=t.recess;
    element.querySelector('.remote-brand').style.color=t.print;
    // A and B have the gamepad's own colours for these letters, and its caps: lit from above. The
    // caps of a mixed look stay plain, because its letters are chosen for the plain colour.
    element.dataset.mixed=String(!!t.mixed);
    for(const [index,key] of [a,b].entries()){
      const i=REMOTE_CAPS[index];
      const color=t.buttons[i];
      Object.assign(key.style,{background:t.mixed?color:`linear-gradient(${shade(color,.3)},${color} 65%,${shade(color,-.24)})`,color:t.labels[i],borderColor:t.buttonRims?.[i]||shade(color,-.35),textShadow:'none'});
    }
    // The stick is drawn as every controller's: a well in the plastic and a ridged cap.
    stick.style.setProperty('--well',t.recess);cap.style.setProperty('--cap',t.stick);cap.style.setProperty('--cap-rim',t.stickRim||'transparent');
    paintLook();
  }
  function paintGlow(w, h, scale) {
    // The glow reaches past the body as far as the screen has room, and no further: the layer
    // never makes the page any larger. One glow point is one unit of the Remote's own scale.
    const parent = element.offsetParent, reach = Math.ceil(BODY_GLOW.extent * scale), room = v => Math.max(0, Math.min(reach, Math.floor(v)));
    const left = room(element.offsetLeft), top = room(element.offsetTop);
    const right = room((parent?.clientWidth ?? 0) - element.offsetLeft - w), bottom = room((parent?.clientHeight ?? 0) - element.offsetTop - h);
    const cut = seeThroughBody(lookTheme), dpr = Math.min(devicePixelRatio || 1, 3);
    const key = [w, h, scale, left, top, right, bottom, dpr, bodyGlowColor(lookTheme), cut].join("/");
    if (key === glowKey) return;
    glowKey = key;
    const width = w + left + right, height = h + top + bottom, density = bodyGlowDensity(dpr, cut);
    Object.assign(glow.style, { left: -left + "px", top: -top + "px", width: width + "px", height: height + "px" });
    glow.width = Math.max(1, Math.round(width * density)); glow.height = Math.max(1, Math.round(height * density));
    const ctx = glow.getContext("2d"), sx = glow.width / width, sy = glow.height / height;
    ctx.setTransform(sx, 0, 0, sy, sx * left, sy * top);
    paintBodyGlow(ctx, remoteBodyPath(w, h), lookTheme, { cut: cut ? remoteBodyPath(w, h) : null, unit: scale });
  }
  const glowStops = onPlayerGlow(() => layout());
  const ruler = document.createElement("canvas").getContext("2d");
  function layout() {
    const c = config(), w = element.clientWidth, h = element.clientHeight;
    if (!w || !h) return;
    const l = practice ? practiceRemoteLayout(w, h, c.hand, devicePixelRatio || 1) : remoteLayout(w, h, c), scale = l.scale;
    element.style.setProperty("--remote-scale", scale);
    element.dataset.orientation = l.landscape ? "landscape" : "portrait";
    paintGlow(w, h, scale);
    if (shellSize !== `${w}:${h}`) {
      shellSize = `${w}:${h}`; shell.setAttribute("viewBox", `0 0 ${w} ${h}`);
      const d = remoteOutline(w, h);
      shell.innerHTML = `<defs><linearGradient id="remote-plastic" x2=".85" y2="1"><stop stop-color="#e3e0d8"/><stop offset=".48" stop-color="#cac6bd"/><stop offset="1" stop-color="#aaa69e"/></linearGradient><linearGradient id="remote-edge" x2=".5" y2="1"><stop stop-color="#eeeae1"/><stop offset=".48" stop-color="#aaa59e"/><stop offset="1" stop-color="#79757a"/></linearGradient></defs><path class="remote-outline" d="${d}" fill="url(#remote-plastic)" stroke="url(#remote-edge)" stroke-width="6"/><path d="${d}" fill="none" stroke="#fff" stroke-opacity=".24" stroke-width="1" transform="translate(4 4) scale(${(w-8)/w} ${(h-8)/h})"/>`;
    }
    lookGeometry={w,h,l,hand:c.hand,path:remoteBodyPath(w,h)};paintLook();
    const put = (e, r) => Object.assign(e.style, { left: r.x + "px", top: r.y + "px", width: r.width + "px", height: r.height + "px" });
    put(header, l.header);
    put(keys, l.keys);
    aim.hidden = !!practice;
    if (practice) practice.display.place(element, l);
    else put(aim, l.aim);
    motion.setAttribute("aria-label", "MOTION");
    motion.setAttribute("aria-description", permission === "denied" ? "Motion permission help" : enabled && receiving && !paused ? "Turn motion off" : sampling === "stopped" ? "Retry motion" : "Turn motion on");
    motion.setAttribute("aria-pressed", String(enabled && receiving && !paused));
    if (!practice) glass.resize(aim.clientWidth, aim.clientHeight);
    // The other thumb's stick, when it sits apart in its corner, takes a touch anywhere there.
    padDeck.hidden = !l.pad; if (l.pad) put(padDeck, l.pad);
    // Upright beside a corner stick the small keys stand two by two. A narrow row of small keys
    // sets their words smaller (10 pixels need 58-pixel keys).
    keys.dataset.columns = String(l.keys.columns || 4);
    // CENTER, VIEW, MOTION, MENU, whichever way MOTION came back from the status card.
    if (motion.parentElement === keys && menu.parentElement === keys && motion.nextElementSibling !== menu) keys.insertBefore(motion, menu);
    const smallWidth = l.keys.columns === 2 ? (l.keys.width - 8) / 2 : practice ? (l.keys.width - 12) / 3 : (l.keys.width - 18) / 4;
    keys.style.setProperty("--remote-small-font", smallWidth < 58 ? Math.max(7, Math.floor(smallWidth / 5.8 * 10) / 10) + "px" : "10px");
    if (home) {
      ruler.font = 'bold 10px Pixel, monospace';
      home.style.fontSize = Math.min(10, (smallWidth - 12) * 10 / ruler.measureText(home.textContent).width) + "px";
    }
    const deck = element.querySelector(".remote-deck:not(.remote-pad)");
    put(deck, l.deck); deck.style.borderRadius = l.deck.radius + "px";
    element.style.setProperty("--remote-deck-left", l.deck.x + "px");
    element.style.setProperty("--remote-deck-width", l.deck.width + "px");
    const ribs = element.querySelector(".remote-grip-texture");
    ribs.hidden = l.landscape || h - l.deck.y - l.deck.height < 72;
    for (const [id, control] of [["stick", stick], ["a", a], ["b", b]]) {
      const r = l.controls[id]; control.hidden = !r;
      if (r) Object.assign(control.style, { left: r.x + "px", top: r.y + "px", width: r.size + "px", height: r.size + "px" });
    }
    element.dataset.hand = c.hand;
    element.dataset.stick = String(c.stick); element.dataset.buttons = c.buttons;
    if (detector.hand !== c.hand) detector.setHand(c.hand);
    // With PlayStation shapes shown, A and B are drawn as their shapes; a game's own word stays a word.
    const shapes = labelSet() === "playstation";
    for (const [key, fallback, index] of [[a,"A",0],[b,"B",1]]) {
      const label = view?.buttons?.[index]?.label || fallback, shape = shapes ? SHAPE_OF[label] : null;
      if (shape) key.innerHTML = shapeSVG(shape, "52%"); else key.textContent = label;
      key.setAttribute("aria-label", spokenLabel(shape || label));
      // One letter fills half its key, like the gamepad's; words are smaller.
      const width = l.controls[index ? "b" : "a"]?.size || 0, length = key.textContent.length;
      const size = Math.max(10, length > 1 ? (length > 8 ? 14 : length > 4 ? 20 : 22) * scale : width * .52);
      key.style.fontSize = size + "px";
      key.style.padding = 6 * scale + "px"; key.dataset.letter = fallback;
      // A word is never broken inside itself: on the smallest phones, where the key keeps shrinking
      // below the 10-pixel letters, the letters give way instead (to 8 pixels at the least).
      const room = width - 4 - 12 * scale;
      if (!shape && room > 0) {
        ruler.font = `800 ${size}px ${getComputedStyle(key).fontFamily}`;
        const widest = Math.max(...label.split(/\s+/).map(word => ruler.measureText(word).width)) * 1.05;
        if (widest > room) key.style.fontSize = Math.max(8, size * room / widest) + "px";
      }
    }
    const readyHidden = !enabled || !receiving || !!status.code;
    if (ready.hidden !== readyHidden) ready.hidden = readyHidden;
    const hintHidden = !!status.code || enabled && receiving;
    if (hint.hidden !== hintHidden) hint.hidden = hintHidden;
    const words = status.hint && !status.code ? status.hint : "Drag on the glass to aim. Use the buttons to play.";
    if (hint.textContent !== words) hint.textContent = words;
  }
  // DISCONNECT is ten letters on a key made for six. It is set in the lighter face and as
  // large as its key allows (7.125 pixels of width for each pixel of size), up to the 10 pixels
  // of the other keys; the key itself turns red, so its job is clear at any size.
  function fitExit() {
    viewKey.style.fontSize = !practice && viewKey.dataset.leaves === "true" && viewKey.clientWidth ? Math.max(6, Math.min(10, Math.floor((viewKey.clientWidth - 7) / 7.125 * 10) / 10)) + "px" : "";
  }
  function paintLCD() {
    clearTimeout(noticeTimer);
    // VIEW becomes BACK in Practice and DISCONNECT while the game is gone.
    const leaves = !!status.hostMissing, word = practice ? pairingLabel("BACK") : leaves ? "DISCONNECT" : "VIEW";
    if (viewKey.textContent !== word) {
      viewKey.textContent = word;
      viewKey.dataset.leaves = String(!!practice || leaves);
      if (practice || leaves) viewKey.insertAdjacentHTML("afterbegin", leaveMarkSVG(!practice));
      viewKey.setAttribute("aria-label", practice ? pairingLabel("Back") : leaves ? "Disconnect" : viewLabel);
      fitExit();
    }
    if (practice) return;
    let values = [];
    try { values = validateInstruments({ lcd: view ? view.instruments?.lcd ?? [] : status.lcd ?? [] }).lcd || []; } catch {}
    lines.forEach((line, i) => { line.textContent = values[i] || ""; line.hidden = !line.textContent; });
    paintCentre();
    const noGame = !status.connected || status.hostMissing;
    const motionCode = /^M[1-5]$/.test(status.code);
    const code = status.code && !motionCode ? status.code : "";
    const hasNotice = status.notice && !motionCode;
    const centrePrompt = !centreState.centred && view?.centre?.prompt;
    const hint = !noGame && !code && hasNotice ? status.hint || "" : "";
    if(hint !== noticeText){noticeText=hint;noticeStarted=performance.now();}
    // A notice uses its reserved row, paging long messages without hiding the
    // game's three LCD lines or sending the player elsewhere to read it.
    const feedbackNotice = /^(RUMBLE|SOUND) IS OFF\n/.test(hint);
    const pages = feedbackNotice ? hint.split("\n") : hint && hint.length<=40 ? [hint] : [];
    const page = pages.length ? Math.floor((performance.now()-noticeStarted)/LCD_PAGE_MS)%pages.length : 0;
    const shortNotice = pages[page] || "";
    // The game's own name for this player ("P1 RED") replaces the typed name and the seat number,
    // which may not match the game's numbering.
    nickname.textContent = status.label || status.name || "PLAYER";
    seat.textContent = !noGame && status.player && !status.label ? " · P" + status.player : "";
    const routeParts = (status.route || "").split(" · ");
    // Keep the measured route and ping on the small LCD; extra network details
    // remain available on MENU's connection screen.
    const ping = routeParts.slice(1).find(part => /^(?:<\s*)?\d+(?:\.\d+)?\s*ms$/i.test(part));
    // In a room whose game is gone, the screen names the red key; with no room, the way to one.
    routeName.textContent = status.ended ? ENDED[status.ended] || "NOT CONNECTED" : leaves ? "GAME NOT RESPONDING" : noGame ? "NO GAME CONNECTED" : routeParts[0].toUpperCase();
    routePing.textContent = !noGame && ping ? " · " + ping.toUpperCase() : "";
    notice.textContent = leaves ? "DISCONNECT TO LEAVE" : noGame ? "MENU → SCAN QR" : code ? `${code} · MENU FOR DETAILS` : shortNotice || centrePrompt || (hasNotice && status.hint ? "MENU FOR DETAILS" : "");
    notice.hidden = false; notice.style.visibility = notice.textContent ? "visible" : "hidden";
    readout.hidden = !values.length || noGame;
    lcd.toggleAttribute("data-practice-hint", !!home && status.practiceHint);
    if (home && status.practiceHint) {
      routeName.textContent = pairingLabel("NO COMPUTER HERE?");
      notice.textContent = pairingLabel("PRESS PRACTICE");
    }
    lamp.dataset.link = status.link || "off";
    lcd.setAttribute("aria-label", ["Connection details", status.label || status.name || "PLAYER", name.textContent, route.textContent, notice.textContent, values.length ? "Game screen: " + values.join(" · ") : ""].filter(Boolean).join(". "));
    if (shortNotice && visible) {
      status.onNoticePage?.({ hint, page, pages: pages.length });
      if(pages.length>1)noticeTimer=setTimeout(paintLCD,LCD_PAGE_MS-(performance.now()-noticeStarted)%LCD_PAGE_MS+1);
    }
  }
  function paintPointer() { glass.pointer(state.axes[2], state.axes[3]); }
  function emit(at) { if (!paused) onChange(structuredClone(state), { at: at ?? performance.now() }); }
  function report() {
    const tilt = !available() ? "unavailable" : enabled ? "on" : permission;
    const key = `${tilt}:${receiving}:${paused}:${sampling}`; if (key === lastReport) return; lastReport = key;
    onMotion({ tilt, receiving: enabled && receiving && !paused });
    if (!paused) onStatus(!available() ? "M3" : enabled ? receiving ? null : "M4" : permission === "denied" ? "M2" : permission === "needs-permission" ? "M1" : "M5");
    aim.dataset.touch = String(!enabled || !receiving);
    paintMotionState();
    layout();
  }
  function paintMotionState() {
    glass.setState(paused ? "paused" : !available() ? "unavailable" : enabled ? receiving ? "on" : sampling : permission);
  }
  function loseSamples() {
    centreHold.reset();
    sampledPose = null; lastRateAt = rotatingSince = null; rotationSincePose = 0;
    state.axes[2] = state.axes[3] = 0;
    paintPointer();
    receiving = false; sampling = "stopped"; pose = null; delete state.motion;
    detector.raw = null; detector.cancel(); detector.pointer = [0,0]; detector.lastT = null; detector.armed = false; detector.calmSince = null;
    paintCentre(); emit(); report();
  }
  // When the page already has permission, following it isn't a new player choice.
  async function toggleMotion({ retry = false, enabled: requested, allowed = false } = {}) {
    if (requested === false || requested !== true && enabled && receiving) {
      enabled = false;
      if (!allowed) onMotionChoice(false);
      permission = "off"; stopSensor(); clearTimeout(watchdog); loseSamples(); sampling = "off"; report(); return;
    }
    if (!available()) { enabled = false; stopSensor(); receiving = false; pose = null; delete state.motion; emit(); return report(); }
    if (permission === "denied" && !retry && !allowed) return onMotionHelp?.();
    try {
      if (!allowed && !await requestMotionPermission()) throw new Error("denied");
      if (!allowed) onMotionChoice(true);
      enabled = true; permission = "off"; receiving = false; sampling = "starting"; pose = null; detector.reset(); startSensor();
      clearTimeout(watchdog); watchdog = setTimeout(loseSamples, 1200);
    } catch { enabled = false; stopSensor(); permission = "denied"; sampling = "off"; pose = null; delete state.motion; }
    report();
  }
  let centerTimer = 0, centerHeld = false, centerPointer = null, centerKey = null;
  function recenter(at) {
    state.axes[2] = state.axes[3] = 0; paintPointer();
    // Orientation events can be newer than the last DeviceMotion event. Center
    // the current hand pose immediately, without waiting for the next sample.
    if (enabled && pose) detector.raw = pose;
    const event = detector.center(at);
    if (state.motion && enabled && receiving && pose && detector.anchor) {
      const halfYaw=detector.anchor[0]/2;
      state.motion.orientation=multiplyQuaternion([0,0,Math.sin(halfYaw),Math.cos(halfYaw)],pose);
      glass.orientation(state.motion.orientation);
    }
    paintCentre(); emit(at); onEvent(event.event, event.payload); onPress("small");
  }
  center.addEventListener("pointerdown", e => {
    if (paused || centerPointer !== null || centerKey !== null || e.button > 0) return;
    center.classList.add("pressed"); centerPointer = e.pointerId; centerHeld = false; center.setPointerCapture(e.pointerId);
    centerTimer = setTimeout(() => { centerHeld = true; recenter(performance.now()); }, 500);
  }, { signal: abort.signal });
  const endCenter = e => {
    if (centerPointer !== e.pointerId) return;
    clearTimeout(centerTimer); center.classList.remove("pressed"); centerPointer = null;
  };
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) center.addEventListener(type, endCenter, { signal: abort.signal });
  center.onclick = e => {
    if (paused) return;
    if (centerHeld && e.detail) { centerHeld = false; return; }
    recenter(inputTime(e));
  };
  center.addEventListener("contextmenu", e => e.preventDefault(), { signal: abort.signal });
  center.addEventListener("keydown", e => {
    if (!["Enter", " "].includes(e.key)) return;
    e.preventDefault();
    if (paused || e.repeat || centerKey !== null || centerPointer !== null) return;
    center.classList.add("pressed"); centerKey = e.key; centerHeld = false;
    centerTimer = setTimeout(() => { centerHeld = true; recenter(performance.now()); }, 500);
  }, { signal: abort.signal });
  center.addEventListener("keyup", e => {
    if (e.key !== centerKey) return;
    e.preventDefault(); center.classList.remove("pressed"); clearTimeout(centerTimer); centerKey = null;
    if (!paused && !centerHeld) recenter(inputTime(e));
    centerHeld = false;
  }, { signal: abort.signal });
  center.addEventListener("blur", () => { if (centerKey !== null) { clearTimeout(centerTimer); centerKey = null; centerHeld = false; } }, { signal: abort.signal });
  const pressMotion = () => { onPress("small"); toggleMotion(); };
  motion.onclick = pressMotion;
  // A press keeps the meaning it began with: one that began as VIEW never leaves the room, and
  // one that began as DISCONNECT does nothing if the game came back before it ended.
  let pageLeaves = false;
  page.addEventListener("pointerdown", () => { pageLeaves = !!status.hostMissing; }, { signal: abort.signal });
  page.onclick = e => {
    if (practice) { onPress("small"); practice.close(); return; }
    const leaves = !!status.hostMissing;
    if (e.detail && pageLeaves !== leaves) return;
    onPress("small");
    if (leaves) onDisconnect(); else { viewLabel = glass.next(); page.setAttribute("aria-label", viewLabel); }
  };
  menu.onclick = () => { onPress("small"); onMenu(); };
  lcd.onclick = () => { onPress("small"); onDetails(); };
  let sampledPose = null, lastRateAt = null, rotationSincePose = 0, rotatingSince = null;
  function sample(e) {
    if (paused || !enabled || document.hidden || !pose) return;
    const motion = browserMotion(e, pose); if (!motion) return;
    const t = inputTime(e);
    const speed = Math.hypot(...motion.gyro);
    const changed = !sampledPose || pose.some((v,i)=>Math.abs(v-sampledPose[i]) > .00001);
    if (changed || speed < .05 || t-lastRateAt > 250 || t <= lastRateAt) {
      rotatingSince = null;
      rotationSincePose = 0;
    } else {
      rotatingSince ??= lastRateAt;
      rotationSincePose += speed * (t-lastRateAt)/1000;
    }
    sampledPose = pose; lastRateAt = t;
    // A short swing can fall between orientation samples. Only a sustained
    // contradiction between rotation rate and pose indicates a frozen sensor.
    if (rotatingSince != null && t-rotatingSince >= 250 && rotationSincePose > .12) {
      loseSamples(); return;
    }
    const result = detector.sample({ t, orientation: pose, ...motion }); if (!result) return;
    receiving = true; sampling = "on"; clearTimeout(watchdog); watchdog = setTimeout(loseSamples, 1200);
    state.motion = result.motion;
    if (practice) {
      emit(t);
      for (const event of result.events) onEvent(event.event, event.payload);
      report();
      return;
    }
    paintCentre(result.centre); [state.axes[2], state.axes[3]] = result.pointer;
    glass.sample(inputTime(e), result.motion, centreState); paintPointer(); emit(inputTime(e));
    if (centreHold.update(centreState, inputTime(e), demonstration || pointing())) onCentre();
    for (const event of result.events) {
      onEvent(event.event, event.payload);
      if (event.event === "swing") { flash.textContent = `SWING ${Math.round(event.payload.power * 100)}%`; flash.classList.add("on"); clearTimeout(flashTimer); flashTimer = setTimeout(() => flash.classList.remove("on"), 350); }
    }
    report();
  }
  // Chrome fires deviceorientation only once the phone has turned a tenth of a degree, so a slow aim
  // arrived in little steps. Where the browser has it (Chrome on Android), the same orientation
  // comes from RelativeOrientationSensor, 60 times a second without steps (checked on Android
  // Chrome 134: the same quaternion, in the same frame, as deviceorientation's angles give).
  // deviceorientation stays in use wherever that sensor is missing, refused, failing or silent.
  function startSensor() {
    if (sensor || typeof globalThis.RelativeOrientationSensor !== "function") return;
    try {
      const next = new globalThis.RelativeOrientationSensor({ frequency: 60, referenceFrame: "device" });
      next.addEventListener("reading", () => {
        const q = next.quaternion;
        if (sensor !== next || !enabled || paused || !q || q.length !== 4 || ![...q].every(Number.isFinite)) return;
        const n = Math.hypot(...q);
        if (Math.abs(n - 1) > .01) return;
        pose = [q[0] / n, q[1] / n, q[2] / n, q[3] / n]; sensorAt = performance.now();
      });
      next.addEventListener("error", () => { if (sensor === next) stopSensor(); });
      sensor = next;
      next.start();
    } catch { stopSensor(); }
  }
  function stopSensor() { const old = sensor; sensor = null; sensorAt = -Infinity; try { old?.stop(); } catch {} }
  abort.signal.addEventListener("abort", stopSensor);
  window.addEventListener("deviceorientation", e => { if (enabled && !paused && performance.now() - sensorAt > 250) pose = browserOrientation(e); }, { signal: abort.signal });
  window.addEventListener("devicemotion", sample, { signal: abort.signal });
  // Browsers stop the sensors of a hidden page.
  document.addEventListener("visibilitychange", () => { if (document.hidden) detector.restart(); }, { signal: abort.signal });
  const updateTouch = (e, touch) => {
    if (touch.id === "stick.left") {
      const r = stick.getBoundingClientRect(), travel = r.width * .2;
      [state.axes[0], state.axes[1]] = touchStickVector([e.clientX,e.clientY], [r.x+r.width/2,r.y+r.height/2], r.width/2);
      cap.style.transform = `translate(${state.axes[0] * travel}px,${state.axes[1] * travel}px)`;
    } else if (touch.id === "remote.aim" && (!enabled || !receiving)) {
      const r = aim.getBoundingClientRect(); state.axes[2] = clamp((e.clientX - r.x) / r.width * 2 - 1); state.axes[3] = clamp((e.clientY - r.y) / r.height * 2 - 1); paintPointer();
    }
    emit(inputTime(e));
  };
  element.addEventListener("pointerdown", e => {
    if (paused) return;
    // A touch anywhere in the stick's corner takes the stick.
    const control = e.target.closest("[data-remote-control]") || (e.target.closest(".remote-pad") && !padDeck.hidden ? stick : null); if (!control || control.hidden) return;
    const id = control.dataset.remoteControl;
    if (["calibrate", "options", "remote.view", "remote.motion"].includes(id) || control === lcd) return;
    if (id === "remote.aim" && enabled && receiving) return;
    if ((id === "stick.left" || id === "remote.aim") && [...touches.values()].some(t=>t.id===id)) return;
    e.preventDefault(); control.setPointerCapture(e.pointerId); touches.set(e.pointerId, { id, control });
    if (id.startsWith("face.")) { state.buttons[id === "face.south" ? 0 : 1] = 1; control.classList.add("pressed"); onPress("button"); }
    updateTouch(e, touches.get(e.pointerId));
  }, { signal: abort.signal });
  element.addEventListener("pointermove", e => { const touch = touches.get(e.pointerId); if (touch) { e.preventDefault(); updateTouch(e, touch); } }, { signal: abort.signal });
  function end(e) {
    const touch = touches.get(e.pointerId); if (!touch) return; touches.delete(e.pointerId);
    touch.control.classList.remove("pressed");
    if (touch.id.startsWith("face.") && ![...touches.values()].some(t => t.id === touch.id)) state.buttons[touch.id === "face.south" ? 0 : 1] = 0;
    if (touch.id === "stick.left") { state.axes[0] = state.axes[1] = 0; cap.style.transform = ""; }
    emit(inputTime(e));
  }
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) element.addEventListener(type, end, { signal: abort.signal });
  for (const [key, index] of [[a,0],[b,1]]) {
    key.addEventListener("click", e => {
      if (practice && !paused && e.detail === 0) {
        onPress("button");
        state.buttons[index] = 1; emit(); state.buttons[index] = 0; emit();
      }
    }, { signal: abort.signal });
    key.addEventListener("keydown", e => { if (!paused && [" ","Enter"].includes(e.key)) { e.preventDefault(); state.buttons[index] = 1; key.classList.add("pressed"); emit(inputTime(e)); } }, { signal: abort.signal });
    key.addEventListener("keyup", e => { if ([" ","Enter"].includes(e.key)) { state.buttons[index] = 0; key.classList.remove("pressed"); emit(inputTime(e)); } }, { signal: abort.signal });
  }
  const resize = new ResizeObserver(() => { layout(); fitExit(); }); resize.observe(element);
  layout();
  const neutral = () => { center.classList.remove("pressed"); clearTimeout(centerTimer); centerPointer = null; centerKey = null; centerHeld = false; touches.clear(); state.buttons.fill(0); state.axes.fill(0); delete state.motion; centreHold.reset(); paintCentre(); cap.style.transform = ""; a.classList.remove("pressed"); b.classList.remove("pressed"); detector.cancel(); detector.armed = false; detector.calmSince = null; };
  return {
    setPractice(value, key = null) {
      if (!practice && !value && !home && !key) return;
      home?.remove();
      home = key;
      if (home) { home.classList.add("remote-small"); home.dataset.remoteControl = "practice"; keys.insertBefore(home, menu); }
      glass.setMotionHint(home ? pairingLabel("MENU → CONTROLS → MOTION") : "");
      practice = value;
      element.toggleAttribute("data-practice", !!value);
      lcd.setAttribute("aria-hidden", String(!!value));
      lcd.tabIndex = value ? -1 : 0;
      neutral(); paintLCD(); layout();
    },
    setTheme(theme,animation=false) {lookTheme=theme;lookAnimation=animation;applyLook(theme);layout();},
    get motion() { return { tilt: !available() ? "unavailable" : enabled ? "on" : permission, receiving: enabled && receiving && !paused }; },
    get enabled() { return enabled; }, toggleMotion,
    setVisible(value) {
      visible=!!value;
      if (visible && !practice && !home) { keys.append(motion); keys.append(menu); motion.classList.add("remote-small"); motion.dataset.remoteControl = "remote.motion"; motion.onclick = pressMotion; }
      else if (statusCard) { statusCard.append(motion); motion.classList.remove("remote-small"); delete motion.dataset.remoteControl; motion.onclick = originalMotionClick; }
      paintLCD();paintLook();
    },
    setView(value) { view = value?.kind === "remote" ? value : null; detector.autoCentre = view?.autoCentre === true; glass.setPointing(pointing()); glass.setAimAt(view?.aimAt ?? null); paintLCD(); layout(); },
    setStatus(value) {
      status = { ...status, ...value };
      paintLCD(); layout();
    },
    refresh() { neutral(); paintMotionState(); layout(); emit(); },
    neutral,
    setPaused(value) { if (paused === !!value) { paintMotionState(); return; } paused = !!value; if (paused) { neutral(); stopSensor(); pose = null; detector.raw = null; receiving = false; clearTimeout(watchdog); } else { if (enabled) { startSensor(); clearTimeout(watchdog); sampling = "starting"; watchdog = setTimeout(loseSamples,1200); } emit(); } report(); },
    targets() { return [...element.querySelectorAll('[data-remote-control]')].filter(e => !e.hidden).map(e => { const r = e.getBoundingClientRect(), id = e.dataset.remoteControl; return { id, kind: id === "stick.left" ? "stick" : id === "remote.aim" ? "aim" : "button", label: e.getAttribute("aria-label") || e.textContent, rect: [r.x,r.y,r.width,r.height], center: [r.x+r.width/2,r.y+r.height/2], ...(id === "stick.left" ? { drag: { x: [r.width*.5,0], y: [0,r.height*.5] } } : {}) }; }); },
    destroy() { glowStops();cancelAnimationFrame(lookFrame);abort.abort(); resize.disconnect(); clearTimeout(watchdog); clearTimeout(flashTimer); clearTimeout(centerTimer); clearTimeout(noticeTimer); glass.destroy(); if (statusCard) { motion.classList.remove("remote-small"); delete motion.dataset.remoteControl; motion.onclick = originalMotionClick; statusCard.append(motion); } element.replaceChildren(); },
  };
}
