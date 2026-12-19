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
async function peerFixture(t, {modern = true, activate = true, route = 'lan', seedLegacy = true, seedSequence = 0, ...options}={}) {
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
  if(seedLegacy) relay.frame({type:'device-input',playerId:'p1',wire:1,seq:seedSequence,input:maskInput(0)});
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





for (const [name, description] of [
  ['missing SDP', {type:'offer'}],
  ['numeric SDP', {type:'offer',sdp:1}],
  ['oversized SDP', {type:'offer',sdp:'x'.repeat(6100)}],
]) test(`eighth: ${name} must not replace a checked live stream`, async t => {
  const c=await peerFixture(t); c.peerFrame(0,1); c.buttons(1,1);
  const original=c.remote.peerRoute(c.rid), stream=c.remote.peerDrain(c.rid);
  c.relay.frame({type:'signal',playerId:'p1',link:'badbase1',data:{description,
    extensions:['peer-drain'],peerDrain:{epoch:'replacement-epoch'}}});
  console.log('INVALID_BASE_SIGNAL',JSON.stringify({name,oldClosed:!!c.pc.closed,peerCount:c.pcs.length,
    stream:c.remote.peerDrain(c.rid)}));
  assert.equal(c.remote.peerRoute(c.rid),original,'an offer rejected by the shared signal validator must not retire the current peer');
  assert.deepEqual(c.remote.peerDrain(c.rid),stream,'invalid signaling must preserve the contiguous revision');
});

test('eighth: an older peer analog packet must not rewind newer JSON fallback movement', async t => {
  const c=await peerFixture(t,{seedLegacy:true}); c.peerFrame(0,1); c.buttons(1,1);
  // Packet 2 was captured before the interruption but has not reached the desktop yet.
  const earlier=maskInput(0); earlier.axes[0]=0.25;
  const late=encodeInput(earlier,2);
  c.pc.iceConnectionState='disconnected'; c.pc.oniceconnectionstatechange();
  const newer=maskInput(0); newer.axes[0]=0.75;
  c.relay.frame({type:'device-input',playerId:'p1',seq:1,input:newer});
  assert.equal(c.seat.input.axes[0],0.75);
  c.pc.channels.input.onmessage({data:late});
  console.log('JSON_PEER_ANALOG_ORDER',JSON.stringify({axes:c.seat.input.axes,button:c.seat.input.buttons[0]}));
  assert.equal(c.seat.input.buttons[0],1,'analog reordering must never change ordered buttons');
  assert.equal(c.seat.input.axes[0],0.75,'the previously sent peer packet must not replace later socket movement');
});

test('eighth: queued candidate input cannot refresh a silent retained hold', async t => {
  let now=10000;
  const c=await peerFixture(t,{clock:()=>now}); c.peerFrame(0,1); c.buttons(1,1);
  const activity=c.remote.inputActivity.bind(c.remote);
  c.remote.inputActivity=id=>{const a=activity(id); return a && {...a,age:now-10000};};
  const candidate=await c.candidate({drain:true,peerDrain:true});
  // Candidate input arrives before expiry and is queued without a fence.
  now+=900;
  candidate.ws.send(encodeInput(maskInput(0),1));
  await until(()=>c.seat.handoff?.pending.length===1);
  now+=600;
  await pause(300);
  console.log('CANDIDATE_FRESHNESS',JSON.stringify({hold:c.seat.input.buttons[0],lastInput:c.seat.lastInput,
    now,oldAge:c.remote.inputActivity(c.rid)?.age,queued:c.seat.handoff?.pending.length}));
  assert.equal(desktopConnectionState(c.seat),'candidate');
  assert.equal(c.seat.input.buttons[0],0,'only accepted retained-route input can refresh its delivered hold');
});

test('eighth: a retained seat reconnect cancels its departed candidate before installing the new socket', async t => {
  let now=10000;
  const c=await peerFixture(t,{clock:()=>now});c.peerFrame(0,1);c.buttons(1,1);
  await pending(c);
  c.relay.frame({type:'state',room:{players:[{id:'p1',name:'Phone',connected:false}]}});
  assert.equal(c.seat.input.buttons[0],0,'the disconnected old owner releases');
  c.relay.frame({type:'state',room:{players:[{id:'p1',name:'Phone',connected:true,link:'new-socket'}]}});
  const afterJoin=desktopConnectionState(c.seat), freshSocket=c.seat.ws;
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:1,input:maskInput(1)});
  assert.equal(c.seat.input.buttons[0],1,'the new connection can initially deliver input');
  now+=4100;
  c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:2,input:maskInput(1)});
  await pause(300);
  console.log('REJOIN_WITH_DEPARTED_CANDIDATE',JSON.stringify({afterJoin,afterDeadline:desktopConnectionState(c.seat),
    freshSocketClosed:freshSocket.readyState===3,hasHandoff:!!c.seat.handoff,remoteId:c.seat.remoteId}));
  assert.equal(afterJoin,'remote','a reconnect must leave the previous candidate state');
  assert.equal(c.seat.ws,freshSocket,'the previous candidate deadline must not close the fresh remote connection');
});

for (const repeat of [true,false]) test(`eighth: healthy held input refreshes the native helper (${repeat?'duplicate':'advancing'} packet sequence)`, async t => {
  const nativeTrace=[];const start=performance.now();
  const c=await peerFixture(t,{onEvent:e=>nativeTrace.push({ms:performance.now()-start,...e})});
  c.peerFrame(0,1);c.buttons(1,1);c.peerFrame(1,2);
  const heldAt=performance.now()-start;
  for(let i=0;i<5;i++){await pause(300);c.peerFrame(1,repeat?2:i+3);}
  const end=performance.now()-start;
  const held=nativeTrace.filter(e=>e.type==='input' && e.buttons[0]===1);
  const lastAge=end-held.at(-1).ms;
  const steadyNativeFrames=held.length;
  if(repeat) c.peerFrame(1,3); // A later stick update should not re-press an already held button.
  const replay=nativeTrace.filter(e=>e.type==='input' && e.buttons[0]===1);
  if (evidence) await fs.writeFile(path.join(evidence, `native-hold-${repeat?'duplicate':'advancing'}.json`),
    JSON.stringify({duration:end-heldAt,events:replay.map(e=>({...e,ms:e.ms-heldAt}))},null,2));
  console.log('NATIVE_HELD_REFRESH',JSON.stringify({repeat,held:c.seat.input.buttons[0],neutral:c.seat.neutral,
    activityAge:c.remote.inputActivity(c.rid)?.age,steadyNativeFrames,replayedNativeFrames:replay.length,lastNativeAge:lastAge}));
  assert.equal(c.seat.input.buttons[0],1);
  assert.ok(lastAge<1000,'accepted phone refreshes must reach the helper before its one-second input watchdog');
});

test('eighth: healthy direct binary repeats refresh the native helper', async t => {
  const nativeTrace=[];const start=performance.now();
  const c=await fixture(t,{onEvent:e=>nativeTrace.push({ms:performance.now()-start,...e})});
  const candidate=await c.candidate();
  candidate.ws.send(encodeInput(maskInput(1),1));await until(()=>c.seat.wseq===1);
  const heldAt=performance.now()-start;
  for(let i=0;i<5;i++){await pause(300);candidate.ws.send(encodeInput(maskInput(1),1));}
  await pause(10);
  const end=performance.now()-start;
  const held=nativeTrace.filter(e=>e.type==='input' && e.buttons[0]===1);
  if (evidence) await fs.writeFile(path.join(evidence, 'native-hold-direct.json'),JSON.stringify({duration:end-heldAt,events:held.map(e=>({...e,ms:e.ms-heldAt}))},null,2));
  console.log('NATIVE_DIRECT_REFRESH',JSON.stringify({held:c.seat.input.buttons[0],neutral:c.seat.neutral,nativeFrames:held.length,lastNativeAge:end-held.at(-1).ms}));
  assert.equal(c.seat.input.buttons[0],1);
  assert.ok(end-held.at(-1).ms<1000,'direct refresh suppression must not trip the native helper watchdog');
});

test('eighth guard: queued JSON candidate input does not refresh a silent retained hold', async t => {
  let now=10000;
  const c=await peerFixture(t,{clock:()=>now});c.peerFrame(0,1);c.buttons(1,1);
  const activity=c.remote.inputActivity.bind(c.remote);
  c.remote.inputActivity=id=>{const a=activity(id);return a && {...a,age:now-10000};};
  const candidate=await c.candidate({drain:true,peerDrain:true});now+=900;
  candidate.ws.send(JSON.stringify({v:1,type:'input',seq:1,...maskInput(0)}));
  await until(()=>c.seat.handoff?.pending.length===1);now+=600;await pause(300);
  assert.equal(c.seat.input.buttons[0],0);
});

test('shared JSON identity orders both routes through fallback, promotion and sequence wrap', async t => {
  const c=await peerFixture(t,{seedSequence:65533});c.buttons(1,1);
  const peer=(seq,axis)=>c.pc.channels.input.onmessage({data:encodeInput({...maskInput(0),axes:[axis,0,0,0]},seq)});
  const json=(inputSeq,axis,inputEpoch='review-epoch')=>c.relay.frame({type:'device-input',playerId:'p1',seq:70000+inputSeq,
    inputSeq,inputEpoch,input:{...maskInput(0),axes:[axis,0,0,0]}});
  peer(65534,.25);
  // A send can fail while WebRTC still reports open. JSON must work then too.
  json(65535,.75);peer(65534,.25);assert.equal(c.seat.input.axes[0],.75);
  peer(0,-.5);const newer=c.seat.input.axes[0];json(65535,.75);
  assert.equal(c.seat.input.axes[0],newer);
  const at=c.remote.inputActivity(c.rid).stamp;
  json(1,.9,'departed-epoch');assert.equal(c.remote.inputActivity(c.rid).stamp,at);
  assert.equal(c.seat.input.axes[0],newer);assert.equal(c.seat.input.buttons[0],1);
});

test('legacy JSON socket authority survives peer replacement without comparing counters', async t => {
  const c=await peerFixture(t);c.buttons(1,1);c.peerFrame(0,1);
  c.pc.iceConnectionState='disconnected';c.pc.oniceconnectionstatechange();
  c.relay.frame({type:'device-input',playerId:'p1',seq:90000,input:{...maskInput(0),axes:[.75,0,0,0]}});
  c.pc.channels.input.onmessage({data:encodeInput({...maskInput(0),axes:[.25,0,0,0]},2)});
  assert.equal(c.seat.input.axes[0],.75);
  assert.equal(c.pc.closed,true,'unorderable legacy takeover retires the old peer');
  c.pc.iceConnectionState='connected';c.pc.oniceconnectionstatechange();
  c.pc.channels.input.onmessage({data:encodeInput({...maskInput(0),axes:[.25,0,0,0]},2)});
  assert.equal(c.seat.input.axes[0],.75,'reopening ICE cannot revive a packet captured before fallback');
  c.relay.frame({type:'signal',playerId:'p1',link:'freshpeer',data:{description:{type:'offer',sdp:'test'},
    extensions:['peer-drain'],peerDrain:{epoch:'review-epoch'}}});
  await until(()=>c.pcs.length===2 && c.pcs[1].localDescription);
  const promoted=c.pcs[1];promoted.oniceconnectionstatechange();
  promoted.channels.input.onmessage({data:encodeInput({...maskInput(0),axes:[-.5,0,0,0]},3)});
  const axis=c.seat.input.axes[0];
  c.relay.frame({type:'device-input',playerId:'p1',seq:90001,input:{...maskInput(0),axes:[.75,0,0,0]}});
  assert.equal(c.seat.input.axes[0],axis);assert.equal(c.seat.input.buttons[0],1);
});
