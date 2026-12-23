import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createCompanion } from '../runtime/bridge.mjs';

function fixture(t, capabilities = {}, platform = 'darwin') {
  let now = 10000, server;
  class SocketServer extends EventEmitter { constructor() { super(); server = this; } close(done) { done(); } }
  class Socket extends EventEmitter {
    secure = true; readyState = 1; bufferedAmount = 0; frames = [];
    send(raw) { this.frames.push(JSON.parse(raw)); }
    close() { this.readyState = 3; this.emit('close'); }
    terminate() { this.close(); }
  }
  const events = [], app = createCompanion({ port: 49490, host: '127.0.0.1', startHelper: false,
    asset: async () => Buffer.from('fixture'), WebSocketServerImpl: SocketServer, clock: () => now,
    platform, onEvent: e => events.push(e) });
  t.after(() => app.close());
  app.helperMessage({ type: 'capabilities', pointerMode: 'position', trackpadFeel: { trackingSpeed: 0.875, naturalScroll: false }, ...capabilities });
  app.helperMessage({ type: 'system-permission', enabled: true });
  const ws = new Socket(); server.emit('connection', ws);
  const token = new URLSearchParams(new URL(app.qrLink()).hash.slice(1)).get('token');
  ws.emit('message', JSON.stringify({ v: 1, type: 'hello', role: 'player', room: app.room, token, name: 'Trackpad test' }), false);
  const seat = [...app.seats.values()][0]; assert(seat); seat.controller = { kind: 'trackpad' };
  events.length = 0;
  return { app, ws, seat, events, advance(ms) { now += ms; },
    event(event, payload) { ws.emit('message', JSON.stringify({ v: 1, type: 'event', event, payload }), false); } };
}

test('bridge accelerates position-posting helpers, updates settings, and leaves relative helpers alone', async t => {
  const c = fixture(t);
  c.event('pointer', { dx: 17, dy: 0 });
  const first = c.events.find(e => e.action === 'move');
  assert(first?.trackpad); assert.notEqual(first.x, 17);
  c.app.helperMessage({ type: 'capabilities', pointerMode: 'position', trackpadFeel: { trackingSpeed: 0 } });
  c.advance(200); c.event('pointer', { dx: 17, dy: 0 });
  assert(c.events.filter(e => e.action === 'move').at(-1).x < first.x);
  c.app.helperMessage({ type: 'capabilities', pointerMode: 'relative' });
  c.event('pointer', { dx: 17, dy: -9 }); c.event('scroll', { dx: -4, dy: 8 });
  assert.deepEqual(c.events.filter(e => e.action === 'move').at(-1), { type: 'system', action: 'move', x: 17, y: -9 });
  assert.deepEqual(c.events.filter(e => e.action === 'scroll').at(-1), { type: 'system', action: 'scroll', x: -4, y: 8 });
});

// The phone sends parts of a point when a finger moves slowly, and finger points x 1.7 / 3 for a
// swipe with two fingers. Windows and Linux move and scroll in whole steps, so nothing may get lost.
for (const [platform, system] of [['win32', 'Windows'], ['linux', 'Linux']]) test(system + ': a slow finger moves the pointer all the way, and a swipe scrolls by its length', t => {
  const c = fixture(t, { os: system, pointerMode: 'relative' }, platform);
  const sent = action => c.events.filter(e => e.action === action), sum = (action, field) => sent(action).reduce((n, e) => n + e[field], 0);
  for (let i = 0; i < 120; i++) c.event('pointer', { dx: 0.425, dy: -0.425 });
  assert(sent('move').every(e => Number.isInteger(e.x) && Number.isInteger(e.y) && (e.x || e.y)), 'whole steps only');
  assert(Math.abs(sum('move', 'x') - 51) <= 1 && Math.abs(sum('move', 'y') + 51) <= 1, `moved ${sum('move', 'x')}, ${sum('move', 'y')}`);
  c.events.length = 0;
  for (let i = 0; i < 25; i++) c.event('scroll', { dx: 0, dy: 8 * 1.7 / 3 });
  const notches = sum('scroll', 'y');
  assert(Math.abs(notches - 5) <= (platform === 'linux' ? 1 : 0.02), `200 points of finger travel turned the wheel by ${notches} notches`);
  assert(sent('scroll').every(e => e.x === 0 && (platform === 'linux' ? Number.isInteger(e.y) : Number.isInteger(Math.round(e.y * 120 * 1e6) / 1e6))), 'steps the system knows');
  c.events.length = 0;
  for (let i = 0; i < 25; i++) c.event('scroll', { dx: 8 * 1.7 / 3, dy: 0 });
  assert(sum('scroll', 'x') < -3.9 && sum('scroll', 'y') === 0, 'the page follows a finger to the right: a wheel turned left');
});

test('bridge phases scroll and stops momentum on movement, clicks, revocation and reset', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const c = fixture(t);
  const flick = () => { for (let i = 0; i < 6; i++) { c.advance(16); c.event('scroll', { dx: 0, dy: 8 }); } c.advance(85); t.mock.timers.tick(16); };
  flick();
  assert(c.events.some(e => e.action === 'scroll' && e.momentumPhase === 1));
  c.event('pointer', { dx: 1, dy: 0 });
  assert.equal(c.events.filter(e => e.action === 'scroll').at(-1).momentumPhase, 3);
  flick(); c.event('click', { button: 0, down: true });
  assert.equal(c.events.filter(e => e.action === 'scroll').at(-1).momentumPhase, 3);
  flick(); c.app.helperMessage({ type: 'system-permission', enabled: false });
  const after = c.events.length; c.advance(30); t.mock.timers.tick(16);
  assert(!c.events.slice(after).some(e => e.action === 'scroll' && e.y));
  c.app.helperMessage({ type: 'system-permission', enabled: true }); flick();
  c.app.helperMessage({ type: 'system-reset', reason: 'watchdog', enabled: true });
  const reset = c.events.length; c.advance(30); t.mock.timers.tick(16);
  assert(!c.events.slice(reset).some(e => e.action === 'scroll' && e.y));
});

test('bridge accepts bounded touch lifecycle only for the approved trackpad and cancels on disconnect', async t => {
  const c = fixture(t);
  c.event('trackpad-touch', { fingers: 2 });
  assert(!c.ws.frames.some(f => f.type === 'error'));
  for (let i = 0; i < 6; i++) { c.advance(16); c.event('scroll', { dx: 0, dy: 8 }); }
  c.event('trackpad-touch', { fingers: 0 });
  assert(c.events.some(e => e.momentumPhase === 1));
  c.event('trackpad-touch', { fingers: 1 });
  assert.equal(c.events.filter(e => e.action === 'scroll').at(-1).momentumPhase, 3);
  for (const fingers of [-1, 6, 1.5, '2']) c.event('trackpad-touch', { fingers });
  assert(c.ws.frames.some(f => f.code === 'invalid_action'));
  c.event('scroll', { dx: 1, dy: 3 }); c.ws.terminate();
  assert.equal(c.events.filter(e => e.action === 'scroll').at(-1).scrollPhase, 8);
});

test('explicit finger transitions discard stale pointer motion and reset its speed window', t => {
  const c = fixture(t);
  c.event('pointer', { dx: 200, dy: 0 });
  c.event('trackpad-touch', { fingers: 2 });
  const before = c.events.length;
  c.event('pointer', { dx: 30, dy: 0 });
  assert(!c.events.slice(before).some(e => e.action === 'move'));
  c.event('trackpad-touch', { fingers: 1 });
  c.advance(16); c.event('pointer', { dx: 3.4, dy: 0 });
  const last = c.events.slice(before).filter(e => e.action === 'move').at(-1);
  assert(last && last.x <= 3, 'one remaining finger does not inherit the previous flick gain');
  c.seat.controller = { kind: 'keyboard' };
  const rejected = c.ws.frames.length;
  const output=c.events.length;
  c.event('trackpad-touch', { fingers: 2 });
  assert(!c.ws.frames.slice(rejected).some(e => e.type === 'error'));
  assert.equal(c.events.length,output,'a retired screen cannot produce pointer output');
});

test('finite scroll inertia survives the input idle watchdog while physical holds still release', t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const c = fixture(t);
  c.event('click', { button: 0, down: true });
  for (let i = 0; i < 6; i++) { c.advance(16); c.event('scroll', { dx: 0, dy: 8 }); }
  c.advance(85); t.mock.timers.tick(16);
  for (let i = 0; i < 80; i++) { c.advance(16); t.mock.timers.tick(16); }
  assert(c.seat.trackpadFeel?.scroll.momentum, 'inertia must decay to rest, not be cut off at the one-second input timeout');
  assert(c.events.some(e => e.action === 'click' && !e.down), 'the physical mouse hold still expires');
  for (let i = 0; i < 90; i++) { c.advance(16); t.mock.timers.tick(16); }
  assert(!c.seat.trackpadFeel?.scroll.momentum);
});

test('explicit touch cancellation closes scrolling without inertia and releases a drag', t => {
  const c = fixture(t);
  c.event('trackpad-touch', { fingers: 2 });
  c.event('click', { button: 0, down: true });
  for (let i = 0; i < 6; i++) { c.advance(16); c.event('scroll', { dx: 0, dy: 8 }); }
  const before = c.events.length;
  c.event('trackpad-touch', { fingers: 0, cancelled: true });
  assert(c.events.slice(before).some(e => e.scrollPhase === 8));
  assert(!c.events.slice(before).some(e => e.momentumPhase === 1));
  assert(c.events.slice(before).some(e => e.action === 'click' && !e.down));
});

test('staggered finger lifts preserve the flick until the final contact ends', t => {
  const c = fixture(t);
  c.event('trackpad-touch',{fingers:1});c.event('trackpad-touch',{fingers:2});
  for(let i=0;i<6;i++){c.advance(16);c.event('scroll',{dx:0,dy:6.8});}
  c.advance(4);c.event('trackpad-touch',{fingers:1});
  const before=c.events.length;
  c.advance(4);c.event('trackpad-touch',{fingers:0});
  assert(c.events.slice(before).some(e=>e.scrollPhase===4),'direct scroll ends on the final lift');
  assert(c.events.slice(before).some(e=>e.momentumPhase===1),'the final lift starts momentum immediately');
  c.event('trackpad-touch',{fingers:1});
  assert.equal(c.events.filter(e=>e.action==='scroll').at(-1).momentumPhase,3);
});
