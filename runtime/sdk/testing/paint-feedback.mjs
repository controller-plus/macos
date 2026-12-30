// Runs in a browser context. Both the SDK and the desktop preview use this pixel contract.
// Sample only each fitting's own outline, with body effects on at a fixed animation time.
export async function heldFeedbackMatrix({desktop=false,capture=false}={}){
 const paint=await import('/sdk/web/gamepad-paint.mjs'),layout=await import('/sdk/web/gamepad-layout.mjs'),hardware=await import('/sdk/web/wheel-flight-paint.mjs');
 const {FINISHES}=await import('/sdk/web/finish-catalogue.mjs'),{NEUTRAL,STANDARD_LABELS}=await import('/sdk/src/controls.mjs'),{surfaceLayout,gamepadInstruments}=await import('/sdk/web/surface-layout.mjs');
 const preview=desktop?await import('/web/look-preview.mjs'):null,remote=desktop?await import('/sdk/web/remote-layout.mjs'):null;
 const {circle,pill,roundRect,bodyPath}=paint;
 const variants=[{name:'classic',layout:'classic'},{name:'two-sticks',layout:'full',complete:true},{name:'stacked',layout:'full',complete:true,triggers:'stacked',triggerStyle:'stacked'},
  {name:'one-stick',layout:'stick',analog:true},{name:'two-buttons',layout:'two',twoButtons:true},
  ...['dpad','stick','none'].map(move=>({name:'compact-'+move,layout:'compact',view:{move,buttons:[{id:'face.south',label:'A'},{id:'face.east',label:'B'}],start:true},compact:{move,buttons:[{id:'face.south',label:'A'},{id:'face.east',label:'B'}],start:true}})),
  ...(!desktop?[{name:'console',console:true}]:[]),{name:'wheel',mode:'wheel'},...(!desktop?[{name:'wheel-springs',mode:'wheel',gasStays:false}]:[]),{name:'flight',mode:'flight'},
  ...(desktop?['left','right'].map(hand=>({name:'remote-'+hand,mode:'remote',hand,remoteButtons:'2',remoteStick:true})):[])];
 let cases=0,controls=0,pixels=0;const errors=[],minimum={},counts={};
 /** The four directions of a D-pad: only the arm that is pressed lights up. */
 function cross(add,center,arm){
  for(const [name,angle]of [['up',-90],['down',90],['left',180],['right',0]]){const p=new Path2D();p.addPath(roundRect(arm*.2,-arm*.3,arm*.75,arm*.6,2),new DOMMatrix().translate(...center).rotate(angle));add('dpad.'+name,p);}
 }
 function masks(l,mode,config){
  const out=[],add=(id,path,cut=null)=>out.push({id,path,cut});
  if(mode==='remote'){
   const r=remote.remoteLayout(l.width,l.height,{hand:config.hand,buttons:2,stick:true});
   for(const [name,c]of Object.entries(r.controls))add(name==='stick'?'stick.left':name==='a'?'face.south':'face.east',circle(c.x,c.y,c.size*(name==='stick'?.31:.5)));
   const keys=remote.remoteSmallKeys(r,config.hand);for(const name of ['center','menu']){const k=keys[name];add(name,roundRect(k.x,k.y,k.width,k.height,k.height/2));}return out;
  }
  if(['wheel','flight'].includes(mode)){
   for(const [id,x,y,r]of l.keys)add(id,circle(x,y,r));
   for(const [i,r]of l.ends.entries())add('shoulder.'+(i?'right':'left'),roundRect(r.x,r.y,r.w,r.h,15));
   cross(add,l.cross.center,l.cross.arm);
   if(mode==='flight'){
    add('fire',circle(l.fire.x,l.fire.y,l.fire.r));add('throttle',roundRect(l.well.x+l.well.w/2-44,l.lever.y+l.lever.h-24,88,48,20));
   }else{
    add('brake',roundRect(l.brake.x,l.brake.y+20,l.brake.w,l.brake.h-20,20));
    // The gas that stays stands at the top of its slot while it is held at full.
    add('gas',l.gasStays?roundRect(l.gas.x,l.gas.y,l.gas.w,l.gasPlate,18):roundRect(l.gas.x,l.gas.y+20,l.gas.w,l.gas.h-20,20));
   }
   for(const name of ['select','start'])add(name,pill(l[name].center,60,24));for(const name of ['menu','center'])add(name,circle(...l[name].center,20));return out;
  }
  l.faces.forEach((c,i)=>{if(c)add(layout.FACE_IDS[i],circle(...c,l.faceRadius));});
  for(const [i,c]of [l.leftStick,l.rightStick].entries())if(c)add('stick.'+(i?'right':'left'),circle(...c,l.cap));
  if(l.hasDpad)cross(add,l.dpad,l.arm);
  for(const [name,c]of [['select',l.select],['start',l.start]])if(c)add(name,pill(c,l.pillLength,l.pillThickness,layout.PILL_ANGLE));add('menu',circle(...l.menu,l.menuRadius));
  if(!['console','compact'].includes(l.kind))for(const left of [true,false]){
   add('shoulder.'+(left?'left':'right'),layout.shoulderPath(l,left,false),bodyPath(l));
   if(l.triggers&&l.triggerStyle==='stacked')add('trigger.'+(left?'left':'right'),layout.shoulderPath(l,left,true),bodyPath(l));
   else if(l.kind==='complete'&&l.triggerStyle==='inner'){const tr=layout.innerTrigger(l,left);add('trigger.'+(left?'left':'right'),pill(tr.center,tr.length,tr.thickness,tr.angle));}
  }return out;
 }
 const idle=NEUTRAL(),held={...NEUTRAL(),buttons:Array(16).fill(1),menu:true,center:true};
 for(const finish of FINISHES)for(const config of variants){
  const mode=config.mode||'gamepad',W=mode==='remote'?320:720,H=mode==='remote'?600:330,t=paint.padTheme(finish);
  const canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;const ctx=canvas.getContext('2d',{willReadFrequently:true});
  let l,v,stop,host;
  async function draw(input){
   if(desktop){
    if(!host){host=document.createElement('div');host.style.cssText=`position:fixed;top:0;left:0;width:${W}px;height:${H}px`;document.body.append(host);}
    await new Promise(resolve=>{
     if(!stop)stop=preview.mountLookPreview(host,{...config,mode,finish,interactive:false,time:3200,onLayout:g=>{l=g.l;v=g.v;queueMicrotask(resolve);}});
     else {stop.onFrame=null;}
     stop.monitor(input);requestAnimationFrame(()=>requestAnimationFrame(resolve));
    });
    ctx.reset();ctx.drawImage(host.querySelector('canvas'),0,0,W,H);return ctx.getImageData(0,0,W,H).data;
   }
   ctx.reset();ctx.fillStyle='#0a0912';ctx.fillRect(0,0,W,H);
   if(['wheel','flight'].includes(mode)){
    l=surfaceLayout(W,H,{},mode,config);v={scale:l.scale,x:0,y:0};ctx.scale(v.scale,v.scale);hardware.paintHardwareStatic(ctx,l,t,hardware.decorateHardware(ctx,l,t,finish,3200));
    const down=input===held,s={steer:0,gas:down?1:0,brake:down&&mode==='wheel'?1:0,roll:0,pitch:0,throttle:0,fire:down,keys:new Set(down?[...layout.FACE_IDS,"shoulder.left","shoulder.right","dpad.up","dpad.down","dpad.left","dpad.right"]:[]),held:new Set(down?["gas","lever"]:[]),select:down,start:down,menu:down,center:down};
    hardware.paintHardwareDynamic(ctx,l,t,s,{name:'TEST',connected:true,instruments:gamepadInstruments(null)},3200,()=>hardware.paintWheelRim(ctx,l),mode === "flight" ? {...STANDARD_LABELS, "face.south": "FIRE"} : STANDARD_LABELS);
   }else{
    l=layout.padLayout({...config,screen:layout.padScreenFit(W,H,{},config.console)});v=layout.padViewport(W,H,l);ctx.setTransform(v.scale,0,0,v.scale,v.x,v.y);
    paint.paintShoulders(ctx,l,t,input.buttons);paint.paintShell(ctx,l,t,finish,()=>paint.paintEffects(ctx,l,t,finish,3200));paint.paintControls(ctx,l,t,input,STANDARD_LABELS,!!input.menu);paint.paintLCD(ctx,l,t,{name:'TEST'});
   }
   return ctx.getImageData(0,0,W,H).data;
  }
  const before=await draw(idle),after=await draw(held),mask=document.createElement('canvas');mask.width=W;mask.height=H;const m=mask.getContext('2d',{willReadFrequently:true});
  for(const {id,path,cut}of masks(l,mode,config)){
   m.reset();m.setTransform(v.scale,0,0,v.scale,v.x,v.y);m.fillStyle='#fff';m.fill(path);if(cut){m.globalCompositeOperation='destination-out';m.fill(cut);}
   const a=m.getImageData(0,0,W,H).data;let total=0,changed=0,lit=0;
   for(let n=0;n<a.length;n+=4)if(a[n+3]===255){total++;const delta=[0,1,2].map(k=>after[n+k]-before[n+k]);if(Math.max(...delta.map(Math.abs))>=12)changed++;if(delta[0]*.2126+delta[1]*.7152+delta[2]*.0722>=12)lit++;}
   const ratio=changed/total,light=lit/total;controls++;pixels+=total;counts[id]=(counts[id]||0)+1;minimum[id]=Math.min(minimum[id]??1,ratio);
   if(total<10||ratio<.06)errors.push({finish,layout:config.name,id,pixels:total,changed:ratio,lit:light});
  }
  if(capture&&['lava','galaxy'].includes(finish)&&['two-sticks','wheel','flight','remote-left','remote-right'].includes(config.name)){
   const sheet=document.createElement('canvas');sheet.width=W*2;sheet.height=H+32;const c=sheet.getContext('2d');c.fillStyle='#0a0912';c.fillRect(0,0,sheet.width,sheet.height);c.fillStyle='#f4f1ff';c.font='14px system-ui';c.fillText('Idle',12,22);c.fillText('Held',W+12,22);
   for(const [i,data]of [before,after].entries()){const frame=document.createElement('canvas');frame.width=W;frame.height=H;frame.getContext('2d').putImageData(new ImageData(data,W,H),0,0);c.drawImage(frame,i*W,32);}
   (window.feedbackPictures??={})[finish+'-'+config.name]=sheet.toDataURL().split(',')[1];
  }
  stop?.();host?.remove();cases++;
 }
 return {cases,controls,pixels,counts,minimum,errorCount:errors.length,errors};
}
