// The third independent review of the 1.10.0 candidate (10 November 2026). One finding was new
// (a deck hotkey listed key-first pressed the key before its modifiers); two were already in
// 1.9.0 (a deck macro reviving after its page was left and returned to; the 33rd remembered
// phone silently dropping the oldest). All three are fixed and stay fixed here.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setup,root,pause,until} from './support/desktop-review-fixture.mjs';
import {openPairings} from '../runtime/pairings.mjs';

const owner=c=>({Authorization:'Bearer '+c.app.ownerToken,'Content-Type':'application/json'});
const keys=c=>c.events.filter(e=>e.type==='system'&&e.action==='key').map(e=>(e.down?'+':'-')+e.key);

for(const names of [['KeyW','cmd'],['cmd','KeyW'],['KeyW','shift','cmd'],['alt','KeyW','ctrl']])
 test('a deck hotkey holds its modifiers around the key, in whatever order the deck lists them: '+names.join(', '),async t=>{
  const c=await setup(t,{ask:false}),p=await c.phone();
  const portable={version:1,deck:{name:'Close tab',pages:[{id:'main',name:'Main',keys:[{id:'run',label:'Close tab',action:{type:'hotkey',keys:names}}]}]}};
  const response=await fetch(c.base+'/api/decks/import',{method:'POST',headers:owner(c),body:JSON.stringify(portable)});
  assert.equal(response.status,200);
  const imported=await response.json();
  assert.deepEqual(imported.pages[0].keys[0].action.keys,names,'the deck keeps the order it was written in');
  assert.equal((await c.api({action:'controller',playerId:p.id,kind:'deck',deckId:imported.id})).status,200);
  p.event('deck-key',{page:imported.pages[0].id,key:imported.pages[0].keys[0].id});
  await until(()=>keys(c).includes('-KeyW'));await pause(25);
  const order=keys(c),modifiers={cmd:'MetaLeft',shift:'ShiftLeft',alt:'AltLeft',ctrl:'ControlLeft'},held=names.filter(n=>n in modifiers).map(n=>modifiers[n]);
  const down=order.indexOf('+KeyW'),up=order.indexOf('-KeyW');
  assert(down>=0&&up>down,'W goes down, then up: '+order.join(' '));
  for(const key of held){
   assert(order.indexOf('+'+key)>=0&&order.indexOf('+'+key)<down,key+' is down before W goes down: '+order.join(' '));
   assert(order.indexOf('-'+key)>up,key+' comes up after W: '+order.join(' '));
  }
  assert.equal(order.filter(e=>e[0]==='+').length,order.filter(e=>e[0]==='-').length,'every key that went down came up');
  assert.equal(order.length,2*(held.length+1),'each key once: '+order.join(' '));
 });

test('a deck macro waiting out a delay does not fire after its page was left and returned to',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone();
 const pages=[{id:'main',name:'Main',keys:[{id:'run',label:'Run',action:{type:'multi',steps:[{delay:220,action:{type:'hotkey',keys:['Space']}}]}}]},{id:'other',name:'Other',keys:[]}];
 const r=await fetch(c.base+'/api/decks',{method:'POST',headers:owner(c),body:JSON.stringify({name:'Review deck',pages})});
 assert.equal(r.status,200);const d=await r.json();
 assert.equal((await c.api({action:'controller',playerId:p.id,kind:'deck',deckId:d.id})).status,200);
 p.event('deck-key',{page:'main',key:'run'});await until(()=>p.seat().actionCount===1);
 p.event('deck-page',{page:'other'});await until(()=>p.seat().deckPage==='other');
 p.event('deck-page',{page:'main'});await until(()=>p.seat().deckPage==='main');
 const mark=c.events.length;await pause(320);
 const later=c.events.slice(mark).filter(e=>e.type==='system'&&(e.action==='hotkey'||e.down));
 assert.deepEqual(later,[],'nothing from the screen that was left');
 // The page still works: a fresh press runs.
 p.event('deck-key',{page:'main',key:'run'});await until(()=>keys(c).includes('-Space'));
 assert.deepEqual(keys(c).slice(-2),['+Space','-Space']);
});

test('a remembered phone is not dropped when many more are remembered after it',async t=>{
 const dir=await fs.mkdtemp(path.join(root,'tmp','capacity-'));let now=0;
 const store=await openPairings(dir,{now:()=>++now}),first=store.create({device:'first'});
 for(let i=0;i<200;i++)store.create({device:'other-'+i});
 await store.flush();
 const loaded=await openPairings(dir);
 assert.equal(loaded.list().length,201);
 assert(loaded.verify(first.id,first.secret),'the first phone is still remembered');
 const c=await setup(t,{ask:true,pairingDirectory:dir}),p=await c.phone({pairing:first});
 assert(p.welcome,'and it is let in without being asked');
 assert.equal(p.seat().approved,true);
 await loaded.flush();
});

// The narrow check of the fixes above: retiring a page's actions must also let go of what they
// hold (their key-up is refused from then on), and everything saved per phone shares one bound.
const twoPages=action=>[{id:'main',name:'Main',keys:[{id:'run',label:'Run',action}]},{id:'other',name:'Other',keys:[]}];
for(const key of ['Space','MediaPlayPause'])for(const turn of ['leave','round trip'])
 test('a page turn lets go of a key its deck action was holding: '+key+', '+turn,async t=>{
  let unblock,started=false;
  // The runner is held exactly between its key-down and key-up (the shipped runner never yields there; a slow action could).
  const actionRunner=async(_action,ctx)=>{await ctx.native({type:'system',action:'key',key,down:true});started=true;await new Promise(r=>unblock=r);await ctx.native({type:'system',action:'key',key,down:false});return {ok:true};};
  const c=await setup(t,{ask:false,clock:()=>10000,helperOptions:{actionRunner}}),p=await c.phone();
  const r=await fetch(c.base+'/api/decks',{method:'POST',headers:owner(c),body:JSON.stringify({name:'Review deck',pages:twoPages({type:'media',key:'play-pause'})})});
  assert.equal(r.status,200);const d=await r.json();
  assert.equal((await c.api({action:'controller',playerId:p.id,kind:'deck',deckId:d.id})).status,200);
  p.event('deck-key',{page:'main',key:'run'});await until(()=>started);
  p.event('deck-page',{page:'other'});await until(()=>p.seat().deckPage==='other');
  if(turn==='round trip'){p.event('deck-page',{page:'main'});await until(()=>p.seat().deckPage==='main');}
  assert.deepEqual(keys(c),['+'+key,'-'+key],'the key came up when the page was left');
  unblock();await until(()=>p.seat().actionCount===0);
  assert.deepEqual(keys(c),['+'+key,'-'+key],'and the retired action adds nothing');
  assert.equal(p.seat().deckKeys.size,0);
 });

test('a key another phone also holds stays down when a deck page is left',async t=>{
 let unblock,started=false;
 const actionRunner=async(_action,ctx)=>{await ctx.native({type:'system',action:'key',key:'Space',down:true});started=true;await new Promise(r=>unblock=r);return {ok:true};};
 const c=await setup(t,{ask:false,clock:()=>10000,helperOptions:{actionRunner}}),holder=await c.phone(),p=await c.phone();
 assert.equal((await c.api({action:'mode',playerId:holder.id,presetId:'arrows'})).status,200);
 holder.input([0]);await until(()=>keys(c).includes('+Space'));
 const r=await fetch(c.base+'/api/decks',{method:'POST',headers:owner(c),body:JSON.stringify({name:'Review deck',pages:twoPages({type:'media',key:'play-pause'})})});
 const d=await r.json();assert.equal((await c.api({action:'controller',playerId:p.id,kind:'deck',deckId:d.id})).status,200);
 p.event('deck-key',{page:'main',key:'run'});await until(()=>started);
 p.event('deck-page',{page:'other'});await until(()=>p.seat().deckPage==='other');await pause(20);
 assert.deepEqual(keys(c),['+Space'],'the other phone still holds Space');
 holder.input([]);await until(()=>keys(c).includes('-Space'));
 assert.deepEqual(keys(c),['+Space','-Space']);unblock();
});

test('more than 32 remembered phones each keep their layout choice, approval and controller',async t=>{
 const {createPresetStore}=await import('../runtime/presets.mjs'),{createDeckStore}=await import('../runtime/decks.mjs'),{MAX_REMEMBERED_PHONES}=await import('../runtime/limits.mjs');
 assert.equal(MAX_REMEMBERED_PHONES,512);
 const presets=createPresetStore(),decks=createDeckStore({platform:'darwin'});
 for(let i=0;i<100;i++){await presets.assign('phone-'+i,i%2?'wasd':'retro');await presets.grantLayout('phone-'+i);await decks.assign('phone-'+i,{kind:i%2?'trackpad':'keyboard'});}
 assert.equal(presets.forPhone('phone-0').id,'retro');assert.equal(presets.forPhone('phone-99').id,'wasd');
 assert.equal(presets.layoutApproved('phone-0'),true);
 assert.equal(decks.choiceFor('phone-0').kind,'keyboard');assert.equal(decks.choiceFor('phone-99').kind,'trackpad');
});

test('the bound refuses a new pairing without revoking an old phone, including after reload',async t=>{
 const dir=await fs.mkdtemp(path.join(root,'tmp','bound-'));let now=0;
 const store=await openPairings(dir,{now:()=>++now,limit:5}),made=[];
 for(let i=0;i<5;i++)made.push(store.create({device:'d'+i}));
 assert.throws(()=>store.create({device:'d5'}),{code:'pairings_full'});
 // A device that is already remembered may be remembered again at the bound: its new entry
 // takes the place of its own old one, and nobody else's.
 const again=store.create({device:'d0'});
 assert(store.verify(again.id,again.secret));assert(!store.verify(made[0].id,made[0].secret));made[0]=again;
 await store.flush();const loaded=await openPairings(dir,{limit:5});
 assert.equal(loaded.list().length,5);
 for(const p of made)assert(loaded.verify(p.id,p.secret));
 loaded.remove(made[1].id);const fresh=loaded.create({device:'d5'});
 assert(loaded.verify(fresh.id,fresh.secret));assert(loaded.verify(made[0].id,made[0].secret));
 await loaded.flush();
});

// Second review of the surfaces merge (10 November): a deck page turn during a relay-to-direct
// hand-over cleared the hand-over's queue and left it unfinished until the next input.
const drainState=p=>({pending:p.seat().handoff?.pending.length??null,invalidated:!!p.seat().handoff?.inputInvalidated,handoff:!!p.seat().handoff,seq:p.seat().seq});
test('a deck page turn during a hand-over keeps its queue, and the fence finishes it',async t=>{
 let now=10000;const c=await setup(t,{ask:false,clock:()=>now}),first=await c.phone({remember:'page-drain'});
 const r=await fetch(c.base+'/api/decks',{method:'POST',headers:owner(c),body:JSON.stringify({name:'Page drain',pages:[{id:'main',name:'Main',keys:[]},{id:'other',name:'Other',keys:[]}]})});
 const d=await r.json();assert.equal((await c.api({action:'controller',playerId:first.id,kind:'deck',deckId:d.id})).status,200);
 const pairing=first.welcome.pairing;c.remote().join('page:drain','Phone',{pairing:pairing.id});
 const p=await c.phone({pairing,features:['relay-drain']});assert(p.seat().handoff,'a hand-over is in flight');
 p.input([0]);p.input([]);await until(()=>p.seat().handoff.pending.length===2);
 // (A phone returning to its deck starts this hand-over with the remote fallback gamepad's old
 // edges already retired; what it sends on the new route is queued as usual.)
 const before=drainState(p);assert.equal(before.pending,2);
 p.event('deck-page',{page:'other'});await until(()=>p.seat().deckPage==='other');
 assert.deepEqual(drainState(p),before,'the page turn left the hand-over and its queue alone');
 c.remote().event('page:drain','handoff-end',{token:p.welcome.handoffDrain,seq:0});await pause(20);
 assert.equal(drainState(p).handoff,false,'the fence finished the hand-over');
 assert.equal(drainState(p).seq,2,'and both queued snapshots were taken in order');
});

test('a hand-over whose queue was retired by an owner edit still finishes at its fence, replaying nothing',async t=>{
 let now=10000;const c=await setup(t,{ask:false,clock:()=>now}),first=await c.phone({remember:'retired-drain'});
 assert.equal((await c.api({action:'mode',playerId:first.id,presetId:'arrows'})).status,200);
 const pairing=first.welcome.pairing;c.remote().join('retired:drain','Phone',{pairing:pairing.id});
 const p=await c.phone({pairing,features:['relay-drain']});assert(p.seat().handoff);
 p.input([0]);await until(()=>p.seat().handoff.pending.length===1);
 assert.equal((await c.api({action:'mode',playerId:p.id,presetId:'wasd'})).status,200);   // retires the queued contract
 await until(()=>p.seat().handoff?.inputInvalidated===true);
 assert.equal(p.seat().handoff.pending.length,0);
 const mark=c.events.length;
 c.remote().event('retired:drain','handoff-end',{token:p.welcome.handoffDrain,seq:0});await pause(20);
 assert.equal(!!p.seat().handoff,false,'the fence finished the hand-over although nothing was queued');
 assert.deepEqual(c.events.slice(mark).filter(e=>e.type==='system'&&e.down),[],'and the old press was not replayed');
});

test('a retired hand-over queue with no fence still ends at its deadline',async t=>{
 let now=10000;const c=await setup(t,{ask:false,clock:()=>now}),first=await c.phone({remember:'deadline-drain'});
 assert.equal((await c.api({action:'mode',playerId:first.id,presetId:'arrows'})).status,200);
 const pairing=first.welcome.pairing;c.remote().join('deadline:drain','Phone',{pairing:pairing.id});
 const p=await c.phone({pairing,features:['relay-drain']});assert(p.seat().handoff);
 p.input([0]);await until(()=>p.seat().handoff.pending.length===1);
 assert.equal((await c.api({action:'mode',playerId:p.id,presetId:'wasd'})).status,200);
 await until(()=>p.seat().handoff?.inputInvalidated===true);
 now+=20000;await until(()=>!p.seat().handoff);
 assert.equal(!!p.seat().handoff,false);
});

// The review of the release candidate (10 November, with the real helper in record mode).
test('one phone cannot fill the store: a device keeps at most its three newest entries',async t=>{
 let now=0;const store=await openPairings(null,{now:()=>++now,limit:10}),other=store.create({device:'other'}),mine=[];
 for(let i=0;i<8;i++)mine.push(store.create({device:'mine'}));
 assert.equal(store.list().length,4,'three of mine and the other phone');
 assert(store.verify(other.id,other.secret),'another phone\'s entry is never dropped');
 assert.deepEqual(mine.map(m=>!!store.verify(m.id,m.secret)),[false,false,false,false,false,true,true,true]);
});

test('a phone remembered again on its own seat replaces its credential, so Remove leaves none valid',async t=>{
 const c=await setup(t,{ask:false}),F=['surface-quick','surface-keyboard-live'],p=await c.phone({remember:'twice-device-0001',features:F,pairingUpdates:1}),first=p.welcome.pairing;
 assert(first);
 const q=await c.phone({resume:p.welcome.resume,remember:'twice-device-0001',features:F,pairingUpdates:1});
 assert(q.welcome,'the seat resumes: '+JSON.stringify(q.frames.slice(-2)));const second=q.welcome.pairing;
 assert(second&&second.id!==first.id,'remembered again on the same seat');
 assert.equal(c.pairings.key(first.id),null,'the earlier credential is gone at once');
 assert.equal((await c.api({action:'remove',playerId:q.id})).status,200);
 await c.api({action:'ask-new-phones',enabled:true});
 for(const old of [first,second]){const back=await c.phone({pairing:old});assert(!back.welcome||!back.seat()?.approved,'a removed phone\'s credential admits nothing');}
});

test('at the remembered-phones bound a new phone still joins and plays; it is just not remembered',async t=>{
 const c=await setup(t,{ask:false});
 for(let i=0;i<512;i++)c.pairings.create({device:'capacity-'+i});
 assert(c.pairings.full);
 const extra=await c.phone({remember:'capacity-extra'});
 assert(extra.welcome,'it is welcomed');assert.equal(extra.welcome.pairing,undefined,'without a credential');
 assert.equal(extra.seat().approved,true);assert.equal(c.pairings.list().length,512);
});

test('Let in hands the credential only to an encrypted connection',async t=>{
 const c=await setup(t,{ask:true}),p=await c.phone({remember:'plain-resume-0001',pairingUpdates:1});
 assert(!p.seat().approved);assert(p.seat().pendingRemember,'it asked to be remembered while waiting');
 p.ws.terminate();await until(()=>!p.seat().ws);
 const plain=await c.phone({resume:p.welcome.resume,secure:false,pairingUpdates:1});
 assert.equal(plain.seat().pendingRemember,undefined,'a plain connection drops the pending request');
 assert.equal((await c.api({action:'let-in',playerId:plain.id})).status,200);await pause(30);
 assert(!plain.frames.some(f=>f.type==='paired'),'no credential over the plain socket');
 assert.equal(c.pairings.list().length,0);
});

test('the same refusal is sent again after a few seconds, not once per connection for good',async t=>{
 let now=10000;const c=await setup(t,{ask:false,clock:()=>now}),p=await c.phone();
 assert.equal((await c.api({action:'controller',playerId:p.id,kind:'keyboard'})).status,200);
 const refuse=()=>p.event('type-text',{text:'x'.repeat(300)}),errors=()=>p.frames.filter(f=>f.type==='error').length;
 refuse();await until(()=>errors()===1);
 refuse();refuse();await pause(30);assert.equal(errors(),1,'not on every touch');
 now+=3100;refuse();await until(()=>errors()===2);
});

test('the helper\'s answer to a release does not retire a controller choice or a quick switch in progress',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone({features:['surface-quick','surface-keyboard-live']});
 // The real helper answers each release with a reset of its own, at once (the recording stub does not).
 let answers=0;const push=c.events.push.bind(c.events);
 c.events.push=e=>{const n=push(e);if(e.type==='system'&&e.action==='release'){answers++;queueMicrotask(()=>c.app.helperMessage({type:'system-reset',enabled:true,reason:'release'}));}return n;};
 const kind=()=>c.app.seats.get(p.id).controller?.kind??'gamepad';
 for(const target of ['keyboard','trackpad','keyboard']){
  p.input([0]);await pause(40);p.input([]);await pause(40);
  assert.equal((await c.api({action:'controller',playerId:p.id,kind:target})).status,200);
  await until(()=>kind()===target,'the owner\'s choice of '+target+' applies');
 }
 assert(answers>=1,'the bridge released, and the helper answered');
 const screen=()=>p.frames.filter(f=>f.type==='view').at(-1)?.view?.surface?.id;
 await until(()=>screen()==='desktop/keyboard');
 p.event('keyboard-input',{deleteBefore:0,text:'a'});await until(()=>c.events.some(e=>e.action==='edit'));
 p.event('surface-switch',{from:'keyboard',to:'trackpad'});
 await until(()=>kind()==='trackpad'&&screen()==='desktop/trackpad','the quick switch applies right after typing');
});
