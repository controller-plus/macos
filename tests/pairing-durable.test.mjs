import "./support/reserved-ports.mjs";
// Remembering and forgetting a phone succeed only once pairings.json says so. Failures are
// injected by making a synthetic temporary state folder read-only; no real pairing is used.
let nextTestPort = 47300;
const testPort = () => nextTestPort++;
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createCompanion } from '../runtime/bridge.mjs';
import { localIdentity } from '../runtime/identity.mjs';
import { openPairings } from '../runtime/pairings.mjs';
import { Session } from '../runtime/sdk/src/client.mjs';

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
async function folder(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-pairing-durable-'));
  const writable = () => fs.chmod(directory, 0o700);
  // The app closes (and its last write finishes) before the folder goes.
  const closing = [];
  t.after(async () => { for (const close of closing.reverse()) await close(); await writable(); await fs.rm(directory, { recursive: true, force: true }); });
  return { directory, readOnly: () => fs.chmod(directory, 0o500), writable, closing };
}
const onDisk = async (directory) => (await openPairings(directory, { retryMs: 0 })).list().map((p) => p.id).sort();

test('remembering and forgetting resolve once written, and report a folder that cannot be written', async (t) => {
  const { directory, readOnly, writable } = await folder(t);
  const store = await openPairings(directory, { retryMs: 0 });
  const kept = store.create({ device: 'device-kept0001', name: 'Kept' });
  const gone = store.create({ device: 'device-gone0001', name: 'Gone' });
  await store.flush();
  assert.equal(store.problem, null);
  assert.deepEqual(await onDisk(directory), [kept.id, gone.id].sort(), 'remembered phones are on disk after flush');

  await readOnly();
  assert.equal(store.remove(gone.id), true, 'remove stays synchronous');
  assert.equal(store.verify(gone.id, gone.secret), null, 'the running app refuses the phone at once');
  await assert.rejects(store.flush(), (e) => e.code === 'pairings_not_saved' && /permissions.*Try again/.test(e.message));
  assert.match(store.problem.message, /not allowed to write to .*Try again/);
  // Another change queued behind the failure fails too; nothing reports success.
  store.touch(kept.id);
  await assert.rejects(store.flush(), { code: 'pairings_not_saved' });
  assert.deepEqual(await onDisk(directory), [kept.id, gone.id].sort(), 'the disk still lists the forgotten phone');
  assert.equal((await fs.readdir(directory)).filter((n) => n.endsWith('.tmp')).length, 0, 'no temporary file is left');

  // Once the folder is writable, the next write carries the earlier removal.
  await writable();
  store.touch(kept.id);
  await store.flush();
  assert.equal(store.problem, null);
  assert.deepEqual(await onDisk(directory), [kept.id], 'forgotten for good, the other phone kept');
  const reopened = await openPairings(directory, { retryMs: 0 });
  assert.equal(reopened.verify(gone.id, gone.secret), null, 'the old key fails after a restart');
  assert.ok(reopened.verify(kept.id, kept.secret), 'the kept phone still pairs');
});

test('a failed remember is not on disk until a retry succeeds, and the store retries by itself', async (t) => {
  const { directory, readOnly, writable } = await folder(t);
  const store = await openPairings(directory, { retryMs: 30 });
  await readOnly();
  const issued = store.create({ device: 'device-new00001' });
  await assert.rejects(store.flush(), { code: 'pairings_not_saved' });
  assert.deepEqual(await onDisk(directory), []);
  await writable();
  for (let i = 0; i < 50 && store.problem; i++) await tick(20);
  assert.equal(store.problem, null, 'the scheduled retry wrote the file');
  assert.deepEqual(await onDisk(directory), [issued.id]);
});

test('a store without a folder never fails', async () => {
  const store = await openPairings(null);
  const issued = store.create({ device: 'device-memory01' });
  await store.flush();
  assert.equal(store.problem, null);
  assert.equal(store.remove(issued.id), true);
  await store.flush();
});

test('Forget in the app reports an unsaved removal, shows it, and Try again finishes it', async (t) => {
  const { directory, readOnly, writable, closing } = await folder(t);
  const identity = await localIdentity(directory);
  const pairings = await openPairings(directory, { retryMs: 0 });
  const app = createCompanion({ port: testPort(), tlsPort: testPort(), tls: identity, host: '127.0.0.1', asset: async () => Buffer.from('test'), startHelper: false, pairings, computer: { name: 'Test Mac', os: 'macOS' } });
  const address = await app.listen();
  closing.push(async () => { await app.close(); await pairings.flush().catch(() => {}); });
  const url = `wss://127.0.0.1:${address.tlsPort}/ws`, tls = { ca: identity.cert };
  const token = new URLSearchParams(new URL(address.joinURL).hash.slice(1)).get('token');
  const hello = (frame) => new Promise((resolve, reject) => {
    const ws = new WebSocket(url, tls);
    ws.on('open', () => ws.send(JSON.stringify({ v: 1, type: 'hello', role: 'player', name: 'Test', ...frame })));
    ws.on('message', (raw) => { const f = JSON.parse(raw); if (f.type === 'welcome' || f.type === 'error') { ws.close(); resolve(f); } });
    ws.on('error', reject);
  });
  const owner = (body) => fetch(`http://127.0.0.1:${address.port}/api/action`, { method: 'POST', headers: { Authorization: 'Bearer ' + app.ownerToken, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const host = new Session({ endpoint: `ws://127.0.0.1:${address.port}/ws`, room: app.room, token: app.ownerToken, role: 'host', WebSocketImpl: WebSocket, reconnect: false });
  let status = null;
  host.on('desktop-status', (f) => { status = f; });
  await host.connect();
  closing.push(() => host.close());

  const kept = (await hello({ room: app.room, token, remember: { device: 'device-kept0002' } })).pairing;
  const gone = (await hello({ room: app.room, token, remember: { device: 'device-gone0002' } })).pairing;
  await pairings.flush();
  await tick();
  assert.equal(status.pairingsProblem, null);

  await readOnly();
  const failed = await owner({ action: 'forget', pairing: gone.id });
  assert.equal(failed.status, 500);
  const body = await failed.json();
  assert.equal(body.error, 'pairings_not_saved');
  assert.match(body.message, /still saved and would connect again after a restart.*permissions.*Try again/);
  assert.equal((await hello({ pairing: gone })).code, 'pairing_revoked', 'refused now even though the file is behind');
  await tick();
  assert.match(status.pairingsProblem, /permissions.*Try again/, 'the page shows the problem');
  assert.ok(!status.phones.some((p) => p.id === gone.id), 'Forget took it off the list');
  assert.ok(status.phones.some((p) => p.id === kept.id), 'the offline phone stays remembered');
  assert.equal((await owner({ action: 'save-pairings' })).status, 500, 'Try again fails while the folder is read-only');

  await writable();
  assert.equal((await owner({ action: 'save-pairings' })).status, 200);
  await tick();
  assert.equal(status.pairingsProblem, null, 'the notice goes once the file is written');
  assert.deepEqual(await onDisk(directory), [kept.id]);
  assert.equal((await hello({ pairing: kept })).type, 'welcome', 'the other phone still reconnects');
});

test('Let in hands a phone its key only once it is saved; otherwise it plays on unremembered', async (t) => {
  const { memoryPhoneSettings } = await import('../runtime/phone-settings.mjs');
  const { directory, readOnly, writable, closing } = await folder(t);
  const identity = await localIdentity(directory);
  const pairings = await openPairings(directory, { retryMs: 0 });
  const app = createCompanion({ port: testPort(), tlsPort: testPort(), tls: identity, host: '127.0.0.1', asset: async () => Buffer.from('test'), startHelper: false, pairings, phoneSettings: memoryPhoneSettings({ askNewPhones: true }) });
  const address = await app.listen();
  closing.push(async () => { await app.close(); await pairings.flush().catch(() => {}); });
  const token = new URLSearchParams(new URL(address.joinURL).hash.slice(1)).get('token');
  const owner = (body) => fetch(`http://127.0.0.1:${address.port}/api/action`, { method: 'POST', headers: { Authorization: 'Bearer ' + app.ownerToken, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const join = async (device) => {
    const frames = [], ws = new WebSocket(`wss://127.0.0.1:${address.tlsPort}/ws`, { ca: identity.cert });
    ws.on('message', (d) => frames.push(JSON.parse(d))); ws.on('error', () => {});
    closing.push(() => ws.terminate());
    await new Promise((r) => ws.once('open', r));
    ws.send(JSON.stringify({ v: 1, type: 'hello', role: 'player', name: 'Test', room: app.room, token, pairingUpdates: 1, remember: { device, name: 'Test' } }));
    for (let i = 0; i < 100 && !frames.some((f) => f.type === 'welcome'); i++) await tick(10);
    return { frames, welcome: frames.find((f) => f.type === 'welcome') };
  };

  await readOnly();
  const failed = await join('device-letin0001');
  assert.equal((await owner({ action: 'let-in', playerId: failed.welcome.playerId })).status, 200);
  await tick(80);
  assert.ok(!failed.frames.some((f) => f.type === 'paired'), 'no key the next start would refuse');
  assert.deepEqual(pairings.list(), []);
  assert.equal(app.seats.get(failed.welcome.playerId)?.approved, true, 'the phone is still let in for this session');
  assert.match(pairings.problem?.message || '', /Try again/);

  await writable();
  const saved = await join('device-letin0002');
  await owner({ action: 'let-in', playerId: saved.welcome.playerId });
  for (let i = 0; i < 100 && !saved.frames.some((f) => f.type === 'paired'); i++) await tick(10);
  const paired = saved.frames.find((f) => f.type === 'paired');
  assert.ok(paired?.pairing?.id, 'paired once written');
  assert.deepEqual(await onDisk(directory), [paired.pairing.id]);
});
