import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import {createRequire} from 'node:module';
import os from 'node:os';
import {createCompanion} from '../../runtime/bridge.mjs';
import {localIdentity} from '../../runtime/identity.mjs';
import {openPairings} from '../../runtime/pairings.mjs';
import {memoryPhoneSettings} from '../../runtime/phone-settings.mjs';
import {ALLOWED_KEYS} from '../../runtime/web/preset-model.mjs';
const require=createRequire(new URL('../../package.json',import.meta.url));
const {WebSocket}=require('ws');
export const root=process.env.DESKTOP_FIXES_QA_DIR || await fs.mkdtemp(path.join(os.tmpdir(),'desktop-fixes-'));
await fs.mkdir(path.join(root,'tmp'),{recursive:true});
export const pause=ms=>new Promise(r=>setTimeout(r,ms));
export async function until(fn,label='condition'){for(let i=0;i<200;i++){if(await fn())return;await pause(10);}throw Error('Timed out: '+label);}
const buttons=(...ids)=>Array.from({length:16},(_,i)=>ids.includes(i)?1:0);
let nextPort=49710;
async function availablePort(){for(let i=0;i<90;i++){if(nextPort>49799)nextPort=49710;const port=nextPort++;const server=net.createServer();const free=await new Promise(resolve=>{server.once('error',()=>resolve(false));server.listen(port,'127.0.0.1',()=>server.close(()=>resolve(true)));});if(free)return port;}throw Error('No free review ports');}
export async function setup(t,{ask=true,clock=Date.now,assets=false,pairingDirectory=null,remoteMethods={},helperOptions={}}={}){
 const dir=await fs.mkdtemp(path.join(root,'tmp','independent-')),tls=await localIdentity(dir),pairings=await openPairings(pairingDirectory),events=[],sockets=[];
 let remoteHandlers;
 const app=createCompanion({port:await availablePort(),tlsPort:await availablePort(),host:'127.0.0.1',tls,pairings,clock,startHelper:false,phoneSettings:memoryPhoneSettings({askNewPhones:ask}),platform:'darwin',asset:assets?key=>fs.readFile(new URL('../../runtime/'+key,import.meta.url)):async()=>Buffer.from('fixture'),readApps:async()=>[],readSteamLibrary:async()=>[],updates:{status:()=>({enabled:false,channel:'development'})},deckDirectory:dir,deckServiceOptions:{secrets:{read:async()=>'',save:async()=>''},lightOptions:{discover:async()=>[]}},onEvent:e=>events.push({...e,at:clock()}),remote:h=>{remoteHandlers=h;return {start(){},close(){},rotate(){},status:()=>({state:'off'}),view(){},feedback(){return true},remove(){},...remoteMethods}},...helperOptions});
 const address=await app.listen(),base=`http://127.0.0.1:${address.port}`;
 app.helperMessage({type:'capabilities',os:'macOS',gamepadEntitled:false,gamepadAvailable:false,pointerMode:'position',trackpadFeel:{trackingSpeed:.875,naturalScroll:false},supportedKeys:ALLOWED_KEYS});
 app.helperMessage({type:'system-permission',enabled:true});
 const api=async(body,token=app.ownerToken)=>{const r=await fetch(base+'/api/action',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,...await r.json()}};
 async function phone({secure=true,platform='ios',version='1.10.0',pairing,resume,remember,features,pairingUpdates,name='Review phone'}={}){
  const liveStatus=await(await fetch(base+'/api/status',{headers:{Authorization:'Bearer '+app.ownerToken}})).json();
  const frames=[],ws=new WebSocket(`${secure?'wss':'ws'}://127.0.0.1:${secure?address.tlsPort:address.port}/ws`,secure?{ca:tls.cert}:{});sockets.push(ws);
  ws.on('message',d=>{const f=JSON.parse(d);frames.push(f);if(f.type==='ping'&&ws.readyState===1)ws.send(JSON.stringify({v:1,type:'pong',at:f.at}));});ws.on('error',()=>{});
  await new Promise((r,j)=>{ws.once('open',r);ws.once('error',j)});
  ws.send(JSON.stringify({v:1,type:'hello',role:'player',room:app.room,token:new URLSearchParams(new URL(liveStatus.joinURL).hash.slice(1)).get('token'),name,app:{platform,version},...(features?{features}:{}),...(pairingUpdates?{pairingUpdates}:{}),...(pairing?{pairing}:{}),...(resume?{resume}:{}),...(remember?{remember:{device:remember,name,platform}}:{})}));
  await until(()=>frames.some(f=>['welcome','error'].includes(f.type)),'welcome/error');
  const welcome=frames.find(f=>f.type==='welcome'),id=welcome?.playerId;let seq=0;
  const frame=f=>ws.send(JSON.stringify({v:1,...f}));
  const input=(ids=[],axes=[0,0,0,0])=>frame({type:'input',seq:++seq,axes,buttons:buttons(...ids)});
  const event=(event,payload)=>frame({type:'event',event,payload});
  return {ws,frames,welcome,id,frame,input,event,seat:()=>app.seats.get(id)};
 }
 t.after(async()=>{for(const s of sockets)s.terminate();await app.close();await fs.writeFile(path.join(dir,'events.json'),JSON.stringify({events},null,2));});
 return {app,address,base,api,phone,events,pairings,dir,remote:()=>remoteHandlers};
}
