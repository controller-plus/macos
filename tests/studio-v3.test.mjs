import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,until,pause} from './support/desktop-review-fixture.mjs';
import {starterDecks,createDeckStore} from '../runtime/decks.mjs';
import {gamepadOutput,padConfig} from '../runtime/web/profile-model.mjs';
import {PRO_ACTIONS} from '../runtime/web/pro-model.mjs';
const headers=c=>({Authorization:'Bearer '+c.app.ownerToken});
const status=async c=>(await(await fetch(c.base+'/api/status',{headers:headers(c)})).json());
const report=async(p,pro,keys)=>{p.frame({type:'status',pro,...(keys?{settingsKeys:keys}:{})});await pause(20);};
const settings=[{id:'finish',title:'Finish',value:'classic',options:[['classic','Classic'],['neon','Neon']]},{id:'lcd-color',title:'LCD colour',type:'color',value:'#b9c98a'}];
// The keys of a deck page: the one block of screens, wherever it stands in the layout.
const keysOf = surface => { const find = n => n.shape === 'screen' ? n : (n.children || []).map(find).find(Boolean); return find(surface.root); };
test('starter decks follow a frontmost Mac app, return afterward and persist one-click opt out',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone();await c.api({action:'studio-select',playerId:p.id,mode:'deck',id:'media'});
 const view=()=>c.app.view(p.seat()).surface.id;
 for(const id of ['com.google.Chrome','com.apple.Safari','org.mozilla.firefox','com.microsoft.edgemac']){
  c.app.helperMessage({type:'front-app',id,name:'Browser'});assert.equal(view(),'deck/browser/main');
  c.app.helperMessage({type:'front-app',id:'com.example.Editor',name:'Editor'});assert.equal(view(),'deck/media/main');
 }
 c.app.helperMessage({type:'front-app',id:'us.zoom.xos',name:'zoom.us'});assert.equal(view(),'deck/meetings/main');
 assert.equal((await c.api({action:'studio-follow',playerId:p.id,mode:'deck',id:'meetings',enabled:false})).status,200);assert.equal(view(),'deck/media/main');
 c.app.helperMessage({type:'front-app',id:'com.example.Editor',name:'Editor'});c.app.helperMessage({type:'front-app',id:'us.zoom.xos',name:'zoom.us'});assert.equal(view(),'deck/media/main');
 const decks=(await status(c)).decks;assert.equal(decks.find(d=>d.id==='meetings').autoFollow,false);
 const store=createDeckStore({initial:{version:1,decks,choices:{}},platform:'darwin'});assert.equal(store.get('meetings').autoFollow,false);
 assert.equal(p.seat().systemAllowed,false);assert.equal(p.seat().presetMouseAllowed,false);
});
test('Pro status belongs to each authenticated direct phone; previews cannot apply a paid look to a free phone',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone(),q=await c.phone();for(const x of [p,q])x.frame({type:'settings',settings});await report(p,false,['finish','lcd-color']);await report(q,true,['finish','lcd-color']);
 assert.equal((await c.api({action:'phone-settings',playerId:p.id,set:{finish:'neon'}})).status,403);
 assert.equal((await c.api({action:'phone-settings',playerId:p.id,set:{finish:'classic'}})).status,200);
 assert.equal((await c.api({action:'phone-settings',playerId:q.id,set:{finish:'neon','lcd-color':'#ff0000'}})).status,200);
 assert.equal((await c.api({action:'phone-settings',playerId:p.id,set:{'lcd-color':'#ff0000'}})).status,403);
 assert.equal((await c.api({action:'open-pro',playerId:p.id})).status,200);await until(()=>p.frames.some(f=>f.type==='open-pro'));
 const state=await status(c);assert.equal(state.room.players.find(x=>x.id===p.id).pro,false);assert.equal(state.room.players.find(x=>x.id===q.id).pro,true);
 const browser=await c.phone({platform:'browser'});await report(browser,true);assert.equal((await status(c)).room.players.find(x=>x.id===browser.id).pro,null);
 const waiting=await c.phone({secure:false});await report(waiting,true);assert.equal((await status(c)).room.players.find(x=>x.id===waiting.id).pro,null);
 assert.equal((await c.api({action:'open-pro',playerId:waiting.id})).status,409);
});
test('free starter decks and one own deck; Pro unlocks new action kinds, pages and extra decks without breaking existing actions',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone();await report(p,false);
 const copy=await c.api({action:'studio-copy',playerId:p.id,mode:'deck',id:'browser',name:'My browser'});assert.equal(copy.status,200);
 assert.equal((await c.api({action:'studio-copy',playerId:p.id,mode:'deck',id:'media',name:'Second deck'})).status,400);
 let d=(await status(c)).decks.find(d=>d.id===copy.id);d.pages.push({id:'more',name:'More',keys:[]});assert.equal((await c.api({action:'studio-edit',playerId:p.id,mode:'deck',id:d.id,deck:d})).status,400);d.pages.pop();
 assert.deepEqual([...PRO_ACTIONS],['obs','streamerbot','light','sound','counter','timer','multi']);
 d.pages[0].keys[0].action={type:'timer',id:'break',op:'start',seconds:60};assert.equal((await c.api({action:'studio-edit',playerId:p.id,mode:'deck',id:d.id,deck:d})).status,400);
 await report(p,true);assert.equal((await c.api({action:'studio-edit',playerId:p.id,mode:'deck',id:d.id,deck:d})).status,200);
 await report(p,false);d.pages[0].keys[0].label='Break';assert.equal((await c.api({action:'studio-edit',playerId:p.id,mode:'deck',id:d.id,deck:d})).status,200,'existing Pro actions remain editable and executable');
 p.event('deck-key',{page:'main',key:d.pages[0].keys[0].id});await until(()=>c.app.seats.get(p.id).actionCount===0);assert(!p.frames.some(f=>f.type==='error'&&f.code==='pro_required'));
});
test('Mac starters use concrete shortcuts, Zoom has no leave key, and trigger curves preserve endpoints',()=>{
 const decks=starterDecks('darwin'),browser=decks.find(d=>d.id==='browser');assert.deepEqual(browser.pages[0].keys.map(k=>k.id),['back','forward','new','close','reopen','find']);
 assert.deepEqual(decks.find(d=>d.id==='meetings').pages[0].keys.map(k=>k.id),['mic','camera']);
 const input={axes:[0,0,0,0],buttons:[0,0,0,0,0,0,.5,1,...Array(8).fill(0)]},c=padConfig();c.triggerFeel='soft';const soft=gamepadOutput(c,input);c.triggerFeel='firm';const firm=gamepadOutput(c,input);assert(soft.buttons[6]>.5&&firm.buttons[6]<.5);assert.equal(soft.buttons[7],1);assert.equal(firm.buttons[7],1);
});

test('editing a saved key profile releases mapped output without discarding that phone’s keyboard queue',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone({features:['surface-keyboard-live']}),q=await c.phone();
 const copied=await c.api({action:'studio-copy',playerId:p.id,mode:'keys',id:'arrows',name:'Shared keys'});assert.equal(copied.status,200);
 await c.api({action:'controller',playerId:p.id,kind:'keyboard'});p.event('keyboard-input',{deleteBefore:0,text:'first'});await until(()=>c.events.some(e=>e.action==='edit'&&e.text==='first'));const first=c.events.find(e=>e.action==='edit'&&e.text==='first');
 p.event('keyboard-input',{deleteBefore:0,text:'second'});q.input([0]);await until(()=>c.events.some(e=>e.key==='Space'&&e.down));
 const preset=structuredClone(copied.presets.presets.find(x=>x.id===copied.id));preset.buttons[0]={type:'key',code:'Backspace'};const mark=c.events.length;
 assert.equal((await c.api({action:'studio-edit',playerId:p.id,mode:'keys',id:copied.id,preset})).status,200);
 assert(!c.events.slice(mark).some(e=>e.action==='release'||e.key==='Space'&&!e.down));
 c.app.helperMessage({type:'typing-ack',typingId:first.typingId});await until(()=>c.events.some(e=>e.action==='edit'&&e.text==='second'));
});

test('a copied deck resets to its own starter and retains that base when copied again',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone();p.frame({type:'status',pro:true});await pause(20);
 let r=await c.api({action:'studio-copy',playerId:p.id,mode:'deck',id:'browser',name:'My browser'});assert.equal(r.status,200);
 const d=(await status(c)).decks.find(d=>d.id===r.id);assert.equal(d.base,'browser');d.pages[0].keys.pop();assert.equal((await c.api({action:'studio-edit',playerId:p.id,mode:'deck',id:d.id,deck:d})).status,200);
 r=await c.api({action:'studio-copy',playerId:p.id,mode:'deck',id:d.id,name:'Other browser'});assert.equal(r.status,200);assert.equal((await c.api({action:'studio-reset',playerId:p.id,mode:'deck',id:r.id})).status,200);
 const reset=(await status(c)).decks.find(d=>d.id===r.id);assert.equal(reset.base,'browser');assert.deepEqual(reset.pages[0].keys.map(k=>k.id),['back','forward','new','close','reopen','find']);
});

test('giving a new Pro action to another phone does not transfer its author’s unlock',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone({remember:'pro-author'}),q=await c.phone({remember:'free-recipient'});await report(p,true);await report(q,false);
 const copied=await c.api({action:'studio-copy',playerId:p.id,mode:'deck',id:'browser',name:'Studio'}),d=(await status(c)).decks.find(d=>d.id===copied.id);d.pages[0].keys[0].action={type:'counter',id:'count',op:'add',step:1};assert.equal((await c.api({action:'studio-edit',playerId:p.id,mode:'deck',id:d.id,deck:d})).status,200);
 assert.equal((await c.api({action:'studio-give',playerId:p.id,mode:'deck',id:d.id,to:q.id})).status,200);q.event('deck-key',{page:'main',key:'back'});await until(()=>q.frames.some(f=>f.type==='error'&&f.code==='pro_required'));
 const cell=keysOf(c.app.view(q.seat()).surface).keys.find(k=>k.id==='back');assert.equal(cell.badge,'PRO');
 await report(p,false);p.event('deck-key',{page:'main',key:'back'});await until(async()=>{const state=await status(c);return state.values[d.id]?.counters.count===1;});assert.equal(q.seat().systemAllowed,false);
});

test('each phone has its own free deck allowance and shared extra pages keep their phone gate',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone({remember:'page-author'}),q=await c.phone({remember:'page-recipient'});await report(p,true);await report(q,false);
 const shared=await c.api({action:'studio-copy',playerId:p.id,mode:'deck',id:'browser',name:'Two pages'}),d=(await status(c)).decks.find(d=>d.id===shared.id);d.pages.push({id:'extra',name:'Extra',keys:[]});assert.equal((await c.api({action:'studio-edit',playerId:p.id,mode:'deck',id:d.id,deck:d})).status,200);
 assert.equal((await c.api({action:'studio-copy',playerId:q.id,mode:'deck',id:'media',name:'My media'})).status,200,'another phone’s decks do not consume this phone’s free slot');assert.equal((await c.api({action:'studio-copy',playerId:q.id,mode:'deck',id:'browser',name:'Second own deck'})).status,400);
 await c.api({action:'studio-give',playerId:p.id,mode:'deck',id:d.id,to:q.id});q.event('deck-page',{page:'extra'});await until(()=>q.frames.some(f=>f.type==='error'&&f.code==='pro_required'));assert.notEqual(q.seat().deckPage,'extra');
 const flat=n=>[...(n.keys||[]),...(n.children||[]).flatMap(flat)],next=flat(c.app.view(q.seat()).surface.root).find(k=>k.id==='page-next');assert.equal(next.badge,'PRO');await report(q,true);q.event('deck-page',{page:'extra'});await until(()=>q.seat().deckPage==='extra');
 await report(p,false);p.event('deck-page',{page:'extra'});await until(()=>p.seat().deckPage==='extra','the author keeps an existing page');
});
