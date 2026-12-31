import { pairingLabel } from "./pairing-language.mjs";
import { paintLCDNotice } from "./lcd-text.mjs";
// Canvas ports of WheelSurface.swift, FlightSurface.swift and SurfaceKit.swift.
// All coordinates are the native 460-unit design; gamepad-paint supplies the materials.
import { shade, circle, roundRect, pill, fill, linear, radial, shadow, inner, drop, text, recess, rubber, keyWell, printName, paintHeld, paintDpad, paintReadout, paintFinish, paintEffects, LINK_COLORS, linkOf, paintSignalDots } from "./gamepad-paint.mjs";
import { mix } from "./finish-catalogue.mjs";
import { BUTTONS } from "../src/controls.mjs";
import { label as lcdLabel, fitSize } from "./surface-paint.mjs";
import { FACE_IDS } from "./gamepad-layout.mjs";
import { isShape, paintFaceShape, paintLeaveMark } from "./face-shapes.mjs";
import { wheelLights, traceDash, tracePod } from "./surface-layout.mjs";
import { advanceKey, paintBigWell, paintBigKey, paintDashReadout, dashLines } from "./cockpit-paint.mjs";
const TAU = Math.PI*2, rad = d => d*Math.PI/180;
const box = r => [r.x,r.y,r.w,r.h];
const rectPath = r => roundRect(...box(r),0);
const inset = (r, dx, dy=dx) => ({x:r.x+dx,y:r.y+dy,w:r.w-2*dx,h:r.h-2*dy});
function stroke(ctx,p,color,width) { ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke(p); }
function grain(ctx,p,b,{seed=7,count=2200,alpha=.035,rule="nonzero"}={}) {
  ctx.save();ctx.clip(p,rule);ctx.globalAlpha=alpha;
  const next = () => {seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed%10000)/10000;};
  for(let i=0;i<count;i++){const x=b.x+next()*b.w,y=b.y+next()*b.h;fill(ctx,circle(x+.7,y+.7,.7),seed%2?"#000":"#fff");}ctx.restore();
}
// `on` is the modules already painted that this one lights and shades. Its shadows never fall
// on the screen around the hardware: that is where the glow is (body-glow.mjs).
function moduleBody(ctx,p,b,t,decorate,on=null) {
  if(on){drop(ctx,p,18,0,t.rim.slice(0,7)+"1a",on);drop(ctx,p,14,8,"#0009",on);}
  linear(ctx,p,[t.top,t.bottom],0,b.y,0,b.y+b.h);
  radial(ctx,p,["#ffffff33","#ffffff00"],b.x+b.w/2,b.y+b.h*.15,Math.max(b.w,b.h)*.6);
  grain(ctx,p,b);inner(ctx,p,5,0,4,t.rim);inner(ctx,p,9,0,-5,"#00000052");
  if(decorate){ctx.save();ctx.clip(p);decorate(ctx,p);ctx.restore();}
}
function metal(ctx,p,b,base="#c4c6cc",angle=0) {
  linear(ctx,p,[shade(base,.32),shade(base,.05),shade(base,-.22),shade(base,.12)],0,b.y,0,b.y+b.h,[0,.35,.7,1]);
  ctx.save();ctx.clip(p);const a=rad(angle),span=Math.hypot(b.w,b.h),cx=b.x+b.w/2,cy=b.y+b.h/2;let seed=11;
  for(let k=-span/2;k<span/2;k+=2.2){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const x=cx-Math.sin(a)*k,y=cy+Math.cos(a)*k;
    ctx.beginPath();ctx.moveTo(x-Math.cos(a)*span,y-Math.sin(a)*span);ctx.lineTo(x+Math.cos(a)*span,y+Math.sin(a)*span);ctx.lineWidth=.8;ctx.strokeStyle=seed%3?"#0000000f":"#ffffff0f";ctx.stroke();}
  ctx.restore();inner(ctx,p,2,0,2,"#ffffff73");inner(ctx,p,3,0,-2,"#0006");
}
function lamp(ctx,r,color,on) {
  const p=roundRect(...box(r),Math.min(r.w,r.h)/2.4),c=on?color:shade(color,-.78);
  if(on)drop(ctx,p,9,0,color);
  linear(ctx,p,[shade(c,on?.55:.2),c,shade(c,-.35)],0,r.y,0,r.y+r.h);inner(ctx,p,1.5,0,1,"#0009");
  fill(ctx,roundRect(r.x+r.w*.18,r.y+r.h*.14,r.w*.64,r.h*.3,2),on?"#ffffff73":"#ffffff1f");
}
function faceKey(ctx,c,r,color,label,labelColor,down=false,neon=false,mixed=false,rim=null) {
  const p=circle(...c,r),base=shade(color,down?-.24:0);drop(ctx,p,down?2:8,down?1:6,"#0000008c");
  ctx.save();ctx.translate(0,down?4:0);
  if(neon){radial(ctx,p,[color+(down?"a6":"38"),"#0b0b10"],...c,r);shadow(ctx,9,0,0,color);stroke(ctx,p,color,r*.09);ctx.shadowColor="transparent";}
  else {radial(ctx,p,[shade(base,down?.12:.35),base,shade(base,-.3)],c[0]-r*.3,c[1]-r*.35,r*1.45,[0,.45,1]);inner(ctx,p,5,0,-3,"#00000059");if(down)inner(ctx,p,7,0,5,"#0007");stroke(ctx,p,shade(base,-.45),1.6);
    const gloss=new Path2D();gloss.ellipse(c[0],c[1]-r*.5,r*.62,r*.36,0,0,TAU);linear(ctx,gloss,[down?"#ffffff40":"#ffffff8c","#ffffff00"],0,c[1]-r*.86,0,c[1]-r*.14);}
  if(mixed)fill(ctx,circle(...c,r*.82),color);
  if(rim)stroke(ctx,p,rim,2);
  if(down)paintHeld(ctx,p,r*.12);
  if(isShape(label))paintFaceShape(ctx,label,c,r,neon?"#fff":labelColor);
  else {const n=[...label].length;text(ctx,label,...c,r*(n>2?Math.min(.62,2.5/n):n>1?.62:1.02),neon?"#fff":labelColor,{fit:r*1.7});}
  ctx.restore();
}
function gear(ctx,c,r,color) {
  const p=new Path2D();for(let i=0;i<16;i++){const a=i*Math.PI/8-Math.PI/2,rr=r*(i%2?.46:.62);for(const offset of [-.36,.36]){const x=c[0]+Math.cos(a+Math.PI/8*offset)*rr,y=c[1]+Math.sin(a+Math.PI/8*offset)*rr;if(!i&&offset<0)p.moveTo(x,y);else p.lineTo(x,y);}}
  p.closePath();p.addPath(circle(...c,r*.2));ctx.fillStyle=color;ctx.fill(p,"evenodd");
}
function crosshair(ctx,c,r,color,width) {
  const p=circle(...c,r);for(const [dx,dy] of [[0,-1],[0,1],[-1,0],[1,0]]){p.moveTo(c[0]+dx*r*.6,c[1]+dy*r*.6);p.lineTo(c[0]+dx*r*1.47,c[1]+dy*r*1.47);}ctx.lineCap="round";stroke(ctx,p,color,width);
}
const deckPath = L => L.practice ? roundRect(...box(L.bezel),16) : traceDash(L,new Path2D());
const platePath = L => roundRect(...box(L.plate),34);
/** The light behind a lever that stays: chevrons from the bottom up to its level (0 to 1). `off` is a
 *  level that is kept but not sent now, because the brake is down. */
function chevrons(ctx,r,level,{off=false,count=9,top="#ffb52e"}={}) {
  const step=r.h/count,w=Math.min(24,r.w/2-8),x=r.x+r.w/2;
  ctx.save();ctx.lineCap="round";ctx.lineJoin="round";
  for(let i=0;i<count;i++){
    const y=r.y+r.h-(i+.5)*step,lit=i+.5<level*count,c=i>=count-2?top:"#3ee86b",p=new Path2D();
    p.moveTo(x-w,y+7);p.lineTo(x,y-6);p.lineTo(x+w,y+7);
    ctx.save();if(lit&&!off)shadow(ctx,9,0,0,c);stroke(ctx,p,lit?off?mix(c,"#000000",.55):c:"#ffffff17",7);ctx.restore();
  }
  ctx.restore();
}
/** L and R: a metal key at each end of the dash, under the index fingers, where the gamepad has its
 *  shoulder keys. Beside the letter the wheel shows a gear down and up, the stick a turn to the side. */
function endKey(ctx,L,t,i,down) {
  const r=L.ends[i],p=roundRect(...box(r),15),out=i?1:-1,x=r.x+r.w/2-out*23*r.w/122,y=r.y+r.h/2,mark=new Path2D();
  ctx.save();ctx.translate(0,down?2:0);
  drop(ctx,p,down?2:6,down?1:4,"#0009");
  metal(ctx,p,r,(t.buttonFX??t.fx)==="none"?"#33333b":mix(t.bumper,"#000000",.3));
  if(down)paintHeld(ctx,p,4);
  text(ctx,i?"R":"L",r.x+r.w/2+out*21*r.w/122,y+.5,30,"#ffffffeb");
  if(L.mode==="wheel"){
    mark.moveTo(x-9,y);mark.lineTo(x+9,y);if(i){mark.moveTo(x,y-9);mark.lineTo(x,y+9);}
    ctx.lineCap="round";stroke(ctx,mark,"#ffffff9e",5);
  }else{mark.moveTo(x+out*11,y);mark.lineTo(x-out*6.6,y-11);mark.lineTo(x-out*6.6,y+11);mark.closePath();fill(ctx,mark,"#ffffff9e");}
  ctx.restore();
}
/** The modules under the dash, as one path (they never overlap). */
function lowerModules(L) {
  const p=new Path2D();for(let i=0;i<L.pods.length;i++)tracePod(L,i,p);
  if(L.mode==="flight")p.addPath(platePath(L));return p;
}
function dashStatic(ctx,L,t,decorate) {
  const b=L.bezel,g=L.glass,p=deckPath(L);
  if (!L.practice) moduleBody(ctx,p,{x:L.wings.x,y:L.hood.y,w:L.wings.w,h:L.hood.h},t,decorate,lowerModules(L));
  linear(ctx,roundRect(...box(b),16),[shade(t.bezel,.25),t.bezel,shade(t.bezel,-.25)],0,b.y,0,b.y+b.h,[0,.4,1]);
  inner(ctx,roundRect(...box(b),16),4,0,3,"#0009");
  if (L.practice) {
    for (const [name, label] of [["menu","MENU"],["center",L.center.label],["start","START"],["select","BACK"]]) {
      const [x,y] = L[name].center;
      keyWell(ctx,circle(x,y,23),t,y-23,46);
      printName(ctx,pairingLabel(label),x,y+32,11,t.print,{maxWidth:L.pods[0].w*.4});
    }
    return;
  }
  fill(ctx,roundRect(...box(g),6),t.lcd);inner(ctx,roundRect(...box(g),6),4,0,2,"#0009");
  // The dash's small keys sit in shallow wells with their names printed flat below, as the
  // gamepad's SELECT, START and MENU do: the pills' wells 66 x 30, the round keys' 3 units larger.
  // A game's own dash has no SELECT, and START is an engine key with its name on it.
  if(L.cockpit)paintBigWell(ctx,engineKey(L),t);
  else for(const name of ["select","start"]){const c=L[name].center;keyWell(ctx,pill(c,66,30),t,c[1]-15,30);}
  for(const name of ["menu","center"]){const c=L[name].center;keyWell(ctx,circle(...c,23),t,c[1]-23,46);}
  for(const name of L.cockpit?["menu","center"]:["menu","start","center"]){const c=L[name].center; printName(ctx,name==="center"?L.center.label:L.home&&name==="start"?pairingLabel("Enter code").toUpperCase():name.toUpperCase(),c[0],c[1]+(["menu","center"].includes(name)?32:30),11,t.print,{maxWidth:70});}
  if(L.mode==="wheel")recess(ctx,roundRect(L.hood.x+30,L.hood.y+4,L.hood.w-60,20,10),"#191919",8,20,.5);
  for(const end of L.ends){const r=inset(end,-4);recess(ctx,roundRect(...box(r),19),shade(t.recess,-.1),r.y,r.h,.8);}
}
/** A pedal's or the throttle's well at the edge, with its name printed below. */
function edgeWell(ctx,r,name,color,t,word) {
  const well=inset(r,-8);recess(ctx,roundRect(...box(well),26),color,well.y,well.h,1.3);
  text(ctx,word,name.x,name.y,name.size,shade(t.print,-.3),{deboss:true,spacing:name.spacing,maxWidth:name.maxWidth});
}
function dashStrip(L) {
  const last = L.practice ? L.select : L.cockpit ? L.start : L.center;
  return { x: L.menu.x - 18, y: L.menu.y - 16, w: last.x + last.w - L.menu.x + 36, h: 88 };
}
function engineKey(L) {
  const [x, y] = L.start.center, r = L.start.w / 2 + 4;
  // Register START to the same pixel grid as the other dash keys. Keep only
  // the right end of the strip in each picture of this small key.
  const strip = dashStrip(L), unit = 100 / r;
  const bounds = { x: (strip.x - x) * unit, y: (strip.y - y) * unit,
    w: strip.w * unit, h: strip.h * unit, cropLeft: (L.start.x - 18 - strip.x) * unit };
  return { x, y, r, look: "start", button: "start", bounds };
}
// The ordinary Flight panel reserves a 16-unit collar around its FIRE cap.
function flightFire(L) {
  return { ...L.fire, r: L.fire.r + 16, look: "fire", button: "fire" };
}

export function mountedKeys(L) {
  const keys = L.practice ? L.big : L.cockpit ? [...L.big, engineKey(L)] : L.fire ? [flightFire(L)] : [];
  return keys.map(key => ({ ...key, state: {} }));
}

export function updateKeys(keys, s, status, labels, ms, reduced) {
  for (const key of keys) {
    const { button } = key;
    if (button === "start") key.label = status.hostMissing ? "DISCONNECT" : "START";
    if (button === "fire") key.label = labels["face.south"] || "FIRE";
    const down = button === "start" ? s.start : button === "fire" ? s.fire : s.keys.has(button);
    const charge = key.look === "boost" ? status.instruments.charge?.[button] : null;
    if (advanceKey(key.state, key, !!down, charge, ms, reduced)) key.moved = true;
  }
  return keys;
}

// Between controller updates only the moving keys need a new frame. The opaque
// seat replaces the previous image inside the steel rim without touching its edge.
export function paintKeys(ctx, keys, cache, movingOnly = false) {
  for (const key of keys) {
    if (movingOnly && !key.moved) continue;
    if (movingOnly) {
      ctx.save();
      ctx.clip(circle(key.x, key.y, key.r * .92));
    }
    paintBigKey(ctx, key, key.state, cache);
    key.moved = false;
    if (movingOnly) ctx.restore();
  }
}
/** Where a practice game needs no key under the right thumb, the console shows its loudspeaker. */
function speaker(ctx, x, y, t) {
  const rows = [3, 5, 7, 7, 7, 5, 3], step = 15;
  for (const [row, count] of rows.entries()) for (let i = 0; i < count; i++) {
    const hole = [x + (i - (count - 1) / 2) * step, y + (row - 3) * step];
    recess(ctx, circle(...hole, 3.6), "#17161c", hole[1] - 4, 8, .35);
  }
}
/** The recess of the D-pad and the dish under the face keys, where the thumbs rest. */
function thumbFields(ctx,L,t) {
  if (L.cockpit) {
    for (const key of L.big) paintBigWell(ctx, key, t);
    const right = L.pods[1];
    if (L.practice && L.mode === "flight" && !L.big.some(key => key.x > right.x)) speaker(ctx, right.x + right.w / 2, (right.y + 86 + right.y + right.h) / 2, t);
    return;
  }
  const {center:[x,y],r}=L.cross,d=L.dish;
  recess(ctx,circle(x,y,r),t.recess,y-r,r*2);
  recess(ctx,roundRect(...box(d),d.radius),t.dish,d.y,d.h,L.mode==="wheel"?1:.8);
}
function wheelPods(ctx,L,t,decorate) {
  for(const [i,pod] of L.pods.entries())moduleBody(ctx,tracePod(L,i,new Path2D()),pod,t,decorate);
  // The gas that stays rides in a dark well of its own; a pedal that springs back stands in the shell's.
  for(const [i,pedal] of [L.brake,L.gas].entries())edgeWell(ctx,pedal,L.pedalLabels[i],i&&L.gasStays?"#1b1b20":shade(t.recess,-.08),t,i?"GAS":"BRAKE");
  thumbFields(ctx,L,t);
}
function flightPods(ctx,L,t,decorate) {
  for(const [i,pod] of L.pods.entries())moduleBody(ctx,tracePod(L,i,new Path2D()),pod,t,decorate);
  edgeWell(ctx,L.well,L.throttleLabel,"#1b1b20",t,"THROTTLE");
  thumbFields(ctx,L,t);
  if(L.fire)paintBigWell(ctx,flightFire(L),t);
}
function plate(ctx,L) {
  const b=L.plate,p=platePath(L),pods=new Path2D();for(let i=0;i<L.pods.length;i++)tracePod(L,i,pods);
  drop(ctx,p,16,10,"#000b",pods);linear(ctx,p,["#2b2b31","#161619"],0,b.y,0,b.y+b.h);grain(ctx,p,b,{seed:23,count:1600,alpha:.05});inner(ctx,p,3,0,3,"#ffffff2e");
  // Everything on the plate has the plate's scale. The screws follow its corners.
  ctx.save();ctx.translate(L.cx,L.cy);ctx.scale(L.dial,L.dial);const R=L.R/L.dial;
  for(const dx of [-1,1])for(const dy of [-1,1]){const x=dx*L.screwOffset/L.dial,y=dy*L.screwOffset/L.dial;
    radial(ctx,circle(x,y,8),["#d8d9de","#6b6c74","#2c2d33"],x-2,y-2,10);const slash=new Path2D();slash.moveTo(x-5,y-5);slash.lineTo(x+5,y+5);stroke(ctx,slash,"#0009",2);}
  const ring=circle(0,0,R+14);ring.addPath(circle(0,0,R));ctx.clip(ring,"evenodd");linear(ctx,rectPath({x:-R-14,y:-R-14,w:(R+14)*2,h:(R+14)*2}),[shade("#c4c6cc",.3),shade("#c4c6cc",-.35),shade("#c4c6cc",.1)],-R-14,-R-14,R+14,R+14,[0,.6,1]);ctx.restore();
}
/** The wheel's rim as a whole ring, wound so that one plain fill leaves its centre open. */
function rimRing(L) {
  const p=new Path2D();p.arc(L.cx,L.cy,L.R,0,TAU);p.closePath();
  p.moveTo(L.cx+L.innerR,L.cy);p.arc(L.cx,L.cy,L.innerR,TAU,0,true);p.closePath();return p;
}
/** Every body of the wheel or flight hardware: the dash, the pods and the instrument plate. The
 *  wheel turns, so it gives its rim as a whole ring, without the flat: the one outline that
 *  holds at every angle. Together they are the silhouette the glow behind the hardware follows
 *  (body-glow.mjs). */
export function hardwareSilhouette(L) {
  const bodies=[deckPath(L),...L.pods.map((pod,i)=>tracePod(L,i,new Path2D()))];
  bodies.push(L.mode==="flight"?platePath(L):rimRing(L));
  return bodies;
}
/** The bodies moulded from the finish's own plastic, which may be see-through. */
export const hardwareModules = L => [deckPath(L),...L.pods.map((pod,i)=>tracePod(L,i,new Path2D()))];
export function paintHardwareStatic(ctx,L,t,decorate = null) {
  if(L.mode==="wheel")wheelPods(ctx,L,t,decorate);else{flightPods(ctx,L,t,decorate);plate(ctx,L);}
  dashStatic(ctx,L,t,decorate);
}
function slots(ctx,b,y) {
  for(const dx of [-18,18]){const slot=roundRect(b.x+b.w/2+dx-13,y,26,10,5);fill(ctx,slot,"#000000d9");inner(ctx,slot,2,0,2,"#ffffff40");}
}
function pedal(ctx,L,isGas,value) {
  const r=isGas?L.gas:L.brake,b={...r,y:r.y+value*20,h:r.h-value*20},p=roundRect(...box(b),20);
  drop(ctx,p,12-value*6,9-value*6,"#000000a6");metal(ctx,p,b,"#c4c6cc",90);
  if(isGas){for(let row=0;row<8;row++)slots(ctx,b,b.y+17+row*(b.h-70)/7);}
  else {const q=inset(b,11,14),pad=roundRect(q.x,q.y,q.w,q.h-34,14);linear(ctx,pad,["#2b2a30","#17161b"],0,q.y,0,q.y+q.h);ctx.save();ctx.clip(pad);for(let y=q.y+10;y<q.y+q.h-34;y+=16){ctx.fillStyle="#ffffff12";ctx.fillRect(q.x,y,q.w,3);ctx.fillStyle="#0008";ctx.fillRect(q.x,y+3,q.w,4);}ctx.restore();inner(ctx,pad,3,0,3,"#0009");}
  linear(ctx,roundRect(b.x+10,b.y+b.h-30,b.w-20,20,10),["#24232a","#121116"],0,b.y+b.h-30,0,b.y+b.h-10);
  linear(ctx,p,[`rgba(0,0,0,${value*.5})`,"#0000"],0,b.y,0,b.y+b.h*.7);
  if(value>0)inner(ctx,p,6+10*value,0,0,(isGas?"#3ee86b":"#ff4d4d")+Math.round((.35+.5*value)*255).toString(16).padStart(2,"0"));
}
/** The gas that stays: a plate that stands in its well at the level it was left at, lit from below up
 *  to there. A slider says by itself that it stays, a pedal that it comes back. */
function gasSlider(ctx,L,value,{braking,held}) {
  const r=L.gas,b={...r,y:r.y+L.gasTravel*(1-value),h:L.gasPlate},p=roundRect(...box(b),18);
  chevrons(ctx,inset(r,0,8),value>0?(value*L.gasTravel+L.gasPlate/2)/r.h:0,{off:braking});
  drop(ctx,p,10,7,"#000000b3");metal(ctx,p,b,"#c4c6cc",90);
  for(let row=0;row<3;row++)slots(ctx,b,b.y+17+row*20);
  if(held)paintHeld(ctx,p,5);
}
function dPath(L,r,flat) {
  const dy=flat-L.cy,dx=Math.sqrt(Math.max(0,r*r-dy*dy)),p=new Path2D();p.arc(L.cx,L.cy,r,Math.atan2(dy,-dx),Math.atan2(dy,dx)+TAU);p.closePath();return p;
}
function spoke(L,deg,r0,r1,w0,w1) {
  const a=rad(deg),d=[Math.cos(a),Math.sin(a)],n=[-d[1],d[0]],p=new Path2D();
  for(const [i,[r,w]] of [[r0,w0/2],[r1,w1/2],[r1,-w1/2],[r0,-w0/2]].entries()){const x=L.cx+d[0]*r+n[0]*w,y=L.cy+d[1]*r+n[1]*w;i?p.lineTo(x,y):p.moveTo(x,y);}p.closePath();return p;
}
export function paintWheelRim(ctx,L) {
  const {cx,cy,R,innerR,hubR,thick}=L,flat=cy+R*.8,b={x:cx-R,y:cy-R,w:2*R,h:2*R},leather="#1f1e24",stitch="#d93a3f";
  // The wheel's parts shade one another and nothing else: the spokes are the only metal under the rim
  // and the hub, and behind them is the screen with its glow.
  const spokes=[166,14,90].map(a=>spoke(L,a,hubR*.5,a===90?flat-thick-cy+14:innerR+14,a===90?44:46,a===90?30:34));
  const metalwork=new Path2D();for(const p of spokes)metalwork.addPath(p);
  for(const p of spokes)metal(ctx,p,b);
  for(const [deg,bolts] of [[166,[hubR+13,innerR-13]],[14,[hubR+13,innerR-13]],[90,[(hubR+flat-thick-cy)/2]]])for(const r of bolts){const x=cx+Math.cos(rad(deg))*r,y=cy+Math.sin(rad(deg))*r;radial(ctx,circle(x,y,5),["#f2f2f5","#7b7d86","#3a3b42"],x-1.5,y-1.5,7);inner(ctx,circle(x,y,5),1,0,1,"#0008");}
  const rim=dPath(L,R,flat);rim.addPath(dPath(L,innerR,flat-thick));
  // Shadow only: filling the outer D would cover the spokes and its open centre.
  ctx.save();ctx.clip(metalwork);shadow(ctx,16,0,10,"#000000bf");ctx.fillStyle="#000";ctx.fill(rim,"evenodd");ctx.restore();
  ctx.save();ctx.clip(rim,"evenodd");linear(ctx,rectPath(b),[shade(leather,.55),shade(leather,.1),shade(leather,-.3)],0,b.y,0,b.y+b.h);
  for(const [from,to] of [[140,222],[-42,40]]){const zone=new Path2D();zone.moveTo(cx,cy);zone.arc(cx,cy,R+4,rad(from),rad(to));zone.closePath();ctx.save();ctx.clip(zone);fill(ctx,rectPath(b),"#00000038");for(let deg=from;deg<to;deg+=2.6)for(let r=innerR+9;r<=R-9;r+=7.5)fill(ctx,circle(cx+Math.cos(rad(deg))*r,cy+Math.sin(rad(deg))*r,1.3),"#0000008c");ctx.restore();}ctx.restore();
  grain(ctx,rim,b,{seed:19,count:3800,alpha:.05,rule:"evenodd"});inner(ctx,rim,7,0,5,"#ffffff47","evenodd");inner(ctx,rim,9,0,-6,"#0009","evenodd");
  ctx.save();ctx.setLineDash([6,5]);ctx.lineCap="round";for(const p of [dPath(L,R-6,flat-6),dPath(L,innerR+6,flat-thick+6)])stroke(ctx,p,stitch+"e6",2.2);ctx.restore();
  const band=roundRect(cx-8,cy-R-1,16,thick+2,3);ctx.save();ctx.clip(rim,"evenodd");fill(ctx,band,stitch);ctx.restore();inner(ctx,band,2,0,2,"#0006");
  const hub=circle(cx,cy,hubR);drop(ctx,hub,10,7,"#0009",metalwork);metal(ctx,hub,{x:cx-hubR,y:cy-hubR,w:2*hubR,h:2*hubR},shade("#c4c6cc",-.1),45);
  const cap=circle(cx,cy,hubR-7);radial(ctx,cap,[shade(leather,.9),shade(leather,.1),shade(leather,-.3)],cx-8,cy-12,hubR*1.1);inner(ctx,cap,4,0,2,"#0009");crosshair(ctx,[cx,cy],15,stitch+"d9",3.2);
}
function attitude(ctx,L,s,game) {
  const R=L.R/L.dial,p=circle(0,0,R),span=(R+90*2.6+12)*2;
  const roll=game?.roll ?? s.roll*45,pitch=game?.pitch ?? -s.pitch*30;
  ctx.save();ctx.translate(L.cx,L.cy);ctx.scale(L.dial,L.dial);
  ctx.save();ctx.clip(p);ctx.rotate(rad(-roll));ctx.translate(0,pitch*2.6);
  linear(ctx,roundRect(-span/2,-span/2,span,span/2,0),["#0d3a7a","#2f7fd6","#7ab8f0"],0,-R*1.6,0,0,[0,.75,1]);
  linear(ctx,roundRect(-span/2,0,span,span/2,0),["#8a5a2e","#5c391a","#2e1c0c"],0,0,0,R*1.6,[0,.3,1]);ctx.fillStyle="#fff";ctx.fillRect(-span/2,-1.5,span,3);
  for(const step of [-30,-20,-10,10,20,30]){const y=-step*2.6,w=step%20===0?74:44,q=new Path2D();q.moveTo(-w/2,y);q.lineTo(w/2,y);stroke(ctx,q,"#ffffffe6",2);if(step%20===0||Math.abs(step)===10)for(const side of [-1,1])text(ctx,String(Math.abs(step)),side*(w/2+14),y,12,"#ffffffd9");}
  const tri=new Path2D();tri.moveTo(0,-R+18);tri.lineTo(-9,-R+33);tri.lineTo(9,-R+33);tri.closePath();fill(ctx,tri,"#fff");ctx.restore();
  const ticks=new Path2D();for(const deg of [-60,-45,-30,-20,-10,0,10,20,30,45,60]){const a=rad(deg-90),r1=R-2,r2=r1-(deg%30===0?16:9);ticks.moveTo(Math.cos(a)*r1,Math.sin(a)*r1);ticks.lineTo(Math.cos(a)*r2,Math.sin(a)*r2);}stroke(ctx,ticks,"#fff",2.5);
  const wing=new Path2D();wing.addPath(roundRect(-86,-4,52,8,4));wing.addPath(roundRect(34,-4,52,8,4));wing.moveTo(-34,0);wing.lineTo(-16,16);wing.lineTo(0,0);wing.lineTo(16,16);wing.lineTo(34,0);
  ctx.save();shadow(ctx,4,0,2,"#000b");ctx.lineJoin="round";ctx.lineCap="round";stroke(ctx,wing,"#ff9f1c",5);fill(ctx,wing,"#ff9f1c");fill(ctx,circle(0,0,5),"#ff9f1c");ctx.restore();
  inner(ctx,p,14,0,6,"#000000bf");const shine=new Path2D();shine.ellipse(0,-R*.52,R*.75,R*.4,0,0,TAU);linear(ctx,shine,["#ffffff33","#ffffff00"],0,-R*.92,0,-R*.15);ctx.restore();
}
function lever(ctx,L,t,s,held) {
  const r=L.lever,well=L.well,zero=r.y+r.h,mid=well.x+well.w/2,full=s.throttle>=.9,warm="#ff7a1c";
  const b={x:mid-44,y:zero-s.throttle*r.h+s.brake*L.brakeRoom-24,w:88,h:48},grip=roundRect(...box(b),20),rubber=t.mixed?t.stick:"#35343d";
  // Lit from zero up to the lever. Below zero is the brake it springs back from.
  chevrons(ctx,{x:well.x,y:r.y-20,w:well.w,h:r.h+20},s.throttle,{count:7,top:warm});
  ctx.fillStyle=(t.buttonFX??t.fx)==="none"?"#ffffff59":t.accent+"80";ctx.fillRect(well.x,zero+24,well.w,2);
  ctx.save();if(s.brake>0)shadow(ctx,8,0,0,"#ff4d4d");text(ctx,"BRAKE",mid,zero+47,13,s.brake>0?"#ff6b6b":"#ff6b6bbf",{spacing:.8,maxWidth:well.w-10});ctx.restore();
  drop(ctx,grip,10,8,"#000000b3");linear(ctx,grip,[shade(rubber,1.1),shade(rubber,.2),shade(rubber,-.3)],0,b.y,0,b.y+b.h);
  for(let k=0;k<5;k++){ctx.fillStyle="#00000073";ctx.fillRect(mid-28+k*13,b.y+10,4,b.h-20);}
  for(const x of [b.x+7,b.x+b.w-13]){ctx.save();if(full)shadow(ctx,10,0,0,warm);fill(ctx,roundRect(x,b.y+b.h/2-3,6,6,3),full?warm:"#ff9f1c");ctx.restore();}
  inner(ctx,grip,3,0,3,"#ffffff40");if(t.stickRim)stroke(ctx,grip,t.stickRim,2);
  if(held)paintHeld(ctx,grip,4);
}
function dashKeys(ctx,L,t,s,hostMissing) {
  // Seated in their wells: a short contact shadow, not a float.
  if (L.practice || !L.cockpit) {
    for (const name of ["select","start"]) {
      const r = L[name], leave = name === "select" && (L.practice || hostMissing);
      const cap = leave ? {...t,rubber:"#d93a3f"} : name === "select" && L.home ? {...t,rubber:"#a7db6b"} : t;
      rubber(ctx,L.practice ? circle(...r.center,20) : pill(r.center,60,24),cap,r.y,r.h,s[name],true);
      if (leave) paintLeaveMark(ctx,r.center,L.practice ? 9 : 7,!L.practice,s[name]);
    }
  }
  if(!L.cockpit)printName(ctx,L.home?pairingLabel("SCAN QR"):hostMissing?"DISCONNECT":"SELECT",L.select.center[0],L.select.center[1]+30,hostMissing?9:11,t.print,{maxWidth:86}); // DISCONNECT too: its key is red, and red print could not be read on dark and mid-tone finishes
  for(const name of ["menu","center"]){const r=L[name],c=r.center;rubber(ctx,circle(...c,20),t,r.y,r.h,!!s[name],true);
    if(name==="menu")gear(ctx,c,20,shade(t.print,.25));
    else if(L.mode==="wheel")crosshair(ctx,c,7,shade(t.print,.25),2.4);
    else {const p=new Path2D();p.moveTo(c[0]-11,c[1]);p.lineTo(c[0]-4,c[1]);p.moveTo(c[0]+4,c[1]);p.lineTo(c[0]+11,c[1]);ctx.lineCap="round";stroke(ctx,p,shade(t.print,.25),2.4);fill(ctx,circle(...c,2.2),shade(t.print,.25));}}
}
function instruments(ctx,L,s,status,now,t) {
  if(L.mode==="wheel"){
    const lights=wheelLights(status.instruments,s.gas,{attract:status.attract,chase:Math.floor(now/110),blink:Math.floor(now/120)%2===0});
    const x=L.hood.x+36,w=(L.hood.w-72-45)/10;
    for(let i=0;i<10;i++)lamp(ctx,{x:x+i*(w+5),y:L.hood.y+7,w,h:14},status.instruments.shift?"#5ab8ff":i<4?"#3ee86b":i<7?"#ffc23d":"#ff3b3b",lights[i]);
    const link=linkOf(status);
    lamp(ctx,{x:L.bezel.x+2.5,y:L.bezel.y+L.bezel.h/2-3.5,w:7,h:7},LINK_COLORS[link],link!=="off");
    paintSignalDots(ctx,L.bezel.x+L.bezel.w-6,L.bezel.y+L.bezel.h/2,{quality:link==="off"?0:status.quality||0,cellular:status.cellular});
  } else {
    const link=linkOf(status),on=[link!=="off",s.throttle>=.9,status.instruments.stall&&Math.floor(now/450)%2===0],colors=[LINK_COLORS[link],"#ff7a1c","#ff3b3b"];
    for(let i=0;i<3;i++){const r={x:L.W/2-117+i*82,y:L.hood.y+6,w:70,h:18};lamp(ctx,r,colors[i],on[i]);text(ctx,["LINK","MAX","STALL"][i],r.x+35,r.y+9.5,11,on[i]?"#000000b8":"#ffffffb3");}
  }
}
/** The glass while neither a message nor the game writes on it. */
function statusGlass(ctx,L,t,s,status) {
  const {x,y,w,h}=L.glass,name=(status.label||status.name||"CLASSIC").toUpperCase(),route=(status.route||"").toUpperCase();
  if(L.mode==="flight" || L.home){
    // The instrument shows the attitude and the lever the throttle: the glass is the game's.
    const room=w*.88;
    for(const [word,middle,size] of [[name,.31,h*.36],[route,.72,h*.2]])lcdLabel(ctx,word,x+w/2,y+h*middle,fitSize(ctx,word,room,size,size*.6),t.ink,{pixel:true,maxWidth:room});
    return;
  }
  // The name, how the phone is connected and how far the wheel is turned. Turning the phone steers
  // and needs no word; only a phone that cannot says what to do.
  const pad=w*.05,rows=route?3:2,row=h/rows,size=row*.5,tag=status.tilt?"":"DRAG",line=i=>y+row*(i+.5);
  lcdLabel(ctx,name,x+pad,line(0),size*1.1,t.ink,{pixel:true,align:"left",maxWidth:tag?w*.57:w-2*pad});
  lcdLabel(ctx,tag,x+w-pad,line(0),size,t.ink+"bf",{pixel:true,align:"right",weight:400,maxWidth:w*.33});
  lcdLabel(ctx,route,x+pad,line(1),size,t.ink,{pixel:true,align:"left",maxWidth:w-2*pad});
  const track={x:x+pad,y:line(rows-1)-row*.24,w:w-2*pad,h:row*.48},gap=Math.max(1.5,track.w*.012),seg=(track.w-gap*20)/21,reach=Math.round(Math.abs(s.steer)*10);
  for(let i=0;i<21;i++){
    const mid=i===10,lit=mid||(s.steer<0?i<10&&i>=10-reach:i>10&&i<=10+reach);
    ctx.fillStyle=t.ink+(lit?"ff":"1a");ctx.fillRect(track.x+i*(seg+gap),track.y-(mid?track.h*.25:0),seg,track.h*(mid?1.5:1));
  }
}
function lcd(ctx,L,t,s,status) {
  const g=L.glass;ctx.save();ctx.clip(rectPath(g));fill(ctx,rectPath(g),t.lcd);
  if(status.notice&&status.hint)paintLCDNotice(ctx,g,t.ink,status,Math.min(14,g.h*.17));
  else if(status.instruments.lcd!==null){
    if(L.cockpit)paintDashReadout(ctx,g,t.ink,dashLines(status.instruments.lcd,L.big,status.instruments.charge));
    else paintReadout(ctx,g,t.ink,status.instruments.lcd);
  }
  else statusGlass(ctx,L,t,s,status);
  ctx.fillStyle="#0000000b";for(let yy=g.y;yy<g.y+g.h;yy+=2)ctx.fillRect(g.x,yy,g.w,.65);ctx.restore();
}

export function paintHardwareDynamic(ctx,L,t,s,status,now,drawRim,labels,cache=(id,key,rect,paint)=>paint(ctx)) {
  if(L.mode==="wheel"){
    cache("brake",s.brake,inset(L.brake,-26),off=>pedal(off,L,false,s.brake));
    const {gas,braking}=s,held=!!s.held?.has("gas");
    cache("gas",`${gas}/${L.gasStays&&[braking,held]}`,inset(L.gas,-26),off=>L.gasStays?gasSlider(off,L,gas,{braking,held}):pedal(off,L,true,gas));
    ctx.save();ctx.translate(L.cx,L.cy);ctx.rotate(rad(s.steer*(s.half??45)));ctx.translate(-L.cx,-L.cy);drawRim();ctx.restore();
  }else {
    const held=!!s.held?.has("lever");
    cache("lever",`${s.throttle}/${s.brake}/${held}`,inset(L.well,-28,-20),off=>lever(off,L,t,s,held));
    attitude(ctx,L,s,status.instruments.attitude);
  }
  const down=i=>s.keys.has(BUTTONS[i]);
  if(L.cross){const {center:[x,y],arm}=L.cross;cache("dpad",[12,13,14,15].map(down).join(),{x:x-arm-16,y:y-arm-16,w:(arm+16)*2,h:(arm+16)*2},off=>paintDpad(off,[x,y],arm,t,down));}
  for(const i of L.ends.keys())if(!L.home||!i)cache(BUTTONS[4+i],down(4+i),inset(L.ends[i],-16),off=>endKey(off,L,t,i,down(4+i)));
  paintKeys(ctx, s.mounted ?? updateKeys(mountedKeys(L), s, status, labels, 0, true), cache);
  for(const [id,x,y,r] of L.keys){const pos=FACE_IDS.indexOf(id);
    cache(id,`${s.keys.has(id)}/${labels[id]}`,{x:x-r-20,y:y-r-20,w:(r+20)*2,h:(r+20)*2},off=>faceKey(off,[x,y],r,t.buttons[pos],labels[id]||"",t.labels[pos],s.keys.has(id),!t.mixed&&(t.buttonFX??t.fx)==="neon",t.mixed,t.buttonRims?.[pos]));
  }
  const engine = L.cockpit && !L.practice; // START is a big key of its own there
  cache("dash-keys",`${s.select}/${!engine && s.start}/${!!s.menu}/${!!s.center}/${!L.cockpit && !!status.hostMissing}`,dashStrip(L),off=>dashKeys(off,L,t,s,status.hostMissing));
  if (!L.practice) { instruments(ctx,L,s,status,now,t);lcd(ctx,L,t,s,status); }
}

// Exclude translucent wells and all fixed print before painting body-only decoration.
export function decorateHardware(ctx, l, t, skin, time = null) {
  return (c, p) => {
    c.save();
    const avoid = q => { const mask = new Path2D(); mask.rect(-4000,-4000,12000,12000); mask.addPath(q); c.clip(mask,'evenodd'); };
    const rect = (r,pad=0,corner=4) => avoid(roundRect(r.x-pad,r.y-pad,r.w+pad*2,r.h+pad*2,corner));
    rect(l.bezel,2,18);
    for(const name of l.cockpit&&!l.practice?['menu','center']:['select','start','menu','center']) { const r=l[name]; rect({x:r.center[0]-48,y:r.center[1]-25,w:96,h:65}); }
    if(l.cockpit)avoid(circle(...l.start.center,l.start.w/2+6));
    for(const end of l.ends)rect(end,6,21);
    for(const well of l.mode==='wheel'?[l.brake,l.gas]:[l.well])rect(well,10,28);
    for(const r of l.mode==='wheel'?l.pedalLabels:[l.throttleLabel])rect({x:r.x-r.maxWidth/2,y:r.y-10,w:r.maxWidth,h:20},0,10);
    for(const key of l.big)avoid(circle(key.x,key.y,key.r+2));
    if(l.cross){avoid(circle(...l.cross.center,l.cross.r+2));rect(l.dish,2,l.dish.radius+2);}
    if(l.fire)avoid(circle(l.fire.x,l.fire.y,l.fire.r+18));
    const body={width:l.W,height:l.H,outline:p};paintFinish(c,body,t,skin);
    if(time!==null)paintEffects(c,body,t,skin,time);
    c.restore();
  };
}
