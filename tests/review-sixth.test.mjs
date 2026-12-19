import "./support/reserved-ports.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createCompanion } from '../runtime/bridge.mjs';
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



test('sixth: a held socket snapshot must expire while peer activation is pending', async t => {
  const c = await peerFixture(t, {activate:false,seedLegacy:true});
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:1,input:maskInput(1)});
  assert.equal(c.seat.input.buttons[0],1);
  assert.equal(c.remote.peerDrain(c.rid).active,false);
  await pause(1650);
  console.log('PENDING_ACTIVATION_EXPIRY',JSON.stringify({buttons:c.seat.input.buttons,neutral:c.seat.neutral}));
  assert.equal(c.seat.input.buttons[0],0,'input must expire even before peer activation');
});

test('sixth: a new socket incarnation must clear the old held input as well as its epoch', async t => {
  const c = await peerFixture(t);
  c.peerFrame(0,1); c.buttons(1,1);
  const id=c.seat.id;
  c.relay.frame({type:'state',room:{players:[{id:'p1',name:'Phone',connected:true,link:'new-incarnation'}]}});
  assert.equal(c.remote.peerDrain(c.rid),null);
  await pause(1650);
  console.log('RECONNECT_HELD_INPUT',JSON.stringify({buttons:c.seat.input.buttons,neutral:c.seat.neutral,sameSeat:id===c.seat.id}));
  assert.equal(c.seat.input.buttons[0],0,'a new connection must not inherit the old held state');
});

test('sixth guard: seeded SDK tracker eventually releases a reconnected hold', async t => {
  const c = await peerFixture(t, {modern:false});
  c.peerFrame(0,1); // A normal pre-negotiation snapshot creates the SDK tracker.
  c.relay.frame({type:'signal',playerId:'p1',link:'seeded01',data:{description:{type:'offer',sdp:'test'},extensions:['peer-drain'],peerDrain:{epoch:'seeded-epoch'}}});
  c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'seeded-epoch',revision:0,buttons:[],begin:true}});
  c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'seeded-epoch',revision:1,buttons:[edge(1,1)]}});
  c.relay.frame({type:'state',room:{players:[{id:'p1',name:'Phone',connected:true,link:'new-incarnation'}]}});
  await pause(1650);
  assert.equal(c.seat.input.buttons[0],0);
});

test('sixth: peer activation must be able to finish when its first offer follows the direct hello', async t => {
  const c=await peerFixture(t,{modern:false});
  // Remove the legacy fixture peer before the candidate's hello.
  c.relay.frame({type:'signal',playerId:'p1',link:'review01',data:{bye:true}});
  assert.equal(c.remote.peerRoute(c.rid),null);
  const token=await pending(c);
  assert.equal(c.seat.handoff.peer,null);
  c.relay.frame({type:'signal',playerId:'p1',link:'later001',data:{description:{type:'offer',sdp:'test'},extensions:['peer-drain'],peerDrain:{epoch:'late-epoch'}}});
  await until(()=>c.remote.peerDrain(c.rid)?.epoch==='late-epoch');
  c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'late-epoch',revision:0,buttons:[],begin:true}});
  c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'late-epoch',revision:2,buttons:[edge(1,1),edge(0,2)]}});
  c.relay.frame({type:'player-event',playerId:'p1',event:'handoff-end',payload:{token,seq:1,epoch:'late-epoch',revision:2,buttons:[],transfer:true}});
  console.log('LATE_FIRST_PEER_BOUNDARY',JSON.stringify({handoff:!!c.seat.handoff,expectedPeer:c.seat.handoff?.peer,stream:c.remote.peerDrain(c.rid)}));
  assert.equal(!!c.seat.handoff,false,'a valid ordered socket boundary must finish the new stream');
});

test('sixth: malformed legacy wire sequence cannot block the next valid release', async t => {
  const c=await peerFixture(t,{modern:false});
  c.pc.iceConnectionState='failed'; c.pc.oniceconnectionstatechange();
  // First binary-format JSON snapshot comes from a buggy client: values valid, seq invalid.
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:'bad',input:maskInput(1)});
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:1,input:maskInput(1)});
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:2,input:maskInput(0)});
  console.log('INVALID_LEGACY_SEQ',JSON.stringify({buttons:c.seat.input.buttons,neutral:c.seat.neutral}));
  assert.equal(c.seat.input.buttons[0],0,'a malformed sequence cannot poison all subsequent valid input');
});


test('sixth: negotiated socket fallback must accept full-snapshot JSON analog input', async t => {
  const c=await peerFixture(t,{seedLegacy:true});
  c.buttons(1,1);
  c.pc.iceConnectionState='disconnected'; c.pc.oniceconnectionstatechange();
  const input=maskInput(0); input.axes[0]=0.75;
  c.relay.frame({type:'device-input',playerId:'p1',seq:1,input});
  console.log('JSON_SNAPSHOT_FALLBACK',JSON.stringify({input:c.seat.input}));
  assert.equal(c.seat.input.axes[0],0.75,'full-snapshot JSON must update analog input on the retained socket');
  assert.equal(c.seat.input.buttons[0],1,'only ordered records may change the negotiated buttons');
});

test('sixth: valid held-state repeats must recover after a stale release', async t => {
  const c=await peerFixture(t,{seedLegacy:true});
  c.peerFrame(0,1); c.buttons(1,1);
  await pause(1650);
  assert.equal(c.seat.input.buttons[0],0,'the silence should first release the hold');
  const at = c.remote.inputActivity(c.rid).stamp;
  c.buttons(1,1);
  assert.equal(c.seat.input.buttons[0],0,'duplicate control records cannot restore expired input');
  assert.equal(c.remote.inputActivity(c.rid).stamp,at,'duplicate control records cannot refresh activity');
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:1,input:{axes:null,buttons:maskInput(1).buttons}});
  assert.equal(c.remote.inputActivity(c.rid).stamp,at,'invalid repeats cannot refresh activity');
  c.peerFrame(0,1); // InputPacer refreshes a hold by repeating the identical packet.
  c.buttons(1,1); // Even a repeated receipt request must not invent a new revision.
  console.log('REPEATED_HOLD_AFTER_EXPIRY',JSON.stringify({input:c.seat.input,neutral:c.seat.neutral,activity:c.remote.inputActivity(c.rid)}));
  assert.equal(c.seat.input.buttons[0],1,'accepted fresh repeats should restore the current held state');
  assert.equal(c.remote.peerDrain(c.rid).revision,1,'recovery must not replay the journal');
});

test('pending activation without an SDK tracker expires and recovers on a checked repeat', async t => {
  const c=await peerFixture(t,{activate:false});
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:1,input:maskInput(1)});
  assert.equal(c.seat.input.buttons[0],1);
  await pause(1650);
  assert.equal(c.seat.neutral,true);
  assert.deepEqual(c.remote.peerDrain(c.rid),{epoch:'review-epoch',revision:0,active:false});
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:1,input:maskInput(1)});
  assert.equal(c.seat.input.buttons[0],1);
  c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'review-epoch',revision:0,buttons:[],begin:true}});
  assert.equal(c.seat.input.buttons[0],1,'activation preserves the latest accepted socket state');
});

test('a new socket incarnation cancels its candidate and releases before admitting new legacy input', async t => {
  const c=await peerFixture(t);
  c.buttons(1,1); await pending(c,1);
  const id=c.seat.id, pairing=c.seat.pairingId;
  c.relay.frame({type:'state',room:{players:[{id:'p1',name:'Phone',connected:true,link:'new-incarnation'}]}});
  assert.equal(c.seat.handoff,undefined);
  assert.equal(c.seat.remoteId,c.rid); assert.equal(c.seat.neutral,true);
  assert.equal(c.seat.id,id); assert.equal(c.seat.pairingId,pairing);
  const at=c.events.length;
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:1,input:maskInput(1)});
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:2,input:maskInput(0)});
  assert.deepEqual(masks(c.events.slice(at)),[1,0]);
});

test('the first late activation binds once and still rejects a replacement peer', async t => {
  const c=await peerFixture(t,{modern:false});
  c.relay.frame({type:'signal',playerId:'p1',link:'review01',data:{bye:true}});
  const token=await pending(c);
  const offer=(link,epoch)=>c.relay.frame({type:'signal',playerId:'p1',link,data:{description:{type:'offer',sdp:'test'},extensions:['peer-drain'],peerDrain:{epoch}}});
  const begin=epoch=>c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch,revision:0,buttons:[],begin:true}});
  offer('later001','late-first'); await until(()=>c.remote.peerDrain(c.rid)?.epoch==='late-first'); begin('late-first');
  const captured=c.seat.handoff.peer;
  assert.ok(captured);
  offer('later002','replacement'); await until(()=>c.remote.peerDrain(c.rid)?.epoch==='replacement'); begin('replacement');
  assert.equal(c.seat.handoff.peer,captured);
  c.relay.frame({type:'player-event',playerId:'p1',event:'handoff-end',payload:{token,seq:1,epoch:'replacement',revision:0,buttons:[],transfer:true}});
  assert.ok(c.seat.handoff,'a new peer cannot vouch for the captured peer');
});

test('wire sequence validation precedes SDK mutation, while JSON keeps its nonwrapping contract', async t => {
  const c=await peerFixture(t,{modern:false});
  c.pc.iceConnectionState='failed'; c.pc.oniceconnectionstatechange();
  const at=c.events.length;
  for(const seq of ['bad',null,-1,0.5,65536,undefined])
    c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq,input:maskInput(1)});
  assert.deepEqual(masks(c.events.slice(at)),[]);
  c.relay.frame({type:'device-input',playerId:'p1',seq:65536,input:maskInput(1)});
  c.relay.frame({type:'device-input',playerId:'p1',seq:65537,input:maskInput(0)});
  assert.deepEqual(masks(c.events.slice(at)),[1,0]);
});

test('negotiated JSON analog has a separate nonwrapping sequence and preserves ordered buttons', async t => {
  const c=await peerFixture(t);
  c.buttons(1,1);
  c.pc.iceConnectionState='disconnected'; c.pc.oniceconnectionstatechange();
  const json=(seq,axis)=>{const input=maskInput(0);input.axes[0]=axis;c.relay.frame({type:'device-input',playerId:'p1',seq,input});};
  json(70000,.75); const at=c.remote.inputActivity(c.rid).stamp;
  json(69999,-.5); json('bad',-.5);
  assert.equal(c.seat.input.axes[0],.75); assert.equal(c.seat.input.buttons[0],1);
  assert.equal(c.remote.inputActivity(c.rid).stamp,at);
  await pause(1650); assert.equal(c.seat.neutral,true);
  json(70000,.75);
  assert.equal(c.seat.input.axes[0],.75); assert.equal(c.seat.input.buttons[0],1);
  assert.equal(c.remote.peerDrain(c.rid).revision,1);
});

test('expired ordered state rejects stale packets but recovers from a duplicate wire or JSON packet', () => {
  const ordered=new OrderedPeerButtons('recovery');
  ordered.active=true;
  ordered.analog(10,maskInput(0)); ordered.apply(edge(1,1));
  ordered.expired=true; const at=ordered.at;
  assert.equal(ordered.analog(9,maskInput(0)),false);
  assert.equal(ordered.analog(10,{axes:[NaN,0,0,0],buttons:maskInput(0).buttons}),false);
  assert.equal(ordered.at,at); assert.equal(ordered.expired,true);
  assert.equal(ordered.analog(10,maskInput(0)),true);
  assert.equal(ordered.analog(10,maskInput(0)),false);
  assert.equal(ordered.input.buttons[0],1); assert.equal(ordered.revision,1);
  assert.equal(ordered.json(70000,maskInput(0)),true);
  ordered.expired=true;
  assert.equal(ordered.json(70000,maskInput(0)),true);
  assert.equal(ordered.json(70000,maskInput(0)),false);
  assert.equal(ordered.input.buttons[0],1); assert.equal(ordered.seq,10);
});

test('stale release during a candidate handoff recovers from the retained peer refresh', async t => {
  const c=await peerFixture(t);
  c.peerFrame(0,1); c.buttons(1,1);
  await c.candidate({drain:true,peerDrain:true});
  await pause(1650);
  assert.equal(c.seat.neutral,true); assert.ok(c.seat.handoff);
  c.peerFrame(0,1);
  assert.equal(c.seat.input.buttons[0],1); assert.equal(c.seat.neutral,false);
});
