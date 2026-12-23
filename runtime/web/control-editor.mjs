import { tr } from './locale.mjs';
// The control editor: the panel under the picture. With nothing selected it shows one line and
// the profile's whole table; with a control selected, four large tiles (Gamepad button, Key,
// Mouse, Nothing) and the picture, key field or tiles of the one that is chosen.
import {mountLookPreview} from './look-preview.mjs';
import {structurePreview} from './picture-choices.mjs';
import {BUTTONS} from '../sdk/src/controls.mjs';
import {supportedKeys,isModifier,MODIFIERS,padReady,typeOf,keyTarget,padTarget,mouseTarget,wheelTarget,targetLabel,stickLabel,padLabel,keyLabel,noGamepadText,canRepeat,repeatDefault} from './preset-model.mjs';
import {REPEAT_MODES,REPEAT_NAMES} from './key-repeat.mjs';
import {targetTag,stickTag,keycaps,mouseIcon,padGlyph} from './tags.mjs';
import {controlName as standardName,tableAccess,builtController,STICK} from './controller-hero.mjs';
import {EXTRA} from './parts-studio.mjs';
import {controlName as capName} from '../sdk/web/gamepad-parts.mjs';
import {STANDARD_LABELS,CLASSIC_LABELS} from '../sdk/src/controls.mjs';
import {mixTheme,lookFromRows} from '../sdk/web/look-mix.mjs';
import {previewTheme} from './look-themes.mjs';
import {helpButton} from './help.mjs';
const el=(tag,props={},...children)=>{const n=Object.assign(document.createElement(tag),props);n.append(...children.filter(v=>v!=null));return n;};
const button=(text,fn,cls='chip-btn')=>el('button',{type:'button',className:cls,textContent:text,onclick:fn});
// What the owner is doing in the editor outlives a redraw of the page (a phone report, a save).
const memory=new Map();
const KIND_ICONS={
 pad:'<path d="M7 9h18a5 5 0 0 1 5 5v5a4 4 0 0 1-7 2.500L21.500 20h-11L9 21.500A4 4 0 0 1 2 19v-5a5 5 0 0 1 5-5Z" fill="none" stroke="currentColor" stroke-width="1.800" stroke-linejoin="round"/><path d="M9.500 12.500v5M7 15h5" stroke="currentColor" stroke-width="1.800" stroke-linecap="round"/><circle cx="21" cy="13.500" r="1.400" fill="currentColor"/><circle cx="24" cy="16.500" r="1.400" fill="currentColor"/>',
 key:'<rect x="4" y="7" width="24" height="18" rx="4" fill="none" stroke="currentColor" stroke-width="1.800"/><rect x="8" y="10" width="16" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.400"/><path d="M13 17.500l3-5 3 5M14.200 15.800h3.600" fill="none" stroke="currentColor" stroke-width="1.400" stroke-linecap="round" stroke-linejoin="round"/>',
 mouse:'<path d="M16 5c5 0 8 3.200 8 8v6c0 4.800-3 8-8 8s-8-3.200-8-8v-6c0-4.800 3-8 8-8Z" fill="none" stroke="currentColor" stroke-width="1.800"/><path d="M8 14.500h16M16 5v9.500" stroke="currentColor" stroke-width="1.600"/><rect x="14.500" y="8" width="3" height="5" rx="1.500" fill="currentColor"/>',
 none:'<circle cx="16" cy="16" r="10" fill="none" stroke="currentColor" stroke-width="1.800"/><path d="M9 23L23 9" stroke="currentColor" stroke-width="1.800" stroke-linecap="round"/>',
};
function icon(kind){const n=document.createElementNS('http://www.w3.org/2000/svg','svg');n.setAttribute('viewBox','0 0 32 32');n.setAttribute('aria-hidden','true');n.setAttribute('class','kind-icon');n.innerHTML=KIND_ICONS[kind];return n;}
const kindOf=target=>!target?'none':target.type==='pad'?'pad':target.type==='key'?'key':'mouse';
const stickKind=stick=>['left','right'].includes(stick.mode)?'pad':stick.mode==='keys'?'key':['mouse','scroll'].includes(stick.mode)?'mouse':'none';
const WASD=['KeyW','KeyS','KeyA','KeyD'],ARROWS=['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'],DIRECTIONS=['Up','Down','Left','Right'];

export function createControlEditor({host,phone,profile,backend,selected=-1,select,save,fix=null}){
 const state=memory.get(phone.id)||{kinds:new Map(),listening:null,auto:false,armed:null,mods:new Set(),refused:null};memory.set(phone.id,state);
 // A controller built from parts: its own rows (extras from EXTRA on) and the names its buttons answer to.
 const built=builtController(phone,profile),controlName=(i,t)=>standardName(i,t,built?.table.names);
 // A control the built controller does not have (or an extra of another combination) is not shown.
 if(built&&selected>=0){const stick=selected>=STICK&&selected<EXTRA?(selected<30?selected-STICK:(selected-30)>>2):selected===16?0:selected===17?1:-1;if(!(stick>=0?built.table.rows.includes(STICK+stick):built.table.rows.includes(selected)))selected=-1;}
 else if(selected>=EXTRA)selected=-1;
 const type=typeOf(profile),noPad=type==='none',table=tableAccess(phone,built),canPad=padReady(backend),keys=supportedKeys(backend),events=new AbortController(),stops=[],mounts=[];
 // A stick's four direction fields (30 to 37) belong to that stick's panel; listening and an armed
 // Esc survive a redraw of the panel they belong to, and end when another control is chosen.
 // A built controller's extra buttons (from EXTRA on) are controls of their own.
 const panelOf=i=>i>=30&&i<EXTRA?STICK+((i-30)>>2):i;
 if(state.listening!==null&&panelOf(state.listening)!==selected){state.listening=null;state.mods.clear();}
 if(state.listening===null)state.refused=null;
 if(state.armed!==null&&panelOf(state.armed)!==selected)state.armed=null;
 const commit=edit=>Promise.resolve(save(edit)).catch(()=>{});
 const shownKind=kind=>noPad&&kind==='pad'?'none':kind;
 const target=i=>table.get(profile,i);
 const assign=(i,t)=>{state.listening=null;state.armed=null;state.refused=null;state.mods.clear();state.kinds.delete(i);return commit(c=>table.set(c,i,t));};
 // A stick's keys are four in a row: choosing Keys listens for the first direction without a key,
 // and each key pressed hands listening to the next one (Up, Down, Left, Right), as a game's
 // key setup does. Arrow keys pressed then are keys, not moves between the tiles.
 const openDirection=(side,stick,after)=>{const dirs=stick.mode==='keys'?stick.directions:[null,null,null,null],k=[0,1,2,3].find(k=>k>after&&!dirs[k]);return k===undefined?null:30+side*4+k;};
 const setDirection=(i,t)=>{const side=(i-30)>>2,j=(i-30)%4,stick=profile.sticks[side];
  state.listening=openDirection(side,stick,j);state.auto=state.listening!==null;state.armed=null;state.refused=null;state.mods.clear();
  const done=commit(c=>{const s=c.sticks[side];if(s.mode!=='keys'){s.mode='keys';s.directions=[null,null,null,null];}s.directions[j]=t;});render();return done;};
 // A key this computer cannot press is never ignored silently while the field listens.
 const refusedText=()=>tr('This computer cannot press ')+keyLabel(state.refused)+'. Press another key.';
 // Every part of the editor carries its own ? beside its name.
 const labelled=(title,content,id)=>{const label=el('span',{className:'option-label',textContent:title});label.append(helpButton(id));const f=el('div',{className:'inspector-field editor-field'},label,content);f.dataset.helpOption=id;f.dataset.helpLinked=id;return f;};
 const note=(text,cls='editor-note')=>el('p',{className:cls,textContent:text});
 function dispose(){mounts.length=0;for(const stop of stops.splice(0))stop();}
 // The same four tiles for a button and for a stick; the words change, the places do not.
 function kindTiles(i,current,names,choose){
  const group=el('div',{className:'target-kinds',role:'radiogroup',ariaLabel:tr('What ')+controlName(i,type)+' sends'});
  // A profile games see no controller for has no gamepad button or stick to choose.
  for(const [kind,title,sub]of names){
   if(noPad&&kind==='pad')continue;
   const on=kind===current,b=el('button',{type:'button',className:'kind-tile'+(on?' on':''),tabIndex:on?0:-1,onclick:()=>choose(kind)},icon(kind),el('b',{textContent:title}),el('small',{textContent:sub}));
   b.dataset.kind=kind;b.dataset.focusKey='kind:'+kind;b.setAttribute('role','radio');b.setAttribute('aria-checked',String(on));group.append(b);
  }
  return group;
 }
 // A small gamepad drawn by the real painter, in the family games see. Click the target on it.
 // A keyboard user keeps their place on it: the picture is drawn once the editor is in the page, so
 // its targets exist when a redraw of the page puts the focus back, and a redraw of the picture
 // moves the same targets instead of replacing them.
 function padPicker(label,chosen,pick,sticksOnly=false){
  const wrap=el('div',{className:'pad-picker'+(canPad?'':' unavailable'),role:'group',ariaLabel:label}),art=el('div',{className:'pad-picker-art'});wrap.append(art);
  const settings={...structurePreview('layout','full'),theme:undefined,labels:type==='nintendo'?'classic':type==='playstation'?'playstation':'standard',interactive:false};
  const hits=new Map();
  mounts.push(()=>stops.push(mountLookPreview(art,{...settings,onLayout(g,size){
   const drawn=new Set();
   for(const t of g.targets){
    const stick=t.id.startsWith('stick.'),index=stick?(sticksOnly?(t.id==='stick.left'?'left':'right'):t.id==='stick.left'?10:11):BUTTONS.indexOf(t.id);
    if(index===-1||sticksOnly&&!stick)continue;
    let b=hits.get(index);
    if(!b){
     const name=sticksOnly?(index==='left'?tr('Left stick'):tr('Right stick')):padLabel(index,type),on=chosen===index;
     b=el('button',{type:'button',className:'pad-target'+(stick?' pad-target-stick':'')+(on?' on':''),disabled:!canPad,onclick:()=>pick(index)});
     b.dataset.pad=String(index);b.dataset.focusKey='pad:'+index;b.setAttribute('aria-label',name);b.setAttribute('aria-pressed',String(on));b.title=name;
     art.append(b);hits.set(index,b);
    }
    drawn.add(index);
    b.style.left=(g.v.x+t.center[0]*g.v.scale)/size.width*100+'%';b.style.top=(g.v.y+t.center[1]*g.v.scale)/size.height*100+'%';
   }
   for(const [index,b]of hits)if(!drawn.has(index)){b.remove();hits.delete(index);}
  }})));
  // Arrow keys walk the targets by position; Enter or Space chooses. Nothing is chosen by moving.
  wrap.addEventListener('keydown',e=>{const dir={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];if(!dir||!e.target.matches?.('.pad-target'))return;e.preventDefault();
   const from=e.target.getBoundingClientRect(),cx=from.x+from.width/2,cy=from.y+from.height/2;let best=null,score=Infinity;
   for(const b of hits.values()){if(b===e.target)continue;const r=b.getBoundingClientRect(),dx=r.x+r.width/2-cx,dy=r.y+r.height/2-cy,along=dx*dir[0]+dy*dir[1],across=Math.abs(dx*dir[1])+Math.abs(dy*dir[0]);if(along<=2)continue;const s=along+across*2.200;if(s<score){score=s;best=b;}}
   best?.focus();});
  if(!canPad){
   // The sentence and the way out sit above the editor when this profile already sends gamepad
   // buttons; a profile of keys says it here, where a gamepad button would be chosen.
   const line=el('div',{className:'row-note pad-unavailable',role:'status'},el('b',{textContent:phone.inputProblem?.code==='gamepad'?tr('Gamepad buttons cannot be chosen on this computer yet.'):noGamepadText(backend.os)}));
   if(fix&&phone.inputProblem?.code!=='gamepad')for(const f of fix)line.append(button(f.label,f.action,'btn small'));
   wrap.append(line);
  }else wrap.append(note(sticksOnly?tr('Click the stick this one should move.'):tr('Click the button this one should press.')));
  return wrap;
 }
 // "Press any key now": listens, shows the key as a keycap, takes modifiers, and can be cleared.
 function keyField(i,current,{small=false,label}={}){
  const listening=state.listening===i,has=current?.type==='key';
  const b=el('button',{type:'button',className:'key-target'+(small?' small':'')+(listening?' listening':'')+(has?' has-key':''),onclick:()=>{state.listening=listening&&!state.auto?null:i;state.auto=false;state.armed=null;state.refused=null;state.mods.clear();render();}});
  b.dataset.focusKey='key-target:'+i;b.dataset.keyTarget=String(i);b.setAttribute('aria-label',(label||controlName(i,type))+' · '+(listening?'press any key now':has?'sends '+targetLabel(current)+'. Press Enter to change':tr('press Enter, then any key')));
  if(listening){b.append(el('span',{className:'key-prompt',textContent:tr('Press any key now')}));if(state.mods.size)b.append(keycaps({code:'…',mods:MODIFIERS.filter(m=>state.mods.has(m))}));}
  else if(has)b.append(keycaps(current),el('small',{textContent:small?'':tr('Click to change')}));
  else b.append(el('span',{className:'key-prompt',textContent:small?tr('Press a key'):tr('Press any key now')}));
  return b;
 }
 // While held: what a key does for as long as its button or stick stays held. One choice for a
 // stick's four keys. Nothing to choose for a modifier on its own (a keyboard never repeats one).
 function heldChoice(id,targets,stick=false){
  // A Linux desktop repeats held keys itself, at its own pace: nothing to choose there.
  const able=targets.filter(canRepeat);if(!id||!able.length||backend.os==='Linux')return null;
  const current=REPEAT_MODES.includes(profile.repeat?.[id])?profile.repeat[id]:repeatDefault(able[0]);
  const group=el('div',{className:'feel-choices held-choices',role:'radiogroup',ariaLabel:tr('While held')});
  for(const mode of REPEAT_MODES){const on=mode===current,b=el('button',{type:'button',className:'chip-btn feel-choice'+(on?' on':''),textContent:REPEAT_NAMES[mode],tabIndex:on?0:-1,onclick:()=>on||commit(c=>{c.repeat={...(c.repeat||{}),[id]:mode};})});b.dataset.held=mode;b.dataset.focusKey='held:'+id+':'+mode;b.setAttribute('role','radio');b.setAttribute('aria-checked',String(on));group.append(b);}
  const words={faster:stick?tr('The keys stay down while you push, and repeat faster the longer you hold and the further you push.'):tr('The key stays down while you hold, and repeats faster the longer you hold.'),
   steady:(stick?tr('The keys stay'):tr('The key stays'))+tr(' down and ')+(stick?'repeat':'repeats')+tr(' at one pace, like a held key on a keyboard.'),
   none:(stick?tr('The keys stay'):tr('The key stays'))+tr(' down without repeating. A game or list that moves one step per key press takes one step.')}[current];
  const field=labelled(tr('While held'),group,'key-repeat');field.append(note(words));return field;
 }
 function keyPanel(i,current){
  const panel=el('div',{className:'key-capture'}),has=current?.type==='key';
  // Clear empties the field and keeps the Key tile open for the next key.
  const clear=button(tr('Clear'),()=>{state.listening=null;state.armed=null;state.mods.clear();state.kinds.set(i,'key');commit(c=>table.set(c,i,null));},'chip-btn key-clear');clear.disabled=!has;
  panel.append(el('div',{className:'key-row'},keyField(i,current),clear));
  const hint=state.armed===i?tr('Press Esc again to use the Esc key itself.'):state.listening===i&&state.refused?refusedText():tr('Hold Ctrl, Alt, Shift or Cmd with the key to send both. Esc stops listening; press Esc twice to use the Esc key itself.');
  panel.append(el('p',{className:'editor-note key-hint'+(state.listening===i&&state.refused?' warn':''),role:'status',textContent:hint}));
  if(has&&!keys.includes(current.code))panel.append(note(tr('This computer cannot press ')+keyLabel(current.code)+'.','editor-note warn'));
  const held=has?heldChoice(table.slot(i),[current]):null;if(held)panel.append(held);
  return panel;
 }
 function mouseTiles(options,current,choose,label){
  const group=el('div',{className:'mouse-choices',role:'radiogroup',ariaLabel:label});
  for(const [id,title,part]of options){const on=id===current,b=el('button',{type:'button',className:'mouse-tile'+(on?' on':''),tabIndex:on?0:-1,onclick:()=>choose(id)},mouseIcon(part),el('span',{textContent:title}));b.dataset.mouse=id;b.dataset.focusKey='mouse:'+id;b.setAttribute('role','radio');b.setAttribute('aria-checked',String(on));group.append(b);}
  if(!group.querySelector('[tabindex="0"]'))group.firstChild.tabIndex=0;
  return group;
 }
 const mouseId=t=>t?.type==='mouse'?'click:'+t.button:t?.type==='wheel'?'wheel:'+t.step:t?.type==='double-click'?'double':'';
 const mouseOf=id=>id==='double'?{type:'double-click'}:id.startsWith('wheel:')?wheelTarget(id.slice(6)):mouseTarget(Number(id.slice(6)));
 function heading(i,now){
  const title=el('h3',{},el('b',{textContent:controlName(i,type)}),' sends'),tag=el('div',{className:'now-sends'},now);
  const head=el('div',{className:'inspect-title editor-title'},el('div',{},title),tag,button(tr('Done'),()=>select(-1),'quiet-key editor-done'));
  return head;
 }
 function renderControl(i){
  const current=target(i),kind=shownKind(state.kinds.get(i)||(state.listening===i?'key':kindOf(current)));
  host.append(heading(i,targetTag(current,{type,off:!canPad})));
  host.append(labelled(tr('Choose what it sends'),kindTiles(i,kind,[['pad',tr('Gamepad button'),tr('What a game controller sends')],['key',tr('Key'),tr('A key on the keyboard')],['mouse',tr('Mouse'),tr('A click or the wheel')],['none',tr('Nothing'),tr('This button is off')]],choice=>{
   if(choice==='none'){state.kinds.delete(i);return current?assign(i,null):render();}
   state.kinds.set(i,choice);state.listening=choice==='key'?i:null;state.auto=choice==='key';state.armed=null;state.mods.clear();render();
  }),'sends'));
  const body=el('div',{className:'target-body'});host.append(body);
  if(kind==='pad')body.append(labelled(tr('Gamepad button'),padPicker(tr('Gamepad button for {0}',controlName(i,type)),current?.type==='pad'?current.button:null,b=>assign(i,padTarget(b))),'sends-pad'));
  else if(kind==='key')body.append(labelled(tr('Key'),keyPanel(i,current),'record-key'));
  else if(kind==='mouse')body.append(labelled(tr('Mouse'),mouseTiles([['click:0',tr('Left click'),'left'],['click:1',tr('Right click'),'right'],['click:2',tr('Middle click'),'middle'],['wheel:up',tr('Scroll up'),'up'],['wheel:down',tr('Scroll down'),'down'],['double',tr('Double click'),'left']],mouseId(current),id=>assign(i,mouseOf(id)),tr('Mouse action')),'mouse-click'),note(tr('The mouse needs the phone app on this Wi-Fi.')));
  else body.append(note(tr('This button does nothing.')));
  if(built?.table.partOf.has(i))host.append(capFields(i,built.table.partOf.get(i)));
  const side=i===10||i===16?0:i===11||i===17?1:-1;
  if(side>=0)host.append(button(tr(side?'Back to the right stick':'Back to the left stick'),()=>select(STICK+side),'quiet-key editor-back'));
 }
 function renderStick(side){
  const i=STICK+side,stick=profile.sticks[side],kind=shownKind(state.kinds.get(i)||stickKind(stick)),name=controlName(i,type);
  const setMode=mode=>{state.kinds.delete(i);return commit(c=>{c.sticks[side].mode=mode;});};
  host.append(heading(i,stickTag(stick,{type,off:!canPad})));
  host.append(labelled(tr('Choose what it sends'),kindTiles(i,kind,[['pad',tr('Gamepad stick'),tr('A stick of a game controller')],['key',tr('Keys'),tr('Four keys, like W A S D')],['mouse',tr('Mouse'),tr('Move the pointer or scroll')],['none',tr('Nothing'),tr('This stick is off')]],choice=>{
   if(choice==='none'){state.kinds.delete(i);return stick.mode==='off'?render():setMode('off');}
   state.kinds.set(i,choice);state.listening=choice==='key'?openDirection(side,stick,-1):null;state.auto=state.listening!==null;state.armed=null;state.mods.clear();render();
  }),'movement'));
  const body=el('div',{className:'target-body'});host.append(body);
  if(kind==='pad'){
   body.append(labelled(tr('Gamepad stick'),padPicker(tr('Gamepad stick for the ')+name.toLowerCase(),['left','right'].includes(stick.mode)?stick.mode:null,mode=>setMode(mode),true),'sends-stick'));
   if(['left','right'].includes(stick.mode)){
    const zone=el('input',{type:'range',min:0,max:.400,step:.010,value:stick.deadzone||0}),out=el('output',{textContent:Math.round((stick.deadzone||0)*100)+'%'});zone.setAttribute('aria-label',name+tr(' dead zone'));zone.dataset.focusKey='deadzone:'+side;
    zone.oninput=()=>out.textContent=Math.round(zone.value*100)+'%';zone.onchange=()=>commit(c=>{const v=Number(zone.value);if(v)c.sticks[side].deadzone=v;else delete c.sticks[side].deadzone;});
    const invert=el('button',{type:'button',className:'switch'+(stick.invertY?' on':''),onclick:()=>commit(c=>{if(c.sticks[side].invertY)delete c.sticks[side].invertY;else c.sticks[side].invertY=true;})});invert.setAttribute('role','switch');invert.setAttribute('aria-checked',String(!!stick.invertY));invert.setAttribute('aria-label',name+tr(' invert up and down'));invert.dataset.focusKey='invert:'+side;
    body.append(el('div',{className:'stick-feel'},labelled(tr('Dead zone'),el('span',{className:'range-line'},zone,out),'deadzone'),labelled(tr('Invert up / down'),invert,'invert')));
   }
  }else if(kind==='key'){
   const directions=stick.mode==='keys'?stick.directions:[null,null,null,null];
   const quick=el('div',{className:'key-sets',role:'group',ariaLabel:tr('Quick sets')});
   for(const [label,codes]of [['W A S D',WASD],[tr('Arrow keys'),ARROWS]]){const on=stick.mode==='keys'&&directions.every((t,j)=>t?.type==='key'&&!t.mods&&t.code===codes[j]);const b=el('button',{type:'button',className:'key-set'+(on?' on':''),onclick:()=>{state.listening=null;state.auto=false;state.armed=null;state.refused=null;state.mods.clear();return commit(c=>{c.sticks[side].mode='keys';c.sticks[side].directions=codes.map(code=>keyTarget(code));});}},keycaps({code:codes[0]}),keycaps({code:codes[2]}),keycaps({code:codes[1]}),keycaps({code:codes[3]}),el('b',{textContent:label}));b.dataset.keys=label==='W A S D'?'wasd':'arrows';b.dataset.focusKey='keyset:'+b.dataset.keys;b.setAttribute('aria-pressed',String(on));quick.append(b);}
   const grid=el('div',{className:'direction-keys'});
   ['Up','Down','Left','Right'].forEach((d,j)=>grid.append(el('div',{className:'direction-key'},el('span',{textContent:d}),keyField(30+side*4+j,directions[j],{small:true,label:name+' '+d.toLowerCase()}))));
   const refused=state.refused&&panelOf(state.listening)===i,armed=state.armed!==null&&panelOf(state.armed)===i,now=panelOf(state.listening)===i?(state.listening-30)%4:-1;
   const rest=now<0?[]:[now+1,now+2,now+3].filter(k=>k<4&&!directions[k]).map(k=>DIRECTIONS[k]);
   const words=refused?refusedText():armed?tr('Press Esc again to use the Esc key itself.'):now>=0?tr('Press the key for {0}.',tr(DIRECTIONS[now]))+(rest.length?tr(' Then ')+(rest.length>1?rest.slice(0,-1).join(', ')+' and '+rest.at(-1):rest[0])+'.':'')+tr(' Esc stops listening.'):tr('Or click a direction and press its key. Esc stops listening; press Esc twice to use the Esc key itself.');
   const hint=note(words,'editor-note key-hint'+(refused?' warn':''));hint.setAttribute('role','status');
   body.append(labelled(tr('Keys'),el('div',{className:'stick-keys'},quick,grid),'stick-keys'),hint);
   const held=stick.mode==='keys'?heldChoice('s'+side,directions,true):null;if(held)body.append(held);
  }else if(kind==='mouse'){
   body.append(labelled(tr('Mouse'),mouseTiles([['mouse',tr('Move the pointer'),'move'],['scroll',tr('Scroll'),'scroll']],['mouse','scroll'].includes(stick.mode)?stick.mode:'',mode=>setMode(mode),tr('Mouse movement')),'stick-mouse'));
   if(['mouse','scroll'].includes(stick.mode)){const speed=el('input',{type:'range',min:.250,max:3,step:.250,value:stick.speed||1}),out=el('output',{textContent:(stick.speed||1)+'×'});speed.setAttribute('aria-label',name+' speed');speed.dataset.focusKey='speed:'+side;speed.oninput=()=>out.textContent=speed.value+'×';speed.onchange=()=>commit(c=>{c.sticks[side].speed=Number(speed.value);});body.append(labelled(tr('Speed'),el('span',{className:'range-line'},speed,out),'speed'));}
   body.append(note(tr('The mouse needs the phone app on this Wi-Fi.')));
  }else body.append(note(tr('This stick does nothing when you move it.')));
  // Its tap and double tap, as before: each opens the same four tiles.
  const taps=el('div',{className:'stick-taps'});
  for(const [index,label,id]of [[10+side,'Tap','stick-tap'],[16+side,tr('Double tap'),'stick-double']]){const b=el('button',{type:'button',className:'tap-row',onclick:()=>select(index)},el('span',{textContent:label+' sends'}),targetTag(target(index),{type,off:!canPad}));b.dataset.control='b'+index;b.dataset.focusKey='tap:'+index;b.setAttribute('aria-label',controlName(index,type)+' · sends '+targetLabel(target(index),type));taps.append(b);}
  host.append(labelled(tr('Tap and double tap'),taps,'stick-tap'));
 }
 // A part button's own name (up to three characters) and its colour from the finish's four.
 function capFields(i,c){
  const wrap=el('div',{className:'cap-fields'}),parts=profile.parts||built.parts,id=c.id;
  const set=edit=>commit(d=>{const next=structuredClone(d.parts||built.parts);edit(next);for(const k of ['names','colors'])if(next[k]&&!Object.keys(next[k]).length)delete next[k];d.parts=next;});
  const labels=type==='nintendo'?CLASSIC_LABELS:STANDARD_LABELS,fallback=capName({...c,name:c.part==='buttons-6'||c.part==='buttons-9'?[...(c.part==='buttons-6'?'ABCXYZ':'123456789')][c.slot-1]:null},labels);
  const input=el('input',{type:'text',maxLength:3,value:parts.names?.[id]||'',placeholder:fallback||'—',spellcheck:false,autocomplete:'off'});input.setAttribute('aria-label',tr('Name on the {0}',controlName(i,type)));input.dataset.focusKey='cap-name:'+i;
  const warn=note(tr('Use up to three letters, digits or signs, without spaces.'),'editor-note warn');warn.hidden=true;
  input.onchange=()=>{const v=input.value.trim();if(v&&!/^[!-~]{1,3}$/.test(v)){warn.hidden=false;return;}warn.hidden=true;set(next=>{next.names={...(next.names||{})};if(v)next.names[id]=v;else delete next.names[id];});};
  input.onkeydown=e=>{if(e.key==='Enter')input.blur();};
  wrap.append(labelled(tr('Name on the button'),el('span',{className:'cap-name'},input,warn),'part-name'));
  // The finish's own four button colours: a finish's colours never change.
  const finish=phone.settings?.find(r=>r.id==='finish')?.value||'classic',theme=phone.settings?.some(r=>r.id==='look-body')?mixTheme(lookFromRows(phone.settings)):previewTheme(finish==='classic_dual'?'classic':finish);
  const chosen=parts.colors?.[id]??c.color,swatches=el('div',{className:'cap-colours',role:'radiogroup',ariaLabel:tr('Colour of the {0}',controlName(i,type))});
  [tr('Top button colour'),tr('Right button colour'),tr('Bottom button colour'),tr('Left button colour')].forEach((name,k)=>{const on=k===chosen,b=el('button',{type:'button',className:'cap-colour'+(on?' on':''),tabIndex:on?0:-1,onclick:()=>on||set(next=>{next.colors={...(next.colors||{})};next.colors[id]=k;})});b.style.setProperty('--swatch',theme.buttons[k]);b.style.setProperty('--ink',theme.labels?.[k]||'#fff');b.textContent=input.value||fallback||'';b.dataset.focusKey='cap-colour:'+i+':'+k;b.setAttribute('role','radio');b.setAttribute('aria-checked',String(on));b.setAttribute('aria-label',name);swatches.append(b);});
  wrap.append(labelled(tr('Colour'),swatches,'part-colour'));
  return wrap;
 }
 // Nothing selected: never an almost empty box. One line, and the whole table as a legend.
 function renderLegend(){
  host.append(el('p',{className:'editor-hint',textContent:tr('Click any button on the picture to change what it does.')}));
  const legend=el('div',{className:'legend',role:'group',ariaLabel:tr('What every control sends')});
  const row=(i,tag)=>{const b=el('button',{type:'button',className:'legend-row',onclick:()=>select(i)},el('span',{textContent:controlName(i,type)}),tag);b.dataset.control='b'+i;b.dataset.focusKey='legend:'+i;b.setAttribute('aria-label',controlName(i,type)+' · sends '+tag.title);legend.append(b);};
  // A built controller lists the controls it has, its extra buttons last (each Off until given a target).
  const rows=built?built.table.rows:[0,1,2,3,4,5,6,7,8,9,12,13,14,15,STICK,10,STICK+1,11];
  // A stick's own tap is listed with its stick; a part button that sends a stick's click is a button row.
  const tapOf=i=>(i===10||i===11)&&!built?.table.partOf.has(i);
  for(const i of rows.filter(i=>(i<STICK||i>=EXTRA)&&!tapOf(i)))row(i,targetTag(target(i),{type,off:!canPad}));
  for(const side of [0,1]){if(!rows.includes(STICK+side))continue;row(STICK+side,stickTag(profile.sticks[side],{type,off:!canPad}));if(rows.includes(10+side)&&tapOf(10+side))row(10+side,targetTag(target(10+side),{type,off:!canPad}));if(profile.sticks[side].doubleTap)row(16+side,targetTag(target(16+side),{type,off:!canPad}));}
  host.append(legend);
 }
 function render(){
  const active=document.activeElement,focused=host.contains(active)?active.dataset.focusKey:null;
  dispose();host.replaceChildren();host.dataset.selected=String(selected);
  if(selected<0)renderLegend();else if(selected>=EXTRA)renderControl(selected);else if(selected>=STICK&&selected<30)renderStick(selected-STICK);else if(selected>=30)renderStick((selected-30)>>2);else renderControl(selected);
  // Pictures are drawn now that they are in the page, so their targets exist before focus returns.
  for(const start of mounts.splice(0))start();
  if(focused)[...host.querySelectorAll('[data-focus-key]')].find(n=>n.dataset.focusKey===focused)?.focus({preventScroll:true});
 }
 // A direction of a stick is edited inside the stick's own panel.
 const captureIndex=()=>state.listening;
 function capture(e){
  const i=captureIndex();if(i===null||document.querySelector('dialog[open]'))return;
  e.preventDefault();e.stopImmediatePropagation();if(e.repeat)return;
  if(e.code==='Escape'&&!state.mods.size){
   // With nothing captured yet Esc stops listening; pressed again it is the key itself.
   state.listening=null;state.armed=i;render();host.querySelector('[data-key-target="'+i+'"]')?.focus({preventScroll:true});return;
  }
  if(isModifier(e.code)){state.mods.add(e.code);state.refused=null;render();return;}
  if(!keys.includes(e.code)){if(e.code&&state.refused!==e.code){state.refused=e.code;render();}return;}
  const mods=MODIFIERS.filter(m=>state.mods.has(m)&&keys.includes(m));
  if(i>=30&&i<EXTRA)setDirection(i,keyTarget(e.code,mods));
  else assign(i,keyTarget(e.code,mods));
 }
 function released(e){
  const i=captureIndex();if(i===null||!isModifier(e.code)||!state.mods.has(e.code))return;
  e.preventDefault();e.stopImmediatePropagation();
  // A modifier pressed and let go by itself is the key (Left Shift to run, for example).
  if(state.mods.size===1&&keys.includes(e.code)){if(i>=30&&i<EXTRA)setDirection(i,keyTarget(e.code));else assign(i,keyTarget(e.code));}
  else{state.mods.delete(e.code);render();}
 }
 document.addEventListener('keydown',capture,{capture:true,signal:events.signal});
 document.addEventListener('keyup',released,{capture:true,signal:events.signal});
 // Esc pressed again on the field that just stopped listening: the Esc key itself.
 host.addEventListener('keydown',e=>{
  const at=e.target.closest?.('[data-key-target]');if(!at||state.listening!==null)return;
  const i=Number(at.dataset.keyTarget);
  if(e.code==='Escape'&&state.armed===i&&keys.includes('Escape')){e.preventDefault();e.stopPropagation();if(i>=30&&i<EXTRA)setDirection(i,keyTarget('Escape'));else assign(i,keyTarget('Escape'));}
  else if(!['Enter',' ','Tab','Shift'].includes(e.key)&&state.armed!==null){state.armed=null;render();}
 },{signal:events.signal});
 host.addEventListener('focusout',e=>{if(state.listening!==null&&!host.contains(e.relatedTarget)&&e.relatedTarget){state.listening=null;state.mods.clear();render();}},{signal:events.signal});
 render();
 return {destroy(){events.abort();dispose();}};
}
