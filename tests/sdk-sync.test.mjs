import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRemote } from '../runtime/remote.mjs';
import { createCompanion } from '../runtime/bridge.mjs';
import { openPairings } from '../runtime/pairings.mjs';
import { FEATURES } from '../runtime/sdk/src/protocol.mjs';
import { encodeInput, encodeRelayed } from '../runtime/sdk/src/wire.mjs';
import { OUTPUT_BUFFER_BYTES, OUTPUT_RESERVE_BYTES } from '../runtime/sdk/src/output.mjs';

const input = (mask, axis = 0) => ({ axes: [axis, 0, 0, 0], buttons: Array.from({ length: 16 }, (_, i) => mask >> i & 1) });
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

// Exercise the real SDK host through its socket and RTC boundaries. No native
// helper, network listener, external ICE server or application is started.
async function fixture(t, { seedSocket = true } = {}) {
  let relay, remote, nextRoute = 'p2p', now = 10000;
  const pcs = [], delivered = [], joins = [], leaves = [], commands = [];
  const pairings = await openPairings(null), pairing = pairings.create({ device: 'SDK sync fixture' });
  class RelaySocket {
    readyState = 0; listeners = new Map(); bufferedAmount = 0;
    constructor() { relay = this; queueMicrotask(() => { this.readyState = 1; this.emit('open', {}); }); }
    addEventListener(type, fn) { const list = this.listeners.get(type) || []; list.push(fn); this.listeners.set(type, list); }
    emit(type, value) { this.listeners.get(type)?.forEach(fn => fn(value)); }
    frame(value) { this.emit('message', { data: JSON.stringify({ v: 1, ...value }) }); }
    send(raw) {
      const frame = JSON.parse(raw); commands.push(frame);
      if (frame.type === 'hello') queueMicrotask(() => {
        this.frame({ type: 'welcome', role: 'host', room: 'SYNC', features: FEATURES, wire: 1, peer: { ice: [] } });
        this.frame({ type: 'state', room: { players: [] } });
      });
    }
    close() { this.readyState = 3; this.emit('close', { code: 1000 }); }
  }
  class PeerConnection {
    iceConnectionState = 'connected'; connectionState = 'connected'; channels = {}; closed = false;
    constructor() { this.route = nextRoute; pcs.push(this); }
    createDataChannel(name) {
      return this.channels[name] = { readyState: 'open', bufferedAmount: 0, sent: [],
        send(raw) { this.sent.push(raw); }, close() { this.readyState = 'closed'; } };
    }
    async setRemoteDescription(value) { this.remoteDescription = value; }
    async addIceCandidate() {}
    async createAnswer() { return { type: 'answer', sdp: 'fixture-answer' }; }
    async setLocalDescription(value) { this.localDescription = value; }
    async getStats() {
      return new Map([
        ['transport', { type: 'transport', selectedCandidatePairId: 'pair' }],
        ['pair', { type: 'candidate-pair', localCandidateId: 'local', remoteCandidateId: 'remote' }],
        ['local', { candidateType: this.route === 'lan' ? 'host' : 'srflx' }],
        ['remote', { candidateType: this.route === 'lan' ? 'host' : 'srflx', address: '198.51.100.4' }],
      ]);
    }
    close() { this.closed = true; }
  }
  class SocketServer extends EventEmitter {
    static current;
    constructor() { super(); SocketServer.current = this; }
    close(done) { done(); }
  }
  const app = createCompanion({ port: 49990, host: '127.0.0.1', startHelper: false,
    WebSocketServerImpl: SocketServer, asset: async () => Buffer.from('fixture'), clock: () => now, pairings,
    onEvent: event => { if (event.type === 'input') delivered.push(event.buttons[0]); },
    remote: handlers => remote = createRemote({ relay: 'http://127.0.0.1:49991', clock: () => now, monotonic: () => now,
      RTCPeerConnectionImpl: PeerConnection, WebSocketImpl: RelaySocket,
      fetchImpl: async () => ({ ok: true, json: async () => ({ room: 'SYNC', hostToken: 't'.repeat(32),
        endpoint: 'ws://127.0.0.1:49991/ws', joinURL: 'http://127.0.0.1:49991/join' }) }),
      handlers: { ...handlers, join(id, name, info) { joins.push([id, name, info]); handlers.join(id, name, { ...info, pairing: pairing.id }); },
        leave(...args) { leaves.push(args); handlers.leave(...args); } },
    }),
  });
  t.after(() => app.close());
  remote.start(); await settle();
  const roster = (connected = true, link = 1, reservedUntil) => relay.frame({ type: 'state', room: { players: [
    { id: 'p1', name: 'Phone', connected, link, features: FEATURES, ...(reservedUntil ? { reservedUntil } : {}),
      connection: { route: 'relay', network: 'wifi', pingMs: null } },
  ] } });
  roster();
  const seat = [...app.seats.values()][0];
  const socket = (seq, mask, binary = false) => binary
    ? relay.emit('message', { data: encodeRelayed('p1', encodeInput(input(mask), seq)) })
    : relay.frame({ type: 'device-input', playerId: 'p1', wire: 1, seq, input: input(mask) });
  if (seedSocket) socket(1, 0);
  const event = (event, payload) => relay.frame({ type: 'player-event', playerId: 'p1', event, payload });
  const offer = async (id, route = 'p2p', extensions = ['path-handoff']) => {
    nextRoute = route;
    relay.frame({ type: 'signal', playerId: 'p1', link: id, data: { description: { type: 'offer', sdp: 'fixture-offer' }, extensions,
      ...(extensions.includes('peer-drain') ? { peerDrain: { epoch: 'native-epoch' } } : {}) } });
    await settle();
    const pc = pcs.at(-1);
    pc.oniceconnectionstatechange(); await settle();
    const control = frame => pc.channels.control.onmessage({ data: JSON.stringify(frame) });
    return { pc, control, input: (seq, mask) => pc.channels.control.onmessage({ data: encodeInput(input(mask), seq) }),
      probe() { control({ type: 'path-probe' }); },
      activate() { event('sdk-path-drain', { link: id }); control({ type: 'path-active' }); },
    };
  };
  return { app, remote, relay, seat, pcs, delivered, commands, joins, leaves, socket, event, offer, roster,
    pairing, server: SocketServer.current,
    advance(ms) { now += ms; } };
}

test('SDK path switching keeps the active peer and held input until ordered promotion', async t => {
  const c = await fixture(t);
  const first = await c.offer('first001'); first.probe(); first.activate();
  first.input(2, 1);
  assert.equal(c.seat.input.buttons[0], 1);
  assert.equal(c.seat.route, 'p2p');
  const at = c.delivered.length;
  const next = await c.offer('second01', 'lan'); next.probe();
  assert.equal(first.pc.closed, false, 'an offer cannot retire the active peer');
  next.input(3, 0);
  assert.equal(c.seat.input.buttons[0], 1, 'pending input cannot release a working hold');
  first.input(3, 1);
  next.activate();
  assert.equal(first.pc.closed, true);
  assert.equal(c.seat.route, 'lan');
  next.input(4, 1); next.input(5, 0); next.input(6, 1);
  assert.deepEqual(c.delivered.slice(at), [1, 1, 0, 1]);
  assert.equal(c.joins.length, 1); assert.equal(c.leaves.length, 0);
  assert.equal(c.app.seats.size, 1);
});

test('SDK can promote before the first touch without borrowing native packet identity', async t => {
  const c = await fixture(t, { seedSocket: false });
  const link = await c.offer('first001'); link.probe(); link.activate();
  link.input(0, 1); link.input(1, 0);
  assert.deepEqual(c.delivered.slice(-2), [1, 0]);
  assert.equal(c.seat.route, 'p2p');
});

test('cancelled SDK candidate cannot reactivate after socket return; unrelated active input survives', async t => {
  const c = await fixture(t);
  const first = await c.offer('first001'); first.probe(); first.activate(); first.input(2, 1);
  const next = await c.offer('second01', 'lan'); next.probe();
  c.event('sdk-path-return', { link: 'second01' });
  next.activate(); next.input(3, 0);
  assert.equal(next.pc.closed, true); assert.equal(first.pc.closed, false);
  assert.equal(c.seat.input.buttons[0], 1);
  first.input(3, 0); assert.equal(c.seat.input.buttons[0], 0);
  c.event('sdk-path-return', { link: 'first001' });
  c.socket(4, 1); c.socket(5, 0, true);
  assert.equal(c.seat.input.buttons[0], 0);
  first.input(6, 1); assert.equal(c.seat.input.buttons[0], 0, 'retired peer cannot regain authority');
  assert.equal(c.joins.length, 1); assert.equal(c.leaves.length, 0);
});

test('healthy SDK peer protects held input from relay JSON neutral until authenticated return', async t => {
  const c = await fixture(t);
  const link = await c.offer('first001'); link.probe(); link.activate(); link.input(2, 1);
  c.socket(3, 0);
  assert.equal(c.seat.input.buttons[0], 1);
  c.event('sdk-path-return', { link: 'first001' }); c.socket(3, 0);
  assert.equal(c.seat.input.buttons[0], 0);
});

test('native candidate leaves legacy JSON phones on their socket', async t => {
  const c = await fixture(t);
  const next = await c.offer('first001', 'p2p', []);
  c.relay.frame({ type: 'device-input', playerId: 'p1', seq: 1, input: input(1) });
  assert.equal(next.pc.closed, true);
  next.activate(); next.input(2, 0);
  assert.equal(c.seat.input.buttons[0], 1);
});

test('SDK reports and exact seat reservation survive disconnect, same-seat resume and final removal', async t => {
  const c = await fixture(t);
  c.relay.frame({ type: 'status', playerId: 'p1', connection: { route: 'peer', network: 'cellular', pingMs: 42 } });
  await new Promise(resolve => setTimeout(resolve, 2050));
  assert.deepEqual(c.seat.remoteConnection, { state: 'connected', route: 'peer', network: 'cellular', pingMs: 42 });
  const seatId = c.seat.id, until = 123456;
  c.relay.frame({ type: 'device-left', playerId: 'p1', reason: 'reserved', reservedUntil: until });
  assert.equal(c.seat.ws, null); assert.equal(c.seat.until, until);
  assert.equal(c.seat.remoteConnection.state, 'reconnecting');
  c.roster(false, 1, until); c.roster(true, 2);
  assert.equal([...c.app.seats.values()][0].id, seatId);
  assert.equal(c.seat.remoteConnection.state, 'connected');
  c.relay.frame({ type: 'device-left', playerId: 'p1', reason: 'reserved', reservedUntil: until });
  c.relay.frame({ type: 'state', room: { players: [] } });
  assert.equal(c.app.seats.size, 0, 'the relay owns final expiry, not a new local five-minute interval');
});

test('refused SDK feedback stays with its caller instead of reporting delivery', async t => {
  const c = await fixture(t);
  c.relay.bufferedAmount = OUTPUT_BUFFER_BYTES + OUTPUT_RESERVE_BYTES;
  assert.equal(c.remote.feedback('SYNC:p1', { mode: 'rumble', low: .5, high: .2, durationMs: 100 }), false);
  c.relay.bufferedAmount = 0;
  assert.equal(c.remote.feedback('SYNC:p1', { mode: 'rumble', low: .5, high: .2, durationMs: 100 }), true);
});

test('native button receipts survive refused output and a superseding desktop view', async t => {
  const c = await fixture(t);
  await c.offer('native01', 'p2p', ['peer-drain']);
  c.relay.bufferedAmount = OUTPUT_BUFFER_BYTES;
  c.event('peer-buttons', { epoch: 'native-epoch', revision: 0, buttons: [], begin: true });
  c.remote.view('SYNC:p1', { kind: 'gamepad', title: 'Fixture' });
  const at = c.commands.length;
  c.relay.bufferedAmount = 0;
  await new Promise(resolve => setTimeout(resolve, 100));
  const view = c.commands.slice(at).find(f => f.command === 'view')?.payload.view;
  assert.equal(view.title, 'Fixture');
  assert.deepEqual(view.peerInputAck, { epoch: 'native-epoch', revision: 0 });
});

test('direct candidate cancellation keeps remote reports; commitment clears them', async t => {
  const c = await fixture(t);
  const link = await c.offer('first001'); link.probe(); link.activate();
  const report = { ...c.seat.remoteConnection };
  class DirectSocket extends EventEmitter {
    readyState = 1; secure = true; local = true; frames = [];
    send(raw) { this.frames.push(JSON.parse(raw)); }
    packet(raw) { this.emit('message', typeof raw === 'string' ? raw : Buffer.from(raw), typeof raw !== 'string'); }
    close() { if (this.readyState === 3) return; this.readyState = 3; this.emit('close'); }
    terminate() { this.close(); }
  }
  const candidate = () => {
    const ws = new DirectSocket();
    c.server.emit('connection', ws);
    ws.packet(JSON.stringify({ v: 1, type: 'hello', role: 'player', pairing: c.pairing, wire: 1, features: ['relay-drain'] }));
    return ws;
  };
  const cancelled = candidate();
  assert.ok(c.seat.handoff);
  cancelled.close();
  assert.deepEqual(c.seat.remoteConnection, report);
  const committed = candidate(), token = committed.frames.find(f => f.type === 'welcome').handoffDrain;
  committed.packet(encodeInput(input(0), 1));
  c.event('handoff-end', { token, seq: 1 });
  assert.equal(c.seat.handoff, undefined);
  assert.equal(c.seat.remoteConnection, undefined);
  assert.equal(c.seat.ws, committed);
});

// Two real SDK endpoints, with ordered in-memory relay/RTC transports. The gate
// delays only the old-path drain marker, so taps accumulate in the real pacer.
test('current SDK Session preserves queued taps through relay, peer, LAN and refused-bye fallback', async t => {
  const { Session } = await import('../runtime/sdk/src/client.mjs');
  let hostSocket, playerSocket, remote, nextRoute = 'p2p', holdDrain = true, refuseBye = false;
  const drains = [], pcs = new Map(), nativeButtons = [], joins = [], leaves = [];
  const deliver = fn => queueMicrotask(fn);
  const dispatch = (frame, send) => {
    if (holdDrain && (frame.type === 'path-drain' || frame.event === 'sdk-path-drain')) drains.push(send);
    else deliver(send);
  };
  class Socket {
    readyState = 0; bufferedAmount = 0; listeners = new Map();
    constructor() { deliver(() => { this.readyState = 1; this.emit('open', {}); }); }
    addEventListener(type, fn) { const list = this.listeners.get(type) || []; list.push(fn); this.listeners.set(type, list); }
    emit(type, value) { this.listeners.get(type)?.forEach(fn => fn(value)); }
    frame(value) { if (this.readyState === 1) this.emit('message', { data: JSON.stringify({ v: 1, ...value }) }); }
    send(raw) {
      if (typeof raw !== 'string') return deliver(() => hostSocket?.emit('message', { data: encodeRelayed('p1', raw) }));
      const f = JSON.parse(raw);
      if (f.type === 'hello') {
        this.role = f.role;
        if (f.role === 'host') hostSocket = this; else playerSocket = this;
        deliver(() => {
          this.frame({ type: 'welcome', role: f.role, room: 'SESSION', ...(f.role === 'player' ? { playerId: 'p1' } : {}),
            features: FEATURES, status: 1, wire: 1, peer: { ice: [] }, connection: { route: 'relay' } });
          hostSocket.frame({ type: 'state', room: { players: playerSocket ? [
            { id: 'p1', name: 'Phone', connected: true, link: 1, features: FEATURES },
          ] : [] } });
        });
      } else if (f.type === 'ping') deliver(() => this.frame({ type: 'pong', at: f.at }));
      else if (f.type === 'signal' && !(refuseBye && f.data.bye)) deliver(() => hostSocket.frame({ ...f, playerId: 'p1' }));
      else if (f.type === 'event') dispatch(f, () => hostSocket.frame({ type: 'player-event', playerId: 'p1', event: f.event, payload: f.payload }));
      else if (f.type === 'status') deliver(() => hostSocket.frame({ ...f, playerId: 'p1' }));
      else if (f.type === 'command' && f.command === 'signal') deliver(() => playerSocket.frame({ type: 'signal', ...f.payload }));
      else if (f.type === 'command' && f.command === 'view') deliver(() => playerSocket.frame({ type: 'view', view: f.payload.view }));
    }
    close() { if (this.readyState === 3) return; this.readyState = 3; this.emit('close', { code: 1000 }); }
  }
  class RTC {
    iceConnectionState = 'new'; connectionState = 'new'; channels = {}; closed = false;
    constructor() { this.id = 'rtc' + pcs.size; this.route = nextRoute; pcs.set(this.id, this); }
    createDataChannel(name) {
      const pc = this;
      return this.channels[name] = { readyState: 'connecting', bufferedAmount: 0,
        send(raw) {
          if (pc.closed || !pc.other || pc.other.closed) throw Error('fixture channel closed');
          const copy = typeof raw === 'string' ? raw : Uint8Array.from(raw);
          const frame = typeof raw === 'string' ? JSON.parse(raw) : {};
          dispatch(frame, () => pc.other.channels[name].onmessage?.({ data: copy }));
        }, close() { this.readyState = 'closed'; } };
    }
    async createOffer() { return { type: 'offer', sdp: this.id }; }
    async createAnswer() { return { type: 'answer', sdp: this.other.id }; }
    async setRemoteDescription(value) {
      this.remoteDescription = value;
      if (value.type === 'offer') { this.other = pcs.get(value.sdp); this.other.other = this; }
    }
    async setLocalDescription(value) {
      this.localDescription = value;
      if (value.type === 'answer') deliver(() => {
        for (const pc of [this, this.other]) {
          pc.iceConnectionState = pc.connectionState = 'connected';
          for (const channel of Object.values(pc.channels)) channel.readyState = 'open';
          pc.oniceconnectionstatechange?.();
        }
      });
    }
    async addIceCandidate() {}
    async getStats() {
      return new Map([
        ['transport', { type: 'transport', selectedCandidatePairId: 'pair' }],
        ['pair', { type: 'candidate-pair', localCandidateId: 'local', remoteCandidateId: 'remote' }],
        ['local', { candidateType: this.route === 'lan' ? 'host' : 'srflx' }],
        ['remote', { candidateType: this.route === 'lan' ? 'host' : 'srflx', address: '198.51.100.4' }],
      ]);
    }
    fail() { this.iceConnectionState = 'failed'; this.oniceconnectionstatechange(); }
    close() { this.closed = true; }
  }
  class SocketServer extends EventEmitter { close(done) { done(); } }
  const app = createCompanion({ port: 49990, startHelper: false, WebSocketServerImpl: SocketServer,
    asset: async () => Buffer.from('fixture'),
    onEvent: event => { if (event.type === 'input') nativeButtons.push(event.buttons[0]); },
    remote: handlers => remote = createRemote({ relay: 'http://127.0.0.1:49991', WebSocketImpl: Socket, RTCPeerConnectionImpl: RTC,
      fetchImpl: async () => ({ ok: true, json: async () => ({ room: 'SESSION', hostToken: 't'.repeat(32),
        endpoint: 'ws://127.0.0.1:49991/ws', joinURL: 'http://127.0.0.1:49991/join' }) }),
      handlers: { ...handlers, join(...args) { joins.push(args); handlers.join(...args); },
        leave(...args) { leaves.push(args); handlers.leave(...args); } },
    }),
  });
  const phone = new Session({ endpoint: 'ws://127.0.0.1:49991/ws', room: 'SESSION', token: 't'.repeat(32),
    WebSocketImpl: Socket, RTCPeerConnectionImpl: RTC, reconnect: false });
  t.after(async () => { phone.close(); await app.close(); });
  const until = async predicate => {
    for (let i = 0; i < 200; i++) { if (predicate()) return; await new Promise(resolve => setImmediate(resolve)); }
    assert.fail('SDK session fixture did not settle');
  };
  const compress = values => values.filter((value, i) => !i || value !== values[i - 1]);
  remote.start(); await until(() => remote.status().state === 'ready');
  await phone.connect();
  phone.input(input(1), true);
  await until(() => drains.length > 0);
  phone.input(input(0), true); phone.input(input(1), true);
  holdDrain = false; drains.splice(0).forEach(deliver);
  const seat = [...app.seats.values()][0];
  await until(() => seat.route === 'p2p' && seat.input.buttons[0] === 1);
  assert.deepEqual(compress(nativeButtons), [1, 0, 1]);
  const seatId = seat.id, oldPC = [...pcs.values()][0];
  nextRoute = 'lan'; holdDrain = true;
  assert.equal(phone.checkPath(), true);
  await until(() => drains.length > 0);
  const at = nativeButtons.length;
  phone.input(input(0), true); phone.input(input(1), true); phone.input(input(0), true);
  assert.equal(oldPC.closed, false);
  holdDrain = false; drains.splice(0).forEach(deliver);
  await until(() => seat.route === 'lan' && seat.input.buttons[0] === 0);
  assert.deepEqual(compress(nativeButtons.slice(at)), [0, 1, 0]);
  refuseBye = true;
  const currentPhonePC = [...pcs.values()].at(-2);
  currentPhonePC.fail();
  phone.input(input(1), true); phone.input(input(0), true);
  await until(() => seat.route === 'relay' && nativeButtons.at(-1) === 0);
  assert.deepEqual(compress(nativeButtons).slice(-3), [0, 1, 0]);
  assert.equal(seat.id, seatId); assert.equal(app.seats.size, 1);
  assert.equal(joins.length, 1); assert.equal(leaves.length, 0);
});
