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
    // The game without its boards and words, for a picture behind a title.
    bare: !!options.gameplayOnly,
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
        ctx.fillStyle = r.human ? "rgba(20,24,36,0.92)" : "rgba(255,255,255,0.07)";
        roundRect(ctx, x + 4, 566, cw - 8, 40, 8);
        ctx.fill();
        // A person off the podium still finds their own place from the sofa.
        if (r.human) {
          ctx.strokeStyle = r.color || "#cfd6e4";
          ctx.lineWidth = 3;
          roundRect(ctx, x + 4, 566, cw - 8, 40, 8);
          ctx.stroke();
        }
        ctx.fillStyle = r.color || "#cfd6e4";
        ctx.beginPath();
        ctx.arc(x + 22, 586, 7, 0, TAU);
        ctx.fill();
        drawText(ctx, `${k + 4}. ${r.name}`, x + 36, 586, { size: r.human ? 19 : 15, weight: r.human ? 850 : 700, color: r.human ? "#ffffff" : "#e9e4d8", maxWidth: cw - 100 });
        drawText(ctx, r.value ?? "", x + cw - 14, 586, { size: r.human ? 18 : 15, weight: 800, color: accent, align: "right" });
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
    size: 18,
    weight: 700,
    color: "#e4dfd2",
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
    accent: "#ffb21f",
    backdrop: (f) => staticLayer(f, "arena:poster", (c) => paintSpace(c)),
  },
  "midnight-table": { accent: "#f0b45e", backdrop: (f) => staticLayer(f, "vampire:paper", (c) => paintVampireRoom(c)) },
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
  const { ctx } = f;
  const theme = LOBBY[info?.gameId] || LOBBY_PLAIN;
  ctx.fillStyle = "#0b0e16";
  ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
  if (theme.backdrop) theme.backdrop(f);
  else if (info && softPicture(f, info.poster)) {
    // The colours of the game's own picture, until its 3D scene is ready or where there is no 3D.
  } else if (info) {
    const g = ctx.createLinearGradient(0, 0, 0, SCREEN_H);
    g.addColorStop(0, "#1b2336");
    g.addColorStop(1, "#090c14");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
  }
  if (!info) {
    bigText(ctx, "Controller+", 640, 320, 76, "#f0c27a");
    drawText(ctx, "Choose a game to play.", 640, 404, { size: 28, weight: 700, color: "#e9e1cf", align: "center" });
    return;
  }
  lobbyCard(f, info);
}

// A picture made very small and drawn large again: only its colours and big shapes stay.
const soft = { poster: null, small: null };
function softPicture({ ctx, time }, poster) {
  const w = poster?.naturalWidth || poster?.width, h = poster?.naturalHeight || poster?.height;
  if (!w || !h) return false;
  if (soft.poster !== poster) {
    const sized = (width, height, from) => {
      const canvas = typeof OffscreenCanvas === "function" ? new OffscreenCanvas(width, height) : Object.assign(document.createElement("canvas"), { width, height });
      const c = canvas.getContext("2d");
      c.imageSmoothingQuality = "high";
      c.drawImage(from, 0, 0, width, height);
      return canvas;
    };
    // Up again in steps, so no edge of the small picture's dots is seen.
    Object.assign(soft, { poster, small: [[96, 54], [40, 23], [80, 45], [160, 90], [320, 180]].reduce((from, [width, height]) => sized(width, height, from), poster) });
  }
  const k = 1.12 + 0.05 * Math.sin(time * 0.35), dw = SCREEN_W * k, dh = SCREEN_H * k;
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(soft.small, (SCREEN_W - dw) / 2 + 24 * Math.sin(time * 0.23), (SCREEN_H - dh) / 2, dw, dh);
  ctx.restore();
  return true;
}

/** The lobby's title over a picture that is already drawn, such as the game playing itself (attract.mjs). */
export function renderLobbyCard(ctx, info, options = {}) {
  if (!info) return;
  const width = options.width ?? ctx.canvas.width, height = options.height ?? ctx.canvas.height;
  const px = Math.min(width / SCREEN_W, height / SCREEN_H);
  ctx.save();
  ctx.translate((width - SCREEN_W * px) / 2, (height - SCREEN_H * px) / 2);
  ctx.scale(px, px);
  lobbyCard({ ctx, px, time: options.time ?? 0 }, info, options.floor ?? 1);
  ctx.restore();
}

// Japanese, Chinese, Thai and their like write no space between words.
const UNSPACED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;
const segments = (text, granularity) => typeof Intl === "object" && Intl.Segmenter ? [...new Intl.Segmenter(undefined, { granularity }).segment(text)] : null;
/** The parts a line may end after, each with the space in front of it: the words. A comma or full stop
 *  never starts a line. */
function lineParts(text) {
  return String(text || "").split(/\s+/).filter(Boolean).flatMap((word, i) => {
    const space = i ? " " : "";
    if (!UNSPACED.test(word)) return [space + word];
    const parts = [];
    for (const part of segments(word, "word")?.map((s) => s.segment) || word) {
      if (parts.length && (!/[\p{L}\p{N}]/u.test(part) || /[\p{Ps}\p{Pi}]$/u.test(parts.at(-1)))) parts[parts.length - 1] += part;
      else parts.push(part);
    }
    return [space + parts[0], ...parts.slice(1)];
  });
}
/** Lines of at most `max` pixels, and all about as long as each other: no last line of one word. */
function balancedLines(ctx, text, max) {
  const parts = lineParts(text);
  const wrap = (width) => parts.reduce((lines, part) => {
    const next = lines.length ? lines.at(-1) + part : part;
    if (lines.length && ctx.measureText(next).width <= width) lines[lines.length - 1] = next;
    else lines.push(part.trimStart());
    return lines;
  }, []);
  let lines = wrap(max);
  for (let width = max - 12, n = lines.length; n > 1 && width > max / 2; width -= 12) {
    const next = wrap(width);
    if (next.length > n) break;
    lines = next;
  }
  return lines;
}
/** The first of `ways` ({ text, rows, sizes }) that stays inside `max` pixels. If none does, the last one is
 *  cut at its smallest type, with three dots. What fits is kept until the words, the room or the font change. */
const fitted = new Map();
function fitLines(ctx, name, max, weight, family, ways) {
  const font = (size) => { ctx.font = `${weight} ${size}px ${family}`; };
  font(20);
  const key = JSON.stringify([max, ctx.measureText(ways[0].text).width, ways.map((way) => way.text)]), known = fitted.get(name);
  if (known?.key === key) return known;
  let found;
  for (const { text, rows, sizes } of ways) for (const size of sizes) {
    font(size);
    const lines = balancedLines(ctx, text, max);
    found = { key, size, lines: lines.slice(0, rows) };
    if (lines.length > rows) found.lines.push(found.lines.pop() + (UNSPACED.test(lines[rows]) ? "" : " ") + lines[rows]);
    if (lines.length <= rows && lines.every((line) => ctx.measureText(line).width <= max)) { fitted.set(name, found); return found; }
  }
  found.lines = found.lines.map((line) => fitText(ctx, line, max));
  fitted.set(name, found);
  return found;
}
/** A game's description in at most three lines: slightly smaller type if that is enough, otherwise without its
 *  last sentences. Only a first sentence that is too long on its own gets small type, and three dots at the end. */
function describe(ctx, text, max) {
  if (!text) return { lines: [], size: 21 };
  const sentences = segments(text, "sentence")?.map((s) => s.segment) || text.match(/[^.!?]+[.!?]*\s*/g) || [text];
  const ways = sentences.map((_, i) => ({ text: sentences.slice(0, sentences.length - i).join("").trimEnd(), rows: 3, sizes: [21, 20, 19] }));
  return fitLines(ctx, "about", max, 600, FONTS.ui, [...ways, { ...ways.at(-1), sizes: [18, 17, 16, 15] }]);
}
/** The largest type up to `size` that keeps a line inside `max`, and not below two thirds of it. */
function sizeFor(ctx, text, size, max, weight, family) {
  const width = textWidth(ctx, text, size, weight, family);
  return width <= max ? size : Math.max(size * 0.66, (size * max) / width * 0.98);
}

// The title sits in the lower third, so the game above it is seen whole: its name and one sentence on the
// left, what to do next on the right. `info.qr` (a canvas or picture) and `info.room` put the code itself on
// the screen: large while players are missing, in the corner as long as `info.maxPlayers` leaves a seat.
// `info.words` has the few words of the card in another language, `info.language` its tag: it decides the
// capitals, and Arabic, Hebrew, Persian and Urdu get the card mirrored. Below `floor` (a part of the height)
// there is no picture, so the shade is complete there.
const LOBBY_PLAIN = { accent: "#ffc861", backdrop: null };
const LOBBY_WORDS = { scan: "Scan to play", how: "with your phone's camera", code: "Code {0}", one: "One more player", more: "{0} more players", ready: "Get ready" };
function lobbyCard(f, info, floor = 1) {
  const { ctx, time } = f, theme = LOBBY[info.gameId] || LOBBY_PLAIN, x = 64, right = SCREEN_W - 64;
  const words = { ...LOBBY_WORDS, ...info.words }, say = (key, value) => String(words[key]).replace("{0}", value);
  const upper = (text) => info.language ? String(text).toLocaleUpperCase(info.language) : String(text).toUpperCase();
  const rtl = /^(ar|fa|he|ur)\b/.test(info.language || ""), align = rtl ? "right" : "left";
  ctx.save();
  ctx.direction = rtl ? "rtl" : "ltr";
  const bottom = Math.max(560, SCREEN_H * floor), g = ctx.createLinearGradient(0, 330, 0, bottom);
  g.addColorStop(0, "rgba(7,9,15,0)");
  g.addColorStop(150 / (bottom - 330), "rgba(7,9,15,0.76)");
  g.addColorStop(1, floor < 1 ? "rgba(7,9,15,1)" : "rgba(7,9,15,0.95)");
  ctx.fillStyle = g;
  ctx.fillRect(-2000, 330, 5280, 4000);
  // What to do next.
  const joined = info.players || [], players = joined.slice(0, 8), min = info.minPlayers || 1, ready = joined.length >= min;
  const panelW = 404, panelX = rtl ? x : right - panelW, inPanel = (d, w = 0) => rtl ? panelX + panelW - d - w : panelX + d; // d from the edge where reading starts
  const scan = (left, y) => {
    ctx.fillStyle = "#ffffff";
    roundRect(ctx, left, y, 148, 148, 12);
    ctx.fill();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(info.qr, left + 8, y + 8, 132, 132);
    ctx.imageSmoothingEnabled = true;
  };
  if (ready && (info.qr || info.room) && joined.length < (info.maxPlayers || Infinity)) {
    // The round can start, and whoever is missing still finds the way in.
    const code = info.qr ? String(info.room || "") : say("code", info.room), size = info.qr ? 22 : 18;
    const w = info.qr ? 176 : textWidth(ctx, code, size, 900) + 44, h = info.qr ? (code ? 208 : 176) : 48, left = rtl ? x : right - w;
    glassPanel(ctx, left, 40, w, h, { fill: "rgba(14,17,26,0.9)", accent: theme.accent, r: info.qr ? 20 : 24 });
    if (info.qr) scan(left + 14, 54);
    if (code) drawText(ctx, code, left + w / 2, info.qr ? 226 : 65, { size: sizeFor(ctx, code, size, w - 24, 900, FONTS.ui), weight: 900, color: info.qr ? "#ffffff" : theme.accent, align: "center", maxWidth: w - 16 });
  }
  let pills = 454;
  if (ready && info.startHint) drawStartBadge(f, theme.accent, info.startHint, panelX + panelW / 2, 592);
  else {
    const qr = ready ? null : info.qr, code = !ready && info.room ? say("code", info.room) : "", h = qr ? 176 : code ? 128 : 104, y = 656 - h, pulse = 0.5 + 0.5 * Math.sin(time * 3);
    pills = Math.min(472, y - 62);
    glassPanel(ctx, panelX, y, panelW, h, { fill: "rgba(14,17,26,0.9)", accent: theme.accent, r: 20 });
    let from = 92;
    if (qr) {
      scan(inPanel(14, 148), y + 14);
      from = 182;
    } else {
      ctx.save();
      ctx.translate(inPanel(48), y + h / 2);
      ctx.strokeStyle = theme.accent;
      ctx.lineWidth = 3.5;
      roundRect(ctx, -16, -27, 32, 54, 7);
      ctx.stroke();
      ctx.fillStyle = rgba(theme.accent, 0.25 + 0.4 * pulse);
      roundRect(ctx, -10, -19, 20, 34, 3);
      ctx.fill();
      ctx.restore();
    }
    const more = players.length ? min - players.length : 0, mid = y + h / 2 - (code ? 14 : 0);
    const head = upper(more > 0 ? (more === 1 ? say("one") : say("more", more)) : players.length ? say("ready") : say("scan")), room = panelW - from - 18, tx = inPanel(from);
    const how = players.length && more <= 0 ? "" : say("how"); // how to join, for a player who is still missing
    drawText(ctx, head, tx, how ? mid - 15 : mid + 1, { size: sizeFor(ctx, head, 28, room, 900, FONTS.ui), weight: 900, color: "#ffffff", maxWidth: room, align });
    if (how) drawText(ctx, how, tx, mid + 18, { size: sizeFor(ctx, how, 18, room, 600, FONTS.ui), weight: 600, color: "#c9c3d2", maxWidth: room, align });
    if (code) drawText(ctx, code, tx, mid + 48, { size: sizeFor(ctx, code, 18, room, 800, FONTS.ui), weight: 800, color: theme.accent, maxWidth: room, align });
  }
  // The game: its kind, its name and one sentence.
  const width = right - x - panelW - 56, start = rtl ? right : x;
  const { lines, size } = describe(ctx, String(info.description || ""), width), top = 652 - Math.max(0, lines.length - 1) * 29;
  lines.forEach((line, i) => drawText(ctx, line, start, top + i * 29, { size, weight: 600, color: "#e6e0d3", align }));
  // A long name gets smaller letters, then a second line.
  const text = String(info.title || "Game room"), name = fitLines(ctx, "title", width, 900, FONTS.display, [
    { text, rows: 1, sizes: [68, 64, 60, 56, 52, 48, 45] }, { text, rows: 2, sizes: [44, 40, 36, 32, 28] }]);
  const step = name.size * 1.12, first = top - 58 - (name.lines.length - 1) * step;
  name.lines.forEach((line, i) => bigText(ctx, line, start, first + i * step, name.size, "#fff6e3", { align }));
  if (info.genre) {
    const genre = upper(info.genre);
    drawText(ctx, genre, start + (rtl ? -2 : 2), first - 22 - name.size / 2, { size: sizeFor(ctx, genre, 17, width * 0.84, 800, FONTS.ui), weight: 800, color: theme.accent, spacing: rtl ? 0 : 2, align, maxWidth: width });
  }
  // Who is in, above the panel.
  players.forEach((p, i) => {
    const row = Math.floor(i / 4), n = Math.min(4, players.length - row * 4), w = 150, cx = rtl ? x + (i % 4) * (w + 10) : right - (n - (i % 4)) * (w + 10) + 10, cy = pills - row * 54;
    ctx.fillStyle = "rgba(14,17,26,0.9)";
    roundRect(ctx, cx, cy, w, 44, 22);
    ctx.fill();
    ctx.strokeStyle = p.color || "#ccc";
    ctx.lineWidth = 2.5;
    roundRect(ctx, cx + 1.25, cy + 1.25, w - 2.5, 41.5, 21);
    ctx.stroke();
    ctx.fillStyle = p.color || "#ccc";
    ctx.beginPath();
    ctx.arc(cx + 22, cy + 22, 12, 0, TAU);
    ctx.fill();
    drawText(ctx, (p.name || "?").slice(0, 1).toUpperCase(), cx + 22, cy + 23, { size: 14, weight: 900, color: "#10131c", align: "center" });
    drawText(ctx, p.name, cx + 42, cy + 22, { size: 17, weight: 700, color: p.connected === false ? "#8e8798" : "#f2ecdf", maxWidth: w - 54 });
  });
  ctx.restore();
}

/** What starts the round, once and large ("Press START to play"), beside a pulsing key. */
function drawStartBadge(f, accent, hint, cx = 1006, cy = 560) {
  const { ctx, time } = f, words = String(hint), key = /START/.test(words);
  const k = 0.5 + 0.5 * Math.sin(time * 4);
  drawGlow(ctx, cx, cy, 230, accent, 0.18 + 0.12 * k);
  glassPanel(ctx, cx - 190, cy - 64, 380, 128, { fill: "rgba(10,12,20,0.9)", accent, r: 22 });
  // The START key itself, as on the controller: a slanted pill. Any other way to start gets a play sign.
  ctx.save();
  ctx.translate(cx - 118, cy);
  const press = k > 0.55 ? 2 : 0;
  if (!key) {
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(0, press, 32, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#14121c";
    ctx.beginPath();
    ctx.moveTo(-10, press - 16);
    ctx.lineTo(17, press);
    ctx.lineTo(-10, press + 16);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.rotate(-0.42);
    ctx.fillStyle = "rgba(0,0,0,0.5)";
    roundRect(ctx, -46, -14 + 5, 92, 28, 14);
    ctx.fill();
    const g = ctx.createLinearGradient(0, -14, 0, 14);
    g.addColorStop(0, "#5a5966");
    g.addColorStop(1, "#2d2c35");
    ctx.fillStyle = g;
    roundRect(ctx, -46, -14 + press, 92, 28, 14);
    ctx.fill();
  }
  ctx.restore();
  if (key) drawText(ctx, "START", cx - 118, cy + 38, { size: 13, weight: 900, color: "#b9b4c6", align: "center", spacing: 2 });
  let size = 31, lines;
  ctx.save();
  do {
    ctx.font = `900 ${--size}px ${FONTS.display}`;
    lines = balancedLines(ctx, words, 238);
  } while (size > 16 && (lines.length > (size > 21 ? 2 : 3) || lines.some((line) => ctx.measureText(line).width > 238)));
  ctx.restore();
  const step = size * 1.16, top = cy - (lines.length - 1) * step / 2;
  lines.forEach((line, i) => drawText(ctx, line, cx - 56, top + i * step, { size, weight: 900, color: "#ffffff", family: FONTS.display }));
}

// Sky Slalom's lobby: the race's red-rock canyon at high noon, painted once and cached (the race
// itself is drawn in WebGL by slalom-scene.mjs, in the same colours). Sandstone mesas rise on both
// sides of a dry riverbed that opens toward the right, where the title card leaves the picture
// clear: the next hoop hazard yellow and black, the ones after it white and red, balloons to pop.
function slalomBackdrop(f) {
  staticLayer(f, "slalom-canyon", (c) => {
    const rand = seeded(424242);
    const sky = c.createLinearGradient(0, 0, 0, 470);
    sky.addColorStop(0, "#1f63d2"); sky.addColorStop(.62, "#78b2ea"); sky.addColorStop(1, "#bfdff3");
    c.fillStyle = sky; c.fillRect(-40, -40, SCREEN_W + 80, 560);
    const sun = c.createRadialGradient(1020, 60, 8, 1020, 60, 320);
    sun.addColorStop(0, "rgba(255,250,234,1)"); sun.addColorStop(.1, "rgba(255,246,224,.85)"); sun.addColorStop(1, "rgba(255,246,224,0)");
    c.fillStyle = sun; c.fillRect(680, -280, 680, 680);
    // Clouds: white puffs with a cool underside, as in the race.
    const PUFF = [[0, 0, 1], [-.95, .3, .68], [.95, .25, .74], [-.42, -.38, .72], [.48, -.32, .66]];
    const cloud = (x, y, r) => {
      c.fillStyle = "#c3cfea";
      for (const [dx, dy, k] of PUFF) { c.beginPath(); c.arc(x + dx * r, y + dy * r + r * .16, k * r, 0, TAU); c.fill(); }
      c.fillStyle = "#ffffff";
      for (const [dx, dy, k] of PUFF) { c.beginPath(); c.arc(x + dx * r, y + dy * r, k * r, 0, TAU); c.fill(); }
    };
    cloud(780, 118, 34); cloud(1150, 176, 26); cloud(585, 66, 22); cloud(1232, 74, 20);
    // One mesa: flat-topped levels that step in as they rise (one to three, more on the near cliffs),
    // each with layered bands, a cream ledge on top and a shaded left face (the sun is high on the right).
    const mesa = (x, w, top, base, row, steps) => {
      let lx = x, lw = w, ly = top + (base - top) * (steps - 1) * .17;
      const levels = [];
      for (let i = 0; i < steps; i++) {
        levels.push([lx, ly, lw, base - ly]);
        const inset = lw * (.12 + rand() * .14);
        lx += inset * (.5 + rand() * .8); lw -= inset * 2; ly -= (base - top) * .17;
        if (lw < 24) break;
      }
      // The widest, lowest level first: each narrower level above it leaves a ledge at both sides.
      for (const [lx, ly, lw, lh] of levels) {
        c.fillStyle = row.face; c.fillRect(lx, ly, lw, lh);
        c.fillStyle = row.band;
        for (let by = ly + 12 + rand() * 10; by < ly + lh; by += 14 + rand() * 16) c.fillRect(lx, by, lw, 2 + rand() * 4);
        c.fillStyle = row.shade; c.fillRect(lx, ly, Math.max(6, Math.min(lw * .24, 30)), lh);
        c.fillStyle = row.cap; c.fillRect(lx - 1, ly, lw + 2, 4 + (row.near ? 2 : 0));
      }
    };
    // Three rows, from the hazy far wall to the near cliffs. The valley's middle sits at x 900, under
    // the hoops, so the walls rise toward both edges.
    const ROWS = [
      { base: 478, low: 26, high: 110, face: "#e6ad8d", band: "#dc9e80", cap: "#f6e2cb", shade: "#d79a7d" },
      { base: 532, low: 44, high: 220, face: "#df8459", band: "#cc6c44", cap: "#f5ddb8", shade: "#bf5e3f" },
      { base: 620, low: 60, high: 420, face: "#d9744a", band: "#c86842", cap: "#f7e0b8", shade: "#a64a31", near: true },
    ];
    const sand = c.createLinearGradient(0, 470, 0, SCREEN_H);
    sand.addColorStop(0, "#efd2a6"); sand.addColorStop(1, "#e8c493");
    ROWS.forEach((row, r) => {
      if (r === 2) {
        // The canyon floor goes in front of the far walls and behind the near cliffs, with a pale
        // dry riverbed winding toward the hoops.
        c.fillStyle = sand; c.fillRect(-40, 500, SCREEN_W + 80, 300);
        c.fillStyle = "#f6e3c2";
        c.beginPath(); c.moveTo(860, 520); c.bezierCurveTo(820, 590, 960, 640, 900, 760); c.lineTo(1040, 760); c.bezierCurveTo(1070, 650, 930, 590, 905, 520); c.closePath(); c.fill();
      }
      for (let x = -30; x < SCREEN_W + 30;) {
        const w = 60 + rand() * (70 + r * 50), middle = Math.min(1, Math.abs(x + w / 2 - 900) / 520);
        const h = row.low + (row.high - row.low) * Math.pow(middle, r === 2 ? 1.6 : 1) * (.75 + rand() * .35);
        if (!(r === 2 && middle < .45)) mesa(x, w, row.base - h, r === 2 ? SCREEN_H + 40 : row.base + 30, row, r === 0 ? 1 : r === 1 ? 2 : 3);
        x += w * (r === 2 ? .82 : .9) + rand() * 14;
      }
    });
    // The course: inflatable striped hoops tethered to the sand, each with its shadow.
    const hoop = (x, y, rx, ry, a, b, lw) => {
      c.fillStyle = "rgba(120,70,40,.22)"; c.beginPath(); c.ellipse(x, y + ry + 96, rx * .9, 9, 0, 0, TAU); c.fill();
      c.strokeStyle = "rgba(58,42,34,.55)"; c.lineWidth = 2;
      c.beginPath(); c.moveTo(x - rx * .55, y + ry * .8); c.lineTo(x - rx * .9, y + ry + 96); c.moveTo(x + rx * .55, y + ry * .8); c.lineTo(x + rx * .9, y + ry + 96); c.stroke();
      c.lineWidth = lw; c.strokeStyle = a; c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, TAU); c.stroke();
      c.setLineDash([lw * 1.15, lw * 1.15]); c.strokeStyle = b; c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, TAU); c.stroke(); c.setLineDash([]);
    };
    hoop(1140, 352, 24, 30, "#fbf1de", "#e8432a", 6);
    hoop(1062, 340, 38, 48, "#fbf1de", "#e8432a", 9);
    hoop(946, 318, 66, 84, "#ffd21f", "#17131c", 15);
    // Balloons to pop, on their strings.
    for (const [x, y, color] of [[1210, 262, "#e8432a"], [1236, 300, "#1f6fe0"], [852, 236, "#ffd21f"], [1090, 214, "#ff7a2f"]]) {
      c.strokeStyle = "rgba(58,42,34,.5)"; c.lineWidth = 1.5; c.beginPath(); c.moveTo(x, y + 19); c.quadraticCurveTo(x - 6, y + 50, x + 2, y + 80); c.stroke();
      c.fillStyle = color; c.beginPath(); c.ellipse(x, y, 15, 19, 0, 0, TAU); c.fill();
      c.fillStyle = "rgba(255,255,255,.55)"; c.beginPath(); c.ellipse(x - 5, y - 7, 4, 6, -.4, 0, TAU); c.fill();
    }
  });
}

/** Per-game painters, registered below each game section. */
const RENDERERS = {};

// =======================================================================================
// BUMPER CIRCUIT: a funfair dodgem circuit at night, seen from above. One look throughout:
// riveted steel floor plates, red-and-cream painted kerbs, padded rails, warm bulb light,
// striped tents, and chunky electric dodgems with rubber skirts and spark poles. Boost is
// electric (cyan); everything else is warm.
// World coordinates equal screen coordinates (1280x720). racer.mjs drives on the same samples.

const FAIR = {
  night: "#0b1117", ground: "#16211f", sawdust: "#4a3a27", steel: "#2b313b", seam: "rgba(0,0,0,0.42)",
  red: "#d23441", cream: "#f3e6c8", gold: "#f2c25a", bulb: "#ffd98a", volt: "#5ff0ff", wine: "#2a0b12",
};

/** The circuit: control points of a closed curve (clockwise on screen), its half width and the
 *  boost arrows (a fraction of the lap and a sideways offset, positive to the driver's left).
 *  A long start straight, a fast sweeper into the right-hand esses, the Big Top hairpin, the
 *  back straight, the Carousel chicane that dives into the infield, and the left-side wiggle. */
export const RACER_CIRCUIT = Object.freeze({
  half: 44,
  points: Object.freeze([[634, 108], [880, 106], [1060, 114], [1170, 160], [1212, 260], [1202, 380], [1162, 462], [1172, 550], [1140, 620], [1060, 646],
    [940, 644], [800, 636], [700, 610], [620, 556], [520, 540], [430, 566], [370, 620], [280, 646], [170, 634], [112, 560], [110, 450], [150, 370],
    [160, 290], [136, 220], [156, 146], [260, 108], [440, 106]].map((p) => Object.freeze(p))),
  pads: Object.freeze([Object.freeze({ s: 0.4, offset: 12 }), Object.freeze({ s: 0.74, offset: 10 })]),
});
const trackCache = new Map();
/** The infield's open band across its middle: under the top straight's road and over the bottom
 *  section's (RACER_CIRCUIT, measured within 420 px of the centre), with a little air. */
const RACER_TOP_CLEAR = 168, RACER_BOTTOM_CLEAR = 492;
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
  // A few smoothing passes spread each bend's turn, so no corner is tighter than a car can take.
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

const apexCache = new Map();
/** The apex of each bend: its tightest sample. `side` is +1 when the inside of the bend is the
 *  driver's left (the track normal), -1 when it is the right. `speed` is the least speed that
 *  counts as carrying the bend: about two thirds of what a kart can take through it flat out. */
export function racerApexes(T = racerTrack()) {
  let list = apexCache.get(T);
  if (list) return list;
  list = [];
  for (let k = 0; k < T.n; k++) {
    const c = Math.abs(T.curve[k]);
    if (c < 0.004) continue;
    let peak = true;
    for (let d = -20; d <= 20 && peak; d++) if (d && Math.abs(T.curve[(k + d + T.n) % T.n]) > c) peak = false;
    if (peak) list.push(Object.freeze({ k, side: -Math.sign(T.curve[k]), speed: Math.round(0.62 * Math.min(300, Math.sqrt(720 / c))) }));
  }
  list = Object.freeze(list);
  apexCache.set(T, list);
  return list;
}
/** The inside share of the road that counts as hitting an apex (0.45: the inner 55%). */
export const APEX_INSIDE = 0.45;
const lineCache = new WeakMap();
/** The racing line: a sideways offset per sample (positive to the left) that straightens the
 *  lap as far as the track allows (wide on entry, clipping each apex, wide on exit), and that
 *  line's own signed curvature. Relaxed coarse to fine; computed once per track. */
export function racingLine(T) {
  let L = lineCache.get(T);
  if (L) return L;
  const n = T.n, lim = T.half - 15, off = new Float64Array(n);
  for (const [span, rounds] of [[40, 120], [20, 160], [10, 200], [5, 120]]) {
    for (let r = 0; r < rounds; r++)
      for (let k = 0; k < n; k++) {
        const a = (k - span + n) % n, b = (k + span) % n;
        const mx = (T.x[a] + T.nx[a] * off[a] + T.x[b] + T.nx[b] * off[b]) / 2, my = (T.y[a] + T.ny[a] * off[a] + T.y[b] + T.ny[b] * off[b]) / 2;
        const want = (mx - T.x[k]) * T.nx[k] + (my - T.y[k]) * T.ny[k];
        off[k] = clamp(off[k] + (want - off[k]) * 0.6, -lim, lim);
      }
  }
  const curve = new Float64Array(n), px = (k) => T.x[k] + T.nx[k] * off[k], py = (k) => T.y[k] + T.ny[k] * off[k];
  for (let k = 0; k < n; k++) {
    const a = (k - 3 + n) % n, b = (k + 3) % n, ax = px(k) - px(a), ay = py(k) - py(a), bx = px(b) - px(k), by = py(b) - py(k);
    const turn = Math.atan2(ax * by - ay * bx, ax * bx + ay * by), len = (Math.hypot(ax, ay) + Math.hypot(bx, by)) / 2 || 1;
    curve[k] = turn / len;
  }
  // Smooth the curvature a little so one sample's kink never sets a corner speed.
  const smooth = new Float64Array(n);
  for (let k = 0; k < n; k++) {let s = 0; for (let d = -3; d <= 3; d++) s += curve[(k + d + n) % n]; smooth[k] = s / 7;}
  L = { off, curve: smooth };
  lineCache.set(T, L);
  return L;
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

/** Grid slots behind the line, as racer.mjs places the cars. */
function gridSlot(T, i) {
  const k = T.n - Math.round((34 + Math.floor(i / 2) * 54) / T.step), side = i % 2 ? -19 : 19;
  return [T.x[k] + T.nx[k] * side, T.y[k] + T.ny[k] * side, Math.atan2(T.ty[k], T.tx[k])];
}

/** A round striped tent seen from above: wedges, a scalloped rim, a gold finial and pennant. */
function paintTent(c, x, y, r, a, b, rand) {
  c.fillStyle = "rgba(0,0,0,0.45)";
  c.beginPath(); c.ellipse(x + r * 0.14, y + r * 0.2, r * 1.08, r * 1.04, 0, 0, TAU); c.fill();
  const wedges = r > 50 ? 16 : 12, turn = rand() * TAU;
  // Scallops hang below the rim.
  for (let i = 0; i < wedges; i++) {
    const t = turn + (i + 0.5) / wedges * TAU;
    c.fillStyle = i % 2 ? a : b;
    c.beginPath(); c.arc(x + Math.cos(t) * r * 0.97, y + Math.sin(t) * r * 0.97, (Math.PI * r) / wedges, 0, TAU); c.fill();
  }
  for (let i = 0; i < wedges; i++) {
    c.fillStyle = i % 2 ? b : a;
    c.beginPath(); c.moveTo(x, y); c.arc(x, y, r, turn + i / wedges * TAU, turn + (i + 1) / wedges * TAU); c.closePath(); c.fill();
  }
  // Canvas sags between the ribs: light from the top left.
  const g = c.createRadialGradient(x - r * 0.4, y - r * 0.45, r * 0.05, x, y, r * 1.05);
  g.addColorStop(0, "rgba(255,236,190,0.32)");
  g.addColorStop(0.55, "rgba(255,236,190,0)");
  g.addColorStop(1, "rgba(10,4,12,0.5)");
  c.fillStyle = g;
  c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
  c.strokeStyle = "rgba(30,8,14,0.35)";
  c.lineWidth = 1;
  for (let i = 0; i < wedges; i++) {
    const t = turn + i / wedges * TAU;
    c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(t) * r, y + Math.sin(t) * r); c.stroke();
  }
  c.fillStyle = FAIR.gold;
  c.beginPath(); c.arc(x, y, Math.max(3, r * 0.09), 0, TAU); c.fill();
  c.fillStyle = a;
  c.beginPath(); c.moveTo(x, y); c.lineTo(x + r * 0.32, y - r * 0.1); c.lineTo(x + r * 0.05, y - r * 0.2); c.closePath(); c.fill();
}

/** A helter-skelter seen from above: the slide spirals down round the tower. */
function paintHelter(c, x, y, r) {
  c.fillStyle = "rgba(0,0,0,0.45)";
  c.beginPath(); c.ellipse(x + 8, y + 12, r * 1.05, r, 0, 0, TAU); c.fill();
  c.fillStyle = "#e9d6a8";
  c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
  c.lineCap = "butt";
  for (const [w, color] of [[r * 0.2, "#7a2730"], [r * 0.13, FAIR.gold]]) {
    c.strokeStyle = color;
    c.lineWidth = w;
    c.beginPath();
    for (let t = 0; t <= 1; t += 0.005) {
      const a = t * TAU * 3.1, rr = r * (0.22 + 0.7 * t);
      t ? c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr) : c.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    c.stroke();
  }
  for (let i = 0; i < 8; i++) {
    c.fillStyle = i % 2 ? FAIR.red : FAIR.cream;
    c.beginPath(); c.moveTo(x, y); c.arc(x, y, r * 0.24, i / 8 * TAU, (i + 1) / 8 * TAU); c.closePath(); c.fill();
  }
  c.fillStyle = FAIR.gold;
  c.beginPath(); c.arc(x, y, 3.5, 0, TAU); c.fill();
}

/** A row of stalls with striped awnings and a bulb along each front. */
function paintStall(c, x, y, w, h, color, angle = 0) {
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  c.fillStyle = "rgba(0,0,0,0.45)";
  c.fillRect(-w / 2 + 5, -h / 2 + 6, w, h);
  const stripes = Math.max(4, Math.round(w / 9));
  for (let i = 0; i < stripes; i++) {
    c.fillStyle = i % 2 ? FAIR.cream : color;
    c.fillRect(-w / 2 + (i * w) / stripes, -h / 2, w / stripes + 0.5, h);
  }
  const g = c.createLinearGradient(0, -h / 2, 0, h / 2);
  g.addColorStop(0, "rgba(255,240,210,0.25)");
  g.addColorStop(1, "rgba(0,0,0,0.35)");
  c.fillStyle = g;
  c.fillRect(-w / 2, -h / 2, w, h);
  for (let i = 0; i < stripes; i++) {
    c.fillStyle = i % 2 ? FAIR.cream : color;
    c.beginPath(); c.arc(-w / 2 + ((i + 0.5) * w) / stripes, h / 2, w / stripes / 2, 0, Math.PI); c.fill();
  }
  c.restore();
}

function paintTree(c, x, y, r, rand) {
  c.fillStyle = "rgba(0,0,0,0.4)";
  c.beginPath(); c.ellipse(x + r * 0.3, y + r * 0.4, r, r * 0.92, 0, 0, TAU); c.fill();
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + rand();
    c.fillStyle = "#16322c";
    c.beginPath(); c.arc(x + Math.cos(a) * r * 0.45, y + Math.sin(a) * r * 0.45, r * 0.6, 0, TAU); c.fill();
  }
  const g = c.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  g.addColorStop(0, "#3f6a4c");
  g.addColorStop(1, "rgba(22,50,44,0)");
  c.fillStyle = g;
  c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
}

/** Lamp posts that light the circuit (static positions, shared with the night-light pass). */
function racerLamps(T) {
  const lamps = [], n = T.n;
  for (let k = 6; k < n; k += 30) {
    const side = T.curve[k] > 0 ? 1 : T.curve[k] < 0 ? -1 : (k / 30) % 2 ? 1 : -1;
    const out = side * (T.half + 30), x = T.x[k] + T.nx[k] * out, y = T.y[k] + T.ny[k] * out;
    if (x < 16 || x > SCREEN_W - 16 || y < 16 || y > SCREEN_H - 16) continue;
    let clear = true;
    for (let j = 0; j < n && clear; j += 3) if (Math.hypot(T.x[j] - x, T.y[j] - y) < T.half + 20) clear = false;
    if (clear) lamps.push([x, y]);
  }
  return lamps;
}

/** Where the infield and outfield attractions stand. */
const FAIR_SCENERY = {
  tents: [[318, 300, 62, "#c8323c", "#f3e6c8"], [1000, 292, 46, "#2a6db0", "#f3e6c8"], [540, 666, 30, "#3d8a5a", "#f3e6c8"], [1236, 682, 40, "#c8323c", "#f3e6c8"], [36, 690, 34, "#2a6db0", "#f3e6c8"]],
  helter: [1040, 470, 30],
  stalls: [[140, 26, 120, 30, "#c8323c"], [1150, 26, 130, 30, "#2a6db0"], [830, 696, 150, 26, "#c8323c"], [1250, 400, 90, 26, "#c8323c", Math.PI / 2], [28, 340, 100, 26, "#3d8a5a", Math.PI / 2]],
  trees: [[24, 40, 26], [1262, 120, 22], [1262, 560, 22], [300, 702, 22], [652, 700, 18], [18, 160, 20], [228, 470, 18], [404, 180, 20], [870, 470, 18], [1080, 200, 16]],
};

function paintRacerStatic(c, circuit) {
  const T = racerTrack(circuit), L = racingLine(T), rand = seeded(1218), half = T.half, n = T.n;
  const at = (k, off) => {const i = ((k % n) + n) % n; return [T.x[i] + T.nx[i] * off, T.y[i] + T.ny[i] * off];};
  const edge = (offset, from = 0, to = n) => {
    c.beginPath();
    for (let k = from; k <= to; k++) {const [x, y] = at(k, offset); k === from ? c.moveTo(x, y) : c.lineTo(x, y);}
  };
  c.lineCap = "round";
  c.lineJoin = "round";
  // Night ground: trampled grass, darker toward the edges.
  let g = c.createRadialGradient(640, 380, 60, 640, 380, 860);
  g.addColorStop(0, "#1c2a27");
  g.addColorStop(1, FAIR.night);
  c.fillStyle = g;
  c.fillRect(-60, -60, SCREEN_W + 120, SCREEN_H + 120);
  speckle(c, rand, 7000, -30, -30, SCREEN_W + 60, SCREEN_H + 60, ["rgba(120,170,130,0.07)", "rgba(0,0,0,0.3)", "rgba(210,170,110,0.05)"], 0.8, 2.4);
  // Sawdust run-off all round the floor: soft, slow, safe.
  c.strokeStyle = "#2c2419";
  c.lineWidth = half * 2 + 86;
  edge(0); c.stroke();
  c.strokeStyle = FAIR.sawdust;
  c.lineWidth = half * 2 + 64;
  edge(0); c.stroke();
  for (let i = 0; i < 5200; i++) {
    const k = (rand() * n) | 0, side = rand() < 0.5 ? -1 : 1, [x, y] = at(k, side * (half + 2 + rand() * 30));
    c.fillStyle = rand() < 0.5 ? "rgba(214,176,118,0.35)" : "rgba(28,20,12,0.4)";
    c.fillRect(x, y, 1 + rand() * 1.6, 1 + rand() * 1.6);
  }
  // Attractions.
  for (const [x, y, r] of FAIR_SCENERY.trees) paintTree(c, x, y, r, rand);
  for (const [x, y, w, h, color, angle] of FAIR_SCENERY.stalls) paintStall(c, x, y, w, h, color, angle);
  for (const [x, y, r, a, b] of FAIR_SCENERY.tents) paintTent(c, x, y, r, a, b, rand);
  paintHelter(c, ...FAIR_SCENERY.helter);
  // Padded rails outside the bends: where a car that runs wide ends up.
  const bends = [];
  for (let k = 0, open = null; k <= n; k++) {
    const i = k % n, tight = Math.abs(T.curve[i]) > 1 / 170;
    if (tight && open === null) open = k;
    if ((!tight || k === n) && open !== null) {if (k - open > 6) bends.push([open, k, Math.sign(T.curve[((open + k) >> 1) % n])]); open = null;}
  }
  c.lineCap = "butt";
  for (const [a, b, turn] of bends) {
    const out = turn > 0 ? 1 : -1, off = out * (half + 34);
    c.strokeStyle = "rgba(0,0,0,0.5)";
    c.lineWidth = 14;
    c.save(); c.translate(3, 4); edge(off, a - 6, b + 6); c.stroke(); c.restore();
    c.strokeStyle = "#1a0d10";
    c.lineWidth = 13;
    edge(off, a - 6, b + 6); c.stroke();
    for (let k = a - 6, i = 0; k < b + 6; k += 5, i++) {
      c.strokeStyle = i % 2 ? FAIR.cream : FAIR.red;
      c.lineWidth = 9;
      edge(off, k, k + 4); c.stroke();
    }
    c.strokeStyle = "rgba(255,255,255,0.18)";
    c.lineWidth = 2;
    edge(off - out * 2.5, a - 6, b + 6); c.stroke();
  }
  // The steel floor: exactly the drivable band.
  c.save();
  const band = new Path2D();
  for (const side of [1, -1]) for (let k = 0; k <= n; k++) {const [x, y] = at(k, side * half); k ? band.lineTo(x, y) : band.moveTo(x, y);}
  c.fillStyle = FAIR.steel;
  c.fill(band, "evenodd");
  c.clip(band, "evenodd");
  speckle(c, rand, 9000, 40, 40, 1200, 640, ["rgba(255,255,255,0.05)", "rgba(0,0,0,0.25)"], 0.8, 1.6);
  // Plates: a seam down the middle, one across every 40 px, a rivet at each corner.
  c.lineCap = "butt";
  c.strokeStyle = FAIR.seam;
  c.lineWidth = 2;
  edge(0); c.stroke();
  for (let k = 0; k < n; k += 10) {
    const [x1, y1] = at(k, half), [x2, y2] = at(k, -half);
    c.strokeStyle = FAIR.seam;
    c.lineWidth = 2;
    c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
    c.strokeStyle = "rgba(255,255,255,0.05)";
    c.lineWidth = 1;
    c.beginPath(); c.moveTo(x1 + T.tx[k] * 2, y1 + T.ty[k] * 2); c.lineTo(x2 + T.tx[k] * 2, y2 + T.ty[k] * 2); c.stroke();
    for (const o of [-half + 6, -6, 6, half - 6]) {
      const [rx, ry] = at(k + 1, o);
      c.fillStyle = "rgba(0,0,0,0.45)"; c.beginPath(); c.arc(rx + 0.6, ry + 0.8, 1.6, 0, TAU); c.fill();
      c.fillStyle = "rgba(190,200,215,0.35)"; c.beginPath(); c.arc(rx, ry, 1.2, 0, TAU); c.fill();
    }
  }
  // Rubber laid on the racing line, and tyre arcs where people slide.
  const line = (w, color, shift = 0) => {
    c.strokeStyle = color;
    c.lineWidth = w;
    c.beginPath();
    for (let k = 0; k <= n; k++) {const i = k % n, [x, y] = at(i, L.off[i] + shift); k ? c.lineTo(x, y) : c.moveTo(x, y);}
    c.stroke();
  };
  line(34, "rgba(0,0,0,0.09)");
  line(18, "rgba(0,0,0,0.12)");
  c.lineCap = "round";
  for (const [a, b] of bends) for (let r = 0; r < 4; r++) {
    const shift = (rand() - 0.5) * 22, from = a + ((rand() * 6) | 0), to = b - ((rand() * 6) | 0);
    c.strokeStyle = "rgba(0,0,0,0.16)";
    c.lineWidth = 3;
    c.beginPath();
    for (let k = from; k <= to; k++) {const i = (k + n) % n, [x, y] = at(i, L.off[i] + shift); k === from ? c.moveTo(x, y) : c.lineTo(x, y);}
    c.stroke();
  }
  // A soft shadow just inside each edge.
  c.lineWidth = 12;
  c.strokeStyle = "rgba(0,0,0,0.22)";
  edge(half); c.stroke();
  edge(-half); c.stroke();
  c.restore();
  // Painted edges: cream lines on the straights, red-and-cream kerbs on every bend.
  c.lineCap = "butt";
  c.strokeStyle = "rgba(243,230,200,0.75)";
  c.lineWidth = 3;
  edge(half - 3); c.stroke();
  edge(-half + 3); c.stroke();
  for (const [a, b] of bends) for (const side of [-1, 1]) {
    for (let k = a - 3, i = 0; k < b + 3; k += 4, i++) {
      c.beginPath();
      for (const [kk, off] of [[k, half + 2], [k + 4, half + 2], [k + 4, half - 8], [k, half - 8]]) {const [x, y] = at(kk, off * side); c.lineTo(x, y);}
      c.closePath();
      c.fillStyle = i % 2 ? FAIR.cream : FAIR.red;
      c.fill();
    }
  }
  // Start/finish: a chequered strip and painted grid brackets.
  c.save();
  c.translate(T.x[0], T.y[0]);
  c.rotate(Math.atan2(T.ty[0], T.tx[0]));
  const rows = 10, sq = (half * 2) / rows;
  for (let r = 0; r < rows; r++) for (let col = 0; col < 2; col++) {
    c.fillStyle = (r + col) % 2 ? "#ece3cf" : "#121318";
    c.fillRect(-sq + col * sq, -half + r * sq, sq, sq);
  }
  c.restore();
  c.strokeStyle = "rgba(243,230,200,0.6)";
  c.lineWidth = 2;
  for (let i = 0; i < 8; i++) {
    const [gx, gy, ga] = gridSlot(T, i);
    c.save(); c.translate(gx, gy); c.rotate(ga);
    c.beginPath(); c.moveTo(18, -16); c.lineTo(-22, -16); c.lineTo(-22, 16); c.lineTo(18, 16); c.stroke();
    c.restore();
  }
  // Warm pools of light from the lamp posts, then the posts themselves.
  c.save();
  c.globalCompositeOperation = "lighter";
  const lamps = racerLamps(T);
  for (const [x, y] of lamps) {
    g = c.createRadialGradient(x, y, 4, x, y, 170);
    g.addColorStop(0, "rgba(255,190,110,0.30)");
    g.addColorStop(0.4, "rgba(255,160,80,0.10)");
    g.addColorStop(1, "rgba(255,150,70,0)");
    c.fillStyle = g;
    c.fillRect(x - 170, y - 170, 340, 340);
  }
  c.restore();
  for (const [x, y] of lamps) {
    c.strokeStyle = "rgba(0,0,0,0.5)"; c.lineWidth = 3;
    c.beginPath(); c.moveTo(x, y); c.lineTo(x + 12, y + 18); c.stroke();
    c.fillStyle = "#1b1416"; c.beginPath(); c.arc(x, y, 5, 0, TAU); c.fill();
    c.fillStyle = FAIR.bulb; c.beginPath(); c.arc(x, y, 3, 0, TAU); c.fill();
  }
  // A cool vignette pulls the eye to the floor.
  g = c.createRadialGradient(640, 370, 380, 640, 370, 900);
  g.addColorStop(0, "rgba(4,8,14,0)");
  g.addColorStop(1, "rgba(4,8,14,0.55)");
  c.fillStyle = g;
  c.fillRect(-60, -60, SCREEN_W + 120, SCREEN_H + 120);
}

/** Bulb strings over the circuit, swaying slightly; a few bulbs chase. */
const RACER_STRINGS = [[[318, 238], [404, 40]], [[1000, 246], [1116, 40]], [[318, 362], [214, 560]], [[1000, 338], [1112, 336]], [[540, 640], [640, 484]]];
function drawBulbStrings(ctx, time) {
  ctx.save();
  for (const [si, [[x1, y1], [x2, y2]]] of RACER_STRINGS.entries()) {
    const sag = 16 + 2 * Math.sin(time * 1.3 + si), mx = (x1 + x2) / 2, my = (y1 + y2) / 2 + sag;
    ctx.strokeStyle = "rgba(10,6,8,0.8)";
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.quadraticCurveTo(mx, my, x2, y2); ctx.stroke();
    const count = Math.round(Math.hypot(x2 - x1, y2 - y1) / 16);
    for (let i = 1; i < count; i++) {
      const t = i / count, x = (1 - t) ** 2 * x1 + 2 * (1 - t) * t * mx + t * t * x2, y = (1 - t) ** 2 * y1 + 2 * (1 - t) * t * my + t * t * y2;
      const on = (i + Math.floor(time * 4)) % 5 !== 0, color = [FAIR.bulb, "#ff8a7a", FAIR.bulb, "#9be8ff"][i % 4];
      if (on) drawGlow(ctx, x, y, 9, color, 0.55);
      ctx.fillStyle = on ? color : "#4a3a30";
      ctx.beginPath(); ctx.arc(x, y, 2, 0, TAU); ctx.fill();
    }
  }
  ctx.restore();
}

/** Neon chevrons on the floor that pulse toward the direction of travel. */
function drawPads(ctx, T, time) {
  for (const pad of RACER_CIRCUIT.pads) {
    const k = Math.round(pad.s * T.n) % T.n, px = T.x[k] + T.nx[k] * pad.offset, py = T.y[k] + T.ny[k] * pad.offset;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(Math.atan2(T.ty[k], T.tx[k]));
    ctx.fillStyle = "rgba(5,20,28,0.75)";
    roundRect(ctx, -4, -21, 58, 42, 8);
    ctx.fill();
    ctx.strokeStyle = "rgba(95,240,255,0.55)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    for (let i = 0; i < 3; i++) {
      const lit = 0.35 + 0.65 * Math.max(0, Math.sin(time * 9 - i * 1.3));
      drawGlow(ctx, 14 + i * 14, 0, 20, FAIR.volt, 0.35 * lit);
      ctx.fillStyle = `rgba(${Math.round(120 + 135 * lit)},250,255,${0.5 + 0.5 * lit})`;
      ctx.beginPath();
      ctx.moveTo(4 + i * 14, -14); ctx.lineTo(16 + i * 14, 0); ctx.lineTo(4 + i * 14, 14); ctx.lineTo(10 + i * 14, 14); ctx.lineTo(22 + i * 14, 0); ctx.lineTo(10 + i * 14, -14);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
}

/** Headlight beams, drawn under every car so a car ahead sits in the light. */
function drawHeadlights(ctx, c) {
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.rotate(c.angle);
  ctx.globalCompositeOperation = "lighter";
  const g = ctx.createLinearGradient(20, 0, 110, 0);
  g.addColorStop(0, "rgba(255,230,170,0.22)");
  g.addColorStop(1, "rgba(255,230,170,0)");
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.moveTo(20, -9); ctx.lineTo(110, -34); ctx.lineTo(110, 34); ctx.lineTo(20, 9); ctx.closePath(); ctx.fill();
  ctx.restore();
}

/** Top-down electric dodgem: rubber skirt, glossy shell with a raised front cowl, seat,
 *  helmeted driver, steering wheel, a race number and the spark pole at the back. */
function drawDodgem(ctx, c, f, number) {
  const col = c.color || "#ef6b42", steer = clamp(c.steer || 0, -1, 1);
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.save();
  ctx.translate(4, 6);
  ctx.rotate(c.angle);
  ctx.fillStyle = "rgba(0,0,0,0.5)";
  roundRect(ctx, -24, -18, 48, 36, 15);
  ctx.fill();
  ctx.restore();
  ctx.rotate(c.angle);
  // Rubber skirt with a lighter top edge.
  ctx.fillStyle = "#111216";
  roundRect(ctx, -24, -18, 48, 36, 15);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.14)";
  ctx.lineWidth = 1.2;
  roundRect(ctx, -22.5, -16.5, 45, 33, 13.5);
  ctx.stroke();
  // Shell.
  const body = ctx.createLinearGradient(0, -14, 0, 14);
  body.addColorStop(0, shade(col, 0.35));
  body.addColorStop(0.45, col);
  body.addColorStop(1, shade(col, -0.4));
  ctx.fillStyle = body;
  roundRect(ctx, -19.5, -13.5, 38, 27, 10);
  ctx.fill();
  // Raised front cowl.
  ctx.beginPath();
  ctx.moveTo(2, -12.5);
  ctx.bezierCurveTo(14, -13, 19, -8, 19, 0);
  ctx.bezierCurveTo(19, 8, 14, 13, 2, 12.5);
  ctx.bezierCurveTo(6, 6, 6, -6, 2, -12.5);
  ctx.closePath();
  ctx.fillStyle = shade(col, 0.18);
  ctx.fill();
  ctx.strokeStyle = shade(col, -0.5);
  ctx.lineWidth = 1;
  ctx.stroke();
  // Cream racing stripe and number roundel.
  ctx.fillStyle = "rgba(243,230,200,0.9)";
  ctx.fillRect(-19.5, -2.2, 6, 4.4);
  ctx.fillStyle = FAIR.cream;
  ctx.beginPath(); ctx.arc(12.4, 0, 5.4, 0, TAU); ctx.fill();
  ctx.save();
  ctx.translate(12.4, 0);
  ctx.rotate(-c.angle);
  ctx.fillStyle = "#16181e";
  ctx.font = `900 8px ${FONTS.ui}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(number), 0, 0.5);
  ctx.restore();
  // Seat and driver.
  ctx.fillStyle = "#1d1418";
  roundRect(ctx, -15, -9.5, 13, 19, 5);
  ctx.fill();
  ctx.strokeStyle = "#16171b";
  ctx.lineWidth = 1.8;
  ctx.save();
  ctx.translate(3, 0);
  ctx.rotate(steer * 0.7);
  ctx.beginPath(); ctx.arc(0, 0, 3.6, 0, TAU); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-3.6, 0); ctx.lineTo(3.6, 0); ctx.stroke();
  ctx.restore();
  const helmet = ctx.createRadialGradient(-8.6, -2, 0.5, -7.4, 0, 6.2);
  helmet.addColorStop(0, "#ffffff");
  helmet.addColorStop(0.6, "#e4ddd0");
  helmet.addColorStop(1, "#8d8578");
  ctx.fillStyle = helmet;
  ctx.beginPath(); ctx.arc(-7.4, 0, 5.8, 0, TAU); ctx.fill();
  ctx.fillStyle = col;
  ctx.fillRect(-13, -1.3, 11, 2.6);
  ctx.fillStyle = "#14161b";
  ctx.beginPath(); ctx.arc(-7.4, 0, 5.8, -0.9, 0.9); ctx.arc(-7.4, 0, 3, 0.9, -0.9, true); ctx.closePath(); ctx.fill();
  // Gloss.
  ctx.fillStyle = "rgba(255,255,255,0.28)";
  ctx.beginPath(); ctx.ellipse(10, -8, 6, 1.6, 0.2, 0, TAU); ctx.fill();
  // Tail lights: bright on the brake.
  const braking = (c.brake || 0) > 0.2;
  for (const side of [-1, 1]) {
    ctx.fillStyle = braking ? "#ff4a3d" : "#7a1a1a";
    roundRect(ctx, -24, side * 10 - 3, 2.6, 6, 1);
    ctx.fill();
    if (braking) drawGlow(ctx, -25, side * 10, 12, "#ff3a2e", 0.7);
  }
  for (const side of [-1, 1]) {ctx.fillStyle = "#fff1c8"; ctx.beginPath(); ctx.arc(21.5, side * 9, 1.8, 0, TAU); ctx.fill();}
  const flash = f.flash(`car:${c.id}`);
  if (flash > 0) {
    ctx.globalAlpha = flash * 0.7;
    ctx.fillStyle = "#ffffff";
    roundRect(ctx, -24, -18, 48, 36, 15);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.restore();
  // The spark pole, leaning toward the camera, and its shadow on the floor.
  const bx = c.x - Math.cos(c.angle) * 17, by = c.y - Math.sin(c.angle) * 17;
  ctx.save();
  ctx.strokeStyle = "rgba(0,0,0,0.4)";
  ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + 16, by + 24); ctx.stroke();
  ctx.strokeStyle = "#b9c0c9";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx - 5, by - 9); ctx.stroke();
  ctx.fillStyle = "#c98a4a";
  ctx.beginPath(); ctx.arc(bx - 5, by - 9, 2.6, 0, TAU); ctx.fill();
  if (c.boost > 0 || (Math.sin(f.time * 23 + c.x * 0.3) > 0.97 && c.speed > 60)) {
    drawGlow(ctx, bx - 5, by - 9, c.boost > 0 ? 16 : 10, FAIR.volt, 0.9);
    ctx.strokeStyle = "#e8fdff";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = f.time * 37 + i * 2.1;
      ctx.moveTo(bx - 5, by - 9);
      ctx.lineTo(bx - 5 + Math.cos(a) * 7, by - 9 + Math.sin(a) * 7);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** Drift sparks from the rear corners: amber once a boost is earned, electric for the big one. */
function drawDriftSparks(ctx, c, time) {
  if (!c.drift) return;
  const color = c.driftLevel === 2 ? FAIR.volt : c.driftLevel === 1 ? "#ffb84d" : "rgba(255,255,255,0.5)";
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.rotate(c.angle);
  ctx.globalCompositeOperation = "lighter";
  for (const side of [-1, 1]) {
    const bx = -22, by = side * 15;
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

/** Boost: electric arcs crackling off the back of the car. */
function drawBoostArcs(ctx, c, time) {
  if (!(c.boost > 0)) return;
  const k = clamp(c.boost / 0.2, 0.35, 1);
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.rotate(c.angle);
  ctx.translate(-25, 0);
  drawGlow(ctx, -10, 0, 38 * k, FAIR.volt, 0.5);
  ctx.globalCompositeOperation = "lighter";
  const L = 34 * k;
  for (const [w, color] of [[5, "rgba(60,200,255,0.35)"], [1.6, "rgba(225,252,255,0.95)"]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.beginPath();
    for (let b = 0; b < 3; b++) {
      ctx.moveTo(0, (b - 1) * 7);
      for (let j = 1; j <= 5; j++) ctx.lineTo((-L * j) / 5, (b - 1) * 7 * (1 - j / 6) + Math.sin(time * 53 + b * 3.1 + j * 1.7) * 5);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** Start arch over the line: painted posts, a bulb-lined beam and the five-light pod (red
 *  during the countdown, green at GO). Drawn above the cars. */
function drawGantry(ctx, s, T, time) {
  const reach = T.half + 18;
  ctx.save();
  ctx.translate(T.x[0], T.y[0]);
  ctx.rotate(Math.atan2(T.ty[0], T.tx[0]) + Math.PI / 2);
  ctx.translate(-reach, -6);
  ctx.fillStyle = "rgba(0,0,0,0.4)";
  ctx.fillRect(6, 4, 2 * reach, 16);
  for (const y of [-12, 2 * reach - 2]) {
    ctx.fillStyle = "#1a0d10";
    roundRect(ctx, y, -13, 14, 26, 4);
    ctx.fill();
    for (let k = 0; k < 4; k++) {ctx.fillStyle = k % 2 ? FAIR.cream : FAIR.red; ctx.fillRect(y + 3, -10 + k * 5, 8, 5);}
  }
  const g = ctx.createLinearGradient(0, -8, 0, 8);
  g.addColorStop(0, "#7a1d28");
  g.addColorStop(0.4, "#b52c3a");
  g.addColorStop(1, "#4a0f17");
  ctx.fillStyle = g;
  ctx.fillRect(0, -8, 2 * reach, 16);
  ctx.strokeStyle = FAIR.gold;
  ctx.lineWidth = 1.2;
  ctx.strokeRect(0, -8, 2 * reach, 16);
  for (let i = 0; i < 2 * reach; i += 9) {
    const on = (Math.floor(i / 9) + Math.floor(time * 6)) % 3 !== 0;
    ctx.fillStyle = on ? FAIR.bulb : "#5b3a2a";
    ctx.beginPath(); ctx.arc(i + 4, -5, 1.5, 0, TAU); ctx.arc(i + 4, 5, 1.5, 0, TAU); ctx.fill();
  }
  ctx.fillStyle = "#0e0a0c";
  roundRect(ctx, reach - 36, -11, 72, 22, 6);
  ctx.fill();
  ctx.strokeStyle = FAIR.gold;
  ctx.stroke();
  let lit = 0, color = "#ff3b30";
  if (s.phase === "countdown") lit = Math.min(5, Math.floor((3 - s.countdown) / 0.6) + 1);
  else if (s.phase === "play" && (s.time ?? 9) < 2.2) {lit = 5; color = "#3dff7a";}
  for (let i = 0; i < 5; i++) {
    const lx = reach - 26 + i * 13, on = i < lit;
    ctx.fillStyle = on ? color : "#2c1a1c";
    ctx.beginPath(); ctx.arc(lx, 0, 4.4, 0, TAU); ctx.fill();
    if (on) drawGlow(ctx, lx, 0, 18, color, 0.85 + 0.15 * Math.sin(time * 20));
  }
  ctx.restore();
}

/** Name tags for people: above cars in the top half and below them in the bottom half. A player
 *  whose phone is in Wheel mode without tilt gets "TAP FOR TILT" under the name at the start.
 *  CPU cars carry their number on the bonnet; their names are on the board. */
function drawCarTags(ctx, s, pos) {
  ctx.save();
  ctx.font = `800 14px ${FONTS.ui}`;
  const h = 22, early = s.phase === "countdown" || (s.time ?? 0) < 12;
  const tags = s.cars.filter((c) => !c.bot).map((c) => {
    const name = String(c.name || "");
    const label = [name.length > 12 ? name.slice(0, 11) + "…" : name, connectionBadge(c)].filter(Boolean).join(' · ');
    const streak = s.phase === "play" && c.apex >= 1 ? `x${c.apex}` : "";
    const w = ctx.measureText(label).width + 36 + (streak ? 40 : 0), dir = c.y > 360 ? 1 : -1;
    const warn = early && !c.bot && c.mode === "wheel" && c.motion && !(c.motion.tilt === "on" && c.motion.receiving);
    return { c, label, streak, w, dir, warn, x: c.x - w / 2, y: dir < 0 ? c.y - 50 - (warn ? 20 : 0) : c.y + 28 };
  });
  tags.sort((a, b) => (pos.get(a.c.id) || 9) - (pos.get(b.c.id) || 9));
  const placed = [];
  for (const t of tags) {
    const th = h + (t.warn ? 20 : 0);
    for (let tries = 0; tries < 3 && placed.some((p) => t.x < p.x + p.w + 2 && p.x < t.x + t.w + 2 && t.y < p.y + p.h + 2 && p.y < t.y + th + 2); tries++) t.y += t.dir * (th + 3);
    // Keep every tag on screen: one that would leave it goes to the car's other side.
    if (t.y < 4 || t.y + th > SCREEN_H - 4) {t.dir = -t.dir; t.y = t.dir < 0 ? t.c.y - 50 - (t.warn ? 20 : 0) : t.c.y + 28;}
    t.x = clamp(t.x, 4, SCREEN_W - 4 - t.w);
    t.h = th;
    placed.push(t);
  }
  for (const t of tags.reverse()) {
    const { c, label, w, x, y, dir } = t;
    const tipX = clamp(c.x, x + 12, x + w - 12);
    const edge = dir < 0 ? y + t.h - 1 : y + 1;
    ctx.fillStyle = "rgba(26,8,14,0.9)";
    ctx.beginPath(); ctx.moveTo(tipX - 4, edge); ctx.lineTo(tipX + 4, edge); ctx.lineTo(c.x, c.y + dir * 22); ctx.closePath(); ctx.fill();
    roundRect(ctx, x, y, w, h, 11);
    ctx.fill();
    ctx.strokeStyle = "rgba(242,194,90,0.7)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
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
    if (t.streak) {
      // The apex streak, in the apex yellow, at the end of the tag.
      ctx.fillStyle = "#ffd23f";
      roundRect(ctx, x + w - 40, y + 2, 37, h - 4, 9);
      ctx.fill();
      ctx.fillStyle = "#2a1d06";
      ctx.textAlign = "center";
      ctx.font = `900 13px ${FONTS.ui}`;
      ctx.fillText(t.streak, x + w - 21.5, y + h / 2 + 0.5);
    }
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

/** Bulbs round a rectangle, chasing: the marquee's frame. */
function drawMarqueeBulbs(ctx, x, y, w, h, time, gap = 17) {
  const per = [Math.max(2, Math.round(w / gap)), Math.max(2, Math.round(h / gap))];
  let i = 0;
  const bulb = (bx, by) => {
    const on = (i++ + Math.floor(time * 7)) % 3 !== 0;
    if (on) drawGlow(ctx, bx, by, 10, FAIR.bulb, 0.6);
    ctx.fillStyle = on ? "#fff0c4" : "#6a4a32";
    ctx.beginPath(); ctx.arc(bx, by, 2.6, 0, TAU); ctx.fill();
  };
  for (let k = 0; k < per[0]; k++) bulb(x + (k * w) / per[0], y);
  for (let k = 0; k < per[1]; k++) bulb(x + w, y + (k * h) / per[1]);
  for (let k = 0; k < per[0]; k++) bulb(x + w - (k * w) / per[0], y + h);
  for (let k = 0; k < per[1]; k++) bulb(x, y + h - (k * h) / per[1]);
}

const RACE_GAS = { wheel: "GAS", gamepad: "R2", keyboard: "↑" }, RACE_DRIFT = { wheel: "DRIFT", gamepad: "DRIFT", keyboard: "X" };
/** One short line for the start, naming the keys of the controllers in this race. */
function racerHint(s) {
  const modes = [...new Set(s.cars.filter((c) => !c.bot && !c.retired).map((c) => c.mode || "wheel"))];
  const names = (table) => [...new Set(modes.map((m) => table[m] || table.wheel))].join(" / ") || table.wheel;
  if (s.phase === "countdown") return `Hold ${names(RACE_GAS)} as the lights turn green: rocket start`;
  if (s.phase === "play" && (s.time ?? 9) < 7) return `Hold ${names(RACE_DRIFT)} through a bend, then let go for a boost`;
  if (s.phase === "play" && (s.time ?? 99) < 15) return "Cut across the yellow apex of each bend at speed: three in a row fire a boost";
  return "";
}
/** The race's tip in its first 15 seconds, whole, on its own plate in the marquee's colours (the
 *  board's footer was too narrow for it). It sits in the infield above the board when there is room
 *  under the top straight, else below the board and its best lap line. */
function drawRacerHint(f, s, order) {
  // An open menu on this screen lies there too, and it is what matters then. (A phone shows its own: menuOnPhone.)
  const here = (c) => c.menu && (c.mode === "keyboard" || (c.mode === "gamepad" && s.players?.find((p) => p.id === c.id)?.source !== "phone"));
  if (s.phase !== "play" || s.paused || s.cars.some(here)) return;
  const hint = racerHint(s), t = s.time ?? 0;
  const a = clamp(Math.min(t < 7 ? 7 - t : 15 - t, t < 7 ? 1 : t - 7), 0, 1);
  if (!hint || !(a > 0)) return;
  const { ctx } = f, box = racerBoardBox(s, Math.max(1, order.length));
  const above = box.y - 10 - 6, below = box.y + box.h + 10 + (s.bestLap ? 30 : 6);
  const size = above - 40 >= RACER_TOP_CLEAR || below + 40 <= RACER_BOTTOM_CLEAR ? 18 : 16, h = size + 22;
  const y = above - h >= RACER_TOP_CLEAR ? above - h : below;
  ctx.save();
  ctx.globalAlpha = a;
  ctx.font = `800 ${size}px ${FONTS.ui}`;
  const w = ctx.measureText(hint).width + 48;
  ctx.fillStyle = "rgba(26,8,14,0.92)";
  roundRect(ctx, 640 - w / 2, y, w, h, h / 2);
  ctx.fill();
  ctx.strokeStyle = FAIR.gold;
  ctx.lineWidth = 2;
  ctx.stroke();
  drawText(ctx, hint, 640, y + h / 2 + 1, { size, weight: 800, color: "#fff4d6", align: "center" });
  ctx.restore();
}

/** The next apex ahead of a kart on the track (index into racerApexes). */
function nextApex(T, c) {
  const list = racerApexes(T);
  let best = 0, gap = Infinity;
  list.forEach((a, i) => {const d = ((a.k - (c.s | 0)) % T.n + T.n) % T.n; if (d > 0 && d < gap) {gap = d; best = i;}});
  return best;
}
/** Each bend's apex: a yellow patch on the inside of the road, chevrons pointing the way. The
 *  next apex of every person pulses in their colour, so the line to take is never a guess. */
function drawApexes(ctx, s, T, time) {
  const list = racerApexes(T), n = T.n, half = T.half;
  const next = new Map();
  if (s.phase !== "end") for (const c of s.cars) if (!c.bot && !c.retired && c.finished == null) {const i = nextApex(T, c); if (!next.has(i)) next.set(i, c);}
  ctx.save();
  list.forEach((a, i) => {
    const owner = next.get(i), pulse = owner ? 0.55 + 0.45 * Math.sin(time * 7) : 0;
    const inner = half * APEX_INSIDE, outer = half - 3;
    ctx.beginPath();
    for (let d = -11; d <= 11; d++) {const j = (a.k + d + n) % n; ctx.lineTo(T.x[j] + T.nx[j] * a.side * inner, T.y[j] + T.ny[j] * a.side * inner);}
    for (let d = 11; d >= -11; d--) {const j = (a.k + d + n) % n; ctx.lineTo(T.x[j] + T.nx[j] * a.side * outer, T.y[j] + T.ny[j] * a.side * outer);}
    ctx.closePath();
    ctx.fillStyle = owner ? rgba("#ffcf2e", 0.62 + 0.25 * pulse) : "rgba(255,207,46,0.5)";
    ctx.fill();
    ctx.lineWidth = owner ? 4 : 2.5;
    ctx.strokeStyle = owner ? rgba(owner.color || "#ffd23f", 0.75 + 0.25 * pulse) : "rgba(255,244,190,0.85)";
    ctx.stroke();
    // Three chevrons along the apex, pointing the way round.
    const mid = half * (APEX_INSIDE + 1) / 2;
    for (const d of [-6, 0, 6]) {
      const j = (a.k + d + n) % n, x = T.x[j] + T.nx[j] * a.side * mid, y = T.y[j] + T.ny[j] * a.side * mid;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.atan2(T.ty[j], T.tx[j]));
      ctx.fillStyle = "#6b4a00";
      ctx.beginPath(); ctx.moveTo(-5, -8); ctx.lineTo(5, 0); ctx.lineTo(-5, 8); ctx.lineTo(-1, 0); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    if (owner) drawGlow(ctx, T.x[a.k] + T.nx[a.k] * a.side * mid, T.y[a.k] + T.ny[a.k] * a.side * mid, 34, owner.color || "#ffd23f", 0.35 + 0.35 * pulse);
  });
  ctx.restore();
}
/** A hit apex bursts in the driver's colour with the streak count; a missed one greys out. */
function drawApexBursts(ctx, s) {
  ctx.save();
  for (const e of s.effects || []) {
    if (e.kind === "apex") {
      const k = 1 - clamp(e.life / 0.9, 0, 1);
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = e.color || "#ffd23f";
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(e.x, e.y, 14 + k * 40, 0, TAU); ctx.stroke();
      const label = e.streak >= 2 ? `APEX x${e.streak}` : "APEX!";
      ctx.font = `900 ${e.streak >= 3 ? 22 : 18}px ${FONTS.ui}`;
      const w = ctx.measureText(label).width + 20, y = e.y - 30 - k * 22;
      ctx.fillStyle = "rgba(20,16,4,0.85)";
      roundRect(ctx, e.x - w / 2, y - 15, w, 30, 15); ctx.fill();
      ctx.fillStyle = e.streak >= 3 ? "#ffd23f" : "#fff6cf";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(label, e.x, y + 1);
    } else if (e.kind === "apex-miss") {
      ctx.globalAlpha = clamp(e.life / 0.6, 0, 1);
      ctx.strokeStyle = "rgba(230,230,230,0.9)";
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(e.x - 9, e.y - 9); ctx.lineTo(e.x + 9, e.y + 9); ctx.moveTo(e.x + 9, e.y - 9); ctx.lineTo(e.x - 9, e.y + 9); ctx.stroke();
    }
  }
  ctx.restore();
}

/** The marquee's size and place for a field of n cars: centred in the infield. */
const racerRowH = (n) => (n <= 3 ? 30 : n <= 5 ? 26 : 21);
function racerBoardBox(s, n) {
  const finishing = s.phase === "play" && s.finishDeadline != null;
  // 420 wide, so a row's BOOST or APEX x3 tag clears the person's own steering and boost meters.
  const headH = 70 + (finishing ? 20 : 0), w = 420, h = headH + racerRowH(n) * n + 10;
  return { headH, w, h, x: 640 - w / 2, y: Math.max(166, 316 - h / 2) };
}
/** The infield marquee: a painted sign with chasing bulbs, the lap and clock, then the live
 *  order. People's rows show their wheel, pedals and stored boost. */
function drawRacerBoard(f, s, order) {
  const { ctx } = f;
  const n = Math.max(1, order.length);
  const rowH = racerRowH(n);
  const finishing = s.phase === "play" && s.finishDeadline != null;
  const { headH, w, h, x, y } = racerBoardBox(s, n);
  // Painted board on two posts.
  ctx.fillStyle = "rgba(0,0,0,0.45)";
  roundRect(ctx, x + 8, y + 12, w + 6, h + 6, 14);
  ctx.fill();
  let g = ctx.createLinearGradient(0, y - 10, 0, y + h + 10);
  g.addColorStop(0, "#8a2431");
  g.addColorStop(1, "#3a0d15");
  ctx.fillStyle = g;
  roundRect(ctx, x - 10, y - 10, w + 20, h + 20, 14);
  ctx.fill();
  ctx.strokeStyle = FAIR.gold;
  ctx.lineWidth = 2;
  roundRect(ctx, x - 5, y - 5, w + 10, h + 10, 11);
  ctx.stroke();
  drawMarqueeBulbs(ctx, x - 10 + 7, y - 10 + 7, w + 6, h + 6, f.time);
  g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, "#1c0d13");
  g.addColorStop(1, "#0f070b");
  ctx.fillStyle = g;
  roundRect(ctx, x + 6, y + 6, w - 12, h - 12, 8);
  ctx.fill();
  // Title, lap and clock.
  drawText(ctx, "BUMPER CIRCUIT", 640, y + 26, { size: 24, weight: 900, color: FAIR.cream, align: "center", family: FONTS.display, spacing: 2, shadow: { color: "rgba(210,52,65,0.9)", blur: 0, x: 0, y: 2 } });
  const leaderLap = Math.max(0, ...s.cars.map((c) => c.lap || 0)), lap = Math.min(leaderLap + 1, s.laps);
  const finalLap = s.phase === "play" && lap === s.laps && !s.cars.some((c) => c.finished !== null && c.finished !== undefined);
  caps(ctx, `LAP ${lap}/${s.laps}`, x + 22, y + 54, FAIR.gold, 14);
  const status = s.paused && s.phase === "play" ? "PAUSED" : s.phase === "countdown" ? "GET READY" : s.phase === "end" ? "RACE OVER" : finishing ? `FINISH IN ${Math.max(0, Math.ceil(s.finishDeadline - s.time))}s` : finalLap ? "FINAL LAP" : "RACING";
  drawText(ctx, status, 640, y + 55, { size: 14, weight: 900, color: finalLap || finishing ? FAIR.gold : "#9ff0c4", align: "center", spacing: 2, alpha: finalLap ? 0.65 + 0.35 * Math.sin(f.time * 6) : 1 });
  drawText(ctx, formatClock(s.time, true), x + w - 22, y + 55, { size: 17, weight: 800, color: "#ffffff", align: "right", family: FONTS.mono });
  if (finishing) drawText(ctx, `${s.firstFinisher?.name || "Leader"} finished first · Reach the flag!`, 640, y + 78, { size: 13, weight: 750, color: "#ffe5a0", align: "center", maxWidth: w - 36 });
  ctx.fillStyle = "rgba(242,194,90,0.35)";
  ctx.fillRect(x + 16, y + headH - 4, w - 32, 1);
  order.forEach((c, i) => {
    const ry = y + headH + i * rowH, rh = rowH - 3, cy = ry + rh / 2;
    ctx.fillStyle = i % 2 ? "rgba(255,255,255,0.025)" : "rgba(255,255,255,0.06)";
    roundRect(ctx, x + 14, ry, w - 28, rh, 5);
    ctx.fill();
    ctx.fillStyle = i === 0 ? FAIR.gold : i === 1 ? "#d9dde6" : i === 2 ? "#d79a62" : "#4a2a34";
    ctx.beginPath(); ctx.arc(x + 30, cy, rh * 0.42, 0, TAU); ctx.fill();
    drawText(ctx, i + 1, x + 30, cy + 1, { size: clamp(rh * 0.6, 12, 16), weight: 900, color: i < 3 ? "#1a0d10" : "#f3e6c8", align: "center" });
    ctx.fillStyle = c.color || "#ccc";
    roundRect(ctx, x + 46, cy - 5, 14, 10, 4);
    ctx.fill();
    drawText(ctx, c.name, x + 68, cy + 1, { size: Math.max(14, Math.min(17, rh * 0.62)), weight: 750, color: c.bot ? "#e6d9c4" : "#ffffff", maxWidth: c.bot ? 140 : 100 });
    if (c.finished !== null && c.finished !== undefined) {
      drawFlagIcon(ctx, x + w - 110, cy, clamp(rh * 0.55, 10, 14));
      drawText(ctx, formatClock(c.finished, true), x + w - 24, cy + 1, { size: clamp(rh * 0.65, 13, 16), weight: 800, color: "#9ff0c4", align: "right", family: FONTS.mono });
      return;
    }
    if (!c.bot) {
      // The person's live steering (a dot that follows the wheel), pedals and stored boost.
      const sx = x + 176;
      ctx.fillStyle = "rgba(255,255,255,0.14)";
      roundRect(ctx, sx, cy - 3, 34, 6, 3);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.4)";
      ctx.fillRect(sx + 16.5, cy - 5, 1, 10);
      ctx.fillStyle = FAIR.bulb;
      ctx.beginPath(); ctx.arc(sx + 17 + clamp(c.steer || 0, -1, 1) * 15, cy, 4, 0, TAU); ctx.fill();
      const mh = rh - 6;
      for (const [k, value, color] of [[0, c.gas || 0, "#5ee08a"], [1, c.brake || 0, "#ff6b5b"]]) {
        const bx = sx + 40 + k * 8;
        ctx.fillStyle = "rgba(255,255,255,0.12)";
        ctx.fillRect(bx, ry + 3, 5, mh);
        ctx.fillStyle = color;
        ctx.fillRect(bx, ry + 3 + mh * (1 - clamp(value, 0, 1)), 5, mh * clamp(value, 0, 1));
      }
      ctx.fillStyle = "rgba(255,255,255,0.12)";
      ctx.fillRect(sx + 60, cy - 3, 34, 6);
      ctx.fillStyle = FAIR.volt;
      ctx.fillRect(sx + 60, cy - 3, 34 * clamp(c.charge || 0, 0, 1), 6);
    }
    const tag = c.boost > 0 ? ["BOOST", FAIR.volt] : c.drift ? ["DRIFT", c.driftLevel === 2 ? FAIR.volt : "#ffb84d"] : c.offroad && s.phase === "play" ? ["OFF", "#d6b273"] : !c.bot && c.apex >= 1 ? [`APEX x${c.apex}`, "#ffd23f"] : null;
    if (tag) drawText(ctx, tag[0], x + w - 80, cy + 1, { size: 12, weight: 900, color: tag[1], align: "right", spacing: 1 });
    drawText(ctx, `LAP ${Math.min((c.lap || 0) + 1, s.laps)}`, x + w - 24, cy + 1, { size: 13, weight: 800, color: "#c9b79c", align: "right" });
  });
  if (s.bestLap) {
    const by = y + h + 22;
    caps(ctx, "BEST LAP", x + 6, by, FAIR.gold, 12);
    drawText(ctx, `${s.bestLap.name} · ${formatClock(s.bestLap.time, true)}`, x + 100, by + 1, { size: 14, weight: 800, color: "#ffffff", maxWidth: w - 90, shadow: { color: "rgba(0,0,0,0.8)", blur: 4 } });
  }
}

function drawRacer(f, s) {
  const { ctx } = f;
  const T = racerTrack(RACER_CIRCUIT);
  ctx.save();
  ctx.translate(f.shakeX, f.shakeY);
  staticLayer(f, "racer:circuit", (c) => paintRacerStatic(c, RACER_CIRCUIT));
  drawPads(ctx, T, f.time);
  f.layer("ground");
  const order = raceOrder(s);
  const pos = new Map(order.map((c, i) => [c.id, i + 1]));
  drawApexes(ctx, s, T, f.time);
  const number = new Map(s.cars.map((c, i) => [c.id, i + 1]));
  for (const c of s.cars) drawHeadlights(ctx, c);
  for (const c of s.cars) drawBoostArcs(ctx, c, f.time);
  for (const c of [...order].reverse()) {
    ctx.save();
    if (c.connection?.state === 'reconnecting') ctx.globalAlpha = .35;
    drawDriftSparks(ctx, c, f.time);
    drawDodgem(ctx, c, f, number.get(c.id));
    ctx.restore();
  }
  f.layer("air");
  drawBulbStrings(ctx, f.time);
  drawGantry(ctx, s, T, f.time);
  drawApexBursts(ctx, s);
  drawCarTags(ctx, s, pos);
  ctx.restore();
  if (f.bare) return;
  // The results replace the board once the race is over.
  if (s.phase !== "end") drawRacerBoard(f, s, order);
  drawRacerHint(f, s, order);
  f.layer("hud");
  drawCountdown(f, s, FAIR.gold);
  // The start tip sits below the countdown, over the empty far side of the circuit.
  if (s.phase === "countdown") {
    const hint = racerHint(s);
    ctx.font = `800 19px ${FONTS.ui}`;
    const w = ctx.measureText(hint).width + 56;
    ctx.fillStyle = "rgba(26,8,14,0.92)";
    roundRect(ctx, 640 - w / 2, 566, w, 44, 22);
    ctx.fill();
    ctx.strokeStyle = FAIR.gold;
    ctx.lineWidth = 2;
    ctx.stroke();
    drawText(ctx, hint, 640, 589, { size: 19, weight: 800, color: "#fff4d6", align: "center" });
  }
  if (s.phase === "end") {
    const r = s.result || {};
    const winner = s.cars.find((c) => c.id === r.winner);
    const rows = (r.scores || []).map((x) => ({
      name: x.name,
      color: playerColor(s, x.id),
      value: x.time !== null && x.time !== undefined ? formatClock(x.time, true) : `DNF · ${x.lap || 0}/${s.laps} laps`,
      human: !s.cars.find((c) => c.id === x.id)?.bot,
    }));
    drawResults(f, {
      title: winner ? `${String(winner.name).toUpperCase()} WINS!` : "TIME IS UP",
      subtitle: (winner ? `${s.laps} ${s.laps === 1 ? "lap" : "laps"} in ${formatClock(winner.finished, true)}` : "Nobody reached the flag this time") + ((r.scores || []).some(x => x.dnf) ? " · DNF = did not finish" : "")
        + (r.scores || []).filter((x) => x.apexHits !== undefined).slice(0, 2).map((x) => ` · ${x.name}: ${x.apexHits} apexes, best x${x.apexBest}`).join(""),
      accent: FAIR.gold,
      rows,
      podium: true,
    });
  }
  f.layer("top");
}
RENDERERS["bumper-circuit"] = drawRacer;

// =======================================================================================
// ORBIT CREW: co-op ships defend a reactor (a little sun), printed like a space poster.
// arena.mjs uses a 960x640 world; it is scaled 1.125x into the middle of the screen and the
// two 100 px side gutters hold the HUD (ships never fly there).

export const ARENA_X = 100, ARENA_SCALE = 1.125;

// Art direction: a printed space poster. The battle is drawn on warm paper with thick ink
// outlines, like a screen-printed sticker sheet. The reactor is a little sun, the crew are
// bright sticker ships, and every enemy is a black ink bug with one hot pink eye, so the
// two sides read apart at a glance on any screen. Explosions are flat comic starbursts.
const O_INK = "#21162e", O_PAPER = "#f6e9d0", O_PAPER_DEEP = "#ecd7b4", O_HOT = "#ff2f62", O_SUN = "#ffb21f", O_SUN_DEEP = "#ff6a1a", O_KIT_GREEN = "#2fbf71";

function orbitStar(c, x, y, r, rot = 0) {
  c.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = rot + (i / 8) * TAU, k = i % 2 ? r * 0.28 : r;
    i ? c.lineTo(x + Math.cos(a) * k, y + Math.sin(a) * k) : c.moveTo(x + Math.cos(a) * k, y + Math.sin(a) * k);
  }
  c.closePath();
}
/** Halftone dots that grow toward one side: the poster's print shading. */
function halftone(c, x0, y0, w, h, color, step, dot) {
  c.fillStyle = color;
  for (let y = y0; y < y0 + h; y += step) {
    for (let x = x0 + ((y / step) % 2) * step / 2; x < x0 + w; x += step) {
      const r = dot(x, y);
      if (r < 0.25) continue;
      c.beginPath();
      c.arc(x, y, r, 0, TAU);
      c.fill();
    }
  }
}
function paperPlanet(c, x, y, r, fill, shadow, ring) {
  c.save();
  c.fillStyle = rgba(O_INK, 0.12);
  c.beginPath();
  c.arc(x + 6, y + 8, r, 0, TAU);
  c.fill();
  if (ring) {
    c.strokeStyle = O_INK;
    c.lineWidth = 3;
    c.beginPath();
    c.ellipse(x, y, r * 1.8, r * 0.42, -0.35, Math.PI * 0.98, Math.PI * 2.02);
    c.stroke();
  }
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  c.fillStyle = fill;
  c.fill();
  c.save();
  c.clip();
  halftone(c, x - r, y - r, r * 2, r * 2, shadow, 6, (px, py) => clamp(((px - x) + (py - y)) / r + 0.2, 0, 1.4) * 2.4);
  c.restore();
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  c.strokeStyle = O_INK;
  c.lineWidth = 3;
  c.stroke();
  if (ring) {
    c.strokeStyle = O_INK;
    c.lineWidth = 3;
    c.beginPath();
    c.ellipse(x, y, r * 1.8, r * 0.42, -0.35, -Math.PI * 0.02, Math.PI * 1.02);
    c.stroke();
  }
  c.restore();
}

function paintSpace(c) {
  const rand = seeded(9001);
  c.fillStyle = O_PAPER;
  c.fillRect(-40, -40, SCREEN_W + 80, SCREEN_H + 80);
  // Print shading: warm coral dots creeping in from the corners, so the middle stays clean.
  halftone(c, -30, -30, SCREEN_W + 60, SCREEN_H + 60, "#f2b49a", 14, (x, y) => {
    const dx = (x - 640) / 640, dy = (y - 360) / 360, d = Math.hypot(dx, dy * 0.85);
    return clamp((d - 0.72) * 9, 0, 5.2);
  });
  // Paper grain.
  for (let i = 0; i < 1400; i++) {
    c.fillStyle = rand() < 0.5 ? "rgba(120,80,40,0.07)" : "rgba(255,255,255,0.35)";
    c.fillRect(rand() * SCREEN_W, rand() * SCREEN_H, 1 + rand() * 1.5, 1 + rand() * 1.5);
  }
  // Side columns behind the HUD: a deeper paper band.
  c.fillStyle = O_PAPER_DEEP;
  c.fillRect(-40, -40, 140, SCREEN_H + 80);
  c.fillRect(1180, -40, 140, SCREEN_H + 80);
  c.strokeStyle = O_INK;
  c.lineWidth = 3;
  for (const x of [100, 1180]) {
    c.beginPath();
    c.moveTo(x, -40);
    c.lineTo(x, SCREEN_H + 40);
    c.stroke();
  }
  // A few printed planets and ink stars, kept light so the fight reads over them.
  paperPlanet(c, 228, 612, 54, "#8fd3c1", "#4a9c8c", true);
  paperPlanet(c, 1086, 118, 30, "#f59a7a", "#c75a44", false);
  paperPlanet(c, 1110, 596, 17, "#c8b6ef", "#8b74c9", false);
  c.fillStyle = rgba(O_INK, 0.5);
  for (let i = 0; i < 34; i++) {
    const x = 120 + rand() * 1040, y = 16 + rand() * 688;
    if (Math.hypot(x - 640, y - 360) < 300) continue;
    orbitStar(c, x, y, 3 + rand() * 6, rand());
    c.fill();
  }
  // World markings: the orbit lanes around the reactor and the flight-zone corners.
  c.save();
  c.translate(ARENA_X, 0);
  c.scale(ARENA_SCALE, ARENA_SCALE);
  for (const [r, w, dash] of [[150, 2, []], [260, 1.6, [2, 9]], [370, 1.6, [14, 10]]]) {
    c.strokeStyle = rgba(O_INK, 0.28);
    c.lineWidth = w;
    c.setLineDash(dash);
    c.beginPath();
    c.arc(480, 320, r, 0, TAU);
    c.stroke();
  }
  c.setLineDash([]);
  c.strokeStyle = rgba(O_INK, 0.35);
  c.lineWidth = 1.5;
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * TAU, r0 = 150, r1 = i % 3 ? 157 : 166;
    c.beginPath();
    c.moveTo(480 + Math.cos(a) * r0, 320 + Math.sin(a) * r0);
    c.lineTo(480 + Math.cos(a) * r1, 320 + Math.sin(a) * r1);
    c.stroke();
  }
  // The sun's glow printed on the paper.
  halftone(c, 330, 170, 300, 300, "#ffc970", 9, (x, y) => clamp((1 - Math.hypot(x - 480, y - 320) / 140) * 4.2, 0, 3.6));
  c.strokeStyle = O_INK;
  c.lineWidth = 3;
  for (const [x, y, sx, sy] of [[14, 14, 1, 1], [946, 14, -1, 1], [14, 626, 1, -1], [946, 626, -1, -1]]) {
    c.beginPath();
    c.moveTo(x, y + sy * 30);
    c.lineTo(x, y);
    c.lineTo(x + sx * 30, y);
    c.stroke();
  }
  c.restore();
}

function coreColor(frac) {
  return frac > 0.5 ? O_SUN : frac > 0.25 ? O_SUN_DEEP : O_HOT;
}

/** The reactor: a printed sun with turning rays and a ring of health segments. */
function drawCore(f, s) {
  const { ctx, time: t } = f;
  const { x, y } = s.core;
  const frac = clamp((s.core.hp ?? 0) / (s.core.max || 20), 0, 1);
  const col = coreColor(frac);
  const hit = f.flash("core");
  const danger = frac <= 0.3 && s.phase === "play" ? 0.5 + 0.5 * Math.sin(t * 10) : 0;
  ctx.save();
  ctx.translate(x + (hit ? Math.sin(t * 90) * 3 * hit : 0), y);
  ctx.lineJoin = "round";
  // Rays: twelve inked triangles, turning slowly; they jump out when hit.
  const reach = 50 + 4 * Math.sin(t * 3) + 10 * hit + 4 * danger;
  for (const [n, r0, r1, w, fill, rot] of [[12, 30, reach, 0.17, O_SUN_DEEP, t * 0.35], [12, 30, reach - 12, 0.15, "#ffd84a", t * 0.35 + Math.PI / 12]]) {
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const a = rot + (i / n) * TAU;
      ctx.moveTo(Math.cos(a - w) * r0, Math.sin(a - w) * r0);
      ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.lineTo(Math.cos(a + w) * r0, Math.sin(a + w) * r0);
      ctx.closePath();
    }
    ctx.fillStyle = danger ? mix(fill, O_HOT, danger) : fill;
    ctx.fill();
    ctx.strokeStyle = O_INK;
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }
  // Health ring: one inked segment per reactor point.
  const segs = s.core.max || 20, lit = Math.round(frac * segs);
  ctx.lineCap = "butt";
  for (let i = 0; i < segs; i++) {
    const a0 = -Math.PI / 2 + (i / segs) * TAU + 0.035, a1 = a0 + TAU / segs - 0.07;
    ctx.strokeStyle = O_INK;
    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.arc(0, 0, 72, a0 - 0.02, a1 + 0.02);
    ctx.stroke();
    ctx.strokeStyle = i < lit ? (frac > 0.5 ? "#ffd84a" : col) : "#e7d3b0";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(0, 0, 72, a0, a1);
    ctx.stroke();
  }
  // The body.
  const r = 31;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.fillStyle = hit > 0.5 ? "#ffffff" : danger ? mix("#ffd84a", O_HOT, danger * 0.7) : "#ffd84a";
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = rgba(O_SUN_DEEP, 0.9);
  ctx.beginPath();
  ctx.arc(7, 8, r, 0, TAU);
  ctx.arc(-3, -4, r * 0.98, 0, TAU, true);
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.beginPath();
  ctx.ellipse(-11, -12, 8, 5, -0.6, 0, TAU);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = O_INK;
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.stroke();
  // Inner swirl, so it reads as alive.
  ctx.strokeStyle = rgba(O_INK, 0.55);
  ctx.lineWidth = 2.5;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(0, 0, 15, t * 1.6, t * 1.6 + 2.2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, 8, -t * 2.2, -t * 2.2 + 2);
  ctx.stroke();
  if (hit > 0) {
    ctx.globalAlpha = Math.min(1, hit * 1.5);
    ctx.strokeStyle = O_HOT;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(0, 0, 86 + 20 * (1 - hit), 0, TAU);
    ctx.stroke();
  }
  ctx.restore();
}

// Ships, enemies, shots and pickups are painted once per look and screen scale into small
// sprites, then drawn turned. Each comes in three inks: its colours, all white (the hit
// flash) and a flat shadow that lifts it off the paper. A frame is mostly image copies.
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
      c.lineJoin = "round";
      c.lineCap = "round";
      paint(c);
    }
    if (orbitSprites.size > 160) orbitSprites.clear();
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
  else {
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    paint(ctx);
  }
  ctx.restore();
}
/** A sprite with its paper shadow and, while hit, its white flash on top. */
function inked(f, key, w, h, paint, x, y, angle, flash = 0, scale = 1, alpha = 1) {
  sprite(f, key + ":shadow", w, h, (c) => paint(c, "shadow"), x + 4, y + 6, angle, 0.22 * alpha, scale);
  sprite(f, key, w, h, (c) => paint(c, "ink"), x, y, angle, alpha, scale);
  if (flash > 0) sprite(f, key + ":white", w, h, (c) => paint(c, "white"), x, y, angle, Math.min(1, flash * 1.6) * alpha, scale * (1 + 0.12 * flash));
}
/** Fill colour for an ink mode: its own colour, white for the hit flash, ink for the shadow. */
const tone = (mode, color) => (mode === "shadow" ? O_INK : mode === "white" ? "#ffffff" : color);
const line = (mode) => (mode === "white" ? "#ffffff" : O_INK);

function paintShipBody(c, col, mode) {
  // A chunky sticker rocket pointing at +x: swept wings, round nose, a white canopy.
  c.lineWidth = 3;
  c.strokeStyle = line(mode);
  // Wings.
  c.beginPath();
  c.moveTo(4, -6);
  c.lineTo(-10, -20);
  c.quadraticCurveTo(-17, -21, -16, -14);
  c.lineTo(-11, -5);
  c.lineTo(-11, 5);
  c.lineTo(-16, 14);
  c.quadraticCurveTo(-17, 21, -10, 20);
  c.lineTo(4, 6);
  c.closePath();
  c.fillStyle = tone(mode, shade(col, -0.32));
  c.fill();
  c.stroke();
  // Engine pods.
  c.fillStyle = tone(mode, "#3a2d48");
  for (const sy of [-1, 1]) {
    roundRect(c, -19, sy * 7 - 3.5, 7, 7, 2);
    c.fill();
    c.stroke();
  }
  // Hull.
  c.beginPath();
  c.moveTo(22, 0);
  c.bezierCurveTo(18, -9, 2, -10, -14, -7);
  c.lineTo(-14, 7);
  c.bezierCurveTo(2, 10, 18, 9, 22, 0);
  c.closePath();
  c.fillStyle = tone(mode, col);
  c.fill();
  if (mode === "ink") {
    c.save();
    c.clip();
    c.fillStyle = shade(col, -0.25);
    c.fillRect(-16, 2.5, 40, 10);
    c.fillStyle = "rgba(255,255,255,0.55)";
    c.fillRect(-12, -6, 26, 2.6);
    c.restore();
  }
  c.stroke();
  // Canopy.
  c.beginPath();
  c.ellipse(6, 0, 6.5, 4, 0, 0, TAU);
  c.fillStyle = tone(mode, "#fff7e6");
  c.fill();
  c.lineWidth = 2.2;
  c.stroke();
  if (mode === "ink") {
    c.fillStyle = O_INK;
    c.beginPath();
    c.ellipse(7.5, 0.6, 3, 2, 0, 0, TAU);
    c.fill();
  }
}
/** A flat two-tone flame pointing left from x = 0, one unit long; drawn scaled to the burn length. */
function paintFlame(c, inner, outer) {
  c.translate(16, 0);
  c.lineWidth = 2;
  c.strokeStyle = O_INK;
  c.beginPath();
  c.moveTo(0, -4.5);
  c.quadraticCurveTo(-18, -4, -31, 0);
  c.quadraticCurveTo(-18, 4, 0, 4.5);
  c.closePath();
  c.fillStyle = outer;
  c.fill();
  c.stroke();
  c.beginPath();
  c.moveTo(0, -2.2);
  c.quadraticCurveTo(-11, -1.8, -18, 0);
  c.quadraticCurveTo(-11, 1.8, 0, 2.2);
  c.closePath();
  c.fillStyle = inner;
  c.fill();
}
function flame(f, x, y, angle, length, width, inner = "#fff2a8", outer = O_SUN_DEEP) {
  const { ctx } = f, image = orbitSprite(f, `flame:${inner}:${outer}`, 34, 12, (c) => paintFlame(c, inner, outer));
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(length / 32, width);
  if (image) ctx.drawImage(image, -33, -6, 34, 12);
  ctx.restore();
}

function drawShip(f, p, s) {
  const { ctx, time: t } = f;
  const col = p.color || "#54c2d1", safe = p.invulnerable > 0 && s.phase === "play";
  // A just-returned ship blinks while it cannot be hurt.
  const alpha = safe ? 0.45 + 0.55 * (Math.sin(t * 16) > 0 ? 1 : 0) : 1;
  const a = p.aim || 0, ca = Math.cos(a), sa = Math.sin(a);
  // Player ring on the paper: who is who, even in a crowd.
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.strokeStyle = col;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.ellipse(p.x + 3, p.y + 6, 25, 25, 0, 0, TAU);
  ctx.stroke();
  ctx.restore();
  const burn = p.dash > 0 ? 2.2 : 1;
  ctx.save();
  ctx.globalAlpha *= alpha;
  for (const sy of [-7, 7]) {
    const L = (12 + 5 * Math.sin(t * 40 + sy + p.x * 0.05)) * burn;
    flame(f, p.x - ca * 22 - sa * sy, p.y - sa * 22 + ca * sy, a, L, p.dash > 0 ? 1.3 : 1);
  }
  ctx.restore();
  inked(f, "ship:" + col, 60, 56, (c, mode) => paintShipBody(c, col, mode), p.x, p.y, a, f.flash(`ship:${p.id}`), 1.08, alpha);
  if (p.dash > 0) {
    // Speed lines behind a dash.
    ctx.save();
    ctx.strokeStyle = O_INK;
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    for (const sy of [-16, 0, 16]) {
      ctx.beginPath();
      ctx.moveTo(p.x - ca * 34 - sa * sy, p.y - sa * 34 + ca * sy);
      ctx.lineTo(p.x - ca * (60 + Math.abs(sy)) - sa * sy, p.y - sa * (60 + Math.abs(sy)) + ca * sy);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawShield(f, p, t, now = null) {
  const { ctx } = f, r = 42, col = p.color || "#54c2d1", low = (p.charge ?? 100) < 25;
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.fillStyle = "rgba(255,255,255,0.35)";
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.fill();
  // An inked bubble with a turning player-colour rim: it bats enemy shots away.
  ctx.lineWidth = 7;
  ctx.strokeStyle = O_INK;
  ctx.stroke();
  ctx.lineWidth = 4;
  ctx.strokeStyle = low ? O_HOT : col;
  ctx.setLineDash([16, 7]);
  ctx.lineDashOffset = -t * 40;
  ctx.stroke();
  ctx.setLineDash([]);
  // Just raised: the parry window, as a gold rim that fades as it closes.
  const fresh = now !== null && p.shieldAt != null ? 1 - (now - p.shieldAt) / 0.35 : 0;
  if (fresh > 0) {
    ctx.lineWidth = 3 + 5 * fresh;
    ctx.strokeStyle = rgba(O_SUN, 0.45 + 0.55 * fresh);
    ctx.beginPath(); ctx.arc(0, 0, r - 6, 0, TAU); ctx.stroke();
  }
  // How much shield is left, as a ring that shrinks.
  ctx.lineWidth = 4;
  ctx.strokeStyle = O_INK;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(0, 0, r + 8, -Math.PI / 2, -Math.PI / 2 + TAU * clamp((p.charge ?? 100) / 100, 0, 1));
  ctx.stroke();
  ctx.restore();
}

// Enemies: one family, black ink with a hot pink eye, each with its own silhouette.
function eye(c, x, y, r, mode) {
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  c.fillStyle = tone(mode, O_HOT);
  c.fill();
  if (mode !== "ink") return;
  c.fillStyle = "#ffffff";
  c.beginPath();
  c.arc(x + r * 0.3, y - r * 0.3, r * 0.38, 0, TAU);
  c.fill();
}
function paintDrone(c, mode) {
  // A round space bug: body, two feelers and one big eye looking forward (+x).
  c.strokeStyle = tone(mode, O_INK);
  c.lineWidth = 3;
  for (const sy of [-1, 1]) {
    c.beginPath();
    c.moveTo(6, sy * 8);
    c.quadraticCurveTo(16, sy * 14, 19, sy * 8);
    c.stroke();
  }
  c.beginPath();
  c.arc(0, 0, 13, 0, TAU);
  c.fillStyle = tone(mode, O_INK);
  c.fill();
  if (mode === "white") {
    c.strokeStyle = O_INK;
    c.lineWidth = 2;
    c.stroke();
  }
  if (mode === "ink") {
    c.fillStyle = "#4b3760";
    c.beginPath();
    c.ellipse(-5, -5, 5, 3, -0.6, 0, TAU);
    c.fill();
  }
  eye(c, 4, 0, 5.5, mode);
}
function drawDrone(f, e) {
  const { ctx } = f, t = f.time + (e.id || 0) * 0.71, a = Math.atan2(e.vy || 0, e.vx || 1);
  // Six little legs paddling.
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.rotate(a);
  ctx.strokeStyle = O_INK;
  ctx.lineWidth = 2.6;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (const sy of [-1, 1]) for (let i = 0; i < 3; i++) {
    const bx = -6 + i * 6, w = Math.sin(t * 14 + i * 2 + (sy > 0 ? Math.PI : 0)) * 4;
    ctx.moveTo(bx, sy * 10);
    ctx.lineTo(bx - 3 + w, sy * 20);
  }
  ctx.stroke();
  ctx.restore();
  inked(f, "drone", 44, 44, paintDrone, e.x, e.y, a, f.flash(`enemy:${e.id}`), 1 + Math.sin(t * 5) * 0.04);
}

function paintCharger(c, mode) {
  // A hornet: a long sharp wedge with a stinger nose and pink stripes.
  c.strokeStyle = line(mode);
  c.lineWidth = 3;
  for (const sy of [-1, 1]) {
    c.beginPath();
    c.moveTo(-2, sy * 4);
    c.quadraticCurveTo(-8, sy * 22, -18, sy * 18);
    c.quadraticCurveTo(-12, sy * 8, -8, sy * 3);
    c.closePath();
    c.fillStyle = tone(mode, "#e9e0f2");
    c.fill();
    c.stroke();
  }
  c.beginPath();
  c.moveTo(24, 0);
  c.lineTo(4, -9);
  c.quadraticCurveTo(-16, -10, -18, 0);
  c.quadraticCurveTo(-16, 10, 4, 9);
  c.closePath();
  c.fillStyle = tone(mode, O_INK);
  c.fill();
  if (mode === "white") c.stroke();
  if (mode === "ink") {
    c.save();
    c.clip();
    c.fillStyle = O_HOT;
    for (const x of [-12, -5]) c.fillRect(x, -12, 3.2, 24);
    c.restore();
  }
  eye(c, 8, 0, 4, mode);
}
function drawCharger(f, e, s) {
  const { ctx } = f, t = f.time + (e.id || 0) * 0.37, ang = e.aim ?? Math.atan2(s.core.y - e.y, s.core.x - e.x);
  const winding = e.state === "windup", rushing = e.state === "rush";
  let x = e.x, y = e.y;
  if (winding) {
    // The charge lane: where it is about to go, with arrows marching along it.
    const d = Math.hypot(s.core.x - e.x, s.core.y - e.y), ux = Math.cos(ang), uy = Math.sin(ang);
    ctx.save();
    ctx.globalAlpha = 0.55 + 0.35 * Math.abs(Math.sin(t * 12));
    ctx.fillStyle = rgba(O_HOT, 0.16);
    ctx.beginPath();
    ctx.moveTo(e.x - uy * 18, e.y + ux * 18);
    ctx.lineTo(e.x + ux * d - uy * 18, e.y + uy * d + ux * 18);
    ctx.lineTo(e.x + ux * d + uy * 18, e.y + uy * d - ux * 18);
    ctx.lineTo(e.x + uy * 18, e.y - ux * 18);
    ctx.fill();
    ctx.fillStyle = O_HOT;
    ctx.strokeStyle = O_INK;
    ctx.lineWidth = 2;
    for (let k = 40 + ((t * 120) % 50); k < d - 30; k += 50) {
      const cx = e.x + ux * k, cy = e.y + uy * k;
      ctx.beginPath();
      ctx.moveTo(cx + ux * 9, cy + uy * 9);
      ctx.lineTo(cx - ux * 6 - uy * 9, cy - uy * 6 + ux * 9);
      ctx.lineTo(cx - ux * 6 + uy * 9, cy - uy * 6 - ux * 9);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
    // It shivers as it winds up.
    x += Math.sin(t * 70) * 2;
    y += Math.cos(t * 60) * 2;
  }
  if (rushing || winding) flame(f, x - Math.cos(ang) * 16, y - Math.sin(ang) * 16, ang, (14 + 5 * Math.sin(t * 50)) * (rushing ? 2.4 : 1), 1.3, "#ffe1ea", O_HOT);
  if (rushing) {
    ctx.save();
    ctx.strokeStyle = O_INK;
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    const ux = Math.cos(ang), uy = Math.sin(ang);
    for (const sy of [-14, 14]) {
      ctx.beginPath();
      ctx.moveTo(x - ux * 24 - uy * sy, y - uy * 24 + ux * sy);
      ctx.lineTo(x - ux * 58 - uy * sy, y - uy * 58 + ux * sy);
      ctx.stroke();
    }
    ctx.restore();
  }
  inked(f, "charger", 52, 52, paintCharger, x, y, ang, f.flash(`enemy:${e.id}`), winding ? 1.08 : 1);
}

function paintGunship(c, mode) {
  // A heavy crab: a round shell, two claws reaching forward and a cannon in the middle (+x).
  c.strokeStyle = line(mode);
  c.lineWidth = 3;
  for (const sy of [-1, 1]) {
    c.beginPath();
    c.moveTo(2, sy * 14);
    c.quadraticCurveTo(18, sy * 26, 28, sy * 14);
    c.lineTo(20, sy * 12);
    c.quadraticCurveTo(14, sy * 17, 6, sy * 8);
    c.closePath();
    c.fillStyle = tone(mode, O_INK);
    c.fill();
    if (mode !== "shadow") c.stroke();
  }
  c.fillStyle = tone(mode, "#4b3760");
  roundRect(c, 8, -5, 20, 10, 3);
  c.fill();
  c.stroke();
  c.beginPath();
  c.ellipse(-4, 0, 21, 19, 0, 0, TAU);
  c.fillStyle = tone(mode, O_INK);
  c.fill();
  if (mode === "white") c.stroke();
  if (mode === "ink") {
    // Shell plates.
    c.strokeStyle = "#4b3760";
    c.lineWidth = 2.5;
    c.beginPath();
    c.arc(-4, 0, 13, Math.PI * 0.55, Math.PI * 1.45);
    c.stroke();
    c.beginPath();
    c.arc(-4, 0, 6.5, Math.PI * 0.55, Math.PI * 1.45);
    c.stroke();
  }
  eye(c, 6, -7, 3.6, mode);
  eye(c, 6, 7, 3.6, mode);
}
function drawGunship(f, e, s) {
  const { ctx } = f, t = f.time + (e.id || 0) * 0.53, a = e.aim || 0;
  if (e.charging && s.phase === "play") {
    // Aim line toward what it is about to shoot, and the shot swelling in its cannon.
    const target = e.target === "core" ? s.core : s.ships.find((p) => p.id === e.target) || s.core;
    ctx.save();
    ctx.strokeStyle = O_HOT;
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.setLineDash([2, 10]);
    ctx.lineDashOffset = -t * 40;
    ctx.beginPath();
    ctx.moveTo(e.x, e.y);
    ctx.lineTo(target.x, target.y);
    ctx.stroke();
    ctx.restore();
  }
  inked(f, "gunship", 64, 64, paintGunship, e.x, e.y, a, f.flash(`enemy:${e.id}`));
  if (e.charging && s.phase === "play") {
    const k = clamp(1 - (e.timer ?? 0) / 0.65, 0.15, 1), cx = e.x + Math.cos(a) * 30, cy = e.y + Math.sin(a) * 30;
    ctx.fillStyle = O_HOT;
    ctx.strokeStyle = O_INK;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 3 + 6 * k + Math.sin(t * 30), 0, TAU);
    ctx.fill();
    ctx.stroke();
  }
  if (e.max > 1 && e.hp < e.max) healthPips(ctx, e.x, e.y - 36, e.hp, e.max, O_HOT);
}

function paintMother(c, mode) {
  // The hive: a huge ink disc with a crown of pink eyes and a scalloped skirt.
  c.strokeStyle = line(mode);
  c.lineWidth = 4;
  c.beginPath();
  for (let i = 0; i < 18; i++) {
    const a0 = (i / 18) * TAU, a1 = ((i + 1) / 18) * TAU, am = (a0 + a1) / 2;
    if (!i) c.moveTo(Math.cos(a0) * 50, Math.sin(a0) * 50);
    c.quadraticCurveTo(Math.cos(am) * 64, Math.sin(am) * 64, Math.cos(a1) * 50, Math.sin(a1) * 50);
  }
  c.closePath();
  c.fillStyle = tone(mode, "#4b3760");
  c.fill();
  c.stroke();
  c.beginPath();
  c.arc(0, 0, 46, 0, TAU);
  c.fillStyle = tone(mode, O_INK);
  c.fill();
  if (mode === "white") c.stroke();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    eye(c, Math.cos(a) * 33, Math.sin(a) * 33, 5.5, mode);
  }
  c.beginPath();
  c.arc(0, 0, 18, 0, TAU);
  c.fillStyle = tone(mode, "#4b3760");
  c.fill();
  eye(c, 0, 0, 11, mode);
}
function drawMother(f, e, s) {
  const { ctx } = f, t = f.time;
  // Tentacles swaying under it.
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.strokeStyle = O_INK;
  ctx.lineCap = "round";
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TAU + t * 0.2;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 52, Math.sin(a) * 52);
    const w = Math.sin(t * 3 + i) * 10;
    ctx.quadraticCurveTo(Math.cos(a) * 70 - Math.sin(a) * w, Math.sin(a) * 70 + Math.cos(a) * w, Math.cos(a + 0.1) * 84, Math.sin(a + 0.1) * 84);
    ctx.stroke();
  }
  ctx.restore();
  const charge = e.charging && s.phase === "play";
  // It is hit all the time, so a hit makes it flinch instead of flashing white.
  const hit = f.flash(`enemy:${e.id}`);
  inked(f, "mother", 136, 136, paintMother, e.x + hit * 3, e.y, t * 0.25, 0, (charge ? 1.04 + 0.03 * Math.sin(t * 30) : 1) * (1 - 0.04 * hit));
}

function healthPips(ctx, x, y, hp, max, color) {
  const w = Math.min(9, 46 / max), total = w * max + (max - 1) * 3;
  ctx.fillStyle = O_INK;
  roundRect(ctx, x - total / 2 - 3, y - 3, total + 6, 10, 4);
  ctx.fill();
  for (let i = 0; i < max; i++) {
    ctx.fillStyle = i < hp ? color : "#5a4a6a";
    ctx.fillRect(x - total / 2 + i * (w + 3), y, w, 4);
  }
}

function paintBolt(c, fill) {
  c.lineWidth = 3;
  c.strokeStyle = O_INK;
  c.fillStyle = fill;
  orbitStar(c, 0, 0, 13, 0);
  c.fill();
  c.stroke();
  c.fillStyle = "#ffffff";
  c.beginPath();
  c.arc(0, 0, 3.6, 0, TAU);
  c.fill();
}
function drawBolts(f, s, bolts) {
  const { ctx, time: t } = f;
  for (const b of bolts) {
    // Enemy shots are spinning pink stars; knocked back, they take the blocker's colour.
    const fill = b.power ? O_SUN : b.reflected ? playerColor(s, b.by, "#7fd4ff") : O_HOT;
    const speed = Math.hypot(b.vx, b.vy) || 1, ux = b.vx / speed, uy = b.vy / speed;
    ctx.strokeStyle = rgba(fill, 0.5);
    ctx.lineWidth = 8;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(b.x - ux * 24, b.y - uy * 24);
    ctx.lineTo(b.x - ux * 8, b.y - uy * 8);
    ctx.stroke();
    sprite(f, "bolt:" + fill, 32, 32, (c) => paintBolt(c, fill), b.x, b.y, t * 8 + b.id, 1, (b.power ? 1.5 : 1) + 0.1 * Math.sin(t * 20 + b.id));
  }
}

function drawTracers(ctx, bullets) {
  ctx.save();
  ctx.lineCap = "round";
  for (const b of bullets) {
    const tx = b.x - b.vx * 0.024, ty = b.y - b.vy * 0.024;
    ctx.strokeStyle = O_INK;
    ctx.lineWidth = 7.5;
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.strokeStyle = b.color || "#ffffff";
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(b.x, b.y, 1.8, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function paintKit(c) {
  c.lineWidth = 3;
  c.strokeStyle = O_INK;
  c.fillStyle = "#ffffff";
  c.beginPath();
  c.arc(0, 0, 16, 0, TAU);
  c.fill();
  c.stroke();
  c.fillStyle = O_KIT_GREEN;
  c.beginPath();
  for (const [x, y] of [[-4, -11], [4, -11], [4, -4], [11, -4], [11, 4], [4, 4], [4, 11], [-4, 11], [-4, 4], [-11, 4], [-11, -4], [-4, -4]]) c.lineTo(x, y);
  c.closePath();
  c.fill();
  c.lineWidth = 2.2;
  c.stroke();
}
function drawKits(f, kits) {
  const { ctx, time: t } = f;
  for (const k of kits) {
    const fade = clamp(k.life / 2, 0, 1), blink = k.life < 2 ? (Math.sin(t * 14) > 0 ? 1 : 0.35) : 1;
    ctx.save();
    ctx.globalAlpha *= fade * blink;
    ctx.strokeStyle = O_KIT_GREEN;
    ctx.lineWidth = 3;
    ctx.setLineDash([6, 6]);
    ctx.lineDashOffset = t * 20;
    ctx.beginPath();
    ctx.arc(k.x, k.y, 26 + 3 * Math.sin(t * 5), 0, TAU);
    ctx.stroke();
    ctx.restore();
    sprite(f, "kit", 40, 40, paintKit, k.x, k.y + Math.sin(t * 4 + k.id) * 2, Math.sin(t * 3 + k.id) * 0.15, fade * blink);
  }
}

// An arriving group: an inked arrow sign at the edge it comes in from, sized by the threat.
function drawWarnings(f, s) {
  const { ctx, time: t } = f;
  for (const w of s.warnings || []) {
    const left = (w.arrive ?? 0) - (s.time ?? 0), big = w.kind === "mother" ? 1.6 : w.kind === "gunship" ? 1.2 : 1;
    const on = Math.sin(t * 12) > -0.3;
    ctx.save();
    ctx.translate(w.x, w.y);
    ctx.rotate(w.angle + Math.PI);
    ctx.scale(big, big);
    // Arrows marching in from the edge.
    for (let i = 0; i < 3; i++) {
      const x = 14 + i * 18 + (left > 0 ? (t * 50) % 18 : 0);
      ctx.beginPath();
      ctx.moveTo(x + 12, 0);
      ctx.lineTo(x - 4, -14);
      ctx.lineTo(x + 1, 0);
      ctx.lineTo(x - 4, 14);
      ctx.closePath();
      ctx.fillStyle = rgba(O_HOT, 0.9 - i * 0.25);
      ctx.fill();
      ctx.strokeStyle = O_INK;
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }
    // The sign: a pink diamond with a "!".
    ctx.rotate(-(w.angle + Math.PI));
    ctx.beginPath();
    ctx.moveTo(0, -20);
    ctx.lineTo(20, 0);
    ctx.lineTo(0, 20);
    ctx.lineTo(-20, 0);
    ctx.closePath();
    ctx.fillStyle = on ? O_HOT : "#ffffff";
    ctx.fill();
    ctx.strokeStyle = O_INK;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = on ? "#ffffff" : O_INK;
    ctx.fillRect(-2.5, -11, 5, 13);
    ctx.fillRect(-2.5, 5, 5, 5);
    ctx.restore();
  }
}

/** A flat comic starburst: the look of every explosion and hit in Orbit Crew. k runs 0 to 1. */
export function drawOrbitBurst(ctx, x, y, size, k, color = O_SUN, seed = 0) {
  if (k >= 1) return;
  // Pops out fast, holds, then shrinks away: flat, like a printed sticker.
  const grow = ease.out(Math.min(1, k * 3)), fade = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
  const r = size * (0.45 + 0.7 * grow) * (k < 0.55 ? 1 : 1 - 0.6 * (k - 0.55) / 0.45), points = 9;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(seed);
  ctx.globalAlpha *= fade;
  ctx.lineJoin = "round";
  const shape = (rr, inner) => {
    ctx.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const a = (i / (points * 2)) * TAU, jag = i % 2 ? inner : 1 + 0.18 * Math.sin(seed * 7 + i * 2.3);
      ctx.lineTo(Math.cos(a) * rr * jag, Math.sin(a) * rr * jag);
    }
    ctx.closePath();
  };
  shape(r, 0.55);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = O_INK;
  ctx.lineWidth = 3;
  ctx.stroke();
  shape(r * 0.55, 0.6);
  ctx.fillStyle = k < 0.25 ? "#ffffff" : "#fff2a8";
  ctx.fill();
  ctx.restore();
}

function shipIcon(ctx, x, y, size, color, alpha = 1, rot = -Math.PI / 2) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(size / 40, size / 40);
  ctx.lineJoin = "round";
  paintShipBody(ctx, color, "ink");
  ctx.restore();
}

/** A printed ticket: paper card, ink border, offset ink shadow and a coloured header strip. */
function hudCard(ctx, x, y, w, h, accent = O_SUN) {
  ctx.fillStyle = O_INK;
  roundRect(ctx, x + 4, y + 4, w, h, 8);
  ctx.fill();
  ctx.fillStyle = "#fff8ea";
  roundRect(ctx, x, y, w, h, 8);
  ctx.fill();
  ctx.save();
  roundRect(ctx, x, y, w, h, 8);
  ctx.clip();
  ctx.fillStyle = accent;
  ctx.fillRect(x, y, w, 26);
  ctx.fillStyle = O_INK;
  ctx.fillRect(x, y + 26, w, 2.5);
  ctx.restore();
  ctx.strokeStyle = O_INK;
  ctx.lineWidth = 3;
  roundRect(ctx, x, y, w, h, 8);
  ctx.stroke();
}
function cardTitle(ctx, text, x, y) {
  drawText(ctx, text, x, y, { size: 14, weight: 900, color: O_INK, align: "center", spacing: 1.5 });
}

function drawArenaHud(f, s) {
  const { ctx } = f;
  const L = 8, W = 84, cx = L + W / 2;
  // Wave, with how much of it is left.
  hudCard(ctx, L, 12, W, 142, "#8fd3c1");
  cardTitle(ctx, "WAVE", cx, 26);
  drawText(ctx, String(s.wave), cx, 78, { size: 60, weight: 900, color: O_INK, align: "center", family: FONTS.display });
  drawText(ctx, `OF ${s.maxWaves}`, cx, 116, { size: 14, weight: 900, color: "#6b5a7a", align: "center", spacing: 1.5 });
  const done = s.between > 0 || s.phase === "end" ? 1 : 1 - clamp((s.waveLeft ?? 0) / Math.max(1, s.waveTotal ?? 1), 0, 1);
  ctx.fillStyle = "#e7d3b0";
  roundRect(ctx, L + 12, 132, W - 24, 9, 4);
  ctx.fill();
  ctx.fillStyle = "#2f9c86";
  roundRect(ctx, L + 12, 132, Math.max(9, (W - 24) * done), 9, 4);
  ctx.fill();
  ctx.strokeStyle = O_INK;
  ctx.lineWidth = 2;
  roundRect(ctx, L + 12, 132, W - 24, 9, 4);
  ctx.stroke();
  // Reactor.
  const frac = clamp((s.core.hp ?? 0) / (s.core.max || 20), 0, 1), col = coreColor(frac);
  const danger = frac <= 0.3 && s.phase === "play" ? (Math.sin(f.time * 10) > 0 ? 1 : 0) : 0;
  hudCard(ctx, L, 168, W, 156, danger ? O_HOT : col);
  cardTitle(ctx, "REACTOR", cx, 182);
  drawText(ctx, `${Math.round(frac * 100)}%`, cx, 220, { size: 25, weight: 900, color: frac <= 0.3 ? O_HOT : O_INK, align: "center", family: FONTS.display });
  for (let i = 0; i < 10; i++) {
    ctx.fillStyle = i < Math.ceil(frac * 10) ? (frac > 0.5 ? O_SUN : col) : "#e7d3b0";
    roundRect(ctx, L + 16, 304 - i * 7, W - 32, 5, 1.5);
    ctx.fill();
  }
  ctx.strokeStyle = O_INK;
  ctx.lineWidth = 2;
  roundRect(ctx, L + 13, 239, W - 26, 75, 4);
  ctx.stroke();
  // Team score.
  const team = s.ships.reduce((a, p) => a + (p.score || 0), 0);
  hudCard(ctx, L, 630, W, 76, "#ffd84a");
  cardTitle(ctx, "SCORE", cx, 644);
  drawText(ctx, String(team), cx, 680, { size: 25, weight: 900, color: O_INK, align: "center", family: FONTS.display, maxWidth: W - 10 });
  // Crew: one card each, hull pips and kills.
  const R = SCREEN_W - L - W - 4;
  s.ships.forEach((p, i) => {
    const y = 12 + i * 94, down = p.respawn > 0, col2 = p.color || "#fff";
    hudCard(ctx, R, y, W, 84, col2);
    drawText(ctx, p.name, R + W / 2, y + 14, { size: 14, weight: 900, color: O_INK, align: "center", maxWidth: W - 12 });
    const badge = connectionBadge(p);
    if (badge) drawText(ctx, badge, R + W / 2, y + 76, { size: 10, weight: 700, color: "#6b5a7a", align: "center", maxWidth: W - 8 });
    shipIcon(ctx, R + 22, y + 50, 26, col2, down ? 0.35 : 1);
    if (down) drawText(ctx, `${Math.ceil(p.respawn)}s`, R + W - 10, y + 50, { size: 20, weight: 900, color: O_HOT, align: "right" });
    else drawText(ctx, String(p.kills || 0), R + W - 10, y + 50, { size: 24, weight: 900, color: O_INK, align: "right", family: FONTS.display });
    if (!badge) for (let k = 0; k < 3; k++) {
      ctx.fillStyle = k < Math.max(0, p.hp) && !down ? O_KIT_GREEN : "#e7d3b0";
      roundRect(ctx, R + 14 + k * 20, y + 70, 16, 6, 2);
      ctx.fill();
      ctx.strokeStyle = O_INK;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  });
  // The mothership's health, while it is out.
  const mother = s.enemies.find((e) => e.kind === "mother");
  if (mother && s.phase === "play") {
    const w = 480, x = 640 - w / 2, y = 22, k = clamp(mother.hp / (mother.max || 1), 0, 1);
    ctx.fillStyle = O_INK;
    roundRect(ctx, x - 10, y - 10, w + 28, 40, 10);
    ctx.fill();
    ctx.fillStyle = "#fff8ea";
    roundRect(ctx, x - 14, y - 14, w + 28, 40, 10);
    ctx.fill();
    ctx.strokeStyle = O_INK;
    ctx.lineWidth = 3;
    ctx.stroke();
    drawText(ctx, "MOTHERSHIP", x, y + 6, { size: 15, weight: 900, color: O_INK, spacing: 1.5 });
    ctx.fillStyle = "#e7d3b0";
    roundRect(ctx, x + 124, y - 2, w - 124, 14, 5);
    ctx.fill();
    ctx.fillStyle = O_HOT;
    roundRect(ctx, x + 124, y - 2, Math.max(10, (w - 124) * k), 14, 5);
    ctx.fill();
    ctx.lineWidth = 2.5;
    roundRect(ctx, x + 124, y - 2, w - 124, 14, 5);
    ctx.stroke();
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
  if (show(seen.block, 6) && !(seen.parry < t)) return { items: [["JUST AS A SHOT HITS: PERFECT PARRY", "shield"]], alpha: clamp(seen.block + 6 - t, 0, 1) };
  if (show(seen.link, 4) && !(s.blasts > 0)) return { items: [["KEEP HOLDING TOGETHER: LINK BLAST", "shield"]], alpha: clamp(seen.link + 4 - t, 0, 1) };
  if (t >= 22 && t < 30 && seen.link === undefined && (s.ships || []).length > 1) return { items: [["HOLD IT NEXT TO A CREWMATE: LINK BLAST", "shield"]], alpha: clamp(Math.min(t - 22, 30 - t), 0, 1) };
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
  ctx.font = `900 17px ${FONTS.ui}`;
  const chips = hint.items.map(([label, key]) => {
    const name = key === "kit" ? "+" : keys[key];
    const chip = key === "kit" ? 30 : ctx.measureText(name).width + 22;
    return { label, key, name, chip, width: chip + 10 + ctx.measureText(label).width + label.length };
  });
  const gap = 30, total = chips.reduce((a, c) => a + c.width, 0) + gap * (chips.length - 1) + 40;
  let x = 640 - total / 2;
  ctx.fillStyle = O_INK;
  roundRect(ctx, x + 4, 666, total, 42, 21);
  ctx.fill();
  ctx.fillStyle = "#fff8ea";
  roundRect(ctx, x, 662, total, 42, 21);
  ctx.fill();
  ctx.strokeStyle = O_INK;
  ctx.lineWidth = 3;
  ctx.stroke();
  x += 20;
  for (const c of chips) {
    ctx.fillStyle = c.key === "kit" ? O_KIT_GREEN : c.key === "shield" ? "#7fd4ff" : c.key === "fire" ? O_SUN : "#d9cbe6";
    roundRect(ctx, x, 669, c.chip, 28, 9);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.stroke();
    drawText(ctx, c.name, x + c.chip / 2, 683.5, { size: c.key === "kit" ? 22 : 15, weight: 900, color: O_INK, align: "center" });
    drawText(ctx, c.label, x + c.chip + 10, 683.5, { size: 17, weight: 900, color: O_INK, spacing: 1 });
    x += c.width + gap;
  }
  ctx.restore();
}

/** Linked shields: an inked beam between the two ships, crackling, and at its middle a paper dial
 *  that fills as the pair keeps holding. Full, it blasts (the dial then shows the pair resting).
 *  Printed like the rest of the arena: ink and flat colour, since light would vanish on the paper. */
function drawLinks(f, s) {
  const { ctx } = f, ships = new Map(s.ships.map((p) => [p.id, p]));
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const l of s.links || []) {
    const a = ships.get(l.a), b = ships.get(l.b);
    if (!a || !b) continue;
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, nx = -dy / d, ny = dx / d, k = l.resting ? 0.45 : 0.7 + 0.3 * (l.charge || 0);
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    if (!l.resting && (l.charge || 0) > 0.05) {
      // The blast's reach, dashed, so the pair can see what it will catch.
      ctx.setLineDash([8, 10]);
      ctx.strokeStyle = rgba(O_INK, 0.2 + 0.4 * l.charge);
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(mx, my, 210, 0, TAU); ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.globalAlpha = k;
    ctx.strokeStyle = O_INK;
    ctx.lineWidth = 11;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.strokeStyle = l.resting ? "#b9aec6" : "#7fd4ff";
    ctx.lineWidth = 6;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    if (!l.resting) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(a.x, a.y);
      for (let i = 1; i < 12; i++) {const u = i / 12, jag = Math.sin(f.time * 40 + i * 2.3) * 4 * k; ctx.lineTo(a.x + dx * u + nx * jag, a.y + dy * u + ny * jag);}
      ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#fff8ea";
    ctx.beginPath(); ctx.arc(mx, my, 24, 0, TAU); ctx.fill();
    ctx.strokeStyle = O_INK; ctx.lineWidth = 3; ctx.stroke();
    ctx.strokeStyle = l.resting ? "#b9aec6" : "#2f9fe0";
    ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(mx, my, 16, -Math.PI / 2, -Math.PI / 2 + TAU * (l.resting ? 1 : l.charge || 0)); ctx.stroke();
    drawText(ctx, l.resting ? "…" : "LINK", mx, my + 1, { size: 10, weight: 900, color: O_INK, align: "center" });
  }
  ctx.restore();
}
/** A perfect parry, a reactor save or a link blast: an inked ring and a few words where it happened. */
function drawCallouts(f, s) {
  const { ctx } = f;
  ctx.save();
  for (const c of s.callouts || []) {
    const k = clamp(1 - c.life / 1.1, 0, 1), fade = clamp(c.life / 0.4, 0, 1);
    ctx.strokeStyle = O_INK;
    if (c.kind === "blast") {
      ctx.globalAlpha = fade * 0.9;
      ctx.lineWidth = 10 * (1 - k) + 2;
      ctx.beginPath(); ctx.arc(c.x, c.y, (c.radius || 210) * ease.out(clamp(k * 2.4, 0, 1)), 0, TAU); ctx.stroke();
    } else {
      ctx.globalAlpha = fade;
      ctx.lineWidth = 5 * (1 - k) + 1;
      ctx.beginPath(); ctx.arc(c.x, c.y, 10 + 40 * ease.out(clamp(k * 3, 0, 1)), 0, TAU); ctx.stroke();
    }
    const label = c.kind === "blast" ? (c.count ? `LINK BLAST x${c.count}` : "LINK BLAST") : c.kind === "save" ? "REACTOR SAVE!" : "PERFECT PARRY";
    ctx.globalAlpha = fade;
    drawText(ctx, label, clamp(c.x, 90, 870), clamp(c.y - 34 - k * 26, 30, 610), { size: c.kind === "blast" ? 26 : 22, weight: 900, color: c.kind === "blast" ? "#7fd4ff" : O_SUN, align: "center", stroke: O_INK, strokeWidth: 6 });
  }
  ctx.restore();
}

function drawArena(f, s) {
  const { ctx } = f, over = s.phase === "end";
  ctx.save();
  ctx.translate(f.shakeX, f.shakeY);
  staticLayer(f, "arena:poster", (c) => paintSpace(c));
  ctx.save();
  // Enemies gather off the edge of the world; the HUD columns stay clean paper.
  ctx.beginPath();
  ctx.rect(ARENA_X + 1.5, -60, SCREEN_W - ARENA_X * 2 - 3, SCREEN_H + 120);
  ctx.clip();
  ctx.translate(ARENA_X, 0);
  ctx.scale(ARENA_SCALE, ARENA_SCALE);
  f.layer("ground");
  drawCore(f, s);
  f.layer("trails");
  if (!over) {
    drawWarnings(f, s);
    drawKits(f, s.kits || []);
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
      if (p.shield && !over) drawShield(f, p, f.time + i, s.time ?? null);
    } else if (p.respawn > 0 && !over) {
      // Return beacon beside the reactor.
      const a = -Math.PI / 2 + (i / Math.max(1, s.ships.length)) * TAU;
      const bx = s.core.x + Math.cos(a) * 70, by = s.core.y + Math.sin(a) * 70;
      ctx.fillStyle = "#fff8ea";
      ctx.strokeStyle = O_INK;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(bx, by, 17, 0, TAU);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = p.color || "#fff";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(bx, by, 17, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(1 - p.respawn / 3, 0, 1));
      ctx.stroke();
      shipIcon(ctx, bx, by, 15, p.color || "#fff", 0.55 + 0.45 * Math.sin(f.time * 8));
    }
  });
  if (!over) drawBolts(f, s, s.bolts || []);
  // Without the scene, effects are drawn from the state as starbursts; the scene draws its own.
  if (!f.fx && !over) {
    for (const e of s.effects || []) {
      const big = e.kind === "boom" ? 2.6 : e.kind === "kill" || e.kind === "damage" || e.kind === "core" ? 1 : 0.55;
      if (e.kind === "dash" || e.kind === "revive" || e.kind === "repair" || e.kind === "block") {
        ctx.save();
        ctx.globalAlpha = clamp(e.life / 0.35, 0, 1);
        ctx.strokeStyle = e.kind === "repair" ? O_KIT_GREEN : e.color || O_INK;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(e.x, e.y, 14 + 40 * (1 - e.life / 0.35), 0, TAU);
        ctx.stroke();
        ctx.restore();
      } else drawOrbitBurst(ctx, e.x, e.y, 34 * big, clamp(1 - e.life / 0.35, 0, 1), e.kind === "core" ? O_HOT : O_SUN, e.x * 0.1);
    }
  }
  if (!over) drawLinks(f, s);
  f.layer("air");
  if (!over) drawCallouts(f, s);
  // Name tags and hull pips; a tag that would cover another one moves up a line.
  if (!over) {
    const placed = [];
    for (const p of s.ships) {
      if (!(p.hp > 0) || p.respawn > 0) continue;
      let y = p.y - 42;
      for (let guard = 0; guard < 6 && placed.some((q) => Math.abs(q.x - p.x) < 64 && Math.abs(q.y - y) < 18); guard++) y -= 18;
      placed.push({ x: p.x, y });
      ctx.font = `900 13px ${FONTS.ui}`;
      const w = Math.min(110, ctx.measureText(p.name).width) + 14;
      ctx.fillStyle = p.color || "#fff";
      roundRect(ctx, p.x - w / 2, y - 9, w, 18, 6);
      ctx.fill();
      ctx.strokeStyle = O_INK;
      ctx.lineWidth = 2;
      ctx.stroke();
      drawText(ctx, p.name, p.x, y, { size: 13, weight: 900, color: O_INK, align: "center", maxWidth: 110 });
      if (p.hp < 3) healthPips(ctx, p.x, p.y + 32, p.hp, 3, O_KIT_GREEN);
    }
  }
  ctx.restore();
  ctx.restore();
  if (f.bare) return;
  drawArenaHud(f, s);
  drawOrbitHint(f, s);
  f.layer("hud");
  drawCountdown(f, s, O_SUN);
  if (over) {
    const r = s.result || {};
    const title = r.won ? "REACTOR SAVED" : r.reason === "time" ? "OUT OF TIME" : r.reason === "crew" ? "CREW LEFT" : "REACTOR LOST";
    const rows = scoreRows(s, [...(r.scores || [])].sort((a, b) => (b.score || 0) - (a.score || 0)), (x) => `${x.score || 0} pts`);
    const keys = orbitKeys(s), k = ease.out(clamp(f.phaseAge / 0.55, 0, 1));
    // An ink wash with the sun's rays printed through it, so the podium sits on the poster.
    ctx.save();
    ctx.globalAlpha = k;
    ctx.fillStyle = rgba(O_INK, 0.93);
    ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
    ctx.translate(640, 360);
    ctx.rotate(f.time * 0.05);
    ctx.fillStyle = rgba(r.won ? O_SUN : O_HOT, 0.07);
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU;
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 900, a, a + TAU / 32);
      ctx.closePath();
    }
    ctx.fill();
    ctx.restore();
    drawResults(f, {
      title,
      subtitle: (r.won ? `All ${s.maxWaves} waves cleared` : `Lost on wave ${r.wave ?? s.wave} of ${s.maxWaves}`) + ` · ${r.parries || 0} perfect ${r.parries === 1 ? "parry" : "parries"} · ${r.blasts || 0} link ${r.blasts === 1 ? "blast" : "blasts"}`,
      accent: r.won ? O_SUN : O_HOT,
      rows,
      podium: true,
      dim: 0,
      note: keys.fire === "Space" ? "Press Enter to play again." : keys.fire === "FIRE" ? "Press START on your phone to play again." : "Press START on a phone, or Enter, to play again.",
    });
  }
  f.layer("top");
}
RENDERERS["orbit-crew"] = drawArena;

// =======================================================================================
// MIDNIGHT TABLE: social deduction around one candle, seen from above.
//
// Art direction: cut paper under a single candle. Four inks (violet-black, bone paper,
// blood red, flame yellow) plus each guest's colour; flat shapes with a hand-cut wobble,
// hard offset shadows instead of blur, and the candle's light drawn as stepped bands like a
// linocut. Every guest is a different paper puppet (silhouette, hat or hair, eyes that
// follow the accusation), so a table of eight reads at a glance.

const TABLE = { x: 640, y: 372, rx: 356, ry: 198 };
const SEATS = { rx: 458, ry: 262 };
const MT = { ink: "#160f1d", ink2: "#251a2e", paper: "#f1e3c6", blood: "#d63a2f", flame: "#ffcf4a", night: "#2b3770" };
const FLAME = { x: 640, y: 338 };

export function seatPosition(i, n) {
  const a = -Math.PI / 2 + (i / Math.max(1, n)) * TAU;
  return [TABLE.x + Math.cos(a) * SEATS.rx, TABLE.y + Math.sin(a) * SEATS.ry];
}

/** An ellipse cut by hand: the radius wanders a little, the same way every time. */
function cutEllipse(c, x, y, rx, ry, seed, amp = 0.012) {
  const a1 = seed * 1.7, a2 = seed * 3.1, a3 = seed * 0.37;
  c.beginPath();
  for (let i = 0; i <= 120; i++) {
    const a = (i / 120) * TAU;
    const k = 1 + amp * (Math.sin(a * 3 + a1) * 0.5 + Math.sin(a * 7 + a2) * 0.35 + Math.sin(a * 13 + a3) * 0.15);
    const px = x + Math.cos(a) * rx * k, py = y + Math.sin(a) * ry * k;
    i ? c.lineTo(px, py) : c.moveTo(px, py);
  }
  c.closePath();
}

function paintVampireRoom(c) {
  const rand = seeded(1218);
  // Floor: violet-black paper with a stamped pattern of moons and dots.
  c.fillStyle = MT.ink;
  c.fillRect(-40, -40, SCREEN_W + 80, SCREEN_H + 80);
  c.fillStyle = MT.ink2;
  for (let y = -20; y < SCREEN_H + 40; y += 60) {
    for (let x = -20 + ((y / 60) % 2) * 45; x < SCREEN_W + 40; x += 90) {
      const jx = x + (rand() - 0.5) * 8, jy = y + (rand() - 0.5) * 8;
      c.beginPath();
      c.arc(jx, jy, 9, 0, TAU);
      c.arc(jx + 5, jy - 3, 8, 0, TAU, true);
      c.fill("evenodd");
      c.beginPath();
      c.arc(jx + 45, jy + 30, 2.5, 0, TAU);
      c.fill();
    }
  }
  // The candle's light on the floor: hard bands, not a gradient.
  const bands = ["#2a1d31", "#33223a", "#3d2842"];
  bands.forEach((col, i) => {
    c.fillStyle = col;
    cutEllipse(c, TABLE.x, TABLE.y + 8, 600 - i * 52, 350 - i * 30, 3 + i, 0.02);
    c.fill();
  });
  // Table: a hard offset shadow, the oxblood top and a paper lace ring.
  c.fillStyle = "rgba(6,3,10,0.75)";
  cutEllipse(c, TABLE.x + 12, TABLE.y + 18, TABLE.rx + 4, TABLE.ry + 4, 9);
  c.fill();
  c.fillStyle = "#4a1520";
  cutEllipse(c, TABLE.x, TABLE.y, TABLE.rx, TABLE.ry, 11);
  c.fill();
  c.lineWidth = 5;
  c.strokeStyle = MT.ink;
  c.stroke();
  // Lace ring: scallops of paper just inside the rim.
  c.fillStyle = MT.paper;
  const lace = 64;
  for (let i = 0; i < lace; i++) {
    const a = (i / lace) * TAU;
    const x = TABLE.x + Math.cos(a) * (TABLE.rx - 26), y = TABLE.y + Math.sin(a) * (TABLE.ry - 20);
    c.beginPath();
    c.arc(x, y, 6.5, 0, TAU);
    c.fill();
  }
  c.fillStyle = "#4a1520";
  cutEllipse(c, TABLE.x, TABLE.y, TABLE.rx - 31, TABLE.ry - 25, 13, 0.004);
  c.fill();
  c.fillStyle = MT.ink;
  for (let i = 0; i < lace; i++) {
    const a = ((i + 0.5) / lace) * TAU;
    c.beginPath();
    c.arc(TABLE.x + Math.cos(a) * (TABLE.rx - 26), TABLE.y + Math.sin(a) * (TABLE.ry - 20), 1.8, 0, TAU);
    c.fill();
  }
  // Light bands on the table top around the candle.
  [["#5a1a26", 270, 150], ["#6c2030", 205, 112], ["#80283a", 140, 78], ["#963244", 82, 48]].forEach(([col, rx, ry], i) => {
    c.fillStyle = col;
    cutEllipse(c, FLAME.x, TABLE.y - 4, rx, ry, 20 + i, 0.03);
    c.fill();
  });
  // Props, flat and cut: a goblet, a garlic bulb and three face-down cards.
  c.save();
  c.translate(430, 312);
  c.fillStyle = "rgba(6,3,10,0.6)";
  c.beginPath();
  c.arc(5, 6, 20, 0, TAU);
  c.fill();
  c.fillStyle = MT.flame;
  c.beginPath();
  c.arc(0, 0, 20, 0, TAU);
  c.fill();
  c.lineWidth = 3;
  c.strokeStyle = MT.ink;
  c.stroke();
  c.fillStyle = "#7a0f1c";
  c.beginPath();
  c.arc(0, 0, 13, 0, TAU);
  c.fill();
  c.fillStyle = MT.paper;
  c.beginPath();
  c.ellipse(-4, -5, 4, 2, -0.6, 0, TAU);
  c.fill();
  c.restore();
  c.save();
  c.translate(842, 300);
  c.rotate(0.4);
  c.fillStyle = "rgba(6,3,10,0.6)";
  c.beginPath();
  c.ellipse(5, 6, 18, 16, 0, 0, TAU);
  c.fill();
  c.fillStyle = MT.paper;
  for (const dx of [-9, 9, 0]) {
    c.beginPath();
    c.ellipse(dx, 2, 10, 14, dx * 0.03, 0, TAU);
    c.fill();
    c.lineWidth = 2.5;
    c.strokeStyle = MT.ink;
    c.stroke();
  }
  c.fillStyle = MT.ink;
  c.beginPath();
  c.moveTo(-3, -12);
  c.quadraticCurveTo(0, -24, 4, -26);
  c.lineTo(4, -22);
  c.quadraticCurveTo(2, -18, 3, -12);
  c.fill();
  c.restore();
  for (let k = 0; k < 3; k++) {
    c.save();
    c.translate(800 + k * 14, 440 - k * 3);
    c.rotate(-0.35 + k * 0.25);
    c.fillStyle = "rgba(6,3,10,0.6)";
    roundRect(c, -16, -20, 38, 50, 4);
    c.fill();
    c.fillStyle = MT.paper;
    roundRect(c, -20, -26, 38, 50, 4);
    c.fill();
    c.lineWidth = 2.5;
    c.strokeStyle = MT.ink;
    c.stroke();
    c.fillStyle = MT.blood;
    c.beginPath();
    c.moveTo(-1, -12);
    c.lineTo(9, -1);
    c.lineTo(-1, 10);
    c.lineTo(-11, -1);
    c.closePath();
    c.fill();
    c.restore();
  }
  // Candle plate.
  c.fillStyle = "rgba(6,3,10,0.6)";
  c.beginPath();
  c.ellipse(FLAME.x + 6, 388, 46, 22, 0, 0, TAU);
  c.fill();
  c.fillStyle = MT.flame;
  c.beginPath();
  c.ellipse(FLAME.x, 382, 46, 22, 0, 0, TAU);
  c.fill();
  c.lineWidth = 3.5;
  c.strokeStyle = MT.ink;
  c.stroke();
  c.strokeStyle = "rgba(22,15,29,0.35)";
  c.lineWidth = 2;
  c.beginPath();
  c.ellipse(FLAME.x, 382, 34, 15, 0, 0, TAU);
  c.stroke();
  // Candle body: a stub of wax with drips.
  c.fillStyle = MT.paper;
  c.beginPath();
  c.moveTo(FLAME.x - 17, 352);
  c.lineTo(FLAME.x - 17, 381);
  c.quadraticCurveTo(FLAME.x, 389, FLAME.x + 17, 381);
  c.lineTo(FLAME.x + 17, 352);
  c.closePath();
  c.fill();
  c.lineWidth = 3.5;
  c.strokeStyle = MT.ink;
  c.stroke();
  c.fillStyle = "#d9c7a4";
  c.beginPath();
  c.moveTo(FLAME.x + 5, 352);
  c.lineTo(FLAME.x + 17, 352);
  c.lineTo(FLAME.x + 17, 381);
  c.quadraticCurveTo(FLAME.x + 11, 384, FLAME.x + 5, 385);
  c.closePath();
  c.fill();
  c.fillStyle = MT.paper;
  c.beginPath();
  c.ellipse(FLAME.x, 352, 17, 6, 0, 0, TAU);
  c.fill();
  c.lineWidth = 3;
  c.stroke();
  c.beginPath();
  c.moveTo(FLAME.x - 10, 356);
  c.quadraticCurveTo(FLAME.x - 12, 368, FLAME.x - 8, 368);
  c.quadraticCurveTo(FLAME.x - 5, 368, FLAME.x - 6, 357);
  c.fill();
  c.strokeStyle = MT.ink;
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(FLAME.x, 352);
  c.lineTo(FLAME.x + 1, 344);
  c.stroke();
}

// --- The guests ------------------------------------------------------------------------

/** Each guest's paper body; drawn around the seat, roughly 84 wide and 90 tall. */
function guestBody(c, v) {
  c.beginPath();
  switch (v % 8) {
    case 0: // tall
      roundRect(c, -25, -40, 50, 84, 24);
      break;
    case 1: // round
      c.arc(0, 6, 38, 0, TAU);
      break;
    case 2: // hooded
      c.moveTo(0, -54);
      c.quadraticCurveTo(30, -30, 40, 44);
      c.lineTo(-40, 44);
      c.quadraticCurveTo(-30, -30, 0, -54);
      break;
    case 3: // bell
      c.moveTo(-17, -32);
      c.quadraticCurveTo(0, -46, 17, -32);
      c.quadraticCurveTo(24, 10, 40, 44);
      c.lineTo(-40, 44);
      c.quadraticCurveTo(-24, 10, -17, -32);
      break;
    case 4: // square
      roundRect(c, -36, -30, 72, 74, 12);
      break;
    case 5: // pear
      c.moveTo(0, -34);
      c.bezierCurveTo(24, -34, 22, -6, 38, 22);
      c.quadraticCurveTo(42, 44, 0, 44);
      c.quadraticCurveTo(-42, 44, -38, 22);
      c.bezierCurveTo(-22, -6, -24, -34, 0, -34);
      break;
    case 6: // small
      c.ellipse(0, 12, 32, 32, 0, 0, TAU);
      break;
    default: // egg
      c.ellipse(0, 2, 31, 42, 0, 0, TAU);
  }
  c.closePath();
}
const EYE_Y = [-16, -2, -10, -14, -8, -6, 6, -12];

function guestAccessory(c, v, body, out, rim) {
  let ink = out ? "#2c2531" : MT.ink, paper = out ? "#8d8590" : MT.paper, blood = out ? "#6b5a62" : MT.blood, flame = out ? "#9a9090" : MT.flame;
  // The rim pass paints every piece in one light tone, a little up and left: the paper's cut
  // edge catching the candle, which keeps black hats and hair visible on the black floor.
  if (rim) ink = paper = blood = flame = rim;
  c.lineJoin = "round";
  c.lineCap = "round";
  switch (v % 8) {
    case 0: // stovepipe hat
      c.fillStyle = ink;
      roundRect(c, -28, -46, 56, 8, 3);
      c.fill();
      roundRect(c, -17, -84, 34, 42, 3);
      c.fill();
      c.fillStyle = blood;
      c.fillRect(-17, -54, 34, 7);
      break;
    case 1: // a paper flower on a stalk, and rosy cheeks
      c.strokeStyle = ink;
      c.lineWidth = 3.5;
      c.beginPath();
      c.moveTo(0, -30);
      c.quadraticCurveTo(-2, -44, 9, -52);
      c.stroke();
      c.fillStyle = paper;
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * TAU - 0.3;
        c.beginPath();
        c.arc(9 + Math.cos(a) * 8, -56 + Math.sin(a) * 8, 6, 0, TAU);
        c.fill();
        c.lineWidth = 2;
        c.stroke();
      }
      c.fillStyle = flame;
      c.beginPath();
      c.arc(9, -56, 5, 0, TAU);
      c.fill();
      c.stroke();
      c.fillStyle = rgba(blood, 0.55);
      c.beginPath();
      c.ellipse(-22, 12, 6, 4, 0, 0, TAU);
      c.ellipse(22, 12, 6, 4, 0, 0, TAU);
      c.fill();
      break;
    case 2: // the hood's dark opening and a stitched seam
      c.fillStyle = ink;
      c.beginPath();
      c.ellipse(0, -8, 21, 17, 0, 0, TAU);
      c.fill();
      c.strokeStyle = paper;
      c.lineWidth = 2;
      c.setLineDash([4, 5]);
      c.beginPath();
      c.moveTo(0, 12);
      c.lineTo(0, 42);
      c.stroke();
      c.setLineDash([]);
      break;
    case 3: // hair cap, bun with a pin, earrings
      c.fillStyle = ink;
      c.beginPath();
      c.moveTo(-19, -26);
      c.quadraticCurveTo(0, -48, 19, -26);
      c.quadraticCurveTo(0, -34, -19, -26);
      c.fill();
      c.beginPath();
      c.arc(0, -46, 12, 0, TAU);
      c.fill();
      c.strokeStyle = flame;
      c.lineWidth = 3;
      c.beginPath();
      c.moveTo(-14, -56);
      c.lineTo(12, -40);
      c.stroke();
      c.fillStyle = flame;
      c.beginPath();
      c.arc(-21, -4, 3.5, 0, TAU);
      c.arc(21, -4, 3.5, 0, TAU);
      c.fill();
      break;
    case 4: // flat cap and a big beard
      c.fillStyle = ink;
      c.beginPath();
      c.moveTo(-38, -26);
      c.quadraticCurveTo(-30, -50, 6, -48);
      c.quadraticCurveTo(36, -46, 38, -26);
      c.closePath();
      c.fill();
      roundRect(c, -40, -30, 60, 8, 4);
      c.fill();
      c.beginPath();
      c.moveTo(-30, 2);
      c.quadraticCurveTo(-30, 44, 0, 50);
      c.quadraticCurveTo(30, 44, 30, 2);
      c.quadraticCurveTo(14, 8, 8, 4);
      c.quadraticCurveTo(0, 10, -8, 4);
      c.quadraticCurveTo(-14, 8, -30, 2);
      c.fill();
      break;
    case 5: // a striped nightcap that flops to one side
      c.save();
      c.beginPath();
      c.moveTo(-24, -26);
      c.quadraticCurveTo(-10, -58, 20, -60);
      c.quadraticCurveTo(46, -58, 52, -28);
      c.quadraticCurveTo(40, -44, 22, -42);
      c.quadraticCurveTo(20, -30, 24, -26);
      c.closePath();
      c.fillStyle = paper;
      c.fill();
      c.clip();
      c.fillStyle = blood;
      for (let k = -40; k < 60; k += 16) {
        c.beginPath();
        c.moveTo(k, -70);
        c.lineTo(k + 8, -70);
        c.lineTo(k - 6, -20);
        c.lineTo(k - 14, -20);
        c.closePath();
        c.fill();
      }
      c.restore();
      c.strokeStyle = ink;
      c.lineWidth = 3;
      c.beginPath();
      c.moveTo(-24, -26);
      c.quadraticCurveTo(-10, -58, 20, -60);
      c.quadraticCurveTo(46, -58, 52, -28);
      c.quadraticCurveTo(40, -44, 22, -42);
      c.quadraticCurveTo(20, -30, 24, -26);
      c.stroke();
      c.fillStyle = paper;
      c.beginPath();
      c.arc(52, -24, 7, 0, TAU);
      c.fill();
      c.stroke();
      c.fillStyle = ink;
      roundRect(c, -27, -31, 54, 9, 4);
      c.fill();
      break;
    case 6: // two braids and a bow
      c.fillStyle = ink;
      for (const sx of [-1, 1]) {
        for (let k = 0; k < 3; k++) {
          c.beginPath();
          c.ellipse(sx * (34 + k * 10), -6 + k * 6, 8, 6, sx * 0.5, 0, TAU);
          c.fill();
        }
      }
      c.beginPath();
      c.moveTo(-28, -6);
      c.quadraticCurveTo(0, -36, 28, -6);
      c.quadraticCurveTo(0, -14, -28, -6);
      c.fill();
      c.fillStyle = blood;
      c.beginPath();
      c.moveTo(0, -20);
      c.lineTo(-15, -30);
      c.lineTo(-15, -10);
      c.closePath();
      c.moveTo(0, -20);
      c.lineTo(15, -30);
      c.lineTo(15, -10);
      c.closePath();
      c.fill();
      c.beginPath();
      c.arc(0, -20, 4, 0, TAU);
      c.fill();
      break;
    default: // bald shine, moustache and monocle
      c.strokeStyle = rgba(paper, 0.6);
      c.lineWidth = 4;
      c.beginPath();
      c.arc(0, 2, 24, Math.PI * 1.2, Math.PI * 1.45);
      c.stroke();
      c.fillStyle = ink;
      c.beginPath();
      c.moveTo(0, 4);
      c.bezierCurveTo(-8, -2, -22, 0, -26, 10);
      c.bezierCurveTo(-28, 4, -30, 2, -32, 4);
      c.bezierCurveTo(-28, 16, -10, 16, 0, 9);
      c.bezierCurveTo(10, 16, 28, 16, 32, 4);
      c.bezierCurveTo(30, 2, 28, 4, 26, 10);
      c.bezierCurveTo(22, 0, 8, -2, 0, 4);
      c.fill();
      break;
  }
}

/**
 * One guest, drawn live so the eyes can move. o: {look: [dx, dy] unit or null, shut, out,
 * gasp, bob}. Out guests turn to grey paper with crossed eyes.
 */
function drawGuest(ctx, x, y, v, color, o = {}) {
  const out = !!o.out;
  const body = out ? "#5b5160" : color;
  ctx.save();
  ctx.translate(x, y + (o.bob || 0) + (out ? 6 : 0));
  if (out) ctx.rotate(v % 2 ? 0.16 : -0.16);
  ctx.lineJoin = "round";
  // Hard offset shadow.
  ctx.save();
  ctx.translate(7, 8);
  guestBody(ctx, v);
  ctx.fillStyle = "rgba(6,3,10,0.6)";
  ctx.fill();
  ctx.restore();
  // Body: the colour with a darker cut layer showing at the lower right.
  guestBody(ctx, v);
  ctx.fillStyle = shade(body, -0.32);
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.translate(-7, -6);
  guestBody(ctx, v);
  ctx.fillStyle = body;
  ctx.fill();
  ctx.restore();
  guestBody(ctx, v);
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = MT.ink;
  ctx.stroke();
  ctx.save();
  ctx.translate(-2.5, -2.5);
  guestAccessory(ctx, v, body, out, out ? "#4d4453" : "#7a6889");
  ctx.restore();
  guestAccessory(ctx, v, body, out);
  // Eyes: big paper ovals whose pupils follow the accusation.
  const ey = EYE_Y[v % 8], ex = v % 8 === 6 ? 9 : 10;
  if (out) {
    ctx.strokeStyle = MT.paper;
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    for (const sx of [-ex, ex]) {
      ctx.beginPath();
      ctx.moveTo(sx - 4.5, ey - 4.5);
      ctx.lineTo(sx + 4.5, ey + 4.5);
      ctx.moveTo(sx + 4.5, ey - 4.5);
      ctx.lineTo(sx - 4.5, ey + 4.5);
      ctx.stroke();
    }
  } else if (o.shut) {
    ctx.strokeStyle = v % 8 === 2 ? MT.paper : MT.ink;
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    for (const sx of [-ex, ex]) {
      ctx.beginPath();
      ctx.arc(sx, ey - 1, 6, 0.2, Math.PI - 0.2);
      ctx.stroke();
    }
  } else {
    const [lx, ly] = o.look || [0, 0];
    for (const sx of [-ex, ex]) {
      ctx.fillStyle = MT.paper;
      ctx.beginPath();
      ctx.ellipse(sx, ey, 7.5, o.gasp ? 9.5 : 8.5, 0, 0, TAU);
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = MT.ink;
      ctx.stroke();
      ctx.fillStyle = MT.ink;
      ctx.beginPath();
      ctx.arc(sx + lx * 3.4, ey + ly * 3.6 + 0.5, o.gasp ? 2.6 : 3.6, 0, TAU);
      ctx.fill();
    }
    if (v % 8 === 7) {
      ctx.strokeStyle = MT.flame;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(ex, ey, 11, 0, TAU);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(ex + 8, ey + 8);
      ctx.quadraticCurveTo(ex + 14, ey + 22, ex + 6, ey + 30);
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
  // Mouth, where there is room for one.
  if (v % 8 !== 4 && v % 8 !== 7) {
    const my = ey + (v % 8 === 2 ? 11 : 14);
    ctx.strokeStyle = v % 8 === 2 ? MT.paper : MT.ink;
    ctx.fillStyle = MT.ink;
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    if (o.gasp || out) {
      ctx.ellipse(0, my + 2, 3.5, out ? 2 : 4.5, 0, 0, TAU);
      v % 8 === 2 ? ctx.stroke() : ctx.fill();
    } else {
      ctx.arc(0, my - 3, 5, 0.35, Math.PI - 0.35);
      ctx.stroke();
    }
  }
  if (o.fangs) {
    // The vampire, unmasked: two paper fangs under the smile (or the moustache).
    const my = ey + (v % 8 === 7 ? 18 : v % 8 === 4 ? 12 : v % 8 === 2 ? 13 : 16);
    ctx.fillStyle = MT.paper;
    ctx.strokeStyle = MT.ink;
    ctx.lineWidth = 1.5;
    for (const sx of [-4.5, 4.5]) {
      ctx.beginPath();
      ctx.moveTo(sx - 3, my);
      ctx.lineTo(sx + 3, my);
      ctx.lineTo(sx, my + 8);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }
  ctx.restore();
}

// --- Cards, tags and badges ---------------------------------------------------------------

const ROLE_STYLE = {
  vampire: { label: "VAMPIRE", color: MT.blood },
  seer: { label: "SEER", color: "#7b5bd6" },
  villager: { label: "VILLAGER", color: "#3f8f55" },
};

function roleIcon(ctx, role, x, y, s, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineJoin = "round";
  if (role === "vampire") {
    // A grin with two fangs.
    ctx.beginPath();
    ctx.moveTo(-14, -5);
    ctx.quadraticCurveTo(0, 2, 14, -5);
    ctx.quadraticCurveTo(10, 10, 0, 10);
    ctx.quadraticCurveTo(-10, 10, -14, -5);
    ctx.fill();
    ctx.fillStyle = MT.paper;
    for (const sx of [-6, 6]) {
      ctx.beginPath();
      ctx.moveTo(sx - 3.5, -2.2);
      ctx.lineTo(sx + 3.5, -2.2);
      ctx.lineTo(sx, 6);
      ctx.closePath();
      ctx.fill();
    }
  } else if (role === "seer") {
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(-15, 0);
    ctx.quadraticCurveTo(0, -12, 15, 0);
    ctx.quadraticCurveTo(0, 12, -15, 0);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 5, 0, TAU);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(-12, -1);
    ctx.lineTo(0, -12);
    ctx.lineTo(12, -1);
    ctx.lineTo(9, -1);
    ctx.lineTo(9, 11);
    ctx.lineTo(-9, 11);
    ctx.lineTo(-9, -1);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = MT.paper;
    ctx.fillRect(-3, 3, 6, 8);
  }
  ctx.restore();
}

/** Role card; flip 0 shows the back, 1 the face. */
function drawRoleCard(ctx, x, y, role, flip, tilt) {
  const w = 88, h = 100;
  const sx = Math.abs(Math.cos(flip * Math.PI));
  const lift = Math.sin(flip * Math.PI) * 0.12;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.fillStyle = "rgba(6,3,10,0.6)";
  roundRect(ctx, -w / 2 + 6 + lift * 30, -h / 2 + 7 + lift * 30, w, h, 5);
  ctx.fill();
  ctx.scale(Math.max(0.03, sx) * (1 + lift), 1 + lift);
  ctx.lineJoin = "round";
  if (flip < 0.5) {
    ctx.fillStyle = MT.blood;
    roundRect(ctx, -w / 2, -h / 2, w, h, 5);
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = MT.ink;
    ctx.stroke();
    ctx.fillStyle = MT.ink;
    ctx.beginPath();
    ctx.arc(0, 0, 18, 0, TAU);
    ctx.fill();
    ctx.fillStyle = MT.blood;
    ctx.beginPath();
    ctx.arc(7, -5, 16, 0, TAU);
    ctx.fill();
  } else {
    const st = ROLE_STYLE[role] || ROLE_STYLE.villager;
    ctx.fillStyle = MT.paper;
    roundRect(ctx, -w / 2, -h / 2, w, h, 5);
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = MT.ink;
    ctx.stroke();
    ctx.fillStyle = st.color;
    ctx.beginPath();
    ctx.arc(0, -10, 26, 0, TAU);
    ctx.fill();
    roleIcon(ctx, role, 0, -10, 1.25, role === "villager" || role === "seer" ? MT.paper : MT.ink);
    drawText(ctx, st.label, 0, h / 2 - 17, { size: 15, weight: 900, color: MT.ink, align: "center", family: FONTS.display, maxWidth: w - 8 });
  }
  ctx.restore();
}

function nightAmount(f, s) {
  const k = ease.inOut(clamp(f.phaseAge / 1.6, 0, 1));
  if (s.phase === "night") return f.prevPhase === "night" || f.phaseAge === Infinity ? 1 : k;
  if (f.prevPhase === "night") return 1 - k;
  return 0;
}

/** Flat sun, moon, ballot or fangs for the phase tag. */
function phaseIcon(ctx, phase, x, y, t) {
  ctx.save();
  ctx.translate(x, y);
  ctx.lineJoin = "round";
  if (phase === "night") {
    ctx.fillStyle = MT.paper;
    ctx.beginPath();
    ctx.arc(0, 0, 16, 0, TAU);
    ctx.arc(7, -5, 13, 0, TAU, true);
    ctx.fill("evenodd");
  } else if (phase === "vote") {
    ctx.fillStyle = MT.blood;
    ctx.beginPath();
    ctx.arc(0, 0, 17, 0, TAU);
    ctx.fill();
    ctx.fillStyle = MT.paper;
    ctx.save();
    ctx.translate(-2, 0);
    ctx.rotate(-0.5 + Math.sin(t * 3) * 0.08);
    roundRect(ctx, -3, -11, 6, 13, 3);
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(2, 5, 7, 0, TAU);
    ctx.fill();
  } else if (phase === "end") {
    ctx.fillStyle = MT.blood;
    ctx.beginPath();
    ctx.arc(0, 0, 17, 0, TAU);
    ctx.fill();
    roleIcon(ctx, "vampire", 0, 0, 0.9, MT.ink);
  } else {
    ctx.fillStyle = MT.flame;
    ctx.save();
    ctx.rotate(t * 0.25);
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU, r = i % 2 ? 11 : 18;
      i ? ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r) : ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = MT.ink;
    ctx.beginPath();
    ctx.arc(0, 0, 7, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

/** A cut-paper tag: an ink slab with a notched end and a hard shadow. */
function paperTag(ctx, x, y, w, h, o = {}) {
  const notch = o.notch ?? 14;
  const path = () => {
    ctx.beginPath();
    if (o.side === "left") {
      ctx.moveTo(x + notch, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w, y + h);
      ctx.lineTo(x + notch, y + h);
      ctx.lineTo(x, y + h / 2);
    } else {
      ctx.moveTo(x, y);
      ctx.lineTo(x + w - notch, y);
      ctx.lineTo(x + w, y + h / 2);
      ctx.lineTo(x + w - notch, y + h);
      ctx.lineTo(x, y + h);
    }
    ctx.closePath();
  };
  ctx.save();
  ctx.translate(7, 8);
  path();
  ctx.fillStyle = "rgba(4,2,8,0.6)";
  ctx.fill();
  ctx.restore();
  path();
  ctx.fillStyle = o.fill || MT.ink;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = o.stroke || MT.paper;
  ctx.stroke();
}

const VAMPIRE_WORDS = { vampire: "THE VAMPIRE", seer: "THE SEER", villager: "A VILLAGER" };
// The table keeps its own sprites (name tags, panels): an eight-seat table with people out needs
// more than the shared ten-entry layer cache holds.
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
/** A name on a strip of paper; out guests get a dark strip with the name struck through. */
function seatTag(f, name, alive, color) {
  return tableSprite(f, `tag:${name}:${alive ? 1 : 0}:${color}`, 160, 44, (c) => {
    const w = clamp(textWidth(c, name, 18, 900, FONTS.display) + 30, 70, 144), h = 28, x = 80 - w / 2, y = 6;
    c.fillStyle = "rgba(4,2,8,0.6)";
    c.fillRect(x + 5, y + 6, w, h);
    c.fillStyle = alive ? MT.paper : "#3a3140";
    c.fillRect(x, y, w, h);
    c.lineWidth = 3;
    c.strokeStyle = MT.ink;
    c.strokeRect(x, y, w, h);
    if (alive) {
      c.fillStyle = color;
      c.fillRect(x + 6, y + 6, 6, h - 12);
    }
    drawText(c, name, 80 + (alive ? 4 : 0), y + h / 2 + 1, { size: 18, weight: 900, color: alive ? MT.ink : "#9a8f9e", align: "center", family: FONTS.display, maxWidth: w - 24 });
    if (!alive) {
      c.strokeStyle = MT.blood;
      c.lineWidth = 3;
      c.beginPath();
      c.moveTo(x + 8, y + h / 2 + 2);
      c.lineTo(x + w - 8, y + h / 2 - 1);
      c.stroke();
    }
  });
}
/** A HUD glass panel painted once (with its blurred shadow) and then drawn as one image. */
function cachedPanel(f, x, y, w, h, o = {}) {
  const pad = 24, key = `panel:${w}x${h}:${o.fill}:${o.stroke}:${o.accent}:${o.r}`;
  const sprite = tableSprite(f, key, w + pad * 2, h + pad * 2, (c) => glassPanel(c, pad, pad, w, h, o));
  if (sprite) f.ctx.drawImage(sprite, x - pad, y - pad, w + pad * 2, h + pad * 2);
  else glassPanel(f.ctx, x, y, w, h, o);
}

/** One centred line of heavy text over a hard ink offset, like a misregistered print. */
function printLine(f, text, x, y, o) {
  drawText(f.ctx, text, x + 3, y + 4, { ...o, align: "center", color: MT.ink, stroke: MT.ink, strokeWidth: (o.size || 20) * 0.22 });
  drawText(f.ctx, text, x, y, { ...o, align: "center", stroke: MT.ink, strokeWidth: (o.size || 20) * 0.22 });
}

/** Point on a quadratic curve and the curve's first part up to t (de Casteljau). */
function quadPart(ax, ay, cx, cy, bx, by, t) {
  const q1x = ax + (cx - ax) * t, q1y = ay + (cy - ay) * t;
  const q2x = cx + (bx - cx) * t, q2y = cy + (by - cy) * t;
  return [q1x, q1y, q1x + (q2x - q1x) * t, q1y + (q2y - q1y) * t];
}
/** An accusing paper ribbon in the accuser's colour, with a cut arrowhead. */
function drawPointer(ctx, from, to, color, grow, alpha) {
  const [ax0, ay0] = from, [bx0, by0] = to;
  const dx = bx0 - ax0, dy = by0 - ay0, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
  // Leave the guests clear, and bow to the left of travel so two people pointing at each other
  // draw two separate curves.
  const ax = ax0 + ux * 56, ay = ay0 + uy * 56, bx = bx0 - ux * 66, by = by0 - uy * 66;
  const cx = (ax + bx) / 2 - uy * d * 0.16, cy = (ay + by) / 2 + ux * d * 0.16;
  const [qx, qy, ex, ey] = quadPart(ax, ay, cx, cy, bx, by, grow);
  const tx = ex - qx, ty = ey - qy, tl = Math.hypot(tx, ty) || 1, hx = tx / tl, hy = ty / tl;
  const head = () => {
    ctx.beginPath();
    ctx.moveTo(ex + hx * 16, ey + hy * 16);
    ctx.lineTo(ex - hx * 10 - hy * 14, ey - hy * 10 + hx * 14);
    ctx.lineTo(ex - hx * 4, ey - hy * 4);
    ctx.lineTo(ex - hx * 10 + hy * 14, ey - hy * 10 - hx * 14);
    ctx.closePath();
  };
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.quadraticCurveTo(qx, qy, ex, ey);
  ctx.strokeStyle = MT.ink;
  ctx.lineWidth = 11;
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = 5;
  ctx.stroke();
  head();
  ctx.lineWidth = 6;
  ctx.strokeStyle = MT.ink;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}
/** Pointing count: a blood-red stamp with a jagged edge; the leader's beats. */
function countBadge(ctx, x, y, n, hot, t) {
  const s = hot ? 1.12 + 0.08 * Math.sin(t * 7) : 1;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  const star = () => {
    ctx.beginPath();
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * TAU, r = i % 2 ? 16 : 20;
      i ? ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r) : ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
  };
  ctx.save();
  ctx.translate(3, 4);
  star();
  ctx.fillStyle = "rgba(4,2,8,0.6)";
  ctx.fill();
  ctx.restore();
  star();
  ctx.fillStyle = hot ? MT.blood : "#8a2530";
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = MT.ink;
  ctx.stroke();
  drawText(ctx, String(n), 0, 1, { size: 21, weight: 900, color: MT.paper, align: "center", family: FONTS.display });
  ctx.restore();
}
/** How many times a player was questioned today: a violet "?" tag, cut from paper like the others. */
function questionBadge(ctx, x, y, n) {
  const w = n > 1 ? 58 : 40;
  ctx.fillStyle = "rgba(4,2,8,0.6)";
  roundRect(ctx, x - w / 2 + 3, y - 10, w, 28, 14);
  ctx.fill();
  ctx.fillStyle = "#6a4fb0";
  roundRect(ctx, x - w / 2, y - 14, w, 28, 14);
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = MT.ink;
  ctx.stroke();
  drawText(ctx, n > 1 ? `?×${n}` : "?", x, y + 1, { size: 18, weight: 900, color: MT.paper, align: "center", family: FONTS.display });
}
function eyeBadge(ctx, x, y, n) {
  ctx.fillStyle = "rgba(4,2,8,0.6)";
  roundRect(ctx, x - 27, y - 11, 60, 30, 15);
  ctx.fill();
  ctx.fillStyle = MT.night;
  roundRect(ctx, x - 30, y - 15, 60, 30, 15);
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = MT.paper;
  ctx.stroke();
  ctx.save();
  ctx.translate(x - 11, y);
  ctx.fillStyle = MT.paper;
  ctx.beginPath();
  ctx.moveTo(-10, 0);
  ctx.quadraticCurveTo(0, -10, 10, 0);
  ctx.quadraticCurveTo(0, 10, -10, 0);
  ctx.fill();
  ctx.fillStyle = MT.ink;
  ctx.beginPath();
  ctx.arc(0, 0, 3.6, 0, TAU);
  ctx.fill();
  ctx.restore();
  drawText(ctx, String(n), x + 13, y + 1, { size: 17, weight: 900, color: MT.paper, align: "center", family: FONTS.display });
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

/** A bat cut from black paper, wings beating with phase w. */
function paperBat(ctx, x, y, s, w) {
  const lift = Math.sin(w) * 9;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.beginPath();
  ctx.moveTo(0, -4);
  ctx.quadraticCurveTo(-10, -10 - lift, -26, -6 - lift * 1.4);
  ctx.quadraticCurveTo(-20, 0 - lift * 0.4, -22, 6 - lift * 0.3);
  ctx.quadraticCurveTo(-14, 2, -10, 7);
  ctx.quadraticCurveTo(-6, 3, -3, 7);
  ctx.lineTo(0, 4);
  ctx.lineTo(3, 7);
  ctx.quadraticCurveTo(6, 3, 10, 7);
  ctx.quadraticCurveTo(14, 2, 22, 6 - lift * 0.3);
  ctx.quadraticCurveTo(20, 0 - lift * 0.4, 26, -6 - lift * 1.4);
  ctx.quadraticCurveTo(10, -10 - lift, 0, -4);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-4, -3);
  ctx.lineTo(-3, -9);
  ctx.lineTo(0, -5);
  ctx.lineTo(3, -9);
  ctx.lineTo(4, -3);
  ctx.fill();
  ctx.restore();
}

/** The candle's flame and its hard rings of light. */
function drawFlame(ctx, t, night) {
  const k = 1 + 0.07 * Math.sin(t * 9.1) + 0.05 * Math.sin(t * 23.3 + 1.1);
  const sway = Math.sin(t * 2.3) * 2.2 + Math.sin(t * 7.7) * 0.8;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  for (const [r, a] of [[130, 0.05], [86, 0.07], [52, 0.1]]) {
    ctx.fillStyle = rgba("#ff9a3c", a * lerp(1, 1.3, night));
    ctx.beginPath();
    ctx.arc(FLAME.x, FLAME.y - 4, r * (1 + (k - 1) * 0.4), 0, TAU);
    ctx.fill();
  }
  ctx.restore();
  ctx.save();
  ctx.translate(FLAME.x, FLAME.y + 4);
  ctx.lineJoin = "round";
  const flame = (h, w) => {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-w, -h * 0.2, -w * 0.7, -h * 0.65, sway, -h);
    ctx.bezierCurveTo(w * 0.7, -h * 0.65, w, -h * 0.2, 0, 0);
    ctx.closePath();
  };
  flame(34 * k, 13);
  ctx.fillStyle = MT.flame;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = MT.ink;
  ctx.stroke();
  flame(16 * k, 6);
  ctx.fillStyle = "#fff6d8";
  ctx.fill();
  ctx.restore();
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
  staticLayer(f, "vampire:paper", (c) => paintVampireRoom(c));
  f.layer("ground");
  const night = s.phase === "dawn" ? 1 - ease.inOut(clamp(age / 2.4, 0, 1)) : nightAmount(f, s);

  // Night: the room sinks into blue paper, the moon rises at the window and the bats come out.
  if (night > 0.01) {
    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = mix("#ffffff", "#5a66b8", night);
    ctx.fillRect(-30, -30, SCREEN_W + 60, SCREEN_H + 60);
    ctx.restore();
    ctx.save();
    ctx.globalAlpha = night;
    // Moonlight through a window: one flat slab across the floor.
    ctx.fillStyle = "rgba(190,205,255,0.07)";
    ctx.beginPath();
    ctx.moveTo(1010, -30);
    ctx.lineTo(1310, -30);
    ctx.lineTo(1010, 760);
    ctx.lineTo(620, 760);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#dfe3f5";
    ctx.beginPath();
    ctx.arc(1196, 196, 50, 0, TAU);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = MT.ink;
    ctx.stroke();
    ctx.fillStyle = "#b9bfdc";
    for (const [cx, cy, r] of [[1180, 184, 10], [1212, 216, 8], [1218, 176, 6], [1184, 220, 5]]) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, TAU);
      ctx.fill();
    }
    ctx.fillStyle = MT.ink;
    for (let b = 0; b < 3; b++) {
      const p = ((t * (0.035 + b * 0.012) + b * 0.37) % 1);
      const bx = lerp(-60, SCREEN_W + 60, p), by = 150 + b * 120 + Math.sin(p * TAU * 2 + b) * 26;
      paperBat(ctx, bx, by, 0.9 + b * 0.15, t * (10 + b * 2) + b);
    }
    ctx.restore();
  }
  drawFlame(ctx, t, night);

  // Who points at whom: live by day, frozen through the verdict.
  const points = s.phase === "day" ? s.points : s.phase === "verdict" ? s.verdict?.points : null;
  const { tally, lead } = vampireTally(points, s.phase === "verdict" && s.verdict?.out ? new Set([...alive, s.verdict.out]) : alive);
  if (points) {
    const fade = s.phase === "verdict" ? 1 - 0.65 * clamp((age - 0.9) / 0.6, 0, 1) : 1;
    for (const [who, target] of Object.entries(points)) {
      if (!index.has(who) || !index.has(target) || who === target) continue;
      const grow = ease.out(clamp(f.since(`point:${who}`) / 0.35, 0, 1));
      const color = s.players[index.get(who)].color || MT.paper;
      drawPointer(ctx, seat(who), seat(target), color, grow, fade * (s.phase === "verdict" && target !== subject ? 0.45 : 1));
    }
  }

  // A spotlight drops on whoever a verdict or a dawn is about.
  if (subject && index.has(subject)) {
    const [x, y] = seat(subject), on = ease.out(clamp(age / 0.4, 0, 1));
    ctx.save();
    ctx.globalAlpha = on;
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = s.phase === "dawn" ? "rgba(150,175,255,0.16)" : "rgba(255,200,80,0.16)";
    ctx.beginPath();
    ctx.moveTo(x - 26, -30);
    ctx.lineTo(x + 26, -30);
    ctx.lineTo(x + 86, y + 40);
    ctx.lineTo(x - 86, y + 40);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x, y + 40, 86, 22, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  // The guests.
  const roles = s.revealed || null;
  s.players.forEach((p, i) => {
    const [x, y] = seatPosition(i, n);
    const isAlive = alive.has(p.id) || (p.id === subject && turned < 1);
    // Where the eyes go: the accused by day, the spotlight at a reveal, the candle otherwise.
    let look = null, aim = null;
    if (isAlive) {
      if (subject && p.id !== subject) aim = seat(subject);
      else if (s.phase === "day" && s.points?.[p.id] && index.has(s.points[p.id])) aim = seat(s.points[p.id]);
      else if (s.phase === "verdict" && s.verdict?.points?.[p.id] && index.has(s.verdict.points[p.id])) aim = seat(s.verdict.points[p.id]);
      else aim = [FLAME.x, FLAME.y];
      const dx = aim[0] - x, dy = aim[1] - y, d = Math.hypot(dx, dy) || 1;
      look = [dx / d, dy / d];
    }
    // Blinks: each guest on their own clock, so the table never blinks together.
    const blink = (t * (0.23 + ((i * 0.137) % 0.09)) + i * 0.618) % 1 < 0.035;
    const shut = isAlive && (night > 0.5 || blink) && p.id !== subject;
    const bob = isAlive ? Math.sin(t * 2.1 + i * 1.3) * 1.6 : 0;
    const fangs = (s.known?.[p.id] || roles?.[p.id]) === "vampire" && (!roles || clamp((f.phaseAge - 0.9 - i * 0.32) / 0.45, 0, 1) >= 0.5 || s.known?.[p.id]);
    drawGuest(ctx, x, y, i, p.color || "#c9b28a", { look, shut: shut && !(fangs && night < 0.5), out: !isAlive, gasp: p.id === subject && isAlive, bob, fangs });
    const tag = seatTag(f, p.name, isAlive, p.color || "#c9b28a");
    if (tag) {
      ctx.save();
      ctx.translate(x, y + 62);
      ctx.rotate(((i % 3) - 1) * 0.035);
      ctx.drawImage(tag, -80, -22, 160, 44);
      ctx.restore();
    }
    // A known role: the card turns on the guest at a reveal, then stays small at their side.
    const known = s.known?.[p.id];
    if (roles) {
      const flip = clamp((f.phaseAge - 0.9 - i * 0.32) / 0.45, 0, 1);
      ctx.save();
      ctx.translate(x + 46, y + 22);
      ctx.scale(0.62, 0.62);
      drawRoleCard(ctx, 0, 0, roles[p.id], known ? 1 : flip, ((i % 3) - 1) * 0.08 + 0.06);
      ctx.restore();
    } else if (known && p.id === subject) {
      if (turned > 0) drawRoleCard(ctx, x, y - 4, known, turned, ((i % 3) - 1) * 0.05);
    } else if (known) {
      ctx.save();
      ctx.translate(x + 40, y + 12);
      ctx.scale(0.5, 0.5);
      drawRoleCard(ctx, 0, 0, known, 1, 0.12);
      ctx.restore();
    }
    if (s.phase === "day" && tally[p.id]) countBadge(ctx, x + 42, y - 40, tally[p.id], lead === p.id, t);
    if (s.phase === "day" && s.watched?.[p.id] && alive.has(p.id)) eyeBadge(ctx, x - 46, y - 42, s.watched[p.id]);
    const asked = s.phase === "day" ? (s.questions || []).filter((x) => x.target === p.id).length : 0;
    if (asked && alive.has(p.id)) questionBadge(ctx, x - 64, y + 8, asked);
  });
  // A question just asked: a dashed line from the asker to the one questioned.
  for (const qn of s.phase === "day" ? s.questions || [] : []) {
    const age = (s.time ?? 0) - qn.at;
    if (!(age >= 0 && age < 3) || !index.has(qn.by) || !index.has(qn.target)) continue;
    const [ax, ay] = seat(qn.by), [bx, by] = seat(qn.target);
    ctx.save();
    ctx.globalAlpha = clamp((3 - age) / 0.6, 0, 1);
    ctx.setLineDash([10, 8]);
    ctx.lineDashOffset = -age * 40;
    ctx.strokeStyle = "#b9a2ff";
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    ctx.restore();
  }
  f.layer("air");
  ctx.restore();
  if (f.bare) return;

  // Table centre: what to do now, in one line, under the phase.
  if (s.phase !== "end") {
    // The scene announces day and night with a banner first; the title settles in after it.
    const settle = beat ? 1 : f.phaseAge === Infinity ? 1 : clamp((f.phaseAge - 1.7) / 0.35, 0, 1);
    let title, sub, subColor = MT.paper;
    if (s.phase === "day") {
      title = s.lastCall ? "EVERYONE HAS POINTED" : `DAY ${s.round}`;
      const eyes = Object.keys(s.watched || {}).length && f.phaseAge !== Infinity && f.phaseAge < 7.5;
      const fresh = (s.questions || []).findLast((x) => (s.time ?? 0) - x.at < 4);
      sub = s.lastCall ? "Switch now or never" : lead ? `${s.players[index.get(lead)].name} is out at sundown unless you switch` : fresh ? `${s.players[index.get(fresh.by)]?.name} questioned ${s.players[index.get(fresh.target)]?.name}` : eyes ? "The eyes show who was watched last night" : "Point at your suspect, or ASK someone a question";
      if (lead && !s.lastCall) subColor = "#ffb0a0";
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
      printLine(f, title, 640, 228, { size: 40, weight: 900, color: s.phase === "night" ? "#dfe3f5" : MT.flame, family: FONTS.display, spacing: 2 });
      if (sub) printLine(f, sub, 640, 270, { size: 20, weight: 800, color: subColor, family: FONTS.display, maxWidth: 600 });
      ctx.restore();
    }
    if (s.phase === "night") {
      // One little candle per guest still at the table; lit when they have chosen. Who chose stays secret.
      const total = alive.size, w = 14, gap = 20, x0 = 640 - (total * (w + gap) - gap) / 2;
      for (let i = 0; i < total; i++) {
        const lit = i < (s.chosen || 0), x = x0 + i * (w + gap) + w / 2;
        ctx.fillStyle = "rgba(4,2,8,0.6)";
        ctx.fillRect(x - 5, 304, w, 22);
        ctx.fillStyle = lit ? MT.paper : "#6f6478";
        ctx.fillRect(x - 7, 300, w, 22);
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = MT.ink;
        ctx.strokeRect(x - 7, 300, w, 22);
        if (lit) {
          ctx.fillStyle = MT.flame;
          ctx.beginPath();
          ctx.moveTo(x, 298);
          ctx.quadraticCurveTo(x - 6, 292, x + Math.sin(t * 6 + i) * 1.5, 282);
          ctx.quadraticCurveTo(x + 6, 292, x, 298);
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      }
    }
    if (beat) drawVampireReveal(f, s, subject, age, turned);
  }

  // HUD: phase tag and timer.
  paperTag(ctx, 22, 20, 300, 72, { notch: 18 });
  phaseIcon(ctx, s.phase === "verdict" ? "vote" : s.phase === "dawn" ? "day" : s.phase, 60, 56, t);
  const phaseName = { day: `DAY ${s.round}`, night: `NIGHT ${s.round}`, verdict: "SUNDOWN", dawn: "DAWN", end: "FINAL REVEAL" }[s.phase] || "";
  drawText(ctx, phaseName, 92, 44, { size: 26, weight: 900, color: s.phase === "night" ? "#dfe3f5" : MT.flame, family: FONTS.display, spacing: 1, maxWidth: 200 });
  drawText(ctx, `${alive.size} of ${n} still at the table`, 92, 72, { size: 15, weight: 700, color: MT.paper, maxWidth: 200 });
  if (s.phase === "day" || s.phase === "night") {
    const left = Math.max(0, Math.ceil(s.timer ?? 0));
    const urgent = left <= 5 || s.lastCall;
    const total = s.phase === "night" ? s.nightSeconds : s.daySeconds;
    const k = clamp((s.timer ?? 0) / (total || 1), 0, 1);
    const cx = SCREEN_W - 70, cy = 58, pulse = urgent ? 1 + 0.06 * Math.sin(t * 10) : 1;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(pulse, pulse);
    ctx.fillStyle = "rgba(4,2,8,0.6)";
    ctx.beginPath();
    ctx.arc(6, 7, 42, 0, TAU);
    ctx.fill();
    ctx.fillStyle = MT.ink;
    ctx.beginPath();
    ctx.arc(0, 0, 42, 0, TAU);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = MT.paper;
    ctx.stroke();
    // The time left is a slice of paper that shrinks like a pie.
    ctx.fillStyle = urgent ? MT.blood : s.phase === "night" ? "#3c4a8e" : "#5a1a26";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 35, -Math.PI / 2, -Math.PI / 2 + k * TAU);
    ctx.closePath();
    ctx.fill();
    drawText(ctx, String(left), 0, 2, { size: 34, weight: 900, color: MT.paper, align: "center", family: FONTS.display, stroke: MT.ink, strokeWidth: 5 });
    ctx.restore();
  }
  // What a guest says floats beside their seat, its tail pointing at them.
  const said = s.said, speaker = said ? index.get(said.by) ?? -1 : -1, sayAge = said ? (s.time ?? 0) - said.at : Infinity;
  if (speaker >= 0 && sayAge < 6.5 && (s.phase === "day" || s.phase === "night")) {
    const [sx, sy] = seatPosition(speaker, n);
    const who = s.players[speaker], text = `“${said.text}”`;
    const textW = Math.min(420, textWidth(ctx, text, 18, 700, FONTS.ui) * 1.04);
    const lines = textW >= 420 ? 2 : 1, bw = textW + 36, bh = 34 + lines * 24;
    const right = sx <= 640;
    const bx = clamp(right ? sx + 62 : sx - 62 - bw, 12, SCREEN_W - 12 - bw);
    let by = clamp(sy - 52 - bh / 2, 104, SCREEN_H - 12 - bh);
    // Never over the centre's title and line: a bubble that would cross them drops below.
    if (bx < 950 && bx + bw > 330 && by < 292 && by + bh > 196) by = 296;
    const ty = clamp(sy - 30, by + 12, by + bh - 12);
    const bubble = () => {
      ctx.beginPath();
      roundRect(ctx, bx, by, bw, bh, 6);
      if (right) { ctx.moveTo(bx + 2, ty - 9); ctx.lineTo(bx - 16, ty + 8); ctx.lineTo(bx + 2, ty + 9); }
      else { ctx.moveTo(bx + bw - 2, ty - 9); ctx.lineTo(bx + bw + 16, ty + 8); ctx.lineTo(bx + bw - 2, ty + 9); }
    };
    ctx.save();
    ctx.translate(6, 7);
    bubble();
    ctx.fillStyle = "rgba(4,2,8,0.6)";
    ctx.fill();
    ctx.restore();
    bubble();
    ctx.fillStyle = MT.paper;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.lineJoin = "round";
    ctx.strokeStyle = MT.ink;
    roundRect(ctx, bx, by, bw, bh, 6);
    ctx.stroke();
    ctx.fillStyle = who.color || MT.blood;
    ctx.fillRect(bx + 3, by + 3, 7, bh - 6);
    drawText(ctx, who.name.toUpperCase(), bx + 20, by + 18, { size: 13, weight: 900, color: shade(who.color || "#8a5a3a", -0.45), spacing: 1.2, family: FONTS.display });
    const line = (str, y) => drawText(ctx, str, bx + 20, y, { size: 18, weight: 700, color: MT.ink, maxWidth: bw - 32 });
    if (lines === 1) line(text, by + 44);
    else {
      ctx.save();
      ctx.font = `700 18px ${FONTS.ui}`;
      const words = text.split(" ");
      let first = "";
      while (words.length && ctx.measureText(first + words[0] + " ").width < bw - 36) first += words.shift() + " ";
      ctx.restore();
      line(first.trim(), by + 44);
      line(words.join(" "), by + 68);
    }
  }
  f.layer("hud");
  if (s.phase === "end") {
    const village = s.result?.winner === "village";
    const p = ease.out(clamp(f.phaseAge / 0.6, 0, 1));
    ctx.save();
    ctx.globalAlpha = p;
    ctx.translate(640, 352);
    ctx.rotate(-0.025);
    const sc = lerp(1.3, 1, ease.back(clamp(f.phaseAge / 0.55, 0, 1)));
    ctx.scale(sc, sc);
    ribbon(ctx, 0, 0, 720, 150, village ? MT.flame : MT.blood);
    printLine({ ctx }, village ? "THE VILLAGE WINS" : "THE VAMPIRE WINS", 0, -24, { size: 56, weight: 900, color: village ? MT.ink : MT.paper, family: FONTS.display, spacing: 1 });
    const vamp = s.players.find((q) => q.id === s.result?.vampire)?.name || "The vampire";
    const reason = village ? `${vamp} was the vampire. Well found!` : s.result?.reason === "survived" ? `${vamp} outlasted five nights.` : s.result?.reason === "people-out" ? `${vamp} took the last of you.` : `${vamp} now rules the table.`;
    drawText(ctx, reason, 0, 30, { size: 22, weight: 800, color: village ? MT.ink : MT.paper, align: "center", family: FONTS.display });
    ctx.restore();
    drawText(ctx, "Play again from your phone", 640, 452, { size: 17, weight: 800, color: MT.paper, align: "center", family: FONTS.display, stroke: MT.ink, strokeWidth: 5, alpha: clamp((f.phaseAge - 2) / 0.6, 0, 1) || (f.phaseAge === Infinity ? 1 : 0) });
  }
  f.layer("top");
}
RENDERERS["midnight-table"] = drawVampire;

/** A cut-paper banner with swallow-tail ends, centred on (x, y). */
function ribbon(ctx, x, y, w, h, color) {
  const path = (dx, dy) => {
    const l = x - w / 2 + dx, r = x + w / 2 + dx, t = y - h / 2 + dy, b = y + h / 2 + dy;
    ctx.beginPath();
    ctx.moveTo(l - 30, t + 10);
    ctx.lineTo(r + 30, t);
    ctx.lineTo(r + 4, y + dy);
    ctx.lineTo(r + 30, b);
    ctx.lineTo(l - 30, b - 6);
    ctx.lineTo(l - 4, y + dy + 4);
    ctx.closePath();
  };
  path(8, 10);
  ctx.fillStyle = "rgba(4,2,8,0.7)";
  ctx.fill();
  path(0, 0);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.lineJoin = "round";
  ctx.strokeStyle = MT.ink;
  ctx.stroke();
}

/** Sundown and dawn: the spotlight, then the turned card and one line everybody reads aloud. */
function drawVampireReveal(f, s, subject, age, turned) {
  const { ctx } = f;
  const name = subject ? s.players.find((p) => p.id === subject)?.name || "Someone" : "";
  const role = subject ? s.known?.[subject] : null;
  const k = ease.out(clamp((age - 1.35) / 0.45, 0, 1));
  let big, sub, color, ink = MT.paper;
  if (s.phase === "verdict") {
    if (subject) {
      big = age < 1.35 ? `${name.toUpperCase()} IS OUT` : `${name.toUpperCase()} WAS ${VAMPIRE_WORDS[role] || ""}`;
      sub = age < 1.35 ? "" : role === "vampire" ? "The village found the vampire!" : "The vampire is still at the table.";
      color = age < 1.35 ? MT.ink : role === "vampire" ? MT.flame : MT.blood;
    } else {
      big = s.verdict?.reason === "tie" ? "A TIE" : "NOBODY LEAVES";
      sub = s.verdict?.reason === "tie" ? "Nobody leaves today." : s.verdict?.reason === "few" ? "It takes two fingers to send someone out." : "Nobody pointed at anyone.";
      color = MT.ink;
    }
  } else if (subject) {
    big = age < 1.35 ? `${name.toUpperCase()} WAS TAKEN` : `${name.toUpperCase()} WAS ${VAMPIRE_WORDS[role] || ""}`;
    sub = age < 1.35 ? "" : "The vampire struck in the night.";
    color = age < 1.35 ? MT.night : MT.blood;
  } else {
    big = "EVERYONE SURVIVED";
    sub = "The vampire went hungry tonight.";
    color = MT.flame;
  }
  if (color === MT.flame) ink = MT.ink;
  const pop = subject ? (age < 1.35 ? ease.out(clamp(age / 0.35, 0, 1)) : k) : ease.out(clamp(age / 0.4, 0, 1));
  ctx.save();
  ctx.globalAlpha = clamp(pop * 1.4, 0, 1);
  ctx.translate(640, 470);
  ctx.rotate(0.02);
  const sc = lerp(1.25, 1, ease.back(clamp(pop, 0, 1)));
  ctx.scale(sc, sc);
  ribbon(ctx, 0, 0, 700, sub ? 116 : 84, color);
  const size = big.length > 22 ? 36 : 44;
  printLine({ ctx }, big, 0, sub ? -16 : 0, { size, weight: 900, color: ink, family: FONTS.display, spacing: 1, maxWidth: 680 });
  if (sub) drawText(ctx, sub, 0, 30, { size: 20, weight: 800, color: ink, align: "center", family: FONTS.display });
  ctx.restore();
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
  if (f.bare) return;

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
    if (s.phase === "play" && (s.lensUsed || []).includes(p.id)) {
      // Used the lens this round: a small blue lens beside the score.
      const lx = -w / 2 + 92, ly = rowH * 0.22;
      ctx.strokeStyle = "#7fb0f0"; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(lx, ly - 1, 6, 0, TAU); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(lx + 4.5, ly + 3.5); ctx.lineTo(lx + 9, ly + 8); ctx.stroke();
      drawText(ctx, "lens", lx + 14, ly, { size: 13, weight: 800, color: "#7fb0f0" });
    }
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
    const color = c.lens ? "#417ac5" : c.ok ? "#2f8a55" : c.close ? "#c98a12" : "#d24a3a";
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
    const said = c.lens ? "used the lens −6 s" : c.ok ? "got it!" : c.close ? "is close!" : `${c.text}?`;
    drawText(ctx, said, x + 14, y + 45, { size: c.lens ? 17 : 22, weight: 900, color, maxWidth: w - 28, family: FONTS.display });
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
  drawText(ctx, "Play again from your phone", 640, 700, { size: 18, weight: 700, color: "#e4dfd2", align: "center", alpha: clamp((age - 1.5) / 0.6, 0, 1) || (age === Infinity ? 1 : 0) });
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
      if (s.phase === "play" && s.scan?.lock === s.locks && s.scan.index === i) {
        // The scanned dial: a gold frame and its true digit on a tag above it, for the whole lock.
        const dx = VAULT.x + (i - 1.5) * DIAL_GAP, age = (s.time ?? 0) - s.scan.at, pop = clamp(1 - age / 0.5, 0, 1);
        ctx.save();
        ctx.strokeStyle = "#e8c547";
        ctx.lineWidth = 4 + 4 * pop;
        roundRect(ctx, dx - DIAL_W / 2 - 6, VAULT.y - DIAL_H / 2 - 6, DIAL_W + 12, DIAL_H + 12, 10);
        ctx.stroke();
        if (pop > 0) drawGlow(ctx, dx, VAULT.y, 90, "#ffd166", pop);
        ctx.fillStyle = "#e8c547";
        roundRect(ctx, dx - 44, VAULT.y - DIAL_H / 2 - 40, 88, 26, 8);
        ctx.fill();
        drawText(ctx, `SCAN ${s.scan.digit}`, dx, VAULT.y - DIAL_H / 2 - 26, { size: 16, weight: 900, color: "#1a1406", align: "center" });
        ctx.restore();
      }
    }
    if (s.phase === "play" && !f.bare) {
      // What a SCAN costs, or which dial it read, on a plate under the dials.
      const used = s.scan?.lock === s.locks, last = (s.alarms || 0) + 1 >= (s.maxAlarms || 5);
      const label = used ? `${s.scan.name} scanned dial ${s.scan.index + 1}` : last ? "No SCAN: one more alarm seals the vault" : "SCAN a dial: its digit, for 1 alarm and 10 s";
      ctx.save();
      ctx.font = `800 15px ${FONTS.ui}`;
      const w = ctx.measureText(label).width + 30;
      ctx.fillStyle = "rgba(8,10,14,0.82)";
      roundRect(ctx, VAULT.x - w / 2, VAULT.y + 104, w, 28, 14);
      ctx.fill();
      drawText(ctx, label, VAULT.x, VAULT.y + 118, { size: 15, weight: 800, color: used ? "#e8c547" : last ? "#ff8a7a" : "#d6dde6", align: "center" });
      ctx.restore();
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
  if (f.bare) return;

  // Left: the alarm lamps. Right: the crew and the kind of clue each person holds.
  const alarms = s.alarms || 0, maxAlarms = s.maxAlarms || 5;
  cachedPanel(f, 30, 140, 268, 150, { fill: "rgba(12,15,19,0.88)", accent: "#ff5a4a" });
  caps(ctx, "ALARMS", 52, 168, "#ff8a7a", 15);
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
  drawText(ctx, alarms >= maxAlarms - 1 && s.phase !== "end" ? "ONE MORE AND IT'S OVER" : "Wrong code −5 s · SCAN −10 s", 52, 264, { size: 16, weight: alarms >= maxAlarms - 1 ? 900 : 600, color: alarms >= maxAlarms - 1 ? "#ff6b5b" : "#c5cdd6" });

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
      vaultAgain(ctx, f.phaseAge === Infinity ? 1 : clamp((f.phaseAge - 2) / 0.6, 0, 1));
      ctx.restore();
    } else {
      // The door stays shut on screen; the verdict sits under it, where VAULT OPEN would.
      const p = f.phaseAge === Infinity ? 1 : ease.out(clamp((f.phaseAge - 0.4) / 0.6, 0, 1));
      ctx.save();
      ctx.globalAlpha = p;
      const band = ctx.createLinearGradient(0, 500, 0, SCREEN_H);
      band.addColorStop(0, "rgba(10,4,4,0)");
      band.addColorStop(0.35, "rgba(10,4,4,0.86)");
      band.addColorStop(1, "rgba(10,4,4,0.94)");
      ctx.fillStyle = band;
      ctx.fillRect(0, 500, SCREEN_W, SCREEN_H - 500);
      drawGlow(ctx, 640, 590, 360, "#ff3b30", 0.2);
      bigText(ctx, r.reason === "alarm" ? "TOO MANY WRONG CODES" : "TIME'S UP", 640, 596, r.reason === "alarm" ? 60 : 76, "#ff7a6b", { edge: "#5a0d08" });
      const opened = `${r.locks ?? s.locks}/${r.goal ?? goal} locks open`;
      drawText(ctx, r.reason === "alarm" ? `${opened} · the alarm brought the guards` : `${opened} · the clock ran out`, 640, 646, { size: 22, weight: 800, color: "#ffffff", align: "center", shadow: {} });
      vaultAgain(ctx, f.phaseAge === Infinity ? 1 : clamp((f.phaseAge - 1.4) / 0.6, 0, 1));
      ctx.restore();
    }
  }
  f.layer("top");
}
RENDERERS["signal-vault"] = drawVault;
/** The retry line under a finished vault, on its own dark plate so it reads over the door. */
function vaultAgain(ctx, alpha) {
  if (!(alpha > 0)) return;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.fillStyle = "rgba(8,10,12,0.88)";
  roundRect(ctx, 640 - 160, 672, 320, 36, 18);
  ctx.fill();
  drawText(ctx, "Play again from your phone", 640, 691, { size: 18, weight: 800, color: "#ffffff", align: "center" });
  ctx.restore();
}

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
