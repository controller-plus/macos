#!/usr/bin/env node
// Render the real studio and painter at 2x. No application window or input helper is started.
import fs from 'node:fs/promises';
import path from 'node:path';
import {studioBrowser,studioPage,clickWhenReady} from '../tests/support/studio-browser.mjs';
import {pause} from '../tests/support/desktop-review-fixture.mjs';
import {looksSettings} from '../tests/support/looks-fixture.mjs';
import {FINISH_SHELVES} from '../runtime/web/look-model.mjs';
const controlsOnly=process.argv.includes('--controls-only');const out=process.argv[2];if(!out)throw Error('Pass an output directory for the PNGs.');await fs.mkdir(out,{recursive:true});
const cleanups=[],t={after:fn=>cleanups.push(fn)},browser=await studioBrowser(t);
try{
 const c=await studioPage(t,browser,1200,900),page=c.page;await page.setViewport({width:1200,height:900,deviceScaleFactor:2});
 await page.goto(c.base+"/web/desktop.css");await page.setContent('<link rel="stylesheet" href="/web/desktop.css"><link rel="stylesheet" href="/web/studio.css">');
 async function sheet(ids,{title='',columns=4,markDefault=false,file}){
  await page.evaluate(async({ids,title,columns,markDefault})=>{
   const {mountLookPreview}=await import('/web/look-preview.mjs'),{finishName}=await import('/web/look-model.mjs');
   document.body.innerHTML='<main class="sheet"><h1></h1><div class="grid"></div></main>';const style=document.createElement('style');style.textContent='body{margin:0;background:#0a0912;color:#f4f0ff;font:14px Body,system-ui} .sheet{box-sizing:border-box;width:1200px;padding:28px 24px 24px;background:#0a0912}h1{font:700 22px Display,system-ui;margin:0 0 22px}.grid{display:grid;gap:20px 12px}.tile{text-align:center;min-width:0}.art{position:relative;width:100%;aspect-ratio:2.2}.art canvas{position:absolute;inset:0;width:100%;height:100%}.name{margin-top:10px;font-size:14px}.default{display:inline-block;color:#ffce48;font-size:9px;letter-spacing:.12em;margin-left:7px}';document.head.append(style);document.querySelector('h1').textContent=title;const grid=document.querySelector('.grid');grid.style.gridTemplateColumns=`repeat(${columns},minmax(0,1fr))`;
   await Promise.all(ids.map(id=>new Promise(resolve=>{const tile=document.createElement('div');tile.className='tile';const art=document.createElement('div');art.className='art';const name=document.createElement('div');name.className='name';name.textContent=finishName(id);if(markDefault&&id==='classic'){const tag=document.createElement('span');tag.className='default';tag.textContent='DEFAULT';name.append(tag);}tile.append(art,name);grid.append(tile);mountLookPreview(art,{finish:id,layout:'classic',time:3200,interactive:false,onLayout:()=>requestAnimationFrame(()=>requestAnimationFrame(resolve))});})));
   await document.fonts.ready;
  },{ids,title,columns,markDefault});await page.locator('.sheet').wait();await page.$eval('.sheet',e=>e.scrollIntoView());await (await page.$('.sheet')).screenshot({path:path.join(out,file)});
 }
 if(!controlsOnly){
 await fs.rm(path.join(out,'free-lineup-brick-first.png'),{force:true});
 await sheet(FINISH_SHELVES[0].finishes,{title:'Free · the factory range',columns:7,markDefault:true,file:'free-lineup.png'});
 for(const shelf of FINISH_SHELVES.slice(1))await sheet(shelf.finishes,{title:'Pro · '+shelf.name,columns:shelf.finishes.length===10?5:4,file:'pro-'+shelf.id+'.png'});
 await page.evaluate(async()=>{
  const {mountLookPreview}=await import('/web/look-preview.mjs'),{paintFinish}=await import('/sdk/web/gamepad-paint.mjs'),{previewTheme}=await import('/web/look-themes.mjs');
  document.body.innerHTML='<main class="sheet"><h1>Effects on the body · A held</h1><div class="grid" style="grid-template-columns:1fr 1fr"></div></main>';
  const panels=[];await Promise.all(['lava','galaxy','crystal'].flatMap(finish=>[true,false].map(before=>new Promise(resolve=>{
   const tile=document.createElement('div');tile.className='tile';const art=document.createElement('div');art.className='art';const name=document.createElement('div');name.className='name';name.textContent=finish[0].toUpperCase()+finish.slice(1)+' · '+(before?'Before':'After');tile.append(art,name);document.querySelector('.grid').append(tile);let geo,stop;
   stop=mountLookPreview(art,{finish,layout:'full',time:3200,effects:!before,interactive:false,onLayout:g=>{geo=g;requestAnimationFrame(()=>requestAnimationFrame(resolve));}});
   panels.push({stop,art,before,finish,geometry:()=>geo});
   stop.monitor({axes:[0,0,0,0],buttons:Array.from({length:16},(_,i)=>i===0?1:0)});
  }))));
  for(const {stop,art,before,finish,geometry}of panels){stop();if(before){const ctx=art.querySelector('.preview-art').getContext('2d'),{l,v,dpr}=geometry();ctx.setTransform(dpr*v.scale,0,0,dpr*v.scale,dpr*v.x,dpr*v.y);paintFinish(ctx,l,{...previewTheme(finish),texture:null,split:null},finish,3200);}}
 });await (await page.$('.sheet')).screenshot({path:path.join(out,'effects-before-after.png')});
 }
 // Reload the actual studio for cropped controls, including its real help placement.
 await page.goto(c.address.ownerURL.replace('localhost','127.0.0.1'),{waitUntil:'networkidle0'});const p=await c.phone({name:'Alex’s iPhone'});p.frame({type:'settings',settings:looksSettings});p.frame({type:'status',pro:true,settingsKeys:looksSettings.map(s=>s.id)});c.app.helperMessage({type:'capabilities',os:'macOS',gamepadAvailable:true,gamepadEntitled:true});await c.api({action:'first-minute-dismiss',playerId:p.id});
 await page.waitForSelector('.controller-art');await clickWhenReady(page,'[data-tab=look]');await pause(400);
 for(const [id,file]of [['layout','layout-tiles.png'],['labels','button-letters-tiles.png']]){const target=await page.$('[data-choice='+id+']');await target.evaluate(e=>e.closest('.inspector-field').scrollIntoView({block:'center'}));await pause(100);await (await page.$('[data-choice='+id+']')).screenshot({path:path.join(out,file)});}
 await page.$eval('.inspector [data-help-id=labels]',e=>e.scrollIntoView({block:'nearest'}));await pause(200);await page.$eval('.inspector [data-help-id=labels]',e=>e.click());await pause(120);await page.waitForSelector('.help-pop',{visible:true});const crop=await page.evaluate(()=>{const a=document.querySelector('[data-choice=labels]').closest('.inspector-field').getBoundingClientRect(),b=document.querySelector('.help-pop').getBoundingClientRect();const x=Math.max(0,Math.min(a.x,b.x)-12),y=Math.max(0,Math.min(a.y,b.y)-12);return {x,y,width:Math.min(1200-x,Math.max(a.right,b.right)-x+12),height:Math.min(900-y,Math.max(a.bottom,b.bottom)-y+12)};});const frame=await page.screenshot({captureBeyondViewport:false});
 const cropped=await page.evaluate(async({data,clip})=>{const img=new Image();img.src='data:image/png;base64,'+data;await img.decode();const dpr=devicePixelRatio,canvas=document.createElement('canvas');canvas.width=Math.round(clip.width*dpr);canvas.height=Math.round(clip.height*dpr);canvas.getContext('2d').drawImage(img,clip.x*dpr,clip.y*dpr,clip.width*dpr,clip.height*dpr,0,0,canvas.width,canvas.height);return canvas.toDataURL('image/png').split(',')[1];},{data:Buffer.from(frame).toString('base64'),clip:crop});await fs.writeFile(path.join(out,'help-bubble.png'),Buffer.from(cropped,'base64'));
 console.log('Wrote '+(controlsOnly?3:11)+' guide PNGs to '+out);
}finally{for(const fn of cleanups.reverse())await fn();}
