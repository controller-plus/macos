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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'second-review-'));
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
  const pairing = pairings.create({ device: 'second-review-phone' });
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

test('a hold beginning in the welcome gap and a second completed handoff keep their edges', async t => {
  const c = await fixture(t);
  for (let turn = 0; turn < 2; turn++) {
    const rid = turn ? 'NEWROOM:p4' : c.rid;
    if (turn) c.on.join(rid, 'Phone', { pairing: c.pairing.id });
    c.on.input(rid, input(false));
    const candidate = await c.candidate({ paused: true }), at = c.events.length;
    c.on.input(rid, input(true));
    candidate.ws._socket.resume();
    await until(() => candidate.frames.some(f => f.type === 'welcome'));
    candidate.ws.send(encodeInput(input(true), 1));
    await until(() => !c.seat.handoff);
    candidate.ws.send(encodeInput(input(false), 2));
    await until(() => c.seat.wseq === 2);
    const states = c.events.slice(at).filter(e => ['input', 'neutral'].includes(e.type));
    assert.deepEqual(states.map(e => e.buttons?.[0]), [1, 1, 0]);
    assert.equal(states.some(e => e.type === 'neutral'), false);
    candidate.ws.terminate(); await until(() => !c.seat.ws);
  }
});

test('a dead relay during pending welcome cannot disconnect a committed direct seat or admit a stranger into it', async t => {
  const c = await fixture(t);
  c.on.input(c.rid, input(true));
  const candidate = await c.candidate({ paused: true });
  c.on.leave(c.rid); // createRemote.drop(old) sends leave when replacing the room.
  c.on.join('NEWROOM:p1', 'Stranger');
  const stranger = [...c.app.seats.values()].find(s => s.remoteId === 'NEWROOM:p1');
  assert.notEqual(stranger.id, c.seat.id);
  candidate.ws._socket.resume(); await until(() => candidate.frames.some(f => f.type === 'welcome'));
  candidate.ws.send(encodeInput(input(true), 1)); await until(() => c.seat.wseq === 1);
  const at = c.events.length;
  c.on.leave(c.rid); c.on.input(c.rid, input(false));
  assert.equal(c.events.length, at); assert.equal(c.seat.input.buttons[0], 1);
  candidate.ws.terminate(); await until(() => !c.seat.ws);
  assert.ok(c.events.slice(at).some(e => e.type === 'neutral'));
});

test('real remote room replacement while welcome is pending leaves the same paired direct seat usable', async t => {
  const sockets = [], commands = [];
  let roomSerial = 0, remote;
  class LocalRelaySocket {
    readyState = 0;
    listeners = new Map();
    constructor(url) {
      assert.equal(new URL(url).hostname, '127.0.0.1');
      sockets.push(this);
      queueMicrotask(() => { this.readyState = 1; this.emit('open', {}); });
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    emit(type, event) { this.listeners.get(type)?.forEach(fn => fn(event)); }
    frame(frame) { this.emit('message', { data: JSON.stringify({ v: 1, ...frame }) }); }
    send(raw) {
      assert.equal(typeof raw, 'string');
      const f = JSON.parse(raw); commands.push(f);
      if (f.type === 'hello') queueMicrotask(() => {
        this.frame({ type: 'welcome', role: 'host', room: f.room });
        this.frame({ type: 'state', room: { players: [] } });
      });
    }
    close(code = 1000, reason = '') {
      if (this.readyState === 3) return;
      this.readyState = 3; this.emit('close', { code, reason });
    }
  }
  const c = await fixture(t, { remoteFactory: handlers => remote = createRemote({
    relay: 'http://127.0.0.1:49940', handlers, WebSocketImpl: LocalRelaySocket,
    reconnectWindowMs: 50, retryMs: [20],
    fetchImpl: async url => {
      assert.equal(new URL(url).hostname, '127.0.0.1');
      const room = roomSerial++ === 0 ? 'OLDROOM' : 'NEWROOM';
      return { ok: true, json: async () => ({ room, hostToken: 't'.repeat(32),
        endpoint: 'ws://127.0.0.1:49940/relay/ws',
        joinURL: `http://127.0.0.1:49940/join#v=1&room=${room}&token=${'t'.repeat(32)}` }) };
    },
  }) });
  await until(() => remote.status().state === 'ready');
  const relay = sockets[0];
  relay.frame({ type: 'state', room: { players: [{ id: 'p1', name: 'Phone', connected: true }] } });
  relay.frame({ type: 'device-input', playerId: 'p1', input: input(true) });
  assert.equal(c.seat.input.buttons[0], 1);
  relay.frame({ type: 'device-input', playerId: 'p1', wire: 1, seq: 1, input: input(true) });
  const candidate = await c.candidate({ paused: true });
  const heldAt = c.events.length;
  for (let n = 0; n < 5; n++) {
    await pause(300);
    relay.frame({ type: 'device-input', playerId: 'p1', wire: 1, seq: 1, input: input(true) });
  }
  assert.equal(c.events.slice(heldAt).some(e => e.type === 'neutral'), false, 'real relay refreshes keep a hold fresh even when the SDK suppresses duplicate state events');
  relay.close(1012, 'simulated restart');
  await until(() => remote.status().code === 'NEWROOM');
  assert.equal(c.seat.handoff.ws.readyState, 3);
  assert.equal(c.seat.input.buttons[0], 0, 'a departed room cannot keep its hold in the candidate seat');
  candidate.ws._socket.resume(); await until(() => candidate.frames.some(f => f.type === 'welcome'));
  candidate.ws.send(encodeInput(input(true), 1)); await until(() => !c.seat.handoff);
  assert.equal(c.seat.id, 'p1'); assert.equal(c.seat.input.buttons[0], 1);
  console.log('REAL_ROOM_REPLACEMENT', JSON.stringify({ code: remote.status().code, directSeat: c.seat.id,
    directSequence: c.seat.wseq, roomCreations: roomSerial }));
});

for (const step of ['relay', 'pending-welcome', 'welcome-before-state', 'committed']) {
  test(`owner removal at ${step} ends the applicable routes`, async t => {
    const c = await fixture(t);
    let candidate;
    if (step !== 'relay') candidate = await c.candidate({ paused: step === 'pending-welcome' });
    if (step === 'committed') {
      candidate.ws.send(encodeInput(input(true), 1)); await until(() => !c.seat.handoff);
    }
    await c.owner({ action: 'remove', playerId: c.seat.id });
    if (candidate) { candidate.ws._socket.resume(); await until(() => candidate.ws.readyState === 3); }
    assert.equal(c.app.seats.size, 0);
    assert.equal(c.calls.filter(call => call.type === 'remove' && call.rid === c.rid).length, 1);
    if (step !== 'committed') assert.ok(c.calls.some(call => call.view?.ended === 'removed'));
  });
}

test('an unapproved relay guest gets no direct hint and forged pairing cannot approve it', async t => {
  const c = await fixture(t, { phoneSettings: memoryPhoneSettings({ askNewPhones: true }) });
  c.on.join('OLDROOM:p2', 'Waiting guest');
  const guest = [...c.app.seats.values()].find(p => p.remoteId === 'OLDROOM:p2');
  assert.equal(guest.approved, false); assert.equal(c.app.view(guest).direct, undefined);
  const at = c.events.length;
  c.on.input('OLDROOM:p2', input(true));
  assert.equal(c.events.slice(at).some(e => e.type === 'input'), false);
  const bad = await c.candidate({ credential: { id: c.pairing.id, secret: 'x'.repeat(43) } });
  assert.equal(bad.frames.find(f => f.type === 'error').code, 'pairing_revoked');
  assert.equal(guest.approved, false); assert.equal(c.seat.ws.remote, true);
});

test('retained relay events cannot inherit the direct candidate local permissions', async t => {
  const decks = createDeckStore();
  const c = await fixture(t, { decks });
  // A saved choice from this paired phone's preceding local connection.
  await decks.assign(c.pairing.id, { kind: 'keyboard' });
  c.app.helperMessage({ type: 'system-permission', enabled: true });
  const at = c.events.length;
  c.on.event(c.rid, 'type-text', { text: 'relay-before-handoff' });
  assert.equal(c.events.slice(at).some(e => e.action === 'text'), false, 'relay keyboard access is normally refused');
  const { ws, frames } = await c.candidate({ paused: true });
  assert.equal(frames.some(f => f.type === 'welcome'), false);
  c.on.event(c.rid, 'type-text', { text: 'injected-over-relay' });
  c.on.event(c.rid, 'trackpad-key', { key: 'enter' });
  const output = c.events.slice(at).filter(e => e.type === 'system');
  console.log('RELAY_PRIVILEGE_INHERITANCE', JSON.stringify(output));
  assert.deepEqual(output, []);
  ws._socket.resume();
});

test('a pinging input-less candidate expires and releases a dead relay hold and rumble', async t => {
  let now = 10000;
  const c = await fixture(t, { clock: () => now });
  c.on.input(c.rid, input(true));
  const { ws, frames } = await c.candidate();
  c.app.helperMessage({ type: 'rumble', player: c.seat.slot, low: .8, high: .3 });
  const at = c.events.length;
  c.on.leave(c.rid);
  now += 1500;
  ws.send(JSON.stringify({ v: 1, type: 'ping', at: 1 }));
  await until(() => frames.some(f => f.type === 'pong' && f.at === 1));
  await pause(270);
  assert.equal(c.seat.input.buttons[0], 0, 'pings cannot keep controller input fresh');
  now += 3000;
  await until(() => !c.seat.handoff && !c.seat.ws);
  assert.equal(c.seat.rumble, undefined);
  assert.equal(c.events.slice(at).filter(e => e.type === 'neutral').length, 1);
  console.log('ABANDONED_HANDOFF', JSON.stringify({ elapsed: now - 10000, pending: !!c.seat.handoff, held: c.seat.input.buttons[0], rumble: !!c.seat.rumble }));
});

test('handoff deadline restores a live relay and closes its candidate', async t => {
  let now = 10000;
  const c = await fixture(t, { clock: () => now });
  const { ws } = await c.candidate();
  now += 4100;
  c.on.input(c.rid, input(true));
  const at = c.events.length;
  await until(() => !c.seat.handoff && c.seat.ws?.remote);
  await until(() => ws.readyState === 3);
  assert.equal(c.seat.input.buttons[0], 1);
  assert.equal(c.events.slice(at).some(e => e.type === 'neutral'), false);
  assert.equal(c.calls.some(c => c.type === 'remove'), false);
});

test('ordered relay end marker drains an in-flight tap before the faster direct snapshot', async t => {
  const c = await fixture(t);
  c.on.input(c.rid, input(false));
  const { ws, frames } = await c.candidate({ paused: true, drain: true });
  // Both edges were sent by the phone while waiting for welcome; the cloud route is slower.
  const queuedRelay = [input(true), input(false)];
  const at = c.events.length;
  ws._socket.resume(); await until(() => frames.some(f => f.type === 'welcome'));
  ws.send(encodeInput(input(false), 1)); await until(() => c.seat.wseq === 1);
  assert.ok(c.seat.handoff, 'a faster snapshot cannot discard the old route');
  queuedRelay.forEach(state => c.on.input(c.rid, state));
  const welcome = frames.find(f => f.type === 'welcome');
  c.on.event(c.rid, 'handoff-end', { token: welcome.handoffDrain, seq: 2 });
  await until(() => !c.seat.handoff);
  const output = c.events.slice(at).filter(e => ['input', 'neutral'].includes(e.type));
  console.log('IN_FLIGHT_RELAY_TAP', JSON.stringify(output));
  assert.deepEqual(output.map(e => e.buttons?.[0]), [1, 0, 0]);
  assert.equal(output.some(e => e.type === 'neutral'), false);
});

test('a live address change publishes a hint only after TLS and host policy cover it', async t => {
  const original = os.networkInterfaces;
  const network = ip => ({ en0: [{ family: 'IPv4', internal: false, address: ip }] });
  os.networkInterfaces = () => network('192.0.2.10');
  t.after(() => { os.networkInterfaces = original; });
  const c = await fixture(t);
  assert.equal(c.app.view(c.seat).direct.host, '192.0.2.10');
  os.networkInterfaces = () => network('192.0.2.11');
  assert.equal(c.app.view(c.seat).direct, undefined, 'uncovered address is never advertised');
  await c.app.refreshIdentity();
  const hint = c.app.view(c.seat).direct;
  assert.equal(hint.host, '192.0.2.11');
  const next = await localIdentity(c.dir);
  assert.equal(next.keyFingerprint, c.tls.keyFingerprint);
  assert.notEqual(next.fingerprint, c.tls.fingerprint);
  assert.ok(new X509Certificate(next.cert).checkIP(hint.host));
  const ws = new WebSocket(`wss://127.0.0.1:${hint.port}/ws`, { ca: next.cert });
  ws.on('error', () => {});
  t.after(() => ws.terminate());
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  assert.equal(new X509Certificate(ws._socket.getPeerCertificate().raw).fingerprint256, new X509Certificate(next.cert).fingerprint256);
  const res = await fetch(`http://127.0.0.1:${c.app.server.address().port}/health`, { headers: { Host: `${hint.host}:${c.app.server.address().port}` } });
  assert.equal(res.status, 200);
  console.log('COVERED_HINT', JSON.stringify({ hint, sameKey: true, newLeaf: true, activeTLS: true, hostAllowed: true }));
});

test('certificate renewal preserves the SPKI pin and changes the leaf pin', async t => {
  const original = os.networkInterfaces;
  const network = ip => ({ en0: [{ family: 'IPv4', internal: false, address: ip }] });
  os.networkInterfaces = () => network('192.0.2.20');
  t.after(() => { os.networkInterfaces = original; });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'second-review-reissue-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const before = await localIdentity(dir);
  os.networkInterfaces = () => network('192.0.2.21');
  const after = await localIdentity(dir);
  const result = { sameKey: before.key === after.key, sameSPKI: before.keyFingerprint === after.keyFingerprint,
    sameLeafPin: before.fingerprint === after.fingerprint, coversNewAddress: !!new X509Certificate(after.cert).checkIP('192.0.2.21') };
  console.log('REISSUED_IDENTITY', JSON.stringify(result));
  assert.deepEqual(result, { sameKey: true, sameSPKI: true, sameLeafPin: false, coversNewAddress: true });
});

test('only this candidate marker commits queued direct edges, in order', async t => {
  const c = await fixture(t);
  c.on.input(c.rid, input(false));
  const { ws, frames } = await c.candidate({ drain: true });
  const welcome = frames.find(f => f.type === 'welcome'), at = c.events.length;
  ws.send(encodeInput(input(false), 1));
  ws.send(encodeInput(input(true), 2));
  ws.send(encodeInput(input(false), 3));
  await until(() => c.seat.wseq === 3);
  c.on.event(c.rid, 'handoff-end', { token: 'another-candidate', seq: 3 });
  assert.ok(c.seat.handoff);
  assert.equal(c.events.slice(at).some(e => e.type === 'input'), false);
  c.on.event(c.rid, 'handoff-end', { token: welcome.handoffDrain, seq: 3 });
  await until(() => !c.seat.handoff);
  assert.deepEqual(c.events.slice(at).filter(e => e.type === 'input').map(e => e.buttons[0]), [0, 1, 0]);
});

test('a missing relay marker has a one-second drain deadline and releases the old hold', async t => {
  let now = Date.now();
  const c = await fixture(t, { clock: () => now });
  c.on.input(c.rid, input(true));
  const { ws } = await c.candidate({ drain: true });
  const at = c.events.length;
  ws.send(encodeInput(input(false), 1));
  await until(() => c.seat.wseq === 1);
  assert.ok(c.seat.handoff);
  now += 1100;
  await until(() => !c.seat.handoff);
  assert.equal(c.seat.input.buttons[0], 0);
  assert.deepEqual(c.events.slice(at).filter(e => ['input', 'neutral'].includes(e.type)).map(e => e.type), ['neutral', 'input']);
});

test('the live watcher publishes a changed covered address without reissuing its certificate', async t => {
  const original = os.networkInterfaces;
  const network = ips => ({ en0: ips.map(address => ({ family: 'IPv4', internal: false, address })) });
  os.networkInterfaces = () => network(['192.0.2.30', '192.0.2.31']);
  t.after(() => { os.networkInterfaces = original; });
  const c = await fixture(t);
  os.networkInterfaces = () => network(['192.0.2.31']);
  await until(() => c.calls.some(call => call.view?.direct?.host === '192.0.2.31'));
  assert.equal((await localIdentity(c.dir)).fingerprint, c.tls.fingerprint);
});

test('an already released relay state adds no synthetic neutral while draining', async t => {
  let now = Date.now();
  const c = await fixture(t, { clock: () => now });
  c.on.input(c.rid, input(false));
  const { ws, frames } = await c.candidate({ drain: true });
  const at = c.events.length;
  now += 1500;
  ws.send(JSON.stringify({ v: 1, type: 'ping', at: 1 }));
  await until(() => frames.some(f => f.type === 'pong' && f.at === 1));
  await pause(270);
  assert.equal(c.events.slice(at).some(e => e.type === 'neutral'), false);
  ws.send(encodeInput(input(false), 1));
  await until(() => c.seat.wseq === 1);
  c.on.event(c.rid, 'handoff-end', { token: frames.find(f => f.type === 'welcome').handoffDrain, seq: 0 });
  await until(() => !c.seat.handoff);
  assert.equal(c.events.slice(at).some(e => e.type === 'neutral'), false);
});
