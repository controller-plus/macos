import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {WebSocket} from 'ws';
import {createCompanion} from '../runtime/bridge.mjs';
import {localIdentity} from '../runtime/identity.mjs';
import {openPairings} from '../runtime/pairings.mjs';
import {openDecks} from '../runtime/decks.mjs';
import {openPhoneSettings} from '../runtime/phone-settings.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){for(let i=0;i<200;i++){if(fn())return;await pause(5);}assert.fail('frame missing');}
async function setup(t, options={}){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cp-truth-'));
 const tls=await localIdentity(dir), pairings=await openPairings(dir), decks=await openDecks(dir,{games:[]});
 const native=[],sockets=[];
 const app=createCompanion({port:49610,tlsPort:49611,tls,pairings,decks,host:'127.0.0.1',asset:async()=>Buffer.from('fixture'),startHelper:false,onEvent:e=>native.push(e),...options});
 await app.listen();const fields=new URLSearchParams(new URL(app.qrLink()).hash.slice(1));
 t.after(async()=>{for(const s of sockets)s.terminate();await app.close();await pairings.flush();await fs.rm(dir,{recursive:true,force:true});});
 async function phone(extra={}){
  const frames=[],ws=new WebSocket('wss://127.0.0.1:49611/ws',{ca:tls.cert});sockets.push(ws);
  ws.on('message',b=>{const f=JSON.parse(b);frames.push(f);if(f.type==='ping')ws.send(JSON.stringify({v:1,type:'pong',at:f.at}));});
  await new Promise((r,j)=>{ws.once('open',r);ws.once('error',j);});
  const send=f=>ws.send(JSON.stringify({v:1,...f}));
  send({type:'hello',role:'player',room:app.room,token:fields.get('token'),app:{platform:'ios',version:'1.10.0'},...extra});
  await until(()=>frames.some(f=>f.type==='welcome'));return {frames,ws,send,welcome:frames.find(f=>f.type==='welcome'),event:(event,payload={})=>send({type:'event',event,payload})};
 }
 async function choose(p,kind){const r=await fetch('http://127.0.0.1:49610/api/action',{method:'POST',headers:{Authorization:'Bearer '+app.ownerToken,'Content-Type':'application/json'},body:JSON.stringify({action:'controller',playerId:p.welcome.playerId,kind})});assert.equal(r.status,200);}
 return {app,phone,choose,native,pairings,decks,dir};
}
test('mode, stale and future events are silent on every desktop controller',async t=>{
 const c=await setup(t),p=await c.phone();c.app.helperMessage({type:'system-permission',enabled:true});
 for(const mode of ['gamepad','trackpad','keyboard']){
  await c.choose(p,mode);p.frames.length=0;
  for(let i=0;i<3;i++)for(const event of ['controller-mode','view-result','future-event','desktop-mode'])p.event(event,{mode:'gamepad'});
  p.event('type-text',{text:'x'});p.event('trackpad-key',{key:'left'});p.event('trackpad-key',{key:'future-key'});
  p.send({type:'settings',settings:[{id:'future',title:'Future',value:'x',options:[]}]});
  await pause(30);assert.deepEqual(p.frames.filter(f=>f.type==='error'),[],mode);
 }
});
test('real refusals keep their words and send once during a short burst',async t=>{
 const c=await setup(t),p=await c.phone();c.app.helperMessage({type:'system-permission',enabled:true});await c.choose(p,'keyboard');p.frames.length=0;
 for(let i=0;i<4;i++)p.event('type-text',{text:'a'.repeat(257)});
 await pause(40);assert.equal(p.frames.filter(f=>f.type==='error').length,1);assert.equal(p.frames.find(f=>f.type==='error').message,'Invalid text.');
});
test('approved welcomes never carry a pending code',async t=>{
 const c=await setup(t),issued=c.pairings.create({device:'truth-phone'}),p=await c.phone({pairing:issued});
 assert.equal(p.welcome.pending,false);assert.equal(p.welcome.pairingCode,undefined);
});
test('waiting stays connected beyond two minutes with live heartbeats',async t=>{
 let now=Date.now();const c=await setup(t,{clock:()=>now,phoneSettings:{askNewPhones:true}}),p=await c.phone();
 const seat=c.app.seats.get(p.welcome.playerId);assert.equal(seat.approved,false);
 for(let i=0;i<150;i++){now+=1000;seat.lastSeen=now;await pause(2);}
 assert.equal(p.ws.readyState,1);assert.equal(seat.approved,false);
});
test('remembering more phones never silently revokes an old pairing',async t=>{
 const c=await setup(t),first=c.pairings.create({device:'first'});
 await pause(2);
 for(let i=0;i<40;i++)c.pairings.create({device:'phone-'+i});
 assert.ok(c.pairings.verify(first.id,first.secret));
 const second=c.pairings.create({device:'first'});assert.ok(c.pairings.verify(first.id,first.secret));assert.ok(c.pairings.verify(second.id,second.secret));
});
test('Let in saves an updated app on its live connection, without a dropped reconnect',async t=>{
 const c=await setup(t,{phoneSettings:{askNewPhones:true}}),p=await c.phone({pairingUpdates:1,remember:{device:'new-app-123',name:'Phone'}});
 const closed=[];p.ws.on('close',(code,reason)=>closed.push([code,String(reason)]));
 const r=await fetch('http://127.0.0.1:49610/api/action',{method:'POST',headers:{Authorization:'Bearer '+c.app.ownerToken,'Content-Type':'application/json'},body:JSON.stringify({action:'let-in',playerId:p.welcome.playerId})});assert.equal(r.status,200);
 await until(()=>p.frames.some(f=>f.type==='paired')||closed.length);
 assert.deepEqual(closed,[]);const paired=p.frames.find(f=>f.type==='paired');assert.ok(paired);assert.ok(c.pairings.verify(paired.pairing.id,paired.pairing.secret));
});
test('Remove explicitly revokes a remembered phone',async t=>{
 const c=await setup(t),p=await c.phone({remember:{device:'remove-test-device'}}),pairing=p.welcome.pairing;
 assert.ok(c.pairings.verify(pairing.id,pairing.secret));
 const r=await fetch('http://127.0.0.1:49610/api/action',{method:'POST',headers:{Authorization:'Bearer '+c.app.ownerToken,'Content-Type':'application/json'},body:JSON.stringify({action:'remove',playerId:p.welcome.playerId})});assert.equal(r.status,200);assert.equal(c.pairings.verify(pairing.id,pairing.secret),null);
});
test('Remove closes and revokes the phone even if saved-choice cleanup fails',async t=>{
 const c=await setup(t),p=await c.phone({remember:{device:'cleanup-test-device'}}),pairing=p.welcome.pairing;
 c.decks.forget=async()=>{throw Error('simulated storage failure')};
 const r=await fetch('http://127.0.0.1:49610/api/action',{method:'POST',headers:{Authorization:'Bearer '+c.app.ownerToken,'Content-Type':'application/json'},body:JSON.stringify({action:'remove',playerId:p.welcome.playerId})});
 assert.equal(r.status,200);assert.equal(c.pairings.verify(pairing.id,pairing.secret),null);await until(()=>p.ws.readyState===3);assert.equal(c.app.seats.has(p.welcome.playerId),false);
});
test('a local keyboard takes over from the temporary remote gamepad without leaving a held button',async t=>{
 let remote;
 const c=await setup(t,{remote:handlers=>{remote=handlers;return{start(){},close(){},status:()=>({state:'off'}),remove(){},view(){}}}});
 c.app.helperMessage({type:'system-permission',enabled:true});const issued=c.pairings.create({device:'remote-keyboard-return'});await c.decks.assign(issued.id,{kind:'keyboard'});
 remote.join('remote-phone','Phone',{pairing:issued.id,app:{platform:'ios',version:'1.10.0'}});
 remote.input('remote-phone',{axes:[0,0,0,0],buttons:[1,...Array(15).fill(0)]});assert(c.native.some(f=>f.type==='input'&&f.buttons[0]===1));c.native.length=0;
 const p=await c.phone({pairing:issued});assert.equal(p.frames.find(f=>f.type==='view').view.surface.id,'desktop/keyboard');assert(c.native.some(f=>f.type==='neutral'));
});
test('restoring local-control permission releases the temporary gamepad before showing Trackpad',async t=>{
 const c=await setup(t),p=await c.phone();await c.choose(p,'trackpad');
 p.send({type:'input',seq:1,axes:[0,0,0,0],buttons:[1,...Array(15).fill(0)]});await until(()=>c.native.some(f=>f.type==='input'&&f.buttons[0]===1));c.native.length=0;
 c.app.helperMessage({type:'system-permission',enabled:true});assert(c.native.some(f=>f.type==='neutral'));assert.equal(c.app.view(c.app.seats.get(p.welcome.playerId)).surface.id,'desktop/trackpad');
});
test('a keyboard burst is delivered in full instead of hiding dropped keystrokes',async t=>{
 const c=await setup(t),p=await c.phone();c.app.helperMessage({type:'system-permission',enabled:true});await c.choose(p,'keyboard');c.native.length=0;
 for(let i=0;i<25;i++)p.event('trackpad-key',{key:'enter'});
 await until(()=>c.native.filter(f=>f.type==='system'&&f.key==='Enter'&&f.action==='tap').length===25);assert(!p.frames.some(f=>f.type==='error'));
});
test('a computer that cannot type sends working controls and its reason',async t=>{
 const c=await setup(t),p=await c.phone();c.app.helperMessage({type:'capabilities',systemEnabled:true,gamepadAvailable:true,textInput:false});await c.choose(p,'keyboard');
 const view=c.app.view(c.app.seats.get(p.welcome.playerId));assert.equal(view.kind,'gamepad');assert.match(view.notice.text,/cannot type/);
});
