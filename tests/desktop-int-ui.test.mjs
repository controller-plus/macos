// Retained permission and key compatibility regressions, on the one page.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {studioBrowser,studioPage,reach} from './support/studio-browser.mjs';
import {pause,until} from './support/desktop-review-fixture.mjs';
test('studio permission guide, unsupported keys and keyboard navigation',{timeout:90000},async t=>{
 const browser=await studioBrowser(t);
 for(const width of [1280,900]){
  const c=await studioPage(t,browser,width,width===900?640:900),p=await c.phone(),page=c.page;await page.waitForSelector('[data-control="b0"]');
  const sends=()=>page.$eval('.control-hit[data-control=b0] kbd',k=>k.dataset.sends);
  // Command pressed and let go by itself is the key; the phone's caption names it.
  await reach(page,'[data-control="b0"]');await reach(page,'.kind-tile[data-kind=key]');await page.waitForSelector('.key-target.listening');await page.keyboard.press('MetaLeft');
  await until(()=>c.app.view(p.seat()).captions?.['face.south']==='Cmd','the phone shows Cmd');
  // The picture's tag follows the saved table once the studio has its new state (the second size starts from the first's Space).
  await page.waitForFunction(()=>document.querySelector('.control-hit[data-control=b0] kbd')?.dataset.sends==='key:MetaLeft');
  // A computer that can press only Space: the saved key is named as one it cannot press, and the
  // listening field says so instead of ignoring a key it cannot press.
  c.app.helperMessage({type:'capabilities',supportedKeys:['Space']});await page.waitForFunction(()=>/cannot press Left Command/.test(document.querySelector('.key-capture')?.textContent||''));
  await reach(page,'.key-target');await page.waitForSelector('.key-target.listening');await page.keyboard.press('KeyK');
  await page.waitForFunction(()=>document.querySelector('.key-hint')?.textContent==='This computer cannot press K. Press another key.');assert.equal(await sends(),'key:MetaLeft','K is not taken');
  await page.keyboard.press('Space');await page.waitForFunction(()=>document.querySelector('.control-hit[data-control=b0] kbd').dataset.sends==='key:Space');
  // What this phone is: a radio group the arrow keys walk.
  await page.focus('.mode-tile[data-mode="gamepad"]');await page.keyboard.press('ArrowRight');await page.waitForFunction(()=>document.querySelector('#stage-phone').dataset.mode==='trackpad');assert.equal(await page.$eval('.mode-tile[data-mode="trackpad"]',e=>e.getAttribute('aria-checked')),'true');
  // The permission guide, its two steps, and the repair that finds access already on.
  await c.api({action:'studio-select',playerId:p.id,mode:'gamepad',id:'arrows'});c.app.helperMessage({type:'system-permission',enabled:false});await page.waitForSelector('.permission-card');assert.equal(await page.$eval('.permission-card .lcd ol',e=>e.children.length),2);assert.equal(await page.$eval('#lamp',e=>e.classList.contains('ready')),false);
  await c.api({action:'accessibility-open'});await page.waitForSelector('.stale-permission');assert.match(await page.$eval('.stale-permission',e=>e.innerText),/Already on/);c.app.helperMessage({type:'system-permission',enabled:true});await page.waitForFunction(()=>!document.querySelector('.permission-card'));
  await pause(20);
 }
});
