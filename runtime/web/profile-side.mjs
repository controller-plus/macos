import { tr, profileLabel } from './locale.mjs';
// The right rail: profiles as cartridges, the loaded profile's name and files, and Give to.
// Everything is in view; nothing sits behind a disclosure triangle.
import {controlGrant} from './permission.mjs';
import {confirmDelete} from './confirm.mjs';
import {usesPad} from './preset-model.mjs';
const el=(tag,props={},...children)=>{const n=Object.assign(document.createElement(tag),props);n.append(...children.filter(v=>v!=null));return n;};
const button=(text,fn,cls='chip-btn')=>el('button',{type:'button',className:cls,textContent:text,onclick:()=>Promise.resolve().then(fn).catch(()=>{})});
const descriptions={home:'Music, sound, your apps, and a page for the app in front',gamepad:'Every button is a gamepad button',arrows:'Arrow keys, Space and Enter',wasd:'W A S D, with the mouse on the right stick',retro:'Z, X, A and S, the emulator keys',browser:'Back, tabs and find',media:'Play, skip and volume',meetings:'Microphone and camera · Zoom',desktop:'Mission Control, screenshot, lock',streaming:'Microphone and volume',steam:'Your Steam games, one tap each',pointer:'This computer’s own pointer feel',typing:'Types as you press'};
// `games` (a Controller's profiles): the loaded profile's card of games that switch to it, and
// the pictures of each profile's games on its cartridge (game-follow.mjs).
export function profileSide({p,mode,profile,profiles,phones,action,identity,modeName,tag,selectProfile,offer,currentProfile,os='macOS',askDelete=confirmDelete,padOff=null,games=null}){
 const side=el('aside',{className:'profile-side'});if(!profile)return side;side.setAttribute('aria-label',tr('Profiles'));
 side.append(el('h4',{textContent:mode==='deck'?tr('DECKS'):tr('PROFILES')}));
 const list=el('div',{className:'cartridges'});side.append(list);
 // Decks: Everyday, Steam and your own. The one-purpose decks of 1.12 stay listed only while a phone uses one.
 const inUse=q=>q.id===profile.id||phones.some(p=>p.profileId===q.id);
 if(mode==='deck')profiles=profiles.filter(q=>!['media','browser','meetings','desktop','streaming'].includes(q.id)||inUse(q));
 const other=[];
 const cartridge=q=>{
  const loaded=q.id===profile.id,card=el('div',{className:'cartridge'+(loaded?' in':'')}),load=button('',()=>selectProfile(q.id),'cartridge-load');load.dataset.profile=q.id;load.setAttribute('aria-pressed',String(loaded));load.append(el('b',{textContent:profileLabel(q)}),el('small',{textContent:tr(descriptions[q.id])||(mode==='deck'?(q.pages.length>1?tr('Pages')+': '+q.pages.length+' · ':'')+tr('Keys')+': '+q.pages.reduce((n,p)=>n+p.keys.length,0):tr('Your profile'))}));
  const users=el('span',{className:'player-tags'});for(const u of phones.filter(u=>u.profileId===q.id&&u.connected))users.append(el('span',{className:'player-tag',textContent:tag(u)}));load.append(users);const played=games?.icons(q);if(played)load.append(played);card.append(load);if(loaded)card.append(el('span',{className:'loaded-tag',textContent:tag(p)}));
  // A profile that sends gamepad buttons says so where this computer cannot create a gamepad.
  if(mode==='gamepad'&&padOff&&usesPad(q))card.append(el('small',{className:'cartridge-note',textContent:padOff.short}));
  if(mode==='deck'&&['browser','media','meetings','desktop'].includes(q.id)){const names={browser:'CHROME / SAFARI',media:tr('Music'),meetings:'ZOOM',desktop:'FINDER'},follow=button(q.autoFollow===false?tr('FOLLOW APP: OFF'):tr('WITH {0}',names[q.id]),()=>action({action:'studio-follow',...identity,mode,id:q.id,enabled:q.autoFollow===false}),'follow-toggle');follow.setAttribute('aria-label',tr(q.autoFollow===false?'Follow app for {0}':'Stop following app for {0}',profileLabel(q)));card.append(follow);}
  return card;
 };
 for(const q of profiles)if(!other.includes(q))list.append(cartridge(q));
 if(other.length){list.append(el('h4',{className:'more-decks',textContent:tr('MORE DECKS')}));for(const q of other)list.append(cartridge(q));}
 const send=(name,extra={})=>{const body=q=>({action:name,...identity,mode,id:q.id,...(typeof extra==='function'?extra(q):extra)});return action(currentProfile&&name!=='studio-delete'?()=>body(currentProfile()):body(profile));};
 const max=mode==='deck'?24:40;
 const extra=mode==='deck'&&p.pro!==true&&profiles.some(q=>!q.builtin&&q.creator&&[p.pairingId,...(p.proIdentities||[])].includes(q.creator)),copy=button(tr('+ Save this as a new profile'),()=>extra?offer(tr('Extra own decks come with Pro in the phone app.')):send('studio-copy',q=>({name:(q.builtin?tr('My {0}',profileLabel(q)):q.name).slice(0,max)})),'new-profile');if(extra)copy.append(el('span',{className:'pro-tag',textContent:'PRO'}));side.append(copy);
 if(games)side.append(games.card());
 // The loaded profile's name, reset and files: always shown.
 const tools=el('div',{className:'profile-tools'}),name=el('input',{value:profile.name,maxLength:max,ariaLabel:tr('Profile name')});name.dataset.focusKey='profile-name';name.onchange=()=>send('studio-rename',{name:name.value.trim()}).catch(()=>{name.value=profile.name;});
 tools.append(el('label',{className:'profile-name'},el('span',{textContent:tr('Name')}),name));
 const row=el('div',{className:'profile-actions'},button(tr('Reset to starter'),()=>send('studio-reset')));
 const file=el('input',{type:'file',accept:'.json,application/json',hidden:true});file.onchange=async()=>{try{const data=JSON.parse(await file.files[0].text()),content=data.profile||(mode==='deck'&&data.deck)||data,from=data.mode==='keys'?'gamepad':data.mode;if(from&&from!==mode)throw Error(tr('Choose a file for this kind of profile.'));await send('studio-import',{name:content.name,...(mode==='gamepad'?(content.config&&!content.buttons?{config:content.config}:{preset:content}):mode==='deck'?{deck:content}:{config:content.config})});}catch(e){document.getElementById('error').textContent=e.message;}};
 row.append(button(tr('Save to a file'),()=>{const url=URL.createObjectURL(new Blob([JSON.stringify({version:1,mode,profile},null,2)],{type:'application/json'})),a=el('a',{href:url,download:(profile.name.replace(/[^\p{L}\p{N} -]/gu,'').trim()||tr('Controller profile'))+'.json'});a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}),button(tr('Load from a file'),()=>file.click()),file);
 if(!profile.builtin)row.append(button(tr('Delete'),async()=>{if(await askDelete(tr('Delete {0}?',profile.name)))await send('studio-delete');},'chip-btn danger'));
 tools.append(row);side.append(tools);
 const note=el('p',{className:'control-grant'});
 const direct=['trackpad','keyboard','deck'].includes(mode);
 const give=el('div',{className:'give-profile'},el('b',{textContent:tr('Give “{0}” to',profileLabel(profile))})),options=el('div',{className:'give-targets'});
 for(const [target,name]of [...phones.filter(q=>q.connected&&q.id!==p.id&&q.approved!==false).map(q=>[q.id,q.name]),['all',tr('All phones')],...(!direct?[['later',tr('Phones that join later')]]:[])]){const b=button(name,()=>send('studio-give',{to:target}));b.dataset.give=target;if(direct){b.onmouseenter=b.onfocus=()=>note.textContent=controlGrant(target==='all'?phones.filter(q=>q.connected&&q.approved!==false).map(q=>q.name).join(', '):name,os);}options.append(b);}give.append(options);if(direct){give.append(note);note.textContent=controlGrant(phones.filter(q=>q.connected&&q.approved!==false).map(q=>q.name).join(', ')||p.name,os);}side.append(give);return side;
}
