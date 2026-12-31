import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {createRequire} from 'node:module';
import {studioBrowser, studioPage} from './support/studio-browser.mjs';
import {root, until, pause} from './support/desktop-review-fixture.mjs';
import {openUsage} from '../runtime/usage.mjs';

// The join code grows on click: headless Chrome against the real runtime and fixture phones.
// Both codes are read from real screenshots: every square, sampled at its centre, must be exactly
// the code the runtime makes for the join link (qrcode, the runtime's own QR library). jsQR, when
// it can be found (an installed copy, or JSQR_PATH), also reads the link back from those pixels.
// QR_LARGE_SHOTS names a folder for the pictures.
const require = createRequire(import.meta.url), QRCode = require('qrcode');
const shots = process.env.QR_LARGE_SHOTS || path.join(root, 'qr-large');
const jsqr = (() => {
  for (const name of [process.env.JSQR_PATH, 'jsqr'].filter(Boolean)) { try { return require.resolve(name); } catch {} }
  return null;
})();
async function receiver(t) {
  const batches = [], server = http.createServer(async (req, res) => { let body = ''; for await (const c of req) body += c; batches.push(JSON.parse(body)); res.writeHead(202); res.end('{}'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections?.(); server.close(r); }));
  return {events: () => batches.flatMap(b => b.events), url: `http://127.0.0.1:${server.address().port}/api/events`};
}
// An element's box on whole device pixels, where Chrome paints its image.
const box = (page, selector) => page.$eval(selector, e => { const r = e.getBoundingClientRect(), d = devicePixelRatio, s = v => Math.round(v * d) / d; return {x: s(r.x), y: s(r.y), width: s(r.right) - s(r.x), height: s(r.bottom) - s(r.y)}; });
const joinLink = async c => (await (await fetch(c.base + '/api/status', {headers: {Authorization: 'Bearer ' + c.app.ownerToken}})).json()).joinURL;
// The squares of the code for `link` as the runtime draws it: its own two-square white margin too.
function squaresOf(link) {
  const m = QRCode.create(link, {errorCorrectionLevel: 'L'}).modules, rows = [];
  for (let r = -2; r < m.size + 2; r++) { let row = ''; for (let c = -2; c < m.size + 2; c++) row += r >= 0 && c >= 0 && r < m.size && c < m.size && m.get(r, c) ? '1' : '0'; rows.push(row); }
  return rows;
}
// Reads the code an image shows on screen: a screenshot of its box, its squares sampled at their
// centres, and jsQR's reading of the same pixels when jsQR is here.
// The box must hold still across the screenshot (a page settling or a hover lift moves it).
async function readCode(page, reader, selector) {
  const across = await page.$eval('#qr', e => Number(e.dataset.squares));
  assert.ok(across > 20, 'the studio recorded the size of the code');
  const still = () => page.$eval(selector, e => new Promise(done => { const a = JSON.stringify(e.getBoundingClientRect()); requestAnimationFrame(() => requestAnimationFrame(() => done(a === JSON.stringify(e.getBoundingClientRect()) ? a : null))); }));
  let png;
  for (let i = 0; ; i++) {
    const before = await still();
    if (before) { png = await page.screenshot({clip: await box(page, selector), encoding: 'base64', captureBeyondViewport: false}); if (before === await still()) break; }
    assert.ok(i < 20, selector + ' never held still');
    await pause(50);
  }
  return reader.evaluate(async (png, across) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + png; await img.decode();
    const canvas = document.createElement('canvas'); canvas.width = img.width; canvas.height = img.height;
    const ctx = canvas.getContext('2d'); ctx.drawImage(img, 0, 0);
    const {data} = ctx.getImageData(0, 0, img.width, img.height), unit = img.width / across, rows = [];
    for (let r = 0; r < across; r++) {
      let row = '';
      for (let c = 0; c < across; c++) { const i = (Math.floor((r + .5) * unit) * img.width + Math.floor((c + .5) * unit)) * 4; row += data[i] + data[i + 1] + data[i + 2] < 384 ? '1' : '0'; }
      rows.push(row);
    }
    return {rows, pixels: img.width, read: window.jsQR ? window.jsQR(data, img.width, img.height)?.data ?? null : undefined};
  }, png, across);
}
function sameCode(seen, link, what) {
  const want = squaresOf(link), wrong = want.reduce((n, row, r) => n + [...row].filter((v, c) => seen.rows[r]?.[c] !== v).length, 0);
  assert.equal(seen.rows.length, want.length, what + ': squares across');
  assert.equal(wrong, 0, what + ': ' + wrong + ' squares differ from the code for the join link');
  // jsQR needs about three pixels a square; below that only the squares have to match.
  if (seen.read !== undefined && (seen.read !== null || seen.pixels / want.length >= 3)) assert.equal(seen.read, link, what + ': jsQR reads the join link');
  readings.push({what, pixelsPerSquare: +(seen.pixels / want.length).toFixed(2), squares: 'all match', jsqr: seen.read === undefined ? 'not available' : seen.read === link ? 'read the join link' : 'too small to read'});
}
const readings = [];

test('the join code grows on click: sharp, live, closes by click, Escape, Close or a phone, and counts', {timeout: 300000}, async t => {
  await fs.mkdir(shots, {recursive: true});
  const browser = await studioBrowser(t), r = await receiver(t), report = {jsqr: !!jsqr, sizes: []};
  const usage = await openUsage({directory: await fs.mkdtemp(path.join(root, 'tmp', 'qr-large-usage-')), endpoint: r.url, version: '1.13.2', intervalMs: 3600000, firstDelayMs: 0});
  t.after(() => usage.close());
  await usage.shown();
  const reader = await browser.newPage();
  if (jsqr) await reader.addScriptTag({path: jsqr});
  else console.log('jsQR not found: the codes are read by their squares alone');
  for (const [width, height] of [[1280, 900], [1024, 700]]) {
    // The runtime's clock can be moved on, to make the join code expire.
    let ahead = 0;
    const c = await studioPage(t, browser, width, height, {helperOptions: {usage}, clock: () => Date.now() + ahead}), page = c.page, size = {width, height};
    await page.setViewport({width, height, deviceScaleFactor: 2});
    await page.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'reduce'}]);
    await page.waitForFunction(() => document.querySelector('#room-code').textContent !== 'PAIRING' && document.querySelector('#qr').naturalWidth > 0);
    await page.evaluate(() => document.fonts.ready);
    // A clip of the whole window: an unclipped capture drops the pointer's hover in this Chrome.
    const shot = async name => { await pause(120); const file = width + 'x' + height + '-' + name + '.png'; await page.screenshot({path: path.join(shots, file), clip: {x: 0, y: 0, width, height}, captureBeyondViewport: false}); return file; };
    const opened = () => page.waitForSelector('#qr-dialog[open]');
    const closed = () => page.waitForFunction(() => !document.querySelector('#qr-dialog').open);
    const focus = () => page.evaluate(() => document.activeElement?.id);
    // The small code is read at three device pixels a point: the rail's is under 100 points wide.
    const readSmall = async () => {
      await page.setViewport({width, height, deviceScaleFactor: 3});
      try { return await readCode(page, reader, '#qr'); } finally { await page.setViewport({width, height, deviceScaleFactor: 2}); }
    };

    // The code in Add a phone is a key that says what it does, with a cue on hover.
    assert.deepEqual(await page.$eval('#qr-open', e => [e.tagName, e.type, e.getAttribute('aria-label')]), ['BUTTON', 'button', 'Show the code larger']);
    assert.ok(JSON.stringify(await page.accessibility.snapshot({interestingOnly: false})).includes('Show the code larger'));
    assert.equal(await page.$eval('#qr-open', e => getComputedStyle(e).cursor), 'zoom-in');
    await page.hover('#qr-open');
    assert.equal(await page.$eval('#qr-open', e => getComputedStyle(e, '::after').opacity), '1', 'the magnifier shows on hover');
    await shot('1-first-open-hover');
    const link = await joinLink(c), small = await readSmall();
    sameCode(small, link, 'small code');

    // A click opens it over the studio, as large as the window allows, with the same room code
    // and line under it; the Close key has the focus.
    await page.click('#qr-open'); await opened();
    assert.equal(await focus(), 'qr-close');
    const fit = await page.evaluate(() => {
      const code = document.querySelector('#qr-large').getBoundingClientRect(), frame = document.querySelector('.qr-device').getBoundingClientRect();
      return {code: code.width, square: Math.abs(code.width - code.height) < .5, shorter: Math.min(innerWidth, innerHeight), inside: frame.left >= 0 && frame.top >= 0 && frame.right <= innerWidth && frame.bottom <= innerHeight};
    });
    assert.ok(fit.square && fit.inside, JSON.stringify(fit));
    assert.ok(fit.code >= fit.shorter * .7, 'at least 70% of the shorter side: ' + JSON.stringify(fit));
    size.code = Math.round(fit.code); size.share = +(fit.code / fit.shorter).toFixed(3);
    assert.equal(await page.$eval('#qr-large-room', e => e.textContent), await page.$eval('#room-code', e => e.textContent));
    assert.equal(await page.$eval('#qr-large-line', e => e.textContent), await page.$eval('.add-copy p', e => e.textContent));
    // Redrawn from the same vector code, never a scaled small picture.
    assert.equal(await page.$eval('#qr-large', e => e.getAttribute('src')), await page.$eval('#qr', e => e.getAttribute('src')));
    const large = await readCode(page, reader, '#qr-large');
    sameCode(large, link, 'large code');
    // The page's own code is large while no phone is connected; opened, it takes the window.
    assert.ok(large.pixels / 2 > small.pixels / 3 * 1.2, 'the opened code is drawn larger: ' + large.pixels / 2 + ' to ' + small.pixels / 3);
    size.first = await shot('2-first-open-large');

    // It stays live: a new code shows in the open view at once.
    const before = await page.$eval('#qr-large', e => e.getAttribute('src'));
    await c.api({action: 'rotate'});
    await page.waitForFunction(src => document.querySelector('#qr-large').getAttribute('src') !== src && document.querySelector('#qr-large').complete, {}, before);
    let fresh = await joinLink(c);
    assert.notEqual(fresh, link);
    sameCode(await readCode(page, reader, '#qr-large'), fresh, 'large code after New code');
    assert.equal(await page.$eval('#qr-dialog', e => e.open), true, 'a new code keeps it open');
    await shot('3-new-code-large');
    // So does a code replaced because it turned twelve hours old.
    const rotated = await page.$eval('#qr-large', e => e.getAttribute('src'));
    ahead = 12 * 3600000 + 1000;
    await page.waitForFunction(src => document.querySelector('#qr-large').getAttribute('src') !== src && document.querySelector('#qr-large').complete, {}, rotated);
    const renewed = await joinLink(c);
    assert.notEqual(renewed, fresh);
    sameCode(await readCode(page, reader, '#qr-large'), renewed, 'large code after the old one expired');
    fresh = renewed;

    // Escape closes it and the focus goes back to the code; Enter and Space open it again.
    await page.keyboard.press('Escape'); await closed();
    assert.equal(await focus(), 'qr-open');
    sameCode(await readSmall(), fresh, 'small code after New code');
    await page.keyboard.press('Enter'); await opened();
    assert.equal(await focus(), 'qr-close');
    await page.keyboard.press('Enter'); await closed();
    assert.equal(await focus(), 'qr-open', 'Enter on Close closes it');
    await page.keyboard.press('Space'); await opened();
    // A click anywhere closes it: outside the frame, on the code itself, on Close.
    await page.mouse.click(8, height / 2); await closed();
    assert.equal(await focus(), 'qr-open');
    await page.click('#qr-open'); await opened();
    await page.click('#qr-large'); await closed();
    await page.click('#qr-open'); await opened();
    await page.click('#qr-close'); await closed();
    // A double click on the small code leaves it open (the second click is not a close).
    await page.click('#qr-open', {count: 2}); await opened(); await pause(150);
    assert.equal(await page.$eval('#qr-dialog', e => e.open), true, 'a double click opens it and leaves it open');
    // No selection, no dragging the picture, no browser menu: a native window.
    const native = await page.evaluate(() => {
      const drag = new DragEvent('dragstart', {bubbles: true, cancelable: true, dataTransfer: new DataTransfer()}), menu = new MouseEvent('contextmenu', {bubbles: true, cancelable: true});
      document.querySelector('#qr-large').dispatchEvent(drag); document.querySelector('#qr-large-line').dispatchEvent(menu);
      return {select: ['#qr-large-line', '#qr-large-room', '#qr-close'].map(s => getComputedStyle(document.querySelector(s)).userSelect), drag: drag.defaultPrevented, menu: menu.defaultPrevented};
    });
    assert.deepEqual(native, {select: ['none', 'none', 'none'], drag: true, menu: true});

    // A phone arriving closes it, so the phone's first minute (or its request) is seen.
    const alex = await c.phone({name: 'Alex’s phone', remember: 'qr-large-' + width});
    await closed();
    await page.waitForSelector('.hero');
    assert.equal(await focus(), 'qr-open');
    // The rail settles (the status card leaves the flow once Ready), then the pointer rests on the code.
    await page.waitForSelector('#lamp.ready'); await pause(300);
    await page.hover('#qr-open');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#qr-open'), '::after').opacity === '1');
    await shot('4-phone-page-hover');
    await page.mouse.move(width - 5, height - 5);
    sameCode(await readSmall(), fresh, 'small code in the rail');
    await page.click('#qr-open'); await opened();
    sameCode(await readCode(page, reader, '#qr-large'), fresh, 'large code over a phone page');
    await shot('5-phone-page-large');
    await page.keyboard.press('Escape'); await closed();
    if (width === 1280) {
      // With Ask before new phones join on, the request opens once the large code has made way.
      await c.api({action: 'ask-new-phones', enabled: true});
      await page.click('#qr-open'); await opened();
      const q = await c.phone({name: 'Mia’s phone'});
      await page.waitForSelector('#join-dialog[open]');
      assert.equal(await page.$eval('#qr-dialog', e => e.open), false);
      assert.equal(await page.$eval('#join-title', e => e.textContent), 'Mia’s phone wants to join');
      await page.click('#join-let-in'); await page.waitForFunction(() => !document.querySelector('#join-dialog').open);
      assert.equal(await focus(), 'qr-open', 'focus comes back to the code after the request');
      await until(() => q.seat().approved, 'let in');
      // A phone page's Show QR key (a phone browser cannot be a Trackpad) opens the large code.
      const web = await c.phone({name: 'Sam’s browser', platform: 'web'});
      await page.waitForSelector('#join-dialog[open]'); await page.click('#join-let-in');
      await page.waitForFunction(() => !document.querySelector('#join-dialog').open);
      await page.click(`.phone-card[data-phone="${web.id}"]`);
      await page.waitForFunction(id => document.querySelector('#stage-phone')?.dataset.phone === id, {}, web.id);
      await page.click('.mode-slot:has([data-mode="trackpad"]) .mode-fix'); await opened();
      await page.keyboard.press('Escape'); await closed();
      // With motion allowed it grows out of the small code; reduced motion opens it still.
      await page.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'no-preference'}]);
      await page.click('#qr-open'); await opened();
      assert.equal(await page.$eval('.qr-device', e => e.getAnimations().length), 1);
      await page.keyboard.press('Escape'); await closed();
      await page.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'reduce'}]);
      await page.click('#qr-open'); await opened();
      assert.equal(await page.$eval('.qr-device', e => e.getAnimations().length), 0);
      await page.keyboard.press('Escape'); await closed();
      // During the race friends join with the same code: Escape shuts the large code, not the race.
      await c.api({action: 'play-now-open', playerId: alex.id});
      await page.waitForSelector('#play-now:not([hidden]) canvas');
      await page.click('#qr-open'); await opened();
      sameCode(await readCode(page, reader, '#qr-large'), fresh, 'large code over the race');
      await shot('6-race-large');
      await page.keyboard.press('Escape'); await closed();
      assert.equal(await page.$eval('#play-now', e => e.hidden), false, 'the race is still on');
      assert.equal(await focus(), 'qr-open');
      await page.keyboard.press('Escape'); await page.waitForSelector('#play-now[hidden]');
    }
    report.sizes.push(size);
    // The page sends its counts when it is hidden.
    await page.evaluate(() => dispatchEvent(new Event('pagehide'))); await pause(300);
    await page.close();
  }
  // Each open counts once, as phones / qr-enlarge, and nothing else about it travels.
  await until(async () => { await usage.flush(); return r.events().some(e => e.p?.area === 'phones' && e.p.action === 'qr-enlarge'); }, 'the studio page counted the large code');
  const counted = r.events().filter(e => e.n === 'feature_use' && e.p?.action === 'qr-enlarge');
  assert.ok(counted.length >= 10, 'every open counted: ' + counted.length);
  assert.ok(counted.every(e => JSON.stringify(e.p) === '{"area":"phones","action":"qr-enlarge"}'));
  report.counted = counted.length; report.readings = readings;
  await fs.writeFile(path.join(shots, 'results.json'), JSON.stringify(report, null, 2) + '\n');
});
