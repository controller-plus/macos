// Opt-in native integration fixture: temporary state, loopback/LAN test ports,
// a Node recording helper, and no system input or public service.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {WebSocketServer} from 'ws';
import {createCompanion} from '../../runtime/bridge.mjs';
import {localIdentity} from '../../runtime/identity.mjs';
import {openPairings} from '../../runtime/pairings.mjs';
import {openDecks} from '../../runtime/decks.mjs';
import {memoryPhoneSettings} from '../../runtime/phone-settings.mjs';
const out=path.resolve(process.argv[2] || '.local/integrate-truth');await fs.mkdir(out,{recursive:true});
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cp-integrate-'));process.env.CONTROLLER_PLUS_STATE_DIR=dir;
const runtime=path.resolve('runtime'), frames=[];let app,pairings,serial=0,sockets=0;
const settings=memoryPhoneSettings({askNewPhones:true});
const clean=value=>JSON.parse(JSON.stringify(value,(k,v)=>['token','secret','resume','pairingCode'].includes(k)?'[fixture credential]':v));
function record(direction,frame){if(frames.length>=12000)throw Error('Recording fixture exceeded its frame limit');frames.push({at:Date.now(),direction,frame:clean(frame)});}
class Recorder extends WebSocketServer {
 emit(name,...args){if(name==='connection'){sockets++;const ws=args[0],send=ws.send;ws.send=function(raw,...rest){try{record('desktop-to-phone',JSON.parse(String(raw)))}catch{record('desktop-to-phone',{binary:true})}return send.call(this,raw,...rest)};ws.on('message',raw=>{try{record('phone-to-desktop',JSON.parse(String(raw)))}catch{record('phone-to-desktop',{binary:true})}});ws.on('close',(code,reason)=>record('close',{code,reason:String(reason)}));}return super.emit(name,...args)}
}
async function start(){const tls=await localIdentity(dir);pairings=await openPairings(dir);const decks=await openDecks(dir,{games:[]});
 app=createCompanion({port:49660,tlsPort:49661,host:'0.0.0.0',allowedHostnames:['10.0.2.2'],tls,pairings,decks,phoneSettings:settings,platform:'darwin',computer:{name:'Integration computer',os:'macOS'},WebSocketServerImpl:Recorder,
 helper:process.execPath,helperArgs:[path.resolve('tests/support/recording-keyboard-helper.mjs'),path.join(out,'helper.jsonl')],asset:key=>fs.readFile(path.join(runtime,key)),remote:null,onEvent:f=>record('desktop-to-helper',f)});
 await app.listen();serial++;
}
await start();
async function action(body){const r=await fetch('http://127.0.0.1:49660/api/action',{method:'POST',headers:{Authorization:'Bearer '+app.ownerToken,'Content-Type':'application/json'},body:JSON.stringify(body)});if(!r.ok)throw Error(JSON.stringify(await r.json()));return r.json();}
const control=http.createServer(async(req,res)=>{try{const u=new URL(req.url,'http://local');const live=()=>[...app.seats.values()].filter(p=>p.ws);let result={ok:true};
 if(u.pathname==='/config'){const join=new URL(app.qrLink());join.hostname=u.searchParams.get('android')==='1'?'10.0.2.2':'127.0.0.1';result={join:join.href,sockets,serial};}
 if(u.pathname==='/state')result={sockets,serial,seats:[...app.seats.values()].map(p=>({id:p.id,name:p.name,approved:p.approved,paired:!!p.pairingId,kind:app.view(p).surface?.id || app.view(p).kind,connected:!!p.ws})),frames};
 if(u.pathname==='/approve')for(const p of live())if(!p.approved)await action({action:'let-in',playerId:p.id});
 if(u.pathname==='/choose')for(const p of live())await action({action:'controller',playerId:p.id,kind:u.searchParams.get('kind') || 'keyboard'});
 if(u.pathname==='/disconnect')for(const p of live())p.ws.terminate();
 if(u.pathname==='/restart'){await app.close();await pairings.flush();await start();}
 if(u.pathname==='/reset'){await app.close();await pairings.flush();await fs.rm(dir,{recursive:true,force:true});await fs.mkdir(dir);await start();sockets=0;frames.length=0;}
 if(u.pathname==='/marker')record('marker',{label:u.searchParams.get('label')});
 if(u.pathname==='/save'){await fs.writeFile(path.join(out,'wire.jsonl'),frames.map(f=>JSON.stringify(f)).join('\n')+'\n');await fs.writeFile(path.join(out,'result.json'),JSON.stringify({sockets,serial,frames},null,2));}
 res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(result));
 }catch(e){res.writeHead(500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:e.message}));}});
await new Promise(r=>control.listen(49662,'0.0.0.0',r));console.log('READY http://127.0.0.1:49662');
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,async()=>{await fs.writeFile(path.join(out,'wire.jsonl'),frames.map(f=>JSON.stringify(f)).join('\n')+'\n');await fs.writeFile(path.join(out,'result.json'),JSON.stringify({sockets,serial,frames},null,2));await app.close();await pairings.flush();control.closeAllConnections();await new Promise(r=>control.close(r));await fs.rm(dir,{recursive:true,force:true});process.exit(0)});
