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
    port: 49824, tlsPort: 49825, host: '127.0.0.1', tls, pairings,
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
    relay:'http://127.0.0.1:49940', handlers, WebSocketImpl:RelaySocket, RTCPeerConnectionImpl:PeerConnection,
    fetchImpl:async()=>({ok:true,json:async()=>({room:'OLDROOM',hostToken:'t'.repeat(32),endpoint:'ws://127.0.0.1:49940/relay/ws',joinURL:'http://127.0.0.1:49940/join#v=1&room=OLDROOM&token='+'t'.repeat(32)})})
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

test('review: overlapping button transitions are applied once and in order, never from unordered snapshots',async t=>{
  const c=await peerFixture(t); c.peerFrame(0,1);
  const at=c.events.length;
  c.buttons(1,1);
  // Analog packet 4 contains B and packet 5 contains no buttons. Neither may
  // overtake the A+B transition still queued on ordered control.
  c.peerFrame(2,4); c.peerFrame(0,5);
  assert.deepEqual(rises(masks(c.events.slice(at))),[1,0]);
  const token=await pending(c);
  c.peerFrame(0,6,'control');
  c.peerFrame(3,3);
  c.fence(token,4,[edge(1,1),edge(3,2),edge(2,3),edge(0,4)]);
  const output=masks(c.events.slice(at));
  assert.deepEqual(rises(output),[1,1]);
  assert.deepEqual(output.filter((x,i,a)=>i===0||x!==a[i-1]),[1,3,2,0]);
  assert.equal(!!c.seat.handoff,false);
  console.log('OVERLAPPING_ORDER',JSON.stringify(output));
});

for(const transfer of [false,true])
test(`review: interrupted peer retains its complete tap (${transfer?'socket transfer':'peer fence'})`,async t=>{
  const c=await peerFixture(t); c.peerFrame(0,1); c.buttons(0,1);
  c.pc.iceConnectionState='disconnected';c.pc.oniceconnectionstatechange();
  const token=await pending(c),at=c.events.length;
  c.relay.frame({type:'player-event',playerId:'p1',event:'handoff-end',payload:{token,seq:1,peer:false}});
  assert.ok(c.seat.handoff,'a bare marker cannot silently reset an interrupted stream');
  const payload={token,seq:1,epoch:'review-epoch',revision:3,buttons:[edge(1,2),edge(0,3)]};
  if(transfer)c.relay.frame({type:'player-event',playerId:'p1',event:'handoff-end',payload:{...payload,transfer:true}});
  else c.event('handoff-end',payload);
  assert.deepEqual(masks(c.events.slice(at)),[1,0,0]);
  assert.equal(!!c.seat.handoff,false);
});

test('review: round-2 phone keeps a continuous hold with the new desktop',async t=>{
  let now=10000;const c=await peerFixture(t,{modern:false,clock:()=>now});
  c.peerFrame(1,1,'control');const {ws,frames}=await c.candidate({drain:true});
  const welcome=frames.find(f=>f.type==='welcome'); assert.equal(welcome.peerDrain,undefined);
  const at=c.events.length;ws.send(encodeInput(maskInput(1),1));await until(()=>c.seat.wseq===1);
  c.peerFrame(1,2,'control');
  c.relay.frame({type:'player-event',playerId:'p1',event:'handoff-end',payload:{token:welcome.handoffDrain,seq:0}});
  assert.equal(!!c.seat.handoff,false);
  now+=1100;
  assert.equal(c.events.slice(at).some(e=>e.type==='neutral'),false);
  assert.deepEqual(rises(masks(c.events.slice(at))),[1,0]);
});

for(const route of ['lan','p2p','turn'])for(const overtaken of [false,true])
test(`ordered ${route} tap survives ${overtaken?'newer analog input':'delayed control'}`,async t=>{
  const c=await peerFixture(t,{route}); c.peerFrame(0,1); c.buttons(0,1);
  const token=await pending(c);
  if(overtaken)c.peerFrame(0,5);
  const at=c.events.length;
  c.fence(token,3,[edge(1,2),edge(0,3)]);
  assert.deepEqual(masks(c.events.slice(at)),[1,0,0]);
});

test('socket fallback transfers old revisions before new input and deduplicates late peer copies',async t=>{
  const c=await peerFixture(t);c.peerFrame(0,1);c.buttons(0,1);
  c.pc.iceConnectionState='disconnected';c.pc.oniceconnectionstatechange();
  const at=c.events.length;
  c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'review-epoch',revision:3,buttons:[edge(1,2),edge(0,3)]}});
  c.buttons(1,2);c.buttons(0,3);
  assert.deepEqual(masks(c.events.slice(at)),[1,0]);
  const token=await pending(c);c.fence(token,3,[]);assert.equal(!!c.seat.handoff,false);
});

test('validate every button transition before applying any part of a fence',async t=>{
  const c=await peerFixture(t);c.peerFrame(0,1);c.buttons(0,1);
  const token=await pending(c),at=c.events.length;
  const invalid=[
    [edge(1,2),{revision:3,buttons:[NaN]}], [edge(1,3)], [edge(1,2),edge(0,2)],
    Array.from({length:257},(_,i)=>edge(1,i+2)), [{revision:2,buttons:'bad'}],
    [{revision:2.5,buttons:maskInput(1).buttons}], [{revision:2,buttons:Array(16).fill(2)}],
  ];
  for(const entries of invalid){c.fence(token,3,entries);assert.ok(c.seat.handoff);assert.deepEqual(c.events.slice(at).filter(e=>['input','neutral'].includes(e.type)),[]);}
  c.fence('wrong-token',1,[]);c.fence(token,1,[],'input');
  c.event('handoff-end',{token,seq:1,epoch:'old-epoch',revision:1,buttons:[]});
  assert.ok(c.seat.handoff);c.fence(token,1,[]);assert.equal(!!c.seat.handoff,false);
  const committed=c.events.length;c.buttons(1,2);c.fence(token,2,[edge(1,2)]);c.peerFrame(1,4,'control');assert.equal(c.events.length,committed);
});

test('a replacement peer cannot satisfy an earlier candidate fence',async t=>{
  const c=await peerFixture(t);c.peerFrame(0,1);c.buttons(0,1);const token=await pending(c);
  const old=c.seat.handoff.peer;
  c.relay.frame({type:'signal',playerId:'p1',link:'newlink1',data:{description:{type:'offer',sdp:'new'},extensions:['peer-drain'],peerDrain:{epoch:'replacement-epoch'}}});
  await pause(5);const replacement=c.remote.peerRoute(c.rid);assert.notEqual(old,replacement);
  c.on.event(c.rid,'handoff-end',{token,seq:1,epoch:'replacement-epoch',revision:0,buttons:[]},{peer:replacement});
  assert.ok(c.seat.handoff);
});

test('button identities survive more than one analog sequence window and packet wrap',async t=>{
  const c=await peerFixture(t);c.peerFrame(0,65535);c.buttons(0,1);
  const at=c.events.length;c.peerFrame(1,0);c.peerFrame(3,1);
  for(let seq=2;seq<8200;seq++) c.peerFrame(0,seq);
  c.buttons(1,2);c.buttons(0,3);
  assert.deepEqual(rises(masks(c.events.slice(at))),[1,0]);
  const token=await pending(c);c.fence(token,3,[edge(1,2),edge(0,3)]);
  assert.deepEqual(rises(masks(c.events.slice(at))),[1,0]);assert.equal(!!c.seat.handoff,false);
});

test('old button transfer cannot rewind newer analog values or accept a gap',async t=>{
  const {OrderedPeerButtons}=await import('../runtime/remote.mjs');
  const ordered=new OrderedPeerButtons('epoch');
  const analog=maskInput(3);analog.axes[0]=.75;ordered.analog(9,analog);
  assert.equal(ordered.input.buttons[0],0);
  assert.equal(ordered.accept({epoch:'epoch',revision:2,buttons:[edge(0,2)]}),null);
  const transitions=ordered.accept({epoch:'epoch',revision:2,buttons:[edge(1,1),edge(0,2)]});
  transitions.forEach(x=>ordered.apply(x));assert.equal(ordered.input.axes[0],.75);
  assert.equal(ordered.analog(8,maskInput(1)),false);assert.equal(ordered.input.buttons[0],0);
  assert.deepEqual(ordered.accept({epoch:'epoch',revision:2,buttons:[edge(1,1),edge(0,2)]}),[]);
});
for(const kind of ['trackpad','deck'])
test(`guard: retained relay events cannot use current secure ${kind} controls`,async t=>{
  const decks=createDeckStore(), actions=[];
  const c=await fixture(t,{decks,actionRunner:async action=>{actions.push(action);return {ok:true};}});
  await decks.assign(c.pairing.id,kind==='deck'?{kind:'deck',deckId:'media'}:{kind});
  c.app.helperMessage({type:'system-permission',enabled:true});
  const {ws}=await c.candidate({paused:true,drain:true});
  const at=c.events.length;
  for(const [event,payload] of [
    ['pointer',{dx:20,dy:10}],['scroll',{dx:1,dy:1}],['click',{button:0,down:true}],
    ['trackpad-key',{key:'left'}],['deck-key',{page:'main',key:'play'}]
  ])c.on.event(c.rid,event,payload);
  await pause(20);
  assert.deepEqual(c.events.slice(at).filter(e=>e.type==='system'),[]);
  assert.equal(actions.length,0);
  ws._socket.resume();
  const event=kind==='deck'?'deck-key':'click';
  const payload=kind==='deck'?{page:'main',key:'play'}:{button:0,down:true};
  ws.send(JSON.stringify({v:1,type:'event',event,payload}));
  await until(()=>kind==='deck'?actions.length===1:c.events.slice(at).some(e=>e.type==='system'&&e.action==='click'&&e.down));
  console.log('EVENT_SOURCE',JSON.stringify({kind,retainedEventsBlocked:5,currentSecureEventAccepted:true}));
});


test('a negotiated drain deadline cancels the candidate instead of replaying an unproved hold',async t=>{
  let now=10000;const c=await peerFixture(t,{clock:()=>now});c.peerFrame(0,1);c.buttons(1,1);
  await pending(c,1);const at=c.events.length;
  now+=1100;c.peerFrame(1,2);
  await until(()=>!c.seat.handoff);
  assert.ok(c.seat.ws.remote);assert.equal(c.events.slice(at).some(e=>e.type==='neutral'),false);
  assert.equal(c.seat.input.buttons[0],1);
});

test('binary relay fallback updates analog values without changing ordered buttons',async t=>{
  const {encodeRelayed}=await import('../runtime/sdk/src/wire.mjs');
  const c=await peerFixture(t);c.peerFrame(0,1);c.buttons(1,1);
  c.pc.iceConnectionState='disconnected';c.pc.oniceconnectionstatechange();
  const state=maskInput(0);state.axes[0]=.75;
  c.relay.emit('message',{data:encodeRelayed('p1',encodeInput(state,2))});
  assert.ok(Math.abs(c.seat.input.axes[0]-.75)<.02);assert.equal(c.seat.input.buttons[0],1);
});

test('a full journal transfers in bounded batches, then continues on the socket before its receipt',async t=>{
  const c=await peerFixture(t);c.peerFrame(0,1);
  const {ws,frames}=await c.candidate({drain:true,peerDrain:true});const token=frames.find(f=>f.type==='welcome').handoffDrain;
  ws.send(encodeInput(maskInput(0),1));await until(()=>c.seat.wseq===1);
  const at=c.events.length;
  for(let start=1;start<=256;start+=64){
    const buttons=Array.from({length:64},(_,i)=>edge((start+i)%2,start+i));
    const frame={v:1,type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'review-epoch',revision:start+63,buttons}};
    assert.ok(Buffer.byteLength(JSON.stringify(frame))<16384);c.relay.frame(frame);
  }
  for(let revision=257;revision<=300;revision++)c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'review-epoch',revision,buttons:[edge(revision%2,revision)]}});
  c.relay.frame({type:'player-event',playerId:'p1',event:'handoff-end',payload:{token,seq:1,epoch:'review-epoch',revision:300,buttons:[],transfer:true}});
  assert.equal(!!c.seat.handoff,false);assert.equal(rises(masks(c.events.slice(at)))[0],150);
});


test('peer offer and open channels keep legacy socket taps until the acknowledged activation boundary',async t=>{
  const c=await peerFixture(t,{activate:false}); const at=c.events.length;
  assert.equal(c.remote.peerDrain(c.rid).active,false);
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:1,input:maskInput(1)});
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:2,input:maskInput(0)});
  assert.deepEqual(rises(masks(c.events.slice(at))),[1,0]);
  c.buttons(1,1);assert.deepEqual(rises(masks(c.events.slice(at))),[1,0],'a peer cannot activate the contract ahead of the socket');
  c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'review-epoch',revision:0,buttons:[],begin:true}});
  assert.equal(c.remote.peerDrain(c.rid).active,true);
  c.buttons(1,1);c.buttons(0,2);assert.deepEqual(rises(masks(c.events.slice(at))),[2,0]);
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:3,input:maskInput(1)});
  assert.equal(c.seat.input.buttons[0],0);
});

test('activation after a candidate welcome still requires its complete button boundary',async t=>{
  const c=await peerFixture(t,{activate:false});const token=await pending(c);
  c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'review-epoch',revision:0,buttons:[],begin:true}});
  c.relay.frame({type:'player-event',playerId:'p1',event:'handoff-end',payload:{token,seq:1,peer:true}});
  assert.ok(c.seat.handoff);
  const at=c.events.length;
  c.relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'review-epoch',revision:2,buttons:[edge(1,1),edge(0,2)]}});
  c.relay.frame({type:'player-event',playerId:'p1',event:'handoff-end',payload:{token,seq:1,epoch:'review-epoch',revision:2,buttons:[],transfer:true}});
  assert.deepEqual(masks(c.events.slice(at)),[1,0,0]);assert.equal(!!c.seat.handoff,false);
});
