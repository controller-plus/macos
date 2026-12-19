// Invoked through: node evidence/run-screen.mjs --edges
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {start as baseStart,root} from './screen-review.mjs';
import {createPresetStore} from '../../../runtime/presets.mjs';
import {until,pause} from '../desktop-review-fixture.mjs';
// A click finds its control when it is pressed: a redraw between finding and pressing (page.click)
// would press a control that is gone.
import {clickWhenSettled,clickWhenReady} from '../studio-browser.mjs';
let hold=false,started=false,unblock,writes=0;
// The deck's app grid needs one app to follow (the computer's apps are a fixture here).
export async function start(){const presets=createPresetStore({write:async()=>{writes++;if(hold){hold=false;started=true;await new Promise(r=>unblock=r);}}});const c=await baseStart({helperOverrides:{presets,readApps:async()=>[{id:'meeting',name:'Meeting',value:'com.example.meeting',icon:''}]},report:'screen-edge-results.json'});return {...c,presets};}
export async function walk(page,browser,c,goto){
 page.setDefaultTimeout(7000);await page.setRequestInterception(true);page.on('request',r=>{const u=new URL(r.url());return u.origin===c.base||['data:','blob:'].includes(u.protocol)?r.continue():r.abort();});page.on('pageerror',e=>c.results.errors.push(e.message));
 await goto(c.address.ownerURL.replace('localhost','127.0.0.1'),{waitUntil:'networkidle0'});await c.api({action:'ask-new-phones',enabled:false});const p=await c.phone({version:'1.11.0',features:['surface-quick','surface-keyboard-live']});
 await c.api({action:'studio-select',playerId:p.id,mode:'gamepad',id:'arrows'});await page.waitForSelector('[data-control="b0"]');
 // A key is recorded through the editor's Key tile, which listens at once.
 const record=async(control,key)=>{await clickWhenReady(page,'[data-control="'+control+'"]');await page.waitForSelector('.kind-tile[data-kind=key]');await page.$eval('.kind-tile[data-kind=key]',e=>e.scrollIntoView({block:'center'}));await clickWhenReady(page,'.kind-tile[data-kind=key]');await page.waitForSelector('.key-target.listening');await page.keyboard.press(key);};
 const initial=c.presets.get('arrows');hold=true;const beforeWrites=writes;
 await record('b0','KeyJ');await until(()=>started,'first disk save blocked');
 await record('b1','KeyK');await pause(40);unblock();await until(()=>writes>=beforeWrites+2,'both queued writes');await pause(150);
 const actual=c.presets.resolve(p.seat().profile),expected=[{type:'key',code:'KeyJ'},{type:'key',code:'KeyK'}];
 const mark=c.wire.length;p.input([0]);await until(()=>c.wire.slice(mark).some(f=>f.action==='key'&&f.down));p.input([]);
 const result={name:'two key edits while first disk save is pending',initial:initial.buttons.slice(0,2),expected,actual:actual.buttons.slice(0,2),output:c.wire.slice(mark),pass:JSON.stringify(actual.buttons.slice(0,2))===JSON.stringify(expected)};
 c.results.checks.push(result);console.log(JSON.stringify(result));await page.screenshot({path:path.join(root,'screens','1024x700-lost-first-edit.png')});
 // Existing deck pages remain usable but page-management controls must still be reachable.
 p.frame({type:'status',pro:true});
 // Wait until the studio knows the phone is Pro: before that, adding a page rightly offers Pro instead.
 await until(async()=>{const r=await(await fetch(c.base+'/api/status',{headers:{Authorization:'Bearer '+c.app.ownerToken}})).json();return r.room.players.find(q=>q.id===p.id)?.pro===true;});await c.api({action:'studio-select',playerId:p.id,mode:'deck',id:'browser'});await page.waitForSelector('.deck-pages');// The chooser opens behind the picture and slides up under it; clicks wait until it is uncovered.
 await clickWhenReady(page,'.deck-page.add');await clickWhenSettled(page,'.deck-app.blank');await page.waitForFunction(()=>document.querySelectorAll('.deck-page:not(.add)').length===2);await pause(150);await clickWhenReady(page,'.deck-page:not(.add):nth-child(2)');await pause(150);
 const labels=await page.$$eval('#stage-phone button,#stage-phone input,#stage-phone select',es=>es.map(e=>e.getAttribute('aria-label')||e.textContent||e.value));c.results.checks.push({name:'new page management controls',labels,hasRename:labels.some(x=>/page name|rename page/i.test(x)),hasDelete:labels.some(x=>/delete page|remove page/i.test(x))});await page.screenshot({path:path.join(root,'screens','1024x700-new-page-controls.png')});
 const savedDeck=async()=>{const r=await(await fetch(c.base+'/api/status',{headers:{Authorization:'Bearer '+c.app.ownerToken}})).json();return r.decks.find(d=>d.id===r.room.players.find(q=>q.id===p.id).studioProfileId);};
 await page.$eval('[aria-label="Page name"]',e=>{e.value='Meeting tools';e.dispatchEvent(new Event('change',{bubbles:true}));});await until(async()=>(await savedDeck()).pages[1].name==='Meeting tools');
 // A page follows an app picked from the computer's apps (no identifiers are typed).
 await clickWhenReady(page,'.follow-change');await clickWhenSettled(page,'.deck-app[data-app="com.example.meeting"]');await until(async()=>(await savedDeck()).pages[1].followApp?.mac==='com.example.meeting');await clickWhenReady(page,'.deck-apps .editor-done');
 await clickWhenReady(page,'.deck-page.add');await clickWhenSettled(page,'.deck-app.blank');await until(async()=>(await savedDeck()).pages.length===3);await pause(60);await page.$$eval('.deck-page:not(.add)',es=>es[2].click());const third=(await savedDeck()).pages[2].id;await until(()=>p.seat().deckPage===third);
 await clickWhenReady(page,'.page-remove');await until(async()=>(await savedDeck()).pages.length===2);await until(async()=>p.seat().deckPage===(await savedDeck()).pages[1].id);
 c.results.checks.push({name:'rename, app-follow and remove a page through the mounted editor',pass:true});
 await page.screenshot({path:path.join(root,'screens','1024x700-page-settings.png')});
 await page.$$eval('.deck-page:not(.add)',es=>es[0].click());await page.waitForSelector('.deck-hit:not(.add-slot)');
 const drag=await page.evaluate(()=>{const target=document.querySelector('.deck-hit:not(.add-slot)');if(!target)return null;const dt=new DataTransfer();let customImage=false;const old=dt.setDragImage.bind(dt);dt.setDragImage=(...args)=>{customImage=true;return old(...args);};const event=new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:dt});target.dispatchEvent(event);return {draggable:target.draggable,prevented:event.defaultPrevented,customImage};});c.results.checks.push({name:'deck drag image',...drag});
 const status=async()=>(await(await fetch(c.base+'/api/status',{headers:{Authorization:'Bearer '+c.app.ownerToken}})).json());
 let s=await status(),id=s.room.players.find(x=>x.id===p.id).studioProfileId,deck=s.decks.find(d=>d.id===id);
 while(deck.pages[0].keys.length<deck.rows*deck.columns){const n=deck.pages[0].keys.length;deck.pages[0].keys.push({id:'fill-'+n,label:'Key '+n,action:{type:'hotkey',keys:['Space']}});}
 assert.equal((await c.api({action:'studio-edit',playerId:p.id,mode:'deck',id,deck})).status,200);await pause(100);await page.$$eval('.deck-page:not(.add)',es=>es[0].click());
 const falseSlots=await page.$$eval('.add-slot',es=>es.map(e=>({label:e.getAttribute('aria-label'),left:e.style.left,width:e.style.width})));
 if(falseSlots.length){await clickWhenReady(page,'.add-slot');await clickWhenReady(page,'[data-kind="text"]');await page.waitForSelector('[aria-label="Text to type"]');await page.type('[aria-label="Text to type"]','Invisible button');await pause(450);}
 s=await status();deck=s.decks.find(d=>d.id===id);const hidden=deck.pages[0].keys.find(k=>k.action.type==='text'&&k.action.text==='Invisible button');
 const phoneView=c.app.view(p.seat()),visible=JSON.stringify(phoneView).includes(hidden?.id||'definitely-missing');
 c.results.checks.push({name:'full page navigation is misrendered as Add slots',capacity:deck.rows*deck.columns,falseSlots,savedButtons:deck.pages[0].keys.length,addedKey:hidden?.id,visibleOnPhone:visible});
 await page.screenshot({path:path.join(root,'screens','1024x700-invisible-deck-button.png')});
 for(const check of c.results.checks){if(check.hasRename!==undefined)check.pass=check.hasRename&&check.hasDelete;if(check.falseSlots)check.pass=check.falseSlots.length===0&&check.savedButtons<=check.capacity;}
 await fs.writeFile(path.join(root,'screen-edge-results.json'),JSON.stringify(c.results,null,2));await page.bringToFront();return null;
}
