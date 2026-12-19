// A stick that sends keys shows its four keys around it on the picture, each clickable.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {studioBrowser,studioPage} from './support/studio-browser.mjs';
import {pause} from './support/desktop-review-fixture.mjs';
test('the Arrow keys quick set puts four key tags around the stick; a tag opens its direction',{timeout:90000},async t=>{
 const browser=await studioBrowser(t),c=await studioPage(t,browser,1280,900),page=c.page;await c.phone();
 await page.waitForSelector('[data-control="b20"]');await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
 await page.click('.control-hit[data-control="b20"]');await page.$eval('.kind-tile[data-kind=key]',e=>e.scrollIntoView({block:'center'}));await page.click('.kind-tile[data-kind=key]');
 await page.waitForSelector('.key-set');await page.$$eval('.key-set',sets=>sets[1].click()); // W A S D, then Arrow keys
 await page.waitForSelector('.control-hit[data-control="b33"]');await pause(200);
 const tags=await page.$$eval('.control-hit',hits=>hits.filter(h=>/^b3[0-3]$/.test(h.dataset.control)).map(h=>{const k=h.querySelector('kbd').getBoundingClientRect();return {id:h.dataset.control,sends:h.querySelector('kbd').dataset.sends,x:k.x+k.width/2,y:k.y+k.height/2};}).sort((a,b)=>a.id.localeCompare(b.id)));
 assert.deepEqual(tags.map(t=>[t.id,t.sends]),[['b30','key:ArrowUp'],['b31','key:ArrowDown'],['b32','key:ArrowLeft'],['b33','key:ArrowRight']]);
 const [up,down,left,right]=tags;
 assert(up.y<down.y&&left.x<right.x,'the tags sit on their own sides of the stick');
 if(process.env.CONTROLLER_PLUS_SHOT)await page.screenshot({path:process.env.CONTROLLER_PLUS_SHOT});
 await page.click('.control-hit[data-control="b32"]');await page.waitForFunction(()=>document.querySelector('.inspector-content').dataset.selected==='32');
 assert.equal(await page.$eval('.control-hit[data-control="b32"]',e=>e.classList.contains('selected')),true,'the clicked key tag is the highlighted one');
 // Nothing instead of keys: the key tags go.
 await page.click('.control-hit[data-control="b20"]');await page.$eval('.kind-tile[data-kind=none]',e=>e.scrollIntoView({block:'center'}));await page.click('.kind-tile[data-kind=none]');
 await page.waitForFunction(()=>!document.querySelector('.control-hit[data-control="b30"]'));
 await page.close();
});
