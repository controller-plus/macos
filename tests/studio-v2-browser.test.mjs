import {reach,closeBrowser} from './support/studio-browser.mjs';
// A phone's page scrolls under its picture: every target is scrolled to before it is clicked.
const clickWhenReady=reach;
import {labelAudit} from './support/label-audit.mjs';
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {setup,pause,until,root} from './support/desktop-review-fixture.mjs';
import {deckSurface} from '../runtime/web/deck-surface.mjs';
const require=createRequire(import.meta.url),puppeteer=(()=>{try{return require('puppeteer-core');}catch{return require('/opt/homebrew/lib/node_modules/puppeteer-core');}})();
const out=process.env.STUDIO_QA_DIR||path.join(root,'studio');
const sizes=(process.env.STUDIO_QA_SIZES||'1280x900,1440x900,900x640').split(',').map(s=>s.split('x').map(Number));
export const settings=[
 {id:'mode',title:'Mode',value:'gamepad',options:[['gamepad','Gamepad'],['wheel','Wheel'],['flight','Flight'],['remote','Motion remote']]},
 {id:'finish',title:'Finish',value:'classic',options:['classic','graphite','snow','brick','neon','crystal','indigo','gold','aurora'].map(v=>[v,v[0].toUpperCase()+v.slice(1)])},
 {id:'layout',title:'Layout',value:'full',options:[['full','Full'],['classic','Classic'],['stick','Stick'],['two','Two buttons']]},
 {id:'effects',title:'Effects',value:'off',options:[['off','Off'],['on','On']]},
 {id:'pixel-fx',title:'Pixel effects',value:'off',options:[['off','Off'],['sparks','Sparks'],['stars','Stars']]},
 {id:'button-sound',title:'Button sounds',value:'click',options:[['off','Off'],['click','Click'],['retro','Retro'],['arcade','Arcade']]},
 {id:'lcd-color',title:'LCD colour',type:'color',value:'#b9c98a'},
];
test('studio: live controllers, cartridges, direct editing, Look and responsive platform fixtures',{timeout:600000},async t=>{
 const memory=execFileSync('/usr/bin/memory_pressure',[],{encoding:'utf8'}).trim().split('\n').at(-1);console.log(memory);if(Number(memory.match(/(\d+)%/)?.[1])<25)throw Error('Wait for at least 25% free memory before starting Chrome.');
 await fs.mkdir(out,{recursive:true});const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,pipe:true,userDataDir:await fs.mkdtemp(path.join(root,'tmp','studio-chrome-')),args:['--enable-automation','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--disable-gpu','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});t.after(()=>closeBrowser(browser));
 const c=await setup(t,{ask:false,assets:true}),page=await browser.newPage(),errors=[],shots=[],audits=[];
 page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR',e.stack);});
 await page.setRequestInterception(true);page.on('request',r=>{const u=new URL(r.url());return u.origin===c.base||['data:','blob:'].includes(u.protocol)?r.continue():r.abort();});
 // The picture stays in the window while the page scrolls. Below 1100 points wide the profiles sit
 // under the page, and scrolling down to them takes the picture away with the page, as intended.
 async function shot(name){if(process.env.STUDIO_QA_ONLY&&!name.includes(process.env.STUDIO_QA_ONLY))return;await page.evaluate(()=>document.fonts.ready);await pause(180);const file=page.viewport().width+'x'+page.viewport().height+'-'+name+'.png';await page.screenshot({path:path.join(out,file)});shots.push(file);const issues=await page.evaluate(()=>{const issues=[];if(document.documentElement.scrollWidth>innerWidth)issues.push('horizontal window overflow');for(const s of ['.hero','.mode-bar','.stage-head','.profile-side','.inspector']){const e=document.querySelector(s);if(!e)continue;const b=e.getBoundingClientRect();if(b.right>innerWidth+1||b.left<0||s==='.hero'&&innerWidth>=1100&&(b.bottom>innerHeight+1||b.top<0))issues.push(s+' outside window');}return issues;});issues.push(...await page.evaluate(labelAudit));audits.push({file,issues});}
 const caps=os=>c.app.helperMessage({type:'capabilities',os,gamepadEntitled:true,gamepadAvailable:true,gamepadBackend:os==='macOS'?'CoreHID':os==='Windows'?'ViGEmBus':'uinput',vigemBus:'ready',systemAvailable:true});
 await page.setViewport({width:1280,height:900});await page.goto(c.address.ownerURL.replace('localhost','127.0.0.1'),{waitUntil:'networkidle0'});
 for(const [width,height]of sizes){await page.setViewport({width,height});for(const [os,label]of [['macOS','mac'],['Windows','windows'],['Linux','linux']]){caps(os);await shot(label+'-first-open');}}
 await page.setViewport({width:1280,height:900});
 const p=await c.phone({name:'Kaan’s iPhone',remember:'studio-kaan',features:['surface-quick','surface-keyboard-live']});p.frame({type:'settings',settings});p.frame({type:'status',pro:false,settingsKeys:settings.map(s=>s.id)});caps('macOS');await page.waitForSelector('.controller-art');
 const q=await c.phone({name:'Mia’s Pixel',remember:'studio-mia'});q.frame({type:'status',pro:true});const away=await c.phone({name:'Leo’s iPhone',remember:'studio-leo'});await c.api({action:'studio-select',playerId:away.id,mode:'trackpad',id:'pointer'});away.ws.terminate();await until(()=>!away.seat().ws);
 await clickWhenReady(page,'[data-phone="'+p.id+'"]');await shot('mac-pad');
 if(process.env.STUDIO_SMOKE==='1'){await c.api({action:'studio-select',playerId:p.id,mode:'keys',id:'arrows'});await pause(300);await shot('mac-keys');await c.api({action:'studio-select',playerId:p.id,mode:'deck',id:'browser'});await pause(300);await shot('mac-deck');await fs.writeFile(path.join(out,'smoke.json'),JSON.stringify({errors,audits},null,2));assert.deepEqual(errors,[]);return;}
 // Keys are a profile of the one Controller kind ("gamepad"): Arrows and Space.
 async function mode(m,id){const kind=m==='keys'?'gamepad':m;assert.equal((await c.api({action:'studio-select',playerId:p.id,mode:kind,id})).status,200);await page.waitForFunction((m,id)=>document.querySelector('#stage-phone').dataset.mode===m&&document.querySelector('.cartridge.in [data-profile]')?.dataset.profile===id,{},kind,id);await pause(150);}
 for(const [width,height]of sizes){
  await page.setViewport({width,height});await page.reload({waitUntil:'networkidle0'});p.frame({type:'status',pro:true});await pause(80);
  for(const [os,label]of [['macOS','mac'],['Windows','windows'],['Linux','linux']]){
   caps(os);await pause(100);let dimensions=[];
   for(const [m,id]of [['gamepad','gamepad'],['keys','arrows'],['trackpad','pointer'],['keyboard','typing'],['deck','browser']]){await mode(m,id);await shot(label+'-'+m);dimensions.push(await page.$eval('.hero',e=>{const b=e.getBoundingClientRect();return [b.width,b.height];}));}
   // The four controller modes share one picture size; a deck's picture is taller by design (its keys
   // stay readable), the same width, and the page's picture height says so (deck.css).
   const shared=dimensions.slice(0,4),deckSize=dimensions[4];
   assert(shared.every(d=>d.every((n,i)=>Math.abs(n-shared[0][i])<1)),label+' mode panels stay the same size: '+JSON.stringify(dimensions));
   assert(Math.abs(deckSize[0]-shared[0][0])<1&&deckSize[1]>=shared[0][1],label+' the deck picture is as wide and at least as tall: '+JSON.stringify(dimensions));
   assert.equal(await page.$eval('#stage-phone',e=>getComputedStyle(e).getPropertyValue('--picture-h').trim()!==''),true);
  }
  caps('macOS');await mode('gamepad','gamepad');
  for(const type of ['playstation','nintendo','xbox']){await clickWhenReady(page,'.type-tile[data-type="'+type+'"]');await page.waitForFunction(t=>document.querySelector('.type-tile[data-type="'+t+'"]')?.getAttribute('aria-checked')==='true',{},type);await shot('mac-type-'+type);}
  await clickWhenReady(page,'[data-control="b0"]');await shot('mac-pad-remap');await clickWhenReady(page,'.pad-picker .pad-target[data-pad="3"]');await pause(100);
  await mode('keys','arrows');await clickWhenReady(page,'[data-control="b0"]');await clickWhenReady(page,'.kind-tile[data-kind=key]');await page.waitForSelector('.key-target.listening');await shot('mac-change-key');await page.keyboard.press('Backspace');await pause(150);assert.match(await page.$eval('.inspect-title',e=>e.innerText),/Bksp|Backspace/);
  p.input([0]);await pause(80);assert(await page.$eval('[data-control="b0"]',e=>e.classList.contains('live')));await shot('mac-live-key');p.input([]);
  await shot('mac-profile-tools');
  await clickWhenReady(page,'[data-give="'+q.id+'"]');await pause(120);await shot('mac-give-profile');
  const shared=await page.$eval('.cartridge.in b',e=>e.textContent);assert(shared.startsWith('My'));
  await clickWhenReady(page,'[data-control="b1"]');await clickWhenReady(page,'.kind-tile[data-kind=key]');await page.waitForSelector('.key-target.listening');await page.keyboard.press('KeyJ');await page.waitForSelector('.shared-edit-notice');await shot('mac-shared-profile');await clickWhenReady(page,'.shared-edit-notice .primary');await pause(160);
  // The deck: nothing selected, so a key picked from the shelf (or recorded by pressing it) is added.
  await mode('deck','browser');await shot('mac-deck-add');await clickWhenReady(page,'.deck-tile[data-entry="record"]');await page.keyboard.down('Meta');await page.keyboard.press('KeyY');await page.keyboard.up('Meta');await page.waitForSelector('.deck-hit[aria-label^="⌘Y"]');await pause(160);await shot('mac-deck-shortcut');
  await clickWhenReady(page,'.deck-tile[data-entry="text"]');await page.waitForSelector('[aria-label="Text to type"]');const typedKey=await page.$eval('.deck-hit.selected',e=>e.dataset.key);await page.type('[aria-label="Text to type"]','Hello');await until(async()=>{const state=await(await fetch(c.base+'/api/status',{headers:{Authorization:'Bearer '+c.app.ownerToken}})).json(),id=state.room.players.find(x=>x.id===p.id).studioProfileId;return state.decks.find(d=>d.id===id)?.pages.some(p=>p.keys.some(k=>k.id===typedKey&&k.action.type==='text'&&k.action.text==='Hello'));});await page.waitForFunction(()=>{const e=document.querySelector('[aria-label="Text to type"]');return document.activeElement===e&&e.selectionStart===5;});await shot('mac-deck-text');
  p.frame({type:'status',pro:false});await pause(100);await page.keyboard.press('Escape');await clickWhenReady(page,'.deck-chip[data-shelf="streaming"]');await clickWhenReady(page,'.deck-tile[data-entry="obs-live"]');await shot('mac-deck-pro');
  p.frame({type:'status',pro:true,settingsKeys:settings.map(s=>s.id)});await pause(100);await clickWhenReady(page,'.deck-chip[data-shelf="streaming"]');await shot('mac-deck-pro-unlocked');
  await mode('gamepad','gamepad');await clickWhenReady(page,'.shelf-chip[data-shelf=throwback]');await clickWhenReady(page,'[data-finish="indigo"]');await pause(120);await shot('mac-look-pro');
  p.frame({type:'status',pro:false,settingsKeys:settings.map(s=>s.id)});await pause(100);await clickWhenReady(page,'.shelf-chip[data-shelf=alive]');await clickWhenReady(page,'[data-finish="neon"]');await shot('mac-look-preview');
  if(width===1280){await page.waitForFunction(()=>document.querySelector('[data-finish="classic"]')?.getAttribute('aria-checked')==='true');assert.match(await page.$eval('.pro-offer',e=>e.innerText),/Get Pro in the phone app/);}
  for(const [m,id]of [['deck','browser'],['trackpad','pointer'],['keyboard','typing']]){await mode(m,id);await clickWhenReady(page,'.shelf-chip[data-shelf=alive]');await clickWhenReady(page,'[data-finish="neon"]');await shot('mac-look-'+m);}
  
  await clickWhenReady(page,'[data-phone^="remembered:"]');await shot('mac-remembered');await clickWhenReady(page,'[data-phone="'+p.id+'"]');
  await clickWhenReady(page,'#settings-open');await shot('mac-settings');await clickWhenReady(page,'#settings-close');
  c.app.helperMessage({type:'capabilities',os:'macOS',gamepadAvailable:false,gamepadEntitled:false});await pause(100);await shot('mac-unavailable');caps('macOS');
  await c.api({action:'ask-new-phones',enabled:true});const waiting=await c.phone({name:'Alex’s phone'});await page.waitForSelector('#join-dialog[open]');await shot('mac-wants-to-join');await clickWhenReady(page,'#join-remove');waiting.ws.terminate();await c.api({action:'ask-new-phones',enabled:false});
 }
 // The same editor states on Windows/Linux capability fixtures. These are UI
 // checks; their native helpers are not executed on this Mac.
 for(const [width,height]of sizes)for(const [os,label]of [['Windows','windows'],['Linux','linux']]){
  await page.setViewport({width,height});await page.reload({waitUntil:'networkidle0'});caps(os);p.frame({type:'status',pro:true});await pause(80);
  await mode('gamepad','gamepad');for(const type of ['xbox','playstation','nintendo']){await clickWhenReady(page,'.type-tile[data-type="'+type+'"]');await page.waitForFunction(t=>document.querySelector('.type-tile[data-type="'+t+'"]')?.getAttribute('aria-checked')==='true',{},type);await shot(label+'-type-'+type);}
  await clickWhenReady(page,'[data-control="b0"]');await shot(label+'-pad-remap');
  await mode('keys','arrows');await clickWhenReady(page,'[data-control="b0"]');await clickWhenReady(page,'.kind-tile[data-kind=key]');await page.waitForSelector('.key-target.listening');await shot(label+'-change-key');await page.keyboard.press('Escape');
  await shot(label+'-profile-tools');await clickWhenReady(page,'[data-give="'+q.id+'"]');await pause(80);await shot(label+'-give-profile');
  await mode('deck','browser');await shot(label+'-deck-add');p.frame({type:'status',pro:false});await pause(80);await clickWhenReady(page,'.deck-chip[data-shelf="streaming"]');await clickWhenReady(page,'.deck-tile[data-entry="obs-live"]');await shot(label+'-deck-pro');
  p.frame({type:'status',pro:true});await pause(80);await clickWhenReady(page,'.deck-chip[data-shelf="streaming"]');await shot(label+'-deck-pro-unlocked');
  await mode('gamepad','gamepad');await clickWhenReady(page,'.shelf-chip[data-shelf=throwback]');await clickWhenReady(page,'[data-finish="indigo"]');await shot(label+'-look-pro');p.frame({type:'status',pro:false});await pause(80);await clickWhenReady(page,'.shelf-chip[data-shelf=alive]');await clickWhenReady(page,'[data-finish="neon"]');await shot(label+'-look-preview');for(const [m,id]of [['deck','browser'],['trackpad','pointer'],['keyboard','typing']]){await mode(m,id);await clickWhenReady(page,'.shelf-chip[data-shelf=alive]');await clickWhenReady(page,'[data-finish="neon"]');await shot(label+'-look-'+m);}
  await clickWhenReady(page,'[data-phone^="remembered:"]');await shot(label+'-remembered');await clickWhenReady(page,'[data-phone="'+p.id+'"]');await clickWhenReady(page,'#settings-open');await shot(label+'-settings');await clickWhenReady(page,'#settings-close');
  c.app.helperMessage({type:'capabilities',os,gamepadAvailable:false,gamepadEntitled:false,...(os==='Windows'?{vigemBus:'missing'}:{})});await shot(label+'-unavailable');caps(os);
  await c.api({action:'ask-new-phones',enabled:true});const waiting=await c.phone({name:'Alex’s phone'});await page.waitForSelector('#join-dialog[open]');await shot(label+'-wants-to-join');await clickWhenReady(page,'#join-remove');waiting.ws.terminate();await c.api({action:'ask-new-phones',enabled:false});
 }
 // Matching-size comparisons alongside the lead's originals, when requested.
 if(process.env.STUDIO_COMPARE_DIR){await fs.mkdir(process.env.STUDIO_COMPARE_DIR,{recursive:true});await page.setViewport({width:1320,height:880});await page.reload({waitUntil:'networkidle0'});caps('macOS');for(const [view,m,id]of [['keys','keys','arrows'],['deck','deck','browser'],['pad','gamepad','gamepad']]){await mode(m,id);await shot('mac-compare-'+view);await fs.copyFile(path.join(out,'1320x880-mac-compare-'+view+'.png'),path.join(process.env.STUDIO_COMPARE_DIR,view+'-studio-1320.png'));}}
 // Exercise the unmodified browser controller, including its phone rotation logic.
 // Fixture view frames replace only what this test browser receives; no SDK files change.
 const phone=await browser.newPage(),phoneDecks=(await(await fetch(c.base+'/api/decks',{headers:{Authorization:'Bearer '+c.app.ownerToken}})).json()).decks;
 await phone.setRequestInterception(true);phone.on('request',r=>{const u=new URL(r.url());return u.origin===c.base||['data:','blob:'].includes(u.protocol)?r.continue():r.abort();});
 await phone.evaluateOnNewDocument(view=>{
  try{localStorage.setItem('tap-player-name','Phone QA');}catch{}window.__deckFixture=view;
  const Original=window.WebSocket;window.WebSocket=class extends Original{constructor(...args){super(...args);window.__phoneSocket=this;}addEventListener(type,listener,options){if(type!=='message')return super.addEventListener(type,listener,options);return super.addEventListener(type,e=>{let f;try{f=JSON.parse(e.data);}catch{}return listener.call(this,f?.type==='view'?new MessageEvent('message',{data:JSON.stringify({...f,view:window.__deckFixture})}):e);},options);}};
 },{...deckSurface(phoneDecks.find(d=>d.id==='browser')),desktop:true});
 const live=(await(await fetch(c.base+'/api/status',{headers:{Authorization:'Bearer '+c.app.ownerToken}})).json()).joinURL;
 const phoneURL=new URL(live);phoneURL.hostname='127.0.0.1';
 await phone.setViewport({width:844,height:390,isMobile:true,hasTouch:true,deviceScaleFactor:1});await phone.goto(phoneURL.href,{waitUntil:'networkidle0'});
 await phone.waitForFunction(()=>document.querySelector('#drawn')&&!document.querySelector('#drawn').hidden);
 for(const [width,height]of [[844,390],[390,844]]){await phone.setViewport({width,height,isMobile:true,hasTouch:true,deviceScaleFactor:1});for(const id of ['browser','media','meetings','desktop']){const view={...deckSurface(phoneDecks.find(d=>d.id===id)),desktop:true};await phone.evaluate(view=>{window.__deckFixture=view;window.__phoneSocket.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({v:1,type:'view',view})}));},view);await pause(250);const file='phone-'+width+'x'+height+'-'+id+'.png';await phone.screenshot({path:path.join(out,file)});shots.push(file);}}
 const gallery=await browser.newPage();
 async function contact(files,name){const cells=await Promise.all(files.map(async file=>'<figure><figcaption>'+file+'</figcaption><img src="data:image/png;base64,'+(await fs.readFile(path.join(out,file))).toString('base64')+'"></figure>'));const columns=3,rows=Math.ceil(files.length/columns);await gallery.setViewport({width:1320,height:rows*330+70});await gallery.setContent('<!doctype html><style>*{box-sizing:border-box}body{margin:0;padding:20px;background:#0a0912;color:#f4f1ff;font:12px system-ui}h1{font-size:20px;margin:0 0 16px}main{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}figure{margin:0;min-width:0}figcaption{height:25px;color:#a39dbd}img{width:100%;height:285px;object-fit:contain;object-position:top;background:#15121f;border:1px solid #ffffff20;border-radius:8px}</style><h1>Controller+ studio</h1><main>'+cells.join('')+'</main>');await gallery.screenshot({path:path.join(out,name)});}
 await contact(sizes.map(size=>size.join('x')).flatMap(size=>['keys','deck','gamepad'].map(mode=>size+'-mac-'+mode+'.png')),'contact-sheet.png');
 for(let i=0;i<shots.length;i+=18)await contact(shots.slice(i,i+18),'contact-'+String(i/18+1).padStart(2,'0')+'.png');
 await fs.writeFile(path.join(out,'index.html'),'<!doctype html><meta charset="utf-8"><title>Controller+ studio pictures</title><style>body{background:#0a0912;color:#eee;font:14px system-ui}main{display:grid;grid-template-columns:repeat(3,1fr);gap:20px}img{width:100%}a{color:#aabfff}figure{margin:0}</style><h1>Studio pictures</h1><main>'+shots.map(file=>'<figure><a href="'+file+'"><img loading="lazy" src="'+file+'">'+file+'</a></figure>').join('')+'</main>');
 await fs.writeFile(path.join(out,'results.json'),JSON.stringify({shots,errors,audits},null,2));assert.deepEqual(errors,[]);assert.deepEqual(audits.filter(a=>a.issues.length),[]);
});
