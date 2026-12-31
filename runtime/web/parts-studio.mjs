import { tr } from './locale.mjs';
// Build your own controller in the studio (qa/parts/CONTRACT.md): which parts a phone shows, the
// rows of the one table a built controller has, and the picture tiles that choose its left side,
// right side and the keys on top. The parts themselves are the SDK's (gamepad-parts.mjs).
import {BUTTONS} from '../sdk/src/controls.mjs';
import {FIRST_IDS,SHOULDER_IDS,PART_NAMES,SHOULDER_NAMES,partsOfLayout,partsFromRows,normalizeParts,namedLayout,partsControls,partsFit,sideParts,sideChoice,under,withSide,knowsTwoParts,needsTwoParts} from '../sdk/web/gamepad-parts.mjs';
import {pictureChoices} from './picture-choices.mjs';
/** Table rows of a built controller's extra buttons start here (0-15 buttons, 16-17 double taps, 20-21 sticks, 30-37 stick keys). */
export const EXTRA=40;
const STICK=20;
const el=(tag,props={},...children)=>{const n=Object.assign(document.createElement(tag),props);n.append(...children.filter(v=>v!=null));return n;};

/**
 * What the phone draws and where the part tiles start. `shown` is a combination to draw instead
 * of the phone's built-in layout (null: draw the layout as before); `current` is the combination
 * the tiles show chosen; `knows` says whether the phone's app can draw parts at all, `twoParts`
 * whether it draws two parts on a side (a stick under nine buttons).
 */
export function phoneParts(phone,profile){
 const row=id=>phone?.settings?.find(r=>r.id===id),layout=row('layout')?.value,follows=!layout||layout==='auto';
 const knows=!!row('part-left'),own=knows?partsFromRows(phone.settings):null;
 // A phone that follows the computer draws the profile's parts; one with its own choice draws that.
 // A phone whose settings have no part rows cannot draw parts: it shows the nearest built-in layout
 // the computer asks for (completeControls), so nothing is drawn from parts for it. A phone that
 // has reported nothing yet is shown what the computer asks.
 const draws=knows||!phone?.settings?.length;
 // A phone that knows parts but not two on a side ignores a combination that has one, as a whole.
 const twoParts=knowsTwoParts(phone?.settings)||!phone?.settings?.length;
 const shown=profile?.parts&&follows&&draws&&(twoParts||!needsTwoParts(profile.parts))?profile.parts:!follows&&own&&!namedLayout(own)?own:null;
 // The computer asks for every control when the profile builds nothing: the two-stick layout.
 const current=profile?.parts||(!follows?own||partsOfLayout(layout):null)||partsOfLayout('full');
 return {knows,twoParts,follows,shown,current};
}

/**
 * The rows a built controller has in the one table: the standard controls some part sends, the
 * shoulder row, SELECT and START, and one row per extra button (from EXTRA on). `names` holds the
 * name of each row that a button of the six or the nine (or a renamed button) answers to; `partOf`
 * the part button behind each button row.
 */
export function partsTable(parts){
 const rows=new Set([8,9]),names=new Map(),partOf=new Map(),extras=[];
 // A six's or nine's names can repeat the other side's (two nines both have a 1; a six's A beside a
 // two's A): with buttons on the other side too, each says its side ("Left side · 1 button").
 // The buttons part of a side ("buttons-9" for nine buttons over a stick), if it has one.
 const buttonsOf=side=>sideParts(parts,side).find(id=>id.startsWith('buttons-'));
 if(parts.shoulders!=='none'){rows.add(4);rows.add(5);}
 if(parts.shoulders==='lr-triggers'){rows.add(6);rows.add(7);}
 for(const c of partsControls(parts,{body:'grip'})){
  if(c.kind==='stick'){rows.add(c.sends==='stick.left'?STICK:STICK+1);if(c.press)rows.add(c.sends==='stick.left'?10:11);}
  else if(c.kind==='dpad'){if(c.sends==='dpad')for(const i of [12,13,14,15])rows.add(i);else rows.add(STICK+1);}
  else{
   const i=c.sends?BUTTONS.indexOf(c.sends):EXTRA+extras.length,side=c.side==='left'?tr('Left side'):tr('Right side');
   if(!c.sends)extras.push({index:i,id:c.id,control:c});
   rows.add(i);partOf.set(i,c);
   if(c.name!=null)names.set(i,(buttonsOf(c.side==='left'?'right':'left')?side+' · ':'')+tr('Button {0}',c.name));
   else if(!c.sends)names.set(i,side+' · '+tr(PART_NAMES[buttonsOf(c.side)])+' · '+c.slot);
  }
 }
 return {rows:[...rows].sort((a,b)=>a-b),names,partOf,extras};
}

/**
 * The pickers as [key, title, tiles]: each side's first part, the one under it, and the keys on
 * top. `change(next)` gets the whole next combination; the other choices keep what is chosen now
 * (so changing the right side keeps the left, and a new first part keeps what is under it where
 * that can go under it). A second-part picker redraws itself when its side's first part changes:
 * what can go under depends on it, and with nothing to offer it hides its field (call `sync()`
 * once it is on the page).
 */
export function partPickers({current,change,stops=[]}){
 // The pickers build one combination: each choice starts from the last one made here, not
 // from what was saved when the page was drawn (a second choice used to undo the first).
 let latest={...current};
 const pick=next=>{if(!next)return;latest=next;return change(latest);},out=[];
 for(const [side,title] of [['left',tr('Left side')],['right',tr('Right side')]]){
  const holder=document.createElement('div');let drawn=null;
  holder.sync=()=>{
   const now=sideChoice(latest,side),below=under(now.first);
   drawn?.dispose();holder.replaceChildren();drawn=null;
   holder.closest('.inspector-field')?.toggleAttribute('hidden',!below.length);
   if(!below.length)return;
   drawn=pictureChoices({id:`part-${side}-2`,title:title+' 2',options:[['none',PART_NAMES.none],...below.map(id=>[id,PART_NAMES[id]])],value:now.second,preview:{first:now.first},
    change:value=>pick(withSide(latest,side,sideChoice(latest,side).first,value))});
   holder.append(drawn);
  };
  stops.push(()=>drawn?.dispose());
  const first=pictureChoices({id:'part-'+side,title,options:FIRST_IDS.map(id=>[id,PART_NAMES[id]]),value:sideChoice(current,side).first,
   change:value=>{const done=pick(withSide(latest,side,value,sideChoice(latest,side).second));holder.sync();return done;}});
  stops.push(first.dispose);out.push([side,title,first],[side+'-2',title+' 2',holder]);
 }
 const shoulders=pictureChoices({id:'part-shoulders',title:tr('Shoulders'),options:SHOULDER_IDS.map(id=>[id,SHOULDER_NAMES[id]]),value:current.shoulders,change:value=>pick(normalizeParts({...latest,shoulders:value}))});
 stops.push(shoulders.dispose);out.push(['shoulders',tr('Shoulders'),shoulders]);
 // The left side stands left and the right side right: the first parts, then what is under them.
 const order=['left','right','left-2','right-2','shoulders'];
 return out.sort((a,b)=>order.indexOf(a[0])-order.indexOf(b[0]));
}
/** One line under the pickers when a combination needs saying something; or null. */
export function partsNote(phone,parts,knows){
 if(phone?.settings?.length&&!knows)return tr('This phone’s app shows the nearest built-in layout until it is updated. Every button still sends what the table says.');
 // Two parts on a side: a phone app from before them ignores the combination as a whole.
 if(phone?.settings?.length&&needsTwoParts(parts)&&!knowsTwoParts(phone.settings))return tr('This phone’s app cannot draw two parts on one side yet. It shows the nearest built-in layout until it is updated, and every button still sends what the table says.');
 // The small phones: a home-button phone (667 x 375) and a notched one (812 x 375, its safe area kept).
 if(partsFit(parts,667,375).scaled||partsFit(parts,812,375,{insets:{left:50,right:50,bottom:21}}).scaled)return tr('On small phones these parts are drawn a little smaller, so every button stays at least 44 points wide.');
 return null;
}
export {normalizeParts,namedLayout};
export const partNote=text=>el('small',{className:'inspector-note parts-note',textContent:text});
