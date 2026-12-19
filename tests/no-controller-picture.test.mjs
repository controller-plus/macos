// What games see has a fourth choice, No controller: the picture then has no gamepad tag, and a
// control offers a key, the mouse or nothing.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {studioBrowser,studioPage,reachSettled} from './support/studio-browser.mjs';
import {pause} from './support/desktop-review-fixture.mjs';
const pads=page=>page.$$eval('.control-hit kbd.tag-pad',tags=>tags.length);
test('No controller takes the gamepad out of a profile and the gamepad choice out of its editor',{timeout:90000},async t=>{
 const browser=await studioBrowser(t),c=await studioPage(t,browser,1280,900),page=c.page;await c.phone();
 await page.waitForSelector('[data-control="b20"]');await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
 const keysBefore=await page.$$eval('.control-hit kbd.tag-key',tags=>tags.map(k=>k.dataset.sends).sort());
 await reachSettled(page,'.type-tile[data-type=none]');await page.waitForSelector('.type-tile[data-type=none].on');
 await page.waitForFunction(()=>!document.querySelector('.control-hit kbd.tag-pad'));
 assert.match(await page.$eval('[data-help-option=controller-type] .inspector-note',e=>e.textContent),/^Games see no controller\./);
 assert.deepEqual(await page.$$eval('.control-hit kbd.tag-key',tags=>tags.map(k=>k.dataset.sends).sort()),keysBefore,'the keys stay as they were');
 if(process.env.CONTROLLER_PLUS_SHOT){await page.$eval('.type-tile[data-type=none]',e=>e.scrollIntoView({block:'center'}));await new Promise(r=>setTimeout(r,300));await page.screenshot({path:process.env.CONTROLLER_PLUS_SHOT});}
 await page.click('.control-hit[data-control="b0"]');await page.waitForSelector('.kind-tile[data-kind=key]');
 assert.deepEqual(await page.$$eval('.kind-tile',tiles=>tiles.map(b=>b.dataset.kind)),['key','mouse','none']);
 await page.click('.control-hit[data-control="b20"]');await page.waitForFunction(()=>document.querySelector('.inspector-content').dataset.selected==='20');
 assert.deepEqual(await page.$$eval('.kind-tile',tiles=>tiles.map(b=>b.dataset.kind)),['key','mouse','none']);
 // Back to a controller: the gamepad buttons return. (The page first finishes bringing the
 // stick's editor into view; a click sent in that same moment would chase a moving tile.)
 await pause(500);await reachSettled(page,'.type-tile[data-type=xbox]');await page.waitForSelector('.type-tile[data-type=xbox].on');
 await page.waitForFunction(()=>document.querySelectorAll('.control-hit kbd.tag-pad').length>0);
 assert(await pads(page)>0,'the controls that sent nothing send gamepad buttons again');
 assert.deepEqual(await page.$$eval('.kind-tile',tiles=>tiles.map(b=>b.dataset.kind)),['pad','key','mouse','none']);
 await page.close();
});
