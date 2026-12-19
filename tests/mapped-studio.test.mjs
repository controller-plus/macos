import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {studioBrowser,studioPage,reach} from './support/studio-browser.mjs';
import {until} from './support/desktop-review-fixture.mjs';
test('live mapped controls, special keys, mouse clicks and permission recovery use the editor under the picture',{timeout:90000},async t=>{
 const browser=await studioBrowser(t),c=await studioPage(t,browser,1280,900),page=c.page,p=await c.phone();await page.waitForSelector('[data-control="b0"]');
 const sends=(control,value)=>page.waitForFunction((c,v)=>document.querySelector('.control-hit[data-control='+c+'] kbd')?.dataset.sends===v,{},control,value);
 // Esc, Backspace and Tab are keys like any other (Esc by pressing it twice); the editor's heading tag names each.
 for(const [control,key]of [['b0','Escape'],['b1','Backspace'],['b2','Tab']]){
  await reach(page,'[data-control="'+control+'"]');await reach(page,'.kind-tile[data-kind=key]');await page.waitForSelector('.key-target.listening');
  if(key==='Escape'){await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('.key-target.listening'));}
  await page.keyboard.press(key);await sends(control,'key:'+key);
  assert.equal(await page.$eval('.now-sends kbd',e=>e.textContent),key);
 }
 // A mouse click lights the control on the picture while the phone holds it.
 await reach(page,'[data-control="b3"]');await reach(page,'.kind-tile[data-kind=mouse]');await reach(page,'.mouse-tile[data-mouse="click:0"]');await sends('b3','mouse:0');
 p.input([3]);await until(()=>c.events.some(e=>e.action==='click'&&e.down));await page.waitForFunction(()=>document.querySelector('[data-control="b3"]').classList.contains('live'));p.input([]);await until(()=>c.events.some(e=>e.action==='click'&&!e.down));
 // Access taken away and given back: the guide comes and goes, and the keys work again.
 c.app.helperMessage({type:'system-permission',enabled:false});await page.waitForSelector('.permission-card');assert.equal(await page.$eval('#lamp',e=>e.classList.contains('ready')),false);c.app.helperMessage({type:'system-permission',enabled:true});await page.waitForFunction(()=>!document.querySelector('.permission-card'));p.input([0]);await until(()=>c.events.some(e=>e.key==='Escape'&&e.down));p.input([]);
});
