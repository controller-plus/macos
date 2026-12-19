// The same input problem drives the status lamp and the selected phone's inspector.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {studioBrowser,studioPage} from './support/studio-browser.mjs';
import {pause} from './support/desktop-review-fixture.mjs';
test('one truthful status for permissions, a waiting phone and a disconnected guest',{timeout:90000},async t=>{
 const browser=await studioBrowser(t),c=await studioPage(t,browser),p=await c.phone();await c.page.waitForSelector('.controller-art');
 for(const enabled of [false,true,false]){c.app.helperMessage({type:'system-permission',enabled});await pause(100);assert.equal(await c.page.$eval('#lamp',e=>e.classList.contains('ready')),enabled);if(!enabled)assert.match(await c.page.$eval('#backend-name',e=>e.textContent),/macOS/);}
 c.app.helperMessage({type:'system-permission',enabled:true});p.ws.terminate();await c.page.waitForFunction(()=>document.querySelector('#backend-name').textContent.includes('Reconnect'));assert.equal(await c.page.$eval('#lamp',e=>e.classList.contains('ready')),false);
 await c.api({action:'ask-new-phones',enabled:true});await c.phone({name:'Mia'});await c.page.waitForSelector('#join-dialog[open]');assert.equal(await c.page.$eval('#join-title',e=>e.textContent),'Mia wants to join');await c.page.keyboard.press('Enter');assert.equal([...c.app.seats.values()].find(p=>p.name==='Mia').approved,false);
});
