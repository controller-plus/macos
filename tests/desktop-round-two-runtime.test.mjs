import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {setup,root,pause,until} from './support/desktop-review-fixture.mjs';
import {BUILT_INS,ALLOWED_KEYS,LEGACY_KEYS,supportedKeys} from '../runtime/web/preset-model.mjs';
import {createRemote,computerProof} from '../runtime/remote.mjs';
const clone=id=>structuredClone(BUILT_INS.find(p=>p.id===id));
const buttons=(...ids)=>Array.from({length:16},(_,i)=>ids.includes(i)?1:0);
const input=ids=>({axes:[0,0,0,0],buttons:buttons(...ids)});
async function edit(c,p,preset){const r=await c.api({action:'preset-edit-phone',playerId:p.id,preset});assert.equal(r.status,200);return r;}
const keys=c=>c.events.filter(e=>e.action==='key'&&e.key==='Space').map(e=>e.down);
async function save(name,data){await fs.writeFile(path.join(root,name+'.json'),JSON.stringify(data,null,2));}

test('revocation releases TLS/plain/relay holds and rejects further input, for Remove, owner Forget and phone Forget',async t=>{
 for(const route of ['tls','plain','relay'])for(const action of ['remove','forget','phone-forget']){
  await t.test(route+' '+action,async t=>{
   const c=await setup(t,{ask:false}),original=await c.phone({remember:route+action});let p=original;
   if(route==='plain')p=await c.phone({secure:false,resume:original.welcome.resume});
   if(route==='relay'){
    c.remote().join('revoke:p1','Revoke',{pairing:original.welcome.pairing.id});
    const seat=c.app.seats.get(original.id);p={id:seat.id,seat:()=>seat,input:ids=>c.remote().input('revoke:p1',input(ids)),event:(e,d)=>c.remote().event('revoke:p1',e,d)};
   }
   p.input([0]);await until(()=>keys(c).length===1);
   if(action==='phone-forget'){p.event('unpair',{});await until(()=>!p.seat()?.approved);}
   else assert.equal((await c.api({action,playerId:p.id,pairing:original.welcome.pairing.id})).status,200);
   await until(()=>keys(c).length===2);assert.deepEqual(keys(c),[true,false]);
   const mark=c.events.length;p.input([0]);await pause(35);assert(!c.events.slice(mark).some(e=>e.down));
   const q=await c.phone({pairing:original.welcome.pairing});assert.equal(q.welcome,undefined);
   assert.equal(c.pairings.key(original.welcome.pairing.id),null);
  });
 }
});

test('ordinary paired disconnect and replacement retain approval with asking on; retired socket cannot press',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone({remember:'permanent'});await c.api({action:'ask-new-phones',enabled:true});
 p.input([0]);await until(()=>keys(c).length===1);p.ws.terminate();await until(()=>!p.seat().ws);
 const q=await c.phone({pairing:p.welcome.pairing});assert(q.seat().approved);q.input([0]);await until(()=>keys(c).length===3);
 const r=await c.phone({pairing:p.welcome.pairing});assert(r.seat().approved);r.input([0]);await until(()=>keys(c).length===5);
 await c.api({action:'remove',playerId:r.id});assert.deepEqual(keys(c),[true,false,true,false,true,false]);
});

test('Forget and Remove during relay-to-TLS handoff stop both routes without restoring holds',async t=>{
 for(const action of ['remove','forget','phone-forget'])await t.test(action,async t=>{
  const c=await setup(t,{ask:false}),p=await c.phone({remember:'handoff-'+action});
  c.remote().join('handoff:p1','Handoff',{pairing:p.welcome.pairing.id});
  c.remote().input('handoff:p1',input([0]));await until(()=>keys(c).length===1);
  const q=await c.phone({pairing:p.welcome.pairing});assert(q.seat().handoff);
  if(action==='phone-forget'){q.event('unpair',{});await until(()=>!q.seat()?.approved);}
  else await c.api({action,playerId:q.id,pairing:p.welcome.pairing.id});
  assert.deepEqual(keys(c),[true,false]);const mark=c.events.length;
  c.remote().input('handoff:p1',input([0]));q.input([0]);q.ws.terminate();await pause(40);
  assert(!c.events.slice(mark).some(e=>e.down));assert.equal(c.pairings.key(p.welcome.pairing.id),null);
 });
});

test('reconnect and Remove racing in either request order leave no admitted socket or held key',async t=>{
 for(const order of ['reconnect-first','remove-first'])await t.test(order,async t=>{
  const c=await setup(t,{ask:false}),p=await c.phone({remember:order});p.input([0]);await until(()=>keys(c).length===1);
  let q;if(order==='reconnect-first'){q=await c.phone({pairing:p.welcome.pairing});q.input([0]);await pause(12);await c.api({action:'remove',playerId:p.id});}
  else{const removing=c.api({action:'remove',playerId:p.id});q=await c.phone({pairing:p.welcome.pairing});await removing;}
  if(q.ws.readyState===1)q.input([0]);await pause(40);assert.equal(c.app.seats.size,0);
  const trace=keys(c);assert.equal(trace.at(-1),false);assert.equal(trace.filter(Boolean).length,trace.filter(x=>!x).length);
 });
});

test('mapped pulses respect other phone and trackpad holds for key and mouse, including a same-frame hold',async t=>{
 for(const target of [{type:'key',code:'Enter'},{type:'mouse',button:0}])await t.test(target.type,async t=>{
  const c=await setup(t,{ask:false}),p=await c.phone(),q=await c.phone(),r=await c.phone();
  const preset=clone('arrows');preset.buttons[0]=target;preset.buttons[10]=target;preset.sticks[0].doubleTap=target;preset.buttons[1]={type:'double-click'};await edit(c,p,preset);await edit(c,q,preset);
  await c.api({action:'controller',playerId:r.id,kind:'trackpad'});
  const filter=e=>target.type==='key'?e.key==='Enter':e.action==='click'&&e.button===0;
  if(target.type==='key'){q.input([0]);await until(()=>c.events.some(filter));r.event('trackpad-key',{key:'enter'});}
  else r.event('click',{button:0,down:true});await until(()=>c.events.some(filter));
  p.input([0,10]);await pause(15);p.input([0]);await pause(15);p.input([0,10,1]);await pause(15);p.input([]);await pause(15);
  q.input(target.type==='key'?[0,10]:[10]);await pause(15);q.input(target.type==='key'?[0]:[]);await pause(15);q.input(target.type==='key'?[0,10]:[10]);await pause(15);q.input(target.type==='key'?[0]:[]);await pause(15);
  assert.deepEqual(c.events.filter(filter).map(e=>e.down),[true]);
  if(target.type==='key')q.input([]);else r.event('click',{button:0,down:false});
  await until(()=>c.events.filter(filter).length===2);assert.deepEqual(c.events.filter(filter).map(e=>e.down),[true,false]);
 });
});

test('pending tap on either stick cannot escape edit/mode/permission/helper-reset/disconnect boundaries',async t=>{
 for(const side of [0,1])for(const boundary of ['edit','mode','permission','helper-reset','disconnect'])await t.test(side+' '+boundary,async t=>{
  let now=10000;const c=await setup(t,{ask:false,clock:()=>now}),p=await c.phone();const preset=clone('arrows');preset.buttons[10+side]={type:'key',code:'Backspace'};preset.sticks[side].doubleTap={type:'key',code:'Escape'};await edit(c,p,preset);
  p.input([10+side]);await until(()=>p.seat().input.buttons[10+side]);p.input([]);await until(()=>!p.seat().input.buttons[10+side]);
  if(boundary==='edit')await edit(c,p,clone('retro'));
  if(boundary==='mode')await c.api({action:'mode',playerId:p.id,presetId:'wasd'});
  if(boundary==='permission'){c.app.helperMessage({type:'system-permission',enabled:false});c.app.helperMessage({type:'system-permission',enabled:true});}
  if(boundary==='helper-reset'){c.app.helperMessage({type:'system-reset',reason:'shutdown',enabled:false});c.app.helperMessage({type:'system-reset',reason:'startup',enabled:false});c.app.helperMessage({type:'system-permission',enabled:true});}
  if(boundary==='disconnect'){p.ws.terminate();await until(()=>!p.seat().ws);}
  now+=301;await pause(45);assert(!c.events.some(e=>e.key==='Backspace'&&e.down),JSON.stringify(c.events.filter(e=>e.action==='key')));
 });
});

test('hostile supportedKeys never extends owner validation; older helper and unsupported saved target behave safely',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone();
 for(const reply of [['RunShell','__proto__','Space',null,{},42], 'Space', {}, null]){
  c.app.helperMessage({type:'capabilities',supportedKeys:reply});assert(supportedKeys(c.app.getBackend()).every(k=>ALLOWED_KEYS.includes(k)));
  for(const code of ['RunShell','__proto__','Shift','F99']){const preset=clone('arrows');preset.buttons[0]={type:'key',code};assert.equal((await c.api({action:'preset-edit-phone',playerId:p.id,preset})).status,400);}
 }
 c.app.helperMessage({type:'capabilities',supportedKeys:undefined});assert.deepEqual(supportedKeys(c.app.getBackend()),LEGACY_KEYS);
 const preset=clone('arrows');preset.buttons[0]={type:'key',code:'MetaLeft'};await edit(c,p,preset);p.input([0]);await pause(20);assert(!c.events.some(e=>e.key==='MetaLeft'&&e.down));
 c.app.helperMessage({type:'capabilities',supportedKeys:ALLOWED_KEYS});await until(()=>c.events.some(e=>e.key==='MetaLeft'&&e.down));p.input([]);await until(()=>c.events.some(e=>e.key==='MetaLeft'&&!e.down));
});

test('explicit Double click after zero/one/two ordinary clicks restarts counts, ordinary quick clicks reach three',async t=>{
 const source=await fs.readFile(new URL('../Sources/InputHelper.swift',import.meta.url),'utf8');const expression=source.match(/let count = ([^\n]+)/)[1].replace(/r\.count\.map \{ ([^}]+) \}/,'optionalMap(r.count, $0 => $1)');
 const evalCount=Function('r','repeats','lastClickDown','optionalMap','max','min','return '+expression);
 const count=(old,n)=>evalCount({count:n},old>0,{count:old},(v,f)=>v==null?undefined:f(v),Math.max,Math.min);
 for(const recent of [0,1,2]){let previous=recent;assert.deepEqual([1,2].map(n=>previous=count(previous,n)),[1,2]);}
 let previous=0;assert.deepEqual([0,1,2].map(()=>previous=count(previous)),[1,2,3]);
 const c=await setup(t,{ask:false}),p=await c.phone();const preset=clone('arrows');preset.buttons[0]={type:'mouse',button:0};preset.buttons[1]={type:'double-click'};await edit(c,p,preset);
 for(const recent of [0,1,2]){for(let n=0;n<recent;n++){p.input([0]);await pause(8);p.input([]);await pause(8);}const mark=c.events.length;p.input([1]);await pause(16);p.input([]);await pause(16);assert.deepEqual(c.events.slice(mark).filter(e=>e.action==='click').map(e=>[e.down,e.count]),[[true,1],[false,1],[true,2],[false,2]]);}
 await save('click-traces',c.events.filter(e=>e.action==='click'));
});

// Real createRemote and real bridge; the relay transport below only feeds local protocol messages.
for(const [revoke,boundary] of ['remove','forget','phone-forget'].flatMap(action=>['before-proof','before-admitted','before-roster','connected-reconnect'].map(phase=>[action,phase])))test('P1 relay admission cannot outlive '+revoke+' '+boundary,async t=>{
 const sockets=[],commands=[],computer='c'.repeat(22);let remote;
 class RelaySocket{
  readyState=0;listeners=new Map();constructor(){sockets.push(this);queueMicrotask(()=>{this.readyState=1;this.emit('open',{});});}
  addEventListener(k,f){this.listeners.set(k,[...(this.listeners.get(k)||[]),f]);}emit(k,d){this.listeners.get(k)?.forEach(f=>f(d));}
  frame(f){this.emit('message',{data:JSON.stringify({v:1,...f})});}send(raw){const f=JSON.parse(raw);commands.push(f);if(f.type==='hello')queueMicrotask(()=>{this.frame({type:'welcome',role:'host',room:'FORGET'});this.frame({type:'state',room:{players:[]}});});}
  close(){this.readyState=3;this.emit('close',{code:1000,reason:''});}
 }
 const c=await setup(t,{ask:false,helperOptions:{remote:h=>(remote=createRemote({relay:'http://127.0.0.1:49790',identity:{id:computer,key:'i'.repeat(43)},WebSocketImpl:RelaySocket,fetchImpl:async()=>({ok:true,json:async()=>({room:'FORGET',computer,hostToken:'h'.repeat(32),endpoint:'ws://127.0.0.1:49790/relay/ws',joinURL:'http://127.0.0.1:49790/join#v=1&room=FORGET&token='+'t'.repeat(32)})}),handlers:h}))}});
 const p=await c.phone({remember:'flight-'+boundary});await c.api({action:'ask-new-phones',enabled:true});await until(()=>remote.status().state==='ready');
 const pairing=p.welcome.pairing,key=c.pairings.key(pairing.id),relay=sockets[0],nonce='n'.repeat(22),ticket='flight';
 // Keep a second relay seat live: Remove renews its token rather than replacing that room.
 const guest=revoke==='remove'?[{id:'p8',name:'Other phone',connected:true}]:[];
 if(guest.length)relay.frame({type:'state',room:{players:guest}});
 relay.frame({type:'admission',ticket,pairing:pairing.id,nonce});const challenge=commands.find(f=>f.command==='challenge').payload;
 const proof=computerProof(key,'phone',computer,pairing.id,nonce,challenge.nonce);
 if(boundary!=='before-proof')relay.frame({type:'admission-proof',ticket,proof});
 if(['before-roster','connected-reconnect'].includes(boundary))relay.frame({type:'admitted',ticket,playerId:'p9'});
 if(boundary==='connected-reconnect')relay.frame({type:'state',room:{players:[{id:'p9',name:'Forgotten flight',connected:true}]}});
 if(revoke==='phone-forget'){if(boundary==='connected-reconnect')relay.frame({type:'player-event',playerId:'p9',event:'unpair',payload:{}});else p.event('unpair',{});await until(()=>!c.pairings.key(pairing.id));}
 else await c.api({action:revoke,pairing:pairing.id,playerId:p.id});assert.equal(c.pairings.key(pairing.id),null);
 if(boundary==='before-proof')relay.frame({type:'admission-proof',ticket,proof});
 if(!['before-roster','connected-reconnect'].includes(boundary))relay.frame({type:'admitted',ticket,playerId:'p9'});
 if(boundary==='connected-reconnect')relay.frame({type:'state',room:{players:[{id:'p9',name:'Forgotten flight',connected:false}]}});
 relay.frame({type:'state',room:{players:[...guest,{id:'p9',name:'Forgotten flight',connected:true,app:{platform:'ios',version:'1.10.0'}}]}});
 const mark=c.events.length;relay.frame({type:'device-input',playerId:'p9',input:input([0])});await pause(25);
 const result={revoke,boundary,commands,phones:[...c.app.seats.values()].map(s=>({id:s.id,approved:s.approved,pairing:s.pairingId,remote:s.remoteId})),events:c.events.slice(mark)};await save('relay-'+revoke+'-'+boundary,result);
 assert(!c.events.slice(mark).some(e=>e.action==='key'&&e.down),'Forgotten credential pressed Space through an in-flight relay admission: '+JSON.stringify(result));
});

test('real relay pairing proof still admits without asking after the computer reloads its store',async t=>{
 const directory=await fs.mkdtemp(path.join(root,'tmp','relay-restart-')),sockets=[],commands=[],computer='c'.repeat(22);let remote;
 class RelaySocket{
  readyState=0;listeners=new Map();constructor(){sockets.push(this);queueMicrotask(()=>{this.readyState=1;this.emit('open',{});});}
  addEventListener(k,f){this.listeners.set(k,[...(this.listeners.get(k)||[]),f]);}emit(k,d){this.listeners.get(k)?.forEach(f=>f(d));}
  frame(f){this.emit('message',{data:JSON.stringify({v:1,...f})});}send(raw){const f=JSON.parse(raw);commands.push(f);if(f.type==='hello')queueMicrotask(()=>{this.frame({type:'welcome',role:'host',room:'RETAIN'});this.frame({type:'state',room:{players:[]}});});}
  close(){this.readyState=3;this.emit('close',{code:1000,reason:''});}
 }
 const factory=h=>(remote=createRemote({relay:'http://127.0.0.1:49790',identity:{id:computer,key:'i'.repeat(43)},WebSocketImpl:RelaySocket,fetchImpl:async()=>({ok:true,json:async()=>({room:'RETAIN',computer,hostToken:'h'.repeat(32),endpoint:'ws://127.0.0.1:49790/relay/ws',joinURL:'http://127.0.0.1:49790/join#v=1&room=RETAIN&token='+'t'.repeat(32)})}),handlers:h}));
 const before=await setup(t,{ask:false,pairingDirectory:directory,helperOptions:{remote:factory}}),original=await before.phone({remember:'retain-relay'}),pairing=original.welcome.pairing;
 await before.pairings.flush();await before.app.close();
 const c=await setup(t,{ask:true,pairingDirectory:directory,helperOptions:{remote:factory}});await until(()=>remote.status().state==='ready');const relay=sockets.at(-1),nonce='n'.repeat(22),ticket='retained';
 relay.frame({type:'admission',ticket,pairing:pairing.id,nonce});const challenge=commands.filter(f=>f.command==='challenge').at(-1).payload;
 relay.frame({type:'admission-proof',ticket,proof:computerProof(c.pairings.key(pairing.id),'phone',computer,pairing.id,nonce,challenge.nonce)});
 assert.equal(commands.filter(f=>f.command==='admit').at(-1).payload.accept,true);
 relay.frame({type:'admitted',ticket,playerId:'p9'});relay.frame({type:'state',room:{players:[{id:'p9',name:'Retained phone',connected:true}]}});
 const seat=[...c.app.seats.values()][0];assert.equal(seat.pairingId,pairing.id);assert.equal(seat.approved,true);
 relay.frame({type:'device-input',playerId:'p9',input:input([0])});await until(()=>keys(c).length===1);relay.frame({type:'device-input',playerId:'p9',input:input([])});await until(()=>keys(c).length===2);assert.deepEqual(keys(c),[true,false]);
});
