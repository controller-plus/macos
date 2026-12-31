import {tr} from './locale.mjs';
import {mountLookPreview} from './look-preview.mjs';
import {paintControls,paintShell,padTheme,roundRect,fill,text} from '../sdk/web/gamepad-paint.mjs';
import {padLayout,screenFit} from '../sdk/web/gamepad-layout.mjs';
import {pairPart} from '../sdk/web/gamepad-parts.mjs';
import {STANDARD_LABELS,CLASSIC_LABELS,NEUTRAL} from '../sdk/src/controls.mjs';
import {SHAPE_LABELS} from '../sdk/web/face-shapes.mjs';
export const OPTION_NAMES = {
 layout:{auto:'Follow the game',full:'Two sticks',classic:'D-pad',stick:'One stick',two:'Two buttons',compact:'Compact'},
 labels:{auto:'Follow the game',standard:'A at the bottom (Xbox style)',classic:'B at the bottom (Nintendo style)',playstation:'Shapes (PlayStation style)'},
 triggers:{inner:'Beside the screen',stacked:'Above the shoulders',off:'Hidden'},
 'remote-hand':{left:'Left hand',right:'Right hand'},
};
export const OPTION_TITLES={labels:'Button letters','button-haptics':'Button vibration','pixel-fx':'Button sparks','remote-hand':'Hand','remote-buttons':'Remote buttons','remote-stick':'Remote stick',mode:'Shape',triggers:'Trigger position'};
export function keyboardChoices(group){
 group.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
  const choices=[...group.querySelectorAll('[role=radio]')],index=choices.indexOf(document.activeElement);if(index<0)return;
  e.preventDefault();const next=e.key==='Home'?0:e.key==='End'?choices.length-1:(index+(['ArrowLeft','ArrowUp'].includes(e.key)?-1:1)+choices.length)%choices.length;
  choices.forEach((b,i)=>b.tabIndex=i===next?0:-1);choices[next].focus();
 });
}
export function paintTile(host,options){
 let stop,dead=false;
 const observer=new IntersectionObserver(entries=>{if(dead||!entries.some(e=>e.isIntersecting))return;observer.disconnect();
  stop=mountLookPreview(host,{...options,effects:options.effects??true,time:3200,interactive:false,onLayout:()=>requestAnimationFrame(()=>stop?.())});
 });observer.observe(host);return ()=>{dead=true;observer.disconnect();stop?.();};
}
export function paintLetterTile(host,value){
 const canvas=document.createElement('canvas');canvas.width=160;canvas.height=160;host.append(canvas);
 const ctx=canvas.getContext('2d'),l=padLayout({screen:screenFit(920,460)}),names=value==='classic'?CLASSIC_LABELS:value==='playstation'?SHAPE_LABELS:STANDARD_LABELS;
 l.faceLabelScale=1.8;const radius=l.dish+10,scale=Math.min(240,160)/(radius*2);ctx.translate(80,80);ctx.scale(scale,scale);ctx.translate(-l.face[0],-l.face[1]);
 paintShell(ctx,l,padTheme('classic'),'classic');paintControls(ctx,l,padTheme('classic'),NEUTRAL(),value==='auto'?Object.fromEntries(Object.keys(STANDARD_LABELS).map(id=>[id,'?'])):names);
 if(value==='auto'){ctx.setTransform(1,0,0,1,0,0);fill(ctx,roundRect(10,57,140,48,12),'#a9b88d');text(ctx,'AUTO ⇄',80,81,25,'#132013');}
}
// "No controller": four keys and a mouse on the same grey plastic, where the others show a face cluster.
export function paintKeysTile(host){
 const canvas=document.createElement('canvas');canvas.width=160;canvas.height=160;host.append(canvas);
 const ctx=canvas.getContext('2d'),t=padTheme('classic'),cap=(x,y,word)=>{fill(ctx,roundRect(x,y+4,36,36,8),'#17171c');fill(ctx,roundRect(x,y,36,34,8),t.stick);fill(ctx,roundRect(x+3,y+2,30,26,6),'#3a3a44');text(ctx,word,x+18,y+16,17,'#fff');};
 fill(ctx,roundRect(0,0,160,160,26),t.bottom);fill(ctx,roundRect(0,0,160,152,26),t.top);
 cap(48,34,'W');cap(10,74,'A');cap(48,74,'S');cap(86,74,'D');
 // The mouse, beside the keys: body, the line between its buttons, the wheel.
 fill(ctx,roundRect(126,54,26,58,13),'#17171c');fill(ctx,roundRect(126,50,26,58,13),t.stick);fill(ctx,roundRect(138,52,2,20,1),'#55555f');fill(ctx,roundRect(136,58,6,12,3),'#fff');fill(ctx,roundRect(128,73,22,2,1),'#55555f');
}
// Structure is a diagram: never inherit a finish, mix, custom colour or effect from the phone.
// The painter still supplies the actual geometry and materials.
export function structurePreview(id,value,preview={},accent='#ff5a5f'){
 const theme={...padTheme('classic')};
 // A part tile: that part alone on its side of the pad (the other side bare), in the accent. A
 // second-part tile shows the side's first part (preview.first) with that part under it.
 if(id.startsWith('part-')){
  const second=id.endsWith('-2'),side=second?id.slice(5,-2):id.slice(5);
  if(side==='shoulders'){theme.bumper=accent;theme.trigger=accent;}else theme.sideTint={[side]:accent};
  return {finish:'classic',look:null,theme,colour:null,lcdColour:null,effects:false,pixelFX:'off',mode:'gamepad',layout:'auto',triggers:'inner',labels:'standard',view:{},
   parts:{left:'none',right:'none',shoulders:side==='shoulders'?value:'none',...(side==='shoulders'?{}:{[side]:second?pairPart(preview.first||'none',value)||'none':value})},framing:id};
 }
 if(id==='layout'){theme.dpad=accent;theme.stick=accent;}
 if(id==='triggers')theme.trigger=accent;
 if(id==='shape'||id==='mode')theme.rim=accent;
 return {finish:'classic',look:null,theme,colour:null,lcdColour:null,effects:false,pixelFX:'off',
  mode:'gamepad',layout:'full',triggers:'inner',labels:'standard',view:{},
  ...(id==='shape'||id==='mode'?{mode:value}:id.startsWith('remote-')?{mode:'remote',hand:preview.hand||'right',remoteButtons:preview.remoteButtons??'2',remoteStick:preview.remoteStick??true,
   ...(id==='remote-hand'?{hand:value,remoteButtons:'2',remoteStick:true,handAccent:accent}:id==='remote-buttons'?{remoteButtons:value}:{remoteStick:value==='on'})}:{[id]:value}),
  ...(id==='layout'&&value==='auto'?{automatic:true}:{}),
  ...(id==='triggers'?{framing:'triggers'}:id==='remote-buttons'||id==='remote-stick'?{framing:'remote-controls'}:{}),
 };
}
export function pictureChoices({id,title,options,value,change,preview={}}){
 const stops=[],group=document.createElement('div');group.dispose=()=>stops.forEach(stop=>stop());group.className='picture-choices';group.dataset.choice=id;group.setAttribute('role','radiogroup');group.setAttribute('aria-label',title);
 for(const [v,n]of options){const b=document.createElement('button');b.type='button';b.className='picture-choice'+(v===value?' on':'');b.dataset.value=v;b.dataset.focusKey=id+':'+v;b.setAttribute('role','radio');b.setAttribute('aria-checked',String(v===value));b.tabIndex=v===value?0:-1;
  const art=document.createElement('span');art.className='choice-art';if((id==='shape'||id==='mode')&&v==='remote'||id.startsWith('remote-'))art.classList.add('remote-choice-art');const name=document.createElement('span');name.textContent=tr(OPTION_NAMES[id]?.[v]||n);b.append(art,name);
  b.onclick=()=>{for(const x of group.children){const on=x===b;x.classList.toggle('on',on);x.setAttribute('aria-checked',String(on));x.tabIndex=on?0:-1;}change(v);};group.append(b);
  if(id==='labels')paintLetterTile(art,v);else {
   // The group is mounted by the caller before the lazy tile is painted.
   const settings=structurePreview(id,v,preview);
   requestAnimationFrame(()=>{const accent=getComputedStyle(group).getPropertyValue('--mode').trim()||'#ff5a5f';Object.assign(settings,structurePreview(id,v,preview,accent));});
   stops.push(paintTile(art,settings));
  }
 }
 keyboardChoices(group);return group;
}
