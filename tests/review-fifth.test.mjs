import "./support/reserved-ports.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { X509Certificate } from 'node:crypto';
const { createCompanion } = await import(process.env.REVIEW_BRIDGE || '../runtime/bridge.mjs');
import { localIdentity } from '../runtime/identity.mjs';
import { openPairings } from '../runtime/pairings.mjs';
import { memoryPhoneSettings } from '../runtime/phone-settings.mjs';
import { createDeckStore } from '../runtime/decks.mjs';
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
  t.after(async () => {
    sockets.forEach(ws => ws.terminate());
    await app.close(); await fs.rm(dir, { recursive: true, force: true });
  });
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
  return { dir, tls, pairings, app, on, calls, events, seat, rid, pairing, candidate, owner };
}


const maskInput = mask => ({axes:[0,0,0,0],buttons:Array.from({length:16},(_,i)=>mask & (1<<i) ? 1 : 0)});
async function peerFixture(t, {modern = true, activate = true, route = 'lan', ...options}={}) {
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
  relay.frame({type:'device-input',playerId:'p1',wire:1,seq:0,input:maskInput(0)});
  relay.frame({type:'signal',playerId:'p1',link:'review01',data:{description:{type:'offer',sdp:'test'}, ...(modern ? {extensions:['peer-drain'],peerDrain:{epoch:'review-epoch'}} : {})}});
  await until(()=>pcs.length && pcs[0].localDescription);
  const pc=pcs[0];pc.oniceconnectionstatechange();
  await until(()=>c.seat.route===route);
  const peerFrame=(mask,seq,channel='input')=>pc.channels[channel].onmessage({data:encodeInput(maskInput(mask),seq)});
  const event=(event,payload,channel='control')=>pc.channels[channel].onmessage({data:Buffer.from(JSON.stringify({type:'event',event,payload}))});
  const buttons=(mask,revision)=>event('peer-buttons',{epoch:'review-epoch',revision,buttons:[edge(mask,revision)]});
  const fence=(token,revision,changes=[],channel='control')=>event('handoff-end',{token,seq:1,epoch:'review-epoch',revision,buttons:changes},channel);
  if(modern && activate) relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'review-epoch',revision:0,buttons:[],begin:true}});
  return {...c,remote,relay,pc,peerFrame,fence,buttons,event};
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


test('fifth: negotiated held input must still expire without new input', async t => {
  const c = await peerFixture(t);
  await c.owner({action:'mode',playerId:c.seat.id,mode:'wasd'});
  c.app.helperMessage({type:'system-permission',enabled:true});
  const state=maskInput(0); state.axes[0]=1;
  const at=c.events.length;
  c.pc.channels.input.onmessage({data:encodeInput(state,1)});
  await pause(1650);
  const keys=c.events.slice(at).filter(e=>e.type==='system'&&e.action==='key');
  console.log('STALE_ORDERED',JSON.stringify({axis:c.seat.input.axes[0],neutral:c.seat.neutral,keys,heartbeats:c.events.slice(at).filter(e=>e.type==='system-heartbeat').length}));
  assert.ok(keys.some(e=>e.down===false),'stale ordered input must release the held game key');
});

test('fifth: a new socket incarnation must clear the old ordered epoch before legacy input', async t => {
  const c = await peerFixture(t);
  c.peerFrame(0, 100); c.buttons(0, 1);
  const at = c.events.length;
  // RelayRoom recognizes a changed per-connection link while keeping the seat connected.
  c.relay.frame({type:'state',room:{players:[{id:'p1',name:'Phone',connected:true,link:'new-socket-incarnation'}]}});
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:1,input:maskInput(1)});
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:2,input:maskInput(0)});
  console.log('RESUME_EPOCH', JSON.stringify({drain:c.remote.peerDrain(c.rid),after:masks(c.events.slice(at))}));
  assert.equal(rises(masks(c.events.slice(at)))[0], 1, 'a tap before fresh peer negotiation must survive resume');
});

test('fifth guard: legacy held input does expire', async t => {
  const c = await peerFixture(t,{modern:false});
  c.peerFrame(1, 1);
  await pause(1650);
  assert.equal(c.seat.input.buttons[0],0);
});

test('fifth: rejected relay analog must not poison a valid button fence', async t => {
  const c=await peerFixture(t);c.peerFrame(0,1);c.buttons(0,1);
  const token=await pending(c);
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:2,input:{axes:null,buttons:maskInput(0).buttons}});
  assert.deepEqual(c.seat.input.axes,[0,0,0,0], 'the bridge initially rejects malformed analog input');
  c.fence(token,2,[edge(1,2)]);
  console.log('POISONED_FENCE',JSON.stringify({axes:c.seat.input.axes,handoff:!!c.seat.handoff,revision:c.remote.peerDrain(c.rid)?.revision ?? null}));
  assert.ok(Array.isArray(c.seat.input.axes),'a valid button record cannot smuggle rejected axes into the seat');
  assert.deepEqual(c.seat.input,maskInput(0));
  assert.equal(!!c.seat.handoff,false,'the checked fence completes the handoff');
});

test('invalid snapshots cannot change ordered values, sequence, or freshness', () => {
  const ordered = new OrderedPeerButtons('checked-epoch');
  const held = maskInput(1); held.axes[0] = 0.5;
  assert.equal(ordered.legacy(1,held),true);
  const at = ordered.at;
  const invalid = [null, {}, {axes:null,buttons:held.buttons},
    {...held,axes:[0,0,0]}, {...held,axes:[NaN,0,0,0]}, {...held,axes:[Infinity,0,0,0]},
    {...held,axes:['1',0,0,0]}, {...held,buttons:Array(16).fill(null)},
    {...held,buttons:[]}, {...held,buttons:Array(16).fill(false)}];
  for (const input of invalid) for (const route of ['analog','legacy']) {
    assert.equal(ordered[route](2,input),false);
    assert.equal(ordered.seq,1); assert.equal(ordered.at,at);
    assert.deepEqual(ordered.input,held);
  }
  // Accepted snapshots are copied and normalized, including constructor seeds.
  held.axes[0] = 1;
  assert.equal(ordered.input.axes[0],0.5);
  const seeded = new OrderedPeerButtons('seed',{axes:null,buttons:held.buttons});
  assert.deepEqual(seeded.input,maskInput(0));
  ordered.analog(2,{axes:[3,-4,0,0],buttons:Array(16).fill(2)});
  assert.deepEqual(ordered.input,{axes:[1,-1,0,0],buttons:maskInput(1).buttons});
});

test('negotiated hold stays fresh through repeated input, a drain, and direct handoff', async t => {
  const c = await peerFixture(t);
  c.peerFrame(0,1); c.buttons(1,1);
  const at = c.events.length;
  for (let i=0;i<4;i++) { await pause(350); c.peerFrame(0,1); }
  assert.equal(c.seat.input.buttons[0],1,'duplicate analog packets refresh the held ordered buttons');
  const candidate = await c.candidate({drain:true,peerDrain:true});
  const token = candidate.frames.find(f=>f.type==='welcome').handoffDrain;
  candidate.ws.send(encodeInput(maskInput(1),1)); await until(()=>c.seat.wseq===1);
  for (let i=0;i<2;i++) { await pause(350); c.peerFrame(0,1); }
  c.fence(token,1);
  assert.equal(!!c.seat.handoff,false);
  for (let i=0;i<4;i++) { await pause(350); candidate.ws.send(encodeInput(maskInput(1),1)); }
  assert.equal(c.seat.input.buttons[0],1);
  assert.equal(c.events.slice(at).some(e=>e.type==='neutral'),false);
  assert.ok(masks(c.events.slice(at)).every(mask=>mask===1),'the hold never drops during a working handoff');
});

test('repeated malformed socket input cannot keep a negotiated hold alive', async t => {
  const c = await peerFixture(t);
  c.peerFrame(0,1); c.buttons(1,1);
  const at = c.events.length;
  for (let i=0;i<5;i++) {
    await pause(350);
    c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:2,input:{axes:null,buttons:maskInput(1).buttons}});
  }
  assert.equal(c.seat.input.buttons[0],0);
  assert.equal(c.seat.neutral,true);
  // Freshness now reaches the native helper while the original hold is still
  // within its window. Once it expires, rejected traffic cannot restore it.
  const output=c.events.slice(at), released=output.findIndex(e=>e.type==='neutral');
  assert.ok(released>=0,'silent authoritative input releases');
  assert.ok(masks(output.slice(released)).every(mask=>mask===0),'rejected input never restores the expired hold');
});

test('a changed relay link starts legacy input before a fresh negotiated epoch', async t => {
  const c = await peerFixture(t);
  c.peerFrame(0,100); c.buttons(0,1);
  c.relay.frame({type:'state',room:{players:[{id:'p1',name:'Phone',connected:true}]}});
  assert.equal(c.remote.peerDrain(c.rid).revision,1,'an unchanged roster preserves the current stream');
  c.relay.frame({type:'state',room:{players:[{id:'p1',name:'Phone',connected:true,link:'old-connection'}]}});
  const seatID = c.seat.id;
  const at = c.events.length;
  c.relay.frame({type:'state',room:{players:[{id:'p1',name:'Phone',connected:true,link:'new-connection'}]}});
  assert.equal(c.remote.peerDrain(c.rid),null);
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:1,input:maskInput(1)});
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:2,input:maskInput(0)});
  // A late packet or control record from the retired peer cannot alter the new stream.
  c.peerFrame(1,101); c.buttons(1,2);
  assert.deepEqual(masks(c.events.slice(at)),[1,0]);
  assert.equal(c.seat.id,seatID); assert.equal(c.app.seats.size,1);
  c.relay.frame({type:'signal',playerId:'p1',link:'review02',data:{description:{type:'offer',sdp:'test'},extensions:['peer-drain'],peerDrain:{epoch:'fresh-epoch'}}});
  await until(()=>c.remote.peerDrain(c.rid)?.epoch==='fresh-epoch');
  c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'fresh-epoch',revision:0,buttons:[],begin:true}});
  c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'review-epoch',revision:2,buttons:[edge(1,2)]}});
  assert.equal(c.remote.peerDrain(c.rid).revision,0);
  c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'fresh-epoch',revision:1,buttons:[edge(1,1)]}});
  assert.equal(c.seat.input.buttons[0],1);
});

for (const modern of [false,true])
test(`malformed input cannot poison ${modern?'pending activation':'legacy socket input'}`, async t => {
  const c = await peerFixture(t,{modern,activate:false});
  c.pc.iceConnectionState='failed'; c.pc.oniceconnectionstatechange();
  const at=c.events.length;
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:1,input:maskInput(1)});
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:500,input:{axes:null,buttons:maskInput(0).buttons}});
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:2,input:maskInput(0)});
  assert.deepEqual(masks(c.events.slice(at)),[1,0],'rejected input cannot advance a tracker or hide a later release');
  assert.deepEqual(c.seat.input,maskInput(0));
  if (modern) {
    c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'review-epoch',revision:0,buttons:[],begin:true}});
    c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'review-epoch',revision:1,buttons:[edge(1,1)]}});
    assert.deepEqual(c.seat.input,maskInput(1),'activation inherits only checked analog input');
  }
});
