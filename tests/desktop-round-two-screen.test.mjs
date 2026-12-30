// Picture controls keep their geometry while the editor under the picture changes.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {studioBrowser,studioPage} from './support/studio-browser.mjs';
import {pause} from './support/desktop-review-fixture.mjs';
test('every control opens its editor beside the picture; stick directions, taps and mouse assignments remain editable',{timeout:90000},async t=>{
 const browser=await studioBrowser(t);
 for(const width of [1280,900]){
  const height=width===900?640:900,c=await studioPage(t,browser,width,height),p=await c.phone(),page=c.page;await page.waitForSelector('[data-control="b0"]');
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
  const bounds=()=>page.$eval('.hero',e=>{const b=e.getBoundingClientRect();return [b.x,b.y,b.width,b.height];});
  // The picture holds still while one control after another is chosen on it.
  let before=null;
  for(const id of ['b0','b1','b2','b3','b4','b5','b6','b7','b8','b9','b12','b13','b14','b15']){
   await page.click('[data-control="'+id+'"]');await page.waitForFunction(i=>document.querySelector('.inspector-content').dataset.selected===i,{},id.slice(1));await pause(60);
   const now=await bounds();if(before)assert.deepEqual(now,before,'the picture holds still for '+id);before=now;
   const box=await page.evaluate(()=>{const picture=document.querySelector('.page-picture').getBoundingClientRect(),title=document.querySelector('.editor-title').getBoundingClientRect();return {clear:title.left>=picture.right-1||title.top>=picture.bottom-1,top:title.top,bottom:title.bottom};});
   assert(box.clear&&box.top>=0&&box.bottom<=height,'the editor names '+id+' in view, beside the picture or under it');
  }
  // A stick's double tap: the Esc key itself, by pressing Esc twice.
  await page.click('[data-control="b20"]');await page.click('.tap-row[data-control="b16"]');await page.waitForFunction(()=>document.querySelector('.editor-title h3').textContent==='Left stick double tap sends');
  await page.$eval('.kind-tile[data-kind=key]',e=>e.scrollIntoView({block:'center'}));await page.click('.kind-tile[data-kind=key]');await page.waitForSelector('.key-target.listening');await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('.key-target.listening'));await page.keyboard.press('Escape');
  await page.waitForFunction(()=>document.querySelector('.now-sends kbd')?.dataset.sends==='key:Escape');
  // The right stick moves the pointer, at a speed of its own.
  await page.click('[data-control="b21"]');await page.$eval('.kind-tile[data-kind=mouse]',e=>e.scrollIntoView({block:'center'}));await page.click('.kind-tile[data-kind=mouse]');await page.$eval('.mouse-tile[data-mouse=mouse]',e=>e.scrollIntoView({block:'center'}));await page.click('.mouse-tile[data-mouse=mouse]');
  await page.waitForSelector('[aria-label="Right stick speed"]');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.close();void p;
 }
});
