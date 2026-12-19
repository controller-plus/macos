import "./support/reserved-ports.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { X509Certificate } from 'node:crypto';
import { createCompanion } from '../runtime/bridge.mjs';
import { localIdentity } from '../runtime/identity.mjs';
import { openPairings } from '../runtime/pairings.mjs';
import { memoryPhoneSettings } from '../runtime/phone-settings.mjs';
import { createDeckStore } from '../runtime/decks.mjs';
import { createRemote } from '../runtime/remote.mjs';
import { encodeInput } from '../runtime/sdk/src/wire.mjs';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check) {
  for (let n = 0; n < 200; n++) { if (check()) return; await pause(5); }
  assert.fail('condition did not become true');
}
const input = held => ({ axes: [0, 0, 0, 0], buttons: [held ? 1 : 0, ...Array(15).fill(0)] });
async function fixture(t, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'handoff-routes-'));
  const tls = await localIdentity(dir), pairings = await openPairings(dir);
  const events = [], calls = [], sockets = [];
  let on;
  const app = createCompanion({
    port: 49824, tlsPort: 49825, host: '127.0.0.1', tls, pairings,
    startHelper: false, asset: async () => Buffer.from('test'), onEvent: e => events.push(e),
    remote: handlers => {
      on = handlers;
      if (options.remoteFactory) return options.remoteFactory(handlers);
      return { status: () => ({ state: 'ready' }), start() {}, close() {}, rotate() {},
        view: (rid, view) => calls.push({ type: 'view', rid, view }),
        feedback: (rid, frame) => calls.push({ type: 'feedback', rid, frame }),
        remove: rid => calls.push({ type: 'remove', rid }) };
    }, ...options,
  });
  const address = await app.listen();
  const pairing = pairings.create({ device: 'handoff-routes-phone' });
  const rid = 'OLDROOM:p1';
  on.join(rid, 'Phone', { pairing: pairing.id, app: { platform: 'ios', version: '1.6.2' } });
  const seat = [...app.seats.values()][0];
  t.after(async () => {
    sockets.forEach(ws => ws.terminate());
    await app.close(); await fs.rm(dir, { recursive: true, force: true });
  });
  async function candidate({ paused = false, credential = pairing, drain = false } = {}) {
    const ws = new WebSocket(`wss://127.0.0.1:${address.tlsPort}/ws`, { ca: tls.cert });
    const frames = []; sockets.push(ws);
    ws.on('error', () => {});
    ws.on('message', data => frames.push(JSON.parse(data)));
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    if (paused) ws._socket.pause();
    ws.send(JSON.stringify({ v: 1, type: 'hello', role: 'player', pairing: credential, wire: 1, features: drain ? ["relay-drain"] : [] }));
    if (paused) await until(() => seat.ws?.secure);
    else await until(() => frames.some(f => ['welcome', 'error'].includes(f.type)));
    return { ws, frames };
  }
  const owner = async body => {
    const res = await fetch(`http://127.0.0.1:${address.port}/api/action`, {
      method: 'POST', headers: { Authorization: 'Bearer ' + app.ownerToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, 200); return res.json();
  };
  return { dir, tls, pairings, app, on, calls, events, seat, rid, pairing, candidate, owner };
}

test('retained relay input cannot gain preset mouse authority while its candidate waits', async t => {
  const c = await fixture(t);
  await c.owner({ action: 'mode', playerId: c.seat.id, mode: 'wasd' });
  c.app.helperMessage({ type: 'system-permission', enabled: true });
  const { ws, frames } = await c.candidate({ paused: true, drain: true });
  assert.equal(frames.some(f => f.type === 'welcome'), false);
  await c.owner({ action: 'allow-system', playerId: c.seat.id, enabled: true, preset: true });
  const at = c.events.length;
  const state = input(false); state.axes[2] = 1; state.buttons[7] = 1;
  c.on.input(c.rid, state);
  await pause(45);
  const output = c.events.slice(at).filter(e => e.type === 'system' && ['click', 'move'].includes(e.action));
  console.log('RETAINED_RELAY_MOUSE', JSON.stringify({ welcomeRead: frames.some(f => f.type === 'welcome'), output }));
  ws._socket.resume();
  assert.deepEqual(output, [], 'local mouse authority must not apply to input received on the retained relay');
  await until(() => frames.some(f => f.type === 'welcome'));
  const after = c.events.length;
  ws.send(encodeInput(state, 1));
  c.on.event(c.rid, 'handoff-end', { token: frames.find(f => f.type === 'welcome').handoffDrain, seq: 1 });
  await until(() => c.events.slice(after).some(e => e.type === 'system' && e.action === 'move'));
  assert.ok(c.events.slice(after).some(e => e.type === 'system' && e.action === 'click' && e.down));
});

test('a late marker cannot revive the old relay after the drain deadline', async t => {
  let now = 10000;
  const c = await fixture(t, { clock: () => now });
  c.on.input(c.rid, input(true));
  c.app.helperMessage({ type: 'rumble', player: c.seat.slot, low: .8, high: .3 });
  const { ws, frames } = await c.candidate({ drain: true });
  const marker = frames.find(f => f.type === 'welcome').handoffDrain;
  const at = c.events.length;
  ws.send(encodeInput(input(false), 1)); await until(() => c.seat.wseq === 1);
  now += 1100;
  await until(() => !c.seat.handoff);
  assert.equal(c.events.slice(at).filter(e => e.type === 'neutral').length, 1);
  assert.equal(c.seat.rumble, undefined);
  const expiredAt = c.events.length;
  c.on.event(c.rid, 'handoff-end', { token: marker, seq: 1 });
  c.on.input(c.rid, input(true));
  assert.equal(c.events.length, expiredAt);
  assert.equal(c.seat.input.buttons[0], 0);
  console.log('LATE_MARKER_FENCED releaseCount=1 rumbleStopped=true ignoredOldInput=true');
});

test('every retained-relay event stays separate from direct privileges and pairing state', async t => {
  const decks = createDeckStore();
  const c = await fixture(t, { decks });
  await decks.assign(c.pairing.id, { kind: 'keyboard' });
  const { ws } = await c.candidate({ paused: true, drain: true });
  c.app.helperMessage({ type: 'system-permission', enabled: true });
  const at = c.events.length, count = c.pairings.list().length;
  for (const [name, payload] of [
    ['type-text', { text: 'injected' }], ['trackpad-key', { key: 'enter' }],
    ['pointer', { dx: 1, dy: 1 }], ['scroll', { dx: 1, dy: 1 }], ['click', { button: 0, down: true }],
    ['deck-key', { page: 'page-one', key: 'key-one' }], ['deck-page', { delta: 1 }],
    ['desktop-mode', { enabled: true }], ['system', { action: 'key', key: 'Enter', down: true }],
    ['settings', { settings: [] }], ['unpair', {}], ['feedback-result', { id: 'injected', status: 'played' }],
  ]) c.on.event(c.rid, name, payload);
  assert.equal(c.events.slice(at).some(e => ['system', 'feedback-result'].includes(e.type)), false);
  assert.equal(c.pairings.list().length, count);
  assert.equal(c.seat.systemRequested, false);
  ws._socket.resume();
  console.log('RETAINED_EVENT_MATRIX events=12 nativeOutput=0 pairingUnchanged=true');
});
