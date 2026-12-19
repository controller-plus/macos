import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {setup,root,pause,until} from './support/desktop-review-fixture.mjs';
import {BUILT_INS} from '../runtime/web/preset-model.mjs';
const clone=id=>structuredClone(BUILT_INS.find(p=>p.id===id));
const input=ids=>({axes:[0,0,0,0],buttons:Array.from({length:16},(_,i)=>ids.includes(i)?1:0)});
async function edit(c,p,preset){assert.equal((await c.api({action:'preset-edit-phone',playerId:p.id,preset})).status,200);}
async function deck(c,p,action){
 const r=await fetch(c.base+'/api/decks',{method:'POST',headers:{Authorization:'Bearer '+c.app.ownerToken,'Content-Type':'application/json'},body:JSON.stringify({name:'Input fixture',pages:[{id:'main',name:'Main',keys:[{id:'run',label:'Run',action}]},{id:'other',name:'Other',keys:[]}]})});assert.equal(r.status,200);const d=await r.json();
 assert.equal((await c.api({action:'controller',playerId:p.id,kind:'deck',deckId:d.id})).status,200);return d;
}
async function revoke(c,p,pairing,boundary){
 if(boundary==='phone-forget'){p.event('unpair',{});await until(()=>!c.pairings.key(pairing.id));}
 else assert.equal((await c.api({action:boundary,playerId:p.id,pairing:pairing.id})).status,200);
}
const admissions=['tls','plain-resume','relay','webrtc-upgrade','resume','handoff','reconnect','second-relay-phone'];
test('admission table: revoked proof never approves; retained disk pairings approve on every route',async t=>{
 const table=[];
 for(const route of admissions)for(const boundary of ['remove','forget','phone-forget','retained','restart','live-let-in','duplicate-device'])await t.test(route+' / '+boundary,async t=>{
  const directory=await fs.mkdtemp(path.join(root,'tmp','pairings-'));
  let c=await setup(t,{ask:false,pairingDirectory:directory}),p=await c.phone({remember:'admission-'+route}),pairing=p.welcome.pairing;
  await c.api({action:'ask-new-phones',enabled:true});
  assert.equal(p.welcome.pending,false);assert.equal(p.welcome.pairingCode,undefined);
  if(boundary==='duplicate-device'){
   c.pairings.create({device:'admission-'+route});
   assert(c.pairings.verify(pairing.id,pairing.secret));
  }
  if(boundary==='live-let-in'){
   const waiting=await c.phone({remember:'live-'+route,pairingUpdates:1,});
   assert(waiting.welcome.pending);assert(waiting.welcome.pairingCode);
   assert.equal((await c.api({action:'let-in',playerId:waiting.id})).status,200);
   await until(()=>waiting.frames.some(f=>f.type==='paired'));
   assert.equal(waiting.ws.readyState,1);pairing=waiting.frames.find(f=>f.type==='paired').pairing;p=waiting;
   assert(c.pairings.key(pairing.id));assert(p.seat().layoutApproved);
  }

  if(boundary==='restart'){await c.pairings.flush();await c.app.close();c=await setup(t,{ask:true,pairingDirectory:directory});p=await c.phone({pairing});assert(p.seat().approved);}
  const rid='matrix:p9';
  if(['relay','webrtc-upgrade','handoff','second-relay-phone'].includes(route)){
   if(route==='second-relay-phone')c.remote().join('matrix:p8','Keep room open');
   c.remote().join(rid,'Remembered',{pairing:pairing.id});
   p={...p,seat:()=>c.app.seats.get(p.id),input:ids=>c.remote().input(rid,input(ids)),event:(event,payload)=>c.remote().event(rid,event,payload)};
   if(route==='webrtc-upgrade'){c.remote().contract(rid);c.remote().activate(rid,{});c.remote().route(rid,'webrtc',3);}
   if(route==='handoff'){p=await c.phone({pairing});assert(p.seat().handoff);}
  } else if(route==='plain-resume'||route==='resume')p=await c.phone({secure:route!=='plain-resume',resume:p.welcome.resume});
  else if(route==='reconnect'){p.ws.terminate();await until(()=>!p.seat().ws);p=await c.phone({pairing});}
  const retained=['retained','restart','live-let-in','duplicate-device'].includes(boundary);
  assert(p.seat().approved,'retained approval before revocation');
  if(!retained)await revoke(c,p,pairing,boundary);
  const mark=c.events.length;
  if(p.ws?.readyState===1||['relay','webrtc-upgrade','second-relay-phone'].includes(route))p.input([0]);
  if(!retained){
   c.remote().join('matrix:stale','Old proof',{pairing:pairing.id});c.remote().input('matrix:stale',input([0]));
   const again=await c.phone({pairing});assert(!again.welcome);
   const resume=await c.phone({resume:p.welcome?.resume});assert(!resume.seat()?.approved);
   assert(![...c.app.seats.values()].some(s=>s.pairingId===pairing.id&&s.approved));
   await pause(20);assert(!c.events.slice(mark).some(e=>e.down));
  }else{
   await until(()=>c.events.slice(mark).some(e=>e.key==='Space'&&e.down));
   p.input([]);await until(()=>c.events.slice(mark).some(e=>e.key==='Space'&&!e.down));
  }
  table.push({route,boundary,result:retained?'approved without asking; one Space down/up':'no approval or pressed output; stale proof and reconnect rejected'});
  await c.app.close();
 });
 await fs.writeFile(path.join(root,'admission-table.json'),JSON.stringify(table,null,2));
});

const boundaries=['helper-reset','helper-exit','helper-restart','permission-lost','permission-regained','disconnect','remove','forget','phone-forget','layout-edit','mode','controller','trackpad-takeover','shutdown','deck-page'];
const pendingKinds=['left-tap','right-tap','mapped-hold-repeat','mouse-hold','pointer-ticker','scroll-ticker','scroll-momentum','deck-delay','deck-queued','deck-media-in-flight','handoff-pending','handoff-peer-drain'];
test('pending-work table: all input work expires at every authority boundary',async t=>{
 const table=[];
 for(const kind of pendingKinds)for(const boundary of boundaries)await t.test(kind+' / '+boundary,async t=>{
  let now=10000,proc,unblock,started=false;
  const nativeHolds=new Map(),nativeTrace=[];
  const resetNative=()=>{for(const [id,event] of nativeHolds){nativeTrace.push({...event,down:false,reset:true});nativeHolds.delete(id);}};
  const spawnHelper=()=>{proc=new EventEmitter();proc.stdin=new PassThrough();proc.stdout=new PassThrough();proc.stderr=new PassThrough();proc.exitCode=null;const exit=()=>{if(proc.exitCode!==null)return;resetNative();proc.exitCode=0;proc.emit('exit',0);};proc.kill=exit;proc.stdin.on('finish',exit);
   proc.stdin.on('data',raw=>{for(const line of String(raw).trim().split('\n')){const f=JSON.parse(line);if(f.type!=='system')continue;if(f.action==='release')resetNative();if(['key','click'].includes(f.action)){const id=f.action+':'+(f.key??f.button);if(f.down===nativeHolds.has(id))continue;nativeTrace.push(f);if(f.down)nativeHolds.set(id,f);else nativeHolds.delete(id);}}});return proc;};
  const helperOptions={startHelper:true,helper:'/fixture/recording-helper',spawnHelper};
  if(kind==='deck-queued')helperOptions.actionRunner=async(_a,ctx)=>{if(!started){started=true;await new Promise(r=>unblock=r);}return {ok:await ctx.native({type:'system',action:'key',key:'Escape',down:true})};};
  if(kind==='deck-media-in-flight')helperOptions.actionRunner=async(_a,ctx)=>{await ctx.native({type:'system',action:'key',key:'MediaPlayPause',down:true});started=true;await new Promise(r=>unblock=r);await ctx.native({type:'system',action:'key',key:'MediaPlayPause',down:false});return {ok:true};};
  const peer={};const c=await setup(t,{ask:false,clock:()=>now,remoteMethods:{peerRoute:()=>peer,peerDrain:()=>({active:true}),drainPeer:()=>[input([0])]},helperOptions});let p=await c.phone({remember:'pending-'+kind});const pairing=p.welcome.pairing;
  // Work from other roles must be cancelled on entering Trackpad, before
  // another phone can take its ownership.
  let d;
  if(kind.startsWith('handoff-')){c.remote().join('pending:p1','Handoff',{pairing:pairing.id});p=await c.phone({pairing,features:kind==='handoff-peer-drain'?['relay-drain','peer-drain']:['relay-drain']});p.input(kind==='handoff-pending'?[0]:[]);await until(()=>p.seat().handoff?.pending.length===1);}
  else if(kind.startsWith('deck-')){
   d=await deck(c,p,kind==='deck-delay'?{type:'multi',steps:[{delay:100,action:{type:'hotkey',keys:['Escape']}}]}:{type:'media',key:'play-pause'});
   p.event('deck-key',{page:'main',key:'run'});await until(()=>p.seat().actionCount===1);if(kind!=='deck-delay')await until(()=>started);
   if(kind==='deck-queued'){p.event('deck-key',{page:'main',key:'run'});await until(()=>p.seat().actionCount===2);}
  }else if(kind==='scroll-momentum'){
   await c.api({action:'controller',playerId:p.id,kind:'trackpad'});
   p.event('trackpad-touch',{fingers:2});
   for(let i=0;i<6;i++){now+=16;p.event('scroll',{dx:0,dy:8});await pause(2);}
   p.event('trackpad-touch',{fingers:0});await until(()=>p.seat().trackpadFeel?.scroll.momentum);
  }else{
   const preset=clone('arrows');preset.buttons[0]={type:'key',code:'Space'};preset.buttons[1]={type:'mouse',button:0};
   for(let side=0;side<2;side++){preset.buttons[10+side]={type:'key',code:'Backspace'};preset.sticks[side].doubleTap={type:'key',code:'Escape'};}
   if(kind==='pointer-ticker')preset.sticks[0].mode='mouse';if(kind==='scroll-ticker')preset.sticks[0].mode='scroll';
   await edit(c,p,preset);
   if(kind.endsWith('tap')){const side=kind==='left-tap'?0:1;p.input([10+side]);await until(()=>p.seat().input.buttons[10+side]);p.input([]);await until(()=>!p.seat().input.buttons[10+side]);}
   else if(kind==='mapped-hold-repeat'||kind==='mouse-hold'){p.input([kind==='mouse-hold'?1:0]);await until(()=>c.events.some(e=>e.down));}
   else {p.input([],[1,0,0,0]);await pause(25);}
  }
  if(boundary==='helper-reset'){resetNative();c.app.helperMessage({type:'system-reset',reason:'watchdog',enabled:true});}
  if(['helper-exit','helper-restart'].includes(boundary)){resetNative();proc.exitCode=1;proc.emit('exit',1);if(boundary==='helper-restart'){c.app.helperMessage({type:'system-reset',reason:'startup',enabled:false});c.app.helperMessage({type:'capabilities',os:'macOS',gamepadAvailable:false});c.app.helperMessage({type:'system-permission',enabled:true});}}
  if(boundary.startsWith('permission-')){c.app.helperMessage({type:'system-permission',enabled:false});if(boundary==='permission-regained')c.app.helperMessage({type:'system-permission',enabled:true});}
  if(boundary==='disconnect'){p.ws.terminate();await until(()=>kind.startsWith('handoff-')?!p.seat().handoff:!p.seat().ws);}
  if(['remove','forget','phone-forget'].includes(boundary))await revoke(c,p,pairing,boundary);
  if(boundary==='layout-edit'){if(d){d.pages[0].keys[0].label='Changed';await fetch(c.base+'/api/decks',{method:'POST',headers:{Authorization:'Bearer '+c.app.ownerToken,'Content-Type':'application/json'},body:JSON.stringify(d)});}else await edit(c,p,clone('retro'));}
  if(boundary==='mode')await c.api({action:'mode',playerId:p.id,presetId:'wasd'});
  if(boundary==='controller')await c.api({action:'controller',playerId:p.id,kind:'keyboard'});
  if(boundary==='trackpad-takeover'){
   if(kind!=='scroll-momentum'){await c.api({action:'controller',playerId:p.id,kind:'trackpad'});p.event('trackpad-touch',{fingers:1});await until(()=>p.seat().trackpadFeel);}
   const q=await c.phone();await c.api({action:'controller',playerId:q.id,kind:'trackpad'});q.event('trackpad-touch',{fingers:1});await until(()=>!p.seat().trackpadFeel);
  }
  if(boundary==='deck-page'){
   if(!d)d=await deck(c,p,{type:'media',key:'play-pause'});
   p.event('deck-page',{page:'other'});await until(()=>p.seat().deckPage==='other');
   p.event('deck-page',{page:'main'});await until(()=>p.seat().deckPage==='main');
  }
  if(boundary==='shutdown'){const closing=c.app.close();unblock?.();await closing;}
  const mark=c.events.length;unblock?.();if(kind.startsWith('handoff-'))c.remote().event('pending:p1','handoff-end',{token:p.welcome.handoffDrain,seq:1,...(kind==='handoff-peer-drain'?{peer:true}:{})},{peer});now+=1400;await pause(140);
  assert(!c.events.slice(mark).some(e=>e.type==='system'&&(e.down||['text','edit','tap','move'].includes(e.action)||e.action==='scroll'&&(e.x||e.y))),JSON.stringify(c.events.slice(mark)));
  const keyEvents=c.events.filter(e=>e.type==='system'&&['key','click'].includes(e.action));
  const held=new Set();for(const e of keyEvents){const id=e.action+':'+(e.key??e.button);if(e.down){assert(!held.has(id),'duplicate down');held.add(id);}else{assert(held.has(id),'unmatched up');held.delete(id);}}
  // Native reset/exit reports acknowledge their releases. Check those exact
  // recording edges too, including the implicit ups the bridge does not post.
  if(!['helper-reset','helper-exit','helper-restart'].includes(boundary))assert.equal(held.size,0,'every down has an up');
  assert.equal(nativeHolds.size,0,'recording native state has no held keys or buttons');
  assert.equal(nativeTrace.filter(e=>e.down).length,nativeTrace.filter(e=>!e.down).length,'one native up per down');
  table.push({kind,boundary,downs:nativeTrace.filter(e=>e.down).length,ups:nativeTrace.filter(e=>!e.down).length,result:'no later input; one up per down, including acknowledged native resets'});await c.app.close();
 });
 await fs.writeFile(path.join(root,'pending-table.json'),JSON.stringify(table,null,2));
});

const pressPaths=['mapped-hold','mapped-tap','mapped-double-tap','mapped-double-click','trackpad-key','trackpad-click','trackpad-tap','keyboard-key','typed-text','deck-hotkey','deck-macro','deck-media','system-key','system-click','system-text'];
test('press table: every producer shares existing same-phone and other-phone holds',async t=>{
 const table=[];
 for(const source of pressPaths)for(const owner of ['same-phone','other-phone'])await t.test(source+' / '+owner,async t=>{
  const c=await setup(t,{ask:false}),p=await c.phone(),q=owner==='same-phone'?p:await c.phone();
  const mouse=['mapped-double-click','trackpad-click','trackpad-tap','system-click'].includes(source),media=source==='deck-media';
  const key=media?'MediaPlayPause':['trackpad-key','keyboard-key'].includes(source)?'Enter':source.includes('text')?'KeyA':'Space';
  const target=mouse?{type:'mouse',button:0}:{type:'key',code:key};
  if(source.startsWith('mapped')){
   const preset=clone('arrows');preset.buttons[0]=target;preset.buttons[1]=target;preset.buttons[10]=target;preset.sticks[0].doubleTap=target;
   if(source==='mapped-double-click')preset.buttons[1]={type:'double-click'};await edit(c,p,preset);
  }else if(source.startsWith('trackpad'))await c.api({action:'controller',playerId:p.id,kind:'trackpad'});
  else if(['keyboard-key','typed-text'].includes(source))await c.api({action:'controller',playerId:p.id,kind:'keyboard'});
  else if(source.startsWith('deck'))await deck(c,p,source==='deck-hotkey'?{type:'hotkey',keys:['ctrl','Space']}:source==='deck-macro'?{type:'multi',steps:[{delay:0,action:{type:'hotkey',keys:['Space']}}]}:{type:'media',key:'play-pause'});
  else {await c.api({action:'allow-system',playerId:p.id,enabled:true});assert(p.seat().systemRequested);}
  // Model a resident sustained contribution independently of the producer being
  // tested. This also covers combinations a role switch normally releases.
  const held=q.seat();
  if(source.startsWith('mapped')){if(q!==p){const preset=clone('arrows');preset.buttons[0]=target;await edit(c,q,preset);}q.input([0]);}
  else {held.neutral=false;held.lastInput=Date.now();held.systemKeys=new Set(mouse?[]:[key]);held.systemMouse=new Set(mouse?[0]:[]);held.systemAllowed=true;held.systemRequested=true;c.app.helperMessage({type:'system-permission',enabled:true});}
  const press=ids=>p.input(owner==='same-phone'&&source.startsWith('mapped')?[0,...ids]:ids);
  // A held key's repeats are neither a press nor a release (key-repeat.test.mjs covers them).
  const matches=e=>e.type==='system'&&e.action===(mouse?'click':'key')&&(mouse?e.button===0:e.key===key)&&!e.repeat;
  await until(()=>c.events.some(e=>matches(e)&&e.down));
  if(source==='mapped-hold'){press([1]);await pause(12);press([]);}
  if(['mapped-tap','mapped-double-tap'].includes(source)){press([10]);await pause(12);press([]);await pause(12);if(source==='mapped-double-tap'){press([10]);await pause(12);press([]);}else await pause(310);}
  if(source==='mapped-double-click'){press([1]);await pause(12);press([]);}
  if(['trackpad-key','keyboard-key'].includes(source))p.event('trackpad-key',{key:'enter'});
  if(source==='trackpad-click'){p.event('click',{button:0,down:true});p.event('click',{button:0,down:false});}
  if(source==='trackpad-tap')p.event('trackpad-key',{key:'left'});
  if(['typed-text','system-text'].includes(source))p.event(source==='typed-text'?'type-text':'system',source==='typed-text'?{text:'a'}:{action:'text',text:'a'});
  if(source.startsWith('deck')){p.event('deck-key',{page:'main',key:'run'});await until(()=>p.seat().actionCount===0);}
  if(source==='system-key'){p.event('system',{action:'key',key,down:true});p.event('system',{action:'key',key,down:false});}
  if(source==='system-click'){p.event('system',{action:'click',button:0,down:true});p.event('system',{action:'click',button:0,down:false});}
  await pause(25);
  // Sustained system input has the same owner token; its explicit up ends that
  // owner's hold. Pulses use a separate token and cannot do so.
  const sameSystem=owner==='same-phone'&&['system-key','system-click','trackpad-click'].includes(source);
  assert.deepEqual(c.events.filter(matches).map(e=>e.down),sameSystem?[true,false]:[true]);
  if(source.startsWith('mapped')){q.input([]);await until(()=>c.events.filter(matches).length===2);}else{held.systemKeys.clear();held.systemMouse.clear();c.app.helperMessage({type:'system-permission',enabled:true});}
  assert.deepEqual(c.events.filter(matches).map(e=>e.down),[true,false]);
  if(source.includes('text'))assert(c.events.some(e=>e.action===(source==='typed-text'?'edit':'text')&&e.text==='a'));
  table.push({source,owner,result:'one down, one final up; pulses do not lift sustained hold'});await c.app.close();
 });
 await fs.writeFile(path.join(root,'hold-table.json'),JSON.stringify(table,null,2));
});

test('Swift key, mouse, media, hotkey and Unicode paths use guarded hold transitions',async()=>{
 const source=await fs.readFile(new URL('../Sources/InputHelper.swift',import.meta.url),'utf8');
 const condition=source.match(/guard (down != heldKeys.contains\(key\)) else \{ return \}/)?.[1];assert(condition);
 const changes=Function('down','heldKeys','key','return '+condition.replace(' != ',' !== ').replace('heldKeys.contains(key)','heldKeys.has(key)'));
 const normal=source.slice(source.indexOf('    func hotkey('),source.indexOf('    func sound('));
 assert.match(normal,/let added = keys.filter \{ !heldKeys.contains\(\$0\) \}/);assert.match(normal,/for key in added \{ postKey\(key, true\) \}/);assert.match(normal,/for key in added.reversed\(\) \{ postKey\(key, false\) \}/);
 assert.match(source,/guard down != heldMouse.contains\(b\) else \{ return \}/);assert.match(source,/guard down != heldMedia.contains\(code\) else \{ return \}/);
 assert.match(source,/postMedia\(code, r.down == true\)/);assert.match(source,/postKey\(key, r.down == true, repeating: r.`repeat` == true\)/);
 // A repeat changes no hold and is posted only for a key that is held.
 assert.match(source,/if repeating \{ guard down, heldKeys.contains\(key\) else \{ return \} \}/);
 assert.match(source,/first\(where: \{ !heldKeys.contains\(\$0\) \}\)/);const unicode=source.slice(source.indexOf('    func typeText('),source.indexOf('    func hotkey('));
 assert.match(unicode,/guard let unicodeKey = .*first\(where: \{ !heldKeys.contains\(\$0\) \}\) else \{ return \}/);
 assert.match(unicode,/virtualKey:unicodeKey,keyDown:down/);assert.match(unicode,/event.flags = \[\]/);
 assert(!/heldKeys\.(insert|remove)/.test(unicode),'Unicode packets never change a resident hold');
 for(const producer of ['key','hotkey','Unicode'])for(const owner of ['same','other']){
  const held=new Set(),trace=[];const post=(key,down)=>{if(!changes(down,held,key))return;if(down)held.add(key);else held.delete(key);trace.push([key,down]);};post(0,true);
  if(producer==='hotkey'){const added=[59,0].filter(k=>!held.has(k));for(const key of added)post(key,true);for(const key of added.reverse())post(key,false);}
  else if(producer==='Unicode'){const key=Array.from({length:128},(_,i)=>i).find(k=>!held.has(k));post(key,true);post(key,false);}
  else post(0,true);
  assert.deepEqual(trace.filter(([key])=>key===0),[[0,true]],producer+' '+owner);post(0,false);assert.deepEqual(trace.filter(([key])=>key===0),[[0,true],[0,false]]);
 }
});
