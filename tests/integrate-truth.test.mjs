import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,pause,until} from './support/desktop-review-fixture.mjs';

test('at the pairing capacity a new phone is not remembered, every old credential is kept, and Forget frees room',async t=>{
 const c=await setup(t,{ask:false}),made=[];
 for(let i=0;i<512;i++)made.push(c.pairings.create({device:'capacity-'+i}));
 assert(c.pairings.full);
 const extra=await c.phone({remember:'capacity-extra'});assert(extra.welcome&&!extra.welcome.pairing,'at the bound a new phone joins without being remembered');extra.ws.terminate();await until(()=>!extra.seat()?.ws);
 const first=await c.phone({pairing:made[0]});assert(first.seat().approved);assert.equal(first.welcome.pairingCode,undefined);
 for(const p of made)assert(c.pairings.key(p.id));
 assert.equal((await c.api({action:'forget',pairing:made[1].id})).status,200);
 const fresh=await c.phone({remember:'capacity-extra'});assert(fresh.welcome.pairing);assert(c.pairings.key(made[0].id));
 assert.equal(c.pairings.list().length,512);
});

test('deck actions have a rolling 100-action bound independent of the weighted typing budget',async t=>{
 let ran=0;const c=await setup(t,{ask:false,clock:()=>10000,helperOptions:{actionRunner:async()=>{ran++;return {ok:true}}}}),p=await c.phone();
 const r=await fetch(c.base+'/api/decks',{method:'POST',headers:{Authorization:'Bearer '+c.app.ownerToken,'Content-Type':'application/json'},body:JSON.stringify({name:'Bounded deck',pages:[{id:'main',name:'Main',keys:[{id:'run',label:'Run',action:{type:'hotkey',keys:['Space']}}]}]})});assert.equal(r.status,200);const d=await r.json();
 assert.equal((await c.api({action:'controller',playerId:p.id,kind:'deck',deckId:d.id})).status,200);
 assert.equal(p.welcome.eventRate,100);
 for(let i=0;i<100;i++){p.event('deck-key',{page:'main',key:'run'});await until(()=>ran===i+1);}
 assert(!p.frames.some(f=>f.type==='error'));assert.equal(p.seat().typingTimes,undefined);
 for(let i=0;i<5;i++)p.event('deck-key',{page:'main',key:'run'});
 await until(()=>p.frames.some(f=>f.code==='rate_limited'));await pause(20);
 assert.equal(ran,100);assert.equal(p.frames.filter(f=>f.code==='rate_limited').length,1);assert.match(p.frames.find(f=>f.code==='rate_limited').message,/computer is busy/i);
});

test('unknown live keys and stale events on every controller are silent without granting authority',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone({features:['surface-quick','surface-keyboard-live']});
 for(const kind of ['keyboard','trackpad','gamepad']){
  await c.api({action:'controller',playerId:p.id,kind});const mark=c.events.length;
  p.event('future-extension',{});p.event('trackpad-key',{key:'future-key'});p.event('keyboard-input',{key:'future-key'});
  if(kind!=='keyboard')p.event('type-text',{text:'stale'});
  if(kind==='keyboard')p.event('pointer',{dx:1,dy:1});
  p.frame({type:'ping',at:kind});await until(()=>p.frames.some(f=>f.type==='pong'&&f.at===kind));
  assert(!p.frames.some(f=>f.type==='error'));assert(!c.events.slice(mark).some(f=>f.type==='system'&&['edit','tap','move'].includes(f.action)));
 }
});
