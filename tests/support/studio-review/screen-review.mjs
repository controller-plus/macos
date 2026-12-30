import {labelAudit} from '../label-audit.mjs';
import {openLine} from '../studio-browser.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
await import('../reserved-ports.mjs');
const {setup,until,pause}=await import('../desktop-review-fixture.mjs');
export const root=process.env.STUDIO_FIXES_QA_DIR || await fs.mkdtemp(path.join((await import('node:os')).tmpdir(),'studio-screen-')),out=path.join(root,'screens');
const settings=[
 {id:'mode',title:'Mode',value:'gamepad',options:[['gamepad','Gamepad'],['wheel','Wheel'],['flight','Flight'],['remote','Motion remote']]},
 {id:'finish',title:'Finish',value:'classic',options:['classic','graphite','snow','brick','neon','gold'].map(id=>[id,id])},
 {id:'layout',title:'Layout',value:'full',options:[['full','Full'],['classic','Classic'],['stick','Stick'],['two','Two buttons']]},
 {id:'effects',title:'Effects',value:'off',options:[['off','Off'],['on','On']]},
 {id:'button-sound',title:'Button sounds',value:'click',options:[['off','Off'],['click','Click'],['arcade','Arcade']]},
 {id:'lcd-color',title:'LCD colour',type:'color',value:'#b9c98a'}
];
export async function start({helperOverrides={},report='screen-results.json'}={}){
 const memory=execFileSync('/usr/bin/memory_pressure',[],{encoding:'utf8'}).trim().split('\n').at(-1);console.log(memory);assert(Number(memory.match(/(\d+)%/)?.[1])>=25);
 await fs.mkdir(out,{recursive:true});await fs.mkdir(path.join(root,'tmp'),{recursive:true});const cleanups=[],wire=[],results={shots:[],checks:[],errors:[],requests:[],layouts:[]};
 const rec={startHelper:true,helper:'/fixture/record-only',spawnHelper(){const p=new EventEmitter();p.stdin=new PassThrough();p.stdout=new PassThrough();p.stderr=new PassThrough();p.exitCode=null;p.kill=()=>{if(p.exitCode!==null)return;p.exitCode=0;p.emit('exit',0);};p.stdin.on('finish',p.kill);p.stdin.on('data',raw=>String(raw).trim().split('\n').forEach(line=>wire.push(JSON.parse(line))));return p;},readApps:async()=>[{name:'TextEdit',value:'com.apple.TextEdit'}],actionExecFile:async()=>{throw Error('Native app execution forbidden in review');}};
 let now=10000;
 const c=await setup({after:fn=>cleanups.push(fn)},{ask:true,clock:()=>now,assets:true,helperOptions:{...rec,...helperOverrides}});
 c.app.helperMessage({type:'capabilities',os:'macOS',gamepadAvailable:true,gamepadEntitled:true,gamepadBackend:'CoreHID',systemAvailable:true});
 return {...c,wire,results,advance(ms){now+=ms;},chrome:await fs.mkdtemp(path.join(root,'tmp','review-chrome-')),async close(){await fs.writeFile(path.join(root,report),JSON.stringify(results,null,2)+'\n');for(const fn of cleanups.reverse())await fn();}};
}
export async function walk(page,browser,c,goto){
 page.setDefaultTimeout(6000);page.on('pageerror',e=>c.results.errors.push(e.message));
 await page.setRequestInterception(true);page.on('request',r=>{const u=new URL(r.url());return u.origin===c.base||['data:','blob:'].includes(u.protocol)?r.continue():r.abort();});
 page.on('response',r=>{if(r.status()>=400)c.results.requests.push({url:new URL(r.url()).pathname,status:r.status()});});
 await page.evaluateOnNewDocument(()=>document.addEventListener('DOMContentLoaded',()=>document.documentElement.classList.add('mac-window')));
 const status=async()=>(await(await fetch(c.base+'/api/status',{headers:{Authorization:'Bearer '+c.app.ownerToken}})).json());
 const call=async body=>{const r=await c.api(body);assert.equal(r.status,200,JSON.stringify(r));return r;};
 async function check(name,fn){try{await fn();c.results.checks.push({name,pass:true});console.log('PASS '+name);}catch(e){c.results.checks.push({name,pass:false,error:e.message});console.log('FAIL '+name+': '+e.message);}}
 async function shot(name){await page.evaluate(()=>document.fonts.ready);await pause(100);const file=page.viewport().width+'x'+page.viewport().height+'-'+name+'.png';await page.screenshot({path:path.join(out,file)});c.results.shots.push(file);
  const audit=await page.evaluate(()=>{
   const issues=[],rect=e=>e.getBoundingClientRect().toJSON();
   if(document.documentElement.scrollWidth>innerWidth)issues.push('horizontal overflow');
   const boxes={};for(const s of ['.hero','.mode-bar','.stage-head','.profile-side','.inspector','.add']){const e=document.querySelector(s);if(!e||!e.getClientRects().length)continue;const r=e.getBoundingClientRect();boxes[s]=rect(e);if(r.right>innerWidth+1||r.bottom>innerHeight+1||r.left<0||r.top<0)issues.push(s+' outside viewport');}
   const blocked=[];for(const e of document.querySelectorAll('.control-hit,.mode-tile,.deck-hit')){const r=e.getBoundingClientRect();if(!r.width||!r.height||r.top<0||r.bottom>innerHeight||r.right>innerWidth)continue;const top=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);if(top&&!e.contains(top)&&top!==e)blocked.push({label:e.getAttribute('aria-label')||e.innerText,by:top.className});}
   const clipped=[];for(const e of document.querySelectorAll('.mode-copy b,.mode-copy small,.hero-hint,.inspect-title h3,.kind-choice b,.kind-choice small')){const r=e.getBoundingClientRect();if(!r.width)continue;if(e.scrollWidth>e.clientWidth+1||e.scrollHeight>e.clientHeight+1)clipped.push({text:e.textContent,w:e.clientWidth,scroll:e.scrollWidth,h:e.clientHeight,scrollH:e.scrollHeight});}
   const caps=[...document.querySelectorAll('.control-hit kbd')].map(e=>({text:e.textContent,rect:e.getBoundingClientRect()})),capOverlaps=[];for(let i=0;i<caps.length;i++)for(let j=i+1;j<caps.length;j++){const a=caps[i],b=caps[j],w=Math.min(a.rect.right,b.rect.right)-Math.max(a.rect.left,b.rect.left),h=Math.min(a.rect.bottom,b.rect.bottom)-Math.max(a.rect.top,b.rect.top);if(w>2&&h>2)capOverlaps.push([a.text,b.text,Math.round(w*h)]);}
   return {issues,boxes,blocked:document.querySelector('dialog[open]')?[]:blocked,clipped,capOverlaps,brokenImages:[...document.images].filter(i=>i.getClientRects().length&&i.complete&&!i.naturalWidth).map(i=>i.src)};
  });audit.labelIssues=await page.evaluate(labelAudit);c.results.layouts.push({file,...audit});
 }
 await goto(c.address.ownerURL.replace('localhost','127.0.0.1'),{waitUntil:'networkidle0'});
 const sizes=[[1024,700],[1280,900],[1680,1050]];
 for(const [width,height]of sizes){await page.setViewport({width,height});await shot('first-open');}
 let p=await c.phone({name:'Review iPhone',remember:'screen-review-phone',pairingUpdates:1,features:['surface-quick','surface-keyboard-live'],version:'1.11.0'});
 await page.waitForSelector('#join-dialog[open]');for(const [width,height]of sizes){await page.setViewport({width,height});await shot('join');}
 await page.click('#join-let-in');await until(()=>p.seat().approved);await page.waitForFunction(()=>!document.querySelector('#join-dialog').open);
 const localSettings=structuredClone(settings);p.frame({type:'settings',settings:localSettings});p.frame({type:'status',pro:false,settingsKeys:settings.map(s=>s.id)});
 p.ws.on('message',raw=>{const f=JSON.parse(raw);if(f.type==='settings'&&f.set){for(const [id,value]of Object.entries(f.set)){const s=localSettings.find(s=>s.id===id);if(s)s.value=value;}p.frame({type:'settings',settings:localSettings});}});
 await call({action:'ask-new-phones',enabled:false});const q=await c.phone({name:'Second phone',features:['surface-quick','surface-keyboard-live'],version:'1.11.0'});q.frame({type:'status',pro:true});
 const profile=async()=>{const s=await status(),id=s.room.players.find(x=>x.id===p.id).studioProfileId;return s.studio.profiles.find(x=>x.id===id);};
 // The one page: keys are a profile of the Controller ("gamepad"); a target is scrolled to before it is clicked.
 const reach=async s=>{await openLine(page,s);await page.$eval(s,e=>e.scrollIntoView({block:'center'}));await page.click(s);};
 async function mode(m,id){const kind=m==='keys'?'gamepad':m;await page.click('[data-phone="'+p.id+'"]');await reach('.mode-tile[data-mode="'+kind+'"]');await page.waitForFunction(m=>document.querySelector('#stage-phone').dataset.mode===m,{},kind);if(id){
  // A button's page stands in the panel until Done: the profile is behind it.
  if(await page.evaluate(()=>!!document.querySelector('.panel.editing')))await page.click('.panel .editor-done');
  // The list holds the profiles of the chosen kind: Gamepad, or Keys and mouse.
  if(kind==='gamepad'){const input=id==='gamepad'?'pad':'keys';if(!await page.$('.input-key.on[data-input='+input+']')){await reach('[data-input='+input+']');await page.waitForSelector('.input-key.on[data-input='+input+']');await page.waitForSelector('[data-profile="'+id+'"]');}}
  await reach('[data-profile="'+id+'"]');await page.waitForFunction(id=>document.querySelector('.cartridge.in [data-profile]')?.dataset.profile===id,{},id);}await pause(130);}
 for(const [width,height]of sizes){
  await page.setViewport({width,height});
  await check(width+' gamepad edit',async()=>{await mode('gamepad','gamepad');await shot('gamepad');await page.click('[data-control="b0"]');await reach('.pad-picker .pad-target[data-pad="3"]');await until(async()=>(await profile()).buttons[0]?.button===3);await shot('gamepad-edited');});
  await check(width+' keys edit',async()=>{await mode('keys','arrows');await shot('keys');await page.click('[data-control="b0"]');await reach('.kind-tile[data-kind=key]');await page.waitForSelector('.key-target.listening');await page.keyboard.press('Tab');await until(()=>c.app.view(p.seat()).captions?.['face.south']==='Tab');await shot('keys-edited');});
  await check(width+' trackpad edit',async()=>{await mode('trackpad','pointer');await shot('trackpad');await page.$eval('[aria-label="Pointer speed"]',e=>{e.value='1.75';e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));});await until(async()=>(await profile()).config.speed===1.75);await shot('trackpad-edited');});
  await check(width+' keyboard edit and quick switch',async()=>{await mode('keyboard','typing');await shot('keyboard');await page.select('[aria-label="Keyboard language"]','tr');await until(async()=>(await profile()).config.language==='tr');p.event('keyboard-input',{deleteBefore:0,text:'İyi günler'});await until(()=>c.wire.some(f=>f.action==='edit'&&f.text==='İyi günler'));const typing=c.wire.filter(f=>f.typingId).at(-1);if(typing)c.app.helperMessage({type:'typing-ack',typingId:typing.typingId});c.advance(301);p.event('surface-switch',{from:'keyboard',to:'trackpad'});await until(()=>p.seat().controller.kind==='trackpad');c.advance(301);p.event('surface-switch',{from:'trackpad',to:'keyboard'});await until(()=>p.seat().controller.kind==='keyboard');await shot('keyboard-edited');});
  await check(width+' deck add and edit',async()=>{await mode('deck','home');await shot('deck');p.frame({type:'status',pro:true});await pause(80);await shot('deck-add');await page.click('.deck-tile[data-entry="record"]');await page.keyboard.down('Meta');await page.keyboard.press('KeyY');await page.keyboard.up('Meta');await until(async()=>(await profile()).pages?.some(p=>p.keys.some(k=>k.label==='⌘Y')));await shot('deck-edited');});
  await check(width+' Look preview preserves two phones’ held keys',async()=>{
   await mode('keys','arrows');await call({action:'studio-select',playerId:q.id,mode:'gamepad',id:'arrows'});p.frame({type:'status',pro:false});await pause(60);p.input([0]);q.input([0]);await until(()=>c.wire.some(f=>f.key==='Space'&&f.down));const mark=c.wire.length;
   await reach('[data-finish="neon"]');await shot('look-preview');await page.waitForFunction(()=>document.querySelector('[data-finish="classic"]')?.getAttribute('aria-checked')==='true',{timeout:6000});
   assert(!c.wire.slice(mark).some(f=>f.action==='release'||f.key==='Space'&&!f.down));p.input([]);await pause(20);assert(!c.wire.slice(mark).some(f=>f.key==='Space'&&!f.down));q.input([]);await until(()=>c.wire.slice(mark).some(f=>f.key==='Space'&&!f.down));
  });
  await check(width+' permission guide',async()=>{await mode('keys','arrows');c.app.helperMessage({type:'system-permission',enabled:false});await page.waitForSelector('.permission-card');await shot('permission');await page.click('.permission-actions button');await page.waitForSelector('.stale-permission');await shot('permission-repair');c.app.helperMessage({type:'system-permission',enabled:true});await page.waitForFunction(()=>!document.querySelector('.permission-card'));});
 }
 await page.setViewport({width:1024,height:700});
 await check('old phone system request has an Allow action',async()=>{await mode('keys','arrows');p.event('desktop-mode',{enabled:true});await until(()=>p.seat().systemRequested);await page.waitForFunction(()=>document.querySelector('.input-problem')?.textContent.includes('asking'));await shot('system-request');const labels=await page.$$eval('#stage-phone button',es=>es.map(e=>e.getAttribute('aria-label')||e.textContent));c.results.systemRequestButtons=labels;assert(labels.some(s=>/Allow.*mouse.*keyboard|Allow.*media/.test(s)),'“Allow it below” has no Allow button');});
 await call({action:'studio-select',playerId:p.id,mode:'gamepad',id:'arrows'});
 await check('1.11 exported key library imports in UI',async()=>{const file=fileURLToPath(new URL('../../fixtures/key-layout-1110.json',import.meta.url));const input=await page.$('.profile-tools input[type=file]');await input.uploadFile(file);await pause(250);await shot('legacy-import');assert.equal(await page.$eval('#error',e=>e.textContent),'');});
 await check('native selection, menus and image drag',async()=>{const result=await page.evaluate(()=>{const e=document.querySelector('.brand'),r=e.getBoundingClientRect();const context=new MouseEvent('contextmenu',{bubbles:true,cancelable:true});e.dispatchEvent(context);const image=document.querySelector('#qr'),drag=new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:new DataTransfer()});image.dispatchEvent(drag);return {textSelection:getComputedStyle(e).userSelect,contextPrevented:context.defaultPrevented,imageDragPrevented:drag.defaultPrevented};});c.results.native=result;assert.deepEqual(result,{textSelection:'none',contextPrevented:true,imageDragPrevented:true});});
 await check('deck drag reorder and delete',async()=>{await mode('deck','home');p.frame({type:'status',pro:true});await pause(80);const before=(await profile()).pages[0].keys.map(k=>k.id);await page.evaluate(()=>{const es=[...document.querySelectorAll('.deck-hit:not(.add-slot)')],dt=new DataTransfer();es[0].dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:dt}));es[2].dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));});await until(async()=>JSON.stringify((await profile()).pages[0].keys.map(k=>k.id))!==JSON.stringify(before));await shot('deck-reordered');await page.click('.deck-hit:not(.add-slot)');const count=(await profile()).pages[0].keys.length;await page.keyboard.press('Delete');await until(async()=>(await profile()).pages[0].keys.length===count-1);});
 await check('remembered return, Remove, Forget',async()=>{await until(()=>p.frames.some(f=>f.type==='paired'));const pairing=p.frames.find(f=>f.type==='paired').pairing;await call({action:'ask-new-phones',enabled:true});p.ws.terminate();await until(()=>!p.seat().ws);await page.waitForSelector('[data-phone^="remembered:"]');await page.click('[data-phone^="remembered:"]');await shot('remembered');const returned=await c.phone({pairing,version:'1.11.0'});assert(returned.seat().approved);await call({action:'remove',playerId:returned.id});assert(!c.pairings.verify(pairing.id,pairing.secret));const stale=await c.phone({pairing});assert(!stale.welcome);const newPhone=await c.phone({remember:'forget-fixture',pairingUpdates:1});await call({action:'let-in',playerId:newPhone.id});await until(()=>newPhone.frames.some(f=>f.type==='paired'));const proof=newPhone.frames.find(f=>f.type==='paired').pairing;await call({action:'forget',pairing:proof.id});assert(!c.pairings.verify(proof.id,proof.secret));assert(!newPhone.seat().approved);});
 const gallery=await browser.newPage();const shots=c.results.shots;
 for(let i=0;i<shots.length;i+=12){const subset=shots.slice(i,i+12),cells=await Promise.all(subset.map(async f=>'<figure><figcaption>'+f+'</figcaption><img src="data:image/png;base64,'+(await fs.readFile(path.join(out,f))).toString('base64')+'"></figure>'));await gallery.setViewport({width:1536,height:Math.ceil(subset.length/3)*390});await gallery.setContent('<style>body{margin:0;background:#111;color:white;font:13px sans-serif}main{display:grid;grid-template-columns:repeat(3,1fr)}figure{margin:8px}img{width:100%;height:350px;object-fit:contain;object-position:top}figcaption{height:24px}</style><main>'+cells.join('')+'</main>');await gallery.screenshot({path:path.join(out,'contact-'+(i/12+1)+'.png')});}
 await fs.writeFile(path.join(root,'screen-results.json'),JSON.stringify(c.results,null,2)+'\n');
 console.log(JSON.stringify({shots:shots.length,failures:c.results.checks.filter(x=>!x.pass),pageErrors:c.results.errors}));
 await gallery.close();await page.bringToFront();return null;
}
