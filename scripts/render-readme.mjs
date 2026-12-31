#!/usr/bin/env node
// The studio pictures in the README and docs: this version's window with invented phones. The QR code in
// them opens the downloads page, never a pairing. Headless Chrome and the recording helper; no key or
// button reaches this computer.
// Usage: node scripts/render-readme.mjs <output folder> [keys players looks pad deck trackpad keyboard]
// Without names, every picture docs/images already holds.
import '../tests/support/reserved-ports.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {studioBrowser,studioPage,reach} from '../tests/support/studio-browser.mjs';
import {pause} from '../tests/support/desktop-review-fixture.mjs';
import {matchedLook,mixRows,finishOf} from '../runtime/sdk/web/look-mix.mjs';
import {FINISHES,finishName} from '../runtime/sdk/web/finish-catalogue.mjs';
import {ALLOWED_KEYS} from '../runtime/web/preset-model.mjs';
const QRCode=createRequire(new URL('../package.json',import.meta.url))('qrcode');
const [out,...wanted]=process.argv.slice(2);if(!out)throw Error('Pass the output folder.');await fs.mkdir(out,{recursive:true});
const app=JSON.parse(await fs.readFile(new URL('../package.json',import.meta.url),'utf8')).name;
const [os,backend,platform]=app.includes('windows')?['Windows','ViGEm','win32']:app.includes('linux')?['Linux','uinput','linux']:['macOS','CoreHID','darwin'];
// The rows a phone reports, wearing one look.
const rows=finish=>[{id:'finish',title:'Finish',value:finish,options:FINISHES.map(id=>[id,finishName(id)])},...mixRows(matchedLook(finish)),
 {id:'layout',title:'Layout',value:'full',options:[['auto','Auto'],['full','Two sticks'],['classic','D-pad'],['stick','One stick'],['two','Two buttons']]},
 {id:'labels',title:'Button letters',value:'standard',options:[['auto','Follow the game'],['standard','A at the bottom'],['classic','B at the bottom']]},
 {id:'triggers',title:'Triggers',value:'inner',options:[['inner','By the screen'],['stacked','Above each other'],['off','Off']]},
 {id:'button-sound',title:'Button sound',value:'click',options:[['off','Off'],['click','Click'],['retro','Retro']]},
 {id:'button-haptics',title:'Button haptics',value:'1',options:[['0','Off'],['1','Light'],['2','Strong']]},
 ...['game-rumble','game-sounds','effects'].map((id,i)=>({id,title:['Game rumble','Game sounds','Effects'][i],value:'on',options:[['on','On'],['off','Off']]}))];
const PICTURES={
 keys:{phones:[['Mira’s iPhone','classic']],profile:'wasd',file:'studio-keys.png'},
 players:{phones:[['Mira’s iPhone','classic'],['Kai’s Pixel','blue-camo'],['Nina’s iPad','classic'],['Max’s Galaxy','classic']],file:'studio-players.png'},
 looks:{phones:[['Mira’s iPhone','cube-camo']],file:'studio-looks.png'},
 pad:{phones:[['Mira’s iPhone','classic']],file:'studio-pad.png'},
 deck:{phones:[['Mira’s iPhone','classic']],mode:'deck',file:'studio-deck.png'},
 trackpad:{phones:[['Mira’s iPhone','classic']],mode:'trackpad',file:'studio-trackpad.png'},
 keyboard:{phones:[['Mira’s iPhone','classic']],mode:'keyboard',file:'studio-keyboard.png'},
};
const used=async file=>fs.access(new URL('../docs/images/'+file,import.meta.url)).then(()=>true,()=>false);
if(!wanted.length)for(const [name,{file}]of Object.entries(PICTURES))if(await used(file))wanted.push(name);
const cleanup=[],t={after:fn=>cleanup.push(fn)},browser=await studioBrowser(t);
try{
 const code=await QRCode.toString('https://controller.plus/downloads',{type:'svg',margin:1,errorCorrectionLevel:'M'});
 for(const name of wanted){
  const {phones,profile,mode,file}=PICTURES[name],c=await studioPage(t,browser,1440,810,{platform}),{page}=c;
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
  c.app.helperMessage({type:'capabilities',os,gamepadEntitled:true,gamepadAvailable:true,gamepadBackend:backend,systemAvailable:true,systemEnabled:true,supportedKeys:ALLOWED_KEYS});
  c.app.helperMessage({type:'system-permission',enabled:true});
  const joined=[];
  for(const [phone,finish]of phones){
   const p=await c.phone({name:phone,version:'2.1.1',features:['surface-quick','surface-keyboard-live','surface-icons-2']}),r=rows(finish);
   p.frame({type:'settings',settings:r});p.frame({type:'status',pro:true,settingsKeys:r.map(x=>x.id)});joined.push(p);
  }
  await page.waitForSelector('.finish-gallery');
  for(const p of joined){p.input([0]);await pause(80);p.input([]);await pause(80);}
  await pause(2300);for(const p of joined)await c.api({action:'first-minute-dismiss',playerId:p.id});
  if(mode){await page.click('.mode-tile[data-mode='+mode+']');await page.waitForSelector('.mode-tile[data-mode='+mode+'][aria-checked=true]');}
  // The profiles open under their line, which closes again once one is chosen.
  if(profile){await page.locator('[data-input=keys]').click();await page.waitForFunction(()=>document.querySelector('.input-key.on')?.dataset.input==='keys');await reach(page,'.cartridge-load[data-profile='+profile+']');await page.waitForFunction(id=>!document.querySelector('.pick[open]')&&document.querySelector('.cartridge.in .cartridge-load[data-profile='+id+']'),{timeout:6000},profile);}
  await pause(1200);
  // The page writes its own code again with every report: here it keeps the one for the downloads page.
  await page.evaluate(async svg=>{
   const keep=(id,property,value)=>{const e=document.getElementById(id);e[property]=value;Object.defineProperty(e,property,{get:()=>value,set(){}});return e;};
   await keep('qr','src',URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}))).decode();keep('room-code','textContent','SCAN THE QR');await document.fonts.ready;
  },code);
  await page.mouse.move(2,2);await pause(300);
  await page.screenshot({path:path.join(out,file)});console.log(file);await page.close();
 }
}finally{for(const fn of cleanup.reverse())await fn();}
