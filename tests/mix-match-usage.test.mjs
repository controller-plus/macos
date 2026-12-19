import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {setup} from './support/desktop-review-fixture.mjs';
// The Look studio's mix-and-match events reach usage data as fixed words under this computer's
// install ID. Until desktop 1.12.0 the studio page sent them with its own install ID, which a
// fresh studio window made anew on every launch (each launch counted as a new install), and the
// events server dropped their names (look_mix_set is not one of its events).
const parts={body:'slate',buttons:'sunflower',screen:'amber',effect:'sheen'};
const batch={install:'a'.repeat(32),events:[{n:'look_mix_set',t:123,p:{...parts,name:'Private name',token:'private'}},{n:'look_surprise',t:124,p:{phone:'Private phone'}},{n:'first_open',t:125},{n:'unlisted',t:126},{n:'feature_use',t:127,p:{area:'support',action:'details-open'}},{n:'feature_use',t:128,p:{area:'profiles',action:'delete'}}]};
function recorder(){const calls=[];return {calls,usage:{feature:(area,action,look)=>calls.push(['feature',area,action,look&&{...look}]),mode(){},join(){},code(){},status:()=>({available:true,enabled:true,shown:true,error:null,install:'dtest0000'}),async shown(){},async setEnabled(){}}};}
test('studio batches require owner access and become fixed-word features under the runtime install',async t=>{
 const r=recorder(),c=await setup(t,{ask:false,helperOptions:{usage:r.usage}});
 const send=(owner,body=batch)=>fetch(c.base+'/api/events',{method:'POST',headers:{'Content-Type':'application/json',...(owner?{Authorization:'Bearer '+c.app.ownerToken}:{})},body:JSON.stringify(body)});
 assert.equal((await send(false)).status,403);
 const result=await send(true);assert.equal(result.status,202);
 // The mix, the surprise and the page's own Connection details key; never first_open, unknown
 // events, or features the runtime counts itself (profiles are counted from owner actions).
 assert.deepEqual(await result.json(),{accepted:3});
 assert.deepEqual(r.calls.map(x=>x.slice(0,3)),[['feature','look','mix-set'],['feature','look','surprise'],['feature','support','details-open']]);
 assert.deepEqual(r.calls[0][3],{...parts,name:'Private name',token:'private'},'the bridge passes the look; usage.mjs keeps only its four parts (usage.test.mjs)');
 assert.equal((await send(true,{events:'nope'})).status,400);
});
