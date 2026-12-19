import "./support/reserved-ports.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
const evidence = process.env.UPGRADE_EVIDENCE;
import path from 'node:path';
import { WebSocket } from 'ws';
import { createCompanion, desktopConnectionState } from '../runtime/bridge.mjs';
import { localIdentity } from '../runtime/identity.mjs';
import { openPairings } from '../runtime/pairings.mjs';
import { createRemote, OrderedPeerButtons } from '../runtime/remote.mjs';
import { encodeInput, decodeInput } from '../runtime/sdk/src/wire.mjs';
import * as remoteSignals from '../runtime/remote.mjs';
import { validSignal } from '../runtime/sdk/src/peer.mjs';
// Keep the original review regressions loadable against their pre-fix heads.
const validPeerSignal = remoteSignals.validPeerSignal ?? validSignal;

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
  async function candidate({ paused = false, credential = pairing, drain = false, peerDrain = false, wire = true } = {}) {
    const ws = new WebSocket(`wss://127.0.0.1:${address.tlsPort}/ws`, { ca: tls.cert });
    const frames = []; sockets.push(ws);
    ws.on('error', () => {});
    ws.on('message', data => frames.push(JSON.parse(data)));
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    if (paused) ws._socket.pause();
    ws.send(JSON.stringify({ v: 1, type: 'hello', role: 'player', pairing: credential, wire: wire ? 1 : undefined, features: drain ? ["relay-drain", ...(peerDrain ? ["peer-drain"] : [])] : [] }));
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
async function peerFixture(t, {modern = true, activate = true, route = 'lan', seedLegacy = true, monotonic = () => performance.now(), ...options}={}) {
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
    iceConnectionState='connected'; connectionState='connected'; channels={}; candidates=[];
    constructor(){pcs.push(this);}
    createDataChannel(name){return this.channels[name]={readyState:'open',sent:[],send(data){this.sent.push(data);},close(){this.readyState='closed';}};}
    async setRemoteDescription(d){this.remoteDescription=d;}
    async addIceCandidate(c){this.candidates.push(c);}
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
    relay:'http://127.0.0.1:49840', handlers, monotonic, WebSocketImpl:RelaySocket, RTCPeerConnectionImpl:PeerConnection,
    fetchImpl:async()=>({ok:true,json:async()=>({room:'OLDROOM',hostToken:'t'.repeat(32),endpoint:'ws://127.0.0.1:49840/relay/ws',joinURL:'http://127.0.0.1:49840/join#v=1&room=OLDROOM&token='+'t'.repeat(32)})})
  })});
  await until(()=>remote.status().state==='ready');
  const relay=sockets[0];
  relay.frame({type:'state',room:{players:[{id:'p1',name:'Phone',connected:true}]}});
  if(seedLegacy) relay.frame({type:'device-input',playerId:'p1',...(seedLegacy==='json'?{}:{wire:1}),seq:0,input:maskInput(0)});
  relay.frame({type:'signal',playerId:'p1',link:'review01',data:{description:{type:'offer',sdp:'test'}, ...(modern ? {extensions:['peer-drain'],peerDrain:{epoch:'review-epoch'}} : {})}});
  await until(()=>pcs.length && pcs[0].localDescription);
  const pc=pcs[0];pc.oniceconnectionstatechange();
  if(seedLegacy && seedLegacy!=='json') await until(()=>c.seat.route===route);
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






// Snapshot-only clients may retransmit the same checked sequence after silence.
test('ninth: direct JSON repeat recovers the checked hold after silence', async t => {
  let now=10000;
  const c=await fixture(t,{clock:()=>now});
  const q=await c.candidate({wire:false});
  const f={v:1,type:'input',seq:1,...maskInput(1)};
  q.ws.send(JSON.stringify(f));await until(()=>c.seat.input.buttons[0]===1);
  now+=1500;await pause(280);assert.equal(c.seat.input.buttons[0],0);
  q.ws.send(JSON.stringify(f));await pause(30);
  assert.equal(c.seat.input.buttons[0],1,'a valid identical JSON refresh must recover the same hold as binary input');
});

test('ninth: a legacy replacement peer still delivers full snapshots', async t=>{
  const c=await peerFixture(t);c.peerFrame(0,1);c.buttons(1,1);
  c.relay.frame({type:'signal',playerId:'p1',link:'legacy02',data:{description:{type:'offer',sdp:'test'}}});
  await until(()=>c.pcs.length===2 && c.pcs[1].localDescription);
  const pc=c.pcs[1];pc.oniceconnectionstatechange();
  pc.channels.input.onmessage({data:encodeInput(maskInput(0),2)});
  assert.equal(c.seat.input.buttons[0],0,'full snapshots from the newly negotiated legacy peer must release the previous hold');
});

for (const format of ['binary', 'json-new-sequence']) test(`ninth control: ${format} recovers after silence`,async t=>{
  let now=10000;const c=await fixture(t,{clock:()=>now});const q=await c.candidate({wire:format==='binary'});
  const send=seq=>q.ws.send(format==='binary'?encodeInput(maskInput(1),seq):JSON.stringify({v:1,type:'input',seq,...maskInput(1)}));
  send(1);await until(()=>c.seat.input.buttons[0]===1);now+=1500;await pause(280);assert.equal(c.seat.input.buttons[0],0);
  send(format==='binary'?1:2);await until(()=>c.seat.input.buttons[0]===1);
});

for (const via of ['peer','socket']) test(`ninth: a valid legacy contract replacement cannot blackhole ${via} buttons`,async t=>{
  const c=await peerFixture(t);c.peerFrame(0,1);c.buttons(1,1);
  c.relay.frame({type:'signal',playerId:'p1',link:'legacy03',data:{description:{type:'offer',sdp:'test'}}});
  await until(()=>c.pcs.length===2 && c.pcs[1].localDescription);
  const pc=c.pcs[1];pc.oniceconnectionstatechange();
  if(via==='peer')pc.channels.input.onmessage({data:encodeInput(maskInput(0),2)});
  else {pc.iceConnectionState='disconnected';pc.oniceconnectionstatechange();c.relay.frame({type:'device-input',playerId:'p1',seq:1,input:maskInput(0)});}
  assert.equal(c.seat.input.buttons[0],0,'the accepted full-snapshot contract must be usable');
});

for (const bad of [null,{},'one',-1,2]) test(`ninth control: invalid JSON button ${JSON.stringify(bad)} cannot refresh or poison the seat`,async t=>{
  const c=await fixture(t);const q=await c.candidate();q.ws.send(JSON.stringify({v:1,type:'input',seq:1,...maskInput(1)}));await until(()=>c.seat.input.buttons[0]===1);
  const f={v:1,type:'input',seq:1,...maskInput(1)};f.buttons[0]=bad;
  q.ws.send(JSON.stringify(f));await until(()=>q.ws.readyState===3);
  assert.equal(c.seat.input.buttons[0],0);assert.ok([...c.seat.input.axes,...c.seat.input.buttons].every(Number.isFinite));
});

for(const common of [false,true]) test(`ninth: JSON fallback when input sending fails but peer remains open (${common?'shared identity control':'compatible legacy identity'})`,async t=>{
  const c=await peerFixture(t);c.peerFrame(0,1);c.buttons(1,1);
  // The sender entered fallback because sendInput returned false; ICE and the
  // reliable channel can still be open. A round-7 JSON sender has no inputSeq.
  const snapshot={...maskInput(1),axes:[.75,0,0,0]};
  c.relay.frame({type:'device-input',playerId:'p1',seq:1,...(common?{inputEpoch:'review-epoch',inputSeq:2}:{}),input:snapshot});
  assert.equal(c.seat.input.axes[0],.75,'the working JSON fallback must carry movement even when the old peer still reports open');
});

function rand(seed){return n=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return(seed>>>0)%n;};}
const compress=states=>states.filter((x,i)=>i===0||x!==states[i-1]);
test('ninth model: 64 schedules preserve every delivered transition through duplicated batches and fences',async t=>{
  for(let seed=1;seed<=64;seed++){
    const c=await peerFixture(t);const random=rand(seed);c.peerFrame(0,1);const at=c.events.length;
    const changes=[];let previous=0;
    for(let r=1;r<=24;r++){
      let next;do{next=random(4);}while(next===previous);previous=next;changes.push(edge(next,r));
    }
    // Full prefixes may race across the two ordered routes. A valid larger
    // prefix must deliver every intermediate transition, including short taps.
    const cuts=[3,7,13,18];
    for(let i=cuts.length-1;i>=0;i--){
      const r=cuts[random(cuts.length)];const payload={epoch:'review-epoch',revision:r,buttons:changes.slice(0,r)};
      if(random(2))c.event('peer-buttons',payload);else c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload});
    }
    const token=await pending(c,0);
    // Bad fences cannot advance the revision or consume the candidate.
    const before=c.remote.peerDrain(c.rid).revision;
    for(const invalid of [null,{},'1',-1,2]){
      const bad=changes.map(e=>({...e,buttons:e.buttons.slice()}));bad.at(-1).buttons[0]=invalid;
      c.fence(token,24,bad);assert.ok(c.seat.handoff);assert.equal(c.remote.peerDrain(c.rid).revision,before);
    }
    if(random(2))c.fence(token,24,changes);
    else c.relay.frame({type:'player-event',playerId:'p1',event:'handoff-end',payload:{token,seq:1,epoch:'review-epoch',revision:24,buttons:changes,transfer:true}});
    await until(()=>!c.seat.handoff);
    const expected=compress([...changes.map(e=>e.buttons[0]|e.buttons[1]<<1),0]);
    assert.deepEqual(compress(masks(c.events.slice(at))),expected,`lost or repeated transition; seed ${seed}`);
    assert.equal(desktopConnectionState(c.seat),'direct');await c.stop();
  }
});


for (const wire of [false,true]) test(`repeat identity is immutable on direct ${wire?'binary':'JSON'} input`,async t=>{
  let now=10000;const c=await fixture(t,{clock:()=>now}),q=await c.candidate({wire});
  const send=held=>q.ws.send(wire?encodeInput(maskInput(held),1):JSON.stringify({v:1,type:'input',seq:1,...maskInput(held)}));
  send(1);await until(()=>c.seat.input.buttons[0]===1);
  const at=c.seat.lastInput;
  now+=100;send(0);await pause(15);assert.equal(c.seat.lastInput,at);assert.equal(c.seat.input.buttons[0],1);
  now+=1400;await pause(280);assert.equal(c.seat.input.buttons[0],0);
  send(0);await pause(15);assert.equal(c.seat.input.buttons[0],0);assert.equal(c.seat.lastInput,at);
  send(1);await until(()=>c.seat.input.buttons[0]===1);assert.equal(c.seat.lastInput,now);
});

for(const modern of [false,true]) for(const route of ['peer','wire-json','json','shared-json']) {
  if (!modern && route==='shared-json') continue;
  test(`checked repeats recover on ${modern?'ordered':'legacy'} remote ${route}`,async t=>{
    let now=10000;const c=await peerFixture(t,{modern,clock:()=>now,monotonic:()=>now});
    const original=maskInput(modern?0:1), changed={...original,axes:[.75,0,0,0]};
    const send=value=>route==='peer'?c.pc.channels.input.onmessage({data:encodeInput(value,1)}):
      c.relay.frame({type:'device-input',playerId:'p1',seq:1,...(route==='wire-json'?{wire:1}:route==='shared-json'?{inputEpoch:'review-epoch',inputSeq:1}:{}),input:value});
    send(original);if(modern)c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'review-epoch',revision:1,buttons:[edge(1,1)]}});
    assert.equal(c.seat.input.buttons[0],1);
    const at=c.remote.inputActivity(c.rid).stamp;
    now+=100;send(changed);assert.equal(c.remote.inputActivity(c.rid).stamp,at);assert.equal(c.seat.input.axes[0],0);
    now+=1400;await pause(280);assert.equal(c.seat.input.buttons[0],0);
    send(changed);assert.equal(c.seat.input.buttons[0],0);assert.equal(c.remote.inputActivity(c.rid).stamp,at);
    send(original);assert.equal(c.seat.input.buttons[0],1);assert.equal(c.remote.inputActivity(c.rid).stamp,now);
    if(modern)assert.equal(c.remote.peerDrain(c.rid).revision,1,'recovery replayed a numbered transition');
  });
}

test('complete malformed signals leave the peer, history and activity unchanged',async t=>{
  const c=await peerFixture(t);c.peerFrame(0,1);c.buttons(1,1);
  const peer=c.remote.peerRoute(c.rid),stream=c.remote.peerDrain(c.rid),at=c.remote.inputActivity(c.rid);
  const bad=[
    ...[null,[],true,1,'answer'].map(description=>({description})),
    ...[null,[],true,1,'ice'].map(candidate=>({candidate})),
    {candidate:{candidate:7}},{candidate:{candidate:'x',sdpMid:7}},{candidate:{candidate:'x',sdpMid:'x'.repeat(257)}},
    ...[-1,65536,1.5,true,'0'].map(sdpMLineIndex=>({candidate:{candidate:'x',sdpMLineIndex}})),
    {candidate:{candidate:'é'.repeat(256)}},{candidate:{candidate:'x'},padding:'x'.repeat(6000)},
    {description:{type:'offer',sdp:'ok'},candidate:{candidate:'x'}},
    {description:{type:'offer',sdp:'ok'},bye:true},
    {description:{type:'offer',sdp:'é'.repeat(3000)}},
    {description:{type:'offer',sdp:'ok'},extensions:null},
    {description:{type:'offer',sdp:'ok'},peerDrain:{epoch:7}},
    {bye:1},{bye:'true'},{bye:true,extensions:[7]},
  ];
  for(const data of bad){
    assert.equal(validPeerSignal(data),false,JSON.stringify(data).slice(0,120));
    c.relay.frame({type:'signal',playerId:'p1',link:data.candidate && !data.description?'review01':'badwhole',data});
    assert.equal(c.pc.candidates.length,0,'rejected candidate changed native negotiation');
    assert.equal(c.remote.peerRoute(c.rid),peer);assert.deepEqual(c.remote.peerDrain(c.rid),stream);assert.deepEqual(c.remote.inputActivity(c.rid).stamp,at.stamp);
  }
  c.relay.frame({type:'signal',playerId:'p1',link:'badwhole',data:{description:{type:'answer',sdp:'ok'}}});
  c.relay.frame({type:'signal',playerId:'p1',link:'BAD LINK',data:{description:{type:'offer',sdp:'ok'}}});
  assert.equal(c.remote.peerRoute(c.rid),peer);assert.deepEqual(c.remote.peerDrain(c.rid),stream);
  for(const data of [{candidate:{candidate:'x',sdpMid:null,sdpMLineIndex:null}},{candidate:{candidate:'é'.repeat(255),sdpMLineIndex:65535}},{bye:true},
    {description:{type:'offer',sdp:'ok'},extensions:['peer-drain'],peerDrain:{epoch:'valid'}}]) assert.equal(validPeerSignal(data),true);
});

test('same-contract replacement preserves revision and blocks silent renegotiation',async t=>{
  const c=await peerFixture(t);c.peerFrame(0,1);c.buttons(1,1);const before=c.remote.peerDrain(c.rid);
  c.relay.frame({type:'signal',playerId:'p1',link:'review01',data:{description:{type:'offer',sdp:'test'}}});
  assert.deepEqual(c.remote.peerDrain(c.rid),before);assert.equal(c.pcs.length,1);
  c.relay.frame({type:'signal',playerId:'p1',link:'modern02',data:{description:{type:'offer',sdp:'test'},extensions:['peer-drain'],peerDrain:{epoch:'review-epoch'}}});
  await until(()=>c.pcs.length===2&&c.pcs[1].localDescription);c.pcs[1].oniceconnectionstatechange();
  assert.deepEqual(c.remote.peerDrain(c.rid),before);
  c.pcs[1].channels.control.onmessage({data:Buffer.from(JSON.stringify({type:'event',event:'peer-buttons',payload:{epoch:'review-epoch',revision:2,buttons:[edge(0,2)]}}))});
  assert.equal(c.seat.input.buttons[0],0);assert.equal(c.remote.peerDrain(c.rid).revision,2);
});

test('a socket-only rejected offer cannot install ordered buttons',async t=>{
  const c=await peerFixture(t,{activate:false,seedLegacy:'json'});
  assert.equal(c.pc.closed,true,'legacy JSON must keep its socket-only contract');
  c.peerFrame(1,1);assert.equal(c.seat.input.buttons[0],0);
  c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'review-epoch',revision:0,buttons:[],begin:true}});
  c.peerFrame(1,1);assert.equal(c.seat.input.buttons[0],0);
  c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'review-epoch',revision:1,buttons:[edge(1,1)]}});
  assert.equal(c.seat.input.buttons[0],0,'a rejected epoch cannot own socket button events');
  assert.equal(c.remote.peerDrain(c.rid),null,'rejected negotiation cannot install an ordered receiver');
  c.relay.frame({type:'device-input',playerId:'p1',seq:1,input:maskInput(1)});
  assert.equal(c.seat.input.buttons[0],1,'the existing JSON receiver still accepts new socket input');
  assert.equal(c.pc.closed,true);
});

for(const first of ['binary','json']) test(`shared repeat preserves its first accepted state across ${first} precision`,()=>{
  let now=10000;
  const raw={axes:[-.25,.75,-1,1],buttons:maskInput(0x8001).buttons};raw.buttons[6]=.25;raw.buttons[7]=.75;
  const wire=decodeInput(encodeInput(raw,1)).input;
  const stream=new OrderedPeerButtons('precision',undefined,()=>now);stream.active=true;
  const receive=(format,state)=>format==='json'?stream.json(99,state,1):stream.analog(1,state);
  assert.equal(receive(first,first==='json'?raw:wire),true);
  stream.apply({revision:1,buttons:wire.buttons});
  const accepted=structuredClone(stream.input);stream.expired=true;now+=1500;
  assert.equal(receive(first==='json'?'binary':'json',first==='json'?wire:raw),true);
  assert.deepEqual(stream.input,accepted,'a shared repeat must restore the accepted state at its original precision');
  assert.equal(stream.revision,1);
  const at=stream.at;now+=100;
  const changed={...raw,axes:[-.5,...raw.axes.slice(1)]};
  assert.equal(stream.json(99,changed,1),false);assert.equal(stream.at,at);assert.deepEqual(stream.input,accepted);
});
