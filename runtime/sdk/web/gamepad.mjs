import { BUTTONS, NEUTRAL, CLASSIC_LABELS } from "../src/controls.mjs";
import { padLayout, padViewport, padPoint, padTargets, dpadTargets, hitPad, dpadDirections, menuDirections, touchStickVector, padScreenFit, padSilhouette, bodyPath } from "./gamepad-layout.mjs";
import { controlName, PART_NAMES } from "./gamepad-parts.mjs";
import { padTheme, paintPlastic, paintShellDetails, paintFinish, paintMetalLight, paintShoulders, paintControls, paintLCD, paintEffects, paintPressLight, paintCaptions } from "./gamepad-paint.mjs";
import { REST_LIGHT, lightMoved, reactsToTilt } from "./look-tilt.mjs";
import { paintBodyGlow, bodyGlowColor, bodyGlowDensity, onPlayerGlow, seeThroughBody } from "./body-glow.mjs";
import { inputTime } from "./input-time.mjs";
import { spokenLabel } from "./face-shapes.mjs";
import { safeAreaReader } from "./safe-area.mjs";
import { watchPixelFonts } from "./pixel-font.mjs";
import { testViewportPoint } from "./surface.mjs";
import { practicePadLayout, scanPadLayout } from "./practice-layout.mjs";
import { placeCartridge } from "./practice-key.mjs";
import { pairingLabel } from "./pairing-language.mjs";
import { LCD_PAGE_MS } from "./lcd-text.mjs";

/** What a screen reader calls a control that neither the game nor its lettering names. */
const DESCRIPTIONS = {options:"MENU · Controller options","menu.select":"Select","menu.start":"Start","shoulder.left":"L · Left shoulder","shoulder.right":"R · Right shoulder","trigger.left":"L2 · Left trigger","trigger.right":"R2 · Right trigger","stick.left.press":"L3 · Press left stick","stick.right.press":"R3 · Press right stick","stick.left":"Left analog stick","stick.right":"Right analog stick"};
/** The kind of key a newly pressed button is, for its click and tap (as in the apps). */
export function pressKind(index) { return index < 4 ? "button" : index < 8 ? "shoulder" : index < 12 ? "small" : "dpad"; }

/**
 * A drawn controller plus semantic, focusable hit areas. No artwork is fetched. It fills its
 * element edge to edge and keeps its controls clear of the safe area (notch, home bar).
 * onPress(kind) fires once for every new key press ("button", "shoulder", "dpad", "small"), for
 * the player's button sound and haptics; onFeedback(ms) is kept for older callers.
 * `parts` ({ left, right, shoulders }) builds the pad from parts (gamepad-parts.mjs): their
 * buttons fill the ordinary input where they have a gamepad button to send, and onParts(ids)
 * reports the held ones that have none, every time that list changes.
 */
export function createGamepad({ element, feel = {}, onTick = () => {}, complete = false, twoButtons = false, analog = false,
  compact = null, parts = null, captions = {}, console: consoleMode = false, triggerStyle = "inner", paintScreen = null, practice = null, home = null,
  skin = "classic", theme: suppliedTheme = null, labels = () => CLASSIC_LABELS, animation = false, onChange = () => {}, onMenu = () => {}, onDisconnect = () => {}, onFeedback = () => {}, onPress = null, onDraw = () => {}, onParts = () => {},
  insets = null }) {
  const layout = (screen, density) => {
    if (practice) return practicePadLayout(screen, density, practice.sticks, labels()["face.east"] === "A");
    if (home) return scanPadLayout({ complete, twoButtons, analog, triggerStyle, screen });
    return padLayout({ complete, twoButtons, analog, compact, parts, console: consoleMode, triggerStyle, screen });
  };
  let l = layout(padScreenFit(0, 0), 1);
  // Parts: the buttons with no gamepad button of their own, and what a second D-pad's arrows send.
  const extraIds = new Set((l.controls || []).filter(c => c.kind === "button" && !c.sends).map(c => c.id));
  const partDirections = new Map((l.controls || []).filter(c => c.kind === "dpad").flatMap(c => c.directions.map(d => [d.id, { button: d.button, stick: c.sends === "stick.right" }])));
  const pressOf = t => t.press !== undefined ? t.press : complete ? t.id + ".press" : null;
  let extras = [];
  let theme = suppliedTheme || padTheme(skin);
  skin = theme.bodyId || skin;
  // The safe area (notch, home bar), mapped onto the pad's own edges when the page is turned.
  // A page that draws the pad inside a picture of a phone can pass its own keep-outs (CSS px).
  const safeArea = safeAreaReader(), edges = () => insets ? insets() : safeArea(turn);
  const canvases = ["shell", "shoulders", "controls", "effects", "fixtures", "press"].map(name => {
    const canvas = document.createElement("canvas"); canvas.className = "pad-canvas pad-" + name;
    canvas.setAttribute("aria-hidden", "true"); element.append(canvas); return canvas;
  });
  // L and R sit behind the shell and peek over its grips, as the apps stack them; painted over
  // the shell, their front faces cover its upper corners and look huge and broken.
  element.insertBefore(canvases[1], canvases[0]);
  element.insertBefore(canvases[3], canvases[2]);
  element.insertBefore(canvases[4], canvases[2]);
  // A press's light: over the wells and the button pad (fixtures), under every cap and the screen (controls).
  element.insertBefore(canvases[5], canvases[2]);
  let pressLit = false; // a ring is on the press layer
  const contexts = canvases.map(c => c.getContext("2d"));
  // The glow behind the body is the bottom layer, under the shoulders. It is painted when the
  // layout changes and never again: no frame, press or effect touches it.
  const glow = document.createElement("canvas"); glow.className = "pad-canvas pad-glow"; glow.setAttribute("aria-hidden", "true");
  element.insertBefore(glow, canvases[1]);
  let glowKey = "";
  const lastTap = new Map(), pointers = new Map(), keys = new Map(), timers = new Set(), events = new AbortController();
  const media = matchMedia("(prefers-reduced-motion: reduce)");
  let viewport = padViewport(0, 0, l), dpr = 1, turn = 0, frame = 0, dead = false, paused = false, sizeKey = "";
  let input = NEUTRAL(), signature = "", dirty = true, menuDown = false, disconnectDown = false, bursts = [], status = {}, hintTimer = 0, hintCode = "";
  // The phone's tilt for a shiny look (look-tilt.mjs), set by the page; REST_LIGHT is the still look.
  let light = REST_LIGHT;
  const access = [];
  const listen = (target, type, fn, options = {}) => target.addEventListener(type, fn, { ...options, signal: events.signal });
  const enabledEffects = () => !practice && animation && theme.fx !== "none" && !media.matches;
  function schedule() { if (!frame && !dead && !paused && !document.hidden && !element.hidden) frame = requestAnimationFrame(draw); }
  function clear(ctx) { ctx.resetTransform(); ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height); ctx.setTransform(dpr * viewport.scale, 0, 0, dpr * viewport.scale, dpr * viewport.x, dpr * viewport.y); }
  function draw(time) {
    frame = 0;
    if (dead || paused || document.hidden || element.hidden || !viewport.scale) return;
    if(!fontsReady()){schedule();return;}
    if (dirty) {
      clear(contexts[1]); paintShoulders(contexts[1], l, theme, input.buttons, "#000");
      clear(contexts[2]); paintControls(contexts[2], l, theme, input, labels(), menuDown, { ...status, disconnectDown, light }); if(paintScreen)paintScreen(contexts[2],l,theme,status);else if(!practice)paintLCD(contexts[2], l, theme, status);
      paintCaptions(contexts[2],l,theme,captions,labels());
      for (const [node, id] of access) {
        const i = BUTTONS.indexOf(id), down = id === "menu.select" && status.hostMissing ? disconnectDown : i >= 0 && input.buttons[i] > .5;
        node.classList.toggle("pressed", down);
        if (i >= 0) node.setAttribute("aria-pressed", String(down));
      }
      dirty = false;
      onDraw();
    }
    clear(contexts[3]);
    // Polished metal's light moves with the phone, so it lives on this layer, over the shell and
    // under the wells and keys, where the shell itself would otherwise have painted it.
    if (theme.texture === "metal") paintMetalLight(contexts[3], l, theme, light);
    if (enabledEffects()) {
      bursts = bursts.filter(b => time - b.time < 500);
      paintEffects(contexts[3], l, theme, skin, time, [], light); schedule();
    } else bursts = [];
    // The press layer is cleared once its last ring has faded.
    if (bursts.length || pressLit) { clear(contexts[5]); paintPressLight(contexts[5], l, bursts, time); pressLit = bursts.length > 0; }
  }
  function resize() {
    const width = element.clientWidth, height = element.clientHeight;
    if (dead) return;
    if (!width || !height) { viewport.scale = 0; sizeKey = ""; cancelAnimationFrame(frame); frame = 0; return; }
    dpr = Math.min(devicePixelRatio || 1, 3);
    const keep = edges();
    const nextSize = `${width}/${height}/${dpr}/${keep.left}/${keep.right}/${keep.bottom}`;
    if (sizeKey === nextSize) return;
    sizeKey = nextSize;
    l = layout(padScreenFit(width, height, keep, consoleMode), practice ? devicePixelRatio || 1 : dpr);
    viewport = padViewport(width, height, l);
    for (const canvas of canvases) { canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr); }
    paintGlow(width, height, nextSize);
    clear(contexts[0]); paintPlastic(contexts[0], l, theme, theme.mixed ? skin : theme.fx === "crystal" ? "crystal" : skin); paintFinish(contexts[0],l,theme,skin,null,theme.texture === "metal" ? null : REST_LIGHT);
    clear(contexts[4]); paintShellDetails(contexts[4],l,theme);
    practice?.display.place(element, l);
    if (home) placeCartridge(home, element, l);
    const boxes = accessBoxes();
    for (const [node, id] of access) {
      const box = boxes.get(id); if (!box) continue;
      if (home && id === "menu.select") {
        node.classList.add("scan-light");
        node.style.setProperty("--cap-width", l.pillLength * viewport.scale + "px");
        node.style.setProperty("--cap-height", l.pillThickness * viewport.scale + "px");
      }
      node.style.left = `${viewport.x + (box[0] - box[2] / 2) * viewport.scale}px`;
      node.style.top = `${viewport.y + (box[1] - box[3] / 2) * viewport.scale}px`;
      node.style.width = `${box[2] * viewport.scale}px`; node.style.height = `${box[3] * viewport.scale}px`;
    }
    dirty = true; schedule();
  }
  function paintGlow(width, height, size) {
    // A see-through shell keeps the black screen behind it, so its glow stops at the shell's
    // edge and needs the shell's own sharpness. Under solid plastic a soft field is enough.
    const cut = seeThroughBody(theme), key = `${size}/${bodyGlowColor(theme)}/${cut}`;
    if (glowKey === key) return;
    glowKey = key;
    const density = bodyGlowDensity(dpr, cut);
    glow.width = Math.max(1, Math.round(width * density)); glow.height = Math.max(1, Math.round(height * density));
    const ctx = glow.getContext("2d"), sx = glow.width / width, sy = glow.height / height;
    ctx.setTransform(sx * viewport.scale, 0, 0, sy * viewport.scale, sx * viewport.x, sy * viewport.y);
    paintBodyGlow(ctx, padSilhouette(l), theme, { cut: cut ? bodyPath(l) : null });
  }
  const glowStops = onPlayerGlow(() => { if (sizeKey) paintGlow(element.clientWidth, element.clientHeight, sizeKey); });
  function update(next) {
    // A caller that mirrors a physical pad passes axes and buttons only: held extras stand.
    const held = next.extra || extras;
    const nextSignature = JSON.stringify([next.axes, next.buttons, menuDown, disconnectDown, held]);
    if (signature === nextSignature) return false;
    if (enabledEffects()) for (let i = 0; i < 4; i++) if (next.buttons[i] > .5 && input.buttons[i] <= .5) {
      const t = padTargets(l).find(t => t.id === BUTTONS[i]);
      if (t) bursts.push({ center: t.center, radius: t.cap || l.faceRadius, color: theme.accent, time: performance.now() });
    }
    signature = nextSignature; input = { axes: [...next.axes], buttons: [...next.buttons], extra: [...held] }; dirty = true; schedule();
    return true;
  }
  function emit(at = performance.now()) {
    const next = NEUTRAL(), held = new Set(); menuDown = false; disconnectDown = false;
    // A second D-pad can stand in for the right stick: full push in the pressed directions.
    const push = i => { next.axes[i === 14 || i === 15 ? 2 : 3] += i === 12 || i === 14 ? -1 : 1; };
    for (const source of [...pointers.values(), ...keys.values()]) {
      const { target: t, point } = source;
      if (t.kind === "disconnect") { disconnectDown = true; continue; }
      if (t.kind === "menu") { menuDown = true; continue; }
      if (t.kind === "dpad") {
        const dirs = dpadDirections(point, t.center || l.dpad, t.arm || l.arm, { fourWay: consoleMode, held: source });
        for (const i of consoleMode ? menuDirections(dirs, source) : dirs) if (t.sends === "stick.right") push(i); else next.buttons[i] = 1;
      }
      else if (t.kind === "stick") {
        const i = t.id === "stick.left" ? 0 : 2, v = source.quiet ? [0,0] : source.vector || touchStickVector(point, source.origin || t.center, t.radius ?? l.well);
        if (feel.tick && point) {
          if (Math.hypot(...v) > .5) source.away = true;
          if (source.away && !v[0] && !v[1]) { source.away = false; onTick("small"); }
        }
        next.axes[i] += v[0]; next.axes[i+1] += v[1];
      } else if (partDirections.has(t.id)) { const d = partDirections.get(t.id); if (d.stick) push(d.button); else next.buttons[d.button] = 1; }
      else if (extraIds.has(t.id)) held.add(t.id);
      else { const i = BUTTONS.indexOf(t.sends ?? t.id); if (i >= 0) {
        const amount = source.triggerY == null ? 1 : Math.min(1,Math.max(0,1-(point[1]-source.triggerY)/100));
        next.buttons[i] = Math.max(next.buttons[i],amount);
      } }
    }
    for (const i of [12,14]) if (next.buttons[i] && next.buttons[i+1]) next.buttons[i] = next.buttons[i+1] = 0;
    next.extra = [...extraIds].filter(id => held.has(id));
    const freshExtra = next.extra.some(id => !extras.includes(id)), extraChanged = freshExtra || next.extra.length !== extras.length;
    for (const i of [0, 2]) {
      const magnitude = Math.max(1, Math.hypot(next.axes[i], next.axes[i + 1]));
      next.axes[i] /= magnitude; next.axes[i + 1] /= magnitude;
    }
    const pressed = freshExtra || next.buttons.some((v,i) => v > .5 && input.buttons[i] <= .5);
    const released = extraChanged && !freshExtra || next.buttons.some((v,i) => v <= .5 && input.buttons[i] > .5);
    if ((pressed && !onPress) || (!pressed && released)) onFeedback(pressed ? 10 : 4);
    // One click and tap per change, for the biggest key that went down.
    if (pressed) {
      const kinds = next.buttons.flatMap((v, i) => v > .5 && input.buttons[i] <= .5 ? [pressKind(i)] : []);
      onPress?.(freshExtra ? "button" : ["button", "shoulder", "dpad", "small"].find(k => kinds.includes(k)));
    }
    extras = next.extra;
    if (update(next)) onChange(next, { at });
    if (extraChanged) onParts([...extras], { at });
  }
  const local = e => padPoint(e.clientX, e.clientY, element.getBoundingClientRect(), viewport, turn);
  listen(element, "pointerdown", e => {
    if (paused || document.hidden || e.button > 0) return;
    const point = local(e), hit = hitPad(l, point);
    const target = hit?.id === "menu.select" && status.hostMissing ? { ...hit, kind: "disconnect" } : hit;
    if (!target) return;
    e.preventDefault();
    if (target.kind === "stick" && [...pointers.values()].some(p => p.target.id === target.id)) return;
    const held = {target, point, start: point, began: inputTime(e)};
    if (feel.analog && ["trigger.left","trigger.right"].includes(target.id)) held.triggerY = point[1];
    if (feel.relative && target.id==="stick.left" && Math.hypot(point[0]-target.center[0],point[1]-target.center[1]) <= target.radius*.35) held.origin=point;
    pointers.set(e.pointerId, held); element.setPointerCapture(e.pointerId);
    if (target.kind === "stick") {
      const id = pressOf(target);
      // Landing accuracy and movement are distinct. A near-center landing stays
      // neutral only until it moves outside the small contact slop.
      held.quiet = !!id && (!!held.origin || Math.hypot(point[0]-target.center[0],point[1]-target.center[1]) <= target.radius*.20);
      held.tap = held.quiet;
      // Click on a quiet tap. On a second central press keep the click while moving.
      if (held.tap && held.began - (lastTap.get(id) ?? -Infinity) <= 300) {
        held.tap = false;
        key(id,true,"hold:"+e.pointerId,held.began);
      }
      lastTap.delete(id);
      if (held.tap === false && id && keys.has("hold:"+e.pointerId)) keys.delete("tap:"+id);
    }
    if (target.kind === "stick" || !onPress && ["menu","disconnect"].includes(target.kind)) onFeedback(10);
    if (["menu", "disconnect"].includes(target.kind)) onPress?.("small");
    emit(inputTime(e));
  });
  function atRest(held, point) {
    return Math.hypot(point[0]-held.start[0],point[1]-held.start[1]) <= .04 * held.target.radius;
  }
  const face = t => t?.kind === "button" && (t.control || t.id.startsWith("face."));
  listen(element, "pointermove", e => {
    if (paused || document.hidden) return;
    const held = pointers.get(e.pointerId); if (!held) return;
    e.preventDefault();
    const point = local(e), t = held.target;
    if (held.quiet && (!atRest(held,point) || e.getCoalescedEvents?.().some(p => !atRest(held, local(p))))) held.quiet = held.tap = false;
    if (face(t)) {
      const over = hitPad(l,point);
      if (face(over)) held.target = over;
      else if (Math.hypot(point[0]-t.center[0],point[1]-t.center[1]) > (t.radius || l.faceRadius)*2) pointers.delete(e.pointerId);
    } else if (t.kind === "dpad" && Math.hypot(point[0]-t.center[0],point[1]-t.center[1]) > 2.2*(t.arm||l.arm)) pointers.delete(e.pointerId);
    held.point = point;
    emit(inputTime(e));
  });
  function release(e) {
    const held = pointers.get(e.pointerId); if (!held) return;
    pointers.delete(e.pointerId);
    keys.delete("hold:"+e.pointerId);
    const now = inputTime(e);
    if (held.tap && e.type==="pointerup" && now-held.began < 220 && atRest(held,local(e))) {
      const id=pressOf(held.target),source="tap:"+id;
      lastTap.set(id,now);
      key(id,true,source,now);
      const timer=setTimeout(()=>{timers.delete(timer);key(id,false,source);},90);timers.add(timer);
    }
    if (["menu", "stick", "disconnect"].includes(held.target.kind)) onFeedback(4);
    emit(inputTime(e));
    if (held.target.kind === "menu" && e.type === "pointerup" && hitPad(l, local(e))?.id === "options") onMenu();
    if (held.target.kind === "disconnect" && status.hostMissing && e.type === "pointerup" && hitPad(l, local(e))?.id === "menu.select") onDisconnect();
  }
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) listen(element, type, release);
  function key(id, down, source = id, at = performance.now()) {
    if (down && (paused || document.hidden)) return;
    const leaving = !down && keys.get(source)?.target.kind === "disconnect" && status.hostMissing;
    if (down && id === "menu.select" && status.hostMissing && !keys.has(source)) onPress?.("small");
    if (down) keys.set(source, { target: { id, kind: id === "menu.select" && status.hostMissing ? "disconnect" : id === "options" ? "menu" : "button" } });
    else keys.delete(source);
    emit(at);
    if (leaving) onDisconnect();
  }
  // Each control's accessible box in design units [cx, cy, w, h], for the current layout.
  function accessBoxes() {
    const boxes = new Map();
    for (const t of padTargets(l)) {
      if (t.kind === "dpad") {
        for(const t of dpadTargets(l))boxes.set(t.id,[...t.center,t.width,t.height]);
        continue;
      }
      if (t.rect) {
        // Bumpers: the visible part of the band.
        const [x, y, w, h] = t.rect, from = Math.max(x, 0), to = Math.min(x + w, l.width), top = Math.max(0, y), bottom = Math.min(l.height, y + h);
        boxes.set(t.id, [(from + to) / 2, (top + bottom) / 2, to - from, bottom - top]);
        continue;
      }
      boxes.set(t.id, [...t.center, t.radius ? 2 * t.radius : t.width, t.radius ? 2 * t.radius : t.height]);
    }
    return boxes;
  }
  function spokenName(t) {
    if (home && t.id === "menu.select") return pairingLabel("Scan QR code");
    if (home && t.id === "menu.start") return pairingLabel("Enter code");
    if (practice && t.id === "menu.select") return pairingLabel("Back");
    if (!t.control) return l.compactLabels?.[t.id] || captions[t.id] || spokenLabel(labels()[t.id]) || DESCRIPTIONS[t.id] || t.id;
    // A part's control: its printed name, with what the part is for a button that shows none.
    const c = l.controls.find(c => c.id === t.control), name = c.kind === "button" ? spokenLabel(controlName(c, labels())) : "";
    if (captions[t.id]) return captions[t.id];
    if (c.kind === "stick") return t.id === "stick.left" ? "Left analog stick" : "Right analog stick";
    return name || PART_NAMES[c.part] + " " + c.slot;
  }
  // `press`: what Space or Enter holds on a focused stick (its click), or null when it has none.
  function accessible(id, label, stick = false, press = stick && !compact ? id + ".press" : null) {
    const button = document.createElement("button"); button.type = "button";
    button.className = "pad-control"; button.dataset.control = id;
    button.setAttribute("aria-label", label); button.setAttribute("aria-description", stick ? "Use arrow keys to move. Release to center." : id === "options" ? (consoleMode && consoleMode !== "game" ? "Go back" : "Controller options") : "Hold to press. Release to let go.");
    access.push([button, id]); element.append(button);
    listen(button, "keydown", e => {
      if (paused) return;
      if (stick && e.code.startsWith("Arrow")) {
        e.preventDefault(); e.stopPropagation();
        keys.set(id+e.code,{target:{id,kind:"stick"},vector:[e.code==="ArrowLeft"?-1:e.code==="ArrowRight"?1:0,e.code==="ArrowUp"?-1:e.code==="ArrowDown"?1:0]});emit(inputTime(e));
      } else if (["Space","Enter"].includes(e.code)) { e.preventDefault(); e.stopPropagation(); if (!e.repeat && !(stick&&!press)) key(stick?press:id,true,"focus:"+id+":"+e.code,inputTime(e)); }
    });
    listen(button, "keyup", e => {
      if (stick && e.code.startsWith("Arrow")) {e.preventDefault();e.stopPropagation();keys.delete(id+e.code);emit(inputTime(e));}
      else if (["Space","Enter"].includes(e.code)) {e.preventDefault();e.stopPropagation();const source="focus:"+id+":"+e.code,held=keys.has(source);key(stick?press||id:id,false,source,inputTime(e));if(held&&id==="options")onMenu();}
    });
    // Screen readers activate buttons with a click rather than a PointerEvent sequence.
    listen(button, "click", e => {
      if(e.detail!==0||paused)return;
      if(id==="options")return onMenu();
      if(id==="menu.select"&&status.hostMissing){onPress?.("small");onDisconnect();return;}
      if(stick&&!press)return;
      const inputId=stick?press:id;key(inputId,true,"assistive:"+id,inputTime(e));const timer=setTimeout(()=>{timers.delete(timer);key(inputId,false,"assistive:"+id);},120);timers.add(timer);
    });
    listen(button,"blur",()=>{
      let changed=false;
      for(const key of keys.keys()) if(key.startsWith("focus:"+id+":") || key.startsWith(id+"Arrow") || key==="assistive:"+id) {keys.delete(key);changed=true;}
      if(changed)emit();
    });
  }
  for (const t of padTargets(l)) {
    if(t.kind==="dpad") {
      // A parts layout can have two D-pads; the second one's arrows carry its side in their names.
      if(t.control)for(const d of dpadTargets(l).filter(d=>d.pad===t.id))accessible(d.id,(t.id==="dpad"?"D-pad ":t.control.includes(".left.")?"Left D-pad ":"Right D-pad ")+d.id.split(".").at(-1));
      else for(const id of ["dpad.up","dpad.down","dpad.left","dpad.right"])accessible(id,id.replace("dpad.","D-pad "));
      continue;
    }
    if(t.control){
      accessible(t.id,spokenName(t),t.kind==="stick",t.press||null);
      continue;
    }
    accessible(t.id,spokenName(t),t.kind==="stick");
  }
  const statusNode=document.createElement("div");statusNode.id="pad-status";statusNode.className="pad-status-accessible";statusNode.setAttribute("role","status");element.append(statusNode);
  const readoutNode=document.createElement("div");readoutNode.id="pad-readout";readoutNode.className="pad-status-accessible";element.append(readoutNode);
  const observer = new ResizeObserver(resize);observer.observe(element);
  // Turning the phone over swaps the safe area between the edges without resizing the pad.
  for (const type of ["resize", "orientationchange"]) listen(window, type, () => requestAnimationFrame(resize));
  listen(media,"change",()=>{dirty=true;schedule();});listen(document,"visibilitychange",()=>{if(document.hidden){cancelAnimationFrame(frame);frame=0;}else schedule();});
  // Canvas fonts load lazily; request the LCD face before waiting for font readiness.
  const fontsReady=watchPixelFonts(()=>{if(!dead){dirty=true;schedule();}},events.signal);
  function watchDensity() {
    const density=matchMedia(`(resolution: ${devicePixelRatio || 1}dppx)`);
    listen(density,"change",()=>{resize();watchDensity();},{once:true});
  }
  watchDensity();resize();
  return {
    // Read-only test geometry. DOM boxes already include the page's CSS rotation.
    targets() {
      if (dead || paused || element.hidden) return [];
      resize();
      const bounds = element.getBoundingClientRect();
      const origin = testViewportPoint([0, 0], bounds, turn);
      const vector = p => testViewportPoint(p, bounds, turn).map((v, i) => v - origin[i]), all = padTargets(l);
      const controls = home ? [...access, [home, "practice"]] : access;
      return controls.flatMap(([node, id]) => {
        const r = node.getBoundingClientRect(), stick = id === "stick.left" || id === "stick.right", target = stick ? all.find(t => t.id === id) : null;
        const radius = (target?.radius ?? l.well) * viewport.scale, press = target ? pressOf(target) : null;
        const control={ id, kind: stick ? "stick" : id === "options" ? "menu" : "button", label: node.getAttribute("aria-label"),
          rect: [r.left, r.top, r.width, r.height], center: [r.left + r.width / 2, r.top + r.height / 2],
          ...(stick ? { drag: { x: vector([radius, 0]), y: vector([0, radius]) } } : {}) };
        return press?[control,{id:press,kind:"gesture",label:"Press "+node.getAttribute("aria-label"),rect:control.rect,center:control.center,target:id,gesture:"hold"}]:[control];
      });
    },
    update, key, get layout(){return l;},
    get active(){return pointers.size>0||keys.size>0;},
    setTheme(value,effects=animation){theme=value;animation=effects;skin=theme.bodyId||skin;sizeKey="";resize();dirty=true;schedule();},
    setTurn(value){turn=value;sizeKey="";resize();},
    /** New names or colours for the controls this pad already has, printed in place: a stick or a
     *  button that is held stays held. Other controls need another pad. */
    rename(next){
      captions=next.captions||{};compact=next.compact||null;parts=next.parts||null;
      sizeKey="";resize();
      const targets=new Map(padTargets(l).filter(t=>t.kind!=="dpad").map(t=>[t.id,t]));
      for(const [node,id] of access)if(targets.has(id)&&!(id==="menu.select"&&status.hostMissing))node.setAttribute("aria-label",spokenName(targets.get(id)));
      dirty=true;schedule();
    },
    /** True when the look's light follows the phone (polished metal, gold keys, a glossy or see-through sheen). */
    get shiny(){return reactsToTilt(theme);},
    /** The phone's tilt for a shiny look, from look-tilt.mjs; REST_LIGHT (or null) brings back the still look. */
    setLight(value){
      const next=value||REST_LIGHT;
      if(next===REST_LIGHT?light===REST_LIGHT:!lightMoved(next,light))return;
      light=next;if(theme.keyMetal)dirty=true;schedule();
    },
    setStatus(value){
      // BACK uses the red SELECT key and its existing release-to-leave behaviour.
      if (practice) value = { hostMissing: true };
      value={...value};
      for(const key of ["hint","label","name","route"])if(key in value)value[key]=String(value[key]??"");
      if (value.hint !== undefined && value.hint !== status.hint) {
        const keepPage = ["N3","N4","N6"].includes(value.code) && value.code === hintCode;
        hintCode = value.code || "";
        if (!keepPage) {
        clearInterval(hintTimer); status.hintPage = 0;
        if (value.hint.length > 28) hintTimer = setInterval(() => {
          if (!paused && !document.hidden && !element.hidden) { status.hintPage++; dirty = true; schedule(); }
        }, LCD_PAGE_MS);
        }
      }
      status={...status,...value};
      for (const [node, id] of access) if (id === "menu.select") {
        node.setAttribute("aria-label", home ? pairingLabel("Scan QR code") : practice ? pairingLabel("Back") : status.hostMissing ? "Disconnect" : captions[id] || spokenLabel(labels()[id]) || "Select");
        node.setAttribute("aria-description", practice ? pairingLabel("Return to the games, then close Practice.") : status.hostMissing ? "Leave this game and return to scanning." : "Hold to press. Release to let go.");
      }
      const accessibleStatus=[status.label,status.name,status.route,status.hint,status.cellular?"Mobile data":""].filter(Boolean).join(" · ");
      if (statusNode.textContent !== accessibleStatus) statusNode.textContent=accessibleStatus;
      // The game's readout, readable on demand (not announced at every update, as a lap timer would be).
      const readout=status.lcd?.length?"Game screen: "+status.lcd.join(" · "):"";
      if (readoutNode.textContent !== readout) readoutNode.textContent=readout;
      dirty=true;schedule();
    },
    setPaused(value){paused=value;if(paused){cancelAnimationFrame(frame);frame=0;}else{dirty=true;schedule();}},
    neutral(){for(const timer of timers)clearTimeout(timer);timers.clear();pointers.clear();lastTap.clear();keys.clear();menuDown=disconnectDown=false;const had=extras.length;extras=[];update({...NEUTRAL(),extra:[]});if(had)onParts([]);},
    destroy(){dead=true;glowStops();cancelAnimationFrame(frame);clearInterval(hintTimer);observer.disconnect();events.abort();for(const timer of timers)clearTimeout(timer);pointers.clear();lastTap.clear();keys.clear();element.replaceChildren();},
  };
}
