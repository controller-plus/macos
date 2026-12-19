import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {validSettings} from '../runtime/bridge.mjs';
import {proSetting} from '../runtime/web/look-model.mjs';
import {matchedLook,mixRows,PARTS} from '../runtime/sdk/web/look-mix.mjs';
import {FINISHES,finishName} from '../runtime/sdk/web/finish-catalogue.mjs';
import {setup,until} from './support/desktop-review-fixture.mjs';
export function settings(look=matchedLook(),saved=[]){return [{id:'finish',title:'Finish',value:look.body,options:[...FINISHES.map(id=>[id,finishName(id)]),['mix','Mix'],...saved.map(l=>[l.id,l.name])],looks:saved},...mixRows(look)];}
test('part entitlements consider the whole candidate and retain only valid custom grammars and saved data',()=>{
 const rows=settings(),all=Object.fromEntries(PARTS.map(p=>['look-'+p,matchedLook('brick')[p]]));
 assert(proSetting('look-body','brick',rows));assert(!proSetting('look-body','brick',rows,all));assert(proSetting('look-screen','green',rows));assert(proSetting('look-body','unknown',rows));assert(proSetting('finish','saved-1',rows));
 const parsed=validSettings(rows);assert.equal(parsed.find(r=>r.id==='look-body').custom,'color');assert.equal(parsed.find(r=>r.id==='look-buttons').custom,'colors4');
 const saved={id:'saved-1',name:'My look',...matchedLook('classic'),buttons:'lagoon'};assert.equal(validSettings(settings(matchedLook(),[saved]))[0].looks.length,1);
 const malformed=settings(matchedLook(),[saved]);malformed[0].looks[0]={...saved,name:'bad\nname'};assert.equal(validSettings(malformed)[0].looks.length,0);
 assert(proSetting('finish','saved-1',settings(matchedLook(),[saved])));
});
test('bridge supports new phones, refuses unreported rows and custom values, and gates complete mixes',async t=>{
 const c=await setup(t,{ask:false}),p=await c.phone(),rows=settings();p.frame({type:'settings',settings:rows});p.frame({type:'status',pro:false,settingsKeys:rows.map(r=>r.id)});await until(()=>p.seat().settings&&p.seat().pro===false);
 const change=set=>c.api({action:'phone-settings',playerId:p.id,set});
 assert.equal((await change({'look-buttons':'lagoon'})).status,403);
 assert.equal((await change({'look-body':'#aabbcc'})).status,403);
 const all=Object.fromEntries(PARTS.map(p=>['look-'+p,matchedLook('brick')[p]]));assert.equal((await change(all)).status,200);await until(()=>p.frames.some(f=>f.type==='settings'&&f.set?.['look-body']==='brick'));
 p.frame({type:'status',pro:true});await until(()=>p.seat().pro===true);assert.equal((await change({'look-body':'#aabbcc','look-buttons':'#000000,#ffffff,#aabbcc,#ddaa22'})).status,200);
 assert.equal((await change({'look-body':'#aabbccdd'})).status,400);assert.equal((await change({'look-screen':'unknown'})).status,400);
 p.frame({type:'settings',settings:rows.filter(r=>r.id==='finish')});await until(()=>p.seat().settings.length===1);const count=p.frames.filter(f=>f.type==='settings').length;
 assert.equal((await change({'look-body':'classic'})).status,400);assert.equal(p.frames.filter(f=>f.type==='settings').length,count);
 assert.equal((await change({finish:'brick'})).status,200);
 assert.equal((await c.api({action:'open-pro',playerId:p.id,source:'mix'})).status,200);await until(()=>p.frames.some(f=>f.type==='open-pro'&&f.source==='mix'));
});
