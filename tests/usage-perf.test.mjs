import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {openUsage} from '../runtime/usage.mjs';
import {createLoopSampler, osMajor, commonFields, readExits, watchFatal} from '../runtime/usage-perf.mjs';
import {EVENT_SHAPES} from './support/usage-events-server.mjs';
import {setup, root} from './support/desktop-review-fixture.mjs';

// Reliability summaries of the desktop helper, proven with fake clocks, fake servers and child
// processes that really throw (never controller.plus, never the installed app).
const folder = async () => fs.mkdtemp(path.join(root, 'tmp', 'usage-perf-'));
const usageModule = new URL('../runtime/usage.mjs', import.meta.url).href;

/** Timers driven by hand: run() fires what is due on the fake monotonic clock. */
function fakeTimers() {
  let now = 0, next = 1;
  const due = new Map();
  return {
    now: () => now,
    pending: () => due.size,
    setTimeout(fn, ms) { const id = next++; due.set(id, {fn, at: now + ms}); return {id, unref() {}}; },
    clearTimeout(handle) { due.delete(handle?.id); },
    /** Advances to the next timer, plus `late` ms of a busy loop, and fires it. */
    fire(late = 0) {
      const [id, {fn, at}] = [...due].sort((a, b) => a[1].at - b[1].at)[0];
      due.delete(id); now = at + late; fn();
    },
  };
}
function server(answer = () => 202) {
  const bodies = [];
  return {bodies, events: () => bodies.flatMap(b => b.events), fetchImpl: async (url, init) => { bodies.push(JSON.parse(init.body)); return {status: answer()}; }};
}
async function open(t, options) {
  const usage = await openUsage({endpoint: 'http://127.0.0.1/api/events', intervalMs: 3600000, firstDelayMs: 0, version: '1.17.0', platform: 'darwin', osRelease: '25.6.0', releaseEnv: 'test', ...options});
  t.after(() => usage.close());
  return usage;
}
function child(dir, body) {
  const script = `import {openUsage} from ${JSON.stringify(usageModule)};
const usage = await openUsage({directory: ${JSON.stringify(dir)}, endpoint: 'http://127.0.0.1:9/api/events', version: '1.17.0', intervalMs: 3600000, fetchImpl: async () => ({status: 202})});
console.log('ready');
${body}`;
  return new Promise(resolve => execFile(process.execPath, ['--input-type=module', '-e', script], {timeout: 10000}, (error, stdout, stderr) => resolve({code: error?.code ?? 0, signal: error?.signal ?? null, stdout, stderr})));
}
const exists = file => fs.stat(file).then(() => true, () => false);

test('the loop sampler counts slow wakes and stalls, leaves out sleep, and stops cleanly', () => {
  const timers = fakeTimers(), windows = [];
  const sampler = createLoopSampler({tickMs: 1000, windowMs: 10000, now: timers.now, timers, onWindow: w => windows.push(w)});
  sampler.start(); sampler.start();
  assert.equal(timers.pending(), 1, 'one timer, however often start is called');
  for (const late of [0, 10, 51, 50, 700.4, 0, 30000, 3, 0, 0, 0]) timers.fire(late);
  // 30 s late: the computer slept. That wake counts for nothing, uptime included.
  assert.deepEqual(windows, [{elapsedMs: 10814, samples: 10, slow: 2, stalls: 1, maxMs: 700}]);
  sampler.stop();
  assert.equal(timers.pending(), 0); assert.equal(sampler.running, false);
});

test('the OS release number is reported only where it maps to a real release', () => {
  assert.equal(osMajor('darwin', '25.6.0'), 26); assert.equal(osMajor('darwin', '24.1.0'), 15); assert.equal(osMajor('darwin', '20.0.0'), 11); assert.equal(osMajor('darwin', '19.6.0'), 10);
  assert.equal(osMajor('win32', '10.0.22631'), 11); assert.equal(osMajor('win32', '10.0.19045'), 10); assert.equal(osMajor('win32', '6.3.9600'), null);
  assert.equal(osMajor('linux', '6.8.0-49-generic'), null); assert.equal(osMajor('darwin', 'garbage'), null);
  assert.deepEqual(commonFields({os: 'linux', env: 'nonsense', platform: 'linux', release: '6.8.0'}), {os: 'linux', device: 'computer', env: 'unknown'});
});

test('loop and running-time summaries start only once sharing is on and shown, and stop when it is turned off', async t => {
  const timers = fakeTimers(), r = server(), dir = await folder();
  const usage = await open(t, {directory: dir, fetchImpl: r.fetchImpl, timers, monotonic: timers.now, perfWindowMs: 5000, loopTickMs: 1000});
  assert.equal(timers.pending(), 0, 'not shown yet: no timer at all');
  await usage.shown();
  assert.equal(timers.pending(), 1);
  for (let i = 0; i < 5; i++) timers.fire(i === 2 ? 80 : 0);
  assert.equal(await usage.flush(), true);
  const perf = r.events().filter(e => e.n.startsWith('perf_'));
  assert.deepEqual(perf.map(e => [e.n, e.p]), [
    ['perf_loop', {os: 'mac', device: 'computer', env: 'test', osMajor: 26, screen: 'desktop', elapsedMs: 5080, samples: 5, slow: 1, stalls: 0, maxMs: 80}],
    ['perf_visit', {os: 'mac', device: 'computer', env: 'test', osMajor: 26, screen: 'desktop', activeMs: 5080, reason: 'interval'}],
  ]);
  for (const e of r.events()) assert.ok(EVENT_SHAPES[e.n]?.(e.p), 'server shape: ' + JSON.stringify(e));
  assert.ok(perf.every(e => Number.isInteger(e.t) && e.t > 1e12), 'UTC milliseconds');
  // Off: the timer goes at once and nothing more is measured or queued.
  await usage.setEnabled(false);
  assert.equal(timers.pending(), 0); assert.equal(usage.pending, 0);
  // On again: measuring resumes from zero.
  await usage.setEnabled(true);
  assert.equal(timers.pending(), 1);
  await usage.close();
  assert.equal(timers.pending(), 0, 'close leaves no timer');
});

test('a choice that was shown on an earlier launch measures from the start; a self-build measures nothing', async t => {
  const timers = fakeTimers(), dir = await folder();
  await fs.writeFile(path.join(dir, 'usage.json'), JSON.stringify({install: 'd0123456789abcdef', enabled: true, shown: true, firstOpenSent: true}));
  await open(t, {directory: dir, fetchImpl: server().fetchImpl, timers, monotonic: timers.now});
  assert.equal(timers.pending(), 1);
  const none = fakeTimers();
  await open(t, {directory: dir, endpoint: null, timers: none, monotonic: none.now});
  assert.equal(none.pending(), 0, 'no server: nothing runs');
});

test('a fatal exception is sent once on the next launch, kept through a failed upload, with no text from the error', async t => {
  const dir = await folder();
  const crashed = await child(dir, `await usage.shown(); setTimeout(() => { throw new Error('secret ' + process.cwd()); }, 5);`);
  assert.equal(crashed.code, 1, 'the process still ends as Node ends it'); assert.match(crashed.stderr, /secret/);
  const file = path.join(dir, 'usage-exit.json'), raw = await fs.readFile(file, 'utf8');
  assert.ok(!raw.includes('secret') && !raw.includes(process.cwd()) && !raw.includes('Error'), raw);
  const [record] = JSON.parse(raw);
  assert.equal(record.cause, 'uncaught'); assert.equal(record.count, 1); assert.equal(record.affectedVersion, '1.17.0'); assert.match(record.rid, /^r[0-9a-f]{24}$/);
  // The next launch: the server is busy, so the record waits (on disk and in the queue).
  let status = 503;
  const r = server(() => status), usage = await open(t, {directory: dir, fetchImpl: r.fetchImpl});
  assert.equal(await usage.flush(), false);
  assert.ok(await exists(file), 'kept on disk until the server takes it');
  status = 202;
  assert.equal(await usage.flush(), true);
  const exits = r.events().filter(e => e.n === 'perf_exit');
  assert.equal(exits.length, 2, 'the same record on the retry');
  assert.equal(exits[0].p.rid, record.rid); assert.equal(exits[1].p.rid, record.rid);
  assert.deepEqual(Object.keys(exits[1].p).sort(), ['affectedVersion', 'cause', 'count', 'device', 'durationMs', 'env', 'os', 'osMajor', 'rid', 'screen']);
  assert.ok(EVENT_SHAPES.perf_exit(exits[1].p)); assert.equal(exits[1].t, record.t, 'when it happened');
  assert.equal(await exists(file), false, 'delivered: gone');
  await usage.close();
  const again = await open(t, {directory: dir, fetchImpl: r.fetchImpl});
  again.mode('deck'); await again.flush();
  assert.equal(r.events().filter(e => e.n === 'perf_exit').length, 2, 'never sent again');
});

test('ordinary quits, kept-alive exceptions, a hidden switch and sharing off write nothing', async t => {
  const cases = {
    'exit 0': `await usage.shown(); process.exit(0);`,
    'exit 3': `await usage.shown(); process.exitCode = 3;`,
    'SIGTERM': `await usage.shown(); process.kill(process.pid, 'SIGTERM');`,
    'handled': `await usage.shown(); process.on('uncaughtException', () => {}); setTimeout(() => { throw new Error('x'); }, 5); setTimeout(() => usage.close(), 50);`,
    'not shown': `setTimeout(() => { throw new Error('x'); }, 5);`,
    'off': `await usage.shown(); await usage.setEnabled(false); setTimeout(() => { throw new Error('x'); }, 5);`,
  };
  for (const [name, body] of Object.entries(cases)) {
    const dir = await folder();
    const run = await child(dir, body);
    assert.match(run.stdout, /ready/, name + ': ' + run.stderr);
    assert.equal(await exists(path.join(dir, 'usage-exit.json')), false, name);
  }
});

test('turning sharing off deletes a waiting exit record, and it stays gone across a restart and a broken setting', async t => {
  const record = JSON.stringify([{rid: 'r0123456789abcdef01234567', cause: 'uncaught', count: 1, t: Date.now(), affectedVersion: '1.17.0'}]);
  // The studio's switch.
  const dir = await folder(), file = path.join(dir, 'usage-exit.json');
  await fs.writeFile(file, record);
  const r = server(), usage = await open(t, {directory: dir, fetchImpl: r.fetchImpl});
  const c = await setup(t, {ask: true, helperOptions: {usage}});
  await c.api({action: 'usage-seen'});
  assert.equal((await c.api({action: 'usage-data', enabled: false})).usage.enabled, false);
  assert.equal(await exists(file), false, 'the switch removed it');
  assert.equal(r.bodies.length, 0);
  // Off from an earlier launch: removed at open, never read.
  const off = await folder();
  await fs.writeFile(path.join(off, 'usage-exit.json'), record); await fs.writeFile(path.join(off, 'usage-off'), 'off\n');
  await open(t, {directory: off, fetchImpl: r.fetchImpl});
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(await exists(path.join(off, 'usage-exit.json')), false);
  // A setting that cannot be read: also off, also removed.
  const broken = await folder();
  await fs.writeFile(path.join(broken, 'usage-exit.json'), record); await fs.writeFile(path.join(broken, 'usage.json'), '{nope');
  await open(t, {directory: broken, fetchImpl: r.fetchImpl});
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(await exists(path.join(broken, 'usage-exit.json')), false);
  assert.equal(r.bodies.length, 0);
});

test('the exit watcher adds one listener and close removes it; records on disk are checked field by field', async t => {
  const before = process.listenerCount('uncaughtExceptionMonitor');
  const usage = await open(t, {directory: await folder(), fetchImpl: server().fetchImpl});
  assert.equal(process.listenerCount('uncaughtExceptionMonitor'), before + 1);
  await usage.close();
  assert.equal(process.listenerCount('uncaughtExceptionMonitor'), before);
  // A tampered file: only valid records survive, at most eight.
  const good = i => ({rid: 'r' + String(i).padStart(12, '0'), cause: 'uncaught', count: 1, t: 1});
  const list = [...Array(10).keys()].map(good).concat([{rid: 'x', cause: 'uncaught', count: 1, t: 1}, {...good(99), cause: 'Error: secret'}, {...good(98), count: 0}, {...good(97), path: undefined, affectedVersion: '/Users/x'}]);
  assert.deepEqual(readExits('f', () => JSON.stringify(list)).map(r => r.rid), list.slice(2, 10).map(r => r.rid));
  assert.deepEqual(readExits('f', () => '{bad'), []);
  // A second throw in the same run counts on the same record; an unhandled rejection is a promise.
  let written = null;
  const fakeProc = {listeners: [], on(_, l) { this.listeners.push(l); }, off() {}, listenerCount: () => 0, uptime: () => 1.5};
  watchFatal({file: 'f', eligible: () => true, version: '1.17.0', proc: fakeProc, read: () => written ?? '[]', write: (f, d) => { written = d; }});
  fakeProc.listeners[0](new Error('a'), 'unhandledRejection');
  fakeProc.listeners[0](new Error('b'), 'uncaughtException');
  const [one] = JSON.parse(written);
  assert.equal(one.cause, 'promise'); assert.equal(one.count, 2); assert.equal(one.durationMs, 1500);
});
