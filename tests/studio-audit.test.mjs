import {clickWhenReady,reach,openLine} from './support/studio-browser.mjs';
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {studioBrowser,studioPage,focusWhenReady} from './support/studio-browser.mjs';
import {until,pause} from './support/desktop-review-fixture.mjs';
import {createProfileStore} from '../runtime/profiles.mjs';

function recordingHelper(){let process;return {get process(){return process;},options:{startHelper:true,helper:'/fixture/record-only',spawnHelper(){const p=new EventEmitter();process=p;p.stdin=new PassThrough();p.stdout=new PassThrough();p.stderr=new PassThrough();p.exitCode=null;p.kill=()=>{if(p.exitCode!==null)return;p.exitCode=0;p.emit('exit',0);p.emit('close',0);};p.stdin.on('finish',p.kill);return p;}}};}

test('restored status table: every input problem agrees with the rail and has its explanation', {timeout:90000},async t=>{
 const browser=await studioBrowser(t);
 for(const code of ['disconnected','helper-stopped','helper-unavailable','accessibility','direct','layout-approval','system','old-app','system-approval'])await t.test(code,async()=>{
  const rec=recordingHelper(),c=await studioPage(t,browser,1024,700,{helperOptions:rec.options}),p=await c.phone({secure:code!=='direct',version:code==='old-app'?'0.1.0':'1.11.0'});
  await c.page.waitForSelector('.controller-art');
  if(code==='disconnected'){p.ws.terminate();await until(()=>!p.seat().ws);}
  if(code==='helper-unavailable'){rec.process.exitCode=1;rec.process.emit('error',1);}
  // The app starts a stopped helper again by itself. Only one that keeps stopping leaves a problem to read.
  if(code==='helper-stopped')for(let stops=1;stops<=4;stops++){const p=rec.process;p.exitCode=1;p.emit('exit',1);if(stops<4)await until(()=>rec.process!==p,'helper '+(stops+1));}
  if(code==='accessibility')c.app.helperMessage({type:'system-permission',enabled:false});
  if(['direct','layout-approval'].includes(code)){await c.api({action:'studio-give',playerId:p.id,mode:'keys',id:'wasd',to:p.id});}
  if(code==='system'){c.app.helperMessage({type:'capabilities',os:'Linux'});c.app.helperMessage({type:'system-permission',enabled:false});}
  if(code==='old-app')await c.api({action:'controller',playerId:p.id,kind:'keyboard'});
  if(code==='system-approval'){p.event('desktop-mode',{enabled:true});await until(()=>p.seat().systemRequested);}
  const expected=code.startsWith('helper-')?'helper':code;
  let problem;await until(async()=>{const s=await(await fetch(c.base+'/api/status',{headers:{Authorization:'Bearer '+c.app.ownerToken}})).json();problem=s.room.players.find(q=>q.id===p.id).inputProblem;return problem?.code===expected;});
  // A phone that has left says so once: in the rail and over its picture, not in a line of its own.
  if(code==='disconnected'){
   await c.page.waitForFunction(()=>document.querySelector('#backend-name').textContent==='Reconnect this phone, then try again.');
   assert.equal(await c.page.$eval('#backend-status',e=>e.textContent),'');assert.equal(await c.page.$eval('.hero-hint',e=>e.textContent),'Reconnect this phone, then try again.');
   assert.equal(await c.page.$eval('.stage-notices',e=>e.childElementCount),0);assert.equal(await c.page.$eval('#lamp',e=>e.classList.contains('ready')),false);return;
  }
  await c.page.waitForFunction(text=>document.querySelector('#backend-name').textContent===text,{},problem.text);
  assert.equal(await c.page.$eval('#lamp',e=>e.classList.contains('ready')),false);
  assert.equal(await c.page.$eval('#backend-status',e=>e.textContent),problem.hint);
  assert((await c.page.$eval('#stage-phone .stage-notices',e=>e.textContent)).includes(problem.text));
  if(['layout-approval','system-approval'].includes(code)){
   const allow=await c.page.$('.input-problem button');assert(allow);await allow.click();
   await until(()=>code==='layout-approval'?p.seat().presetMouseAllowed:p.seat().systemAllowed);
  }
  await c.page.close();await c.app.close();
 });
});

test('restored repair states and keyboard-only control editing', {timeout:90000},async t=>{
 const browser=await studioBrowser(t);
 for(const [width,height]of [[1024,700],[1280,900],[1680,1050]]){
  const rec=recordingHelper(),c=await studioPage(t,browser,width,height,{helperOptions:rec.options}),page=c.page,p=await c.phone();await page.waitForSelector('[data-control="b0"]');
  // Keys only: open A's editor from the picture, choose Key, press the key (Esc twice for Esc itself).
  for(const key of ['Enter','Tab','Escape','Backspace','MetaLeft','MetaRight','AltLeft','AltRight','ShiftLeft','ShiftRight','ControlLeft','ControlRight']){
   await focusWhenReady(page,'[data-control="b0"]');await page.keyboard.press('Enter');await page.waitForSelector('.kind-tile[data-kind=key]');await focusWhenReady(page,'.kind-tile[data-kind=key]');await page.keyboard.press('Enter');await page.waitForSelector('.key-target.listening');
   if(key==='Escape'){await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('.key-target.listening'));}
   await page.keyboard.press(key);
   await until(async()=>{const status=await(await fetch(c.base+'/api/status',{headers:{Authorization:'Bearer '+c.app.ownerToken}})).json(),phone=status.room.players.find(q=>q.id===p.id);return status.presets.presets.find(q=>q.id===phone.effectivePresetId)?.buttons[0]?.code===key;},'saved '+key);
   p.input([0]);await until(()=>c.events.some(e=>e.action==='key'&&e.key===key&&e.down));p.input([]);await until(()=>c.events.some(e=>e.action==='key'&&e.key===key&&!e.down));
  }
  // Each stick through its tiles: four keys, the pointer, scrolling, off; its tap and double tap open the same four tiles.
  for(const side of ['Left','Right']){
   const stick=side==='Left'?'b20':'b21',taps=side==='Left'?['b10','b16']:['b11','b17'];
   for(const mode of ['keys','mouse','scroll','off']){
    await reach(page,'[data-control="'+stick+'"]');
    if(mode==='keys'){await reach(page,'.kind-tile[data-kind=key]');await reach(page,'.key-set[data-keys=arrows]');}
    else if(mode==='off')await reach(page,'.kind-tile[data-kind=none]');
    else {await reach(page,'.kind-tile[data-kind=mouse]');await reach(page,'.mouse-tile[data-mouse='+mode+']');}
    await page.waitForFunction((c,v)=>document.querySelector('.control-hit[data-control='+c+'] kbd')?.dataset.sends===v,{},stick,{keys:'keys',mouse:'pointer',scroll:'scroll',off:'nothing'}[mode]);
    if(['mouse','scroll'].includes(mode)){await focusWhenReady(page,'[aria-label="'+side+' stick · Speed"]');await page.keyboard.press('ArrowRight');await pause(65);}
    for(const tap of taps){await reach(page,'[data-control="'+stick+'"]');await reach(page,'.tap-row[data-control='+tap+']');await page.waitForFunction(i=>document.querySelector('.inspector-content').dataset.selected===i,{},tap.slice(1));assert(await page.$('.kind-tile[data-kind=key]'));}
   }
  }
  c.app.helperMessage({type:'system-permission',enabled:false});await page.waitForSelector('.permission-card');await clickWhenReady(page,'.permission-actions button');await page.waitForSelector('.stale-permission');
  for(const state of ['working','failed','working','done']){
   if(state==='working')await c.api({action:'accessibility-fix'});
   if(state==='failed')c.app.helperMessage({type:'error',code:'accessibility_reset_failed',message:'Recorded repair failure'});
   if(state==='done')c.app.helperMessage({type:'accessibility-fix',state:'done',message:'Recorded repair complete'});
   await page.waitForSelector('.permission-result.'+state);
   assert.equal(await page.$eval('.permission-actions button:last-child',e=>e.disabled),state==='working');
   assert.equal(await page.$eval('.stale-permission ol',e=>e.children.length),2);
   const box=await page.$eval('.permission-actions',e=>e.getBoundingClientRect().toJSON());assert(box.top>=0&&box.bottom<=height);
  }
  c.app.helperMessage({type:'system-permission',enabled:true});await page.waitForFunction(()=>!document.querySelector('.permission-card'));await page.close();await c.app.close();
 }
});

test('every phone request has an on-screen answer, including the phone Pro route',async t=>{
 const browser=await studioBrowser(t),c=await studioPage(t,browser,1024,700,{ask:true}),page=c.page;
 const p=await c.phone({name:'Mia',version:'1.11.0'});await page.waitForSelector('#join-dialog[open]');await clickWhenReady(page,'#join-let-in');await until(()=>p.seat().approved);
 p.event('desktop-mode',{enabled:true});await page.waitForSelector('.input-problem button');assert.match(await page.$eval('.control-grant',e=>e.textContent),/This lets Mia move the pointer and type on this Mac\./);await clickWhenReady(page,'.input-problem button');await until(()=>p.seat().systemAllowed);
 await c.api({action:'studio-select',playerId:p.id,mode:'keys',id:'arrows'});
 p.frame({type:'settings',settings:[{id:'finish',title:'Finish',value:'classic',options:[['classic','Classic'],['neon','Neon']]}]});p.frame({type:'status',pro:false,settingsKeys:['finish']});await pause(50);await clickWhenReady(page,'[data-finish="neon"]');
 await page.waitForSelector('.pro-offer:not([hidden]) button');assert.match(await page.$eval('.pro-offer',e=>e.textContent),/phone app/);await clickWhenReady(page,'.pro-offer button');await until(()=>p.frames.some(f=>f.type==='open-pro'));
});

test('joining preserves a profile text edit and a modal cannot record a game key',async t=>{
 const browser=await studioBrowser(t),c=await studioPage(t,browser,1280,900),page=c.page,p=await c.phone();await page.waitForSelector('[data-control="b0"]');
 await c.api({action:'ask-new-phones',enabled:true});await openLine(page,'[aria-label="Profile name"]');await focusWhenReady(page,'[aria-label="Profile name"]');await page.keyboard.type(' edit');
 const q=await c.phone({name:'Waiting phone'});await page.waitForSelector('.phone-card.waiting');assert.equal(await page.$eval('#join-dialog',e=>e.open),false);
 assert((await page.$eval('[aria-label="Profile name"]',e=>e.value)).includes(' edit'));
 // Leaving the name field lets the waiting phone's dialog open.
 await clickWhenReady(page,'.stage-title h1');await page.waitForSelector('#join-dialog[open]');await clickWhenReady(page,'#join-later');
 await reach(page,'[data-control="b0"]');await reach(page,'.kind-tile[data-kind=key]');await page.waitForSelector('.key-target.listening');
 await clickWhenReady(page,'[data-phone="'+q.id+'"]');await page.waitForSelector('#join-dialog[open]');const mark=c.events.length;await page.keyboard.press('KeyJ');await page.keyboard.press('Enter');assert.equal(q.seat().approved,false);
 await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('#join-dialog').open);
 p.input([0]);await until(()=>c.events.slice(mark).some(e=>e.type==='system'&&e.down));assert(!c.events.slice(mark).some(e=>e.key==='KeyJ'&&e.down));p.input([]);
});

test('saved-file warnings stay visible before a phone joins and after a mode change',async t=>{
 const browser=await studioBrowser(t),profiles=createProfileStore({warning:'Could not read profiles.json. Your saved file has been kept.'}),c=await studioPage(t,browser,1024,700,{helperOptions:{profiles}}),page=c.page;
 await page.waitForFunction(()=>document.querySelector('#storage-warning').textContent.includes('profiles.json'));
 assert(await page.$eval('#storage-warning',e=>e.checkVisibility()));
 const p=await c.phone();await c.api({action:'studio-select',playerId:p.id,mode:'keys',id:'arrows'});
 assert(await page.$eval('#storage-warning',e=>e.checkVisibility()));
 const box=await page.$eval('#storage-warning',e=>e.getBoundingClientRect().toJSON());assert(box.top>=0&&box.bottom<=700);
});
