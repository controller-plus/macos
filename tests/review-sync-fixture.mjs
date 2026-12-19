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


export { fixture, input, settle };
