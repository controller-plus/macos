import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createCompanion } from '../runtime/bridge.mjs';
import { trackpadSurface } from '../runtime/web/deck-surface.mjs';
import { normalizeSurface } from '../runtime/sdk/src/surface.mjs';
import { TrackpadGesture } from '../runtime/sdk/web/trackpad-gesture.mjs';

const findPad=n=>n.type==='trackpad'?n:(n.children||[]).map(findPad).find(Boolean);
function fixture(t,pointerMode='position') {
 let now=10000,server;
 class Server extends EventEmitter {constructor(){super();server=this;}close(done){done();}}
 class Socket extends EventEmitter {
  secure=true;readyState=1;bufferedAmount=0;frames=[];
  send(raw){this.frames.push(JSON.parse(raw));}close(){this.readyState=3;this.emit('close');}terminate(){this.close();}
 }
 const recorded=[],wire=[];
 const app=createCompanion({port:49590,host:'127.0.0.1',startHelper:false,WebSocketServerImpl:Server,
   platform:'darwin',asset:async()=>Buffer.from('fixture'),clock:()=>now,onEvent:e=>recorded.push(e)});
 t.after(()=>app.close());
 app.helperMessage({type:'capabilities',pointerMode,trackpadFeel:{trackingSpeed:0.875,naturalScroll:false}});
 app.helperMessage({type:'system-permission',enabled:true});
 const ws=new Socket();server.emit('connection',ws);
 const token=new URLSearchParams(new URL(app.qrLink()).hash.slice(1)).get('token');
 ws.emit('message',JSON.stringify({v:1,type:'hello',role:'player',room:app.room,token,name:'Phone fixture',app:{platform:'ios',version:'1.10.0'}}),false);
 const seat=[...app.seats.values()][0];seat.controller={kind:'trackpad'};
 const node=findPad(normalizeSurface(app.view(seat).surface).root);
 assert.equal(node.touchEvent,'trackpad-touch');recorded.length=0;
 const gesture=new TrackpadGesture({emit:(event,payload)=>{
   wire.push({event,payload});ws.emit('message',JSON.stringify({v:1,type:'event',event,payload}),false);
 },clock:()=>now,later:()=>null,frame:()=>null,clearLater(){},clearFrame(){}});
 return {app,ws,seat,node,gesture,recorded,wire,at:t=>{now=10000+t;}};
}

test('desktop advertises contact lifecycle through the normalized surface',()=>{
 assert.equal(findPad(normalizeSurface(trackpadSurface().surface).root).touchEvent,'trackpad-touch');
});
test('real phone state machine starts inertia at the final lift and stops it on a still contact',t=>{
 const c=fixture(t),g=c.gesture;
 g.begin(1,c.node,[0,0]);g.begin(2,c.node,[30,0]);
 for(let i=1;i<=6;i++){c.at(i*16);g.move(1,[0,i*12]);g.move(2,[30,i*12]);g.flush();}
 c.at(100);g.end(1);
 assert(!c.recorded.some(e=>e.momentumPhase===1));
 c.at(104);g.end(2);
 assert(c.recorded.some(e=>e.scrollPhase===4));assert(c.recorded.some(e=>e.momentumPhase===1));
 c.at(105);g.begin(3,c.node,[0,0]);
 assert.equal(c.recorded.filter(e=>e.action==='scroll').at(-1).momentumPhase,3);
 assert(!c.ws.frames.some(f=>f.type==='error'));g.cancel();
});
test('phone fractions and every packet of large batches pass the existing desktop limits',t=>{
 const c=fixture(t,'relative'),g=c.gesture;
 g.begin(1,c.node,[0,0]);g.move(1,[1000,-900]);g.flush();g.move(1,[1000.1,-900]);g.end(1);
 const moves=c.recorded.filter(e=>e.action==='move');
 assert(Math.abs(moves.reduce((n,e)=>n+e.x,0)-1700.17)<1e-7);
 assert.equal(moves.reduce((n,e)=>n+e.y,0),-1530);
 c.at(1000);g.begin(1,c.node,[0,0]);g.begin(2,c.node,[30,0]);g.move(1,[600,0]);g.move(2,[630,0]);g.flush();g.end(1);g.end(2);
 assert.equal(c.recorded.filter(e=>e.action==='scroll').reduce((n,e)=>n+e.x,0),340);
 assert(!c.ws.frames.some(f=>f.type==='error'));
});
test('tap then move holds before movement and cancellation releases exactly once',t=>{
 const c=fixture(t),g=c.gesture;
 g.begin(1,c.node,[0,0]);c.at(80);g.end(1);c.at(160);g.begin(2,c.node,[0,0]);c.at(170);g.move(2,[10,0]);g.flush();
 assert.equal(c.wire.filter(e=>e.event==='click'&&e.payload.down).length,2);
 const down=c.wire.findLastIndex(e=>e.event==='click'&&e.payload.down),move=c.wire.findLastIndex(e=>e.event==='pointer');
 assert(down<move);g.cancel();g.cancel();
 assert.equal(c.wire.filter(e=>e.event==='click'&&!e.payload.down).length,2);
 assert.equal(c.seat.systemMouse.size,0);
 assert(!c.ws.frames.some(f=>f.type==='error'));
});
