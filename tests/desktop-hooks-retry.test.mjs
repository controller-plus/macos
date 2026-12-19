import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './review-sync-fixture.mjs';
import { OUTPUT_BUFFER_BYTES, OUTPUT_RESERVE_BYTES } from '../runtime/sdk/src/output.mjs';

const blocked = OUTPUT_BUFFER_BYTES + OUTPUT_RESERVE_BYTES;
const feedback = c => c.commands.filter(frame => frame.command === 'feedback').map(frame => frame.payload);
const motor = (c, low) => c.app.helperMessage({ type: 'rumble', player: c.seat.slot, low, high: low / 2 });

test('refused stops survive repeated retries and stop retrying after acceptance', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const c = await fixture(t);
  c.socket(2, 1); motor(c, .6);
  c.relay.bufferedAmount = blocked;
  motor(c, 0);
  t.mock.timers.tick(375);
  assert.equal(feedback(c).some(frame => frame.mode === 'stop'), false);
  c.relay.bufferedAmount = 0;
  t.mock.timers.tick(125);
  assert.equal(feedback(c).filter(frame => frame.mode === 'stop').length, 1);
  t.mock.timers.tick(375);
  assert.equal(feedback(c).filter(frame => frame.mode === 'stop').length, 1);
});

test('a stop refused during incarnation retirement still reaches the next available transport', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const c = await fixture(t);
  c.socket(2, 1); motor(c, .6);
  c.relay.bufferedAmount = blocked;
  c.roster(true, 2);
  assert.equal(c.seat.rumble, undefined);
  assert.equal(feedback(c).some(frame => frame.mode === 'stop'), false);
  c.relay.bufferedAmount = 0;
  t.mock.timers.tick(125);
  assert.ok(feedback(c).some(frame => frame.mode === 'stop' && frame.channel === 'vibration'));
});

for (const reconnect of [false, true]) test(`accepted new motors supersede a refused stop${reconnect ? ' across a facade replacement' : ''}`, async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const c = await fixture(t);
  c.socket(2, 1); motor(c, .6);
  c.relay.bufferedAmount = blocked;
  motor(c, 0);
  if (reconnect) { c.roster(true, 2); c.socket(1, 1); }
  c.relay.bufferedAmount = 0;
  motor(c, .8);
  const at = feedback(c).length;
  t.mock.timers.tick(125);
  assert.equal(feedback(c).slice(at).some(frame => frame.mode === 'stop'), false);
  assert.ok(feedback(c).slice(at).some(frame => frame.mode === 'rumble' && frame.low === .8));
});
