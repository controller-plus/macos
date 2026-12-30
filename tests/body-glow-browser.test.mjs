// The studio's previews carry the same glow behind the body as the phone (runtime/sdk/web/
// body-glow.mjs): proved on screenshots of the real preview, measured by the SDK's own proof.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {studioBrowser, studioPage} from './support/studio-browser.mjs';

const proof = (await fs.readFile(new URL('../runtime/sdk/testing/body-glow.mjs', import.meta.url), 'utf8')).replace(/^export /gm, '');
const out = process.env.BODY_GLOW_QA_DIR;
const SCREEN = [10, 9, 18];                       // the studio's dark background, flat behind the picture

test('every preview shape has the contract\'s glow on the studio\'s dark background, made once', {timeout: 600000}, async t => {
  const browser = await studioBrowser(t), {page} = await studioPage(t, browser, 1000, 900);
  await page.setViewport({width: 1000, height: 900, deviceScaleFactor: 2});
  await page.evaluate(`window.T=(()=>{${proof};return {glowGeometry,measureGlow,decodeScreenshot};})();true`);
  await page.evaluate(async () => {
    const [{mountLookPreview}, glow, layout, hardware, remote, local] = await Promise.all(['/web/look-preview.mjs', '/sdk/web/body-glow.mjs', '/sdk/web/gamepad-layout.mjs', '/sdk/web/wheel-flight-paint.mjs', '/sdk/web/remote-layout.mjs', '/web/look-remote-layout.mjs'].map(m => import(m)));
    const stage = document.createElement('div'); stage.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgb(10,9,18)'; document.body.append(stage);
    // The studio sizes a picture's canvas from its container's class; this bare stage does it here.
    const style = document.createElement('style'); style.textContent = '.glow-stage canvas.preview-art{position:absolute;inset:0;width:100%;height:100%}'; document.head.append(style);
    window.made = 0; const put = CanvasRenderingContext2D.prototype.putImageData;
    CanvasRenderingContext2D.prototype.putImageData = function (...a) { if (new Error().stack.includes('glowField')) made++; return put.apply(this, a); };
    window.frames = n => new Promise(r => { const step = () => --n > 0 ? requestAnimationFrame(step) : r(true); requestAnimationFrame(step); });
    window.show = async (config, finish) => {
      window.stop?.(); stage.replaceChildren();
      const tall = config.mode === 'remote', host = document.createElement('div'), [w, h] = tall ? [330, 700] : [720, 328], [x, y] = [120, 90];
      host.className = 'glow-stage'; host.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px`; stage.append(host);
      let g; window.stop = mountLookPreview(host, {...config, finish, interactive: false, effects: config.effects === true, onLayout: geometry => g = geometry});
      await document.fonts.ready; await frames(8);
      const dpr = devicePixelRatio, {l, v} = g, k = dpr * v.scale, matrix = {a: k, b: 0, c: 0, d: k, e: dpr * (x + v.x), f: dpr * (y + v.y)};
      const paths = config.mode === 'remote' ? [remote.remoteBodyPath(l.width, l.height)] : ['wheel', 'flight'].includes(config.mode) ? hardware.hardwareSilhouette(l) : layout.padSilhouette(l);
      const bodies = ['wheel', 'flight'].includes(config.mode) ? hardware.hardwareModules(l) : paths, ignore = [];
      if (config.mode === 'wheel') {      // what stands outside the wheel's ring
        const {cx, cy, R, innerR, hubR, thick} = l, flat = cy + R * .8, part = build => { const p = new Path2D(); build(p); ignore.push(p); };
        part(p => p.arc(cx, cy, hubR, 0, 7)); part(p => p.rect(cx - R, flat - thick, 2 * R, cy + R - flat + thick)); part(p => p.rect(cx - 8, cy - R - 1, 16, thick + 2));
        for (const [degrees, reach] of [[166, innerR + 14], [14, innerR + 14], [90, flat - thick - cy + 14]]) part(p => { const a = degrees * Math.PI / 180, d = [Math.cos(a), Math.sin(a)], n = [-d[1], d[0]]; [[0, 23], [reach, 17], [reach, -17], [0, -23]].forEach(([r, s], i) => p[i ? 'lineTo' : 'moveTo'](cx + d[0] * r + n[0] * s, cy + d[1] * r + n[1] * s)); p.closePath(); });
      }
      // The flight stick's LINK, AB and STALL lamps sit just under the hood's top edge, and a lit
      // lamp's own light (a 9-point blur) reaches past that edge onto the screen.
      if (config.mode === 'flight') for (let i = 0; i < 3; i++) { const p = new Path2D(); p.rect(l.W / 2 - 117 + i * 82 - 12, l.hood.y + 6 - 12, 70 + 24, 18 + 24); ignore.push(p); }
      if (config.mode === 'remote') { const r = local.previewRemote(l.width, l.height, config); for (const box of [r.header, r.keys, r.aim, r.deck]) { const p = new Path2D(); p.rect(box.x, box.y, box.width, box.height); ignore.push(p); } }
      const unit = k * (config.mode === 'remote' ? local.previewRemote(l.width, l.height, config).scale : 1);
      // The studio's Remote strokes its 5-unit rim on the outline, so half of the rim lies outside
      // it, over the glow: the falloff is judged clear of the rim.
      const edge = config.mode === 'remote' ? Math.ceil(2.5 * k) + 2 : 2;
      window.geometry = T.glowGeometry({width: Math.round(innerWidth * dpr), height: Math.round(innerHeight * dpr), silhouette: paths, bodies, ignore, matrix, unit, edge});
      window.contract = {color: [1, 3, 5].map(i => parseInt(glow.bodyGlowColor(finish).slice(i, i + 2), 16)), alpha: glow.bodyGlowAlpha};
      return true;
    };
  });
  const configs = [['gamepad two sticks', {mode: 'gamepad', layout: 'full'}], ['gamepad classic', {mode: 'gamepad', layout: 'classic'}], ['gamepad stacked triggers', {mode: 'gamepad', layout: 'full', triggers: 'stacked'}],
    ['wheel', {mode: 'wheel'}], ['flight', {mode: 'flight'}], ['remote', {mode: 'remote', hand: 'right', remoteButtons: '2', remoteStick: true}]];
  // The deck page paints its own glow (runtime/web/deck-studio.mjs) under the studio's starter
  // Browser deck. Its picture is a 1000-pixel canvas, shown here at that size with the whole ring
  // round it on the screen, so the window is wider for it.
  const {starterDecks} = await import('../runtime/decks.mjs'), deck = starterDecks('darwin').find(d => d.id === 'browser');
  await page.evaluate(() => {
    window.showDeck = async (deck, finish) => {
      const stage = [...document.body.children].find(e => e.style.zIndex === '99999');
      window.stop?.(); stage.replaceChildren();
      const [{createDeckStudio}, surface, painter, glow] = await Promise.all(['/web/deck-studio.mjs', '/sdk/src/surface.mjs', '/sdk/web/surface-paint.mjs', '/sdk/web/body-glow.mjs'].map(m => import(m)));
      const host = document.createElement('div'), inspector = document.createElement('div'); host.style.cssText = 'position:absolute;left:120px;top:90px;width:1000px;height:560px'; inspector.hidden = true; stage.append(host, inspector);
      const studio = createDeckStudio({host, inspector, phone: {id: 'glow-test', pro: true, proIdentities: []}, deck, save: async () => ({}), turnPage: async () => {}, request: async () => ({}), upload: async () => ({}), offer() {}, beforeEdit: async () => true, look: true, finish, animation: false});
      window.stop = () => studio.destroy();
      // The deck's page tabs sit just above its picture, inside the glow's reach, by design; the ring
      // around the picture is measured without them.
      for (const tabs of host.querySelectorAll('.deck-pages')) tabs.style.visibility = 'hidden';
      await document.fonts.ready; await frames(8);
      const box = host.querySelector('.deck-art').getBoundingClientRect(), s = box.width / 1000, dpr = devicePixelRatio, fit = surface.surfaceFit(1000, 470, {left: 0, right: 0, bottom: 0});
      const offset = [(1000 - fit.size[0] * fit.scale) / 2, (470 - fit.size[1] * fit.scale) / 2], k = dpr * s * fit.scale;
      // The deck's body is painted at the canvas's own 1000 pixels and stretched about one and a
      // half times, so its antialiased edge reaches three screen pixels past the outline.
      window.geometry = T.glowGeometry({width: Math.round(innerWidth * dpr), height: Math.round(innerHeight * dpr), silhouette: [painter.surfaceOutline(fit)], matrix: {a: k, b: 0, c: 0, d: k, e: dpr * (box.left + s * offset[0]), f: dpr * (box.top + s * offset[1])}, unit: k, edge: 4});
      window.contract = {color: [1, 3, 5].map(i => parseInt(glow.bodyGlowColor(finish).slice(i, i + 2), 16)), alpha: glow.bodyGlowAlpha};
      return true;
    };
  });
  const rows = [], failed = [];
  const pictures = [...configs.flatMap(([name, config]) => ['arcade', 'carbon', 'graphite', 'neon', 'classic', 'snow', 'slate', 'crystal', 'smoke'].map(finish => [name, config, finish])),
    ...['arcade', 'graphite', 'neon', 'classic', 'crystal'].map(finish => ['deck', null, finish])];
  for (const [name, config, finish] of pictures) {
    await page.setViewport({width: config ? 1000 : 1240, height: 900, deviceScaleFactor: 2});
    if (config) await page.evaluate((c, f) => show(c, f), config, finish); else await page.evaluate((d, f) => showDeck(d, f), deck, finish);
    const shot = await page.screenshot({encoding: 'base64'});
    const m = await page.evaluate(async (s, screen) => T.measureGlow(geometry, await T.decodeScreenshot(s), contract, screen), shot, SCREEN), where = `${finish} ${name}`;
    rows.push({shape: name, finish, unit: await page.evaluate('geometry.unit'), ...m});
    assert.ok(m.near.pixels > 300 && m.profile.pixels > 10000, where + ' was measured');
    if (m.near.darkest < 30) failed.push(`${where}: 8 points out is ${m.near.darkest.toFixed(1)}`);
    // Sixty points out the studio's own background is back, untouched.
    if (m.far.pixels && m.far.brightest >= 9.9 + 6) failed.push(`${where}: 60 points out is ${m.far.brightest.toFixed(1)}, not the background`);
    if (m.profile.worst > 5) failed.push(`${where}: ${m.profile.worst.toFixed(1)} levels from the contract's falloff`);
    // No step between neighbouring pixels beyond the falloff's own: at its steepest it falls 3.1%
    // of the glow's lift over the background per point (2.05 levels for the plain glow on black).
    // On a phone a point is two or more pixels, which keeps every step within 2 levels. The
    // studio's small pictures give a point fewer pixels (under one for the Remote), so there the
    // limit is that slope per pixel plus a level and a half for rounding (the glow is rounded to
    // 8 bits when it is painted and again when the page lays it over the background), and never
    // less than 2.
    const steepest = await page.evaluate(() => { const L = c => c[0] * .2126 + c[1] * .7152 + c[2] * .0722; return .9 * (2 / 1.7) / 34 * (L(contract.color) - L([10, 9, 18])) / geometry.unit; });
    const stepLimit = Math.max(2, steepest + 1.5);
    if (m.step.largest > stepLimit + .01) failed.push(`${where}: a step of ${m.step.largest.toFixed(2)} levels, over ${stepLimit.toFixed(2)}`);
  }
  // Made once per picture: an animated finish repaints the picture every frame and the glow never.
  await page.evaluate(() => { window.stop?.(); window.stop = null; });
  await page.setViewport({width: 1000, height: 900, deviceScaleFactor: 2}); await page.evaluate('frames(10)');
  await page.evaluate(() => { window.made = 0; });
  await page.evaluate(c => show({...c, effects: true}, 'neon'), configs[0][1]);
  const first = await page.evaluate('made'); await page.evaluate('frames(90)');
  const later = await page.evaluate('made');
  const summary = {cases: rows.length, darkestAt8: Math.min(...rows.map(r => r.near.darkest)), brightestAt60: Math.max(...rows.filter(r => r.far.pixels).map(r => r.far.brightest)), worstProfile: Math.max(...rows.map(r => r.profile.worst)), largestStep: Math.max(...rows.map(r => r.step.largest)), glowsForOnePicture: first, glowsAfter90Frames: later, failures: failed.length};
  console.log(JSON.stringify(summary));
  if (out) await fs.writeFile(out + '/studio-preview-matrix.json', JSON.stringify({summary, failed, rows}, null, 1));
  assert.deepEqual(failed, []);
  assert.equal(first, 1, 'one glow for one picture'); assert.equal(later, 1, '90 animated frames made no other glow');
});
