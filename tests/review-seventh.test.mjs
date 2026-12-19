import "./support/reserved-ports.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createCompanion, desktopConnectionState } from '../runtime/bridge.mjs';
import { localIdentity } from '../runtime/identity.mjs';
import { openPairings } from '../runtime/pairings.mjs';
import { createRemote, OrderedPeerButtons } from '../runtime/remote.mjs';
import { encodeInput } from '../runtime/sdk/src/wire.mjs';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check) {
  for (let n = 0; n < 200; n++) { if (check()) return; await pause(5); }
  assert.fail('condition did not become true');
}
const input = held => ({ axes: [0, 0, 0, 0], buttons: [held ? 1 : 0, ...Array(15).fill(0)] });
async function fixture(t, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'handoff-routes-'));
  const tls = await localIdentity(dir), pairings = await openPairings(dir);
  const events = [], calls = [], sockets = [];
  let on;
  const app = createCompanion({
    port: 49850, tlsPort: 49851, host: '127.0.0.1', tls, pairings,
    startHelper: false, asset: async () => Buffer.from('test'), onEvent: e => events.push(e),
    remote: handlers => {
      on = handlers;
      if (options.remoteFactory) return options.remoteFactory(handlers);
      return { status: () => ({ state: 'ready' }), start() {}, close() {}, rotate() {},
        view: (rid, view) => calls.push({ type: 'view', rid, view }),
        feedback: (rid, frame) => calls.push({ type: 'feedback', rid, frame }),
        remove: rid => calls.push({ type: 'remove', rid }) };
    }, ...options,
  });
  const address = await app.listen();
  const pairing = pairings.create({ device: 'handoff-routes-phone' });
  const rid = 'OLDROOM:p1';
  on.join(rid, 'Phone', { pairing: pairing.id, app: { platform: 'ios', version: '1.6.2' } });
  const seat = [...app.seats.values()][0];
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    sockets.forEach(ws => ws.terminate());
    await app.close(); await fs.rm(dir, { recursive: true, force: true });
  };
  t.after(stop);
  async function candidate({ paused = false, credential = pairing, drain = false, peerDrain = false } = {}) {
    const ws = new WebSocket(`wss://127.0.0.1:${address.tlsPort}/ws`, { ca: tls.cert });
    const frames = []; sockets.push(ws);
    ws.on('error', () => {});
    ws.on('message', data => frames.push(JSON.parse(data)));
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    if (paused) ws._socket.pause();
    ws.send(JSON.stringify({ v: 1, type: 'hello', role: 'player', pairing: credential, wire: 1, features: drain ? ["relay-drain", ...(peerDrain ? ["peer-drain"] : [])] : [] }));
    if (paused) await until(() => seat.ws?.secure);
    else await until(() => frames.some(f => ['welcome', 'error'].includes(f.type)));
    return { ws, frames };
  }
  const owner = async body => {
    const res = await fetch(`http://127.0.0.1:${address.port}/api/action`, {
      method: 'POST', headers: { Authorization: 'Bearer ' + app.ownerToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, 200); return res.json();
  };
  return { dir, tls, pairings, app, on, calls, events, seat, rid, pairing, candidate, owner, stop };
}


const maskInput = mask => ({axes:[0,0,0,0],buttons:Array.from({length:16},(_,i)=>mask & (1<<i) ? 1 : 0)});
async function peerFixture(t, {modern = true, activate = true, route = 'lan', seedLegacy = true, ...options}={}) {
  const sockets=[], pcs=[];
  class RelaySocket {
    readyState=0; listeners=new Map();
    constructor(){sockets.push(this);queueMicrotask(()=>{this.readyState=1;this.emit('open',{});});}
    addEventListener(k,f){this.listeners.set(k,[...(this.listeners.get(k)||[]),f]);}
    emit(k,v){this.listeners.get(k)?.forEach(f=>f(v));}
    frame(f){this.emit('message',{data:JSON.stringify({v:1,...f})});}
    send(raw){const f=JSON.parse(raw);if(f.type==='hello')queueMicrotask(()=>{
      this.frame({type:'welcome',role:'host',room:'OLDROOM'});
      this.frame({type:'state',room:{players:[]}});
    });}
    close(){this.readyState=3;this.emit('close',{code:1000});}
  }
  class PeerConnection {
    iceConnectionState='connected'; connectionState='connected'; channels={};
    constructor(){pcs.push(this);}
    createDataChannel(name){return this.channels[name]={readyState:'open',sent:[],send(data){this.sent.push(data);},close(){this.readyState='closed';}};}
    async setRemoteDescription(d){this.remoteDescription=d;}
    async createAnswer(){return {type:'answer',sdp:'test'};}
    async setLocalDescription(d){this.localDescription=d;}
    async getStats(){return new Map([
      ['transport',{type:'transport',selectedCandidatePairId:'pair'}],
      ['pair',{type:'candidate-pair',localCandidateId:'local',remoteCandidateId:'remote'}],
      ['local',{candidateType:route==='turn'?'relay':route==='lan'?'host':'srflx'}],['remote',{candidateType:route==='turn'?'relay':route==='lan'?'host':'srflx',address:'198.51.100.4'}]
    ]);}
    close(){this.closed=true;}
  }
  let remote;
  const c=await fixture(t,{...options,remoteFactory:handlers=>remote=createRemote({
    relay:'http://127.0.0.1:49840', handlers, WebSocketImpl:RelaySocket, RTCPeerConnectionImpl:PeerConnection,
    fetchImpl:async()=>({ok:true,json:async()=>({room:'OLDROOM',hostToken:'t'.repeat(32),endpoint:'ws://127.0.0.1:49840/relay/ws',joinURL:'http://127.0.0.1:49840/join#v=1&room=OLDROOM&token='+'t'.repeat(32)})})
  })});
  await until(()=>remote.status().state==='ready');
  const relay=sockets[0];
  relay.frame({type:'state',room:{players:[{id:'p1',name:'Phone',connected:true}]}});
  if(seedLegacy) relay.frame({type:'device-input',playerId:'p1',wire:1,seq:0,input:maskInput(0)});
  relay.frame({type:'signal',playerId:'p1',link:'review01',data:{description:{type:'offer',sdp:'test'}, ...(modern ? {extensions:['peer-drain'],peerDrain:{epoch:'review-epoch'}} : {})}});
  await until(()=>pcs.length && pcs[0].localDescription);
  const pc=pcs[0];pc.oniceconnectionstatechange();
  await until(()=>c.seat.route===route);
  const peerFrame=(mask,seq,channel='input')=>pc.channels[channel].onmessage({data:encodeInput(maskInput(mask),seq)});
  const event=(event,payload,channel='control')=>pc.channels[channel].onmessage({data:Buffer.from(JSON.stringify({type:'event',event,payload}))});
  const buttons=(mask,revision)=>event('peer-buttons',{epoch:'review-epoch',revision,buttons:[edge(mask,revision)]});
  const fence=(token,revision,changes=[],channel='control')=>event('handoff-end',{token,seq:1,epoch:'review-epoch',revision,buttons:changes},channel);
  if(modern && activate) relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'review-epoch',revision:0,buttons:[],begin:true}});
  return {...c,remote,relay,pc,pcs,peerFrame,fence,buttons,event};
}
const packet=(mask,seq)=>Buffer.from(encodeInput(maskInput(mask),seq)).toString('base64url');
const masks = events => events.filter(e=>['input','neutral'].includes(e.type)).map(e=>(e.buttons||[]).reduce((a,b,i)=>a|(b>=.5?1<<i:0),0));
const rises = states => {let previous=0;const counts=Array(2).fill(0);for(const mask of states){for(let i=0;i<2;i++)if(mask&(1<<i) && !(previous&(1<<i)))counts[i]++;previous=mask;}return counts;};



const edge=(mask,revision)=>({revision,buttons:maskInput(mask).buttons});
async function pending(c,mask=0) {
  const candidate=await c.candidate({drain:true,peerDrain:true});
  candidate.ws.send(encodeInput(maskInput(mask),1)); await until(()=>c.seat.wseq===1);
  return candidate.frames.find(f=>f.type==='welcome').handoffDrain;
}




test('seventh: reconnect plus fresh offer cannot resurrect the previous connection buttons', async t => {
  const c=await peerFixture(t,{seedLegacy:true});
  c.peerFrame(0,1); c.buttons(1,1);
  const seat=c.seat.id, pairing=c.seat.pairingId;
  c.relay.frame({type:'state',room:{players:[{id:'p1',name:'Phone',connected:true,link:'fresh-socket'}]}});
  assert.equal(c.seat.neutral,true);
  c.relay.frame({type:'signal',playerId:'p1',link:'fresh001',data:{description:{type:'offer',sdp:'test'},extensions:['peer-drain'],peerDrain:{epoch:'fresh-epoch'}}});
  await until(()=>c.remote.peerRoute(c.rid)?.pc?.localDescription);
  c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'fresh-epoch',revision:0,buttons:[],begin:true}});
  const at=c.events.length;
  // The new peer's unordered neutral packet can precede its ordered neutral revision.
  c.remote.peerRoute(c.rid).pc.channels.input.onmessage({data:encodeInput(maskInput(0),1)});
  console.log('FRESH_EPOCH_STATE',JSON.stringify({input:c.seat.input,stream:c.remote.peerDrain(c.rid),sameSeat:c.seat.id===seat,samePairing:c.seat.pairingId===pairing,masks:masks(c.events.slice(at))}));
  assert.equal(c.seat.input.buttons[0],0,'neutral input on a fresh connection must not restore a departed hold');
});

test('seventh: a second direct hello cannot discard the first candidate old-route boundary', async t => {
  const c=await peerFixture(t); c.peerFrame(0,1);
  const token=await pending(c);
  const first=c.seat.ws, boundary=c.seat.handoff;
  const at=c.events.length;
  const next=await c.candidate({drain:true,peerDrain:true});
  assert.equal(next.frames.find(f=>f.type==='error')?.code,'invalid_resume');
  assert.equal(c.seat.ws,first);
  assert.equal(c.seat.handoff,boundary);
  assert.equal(c.seat.handoff.drain,token);
  c.fence(token,2,[edge(1,1),edge(0,2)]);
  await until(()=>!c.seat.handoff);
  assert.equal(rises(masks(c.events.slice(at)))[0],1,'the retained ordered tap must survive a competing direct hello');
});

test('seventh: direct binary input rejects the reserved signed-byte minimum before delivery', async t => {
  const c=await fixture(t);
  const {ws}=await c.candidate();
  const frame=Uint8Array.from(encodeInput({axes:[-1,0,0,0],buttons:Array(16).fill(0)},1));
  ws.send(frame);
  await until(()=>c.seat.wseq===1);
  assert.equal(c.seat.input.axes[0],-1,'ordinary full-left input is valid');
  frame[1]=2; frame[6]=128;
  const at=c.events.length;
  ws.send(frame);
  await pause(30);
  assert.equal(c.seat.wseq,1,'the SDK rejects -128 before the packet identity changes');
  assert.equal(c.events.slice(at).filter(e=>e.type==='input').length,0);
  await until(()=>ws.readyState===3);
  const output=c.events.slice(at).filter(e=>e.type==='input');
  console.log('SIGNED_MINIMUM',JSON.stringify({seat:c.seat.input.axes,native:output.map(e=>e.axes)}));
  assert.ok(c.seat.input.axes.every(v=>v>=-1&&v<=1),'checked seat axes must stay normalized');
  assert.ok(output.every(e=>e.axes.every(v=>v>=-1&&v<=1)),'native axes must stay normalized');
});

test('seventh: failed desktop peers must be closed when the remote is stopped', async t => {
  const c=await peerFixture(t);
  c.pc.iceConnectionState='failed'; c.pc.connectionState='failed'; c.pc.oniceconnectionstatechange();
  c.remote.close();
  console.log('FAILED_PEER_CLEANUP',JSON.stringify({closed:!!c.pc.closed,channels:Object.fromEntries(Object.entries(c.pc.channels).map(([k,v])=>[k,v.readyState]))}));
  assert.equal(c.pc.closed,true,'stopping the remote must close failed peer connections too');
  assert.ok(Object.values(c.pc.channels).every(channel=>channel.readyState==='closed'));
});


test('seventh: wrongly typed peer extension metadata must not escape the message handler', async t => {
  const c=await peerFixture(t,{modern:false});
  let thrown;
  try {
    c.relay.frame({type:'signal',playerId:'p1',link:'malform1',data:{description:{type:'offer',sdp:'test'},extensions:1,peerDrain:{epoch:'bad-extension'}}});
  } catch(error) { thrown=error; }
  console.log('MALFORMED_EXTENSION',JSON.stringify({name:thrown?.name,message:thrown?.message}));
  assert.equal(thrown,undefined,'a malformed optional extension must be rejected without throwing from the relay message listener');
});


test('seventh guard: a checked neutral snapshot before fresh negotiation removes the inherited hold', async t => {
  const c=await peerFixture(t,{seedLegacy:true});c.peerFrame(0,1);c.buttons(1,1);
  c.relay.frame({type:'state',room:{players:[{id:'p1',name:'Phone',connected:true,link:'fresh-socket'}]}});
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:1,input:maskInput(0)});
  c.relay.frame({type:'signal',playerId:'p1',link:'fresh001',data:{description:{type:'offer',sdp:'test'},extensions:['peer-drain'],peerDrain:{epoch:'fresh-epoch'}}});
  await until(()=>c.remote.peerRoute(c.rid)?.pc?.localDescription);
  c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'fresh-epoch',revision:0,buttons:[],begin:true}});
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:2,input:maskInput(0)});
  assert.equal(c.seat.input.buttons[0],0);
});

test('seventh guard: a healthy desktop peer is explicitly closed on remote stop', async t => {
  const c=await peerFixture(t);
  c.remote.close();
  assert.equal(c.pc.closed,true);
  assert.ok(Object.values(c.pc.channels).every(channel=>channel.readyState==='closed'));
});

test('lifecycle: activation, candidate, contiguous fence, direct, disconnect and stop', async t => {
  const c = await peerFixture(t, { activate: false });
  const states = [desktopConnectionState(c.seat)];
  assert.equal(c.remote.peerDrain(c.rid).active, false);
  c.relay.frame({ type: 'device-input', playerId: 'p1', wire: 1, seq: 1, input: maskInput(0) });
  c.relay.frame({ type: 'player-event', playerId: 'p1', event: 'peer-buttons',
    payload: { epoch: 'review-epoch', revision: 0, buttons: [], begin: true } });
  assert.equal(c.remote.peerDrain(c.rid).active, true);
  const candidate = await c.candidate({ drain: true, peerDrain: true });
  states.push(desktopConnectionState(c.seat));
  const token = candidate.frames.find(f => f.type === 'welcome').handoffDrain;
  const frame = Uint8Array.from(encodeInput({ axes: [-1, 0, 0, 0], buttons: Array(16).fill(0) }, 1));
  const at = c.events.length;
  candidate.ws.send(frame);
  await until(() => c.seat.handoff?.pending.length === 1);
  assert.equal(c.seat.handoff.pending[0].axes[0], -1, 'normalize before caching the candidate snapshot');
  assert.equal(c.events.slice(at).filter(e => e.type === 'input').length, 0);
  c.fence(token, 2, [edge(1, 1), edge(0, 2)]);
  await until(() => !c.seat.handoff);
  states.push(desktopConnectionState(c.seat));
  assert.equal(rises(masks(c.events.slice(at)))[0], 1);
  assert.equal(c.seat.input.axes[0], -1);
  const delivered = c.events.length;
  c.fence(token, 2, [edge(1, 1), edge(0, 2)]);
  assert.equal(c.events.length, delivered, 'retired callbacks have no authority');
  candidate.ws.close();
  await until(() => !c.seat.ws);
  states.push(desktopConnectionState(c.seat));
  assert.ok(c.seat.input.buttons.every(x => x === 0));
  await c.stop();
  assert.equal(c.pc.closed, true);
  assert.deepEqual(states, ['remote', 'candidate', 'direct', 'disconnected']);
});

test('lifecycle: candidate failure and both deadlines restore the retained route without its queued hold', async t => {
  for (const exit of ['close', 'candidate deadline', 'drain deadline']) {
    await t.test(exit, async t => {
      let now = 10000;
      const c = await peerFixture(t, { clock: () => now });
      c.peerFrame(0, 1);
      const candidate = await c.candidate({ drain: true, peerDrain: true });
      candidate.ws.send(encodeInput(maskInput(1), 1));
      await until(() => c.seat.handoff?.pending.length === 1);
      const old = c.seat.handoff.ws, at = c.events.length;
      if (exit === 'close') candidate.ws.terminate();
      else now += exit === 'candidate deadline' ? 4001 : 1001;
      await until(() => !c.seat.handoff);
      assert.equal(desktopConnectionState(c.seat), 'remote');
      assert.equal(c.seat.ws, old);
      assert.ok(c.seat.input.buttons.every(x => x === 0));
      assert.equal(rises(masks(c.events.slice(at)))[0], 0, 'unproved candidate input is discarded');
      assert.equal(c.pc.closed, undefined, 'cancellation retains the old peer');
    });
  }
});

test('lifecycle: reconnect disposes the candidate, peer, input seed and old epoch together', async t => {
  const c = await peerFixture(t, { seedLegacy: true });
  c.peerFrame(0, 1); c.buttons(1, 1);
  const token = await pending(c, 1);
  const seat = c.seat.id, pairing = c.seat.pairingId;
  c.relay.frame({ type: 'state', room: { players: [{ id: 'p1', name: 'Phone', connected: true, link: 'next-incarnation' }] } });
  assert.equal(desktopConnectionState(c.seat), 'remote');
  assert.equal(c.seat.handoff, undefined);
  assert.equal(c.remote.peerDrain(c.rid), null);
  assert.equal(c.remote.inputActivity(c.rid), null);
  assert.equal(c.pc.closed, true);
  assert.ok(c.seat.input.buttons.every(x => x === 0));
  c.fence(token, 2, [edge(0, 2)]);
  c.relay.frame({ type: 'player-event', playerId: 'p1', event: 'peer-buttons', payload: {
    epoch: 'review-epoch', revision: 2, buttons: [edge(0, 2)] } });
  assert.ok(c.seat.input.buttons.every(x => x === 0));
  c.relay.frame({ type: 'device-input', playerId: 'p1', wire: 1, seq: 1, input: maskInput(1) });
  assert.equal(c.seat.input.buttons[0], 1);
  c.relay.frame({ type: 'device-input', playerId: 'p1', wire: 1, seq: 2, input: maskInput(0) });
  assert.equal(c.seat.input.buttons[0], 0);
  assert.equal(c.seat.id, seat); assert.equal(c.seat.pairingId, pairing);
});

test('lifecycle: malformed offers cannot replace a live peer or its ordered history', async t => {
  const c = await peerFixture(t);
  c.peerFrame(0, 1); c.buttons(1, 1);
  const original = c.remote.peerRoute(c.rid), epoch = c.remote.peerDrain(c.rid);
  const malformed = [1, 'peer-drain', {}, null, [1], Array(65).fill('peer-drain')];
  for (const [i, extensions] of malformed.entries()) {
    assert.doesNotThrow(() => c.relay.frame({ type: 'signal', playerId: 'p1', link: 'badmeta' + i, data: {
      description: { type: 'offer', sdp: 'test' }, extensions, peerDrain: { epoch: 'other-epoch' } } }));
    assert.equal(c.remote.peerRoute(c.rid), original);
    assert.deepEqual(c.remote.peerDrain(c.rid), epoch);
    assert.equal(c.seat.input.buttons[0], 1);
  }
  for (const epoch of [1, '', 'space is invalid', 'a'.repeat(65)]) {
    c.relay.frame({ type: 'signal', playerId: 'p1', link: 'badepoch', data: {
      description: { type: 'offer', sdp: 'test' }, extensions: ['peer-drain'], peerDrain: { epoch } } });
    assert.equal(c.remote.peerRoute(c.rid), original);
  }
  assert.equal(c.pcs.length, 1, 'validation precedes SDK transport creation');
});

test('lifecycle: failed and replaced peers close resources while their socket boundary remains transferable', async t => {
  const c = await peerFixture(t); c.peerFrame(0, 1);
  const token = await pending(c);
  c.pc.iceConnectionState = 'failed'; c.pc.connectionState = 'failed'; c.pc.oniceconnectionstatechange();
  assert.equal(c.pc.closed, true);
  assert.ok(Object.values(c.pc.channels).every(x => x.readyState === 'closed'));
  c.relay.frame({ type: 'player-event', playerId: 'p1', event: 'handoff-end', payload: {
    token, seq: 1, epoch: 'review-epoch', revision: 2, buttons: [edge(1, 1), edge(0, 2)], transfer: true } });
  await until(() => !c.seat.handoff);
  assert.equal(desktopConnectionState(c.seat), 'direct');
  assert.equal(rises(masks(c.events))[0], 1);
});

test('lifecycle: peer replacement, removal, leave and stop dispose each owned link', async t => {
  for (const exit of ['remove', 'leave', 'stop']) {
    await t.test(exit, async t => {
      const c = await peerFixture(t);
      const old = c.pc;
      old.iceConnectionState = 'failed'; old.connectionState = 'failed'; old.oniceconnectionstatechange();
      c.relay.frame({ type: 'signal', playerId: 'p1', link: 'newpeer1', data: {
        description: { type: 'offer', sdp: 'test' }, extensions: ['peer-drain'], peerDrain: { epoch: 'new-epoch' } } });
      await until(() => c.pcs.length === 2 && c.pcs[1].localDescription);
      const next = c.pcs[1];
      assert.equal(old.closed, true);
      if (exit === 'remove') c.remote.remove(c.rid);
      else if (exit === 'leave') c.relay.frame({ type: 'state', room: { players: [{ id: 'p1', connected: false }] } });
      else { await pending(c); await c.stop(); assert.equal(c.seat.handoff, undefined); }
      assert.equal(next.closed, true);
      assert.ok(Object.values(next.channels).every(x => x.readyState === 'closed'));
      assert.equal(c.remote.peerDrain(c.rid), null);
    });
  }
});

test('lifecycle: a room opening after stop cannot replace the next start', async t => {
  const requests = [], sockets = [];
  class Socket {
    readyState = 0; listeners = new Map();
    constructor() { sockets.push(this); queueMicrotask(() => { this.readyState = 1; this.emit('open', {}); }); }
    addEventListener(k, fn) { this.listeners.set(k, [...(this.listeners.get(k) || []), fn]); }
    emit(k, frame) { for (const fn of this.listeners.get(k) || []) fn(frame); }
    send(raw) { if (JSON.parse(raw).type === 'hello') queueMicrotask(() => this.emit('message', { data: JSON.stringify({ v: 1, type: 'welcome', role: 'host' }) })); }
    close() { this.readyState = 3; this.emit('close', { code: 1000 }); }
  }
  const remote = createRemote({ relay: 'http://127.0.0.1:49840', WebSocketImpl: Socket,
    fetchImpl: () => new Promise(resolve => requests.push(resolve)) });
  t.after(() => remote.close());
  const response = room => ({ ok: true, json: async () => ({ room, hostToken: 't'.repeat(32),
    endpoint: 'ws://127.0.0.1:49840/relay/ws', joinURL: 'http://127.0.0.1:49840/join' }) });
  remote.start(); assert.equal(requests.length, 1);
  remote.close(); remote.start(); assert.equal(requests.length, 2);
  requests[1](response('NEWROOM')); await until(() => remote.status().state === 'ready');
  requests[0](response('OLDROOM')); await until(() => sockets.length === 2 && sockets[1].readyState === 3);
  assert.equal(remote.status().code, 'NEWROOM');
  assert.equal(remote.status().state, 'ready');
  remote.close(); assert.ok(sockets.every(s => s.readyState === 3));
});

test('lifecycle: retained connection loss releases its hold while the candidate remains bounded', async t => {
  let now = 10000;
  const c = await peerFixture(t, { clock: () => now });
  c.peerFrame(0, 1); c.buttons(1, 1);
  await pending(c, 1);
  const at = c.events.length;
  c.relay.frame({ type: 'state', room: { players: [{ id: 'p1', name: 'Phone', connected: false }] } });
  assert.equal(desktopConnectionState(c.seat), 'candidate');
  assert.equal(c.seat.input.buttons[0], 0);
  assert.equal(c.pc.closed, true);
  assert.equal(c.remote.peerDrain(c.rid), null);
  now += 1001;
  await until(() => !c.seat.handoff && !c.seat.ws);
  assert.equal(desktopConnectionState(c.seat), 'disconnected');
  assert.equal(rises(masks(c.events.slice(at)))[0], 0, 'a lost boundary cannot replay its queued candidate hold');
});

test('lifecycle: a fence may precede direct input and duplicate boundaries cannot repeat its tap', async t => {
  const c = await peerFixture(t); c.peerFrame(0, 1);
  const candidate = await c.candidate({ drain: true, peerDrain: true });
  const token = candidate.frames.find(f => f.type === 'welcome').handoffDrain;
  const at = c.events.length;
  c.fence(token, 2, [edge(1, 1), edge(0, 2)]);
  assert.equal(desktopConnectionState(c.seat), 'candidate');
  assert.equal(c.seat.handoff.ended, true); assert.equal(c.seat.handoff.pending.length, 0);
  c.fence(token, 2, [edge(1, 1), edge(0, 2)]);
  assert.equal(rises(masks(c.events.slice(at)))[0], 1);
  candidate.ws.send(encodeInput(maskInput(0), 1));
  await until(() => !c.seat.handoff);
  assert.equal(desktopConnectionState(c.seat), 'direct');
  assert.equal(rises(masks(c.events.slice(at)))[0], 1);
});

test('lifecycle: a second hello after commit starts a neutral direct incarnation on the same seat', async t => {
  const c = await fixture(t);
  const first = await c.candidate();
  first.ws.send(encodeInput(maskInput(1), 1));
  await until(() => c.seat.input.buttons[0] === 1);
  const seat = c.seat.id, pairing = c.seat.pairingId;
  const second = await c.candidate();
  assert.equal(desktopConnectionState(c.seat), 'direct');
  assert.equal(c.seat.neutral, true); assert.equal(c.seat.input.buttons[0], 0);
  second.ws.send(encodeInput(maskInput(0), 1));
  await until(() => c.seat.wseq === 1);
  assert.equal(c.seat.input.buttons[0], 0);
  assert.equal(c.seat.id, seat); assert.equal(c.seat.pairingId, pairing);
});
