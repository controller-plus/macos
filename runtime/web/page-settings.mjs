import { tr } from './locale.mjs';
// The settings of a phone's page, as picture tiles: What games see, Layout, Shape, Button
// letters, Trigger position, Hand, then the sliders and the sounds. Some belong to the profile
// (they travel with it), the rest are the phone's own; here they are one list.
import {pictureChoices,paintLetterTile,paintKeysTile,keyboardChoices} from './picture-choices.mjs';
import {SHAPES,GAME_TYPES,TYPE_NAMES,typeOf,retype,usesPad} from './preset-model.mjs';
import {phoneParts,partPickers,partsNote,partNote} from './parts-studio.mjs';
import {OPTION_HELP} from './option-help.mjs';
const el=(tag,props={},...children)=>{const n=Object.assign(document.createElement(tag),props);n.append(...children.filter(v=>v!=null));return n;};
const field=(title,input,id)=>{const f=el('div',{className:'inspector-field'},el('span',{textContent:title}),input);f.dataset.helpOption=id;return f;};
// The phone's own rows, in the order the page shows them. Rows a phone does not report are left out.
const STRUCTURE=['layout','labels','triggers','remote-hand','remote-buttons','remote-stick'];
const FEEL=['button-sound','sound-pack','button-haptics','game-rumble','game-sounds','effects','pixel-fx','controller-color','controller-colour','lcd-color','lcd-colour'];
const svg=(tag,attrs,...children)=>{const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);n.append(...children);return n;};
// One stick from above: its reach, the dead zone in the middle (--zone, 0 to .4), and where the thumb is now.
function stickDial(side){
 const dial=svg('svg',{viewBox:'-32 -32 64 64',class:'stick-dial','aria-hidden':'true','data-stick':side},svg('circle',{r:29,class:'dial-reach'}),svg('path',{d:'M-29 0H29M0 -29V29',class:'dial-cross'}),svg('circle',{r:27,class:'dial-zone'}),svg('circle',{r:5,class:'dial-dot'}));
 return dial;
}
/** The dots follow the sticks of the phone whose page is open. `axes`: left x, left y, right x, right y. */
export function moveSticks(axes){for(const dial of document.querySelectorAll('.stick-dial')){const at=Number(dial.dataset.stick)*2;dial.querySelector('.dial-dot').style.transform=`translate(${(axes[at]||0)*27}px,${(axes[at+1]||0)*27}px)`;}}
// How a trigger's press becomes strength (runtime/presets.mjs uses the same powers): press to the right, strength up.
const CURVES={linear:1,soft:.65,firm:1.6};
function triggerCurve(id){
 const points=Array.from({length:17},(_,i)=>[4+i/16*48,30-(i/16)**CURVES[id]*26].map(v=>v.toFixed(1)).join(' '));
 return svg('svg',{viewBox:'0 0 56 34',class:'trigger-curve','aria-hidden':'true'},svg('path',{d:'M4 4V30H52',class:'curve-axes'}),svg('path',{d:'M'+points.join('L')+'L52 30L4 30Z',class:'curve-fill'}),svg('path',{d:'M'+points.join('L'),class:'curve-line'}));
}
/**
 * `look` holds the phone's own fields by id (built by the look studio); `profile` and `save`
 * are given for a controller, whose profile also carries what games see, the shape and the feel.
 */
export function pageSettings({host,phone,look,profile=null,save=null,backend={},stops=[],preview=null,setPhone=null,controller=true}){
 const commit=edit=>Promise.resolve(save(edit)).catch(()=>{});
 const phoneValue=id=>phone.settings?.find(row=>row.id===id)?.value;
 const structure=el('div',{className:'settings-group settings-structure'}),feel=el('div',{className:'settings-group settings-feel'});
 if(profile){
  // What games see: the family whose letters or shapes the game shows, or no controller at all
  // (the phone then only presses keys and uses the mouse).
  // A phone may keep letters of its own (chosen in its menu): they are what it shows, and a choice
  // here makes it follow the computer again.
  const own={standard:'xbox',classic:'nintendo',playstation:'playstation'}[phoneValue('labels')],type=typeOf(profile),types=el('div',{className:'types',role:'radiogroup',ariaLabel:tr('What games see')});types.dataset.choice='controller-type';
  for(const id of GAME_TYPES){const on=(type!=='none'&&own||type)===id,b=el('button',{type:'button',className:'type-tile'+(on?' on':''),tabIndex:on?0:-1,onclick:()=>{if(on)return;if(own)setPhone?.('labels','auto');if(type!==id)commit(c=>{const next=retype(c,id);c.buttons=next.buttons;c.dpad=next.dpad;c.sticks=next.sticks;if(next.extras)c.extras=next.extras;else delete c.extras;if(next.type)c.type=next.type;else delete c.type;});}});b.dataset.type=id;b.dataset.focusKey='type:'+id;b.setAttribute('role','radio');b.setAttribute('aria-checked',String(on));const art=el('span',{className:'choice-art'});if(id==='none')paintKeysTile(art);else paintLetterTile(art,id==='nintendo'?'classic':id==='playstation'?'playstation':'standard');b.append(art,el('b',{textContent:tr(TYPE_NAMES[id])}));types.append(b);}
  keyboardChoices(types);
  const seen=backend.os==='macOS'?tr('Games see a PlayStation controller on this Mac.'):backend.os==='Windows'?tr('Games see an Xbox controller on this PC.'):tr('Games see a standard gamepad.');
  const games=field(tr('Button letters'),types,'controller-type');types.querySelector('[data-type=none]')?.remove();games.append(el('small',{className:'inspector-note',textContent:type==='none'?tr('Games see no controller. This phone only presses the keys and uses the mouse you choose on the picture above; a button with nothing chosen does nothing.'):(usesPad(profile)?seen:tr('Nothing in this profile sends a gamepad button yet, so games see no controller for it.'))+tr(' This choice sets the letters or shapes on the buttons, to match what your game shows. No controller is for games that should only get keys and the mouse.')}));
  if(type!=='none')structure.append(games);
 }
 // Shape, layout and letters are a controller's: a trackpad, a keyboard and a deck have none.
 if(!controller)for(const id of [...STRUCTURE,'game-rumble','game-sounds'])look.delete(id);
 // Of a controller's, only what the chosen shape has: the hand is the Remote's, layout and triggers the gamepad's.
 const form=profile?.shape||phoneValue('mode')||'gamepad';for(const [shape,ids]of [['gamepad',['layout','triggers']],['remote',['remote-hand','remote-buttons','remote-stick']]])if(form!==shape)for(const id of ids)look.delete(id);
 if(profile)look.delete('labels');
 if(look.has('layout'))structure.append(look.get('layout'));
 if(profile){
  // Build your own: a part for each side and the keys on top, saved in the profile. The picture
  // shows the choice at once; the phone follows when the profile is saved.
  const built=phoneParts(phone,profile),layoutField=look.get('layout');
  if(profile.parts&&layoutField){
   for(const tile of layoutField.querySelectorAll('[role=radio]')){tile.classList.remove('on');tile.setAttribute('aria-checked','false');}
   layoutField.append(partNote(tr('Your own: the left side, right side and shoulders below.')));
  }
  // Said at the choice itself: a phone whose app cannot draw parts keeps a standard layout.
  const building=!!profile.parts||!layoutField,cannot=building&&!!phone.settings?.length&&!built.knows,line=partsNote(phone,built.current,built.knows);
  if(cannot){const warn=partNote(tr('This phone’s app cannot draw a controller you build yet, so the choices below change nothing on it. It shows the nearest built-in layout until it is updated, and every button still sends what the table says. Update Controller+ on the phone.'));warn.classList.add('warn');warn.setAttribute('role','status');structure.append(warn);}
  // Choosing a part is choosing to build: a phone that was keeping a layout of its own follows the computer again.
  // The five parts are the choices of a controller you build; a ready-made layout has none to make.
  // A phone that reports no layouts of its own has only the parts.
  if(!profile.parts&&layoutField){const own=el('button',{type:'button',className:'picture-choice build-own',onclick:()=>{if(built.knows&&!built.follows)setPhone?.('layout','auto');commit(c=>{c.parts={...built.current};});}},el('span',{className:'choice-art build-art',textContent:'+'}),el('span',{textContent:tr('Build your own')}));layoutField.querySelector('[role=radiogroup]')?.append(own);}
  if(building)for(const [key,title,tiles]of partPickers({current:built.current,stops,change:next=>{preview?.({parts:next});if(built.knows&&!built.follows)setPhone?.('layout','auto');return commit(c=>{c.parts={...next,...(c.parts?.names?{names:c.parts.names}:{}),...(c.parts?.colors?{colors:c.parts.colors}:{})};});}})){
   const f=field(title,tiles,'part-'+key);f.classList.add('parts-field');if(/^(left|right)/.test(key))f.dataset.side=key.replace('-2','');structure.append(f);tiles.sync?.();
  }
  // Said at the choice: a phone whose app is from before two parts on a side shows a standard layout for them.
  if(line&&building&&!cannot){const said=partNote(line);if(line.includes('cannot draw two parts')){said.classList.add('warn');said.setAttribute('role','status');}structure.append(said);}
 }
 if(profile){
  const shape=pictureChoices({id:'shape',title:tr('Shape'),options:SHAPES,value:profile.shape||phoneValue('mode')||'gamepad',change:v=>commit(c=>{c.shape=v;})});
  stops.push(shape.dispose);const shapeField=field(tr('Shape'),shape,'shape'),letters=structure.querySelector('[data-help-option=controller-type]');
  // Without a ready-made layout the shape stands beside the letters, and the two sides below them.
  if(letters&&!look.has('layout'))letters.after(shapeField);else structure.append(shapeField);
 }
 for(const id of STRUCTURE.slice(1))if(look.has(id))structure.append(look.get(id));
 if(profile){
  // One dead zone for both sticks here; each stick has its own in its editor.
  const zone=Math.max(...profile.sticks.map(s=>s.deadzone||0)),range=el('input',{type:'range',min:0,max:.4,step:.01,value:zone}),out=el('output',{textContent:Math.round(zone*100)+'%'});range.setAttribute('aria-label',tr('Stick dead zone'));range.dataset.focusKey='deadzone';
  const dials=el('span',{className:'stick-dials'},stickDial(0),stickDial(1)),show=v=>{for(const d of dials.children)d.style.setProperty('--zone',v);};show(zone);
  range.oninput=()=>{out.textContent=Math.round(range.value*100)+'%';show(range.value);};range.onchange=()=>commit(c=>{const v=Number(range.value);for(const s of c.sticks){if(v)s.deadzone=v;else delete s.deadzone;}});
  const sticks=field(tr('Stick dead zone'),el('span',{className:'range-line'},range,out),'deadzone');sticks.classList.add('feel-card','feel-sticks');sticks.append(dials,el('small',{className:'feel-says',textContent:tr(OPTION_HELP.deadzone)}));feel.append(sticks);
  const current=profile.triggerFeel||'linear',feels=el('div',{className:'feel-choices',role:'radiogroup',ariaLabel:tr('Trigger feel')});feels.dataset.choice='trigger-feel';
  for(const [id,name]of [['linear',tr('Even response')],['soft',tr('Soft')],['firm',tr('Firm')]]){const on=current===id,b=el('button',{type:'button',className:'feel-choice'+(on?' on':''),tabIndex:on?0:-1,onclick:()=>on||commit(c=>{if(id==='linear')delete c.triggerFeel;else c.triggerFeel=id;})});b.dataset.feel=id;b.dataset.focusKey='feel:'+id;b.setAttribute('role','radio');b.setAttribute('aria-checked',String(on));b.append(triggerCurve(id),el('span',{textContent:name}));feels.append(b);}keyboardChoices(feels);
  const triggers=field(tr('Trigger feel'),feels,'trigger-feel');triggers.classList.add('feel-card','feel-triggers');triggers.append(el('small',{className:'feel-says',textContent:tr(OPTION_HELP['trigger-feel'])}));feel.append(triggers);
 }
 // The phone's own: sounds, vibration and light, side by side in one card.
 const own=FEEL.filter(id=>look.has(id)).map(id=>look.get(id));if(own.length)feel.append(el('div',{className:'feel-phone'},...own));
 host.append(structure,feel);
 // What a phone that is here still has to do is said once, beside its looks.
 if(!phone.settings?.length&&!phone.connected)host.append(el('p',{className:'settings-note',textContent:tr('Its layout, letters and sounds can be changed when this phone is here.')}));
}
