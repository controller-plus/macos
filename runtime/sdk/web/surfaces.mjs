import { LCD_PAGE_MS } from "./lcd-text.mjs";
// Wheel and flight modes for the browser controller, drawn on a canvas and driven by touch and
// the phone's motion sensors. Both send an ordinary gamepad, the same mapping the Controller+
// apps use, so every game understands them:
//   wheel:  stick.left.x steers, trigger.right is gas, trigger.left is brake
//   flight: stick.left.x rolls, stick.left.y pitches (pull = climb), stick.right.y is the
//           throttle (pushed up = full), trigger.left brakes, face.south fires
//   both:   the D-pad, the face keys, the shoulders, select and start, or in their place the one or
//           two big buttons a game asks for on each side (a view's `cockpit`)
//
// The gas stays where the thumb leaves it, so that thumb is free for the buttons; the player can have
// it spring back like a pedal instead. The brake wins while it is held. Whatever takes the wheel out
// of the player's hands (the menu, START, a hidden page, another controller), and a game or its
// connection that comes or goes, drops the gas to zero. The flight throttle always stays, and pulled
// below zero it brakes until it is let go.
//
// Tilt works from the phone's gravity vector, so it does not depend on how a browser signs its
// axes or which way the phone is turned: steering is the change of the gravity direction in the
// screen plane since the last CENTER/LEVEL. Without motion permission, drag the wheel or the
// instrument instead.
//
// Feel, as in the native apps: every motion sample is used (no throttling); the tilt angle goes
// through a one-euro filter in degrees (still hands are steady, fast turns stay sharp), the wheel
// has a 2% dead zone around straight ahead, and the centre detent and the lock clicks have
// hysteresis so a steady hand never makes them chatter. Output goes through the SDK's pacer.
import { BUTTONS, CLASSIC_LABELS, clamp } from "../src/controls.mjs";

import { pairingLabel } from "./pairing-language.mjs";
import { placePracticeButton } from "./practice-key.mjs";
import { practiceSurfaceLayout } from "./practice-layout.mjs";
import { surfaceLayout, gamepadInstruments, dashTargets, endTargets } from "./surface-layout.mjs";
import { usableCockpit } from "../src/cockpit.mjs";
import { dpadDirections } from "./gamepad-layout.mjs";
import { padTheme, roundRect, fill, text } from "./gamepad-paint.mjs";
import { paintHardwareStatic, paintHardwareDynamic, mountedKeys, updateKeys, paintKeys, paintWheelRim, decorateHardware, hardwareSilhouette, hardwareModules } from "./wheel-flight-paint.mjs";
import { bodyGlowColor, bodyGlowField, drawBodyGlow, seeThroughBody } from "./body-glow.mjs";
import { watchPixelFonts } from "./pixel-font.mjs";
import { inputTime } from "./input-time.mjs";
const angleDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
/** One-euro filter (Casiez, Roussel and Vogel, 2012) for degrees over seconds; matches the apps. */
export class OneEuro {
  constructor(minCutoff = 1.2, beta = 0.05, derivativeCutoff = 1) {
    Object.assign(this, { minCutoff, beta, derivativeCutoff });
    this.reset();
  }
  static alpha(cutoff, dt) { return 1 / (1 + 1 / (2 * Math.PI * cutoff * dt)); }
  filter(value, time) {
    if (this.last === null) { this.last = value; this.time = time; return value; }
    if (!(time > this.time)) return this.last;
    const dt = Math.min(0.1, time - this.time);
    this.speed += OneEuro.alpha(this.derivativeCutoff, dt) * ((value - this.last) / dt - this.speed);
    this.last += OneEuro.alpha(this.minCutoff + this.beta * Math.abs(this.speed), dt) * (value - this.last);
    this.time = time;
    return this.last;
  }
  reset() { this.last = null; this.time = null; this.speed = 0; }
}
export const WHEEL_DEADZONE = 0.02;
const CENTRE_KEY = "controller-plus-wheel-centre";
/** Gravity (pointing down, in device axes) from deviceorientation's beta and gamma (degrees). */
export function gravityFromOrientation(beta, gamma) {
  const b = (beta * Math.PI) / 180, c = (gamma * Math.PI) / 180;
  return { x: Math.cos(b) * Math.sin(c), y: -Math.sin(b), z: -Math.cos(b) * Math.cos(c) };
}
/** Gravity's in-plane angle (radians) when the phone is held level, for a screen turned by angle degrees. */
export function levelAngle(screenAngle) { return (-(90 + screenAngle) * Math.PI) / 180; }
/** How far the phone is turned clockwise (degrees) from level plus an offset (radians, from CENTER). */
export function turnDegrees(g, level, offset = 0) { return (angleDiff(Math.atan2(g.y, g.x), level + offset) * 180) / Math.PI; }
function storedCentre() {
  try { const v = Number(localStorage.getItem(CENTRE_KEY)); return Number.isFinite(v) && Math.abs(v) < Math.PI ? v : 0; } catch { return 0; }
}
// How a phone settles into a wheel or a flight stick (degrees, milliseconds; still is the cosine of 6 degrees).
const ARRIVE = { turn: 35, low: 12, high: 68, usual: 40, still: Math.cos(Math.PI / 30), restMs: 300, waitMs: 2500 };
const DETENT_IN = 0.015, DETENT_OUT = 0.06, LOCK_IN = 0.995, LOCK_OUT = 0.94;


export function usableGravity(g) {
  if (!g || ![g.x,g.y,g.z].every(Number.isFinite)) return false;
  return Math.hypot(g.x,g.y) > .12 * Math.hypot(g.x,g.y,g.z);
}
export function steering(deg, half = 45, zone = WHEEL_DEADZONE) {
  const v = clamp(deg / half);
  return Math.abs(v) <= zone ? 0 : Math.sign(v) * (Math.abs(v)-zone)/(1-zone);
}
export function padTilt(g, rotation, options = {}) {
  if (!usableGravity(g)) return 0;
  return steering(turnDegrees(g,levelAngle(rotation),storedCentre()),options.half,options.zone);
}
export function createSurface({ canvas, feel = {}, onTick = () => {}, onPress = () => {}, mode = "wheel", motionChoice = null, theme = null, animation = false, labels = null, onChange = () => {}, onMotion: onMotionState = () => {}, onMotionChoice = () => {}, onDraw = () => {}, onMenu = null, onDisconnect = () => {}, insets = () => ({ left: 0, right: 0, bottom: 0 }) }) {
  const ctx = canvas.getContext("2d"), events = new AbortController();
  let t = theme || padTheme("classic");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let status = { instruments: gamepadInstruments(null), attract: false, connected: false, name: "CLASSIC" };
  let hintSince = performance.now(), hintCode = "";
  const s = { mode, half: feel.half ?? 45, steer: 0, gas: 0, brake: 0, roll: 0, pitch: 0, throttle: 0, fire: false, keys: new Set(), start: false, select: false };
  const filter = () => new OneEuro(...([[],[2.2,.08],[1.2,.05],[.6,.03]][feel.smoothing] || []));
  let steerFilter = filter(), rollFilter = filter(), pitchFilter = filter();
  let lastValid = -Infinity;
  function resetFilters() { steerFilter = filter(); rollFilter = filter(); pitchFilter = filter(); }
  const movingByTouch = () => [...touches.values()].some(t => t.drag);
  const liveTilt = () => tilt && receiving;
  let inDetent = true, atLock = false;
  const touches = new Map(); // pointerId -> { kind, ... }
  let W = 0, H = 0, dpr = 1, raf = 0, alive = true, turn = 0, paused = false;
  // Tilt: straight ahead is level for the way the screen is turned (or where CENTER put it), never
  // wherever the phone happened to be when tilt started. Flight pitch counts from the first hold
  // and from LEVEL.
  let gravity = null, centre = storedCentre(), roll0 = 0, pitchBase = null, accelSign = 0, fusedAt = -Infinity;
  let dragSteer = 0, dragFlight = [0, 0];
  // Tilt that came along from another controller starts while the phone is still on its way from the
  // old hold to this one. So the wheel stays straight until the phone is held about level, and the
  // flight stick also waits for a short rest, because climbing and diving count from there.
  let arriving = motionChoice ? {} : null;
  function arrived(g, turnDeg, faceUp) {
    if (Math.abs(turnDeg) > ARRIVE.turn) { arriving = {}; return false; }
    if (s.mode === "wheel") { arriving = null; return true; }
    const now = performance.now(), size = Math.hypot(g.x, g.y, g.z), n = [g.x / size, g.y / size, g.z / size], up = (faceUp * 180) / Math.PI;
    arriving.since ??= now;
    if (!arriving.rest || n[0] * arriving.rest[0] + n[1] * arriving.rest[1] + n[2] * arriving.rest[2] < ARRIVE.still) { arriving.rest = n; arriving.restAt = now; }
    if (up > ARRIVE.low && up < ARRIVE.high && now - arriving.restAt >= ARRIVE.restMs) pitchBase = faceUp;
    else if (now - arriving.since >= ARRIVE.waitMs) pitchBase = (ARRIVE.usual * Math.PI) / 180;
    else return false;
    arriving = null;
    return true;
  }
  let flash = "", flashUntil = 0;
  const available=()=>globalThis.isSecureContext!==false&&!!(globalThis.DeviceMotionEvent||globalThis.DeviceOrientationEvent);
  const permissionAPIs = () => [globalThis.DeviceMotionEvent, globalThis.DeviceOrientationEvent]
    .filter(api => typeof api?.requestPermission === "function");
  let motionPermission = motionChoice == null && permissionAPIs().length ? "needs-permission" : null;
  let tilt = available() && (motionChoice ?? !motionPermission), asking = false;
  let receiving = false, sampleTimer = 0, lastMotion = "";
  // Chrome has the question too, but where sites may use the sensors anyway nobody is asked. Safari does not
  // know these names and keeps the question for the first touch.
  if (motionPermission) Promise.resolve().then(() => Promise.all(["accelerometer", "gyroscope"].map(name => navigator.permissions.query({ name })))).then(found => {
    if (alive && motionPermission === "needs-permission" && found.every(sensor => sensor.state === "granted")) keepTilt();
  }).catch(() => {});
  const motion=()=>({tilt:!available()?"unavailable":tilt?"on":motionPermission||"off",receiving:tilt&&receiving&&!paused&&!document.hidden});
  function reportMotion(){const value=motion(),key=JSON.stringify(value);if(key!==lastMotion){lastMotion=key;onMotionState(value);}}

  // -------------------------------------------------------------------------------------
  // Layout in CSS pixels; recomputed on resize.
  let cockpit = null; // the game's own big buttons (a view's `cockpit`)
  let mounted = [];
  let practice = null, home = null;
  const accessible = [];
  // The canvas handles multi-touch. These buttons give assistive clicks the same
  // actions without intercepting a second finger on a pedal or a game key.
  function accessKeys(l) {
    for (const b of accessible.splice(0)) b.remove();
    if ((!home && !practice) || !W || !H) return;
    const add = (rect, label, action) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "pad-control practice-action";
      b.setAttribute("aria-label", label);
      b.onclick = () => { if (!paused) action(); };
      Object.assign(b.style, { left: rect.x*l.scale+"px", top: rect.y*l.scale+"px", width: rect.w*l.scale+"px", height: rect.h*l.scale+"px", pointerEvents: "none" });
      canvas.parentElement.append(b);
      accessible.push(b);
      return b;
    };
    const tap = button => { s.keys.add(button); emit(); s.keys.delete(button); emit(); };
    add(l.menu, pairingLabel("Menu"), onMenu);
    add(l.center, pairingLabel(l.center.label), calibrate);
    add(l.start, pairingLabel(home ? "Enter code" : "Start"), () => tap(BUTTONS[9]));
    const back = add(l.select, pairingLabel(home ? "Scan QR code" : "Back"), () => {
      if (home) tap(BUTTONS[8]);
      else { onPress("small"); practice.close(); }
    });
    if (home) back.classList.add("scan-light");
    for (const k of l.big) add({x:k.x-k.r,y:k.y-k.r,w:k.r*2,h:k.r*2}, k.label, () => tap(k.button));
  }
  function layout() {
    const base = surfaceLayout(W, H, insets(turn) || {}, s.mode,
      { gasStays: feel.gasStays !== 0, cockpit: practice ? { left: [], right: [] } : cockpit });
    if (home && W && H) {
      base.home = true;
      placePracticeButton(home, canvas.parentElement, base.ends[1], base.scale);
    }
    const playing = practice && W && H;
    const next = playing ? practiceSurfaceLayout(base, globalThis.devicePixelRatio || 1, practice.keys) : base;
    accessKeys(next);
    if (playing) practice.display.place(canvas.parentElement, next);
    const keys = mountedKeys(next);
    for (const key of keys) {
      const previous = mounted.find(old => old.button === key.button && old.look === key.look);
      if (previous) key.state = previous.state;
    }
    mounted = keys;
    return next;
  }
  let L = layout();
  function resize() {
    dpr = Math.min(globalThis.devicePixelRatio || 1, 3);
    W = canvas.clientWidth;
    H = canvas.clientHeight;
    if (!W || !H) return;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    L = layout();
  }

  const touching = kind => [...touches.values()].some(touch => touch.kind === kind);
  /** The brake is down on a gas that was left on: the gas keeps its level and the game gets none of it. */
  const braking = () => L.gasStays && s.brake > .04 && !touching("gas");

  // -------------------------------------------------------------------------------------
  const flightLabels = {...CLASSIC_LABELS, "face.south": "FIRE"};
  labels ??= () => s.mode === "flight" ? flightLabels : CLASSIC_LABELS;
  // Output.
  function keyIndex(letter) {
    if (BUTTONS.includes(letter)) return BUTTONS.indexOf(letter);
    const map = labels();
    const id = Object.keys(map).find((k) => map[k] === letter);
    return id ? BUTTONS.indexOf(id) : -1;
  }
  // In Practice the line around BOOST follows the small game's own charge.
  const meters = () => practice ? { instruments: { charge: Object.fromEntries(mounted.map(key => [key.button, practice.display.charge])) } } : status;
  // BOOST can cross its mark, run dry or be released between two frames.
  // Record each change now. Only the animation frame advances the pictures.
  function recordKeys() {
    if (cockpit || practice) updateKeys(mounted, s, meters(), labels(), 0, false);
  }
  function clearTouches() {
    touches.clear();
    s.keys.clear();
    s.start = s.select = s.menu = s.center = s.fire = false;
    recordKeys();
  }
  function emit(at = performance.now()) {
    if(paused)return;
    const axes = [0, 0, 0, 0], buttons = Array(16).fill(0);
    if (s.mode === "wheel") {
      axes[0] = s.steer;
      buttons[7] = braking() ? 0 : s.gas;
    } else {
      axes[0] = s.roll;
      axes[1] = s.pitch;
      axes[3] = -s.throttle;
      if (feel.trigger) buttons[7] = s.throttle;
      buttons[0] = s.fire ? 1 : 0;
    }
    buttons[6] = s.brake;
    buttons[8] = s.select && !practice ? 1 : 0;
    buttons[9] = s.start ? 1 : 0;
    for (const k of s.keys) { const i = keyIndex(k); if (i >= 0) buttons[i] = 1; }
    onChange({ axes, buttons }, { at });
  }

  // -------------------------------------------------------------------------------------
  // Motion.
  // Gravity (pointing down, in device axes) from the browser's fused attitude: gyro-driven, so it
  // is steady without smoothing and follows the hands at once. The raw accelerometer is only a
  // fallback for browsers without orientation events; it shakes with the hands, so it is smoothed.
  function onOrientation(e) {
    if (![e.beta,e.gamma].every(Number.isFinite)) return;
    fusedAt = performance.now();
    applyTilt(gravityFromOrientation(e.beta, e.gamma), e.timeStamp, false);
  }
  function onMotion(e) {
    const a = e.accelerationIncludingGravity;
    if (!tilt || paused || !a || ![a.x,a.y,a.z].every(Number.isFinite) || performance.now() - fusedAt < 500) return;
    if (!usableGravity(a)) { loseTilt(); return; }
    // The accelerometer reports the push against gravity, and browsers disagree on its sign: the
    // first reading settles it against the screen's up direction (the phone is held up to play).
    if (!accelSign) {
      const up = levelPlane() + Math.PI;
      accelSign = a.x * Math.cos(up) + a.y * Math.sin(up) >= 0 ? 1 : -1;
    }
    applyTilt({ x: -accelSign * a.x, y: -accelSign * a.y, z: -accelSign * (a.z ?? 0) }, e.timeStamp, true);
  }
  /** The in-plane gravity angle when the phone is held level the way the screen is turned. */
  function levelPlane() { return levelAngle(Number(screen.orientation?.angle ?? globalThis.orientation ?? 0) + turn); }
  function loseTilt() {
    clearTimeout(sampleTimer);
    gravity = null; lastValid = -Infinity;
    if (!receiving) return;
    receiving=false; resetFilters(); reportMotion();
    if (!movingByTouch()) { s.steer=s.roll=s.pitch=0; emit(); }
  }
  function applyTilt(g, stamp, raw) {
    if (!tilt || paused || document.hidden || movingByTouch()) return;
    if (!usableGravity(g)) { loseTilt(); return; }
    gravity = g; lastValid = performance.now();
    receiving=true;clearTimeout(sampleTimer);reportMotion();sampleTimer=setTimeout(loseTilt,1200);
    const time = (Number.isFinite(stamp) && stamp > 0 ? stamp : performance.now()) / 1000;
    const turnDeg = turnDegrees(g, levelPlane(), s.mode === "wheel" ? centre : roll0);
    const faceUp = Math.atan2(-g.z, Math.hypot(g.x, g.y));
    if (arriving) {
      if (!arrived(g, turnDeg, faceUp)) { s.steer = s.roll = s.pitch = 0; emit(inputTime({timeStamp:stamp})); return; }
      resetFilters();
    }
    if (pitchBase === null) pitchBase = faceUp;
    const pitchDeg = ((faceUp - pitchBase) * 180) / Math.PI;
    const smooth = (filter, v) => (raw || feel.smoothing ? filter.filter(v, time) : v);
    if (s.mode === "wheel") {
      s.steer = steering(smooth(steerFilter,turnDeg), s.half, feel.zone);
      detents(s.steer);
    } else {
      // As in the apps: 40 degrees of roll and 35 of pitch for full deflection. Pushing the top of
      // the phone away (the screen faces up more) dives; pulling it toward you climbs.
      const range = feel.flightRange || 40;
      s.roll = clamp(smooth(rollFilter, turnDeg) / range);
      s.pitch = clamp((feel.invert ? 1 : -1)*smooth(pitchFilter, pitchDeg) / (range*.875));
      detents(s.roll);
    }
    emit(inputTime({timeStamp:stamp}));
  }
  // Centre detent and full-lock clicks, each with hysteresis: entering takes |v| < 1.5% (or
  // > 99.5%), re-arming takes |v| > 6% (or < 94%), so a hand resting on the edge never chatters.
  function detents(value) {
    const v = Math.abs(value);
    if (v < DETENT_IN) { if (!inDetent) { inDetent = true; onTick("small"); } }
    else if (v > DETENT_OUT) inDetent = false;
    if (v > LOCK_IN) { if (!atLock) { atLock = true; onTick("shoulder"); } }
    else if (v < LOCK_OUT) atLock = false;
  }
  /** CENTER / LEVEL: the current hold becomes straight and level (held level, it clears). */
  function calibrate() {
    arriving = null;
    steerFilter.reset();
    rollFilter.reset();
    pitchFilter.reset();
    if (liveTilt() && gravity && performance.now()-lastValid < 1200) {
      let off = angleDiff(Math.atan2(gravity.y, gravity.x), levelPlane());
      if (Math.abs(off) < (4 * Math.PI) / 180) off = 0;
      if (s.mode === "wheel") {
        centre = off;
        try { localStorage.setItem(CENTRE_KEY, String(off)); } catch {}
      } else {
        roll0 = off;
        pitchBase = Math.atan2(-gravity.z, Math.hypot(gravity.x, gravity.y));
      }
    }
    s.steer = s.roll = s.pitch = dragSteer = 0;
    for (const [id,t] of touches) if (t.drag) touches.delete(id);
    emit();
    flash = s.mode === "wheel" ? "CENTERED" : "LEVEL";
    flashUntil = performance.now() + 900;
  }
  async function enableTilt() {
    if (asking || tilt || !available()) return;
    asking = true;
    try {
      // Ask inside the release gesture. Safari shares the answer: the second question shows nothing.
      for (const api of permissionAPIs()) if (await api.requestPermission() !== "granted") throw new Error("denied");
      if (!alive) return;
      motionPermission = null;
      tilt = true;
      arriving = null;
      onMotionChoice(true);
    } catch {
      motionPermission = "denied";
    } finally {
      asking = false;
    }
    if (alive) reportMotion();
  }
  // A choice made on this page also applies when a game switches controllers.
  // Automatic tilt on a phone without a prompt is local to Wheel and Flight.
  function keepTilt(choice = true) {
    if (choice == null || !available() || (choice === tilt && !motionPermission)) return;
    if (!choice && motionPermission === "denied") return;
    motionPermission = null;
    tilt = choice;
    arriving = tilt ? {} : null;
    gravity = null;
    receiving = false;
    clearTimeout(sampleTimer);
    resetFilters();
    reportMotion();
  }
  function disableTilt() {
    onMotionChoice(false);
    keepTilt(false);
    s.steer = s.roll = s.pitch = 0;
    emit();
  }
  addEventListener("deviceorientation", onOrientation);
  addEventListener("devicemotion", onMotion);

  // -------------------------------------------------------------------------------------
  // Touch.
  function local(e) {
    // Portrait phones show the controller turned sideways (#turn is rotated 90 degrees).
    if (!turn) { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) / L.scale, (e.clientY - r.top) / L.scale]; }
    let x, y;
    if (turn === 90) { x = e.clientY; y = innerWidth - e.clientX; }
    else { x = innerHeight - e.clientY; y = e.clientX; }
    let el = canvas, ox = 0, oy = 0;
    while (el && el.id !== "turn") { ox += el.offsetLeft; oy += el.offsetTop; el = el.offsetParent; }
    return [(x - ox) / L.scale, (y - oy) / L.scale];
  }
  const inRect = (p, r) => p[0] >= r.x && p[0] <= r.x + r.w && p[1] >= r.y && p[1] <= r.y + r.h;
  const near = (p, x, y, r) => Math.hypot(p[0] - x, p[1] - y) < r;
  const around = (p, r, dx, dy) => inRect(p, { x: r.x - dx, y: r.y - dy, w: r.w + 2 * dx, h: r.h + 2 * dy });
  /** The rooms round close keys overlap: a touch belongs to the nearest key. */
  function keyAt(p) {
    let nearest = null, least = Infinity;
    for (const [key, x, y, r] of L.keys) {
      const away = Math.hypot(p[0] - x, p[1] - y);
      if (away < r + 14 && away < least) { nearest = key; least = away; }
    }
    return nearest;
  }
  /** A game's big button: all of its console that no pedal needs, so a thumb never has to aim. */
  function bigAt(p) {
    // The key whose edge is nearest: by their middles the large one of two would lose its rim to the small one.
    let nearest = null, least = 12;
    for (const key of L.big) {
      const away = Math.hypot(p[0] - key.x, p[1] - key.y) - key.r;
      if (away < least) { nearest = key.button; least = away; }
    }
    return nearest;
  }
  function hit(p) {
    if (L.fire && near(p, L.fire.x, L.fire.y, L.fire.r + 18)) return { kind: "fire" };
    const key = keyAt(p) || bigAt(p);
    if (key) return { kind: "key", key };
    const dash = dashTargets(L);
    for (const kind of ["start", "select", "menu", "center"]) if (dash[kind] && inRect(p, dash[kind]) && (kind !== "menu" || onMenu)) return { kind };
    for (const end of endTargets(L)) if (inRect(p, end)) return { kind: "key", key: end.id };
    if (L.cross && near(p, ...L.cross.center, L.cross.r + 8)) return { kind: "dpad" };
    if (s.mode === "wheel") {
      if (near(p, L.cx, L.cy, L.R * 1.15)) return { kind: "wheel", from: Math.atan2(p[1] - L.cy, p[0] - L.cx), start: dragSteer };
      if (around(p, L.brake, 24, 26)) return { kind: "brake" };
      if (around(p, L.gas, 24, 26)) return { kind: "gas" };
    } else {
      if (around(p, L.well, 26, 26)) return { kind: "lever" };
      if (near(p, L.cx, L.cy, L.R + 16)) return { kind: "stick", origin: p };
    }
    return null;
  }
  function pedalValue(r, p) { return clamp(1 - (p[1]-r.y)/r.h,0,1); }
  function apply(t, p) {
    if (t.kind === "brake") s.brake = pedalValue(L.brake, p);
    if (t.kind === "gas") s.gas = L.gasStays ? clamp((L.gas.y + L.gas.h - L.gasPlate / 2 - p[1]) / L.gasTravel, 0, 1) : pedalValue(L.gas, p);
    if (t.kind === "dpad") {
      const [x, y] = L.cross.center, quiet = near(p, x, y, L.cross.r * .16);
      const held = new Set(quiet ? [] : dpadDirections(p, L.cross.center, L.cross.arm).map(i => BUTTONS[i]));
      for (const i of [12, 13, 14, 15]) s.keys[held.has(BUTTONS[i]) ? "add" : "delete"](BUTTONS[i]);
    }
    if (t.kind === "gas" || t.kind === "brake") {
      if (s[t.kind] < .94) t.locked = false;
      if (s[t.kind] >= .99 && !t.locked) {
        if (t.started) onTick("shoulder");
        t.locked = true;
      }
      t.started = true;
    }
    if (t.kind === "wheel" && t.drag) {
      const a = Math.atan2(p[1] - L.cy, p[0] - L.cx);
      dragSteer = clamp(t.start + (angleDiff(a, t.from) * 180) / Math.PI / s.half);
      s.steer = dragSteer;
      detents(s.steer);
    }
    if (t.kind === "lever") {
      const zero = L.lever.y + L.lever.h;
      s.throttle = clamp((zero - p[1]) / L.lever.h, 0, 1);
      const n = s.throttle*10, step = Math.floor(n + (n < t.step ? .15 : 0));
      if (t.step != null && step !== t.step) onTick(step>=9 && t.step<9 ? "shoulder" : "small");
      t.step = step;
      // Pulled below zero it brakes, and springs back when the thumb lifts.
      const brake = clamp((p[1] - zero - 8) / (L.brakeRoom - 12), 0, 1);
      if (brake > 0 !== s.brake > 0) onTick("shoulder");
      s.brake = brake;
    }
    if (t.kind === "stick" && t.drag) {
      dragFlight = [clamp((p[0] - t.origin[0]) / (L.R * 0.6)), clamp((p[1] - t.origin[1]) / (L.R * 0.6))];
      s.roll = dragFlight[0];
      s.pitch = (feel.invert ? -1 : 1)*dragFlight[1];
      detents(s.roll);
    }
  }
  // Remember the gesture independently of hit testing. Even a tap between keys
  // counts, and START or MENU can replace the controls before the finger lifts.
  const firstTouches = new Set();
  function finishGesture(e) {
    if (!firstTouches.delete(e.pointerId) || motionPermission !== "needs-permission") return;
    if (e.type === "pointerup") enableTilt();
  }
  if (motionPermission) {
    addEventListener("pointerup", finishGesture, { capture: true, signal: events.signal });
    addEventListener("pointercancel", finishGesture, { capture: true, signal: events.signal });
  }
  canvas.addEventListener("pointerdown", (e) => {
    if(paused)return;
    // The first screen shows this controller before a game is there. A tap on SCAN QR is not steering.
    if (!home && motionPermission === "needs-permission" && !asking && available()) firstTouches.add(e.pointerId);
    e.preventDefault();
    const p = local(e), t = hit(p);
    if (!t) return;
    if (t.kind !== "key" && touching(t.kind)) return;
    if (t.kind === "wheel" || t.kind === "stick") {
      if (liveTilt()) return;
      t.drag = true;
    }
    canvas.setPointerCapture?.(e.pointerId);
    const leaves = practice ? t.kind === "select" : t.kind === (L.cockpit ? "start" : "select") && status.hostMissing;
    touches.set(e.pointerId, leaves ? { kind: "disconnect" } : t);
    if (leaves) { if (practice) { s.select = true; onPress("small"); } return; }
    if (t.kind === "menu") { s.menu = true; onMenu?.(); return; }
    if (t.kind === "center") { s.center = true; onTick("small"); return; }
    if (t.kind === "key") { s.keys.add(t.key); recordKeys(); }
    // START opens a game's pause menu: the gas never comes back on by itself when the game goes on.
    if (t.kind === "start") { s.start = true; if (L.gasStays && !practice) s.gas = 0; }
    if (t.kind === "select") s.select = true;
    if (t.kind === "fire") s.fire = true;
    if (t.kind === "brake" || t.kind === "gas" && !(L.gasStays && s.gas)) onPress("shoulder");
    else if (t.drag || t.kind === "lever" || t.kind === "gas") onTick("small");
    apply(t, p);
    emit(inputTime(e));
  }, { signal: events.signal });
  canvas.addEventListener("pointermove", (e) => {
    const t = touches.get(e.pointerId);
    if (!t) return;
    apply(t, local(e));
    emit(inputTime(e));
  }, { signal: events.signal });
  function release(e) {
    const t = touches.get(e.pointerId);
    if (!t) return;
    touches.delete(e.pointerId);
    if (t.kind === "disconnect") {
      if (practice) {
        s.select = false;
        if (e.type === "pointerup" && inRect(local(e), dashTargets(L).select)) practice.close();
      } else if (status.hostMissing && e.type === "pointerup" && inRect(local(e), dashTargets(L)[L.cockpit ? "start" : "select"])) onDisconnect();
      return;
    }
    if (t.kind === "key" && ![...touches.values()].some(other => other.kind === "key" && other.key === t.key)) {
      s.keys.delete(t.key);
      recordKeys();
    }
    if (t.kind === "start") s.start = false;
    if (t.kind === "menu") s.menu = false;
    if (t.kind === "center") {
      s.center = false;
      if (e.type==="pointerup" && inRect(local(e),dashTargets(L).center)) { calibrate(); return; }
    }
    if (t.kind === "select") s.select = false;
    if (t.kind === "fire") s.fire = false;
    if (t.kind === "brake" || t.kind === "lever") s.brake = 0;
    if (t.kind === "gas" && !L.gasStays) s.gas = 0;
    if (t.kind === "dpad") for (const i of [12, 13, 14, 15]) s.keys.delete(BUTTONS[i]);
    if (t.kind === "wheel" && t.drag) { dragSteer = 0; s.steer = 0; }
    if (t.kind === "stick" && t.drag) { s.roll = 0; s.pitch = 0; }
    emit(inputTime(e));
  }
  canvas.addEventListener("pointerup", release, { signal: events.signal });
  canvas.addEventListener("pointercancel", release, { signal: events.signal });
  canvas.addEventListener("lostpointercapture", release, { signal: events.signal });

  // -------------------------------------------------------------------------------------
  // Drawing. Static modules and the stitched rim are retained at device resolution.
  let staticCanvas = null, rimCanvas = null, staticKey = "", drawnKey = "";
  // The glow behind the hardware: made when the layout changes, then only laid under the modules
  // each time the static layer is repainted.
  let glow = null, shapeKey = "";
  const partCache=new Map();
  function cachedPart(id, key, rect, paint, zoom = 1) {
    let part = partCache.get(id);
    if (!part) {
      const bitmap = document.createElement("canvas"), scale = dpr * L.scale * zoom;
      let { x, y, w, h } = rect;
      const width = Math.ceil(w * scale), skip = Math.floor((rect.cropLeft || 0) * scale);
      bitmap.width = width - skip;
      bitmap.height = Math.ceil(h * scale);
      // Avoid a second pass of antialiasing on the thin moving charge line.
      if (rect.align) {
        const { e, f } = ctx.getTransform();
        x = (Math.round(e + x * scale) - e) / scale;
        y = (Math.round(f + y * scale) - f) / scale;
        w = bitmap.width / scale;
        h = bitmap.height / scale;
      }
      const off = bitmap.getContext("2d");
      off.setTransform(scale, 0, 0, scale, -x * scale - skip, -y * scale);
      const margin = w * skip / width;
      part = { bitmap, off, x: x + margin, y, w: w - margin, h };
      partCache.set(id, part);
    }
    const { bitmap, off, x, y, w, h } = part;
    if (part.key !== key) {
      off.clearRect(x, y, w, h);
      off.save();
      paint(off);
      off.restore();
      part.key = key;
    }
    ctx.drawImage(bitmap, x, y, w, h);
  }
  let lastFrame = 0, pendingView = false;
  function background(now) {
    const shape = [s.mode,W,H,dpr,L.side,L.bottom,L.gasStays,JSON.stringify(cockpit)].join("/");
    const key = [shape,bodyGlowColor(t),!practice&&animation&&!reduced.matches&&t.fx!=="none"?Math.floor(now/32):0].join("/");
    if(key !== staticKey || !staticCanvas) {
      staticKey = key; staticCanvas ||= document.createElement("canvas");
      staticCanvas.width=canvas.width;staticCanvas.height=canvas.height;
      const off=staticCanvas.getContext("2d");off.setTransform(dpr*L.scale,0,0,dpr*L.scale,0,0);
      // An animated finish repaints this layer many times a second; what stands on it stays.
      if(shape!==shapeKey){
        shapeKey=shape;partCache.clear();glow=bodyGlowField(off,hardwareSilhouette(L));rimCanvas=null;
        if(s.mode === "wheel") {
          rimCanvas=document.createElement("canvas");rimCanvas.width=canvas.width;
          // The rim extends past the bottom of the phone. Cache it whole for the next turn.
          rimCanvas.height=L.practice?Math.ceil((L.cy+L.R+4)*dpr*L.scale):canvas.height;
          const rim=rimCanvas.getContext("2d");rim.setTransform(dpr*L.scale,0,0,dpr*L.scale,0,0);paintWheelRim(rim,L);
        }
      }
      drawBodyGlow(off,glow,t,seeThroughBody(t)?hardwareModules(L):null);
      paintHardwareStatic(off,L,t,decorateHardware(off,L,t,t.bodyId||"classic",!practice&&animation&&!reduced.matches?now:null));
    }
    ctx.drawImage(staticCanvas,0,0,L.W,L.H);
  }
  function frame(now) {
    if(!alive)return;
    raf=requestAnimationFrame(frame);
    if(canvas.hidden || document.hidden)return;
    if(canvas.clientWidth!==W || canvas.clientHeight!==H || dpr !== Math.min(globalThis.devicePixelRatio || 1, 3))resize();
    if(!W || !H || !fontsReady())return;
    const hintPage = status.notice ? Math.floor((now-hintSince)/LCD_PAGE_MS) : 0;
    const held=new Set([...touches.values()].map(touch=>touch.kind)),slows=braking();
    const names = labels();
    updateKeys(mounted, s, meters(), names, Math.min(50, Math.max(0, now - lastFrame)), reduced.matches);
    lastFrame = now;
    // The dial moves independently. Only adding or removing a meter can
    // change which lines belong on the glass.
    const { instruments, ...panel } = status;
    const { charge, ...readings } = instruments;
    const key = JSON.stringify([cockpit, hintPage, liveTilt(), slows, held.has("gas"), held.has("lever"),
      L.gasStays, bodyGlowColor(t), s.half, W, H, dpr, L.side, L.bottom, s.mode, s.steer, s.gas, s.brake,
      s.roll, s.pitch, s.throttle, !cockpit && !practice && [...s.keys], (!cockpit || practice) && s.start, s.select, s.menu, s.center,
      names, panel, readings, charge && Object.keys(charge),
      !practice && animation && !reduced.matches && t.fx !== "none" ? Math.floor(now / 32) : 0,
      status.attract ? Math.floor(now / 110) : 0, instruments.shift ? Math.floor(now / 120) : 0,
      instruments.stall ? Math.floor(now / 450) : 0, now < flashUntil ? now : 0]);
    if (key === drawnKey) {
      paintKeys(ctx, mounted, cachedPart, true);
      if (pendingView && !paused) { pendingView = false; onDraw(); }
      return;
    }
    drawnKey=key;
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.fillStyle="#000";ctx.fillRect(0,0,W,H);
    ctx.setTransform(dpr*L.scale,0,0,dpr*L.scale,0,0);
    background(now);
    paintHardwareDynamic(ctx,L,t,{...s,held,mounted,braking:slows},{...status,tilt:liveTilt(),hintPage},now,()=>ctx.drawImage(rimCanvas,0,0,L.W,L.practice?rimCanvas.height/(dpr*L.scale):L.H),names,cachedPart);
    if(!practice&&flash&&now<flashUntil){ctx.save();ctx.globalAlpha=Math.min(1,(flashUntil-now)/300);fill(ctx,roundRect(L.W/2-110,136,220,28,10),"#15151bee");text(ctx,flash,L.W/2,150,14,"#fff",{pixel:true});ctx.restore();}
    if (!paused) { pendingView = false; onDraw(); }
  }
  resize();
  const fontsReady=watchPixelFonts(()=>{
    if(alive){staticKey="";drawnKey="";partCache.clear();}
  },events.signal);
  raf = requestAnimationFrame(frame);
  emit();

  return {
    get mode() { return s.mode; },
    get layout() { return L; },
    // Test descriptors use the value mapping, not the larger pointer-down hit area.
    get valueTracks() {
      const track = (r, from = r.y + r.h, to = r.y) => ({ min: 0, max: 1, start: [r.x + r.w / 2, from], end: [r.x + r.w / 2, to] });
      if (s.mode === "wheel") return { "trigger.left": track(L.brake), "trigger.right": L.gasStays ? track(L.gas, L.gas.y + L.gas.h - L.gasPlate / 2, L.gas.y + L.gasPlate / 2) : track(L.gas) };
      const zero = L.lever.y + L.lever.h;
      return { throttle: track(L.lever), "trigger.left": track(L.lever, zero + 8, zero + L.brakeRoom - 4) };
    },
    setPractice(value, key = null) {
      if (!practice && !value && !home && !key) return;
      home?.remove();
      for (const b of accessible.splice(0)) b.remove();
      home = key;
      practice = value;
      mounted = [];
      clearTouches();
      s.gas = s.brake = s.throttle = s.steer = s.pitch = s.roll = dragSteer = 0;
      shapeKey = staticKey = drawnKey = "";
      resize();
      emit();
    },
    setView(view) {
      status.instruments = gamepadInstruments(view); pendingView = true;
      const next = view?.kind === "gamepad" ? usableCockpit(view.cockpit) : null;
      if (JSON.stringify(next) === JSON.stringify(cockpit)) {
        if (s.keys.size) recordKeys();
        return;
      }
      // Other buttons under the thumbs: nothing stays pressed. A gas that stays keeps its level;
      // a pedal that springs back and a wheel or stick turned by a thumb are let go too.
      cockpit = next; mounted = [];
      if (!L.gasStays) s.gas = 0;
      if ([...touches.values()].some(t => t.drag)) { dragSteer = s.steer = s.roll = s.pitch = 0; dragFlight = [0, 0]; }
      clearTouches(); s.brake = 0;
      if (W && H) L = layout();
      emit();
    },
    setStatus(value) {
      const { instruments, ...rest } = value;
      if (rest.hint !== undefined && rest.hint !== status.hint) {
        if (!["N3","N4","N6"].includes(rest.code) || rest.code !== hintCode) hintSince = performance.now();
        hintCode = rest.code || "";
      }
      status = {...status,...rest};
    },
    setTheme(value, effects=animation) { t=value;animation=effects;staticKey="";drawnKey="";partCache.clear(); },
    configure(options) {
      Object.assign(feel, options); s.half = feel.half ?? 45;
      resetFilters(); drawnKey="";
      // The gas changes between staying and springing back: the buttons change sides under the thumbs.
      const moved = s.mode === "wheel" && L.gasStays !== (feel.gasStays !== 0);
      if (moved) { clearTouches(); s.gas = s.brake = s.steer = dragSteer = 0; L = layout(); }
      if (moved || s.mode === "flight") emit();
    },
    setMode(next) {
      s.throttle=0;
      dragSteer=0; pitchBase=null; roll0=0; gravity=null; receiving=false; resetFilters();
      arriving = tilt ? {} : null; // a game changed the controller in the player's hands
      s.mode = next;
      clearTouches();
      s.steer = s.gas = s.brake = s.roll = s.pitch = 0;
      L = layout();
      emit();
    },
    setTurn(value) { turn = value || 0; loseTilt(); L = layout(); },
    // Closing the settings sends the retained state once (the flight throttle stays where it was),
    // so the game is not left at the neutral input the open settings sent.
    setPaused(value) {
      const was = paused;
      paused = !!value;
      if (paused) {
        clearTouches();
        s.gas = s.brake = s.steer = s.roll = s.pitch = dragSteer = 0;
        dragFlight = [0, 0];
        receiving = false;
        gravity = null;
        clearTimeout(sampleTimer);
        resetFilters();
      }
      reportMotion();
      if (!paused && was) emit();
    },
    neutral() { clearTouches(); s.gas = s.brake = s.steer = s.roll = s.pitch = dragSteer = 0; emit(); },
    /** A game or its connection came or went: a gas that stays goes to zero, so no car drives off by
     *  itself and the picture never shows a level the game does not get. */
    dropGas() { if (L.gasStays && s.gas) { s.gas = 0; emit(); } },
    /** What the player left in place (the flight throttle), sent again. */
    resend() { emit(); },
    calibrate,
    enableTilt,
    keepTilt,
    disableTilt,
    destroy() { for (const b of accessible) b.remove(); clearTimeout(sampleTimer);events.abort(); partCache.clear(); staticCanvas=rimCanvas=glow=null; alive = false; cancelAnimationFrame(raf); removeEventListener("deviceorientation", onOrientation); removeEventListener("devicemotion", onMotion); },
    get motion(){return motion();},
    get state() { return { ...s, keys: [...s.keys], tilt }; },
  };
}
