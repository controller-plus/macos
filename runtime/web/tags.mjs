import { tr } from './locale.mjs';
// What a control sends, as the small tag beside it: a gamepad glyph, a keycap or a mouse mark.
import {keyLabel, modifierLabel, targetLabel, typeOf, stickLabel, PAD_NAMES} from './preset-model.mjs';
import {SHAPE_STROKE} from '../sdk/web/face-shapes.mjs';
const SVG='http://www.w3.org/2000/svg';
const el=(tag,props={},...children)=>{const n=Object.assign(document.createElement(tag),props);n.append(...children.filter(v=>v!=null));return n;};
function svg(viewBox,inner,cls){const n=document.createElementNS(SVG,'svg');n.setAttribute('viewBox',viewBox);n.setAttribute('aria-hidden','true');n.setAttribute('class',cls);n.innerHTML=inner;return n;}
// The four PlayStation shapes, drawn (never typed): the geometry of qa/studio-one-page/CONTRACT.md.
const SHAPE_PATHS=['<path d="M-.31-.31L.31.31M-.31.31L.31-.31"/>','<circle r=".37"/>','<rect x="-.31" y="-.31" width=".62" height=".62"/>','<path d="M0-.42L.364.21H-.364Z"/>'];
export function shapeIcon(button){return svg('-.52 -.52 1.04 1.04','<g fill="none" stroke="currentColor" stroke-width="'+SHAPE_STROKE+'" stroke-linecap="round" stroke-linejoin="round">'+SHAPE_PATHS[button]+'</g>','shape-icon');}
// A mouse with the part that acts lit: a button, the wheel turning up or down, the whole mouse moving.
export function mouseIcon(part){
 const lit=name=>part===name?'currentColor':'none';
 return svg('0 0 20 26','<g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M10 1.5c4.6 0 7.5 3 7.5 7.5v8c0 4.6-2.9 7.5-7.5 7.5S2.5 21.600 2.500 17V9c0-4.500 2.900-7.500 7.500-7.500Z"/><path d="M2.500 11h15M10 1.500V11"/></g>'
  +'<path d="M10 1.500C5.400 1.500 2.500 4.500 2.500 9v2H10Z" fill="'+lit('left')+'"/><path d="M10 1.500c4.600 0 7.500 3 7.500 7.500v2H10Z" fill="'+lit('right')+'"/>'
  +'<rect x="8.300" y="4" width="3.400" height="5.400" rx="1.700" fill="'+(['middle','up','down','scroll'].includes(part)?'currentColor':'#0000')+'" stroke="currentColor" stroke-width="1"/>'
  +(part==='up'?'<path d="M10 13.500l3.200 3.600H6.800Z" fill="currentColor"/>':part==='down'?'<path d="M10 20.500l3.200-3.600H6.800Z" fill="currentColor"/>':part==='scroll'?'<path d="M10 13l2.600 2.800H7.400ZM10 21.500l2.600-2.800H7.400Z" fill="currentColor"/>':part==='move'?'<path d="M10 13.500v7M6.500 17h7" stroke="currentColor" stroke-width="1.500" stroke-linecap="round"/>':''),'mouse-icon');
}
const mousePart=target=>target.type==='wheel'?target.step:target.type==='double-click'?'left':['left','right','middle'][target.button];
/** The glyph of one gamepad button in the family games see: a letter, a drawn shape, or its short name. */
export function padGlyph(button,type='xbox'){
 if(button<4)return el('i',{className:'pad-dot pad-face-'+button+' pad-'+type},type==='playstation'?shapeIcon(button):PAD_NAMES[button]);
 // The D-pad's four directions are drawn arrows on a small cross, not typed characters.
 if(button>=12)return el('i',{className:'pad-dot pad-arrow'},svg('0 0 16 16','<path d="M6 1.500h4v4.500h4.500v4H10v4.500H6V10H1.500V6H6Z" fill="#ffffff2e"/><path d="'+['M8 2.300L11 6H5Z','M8 13.700L11 10H5Z','M2.300 8L6 5v6Z','M13.700 8L10 5v6Z'][button-12]+'" fill="currentColor"/>','arrow-icon'));
 return el('i',{className:'pad-dot pad-wide'},PAD_NAMES[button]);
}
// A key in the owner's language: Space, the arrows, and which side of the keyboard a key is on. The names
// printed on a keyboard's keys (Esc, Tab, Home, F5) stay as they are.
export function keyName(name){
 const [,side,key]=/^(Left|Right) (.+)$/.exec(name)||[];
 return side?tr(side==='Left'?'Left {0}':'Right {0}',key):['Space','Arrows','Up','Down','Left','Right'].includes(name)?tr(name):name;
}
// What a control sends, in the owner's language.
const keyNames=target=>[...(target.mods||[]).map(modifierLabel),keyLabel(target.code)].map(keyName);
export const said=(target,type='xbox')=>target?.type==='key'?keyNames(target).join(' + '):tr(targetLabel(target,type));
export const saidStick=(stick,type='xbox')=>stick.mode==='keys'?stickLabel(stick,type).split(' ').map(keyName).join(' '):tr(stickLabel(stick,type));
/** A keycap for every key held together: Ctrl + Shift + K is three caps. */
export function keycaps(target){
 const caps=el('span',{className:'keycaps'});
 for(const [i,name]of keyNames(target).entries()){if(i)caps.append(el('span',{className:'cap-plus',textContent:'+'}));caps.append(el('span',{className:'keycap',textContent:name}));}
 return caps;
}
/**
 * The tag for a target. `off` marks a gamepad target on a computer that cannot create a gamepad.
 * The tag is a <kbd>: the label audit measures these boxes.
 */
export function targetTag(target,{type='xbox',off=false}={}){
 const tag=el('kbd',{className:'tag'});
 if(!target){tag.classList.add('off');tag.textContent=tr('Off');tag.dataset.sends='nothing';}
 else if(target.type==='pad'){tag.classList.add('tag-pad');if(off)tag.classList.add('unavailable');tag.dataset.sends='pad:'+target.button;tag.append(padGlyph(target.button,type));}
 else if(target.type==='key'){tag.classList.add('tag-key');tag.dataset.sends='key:'+[...(target.mods||[]),target.code].join('+');tag.textContent=keyNames(target).join('+');}
 else {tag.classList.add('tag-mouse');tag.dataset.sends=target.type==='wheel'?'wheel:'+target.step:target.type==='double-click'?'double-click':'mouse:'+target.button;tag.append(mouseIcon(mousePart(target)),el('span',{textContent:said(target)}));}
 tag.title=said(target,type);
 return tag;
}
/** The tag for what a stick's movement sends. */
export function stickTag(stick,{type='xbox',off=false}={}){
 const tag=el('kbd',{className:'tag'});
 if(['left','right'].includes(stick.mode)){tag.classList.add('tag-pad');if(off)tag.classList.add('unavailable');tag.dataset.sends='stick:'+stick.mode;tag.append(el('i',{className:'pad-dot pad-wide',textContent:(stick.mode==='left'?'L ':'R ')+tr('Stick')}));}
 else if(stick.mode==='keys'&&stick.directions.some(Boolean)){tag.classList.add('tag-key');tag.dataset.sends='keys';tag.textContent=saidStick(stick,type);}
 else if(stick.mode==='mouse'||stick.mode==='scroll'){tag.classList.add('tag-mouse');tag.dataset.sends=stick.mode==='mouse'?'pointer':'scroll';tag.append(mouseIcon(stick.mode==='mouse'?'move':'scroll'),el('span',{textContent:stick.mode==='mouse'?tr('Pointer'):tr('Scroll')}));}
 else {tag.classList.add('off');tag.textContent=tr('Off');tag.dataset.sends='nothing';}
 tag.title=saidStick(stick,type);
 return tag;
}
export const tagType=profile=>typeOf(profile);
