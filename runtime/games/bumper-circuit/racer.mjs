import {base,countdown,end,inputFor,movement,press,clamp,angleDiff,gamepadView,buttonEdges,phoneCue,connectGame,motionHelp} from './common.mjs';
import {renderGame} from '../../web/bumper-circuit-render.mjs';
import {bindConnections} from './connections.mjs';
// The seamless-network recipe: an away car waits in place (see connections.mjs).
export function connections(g,room,inputs){return bindConnections(g,room,inputs,'cars');}
const away=c=>c.connected===false||c.connection?.state==='reconnecting';

export const definition={
 bots:true,id:'bumper-circuit',name:'Bumper Circuit',genre:'Arcade racing',
 description:'Race three laps. Steer through the bends, press the pedals to speed up or brake, and use your boost on the straight.',
 players:'1–8',minPlayers:1,maxPlayers:8,privateView:'gamepad',duration:120,
 modes:['wheel','gamepad'],features:['tilt','rumble','lcd','sound','rpm','shift lights'],
 controls:{move:['stick.left','dpad'],gas:'trigger.right',brake:['trigger.left','face.east'],primary:'boost',
  drift:'face.west',cruise:'face.north',gearDown:'shoulder.left',gearUp:'shoulder.right',recover:'menu.select',pause:'menu.start'},
 instructions:{
  wheel:'Turn or drag the wheel to steer. GAS speeds up; BRAKE slows down. B boosts, A brakes, Y drifts and X holds your speed. + and − change gear. CENTER resets the wheel to straight ahead. The first finisher starts a 30-second countdown; anyone still racing is marked did not finish (DNF).',
  gamepad:'Left stick or D-pad steers. R2 speeds up; L2 or A brakes. B boosts, Y drifts and X holds your speed. L and R change gear. SELECT puts you back on the track and adds 2 seconds. START pauses your car. The first finisher starts a 30-second countdown; anyone still racing is marked did not finish (DNF).',
  keyboard:'Arrows or WASD steer. Hold E to speed up, or press Y to hold your speed. Q or Shift brakes. Space boosts; X drifts. R puts you back on the track and adds 2 seconds. Enter pauses. The first finisher starts a 30-second countdown; anyone still racing is marked did not finish (DNF).'
 }
};

const TRACK={cx:640,cy:360,rx:445,ry:240,width:110};
const CRUISE=235,BOOSTED=390,OFFROAD=115,GEAR_SPEED=[0,155,235,290];
const round=value=>Math.round(value*1000)/1000;

export function create(players,seed,options={}){
 const g=base(definition.id,players,seed),s=g.public;
 s.track=TRACK;s.laps=options.laps||3;s.limit=options.limit||120;s.bestLap=null;s.paused=false;s.effects=[];
 s.finishWindow=30;s.firstFinisher=null;s.finishDeadline=null;
 s.support={modes:definition.modes,features:definition.features,instructions:definition.instructions};
 s.cars=s.players.map((p,i)=>({...p,x:640-i%2*32,y:120+Math.floor(i/2)*30,angle:0,speed:0,lap:0,nextGate:1,
  boost:0,cooldown:0,finished:null,offroad:false,pedals:true,gas:0,brake:0,lapStart:0,lastLap:null,bestLap:null,
  gear:2,rpm:0,drift:false,cruise:false,connected:true,paused:false,retired:false,penalty:0,recovery:0,bumpCooldown:0,notice:null,
  skill:p.bot?Math.round((.9+g.rng()*.1)*1000)/1000:1}));
 return g;
}

// CPU racers chase a point ahead on the centre line. They use the same pedals as a person.
function botInput(car){
 const t=Math.atan2((car.y-TRACK.cy)/TRACK.ry,(car.x-TRACK.cx)/TRACK.rx)+.18;
 const x=TRACK.cx+TRACK.rx*Math.cos(t),y=TRACK.cy+TRACK.ry*Math.sin(t);
 const err=angleDiff(Math.atan2(y-car.y,x-car.x),car.angle),buttons=Array(16).fill(0);
 buttons[0]=Math.abs(err)<.24?1:0;buttons[7]=1;
 return {axes:[clamp(err*2.3,-1,1),0,0,0],buttons};
}
function notice(car,s,text){car.notice={text,until:s.time+1.5};}
function feedback(g,c,cue,low=.25,high=.15,durationMs=90){if(!c.bot)phoneCue(g,c.id,cue,{low,high,durationMs});}

function recover(g,c){
 const s=g.public;if(c.recovery>0||c.finished!==null)return;
 const angle=-Math.PI/2+(c.nextGate-1)*Math.PI/2;
 c.x=TRACK.cx+TRACK.rx*Math.cos(angle);c.y=TRACK.cy+TRACK.ry*Math.sin(angle);
 c.angle=Math.atan2(TRACK.ry*Math.cos(angle),-TRACK.rx*Math.sin(angle));
 c.speed=0;c.boost=0;c.offroad=false;c.penalty+=2;c.recovery=3;
 notice(c,s,'BACK ON TRACK +2S');feedback(g,c,'game.warning',.35,.15,140);
}
function finish(g,reason){
 const s=g.public,finished=s.cars.filter(c=>c.finished!==null).sort((a,b)=>a.finished-b.finished||a.id.localeCompare(b.id));
 const winners=finished.filter(c=>c.finished===finished[0]?.finished).map(c=>c.id);
 end(g,{reason:reason||(finished.length?'finish':'time'),winner:finished[0]?.id||null,winners,bestLap:s.bestLap,
  scores:s.cars.map(c=>({id:c.id,name:c.name,score:c.score,lap:c.lap,time:c.finished,bestLap:c.bestLap,penalty:c.penalty,retired:!!c.retired,dnf:c.finished===null}))
   .sort((a,b)=>b.lap-a.lap||(a.time??Infinity)-(b.time??Infinity)||a.id.localeCompare(b.id))});
 for(const c of s.cars)if(c.connected!==false&&!c.retired)feedback(g,c,winners.includes(c.id)?'game.win':'game.lose',.55,.25,240);
}

export function step(g,inputs,dt){
 const s=g.public;if(s.phase==='end')return;
 // Pause, cruise, recovery and gear changes are presses, not actions repeated at frame rate.
 for(const c of s.cars){
  if(c.bot||away(c)||c.retired||c.finished!==null)continue;
  const edge=buttonEdges(g,c.id,inputFor(inputs,c.id));
  if(edge(9)){c.paused=!c.paused;g.revision++;notice(c,s,c.paused?'CAR PAUSED':'CAR RESUMED');feedback(g,c,'ui.confirm',.15,.1,60);}
  if(c.paused)continue;
  if(edge(3)){c.cruise=!c.cruise;notice(c,s,c.cruise?'CRUISE ON':'CRUISE OFF');feedback(g,c,'ui.confirm',.14,.1,60);}
  const gear=c.gear;
  if(edge(4))c.gear=Math.max(1,c.gear-1);
  if(edge(5))c.gear=Math.min(3,c.gear+1);
  if(c.gear!==gear){notice(c,s,`GEAR ${c.gear}`);feedback(g,c,'game.dial',.18,.12,65);}
  if(edge(8)&&s.phase==='play')recover(g,c);
 }
 const humans=s.cars.filter(c=>!c.bot),active=humans.filter(c=>!c.retired);
 if(humans.length&&!active.length){finish(g,'left');return;}
 const driving=active.filter(c=>c.finished===null);
 s.paused=!!driving.length&&driving.every(c=>c.connected===false||c.paused);
 if(s.paused)return;
 if(s.phase==='countdown'){
  const before=Math.ceil(s.countdown);countdown(g,dt);
  if(Math.ceil(s.countdown)!==before)for(const c of s.cars)if(c.connected!==false&&!c.retired)feedback(g,c,s.phase==='play'?'game.ready':'game.countdown',.15,.1,65);
  return;
 }
 s.time+=dt;s.effects=s.effects.filter(effect=>(effect.life-=dt)>0);
 for(const c of s.cars){
  if(c.finished!==null||away(c)||c.paused||c.retired)continue;
  const input=c.bot?botInput(c):inputFor(inputs,c.id),steer=movement(input)[0];
  const pedal=clamp(input.buttons?.[7]||0,0,1),brake=clamp(input.buttons?.[6]||0,0,1);
  if(pedal>0||brake>0||press(input,1))c.cruise=false;
  c.gas=round(Math.max(pedal,c.cruise?1:0));c.brake=round(Math.max(brake,press(input,1)?1:0));c.drift=press(input,2);
  c.cooldown=Math.max(0,c.cooldown-dt);c.boost=Math.max(0,c.boost-dt);
  c.recovery=Math.max(0,c.recovery-dt);c.bumpCooldown=Math.max(0,c.bumpCooldown-dt);
  if(press(input)&&!c.cooldown&&!c.brake){c.boost=.55;c.cooldown=2.8;notice(c,s,'BOOST!');feedback(g,c,'game.boost',.4,.2,140);}
  const wasOffroad=c.offroad,radial=Math.hypot((c.x-TRACK.cx)/TRACK.rx,(c.y-TRACK.cy)/TRACK.ry);
  c.offroad=Math.abs(radial-1)>.19;
  if(c.offroad&&!wasOffroad&&c.speed>45){notice(c,s,'OFF ROAD: SLOW DOWN');feedback(g,c,'game.hit',.4,.22,120);}
  const maxSpeed=(c.offroad?OFFROAD:c.boost?BOOSTED:GEAR_SPEED[c.gear])*c.skill;
  const gas=(c.boost?Math.max(c.gas,.8):c.gas)*(1-c.brake),target=maxSpeed*gas*(c.drift?.72:1);
  c.speed+=(target-c.speed)*Math.min(1,dt*(target<c.speed?1.4:3.2));
  // Braking wins over boost and cruise, and the last few units settle to a complete stop.
  if(c.brake)c.speed=Math.max(0,c.speed-c.brake*520*dt);
  if(!gas&&c.speed<1)c.speed=0;
  c.rpm=round(clamp(c.speed/(GEAR_SPEED[c.gear]*c.skill),0,1));
  c.angle+=steer*2.5*dt*(.35+.65*Math.min(1.3,c.speed/CRUISE))*(c.drift?1.5:1);
  c.angle=Math.atan2(Math.sin(c.angle),Math.cos(c.angle));
  c.x=clamp(c.x+Math.cos(c.angle)*c.speed*dt,35,1245);c.y=clamp(c.y+Math.sin(c.angle)*c.speed*dt,35,685);
  const gateAngle=-Math.PI/2+c.nextGate*Math.PI/2;
  const gate={x:TRACK.cx+TRACK.rx*Math.cos(gateAngle),y:TRACK.cy+TRACK.ry*Math.sin(gateAngle)};
  if(Math.hypot(c.x-gate.x,c.y-gate.y)<105){
   c.nextGate++;
   if(c.nextGate===5){
    c.nextGate=1;c.lap++;
    const lapTime=Math.round((s.time-c.lapStart)*100)/100;c.lastLap=lapTime;c.lapStart=s.time;
    if(c.bestLap===null||lapTime<c.bestLap)c.bestLap=lapTime;
    if(s.bestLap===null||lapTime<s.bestLap.time)s.bestLap={id:c.id,name:c.name,time:lapTime};
    if(c.lap>=s.laps){c.finished=round(s.time+c.penalty);c.score=Math.max(100,Math.round(1000-c.finished*3));notice(c,s,`FINISH ${c.finished.toFixed(1)}S`);feedback(g,c,'game.unlock',.4,.2,180);}
    else{notice(c,s,c.lap===s.laps-1?'FINAL LAP!':`LAP ${c.lap+1}/${s.laps}`);feedback(g,c,'game.pickup',.3,.15,120);}
   }
  }
 }
 for(let i=0;i<s.cars.length;i++)for(let j=i+1;j<s.cars.length;j++){
  const a=s.cars[i],b=s.cars[j];
  if([a,b].some(c=>c.finished!==null||away(c)||c.paused||c.retired))continue;
  let dx=a.x-b.x,dy=a.y-b.y,d=Math.hypot(dx,dy);
  if(d>=31)continue;
  // Two cars can occupy exactly the same point after a recovery. Give them a stable normal.
  if(d<1e-8){dx=1;dy=0;d=1;}
  const push=(31-Math.hypot(a.x-b.x,a.y-b.y))/2;
  a.x+=dx/d*push;a.y+=dy/d*push;b.x-=dx/d*push;b.y-=dy/d*push;a.speed*=.97;b.speed*=.97;
  if(!a.bumpCooldown||!b.bumpCooldown){
   s.effects.push({kind:'bump',x:(a.x+b.x)/2,y:(a.y+b.y)/2,life:.35});
   for(const car of [a,b])if(!car.bumpCooldown){car.bumpCooldown=.55;notice(car,s,'BUMPER HIT');feedback(g,car,'game.hit',.5,.3,120);}
  }
 }
 const finished=s.cars.filter(c=>c.finished!==null).sort((a,b)=>(a.finished-a.penalty)-(b.finished-b.penalty));
 if(finished.length&&s.finishDeadline===null){
  const first=finished[0];s.firstFinisher={id:first.id,name:first.name,time:first.finished-first.penalty};
  s.finishDeadline=Math.min(s.limit,s.firstFinisher.time+s.finishWindow);
  for(const c of s.cars)if(c.connected!==false&&!c.retired)feedback(g,c,'game.warning',.45,.2,180);
 }
 const racing=s.cars.filter(c=>!c.retired),people=racing.filter(c=>!c.bot);
 // A solo racer never waits for the slowest CPU. A reserved seat can still resume mid-race.
 const peopleDone=people.length&&people.every(c=>c.finished!==null);
 if(racing.every(c=>c.finished!==null)||(peopleDone&&s.time-Math.max(...people.map(c=>c.finished-c.penalty))>3))finish(g,'finish');
 else if(s.time>=s.limit)finish(g,'time');
 else if(s.finishDeadline!==null&&s.time>=s.finishDeadline)finish(g,'finish-window');
 g.revision++;
}

export function event(g,id,event,payload={}){
 const c=g.public.cars.find(c=>c.id===id);if(!c||c.bot)return false;
 if(event==='connection'&&typeof payload.connected==='boolean'&&!c.retired){c.connected=payload.connected;g.revision++;return true;}
 if(event==='retire'&&!c.retired){c.retired=true;c.connected=false;g.revision++;return true;}
 return false;
}
export function view(g,id){
 const s=g.public,c=s.cars.find(c=>c.id===id),lap=Math.min((c?.lap||0)+1,s.laps),speed=Math.round(c?.speed||0);
 const prompts=['GAS TO SPEED UP','BRAKE TO SLOW DOWN','B TO BOOST','Y TO DRIFT','X HOLDS YOUR SPEED'];
 let message=c?.notice?.until>s.time?c.notice.text:prompts[Math.floor(s.time/3)%prompts.length];
 if(c?.connected===false)message='RECONNECT TO RACE';
 else if(c?.paused)message='START TO RESUME';
 else if(c?.finished!==null&&c?.finished!==undefined)message=`FINISH ${c.finished.toFixed(1)}S`;
 else if(s.phase==='end')message='DID NOT FINISH';
 else if(s.finishDeadline!==null)message=`FINISH IN ${Math.max(0,Math.ceil(s.finishDeadline-s.time))}S`;
 const lcd=[`LAP ${lap}/${s.laps} SPEED ${speed}`,`GEAR ${c?.gear||2} BOOST ${c?.cooldown>0?c.cooldown.toFixed(1)+'S':'READY'}`,message].map(line=>line.slice(0,20));
 return {...gamepadView(g,id,definition.instructions.wheel+' '+definition.instructions.gamepad),title:definition.name,completeControls:true,motion:'steering',modes:definition.modes,
  captions:{'stick.left':'Steer','trigger.right':'Gas','trigger.left':'Brake','face.south':'Boost','face.east':'Brake','face.west':'Drift','face.north':'Hold speed','shoulder.left':'Gear down','shoulder.right':'Gear up','menu.select':'Back +2s','menu.start':'Pause'},
  instruments:{lcd,rpm:c?.rpm||0,shift:!!c&&c.rpm>.86&&c.gear<3}};
}
export function connect(host,game,options){return connectGame(host,game,{definition,step,event,view},options);}
export function render(ctx,state,options={}){
 renderGame(ctx,state,options);
 if(state)motionHelp(ctx,state,definition,[
  'Phone: GAS / R2 speeds up; BRAKE / L2 slows down. B boosts. Y drifts. X holds your speed.',
  'First finisher starts a 30-second countdown. Anyone still racing is marked did not finish (DNF).',
  'Keyboard: E speeds up, arrows steer, Space boosts, Shift brakes, X drifts. Y holds your speed.'
 ],options);
}
