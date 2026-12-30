import "./support/reserved-ports.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {studioBrowser, studioPage} from './support/studio-browser.mjs';
import {joinCodeServer} from './support/join-code-server.mjs';
import {createJoinCode} from '../runtime/join-code.mjs';
import {pause} from './support/desktop-review-fixture.mjs';

// The front page has two states. With no phone: Connect your phone, what to do on the phone, the QR
// as the largest thing in the window, the code to type, and this computer's one problem with its
// one action. With phones: one roster (here and not here), and on the chosen phone's page what games
// get from it, with the two keys that switch it. Run at the smallest window the Mac app allows, with
// reduced motion, and across a reload. Pictures go to FRONT_PAGE_CAPTURES when it is set.
const captures = process.env.FRONT_PAGE_CAPTURES || '';
const CODE = /^[ABCDEFGHJKMNPQRTUVWXY23456789]{6}$/;

test('front page: Connect your phone, then one roster and what games get', {timeout: 180000}, async t => {
  if (captures) await fs.mkdir(captures, {recursive: true});
  const stub = await joinCodeServer({port: 0});
  t.after(() => stub.close());
  const browser = await studioBrowser(t);
  const c = await studioPage(t, browser, 900, 640, {ask: true, helperOptions: {joinCode: handlers => createJoinCode({origin: stub.origin, retryMs: [150], settleMs: 20, ...handlers})}});
  const {page} = c;
  await page.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'reduce'}]);
  const shot = async name => { if (captures) await page.screenshot({path: path.join(captures, name + '.png')}); };
  const text = selector => page.$eval(selector, e => e.textContent);

  // 1. No phone yet. The fixture's Mac cannot create a gamepad: the card says so, with nothing to press.
  await page.waitForFunction(re => new RegExp(re).test(document.querySelector('#room-code').textContent) && document.querySelector('#qr').naturalWidth > 0, {}, CODE.source);
  assert.ok(await page.$eval('body', b => b.classList.contains('first-open')));
  assert.equal(await text('#add-title'), 'Connect your phone');
  assert.equal(await text('#add-step'), 'Open Controller+ on your phone and tap Scan QR code.');
  const layout = await page.evaluate(() => {
    const r = s => document.querySelector(s).getBoundingClientRect(), qr = r('#qr'), visible = s => document.querySelector(s).checkVisibility();
    const inWindow = b => b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight;
    return {qr: qr.width, qrIn: inWindow(qr), titleIn: inWindow(r('#add-title')), toolsIn: inWindow(r('.add-tools')), hint: visible('#code-hint'), overflow: document.documentElement.scrollWidth > innerWidth,
      roster: visible('.phones-card'), check: visible('#computer-check'), checkKeys: document.querySelectorAll('#computer-check .btn').length,
      biggest: [...document.querySelectorAll('.pairing-panel *')].every(e => e.closest('#qr-open') || e.getBoundingClientRect().width * e.getBoundingClientRect().height <= qr.width * qr.height * 1.6 || e.contains(document.querySelector('#qr')))};
  });
  assert.ok(layout.qr >= 200, 'the QR is at least 200 points across: ' + layout.qr);
  assert.ok(layout.qrIn && layout.titleIn && layout.toolsIn, 'title, QR and keys inside the smallest window');
  assert.ok(layout.biggest, 'nothing in the card is larger than the QR and its frame');
  assert.equal(layout.hint, true, 'the typed code is offered while controller.plus holds it');
  assert.equal(layout.overflow, false);
  assert.equal(layout.roster, false, 'no empty roster beside the card');
  assert.equal(layout.check, true); assert.equal(layout.checkKeys, 0);
  assert.match(await text('#computer-check'), /cannot create a gamepad on this Mac/);
  // Without Accessibility, phones that start with keys could do nothing: one key to fix it, and the
  // status line no longer says Ready.
  c.app.helperMessage({type: 'system-permission', enabled: false});
  await page.waitForFunction(() => document.querySelector('#computer-check .btn')?.textContent === 'Allow access');
  assert.equal(await text('#backend-name'), 'Needs Accessibility access');
  assert.equal(await page.$eval('#lamp', e => e.classList.contains('ready')), false);
  await shot('1-connect-your-phone-access');
  c.app.helperMessage({type: 'system-permission', enabled: true});
  await page.waitForFunction(() => !document.querySelector('#computer-check .btn'));
  assert.equal(await text('#backend-name'), 'Ready');
  // The large code still opens from the QR.
  await page.click('#qr-open');
  await page.waitForFunction(() => document.querySelector('#qr-dialog').open);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#qr-dialog').open);

  // 2. A phone asks to join. Reduced motion: nothing pulses. After Later, its page leads with the request.
  const alex = await c.phone({name: 'Alex', remember: 'front-page-alex', pairingUpdates: 1});
  await page.waitForSelector('#join-dialog[open]');
  assert.equal(await page.$eval('#join-dialog', d => d.getAnimations().length), 0, 'no pulse with reduced motion');
  await page.click('#join-later');
  await page.waitForSelector('.page .row-note.waiting');
  assert.equal(await text('#add-title'), 'Add a phone');
  assert.equal(await page.$eval('#code-hint', e => e.checkVisibility()), false, 'the rail card stays short');
  const order = await page.$$eval('#stage-phone .page > *', list => list.map(e => e.className.split(' ')[0]));
  assert.ok(order.indexOf('stage-notices') >= 0 && order.indexOf('stage-notices') < order.indexOf('page-section'), 'the request comes before what games get: ' + order);
  assert.doesNotMatch(await text('#backend-name'), /wants to join/, 'the request is said by its card, its notice and its prompt, not the computer status too');
  assert.match(await page.$eval('.phone-card.waiting', e => e.textContent), /Wants to join/);
  await c.api({action: 'let-in', playerId: alex.id});
  await page.waitForFunction(() => !document.querySelector('.phone-card.waiting'));
  // The first press (the LCD celebrates it for two seconds, then names the profile).
  alex.input([0]); alex.input([]);
  await page.waitForFunction(() => /^CONTROLLER · /.test(document.querySelector('.lcdbar')?.textContent || ''), {timeout: 8000});

  // 3. What games get. No gamepad here: Keys and mouse is on and Gamepad is off with the reason.
  await page.waitForSelector('.input-mode');
  const keysOn = await page.evaluate(() => ({on: document.querySelector('.input-key.on').textContent, pad: document.querySelector('[data-input=pad]').disabled, why: document.querySelector('[data-input=pad]').title, line: document.querySelector('.input-mode-line').textContent}));
  assert.deepEqual([keysOn.on, keysOn.pad], ['Keys and mouse', true]);
  assert.match(keysOn.why, /cannot create a gamepad/);
  assert.match(keysOn.line, /^Games see key presses and the mouse, no controller\./);
  // This computer can create one now: Gamepad loads the Gamepad starter, Keys and mouse loads the
  // keys profile the phone had.
  c.app.helperMessage({type: 'capabilities', os: 'macOS', gamepadEntitled: true, gamepadAvailable: true, gamepadBackend: 'CoreHID'});
  await page.waitForFunction(() => !document.querySelector('[data-input=pad]').disabled);
  await page.click('[data-input=pad]');
  await page.waitForFunction(() => document.querySelector('.input-key.on')?.dataset.input === 'pad');
  assert.equal(await text('.input-mode-line'), 'Games see a PlayStation controller.', 'what a Mac creates');
  assert.match(await text('.lcdbar'), /GAMEPAD/);
  await page.click('[data-input=keys]');
  await page.waitForFunction(() => document.querySelector('.input-key.on')?.dataset.input === 'keys');
  assert.match(await text('.lcdbar'), /ARROWS AND SPACE/);
  // The keyboard reaches both keys.
  await page.focus('[data-input=pad]');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.input-key.on')?.dataset.input === 'pad');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.input), 'pad', 'focus stays on the key after the page redraws');

  // 4. One roster: the phone here first, a phone not here under it.
  const sam = await c.phone({name: 'Sam', remember: 'front-page-sam', pairingUpdates: 1, platform: 'android'});
  await page.waitForSelector('#join-dialog[open]');
  await c.api({action: 'let-in', playerId: sam.id});
  await page.waitForFunction(() => !document.querySelector('#join-dialog').open);
  sam.ws.terminate();
  await page.waitForFunction(() => document.querySelector('.absent-divider')?.isConnected && document.querySelectorAll('.phone-card').length === 2, {timeout: 15000});
  const roster = await page.$$eval('#players > *', list => list.map(e => e.classList.contains('absent-divider') ? '|' : e.querySelector('strong')?.textContent || e.className));
  assert.deepEqual(roster.slice(0, 3), ['Alex', '|', 'Sam']);
  assert.doesNotMatch(await page.$eval('.phone-card:not(.absent) .phone-route', e => e.textContent), /ms/, 'the delay is shown once, on the card edge');
  await shot('2-paired-roster');

  // 5. A reload comes back to the same two states.
  await page.reload({waitUntil: 'domcontentloaded'});
  await page.waitForSelector('.input-mode');
  assert.equal(await page.$eval('body', b => b.classList.contains('first-open')), false);
  assert.equal(await page.$$eval('.phone-card', l => l.length), 2);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await pause(50);
});
