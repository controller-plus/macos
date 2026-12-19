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
    backdrop: (f) => staticLayer(f, "racer:circuit", (c) => paintRacerStatic(c, RACER_CIRCUIT)),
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

// Sky Slalom's lobby: the race's city at dusk, painted once and cached (the race itself is drawn
// in WebGL by slalom-scene.mjs). Towers rise away from the middle like the course's valley.
function slalomBackdrop(f) {
  staticLayer(f, "slalom-dusk", (c) => {
    const sky = c.createLinearGradient(0, 0, 0, 470);
    sky.addColorStop(0, "#1d2b63"); sky.addColorStop(.55, "#8c5a86"); sky.addColorStop(1, "#f0a070");
    c.fillStyle = sky; c.fillRect(-40, -40, SCREEN_W + 80, 520);
    const sun = c.createRadialGradient(900, 430, 10, 900, 430, 260);
    sun.addColorStop(0, "rgba(255,240,205,1)"); sun.addColorStop(.12, "rgba(255,214,150,.9)"); sun.addColorStop(1, "rgba(255,170,110,0)");
    c.fillStyle = sun; c.fillRect(600, 160, 600, 540);
    c.fillStyle = "#151a33"; c.fillRect(-40, 460, SCREEN_W + 80, 300);
    const rand = seeded(424242);
    for (let row = 0; row < 3; row++) for (let x = -30; x < SCREEN_W + 30;) {
      const w = 26 + rand() * 46, middle = Math.abs(x + w / 2 - 860) / 640, near = row / 2;
      const h = (40 + middle * 260 + rand() * 60) * (1 - near * .35), top = 470 + row * 70 - h;
      c.fillStyle = ["#262b4f", "#20243f", "#191c31"][row]; c.fillRect(x, top, w, h + 300);
      for (let wy = top + 8; wy < 720; wy += 9) for (let wx = x + 5; wx < x + w - 5; wx += 8) {
        if (rand() > .42) continue;
        c.fillStyle = rand() < .78 ? "rgba(255,206,140,.85)" : "rgba(160,215,255,.8)"; c.fillRect(wx, wy, 3.4, 4.2);
      }
      x += w + 4 + rand() * 10;
    }
    c.lineWidth = 7; c.strokeStyle = "rgba(255,200,61,.9)"; c.beginPath(); c.ellipse(980, 330, 60, 76, 0, 0, TAU); c.stroke();
    c.lineWidth = 5; c.strokeStyle = "rgba(126,231,255,.85)"; c.beginPath(); c.ellipse(1085, 360, 36, 46, 0, 0, TAU); c.stroke();
    c.lineWidth = 3; c.strokeStyle = "rgba(110,140,255,.8)"; c.beginPath(); c.ellipse(1150, 378, 22, 28, 0, 0, TAU); c.stroke();
  });
}

/** Per-game painters, registered below each game section. */
const RENDERERS = {};

// =======================================================================================
// BUMPER CIRCUIT: a sunlit kart track seen from above, drawn from one closed spline.
// World coordinates equal screen coordinates (1280x720). racer.mjs drives on the same samples.

/** The circuit: control points of a closed curve (clockwise on screen), its half width and the
 *  boost arrows (a fraction of the lap and a sideways offset, positive to the driver's left). */
export const RACER_CIRCUIT = Object.freeze({
  half: 46,
  points: Object.freeze([[640, 118], [880, 112], [1060, 122], [1170, 180], [1212, 290], [1188, 400], [1146, 476], [1150, 560], [1092, 630], [930, 652],
    [780, 646], [660, 604], [540, 628], [390, 652], [240, 640], [140, 582], [104, 470], [116, 360], [142, 252], [204, 160], [320, 116], [480, 112]].map((p) => Object.freeze(p))),
  pads: Object.freeze([Object.freeze({ s: 0.06, offset: -18 }), Object.freeze({ s: 0.47, offset: 18 })]),
});
const trackCache = new Map();
/** Evenly spaced samples (about 4 px apart) of a circuit's centre line: position, unit tangent,
 *  left normal, signed curvature (positive turning clockwise) and the lap length. */
export function racerTrack(circuit = RACER_CIRCUIT) {
  const key = circuit.points.join(";") + "|" + circuit.half;
  let T = trackCache.get(key);
  if (T) return T;
  const P = circuit.points, m = P.length, dense = [];
  for (let i = 0; i < m; i++) {
    // Centripetal Catmull-Rom: no loops or cusps between unevenly spaced points.
    const p0 = P[(i - 1 + m) % m], p1 = P[i], p2 = P[(i + 1) % m], p3 = P[(i + 2) % m];
    const t1 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) ** 0.5, t2 = t1 + Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) ** 0.5, t3 = t2 + Math.hypot(p3[0] - p2[0], p3[1] - p2[1]) ** 0.5;
    const mixp = (a, b, ta, tb, t) => [a[0] + (b[0] - a[0]) * (t - ta) / (tb - ta), a[1] + (b[1] - a[1]) * (t - ta) / (tb - ta)];
    for (let j = 0; j < 32; j++) {
      const t = t1 + (t2 - t1) * j / 32;
      const a1 = mixp(p0, p1, 0, t1, t), a2 = mixp(p1, p2, t1, t2, t), a3 = mixp(p2, p3, t2, t3, t);
      const b1 = mixp(a1, a2, 0, t2, t), b2 = mixp(a2, a3, t1, t3, t);
      dense.push(mixp(b1, b2, t1, t2, t));
    }
  }
  // A few smoothing passes spread each bend's turn, so no corner is tighter than a kart can take.
  for (let pass = 0; pass < 4; pass++) {
    const copy = dense.map((p) => [p[0], p[1]]), m2 = dense.length;
    for (let i = 0; i < m2; i++) {
      let sx = 0, sy = 0, w = 0;
      for (let d = -8; d <= 8; d++) {const q = copy[(i + d + m2) % m2], k = 9 - Math.abs(d); sx += q[0] * k; sy += q[1] * k; w += k;}
      dense[i] = [sx / w, sy / w];
    }
  }
  // The lap starts (sample 0, the finish line) where the curve passes the first point.
  let first = 0;
  dense.forEach((p, i) => {if (Math.hypot(p[0] - P[0][0], p[1] - P[0][1]) < Math.hypot(dense[first][0] - P[0][0], dense[first][1] - P[0][1])) first = i;});
  dense.push(...dense.splice(0, first));
  const cum = [0];
  for (let i = 1; i <= dense.length; i++) cum.push(cum[i - 1] + Math.hypot(dense[i % dense.length][0] - dense[i - 1][0], dense[i % dense.length][1] - dense[i - 1][1]));
  const length = cum[dense.length], n = Math.round(length / 4), step = length / n;
  const x = new Float64Array(n), y = new Float64Array(n), tx = new Float64Array(n), ty = new Float64Array(n), nx = new Float64Array(n), ny = new Float64Array(n), curve = new Float64Array(n);
  for (let k = 0, j = 0; k < n; k++) {
    const at = k * step;
    while (cum[j + 1] < at) j++;
    const a = dense[j], b = dense[(j + 1) % dense.length], f = (at - cum[j]) / (cum[j + 1] - cum[j] || 1);
    x[k] = a[0] + (b[0] - a[0]) * f; y[k] = a[1] + (b[1] - a[1]) * f;
  }
  for (let k = 0; k < n; k++) {
    const a = (k - 1 + n) % n, b = (k + 1) % n, dx = x[b] - x[a], dy = y[b] - y[a], l = Math.hypot(dx, dy) || 1;
    tx[k] = dx / l; ty[k] = dy / l; nx[k] = ty[k]; ny[k] = -tx[k];
  }
  for (let k = 0; k < n; k++) {
    const a = (k - 2 + n) % n, b = (k + 2) % n, turn = Math.atan2(ty[b], tx[b]) - Math.atan2(ty[a], tx[a]);
    curve[k] = Math.atan2(Math.sin(turn), Math.cos(turn)) / (4 * step);
  }
  T = { n, step, length, half: circuit.half, x, y, tx, ty, nx, ny, curve };
  trackCache.set(key, T);
  return T;
}

/** Race progress in laps (higher is further ahead). Finishers rank by finish time. */
export function raceProgress(c, track) {
  if (c.finished !== null && c.finished !== undefined) return 1e4 - c.finished;
  const n = track?.samples || racerTrack().n, p = (c.s ?? 0) / n, expected = ((c.nextGate ?? 1) - 0.5) / 4;
  return (c.lap ?? 0) + p + Math.round(expected - p);
}
export function raceOrder(s) {
  return [...(s.cars || [])].sort((a, b) => raceProgress(b, s.track) - raceProgress(a, s.track));
}

function paintTree(c, x, y, r, rand) {
  c.fillStyle = "rgba(18,46,12,0.32)";
  c.beginPath();
  c.ellipse(x + r * 0.35, y + r * 0.45, r * 1.05, r * 0.95, 0, 0, TAU);
  c.fill();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + rand();
    c.fillStyle = "#2f6a25";
    c.beginPath();
    c.arc(x + Math.cos(a) * r * 0.45, y + Math.sin(a) * r * 0.45, r * 0.62, 0, TAU);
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
  c.fillStyle = "#b9bcc0";
  c.fillRect(x, y, w, h);
  const rows = 5, rowH = (h - 12) / rows;
  for (let r = 0; r < rows; r++) {
    c.fillStyle = r % 2 ? "#a9adb3" : "#c3c6ca";
    c.fillRect(x, y + 12 + r * rowH, w, rowH);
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
  const g = c.createLinearGradient(0, y, 0, y + 12);
  g.addColorStop(0, "#f2f4f6");
  g.addColorStop(1, "#c9ced4");
  c.fillStyle = g;
  c.fillRect(x - 3, y - 2, w + 6, 12);
  c.fillStyle = "#d8392b";
  c.fillRect(x - 3, y + 8, w + 6, 3);
}

/** Grid slots behind the line, as racer.mjs places the karts. */
function gridSlot(T, i) {
  const k = T.n - Math.round((34 + Math.floor(i / 2) * 40) / T.step), side = i % 2 ? -19 : 19;
  return [T.x[k] + T.nx[k] * side, T.y[k] + T.ny[k] * side, Math.atan2(T.ty[k], T.tx[k])];
}

function paintRacerStatic(c, circuit) {
  const T = racerTrack(circuit), rand = seeded(4242), half = T.half, n = T.n;
  const edge = (offset, from = 0, to = n) => {
    c.beginPath();
    for (let k = from; k <= to; k++) {
      const i = ((k % n) + n) % n, px = T.x[i] + T.nx[i] * offset, py = T.y[i] + T.ny[i] * offset;
      k === from ? c.moveTo(px, py) : c.lineTo(px, py);
    }
  };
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
  // Gravel traps and tyre walls outside the tight bends.
  const bends = [];
  for (let k = 0, open = null; k <= n; k++) {
    const i = k % n, tight = Math.abs(T.curve[i]) > 1 / 190;
    if (tight && open === null) open = k;
    if ((!tight || k === n) && open !== null) {if (k - open > 6) bends.push([open, k, Math.sign(T.curve[((open + k) >> 1) % n])]); open = null;}
  }
  c.lineCap = "round";
  c.lineJoin = "round";
  for (const [a, b, turn] of bends) {
    const out = turn > 0 ? 1 : -1;
    c.strokeStyle = "#dcc58f";
    c.lineWidth = 44;
    edge(out * (half + 24), a - 4, b + 4);
    c.stroke();
    c.strokeStyle = "rgba(150,120,70,0.35)";
    c.lineWidth = 1.2;
    for (let r = 0; r < 4; r++) {edge(out * (half + 10 + r * 9), a - 2, b + 2); c.stroke();}
    for (let k = a - 2; k <= b + 2; k += 3) {
      const i = (k + n) % n;
      for (const row of [0, 1]) {
        const px = T.x[i] + T.nx[i] * out * (half + 52 + row * 11), py = T.y[i] + T.ny[i] * out * (half + 52 + row * 11);
        c.fillStyle = "rgba(20,30,10,0.3)";
        c.beginPath(); c.arc(px + 2, py + 3, 6.4, 0, TAU); c.fill();
        c.fillStyle = (k / 3 + row * 3) % 7 < 1 ? (row ? "#e9e6df" : "#c8352a") : "#1f2126";
        c.beginPath(); c.arc(px, py, 6, 0, TAU); c.fill();
        c.fillStyle = "#121317";
        c.beginPath(); c.arc(px, py, 2.4, 0, TAU); c.fill();
      }
    }
  }
  // Trees and grandstands, clear of the track.
  const clear = (px, py, r) => {for (let k = 0; k < n; k += 2) if (Math.hypot(T.x[k] - px, T.y[k] - py) < half + 58 + r) return false; return true;};
  for (const [px, py, r] of [[40, 40, 30], [24, 150, 22], [40, 690, 30], [130, 708, 22], [1240, 40, 30], [1256, 160, 22], [1240, 690, 30], [1150, 708, 20],
    [330, 250, 26], [310, 500, 24], [960, 250, 28], [960, 520, 22], [1250, 470, 20], [16, 330, 18], [780, 512, 18], [500, 512, 20], [260, 380, 16], [1010, 300, 16]])
    if (clear(px, py, r * 0.6)) paintTree(c, px, py, r, rand);
  paintGrandstand(c, 252, 4, 330, 52, rand);
  paintGrandstand(c, 698, 4, 330, 52, rand);
  // Asphalt: exactly the drivable band, with grain and a darker racing line.
  c.save();
  const outer = new Path2D(), inner = new Path2D();
  for (let k = 0; k <= n; k++) {
    const i = k % n;
    k ? outer.lineTo(T.x[i] + T.nx[i] * half, T.y[i] + T.ny[i] * half) : outer.moveTo(T.x[i] + T.nx[i] * half, T.y[i] + T.ny[i] * half);
    k ? inner.lineTo(T.x[i] - T.nx[i] * half, T.y[i] - T.ny[i] * half) : inner.moveTo(T.x[i] - T.nx[i] * half, T.y[i] - T.ny[i] * half);
  }
  const band = new Path2D();
  band.addPath(outer); band.addPath(inner);
  c.fillStyle = "#565b64";
  c.fill(band, "evenodd");
  c.clip(band, "evenodd");
  speckle(c, rand, 6000, 40, 40, 1200, 640, ["rgba(30,32,38,0.3)", "rgba(140,146,156,0.22)"], 0.8, 1.6);
  for (const [w, a] of [[40, 0.07], [22, 0.08]]) {
    c.strokeStyle = `rgba(22,24,30,${a})`;
    c.lineWidth = w;
    c.beginPath();
    for (let k = 0; k <= n; k++) {
      const i = k % n, off = Math.max(-1, Math.min(1, -T.curve[(i + 8) % n] * 2600)) * half * 0.45;
      const px = T.x[i] + T.nx[i] * off, py = T.y[i] + T.ny[i] * off;
      k ? c.lineTo(px, py) : c.moveTo(px, py);
    }
    c.stroke();
  }
  c.lineWidth = 10;
  c.strokeStyle = "rgba(0,0,0,0.12)";
  edge(half - 3); c.stroke();
  edge(-half + 3); c.stroke();
  c.restore();
  // White edge lines, then kerbs on every bend.
  c.strokeStyle = "rgba(250,250,245,0.9)";
  c.lineWidth = 3;
  edge(half - 5); c.stroke();
  edge(-half + 5); c.stroke();
  for (const [a, b] of bends) for (const side of [-1, 1]) {
    for (let k = a - 3, i = 0; k < b + 3; k += 4, i++) {
      c.beginPath();
      for (const [kk, off] of [[k, half], [k + 4, half], [k + 4, half - 9], [k, half - 9]]) {
        const j = (kk + n) % n;
        c.lineTo(T.x[j] + T.nx[j] * off * side, T.y[j] + T.ny[j] * off * side);
      }
      c.closePath();
      c.fillStyle = i % 2 ? "#f5f2ea" : "#d8392b";
      c.fill();
    }
  }
  // Boost arrows on the track.
  for (const pad of circuit.pads) {
    const k = Math.round(pad.s * n) % n, px = T.x[k] + T.nx[k] * pad.offset, py = T.y[k] + T.ny[k] * pad.offset;
    c.save();
    c.translate(px, py);
    c.rotate(Math.atan2(T.ty[k], T.tx[k]));
    c.fillStyle = "rgba(20,20,24,0.3)";
    roundRect(c, -2, -20, 52, 44, 8);
    c.fill();
    const g = c.createLinearGradient(0, -20, 0, 20);
    g.addColorStop(0, "#ffb347");
    g.addColorStop(1, "#ff6a2a");
    c.fillStyle = g;
    roundRect(c, 0, -22, 50, 44, 8);
    c.fill();
    c.fillStyle = "#fff6d6";
    for (let i = 0; i < 3; i++) {
      c.beginPath();
      c.moveTo(6 + i * 14, -14); c.lineTo(16 + i * 14, 0); c.lineTo(6 + i * 14, 14); c.lineTo(11 + i * 14, 14); c.lineTo(21 + i * 14, 0); c.lineTo(11 + i * 14, -14);
      c.closePath();
      c.fill();
    }
    c.restore();
  }
  // Start/finish line and grid boxes.
  c.save();
  c.translate(T.x[0], T.y[0]);
  c.rotate(Math.atan2(T.ty[0], T.tx[0]));
  const rows = 10, sq = (half * 2) / rows;
  for (let r = 0; r < rows; r++) for (let col = 0; col < 2; col++) {
    c.fillStyle = (r + col) % 2 ? "#f6f6f2" : "#16181d";
    c.fillRect(-sq + col * sq, -half + r * sq, sq, sq);
  }
  c.restore();
  c.strokeStyle = "rgba(255,255,255,0.75)";
  c.lineWidth = 2;
  for (let i = 0; i < 8; i++) {
    const [gx, gy, ga] = gridSlot(T, i);
    c.save();
    c.translate(gx, gy);
    c.rotate(ga);
    c.beginPath();
    c.moveTo(16, -13); c.lineTo(-20, -13); c.lineTo(-20, 13); c.lineTo(16, 13);
    c.stroke();
    c.restore();
  }
}

/** Top-down go-kart: tyres, chassis, side pods, nose with roundel, driver helmet. */
function drawKart(ctx, c, f) {
  const col = c.color || "#ef6b42";
  const steer = clamp(c.steer || 0, -1, 1);
  ctx.save();
  ctx.save();
  ctx.translate(c.x + 3, c.y + 5);
  ctx.rotate(c.angle);
  ctx.fillStyle = "rgba(8,20,8,0.18)";
  roundRect(ctx, -26, -19, 52, 38, 14);
  ctx.fill();
  ctx.restore();
  ctx.translate(c.x, c.y);
  ctx.rotate(c.angle);
  ctx.scale(1.35, 1.35);
  for (const side of [-1, 1]) {
    ctx.fillStyle = "#17181c";
    roundRect(ctx, -16.5, side * 10.5 - 3.4, 10, 6.8, 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    for (let t = 0; t < 4; t++) ctx.fillRect(-15.5 + t * 2.4, side * 10.5 - 3, 1, 6);
  }
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(10, side * 10.3);
    ctx.rotate(steer * 0.5);
    ctx.fillStyle = "#17181c";
    roundRect(ctx, -4.2, -2.7, 8.4, 5.4, 1.8);
    ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = "#3a3e46";
  ctx.fillRect(-12.5, -10, 2.2, 20);
  ctx.fillRect(9, -9, 2, 18);
  ctx.fillStyle = "#2a2e36";
  roundRect(ctx, -14.5, -6.5, 27, 13, 4);
  ctx.fill();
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
  ctx.fillStyle = "#f7f5ef";
  ctx.beginPath();
  ctx.arc(13.2, 0, 3.9, 0, TAU);
  ctx.fill();
  ctx.fillStyle = shade(col, -0.4);
  ctx.beginPath();
  ctx.arc(13.2, 0, 1.7, 0, TAU);
  ctx.fill();
  ctx.fillStyle = "#24272e";
  roundRect(ctx, -19, -8, 3.2, 16, 1.4);
  ctx.fill();
  ctx.fillStyle = "#b9bec7";
  roundRect(ctx, -14.5, 2.4, 5.4, 5, 1);
  ctx.fill();
  ctx.fillStyle = "#6c717b";
  ctx.fillRect(-18.5, 4.2, 4.5, 1.8);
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
  ctx.fillStyle = "rgba(255,255,255,0.32)";
  ctx.beginPath();
  ctx.ellipse(12, -3.4, 4, 1.3, 0.12, 0, TAU);
  ctx.fill();
  const flash = f.flash(`car:${c.id}`);
  if (flash > 0) {
    ctx.globalAlpha = flash * 0.7;
    ctx.fillStyle = "#ffffff";
    roundRect(ctx, -19, -12, 38, 24, 8);
    ctx.fill();
  }
  ctx.restore();
}

/** Drift sparks from the rear tyres: blue once a boost is earned, orange for the big one. */
function drawDriftSparks(ctx, c, time) {
  if (!c.drift) return;
  const color = c.driftLevel === 2 ? "#ffab40" : c.driftLevel === 1 ? "#5fd3ff" : "rgba(255,255,255,0.5)";
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.rotate(c.angle);
  ctx.globalCompositeOperation = "lighter";
  for (const side of [-1, 1]) {
    const bx = -21, by = side * 14;
    if (c.driftLevel) drawGlow(ctx, bx, by, 16 + c.driftLevel * 5, color, 0.75);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = Math.PI + side * 0.5 + Math.sin(time * 40 + i * 2.1 + side) * 0.7, l = 8 + ((time * 90 + i * 7) % 10);
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + Math.cos(a) * l, by + Math.sin(a) * l);
    }
    ctx.stroke();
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
  ctx.translate(-25, 0);
  drawGlow(ctx, -6, 0, 34 * k, "#ff9a2e", 0.55);
  ctx.globalCompositeOperation = "lighter";
  const L = (26 + 12 * flick) * k;
  for (const [w, color, len] of [[8, "rgba(255,120,30,0.75)", 1], [5, "rgba(255,210,90,0.9)", 0.72], [2.4, "rgba(255,255,230,1)", 0.45]]) {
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

/** Overhead start gantry across the line, with a five-light pod (red during the countdown,
 *  green at GO). Drawn above the karts. */
function drawGantry(ctx, s, T, time) {
  const reach = T.half + 16;
  ctx.save();
  ctx.translate(T.x[0], T.y[0]);
  ctx.rotate(Math.atan2(T.ty[0], T.tx[0]) + Math.PI / 2);
  ctx.translate(-reach, -22);
  for (const y of [-10, 2 * reach - 4]) {
    ctx.fillStyle = "#23272f";
    roundRect(ctx, y, -12, 14, 24, 3);
    ctx.fill();
    for (let k = 0; k < 4; k++) {
      ctx.fillStyle = k % 2 ? "#1a1c21" : "#f2c230";
      ctx.fillRect(y + 3, -10 + k * 5, 8, 5);
    }
  }
  const g = ctx.createLinearGradient(0, -7, 0, 7);
  g.addColorStop(0, "#6b7380");
  g.addColorStop(0.35, "#a9b1bc");
  g.addColorStop(1, "#3f4550");
  ctx.fillStyle = g;
  ctx.fillRect(0, -7, 2 * reach, 14);
  ctx.fillStyle = "#101216";
  roundRect(ctx, reach - 35, -10, 70, 20, 5);
  ctx.fill();
  let lit = 0, color = "#ff3b30";
  if (s.phase === "countdown") lit = Math.min(5, Math.floor((3 - s.countdown) / 0.6) + 1);
  else if (s.phase === "play" && (s.time ?? 9) < 2.2) {
    lit = 5;
    color = "#3dff7a";
  }
  for (let i = 0; i < 5; i++) {
    const lx = reach - 26 + i * 13, on = i < lit;
    ctx.fillStyle = on ? color : "#2c1a1c";
    ctx.beginPath();
    ctx.arc(lx, 0, 4.4, 0, TAU);
    ctx.fill();
    if (on) drawGlow(ctx, lx, 0, 18, color, 0.85 + 0.15 * Math.sin(time * 20));
  }
  ctx.restore();
}

/** Name tags for people: above karts in the top half and below them in the bottom half. A player
 *  whose phone is in Wheel mode without tilt gets "TAP FOR TILT" under the name at the start.
 *  CPU karts get a small numbered badge; their names are on the board. */
function drawCarTags(ctx, s, pos) {
  ctx.save();
  for (const c of s.cars) {
    if (!c.bot) continue;
    const by = c.y + (c.y > 360 ? 27 : -27);
    ctx.fillStyle = "rgba(12,16,26,0.82)";
    ctx.beginPath(); ctx.arc(c.x, by, 11, 0, TAU); ctx.fill();
    ctx.fillStyle = c.color || "#ccc";
    ctx.beginPath(); ctx.arc(c.x, by, 8.5, 0, TAU); ctx.fill();
    ctx.fillStyle = "#10131b"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.font = `900 12px ${FONTS.ui}`;
    ctx.fillText(String(pos.get(c.id) || ""), c.x, by + 0.5);
  }
  ctx.font = `800 14px ${FONTS.ui}`;
  const h = 22, early = s.phase === "countdown" || (s.time ?? 0) < 12;
  const tags = s.cars.filter((c) => !c.bot).map((c) => {
    const name = String(c.name || "");
    const label = [name.length > 12 ? name.slice(0, 11) + "…" : name, connectionBadge(c)].filter(Boolean).join(' · ');
    const w = ctx.measureText(label).width + 36, dir = c.y > 360 ? 1 : -1;
    const warn = early && !c.bot && c.mode === "wheel" && c.motion && !(c.motion.tilt === "on" && c.motion.receiving);
    return { c, label, w, dir, warn, x: c.x - w / 2, y: dir < 0 ? c.y - 48 - (warn ? 20 : 0) : c.y + 26 };
  });
  tags.sort((a, b) => (pos.get(a.c.id) || 9) - (pos.get(b.c.id) || 9));
  const placed = [];
  for (const t of tags) {
    const th = h + (t.warn ? 20 : 0);
    for (let tries = 0; tries < 3 && placed.some((p) => t.x < p.x + p.w + 2 && p.x < t.x + t.w + 2 && t.y < p.y + p.h + 2 && p.y < t.y + th + 2); tries++) t.y += t.dir * (th + 3);
    // Keep every tag on screen: one that would leave it goes to the kart's other side.
    if (t.y < 4 || t.y + th > SCREEN_H - 4) {t.dir = -t.dir; t.y = t.dir < 0 ? t.c.y - 48 - (t.warn ? 20 : 0) : t.c.y + 26;}
    t.x = clamp(t.x, 4, SCREEN_W - 4 - t.w);
    t.h = th;
    placed.push(t);
  }
  for (const t of tags.reverse()) {
    const { c, label, w, x, y, dir } = t;
    const tipX = clamp(c.x, x + 12, x + w - 12);
    const edge = dir < 0 ? y + t.h - 1 : y + 1;
    ctx.fillStyle = "rgba(12,16,26,0.82)";
    ctx.beginPath();
    ctx.moveTo(tipX - 4, edge);
    ctx.lineTo(tipX + 4, edge);
    ctx.lineTo(c.x, c.y + dir * 22);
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
    if (t.warn) {
      ctx.fillStyle = "#ffc35a";
      roundRect(ctx, x + w / 2 - 50, y + h + 2, 100, 17, 8);
      ctx.fill();
      ctx.fillStyle = "#2a1d06";
      ctx.textAlign = "center";
      ctx.font = `900 11px ${FONTS.ui}`;
      ctx.fillText("TAP FOR TILT", x + w / 2, y + h + 11);
    }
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
  const rowH = n <= 3 ? 36 : n <= 5 ? 30 : 25;
  const finishing = s.phase === "play" && s.finishDeadline != null;
  const headH = finishing ? 78 : 54;
  const w = 420, h = headH + rowH * n + 12;
  const x = 640 - w / 2, y = 360 - h / 2;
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
  const leaderLap = Math.max(0, ...s.cars.map((c) => c.lap || 0));
  const lap = Math.min(leaderLap + 1, s.laps);
  const finalLap = s.phase === "play" && lap === s.laps && !s.cars.some((c) => c.finished !== null && c.finished !== undefined);
  caps(ctx, "LAP", x + 18, y + 16, "#ffd166", 14);
  drawText(ctx, String(lap), x + 18, y + 38, { size: 28, weight: 900, color: "#ffffff", family: FONTS.display });
  drawText(ctx, `/ ${s.laps}`, x + 18 + textWidth(ctx, String(lap), 28, 900, FONTS.display) + 6, y + 40, { size: 16, weight: 800, color: "#8fa0bf" });
  caps(ctx, "BUMPER CIRCUIT", x + w / 2, y + 16, "#8a9cc0", 14, "center");
  const status = s.phase === "countdown" ? "GET READY" : s.phase === "end" ? "RACE OVER" : finishing ? `FINISH IN ${Math.max(0, Math.ceil(s.finishDeadline - s.time))}s` : finalLap ? "FINAL LAP" : "RACING";
  drawText(ctx, status, x + w / 2, y + 38, { size: 15, weight: 900, color: finalLap || finishing ? "#ffd166" : s.phase === "end" ? "#ffffff" : "#7ee8a8", align: "center", spacing: 2, alpha: finalLap ? 0.65 + 0.35 * Math.sin(f.time * 6) : 1 });
  caps(ctx, "TIME", x + w - 18, y + 16, "#8a9cc0", 14, "right");
  drawText(ctx, formatClock(s.time, true), x + w - 18, y + 38, { size: 22, weight: 800, color: "#ffffff", align: "right", family: FONTS.mono });
  if (finishing) drawText(ctx, `${s.firstFinisher?.name || "Leader"} finished first · Reach the flag!`, x + w / 2, y + 63, { size: 14, weight: 750, color: "#ffe5a0", align: "center", maxWidth: w - 30 });
  ctx.fillStyle = "rgba(255,255,255,0.1)";
  ctx.fillRect(x + 12, y + headH - 2, w - 24, 1);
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
    drawText(ctx, c.name, x + 62, cy + 1, { size: Math.max(16, Math.min(19, rh * 0.62)), weight: 750, color: "#f4f6fb", maxWidth: c.bot ? 150 : 108 });
    if (c.finished !== null && c.finished !== undefined) {
      drawFlagIcon(ctx, x + w - 118, cy, clamp(rh * 0.55, 11, 15));
      drawText(ctx, formatClock(c.finished, true), x + w - 20, cy + 1, { size: clamp(rh * 0.7, 14, 17), weight: 800, color: "#7ee8a8", align: "right", family: FONTS.mono });
    } else {
      if (!c.bot) {
        // The person's live steering (a dot that follows the wheel), pedals and stored boost.
        ctx.fillStyle = "rgba(255,255,255,0.14)";
        roundRect(ctx, x + 174, cy - 3, 34, 6, 3);
        ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,0.4)";
        ctx.fillRect(x + 190.5, cy - 5, 1, 10);
        ctx.fillStyle = "#7fd3ff";
        ctx.beginPath();
        ctx.arc(x + 191 + clamp(c.steer || 0, -1, 1) * 15, cy, 4.5, 0, TAU);
        ctx.fill();
        const mh = rh - 8;
        for (const [k, value, color] of [[0, c.gas || 0, "#5ee08a"], [1, c.brake || 0, "#ff6b5b"]]) {
          const bx = x + 214 + k * 9;
          ctx.fillStyle = "rgba(255,255,255,0.12)";
          ctx.fillRect(bx, ry + 4, 6, mh);
          ctx.fillStyle = color;
          ctx.fillRect(bx, ry + 4 + mh * (1 - clamp(value, 0, 1)), 6, mh * clamp(value, 0, 1));
        }
        ctx.fillStyle = "rgba(255,255,255,0.12)";
        ctx.fillRect(x + 236, cy - 3, 36, 6);
        ctx.fillStyle = "#ffab40";
        ctx.fillRect(x + 236, cy - 3, 36 * clamp(c.charge || 0, 0, 1), 6);
      }
      const tag = c.boost > 0 ? ["BOOST", "#ffab40"] : c.drift ? ["DRIFT", c.driftLevel === 2 ? "#ffab40" : "#5fd3ff"] : c.offroad && s.phase === "play" ? ["OFF", "#d6b273"] : null;
      if (tag) drawText(ctx, tag[0], x + w - 86, cy + 1, { size: 14, weight: 900, color: tag[1], align: "right", spacing: 1 });
      drawText(ctx, `LAP ${Math.min((c.lap || 0) + 1, s.laps)}`, x + w - 20, cy + 1, { size: 15, weight: 800, color: "#a9b8d3", align: "right" });
    }
  });
  if (s.bestLap) {
    caps(ctx, "BEST LAP", x + 18, y + h + 26, "#ffd166", 13);
    drawText(ctx, `${s.bestLap.name} · ${formatClock(s.bestLap.time, true)}`, x + 104, y + h + 27, { size: 15, weight: 800, color: "#ffffff", maxWidth: w - 120, shadow: { color: "rgba(0,0,0,0.6)", blur: 4 } });
  }
}

const RACE_GAS = { wheel: "GAS", gamepad: "R2", keyboard: "↑" }, RACE_DRIFT = { wheel: "DRIFT", gamepad: "DRIFT", keyboard: "X" };
/** One short line for the start, naming the keys of the controllers in this race. */
function racerHint(s) {
  const modes = [...new Set(s.cars.filter((c) => !c.bot && !c.retired).map((c) => c.mode || "wheel"))];
  const names = (table) => [...new Set(modes.map((m) => table[m] || table.wheel))].join(" / ") || table.wheel;
  if (s.phase === "countdown") return `Hold ${names(RACE_GAS)} as the lights turn green: rocket start`;
  if (s.phase === "play" && (s.time ?? 9) < 7) return `Hold ${names(RACE_DRIFT)} through a bend, then let go for a boost`;
  return "";
}

function drawRacer(f, s) {
  const { ctx } = f;
  const T = racerTrack(RACER_CIRCUIT);
  ctx.save();
  ctx.translate(f.shakeX, f.shakeY);
  staticLayer(f, "racer:circuit", (c) => paintRacerStatic(c, RACER_CIRCUIT));
  f.layer("ground");
  const order = raceOrder(s);
  const pos = new Map(order.map((c, i) => [c.id, i + 1]));
  for (const c of s.cars) drawBoostFlame(ctx, c, f.time);
  for (const c of [...order].reverse()) {
    ctx.save();
    if (c.connection?.state === 'reconnecting') ctx.globalAlpha = .35;
    drawDriftSparks(ctx, c, f.time);
    drawKart(ctx, c, f);
    ctx.restore();
  }
  f.layer("air");
  drawGantry(ctx, s, T, f.time);
  drawCarTags(ctx, s, pos);
  ctx.restore();
  // The results replace the board once the race is over.
  if (s.phase !== "end") drawRacerBoard(f, s, order);
  const hint = racerHint(s);
  if (hint) {
    const a = s.phase === "countdown" ? 1 : clamp(7 - s.time, 0, 1);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = `800 18px ${FONTS.ui}`;
    const w = ctx.measureText(hint).width + 48;
    // Above the board, inside the infield: clear of the countdown and of every kart.
    glassPanel(ctx, 640 - w / 2, 176, w, 40, { r: 20, fill: "rgba(10,14,24,0.86)" });
    drawText(ctx, hint, 640, 197, { size: 18, weight: 800, color: "#fff4d6", align: "center" });
    ctx.restore();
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
      subtitle: (winner ? `${s.laps} ${s.laps === 1 ? "lap" : "laps"} in ${formatClock(winner.finished, true)}` : "Nobody reached the flag this time") + ((r.scores || []).some(x => x.dnf) ? " · DNF = did not finish" : ""),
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
  const frac = clamp((s.core.hp ?? 0) / (s.core.max || 20), 0, 1);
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
  const segs = s.core.max || 20;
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

// Ships, enemies, shots and pickups are painted once per colour and screen scale into small
// sprites, then drawn turned. A frame is mostly image copies.
const orbitSprites = new Map();
function orbitSprite(f, key, w, h, paint) {
  const scale = f.px * ARENA_SCALE, id = `${key}@${Math.round(scale * 1000)}`;
  let sprite = orbitSprites.get(id);
  if (sprite === undefined) {
    sprite = makeCanvas(w * scale, h * scale, f.ctx);
    if (sprite) {
      const c = sprite.getContext("2d");
      c.scale(sprite.width / w, sprite.height / h);
      c.translate(w / 2, h / 2);
      paint(c);
    }
    if (orbitSprites.size > 120) orbitSprites.clear();
    orbitSprites.set(id, sprite);
  }
  return sprite;
}
/** Draws a cached sprite centred on (x, y), turned by angle; paints it directly when no
 *  offscreen canvas exists. */
function sprite(f, key, w, h, paint, x, y, angle = 0, alpha = 1, scale = 1) {
  const { ctx } = f, image = orbitSprite(f, key, w, h, paint);
  ctx.save();
  ctx.translate(x, y);
  if (angle) ctx.rotate(angle);
  if (scale !== 1) ctx.scale(scale, scale);
  if (alpha !== 1) ctx.globalAlpha *= alpha;
  if (image) ctx.drawImage(image, -w / 2, -h / 2, w, h);
  else paint(ctx);
  ctx.restore();
}

function paintShipBody(c, col) {
  c.scale(1.18, 1.18);
  c.beginPath();
  c.moveTo(7, -4);
  c.lineTo(-8, -18);
  c.lineTo(-15.5, -18);
  c.lineTo(-11, -6);
  c.lineTo(-11, 6);
  c.lineTo(-15.5, 18);
  c.lineTo(-8, 18);
  c.lineTo(7, 4);
  c.closePath();
  const wg = c.createLinearGradient(0, -18, 0, 18);
  wg.addColorStop(0, shade(col, -0.1));
  wg.addColorStop(0.5, shade(col, -0.55));
  wg.addColorStop(1, shade(col, -0.25));
  c.fillStyle = wg;
  c.fill();
  c.strokeStyle = rgba(shade(col, 0.55), 0.7);
  c.lineWidth = 1;
  c.stroke();
  c.fillStyle = "#ff6262";
  c.fillRect(-14.5, -18.6, 3.5, 2.2);
  c.fillStyle = "#62ffa0";
  c.fillRect(-14.5, 16.4, 3.5, 2.2);
  c.fillStyle = "#1d2129";
  roundRect(c, -16.5, -8.4, 6, 5.4, 1.5);
  c.fill();
  roundRect(c, -16.5, 3, 6, 5.4, 1.5);
  c.fill();
  c.beginPath();
  c.moveTo(23, 0);
  c.quadraticCurveTo(10, -8, -13, -6.6);
  c.lineTo(-15, 0);
  c.lineTo(-13, 6.6);
  c.quadraticCurveTo(10, 8, 23, 0);
  c.closePath();
  const hg = c.createLinearGradient(0, -7, 0, 7);
  hg.addColorStop(0, shade(col, 0.6));
  hg.addColorStop(0.45, col);
  hg.addColorStop(1, shade(col, -0.4));
  c.fillStyle = hg;
  c.fill();
  c.strokeStyle = "rgba(255,255,255,0.5)";
  c.stroke();
  c.beginPath();
  c.ellipse(6, 0, 6.8, 3.5, 0, 0, TAU);
  const cg = c.createLinearGradient(0, -3.5, 0, 3.5);
  cg.addColorStop(0, "#f2fdff");
  cg.addColorStop(0.4, "#7fd4ff");
  cg.addColorStop(1, "#163f5d");
  c.fillStyle = cg;
  c.fill();
}
/** A flame pointing left from x = 0, one unit long; drawn scaled to the burn length. */
function paintFlame(c, col) {
  c.translate(16, 0);
  const g = c.createLinearGradient(0, 0, -32, 0);
  g.addColorStop(0, "rgba(255,255,255,0.95)");
  g.addColorStop(0.3, rgba(shade(col, 0.45), 0.85));
  g.addColorStop(1, rgba(col, 0));
  c.fillStyle = g;
  c.beginPath();
  c.moveTo(0, -3);
  c.quadraticCurveTo(-19, -2.2, -32, 0);
  c.quadraticCurveTo(-19, 2.2, 0, 3);
  c.closePath();
  c.fill();
}

function drawShip(f, p, s) {
  const { ctx, time: t } = f;
  const col = p.color || "#54c2d1", safe = p.invulnerable > 0 && s.phase === "play";
  // A just-returned ship blinks while it cannot be hurt.
  const alpha = safe ? 0.55 + 0.45 * Math.abs(Math.sin(t * 14)) : 1;
  drawGlow(ctx, p.x, p.y, 46, col, 0.32 * alpha);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.aim || 0);
  ctx.globalCompositeOperation = "lighter";
  const burn = p.dash > 0 ? 2.1 : 1;
  for (const sy of [-6.5, 6.5]) {
    const L = (15 + 6 * Math.sin(t * 43 + sy * 3 + p.x * 0.05)) * burn;
    ctx.save();
    ctx.translate(-18, sy);
    ctx.scale(L / 32, 1);
    ctx.globalAlpha *= alpha;
    const image = orbitSprite(f, "flame:" + col, 32, 8, (c) => paintFlame(c, col));
    if (image) ctx.drawImage(image, -32, -4, 32, 8);
    ctx.restore();
  }
  ctx.globalCompositeOperation = "source-over";
  ctx.restore();
  sprite(f, "ship:" + col, 64, 64, (c) => paintShipBody(c, col), p.x, p.y, p.aim || 0, alpha);
  const flash = f.flash(`ship:${p.id}`);
  if (flash > 0) drawGlow(ctx, p.x, p.y, 44, "#ffffff", flash);
}

function paintShieldBubble(c, r) {
  const g = c.createRadialGradient(0, 0, r * 0.5, 0, 0, r);
  g.addColorStop(0, "rgba(120,220,255,0)");
  g.addColorStop(0.8, "rgba(120,220,255,0.18)");
  g.addColorStop(1, "rgba(190,245,255,0.65)");
  c.fillStyle = g;
  c.beginPath();
  c.arc(0, 0, r, 0, TAU);
  c.fill();
}
function drawShield(f, p, t) {
  const { ctx } = f, r = 42;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  sprite(f, "shield", r * 2 + 4, r * 2 + 4, (c) => paintShieldBubble(c, r), p.x, p.y);
  ctx.translate(p.x, p.y);
  ctx.strokeStyle = "rgba(200,248,255,0.85)";
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = t * 1.8 + (i / 6) * TAU;
    ctx.moveTo(Math.cos(a) * (r - 1), Math.sin(a) * (r - 1));
    ctx.arc(0, 0, r - 1, a, a + 0.55);
  }
  ctx.stroke();
  // How much shield is left, as a ring that shrinks.
  ctx.strokeStyle = p.charge < 25 ? "rgba(255,150,120,0.9)" : "rgba(160,235,255,0.75)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, r + 5, -Math.PI / 2, -Math.PI / 2 + TAU * clamp((p.charge ?? 100) / 100, 0, 1));
  ctx.stroke();
  ctx.restore();
}

function paintDrone(c) {
  c.beginPath();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * TAU, r = i % 2 ? 9.5 : 16.5;
    const px = Math.cos(a) * r, py = Math.sin(a) * r;
    i ? c.lineTo(px, py) : c.moveTo(px, py);
  }
  c.closePath();
  const g = c.createRadialGradient(0, 0, 2, 0, 0, 17);
  g.addColorStop(0, "#9a3aa6");
  g.addColorStop(1, "#2b0b34");
  c.fillStyle = g;
  c.fill();
  c.strokeStyle = "#ff6ad5";
  c.lineWidth = 1.5;
  c.stroke();
  c.strokeStyle = "rgba(255,150,225,0.55)";
  c.beginPath();
  c.arc(0, 0, 7.5, 0, TAU);
  c.stroke();
  const core = c.createRadialGradient(0, 0, 0, 0, 0, 5.5);
  core.addColorStop(0, "#ffffff");
  core.addColorStop(0.5, "#ff9ae0");
  core.addColorStop(1, "#ff2fb0");
  c.fillStyle = core;
  c.beginPath();
  c.arc(0, 0, 5, 0, TAU);
  c.fill();
}
function drawDrone(f, e) {
  const { ctx } = f, t = f.time + (e.id || 0) * 0.71;
  drawGlow(ctx, e.x, e.y, 34, "#ff3fb4", 0.42);
  sprite(f, "drone", 40, 40, paintDrone, e.x, e.y, t * 0.9, 1, 1 + Math.sin(t * 4) * 0.05);
  const flash = f.flash(`enemy:${e.id}`);
  if (flash > 0) drawGlow(ctx, e.x, e.y, 30, "#ffffff", flash);
}

function paintCharger(c) {
  c.beginPath();
  c.moveTo(19, 0);
  c.lineTo(-9, -15);
  c.lineTo(-4, -5);
  c.lineTo(-12, 0);
  c.lineTo(-4, 5);
  c.lineTo(-9, 15);
  c.closePath();
  const g = c.createLinearGradient(-10, -14, 14, 10);
  g.addColorStop(0, "#ffc067");
  g.addColorStop(0.5, "#e5521f");
  g.addColorStop(1, "#7a1d0e");
  c.fillStyle = g;
  c.fill();
  c.strokeStyle = "#ffd9a0";
  c.lineWidth = 1.3;
  c.stroke();
  c.strokeStyle = "rgba(40,8,4,0.65)";
  c.lineWidth = 1.6;
  c.beginPath();
  c.moveTo(10, -3);
  c.lineTo(-3, -10);
  c.moveTo(10, 3);
  c.lineTo(-3, 10);
  c.stroke();
  c.fillStyle = "#fff36b";
  c.beginPath();
  c.arc(7, 0, 3, 0, TAU);
  c.fill();
}
function drawCharger(f, e, s) {
  const { ctx } = f, t = f.time + (e.id || 0) * 0.37, ang = e.aim ?? Math.atan2(s.core.y - e.y, s.core.x - e.x);
  const winding = e.state === "windup", rushing = e.state === "rush";
  if (winding) {
    // The charge line: where it is about to go.
    ctx.save();
    ctx.strokeStyle = `rgba(255,120,60,${0.35 + 0.35 * Math.abs(Math.sin(t * 12))})`;
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 8]);
    ctx.beginPath();
    ctx.moveTo(e.x, e.y);
    ctx.lineTo(s.core.x, s.core.y);
    ctx.stroke();
    ctx.restore();
  }
  drawGlow(ctx, e.x, e.y, winding ? 46 : 34, "#ff7a2a", winding ? 0.6 + 0.3 * Math.sin(t * 20) : 0.45);
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.rotate(ang);
  ctx.globalCompositeOperation = "lighter";
  const L = (14 + 5 * Math.sin(t * 50)) * (rushing ? 2.4 : 1);
  ctx.translate(-6, 0);
  ctx.scale(L / 32, 1.3);
  const flame = orbitSprite(f, "flame:#ff8a3c", 32, 8, (c) => paintFlame(c, "#ff8a3c"));
  if (flame) ctx.drawImage(flame, -32, -4, 32, 8);
  ctx.restore();
  sprite(f, "charger", 44, 44, paintCharger, e.x, e.y, ang);
  const flash = f.flash(`enemy:${e.id}`);
  if (flash > 0) drawGlow(ctx, e.x, e.y, 30, "#ffffff", flash);
}

function paintGunship(c) {
  // A heavy beetle: shell, two side pods and a glowing cannon at the front (+x).
  for (const sy of [-1, 1]) {
    c.fillStyle = "#3b1a52";
    c.beginPath();
    c.ellipse(-4, sy * 15, 12, 6.5, sy * 0.35, 0, TAU);
    c.fill();
    c.strokeStyle = "#c483ff";
    c.lineWidth = 1.2;
    c.stroke();
  }
  c.fillStyle = "#26103a";
  roundRect(c, 8, -4, 18, 8, 3);
  c.fill();
  c.fillStyle = "#ffb347";
  c.fillRect(22, -2.5, 5, 5);
  c.beginPath();
  c.ellipse(-2, 0, 20, 14, 0, 0, TAU);
  const g = c.createLinearGradient(-20, -14, 14, 14);
  g.addColorStop(0, "#d79bff");
  g.addColorStop(0.45, "#7b3cc4");
  g.addColorStop(1, "#2a0f46");
  c.fillStyle = g;
  c.fill();
  c.strokeStyle = "#f1d4ff";
  c.lineWidth = 1.4;
  c.stroke();
  c.strokeStyle = "rgba(30,6,50,0.7)";
  c.lineWidth = 1.6;
  c.beginPath();
  c.moveTo(-20, 0);
  c.lineTo(14, 0);
  c.stroke();
  c.fillStyle = "#ffd36b";
  for (const sy of [-6, 6]) {
    c.beginPath();
    c.arc(8, sy, 2.4, 0, TAU);
    c.fill();
  }
}
function drawGunship(f, e, s) {
  const { ctx } = f, t = f.time + (e.id || 0) * 0.53;
  if (e.charging && s.phase === "play") {
    // Aim line toward what it is about to shoot: the reactor or a ship.
    const target = e.target === "core" ? s.core : s.ships.find((p) => p.id === e.target) || s.core;
    ctx.save();
    ctx.strokeStyle = "rgba(255,140,70,0.55)";
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 9]);
    ctx.beginPath();
    ctx.moveTo(e.x, e.y);
    ctx.lineTo(target.x, target.y);
    ctx.stroke();
    ctx.restore();
    drawGlow(ctx, e.x + Math.cos(e.aim) * 28, e.y + Math.sin(e.aim) * 28, 26, "#ff8a3c", 0.5 + 0.4 * Math.sin(t * 22));
  }
  drawGlow(ctx, e.x, e.y, 46, "#a35cff", 0.35);
  sprite(f, "gunship", 64, 64, paintGunship, e.x, e.y, e.aim || 0);
  if (e.max > 1 && e.hp < e.max) healthPips(ctx, e.x, e.y - 34, e.hp, e.max, "#d7a6ff");
  const flash = f.flash(`enemy:${e.id}`);
  if (flash > 0) drawGlow(ctx, e.x, e.y, 38, "#ffffff", flash);
}

function paintMother(c) {
  // A hive ship: six pods around a dark shell and one orange eye.
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU;
    c.fillStyle = "#4a1650";
    c.beginPath();
    c.ellipse(Math.cos(a) * 44, Math.sin(a) * 44, 14, 9, a, 0, TAU);
    c.fill();
    c.strokeStyle = "#ff7ad9";
    c.lineWidth = 1.5;
    c.stroke();
  }
  hexPath(c, 0, 0, 46, Math.PI / 6);
  const g = c.createRadialGradient(-12, -14, 6, 0, 0, 50);
  g.addColorStop(0, "#c25bd6");
  g.addColorStop(0.55, "#5c1a6e");
  g.addColorStop(1, "#1f0727");
  c.fillStyle = g;
  c.fill();
  c.strokeStyle = "#ffb0ee";
  c.lineWidth = 2;
  c.stroke();
  hexPath(c, 0, 0, 30, 0);
  c.strokeStyle = "rgba(255,170,230,0.45)";
  c.lineWidth = 1.5;
  c.stroke();
  const eye = c.createRadialGradient(0, 0, 1, 0, 0, 15);
  eye.addColorStop(0, "#fff6c8");
  eye.addColorStop(0.4, "#ffb347");
  eye.addColorStop(1, "#c2410c");
  c.fillStyle = eye;
  c.beginPath();
  c.arc(0, 0, 14, 0, TAU);
  c.fill();
}
function drawMother(f, e, s) {
  const { ctx } = f, t = f.time;
  if (e.charging && s.phase === "play") drawGlow(ctx, e.x, e.y, 120, "#ff8a3c", 0.35 + 0.3 * Math.sin(t * 18));
  drawGlow(ctx, e.x, e.y, 130, "#ff3fb4", 0.3);
  sprite(f, "mother", 128, 128, paintMother, e.x, e.y, t * 0.25);
  drawGlow(ctx, e.x, e.y, 26, "#ffd36b", 0.5 + 0.3 * Math.sin(t * 5));
  const flash = f.flash(`enemy:${e.id}`);
  if (flash > 0) drawGlow(ctx, e.x, e.y, 80, "#ffffff", flash * 0.8);
}

function healthPips(ctx, x, y, hp, max, color) {
  const w = Math.min(9, 46 / max), total = w * max + (max - 1) * 3;
  for (let i = 0; i < max; i++) {
    ctx.fillStyle = i < hp ? color : "rgba(255,255,255,0.2)";
    ctx.fillRect(x - total / 2 + i * (w + 3), y, w, 4);
  }
}

function paintBolt(c, inner, outer) {
  const g = c.createRadialGradient(0, 0, 0, 0, 0, 12);
  g.addColorStop(0, "#ffffff");
  g.addColorStop(0.3, inner);
  g.addColorStop(0.65, rgba(outer, 0.5));
  g.addColorStop(1, rgba(outer, 0));
  c.fillStyle = g;
  c.beginPath();
  c.arc(0, 0, 12, 0, TAU);
  c.fill();
}
function drawBolts(f, bolts) {
  const { ctx, time: t } = f;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  for (const b of bolts) {
    const back = b.reflected ? "#9fe8ff" : "#ff7a2a", key = b.reflected ? "bolt:back" : "bolt";
    const speed = Math.hypot(b.vx, b.vy) || 1, ux = b.vx / speed, uy = b.vy / speed;
    ctx.strokeStyle = rgba(back, 0.35);
    ctx.lineWidth = 7;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(b.x - ux * 26, b.y - uy * 26);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    sprite(f, key, 24, 24, (c) => paintBolt(c, b.reflected ? "#c8f6ff" : "#ffd36b", back), b.x, b.y, 0, 1, 1.15 + 0.12 * Math.sin(t * 20 + b.id));
  }
  ctx.restore();
}

function drawTracers(ctx, bullets) {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";
  for (const b of bullets) {
    const tx = b.x - b.vx * 0.022, ty = b.y - b.vy * 0.022;
    ctx.strokeStyle = rgba(b.color || "#ffffff", 0.45);
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.strokeStyle = rgba(shade(b.color || "#ffffff", 0.75), 1);
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(tx + (b.x - tx) * 0.35, ty + (b.y - ty) * 0.35);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.restore();
}

function paintKit(c) {
  const g = c.createRadialGradient(0, 0, 4, 0, 0, 20);
  g.addColorStop(0, "rgba(125,255,176,0.55)");
  g.addColorStop(1, "rgba(125,255,176,0)");
  c.fillStyle = g;
  c.beginPath();
  c.arc(0, 0, 20, 0, TAU);
  c.fill();
  c.fillStyle = "#0f3d27";
  c.beginPath();
  c.arc(0, 0, 13, 0, TAU);
  c.fill();
  c.strokeStyle = "#7dffb0";
  c.lineWidth = 2;
  c.stroke();
  c.fillStyle = "#7dffb0";
  c.fillRect(-2.6, -8, 5.2, 16);
  c.fillRect(-8, -2.6, 16, 5.2);
}
function drawKits(f, kits) {
  const { ctx, time: t } = f;
  for (const k of kits) {
    const fade = clamp(k.life / 2, 0, 1), blink = k.life < 2 ? 0.5 + 0.5 * Math.abs(Math.sin(t * 10)) : 1;
    drawGlow(ctx, k.x, k.y, 40, "#7dffb0", 0.35 * fade);
    sprite(f, "kit", 44, 44, paintKit, k.x, k.y, 0, fade * blink, 1 + 0.08 * Math.sin(t * 5 + k.id));
  }
}

// An arriving group: arrows at the edge it comes in from.
function drawWarnings(f, s) {
  const { ctx, time: t } = f;
  for (const w of s.warnings || []) {
    const left = (w.arrive ?? 0) - (s.time ?? 0), pulse = 0.55 + 0.45 * Math.abs(Math.sin(t * 7));
    const color = w.kind === "mother" ? "#ff5fd2" : w.kind === "gunship" ? "#c483ff" : w.kind === "charger" ? "#ff8a3c" : "#ff5fae";
    drawGlow(ctx, w.x, w.y, w.kind === "mother" ? 150 : 90, color, 0.45 * pulse);
    ctx.save();
    ctx.translate(w.x, w.y);
    ctx.rotate(w.angle + Math.PI);
    // A bright band along the edge, and arrows marching in from it.
    ctx.strokeStyle = rgba(color, 0.75 * pulse);
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(-26, 0, 44, -0.75, 0.75);
    ctx.stroke();
    ctx.fillStyle = rgba(color, 0.95 * pulse);
    for (let i = 0; i < 3; i++) {
      const x = i * 20 - (left > 0 ? ((t * 60) % 20) : 0);
      ctx.beginPath();
      ctx.moveTo(x + 14, 0);
      ctx.lineTo(x - 5, -17);
      ctx.lineTo(x + 1, 0);
      ctx.lineTo(x - 5, 17);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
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
  ctx.fillStyle = "rgba(6,12,26,0.74)";
  roundRect(ctx, x, y, w, h, 10);
  ctx.fill();
  ctx.strokeStyle = "rgba(111,227,255,0.22)";
  ctx.lineWidth = 1;
  roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 10);
  ctx.stroke();
  ctx.fillStyle = accent;
  ctx.fillRect(x + 12, y, w - 24, 2);
}

function drawArenaHud(f, s) {
  const { ctx } = f;
  const L = 9, W = 84, cx = L + W / 2;
  // Wave, with how much of it is left.
  hudCard(ctx, L, 12, W, 140);
  caps(ctx, "WAVE", cx, 33, "#6fe3ff", 15, "center");
  bigText(ctx, String(s.wave), cx, 78, 58, "#ffffff", { depth: 3, edge: "#1d4a63" });
  caps(ctx, `OF ${s.maxWaves}`, cx, 118, "#9fb6d4", 15, "center");
  const done = s.between > 0 || s.phase === "end" ? 1 : 1 - clamp((s.waveLeft ?? 0) / Math.max(1, s.waveTotal ?? 1), 0, 1);
  ctx.fillStyle = "rgba(120,140,160,0.25)";
  roundRect(ctx, L + 12, 136, W - 24, 6, 3);
  ctx.fill();
  ctx.fillStyle = "#6fe3ff";
  roundRect(ctx, L + 12, 136, (W - 24) * done, 6, 3);
  ctx.fill();
  // Reactor.
  const frac = clamp((s.core.hp ?? 0) / (s.core.max || 20), 0, 1), col = coreColor(frac);
  const danger = frac <= 0.3 && s.phase === "play" ? 0.5 + 0.5 * Math.sin(f.time * 10) : 0;
  hudCard(ctx, L, 162, W, 150, rgba(col, 0.75 + 0.25 * danger));
  caps(ctx, "REACTOR", cx, 183, col, 14, "center");
  drawText(ctx, `${Math.round(frac * 100)}%`, cx, 218, { size: 28, weight: 900, color: danger ? mix("#ffffff", "#ff6b6b", danger) : "#ffffff", align: "center", family: FONTS.display });
  for (let i = 0; i < 10; i++) {
    ctx.fillStyle = i < Math.ceil(frac * 10) ? col : "rgba(120,140,160,0.25)";
    roundRect(ctx, L + 14, 290 - i * 6.2, W - 28, 4.4, 1.5);
    ctx.fill();
  }
  // Team score.
  const team = s.ships.reduce((a, p) => a + (p.score || 0), 0);
  hudCard(ctx, L, 636, W, 72, "rgba(255,209,102,0.7)");
  caps(ctx, "SCORE", cx, 656, "#ffd166", 14, "center");
  drawText(ctx, String(team), cx, 687, { size: 24, weight: 900, color: "#ffffff", align: "center", family: FONTS.display, maxWidth: W - 10 });
  // Crew: one card each, hull pips and kills.
  const R = SCREEN_W - L - W;
  s.ships.forEach((p, i) => {
    const y = 12 + i * 90, down = p.respawn > 0, col2 = p.color || "#fff";
    hudCard(ctx, R, y, W, 82, rgba(col2, 0.85));
    drawText(ctx, p.name, R + W / 2, y + 19, { size: 15, weight: 800, color: "#ffffff", align: "center", maxWidth: W - 12 });
    const badge = connectionBadge(p);
    if (badge) drawText(ctx, badge, R + W / 2, y + 34, { size: 11, weight: 600, color: p.connection?.state === "reconnecting" ? "#aab4c8" : "#d8e3ee", align: "center", maxWidth: W - 10 });
    shipIcon(ctx, R + 20, y + 49, 22, col2, down ? 0.35 : 1);
    if (down) drawText(ctx, `${Math.ceil(p.respawn)}s`, R + W - 12, y + 50, { size: 18, weight: 900, color: "#ffb3b3", align: "right" });
    else drawText(ctx, String(p.kills || 0), R + W - 12, y + 50, { size: 22, weight: 900, color: col2, align: "right", family: FONTS.display });
    for (let k = 0; k < 3; k++) {
      ctx.fillStyle = k < Math.max(0, p.hp) && !down ? "#7dffb0" : "rgba(140,160,180,0.3)";
      roundRect(ctx, R + 14 + k * 20, y + 69, 16, 5, 2);
      ctx.fill();
    }
  });
  // The mothership's health, while it is out.
  const mother = s.enemies.find((e) => e.kind === "mother");
  if (mother && s.phase === "play") {
    const w = 480, x = 640 - w / 2, y = 22, k = clamp(mother.hp / (mother.max || 1), 0, 1);
    ctx.fillStyle = "rgba(10,6,20,0.82)";
    roundRect(ctx, x - 14, y - 12, w + 28, 40, 12);
    ctx.fill();
    caps(ctx, "MOTHERSHIP", x, y + 2, "#ff9ae0", 14);
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    roundRect(ctx, x + 116, y - 3, w - 116, 10, 5);
    ctx.fill();
    ctx.fillStyle = "#ff5fd2";
    roundRect(ctx, x + 116, y - 3, (w - 116) * k, 10, 5);
    ctx.fill();
  }
}

/** Key names for the opening line: the phone's own labels, the keyboard's keys, or both. */
function orbitKeys(s) {
  const people = (s.ships || []).filter((p) => !p.bot), keyboard = (p) => p.id === "keyboard" || p.source === "keyboard";
  const kb = people.length > 0 && people.every(keyboard), mixed = !kb && people.some(keyboard);
  return {
    move: kb ? "Arrows" : mixed ? "Stick / Arrows" : "Stick",
    fire: kb ? "Space" : mixed ? "FIRE / Space" : "FIRE",
    shield: kb ? "Shift" : mixed ? "SHIELD / Shift" : "SHIELD",
  };
}
// One short line at a time: how to shoot at the start, the shield when the first enemy shot
// flies, and the repair cross when the first one drops.
function orbitHint(s) {
  if (s.phase === "countdown") return { items: [["FLY", "move"], ["SHOOT", "fire"]], alpha: 1 };
  if (s.phase !== "play") return null;
  const t = s.time ?? 0, seen = s.seen || {}, show = (at, length) => at !== undefined && t >= at && t < at + length;
  if (show(seen.bolt, 6) && !(seen.block < t)) return { items: [["KNOCKS SHOTS BACK", "shield"]], alpha: clamp(seen.bolt + 6 - t, 0, 1) };
  if (show(seen.kit, 5)) return { items: [["FLY THROUGH IT TO FIX THE REACTOR", "kit"]], alpha: clamp(seen.kit + 5 - t, 0, 1) };
  if (t < 6) return { items: [["FLY", "move"], ["SHOOT", "fire"]], alpha: clamp(6 - t, 0, 1) };
  return null;
}
function drawOrbitHint(f, s) {
  const hint = orbitHint(s);
  if (!hint || hint.alpha <= 0) return;
  const { ctx } = f, keys = orbitKeys(s);
  ctx.save();
  ctx.globalAlpha *= hint.alpha;
  ctx.font = `800 17px ${FONTS.ui}`;
  const chips = hint.items.map(([label, key]) => {
    const name = key === "kit" ? "+" : keys[key];
    const chip = key === "kit" ? 30 : ctx.measureText(name).width + 22;
    return { label, key, name, chip, width: chip + 10 + ctx.measureText(label).width + label.length };
  });
  const gap = 30, total = chips.reduce((a, c) => a + c.width, 0) + gap * (chips.length - 1) + 40;
  let x = 640 - total / 2;
  ctx.fillStyle = "rgba(8,12,24,0.86)";
  roundRect(ctx, x, 664, total, 42, 21);
  ctx.fill();
  ctx.strokeStyle = "rgba(111,227,255,0.35)";
  ctx.lineWidth = 1.5;
  roundRect(ctx, x + 0.75, 664.75, total - 1.5, 40.5, 20.25);
  ctx.stroke();
  x += 20;
  for (const c of chips) {
    ctx.fillStyle = c.key === "kit" ? "#7dffb0" : c.key === "shield" ? "#7fd4ff" : c.key === "fire" ? "#ffd166" : "#c9d3e6";
    roundRect(ctx, x, 671, c.chip, 28, 9);
    ctx.fill();
    drawText(ctx, c.name, x + c.chip / 2, 685.5, { size: c.key === "kit" ? 22 : 15, weight: 900, color: "#0c1220", align: "center" });
    drawText(ctx, c.label, x + c.chip + 10, 685.5, { size: 17, weight: 800, color: "#ffffff", spacing: 1 });
    x += c.width + gap;
  }
  ctx.restore();
}

function drawArena(f, s) {
  const { ctx } = f, over = s.phase === "end";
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
  if (!over) {
    drawWarnings(f, s);
    drawKits(f, s.kits || []);
  }
  // Without the scene, effects are drawn as short rings; the scene draws its own.
  if (!f.fx && !over) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const e of s.effects || []) {
      const k = clamp(1 - e.life / 0.35, 0, 1);
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = e.color || "#ffffff";
      ctx.lineWidth = 4 * (1 - k) + 1;
      ctx.beginPath();
      ctx.arc(e.x, e.y, 8 + 44 * ease.out(k), 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
  }
  if (!over) {
    for (const e of s.enemies) {
      if (e.kind === "mother") drawMother(f, e, s);
      else if (e.kind === "gunship") drawGunship(f, e, s);
      else if (e.kind === "charger") drawCharger(f, e, s);
      else drawDrone(f, e, s);
    }
    drawTracers(ctx, s.bullets || []);
  }
  s.ships.forEach((p, i) => {
    if (p.hp > 0 && !(p.respawn > 0)) {
      drawShip(f, p, s);
      if (p.shield && !over) drawShield(f, p, f.time + i);
    } else if (p.respawn > 0 && !over) {
      // Return beacon beside the reactor.
      const a = -Math.PI / 2 + (i / Math.max(1, s.ships.length)) * TAU;
      const bx = s.core.x + Math.cos(a) * 70, by = s.core.y + Math.sin(a) * 70;
      ctx.strokeStyle = rgba(p.color || "#fff", 0.35);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(bx, by, 15, 0, TAU);
      ctx.stroke();
      ctx.strokeStyle = p.color || "#fff";
      ctx.beginPath();
      ctx.arc(bx, by, 15, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(1 - p.respawn / 3, 0, 1));
      ctx.stroke();
      shipIcon(ctx, bx, by, 14, p.color || "#fff", 0.55 + 0.45 * Math.sin(f.time * 8));
    }
  });
  if (!over) drawBolts(f, s.bolts || []);
  f.layer("air");
  // Name tags and hull pips; a tag that would cover another one moves up a line.
  if (!over) {
    const placed = [];
    for (const p of s.ships) {
      if (!(p.hp > 0) || p.respawn > 0) continue;
      let y = p.y - 40;
      for (let guard = 0; guard < 6 && placed.some((q) => Math.abs(q.x - p.x) < 64 && Math.abs(q.y - y) < 16); guard++) y -= 16;
      placed.push({ x: p.x, y });
      drawText(ctx, p.name, p.x, y, { size: 14, weight: 800, color: p.color ? mix(p.color, "#ffffff", 0.55) : "#ffffff", align: "center", stroke: "rgba(4,8,18,0.9)", strokeWidth: 3.5, maxWidth: 120 });
      healthPips(ctx, p.x, p.y + 30, p.hp, 3, p.color || "#fff");
    }
  }
  ctx.restore();
  ctx.restore();
  drawArenaHud(f, s);
  drawOrbitHint(f, s);
  f.layer("hud");
  drawCountdown(f, s, "#6fe3ff");
  if (over) {
    const r = s.result || {};
    const title = r.won ? "REACTOR SAVED" : r.reason === "time" ? "OUT OF TIME" : r.reason === "crew" ? "CREW LEFT" : "REACTOR LOST";
    const rows = scoreRows(s, [...(r.scores || [])].sort((a, b) => (b.score || 0) - (a.score || 0)), (x) => `${x.score || 0} pts`);
    const keys = orbitKeys(s);
    drawResults(f, {
      title,
      subtitle: r.won ? `All ${s.maxWaves} waves cleared` : `Lost on wave ${r.wave ?? s.wave} of ${s.maxWaves}`,
      accent: r.won ? "#7dffd4" : "#ff7b7b",
      rows,
      podium: true,
      dim: 0.78,
      note: keys.fire === "Space" ? "Press Enter to play again." : keys.fire === "FIRE" ? "Press START on your phone to play again." : "Press START on a phone, or Enter, to play again.",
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
  const base = tableSprite(f, key, size, size, (c) => paintPortrait(c, R, color, variant));
  if (alive || !base) return base;
  return tableSprite(f, key + ":out", size, size, (c) => {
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

function paintBrassPanel(ctx, x, y, w, h) {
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
/** The table's HUD panel: painted once (shadow included) into a sprite; with a frame `f`. */
function brassPanel(ctx, x, y, w, h, f) {
  const sprite = f && tableSprite(f, `brass:${w}x${h}`, w + 40, h + 40, (c) => paintBrassPanel(c, 20, 20, w, h));
  if (sprite) ctx.drawImage(sprite, x - 20, y - 20, w + 40, h + 40);
  else paintBrassPanel(ctx, x, y, w, h);
}

// The table's public story, drawn from state alone: who points at whom by day, how many watched
// each guest at night, and the turned role card of everyone who has left. Timed reveals use the
// scene's phaseAge; without the scene every reveal is drawn settled.
const VAMPIRE_WORDS = { vampire: "THE VAMPIRE", seer: "THE SEER", villager: "A VILLAGER" };
// The table keeps its own sprites (portraits, plaques): an eight-seat table with people out needs
// more than the shared ten-entry layer cache holds, and a miss repaints a portrait every frame.
const tableSprites = new Map();
function tableSprite(f, key, w, h, paint) {
  const { ctx, px } = f;
  const pw = Math.max(1, Math.round(w * px)), ph = Math.max(1, Math.round(h * px));
  const id = `${key}@${pw}x${ph}`;
  let layer = tableSprites.get(id);
  if (layer === undefined) {
    layer = makeCanvas(pw, ph, ctx);
    if (layer) {
      const lc = layer.getContext("2d");
      lc.scale(pw / w, ph / h);
      paint(lc);
    }
    if (tableSprites.size >= 64) tableSprites.delete(tableSprites.keys().next().value);
  } else tableSprites.delete(id);
  tableSprites.set(id, layer);
  return layer;
}
function seatPlaque(f, name, alive) {
  // Plaques are sprites: their gradient and text are painted once per name and state.
  return tableSprite(f, `plaque:${name}:${alive ? 1 : 0}`, 136, 34, (c) => {
    const pw = 128, ph = 26;
    c.fillStyle = "rgba(0,0,0,0.45)";
    roundRect(c, 6, 7, pw, ph, 5);
    c.fill();
    const plaque = c.createLinearGradient(0, 4, 0, 4 + ph);
    plaque.addColorStop(0, alive ? "#e9c77d" : "#7d756c");
    plaque.addColorStop(1, alive ? "#93682b" : "#4e4842");
    c.fillStyle = plaque;
    roundRect(c, 4, 4, pw, ph, 5);
    c.fill();
    drawText(c, name, 4 + pw / 2, 4 + ph / 2 + 1, { size: 16, weight: 700, color: alive ? "#2a1606" : "#2b2725", align: "center", family: FONTS.serif, maxWidth: pw - 14 });
  });
}
/** A HUD glass panel painted once (with its blurred shadow) and then drawn as one image. */
function cachedPanel(f, x, y, w, h, o = {}) {
  const pad = 24, key = `panel:${w}x${h}:${o.fill}:${o.stroke}:${o.accent}:${o.r}`;
  const sprite = tableSprite(f, key, w + pad * 2, h + pad * 2, (c) => glassPanel(c, pad, pad, w, h, o));
  if (sprite) f.ctx.drawImage(sprite, x - pad, y - pad, w + pad * 2, h + pad * 2);
  else glassPanel(f.ctx, x, y, w, h, o);
}

/** One centred line of text over a hard drop shadow: two plain fills, no per-frame blur. */
function shadowedLine(f, text, x, y, o) {
  const { shadow, ...plain } = o;
  drawText(f.ctx, text, x + 1, y + 2.5, { ...plain, align: "center", color: "rgba(8,3,6,0.85)" });
  drawText(f.ctx, text, x, y, { ...plain, align: "center" });
}

/** Point on a quadratic curve and the curve's first part up to t (de Casteljau). */
function quadPart(ax, ay, cx, cy, bx, by, t) {
  const q1x = ax + (cx - ax) * t, q1y = ay + (cy - ay) * t;
  const q2x = cx + (bx - cx) * t, q2y = cy + (by - cy) * t;
  return [q1x, q1y, q1x + (q2x - q1x) * t, q1y + (q2y - q1y) * t];
}
function drawPointer(ctx, from, to, color, grow, alpha) {
  const [ax0, ay0] = from, [bx0, by0] = to;
  const dx = bx0 - ax0, dy = by0 - ay0, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
  // Leave the portraits clear, and bow to the left of travel so two people pointing at each other
  // draw two separate curves.
  const ax = ax0 + ux * 56, ay = ay0 + uy * 56, bx = bx0 - ux * 64, by = by0 - uy * 64;
  const cx = (ax + bx) / 2 - uy * d * 0.16, cy = (ay + by) / 2 + ux * d * 0.16;
  const [qx, qy, ex, ey] = quadPart(ax, ay, cx, cy, bx, by, grow);
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.quadraticCurveTo(qx, qy, ex, ey);
  ctx.strokeStyle = "rgba(10,4,8,0.6)";
  ctx.lineWidth = 10;
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = 5.5;
  ctx.stroke();
  // Arrowhead along the curve's direction at its tip.
  const tx = ex - qx, ty = ey - qy, tl = Math.hypot(tx, ty) || 1, hx = tx / tl, hy = ty / tl;
  ctx.beginPath();
  ctx.moveTo(ex + hx * 12, ey + hy * 12);
  ctx.lineTo(ex - hx * 9 - hy * 11, ey - hy * 9 + hx * 11);
  ctx.lineTo(ex - hx * 9 + hy * 11, ey - hy * 9 - hx * 11);
  ctx.closePath();
  ctx.fillStyle = "rgba(10,4,8,0.6)";
  ctx.lineWidth = 4;
  ctx.strokeStyle = "rgba(10,4,8,0.6)";
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}
function countBadge(ctx, x, y, n, hot, t) {
  if (hot) drawGlow(ctx, x, y, 30, "#ff2a3c", 0.55 + 0.25 * Math.sin(t * 6));
  ctx.fillStyle = "rgba(0,0,0,0.5)";
  ctx.beginPath();
  ctx.arc(x + 1.5, y + 2.5, 18, 0, TAU);
  ctx.fill();
  ctx.fillStyle = hot ? "#d4182f" : "#7a1a28";
  ctx.beginPath();
  ctx.arc(x, y, 18, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = "#f3d39a";
  ctx.lineWidth = 2;
  ctx.stroke();
  drawText(ctx, String(n), x, y + 1, { size: 20, weight: 900, color: "#ffffff", align: "center", family: FONTS.display });
}
function eyeBadge(ctx, x, y, n) {
  ctx.fillStyle = "rgba(14,10,24,0.88)";
  roundRect(ctx, x - 30, y - 15, 60, 30, 15);
  ctx.fill();
  ctx.strokeStyle = "rgba(180,196,255,0.55)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.save();
  ctx.translate(x - 11, y);
  ctx.strokeStyle = "#cfd9ff";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-10, 0);
  ctx.quadraticCurveTo(0, -9, 10, 0);
  ctx.quadraticCurveTo(0, 9, -10, 0);
  ctx.stroke();
  ctx.fillStyle = "#cfd9ff";
  ctx.beginPath();
  ctx.arc(0, 0, 3.4, 0, TAU);
  ctx.fill();
  ctx.restore();
  drawText(ctx, String(n), x + 13, y + 1, { size: 17, weight: 900, color: "#ffffff", align: "center" });
}
/** Seconds into a reveal (verdict or dawn); settled when drawn without the scene. */
function revealAge(f) {
  return f.phaseAge === Infinity ? 99 : f.phaseAge;
}
function vampireTally(points, alive) {
  const tally = {};
  for (const [who, target] of Object.entries(points || {})) if (alive.has(who) && alive.has(target) && who !== target) tally[target] = (tally[target] || 0) + 1;
  const top = Math.max(0, ...Object.values(tally));
  const leaders = Object.keys(tally).filter((id) => tally[id] === top);
  return { tally, lead: top >= 2 && leaders.length === 1 ? leaders[0] : null };
}

function drawVampire(f, s) {
  const { ctx, time: t } = f;
  const n = s.players.length;
  const alive = new Set(s.alive || []);
  const index = new Map(s.players.map((p, i) => [p.id, i]));
  const seat = (id) => seatPosition(index.get(id) ?? 0, n);
  const beat = s.phase === "verdict" || s.phase === "dawn";
  const age = revealAge(f);
  // The person a verdict or a dawn is about; their card turns 1.2 s in.
  const subject = s.phase === "verdict" ? s.verdict?.out : s.phase === "dawn" ? s.dawn?.victim : null;
  const turned = clamp((age - 1.2) / 0.45, 0, 1);
  ctx.save();
  ctx.translate(f.shakeX, f.shakeY);
  staticLayer(f, "vampire", (c) => paintVampireRoom(c));
  f.layer("ground");
  // Lighting: candle pool, night tint and moonlight. Dawn lifts the night over its beat.
  const night = s.phase === "dawn" ? 1 - ease.inOut(clamp(age / 2.4, 0, 1)) : nightAmount(f, s);
  const flick = 1 + 0.045 * Math.sin(t * 7.3) + 0.03 * Math.sin(t * 17.9 + 1.3) + 0.02 * Math.sin(t * 31.7 + 0.4);
  const R = lerp(620, 420, night) * flick;
  let g = ctx.createRadialGradient(640, 372, R * 0.1, 640, 372, R * 1.4);
  g.addColorStop(0, "rgba(10,4,10,0)");
  g.addColorStop(0.45, `rgba(10,4,10,${lerp(0.12, 0.4, night)})`);
  g.addColorStop(1, `rgba(4,2,8,${lerp(0.7, 0.9, night)})`);
  ctx.fillStyle = g;
  ctx.fillRect(-30, -30, SCREEN_W + 60, SCREEN_H + 60);
  if (night > 0.01) {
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

  // Who points at whom: live by day, frozen through the verdict.
  const points = s.phase === "day" ? s.points : s.phase === "verdict" ? s.verdict?.points : null;
  const { tally, lead } = vampireTally(points, s.phase === "verdict" && s.verdict?.out ? new Set([...alive, s.verdict.out]) : alive);
  if (points) {
    const fade = s.phase === "verdict" ? 1 - 0.65 * clamp((age - 0.9) / 0.6, 0, 1) : 1;
    for (const [who, target] of Object.entries(points)) {
      if (!index.has(who) || !index.has(target) || who === target) continue;
      const grow = ease.out(clamp(f.since(`point:${who}`) / 0.35, 0, 1));
      const color = s.players[index.get(who)].color || "#f3d39a";
      drawPointer(ctx, seat(who), seat(target), color, grow, fade * (s.phase === "verdict" && target !== subject ? 0.45 : 1));
    }
  }

  // Seats.
  const roles = s.revealed || null;
  s.players.forEach((p, i) => {
    const [x, y] = seatPosition(i, n);
    const isAlive = alive.has(p.id) || (p.id === subject && turned < 1);
    const sprite = portraitSprite(f, p.color || "#888", i, isAlive);
    if (p.id === subject) drawGlow(ctx, x, y, 120, s.phase === "dawn" ? "#9fb8ff" : "#ff3048", 0.35 + 0.15 * Math.sin(t * 5));
    else if (isAlive) drawGlow(ctx, x, y, 70, p.color || "#888", 0.16 + 0.06 * Math.sin(t * 2 + i));
    if (sprite) ctx.drawImage(sprite, x - 51, y - 51, 102, 102);
    if (!isAlive) {
      // Two red-brown slashes, drawn in when the player falls (at the turn of their card).
      const k = p.id === subject ? clamp((age - 1.2) / 0.5, 0, 1) : clamp(f.since(`out:${p.id}`) / 0.5, 0, 1);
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
    const plaque = seatPlaque(f, p.name, isAlive);
    if (plaque) ctx.drawImage(plaque, x - 68, y + 42, 136, 34);
    // A known role: the card stays face-up on the portrait of everyone who has left the table.
    const known = s.known?.[p.id];
    if (roles) {
      const flip = clamp((f.phaseAge - 0.9 - i * 0.32) / 0.45, 0, 1);
      drawRoleCard(ctx, x, y - 4, roles[p.id], known ? 1 : flip, ((i % 3) - 1) * 0.05);
    } else if (known && p.id === subject) {
      if (turned > 0) drawRoleCard(ctx, x, y - 4, known, turned, ((i % 3) - 1) * 0.05);
    } else if (known) {
      // Afterwards the card sits small on the portrait's corner: faces stay readable.
      ctx.save();
      ctx.translate(x + 40, y + 14);
      ctx.scale(0.5, 0.5);
      drawRoleCard(ctx, 0, 0, known, 1, 0.12);
      ctx.restore();
    }
    if (s.phase === "day" && tally[p.id]) countBadge(ctx, x + 40, y - 38, tally[p.id], lead === p.id, t);
    if (s.phase === "day" && s.watched?.[p.id] && alive.has(p.id)) eyeBadge(ctx, x - 44, y - 40, s.watched[p.id]);
  });
  f.layer("air");
  ctx.restore();

  // Table centre: what to do now, in one line, under the phase.
  if (s.phase !== "end") {
    // The scene announces day and night with a banner first; the title settles in after it.
    const settle = beat ? 1 : f.phaseAge === Infinity ? 1 : clamp((f.phaseAge - 1.7) / 0.35, 0, 1);
    let title, sub, subColor = "#efdcc4";
    if (s.phase === "day") {
      title = s.lastCall ? "EVERYONE HAS POINTED" : `DAY ${s.round}`;
      const eyes = Object.keys(s.watched || {}).length && f.phaseAge !== Infinity && f.phaseAge < 7.5;
      sub = s.lastCall ? "Switch now or never" : lead ? `${s.players[index.get(lead)].name} is out at sundown unless you switch` : eyes ? "The eyes show who was watched last night" : "Point at your suspect on your phone";
      if (lead && !s.lastCall) subColor = "#ffb3b3";
    } else if (s.phase === "night") {
      title = `NIGHT ${s.round}`;
      sub = "Everyone chooses someone on their phone";
    } else if (s.phase === "verdict") {
      title = "SUNDOWN";
    } else {
      title = "DAWN";
    }
    if (settle > 0) {
      ctx.save();
      ctx.globalAlpha *= settle;
      shadowedLine(f, title, 640, 234, { size: 34, weight: 700, color: "#f3d39a", family: FONTS.serif, spacing: 3, shadow: { color: "rgba(0,0,0,0.8)", blur: 10, y: 2 } });
      if (sub) shadowedLine(f, sub, 640, 272, { size: 20, weight: 700, color: subColor, spacing: 0.3, maxWidth: 600, shadow: { color: "rgba(0,0,0,0.8)", blur: 6 } });
      ctx.restore();
    }
    if (s.phase === "night") {
      // One lamp per player still at the table; lit when they have chosen. Who chose stays secret.
      const total = alive.size, w = 22, gap = 12, x0 = 640 - (total * (w + gap) - gap) / 2;
      for (let i = 0; i < total; i++) {
        const lit = i < (s.chosen || 0), x = x0 + i * (w + gap) + w / 2;
        if (lit) drawGlow(ctx, x, 312, 26, "#ffcf7a", 0.6);
        ctx.fillStyle = lit ? "#ffe2a0" : "rgba(255,255,255,0.12)";
        ctx.beginPath();
        ctx.arc(x, 312, 8, 0, TAU);
        ctx.fill();
      }
    }
    if (beat) drawVampireReveal(f, s, subject, age, turned);
  }

  // HUD: phase card and timer.
  brassPanel(ctx, 22, 18, 286, 78, f);
  phaseIcon(ctx, s.phase === "verdict" ? "vote" : s.phase === "dawn" ? "day" : s.phase, 62, 57, t);
  const phaseName = { day: `DAY ${s.round}`, night: `NIGHT ${s.round}`, verdict: "SUNDOWN", dawn: "DAWN", end: "FINAL REVEAL" }[s.phase] || "";
  drawText(ctx, phaseName, 98, 45, { size: 24, weight: 700, color: "#f3d39a", family: FONTS.serif, maxWidth: 196 });
  drawText(ctx, `${alive.size} of ${n} still at the table`, 98, 73, { size: 15, weight: 600, color: "#d6c2b0", maxWidth: 196 });
  if (s.phase === "day" || s.phase === "night") {
    const left = Math.max(0, Math.ceil(s.timer ?? 0));
    const urgent = left <= 5 || s.lastCall;
    brassPanel(ctx, SCREEN_W - 190, 18, 168, 78, f);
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
    const total = s.phase === "night" ? s.nightSeconds : s.daySeconds;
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
    drawText(ctx, String(left), SCREEN_W - 76, 50, { size: 36, weight: 900, color: urgent ? "#ff6b6b" : "#ffffff", align: "center", family: FONTS.display, alpha: urgent ? 0.7 + 0.3 * Math.sin(t * 10) : 1 });
    caps(ctx, "SEC", SCREEN_W - 76, 79, "#d6c2b0", 14, "center");
  }
  // What a guest says floats beside their seat, its tail pointing at them.
  const said = s.said, speaker = said ? index.get(said.by) ?? -1 : -1, sayAge = said ? (s.time ?? 0) - said.at : Infinity;
  if (speaker >= 0 && sayAge < 6.5 && (s.phase === "day" || s.phase === "night")) {
    const [sx, sy] = seatPosition(speaker, n);
    const who = s.players[speaker], text = `“${said.text}”`;
    const textW = Math.min(420, textWidth(ctx, text, 18, 600, FONTS.serif) * 1.04);
    const lines = textW >= 420 ? 2 : 1, bw = textW + 36, bh = 34 + lines * 24;
    const right = sx <= 640;
    const bx = clamp(right ? sx + 62 : sx - 62 - bw, 12, SCREEN_W - 12 - bw);
    let by = clamp(sy - 52 - bh / 2, 104, SCREEN_H - 12 - bh);
    // Never over the centre's title and line: a bubble that would cross them drops below.
    if (bx < 950 && bx + bw > 330 && by < 292 && by + bh > 196) by = 296;
    ctx.fillStyle = "rgba(0,0,0,0.35)";
    roundRect(ctx, bx + 3, by + 5, bw, bh, 14);
    ctx.fill();
    glassPanel(ctx, bx, by, bw, bh, { fill: "rgba(250,240,222,0.96)", stroke: rgba(who.color || "#f0dcc0", 0.9), r: 14, shadow: false });
    ctx.fillStyle = "rgba(250,240,222,0.96)";
    ctx.beginPath();
    const ty = clamp(sy - 30, by + 12, by + bh - 12);
    if (right) { ctx.moveTo(bx + 1, ty - 9); ctx.lineTo(bx - 14, ty + 6); ctx.lineTo(bx + 1, ty + 9); }
    else { ctx.moveTo(bx + bw - 1, ty - 9); ctx.lineTo(bx + bw + 14, ty + 6); ctx.lineTo(bx + bw - 1, ty + 9); }
    ctx.fill();
    drawText(ctx, who.name.toUpperCase(), bx + 18, by + 18, { size: 13, weight: 900, color: shade(who.color || "#8a5a3a", -0.35), spacing: 1.2 });
    if (lines === 1) drawText(ctx, text, bx + 18, by + 44, { size: 18, weight: 600, italic: true, color: "#2a1a12", family: FONTS.serif, maxWidth: bw - 30 });
    else {
      ctx.save();
      ctx.font = `italic 600 18px ${FONTS.serif}`;
      const words = text.split(" ");
      let first = "";
      while (words.length && ctx.measureText(first + words[0] + " ").width < bw - 34) first += words.shift() + " ";
      ctx.restore();
      drawText(ctx, first.trim(), bx + 18, by + 44, { size: 18, weight: 600, italic: true, color: "#2a1a12", family: FONTS.serif, maxWidth: bw - 30 });
      drawText(ctx, words.join(" "), bx + 18, by + 68, { size: 18, weight: 600, italic: true, color: "#2a1a12", family: FONTS.serif, maxWidth: bw - 30 });
    }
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
    bigText(ctx, village ? "THE VILLAGE WINS" : "THE VAMPIRE WINS", 0, 0, 54, accent, { family: FONTS.serif, weight: 700, edge: village ? "#5b3d12" : "#4a0710" });
    ctx.restore();
    const vamp = s.players.find((p) => p.id === s.result?.vampire)?.name || "The vampire";
    const reason = village ? `${vamp} was the vampire. Well found!` : s.result?.reason === "survived" ? `${vamp} outlasted five nights.` : s.result?.reason === "people-out" ? `${vamp} took the last of you.` : `${vamp} now rules the table.`;
    drawText(ctx, reason, 640, 392, { size: 22, weight: 400, italic: true, color: "#ead8c0", align: "center", family: FONTS.serif, alpha: p });
    drawText(ctx, "Play again from your phone", 640, 428, { size: 16, weight: 600, color: "#b9a99f", align: "center", alpha: clamp((f.phaseAge - 2) / 0.6, 0, 1) || (f.phaseAge === Infinity ? 1 : 0) });
  }
  f.layer("top");
}
RENDERERS["midnight-table"] = drawVampire;

/** Sundown and dawn: the spotlight, then the turned card and one line everybody reads aloud. */
function drawVampireReveal(f, s, subject, age, turned) {
  const { ctx } = f;
  const name = subject ? s.players.find((p) => p.id === subject)?.name || "Someone" : "";
  const role = subject ? s.known?.[subject] : null;
  const k = ease.out(clamp((age - 1.35) / 0.45, 0, 1));
  let big, sub, color;
  if (s.phase === "verdict") {
    if (subject) {
      big = age < 1.35 ? `${name.toUpperCase()} IS OUT` : `${name.toUpperCase()} WAS ${VAMPIRE_WORDS[role] || ""}`;
      sub = age < 1.35 ? "" : role === "vampire" ? "The village found the vampire!" : "The vampire is still at the table.";
      color = age < 1.35 ? "#f3d39a" : role === "vampire" ? "#ffd27a" : "#ff6b7a";
    } else {
      big = s.verdict?.reason === "tie" ? "A TIE" : "NOBODY LEAVES";
      sub = s.verdict?.reason === "tie" ? "Nobody leaves today." : s.verdict?.reason === "few" ? "It takes two fingers to send someone out." : "Nobody pointed at anyone.";
      color = "#f3d39a";
    }
  } else if (subject) {
    big = age < 1.35 ? `${name.toUpperCase()} WAS TAKEN` : `${name.toUpperCase()} WAS ${VAMPIRE_WORDS[role] || ""}`;
    sub = age < 1.35 ? "" : "The vampire struck in the night.";
    color = age < 1.35 ? "#cfd9ff" : "#ff6b7a";
  } else {
    big = "EVERYONE SURVIVED";
    sub = "The vampire went hungry tonight.";
    color = "#ffd27a";
  }
  const pop = subject ? (age < 1.35 ? ease.out(clamp(age / 0.35, 0, 1)) : k) : ease.out(clamp(age / 0.4, 0, 1));
  ctx.save();
  ctx.globalAlpha = clamp(pop * 1.4, 0, 1);
  const band = ctx.createLinearGradient(0, 410, 0, 540);
  band.addColorStop(0, "rgba(12,4,8,0)");
  band.addColorStop(0.25, "rgba(12,4,8,0.82)");
  band.addColorStop(0.75, "rgba(12,4,8,0.82)");
  band.addColorStop(1, "rgba(12,4,8,0)");
  ctx.fillStyle = band;
  ctx.fillRect(250, 410, 780, 130);
  ctx.translate(640, 462);
  const sc = lerp(1.25, 1, ease.back(clamp(pop, 0, 1)));
  ctx.scale(sc, sc);
  const size = big.length > 22 ? 36 : 44;
  bigText(ctx, big, 0, 0, size, color, { family: FONTS.serif, weight: 700, edge: "#3a0710" });
  ctx.restore();
  if (sub) drawText(ctx, sub, 640, 508, { size: 19, weight: 400, italic: true, color: "#efdcc4", align: "center", family: FONTS.serif, alpha: clamp(pop * 1.4, 0, 1) });
}

// =======================================================================================
// INK HEIST: shared drawing helper (also used by the phone controller).

/**
 * Draws drawing-game strokes into a rect. strokes: [{color, width, points: [[x, y], ...]}]
 * with x/y in 0..1 of the rect; width is relative to a 700 px wide canvas. Lines are
 * smoothed through segment midpoints.
 */
export function drawStrokes(ctx, strokes, x, y, w, h, widthScale = 1) {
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
    ctx.lineWidth = ((stroke.width || 4) * w * widthScale) / 700;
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

// Ink Heist screen: the sketch large on a desk under a lamp, guesses on the left, the crew on the
// right, and the word's letter tiles across the top.
const PAPER = { x: 236, y: 130, w: 808, h: 539 };
const INK_MAT = { x: 218, y: 106, w: 844, h: 584 };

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
  const M = INK_MAT;
  c.fillStyle = "rgba(0,0,0,0.4)";
  roundRect(c, M.x + 6, M.y + 8, M.w, M.h, 20);
  c.fill();
  const mat = c.createLinearGradient(0, M.y, 0, M.y + M.h);
  mat.addColorStop(0, "#22463a");
  mat.addColorStop(1, "#163127");
  c.fillStyle = mat;
  roundRect(c, M.x, M.y, M.w, M.h, 20);
  c.fill();
  c.setLineDash([6, 5]);
  c.strokeStyle = "rgba(226,196,130,0.45)";
  c.lineWidth = 1.4;
  roundRect(c, M.x + 10, M.y + 10, M.w - 20, M.h - 20, 14);
  c.stroke();
  c.setLineDash([]);
  // Museum floor plan peeking out from under the sketch.
  c.save();
  c.translate(PAPER.x + PAPER.w / 2 + 4, PAPER.y + PAPER.h / 2 + 2);
  c.rotate(-0.035);
  const bw = PAPER.w + 44, bh = PAPER.h + 30;
  c.fillStyle = "rgba(0,0,0,0.35)";
  c.fillRect(-bw / 2 + 6, -bh / 2 + 6, bw, bh);
  c.fillStyle = "#1f4f8a";
  c.fillRect(-bw / 2, -bh / 2, bw, bh);
  c.strokeStyle = "rgba(255,255,255,0.08)";
  c.lineWidth = 1;
  for (let gx = -bw / 2; gx <= bw / 2; gx += 20) {
    c.beginPath();
    c.moveTo(gx, -bh / 2);
    c.lineTo(gx, bh / 2);
    c.stroke();
  }
  for (let gy = -bh / 2; gy <= bh / 2; gy += 20) {
    c.beginPath();
    c.moveTo(-bw / 2, gy);
    c.lineTo(bw / 2, gy);
    c.stroke();
  }
  c.strokeStyle = "rgba(235,245,255,0.6)";
  c.lineWidth = 2;
  c.strokeRect(-bw / 2 + 12, -bh / 2 + 12, bw - 24, bh - 24);
  c.restore();
  // The sketch paper: shadow, sheet, fibres, faint dot grid, tape.
  c.fillStyle = "rgba(0,0,0,0.45)";
  c.fillRect(PAPER.x + 8, PAPER.y + 10, PAPER.w, PAPER.h);
  const paper = c.createRadialGradient(PAPER.x + PAPER.w / 2, PAPER.y + PAPER.h * 0.38, 80, PAPER.x + PAPER.w / 2, PAPER.y + PAPER.h / 2, 580);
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
  // Lamp light pool and a vignette.
  c.save();
  c.globalCompositeOperation = "screen";
  const lamp = c.createRadialGradient(620, 330, 40, 640, 390, 640);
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

// The ink on the sheet, painted into its own canvas whenever a stroke grows, shrinks or appears,
// with a faint bleed pass under the crisp line. A frame then draws one image.
const inkCache = { key: "", canvas: null };
function inkSheet(f, s) {
  const { ctx, px } = f, k = s.canvas, last = k[k.length - 1];
  const pw = Math.round(PAPER.w * px), ph = Math.round(PAPER.h * px);
  const key = `${s.round}:${k.length}:${last.points.length}:${last.points[last.points.length - 1]}:${s.ink}:${pw}`;
  if (inkCache.key !== key) {
    if (!inkCache.canvas || inkCache.canvas.width !== pw || inkCache.canvas.height !== ph) inkCache.canvas = makeCanvas(pw, ph, ctx);
    const c = inkCache.canvas?.getContext("2d");
    if (!c) { drawStrokes(ctx, k, PAPER.x, PAPER.y, PAPER.w, PAPER.h); return; }
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, pw, ph);
    c.globalAlpha = 0.18;
    drawStrokes(c, k, 0, 0, pw, ph, 1.9);
    c.globalAlpha = 1;
    drawStrokes(c, k, 0, 0, pw, ph);
    inkCache.key = key;
  }
  ctx.drawImage(inkCache.canvas, PAPER.x, PAPER.y, PAPER.w, PAPER.h);
}

/** A thin pencil drawn on the paper while the artist picks a word. */
function pencilIcon(ctx, x, y, s, t) {
  ctx.save();
  ctx.translate(x, y + Math.sin(t * 4) * 4);
  ctx.rotate(-0.7 + Math.sin(t * 3) * 0.08);
  ctx.scale(s / 60, s / 60);
  ctx.fillStyle = "#f2c14e";
  ctx.fillRect(-7, -40, 14, 56);
  ctx.fillStyle = "#e7604e";
  ctx.fillRect(-7, -48, 14, 9);
  ctx.fillStyle = "#c9ced6";
  ctx.fillRect(-7, -40, 14, 4);
  ctx.fillStyle = "#f6e3c2";
  ctx.beginPath();
  ctx.moveTo(-7, 16);
  ctx.lineTo(7, 16);
  ctx.lineTo(0, 32);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#292d37";
  ctx.beginPath();
  ctx.moveTo(-2.5, 26);
  ctx.lineTo(2.5, 26);
  ctx.lineTo(0, 32);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawDrawing(f, s) {
  const { ctx, time: t } = f;
  if (s.phase === "end") return drawInkEnd(f, s);
  ctx.save();
  ctx.translate(f.shakeX, f.shakeY);
  staticLayer(f, "ink", (c) => paintInkDesk(c, ctx));
  f.layer("ground");
  if (s.canvas?.length) inkSheet(f, s);
  const artist = (s.players || []).find((p) => p.id === s.artist);
  if (s.phase === "pick") {
    // The artist is choosing: the sheet says who, and that guessing starts in a moment.
    const cx = PAPER.x + PAPER.w / 2, cy = PAPER.y + PAPER.h / 2;
    pencilIcon(ctx, cx, cy - 92, 84, t);
    drawText(ctx, `${(artist?.name || "The artist").toUpperCase()} IS PICKING A WORD`, cx, cy + 10, { size: 40, weight: 900, color: "#2a2218", align: "center", family: FONTS.display, maxWidth: PAPER.w - 80 });
    drawText(ctx, "Get your phones ready to guess", cx, cy + 58, { size: 22, weight: 700, color: "#6b5a40", align: "center" });
  }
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
    ctx.translate(PAPER.x + PAPER.w - 190, PAPER.y + 96);
    ctx.rotate(-0.16);
    const sc = lerp(2.4, 1, ease.out(k));
    ctx.scale(sc, sc);
    ctx.globalAlpha = 0.25 + 0.65 * k;
    const col = cracked ? "#1f8a4c" : "#c4302b";
    ctx.strokeStyle = col;
    ctx.lineWidth = 5;
    roundRect(ctx, -140, -40, 280, 80, 8);
    ctx.stroke();
    ctx.lineWidth = 2;
    roundRect(ctx, -132, -32, 264, 64, 5);
    ctx.stroke();
    // The whole word fits the stamp: smaller type for the longer word, never an ellipsis.
    const word = cracked ? "GUESSED" : "NOT GUESSED";
    const size = Math.min(44, Math.floor(44 * 236 / (textWidth(ctx, word, 44, 900, FONTS.display) + word.length * 3)));
    drawText(ctx, word, 0, 3, { size, weight: 900, color: col, align: "center", family: FONTS.display, spacing: 3 });
    ctx.restore();
  }
  f.layer("air");
  ctx.restore();

  // Top band: the round, the word's tiles, the stopwatch.
  cachedPanel(f, 18, 16, 186, 70, { fill: "rgba(28,20,12,0.86)", stroke: "rgba(242,193,78,0.4)", accent: "#f2c14e" });
  caps(ctx, "INK HEIST", 36, 36, "#d9b675", 14);
  drawText(ctx, `ROUND ${s.round} / ${s.rounds}`, 36, 64, { size: 24, weight: 900, color: "#ffffff", family: FONTS.display, maxWidth: 156 });
  const answer = s.phase === "reveal" && s.answer ? String(s.answer).toUpperCase() : null;
  const n = s.letters || (answer ? answer.length : 0);
  if (n) {
    const tw = 44, gap = 8, x0 = 640 - (n * (tw + gap) - gap) / 2;
    for (let i = 0; i < n; i++) {
      const x = x0 + i * (tw + gap), y = 20;
      const hinted = s.hint?.[i] ? String(s.hint[i]).toUpperCase() : null;
      const flip = answer ? (f.phaseAge === Infinity ? 1 : clamp((f.phaseAge - 0.3 - i * 0.08) / 0.18, 0, 1)) : 0;
      const pop = hinted && !answer ? clamp(f.since(`hint:${i}`) / 0.4, 0, 1) : 1;
      const sx = Math.abs(Math.cos(flip * Math.PI));
      ctx.save();
      ctx.translate(x + tw / 2, y + 28);
      ctx.scale(Math.max(0.04, sx) * (1 + 0.25 * Math.sin(pop * Math.PI)), 1 + 0.25 * Math.sin(pop * Math.PI));
      ctx.fillStyle = "rgba(0,0,0,0.4)";
      roundRect(ctx, -tw / 2 + 2, -25, tw, 56, 7);
      ctx.fill();
      const face = flip >= 0.5 ? answer[i] : hinted;
      ctx.fillStyle = face ? (flip >= 0.5 ? "#f6e3a8" : "#ffe9b0") : "#efe6d1";
      roundRect(ctx, -tw / 2, -28, tw, 56, 7);
      ctx.fill();
      ctx.fillStyle = "rgba(0,0,0,0.12)";
      ctx.fillRect(-tw / 2 + 4, 22, tw - 8, 3);
      if (face) drawText(ctx, face, 0, 1, { size: 32, weight: 900, color: "#2a1d0c", align: "center", family: FONTS.display });
      else {
        ctx.fillStyle = "#9b8b6c";
        ctx.fillRect(-11, 12, 22, 3);
      }
      ctx.restore();
    }
  }
  const left = Math.max(0, s.timer ?? 0);
  const frac = clamp(left / (s.phase === "reveal" ? 5 : s.phase === "pick" ? s.pickSeconds || 10 : s.roundSeconds || 60), 0, 1);
  const urgent = s.phase === "play" && left <= 10;
  const sx = 1176, sy = 52;
  ctx.fillStyle = "#c9ced6";
  ctx.fillRect(sx - 5, sy - 46, 10, 8);
  ctx.beginPath();
  ctx.arc(sx, sy, 38, 0, TAU);
  ctx.fillStyle = "#b9c0ca";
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

  // Right: the crew, who is drawing and who has it.
  const players = s.players || [];
  const rowH = Math.min(62, (530 - (players.length - 1) * 8) / Math.max(1, players.length));
  players.forEach((p, i) => {
    const x = 1076, y = 130 + i * (rowH + 8), w = 186;
    const isArtist = p.id === s.artist, got = (s.guessed || []).includes(p.id);
    const pop = got ? clamp(f.since(`guess:${p.id}`) / 0.35, 0, 1) : 1;
    ctx.save();
    ctx.translate(x + w / 2, y + rowH / 2);
    const sc = got ? 1 + 0.12 * Math.sin(pop * Math.PI) : 1;
    ctx.scale(sc, sc);
    ctx.fillStyle = got ? "rgba(20,60,38,0.94)" : isArtist ? "rgba(52,38,14,0.94)" : "rgba(18,14,10,0.86)";
    roundRect(ctx, -w / 2, -rowH / 2, w, rowH, 10);
    ctx.fill();
    ctx.strokeStyle = got ? "#4cd38a" : isArtist ? "#f2c14e" : "rgba(255,255,255,0.14)";
    ctx.lineWidth = got || isArtist ? 2 : 1;
    roundRect(ctx, -w / 2 + 0.5, -rowH / 2 + 0.5, w - 1, rowH - 1, 10);
    ctx.stroke();
    ctx.fillStyle = p.color || "#ccc";
    roundRect(ctx, -w / 2 + 7, -rowH / 2 + 8, 5, rowH - 16, 2.5);
    ctx.fill();
    drawText(ctx, p.name, -w / 2 + 20, -rowH * 0.16, { size: 17, weight: 800, color: "#ffffff", maxWidth: w - 64 });
    drawText(ctx, isArtist && s.phase !== "reveal" ? "drawing" : `${p.score || 0} pts`, -w / 2 + 20, rowH * 0.22, { size: 14, weight: 700, color: isArtist ? "#f2c14e" : "#d8cba9" });
    if (isArtist) penIcon(ctx, w / 2 - 20, 0, 20);
    else if (got) checkIcon(ctx, w / 2 - 20, 0, 10);
    const earned = s.phase === "reveal" ? s.earned?.[p.id] : 0;
    if (earned) drawText(ctx, `+${earned}`, w / 2 - 44, rowH * 0.22, { size: 15, weight: 900, color: "#7dffb0", align: "right" });
    ctx.restore();
  });

  // Left: everyone's guesses, newest at the bottom; then the loot the crew has taken.
  drawInkChatter(f, s);
  const goal = s.rounds || 4;
  cachedPanel(f, 18, 600, 186, 90, { fill: "rgba(22,16,10,0.86)", stroke: "rgba(242,193,78,0.35)" });
  caps(ctx, "STOLEN", 34, 622, "#d9b675", 14);
  drawText(ctx, `${s.artifacts || 0} / ${goal}`, 188, 622, { size: 16, weight: 900, color: "#f2c14e", align: "right" });
  const per = Math.min(36, 150 / goal);
  for (let i = 0; i < goal; i++) {
    const secured = i < (s.artifacts || 0), pop = secured && i === s.artifacts - 1 ? clamp(f.since("loot") / 0.6, 0, 1) : 1;
    const lx = 34 + per / 2 + i * per + (150 - per * goal) / 2, ly = 660;
    if (secured) drawGlow(ctx, lx, ly, 22 * (1 + (1 - pop)), "#f2c14e", 0.3 + (1 - pop) * 0.5);
    drawLoot(ctx, i, lx, ly, Math.min(28, per - 4) * (1 + 0.3 * Math.sin(pop * Math.PI)), secured, t);
  }
  f.layer("hud");
  f.layer("top");
}
RENDERERS["ink-heist"] = drawDrawing;

function drawInkChatter(f, s) {
  const { ctx } = f;
  const list = (s.chatter || []).slice(-6);
  if (!list.length) {
    if (s.phase === "play") {
      glassPanel(ctx, 18, 130, 186, 64, { fill: "rgba(250,244,230,0.12)", stroke: "rgba(250,244,230,0.25)", r: 14, shadow: false });
      drawText(ctx, "Guesses show here", 111, 162, { size: 15, weight: 700, color: "rgba(250,244,230,0.7)", align: "center" });
    }
    return;
  }
  list.forEach((c, i) => {
    const x = 18, w = 186, y = 130 + i * 76, fresh = clamp(f.since(`said:${c.n}`) / 0.25, 0, 1);
    const color = c.ok ? "#2f8a55" : c.close ? "#c98a12" : "#d24a3a";
    ctx.save();
    ctx.globalAlpha = 0.55 + 0.45 * (i + 1) / list.length;
    ctx.translate(-(1 - ease.out(fresh)) * 40, 0);
    cachedPanel(f, x, y, w, 66, { fill: "rgba(250,244,230,0.97)", stroke: rgba(color, 0.7), r: 14, shadow: true });
    ctx.fillStyle = "rgba(250,244,230,0.97)";
    ctx.beginPath();
    ctx.moveTo(x + w, y + 22);
    ctx.lineTo(x + w + 13, y + 32);
    ctx.lineTo(x + w, y + 42);
    ctx.fill();
    drawText(ctx, c.name, x + 14, y + 19, { size: 14, weight: 900, color: "#6b5b45", maxWidth: w - 28 });
    const said = c.ok ? "got it!" : c.close ? "is close!" : `${c.text}?`;
    drawText(ctx, said, x + 14, y + 45, { size: 22, weight: 900, color, maxWidth: w - 28, family: FONTS.display });
    ctx.restore();
  });
}

// Gallery thumbnails arrive compact ({c: ink index, w: width, p: [x, y, ...] in percent}).
const INK_COLORS = ["#292d37", "#e7604e", "#eebc42", "#4c9a75", "#417ac5", "#9867b5"];
function galleryStrokes(d) {
  return (d.strokes || []).map((k) => {
    const points = [];
    for (let i = 0; i + 1 < (k.p || []).length; i += 2) points.push([k.p[i] / 100, k.p[i + 1] / 100]);
    return { color: INK_COLORS[k.c] || INK_COLORS[0], width: k.w || 4, points };
  });
}

/** The end of a heist: the winner, then every drawing of the game with its word. */
function drawInkEnd(f, s) {
  const { ctx, time: t } = f;
  staticLayer(f, "ink", (c) => paintInkDesk(c, ctx));
  const r = s.result || {};
  const age = f.phaseAge;
  const p = ease.out(clamp(age / 0.55, 0, 1));
  ctx.fillStyle = `rgba(14,10,6,${0.86 * p})`;
  ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
  ctx.save();
  ctx.globalAlpha = p;
  const winner = s.solo ? null : (s.players || []).find((x) => x.id === r.winner);
  const title = s.solo ? ((r.artifacts ?? 0) >= (r.rounds ?? 99) ? "PERFECT HEIST!" : r.won ? "HEIST COMPLETE!" : "THE GUARDS WOKE UP!") : winner ? `${winner.name.toUpperCase()} WINS!` : (r.scores || []).some((x) => x.score > 0) ? "IT'S A TIE!" : "NO WINNER THIS TIME";
  drawGlow(ctx, 640, 56, 380, winner?.color || "#f2c14e", 0.25);
  const ts = lerp(1.25, 1, ease.back(clamp(age / 0.5, 0, 1)));
  ctx.save();
  ctx.translate(640, 56);
  ctx.scale(ts, ts);
  bigText(ctx, title, 0, 0, title.length > 16 ? 54 : 66, s.solo && !r.won ? "#ff9a7a" : "#f2c14e", { edge: "#6b4308" });
  ctx.restore();
  drawText(ctx, s.solo ? `You and Inky guessed ${r.artifacts ?? s.artifacts} of ${r.rounds ?? s.rounds} drawings` : `The crew guessed ${r.artifacts ?? s.artifacts} of ${r.rounds ?? s.rounds} drawings`, 640, 146, { size: 22, weight: 700, color: "#efe2c6", align: "center", shadow: {} });
  // The gallery: up to eight cards, two rows, each a small sheet with its word under it.
  const gallery = (r.gallery || []).slice(-8), cols = Math.min(4, Math.max(1, gallery.length)), rows = Math.ceil(gallery.length / cols);
  const cw = 268, chh = rows > 1 ? 206 : 280, gap = 18, gx = 640 - (cols * cw + (cols - 1) * gap) / 2, gy = rows > 1 ? 176 : 200;
  gallery.forEach((d, i) => {
    // A short last row sits centred under the full one.
    const c = i % cols, row = Math.floor(i / cols), inRow = Math.min(cols, gallery.length - row * cols);
    const x = gx + (cols - inRow) * (cw + gap) / 2 + c * (cw + gap), y = gy + row * (chh + gap);
    const rise = ease.back(clamp((age - 0.3 - i * 0.12) / 0.4, 0, 1));
    if (rise <= 0) return;
    ctx.save();
    ctx.translate(x + cw / 2, y + chh / 2);
    ctx.rotate(((i % 3) - 1) * 0.025);
    ctx.scale(rise, rise);
    ctx.translate(-cw / 2, -chh / 2);
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(5, 7, cw, chh);
    ctx.fillStyle = "#f8f0dc";
    ctx.fillRect(0, 0, cw, chh);
    const ph = chh - 44, pw = Math.min(cw - 16, ph * 1.5), px = (cw - pw) / 2;
    ctx.fillStyle = "#fffaf0";
    ctx.fillRect(px, 8, pw, ph);
    drawStrokes(ctx, galleryStrokes(d), px, 8, pw, ph);
    const artist = (s.players || []).find((x) => x.id === d.artist);
    drawText(ctx, String(d.word || "").toUpperCase(), 12, chh - 20, { size: 20, weight: 900, color: "#2a1d0c", family: FONTS.display, maxWidth: cw - 110 });
    drawText(ctx, `by ${artist?.name || "?"}`, cw - 12, chh - 20, { size: 14, weight: 700, color: "#7a6a50", align: "right", maxWidth: 96 });
    if (!d.guessed) {
      ctx.save();
      ctx.translate(cw - 64, 34);
      ctx.rotate(-0.18);
      ctx.strokeStyle = "rgba(196,48,43,0.85)";
      ctx.lineWidth = 3;
      roundRect(ctx, -54, -16, 108, 32, 5);
      ctx.stroke();
      drawText(ctx, "UNSOLVED", 0, 1, { size: 15, weight: 900, color: "rgba(196,48,43,0.9)", align: "center", spacing: 1 });
      ctx.restore();
    }
    ctx.restore();
  });
  // Scores along the bottom, best first.
  const scores = [...(r.scores || [])];
  const chip = Math.min(200, 1180 / Math.max(1, scores.length)), sx0 = 640 - (chip * scores.length) / 2;
  scores.forEach((row, i) => {
    const x = sx0 + i * chip, y = 646;
    const col = (s.players || []).find((p) => p.id === row.id)?.color || "#ccc";
    glassPanel(ctx, x + 4, y - 22, chip - 8, 44, { fill: i === 0 && winner ? "rgba(70,52,10,0.95)" : "rgba(18,14,10,0.9)", stroke: i === 0 && winner ? "#f2c14e" : "rgba(255,255,255,0.14)", r: 22, shadow: false });
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(x + 26, y, 8, 0, TAU);
    ctx.fill();
    drawText(ctx, row.name, x + 40, y + 1, { size: 16, weight: 800, color: "#ffffff", maxWidth: chip - 104 });
    drawText(ctx, String(row.score || 0), x + chip - 18, y + 1, { size: 16, weight: 900, color: "#f2c14e", align: "right" });
  });
  drawText(ctx, "Play again from your phone", 640, 700, { size: 15, weight: 600, color: "#b9b3c4", align: "center", alpha: clamp((age - 1.5) / 0.6, 0, 1) || (age === Infinity ? 1 : 0) });
  ctx.restore();
  f.layer("top");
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
    const tried = s.lastTry && s.phase === "play" ? (s.time ?? 0) - s.lastTry.at : Infinity;
    for (let i = 0; i < 4; i++) {
      drawDial(ctx, i, dials[i], s.phase === "play" && tried > 3.5 ? clamp(1 - Math.abs(sel - i), 0, 1) : 0, t);
      if (tried < 6) {
        // Which dials the last code had right: a lit frame and a lamp under each dial.
        const ok = s.lastTry.right[i], dx = VAULT.x + (i - 1.5) * DIAL_GAP, k = clamp((6 - tried) / 0.6, 0, 1);
        ctx.save();
        ctx.globalAlpha = k;
        ctx.strokeStyle = ok ? "#4dff88" : "#ff4a3d";
        ctx.lineWidth = 5;
        roundRect(ctx, dx - DIAL_W / 2 - 8, VAULT.y - DIAL_H / 2 - 8, DIAL_W + 16, DIAL_H + 16, 11);
        ctx.stroke();
        drawGlow(ctx, dx, VAULT.y + DIAL_H / 2 + 22, 30, ok ? "#4dff88" : "#ff3b30", 0.7);
        ctx.fillStyle = ok ? "#b8ffcf" : "#ffb3ab";
        ctx.beginPath();
        ctx.arc(dx, VAULT.y + DIAL_H / 2 + 22, 9, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
    }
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

  // Left: the alarm lamps. Right: the crew and the kind of clue each person holds.
  const alarms = s.alarms || 0, maxAlarms = s.maxAlarms || 5;
  cachedPanel(f, 30, 140, 268, 150, { fill: "rgba(12,15,19,0.88)", accent: "#ff5a4a" });
  caps(ctx, "WRONG CODES", 52, 168, "#ff8a7a", 15);
  drawText(ctx, `${alarms} / ${maxAlarms}`, 276, 168, { size: 18, weight: 900, color: "#ffffff", align: "right" });
  for (let i = 0; i < maxAlarms; i++) {
    const bx = 64 + i * 50, by = 214;
    const lit = i < alarms;
    const newest = lit && i === alarms - 1 && sinceAlarm < 3;
    ctx.fillStyle = lit ? "#ff3b30" : "#3a1414";
    ctx.beginPath();
    ctx.arc(bx, by, 17, 0, TAU);
    ctx.fill();
    ctx.fillStyle = lit ? "rgba(255,210,200,0.8)" : "rgba(255,255,255,0.08)";
    ctx.beginPath();
    ctx.arc(bx - 5, by - 6, 5, 0, TAU);
    ctx.fill();
    if (lit) drawGlow(ctx, bx, by, newest ? 60 : 36, "#ff3b30", newest ? 0.6 + 0.4 * Math.sin(t * 14) : 0.4);
  }
  drawText(ctx, alarms >= maxAlarms - 1 && s.phase !== "end" ? "ONE MORE AND IT'S OVER" : "Each wrong code costs 5 s", 52, 264, { size: 16, weight: alarms >= maxAlarms - 1 ? 900 : 600, color: alarms >= maxAlarms - 1 ? "#ff6b5b" : "#c5cdd6" });

  const crew = s.players || [], local = new Map((s.localClues || []).map((c) => [c.id, c]));
  const rowH = (id) => (local.has(id) ? 92 : 44);
  const crewH = crew.reduce((h, p) => h + rowH(p.id), 0);
  cachedPanel(f, SCREEN_W - 298, 140, 268, 64 + crewH, { fill: "rgba(12,15,19,0.88)", accent: "#4de8ff" });
  caps(ctx, "CREW", SCREEN_W - 276, 168, "#7fe9ff", 15);
  drawText(ctx, `LOCK ${Math.min(goal, (s.locks || 0) + 1)} / ${goal}`, SCREEN_W - 52, 168, { size: 16, weight: 900, color: "#ffffff", align: "right" });
  let cy = 206;
  for (const p of crew) {
    ctx.fillStyle = p.color || "#ccc";
    ctx.beginPath();
    ctx.arc(SCREEN_W - 268, cy, 9, 0, TAU);
    ctx.fill();
    drawText(ctx, p.name, SCREEN_W - 248, cy + 1, { size: 18, weight: 700, color: "#eef3f7", maxWidth: 108 });
    const holds = s.holds?.[p.id], what = s.solo ? "" : holds === "order" ? "has the order" : holds ? `has ${holds} symbol${holds === "1" ? "" : "s"}` : "";
    if (what) drawText(ctx, what, SCREEN_W - 44, cy + 1, { size: 14, weight: 700, color: holds === "order" ? "#ffd166" : "#9fdbe6", align: "right", maxWidth: 120 });
    const clue = local.get(p.id)?.fragment;
    if (clue) {
      // A player without a phone of their own reads their clue here.
      const items = clue.type === "sequence" ? clue.order : clue.pairs.map((x) => `${x.glyph} ${x.digit}`);
      const sep = clue.type === "sequence" ? (clue.backwards ? " < " : " > ") : "  ", half = Math.ceil(items.length / 2);
      ctx.fillStyle = "rgba(77,232,255,0.1)";
      roundRect(ctx, SCREEN_W - 280, cy + 16, 232, 50, 6);
      ctx.fill();
      drawText(ctx, items.slice(0, half).join(sep) + (items.length > half ? sep.trimEnd() : ""), SCREEN_W - 270, cy + 30, { size: 15, weight: 800, color: "#ffffff", family: FONTS.mono, maxWidth: 214 });
      if (items.length > half) drawText(ctx, items.slice(half).join(sep), SCREEN_W - 270, cy + 52, { size: 15, weight: 800, color: "#ffffff", family: FONTS.mono, maxWidth: 214 });
    }
    cy += rowH(p.id);
  }
  if (local.size && s.phase !== "end") {
    // The keys of the seats at the computer, named as those controllers name them.
    const lines = [];
    if ([...local.values()].some((c) => crew.find((p) => p.id === c.id)?.source === "gamepad")) lines.push("Gamepad: A opens, B next dial", "X lowers a number, Y raises it");
    if ([...local.values()].some((c) => c.id === "keyboard" || crew.find((p) => p.id === c.id)?.source === "keyboard")) lines.push("Keyboard: arrows set dials, Space opens");
    lines.forEach((line, i) => drawText(ctx, line, SCREEN_W - 164, 140 + 64 + crewH + 18 + i * 20, { size: 14, weight: 700, color: "#9db4ba", align: "center", maxWidth: 268 }));
  }

  if (s.solo && s.phase !== "end") drawVaultSignal(f, s);
  // Ticker.
  if (s.phase !== "end") {
    cachedPanel(f, 330, 654, 620, 40, { fill: "rgba(4,10,8,0.9)", stroke: "rgba(125,255,178,0.3)", r: 8 });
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
        subtitle: r.reason === "alarm" ? "The alarm brought the guards" : "Time ran out before you opened the vault",
        note: "Play again from your phone",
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

/** Alone: the big screen holds the symbol order. It stays up for the first two locks (the second
 *  reads right to left) and only flashes on the last. Each symbol carries its name. */
function drawVaultSignal(f, s) {
  const { ctx, time: t } = f;
  const x = 30, y = 310, w = 268, h = 326;
  const sig = s.signal && s.phase === "play" ? s.signal : null, twist = s.twist || "plain";
  cachedPanel(f, x, y, w, h, { fill: "rgba(6,14,16,0.92)", accent: sig ? "#4de8ff" : "#2c5560" });
  caps(ctx, "SYMBOL ORDER", x + 22, y + 30, sig ? "#7fe9ff" : "#5c8a94", 15);
  const how = twist === "reverse" ? "READ RIGHT TO LEFT" : twist === "memory" ? "IT ONLY FLASHES" : "READ LEFT TO RIGHT";
  drawText(ctx, how, x + 22, y + 56, { size: 14, weight: 900, color: twist === "plain" ? "#9fdbe6" : "#ffd166" });
  if (sig) {
    const glyphs = sig.glyphs || [];
    const fade = sig.until == null ? 1 : clamp((sig.until - (s.time ?? 0)) / 0.35, 0, 1) * clamp(((s.time ?? 0) - (sig.until - 2.6)) / 0.2, 0, 1);
    glyphs.forEach((name, i) => {
      const gx = x + 44 + i * 60, gy = y + 130;
      drawGlow(ctx, gx, gy, 44, "#4de8ff", 0.3 * fade);
      ctx.save();
      ctx.globalAlpha = fade * (0.9 + 0.1 * Math.sin(t * 6 + i));
      drawGlyphIcon(ctx, name, gx, gy, 20, "#cffbff");
      drawText(ctx, name, gx, gy + 40, { size: 13, weight: 900, color: "#9fe9f5", align: "center" });
      ctx.restore();
    });
    if (twist === "reverse") {
      // A row of arrows under the symbols, pointing the way to read.
      for (let k = 0; k < 4; k++) {
        const ax = x + 214 - k * 54, ay = y + 206;
        ctx.fillStyle = rgba("#ffd166", 0.4 + 0.6 * ((Math.sin(t * 5 - k) + 1) / 2));
        ctx.beginPath();
        ctx.moveTo(ax - 12, ay);
        ctx.lineTo(ax + 6, ay - 10);
        ctx.lineTo(ax + 6, ay + 10);
        ctx.closePath();
        ctx.fill();
      }
      drawText(ctx, "START HERE", x + 214, y + 232, { size: 12, weight: 900, color: "#ffd166", align: "center" });
    }
  } else {
    const wait = Math.max(0, (s.nextPulse ?? 0) - (s.time ?? 0));
    drawText(ctx, s.phase === "sync" ? "Lock open." : "Watch for the symbols…", x + w / 2, y + 130, { size: 18, weight: 700, color: "#6fa7b2", align: "center" });
    if (s.phase === "play") {
      ctx.fillStyle = "rgba(77,232,255,0.15)";
      roundRect(ctx, x + 30, y + 160, w - 60, 8, 4);
      ctx.fill();
      ctx.fillStyle = "#4de8ff";
      roundRect(ctx, x + 30, y + 160, (w - 60) * clamp(1 - wait / 6, 0, 1), 8, 4);
      ctx.fill();
    }
  }
  drawText(ctx, "Your phone has each", x + 22, y + h - 52, { size: 15, weight: 600, color: "#9db4ba" });
  drawText(ctx, "symbol's number.", x + 22, y + h - 30, { size: 15, weight: 600, color: "#9db4ba" });
}
