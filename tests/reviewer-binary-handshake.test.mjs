import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './review-sync-fixture.mjs';
for(const binary of [false,true])test(`hybrid native JSON ${binary?'bytes':'text'} forwards the pending SDK handshake`,async t=>{
  const c=await fixture(t),candidate=await c.offer('hybrid01','lan',['path-handoff','peer-drain']);
  const control=frame=>candidate.pc.channels.control.onmessage({data:binary?Buffer.from(JSON.stringify(frame)):JSON.stringify(frame)});
  control({type:'path-probe'});
  c.event('sdk-path-drain',{link:'hybrid01'});
  control({type:'path-active'});
  assert.equal(c.seat.route,'lan','the native binary-JSON extension must forward SDK control while the link is pending');
});

test('pending native JSON bytes cannot deliver input or a native handoff event', async t => {
  const c = await fixture(t), candidate = await c.offer('hybrid01', 'lan', ['path-handoff', 'peer-drain']);
  c.socket(2, 1);
  const at = c.delivered.length;
  const control = frame => candidate.pc.channels.control.onmessage({ data: Buffer.from(JSON.stringify(frame)) });
  control({ type: 'event', event: 'peer-buttons', payload: {
    epoch: 'native-epoch', revision: 1, buttons: [{ revision: 1, buttons: Array(16).fill(0) }],
  } });
  control({ type: 'event', event: 'handoff-end', payload: { token: 'pending', seq: 2 } });
  candidate.input(3, 0);
  assert.equal(c.seat.input.buttons[0], 1);
  assert.deepEqual(c.delivered.slice(at), []);
  assert.equal(c.seat.route, 'relay');
  c.relay.frame({ type: 'signal', playerId: 'p1', link: 'hybrid01', data: { bye: true } });
  control({ type: 'path-probe' });
  c.event('sdk-path-drain', { link: 'hybrid01' });
  control({ type: 'path-active' });
  assert.equal(c.seat.route, 'relay', 'retired JSON-byte handshakes cannot regain ownership');
});
