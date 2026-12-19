// Recording-only extensions of the admission, pending-work and shared-hold tables.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {setup,root,pause,until} from './support/desktop-review-fixture.mjs';
import {createDeckStore} from '../runtime/decks.mjs';
import {BUILT_INS} from '../runtime/web/preset-model.mjs';
const features=['surface-quick','surface-keyboard-live'];
const clone=id=>structuredClone(BUILT_INS.find(p=>p.id===id));
const choose=(c,p,kind='keyboard',deckId)=>c.api({action:'controller',playerId:p.id,kind,...(deckId?{deckId}:{})});
const commands=c=>c.events.filter(e=>e.type==='system'&&['edit','tap'].includes(e.action));
const writeTable=(name,rows)=>fs.writeFile(path.join(root,name+'.json'),JSON.stringify(rows,null,2));
function recorder() {
 const processes=[],wire=[],edges=[],held=new Map();
 const reset=()=>{for(const [id,f] of held){edges.push({...f,down:false,reset:true});held.delete(id);}};
 const edge=f=>{const id=f.action+':'+(f.key??f.button);if(f.down===held.has(id))return;edges.push(f);if(f.down)held.set(id,f);else held.delete(id);};
 const spawnHelper=()=>{
  const proc=new EventEmitter();processes.push(proc);
  proc.stdin=new PassThrough();proc.stdout=new PassThrough();proc.stderr=new PassThrough();proc.exitCode=null;
  proc.kill=()=>{if(proc.exitCode!==null)return;reset();proc.exitCode=0;proc.emit('exit',0);};proc.stdin.on('finish',proc.kill);
  proc.stdin.on('data',raw=>{for(const line of String(raw).trim().split('\n')){
   const f=JSON.parse(line);wire.push(f);
   if(f.type==='system'&&['key','click'].includes(f.action))edge(f);
   // This models guarded utility pulses only; edit commands are deliberately
   // indivisible recordings, not an assertion of observed CoreGraphics output.
   if(f.type==='system'&&f.action==='tap'&&!held.has('key:'+f.key)){edge({action:'key',key:f.key,down:true});edge({action:'key',key:f.key,down:false});}
   if(f.type==='system'&&f.action==='release')reset();
  }});
  return proc;
 };
 return {wire,edges,held,reset,processes,helperOptions:{startHelper:true,helper:'/fixture/recording-helper',spawnHelper}};
}
async function makeDeck(c,p) {
 const response=await fetch(c.base+'/api/decks',{method:'POST',headers:{Authorization:'Bearer '+c.app.ownerToken,'Content-Type':'application/json'},body:JSON.stringify({name:'Boundary fixture',pages:[{id:'main',name:'Main',keys:[]},{id:'other',name:'Other',keys:[]}]})});
 assert.equal(response.status,200);const d=await response.json();assert.equal((await choose(c,p,'deck',d.id)).status,200);return d;
}
const boundaries=['helper-reset','helper-exit','helper-restart','permission-lost','permission-regained','disconnect','remove','forget','phone-forget','layout-edit','mode','controller','trackpad-takeover','shutdown','deck-page'];
const pendingKinds=['typing-queued','typing-in-flight','utility-repeat-queued','surface-switch-in-flight','touch-contact','touch-lift-momentum'];
test('surface pending-work table: typing, switches and contacts expire at every boundary',async t=>{
 const rows=[];
 for(const kind of pendingKinds)for(const boundary of boundaries)await t.test(kind+' / '+boundary,async t=>{
  let now=10000,delayWrite=false,unblock,writeStarted=false;
  t.after(()=>unblock?.());
  const r=recorder(),decks=createDeckStore({platform:'darwin',write:async()=>{if(delayWrite){delayWrite=false;writeStarted=true;await new Promise(resolve=>unblock=resolve);}}});
  const c=await setup(t,{ask:false,clock:()=>now,helperOptions:{...r.helperOptions,decks}}),p=await c.phone({remember:'surface-pending-'+kind,features}),pairing=p.welcome.pairing;
  let first,change;
  if(kind.startsWith('typing-')||kind==='utility-repeat-queued'){
   await choose(c,p);
   p.event('keyboard-input',kind==='utility-repeat-queued'?{key:'ArrowLeft'}:{deleteBefore:1,text:'in flight'});
   await until(()=>commands(c).length===1);first=commands(c)[0];
   if(kind!=='typing-in-flight'){
    p.event('keyboard-input',kind==='utility-repeat-queued'?{key:'ArrowLeft'}:{deleteBefore:1,text:'cancelled'});
    p.event('keyboard-input',kind==='utility-repeat-queued'?{key:'ArrowLeft'}:{deleteBefore:1,text:'also cancelled'});
    // A following ping proves the pending input was received before the boundary.
    p.frame({type:'ping',at:123});await until(()=>p.frames.some(f=>f.type==='pong'&&f.at===123));
   }
  }else{
   await choose(c,p,'trackpad');p.event('trackpad-touch',{fingers:kind==='touch-lift-momentum'?2:1});await until(()=>p.seat().trackpadFeel);
   if(kind==='surface-switch-in-flight'){
    delayWrite=true;p.event('surface-switch',{from:'trackpad',to:'keyboard'});await until(()=>writeStarted&&p.seat().switching);change=p.seat().controllerChange;
   }else if(kind==='touch-lift-momentum'){
    for(let i=0;i<6;i++){now+=16;p.event('scroll',{dx:0,dy:8});await pause(2);}
    p.event('trackpad-touch',{fingers:1});p.event('trackpad-touch',{fingers:0});await until(()=>p.seat().trackpadFeel?.scroll.momentum);
   }else {p.event('click',{button:0,down:true});await until(()=>r.held.has('click:0'));}
  }
  let operation;
  if(boundary==='helper-reset'){r.reset();c.app.helperMessage({type:'system-reset',reason:'watchdog',enabled:true});}
  if(['helper-exit','helper-restart'].includes(boundary)){
   r.processes.at(-1).kill();
   if(boundary==='helper-restart'){
    // Same process-lifecycle fixture as the original table. The actual helper
    // replacement and late old-process acknowledgement are checked below.
    c.app.helperMessage({type:'system-reset',reason:'startup',enabled:false});
    c.app.helperMessage({type:'capabilities',os:'macOS',gamepadAvailable:false,pointerMode:'position'});
    c.app.helperMessage({type:'system-permission',enabled:true});
   }
  }
  if(boundary.startsWith('permission-')){c.app.helperMessage({type:'system-permission',enabled:false});if(boundary==='permission-regained')c.app.helperMessage({type:'system-permission',enabled:true});}
  if(boundary==='disconnect'){p.ws.terminate();await until(()=>!p.seat().ws);}
  if(boundary==='remove'||boundary==='forget')operation=c.api({action:boundary,playerId:p.id,pairing:pairing.id});
  if(boundary==='phone-forget'){p.event('unpair',{});await until(()=>!p.seat().approved);}
  if(boundary==='layout-edit')operation=c.api({action:'preset-edit-phone',playerId:p.id,preset:clone('retro')});
  if(boundary==='mode')operation=c.api({action:'mode',playerId:p.id,presetId:'wasd'});
  if(boundary==='controller')operation=choose(c,p,'gamepad');
  if(boundary==='deck-page')operation=(async()=>{await choose(c,p,'gamepad');return makeDeck(c,p);})();
  if(boundary==='trackpad-takeover'){
   // Keyboard work must first retire on entry to Trackpad, as in the original table.
   if(kind.startsWith('typing-')||kind==='utility-repeat-queued')await choose(c,p,'trackpad');
   const q=await c.phone();await choose(c,q,'trackpad');q.event('trackpad-touch',{fingers:1});
   await until(()=>q.seat().trackpadFeel);
  }
  if(boundary==='shutdown')operation=c.app.close();
  if(change)await until(()=>p.seat()?.controllerChange!==change,'the boundary retires the saved switch');
  unblock?.();
  if(operation){const result=await operation;if(result?.status)assert.equal(result.status,200);}
  if(boundary==='remove')await until(()=>!c.app.seats.has(p.id));
  if(boundary==='deck-page'){p.event('deck-page',{page:'other'});await until(()=>p.seat().deckPage==='other');p.event('deck-page',{page:'main'});await until(()=>p.seat().deckPage==='main');}
  if(boundary==='phone-forget')await until(()=>decks.choiceFor(pairing.id).kind==='gamepad');
  if(change){
   assert(!p.seat()?.switching);
   assert.notEqual(p.seat()?.controller.kind,'keyboard','the retired switch did not change the seat');
   assert.notEqual(decks.choiceFor(pairing.id).kind,'keyboard','the retired switch did not persist');
   assert(!p.frames.some(f=>f.type==='view'&&f.view?.surface?.id==='desktop/keyboard'));
  }
  const mark=c.events.length;
  if(first)c.app.helperMessage({type:'typing-ack',typingId:first.typingId});
  now+=1400;await pause(55);
  assert(!c.events.slice(mark).some(e=>e.type==='system'&&(e.action==='edit'||e.action==='tap'||e.down||e.action==='text'||e.action==='move'||e.action==='scroll'&&(e.x||e.y))),JSON.stringify(c.events.slice(mark)));
  assert.equal(r.held.size,0,'every sustained native hold is released');
  assert.equal(r.edges.filter(e=>e.down).length,r.edges.filter(e=>!e.down).length);
  const sent=commands(c);
  if(first)assert.equal(sent.length,1,'one previously dispatched command, no queued command or replay');
  rows.push({kind,boundary,downs:r.edges.filter(e=>e.down).length,ups:r.edges.filter(e=>!e.down).length,dispatchedTyping:sent.length,result:first?'one irrevocable command already dispatched; no queued or repeated output':'no later input or saved switch; holds balanced'});
  await c.app.close();
 });
 await writeTable('surface-pending-table',rows);
});

const utilityKeys=['Backspace','Enter','Tab','Escape','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'];
const legacyNames={Backspace:'backspace',Enter:'enter',Tab:'tab',Escape:'escape',ArrowLeft:'arrow-left',ArrowRight:'arrow-right',ArrowUp:'arrow-up',ArrowDown:'arrow-down'};
const producers=[...utilityKeys.map(key=>({source:'live-'+key,key,event:'keyboard-input',payload:{key}})),...utilityKeys.map(key=>({source:'legacy-'+key,key,event:'trackpad-key',payload:{key:legacyNames[key]}})),...['left','right'].map(key=>({source:'trackpad-'+key,mouse:true,key:key==='left'?0:1,event:'trackpad-key',payload:{key}})),{source:'queued-utility',key:'Backspace',event:'keyboard-input',payload:{key:'Backspace'},queued:true}];
test('surface press table: all utility keys and queued taps preserve same-phone and other-phone holds',async t=>{
 const rows=[];
 for(const producer of producers)for(const owner of ['same-phone','other-phone'])await t.test(producer.source+' / '+owner,async t=>{
  const r=recorder(),c=await setup(t,{ask:false,clock:()=>10000,helperOptions:r.helperOptions}),p=await c.phone({features}),q=owner==='same-phone'?p:await c.phone();
  await choose(c,p,producer.mouse?'trackpad':'keyboard');
  if(producer.queued){p.event('keyboard-input',{deleteBefore:0,text:'before'});await until(()=>commands(c).length===1);p.event(producer.event,producer.payload);p.frame({type:'ping',at:41});await until(()=>p.frames.some(f=>f.type==='pong'&&f.at===41));}
  const holder=q.seat();holder.neutral=false;holder.lastInput=10000;holder.systemAllowed=true;holder.systemRequested=true;
  holder.systemKeys=new Set(producer.mouse?[]:[producer.key]);holder.systemMouse=new Set(producer.mouse?[producer.key]:[]);
  c.app.helperMessage({type:'system-permission',enabled:true});
  const id=(producer.mouse?'click:':'key:')+producer.key;await until(()=>r.held.has(id));
  if(producer.queued)c.app.helperMessage({type:'typing-ack',typingId:commands(c)[0].typingId});else p.event(producer.event,producer.payload);
  p.frame({type:'ping',at:42});await until(()=>p.frames.some(f=>f.type==='pong'&&f.at===42));await pause(5);
  const matches=e=>(producer.mouse?e.action==='click'&&e.button===producer.key:e.action==='key'&&e.key===producer.key);
  assert.deepEqual(r.edges.filter(matches).map(e=>e.down),[true]);
  assert(r.held.has(id));assert(!commands(c).some(e=>e.action==='tap'),'a held utility never bypasses the union');
  holder.systemKeys.clear();holder.systemMouse.clear();c.app.helperMessage({type:'system-permission',enabled:true});
  assert.deepEqual(r.edges.filter(matches).map(e=>e.down),[true,false]);
  // A fresh unheld pulse still works; held-key suppression must not disable typing.
  p.event(producer.event,producer.payload);await until(()=>r.edges.filter(matches).length===4);
  assert.deepEqual(r.edges.filter(matches).map(e=>e.down),[true,false,true,false]);
  rows.push({source:producer.source,owner,heldDowns:1,heldUps:1,result:'pulse suppressed until the independent hold ends; fresh pulse works'});await c.app.close();
 });
 await writeTable('surface-hold-table',rows);
});

const editHoldRows=[];
for(const owner of ['same-phone','other-phone'])test('atomic edits are the only hold exception: '+owner,async t=>{
 const r=recorder(),c=await setup(t,{ask:false,clock:()=>10000,helperOptions:r.helperOptions}),p=await c.phone({features}),q=owner==='same-phone'?p:await c.phone();await choose(c,p);
 const holder=q.seat();holder.neutral=false;holder.lastInput=10000;holder.systemAllowed=true;holder.systemRequested=true;
 holder.systemKeys=new Set(['Backspace','ShiftLeft','KeyA']);c.app.helperMessage({type:'system-permission',enabled:true});
 const mark=r.edges.length;p.event('keyboard-input',{deleteBefore:0,text:'ㄱ'});await until(()=>commands(c).length===1);
 p.event('keyboard-input',{deleteBefore:1,text:'가'});p.event('type-text',{text:' é👩‍💻'});
 const first=commands(c)[0];c.app.helperMessage({type:'typing-ack',typingId:first.typingId});await until(()=>commands(c).length===2);
 c.app.helperMessage({type:'typing-ack',typingId:commands(c)[1].typingId});await until(()=>commands(c).length===3);
 assert.deepEqual(commands(c).map(e=>[e.delete,e.text]),[[0,'ㄱ'],[1,'가'],[0,' é👩‍💻']]);
 assert.equal(r.edges.length,mark,'the bridge sends edits, never physical Backspace or modifier transitions');
 assert.deepEqual([...holder.systemKeys],['Backspace','ShiftLeft','KeyA']);
 // Replay the atomic protocol as an editor; application-specific deletion and
 // CoreGraphics delivery are outside this recording-only check.
 let text='';const graphemes=s=>Array.from(new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(s),x=>x.segment);
 for(const edit of commands(c))text=graphemes(text).slice(0,Math.max(0,graphemes(text).length-edit.delete)).join('')+edit.text;
 assert.equal(text,'가 é👩‍💻');
 holder.systemKeys.clear();c.app.helperMessage({type:'system-permission',enabled:true});assert.equal(r.held.size,0);
 for(const key of ['Backspace','ShiftLeft','KeyA'])assert.deepEqual(r.edges.filter(e=>e.key===key).map(e=>e.down),[true,false]);
 for(const source of ['queued-live-edit','legacy-SEND-edit'])editHoldRows.push({source,owner,result:'exact ordered replacement; no changes to Backspace, Shift or A holds; one final up per held key'});
 await writeTable('surface-edit-hold-table',editHoldRows);
});

const routes=['tls','plain-resume','relay','webrtc-upgrade','resume','handoff','reconnect','second-relay-phone'];
const revocations=['remove','forget','phone-forget','retained','restart','live-let-in','duplicate-device'];
test('surface admission table: feature claims and new events never bypass route admission',async t=>{
 const rows=[];
 for(const route of routes)for(const boundary of revocations)await t.test(route+' / '+boundary,async t=>{
  const directory=await fs.mkdtemp(path.join(root,'tmp','surface-pairings-')),decks=createDeckStore({platform:'darwin'});
  let c=await setup(t,{ask:false,pairingDirectory:directory,helperOptions:{decks}}),p=await c.phone({features,remember:'surface-admission-'+route});let pairing=p.welcome.pairing;
  await choose(c,p);await c.api({action:'ask-new-phones',enabled:true});
  assert.equal(p.welcome.pending,false);assert.equal(p.welcome.pairingCode,undefined);
  if(boundary==='duplicate-device'){
   c.pairings.create({device:'surface-admission-'+route});
   assert(c.pairings.verify(pairing.id,pairing.secret));
  }
  if(boundary==='live-let-in'){
   const waiting=await c.phone({remember:'live-'+route,pairingUpdates:1,features,});
   assert(waiting.welcome.pending);assert(waiting.welcome.pairingCode);
   assert.equal((await c.api({action:'let-in',playerId:waiting.id})).status,200);
   await until(()=>waiting.frames.some(f=>f.type==='paired'));
   assert.equal(waiting.ws.readyState,1);pairing=waiting.frames.find(f=>f.type==='paired').pairing;p=waiting;
   assert(c.pairings.key(pairing.id));assert(p.seat().layoutApproved);
   await choose(c,p);
  }

  if(boundary==='restart'){await c.pairings.flush();await c.app.close();c=await setup(t,{ask:true,pairingDirectory:directory,helperOptions:{decks}});p=await c.phone({pairing,features});}
  const rid='surface:p1',remote=['relay','webrtc-upgrade','second-relay-phone'].includes(route);
  if(remote||route==='handoff'){
   if(route==='second-relay-phone')c.remote().join('surface:p2','Keep room open');
   c.remote().join(rid,'Remembered',{pairing:pairing.id,app:{platform:'ios',version:'1.10.0'}});
   if(route==='webrtc-upgrade'){c.remote().contract(rid);c.remote().activate(rid,{});c.remote().route(rid,'webrtc',3);}
   if(route==='handoff'){p=await c.phone({pairing,features});assert(p.seat().handoff);}
  }else if(route==='plain-resume'||route==='resume')p=await c.phone({secure:route!=='plain-resume',resume:p.welcome.resume,features});
  else if(route==='reconnect'){p.ws.terminate();await until(()=>!p.seat().ws);p=await c.phone({pairing,features});}
  const sendEvent=(event,payload)=>remote?c.remote().event(rid,event,payload):p.event(event,payload);
  if(boundary==='phone-forget'){sendEvent('unpair',{});await until(()=>!c.pairings.key(pairing.id));}
  if(boundary==='remove'||boundary==='forget')assert.equal((await c.api({action:boundary,playerId:p.id,pairing:pairing.id})).status,200);
  const allowed=['retained','restart','live-let-in','duplicate-device'].includes(boundary)&&!remote&&route!=='plain-resume';
  const mark=c.events.length;
  // Feature renegotiation is only legal in hello; events named features or hello
  // cannot restore a revoked grant or change the negotiated capability set.
  sendEvent('features',{features});sendEvent('hello',{features});
  sendEvent('keyboard-input',{deleteBefore:0,text:'admitted'});
  sendEvent('surface-switch',{from:'keyboard',to:'trackpad'});
  if(allowed){
   await until(()=>p.seat().controller.kind==='trackpad');sendEvent('trackpad-touch',{fingers:1});await until(()=>p.seat().trackpadFeel);
   assert(commands(c).some(e=>e.text==='admitted'));
  }else{
   sendEvent('trackpad-touch',{fingers:1});await pause(20);
   assert(!c.events.slice(mark).some(e=>e.type==='system'&&(e.down||['edit','tap','text','move'].includes(e.action)||e.action==='scroll'&&(e.x||e.y))));
   assert(!p.seat()?.trackpadFeel);
   assert.notEqual(decks.choiceFor(pairing.id).kind,'trackpad');
  }
  for(const event of ['keyboard-input','surface-switch','trackpad-touch','feature-negotiation'])rows.push({route,boundary,event,result:allowed?'approved encrypted direct owner only; negotiated surface input works':'no input or assignment authority'});
  if(!['retained','restart','live-let-in','duplicate-device'].includes(boundary)){
   const again=await c.phone({pairing,features});assert(!again.welcome,'feature claims cannot revive revoked proof');
   c.remote().join('surface:stale','Stale',{pairing:pairing.id});c.remote().event('surface:stale','keyboard-input',{deleteBefore:0,text:'revived'});
   assert(!commands(c).some(e=>e.text==='revived'));
  }
  await c.app.close();
 });
 // Waiting seats, and approved direct seats without either feature, are controls
 // beyond the original route/revocation table. Owner assignment itself grants no input.
 for(const state of ['waiting','unnegotiated'])await t.test(state,async t=>{
  const c=await setup(t,{ask:state==='waiting'}),p=await c.phone({features:state==='waiting'?features:[]});await choose(c,p);
  const before=p.seat().actionGeneration;
  p.event('keyboard-input',{deleteBefore:0,text:'denied'});p.event('surface-switch',{from:'keyboard',to:'trackpad'});p.event('trackpad-touch',{fingers:1});
  p.event('features',{features});p.frame({type:'ping',at:97});await until(()=>p.frames.some(f=>f.type==='pong'&&f.at===97));
  assert.equal(commands(c).length,0);assert.equal(p.seat().controller.kind,'keyboard');assert.equal(p.seat().actionGeneration,before);assert(!p.seat().trackpadFeel);
  if(state==='waiting')assert.equal(c.app.view(p.seat()).kind,'gamepad');
  else {assert.deepEqual(p.welcome.features,[]);assert(!JSON.stringify(c.app.view(p.seat())).includes('keyboard-input'));}
  for(const event of ['keyboard-input','surface-switch','trackpad-touch','feature-negotiation'])rows.push({route:'tls',boundary:state,event,result:'no input or assignment authority'});
 });
 await writeTable('surface-admission-table',rows);
});

test('feature negotiation rejects malformed lists and filters unknown names without granting input',async t=>{
 const c=await setup(t,{ask:true});
 for(const value of ['surface-keyboard-live',{},[1],Array(25).fill('surface-quick'),['x'.repeat(49)]]){
  const p=await c.phone({features:value});assert(!p.welcome);assert(p.frames.some(f=>f.code==='invalid_hello'));
 }
 const p=await c.phone({features:['unknown',...features]});assert.deepEqual(p.welcome.features,features);assert(!p.seat().approved);assert.equal(c.app.view(p.seat()).kind,'gamepad');
 const resumed=await c.phone({resume:p.welcome.resume});assert.deepEqual(resumed.welcome.features,[]);assert.equal(resumed.id,p.id);assert(!resumed.seat().approved);
});

test('cancelling one phone preserves another phone queued behind its in-flight edit',async t=>{
 const r=recorder(),c=await setup(t,{ask:false,clock:()=>10000,helperOptions:r.helperOptions}),p=await c.phone({features}),q=await c.phone({features});await choose(c,p);await choose(c,q);
 // Real reset replies expose an unnecessary helper-wide release as cancellation
 // of the other owner's queue, rather than concealing it in the recording stub.
 r.processes[0].stdin.on('data',raw=>{const f=JSON.parse(String(raw));if(f.type==='system'&&f.action==='release')r.processes[0].stdout.write(JSON.stringify({type:'system-reset',reason:'release',enabled:true})+'\n');});
 p.event('keyboard-input',{deleteBefore:0,text:'in flight'});await until(()=>commands(c).length===1);
 p.event('keyboard-input',{deleteBefore:0,text:'cancelled'});p.frame({type:'ping',at:7});await until(()=>p.frames.some(f=>f.type==='pong'&&f.at===7));
 q.event('keyboard-input',{deleteBefore:0,text:'retained'});q.frame({type:'ping',at:8});await until(()=>q.frames.some(f=>f.type==='pong'&&f.at===8));
 await choose(c,p,'gamepad');c.app.helperMessage({type:'typing-ack',typingId:commands(c)[0].typingId});await until(()=>commands(c).length===2);
 assert.deepEqual(commands(c).map(e=>e.text),['in flight','retained']);
});

test('helper reset retires stale acknowledgements and fresh typing works immediately',async t=>{
 const r=recorder(),c=await setup(t,{ask:false,clock:()=>10000,helperOptions:r.helperOptions}),p=await c.phone({features});await choose(c,p);
 p.event('keyboard-input',{deleteBefore:0,text:'old'});await until(()=>commands(c).length===1);const old=commands(c)[0];
 p.event('keyboard-input',{deleteBefore:0,text:'cancelled'});p.frame({type:'ping',at:9});await until(()=>p.frames.some(f=>f.type==='pong'&&f.at===9));
 c.app.helperMessage({type:'system-reset',reason:'watchdog',enabled:true});
 p.event('keyboard-input',{deleteBefore:0,text:'fresh'});await until(()=>commands(c).length===2);const fresh=commands(c)[1];
 p.event('keyboard-input',{key:'Enter'});p.frame({type:'ping',at:10});await until(()=>p.frames.some(f=>f.type==='pong'&&f.at===10));
 c.app.helperMessage({type:'typing-ack',typingId:old.typingId});assert.equal(commands(c).length,2);
 c.app.helperMessage({type:'typing-ack',typingId:fresh.typingId});await until(()=>commands(c).length===3);
 assert.deepEqual(commands(c).map(e=>e.text??e.key),['old','fresh','Enter']);
});

test('backpressure from any helper write blocks queued typing until drain, even after acknowledgement',async t=>{
 const r=recorder(),c=await setup(t,{ask:false,clock:()=>10000,helperOptions:r.helperOptions}),p=await c.phone({features});await choose(c,p);
 p.event('keyboard-input',{deleteBefore:0,text:'first'});await until(()=>commands(c).length===1);
 p.event('keyboard-input',{deleteBefore:0,text:'after drain'});p.frame({type:'ping',at:11});await until(()=>p.frames.some(f=>f.type==='pong'&&f.at===11));
 const stdin=r.processes[0].stdin,write=stdin.write.bind(stdin);let blocked=true;
 stdin.write=(...args)=>{write(...args);return !blocked;};
 c.app.native({type:'front-app'});blocked=false;c.app.native({type:'front-app'});
 c.app.helperMessage({type:'typing-ack',typingId:commands(c)[0].typingId});assert.equal(commands(c).length,1);
 stdin.emit('drain');await until(()=>commands(c).length===2);assert.equal(commands(c)[1].text,'after drain');
});

test('capability permission loss cancels pending typing and saved switches too',async t=>{
 let delay=false,unblock,started=false;t.after(()=>unblock?.());
 const r=recorder(),decks=createDeckStore({platform:'darwin',write:async()=>{if(delay){delay=false;started=true;await new Promise(resolve=>unblock=resolve);}}});
 const c=await setup(t,{ask:false,clock:()=>10000,helperOptions:{...r.helperOptions,decks}}),p=await c.phone({features,remember:'capability-loss'});await choose(c,p);
 p.event('keyboard-input',{deleteBefore:0,text:'dispatched'});await until(()=>commands(c).length===1);p.event('keyboard-input',{deleteBefore:0,text:'cancelled'});
 p.frame({type:'ping',at:12});await until(()=>p.frames.some(f=>f.type==='pong'&&f.at===12));
 c.app.helperMessage({type:'capabilities',os:'macOS',systemEnabled:false});c.app.helperMessage({type:'system-permission',enabled:true});c.app.helperMessage({type:'typing-ack',typingId:commands(c)[0].typingId});assert.equal(commands(c).length,1);
 delay=true;p.event('surface-switch',{from:'keyboard',to:'trackpad'});await until(()=>started);
 c.app.helperMessage({type:'capabilities',os:'macOS',systemEnabled:false});unblock();await decks.flush();
 assert.equal(p.seat().controller.kind,'keyboard');assert.equal(decks.choiceFor(p.welcome.pairing.id).kind,'keyboard');assert(!p.seat().switching);
});

test('a recording helper replacement cannot drain old typing or acknowledge the new process work',async t=>{
 let now=10000;
 const r=recorder(),spawnRecording=r.helperOptions.spawnHelper;
 const spawnHelper=(file,args)=>{
  if(args.includes('--accessibility-probe')){
   const probe=new EventEmitter();probe.stdout=new PassThrough();probe.kill=()=>{};
   queueMicrotask(()=>{probe.stdout.write(JSON.stringify({type:'accessibility-probe',trusted:true}));probe.emit('close',0);});return probe;
  }
  const proc=spawnRecording();
  if(r.processes.length===2)queueMicrotask(()=>{
   for(const f of [{type:'system-reset',reason:'startup',enabled:false},{type:'capabilities',os:'macOS',pointerMode:'position'},{type:'system-permission',enabled:true}])proc.stdout.write(JSON.stringify(f)+'\n');
  });
  return proc;
 };
 const c=await setup(t,{ask:false,clock:()=>now,helperOptions:{...r.helperOptions,spawnHelper}}),p=await c.phone({features});await choose(c,p);
 p.event('keyboard-input',{deleteBefore:0,text:'old process'});await until(()=>commands(c).length===1);const old=r.processes[0];
 p.event('keyboard-input',{deleteBefore:0,text:'cancelled'});p.frame({type:'ping',at:13});await until(()=>p.frames.some(f=>f.type==='pong'&&f.at===13));
 c.app.helperMessage({type:'system-permission',enabled:false});now+=6000;
 p.frame({type:'ping',at:14});await until(()=>p.frames.some(f=>f.type==='pong'&&f.at===14));
 await until(()=>r.processes.length===2&&c.app.getBackend().systemEnabled,'recording helper restart');
 p.event('keyboard-input',{deleteBefore:0,text:'new process'});await until(()=>commands(c).length===2);
 const fresh=commands(c)[1];p.event('keyboard-input',{key:'Enter'});p.frame({type:'ping',at:15});await until(()=>p.frames.some(f=>f.type==='pong'&&f.at===15));
 old.stdout.write(JSON.stringify({type:'typing-ack',typingId:fresh.typingId})+'\n');assert.equal(commands(c).length,2);
 const current=r.processes[1],write=current.stdin.write.bind(current.stdin);let writable=false;
 current.stdin.write=(...args)=>{write(...args);return writable;};c.app.native({type:'front-app'});writable=true;
 current.stdout.write(JSON.stringify({type:'typing-ack',typingId:fresh.typingId})+'\n');assert.equal(commands(c).length,2);
 old.stdin.emit('drain');assert.equal(commands(c).length,2,'a retired pipe cannot drain the new pipe');
 old.stdin.emit('error',Error('retired pipe'));
 current.stdin.emit('drain');await until(()=>commands(c).length===3);
 assert.deepEqual(commands(c).map(e=>e.text??e.key),['old process','new process','Enter']);
});
