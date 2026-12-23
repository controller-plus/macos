import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {studioBrowser,studioPage} from './support/studio-browser.mjs';
import {root,pause} from './support/desktop-review-fixture.mjs';
import {labelAudit} from './support/label-audit.mjs';
import {padConfig} from '../runtime/web/profile-model.mjs';
test('labels clear each other and every control glyph at all sizes, shapes and permission states',{timeout:120000},async t=>{
 const browser=await studioBrowser(t),c=await studioPage(t,browser,1024,700),page=c.page,p=await c.phone({name:'Label phone'}),results=[];
 c.app.helperMessage({type:'capabilities',os:'macOS',gamepadAvailable:true,gamepadEntitled:true});
 for(const [width,height]of [[1024,700],[1280,900],[1680,1050]]){
  await page.setViewport({width,height});
  for(const mode of ['keys','gamepad'])for(const state of mode==='keys'?['normal','permission','repair','working','failed','done']:['gamepad','wheel','flight','remote']){
   c.app.helperMessage({type:'system-permission',enabled:true});
   if(mode==='keys')await c.api({action:'studio-select',playerId:p.id,mode,id:'arrows'});
   else {await c.api({action:'studio-select',playerId:p.id,mode,id:'gamepad'});await c.api({action:'studio-edit',playerId:p.id,mode,id:'gamepad',config:{...padConfig(),shape:state}});}
   if(mode==='keys'&&state!=='normal'){
    c.app.helperMessage({type:'system-permission',enabled:false});
    if(state!=='permission')await c.api({action:'accessibility-open'});
    if(['working','failed','done'].includes(state))await c.api({action:'accessibility-fix'});
    if(state==='failed')c.app.helperMessage({type:'error',code:'accessibility_reset_failed',message:'Recorded failure'});
    if(state==='done')c.app.helperMessage({type:'accessibility-fix',state:'done',message:'Recorded completion'});
   }
   await page.waitForSelector('.controller-art[data-glyph-boxes]');await pause(90);
   const issues=await page.evaluate(labelAudit);results.push({width,height,mode,state,issues});assert.deepEqual(issues,[],JSON.stringify(results.at(-1)));
  }
 }
 await fs.mkdir(process.env.STUDIO_FIXES_QA_DIR||root,{recursive:true});
 await fs.writeFile(path.join(process.env.STUDIO_FIXES_QA_DIR||root,'label-boxes.json'),JSON.stringify(results,null,2));
});
test('labels are in place the moment the page changes, not a frame later',{timeout:60000},async t=>{
 const browser=await studioBrowser(t),c=await studioPage(t,browser,1280,900),page=c.page,p=await c.phone({name:'Label phone'});await c.phone({name:'Second phone'});
 c.app.helperMessage({type:'capabilities',os:'macOS',gamepadAvailable:true,gamepadEntitled:true});c.app.helperMessage({type:'system-permission',enabled:true});
 await page.waitForSelector('.controller-art[data-glyph-boxes]');await page.click('[data-phone="'+p.id+'"]');
 // Looks at the picture right after each change of the page, before the browser shows it.
 await page.evaluate(`window.labelAudit=${labelAudit};window.wrong=[];window.changes=0;new MutationObserver(()=>{
  const art=document.querySelector('.hero .controller-art[data-glyph-boxes]');if(!art)return;changes++;
  const drawn=Math.round(art.querySelector('canvas').width/Math.min(devicePixelRatio,2)),issues=labelAudit();
  if(drawn!==art.clientWidth)issues.push('drawn '+drawn+' wide in a picture '+art.clientWidth+' wide');
  if(issues.length)wrong.push([document.querySelector('.lcdbar').textContent,...issues]);
 }).observe(document.querySelector('#stage-phone'),{subtree:true,childList:true})`);
 const line=text=>page.waitForFunction(t=>document.querySelector('.lcdbar')?.textContent.startsWith(t),{},text);
 for(const id of ['arrows','gamepad']){await c.api({action:'studio-select',playerId:p.id,mode:'gamepad',id});await page.waitForFunction(id=>document.querySelector('.cartridge.in [data-profile]')?.dataset.profile===id,{},id);}
 await line('PRESS ANY');p.input([0]);await line('IT WORKS');await line('CONTROLLER');
 const {wrong,changes}=await page.evaluate(()=>({wrong,changes}));assert(changes>=4,changes+' changes seen');assert.deepEqual(wrong,[]);
});
