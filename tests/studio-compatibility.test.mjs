import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {legacyRuntime,legacyKeyExport,RELEASE_1_12_0} from './support/legacy-runtime.mjs';
import {openDecks} from '../runtime/decks.mjs';
import {openPresets} from '../runtime/presets.mjs';
import {openProfiles} from '../runtime/profiles.mjs';
import {openPhoneSettings} from '../runtime/phone-settings.mjs';
import {openPairings} from '../runtime/pairings.mjs';
import * as fixture from './support/desktop-review-fixture.mjs';

test('saved decks: every valid old library size upgrades and every studio schema change rolls back', async t => {
  const oldRoot = await legacyRuntime(t);
  const old = await import(pathToFileURL(path.join(oldRoot, 'runtime/decks.mjs')));
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-compatibility-'));
  t.after(() => fs.rm(root, {recursive:true, force:true}));
  for (const count of [4, 30, 31, 32]) await t.test('upgrade '+count, async () => {
    const dir = path.join(root, 'count-'+count), before = await old.openDecks(dir, {games:[],platform:'darwin'});
    while (before.list().length < count) {
      const n = before.list().length;
      await before.save({id:'saved-'+n,name:'Saved '+n,pages:[{id:'main',name:'Main',keys:[]}]});
    }
    if(count===4)await before.save(before.get('browser'));
    await before.assign('remembered-phone', {kind:'deck',deckId:count===4?'browser':'saved-4'});
    const original = await fs.readFile(path.join(dir, 'decks.json'));
    const next = await openDecks(dir, {games:[],platform:'darwin'});
    // 1.12 added Meetings and Desktop; this build adds Everyday. None counts as one of your own.
    assert.equal(next.list().length, count+3); assert.equal(next.list()[0].id, 'home');
    for (const d of before.list()) assert.deepEqual(next.get(d.id), d);
    assert.deepEqual(next.choiceFor('remembered-phone'), before.choiceFor('remembered-phone'));
    assert.deepEqual(await fs.readFile(path.join(dir,'decks.json')), original);
  });
  for (const change of ['autoFollow','creator-and-base','pro-action-owner','pro-page-owner']) await t.test('rollback '+change, async () => {
    const dir = path.join(root,change), before = await old.openDecks(dir,{games:[],platform:'darwin'});
    await before.save({id:'precious',name:'Existing user deck',pages:[{id:'main',name:'Main',keys:[{id:'run',label:'Run',action:{type:'text',text:'Keep me'}}]}]});
    await before.assign('remembered-phone',{kind:'deck',deckId:'precious'});
    const original = await fs.readFile(path.join(dir,'decks.json'));
    const next = await openDecks(dir,{games:[],platform:'darwin'}), d = next.get('precious');
    if(change==='autoFollow')d.autoFollow=false;
    if(change==='creator-and-base'){d.creator='fixture-phone';d.base='media';}
    if(change==='pro-action-owner'){d.pages[0].keys[0].action={type:'counter',id:'count',op:'add',step:1};d.pages[0].keys[0].proOwners={action:'fixture-phone'};}
    if(change==='pro-page-owner')d.pages.push({id:'extra',name:'Extra',keys:[],proOwner:'fixture-phone'});
    await next.save(d);await next.flush();
    const reverted = await old.openDecks(dir,{games:[],platform:'darwin'});
    assert.deepEqual(reverted.get('precious'),before.get('precious'));
    assert.deepEqual(reverted.choiceFor('remembered-phone'),before.choiceFor('remembered-phone'));
    assert.deepEqual(await fs.readFile(path.join(dir,'decks.json')),original);
    assert.equal(JSON.parse(await fs.readFile(path.join(dir,'decks-3.json'),'utf8')).version,3);
    assert.deepEqual((await fs.readdir(dir)).sort(),['decks-3.json','decks.json'],'this build never writes an older file');
  });
  // An unreadable 1.12 file (and no file of this build yet), then an unreadable file of this build:
  // each is named, kept as it is, and the next readable library is shown without saving over anything.
  for(const [name,version]of [['decks-2.json',2],['decks-3.json',3]])for(const invalid of ['{broken',JSON.stringify({version:99,decks:[],choices:{}}),JSON.stringify({version,decks:[{name:'Invalid'}],choices:{}})])await t.test('unreadable '+name+' keeps every file',async()=>{
    const dir=await fs.mkdtemp(path.join(root,'unreadable-')),before=await old.openDecks(dir,{games:[],platform:'darwin'});
    await before.save({id:'precious',name:'Saved deck',pages:[{id:'main',name:'Main',keys:[]}]});const bytes=await fs.readFile(path.join(dir,'decks.json'));
    await fs.writeFile(path.join(dir,name),invalid);
    const next=await openDecks(dir,{games:[],platform:'darwin'});assert(next.get('precious'));assert.match(next.warning,new RegExp(name.replace('.','\\.')));
    await assert.rejects(next.save(next.get('precious')),new RegExp(name.replace('.','\\.')));
    assert.deepEqual(await fs.readFile(path.join(dir,'decks.json')),bytes);assert.equal(await fs.readFile(path.join(dir,name),'utf8'),invalid);assert.equal((await fs.readdir(dir)).length,2);
  });
  await t.test('starter decks never consume the 32 own-deck allowance',async()=>{
    const next=await openDecks(path.join(root,'own-limit'),{games:[],platform:'darwin'});
    for(let i=0;i<32;i++)await next.save({id:'own-'+i,name:'Own '+i,pages:[{id:'main',name:'Main',keys:[]}]});
    assert.equal(next.list().length,39);
    await assert.rejects(next.save({id:'too-many',name:'Extra',pages:[{id:'main',name:'Main',keys:[]}]}),/32/);assert.equal(next.list().length,39);
  });
});

test('saved decks: a 1.12.0 library moves to decks-3.json and 1.12.0 still finds its own file exactly as it left it', async t => {
  const oldRoot = await legacyRuntime(t, RELEASE_1_12_0), old = await import(pathToFileURL(path.join(oldRoot, 'runtime/decks.mjs')));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'decks-112-')); t.after(() => fs.rm(dir, {recursive:true, force:true}));
  const before = await old.openDecks(dir, {games:[], platform:'darwin'});
  const own = await before.save({name:'Studio deck', base:'media', autoFollow:false, pages:[{id:'main', name:'Main', keys:[{id:'mute', label:'Mute', action:{type:'volume', op:'mute'}}]}, {id:'second', name:'Second', proOwner:'pro-phone', followApp:{mac:'com.apple.Safari'}, keys:[]}]});
  await before.assign('remembered-phone', {kind:'deck', deckId:own.id}); await before.assign('second-phone', {kind:'deck', deckId:'meetings'});
  await before.updateValue(own.id, {type:'counter', id:'wins', op:'add'}); await before.flush();
  const bytes = await fs.readFile(path.join(dir, 'decks-2.json'));
  const next = await openDecks(dir, {games:[], platform:'darwin', installed:new Set(['com.google.Chrome'])});
  for (const d of before.list()) assert.deepEqual(next.get(d.id), d, d.id);
  assert.deepEqual(next.choiceFor('remembered-phone'), before.choiceFor('remembered-phone')); assert.deepEqual(next.choiceFor('second-phone'), {kind:'deck', deckId:'meetings'});
  assert.equal(next.values(own.id).counters.wins, 1); assert.equal(next.list()[0].id, 'home');
  // Everything this build adds stays in decks-3.json: Everyday as a phone's deck, a page that follows two apps.
  const everyday = next.get('home'); everyday.pages[1].followApp = {mac:['com.google.Chrome','com.apple.Safari']};
  const mine = await next.save({...everyday, id:'everyday-copy', name:'My Everyday', base:'home'}); await next.assign('remembered-phone', {kind:'deck', deckId:mine.id}); await next.flush();
  assert.equal(JSON.parse(await fs.readFile(path.join(dir, 'decks-3.json'), 'utf8')).version, 3);
  assert.deepEqual(await fs.readFile(path.join(dir, 'decks-2.json')), bytes, '1.12.0 finds its file byte for byte');
  const reverted = await old.openDecks(dir, {games:[], platform:'darwin'});
  assert.equal(reverted.warning, ''); assert.deepEqual(reverted.get(own.id), before.get(own.id)); assert.deepEqual(reverted.choiceFor('remembered-phone'), {kind:'deck', deckId:own.id});
  // Back on this build, its own changes are still there.
  const again = await openDecks(dir, {games:[], platform:'darwin'});
  assert.equal(again.choiceFor('remembered-phone').deckId, mine.id); assert.deepEqual(again.get(mine.id).pages[1].followApp, {mac:['com.google.Chrome','com.apple.Safari']});
});

test('real 1.11.0 bridge and studio round-trip all changed stores and released exports',async t=>{
  const oldRoot=await legacyRuntime(t),old=async name=>import(pathToFileURL(path.join(oldRoot,name)));
  const [oldD,oldP,oldF,oldPairs,oldSettings,oldPortable]=await Promise.all(['runtime/decks.mjs','runtime/presets.mjs','tests/support/desktop-review-fixture.mjs','runtime/pairings.mjs','runtime/phone-settings.mjs','runtime/deck-presets.mjs'].map(old));
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-bridge-compat-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const pairs=await oldPairs.openPairings(dir),pair=pairs.create({device:'compatibility-phone',name:'Saved phone',platform:'ios'});await pairs.flush();
  const phones=await oldSettings.openPhoneSettings(dir);await phones.set({askNewPhones:false});
  const presets=await oldP.openPresets(dir),decks=await oldD.openDecks(dir,{games:[],platform:'darwin'});
  const made=await presets.action({action:'preset-duplicate',id:'wasd',name:'Saved keys'});
  await presets.assign(pair.id,made.id);await presets.grantLayout(pair.id);
  await decks.save({id:'legacy',name:'Saved deck',pages:[{id:'main',name:'Main',keys:[{id:'run',label:'Text',action:{type:'text',text:'Saved text'}}]}]});
  await decks.assign(pair.id,{kind:'deck',deckId:'legacy'});
  const oldBytes=await fs.readFile(path.join(dir,'decks.json')),oldPresetBytes=await fs.readFile(path.join(dir,'presets.json'));
  let clean=[];const owner={after:fn=>clean.push(fn)},close=async()=>{for(const fn of clean.reverse())await fn();clean=[];};t.after(close);
  const currentD=await openDecks(dir,{games:[],platform:'darwin'}),currentP=await openPresets(dir),profiles=await openProfiles(dir);
  let c=await fixture.setup(owner,{ask:false,pairingDirectory:dir,helperOptions:{decks:currentD,presets:currentP,profiles}}),p=await c.phone({pairing:pair});
  assert.equal(p.seat().controller.deckId,'legacy');assert(currentP.layoutApproved(pair.id));
  assert.equal((await c.api({action:'studio-follow',playerId:p.id,mode:'deck',id:'browser',enabled:false})).status,200);
  const saved=await currentP.action({action:'preset-duplicate',id:made.id,name:'Studio keys'});await currentP.assign(pair.id,saved.id);
  await profiles.edit('pointer',{name:'Studio pointer',config:{speed:2}});await currentP.setDefault('retro');
  const settings=[{id:'finish',title:'Finish',value:'classic',options:[['classic','Classic'],['graphite','Graphite']]}];
  p.frame({type:'settings',settings});await fixture.until(()=>p.seat().settings);
  assert.equal((await c.api({action:'phone-settings',playerId:p.id,set:{finish:'graphite'}})).status,200);
  await fixture.until(()=>p.frames.some(f=>f.type==='settings'&&f.set?.finish==='graphite'));
  const exports=[['keys',{...presets.get(made.id),mode:'keys',builtin:false}],['keys',presets.get(made.id)],['keys',await legacyKeyExport(oldRoot,presets.get(made.id))],['keys',{version:1,presets:[presets.get('arrows'),presets.get(made.id)]}],['deck',oldPortable.exportDeck(decks.get('legacy'))]];
  for(const [mode,data]of exports){p.frame({type:'status',pro:true});await fixture.pause(20);const r=await c.api({action:'studio-import',playerId:p.id,mode,id:mode==='keys'?'arrows':'browser',...(mode==='keys'?{preset:data}:{deck:data})});assert.equal(r.status,200,JSON.stringify(r));if(mode==='keys')assert.equal(currentP.get(r.id).base,data.presets?.[0]?.base||data.base);}
  await close();
  const revertedD=await oldD.openDecks(dir,{games:[],platform:'darwin'}),revertedP=await oldP.openPresets(dir);
  c=await oldF.setup(owner,{ask:false,pairingDirectory:dir,helperOptions:{decks:revertedD,presets:revertedP}});p=await c.phone({pairing:pair});
  assert.equal(p.seat().controller.deckId,'legacy');assert.deepEqual(revertedD.get('legacy'),decks.get('legacy'));
  // This build keeps its profiles in profiles-2.json: 1.11.0 finds its own file exactly as it left it.
  assert.deepEqual(await fs.readFile(path.join(dir,'presets.json')),oldPresetBytes);
  assert.deepEqual(revertedP.get(made.id),presets.get(made.id));assert.equal(revertedP.get(saved.id),null);assert.equal(revertedP.forPhone(pair.id).id,made.id);assert(revertedP.layoutApproved(pair.id));
  assert((await oldPairs.openPairings(dir)).verify(pair.id,pair.secret));assert.equal((await oldSettings.openPhoneSettings(dir)).askNewPhones,false);
  p.frame({type:'settings',settings});await fixture.until(()=>p.seat().settings);assert.equal((await c.api({action:'phone-settings',playerId:p.id,set:{finish:'graphite'}})).status,200);
  await fixture.until(()=>p.frames.some(f=>f.type==='settings'&&f.set?.finish==='graphite'));await close();
  assert.deepEqual(await fs.readFile(path.join(dir,'decks.json')),oldBytes);assert.deepEqual(await fs.readFile(path.join(dir,'presets.json')),oldPresetBytes);
  // And what this build saved is still there when the owner returns to it.
  const again=await openPresets(dir);assert.equal(again.default().id,'retro');assert(again.get(saved.id));assert(again.assigned(pair.id),'the phone keeps the profile it was last given');assert.equal((await openProfiles(dir)).list().find(p=>p.name==='Studio pointer').config.speed,2);
  assert((await openPairings(dir)).verify(pair.id,pair.secret));assert.equal((await openPhoneSettings(dir)).askNewPhones,false);
});

test('an unreadable profiles-2.json is named and kept, with the older files untouched and still shown',async t=>{
 for(const invalid of ['{broken',JSON.stringify({version:99,controller:{custom:[]}}),JSON.stringify({version:2,controller:{custom:[{id:'bad'}],defaultId:null,assignments:{},layoutGrants:[]}})]){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-profiles-recovery-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  // What 1.12.0 left: a phone on WASD, in its own file.
  const old=JSON.stringify({version:1,custom:[],defaultId:'gamepad',assignments:{'saved-phone':'wasd'},layoutGrants:['saved-phone']},null,2)+'\n';
  await fs.writeFile(path.join(dir,'presets.json'),old);await fs.writeFile(path.join(dir,'profiles-2.json'),invalid);
  const presets=await openPresets(dir),profiles=await openProfiles(dir);
  assert.match(presets.warning,/profiles-2\.json/);
  // The older file is still read, so the phone keeps what it had; nothing can be saved over either file.
  assert.equal(presets.assigned('saved-phone').id,'wasd');assert(presets.layoutApproved('saved-phone'));
  await assert.rejects(presets.assign('saved-phone','retro'),/profiles-2\.json/);
  if(invalid==='{broken'||invalid.includes('99')){assert.match(profiles.warning,/profiles-2\.json/);await assert.rejects(profiles.edit('pointer',{config:{speed:2}}),/profiles-2\.json/);}
  assert.equal(await fs.readFile(path.join(dir,'profiles-2.json'),'utf8'),invalid);assert.equal(await fs.readFile(path.join(dir,'presets.json'),'utf8'),old);
  assert.deepEqual((await fs.readdir(dir)).sort(),['presets.json','profiles-2.json']);
 }
});
