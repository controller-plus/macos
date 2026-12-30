import './support/reserved-ports.mjs';
// The phone's page: the renamed headings, and Forget on a synthetic read-only state folder.
// Headless Chrome against a temporary fixture app; no real phone, pairing or system input.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {studioBrowser, studioPage, clickWhenReady} from './support/studio-browser.mjs';
import {root, pause} from './support/desktop-review-fixture.mjs';

const out=process.env.PAIRING_DURABLE_QA_DIR||path.join(root,'pairing-durable');
test('Forget that cannot be saved shows why, and Try again finishes it', {timeout:120000}, async t=>{
  await fs.mkdir(path.join(root,'tmp'),{recursive:true});await fs.mkdir(out,{recursive:true});
  const folder=await fs.mkdtemp(path.join(root,'tmp','pairings-'));
  const browser=await studioBrowser(t);
  // Cleanups run last-in first: the app closes and finishes its last write, then the folder goes.
  browser.__studioCleanups.push(async()=>{await fs.chmod(folder,0o700);await fs.rm(folder,{recursive:true,force:true});});
  const c=await studioPage(t,browser,1280,900,{pairingDirectory:folder}),page=c.page;
  const shot=async name=>{await page.evaluate(()=>document.fonts.ready);await pause(100);await page.screenshot({path:path.join(out,name+'.png')});};

  const p=await c.phone({name:'Test phone',remember:'durable-browser-1'});
  assert.ok(p.welcome.pairing?.id,'remembered');
  await page.waitForFunction(()=>document.querySelector('.lcdbar')?.textContent==='PRESS ANY BUTTON ON YOUR PHONE');
  p.input([0]);p.input([]);
  await page.waitForSelector('.play-open');
  assert.equal(await page.$eval('.play-open',e=>e.textContent),'Test with a race');
  assert.equal(await page.$eval('.page-what .page-label',e=>e.textContent),'Phone controls');
  assert.equal(await page.$eval('.mode-bar',e=>e.getAttribute('aria-label')),'Phone controls');
  assert.equal(await page.$eval('.input-mode-label',e=>e.textContent),'In games this phone is');
  assert.ok(await page.$$eval('.mode-bar [role=radio]',e=>e.length)>=4,'the mode choice is still on the page');
  await shot('connected');

  // The phone leaves; the owner forgets it while the state folder is read-only.
  p.ws.terminate();
  await page.waitForSelector('[data-phone^="remembered:"]');
  await clickWhenReady(page,'[data-phone^="remembered:"]');
  await fs.chmod(folder,0o500);
  await page.waitForFunction(()=>[...document.querySelectorAll('.stage-head button')].some(b=>b.textContent==='Forget'));
  await page.evaluate(()=>[...document.querySelectorAll('.stage-head button')].find(b=>b.textContent==='Forget').click());
  await page.waitForSelector('#pairings-problem:not([hidden])');
  const notice=await page.$eval('#pairings-problem-text',e=>e.textContent),error=await page.$eval('#error',e=>e.textContent);
  assert.match(notice,/^Remembered phones are not saved\. .*permissions, then press Try again\.$/);
  assert.equal(error,'Not forgotten for good: this phone could connect again after Controller+ restarts.');
  const box=await page.$eval('#pairings-problem',e=>{const r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,right:r.right,width:innerWidth,height:innerHeight};});
  assert.ok(box.top>=0&&box.bottom<=box.height&&box.right<=box.width,'the notice is in the window');
  await shot('forget-not-saved');
  const saved=JSON.parse(await fs.readFile(path.join(folder,'pairings.json'),'utf8'));
  assert.equal(saved.phones.length,1,'the file still lists the phone');

  await fs.chmod(folder,0o700);
  await page.click('#pairings-retry');
  await page.waitForSelector('#pairings-problem[hidden]');
  assert.equal(JSON.parse(await fs.readFile(path.join(folder,'pairings.json'),'utf8')).phones.length,0,'forgotten on disk');
  await shot('forget-saved');
});
