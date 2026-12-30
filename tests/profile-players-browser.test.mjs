// The profiles beside a phone say which phones use each of them and which can be given one. They follow
// the other phones while that page stays open, and typing in it is not disturbed.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {studioBrowser,studioPage,openLine} from './support/studio-browser.mjs';
import {ALLOWED_KEYS} from '../runtime/web/preset-model.mjs';

test('the profile tiles follow every phone while one phone’s page is open',{timeout:120000},async t=>{
 const c=await studioPage(t,await studioBrowser(t),1280,900),{page}=c;
 c.app.helperMessage({type:'capabilities',os:'macOS',gamepadEntitled:true,gamepadAvailable:true,gamepadBackend:'CoreHID',systemAvailable:true,systemEnabled:true,supportedKeys:ALLOWED_KEYS});
 const users=id=>page.$$eval('.cartridge-load[data-profile='+id+'] .player-tag',es=>es.map(e=>e.textContent)),given=()=>page.$$eval('.give-targets button',es=>es.map(e=>e.textContent));
 const waitFor=(id,want)=>page.waitForFunction((id,want)=>[...document.querySelectorAll('.cartridge-load[data-profile='+id+'] .player-tag')].map(e=>e.textContent).join()===want,{timeout:8000},id,want);
 const first=await c.phone({name:'Mira’s iPhone'});await page.waitForFunction(id=>document.getElementById('stage-phone')?.dataset.phone===id,{},first.id);
 await waitFor('gamepad','P1');assert(!(await given()).includes('Kai’s Pixel'));
 await openLine(page,'.profile-name input');const name=await page.$('.profile-name input');await name.focus();
 const second=await c.phone({name:'Kai’s Pixel'});await waitFor('gamepad','P1,P2');
 assert((await given()).includes('Kai’s Pixel'),'a phone that joined can be given the profile');
 assert.equal(await page.evaluate(()=>document.activeElement?.dataset.focusKey),'profile-name','the name field keeps the keyboard');
 // The list holds the profiles of the kind that is chosen above it, so the second phone gets another gamepad one.
 const own=await c.api({action:'studio-copy',playerId:second.id,mode:'gamepad',id:'gamepad',name:'Kai'});assert.equal(own.status,200);
 await waitFor(own.id,'P2');assert.deepEqual(await users('gamepad'),['P1']);
 second.ws.close();await waitFor(own.id,'');assert.equal(await page.$eval('#stage-phone',e=>e.dataset.phone),first.id,'the open page stays');
});
