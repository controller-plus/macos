import { tr } from './locale.mjs';
import {capitals} from './said-surface.mjs';
import {PARTS,mixTheme,matchedLook,luminance} from '../sdk/web/look-mix.mjs';
import {paintPlastic,paintFinish,paintEffects,roundRect,circle,fill,linear,radial,inner,drop,shade,text} from '../sdk/web/gamepad-paint.mjs';

/** A button of a mixed look at rest, as the wheel paints its four: a lit edge, a flat middle and its letter. */
function sampleKey(ctx,[x,y],r,color,letter,ink,rim){
 const cap=circle(x,y,r),gloss=new Path2D(),line=(c,w)=>{ctx.strokeStyle=c;ctx.lineWidth=w;ctx.stroke(cap);};
 drop(ctx,cap,8,6,'#0000008c');
 radial(ctx,cap,[shade(color,.35),color,shade(color,-.3)],x-r*.3,y-r*.35,r*1.45,[0,.45,1]);
 inner(ctx,cap,5,0,-3,'#00000059');line(shade(color,-.45),1.6);
 gloss.ellipse(x,y-r*.5,r*.62,r*.36,0,0,Math.PI*2);linear(ctx,gloss,['#ffffff8c','#ffffff00'],0,y-r*.86,0,y-r*.14);
 fill(ctx,circle(x,y,r*.82),color);line(rim,2);
 text(ctx,letter,x,y,r*1.02,ink,{fit:r*1.7});
}

// Fixed, well-lit frames keep motion choices legible, including with reduced motion enabled.
// Use phone-sized geometry: a 360-unit sheen must not sweep across a 144-unit thumbnail.
export function paintPartChip(canvas,part,value,current=matchedLook()){
 const look={...current,[part]:value},t=mixTheme(look),ctx=canvas.getContext('2d'),W=720,H=380;
 canvas.width=160;canvas.height=84;ctx.scale(160/W,84/H);
 const dark=part==='buttons'?t.buttons.some(c=>luminance(c)<.25):luminance(t.top)<.25;
 canvas.style.background=dark?'#e6e1d8':'#12101c';
 const l={width:W,height:H,outline:roundRect(16,16,W-32,H-32,72),screen:{corner:72,scale:.25}};
 ctx.save();ctx.clip(l.outline);paintPlastic(ctx,l,t,look.body);paintFinish(ctx,l,t,look.body);
 if(part==='effect'){
  // The same grazing light on every effect swatch makes a white reflection visible on Snow.
  // Only the thumbnail's lighting changes; the finish palette and effect renderer are shared.
  linear(ctx,l.outline,['#00000010','#000000b0'],0,0,W,H);
  paintEffects(ctx,l,t,look.body,{sheen:3500,crystal:2250,afterglow:6500,neon:2000,indigo:3500}[value]??3200);
 }
 ctx.restore();
 if(part==='buttons'){
  // The body remains behind the keys. A contrasting well keeps even dark-on-dark sets clear.
  fill(ctx,roundRect(38,88,644,204,90),dark?'#e6e1d8':'#211e2c');
  for(const [i,c]of t.buttons.entries())sampleKey(ctx,[116+i*162,190],69,c,['Y','B','A','X'][i],t.labels[i],dark?'#171320':'#f2eee5');
 }
 if(part==='screen'){
  fill(ctx,roundRect(62,44,596,292,35),t.bezel);fill(ctx,roundRect(87,69,546,242,13),t.lcd);
  ctx.fillStyle=t.ink;ctx.font='700 82px Pixel,monospace';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(capitals(tr('READY')),W/2,H/2,500);
 }
}

// The page is drawn again whenever its phone changes, and Mix and match has more than two hundred of these pictures.
// Each one is painted once and kept: a page drawn again only copies it.
const kept=new Map(),shows=new WeakMap(),KEEP=500;
/** Shows a part's picture on its canvas. Returns false when it is not painted yet and `paint` is false. */
export function showPartChip(canvas,part,value,current,paint=true){
 const key=JSON.stringify([part,value,PARTS.map(p=>current[p]),part==='screen'?capitals(tr('READY')):'']);
 if(shows.get(canvas)===key)return true;
 let picture=kept.get(key);
 if(!picture){
  if(!paint)return false;
  picture=document.createElement('canvas');paintPartChip(picture,part,value,current);
  if(kept.size>=KEEP)kept.delete(kept.keys().next().value);
  kept.set(key,picture);
 }
 canvas.width=picture.width;canvas.height=picture.height;canvas.getContext('2d').drawImage(picture,0,0);
 canvas.style.background=picture.style.background;shows.set(canvas,key);return true;
}
