// Browser-side pixel proof for the glow behind the body (web/body-glow.mjs). It runs against a
// screenshot of the real page, and measures every distance itself from a mask of the body's own
// paths: nothing here calls the code that paints the glow. The SDK and the desktop both use it.

/** Exact Euclidean distance, in pixels, from every pixel to the nearest covered one, and which
 *  pixel that is (Felzenszwalb and Huttenlocher, 2012). `covered` holds one byte per pixel. */
export function distanceField(covered, width, height) {
  const INF = 1e12, size = width * height;
  const column = new Float32Array(size), nearestY = new Int32Array(size);
  for (let x = 0; x < width; x++) {
    let last = -1;
    for (let y = 0; y < height; y++) { const i = y * width + x; if (covered[i]) last = y; nearestY[i] = last; column[i] = last < 0 ? INF : (y - last) * (y - last); }
    last = -1;
    for (let y = height - 1; y >= 0; y--) { const i = y * width + x; if (covered[i]) last = y; if (last >= 0 && (last - y) * (last - y) < column[i]) { column[i] = (last - y) * (last - y); nearestY[i] = last; } }
  }
  const distance = new Float32Array(size), nearest = new Int32Array(size).fill(-1);
  const hull = new Int32Array(width), from = new Float64Array(width + 1);
  for (let y = 0; y < height; y++) {
    const row = y * width; let k = -1;
    for (let x = 0; x < width; x++) {
      const f = column[row + x]; if (f >= INF) continue;
      let start = -Infinity;
      while (k >= 0) { const p = hull[k]; start = (f + x * x - column[row + p] - p * p) / (2 * (x - p)); if (start <= from[k]) k--; else break; }
      if (k < 0) start = -Infinity;
      hull[++k] = x; from[k] = start; from[k + 1] = Infinity;
    }
    if (k < 0) { for (let x = 0; x < width; x++) distance[row + x] = Infinity; continue; }
    for (let x = 0, j = 0; x < width; x++) {
      while (from[j + 1] < x) j++;
      const p = hull[j]; distance[row + x] = Math.sqrt((x - p) * (x - p) + column[row + p]); nearest[row + x] = nearestY[row + p] * width + p;
    }
  }
  return { distance, nearest };
}

/**
 * Everything about one layout that does not depend on the finish: how far each screen pixel is
 * from the body, and which pixel inside the body faces each pixel just outside it.
 *   width, height  the screenshot's size in pixels
 *   silhouette     the body's paths, with `matrix` ({a,b,c,d,e,f}) mapping their units to pixels
 *   unit           pixels in one glow point
 *   bodies         the paths whose plastic is compared with the glow beside it (default: silhouette)
 *   ignore         paths of fittings that stand outside the silhouette (a wheel's hub and spokes)
 *   edge           how many pixels the body's own antialiased edge reaches past its outline, so
 *                  that the falloff is judged clear of it: 2 for a body painted at the screen's
 *                  resolution, more for one painted at a lower resolution and stretched
 */
export function glowGeometry({ width, height, silhouette, matrix, unit, bodies = silhouette, ignore = [], edge = 2 }) {
  const size = width * height;
  const mask = (paths, expand = 0) => {
    const c = new OffscreenCanvas(width, height), ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.setTransform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f); ctx.fillStyle = "#fff"; ctx.strokeStyle = "#fff"; ctx.lineJoin = "round";
    for (const path of paths) { ctx.fill(path); if (expand) { ctx.lineWidth = expand * 2 * unit / Math.hypot(matrix.a, matrix.b); ctx.stroke(path); } }
    const rgba = ctx.getImageData(0, 0, width, height).data, out = new Uint8Array(size);
    for (let i = 0; i < size; i++) out[i] = rgba[i * 4 + 3];
    return out;
  };
  // Half-covered edge pixels count as body; their exact coverage refines the distance.
  const coverage = mask(silhouette), covered = new Uint8Array(size);
  for (let i = 0; i < size; i++) covered[i] = coverage[i] >= 128 ? 1 : 0;
  const { distance, nearest } = distanceField(covered, width, height);
  const skip = ignore.length ? mask(ignore, 6) : null, body = mask(bodies);
  // Per exterior pixel: its distance in glow points; -1 marks body and ignored fittings.
  const points = new Float32Array(size).fill(-1), clear = new Uint8Array(size), outside = [], inside = [];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, n = nearest[i];
    if (covered[i] || skip?.[i] || n < 0) continue;
    const d = Math.max(0, distance[i] - (coverage[n] / 255 - .5)) / unit;
    points[i] = d; clear[i] = distance[i] >= edge ? 1 : 0;
    // A pixel two points outside the edge faces the body's edge zone straight through the edge:
    // the plastic two, four and six points inside it (EDGE_DEPTHS).
    if (d >= 1.5 && d < 2.5) {
      const nx = n % width, ny = (n - nx) / width, length = distance[i] || 1, edge = coverage[n] / 255 - .5, within = [];
      for (const depth of EDGE_DEPTHS) {
        const ix = Math.round(nx + (x - nx) / length * (edge - depth * unit)), iy = Math.round(ny + (y - ny) / length * (edge - depth * unit));
        if (ix >= 0 && iy >= 0 && ix < width && iy < height && body[iy * width + ix] === 255) within.push(iy * width + ix);
      }
      // A part thinner than the zone is judged on the depths it has.
      if (within.length) { outside.push(i); while (within.length < EDGE_DEPTHS.length) within.push(within[0]); inside.push(...within); }
    }
  }
  return { width, height, unit, edge, points, clear, outside: Int32Array.from(outside), inside: Int32Array.from(inside) };
}

/** How deep the body's edge zone is sampled, in glow points. A lit rim or a shadowed lip one or
 *  two points wide can pass through the glow's own grey; the plastic behind it does not. */
export const EDGE_DEPTHS = [2, 4, 6];

const luminance = (data, p) => data[p] * .2126 + data[p + 1] * .7152 + data[p + 2] * .0722;

/**
 * Measure one screenshot (ImageData) of that layout.
 *   glow    { color: [r, g, b], alpha(distance in points) }, the contract
 *   screen  the colour behind everything, [r, g, b] (the phone's black)
 */
export function measureGlow(geometry, pixels, glow, screen = [0, 0, 0]) {
  const { width, height, unit, points, clear, outside, inside } = geometry, data = pixels.data, size = width * height;
  if (pixels.width !== width || pixels.height !== height) throw new Error(`Screenshot is ${pixels.width}x${pixels.height}, expected ${width}x${height}`);
  const result = {
    // 8 points out: the darkest pixel of that ring. 60 points out and beyond: the brightest.
    near: { pixels: 0, darkest: 255 }, far: { pixels: 0, brightest: 0 },
    // The whole falloff against the contract: the error of the worst channel, in levels.
    profile: { pixels: 0, worst: 0, mean: 0, over3: 0 },
    // Neighbouring pixels, across and down: the largest change of luminance in the glow.
    step: { pairs: 0, largest: 0 },
    // Body against the glow beside it, all round the outline: the worst channel's difference.
    // `rim` counts the samples where the outermost two points alone are within 12 levels.
    outline: { samples: outside.length, low: 0, lowShare: 0, lowest: 255, longestLow: 0, rim: 0 },
  };
  let sum = 0;
  for (let i = 0; i < size; i++) {
    const d = points[i]; if (d < 0) continue;
    const p = i * 4, lum = luminance(data, p);
    if (d >= 7.5 && d <= 8.5) { result.near.pixels++; if (lum < result.near.darkest) result.near.darkest = lum; }
    if (d >= 60) { result.far.pixels++; if (lum > result.far.brightest) result.far.brightest = lum; }
    if (!clear[i]) continue;          // one pixel clear of the body's antialiased edge
    const a = glow.alpha(d);
    const error = Math.max(Math.abs(data[p] - glow.color[0] * a - screen[0] * (1 - a)), Math.abs(data[p + 1] - glow.color[1] * a - screen[1] * (1 - a)), Math.abs(data[p + 2] - glow.color[2] * a - screen[2] * (1 - a)));
    result.profile.pixels++; sum += error; if (error > result.profile.worst) result.profile.worst = error; if (error > 3) result.profile.over3++;
    const x = i % width;
    if (x + 1 < width && clear[i + 1] && points[i + 1] >= 0) { const change = Math.abs(luminance(data, p + 4) - lum); result.step.pairs++; if (change > result.step.largest) result.step.largest = change; }
    if (i + width < size && clear[i + width] && points[i + width] >= 0) { const change = Math.abs(luminance(data, p + width * 4) - lum); result.step.pairs++; if (change > result.step.largest) result.step.largest = change; }
  }
  result.profile.mean = result.profile.pixels ? sum / result.profile.pixels : 0;
  const low = new Uint8Array(size), depths = EDGE_DEPTHS.length;
  for (let k = 0; k < outside.length; k++) {
    const p = outside[k] * 4; let difference = 0;
    for (let j = 0; j < depths; j++) {
      const q = inside[k * depths + j] * 4; difference = Math.max(difference, Math.abs(data[q] - data[p]), Math.abs(data[q + 1] - data[p + 1]), Math.abs(data[q + 2] - data[p + 2]));
      if (!j && difference < 12) result.outline.rim++;
    }
    if (difference < result.outline.lowest) result.outline.lowest = difference;
    if (difference < 12) { result.outline.low++; low[outside[k]] = 1; }
  }
  result.outline.lowShare = outside.length ? result.outline.low / outside.length : 0;
  // The longest unbroken stretch of outline where body and glow are within 12 levels, in points.
  // The sampled band is one point wide, so a stretch's area over that width is its length.
  const stack = [], reach = Math.max(1, Math.ceil(unit / 2));
  for (let k = 0; k < outside.length; k++) {
    if (!low[outside[k]]) continue;
    let area = 0; low[outside[k]] = 0; stack.push(outside[k]);
    while (stack.length) {
      const i = stack.pop(), x = i % width, y = (i - x) / width; area++;
      for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
        const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
        const j = yy * width + xx; if (low[j]) { low[j] = 0; stack.push(j); }
      }
    }
    result.outline.longestLow = Math.max(result.outline.longestLow, area / (unit * unit));
  }
  return result;
}

/** A PNG (base64) as ImageData at its own size. It is decoded from its bytes rather than fetched
 *  from a data: URL, so a page whose content security policy forbids those can measure it too. */
export async function decodeScreenshot(base64) {
  const text = atob(base64), bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
  const c = new OffscreenCanvas(bitmap.width, bitmap.height), ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0); bitmap.close?.();
  return ctx.getImageData(0, 0, c.width, c.height);
}
