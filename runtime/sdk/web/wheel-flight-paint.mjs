import { paintLCDNotice } from "./lcd-text.mjs";
// Canvas ports of WheelSurface.swift, FlightSurface.swift and SurfaceKit.swift.
// All coordinates are the native 460-unit design; gamepad-paint supplies the materials.
import { shade, circle, roundRect, pill, fill, linear, radial, shadow, inner, drop, text, recess, rubber, keyWell, printName, paintHeld, paintReadout, paintFinish, paintEffects, LINK_COLORS, linkOf, paintSignalDots } from "./gamepad-paint.mjs";
import { label as lcdLabel, paintWrappedLabel } from "./surface-paint.mjs";
import { FACE_IDS } from "./gamepad-layout.mjs";
import { isShape, paintFaceShape } from "./face-shapes.mjs";
import { wheelLights, traceDash, tracePod } from "./surface-layout.mjs";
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
export function faceKey(ctx,c,r,color,label,labelColor,down=false,neon=false,mixed=false,rim=null) {
  const p=circle(...c,r),base=shade(color,down?-.24:0);drop(ctx,p,down?2:8,down?1:6,"#0000008c");
  ctx.save();ctx.translate(0,down?4:0);
  if(neon){radial(ctx,p,[color+(down?"a6":"38"),"#0b0b10"],...c,r);shadow(ctx,9,0,0,color);stroke(ctx,p,color,r*.09);ctx.shadowColor="transparent";}
  else {radial(ctx,p,[shade(base,down?.12:.35),base,shade(base,-.3)],c[0]-r*.3,c[1]-r*.35,r*1.45,[0,.45,1]);inner(ctx,p,5,0,-3,"#00000059");if(down)inner(ctx,p,7,0,5,"#0007");stroke(ctx,p,shade(base,-.45),1.6);
    const gloss=new Path2D();gloss.ellipse(c[0],c[1]-r*.5,r*.62,r*.36,0,0,TAU);linear(ctx,gloss,[down?"#ffffff40":"#ffffff8c","#ffffff00"],0,c[1]-r*.86,0,c[1]-r*.14);}
  if(mixed)fill(ctx,circle(...c,r*.82),color);
  if(rim)stroke(ctx,p,rim,2);
  if(down)paintHeld(ctx,p,r*.12);
  if(isShape(label))paintFaceShape(ctx,label,c,r,neon?"#fff":labelColor);
  else text(ctx,label,...c,r*(label.length>2?Math.min(.62,2.5/label.length):label.length>1?.62:1.02),neon?"#fff":labelColor);ctx.restore();
}
function gear(ctx,c,r,color) {
  const p=new Path2D();for(let i=0;i<16;i++){const a=i*Math.PI/8-Math.PI/2,rr=r*(i%2?.46:.62);for(const offset of [-.36,.36]){const x=c[0]+Math.cos(a+Math.PI/8*offset)*rr,y=c[1]+Math.sin(a+Math.PI/8*offset)*rr;if(!i&&offset<0)p.moveTo(x,y);else p.lineTo(x,y);}}
  p.closePath();p.addPath(circle(...c,r*.2));ctx.fillStyle=color;ctx.fill(p,"evenodd");
}
function crosshair(ctx,c,r,color,width) {
  const p=circle(...c,r);for(const [dx,dy] of [[0,-1],[0,1],[-1,0],[1,0]]){p.moveTo(c[0]+dx*r*.6,c[1]+dy*r*.6);p.lineTo(c[0]+dx*r*1.47,c[1]+dy*r*1.47);}ctx.lineCap="round";stroke(ctx,p,color,width);
}
const deckPath = L => traceDash(L,new Path2D());
const platePath = L => roundRect(...box(L.plate),34);
/** The modules under the dash, as one path (they never overlap). */
function lowerModules(L) {
  const p=new Path2D();for(let i=0;i<L.pods.length;i++)tracePod(L,i,p);
  if(L.mode==="flight")p.addPath(platePath(L));return p;
}
function dashStatic(ctx,L,t,decorate) {
  const b=L.bezel,g=L.glass,p=deckPath(L);
  moduleBody(ctx,p,{x:L.wings.x,y:L.hood.y,w:L.wings.w,h:L.hood.h},t,decorate,lowerModules(L));
  linear(ctx,roundRect(...box(b),16),[shade(t.bezel,.25),t.bezel,shade(t.bezel,-.25)],0,b.y,0,b.y+b.h,[0,.4,1]);
  inner(ctx,roundRect(...box(b),16),4,0,3,"#0009");fill(ctx,roundRect(...box(g),6),t.lcd);inner(ctx,roundRect(...box(g),6),4,0,2,"#0009");
  // The dash's small keys sit in shallow wells with their names printed flat below, as the
  // gamepad's SELECT, START and MENU do: the pills' wells 66 x 30, the round keys' 3 units larger.
  for(const name of ["select","start"]){const c=L[name].center;keyWell(ctx,pill(c,66,30),t,c[1]-15,30);}
  for(const name of ["menu","center"]){const c=L[name].center;keyWell(ctx,circle(...c,23),t,c[1]-23,46);}
  for(const name of ["menu","start","center"]){const c=L[name].center; printName(ctx,name==="center"?L.center.label:name.toUpperCase(),c[0],c[1]+(["menu","center"].includes(name)?32:30),11,t.print);}
  if(L.mode==="wheel")recess(ctx,roundRect(L.hood.x+30,L.hood.y+4,L.hood.w-60,20,10),"#191919",8,20,.5);
}
function wheelPods(ctx,L,t,decorate) {
  for(const [i,pod] of L.pods.entries())moduleBody(ctx,tracePod(L,i,new Path2D()),pod,t,decorate);
  for(const [i,pedal] of [L.brake,L.gas].entries()){
    const p=inset(pedal,-12);recess(ctx,roundRect(...box(p),30),shade(t.recess,-.08),p.y,p.h,1.3);
    const keys=L.keys.filter(k=>(k[1]<L.cx)===(i===0)),top=Math.min(...keys.map(k=>k[2])),bottom=Math.max(...keys.map(k=>k[2])),x=keys[0][1];
    recess(ctx,roundRect(x-46,top-46,92,bottom-top+92,46),t.dish,top-46,bottom-top+92,.9);
    const meter=inset(L.meters[i],-5,-6);recess(ctx,roundRect(...box(meter),7),"#262626",meter.y,meter.h,.6);
    const label=L.pedalLabels[i];
    text(ctx,i?"GAS":"BRAKE",label.x,label.y,label.size,shade(t.print,-.3),{deboss:true,spacing:label.spacing});
  }
}
function flightPods(ctx,L,t,decorate) {
  for(const [i,pod] of L.pods.entries())moduleBody(ctx,tracePod(L,i,new Path2D()),pod,t,decorate);
  const tr=L.lever,well=inset(tr,-40,-26);recess(ctx,roundRect(...box(well),30),shade(t.recess,-.08),well.y,well.h,1.2);
  const slot=roundRect(...box(inset(tr,8,0)),9);fill(ctx,slot,"#000");inner(ctx,slot,4,0,3,"#ffffff1f");
  ctx.fillStyle="#ff7a1cd9";ctx.fillRect(tr.x+tr.w+20,tr.y,10,tr.h*.1);
  for(let k=0;k<=10;k++){ctx.fillStyle=t.print+(k%5?"80":"e6");ctx.fillRect(tr.x+tr.w+34,tr.y+tr.h-k/10*tr.h-1,k%5?10:18,2);}
  for(const [word,dx,y,size,color] of [["AB",76,tr.y+12,14,"#ff7a1c"],["MIL",80,tr.y+tr.h*.2,12,t.print],["IDLE",84,tr.y+tr.h,12,t.print]])text(ctx,word,tr.x+tr.w+dx+4,y,size,color===t.print?shade(color,-.22):color,{deboss:true,spacing:.8});
  text(ctx,"THROTTLE",L.throttleLabel.x,L.throttleLabel.y,L.throttleLabel.size,shade(t.print,-.22),{deboss:true,spacing:L.throttleLabel.spacing});
  const f=L.fire,collar=circle(f.x,f.y,f.r+16);recess(ctx,collar,shade(t.dish,-.1),f.y-f.r-16,(f.r+16)*2,1.4);
  const dish={x:L.keys[1][1]-48,y:L.keys[0][2]-44,w:122,h:L.keys[2][2]-L.keys[0][2]+88};recess(ctx,roundRect(...box(dish),46),t.dish,dish.y,dish.h,.8);
  const ring=new Path2D(collar);ring.addPath(circle(f.x,f.y,f.r+6));ctx.save();ctx.clip(ring,"evenodd");
  for(let k=0;k<24;k++){const p=new Path2D();p.moveTo(f.x,f.y);p.arc(f.x,f.y,f.r+20,k*Math.PI/12,(k+1)*Math.PI/12);p.closePath();fill(ctx,p,k%2?"#141418d9":"#f2c230d9");}ctx.restore();
}
function plate(ctx,L) {
  const b=L.plate,p=platePath(L),pods=new Path2D();for(let i=0;i<L.pods.length;i++)tracePod(L,i,pods);
  drop(ctx,p,16,10,"#000b",pods);linear(ctx,p,["#2b2b31","#161619"],0,b.y,0,b.y+b.h);grain(ctx,p,b,{seed:23,count:1600,alpha:.05});inner(ctx,p,3,0,3,"#ffffff2e");
  // Screw centres follow the plate corners; the screw diameter stays unchanged.
  for(const dx of [-1,1])for(const dy of [-1,1]){const x=L.cx+dx*L.screwOffset,y=L.cy+dy*L.screwOffset;
    radial(ctx,circle(x,y,8),["#d8d9de","#6b6c74","#2c2d33"],x-2,y-2,10);const slash=new Path2D();slash.moveTo(x-5,y-5);slash.lineTo(x+5,y+5);stroke(ctx,slash,"#0009",2);}
  const ring=circle(L.cx,L.cy,L.R+14);ring.addPath(circle(L.cx,L.cy,L.R));ctx.save();ctx.clip(ring,"evenodd");linear(ctx,rectPath({x:L.cx-L.R-14,y:L.cy-L.R-14,w:(L.R+14)*2,h:(L.R+14)*2}),[shade("#c4c6cc",.3),shade("#c4c6cc",-.35),shade("#c4c6cc",.1)],L.cx-L.R-14,L.cy-L.R-14,L.cx+L.R+14,L.cy+L.R+14,[0,.6,1]);ctx.restore();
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
function pedal(ctx,L,t,isGas,value) {
  const r=isGas?L.gas:L.brake,b={...r,y:r.y+value*20,h:r.h-value*20},p=roundRect(...box(b),20);
  drop(ctx,p,12-value*6,9-value*6,"#000000a6");metal(ctx,p,b,"#c4c6cc",90);
  if(isGas){for(let row=0;row<8;row++)for(const dx of [-24,24]){const y=b.y+22+row*(b.h-70)/7,slot=roundRect(b.x+b.w/2+dx-17,y-5,34,10,5);fill(ctx,slot,"#000000d9");inner(ctx,slot,2,0,2,"#ffffff40");}}
  else {const q=inset(b,14,16),pad=roundRect(q.x,q.y,q.w,q.h-34,14);linear(ctx,pad,["#2b2a30","#17161b"],0,q.y,0,q.y+q.h);ctx.save();ctx.clip(pad);for(let y=q.y+10;y<q.y+q.h-34;y+=16){ctx.fillStyle="#ffffff12";ctx.fillRect(q.x,y,q.w,3);ctx.fillStyle="#0008";ctx.fillRect(q.x,y+3,q.w,4);}ctx.restore();inner(ctx,pad,3,0,3,"#0009");}
  linear(ctx,roundRect(b.x+10,b.y+b.h-30,b.w-20,20,10),["#24232a","#121116"],0,b.y+b.h-30,0,b.y+b.h-10);
  linear(ctx,p,[`rgba(0,0,0,${value*.5})`,"#0000"],0,b.y,0,b.y+b.h*.7);
  const tone=isGas?"#3ee86b":"#ff4d4d";if(value>0)inner(ctx,p,6+10*value,0,0,tone+Math.round((.35+.5*value)*255).toString(16).padStart(2,"0"));
  const m=L.meters[isGas?1:0],seg=(m.h-33)/12,lit=Math.round(value*12);
  for(let i=0;i<12;i++)lamp(ctx,{x:m.x,y:m.y+m.h-(i+1)*seg-i*3,w:m.w,h:seg},i>=10?(isGas?"#ffc23d":"#ff9a3d"):tone,i<lit);
}
function dPath(L,r,flat) {
  const dy=flat-L.cy,dx=Math.sqrt(Math.max(0,r*r-dy*dy)),p=new Path2D();p.arc(L.cx,L.cy,r,Math.atan2(dy,-dx),Math.atan2(dy,dx)+TAU);p.closePath();return p;
}
function spoke(L,deg,r0,r1,w0,w1) {
  const a=rad(deg),d=[Math.cos(a),Math.sin(a)],n=[-d[1],d[0]],p=new Path2D();
  for(const [i,[r,w]] of [[r0,w0/2],[r1,w1/2],[r1,-w1/2],[r0,-w0/2]].entries()){const x=L.cx+d[0]*r+n[0]*w,y=L.cy+d[1]*r+n[1]*w;i?p.lineTo(x,y):p.moveTo(x,y);}p.closePath();return p;
}
export function wheelPaddlePath(L,i) {
  const a=[196,-16][i],angle=rad(a),d=[Math.cos(angle),Math.sin(angle)],n=[-d[1],d[0]],x=L.cx+d[0]*(L.R+20),y=L.cy+d[1]*(L.R+20),p=new Path2D();
  p.moveTo(L.cx+d[0]*(L.innerR+8)+n[0]*25,L.cy+d[1]*(L.innerR+8)+n[1]*25);p.lineTo(x+n[0]*18,y+n[1]*18);p.arc(x,y,18,angle+Math.PI/2,angle-Math.PI/2,true);p.lineTo(L.cx+d[0]*(L.innerR+8)-n[0]*25,L.cy+d[1]*(L.innerR+8)-n[1]*25);p.closePath();return p;
}
export function paintWheelRim(ctx,L,keys=new Set()) {
  const {cx,cy,R,innerR,hubR,thick}=L,flat=cy+R*.8,b={x:cx-R,y:cy-R,w:2*R,h:2*R},leather="#1f1e24",stitch="#d93a3f";
  // The wheel's parts shade one another and nothing else: the paddles and spokes are the only
  // metal under the rim and the hub, and behind them is the screen with its glow.
  const spokes=[166,14,90].map(a=>spoke(L,a,hubR*.5,a===90?flat-thick-cy+14:innerR+14,a===90?44:46,a===90?30:34));
  const metalwork=new Path2D();for(const p of spokes)metalwork.addPath(p);
  const under=new Path2D(metalwork);for(const i of [0,1])under.addPath(wheelPaddlePath(L,i));
  for(const [i,a] of [196,-16].entries()){
    const angle=rad(a),x=cx+Math.cos(angle)*(R+20),y=cy+Math.sin(angle)*(R+20),p=wheelPaddlePath(L,i);
    metal(ctx,p,{x:x-40,y:y-30,w:80,h:60},"#2c2c33",a);
    if(keys.has(i?'shoulder.right':'shoulder.left'))paintHeld(ctx,p,4);
    text(ctx,i?"+":"−",cx+Math.cos(angle)*(R+12),cy+Math.sin(angle)*(R+12),26,"#ffffffd9");
  }
  for(const p of spokes)metal(ctx,p,b);
  for(const [deg,reach] of [[166,innerR-30],[14,innerR-30],[90,flat-thick-cy-26]])for(const r of [hubR+18,reach]){const x=cx+Math.cos(rad(deg))*r,y=cy+Math.sin(rad(deg))*r;radial(ctx,circle(x,y,5),["#f2f2f5","#7b7d86","#3a3b42"],x-1.5,y-1.5,7);inner(ctx,circle(x,y,5),1,0,1,"#0008");}
  const rim=dPath(L,R,flat);rim.addPath(dPath(L,innerR,flat-thick));
  // Shadow only: filling the outer D would cover the spokes and its open centre.
  ctx.save();ctx.clip(under);shadow(ctx,16,0,10,"#000000bf");ctx.fillStyle="#000";ctx.fill(rim,"evenodd");ctx.restore();
  ctx.save();ctx.clip(rim,"evenodd");linear(ctx,rectPath(b),[shade(leather,.55),shade(leather,.1),shade(leather,-.3)],0,b.y,0,b.y+b.h);
  for(const [from,to] of [[140,222],[-42,40]]){const zone=new Path2D();zone.moveTo(cx,cy);zone.arc(cx,cy,R+4,rad(from),rad(to));zone.closePath();ctx.save();ctx.clip(zone);fill(ctx,rectPath(b),"#00000038");for(let deg=from;deg<to;deg+=2.6)for(let r=innerR+9;r<=R-9;r+=7.5)fill(ctx,circle(cx+Math.cos(rad(deg))*r,cy+Math.sin(rad(deg))*r,1.3),"#0000008c");ctx.restore();}ctx.restore();
  grain(ctx,rim,b,{seed:19,count:3800,alpha:.05,rule:"evenodd"});inner(ctx,rim,7,0,5,"#ffffff47","evenodd");inner(ctx,rim,9,0,-6,"#0009","evenodd");
  ctx.save();ctx.setLineDash([6,5]);ctx.lineCap="round";for(const p of [dPath(L,R-6,flat-6),dPath(L,innerR+6,flat-thick+6)])stroke(ctx,p,stitch+"e6",2.2);ctx.restore();
  const band=roundRect(cx-8,cy-R-1,16,thick+2,3);ctx.save();ctx.clip(rim,"evenodd");fill(ctx,band,stitch);ctx.restore();inner(ctx,band,2,0,2,"#0006");
  const hub=circle(cx,cy,hubR);drop(ctx,hub,10,7,"#0009",metalwork);metal(ctx,hub,{x:cx-hubR,y:cy-hubR,w:2*hubR,h:2*hubR},shade("#c4c6cc",-.1),45);
  const cap=circle(cx,cy,hubR-7);radial(ctx,cap,[shade(leather,.9),shade(leather,.1),shade(leather,-.3)],cx-8,cy-12,hubR*1.1);inner(ctx,cap,4,0,2,"#0009");crosshair(ctx,[cx,cy],15,stitch+"d9",3.2);
}
function attitude(ctx,L,s,game) {
  const {cx,cy,R}=L,p=circle(cx,cy,R),span=(R+90*2.6+12)*2;
  const roll=game?.roll ?? s.roll*45,pitch=game?.pitch ?? -s.pitch*30;
  ctx.save();ctx.clip(p);ctx.translate(cx,cy);ctx.rotate(rad(-roll));ctx.translate(0,pitch*2.6);
  linear(ctx,roundRect(-span/2,-span/2,span,span/2,0),["#0d3a7a","#2f7fd6","#7ab8f0"],0,-R*1.6,0,0,[0,.75,1]);
  linear(ctx,roundRect(-span/2,0,span,span/2,0),["#8a5a2e","#5c391a","#2e1c0c"],0,0,0,R*1.6,[0,.3,1]);ctx.fillStyle="#fff";ctx.fillRect(-span/2,-1.5,span,3);
  for(const step of [-30,-20,-10,10,20,30]){const y=-step*2.6,w=step%20===0?74:44,q=new Path2D();q.moveTo(-w/2,y);q.lineTo(w/2,y);stroke(ctx,q,"#ffffffe6",2);if(step%20===0||Math.abs(step)===10)for(const side of [-1,1])text(ctx,String(Math.abs(step)),side*(w/2+14),y,12,"#ffffffd9");}
  const tri=new Path2D();tri.moveTo(0,-R+18);tri.lineTo(-9,-R+33);tri.lineTo(9,-R+33);tri.closePath();fill(ctx,tri,"#fff");ctx.restore();
  const ticks=new Path2D();for(const deg of [-60,-45,-30,-20,-10,0,10,20,30,45,60]){const a=rad(deg-90),r1=R-2,r2=r1-(deg%30===0?16:9);ticks.moveTo(cx+Math.cos(a)*r1,cy+Math.sin(a)*r1);ticks.lineTo(cx+Math.cos(a)*r2,cy+Math.sin(a)*r2);}stroke(ctx,ticks,"#fff",2.5);
  const wing=new Path2D();wing.addPath(roundRect(cx-86,cy-4,52,8,4));wing.addPath(roundRect(cx+34,cy-4,52,8,4));wing.moveTo(cx-34,cy);wing.lineTo(cx-16,cy+16);wing.lineTo(cx,cy);wing.lineTo(cx+16,cy+16);wing.lineTo(cx+34,cy);
  ctx.save();shadow(ctx,4,0,2,"#000b");ctx.lineJoin="round";ctx.lineCap="round";stroke(ctx,wing,"#ff9f1c",5);fill(ctx,wing,"#ff9f1c");fill(ctx,circle(cx,cy,5),"#ff9f1c");ctx.restore();
  inner(ctx,p,14,0,6,"#000000bf");const shine=new Path2D();shine.ellipse(cx,cy-R*.52,R*.75,R*.4,0,0,TAU);linear(ctx,shine,["#ffffff33","#ffffff00"],cx,cy-R*.92,cx,cy-R*.15);
}
function lever(ctx,L,s) {
  const r=L.lever,y=r.y+r.h*(1-s.throttle),cx=r.x+r.w/2,b={x:cx-62,y:y-24,w:124,h:48};
  const stem={x:cx-7,y,w:14,h:r.y+r.h-y+10};metal(ctx,roundRect(...box(stem),7),stem,"#c4c6cc",90);
  const grip=roundRect(...box(b),22);drop(ctx,grip,10,8,"#000000a6");linear(ctx,grip,[shade("#232229",1.2),shade("#232229",.2),shade("#232229",-.3)],0,b.y,0,b.y+b.h);
  for(let k=0;k<7;k++){ctx.fillStyle="#00000073";ctx.fillRect(b.x+22+k*13.5,b.y+9,4,b.h-18);}fill(ctx,roundRect(b.x+6,y-3,14,6,3),s.throttle>=.9?"#ff7a1c":"#ff9f1c");inner(ctx,grip,3,0,3,"#ffffff40");
}
function dashKeys(ctx,L,t,s,hostMissing) {
  // Seated in their wells: a short contact shadow, not a float.
  for(const name of ["select","start"]){const r=L[name];rubber(ctx,pill(r.center,60,24),name==="select"&&hostMissing?{...t,rubber:"#a6364c"}:t,r.y,r.h,s[name],true);}
  printName(ctx,hostMissing?"DISCONNECT":"SELECT",L.select.center[0],L.select.center[1]+30,hostMissing?9:11,t.print,{maxWidth:86}); // DISCONNECT too: its key is red, and red print could not be read on dark and mid-tone finishes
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
    for(let i=0;i<3;i++){const r={x:L.W/2-117+i*82,y:L.hood.y+6,w:70,h:18};lamp(ctx,r,colors[i],on[i]);text(ctx,["LINK","AB","STALL"][i],r.x+35,r.y+9.5,11,on[i]?"#000000b8":"#ffffffb3");}
  }
}
function lcd(ctx,L,t,s,status) {
  const g=L.glass,{x,y,w,h}=g;ctx.save();ctx.clip(rectPath(g));fill(ctx,rectPath(g),t.lcd);
  if (status.notice && status.hint) {
    paintLCDNotice(ctx,g,t.ink,status,Math.min(14,h*.17));
    ctx.fillStyle="#0000000b";for(let yy=y;yy<y+h;yy+=2)ctx.fillRect(x,yy,w,.65);ctx.restore();return;
  }
  if(status.instruments.lcd!==null){
    paintReadout(ctx,g,t.ink,status.instruments.lcd);
    ctx.fillStyle="#0000000b";for(let yy=y;yy<y+h;yy+=2)ctx.fillRect(x,yy,w,.65);ctx.restore();return;
  }
  const gauges=L.mode==="wheel"?[["STR",s.steer,true],["BRK",s.brake,false],["GAS",s.gas,false]]:[["ROLL",s.roll,true],["PTCH",-s.pitch,true],["THR",s.throttle,false]];
  const signed=gauges.filter(g=>g[2]),plain=gauges.filter(g=>!g[2]),pad=w*.05,rowH=h/(1+signed.length+(plain.length?1:0)),size=Math.max(7/L.scale,rowH*.42);
  ctx.font=`800 ${size*1.1}px Pixel,monospace`;
  const name=(status.label||status.name||"CLASSIC").toUpperCase(),nameW=ctx.measureText(name).width;
  lcdLabel(ctx,name,x+pad,y+rowH/2,size*1.1,t.ink,{pixel:true,align:"left",maxWidth:w*.57});
  const tag=L.mode==="flight"&&s.throttle>=.9?"AB":status.tilt?"TILT":"DRAG";
  ctx.font=`400 ${size*.9}px Pixel,monospace`;const tagW=ctx.measureText(tag).width;
  lcdLabel(ctx,tag,x+w-pad,y+rowH/2,size,t.ink+"bf",{pixel:true,align:"right",weight:400,maxWidth:w*.33});
  const bar=([label,value,isSigned],b)=>{
    ctx.font=`800 ${size}px Pixel,monospace`;const labelWidth=ctx.measureText(label).width;
    const labelW=Math.max(b.w*(isSigned?.2:.3),labelWidth+4),track={x:b.x+labelW,y:b.y+rowH*.26,w:b.w-labelW,h:rowH*.48};
    text(ctx,label,b.x+labelWidth/2,b.y+rowH/2,size,t.ink,{pixel:true});
    const count=isSigned?21:12,gap=Math.max(1.5,track.w*.012),seg=(track.w-gap*(count-1))/count;
    for(let i=0;i<count;i++){const mid=10,reach=Math.round(Math.abs(value)*mid),notch=isSigned&&i===mid;
      const lit=isSigned?(i===mid||(value<0?i<mid&&i>=mid-reach:i>mid&&i<=mid+reach)):i<Math.round(value*count);
      ctx.fillStyle=t.ink+(lit?"ff":"1a");ctx.fillRect(track.x+i*(seg+gap),track.y-(notch?track.h*.25:0),seg,track.h*(notch?1.5:1));
    }
  };
  signed.forEach((g,i)=>bar(g,{x:x+pad,y:y+rowH*(i+1),w:w-2*pad}));
  const each=(w-pad*2-pad*(plain.length-1))/plain.length;
  plain.forEach((g,i)=>bar(g,{x:x+pad+i*(each+pad),y:y+rowH*(1+signed.length),w:each}));
  ctx.fillStyle="#0000000b";for(let yy=y;yy<y+h;yy+=2)ctx.fillRect(x,yy,w,.65);ctx.restore();
}

export function paintHardwareDynamic(ctx,L,t,s,status,now,drawRim,labels,cache=(id,key,rect,paint)=>paint(ctx)) {
  if(L.mode==="wheel"){
    for(const [isGas,value] of [[false,s.brake],[true,s.gas]]){
      const r=isGas?L.gas:L.brake;
      cache(isGas?"gas":"brake",value,inset(r,-36,-24),off=>pedal(off,L,t,isGas,value));
    }
    ctx.save();ctx.translate(L.cx,L.cy);ctx.rotate(rad(s.steer*(s.half??45)));ctx.translate(-L.cx,-L.cy);if(s.keys.has("shoulder.left")||s.keys.has("shoulder.right"))paintWheelRim(ctx,L,s.keys);else drawRim();ctx.restore();
  }else {
    cache("lever",s.throttle,{x:L.lever.x+L.lever.w/2-82,y:L.lever.y-48,w:164,h:L.lever.h+96},off=>lever(off,L,s));
    attitude(ctx,L,s,status.instruments.attitude);
    cache("fire",s.fire,{x:L.fire.x-L.fire.r-28,y:L.fire.y-L.fire.r-28,w:(L.fire.r+28)*2,h:(L.fire.r+28)*2},off=>faceKey(off,[L.fire.x,L.fire.y],L.fire.r,t.mixed?t.buttons[2]:"#d93a3f","FIRE",t.mixed?t.labels[2]:"#fff",s.fire,false,t.mixed,t.buttonRims?.[2]));
  }
  for(const [id,x,y,r] of L.keys){const pos=FACE_IDS.indexOf(id);
    cache(id,`${s.keys.has(id)}/${labels[id]}`,{x:x-r-20,y:y-r-20,w:(r+20)*2,h:(r+20)*2},off=>faceKey(off,[x,y],r,t.buttons[pos],labels[id]||"",t.labels[pos],s.keys.has(id),!t.mixed&&(t.buttonFX??t.fx)==="neon",t.mixed,t.buttonRims?.[pos]));
  }
  cache("dash-keys",`${s.select}/${s.start}/${!!s.menu}/${!!s.center}/${!!status.hostMissing}`,{x:L.menu.x-18,y:L.menu.y-16,w:L.center.x+L.center.w-L.menu.x+36,h:76},off=>dashKeys(off,L,t,s,status.hostMissing));
  instruments(ctx,L,s,status,now,t);lcd(ctx,L,t,s,status);
}

// Exclude translucent wells and all fixed print before painting body-only decoration.
export function decorateHardware(ctx, l, t, skin, time = null) {
  return (c, p) => {
    c.save();
    const avoid = q => { const mask = new Path2D(); mask.rect(-4000,-4000,12000,12000); mask.addPath(q); c.clip(mask,'evenodd'); };
    const rect = (r,pad=0) => avoid(roundRect(r.x-pad,r.y-pad,(r.w??r.width)+pad*2,(r.h??r.height)+pad*2,4));
    rect(l.bezel,2);
    for(const name of ['select','start','menu','center']) { const r=l[name]; rect({x:r.center[0]-48,y:r.center[1]-25,w:96,h:65}); }
    for(const [,x,y] of l.keys)rect({x:x-50,y:y-50,w:100,h:100});
    if(l.mode==='wheel') { for(const r of [l.gas,l.brake,...l.meters])rect(r,16); for(const r of l.pedalLabels)rect({x:r.x-65,y:r.y-18,w:130,h:36}); }
    else {rect(l.lever,46);rect({x:l.lever.x+l.lever.w,y:l.lever.y-20,w:130,h:l.lever.h+60});rect({x:l.fire.x-l.fire.r-20,y:l.fire.y-l.fire.r-20,w:l.fire.r*2+40,h:l.fire.r*2+40});rect({x:l.throttleLabel.x-95,y:l.throttleLabel.y-18,w:190,h:36});}
    const body={width:l.W,height:l.H,outline:p};paintFinish(c,body,t,skin);
    if(time!==null)paintEffects(c,body,t,skin,time);
    c.restore();
  };
}
