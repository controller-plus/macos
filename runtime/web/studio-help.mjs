import { tr } from './locale.mjs';
import {helpButton} from './help.mjs';
import {OPTION_HELP,optionHelpId} from './option-help.mjs';
export const OPTION_SELECTOR='.inspector input:not([hidden]),.inspector select,.inspector textarea,.inspector button:not(.help):not([role=radio]),.inspector summary,.inspector [role=radiogroup],:is(.page-settings,.panel-choices) :is(input:not([hidden]),select,[role=radiogroup],[role=switch]),.mix-panel [role=radiogroup],.mix-panel h5,.mix-panel input:not([hidden]),.mix-panel button:not(.help):not([role=radio]),:is(.profile-side,.profile-pick>.pick-pop) :is(input:not([hidden]),select,button:not(.help):not([role=radio]),summary),.deck-page-tabs button:not(.help),.finish-shelf h5,#settings-dialog input,#settings-dialog select,#settings-dialog button:not(.help),#rotate,#phone-link,#away';
const ignore=n=>n.matches('.pick>summary,#settings-close,.picture-choice,.finish-tile,.shelf-chip,.legend-row,.editor-done,.editor-back,.pad-unavailable button,.deck-tile,.deck-chip,.deck-app,.deck-pro-open,.step-remove,.key-done')||['Cancel','Edit for everyone'].includes(n.textContent.trim());
export function helpCoverage(root=document){return [...root.querySelectorAll(OPTION_SELECTOR)].filter(n=>!ignore(n)).map(n=>({label:n.getAttribute('aria-label')||n.textContent.trim(),id:optionHelpId(n),covered:!!OPTION_HELP[optionHelpId(n)]&&!!(n.dataset.helpLinked||n.closest("[data-help-linked]"))}));}
function install(){
 for(const n of document.querySelectorAll(OPTION_SELECTOR)){
  if(ignore(n)||n.dataset.helpLinked||n.closest('[data-help-option]')?.dataset.helpLinked)continue;
  const id=optionHelpId(n);if(!OPTION_HELP[id])continue;
  const field=n.closest('.inspector-field')||n.closest('label'),owner=field||n;
  if(owner.dataset.helpLinked){n.dataset.helpLinked=id;continue;}
  const b=helpButton(id),words=e=>[...e?.childNodes||[]].filter(c=>c!==b&&!c.matches?.('.help')).map(c=>c.textContent.trim()).filter(Boolean).join(' · ');
  b._named=()=>tr('Help: ')+(n.getAttribute('aria-label')||words(field?.querySelector('.pick-title'))||words(field?.firstElementChild)||words(n));b.setAttribute('aria-label',b._named());b._option=owner;
  // Reveal the whole option before positioning its help, including the names below its tiles.
  if(owner.closest('.inspector'))b.addEventListener('click',()=>owner.scrollIntoView({block:'nearest',inline:'nearest'}),{capture:true});
  n.dataset.helpLinked=id;owner.dataset.helpLinked=id;
  // A choice that is one line keeps its ? on the line, not among the pictures that open under it.
  if(field?.classList.contains('compact'))field.append(b);
  else if(field){let label=field.firstElementChild;if(!label||label===n){label=document.createElement('span');label.textContent=n.getAttribute('aria-label')||'';field.prepend(label);}label.classList.add('option-label');label.append(b);}
  else if(n.matches('h5,summary'))n.append(b);
  else if(n.matches('[role=radiogroup]')){const label=document.createElement('div');label.className='option-label choice-label';label.textContent=n.getAttribute('aria-label');label.append(b);n.before(label);}
  else {const focused=document.activeElement===n,wrap=document.createElement('span');wrap.className='option-with-help';n.before(wrap);wrap.append(n,b);if(focused)n.focus({preventScroll:true});}
 }
}
// The page is there before its language is: the names given to the ? keys by then change with it.
export const relabelHelp=()=>{for(const b of document.querySelectorAll('.help'))if(b._named)b.setAttribute('aria-label',b._named());};
let queued=false;
const observer=new MutationObserver(()=>{if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;observer.disconnect();try{install();}finally{observer.observe(document.body,{childList:true,subtree:true});}});});
observer.observe(document.body,{childList:true,subtree:true});install();
