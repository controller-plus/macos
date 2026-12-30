import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {setup,root,pause,until} from './support/desktop-review-fixture.mjs';
import {BUILT_INS,ALLOWED_KEYS} from '../runtime/web/preset-model.mjs';
import {createStickTaps} from '../runtime/presets.mjs';
import {PointerFeel} from '../runtime/pointer-feel.mjs';
const clone=id=>structuredClone(BUILT_INS.find(p=>p.id===id));
const buttons=(...ids)=>Array.from({length:16},(_,i)=>ids.includes(i)?1:0);
const downs=c=>c.events.filter(e=>e.type==='system'&&e.down===true);
async function ownerLet(c,p){assert.equal((await c.api({action:'let-in',playerId:p.id})).status,200);}
async function edit(c,p,preset){const r=await c.api({action:'preset-edit-phone',playerId:p.id,preset});assert.equal(r.status,200);return r;}

test('P1-01 Remove must revoke the remembered credential, so it cannot rejoin and press keys',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone({remember:'remove-test'});assert(p.welcome.pairing);
 await c.api({action:'ask-new-phones',enabled:true});await c.api({action:'remove',playerId:p.id});
 const q=await c.phone({pairing:p.welcome.pairing});
 if(q.welcome){q.input([0]);await pause(35);}
 assert.equal(q.welcome,undefined,'Removed pairing rejoined; input events: '+JSON.stringify(downs(c)));
});

test('P1-02 Forget must withdraw approval on the existing connection',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone({remember:'forget-test'});assert(p.welcome.pairing);
 await c.api({action:'ask-new-phones',enabled:true});await c.api({action:'forget',pairing:p.welcome.pairing.id});
 const before=c.events.length;p.input([0]);await pause(40);
 assert.deepEqual(c.events.slice(before).filter(e=>e.type==='system'&&e.down),[],'Forgotten live phone still presses a key');
});

test('P1-03 key pulses must not duplicate key-down while another mapped control holds that key',async t=>{
 const c=await setup(t),p=await c.phone();await ownerLet(c,p);
 const preset=clone('arrows');preset.buttons[10]={type:'key',code:'Space'};preset.sticks[0].doubleTap={type:'key',code:'Space'};await edit(c,p,preset);
 p.input([0,10]);await pause(25);p.input([0]);await pause(25);p.input([0,10]);await pause(25);p.input([]);await pause(25);
 const trace=c.events.filter(e=>e.action==='key'&&e.key==='Space').map(e=>e.down);
 assert.deepEqual(trace,[true,false],'Every down must have one up; actual Space trace');
});

test('P1-04 mapped double-click pulse must not release another held mapped mouse button',async t=>{
 const c=await setup(t),p=await c.phone();await ownerLet(c,p);
 const preset=clone('arrows');preset.buttons[0]={type:'mouse',button:0};preset.buttons[1]={type:'double-click'};await edit(c,p,preset);
 p.input([0]);await pause(25);const before=c.events.length;p.input([0,1]);await pause(35);
 assert.equal(c.events.slice(before).some(e=>e.action==='click'&&e.button===0&&!e.down),false,'Double click lifts an independently held drag');
});

test('approval/transport matrix with real HTTP and TLS, recording only',async t=>{
 const matrix=[];
 for(const kind of ['manual','automatic','remembered','plain','browser-http','browser-tls','relay']){
  const c=await setup(t,{ask:kind==='manual'});await c.api({action:'preset-default',id:'wasd'});let p;
  if(kind==='relay'){
   c.remote().join('fixture:p1','Relay phone',{app:{platform:'ios',version:'1.10.0'}});
   const seat=[...c.app.seats.values()][0];p={id:seat.id,seat:()=>seat,input:(ids=[],axes=[0,0,0,0])=>c.remote().input('fixture:p1',{axes,buttons:buttons(...ids)}),event:(e,d)=>c.remote().event('fixture:p1',e,d)};
  }else{
   p=await c.phone({secure:!['plain','browser-http'].includes(kind),platform:kind.startsWith('browser')?'web':'ios',remember:kind==='remembered'?'remember-matrix':undefined});
   if(kind==='manual')await ownerLet(c,p);
   if(kind==='remembered'){const q=await c.phone({pairing:p.welcome.pairing});p=q;}
  }
  p.input([0]);await pause(20);assert(downs(c).some(e=>e.key==='Space'),kind+' mapped keys');p.input([]);await pause(15);
  // WASD was selected for new phones before joining; no per-phone owner edit.
  const before=c.events.length;p.input([7], [0,0,1,0]);await pause(40);p.input([]);await pause(10);
  const mouse=c.events.slice(before).some(e=>e.action==='click'&&e.down),move=c.events.slice(before).some(e=>e.action==='move');
  const expected=kind==='manual';assert.equal(mouse,expected,kind+' inherited mouse');assert.equal(move,expected,kind+' inherited pointer');
  const full=await c.api({action:'allow-system',playerId:p.id,enabled:true});
  const secure=['manual','automatic','remembered','browser-tls'].includes(kind);assert.equal(full.status,secure?200:409,kind+' full approval');
  const pre=c.events.length;p.event('desktop-mode',{enabled:true});p.event('system',{action:'text',text:'review'});await pause(25);
  assert.equal(c.events.slice(pre).some(e=>e.action==='text'),secure,kind+' approved free typing');
  const role=await c.api({action:'controller',playerId:p.id,kind:'trackpad'});assert.equal(role.status,secure?200:409);
  const prev=c.events.length;p.event('pointer',{dx:3.4,dy:0});p.event('click',{button:2,down:true});p.event('click',{button:2,down:false});p.event('scroll',{dx:0,dy:3});await pause(25);
  assert.equal(c.events.slice(prev).some(e=>e.action==='move'),secure,kind+' trackpad');
  if(secure){await c.api({action:'controller',playerId:p.id,kind:'keyboard'});const n=c.events.length;p.event('type-text',{text:'a'});await pause(20);assert(c.events.slice(n).some(e=>e.action==='edit'&&e.delete===0&&e.text==='a'));}
  matrix.push({kind,mappedKeys:true,inheritedMouse:mouse,inheritedPointer:move,fullApproval:full.status,trackpadApproval:role.status});
  await c.app.close();
 }
 await fs.writeFile(path.join(root,'approval-matrix.json'),JSON.stringify(matrix,null,2));
});

test('phone frames cannot open/fix Accessibility, edit layouts or approve another phone',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone(),q=await c.phone();const before=c.events.length;
 for(const action of ['accessibility-open','accessibility-fix','preset-edit-phone','let-in','allow-system','mode']){
  p.frame({type:'event',event:action,payload:{playerId:q.id,enabled:true,preset:clone('wasd')}});
  p.frame({type:'action',action,playerId:q.id,enabled:true});
 }
 await pause(30);assert(!c.events.slice(before).some(e=>e.type.startsWith('accessibility')));assert.equal(q.seat().systemAllowed,false);assert.equal(q.seat().profile.presetId,undefined);
 assert.equal((await c.api({action:'accessibility-fix'},'invalid-owner-token')).status,403);
});

test('held mapped key and mouse release exactly once through owner/connection/permission transitions',async t=>{
 for(const transition of ['mode','edit','starting-point','stick-mode','disconnect','permission','driver']){
  const c=await setup(t,{ask:false}),p=await c.phone();const r=await c.api({action:'mode',playerId:p.id,presetId:'wasd'});assert.equal(r.status,200);
  p.input([0,7]);await pause(25);assert(downs(c).some(e=>e.key==='Space'));assert(downs(c).some(e=>e.action==='click'));
  if(transition==='mode')await c.api({action:'mode',playerId:p.id,presetId:'retro'});
  if(['edit','starting-point','stick-mode'].includes(transition)){const preset=clone(transition==='starting-point'?'retro':'wasd');if(transition==='edit')preset.buttons[0]={type:'key',code:'Backspace'};if(transition==='stick-mode')preset.sticks[1].mode='scroll';await edit(c,p,preset);}
  if(transition==='disconnect')p.ws.terminate();
  if(transition==='permission'){c.app.helperMessage({type:'system-permission',enabled:false});c.app.helperMessage({type:'system-permission',enabled:true});}
  if(transition==='driver'){c.app.helperMessage({type:'capabilities',os:'macOS',gamepadEntitled:true,gamepadAvailable:true});await c.api({action:'mode',playerId:p.id,presetId:'gamepad'});}
  await pause(25);
  for(const [action,prop,value] of [['key','key','Space'],['click','button',0]])assert.deepEqual(c.events.filter(e=>e.action===action&&e[prop]===value).map(e=>e.down),[true,false],transition+' '+action);
  await c.app.close();
 }
});

test('double tap boundaries, both sticks, movement, late release and immediate single',()=>{
 for(const gap of [299,300,301]){
  const p=clone('arrows');p.buttons[10]={type:'key',code:'Space'};p.buttons[11]={type:'key',code:'Enter'};p.sticks[0].doubleTap={type:'key',code:'Escape'};p.sticks[1].doubleTap={type:'key',code:'Backspace'};
  const taps=createStickTaps();assert.deepEqual(taps.update(p,buttons(10,11),1000).pulses,[]);taps.update(p,buttons(),1030);
  const next=taps.update(p,buttons(10,11),1000+gap);
  assert.deepEqual(next.pulses.map(t=>t.code),gap<=300?['Escape','Backspace']:['Space','Enter']);
 }
 const p=clone('arrows');p.buttons[10]={type:'key',code:'Space'};p.sticks[0].doubleTap={type:'key',code:'Escape'};
 const taps=createStickTaps();taps.update(p,buttons(10),0);assert.deepEqual(taps.update(p,buttons(10),301).pulses,[p.buttons[10]]);assert.deepEqual(taps.update(p,buttons(),500).pulses,[]);
 delete p.sticks[0].doubleTap;assert.equal(createStickTaps().update(p,buttons(10),0).buttons[10],1);
});

test('100-packet pointer burst remains finite and bounded',()=>{
 const feel=new PointerFeel({trackingSpeed:.875});let sum=0,max=0;
 for(let i=0;i<100;i++){const d=feel.move(17,0,1000);sum+=d.x;max=Math.max(max,d.x);}
 assert(sum<10000,'100 equal-time 10-point packets move '+sum+' pixels, max packet '+max);
});

test('pointer malformed inputs reject, stalls/reversed clock remain finite, relative helper unchanged',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone();await c.api({action:'controller',playerId:p.id,kind:'trackpad'});
 const before=c.events.length;for(const dx of [null,1e300,-1e300,'NaN'])p.event('pointer',{dx,dy:0});await pause(20);assert(!c.events.slice(before).some(e=>e.action==='move'));
 c.app.helperMessage({type:'capabilities',pointerMode:'relative'});const n=c.events.length;p.event('pointer',{dx:17,dy:-9});await pause(20);assert(c.events.slice(n).some(e=>e.action==='move'&&e.x===17&&e.y===-9&&!e.trackpad));
 const feel=new PointerFeel({trackingSpeed:.875});for(const at of [1000,1016,500,500,10000,10016]){const d=feel.move(3.4,0,at);assert(Number.isFinite(d.x)&&Math.abs(d.x)<200);}
 assert.throws(()=>feel.move(NaN,0,0));
});

test('P2-05 Windows/Linux losing a native driver must enable the automatic key fallback',async t=>{
 const results=[];
 for(const os of ['Windows','Linux']){
  const c=await setup(t,{ask:false});c.app.helperMessage({type:'capabilities',os,gamepadAvailable:true,gamepadEntitled:true,systemEnabled:false});
  const p=await c.phone();const before=c.events.length;
  c.app.helperMessage({type:'error',code:os==='Windows'?'driver_required':'uinput_create_failed',message:'fixture driver lost'});
  const enabled=c.events.slice(before).some(e=>e.type==='system-permission'&&e.enabled);
  // Recording helper acknowledges only a request actually made by the bridge.
  if(enabled)c.app.helperMessage({type:'system-permission',enabled:true});
  p.input([0]);await pause(35);
  results.push({os,enabled,pressesKeys:c.events.slice(before).some(e=>e.key==='Space'&&e.down)});
  await c.app.close();
 }
 assert.deepEqual(results,[{os:'Windows',enabled:true,pressesKeys:true},{os:'Linux',enabled:true,pressesKeys:true}]);
});

test('momentum cancels on touch, disconnect, other phone, permission loss; settings refresh closes phases',async t=>{
 let now=10000;const c=await setup(t,{ask:false,clock:()=>now}),p=await c.phone(),q=await c.phone();
 for(const r of [p,q])await c.api({action:'controller',playerId:r.id,kind:'trackpad'});
 async function flick(){p.event('trackpad-touch',{fingers:2});await pause(8);for(let i=0;i<6;i++){now+=16;p.event('scroll',{dx:0,dy:8});await pause(8);}p.event('trackpad-touch',{fingers:0});await until(()=>p.seat().trackpadFeel?.scroll.momentum);}
 for(const transition of ['touch','other','settings','permission','disconnect']){
  if(transition==='permission')c.app.helperMessage({type:'system-permission',enabled:true});
  await flick();const before=c.events.length;
  if(transition==='touch')p.event('trackpad-touch',{fingers:1});
  if(transition==='other')q.event('pointer',{dx:3.4,dy:0});
  if(transition==='settings')c.app.helperMessage({type:'capabilities',pointerMode:'position',trackpadFeel:{trackingSpeed:0,naturalScroll:true}});
  if(transition==='permission')c.app.helperMessage({type:'system-permission',enabled:false});
  if(transition==='disconnect')p.ws.terminate();
  await until(()=>!p.seat().trackpadFeel?.scroll.momentum);now+=16;await pause(20);
  assert(c.events.slice(before).some(e=>e.momentumPhase===3),transition+' ends momentum phase');
  assert(!c.events.slice(before).some(e=>e.momentumPhase===2&&e.y),transition+' no stale momentum');
  if(transition==='permission')c.app.helperMessage({type:'system-permission',enabled:true});
 }
});

test('a phone nobody chose for returns to the gamepad on Mac/Windows/Linux when one can be made, with nothing saved over it',async t=>{
 for(const os of ['macOS','Windows','Linux']){
  const c=await setup(t,{ask:false}),p=await c.phone({remember:'native-'+os});
  c.app.helperMessage({type:'capabilities',os,gamepadAvailable:false,gamepadEntitled:os==='macOS'?false:true});
  assert.equal(c.app.view(p.seat()).captions['face.south'],'Space');assert.equal(p.seat().profile.presetId,undefined);
  const q=await c.phone({pairing:p.welcome.pairing});assert.equal(q.seat().profile.presetId,undefined);
  q.input([0]);await pause(25);c.app.helperMessage({type:'capabilities',os,gamepadAvailable:true,gamepadEntitled:true});await pause(25);assert.deepEqual(c.events.filter(e=>e.action==='key'&&e.key==='Space').map(e=>e.down),[true,false],os+' fallback hold releases when native becomes available');assert.equal(c.app.view(q.seat()).captions,undefined);assert.equal(q.seat().profile.presetId,undefined);await c.app.close();
 }
});

test('layout mouse approval survives legitimate reconnect but is blocked on plain/relay routes',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone({remember:'mouse-reconnect'});await c.api({action:'mode',playerId:p.id,presetId:'wasd'});
 const q=await c.phone({pairing:p.welcome.pairing});const before=c.events.length;q.input([7]);await pause(25);assert(c.events.slice(before).some(e=>e.action==='click'&&e.down));
 await c.api({action:'allow-system',playerId:q.id,enabled:true});
 const r=await c.phone({pairing:p.welcome.pairing});assert.equal(r.seat().systemAllowed,false);assert.equal(r.seat().systemRequested,false);assert.equal(r.seat().layoutApproved,true);
 c.remote().join('reconnect:relay','Relayed remembered phone',{pairing:p.welcome.pairing.id});const pre=c.events.length;c.remote().input('reconnect:relay',{axes:[0,0,1,0],buttons:buttons(7)});await pause(25);assert(!c.events.slice(pre).some(e=>e.action==='click'&&e.down||e.action==='move'));
});

test('P2-06 Mac owner can map supported Mac keys: Command, Delete and backslash',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone();const results=[];
 for(const code of ['MetaLeft','Delete','Backslash']){const preset=clone('arrows');preset.buttons[0]={type:'key',code};const result=await c.api({action:'preset-edit-phone',playerId:p.id,preset});results.push({code,status:result.status});}
 assert.deepEqual(results,[{code:'MetaLeft',status:200},{code:'Delete',status:200},{code:'Backslash',status:200}]);
});

test('P1-07 explicit double-click counts override timing; ordinary clicks keep timed double/triple counts',async()=>{
 const source=await fs.readFile(new URL('../Sources/InputHelper.swift',import.meta.url),'utf8');
 const expression=source.match(/let count = ([^\n]+)/)?.[1];assert(expression);
 // Evaluate the actual pure Swift expression, translating only Optional.map syntax.
 const js=expression.replace(/r\.count\.map \{ ([^}]+) \}/,'optionalMap(r.count, $0 => $1)');
 const evaluate=Function('repeats','lastClickDown','r','max','min','optionalMap','return '+js);
 const optionalMap=(v,f)=>v==null?undefined:f(v);
 const count=(repeats,previous,requested)=>evaluate(repeats,{count:previous},{count:requested},Math.max,Math.min,optionalMap);
 assert.deepEqual([count(true,1,1),count(true,1,2)],[1,2]);
 assert.deepEqual([count(false,0),count(true,1),count(true,2),count(false,3)],[1,2,3,1]);
 assert.equal(count(true,3,1),1,'an explicit sequence starts over after a triple');
 assert.match(source,/mouseEventClickState, value:Int64\(mouseClickCounts\[b\] \?\? 1\)/,'up uses the matching down count');
});

test('every mapped output and free-input event obeys direct encryption for all admission routes',async t=>{
 const results=[];
 for(const kind of ['manual','automatic','remembered','relay','plain','browser-http','browser-tls']){
  const c=await setup(t,{ask:kind==='manual'});let p;
  if(kind==='relay'){c.remote().join('output:p1','Relay',{app:{platform:'ios',version:'1.10.0'}});const seat=[...c.app.seats.values()][0];p={id:seat.id,input:(ids=[],axes=[0,0,0,0])=>c.remote().input('output:p1',{axes,buttons:buttons(...ids)}),event:(event,payload)=>c.remote().event('output:p1',event,payload)};}
  else{p=await c.phone({secure:!['plain','browser-http'].includes(kind),platform:kind.startsWith('browser')?'web':'ios',remember:kind==='remembered'?'all-outputs':undefined});if(kind==='manual')await ownerLet(c,p);if(kind==='remembered')p=await c.phone({pairing:p.welcome.pairing});}
  const direct=!['relay','plain','browser-http'].includes(kind);
  const preset=clone('arrows');preset.buttons[0]={type:'key',code:'Space'};preset.buttons[1]={type:'mouse',button:1};preset.buttons[2]={type:'double-click'};preset.sticks[0].mode='mouse';preset.sticks[1].mode='scroll';await edit(c,p,preset);
  let mark=c.events.length;p.input([0,1,2],[1,0,0,1]);await pause(45);p.input([]);await pause(15);const mapped=c.events.slice(mark);
  assert(mapped.some(e=>e.action==='key'&&e.key==='Space'&&e.down),kind+' mapped key');
  for(const action of ['click','move','scroll'])assert.equal(mapped.some(e=>e.action===action),direct,kind+' mapped '+action);
  assert.equal(mapped.filter(e=>e.action==='click'&&e.count&&e.down).length,direct?2:0,kind+' double click');
  const full=await c.api({action:'allow-system',playerId:p.id,enabled:true});assert.equal(full.status,direct?200:409);
  mark=c.events.length;p.event('desktop-mode',{enabled:true});for(const payload of [{action:'key',key:'KeyA',down:true},{action:'key',key:'KeyA',down:false},{action:'click',button:0,down:true},{action:'click',button:0,down:false},{action:'move',x:3,y:2},{action:'scroll',x:0,y:2},{action:'text',text:'a'}])p.event('system',payload);await pause(30);
  assert.equal(c.events.slice(mark).some(e=>e.action==='text'),direct,kind+' raw system text');
  const role=await c.api({action:'controller',playerId:p.id,kind:'keyboard'});assert.equal(role.status,direct?200:409);mark=c.events.length;p.event('type-text',{text:'b'});await pause(20);assert.equal(c.events.slice(mark).some(e=>e.action==='edit'&&e.delete===0&&e.text==='b'),direct,kind+' keyboard typing');
  const trackpad=await c.api({action:'controller',playerId:p.id,kind:'trackpad'});assert.equal(trackpad.status,direct?200:409);mark=c.events.length;p.event('pointer',{dx:3.4,dy:0});p.event('scroll',{dx:0,dy:3});p.event('click',{button:0,down:true});p.event('click',{button:0,down:false});await pause(20);assert.equal(c.events.slice(mark).some(e=>e.action==='move'),direct,kind+' trackpad movement');
  results.push({kind,ownerLayoutApproved:true,mappedKey:true,mappedMouse:direct,mappedDoubleClick:direct,stickPointer:direct,stickScroll:direct,fullSystem:direct,keyboard:direct,trackpad:direct});await c.app.close();
 }
 await fs.writeFile(path.join(root,'output-matrix.json'),JSON.stringify(results,null,2));
});

test('recording helper replacement restores grants without replaying old key or mouse holds',async t=>{
 let now=10000,stale=false,launches=0,probes=0;const trace=[];
 const spawnHelper=(_file,args)=>{
  const proc=new EventEmitter();proc.stdin=new PassThrough();proc.stdout=new PassThrough();proc.stderr=new PassThrough();proc.exitCode=null;
  const held=new Map(),exit=()=>{if(proc.exitCode!==null)return;for(const event of held.values())trace.push({...event,down:false,reason:'stub process shutdown'});held.clear();proc.exitCode=0;proc.emit('exit',0);proc.emit('close',0)};proc.kill=exit;
  if(args.includes('--accessibility-probe')){probes++;queueMicrotask(()=>{proc.stdout.write(JSON.stringify({type:'accessibility-probe',trusted:true}));exit()});}
  else{const generation=++launches;
   proc.stdin.on('data',raw=>{for(const line of String(raw).trim().split('\n')){const f=JSON.parse(line);
    if(f.type==='system-permission')queueMicrotask(()=>proc.stdout.write(JSON.stringify({type:'system-permission',enabled:f.enabled&&(!stale||generation>1),permissionRequired:stale&&generation===1})+'\n'));
    if(f.type==='system'&&['key','click'].includes(f.action)){trace.push(f);const k=f.action+':'+(f.key??f.button);if(f.down)held.set(k,f);else held.delete(k);}
    if(f.type==='system'&&f.action==='release'){for(const event of held.values())trace.push({...event,down:false,reason:'stub release'});held.clear();}
   }});proc.stdin.on('finish',exit);
   queueMicrotask(()=>proc.stdout.write(JSON.stringify({type:'capabilities',os:'macOS',gamepadAvailable:false,gamepadEntitled:false,systemEnabled:false})+'\n'));
  }
  return proc;
 };
 const c=await setup(t,{ask:false,clock:()=>now,helperOptions:{startHelper:true,helper:'/fixture/recording-helper',helperArgs:['--input-helper'],spawnHelper}}),p=await c.phone();await c.api({action:'mode',playerId:p.id,presetId:'wasd'});await until(()=>c.app.getBackend().systemEnabled);
 p.input([0,7]);await until(()=>trace.some(e=>e.action==='click'&&e.down));
 stale=true;c.app.helperMessage({type:'system-permission',enabled:false});now+=5100;p.frame({type:'status',network:'wifi'});await until(()=>launches===2,'replacement helper');await until(()=>c.app.getBackend().systemEnabled,'restored OS permission');
 const mark=trace.length;await pause(40);assert(!trace.slice(mark).some(e=>e.down),'old hold cannot resurrect after permission recovery');
 p.input([0,7]);await pause(30);p.input([]);await pause(30);
 for(const [action,prop,value]of [['key','key','Space'],['click','button',0]])assert.deepEqual(trace.filter(e=>e.action===action&&e[prop]===value).map(e=>e.down),[true,false,true,false]);
 assert.equal(probes,1);await fs.writeFile(path.join(root,'helper-replacement.json'),JSON.stringify({launches,probes,trace},null,2));
});

test('pending single taps are discarded by layout, mode and disconnect boundaries',async t=>{
 for(const transition of ['edit','mode','disconnect']){
  let now=10000;const c=await setup(t,{ask:false,clock:()=>now}),p=await c.phone();const preset=clone('arrows');preset.buttons[10]={type:'key',code:'Backspace'};preset.sticks[0].doubleTap={type:'key',code:'Escape'};await edit(c,p,preset);
  p.input([10]);await until(()=>p.seat().input.buttons[10]===1);p.input([]);await until(()=>p.seat().input.buttons[10]===0);
  if(transition==='edit')await edit(c,p,clone('retro'));
  if(transition==='mode')await c.api({action:'mode',playerId:p.id,presetId:'wasd'});
  if(transition==='disconnect'){p.ws.terminate();await until(()=>!p.seat().ws);}
  now+=301;await pause(40);assert(!c.events.some(e=>e.action==='key'&&e.key==='Backspace'&&e.down),transition+' cannot fire an old delayed tap');await c.app.close();
 }
});


test('Forget from phone releases its held output immediately and requires a new Let in',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone({remember:'phone-forget'});
 p.input([0]);await until(()=>c.events.some(e=>e.key==='Space'&&e.down));
 p.event('unpair',{});await until(()=>p.seat().approved===false);
 assert.deepEqual(c.events.filter(e=>e.key==='Space').map(e=>e.down),[true,false]);
 const mark=c.events.length;p.input([1]);p.event('system',{action:'key',key:'KeyA',down:true});await pause(30);
 assert(!c.events.slice(mark).some(e=>e.type==='system'&&e.down));
 assert.equal(c.pairings.verify(p.welcome.pairing.id,p.welcome.pairing.secret),null);
 await ownerLet(c,p);p.input([0]);await until(()=>c.events.slice(mark).some(e=>e.key==='Space'&&e.down));
});

test('both phones and both sticks share held key/mouse ownership with pulses',async t=>{
 for(const type of ['key','mouse']){
  const c=await setup(t),p=await c.phone(),q=await c.phone();await ownerLet(c,p);await ownerLet(c,q);
  const target=type==='key'?{type:'key',code:'Space'}:{type:'mouse',button:0};
  const preset=clone('arrows');preset.buttons[0]=target;preset.buttons[1]={type:'double-click'};
  for(let i=0;i<2;i++){preset.buttons[10+i]=target;preset.sticks[i].doubleTap=target;}
  await edit(c,p,preset);await edit(c,q,preset);
  p.input([0]);q.input([0]);await pause(20);
  // A held key's repeats are neither a press nor a release (key-repeat.test.mjs covers them).
  const filter=e=>e.action===(type==='key'?'key':'click') && (type==='key'?e.key==='Space':e.button===0) && !e.repeat;
  const mark=c.events.length;
  for(const r of [p,q])for(const i of [10,11]){r.input([0,i]);await pause(12);r.input([0]);await pause(12);r.input([0,i]);await pause(12);r.input([0]);await pause(12);}
  p.input([0,1]);await pause(20);
  assert.deepEqual(c.events.slice(mark).filter(filter),[],'pulses never duplicate or interrupt a shared hold');
  p.input([]);await pause(20);assert.deepEqual(c.events.filter(filter).map(e=>e.down),[true]);
  q.input([]);await pause(20);assert.deepEqual(c.events.filter(filter).map(e=>e.down),[true,false]);
  await c.app.close();
 }
});

test('a pulse and a new hold in the same frame produce one down and one final up',async t=>{
 const c=await setup(t),p=await c.phone();await ownerLet(c,p);
 const preset=clone('arrows');preset.buttons[0]={type:'mouse',button:0};preset.buttons[1]={type:'double-click'};await edit(c,p,preset);
 p.input([0,1]);await pause(25);p.input([]);await pause(25);
 assert.deepEqual(c.events.filter(e=>e.action==='click').map(e=>e.down),[true,false]);
});

test('ordinary mapped clicks and single-tap mouse pulses leave click counts to the helper',async t=>{
 let now=10000;const c=await setup(t,{clock:()=>now}),p=await c.phone();await ownerLet(c,p);
 const preset=clone('arrows');preset.buttons[0]={type:'mouse',button:0};preset.buttons[10]={type:'mouse',button:0};preset.sticks[0].doubleTap={type:'key',code:'Escape'};await edit(c,p,preset);
 for(let i=0;i<3;i++){p.input([0]);await pause(12);p.input([]);await pause(12);}
 p.input([10]);await pause(12);p.input([]);await pause(12);now+=301;await pause(35);
 const clicks=c.events.filter(e=>e.action==='click');assert.equal(clicks.length,8);assert(clicks.every(e=>e.count===undefined));
});

test('saved keys remain valid on a helper that lacks them, and resume when support returns',async t=>{
 const c=await setup(t),p=await c.phone();await ownerLet(c,p);
 const preset=clone('arrows');preset.buttons[0]={type:'key',code:'MetaLeft'};preset.sticks[1].doubleTap={type:'key',code:'NumpadEnter'};const first=await edit(c,p,preset);
 c.app.helperMessage({type:'capabilities',supportedKeys:['Space']});p.input([0]);await pause(25);assert(!c.events.some(e=>e.key==='MetaLeft'&&e.down));
 const saved=p.seat().profile.presetId;assert.equal((await c.api({action:'preset-edit-phone',playerId:p.id,preset:first.presets.presets.find(q=>q.id===saved)})).status,200);
 c.app.helperMessage({type:'capabilities',supportedKeys:['Space','MetaLeft','NumpadEnter']});p.input([0]);await until(()=>c.events.some(e=>e.key==='MetaLeft'&&e.down));
 c.app.helperMessage({type:'capabilities',supportedKeys:['Space']});assert.deepEqual(c.events.filter(e=>e.key==='MetaLeft').map(e=>e.down),[true,false]);
 assert.equal(p.seat().profile.presetId,saved);
});

test('Allow access for a phone that is a gamepad asks macOS, waits for its yes, and the other modes open',{timeout:20000},async t=>{
 const c=await setup(t),p=await c.phone(),asks=()=>c.events.filter(e=>e.type==='system-permission');await ownerLet(c,p);
 await c.api({action:'studio-select',playerId:p.id,mode:'gamepad',id:'gamepad'});
 // Nothing uses keys. What macOS allows is told apart from that, so an allowed Mac keeps every mode open.
 c.app.helperMessage({type:'system-permission',enabled:false,granted:true});assert.equal(c.app.getBackend().systemEnabled,false);assert.equal(c.app.getBackend().systemAvailable,true);
 c.app.helperMessage({type:'system-permission',enabled:false,granted:false});assert.equal(c.app.getBackend().systemAvailable,false);
 // The first press has macOS put Controller+ in its list, then opens that list.
 let mark=c.events.length;assert.equal((await c.api({action:'accessibility-open'})).status,200);
 assert.deepEqual(c.events.slice(mark).filter(e=>/^(system-permission|accessibility-open)$/.test(e.type)).map(e=>[e.type,e.enabled,e.prompt]),[['system-permission',true,undefined],['accessibility-open',undefined,undefined],['system-permission',true,false]]);
 c.app.helperMessage({type:'system-permission',enabled:false,granted:false,permissionRequired:true});
 // It keeps looking, without asking again.
 mark=asks().length;await until(()=>asks().length>mark,'a second look');await pause(20);assert.deepEqual([asks().at(-1).enabled,asks().at(-1).prompt],[true,false]);
 c.app.helperMessage({type:'system-permission',enabled:true,granted:true});assert.equal(c.app.getBackend().systemAvailable,true);
 // Allowed: with the phone still a gamepad nothing is asked any more, and Trackpad opens at once.
 mark=c.events.length;await pause(1200);assert(!c.events.slice(mark).some(e=>e.type==='system-permission'&&e.enabled));
 c.app.helperMessage({type:'system-permission',enabled:false,granted:true});
 assert.equal((await c.api({action:'studio-select',playerId:p.id,mode:'trackpad',id:'pointer'})).status,200);assert.equal(asks().at(-1).enabled,true);
});

test('Fix it reports working/done/failed and rejects duplicate requests while running',async t=>{
 const c=await setup(t);
 assert.equal((await c.api({action:'accessibility-fix'})).status,200);assert.equal(c.app.getBackend().accessibilityFix.state,'working');
 assert.equal((await c.api({action:'accessibility-fix'})).status,409);assert.equal(c.events.filter(e=>e.type==='accessibility-fix').length,1);
 c.app.helperMessage({type:'error',code:'accessibility_reset_failed',message:'Recording helper could not clear permission.'});
 assert.deepEqual(c.app.getBackend().accessibilityFix,{state:'failed',message:'Recording helper could not clear permission.'});
 assert.equal((await c.api({action:'accessibility-fix'})).status,200);
 c.app.helperMessage({type:'accessibility-fix',state:'done',message:'Permission cleared. Switch Controller+ on in Accessibility.'});assert.equal(c.app.getBackend().accessibilityFix.state,'done');
});

test('Mac helper reports its complete physical key table and every key can be assigned and pressed',async t=>{
 const source=await fs.readFile(new URL('../Sources/InputHelper.swift',import.meta.url),'utf8');
 assert.match(source,/"supportedKeys":keyCodes\.keys\.sorted\(\)/);
 const table=source.split('let keyCodes:')[1].split('func pack')[0];
 const physical=[...table.matchAll(/"([A-Za-z0-9]+)":\s*\d+/g)].map(m=>m[1]).filter(code=>!['Shift','Control','Alt'].includes(code));
 assert.deepEqual(physical.sort(),[...ALLOWED_KEYS].sort(),'every physical helper key is valid in portable layouts');
 const c=await setup(t),p=await c.phone();await ownerLet(c,p);let preset=clone('arrows');
 for(const code of physical){
  preset.buttons[0]={type:'key',code};const result=await edit(c,p,preset);preset=result.presets.presets.find(q=>q.id===result.id);
  const mark=c.events.length;p.input([0]);await until(()=>c.events.slice(mark).some(e=>e.key===code&&e.down));
  p.input([]);await until(()=>c.events.slice(mark).some(e=>e.key===code&&e.down===false));
  assert.deepEqual(c.events.slice(mark).filter(e=>e.key===code).map(e=>e.down),[true,false],code);
 }
});

test('pending pulses on either stick are discarded on edit or leave without releasing another phone',async t=>{
 for(const side of [0,1])for(const transition of ['edit','disconnect']){
  let now=10000;const c=await setup(t,{clock:()=>now}),p=await c.phone(),q=await c.phone();await ownerLet(c,p);await ownerLet(c,q);
  const preset=clone('arrows');preset.buttons[0]={type:'mouse',button:0};preset.buttons[10+side]={type:'double-click'};preset.sticks[side].doubleTap={type:'key',code:'Escape'};
  await edit(c,p,preset);await edit(c,q,preset);p.input([0]);await until(()=>c.events.some(e=>e.action==='click'&&e.down));
  q.input([10+side]);await pause(12);q.input([]);await pause(12);const mark=c.events.length;
  if(transition==='edit')await edit(c,q,clone('retro'));
  else{q.ws.terminate();await until(()=>!q.seat().ws);}
  now+=301;await pause(35);
  assert(!c.events.slice(mark).some(e=>e.action==='click'),'pending pulse cannot interrupt the other phone’s drag');
  p.input([]);await until(()=>c.events.slice(mark).some(e=>e.action==='click'&&!e.down));
  assert.deepEqual(c.events.filter(e=>e.action==='click').map(e=>e.down),[true,false]);await c.app.close();
 }
});

test('Fix it reports a stopped or unavailable helper instead of leaving a false working state',async t=>{
 let proc;
 const spawnHelper=()=>{
  proc=new EventEmitter();proc.stdin=new PassThrough();proc.stdout=new PassThrough();proc.stderr=new PassThrough();proc.exitCode=null;
  proc.kill=()=>{};return proc;
 };
 const c=await setup(t,{helperOptions:{startHelper:true,helper:'/fixture/recording-helper',spawnHelper}});
 await c.api({action:'accessibility-fix'});assert.equal(c.app.getBackend().accessibilityFix.state,'working');
 proc.exitCode=1;proc.emit('exit',1);
 assert.equal(c.app.getBackend().accessibilityFix.state,'failed');assert.match(c.app.getBackend().accessibilityFix.message,/helper stopped/);
 await c.api({action:'accessibility-fix'});
 assert.equal(c.app.getBackend().accessibilityFix.state,'failed');assert.match(c.app.getBackend().accessibilityFix.message,/helper is unavailable/);
});
