import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './review-sync-fixture.mjs';

for (const path of ['socket', 'native-peer', 'sdk-peer']) {
  test(`regression: native motor stop reaches the phone over ${path}`, async t => {
    const c = await fixture(t);
    let peer;
    if (path !== 'socket') {
      peer = await c.offer('first001', 'p2p', path === 'native-peer' ? [] : ['path-handoff']);
      if (path === 'sdk-peer') { peer.probe(); peer.activate(); }
      peer.input(2, 1);
    } else c.socket(2, 1);
    c.app.helperMessage({ type: 'rumble', player: c.seat.slot, low: .6, high: .3 });
    const frames = () => peer ? peer.pc.channels.control.sent.filter(x => typeof x === 'string').map(x => JSON.parse(x))
      : c.commands.filter(x => x.command === 'feedback').map(x => x.payload);
    assert.ok(frames().some(x => x.mode === 'rumble'), 'nonzero motor output was accepted');
    const at = frames().length;
    c.app.helperMessage({ type: 'rumble', player: c.seat.slot, low: 0, high: 0 });
    assert.ok(frames().slice(at).some(x => x.mode === 'stop' && x.channel === 'vibration'),
      'zero motors must stop the current vibration immediately');
  });
}
