import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {WebSocket} from 'ws';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createCompanion} from '../runtime/bridge.mjs';
import {localIdentity} from '../runtime/identity.mjs';
import {memoryPhoneSettings} from '../runtime/phone-settings.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn) { for(let i=0;i<200;i++){if(await fn())return;await pause(10);}assert.fail('Timed out'); }
async function setup(t, ask=false, options={}) {
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mapped-')); const tls=await localIdentity(dir),events=[],sockets=[];
 const app=createCompanion({port:49300,tlsPort:49301,host:'127.0.0.1',tls,startHelper:false,phoneSettings:memoryPhoneSettings({askNewPhones:ask}),asset:async()=>Buffer.from('test'),onEvent:e=>events.push(e),...options});
 const address=await app.listen();
 t.after(async()=>{sockets.forEach(s=>s.terminate());await app.close();await fs.rm(dir,{recursive:true,force:true});});
 const api=async body=>{const r=await fetch(`http://127.0.0.1:${address.port}/api/action`,{method:'POST',headers:{Authorization:'Bearer '+app.ownerToken,'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,...await r.json()};};
 async function phone(secure=true) {
  const frames=[],ws=new WebSocket(`${secure?'wss':'ws'}://127.0.0.1:${secure?address.tlsPort:address.port}/ws`,secure?{ca:tls.cert}:{});sockets.push(ws);
  ws.on('message',d=>frames.push(JSON.parse(d)));await new Promise(r=>ws.once('open',r));
  ws.send(JSON.stringify({v:1,type:'hello',role:'player',name:'Test phone',room:app.room,token:new URLSearchParams(new URL(address.joinURL).hash.slice(1)).get('token')}));
  await until(()=>frames.some(f=>f.type==='welcome'));const id=frames.find(f=>f.type==='welcome').playerId;let seq=0;
  const press=(...ids)=>ws.send(JSON.stringify({v:1,type:'input',seq:++seq,axes:[0,0,0,0],buttons:Array.from({length:16},(_,i)=>ids.includes(i)?1:0)}));
  return {ws,frames,id,press,seat:()=>app.seats.get(id)};
 }
 return {app,api,phone,events};
}
test('Mac without a gamepad starts with keys, saves no choice over it, and recovers after denied Accessibility',async t=>{
 const c=await setup(t);c.app.helperMessage({type:'capabilities',os:'macOS',gamepadEntitled:false,systemAvailable:false});
 const p=await c.phone();assert.equal(p.seat().profile.presetId,undefined,'nobody chose for this phone');assert.equal(c.app.view(p.seat()).captions['face.south'],'Space');
 c.app.helperMessage({type:'system-permission',enabled:false});
 assert.match(c.app.view(p.seat()).hint,/Allow Controller\+ in Accessibility/);
 assert.equal(p.seat().gameKeysAllowed,true,'OS refusal retains the layout grant');
 c.app.helperMessage({type:'system-permission',enabled:true});p.press(0);
 await until(()=>c.events.some(e=>e.type==='system'&&e.key==='Space'&&e.down));
 assert.equal(p.seat().profile.presetId,undefined);
});
test('an owner-let-in phone uses mapped mouse immediately; auto entry waits for Allow',async t=>{
 for(const ask of [true,false]){
  const c=await setup(t,ask);c.app.helperMessage({type:'capabilities',os:'macOS',gamepadEntitled:false});
  const p=await c.phone();if(ask)await c.api({action:'let-in',playerId:p.id});
  await c.api({action:'mode',playerId:p.id,presetId:'wasd'}); // choosing a layout is owner approval
  c.app.helperMessage({type:'system-permission',enabled:true});p.press(7);
  await until(()=>c.events.some(e=>e.type==='system'&&e.action==='click'&&e.down));
  // A second automatically admitted phone has the saved/default layout, not an owner choice.
  if(!ask){const q=await c.phone();q.seat().profile={...q.seat().profile,mode:'wasd',presetId:'wasd'};q.press(7);await pause(40);
   assert.match(c.app.view(q.seat()).hint,/Allow this layout/);
   await c.api({action:'allow-system',playerId:q.id,preset:true,enabled:true});q.press();q.press(7);
   await until(()=>q.seat().profileMouse?.has(0));}
  await c.app.close();
 }
});
test('mouse and free typing remain blocked on an unencrypted connection',async t=>{
 const c=await setup(t),p=await c.phone(false);
 await c.api({action:'mode',playerId:p.id,presetId:'wasd'});c.app.helperMessage({type:'system-permission',enabled:true});p.press(7);await pause(50);
 assert.ok(!c.events.some(e=>e.type==='system'&&e.action==='click'&&e.down));
 assert.match(c.app.view(p.seat()).hint,/encrypted direct connection/);
 assert.equal((await c.api({action:'allow-system',playerId:p.id,preset:true,enabled:true})).status,409);
});
test('permission repair is an owner-only helper command, always inert in tests',async t=>{
 const c=await setup(t);c.app.helperMessage({type:'capabilities',os:'macOS',gamepadEntitled:false});
 assert.equal((await c.api({action:'accessibility-fix'})).status,200);
 assert.ok(c.events.some(e=>e.type==='accessibility-fix'));
 assert.equal(c.app.getBackend().accessibilityAsked,true);
});
test('owner admission approves a default mouse layout; automatic admission waits for Allow',async t=>{
 for(const ask of [true,false]){
  const c=await setup(t,ask);await c.api({action:'preset-default',id:'wasd'});
  const p=await c.phone();if(ask)await c.api({action:'let-in',playerId:p.id});
  c.app.helperMessage({type:'system-permission',enabled:true});p.press(7);await pause(35);
  assert.equal(c.events.some(e=>e.type==='system'&&e.action==='click'&&e.down),ask);
  if(!ask){assert.match(c.app.view(p.seat()).hint,/Allow this layout/);await c.api({action:'allow-system',playerId:p.id,preset:true,enabled:true});p.press();p.press(7);await until(()=>p.seat().profileMouse?.has(0));}
  await c.app.close();
 }
});
test('inline edits create one phone-owned layout, preserve source and update the phone captions',async t=>{
 const c=await setup(t),p=await c.phone();await c.api({action:'mode',playerId:p.id,presetId:'arrows'});
 const preset=structuredClone((await import('../runtime/web/preset-model.mjs')).BUILT_INS[1]);preset.buttons[0]={type:'key',code:'Escape'};preset.name='My layout';
 const first=await c.api({action:'preset-edit-phone',playerId:p.id,preset});assert.equal(first.status,200);assert.notEqual(first.id,'arrows');assert.equal(first.presets.presets.find(q=>q.id===first.id).name,'My layout');
 assert.equal(c.app.view(p.seat()).captions['face.south'],'Esc');
 const own=first.presets.presets.find(q=>q.id===first.id);own.buttons[1]={type:'key',code:'Backspace'};
 const second=await c.api({action:'preset-edit-phone',playerId:p.id,preset:own});assert.equal(second.id,first.id);
 assert.equal(second.presets.presets.filter(q=>q.kind==='keys').length,4);
 assert.equal(second.presets.presets.find(q=>q.id==='arrows').buttons[0].code,'Space');
});
test('mapped stick double tap and double click run on the computer',async t=>{
 const c=await setup(t),p=await c.phone();const preset=structuredClone((await import('../runtime/web/preset-model.mjs')).BUILT_INS[1]);
 preset.buttons[10]={type:'key',code:'Enter'};preset.sticks[0].doubleTap={type:'double-click'};
 await c.api({action:'preset-edit-phone',playerId:p.id,preset});c.app.helperMessage({type:'system-permission',enabled:true});
 p.press(10);await pause(35);p.press();await pause(30);p.press(10);await pause(35);p.press();
 await until(()=>c.events.filter(e=>e.type==='system'&&e.action==='click'&&e.down).length===2);
 assert.deepEqual(c.events.filter(e=>e.type==='system'&&e.action==='click'&&e.down).map(e=>e.count),[1,2]);
 assert.ok(!c.events.some(e=>e.key==='Enter'&&e.down));
});
test('denied Mac access is rechecked every second and polling stops after access returns',async t=>{
 const c=await setup(t);c.app.helperMessage({type:'capabilities',os:'macOS',gamepadEntitled:false,systemAvailable:false});await c.phone();
 await until(()=>c.events.some(e=>e.type==='system-permission'&&e.prompt===false&&e.enabled));
 c.app.helperMessage({type:'system-permission',enabled:true});const before=c.events.filter(e=>e.prompt===false).length;
 await pause(1100);assert.equal(c.events.filter(e=>e.prompt===false).length,before);
});

test('the core refreshes a helper whose Accessibility trust cache is stale',async t=>{
 let now=10000, mainLaunches=0, probes=0;
 const spawnHelper=(_file,args)=>{
  const probe=args.includes('--accessibility-probe'),proc=new EventEmitter();
  proc.stdin=new PassThrough();proc.stdout=new PassThrough();proc.stderr=new PassThrough();proc.exitCode=null;
  const exit=()=>{if(proc.exitCode!==null)return;proc.exitCode=0;proc.emit('exit',0);proc.emit('close',0);};proc.kill=exit;
  if(probe){probes++;queueMicrotask(()=>{proc.stdout.write(JSON.stringify({type:'accessibility-probe',trusted:true}));exit();});}
  else{
   const launch=++mainLaunches;
   proc.stdin.on('data',raw=>{for(const line of String(raw).trim().split('\n')){const f=JSON.parse(line);if(f.type==='system-permission')queueMicrotask(()=>proc.stdout.write(JSON.stringify({type:'system-permission',enabled:f.enabled&&launch>1,permissionRequired:f.enabled&&launch===1})+'\n'));}});
   proc.stdin.on('finish',exit);
   queueMicrotask(()=>proc.stdout.write(JSON.stringify({type:'capabilities',os:'macOS',gamepadEntitled:false,gamepadAvailable:false})+'\n'));
  }
  return proc;
 };
 const c=await setup(t,false,{startHelper:true,helper:'/fixture/controller-plus',helperArgs:['--input-helper'],spawnHelper,clock:()=>now});
 const phone=await c.phone();await until(()=>c.app.getBackend().systemEnabled===false);now+=5100;phone.seat().lastSeen=now;
 await until(()=>c.app.getBackend().systemEnabled===true);
 assert.equal(mainLaunches,2);assert.equal(probes,1);
 assert.ok(!c.events.some(e=>e.type==='accessibility-fix'),'a stale process cache does not reset TCC');
});
