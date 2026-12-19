import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {setup, until, pause} from './support/desktop-review-fixture.mjs';
import {createPlayNow, isFirstPress} from '../runtime/play-now.mjs';
import {NEUTRAL} from '../runtime/sdk/src/controls.mjs';
import {WebSocket} from 'ws';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';

const status = async c => (await fetch(c.base+'/api/status', {headers:{Authorization:'Bearer '+c.app.ownerToken}})).json();
const open = (c,p) => c.api({action:'play-now-open',playerId:p.id});
async function owner(c,t){
  const ws=new WebSocket(c.base.replace('http:','ws:')+'/ws'),frames=[];
  t.after(()=>ws.terminate());ws.on('message',raw=>frames.push(JSON.parse(raw)));
  await new Promise((r,j)=>{ws.once('open',r);ws.once('error',j);});
  ws.send(JSON.stringify({v:1,type:'hello',role:'host',room:c.app.room,token:c.app.ownerToken}));
  await until(()=>frames.some(f=>f.type==='welcome'));return ws;
}
test('first press belongs to each approved seat; sticks count, noise and waiting input do not', async t => {
  let now=10000;
  const c=await setup(t,{ask:true,clock:()=>now}),p=await c.phone({remember:'first-minute',pairingUpdates:1});
  p.input([0]);await pause(25);assert.equal(p.seat().firstPressAt,null);
  assert.equal((await open(c,p)).status,409);
  await c.api({action:'let-in',playerId:p.id});
  p.input([],[.04,0,0,0]);await pause(25);assert.equal(p.seat().firstPressAt,null);
  p.input([],[.8,0,0,0]);await until(()=>p.seat().firstPressAt===10000);
  now=11000;p.input([0]);await pause(25);assert.equal(p.seat().firstPressAt,10000);
  await c.api({action:'first-minute-dismiss',playerId:p.id});assert(p.seat().firstMinuteDismissed);
  p.ws.terminate();await until(()=>!p.seat().ws);
  const again=await c.phone({pairing:p.frames.find(f=>f.type==='paired').pairing});
  assert.equal(again.id,p.id);assert.equal(again.seat().firstPressAt,10000);assert(again.seat().firstMinuteDismissed);
  await c.api({action:'ask-new-phones',enabled:false});const q=await c.phone();
  assert.equal(q.seat().firstPressAt,null);assert(!q.seat().firstMinuteDismissed);
  q.input([0]);await until(()=>q.seat().firstPressAt===11000);
  const state=await status(c);assert.equal(state.room.players.find(x=>x.id===p.id).firstPressAt,10000);
  assert(!isFirstPress(NEUTRAL()));
});

test('Play now consumes raw seats, accepts eight players, preserves progress and supports a full solo race', () => {
  const seat=i=>({id:'p'+(i+1),slot:i,name:'Player '+(i+1),approved:true,ws:{},neutral:false,input:NEUTRAL()});
  const seats=[seat(0)],race=createPlayNow(13);
  race.tick(seats,1/30);assert.equal(race.game.public.cars.length,3);
  assert.equal(race.game.public.cars.filter(c=>c.bot).length,2);
  for(let i=0;i<40;i++)race.tick(seats,1/30);
  const car=race.game.public.cars.find(c=>c.id==='p1'),x=car.x;
  seats[0].input.buttons[0]=1;seats[0].input.axes[0]=.65;
  for(let i=0;i<10;i++)race.tick(seats,1/30);
  assert(car.x>x);assert(car.angle>0);assert(car.cooldown>0,'raw A boosted the car');
  const before=car.x;seats.push(...Array.from({length:7},(_,i)=>seat(i+1)));race.tick(seats,1/30);
  assert.equal(race.game.public.cars.length,8);assert(!race.game.public.cars.some(c=>c.bot));assert(car.x>=before);
  seats[0].neutral=true;race.tick(seats,1/30);const stopped=car.x;race.tick(seats,1/30);assert.equal(car.x,stopped);
  seats[0].neutral=false;race.tick(seats,1/30);assert(car.x>stopped);
  race.tick(seats.slice(1),1/30);assert(!race.game.public.cars.some(c=>c.id==='p1'));
  const solo=createPlayNow(14),human=seat(0);
  for(let n=0;n<6000 && solo.game.public.phase!=='end';n++){
    const c=solo.game.public.cars.find(c=>c.id===human.id);
    if(c){const track=solo.game.public.track,theta=Math.atan2((c.y-track.cy)/track.ry,(c.x-track.cx)/track.rx)+.18;
      const desired=Math.atan2(track.cy+track.ry*Math.sin(theta)-c.y,track.cx+track.rx*Math.cos(theta)-c.x);
      human.input.axes[0]=Math.max(-1,Math.min(1,Math.atan2(Math.sin(desired-c.angle),Math.cos(desired-c.angle))*2.3));}
    solo.tick([human],1/30);solo.feedback();
  }
  assert.equal(solo.game.public.phase,'end');assert.equal(solo.game.public.cars.find(c=>c.id==='p1').lap,3);
  assert(solo.game.public.result.scores.find(c=>c.id==='p1').time>0);
});

test('the bridge suspends every desktop output class during Play now and restores saved modes on exit', async t => {
  const c=await setup(t,{ask:false});
  await owner(c,t);
  const phones=[];for(let i=0;i<8;i++)phones.push(await c.phone({features:['surface-keyboard-live','surface-quick']}));
  const [keys,mouse,keyboard,trackpad,deck,pad,system]=phones;
  c.app.helperMessage({type:'capabilities',os:'macOS',gamepadAvailable:true,gamepadEntitled:true});
  await c.api({action:'studio-select',playerId:keys.id,mode:'keys',id:'arrows'});
  await c.api({action:'studio-select',playerId:mouse.id,mode:'keys',id:'wasd'});
  await c.api({action:'controller',playerId:keyboard.id,kind:'keyboard'});
  await c.api({action:'controller',playerId:trackpad.id,kind:'trackpad'});
  await c.api({action:'controller',playerId:deck.id,kind:'deck',deckId:'browser'});
  await c.api({action:'studio-select',playerId:pad.id,mode:'gamepad',id:'gamepad'});
  await c.api({action:'allow-system',playerId:system.id,enabled:true});system.event('desktop-mode',{enabled:true});
  keys.input([0]);await until(()=>c.events.some(e=>e.key==='Space'&&e.down));
  assert.equal((await open(c,keys)).status,200);
  assert(c.events.some(e=>e.key==='Space'&&!e.down),'entry released a held key');
  const mark=c.events.length;
  for(const p of phones)p.input([0],[.6,0,0,0]);
  keyboard.event('keyboard-input',{deleteBefore:0,text:'must not type'});
  trackpad.event('pointer',{dx:20,dy:20});trackpad.event('click',{button:0,down:true});
  trackpad.event('scroll',{dx:0,dy:10});trackpad.event('trackpad-key',{key:'enter'});
  deck.event('deck-key',{page:'main',key:'new'});
  system.event('system',{action:'key',key:'Enter',down:true});system.event('system',{action:'move',x:20,y:20});
  await pause(80);
  assert(!c.events.slice(mark).some(e=>e.type==='system'),JSON.stringify(c.events.slice(mark)));
  assert(c.events.slice(mark).some(e=>e.type==='input'&&e.player===pad.seat().slot&&e.buttons[0]===1),'native pad still works');
  const current=await status(c);assert.equal(current.playNow.cars.length,8);
  assert.equal(c.app.view(keyboard.seat()).kind,'gamepad');assert.equal(c.app.view(keys.seat()).captions['face.south'],'Boost');
  assert.equal((await c.api({action:'play-now-close'})).status,200);
  const after=c.events.length;await pause(40);assert(!c.events.slice(after).some(e=>e.type==='system'&&e.down));
  assert.equal(c.app.view(keyboard.seat()).kind,'surface');
  assert.equal((await status(c)).playNow,null);
  keys.input([]);keys.input([0]);await until(()=>c.events.slice(after).some(e=>e.key==='Space'&&e.down));
});

test('Play now retires delayed actions and typing, and closing the last studio restores input',async t=>{
  let unblock,started=false;
  t.after(()=>unblock?.());
  const c=await setup(t,{ask:false,helperOptions:{startHelper:true,helper:'/fixture/recording-helper',
    spawnHelper(){const p=new EventEmitter();p.stdin=new PassThrough();p.stdout=new PassThrough();p.stderr=new PassThrough();p.exitCode=null;p.kill=()=>{p.exitCode=0;p.emit('exit',0);};p.stdin.on('finish',p.kill);p.stdin.on('data',()=>{});return p;},
    actionRunner:async(_action,ctx)=>{started=true;await new Promise(r=>unblock=r);return{ok:await ctx.native({type:'system',action:'key',key:'Escape',down:true})};}}});
  const p=await c.phone({features:['surface-keyboard-live']}),d=await c.phone();
  assert.equal((await open(c,p)).status,409,'a hidden race cannot start without a studio');
  const host=await owner(c,t);
  await c.api({action:'controller',playerId:p.id,kind:'keyboard'});
  await c.api({action:'controller',playerId:d.id,kind:'deck',deckId:'browser'});
  p.event('keyboard-input',{deleteBefore:0,text:'already sent'});
  await until(()=>c.events.some(e=>e.action==='edit'));
  const first=c.events.find(e=>e.action==='edit');
  p.event('keyboard-input',{deleteBefore:0,text:'queued'});
  d.event('deck-key',{page:'main',key:'new'});await until(()=>started);
  assert.equal((await open(c,p)).status,200);const mark=c.events.length;
  unblock();c.app.helperMessage({type:'typing-ack',typingId:first.typingId});
  await pause(50);assert(!c.events.slice(mark).some(e=>e.type==='system'));
  host.terminate();await until(async()=>(await status(c)).playNow===null);
  assert.equal(c.app.view(p.seat()).kind,'surface');
  p.event('keyboard-input',{deleteBefore:0,text:'fresh'});await until(()=>c.events.some(e=>e.action==='edit'&&e.text==='fresh'));
  assert(!c.events.some(e=>e.action==='edit'&&e.text==='queued'));
  assert(!c.events.some(e=>e.key==='Escape'&&e.down));
});
