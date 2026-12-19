// Replay an additive appearance report through a real host socket. Consumers can supply a
// released SDK host or desktop companion; the handshake and input stay protocol version 1.
import {WebSocket} from 'ws';
export async function replayLookSettings({endpoint,room,token,settings,timeoutMs=3000}) {
 const socket=new WebSocket(endpoint),frames=[];
 socket.on('message',raw=>{try{frames.push(JSON.parse(String(raw)));}catch{}});
 const wait=async check=>{const end=Date.now()+timeoutMs;while(Date.now()<end){const value=check();if(value)return value;await new Promise(r=>setTimeout(r,10));}throw Error('Settings replay timed out');};
 try{
  await new Promise((resolve,reject)=>{socket.once('open',resolve);socket.once('error',reject);});
  socket.send(JSON.stringify({v:1,type:'hello',role:'player',room,token,name:'Settings replay',app:{platform:'web',version:'0.9.0'},capabilities:['input.touch']}));
  const welcome=await wait(()=>frames.find(f=>f.type==='welcome'));
  // A host without settings negotiation never receives settings extensions.
  if(welcome.settings===1)socket.send(JSON.stringify({v:1,type:'settings',settings}));
  socket.send(JSON.stringify({v:1,type:'input',seq:1,axes:[0,0,0,0],buttons:[1,...Array(15).fill(0)]}));
  socket.send(JSON.stringify({v:1,type:'ping',at:918273}));await wait(()=>frames.some(f=>f.type==='pong'&&f.at===918273));
  return {playerId:welcome.playerId,settingsSent:welcome.settings===1,frames,errors:frames.filter(f=>f.type==='error')};
 }finally{socket.terminate();}
}
