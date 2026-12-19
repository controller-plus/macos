import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {setup,until,pause} from './support/desktop-review-fixture.mjs';
import {openProfiles} from '../runtime/profiles.mjs';
import {openPresets} from '../runtime/presets.mjs';
import {fromPadConfig} from '../runtime/web/preset-model.mjs';
import {PROFILE_BUILT_INS,padConfig,gamepadOutput} from '../runtime/web/profile-model.mjs';
const caps=c=>c.app.helperMessage({type:'capabilities',os:'macOS',gamepadAvailable:true,gamepadEntitled:true,gamepadBackend:'CoreHID'});
const status=async c=>(await(await fetch(c.base+'/api/status',{headers:{Authorization:'Bearer '+c.app.ownerToken}})).json());
async function call(c,body){const r=await c.api(body);assert.equal(r.status,200,JSON.stringify(r));return r;}
function recording(){const wire=[];return{wire,helperOptions:{startHelper:true,helper:'/fixture/recording-helper',spawnHelper(){const p=new EventEmitter();p.stdin=new PassThrough();p.stdout=new PassThrough();p.stderr=new PassThrough();p.exitCode=null;p.kill=()=>{p.exitCode=0;p.emit('exit',0);};p.stdin.on('finish',p.kill);p.stdin.on('data',raw=>String(raw).trim().split('\n').forEach(line=>wire.push(JSON.parse(line))));return p;}}};}
test('profiles persist what games see, the shape, the feel, each phone’s choice and what new phones start as, in one new file',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-profiles-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 let store=await openPresets(dir),config=padConfig('nintendo');config.shape='wheel';config.sticks[0].deadzone=.1;config.sticks[1].invertY=true;config.buttons[4]=-1;
 const made=await store.action({action:'preset-edit',id:'gamepad',name:'Rocket League',preset:fromPadConfig(config,{id:'gamepad',name:'Rocket League',base:'gamepad'})}),p=store.get(made.id);
 assert.notEqual(p.id,'gamepad');assert.equal(p.type,'nintendo');assert.equal(p.shape,'wheel');assert.equal(p.sticks[0].deadzone,.1);assert.equal(p.sticks[1].invertY,true);assert.equal(p.buttons[4],null);assert.deepEqual(p.buttons[0],{type:'pad',button:1});
 await store.assign('remembered',p.id);await store.setDefault(p.id);await store.flush();
 let others=await openProfiles(dir);const fast=await others.edit('pointer',{name:'Fast pointer',config:{speed:2}});await others.assign('remembered',fast.id);await others.reference('remembered','deck','media');await others.flush();
 store=await openPresets(dir);others=await openProfiles(dir);
 assert.deepEqual(store.get(p.id),p);assert.equal(store.assigned('remembered').id,p.id);assert.equal(store.default().id,p.id);assert.equal(store.get('gamepad').shape,undefined,'the starter is untouched');
 assert.deepEqual(others.choice('remembered','trackpad'),fast);assert.equal(others.idFor('remembered','deck'),'media');
 assert.deepEqual(await fs.readdir(dir),['profiles-2.json']);
 await assert.rejects(store.action({action:'preset-save',id:p.id,preset:{...p,buttons:Array(12).fill({type:'pad',button:55})}}));assert.deepEqual(store.get(p.id),p);
});
test('type, remap, Nothing, repeated targets, dead zones, inversion and stick swap reach a recording helper through the real bridge',async t=>{
 const r=recording(),c=await setup(t,{ask:false,helperOptions:r.helperOptions}),p=await c.phone();caps(c);
 // One Gamepad starter; what games see is part of the profile. The phone prints the family's own
 // lettering (B at the bottom for Nintendo) and needs no letters sent while nothing is moved.
 let id='gamepad';await call(c,{action:'studio-select',playerId:p.id,mode:'gamepad',id});
 for(const type of ['xbox','playstation','nintendo']){
  id=(await call(c,{action:'studio-edit',playerId:p.id,mode:'gamepad',id,config:padConfig(type)})).id;const mark=r.wire.length;p.input([0]);await until(()=>r.wire.slice(mark).some(f=>f.type==='input'));
  const received=r.wire.slice(mark).find(f=>f.type==='input');assert.equal(received.buttons[type==='nintendo'?1:0],1);assert.equal(c.app.view(p.seat()).labels,type==='nintendo'?'classic':'standard');assert.equal(c.app.view(p.seat()).faceLabels,undefined);p.input([]);await pause(15);
 }
 const config=padConfig();config.buttons[0]=3;config.buttons[1]=3;config.buttons[4]=-1;config.sticks[0]={deadzone:.2,invertY:true};config.swapSticks=true;
 const edited=await call(c,{action:'studio-edit',playerId:p.id,mode:'gamepad',id,config});
 let mark=r.wire.length;p.input([0,1,4],[.1,.6,.5,-.5]);await until(()=>r.wire.slice(mark).some(f=>f.type==='input'));const received=r.wire.slice(mark).find(f=>f.type==='input');assert.equal(received.buttons[3],1);assert.equal(received.buttons[4],0);assert.deepEqual(received.axes,[.5,-.5,0,-.49999999999999994]);assert.equal(c.app.view(p.seat()).faceLabels['face.south'],'Y');
 mark=r.wire.length;await call(c,{action:'studio-rename',playerId:p.id,mode:'gamepad',id:edited.id,name:'Rocket League'});assert(!r.wire.slice(mark).some(f=>f.type==='neutral'),'renaming changes no output');
 await call(c,{action:'studio-edit',playerId:p.id,mode:'gamepad',id:edited.id,config:padConfig()});assert(r.wire.slice(mark).some(f=>f.type==='neutral'),'a control edit releases its native output');
});
test('every mode can save, rename, give to a phone/all/later, retain choices and reset; giving never transfers approval',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone({name:'Kaan',remember:'studio-p'}),q=await c.phone({name:'Mia',remember:'studio-q',secure:true});caps(c);
 const base=await status(c);
 // "keys" is the name 1.12.0 used for a controller that presses keys: the same Controller now.
 for(const [mode,id]of [['gamepad','gamepad'],['keys','arrows'],['trackpad','pointer'],['keyboard','typing'],['deck',base.decks[0].id]]){
  await call(c,{action:'studio-select',playerId:p.id,mode,id});
  const copied=await call(c,{action:'studio-copy',playerId:p.id,mode,id,name:'My '+mode});assert.notEqual(copied.id,id);
  await call(c,{action:'studio-rename',playerId:p.id,mode,id:copied.id,name:'Custom '+mode});
  q.seat().layoutApproved=false;q.seat().systemAllowed=false;q.seat().presetMouseAllowed=false;
  await call(c,{action:'studio-give',playerId:p.id,mode,id:copied.id,to:q.id});assert.equal(q.seat().layoutApproved,false);assert.equal(q.seat().systemAllowed,false);assert.equal(q.seat().presetMouseAllowed,false);
  await call(c,{action:'studio-give',playerId:p.id,mode,id:copied.id,to:'all'});const later=await c.api({action:'studio-give',playerId:p.id,mode,id:copied.id,to:'later'});assert.equal(later.status,['keys','gamepad'].includes(mode)?200:400);
  let state=await status(c);assert.equal(state.room.players.find(x=>x.id===q.id).studioProfileId,copied.id);if(['keys','gamepad'].includes(mode))assert.deepEqual(state.studio.defaults,{mode:'gamepad',id:copied.id,chosen:true});else assert.equal(state.studio.defaults.mode,'gamepad');
  await call(c,{action:'studio-reset',playerId:p.id,mode,id:copied.id});
 }
 assert.equal((await c.api({action:'studio-default',mode:'keyboard',id:'typing'})).status,400);const fresh=await c.phone();assert.equal(fresh.seat().controller.kind,'gamepad');assert.equal(fresh.seat().layoutApproved,false);
 q.ws.terminate();await until(()=>!q.seat().ws);const state=await status(c),saved=state.phones.find(x=>x.id===q.welcome.pairing.id);assert.equal(saved.live,false);assert.equal(saved.mode,'deck');
 await call(c,{action:'studio-select',pairing:saved.id,mode:'gamepad',id:'retro'});assert.equal((await status(c)).phones.find(x=>x.id===saved.id).profileId,'retro');
});
test('a shared key profile edit reaches every user without granting the other phone mouse access or releasing unrelated typing',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone(),q=await c.phone(),other=await c.phone({features:['surface-keyboard-live']});caps(c);
 const r=await call(c,{action:'studio-copy',playerId:p.id,mode:'keys',id:'wasd',name:'Co-op'});await call(c,{action:'studio-give',playerId:p.id,mode:'keys',id:r.id,to:q.id});q.seat().layoutApproved=false;
 await call(c,{action:'controller',playerId:other.id,kind:'keyboard'});other.event('keyboard-input',{text:'held in flight',deleteBefore:0});await until(()=>c.events.some(e=>e.action==='edit'));other.event('keyboard-input',{text:'still queued',deleteBefore:0});
 const preset=structuredClone(r.presets.presets.find(x=>x.id===r.id));preset.buttons[0]={type:'key',code:'Backspace'};const mark=c.events.length;
 await call(c,{action:'preset-edit-phone',playerId:p.id,preset});assert.equal(q.seat().layoutApproved,false);assert.equal(c.app.view(q.seat()).captions['face.south'],'Bksp');assert(!c.events.slice(mark).some(e=>e.action==='release'),'no helper-wide release cancels another phone');
 const typing=c.events.find(e=>e.action==='edit');c.app.helperMessage({type:'typing-ack',typingId:typing.typingId});await until(()=>c.events.some(e=>e.action==='edit'&&e.text==='still queued'));
});
