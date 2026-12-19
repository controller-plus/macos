import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './review-sync-fixture.mjs';
import { OUTPUT_BUFFER_BYTES, OUTPUT_RESERVE_BYTES } from '../runtime/sdk/src/output.mjs';

for (const path of ['socket', 'native-peer', 'sdk-peer']) {
  test(`refused motor stop must retry after ${path} drains`, async t => {
    t.mock.timers.enable({apis:['setInterval','setTimeout']});
    const c = await fixture(t);
    let peer;
    if (path === 'socket') c.socket(2,1);
    else {
      peer = await c.offer('first001','p2p',path === 'native-peer' ? [] : ['path-handoff']);
      if (path === 'sdk-peer') { peer.probe(); peer.activate(); }
      peer.input(2,1);
    }
    const frames = () => [
      ...c.commands.filter(f=>f.command==='feedback').map(f=>f.payload),
      ...(peer?.pc.channels.control.sent.filter(f=>typeof f==='string').map(f=>JSON.parse(f)) || []),
    ];
    c.app.helperMessage({type:'rumble',player:c.seat.slot,low:.6,high:.3});
    assert.ok(frames().some(f=>f.mode==='rumble'),'nonzero motors were accepted');
    const at=frames().length;
    c.relay.bufferedAmount=OUTPUT_BUFFER_BYTES+OUTPUT_RESERVE_BYTES;
    if(peer) peer.pc.channels.control.bufferedAmount=OUTPUT_BUFFER_BYTES+OUTPUT_RESERVE_BYTES;
    c.app.helperMessage({type:'rumble',player:c.seat.slot,low:0,high:0});
    assert.equal(frames().slice(at).some(f=>f.mode==='stop'),false,'all available paths really refused the stop');
    c.relay.bufferedAmount=0;
    if(peer) peer.pc.channels.control.bufferedAmount=0;
    // Drain well before the accepted 250ms vibration ends. Let both the SDK
    // retry cadence and the bridge's 125ms output cadence run.
    t.mock.timers.tick(150);
    assert.ok(frames().slice(at).some(f=>f.mode==='stop'&&f.channel==='vibration'),
      'the final zero-motor state must survive a refused send and reach a drained transport');
  });
}
