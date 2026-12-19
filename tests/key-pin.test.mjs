import "./support/reserved-ports.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { WebSocket } from 'ws';
import { createRemote } from '../runtime/remote.mjs';
import { createCompanion } from '../runtime/bridge.mjs';
import { localIdentity } from '../runtime/identity.mjs';
import { openPairings } from '../runtime/pairings.mjs';
const pause = ms => new Promise(r => setTimeout(r, ms));
async function until(check) { for (let i = 0; i < 200; i++) { if (check()) return; await pause(5); } assert.fail('timed out'); }

test('QR and pinned direct welcome publish the same SPKI pin; renewal keeps it', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'key-pin-'));
  const tls = await localIdentity(dir), pairings = await openPairings(dir);
  const app = createCompanion({ port: 49826, tlsPort: 49827, host: '127.0.0.1', tls, pairings, startHelper: false, asset: async () => Buffer.from('test') });
  const address = await app.listen();
  const ws = new WebSocket(`wss://127.0.0.1:${address.tlsPort}/ws`, { ca: tls.cert });
  t.after(async () => { ws.terminate(); await app.close(); await fs.rm(dir, { recursive: true, force: true }); });
  const frames = []; ws.on('message', bytes => frames.push(JSON.parse(bytes)));
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  const fields = new URLSearchParams(new URL(app.qrLink()).hash.slice(1));
  const expected = crypto.createHash('sha256').update(new crypto.X509Certificate(tls.cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64url');
  assert.equal(fields.get('key'), expected); assert.equal(fields.get('pin'), tls.fingerprint);
  ws.send(JSON.stringify({ v: 1, type: 'hello', role: 'player', room: app.room, token: fields.get('token'), remember: { device: 'key-test' } }));
  await until(() => frames.some(f => f.type === 'welcome'));
  assert.equal(frames.find(f => f.type === 'welcome').keyPin, expected);
});

test('computer join binds its key pin to the pairing, computer and both nonces', async t => {
  const sockets = [], commands = [], key = crypto.createHash('sha256').update('test-pairing-secret').digest();
  const computer = 'c'.repeat(22), pin = 'k'.repeat(43), phoneNonce = 'p'.repeat(22);
  class RelaySocket {
    readyState = 0; listeners = new Map();
    constructor() { sockets.push(this); queueMicrotask(() => { this.readyState = 1; this.emit('open', {}); }); }
    addEventListener(kind, fn) { this.listeners.set(kind, [...(this.listeners.get(kind) || []), fn]); }
    emit(kind, data) { this.listeners.get(kind)?.forEach(fn => fn(data)); }
    frame(frame) { this.emit('message', { data: JSON.stringify({ v: 1, ...frame }) }); }
    send(raw) {
      const f = JSON.parse(raw); commands.push(f);
      if (f.type === 'hello') queueMicrotask(() => { this.frame({ type: 'welcome', role: 'host', room: 'KEYROOM' }); this.frame({ type: 'state', room: { players: [] } }); });
    }
    close() { this.readyState = 3; this.emit('close', { code: 1000, reason: '' }); }
  }
  const remote = createRemote({ relay: 'http://127.0.0.1:49828', identity: { id: computer, key: 'i'.repeat(43) },
    WebSocketImpl: RelaySocket, fetchImpl: async () => ({ ok: true, json: async () => ({ room: 'KEYROOM', computer, hostToken: 'h'.repeat(32), endpoint: 'ws://127.0.0.1:49828/relay/ws', joinURL: 'http://127.0.0.1:49828/join#v=1&room=KEYROOM&token=' + 't'.repeat(32) }) }),
    handlers: { pairingKey: id => id === 'pairing-one' ? key : null, keyPin: () => pin },
  });
  t.after(() => remote.close()); remote.start();
  await until(() => remote.status().state === 'ready');
  sockets[0].frame({ type: 'admission', ticket: 'ticket', pairing: 'pairing-one', nonce: phoneNonce });
  const frame = commands.find(f => f.command === 'challenge')?.payload;
  assert.ok(frame, JSON.stringify(commands));
  assert.equal(frame.keyPin, pin);
  const expected = crypto.createHmac('sha256', key).update(['controller.plus key pin v1', computer, 'pairing-one', phoneNonce, frame.nonce, pin].join('\n')).digest('base64url');
  assert.equal(frame.keyProof, expected);
  for (const forged of [pin.slice(0, -1) + 'x', '']) {
    const proof = crypto.createHmac('sha256', key).update(['controller.plus key pin v1', computer, 'pairing-one', phoneNonce, frame.nonce, forged].join('\n')).digest('base64url');
    assert.notEqual(frame.keyProof, proof);
  }
  const phoneProof = crypto.createHmac('sha256', key).update(['controller.plus computer join v1', 'phone', computer, 'pairing-one', phoneNonce, frame.nonce].join('\n')).digest('base64url');
  sockets[0].frame({ type: 'admission-proof', ticket: 'ticket', proof: phoneProof });
  sockets[0].frame({ type: 'admitted', ticket: 'ticket', playerId: 'p1' });
  sockets[0].frame({ type: 'state', room: { players: [{ id: 'p1', name: 'Paired', connected: true }, { id: 'p2', name: 'Guest', connected: true }] } });
  remote.view('KEYROOM:p1', { kind: 'gamepad' });
  remote.view('KEYROOM:p2', { kind: 'gamepad' });
  const views = commands.filter(f => f.command === 'view');
  assert.deepEqual(views.find(f => f.payload.playerId === 'p1').payload.view.keyChallenge, { nonce: frame.nonce, keyPin: frame.keyPin, keyProof: frame.keyProof });
  assert.equal(views.find(f => f.payload.playerId === 'p2').payload.view.keyChallenge, undefined);

});
