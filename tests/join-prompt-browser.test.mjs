// One headless Chrome, real companion/owner APIs and fixture phone sockets. No native helper.
import './support/reserved-ports.mjs';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { WebSocket } from 'ws';
import { createCompanion } from '../runtime/bridge.mjs';
import { memoryPhoneSettings } from '../runtime/phone-settings.mjs';
import { closeBrowser } from './support/studio-browser.mjs';

const require = createRequire(import.meta.url);
let puppeteer;
try { puppeteer = require('puppeteer-core'); }
catch { puppeteer = require('/opt/homebrew/lib/node_modules/puppeteer-core'); }
let browser, directory;
const root = path.resolve('runtime'), pause = ms => new Promise(r => setTimeout(r, ms));
const shots = process.env.JOIN_PROMPT_SHOTS;
before(async () => {
  // Wait for enough free memory before starting Chrome.
  for (;;) {
    const memory = execSync('memory_pressure | tail -1', { encoding: 'utf8' });
    console.log(memory.trim());
    if (Number(memory.match(/(\d+)%/)?.[1]) >= 25) break;
    await pause(5000);
  }
  directory = await fs.mkdtemp(path.join(os.tmpdir(),'controller-plus-join-browser-'));
  browser = await puppeteer.launch({ headless: true, pipe: true,
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    userDataDir: path.join(directory, 'chrome'),
    args: ['--enable-automation', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run', '--renderer-process-limit=2', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],
  });
});
after(async () => { if (browser) await closeBrowser(browser); if (directory) await fs.rm(directory, { recursive: true, force: true }); });

async function setup(t, { width = 1280, height = 900, reduced = false } = {}) {
  const sockets = [], errors = [], actions = [], external = [];
  const app = createCompanion({ port: 0, host: '127.0.0.1', startHelper: false,
    asset: key => fs.readFile(path.join(root, key)), phoneSettings: memoryPhoneSettings({ askNewPhones: true }),
    readApps: async () => [], readSteamLibrary: async () => [],
    updates: { status: () => ({ enabled: false, channel: 'development' }) },
    deckDirectory: directory, deckServiceOptions: { secrets: { read: async () => '', save: async () => 'none' }, lightOptions: { discover: async () => [] } },
  });
  const address = await app.listen(), base = `http://127.0.0.1:${address.port}`;
  const page = await browser.newPage();
  t.after(async () => {
    await page.close(); for (const s of sockets) s.terminate(); await app.close();
    assert.deepEqual(errors, [], 'no renderer errors');
    assert.deepEqual(external, [], 'no external requests');
  });
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }]);
  await page.setRequestInterception(true);
  page.on('request', r => {
    const url = new URL(r.url());
    if (url.origin === base || ['blob:', 'data:'].includes(url.protocol)) {
      if (url.pathname === '/api/action' && r.postData()) actions.push(JSON.parse(r.postData()));
      // Local telemetry sink. The studio currently does not emit usage data.
      if (url.pathname === '/api/events') return void r.respond({ status: 204 });
      return void r.continue();
    }
    external.push(r.url()); void r.abort();
  });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(address.ownerURL.replace('localhost', '127.0.0.1'), { waitUntil: 'networkidle0' });
  await page.evaluate(() => document.documentElement.classList.add('mac-window'));
  await page.waitForFunction(() => document.querySelector('#room-code').textContent !== 'PAIRING');
  const api = async body => {
    const r = await fetch(base + '/api/action', { method: 'POST', headers: { Authorization: 'Bearer ' + app.ownerToken, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(r.status, 200); return r.json();
  };
  async function phone(name = 'Kaan', resume) {
    const status = await (await fetch(base + '/api/status', { headers: { Authorization: 'Bearer ' + app.ownerToken } })).json();
    const token = new URLSearchParams(new URL(status.joinURL).hash.slice(1)).get('token');
    const frames = [], ws = new WebSocket(base.replace('http:', 'ws:') + '/ws'); sockets.push(ws);
    ws.on('message', data => { const f = JSON.parse(data); frames.push(f); if (f.type === 'ping') ws.send(JSON.stringify({ v: 1, type: 'pong', at: f.at })); }); ws.on('error', () => {});
    await new Promise(r => ws.once('open', r));
    ws.send(JSON.stringify({ v: 1, type: 'hello', role: 'player', room: app.room, token, name, ...(resume ? { resume } : {}) }));
    for (let i = 0; i < 100 && !frames.find(f => f.type === 'welcome'); i++) await pause(10);
    const welcome = frames.find(f => f.type === 'welcome'); assert.ok(welcome);
    ws.send(JSON.stringify({ v: 1, type: 'settings', settings: [
      { id: 'mode', title: 'Mode', value: 'gamepad', options: [['gamepad', 'Gamepad'], ['wheel', 'Wheel'], ['flight', 'Flight']] },
      { id: 'finish', title: 'Finish', value: 'classic', options: [['classic', 'Classic'], ['graphite', 'Graphite'], ['snow', 'Snow'], ['brick', 'Brick']] },
    ] }));
    return { ws, ...welcome };
  }
  const open = () => page.waitForSelector('#join-dialog[open]', { timeout: 1800 });
  const closed = () => page.waitForFunction(() => !document.querySelector('#join-dialog')?.open, { timeout: 1800 });
  return { app, page, actions, api, phone, open, closed };
}

test('join dialog opens with the phone picture, name and real code; Enter does not approve', async t => {
  const c = await setup(t), p = await c.phone(); await c.open();
  assert.equal(await c.page.$eval('#join-title', n => n.textContent), "Kaan wants to join");
  assert.equal(await c.page.$eval('#join-code', n => n.textContent), p.pairingCode);
  assert.match(await c.page.$eval('#join-picture .pc-art', n => n.className),/role-(keys|gamepad)/);
  // The mode line shows a small symbol, the dialog a picture: both of the mode this phone has.
  const role = n => [...n.classList].find(name => name.startsWith('role-'));
  assert.equal(await c.page.$eval('#join-picture .pc-art', role), await c.page.$eval('.mode-tile.on', role), 'the joining phone picture matches its selected mode');
  assert.match(await c.page.$eval('#join-picture .role-art', n => getComputedStyle(n).backgroundImage), /mode-(keys|gamepad)/);
  assert.equal(await c.page.$eval('#join-dialog', n => n.getAttribute('aria-modal')), 'true');
  assert.equal(await c.page.evaluate(() => document.activeElement.id), 'join-title');
  const ax = await c.page.accessibility.snapshot({ interestingOnly: false });
  assert.ok(JSON.stringify(ax).includes("Kaan wants to join"));
  await c.page.keyboard.press('Enter'); await pause(80);
  assert.equal(c.app.seats.get(p.playerId).approved, false);
});

test('Let in sends the existing action and clears dialog, card, line and title', async t => {
  const c = await setup(t), p = await c.phone(); await c.open();
  await c.page.click('#join-let-in'); await c.closed();
  assert.ok(c.actions.some(a => a.action === 'let-in' && a.playerId === p.playerId));
  assert.equal(c.app.seats.get(p.playerId).approved, true);
  await c.page.waitForFunction(() => !document.querySelector('.phone-card.waiting') && !document.querySelector('.row-note.waiting'));
  assert.equal(await c.page.title(), 'Controller+ · This computer');
});

test('Remove sends the existing action and removes the phone', async t => {
  const c = await setup(t), p = await c.phone(); await c.open();
  await c.page.click('#join-remove'); await c.closed();
  assert.ok(c.actions.some(a => a.action === 'remove' && a.playerId === p.playerId));
  assert.equal(c.app.seats.has(p.playerId), false);
});

test('Later and Escape fold to glowing card and line, restore focus, and never approve', async t => {
  const c = await setup(t); await c.page.focus('#settings-open');
  const p = await c.phone(); await c.open(); await c.page.click('#join-later'); await c.closed();
  assert.equal(c.app.seats.get(p.playerId).approved, false);
  assert.equal(await c.page.evaluate(() => document.activeElement.id), 'settings-open');
  assert.equal(await c.page.title(), '● Kaan wants to join');
  for (const selector of ['.phone-card.waiting', '.row-note.waiting']) {
    assert.equal(await c.page.$eval(selector, n => getComputedStyle(n).animationName), 'waiting-pulse');
  }
  await c.page.click('.phone-card.waiting'); await c.open();
  await c.page.keyboard.press('Escape'); await c.closed();
  // What had the keyboard is hidden by now: the phone's own card takes it, and Enter asks again.
  await c.page.$eval('.phone-card.waiting', n => n.blur());
  await c.page.click('.row-note.waiting button'); await c.open();
  await c.page.evaluate(() => { document.querySelector('.row-note.waiting').hidden = true; document.querySelector('.row-note.waiting').style.display = 'none'; });
  await c.page.keyboard.press('Escape'); await c.closed();
  assert.equal(await c.page.evaluate(() => document.activeElement.dataset.phone), p.playerId);
  assert.equal(c.actions.filter(a => ['let-in', 'remove'].includes(a.action)).length, 0);
});

test('a second phone queues without stealing focus; external approval advances and leave closes', async t => {
  const c = await setup(t), p = await c.phone(); await c.open();
  await c.page.keyboard.press('Tab');
  const focus = await c.page.evaluate(() => document.activeElement.id);
  const q = await c.phone('Mira');
  await c.page.waitForFunction(() => document.querySelector('#join-count')?.textContent === '1 of 2');
  assert.equal(await c.page.evaluate(() => document.activeElement.id), focus);
  assert.equal(await c.page.$eval('#join-code', n => n.textContent), p.pairingCode);
  await c.page.click('#join-help');
  await c.page.waitForSelector('#join-dialog .help-pop');
  await c.api({ action: 'let-in', playerId: p.playerId });
  await c.page.waitForFunction(code => document.querySelector('#join-code')?.textContent === code, {}, q.pairingCode);
  assert.equal(await c.page.evaluate(() => document.activeElement.id), 'join-title');
  await c.page.keyboard.press('Escape'); await c.closed();
  await c.page.click(`[data-phone="${q.playerId}"]`); await c.open();
  q.ws.close(); await c.closed();
  assert.equal(c.app.seats.get(q.playerId).approved, false);
});

test('keyboard alone reaches actions, traps focus and opens help; Escape closes help first', async t => {
  const c = await setup(t), p = await c.phone(); await c.open();
  await c.page.keyboard.down('Shift'); await c.page.keyboard.press('Tab'); await c.page.keyboard.up('Shift');
  assert.equal(await c.page.evaluate(() => document.activeElement.id), 'join-help');
  await c.page.keyboard.press('Enter');
  await c.page.waitForSelector('#join-dialog .help-pop');
  await c.page.keyboard.press('Escape');
  assert.equal(await c.page.$eval('#join-dialog', n => n.open), true);
  await c.page.keyboard.press('Tab');
  assert.equal(await c.page.evaluate(() => document.activeElement.id), 'join-let-in');
  for (let i = 0; i < 8; i++) {
    await c.page.keyboard.press('Tab');
    assert.ok(await c.page.evaluate(() => !!document.activeElement.closest('#join-dialog')));
  }
  await c.page.keyboard.press('Enter'); await c.closed();
  assert.equal(c.app.seats.get(p.playerId).approved, true);
});

test('reduced motion keeps a strong fixed highlight and the glow never moves its boxes', async t => {
  const c = await setup(t, { reduced: true }); await c.phone(); await c.open();
  for (const selector of ['#join-dialog', '.phone-card.waiting', '.row-note.waiting']) {
    const style = await c.page.$eval(selector, n => ({ animation: getComputedStyle(n).animationName, shadow: getComputedStyle(n).boxShadow }));
    assert.equal(style.animation, 'none'); assert.notEqual(style.shadow, 'none');
  }
  await c.page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
  await c.page.evaluate(() => document.fonts.ready);
  const boxes = async () => c.page.evaluate(() => ['#join-dialog', '.phone-card.waiting', '.row-note.waiting'].map(s => {
    const r = document.querySelector(s).getBoundingClientRect(); return [r.x, r.y, r.width, r.height];
  }));
  const a = await boxes(); await pause(550); assert.deepEqual(await boxes(), a);
});

test('an active text edit keeps its input and selection; the queued dialog opens after editing', async t => {
  const c = await setup(t);
  await c.page.evaluate(() => {
    const input = document.createElement('input'); input.id = 'typing-fixture';
    document.querySelector('.rail-brand').append(input); input.focus();
  });
  await c.page.type('#typing-fixture', 'Mid'); await c.phone();
  await c.page.waitForSelector('.phone-card.waiting');
  assert.equal(await c.page.$eval('#join-dialog', n => n.open), false);
  assert.deepEqual(await c.page.$eval('#typing-fixture', n => [document.activeElement === n, n.selectionStart, n.selectionEnd]), [true, 3, 3]);
  await c.page.type('#typing-fixture', 'word');
  assert.equal(await c.page.$eval('#typing-fixture', n => n.value), 'Midword');
  await c.page.keyboard.press('Tab'); await c.open();
  await c.page.keyboard.press('Escape');
  assert.equal(await c.page.$eval('#typing-fixture', n => n.value), 'Midword');
});

test('an editor stays usable until Done, and a waiting reconnect opens again after Later', async t => {
  const c = await setup(t);
  await c.page.click('#settings-open');
  const p = await c.phone(); await c.page.waitForSelector('.phone-card.waiting');
  assert.equal(await c.page.$eval('#join-dialog', n => n.open), false);
  await c.page.click('#settings-close'); await c.open();
  await c.page.click('#join-later'); await c.closed();
  p.ws.close(); await new Promise(r => p.ws.once('close', r));
  await c.page.waitForSelector('.phone-card:not(.waiting)');
  const q = await c.phone('Kaan', p.resume); await c.open();
  assert.equal(q.playerId, p.playerId);
  assert.equal(c.app.seats.get(q.playerId).approved, false);
});

if (shots) test('capture join states at both requested window sizes', async t => {
  await fs.mkdir(shots, { recursive: true });
  for (const [width, height] of [[1280, 900], [900, 640]]) {
    await t.test(`${width}x${height}`, async t => {
      const c = await setup(t, { width, height });
      const take = async name => {
        await c.page.evaluate(() => document.fonts.ready); await pause(80);
        const bounds = await c.page.evaluate(() => {
          const d = document.querySelector('#join-dialog'), r = d.getBoundingClientRect();
          return { open: d.open, inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, overflow: d.scrollHeight > d.clientHeight };
        });
        if (bounds.open) { assert.ok(bounds.inside); assert.equal(bounds.overflow, false); }
        await c.page.screenshot({ path: path.join(shots, `${width}x${height}-${name}.png`) });
      };
      const p = await c.phone(); await c.open(); await take('dialog');
      const q = await c.phone('Mira');
      await c.page.waitForFunction(() => document.querySelector('#join-count').textContent === '1 of 2');
      await take('dialog-queued');
      await c.api({ action: 'remove', playerId: q.playerId });
      await c.page.click('#join-later'); await c.closed();
      for (const [name, time] of [['folded-low', 0], ['folded-high', 500]]) {
        await c.page.evaluate(time => {
          for (const el of document.querySelectorAll('.waiting')) for (const a of el.getAnimations()) { a.pause(); a.currentTime = time; }
        }, time);
        await take(name);
      }
      await c.page.click('.phone-card.waiting');await c.open();await c.page.click('#join-let-in');
      await c.page.waitForFunction(() => !document.querySelector('.phone-card.waiting'));
      assert.equal(c.app.seats.get(p.playerId).approved, true);
      await take('let-in');
    });
  }
});
