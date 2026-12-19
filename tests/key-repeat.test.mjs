// A held key repeats like a keyboard's, so games, menus and lists that move one step per key
// press keep moving; the key itself stays down, so games that read held keys keep walking.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {WebSocket} from 'ws';
import {createCompanion} from '../runtime/bridge.mjs';
import {localIdentity} from '../runtime/identity.mjs';
import {memoryPhoneSettings} from '../runtime/phone-settings.mjs';
import {repeatGap} from '../runtime/web/key-repeat.mjs';
import {BUILT_INS,validatePreset,keyTarget,padTarget,repeatOf} from '../runtime/web/preset-model.mjs';
import {presetOutput} from '../runtime/presets.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){for(let i=0;i<300;i++){if(await fn())return;await pause(10);}assert.fail('Timed out');}
const profile=(edit=()=>{})=>{const p=structuredClone(BUILT_INS[1]);p.id='mine';p.name='Mine';edit(p);return validatePreset(p);}; // Arrows and Space
test('speeding up: one step for a quick press, then faster and faster to a keyboard\'s fastest',()=>{
 const gaps=Array.from({length:12},(_,n)=>repeatGap('faster',n));
 assert.equal(gaps[0],260,'a quick press is over before the first repeat');
 for(let n=1;n<gaps.length;n++)assert(gaps[n]<=gaps[n-1],'never slower than the repeat before');
 assert.equal(gaps.at(-1),30);
 // A stick pushed just past the edge of its zone settles on a slow pace; pushed all the way, the fastest.
 assert.equal(repeatGap('faster',20,0),120);assert.equal(repeatGap('faster',20,1),30);assert(repeatGap('faster',20,.5)>30&&repeatGap('faster',20,.5)<120);
 assert.deepEqual([repeatGap('steady',0),repeatGap('steady',1),repeatGap('steady',9,.2)],[300,50,50]);
 assert.equal(repeatGap('none',0),Infinity);
});
test('a plain key repeats unless told not to; a shortcut and a lone modifier are pressed once',()=>{
 const p=profile(c=>{c.buttons[1]=keyTarget('KeyC',['ControlLeft']);c.buttons[2]=keyTarget('ShiftLeft');c.buttons[3]=keyTarget('KeyA',['ShiftLeft']);c.buttons[4]=padTarget(4);c.repeat={b0:'none',b1:'steady',b3:'faster',b4:'none',d0:'steady',s0:'faster'};});
 assert.deepEqual(p.repeat,{b0:'none',b1:'steady',d0:'steady'},'only choices that change something are saved');
 assert.deepEqual(['b0','b1','b2','b3','d1'].map((id,k)=>repeatOf(p,id,[p.buttons[0],p.buttons[1],p.buttons[2],p.buttons[3],p.dpad[1]][k])),['none','steady','none','faster','faster']);
 assert.throws(()=>profile(c=>{c.repeat={b0:'sometimes'};}),/while it is held/);
 // The stick pushed halfway right and D-pad up held: each key says how it repeats and how far its stick is.
 const out=presetOutput(p,[.675,0,0,0],[0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0],true);
 assert.deepEqual([...out.keys].sort(),['ArrowRight','ArrowUp']);
 assert.equal(out.repeats.get('ArrowUp').mode,'steady');
 assert.equal(out.repeats.get('ArrowRight').mode,'faster');assert(Math.abs(out.repeats.get('ArrowRight').level-.5)<.01);
});
async function setup(t){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'repeat-')),tls=await localIdentity(dir),events=[],sockets=[];
 const app=createCompanion({port:49310,tlsPort:49311,host:'127.0.0.1',tls,startHelper:false,phoneSettings:memoryPhoneSettings({askNewPhones:false}),asset:async()=>Buffer.from('test'),onEvent:e=>events.push({...e,at:Date.now()})});
 const address=await app.listen();t.after(async()=>{sockets.forEach(s=>s.terminate());await app.close();await fs.rm(dir,{recursive:true,force:true});});
 app.helperMessage({type:'capabilities',os:'macOS',gamepadEntitled:false});app.helperMessage({type:'system-permission',enabled:true});
 const api=async body=>{const r=await fetch(`http://127.0.0.1:${address.port}/api/action`,{method:'POST',headers:{Authorization:'Bearer '+app.ownerToken,'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,...await r.json()};};
 const frames=[],ws=new WebSocket(`wss://127.0.0.1:${address.tlsPort}/ws`,{ca:tls.cert});sockets.push(ws);ws.on('message',d=>frames.push(JSON.parse(d)));await new Promise(r=>ws.once('open',r));
 ws.send(JSON.stringify({v:1,type:'hello',role:'player',name:'Test phone',room:app.room,token:new URLSearchParams(new URL(address.joinURL).hash.slice(1)).get('token')}));
 await until(()=>frames.some(f=>f.type==='welcome'));const id=frames.find(f=>f.type==='welcome').playerId;let seq=0;
 // A phone keeps sending while something is held; so does this one, every 50 ms.
 const hold=async(ms,axes,held=[])=>{const until=Date.now()+ms;while(Date.now()<until){ws.send(JSON.stringify({v:1,type:'input',seq:++seq,axes,buttons:Array.from({length:16},(_,i)=>held.includes(i)?1:0)}));await pause(50);}};
 const release=()=>ws.send(JSON.stringify({v:1,type:'input',seq:++seq,axes:[0,0,0,0],buttons:Array(16).fill(0)}));
 const keys=code=>events.filter(e=>e.type==='system'&&e.action==='key'&&e.key===code);
 return {app,api,id,hold,release,keys,events};
}
// What two kinds of game make of the helper's key messages: one reads whether the key is down,
// the other moves one step for every key press it is sent.
const played=messages=>{let down=false,lifted=0,steps=0;for(const m of messages){if(m.down){steps++;if(!m.repeat)down=true;}else{down=false;lifted++;}}return {down,lifted,steps};};
test('the left stick on the arrow keys: held for walking, and stepping faster the longer it is pushed',{timeout:20000},async t=>{
 const c=await setup(t);await c.api({action:'mode',playerId:c.id,presetId:'arrows'});
 await c.hold(1500,[1,0,0,0]);
 const during=played(c.keys('ArrowRight'));
 assert.equal(during.down,true,'a game that reads held keys sees Right held the whole time');assert.equal(during.lifted,0,'the key never comes up between repeats');
 assert(during.steps>=12,'a game that moves per key press took '+during.steps+' steps in a second and a half');
 const times=c.keys('ArrowRight').map(m=>m.at),first=times[1]-times[0],late=times.at(-1)-times.at(-2);
 assert(first>=240,'a quick push is one step: the first repeat came after '+first+' ms');assert(late<first/3,'and it speeds up: '+late+' ms between the last two');
 assert.equal(c.keys('ArrowRight').slice(1).every(m=>m.repeat===true&&m.down===true),true,'each repeat is a key-down marked as a repeat');
 c.release();await until(()=>c.keys('ArrowRight').some(m=>!m.down));
 const count=c.keys('ArrowRight').length;await pause(300);assert.equal(c.keys('ArrowRight').length,count,'nothing repeats after the stick is let go');
 // Pushed only a little: a slow, even pace for single steps.
 c.events.length=0;await c.hold(1200,[.4,0,0,0]);c.release();
 const gentle=played(c.keys('ArrowRight').filter(m=>m.down)).steps;assert(gentle>=5&&gentle<=9,'a light push stepped '+gentle+' times in 1.2 s');
});
test('No repeat and Repeats steadily are choices of their own; a diagonal repeats both keys',{timeout:20000},async t=>{
 const c=await setup(t);await c.api({action:'mode',playerId:c.id,presetId:'arrows'});
 // Up and right at once: both keys held, both repeating.
 await c.hold(900,[.7,-.7,0,0]);c.release();await until(()=>c.keys('ArrowUp').some(m=>!m.down));
 for(const code of ['ArrowUp','ArrowRight'])assert(played(c.keys(code)).steps>=4,code+' kept stepping on the diagonal');
 // Space on A, told not to repeat: one press, held, one release.
 const saved=await c.api({action:'preset-duplicate',id:'arrows',name:'Mine'});assert.equal(saved.status,200,JSON.stringify(saved).slice(0,200));
 const mine={...profile(p=>{p.id=saved.id;}),repeat:{b0:'none',s0:'steady'}};
 const kept=await c.api({action:'preset-save',id:saved.id,preset:mine});assert.equal(kept.status,200,JSON.stringify(kept).slice(0,200));
 await c.api({action:'mode',playerId:c.id,presetId:saved.id});c.events.length=0;
 await c.hold(700,[1,0,0,0],[0]);c.release();await until(()=>c.keys('Space').some(m=>!m.down));
 assert.deepEqual(c.keys('Space').map(m=>[m.down,!!m.repeat]),[[true,false],[false,false]]);
 const gaps=c.keys('ArrowRight').filter(m=>m.down).map(m=>m.at).map((at,i,all)=>i?at-all[i-1]:0).slice(2);
 assert(gaps.length>=5&&gaps.every(g=>g>=30&&g<=90),'steady repeats keep one pace: '+gaps.join(' '));
});
