import { tr, profileLabel, leftToRight } from './locale.mjs';
import {startLanguage,keyboardPicker} from './language-picker.mjs';
import {setTelemetryTransport,track} from "../sdk/web/telemetry.mjs";
import {mixTheme,lookFromRows} from "../sdk/web/look-mix.mjs";
import {relabelHelp} from './studio-help.mjs';
import {OPTION_HELP} from './option-help.mjs';
import {createEditQueue,applyChanges} from './edit-queue.mjs';
import {mountUpdates} from './updates.mjs';
import {Session} from '../sdk/src/index.mjs';
import {BUILT_INS,padReady,usesPad,usesSystem,typeOf,retype,noGamepadText} from './preset-model.mjs';
import {MODES} from './profile-model.mjs';
import {createControllerHero} from './controller-hero.mjs';
import {createControlEditor} from './control-editor.mjs';
import {pageSettings,moveSticks} from './page-settings.mjs';
import {pick,compactField,openLine,reopen} from './pick.mjs';
import {createDeckStudio} from './deck-studio.mjs';
import {createLookStudio} from './look-studio.mjs';
import {finishName} from './look-model.mjs';
import {profileSide} from './profile-side.mjs';
import {gameCard,gameChooser,gameNow,gameIcon,chooserOpen} from './game-follow.mjs';
import {previewTheme} from './look-themes.mjs';
import {mountLookPreview} from './look-preview.mjs';
import {saidSurface} from './said-surface.mjs';
import {mountPlayNow} from './play-now.mjs';

import {createJoinPrompt} from './join-prompt.mjs';
import {mountLargeCode} from './qr-large.mjs';
import {helpButton} from './help.mjs';

import {permissionGuide} from './permission.mjs';
import {confirmDelete} from './confirm.mjs';
import {mountPhoneLink} from './phone-link.mjs';
import {mountConnectionDetails} from './connection-details.mjs';
import {mountContact} from './contact.mjs';
import {splitLongWords,watchLongWords} from './long-words.mjs';
import {inputModeOf,profileFor,computerCheck,noPadLine} from './input-mode.mjs';
const $=id=>document.getElementById(id);
const el=(tag,props={},...children)=>{const n=Object.assign(document.createElement(tag),props);n.append(...children.filter(v=>v!=null));return n;};
const button=(text,fn,cls='btn light small')=>el('button',{type:'button',className:cls,textContent:text,onclick:fn});
setTelemetryTransport(body=>request('/api/events',body));
const params=new URLSearchParams(location.hash.slice(1));let owner=params.get('token'),room=params.get('room');
if(owner&&room){sessionStorage.setItem('tap-desktop',JSON.stringify({owner,room}));history.replaceState(null,'',location.pathname);}else try{({owner,room}=JSON.parse(sessionStorage.getItem('tap-desktop')||'{}'));}catch{}
// Resolve the computer's language before building its first controller. Changing
// it later only repaints the studio; it never restarts a room or re-pairs a phone.
await startLanguage(owner, () => {
  stageKey = '';
  relabelHelp();
  delete $('computer-check').dataset.key;
  if (owner && room) $('reach').textContent = awayLink ? tr('Phones can connect from other networks.') : tr('Phones on this Wi-Fi can connect.');
  absentDivider.textContent = tr('Not here now');
  freeSeat.querySelector('b').textContent = tr('Free seat');
  freeSeat.querySelector('small').textContent = tr('Scan the code to join');
  renderUsage();
  render();
  if (owner && room) showCode();
});
relabelHelp();
let usage={available:false,enabled:false,shown:true},computerCodes=[],usageNoticeDone=false;
let rows=[],remembered=[],presets=BUILT_INS,studio={profiles:[],defaults:{mode:'gamepad',id:'gamepad'}},decks=[],backend={},selected='',stageKey='',stageMap,stageView,stageEditor,localLink='',awayLink='',away=false,qrKey='',qrBlob,joinCode=null;
// Which control each phone's editor shows, and how far its page is scrolled: both outlive a redraw.
const chosenControl=new Map(),pageScroll=new Map(),shownProblem=new Map();
let playNow=null,gameView,emptyPreview,firstMinuteTimer;
const celebrated=new Set();
// The trackpad and the keyboard keep their picture as tall as the controller's page has it, so nothing moves from one mode to the next.
const pageRest=new ResizeObserver(([{target:bench}])=>{const page=bench.parentElement,fits=page&&page.scrollHeight<=page.clientHeight+1;if(fits)$('stage-phone').style.setProperty('--page-rest',innerHeight-bench.getBoundingClientRect().height+'px');else $('stage-phone').style.removeProperty('--page-rest');});
const modeName=mode=>tr(MODES.find(([id])=>id===mode)?.[1]||'Controller');
// A phone is a Controller (gamepad buttons, keys and the mouse together), a Trackpad, a Keyboard or a Button deck.
const modeOf=p=>p.mode==='keys'?'gamepad':p.mode||p.controller?.kind||'gamepad';
const catalog=()=>[...studio.profiles.filter(q=>['trackpad','keyboard'].includes(q.mode)),...presets.map(q=>({...q,mode:'gamepad',builtin:q.id===q.base})),...decks.map(q=>({...q,mode:'deck',base:q.base||q.id,builtin:['home','media','browser','meetings','desktop','streaming','steam'].includes(q.id)}))];
const settingOf=(p,id)=>p.settings?.find(s=>s.id===id);
// The look in use, by name: one the phone's owner saved has its own.
const lookName=p=>{const row=settingOf(p,'finish'),id=row?.value||'classic';return row?.looks?.find(l=>l.id===id)?.name||(id==='mix'?tr('Mix and match'):finishName(id==='classic_dual'?'classic':id));};
// One accent for the whole studio: what is chosen is always this colour.
const modeColors={gamepad:'#ff5a5f',trackpad:'#ff5a5f',keyboard:'#ff5a5f',deck:'#ff5a5f'};
const colorOf=p=>modeColors[modeOf(p)];
const tag=p=>p.remembered?'—':String(p.id).toUpperCase();
const route=p=>p.connected?({local:tr('On this Wi-Fi'),lan:tr('Direct · Same Wi-Fi'),p2p:tr('Peer to peer'),turn:tr('Through a nearby server'),relay:tr('Through our server')}[p.route]||tr('On this Wi-Fi')):tr('Not here now');
const ping=p=>p.pingMs==null?'':(p.pingMs<1?'<1':Math.round(p.pingMs))+' ms';
const subtitle=p=>p.remembered?[tr('Not here now'),seen(p.lastSeen)].join(' · '):[tr('Player ')+p.id.replace('p',''),route(p),p.connected?leftToRight(ping(p)):''].filter(Boolean).join(' · ');
const profilesFor=mode=>catalog().filter(q=>q.mode===mode).sort((a,b)=>Number(!!b.builtin)-Number(!!a.builtin));
const profileOf=(p,mode=modeOf(p))=>catalog().find(q=>q.id===(p.studioProfileId||p.profileId)&&q.mode===mode)||catalog().find(q=>q.id===(p.profile?.presetId)&&q.mode===mode)||profilesFor(mode)[0];
// Profiles that switch by game: the games linked to profiles and the game in front (bridge.mjs).
const gamesNow=()=>studio.games||{links:[],front:null,supported:true};
const padName=id=>catalog().find(q=>q.mode==='gamepad'&&q.id===id)?.name||tr('its own profile');
// A phone that switched to a game's profile, or back, says so for a moment: on its card in the
// rail and on the LCD over its picture.
const gameSeen=new Map(),gameFlash=new Map();
function noteGameSwitches(){
 for(const p of rows){const key=p.game?p.game.profileId+'\n'+p.game.name:'';
  if(gameSeen.has(p.id)&&gameSeen.get(p.id)!==key&&p.connected)gameFlash.set(p.id,{text:(p.game?p.game.name+tr(' in front · ')+padName(p.game.profileId):tr('Back to ')+padName(p.ownProfileId)).toUpperCase(),until:Date.now()+3000});
  gameSeen.set(p.id,key);}
}
// Where this computer cannot create a gamepad: the sentence, a short form, and the way out.
function padOff(p){
 if(padReady(backend)||backend.phase==='starting')return null;
 const keys=()=>selectProfile(p,'gamepad','arrows');
 return {text:noGamepadText(backend.os),short:backend.os==='Windows'?tr('Needs the driver'):backend.os==='macOS'?tr('No gamepad on this Mac yet'):tr('Needs input access'),help:backend.os==='macOS'?'mode-mac':backend.os==='Windows'?'mode-windows':'mode-linux',
  fix:[...(backend.os==='Windows'&&backend.vigemBus==='missing'?[{label:tr('Install driver'),action:safely(()=>action({action:'install-xbox-driver'}))}]:[]),{label:tr('Use Arrows and Space'),action:safely(keys)}]};
}
function allPhones(){
 const live=rows.filter(p=>p.connected),disconnected=rows.filter(p=>!p.connected&&!remembered.some(q=>q.id===p.pairingId));
 const absent=remembered.filter(p=>!live.some(q=>q.pairingId===p.id)).map(p=>({...p,id:'remembered:'+p.id,pairingId:p.id,remembered:true,connected:false,approved:true,studioProfileId:p.profileId,settings:null}));
 return [...live.filter(p=>p.approved===false),...live.filter(p=>p.approved!==false),...disconnected,...absent];
}
async function request(url,body,method){
 let response;try{response=await fetch(url,{method:method || (body?'POST':'GET'),headers:{Authorization:'Bearer '+owner,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});}catch{throw Error(tr('Could not reach Controller+. Try again in a moment.'));}
 // A storage problem's reason is in the note above the error line, so that line stays short.
 if(!response.ok){const e=await response.json().catch(()=>({}));throw Object.assign(Error((e.error==='pairings_not_saved'&&e.short)||e.message||({secure_phone_required:tr('Open the Controller+ app on this Wi-Fi.'),phone_disconnected:tr('Reconnect this phone, then try again.')}[e.error])||tr('That change could not be saved. Try again.')),{status:response.status});}return response;
}
let roomRevision=-1,catalogRevision=-1,stageTimer=null,stageOverdue=false;
function acceptRoom(room){if(!room?.players)return false;const revision=room.revision??0;if(revision<roomRevision)return false;roomRevision=revision;rows=room.players;return true;}
function accept(data){if(data.room)acceptRoom(data.room);const revision=data.revision??data.room?.revision;if(revision!=null&&revision<catalogRevision)return;if(revision!=null)catalogRevision=revision;if(data.studio)studio=data.studio;if(data.presets)presets=data.presets.presets;if(data.decks)decks=data.decks;}
const enqueueEdit=createEditQueue();
function action(body){return enqueueEdit(()=>sendAction(typeof body==='function'?body():body));}
async function sendAction(body){try{const data=await(await request('/api/action',body)).json();accept(data);$('error').textContent='';render();return data;}catch(e){$('error').textContent=e.message;throw e;}}
const safely=fn=>()=>Promise.resolve().then(fn).catch(()=>{});
function clearMonitor(){for(const id of ['left-dot','right-dot'])$(id).style.transform='translate(0px,0px)';for(const b of $('buttons').children)b.classList.remove('on');const canvas=$('surface-test');canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);}
function selectPhone(id){if(id!==selected)clearMonitor();const p=allPhones().find(q=>q.id===id);openedAway=p&&!p.connected?keyOf(p):'';selected=id;stageKey='';render();}
// Escape closes the control editor (unless a field is listening for a key or a note is open).
document.addEventListener('keydown',e=>{if(e.key!=='Escape'||e.defaultPrevented||document.querySelector('dialog[open]'))return;const id=$('stage-phone').dataset.phone;if(id&&(chosenControl.get(id)??-1)>=0&&document.querySelector('.page-editor')){chosenControl.set(id,-1);stageKey='';renderStage();document.querySelector('.editor-hint')?.scrollIntoView({block:'nearest'});}});
const cards=new Map(),absentDivider=el('div',{className:'absent-divider',textContent:tr('Not here now')}),freeSeat=el('div',{className:'free-seat'},el('span',{className:'avatar',textContent:'+'}),el('span',{},el('b',{textContent:tr('Free seat')}),el('small',{textContent:tr('Scan the code to join')})));
function phonePicture(p){const mode=modeOf(p);return el('span',{className:'pc-art role-'+mode},el('span',{className:'role-art'}));}
function phoneCard(p){let card=cards.get(p.id);if(!card){card=button('',()=>{const now=allPhones().find(q=>q.id===p.id);if(now?.approved===false)joinPrompt.open(now.id);selectPhone(p.id);},'phone-card');card.dataset.phone=p.id;card.append(el('span',{className:'avatar'}),el('span',{className:'pc-text'},el('strong'),el('small'),el('small',{className:'phone-route'})),phonePicture(p));cards.set(p.id,card);}
 card.className='phone-card'+(p.id===selected?' selected':'')+(p.approved===false&&p.connected?' waiting':'')+(!p.connected?' absent':'')+((gameFlash.get(p.id)?.until||0)>Date.now()?' switched':'');card.style.setProperty('--c',colorOf(p));card.setAttribute('aria-pressed',String(p.id===selected));card.children[0].textContent=tag(p);card.children[1].children[0].textContent=p.name;card.children[1].children[1].textContent=p.approved===false?tr('Wants to join'):modeName(modeOf(p))+' · '+profileLabel(profileOf(p));card.children[1].children[2].textContent=p.connected?route(p):seen(p.lastSeen);card.lastChild.className='phone-delay';card.lastChild.classList.toggle('slow-route',!!p.connected&&(p.route==='turn'||p.route==='relay'||p.pingMs>=120));card.lastChild.textContent=p.connected?ping(p):'';return card;}
function seen(at){if(!at)return tr('Reconnecting');const days=Math.floor((Date.now()-at)/86400000);return days<1?tr('Last here today'):days===1?tr('Last here yesterday'):tr('Last here {0} days ago',days);}
function renderPhones(){const phones=allPhones(),nodes=[];let divider=false;
 for(const p of phones){if(!p.connected&&!divider){nodes.push(absentDivider);divider=true;}nodes.push(phoneCard(p));}
 if(phones.filter(p=>p.connected).length<8)nodes.push(freeSeat);
 const host=$('players');if(nodes.some((n,i)=>n!==host.children[i])||nodes.length!==host.children.length){const focused=document.activeElement?.dataset.phone;host.replaceChildren(...nodes);if(focused)cards.get(focused)?.focus({preventScroll:true});}
 for(const id of cards.keys())if(!phones.some(p=>p.id===id))cards.delete(id);
 $('seat-count').textContent=rows.filter(p=>p.connected).length+' / 8';
}
function status(){$('storage-warning').textContent=(studio.warnings||[]).join(' ');const problemRow=rows.find(p=>(p.connected||!p.pairingId&&p.id===selected)&&p.inputProblem),problem=problemRow?.inputProblem,stopped=['stopped','unavailable'].includes(backend.phase),starting=backend.phase==='starting';
 // The code that goes with the line: the phone's own, or the computer's when its input stopped.
 const code=problem?problemRow.status?.find(c=>c.level!=='info')||problemRow.status?.[0]:stopped?computerCodes.find(c=>c.code==='D3'):null;
 // The phone's hint for a gamepad this computer cannot make points at the computer ("Choose keys there"); here it says where.
 $('backend-code').hidden=!code;$('backend-code').textContent=code?.code||'';$('backend-code').className='code-chip '+(code?.level||'');$('status-details').hidden=!problem&&!stopped;
 const check=!problem&&document.body.classList.contains('first-open')?computerCheck(backend):null,needs=check&&['access','driver'].includes(check.code);
 const gone=problem?.code==='disconnected',text=gone?tr('Reconnect this phone, then try again.'):problem?.text || (stopped?tr('Computer input stopped. Reopen Controller+.'):starting?tr('Starting computer input…'):needs?(check.code==='access'?tr('Needs Accessibility access'):tr('Needs the gamepad driver')):tr('Ready'));$('backend-name').textContent=text;$('backend-status').textContent=problem?.code==='gamepad'?tr('Use Arrows and Space, or choose keys for its buttons on its page.'):gone?'':problem?.hint || '';$('lamp').classList.toggle('ready',!problem&&!stopped&&!starting&&!needs);$('backend-help').dataset.help=OPTION_HELP.status;
 $('install-driver').hidden=backend.os!=='Windows'||backend.vigemBus!=='missing';$('install-driver').disabled=['installing','restart-required'].includes(backend.driverInstall);
 renderFront();
}
// The pairing card: Connect your phone while no phone is here (the page's one focus), Add a phone in the
// rail once one is. As the page's focus it also says what this computer cannot do yet, with the one
// thing to do about it.
function renderFront(){const first=document.body.classList.contains('first-open');$('add-title').textContent=document.body.classList.contains('nobody-here')?tr('Connect your phone'):tr('Add a phone');
 const check=first?computerCheck(backend):null,host=$('computer-check'),key=JSON.stringify([check,backend.driverInstall]);if(host.dataset.key===key)return;host.dataset.key=key;
 host.hidden=!check;host.className='computer-check'+(check?' '+check.code:'');
 const busy=check?.code==='driver'&&['installing','restart-required'].includes(backend.driverInstall);
 const fix=check?.label?button(busy?(backend.driverInstall==='installing'?tr('Installing…'):tr('Restart to finish')):check.label,safely(()=>action({action:check.code==='driver'?'install-xbox-driver':'accessibility-open'})),'btn small'):null;if(fix)fix.disabled=busy;
 host.replaceChildren(...(check?[el('i',{ariaHidden:'true'}),el('p',{textContent:check.text}),fix,check.help?helpButton(check.help):null]:[]).filter(Boolean));
}
const showQR=()=>largeCode.open();
// The gamepad phone whose Allow access was pressed: the steps stay in view until macOS says yes.
let accessFor='';
function availability(p,mode){
 // Show QR opens the join code large: the rail's code is small while a phone is here. The page of a phone
 // that is not here has one key for that, beside its name.
 if(p.remembered)return modeOf(p)!==mode?{text:tr('Needs this phone here'),help:'mode-reconnect'}:null;
 // A controller always works: where no gamepad can be made, its keys and mouse still do.
 if(mode==='gamepad')return null;
 if(!p.inApp)return{text:tr('Needs the app'),help:'mode-app',label:tr('Show QR'),action:showQR};
 if(!p.secure||p.remote)return{text:tr('Needs the same Wi-Fi'),help:'mode-wifi',label:tr('Show QR'),action:showQR};
 if(p.drawsScreens===false)return{text:tr('Update the phone app'),help:'mode-update',label:tr('Show QR'),action:showQR};
 if(!backend.systemEnabled&&!backend.systemAvailable)return{text:backend.os==='macOS'?tr('Needs macOS access'):tr('Needs input access'),help:'mode-access',label:backend.os==='macOS'?tr('Allow access'):tr('Use Controller'),action:backend.os==='macOS'?()=>{accessFor=p.id;stageKey='';return action({action:'accessibility-open'});}:null};
 return null;
}
// What games get from a Controller, at the top of its page: a gamepad or keys and the mouse. Each key
// loads the profile this phone used last of that kind (else the first starter of it); the Profiles
// list beside the page holds every profile of both kinds.
const lastOfKind=new Map();
function inputModeRow(p,profile,change){
 if(!profile?.sticks)return null;
 const now=inputModeOf(profile,backend),who=p.pairingId||p.id;lastOfKind.set(who+':'+now.kind,profile.id);
 const keys=el('div',{className:'input-keys',role:'radiogroup',ariaLabel:tr('What games get')});
 for(const [kind,title] of [['pad',tr('Gamepad')],['keys',tr('Keys and mouse')]]){
  // A profile that presses keys as well stays loaded: it only loses its gamepad buttons, and gets them back.
  const same=kind==='keys'?usesSystem(profile):typeOf(profile)==='none'&&!profile.builtin;
  const on=now.kind===kind,b=button(title,on?null:safely(()=>{if(same)return change(c=>{const next=retype(c,kind==='keys'?'none':'xbox');for(const k of ['buttons','dpad','sticks','extras','type'])if(next[k]===undefined)delete c[k];else c[k]=next[k];});const q=profileFor(kind,profilesFor('gamepad'),lastOfKind.get(who+':'+kind));return q&&selectProfile(p,'gamepad',q.id);}),'input-key'+(on?' on':''));
  b.setAttribute('role','radio');b.setAttribute('aria-checked',String(on));b.dataset.focusKey='input:'+kind;b.dataset.input=kind;
  // No gamepad can be made here: Gamepad stays lit only for a profile that already uses one, and says why.
  if(kind==='pad'&&!on&&!now.ready){b.disabled=true;b.title=noPadLine(backend);}
  keys.append(b);}
 return el('div',{className:'input-mode'+(now.kind==='pad'&&!now.ready?' no-pad':'')},el('span',{className:'input-mode-label',textContent:tr('In games this phone is')}),keys,el('p',{className:'input-mode-line',textContent:now.line}),helpButton('input-mode'));
}
function selectProfile(p,mode,id){return action({action:'studio-select',...identity(p),mode,id});}
const identity=p=>p.remembered?{pairing:p.pairingId}:{playerId:p.id};
// Phone controls: four picture tiles, one chosen.
function modeBar(p){const bar=el('div',{className:'mode-bar roles',role:'radiogroup','ariaLabel':tr('Phone controls')});
 for(const [mode,title]of MODES){const unavailable=availability(p,mode),wrap=el('div',{className:'mode-slot'}),chosen=modeOf(p)===mode;
 const b=button('',safely(()=>{const q=profilesFor(mode).find(q=>q.id===p.lastProfiles?.[mode])||profilesFor(mode)[0];return selectProfile(p,mode,q.id);}),'mode-tile role role-'+mode+(chosen?' on':''));b.dataset.mode=mode;b.dataset.focusKey='mode:'+mode;b.setAttribute('role','radio');b.setAttribute('aria-checked',String(chosen));b.disabled=!!unavailable;b.style.setProperty('--mode',modeColors[mode]);b.append(el('span',{className:'role-art'}),el('span',{className:'mode-copy'},el('b',{textContent:tr(title)}),el('small',{textContent:unavailable?.text||({gamepad:tr('Gamepad buttons, keys and the mouse'),trackpad:tr('Move the pointer'),keyboard:tr('Type on this computer'),deck:tr('Your shortcuts, one tap')})[mode]})));wrap.append(b);
 if(unavailable&&!unavailable.label){b.title=unavailable.text;}else if(unavailable){const fix=button(unavailable.label,safely(unavailable.action||(()=>selectProfile(p,'gamepad',profilesFor('gamepad')[0].id))),'mode-fix');fix.setAttribute('aria-label',unavailable.label+', '+title);wrap.append(el('div',{className:'mode-help'},fix,helpButton(unavailable.help)));}else {const help=helpButton('mode');help.setAttribute('aria-label',tr('Help: ')+title);wrap.append(el('div',{className:'mode-choice-help'},help));}bar.append(wrap);}
 return bar;
}
const sharedReviewed=new Set(),sharedPending=new Map();
// The question on screen while an edit waits for its answer. Every action after it waits too, so it is never
// lost: a page drawn again for the same phone and profile keeps it, and going anywhere else answers Cancel.
let sharedAsk=null;
function keepAsking(p,profile,editor){if(!sharedAsk)return;if(p&&editor&&sharedAsk.phone===p.id&&sharedAsk.profile===profile?.id)editor.append(sharedAsk.note);else sharedAsk.done(false);}
function usersOf(profile,p){return allPhones().filter(q=>q.id!==p.id && modeOf(q)===profile.mode && profileOf(q)?.id===profile.id).map(q=>q.name);}
async function beforeEdit(profile,p){const users=usersOf(profile,p);if(!users.length||profile.builtin||sharedReviewed.has(profile.id))return true;if(sharedPending.has(profile.id))return sharedPending.get(profile.id);const host=document.querySelector('.inspector');const pending=new Promise(resolve=>{const note=el('div',{className:'shared-edit-notice',role:'status'},el('span',{textContent:tr('Also on {0}. Apply this change to their phones too?',users.join(', '))}));const done=ok=>{if(sharedAsk?.note===note)sharedAsk=null;if(ok)sharedReviewed.add(profile.id);note.remove();resolve(ok);};note.append(button(tr('Edit for everyone'),()=>done(true),'btn primary'),button(tr('Cancel'),()=>done(false)));sharedAsk={phone:p.id,profile:profile.id,note,done};host.append(note);note.scrollIntoView({block:'nearest'});});sharedPending.set(profile.id,pending);try{return await pending;}finally{sharedPending.delete(profile.id);}}
let stopLook,surfaceMonitorTimer;
function offer(p,message,source){const line=document.querySelector('.pro-offer');if(!line)return;line.replaceChildren(el('span',{textContent:message||tr('Get Pro in the phone app.')}));line.hidden=false;if(p.canOpenPro)line.append(button(tr('Open Pro on ')+p.name,safely(()=>action({action:'open-pro',playerId:p.id,...(source?{source}:{})}))));}
function dismissFirstMinute(p){
 if(p.firstMinuteDismissed)return;
 p.firstMinuteDismissed=true;
 document.querySelector('.play-offer')?.remove();
 action({action:'first-minute-dismiss',playerId:p.id}).catch(()=>{});
}
function syncFirstMinuteDismissal(p){
 if(!p.firstMinuteDismissed)return;
 document.querySelector('.play-offer')?.remove();
 const header=document.querySelector('.stage-head');
 if(header&&p.connected&&p.approved&&p.firstPressAt!=null&&!header.querySelector('.play-again'))
  header.insertBefore(button(tr('Play now'),safely(()=>action({action:'play-now-open',playerId:p.id})),'btn light small play-again'),header.lastChild);
}
// The lines around the picture (what to press, the offered race) change its size. Its tags follow at once.
const fitPicture=()=>stageMap?.fit?.();
function firstMinute(p,hero,strip,normal){
 hero.dataset.firstPress=String(p.firstPressAt??'');
 clearTimeout(firstMinuteTimer);
 if(!p.connected||!p.approved)return;
 const lcd=strip.querySelector('.lcdbar');lcd.setAttribute('role','status');lcd.setAttribute('aria-live','polite');lcd.textContent=normal;strip.classList.toggle('plain',p.firstPressAt!=null);
 if(p.firstPressAt==null){lcd.textContent=tr('PRESS ANY BUTTON ON YOUR PHONE');return;}
 const remaining=p.firstPressAt+2000-Date.now(),stamp=p.id+':'+p.firstPressAt;
 if(remaining>0){
  lcd.textContent=tr('IT WORKS. PLAYER {0} IS READY.',p.id.replace('p',''));strip.classList.remove('plain');
  if(!celebrated.has(stamp)){hero.classList.add('first-press');celebrated.add(stamp);}
  firstMinuteTimer=setTimeout(()=>{if(lcd.isConnected){lcd.textContent=normal;strip.classList.add('plain');}hero.classList.remove('first-press');fitPicture();},remaining);
 }
 // The offer sits under the phone's name, seen without scrolling, and hides nothing: every control stays usable.
 if(p.firstMinuteDismissed||p.inputProblem||document.querySelector('.play-offer'))return;
 const offer=el('div',{className:'play-offer'},el('div',{},el('h3',{textContent:tr('Take it for a spin.')}),el('p',{textContent:tr('A quick race. Just steer and boost.')})),el('div',{className:'play-offer-actions'},button(tr('Test with a race'),safely(()=>action({action:'play-now-open',playerId:p.id})),'btn primary play-open'),button(tr('Set up for my own games'),()=>dismissFirstMinute(p),'quiet-key setup-own')));
 // Beside the picture, so nothing on the page moves when it comes or goes.
 document.querySelector('.panel-home')?.prepend(offer);
}
// Remembered phones this computer could not save: what went wrong, until a write succeeds.
function showPairingsProblem(message){
 const box=$('pairings-problem');box.hidden=!message;document.body.classList.toggle('pairings-problem-on',!!message);
 $('pairings-problem-text').textContent=message?tr('Remembered phones are not saved. ')+message:'';
}
$('pairings-retry').onclick=()=>action({action:'save-pairings'}).then(()=>showPairingsProblem(null)).catch(()=>{});
function showGame(){
 $('play-now').hidden=!playNow;
 if(!playNow){gameView?.destroy();gameView=null;return;}
 $('stage-empty').hidden=true;$('stage-phone').hidden=true;
 keepAsking();teardown();stageKey='';
 emptyPreview?.();emptyPreview=null;
 gameView??=mountPlayNow($('play-now'),{close:safely(()=>action({action:'play-now-close'})),restart:safely(()=>action({action:'play-now-restart',playerId:rows.find(p=>p.connected&&p.approved)?.id}))});
 gameView.update(playNow);
}
function teardown(){stageMap?.destroy();stageView?.destroy?.();stageEditor?.destroy();stopLook?.();stageMap=stageView=stageEditor=stopLook=null;}
// The part of the page that scrolls: the page itself, or the whole stage when the rail sits under it.
const scroller=()=>{const page=document.querySelector('#stage-phone .page');return page&&getComputedStyle(page).overflowY!=='visible'?page:$('stage-phone');};
// Bring a section up under the picture (which stays in view) when it is not already in view.
function reveal(section){
 const page=scroller(),picture=document.querySelector('.page-picture');if(!section||!page||!picture)return;
 const view=page.getBoundingClientRect(),box=section.getBoundingClientRect(),under=Math.max(view.top,picture.getBoundingClientRect().bottom);
 if(box.top>=under-1&&box.bottom<=view.bottom+1)return;
 const top=box.top-view.top+page.scrollTop-picture.offsetHeight-10;
 page.scrollTo({top:Math.max(0,top),behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
}
function renderStage(){
 if(playNow){showGame();return;}showGame();
 const p=allPhones().find(q=>q.id===selected);$('stage-empty').hidden=!!p;$('stage-phone').hidden=!p;$('input-test').hidden=true;
 if(!p){keepAsking();teardown();stageKey='';emptyPreview??=mountLookPreview(document.querySelector('.empty-controller'),{finish:'classic',layout:'classic',interactive:false,effects:false,name:'PLAYER 1',route:tr('READY TO PLAY')});return;}
 emptyPreview?.();emptyPreview=null;
 if(p.studioProfileId&&!catalog().some(q=>q.id===p.studioProfileId&&q.mode===modeOf(p)))return;
 const mode=modeOf(p),profile=profileOf(p),lcdText=()=>modeName(mode).toUpperCase()+' · '+profileLabel(profile).toLocaleUpperCase(document.documentElement.lang);
 // The delay and the codes (which follow it: N4) update in place; they never rebuild the page.
 // The profiles say which phones use them and can be given to: another phone's coming, going or switching shows too.
 const others=allPhones().filter(q=>q.id!==p.id).map(q=>[q.id,q.name,tag(q),q.connected,q.approved,modeOf(q),profileOf(q)?.id]);
 const {pingMs,firstMinuteDismissed,firstPressAt,status:codes,connection:liveConnection,...steady}=p,key=JSON.stringify([steady,others,backend,studio,presets,decks]);if(key===stageKey){
  if($('stage-connection'))$('stage-connection').firstChild.textContent=subtitle(p);
  renderCodes(p);
  const hero=document.querySelector('.hero');
  if(hero&&hero.dataset.firstPress!==String(p.firstPressAt??''))firstMinute(p,hero,hero.querySelector('.hero-strip'),lcdText());
  stageOverdue=false;syncFirstMinuteDismissal(p);fitPicture();return;
 }
 // The phones (state) and the profiles they use (desktop-status) come as two frames of one revision.
 // A page drawn between them would show the profile as it was before the change for a moment, and
 // drop the keyboard's place in it. The profiles follow at once: the page waits for them, a quarter
 // of a second at most. The first page waits longer: only that frame says what this computer allows, and
 // until then three tabs would be off and ask for an access it may have had for long.
 const first=catalogRevision<0;
 if((stageKey||first)&&catalogRevision<roomRevision&&!stageOverdue){stageTimer??=setTimeout(()=>{stageTimer=null;stageOverdue=true;renderStage();},first?2000:250);return;}
 clearTimeout(stageTimer);stageTimer=null;stageOverdue=false;stageKey=key;
 const stage=$('stage-phone'),active=document.activeElement,focused=active?.dataset.focusKey,selection=typeof active?.selectionStart==='number'?[active.selectionStart,active.selectionEnd,active.selectionDirection]:null,written=active?.value;
 // The page keeps its place, and the line that is open, when a phone report or a save redraws it.
 const line=stage.dataset.phone===p.id&&stage.dataset.mode===mode?openLine():null;
 if(stage.dataset.phone)pageScroll.set(stage.dataset.phone,scroller()?.scrollTop||0);
 teardown();
 stage.style.setProperty('--mode',colorOf(p));document.querySelector('.studio').style.setProperty('--mode',colorOf(p));stage.dataset.mode=mode;stage.dataset.phone=p.id;stage.toggleAttribute('data-away',!p.connected);
 // 1. The phone's name line and Remove.
 const remove=button(p.remembered?tr('Forget'):tr('Remove'),safely(()=>action(p.remembered?{action:'forget',pairing:p.pairingId}:{action:'remove',playerId:p.id})),'btn light small danger');
 const header=el('header',{className:'stage-head'},el('div',{className:'stage-title'},el('h1',{textContent:p.name}),el('p',{id:'stage-connection'},p.connected&&p.approved?el('button',{type:'button',id:'phone-link-key',textContent:subtitle(p)}):el('span',{textContent:subtitle(p)}),el('span',{id:'stage-codes',className:'stage-codes'}))));
 if(p.connected&&p.approved&&p.firstMinuteDismissed&&p.firstPressAt!=null)header.append(button(tr('Play now'),safely(()=>action({action:'play-now-open',playerId:p.id})),'btn light small play-again'));
 if(p.remembered&&document.body.classList.contains('nobody-here'))header.append(button(tr('Connect your phone'),pairingPage,'btn light small connect-phone'));
 header.append(remove);
 // 2. Phone controls.
 const what=el('section',{className:'page-section page-what'},el('h2',{className:'page-label',textContent:tr('Phone controls')}),modeBar(p));
 // 3. The live picture, with a tag on every control. A phone that has left says so in the same line.
 const gone=p.inputProblem?.code==='disconnected',steps=accessFor===p.id&&mode==='gamepad'&&!backend.systemEnabled&&!backend.systemAvailable;
 const hero=el('section',{className:'hero'}),strip=el('div',{className:'hero-strip'},el('span',{className:'lcdbar',textContent:lcdText()}),el('span',{className:'hero-hint',textContent:gone?tr('Reconnect this phone, then try again.'):mode==='deck'?tr('Click a key to change it. Drag keys to move them.'):mode==='gamepad'?p.connected?tr('Press buttons on your phone to test them. Click one here to change what it does.'):tr('Click a button here to change what it does.'):tr('Use your phone to try the controls.')}));
 const art=el('div',{className:'hero-controller'});hero.append(strip,art);
 // The picture stays in view while the rest of the page scrolls under it.
 const picture=el('div',{className:'page-picture'},hero);
 // 4. Look, right under the picture.
 const lookRow=el('div',{className:'look-row'}),pro=el('div',{className:'pro-offer',hidden:true,role:'status'}),look=el('section',{className:'page-section page-look'},el('h2',{className:'page-label',textContent:tr('Look')}),lookRow,pro);look.setAttribute('aria-label',tr('Look'));
 // 5. The control editor.
 const inspect=el('div',{className:'inspector-content'}),editor=el('section',{className:'inspector page-editor',ariaLabel:tr('Selected control')},inspect);
 // Anything that stops this phone working (access to allow, a gamepad this computer cannot make,
 // a phone waiting to join) sits under its name, where it is seen without scrolling.
 const notices=el('div',{className:'stage-notices'});
 // 6. Settings, as picture tiles.
 const settingsHost=el('div',{className:'settings-fields'}),settings=el('section',{className:'page-section page-settings'},el('h2',{className:'page-label',textContent:tr('Settings')}),settingsHost);settings.setAttribute('aria-label',tr('Settings'));
 // 7. The right rail: Profiles and Give to.
 const off=mode==='gamepad'?padOff(p):null;
 // Profiles that switch by game: the loaded controller profile's games (rail), the chooser
 // under the picture, and the line under the phone's name while a game's profile is in use.
 const games=gamesNow(),current=()=>profileOf(allPhones().find(q=>q.id===p.id)||p,mode);
 const linkGame=body=>action(()=>({action:'studio-game-link',...identity(p),mode:'gamepad',id:current().id,...body})),unlinkGame=l=>action({action:'studio-game-unlink',...identity(p),mode:'gamepad',id:l.profile,link:l.id});
 const redraw=({reveal:show=false}={})=>{stageKey='';renderStage();if(show)requestAnimationFrame(()=>reveal(document.querySelector('.page-games')));};
 const gameTools=mode==='gamepad'?{card:()=>gameCard({p,profile,games,request,link:linkGame,unlink:unlinkGame,openPro:p.canOpenPro?()=>action({action:'open-pro',playerId:p.id}):null,profileName:padName,redraw}),icons:q=>{const own=games.links.filter(l=>l.profile===q.id);if(!own.length)return null;const row=el('span',{className:'cartridge-games'});row.setAttribute('aria-label',tr('Used for ')+own.map(l=>l.name).join(', '));for(const l of own.slice(0,4))row.append(gameIcon(request,l,16));if(own.length>4)row.append(el('small',{textContent:'+'+(own.length-4)}));return row;}}:null;
 const side=profileSide({p,mode,profile,profiles:profilesFor(mode).filter(q=>mode!=='gamepad'||!profile||q.id===profile.id||usesPad(q)===usesPad(profile)),phones:allPhones().map(q=>({...q,profileId:profileOf(q)?.id})),action,identity:identity(p),modeName:modeName(mode),tag,os:backend.os,padOff:off,currentProfile:current,offer:text=>offer(p,text),selectProfile:id=>selectProfile(p,mode,id),games:gameTools});
 if(p.approved===false)notices.append(el('div',{className:'row-note waiting'},el('b',{textContent:tr('{0} wants to join',p.name)}),button(tr('Review phone'),()=>joinPrompt.open(p.id))));
 if(p.remembered)notices.append(el('span',{textContent:tr('These choices will be here when {0} returns.',p.name)}));else if(!gone)notices.append(...permissionGuide(steps?{...p,inputProblem:{code:'accessibility'}}:p,backend,{el,action:body=>action(body).catch(()=>{}),request,fix:off?.fix,help:off?helpButton(off.help):null}));
 if(steps)notices.querySelector('.permission-actions')?.append(button(tr('Later'),()=>{accessFor='';stageKey='';renderStage();},'btn light small'));
 if(mode==='gamepad'&&!p.remembered){const now=gameNow({p,games,request,profileName:padName,useOwn:()=>selectProfile(p,'gamepad',p.ownProfileId)});if(now)notices.append(now);}
 const chooser=mode==='gamepad'&&p.pro===true&&chooserOpen(p.id)?gameChooser({p,profile,games,request,link:linkGame,unlink:unlinkGame,profileName:padName,redraw}):null;
 // A deck's keys come first under its picture; its finish follows.
 const inputRow=mode==='gamepad'?inputModeRow(p,profile,edit=>save(edit)):null;
 // Beside the picture: what games get and the profile, or, once a button is clicked, that button.
 const users=side.querySelector('.give-profile'),profileBox=profile?pick({title:mode==='deck'?tr('Deck'):tr('Profile'),value:profileLabel(profile),note:mode==='gamepad'?tr('What every button does'):'',content:[...side.children],id:'profile',className:'profile-pick'}):null;
 // Another profile chosen: done, the list folds away. Its name, file and Give to stay open to work with.
 profileBox?.addEventListener('click',e=>{if(e.target.closest('.cartridge-load'))profileBox.open=false;});
 const card=profileBox?.querySelector('.game-follow')||null,own=games.links.filter(l=>l.profile===profile?.id).map(l=>l.name);
 const gamesBox=card?pick({title:tr('Use it for these games'),value:own.length?own.join(', '):tr('No games yet'),content:[card],id:'games',className:'games-pick'}):null;
 const choices=el('div',{className:'panel-choices'}),deckPage=mode==='deck'?el('div',{className:'panel-page deck-editor inspector'}):null,home=el('div',{className:'panel-home'},inputRow,profileBox,deckPage,choices,gamesBox);
 const deckKey=mode==='deck'?el('div',{className:'deck-editor inspector'}):null,lookPick=mode==='deck'?pick({title:tr('Look'),value:lookName(p),content:[look],id:'look',className:'look-pick'}):null;
 const panel=el('aside',{className:'panel'},home,el('div',{className:'panel-control'},mode==='deck'?deckKey:editor));
 // A panel too full for its height first gives up second lines and some air (tight). If it still goes on
 // below its edge it fades there, so a line cut in half never looks like the last one.
 const more=()=>panel.classList.toggle('more',panel.scrollHeight-panel.clientHeight-panel.scrollTop>4),fitPanel=()=>{panel.classList.remove('tight','tighter');for(const step of ['tight','tighter'])if(panel.scrollHeight>panel.clientHeight+1)panel.classList.add(step);more();},sized=new ResizeObserver(()=>requestAnimationFrame(fitPanel));panel.addEventListener('scroll',more,{passive:true});for(const e of [panel,...panel.children])sized.observe(e);
 panel.setAttribute('aria-label',tr('Profile and buttons'));
 const bench=el('div',{className:'bench'},picture,panel);
 // A deck needs the room under its picture for its keys: its look, sound and feel are lines of the panel.
 const page=el('div',{className:'page'+(mode==='deck'?' page-deck':'')},header,notices,what,bench,chooser,...(mode==='deck'?[editor]:p.remembered?[settings]:[look,settings]));
 stage.replaceChildren(page);
 pageRest.disconnect();if(mode==='gamepad'&&!p.remembered)pageRest.observe(bench);
 keepAsking(p,profile,editor);
 renderCodes(p);
 if(!profile)return;
 let savedId=profile.id;
 const save=(edit,before)=>enqueueEdit(async()=>{
  let latest=catalog().find(q=>q.id===savedId&&q.mode===mode);if(!latest)throw Error(tr('This profile was removed. Choose another profile.'));
  if(!await beforeEdit(latest,p))return;
  latest=catalog().find(q=>q.id===savedId&&q.mode===mode);if(!latest)throw Error(tr('This profile was removed. Choose another profile.'));
  let data=structuredClone(['gamepad','deck'].includes(mode)?latest:latest.config);
  if(typeof edit==='function')edit(data);else data=before?applyChanges(before,edit,data):{...data,...edit};
  if(mode==='gamepad'||mode==='deck'){delete data.mode;delete data.builtin;}
  const result=await sendAction({action:'studio-edit',...identity(p),mode,id:savedId,
   // The first change to a built-in profile makes the owner's own copy: its name is in the language of the app.
   ...(latest.builtin?{name:tr('My {0}',profileLabel(latest)).slice(0,mode==='deck'?24:40).trim()}:{}),...(mode==='gamepad'?{preset:data}:mode==='deck'?{deck:data}:{config:data})});savedId=result.id;return result;
 });
 const upload=async(url,file)=>{const r=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+owner,'Content-Type':file.type||'application/octet-stream','X-Filename':file.name.replace(/[^\x20-\x7e]|[\\/]/g,'_')},body:file});if(!r.ok)throw Error(tr('The file could not be added.'));return r.json();};
 // Selecting a control lights it on the picture and opens its editor under the picture.
 const selectControl=(i,show=true)=>{
  chosenControl.set(p.id,i);stageMap?.select?.(i);panel.classList.toggle('editing',i>=0);mountEditor();
  if(i>=0&&p.approved&&!p.remembered)dismissFirstMinute(p);
  if(show&&i>=0)panel.scrollTop=0;
 };
 function mountEditor(){
  stageEditor?.destroy();stageEditor=null;
  if(mode==='deck')editor.addEventListener('deck-reveal',e=>reveal(e.detail||editor));
  if(mode==='gamepad')stageEditor=createControlEditor({host:inspect,phone:p,profile,backend,selected:chosenControl.get(p.id)??-1,select:selectControl,save,fix:off?.fix});
 }
 const mount=(overrides={})=>{
  stageMap?.destroy();stageView?.destroy?.();stageMap=stageView=null;art.replaceChildren();
  if(mode==='gamepad')stageMap=createControllerHero({host:art,phone:p,profile,backend,selected:chosenControl.get(p.id)??-1,onSelect:i=>selectControl(i),overrides});
  else if(mode==='deck')stageMap=createDeckStudio({host:art,inspector:inspect,pageHost:deckPage,keyHost:deckKey,onKey:on=>panel.classList.toggle('editing',on),phone:p,deck:decks.find(q=>q.id===profile.id),save,os:backend.os,openPro:p.canOpenPro?()=>action({action:'open-pro',playerId:p.id}):null,turnPage:pageId=>p.remembered?Promise.resolve():action(()=>({action:'studio-page',...identity(p),mode:'deck',id:savedId,pageId})),request,upload,offer:text=>offer(p,text),beforeEdit:()=>beforeEdit(profile,p),animation:overrides.effects??(settingOf(p,'effects')?.value!=='off'),mixLook:overrides.look||(p.settings?.some(r=>r.id==='look-body')?lookFromRows(p.settings):null),finish:overrides.finish||settingOf(p,'finish')?.value||'classic',colour:overrides.colour||settingOf(p,'controller-color')?.value,lcdColour:overrides.lcdColour||settingOf(p,'lcd-color')?.value});
  else {
   const surfaceHost=el('div',{className:'surface-hero',inert:true});surfaceHost.setAttribute('aria-hidden','true');art.append(surfaceHost);
   import('../sdk/web/surface.mjs').then(async({createSurfaceView})=>{const [m,{PAD_THEMES}]=await Promise.all([import('./deck-surface.mjs'),import('../sdk/web/gamepad-paint.mjs')]);if(!surfaceHost.isConnected)return;const skin=overrides.finish||settingOf(p,'finish')?.value||'classic',previous=PAD_THEMES[skin];PAD_THEMES[skin]=previewTheme(skin,overrides.colour||settingOf(p,'controller-color')?.value,overrides.lcdColour||settingOf(p,'lcd-color')?.value);stageView=createSurfaceView({element:surfaceHost,skin,animation:!!(overrides.look||p.settings?.some(r=>r.id==='look-body'))&&(overrides.effects??(settingOf(p,'effects')?.value!=='off')),theme:overrides.look?mixTheme(overrides.look):p.settings?.some(r=>r.id==='look-body')?mixTheme(lookFromRows(p.settings)):null,insets:()=>({left:0,right:0,bottom:0}),onEvent(){}});if(previous)PAD_THEMES[skin]=previous;else delete PAD_THEMES[skin];stageView.show(saidSurface(mode==='trackpad'?m.trackpadSurface({quick:true}):m.keyboardSurface({quick:true,live:true,language:profile.config.language})));});
  }
 };
 // A deck says by itself whether a key is open (onKey).
 // A button's page shows before it is drawn: the pictures in it need a size to put their targets on.
 mount();if(mode!=='deck')panel.classList.toggle('editing',mode==='gamepad'&&(chosenControl.get(p.id)??-1)>=0);mountEditor();panel.classList.toggle('settings-here',mode==='trackpad'||mode==='keyboard');
 if(mode==='trackpad'||mode==='keyboard'){
  inspect.replaceChildren(el('div',{className:'inspect-title'},el('div',{},el('h3',{textContent:mode==='trackpad'?tr('Pointer speed'):tr('Keyboard language')}),el('p',{textContent:mode==='trackpad'?tr('Uses this computer’s tracking curve and scroll direction.'):tr('Each key types on this computer as you press it.')}))));
  if(mode==='trackpad'){const speed=el('input',{type:'range',min:.25,max:3,step:.25,value:profile.config.speed,ariaLabel:tr('Pointer speed')}),out=el('output',{textContent:profile.config.speed+'×'});speed.oninput=()=>out.textContent=speed.value+'×';speed.onchange=safely(()=>save({speed:Number(speed.value)}));inspect.append(speed,out);}
  else inspect.append(keyboardPicker(profile.config.language,save,p.legacyKeyboards));
 }
 // The Look row and the phone's own settings; the profile's settings join them for a controller.
 // A built-in Layout chosen for a phone whose profile builds its own controller replaces the parts.
 const studioLook=createLookStudio({phone:p,side:lookRow,pro,preview:mount,set:(id,value)=>action({action:'phone-settings',playerId:p.id,set:typeof id==='object'?id:{[id]:value}}),offer:(text,source)=>offer(p,text,source),
  onChoose:id=>{if(id==='layout'&&mode==='gamepad'&&profile?.parts)save(c=>{delete c.parts;delete c.extras;}).catch(()=>{});}});
 const settingStops=[];stopLook=()=>{studioLook.stop();for(const stop of settingStops)stop?.();};
 const noLooks=p.settings?.length?'':el('p',{className:'settings-note',textContent:!p.connected?tr('Its finish can be chosen when this phone is here.'):p.inApp?tr('Waiting for permission'):tr('Open the Controller+ app on this phone to choose its finish from here.')});
 if(noLooks&&mode==='deck')lookRow.append(noLooks);
 pageSettings({host:settingsHost,phone:p,look:studioLook.fields,profile:mode==='gamepad'?profile:null,controller:mode==='gamepad',save,backend,stops:settingStops,preview:mount,setPhone:(id,value)=>action({action:'phone-settings',playerId:p.id,set:{[id]:value}})});
 for(const f of settingsHost.querySelectorAll('.inspector-field'))compactField(f);
 // The controller's own choices sit beside its picture; sound and feel are one row under it.
 choices.append(...settingsHost.querySelector('.settings-structure').childNodes);
 // A controller built from parts fills the panel: its games line takes the place beside the last choice.
 if(gamesBox&&choices.querySelector('.parts-field')&&[...choices.children].filter(f=>!f.hidden&&f.matches('.inspector-field')).length%2)choices.append(gamesBox);
 const feel=settingsHost.querySelector('.settings-feel');
 if(mode==='deck'){choices.append(...feel?.querySelectorAll('.inspector-field')||[]);if(!p.remembered)choices.before(lookPick);}
 else if(!feel?.childElementCount)settings.remove();
 else feel.prepend(el('div',{className:'card-head'},el('h2',{className:'card-title',textContent:tr('Sound and feel')}),settingsHost.querySelector(':scope>.settings-note')||''));
 if(mode!=='deck')lookRow.before(el('div',{className:'card-head'},el('h2',{className:'card-title'},el('span',{textContent:tr('Look')}),helpButton('finish')),noLooks));
 const ready=lookRow.querySelector('.shelf-chip[data-shelf=free]');if(ready)ready.textContent=tr('Ready-made');
 const toChosen=()=>{const on=lookRow.querySelector('.finish-tile.on'),row=lookRow.querySelector('.finish-gallery');if(!on||!row)return;if(lookPick)on.scrollIntoView({block:'center'});else row.scrollLeft=Math.max(0,on.offsetLeft-row.offsetLeft-140);};
 lookPick?lookPick.addEventListener('toggle',()=>{if(lookPick.open)toChosen();}):requestAnimationFrame(toChosen);
 art.addEventListener('click',e=>{if(e.target.closest('.deck-hit')&&p.approved&&!p.remembered)dismissFirstMinute(p);},{capture:true});
 firstMinute(p,hero,strip,lcdText());
 // A switch to a game's profile, or back, shows on the LCD over the picture for a moment.
 const flash=gameFlash.get(p.id);
 if(flash&&flash.until>Date.now()&&p.firstPressAt!=null&&Date.now()-p.firstPressAt>2000){const lcd=strip.querySelector('.lcdbar');lcd.textContent=flash.text;lcd.classList.add('game-flash');setTimeout(()=>{if(lcd.isConnected){lcd.textContent=lcdText();lcd.classList.remove('game-flash');}},flash.until-Date.now());}
 reopen(stage,line);
 fitPicture();splitLongWords();fitPanel();
 // The page keeps its place, except when a problem has just appeared: the page goes up to it,
 // because it says why this phone stopped working and what to do.
 const problem=notices.childElementCount?p.inputProblem?.code||'notice':'',top=pageScroll.get(p.id);
 if(problem&&problem!==shownProblem.get(p.id))scroller().scrollTop=0;else if(top)scroller().scrollTop=top;
 shownProblem.set(p.id,problem);
 if(focused){const next=[...stage.querySelectorAll('[data-focus-key]')].find(n=>n.dataset.focusKey===focused);next?.focus({preventScroll:true});if(next&&selection&&typeof next.setSelectionRange==='function')next.setSelectionRange(...(next.value===written?selection:[next.value.length,next.value.length]));}
}
// A phone's codes at the end of its connection line, as chips that never add a line (the page
// must not move when a code comes or goes). Each names its words; a click opens Connection details.
function renderCodes(p){const host=$('stage-codes');if(!host)return;const codes=(p.status||[]).filter(c=>c.code!=='J1');const key=JSON.stringify(codes);if(host.dataset.key===key)return;host.dataset.key=key;
 host.replaceChildren(...codes.map(c=>{const b=el('button',{type:'button',className:'code-chip code-key '+c.level,textContent:c.code,title:c.text+' '+(c.action||'')});b.dataset.openDetails='';b.setAttribute('aria-label',c.code+': '+c.text+tr(' Open connection details.'));return b;}));}
// Share usage data: the Settings switch, and on the first launch a notice in the rail with the
// same switch. Nothing is sent before one of them has been on screen (usage.mjs).
function renderUsage(){
 for(const id of ['usage-data','usage-notice-switch']){const sw=$(id);const on=usage.available&&usage.enabled;sw.classList.toggle('on',on);sw.setAttribute('aria-checked',String(on));sw.disabled=!usage.available;}
 $('usage-note').textContent=!usage.available?tr('This copy of Controller+ sends no usage data.'):usage.error||(usage.enabled?tr('Counts which features are used, how many profiles are made, which codes appear and how well the app runs, so we can fix what fails. Never names, pairing data or what you type, and never what your buttons do.'):tr('Off. Nothing about how you use Controller+ is sent.'));
 $('usage-id').textContent=usage.available&&usage.install?tr('Install ID for data requests: ')+usage.install:'';
 const notice=$('usage-notice'),show=usage.available&&!usage.error&&(!usage.shown||!notice.hidden)&&!usageNoticeDone;notice.hidden=!show;
 if(show&&!usage.shown)requestAnimationFrame(()=>{if(!notice.hidden&&notice.checkVisibility?.()!==false)seenUsage();});
}
let seenSent=false;
function seenUsage(){if(seenSent||usage.shown||!usage.available)return;seenSent=true;request('/api/action',{action:'usage-seen'}).then(r=>r.json()).then(d=>{if(d.usage){usage={...usage,...d.usage};renderUsage();}}).catch(()=>{seenSent=false;});}
function toggleUsage(){if(!usage.available)return;usageNoticeDone=true;$('usage-notice').hidden=true;action({action:'usage-data',enabled:!(usage.enabled)}).then(d=>{if(d?.usage){usage=d.usage;renderUsage();}}).catch(()=>{});}
function renderSettings(){const picker=$('default-profile'),options=profilesFor('gamepad');picker.replaceChildren(...options.map(p=>new Option(profileLabel(p),p.id)));picker.value=options.some(q=>q.id===studio.defaults.id)?studio.defaults.id:options[0]?.id;}
const phoneLink = mountPhoneLink({request});
let flashTimer;
// Which page is open. With a phone here, a phone's page; with nobody here, the page to connect one, and
// its large code, is the main thing. A phone that is not here can still be opened from the list. The
// phone that was here last keeps its page for a moment, and for as long as this window is being used,
// so a phone whose screen went dark takes nothing out of its owner's hands.
const STAYS=8000,IN_USE=15000,keyOf=p=>p?.pairingId||p?.id||'';
let openedAway='',lastHere='',leftAt=0,usedAt=0,pageTimer=null;
for(const type of ['pointerdown','keydown'])document.addEventListener(type,()=>{usedAt=Date.now();},{capture:true,passive:true});
function openPage(phones){
 clearTimeout(pageTimer);pageTimer=null;
 const here=phones.filter(p=>p.connected),byKey=key=>key&&phones.find(p=>keyOf(p)===key);
 if(here.length){
  // The first phone to arrive opens its page, unless the owner is working on another one's just now.
  const arrived=!lastHere||leftAt,busy=openedAway&&!here.some(p=>keyOf(p)===openedAway)&&Date.now()-usedAt<IN_USE;
  const open=phones.find(p=>p.id===selected);
  if(!open||arrived&&!open.connected&&!busy)selected=(byKey(openedAway)?.connected?byKey(openedAway):here[0]).id;
  leftAt=0;const now=phones.find(p=>p.id===selected);lastHere=keyOf(now.connected?now:here[0]);if(now.connected)openedAway='';
  return;
 }
 if(!leftAt)leftAt=Date.now();
 const opened=byKey(openedAway),left=byKey(lastHere),wait=Math.max(leftAt+STAYS,usedAt+IN_USE)-Date.now();
 if(opened)selected=opened.id;
 else if(left&&wait>0){selected=left.id;pageTimer=setTimeout(render,wait);}
 else {openedAway='';lastHere='';selected='';}
}
const pairingPage=()=>{openedAway='';lastHere='';selected='';stageKey='';render();$('qr-open').focus({preventScroll:true});};
function render(){noteGameSwitches();if([...gameFlash.values()].some(f=>f.until>Date.now())){clearTimeout(flashTimer);flashTimer=setTimeout(renderPhones,3100);}const phones=allPhones();openPage(phones);if(!phones.find(p=>p.id===selected)?.connected)clearMonitor();
 const page=document.body.classList;page.toggle('first-open',!selected&&!playNow);page.toggle('nobody-here',!phones.some(p=>p.connected)&&!playNow);page.toggle('knows-phones',phones.length>0);renderPhones();status();renderStage();phoneLink.sync(!playNow && phones.find(p=>p.id===selected),backend.os);renderSettings();largeCode.update(rows);joinPrompt.update(rows);}
const joinPrompt=createJoinPrompt({request,picture:phonePicture,select:selectPhone});
// Clicking the join code shows it large; a phone arriving closes it before its request opens.
// showCode() records how many squares the code is across (data-squares) for its sharp size.
const largeCode=mountLargeCode({count:()=>track('feature_use',{area:'phones',action:'qr-enlarge'})});
async function api(method,url,body){return(await request(url,body,method)).json();}
$('rotate').onclick=safely(()=>action({action:'rotate'}));$('ask-new').onclick=safely(()=>action({action:'ask-new-phones',enabled:$('ask-new').getAttribute('aria-checked')!=='true'}));$('settings-open').onclick=()=>{$('settings-dialog').showModal();seenUsage();};
$('usage-data').onclick=toggleUsage;$('usage-notice-switch').onclick=toggleUsage;$('usage-notice-ok').onclick=()=>{usageNoticeDone=true;renderUsage();};$('usage-notice-more').onclick=()=>{$('settings-dialog').showModal();seenUsage();requestAnimationFrame(()=>document.querySelector('#usage-data + .help')?.click());};$('settings-close').onclick=()=>$('settings-dialog').close();$('install-driver').onclick=safely(()=>action({action:'install-xbox-driver'}));
$('default-profile').onchange=safely(()=>action({action:'studio-default',mode:'gamepad',id:$('default-profile').value}));
$('away').onclick=()=>{away=!away&&!!awayLink;if(away)track('feature_use',{area:'phones',action:'away-code'});showCode();};
$('phone-link').addEventListener('click',()=>track('feature_use',{area:'phones',action:'try-without-phone'}));
// Under the QR: the code phones can type, only once controller.plus keeps it (the same code under both QR
// codes, and in the large view, which mirrors this LCD); SCAN THE QR while controller.plus cannot keep it,
// since a phone could never find it. Without the typed-code service: the room code, as before.
async function showCode(){$('room-code').textContent=joinCode?joinCode.code||tr('SCAN THE QR'):away?tr('ANYWHERE'):room;
 // Typing the code is the way in for a phone whose camera cannot scan: said only while there is a code to type.
 $('code-hint').hidden=!joinCode?.code;$('reach-line').textContent=away?tr('This code works from any network.'):tr('Your phone needs to be on the same Wi-Fi as this computer.');
 $('away').textContent=away?tr('Show the Wi-Fi code'):tr('Phone on another network?');
 const key=JSON.stringify([away,away?awayLink:localLink,joinCode?.registered?joinCode.code:null]);if(key===qrKey)return;qrKey=key;try{const svg=await(await request('/api/qr'+(away?'?away=1':''))).text();if(qrKey!==key)return;const blob=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));$('qr').dataset.squares=svg.match(/viewBox="0 0 (\d+) /)?.[1]||'';$('qr').src=blob;if(qrBlob)URL.revokeObjectURL(qrBlob);qrBlob=blob;}catch(e){$('error').textContent=e.message;}}
// hello@controller.plus works before the studio connects, so it is wired first.
mountContact();
watchLongWords();
for(const label of ['A','B','X','Y','L','R','L2','R2','SEL','START','L3','R3','↑','↓','←','→'])$('buttons').append(el('span',{textContent:label}));
if(!owner||!room)$('error').textContent=tr('Open this page from the Controller+ desktop app.');
else {const stop=mountUpdates({request});window.addEventListener('pagehide',stop,{once:true});const support=mountConnectionDetails({request,count:action=>track('feature_use',{area:'support',action})});window.addEventListener('pagehide',()=>support.stop(),{once:true});const session=new Session({endpoint:location.origin.replace(/^http/,'ws')+'/ws',room,token:owner,role:'host'});
 session.on('state',f=>{if(!acceptRoom(f.room))return;playNow=f.playNow||null;render();});
 session.on('play-now',f=>{playNow=f.game;if(!gameView)renderStage();else gameView.update(playNow);});
 session.on('desktop-status',f=>{backend=f.backend;accept(f);remembered=f.phones||[];showPairingsProblem(f.pairingsProblem);if(f.usage){usage=f.usage;renderUsage();}computerCodes=f.codes||[];const ask=$('ask-new');ask.classList.toggle('on',f.askNewPhones);ask.setAttribute('aria-checked',String(f.askNewPhones));localLink=f.joinURL;joinCode=f.joinCode||null;awayLink=f.remote?.state==='ready'?f.remote.joinURL:null;$('away-wrap').hidden=!awayLink;$('phone-link').href=f.joinURL;$('reach').textContent=awayLink?tr('Phones can connect from other networks.'):tr('Phones on this Wi-Fi can connect.');showCode();render();});
 session.on('input-monitor',f=>{if(f.player!==selected)return;stageMap?.monitor(f);moveSticks(f.axes);$('left-dot').style.transform='translate('+f.axes[0]*15+'px,'+f.axes[1]*15+'px)';$('right-dot').style.transform='translate('+f.axes[2]*15+'px,'+f.axes[3]*15+'px)';[...$('buttons').children].forEach((b,i)=>b.classList.toggle('on',f.buttons[i]>.5));});
 session.on('surface-monitor',f=>{if(f.player!==selected)return;stageMap?.monitor(f);if(stageView){
   const host=document.querySelector('.surface-hero'),matches={Backspace:'backspace',Enter:'enter',Tab:'tab',Escape:'esc',ArrowLeft:'arrow-left',ArrowRight:'arrow-right',ArrowUp:'arrow-up',ArrowDown:'arrow-down'},key=matches[f.key]||f.key,target=stageView.targets().find(t=>t.id===key||t.label?.toLowerCase()===key?.toLowerCase())||stageView.targets().find(t=>t.kind==='trackpad');
   if(host&&target){host.querySelector('.surface-live')?.remove();const box=host.getBoundingClientRect(),r=target.artwork||target.rect,light=el('span',{className:'surface-live'});Object.assign(light.style,{left:r[0]-box.left+'px',top:r[1]-box.top+'px',width:r[2]+'px',height:r[3]+'px'});host.append(light);clearTimeout(surfaceMonitorTimer);surfaceMonitorTimer=setTimeout(()=>light.remove(),180);}
  }const canvas=$('surface-test'),ctx=canvas.getContext('2d');ctx.clearRect(0,0,190,50);ctx.fillStyle='#c7e39b';ctx.font='14px system-ui';ctx.fillText(f.label,8,29);});
 session.on('error',f=>$('error').textContent=f.message);session.on('disconnected',()=>$('error').textContent=tr('Reconnecting…'));session.on('welcome',()=>{$('error').textContent='';});session.connect().catch(e=>$('error').textContent=e.message);
}
