import {clickWhenReady,reach} from './support/studio-browser.mjs';
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {studioBrowser,studioPage} from './support/studio-browser.mjs';
import {until,pause} from './support/desktop-review-fixture.mjs';

test('an older save response cannot replace a newer phone state',async t=>{
 const browser=await studioBrowser(t),c=await studioPage(t,browser,1280,900),page=c.page,p=await c.phone();
 c.app.helperMessage({type:'capabilities',os:'macOS',gamepadAvailable:true,gamepadEntitled:true});
 await c.api({action:'studio-select',playerId:p.id,mode:'gamepad',id:'gamepad'});await page.waitForFunction(()=>document.querySelector('#stage-phone').dataset.mode==='gamepad');
 let delayed,result;page.removeAllListeners('request');page.on('request',async r=>{
  const b=r.url().endsWith('/api/action')&&r.postData()?JSON.parse(r.postData()):null;
  if(b?.action==='studio-edit'){delayed=r;result=await c.api(b);return;}
  await r.continue();
 });
 // A gamepad edit whose answer is held back, then a newer choice: Arrows and Space.
 await reach(page,'[data-control="b0"]');await reach(page,'.pad-picker .pad-target[data-pad="3"]');await until(()=>result);
 await c.api({action:'studio-select',playerId:p.id,mode:'gamepad',id:'arrows'});await page.waitForFunction(()=>document.querySelector('.cartridge.in .cartridge-load')?.dataset.profile==='arrows');
 await delayed.respond({status:200,contentType:'application/json',body:JSON.stringify(result)});await pause(100);
 // The older answer does not bring the edited gamepad profile back.
 assert.equal(await page.$eval('.cartridge.in .cartridge-load',e=>e.dataset.profile),'arrows');assert.equal(await page.$eval('.control-hit[data-control=b0] kbd',k=>k.dataset.sends),'key:Space');
 await reach(page,'[data-control="b0"]');assert(await page.$('.kind-tile[data-kind=key][aria-checked=true]'));
});

test('cancelling a shared deck edit keeps both the saved key and its preview',async t=>{
 const browser=await studioBrowser(t),c=await studioPage(t,browser,1280,900),page=c.page,p=await c.phone(),q=await c.phone();
 await c.api({action:'studio-select',playerId:p.id,mode:'deck',id:'browser'});
 const made=await c.api({action:'studio-copy',playerId:p.id,mode:'deck',id:'browser',name:'Shared deck'});
 await c.api({action:'studio-give',playerId:p.id,mode:'deck',id:made.id,to:q.id});await clickWhenReady(page,'[data-phone="'+p.id+'"]');await page.waitForSelector('[data-key="back"]');
 await clickWhenReady(page,'[data-key="back"]');await page.waitForSelector('[aria-label="Key name"]');
 await page.$eval('[aria-label="Key name"]',e=>{e.value='Cancelled';e.dispatchEvent(new Event('change',{bubbles:true}));});
 await page.waitForSelector('.shared-edit-notice');await page.$$eval('.shared-edit-notice button',es=>es.find(e=>e.textContent==='Cancel').click());await pause(60);
 const status=await(await fetch(c.base+'/api/status',{headers:{Authorization:'Bearer '+c.app.ownerToken}})).json();assert.equal(status.decks.find(d=>d.id===made.id).pages[0].keys.find(k=>k.id==='back').label,'Back');
 assert.match(await page.$eval('[data-key="back"]',e=>e.getAttribute('aria-label')),/^Back:/);
});
