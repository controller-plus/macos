import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fixture, input } from './review-sync-fixture.mjs';
import { OUTPUT_BUFFER_BYTES, OUTPUT_RESERVE_BYTES } from '../runtime/sdk/src/output.mjs';

test('JSON input before an SDK offer can cross the negotiated drain', async t => {
  const c = await fixture(t, { seedSocket: false });
  c.relay.frame({ type: 'device-input', playerId: 'p1', seq: 1, input: input(1) });
  const sdk = await c.offer('sdk00001'); sdk.probe(); sdk.activate(); sdk.input(1, 0);
  assert.equal(sdk.pc.closed, false);
  assert.equal(c.seat.route, 'p2p');
  assert.equal(c.seat.input.buttons[0], 0);
});

test('a rejected handoff reoffer cannot unlock legacy JSON promotion', async t => {
  const c = await fixture(t);
  const native = await c.offer('native01', 'p2p', []);
  c.relay.frame({ type: 'signal', playerId: 'p1', link: 'native01', data: {
    description: { type: 'offer', sdp: 'incompatible' }, extensions: ['path-handoff'],
  } });
  c.relay.frame({ type: 'device-input', playerId: 'p1', seq: 1, input: input(1) });
  assert.equal(native.pc.closed, true);
  native.input(2, 0);
  assert.equal(c.seat.input.buttons[0], 1);
});

test('a pending SDK candidate keeps native legacy JSON protected until promotion', async t => {
  const c = await fixture(t), native = await c.offer('native01', 'p2p', []);
  const sdk = await c.offer('sdk00001'); sdk.probe();
  c.relay.frame({ type: 'device-input', playerId: 'p1', seq: 1, input: input(1) });
  assert.equal(native.pc.closed, true, 'independent native JSON must retire its native peer');
  assert.equal(sdk.pc.closed, false, 'the negotiated candidate can still order the socket stream');
  sdk.activate(); sdk.input(2, 0);
  assert.equal(c.seat.input.buttons[0], 0);
  assert.equal(c.seat.route, 'p2p');
});

test('same-route SDK promotion publishes a route that native identity had masked', async t => {
  const c = await fixture(t, { seedSocket: false });
  await c.offer('native01', 'p2p', []);
  assert.equal(c.seat.route, 'relay');
  const sdk = await c.offer('sdk00001'); sdk.probe(); sdk.activate();
  assert.equal(c.seat.route, 'p2p', 'a same-route promotion must reveal the negotiated path immediately');
  sdk.input(0, 1);
  assert.equal(c.seat.input.buttons[0], 1);
});

test('stop output falls back from a refused peer and retains refusal from both paths', async t => {
  const c = await fixture(t), peer = await c.offer('native01', 'p2p', []);
  peer.pc.channels.control.bufferedAmount = OUTPUT_BUFFER_BYTES + OUTPUT_RESERVE_BYTES;
  assert.equal(c.remote.feedback('SYNC:p1', { mode: 'stop', channel: 'vibration' }), true);
  assert.ok(c.commands.some(f => f.command === 'feedback' && f.payload.mode === 'stop' && f.payload.channel === 'vibration'));
  c.relay.bufferedAmount = OUTPUT_BUFFER_BYTES + OUTPUT_RESERVE_BYTES;
  assert.equal(c.remote.feedback('SYNC:p1', { mode: 'stop', channel: 'vibration' }), false);
});

test('the adapter uses the public SDK host extension surface', async () => {
  const source = await fs.readFile(new URL('../runtime/remote.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\.(?:pendingLinks|activationTimer|tracks|clocks|jsonSequences)\b/);
  assert.doesNotMatch(source, /\b(?:r|room)\.links\b|\.session\.emit\s*=|\.control\.onmessage\s*=/);
  assert.match(source, /r\.on\("active-link"/);
  assert.match(source, /room\.stopFeedback\(/);
});
