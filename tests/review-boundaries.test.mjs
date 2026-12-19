import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { fixture, input, settle } from './review-sync-fixture.mjs';
import { encodeInput } from '../runtime/sdk/src/wire.mjs';
import { OUTPUT_BUFFER_BYTES } from '../runtime/sdk/src/output.mjs';

class DirectSocket extends EventEmitter {
  readyState = 1; secure = true; local = true; frames = [];
  send(raw) { this.frames.push(JSON.parse(raw)); }
  packet(raw) { this.emit('message', typeof raw === 'string' ? raw : Buffer.from(raw), typeof raw !== 'string'); }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.emit('close'); }
  terminate() { this.close(); }
}
function direct(c, features = ['relay-drain']) {
  const ws = new DirectSocket();
  c.server.emit('connection', ws);
  ws.packet(JSON.stringify({ v: 1, type: 'hello', role: 'player', pairing: c.pairing, wire: 1, features }));
  return { ws, token: ws.frames.find(f => f.type === 'welcome').handoffDrain };
}
const compress = values => values.filter((v, i) => !i || v !== values[i - 1]);

for (const finish of ['commit', 'cancel']) for (const order of ['SDK-first', 'direct-first']) {
  test(`boundary: seamless candidate during direct upgrade (${finish}, ${order})`, async t => {
    const c = await fixture(t);
    const first = await c.offer('first001'); first.probe(); first.activate(); first.input(2, 1);
    const d = direct(c), seatId = c.seat.id, at = c.delivered.length;
    const next = await c.offer('second01', 'lan'); next.probe();
    d.ws.packet(encodeInput(input(1), 1));
    first.input(3, 1);
    assert.equal(c.seat.input.buttons[0], 1);
    if (order === 'SDK-first') next.activate();
    if (finish === 'commit') {
      c.event('handoff-end', { token: d.token, seq: 3 });
      assert.equal(c.seat.ws, d.ws); assert.equal(c.seat.handoff, undefined);
      d.ws.packet(encodeInput(input(0), 2));
    } else {
      d.ws.close();
      assert.equal(c.seat.ws.remote, true);
      if (order === 'SDK-first') next.input(4, 0); else first.input(4, 0);
    }
    if (order === 'direct-first') next.activate();
    next.input(5, 1);
    if (finish === 'commit') assert.equal(c.seat.input.buttons[0], 0, 'closed remote cannot overwrite direct input');
    assert.equal(c.app.seats.size, 1); assert.equal(c.seat.id, seatId);
    assert.equal(c.delivered.slice(at).includes(0), true);
    assert.deepEqual(compress(c.delivered.slice(at)).slice(0, 2), [1, 0], 'hold survives until the actual release');
  });
}

for (const disconnected of [false, true]) test(`boundary: kept-seat incarnation replaces SDK and direct candidates (${disconnected ? 'with' : 'without'} disconnect)`, async t => {
  const c = await fixture(t);
  const old = await c.offer('first001'); old.probe(); old.activate(); old.input(2, 1);
  const next = await c.offer('second01', 'lan'); next.probe();
  const d = direct(c), seatId = c.seat.id;
  d.ws.packet(encodeInput(input(1), 1));
  if (disconnected) c.roster(false, 1, 99999);
  c.roster(true, 2);
  assert.equal(c.seat.handoff, undefined); assert.equal(d.ws.readyState, 3);
  assert.equal(old.pc.closed, true); assert.equal(next.pc.closed, true);
  old.input(3, 1); next.activate(); next.input(4, 1);
  c.event('handoff-end', { token: d.token, seq: 4 });
  assert.equal(c.seat.input.buttons[0], 0, 'retired callbacks cannot resurrect the hold');
  c.socket(1, 1); c.socket(2, 0);
  assert.equal(c.seat.input.buttons[0], 0); assert.equal(c.seat.id, seatId);
  const fresh = await c.offer('third001'); fresh.probe(); fresh.activate(); fresh.input(3, 1); fresh.input(4, 0);
  assert.deepEqual(c.delivered.slice(-2), [1, 0]);
});

test('boundary: refused path-drained response cannot activate early and retries before direct commitment', async t => {
  const c = await fixture(t);
  const first = await c.offer('first001'); first.probe(); first.activate(); first.input(2, 1);
  const d = direct(c); d.ws.packet(encodeInput(input(1), 1));
  const next = await c.offer('second01', 'lan'); next.probe();
  next.pc.channels.control.bufferedAmount = OUTPUT_BUFFER_BYTES;
  next.activate(); next.input(3, 0);
  assert.equal(first.pc.closed, false); assert.equal(c.seat.input.buttons[0], 1);
  next.pc.channels.control.bufferedAmount = 0;
  await new Promise(resolve => setTimeout(resolve, 70));
  next.control({ type: 'path-active' });
  assert.equal(first.pc.closed, true);
  next.input(3, 1);
  c.event('handoff-end', { token: d.token, seq: 3 });
  assert.equal(c.seat.ws, d.ws); assert.equal(c.seat.handoff, undefined);
  d.ws.packet(encodeInput(input(0), 2)); assert.equal(c.seat.input.buttons[0], 0);
});

test('boundary: Wi-Fi to cellular and back retains a held button and one seat', async t => {
  const c = await fixture(t);
  const wifi = await c.offer('wifi0001', 'lan'); wifi.probe(); wifi.activate(); wifi.input(2, 1);
  const seatId = c.seat.id, at = c.delivered.length;
  const cellular = await c.offer('cell0001', 'p2p'); cellular.probe(); wifi.input(3, 1); cellular.activate(); cellular.input(4, 1);
  cellular.control({ type: 'connection-info', connection: { route: 'peer', network: 'cellular', pingMs: 90 } });
  c.event('sdk-path-return', { link: 'cell0001' }); c.socket(5, 1, true);
  const back = await c.offer('wifi0002', 'lan'); back.probe(); back.activate(); back.input(6, 1);
  back.control({ type: 'connection-info', connection: { route: 'local', network: 'wifi', pingMs: 10 } });
  assert.equal(c.delivered.slice(at).includes(0), false);
  assert.equal(c.seat.id, seatId); assert.equal(c.app.seats.size, 1);
  back.input(7, 0); assert.equal(c.delivered.at(-1), 0);
  assert.equal(c.joins.length, 1); assert.equal(c.leaves.length, 0);
});

test('boundary: a negotiated candidate must not reset the active native epoch before promotion', async t => {
  const c = await fixture(t);
  const native = await c.offer('native01', 'p2p', ['peer-drain']);
  c.event('peer-buttons', { epoch: 'native-epoch', revision: 0, buttons: [], begin: true });
  const edge = { epoch: 'native-epoch', revision: 1, buttons: [{ revision: 1, buttons: input(1).buttons }] };
  native.control({ type: 'event', event: 'peer-buttons', payload: edge });
  assert.equal(c.seat.input.buttons[0], 1);
  const d = direct(c, ['relay-drain', 'peer-drain']);
  const next = await c.offer('second01', 'lan'); next.probe();
  const release = { epoch: 'native-epoch', revision: 2, buttons: [{ revision: 2, buttons: input(0).buttons }] };
  native.control({ type: 'event', event: 'peer-buttons', payload: release });
  assert.equal(c.seat.input.buttons[0], 0, 'active native stream retains its ordered button authority');
  d.ws.close();
  next.activate(); next.input(3, 1); next.input(4, 0);
  assert.deepEqual(c.delivered.slice(-2), [1, 0]);
});
