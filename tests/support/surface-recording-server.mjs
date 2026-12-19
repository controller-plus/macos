// Real desktop runtime, real TLS and browser assets; the input helper only records.
// This opt-in fixture is used by the native SurfaceSwitchTyping tests too.
import fs from 'node:fs/promises';
import {appendFileSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {WebSocketServer} from 'ws';
const here=path.dirname(fileURLToPath(import.meta.url));
const option=(key,fallback)=>{const i=process.argv.indexOf(key);return i<0?fallback:process.argv[i+1]};
const port=Number(option('--port','49513'));
if(!Number.isInteger(port)||port<49500||port+2>49599)throw Error('Use three task ports within 49500–49599.');
const runtime=path.resolve(option('--runtime',path.join(here,'../../runtime')));
const {createCompanion}=await import(pathToFileURL(path.join(runtime,'bridge.mjs')));
const {localIdentity}=await import(pathToFileURL(path.join(runtime,'identity.mjs')));
const {openPairings}=await import(pathToFileURL(path.join(runtime,'pairings.mjs')));
const {openDecks}=await import(pathToFileURL(path.join(runtime,'decks.mjs')));
const stateDir=await fs.mkdtemp(path.join(os.tmpdir(),'cp-surface-recording-'));
const output=path.resolve(option('--log',stateDir));await fs.mkdir(output,{recursive:true});
const frames=[];let phase='baseline',mode='keyboard';
function record(direction,frame) {
  const entry={seq:frames.length,at:Date.now(),phase,direction,frame};frames.push(entry);
  appendFileSync(path.join(output,'wire.jsonl'),JSON.stringify(entry)+'\n');
}
class RecordingServer extends WebSocketServer {
  emit(name,...args) {
    if(name==='connection') {
      const ws=args[0],send=ws.send.bind(ws);
      ws.send=(data,...rest)=>{record('desktop-to-phone',typeof data==='string'?JSON.parse(data):{binary:Buffer.from(data).toString('hex')});return send(data,...rest)};
      ws.on('message',(data,binary)=>{
        record('phone-to-desktop',binary?{binary:Buffer.from(data).toString('hex')}:JSON.parse(data));
        setTimeout(async()=>{const p=app.seats.get(ws.seat);if(p&&!p.fixtureAssigned){p.fixtureAssigned=true;await choose(p.id,mode)}},25);
      });
    }
    return super.emit(name,...args);
  }
}
const tls=await localIdentity(stateDir),pairings=await openPairings(stateDir),decks=await openDecks(stateDir,{games:[]});
const app=createCompanion({port,tlsPort:port+1,host:'127.0.0.1',allowedHostnames:['10.0.2.2'],tls,pairings,decks,
  deckDirectory:stateDir,platform:'darwin',WebSocketServerImpl:RecordingServer,
  helper:process.execPath,helperArgs:[path.join(here,'recording-keyboard-helper.mjs'),path.join(output,'helper.jsonl')],
  asset:key=>fs.readFile(path.join(runtime,key)),onEvent:e=>record('desktop-to-helper',e),remote:null});
const address=await app.listen();
async function choose(playerId,kind) {
  return fetch(`http://127.0.0.1:${port}/api/action`,{method:'POST',headers:{Authorization:'Bearer '+app.ownerToken,'Content-Type':'application/json'},body:JSON.stringify({action:'controller',playerId,kind})}).then(r=>r.json());
}
const control=http.createServer(async(req,res)=>{
  const u=new URL(req.url,'http://localhost');
  if(u.pathname==='/phase'){phase=u.searchParams.get('name')||'baseline';mode=u.searchParams.get('mode')||'keyboard'}
  if(u.pathname==='/choose')for(const p of app.seats.values())if(p.ws)await choose(p.id,u.searchParams.get('mode')||'keyboard');
  const join=new URL(address.joinURL),host=u.searchParams.get('host');
  join.hostname=['127.0.0.1','localhost','10.0.2.2'].includes(host)?host:'127.0.0.1';join.port=String(port);
  res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({join:join.href,frames,phase,backend:app.getBackend()}));
});
await new Promise(resolve=>control.listen(port+2,'127.0.0.1',resolve));
console.log(`Recording fixture: control http://127.0.0.1:${port+2}/; logs ${output}`);
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,async()=>{control.close();await app.close();await fs.rm(stateDir,{recursive:true,force:true});process.exit()});
