import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {studioBrowser,studioPage,clickWhenReady} from './support/studio-browser.mjs';
import {pause,until} from './support/desktop-review-fixture.mjs';
import {looksSettings} from './support/looks-fixture.mjs';
import {mixSettings} from './support/mix-match-fixture.mjs';
import {matchedLook,candidateLook} from '../runtime/sdk/web/look-mix.mjs';
import {FINISH_SHELVES} from '../runtime/sdk/web/finish-catalogue.mjs';
const out=process.env.LOOKS_POLISH_QA_DIR;
async function record(name,result){console.log(name,JSON.stringify(result.errors?{...result,errors:result.errors.slice(0,12)}:result));if(out){await fs.mkdir(out,{recursive:true});await fs.writeFile(out+'/'+name+'.json',JSON.stringify(result,null,2)+'\n');}}
async function fixture(t){const browser=await studioBrowser(t),c=await studioPage(t,browser,1024,700),p=await c.phone({name:'Alex’s iPhone'});c.app.helperMessage({type:'capabilities',os:'macOS',gamepadAvailable:true,gamepadEntitled:true});await c.api({action:'first-minute-dismiss',playerId:p.id});return {...c,p};}

test('structure tiles: Classic colours, accent, and 4% distinct pixels at the actual 1024×700 size in every finish',{timeout:180000},async t=>{
 const {page,p}=await fixture(t);p.frame({type:'settings',settings:looksSettings});p.frame({type:'status',pro:true,settingsKeys:looksSettings.map(r=>r.id)});await page.waitForSelector('[data-choice=layout]');
 const sizes=await page.$$eval('.picture-choices',es=>Object.fromEntries(es.map(e=>[e.dataset.choice,e.clientWidth])));
 const result=await page.evaluate(async sizes=>{
  const {pictureChoices}=await import('/web/picture-choices.mjs'),{FINISHES}=await import('/sdk/web/finish-catalogue.mjs'),{matchedLook}=await import('/sdk/web/look-mix.mjs');
  const choices={layout:['auto','classic','full','stick','two','compact'],triggers:['inner','stacked','off'],'remote-hand':['left','right'],shape:['gamepad','wheel','flight','remote'],labels:['auto','standard','classic'],letters:['standard','classic'],symbols:['auto','standard','classic','playstation'],'remote-buttons':['off','1','2'],'remote-stick':['off','on']};
  const root=document.createElement('div');root.style.cssText='position:fixed;left:5px;top:5px;background:#15121f;z-index:10000;--mode:#ff5a5f';document.body.append(root);
  const settle=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const errors=[],minimum={};let pairs=0,invariantChecks=0;const sizesUsed={};
  function pixels(art){const source=art.querySelector('canvas'),w=Math.round(art.parentElement.clientWidth-14),h=Math.round(art.clientHeight),c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d');ctx.fillStyle='#15121f';ctx.fillRect(0,0,w,h);if(source){const s=Math.min(art.clientWidth/source.width,h/source.height);ctx.drawImage(source,(w-source.width*s)/2,(h-source.height*s)/2,source.width*s,source.height*s);}return {w,h,data:ctx.getImageData(0,0,w,h).data};}
  function diff(a,b){if(a.w!==b.w||a.h!==b.h)throw Error('Tile sizes differ');let changed=0;for(let n=0;n<a.data.length;n+=4)if(Math.max(...[0,1,2].map(k=>Math.abs(a.data[n+k]-b.data[n+k])))>=12)changed++;return changed/(a.w*a.h);}
  for(const [setting,values]of Object.entries(choices)){
   const id=['letters','symbols'].includes(setting)?'labels':setting;
   root.style.width=(sizes[id]||sizes.layout)+'px';root.className='look-fields';let classic;
   for(const finish of FINISHES){const group=pictureChoices({id,title:id,options:values.map(v=>[v,v]),value:values[0],change(){},preview:{finish,look:matchedLook(finish),colour:'#320900',lcdColour:'#000000',mode:'gamepad',layout:'full',view:{completeControls:true}}});const field=document.createElement('div');field.className='inspector-field';field.append(group);root.replaceChildren(field);await settle();
    const arts=[...group.querySelectorAll('.choice-art')].map(pixels);sizesUsed[id]=arts.map(a=>[a.w,a.h]);if(!classic)classic=arts;
    for(let i=0;i<arts.length;i++){invariantChecks++;if(diff(arts[i],classic[i])!==0)errors.push({id,finish,value:values[i],reason:'finish changed structure colours'});for(let j=i+1;j<arts.length;j++){const ratio=diff(arts[i],arts[j]);pairs++;minimum[id]=Math.min(minimum[id]??1,ratio);if(ratio<.04)errors.push({id,finish,a:values[i],b:values[j],ratio});}}
    group.dispose();
   }
  }
  root.remove();return {pairs,invariantChecks,sizesUsed,minimum,settings:Object.entries(choices),errorCount:errors.length,errors};
 },sizes);
 // Also compare the actual HTML tiles, including padding and captions. The canvas invariance
 // checks above establish that these same pictures are used for all 48 phone finishes.
 result.fullTileMinimum={};
 for(const [setting,values]of result.settings){
  const boxes=await page.evaluate(async({setting,values,sizes})=>{
   const id=['letters','symbols'].includes(setting)?'labels':setting,{pictureChoices}=await import('/web/picture-choices.mjs');
   const root=document.createElement('div');root.id='structure-pixel-sample';root.className='look-fields';root.style.cssText=`position:fixed;left:0;top:0;width:${sizes[id]||sizes.layout}px;z-index:10000;background:#15121f;--mode:#ff5a5f`;
   const field=document.createElement('div');field.className='inspector-field';const group=pictureChoices({id,title:id,options:values.map(v=>[v,v]),value:values[0],change(){}});group.querySelectorAll('.on').forEach(e=>e.classList.remove('on'));field.append(group);root.append(field);document.body.append(root);window.stopStructureSample=()=>{group.dispose();root.remove();};
   await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   const bounds=root.getBoundingClientRect();return [...group.children].map(e=>{const r=e.getBoundingClientRect();return {id:e.dataset.value,x:r.x-bounds.x,y:r.y-bounds.y,w:r.width,h:r.height};});
  },{setting,values,sizes});
  const png=await (await page.$('#structure-pixel-sample')).screenshot();
  const comparisons=await page.evaluate(async({png,boxes})=>{
   const img=new Image();img.src='data:image/png;base64,'+png;await img.decode();const w=Math.floor(Math.min(...boxes.map(b=>b.w))),h=Math.floor(Math.min(...boxes.map(b=>b.h)));
   const pixels=boxes.map(b=>{const c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d');ctx.drawImage(img,b.x,b.y,b.w,b.h,0,0,w,h);return ctx.getImageData(0,0,w,h).data;});const pairs=[];
   for(let i=0;i<pixels.length;i++)for(let j=i+1;j<pixels.length;j++){let changed=0;for(let n=0;n<pixels[i].length;n+=4)if(Math.max(...[0,1,2].map(k=>Math.abs(pixels[i][n+k]-pixels[j][n+k])))>=12)changed++;pairs.push({a:boxes[i].id,b:boxes[j].id,ratio:changed/(w*h)});}return pairs;
  },{png:Buffer.from(png).toString('base64'),boxes});
  result.fullTileMinimum[setting]=Math.min(...comparisons.map(p=>p.ratio));for(const pair of comparisons)if(pair.ratio<.04){result.errorCount++;result.errors.push({setting,...pair,reason:'whole tile'});}await page.evaluate(()=>window.stopStructureSample());
 }
 delete result.settings;await record('structure-tiles',result);assert.equal(result.errorCount,0);
});

test('Look shelf chips keep every shelf and the whole mixer in reach at three window sizes',{timeout:120000},async t=>{
 const c=await fixture(t),{page,p}=c;let current=matchedLook('lava');const report=()=>p.frame({type:'settings',settings:mixSettings(current)});report();p.frame({type:'status',pro:true,settingsKeys:mixSettings().map(r=>r.id)});
 p.ws.on('message',data=>{const f=JSON.parse(data);if(f.type==='settings'&&f.set){current=candidateLook(mixSettings(current),f.set);report();}});
 await page.waitForSelector('.mix-panel');assert((await page.$$('.shelf-chip')).length>=8,'Every shelf and Mix and match need a visible navigation chip');assert.equal(await page.$eval('.shelf-chip[aria-selected=true]',e=>e.dataset.shelf),'alive');
 const cases=[];
 for(const [width,height]of [[1024,700],[1280,900],[1680,1050]]){
  await page.setViewport({width,height});await pause(100);
  const ids=await page.$$eval('.shelf-chip',es=>es.map(e=>e.dataset.shelf));assert.equal(ids.at(-1),'mix-match');assert.deepEqual(ids.filter(id=>id!=='my-looks'),[...FINISH_SHELVES.map(s=>s.id),'mix-match']);
  for(const id of ids){await clickWhenReady(page,`.shelf-chip[data-shelf="${id}"]`);await pause(80);const state=await page.evaluate(async id=>{
    // In reach: scrolled to, inside the window and not under the picture, which stays in view.
    const reachable=async e=>{e.scrollIntoView({block:'center'});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return r.width>0&&r.height>0&&r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&(hit===e||e.contains(hit));};
    // The glow behind each tile is decorative and may fade past the shelf's edge onto the page; the
    // shelf's own content must fit, so measure it with the glows set aside.
    for(const g of document.querySelectorAll('.preview-glow'))g.style.display='none';
    const panel=document.querySelector(`[role=tabpanel][data-shelf="${id}"]`),items=id==='mix-match'?[...panel.querySelectorAll('.mix-field,.mix-actions')]:[...panel.querySelectorAll('.finish-tile')];
    let chips=true;for(const chip of document.querySelectorAll('.shelf-chip'))chips=chips&&await reachable(chip);
    let tiles=items.length>0;for(const item of items)tiles=tiles&&await reachable(item);
    // One row of tiles under the picture, wrapping onto a second only when a shelf is long.
    const tops=new Set(items.map(e=>Math.round(e.getBoundingClientRect().top)));
    const across=panel.scrollWidth-panel.clientWidth,scrollV=panel.scrollHeight-panel.clientHeight;for(const g of document.querySelectorAll('.preview-glow'))g.style.display='';
    return {id,chips,tiles,scroll:scrollV,across,rows:id==='mix-match'?null:tops.size,perRow:id==='mix-match'?null:Math.ceil(items.length/tops.size),tilesCount:items.length,pro:panel.querySelectorAll('.pro-tag').length};
   },id);cases.push({width,height,...state});assert(state.chips&&state.tiles,JSON.stringify(cases.at(-1)));assert(state.scroll<=1&&state.across<=1,JSON.stringify(cases.at(-1)));if(id!=='mix-match')assert(state.perRow>=Math.min(4,state.tilesCount)&&state.rows<=3,JSON.stringify(cases.at(-1)));assert.equal(state.pro,['free','my-looks'].includes(id)?0:1);}
  await page.$eval('.mix-field [data-help-id=look-effect]',e=>e.click());await page.waitForSelector('.help-pop');if(out)await page.screenshot({path:out+`/look-${width}x${height}.png`});await page.keyboard.press('Escape');
  // A scroll closes a help note: scroll to the ?, let the page settle, then click it.
  await page.$eval('#stage-phone [data-help-id=shape]',e=>e.scrollIntoView({block:'center'}));await pause(80);await page.$eval('#stage-phone [data-help-id=shape]',e=>e.click());await page.waitForSelector('.help-pop');if(out)await page.screenshot({path:out+`/controls-${width}x${height}.png`});await page.keyboard.press('Escape');
  // The shelf the owner opened last stays open.
  assert.equal(await page.$eval('.shelf-chip[aria-selected=true]',e=>e.dataset.shelf),'mix-match');
 }
 await clickWhenReady(page,'.shelf-chip[data-shelf=pop]');await clickWhenReady(page,'[data-finish=tangerine]');await until(()=>current.body==='tangerine');await page.waitForSelector('[data-finish=tangerine][aria-checked=true]');assert.equal(await page.$eval('.shelf-chip[aria-selected=true]',e=>e.dataset.shelf),'pop');
 // A finish chosen on the phone itself, on another shelf, brings the row to that shelf.
 current=matchedLook('lava');report();await page.waitForFunction(()=>document.querySelector('.shelf-chip[aria-selected=true]')?.dataset.shelf==='alive');
 await clickWhenReady(page,'.shelf-chip[data-shelf=pop]');
 await page.focus('.shelf-chip[data-shelf=pop]');await page.keyboard.press('ArrowRight');assert.equal(await page.$eval('.shelf-chip[aria-selected=true]',e=>e.dataset.shelf),'pastel');await record('look-rail',cases);
});

test('mix strips: visible effects and distinct tiles on all seven free bodies',{timeout:120000},async t=>{
 const {page,p}=await fixture(t);p.frame({type:'settings',settings:mixSettings()});p.frame({type:'status',pro:true,settingsKeys:mixSettings().map(r=>r.id)});await page.waitForSelector('.mix-panel');if(await page.$('.shelf-chip'))await clickWhenReady(page,'.shelf-chip[data-shelf=mix-match]');
 const result=await page.evaluate(async()=>{
  const {createLookStudio}=await import('/web/look-studio.mjs'),{matchedLook,mixRows,finishOf}=await import('/sdk/web/look-mix.mjs'),{FINISHES,finishName}=await import('/sdk/web/finish-catalogue.mjs');
  const errors=[],minimum={},effectArtMinimum={},bodyImages={};let pairs=0;const root=document.createElement('div');root.className='hero';root.style.cssText='position:fixed;top:0;left:0;width:260px;height:700px;background:#0a0912';document.body.append(root);
  for(const body of ['classic','brick','graphite','snow','sand','slate','olive']){
   const look={...matchedLook(body),buttons:'tangerine',effect:'none'},side=document.createElement('aside'),inspector=document.createElement('div');side.className='look-side';inspector.className='inspector';root.replaceChildren(side,inspector);
   const {stop}=createLookStudio({phone:{id:'chip-'+body,settings:[{id:'finish',title:'Finish',value:finishOf(look),options:FINISHES.map(id=>[id,finishName(id)])},...mixRows(look)],pro:true},side,inspector,preview(){},set(){},offer(){}});
   for(const group of side.querySelectorAll('[data-part]')){const part=group.dataset.part,tiles=[...group.querySelectorAll('.mix-tile')];const images=tiles.map(tile=>{const source=tile.querySelector('canvas'),c=document.createElement('canvas');c.width=68;c.height=42;const ctx=c.getContext('2d');ctx.fillStyle=getComputedStyle(source).backgroundColor==='rgba(0, 0, 0, 0)'?'#211c2e':getComputedStyle(source).backgroundColor;ctx.fillRect(0,0,68,42);ctx.drawImage(source,0,0,68,42);return {id:tile.dataset.value,area:tile.offsetWidth*tile.offsetHeight,data:ctx.getImageData(0,0,68,42).data};});
    if(part==='effect'){
     bodyImages[body]=Array.from(images.find(i=>i.id==='none').data);
     for(const [aId,bId]of [['none','sheen'],['none','neon'],['sheen','neon']]){
      const a=images.find(i=>i.id===aId),b=images.find(i=>i.id===bId);let changed=0;
      // The caption is below row 28. These three effects must differ in their picture too.
      for(let n=0;n<68*28*4;n+=4)if(Math.max(...[0,1,2].map(k=>Math.abs(a.data[n+k]-b.data[n+k])))>=12)changed++;
      const ratio=changed/(68*28),key=aId+'/'+bId;effectArtMinimum[key]=Math.min(effectArtMinimum[key]??1,ratio);if(ratio<.04)errors.push({body,part,a:aId,b:bId,ratio,reason:'effect picture'});
     }
    }
    for(let i=0;i<images.length;i++)for(let j=i+1;j<images.length;j++){const a=images[i],b=images[j];let changed=0;for(let n=0;n<a.data.length;n+=4)if(Math.max(...[0,1,2].map(k=>Math.abs(a.data[n+k]-b.data[n+k])))>=12)changed++;const ratio=changed/Math.max(a.area,b.area);pairs++;minimum[part]=Math.min(minimum[part]??1,ratio);if(ratio<.03)errors.push({body,part,a:a.id,b:b.id,ratio});} // 3%: Windows' renderer gives Ice/Fire buttons 3.84%, where only small buttons differ
   }stop();
  }
  const custom='#ffffff,#000000,#000000,#000000',look={...matchedLook('slate'),buttons:custom},side=document.createElement('aside'),inspector=document.createElement('div');side.className='look-side';inspector.className='inspector';root.replaceChildren(side,inspector);
  const {stop}=createLookStudio({phone:{id:'custom-contrast',settings:[{id:'finish',title:'Finish',value:'mix',options:FINISHES.map(id=>[id,finishName(id)])},...mixRows(look)],pro:true},side,inspector,preview(){},set(){},offer(){}});
  const own=[...side.querySelectorAll('[data-part=buttons] .mix-tile')].find(e=>e.dataset.value===custom).querySelector('canvas'),well=Array.from(own.getContext('2d').getImageData(44,44,1,1).data);stop();
  if((well[0]+well[1]+well[2])/3<120)errors.push({reason:'dark custom buttons need a light backing',well});
  root.remove();const distinctBodies=new Set(Object.values(bodyImages).map(a=>JSON.stringify(a))).size;if(distinctBodies!==7)errors.push({reason:'effect tiles did not follow the chosen body',distinctBodies});return {pairs,minimum,effectArtMinimum,distinctBodies,customBackingPixel:well,errorCount:errors.length,errors};
 });await record('mix-tiles',result);assert.equal(result.errorCount,0);
});
