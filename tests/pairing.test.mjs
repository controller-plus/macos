import "./support/reserved-ports.mjs";
// Keep test listeners in the reserved local 47xxx range.
let nextTestPort = 47100;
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
import { createPresetStore, openPresets } from '../runtime/presets.mjs';
import { deferred } from './support/dom.mjs';

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

async function secureCompanion(t, options = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-pairing-test-'));
  const identity = await localIdentity(directory);
  const pairings = await openPairings(directory);
  const presets = options.presets || await openPresets(directory);
  const app = createCompanion({ port: testPort(), tlsPort: testPort(), tls: identity, host: '127.0.0.1', asset: async () => Buffer.from('test'), startHelper: false, pairings, presets, computer: { name: 'Test Mac', os: 'macOS' } });
  const address = await app.listen();
  // One cleanup, in order: the store writes pairings.json atomically through a temporary file,
  // so the folder may only go once the app is closed and the last write has finished.
  t.after(async () => {
    await app.close();
    await pairings.flush();
    await fs.rm(directory, { recursive: true, force: true });
  });
  const token = new URLSearchParams(new URL(address.joinURL).hash.slice(1)).get('token');
  return { app, address, identity, pairings, presets, directory, token };
}
/** Opens a raw socket, sends one hello, and resolves with the first frame (and the socket). */
function hello(url, frame, options = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, options);
    const frames = [];
    ws.on('open', () => ws.send(JSON.stringify({ v: 1, type: 'hello', role: 'player', name: 'Kaan', ...frame })));
    ws.on('message', (raw) => {
      const f = JSON.parse(raw);
      frames.push(f);
      if (f.type === 'welcome' || f.type === 'error') resolve({ ws, first: f, frames });
    });
    ws.on('error', reject);
  });
}

test('a phone that joins by QR over TLS and asks to be remembered gets a pairing key once', async (t) => {
  const c = await secureCompanion(t);
  const url = `wss://127.0.0.1:${c.address.tlsPort}/ws`, tls = { ca: c.identity.cert };
  const { ws, first } = await hello(url, { room: c.app.room, token: c.token, remember: { device: 'device-abc12345', name: "Kaan's iPhone", platform: 'iOS' } }, tls);
  t.after(() => ws.close());
  assert.equal(first.type, 'welcome');
  assert.deepEqual(first.computer, { name: 'Test Mac', os: 'macOS' });
  assert.match(first.pairing.id, /^[A-Za-z0-9_-]{8,64}$/);
  assert.ok(first.pairing.secret.length >= 40);
  const saved = JSON.parse(await (async () => { await c.pairings.flush(); return fs.readFile(path.join(c.directory, 'pairings.json'), 'utf8'); })());
  assert.equal(saved.phones.length, 1);
  assert.equal(saved.phones[0].name, "Kaan's iPhone");
  assert.ok(!JSON.stringify(saved).includes(first.pairing.secret), 'only a hash of the key is stored');
  // Reconnecting with the pairing works without the room or QR token and keeps the seat.
  const again = await hello(url, { pairing: first.pairing }, tls);
  t.after(() => again.ws.close());
  assert.equal(again.first.type, 'welcome');
  assert.equal(again.first.playerId, first.playerId);
  assert.equal(again.first.pairing, undefined, 'the key is not sent again');
});

test('pairing keys need TLS, a matching key, and stop working after either side forgets', async (t) => {
  const c = await secureCompanion(t);
  const url = `wss://127.0.0.1:${c.address.tlsPort}/ws`, tls = { ca: c.identity.cert };
  const joined = await hello(url, { room: c.app.room, token: c.token, remember: { device: 'device-xyz98765' } }, tls);
  joined.ws.close();
  const key = joined.first.pairing;
  const plain = await hello(`ws://127.0.0.1:${c.address.port}/ws`, { pairing: key });
  assert.equal(plain.first.code, 'secure_phone_required');
  const wrong = await hello(url, { pairing: { id: key.id, secret: 'x'.repeat(43) } }, tls);
  assert.equal(wrong.first.code, 'pairing_revoked');
  // The phone unpairs itself.
  const live = await hello(url, { pairing: key }, tls);
  const unpaired = new Promise((r) => live.ws.on('message', (raw) => { if (JSON.parse(raw).type === 'unpaired') r(); }));
  live.ws.send(JSON.stringify({ v: 1, type: 'event', event: 'unpair', payload: {} }));
  await unpaired;
  live.ws.close();
  assert.equal((await hello(url, { pairing: key }, tls)).first.code, 'pairing_revoked');
  // The computer forgets a phone from its own page.
  const second = await hello(url, { room: c.app.room, token: c.token, remember: { device: 'device-second01' } }, tls);
  second.ws.close();
  await tick();
  const r = await fetch(`http://127.0.0.1:${c.address.port}/api/action`, { method: 'POST', headers: { Authorization: 'Bearer ' + c.app.ownerToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'forget', pairing: second.first.pairing.id }) });
  assert.equal(r.status, 200);
  assert.equal((await hello(url, { pairing: second.first.pairing }, tls)).first.code, 'pairing_revoked');
});

test('the store retains both pairings of a device across a restart until explicitly removed', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-pairing-store-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = await openPairings(directory);
  const a = store.create({ device: 'device-same0001', name: 'Old' });
  const b = store.create({ device: 'device-same0001', name: 'New' });
  assert.equal(store.list().length, 2);
  assert.ok(store.verify(a.id, a.secret));
  assert.ok(store.verify(b.id, b.secret));
  await store.flush();
  const reopened = await openPairings(directory);
  assert.equal(reopened.list().find(p => p.id === b.id).name, 'New');
  assert.ok(reopened.verify(a.id, a.secret));
  assert.ok(reopened.verify(b.id, b.secret));
  await reopened.flush();
  const mode = (await fs.stat(path.join(directory, 'pairings.json'))).mode & 0o777;
  assert.equal(mode, 0o600);
});

const ownerAction = (c, body) => fetch(`http://127.0.0.1:${c.address.port}/api/action`, {
  method: 'POST', headers: { Authorization: 'Bearer ' + c.app.ownerToken, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
async function rememberedPhone(t, c) {
  const phone = await hello(`wss://127.0.0.1:${c.address.tlsPort}/ws`, {
    room: c.app.room, token: c.token, remember: { device: 'preset-unpair-phone' },
  }, { ca: c.identity.cert });
  t.after(() => phone.ws.terminate());
  await c.presets.flush();
  assert.equal((await ownerAction(c, { action: 'mode', playerId: phone.first.playerId, mode: 'retro' })).status, 200);
  return phone;
}
function unpairedMessage(ws) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.off('message', receive); reject(new Error('Unpair acknowledgement did not arrive')); }, 2000);
    function receive(raw) {
      if (JSON.parse(raw).type !== 'unpaired') return;
      clearTimeout(timer);
      ws.off('message', receive);
      resolve();
    }
    ws.on('message', receive);
  });
}

test('phone-side unpair removes its saved preset choice from disk', async t => {
  const c = await secureCompanion(t), phone = await rememberedPhone(t, c), pairing = phone.first.pairing;
  assert.equal(c.presets.forPhone(pairing.id).id, 'retro');
  const unpaired = unpairedMessage(phone.ws);
  phone.ws.send(JSON.stringify({ v: 1, type: 'event', event: 'unpair', payload: {} }));
  await unpaired;
  await c.presets.flush();
  await c.pairings.flush();
  assert.equal(c.app.seats.get(phone.first.playerId).pairingId, null);
  assert.equal(c.pairings.verify(pairing.id, pairing.secret), null);
  assert.equal(c.presets.forPhone(pairing.id).id, 'gamepad');
  const saved = JSON.parse(await fs.readFile(path.join(c.directory, 'profiles-2.json'), 'utf8'));
  assert(!Object.hasOwn(saved.controller.assignments, pairing.id));
  assert.equal((await openPresets(c.directory)).forPhone(pairing.id).id, 'gamepad');
});

test('Forget revokes and notifies the phone before a failing preset save finishes', async t => {
  let fail = false;
  const started = deferred(), finish = deferred();
  const presets = createPresetStore({ write: async () => {
    if (fail) { started.resolve(); await finish.promise; throw new Error('disk full'); }
  } });
  const c = await secureCompanion(t, { presets }), phone = await rememberedPhone(t, c), pairing = phone.first.pairing;
  fail = true;
  const unpaired = unpairedMessage(phone.ws);
  const response = ownerAction(c, { action: 'forget', pairing: pairing.id });
  await started.promise;
  assert.equal(c.pairings.verify(pairing.id, pairing.secret), null);
  assert.equal(c.app.seats.get(phone.first.playerId).pairingId, null);
  await unpaired;
  finish.resolve();
  const result = await response;
  assert.equal(result.status, 500);
  const error = await result.json();
  assert.equal(error.error, 'preset_cleanup_failed');
  assert.match(error.message, /^Phone forgotten/);
  await c.pairings.flush();
  assert.equal((await openPairings(c.directory)).verify(pairing.id, pairing.secret), null, 'revocation persists even when the preset file cannot be saved');
  const rejected = await hello(`wss://127.0.0.1:${c.address.tlsPort}/ws`, { pairing }, { ca: c.identity.cert });
  t.after(() => rejected.ws.terminate());
  assert.equal(rejected.first.code, 'pairing_revoked');
});

test('a failed preset cleanup cannot block phone-side unpair', async t => {
  let fail = false;
  const presets = createPresetStore({ write: async () => { if (fail) throw new Error('disk full'); } });
  const c = await secureCompanion(t, { presets }), phone = await rememberedPhone(t, c), pairing = phone.first.pairing;
  fail = true;
  const unpaired = unpairedMessage(phone.ws);
  phone.ws.send(JSON.stringify({ v: 1, type: 'event', event: 'unpair', payload: {} }));
  await unpaired;
  // Forgetting reports cleanup only after the pairing file is written too.
  await presets.flush();
  await c.pairings.flush();
  await tick();
  assert.equal(c.pairings.verify(pairing.id, pairing.secret), null);
  assert.equal(c.app.seats.get(phone.first.playerId).pairingId, null);
  assert.match(c.app.getBackend().presetError, /^Phone forgotten/);
});
