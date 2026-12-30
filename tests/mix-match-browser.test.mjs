import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {studioBrowser,studioPage,clickWhenReady} from './support/studio-browser.mjs';
import {pause,until} from './support/desktop-review-fixture.mjs';
import {mixSettings,exampleMix} from './support/mix-match-fixture.mjs';
import {candidateLook,matchedLook} from '../runtime/sdk/web/look-mix.mjs';
const out=process.env.MIX_QA_DIR;
test('studio mixes: painted strips, keyboard, custom colours, saved phone looks, gating, rollback and old phone',{timeout:120000},async t=>{
 const browser=await studioBrowser(t),c=await studioPage(t,browser,1280,900),page=c.page,p=await c.phone({name:'Alex’s iPhone'});let current=matchedLook();const edits=[];page.on('request',r=>{if(r.url().endsWith('/api/action')){try{const body=JSON.parse(r.postData());if(body.action==='studio-edit')edits.push(body);}catch{}}});
 const report=()=>p.frame({type:'settings',settings:mixSettings(current)});report();p.frame({type:'status',pro:true,settingsKeys:mixSettings().map(r=>r.id)});
 p.ws.on('message',data=>{const f=JSON.parse(data);if(f.type==='settings'&&f.set&&Object.keys(f.set).some(k=>k==='finish'||k.startsWith('look-'))&&!f.set['look-save']){current=candidateLook(mixSettings(current),f.set);report();}});
 c.app.helperMessage({type:'capabilities',os:'macOS',gamepadAvailable:true,gamepadEntitled:true});await c.api({action:'first-minute-dismiss',playerId:p.id});await page.waitForSelector('.mix-panel');await clickWhenReady(page,'.shelf-chip[data-shelf=mix-match]');
 assert.equal(await page.$$eval('.mix-panel .pro-tag',es=>es.length),1);assert.deepEqual(await page.$$eval('[data-part]',es=>es.map(e=>e.dataset.part)),['body','buttons','screen','effect']);assert(await page.$('.shelf-chip[data-shelf=my-looks]'));
 await page.$eval('[data-part=body] [data-value=slate]',e=>e.click());await until(()=>current.body==='slate');await page.waitForFunction(()=>{const group=document.querySelector('[data-part=body]'),chosen=group?.querySelector('[data-value=slate][aria-checked=true]');if(!chosen)return false;const g=group.getBoundingClientRect(),c=chosen.getBoundingClientRect();return c.left>=g.left&&c.right<=g.right;});
 await page.$eval('[data-part=buttons] [data-value=sunflower]',e=>e.click());await until(()=>current.buttons==='sunflower');await page.waitForSelector('.mix-panel');
 await page.focus('[data-part=screen] [data-value=green]');await page.keyboard.press('ArrowRight');assert.equal(await page.$eval(':focus',e=>e.dataset.value),'brick-green');await page.keyboard.press('Enter');await until(()=>current.screen==='brick-green');
 await page.$eval('[data-part=screen] [data-value=amber]',e=>e.click());await until(()=>current.screen==='amber');
 for(const [width,height]of [[1024,700],[1280,900],[1680,1050]]){await page.setViewport({width,height});await pause(150);const coverage=await page.evaluate(async()=>{const {helpCoverage}=await import('/web/studio-help.mjs');return helpCoverage().filter(r=>!r.covered);});assert.deepEqual(coverage,[]);await page.$eval('.mix-field [data-help-id=look-body]',e=>e.click());await page.waitForSelector('.help-pop');if(out){await fs.mkdir(out,{recursive:true});await page.screenshot({path:out+'/mix-studio-'+width+'x'+height+'.png'});}await page.keyboard.press('Escape');}
 await page.$eval('[aria-label="Own body colour"]',e=>{e.value='#6699aa';e.dispatchEvent(new Event('change'));});await until(()=>current.body==='#6699aa');
 await clickWhenReady(page,'.shelf-chip[data-shelf=free]');await page.waitForSelector('[data-finish=saved-1]');await page.$eval('[data-finish=saved-1]',e=>e.click());await until(()=>current.body===exampleMix.body&&current.effect===exampleMix.effect);
 await clickWhenReady(page,'.shelf-chip[data-shelf=mix-match]');current={...exampleMix,effect:'galaxy'};report();await until(()=>p.seat().settings.find(r=>r.id==='look-effect').value==='galaxy');
 for(const [mode,id]of [['trackpad','pointer'],['keyboard','typing'],['deck','browser']]){
  await c.api({action:'studio-select',playerId:p.id,mode,id});await page.waitForSelector(mode==='deck'?'.deck-art canvas':'.surface-hero canvas');await pause(150);
  if(mode==='deck'){const count=edits.length;await page.keyboard.press('Delete');await pause(80);assert.equal(edits.length,count,'Look does not delete a deck key');}
  const selector=mode==='deck'?'.deck-art canvas':'.surface-hero canvas',before=await page.$eval(selector,c=>c.toDataURL());await pause(180);const after=await page.$eval(selector,c=>c.toDataURL());assert.notEqual(after,before,mode+' body effect animates');
 }
 await c.api({action:'studio-select',playerId:p.id,mode:'gamepad',id:'gamepad'});current={...exampleMix};report();await until(()=>p.seat().settings.find(r=>r.id==='look-effect').value==='sheen');await page.waitForSelector('.mix-panel');
 p.frame({type:'status',pro:false});await until(()=>p.seat().pro===false);await page.waitForSelector('.mix-panel');const before=p.frames.filter(f=>f.type==='settings').length;
 await page.$eval('[data-part=buttons] [data-value=lagoon]',e=>e.click());await page.waitForSelector('.pro-offer:not([hidden])');assert.equal(p.frames.filter(f=>f.type==='settings').length,before);await page.$eval('.pro-offer button',e=>e.click());await until(()=>p.frames.some(f=>f.type==='open-pro'&&f.source==='mix'));
 await pause(4200);assert.match(await page.$eval('.pro-offer',e=>e.textContent),/Preview ended/);assert.equal(await page.$eval('[data-part=buttons] [aria-checked=true]',e=>e.dataset.value),exampleMix.buttons);assert.equal(await page.$eval('[aria-label="Top button colour"]',e=>e.value),'#3b2f8f');
 p.frame({type:'settings',settings:mixSettings(matchedLook()).filter(r=>['finish','layout','labels'].includes(r.id)).map(r=>({...r,...(r.id==='finish'?{looks:undefined,options:r.options.filter(([id])=>!id.startsWith('saved-')&&id!=='mix')}: {})}))});p.frame({type:'status',settingsKeys:['finish','layout','labels']});await page.waitForFunction(()=>!document.querySelector('.mix-panel'));await page.$eval('[data-finish=brick]',e=>e.click());await until(()=>p.frames.some(f=>f.type==='settings'&&f.set?.finish==='brick'));
});
