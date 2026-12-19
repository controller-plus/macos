import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createProfileStore} from '../runtime/profiles.mjs';
import {setup,until,pause} from './support/desktop-review-fixture.mjs';

const ids={trackpad:'pointer',keyboard:'typing',deck:'browser'};
async function probe(c,p){const mark=c.events.length;p.event('pointer',{dx:10,dy:0});p.event('keyboard-input',{deleteBefore:0,text:'Saved default probe'});p.event('deck-key',{page:'main',key:'new'});await pause(35);return c.events.slice(mark).filter(f=>f.type==='system'&&(f.action==='move'||f.action==='edit'||f.action==='key'&&f.down));}
test('saved defaults cannot grant system surfaces; only the same phone’s prior owner choice returns',async t=>{
 for(const mode of Object.keys(ids))for(const admission of ['automatic','dialog','remembered'])await t.test(mode+' / '+admission,async t=>{
  const profiles=createProfileStore({initial:{version:1,custom:[],assignments:{},defaults:{mode,id:ids[mode]}}});
  const c=await setup(t,{ask:admission==='dialog',helperOptions:{profiles}});
  let p=await c.phone({name:'Returning phone',remember:admission==='remembered'?'remembered-default':undefined,features:['surface-keyboard-live']});
  if(admission==='dialog')await c.api({action:'let-in',playerId:p.id});
  assert.deepEqual(await probe(c,p),[],'a stored default is not a named phone grant');
  if(admission==='remembered'){
   const pairing=p.welcome.pairing;p.ws.terminate();await until(()=>!p.seat().ws);
   assert.equal((await c.api({action:'studio-select',pairing:pairing.id,mode,id:ids[mode]})).status,400,'an absent phone cannot receive its first grant');
   p=await c.phone({pairing,features:['surface-keyboard-live']});assert.deepEqual(await probe(c,p),[]);
   assert.equal((await c.api({action:'studio-select',playerId:p.id,mode,id:ids[mode]})).status,200);assert((await probe(c,p)).length>0);
   p.ws.terminate();await until(()=>!p.seat().ws);p=await c.phone({pairing,features:['surface-keyboard-live']});assert.equal(p.seat().controller.kind,mode);assert((await probe(c,p)).length>0,'the owner’s existing same-phone choice still works');
  }
 });
});

test('deck cell limits cover every grid size, with fixed arrows outside the grid',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone();p.frame({type:'status',pro:true});await pause(20);
 for(let columns=3;columns<=8;columns++)for(let rows=2;rows<=5;rows++)await t.test(columns+'×'+rows,async()=>{
  const count=Math.min(columns*rows,32),deck={name:'Full grid',columns,rows,pages:[{id:'main',name:'Main',keys:Array.from({length:count},(_,i)=>({id:'key-'+i,label:'Key '+i,action:{type:'text',text:'Cell '+i}}))},{id:'second',name:'Second',keys:[]}]};
  const saved=await c.api({action:'studio-import',playerId:p.id,mode:'deck',id:'browser',deck});assert.equal(saved.status,200);
  await c.api({action:'studio-select',playerId:p.id,mode:'deck',id:saved.id});const actual=saved.decks.find(d=>d.id===saved.id),view=c.app.view(p.seat());assert(JSON.stringify(view).includes('page-prev'));assert(JSON.stringify(view).includes('page-next'));
  actual.pages[0].keys.push({id:'overflow',label:'Overflow',action:{type:'text',text:'Invisible'}});
  assert.equal((await c.api({action:'studio-edit',playerId:p.id,mode:'deck',id:saved.id,deck:actual})).status,400);
  assert(!JSON.stringify(c.app.view(p.seat())).includes('Invisible'));
 });
});

test('removing a middle page sends its phone to the previous page and preserves other phones',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone(),q=await c.phone();
 const deck={id:'pages',name:'Pages',pages:['first','middle','last'].map(id=>({id,name:id,keys:[]}))};
 const response=await fetch(c.base+'/api/decks',{method:'POST',headers:{Authorization:'Bearer '+c.app.ownerToken,'Content-Type':'application/json'},body:JSON.stringify(deck)});assert.equal(response.status,200);
 await c.api({action:'studio-select',playerId:p.id,mode:'deck',id:'pages'});await c.api({action:'studio-select',playerId:q.id,mode:'keys',id:'arrows'});
 q.input([0]);await until(()=>c.events.some(f=>f.key==='Space'&&f.down));
 p.event('deck-page',{page:'middle'});await until(()=>p.seat().deckPage==='middle');const mark=c.events.length;
 deck.pages.splice(1,1);assert.equal((await c.api({action:'studio-edit',playerId:p.id,mode:'deck',id:'pages',deck})).status,200);
 assert.equal(p.seat().deckPage,'first');assert(!c.events.slice(mark).some(f=>f.key==='Space'&&!f.down));
 q.input([]);await until(()=>c.events.slice(mark).some(f=>f.key==='Space'&&!f.down));
});
