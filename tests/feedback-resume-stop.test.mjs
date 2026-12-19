import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './review-sync-fixture.mjs';
import { OUTPUT_BUFFER_BYTES, OUTPUT_RESERVE_BYTES } from '../runtime/sdk/src/output.mjs';

for (const path of ['socket','sdk-peer']) test(`a refused ${path} motor stop survives a kept-seat disconnect and resume`, async t => {
  t.mock.timers.enable({apis:['setInterval','setTimeout']});
  const c=await fixture(t);
  let peer;
  if(path==='sdk-peer') {
    peer=await c.offer('first001');peer.probe();peer.activate();peer.input(2,1);
  } else c.socket(2,1);
  c.app.helperMessage({type:'rumble',player:c.seat.slot,low:.6,high:.3});
  const feedback=(relayAt=0,peerAt=0)=>[
    ...c.commands.slice(relayAt).filter(f=>f.command==='feedback').map(f=>f.payload),
    ...(peer?.pc.channels.control.sent.slice(peerAt).filter(f=>typeof f==='string').map(f=>JSON.parse(f))||[]),
  ];
  assert.ok(feedback().some(f=>f.mode==='rumble'),'the phone accepted nonzero motors');
  // The stop can move from peer to relay. Each transport has its own cursor;
  // concatenating both histories does not preserve arrival order across them.
  const relayAt=c.commands.length,peerAt=peer?.pc.channels.control.sent.length??0;
  c.relay.bufferedAmount=OUTPUT_BUFFER_BYTES+OUTPUT_RESERVE_BYTES;
  if(peer)peer.pc.channels.control.bufferedAmount=OUTPUT_BUFFER_BYTES+OUTPUT_RESERVE_BYTES;
  c.app.helperMessage({type:'rumble',player:c.seat.slot,low:0,high:0});
  assert.equal(feedback(relayAt,peerAt).some(f=>f.mode==='stop'),false);
  c.roster(false,1,99999);
  c.roster(true,2);
  c.relay.bufferedAmount=0;
  t.mock.timers.tick(125);
  assert.ok(feedback(relayAt,peerAt).some(f=>f.mode==='stop'&&f.channel==='vibration'),
    'the final zero-motor state should be retried on the resumed seat within the old effect duration');
});

test('offline retries keep a refused stop until the resumed transport accepts it', async t => {
  t.mock.timers.enable({apis:['setInterval','setTimeout']});
  const c=await fixture(t);
  c.socket(2,1);
  c.app.helperMessage({type:'rumble',player:c.seat.slot,low:.6,high:.3});
  c.relay.bufferedAmount=OUTPUT_BUFFER_BYTES+OUTPUT_RESERVE_BYTES;
  c.app.helperMessage({type:'rumble',player:c.seat.slot,low:0,high:0});
  c.roster(false,1,99999);
  t.mock.timers.tick(375);
  c.roster(true,2);
  t.mock.timers.tick(250);
  assert.equal(c.commands.some(f=>f.command==='feedback'&&f.payload.mode==='stop'),false);
  c.relay.bufferedAmount=0;
  t.mock.timers.tick(125);
  const stops=()=>c.commands.filter(f=>f.command==='feedback'&&f.payload.mode==='stop');
  assert.equal(stops().length,1);
  t.mock.timers.tick(375);
  assert.equal(stops().length,1,'an accepted stop is not replayed');
});

test('accepted new motors after a kept-seat resume supersede the old refused stop', async t => {
  t.mock.timers.enable({apis:['setInterval','setTimeout']});
  const c=await fixture(t);
  c.socket(2,1);
  c.app.helperMessage({type:'rumble',player:c.seat.slot,low:.6,high:.3});
  c.relay.bufferedAmount=OUTPUT_BUFFER_BYTES+OUTPUT_RESERVE_BYTES;
  c.app.helperMessage({type:'rumble',player:c.seat.slot,low:0,high:0});
  c.roster(false,1,99999);c.roster(true,2);c.socket(1,1);
  c.relay.bufferedAmount=0;
  c.app.helperMessage({type:'rumble',player:c.seat.slot,low:.8,high:.4});
  const at=c.commands.length;
  t.mock.timers.tick(125);
  assert.equal(c.commands.slice(at).some(f=>f.command==='feedback'&&f.payload.mode==='stop'),false);
  assert.ok(c.commands.slice(at).some(f=>f.command==='feedback'&&f.payload.mode==='rumble'&&f.payload.low===.8));
});
