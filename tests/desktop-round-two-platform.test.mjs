import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setup,root,pause,until} from './support/desktop-review-fixture.mjs';

test('Windows/Linux global driver error orders reconcile fallback and restore the untouched native choice',async t=>{
 const traces=[];
 for(const os of ['Windows','Linux'])for(const code of ['hid_unavailable','driver_required','gamepad_create_failed','gamepad_update_failed','uinput_permission','uinput_create_failed','vjoy_busy','vjoy_configuration_required'])for(const order of ['before-phone','after-phone','after-permission','twice']){
  const c=await setup(t,{ask:false});c.app.helperMessage({type:'capabilities',os,gamepadAvailable:true,gamepadEntitled:true,systemEnabled:false});
  const error=()=>c.app.helperMessage({type:'error',code,message:'Recording driver failure'});
  if(order==='before-phone')error();const p=await c.phone();
  if(order==='after-permission')c.app.helperMessage({type:'system-permission',enabled:false});
  const mark=c.events.length;if(order!=='before-phone')error();if(order==='twice')error();
  const requested=c.events.some(e=>e.type==='system-permission'&&e.enabled);
  if(requested)c.app.helperMessage({type:'system-permission',enabled:true});p.input([0]);await until(()=>c.events.slice(mark).some(e=>e.key==='Space'&&e.down));p.input([]);await until(()=>c.events.slice(mark).some(e=>e.key==='Space'&&!e.down));
  assert.equal(p.seat().profile.presetId,undefined,'nothing is saved over a phone nobody chose for');c.app.helperMessage({type:'capabilities',os,gamepadAvailable:true,gamepadEntitled:true});assert.equal(c.app.view(p.seat()).captions,undefined);
  traces.push({os,code,order,requested});await c.app.close();
 }
 await fs.writeFile(path.join(root,'platform-error-orders.json'),JSON.stringify(traces,null,2));
});

for(const code of ['uinput_permission','uinput_create_failed'])test('P2 Linux fallback must not immediately retry an error from creating system input: '+code,async t=>{
 let app,armed=false,replies=0;const commands=[];
 const c=await setup(t,{ask:false,helperOptions:{onEvent:e=>{
  commands.push(e);
  if(armed&&e.type==='system-permission'&&e.enabled&&replies++<8)queueMicrotask(()=>{
   app.helperMessage({type:'error',code,message:'Recording /dev/uinput failure'});
   app.helperMessage({type:'system-reset',reason:'permission',enabled:false});
   app.helperMessage({type:'system-permission',enabled:false});
  });
 }}});app=c.app;c.app.helperMessage({type:'capabilities',os:'Linux',gamepadAvailable:true,systemEnabled:false});await c.phone();
 armed=true;app.helperMessage({type:'error',code,message:'Recording /dev/uinput failure'});await pause(40);
 const data={code,replies,commands};await fs.writeFile(path.join(root,'linux-loop-'+code+'.json'),JSON.stringify(data,null,2));
 assert(replies<=1,'System-input failure caused '+replies+' immediate permission attempts (stub capped responses at eight)');
});

const errors=['hid_unavailable','driver_required','gamepad_create_failed','gamepad_update_failed','uinput_permission','uinput_create_failed','vjoy_busy','vjoy_configuration_required'];
const orders=[['error','reset','reply'],['error','reply','reset'],['reset','error','reply'],['reset','reply','error'],['reply','error','reset'],['reply','reset','error']];
test('permission causes: every pair of Windows/Linux errors and every reply order stays bounded',async t=>{
 const table=[];
 for(const os of ['Windows','Linux']){
  let armed=false,app,replyOrder,replyCode,attempts=0;
  const c=await setup(t,{ask:false,helperOptions:{onEvent:frame=>{
   if(!armed||frame.type!=='system-permission'||!frame.enabled)return;
   attempts++;assert(attempts<=2,'failure retried without a changed cause');
   queueMicrotask(()=>{for(const kind of replyOrder){if(kind==='error')app.helperMessage({type:'error',code:replyCode});if(kind==='reset')app.helperMessage({type:'system-reset',enabled:false,reason:'permission'});if(kind==='reply')app.helperMessage({type:'system-permission',enabled:false});}});
  }}});app=c.app;const p=await c.phone();
  for(const first of errors)for(const second of errors)for(const order of orders){
   armed=false;app.helperMessage({type:'capabilities',os,gamepadAvailable:true,gamepadEntitled:true,systemEnabled:false});
   replyOrder=order;replyCode=second;attempts=0;armed=true;
   app.helperMessage({type:'error',code:first});await pause(1);
   for(const code of [second,first,second])app.helperMessage({type:'error',code});await pause(1);
   assert.equal(attempts,1,os+' '+first+' '+second+' '+order);
   // Only the owner acting or a fresh capability reply creates another cause.
   // (An owner action that leaves the phone following the starting profile, as every row here needs.)
   await c.api({action:'allow-system',playerId:p.id,enabled:false});await pause(1);assert.equal(attempts,2);
   attempts=0;app.helperMessage({type:'capabilities',os,gamepadAvailable:false});await pause(1);assert.equal(attempts,1);
   table.push({os,first,second,order,result:'one attempt; repeated errors do not retry; owner/capabilities each allow one new attempt'});
  }
  armed=false;await c.app.close();
 }
 await fs.writeFile(path.join(root,'permission-table.json'),JSON.stringify(table,null,2));
});
