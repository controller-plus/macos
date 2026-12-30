// Two part choices made one after the other build one combination: the second used to start
// from what was saved when the page was drawn, and undid the first.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {studioBrowser,studioPage} from './support/studio-browser.mjs';
import {until} from './support/desktop-review-fixture.mjs';
test('nine buttons on the left, then on the right at once: both are saved, each over what was under it',{timeout:90000},async t=>{
 const browser=await studioBrowser(t),c=await studioPage(t,browser,1280,900),page=c.page,p=await c.phone();
 // This phone reports no layouts of its own: the parts stand beside the picture at once.
 await page.waitForSelector('.panel-choices [data-choice=part-right] .picture-choice');
 const offered=side=>page.$$eval('[data-choice=part-'+side+'-2] [role=radio]',list=>list.map(b=>b.dataset.value+(b.getAttribute('aria-checked')==='true'?'*':'')));
 // The two-stick layout to start with: a stick over a D-pad, four buttons over a stick.
 assert.deepEqual([await offered('left'),await offered('right')],[['none','dpad*'],['none','stick*','dpad']]);
 // Both clicks in the same moment, before the page has heard back about the first.
 await page.evaluate(()=>{for(const side of ['left','right'])document.querySelector('[data-choice=part-'+side+'] [data-value=buttons-9]').click();});
 await until(()=>p.frames.some(f=>f.type==='view'&&f.view.parts?.left==='buttons-9-over-dpad'&&f.view.parts?.right==='buttons-9-over-stick'),'a view with nine buttons on both sides, over the D-pad and the stick');
 let last=p.frames.filter(f=>f.type==='view'&&f.view.parts).at(-1).view.parts;
 assert.deepEqual([last.left,last.right],['buttons-9-over-dpad','buttons-9-over-stick']);
 // The second-part pickers follow their side's first part: a stick may now go under the left nine too.
 assert.deepEqual([await offered('left'),await offered('right')],[['none','stick','dpad*'],['none','stick*','dpad']]);
 // Nothing under either: nine buttons alone on both sides.
 await page.evaluate(()=>{for(const side of ['left','right'])document.querySelector('[data-choice=part-'+side+'-2] [data-value=none]').click();});
 await until(()=>p.frames.some(f=>f.type==='view'&&f.view.parts?.left==='buttons-9'&&f.view.parts?.right==='buttons-9'),'a view with nine buttons alone on both sides');
 // Nothing on the left: nothing can go under it, and its second picker is gone.
 await page.evaluate(()=>document.querySelector('[data-choice=part-left] [data-value=none]').click());
 await until(()=>page.$eval('[data-help-option=part-left-2]',e=>e.hidden),'the left second-part picker hides');
 assert.equal(await page.$eval('[data-help-option=part-right-2]',e=>e.hidden),false);
 await page.close();
});
