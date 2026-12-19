#!/usr/bin/env node
// Pictures of a phone's one page at 1024×700, 1280×900 and 1680×1050: the page (top, middle,
// bottom), the editor with each of its four tiles chosen, a mixed profile's tags, PlayStation
// shapes and the Triangle button's editor, the no-gamepad state, the access guide and the
// first-minute invitation. Fixture phones, headless Chrome, the recording helper; nothing is
// pressed on this computer. Usage: node scripts/render-one-page.mjs <output folder> [--sizes 1024x700,...]
import '../tests/support/reserved-ports.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {studioBrowser,studioPage,clickInView} from '../tests/support/studio-browser.mjs';
import {pause} from '../tests/support/desktop-review-fixture.mjs';
import {mixSettings} from '../tests/support/mix-match-fixture.mjs';
import {ALLOWED_KEYS} from '../runtime/web/preset-model.mjs';
const out=process.argv[2];if(!out)throw Error('Pass the output folder.');await fs.mkdir(out,{recursive:true});
const args=process.argv.slice(3),SIZES=(args.includes('--sizes')?args[args.indexOf('--sizes')+1]:'1024x700,1280x900,1680x1050').split(',').map(size=>size.split('x').map(Number));
if(!SIZES.every(([w,h])=>w>=600&&h>=400))throw Error('Use --sizes widthxheight,widthxheight.');
// The rows a current phone reports, with the shapes among its button letters.
function phoneRows(){
 const rows=[...mixSettings(),{id:'mode',title:'Mode',value:'gamepad',options:[['gamepad','Gamepad'],['wheel','Wheel'],['flight','Flight'],['remote','Motion remote']]},
  {id:'triggers',title:'Triggers',value:'inner',options:[['inner','Inner'],['stacked','Stacked'],['off','Off']]},{id:'remote-hand',title:'Hand',value:'right',options:[['right','Right'],['left','Left']]},
  {id:'button-sound',title:'Button sounds',value:'click',options:[['off','Off'],['click','Click'],['retro','Retro']]},{id:'button-haptics',title:'Button haptics',value:'1',options:[['0','Off'],['1','Light'],['2','Strong']]},
  {id:'game-rumble',title:'Game rumble',value:'on',options:[['on','On'],['off','Off']]},{id:'game-sounds',title:'Game sounds',value:'on',options:[['on','On'],['off','Off']]},{id:'pixel-fx',title:'Pixel effects',value:'off',options:[['off','Off'],['pixels','Pixels']]}];
 const letters=rows.find(r=>r.id==='labels');letters.value='auto';letters.options=[['auto','Follow the game'],['standard','A at the bottom (Xbox style)'],['classic','B at the bottom (Nintendo style)'],['playstation','Shapes (PlayStation style)']];
 return rows;
}
const key=(code,mods)=>mods?{type:'key',code,mods}:{type:'key',code},pad=button=>({type:'pad',button});
// A mixed profile: keys, the mouse and gamepad buttons on one controller.
const MIXED={name:'My mix',buttons:[key('Space'),key('KeyK',['ControlLeft','ShiftLeft']),{type:'mouse',button:1},{type:'wheel',step:'down'},pad(4),pad(5),pad(6),pad(7),key('Escape'),pad(9),pad(10),pad(11)],
 dpad:[12,13,14,15].map(pad),sticks:[{mode:'keys',directions:['KeyW','KeyS','KeyA','KeyD'].map(c=>key(c))},{mode:'mouse',directions:[null,null,null,null]}]};
const cleanup=[],t={after:fn=>cleanup.push(fn)},browser=await studioBrowser(t),made=[];
async function open([w,h],{gamepad=true,name='Alex’s iPhone',ready=true}={}){
 const c=await studioPage(t,browser,w,h),page=c.page;await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
 c.app.helperMessage({type:'capabilities',os:'macOS',gamepadEntitled:gamepad,gamepadAvailable:gamepad,gamepadBackend:'CoreHID',systemAvailable:true,systemEnabled:true,supportedKeys:ALLOWED_KEYS});c.app.helperMessage({type:'system-permission',enabled:true});
 const p=await c.phone({name,features:['surface-quick','surface-keyboard-live']}),rows=phoneRows();p.frame({type:'settings',settings:rows});p.frame({type:'status',pro:true,settingsKeys:rows.map(r=>r.id)});
 await page.waitForSelector('.page-settings .picture-choices');await page.waitForSelector('.control-hit[data-control=b0] kbd');
 // The first minute is over: the phone has pressed a button and the invitation was put away.
 if(ready){p.input([0]);await pause(60);p.input([]);await pause(2300);await c.api({action:'first-minute-dismiss',playerId:p.id});await pause(200);}
 // Click a target where it is when a person can see it; otherwise scroll it to the middle first.
 const tap=async s=>{await clickInView(page,s);await pause(150);};
 const scrollTo=y=>page.evaluate(y=>{const page=document.querySelector('#stage-phone .page'),s=getComputedStyle(page).overflowY!=='visible'?page:document.querySelector('#stage-phone');s.scrollTop=y==='end'?s.scrollHeight:y==='middle'?(s.scrollHeight-s.clientHeight)/2:y;},y);
 const shot=async label=>{await page.evaluate(()=>document.fonts.ready);await pause(300);const file=w+'x'+h+'-'+label+'.png';await page.screenshot({path:path.join(out,file)});made.push(file);};
 return {c,page,p,tap,scrollTo,shot};
}
try{
 for(const size of SIZES){
  // The page, and the editor with each tile chosen.
  let s=await open(size);
  await s.scrollTo(0);await s.shot('page-top');await s.scrollTo('middle');await s.shot('page-middle');await s.scrollTo('end');await s.shot('page-bottom');
  await s.scrollTo(0);await s.tap('.control-hit[data-control=b0]');await s.shot('editor-gamepad-button');
  await s.tap('.kind-tile[data-kind=key]');await s.page.waitForSelector('.key-target.listening');await s.shot('editor-key');await s.page.keyboard.press('Escape');
  await s.tap('.kind-tile[data-kind=mouse]');await s.shot('editor-mouse');
  await s.tap('.kind-tile[data-kind=none]');await s.page.waitForFunction(()=>document.querySelector('.control-hit[data-control=b0] kbd')?.dataset.sends==='nothing');await s.shot('editor-nothing');
  // A mixed profile: keys, a right click, the wheel, gamepad buttons, W A S D and the pointer.
  const edited=await s.c.api({action:'studio-edit',playerId:s.p.id,mode:'gamepad',id:s.p.seat().profile.presetId,preset:MIXED});if(edited.status!==200)throw Error(edited.message);
  await s.page.waitForFunction(()=>document.querySelector('.control-hit[data-control=b20] kbd')?.dataset.sends==='keys');await s.page.keyboard.press('Escape');await s.scrollTo(0);await s.shot('mixed-profile-tags');
  // PlayStation: shapes drawn on the picture and its tags, and the Triangle button's editor.
  await s.tap('.type-tile[data-type=playstation]');await s.page.waitForFunction(()=>document.querySelector('.type-tile[data-type=playstation]')?.getAttribute('aria-checked')==='true');
  await s.scrollTo(0);await s.shot('playstation-shapes');
  await s.scrollTo(0);await s.tap('.control-hit[data-control=b3]');await s.page.waitForFunction(()=>document.querySelector('.editor-title h3')?.textContent==='Triangle button sends');await s.tap('.kind-tile[data-kind=pad]');await s.shot('playstation-triangle-editor');
  await s.page.close();
  // No gamepad on this computer: the Gamepad starter explains itself.
  s=await open(size,{gamepad:false});
  await s.tap('.cartridge-load[data-profile=gamepad]');await s.page.waitForSelector('.stage-notices .input-problem');await s.scrollTo(0);await s.shot('no-gamepad');
  await s.tap('.control-hit[data-control=b0]');await s.page.waitForSelector('.pad-picker.unavailable');await s.shot('no-gamepad-editor');
  // macOS has not allowed keys and the pointer yet: the guide is under the phone's name.
  await s.tap('.cartridge-load[data-profile=arrows]');s.c.app.helperMessage({type:'system-permission',enabled:false});await s.page.waitForSelector('.permission-card');await s.shot('access-guide');
  await s.page.close();
  // The first minute: the first press, then the invitation, both in view.
  s=await open(size,{ready:false,name:'Mia’s phone'});
  s.p.input([0]);await s.page.waitForFunction(()=>document.querySelector('.lcdbar')?.textContent.startsWith('IT WORKS.'));s.p.input([]);
  await s.page.waitForSelector('.play-offer');await s.page.waitForFunction(()=>!document.querySelector('.lcdbar')?.textContent.startsWith('IT WORKS.'),{timeout:6000});await s.shot('first-minute-offer');
  await s.page.close();
 }
 console.log(JSON.stringify({pictures:made.length,out}));
}finally{for(const fn of cleanup.reverse())try{await fn();}catch{}}
