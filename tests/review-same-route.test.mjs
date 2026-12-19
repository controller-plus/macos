import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, input, settle } from './review-sync-fixture.mjs';

for (const route of ['p2p', 'lan']) {
  test(`regression: SDK replacement of native ordered input on ${route} accepts socket fallback release`, async t => {
    const c = await fixture(t);
    const native = await c.offer('native01', 'p2p', ['peer-drain']);
    c.event('peer-buttons', { epoch: 'native-epoch', revision: 0, buttons: [], begin: true });
    native.control({ type: 'event', event: 'peer-buttons', payload: { epoch: 'native-epoch', revision: 1,
      buttons: [{ revision: 1, buttons: input(1).buttons }] } });
    const sdk = await c.offer('sdk00001', route); sdk.probe(); sdk.activate(); sdk.input(2, 1);
    assert.equal(c.seat.input.buttons[0], 1);
    c.event('sdk-path-return', { link: 'sdk00001' });
    c.socket(3, 0, true);
    assert.equal(c.seat.input.buttons[0], 0, 'the retired native epoch cannot own SDK socket fallback');
  });
}

test('regression: a pending seamless peer-drain epoch cannot replace the active native epoch', async t => {
  const c = await fixture(t);
  const native = await c.offer('native01', 'p2p', ['peer-drain']);
  c.event('peer-buttons', { epoch: 'native-epoch', revision: 0, buttons: [], begin: true });
  native.control({ type: 'event', event: 'peer-buttons', payload: { epoch: 'native-epoch', revision: 1,
    buttons: [{ revision: 1, buttons: input(1).buttons }] } });
  // This valid offer negotiates both independent extensions and a new button epoch.
  c.relay.frame({ type: 'signal', playerId: 'p1', link: 'hybrid01', data: {
    description: { type: 'offer', sdp: 'fixture-offer' }, extensions: ['path-handoff', 'peer-drain'],
    peerDrain: { epoch: 'new-epoch' },
  } });
  assert.equal(native.pc.closed, false, 'a pending seamless offer keeps its active peer');
  native.control({ type: 'event', event: 'peer-buttons', payload: { epoch: 'native-epoch', revision: 2,
    buttons: [{ revision: 2, buttons: input(0).buttons }] } });
  assert.equal(c.seat.input.buttons[0], 0, 'the active peer must still deliver its release before candidate promotion');
});

test('a hybrid candidate moves its epoch exactly at same-route promotion', async t => {
  const c = await fixture(t);
  const native = await c.offer('native01', 'p2p', ['peer-drain']);
  c.event('peer-buttons', { epoch: 'native-epoch', revision: 0, buttons: [], begin: true });
  native.control({ type: 'event', event: 'peer-buttons', payload: { epoch: 'native-epoch', revision: 1,
    buttons: [{ revision: 1, buttons: input(1).buttons }] } });
  c.relay.frame({ type: 'signal', playerId: 'p1', link: 'hybrid01', data: {
    description: { type: 'offer', sdp: 'fixture-offer' }, extensions: ['path-handoff', 'peer-drain'],
    peerDrain: { epoch: 'new-epoch' },
  } });
  await settle();
  const pc = c.pcs.at(-1), control = frame => pc.channels.control.onmessage({ data: JSON.stringify(frame) });
  pc.oniceconnectionstatechange();
  assert.equal(c.remote.peerDrain('SYNC:p1').epoch, 'native-epoch');
  c.event('peer-buttons', { epoch: 'new-epoch', revision: 0, buttons: [], begin: true });
  assert.equal(c.remote.peerDrain('SYNC:p1').epoch, 'native-epoch', 'pending begin cannot take the live epoch');
  control({ type: 'path-probe' });
  c.event('sdk-path-drain', { link: 'hybrid01' });
  control({ type: 'path-active' });
  assert.equal(native.pc.closed, true);
  assert.equal(c.remote.peerDrain('SYNC:p1').epoch, 'new-epoch');
  c.event('peer-buttons', { epoch: 'new-epoch', revision: 0, buttons: [], begin: true });
  control({ type: 'event', event: 'peer-buttons', payload: { epoch: 'new-epoch', revision: 1,
    buttons: [{ revision: 1, buttons: input(0).buttons }] } });
  assert.equal(c.seat.input.buttons[0], 0);
});
