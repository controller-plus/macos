import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {studioBrowser,studioPage} from './support/studio-browser.mjs';
test('desktop painter keeps effects below wheel, flight, Remote and compact controls',{timeout:180000},async t=>{
 const browser=await studioBrowser(t),{page}=await studioPage(t,browser,1200,900);
 const result=await page.evaluate(async()=>{
  const {mountLookPreview}=await import('/web/look-preview.mjs'),{FINISHES}=await import('/web/look-model.mjs'),{previewTheme}=await import('/web/look-themes.mjs'),{paintFinish}=await import('/sdk/web/gamepad-paint.mjs'),{previewRemote}=await import('/web/look-remote-layout.mjs'),{remoteBacking}=await import('/sdk/web/remote-layout.mjs');
  const {mixTheme,EFFECTS}=await import('/sdk/web/look-mix.mjs');
  const errors=[];let cases=0,samples=0,printedSamples=0,oldFailures=0,bodyChanges=0;
  let textCanvas=null,textMask=null;const originalText=CanvasRenderingContext2D.prototype.fillText,originalClear=CanvasRenderingContext2D.prototype.clearRect;
  CanvasRenderingContext2D.prototype.clearRect=function(...args){originalClear.apply(this,args);if(this.canvas===textCanvas){textMask.resetTransform();originalClear.apply(textMask,args);}};
  CanvasRenderingContext2D.prototype.fillText=function(...args){originalText.apply(this,args);if(this.canvas===textCanvas && /^#[0-9a-f]{6}$/i.test(this.fillStyle)){textMask.setTransform(this.getTransform());for(const k of ["font","textAlign","textBaseline","letterSpacing"])textMask[k]=this[k];textMask.fillStyle="#fff";originalText.apply(textMask,args);}};
  const configurations=[{mode:'gamepad',layout:'classic'},{mode:'gamepad',layout:'full'},{mode:'gamepad',layout:'two'},{mode:'gamepad',layout:'stick'},{mode:'gamepad',layout:'compact',view:{move:'dpad'}},{mode:'gamepad',layout:'compact',view:{move:'stick'}},{mode:'wheel'},{mode:'flight'},{mode:'remote',hand:'right',remoteButtons:'2',remoteStick:true},{mode:'remote',hand:'left',remoteButtons:'2',remoteStick:true}];
  for(const finish of [...FINISHES.filter(id=>previewTheme(id).fx!=='none'),...EFFECTS.filter(id=>id!=='none').map(id=>'mix:'+id)])for(const config of configurations)for(const held of [false,true]){
   const size=config.mode==='remote'?[390,720]:[720,330],pair=[];
   for(const effects of [false,true]){
    const host=document.createElement('div');host.style.cssText=`position:fixed;left:0;top:0;width:${size[0]}px;height:${size[1]}px`;document.body.append(host);let geometry,stop;
    await new Promise(resolve=>{stop=mountLookPreview(host,{...config,finish,...(finish.startsWith('mix:')?{look:{body:'atomic',buttons:'sunflower',screen:'paper',effect:finish.slice(4)}}:{}),effects,interactive:false,time:3200,onLayout:g=>{geometry=g;requestAnimationFrame(()=>requestAnimationFrame(resolve));}});if(!effects){textCanvas=host.querySelector(".preview-art");const mask=document.createElement("canvas");mask.width=Math.round(size[0]*Math.min(devicePixelRatio,2));mask.height=Math.round(size[1]*Math.min(devicePixelRatio,2));textMask=mask.getContext("2d");}else textCanvas=null;stop.monitor({axes:[0,0,0,0],buttons:Array.from({length:16},(_,i)=>held&&i===0?1:0)});});
    pair.push({host,stop,g:geometry,canvas:host.querySelector('.preview-art'),mask:!effects?textMask.canvas:null});
   }
   const {l,v,dpr}=pair[0].g,points=pair[0].g.targets.map(t=>[t.id,...t.center]);
   if(config.mode==='gamepad') {points.push(['lcd',l.lcd[0]+20,l.lcd[1]+20],['bezel',l.lcd[0]+5,l.lcd[1]+l.lcd[3]/2],['dish',...l.face]);if(l.hasDpad)points.push(['dpad-recess',l.dpad[0]+l.recess*.85,l.dpad[1]]);for(const c of [l.leftStick,l.rightStick].filter(Boolean))points.push(['well',c[0]+l.well*.9,c[1]]);}
   else if(config.mode==='remote'){for(const [n,b]of remoteBacking(previewRemote(l.width,l.height,config),l.width,l.height,config.hand).entries())points.push([['header','aim','deck','center','view','motion','menu','brand'][n],b.x+b.width/2,b.y+b.height/2]);}
   else {points.push(['lcd',l.glass.x+16,l.glass.y+16]);for(const name of ['select','start','menu','center'])points.push([name,...l[name].center]);if(config.mode==='wheel'){for(const name of ['gas','brake']){const r=l[name];points.push([name,r.x+r.w/2,r.y+r.h/2]);}points.push(['rim',l.cx,l.cy-l.R+10],['hub',l.cx,l.cy]);}else{points.push(['lever',l.lever.x+l.lever.w/2,l.lever.y+l.lever.h],['attitude',l.cx,l.cy]);}}
   const off=pair[0].canvas.getContext('2d'),on=pair[1].canvas.getContext('2d');
   for(const [id,x,y]of points){const px=Math.round((v.x+x*v.scale)*dpr),py=Math.round((v.y+y*v.scale)*dpr);if(px<1||py<1||px>=pair[0].canvas.width-1||py>=pair[0].canvas.height-1)continue;const a=off.getImageData(px-1,py-1,3,3).data,b=on.getImageData(px-1,py-1,3,3).data;samples++;if(a.some((v,i)=>v!==b[i]))errors.push({finish,config,held,id});}
   const a=off.getImageData(0,0,pair[0].canvas.width,pair[0].canvas.height).data,b=on.getImageData(0,0,pair[0].canvas.width,pair[0].canvas.height).data;if(a.some((v,i)=>v!==b[i]))bodyChanges++;
   const ink=pair[0].mask.getContext('2d').getImageData(0,0,pair[0].canvas.width,pair[0].canvas.height).data;// Sample solid ink interiors; the antialiased boundary blends with the body behind it.
   const stride=pair[0].canvas.width*4;for(let i=stride+7;i<ink.length-stride-4;i+=4)if([-stride-4,-stride,-stride+4,-4,0,4,stride-4,stride,stride+4].every(d=>ink[i+d]===255)){printedSamples++;if(a[i-3]!==b[i-3]||a[i-2]!==b[i-2]||a[i-1]!==b[i-1]||a[i]!==b[i]){errors.push({finish,config,held,id:'printed lettering',pixel:(i-3)/4,off:[...a.slice(i-3,i+1)],on:[...b.slice(i-3,i+1)]});break;}}
   // Negative control: the former studio drew this same effect over the completed controls.
   if(config.mode==='gamepad'&&held&&['lava','galaxy','crystal'].includes(finish)){off.setTransform(dpr*v.scale,0,0,dpr*v.scale,dpr*v.x,dpr*v.y);paintFinish(off,l,{...previewTheme(finish),texture:null,split:null},finish,3200);for(const [,x,y]of points){const px=Math.round((v.x+x*v.scale)*dpr),py=Math.round((v.y+y*v.scale)*dpr);if(px<0||py<0||px>=pair[0].canvas.width||py>=pair[0].canvas.height)continue;const a=off.getImageData(px,py,1,1).data,b=on.getImageData(px,py,1,1).data;if(a.some((v,i)=>v!==b[i]))oldFailures++;}}
   cases++;pair.forEach(p=>{p.stop();p.host.remove();});
  }
  CanvasRenderingContext2D.prototype.fillText=originalText;CanvasRenderingContext2D.prototype.clearRect=originalClear;
  return {cases,samples,printedSamples,bodyChanges,oldFailures,errors:errors.slice(0,25),errorCount:errors.length};
 });
 console.log(JSON.stringify(result));assert.equal(result.errorCount,0);assert(result.bodyChanges>0);assert(result.oldFailures>0,'the old paint order must fail the same pixel checks');
});

test('button sparks stay on the body in every controller shape',{timeout:90000},async t=>{
 const browser=await studioBrowser(t),{page}=await studioPage(t,browser,1200,900);
 const result=await page.evaluate(async()=>{
  const {mountLookPreview}=await import('/web/look-preview.mjs');let samples=0,cases=0,bodyChanges=0;const errors=[];
  for(const mode of ['classic','full','two','stick','compact','wheel','flight','remote'])for(const pixelFX of ['pixels','stars','hearts','coins']){
   const config=['wheel','flight','remote'].includes(mode)?{mode}:{mode:'gamepad',layout:mode};const pair=[];
   for(const on of [false,true]){const host=document.createElement('div');host.style.cssText=`position:fixed;top:0;left:0;width:${mode==='remote'?390:720}px;height:${mode==='remote'?720:330}px`;document.body.append(host);let g,stop;await new Promise(resolve=>{stop=mountLookPreview(host,{...config,finish:'classic',effects:false,pixelFX:on?pixelFX:'off',interactive:false,remoteButtons:'2',onLayout:value=>{g=value;requestAnimationFrame(()=>requestAnimationFrame(resolve));}});stop.monitor({axes:[0,0,0,0],buttons:Array.from({length:16},(_,i)=>i===0?1:0)});});pair.push({host,stop,g});}
   pair[1].host.dispatchEvent(new Event('preview-press'));await new Promise(r=>setTimeout(r,240));
   const canvases=pair.map(p=>p.host.querySelector('canvas')),contexts=canvases.map(c=>c.getContext('2d')),{v,dpr,targets}=pair[0].g;
   for(const target of targets){const [x,y]=target.center,px=Math.round((v.x+x*v.scale)*dpr),py=Math.round((v.y+y*v.scale)*dpr);if(px<1||py<1||px>=canvases[0].width-1||py>=canvases[0].height-1)continue;const [a,b]=contexts.map(c=>c.getImageData(px-1,py-1,3,3).data);samples++;if(a.some((v,i)=>v!==b[i]))errors.push({mode,pixelFX,id:target.id,off:[...a.slice(16,20)],on:[...b.slice(16,20)]});}
   const [a,b]=contexts.map(c=>c.getImageData(0,0,canvases[0].width,canvases[0].height).data);if(a.some((v,i)=>v!==b[i]))bodyChanges++;
   cases++;pair.forEach(p=>{p.stop();p.host.remove();});
  }
  return {cases,samples,bodyChanges,errors};
 });console.log(JSON.stringify(result));assert.deepEqual(result.errors,[]);assert(result.bodyChanges>0,'visible sparks were exercised');
});
