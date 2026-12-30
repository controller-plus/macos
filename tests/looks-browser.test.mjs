import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {openLine,studioBrowser,studioPage,clickWhenReady,reach,reachSettled} from './support/studio-browser.mjs';
import {pause} from './support/desktop-review-fixture.mjs';
import {FINISHES,FINISH_SHELVES,finishName} from '../runtime/web/look-model.mjs';
const output=process.env.LOOKS_QA_DIR;
import {looksSettings} from './support/looks-fixture.mjs';
// The ? keys are added on the animation frame after a change; two frames later they are all there.
async function coverage(page){await pause(40);const rows=await page.evaluate(async()=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const {helpCoverage}=await import('/web/studio-help.mjs');return helpCoverage();});assert.deepEqual(rows.filter(x=>!x.covered),[],'every studio option has a table entry and a help key');}
// A scroll closes a help note, so the page is scrolled to the ? first and settles before the click.
async function bubble(page,selector){await page.waitForSelector(selector);await page.$eval(selector,e=>e.scrollIntoView({block:'center'}));await pause(80);await clickWhenReady(page,selector);await page.waitForSelector('.help-pop');const boxes=await page.evaluate(selector=>{const b=document.querySelector(selector),p=document.querySelector('.help-pop').getBoundingClientRect(),r=(b._option||b).getBoundingClientRect();return {fits:p.left>=0&&p.top>=0&&p.right<=innerWidth&&p.bottom<=innerHeight,clear:p.right<=r.left||p.left>=r.right||p.bottom<=r.top||p.top>=r.bottom};},selector);assert.deepEqual(boxes,{fits:true,clear:true});}
test('looks: painted choices, finish shelves, option help and responsive captures',{timeout:180000},async t=>{
 const browser=await studioBrowser(t),c=await studioPage(t,browser,1280,900),page=c.page,p=await c.phone({name:'Alex’s iPhone',remember:'looks-test'});
 p.frame({type:'settings',settings:looksSettings});p.frame({type:'status',pro:true,settingsKeys:looksSettings.map(s=>s.id)});c.app.helperMessage({type:'capabilities',os:'macOS',gamepadAvailable:true,gamepadEntitled:true});
 await c.api({action:'first-minute-dismiss',playerId:p.id});await page.waitForSelector('.controller-art');
 if(output)await fs.mkdir(output,{recursive:true});
 for(const [width,height] of [[1024,700],[1280,900],[1680,1050]]){
  await page.setViewport({width,height});await coverage(page);
  await bubble(page,'#stage-phone [data-help-id=shape]');if(output)await page.screenshot({path:path.join(output,`controls-${width}x${height}.png`)});await page.keyboard.press('Escape');
  await page.waitForSelector('[data-finish=sand]');await coverage(page);
  assert.equal(await page.$$eval('.finish-tile .pro-tag',es=>es.length),0);
  assert.deepEqual(await page.$$eval('.finish-shelf',es=>es.map(e=>e.dataset.shelf)),FINISH_SHELVES.map(s=>s.id));
  assert.equal(await page.$$eval('.look-fields select[data-setting-id=layout],.look-fields select[data-setting-id=labels],.look-fields select[data-setting-id=triggers],.look-fields select[data-setting-id=remote-hand]',es=>es.length),0);
  await bubble(page,'#stage-phone [data-help-id=layout]');if(output)await page.screenshot({path:path.join(output,`look-${width}x${height}.png`)});
  await page.keyboard.press('Escape');assert.equal(await page.$('.help-pop'),null);
 }
 await openLine(page,'[data-choice=layout] [data-value=full]');await page.focus('[data-choice=layout] [data-value=full]');await page.keyboard.press('ArrowRight');assert.equal(await page.$eval(':focus',e=>e.dataset.value),'stick');await page.keyboard.press('Enter');await pause(100);
 await bubble(page,'#stage-phone [data-help-id=layout]');await clickWhenReady(page,'#stage-phone [data-help-id=triggers]');assert.equal(await page.$$eval('.help-pop',es=>es.length),1);await page.click('.hero-strip');assert.equal(await page.$('.help-pop'),null);
 await clickWhenReady(page,'#settings-open');await coverage(page);await bubble(page,'[data-help-id=default-profile]');await page.keyboard.press('Escape');await clickWhenReady(page,'#settings-close');
 for(const [mode,id]of [['gamepad','arrows'],['trackpad','pointer'],['keyboard','typing'],['deck','browser']]){await c.api({action:'studio-select',playerId:p.id,mode,id});await page.waitForFunction(m=>document.querySelector('#stage-phone')?.dataset.mode===m,{},mode);await pause(160);await coverage(page);}
  // On the one page the Deck's shelf sits under its sticky picture; each click brings its control clear of it first.
 // Visit every part of the deck editor, including what appears only after a choice: a selected
 // key, text and website keys, several steps, the app grids and the Pro streaming shelf.
 await reachSettled(page,'.deck-hit[data-key=new]');await pause(160);await coverage(page);
 for(const shelf of ['suggested','sound','system','editing','apps','web','steam','streaming']){await reachSettled(page,'.deck-chip[data-shelf='+shelf+']');await pause(140);await coverage(page);}
 for(const entry of ['text','website','multi']){await reachSettled(page,'.deck-chip[data-shelf='+(entry==='multi'?'streaming':'suggested')+']');await reachSettled(page,'.deck-tile[data-entry='+entry+']');await pause(160);await coverage(page);await page.keyboard.press('Escape');await reachSettled(page,'.deck-hit[data-key=new]');}
 // The key's page closes first: the deck's own settings stand in the same place.
 await page.keyboard.press('Escape');await page.waitForFunction(()=>document.querySelector('.follow-change')?.checkVisibility());
 await reachSettled(page,'.follow-change');await pause(160);await coverage(page);await reachSettled(page,'.deck-apps .editor-done');
 await reachSettled(page,'.deck-page.add');await pause(160);await coverage(page);

});
