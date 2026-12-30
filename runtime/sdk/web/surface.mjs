// A drawn surface on the phone: the game describes it (src/surface.mjs), this draws it full
// screen in the controller's theme and turns touches into game events. No DOM controls, no system
// keyboard, no scrolling: keys, the drawing paper and the keyboard are all painted hardware.
import { normalizeSurface, layoutSurface, keyGrid, keyboardGrid, timerLeft, surfaceFit } from "../src/surface.mjs";
import { TrackpadGesture } from "./trackpad-gesture.mjs";
import { surfaceSteps } from "./surface-transition.mjs";
import { accentKeys, liveKey, liveText } from "../src/keyboard-input.mjs";
import { layoutFor, keyRows, applyKey, textOf } from "../src/keyboards.mjs";
import { padTheme } from "./gamepad-paint.mjs";
import { surfaceOutline, paintSurfaceShell, paintSurfaceLCD, paintKey, paintMenuKey, paintQuickKey, paintStrokes, paintPaperNote, paintTurnGlow, paintTrackpadTouches, paintSecretCover, lcdGeometry, gridLabel } from "./surface-paint.mjs";
import { paintBodyGlow, bodyGlowColor, bodyGlowDensity, onPlayerGlow, seeThroughBody } from "./body-glow.mjs";
import { touchRects } from "./touch-layout.mjs";
import { watchPixelFonts } from "./pixel-font.mjs";
import { safeAreaReader } from "./safe-area.mjs";
import { applySurfacePatch } from "./surface-patch.mjs";
import { inputTime } from "./input-time.mjs";
import { paintLCDNotice, LCD_PAGE_MS } from "./lcd-text.mjs";

const TIP_SECONDS = 4.5;
const graphemes = (s) => (typeof Intl !== "undefined" && Intl.Segmenter ? [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)].map((g) => g.segment) : [...s]);

// Test coordinates are the inverse of toDesign(), including the element's viewport offset.
export function testViewportPoint([x, y], bounds, turn = 0) {
  if (turn === 90) return [bounds.left + bounds.width - y, bounds.top + x];
  if (turn === -90 || turn === 270) return [bounds.left + y, bounds.top + bounds.height - x];
  if (Math.abs(turn) === 180) return [bounds.left + bounds.width - x, bounds.top + bounds.height - y];
  return [bounds.left + x, bounds.top + y];
}

export function testViewportRect([x, y, w, h], bounds, turn = 0) {
  const a = testViewportPoint([x, y], bounds, turn);
  const b = testViewportPoint([x + w, y + h], bounds, turn);
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])];
}

function browserKeyboardLanguage() {
  for (const tag of navigator.languages || []) {
    const id = layoutFor(tag);
    if (id !== "en" || /^en(?:[-_]|$)/i.test(tag)) return id;
  }
  return navigator.language || "en";
}

/**
 * createSurface({ element, skin, language, onEvent(name, payload), onMenu(), onPress(kind), insets })
 * returns { show(view), state(shared), resize(), destroy() }. `shared` is the room's public phone
 * state (for example the drawing's strokes), used when the phone joins mid-round.
 */
export function createSurfaceView({ element, skin = "classic", theme: suppliedTheme = null, animation = false, language = browserKeyboardLanguage, onEvent = () => {}, onButton = () => {}, onMenu = () => {}, onPress = () => {}, onDraw = () => {}, insets = null }) {
  let theme = suppliedTheme || padTheme(skin);
  const reduced=matchMedia("(prefers-reduced-motion: reduce)");
  // `turn` is the page's rotation when a portrait phone shows the surface sideways (as the pad).
  let turn = 0;
  const safeArea = safeAreaReader(), edges = () => (insets ? insets() : safeArea(turn));
  // The glow behind the body is the bottom layer: painted when the layout changes, never per
  // frame. It lives in its own shadow tree, so the shell and the live layer stay the view's only
  // two canvases for every page and selector that addresses them.
  const backdrop = document.createElement("div"), glow = document.createElement("canvas");
  backdrop.className = "surface-backdrop"; backdrop.setAttribute("aria-hidden", "true");
  backdrop.style.cssText = "position:absolute;inset:0;pointer-events:none"; glow.style.cssText = "display:block;width:100%;height:100%";
  backdrop.attachShadow({ mode: "open" }).append(glow); element.append(backdrop);
  let glowKey = "";
  const shell = document.createElement("canvas"), live = document.createElement("canvas");
  for (const c of [shell, live]) { c.className = "surface-canvas"; c.setAttribute("aria-hidden", "true"); element.append(c); }
  const sctx = shell.getContext("2d"), lctx = live.getContext("2d");
  const events = new AbortController(), listen = (t, type, fn, o = {}) => t.addEventListener(type, fn, { ...o, signal: events.signal });
  const access = document.createElement("div"); access.className = "surface-access"; access.setAttribute("role","group"); access.setAttribute("aria-label","Game controller"); element.append(access);
  Object.assign(access.style,{position:"absolute",inset:"0",pointerEvents:"none"});
  const accessNodes = new Map(), accessTimers = new Map(), revealed = new Set(), accessHeld = new Map();

  let desc = null, layout = null, fit = surfaceFit(0, 0), viewport = { x: 0, y: 0, scale: 0 }, dpr = 1, sizeKey = "", frame = 0, dead = false;
  let receivedAt = 0, flash = null, flashSeen = new Set(), tipStart = 0, paused = false;
  let connection = {}, suspended = false, noticeSince = 0;
  let localActions = {}, localTextLimit = null, rawText = false, cssInk = false;
  let inkProbe = null;
  const blocked = p => suspended && p.kind !== "menu" && !(p.kind === "key" && Object.hasOwn(localActions,p.key.event));
  // Per-surface local state: what the player has picked and typed. A new surface id resets it.
  let local = freshLocal(), accent = null;
  const pointers = new Map(); // pointerId -> { kind: "key" | "board" | "menu" | "draw", ... }
  const pressedButtons = new Set();
  // A gamepad button stays down while any touch or accessible control holds it.
  function syncButton(index, event) {
    const down = [...pointers.values()].some(p => p.kind === "key" && p.key.button === index)
      || [...accessHeld.values()].includes(index);
    if (pressedButtons.has(index) === down) return;
    if (down) pressedButtons.add(index);
    else pressedButtons.delete(index);
    onButton(index, down, event ? { at: inputTime(event) } : undefined);
  }
  function freshLocal() { return { toggles: new Map(), text: { text: "" }, page: "letters", layout: null, strokes: [], strokeId: 0, drawing: null }; }

  // ---------------------------------------------------------------------------------------
  // Showing a surface.
  function show(view, { actions = {}, maxTextLength = null, rawText: submitRawText = false, cssInk: keepCSSInk = false } = {}) {
    const next = normalizeSurface(view?.surface);
    if (!next) return false;
    cssInk = keepCSSInk;
    if (cssInk) {
      // Older canvas palettes accept CSS colours. Keep their exact tool value for the wire;
      // only the shaded hardware keycap needs a six/eight-digit hex rendering colour.
      const inks = new Map();
      walk(view.surface.root, n => (n.keys || []).forEach(k => { if (k.tool === "color") inks.set(k.id, k.value); }));
      walk(next.root, n => (n.keys || []).forEach(k => {
        const value = inks.get(k.id);
        if (k.tool !== "color" || typeof value !== "string" || !CSS.supports("color", value)) return;
        k.value = value;
        if (!k.color) {
          if (!inkProbe) {
            const probe = document.createElement("canvas"); probe.width = probe.height = 1;
            inkProbe = probe.getContext("2d", { willReadFrequently: true });
          }
          inkProbe.clearRect(0, 0, 1, 1); inkProbe.fillStyle = value; inkProbe.fillRect(0, 0, 1, 1);
          k.color = "#" + [...inkProbe.getImageData(0, 0, 1, 1).data].map(v => v.toString(16).padStart(2, "0")).join("");
        }
      }));
    }
    localActions = actions;
    // Local adapters can preserve an older editor's limit without changing wire descriptions.
    localTextLimit = Number.isInteger(maxTextLength) ? Math.max(1,Math.min(256,maxTextLength)) : null;
    // Older text forms submit the exact value, including spaces and an empty answer.
    rawText = submitRawText;
    // Even an all-key controller reserves its connection LCD on the first frame.
    let hasLCD = false; walk(next.root, n => { if (n.type === "lcd") hasLCD = true; });
    if (!hasLCD) next.root = { type: "column", children: [{ type: "lcd", size: 92, title: "Controller+", text: "Ready" }, next.root] };
    const padRoutes=[];
    function padRoute(n,path=[]) { if(n.type==="trackpad"&&n.enabled)padRoutes.push({...n,path:path.join('.')});(n.children||[]).forEach((c,i)=>padRoute(c,[...path,i])); }
    padRoute(next.root);
    const fresh = !desc || desc.id !== next.id;
    const padChanged = [...pointers.values()].some(p=>p.kind==="pad"&&!padRoutes.some(n=>n.path===p.node.path&&n.event===p.node.event&&n.clickEvent===p.node.clickEvent&&n.scrollEvent===p.node.scrollEvent&&n.touchEvent===p.node.touchEvent));
    // A profile can change the layout without replacing the typing surface. Keep
    // committed text, finish any composition and cancel touches on the old keys.
    const layoutRequest = root => {
      let language = null;
      walk(root, n => { if (n.type === "keyboard") language = n.language; });
      return language;
    };
    const changedLayout = !fresh && layoutRequest(desc.root) !== layoutRequest(next.root);
    if (fresh || padChanged || changedLayout) suspendInputs(true);
    if (changedLayout) {
      local.layout = null;
      local.page = "letters";
      local.text = { text: textOf(local.text) };
    }
    if (fresh) {
      local = freshLocal();
      // Tools start on the keys the game marked selected.
      walk(next.root, (n) => n.type === "keys" && n.keys.forEach((k) => k.toggle && k.selected && local.toggles.set(k.toggle, k.id)));
      tipStart = performance.now();
    }
    if (cssInk) walk(next.root, n => (n.keys || []).forEach(k => {
      if (k.tool === "color" && local.toggles.get(k.toggle) === k.id) local.ink = { id: k.id, value: k.value };
    }));
    const relayout = !desc || JSON.stringify(shape(desc.root)) !== JSON.stringify(shape(next.root));
    desc = next;
    receivedAt = performance.now();
    // Flashes show once each, the first time their id arrives.
    receiveFlashes();
    if (relayout || fresh || !layout) { sizeKey = ""; resize(); }
    else { layout = layoutSurface(desc, fit); stampPaths(); }
    schedule();
    return true;
  }
  function patch(value) {
    if (!applySurfacePatch(desc,value)) return false;
    if (flash && value.parts?.[flash.part]?.flash === null) flash = null;
    receiveFlashes();
    for (const part of layout.parts) for (const key of part.node.keys || []) {
      const change = value.keys?.[key.id];
      if (key.toggle && change && Object.hasOwn(change,"selected")) {
        if (change.selected) local.toggles.set(key.toggle,key.id);
        else if (local.toggles.get(key.toggle) === key.id) local.toggles.delete(key.toggle);
      }
    }
    schedule(); return true;
  }
  /** The room's shared phone state: strokes from the game, so a returning artist sees them. */
  function state(shared, { authoritativeCanvas = false } = {}) {
    if (Array.isArray(shared?.canvas) && !local.drawing) {
      // Older drawing packets also show the shared page to spectators, including additions,
      // edits and clears. Explicit surfaces retain their optimistic local stroke handling.
      if (authoritativeCanvas) {
        local.strokes = shared.canvas.map(s => ({ ...s, sent: true }));
        schedule();
        return;
      }
      const mine = local.strokes;
      if (!mine.length && shared.canvas.length) {
        local.strokes = shared.canvas.map((s) => ({ ...s, sent: true }));
        // New strokes number on from the restored ones, so undo never mixes two strokes up.
        for (const s of local.strokes) if (Number.isInteger(s.stroke)) local.strokeId = Math.max(local.strokeId, s.stroke);
        schedule();
      }
      if (mine.length && !shared.canvas.length) { local.strokes = []; schedule(); } // cleared by the game
    }
  }
  const walk = (n, fn) => { fn(n); (n.children || []).forEach((c) => walk(c, fn)); };
  function receiveFlashes() {
    walk(desc.root, n => {
      if (n.type === "lcd" && n.flash && !flashSeen.has(n.flash.id)) {
        flashSeen.add(n.flash.id); flash = { ...n.flash, part: n.id, at: performance.now() };
      }
    });
  }
  function lcdLive(node, now) {
    const tips = node.tips || [];
    const board = layout.parts.find(p => p.node.type === "keyboard")?.node;
    const age = flash ? (now - flash.at) / 1000 : 0;
    if (flash && age > 1.4) flash = null;
    return {
      turn: desc.turn || null, blink: Math.floor(now / 480) % 2 === 0,
      entry: node.entry && board ? { graphemes: graphemes(board.input ? liveText(local.text) : textOf(local.text)), slots: board.slots } : null,
      tip: tips.length ? tips[Math.floor((now - tipStart) / 1000 / TIP_SECONDS) % tips.length] : "",
      timerLeft: node.timer ? timerLeft(node.timer, receivedAt, now) : null,
      flash: flash ? { ...flash, age } : null,
    };
  }
  // Everything that moves parts or keys: a change re-lays the surface out (gap, key shape and
  // columns included, so the same surface id can change them).
  const shape = (n) => ({ t: n.type, w: n.weight, s: n.size, k: n.keys?.length, a: n.aspect, c: (n.children || []).map(shape), q: !!n.quick, cs: n.charset, sl: n.slots, g: n.gap, sh: n.shape, co: n.columns });

  // ---------------------------------------------------------------------------------------
  // Size and layers.
  function resize() {
    const width = element.clientWidth, height = element.clientHeight;
    if (dead || !desc) return;
    if (!width || !height) { viewport.scale = 0; return; }
    dpr = Math.min(devicePixelRatio || 1, 3);
    const keep = edges(), key = `${width}/${height}/${dpr}/${keep.left}/${keep.right}/${keep.bottom}`;
    if (key === sizeKey) return;
    sizeKey = key;
    fit = surfaceFit(width, height, keep);
    layout = layoutSurface(desc, fit);
    stampPaths();
    viewport = { scale: fit.scale, x: (width - fit.size[0] * fit.scale) / 2, y: (height - fit.size[1] * fit.scale) / 2 };
    for (const c of [shell, live]) { c.width = Math.round(width * dpr); c.height = Math.round(height * dpr); }
    paintGlow(width, height, key);
    setTransform(sctx); sctx.clearRect(0, 0, fit.size[0], fit.size[1]);
    paintSurfaceShell(sctx, layout, fit, theme, skin);
    schedule();
  }
  function setTransform(ctx) { ctx.setTransform(dpr * viewport.scale, 0, 0, dpr * viewport.scale, dpr * viewport.x, dpr * viewport.y); }
  function paintGlow(width, height, size) {
    // A see-through body keeps the screen behind it, so its glow stops at the body's edge and
    // needs the body's own sharpness. Under solid plastic a soft field is enough.
    const cut = seeThroughBody(theme), next = `${size}/${bodyGlowColor(theme)}/${cut}`;
    if (next === glowKey) return;
    glowKey = next;
    const density = bodyGlowDensity(dpr, cut);
    glow.width = Math.max(1, Math.round(width * density)); glow.height = Math.max(1, Math.round(height * density));
    const ctx = glow.getContext("2d"), sx = glow.width / width, sy = glow.height / height;
    ctx.setTransform(sx * viewport.scale, 0, 0, sy * viewport.scale, sx * viewport.x, sy * viewport.y);
    paintBodyGlow(ctx, surfaceOutline(fit), theme, { cut: cut ? surfaceOutline(fit) : null });
  }
  const glowStops = onPlayerGlow(() => { if (sizeKey && viewport.scale) paintGlow(element.clientWidth, element.clientHeight, sizeKey); });
  function schedule() { if (!frame && !dead) frame = requestAnimationFrame(draw); }

  // ---------------------------------------------------------------------------------------
  // Drawing the live layer.
  // The languages a keyboard offers: the game's choice, the player's own, and English.
  function languagesFor(node) {
    return [...new Set([node.language !== "auto" ? layoutFor(node.language) : null, layoutFor(language()), "en"].filter(Boolean))];
  }
  const shifted = () => !!local.text.composing?.shift;
  function keyboardFor(node) {
    local.layout ||= languagesFor(node)[0];
    return keyRows(local.layout, { charset: node.charset, shift: shifted(), page: local.page });
  }
  /** The keyboard as drawn: the layout's characters, with controls placed like hardware keys. */
  function boardRows(node) {
    if (node.charset === "digits") { const board = keyboardFor(node); return { rows: board.rows, direction: board.direction }; }
    // The letter rows (or symbol rows) only; controls are placed here, like hardware keys.
    local.layout ||= languagesFor(node)[0];
    const symbols = local.page === "symbols";
    const board = keyRows(local.layout, { charset: symbols ? "text" : "letters", shift: shifted(), page: local.page });
    let rows, kana = false;
    // A kana table (rows of five sounds, gaps where a row has fewer) is turned to fit a
    // landscape phone: five vowel rows, one column per consonant row, blanks kept as blanks.
    const table = board.rows.filter((r) => r.length === 5 && r.some((k) => k.kind === "char"));
    if (table.length >= 6) {
      kana = true;
      rows = [0, 1, 2, 3, 4].map((i) => table.map((r) => (r[i].kind === "char" ? r[i] : { kind: "gap" })));
    } else {
      rows = board.rows.map((r) => r.filter((k) => k.kind === "char")).filter((r) => r.length);
      if (!symbols && node.charset === "text") rows[rows.length - 1].unshift({ kind: "shift", width: 1.5 });
      rows[rows.length - 1].push({ kind: "delete", width: 1.5 });
    }
    const bottom = [];
    if (node.charset === "text" || board.pages?.length > 1) bottom.push({ kind: "page", width: 1.5 });
    if (languagesFor(node).length > 1) bottom.push({ kind: "language", width: 1.2 });
    if (node.charset === "text") bottom.push({ kind: "char", text: "," }, { kind: "space", width: 4.5 }, { kind: "char", text: "." });
    if (kana) bottom.push({ kind: "delete", width: 1.5 });
    bottom.push({ kind: "enter", width: node.charset === "text" ? 2.2 : 4 });
    rows.push(bottom);
    return { rows, direction: board.direction };
  }
  function boardKeys(node, rect) {
    const board = boardRows(node);
    return { keys: keyboardGrid(board.rows,rect,board), direction: board.direction };
  }
  function boardLabel(k, node) {
    if (k.kind === "char") return { label: node.charset === "letters" ? k.text.toLocaleUpperCase(local.layout || undefined) : k.text };
    if (k.kind === "enter") return { label: node.input ? "ENTER" : node.submit.label, color: desc.accent || "#2f9b55" };
    if (k.kind === "delete") return { icon: "delete" };
    if (k.kind === "shift") return { icon: "shift" };
    if (k.kind === "space") return { label: "" };
    if (k.kind === "page") return { label: local.page === "letters" ? (node.charset === "text" ? "?123" : "\u2192") : "ABC" };
    if (k.kind === "language") return { icon: "globe" };
    return { label: "" };
  }
  function draw(now) {
    frame = 0;
    if (dead || !desc || !viewport.scale || paused || element.hidden || document.hidden) return;
    if(!fontsReady()){schedule();return;}
    setTransform(lctx);
    lctx.clearRect(-viewport.x / viewport.scale, -viewport.y / viewport.scale, live.width / dpr / viewport.scale + 2, live.height / dpr / viewport.scale + 2);
    const blink = Math.floor(now / 480) % 2 === 0;
    const turn = desc.turn || null;
    let animate = animation && !reduced.matches && theme.fx!=="none";
    if(animate){setTransform(sctx);sctx.clearRect(0,0,fit.size[0],fit.size[1]);paintSurfaceShell(sctx,layout,fit,theme,skin,now); }
    if (turn?.you && !suspended) { paintTurnGlow(lctx, fit, turn.color, now / 380); animate = true; }
    const pressedIds = new Set([...pointers.values()].filter((p) => p.kind === "key" || p.kind === "board").map((p) => p.id));
    for (const part of layout.parts) {
      const { node, rect } = part;
      if (node.type === "lcd") {
        if ((connection.text || suspended) && (part.menu || suspended)) {
          const { glass, menu, menuRadius, quick } = lcdGeometry(rect, !!part.menu, node.quick), [x,y,w,h] = glass;
          lctx.save(); lctx.beginPath(); lctx.rect(x,y,w,h); lctx.clip();
          lctx.fillStyle = theme.lcd; lctx.fillRect(x,y,w,h);
          if (part.menu) {
            paintLCDNotice(lctx, {x,y,w,h}, theme.ink, {hint: [connection.text,connection.action].filter(Boolean).join(" "), code: connection.code,
              hintPage: Math.floor((now-noticeSince)/LCD_PAGE_MS), onNoticePage: connection.onNoticePage}, Math.min(14, Math.max(10,h*.12)));
          }
          lctx.restore();
          if (part.menu) {paintMenuKey(lctx, menu, menuRadius, theme, [...pointers.values()].some(p=>p.kind==="menu"));if(quick)paintQuickKey(lctx,quick,menuRadius,theme,node.quick.icon,false);}
          animate = !!connection.text;
          continue;
        }
        const live = lcdLive(node, now);
        paintSurfaceLCD(lctx, rect, theme, node, { ...live, menu: !!part.menu });
        if (node.secret && !revealed.has(node.path) && ![...pointers.values()].some((p) => p.kind === "reveal" && p.node.path === node.path)) paintSecretCover(lctx, rect, theme, node.cover, !!part.menu, node.quick);
        if (part.menu) { const g = lcdGeometry(rect,true,node.quick); paintMenuKey(lctx, g.menu, g.menuRadius, theme, [...pointers.values()].some((p) => p.kind === "menu")); if(node.quick)paintQuickKey(lctx,g.quick,g.menuRadius,theme,node.quick.icon,[...pointers.values()].some(p=>p.kind==="quick")); }
        if (node.timer || turn?.you || live.entry || node.tips?.length > 1 || flash) animate = true;
      } else if (node.type === "keys") {
        const grid = keyHits(node, rect), labelSize = node.shape === "screen" ? gridLabel(lctx, grid) : undefined;
        for (const { key, rect: r } of grid) {
          const selected = key.toggle ? local.toggles.get(key.toggle) === key.id : !!key.selected;
          const look = blocked({kind:"key",key}) || key.send && !local.toggles.get(key.send) ? { ...key, disabled: true } : key;
          paintKey(lctx, look, r, theme, { shape: node.shape, pressed: pressedIds.has(node.path + "/" + key.id), selected, accent: "#ffc94a", tool: key.tool, labelSize });
        }
      } else if (node.type === "canvas") {
        const strokes = suspended ? [] : local.drawing ? [...local.strokes, local.drawing] : local.strokes;
        // Keep shared strokes readable in a small spectator preview. Drawing
        // input and the player's actual brush width are unchanged.
        paintStrokes(lctx, rect, strokes, node.enabled ? 0 : 2/viewport.scale);
        if (!node.enabled) paintPaperNote(lctx, rect, "");
        else if (node.ink && node.ink.value <= 0) paintPaperNote(lctx, rect, "Out of ink");
      } else if (node.type === "trackpad") {
        const touches = [...pointers.values()].filter((p) => p.kind === "pad").map((p) => p.at);
        if (touches.length) paintTrackpadTouches(lctx, rect, touches, pad.dragging ? "#ffc94a" : "#9fd0ff");
      } else if (node.type === "keyboard") {
        const { keys: list } = boardKeys(node, rect), held = [...pointers.values()].filter((p) => p.kind === "board" && p.node.path === node.path);
        for (const { key, rect: r } of list) {
          if (key.kind === "gap") continue;
          const look = boardLabel(key, node), now = { kind: "board", key, rect: r };
          paintKey(lctx, { ...look, disabled: suspended || !node.enabled }, r, theme, { shape: "square", pressed: held.some((p) => p.id === node.path + "/" + keyId(key) || sameLetterKey(p, now)) });
        }
      }
    }
    for (const {key,rect} of alternateKeys()) {
      // Crystal keys need an opaque base over other keys and printed LCD text.
      lctx.fillStyle=theme.top.slice(0,7);lctx.beginPath();lctx.roundRect(...rect,6);lctx.fill();
      paintKey(lctx,{label:key.text},rect,theme,{shape:"square",pressed:accent?.selected===key.text});
    }
    syncAccess(now); onDraw();
    if (animate || flash || pointers.size || pad.dragging) schedule();
  }
  const keyId = (k) => k.kind + ":" + (k.text || "");
  const sameLetterKey = (p, now) => p.kind === "board" && now?.kind === "board" && p.key.kind === "char" && now.key.kind === "char" &&
    p.board === local.layout + "/" + local.page && now.rect.every((v, i) => Math.abs(v - p.rect[i]) < 0.5);

  // ---------------------------------------------------------------------------------------
  // Touch.
  function toDesign(e) {
    const r = live.getBoundingClientRect();
    let x = e.clientX - r.left, y = e.clientY - r.top;
    if (turn === 90) [x, y] = [y, r.width - x];
    if (turn === -90) [x, y] = [r.height - y, x];
    return [(x - viewport.x) / viewport.scale, (y - viewport.y) / viewport.scale];
  }
  const inside = ([px, py], [x, y, w, h], slack = 0) => px >= x - slack && px <= x + w + slack && py >= y - slack && py <= y + h + slack;
  function keyHits(node,rect,board=false) {
    const grid=board?boardKeys(node,rect).keys:keyGrid(node,rect);
    const hits=touchRects(grid.map(k=>k.rect),44/(viewport.scale||1),rect,board?3.5:8);
    return grid.map((k,i)=>({...k,hit:hits[i]}));
  }
  // The round MENU and quick keys beside each LCD stay clear of the accent chooser.
  function roundKeys() {
    const out = [];
    for (const part of layout.parts) if (part.node.type === "lcd" && part.menu) {
      const g = lcdGeometry(part.rect, true, part.node.quick), s = g.quick ? g.targetSize : Math.max(g.menuRadius*2+20, 44/(viewport.scale||1));
      out.push([g.menu[0]-s/2, g.menu[1]-s/2, s, s]);
      if (g.quick) out.push([g.quick[0]-s/2, g.quick[1]-s/2, s, s]);
    }
    return out;
  }
  function alternateKeys() { return accent ? accentKeys(accent.source.key,accent.source.rect,[0,0,...fit.size],44/(viewport.scale||1),roundKeys()) : []; }
  function openAccent(source, pointerId = null) { accent = {source,pointerId,selected:null}; schedule(); }
  function target(point) {
    for (const {key,rect} of alternateKeys()) if(inside(point,rect))return {kind:"alternate",node:accent.source.node,key,rect,id:"alternate:"+key.text};
    for (const part of layout.parts) {
      const { node, rect } = part;
      if (node.type === "lcd") {
        const { menu, menuRadius, glass, quick, targetSize } = lcdGeometry(rect, !!part.menu, node.quick);
        if (part.menu && quick && Math.abs(point[0]-quick[0]) <= targetSize/2 && Math.abs(point[1]-quick[1]) <= targetSize/2) return { kind: "quick", node, id: node.quick.id };
        if (part.menu && quick && Math.abs(point[0]-menu[0]) <= targetSize/2 && Math.abs(point[1]-menu[1]) <= targetSize/2) return { kind: "menu", id: "menu" };
        if (part.menu && !quick && Math.hypot(point[0] - menu[0], point[1] - menu[1]) <= Math.max(menuRadius + 10,22/(viewport.scale||1))) return { kind: "menu" };
        if (node.secret && inside(point, glass, 4)) return { kind: "reveal", node };
      } else if (node.type === "keys") {
        if (!inside(point, rect, 6)) continue;
        let best = null, bestD = Infinity;
        for (const { key, rect: r, hit } of keyHits(node, rect)) {
          const d = Math.hypot(point[0] - (r[0] + r[2] / 2), point[1] - (r[1] + r[3] / 2));
          if (inside(point, hit) && d < bestD) { best = { key, rect: r }; bestD = d; }
        }
        if (best && !best.key.disabled && !(best.key.send && !local.toggles.get(best.key.send))) return { kind: "key", node, key: best.key, id: node.path + "/" + best.key.id, rect: best.rect };
      } else if (node.type === "canvas") {
        if (inside(point, rect, 4) && node.enabled && !(node.ink && node.ink.value <= 0)) return { kind: "draw", node, rect };
      } else if (node.type === "trackpad") {
        if (inside(point, rect, 4) && node.enabled) return { kind: "pad", node, rect };
      } else if (node.type === "keyboard") {
        if (!inside(point, rect, 4) || !node.enabled) continue;
        for (const { key, rect: r, hit } of keyHits(node,rect,true)) if (key.kind !== "gap" && inside(point, hit)) return { kind: "board", node, key, id: node.path + "/" + keyId(key), rect: r };
      }
    }
    return null;
  }
  // Paths identify parts across updates.
  function stampPaths() { layout?.parts.forEach((p) => (p.node.path = p.path)); }

  listen(live, "pointerdown", (e) => {
    if (!layout || paused || document.hidden) return;
    e.preventDefault();
    const point = toDesign(e), t = target(point);
    if (!t) return;
    if (blocked(t)) return;
    // One finger draws, as in the apps: a palm or a second finger on the paper is not in the line.
    if (t.kind === "draw" && local.drawing) return;
    live.setPointerCapture?.(e.pointerId);
    if (t.kind === "pad") {
      padDown(e.pointerId, t, point);
      return schedule();
    }
    if (t.kind === "draw") {
      const color = toolValue("color") ?? "#292d37", width = toolValue("width") ?? 4;
      local.drawing = { points: [norm(point, t.rect)], color, width, stroke: ++local.strokeId, sentUpTo: 0 };
      pointers.set(e.pointerId, { ...t });
    } else {
      const rec = { ...t, start: point, board: local.layout + "/" + local.page };
      pointers.set(e.pointerId, rec);
      if (t.kind !== "reveal") onPress(t.kind === "board" ? "small" : "button");
      if (t.kind === "key" && t.key.button != null) syncButton(t.key.button, e);
      if (t.kind === "board" && t.key.alt?.length) {
        rec.holdTimer=setTimeout(()=>{if(pointers.get(e.pointerId)===rec)openAccent(t,e.pointerId)},450);
      } else if (t.kind === "board" && t.node.input || t.kind === "key" && t.key.repeat) {
        activate(t); rec.held = true;
        if(t.key.kind === "delete" || t.key.repeat) {
          const repeat = () => { if(pointers.get(e.pointerId)!==rec || paused || suspended || document.hidden || element.hidden)return;activate(t);schedule();rec.holdTimer=setTimeout(repeat,60); };
          rec.holdTimer=setTimeout(repeat,400);
        }
      }
      // A key that also has a hold action sends it after 450 ms held; the release then sends nothing.
      if (t.kind === "key" && t.key.event && t.key.gestures?.includes("hold")) {
        rec.holdTimer = setTimeout(() => {
          if (pointers.get(e.pointerId) !== rec) return;
          rec.held = true;
          // A tap still waiting for its pair goes out first: tap, then hold, is both.
          const pending = local.pendingTap;
          if (pending) { clearTimeout(pending.timer); local.pendingTap = null; pending.fire(); }
          onPress("button");
          onEvent(t.key.event, { ...(t.key.payload || {}), gesture: "hold" });
          schedule();
        }, 450);
      }
    }
    schedule();
  });
  listen(live, "pointermove", (e) => {
    const p = pointers.get(e.pointerId);
    if(accent?.pointerId===e.pointerId) { const t=target(toDesign(e));accent.selected=t?.kind==="alternate"?t.key.text:null;schedule();return; }
    if(p?.held && target(toDesign(e))?.id !== p.id)clearTimeout(p.holdTimer);
    if (p?.kind === "pad") {
      const samples=e.getCoalescedEvents?.()||[];
      for(const sample of samples)padMove(e.pointerId,p,toDesign(sample));
      return padMove(e.pointerId,p,toDesign(e));
    }
    if (!p || p.kind !== "draw" || !local.drawing) return;
    const events = e.getCoalescedEvents?.() || [e];
    for (const ev of events) {
      const q = norm(toDesign(ev), p.rect), last = local.drawing.points.at(-1);
      if (Math.hypot(q[0] - last[0], q[1] - last[1]) >= 0.004) local.drawing.points.push(q);
    }
    if (local.drawing.points.length - local.drawing.sentUpTo >= 16) sendStroke(p.node, false);
    schedule();
  });
  const end = (e, cancelled) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    pointers.delete(e.pointerId);
    clearTimeout(p.holdTimer);
    if(accent?.pointerId===e.pointerId) {
      const chosen=accent.selected,source=accent.source;accent=null;
      if(!cancelled)activate({...source,kind:"board",...(chosen?{key:{kind:"char",text:chosen}}:{})});
      schedule();return;
    }
    if (p.kind === "pad") { if(!cancelled)padMove(e.pointerId,p,toDesign(e)); return padUp(p,cancelled); }
    if (p.kind === "key" && p.key.button != null) { syncButton(p.key.button, e); schedule(); return; }
    if (p.kind === "draw") {
      if (local.drawing) { sendStroke(p.node, true); local.strokes.push({ ...local.drawing, sent: true }); local.drawing = null; }
    } else if (!cancelled && !p.held) {
      const point = toDesign(e), again = target(point);
      // A key fires when the finger lifts on it. Shift turning itself off under a finger renames the key, not its place.
      if (again && again.id === p.id) activate(p);
      else if (sameLetterKey(p, again)) activate(again);
      else if (p.kind === "menu" && again?.kind === "menu") onMenu();
    }
    schedule();
  };
  listen(live, "pointerup", (e) => end(e, false));
  listen(live, "pointercancel", (e) => end(e, true));
  listen(live, "lostpointercapture", (e) => end(e, true));

  // ---------------------------------------------------------------------------------------
  // The gesture state machine uses CSS pixels, independent of the surface's design scale.
  const pad = new TrackpadGesture({ emit:onEvent, press:()=>onPress("button"), changed:schedule });
  const padPoint = point => point.map(v=>v*viewport.scale);
  function padDown(id,t,point) {
    pointers.set(id,{...t,id,at:point,last:point});
    pad.begin(id,t.node,padPoint(point));schedule();
  }
  function padMove(id,p,point) {
    p.at=point;p.last=point;pad.move(id,padPoint(point));schedule();
  }
  function padUp(p,cancelled) { pad.end(p.id,cancelled);schedule(); }

  const norm = ([px, py], [x, y, w, h]) => [round3(Math.max(0, Math.min(1, (px - x) / w))), round3(Math.max(0, Math.min(1, (py - y) / h)))];
  const round3 = (v) => Math.round(v * 1000) / 1000;
  function toolValue(tool) {
    for (const part of layout.parts) {
      if (part.node.type !== "keys") continue;
      for (const k of part.node.keys) if (k.tool === tool && k.toggle && local.toggles.get(k.toggle) === k.id) return k.value;
    }
    // Palette paging hides keys without unselecting their ink.
    return tool === "color" && cssInk && local.ink && local.ink.id === local.toggles.get("ink") ? local.ink.value : null;
  }
  function sendStroke(node, final) {
    const d = local.drawing, from = Math.max(0, d.sentUpTo - 1), points = d.points.slice(from);
    if (points.length && (points.length > 1 || final)) {
      // Long strokes go in chunks of up to 20 points; each chunk overlaps the last by one.
      for (let i = 0; i < points.length; i += 19) onEvent(node.event, { points: points.slice(i, i + 20), color: d.color, width: d.width, stroke: d.stroke });
      d.sentUpTo = d.points.length;
    }
  }
  function activate(p) {
    if (p.kind === "menu") return onMenu();
    if (p.kind === "quick") { suspendInputs(true); return onEvent(p.node.quick.event,p.node.quick.payload); }
    if (p.kind === "alternate") {
      const source=accent?.source, pointerId=accent?.pointerId;accent=null;
      if(pointerId!=null){const old=pointers.get(pointerId);clearTimeout(old?.holdTimer);pointers.delete(pointerId);}
      if(source)activate({...source,kind:"board",key:p.key});return;
    }
    if (p.kind === "alternates") return openAccent(p);
    if (p.kind === "key") {
      const k = p.key, canvasNode = layout.parts.find((x) => x.node.type === "canvas")?.node;
      if (Object.hasOwn(localActions,k.event)) return localActions[k.event]();
      const inputBoard = layout.parts.find(p=>p.node.type === "keyboard" && p.node.input?.event === k.event)?.node;
      if(inputBoard && k.payload?.key) {
        const result = liveKey(local.text,{kind:({Backspace:"delete",Enter:"enter"})[k.payload.key] || k.payload.key});local.text = result.state;
        if(result.payload)onEvent(inputBoard.input.event,result.payload);return;
      }
      if (k.toggle) {
        local.toggles.set(k.toggle, k.id);
        if (cssInk && k.tool === "color") local.ink = { id: k.id, value: k.value };
      }
      if (k.tool === "undo" && canvasNode) {
        const last = local.strokes.pop();
        // A restored stroke arrives in chunks: undo takes the whole stroke, as the apps do.
        if (last && last.stroke != null) local.strokes = local.strokes.filter((s) => s.stroke !== last.stroke);
        if (last) onEvent(canvasNode.undoEvent || "undo", { stroke: last.stroke ?? null });
      } else if (k.tool === "clear" && canvasNode) {
        local.strokes = [];
        onEvent(canvasNode.clearEvent || "clear", {});
      } else if (k.event && k.send) {
        const picked = layout.parts.flatMap((x) => x.node.keys || []).find((x) => x.toggle === k.send && x.id === local.toggles.get(k.send));
        if (picked) onEvent(k.event, { ...(k.payload || {}), target: picked.value ?? picked.id });
      } else if (k.event && k.gestures?.includes("double")) {
        // A tap waits briefly for a second tap on the same key: that pair is a double tap.
        const pending = local.pendingTap;
        if (pending?.id === k.id) {
          clearTimeout(pending.timer); local.pendingTap = null;
          onEvent(k.event, { ...(k.payload || {}), gesture: "double" });
        } else {
          if (pending) { clearTimeout(pending.timer); pending.fire(); }
          const fire = () => onEvent(k.event, k.payload || {});
          local.pendingTap = { id: k.id, fire, timer: setTimeout(() => { local.pendingTap = null; fire(); }, 280) };
        }
      } else if (k.event) onEvent(k.event, k.payload || {});
      return;
    }
    if (p.kind === "board") {
      const node = p.node, k = p.key;
      if (node.input && !["page","language"].includes(k.kind)) {
        const result = liveKey(local.text,k); local.text = result.state;
        if(result.payload)onEvent(node.input.event,result.payload);
        return;
      }
      if (k.kind === "enter") {
        const text = rawText ? textOf(local.text) : textOf(local.text).trim();
        if (text || rawText) { onEvent(node.submit.event, { text }); local.text = { text: "" }; }
        return;
      }
      if (k.kind === "page") { local.page = local.page === "letters" ? "symbols" : "letters"; return; }
      if (k.kind === "language") {
        const list = languagesFor(node), next = list[(list.indexOf(local.layout) + 1) % list.length];
        local.text = applyKey(local.text, k); // commits any composition first
        local.layout = next; local.page = "letters";
        return;
      }
      const limit = node.slots || localTextLimit || node.maxLength;
      const next = applyKey(local.text, k, { maxLength: limit });
      // A legacy HTML input's maxlength counts UTF-16 units, rather than graphemes.
      if (!rawText || textOf(next).length <= limit) local.text = next;
    }
  }

  // Semantic controls share the painted controls' actions and local state. Pointer touches still
  // go to the live canvas; this layer adds keyboard and assistive activation without artwork.
  function releaseAccessible(token, event) {
    clearTimeout(accessTimers.get(token));
    accessTimers.delete(token);
    const index = accessHeld.get(token);
    if (accessHeld.delete(token)) syncButton(index, event);
  }
  function suspendInputs(discardDrawing = false, preserveHeld = false) {
    accent=null; revealed.clear();
    clearTimeout(local.pendingTap?.timer); local.pendingTap = null;
    const old=[...pointers];
    for(const [id,p] of old) { clearTimeout(p.holdTimer);if(!(preserveHeld&&p.kind==="key"&&p.key.button!=null))pointers.delete(id); }
    if (discardDrawing) local.drawing=null;
    const released = old.filter(([,p]) => !(preserveHeld && p.kind === "key" && p.key.button != null));
    surfaceSteps([
      () => pad.cancel(),
      ...Array.from(accessHeld.keys(), token => () => releaseAccessible(token)),
      ...released.map(([,p]) => () => {
        if (p.kind === "key" && p.key.button != null) syncButton(p.key.button);
        else if (p.kind === "draw" && local.drawing) { sendStroke(p.node,true); local.drawing=null; }
      }),
    ]);
  }
  function syncAccess(now) {
    const seen = new Set();
    const add = (id,tag,rect,label,record=null,disabled=false,selected=null) => {
      seen.add(id); let el=accessNodes.get(id);
      if (!el) {
        el=document.createElement(tag); el.className=tag==="button"?"surface-control":"surface-readout";
        el.dataset.control=id;
        el.style.position="absolute"; el.style.pointerEvents="none";
        if(tag==="button"){
          Object.assign(el.style,{padding:"0",border:"0",borderRadius:"10px",background:"transparent",color:"transparent"});
          el.type="button";
          listen(el,"click",e=>{
            if(e.detail!==0||paused||el.disabled)return;
            const p=el.surfaceRecord; if(!p)return;
            if(p.kind==="reveal"){if(revealed.has(p.node.path))revealed.delete(p.node.path);else revealed.add(p.node.path);return schedule();}
            if(p.key?.button!=null){
              const index=p.key.button;
              clearTimeout(accessTimers.get(el));
              accessHeld.set(el,index);
              accessTimers.set(el,setTimeout(()=>{releaseAccessible(el);schedule();},120));
              syncButton(index,e);
            } else if(p.gesture)onEvent(p.key.event,{...(p.key.payload||{}),gesture:p.gesture});
            else if(p.kind==="trackpad"){onEvent(p.node.clickEvent,{button:0,down:true});onEvent(p.node.clickEvent,{button:0,down:false});}
            else activate(p);
            onPress("button");schedule();
          });
          listen(el,"keydown",e=>{
            if(!["Space","Enter"].includes(e.code)||el.surfaceRecord?.key?.button==null||paused||el.disabled)return;
            e.preventDefault();e.stopPropagation();if(e.repeat)return;
            const index=el.surfaceRecord.key.button;
            accessHeld.set(id+"/"+e.code,index);syncButton(index,e);schedule();
          });
          listen(el,"keyup",e=>{
            const token=id+"/"+e.code;
            if(!["Space","Enter"].includes(e.code)||!accessHeld.has(token))return;
            e.preventDefault();e.stopPropagation();releaseAccessible(token,e);schedule();
          });
          listen(el,"blur",()=>{
            releaseAccessible(el);
            releaseAccessible(id+"/Space");
            releaseAccessible(id+"/Enter");
            if(el.surfaceRecord?.kind==="reveal")revealed.delete(el.surfaceRecord.node.path);
            schedule();
          });
        } else Object.assign(el.style,{overflow:"hidden",clipPath:"inset(50%)",whiteSpace:"nowrap"});
        accessNodes.set(id,el);access.append(el);
      }
      el.surfaceRecord=record;
      if(tag==="button"){
        disabled = disabled || paused || blocked(record || {});
        el.setAttribute("aria-label",label);el.disabled=disabled;el.setAttribute("aria-disabled",String(disabled));
        if(selected!==null)el.setAttribute("aria-pressed",String(selected));else el.removeAttribute("aria-pressed");
        const description=record?.key?.badge?"Value: "+record.key.badge:"";
        el.setAttribute("aria-description",description);
      }else if(el.textContent!==label)el.textContent=label;
      const [x,y,w,h]=rect;
      Object.assign(el.style,{left:`${viewport.x+x*viewport.scale}px`,top:`${viewport.y+y*viewport.scale}px`,width:`${w*viewport.scale}px`,height:`${h*viewport.scale}px`});
      return el;
    };
    for(const {node,rect,menu,path} of layout.parts){
      if(node.type==="lcd"){
        if ((connection.text || suspended) && (menu || suspended)) {
          add(path+"/lcd","div",rect,menu?[connection.code,connection.text,connection.action].filter(Boolean).join(". "):"Screen paused");
          if (menu) {const g=lcdGeometry(rect,true,node.quick),s=g.quick?g.targetSize:g.menuRadius*2;add(path+"/menu","button",[g.menu[0]-s/2,g.menu[1]-s/2,s,s],"MENU · Controller options",{kind:"menu"});if(g.quick)add(path+"/quick","button",[g.quick[0]-s/2,g.quick[1]-s/2,s,s],node.quick.label,{kind:"quick",node,id:node.quick.id},true);}
          if (node.secret) add(path+"/reveal","button",lcdGeometry(rect,!!menu,node.quick).glass,"Reveal secret",{kind:"reveal",node},true,false);
          continue;
        }
        const covered=node.secret&&!revealed.has(path)&&![...pointers.values()].some(p=>p.kind==="reveal"&&p.node.path===path);
        const live=lcdLive(node,now),revealLabel="Reveal secret";
        const entry=node.entry?(live.entry?.graphemes || []).join(""):"";
        add(path+"/lcd","div",rect,covered?revealLabel:[node.title,node.text,node.sub||(live.tip?"Tip: "+live.tip:""),entry,desc.turn?.name,live.flash?.text,node.meter?`${node.meter.label || "Meter"}: ${node.meter.value} of ${node.meter.max}`:""].filter(Boolean).join(". "));
        if(!covered&&node.timer){
          const timer=add(path+"/timer","div",rect,`${Math.ceil(live.timerLeft)} seconds remaining`);
          timer.setAttribute("role","timer");timer.setAttribute("aria-live","off");
        }
        if(node.secret)add(path+"/reveal","button",lcdGeometry(rect,!!menu,node.quick).glass,covered?revealLabel:"Hide secret",{kind:"reveal",node},false,!covered);
        if(menu){const g=lcdGeometry(rect,true,node.quick),s=g.quick?g.targetSize:g.menuRadius*2;add(path+"/menu","button",[g.menu[0]-s/2,g.menu[1]-s/2,s,s],"MENU · Controller options",{kind:"menu"});if(g.quick)add(path+"/quick","button",[g.quick[0]-s/2,g.quick[1]-s/2,s,s],node.quick.label,{kind:"quick",node,id:node.quick.id});}
      }else if(node.type==="keys"){
        for(const {key,hit} of keyHits(node,rect)){
          const id=path+"/"+key.id,disabled=!!key.disabled||!!(key.send&&!local.toggles.get(key.send));
          const selected=key.toggle?local.toggles.get(key.toggle)===key.id:!!key.selected;
          const name=key.label||key.icon||key.tool||key.id;
          add(id,"button",hit,[name,key.badge].filter(Boolean).join(", "),{kind:"key",node,key,id},disabled,key.toggle||Object.hasOwn(key,"selected")?selected:key.button!=null?[...pointers.values()].some(p=>p.id===id)||[...accessHeld.values()].includes(key.button):null);
          for(const gesture of key.gestures||[])if(key.event)add(id+"/"+gesture,"button",hit,(gesture==="hold"?"Hold ":"Double tap ")+name,{kind:"key",node,key,id,gesture},disabled);
        }
      }else if(node.type==="keyboard"){
        for(const {key,hit}of keyHits(node,rect,true))if(key.kind!=="gap")add(path+"/"+keyId(key),"button",hit,key.kind==="enter"?(node.input?"Enter":node.submit.label):key.text||({page:local.page==="letters"?"Symbols":"Letters",language:"Change language",delete:"Delete",space:"Space",shift:"Shift"}[key.kind]||key.kind),{kind:"board",node,key},!node.enabled);
        for(const {key,rect:r,hit}of keyHits(node,rect,true))if(key.alt?.length)add(path+"/alternates/"+keyId(key),"button",hit,"Alternates for "+key.text,{kind:"alternates",node,key,rect:r});
      }else if(node.type==="canvas")add(path,"div",rect,node.enabled?"Drawing area":"Drawing area, disabled");
      else if(node.type==="trackpad")add(path,"button",rect,"Click trackpad",{kind:"trackpad",node},!node.enabled);
    }
    for(const {key,rect}of alternateKeys())add("alternate/"+key.text,"button",rect,key.text,{kind:"alternate",node:accent.source.node,key,rect});
    for(const [id,el]of accessNodes)if(!seen.has(id)){el.remove();accessNodes.delete(id);}
  }

  // ---------------------------------------------------------------------------------------
  const observer = new ResizeObserver(() => { sizeKey = ""; resize(); });
  observer.observe(element);
  listen(document, "visibilitychange", () => {if(document.hidden)suspendInputs();schedule();});
  listen(window,"blur",()=>{suspendInputs();schedule();});
  const fontsReady=watchPixelFonts(schedule,events.signal);
  /** Test targets use viewport CSS pixels, including portrait rotation. */
  function targets() {
    if (!layout || !viewport.scale || dead || element.hidden) return [];
    const bounds = live.getBoundingClientRect();
    const box = ([x, y, w, h]) => testViewportRect([viewport.x + x * viewport.scale, viewport.y + y * viewport.scale, w * viewport.scale, h * viewport.scale], bounds, turn);
    const out = [];
    const add = (value, r, local = false) => {
      const rect = box(r);
      out.push({ ...value, ...(!local && value.kind !== "menu" && suspended ? { disabled: true } : {}), rect, center: [rect[0] + rect[2] / 2, rect[1] + rect[3] / 2] });
    };
    for (const { node, rect, menu: hasMenu, path } of layout.parts) {
      if (node.type === "lcd") {
        const { menu, menuRadius, glass, quick, targetSize } = lcdGeometry(rect, !!hasMenu, node.quick);
        if (hasMenu && quick) {add({kind:"quick",id:node.quick.id,label:node.quick.label},[quick[0]-targetSize/2,quick[1]-targetSize/2,targetSize,targetSize]);add({kind:"menu",id:"options",label:"Menu"},[menu[0]-targetSize/2,menu[1]-targetSize/2,targetSize,targetSize]);}
        if (hasMenu && !quick) add({ kind: "menu", id: "options", label: "Menu" }, [menu[0] - Math.max(menuRadius+10,22/(viewport.scale||1)), menu[1] - Math.max(menuRadius+10,22/(viewport.scale||1)), Math.max(menuRadius+10,22/(viewport.scale||1))*2, Math.max(menuRadius+10,22/(viewport.scale||1))*2]);
        if (node.secret) add({ kind: "reveal", id: node.id || path, label: node.cover || "Hold to see" }, glass);
      }
      if (node.type === "keys") for (const { key, hit: r, rect: artwork } of keyHits(node, rect)) add({ kind: "key", id: key.id, path: path + "/" + key.id, label: key.label || key.icon || key.tool || key.id, artwork: box(artwork), disabled: !!key.disabled || !!(key.send && !local.toggles.get(key.send)) }, r, Object.hasOwn(localActions,key.event));
      if (node.type === "canvas" || node.type === "trackpad") add({ kind: node.type, id: node.id || path, label: node.type, disabled: !node.enabled || !!(node.ink && node.ink.value <= 0) }, rect);
      if (node.type === "keyboard") for (const { key, hit: r, rect: artwork } of keyHits(node, rect,true)) if (key.kind !== "gap") add({ kind: "board", id: keyId(key), path: path + "/" + keyId(key), label: key.kind === "enter" ? (node.input ? "Enter" : node.submit.label) : key.text || key.kind, artwork: box(artwork), disabled: !node.enabled }, r);
    }
    for(const {key,rect}of alternateKeys())add({kind:"alternate",id:"alternate:"+key.text,label:key.text,disabled:false},rect);
    return out;
  }
  return {
    setTheme(value,effects=animation) { theme=value;animation=effects;sizeKey="";resize();schedule(); },
    show, patch, state, targets, resize: () => { sizeKey = ""; resize(); },
    setConnection(value = {}, blocked = false, preserveHeld = false) {
      if (blocked && !suspended) suspendInputs(true, preserveHeld);
      if (value.text !== connection.text && (!value.code || value.code !== connection.code)) noticeSince = performance.now();
      connection = value; suspended = !!blocked;
      if(desc&&layout)syncAccess(performance.now());
      schedule();
    },
    setPaused(value) {
      paused=!!value;
      if(paused){
        suspendInputs();
        if(desc&&layout)syncAccess(performance.now());
      }
      schedule();
    },
    setTurn(next) { if (next !== turn) { turn = next; sizeKey = ""; resize(); } },
    get id() { return desc?.id || null; },
    destroy() { suspendInputs(true);dead = true; glowStops(); cancelAnimationFrame(frame); observer.disconnect(); events.abort(); backdrop.remove(); shell.remove(); live.remove(); access.remove(); },
  };
}
