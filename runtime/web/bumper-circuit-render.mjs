/*
 * Controller+ shared-screen renderer for the five example party games.
 *
 * renderGame(ctx, state, options) paints one complete TV frame from a game's public
 * state. It keeps no per-session state (only caches), so it runs the same in browsers
 * and in Node, where the videos and checks use @napi-rs/canvas. The stateful layer in
 * scene.mjs adds interpolation, particles, banners and sound through the optional
 * `fx` hooks (see renderGame).
 *
 * Every game is laid out on a 1280x720 logical screen that is scaled uniformly to the
 * canvas. Static scenery (track, room, desk, vault) is painted once per canvas size into
 * offscreen layers, so a frame is mostly a few image blits plus the moving parts.
 *
 * This file must stay self-contained: the desktop runtimes copy it on its own.
 */

export const SCREEN_W = 1280;
export const SCREEN_H = 720;
const TAU = Math.PI * 2;
function connectionBadge(p) {
  const c = p.connection;
  if (!c) return '';
  if (c.state === 'reconnecting') return 'Reconnecting…';
  return [c.pingMs == null ? '—' : `${c.pingMs} ms`, c.network === 'cellular' ? 'Mobile data' : ''].filter(Boolean).join(' · ');
}

/** Font stacks. "Display" is the site's Bricolage face (also registered by the video
 *  script); everything falls back to the platform UI font when it is missing. */
export const FONTS = {
  ui: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  display: 'Display, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  serif: 'Georgia, "Times New Roman", Times, serif',
  mono: '"SF Mono", Menlo, Consolas, "Liberation Mono", "Courier New", monospace',
};

// ---------------------------------------------------------------------------------------
/** Kept for compatibility with older callers. Game screens are drawn entirely in canvas
 *  shapes and no longer use cover images, so this does nothing. */
export function setGameArt() {}

// ---------------------------------------------------------------------------------------
// Small math, easing, color and random helpers.

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const ease = {
  out: (t) => 1 - (1 - t) ** 3,
  inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  back: (t) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2,
  in: (t) => t * t * t,
};

const colorCache = new Map();
/** Parses #rgb, #rrggbb(aa) or rgb()/rgba() into [r, g, b]. Unknown strings become grey. */
export function rgbOf(color) {
  let c = colorCache.get(color);
  if (c) return c;
  c = [160, 160, 160];
  if (typeof color === "string") {
    const h = color.trim();
    if (h[0] === "#") {
      let hex = h.slice(1);
      if (hex.length === 3 || hex.length === 4) hex = [...hex].map((x) => x + x).join("");
      const n = parseInt(hex.slice(0, 6), 16);
      if (!Number.isNaN(n)) c = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    } else {
      const m = h.match(/rgba?\(([^)]+)\)/);
      if (m) {
        const p = m[1].split(",").map((v) => parseFloat(v));
        if (p.length >= 3 && p.every((v) => Number.isFinite(v))) c = p.slice(0, 3);
      }
    }
  }
  if (colorCache.size > 4000) colorCache.clear();
  colorCache.set(color, c);
  return c;
}
const toHex = (rgb) => "#" + rgb.map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0")).join("");
export function rgba(color, a = 1) {
  const [r, g, b] = rgbOf(color);
  return `rgba(${r | 0},${g | 0},${b | 0},${a})`;
}
export function mix(a, b, t) {
  const A = rgbOf(a), B = rgbOf(b);
  return toHex([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t]);
}
/** Lightens toward white (t > 0) or darkens toward black (t < 0). */
export function shade(color, t) {
  return t >= 0 ? mix(color, "#ffffff", t) : mix(color, "#000000", -t);
}
/** Deterministic PRNG (mulberry32) for scenery that must look the same every frame. */
export function seeded(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Smooth 2D value noise, used for the wood grain. */
function valueNoise(seed) {
  const rand = seeded(seed);
  const values = new Float32Array(256).map(() => rand());
  const perm = new Uint8Array(512);
  const order = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  for (let i = 0; i < 512; i++) perm[i] = order[i & 255];
  const at = (i, j) => values[perm[(perm[i & 255] + (j & 255)) & 511]];
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}

// ---------------------------------------------------------------------------------------
// Canvas helpers.

/** Offscreen canvas that works in browsers (OffscreenCanvas or <canvas>) and in Node
 *  canvas libraries (constructed like the target canvas). Returns null when impossible. */
export function makeCanvas(w, h, like) {
  w = Math.max(1, Math.ceil(w));
  h = Math.max(1, Math.ceil(h));
  try {
    if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(w, h);
    if (typeof document !== "undefined" && document.createElement) {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      return c;
    }
    const Ctor = like?.canvas?.constructor;
    if (typeof Ctor === "function") return new Ctor(w, h);
  } catch {
    /* fall through */
  }
  return null;
}

export function roundRect(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitText(ctx, str, maxWidth) {
  if (!maxWidth || ctx.measureText(str).width <= maxWidth) return str;
  let lo = 0, hi = str.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(str.slice(0, mid) + "…").width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return str.slice(0, lo).trimEnd() + "…";
}

/** One call for styled text. Options: size, weight, family, color, align, baseline,
 *  alpha, spacing (letter spacing px), maxWidth (ellipsis), stroke + strokeWidth,
 *  shadow {color, blur, x, y}, italic. Returns the drawn string. */
export function drawText(ctx, value, x, y, o = {}) {
  const size = o.size ?? 18;
  ctx.save();
  ctx.font = `${o.italic ? "italic " : ""}${o.weight ?? 700} ${size}px ${o.family ?? FONTS.ui}`;
  ctx.textAlign = o.align ?? "left";
  ctx.textBaseline = o.baseline ?? "middle";
  if (o.spacing && "letterSpacing" in ctx) ctx.letterSpacing = `${o.spacing}px`;
  if (o.alpha !== undefined) ctx.globalAlpha *= o.alpha;
  const str = fitText(ctx, String(value ?? ""), o.maxWidth);
  if (o.shadow) {
    ctx.shadowColor = o.shadow.color ?? "rgba(0,0,0,0.55)";
    ctx.shadowBlur = o.shadow.blur ?? 6;
    ctx.shadowOffsetX = o.shadow.x ?? 0;
    ctx.shadowOffsetY = o.shadow.y ?? 2;
  }
  if (o.stroke) {
    ctx.lineJoin = "round";
    ctx.strokeStyle = o.stroke;
    ctx.lineWidth = o.strokeWidth ?? size * 0.14;
    ctx.strokeText(str, x, y);
    ctx.shadowColor = "transparent";
  }
  ctx.fillStyle = o.color ?? "#ffffff";
  ctx.fillText(str, x, y);
  ctx.restore();
  return str;
}

function textWidth(ctx, str, size, weight = 700, family = FONTS.ui) {
  ctx.save();
  ctx.font = `${weight} ${size}px ${family}`;
  const w = ctx.measureText(String(str)).width;
  ctx.restore();
  return w;
}

/** Chunky game-title text: dark extrusion, outline and a vertical face gradient. */
export function bigText(ctx, str, x, y, size, color, o = {}) {
  ctx.save();
  ctx.font = `${o.weight ?? 900} ${size}px ${o.family ?? FONTS.display}`;
  ctx.textAlign = o.align ?? "center";
  ctx.textBaseline = "middle";
  if (o.spacing && "letterSpacing" in ctx) ctx.letterSpacing = `${o.spacing}px`;
  const depth = o.depth ?? Math.max(2, Math.round(size * 0.055));
  const outline = o.outline ?? "rgba(8,10,18,0.9)";
  ctx.lineJoin = "round";
  ctx.lineWidth = o.outlineWidth ?? Math.max(3, size * 0.09);
  ctx.strokeStyle = outline;
  ctx.strokeText(str, x, y + depth);
  ctx.fillStyle = o.edge ?? shade(color, -0.55);
  for (let i = depth; i > 0; i--) ctx.fillText(str, x, y + i);
  ctx.strokeText(str, x, y);
  const g = ctx.createLinearGradient(0, y - size * 0.5, 0, y + size * 0.45);
  g.addColorStop(0, shade(color, 0.5));
  g.addColorStop(0.5, color);
  g.addColorStop(1, shade(color, -0.12));
  ctx.fillStyle = g;
  ctx.fillText(str, x, y);
  ctx.restore();
}

const glowCache = new Map();
/** Soft radial glow sprite for a color, drawn additively by drawGlow and the scene. */
export function glowSprite(color, like) {
  let sprite = glowCache.get(color);
  if (sprite !== undefined) return sprite;
  sprite = makeCanvas(128, 128, like);
  if (sprite) {
    const c = sprite.getContext("2d");
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, rgba(color, 1));
    g.addColorStop(0.18, rgba(color, 0.6));
    g.addColorStop(0.5, rgba(color, 0.16));
    g.addColorStop(1, rgba(color, 0));
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  }
  if (glowCache.size > 64) glowCache.clear();
  glowCache.set(color, sprite);
  return sprite;
}
export function drawGlow(ctx, x, y, r, color, alpha = 1) {
  if (alpha <= 0.002 || r <= 0) return;
  const sprite = glowSprite(color, ctx);
  const prevOp = ctx.globalCompositeOperation, prevAlpha = ctx.globalAlpha;
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = prevAlpha * alpha;
  if (sprite) ctx.drawImage(sprite, x - r, y - r, r * 2, r * 2);
  else {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rgba(color, 0.8));
    g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.globalCompositeOperation = prevOp;
  ctx.globalAlpha = prevAlpha;
}

/** Random dots for grain, grass, gravel and asphalt texture. */
function speckle(c, rand, count, x, y, w, h, colors, min = 0.6, max = 1.8) {
  for (let i = 0; i < count; i++) {
    c.fillStyle = colors[(rand() * colors.length) | 0];
    const s = min + rand() * (max - min);
    c.fillRect(x + rand() * w, y + rand() * h, s, s);
  }
}

// Static layers: painted once per (key, pixel size) into offscreen canvases.
const layerCache = new Map();
const LAYER_MARGIN = 24; // logical px of overscan so screen shake never shows an edge
function rememberLayer(key, layer) {
  layerCache.delete(key);
  layerCache.set(key, layer);
  while (layerCache.size > 10) layerCache.delete(layerCache.keys().next().value);
}
/** Draws a cached full-screen layer (with overscan) painted by paint(ctx) in logical units. */
function staticLayer(f, key, paint) {
  const { ctx, px } = f;
  const m = LAYER_MARGIN, W = SCREEN_W + m * 2, H = SCREEN_H + m * 2;
  const pw = Math.max(1, Math.round(W * px)), ph = Math.max(1, Math.round(H * px));
  const id = `${key}@${pw}x${ph}`;
  let layer = layerCache.get(id);
  if (layer === undefined) {
    layer = makeCanvas(pw, ph, ctx);
    if (layer) {
      const lc = layer.getContext("2d");
      lc.scale(pw / W, ph / H);
      lc.translate(m, m);
      paint(lc);
    }
    rememberLayer(id, layer);
  }
  if (layer) ctx.drawImage(layer, -m, -m, W, H);
  else paint(ctx);
}
/** Cached sprite of arbitrary logical size; paint(ctx) draws in logical units. */
function spriteLayer(f, key, w, h, paint) {
  const { ctx, px } = f;
  const pw = Math.max(1, Math.round(w * px)), ph = Math.max(1, Math.round(h * px));
  const id = `${key}@${pw}x${ph}`;
  let layer = layerCache.get(id);
  if (layer === undefined) {
    layer = makeCanvas(pw, ph, ctx);
    if (layer) {
      const lc = layer.getContext("2d");
      lc.scale(pw / w, ph / h);
      paint(lc);
    }
    rememberLayer(id, layer);
  }
  return layer;
}

function formatClock(seconds, tenths = false) {
  const s = Math.max(0, seconds || 0);
  const m = Math.floor(s / 60), r = s - m * 60;
  if (tenths) return `${m}:${Math.floor(r).toString().padStart(2, "0")}.${Math.floor((r % 1) * 10)}`;
  return `${m}:${Math.floor(r).toString().padStart(2, "0")}`;
}
function playerColor(s, id, fallback = "#cfd6e4") {
  return s.players?.find((p) => p.id === id)?.color || fallback;
}

// ---------------------------------------------------------------------------------------
// renderGame: entry point.

/**
 * Paints one frame.
 * @param ctx      CanvasRenderingContext2D (browser) or a compatible Node canvas context.
 * @param state    A game's public state, or null for the lobby/attract screen.
 * @param options  width/height (canvas px, default the canvas size), time (seconds, for
 *                 idle animation), lobby ({gameId, title, genre, description, players,
 *                 room, minPlayers} for the null-state screen) and fx, the optional scene
 *                 hooks: {phaseAge, prevPhase, shakeX, shakeY, since(key), flash(key),
 *                 draw(layer, ctx, state, frame)}. Without fx every animated element is
 *                 drawn in its settled state, which is what videos and checks want.
 */
export function renderGame(ctx, state, options = {}) {
  const width = options.width ?? ctx.canvas.width;
  const height = options.height ?? ctx.canvas.height;
  const px = Math.min(width / SCREEN_W, height / SCREEN_H);
  const ox = (width - SCREEN_W * px) / 2, oy = (height - SCREEN_H * px) / 2;
  ctx.save();
  ctx.fillStyle = "#05070c";
  ctx.fillRect(0, 0, width, height);
  ctx.translate(ox, oy);
  ctx.scale(px, px);
  ctx.beginPath();
  ctx.rect(0, 0, SCREEN_W, SCREEN_H);
  ctx.clip();
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  const fx = options.fx || null;
  const f = {
    ctx,
    s: state,
    px,
    fx,
    time: options.time ?? 0,
    phaseAge: fx?.phaseAge ?? Infinity,
    prevPhase: fx?.prevPhase ?? null,
    shakeX: fx?.shakeX || 0,
    shakeY: fx?.shakeY || 0,
    since: (key) => fx?.since?.(key) ?? Infinity,
    flash: (key) => fx?.flash?.(key) ?? 0,
    layer(name) {
      if (!fx?.draw) return;
      ctx.save();
      fx.draw(name, ctx, state, f);
      ctx.restore();
    },
  };
  if (!state) drawLobby(f, options.lobby || null);
  else (RENDERERS[state.id] || drawUnknown)(f, state);
  ctx.restore();
}

function drawUnknown(f, s) {
  const { ctx } = f;
  const g = ctx.createLinearGradient(0, 0, 0, SCREEN_H);
  g.addColorStop(0, "#17243b");
  g.addColorStop(1, "#0b0f1a");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
  bigText(ctx, String(s.id || "Game").toUpperCase(), 640, 340, 64, "#f0c27a");
  drawText(ctx, String(s.phase || ""), 640, 410, { size: 20, color: "#a9b9d6", align: "center" });
}

// ---------------------------------------------------------------------------------------
// Shared overlays: countdown, GO, panels, results, lobby.

/** 3-2-1 with a draining ring (driven by state.countdown) and a "GO!" burst for the
 *  first second of play. Both are pure functions of the state. */
function drawCountdown(f, s, accent = "#ffd166") {
  const { ctx } = f;
  if (s.phase === "countdown") {
    const n = Math.max(1, Math.ceil(s.countdown - 1e-6));
    const t = clamp(n - s.countdown, 0, 1);
    const g = ctx.createRadialGradient(640, 360, 80, 640, 360, 760);
    g.addColorStop(0, "rgba(6,8,16,0.28)");
    g.addColorStop(1, "rgba(6,8,16,0.62)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
    const pop = t < 0.2 ? ease.back(t / 0.2) : 1;
    const scale = lerp(1.9, 1, pop) * (1 - 0.05 * t);
    const alpha = t < 0.06 ? 0.4 + (0.6 * t) / 0.06 : t > 0.9 ? 1 - (t - 0.9) / 0.1 : 1;
    ctx.save();
    ctx.translate(640, 350);
    ctx.lineCap = "round";
    ctx.lineWidth = 12;
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.beginPath();
    ctx.arc(0, 0, 122, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = accent;
    ctx.beginPath();
    ctx.arc(0, 0, 122, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - t));
    ctx.stroke();
    drawGlow(ctx, 0, 0, 220, accent, 0.18);
    ctx.globalAlpha = alpha;
    ctx.scale(scale, scale);
    bigText(ctx, String(n), 0, 8, 180, accent);
    ctx.restore();
    drawText(ctx, "GET READY", 640, 520, { size: 22, weight: 800, color: "#ffffff", spacing: 8, align: "center", alpha: 0.92, shadow: {} });
  } else if (s.phase === "play" && s.countdown === 0 && (s.time ?? 9) < 1) {
    const t = clamp((s.time ?? 0) / 1, 0, 1);
    ctx.save();
    ctx.translate(640, 350);
    ctx.globalAlpha = 1 - t * t;
    drawGlow(ctx, 0, 0, 320 * (0.6 + t), "#7dffb0", 0.35);
    const sc = lerp(0.55, 1.25, ease.out(Math.min(1, t * 2.2)));
    ctx.scale(sc, sc);
    bigText(ctx, "GO!", 0, 6, 190, "#7dffa6", { edge: "#0f5a33" });
    ctx.restore();
  }
}

/** Translucent rounded panel used by HUDs. */
function glassPanel(ctx, x, y, w, h, o = {}) {
  ctx.save();
  if (o.shadow !== false) {
    ctx.shadowColor = "rgba(0,0,0,0.35)";
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
  }
  ctx.fillStyle = o.fill ?? "rgba(9,14,26,0.78)";
  roundRect(ctx, x, y, w, h, o.r ?? 12);
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.lineWidth = 1;
  ctx.strokeStyle = o.stroke ?? "rgba(255,255,255,0.14)";
  roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, o.r ?? 12);
  ctx.stroke();
  if (o.accent) {
    ctx.fillStyle = o.accent;
    roundRect(ctx, x + 10, y, w - 20, 2.5, 1.2);
    ctx.fill();
  }
  ctx.restore();
}

/** Pill showing controls: items are [label, key] with key "arrows" or a button letter. */
function controlHint(ctx, cx, cy, items, alpha = 1) {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.font = `800 16px ${FONTS.ui}`;
  if ("letterSpacing" in ctx) ctx.letterSpacing = "1.2px";
  const keyWidths = items.map(([, key]) => key === "arrows" ? 34 : Math.max(26, ctx.measureText(key).width + 14));
  const widths = items.map(([label], i) => keyWidths[i] + 8 + ctx.measureText(label).width);
  if ("letterSpacing" in ctx) ctx.letterSpacing = "0px";
  const gap = 28, total = widths.reduce((a, b) => a + b, 0) + gap * (items.length - 1) + 40;
  glassPanel(ctx, cx - total / 2, cy - 20, total, 40, { r: 20, fill: "rgba(10,14,24,0.84)" });
  let x = cx - total / 2 + 18;
  items.forEach(([label, key], i) => {
    if (key === "arrows") {
      ctx.fillStyle = "#ffffff";
      for (const dir of [-1, 1]) {
        const ax = x + (dir < 0 ? 6 : 26);
        ctx.beginPath();
        ctx.moveTo(ax + dir * 6, cy);
        ctx.lineTo(ax - dir * 4, cy - 6);
        ctx.lineTo(ax - dir * 4, cy + 6);
        ctx.closePath();
        ctx.fill();
      }
      x += 34;
    } else {
      ctx.fillStyle = key === "B" ? "#e8c547" : key === "A" ? "#e5534b" : "#7fb2ff";
      ctx.beginPath();
      if (keyWidths[i] > 30) roundRect(ctx, x, cy - 13, keyWidths[i], 26, 8);
      else ctx.arc(x + 13, cy, 13, 0, TAU);
      ctx.fill();
      drawText(ctx, key, x + keyWidths[i] / 2, cy + 0.5, { size: 15, weight: 900, color: "#141821", align: "center" });
      x += keyWidths[i];
    }
    drawText(ctx, label, x + 8, cy + 0.5, { size: 16, weight: 800, color: "#ffffff", spacing: 1.2 });
    x += widths[i] - keyWidths[i] + gap;
  });
  ctx.restore();
}

/** Small-caps style label. Labels never go below 14 px on the 1280x720 screen. */
function caps(ctx, str, x, y, color, size = 15, align = "left", alpha = 1) {
  size = Math.max(14, size);
  drawText(ctx, str, x, y, { size, weight: 800, color, spacing: size * 0.12, align, alpha });
}

/**
 * Results screen. o = {title, subtitle, accent, rows: [{name, color, value}], podium,
 * note, dim}. Animates in with phaseAge (instantly settled without the scene).
 */
function drawResults(f, o) {
  const { ctx } = f;
  const age = f.phaseAge;
  const p = ease.out(clamp(age / 0.55, 0, 1));
  ctx.fillStyle = `rgba(4,6,12,${(o.dim ?? 0.66) * p})`;
  ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
  const accent = o.accent ?? "#ffd166";
  ctx.save();
  ctx.globalAlpha = p;
  // Title with a light burst behind it.
  const titleY = o.titleY ?? 150;
  drawGlow(ctx, 640, titleY, 420, accent, 0.22);
  const ts = lerp(1.25, 1, ease.back(clamp(age / 0.5, 0, 1)));
  ctx.save();
  ctx.translate(640, titleY);
  ctx.scale(ts, ts);
  const titleSize = o.title.length > 16 ? 64 : 78;
  bigText(ctx, o.title, 0, 0, titleSize, accent);
  ctx.restore();
  if (o.subtitle) drawText(ctx, o.subtitle, 640, titleY + 66, { size: 22, weight: 700, color: "#e8e2d4", align: "center", shadow: {} });
  const rows = o.rows || [];
  if (o.podium && rows.length) {
    const slots = [
      { i: 1, x: 640 - 210, h: 128 },
      { i: 0, x: 640, h: 172 },
      { i: 2, x: 640 + 210, h: 96 },
    ];
    const base = 545;
    for (const slot of slots) {
      const r = rows[slot.i];
      if (!r) continue;
      const rise = ease.back(clamp((age - 0.35 - (2 - slot.i) * 0.18) / 0.45, 0, 1));
      const h = slot.h * rise;
      const x = slot.x - 85;
      const col = r.color || "#cfd6e4";
      // Block.
      const g = ctx.createLinearGradient(0, base - h, 0, base);
      g.addColorStop(0, shade(col, 0.15));
      g.addColorStop(1, shade(col, -0.45));
      ctx.fillStyle = g;
      roundRect(ctx, x, base - h, 170, h, 10);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.28)";
      ctx.fillRect(x + 8, base - h + 6, 154, 3);
      if (h > 40) bigText(ctx, String(slot.i + 1), slot.x, base - h + Math.min(48, h / 2), 52, "#ffffff", { edge: shade(col, -0.6), depth: 3 });
      // Name and value above the block.
      if (rise > 0.6) {
        if (slot.i === 0) drawCrown(ctx, slot.x, base - h - 92, 26, accent);
        drawText(ctx, r.name, slot.x, base - h - 52, { size: 26, weight: 800, color: "#ffffff", align: "center", maxWidth: 200, shadow: {} });
        if (r.value !== undefined && r.value !== "") drawText(ctx, r.value, slot.x, base - h - 22, { size: 18, weight: 700, color: accent, align: "center", maxWidth: 200 });
      }
    }
    // Remaining players.
    const rest = rows.slice(3);
    if (rest.length) {
      const cw = Math.min(220, 1100 / rest.length), total = cw * rest.length;
      rest.forEach((r, k) => {
        const x = 640 - total / 2 + k * cw;
        ctx.fillStyle = "rgba(255,255,255,0.07)";
        roundRect(ctx, x + 4, 566, cw - 8, 40, 8);
        ctx.fill();
        ctx.fillStyle = r.color || "#cfd6e4";
        ctx.beginPath();
        ctx.arc(x + 22, 586, 7, 0, TAU);
        ctx.fill();
        drawText(ctx, `${k + 4}. ${r.name}`, x + 36, 586, { size: 15, weight: 700, color: "#e9e4d8", maxWidth: cw - 100 });
        drawText(ctx, r.value ?? "", x + cw - 14, 586, { size: 15, weight: 700, color: accent, align: "right" });
      });
    }
  } else if (rows.length) {
    const top = o.listY ?? 300;
    rows.slice(0, 8).forEach((r, k) => {
      const y = top + k * 40;
      ctx.fillStyle = "rgba(255,255,255,0.07)";
      roundRect(ctx, 420, y - 17, 440, 34, 8);
      ctx.fill();
      ctx.fillStyle = r.color || "#cfd6e4";
      ctx.beginPath();
      ctx.arc(442, y, 7, 0, TAU);
      ctx.fill();
      drawText(ctx, r.name, 460, y, { size: 18, weight: 700, color: "#eee8da", maxWidth: 270 });
      drawText(ctx, r.value ?? "", 846, y, { size: 18, weight: 800, color: accent, align: "right" });
    });
  }
  if (o.stats) {
    const n = o.stats.length, w = 210, total = n * w + (n - 1) * 16;
    o.stats.forEach((st, k) => {
      const x = 640 - total / 2 + k * (w + 16);
      const y = o.statsY ?? 300;
      glassPanel(ctx, x, y, w, 96, { fill: "rgba(12,16,26,0.82)", accent: st.color ?? accent });
      caps(ctx, st.label, x + w / 2, y + 26, "#aab4c8", 15, "center");
      drawText(ctx, st.value, x + w / 2, y + 62, { size: 34, weight: 900, color: st.color ?? "#ffffff", align: "center", family: FONTS.display });
    });
  }
  drawText(ctx, o.note ?? "Press START on your phone to play again.", 640, 672, {
    size: 15,
    weight: 600,
    color: "#b9b3c4",
    align: "center",
    alpha: clamp((age - 1) / 0.6, 0, 1) || (age === Infinity ? 1 : 0),
  });
  ctx.restore();
}

function drawCrown(ctx, x, y, size, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.moveTo(-size, size * 0.55);
  ctx.lineTo(-size, -size * 0.2);
  ctx.lineTo(-size * 0.5, size * 0.15);
  ctx.lineTo(0, -size * 0.55);
  ctx.lineTo(size * 0.5, size * 0.15);
  ctx.lineTo(size, -size * 0.2);
  ctx.lineTo(size, size * 0.55);
  ctx.closePath();
  const g = ctx.createLinearGradient(0, -size * 0.6, 0, size * 0.6);
  g.addColorStop(0, shade(color, 0.5));
  g.addColorStop(1, shade(color, -0.25));
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = shade(color, -0.6);
  ctx.stroke();
  ctx.restore();
}

/** Ranked rows for drawResults from result.scores (adds player colors). */
function scoreRows(s, scores, format = (r) => String(r.score ?? 0)) {
  return (scores || []).map((r) => ({ name: r.name, color: playerColor(s, r.id), value: format(r), id: r.id }));
}

// Lobby / attract screen while a room waits for its first round: the game's own scenery
// behind a title card, the join call to action and the players who are already in.
const LOBBY = {
  "bumper-circuit": {
    accent: "#ffcf4a",
    backdrop: (f) => staticLayer(f, "racer:640,360,445,240", (c) => paintRacerStatic(c, { cx: 640, cy: 360, rx: 445, ry: 240 })),
  },
  "orbit-crew": {
    accent: "#6fe3ff",
    backdrop: (f) => {
      staticLayer(f, "arena", (c) => paintSpace(c, f.ctx));
      drawStarLayers(f);
    },
  },
  "midnight-table": { accent: "#f0b45e", backdrop: (f) => staticLayer(f, "vampire", (c) => paintVampireRoom(c)) },
  "ink-heist": { accent: "#f2c14e", backdrop: (f) => staticLayer(f, "ink", (c) => paintInkDesk(c, f.ctx)) },
  "sky-slalom": { accent: "#ffd166", backdrop: (f) => slalomBackdrop(f) },
  "signal-vault": {
    accent: "#7dffb2",
    backdrop: (f) => {
      staticLayer(f, "vault", (c) => paintVaultWall(c));
      const door = spriteLayer(f, "vault-door:3", VAULT.r * 2 + 8, VAULT.r * 2 + 8, (c) => paintVaultDoor(c, 3));
      if (door) f.ctx.drawImage(door, VAULT.x - VAULT.r - 4, VAULT.y - VAULT.r - 4, VAULT.r * 2 + 8, VAULT.r * 2 + 8);
    },
  },
};

function drawLobby(f, info) {
  const { ctx, time } = f;
  const theme = LOBBY[info?.gameId] || { accent: "#efb867", backdrop: null };
  ctx.fillStyle = "#0b0e16";
  ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
  if (theme.backdrop) theme.backdrop(f);
  // Darken the left two thirds for the title card.
  const g = ctx.createLinearGradient(0, 0, SCREEN_W, 0);
  g.addColorStop(0, "rgba(8,10,16,0.94)");
  g.addColorStop(0.5, "rgba(8,10,16,0.84)");
  g.addColorStop(0.75, "rgba(8,10,16,0.35)");
  g.addColorStop(1, "rgba(8,10,16,0.15)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
  if (!info) {
    bigText(ctx, "Controller+", 640, 320, 76, "#f0c27a");
    drawText(ctx, "Choose a game to play.", 640, 404, { size: 28, weight: 700, color: "#e9e1cf", align: "center" });
    return;
  }
  const x = 84;
  caps(ctx, "TRY YOUR CONTROLLER", x, 112, theme.accent, 16);
  bigText(ctx, info.title || "Game room", x, 182, 80, "#fff3dc", { align: "left" });
  if (info.genre) drawText(ctx, info.genre, x, 246, { size: 24, weight: 800, color: theme.accent });
  if (info.description) {
    ctx.save();
    ctx.font = `500 20px ${FONTS.ui}`;
    const words = String(info.description).split(/\s+/);
    let line = "", y = 290;
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width > 600 && line) {
        drawText(ctx, line, x, y, { size: 20, weight: 500, color: "#ddd6c8" });
        line = word;
        y += 30;
      } else line = next;
    }
    if (line) drawText(ctx, line, x, y, { size: 20, weight: 500, color: "#ddd6c8" });
    ctx.restore();
  }
  // Join call to action with a pulsing phone.
  const pulse = 0.5 + 0.5 * Math.sin(time * 3);
  glassPanel(ctx, x, 384, 520, 96, { fill: "rgba(14,17,26,0.92)", accent: theme.accent });
  ctx.save();
  ctx.translate(x + 48, 432);
  ctx.strokeStyle = theme.accent;
  ctx.lineWidth = 3.5;
  roundRect(ctx, -16, -27, 32, 54, 7);
  ctx.stroke();
  ctx.fillStyle = rgba(theme.accent, 0.25 + 0.4 * pulse);
  roundRect(ctx, -10, -19, 20, 34, 3);
  ctx.fill();
  ctx.restore();
  drawText(ctx, "SCAN THE QR TO JOIN", x + 92, 418, { size: 26, weight: 900, color: "#ffffff", spacing: 1.2 });
  drawText(ctx, info.room ? `Room ${info.room} · phone camera or the app` : "Phone camera or the Controller+ app", x + 92, 452, { size: 18, weight: 600, color: "#c3bdcc" });
  // Seats.
  const players = (info.players || []).slice(0, 8);
  const min = info.minPlayers || 1;
  const seats = Math.max(players.length, Math.min(8, min), players.length ? 0 : 1);
  const ready = players.length >= min;
  const status = ready ? (info.startHint ? "READY · PRESS START" : "WAITING FOR THE GAME TO START") : `NEEDS ${min}+ PLAYERS`;
  caps(ctx, players.length ? `${players.length} IN THE ROOM · ${status}` : status, x, 518, "#d8d0de", 16);
  if (ready && info.startHint) drawStartBadge(f, theme.accent, info.startHint);
  for (let i = 0; i < seats; i++) {
    const p = players[i];
    const cx = x + (i % 4) * 158, cy = 546 + Math.floor(i / 4) * 58;
    if (p) {
      ctx.fillStyle = "rgba(14,17,26,0.9)";
      roundRect(ctx, cx, cy, 148, 46, 23);
      ctx.fill();
      ctx.strokeStyle = p.color || "#ccc";
      ctx.lineWidth = 2.5;
      roundRect(ctx, cx + 1.25, cy + 1.25, 145.5, 43.5, 22);
      ctx.stroke();
      ctx.fillStyle = p.color || "#ccc";
      ctx.beginPath();
      ctx.arc(cx + 23, cy + 23, 13, 0, TAU);
      ctx.fill();
      drawText(ctx, (p.name || "?").slice(0, 1).toUpperCase(), cx + 23, cy + 24, { size: 15, weight: 900, color: "#10131c", align: "center" });
      drawText(ctx, p.name, cx + 44, cy + 23, { size: 17, weight: 700, color: p.connected === false ? "#8e8798" : "#f2ecdf", maxWidth: 94 });
    } else {
      ctx.setLineDash([7, 6]);
      ctx.strokeStyle = "rgba(255,255,255,0.3)";
      ctx.lineWidth = 2;
      roundRect(ctx, cx + 1, cy + 1, 146, 44, 22);
      ctx.stroke();
      ctx.setLineDash([]);
      drawText(ctx, "open seat", cx + 74, cy + 23, { size: 16, weight: 600, color: "rgba(255,255,255,0.45)", align: "center" });
    }
  }
}

/** "Press START" call to action for the lobby's right half: a drawn START key, pulsing. */
function drawStartBadge(f, accent, hint) {
  const { ctx, time } = f;
  const cx = 1006, cy = 560, k = 0.5 + 0.5 * Math.sin(time * 4);
  drawGlow(ctx, cx, cy, 230, accent, 0.18 + 0.12 * k);
  glassPanel(ctx, cx - 190, cy - 64, 380, 128, { fill: "rgba(10,12,20,0.9)", accent, r: 22 });
  // The START key itself, as on the controller: a slanted pill.
  ctx.save();
  ctx.translate(cx - 112, cy);
  ctx.rotate(-0.42);
  const press = k > 0.55 ? 2 : 0;
  ctx.fillStyle = "rgba(0,0,0,0.5)";
  roundRect(ctx, -46, -14 + 5, 92, 28, 14);
  ctx.fill();
  const g = ctx.createLinearGradient(0, -14, 0, 14);
  g.addColorStop(0, "#5a5966");
  g.addColorStop(1, "#2d2c35");
  ctx.fillStyle = g;
  roundRect(ctx, -46, -14 + press, 92, 28, 14);
  ctx.fill();
  ctx.restore();
  drawText(ctx, "START", cx - 112, cy + 38, { size: 13, weight: 900, color: "#b9b4c6", align: "center", spacing: 2 });
  drawText(ctx, "PRESS START", cx + 54, cy - 14, { size: 32, weight: 900, color: "#ffffff", align: "center", family: FONTS.display, spacing: 1 });
  drawText(ctx, hint, cx + 54, cy + 24, { size: 17, weight: 700, color: accent, align: "center", maxWidth: 236 });
}

// A still of the flight world for Sky Slalom's lobby.
let slalomStill = null;
function slalomBackdrop(f) {
  if (!slalomStill) {
    const gates = Array.from({ length: 12 }, (_, i) => ({ i, x: Math.round(Math.sin(i * 0.7) * 70), y: Math.round(62 + Math.sin(i * 0.9) * 24), z: 230 + i * 170, h: Math.round(Math.cos(i * 0.7) * 0.35 * 1000) / 1000, r: 27 }));
    const drones = gates.slice(1, 9).map((g, k) => ({ id: "s" + k, x: g.x + (k % 2 ? 30 : -30), y: g.y + 10, z: g.z + 80, alive: true, phase: k }));
    slalomStill = { id: "sky-slalom", gates, drones, length: 2300, medals: { gold: 30, silver: 36, bronze: 44 } };
  }
  const { ctx, time } = f;
  const vp = { x: 0, y: 0, w: SCREEN_W, h: SCREEN_H };
  const pilot = { x: 18, y: 52, z: 40, yaw: -0.08, pitch: 0.04, roll: -0.22, throttle: 0.8, next: 0, color: "#ff3fae" };
  const cam = slalomCamera(pilot, vp);
  const city = slalomCity(slalomStill);
  const horizon = drawSlalomSky(ctx, cam, city, time);
  drawSlalomGround(ctx, cam, city, horizon, time);
  drawSlalomTowers(ctx, cam, city);
  drawSlalomGates(ctx, cam, slalomStill, pilot, time);
  drawSlalomDrones(ctx, cam, slalomStill, time);
  drawOwnGlider(ctx, vp, pilot, time);
}

/** Per-game painters, registered below each game section. */
const RENDERERS = {};

// =======================================================================================
// BUMPER CIRCUIT: a sunlit kart track seen from above.
// World coordinates equal screen coordinates (1280x720).

// racer.mjs treats a car as on-road while its elliptical radius is within 1 ± 0.19.
const ROAD_IN = 0.81, ROAD_OUT = 1.19;

/** Point on the track ellipse at radius r (1 = centre line) and parameter angle a,
 *  pushed d px along the outward normal. */
function trackPoint(T, r, a, d = 0) {
  const cos = Math.cos(a), sin = Math.sin(a);
  const x = T.cx + T.rx * r * cos, y = T.cy + T.ry * r * sin;
  if (!d) return [x, y];
  const nx = T.ry * cos, ny = T.rx * sin, len = Math.hypot(nx, ny) || 1;
  return [x + (nx / len) * d, y + (ny / len) * d];
}

/** Race progress in laps (higher is further ahead). Finishers rank by finish time. */
export function raceProgress(c, T) {
  if (c.finished !== null && c.finished !== undefined) return 1e4 - c.finished;
  let p = (Math.atan2((c.y - T.cy) / T.ry, (c.x - T.cx) / T.rx) + Math.PI / 2) / TAU;
  p = ((p % 1) + 1) % 1;
  const expected = ((c.nextGate ?? 1) - 0.5) / 4;
  return (c.lap ?? 0) + p + Math.round(expected - p);
}
export function raceOrder(s) {
  return [...(s.cars || [])].sort((a, b) => raceProgress(b, s.track) - raceProgress(a, s.track));
}

/** Alternating kerb blocks along part of the track edge, between offsets d0 and d1. */
function paintKerb(c, T, r, a0, a1, d0, d1, block = 15) {
  const cuts = [a0];
  let [px, py] = trackPoint(T, r, a0), acc = 0;
  const steps = 500;
  for (let k = 1; k <= steps; k++) {
    const a = lerp(a0, a1, k / steps);
    const [x, y] = trackPoint(T, r, a);
    acc += Math.hypot(x - px, y - py);
    px = x;
    py = y;
    if (acc >= block) {
      cuts.push(a);
      acc = 0;
    }
  }
  if (cuts.at(-1) !== a1) cuts.push(a1);
  for (let i = 0; i < cuts.length - 1; i++) {
    c.beginPath();
    for (let j = 0; j <= 4; j++) {
      const [x, y] = trackPoint(T, r, lerp(cuts[i], cuts[i + 1], j / 4), d0);
      j ? c.lineTo(x, y) : c.moveTo(x, y);
    }
    for (let j = 4; j >= 0; j--) {
      const [x, y] = trackPoint(T, r, lerp(cuts[i], cuts[i + 1], j / 4), d1);
      c.lineTo(x, y);
    }
    c.closePath();
    c.fillStyle = i % 2 ? "#f5f2ea" : "#d8392b";
    c.fill();
  }
  // A thin shadow line on the grass side sells the raised kerb.
  c.beginPath();
  for (let k = 0; k <= 80; k++) {
    const [x, y] = trackPoint(T, r, lerp(a0, a1, k / 80), d0 + Math.sign(d0 - d1) * 1);
    k ? c.lineTo(x, y) : c.moveTo(x, y);
  }
  c.strokeStyle = "rgba(20,30,10,0.35)";
  c.lineWidth = 1.5;
  c.stroke();
}

function paintTree(c, x, y, r, rand) {
  c.fillStyle = "rgba(18,46,12,0.32)";
  c.beginPath();
  c.ellipse(x + r * 0.35, y + r * 0.45, r * 1.05, r * 0.95, 0, 0, TAU);
  c.fill();
  const lobes = 6;
  for (let i = 0; i < lobes; i++) {
    const a = (i / lobes) * TAU + rand();
    const lx = x + Math.cos(a) * r * 0.45, ly = y + Math.sin(a) * r * 0.45;
    c.fillStyle = "#2f6a25";
    c.beginPath();
    c.arc(lx, ly, r * 0.62, 0, TAU);
    c.fill();
  }
  const g = c.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r * 1.05);
  g.addColorStop(0, "#8fcb52");
  g.addColorStop(0.45, "#4f9636");
  g.addColorStop(1, "rgba(38,86,28,0)");
  c.fillStyle = g;
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  c.fill();
  for (let i = 0; i < 10; i++) {
    c.fillStyle = rand() < 0.5 ? "rgba(170,225,110,0.35)" : "rgba(25,60,18,0.35)";
    c.beginPath();
    c.arc(x + (rand() - 0.5) * r * 1.4, y + (rand() - 0.5) * r * 1.4, r * (0.1 + rand() * 0.12), 0, TAU);
    c.fill();
  }
}

function paintGrandstand(c, x, y, w, h, rand) {
  c.fillStyle = "rgba(20,40,12,0.35)";
  c.fillRect(x + 6, y + 8, w, h);
  // Concrete tiers.
  c.fillStyle = "#b9bcc0";
  c.fillRect(x, y, w, h);
  const rows = 5, rowH = (h - 12) / rows;
  for (let r = 0; r < rows; r++) {
    c.fillStyle = r % 2 ? "#a9adb3" : "#c3c6ca";
    c.fillRect(x, y + 12 + r * rowH, w, rowH);
    // Crowd: a shirt and a head per spectator.
    for (let sx = x + 5; sx < x + w - 4; sx += 7.2) {
      if (rand() < 0.12) continue;
      const cx = sx + (rand() - 0.5) * 1.5, cy = y + 12 + r * rowH + rowH * 0.55;
      c.fillStyle = ["#e94f37", "#3b8ee8", "#f6c443", "#ffffff", "#42b883", "#9b5de5", "#ff7aa8", "#2b2d42"][(rand() * 8) | 0];
      c.beginPath();
      c.arc(cx, cy, 2.9, 0, TAU);
      c.fill();
      c.fillStyle = ["#f1c7a3", "#c98d62", "#8a5a3c", "#5b3a29"][(rand() * 4) | 0];
      c.beginPath();
      c.arc(cx, cy - 1.6, 1.6, 0, TAU);
      c.fill();
    }
  }
  // Roof edge along the back.
  const g = c.createLinearGradient(0, y, 0, y + 12);
  g.addColorStop(0, "#f2f4f6");
  g.addColorStop(1, "#c9ced4");
  c.fillStyle = g;
  c.fillRect(x - 3, y - 2, w + 6, 12);
  c.fillStyle = "#d8392b";
  c.fillRect(x - 3, y + 8, w + 6, 3);
}

function paintRacerStatic(c, T) {
  const rand = seeded(4242);
  // Grass with diagonal mowing stripes.
  c.fillStyle = "#68a843";
  c.fillRect(-60, -60, SCREEN_W + 120, SCREEN_H + 120);
  c.save();
  c.translate(640, 360);
  c.rotate(-0.52);
  for (let i = -26; i <= 26; i++) {
    c.fillStyle = i % 2 ? "rgba(255,255,210,0.075)" : "rgba(16,58,8,0.07)";
    c.fillRect(i * 54, -1100, 54, 2200);
  }
  c.restore();

  // Gravel traps and tyre walls outside both hairpins.
  for (const mid of [0, Math.PI]) {
    const a0 = mid - 0.95, a1 = mid + 0.95;
    c.beginPath();
    for (let k = 0; k <= 60; k++) {
      const [x, y] = trackPoint(T, ROAD_OUT, lerp(a0, a1, k / 60), 4);
      k ? c.lineTo(x, y) : c.moveTo(x, y);
    }
    for (let k = 60; k >= 0; k--) {
      const w = 50 * Math.sin((Math.PI * k) / 60) ** 0.55 + 4;
      const [x, y] = trackPoint(T, ROAD_OUT, lerp(a0, a1, k / 60), 4 + w);
      c.lineTo(x, y);
    }
    c.closePath();
    c.save();
    c.fillStyle = "#dcc58f";
    c.fill();
    c.clip();
    speckle(c, rand, 1800, mid ? 0 : 900, 40, 380, 640, ["rgba(150,120,70,0.5)", "rgba(255,245,215,0.6)", "rgba(120,96,60,0.4)"], 0.8, 2);
    c.restore();
    // Tyre wall: two staggered rows following the gravel edge.
    const tyres = [];
    let prev = null, acc = 0;
    for (let k = 0; k <= 400; k++) {
      const a = lerp(mid - 0.82, mid + 0.82, k / 400);
      const p = trackPoint(T, ROAD_OUT, a, 62);
      if (prev) acc += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
      prev = p;
      if (k === 0 || acc >= 12.5) {
        tyres.push([a, tyres.length]);
        acc = 0;
      }
    }
    for (const pass of [0, 1]) {
      for (const [a, i] of tyres) {
        for (const row of [0, 1]) {
          const [x, y] = trackPoint(T, ROAD_OUT, a, 62 + row * 11);
          if (pass === 0) {
            c.fillStyle = "rgba(20,30,10,0.35)";
            c.beginPath();
            c.arc(x + 2, y + 3, 6.6, 0, TAU);
            c.fill();
            continue;
          }
          const painted = (i + row * 3) % 7 === 0;
          c.fillStyle = painted ? (row ? "#e9e6df" : "#c8352a") : "#1f2126";
          c.beginPath();
          c.arc(x, y, 6.2, 0, TAU);
          c.fill();
          c.fillStyle = "#121317";
          c.beginPath();
          c.arc(x, y, 2.6, 0, TAU);
          c.fill();
          c.strokeStyle = "rgba(255,255,255,0.18)";
          c.lineWidth = 1;
          c.beginPath();
          c.arc(x, y, 4.6, -2.6, -1.2);
          c.stroke();
        }
      }
    }
  }

  // Trees and bushes in the corners, clear of the track.
  for (const [x, y, r] of [
    [52, 58, 34], [128, 28, 24], [36, 146, 22], [176, 84, 17], [64, 620, 34], [118, 690, 28], [30, 540, 24], [178, 664, 20], [250, 712, 24],
    [1228, 58, 34], [1152, 28, 24], [1244, 146, 22], [1104, 84, 17], [1216, 620, 34], [1162, 690, 28], [1250, 540, 24], [1102, 664, 20], [1030, 712, 24],
  ]) paintTree(c, x, y, r, rand);

  // Grandstands either side of the start gantry.
  paintGrandstand(c, 252, 4, 330, 52, rand);
  paintGrandstand(c, 698, 4, 330, 52, rand);

  // Sponsor boards along the bottom.
  for (let i = 0; i < 5; i++) {
    const x = 352 + i * 118;
    c.fillStyle = "rgba(20,40,10,0.35)";
    c.fillRect(x + 3, 697, 112, 14);
    c.fillStyle = i % 2 ? "#1d2333" : "#d8392b";
    c.fillRect(x, 693, 112, 14);
    c.fillStyle = "rgba(255,255,255,0.25)";
    c.fillRect(x, 693, 112, 1.5);
    c.fillStyle = i % 2 ? "#d8392b" : "#ffffff";
    for (let k = 0; k < 4; k++) {
      const ax = x + 30 + k * 16;
      c.beginPath();
      c.moveTo(ax, 696);
      c.lineTo(ax + 7, 700);
      c.lineTo(ax, 704);
      c.lineTo(ax + 4, 700);
      c.closePath();
      c.fill();
    }
  }

  // Asphalt band (exactly the drivable band), with grain and a rubbered racing line.
  c.save();
  c.beginPath();
  c.ellipse(T.cx, T.cy, T.rx * ROAD_OUT, T.ry * ROAD_OUT, 0, 0, TAU);
  c.ellipse(T.cx, T.cy, T.rx * ROAD_IN, T.ry * ROAD_IN, 0, 0, TAU);
  c.fillStyle = "#565b64";
  c.fill("evenodd");
  c.clip("evenodd");
  speckle(c, rand, 5000, 80, 50, 1120, 620, ["rgba(30,32,38,0.3)", "rgba(140,146,156,0.22)"], 0.8, 1.6);
  c.lineCap = "round";
  for (const [w, a] of [[46, 0.07], [26, 0.09], [12, 0.08]]) {
    c.strokeStyle = `rgba(22,24,30,${a})`;
    c.lineWidth = w;
    c.beginPath();
    c.ellipse(T.cx, T.cy, T.rx * 0.985, T.ry * 0.985, 0, 0, TAU);
    c.stroke();
  }
  // Old rubber at the hairpin apexes.
  for (const mid of [0, Math.PI]) {
    for (let k = 0; k < 9; k++) {
      c.strokeStyle = `rgba(18,18,22,${0.05 + rand() * 0.07})`;
      c.lineWidth = 2 + rand() * 2;
      c.beginPath();
      const r = 0.86 + rand() * 0.12, a0 = mid - 0.6 - rand() * 0.3, a1 = mid + 0.3 + rand() * 0.5;
      for (let j = 0; j <= 30; j++) {
        const [x, y] = trackPoint(T, r + Math.sin(j / 5) * 0.004, lerp(a0, a1, j / 30));
        j ? c.lineTo(x, y) : c.moveTo(x, y);
      }
      c.stroke();
    }
  }
  // Edge shading.
  c.lineWidth = 10;
  c.strokeStyle = "rgba(0,0,0,0.12)";
  c.beginPath();
  c.ellipse(T.cx, T.cy, T.rx * ROAD_OUT - 3, T.ry * ROAD_OUT - 3, 0, 0, TAU);
  c.stroke();
  c.beginPath();
  c.ellipse(T.cx, T.cy, T.rx * ROAD_IN + 3, T.ry * ROAD_IN + 3, 0, 0, TAU);
  c.stroke();
  c.restore();

  // White edge lines, then kerbs on the hairpins.
  c.strokeStyle = "rgba(250,250,245,0.9)";
  c.lineWidth = 3;
  c.beginPath();
  c.ellipse(T.cx, T.cy, T.rx * ROAD_OUT - 5, T.ry * ROAD_OUT - 5, 0, 0, TAU);
  c.stroke();
  c.beginPath();
  c.ellipse(T.cx, T.cy, T.rx * ROAD_IN + 5, T.ry * ROAD_IN + 5, 0, 0, TAU);
  c.stroke();
  for (const mid of [0, Math.PI]) {
    paintKerb(c, T, ROAD_OUT, mid - 0.95, mid + 0.95, 0, -10);
    paintKerb(c, T, ROAD_IN, mid - 0.78, mid + 0.78, 0, 10);
  }

  // Start/finish line and grid boxes.
  const y0 = T.cy - T.ry * ROAD_OUT, y1 = T.cy - T.ry * ROAD_IN;
  const rows = 10, sq = (y1 - y0) / rows;
  for (let r = 0; r < rows; r++)
    for (let col = 0; col < 2; col++) {
      c.fillStyle = (r + col) % 2 ? "#f6f6f2" : "#16181d";
      c.fillRect(T.cx - sq + col * sq, y0 + r * sq, sq, sq);
    }
  c.strokeStyle = "rgba(255,255,255,0.75)";
  c.lineWidth = 2;
  for (let i = 0; i < 8; i++) {
    const x = T.cx - (i % 2) * 32, y = 120 + Math.floor(i / 2) * 30;
    const radial = Math.hypot((x - T.cx) / T.rx, (y - T.cy) / T.ry);
    if (Math.abs(radial - 1) > 0.16) continue;
    c.beginPath();
    c.moveTo(x - 10, y - 12);
    c.lineTo(x - 22, y - 12);
    c.lineTo(x - 22, y + 12);
    c.lineTo(x - 10, y + 12);
    c.stroke();
  }
  // Shadow cast by the overhead gantry (drawn over the cars later).
  c.fillStyle = "rgba(10,20,10,0.24)";
  c.fillRect(T.cx + 34, y0 - 8, 16, y1 - y0 + 36);
}

/** Top-down go-kart: tyres, chassis, side pods, nose with number plate, driver helmet. */
function drawKart(ctx, c, num, f) {
  const col = c.color || "#ef6b42";
  const steer = clamp(c.steer || 0, -1, 1);
  ctx.save();
  // Soft drop shadow in world space (sun from the upper left).
  ctx.save();
  ctx.translate(c.x + 3, c.y + 4.5);
  ctx.rotate(c.angle);
  ctx.fillStyle = "rgba(8,20,8,0.16)";
  roundRect(ctx, -21, -16, 42, 32, 12);
  ctx.fill();
  ctx.fillStyle = "rgba(8,20,8,0.2)";
  roundRect(ctx, -18.5, -13.5, 37, 27, 9);
  ctx.fill();
  ctx.restore();

  ctx.translate(c.x, c.y);
  ctx.rotate(c.angle);
  ctx.scale(1.1, 1.1);
  // Rear tyres.
  for (const side of [-1, 1]) {
    ctx.fillStyle = "#17181c";
    roundRect(ctx, -16.5, side * 10.5 - 3.4, 10, 6.8, 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    for (let t = 0; t < 4; t++) ctx.fillRect(-15.5 + t * 2.4, side * 10.5 - 3, 1, 6);
  }
  // Front tyres steer.
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(10, side * 10.3);
    ctx.rotate(steer * 0.5);
    ctx.fillStyle = "#17181c";
    roundRect(ctx, -4.2, -2.7, 8.4, 5.4, 1.8);
    ctx.fill();
    ctx.restore();
  }
  // Axles and frame.
  ctx.fillStyle = "#3a3e46";
  ctx.fillRect(-12.5, -10, 2.2, 20);
  ctx.fillRect(9, -9, 2, 18);
  ctx.fillStyle = "#2a2e36";
  roundRect(ctx, -14.5, -6.5, 27, 13, 4);
  ctx.fill();
  // Side pods and nose in the player's colour.
  const body = ctx.createLinearGradient(0, -12, 0, 12);
  body.addColorStop(0, shade(col, 0.32));
  body.addColorStop(0.5, col);
  body.addColorStop(1, shade(col, -0.32));
  ctx.fillStyle = body;
  roundRect(ctx, -9.5, -12.6, 17, 6, 2.6);
  ctx.fill();
  roundRect(ctx, -9.5, 6.6, 17, 6, 2.6);
  ctx.fill();
  roundRect(ctx, 3.4, -5.2, 3.2, 10.4, 1.4);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(6.5, -6.6);
  ctx.bezierCurveTo(13, -6.8, 17.5, -5.6, 18.6, -2.6);
  ctx.lineTo(18.6, 2.6);
  ctx.bezierCurveTo(17.5, 5.6, 13, 6.8, 6.5, 6.6);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = shade(col, -0.55);
  ctx.lineWidth = 0.9;
  ctx.stroke();
  // Racing roundel on the nose.
  ctx.fillStyle = "#f7f5ef";
  ctx.beginPath();
  ctx.arc(13.2, 0, 3.9, 0, TAU);
  ctx.fill();
  ctx.fillStyle = shade(col, -0.4);
  ctx.beginPath();
  ctx.arc(13.2, 0, 1.7, 0, TAU);
  ctx.fill();
  // Rear bumper, engine and exhaust.
  ctx.fillStyle = "#24272e";
  roundRect(ctx, -19, -8, 3.2, 16, 1.4);
  ctx.fill();
  ctx.fillStyle = "#b9bec7";
  roundRect(ctx, -14.5, 2.4, 5.4, 5, 1);
  ctx.fill();
  ctx.fillStyle = "#6c717b";
  ctx.fillRect(-18.5, 4.2, 4.5, 1.8);
  // Seat, steering wheel, helmet.
  ctx.fillStyle = "#16181e";
  roundRect(ctx, -10, -4.6, 7.5, 9.2, 2.8);
  ctx.fill();
  ctx.strokeStyle = "#101114";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(2.6, 0, 2.7, -1.25, 1.25);
  ctx.stroke();
  const helmet = ctx.createRadialGradient(-5.6, -1.6, 0.5, -4.4, 0, 5.6);
  helmet.addColorStop(0, shade(col, 0.6));
  helmet.addColorStop(0.55, col);
  helmet.addColorStop(1, shade(col, -0.45));
  ctx.fillStyle = helmet;
  ctx.beginPath();
  ctx.arc(-4.4, 0, 5.1, 0, TAU);
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.fillRect(-9.2, -0.8, 9.4, 1.6);
  ctx.fillStyle = "#121318";
  ctx.beginPath();
  ctx.arc(-4.4, 0, 5.1, -0.95, 0.95);
  ctx.arc(-4.4, 0, 2.6, 0.95, -0.95, true);
  ctx.closePath();
  ctx.fill();
  // Gloss.
  ctx.fillStyle = "rgba(255,255,255,0.32)";
  ctx.beginPath();
  ctx.ellipse(12, -3.4, 4, 1.3, 0.12, 0, TAU);
  ctx.fill();
  // Bump flash from the scene.
  const flash = f.flash(`car:${c.id}`);
  if (flash > 0) {
    ctx.globalAlpha = flash * 0.7;
    ctx.fillStyle = "#ffffff";
    roundRect(ctx, -19, -12, 38, 24, 8);
    ctx.fill();
  }
  ctx.restore();
}

/** Boost flame out of the exhaust, additive. */
function drawBoostFlame(ctx, c, time) {
  if (!(c.boost > 0)) return;
  const k = clamp(c.boost / 0.2, 0.35, 1);
  const flick = 0.75 + 0.25 * Math.sin(time * 61 + (c.x + c.y) * 0.1);
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.rotate(c.angle);
  ctx.translate(-19, 0);
  drawGlow(ctx, -6, 0, 30 * k, "#ff9a2e", 0.55);
  ctx.globalCompositeOperation = "lighter";
  const L = (22 + 10 * flick) * k;
  for (const [w, color, len] of [[7, "rgba(255,120,30,0.75)", 1], [4.2, "rgba(255,210,90,0.9)", 0.72], [2, "rgba(255,255,230,1)", 0.45]]) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, -w);
    ctx.quadraticCurveTo(-L * len * 0.55, -w * 0.9, -L * len, 0);
    ctx.quadraticCurveTo(-L * len * 0.55, w * 0.9, 0, w);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/** Overhead start gantry just past the line, with a five-light pod (red during the
 *  countdown, green at GO). Drawn above the cars. */
function drawGantry(ctx, s, T, time) {
  const y0 = T.cy - T.ry * ROAD_OUT - 18, y1 = T.cy - T.ry * ROAD_IN + 18, x = T.cx + 26;
  // Pillars with hazard caps.
  for (const y of [y0 - 10, y1 - 4]) {
    ctx.fillStyle = "#23272f";
    roundRect(ctx, x - 5, y, 24, 14, 3);
    ctx.fill();
    for (let k = 0; k < 4; k++) {
      ctx.fillStyle = k % 2 ? "#1a1c21" : "#f2c230";
      ctx.fillRect(x - 3 + k * 5, y + 3, 5, 8);
    }
  }
  // Truss beam.
  const g = ctx.createLinearGradient(x, 0, x + 14, 0);
  g.addColorStop(0, "#6b7380");
  g.addColorStop(0.35, "#a9b1bc");
  g.addColorStop(1, "#3f4550");
  ctx.fillStyle = g;
  ctx.fillRect(x, y0, 14, y1 - y0);
  ctx.strokeStyle = "rgba(25,28,34,0.5)";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (let y = y0 + 4; y < y1 - 8; y += 10) {
    ctx.moveTo(x + 1.5, y);
    ctx.lineTo(x + 12.5, y + 5);
    ctx.lineTo(x + 1.5, y + 10);
  }
  ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,0.35)";
  ctx.fillRect(x + 4, y0, 1.5, y1 - y0);
  // Light pod.
  const mid = (y0 + y1) / 2;
  ctx.fillStyle = "#101216";
  roundRect(ctx, x - 3, mid - 35, 20, 70, 5);
  ctx.fill();
  let lit = 0, color = "#ff3b30";
  if (s.phase === "countdown") lit = Math.min(5, Math.floor((3 - s.countdown) / 0.6) + 1);
  else if (s.phase === "play" && (s.time ?? 9) < 2.2) {
    lit = 5;
    color = "#3dff7a";
  }
  for (let i = 0; i < 5; i++) {
    const ly = mid - 26 + i * 13;
    const on = i < lit;
    ctx.fillStyle = on ? color : "#2c1a1c";
    ctx.beginPath();
    ctx.arc(x + 7, ly, 4.4, 0, TAU);
    ctx.fill();
    if (on) drawGlow(ctx, x + 7, ly, 18, color, 0.85 + 0.15 * Math.sin(time * 20));
  }
}

/** Name tags for the karts: above them on the top half of the track and below them on the
 *  bottom half, so tags always sit toward the outside, away from the infield board. Tags
 *  that would overlap in a pack are stacked outward and keep a pointer to their kart. */
function drawCarTags(ctx, cars, pos, T) {
  ctx.save();
  ctx.font = `800 14px ${FONTS.ui}`;
  const h = 22;
  const tags = cars.map((c) => {
    const name = String(c.name || "");
    const label = [name.length > 12 ? name.slice(0, 11) + "…" : name, connectionBadge(c)].filter(Boolean).join(' · ');
    const w = ctx.measureText(label).width + 36;
    const dir = c.y > T.cy ? 1 : -1;
    return { c, label, w, dir, x: c.x - w / 2, y: dir < 0 ? c.y - 42 : c.y + 20 };
  });
  // Leaders claim their spot first.
  tags.sort((a, b) => (pos.get(a.c.id) || 9) - (pos.get(b.c.id) || 9));
  const placed = [];
  for (const t of tags) {
    for (let tries = 0; tries < 3 && placed.some((p) => t.x < p.x + p.w + 2 && p.x < t.x + t.w + 2 && t.y < p.y + h + 2 && p.y < t.y + h + 2); tries++) t.y += t.dir * (h + 3);
    placed.push(t);
  }
  for (const t of tags.reverse()) {
    const { c, label, w, x, y, dir } = t;
    const edge = dir < 0 ? y + h - 1 : y + 1;
    ctx.fillStyle = "rgba(12,16,26,0.82)";
    ctx.beginPath();
    ctx.moveTo(c.x - 4, edge);
    ctx.lineTo(c.x + 4, edge);
    ctx.lineTo(c.x, c.y + dir * 17);
    ctx.closePath();
    ctx.fill();
    roundRect(ctx, x, y, w, h, 11);
    ctx.fill();
    ctx.fillStyle = c.color || "#ccc";
    roundRect(ctx, x, y, 24, h, 11);
    ctx.fill();
    ctx.fillRect(x + 12, y, 12, h);
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    ctx.fillStyle = "#10131b";
    ctx.font = `900 14px ${FONTS.ui}`;
    ctx.fillText(String(pos.get(c.id) || ""), x + 12.5, y + h / 2 + 0.5);
    ctx.textAlign = "left";
    ctx.fillStyle = c.connection?.state === 'reconnecting' ? '#aab4c8' : "#ffffff";
    ctx.font = `800 14px ${FONTS.ui}`;
    ctx.fillText(label, x + 30, y + h / 2 + 0.5);
  }
  ctx.restore();
}

function drawFlagIcon(ctx, x, y, s = 12) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = "#d9dde6";
  ctx.fillRect(-s * 0.55, -s * 0.6, 1.6, s * 1.25);
  const q = s / 4;
  for (let r = 0; r < 3; r++)
    for (let k = 0; k < 4; k++) {
      ctx.fillStyle = (r + k) % 2 ? "#14161b" : "#ffffff";
      ctx.fillRect(-s * 0.45 + k * q, -s * 0.6 + r * q, q, q);
    }
  ctx.restore();
}

/** Infield timing board: lap, clock and live positions in broadcast style. */
function drawRacerBoard(f, s, order) {
  const { ctx } = f;
  const n = Math.max(1, order.length);
  const rowH = n <= 3 ? 38 : n <= 5 ? 31 : 26;
  const finishing = s.phase === "play" && s.finishDeadline != null;
  const headH = finishing ? 80 : 54;
  const w = 440, h = headH + rowH * n + 12;
  const x = 640 - w / 2, y = 364 - h / 2;
  // Ground shadow and frame.
  ctx.fillStyle = "rgba(12,38,8,0.3)";
  roundRect(ctx, x + 10, y + 14, w + 10, h + 10, 18);
  ctx.fill();
  let g = ctx.createLinearGradient(0, y - 8, 0, y + h + 8);
  g.addColorStop(0, "#5a6273");
  g.addColorStop(0.08, "#373d4b");
  g.addColorStop(1, "#1b1f28");
  ctx.fillStyle = g;
  roundRect(ctx, x - 7, y - 7, w + 14, h + 14, 17);
  ctx.fill();
  g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, "#121c32");
  g.addColorStop(1, "#090e19");
  ctx.fillStyle = g;
  roundRect(ctx, x, y, w, h, 11);
  ctx.fill();
  // Header.
  const leaderLap = Math.max(0, ...s.cars.map((c) => c.lap || 0));
  const lap = Math.min(leaderLap + 1, s.laps);
  const finalLap = s.phase === "play" && lap === s.laps && !s.cars.some((c) => c.finished !== null && c.finished !== undefined);
  caps(ctx, "LAP", x + 18, y + 16, "#ffd166", 14);
  drawText(ctx, String(lap), x + 18, y + 38, { size: 28, weight: 900, color: "#ffffff", family: FONTS.display });
  drawText(ctx, `/ ${s.laps}`, x + 18 + textWidth(ctx, String(lap), 28, 900, FONTS.display) + 6, y + 40, { size: 16, weight: 800, color: "#8fa0bf" });
  caps(ctx, "BUMPER CIRCUIT", x + w / 2, y + 16, "#8a9cc0", 14, "center");
  const status = s.phase === "countdown" ? "GET READY" : s.phase === "end" ? "RACE OVER" : finishing ? `FINISH IN ${Math.max(0, Math.ceil(s.finishDeadline - s.time))}s` : finalLap ? "FINAL LAP" : "RACING";
  drawText(ctx, status, x + w / 2, y + 38, {
    size: 15,
    weight: 900,
    color: finalLap || finishing ? "#ffd166" : s.phase === "end" ? "#ffffff" : "#7ee8a8",
    align: "center",
    spacing: 2,
    alpha: finalLap ? 0.65 + 0.35 * Math.sin(f.time * 6) : 1,
  });
  caps(ctx, "TIME", x + w - 18, y + 16, "#8a9cc0", 14, "right");
  drawText(ctx, formatClock(s.time, true), x + w - 18, y + 38, { size: 22, weight: 800, color: "#ffffff", align: "right", family: FONTS.mono });
  if (finishing) drawText(ctx, `${s.firstFinisher?.name || "Leader"} finished first · Reach the flag!`, x + w / 2, y + 64, { size: 14, weight: 750, color: "#ffe5a0", align: "center", maxWidth: w - 30 });
  ctx.fillStyle = "rgba(255,255,255,0.1)";
  ctx.fillRect(x + 12, y + headH - 2, w - 24, 1);
  // Rows.
  order.forEach((c, i) => {
    const ry = y + headH + 4 + i * rowH, rh = rowH - 4, cy = ry + rh / 2;
    ctx.fillStyle = i % 2 ? "rgba(255,255,255,0.03)" : "rgba(255,255,255,0.065)";
    roundRect(ctx, x + 10, ry, w - 20, rh, 5);
    ctx.fill();
    ctx.fillStyle = i === 0 ? "#ffd166" : "#e6ebf3";
    roundRect(ctx, x + 12, ry + 2, 30, rh - 4, 5);
    ctx.fill();
    drawText(ctx, i + 1, x + 27, cy + 1, { size: clamp(rh * 0.7, 14, 19), weight: 900, color: "#10141f", align: "center" });
    ctx.fillStyle = c.color || "#ccc";
    ctx.fillRect(x + 48, ry + 3, 5, rh - 6);
    const nameSize = Math.min(19, rh * 0.62);
    drawText(ctx, c.name, x + 62, cy + 1, { size: Math.max(16, nameSize), weight: 750, color: "#f4f6fb", maxWidth: c.pedals ? 150 : 200 });
    if (c.pedals && (c.finished === null || c.finished === undefined)) {
      // Wheel mode: live gas (green) and brake (red) pedal meters.
      const mh = rh - 8;
      for (const [k, value, color] of [[0, c.gas || 0, "#5ee08a"], [1, c.brake || 0, "#ff6b5b"]]) {
        const bx = x + 222 + k * 9;
        ctx.fillStyle = "rgba(255,255,255,0.12)";
        ctx.fillRect(bx, ry + 4, 6, mh);
        ctx.fillStyle = color;
        ctx.fillRect(bx, ry + 4 + mh * (1 - clamp(value, 0, 1)), 6, mh * clamp(value, 0, 1));
      }
    }
    if (c.finished !== null && c.finished !== undefined) {
      drawFlagIcon(ctx, x + w - 118, cy, clamp(rh * 0.55, 11, 15));
      drawText(ctx, formatClock(c.finished, true), x + w - 20, cy + 1, { size: clamp(rh * 0.7, 14, 17), weight: 800, color: "#7ee8a8", align: "right", family: FONTS.mono });
    } else {
      if (c.boost > 0) drawText(ctx, "BOOST", x + w - 96, cy + 1, { size: 14, weight: 900, color: "#ffab40", align: "right", spacing: 1 });
      else if (c.offroad && s.phase === "play") drawText(ctx, "OFF", x + w - 96, cy + 1, { size: 14, weight: 900, color: "#d6b273", align: "right", spacing: 1 });
      drawText(ctx, `LAP ${Math.min((c.lap || 0) + 1, s.laps)}`, x + w - 20, cy + 1, { size: 15, weight: 800, color: "#a9b8d3", align: "right" });
    }
  });
  if (s.bestLap) {
    caps(ctx, "BEST LAP", x + 18, y + h + 26, "#ffd166", 13);
    drawText(ctx, `${s.bestLap.name} · ${formatClock(s.bestLap.time, true)}`, x + 104, y + h + 27, { size: 15, weight: 800, color: "#ffffff", maxWidth: w - 120, shadow: { color: "rgba(0,0,0,0.6)", blur: 4 } });
  }
}

function drawRacer(f, s) {
  const { ctx } = f;
  const T = s.track;
  ctx.save();
  ctx.translate(f.shakeX, f.shakeY);
  staticLayer(f, `racer:${T.cx},${T.cy},${T.rx},${T.ry}`, (c) => paintRacerStatic(c, T));
  f.layer("ground");
  const order = raceOrder(s);
  const pos = new Map(order.map((c, i) => [c.id, i + 1]));
  const num = new Map((s.players || s.cars).map((p, i) => [p.id, i + 1]));
  for (const c of s.cars) drawBoostFlame(ctx, c, f.time);
  // Draw the leader last so it sits on top in a pile-up.
  for (const c of [...order].reverse()) { ctx.save(); if(c.connection?.state==='reconnecting')ctx.globalAlpha=.35; drawKart(ctx, c, num.get(c.id) || 1, f); ctx.restore(); }
  f.layer("air");
  drawGantry(ctx, s, T, f.time);
  drawCarTags(ctx, s.cars, pos, T);
  ctx.restore();
  drawRacerBoard(f, s, order);
  if (s.phase === "countdown" || (s.phase === "play" && (s.time ?? 0) < 5)) {
    const a = s.phase === "countdown" ? 1 : clamp(5 - s.time, 0, 1);
    controlHint(ctx, 640, 668, s.studioControls ? [["STEER", "Stick"], ["BOOST", "A"]] : [["STEER", "Wheel"], ["BOOST", "B"], ["BRAKE", "A"]], a);
  }
  f.layer("hud");
  drawCountdown(f, s, "#ffd166");
  if (s.phase === "end") {
    const r = s.result || {};
    const winner = s.cars.find((c) => c.id === r.winner);
    const rows = (r.scores || []).map((x) => ({
      name: x.name,
      color: playerColor(s, x.id),
      value: x.time !== null && x.time !== undefined ? formatClock(x.time, true) : `DNF · ${x.lap || 0}/${s.laps} laps`,
    }));
    drawResults(f, {
      title: winner ? `${String(winner.name).toUpperCase()} WINS!` : "TIME IS UP",
      subtitle: (winner ? `${s.laps} laps in ${formatClock(winner.finished, true)}` : "Nobody reached the flag this time") + ((r.scores || []).some(x => x.dnf) ? " · DNF = did not finish" : ""),
      accent: "#ffd166",
      rows,
      podium: true,
    });
  }
  f.layer("top");
}
RENDERERS["bumper-circuit"] = drawRacer;

// =======================================================================================
// ORBIT CREW: co-op ships defend a reactor in deep space.
// arena.mjs uses a 960x640 world; it is scaled 1.125x into the middle of the screen and the
// two 100 px side gutters hold the HUD (ships never fly there).

export const ARENA_X = 100, ARENA_SCALE = 1.125;

function paintPlanet(c, x, y, r, rand) {
  c.save();
  const halo = c.createRadialGradient(x, y, r * 0.96, x, y, r * 1.16);
  halo.addColorStop(0, "rgba(90,200,255,0.42)");
  halo.addColorStop(1, "rgba(90,200,255,0)");
  c.fillStyle = halo;
  c.beginPath();
  c.arc(x, y, r * 1.16, 0, TAU);
  c.fill();
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  c.clip();
  const body = c.createRadialGradient(x + r * 0.45, y - r * 0.6, r * 0.05, x, y, r * 1.05);
  body.addColorStop(0, "#58a6c9");
  body.addColorStop(0.35, "#25587e");
  body.addColorStop(1, "#071526");
  c.fillStyle = body;
  c.fillRect(x - r, y - r, r * 2, r * 2);
  for (let i = 0; i < 16; i++) {
    c.strokeStyle = rgba(i % 3 ? "#9fe3ff" : "#06101e", 0.05 + rand() * 0.07);
    c.lineWidth = 6 + rand() * 26;
    c.beginPath();
    c.ellipse(x, y - r * 0.9 + rand() * r * 1.8, r * 1.4, r * (0.1 + rand() * 0.12), -0.18, 0, TAU);
    c.stroke();
  }
  const night = c.createLinearGradient(x - r * 0.9, y + r * 0.6, x + r * 0.5, y - r * 0.5);
  night.addColorStop(0, "rgba(2,4,10,0.95)");
  night.addColorStop(0.55, "rgba(2,4,10,0.35)");
  night.addColorStop(1, "rgba(2,4,10,0)");
  c.fillStyle = night;
  c.fillRect(x - r, y - r, r * 2, r * 2);
  c.restore();
  c.strokeStyle = "rgba(170,235,255,0.6)";
  c.lineWidth = 2.5;
  c.beginPath();
  c.arc(x, y, r - 1.2, -Math.PI * 0.62, -Math.PI * 0.08);
  c.stroke();
}

function hexPath(c, x, y, r, rot = 0) {
  c.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = rot + (i / 6) * TAU;
    const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
    i ? c.lineTo(px, py) : c.moveTo(px, py);
  }
  c.closePath();
}

function paintSpace(c, like) {
  const rand = seeded(9001);
  const base = c.createRadialGradient(660, 330, 30, 640, 360, 860);
  base.addColorStop(0, "#14244a");
  base.addColorStop(0.45, "#0a1431");
  base.addColorStop(1, "#02040b");
  c.fillStyle = base;
  c.fillRect(-40, -40, SCREEN_W + 80, SCREEN_H + 80);
  // A clean band of distant galaxy light: flat translucent ellipses, no texture.
  c.save();
  c.translate(640, 300);
  c.rotate(-0.38);
  for (const [w, h, col, a] of [[900, 210, "#3d2a7a", 0.22], [700, 130, "#25609a", 0.2], [480, 70, "#5a4fb0", 0.18]]) {
    c.fillStyle = rgba(col, a);
    c.beginPath();
    c.ellipse(0, 0, w, h, 0, 0, TAU);
    c.fill();
  }
  c.restore();
  // Far stars.
  for (let i = 0; i < 700; i++) {
    const x = rand() * (SCREEN_W + 48) - 24, y = rand() * (SCREEN_H + 48) - 24;
    const big = rand() < 0.08;
    const tint = rand();
    c.fillStyle = tint < 0.2 ? "#ffd9b0" : tint < 0.45 ? "#b9d2ff" : "#ffffff";
    c.globalAlpha = 0.25 + rand() * 0.6;
    const s = big ? 1.4 + rand() * 0.8 : 0.6 + rand() * 0.7;
    c.fillRect(x, y, s, s);
  }
  c.globalAlpha = 1;
  for (let i = 0; i < 16; i++) {
    const x = rand() * SCREEN_W, y = rand() * SCREEN_H;
    drawGlow(c, x, y, 7 + rand() * 7, rand() < 0.5 ? "#cfe0ff" : "#ffe2c2", 0.7);
    c.strokeStyle = "rgba(255,255,255,0.35)";
    c.lineWidth = 0.8;
    c.beginPath();
    c.moveTo(x - 8, y);
    c.lineTo(x + 8, y);
    c.moveTo(x, y - 8);
    c.lineTo(x, y + 8);
    c.stroke();
  }
  paintPlanet(c, 130, 905, 400, rand);
  // A small moon catching the light.
  c.save();
  c.fillStyle = "#1c2433";
  c.beginPath();
  c.arc(1118, 96, 21, 0, TAU);
  c.fill();
  c.clip();
  c.fillStyle = "#c9d3e6";
  c.beginPath();
  c.arc(1126, 90, 21, 0, TAU);
  c.fill();
  c.restore();
  drawGlow(c, 1122, 94, 40, "#9fb8ff", 0.25);

  // World-space markings: defence rings, flight-zone corners and the reactor platform.
  c.save();
  c.translate(ARENA_X, 0);
  c.scale(ARENA_SCALE, ARENA_SCALE);
  c.lineWidth = 1.2;
  c.setLineDash([3, 10]);
  c.strokeStyle = "rgba(110,215,255,0.13)";
  for (const r of [150, 260, 370]) {
    c.beginPath();
    c.arc(480, 320, r, 0, TAU);
    c.stroke();
  }
  c.setLineDash([]);
  c.strokeStyle = "rgba(110,215,255,0.22)";
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * TAU, r0 = 150, r1 = i % 4 ? 156 : 164;
    c.beginPath();
    c.moveTo(480 + Math.cos(a) * r0, 320 + Math.sin(a) * r0);
    c.lineTo(480 + Math.cos(a) * r1, 320 + Math.sin(a) * r1);
    c.stroke();
  }
  c.strokeStyle = "rgba(110,215,255,0.28)";
  c.lineWidth = 2;
  for (const [x, y, sx, sy] of [[16, 16, 1, 1], [944, 16, -1, 1], [16, 624, 1, -1], [944, 624, -1, -1]]) {
    c.beginPath();
    c.moveTo(x, y + sy * 26);
    c.lineTo(x, y);
    c.lineTo(x + sx * 26, y);
    c.stroke();
  }
  // Reactor platform.
  c.fillStyle = "rgba(0,0,0,0.35)";
  hexPath(c, 484, 326, 92, Math.PI / 6);
  c.fill();
  const plate = c.createLinearGradient(400, 240, 560, 400);
  plate.addColorStop(0, "#2c3a4e");
  plate.addColorStop(1, "#0e151f");
  c.fillStyle = plate;
  hexPath(c, 480, 320, 92, Math.PI / 6);
  c.fill();
  c.strokeStyle = "rgba(140,210,255,0.35)";
  c.lineWidth = 1.5;
  c.stroke();
  c.fillStyle = "#0b1119";
  hexPath(c, 480, 320, 78, Math.PI / 6);
  c.fill();
  c.strokeStyle = "rgba(140,210,255,0.14)";
  c.lineWidth = 1;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU;
    c.beginPath();
    c.moveTo(480 + Math.cos(a) * 44, 320 + Math.sin(a) * 44);
    c.lineTo(480 + Math.cos(a) * 78, 320 + Math.sin(a) * 78);
    c.stroke();
  }
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 6 + (i / 6) * TAU;
    c.fillStyle = "#ffb347";
    c.beginPath();
    c.arc(480 + Math.cos(a) * 86, 320 + Math.sin(a) * 86, 2.4, 0, TAU);
    c.fill();
  }
  c.restore();
}

function paintStarTile(c, seed, count, sizeMin, sizeMax, glow) {
  const rand = seeded(seed);
  for (let i = 0; i < count; i++) {
    const x = rand() * SCREEN_W, y = rand() * SCREEN_H, s = sizeMin + rand() * (sizeMax - sizeMin);
    if (glow) drawGlow(c, x, y, s * 3.2, "#bcd4ff", 0.35);
    c.fillStyle = rand() < 0.3 ? "#cfe0ff" : "#ffffff";
    c.globalAlpha = 0.5 + rand() * 0.5;
    c.beginPath();
    c.arc(x, y, s / 2, 0, TAU);
    c.fill();
  }
  c.globalAlpha = 1;
}

/** Two drifting star layers for parallax depth. */
function drawStarLayers(f) {
  const { ctx } = f;
  for (const [key, seed, count, a, b, glow, speed] of [
    ["stars-mid", 31, 150, 0.8, 1.6, false, 5],
    ["stars-near", 47, 46, 1.6, 2.6, true, 13],
  ]) {
    const tile = spriteLayer(f, key, SCREEN_W, SCREEN_H, (c) => paintStarTile(c, seed, count, a, b, glow));
    if (!tile) continue;
    const off = (f.time * speed) % SCREEN_W;
    ctx.drawImage(tile, -off, 0, SCREEN_W, SCREEN_H);
    ctx.drawImage(tile, SCREEN_W - off, 0, SCREEN_W, SCREEN_H);
  }
}

function coreColor(frac) {
  return frac > 0.5 ? "#46f0c8" : frac > 0.25 ? "#ffc247" : "#ff4d5e";
}

function drawCore(f, s) {
  const { ctx, time: t } = f;
  const { x, y } = s.core;
  const frac = clamp((s.core.hp ?? 0) / 20, 0, 1);
  const col = coreColor(frac);
  const hit = f.flash("core");
  const danger = frac <= 0.25 ? 0.5 + 0.5 * Math.sin(t * 10) : 0;
  drawGlow(ctx, x, y, 120 + 10 * Math.sin(t * 2), col, 0.38 + 0.25 * danger + hit * 0.5);
  ctx.save();
  ctx.translate(x, y);
  // Containment rings.
  ctx.lineCap = "round";
  ctx.lineWidth = 3;
  ctx.strokeStyle = rgba(col, 0.75);
  for (let i = 0; i < 3; i++) {
    const a = t * 0.9 + (i / 3) * TAU;
    ctx.beginPath();
    ctx.arc(0, 0, 42, a, a + 1.25);
    ctx.stroke();
  }
  ctx.lineWidth = 2;
  ctx.strokeStyle = rgba(shade(col, 0.4), 0.55);
  for (let i = 0; i < 6; i++) {
    const a = -t * 0.6 + (i / 6) * TAU;
    ctx.beginPath();
    ctx.arc(0, 0, 52, a, a + 0.5);
    ctx.stroke();
  }
  // Health ring: one segment per hit point.
  const segs = 20;
  for (let i = 0; i < segs; i++) {
    const a0 = -Math.PI / 2 + (i / segs) * TAU + 0.03, a1 = a0 + TAU / segs - 0.06;
    const lit = i < Math.round(frac * segs);
    ctx.strokeStyle = lit ? col : "rgba(80,100,120,0.35)";
    ctx.lineWidth = 6;
    ctx.lineCap = "butt";
    ctx.beginPath();
    ctx.arc(0, 0, 66, a0, a1);
    ctx.stroke();
  }
  // Core sphere.
  const r = 22 + Math.sin(t * 3) * 1.6;
  const g = ctx.createRadialGradient(-6, -7, 2, 0, 0, r);
  g.addColorStop(0, "#ffffff");
  g.addColorStop(0.35, shade(col, 0.55));
  g.addColorStop(0.8, col);
  g.addColorStop(1, shade(col, -0.35));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.fill();
  if (hit > 0) {
    ctx.globalAlpha = hit;
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(0, 0, r + 4, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function drawShip(f, p) {
  const { ctx, time: t } = f;
  const col = p.color || "#54c2d1";
  ctx.save();
  ctx.translate(p.x, p.y);
  drawGlow(ctx, 0, 0, 42, col, 0.3);
  ctx.rotate(p.aim || 0);
  // Engine flames.
  ctx.globalCompositeOperation = "lighter";
  for (const sy of [-5.5, 5.5]) {
    const L = 13 + 5 * Math.sin(t * 43 + sy * 3 + p.x * 0.05);
    const g = ctx.createLinearGradient(-14, 0, -14 - L, 0);
    g.addColorStop(0, "rgba(255,255,255,0.95)");
    g.addColorStop(0.3, rgba(shade(col, 0.45), 0.85));
    g.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-13, sy - 3);
    ctx.quadraticCurveTo(-14 - L * 0.6, sy - 2.2, -14 - L, sy);
    ctx.quadraticCurveTo(-14 - L * 0.6, sy + 2.2, -13, sy + 3);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalCompositeOperation = "source-over";
  // Wings.
  ctx.beginPath();
  ctx.moveTo(7, -4);
  ctx.lineTo(-8, -18);
  ctx.lineTo(-15.5, -18);
  ctx.lineTo(-11, -6);
  ctx.lineTo(-11, 6);
  ctx.lineTo(-15.5, 18);
  ctx.lineTo(-8, 18);
  ctx.lineTo(7, 4);
  ctx.closePath();
  const wg = ctx.createLinearGradient(0, -18, 0, 18);
  wg.addColorStop(0, shade(col, -0.1));
  wg.addColorStop(0.5, shade(col, -0.55));
  wg.addColorStop(1, shade(col, -0.25));
  ctx.fillStyle = wg;
  ctx.fill();
  ctx.strokeStyle = rgba(shade(col, 0.55), 0.7);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = "#ff6262";
  ctx.fillRect(-14.5, -18.6, 3.5, 2.2);
  ctx.fillStyle = "#62ffa0";
  ctx.fillRect(-14.5, 16.4, 3.5, 2.2);
  // Engine pods and hull.
  ctx.fillStyle = "#1d2129";
  roundRect(ctx, -16.5, -8.4, 6, 5.4, 1.5);
  ctx.fill();
  roundRect(ctx, -16.5, 3, 6, 5.4, 1.5);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(23, 0);
  ctx.quadraticCurveTo(10, -8, -13, -6.6);
  ctx.lineTo(-15, 0);
  ctx.lineTo(-13, 6.6);
  ctx.quadraticCurveTo(10, 8, 23, 0);
  ctx.closePath();
  const hg = ctx.createLinearGradient(0, -7, 0, 7);
  hg.addColorStop(0, shade(col, 0.6));
  hg.addColorStop(0.45, col);
  hg.addColorStop(1, shade(col, -0.4));
  ctx.fillStyle = hg;
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.5)";
  ctx.stroke();
  // Canopy.
  ctx.beginPath();
  ctx.ellipse(6, 0, 6.8, 3.5, 0, 0, TAU);
  const cg = ctx.createLinearGradient(0, -3.5, 0, 3.5);
  cg.addColorStop(0, "#f2fdff");
  cg.addColorStop(0.4, "#7fd4ff");
  cg.addColorStop(1, "#163f5d");
  ctx.fillStyle = cg;
  ctx.fill();
  ctx.restore();
  const flash = f.flash(`ship:${p.id}`);
  if (flash > 0) drawGlow(ctx, p.x, p.y, 40, "#ffffff", flash);
}

function drawShield(ctx, p, t) {
  const r = 31;
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.globalCompositeOperation = "lighter";
  const g = ctx.createRadialGradient(0, 0, r * 0.5, 0, 0, r);
  g.addColorStop(0, "rgba(120,220,255,0)");
  g.addColorStop(0.8, "rgba(120,220,255,0.16)");
  g.addColorStop(1, "rgba(190,245,255,0.6)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = "rgba(200,248,255,0.85)";
  ctx.lineWidth = 1.8;
  ctx.lineCap = "round";
  for (let i = 0; i < 6; i++) {
    const a = t * 1.8 + (i / 6) * TAU;
    ctx.beginPath();
    ctx.arc(0, 0, r - 1, a, a + 0.55);
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(160,235,255,0.35)";
  ctx.lineWidth = 1;
  hexPath(ctx, 0, 0, r * 0.62, t * 0.7);
  ctx.stroke();
  ctx.restore();
}

function drawDrone(f, e) {
  const { ctx } = f;
  const t = f.time + (e.id || 0) * 0.71;
  drawGlow(ctx, e.x, e.y, 34, "#ff3fb4", 0.42);
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.rotate(t * 0.9);
  ctx.beginPath();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * TAU, r = i % 2 ? 9.5 : 16.5 + Math.sin(t * 4 + i) * 1.4;
    const px = Math.cos(a) * r, py = Math.sin(a) * r;
    i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
  }
  ctx.closePath();
  const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 17);
  g.addColorStop(0, "#9a3aa6");
  g.addColorStop(1, "#2b0b34");
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = "#ff6ad5";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.strokeStyle = "rgba(255,150,225,0.55)";
  ctx.beginPath();
  ctx.arc(0, 0, 7.5, 0, TAU);
  ctx.stroke();
  const pulse = 0.75 + 0.25 * Math.sin(t * 6);
  const core = ctx.createRadialGradient(0, 0, 0, 0, 0, 5.5);
  core.addColorStop(0, "#ffffff");
  core.addColorStop(0.5, "#ff9ae0");
  core.addColorStop(1, "#ff2fb0");
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(0, 0, 4.6 * pulse + 1, 0, TAU);
  ctx.fill();
  ctx.restore();
  const flash = f.flash(`enemy:${e.id}`);
  if (flash > 0) drawGlow(ctx, e.x, e.y, 30, "#ffffff", flash);
}

function drawCharger(f, e, s) {
  const { ctx } = f;
  const ang = Math.atan2(s.core.y - e.y, s.core.x - e.x);
  const t = f.time + (e.id || 0) * 0.37;
  drawGlow(ctx, e.x, e.y, 34, "#ff7a2a", 0.45);
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.rotate(ang);
  // Thruster.
  ctx.globalCompositeOperation = "lighter";
  const L = 14 + 5 * Math.sin(t * 50);
  const tg = ctx.createLinearGradient(-8, 0, -8 - L, 0);
  tg.addColorStop(0, "rgba(255,240,180,0.95)");
  tg.addColorStop(0.4, "rgba(255,140,40,0.8)");
  tg.addColorStop(1, "rgba(255,80,20,0)");
  ctx.fillStyle = tg;
  ctx.beginPath();
  ctx.moveTo(-6, -4);
  ctx.quadraticCurveTo(-8 - L * 0.6, -3, -8 - L, 0);
  ctx.quadraticCurveTo(-8 - L * 0.6, 3, -6, 4);
  ctx.closePath();
  ctx.fill();
  ctx.globalCompositeOperation = "source-over";
  // Barbed chevron body.
  ctx.beginPath();
  ctx.moveTo(19, 0);
  ctx.lineTo(-9, -15);
  ctx.lineTo(-4, -5);
  ctx.lineTo(-12, 0);
  ctx.lineTo(-4, 5);
  ctx.lineTo(-9, 15);
  ctx.closePath();
  const g = ctx.createLinearGradient(-10, -14, 14, 10);
  g.addColorStop(0, "#ffc067");
  g.addColorStop(0.5, "#e5521f");
  g.addColorStop(1, "#7a1d0e");
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = "#ffd9a0";
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.strokeStyle = "rgba(40,8,4,0.65)";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(10, -3);
  ctx.lineTo(-3, -10);
  ctx.moveTo(10, 3);
  ctx.lineTo(-3, 10);
  ctx.stroke();
  ctx.fillStyle = "#fff36b";
  ctx.beginPath();
  ctx.arc(7, 0, 3, 0, TAU);
  ctx.fill();
  ctx.restore();
  drawGlow(ctx, e.x + Math.cos(ang) * 7, e.y + Math.sin(ang) * 7, 10, "#fff36b", 0.7);
  const flash = f.flash(`enemy:${e.id}`);
  if (flash > 0) drawGlow(ctx, e.x, e.y, 30, "#ffffff", flash);
}

function drawTracers(ctx, bullets) {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";
  for (const b of bullets) {
    const tx = b.x - b.vx * 0.04, ty = b.y - b.vy * 0.04;
    ctx.strokeStyle = rgba(b.color || "#ffffff", 0.42);
    ctx.lineWidth = 6.5;
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.strokeStyle = rgba(shade(b.color || "#ffffff", 0.7), 1);
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(tx + (b.x - tx) * 0.3, ty + (b.y - ty) * 0.3);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.restore();
}

function shipIcon(ctx, x, y, size, color, alpha = 1, rot = -Math.PI / 2) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(size / 40, size / 40);
  ctx.beginPath();
  ctx.moveTo(22, 0);
  ctx.lineTo(-8, -18);
  ctx.lineTo(-14, -18);
  ctx.lineTo(-10, -6);
  ctx.lineTo(-15, 0);
  ctx.lineTo(-10, 6);
  ctx.lineTo(-14, 18);
  ctx.lineTo(-8, 18);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function hudCard(ctx, x, y, w, h, accent = "rgba(111,227,255,0.55)") {
  ctx.save();
  ctx.fillStyle = "rgba(6,12,26,0.72)";
  roundRect(ctx, x, y, w, h, 10);
  ctx.fill();
  ctx.strokeStyle = "rgba(111,227,255,0.22)";
  ctx.lineWidth = 1;
  roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 10);
  ctx.stroke();
  ctx.fillStyle = accent;
  ctx.fillRect(x + 12, y, w - 24, 2);
  ctx.restore();
}

function drawArenaHud(f, s) {
  const { ctx } = f;
  const L = 9, W = 84, cx = L + W / 2;
  // Wave.
  hudCard(ctx, L, 12, W, 128);
  caps(ctx, "WAVE", cx, 33, "#6fe3ff", 15, "center");
  bigText(ctx, String(s.wave), cx, 78, 58, "#ffffff", { depth: 3, edge: "#1d4a63" });
  caps(ctx, `OF ${s.maxWaves}`, cx, 120, "#9fb6d4", 15, "center");
  // Hostiles on screen.
  hudCard(ctx, L, 150, W, 88);
  caps(ctx, "ENEMIES", cx, 171, "#ff8fd0", 15, "center");
  drawText(ctx, String(s.enemies.length), cx, 207, { size: 32, weight: 900, color: "#ffffff", align: "center", family: FONTS.display });
  // Reactor integrity.
  const frac = clamp((s.core.hp ?? 0) / 20, 0, 1);
  const col = coreColor(frac);
  hudCard(ctx, L, 248, W, 106, rgba(col, 0.7));
  caps(ctx, "REACTOR", cx, 269, col, 15, "center");
  drawText(ctx, `${Math.round(frac * 100)}%`, cx, 302, { size: 26, weight: 900, color: "#ffffff", align: "center", family: FONTS.display });
  for (let i = 0; i < 10; i++) {
    ctx.fillStyle = i < Math.round(frac * 10) ? col : "rgba(120,140,160,0.25)";
    ctx.fillRect(L + 12 + i * 6.2, 330, 4.6, 10);
  }
  // Clock.
  hudCard(ctx, L, 364, W, 82);
  caps(ctx, "TIME", cx, 385, "#9fb6d4", 15, "center");
  drawText(ctx, formatClock((s.limit || 0) - (s.time || 0)), cx, 418, { size: 24, weight: 800, color: "#ffffff", align: "center", family: FONTS.mono });
  // Shared lives.
  hudCard(ctx, L, 456, W, 252, "rgba(255,190,90,0.6)");
  caps(ctx, "LIVES", cx, 477, "#ffc76a", 15, "center");
  const lives = Math.max(0, s.lives || 0);
  const shown = Math.min(lives, 18);
  for (let i = 0; i < shown; i++) shipIcon(ctx, L + 18 + (i % 3) * 24, 504 + Math.floor(i / 3) * 30, 18, "#ffc76a");
  if (lives > 18) drawText(ctx, `+${lives - 18}`, cx, 690, { size: 16, weight: 800, color: "#ffc76a", align: "center" });
  if (!lives) drawText(ctx, "NONE", cx, 520, { size: 16, weight: 900, color: "#ff6b6b", align: "center" });
  // Crew roster.
  const R = SCREEN_W - L - W;
  s.ships.forEach((p, i) => {
    const y = 12 + i * 90;
    const alive = p.hp > 0 && !(p.respawn > 0);
    hudCard(ctx, R, y, W, 82, rgba(p.color || "#fff", 0.85));
    drawText(ctx, p.name, R + W / 2, y + 20, { size: 15, weight: 800, color: "#ffffff", align: "center", maxWidth: W - 12 });
    drawText(ctx, connectionBadge(p), R + W / 2, y + 34, { size: 11, weight: 600, color: p.connection?.state === 'reconnecting' ? '#aab4c8' : '#d8e3ee', align: 'center', maxWidth: W - 10 });
    shipIcon(ctx, R + 20, y + 47, 22, p.color || "#fff", alive ? 1 : 0.35);
    if (alive || !(p.respawn > 0)) drawText(ctx, String(p.score || 0), R + W - 12, y + 48, { size: 22, weight: 900, color: p.color || "#fff", align: "right", family: FONTS.display });
    else drawText(ctx, `${p.respawn.toFixed(1)}s`, R + W - 12, y + 48, { size: 17, weight: 900, color: "#ffb3b3", align: "right" });
    for (let k = 0; k < 4; k++) {
      ctx.fillStyle = k < Math.max(0, p.hp) && alive ? "#7dffb0" : "rgba(140,160,180,0.3)";
      ctx.fillRect(R + 12 + k * 16, y + 70, 13, 5);
    }
  });
  const team = s.ships.reduce((a, p) => a + (p.score || 0), 0);
  hudCard(ctx, R, 636, W, 72, "rgba(255,209,102,0.7)");
  caps(ctx, "TEAM SCORE", R + W / 2, 656, "#ffd166", 15, "center");
  drawText(ctx, String(team), R + W / 2, 687, { size: 24, weight: 900, color: "#ffffff", align: "center", family: FONTS.display });
}

function drawArena(f, s) {
  const { ctx } = f;
  ctx.save();
  ctx.translate(f.shakeX, f.shakeY);
  staticLayer(f, "arena", (c) => paintSpace(c, ctx));
  drawStarLayers(f);
  ctx.save();
  ctx.translate(ARENA_X, 0);
  ctx.scale(ARENA_SCALE, ARENA_SCALE);
  f.layer("ground");
  drawCore(f, s);
  f.layer("trails");
  // Incoming blasts stay where they were marked. The area and shrinking timer
  // give players a warning before damage, including without colour vision.
  for (const strike of s.strikes || []) {
    const left = clamp(strike.left / strike.warning, 0, 1);
    ctx.save();
    ctx.fillStyle = `rgba(255,126,57,${.09 + .12 * (1 - left)})`;
    ctx.strokeStyle = "#ffb36b"; ctx.lineWidth = 2;
    ctx.setLineDash([7, 5]); ctx.beginPath(); ctx.arc(strike.x, strike.y, strike.radius, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.setLineDash([]); ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(strike.x, strike.y, strike.radius + 5, -Math.PI / 2, -Math.PI / 2 + TAU * left); ctx.stroke();
    drawText(ctx, "MOVE / SHIELD", strike.x, strike.y - strike.radius - 14, { size: 12, weight: 900, color: "#ffe5ce", align: "center", stroke: "#171526", strokeWidth: 3 });
    ctx.restore();
  }
  // Shockwaves from arena.mjs effects (kills and reactor hits). With a scene attached the
  // scene draws its own real-time shockwaves; once a round ends the effects stop ageing.
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  for (const e of f.fx || s.phase === "end" ? [] : s.effects || []) {
    const k = clamp(1 - e.life / 0.35, 0, 1);
    ctx.globalAlpha = 1 - k;
    ctx.strokeStyle = e.color || "#ffffff";
    ctx.lineWidth = 4 * (1 - k) + 1;
    ctx.beginPath();
    ctx.arc(e.x, e.y, 8 + 44 * ease.out(k), 0, TAU);
    ctx.stroke();
  }
  ctx.restore();
  for (const e of s.enemies) (e.kind === "charger" ? drawCharger : drawDrone)(f, e, s);
  drawTracers(ctx, s.bullets || []);
  s.ships.forEach((p, i) => {
    if (p.hp > 0 && !(p.respawn > 0)) {
      drawShip(f, p);
      if (p.shield) drawShield(ctx, p, f.time + i);
    } else if (p.respawn > 0 && s.lives > 0) {
      // Respawn beacon beside the reactor.
      const a = -Math.PI / 2 + (i / Math.max(1, s.ships.length)) * TAU;
      const bx = s.core.x + Math.cos(a) * 104, by = s.core.y + Math.sin(a) * 104;
      ctx.save();
      ctx.strokeStyle = rgba(p.color || "#fff", 0.35);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(bx, by, 15, 0, TAU);
      ctx.stroke();
      ctx.strokeStyle = p.color || "#fff";
      ctx.beginPath();
      ctx.arc(bx, by, 15, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(1 - p.respawn / 2, 0, 1));
      ctx.stroke();
      shipIcon(ctx, bx, by, 14, p.color || "#fff", 0.55 + 0.45 * Math.sin(f.time * 8));
      ctx.restore();
    }
  });
  f.layer("air");
  // Name tags and hull pips.
  for (const p of s.ships) {
    if (!(p.hp > 0) || p.respawn > 0) continue;
    drawText(ctx, p.name, p.x, p.y - 38, { size: 14, weight: 800, color: "#ffffff", align: "center", stroke: "rgba(4,8,18,0.9)", strokeWidth: 3.5, maxWidth: 120 });
    for (let k = 0; k < 4; k++) {
      ctx.fillStyle = k < p.hp ? p.color || "#fff" : "rgba(255,255,255,0.18)";
      ctx.fillRect(p.x - 15 + k * 8, p.y + 28, 6, 3);
    }
  }
  ctx.restore();
  ctx.restore();
  drawArenaHud(f, s);
  if (s.phase === "countdown" || (s.phase === "play" && (s.time ?? 0) < 5)) {
    const a = s.phase === "countdown" ? 1 : clamp(5 - s.time, 0, 1);
    controlHint(ctx, 640, 684, [["MOVE", "Stick"], ["SHOOT", "FIRE"], ["BLOCK", "SHIELD"]], a);
  }
  f.layer("hud");
  drawCountdown(f, s, "#6fe3ff");
  if (s.phase === "end") {
    const r = s.result || {};
    const title = r.won ? "REACTOR SAVED" : r.reason === "reactor" ? "REACTOR LOST" : r.reason === "lives" ? "CREW LOST" : "OUT OF TIME";
    const rows = scoreRows(s, [...(r.scores || [])].sort((a, b) => (b.score || 0) - (a.score || 0)), (x) => `${x.score || 0} pts`);
    drawResults(f, {
      title,
      subtitle: r.won ? `All ${s.maxWaves} waves held off` : `Game ended on wave ${s.wave} of ${s.maxWaves}`,
      accent: r.won ? "#7dffd4" : "#ff7b7b",
      rows,
      podium: true,
    });
  }
  f.layer("top");
}
RENDERERS["orbit-crew"] = drawArena;

// =======================================================================================
// MIDNIGHT TABLE: social deduction around a candle-lit table, seen from above.

const TABLE = { x: 640, y: 372, rx: 356, ry: 198 };
const SEATS = { rx: 458, ry: 262 };
const CANDLES = [
  [640, 366, 11.5],
  [604, 350, 9],
  [676, 350, 9],
  [614, 394, 8],
  [666, 394, 8],
];
const SKINS = ["#f1c9a5", "#c98f66", "#e2b089", "#8a5638", "#f5d3b5", "#a8714f", "#d9a27c", "#6e4430"];
const HAIRS = ["#2b1b14", "#6b4426", "#121016", "#9a6a33", "#d8b46c", "#3b2a20", "#7a2f22", "#1d1d24"];

export function seatPosition(i, n) {
  const a = -Math.PI / 2 + (i / Math.max(1, n)) * TAU;
  return [TABLE.x + Math.cos(a) * SEATS.rx, TABLE.y + Math.sin(a) * SEATS.ry];
}

function paintVampireRoom(c) {
  const rand = seeded(777);
  // Dark floorboards.
  c.fillStyle = "#140d0a";
  c.fillRect(-40, -40, SCREEN_W + 80, SCREEN_H + 80);
  const plankH = 46;
  for (let y = -40; y < SCREEN_H + 40; y += plankH) {
    let x = -40 - rand() * 220;
    while (x < SCREEN_W + 40) {
      const len = 200 + rand() * 280, tone = 20 + rand() * 13;
      c.fillStyle = `rgb(${(tone + 16) | 0},${tone | 0},${(tone * 0.68) | 0})`;
      c.fillRect(x, y, len - 2, plankH - 2);
      c.strokeStyle = "rgba(0,0,0,0.28)";
      c.lineWidth = 1;
      for (let g = 0; g < 4; g++) {
        const gy = y + 6 + rand() * (plankH - 12);
        c.beginPath();
        c.moveTo(x + 4, gy);
        c.bezierCurveTo(x + len * 0.3, gy + (rand() - 0.5) * 6, x + len * 0.7, gy + (rand() - 0.5) * 6, x + len - 6, gy + (rand() - 0.5) * 4);
        c.stroke();
      }
      c.fillStyle = "rgba(0,0,0,0.45)";
      c.fillRect(x + 7, y + plankH / 2 - 1, 2.2, 2.2);
      c.fillRect(x + len - 11, y + plankH / 2 - 1, 2.2, 2.2);
      x += len;
    }
  }
  // Rug.
  c.save();
  c.beginPath();
  c.ellipse(640, 380, 575, 338, 0, 0, TAU);
  const rug = c.createRadialGradient(640, 380, 120, 640, 380, 600);
  rug.addColorStop(0, "#6b1422");
  rug.addColorStop(0.7, "#4b0d18");
  rug.addColorStop(1, "#2c070e");
  c.fillStyle = rug;
  c.fill();
  c.clip();
  c.globalAlpha = 0.16;
  c.fillStyle = "#d9a85c";
  for (let y = 40; y < 720; y += 34) {
    for (let x = 60 + ((y / 34) % 2) * 17; x < 1240; x += 34) {
      c.beginPath();
      c.moveTo(x, y - 6);
      c.lineTo(x + 5, y);
      c.lineTo(x, y + 6);
      c.lineTo(x - 5, y);
      c.closePath();
      c.fill();
    }
  }
  c.restore();
  c.strokeStyle = "rgba(217,168,92,0.55)";
  c.lineWidth = 3;
  c.beginPath();
  c.ellipse(640, 380, 548, 312, 0, 0, TAU);
  c.stroke();
  c.lineWidth = 1.2;
  c.beginPath();
  c.ellipse(640, 380, 536, 300, 0, 0, TAU);
  c.stroke();
  // Table shadow, top and grain.
  for (const [d, a] of [[30, 0.18], [20, 0.25], [12, 0.3]]) {
    c.fillStyle = `rgba(0,0,0,${a})`;
    c.beginPath();
    c.ellipse(TABLE.x + 10, TABLE.y + 18, TABLE.rx + d, TABLE.ry + d * 0.7, 0, 0, TAU);
    c.fill();
  }
  c.save();
  c.beginPath();
  c.ellipse(TABLE.x, TABLE.y, TABLE.rx, TABLE.ry, 0, 0, TAU);
  const wood = c.createRadialGradient(TABLE.x - 60, TABLE.y - 50, 40, TABLE.x, TABLE.y, TABLE.rx);
  wood.addColorStop(0, "#6e4127");
  wood.addColorStop(0.6, "#4f2c18");
  wood.addColorStop(1, "#32190d");
  c.fillStyle = wood;
  c.fill();
  c.clip();
  const noise = valueNoise(5);
  for (let i = 0; i < 150; i++) {
    const y0 = TABLE.y - TABLE.ry + (i / 150) * TABLE.ry * 2;
    c.strokeStyle = rand() < 0.5 ? `rgba(20,8,2,${0.1 + rand() * 0.14})` : `rgba(160,100,60,${0.05 + rand() * 0.06})`;
    c.lineWidth = 0.6 + rand() * 1.4;
    c.beginPath();
    for (let x = TABLE.x - TABLE.rx; x <= TABLE.x + TABLE.rx; x += 16) {
      const y = y0 + (noise(x * 0.004, i * 0.3) - 0.5) * 22;
      x === TABLE.x - TABLE.rx ? c.moveTo(x, y) : c.lineTo(x, y);
    }
    c.stroke();
  }
  // Board seams.
  c.strokeStyle = "rgba(15,6,2,0.55)";
  c.lineWidth = 1.5;
  for (const dy of [-132, -66, 0, 66, 132]) {
    c.beginPath();
    c.moveTo(TABLE.x - TABLE.rx, TABLE.y + dy + 33);
    c.lineTo(TABLE.x + TABLE.rx, TABLE.y + dy + 33);
    c.stroke();
  }
  // Knots.
  for (let k = 0; k < 4; k++) {
    const kx = TABLE.x - 250 + rand() * 500, ky = TABLE.y - 140 + rand() * 280;
    for (let r = 2; r < 12; r += 3) {
      c.strokeStyle = `rgba(25,10,3,${0.35 - r * 0.02})`;
      c.beginPath();
      c.ellipse(kx, ky, r * 1.8, r * 0.8, 0, 0, TAU);
      c.stroke();
    }
  }
  c.restore();
  // Rim bevel.
  const rim = c.createLinearGradient(TABLE.x - TABLE.rx, TABLE.y - TABLE.ry, TABLE.x + TABLE.rx, TABLE.y + TABLE.ry);
  rim.addColorStop(0, "#a3693e");
  rim.addColorStop(0.5, "#5a321b");
  rim.addColorStop(1, "#24110a");
  c.strokeStyle = rim;
  c.lineWidth = 11;
  c.beginPath();
  c.ellipse(TABLE.x, TABLE.y, TABLE.rx - 5, TABLE.ry - 5, 0, 0, TAU);
  c.stroke();
  c.strokeStyle = "rgba(255,210,150,0.18)";
  c.lineWidth = 1.2;
  c.beginPath();
  c.ellipse(TABLE.x, TABLE.y, TABLE.rx - 12, TABLE.ry - 12, 0, 0, TAU);
  c.stroke();
  // Brass charger plate under the candles, and candle bodies.
  const brass = c.createRadialGradient(625, 355, 6, 640, 372, 64);
  brass.addColorStop(0, "#e7c27a");
  brass.addColorStop(0.7, "#9b7232");
  brass.addColorStop(1, "#5b3e14");
  c.fillStyle = "rgba(0,0,0,0.35)";
  c.beginPath();
  c.ellipse(646, 380, 66, 56, 0, 0, TAU);
  c.fill();
  c.fillStyle = brass;
  c.beginPath();
  c.ellipse(640, 372, 64, 54, 0, 0, TAU);
  c.fill();
  c.strokeStyle = "rgba(255,230,170,0.45)";
  c.lineWidth = 1.5;
  c.beginPath();
  c.ellipse(640, 372, 56, 46, 0, 0, TAU);
  c.stroke();
  for (const [x, y, r] of CANDLES) {
    c.fillStyle = "rgba(0,0,0,0.35)";
    c.beginPath();
    c.arc(x + 3, y + 4, r + 2, 0, TAU);
    c.fill();
    const wax = c.createRadialGradient(x - r * 0.3, y - r * 0.3, 1, x, y, r);
    wax.addColorStop(0, "#fff6df");
    wax.addColorStop(0.7, "#ecdcb6");
    wax.addColorStop(1, "#bfa77d");
    c.fillStyle = wax;
    c.beginPath();
    c.arc(x, y, r, 0, TAU);
    c.fill();
    for (let k = 0; k < 3; k++) {
      const a = rand() * TAU;
      c.beginPath();
      c.ellipse(x + Math.cos(a) * r, y + Math.sin(a) * r, 2.6, 3.6, a, 0, TAU);
      c.fill();
    }
    c.fillStyle = "rgba(120,80,40,0.35)";
    c.beginPath();
    c.arc(x, y, r * 0.45, 0, TAU);
    c.fill();
  }
  // Props: wine goblet, a fan of face-down cards, a dagger.
  c.save();
  c.translate(392, 300);
  c.fillStyle = "rgba(0,0,0,0.35)";
  c.beginPath();
  c.arc(4, 5, 18, 0, TAU);
  c.fill();
  c.fillStyle = "#c9a45c";
  c.beginPath();
  c.arc(0, 0, 17, 0, TAU);
  c.fill();
  c.fillStyle = "#4a0710";
  c.beginPath();
  c.arc(0, 0, 12.5, 0, TAU);
  c.fill();
  c.fillStyle = "rgba(255,180,180,0.35)";
  c.beginPath();
  c.ellipse(-4, -4, 5, 2.5, -0.6, 0, TAU);
  c.fill();
  c.restore();
  for (let k = 0; k < 3; k++) {
    c.save();
    c.translate(888 + k * 9, 420 - k * 4);
    c.rotate(-0.3 + k * 0.22);
    c.fillStyle = "rgba(0,0,0,0.35)";
    c.fillRect(-18, -24, 40, 54);
    c.fillStyle = "#6a1020";
    roundRect(c, -20, -27, 40, 54, 4);
    c.fill();
    c.strokeStyle = "#d4aa5c";
    c.lineWidth = 1.2;
    roundRect(c, -16, -23, 32, 46, 3);
    c.stroke();
    c.beginPath();
    c.arc(0, 0, 6, 0.6, TAU - 0.6);
    c.stroke();
    c.restore();
  }
}

/** Illustrated portrait medallion: brass bezel, player-colour backdrop and a bust whose
 *  hair/hat varies by seat. Rendered once per colour/variant into a sprite. */
function paintPortrait(c, R, color, variant) {
  const cx = R + 6, cy = R + 6;
  c.fillStyle = "rgba(0,0,0,0.45)";
  c.beginPath();
  c.arc(cx + 3, cy + 5, R + 1, 0, TAU);
  c.fill();
  const bezel = c.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
  bezel.addColorStop(0, "#f6dc98");
  bezel.addColorStop(0.45, "#a77a35");
  bezel.addColorStop(1, "#4d3212");
  c.fillStyle = bezel;
  c.beginPath();
  c.arc(cx, cy, R, 0, TAU);
  c.fill();
  c.save();
  c.beginPath();
  c.arc(cx, cy, R - 5, 0, TAU);
  c.clip();
  const back = c.createRadialGradient(cx - R * 0.2, cy - R * 0.5, 2, cx, cy, R * 1.1);
  back.addColorStop(0, shade(color, 0.25));
  back.addColorStop(0.6, shade(color, -0.25));
  back.addColorStop(1, shade(color, -0.7));
  c.fillStyle = back;
  c.fillRect(cx - R, cy - R, R * 2, R * 2);
  const skin = SKINS[variant % SKINS.length], hair = HAIRS[(variant * 3) % HAIRS.length];
  const s = R / 44;
  c.translate(cx, cy + 6 * s);
  c.scale(s, s);
  // Shoulders and cloak with a collar in the player's colour.
  c.fillStyle = "#1b1220";
  c.beginPath();
  c.moveTo(-40, 44);
  c.bezierCurveTo(-36, 18, -20, 12, 0, 12);
  c.bezierCurveTo(20, 12, 36, 18, 40, 44);
  c.closePath();
  c.fill();
  c.fillStyle = shade(color, -0.15);
  c.beginPath();
  c.moveTo(-17, 13);
  c.lineTo(0, 30);
  c.lineTo(17, 13);
  c.lineTo(10, 11);
  c.lineTo(0, 20);
  c.lineTo(-10, 11);
  c.closePath();
  c.fill();
  // Neck and head.
  c.fillStyle = shade(skin, -0.18);
  c.fillRect(-6, 0, 12, 14);
  if (variant % 8 === 2) {
    // Hood behind the head.
    c.fillStyle = shade(color, -0.55);
    c.beginPath();
    c.ellipse(0, -10, 21, 25, 0, 0, TAU);
    c.fill();
  }
  if (variant % 8 === 1 || variant % 8 === 6) {
    // Long hair behind the head.
    c.fillStyle = hair;
    c.beginPath();
    c.ellipse(0, -2, 17, 24, 0, 0, TAU);
    c.fill();
  }
  const face = c.createRadialGradient(-5, -14, 2, 0, -8, 18);
  face.addColorStop(0, shade(skin, 0.25));
  face.addColorStop(0.7, skin);
  face.addColorStop(1, shade(skin, -0.3));
  c.fillStyle = face;
  c.beginPath();
  c.ellipse(0, -9, 12.5, 15, 0, 0, TAU);
  c.fill();
  // Hair and hats.
  c.fillStyle = hair;
  switch (variant % 8) {
    case 0: // top hat
      c.fillStyle = "#121014";
      c.fillRect(-17, -24, 34, 4.5);
      c.fillRect(-10.5, -46, 21, 23);
      c.fillStyle = shade(color, 0.1);
      c.fillRect(-10.5, -29, 21, 4);
      break;
    case 1: // long hair with a fringe
    case 6:
      c.beginPath();
      c.ellipse(0, -19, 13.5, 8, 0, Math.PI, TAU);
      c.fill();
      c.beginPath();
      c.ellipse(-4, -18, 10, 5, -0.4, 0, TAU);
      c.fill();
      break;
    case 2: // hood rim
      c.strokeStyle = shade(color, -0.3);
      c.lineWidth = 5;
      c.beginPath();
      c.ellipse(0, -10, 17, 21, 0, Math.PI * 1.05, Math.PI * 1.95);
      c.stroke();
      break;
    case 3: // bun
      c.beginPath();
      c.ellipse(0, -18, 13.5, 8, 0, Math.PI, TAU);
      c.fill();
      c.beginPath();
      c.arc(0, -29, 7, 0, TAU);
      c.fill();
      c.fillStyle = "#f2d27a";
      c.beginPath();
      c.arc(-12, -5, 1.8, 0, TAU);
      c.arc(12, -5, 1.8, 0, TAU);
      c.fill();
      break;
    case 4: // flat cap and beard
      c.beginPath();
      c.ellipse(0, -9 + 13, 11, 7, 0, 0, Math.PI);
      c.fill();
      c.fillStyle = shade(color, -0.45);
      c.beginPath();
      c.ellipse(0, -21, 15, 7, 0, Math.PI, TAU);
      c.fill();
      c.fillRect(-15, -22, 26, 3.5);
      c.fillRect(-2, -21, 18, 3);
      break;
    case 5: // curls
      for (let k = 0; k < 9; k++) {
        const a = Math.PI + (k / 8) * Math.PI;
        c.beginPath();
        c.arc(Math.cos(a) * 12.5, -12 + Math.sin(a) * 12, 5.2, 0, TAU);
        c.fill();
      }
      break;
    case 7: // bald, moustache and monocle
      c.beginPath();
      c.ellipse(0, -3, 7, 2.2, 0, 0, TAU);
      c.fill();
      c.strokeStyle = "#e8c66a";
      c.lineWidth = 1.2;
      c.beginPath();
      c.arc(5, -10, 4.2, 0, TAU);
      c.stroke();
      break;
  }
  // Eyes catch the candlelight.
  c.fillStyle = "#1a1010";
  c.beginPath();
  c.ellipse(-4.6, -10, 1.7, 2.1, 0, 0, TAU);
  c.ellipse(4.6, -10, 1.7, 2.1, 0, 0, TAU);
  c.fill();
  c.fillStyle = "rgba(255,240,210,0.9)";
  c.fillRect(-4.2, -11, 0.9, 0.9);
  c.fillRect(5, -11, 0.9, 0.9);
  c.restore();
  // Inner vignette and rim light.
  const vig = c.createRadialGradient(cx, cy, R * 0.55, cx, cy, R - 4);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, "rgba(0,0,0,0.45)");
  c.fillStyle = vig;
  c.beginPath();
  c.arc(cx, cy, R - 5, 0, TAU);
  c.fill();
  c.strokeStyle = "rgba(255,236,190,0.65)";
  c.lineWidth = 1.5;
  c.beginPath();
  c.arc(cx, cy, R - 1.5, Math.PI * 1.05, Math.PI * 1.6);
  c.stroke();
}

function portraitSprite(f, color, variant, alive) {
  const R = 44, size = R * 2 + 14;
  const key = `portrait:${color}:${variant}`;
  const base = spriteLayer(f, key, size, size, (c) => paintPortrait(c, R, color, variant));
  if (alive || !base) return base;
  return spriteLayer(f, key + ":out", size, size, (c) => {
    c.drawImage(base, 0, 0, size, size);
    c.globalCompositeOperation = "saturation";
    c.fillStyle = "#808080";
    c.fillRect(0, 0, size, size);
    c.globalCompositeOperation = "multiply";
    c.fillStyle = "#77737e";
    c.fillRect(0, 0, size, size);
    c.globalCompositeOperation = "destination-in";
    c.drawImage(base, 0, 0, size, size);
  });
}

const ROLE_STYLE = {
  vampire: { label: "VAMPIRE", color: "#c0172f" },
  seer: { label: "SEER", color: "#7b4bc4" },
  villager: { label: "VILLAGER", color: "#3f8a4f" },
};

function roleIcon(ctx, role, x, y, s, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  if (role === "vampire") {
    // Bat.
    ctx.beginPath();
    ctx.moveTo(0, -3);
    ctx.quadraticCurveTo(-6, -9, -16, -6);
    ctx.quadraticCurveTo(-13, -2, -14, 3);
    ctx.quadraticCurveTo(-10, 0, -8, 4);
    ctx.quadraticCurveTo(-5, 1, -3, 5);
    ctx.lineTo(0, 2);
    ctx.lineTo(3, 5);
    ctx.quadraticCurveTo(5, 1, 8, 4);
    ctx.quadraticCurveTo(10, 0, 14, 3);
    ctx.quadraticCurveTo(13, -2, 16, -6);
    ctx.quadraticCurveTo(6, -9, 0, -3);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-2.5, -4);
    ctx.lineTo(-1.5, -8);
    ctx.lineTo(0, -5);
    ctx.lineTo(1.5, -8);
    ctx.lineTo(2.5, -4);
    ctx.fill();
  } else if (role === "seer") {
    // Eye.
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-14, 0);
    ctx.quadraticCurveTo(0, -11, 14, 0);
    ctx.quadraticCurveTo(0, 11, -14, 0);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 4.5, 0, TAU);
    ctx.fill();
  } else {
    // House.
    ctx.beginPath();
    ctx.moveTo(-11, -1);
    ctx.lineTo(0, -11);
    ctx.lineTo(11, -1);
    ctx.lineTo(8, -1);
    ctx.lineTo(8, 10);
    ctx.lineTo(-8, 10);
    ctx.lineTo(-8, -1);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#f1e6cc";
    ctx.fillRect(-2.5, 3, 5, 7);
  }
  ctx.restore();
}

/** Role card on the table; flip 0 shows the back, 1 the face. */
function drawRoleCard(ctx, x, y, role, flip, tilt) {
  const w = 88, h = 100;
  const sx = Math.abs(Math.cos(flip * Math.PI));
  const lift = Math.sin(flip * Math.PI) * 0.12;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.fillStyle = "rgba(0,0,0,0.45)";
  roundRect(ctx, -w / 2 + 4 + lift * 30, -h / 2 + 6 + lift * 30, w, h, 6);
  ctx.fill();
  ctx.scale(Math.max(0.03, sx) * (1 + lift), 1 + lift);
  if (flip < 0.5) {
    ctx.fillStyle = "#5c0f1d";
    roundRect(ctx, -w / 2, -h / 2, w, h, 6);
    ctx.fill();
    ctx.strokeStyle = "#d4aa5c";
    ctx.lineWidth = 1.5;
    roundRect(ctx, -w / 2 + 4, -h / 2 + 4, w - 8, h - 8, 4);
    ctx.stroke();
    ctx.fillStyle = "#d4aa5c";
    ctx.beginPath();
    ctx.arc(0, 0, 15, 0.5, TAU - 0.5);
    ctx.arc(6, 0, 12, TAU - 0.7, 0.7, true);
    ctx.fill();
  } else {
    const st = ROLE_STYLE[role] || ROLE_STYLE.villager;
    ctx.fillStyle = "#f3e8cf";
    roundRect(ctx, -w / 2, -h / 2, w, h, 6);
    ctx.fill();
    ctx.fillStyle = st.color;
    roundRect(ctx, -w / 2, -h / 2, w, 18, 6);
    ctx.fill();
    ctx.fillRect(-w / 2, -h / 2 + 9, w, 9);
    ctx.strokeStyle = rgba(st.color, 0.6);
    ctx.lineWidth = 1.5;
    roundRect(ctx, -w / 2 + 4, -h / 2 + 4, w - 8, h - 8, 4);
    ctx.stroke();
    roleIcon(ctx, role, 0, -4, 1.6, st.color);
    drawText(ctx, st.label, 0, h / 2 - 16, { size: 14, weight: 900, color: st.color, align: "center", family: FONTS.ui, maxWidth: w - 6 });
  }
  ctx.restore();
}

function nightAmount(f, s) {
  const k = ease.inOut(clamp(f.phaseAge / 1.6, 0, 1));
  if (s.phase === "night") return f.prevPhase === "night" || f.phaseAge === Infinity ? 1 : k;
  if (f.prevPhase === "night") return 1 - k;
  return 0;
}

function phaseIcon(ctx, phase, x, y, t) {
  ctx.save();
  ctx.translate(x, y);
  if (phase === "night") {
    drawGlow(ctx, 0, 0, 34, "#9fb8ff", 0.45);
    ctx.fillStyle = "#e9f0ff";
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#151a2c";
    ctx.beginPath();
    ctx.arc(6, -4, 12, 0, TAU);
    ctx.fill();
  } else if (phase === "vote") {
    ctx.fillStyle = "#c9a45c";
    roundRect(ctx, -14, -4, 28, 16, 3);
    ctx.fill();
    ctx.fillStyle = "#2a1a10";
    ctx.fillRect(-8, -2, 16, 2.5);
    ctx.fillStyle = "#f3e8cf";
    ctx.save();
    ctx.translate(0, -8 + Math.sin(t * 3) * 2);
    ctx.rotate(-0.1);
    ctx.fillRect(-6, -9, 12, 12);
    ctx.restore();
  } else if (phase === "end") {
    drawGlow(ctx, 0, 0, 30, "#ff5a6a", 0.4);
    roleIcon(ctx, "vampire", 0, 0, 1.1, "#ff6b7a");
  } else {
    drawGlow(ctx, 0, 0, 34, "#ffb347", 0.5);
    ctx.fillStyle = "#ffd27a";
    ctx.beginPath();
    ctx.arc(0, 0, 9, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = "#ffd27a";
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + t * 0.3;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 13, Math.sin(a) * 13);
      ctx.lineTo(Math.cos(a) * 17, Math.sin(a) * 17);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function brassPanel(ctx, x, y, w, h) {
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 5;
  ctx.fillStyle = "rgba(18,10,14,0.88)";
  roundRect(ctx, x, y, w, h, 12);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = "rgba(212,170,92,0.75)";
  ctx.lineWidth = 1.5;
  roundRect(ctx, x + 3.5, y + 3.5, w - 7, h - 7, 9);
  ctx.stroke();
}

function drawVampire(f, s) {
  const { ctx, time: t } = f;
  const n = s.players.length;
  const alive = new Set(s.alive || []);
  ctx.save();
  ctx.translate(f.shakeX, f.shakeY);
  staticLayer(f, "vampire", (c) => paintVampireRoom(c));
  f.layer("ground");
  // Lighting: candle pool, night tint and moonlight.
  const night = nightAmount(f, s);
  const flick = 1 + 0.045 * Math.sin(t * 7.3) + 0.03 * Math.sin(t * 17.9 + 1.3) + 0.02 * Math.sin(t * 31.7 + 0.4);
  const R = lerp(620, 420, night) * flick;
  let g = ctx.createRadialGradient(640, 372, R * 0.1, 640, 372, R * 1.4);
  g.addColorStop(0, "rgba(10,4,10,0)");
  g.addColorStop(0.45, `rgba(10,4,10,${lerp(0.12, 0.4, night)})`);
  g.addColorStop(1, `rgba(4,2,8,${lerp(0.7, 0.9, night)})`);
  ctx.fillStyle = g;
  ctx.fillRect(-30, -30, SCREEN_W + 60, SCREEN_H + 60);
  if (night > 0) {
    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = rgba("#4c5aa8", 0.6 * night);
    ctx.fillRect(-30, -30, SCREEN_W + 60, SCREEN_H + 60);
    ctx.globalCompositeOperation = "screen";
    const shaft = ctx.createLinearGradient(1180, 0, 760, 720);
    shaft.addColorStop(0, `rgba(170,195,255,${0.2 * night})`);
    shaft.addColorStop(1, "rgba(170,195,255,0)");
    ctx.fillStyle = shaft;
    ctx.beginPath();
    ctx.moveTo(1050, -30);
    ctx.lineTo(1310, -30);
    ctx.lineTo(960, 760);
    ctx.lineTo(560, 760);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    drawGlow(ctx, 1240, 30, 330, "#8fb0ff", 0.22 * night);
  }
  if (s.phase === "vote") drawGlow(ctx, 640, 372, 520, "#ff2a3c", 0.06 + 0.02 * Math.sin(t * 2));
  // Candle flames.
  for (const [x, y, r] of CANDLES) {
    const k = 1 + 0.12 * Math.sin(t * 13 + x) + 0.08 * Math.sin(t * 29 + y);
    drawGlow(ctx, x, y - 2, 46 * k, "#ff9d3c", 0.45 * lerp(1, 0.7, night));
    drawGlow(ctx, x, y - 2, 14 * k, "#fff1c4", 0.9);
    ctx.fillStyle = "#fffbe8";
    ctx.beginPath();
    ctx.ellipse(x + Math.sin(t * 9 + x) * 0.8, y - 1, r * 0.22, r * 0.36 * k, 0, 0, TAU);
    ctx.fill();
  }
  drawGlow(ctx, 640, 372, 260 * flick, "#ff9a40", lerp(0.2, 0.12, night));

  // Table-centre text: phase, subtitle, ballots and the narrator's last lines.
  const title = { day: s.round > 1 ? `DAY ${s.round}` : "WHO DO YOU TRUST?", night: "NIGHT FALLS", vote: "CAST YOUR VOTE", end: "GAME OVER" }[s.phase] || "";
  const sub = {
    day: "Talk it over. Then decide.",
    night: "Make your night choice on your phone",
    vote: `${s.voted || 0} of ${alive.size} votes sent`,
  }[s.phase];
  if (s.phase !== "end") {
    // The scene announces each phase with a banner first; the table title settles in after it.
    const titleAlpha = f.phaseAge === Infinity ? 1 : clamp((f.phaseAge - 1.45) / 0.35, 0, 1);
    drawText(ctx, title, 640, 234, { size: 34, weight: 700, color: "#f3d39a", align: "center", family: FONTS.serif, spacing: 3, alpha: titleAlpha, shadow: { color: "rgba(0,0,0,0.8)", blur: 10, y: 2 } });
    if (sub) drawText(ctx, sub, 640, 270, { alpha: titleAlpha, size: 18, weight: 600, color: "#e2cdb9", align: "center", spacing: 0.5, shadow: { color: "rgba(0,0,0,0.8)", blur: 6 } });
    if (s.phase === "vote") {
      const total = alive.size, w = 26, gap = 9, x0 = 640 - (total * (w + gap) - gap) / 2;
      for (let i = 0; i < total; i++) {
        const x = x0 + i * (w + gap), filled = i < (s.voted || 0);
        ctx.save();
        ctx.translate(x + w / 2, 312);
        ctx.rotate(((i % 3) - 1) * 0.05);
        if (filled) {
          ctx.fillStyle = "#f1e4c6";
          roundRect(ctx, -w / 2, -17, w, 34, 3);
          ctx.fill();
          ctx.fillStyle = "#a3162b";
          ctx.beginPath();
          ctx.arc(0, 5, 6, 0, TAU);
          ctx.fill();
          ctx.strokeStyle = "rgba(60,30,10,0.35)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(-8, -9);
          ctx.lineTo(8, -9);
          ctx.moveTo(-8, -4);
          ctx.lineTo(5, -4);
          ctx.stroke();
        } else {
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = "rgba(241,228,198,0.45)";
          ctx.lineWidth = 1.5;
          roundRect(ctx, -w / 2, -17, w, 34, 3);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.restore();
      }
    }
    // Lines said by someone ("Name: ...") show as the speech caption below; the centre keeps
    // the table's own narration.
    const lines = (s.log || []).filter((l) => !(s.players || []).some((p) => l.startsWith(p.name + ": "))).slice(-2);
    lines.forEach((line, i) => {
      drawText(ctx, line, 640, 452 + i * 27, {
        size: 17,
        weight: 400,
        italic: true,
        color: i === lines.length - 1 ? "#f0dcc0" : "#b39d8c",
        align: "center",
        family: FONTS.serif,
        maxWidth: 560,
        shadow: { color: "rgba(0,0,0,0.85)", blur: 6 },
      });
    });
  }

  // Seats.
  const roles = s.revealed || s.result?.roles || null;
  s.players.forEach((p, i) => {
    const [x, y] = seatPosition(i, n);
    const isAlive = alive.has(p.id);
    const sprite = portraitSprite(f, p.color || "#888", i, isAlive);
    if (isAlive) drawGlow(ctx, x, y, 70, p.color || "#888", 0.16 + 0.06 * Math.sin(t * 2 + i));
    if (sprite) ctx.drawImage(sprite, x - 51, y - 51, 102, 102);
    if (!isAlive) {
      // Two red-brown slashes, drawn in when the player falls.
      const k = clamp(f.since(`out:${p.id}`) / 0.5, 0, 1);
      ctx.save();
      ctx.lineCap = "round";
      ctx.strokeStyle = "rgba(150,16,32,0.9)";
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(x - 26, y - 26);
      ctx.lineTo(x - 26 + 52 * Math.min(1, k * 2), y - 26 + 52 * Math.min(1, k * 2));
      if (k > 0.5) {
        ctx.moveTo(x + 26, y - 26);
        ctx.lineTo(x + 26 - 52 * (k - 0.5) * 2, y - 26 + 52 * (k - 0.5) * 2);
      }
      ctx.stroke();
      ctx.restore();
    }
    if (night > 0.01) {
      ctx.fillStyle = `rgba(6,8,22,${0.28 * night})`;
      ctx.beginPath();
      ctx.arc(x, y, 45, 0, TAU);
      ctx.fill();
    }
    // Brass name plaque.
    const pw = 128, ph = 26, py = y + 46;
    const plaque = ctx.createLinearGradient(0, py, 0, py + ph);
    plaque.addColorStop(0, isAlive ? "#e9c77d" : "#7d756c");
    plaque.addColorStop(1, isAlive ? "#93682b" : "#4e4842");
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    roundRect(ctx, x - pw / 2 + 2, py + 3, pw, ph, 5);
    ctx.fill();
    ctx.fillStyle = plaque;
    roundRect(ctx, x - pw / 2, py, pw, ph, 5);
    ctx.fill();
    drawText(ctx, p.name, x, py + ph / 2 + 1, { size: 16, weight: 700, color: isAlive ? "#2a1606" : "#2b2725", align: "center", family: FONTS.serif, maxWidth: pw - 14 });
    if (roles) {
      const flip = clamp((f.phaseAge - 0.9 - i * 0.32) / 0.45, 0, 1);
      // The role card turns face-up over the player's portrait; the plaque stays visible.
      drawRoleCard(ctx, x, y - 4, roles[p.id], flip, ((i % 3) - 1) * 0.05);
    }
  });
  f.layer("air");
  ctx.restore();

  // HUD: phase card and timer.
  brassPanel(ctx, 22, 18, 286, 78);
  phaseIcon(ctx, s.phase, 62, 57, t);
  const phaseName = { day: `DAY ${s.round}`, night: `NIGHT ${s.round}`, vote: "THE VOTE", end: "FINAL REVEAL" }[s.phase] || "";
  drawText(ctx, phaseName, 98, 45, { size: 24, weight: 700, color: "#f3d39a", family: FONTS.serif, maxWidth: 196 });
  drawText(ctx, `${alive.size} of ${n} still at the table`, 98, 73, { size: 15, weight: 600, color: "#d6c2b0", maxWidth: 196 });
  if (s.phase !== "end") {
    const left = Math.max(0, Math.ceil(s.timer ?? 0));
    const urgent = left <= 5;
    brassPanel(ctx, SCREEN_W - 190, 18, 168, 78);
    // Hourglass.
    ctx.save();
    ctx.translate(SCREEN_W - 152, 57);
    ctx.fillStyle = "#d4aa5c";
    ctx.fillRect(-12, -22, 24, 3);
    ctx.fillRect(-12, 19, 24, 3);
    ctx.strokeStyle = "rgba(240,220,180,0.8)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-9, -19);
    ctx.lineTo(9, -19);
    ctx.lineTo(1.5, 0);
    ctx.lineTo(9, 19);
    ctx.lineTo(-9, 19);
    ctx.lineTo(-1.5, 0);
    ctx.closePath();
    ctx.stroke();
    const total = s.phase === "night" ? s.nightSeconds : s.phase === "vote" ? s.voteSeconds : s.daySeconds;
    const k = clamp((s.timer ?? 0) / (total || 1), 0, 1);
    ctx.fillStyle = "#e8c06a";
    ctx.beginPath();
    ctx.moveTo(-8 * k, -18 + 17 * (1 - k));
    ctx.lineTo(8 * k, -18 + 17 * (1 - k));
    ctx.lineTo(0, -1);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-8 * (1 - k) - 1, 18);
    ctx.lineTo(8 * (1 - k) + 1, 18);
    ctx.lineTo(0, 18 - 15 * (1 - k));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    drawText(ctx, String(left), SCREEN_W - 76, 50, {
      size: 36,
      weight: 900,
      color: urgent ? "#ff6b6b" : "#ffffff",
      align: "center",
      family: FONTS.display,
      alpha: urgent ? 0.7 + 0.3 * Math.sin(t * 10) : 1,
    });
    caps(ctx, "SEC", SCREEN_W - 76, 79, "#d6c2b0", 14, "center");
  }
  // A line someone says out loud ("Name: ...") floats as a bubble over their seat.
  const said = (s.log || []).at(-1) || "";
  const speaker = s.players.findIndex((p) => said.startsWith(p.name + ": "));
  if (speaker >= 0 && s.phase !== "end") {
    const [sx, sy] = seatPosition(speaker, n);
    const who = s.players[speaker], text = said.slice(who.name.length + 2);
    const nameW = textWidth(ctx, who.name, 16, 900), textW = textWidth(ctx, `“${text}”`, 18, 600, FONTS.serif) * 1.06;
    const bw = Math.min(1180, 84 + nameW + textW), bx = 640 - bw / 2, by = SCREEN_H - 74;
    ctx.save();
    ctx.strokeStyle = rgba(who.color || "#f0dcc0", 0.55);
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.moveTo(clamp(sx, bx + 24, bx + bw - 24), by);
    ctx.lineTo(sx, sy + 34);
    ctx.stroke();
    ctx.restore();
    glassPanel(ctx, bx, by, bw, 56, { fill: "rgba(20,12,18,0.94)", stroke: rgba(who.color || "#f0dcc0", 0.6), r: 16 });
    ctx.fillStyle = who.color || "#f0dcc0";
    ctx.beginPath();
    ctx.arc(bx + 26, by + 28, 8, 0, TAU);
    ctx.fill();
    drawText(ctx, who.name, bx + 44, by + 28, { size: 16, weight: 900, color: who.color || "#f0dcc0" });
    drawText(ctx, `“${text}”`, bx + 54 + nameW, by + 29, { size: 18, weight: 600, italic: true, color: "#f6e7cf", family: FONTS.serif, maxWidth: bw - 70 - nameW });
  }
  f.layer("hud");
  if (s.phase === "end") {
    const village = s.result?.winner === "village";
    const accent = village ? "#f3d39a" : "#ff5a6a";
    const p = ease.out(clamp(f.phaseAge / 0.6, 0, 1));
    ctx.save();
    ctx.globalAlpha = p;
    const ribbon = ctx.createLinearGradient(0, 288, 0, 462);
    ribbon.addColorStop(0, "rgba(12,4,8,0)");
    ribbon.addColorStop(0.22, "rgba(12,4,8,0.86)");
    ribbon.addColorStop(0.78, "rgba(12,4,8,0.86)");
    ribbon.addColorStop(1, "rgba(12,4,8,0)");
    ctx.fillStyle = ribbon;
    ctx.fillRect(290, 288, 700, 174);
    drawGlow(ctx, 640, 360, 300, accent, 0.18);
    const sc = lerp(1.3, 1, ease.back(clamp(f.phaseAge / 0.55, 0, 1)));
    ctx.translate(640, 340);
    ctx.scale(sc, sc);
    bigText(ctx, village ? "THE VILLAGE WINS" : "THE VAMPIRES WIN", 0, 0, 54, accent, { family: FONTS.serif, weight: 700, edge: village ? "#5b3d12" : "#4a0710" });
    ctx.restore();
    const reason = village ? "The vampire has been found." : s.result?.reason === "survived" ? "The vampire outlasted five nights." : "The vampires now rule the table.";
    drawText(ctx, reason, 640, 392, { size: 20, weight: 400, italic: true, color: "#ead8c0", align: "center", family: FONTS.serif, alpha: p });
    drawText(ctx, "Press START on your phone to play again.", 640, 428, { size: 15, weight: 600, color: "#b9a99f", align: "center", alpha: clamp((f.phaseAge - 2) / 0.6, 0, 1) || (f.phaseAge === Infinity ? 1 : 0) });
  }
  f.layer("top");
}
RENDERERS["midnight-table"] = drawVampire;

// =======================================================================================
// INK HEIST: shared drawing helper (also used by the phone controller).

/**
 * Draws drawing-game strokes into a rect. strokes: [{color, width, points: [[x, y], ...]}]
 * with x/y in 0..1 of the rect; width is relative to a 700 px wide canvas. Lines are
 * smoothed through segment midpoints.
 */
export function drawStrokes(ctx, strokes, x, y, w, h) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const stroke of strokes || []) {
    const pts = stroke?.points;
    if (!Array.isArray(pts) || !pts.length) continue;
    ctx.strokeStyle = stroke.color || "#292d37";
    ctx.lineWidth = ((stroke.width || 4) * w) / 700;
    ctx.beginPath();
    const X = (p) => x + p[0] * w, Y = (p) => y + p[1] * h;
    ctx.moveTo(X(pts[0]), Y(pts[0]));
    if (pts.length === 1) ctx.lineTo(X(pts[0]) + 0.1, Y(pts[0]) + 0.1);
    else if (pts.length === 2) ctx.lineTo(X(pts[1]), Y(pts[1]));
    else {
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (X(pts[i]) + X(pts[i + 1])) / 2, my = (Y(pts[i]) + Y(pts[i + 1])) / 2;
        ctx.quadraticCurveTo(X(pts[i]), Y(pts[i]), mx, my);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(X(last), Y(last));
    }
    ctx.stroke();
  }
  ctx.restore();
}

// Ink Heist screen: the sketch on a desk under a lamp, loot, a fountain-pen ink gauge.
const PAPER = { x: 265, y: 104, w: 750, h: 500 };

function paintInkDesk(c, like) {
  const rand = seeded(313);
  // Walnut desk planks.
  c.fillStyle = "#1f140d";
  c.fillRect(-40, -40, SCREEN_W + 80, SCREEN_H + 80);
  for (let x = -40, i = 0; x < SCREEN_W + 40; x += 128, i++) {
    const tone = 30 + rand() * 12;
    c.fillStyle = `rgb(${(tone + 14) | 0},${(tone * 0.66) | 0},${(tone * 0.42) | 0})`;
    c.fillRect(x, -40, 126, SCREEN_H + 80);
    c.strokeStyle = "rgba(0,0,0,0.22)";
    for (let k = 0; k < 9; k++) {
      const gx = x + 8 + rand() * 110;
      c.lineWidth = 0.6 + rand();
      c.beginPath();
      c.moveTo(gx, -40);
      c.bezierCurveTo(gx + (rand() - 0.5) * 20, 200, gx + (rand() - 0.5) * 20, 500, gx + (rand() - 0.5) * 12, SCREEN_H + 40);
      c.stroke();
    }
  }
  // Leather desk mat with stitching.
  c.fillStyle = "rgba(0,0,0,0.4)";
  roundRect(c, 196, 74, 896, 604, 20);
  c.fill();
  const mat = c.createLinearGradient(0, 64, 0, 680);
  mat.addColorStop(0, "#22463a");
  mat.addColorStop(1, "#163127");
  c.fillStyle = mat;
  roundRect(c, 190, 66, 900, 606, 20);
  c.fill();
  c.setLineDash([6, 5]);
  c.strokeStyle = "rgba(226,196,130,0.45)";
  c.lineWidth = 1.4;
  roundRect(c, 202, 78, 876, 582, 14);
  c.stroke();
  c.setLineDash([]);
  // Museum floor plan peeking out from under the sketch.
  c.save();
  c.translate(650, 360);
  c.rotate(-0.055);
  c.fillStyle = "rgba(0,0,0,0.35)";
  c.fillRect(-424, -276, 860, 560);
  c.fillStyle = "#1f4f8a";
  c.fillRect(-430, -282, 860, 560);
  c.strokeStyle = "rgba(255,255,255,0.08)";
  c.lineWidth = 1;
  for (let gx = -430; gx <= 430; gx += 20) {
    c.beginPath();
    c.moveTo(gx, -282);
    c.lineTo(gx, 278);
    c.stroke();
  }
  for (let gy = -282; gy <= 278; gy += 20) {
    c.beginPath();
    c.moveTo(-430, gy);
    c.lineTo(430, gy);
    c.stroke();
  }
  c.strokeStyle = "rgba(235,245,255,0.6)";
  c.lineWidth = 2;
  c.strokeRect(-410, -262, 820, 520);
  for (const [x, y, w, h] of [[-410, -262, 240, 180], [-170, -262, 300, 120], [250, -262, 160, 260], [-410, 120, 200, 138], [180, 140, 230, 118]]) c.strokeRect(x, y, w, h);
  c.fillStyle = "rgba(235,245,255,0.5)";
  for (const [x, y] of [[-290, -172], [-20, -202], [330, -132], [-310, 189], [295, 199]]) {
    c.beginPath();
    c.arc(x, y, 6, 0, TAU);
    c.fill();
  }
  c.restore();
  // The sketch paper: shadow, sheet, fibres, faint dot grid, tape.
  c.fillStyle = "rgba(0,0,0,0.45)";
  c.fillRect(PAPER.x + 8, PAPER.y + 10, PAPER.w, PAPER.h);
  const paper = c.createRadialGradient(640, 300, 80, 640, 354, 560);
  paper.addColorStop(0, "#fbf4e2");
  paper.addColorStop(1, "#e7dcc0");
  c.fillStyle = paper;
  c.fillRect(PAPER.x, PAPER.y, PAPER.w, PAPER.h);
  speckle(c, rand, 2600, PAPER.x, PAPER.y, PAPER.w, PAPER.h, ["rgba(150,130,90,0.12)", "rgba(255,255,255,0.4)"], 0.6, 1.6);
  c.fillStyle = "rgba(90,120,170,0.16)";
  for (let gx = PAPER.x + 25; gx < PAPER.x + PAPER.w; gx += 25)
    for (let gy = PAPER.y + 25; gy < PAPER.y + PAPER.h; gy += 25) c.fillRect(gx - 0.7, gy - 0.7, 1.4, 1.4);
  for (const [x, y, rot] of [[PAPER.x + 6, PAPER.y + 4, -0.7], [PAPER.x + PAPER.w - 6, PAPER.y + 4, 0.7], [PAPER.x + 8, PAPER.y + PAPER.h - 4, 0.7], [PAPER.x + PAPER.w - 8, PAPER.y + PAPER.h - 4, -0.7]]) {
    c.save();
    c.translate(x, y);
    c.rotate(rot);
    c.fillStyle = "rgba(236,222,170,0.75)";
    c.fillRect(-30, -10, 60, 20);
    c.fillStyle = "rgba(255,255,255,0.2)";
    c.fillRect(-30, -10, 60, 4);
    c.restore();
  }
  // Polaroid of the "target", clipped over the corner.
  c.save();
  c.translate(1046, 136);
  c.rotate(0.13);
  c.fillStyle = "rgba(0,0,0,0.45)";
  c.fillRect(-52, -58, 112, 130);
  c.fillStyle = "#f4f1ea";
  c.fillRect(-56, -64, 112, 130);
  c.fillStyle = "#1c2430";
  c.fillRect(-48, -56, 96, 92);
  drawGlow(c, 0, -12, 40, "#f2c14e", 0.4);
  c.fillStyle = "#e7b94a";
  c.beginPath();
  c.moveTo(-14, 18);
  c.quadraticCurveTo(-20, -6, -8, -16);
  c.lineTo(-8, -24);
  c.lineTo(8, -24);
  c.lineTo(8, -16);
  c.quadraticCurveTo(20, -6, 14, 18);
  c.closePath();
  c.fill();
  c.strokeStyle = "#c4302b";
  c.lineWidth = 2.5;
  c.beginPath();
  c.ellipse(0, -6, 34, 40, 0.1, 0, TAU);
  c.stroke();
  c.restore();
  // Lamp light pool and a vignette.
  c.save();
  c.globalCompositeOperation = "screen";
  const lamp = c.createRadialGradient(620, 280, 40, 640, 330, 640);
  lamp.addColorStop(0, "rgba(255,214,150,0.32)");
  lamp.addColorStop(1, "rgba(255,214,150,0)");
  c.fillStyle = lamp;
  c.fillRect(-40, -40, SCREEN_W + 80, SCREEN_H + 80);
  c.restore();
  const vig = c.createRadialGradient(640, 340, 380, 640, 360, 900);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, "rgba(0,0,0,0.6)");
  c.fillStyle = vig;
  c.fillRect(-40, -40, SCREEN_W + 80, SCREEN_H + 80);
}

/** Museum loot silhouettes: gem, crown, vase, idol, painting, coin. */
function drawLoot(ctx, kind, x, y, s, secured, t) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s / 40, s / 40);
  const g = ctx.createLinearGradient(0, -20, 0, 20);
  g.addColorStop(0, "#fff1b8");
  g.addColorStop(0.45, "#f2c14e");
  g.addColorStop(1, "#a06a12");
  ctx.fillStyle = secured ? g : "rgba(255,255,255,0.08)";
  ctx.strokeStyle = secured ? "#6b4308" : "rgba(255,255,255,0.35)";
  ctx.lineWidth = 1.6;
  if (!secured) ctx.setLineDash([3, 3]);
  ctx.beginPath();
  switch (kind % 6) {
    case 0: // gem
      ctx.moveTo(-16, -6);
      ctx.lineTo(-8, -15);
      ctx.lineTo(8, -15);
      ctx.lineTo(16, -6);
      ctx.lineTo(0, 17);
      ctx.closePath();
      break;
    case 1: // crown
      ctx.moveTo(-17, 12);
      ctx.lineTo(-17, -10);
      ctx.lineTo(-8, 0);
      ctx.lineTo(0, -15);
      ctx.lineTo(8, 0);
      ctx.lineTo(17, -10);
      ctx.lineTo(17, 12);
      ctx.closePath();
      break;
    case 2: // vase
      ctx.moveTo(-6, -17);
      ctx.lineTo(6, -17);
      ctx.lineTo(5, -11);
      ctx.bezierCurveTo(18, -6, 16, 12, 7, 17);
      ctx.lineTo(-7, 17);
      ctx.bezierCurveTo(-16, 12, -18, -6, -5, -11);
      ctx.closePath();
      break;
    case 3: // idol
      ctx.arc(0, -10, 7, 0, TAU);
      ctx.moveTo(-9, -2);
      ctx.lineTo(9, -2);
      ctx.lineTo(11, 17);
      ctx.lineTo(-11, 17);
      ctx.closePath();
      break;
    case 4: // painting
      ctx.rect(-17, -13, 34, 26);
      break;
    default: // coin
      ctx.arc(0, 0, 15, 0, TAU);
  }
  ctx.fill();
  ctx.stroke();
  ctx.setLineDash([]);
  if (secured) {
    ctx.strokeStyle = "rgba(107,67,8,0.55)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    if (kind % 6 === 0) {
      ctx.moveTo(-16, -6);
      ctx.lineTo(16, -6);
      ctx.moveTo(-8, -15);
      ctx.lineTo(0, 17);
      ctx.lineTo(8, -15);
    } else if (kind % 6 === 4) {
      ctx.rect(-12, -8, 24, 16);
    } else if (kind % 6 === 5) {
      ctx.arc(0, 0, 10, 0, TAU);
    } else if (kind % 6 === 1) {
      ctx.arc(0, 4, 3, 0, TAU);
    }
    ctx.stroke();
    const tw = 0.5 + 0.5 * Math.sin(t * 3 + kind);
    ctx.fillStyle = `rgba(255,255,255,${0.5 + 0.5 * tw})`;
    ctx.beginPath();
    ctx.moveTo(10, -16);
    ctx.lineTo(11.5, -12.5);
    ctx.lineTo(15, -11);
    ctx.lineTo(11.5, -9.5);
    ctx.lineTo(10, -6);
    ctx.lineTo(8.5, -9.5);
    ctx.lineTo(5, -11);
    ctx.lineTo(8.5, -12.5);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function penIcon(ctx, x, y, s, color = "#f2c14e") {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-0.8);
  ctx.scale(s / 20, s / 20);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-3, -10);
  ctx.lineTo(3, -10);
  ctx.lineTo(3, 4);
  ctx.lineTo(0, 11);
  ctx.lineTo(-3, 4);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function checkIcon(ctx, x, y, r, color = "#4cd38a") {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = "#0f2a1b";
  ctx.lineWidth = r * 0.28;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x - r * 0.45, y + r * 0.02);
  ctx.lineTo(x - r * 0.1, y + r * 0.38);
  ctx.lineTo(x + r * 0.5, y - r * 0.35);
  ctx.stroke();
}

/** Vertical fountain pen whose barrel window shows the remaining ink. */
function drawPenGauge(f, s) {
  const { ctx, time: t } = f;
  const k = clamp((s.ink ?? 0) / 600, 0, 1);
  const low = (s.ink ?? 0) < 100 && s.phase === "play";
  const x = 1150;
  caps(ctx, "INK", x, 110, low ? "#ff7b6b" : "#e8d7b0", 16, "center");
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 14;
  ctx.shadowOffsetX = 6;
  ctx.shadowOffsetY = 8;
  // Cap.
  const cap = ctx.createLinearGradient(x - 18, 0, x + 18, 0);
  cap.addColorStop(0, "#0c0d12");
  cap.addColorStop(0.35, "#3b3f4c");
  cap.addColorStop(1, "#08090c");
  ctx.fillStyle = cap;
  roundRect(ctx, x - 18, 128, 36, 108, 16);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = "#d9b45a";
  roundRect(ctx, x + 10, 140, 5, 70, 2.5);
  ctx.fill();
  ctx.fillRect(x - 18, 222, 36, 6);
  // Barrel with an ink window.
  const barrel = ctx.createLinearGradient(x - 16, 0, x + 16, 0);
  barrel.addColorStop(0, "#14151b");
  barrel.addColorStop(0.4, "#4a4f5d");
  barrel.addColorStop(1, "#101116");
  ctx.fillStyle = barrel;
  roundRect(ctx, x - 16, 230, 32, 262, 12);
  ctx.fill();
  const wx = x - 9, wy = 244, ww = 18, wh = 232;
  ctx.fillStyle = "rgba(225,235,245,0.12)";
  roundRect(ctx, wx, wy, ww, wh, 8);
  ctx.fill();
  const fill = wh * k;
  if (fill > 0) {
    const inkCol = low ? (Math.sin(t * 8) > 0 ? "#e5483a" : "#8f1f18") : "#2448a8";
    const ink = ctx.createLinearGradient(wx, 0, wx + ww, 0);
    ink.addColorStop(0, shade(inkCol, -0.35));
    ink.addColorStop(0.45, shade(inkCol, 0.25));
    ink.addColorStop(1, shade(inkCol, -0.45));
    ctx.save();
    roundRect(ctx, wx, wy, ww, wh, 8);
    ctx.clip();
    ctx.fillStyle = ink;
    ctx.fillRect(wx, wy + wh - fill, ww, fill);
    ctx.fillStyle = "rgba(255,255,255,0.45)";
    ctx.fillRect(wx, wy + wh - fill, ww, 1.6);
    ctx.restore();
  }
  ctx.fillStyle = "rgba(255,255,255,0.28)";
  ctx.fillRect(wx + 3, wy + 6, 2.5, wh - 12);
  ctx.strokeStyle = "rgba(255,255,255,0.18)";
  ctx.lineWidth = 1;
  for (let i = 1; i < 6; i++) {
    const ly = wy + (wh * i) / 6;
    ctx.beginPath();
    ctx.moveTo(wx + ww - 6, ly);
    ctx.lineTo(wx + ww, ly);
    ctx.stroke();
  }
  // Grip, gold ring and nib.
  ctx.fillStyle = "#d9b45a";
  ctx.fillRect(x - 15, 488, 30, 6);
  ctx.fillStyle = "#121318";
  roundRect(ctx, x - 13, 494, 26, 36, 8);
  ctx.fill();
  const nib = ctx.createLinearGradient(x - 13, 0, x + 13, 0);
  nib.addColorStop(0, "#9c7424");
  nib.addColorStop(0.45, "#ffe6a0");
  nib.addColorStop(1, "#8a6216");
  ctx.fillStyle = nib;
  ctx.beginPath();
  ctx.moveTo(x - 12, 528);
  ctx.quadraticCurveTo(x - 11, 566, x, 598);
  ctx.quadraticCurveTo(x + 11, 566, x + 12, 528);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "#4d3608";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(x, 552);
  ctx.lineTo(x, 596);
  ctx.stroke();
  ctx.fillStyle = "#4d3608";
  ctx.beginPath();
  ctx.arc(x, 550, 2.6, 0, TAU);
  ctx.fill();
  drawText(ctx, `${Math.round(k * 100)}%`, x, 624, { size: 18, weight: 900, color: low ? "#ff7b6b" : "#ffffff", align: "center", family: FONTS.display });
}

function drawDrawing(f, s) {
  const { ctx, time: t } = f;
  ctx.save();
  ctx.translate(f.shakeX, f.shakeY);
  staticLayer(f, "ink", (c) => paintInkDesk(c, ctx));
  f.layer("ground");
  // Ink with a faint bleed pass under the crisp line.
  ctx.save();
  ctx.globalAlpha = 0.18;
  drawStrokes(
    ctx,
    (s.canvas || []).map((k) => ({ ...k, width: (k.width || 4) * 1.9 })),
    PAPER.x,
    PAPER.y,
    PAPER.w,
    PAPER.h,
  );
  ctx.restore();
  drawStrokes(ctx, s.canvas, PAPER.x, PAPER.y, PAPER.w, PAPER.h);
  // Pen nib at the newest point while the artist is drawing.
  const last = s.canvas?.at(-1)?.points?.at(-1);
  const sinceStroke = f.since("stroke");
  if (last && s.phase === "play" && sinceStroke < 1.2) {
    const px = PAPER.x + last[0] * PAPER.w, py = PAPER.y + last[1] * PAPER.h;
    ctx.save();
    ctx.globalAlpha = clamp(1.2 - sinceStroke, 0, 1);
    drawGlow(ctx, px, py, 18, "#7fb0ff", 0.5);
    ctx.translate(px, py);
    ctx.rotate(0.6);
    ctx.fillStyle = "#e9c46a";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-5, -16);
    ctx.lineTo(5, -16);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#1a1c22";
    ctx.fillRect(-5, -38, 10, 22);
    ctx.restore();
  }
  // Reveal stamp.
  if (s.phase === "reveal") {
    const cracked = (s.guessed || []).length > 0;
    const k = f.phaseAge === Infinity ? 1 : clamp(f.phaseAge / 0.22, 0, 1);
    ctx.save();
    ctx.translate(PAPER.x + PAPER.w - 170, PAPER.y + 92);
    ctx.rotate(-0.16);
    const sc = lerp(2.4, 1, ease.out(k));
    ctx.scale(sc, sc);
    ctx.globalAlpha = 0.25 + 0.65 * k;
    const col = cracked ? "#1f8a4c" : "#c4302b";
    ctx.strokeStyle = col;
    ctx.lineWidth = 5;
    roundRect(ctx, -132, -38, 264, 76, 8);
    ctx.stroke();
    ctx.lineWidth = 2;
    roundRect(ctx, -124, -30, 248, 60, 5);
    ctx.stroke();
    drawText(ctx, cracked ? "GUESSED" : "NOT GUESSED", 0, 3, { size: 44, weight: 900, color: col, align: "center", family: FONTS.display, spacing: 3 });
    ctx.restore();
  }
  f.layer("air");
  ctx.restore();

  // Top strip: case-file tab, the crew, a stopwatch.
  glassPanel(ctx, 24, 16, 214, 70, { fill: "rgba(28,20,12,0.86)", stroke: "rgba(242,193,78,0.4)", accent: "#f2c14e" });
  caps(ctx, "INK HEIST", 42, 36, "#d9b675", 14);
  drawText(ctx, `ROUND ${s.round} / ${s.rounds}`, 42, 64, { size: 24, weight: 900, color: "#ffffff", family: FONTS.display });
  const players = s.players || [];
  const cw = Math.min(170, (740 - (players.length - 1) * 8) / Math.max(1, players.length));
  const total = players.length * cw + (players.length - 1) * 8;
  players.forEach((p, i) => {
    const x = 640 - total / 2 + i * (cw + 8), y = 26;
    const isArtist = p.id === s.artist, got = (s.guessed || []).includes(p.id);
    const pop = got ? clamp(f.since(`guess:${p.id}`) / 0.35, 0, 1) : 1;
    ctx.save();
    ctx.translate(x + cw / 2, y + 25);
    const sc = got ? 1 + 0.15 * Math.sin(pop * Math.PI) : 1;
    ctx.scale(sc, sc);
    ctx.fillStyle = got ? "rgba(20,60,38,0.92)" : "rgba(18,14,10,0.84)";
    roundRect(ctx, -cw / 2, -25, cw, 50, 10);
    ctx.fill();
    ctx.strokeStyle = got ? "#4cd38a" : isArtist ? "#f2c14e" : "rgba(255,255,255,0.14)";
    ctx.lineWidth = got || isArtist ? 2 : 1;
    roundRect(ctx, -cw / 2 + 0.5, -24.5, cw - 1, 49, 10);
    ctx.stroke();
    ctx.fillStyle = p.color || "#ccc";
    roundRect(ctx, -cw / 2 + 6, -17, 5, 34, 2.5);
    ctx.fill();
    drawText(ctx, p.name, -cw / 2 + 18, -7, { size: 16, weight: 800, color: "#ffffff", maxWidth: cw - 46 });
    drawText(ctx, `${p.score || 0} pts`, -cw / 2 + 18, 12, { size: 14, weight: 700, color: "#d8cba9" });
    if (isArtist) penIcon(ctx, cw / 2 - 16, 0, 18);
    else if (got) checkIcon(ctx, cw / 2 - 16, 0, 9);
    ctx.restore();
  });
  // Stopwatch.
  const left = Math.max(0, s.timer ?? 0);
  const frac = clamp(left / (s.phase === "reveal" ? 4 : s.roundSeconds || 50), 0, 1);
  const urgent = s.phase === "play" && left <= 10;
  const sx = 1170, sy = 52;
  ctx.fillStyle = "#c9ced6";
  ctx.fillRect(sx - 5, sy - 46, 10, 8);
  ctx.beginPath();
  ctx.arc(sx, sy, 38, 0, TAU);
  const bez = ctx.createLinearGradient(sx - 38, sy - 38, sx + 38, sy + 38);
  bez.addColorStop(0, "#f4f6f8");
  bez.addColorStop(1, "#6d7480");
  ctx.fillStyle = bez;
  ctx.fill();
  ctx.fillStyle = "#f6f1e4";
  ctx.beginPath();
  ctx.arc(sx, sy, 32, 0, TAU);
  ctx.fill();
  ctx.fillStyle = urgent ? "rgba(229,72,58,0.85)" : "rgba(242,180,60,0.85)";
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.arc(sx, sy, 30, -Math.PI / 2, -Math.PI / 2 + TAU * frac);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#f6f1e4";
  ctx.beginPath();
  ctx.arc(sx, sy, 19, 0, TAU);
  ctx.fill();
  drawText(ctx, String(Math.ceil(left)), sx, sy + 1, { size: 20, weight: 900, color: urgent ? "#c4302b" : "#2a2218", align: "center", family: FONTS.display, alpha: urgent ? 0.7 + 0.3 * Math.sin(t * 10) : 1 });

  // Left column: loot to steal this game.
  glassPanel(ctx, 30, 112, 200, 64 + s.goal * 74, { fill: "rgba(22,16,10,0.82)", stroke: "rgba(242,193,78,0.35)" });
  caps(ctx, "GUESSED", 50, 137, "#d9b675", 16);
  drawText(ctx, `${s.artifacts} / ${s.goal}`, 210, 137, { size: 18, weight: 900, color: "#f2c14e", align: "right" });
  for (let i = 0; i < s.goal; i++) {
    const y = 176 + i * 74, secured = i < s.artifacts;
    const pop = secured && i === s.artifacts - 1 ? clamp(f.since("loot") / 0.6, 0, 1) : 1;
    ctx.fillStyle = secured ? "rgba(242,193,78,0.12)" : "rgba(255,255,255,0.04)";
    roundRect(ctx, 44, y - 30, 172, 62, 10);
    ctx.fill();
    if (secured) drawGlow(ctx, 82, y, 40 * (1 + (1 - pop)), "#f2c14e", 0.35 + (1 - pop) * 0.6);
    drawLoot(ctx, i, 82, y, 40 * (1 + 0.3 * Math.sin(pop * Math.PI)), secured, t);
    drawText(ctx, secured ? "GUESSED" : "STILL NEEDED", 114, y, { size: 15, weight: 800, color: secured ? "#f2c14e" : "rgba(255,255,255,0.45)", spacing: 0.8 });
  }
  drawPenGauge(f, s);

  // Bottom strip: who is drawing, and the letter tiles.
  const artist = players.find((p) => p.id === s.artist);
  glassPanel(ctx, 30, 630, 208, 74, { fill: "rgba(245,238,222,0.95)", stroke: "rgba(0,0,0,0.2)", r: 10 });
  ctx.fillStyle = artist?.color || "#888";
  roundRect(ctx, 30, 630, 208, 14, 10);
  ctx.fill();
  ctx.fillRect(30, 638, 208, 6);
  caps(ctx, "DRAWING", 44, 658, "#6b5a40", 14);
  drawText(ctx, artist?.name || "—", 44, 683, { size: 22, weight: 900, color: "#1d1a16", maxWidth: 150, family: FONTS.display });
  penIcon(ctx, 214, 680, 22, "#3a3026");
  const letters = s.phase === "reveal" && s.answer ? String(s.answer).toUpperCase() : null;
  const n = s.letters || (letters ? letters.length : 0);
  const tw = 42, gap = 8, x0 = 640 - (n * (tw + gap) - gap) / 2;
  for (let i = 0; i < n; i++) {
    const x = x0 + i * (tw + gap), y = 638;
    const flip = letters ? (f.phaseAge === Infinity ? 1 : clamp((f.phaseAge - 0.3 - i * 0.08) / 0.18, 0, 1)) : 0;
    const sx = Math.abs(Math.cos(flip * Math.PI));
    ctx.save();
    ctx.translate(x + tw / 2, y + 26);
    ctx.scale(Math.max(0.04, sx), 1);
    ctx.fillStyle = "rgba(0,0,0,0.4)";
    roundRect(ctx, -tw / 2 + 2, -24, tw, 52, 7);
    ctx.fill();
    const showFace = flip >= 0.5;
    ctx.fillStyle = showFace ? "#f6e3a8" : "#efe6d1";
    roundRect(ctx, -tw / 2, -26, tw, 52, 7);
    ctx.fill();
    ctx.fillStyle = "rgba(0,0,0,0.12)";
    ctx.fillRect(-tw / 2 + 4, 20, tw - 8, 3);
    if (showFace) drawText(ctx, letters[i], 0, 1, { size: 30, weight: 900, color: "#2a1d0c", align: "center", family: FONTS.display });
    else {
      ctx.fillStyle = "#9b8b6c";
      ctx.fillRect(-11, 10, 22, 3);
    }
    ctx.restore();
  }
  const hint = s.phase === "reveal" ? (s.round >= s.rounds ? "Final round" : "Next round soon") : "Guess on your phone";
  drawText(ctx, hint.toUpperCase(), 1150, 676, { size: 15, weight: 800, color: "#e8d7b0", align: "center", spacing: 0.8, maxWidth: 220 });
  drawInkChatter(f, s);
  f.layer("hud");
  if (s.phase === "end") {
    const r = s.result || {};
    const rows = scoreRows(s, [...(r.scores || [])].sort((a, b) => (b.score || 0) - (a.score || 0)), (x) => `${x.score || 0} pts`);
    drawResults(f, {
      title: r.won ? "YOU DID IT!" : "GAME OVER",
      subtitle: `${r.artifacts ?? s.artifacts} of ${r.goal ?? s.goal} drawings guessed`,
      accent: r.won ? "#f2c14e" : "#ff7b6b",
      rows,
      podium: true,
      dim: 0.84,
    });
  }
  f.layer("top");
}
RENDERERS["ink-heist"] = drawDrawing;

function drawInkChatter(f, s) {
  const { ctx } = f;
  const list = (s.chatter || []).slice(-3);
  if (!list.length || s.phase === "end") return;
  // The left column under the loot board; each bubble points at the paper.
  list.forEach((c, i) => {
    const x = 24, w = PAPER.x - x - 20, y = 418 + i * 68;
    const color = c.ok ? "#4c9a75" : "#e7604e";
    glassPanel(ctx, x, y, w, 58, { fill: "rgba(250,244,230,0.96)", stroke: rgba(color, 0.6), r: 14, shadow: true });
    ctx.fillStyle = "rgba(250,244,230,0.96)";
    ctx.beginPath();
    ctx.moveTo(x + w, y + 20);
    ctx.lineTo(x + w + 12, y + 29);
    ctx.lineTo(x + w, y + 38);
    ctx.fill();
    drawText(ctx, c.name, x + 14, y + 17, { size: 13, weight: 900, color: "#6b5b45" });
    drawText(ctx, c.ok ? `${c.text}! ✓` : `${c.text}?`, x + 14, y + 40, { size: 20, weight: 900, color, maxWidth: w - 24, family: FONTS.display });
  });
}

// =======================================================================================
// SIGNAL VAULT: crack a bank vault door together.

const VAULT = { x: 640, y: 392, r: 258 };
const DIAL_W = 84, DIAL_H = 108, DIAL_GAP = 108;

function rivet(c, x, y, r = 3.4) {
  c.fillStyle = "rgba(0,0,0,0.45)";
  c.beginPath();
  c.arc(x + 0.8, y + 1.2, r, 0, TAU);
  c.fill();
  const g = c.createRadialGradient(x - r * 0.4, y - r * 0.4, 0.3, x, y, r);
  g.addColorStop(0, "#ffffff");
  g.addColorStop(0.4, "#b9c3cd");
  g.addColorStop(1, "#4a545e");
  c.fillStyle = g;
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  c.fill();
}

function chrome(c, x0, y0, x1, y1) {
  const g = c.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, "#f4f7fa");
  g.addColorStop(0.3, "#a3aeb9");
  g.addColorStop(0.55, "#5d6874");
  g.addColorStop(0.75, "#c3ccd5");
  g.addColorStop(1, "#424b55");
  return g;
}

function paintVaultWall(c) {
  // Steel wall panels.
  const wall = c.createLinearGradient(0, 0, 0, SCREEN_H);
  wall.addColorStop(0, "#2d3640");
  wall.addColorStop(1, "#171c22");
  c.fillStyle = wall;
  c.fillRect(-40, -40, SCREEN_W + 80, SCREEN_H + 80);
  for (let x = -40; x < SCREEN_W + 40; x += 160) {
    for (let y = -40; y < SCREEN_H + 40; y += 120) {
      c.fillStyle = "rgba(255,255,255,0.025)";
      c.fillRect(x + 3, y + 3, 154, 114);
      c.strokeStyle = "rgba(0,0,0,0.45)";
      c.lineWidth = 2;
      c.strokeRect(x + 1, y + 1, 158, 118);
      c.strokeStyle = "rgba(255,255,255,0.06)";
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(x + 3, y + 117);
      c.lineTo(x + 3, y + 3);
      c.lineTo(x + 157, y + 3);
      c.stroke();
      for (const [rx, ry] of [[12, 12], [148, 12], [12, 108], [148, 108]]) rivet(c, x + rx, y + ry, 2.6);
    }
  }
  // Hazard stripe along the floor.
  c.save();
  c.beginPath();
  c.rect(-40, 700, SCREEN_W + 80, 60);
  c.clip();
  c.fillStyle = "#1b1d20";
  c.fillRect(-40, 700, SCREEN_W + 80, 60);
  for (let x = -60; x < SCREEN_W + 60; x += 36) {
    c.fillStyle = "#e0b532";
    c.beginPath();
    c.moveTo(x, 760);
    c.lineTo(x + 18, 760);
    c.lineTo(x + 48, 700);
    c.lineTo(x + 30, 700);
    c.closePath();
    c.fill();
  }
  c.restore();
  // Door frame: a recessed square with a circular seat for the door.
  c.fillStyle = "rgba(0,0,0,0.5)";
  roundRect(c, VAULT.x - 300 + 8, VAULT.y - 298 + 10, 600, 596, 34);
  c.fill();
  c.fillStyle = chrome(c, VAULT.x - 300, VAULT.y - 300, VAULT.x + 300, VAULT.y + 300);
  roundRect(c, VAULT.x - 300, VAULT.y - 298, 600, 596, 34);
  c.fill();
  c.fillStyle = "#39434e";
  roundRect(c, VAULT.x - 286, VAULT.y - 284, 572, 568, 26);
  c.fill();
  for (let i = 0; i < 4; i++) {
    const [cx, cy] = [[-260, -258], [260, -258], [-260, 258], [260, 258]][i];
    rivet(c, VAULT.x + cx, VAULT.y + cy, 5);
  }
  // Vault interior behind the door (revealed when it swings open).
  c.fillStyle = "#07090b";
  c.beginPath();
  c.arc(VAULT.x, VAULT.y, VAULT.r + 8, 0, TAU);
  c.fill();
  c.save();
  c.beginPath();
  c.arc(VAULT.x, VAULT.y, VAULT.r + 4, 0, TAU);
  c.clip();
  const depth = c.createRadialGradient(VAULT.x, VAULT.y, 20, VAULT.x, VAULT.y, VAULT.r);
  depth.addColorStop(0, "#3a2c12");
  depth.addColorStop(0.7, "#120e07");
  depth.addColorStop(1, "#050403");
  c.fillStyle = depth;
  c.fillRect(VAULT.x - VAULT.r, VAULT.y - VAULT.r, VAULT.r * 2, VAULT.r * 2);
  for (const sy of [-90, 10, 110]) {
    c.fillStyle = "#2a2116";
    c.fillRect(VAULT.x - 200, VAULT.y + sy + 34, 400, 8);
    for (let k = 0; k < 7; k++) {
      const bx = VAULT.x - 170 + k * 52, by = VAULT.y + sy;
      const gold = c.createLinearGradient(0, by, 0, by + 34);
      gold.addColorStop(0, "#fff0a8");
      gold.addColorStop(0.5, "#e8b53a");
      gold.addColorStop(1, "#8a5e10");
      c.fillStyle = gold;
      c.beginPath();
      c.moveTo(bx - 20, by + 34);
      c.lineTo(bx - 14, by + 8);
      c.lineTo(bx + 14, by + 8);
      c.lineTo(bx + 20, by + 34);
      c.closePath();
      c.fill();
    }
  }
  c.restore();
  // Hinges on the right.
  for (const dy of [-150, 150]) {
    c.fillStyle = "rgba(0,0,0,0.45)";
    roundRect(c, VAULT.x + VAULT.r - 18 + 6, VAULT.y + dy - 38 + 8, 52, 76, 10);
    c.fill();
    c.fillStyle = chrome(c, VAULT.x + VAULT.r - 18, VAULT.y + dy - 38, VAULT.x + VAULT.r + 34, VAULT.y + dy + 38);
    roundRect(c, VAULT.x + VAULT.r - 18, VAULT.y + dy - 38, 52, 76, 10);
    c.fill();
    c.fillStyle = "#2a323b";
    c.fillRect(VAULT.x + VAULT.r + 4, VAULT.y + dy - 38, 6, 76);
  }
  // Timer housing and alarm beacon bases.
  c.fillStyle = "rgba(0,0,0,0.5)";
  roundRect(c, 520 + 6, 14 + 8, 240, 72, 12);
  c.fill();
  c.fillStyle = chrome(c, 520, 14, 760, 86);
  roundRect(c, 520, 14, 240, 72, 12);
  c.fill();
  c.fillStyle = "#0b0d0f";
  roundRect(c, 530, 22, 220, 56, 8);
  c.fill();
  for (const bx of [86, SCREEN_W - 86]) {
    c.fillStyle = "rgba(0,0,0,0.5)";
    roundRect(c, bx - 44 + 5, 74 + 6, 88, 22, 6);
    c.fill();
    c.fillStyle = chrome(c, bx - 44, 74, bx + 44, 96);
    roundRect(c, bx - 44, 74, 88, 22, 6);
    c.fill();
  }
}

/** The door face as a sprite (centre at r + 4, r + 4). */
function paintVaultDoor(c, goal) {
  const R = VAULT.r, o = R + 4;
  c.translate(o, o);
  c.fillStyle = chrome(c, -R, -R, R, R);
  c.beginPath();
  c.arc(0, 0, R, 0, TAU);
  c.fill();
  c.fillStyle = "#262d35";
  c.beginPath();
  c.arc(0, 0, R - 15, 0, TAU);
  c.fill();
  const face = c.createRadialGradient(-80, -100, 20, 0, 0, R);
  face.addColorStop(0, "#7d8893");
  face.addColorStop(0.6, "#56616c");
  face.addColorStop(1, "#3a434d");
  c.fillStyle = face;
  c.beginPath();
  c.arc(0, 0, R - 19, 0, TAU);
  c.fill();
  // Spun-metal rings.
  for (let r = 24; r < R - 22; r += 3) {
    c.strokeStyle = r % 6 ? "rgba(255,255,255,0.03)" : "rgba(0,0,0,0.05)";
    c.lineWidth = 1;
    c.beginPath();
    c.arc(0, 0, r, 0, TAU);
    c.stroke();
  }
  for (let i = 0; i < 30; i++) {
    const a = (i / 30) * TAU;
    rivet(c, Math.cos(a) * (R - 7.5), Math.sin(a) * (R - 7.5), 3.4);
  }
  // Locking bolt housings.
  for (let i = 0; i < 8; i++) {
    c.save();
    c.rotate(Math.PI / 8 + (i / 8) * TAU);
    c.fillStyle = "rgba(0,0,0,0.35)";
    roundRect(c, R - 64, -11, 40, 24, 5);
    c.fill();
    c.fillStyle = chrome(c, R - 66, -12, R - 26, 12);
    roundRect(c, R - 66, -12, 40, 22, 5);
    c.fill();
    c.restore();
  }
  // Brass name plate.
  const brass = c.createLinearGradient(0, -214, 0, -174);
  brass.addColorStop(0, "#f6dc98");
  brass.addColorStop(1, "#9a6f2a");
  c.fillStyle = "rgba(0,0,0,0.4)";
  roundRect(c, -118, -210, 240, 42, 8);
  c.fill();
  c.fillStyle = brass;
  roundRect(c, -120, -214, 240, 40, 8);
  c.fill();
  c.save();
  c.font = `900 22px ${FONTS.display}`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  if ("letterSpacing" in c) c.letterSpacing = "5px";
  c.fillStyle = "rgba(255,240,200,0.6)";
  c.fillText("SIGNAL VAULT", 2, -192);
  c.fillStyle = "#4a3210";
  c.fillText("SIGNAL VAULT", 2, -193.5);
  c.restore();
  // Lamp bezels.
  for (let i = 0; i < goal; i++) {
    const lx = (i - (goal - 1) / 2) * 76;
    c.fillStyle = chrome(c, lx - 22, -146, lx + 22, -102);
    c.beginPath();
    c.arc(lx, -124, 22, 0, TAU);
    c.fill();
    c.fillStyle = "#14181c";
    c.beginPath();
    c.arc(lx, -124, 16, 0, TAU);
    c.fill();
  }
  // Dial panel recess.
  c.fillStyle = chrome(c, -236, -78, 236, 78);
  roundRect(c, -236, -78, 472, 156, 18);
  c.fill();
  c.fillStyle = "#0e1216";
  roundRect(c, -226, -68, 452, 136, 12);
  c.fill();
  for (let i = 0; i < 4; i++) {
    const dx = (i - 1.5) * DIAL_GAP;
    c.fillStyle = "#c79a3e";
    roundRect(c, dx - DIAL_W / 2 - 5, -DIAL_H / 2 - 5, DIAL_W + 10, DIAL_H + 10, 10);
    c.fill();
    c.fillStyle = "#07090b";
    roundRect(c, dx - DIAL_W / 2, -DIAL_H / 2, DIAL_W, DIAL_H, 7);
    c.fill();
  }
  // Wheel handle.
  c.save();
  c.translate(0, 168);
  c.lineCap = "round";
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + Math.PI / 6;
    c.strokeStyle = "rgba(0,0,0,0.4)";
    c.lineWidth = 11;
    c.beginPath();
    c.moveTo(3, 4);
    c.lineTo(Math.cos(a) * 54 + 3, Math.sin(a) * 54 + 4);
    c.stroke();
    c.strokeStyle = chrome(c, -54, -54, 54, 54);
    c.lineWidth = 8;
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(Math.cos(a) * 54, Math.sin(a) * 54);
    c.stroke();
    rivet(c, Math.cos(a) * 56, Math.sin(a) * 56, 7);
  }
  c.fillStyle = chrome(c, -22, -22, 22, 22);
  c.beginPath();
  c.arc(0, 0, 21, 0, TAU);
  c.fill();
  c.fillStyle = "#2a323b";
  c.beginPath();
  c.arc(0, 0, 9, 0, TAU);
  c.fill();
  c.restore();
}

const SEGMENTS = { 0: "abcdef", 1: "bc", 2: "abdeg", 3: "abcdg", 4: "bcfg", 5: "acdfg", 6: "acdefg", 7: "abc", 8: "abcdefg", 9: "abcdfg" };
function sevenSegment(ctx, digit, x, y, w, h, on, off) {
  const t = w * 0.2, hh = h / 2;
  const bars = {
    a: [x + t * 0.55, y, w - t * 1.1, t],
    d: [x + t * 0.55, y + h - t, w - t * 1.1, t],
    g: [x + t * 0.55, y + hh - t / 2, w - t * 1.1, t],
    f: [x, y + t * 0.55, t, hh - t * 0.8],
    b: [x + w - t, y + t * 0.55, t, hh - t * 0.8],
    e: [x, y + hh + t * 0.25, t, hh - t * 0.8],
    c: [x + w - t, y + hh + t * 0.25, t, hh - t * 0.8],
  };
  const lit = SEGMENTS[digit] || "";
  for (const k of "abcdefg") {
    ctx.fillStyle = lit.includes(k) ? on : off;
    const [bx, by, bw, bh] = bars[k];
    roundRect(ctx, bx, by, bw, bh, t / 2);
    ctx.fill();
  }
}

function drawDial(ctx, i, value, selected, t) {
  const dx = VAULT.x + (i - 1.5) * DIAL_GAP, dy = VAULT.y;
  const x = dx - DIAL_W / 2, y = dy - DIAL_H / 2;
  ctx.save();
  roundRect(ctx, x, y, DIAL_W, DIAL_H, 7);
  ctx.clip();
  const drum = ctx.createLinearGradient(0, y, 0, y + DIAL_H);
  drum.addColorStop(0, "#1b1f24");
  drum.addColorStop(0.5, "#eae3d0");
  drum.addColorStop(1, "#1b1f24");
  ctx.fillStyle = drum;
  ctx.fillRect(x, y, DIAL_W, DIAL_H);
  // Rolling digits: the value may be fractional while the scene animates a turn.
  const v = ((value % 10) + 10) % 10;
  const base = Math.floor(v), frac = v - base, step = 70;
  for (let k = -2; k <= 2; k++) {
    const d = (((base + k) % 10) + 10) % 10;
    drawText(ctx, String(d), dx, dy + 3 + (k - frac) * step, { size: 66, weight: 900, color: "#1c1a16", align: "center", family: FONTS.display });
  }
  const shadeG = ctx.createLinearGradient(0, y, 0, y + DIAL_H);
  shadeG.addColorStop(0, "rgba(0,0,0,0.75)");
  shadeG.addColorStop(0.28, "rgba(0,0,0,0)");
  shadeG.addColorStop(0.72, "rgba(0,0,0,0)");
  shadeG.addColorStop(1, "rgba(0,0,0,0.75)");
  ctx.fillStyle = shadeG;
  ctx.fillRect(x, y, DIAL_W, DIAL_H);
  ctx.fillStyle = "rgba(255,255,255,0.2)";
  ctx.fillRect(x, dy - 1, DIAL_W, 1);
  ctx.restore();
  if (selected > 0) {
    ctx.save();
    ctx.globalAlpha = selected;
    ctx.strokeStyle = "#ffd36b";
    ctx.lineWidth = 4;
    roundRect(ctx, x - 9, y - 9, DIAL_W + 18, DIAL_H + 18, 12);
    ctx.stroke();
    drawGlow(ctx, dx, dy, 80, "#ffc94a", 0.18 + 0.06 * Math.sin(t * 5));
    ctx.fillStyle = "#ffd36b";
    ctx.beginPath();
    ctx.moveTo(dx - 9, y + DIAL_H + 16);
    ctx.lineTo(dx + 9, y + DIAL_H + 16);
    ctx.lineTo(dx, y + DIAL_H + 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

function drawBeacon(ctx, x, y, active, t) {
  // Glass dome; when active, a rotating pair of red beams sweeps the wall.
  if (active > 0) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const a = t * 7;
    for (const off of [0, Math.PI]) {
      const g = ctx.createRadialGradient(x, y, 10, x, y, 420);
      g.addColorStop(0, `rgba(255,60,50,${0.45 * active})`);
      g.addColorStop(1, "rgba(255,60,50,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, 420, a + off - 0.22, a + off + 0.22);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    drawGlow(ctx, x, y, 70, "#ff3b30", 0.7 * active * (0.7 + 0.3 * Math.sin(t * 14)));
  }
  const dome = ctx.createRadialGradient(x - 8, y - 10, 2, x, y, 30);
  dome.addColorStop(0, active > 0 ? "#ffd0c8" : "#c2665e");
  dome.addColorStop(0.5, active > 0 ? "#ff3b30" : "#6d1c18");
  dome.addColorStop(1, active > 0 ? "#9a1410" : "#2e0b09");
  ctx.fillStyle = dome;
  ctx.beginPath();
  ctx.arc(x, y + 6, 30, Math.PI, TAU);
  ctx.lineTo(x + 30, y + 10);
  ctx.lineTo(x - 30, y + 10);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.35)";
  ctx.beginPath();
  ctx.ellipse(x - 11, y - 9, 6, 10, -0.5, 0, TAU);
  ctx.fill();
}

function drawVault(f, s) {
  const { ctx, time: t } = f;
  const goal = s.goal || 3;
  const sinceAlarm = f.since("alarm");
  const alarm = s.phase === "end" && s.result?.reason === "alarm" ? 1 : sinceAlarm < 3.2 ? clamp((3.2 - sinceAlarm) / 0.6, 0, 1) : 0;
  const won = s.phase === "end" && s.result?.won;
  const open = won ? (f.phaseAge === Infinity ? 1 : ease.inOut(clamp((f.phaseAge - 0.3) / 1.8, 0, 1))) : 0;
  ctx.save();
  ctx.translate(f.shakeX, f.shakeY);
  staticLayer(f, "vault", (c) => paintVaultWall(c));
  f.layer("ground");
  if (open > 0) drawGlow(ctx, VAULT.x, VAULT.y, 340, "#ffc94a", 0.5 * open);
  // Door (swings on its right-hand hinge when the vault opens).
  const hinge = VAULT.x + VAULT.r;
  const angle = open * 1.3, sx = Math.cos(angle);
  const sprite = spriteLayer(f, `vault-door:${goal}`, VAULT.r * 2 + 8, VAULT.r * 2 + 8, (c) => paintVaultDoor(c, goal));
  ctx.save();
  ctx.translate(hinge, 0);
  ctx.scale(sx, 1);
  ctx.translate(-hinge, 0);
  if (open > 0) {
    // Door thickness.
    ctx.fillStyle = "#1e252c";
    ctx.beginPath();
    ctx.ellipse(VAULT.x - 26 * Math.sin(angle) / Math.max(0.2, sx), VAULT.y, VAULT.r, VAULT.r, 0, 0, TAU);
    ctx.fill();
  }
  if (sprite) ctx.drawImage(sprite, VAULT.x - VAULT.r - 4, VAULT.y - VAULT.r - 4, VAULT.r * 2 + 8, VAULT.r * 2 + 8);
  else paintVaultDoor(ctx, goal);
  // Lock lamps.
  for (let i = 0; i < goal; i++) {
    const lx = VAULT.x + (i - (goal - 1) / 2) * 76, ly = VAULT.y - 124;
    const lit = i < (s.locks || 0);
    const pop = lit && i === (s.locks || 0) - 1 ? clamp(f.since("lock") / 0.8, 0, 1) : 1;
    const g = ctx.createRadialGradient(lx - 4, ly - 5, 1, lx, ly, 16);
    g.addColorStop(0, lit ? "#eaffef" : "#7a3a3a");
    g.addColorStop(0.5, lit ? "#4dff88" : "#4a1d1d");
    g.addColorStop(1, lit ? "#0f8a3a" : "#200b0b");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(lx, ly, 15, 0, TAU);
    ctx.fill();
    if (lit) drawGlow(ctx, lx, ly, 46 + 60 * (1 - pop), "#4dff88", 0.6 + 0.4 * (1 - pop));
  }
  // Dials, or the sync plate in the sync phase.
  const dials = s.dials || [0, 0, 0, 0];
  const sel = s.selectedF ?? s.selected ?? 0;
  if (s.phase !== "sync") {
    for (let i = 0; i < 4; i++) drawDial(ctx, i, dials[i], s.phase === "play" ? clamp(1 - Math.abs(sel - i), 0, 1) : 0, t);
  } else {
    ctx.fillStyle = "#06120f";
    roundRect(ctx, VAULT.x - 226, VAULT.y - 68, 452, 136, 12);
    ctx.fill();
    const k = clamp((s.sync || 0) / 2, 0, 1);
    drawText(ctx, "HOLD", VAULT.x - 120, VAULT.y - 2, { size: 40, weight: 900, color: "#ffffff", align: "center", family: FONTS.display });
    ctx.fillStyle = "#e8c547";
    ctx.beginPath();
    ctx.arc(VAULT.x, VAULT.y - 2, 30, 0, TAU);
    ctx.fill();
    drawText(ctx, "HOLD", VAULT.x, VAULT.y, { size: 17, weight: 900, color: "#151820", align: "center" });
    drawText(ctx, s.solo ? "2 SECS" : "TOGETHER", VAULT.x + 140, VAULT.y - 2, { size: 30, weight: 900, color: "#ffffff", align: "center", family: FONTS.display });
    ctx.fillStyle = "rgba(77,232,255,0.2)";
    roundRect(ctx, VAULT.x - 200, VAULT.y + 40, 400, 12, 6);
    ctx.fill();
    ctx.fillStyle = "#4de8ff";
    roundRect(ctx, VAULT.x - 200, VAULT.y + 40, 400 * k, 12, 6);
    ctx.fill();
  }
  ctx.restore();
  // Sync ring around the door.
  if (s.phase === "sync") {
    const k = clamp((s.sync || 0) / 2, 0, 1);
    const r = VAULT.r + 22;
    ctx.save();
    ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(10,30,36,0.85)";
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.arc(VAULT.x, VAULT.y, r, 0, TAU);
    ctx.stroke();
    const ring = ctx.createLinearGradient(VAULT.x - r, 0, VAULT.x + r, 0);
    ring.addColorStop(0, "#4de8ff");
    ring.addColorStop(1, "#7dff9e");
    ctx.strokeStyle = ring;
    ctx.lineWidth = 12;
    ctx.beginPath();
    ctx.arc(VAULT.x, VAULT.y, r, -Math.PI / 2, -Math.PI / 2 + TAU * k);
    ctx.stroke();
    const pulse = (t * 1.2) % 1;
    ctx.globalAlpha = (1 - pulse) * 0.5;
    ctx.strokeStyle = "#4de8ff";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(VAULT.x, VAULT.y, r + 8 + pulse * 30, 0, TAU);
    ctx.stroke();
    ctx.restore();
    const a = -Math.PI / 2 + TAU * k;
    drawGlow(ctx, VAULT.x + Math.cos(a) * r, VAULT.y + Math.sin(a) * r, 40, "#7dfff0", 0.9);
  }
  f.layer("air");
  // Red alarm wash.
  if (alarm > 0) {
    const pulse = 0.5 + 0.5 * Math.sin(t * 14);
    const g = ctx.createRadialGradient(640, 360, 200, 640, 360, 800);
    g.addColorStop(0, "rgba(255,30,30,0)");
    g.addColorStop(1, `rgba(255,30,30,${0.35 * alarm * pulse})`);
    ctx.fillStyle = g;
    ctx.fillRect(-30, -30, SCREEN_W + 60, SCREEN_H + 60);
  }
  ctx.restore();

  // Beacons and the LED timer.
  drawBeacon(ctx, 86, 54, alarm, t);
  drawBeacon(ctx, SCREEN_W - 86, 54, alarm, t + 1.3);
  const left = Math.max(0, Math.ceil(s.timer ?? 0));
  const m = Math.min(99, Math.floor(left / 60)), sec = left % 60;
  const urgent = left <= 15 && s.phase !== "end";
  const blink = urgent && Math.sin(t * 9) < -0.2;
  const on = blink ? "#5a1410" : "#ff4234", off = "rgba(255,66,52,0.09)";
  const digits = [Math.floor(m / 10), m % 10, Math.floor(sec / 10), sec % 10];
  digits.forEach((d, i) => sevenSegment(ctx, d, 548 + i * 46 + (i > 1 ? 18 : 0), 30, 30, 42, on, off));
  ctx.fillStyle = on;
  ctx.fillRect(637, 40, 6, 6);
  ctx.fillRect(637, 56, 6, 6);
  if (!blink) drawGlow(ctx, 640, 50, 120, "#ff3b30", 0.1);

  // Left: security panel. Right: the crew.
  glassPanel(ctx, 30, 140, 268, 236, { fill: "rgba(12,15,19,0.88)", accent: "#ff5a4a" });
  caps(ctx, "WRONG CODES", 52, 168, "#ff8a7a", 15);
  drawText(ctx, `${s.alarms || 0} / ${s.maxAlarms || 5}`, 276, 168, { size: 18, weight: 900, color: "#ffffff", align: "right" });
  for (let i = 0; i < (s.maxAlarms || 5); i++) {
    const bx = 64 + i * 50, by = 222;
    const lit = i < (s.alarms || 0);
    const newest = lit && i === (s.alarms || 0) - 1 && sinceAlarm < 3;
    const g = ctx.createRadialGradient(bx - 4, by - 5, 1, bx, by, 18);
    g.addColorStop(0, lit ? "#ffd2c8" : "#5a2a2a");
    g.addColorStop(0.5, lit ? "#ff3b30" : "#3a1414");
    g.addColorStop(1, lit ? "#8a120c" : "#1a0909");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(bx, by, 17, 0, TAU);
    ctx.fill();
    if (lit) drawGlow(ctx, bx, by, newest ? 60 : 36, "#ff3b30", newest ? 0.6 + 0.4 * Math.sin(t * 14) : 0.4);
  }
  drawText(ctx, "Wrong codes sound", 52, 280, { size: 16, weight: 600, color: "#c5cdd6" });
  drawText(ctx, "the alarm and cost", 52, 304, { size: 16, weight: 600, color: "#c5cdd6" });
  drawText(ctx, "8 seconds.", 52, 328, { size: 16, weight: 600, color: "#c5cdd6" });
  drawText(ctx, (s.alarms || 0) >= (s.maxAlarms || 5) - 1 && s.phase !== "end" ? "ONE MORE AND IT'S OVER" : "", 52, 356, { size: 15, weight: 900, color: "#ff6b5b" });

  glassPanel(ctx, SCREEN_W - 298, 140, 268, 64 + (s.players || []).length * 44, { fill: "rgba(12,15,19,0.88)", accent: "#4de8ff" });
  caps(ctx, "CREW", SCREEN_W - 276, 168, "#7fe9ff", 15);
  drawText(ctx, `LOCK ${Math.min(goal, (s.locks || 0) + 1)} / ${goal}`, SCREEN_W - 52, 168, { size: 16, weight: 900, color: "#ffffff", align: "right" });
  (s.players || []).forEach((p, i) => {
    const y = 206 + i * 44;
    ctx.fillStyle = p.color || "#ccc";
    ctx.beginPath();
    ctx.arc(SCREEN_W - 268, y, 9, 0, TAU);
    ctx.fill();
    drawText(ctx, p.name, SCREEN_W - 248, y + 1, { size: 18, weight: 700, color: "#eef3f7", maxWidth: 190 });
  });

  if (s.solo && s.phase !== "end") drawVaultSignal(f, s);
  // Ticker.
  if (s.phase !== "end") {
    glassPanel(ctx, 330, 654, 620, 40, { fill: "rgba(4,10,8,0.9)", stroke: "rgba(125,255,178,0.3)", r: 8 });
    drawText(ctx, `> ${s.lastAction || ""}`, 348, 675, { size: 17, weight: 600, color: "#8dffbd", family: FONTS.mono, maxWidth: 584 });
  }
  f.layer("hud");
  if (s.phase === "end") {
    const r = s.result || {};
    if (r.won) {
      const p = ease.out(clamp((f.phaseAge - 1.2) / 0.6, 0, 1));
      ctx.save();
      ctx.globalAlpha = f.phaseAge === Infinity ? 1 : p;
      drawGlow(ctx, 640, 590, 360, "#ffc94a", 0.25);
      bigText(ctx, "VAULT OPEN", 640, 600, 76, "#ffd36b", { edge: "#6b4308" });
      drawText(ctx, `${r.locks}/${r.goal} locks · ${r.remaining ?? Math.round(s.timer || 0)} s to spare`, 640, 646, { size: 22, weight: 800, color: "#ffffff", align: "center", shadow: {} });
      ctx.restore();
    } else {
      drawResults(f, {
        title: r.reason === "alarm" ? "TOO MANY WRONG CODES" : "TIME'S UP",
        subtitle: r.reason === "alarm" ? "Too many wrong codes" : "Time ran out before you opened the vault",
        accent: "#ff6b5b",
        stats: [
          { label: "LOCKS OPEN", value: `${r.locks ?? s.locks}/${r.goal ?? goal}`, color: "#7dffb2" },
          { label: "ALARMS", value: `${s.alarms || 0}/${s.maxAlarms || 5}`, color: "#ff6b5b" },
        ],
        statsY: 300,
        dim: 0.55,
      });
    }
  }
  f.layer("top");
}
RENDERERS["signal-vault"] = drawVault;

/** MOON, STAR, BOLT and WAVE, as clean line icons centred on (x, y). */
function drawGlyphIcon(ctx, name, x, y, r, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = r * 0.22;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  if (name === "MOON") {
    ctx.arc(0, 0, r, Math.PI * 0.25, Math.PI * 1.75);
    ctx.arc(r * 0.45, -r * 0.1, r * 0.78, Math.PI * 1.55, Math.PI * 0.45, true);
    ctx.closePath();
    ctx.fill();
  } else if (name === "STAR") {
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r; ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
    ctx.closePath();
    ctx.fill();
  } else if (name === "BOLT") {
    [[0.25, -1], [-0.45, 0.12], [0.02, 0.12], [-0.25, 1], [0.5, -0.18], [0.02, -0.18]].forEach(([px, py], i) => (i ? ctx.lineTo(px * r, py * r) : ctx.moveTo(px * r, py * r)));
    ctx.closePath();
    ctx.fill();
  } else {
    for (let i = 0; i <= 24; i++) { const k = i / 24; const px = (k * 2 - 1) * r, py = Math.sin(k * Math.PI * 3) * r * 0.42; i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
    ctx.stroke();
  }
  ctx.restore();
}

/** Solo heist: the vault screen flashes the glyph order in short pulses. */
function drawVaultSignal(f, s) {
  const { ctx, time: t } = f;
  const x = 30, y = 396, w = 268, h = 236;
  const live = s.pulse && s.phase === "play";
  glassPanel(ctx, x, y, w, h, { fill: "rgba(6,14,16,0.9)", accent: live ? "#4de8ff" : "#2c5560" });
  caps(ctx, "SYMBOL ORDER", x + 22, y + 28, live ? "#7fe9ff" : "#5c8a94", 15);
  const twist = s.twist || "plain";
  drawText(ctx, twist === "reverse" ? "READS RIGHT TO LEFT" : twist === "rotate" ? "START AT THE MARK" : "READS LEFT TO RIGHT", x + w - 20, y + 28, { size: 12, weight: 900, color: "#9fdbe6", align: "right" });
  if (live) {
    const glyphs = s.pulse.glyphs || [];
    const fade = clamp(((s.pulse.until ?? 0) - (s.time ?? 0)) / 0.35, 0, 1) * clamp(((s.time ?? 0) - (s.pulse.until - 2.6)) / 0.2, 0, 1);
    glyphs.forEach((gname, i) => {
      const gx = x + 40 + i * 63, gy = y + 104;
      const flick = 0.85 + 0.15 * Math.sin(t * 40 + i * 2);
      drawGlow(ctx, gx, gy, 46, "#4de8ff", 0.35 * fade);
      ctx.globalAlpha = fade * flick;
      drawGlyphIcon(ctx, gname, gx, gy, 20, "#cffbff");
      if (s.pulse.twist === "rotate" && i === s.pulse.start) {
        ctx.fillStyle = "#ffd166";
        ctx.beginPath();
        ctx.moveTo(gx, gy + 34);
        ctx.lineTo(gx - 9, gy + 46);
        ctx.lineTo(gx + 9, gy + 46);
        ctx.closePath();
        ctx.fill();
        drawText(ctx, "START", gx, gy + 60, { size: 12, weight: 900, color: "#ffd166", align: "center" });
      }
      ctx.globalAlpha = 1;
    });
    if (s.pulse.twist === "reverse") drawText(ctx, "◀ ◀ ◀", x + w / 2, y + 166, { size: 18, weight: 900, color: "#4de8ff", align: "center" });
  } else {
    const wait = Math.max(0, (s.nextPulse ?? 0) - (s.time ?? 0));
    drawText(ctx, s.phase === "sync" ? "Lock open." : "Watch for the symbols…", x + w / 2, y + 100, { size: 18, weight: 700, color: "#6fa7b2", align: "center" });
    if (s.phase === "play") {
      ctx.fillStyle = "rgba(77,232,255,0.15)";
      roundRect(ctx, x + 30, y + 130, w - 60, 8, 4);
      ctx.fill();
      ctx.fillStyle = "#4de8ff";
      roundRect(ctx, x + 30, y + 130, (w - 60) * clamp(1 - wait / 7, 0, 1), 8, 4);
      ctx.fill();
    }
  }
  drawText(ctx, "Match these symbols to", x + 22, y + 196, { size: 14, weight: 600, color: "#9db4ba" });
  drawText(ctx, "the numbers on your phone.", x + 22, y + 216, { size: 14, weight: 600, color: "#9db4ba" });
}


// =======================================================================================
// SKY SLALOM: a chase camera behind each person's glider, over a neon city at night.
// flight.mjs is a 3D world (x east, y up, z north, yaw 0 faces +z). Each person gets a
// viewport (1, 2 stacked, or 4 quadrants); CPU pilots are seen in the world only.

const SKY = { top: "#010105", mid: "#04040d", glow: "#241032", ground: "#020205", grid: "#ff3fae", grid2: "#35cfff", gate: "#35cfff", next: "#ffd166" };
const NEAR = 3;
const slalomCities = new Map();
function slalomCity(s) {
  const g0 = s.gates?.[0] || { x: 0, z: 0 }, key = `${s.length}:${g0.x}:${g0.z}`;
  let city = slalomCities.get(key);
  if (city) return city;
  const rand = seeded(Math.round(Math.abs(g0.x) * 97 + (s.length || 1) * 13 + Math.abs(g0.z)));
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const g of s.gates || []) { minX = Math.min(minX, g.x); maxX = Math.max(maxX, g.x); minZ = Math.min(minZ, g.z); maxZ = Math.max(maxZ, g.z); }
  minX -= 760; maxX += 760; minZ -= 520; maxZ += 1100;
  const clear = (x, z, r) => !(s.gates || []).some((g) => Math.hypot(g.x - x, g.z - z) < r) && Math.hypot(x, z + 40) > r;
  const towers = [], lights = [];
  for (let i = 0; towers.length < 110 && i < 4000; i++) {
    const x = minX + rand() * (maxX - minX), z = minZ + rand() * (maxZ - minZ);
    if (!clear(x, z, 110)) continue;
    towers.push({ x, z, w: 12 + rand() * 20, h: 34 + rand() ** 2 * 170, tint: rand() < 0.5 ? SKY.grid : SKY.grid2, seed: Math.floor(rand() * 1e6) });
  }
  for (let i = 0; i < 700; i++) {
    const x = minX + rand() * (maxX - minX), z = minZ + rand() * (maxZ - minZ), r = rand();
    lights.push({ x, z, c: r < 0.68 ? "#ffcf7a" : r < 0.84 ? "#3fd0ff" : "#ff5fb8", s: 0.7 + rand() * 1.4 });
  }
  const stars = Array.from({ length: 190 }, () => {
    const a = rand() * TAU, e = 0.04 + rand() ** 1.5 * 1.3;
    return { x: Math.cos(e) * Math.sin(a), y: Math.sin(e), z: Math.cos(e) * Math.cos(a), s: 0.5 + rand() * 1.4, a: 0.3 + rand() * 0.7 };
  });
  city = { towers, lights, stars };
  slalomCities.set(key, city);
  if (slalomCities.size > 6) slalomCities.delete(slalomCities.keys().next().value);
  return city;
}

/** Chase camera a little behind and above a pilot; it follows most of the bank and some pitch. */
function slalomCamera(p, vp) {
  const back = 34, up = 9.5, pitch = (p.pitch || 0) * 0.5, roll = (p.roll || 0) * 0.8;
  const sy = Math.sin(p.yaw || 0), cy = Math.cos(p.yaw || 0);
  return {
    x: p.x - sy * back, y: p.y + up - Math.sin(p.pitch || 0) * back * 0.6, z: p.z - cy * back,
    sy, cy, sp: Math.sin(pitch), cp: Math.cos(pitch), sr: Math.sin(roll), cr: Math.cos(roll),
    f: vp.w * 0.62, ox: vp.x + vp.w / 2, oy: vp.y + vp.h * 0.44, vp,
  };
}
function camSpace(cam, x, y, z, dir = false) {
  const dx = dir ? x : x - cam.x, dy = dir ? y : y - cam.y, dz = dir ? z : z - cam.z;
  const x1 = dx * cam.cy - dz * cam.sy, z1 = dx * cam.sy + dz * cam.cy;
  const y2 = dy * cam.cp - z1 * cam.sp, z2 = dy * cam.sp + z1 * cam.cp;
  return [x1 * cam.cr - y2 * cam.sr, x1 * cam.sr + y2 * cam.cr, z2];
}
const toScreen = (cam, c) => [cam.ox + (cam.f * c[0]) / c[2], cam.oy - (cam.f * c[1]) / c[2], c[2]];
function proj(cam, x, y, z) { const c = camSpace(cam, x, y, z); return c[2] > NEAR ? toScreen(cam, c) : null; }
/** A world segment clipped to the near plane, in screen space (or null). */
function seg(cam, a, b) {
  let ca = camSpace(cam, a[0], a[1], a[2]), cb = camSpace(cam, b[0], b[1], b[2]);
  if (ca[2] < NEAR && cb[2] < NEAR) return null;
  if (ca[2] < NEAR || cb[2] < NEAR) {
    const t = (NEAR - ca[2]) / (cb[2] - ca[2]), m = [ca[0] + (cb[0] - ca[0]) * t, ca[1] + (cb[1] - ca[1]) * t, NEAR];
    if (ca[2] < NEAR) ca = m; else cb = m;
  }
  return [toScreen(cam, ca), toScreen(cam, cb)];
}

function drawSlalomSky(ctx, cam, city, time) {
  const { vp } = cam;
  const l = toScreen(cam, camSpace(cam, Math.sin(Math.atan2(cam.sy, cam.cy) - 0.9), 0, Math.cos(Math.atan2(cam.sy, cam.cy) - 0.9), true));
  const r = toScreen(cam, camSpace(cam, Math.sin(Math.atan2(cam.sy, cam.cy) + 0.9), 0, Math.cos(Math.atan2(cam.sy, cam.cy) + 0.9), true));
  let dx = r[0] - l[0], dy = r[1] - l[1];
  const len = Math.hypot(dx, dy) || 1;
  dx /= len; dy /= len;
  // Normal pointing to the ground side of the horizon.
  let nx = -dy, ny = dx;
  const down = toScreen(cam, camSpace(cam, cam.sy * 0.2, -1, cam.cy * 0.2, true));
  if ((down[0] - l[0]) * nx + (down[1] - l[1]) * ny < 0) { nx = -nx; ny = -ny; }
  const mx = (l[0] + r[0]) / 2, my = (l[1] + r[1]) / 2, far = 6000;
  // Sky: dark overhead, a violet glow at the horizon.
  const sky = ctx.createLinearGradient(mx, my, mx - nx * vp.h * 1.1, my - ny * vp.h * 1.1);
  sky.addColorStop(0, SKY.glow);
  sky.addColorStop(0.16, "#110820");
  sky.addColorStop(0.45, SKY.mid);
  sky.addColorStop(1, SKY.top);
  ctx.fillStyle = sky;
  ctx.fillRect(vp.x, vp.y, vp.w, vp.h);
  // Stars and the moon live at infinity.
  for (const st of city.stars) {
    const c = camSpace(cam, st.x, st.y, st.z, true);
    if (c[2] <= 0.05) continue;
    const p = toScreen(cam, c);
    if (p[0] < vp.x || p[0] > vp.x + vp.w || p[1] < vp.y || p[1] > vp.y + vp.h) continue;
    ctx.globalAlpha = st.a * (0.75 + 0.25 * Math.sin(time * 2 + st.x * 40));
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(p[0], p[1], st.s, st.s);
  }
  ctx.globalAlpha = 1;
  const moon = camSpace(cam, 0.42, 0.36, 0.83, true);
  if (moon[2] > 0.05) {
    const p = toScreen(cam, moon), mr = vp.h * 0.045;
    drawGlow(ctx, p[0], p[1], mr * 5, "#9fb8ff", 0.35);
    const g = ctx.createRadialGradient(p[0] - mr * 0.3, p[1] - mr * 0.3, mr * 0.1, p[0], p[1], mr);
    g.addColorStop(0, "#fffdf0");
    g.addColorStop(1, "#c9d3ef");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p[0], p[1], mr, 0, TAU);
    ctx.fill();
  }
  // Ground plane below the horizon.
  ctx.beginPath();
  ctx.moveTo(mx - dx * far, my - dy * far);
  ctx.lineTo(mx + dx * far, my + dy * far);
  ctx.lineTo(mx + dx * far + nx * far, my + dy * far + ny * far);
  ctx.lineTo(mx - dx * far + nx * far, my - dy * far + ny * far);
  ctx.closePath();
  const ground = ctx.createLinearGradient(mx, my, mx + nx * vp.h, my + ny * vp.h);
  ground.addColorStop(0, "#120a1c");
  ground.addColorStop(0.1, "#06050b");
  ground.addColorStop(1, SKY.ground);
  ctx.fillStyle = ground;
  ctx.fill();
  const groundPath = [[mx - dx * far, my - dy * far], [mx + dx * far, my + dy * far], [mx + dx * far + nx * far, my + dy * far + ny * far], [mx - dx * far + nx * far, my - dy * far + ny * far]];
  return { mx, my, nx, ny, dx, dy, groundPath };
}

function drawSlalomGround(ctx, cam, city, horizon, time) {
  const step = 60, R = 1500;
  const x0 = Math.floor((cam.x - R) / step) * step, z0 = Math.floor((cam.z - R) / step) * step;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineWidth = 1.2;
  for (const [color, alpha, axis] of [[SKY.grid2, 0.32, "x"], [SKY.grid, 0.3, "z"]]) {
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    for (let i = 0; i <= (2 * R) / step; i++) {
      const v = (axis === "x" ? x0 : z0) + i * step;
      const a = axis === "x" ? [v, 0, cam.z - R] : [cam.x - R, 0, v], b = axis === "x" ? [v, 0, cam.z + R] : [cam.x + R, 0, v];
      const s2 = seg(cam, a, b);
      if (!s2) continue;
      ctx.moveTo(s2[0][0], s2[0][1]);
      ctx.lineTo(s2[1][0], s2[1][1]);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  // City lights scattered on the ground.
  for (const lt of city.lights) {
    const d = Math.hypot(lt.x - cam.x, lt.z - cam.z);
    if (d > 2600) continue;
    const p = proj(cam, lt.x, 0, lt.z);
    if (!p) continue;
    const size = clamp((cam.f * lt.s * 1.6) / p[2], 0.6, 4);
    ctx.globalAlpha = clamp(1.2 - d / 2600, 0, 1) * 0.9;
    ctx.fillStyle = lt.c;
    ctx.fillRect(p[0] - size / 2, p[1] - size / 2, size, size);
  }
  ctx.restore();
  // Haze over the far ground so the grid melts into the horizon.
  const { mx, my, nx, ny } = horizon;
  const haze = ctx.createLinearGradient(mx, my, mx + nx * cam.vp.h * 0.35, my + ny * cam.vp.h * 0.35);
  haze.addColorStop(0, "rgba(36,16,50,0.92)");
  haze.addColorStop(0.3, "rgba(16,8,28,0.45)");
  haze.addColorStop(1, "rgba(4,4,10,0)");
  ctx.fillStyle = haze;
  ctx.beginPath();
  horizon.groundPath.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
  ctx.closePath();
  ctx.fill();
}

function drawSlalomTowers(ctx, cam, city) {
  const list = [];
  for (const t of city.towers) {
    const d = Math.hypot(t.x - cam.x, t.z - cam.z);
    if (d > 2400) continue;
    const base = camSpace(cam, t.x, 0, t.z), top = camSpace(cam, t.x, t.h, t.z);
    if (base[2] < NEAR && top[2] < NEAR) continue;
    list.push({ t, d, base, top });
  }
  list.sort((a, b) => b.d - a.d);
  for (const { t, d, base, top } of list) {
    const b = toScreen(cam, base[2] < NEAR ? [base[0], base[1], NEAR] : base), u = toScreen(cam, top[2] < NEAR ? [top[0], top[1], NEAR] : top);
    const w = (cam.f * t.w) / Math.max(NEAR, (base[2] + top[2]) / 2);
    const ax = u[0] - b[0], ay = u[1] - b[1], al = Math.hypot(ax, ay) || 1, px = (-ay / al) * w / 2, py = (ax / al) * w / 2;
    const fade = clamp(1.15 - d / 2400, 0, 1);
    ctx.globalAlpha = 0.25 + 0.75 * fade;
    ctx.fillStyle = "#07060e";
    ctx.beginPath();
    ctx.moveTo(b[0] - px, b[1] - py);
    ctx.lineTo(u[0] - px, u[1] - py);
    ctx.lineTo(u[0] + px, u[1] + py);
    ctx.lineTo(b[0] + px, b[1] + py);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = rgba(t.tint, 0.55 * fade);
    ctx.lineWidth = 1;
    ctx.stroke();
    // A beacon on the roof and a few lit windows.
    if (w > 2) {
      const rand = seeded(t.seed);
      ctx.fillStyle = rgba("#ffd9a0", 0.75 * fade);
      const rows = Math.min(14, Math.floor(t.h / 14)), cols = Math.max(1, Math.min(4, Math.floor(w / 5)));
      for (let r = 1; r < rows; r++)
        for (let c = 0; c < cols; c++) {
          if (rand() > 0.32) continue;
          const k = r / rows, cx = b[0] + ax * k + (px * 2 * (c + 0.5)) / cols - px, cy = b[1] + ay * k + (py * 2 * (c + 0.5)) / cols - py;
          const sz = clamp(w / 7, 0.8, 3.2);
          ctx.fillRect(cx - sz / 2, cy - sz / 2, sz, sz);
        }
    }
    ctx.globalAlpha = 1;
    drawGlow(ctx, u[0], u[1], clamp((cam.f * 6) / Math.max(NEAR, top[2]), 2, 14), "#ff4d6d", 0.55 * fade);
  }
}

function ringPoints(g, n = 30) {
  const rx = Math.cos(g.h), rz = -Math.sin(g.h), out = [];
  for (let i = 0; i <= n; i++) { const a = (i / n) * TAU; out.push([g.x + Math.cos(a) * g.r * rx, g.y + Math.sin(a) * g.r, g.z + Math.cos(a) * g.r * rz]); }
  return out;
}
function strokeRing(ctx, cam, pts, color, width, glow, alpha) {
  const lines = [];
  for (let i = 1; i < pts.length; i++) { const s2 = seg(cam, pts[i - 1], pts[i]); if (s2) lines.push(s2); }
  if (!lines.length) return;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";
  ctx.strokeStyle = color;
  for (const [lw, a] of [[width * glow, 0.18 * alpha], [width * 1.8, 0.35 * alpha], [width, alpha]]) {
    ctx.globalAlpha = a;
    ctx.lineWidth = lw;
    ctx.beginPath();
    for (const [p, q] of lines) { ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); }
    ctx.stroke();
  }
  ctx.restore();
}

function drawSlalomGates(ctx, cam, s, pilot, time) {
  const gates = (s.gates || []).filter((g) => g.i >= pilot.next && Math.hypot(g.x - cam.x, g.z - cam.z) < 2600);
  gates.sort((a, b) => Math.hypot(b.x - cam.x, b.z - cam.z) - Math.hypot(a.x - cam.x, a.z - cam.z));
  for (const g of gates) {
    const c = camSpace(cam, g.x, g.y, g.z);
    if (c[2] < -g.r) continue;
    const depth = Math.max(NEAR, c[2]), next = g.i === pilot.next, pulse = next ? 0.75 + 0.25 * Math.sin(time * 6) : 1;
    const color = next ? SKY.next : g.i === pilot.next + 1 ? "#7ee7ff" : SKY.gate;
    const width = clamp((cam.f * (next ? 1.9 : 1.3)) / depth, 0.8, 16);
    const alpha = clamp(1.25 - depth / 2400, 0.18, 1) * pulse;
    if (next && c[2] > NEAR) {
      // A faint membrane inside the next ring and its number above it.
      const pts = ringPoints(g, 24).map((p) => proj(cam, ...p)).filter(Boolean);
      if (pts.length > 20) {
        ctx.fillStyle = rgba(SKY.next, 0.07);
        ctx.beginPath();
        pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
        ctx.fill();
      }
      const label = proj(cam, g.x, g.y + g.r + 7, g.z);
      if (label) drawText(ctx, String(g.i + 1), label[0], label[1], { size: clamp((cam.f * 7) / depth, 11, 30), weight: 900, color: SKY.next, align: "center", stroke: "rgba(8,6,16,0.9)", strokeWidth: 3 });
    }
    strokeRing(ctx, cam, ringPoints(g), color, width, 5, alpha);
  }
}

function drawSlalomDrones(ctx, cam, s, time) {
  for (const d of s.drones || []) {
    if (!d.alive) continue;
    const p = proj(cam, d.x, d.y, d.z);
    if (!p || p[2] > 1900) continue;
    const r = clamp((cam.f * 4.2) / p[2], 1.5, 40);
    drawGlow(ctx, p[0], p[1], r * 4, "#ff5fb8", 0.5);
    const g = ctx.createRadialGradient(p[0] - r * 0.3, p[1] - r * 0.35, r * 0.1, p[0], p[1], r);
    g.addColorStop(0, "#fff0fa");
    g.addColorStop(0.45, "#ff5fb8");
    g.addColorStop(1, "#7a1050");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p[0], p[1], r, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,190,230,0.8)";
    ctx.lineWidth = Math.max(1, r * 0.14);
    ctx.beginPath();
    ctx.ellipse(p[0], p[1], r * 1.7, r * 0.5, Math.sin(time * 2 + d.phase) * 0.4, 0, TAU);
    ctx.stroke();
  }
}

const GLIDER = [[0, 0, 7], [-8, -0.4, -3], [0, 0.6, -1.6], [8, -0.4, -3], [0, 2.6, -3.4]];
function gliderWorld(p, [lx, ly, lz]) {
  const cr = Math.cos(p.roll || 0), sr = Math.sin(p.roll || 0), cp = Math.cos(p.pitch || 0), sp = Math.sin(p.pitch || 0), cy = Math.cos(p.yaw || 0), sy = Math.sin(p.yaw || 0);
  // Bank (right wing down for positive roll), then pitch nose up, then heading.
  const x1 = lx * cr + ly * sr, y1 = -lx * sr + ly * cr;
  const y2 = y1 * cp + lz * sp, z2 = -y1 * sp + lz * cp;
  return [p.x + x1 * cy + z2 * sy, p.y + y2, p.z - x1 * sy + z2 * cy];
}
function drawOtherGlider(ctx, cam, p) {
  const pts = GLIDER.map((l) => proj(cam, ...gliderWorld(p, l)));
  if (pts.some((x) => !x) || pts[0][2] > 1800 || pts[0][2] < 40) return;
  const [nose, left, mid, right, fin] = pts, color = p.color || "#ffffff";
  ctx.save();
  ctx.fillStyle = shade(color, -0.25);
  ctx.strokeStyle = color;
  ctx.lineWidth = clamp((cam.f * 0.5) / nose[2], 0.8, 3);
  for (const tri of [[nose, left, mid], [nose, mid, right]]) {
    ctx.beginPath();
    tri.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(mid[0], mid[1]);
  ctx.lineTo(fin[0], fin[1]);
  ctx.stroke();
  drawGlow(ctx, mid[0], mid[1], clamp((cam.f * 7) / nose[2], 3, 30), color, 0.6);
  drawText(ctx, p.name, fin[0], fin[1] - 12, { size: clamp((cam.f * 5) / nose[2], 10, 18), weight: 800, color: "#ffffff", align: "center", stroke: "rgba(6,6,14,0.9)", strokeWidth: 3, maxWidth: 140 });
  ctx.restore();
}

function drawSlalomShots(ctx, cam, s) {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";
  for (const b of s.shots || []) {
    const s2 = seg(cam, [b.x, b.y, b.z], [b.x - b.vx * 0.035, b.y - b.vy * 0.035, b.z - b.vz * 0.035]);
    if (!s2) continue;
    ctx.strokeStyle = b.color || "#ffffff";
    ctx.lineWidth = clamp((cam.f * 1.1) / Math.max(NEAR, s2[0][2]), 1, 7);
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    ctx.moveTo(s2[0][0], s2[0][1]);
    ctx.lineTo(s2[1][0], s2[1][1]);
    ctx.stroke();
  }
  ctx.restore();
}

function drawSlalomEffects(ctx, cam, s) {
  for (const e of s.effects || []) {
    const p = proj(cam, e.x, e.y, e.z);
    // Bursts that are behind or right on top of the camera would wash out the whole view.
    if (!p || p[2] < (e.kind === "pass" || e.kind === "miss" ? 70 : 14)) continue;
    const k = clamp(1 - e.life / (e.kind === "pass" || e.kind === "miss" ? 0.8 : 0.7), 0, 1);
    const color = e.kind === "pass" ? "#7dffb2" : e.kind === "miss" ? "#ff5a5a" : e.kind === "pop" ? "#ffd1ef" : "#ffb35c";
    const base = Math.min(cam.vp.h * 0.3, (cam.f * (e.kind === "pass" || e.kind === "miss" ? 26 : 8)) / p[2]);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 1 - k;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.5, base * 0.12 * (1 - k));
    ctx.beginPath();
    ctx.arc(p[0], p[1], base * (0.8 + k * 1.2), 0, TAU);
    ctx.stroke();
    drawGlow(ctx, p[0], p[1], base * 1.6, color, 0.5 * (1 - k));
    ctx.restore();
  }
}

/** The person's own glider, drawn in screen space below the horizon line of sight. */
function drawOwnGlider(ctx, vp, p, time) {
  const k = vp.h / 720, cx = vp.x + vp.w / 2, cy = vp.y + vp.h * 0.74 - (p.pitch || 0) * 40 * k;
  const bank = (p.roll || 0) * 0.32, thr = clamp(p.throttle ?? 0.6, 0, 1), color = p.color || "#35cfff";
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(bank);
  ctx.scale(k, k);
  // Engine glow and contrail.
  ctx.globalCompositeOperation = "lighter";
  for (const ex of [-22, 22]) {
    drawGlow(ctx, ex, 18, 26 + 30 * thr, "#5fd8ff", 0.55 + 0.35 * thr);
    ctx.fillStyle = `rgba(150,235,255,${0.45 + 0.5 * thr})`;
    ctx.beginPath();
    ctx.ellipse(ex, 22 + 10 * thr, 5, 9 + 16 * thr * (0.85 + 0.15 * Math.sin(time * 40 + ex)), 0, 0, TAU);
    ctx.fill();
  }
  ctx.globalCompositeOperation = "source-over";
  // Wing.
  const wing = ctx.createLinearGradient(0, -40, 0, 26);
  wing.addColorStop(0, "#2a2d3c");
  wing.addColorStop(1, "#0b0c14");
  ctx.fillStyle = wing;
  ctx.beginPath();
  ctx.moveTo(0, -46);
  ctx.lineTo(-128, 18);
  ctx.lineTo(-118, 26);
  ctx.lineTo(-30, 14);
  ctx.lineTo(0, 22);
  ctx.lineTo(30, 14);
  ctx.lineTo(118, 26);
  ctx.lineTo(128, 18);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.shadowColor = color;
  ctx.shadowBlur = 14;
  ctx.beginPath();
  ctx.moveTo(-128, 18);
  ctx.lineTo(0, -46);
  ctx.lineTo(128, 18);
  ctx.stroke();
  ctx.shadowBlur = 0;
  // Canopy.
  const canopy = ctx.createLinearGradient(0, -36, 0, 4);
  canopy.addColorStop(0, "#c7f4ff");
  canopy.addColorStop(0.5, "#3aa9d8");
  canopy.addColorStop(1, "#0d3248");
  ctx.fillStyle = canopy;
  ctx.beginPath();
  ctx.ellipse(0, -14, 12, 24, 0, 0, TAU);
  ctx.fill();
  // Wingtip lights.
  drawGlow(ctx, -124, 20, 16, "#ff3b3b", 0.8 + 0.2 * Math.sin(time * 5));
  drawGlow(ctx, 124, 20, 16, "#3bff7a", 0.8 + 0.2 * Math.sin(time * 5));
  ctx.restore();
}

function slalomClock(s, p) {
  if (p.total !== null && p.total !== undefined) return p.total;
  return Math.max(0, (s.time || 0) + (p.penalty || 0) - (p.popped || 0));
}
function drawSlalomHud(f, s, p, vp) {
  const { ctx, time } = f, k = vp.h / 720, small = vp.h < 500;
  ctx.save();
  // Gate counter and pilot.
  const gx = vp.x + 22 * k, gy = vp.y + 22 * k;
  glassPanel(ctx, gx, gy, 250 * k, (small ? 70 : 84) * k, { fill: "rgba(8,8,18,0.72)", accent: p.color, r: 12 * k });
  drawText(ctx, p.name, gx + 18 * k, gy + 24 * k, { size: 15 * k, weight: 800, color: p.color || "#fff", maxWidth: 210 * k });
  drawText(ctx, `RING ${Math.min((p.next || 0) + 1, s.gates.length)} / ${s.gates.length}`, gx + 18 * k, gy + 52 * k, { size: 24 * k, weight: 900, color: "#ffffff", family: FONTS.display });
  if (p.missed) drawText(ctx, `${p.missed} missed`, gx + 232 * k, gy + 24 * k, { size: 13 * k, weight: 800, color: "#ff7a7a", align: "right" });
  // Clock with penalties and pops folded in.
  const clock = slalomClock(s, p);
  drawText(ctx, formatClock(clock, true), vp.x + vp.w / 2, vp.y + 40 * k, { size: 40 * k, weight: 900, color: "#ffffff", align: "center", family: FONTS.display, stroke: "rgba(6,6,14,0.8)", strokeWidth: 5 * k });
  if (p.penalty) drawText(ctx, `+${(p.penalty || 0).toFixed(1)} s penalty`, vp.x + vp.w / 2, vp.y + 72 * k, { size: 14 * k, weight: 800, color: "#ff8a8a", align: "center" });
  // Medal targets.
  const medals = [["gold", "#ffd166"], ["silver", "#d6dde8"], ["bronze", "#e19a62"]];
  const target = medals.find(([m]) => clock <= (s.medals?.[m] ?? 0)) || null;
  const mx = vp.x + vp.w - 22 * k;
  glassPanel(ctx, mx - 190 * k, gy, 190 * k, 54 * k, { fill: "rgba(8,8,18,0.72)", accent: target?.[1] || "#7a7a8a", r: 12 * k });
  ctx.fillStyle = target?.[1] || "#4a4a58";
  ctx.beginPath();
  ctx.arc(mx - 162 * k, gy + 27 * k, 13 * k, 0, TAU);
  ctx.fill();
  drawText(ctx, target ? `${target[0].toUpperCase()} POSSIBLE` : "PAST MEDAL TIME", mx - 140 * k, gy + 21 * k, { size: 13 * k, weight: 900, color: target?.[1] || "#9a9aaa" });
  drawText(ctx, target ? `under ${formatClock(s.medals[target[0]])}` : `bronze ${formatClock(s.medals?.bronze || 0)}`, mx - 140 * k, gy + 40 * k, { size: 13 * k, weight: 700, color: "#cfd3dc" });
  // Throttle and altitude bars.
  const by = vp.y + vp.h - 30 * k, bh = (small ? 110 : 170) * k;
  for (const [x, value, label, color, text] of [[vp.x + 30 * k, clamp(p.throttle ?? 0, 0, 1), "POWER", "#5fd8ff", `${Math.round((p.throttle || 0) * 100)}%`], [vp.x + vp.w - 44 * k, clamp((p.y || 0) / 175, 0, 1), "HEIGHT", "#ffd166", String(Math.round(p.y || 0))]]) {
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    roundRect(ctx, x, by - bh, 14 * k, bh, 7 * k);
    ctx.fill();
    ctx.fillStyle = color;
    roundRect(ctx, x, by - bh * value, 14 * k, bh * value, 7 * k);
    ctx.fill();
    drawText(ctx, label, x + 7 * k, by - bh - 14 * k, { size: 12 * k, weight: 900, color, align: "center" });
    drawText(ctx, text, x + 7 * k, by - bh - 32 * k, { size: 15 * k, weight: 900, color: "#ffffff", align: "center" });
  }
  // Arrow toward the next gate when it is off screen.
  const g = s.gates[p.next];
  if (g && p.finished == null) {
    const cam = slalomCamera(p, vp), c = camSpace(cam, g.x, g.y, g.z);
    const sp = c[2] > NEAR ? toScreen(cam, c) : null;
    const inside = sp && sp[0] > vp.x + 40 * k && sp[0] < vp.x + vp.w - 40 * k && sp[1] > vp.y + 40 * k && sp[1] < vp.y + vp.h - 40 * k;
    if (!inside) {
      let ax = c[0], ay = -c[1];
      if (c[2] < 0) { ax = -ax; ay = -ay; }
      const len = Math.hypot(ax, ay) || 1, cxv = vp.x + vp.w / 2, cyv = vp.y + vp.h / 2;
      const r = Math.min(vp.w, vp.h) * 0.38, px = cxv + (ax / len) * r, py = cyv + (ay / len) * r * 0.85, ang = Math.atan2(ay, ax);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(ang);
      ctx.fillStyle = SKY.next;
      ctx.shadowColor = SKY.next;
      ctx.shadowBlur = 12;
      ctx.globalAlpha = 0.75 + 0.25 * Math.sin(time * 8);
      ctx.beginPath();
      ctx.moveTo(22 * k, 0);
      ctx.lineTo(-12 * k, -14 * k);
      ctx.lineTo(-6 * k, 0);
      ctx.lineTo(-12 * k, 14 * k);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }
  // Gate and pop call-outs.
  const last = p.lastGate;
  if (last && (s.time || 0) - last.t < 0.9 && p.finished == null) {
    const a = 1 - ((s.time || 0) - last.t) / 0.9;
    ctx.globalAlpha = a;
    bigText(ctx, last.result === "pass" ? "THROUGH!" : `MISSED +3 SEC`, vp.x + vp.w / 2, vp.y + vp.h * 0.24, 44 * k, last.result === "pass" ? "#7dffb2" : "#ff6b6b");
    ctx.globalAlpha = 1;
  }
  if ((s.effects || []).some((e) => e.kind === "pop" && e.id === p.id)) drawText(ctx, "DRONE POPPED · −1 s", vp.x + vp.w / 2, vp.y + vp.h * 0.32, { size: 18 * k, weight: 900, color: "#ffc2ea", align: "center", stroke: "rgba(6,6,14,0.85)", strokeWidth: 4 });
  if ((s.effects || []).some((e) => e.kind === "scrape" && e.id === p.id)) drawText(ctx, "HIT A ROOF +1.5 SEC", vp.x + vp.w / 2, vp.y + vp.h * 0.32, { size: 18 * k, weight: 900, color: "#ffb35c", align: "center", stroke: "rgba(6,6,14,0.85)", strokeWidth: 4 });
  if (p.finished != null && s.phase !== "end") {
    glassPanel(ctx, vp.x + vp.w / 2 - 220 * k, vp.y + vp.h * 0.36, 440 * k, 96 * k, { fill: "rgba(8,8,18,0.82)", accent: SKY.next, r: 16 * k });
    bigText(ctx, `FINISHED ${formatClock(p.total, true)}`, vp.x + vp.w / 2, vp.y + vp.h * 0.36 + 42 * k, 34 * k, SKY.next);
    drawText(ctx, `${p.passed}/${s.gates.length} gates · ${p.popped} drones`, vp.x + vp.w / 2, vp.y + vp.h * 0.36 + 76 * k, { size: 15 * k, weight: 800, color: "#e8e8f0", align: "center" });
  }
  ctx.restore();
}

function slalomViewports(s) {
  const people = (s.pilots || []).filter((p) => !p.bot);
  const shown = (people.length ? people : (s.pilots || []).slice(0, 1)).slice(0, 4);
  const n = shown.length;
  const rects = n <= 1 ? [[0, 0, SCREEN_W, SCREEN_H]] : n === 2 ? [[0, 0, SCREEN_W, SCREEN_H / 2], [0, SCREEN_H / 2, SCREEN_W, SCREEN_H / 2]] : [[0, 0, SCREEN_W / 2, SCREEN_H / 2], [SCREEN_W / 2, 0, SCREEN_W / 2, SCREEN_H / 2], [0, SCREEN_H / 2, SCREEN_W / 2, SCREEN_H / 2], [SCREEN_W / 2, SCREEN_H / 2, SCREEN_W / 2, SCREEN_H / 2]];
  return shown.map((p, i) => ({ p, vp: { x: rects[i][0], y: rects[i][1], w: rects[i][2], h: rects[i][3] } }));
}

function drawSlalom(f, s) {
  const { ctx, time } = f;
  ctx.fillStyle = SKY.top;
  ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
  if (!s.pilots?.length || !s.gates?.length) return drawUnknown(f, s);
  const city = slalomCity(s);
  for (const { p, vp } of slalomViewports(s)) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(vp.x, vp.y, vp.w, vp.h);
    ctx.clip();
    ctx.translate(f.shakeX, f.shakeY);
    const cam = slalomCamera(p, vp);
    const horizon = drawSlalomSky(ctx, cam, city, time);
    drawSlalomGround(ctx, cam, city, horizon, time);
    drawSlalomTowers(ctx, cam, city);
    drawSlalomGates(ctx, cam, s, p, time);
    drawSlalomDrones(ctx, cam, s, time);
    // Everyone else, far to near.
    const others = s.pilots.filter((o) => o.id !== p.id).map((o) => ({ o, d: Math.hypot(o.x - cam.x, o.y - cam.y, o.z - cam.z) })).sort((a, b) => b.d - a.d);
    for (const { o } of others) drawOtherGlider(ctx, cam, o);
    drawSlalomShots(ctx, cam, s);
    drawSlalomEffects(ctx, cam, s);
    drawOwnGlider(ctx, vp, p, time);
    ctx.translate(-f.shakeX, -f.shakeY);
    drawSlalomHud(f, s, p, vp);
    ctx.restore();
  }
  // Split lines.
  const n = slalomViewports(s).length;
  if (n > 1) {
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, SCREEN_H / 2 - 2, SCREEN_W, 4);
    if (n > 2) ctx.fillRect(SCREEN_W / 2 - 2, 0, 4, SCREEN_H);
  }
  if (s.phase === "countdown" || (s.phase === "play" && (s.time ?? 0) < 5)) {
    const a = s.phase === "countdown" ? 1 : clamp(5 - s.time, 0, 1);
    controlHint(ctx, 640, n > 1 ? 360 : 680, [["FLY", "Stick"], ["SPEED", "Lever"], ["SHOOT", "FIRE"], ["SLOW", "A"]], a);
  }
  f.layer("hud");
  drawCountdown(f, s, SKY.next);
  if (s.phase === "end") {
    const r = s.result || {};
    const winner = s.pilots.find((p) => p.id === r.winner);
    const solo = s.pilots.filter((p) => !p.bot).length === 1, me = s.pilots.find((p) => !p.bot);
    const medal = solo && me ? (r.scores || []).find((x) => x.id === me.id)?.medal : null;
    drawResults(f, {
      title: medal ? `${medal.toUpperCase()} MEDAL!` : winner ? `${String(winner.name).toUpperCase()} WINS!` : "OUT OF TIME",
      subtitle: winner ? `${formatClock(winner.total, true)} with penalties · gold under ${formatClock(s.medals.gold)}` : "Nobody reached the last ring",
      accent: medal === "gold" || !medal ? SKY.next : medal === "silver" ? "#d6dde8" : "#e19a62",
      rows: (r.scores || []).map((x) => ({ name: x.name, color: playerColor(s, x.id), value: x.time != null ? formatClock(x.time, true) : `${x.passed} rings` })),
      podium: true,
    });
  }
  f.layer("top");
}
RENDERERS["sky-slalom"] = drawSlalom;
