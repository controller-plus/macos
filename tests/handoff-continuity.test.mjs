import "./support/reserved-ports.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { WebSocket } from "ws";
import { createCompanion } from "../runtime/bridge.mjs";
import { localIdentity } from "../runtime/identity.mjs";
import { openPairings } from "../runtime/pairings.mjs";
import { encodeInput } from "../runtime/sdk/src/wire.mjs";
const pause = ms => new Promise(r => setTimeout(r, ms));
async function fixture(t, clock = Date.now) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "handoff-continuity-"));
  const tls = await localIdentity(dir), pairings = await openPairings(dir);
  const events = [], feedback = [], removed = [], views = []; let on;
  const app = createCompanion({port:49822, tlsPort:49823, host:"127.0.0.1", tls, pairings,
    startHelper:false, clock, asset:async()=>Buffer.from("test"), onEvent:e=>events.push(e),
    remote:handlers=>{on=handlers;return {status:()=>({state:"ready"}),start(){},close(){},rotate(){},view:(id,view)=>views.push({id,view}),
      remove:id=>removed.push(id),feedback:(id,f)=>feedback.push(f)}}});
  const address=await app.listen();
  const pairing=pairings.create({device:"review-phone"});
  const rid="ROOM:p1";on.join(rid,"Paired",{pairing:pairing.id});
  const seat=[...app.seats.values()][0];const sockets=[];
  t.after(async()=>{for(const s of sockets)s.terminate();await app.close();await fs.rm(dir,{recursive:true,force:true});});
  async function upgrade(pauseWelcome = false, wire = false) {
    const ws=new WebSocket(`wss://127.0.0.1:${address.tlsPort}/ws`,{ca:tls.cert});sockets.push(ws);
    const frames=[];
    const receiving=new Promise((resolve,reject)=>{ws.once("error",reject);
      ws.once("open",()=>{if(pauseWelcome)ws._socket.pause();ws.send(JSON.stringify({v:1,type:"hello",role:"player",pairing,...(wire?{wire:1}:{})}));});
      ws.on("message",raw=>{const f=JSON.parse(raw);frames.push(f);if(f.type==="welcome")resolve(f);});});
    if(pauseWelcome) {
      for(let i=0;i<100 && !seat.ws?.secure;i++)await pause(5);
      assert.equal(seat.ws.secure,true,"desktop authenticated the paused candidate");
      return {ws,receiving,frames};
    }
    const welcome=await receiving;
    return {ws,welcome,frames};
  }
  const input=held=>({axes:[0,0,0,0],buttons:[held?1:0,...Array(15).fill(0)]});
  return {app,on,seat,rid,events,feedback,removed,upgrade,input,address,views};
}
test("same-pairing handoff keeps a held button without a release or second press",async t=>{
  const c=await fixture(t);c.on.input(c.rid,c.input(true));
  const at=c.events.length;
  const {ws}=await c.upgrade();
  ws.send(JSON.stringify({v:1,type:"input",seq:1,...c.input(true)}));
  for(let i=0;i<100 && c.seat.seq!==1;i++)await pause(5);
  const output=c.events.slice(at).filter(e=>["input","neutral"].includes(e.type));
  console.log("HELD_HANDOFF",JSON.stringify(output));
  assert.deepEqual(output.map(e=>e.type),["input"]);
  assert.equal(output[0].buttons[0],1);
});
test("a slightly early refresh tick cannot let the active rumble expire",async t=>{
  let now=10000;const c=await fixture(t,()=>now);
  c.on.input(c.rid,c.input(true));c.app.helperMessage({type:"rumble",player:0,low:.8,high:.3});
  const before=c.feedback.length;
  now+=124;await pause(150);
  assert.ok(c.feedback.length>before,"the 125 ms refresh loop sends even when the clock samples a tick 1 ms early");
});
test("a failed candidate restores the live relay without releasing input or rumble",async t=>{
  const c=await fixture(t);c.on.input(c.rid,c.input(true));
  c.app.helperMessage({type:"rumble",player:0,low:.8,high:.3});
  const at=c.events.length;const {ws}=await c.upgrade();ws.terminate();
  for(let i=0;i<100&&!c.seat.ws?.remote;i++)await pause(5);
  assert.equal(c.seat.ws.remote,true);assert.equal(c.removed.length,0);
  assert.equal(c.seat.input.buttons[0],1);assert.equal(c.seat.rumble?.low,.8);
  assert.equal(c.events.slice(at).some(e=>e.type==="neutral"),false);
  c.on.leave(c.rid);
  assert.equal(c.seat.ws,null);assert.equal(c.seat.rumble,undefined);
  assert.equal(c.events.slice(at).filter(e=>e.type==="neutral").length,1,"a real disconnection still releases");
});
test("first compact direct state fences relay input and real direct disconnect releases",async t=>{
  const c=await fixture(t);c.on.input(c.rid,c.input(true));
  const {ws,frames}=await c.upgrade(false,true);
  ws.send(encodeInput(c.input(true),1));
  for(let i=0;i<100&&c.seat.wseq!==1;i++)await pause(5);
  assert.equal(c.removed.length,1);assert.equal(c.seat.wseq,1);
  for(let i=0;i<100&&!frames.some(f=>f.type==="handoff");i++)await pause(5);
  assert.ok(frames.some(f=>f.type==="handoff"));
  const at=c.events.length;c.on.input(c.rid,c.input(false));c.on.leave(c.rid);
  assert.equal(c.events.length,at);assert.equal(c.seat.input.buttons[0],1);
  ws.terminate();for(let i=0;i<100&&c.seat.ws;i++)await pause(5);
  assert.equal(c.events.slice(at).filter(e=>e.type==="neutral").length,1);
});
test("owner removal during the welcome gap ends both routes and cannot restore the relay",async t=>{
  const c=await fixture(t);
  // Capture the actual terminal view sent through the relay stand-in.
  c.on.input(c.rid,c.input(true));const {ws}=await c.upgrade();
  const response=await fetch(`http://127.0.0.1:${c.address.port}/api/action`,{method:"POST",
    headers:{Authorization:"Bearer "+c.app.ownerToken,"Content-Type":"application/json"},
    body:JSON.stringify({action:"remove",playerId:c.seat.id})});
  assert.equal(response.status,200);await pause(25);
  assert.equal(c.app.seats.size,0);assert.equal(c.removed.length,1);
  assert.ok(c.views.some(v=>v.id===c.rid&&v.view.ended==="removed"));
  assert.equal(ws.readyState,WebSocket.CLOSED);
});
test("same-pairing handoff preserves active rumble and sends it over direct",async t=>{
  const c=await fixture(t);c.on.input(c.rid,c.input(true));
  c.app.helperMessage({type:"rumble",player:0,low:.8,high:.3});
  assert.equal(c.seat.rumble?.low,.8);
  const before=c.feedback.length;
  const {ws,frames}=await c.upgrade();
  await pause(280);
  assert.ok(c.feedback.length>before,"rumble keeps refreshing over relay before the first direct state");
  ws.send(JSON.stringify({v:1,type:"input",seq:1,...c.input(true)}));
  await pause(300);
  console.log("RUMBLE_HANDOFF",JSON.stringify({before:[.8,.3],after:c.seat.rumble??null,directFeedback:frames.filter(f=>f.type==="feedback")}));
  assert.equal(c.seat.rumble?.low,.8);
  assert.equal(frames.some(f=>f.type==="feedback"&&f.mode==="rumble"),true);
});
test("a complete relay tap before the direct welcome reaches native output",async t=>{
  const c=await fixture(t);c.on.input(c.rid,c.input(false));
  const {ws,receiving,frames}=await c.upgrade(true);
  assert.equal(frames.some(f=>f.type==="welcome"),false,"the phone has not received its direct welcome");
  const at=c.events.length;
  c.on.input(c.rid,c.input(true));c.on.input(c.rid,c.input(false));
  console.log("RELAY_TAP_IN_WELCOME_GAP",JSON.stringify(c.events.slice(at)));
  assert.equal(c.events.slice(at).some(e=>e.type==="input"&&e.buttons[0]===1),true);
  assert.equal(c.removed.length,0,"relay remains live until the first direct input");
  ws._socket.resume();await receiving;
  ws.send(JSON.stringify({v:1,type:"input",seq:1,...c.input(false)}));
  for(let i=0;i<100 && c.seat.seq!==1;i++)await pause(5);
  assert.equal(c.events.slice(at).some(e=>e.type==="input"&&e.buttons[0]===1),true,"the relay delivered the complete tap before promotion");
});
