import {clickWhenReady,reach} from './support/studio-browser.mjs';
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createPresetStore} from '../runtime/presets.mjs';
import {createProfileStore} from '../runtime/profiles.mjs';
import {createDeckStore} from '../runtime/decks.mjs';
import {studioBrowser,studioPage} from './support/studio-browser.mjs';
import {until,pause} from './support/desktop-review-fixture.mjs';

test('all studio editors apply successive edits to the last successful save', {timeout:120000}, async t => {
  const browser=await studioBrowser(t);
  for(const editor of ['key map','key sticks','gamepad buttons','gamepad settings','gamepad sticks','deck keys','trackpad','keyboard','looks'])await t.test(editor,async()=>{
    let delay=false,started=false,unblock,writes=0;
    const write=async()=>{writes++;if(delay){delay=false;started=true;await new Promise(r=>unblock=r);}};
    const presets=createPresetStore({write}),profiles=createProfileStore({write}),decks=createDeckStore({write,platform:'darwin'});
    const c=await studioPage(t,browser,1280,900,{helperOptions:{presets,profiles,decks}}),page=c.page,p=await c.phone({name:'Editor phone'});
    c.app.helperMessage({type:'capabilities',os:'macOS',gamepadAvailable:true,gamepadEntitled:true});
    p.frame({type:'status',pro:true});
    // Keys, sticks, gamepad buttons and settings are all one table: the Controller ("gamepad").
    const mode=editor==='deck keys'?'deck':['trackpad','keyboard'].includes(editor)?editor:'gamepad',id=['key map','key sticks','looks'].includes(editor)?'arrows':{gamepad:'gamepad',deck:'browser',trackpad:'pointer',keyboard:'typing'}[mode];
    await c.api({action:'studio-select',playerId:p.id,mode,id});
    await page.waitForFunction(mode=>document.querySelector('#stage-phone').dataset.mode===mode,{},mode);
    const change=async(label,value)=>page.$eval('[aria-label="'+label+'"]',(e,v)=>{if(e.type==='checkbox')e.checked=v;else e.value=v;e.dispatchEvent(new Event('change',{bubbles:true}));},value);
    const record=async(control,key)=>{await reach(page,'[data-control="'+control+'"]');await reach(page,'.kind-tile[data-kind=key]');await page.waitForSelector('.key-target.listening');await page.keyboard.press(key);};
    let first,second,check;
    const saved=()=>mode==='gamepad'?presets.resolve(p.seat().profile):mode==='deck'?decks.get(p.seat().controller.deckId):profiles.get(p.seat().studioProfiles[mode]);
    if(editor==='key map'){first=()=>record('b0','KeyJ');second=()=>record('b1','KeyK');check=()=>assert.deepEqual(saved().buttons.slice(0,2),[{type:'key',code:'KeyJ'},{type:'key',code:'KeyK'}]);}
    const stickTo=async(control,mouse)=>{await reach(page,'[data-control="'+control+'"]');await reach(page,'.kind-tile[data-kind=mouse]');await reach(page,'.mouse-tile[data-mouse='+mouse+']');};
    if(editor==='key sticks'){first=()=>stickTo('b20','mouse');second=()=>stickTo('b21','scroll');check=()=>assert.deepEqual(saved().sticks.map(s=>s.mode),['mouse','scroll']);}
    // On the drawn gamepad: A presses Y, then B presses X.
    const padTo=async(control,button)=>{await reach(page,'[data-control="'+control+'"]');await reach(page,'.pad-picker .pad-target[data-pad="'+button+'"]');};
    if(editor==='gamepad buttons'){first=()=>padTo('b0',3);second=()=>padTo('b1',2);check=()=>assert.deepEqual(saved().buttons.slice(0,2),[{type:'pad',button:3},{type:'pad',button:2}]);}
    if(editor==='gamepad settings'){first=()=>reach(page,'[data-choice=shape] [data-value=wheel]');second=()=>reach(page,'.feel-choice[data-feel=firm]');check=()=>{assert.equal(saved().shape,'wheel');assert.equal(saved().triggerFeel,'firm');};}
    if(editor==='gamepad sticks'){await reach(page,'[data-control="b20"]');first=()=>change('Left stick · Dead zone','.23');second=()=>reach(page,'[aria-label="Left stick · Invert up / down"]');check=()=>{assert.equal(saved().sticks[0].deadzone,.23);assert.equal(saved().sticks[0].invertY,true);};}
    if(editor==='deck keys'){await page.waitForSelector('.deck-hit');await clickWhenReady(page,'[data-key="new"]');await page.waitForSelector('.key-name-field input');first=()=>change('Key name','New website');second=()=>clickWhenReady(page,'.icon-cap[aria-label="Picture: star"]');check=()=>{const k=saved().pages[0].keys.find(k=>k.id==='new');assert.equal(k.label,'New website');assert.equal(k.icon,'star');};}
    if(editor==='trackpad'){first=()=>change('Pointer speed','1.5');second=()=>change('Pointer speed','2');check=()=>assert.equal(saved().config.speed,2);}
    if(editor==='keyboard'){first=()=>change('Keyboard language','tr');second=()=>change('Keyboard language','de');check=()=>assert.equal(saved().config.language,'de');}
    if(editor==='looks'){
      p.frame({type:'settings',settings:[{id:'finish',title:'Finish',value:'classic',options:[['classic','Classic'],['graphite','Graphite']]},{id:'button-sound',title:'Button sounds',value:'click',options:[['click','Click'],['off','Off']]}]});
      await pause(60);await page.waitForSelector('[data-finish="graphite"]');
      // Pause the first HTTP save while the second choice is made. Settings are
      // partial updates but must still arrive in the order the owner made them.
      page.removeAllListeners('request');const received=[];
      page.on('request',r=>{if(r.url().endsWith('/api/action')&&r.postData()){
        const b=JSON.parse(r.postData());if(b.action==='phone-settings'){received.push(b.set);if(!started){started=true;let released=false;unblock=()=>{if(!released){released=true;return r.continue();}};return;}}
      }r.continue();});
      first=()=>clickWhenReady(page,'[data-finish="graphite"]');second=()=>change('Button sounds','off');
      check=()=>assert.deepEqual(received,[{finish:'graphite'},{'button-sound':'off'}]);
      t.after(()=>unblock?.());await first();await until(()=>started);await second();await pause(50);assert.equal(received.length,1,'the later choice waits for the first save');unblock();await until(()=>received.length===2);check();await page.close();await c.app.close();return;
    }
    const before=writes;delay=true;t.after(()=>unblock?.());await first();await until(()=>started);await second();await pause(30);unblock();await until(()=>writes>=before+2);await pause(120);check();
    await page.close();await c.app.close();
  });
});
