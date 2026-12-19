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
import { createRemote } from '../runtime/remote.mjs';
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







// Activation must fence the last legacy socket input even if the peer opens first.
test('tenth: a hold immediately before activation stays held until its numbered release', async t => {
 const c=await peerFixture(t,{activate:false});
 c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:1,input:maskInput(1)});
 assert.equal(c.seat.input.buttons[0],1);
 c.peerFrame(0,2);
 assert.equal(c.seat.input.buttons[0],1,'unactivated peer cannot release socket input');
 c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'review-epoch',revision:0,buttons:[],begin:true}});
 assert.equal(c.seat.input.buttons[0],1);
 c.buttons(0,1);
 assert.equal(c.seat.input.buttons[0],0);
});

for(const via of ['json','binary']) test(`tenth: candidate failure allows the retained socket to use the same ${via} sequence`,async t=>{
 const c=await peerFixture(t,{modern:false});
 const q=await c.candidate({drain:true,wire:via==='binary'});
 const state=maskInput(1);
 q.ws.send(via==='binary'?encodeInput(state,1):JSON.stringify({v:1,type:'input',seq:1,...state}));
 await until(()=>via==='binary'?c.seat.wseq===1:c.seat.seq===1);
 q.ws.terminate();await until(()=>!c.seat.handoff);
 c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:1,input:state});
 assert.equal(c.seat.input.buttons[0],1);
});

test('tenth: changed epoch on the same link leaves its original history intact',async t=>{
 const c=await peerFixture(t);c.peerFrame(0,1);c.buttons(1,1);
 c.relay.frame({type:'signal',playerId:'p1',link:'review01',data:{description:{type:'offer',sdp:'test'},extensions:['peer-drain'],peerDrain:{epoch:'other'}}});
 assert.equal(c.remote.peerDrain(c.rid).epoch,'review-epoch');
 assert.equal(c.seat.input.buttons[0],1);
 c.buttons(0,2);assert.equal(c.seat.input.buttons[0],0);
});

test('tenth: a gapped or invalid socket transfer changes neither input nor receipt',async t=>{
 const c=await peerFixture(t);c.peerFrame(0,1);c.buttons(1,1);
 const token=await pending(c,0),at=c.events.length;
 const badValues=[null,'1',true,{},-1,2];
 const bad=[{revision:3,buttons:[edge(0,3)]}, ...badValues.map(value=>({revision:2,buttons:[{revision:2,buttons:[value,...Array(15).fill(0)]}]}))];
 for(const b of bad){c.relay.frame({type:'player-event',playerId:'p1',event:'handoff-end',payload:{token,seq:1,epoch:'review-epoch',transfer:true,...b}});assert.ok(c.seat.handoff);assert.equal(c.seat.input.buttons[0],1);assert.equal(c.remote.peerDrain(c.rid).revision,1);}
 assert.deepEqual(c.events.slice(at).filter(e=>['input','neutral'].includes(e.type)),[]);
 c.relay.frame({type:'player-event',playerId:'p1',event:'handoff-end',payload:{token,seq:1,epoch:'review-epoch',revision:2,buttons:[edge(0,2)],transfer:true}});
 assert.equal(c.seat.input.buttons[0],0);assert.equal(c.seat.handoff,undefined);
});

for(const shared of [false,true]) test(`tenth: delayed JSON around activation keeps ${shared?'the shared peer order':'legacy input on the socket'}`,async t=>{
 const c=await peerFixture(t,{activate:false,seedLegacy:false});
 if(shared) c.relay.frame({type:'device-input',playerId:'p1',seq:0,inputSeq:0,inputEpoch:'review-epoch',input:maskInput(0)});
 c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'review-epoch',revision:0,buttons:[],begin:true}});
 // Capture JSON while its activation receipt is in flight; preserve socket FIFO.
 const queued={type:'device-input',playerId:'p1',seq:1,input:{...maskInput(0),axes:[.25,0,0,0]},...(shared?{inputEpoch:'review-epoch',inputSeq:1}:{})};
 c.pc.channels.input.onmessage({data:encodeInput({...maskInput(0),axes:[.75,0,0,0]},2)});
 const current=c.seat.input.axes[0];
 if(shared) assert.ok(current>.7); else assert.equal(current,0,'unidentified socket client promoted before its JSON arrived');
 c.relay.frame(queued);
 assert.equal(c.seat.input.axes[0],shared?current:.25);
 assert.equal(!!c.pc.closed,!shared);
 if(!shared) {
   c.relay.frame({type:'signal',playerId:'p1',link:'legacy02',data:{description:{type:'offer',sdp:'replacement'},extensions:['peer-drain'],peerDrain:{epoch:'new-epoch'}}});
   await until(()=>c.pcs.length===2 && c.pcs[1].localDescription);
   c.pcs[1].oniceconnectionstatechange();
   c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'new-epoch',revision:0,buttons:[],begin:true}});
   assert.equal(c.pcs[1].closed,true,'new contract promoted a socket-only incarnation');
 }
});

test('tenth: delayed legacy JSON hold and release stay on the socket without peer presses',async t=>{
 const c=await peerFixture(t,{modern:false,seedLegacy:false});
 const before=c.events.length;
 c.peerFrame(1,1);c.peerFrame(0,2);
 assert.equal(c.seat.input.buttons[0],0,'snapshot peer promoted without a common socket identity');
 assert.equal(rises(masks(c.events.slice(before)))[0],0,'unidentified peer emitted a native press');
 c.relay.frame({type:'device-input',playerId:'p1',seq:1,input:maskInput(1)});
 c.relay.frame({type:'device-input',playerId:'p1',seq:2,input:maskInput(0)});
 assert.equal(c.pc.closed,true);
 assert.equal(c.seat.input.buttons[0],0);
 assert.equal(rises(masks(c.events.slice(before)))[0],1,'socket hold was duplicated');
});

// A real current JSON-only phone sends on the retained socket until receipt.
// Its first identified packet may follow begin rather than precede the offer.
test('tenth: a shared socket packet completes pending activation and updates its route',async t=>{
 const c=await peerFixture(t,{activate:false,seedLegacy:false});
 c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'review-epoch',revision:0,buttons:[],begin:true}});
 assert.equal(c.remote.peerDrain(c.rid).active,false);
 assert.equal(c.seat.route,'relay');
 c.relay.frame({type:'device-input',playerId:'p1',seq:1,inputSeq:1,inputEpoch:'review-epoch',input:maskInput(0)});
 assert.equal(c.remote.peerDrain(c.rid).active,true);
 assert.equal(c.seat.route,'lan');
 c.pc.channels.input.onmessage({data:encodeInput({...maskInput(0),axes:[.75,0,0,0]},2)});
 assert.ok(c.seat.input.axes[0]>.7);
 assert.notEqual(c.pc.closed,true);
});

test('tenth: a new socket incarnation clears the old legacy promotion block',async t=>{
 const c=await peerFixture(t,{seedLegacy:'json'});
 assert.equal(c.pc.closed,true);
 c.relay.frame({type:'state',room:{players:[{id:'p1',name:'Phone',connected:true,link:'new-socket'}]}});
 c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:0,input:maskInput(0)});
 c.relay.frame({type:'signal',playerId:'p1',link:'newsock1',data:{description:{type:'offer',sdp:'new'},extensions:['peer-drain'],peerDrain:{epoch:'new-socket-epoch'}}});
 await until(()=>c.pcs.length===2 && c.pcs[1].localDescription);
 const pc=c.pcs[1];pc.oniceconnectionstatechange();
 c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'new-socket-epoch',revision:0,buttons:[],begin:true}});
 pc.channels.input.onmessage({data:encodeInput({...maskInput(0),axes:[.75,0,0,0]},1)});
 assert.ok(c.seat.input.axes[0]>.7);
 assert.notEqual(pc.closed,true);
});

test('tenth: a JSON counter without an epoch cannot establish peer packet identity',async t=>{
 const c=await peerFixture(t,{modern:false,seedLegacy:false});
 c.relay.frame({type:'device-input',playerId:'p1',seq:1,inputSeq:1,input:maskInput(0)});
 c.pc.channels.input.onmessage({data:encodeInput({...maskInput(1),axes:[.75,0,0,0]},2)});
 assert.equal(c.seat.input.axes[0],0);
 assert.equal(c.seat.input.buttons[0],0);
});
