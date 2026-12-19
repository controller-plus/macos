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

const input = (mask, axis=0) => ({axes:[axis,0,0,0],buttons:Array.from({length:16},(_,i)=>mask>>i&1)});
test('regression: current JSON SDK Session preserves peer and fallback switching', async t => {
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
      } else if (f.type === 'input') deliver(() => hostSocket.frame({type:'device-input',playerId:'p1',input:{axes:f.axes,buttons:f.buttons},seq:f.seq,at:f.at}));
      else if (f.type === 'ping') deliver(() => this.frame({ type: 'pong', at: f.at }));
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
    WebSocketImpl: Socket, RTCPeerConnectionImpl: RTC, reconnect: false, wire: false });
  t.after(async () => { phone.close(); await app.close(); });
  const until = async predicate => {
    for (let i = 0; i < 200; i++) { if (predicate()) return; await new Promise(resolve => setImmediate(resolve)); }
    console.log('JSON_SESSION_STATE',JSON.stringify({inputPath:phone.inputPath,route:phone.metrics.route,pcs:[...pcs.values()].map(pc=>({closed:pc.closed,ice:pc.iceConnectionState})),seat:[...app.seats.values()].map(s=>({route:s.route,input:s.input.buttons[0]}))})); assert.fail('current SDK phone must reach a negotiated peer with JSON socket input');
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
