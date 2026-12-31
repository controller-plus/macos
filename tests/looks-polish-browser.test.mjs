import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {studioBrowser,studioPage,clickWhenReady,openLine} from './support/studio-browser.mjs';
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
 // Each line's pictures at the size they have when it is open.
 const sizes=await page.$$eval('.pick .picture-choices',es=>Object.fromEntries(es.map(e=>{const line=e.closest('.pick');line.open=true;const width=e.clientWidth;line.open=false;return [e.dataset.choice,width];})));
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
   root.style.width=(sizes[id]||sizes.layout)+24+'px';root.style.maxHeight='none';root.className='look-fields pick-pop';let classic;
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
   const root=document.createElement('div');root.id='structure-pixel-sample';root.className='look-fields pick-pop';root.style.cssText=`position:fixed;left:0;top:0;max-height:none;border:0;padding:0;width:${sizes[id]||sizes.layout}px;z-index:10000;background:#15121f;--mode:#ff5a5f`;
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

test('the Look row keeps every finish and the whole mixer in reach at three window sizes',{timeout:120000},async t=>{
 const c=await fixture(t),{page,p}=c;let current=matchedLook('lava');const report=()=>p.frame({type:'settings',settings:mixSettings(current)});report();p.frame({type:'status',pro:true,settingsKeys:mixSettings().map(r=>r.id)});
 p.ws.on('message',data=>{const f=JSON.parse(data);if(f.type==='settings'&&f.set){current=candidateLook(mixSettings(current),f.set);report();}});
 await page.waitForSelector('.mix-panel');
 const shown=()=>page.$$eval('.shelf-chip',es=>es.filter(e=>e.checkVisibility()).map(e=>[e.dataset.shelf,e.getAttribute('aria-selected')]));
 assert.deepEqual(await shown(),[['free','true'],['mix-match','false']],'two choices: the finishes, or Mix and match');
 const wanted=FINISH_SHELVES.flatMap(s=>s.finishes),cases=[];
 for(const [width,height]of [[1024,700],[1280,900],[1680,1050]]){
  await page.setViewport({width,height});await pause(100);
  for(const id of ['free','mix-match']){await clickWhenReady(page,`.shelf-chip[data-shelf="${id}"]`);await pause(80);const state=await page.evaluate(async id=>{
    // In reach: scrolled to, inside the window and nothing over it.
    const reachable=async e=>{e.scrollIntoView({block:'center',inline:'center'});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return r.width>0&&r.height>0&&r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&(hit===e||e.contains(hit));};
    const items=[...document.querySelectorAll(id==='mix-match'?'.mix-panel .mix-field,.mix-panel .mix-actions':'.finish-gallery .finish-tile')],missed=[];
    for(const item of items)if(!await reachable(item))missed.push(item.dataset.finish||item.className);
    return {id,missed,ids:items.map(e=>e.dataset.finish),rows:id==='free'?new Set(items.map(e=>e.offsetTop)).size:null,wide:document.documentElement.scrollWidth-innerWidth};
   },id);cases.push({width,height,id,missed:state.missed,rows:state.rows});
   assert.deepEqual(state.missed,[],JSON.stringify(cases.at(-1)));assert(state.wide<=0,'the page never scrolls sideways');
   if(id==='free'){assert.deepEqual(state.ids.filter(x=>wanted.includes(x)),wanted,'every finish is in the row');assert.equal(state.rows,1,'one row');}
  }
  await openLine(page,'.pick .mix-field [data-help-id=look-effect], .mix-field [data-help-id=look-effect]');await page.$eval('.mix-field [data-help-id=look-effect]',e=>e.click());await page.waitForSelector('.help-pop');if(out)await page.screenshot({path:out+`/look-${width}x${height}.png`});await page.keyboard.press('Escape');
  // What the owner opened last stays open.
  assert.deepEqual(await shown(),[['free','false'],['mix-match','true']]);
 }
 await clickWhenReady(page,'.shelf-chip[data-shelf=free]');await clickWhenReady(page,'[data-finish=tangerine]');await until(()=>current.body==='tangerine');await page.waitForSelector('[data-finish=tangerine][aria-checked=true]');
 // A finish chosen on the phone itself is the chosen one here too.
 current=matchedLook('lava');report();await page.waitForSelector('[data-finish=lava][aria-checked=true]');assert.equal(await page.$$eval('[data-finish][aria-checked=true]',es=>es.length),1);
 await record('look-rail',cases);
});

test('mix strips: visible effects, and tiles told apart by picture or name, on all seven free bodies',{timeout:120000},async t=>{
 const {page,p}=await fixture(t);p.frame({type:'settings',settings:mixSettings()});p.frame({type:'status',pro:true,settingsKeys:mixSettings().map(r=>r.id)});await page.waitForSelector('.mix-panel');if(await page.$('.shelf-chip'))await clickWhenReady(page,'.shelf-chip[data-shelf=mix-match]');
 const result=await page.evaluate(async()=>{
  const {createLookStudio}=await import('/web/look-studio.mjs'),{matchedLook,mixRows,finishOf}=await import('/sdk/web/look-mix.mjs'),{FINISHES,finishName}=await import('/sdk/web/finish-catalogue.mjs');
  const painted=async side=>{while(side.querySelector('.mix-panel').getAttribute('aria-busy')!=='false')await new Promise(r=>setTimeout(r,5));};
  const errors=[],effectArtMinimum={},bodyImages={};const same={};let pairs=0;const root=document.createElement('div');root.className='hero';root.style.cssText='position:fixed;top:0;left:0;width:260px;height:700px;background:#0a0912';document.body.append(root);
  for(const body of ['classic','brick','graphite','snow','sand','slate','olive']){
   const look={...matchedLook(body),buttons:'tangerine',effect:'none'},side=document.createElement('aside'),inspector=document.createElement('div');side.className='look-side';inspector.className='inspector';root.replaceChildren(side,inspector);
   const {stop}=createLookStudio({phone:{id:'chip-'+body,settings:[{id:'finish',title:'Finish',value:finishOf(look),options:FINISHES.map(id=>[id,finishName(id)])},...mixRows(look)],pro:true},side,inspector,preview(){},set(){},offer(){}});await painted(side);
   for(const group of side.querySelectorAll('[data-part]')){const part=group.dataset.part,tiles=[...group.querySelectorAll('.mix-tile')];const images=tiles.map(tile=>{const source=tile.querySelector('canvas'),c=document.createElement('canvas');c.width=68;c.height=42;const ctx=c.getContext('2d');ctx.fillStyle=getComputedStyle(source).backgroundColor==='rgba(0, 0, 0, 0)'?'#211c2e':getComputedStyle(source).backgroundColor;ctx.fillRect(0,0,68,42);ctx.drawImage(source,0,0,68,42);return {id:tile.dataset.value,name:tile.querySelector('span')?.textContent.trim(),data:ctx.getImageData(0,0,68,42).data};});
    if(part==='effect'){
     bodyImages[body]=Array.from(images.find(i=>i.id==='none').data);
     for(const [aId,bId]of [['none','sheen'],['none','neon'],['sheen','neon']]){
      const a=images.find(i=>i.id===aId),b=images.find(i=>i.id===bId);let changed=0;
      // The name is text under the picture. These three effects must differ in the picture too.
      for(let n=0;n<68*42*4;n+=4)if(Math.max(...[0,1,2].map(k=>Math.abs(a.data[n+k]-b.data[n+k])))>=12)changed++;
      const ratio=changed/(68*42),key=aId+'/'+bId;effectArtMinimum[key]=Math.min(effectArtMinimum[key]??1,ratio);if(ratio<.04)errors.push({body,part,a:aId,b:bId,ratio,reason:'effect picture'});
     }
    }
    for(let i=0;i<images.length;i++)for(let j=i+1;j<images.length;j++){const a=images[i],b=images[j];let changed=0;for(let n=0;n<a.data.length;n+=4)if(Math.max(...[0,1,2].map(k=>Math.abs(a.data[n+k]-b.data[n+k])))>=12)changed++;const ratio=changed/(68*42);pairs++;if(ratio<.03){same[part]=(same[part]||0)+1;if(!a.name||a.name===b.name)errors.push({body,part,a:a.id,b:b.id,name:a.name,ratio});}} // Some parts have exactly the same paint: their names tell them apart.
   }stop();
  }
  const custom='#ffffff,#000000,#000000,#000000',look={...matchedLook('slate'),buttons:custom},side=document.createElement('aside'),inspector=document.createElement('div');side.className='look-side';inspector.className='inspector';root.replaceChildren(side,inspector);
  const {stop}=createLookStudio({phone:{id:'custom-contrast',settings:[{id:'finish',title:'Finish',value:'mix',options:FINISHES.map(id=>[id,finishName(id)])},...mixRows(look)],pro:true},side,inspector,preview(){},set(){},offer(){}});await painted(side);
  const own=[...side.querySelectorAll('[data-part=buttons] .mix-tile')].find(e=>e.dataset.value===custom).querySelector('canvas'),well=Array.from(own.getContext('2d').getImageData(44,44,1,1).data);stop();
  if((well[0]+well[1]+well[2])/3<120)errors.push({reason:'dark custom buttons need a light backing',well});
  root.remove();const distinctBodies=new Set(Object.values(bodyImages).map(a=>JSON.stringify(a))).size;if(distinctBodies!==7)errors.push({reason:'effect tiles did not follow the chosen body',distinctBodies});return {pairs,same,effectArtMinimum,distinctBodies,customBackingPixel:well,errorCount:errors.length,errors};
 });await record('mix-tiles',result);assert.equal(result.errorCount,0);
});

test('Mix and match is painted only while it is open, and a page drawn again already has its pictures',{timeout:60000},async t=>{
 const {page,p}=await fixture(t);p.frame({type:'settings',settings:mixSettings()});p.frame({type:'status',pro:true,settingsKeys:mixSettings().map(r=>r.id)});await page.waitForSelector('.mix-panel');
 const chips=()=>page.$$eval('.mix-tile canvas',all=>[all.length,all.filter(c=>c.width===160&&c.height===84).length]);
 const [count,before]=await chips();assert.ok(count>60);assert.equal(before,0);
 await clickWhenReady(page,'.shelf-chip[data-shelf=mix-match]');await page.waitForSelector('.mix-panel[aria-busy=false]');assert.deepEqual(await chips(),[count,count]);
 // The page is drawn again (another delay setting from the phone): the pictures are there in the same moment.
 const redrawn=page.evaluate(()=>new Promise(done=>{const old=document.querySelector('.mix-panel');new MutationObserver((_,o)=>{const now=document.querySelector('.mix-panel');if(now&&now!==old){o.disconnect();done([...now.querySelectorAll('.mix-tile canvas')].filter(c=>c.width!==160).length);}}).observe(document.getElementById('stage-phone'),{childList:true,subtree:true});}));
 p.frame({type:'settings',settings:mixSettings().map(r=>r.id==='effects'?{...r,value:r.value==='on'?'off':'on'}:r)});p.frame({type:'status',pro:false,settingsKeys:mixSettings().map(r=>r.id)});assert.equal(await redrawn,0);
});

test('the first page waits for what this computer allows: no tab is off for a moment, and the first click counts',{timeout:60000},async t=>{
 const {page}=await fixture(t);
 await page.evaluateOnNewDocument(()=>{
  const add=WebSocket.prototype.addEventListener;WebSocket.prototype.addEventListener=function(type,fn,...rest){return add.call(this,type,type!=='message'?fn:e=>{let f;try{f=JSON.parse(e.data);}catch{}if(f?.type==='desktop-status')setTimeout(()=>fn(e),700);else fn(e);},...rest);};
  window.off=[];addEventListener('DOMContentLoaded',()=>new MutationObserver(()=>{for(const b of document.querySelectorAll('.mode-tile:disabled'))window.off.push(b.dataset.mode);}).observe(document.body,{childList:true,subtree:true}));
 });
 await page.reload({waitUntil:'load'});await page.waitForSelector('.mode-tile[data-mode=deck]');
 await page.evaluate(()=>document.querySelector('.mode-tile[data-mode=deck]').click());await page.waitForSelector('.mode-tile.on[data-mode=deck]',{timeout:5000});
 assert.deepEqual(await page.evaluate(()=>window.off),[]);
});
