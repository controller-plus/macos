// The helper answers every "release" with a reset of its own, after the requests sent before it
// and before the ones sent after it. The bridge sends a release only while nothing is held, so a
// key pressed while that answer is on its way was pressed after the helper's reset and is still
// down: the answer must not make the bridge forget it (a key left down on the computer) or drop
// the phone's press. Found with the real helper under load on 11 November 2026.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {setup, until, pause} from './support/desktop-review-fixture.mjs';
import {ALLOWED_KEYS} from '../runtime/web/preset-model.mjs';

function heldBack() {
  const wire = [];
  return {wire, startHelper:true, helper:'/fixture/record-only', spawnHelper() {
    const p = new EventEmitter(); p.stdin = new PassThrough(); p.stdout = new PassThrough(); p.stderr = new PassThrough(); p.exitCode = null;
    p.kill = () => { if (p.exitCode !== null) return; p.exitCode = 0; p.emit('exit', 0); }; p.stdin.on('finish', p.kill);
    p.stdin.on('data', raw => String(raw).trim().split('\n').filter(Boolean).forEach(line => wire.push(JSON.parse(line))));
    return p;
  }};
}
// What the helper holds, replaying the bridge's requests in order as the helper does: a release
// lets go of everything held at that point.
function helperHolds(wire) {
  const held = new Set();
  for (const f of wire) {
    if (f.type === 'system' && f.action === 'release') held.clear();
    if (f.type === 'system' && f.action === 'key') { if (f.down) held.add(f.key); else held.delete(f.key); }
  }
  return held;
}

test('a release answered while a phone presses a key leaves nothing held and loses no press', async t => {
  for (const order of ['press reaches the bridge before the answer', 'answer reaches the bridge before the press'])
    await t.test(order, async t => {
      const helper = heldBack(), c = await setup(t, {ask:false, helperOptions:helper});
      c.app.helperMessage({type:'capabilities', os:'macOS', gamepadEntitled:false, gamepadAvailable:false, systemAvailable:true, supportedKeys:ALLOWED_KEYS});
      c.app.helperMessage({type:'system-permission', enabled:true});
      const p = await c.phone({name:'Echo phone'});
      // Space on A; the owner's choice at the computer approves the keys.
      assert.equal((await c.api({action:'studio-select', playerId:p.id, mode:'gamepad', id:'arrows'})).status, 200);
      p.input([0]); await until(() => helper.wire.some(f => f.key === 'Space' && f.down), 'Space goes down'); p.input([]);
      await until(() => helper.wire.some(f => f.key === 'Space' && f.down === false), 'Space comes up');
      // A new choice for the phone, with nothing held: the bridge asks the helper to release.
      let mark = helper.wire.length;
      assert.equal((await c.api({action:'studio-select', playerId:p.id, mode:'gamepad', id:'retro'})).status, 200);
      await until(() => helper.wire.slice(mark).some(f => f.type === 'system' && f.action === 'release'), 'a release is sent');
      const answer = () => c.app.helperMessage({type:'system-reset', enabled:true, reason:'release'});
      // Retro: A presses Z. The helper's answer to the release is still on its way.
      mark = helper.wire.length;
      if (order.startsWith('answer')) { answer(); await pause(20); }
      p.input([0]);
      await until(() => helper.wire.slice(mark).some(f => f.key === 'KeyZ' && f.down), 'the press reaches the helper');
      if (order.startsWith('press')) { answer(); await pause(20); }
      assert.deepEqual([...helperHolds(helper.wire)], ['KeyZ'], 'the helper holds Z');
      // Letting go must reach the helper: nothing stays down on the computer.
      p.input([]); await until(() => helper.wire.slice(mark).some(f => f.key === 'KeyZ' && f.down === false), 'Z comes up');
      assert.deepEqual([...helperHolds(helper.wire)], [], 'nothing is left held');
      // And the next press works at once.
      mark = helper.wire.length; p.input([0]); await until(() => helper.wire.slice(mark).some(f => f.key === 'KeyZ' && f.down), 'the next press');
      p.input([]); await until(() => helper.wire.slice(mark).some(f => f.key === 'KeyZ' && f.down === false), 'and its release');
    });
});

// Found by the independent review of this change: the release a leaving phone sends also ends
// another phone's trackpad scroll on the helper (it posts "cancelled"), while that phone keeps
// scrolling. No helper-wide release is sent while another phone scrolls or glides.
test('a phone leaving while another phone scrolls on its trackpad does not cut that scroll short', async () => {
  const {EventEmitter: Emitter} = await import('node:events'), {createCompanion} = await import('../runtime/bridge.mjs');
  let now = 10000, server;
  class SocketServer extends Emitter { constructor() { super(); server = this; } close(done) { done(); } }
  class Socket extends Emitter { secure = true; readyState = 1; bufferedAmount = 0; frames = []; send(raw) { this.frames.push(JSON.parse(raw)); } close() { this.readyState = 3; this.emit('close'); } terminate() { this.close(); } }
  const events = [], app = createCompanion({port:48977, host:'127.0.0.1', startHelper:false, asset:async () => Buffer.from('x'), WebSocketServerImpl:SocketServer, clock:() => now, platform:'darwin', onEvent:e => events.push(e)});
  try {
    app.helperMessage({type:'capabilities', pointerMode:'position', trackpadFeel:{trackingSpeed:.875, naturalScroll:false}});
    app.helperMessage({type:'system-permission', enabled:true});
    const token = new URLSearchParams(new URL(app.qrLink()).hash.slice(1)).get('token');
    const join = name => { const ws = new Socket(); server.emit('connection', ws); ws.emit('message', JSON.stringify({v:1, type:'hello', role:'player', room:app.room, token, name}), false); return [ws, [...app.seats.values()].find(s => s.name === name)]; };
    const event = (ws, name, payload) => ws.emit('message', JSON.stringify({v:1, type:'event', event:name, payload}), false);
    const scrolls = from => events.slice(from).filter(e => e.action === 'scroll').map(e => e.scrollPhase + '/' + e.momentumPhase);
    const [trackpad, scroller] = join('Trackpad phone'); scroller.controller = {kind:'trackpad'};
    const [keys, presser] = join('Keys phone'); presser.gameKeysAllowed = true;
    keys.emit('message', JSON.stringify({v:1, type:'input', seq:1, axes:[0, 0, 0, 0], buttons:Array(16).fill(0)}), false);
    // Two fingers scrolling: began, then changed.
    event(trackpad, 'trackpad-touch', {fingers:2}); for (let i = 0; i < 3; i++) { now += 16; event(trackpad, 'scroll', {dx:0, dy:8}); }
    assert.deepEqual(scrolls(0), ['1/0', '2/0', '2/0']);
    // The keys phone leaves mid-scroll: no release reaches the helper, so the scroll goes on.
    let mark = events.length; keys.close();
    assert.equal(events.slice(mark).some(e => e.type === 'system' && e.action === 'release'), false, 'no helper-wide release while another phone scrolls');
    mark = events.length; now += 16; event(trackpad, 'scroll', {dx:0, dy:8}); assert.deepEqual(scrolls(mark), ['2/0'], 'the same scroll continues');
    void presser;
  } finally { await app.close(); }
});
