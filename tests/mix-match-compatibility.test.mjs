import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {replayLookSettings} from '../runtime/sdk/testing/compatibility/look-settings-replay.mjs';
import {mixSettings,exampleMix} from './support/mix-match-fixture.mjs';
import {studioBrowser,clickWhenReady} from './support/studio-browser.mjs';
import {until} from './support/desktop-review-fixture.mjs';
async function previous(t){const directory=await fs.mkdtemp(path.join(os.tmpdir(),'desktop-mix-compat-')),archive=path.join(directory,'old.tar');t.after(()=>fs.rm(directory,{recursive:true,force:true}));execFileSync('git',['archive','5760ec0','--output',archive],{cwd:new URL('../',import.meta.url)});execFileSync('tar',['-xf',archive,'-C',directory]);await fs.symlink(await fs.realpath(new URL('../node_modules',import.meta.url)),path.join(directory,'node_modules'));return directory;}
test('SDK settings replay: previous desktop accepts new rows without disrupting the phone',async t=>{
 const directory=await previous(t),{createCompanion}=await import(pathToFileURL(path.join(directory,'runtime/bridge.mjs'))),state=path.join(directory,'state');await fs.mkdir(state);
 const host=createCompanion({port:49790,host:'127.0.0.1',startHelper:false,asset:async()=>Buffer.from('fixture'),deckDirectory:state,readApps:async()=>[],readSteamLibrary:async()=>[]}),address=await host.listen();
 try{const token=new URLSearchParams(new URL(address.joinURL).hash.slice(1)).get('token'),result=await replayLookSettings({endpoint:'ws://127.0.0.1:'+address.port+'/ws',room:host.room,token,settings:mixSettings(exampleMix)});assert.deepEqual(result.errors,[]);assert(result.settingsSent);assert.equal(host.seats.get(result.playerId).settings.find(r=>r.id==='look-body').value,'slate');assert.equal(host.seats.get(result.playerId).input.buttons[0],1);}
 finally{await host.close();}
});
test('previous desktop studio ignores the new rows and sends only its existing finish choice',{timeout:45000},async t=>{
 // A previous desktop is its own bridge serving its own studio, both from 5760ec0 (the archive's fixture).
 const directory=await previous(t),{studioPage:previousStudio}=await import(pathToFileURL(path.join(directory,'tests/support/studio-browser.mjs'))),browser=await studioBrowser(t),c=await previousStudio(t,browser,1280,900),p=await c.phone();p.frame({type:'settings',settings:mixSettings(exampleMix)});p.frame({type:'status',pro:true,settingsKeys:mixSettings().map(r=>r.id)});await c.api({action:'first-minute-dismiss',playerId:p.id});await clickWhenReady(c.page,'[data-tab=look]');await c.page.waitForSelector('[data-finish=brick]');assert.equal(await c.page.$('.mix-panel'),null);assert.equal(await c.page.$$eval('[data-setting-id^="look-"]',es=>es.length),0);await c.page.$eval('[data-finish=brick]',e=>e.click());await until(()=>p.frames.some(f=>f.type==='settings'&&f.set?.finish==='brick'));assert(p.frames.filter(f=>f.type==='settings'&&f.set).every(f=>!Object.keys(f.set).some(id=>id.startsWith('look-'))));
});
