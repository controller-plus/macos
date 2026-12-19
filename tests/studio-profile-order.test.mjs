import {clickWhenReady,reach} from './support/studio-browser.mjs';
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createPresetStore} from '../runtime/presets.mjs';
import {studioBrowser,studioPage} from './support/studio-browser.mjs';
import {until,pause} from './support/desktop-review-fixture.mjs';

test('restored profile editor guarantees: invalid names and queued rename/copy/delete/field edits', {timeout:90000},async t=>{
 const browser=await studioBrowser(t);
 for(const following of ['copy','delete','delete-after-failure','field'])await t.test(following,async()=>{
  let hold=false,started=false,unblock;const presets=createPresetStore({write:async()=>{if(hold){hold=false;started=true;await new Promise(r=>unblock=r);if(following==='delete-after-failure')throw Error('Recorded disk failure');}}});
  const original=(await presets.action({action:'preset-duplicate',id:'arrows',name:'Original'})).id;
  const c=await studioPage(t,browser,1280,900,{helperOptions:{presets}}),page=c.page,p=await c.phone();await c.api({action:'studio-select',playerId:p.id,mode:'gamepad',id:original});await page.waitForSelector('[data-profile="'+original+'"][aria-pressed=true]');
  // The loaded profile's name is always in view under the cartridges.
  await page.$eval('[aria-label="Profile name"]',e=>{e.value='';e.dispatchEvent(new Event('change',{bubbles:true}));});
  await page.waitForFunction(()=>document.querySelector('#error').textContent.length>0);
  assert.equal(await page.$eval('[aria-label="Profile name"]',e=>e.value),'Original');assert.equal(presets.get(original).name,'Original');
  hold=true;t.after(()=>unblock?.());
  await page.$eval('[aria-label="Profile name"]',e=>{e.value='Renamed';e.dispatchEvent(new Event('change',{bubbles:true}));});await until(()=>started);
  if(following==='copy')await clickWhenReady(page,'.new-profile');
  if(following==='field'){await reach(page,'[data-control="b0"]');await reach(page,'.kind-tile[data-kind=key]');await page.waitForSelector('.key-target.listening');await page.keyboard.press('KeyJ');}
  if(following.startsWith('delete')){await page.$$eval('.profile-tools button',es=>es.find(e=>e.textContent==='Delete').click());await page.waitForSelector('#confirm-dialog[open]');await page.$$eval('#confirm-dialog button',es=>es.find(e=>e.textContent==='Delete').click());}
  unblock();await presets.flush();
  await until(()=>following==='copy'?presets.resolve(p.seat().profile).id!==original:following==='field'?presets.get(original)?.buttons[0]?.code==='KeyJ':presets.get(original)===null,'queued '+following+' finished');
  if(following==='copy'){const copied=presets.resolve(p.seat().profile);assert.notEqual(copied.id,original);assert.equal(copied.name,'Renamed 2','a copy of your own profile takes its name and a number, not My My');assert.equal(presets.get(original).name,'Renamed');}
  if(following==='field'){assert.equal(presets.get(original).name,'Renamed');assert.deepEqual(presets.get(original).buttons[0],{type:'key',code:'KeyJ'});}
  if(following.startsWith('delete'))assert.equal(presets.get(original),null);
  await page.close();await c.app.close();
 });
});
