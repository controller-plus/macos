// A choice as one line: its name and what is chosen now. The pictures to choose from open under it,
// so a page with many choices stays short and every choice can still be read without a click.
import {tr} from './locale.mjs';
const el=(tag,props={},...children)=>{const n=Object.assign(document.createElement(tag),props);n.append(...children.filter(v=>v!=null));return n;};
let open=null;
export function pick({title,value,note='',content,id='',className=''}){
 const now=el('b',{className:'pick-now'},value),box=el('details',{className:('pick '+className).trim()}),pop=el('div',{className:'pick-pop'},...[content].flat());
 box.append(el('summary',{},el('span',{className:'pick-title',textContent:title}),el('span',{className:'pick-value'},now,note?el('small',{textContent:note}):null)),pop);
 if(id)box.dataset.pick=id;
 box.addEventListener('toggle',()=>{if(box.open){if(open&&open!==box)open.open=false;open=box;place(box,pop);}else if(open===box)open=null;});
 return box;
}
// A phone's report or a save draws the page again: a line that was open opens again in its place.
export const openLine=()=>open?.isConnected&&open.open&&open.dataset.pick?{id:open.dataset.pick,top:open.querySelector('.pick-pop').scrollTop}:null;
export function reopen(root,line){
 const box=line&&[...root.querySelectorAll('.pick')].find(b=>b.dataset.pick===line.id);if(!box)return;
 box.open=true;const pop=box.querySelector('.pick-pop');place(box,pop);pop.scrollTop=line.top;
}
// Below its line where there is room, above it otherwise, and never past the window's edge.
function place(box,pop){
 box.classList.remove('up');pop.style.left='0px';pop.style.maxHeight='';
 const r=box.getBoundingClientRect(),h=pop.offsetHeight,w=pop.offsetWidth,below=innerHeight-r.bottom-18,above=r.top-18,up=h>below&&above>=Math.min(h,below);
 box.classList.toggle('up',up);if(h>(up?above:below))pop.style.maxHeight=Math.max(160,up?above:below)+'px';
 pop.style.left=Math.min(0,innerWidth-18-w-r.left)+'px';
}
document.addEventListener('click',e=>{if(open&&!open.contains(e.target)&&!e.target.closest?.('.help,.help-pop'))open.open=false;});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&open&&!document.querySelector('.help-pop')){e.preventDefault();const s=open.querySelector('summary');open.open=false;s.focus();}},true);
// A settings field with picture tiles becomes one line; a field with a list already is one, and a card of
// the sound and feel row shows all it has to choose from.
export function compactField(field){
 const group=field.querySelector('[role=radiogroup]');if(!group||field.closest('.pick')||field.matches('.feel-card'))return;
 const chosen=group.querySelector('[role=radio].on,[role=radio][aria-checked=true]'),title=(field.querySelector('.option-label>span, :scope>span')||field.firstElementChild).textContent.trim();
 const name=n=>n?[...n.childNodes].filter(c=>!c.classList?.contains('choice-art')).map(c=>c.textContent.trim()).filter(Boolean).join(' '):'';
 const rest=[...field.childNodes].filter(n=>n!==group&&!(n.nodeType===1&&n.matches('span,.option-label')));
 const box=pick({title,value:name(chosen)||tr('Your own'),content:[group,...rest],id:group.dataset.choice||''});
 // The arrow keys choose as they move (native.mjs) and the pictures stay; a click or Enter is done.
 group.addEventListener('click',e=>{const b=e.target.closest('[role=radio]');if(!b)return;box.querySelector('.pick-now').textContent=name(b);if(e.detail)box.open=false;});
 group.addEventListener('keyup',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.closest('[role=radio]')){box.open=false;box.querySelector('summary').focus();}});
 field.replaceChildren(box);field.classList.add('compact');
}
