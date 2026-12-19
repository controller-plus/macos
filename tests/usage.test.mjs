import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {openUsage, usageEndpoint, usageTestTiming, downloadVisitor, noUsage} from '../runtime/usage.mjs';
import {FEATURES, knownFeature} from '../runtime/web/usage-catalog.mjs';
import {EVENT_SHAPES} from './support/usage-events-server.mjs';
import {setup, root, pause, until} from './support/desktop-review-fixture.mjs';

// Usage data for the desktop app, proven against a local receiver (never controller.plus).
async function receiver(t, respond = () => 202) {
  const batches = [], server = http.createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    const status = respond(req, body);
    if (status === 'hang') return; // Never answers: an upload in flight.
    try { batches.push({path: req.url, ...JSON.parse(body)}); } catch { batches.push({path: req.url, raw: body}); }
    res.writeHead(status, {'Content-Type': 'application/json'}); res.end('{}');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections?.(); server.close(r); }));
  return {batches, events: () => batches.flatMap(b => b.events || []), url: `http://127.0.0.1:${server.address().port}/api/events`};
}
const folder = async () => fs.mkdtemp(path.join(root, 'tmp', 'usage-'));
async function open(t, options) { const usage = await openUsage({intervalMs: 3600000, firstDelayMs: 0, version: '1.13.0', platform: 'darwin', osRelease: '25.6.0', releaseEnv: 'test', ...options}); t.after(() => usage.close()); return usage; }

test('nothing leaves before the studio showed the switch; the first launch waits a minute after it', async t => {
  const r = await receiver(t), dir = await folder();
  let now = 1_000_000;
  const usage = await open(t, {directory: dir, endpoint: r.url, clock: () => now, firstDelayMs: 60000, visitor: async () => 'v0123456789abcdef'});
  usage.feature('phones', 'let-in');
  assert.equal(await usage.flush(), false); assert.equal(r.batches.length, 0, 'not shown yet: nothing sent');
  await usage.shown();
  now += 59000; assert.equal(await usage.flush(), false, 'a minute has not passed since the switch was shown');
  now += 1000; assert.equal(await usage.flush(), true);
  const [batch] = r.batches;
  assert.equal(batch.platform, 'desktop'); assert.equal(batch.version, '1.13.0');
  assert.match(batch.install, /^d[0-9a-f]{32}$/); assert.match(batch.session, /^s[0-9a-f]{16}$/);
  assert.deepEqual(batch.events.map(e => e.n), ['first_open', 'app_open', 'feature_use']);
  assert.deepEqual(batch.events[0].p, {os: 'mac', device: 'computer', env: 'test', osMajor: 26, visitor: 'v0123456789abcdef'});
  assert.deepEqual(batch.events[1].p, {os: 'mac', device: 'computer', env: 'test', osMajor: 26});
  assert.deepEqual(batch.events[2].p, {area: 'phones', action: 'let-in'});
  const saved = JSON.parse(await fs.readFile(path.join(dir, 'usage.json'), 'utf8'));
  assert.deepEqual(saved, {install: batch.install, enabled: true, shown: true, firstOpenSent: true});
  await usage.close();
  // The next launch: the same install, no first_open, and no wait (the switch was seen before).
  const again = await open(t, {directory: dir, endpoint: r.url, clock: () => now, firstDelayMs: 60000});
  assert.equal(await again.flush(), true);
  assert.equal(r.batches[1].install, batch.install); assert.notEqual(r.batches[1].session, batch.session);
  assert.deepEqual(r.batches[1].events.map(e => e.n), ['app_open']);
});

test('the off switch stops everything at once and survives a restart and a failed save', async t => {
  let release;
  const r = await receiver(t, () => release ? 'hang' : 202), dir = await folder();
  const usage = await open(t, {directory: dir, endpoint: r.url, timeoutMs: 60000});
  await usage.shown();
  usage.feature('play', 'open');
  release = true; // The next request hangs: an upload in flight when the owner turns it off.
  const inFlight = usage.flush();
  await until(() => r.batches.length === 0 && usage.pending === 0, 'request started');
  usage.feature('play', 'close');
  await usage.setEnabled(false);
  assert.equal(await inFlight, false, 'the upload in flight was cancelled');
  assert.equal(usage.pending, 0, 'queued events were dropped');
  usage.feature('play', 'restart'); usage.mode('deck'); usage.code('D1'); usage.join({route: 'local', app: 'ios'});
  assert.equal(await usage.flush(), false);
  await pause(50);
  assert.equal(r.batches.length, 0, 'nothing arrived after turning it off');
  assert.equal(usage.status().enabled, false);
  assert.equal((await fs.readFile(path.join(dir, 'usage-off'), 'utf8')).trim(), 'off');
  await usage.close();
  // A restart keeps it off, even when the main file claims otherwise (the marker wins).
  const file = path.join(dir, 'usage.json');
  await fs.writeFile(file, JSON.stringify({...JSON.parse(await fs.readFile(file, 'utf8')), enabled: true}));
  const again = await open(t, {directory: dir, endpoint: r.url});
  again.feature('play', 'open');
  assert.equal(await again.flush(), false); assert.equal(again.status().enabled, false);
  // Turning it on again is reported once, and sending resumes, with the first launch that the
  // cancelled upload never delivered.
  release = false;
  await again.setEnabled(true);
  assert.equal(await again.flush(), true);
  assert.deepEqual(r.events().map(e => [e.n, e.p?.action]), [['first_open', undefined], ['feature_use', 'on']]);
  await assert.rejects(fs.stat(path.join(dir, 'usage-off')), {code: 'ENOENT'});
});

test('a choice that cannot be read or saved means off, and the file is never overwritten', async t => {
  const r = await receiver(t), dir = await folder(), file = path.join(dir, 'usage.json');
  await fs.writeFile(file, '{not json');
  const usage = await open(t, {directory: dir, endpoint: r.url});
  await usage.shown(); usage.feature('play', 'open');
  assert.equal(await usage.flush(), false);
  assert.equal(usage.status().enabled, false); assert.match(usage.status().error, /could not be read or saved/);
  assert.equal(await fs.readFile(file, 'utf8'), '{not json');
  // A folder that cannot be written while turning it off: it stays off.
  const ro = await folder(), first = await open(t, {directory: ro, endpoint: r.url});
  await first.shown();
  await fs.chmod(ro, 0o500);
  t.after(() => fs.chmod(ro, 0o700));
  await assert.rejects(first.setEnabled(false), /could not be read or saved/);
  first.feature('play', 'open');
  assert.equal(await first.flush(), false); assert.equal(first.status().enabled, false);
  assert.equal(r.batches.length, 0);
});

test('a batch the server cannot take now waits for the next try; one it refuses for good is dropped', async t => {
  // Busy or failing (5xx), no answer in time (408) or too many requests (429): the same events
  // go on the next try, once and in order.
  for (const status of [503, 500, 502, 504, 408, 429]) {
    let code = status;
    const r = await receiver(t, () => code), usage = await open(t, {endpoint: r.url});
    await usage.shown();
    usage.feature('profiles', 'copy');
    assert.equal(await usage.flush(), false, status + ' is not delivered');
    assert.equal(usage.pending, 3, status + ': first_open, app_open and the copy wait for the next try');
    usage.feature('profiles', 'rename');
    code = 202;
    assert.equal(await usage.flush(), true, status + ': the next try delivers them');
    assert.deepEqual(r.batches.map(b => b.events.map(e => e.p?.action ?? e.n)), [['first_open', 'app_open', 'copy'], ['first_open', 'app_open', 'copy', 'rename']], String(status));
    assert.equal(usage.pending, 0);
  }
  // Any other client error is a refusal: the same batch would be refused again, so it is dropped.
  for (const status of [400, 403, 404, 413, 422]) {
    let code = status;
    const r = await receiver(t, () => code), usage = await open(t, {endpoint: r.url});
    await usage.shown();
    usage.feature('profiles', 'copy');
    assert.equal(await usage.flush(), false);
    assert.equal(usage.pending, 0, status + ' drops the batch');
    usage.feature('profiles', 'rename');
    code = 202;
    assert.equal(await usage.flush(), true);
    assert.deepEqual(r.batches.at(-1).events.map(e => e.p?.action ?? e.n), ['first_open', 'rename'], status + ': the refused copy is not sent again; the first launch still is');
  }
});

test('a batch kept for later goes back ahead of newer events, and the queue keeps its newest 200', async t => {
  let now = 0, answer = async () => ({status: 202}), release = null;
  const bodies = [];
  const usage = await open(t, {endpoint: 'http://127.0.0.1/api/events', clock: () => ++now, fetchImpl: async (url, init) => { bodies.push(JSON.parse(init.body)); return answer(); }});
  await usage.shown();
  for (let i = 0; i < 230; i++) usage.mode('deck');
  assert.equal(usage.pending, 200, 'the queue keeps the newest 200');
  answer = () => new Promise(resolve => { release = () => resolve({status: 503}); });
  const failing = usage.flush();
  await until(() => release, 'the upload started');
  // Newer events arrive while the upload is out; then the server answers 503.
  for (let i = 0; i < 30; i++) usage.mode('trackpad');
  release();
  assert.equal(await failing, false);
  assert.equal(usage.pending, 200, 'the kept batch and the newer events stay within the bound');
  answer = async () => ({status: 202});
  for (let tries = 0; usage.pending && tries < 10; tries++) assert.equal(await usage.flush(), true);
  const delivered = bodies.slice(1).flatMap(b => b.events), modes = delivered.filter(e => e.n === 'mode_change');
  assert.equal(delivered.filter(e => e.n === 'first_open').length, 1, 'the first launch once');
  assert.deepEqual(modes.map(e => e.p.mode), [...Array(170).fill('deck'), ...Array(30).fill('trackpad')], 'the newest 200: the oldest are the ones dropped');
  assert.ok(modes.every((e, i) => i === 0 || e.t > modes[i - 1].t), 'in the order they happened');
});

test('only fixed words are sent: unknown features, names and free values are dropped', async t => {
  const r = await receiver(t);
  let now = 5_000_000;
  const usage = await open(t, {endpoint: r.url, clock: () => now});
  await usage.shown();
  usage.feature('phones', 'let-in');
  usage.feature('phones', 'Kaan’s iPhone'); usage.feature('studio', 'let-in'); usage.feature('__proto__', 'x'); usage.feature('profiles', {toString: () => 'choose'});
  usage.feature('look', 'mix-set', {body: 'slate', buttons: 'sunflower', screen: 'amber', effect: 'sheen', name: 'Private name'});
  usage.feature('look', 'mix-set', {body: 'not-a-finish', buttons: 'x', screen: 'y', effect: 'z'});
  usage.feature('deck', 'press-hotkey', {body: 'slate', buttons: 'sunflower', screen: 'amber', effect: 'sheen'});
  usage.mode('deck'); usage.mode('Private mode');
  usage.join({route: 'p2p', app: 'android'}); usage.join({route: 'https://evil.example', app: 'Kaan'});
  usage.code('D1', 'local'); usage.code('D1', 'local'); usage.code('Z9'); usage.code('L4', 'not-a-route');
  now += 600000; usage.code('D1', 'local');
  await usage.flush();
  const events = r.events().filter(e => e.n !== 'first_open' && e.n !== 'app_open').map(e => [e.n, e.p]);
  assert.deepEqual(events, [
    ['feature_use', {area: 'phones', action: 'let-in'}],
    ['feature_use', {area: 'look', action: 'mix-set', body: 'slate', buttons: 'sunflower', screen: 'amber', effect: 'sheen'}],
    ['feature_use', {area: 'look', action: 'mix-set'}],
    ['feature_use', {area: 'deck', action: 'press-hotkey'}],
    ['mode_change', {mode: 'deck'}],
    ['phone_join', {route: 'p2p', app: 'android'}],
    ['phone_join', {route: 'local', app: 'other'}],
    ['status_code', {code: 'D1', route: 'local'}],
    ['status_code', {code: 'L4'}],
    ['status_code', {code: 'D1', route: 'local'}],
  ]);
  // Every event matches what the events server accepts and summarises for /admin.
  for (const e of r.events()) assert.ok(EVENT_SHAPES[e.n]?.(e.p), 'server shape: ' + JSON.stringify(e));
});

test('every catalog word is a plain short word the events server keeps', () => {
  for (const [area, actions] of Object.entries(FEATURES)) for (const action of actions) {
    assert.match(area, /^[a-z-]{1,48}$/); assert.match(action, /^[a-z0-9-]{1,48}$/); assert.ok(knownFeature(area, action));
  }
});

test('official builds report to controller.plus; source runs and self-builds send nothing unless told', () => {
  assert.equal(usageEndpoint({official: true, env: {}}), 'https://controller.plus/api/events');
  assert.equal(usageEndpoint({official: false, env: {}}), null);
  assert.equal(usageEndpoint({official: true, env: {CONTROLLER_PLUS_USAGE: '0'}}), null);
  assert.equal(usageEndpoint({official: false, env: {CONTROLLER_PLUS_USAGE_URL: 'https://stats.example.org/api/events'}}), 'https://stats.example.org/api/events');
  assert.equal(usageEndpoint({official: true, env: {CONTROLLER_PLUS_USAGE_URL: 'ftp://x/y'}}), null);
  assert.equal(usageEndpoint({official: true, env: {CONTROLLER_PLUS_USAGE_URL: 'https://user:pw@x.example/e'}}), null);
  assert.deepEqual(usageTestTiming({CONTROLLER_PLUS_USAGE_URL: 'http://127.0.0.1:48410/api/events', CONTROLLER_PLUS_USAGE_TEST_INTERVAL_MS: '200'}), {intervalMs: 200, firstDelayMs: 200});
  assert.deepEqual(usageTestTiming({CONTROLLER_PLUS_USAGE_URL: 'https://controller.plus/api/events', CONTROLLER_PLUS_USAGE_TEST_INTERVAL_MS: '200'}), {}, 'a fast schedule only for a local test server');
});

test('the download address gives the website visit on macOS and Windows, and nothing else', async () => {
  const where = () => ({stdout: '(\n    "https://controller.plus/downloads/controller-plus-darwin-arm64-1.13.0.zip?cpv=v0123456789abcdef",\n    "https://controller.plus/downloads"\n)'});
  assert.equal(await downloadVisitor('/Applications/Controller+.app/Contents/Resources/controller-plus-core', 'darwin', where), 'v0123456789abcdef');
  assert.equal(await downloadVisitor('/Applications/Controller+.app/Contents/Resources/controller-plus-core', 'darwin', () => ({stdout: '(null)'})), null);
  assert.equal(await downloadVisitor('/usr/local/bin/node', 'darwin', () => { throw Error('must not run outside an app'); }), null);
  const zone = () => '[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=https://controller.plus/downloads/controller-plus-win-x64.zip?cpv=vwin000000001\r\n';
  assert.equal(await downloadVisitor('C:\\Apps\\Controller+\\controller-plus.exe', 'win32', null, zone), 'vwin000000001');
  assert.equal(await downloadVisitor('/opt/controller-plus/controller-plus', 'linux'), null);
});

test('the computer reports studio features, phone types, joins and codes, and the studio switch stops it', async t => {
  const r = await receiver(t), dir = await folder();
  const usage = await open(t, {directory: dir, endpoint: r.url});
  const c = await setup(t, {ask: true, helperOptions: {usage}});
  const phone = await c.phone({name: 'Kaan Secret Phone', platform: 'android', version: '1.12.0'});
  assert.equal((await c.api({action: 'let-in', playerId: phone.id})).ok, true);
  const trackpad = (await (await fetch(c.base + '/api/status', {headers: {Authorization: 'Bearer ' + c.app.ownerToken}})).json()).studio.profiles.find(q => q.mode === 'trackpad');
  assert.equal((await c.api({action: 'studio-select', playerId: phone.id, mode: 'trackpad', id: trackpad.id})).status, 200);
  await c.api({action: 'ask-new-phones', enabled: false});
  await c.api({action: 'rotate'});
  c.app.helperMessage({type: 'system-permission', enabled: false});
  await pause(50);
  // Nothing is sent until the studio says its switch was on screen.
  assert.equal(await usage.flush(), false);
  assert.equal((await c.api({action: 'usage-seen'})).usage.shown, true);
  await usage.flush();
  const sent = r.events().map(e => [e.n, e.p]);
  for (const expected of [['phone_join', {route: 'local', app: 'android'}], ['feature_use', {area: 'phones', action: 'let-in'}], ['feature_use', {area: 'profiles', action: 'choose'}],
    ['mode_change', {mode: 'trackpad'}], ['feature_use', {area: 'phones', action: 'ask-new-off'}], ['feature_use', {area: 'phones', action: 'new-code'}]])
    assert.ok(sent.some(([n, p]) => n === expected[0] && JSON.stringify(p) === JSON.stringify(expected[1])), 'missing ' + JSON.stringify(expected) + ' in ' + JSON.stringify(sent));
  assert.ok(sent.some(([n, p]) => n === 'status_code' && p.code === 'J1'), 'the waiting phone was counted as J1');
  // Nothing from the phone, the room or the pairing travels.
  const raw = JSON.stringify(r.batches), status = await (await fetch(c.base + '/api/status', {headers: {Authorization: 'Bearer ' + c.app.ownerToken}})).json();
  for (const secret of ['Kaan', 'Secret', c.app.room, c.app.ownerToken, phone.seat().pairingId, phone.seat().pairingCode, new URL(status.joinURL).hash.slice(1)].filter(Boolean))
    assert.ok(!raw.includes(secret), 'leaked ' + secret);
  // The switch: the studio's action turns it off, the next state says so, and nothing more is sent.
  const off = await c.api({action: 'usage-data', enabled: false});
  assert.equal(off.usage.enabled, false);
  assert.equal(status.usage.available, true);
  const before = r.batches.length;
  await c.api({action: 'rotate'}); await c.api({action: 'play-now-close'});
  phone.ws.terminate(); await until(() => !phone.seat().ws, 'phone gone');
  assert.equal(await usage.flush(), false);
  assert.equal(r.batches.length, before);
  assert.equal((await (await fetch(c.base + '/api/status', {headers: {Authorization: 'Bearer ' + c.app.ownerToken}})).json()).usage.enabled, false);
  assert.equal((await c.api({action: 'usage-data', enabled: 'no'})).status, 400);
});

test('the stand-in for embedders records nothing', async () => {
  noUsage.feature('phones', 'let-in'); noUsage.mode('deck'); noUsage.code('D1');
  assert.equal(await noUsage.flush(), false); assert.equal(noUsage.status().available, false);
});
