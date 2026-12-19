#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import {studioBrowser,studioPage,clickWhenReady} from '../tests/support/studio-browser.mjs';
import {pause} from '../tests/support/desktop-review-fixture.mjs';
import {mixSettings,exampleMix} from '../tests/support/mix-match-fixture.mjs';
const out=process.argv[2];if(!out)throw Error('Pass the guide output directory.');await fs.mkdir(out,{recursive:true});
const cleanup=[],t={after:fn=>cleanup.push(fn)},browser=await studioBrowser(t);
try{
 const c=await studioPage(t,browser,1200,960),page=c.page;await page.setViewport({width:1200,height:960,deviceScaleFactor:2});
 const p=await c.phone({name:'Alex’s iPhone'});p.frame({type:'settings',settings:mixSettings(exampleMix)});p.frame({type:'status',pro:true,settingsKeys:mixSettings().map(r=>r.id)});c.app.helperMessage({type:'capabilities',os:'macOS',gamepadAvailable:true,gamepadEntitled:true});await c.api({action:'first-minute-dismiss',playerId:p.id});await clickWhenReady(page,'[data-tab=look]');await page.waitForSelector('.mix-panel');await pause(400);
 await page.evaluate(()=>{for(const group of document.querySelectorAll('[data-part]'))group.querySelector('[aria-checked=true]')?.scrollIntoView({block:'nearest',inline:'center'});});await pause(100);await page.screenshot({path:path.join(out,'mix-match-studio.png')});
 await page.goto(c.base+'/web/desktop.css');await page.setContent('<link rel="stylesheet" href="/web/desktop.css"><link rel="stylesheet" href="/web/studio.css">');
 const mixes=[
 ['slate','sunflower','amber','sheen'],['cherry','snow','ice','none'],['olive','sand','paper','none'],['cobalt','lagoon','night','sheen'],
 ['bubblegum','grape-soda','paper','none'],['graphite','tangerine','amber','neon'],['snow','cobalt','ice','none'],['sand','olive','green','none'],
 ['lavender','super-purple','paper','sheen'],['atomic','lagoon','night','crystal'],['carbon','flamingo','night','galaxy'],['lagoon','sunflower','paper','aurora']
 ].map(([body,buttons,screen,effect])=>({body,buttons,screen,effect}));
 async function render(items,free=false){await page.evaluate(async({items,free})=>{
  const {mountLookPreview}=await import('/web/look-preview.mjs'),{partName}=await import('/sdk/web/look-mix.mjs'),{finishName}=await import('/sdk/web/finish-catalogue.mjs');
  document.body.innerHTML='<main class="mix-sheet"><h1></h1><p class="intro"></p><div class="mix-grid"></div></main>';
  const style=document.createElement('style');style.textContent='body{margin:0;background:#0a0912;color:#eee9f9;font:13px system-ui}.mix-sheet{width:1200px;padding:28px;box-sizing:border-box;background:#0a0912}h1{font-size:24px;margin:0 0 8px}.intro{margin:0 0 24px;color:#b6aec8}.mix-grid{display:grid;grid-template-columns:repeat('+ (free?7:4)+',minmax(0,1fr));gap:28px 18px}.mix-card{min-width:0}.art{position:relative;width:100%;aspect-ratio:2.05}.art canvas{position:absolute;inset:0;width:100%;height:100%}.parts{margin-top:10px;line-height:1.65;font-size:11px;color:#bdb5ce}.parts b{display:inline-block;width:54px;font-weight:500;color:#eee9f9}.name{text-align:center;margin-top:12px;font-size:13px}.default{display:block;color:#ffd36a;letter-spacing:.1em;font-size:8px;margin-top:6px}';document.head.append(style);
  document.querySelector('h1').textContent=free?'The free range':'Mix and match';document.querySelector('.intro').textContent=free?'Classic is the default. All seven finishes are free.':'Twelve mixes · choose each part with Pro on your controller.';
  await Promise.all(items.map(look=>new Promise(resolve=>{const tile=document.createElement('div');tile.className='mix-card';const art=document.createElement('div');art.className='art';tile.append(art);document.querySelector('.mix-grid').append(tile);
   if(free){const name=document.createElement('div');name.className='name';name.textContent=finishName(look);if(look==='classic'){const tag=document.createElement('span');tag.className='default';tag.textContent='DEFAULT';name.append(tag);}tile.append(name);}
   else {const parts=document.createElement('div');parts.className='parts';for(const part of ['body','buttons','screen','effect']){const line=document.createElement('div'),label=document.createElement('b');label.textContent=part[0].toUpperCase()+part.slice(1);line.append(label,document.createTextNode(partName(part,look[part])));parts.append(line);}tile.append(parts);}
   let stop;stop=mountLookPreview(art,{...(free?{finish:look}:{look}),layout:'classic',interactive:false,time:3200,onLayout:()=>requestAnimationFrame(()=>{stop?.();resolve();})});
  })));await document.fonts.ready;
 },{items,free});await (await page.$('.mix-sheet')).screenshot({path:path.join(out,free?'free-lineup.png':'mix-examples.png')});}
 await render(mixes);await render(['classic','brick','graphite','snow','sand','slate','olive'],true);await fs.rm(path.join(out,'free-lineup-brick-first.png'),{force:true});
 console.log('Wrote three guide PNGs. Classic is marked DEFAULT; the Brick-first alternative is removed.');
}finally{for(const fn of cleanup.reverse())await fn();}
