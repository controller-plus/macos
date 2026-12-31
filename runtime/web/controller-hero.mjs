import { tr, profileLabel } from './locale.mjs';
import {capitals} from './said-surface.mjs';
// The live picture of the phone's controller, with a tag on every control saying what it sends.
import {mountLookPreview} from './look-preview.mjs';
import {phonePreview} from './look-options.mjs';
import {BUTTONS} from '../sdk/src/controls.mjs';
import {identity} from './profile-model.mjs';
import {targetLabel,typeOf,padReady,presetFaceLabels,presetLabelSet,presetCaptions} from './preset-model.mjs';
import {targetTag,stickTag,said,saidStick} from './tags.mjs';
import {labelCenter,bodyPath} from '../sdk/web/gamepad-layout.mjs';
import {partsView,normalizeParts} from '../sdk/web/gamepad-parts.mjs';
import {phoneParts,partsTable,EXTRA} from './parts-studio.mjs';
import {stickKeys} from './stick-keys.mjs';
const el=(tag,props={},...children)=>{const n=Object.assign(document.createElement(tag),props);n.append(...children.filter(v=>v!=null));return n;};
export const STICK=20;
// What each control is called. The four face buttons take the letter or shape the family prints on them;
// a button of a built controller that has a name of its own (the six's C, the nine's 5) is called by it.
export function controlName(i,type='xbox',names=null){
 if(names?.has(i))return names.get(i);
 if(i>=EXTRA)return tr('Extra button');
 const face=type==='nintendo'?['B','A','Y','X']:type==='playstation'?[tr('Cross'),tr('Circle'),tr('Square'),tr('Triangle')]:['A','B','X','Y'];
 if(i>=30)return (i<34?tr('Left stick'):tr('Right stick'))+' · '+[tr('Up'),tr('Down'),tr('Left'),tr('Right')][(i-30)%4];
 if(i>=STICK)return i===STICK?tr('Left stick'):tr('Right stick');
 if(i>=16)return (i===16?tr('Left stick'):tr('Right stick'))+' · '+tr('Double tap');
 return i<4?type==='playstation'?face[i]:tr('Button {0}',face[i]):[tr('Left shoulder'),tr('Right shoulder'),tr('Left trigger'),tr('Right trigger'),'Select','Start',tr('Left stick tap'),tr('Right stick tap'),tr('D-pad up'),tr('D-pad down'),tr('D-pad left'),tr('D-pad right')][i-4];
}
/**
 * Reads and writes one control's target in a profile's table (through the phone's own A/B swap).
 * `built` is a built controller's table (partsTable) and its combination: its extra buttons are
 * rows from EXTRA on; giving one a target saves the combination in the profile if it is not there.
 */
export function tableAccess(phone,built=null){
 const physical=phone.profile?.buttons||identity(),logical=i=>Math.max(0,physical.indexOf(i)),extra=i=>built?.table.extras.find(e=>e.index===i)?.id;
 return {
  get(c,i){if(i>=EXTRA){const id=extra(i);return id&&c.extras?.[id]||null;}return i>=30?c.sticks[(i-30)>>2].directions[(i-30)%4]:i>=16?c.sticks[i-16].doubleTap||null:logical(i)>=12?c.dpad[logical(i)-12]:c.buttons[logical(i)];},
  set(c,i,t){
   if(i>=EXTRA){const id=extra(i);if(!id)return;if(!c.parts)c.parts=structuredClone(built.parts);const next={...(c.extras||{})};if(t)next[id]=t;else delete next[id];if(Object.keys(next).length)c.extras=next;else delete c.extras;return;}
   if(i>=30)c.sticks[(i-30)>>2].directions[(i-30)%4]=t;else if(i>=16){if(t)c.sticks[i-16].doubleTap=t;else delete c.sticks[i-16].doubleTap;}else if(logical(i)>=12)c.dpad[logical(i)-12]=t;else c.buttons[logical(i)]=t;},
  // The control's own name in the profile ("b4", "d0", "s0", "x:<id>"): what While held is saved
  // under. A stick's double tap is one press, never held.
  slot(i){if(i>=EXTRA){const id=extra(i);return id?'x:'+id:null;}if(i>=30)return 's'+((i-30)>>2);if(i>=16)return null;const j=logical(i);return j>=12?'d'+(j-12):'b'+j;},
  physical,
 };
}
/** The built controller a phone shows for this profile, with its table rows, or null. */
export function builtController(phone,profile,parts){
 const shown=parts!==undefined?parts:phoneParts(phone,profile).shown;
 return shown?{parts:shown,table:partsTable(shown)}:null;
}
export function createControllerHero({host,phone,profile,backend,selected=-1,onSelect=()=>{},overrides={},tags=true}){
 const built=builtController(phone,profile,overrides.parts),names=built?.table.names;
 const type=typeOf(profile),off=!padReady(backend),table=tableAccess(phone,built),hits=new Map();
 let lastInput={axes:[0,0,0,0],buttons:Array(16).fill(0)},lastExtras=[],geometryKey='',current=selected;
 // The six and the nine pack their buttons with no plastic between them: a tag there sits on the
 // lower edge of its own button, like the caption a phone prints under a button.
 const under=new Map(),packed=(g,t)=>!!t.cap&&/^buttons-[69]$/.test(g.l.controls?.find(c=>c.id===t.control)?.part||'');
 const art=el('div',{className:'controller-art pad-picture'});host.append(art);
 const options={...phonePreview(phone),...overrides,interactive:false,name:capitals(profileLabel(profile)),route:tr('CONTROLLER'),onLayout:layout};
 // The shape the profile names; a profile made from an old key layout names none and the phone keeps its own.
 options.mode=overrides.mode||profile.shape||options.mode;
 // Draw what the phone draws: its letters follow the family games see, shapes only if it can draw them.
 // A phone that cannot draw a profile's parts shows the built-in layout the computer asks for.
 const own=phone.settings?.find(r=>r.id==='labels')?.value,ownLabels=['standard','classic','playstation'].includes(own)?own:null;
 const labels=presetFaceLabels(profile,table.physical),captions=presetCaptions(profile,table.physical);
 options.view={...options.view,completeControls:profile.parts&&normalizeParts(profile.parts)?partsView(profile.parts).completeControls:true,labels:ownLabels||presetLabelSet(profile,!!phone.labelShapes),...(labels?{faceLabels:labels}:{}),...(captions&&!tags?{captions}:{})};
 // A controller built from parts is drawn from them (the phone draws the same).
 options.parts=built?.parts||null;
 // A resize may replace the buttons while a key is down.
 function layout(g,size){rebuild(g,size);live();}
 function rebuild(g,size){
  const next=JSON.stringify([size,g.v,g.targets.map(t=>[t.id,t.center])]);if(next===geometryKey)return;geometryKey=next;
  for(const h of hits.values())h.remove();hits.clear();under.clear();if(!tags)return;
  for(const t of g.targets){let i=BUTTONS.indexOf(t.id);if(t.id==='stick.left')i=STICK;if(t.id==='stick.right')i=STICK+1;
   const extra=built?.table.extras.find(e=>e.id===t.id);if(extra)i=extra.index;
   // A stick's own click is a gesture on the stick; a part button that sends it has a tag of its own.
   if(i<0||(i===10||i===11)&&!built?.table.partOf.has(i))continue;
   add(i,t.center,g,size);if(packed(g,t))under.set(i,t);
  }
  // A stick that sends keys shows its four keys around it; each is clicked to change that key.
  for(const t of g.targets){const side=t.id==='stick.left'?0:t.id==='stick.right'?1:-1;if(side<0||profile.sticks[side].mode!=='keys')continue;
   const reach=(g.l.well||g.l.cap||52)*.8;[[0,-1],[0,1],[-1,0],[1,0]].forEach(([dx,dy],d)=>add(30+side*4+d,[t.center[0]+dx*reach,t.center[1]+dy*reach],g,size));}
  // A second D-pad that steers the right stick carries the right stick's tag.
  const steer=g.l.controls?.find(c=>c.kind==='dpad'&&c.sends==='stick.right');if(steer&&!hits.has(STICK+1))add(STICK+1,steer.center,g,size);
  placeLabels(g,size);
 }
 const held=[{},{}];
 const readout=host.closest?.('.hero')?.querySelector('.hero-hint'), idle=readout?.textContent;
 function levels(f){
  if(!readout)return;
  const fields=[];
  for(const side of [0,1]){
   const i=side*2,x=lastInput.axes[i],y=lastInput.axes[i+1],spec=profile.sticks[side];
   const amt=Math.round(Math.min(1,Math.hypot(x,y))*100),name=side?'R':'L';
   const dirs=stickKeys(x,y,held[side]);
   if(!amt)continue;
   if(spec.mode==='keys'){
    const names=dirs.flatMap((on,d)=>on&&spec.directions[d]?[targetLabel(spec.directions[d],type)]:[]);
    fields.push(name+' '+amt+'% → '+(names.join(' + ')||'–'));
   }else if(!off && (spec.mode==='left'||spec.mode==='right')){
    const j=spec.mode==='right'?2:0;
    fields.push(name+' '+amt+'% → '+(spec.mode==='right'?'R':'L')+' '+Math.round(Math.min(1,Math.hypot(f.axes[j],f.axes[j+1]))*100)+'%');
   }else fields.push(name+' '+amt+'%');
  }
  for(const i of [6,7])if(f.buttons[i])fields.push((i===6?'L2':'R2')+' '+Math.round(f.buttons[i]*100)+'%');
  readout.textContent=fields.join('   ·   ')||idle;
 }
 const live=()=>{for(const [i,h]of hits)h.classList.toggle('live',i>=EXTRA?lastExtras.includes(built?.table.extras.find(e=>e.index===i)?.id):i>=30?stickKeys(lastInput.axes?.[((i-30)>>2)*2]||0,lastInput.axes?.[((i-30)>>2)*2+1]||0,held[(i-30)>>2])[(i-30)%4]:i>=STICK?Math.hypot(lastInput.axes?.[(i-STICK)*2]||0,lastInput.axes?.[(i-STICK)*2+1]||0)>.3||lastInput.buttons?.[10+i-STICK]>.5:lastInput.buttons?.[i]>.5);};
 function add(i,center,g,size){
  const x=(g.v.x+center[0]*g.v.scale)/size.width*100,y=(g.v.y+center[1]*g.v.scale)/size.height*100,stick=i===STICK||i===STICK+1,key=i>=30&&i<EXTRA;
  // A stick's direction key has nothing drawn of its own: its tag is the whole control.
  const b=el('button',{type:'button',className:'control-hit'+(current===i?' selected':'')+(stick?' stick-hit':'')+(key?' key-hit':''),onclick:()=>onSelect(i)});
  const tag=stick?stickTag(profile.sticks[i-STICK],{type,off}):targetTag(table.get(profile,i),{type,off});
  b.dataset.control='b'+i;b.dataset.focusKey='control:'+i;b.setAttribute('aria-pressed',String(current===i));
  b.setAttribute('aria-label',tr('{0} · sends {1}',controlName(i,type,names),stick?saidStick(profile.sticks[i-STICK],type):said(table.get(profile,i),type))+(off&&tag.classList.contains('tag-pad')?tr(' · gamepad buttons do nothing on this computer yet'):''));
  b.style.left=x+'%';b.style.top=y+'%';b.append(tag);
  const sent=stick?null:table.get(profile,i);if(stick?profile.sticks[i-STICK].mode===(i===STICK?'left':'right'):sent?.type==='pad'&&sent.button===i)b.classList.add('as-printed');
  art.append(b);hits.set(i,b);
 }
 // Each tag sits on the nearest clear piece of the body: never over another tag, a control's own
 // letter, the LCD or the printed SELECT and START, and always inside the picture.
 function placeLabels(g,size){
  const scale=g.v.scale,point=c=>[g.v.x+c[0]*scale,g.v.y+c[1]*scale];
  const obstacles=g.targets.map(t=>{const [x,y]=point(t.center),r=packed(g,t)?t.cap*scale*.45:t.cap&&!t.id.startsWith('stick.')?t.cap*scale*.85:t.id.startsWith('stick.')?(g.l.cap||52)*scale:t.id.startsWith('face.')?(g.l.faceRadius||t.radius||32)*scale*.8:t.id.startsWith('dpad.')?(g.l.arm||62)*scale*.28:9*size.width/720;return {x:x-r,y:y-r,w:r*2,h:r*2};});
  for(const c of [g.l.select,g.l.start].filter(Boolean)){
   const [x,y]=point(labelCenter(g.l,c,g.l.kind==='complete'?9:11));obstacles.push({x:x-27*scale,y:y-14*scale,w:54*scale,h:28*scale});
  }
  if(g.l.lcd){const [x,y,w,h]=g.l.lcd,[left,top]=point([x,y]);obstacles.push({x:left,y:top,w:w*scale,h:h*scale});}
  // What a tag may never cover. A stick whose keys are printed on its rim keeps only its knob clear.
  const knobOf=n=>{const [sx,sy]=point(g.targets[n].center),r=(g.l.cap||52)*scale;return {x:sx-r*.4,y:sy-r*.4,w:r*.8,h:r*.8};};
  const rimmed=new Set([0,1].filter(side=>hits.has(30+side*4)).map(side=>g.targets.findIndex(t=>t.id===(side?'stick.right':'stick.left'))));
  art.dataset.glyphBoxes=JSON.stringify(obstacles.map((o,n)=>rimmed.has(n)?knobOf(n):o));
  const shell=g.l.bounds&&(g.l.grips||['console','compact'].includes(g.l.kind))?bodyPath(g.l):null,context=shell?document.createElement('canvas').getContext('2d'):null;
  const placed=[],overlap=(a,b)=>a.x<b.x+b.w+3&&a.x+a.w+3>b.x&&a.y<b.y+b.h+3&&a.y+a.h+3>b.y;
  // A stick's four keys go first: each sits on the stick's rim on its own side (up above, left to
  // the left), as if printed there, or at the nearest clear place to that. Only the stick's knob
  // stays uncovered. The tag is the control, so the control moves to where its tag fits.
  for(const [i,h]of hits){
   if(!h.classList.contains('key-hit'))continue;
   const at=g.targets.findIndex(t=>t.id===((i-30)>>2?'stick.right':'stick.left')),[sx,sy]=point(g.targets[at].center),r=(g.l.cap||52)*scale,knob=knobOf(at);
   const k=h.querySelector('kbd'),w=k.offsetWidth+4,hg=k.offsetHeight+4,[dx,dy]=[[0,-1],[0,1],[-1,0],[1,0]][(i-30)%4],blocked=[...obstacles.filter((o,n)=>n!==at),knob];
   const ix=sx+dx*r,iy=sy+dy*r;let best=null;
   for(let y=4;y<=size.height-hg-4;y+=2)for(let x=4;x<=size.width-w-4;x+=2){
    const d=(x+w/2-ix)**2+(y+hg/2-iy)**2;if(best&&d>=best.d)continue;
    const box={x,y,w,h:hg};if(!blocked.some(o=>overlap(box,o))&&!placed.some(o=>overlap(box,o)))best={box,d};
   }
   if(!best)continue;placed.push(best.box);
   h.style.left=(best.box.x+w/2)/size.width*100+'%';h.style.top=(best.box.y+hg/2)/size.height*100+'%';
  }
  for(const [i,h]of hits){
   if(h.classList.contains('key-hit'))continue;
   const k=h.querySelector('kbd'),w=k.offsetWidth,hg=k.offsetHeight,cx=parseFloat(h.style.left)/100*size.width,cy=parseFloat(h.style.top)/100*size.height;
   const preferred=({0:[0,1],1:[1,0],2:[-1,0],3:[0,-1],4:[0,1],5:[0,1],6:[0,1],7:[0,1],8:[-1,1],9:[1,1],12:[0,-1],13:[1,0],14:[-1,0],15:[1,0],20:[1,0],21:[0,-1],30:[0,-1],31:[0,1],32:[-1,0],33:[1,0],34:[0,-1],35:[0,1],36:[-1,0],37:[1,0]})[i]||[0,1];
   // The nearest place wins; whether something is in the way is asked only for a place nearer than the best so far.
   const low=under.has(i)?under.get(i).cap*scale:0;let box=null,nearest=Infinity;
   for(let y=4;y<=size.height-hg-4;y+=5)for(let x=4;x<=size.width-w-4;x+=5){
    const dx=x+w/2-cx,dy=y+hg/2-cy,score=low?dx*dx+(dy-low)*(dy-low):dx*dx+dy*dy-(dx*preferred[0]+dy*preferred[1])*18;
    if(score>=nearest)continue;
    const at={x,y,w,h:hg};if(obstacles.some(o=>overlap(at,o))||placed.some(o=>overlap(at,o)))continue;
    if(i===13&&shell&&![[x,y],[x+w,y],[x,y+hg],[x+w,y+hg]].every(([px,py])=>context.isPointInPath(shell,(px-g.v.x)/scale,(py-g.v.y)/scale)))continue;
    box=at;nearest=score;
   }
   if(!box)continue;placed.push(box);
   const dx=box.x+w/2-cx,dy=box.y+hg/2-cy;
   k.style.left='calc(50% + '+dx+'px)';k.style.top='calc(50% + '+dy+'px)';k.style.transform='translate(-50%,-50%)';
   const line=el('span',{className:'control-leader',ariaHidden:'true'}),angle=Math.atan2(dy,dx),radius=Math.min(h.offsetWidth,h.offsetHeight)*.46;
   const edge=Math.min(Math.abs(w/2/(Math.cos(angle)||.001)),Math.abs(hg/2/(Math.sin(angle)||.001)));
   Object.assign(line.style,{left:'calc(50% + '+Math.cos(angle)*radius+'px)',top:'calc(50% + '+Math.sin(angle)*radius+'px)',width:Math.max(0,Math.hypot(dx,dy)-radius-edge)+'px',transform:'rotate('+angle+'rad)'});h.prepend(line);
  }
 }
 // The first layout runs synchronously and needs the live input handlers.
 const stop=mountLookPreview(art,options);
 return {
  /** Moves the highlight to the control being edited (a stick's tap and double tap light the stick). */
  select(i){current=i>=EXTRA?i:i>=30?(hits.has(i)?i:STICK+((i-30)>>2)):i===10||i===16?STICK:i===11||i===17?STICK+1:i;for(const [id,h]of hits){h.classList.toggle('selected',id===current);h.setAttribute('aria-pressed',String(id===current));}},
  monitor(f){lastInput=f.raw||f;levels(f);lastExtras=f.extras||[];stop.monitor({...(f.raw||f),extra:lastExtras});live();},
  /** Draws for the picture's size right now, after the page around it has changed. */
  fit(){stop.fit();},
  destroy(){stop();art.remove();},
 };
}
