import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {studioBrowser, studioPage} from './support/studio-browser.mjs';
import {root, until, pause} from './support/desktop-review-fixture.mjs';
import {openUsage} from '../runtime/usage.mjs';

// The studio's Share usage data switch, Connection details and Report a problem, in headless
// Chrome against the real runtime. DESKTOP_TRACKING_SHOTS names a folder for the screenshots.
const shots = process.env.DESKTOP_TRACKING_SHOTS || null;
async function shot(page, name, clip) {
  if (!shots) return;
  await fs.mkdir(shots, {recursive: true});
  await page.screenshot({path: path.join(shots, name), ...(clip ? {clip} : {})});
}
async function receiver(t) {
  const batches = [], server = http.createServer(async (req, res) => { let body = ''; for await (const c of req) body += c; batches.push(JSON.parse(body)); res.writeHead(202); res.end('{}'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections?.(); server.close(r); }));
  return {batches, events: () => batches.flatMap(b => b.events), url: `http://127.0.0.1:${server.address().port}/api/events`};
}
const visible = (page, selector) => page.$eval(selector, e => !!e.checkVisibility?.() && !e.hidden).catch(() => false);
async function hiDPI(page, width, height) { await page.setViewport({width, height, deviceScaleFactor: 2}); await pause(150); }

test('first launch: the switch is on screen before anything is sent, and it really turns sending off', {timeout: 120000}, async t => {
  const browser = await studioBrowser(t), r = await receiver(t);
  const usage = await openUsage({directory: await fs.mkdtemp(path.join(root, 'tmp', 'usage-browser-')), endpoint: r.url, version: '1.13.0', intervalMs: 3600000, firstDelayMs: 0});
  t.after(() => usage.close());
  assert.equal(usage.status().shown, false);
  assert.equal(await usage.flush(), false, 'nothing can leave before the studio shows the switch');
  const c = await studioPage(t, browser, 1320, 880, {helperOptions: {usage}});
  await c.page.waitForSelector('#usage-notice:not([hidden])');
  await until(() => usage.status().shown, 'the studio told the runtime the switch was on screen');
  assert.equal(await c.page.$eval('#usage-notice-switch', e => e.getAttribute('aria-checked')), 'true');
  assert.match(await c.page.$eval('#usage-notice', e => e.textContent), /Never names, pairing data or what you type/);
  await hiDPI(c.page, 1320, 880);
  await shot(c.page, 'usage-first-launch-1320.png');
  const rail = await c.page.$eval('.rail', e => { const b = e.getBoundingClientRect(); return {x: b.x, y: b.y, width: b.width, height: b.height}; });
  await shot(c.page, 'usage-notice-rail.png', rail);
  // "What is sent?" opens Settings with the switch's full explanation.
  await c.page.click('#usage-notice-more');
  await c.page.waitForSelector('#settings-dialog[open] .help-pop');
  assert.match(await c.page.$eval('.help-pop', e => e.textContent), /Never names, pairing data, keys, typed text or addresses/);
  await shot(c.page, 'usage-what-is-sent.png');
  await c.page.click('#settings-close');
  // Off, from the notice: the runtime stops at once and the Settings switch agrees.
  await c.page.click('#usage-notice-switch');
  await until(() => usage.status().enabled === false, 'turned off');
  await c.page.waitForFunction(() => document.querySelector('#usage-notice').hidden, {timeout: 5000});
  assert.equal(await visible(c.page, '#usage-notice'), false, 'the notice goes once the owner chose');
  await c.page.click('#settings-open');
  await c.page.waitForSelector('#settings-dialog[open]');
  await c.page.waitForFunction(() => document.querySelector('#usage-data').getAttribute('aria-checked') === 'false');
  assert.match(await c.page.$eval('#usage-note', e => e.textContent), /^Off\. Nothing about how you use Controller\+ is sent\.$/);
  await shot(c.page, 'settings-usage-off.png');
  usage.feature('play', 'open');
  assert.equal(await usage.flush(), false);
  assert.equal(r.batches.length, 0, 'nothing was ever sent while it was off');
  // On again, from Settings: sending resumes with the turn-on itself.
  await c.page.click('#usage-data');
  await until(() => usage.status().enabled === true, 'turned on');
  await c.page.waitForFunction(() => document.querySelector('#usage-data').getAttribute('aria-checked') === 'true');
  assert.match(await c.page.$eval('#usage-id', e => e.textContent), /^Install ID for data requests: d[0-9a-f]{32}$/);
  await shot(c.page, 'settings-usage-on.png');
  assert.equal(await usage.flush(), true);
  assert.deepEqual(r.events().map(e => e.n + (e.p?.action ? ':' + e.p.action : '')), ['first_open', 'feature_use:on']);
  // The next studio window (the same runtime) does not show the notice again.
  const again = await browser.newPage();
  await again.goto(c.address.ownerURL.replace('localhost', '127.0.0.1'), {waitUntil: 'networkidle0'});
  await again.waitForFunction(() => document.querySelector('#room-code').textContent !== 'PAIRING');
  await pause(300);
  assert.equal(await visible(again, '#usage-notice'), false);
  await again.close();
});

test('Connection details and Report a problem: codes, phones and steps, with nothing private', {timeout: 150000}, async t => {
  const browser = await studioBrowser(t), r = await receiver(t);
  const usage = await openUsage({directory: await fs.mkdtemp(path.join(root, 'tmp', 'usage-browser-')), endpoint: r.url, version: '1.13.0', intervalMs: 3600000, firstDelayMs: 0});
  t.after(() => usage.close());
  await usage.shown();
  const c = await studioPage(t, browser, 1320, 880, {helperOptions: {usage}, remoteMethods: {status: () => ({state: 'error', attempt: 3, errorKind: 'ENOTFOUND', error: 'getaddrinfo ENOTFOUND controller.plus token=secret'})}});
  await browser.defaultBrowserContext().overridePermissions(c.base, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
  const first = await c.phone({name: 'Kaan Secret iPhone', platform: 'ios', version: '1.12.0'});
  const second = await c.phone({name: 'Second Private Phone', platform: 'android', version: '1.12.0'});
  // The second phone presses keys while this Mac has not allowed Controller+ to: D1.
  await c.api({action: 'studio-give', playerId: second.id, mode: 'keys', id: 'wasd', to: second.id});
  c.app.helperMessage({type: 'system-permission', enabled: false});
  second.frame({type: 'pong', at: 1});
  await c.page.waitForFunction(() => document.querySelector('#backend-code')?.textContent === 'D1' && !document.querySelector('#status-details').hidden);
  // Its page names the code at the end of the connection line; a click opens Connection details.
  await c.page.click(`.phone-card[data-phone="${second.id}"]`);
  await c.page.waitForSelector('#stage-codes .code-key');
  assert.equal(await c.page.$eval('#stage-codes', e => e.textContent), 'D1');
  assert.match(await c.page.$eval('#stage-codes .code-key', e => e.getAttribute('aria-label')), /^D1: This computer does not let Controller\+ press keys/);
  assert.match(await c.page.$eval('#stage-connection', e => e.textContent), /^Player 2 · On this Wi-Fi · \d+ msD1$/);
  await hiDPI(c.page, 1320, 880);
  await shot(c.page, 'phone-page-code-1320.png');
  await c.page.click('#stage-codes .code-key');
  await c.page.waitForSelector('#details-dialog[open] .details-phone');
  await c.page.waitForFunction(() => document.querySelectorAll('#details-log .log-entry').length > 4);
  const details = await c.page.$eval('#details-dialog', e => e.innerText);
  for (const words of ['THIS COMPUTER', 'R4', 'Cannot reach controller.plus.', 'the address was not found', 'Player 1 · Controller', 'Player 2 · Controller', 'iPhone app 1.12.0', 'Android app 1.12.0', 'D1', 'Player 2 joined (Android app 1.12.0) directly on this Wi-Fi.'])
    assert.ok(details.includes(words), 'details show ' + words + '\n' + details);
  for (const secret of ['Kaan', 'Secret', 'Private', 'token', c.app.room]) assert.ok(!details.includes(secret), 'details leaked ' + secret);
  const newest = await c.page.$$eval('#details-log time', list => list.map(e => e.dateTime));
  assert.deepEqual(newest, newest.slice().sort().reverse(), 'newest step first');
  await pause(200);
  await shot(c.page, 'connection-details-1320.png');
  // Copy details puts the whole report on the clipboard.
  await c.page.click('#details-copy');
  await c.page.waitForFunction(() => /Copied/.test(document.querySelector('#details-message').textContent));
  const copied = await c.page.evaluate(() => navigator.clipboard.readText());
  assert.match(copied, /^To: hello@controller\.plus\nSubject: Controller\+ desktop .* problem · R4\n\nWhat happened\?/);
  // Report a problem: an editable report, an email draft and Copy.
  await c.page.click('#details-report');
  await c.page.waitForSelector('#report-dialog[open]');
  assert.equal(await c.page.$eval('#details-dialog', e => e.open), false);
  const report = await c.page.$eval('#report-body', e => e.value);
  assert.match(report, /^What happened\?\n\n\nWhat did you expect\?/);
  assert.match(report, /Player 2: connected; directly on this Wi-Fi; Android app 1\.12\.0; .*Controller; D1/);
  for (const secret of ['Kaan', 'Secret', 'Private', 'token', c.app.room, c.app.ownerToken]) assert.ok(!report.includes(secret), 'report leaked ' + secret);
  const href = await c.page.$eval('#report-email', e => e.href);
  assert.ok(href.startsWith('mailto:hello@controller.plus?subject=Controller%2B%20desktop%20'), href);
  await shot(c.page, 'report-problem-1320.png');
  // The owner's own words go into the draft and the copy.
  await c.page.click('#report-body');
  await c.page.keyboard.type('The phone froze after a minute.');
  await c.page.click('#report-email');
  await c.page.waitForFunction(() => /Email is off in this test browser/.test(document.querySelector('#report-message').textContent));
  assert.match(decodeURIComponent(await c.page.$eval('#report-email', e => e.href)), /The phone froze after a minute\./);
  await c.page.click('#report-copy');
  await c.page.waitForFunction(() => /Copied/.test(document.querySelector('#report-message').textContent));
  assert.match(await c.page.evaluate(() => navigator.clipboard.readText()), /The phone froze after a minute\./);
  await c.page.click('#report-close');
  // The smallest window the app allows.
  await c.page.setViewport({width: 900, height: 640, deviceScaleFactor: 2});
  await c.page.click('#settings-open');
  await c.page.waitForSelector('#settings-dialog[open]');
  await shot(c.page, 'settings-support-900.png');
  await c.page.click('#details-open');
  await c.page.waitForSelector('#details-dialog[open] .details-phone');
  assert.equal(await c.page.$eval('#settings-dialog', e => e.open), false);
  const fits = await c.page.$eval('#details-dialog', e => { const b = e.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight; });
  assert.ok(fits, 'the dialog fits the smallest window');
  await shot(c.page, 'connection-details-900.png');
  await c.page.click('#details-close');
  // The support keys count as features (fixed words), through the runtime's switch.
  // The page sends its counts every ten seconds or when it is hidden.
  await until(async () => {
    await c.page.evaluate(() => dispatchEvent(new Event('pagehide')));
    await pause(100); await usage.flush();
    return r.events().some(e => e.p?.area === 'support' && e.p.action === 'report-copy');
  }, 'the studio page reported its keys');
  const support = r.events().filter(e => e.p?.area === 'support').map(e => e.p.action);
  for (const action of ['details-open', 'details-copy', 'report-open', 'report-copy']) assert.ok(support.includes(action), action + ' counted: ' + support);
  assert.ok(!support.includes('report-email'), 'an email that was not opened is not counted');
  assert.ok(r.events().some(e => e.n === 'status_code' && e.p.code === 'D1'));
  assert.ok(!JSON.stringify(r.batches).match(/Kaan|Secret|Private/));
});
