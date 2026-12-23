import { paintPlastic, paintFinish, paintEffects, roundRect } from "./gamepad-paint.mjs";
import { remoteLayout, remoteOutline, remoteBodyPath } from "./remote-layout.mjs";
import { paintBodyGlow, bodyGlowColor, bodyGlowDensity, seeThroughBody, BODY_GLOW } from "./body-glow.mjs";
import { createMotionGlass } from "./remote-motion-glass.mjs";
import { createCentreHold } from "./remote-centre-feedback.mjs";
import { LCD_PAGE_MS } from "./lcd-text.mjs";
import { touchStickVector } from "./gamepad-layout.mjs";
import { NEUTRAL, clamp } from "../src/controls.mjs";
import { remoteCentre, RemoteMotion, browserOrientation, browserMotion, multiplyQuaternion } from "../src/remote.mjs";
import { inputTime } from "./input-time.mjs";
import { SHAPE_OF, shapeSVG, spokenLabel } from "./face-shapes.mjs";
import { validateInstruments } from "../src/protocol.mjs";

export function createRemote({ element, read, onChange, onEvent, onMotion, onStatus, onMenu, onDetails, onMotionHelp, onPress = () => {}, onCentre = () => {}, demonstration = false, labelSet = () => "standard" }) {
  const detector = new RemoteMotion(), state = NEUTRAL(), abort = new AbortController();
  let paused = true, enabled = false, receiving = false, pose = null, watchdog = null, view = null, touches = new Map(), flashTimer, lastReport = "", sampling = "off";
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
  make("div", "remote-deck");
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
  const centreHold = createCentreHold();
  function paintCentre(result = null) {
    centreState=demonstration ? remoteCentre(null) : result ?? remoteCentre(state.motion,centreState);
    glass.setCentre(centreState);
    const prompt=!centreState.centred && centreState.tiltOff<=(centreLamp.dataset.state==='prompt'?18:12) && centreState.still;
    const word=centreState.centred?'CENTERED':prompt?(centreState.headingOff>0?'← CENTER?':'CENTER? →'):'CENTER';
    if(centreLamp.textContent!==word)centreLamp.textContent=word;
    centreLamp.dataset.state=centreState.centred?'lit':prompt?'prompt':'dark';
    centreLamp.setAttribute('aria-label',centreState.centred?'Centred':prompt?'Turn toward centre or press CENTER':'Not centred');
  }
  const keys = make("div", "remote-keys");
  const center = make("button", "remote-small", "CENTER", keys); center.type = "button"; center.dataset.remoteControl = "calibrate";
  center.setAttribute("aria-description", "Set forward while keeping tilt. Tap or hold for half a second.");
  const page = make("button", "remote-small remote-view", "VIEW", keys); page.type = "button"; page.dataset.remoteControl = "remote.view"; page.setAttribute("aria-label", "Show turn speed in degrees per second");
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
  const config = () => ({ hand: pref("hand", view?.hand || "right"), buttons: Number(pref("buttons", view?.buttons?.length || 2)), stick: String(pref("stick", view?.stick ? "on" : "off")) === "on" });
  function paintLook(now=performance.now()) {
    cancelAnimationFrame(lookFrame);lookFrame=0;
    if(!lookTheme||!lookGeometry)return;
    const {w,h,l,path}=lookGeometry,t=lookTheme,moving=lookAnimation&&!reduced.matches&&t.fx!=='none',ctx=lookCanvas.getContext('2d');
    // A still body is drawn at the screen's own density, up to 3x; one redrawn every frame at 2x.
    const dpr=Math.min(devicePixelRatio||1,moving?2:3);
    lookCanvas.width=Math.round(w*dpr);lookCanvas.height=Math.round(h*dpr);ctx.scale(dpr,dpr);ctx.save();ctx.clip(path);
    const gradient=ctx.createLinearGradient(0,0,w*.85,h);gradient.addColorStop(0,t.top);gradient.addColorStop(1,t.bottom);ctx.fillStyle=gradient;ctx.fill(path);
    ctx.strokeStyle=t.rim;ctx.lineWidth=5;ctx.stroke(path);
    // The LCD, motion glass, thumb deck and printed brand keep a stable backing.
    for(const r of [l.header,l.keys,l.aim,l.deck,{x:0,y:h-28,width:w,height:28}]){const mask=new Path2D();mask.rect(0,0,w,h);mask.addPath(roundRect(r.x-2,r.y-2,r.width+4,r.height+4,8));ctx.clip(mask,'evenodd');}
    const body={width:w,height:h,outline:path};paintFinish(ctx,body,t,t.bodyId||'classic');if(lookAnimation&&!reduced.matches)paintEffects(ctx,body,t,t.bodyId||'classic',now);ctx.restore();
    if(visible&&!document.hidden&&lookAnimation&&!reduced.matches&&t.fx!=='none')lookFrame=requestAnimationFrame(paintLook);
  }
  function applyLook(t) {
    shell.style.opacity='0';
    Object.assign(lcd.style,{background:t.lcd,color:t.ink,borderColor:t.bezel});
    Object.assign(aim.style,{background:t.lcd,color:t.ink,borderColor:t.bezel});glass.setTheme(t);
    Object.assign(flash.style,{background:t.lcd,color:t.ink});
    element.querySelector('.remote-deck').style.background=t.recess;
    element.querySelector('.remote-brand').style.color=t.print;
    for(const [key,i]of [[a,2],[b,1]])Object.assign(key.style,{background:t.buttons[i],color:t.labels[i],borderColor:t.buttonRims?.[i]||t.dpad,textShadow:'none'});
    Object.assign(stick.style,{background:t.dpad,borderColor:t.stickRim||t.recess});cap.style.background=t.stick;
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
  function layout() {
    const c = config(), w = element.clientWidth, h = element.clientHeight;
    if (!w || !h) return;
    const l = remoteLayout(w, h, c), scale = l.scale;
    element.style.setProperty("--remote-scale", scale);
    element.dataset.orientation = l.landscape ? "landscape" : "portrait";
    paintGlow(w, h, scale);
    if (shellSize !== `${w}:${h}`) {
      shellSize = `${w}:${h}`; shell.setAttribute("viewBox", `0 0 ${w} ${h}`);
      const d = remoteOutline(w, h);
      shell.innerHTML = `<defs><linearGradient id="remote-plastic" x2=".85" y2="1"><stop stop-color="#e3e0d8"/><stop offset=".48" stop-color="#cac6bd"/><stop offset="1" stop-color="#aaa69e"/></linearGradient><linearGradient id="remote-edge" x2=".5" y2="1"><stop stop-color="#eeeae1"/><stop offset=".48" stop-color="#aaa59e"/><stop offset="1" stop-color="#79757a"/></linearGradient></defs><path class="remote-outline" d="${d}" fill="url(#remote-plastic)" stroke="url(#remote-edge)" stroke-width="6"/><path d="${d}" fill="none" stroke="#fff" stroke-opacity=".24" stroke-width="1" transform="translate(4 4) scale(${(w-8)/w} ${(h-8)/h})"/>`;
    }
    lookGeometry={w,h,l,path:remoteBodyPath(w,h)};paintLook();
    const put = (e, r) => Object.assign(e.style, { left: r.x + "px", top: r.y + "px", width: r.width + "px", height: r.height + "px" });
    put(header, l.header);
    put(keys, l.keys);
    put(aim, l.aim);
    motion.setAttribute("aria-label", "MOTION");
    motion.setAttribute("aria-description", permission === "denied" ? "Motion permission help" : enabled && receiving && !paused ? "Turn motion off" : sampling === "stopped" ? "Retry motion" : "Turn motion on");
    motion.setAttribute("aria-pressed", String(enabled && receiving && !paused));
    glass.resize(aim.clientWidth, aim.clientHeight);
    const deck = element.querySelector(".remote-deck");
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
      key.style.fontSize = Math.max(10, (key.textContent.length > 8 ? 14 : key.textContent.length > 4 ? 20 : key.textContent.length > 1 ? 22 : 32) * scale) + "px";
      key.style.padding = 6 * scale + "px"; key.dataset.letter = fallback;
    }
    const readyHidden = !enabled || !receiving || !!status.code;
    if (ready.hidden !== readyHidden) ready.hidden = readyHidden;
    const hintHidden = !!status.code || enabled && receiving;
    if (hint.hidden !== hintHidden) hint.hidden = hintHidden;
    const words = status.hint && !status.code ? status.hint : "Drag on the glass to aim. Use the buttons to play.";
    if (hint.textContent !== words) hint.textContent = words;
  }
  function paintLCD() {
    clearTimeout(noticeTimer);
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
    const feedbackNotice = /^(RUMBLE|SOUND) IS OFF\nMENU > GAME /.test(hint);
    const pages = feedbackNotice ? hint.split("\n") : hint && hint.length<=40 ? [hint] : [];
    const page = pages.length ? Math.floor((performance.now()-noticeStarted)/LCD_PAGE_MS)%pages.length : 0;
    const shortNotice = pages[page] || "";
    nickname.textContent = status.name || "PLAYER";
    seat.textContent = !noGame && status.player ? " · P" + status.player : "";
    const routeParts = (status.route || "").split(" · ");
    // Keep the measured route and ping on the small LCD; extra network details
    // remain available on MENU's connection screen.
    const ping = routeParts.slice(1).find(part => /^(?:<\s*)?\d+(?:\.\d+)?\s*ms$/i.test(part));
    routeName.textContent = noGame ? "NO GAME CONNECTED" : routeParts[0].toUpperCase();
    routePing.textContent = !noGame && ping ? " · " + ping.toUpperCase() : "";
    notice.textContent = noGame ? "MENU → SCAN QR" : code ? `${code} · MENU FOR DETAILS` : shortNotice || centrePrompt || (hasNotice && status.hint ? "MENU → DETAILS" : "");
    notice.hidden = false; notice.style.visibility = notice.textContent ? "visible" : "hidden";
    readout.hidden = !values.length || noGame;
    lamp.dataset.link = status.link || "off";
    lcd.setAttribute("aria-label", ["Connection details", status.name || "PLAYER", name.textContent, route.textContent, notice.textContent, values.length ? "Game screen: " + values.join(" · ") : ""].filter(Boolean).join(". "));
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
  async function toggleMotion({ retry = false, enabled: requested } = {}) {
    if (requested === false || requested !== true && enabled && receiving) { enabled = false; permission = "off"; clearTimeout(watchdog); loseSamples(); sampling = "off"; report(); return; }
    if (!available()) { enabled = false; receiving = false; pose = null; delete state.motion; emit(); return report(); }
    if (permission === "denied" && !retry) return onMotionHelp?.();
    try {
      // Start both requests in this user gesture, before awaiting either result (Safari).
      const results = await Promise.all([globalThis.DeviceOrientationEvent, globalThis.DeviceMotionEvent].map(api => typeof api?.requestPermission === "function" ? api.requestPermission() : "granted"));
      if (results.some(result => result !== "granted")) throw new Error("denied");
      enabled = true; permission = "off"; receiving = false; sampling = "starting"; pose = null; detector.reset();
      clearTimeout(watchdog); watchdog = setTimeout(loseSamples, 1200);
    } catch { enabled = false; permission = "denied"; sampling = "off"; pose = null; delete state.motion; }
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
  page.onclick = () => { page.setAttribute("aria-label", glass.next()); onPress("small"); };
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
    state.motion = result.motion; paintCentre(result.centre); [state.axes[2], state.axes[3]] = result.pointer;
    glass.sample(inputTime(e), result.motion, centreState); paintPointer(); emit(inputTime(e));
    if (centreHold.update(centreState, inputTime(e), demonstration)) onCentre();
    for (const event of result.events) {
      onEvent(event.event, event.payload);
      if (event.event === "swing") { flash.textContent = `SWING ${Math.round(event.payload.power * 100)}%`; flash.classList.add("on"); clearTimeout(flashTimer); flashTimer = setTimeout(() => flash.classList.remove("on"), 350); }
    }
    report();
  }
  window.addEventListener("deviceorientation", e => { if (enabled && !paused) pose = browserOrientation(e); }, { signal: abort.signal });
  window.addEventListener("devicemotion", sample, { signal: abort.signal });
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
    const control = e.target.closest("[data-remote-control]"); if (!control || control.hidden) return;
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
    key.addEventListener("keydown", e => { if (!paused && [" ","Enter"].includes(e.key)) { e.preventDefault(); state.buttons[index] = 1; key.classList.add("pressed"); emit(inputTime(e)); } }, { signal: abort.signal });
    key.addEventListener("keyup", e => { if ([" ","Enter"].includes(e.key)) { state.buttons[index] = 0; key.classList.remove("pressed"); emit(inputTime(e)); } }, { signal: abort.signal });
  }
  const resize = new ResizeObserver(layout); resize.observe(element);
  layout();
  const neutral = () => { center.classList.remove("pressed"); clearTimeout(centerTimer); centerPointer = null; centerKey = null; centerHeld = false; touches.clear(); state.buttons.fill(0); state.axes.fill(0); delete state.motion; centreHold.reset(); paintCentre(); cap.style.transform = ""; a.classList.remove("pressed"); b.classList.remove("pressed"); detector.cancel(); detector.armed = false; detector.calmSince = null; };
  return {
    setTheme(theme,animation=false) {lookTheme=theme;lookAnimation=animation;applyLook(theme);layout();},
    get motion() { return { tilt: !available() ? "unavailable" : enabled ? "on" : permission, receiving: enabled && receiving && !paused }; },
    get enabled() { return enabled; }, toggleMotion,
    setVisible(value) {
      visible=!!value;
      if (visible) { keys.append(motion); keys.append(menu); motion.classList.add("remote-small"); motion.dataset.remoteControl = "remote.motion"; motion.onclick = pressMotion; }
      else if (statusCard) { statusCard.append(motion); motion.classList.remove("remote-small"); delete motion.dataset.remoteControl; motion.onclick = originalMotionClick; }
      paintLCD();paintLook();
    },
    setView(value) { view = value?.kind === "remote" ? value : null; detector.autoCentre = view?.autoCentre === true; paintLCD(); layout(); },
    setStatus(value) {
      status = { ...status, ...value };
      paintLCD(); layout();
    },
    refresh() { neutral(); paintMotionState(); layout(); emit(); },
    neutral,
    setPaused(value) { if (paused === !!value) { paintMotionState(); return; } paused = !!value; if (paused) { neutral(); pose = null; detector.raw = null; receiving = false; clearTimeout(watchdog); } else { if (enabled) { clearTimeout(watchdog); sampling = "starting"; watchdog = setTimeout(loseSamples,1200); } emit(); } report(); },
    targets() { return [...element.querySelectorAll('[data-remote-control]')].filter(e => !e.hidden).map(e => { const r = e.getBoundingClientRect(), id = e.dataset.remoteControl; return { id, kind: id === "stick.left" ? "stick" : id === "remote.aim" ? "aim" : "button", label: e.getAttribute("aria-label") || e.textContent, rect: [r.x,r.y,r.width,r.height], center: [r.x+r.width/2,r.y+r.height/2], ...(id === "stick.left" ? { drag: { x: [r.width*.5,0], y: [0,r.height*.5] } } : {}) }; }); },
    destroy() { cancelAnimationFrame(lookFrame);abort.abort(); resize.disconnect(); clearTimeout(watchdog); clearTimeout(flashTimer); clearTimeout(centerTimer); clearTimeout(noticeTimer); glass.destroy(); if (statusCard) { motion.classList.remove("remote-small"); delete motion.dataset.remoteControl; motion.onclick = originalMotionClick; statusCard.append(motion); } element.replaceChildren(); },
  };
}
