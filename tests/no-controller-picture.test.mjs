// Keys and mouse takes the gamepad out of a profile that presses keys as well: the picture then has
// no gamepad tag, and a control offers a key, the mouse or nothing. Gamepad gives the buttons back.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {studioBrowser,studioPage,reachSettled} from './support/studio-browser.mjs';
import {pause} from './support/desktop-review-fixture.mjs';
const pads=page=>page.$$eval('.control-hit kbd.tag-pad',tags=>tags.length);
const keys=page=>page.$$eval('.control-hit kbd.tag-key',tags=>tags.map(k=>k.dataset.sends).sort());
const loaded=page=>page.$eval('.cartridge.in .cartridge-load',e=>e.dataset.profile);
test('Keys and mouse takes the gamepad out of a mixed profile and out of its editor, and Gamepad gives it back',{timeout:90000},async t=>{
 const browser=await studioBrowser(t),c=await studioPage(t,browser,1280,900),page=c.page;
 // A computer that can make a gamepad: a phone starts with the gamepad's own buttons.
 c.app.helperMessage({type:'capabilities',os:'macOS',gamepadEntitled:true,gamepadAvailable:true,gamepadBackend:'CoreHID',systemAvailable:true});await c.phone();
 await page.waitForSelector('[data-control="b20"]');await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
 // One key among the gamepad buttons: a profile of this phone's own.
 await page.click('.control-hit[data-control="b0"]');await reachSettled(page,'.kind-tile[data-kind=key]');await page.waitForSelector('.key-target.listening');await page.keyboard.press('KeyJ');
 await page.waitForFunction(()=>document.querySelector('.control-hit kbd.tag-key'));const keysBefore=await keys(page),profile=await loaded(page);
 await reachSettled(page,'.editor-done');await reachSettled(page,'.input-key[data-input=keys]');await page.waitForSelector('.input-key[data-input=keys].on');
 await page.waitForFunction(()=>!document.querySelector('.control-hit kbd.tag-pad'));
 assert.match(await page.$eval('.input-mode-line',e=>e.textContent),/^Games see key presses and the mouse, no controller\./);
 assert.deepEqual(await keys(page),keysBefore,'the keys stay as they were');assert.equal(await loaded(page),profile,'the same profile');
 if(process.env.CONTROLLER_PLUS_SHOT)await page.screenshot({path:process.env.CONTROLLER_PLUS_SHOT});
 await page.click('.control-hit[data-control="b0"]');await page.waitForSelector('.kind-tile[data-kind=key]');
 assert.deepEqual(await page.$$eval('.kind-tile',tiles=>tiles.map(b=>b.dataset.kind)),['key','mouse','none']);
 await page.click('.control-hit[data-control="b20"]');await page.waitForFunction(()=>document.querySelector('.inspector-content').dataset.selected==='20');
 assert.deepEqual(await page.$$eval('.kind-tile',tiles=>tiles.map(b=>b.dataset.kind)),['key','mouse','none']);
 // Back to a gamepad: its buttons return.
 await reachSettled(page,'.editor-done');await reachSettled(page,'.input-key[data-input=pad]');await page.waitForSelector('.input-key[data-input=pad].on');
 await page.waitForFunction(()=>document.querySelectorAll('.control-hit kbd.tag-pad').length>0);
 assert(await pads(page)>0,'the controls that sent nothing send gamepad buttons again');assert.equal(await loaded(page),profile,'still the same profile');
 await page.click('.control-hit[data-control="b20"]');await page.waitForSelector('.kind-tile[data-kind=pad]');
 assert.deepEqual(await page.$$eval('.kind-tile',tiles=>tiles.map(b=>b.dataset.kind)),['pad','key','mouse','none']);
 await page.close();
});
