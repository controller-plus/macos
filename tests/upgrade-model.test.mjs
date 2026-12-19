import "./support/reserved-ports.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createCompanion, desktopConnectionState } from '../runtime/bridge.mjs';
import { createRemote } from '../runtime/remote.mjs';
import { openPairings } from '../runtime/pairings.mjs';
import { encodeInput } from '../runtime/sdk/src/wire.mjs';

// No network, native input or wall-clock sleeps. The real bridge, adapter and
// SDK receive the generated traffic. This scheduler also counts owned timers.
class Clock {
  now = 10000; serial = 0; tasks = new Map();
  add(fn, delay, interval = false) {
    const task = { id: ++this.serial, at: this.now + Math.max(1, delay || 0), fn,
      interval: interval ? delay : 0, unref() { return this; } };
    this.tasks.set(task.id, task); return task;
  }
  advance(ms) {
    const end = this.now + ms;
    for (;;) {
      const task = [...this.tasks.values()].sort((a,b) => a.at-b.at || a.id-b.id)[0];
      if (!task || task.at > end) break;
      this.now = task.at;
      if (task.interval) task.at += task.interval; else this.tasks.delete(task.id);
      task.fn();
    }
    this.now = end;
  }
  install() {
    const saved = Object.fromEntries(['setTimeout','clearTimeout','setInterval','clearInterval'].map(k => [k,globalThis[k]]));
    globalThis.setTimeout = (fn,ms) => this.add(fn,ms);
    globalThis.setInterval = (fn,ms) => this.add(fn,ms,true);
    globalThis.clearTimeout = globalThis.clearInterval = task => this.tasks.delete(task?.id);
    return () => Object.assign(globalThis,saved);
  }
}
class Socket extends EventEmitter {
  readyState = 1; secure = true; local = true; frames = [];
  send(raw) { if (this.readyState === 1) this.frames.push(JSON.parse(raw)); }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.emit('close'); }
  terminate() { this.close(); }
  packet(raw) { this.emit('message', typeof raw === 'string' ? raw : Buffer.from(raw), typeof raw !== 'string'); }
}
class Server extends EventEmitter {
  static current;
  constructor() { super(); Server.current = this; }
  close(done) { done(); }
}
const input = (mask, axis = 0) => ({ axes:[axis,0,0,0], buttons:Array.from({length:16},(_,i) => mask >> i & 1) });
const mask = buttons => buttons.reduce((n,x,i) => n | (x >= .5 ? 1 << i : 0),0);
const settle = async () => { for (let i=0;i<12;i++) await Promise.resolve(); };
function random(seed) { return n => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) % n; }; }

test('3,000 seeded connection runs agree with the delivery and ownership model', async () => {
  const only = process.env.UPGRADE_SEED ? Number(process.env.UPGRADE_SEED) : null;
  const seeds = only === null ? Array.from({length:3000},(_,i) => i+1) : [only];
  for (const seed of seeds) {
    const rng = random(seed), clock = new Clock(), restore = clock.install(), trace = [];
    let app, remote, relay, currentPC, seat, incarnation = 0, stopped = false;
    const peers = [], sockets = [], delayed = [], pairings = await openPairings(null, {now:()=>clock.now});
    const pairing = pairings.create({device:'model'});
    let nativeMask = 0, nativeAt = -Infinity, nativeValues=Array(16).fill(0); const nativeHistory=[];
    const model = { live:false, mode:'remote', last:null, axis:0, buttons:0, at:-Infinity, revision:0,
      values:Array(16).fill(0), history:[], sentRevision:0, outSeq:rng(65536), candidate:null, expired:false, directSeen:10000, needsRemoval:false };
    class RelaySocket {
      readyState = 0; listeners = new Map();
      constructor() { relay = this; queueMicrotask(() => {this.readyState=1;this.emit('open',{});}); }
      addEventListener(k,fn) { this.listeners.set(k,[...(this.listeners.get(k)||[]),fn]); }
      emit(k,data) { this.listeners.get(k)?.forEach(fn=>fn(data)); }
      frame(f) { this.emit('message',{data:JSON.stringify({v:1,...f})}); }
      send(raw) { if (JSON.parse(raw).type === 'hello') queueMicrotask(() => {
        this.frame({type:'welcome',role:'host',room:'MODEL'});this.frame({type:'state',room:{players:[]}});
      }); }
      close() { this.readyState=3;this.emit('close',{code:1000}); }
    }
    class Peer {
      iceConnectionState = 'connected'; connectionState = 'connected'; channels = {}; closed = false;
      failControl = false; candidates = [];
      constructor() { peers.push(this); currentPC=this; }
      createDataChannel(name) { const pc=this;return this.channels[name] = { readyState:'open', send() {if(name==='control' && pc.failControl)throw Error('generated send failure');}, close() {this.readyState='closed';} }; }
      async setRemoteDescription(d) { this.remoteDescription=d; }
      async addIceCandidate(c) { this.candidates.push(c); }
      async createAnswer() { return {type:'answer',sdp:'model'}; }
      async setLocalDescription(d) { this.localDescription=d; }
      async getStats() { return new Map(); }
      close() { this.closed=true; }
    }
    const refSnapshot = (seq, axis, buttons, direct = false) => {
      if (model.last !== null && seq !== model.last && !(((seq-model.last)&65535) < 32768)) return;
      if (seq !== model.last) { model.axis=axis; if (direct) { model.buttons=buttons; model.values=input(buttons).buttons; } }
      model.last=seq;model.at=clock.now;model.expired=false;
    };
    const refEdges = payload => {
      if (payload.epoch !== 'epoch'+incarnation || payload.revision < model.revision) return;
      for (const edge of payload.buttons) if (edge.revision > model.revision) {
        assert.equal(edge.revision,model.revision+1);model.revision=edge.revision;
        model.buttons=mask(edge.buttons);model.values=edge.buttons.slice();model.at=clock.now;model.expired=false;
      }
    };
    const commit = () => {
      const h=model.candidate;
      if (!h?.ended || !h.pending.length) return;
      model.candidate=null;model.live=false;model.mode='direct';model.last=null;model.needsRemoval=true;
      for (const p of h.pending) refSnapshot(p.seq,p.axis,p.buttons,true);
    };
    const deliver = p => {
      trace.push(['deliver',p.kind,p.gen,p.seq ?? p.payload?.revision]);
      const owned = !stopped && p.gen===incarnation;
      const historyAt=nativeHistory.length, expected=[];
      let expectedValue=nativeValues.slice();
      const validFence=p.kind==='fence' && owned && model.live && model.candidate && p.payload.token===model.candidate.token;
      const expectValues=values=>{if(values.some((v,i)=>v!==expectedValue[i]))expected.push(values.slice());expectedValue=values.slice();};
      if(validFence) {
        for(const edge of p.payload.buttons) if(edge.revision>model.revision)expectValues(edge.buttons);
        if(model.candidate.pending.length)for(const queued of model.candidate.pending)expectValues(input(queued.buttons).buttons);
      }
      if(p.kind==='buttons' && owned && model.live) for(const edge of p.payload.buttons) if(edge.revision>model.revision) {
        if(edge.buttons.some((v,i)=>v!==expectedValue[i])) expected.push(edge.buttons.slice());
        expectedValue=edge.buttons.slice();
      }
      if (p.kind === 'direct') {
        p.socket.packet(encodeInput(input(p.buttons,p.axis),p.seq));
        if (owned && p.socket.readyState===1 && (model.candidate?.socket===p.socket || model.mode==='direct' && seat.ws===p.socket)) {
          model.directSeen=clock.now;
          if (model.candidate) { model.candidate.pending.push(p);commit(); }
          else refSnapshot(p.seq,p.axis,p.buttons,true);
        }
      } else if (p.kind === 'peer' || p.kind === 'socket') {
        if (p.kind === 'peer') p.pc.channels.input.onmessage({data:encodeInput(input(0,p.axis),p.seq)});
        else relay.frame({type:'device-input',playerId:'p1',seq:p.jsonSeq,inputSeq:p.seq,inputEpoch:'epoch'+p.gen,input:input(0,p.axis)});
        if (owned && model.live && (p.kind==='socket' || p.pc===currentPC && !p.pc.closed && p.pc.iceConnectionState==='connected')) refSnapshot(p.seq,p.axis,0);
      } else {
        const event=p.kind==='fence'?'handoff-end':'peer-buttons';
        relay.frame({type:'player-event',playerId:'p1',event,payload:p.payload});
        if (owned && model.live) {
          if (p.kind==='buttons') refEdges(p.payload);
          else if (model.candidate && p.payload.token===model.candidate.token) {refEdges(p.payload);model.candidate.ended=true;commit();}
        }
      }
      if(p.kind==='buttons') assert.deepEqual(nativeHistory.slice(historyAt),expected,'one batch delivered the wrong complete button-transition sequence');
      if(validFence) assert.deepEqual(nativeHistory.slice(historyAt),expected,'fence replay duplicated or omitted an intermediate transition');
    };
    const check = () => {
      const age=clock.now-model.at, window=model.mode==='direct'?1000:1200;
      if (age>window+250 || stopped || !model.live && model.mode!=='direct') {
        assert.equal(mask(seat.input.buttons),0,'silent/departed connection held input');
        assert.equal(nativeMask,0,'native output outlived authoritative input');
      } else if (!model.expired && age<=window) {
        assert.equal(mask(seat.input.buttons),model.buttons,'delivered buttons');
        assert.deepEqual(seat.input.buttons,model.values,'fractional buttons changed');
        assert.ok(Math.abs(seat.input.axes[0]-model.axis)<1e-9,'older analog input overrode authority');
        assert.equal(nativeMask,model.buttons,'fresh hold disappeared at native output');
      }
      assert.equal(desktopConnectionState(seat), stopped?'disconnected':model.candidate?'candidate':model.mode==='direct'?'direct':model.live?'remote':'disconnected');
    };
    const reconnect = async () => {
      // A committed takeover removes the relay player. Deliver that ordered
      // roster update before a later join can reuse the relay seat id.
      if(model.needsRemoval){relay.frame({type:'state',room:{players:[]}});model.needsRemoval=false;}
      incarnation++; model.live=true;model.mode='remote';model.candidate=null;model.last=null;
      model.buttons=0;model.values=Array(16).fill(0);model.axis=0;model.at=-Infinity;model.revision=0;model.sentRevision=0;model.history=[];model.expired=false;
      relay.frame({type:'state',room:{players:[{id:'p1',name:'Model',connected:true,link:'socket'+incarnation}]}});
      relay.frame({type:'device-input',playerId:'p1',wire:1,seq:model.outSeq&65535,input:input(0)});
      model.last=model.outSeq&65535;model.at=clock.now;
      relay.frame({type:'signal',playerId:'p1',link:'peerlink'+incarnation,data:{description:{type:'offer',sdp:'model'},extensions:['peer-drain'],peerDrain:{epoch:'epoch'+incarnation}}});
      await settle(); currentPC.oniceconnectionstatechange();
      const offeredSeat=[...app.seats.values()][0];
      currentPC.channels.input.onmessage({data:encodeInput(input(1,.75),(model.outSeq+1)&65535)});
      assert.equal(offeredSeat.input.axes[0],0,'unactivated peer supplied analog input');
      assert.equal(mask(offeredSeat.input.buttons),0,'unactivated peer supplied buttons');
      currentPC.channels.control.onmessage({data:Buffer.from(JSON.stringify({type:'event',event:'peer-buttons',payload:{epoch:'epoch'+incarnation,revision:0,buttons:[],begin:true}}))});
      assert.equal(remote.peerDrain('MODEL:p1').active,false,'peer begin activated a socket contract');
      const validSequence=remote.inputActivity('MODEL:p1').seq;
      for (const value of [null,true,'1',{},[]]) {
        const malformed=input(0);malformed.axes[0]=value;
        relay.frame({type:'device-input',playerId:'p1',wire:1,seq:(validSequence+17)&65535,input:malformed});
        assert.equal(remote.inputActivity('MODEL:p1').seq,validSequence,'malformed snapshot advanced packet identity');
      }
      relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'epoch'+incarnation,revision:0,buttons:[],begin:true}});
      // Rejected batches cannot advance the receipt boundary, even when bridge
      // normalization would hide an out-of-range value at the final seat.
      for(const payload of [
        {epoch:'epoch'+incarnation,revision:2,buttons:[{revision:2,buttons:input(1).buttons}]},
        ...[2,-1,null,true,'1',{}].map(value=>({epoch:'epoch'+incarnation,revision:1,buttons:[{revision:1,buttons:[value,...Array(15).fill(0)]}]}))
      ]) {
        relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload});
        assert.equal(remote.peerDrain('MODEL:p1').revision,0,'bad batch advanced the contiguous receipt');
        assert.equal(mask(offeredSeat.input.buttons),0,'bad batch supplied a button');
      }
      const sameLink=remote.peerDrain('MODEL:p1');
      const acceptedDescription=currentPC.remoteDescription;
      relay.frame({type:'signal',playerId:'p1',link:'peerlink'+incarnation,data:{description:{type:'offer',sdp:'model'}}});
      await settle();
      assert.equal(currentPC.remoteDescription,acceptedDescription,'same-link contract reoffer reached native negotiation');
      assert.deepEqual(remote.peerDrain('MODEL:p1'),sameLink,'same-link reoffer changed the contract');
      seat=[...app.seats.values()][0];
      // Invalid offers must not replace an owner or its input contract.
      const beforePeer=remote.peerRoute('MODEL:p1'), beforeStream=remote.peerDrain('MODEL:p1');
      const invalidSignals=[...[{type:'offer'},{type:'offer',sdp:1},{type:'offer',sdp:'x'.repeat(6100)}].map(description=>
        ({description,extensions:['peer-drain'],peerDrain:{epoch:'invalid-epoch'}})),
        {candidate:{candidate:'ice',sdpMid:7}},{candidate:{candidate:'ice',sdpMLineIndex:true}},
        {description:{type:'offer',sdp:'ok'},candidate:{candidate:'ice'}}];
      for(const data of invalidSignals) {
        relay.frame({type:'signal',playerId:'p1',link:data.candidate && !data.description?'peerlink'+incarnation:'invalid1',data});
        assert.equal(remote.peerRoute('MODEL:p1'),beforePeer,'invalid offer changed the peer owner');
        assert.deepEqual(remote.peerDrain('MODEL:p1'),beforeStream,'invalid offer changed the stream');
        assert.equal(currentPC.candidates.length,0,'invalid candidate reached native negotiation');
      }
    };
    try {
      app=createCompanion({port:49888,host:'127.0.0.1',startHelper:false,clock:()=>clock.now,pairings,WebSocketServerImpl:Server,
        asset:async()=>Buffer.from('model'),onEvent:e=>{
          if(e.type==='input'){nativeMask=mask(e.buttons);nativeAt=clock.now;}
          if(e.type==='neutral'||e.type==='remove')nativeMask=0;
          const values=e.type==='input'?e.buttons:['neutral','remove'].includes(e.type)?Array(16).fill(0):null;
          if(values && values.some((v,i)=>v!==nativeValues[i])) {nativeValues=values.slice();nativeHistory.push(nativeValues);}
        },remote:handlers=>remote=createRemote({relay:'http://127.0.0.1:49889',clock:()=>clock.now,monotonic:()=>clock.now,
          handlers:{...handlers,join:(id,name,info)=>handlers.join(id,name,{...info,pairing:pairing.id})},WebSocketImpl:RelaySocket,RTCPeerConnectionImpl:Peer,
          fetchImpl:async()=>({ok:true,json:async()=>({room:'MODEL',hostToken:'t'.repeat(32),endpoint:'ws://127.0.0.1:49889/ws',joinURL:'http://127.0.0.1:49889/join#v=1&room=MODEL&token='+'t'.repeat(32)})})})});
      remote.start();await settle();await reconnect();
      currentPC.iceConnectionState='failed';currentPC.oniceconnectionstatechange();
      assert.equal(currentPC.closed,true,'failed peer retained native resources after SDK removed it');
      await reconnect();
      // Generate the activation-receipt race for both packet identity shapes,
      // including snapshot-only peers. No peer observation can establish the
      // socket's format: its last JSON may still be queued behind begin.
      for (const modern of [true,false]) {
        for (const shared of modern ? [false,true] : [false]) {
          incarnation++;
          relay.frame({type:'state',room:{players:[{id:'p1',name:'Model',connected:true,link:'socket'+incarnation}]}});
          const epoch='epoch'+incarnation;
          relay.frame({type:'signal',playerId:'p1',link:'race'+incarnation,data:{description:{type:'offer',sdp:'model'},...(modern?{extensions:['peer-drain'],peerDrain:{epoch}}:{})}});
          await settle();const pc=currentPC;pc.oniceconnectionstatechange();
          if(!modern) relay.frame({type:'device-input',playerId:'p1',seq:0,inputSeq:0,input:input(0)});
          if(shared) relay.frame({type:'device-input',playerId:'p1',seq:0,inputEpoch:epoch,inputSeq:0,input:input(0)});
          if(modern) relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch,revision:0,buttons:[],begin:true}});
          const held=1<<rng(16), olderAxis=[-.25,.25][rng(2)], laterAxis=[-.75,.75][rng(2)];
          const pending={type:'device-input',playerId:'p1',seq:1,input:input(held,olderAxis),...(shared?{inputEpoch:epoch,inputSeq:1}:{})};
          const historyAt=nativeHistory.length;
          pc.channels.input.onmessage({data:encodeInput(input(held,laterAxis),2)});
          pc.channels.input.onmessage({data:encodeInput(input(0,laterAxis),3)});
          const latest=seat.input.axes[0];
          assert.equal(mask(seat.input.buttons),0,'unidentified snapshot peer supplied buttons');
          if(shared) assert.ok(Math.abs(latest)>.7); else {
            assert.equal(latest,0,'unidentified JSON client promoted while its receipt was in flight');
            assert.deepEqual(nativeHistory.slice(historyAt),[],'unidentified peer emitted native transitions');
          }
          relay.frame(pending);
          assert.equal(seat.input.axes[0],shared?latest:olderAxis,'delayed JSON violated its route contract');
          assert.equal(!!pc.closed,!shared,'legacy JSON must remain socket-only');
          if(!shared) {
            if(modern) relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch,revision:1,buttons:[{revision:1,buttons:input(0).buttons}]}});
            else relay.frame({type:'device-input',playerId:'p1',seq:2,input:input(0,olderAxis)});
            assert.equal(mask(seat.input.buttons),0,'socket release was lost');
            relay.frame({type:'signal',playerId:'p1',link:'pin'+incarnation,data:{description:{type:'offer',sdp:'model'},extensions:['peer-drain'],peerDrain:{epoch:'replacement'+incarnation}}});
            await settle();currentPC.oniceconnectionstatechange();
            relay.frame({type:'player-event',playerId:'p1',event:'peer-buttons',payload:{epoch:'replacement'+incarnation,revision:0,buttons:[],begin:true}});
            assert.equal(currentPC.closed,true,'replacement contract forgot socket-only ownership');
          }
        }
      }
      await reconnect();
      // A candidate captures one peer, even if the socket later accepts another
      // link with the same epoch and revision. Its token cannot bind that link.
      const capturedCandidate=(()=>{
        const ws=new Socket();sockets.push(ws);Server.current.emit('connection',ws);
        ws.packet(JSON.stringify({v:1,type:'hello',role:'player',pairing,wire:1,features:['relay-drain','peer-drain']}));
        ws.packet(encodeInput(input(0),1));return ws;
      })();
      const capturedToken=capturedCandidate.frames.find(f=>f.type==='welcome').handoffDrain;
      relay.frame({type:'signal',playerId:'p1',link:'swap'+incarnation,data:{description:{type:'offer',sdp:'model'},extensions:['peer-drain'],peerDrain:{epoch:'epoch'+incarnation}}});
      await settle();currentPC.oniceconnectionstatechange();
      relay.frame({type:'player-event',playerId:'p1',event:'handoff-end',payload:{token:capturedToken,seq:1,epoch:'epoch'+incarnation,revision:0,buttons:[],transfer:true}});
      assert.ok(seat.handoff,'replacement peer consumed another peer candidate boundary');
      capturedCandidate.close();await reconnect();
      // Every seed includes the race windows that forty-eight random actions
      // alone rarely hit: queued input just before expiry, and leave/rejoin.
      const beginCandidate=()=>{
        const ws=new Socket();sockets.push(ws);Server.current.emit('connection',ws);
        ws.packet(JSON.stringify({v:1,type:'hello',role:'player',pairing,wire:1,features:['relay-drain','peer-drain']}));
        const welcome=ws.frames.find(f=>f.type==='welcome');assert.ok(welcome);
        model.candidate={socket:ws,token:welcome.handoffDrain,pending:[],ended:false,deadline:clock.now+4000};
        model.directSeen=clock.now;return ws;
      };
      deliver({kind:'peer',gen:incarnation,seq:++model.outSeq&65535,axis:0,pc:currentPC});
      model.sentRevision=1;model.history=[{revision:1,buttons:input(1).buttons}];
      deliver({kind:'buttons',gen:incarnation,payload:{epoch:'epoch'+incarnation,revision:1,buttons:model.history.slice()}});
      const queued=beginCandidate();clock.advance(900);
      model.candidate.drainDeadline=clock.now+1000;
      deliver({kind:'direct',socket:queued,gen:incarnation,seq:1,axis:0,buttons:0});
      clock.advance(600);model.expired=true;check();
      queued.close();model.candidate=null;await reconnect();
      beginCandidate();
      relay.frame({type:'state',room:{players:[{id:'p1',name:'Model',connected:false,link:'socket'+incarnation}]}});
      model.live=false;model.buttons=0;model.values=Array(16).fill(0);model.axis=0;model.at=-Infinity;
      await reconnect();check();
      // Shared identities are absent on compatible JSON-only fallback.
      const retiring=currentPC;
      retiring.iceConnectionState='disconnected';retiring.oniceconnectionstatechange();
      const recent=input(0,.75);
      relay.frame({type:'device-input',playerId:'p1',seq:1,input:recent});
      assert.equal(seat.input.axes[0],.75);assert.equal(retiring.closed,true,'legacy JSON did not retire its unorderable peer');
      retiring.iceConnectionState='connected';retiring.oniceconnectionstatechange();
      retiring.channels.input.onmessage({data:encodeInput(input(0,.25),2)});
      assert.equal(seat.input.axes[0],.75,'retired peer rewound legacy JSON fallback');
      await reconnect();
      model.outSeq=0;await reconnect();
      // Round 9: a negotiated offer/answer replacement may change contracts,
      // but the previous ordered filter must not survive the new legacy link.
      deliver({kind:'peer',gen:incarnation,seq:1,axis:0,pc:currentPC});
      model.sentRevision=1;model.history=[{revision:1,buttons:input(1).buttons}];
      deliver({kind:'buttons',gen:incarnation,payload:{epoch:'epoch'+incarnation,revision:1,buttons:model.history.slice()}});
      // The same accepted peer identity recovers history after expiry; changed
      // duplicates cannot refresh activity or resurrect a different snapshot.
      const stamp=remote.inputActivity('MODEL:p1').stamp;
      clock.advance(1500);assert.equal(mask(seat.input.buttons),0);
      currentPC.channels.input.onmessage({data:encodeInput(input(0,.75),1)});
      assert.equal(remote.inputActivity('MODEL:p1').stamp,stamp);assert.equal(mask(seat.input.buttons),0);
      currentPC.channels.input.onmessage({data:encodeInput(input(0),1)});
      assert.equal(mask(seat.input.buttons),1,'peer repeat did not recover ordered buttons');
      // JSON preserves source precision, while wire-1 quantizes axes and
      // triggers. A shared identity must compare those actual encoded values.
      const rawPrecision=input(0,-.25);rawPrecision.buttons[6]=.25;rawPrecision.buttons[7]=.75;
      currentPC.channels.input.onmessage({data:encodeInput(rawPrecision,2)});
      const binaryAxis=seat.input.axes[0];clock.advance(1500);
      relay.frame({type:'device-input',playerId:'p1',seq:99000,inputSeq:2,inputEpoch:'epoch'+incarnation,input:rawPrecision});
      assert.equal(seat.input.axes[0],binaryAxis,'raw JSON precision rejected an identical wire identity');
      assert.equal(mask(seat.input.buttons),1);
      const rawJson=input(0,.75);rawJson.buttons[6]=.75;
      relay.frame({type:'device-input',playerId:'p1',seq:99001,inputSeq:3,inputEpoch:'epoch'+incarnation,input:rawJson});
      clock.advance(1500);
      currentPC.channels.input.onmessage({data:encodeInput(rawJson,3)});
      assert.equal(seat.input.axes[0],.75,'wire repeat changed or failed to recover the accepted JSON state');
      assert.equal(mask(seat.input.buttons),1);
      relay.frame({type:'signal',playerId:'p1',link:'legacy01',data:{description:{type:'offer',sdp:'model'}}});
      await settle();currentPC.oniceconnectionstatechange();
      currentPC.channels.input.onmessage({data:encodeInput(input(0),1)});
      assert.equal(seat.input.buttons[0],0,'legacy replacement kept an ordered filter');
      assert.equal(remote.peerDrain('MODEL:p1'),null);
      await reconnect();
      // An input send can fail while ICE remains open. Compatible JSON on the
      // ordered socket establishes takeover; no independent counters are mixed.
      const stillOpen=currentPC;
      relay.frame({type:'device-input',playerId:'p1',seq:1,input:input(0,.75)});
      assert.equal(seat.input.axes[0],.75,'open peer blackholed compatible fallback');
      assert.equal(stillOpen.closed,true,'compatible fallback retained peer authority');
      await reconnect();
      const direct=beginCandidate();
      deliver({kind:'direct',socket:direct,gen:incarnation,seq:1,axis:0,buttons:0});
      deliver({kind:'fence',gen:incarnation,payload:{token:model.candidate.token,seq:1,epoch:'epoch'+incarnation,revision:0,buttons:[],transfer:true}});
      const binaryHold=input(1<<rng(16));direct.packet(encodeInput(binaryHold,2));
      clock.advance(1500);assert.equal(mask(seat.input.buttons),0);
      direct.packet(encodeInput(input(0),2));assert.equal(mask(seat.input.buttons),0,'changed binary duplicate restored input');
      direct.packet(encodeInput(binaryHold,2));assert.deepEqual(seat.input.buttons,binaryHold.buttons,'binary repeat did not recover');
      const refresh={v:1,type:'input',seq:1,...input(1<<rng(16))};
      direct.packet(JSON.stringify(refresh));assert.deepEqual(seat.input.buttons,refresh.buttons);
      clock.advance(1500);assert.equal(mask(seat.input.buttons),0);
      direct.packet(JSON.stringify({...refresh,...input(0)}));assert.equal(mask(seat.input.buttons),0,'changed duplicate restored input');
      direct.packet(JSON.stringify(refresh));assert.deepEqual(seat.input.buttons,refresh.buttons,'direct JSON repeat did not recover');
      await reconnect();
      const helperWatchdog=setInterval(()=>{if(clock.now-nativeAt>1000)nativeMask=0;},50);
      for(let step=0;step<48;step++) {
        const op=rng(14); trace.push([step,op,clock.now]);
        if(stopped) { if(delayed.length)deliver(delayed.splice(rng(delayed.length),1)[0]);check();continue; }
        if(op<=3 && model.live) {
          const seq=++model.outSeq&65535, axis=[-.75,-.25,0,.25,.75][rng(5)];
          const encoded=encodeInput(input(0,axis),seq), quantized=(new Int8Array(encoded.buffer,encoded.byteOffset+6,encoded[3]&1?4:0))[0]||0;
          const p={kind:op%2?'socket':'peer',gen:incarnation,seq,jsonSeq:70000+step,axis:quantized/127,pc:currentPC};
          if(rng(4))delayed.push(p); // Drops are deliberate; accepted activity alone keeps input fresh.
          if(rng(4)===0)delayed.push(p);
        } else if(op===4 && model.live) {
          const edge={revision:++model.sentRevision,buttons:input(rng(65536)).buttons};
          for(const trigger of [6,7])edge.buttons[trigger]=[0,.25,.75,1][rng(4)];model.history.push(edge);
          delayed.push({kind:'buttons',gen:incarnation,payload:{epoch:'epoch'+incarnation,revision:model.sentRevision,buttons:model.history.slice()}});
        } else if(op===5 && delayed.length) deliver(delayed.splice(rng(delayed.length),1)[0]);
        else if(op===6) {
          const elapsed=[50,250,400,900,1500,4100][rng(6)];
          clock.advance(elapsed);
          if(clock.now-model.at>(model.mode==='direct'?1000:1200))model.expired=true;
          const lastWatchdog=10000+Math.floor((clock.now-10000)/250)*250;
          if(model.candidate && lastWatchdog>=Math.min(model.candidate.deadline,model.candidate.drainDeadline||Infinity)) {
            model.candidate=null;if(!model.live)model.mode='disconnected';
          }
          if(model.mode==='direct' && lastWatchdog-model.directSeen>5000)model.mode='disconnected';
        } else if(op===7 && model.live && !model.candidate) {
          const ws=new Socket();sockets.push(ws);Server.current.emit('connection',ws);
          ws.packet(JSON.stringify({v:1,type:'hello',role:'player',pairing,wire:1,features:['relay-drain','peer-drain']}));
          const welcome=ws.frames.find(f=>f.type==='welcome');assert.ok(welcome);
          model.candidate={socket:ws,token:welcome.handoffDrain,pending:[],ended:false,deadline:clock.now+4000};
          model.directSeen=clock.now;
        } else if(op===8 && model.candidate) {
          const h=model.candidate,seq=h.pending.length+1;
          const p={kind:'direct',socket:h.socket,gen:incarnation,seq,axis:0,buttons:rng(65536)};
          if(!h.ended)h.drainDeadline ||= clock.now+1000;
          deliver(p);
        } else if(op===9 && model.candidate && model.live) {
          delayed.push({kind:'fence',gen:incarnation,payload:{token:model.candidate.token,seq:1,epoch:'epoch'+incarnation,
            revision:model.sentRevision,buttons:model.history.slice(),transfer:true}});
        } else if(op===10 && model.candidate) {
          model.candidate.socket.close();model.candidate=null;if(!model.live)model.mode='disconnected';
        } else if(op===11) await reconnect();
        else if(op===12 && model.live) {
          currentPC.failControl=!!rng(2);
          if(rng(2)) {currentPC.iceConnectionState=currentPC.iceConnectionState==='connected'?'disconnected':'connected';currentPC.oniceconnectionstatechange();}
          else {relay.frame({type:'state',room:{players:[{id:'p1',connected:false,link:'socket'+incarnation}]}});model.live=false;model.buttons=0;model.values=Array(16).fill(0);model.axis=0;model.at=-Infinity;if(!model.candidate)model.mode='disconnected';}
        } else if(op===13 && step>24) {await app.close();stopped=true;model.candidate=null;model.buttons=0;}
        check();
      }
      if(!stopped)await app.close();stopped=true;
      clearInterval(helperWatchdog);
      assert.equal(nativeMask,0);assert.ok(peers.every(p=>p.closed));assert.ok(sockets.every(s=>s.readyState===3));
      assert.equal(clock.tasks.size,0,'cleanup left a timer');assert.equal(seat.handoff,undefined);
    } catch(error) {
      throw new Error(`UPGRADE_SEED=${seed}; replay: node --test tests/upgrade-model.test.mjs\n${JSON.stringify(trace.slice(-32))}\n${error.stack}`,{cause:error});
    } finally { if(app&&!stopped)await app.close();restore(); }
  }
});
