#!/usr/bin/env node
// Guide crops from the real studio, at 2x. Run with an explicit output directory.
import fs from 'node:fs/promises';
import path from 'node:path';
import {studioBrowser,studioPage,clickWhenReady} from '../tests/support/studio-browser.mjs';
import {pause} from '../tests/support/desktop-review-fixture.mjs';
import {looksSettings} from '../tests/support/looks-fixture.mjs';
import {mixSettings} from '../tests/support/mix-match-fixture.mjs';
const out=process.argv[2];if(!out)throw Error('Pass the guide output directory.');await fs.mkdir(out,{recursive:true});
const cleanups=[],t={after:fn=>cleanups.push(fn)},browser=await studioBrowser(t);
try{
 const c=await studioPage(t,browser,1680,1050),page=c.page;await page.setViewport({width:1680,height:1050,deviceScaleFactor:2});
 const look={body:'slate',buttons:'tangerine',screen:'amber',effect:'neon'},rows=mixSettings(look),extra=looksSettings.filter(r=>!rows.some(s=>s.id===r.id)&&!r.id.endsWith('-color'));
 for(const id of ['layout','labels'])rows[rows.findIndex(r=>r.id===id)]=looksSettings.find(r=>r.id===id);
 rows.push(...extra);const p=await c.phone({name:'Alex’s iPhone'});p.frame({type:'settings',settings:rows});p.frame({type:'status',pro:true,settingsKeys:rows.map(r=>r.id)});
 c.app.helperMessage({type:'capabilities',os:'macOS',gamepadAvailable:true,gamepadEntitled:true});await c.api({action:'first-minute-dismiss',playerId:p.id});await clickWhenReady(page,'[data-tab=look]');await page.waitForSelector('.mix-panel:not([hidden])');await documentReady();
 async function documentReady(){await page.evaluate(()=>document.fonts.ready);await pause(250);}
 for(const [id,file]of [['layout','layout-tiles.png'],['labels','button-letters-tiles.png']]){
  await page.$eval('[data-choice='+id+']',e=>e.closest('.inspector-field').scrollIntoView({block:'center'}));await documentReady();
  const clip=await page.$$eval('[data-choice='+id+'] .picture-choice',es=>{const boxes=es.map(e=>e.getBoundingClientRect()),x=Math.max(0,Math.min(...boxes.map(b=>b.left))-2),y=Math.max(0,Math.min(...boxes.map(b=>b.top))-2);return {x,y,width:Math.max(...boxes.map(b=>b.right))-x+2,height:Math.max(...boxes.map(b=>b.bottom))-y+2};});
  await page.screenshot({path:path.join(out,file),clip,captureBeyondViewport:false});
 }
 await page.setViewport({width:1200,height:900,deviceScaleFactor:2});await documentReady();
 await page.$eval('.inspector [data-help-id=labels]',e=>e.click());await page.waitForSelector('.help-pop');
 const clip=await page.evaluate(()=>{const a=document.querySelector('[data-choice=labels]').closest('.inspector-field').getBoundingClientRect(),b=document.querySelector('.help-pop').getBoundingClientRect(),x=Math.max(0,Math.min(a.x,b.x)-10),y=Math.max(0,Math.min(a.y,b.y)-10);return {x,y,width:Math.min(innerWidth-x,Math.max(a.right,b.right)-x+10),height:Math.min(innerHeight-y,Math.max(a.bottom,b.bottom)-y+10)};});
 await page.screenshot({path:path.join(out,'help-bubble.png'),clip,captureBeyondViewport:false});await page.keyboard.press('Escape');
 await page.$eval('.inspector',e=>e.scrollTop=0);await documentReady();
 await (await page.$('.look-side')).screenshot({path:path.join(out,'look-rail.png')});
 await page.screenshot({path:path.join(out,'mix-match-studio.png')});
 console.log('Wrote layout-tiles.png, button-letters-tiles.png, help-bubble.png, look-rail.png and mix-match-studio.png at 2x.');
}finally{for(const fn of cleanups.reverse())await fn();}
