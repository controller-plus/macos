import { tr } from './locale.mjs';
import {FINISHES,FINISH_SHELVES,finishName,proSetting,legacySettingAllowed} from './look-model.mjs';
import {PARTS,lookFromRows,candidateLook,mixTheme,finishOf,needsPro,partName,settingAllows,cleanSavedLooks,surpriseLook,validPart} from '../sdk/web/look-mix.mjs';
import {showPartChip} from './mix-chip.mjs';
import {watchPixelFonts} from '../sdk/web/pixel-font.mjs';
import {track} from '../sdk/web/telemetry.mjs';
import {previewSound} from './look-preview.mjs';
import {phonePreview} from './look-options.mjs';
import {pictureChoices,paintTile,keyboardChoices,OPTION_TITLES} from './picture-choices.mjs';
const el=(tag,props={},...children)=>{const n=Object.assign(document.createElement(tag),props);n.append(...children.filter(v=>v!=null));return n;};
const scrollPositions=new Map();
// A look is called the same in every language, as on the phones; a screen's colour, "None" and "Own colour" are words.
const saidPart=(part,value,said=partName(part,value))=>part==='screen'&&value.startsWith('finish:')?finishName(value.slice(7)):part==='effect'&&value!=='none'||FINISHES.includes(value)?said:tr(said);
// A switch carries its value like a list does, and shows it.
const showValue=(input,value)=>{input.value=value;if(!input.matches('[role=switch]'))return;input.classList.toggle('on',value==='on');input.setAttribute('aria-checked',String(value==='on'));};
// The Look row under the picture (shelf chips, one shelf of finish tiles, Mix and match) and the
// phone's own settings as fields the page places among its settings. `side` is the Look row.
export function createLookStudio({phone,side,pro=null,preview,set,offer,visit=0,onChoose=()=>{}}){
 let timer,dead=false,current=lookFromRows(phone.settings||[]);const stops=[],supported=id=>!phone.settingsKeys||phone.settingsKeys.includes(id),row=id=>phone.settings?.find(s=>s.id===id),value=id=>row(id)?.value;
 const hasMix=PARTS.every(p=>row('look-'+p)&&supported('look-'+p)),saved=cleanSavedLooks(row('finish')?.looks);
 const note=el('div',{className:'look-message',role:'status'}),fields=new Map();
 const options={finish:'finish',layout:'layout',triggers:'triggers',labels:'labels','remote-hand':'hand','remote-buttons':'remoteButtons','remote-stick':'remoteStick',mode:'mode','pixel-fx':'pixelFX',effects:'effects','controller-color':'colour','lcd-color':'lcdColour'};
 const gallery=el('div',{className:'finish-gallery'}),nav=el('div',{className:'shelf-chips',role:'tablist',ariaLabel:tr('Finish shelves')}),chips=[],panels=[],partTiles=[];
 const oldScroll=scrollPositions.get(phone.id);let activeShelf=null,picked=false;
 function openShelf(id,byOwner=false){activeShelf=id;if(byOwner)picked=true;for(const chip of chips){const on=chip.dataset.shelf===id||chip.dataset.shelf==='free'&&id!=='mix-match';chip.setAttribute('aria-selected',String(on));chip.tabIndex=on?0:-1;}for(const panel of panels)panel.hidden=(panel.dataset.shelf==='mix-match')!==(id==='mix-match');gallery.hidden=id==='mix-match';shelfBox.hidden=gallery.hidden;paintParts();requestAnimationFrame(revealParts);}
 function addChip(id,name){const chip=el('button',{type:'button',className:'shelf-chip',textContent:name,role:'tab'});chip.dataset.shelf=id;chip.dataset.focusKey='shelf:'+id;chip.id='shelf-tab-'+id;chip.setAttribute('aria-controls','shelf-panel-'+id);chip.onclick=()=>openShelf(id,true);nav.append(chip);chips.push(chip);}
 nav.onkeydown=e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const at=chips.indexOf(document.activeElement),next=e.key==='Home'?0:e.key==='End'?chips.length-1:(at+(e.key==='ArrowLeft'?-1:1)+chips.length)%chips.length;chips[next].click();chips[next].focus();};
 function revealParts(){if(dead)return;for(const group of side.querySelectorAll('[data-part]')){const chosen=group.querySelector('[aria-checked=true]');if(!chosen)continue;const g=group.getBoundingClientRect(),c=chosen.getBoundingClientRect();if(c.left<g.left||c.right>g.right)group.scrollLeft+=c.left-g.left-(g.width-c.width)/2;}}
 function selection(){
  for(const tile of gallery.querySelectorAll('[data-finish]')){const on=tile.dataset.finish===(hasMix?finishOf(current):value('finish'));tile.classList.toggle('on',on);tile.setAttribute('aria-checked',String(on));}
  for(const group of side.querySelectorAll('[data-part]')){const part=group.dataset.part;for(const tile of group.querySelectorAll('[role=radio]')){const on=tile.dataset.value===current[part];tile.classList.toggle('on',on);tile.setAttribute('aria-checked',String(on));tile.tabIndex=on?0:-1;}if(!group.querySelector('[tabindex="0"]'))group.querySelector('[role=radio]')?.setAttribute('tabindex','0');const name=side.querySelector('[data-part-name='+part+']');if(name)name.textContent=saidPart(part,current[part]);}
  const theme=mixTheme(current);for(const input of side.querySelectorAll('[data-part-colour]'))input.value=input.dataset.partColour==='body'?theme.top.slice(0,7):theme.buttons[Number(input.dataset.colourIndex)];
  paintParts();requestAnimationFrame(revealParts);
 }
 // The pictures of Mix and match are painted only while it is open: at once where they were painted before, then
 // the ones around each chosen tile, and the rest a few at a time, so a click never waits for them.
 let painting,fontsReady=null;
 function paintParts(){
  clearTimeout(painting);if(dead||!partTiles.length||activeShelf!=='mix-match')return;
  const panel=panels.at(-1),fonts=new AbortController();
  if(!fontsReady){stops.push(()=>{clearTimeout(painting);fonts.abort();});fontsReady=watchPixelFonts(paintParts,fonts.signal);}
  if(!fontsReady())return;
  const away=tile=>Math.abs(tile.at-(partTiles.find(t=>t.part===tile.part&&t.value===current[tile.part])?.at??0));
  const left=partTiles.filter(t=>!showPartChip(t.canvas,t.part,t.value,current,false)).map(t=>[away(t),t]).sort((a,b)=>a[0]-b[0]);
  panel.setAttribute('aria-busy',String(left.length>0));
  const some=until=>{while(left.length&&performance.now()<until){const [,t]=left.shift();showPartChip(t.canvas,t.part,t.value,current);}if(left.length)painting=setTimeout(()=>some(performance.now()+8),0);else panel.setAttribute('aria-busy','false');};
  if(left.length)some(performance.now()+40);
 }
 function reset(){current=lookFromRows(phone.settings||[]);preview({});note.textContent='';selection();for(const input of [...fields.values()].flatMap(f=>[...f.querySelectorAll('[data-setting-id]')])){const val=value(input.dataset.settingId);if(input.matches('[role=radiogroup]'))for(const tile of input.children){const on=tile.dataset.value===val;tile.classList.toggle('on',on);tile.setAttribute('aria-checked',String(on));tile.tabIndex=on?0:-1;}else showValue(input,val);}}
 function apply(id,next,title){
  clearTimeout(timer);if(pro)pro.hidden=true;if(typeof id==='string')onChoose(id,next);
  const changes=typeof id==='object'?id:{[id]:next},isMix=Object.keys(changes).some(id=>id.startsWith('look-'))||hasMix&&id==='finish';
  if(isMix){current=candidateLook([{id:'finish',value:finishOf(current),looks:saved},...PARTS.map(p=>({id:'look-'+p,value:current[p]}))],changes);preview({look:current,finish:finishOf(current)});selection();}
  else preview({[options[id]||id]:['effects','remote-stick'].includes(id)?next!=='off':next});
  const can=Object.entries(changes).every(([id,v])=>supported(id)&&settingAllows(row(id),v))&&phone.connected&&phone.approved!==false;
  const locked=(isMix?needsPro(current):proSetting(id,next,phone.settings,changes))&&phone.pro!==true&&!(typeof id==='string'&&legacySettingAllowed(phone,id,next));
  const eventLook={...current};if(isMix&&(locked||!can))track('look_mix_preview',eventLook);
  if(locked||!can){if(locked)offer(tr('Preview · Get Pro in the phone app to use {0}.',title),isMix?'mix':undefined);note.textContent=locked?'':!phone.connected?tr('Reconnect this phone to change its look.'):tr('Update the phone app to use {0}.',title);timer=setTimeout(()=>{if(!dead){reset();if(locked)offer(tr('Preview ended · Get Pro in the phone app to use {0}.',title),isMix?'mix':undefined);}},4000);return;}
  note.textContent='';Promise.resolve(set(changes)).then(()=>{if(isMix)track('look_mix_set',eventLook);}).catch(error=>{if(!dead){reset();note.textContent=error.message||tr('The phone could not change this look.');}});
 }
 // A row that goes on past its edge: an arrow at that end says so and turns to the next ones.
 const calm=matchMedia('(prefers-reduced-motion: reduce)');
 const turning=(strip,kept)=>{
  const box=el('div',{className:'finish-shelves'}),turn=(way,sign)=>el('button',{type:'button',className:'shelf-step '+way,tabIndex:-1,ariaHidden:'true',onclick:()=>strip.scrollBy({left:sign*Math.max(kept,strip.clientWidth-kept),behavior:calm.matches?'auto':'smooth'})});
  const ends=()=>{box.classList.toggle('more-before',strip.scrollLeft>2);box.classList.toggle('more-after',strip.scrollLeft<strip.scrollWidth-strip.clientWidth-2);};
  const sized=new ResizeObserver(ends);sized.observe(strip);stops.push(()=>sized.disconnect());strip.addEventListener('scroll',ends,{passive:true});
  box.append(strip,turn('before',-1),turn('after',1));return box;
 };
 const shelfBox=turning(gallery,112);side.append(nav,shelfBox,note);
 const known=row('finish')?.options?.map(([id])=>id)||[],shelves=[...FINISH_SHELVES,...(saved.length?[{id:'my-looks',name:'My looks',pro:false,finishes:saved.map(l=>l.id)}]:[])];
 const extra=known.filter(id=>!FINISHES.includes(id)&&!['classic_dual','mix'].includes(id)&&!id.startsWith('saved-'));if(extra.length)shelves.push({id:'phone',name:'On this phone',pro:false,finishes:extra});
 for(const shelf of shelves){const heading=el('h5',{},el('span',{textContent:tr(shelf.name)}));heading.dataset.helpOption=shelf.id==='my-looks'?'my-looks':shelf.pro?'pro-finish':'finish';if(shelf.pro)heading.append(el('span',{className:'pro-tag',textContent:'PRO'}));
  const section=el('section',{className:'finish-shelf'},heading),group=el('div',{className:'finish-grid',role:'radiogroup',ariaLabel:tr(shelf.name)});section.dataset.shelf=shelf.id;section.id='shelf-panel-'+shelf.id;section.setAttribute('role','tabpanel');section.setAttribute('aria-labelledby','shelf-tab-'+shelf.id);panels.push(section);addChip(shelf.id,tr(shelf.name));gallery.append(section);section.append(group);
  for(const id of shelf.finishes){const own=saved.find(l=>l.id===id),name=own?.name||finishName(id),on=value('finish')===id,b=el('button',{type:'button',className:'finish-tile'+(on?' on':''),tabIndex:on?0:-1});b.dataset.finish=id;b.dataset.focusKey='finish:'+id;b.setAttribute('role','radio');b.setAttribute('aria-checked',String(on));b.onclick=()=>{for(const t of gallery.querySelectorAll('[data-finish]')){t.classList.toggle('on',t===b);t.setAttribute('aria-checked',String(t===b));}apply('finish',id,name);};
   const art=el('span',{className:'finish-art'});b.append(art,el('span',{textContent:name}));group.append(b);stops.push(paintTile(art,{finish:id,...(own?{look:own}:{}),layout:'classic'}));
  }
  if(!group.querySelector('[tabindex="0"]'))group.firstChild.tabIndex=0;keyboardChoices(group);
 }
 if(hasMix){
  const panel=el('section',{className:'mix-panel'}),heading=el('h5',{},el('span',{textContent:tr('Mix and match')}),el('span',{className:'pro-tag',textContent:'PRO'}));heading.dataset.helpOption='mix-match';panel.dataset.shelf='mix-match';panel.id='shelf-panel-mix-match';panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby','shelf-tab-mix-match');panels.push(panel);addChip('mix-match',tr('Mix and match'));const head=el('div',{className:'mix-head'},heading);panel.append(head);side.append(panel);
  for(const part of PARTS){const id='look-'+part,r=row(id),label=el('div',{className:'inspector-field mix-field'}),name=el('small',{textContent:saidPart(part,current[part])});name.dataset.partName=part;
   label.dataset.helpOption=id;label.append(el('span',{},el('b',{textContent:tr(r.title)}),name));const group=el('div',{className:'mix-strip',role:'radiogroup',ariaLabel:tr(r.title)});group.dataset.part=part;panel.append(label);
   for(const [v,said]of r.options){const n=saidPart(part,v,said),b=el('button',{type:'button',className:'mix-tile',title:n,tabIndex:v===current[part]?0:-1});b.dataset.value=v;b.dataset.focusKey=id+':'+v;b.setAttribute('role','radio');b.setAttribute('aria-label',n);b.onclick=()=>apply(id,v,tr('this mix'));const canvas=el('canvas');partTiles.push({canvas,part,value:v,at:group.children.length});b.append(canvas,el('span',{textContent:n}));group.append(b);}keyboardChoices(group);
   if(r.custom){const colours=el('div',{className:'mix-colours'},el('span',{textContent:part==='body'?tr('Own colour'):tr('Own colours')})),theme=mixTheme(current),inputs=[];
    for(const [i,v]of (part==='body'?[theme.top.slice(0,7)]:theme.buttons).entries()){const input=el('input',{type:'color',value:v,ariaLabel:part==='body'?tr('Own body colour'):[tr('Top button colour'),tr('Right button colour'),tr('Bottom button colour'),tr('Left button colour')][i]});input.dataset.partColour=part;input.dataset.colourIndex=String(i);input.dataset.helpOption=id;input.dataset.focusKey=id+':custom:'+i;inputs.push(input);colours.append(input);input.onchange=()=>apply(id,inputs.map(c=>c.value).join(','),tr('these colours'));}label.append(colours);}
   label.append(turning(group,92));
  }
  const actions=el('div',{className:'mix-actions'}),surprise=el('button',{type:'button',className:'chip-btn',textContent:tr('Surprise me')});surprise.dataset.helpOption='look-surprise';surprise.onclick=()=>{track('look_surprise');const look=surpriseLook();for(const part of PARTS){const choices=row('look-'+part).options.map(([v])=>v).filter(v=>validPart(part,v));look[part]=choices[Math.floor(Math.random()*choices.length)]||current[part];}apply(Object.fromEntries(PARTS.map(p=>['look-'+p,look[p]])),null,tr('this mix'));};actions.append(surprise);
  if(row('look-save')&&supported('look-save')){const save=el('button',{type:'button',className:'chip-btn',textContent:tr('Save this look')});save.dataset.helpOption='look-save';save.onclick=()=>{if(PARTS.some(part=>current[part]!==lookFromRows(phone.settings||[])[part])){note.textContent=tr('Save this mix from the phone’s Look menu.');return;}return Promise.resolve(set({'look-save':'save'})).then(()=>{note.textContent=tr('Name the look on your phone.');}).catch(e=>{note.textContent=e.message;});};actions.append(save);}
  head.append(actions);selection();
 }
 const ids=['layout','triggers','labels','remote-hand','remote-buttons','remote-stick','effects','pixel-fx','button-sound','sound-pack','button-haptics','game-rumble','game-sounds',...(!hasMix?['controller-color','lcd-color','controller-colour','lcd-colour']:[])];
 for(const id of ids){const r=row(id);if(!r||!supported(id))continue;
  const title=tr(OPTION_TITLES[id]||r.title),label=el('div',{className:'inspector-field'},el('span',{textContent:title}));label.dataset.helpOption=id;
  let input;if(['layout','triggers','labels','remote-hand','remote-buttons','remote-stick'].includes(id))input=pictureChoices({id,title,options:r.options,value:r.value,change:next=>apply(id,next,title),preview:phonePreview(phone)});
  // On or off is a switch; anything with more to choose is a list.
  else if(r.options?.length===2&&['on','off'].every(v=>r.options.some(([o])=>o===v))){
   input=el('button',{type:'button',className:'switch'});input.setAttribute('role','switch');input.setAttribute('aria-label',title);showValue(input,r.value);
   if(phone.pro!==true&&proSetting(id,'on',phone.settings))label.firstChild.append(el('span',{className:'pro-tag',textContent:'PRO'}));
   input.onclick=()=>{const next=input.value==='on'?'off':'on';showValue(input,next);apply(id,next,title);};
  }
  else {input=r.type==='color'?el('input',{type:'color',value:r.value}):el('select',{},...r.options.map(([v,n])=>new Option(tr(n)+(proSetting(id,v,phone.settings)?' · Pro':''),v)));input.setAttribute('aria-label',title);input.value=r.value;input.onchange=()=>{if(id==='button-sound'||id==='sound-pack')previewSound(input.value).catch(()=>{});apply(id,input.value,title);};}
  if(input.dispose)stops.push(input.dispose);input.dataset.settingId=id;label.append(input);fields.set(id,label);
 }
 // One key alone would choose between nothing.
 nav.classList.toggle('alone',!hasMix);
 const chosen=hasMix?finishOf(current):value('finish'),home=chosen==='mix'&&hasMix?'mix-match':shelves.find(s=>s.finishes.includes(chosen==='classic_dual'?'classic':chosen))?.id||'free';
 // The row opens on the shelf that holds the phone's finish. A shelf the owner opened stays open
 // across redraws while it still holds that finish, or while the finish has not changed (a phone
 // that reports its settings late, or changes its finish itself, moves the row to its shelf).
 const holds=(id,finish)=>id==='mix-match'?finish==='mix':!!shelves.find(s=>s.id===id)?.finishes.includes(finish);
 if(oldScroll?.visit===visit&&oldScroll.picked&&chips.some(c=>c.dataset.shelf===oldScroll.shelf)&&(oldScroll.finish===chosen||holds(oldScroll.shelf,chosen))){activeShelf=oldScroll.shelf;picked=true;}
 else activeShelf=home;
 openShelf(activeShelf);
 const savedScroll=oldScroll;if(savedScroll)requestAnimationFrame(()=>{if(!dead){for(const group of side.querySelectorAll('[data-part]'))group.scrollLeft=savedScroll.parts?.[group.dataset.part]||0;revealParts();}});
 const stop=()=>{scrollPositions.set(phone.id,{shelf:activeShelf,picked,finish:chosen,visit,parts:Object.fromEntries([...side.querySelectorAll('[data-part]')].map(g=>[g.dataset.part,g.scrollLeft]))});dead=true;clearTimeout(timer);stops.forEach(stop=>stop());};
 return {stop,fields};
}
