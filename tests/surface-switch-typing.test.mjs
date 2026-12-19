import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { createCompanion } from "../runtime/bridge.mjs";
import { openDecks } from "../runtime/decks.mjs";
import { localIdentity } from "../runtime/identity.mjs";
import { openPairings } from "../runtime/pairings.mjs";
import { createSecretStore } from "../runtime/deck-secrets.mjs";

let port = 49520;
const pause = ms => new Promise(r => setTimeout(r, ms));
async function until(check) { for (let i = 0; i < 150; i++) { if (await check()) return; await pause(10); } assert.fail("Expected event did not arrive"); }
async function setup(t, options = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "cp-deck-api-"));
  const tls = await localIdentity(directory), pairings = await openPairings(directory), decks = await openDecks(directory, { games: [] });
  const actions = [], events = [], sockets = [];
  const app = createCompanion({ port: port++, tlsPort: port++, tls, pairings, decks, deckDirectory: directory, deckServiceOptions: { secrets: createSecretStore({ directory, platform: "test" }), lightOptions: { discover: async () => [] } }, host: "127.0.0.1", asset: async () => Buffer.from("test"), startHelper: false, platform: "darwin", onEvent: e => events.push(e), actionRunner: async action => { actions.push(action); return { ok: true }; }, ...options });
  const address = await app.listen(), base = `http://127.0.0.1:${address.port}`, token = new URLSearchParams(new URL(address.joinURL).hash.slice(1)).get("token");
  t.after(async () => { for (const s of sockets) s.terminate(); await app.close(); await pairings.flush(); await fs.rm(directory, { recursive: true, force: true }); });
  async function api(url, body, method = body ? "POST" : "GET", authority = app.ownerToken) {
    const r = await fetch(base + url, { method, headers: { Authorization: "Bearer " + authority, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: await r.json() };
  }
  async function phone(secure = true, extra = {}) {
    const frames = [], ws = new WebSocket(`${secure ? "wss" : "ws"}://127.0.0.1:${secure ? address.tlsPort : address.port}/ws`, secure ? { ca: tls.cert } : {}); sockets.push(ws);
    ws.on("message", data => frames.push(JSON.parse(data))); ws.on("error", () => {});
    await new Promise(resolve => ws.once("open", resolve));
    ws.send(JSON.stringify({ v: 1, type: "hello", role: "player", name: "Test phone", room: app.room, token, ...extra }));
    await until(() => frames.some(f => f.type === "welcome" || f.type === "error"));
    const welcome = frames.find(f => f.type === "welcome"); assert(welcome, JSON.stringify(frames));
    return { ws, frames, welcome, id: welcome.playerId, event: (event, payload) => ws.send(JSON.stringify({ v: 1, type: "event", event, payload })) };
  }
  const choose = (phone, kind = "deck", deckId = "media") => api("/api/action", { action: "controller", playerId: phone.id, kind, ...(kind === "deck" ? { deckId } : {}) });
  return { app, api, phone, choose, decks, pairings, directory, actions, events, base };
}

const features = ['surface-quick','surface-keyboard-live'];
function walk(n,type) { if(n.type===type)return n;for(const c of n.children||[]){const v=walk(c,type);if(v)return v} }
test('only negotiated phones get quick keys and immediate typing; old phones keep SEND',async t=>{
 const c=await setup(t), old=await c.phone(true,{app:{platform:'ios',version:'1.10.0'}}), phone=await c.phone(true,{features,app:{platform:'ios',version:'1.10.0'}});
 await c.choose(old,'keyboard');await c.choose(phone,'keyboard');c.app.helperMessage({type:'system-permission',enabled:true});
 const oldView=c.app.view(c.app.seats.get(old.id)),view=c.app.view(c.app.seats.get(phone.id));
 assert.equal(walk(oldView.surface.root,'keyboard').input,undefined);assert.equal(walk(oldView.surface.root,'lcd').quick,undefined);
 assert.equal(walk(view.surface.root,'keyboard').input.event,'keyboard-input');assert.equal(walk(view.surface.root,'lcd').quick.event,'surface-switch');
 c.app.helperMessage({type:'system-permission',enabled:true});old.event('type-text',{text:'legacy'});await until(()=>c.events.some(e=>e.action==='edit'&&e.text==='legacy'));
});
test('typing preserves spaces, Unicode and composition edits at fast typing and repeat rates',async t=>{
 let now=10000;const c=await setup(t,{clock:()=>now}),p=await c.phone(true,{features});await c.choose(p,'keyboard');c.app.helperMessage({type:'system-permission',enabled:true});c.events.length=0;
 for(let i=0;i<120;i++)p.event('keyboard-input',{deleteBefore:0,text:' '});
 await until(()=>c.events.filter(e=>e.action==='edit').length===120);
 assert(!p.frames.some(f=>f.code==='rate_limited'));
 p.event('keyboard-input',{deleteBefore:1,text:'한'});p.event('keyboard-input',{key:'ArrowLeft'});p.event('keyboard-input',{key:'Enter'});
 await until(()=>c.events.some(e=>e.action==='tap'&&e.key==='Enter'));
 const system=c.events.filter(e=>e.type==='system');assert(system.some(e=>e.action==='edit'&&e.text==='한'));assert(system.some(e=>e.action==='edit'&&e.delete===1));assert(system.some(e=>e.action==='tap'&&e.key==='ArrowLeft'));
 for(const payload of [{deleteBefore:999,text:'x'},{deleteBefore:0,text:'\n'},{key:'Meta'},{key:'Enter',extra:1}])p.event('keyboard-input',payload);
 await until(()=>p.frames.some(f=>f.code==='invalid_action'));
});
test('quick switch shares owner assignment, remembers it and releases first; stale and remote events cannot switch',async t=>{
 let now=10000;const c=await setup(t,{clock:()=>now}),p=await c.phone(true,{features,remember:{device:'surface-test-device',platform:'iOS'}});await c.choose(p,'trackpad');c.app.helperMessage({type:'system-permission',enabled:true});
 p.event('click',{button:0,down:true});await until(()=>c.events.some(e=>e.action==='click'&&e.down));
 p.event('surface-switch',{from:'trackpad',to:'keyboard'});await until(()=>c.app.seats.get(p.id).controller.kind==='keyboard');
 assert(c.events.some(e=>e.action==='click'&&!e.down));assert.equal(c.decks.choiceFor(p.welcome.pairing.id).kind,'keyboard');
 p.event('surface-switch',{from:'trackpad',to:'keyboard'});await pause(20);assert.equal(c.app.seats.get(p.id).controller.kind,'keyboard');
 p.event('surface-switch',{from:'keyboard',to:'trackpad'});await until(()=>p.frames.some(f=>f.code==='rate_limited'));
 now+=1000;p.event('surface-switch',{from:'keyboard',to:'trackpad'});await until(()=>c.app.seats.get(p.id).controller.kind==='trackpad');
 await c.choose(p,'gamepad');now+=1000;p.event('surface-switch',{from:'gamepad',to:'keyboard'});await pause(20);assert.equal(c.app.seats.get(p.id).controller.kind,'gamepad');
 const plain=await c.phone(false,{features});plain.event('surface-switch',{from:'trackpad',to:'keyboard'});await pause(30);assert(!plain.frames.some(f=>f.type==='error'));assert.equal(c.app.seats.get(plain.id).controller.kind,'gamepad');
});

test('a remembered phone on a remote route cannot use a quick switch',async t=>{
 let handlers;const c=await setup(t,{remote:h=>{handlers=h;return {start(){},close(){},status:()=>({state:'off'}),remove(){},view(){}}}});
 const p=await c.phone(true,{features,remember:{device:'remote-switch-test',platform:'iOS'}});await c.choose(p,'keyboard');const pairing=p.welcome.pairing.id;
 handlers.join('remote-switch','Remote phone',{pairing});
 handlers.event('remote-switch','surface-switch',{from:'keyboard',to:'trackpad'});await pause(30);
 assert.equal(c.decks.choiceFor(pairing).kind,'keyboard');assert.equal(c.app.view(c.app.seats.get(p.id)).kind,'gamepad');
});

test('composition uses one atomic helper edit while another approved phone holds Backspace',async t=>{
 const c=await setup(t),p=await c.phone(true,{features}),q=await c.phone();await c.choose(p,'keyboard');
 await c.api('/api/action',{action:'allow-system',playerId:q.id,enabled:true});c.app.helperMessage({type:'system-permission',enabled:true});
 q.event('system',{action:'key',key:'Backspace',down:true});await until(()=>c.events.some(e=>e.key==='Backspace'&&e.down));
 p.event('keyboard-input',{deleteBefore:0,text:'ㄱ'});p.event('keyboard-input',{deleteBefore:1,text:'가'});
 await until(()=>c.events.some(e=>e.text==='가'));
 const edits=c.events.filter(e=>e.action==='edit');assert.deepEqual(edits.map(e=>({delete:e.delete,text:e.text})),[{delete:0,text:'ㄱ'},{delete:1,text:'가'}]);
 assert(c.app.seats.get(q.id).systemKeys.has('Backspace'));
});
test('weighted typing budget bounds deletion work and reports excess',async t=>{
 const c=await setup(t),p=await c.phone(true,{features});await c.choose(p,'keyboard');c.app.helperMessage({type:'system-permission',enabled:true});
 for(let i=0;i<240;i++)p.event('keyboard-input',{deleteBefore:64,text:''});
 await pause(100);assert(p.frames.some(f=>f.code==='rate_limited'));assert.notEqual(p.ws.readyState,WebSocket.OPEN);assert(c.events.filter(e=>e.action==='key').length<10);
});
test('waiting and plain sockets keep the 150-frame allowance; approved secure phones get 1024',async t=>{
 const c=await setup(t),waiting=await c.phone(),plain=await c.phone(false),approved=await c.phone();await c.choose(approved,'keyboard');c.app.seats.get(waiting.id).approved=false;
 for(let i=0;i<200;i++)for(const p of [waiting,plain,approved])p.ws.send(JSON.stringify({v:1,type:'ping',id:i}));
 await pause(100);assert(waiting.frames.some(f=>f.code==='rate_limited'));assert(plain.frames.some(f=>f.code==='rate_limited'));assert(!approved.frames.some(f=>f.code==='rate_limited'));
});
test('old trackpad packets after a switch are ignored without false errors',async t=>{
 const c=await setup(t),p=await c.phone(true,{features});await c.choose(p,'trackpad');c.app.helperMessage({type:'system-permission',enabled:true});
 await c.choose(p,'keyboard');p.event('click',{button:0,down:false});p.event('scroll',{dx:0,dy:3});p.event('trackpad-touch',{fingers:0,cancelled:true});await pause(30);
 assert(!p.frames.some(f=>f.type==='error'));
 await c.choose(p,'gamepad');p.event('keyboard-input',{deleteBefore:0,text:'stale'});await pause(30);
 assert(!p.frames.some(f=>f.type==='error'));assert(!c.events.some(e=>e.text==='stale'));
 await c.choose(p,'trackpad');await c.choose(p,'gamepad');p.event('click',{button:0,down:false});p.event('scroll',{dx:0,dy:3});await pause(30);
 assert(!p.frames.some(f=>f.type==='error'));
});

test('paused recording helper keeps typing outside the pipe and discards it on owner reassignment or removal',async t=>{
 for(const action of ['controller','remove']) {
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'cp-busy-recorder-'));
  const script=path.join(directory,'helper.mjs'),record=path.join(directory,'record.jsonl'),resume=path.join(directory,'resume');
  await fs.writeFile(script,`import fs from 'node:fs';\nprocess.stdin.pause();\nlet buffer='';\nconst timer=setInterval(()=>{if(!fs.existsSync(process.argv[3]))return;clearInterval(timer);process.stdin.on('data',data=>{buffer+=data;for(;;){const end=buffer.indexOf('\\n');if(end<0)break;const f=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1);fs.appendFileSync(process.argv[2],JSON.stringify(f)+'\\n');if(f.typingId)process.stdout.write(JSON.stringify({type:'typing-ack',typingId:f.typingId})+'\\n')}});process.stdin.resume()},10);`);
  const c=await setup(t,{startHelper:true,helper:process.execPath,helperArgs:[script,record,resume]}),p=await c.phone(true,{features});
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  await c.choose(p,'keyboard');c.app.helperMessage({type:'system-permission',enabled:true});c.events.length=0;
  for(let i=0;i<30;i++)p.event('keyboard-input',{deleteBefore:1,text:'long composed '+i});
  await until(()=>c.events.some(e=>e.action==='edit'));await pause(20);
  assert.equal(c.events.filter(e=>e.action==='edit').length,1,'Only one atomic command enters the paused helper pipe');
  if(action==='controller')await c.choose(p,'gamepad');else await c.api('/api/action',{action:'remove',playerId:p.id});
  await fs.writeFile(resume,'resume');await until(async()=>{try{return (await fs.readFile(record,'utf8')).trim().split('\n').some(line=>JSON.parse(line).action==='edit');}catch(error){if(error.code==='ENOENT')return false;throw error;}});await pause(80);
  const frames=(await fs.readFile(record,'utf8')).trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(frames.filter(f=>f.action==='edit').length,1,'Queued typing must never reach the resumed recorder');
  assert(!p.frames.some(f=>f.code==='rate_limited'||f.code==='helper_busy'),'A normal 30-key burst is accepted');
 }
});

test('15 keys per second and 30 long composition edits are accepted in order',async t=>{
 const c=await setup(t),p=await c.phone(true,{features});await c.choose(p,'keyboard');c.app.helperMessage({type:'system-permission',enabled:true});c.events.length=0;
 for(let i=0;i<60;i++){p.event('keyboard-input',{deleteBefore:0,text:String(i%10)});await pause(1000/15)}
 for(let i=0;i<30;i++)p.event('keyboard-input',{deleteBefore:64,text:'é'.repeat(256)});
 await until(()=>c.events.filter(e=>e.action==='edit').length===90);
 assert.equal(c.events.filter(e=>e.action==='edit').slice(0,60).map(e=>e.text).join(''),Array.from({length:60},(_,i)=>String(i%10)).join(''));
 assert(!p.frames.some(f=>['helper_busy','rate_limited'].includes(f.code)));
});
