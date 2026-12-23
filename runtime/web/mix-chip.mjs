import { tr } from './locale.mjs';
import {mixTheme,matchedLook,luminance,partName} from '../sdk/web/look-mix.mjs';
import {paintPlastic,paintFinish,paintEffects,roundRect,fill,linear} from '../sdk/web/gamepad-paint.mjs';
import {faceKey} from '../sdk/web/wheel-flight-paint.mjs';

// Fixed, well-lit frames keep motion choices legible, including with reduced motion enabled.
// Use phone-sized geometry: a 360-unit sheen must not sweep across a 144-unit thumbnail.
export function paintPartChip(canvas,part,value,current=matchedLook()){
 const look={...current,[part]:value},t=mixTheme(look),ctx=canvas.getContext('2d'),W=720,H=380;
 canvas.width=160;canvas.height=124;ctx.scale(160/W,84/H);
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
  for(const [i,c]of t.buttons.entries())faceKey(ctx,[116+i*162,190],69,c,['Y','B','A','X'][i],t.labels[i],false,false,true,dark?'#171320':'#f2eee5');
 }
 if(part==='screen'){
  fill(ctx,roundRect(62,44,596,292,35),t.bezel);fill(ctx,roundRect(87,69,546,242,13),t.lcd);
  ctx.fillStyle=t.ink;ctx.font='bold 77px monospace';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(tr('READY'),W/2,H/2);
 }
 // The caption is part of the swatch. Several approved parts have exactly the same paint;
 // their source names distinguish them without inventing new colours or hiding choices.
 ctx.setTransform(1,0,0,1,0,0);ctx.fillStyle=dark?'#e6e1d8':'#12101c';ctx.fillRect(0,84,160,40);
 ctx.fillStyle=dark?'#211c2e':'#f4f1ff';ctx.font='700 38px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';
 const name=partName(part,value).replace(/ screen$/,'');ctx.fillText(name,80,103,154);
}
