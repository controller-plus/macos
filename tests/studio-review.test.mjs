// Independent review reproductions, retained as runtime regressions.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
const root=process.env.STUDIO_FIXES_QA_DIR || await fs.mkdtemp(path.join((await import('node:os')).tmpdir(),'studio-review-'));
await fs.mkdir(root,{recursive:true});
process.env.CONTROLLER_PLUS_STATE_DIR=path.join(root,'runtime-state');
process.env.CONTROLLER_PLUS_HELPER_RECORD='1';
process.env.CONTROLLER_PLUS_TEST_PORT_BASE ||= '49700';
process.env.DESKTOP_FIXES_QA_DIR=path.join(root,'runtime');
await import('./support/reserved-ports.mjs');
const {setup,until,pause}=await import('./support/desktop-review-fixture.mjs');
const {padConfig}=await import('../runtime/web/profile-model.mjs');
const observations=[];
test.after(()=>fs.writeFile(path.join(root,'runtime-results.json'),JSON.stringify(observations,null,2)+'\n'));
const status=async c=>(await(await fetch(c.base+'/api/status',{headers:{Authorization:'Bearer '+c.app.ownerToken}})).json());
async function ok(c,b){const r=await c.api(b);assert.equal(r.status,200,JSON.stringify(r));return r;}
function recorder(){const wire=[];return {wire,startHelper:true,helper:'/fixture/record-only',spawnHelper(){const p=new EventEmitter();p.stdin=new PassThrough();p.stdout=new PassThrough();p.stderr=new PassThrough();p.exitCode=null;p.kill=()=>{if(p.exitCode!==null)return;p.exitCode=0;p.emit('exit',0);};p.stdin.on('finish',p.kill);p.stdin.on('data',raw=>String(raw).trim().split('\n').forEach(s=>wire.push(JSON.parse(s))));return p;}};}
function held(wire){const h=new Set();for(const f of wire){if(f.type!=='system')continue;if(f.action==='release')h.clear();if(['key','click'].includes(f.action)){const id=f.action+':'+(f.key??f.button);if(f.down)h.add(id);else h.delete(id);}}return [...h].sort();}
async function mapped(c,p,name,key='Tab',mouse=true){const preset=structuredClone((await status(c)).presets.presets.find(x=>x.id==='arrows'));preset.name=name;preset.buttons[0]={type:'key',code:key};preset.buttons[1]=mouse?{type:'mouse',button:0}:null;return (await ok(c,{action:'studio-edit',playerId:p.id,mode:'keys',id:'arrows',preset})).id;}
test('new key/profile actions release their own output and preserve another phone’s key and mouse holds',async t=>{
 for(const action of ['load','edit','copy','rename','reset','give-one','give-all','give-later','gamepad','trackpad','keyboard','deck'])await t.test(action,async t=>{
  const rec=recorder(),c=await setup(t,{ask:false,clock:()=>10000,helperOptions:rec}),p=await c.phone(),q=await c.phone();
  const id=await mapped(c,p,'First','Tab'),qid=await mapped(c,q,'Second','Space');
  p.input([0,1]);q.input([0,1]);await until(()=>held(rec.wire).includes('key:Tab')&&held(rec.wire).includes('key:Space')&&held(rec.wire).includes('click:0'));
  const mark=rec.wire.length,b={playerId:p.id,mode:'keys',id};
  if(action==='load')await ok(c,{...b,action:'studio-select',id:'retro'});
  if(action==='edit'){const preset=(await status(c)).presets.presets.find(x=>x.id===id);preset.buttons[0]={type:'key',code:'KeyJ'};await ok(c,{...b,action:'studio-edit',preset});}
  if(['copy','rename','reset'].includes(action))await ok(c,{...b,action:'studio-'+action,name:'Changed'});
  if(action.startsWith('give-'))await ok(c,{...b,action:'studio-give',to:action==='give-one'?q.id:action==='give-all'?'all':'later'});
  if(['gamepad','trackpad','keyboard','deck'].includes(action))await ok(c,{...b,action:'studio-select',mode:action,id:{gamepad:'gamepad',trackpad:'pointer',keyboard:'typing',deck:'media'}[action]});
  const trace=rec.wire.slice(mark);
  if(!['give-one','give-all'].includes(action))assert(!trace.some(f=>f.action==='key'&&f.key==='Space'&&!f.down),'unrelated Space hold was lifted');
  if(!['give-all'].includes(action))assert(!trace.some(f=>f.action==='click'&&f.button===0&&!f.down),'another phone or unchanged source still holds mouse');
  p.input([]);q.input([]);await pause(30);assert.deepEqual(held(rec.wire),[],'nothing remains held after both phones release');
  observations.push({case:'held mapped input / '+action,pass:true,events:trace});
 });
});
test('deck changes retire a paused key/mouse/media action without lifting another phone’s hold',async t=>{
 for(const action of ['edit','copy','rename','reset','select','give-one','give-all','follow','page','mode','delete','remove-page','page-rename','page-follow-setting','import'])await t.test(action,async t=>{
  let unblock,started=false;const rec=recorder();
  const c=await setup(t,{ask:false,clock:()=>10000,helperOptions:{...rec,actionRunner:async(_a,ctx)=>{for(const key of ['Escape','MediaPlayPause'])ctx.native({type:'system',action:'key',key,down:true});ctx.native({type:'system',action:'click',button:0,down:true});started=true;await new Promise(r=>unblock=r);for(const key of ['Escape','MediaPlayPause'])ctx.native({type:'system',action:'key',key,down:false});ctx.native({type:'system',action:'click',button:0,down:false});return {ok:true};}}});
  t.after(()=>unblock?.());const p=await c.phone(),q=await c.phone();await mapped(c,q,'Other hold','Escape');q.input([0,1]);await until(()=>held(rec.wire).includes('key:Escape'));
  const d={id:'review-deck',name:'Review',pages:[{id:'main',name:'Main',keys:[{id:'run',label:'Run',action:{type:'media',key:'play-pause'}}]},{id:'other',name:'Other',keys:[]}]};
  const saved=await fetch(c.base+'/api/decks',{method:'POST',headers:{Authorization:'Bearer '+c.app.ownerToken,'Content-Type':'application/json'},body:JSON.stringify(d)});assert.equal(saved.status,200);
  await ok(c,{action:'studio-select',playerId:p.id,mode:'deck',id:d.id});p.event('deck-key',{page:'main',key:'run'});await until(()=>started);
  const mark=rec.wire.length;
  if(action==='edit'){d.pages[0].keys[0].label='Renamed';await ok(c,{action:'studio-edit',playerId:p.id,mode:'deck',id:d.id,deck:d});}
  if(['copy','rename','reset'].includes(action))await ok(c,{action:'studio-'+action,playerId:p.id,mode:'deck',id:d.id,name:'Changed'});
  if(action==='page-rename'){d.pages[0].name='Renamed page';await ok(c,{action:'studio-edit',playerId:p.id,mode:'deck',id:d.id,deck:d});}
  if(action==='page-follow-setting'){d.pages[0].followApp={mac:'com.example.fixture'};await ok(c,{action:'studio-edit',playerId:p.id,mode:'deck',id:d.id,deck:d});}
  if(action==='delete')await ok(c,{action:'studio-delete',playerId:p.id,mode:'deck',id:d.id});
  if(action==='remove-page'){d.pages.shift();await ok(c,{action:'studio-edit',playerId:p.id,mode:'deck',id:d.id,deck:d});}
  if(action==='import')await ok(c,{action:'studio-import',playerId:p.id,mode:'deck',id:d.id,deck:d});
  if(action==='select')await ok(c,{action:'studio-select',playerId:p.id,mode:'deck',id:'browser'});
  if(action==='give-one')await ok(c,{action:'studio-give',playerId:q.id,mode:'deck',id:'browser',to:p.id});
  if(action==='give-all')await ok(c,{action:'studio-give',playerId:q.id,mode:'deck',id:'browser',to:'all'});
  if(action==='follow')c.app.helperMessage({type:'front-app',id:'com.google.Chrome',name:'Chrome'});
  if(action==='page'){p.event('deck-page',{page:'other'});await until(()=>p.seat().deckPage==='other');}
  if(action==='mode')await ok(c,{action:'studio-select',playerId:p.id,mode:'keyboard',id:'typing'});
  unblock();await until(()=>p.seat().actionCount===0);const trace=rec.wire.slice(mark);
  if(action!=='give-all'){assert(!trace.some(f=>f.action==='key'&&f.key==='Escape'&&!f.down));assert(!trace.some(f=>f.action==='click'&&f.button===0&&!f.down));}
  if(action==='copy')observations.push({case:'paused action across deck copy',events:trace,heldAfterFinished:held(rec.wire)});
  assert(!held(rec.wire).includes('key:MediaPlayPause'),'media hold orphaned');q.input([]);await pause(20);assert.deepEqual(held(rec.wire),[]);
  observations.push({case:'held deck action / '+action,pass:true,events:trace});
 });
});
test('owner token and named-phone checks on new routes',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone();p.frame({type:'status',pro:false});await pause(20);
 const actions=['studio-select','studio-copy','studio-rename','studio-reset','studio-edit','studio-import','studio-delete','studio-follow','studio-page','studio-give','studio-default'];
 for(const action of actions)assert.equal((await c.api({action,playerId:p.id,mode:'deck',id:'browser',to:'all'},'not-owner')).status,403);
 const before=(await status(c)).decks.length;
 const copied=await c.api({action:'studio-copy',playerId:'does-not-exist',mode:'deck',id:'browser',name:'Ghost phone deck'});
 const d=(await status(c)).decks.find(x=>x.id===copied.id);if(d)d.pages[0].keys[0].action={type:'counter',id:'unauthorized',op:'add',step:1};
 const edited=d?await c.api({action:'studio-edit',playerId:'does-not-exist',mode:'deck',id:d.id,deck:d}):{};
 if(edited.status===200){await ok(c,{action:'studio-select',playerId:p.id,mode:'deck',id:d.id});p.event('deck-key',{page:'main',key:'back'});await until(async()=>(await status(c)).values[d.id]?.counters.unauthorized===1);}
 observations.push({case:'invalid named phone',copyStatus:copied.status,editProActionStatus:edited.status,before,after:(await status(c)).decks.length,proOwner:(await status(c)).decks.find(x=>x.id===copied.id)?.pages[0].keys[0].proOwners||null,counterOnFreePhone:(await status(c)).values?.[d?.id]?.counters?.unauthorized});
 assert.equal(copied.status,400,'a nonexistent phone must not create a deck');
});
test('legacy exported key files still import through the new route',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone(),preset=structuredClone((await status(c)).presets.presets.find(x=>x.id==='wasd'));
 const legacy={version:1,presets:[preset]};
 // profile-side.mjs passes data.profile || data as the preset, exactly as the new file handler does.
 const result=await c.api({action:'studio-import',playerId:p.id,mode:'keys',id:'arrows',preset:legacy.profile||legacy});
 observations.push({case:'1.11 key export import',status:result.status,message:result.message});assert.equal(result.status,200,'1.11 export format must still import');
});
test('Give permissions: every mode, target and admission sends actual phone events',async t=>{
 for(const admission of ['automatic','dialog','remembered'])for(const mode of ['gamepad','keys','trackpad','keyboard','deck'])for(const target of ['one','all','later'])await t.test(admission+' / '+mode+' / '+target,async t=>{
  const rec=recorder(),c=await setup(t,{ask:false,helperOptions:rec});
  c.app.helperMessage({type:'capabilities',os:'macOS',gamepadAvailable:true,gamepadEntitled:true});
  const p=await c.phone({name:'Owner phone'});
  if(admission==='dialog')await ok(c,{action:'ask-new-phones',enabled:true});
  let q=await c.phone({name:'Named recipient',remember:admission==='remembered'?'given-phone':undefined,features:['surface-quick','surface-keyboard-live']});
  if(admission==='dialog')await ok(c,{action:'let-in',playerId:q.id});
  if(admission==='remembered'){const pairing=q.welcome.pairing;q.ws.terminate();await until(()=>!q.seat().ws);q=await c.phone({pairing,features:['surface-quick','surface-keyboard-live']});}
  const id={gamepad:'gamepad',keys:'wasd',trackpad:'pointer',keyboard:'typing',deck:'browser'}[mode];
  const result=await c.api({action:'studio-give',playerId:p.id,mode,id,to:target==='one'?q.id:target});
  const restricted=['trackpad','keyboard','deck'].includes(mode);
  assert.equal(result.status,target==='later'&&restricted?400:200);
  if(target==='later'){await ok(c,{action:'ask-new-phones',enabled:false});q=await c.phone({name:'Later phone',features:['surface-quick','surface-keyboard-live']});}
  const mark=rec.wire.length;
  q.event('trackpad-touch',{fingers:1});q.event('pointer',{dx:10,dy:0});q.event('click',{button:0,down:true});q.event('click',{button:0,down:false});
  q.event('keyboard-input',{deleteBefore:0,text:'Permission probe'});q.event('deck-key',{page:'main',key:'new'});q.input([], [0,0,1,0]);await pause(45);
  const events=rec.wire.slice(mark).filter(f=>f.type==='system'),moves=events.some(f=>f.action==='move'),typing=events.some(f=>f.action==='edit'&&f.text==='Permission probe'),shortcut=events.some(f=>f.action==='key'&&f.key==='KeyT'&&f.down);
  const named=target!=='later';
  assert.equal(moves,mode==='trackpad'&&named||mode==='keys'&&admission==='dialog'&&named,'effective pointer authority');
  assert.equal(typing,mode==='keyboard'&&named,'effective typing authority');
  assert.equal(shortcut,mode==='deck'&&named,'effective deck authority');
  observations.push({case:'Give permission',admission,mode,target,moves,typing,shortcut});
 });
});
test('all phone-scoped actions reject an unknown phone before validating or mutating data',async t=>{
 const c=await setup(t,{ask:false});
 const actions=['studio-select','studio-copy','studio-rename','studio-reset','studio-edit','studio-import','studio-delete','studio-follow','studio-give','studio-default','controller','preset-edit-phone','mode','profile','allow-system','let-in','remove','phone-settings','open-pro','first-minute-dismiss','play-now-open','play-now-restart'];
 for(const action of actions)await t.test(action,async()=>{const result=await c.api({action,playerId:'does-not-exist',mode:'deck',id:'browser',to:'all'});assert.equal(result.status,400);assert.equal(result.error,'unknown_phone');});
});
test('trackpad and keyboard edits preserve still-held input and authorized queued typing',async t=>{
 const rec=recorder(),c=await setup(t,{ask:false,clock:()=>10000,helperOptions:rec}),p=await c.phone({features:['surface-quick','surface-keyboard-live']}),q=await c.phone();
 await mapped(c,q,'Other mouse','Space');q.input([0,1]);await until(()=>held(rec.wire).includes('click:0'));
 await ok(c,{action:'studio-select',playerId:p.id,mode:'trackpad',id:'pointer'});p.event('click',{button:0,down:true});await pause(20);const mark=rec.wire.length;
 await ok(c,{action:'studio-edit',playerId:p.id,mode:'trackpad',id:'pointer',config:{speed:2}});assert(!rec.wire.slice(mark).some(f=>f.action==='click'&&!f.down));p.event('click',{button:0,down:false});await pause(20);assert(!rec.wire.slice(mark).some(f=>f.action==='click'&&!f.down));q.input([]);await until(()=>!held(rec.wire).length);
 await ok(c,{action:'studio-select',playerId:p.id,mode:'keyboard',id:'typing'});p.event('keyboard-input',{deleteBefore:0,text:'first'});await until(()=>rec.wire.some(f=>f.text==='first'));p.event('keyboard-input',{deleteBefore:0,text:'second'});await pause(20);
 await ok(c,{action:'studio-edit',playerId:p.id,mode:'keyboard',id:'typing',config:{language:'tr'}});c.app.helperMessage({type:'typing-ack',typingId:rec.wire.find(f=>f.text==='first').typingId});await until(()=>rec.wire.some(f=>f.text==='second'));
 observations.push({case:'trackpad speed / keyboard language edit',pass:true});
});
test('studio edits fence a phone’s route handover without releasing another phone',async t=>{
 for(const mode of ['keys','gamepad'])await t.test(mode,async t=>{
  const rec=recorder(),c=await setup(t,{ask:false,clock:()=>10000,helperOptions:rec});c.app.helperMessage({type:'capabilities',os:'macOS',gamepadAvailable:true,gamepadEntitled:true});
  let p=await c.phone({remember:'handover-'+mode});const pairing=p.welcome.pairing,q=await c.phone();await ok(c,{action:'studio-select',playerId:q.id,mode:'keys',id:'arrows'});await mapped(c,q,'Other','Space');q.input([0]);await until(()=>held(rec.wire).includes('key:Space'));
  await ok(c,{action:'studio-select',playerId:p.id,mode,id:mode==='keys'?'arrows':'gamepad'});
  c.remote().join('review:p1','Handover',{pairing:pairing.id});p=await c.phone({pairing,features:['relay-drain']});p.input([0]);await until(()=>p.seat().handoff?.pending.length===1);
  const mark=rec.wire.length;
  if(mode==='keys'){const preset=(await status(c)).presets.presets.find(x=>x.id==='arrows');preset.buttons[0]={type:'key',code:'Tab'};await ok(c,{action:'studio-edit',playerId:p.id,mode,id:'arrows',preset});}
  else {const config=padConfig();config.buttons[0]=3;await ok(c,{action:'studio-edit',playerId:p.id,mode,id:'gamepad',config});}
  c.remote().event('review:p1','handoff-end',{token:p.welcome.handoffDrain,seq:1});await pause(40);
  assert(!rec.wire.slice(mark).some(f=>f.action==='key'&&f.key==='Space'&&!f.down));assert(!rec.wire.slice(mark).some(f=>f.type==='input'&&f.buttons.some(Boolean)||f.action==='key'&&f.key==='Tab'&&f.down),'retired route input replayed');q.input([]);await until(()=>!held(rec.wire).length);
  observations.push({case:'handover / '+mode,pass:true});
 });
});
