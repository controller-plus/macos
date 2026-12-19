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


test('fifth crash: malformed relay analog poisons the watchdog after a valid fence', async t=>{
 const c=await peerFixture(t); c.peerFrame(0,1); c.buttons(0,1);
 const token=await pending(c,1);
 c.relay.frame({type:'device-input',playerId:'p1',wire:1,seq:2,input:{axes:null,buttons:maskInput(0).buttons}});
 c.fence(token,2,[edge(1,2)]);
 await pause(400);
 assert.ok(Array.isArray(c.seat.input.axes));
 assert.equal(!!c.seat.handoff,false);
 assert.equal(c.seat.input.buttons[0],1);
 await pause(1250);
 assert.equal(c.seat.neutral,true,'the watchdog still releases input after the malformed packet and fence');
 assert.deepEqual(c.seat.input,maskInput(0));
});
