import "./support/reserved-ports.mjs";
// Keep test listeners in the reserved local 47xxx range.
let nextTestPort = 47600;
const testPort = () => nextTestPort++;
import test from 'node:test';
import assert from 'node:assert/strict';
import {WebSocket} from 'ws';
import {createCompanion} from '../runtime/bridge.mjs';
import {Session} from '../runtime/sdk/src/client.mjs';
const wait=()=>new Promise(r=>setTimeout(r,25));
async function barrier(session) {
 const at=Date.now();await new Promise((resolve,reject)=>{
  const socket=session.socket,timer=setTimeout(()=>{socket.removeEventListener('message',read);reject(Error('No test pong'));},2000);
  function read(event){let f;try{f=JSON.parse(String(event.data));}catch{return;}if(f.type==='pong'&&f.at===at){clearTimeout(timer);socket.removeEventListener('message',read);resolve();}}
  socket.addEventListener('message',read);session.send({type:'ping',at});
 });
}

async function setup(t,secure=false,options={}){let tls=null;let Socket=WebSocket;if(secure){const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path');const {localIdentity}=await import('../runtime/identity.mjs');const dir=await fs.mkdtemp(path.join(os.tmpdir(),'tap-auth-test-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));tls=await localIdentity(dir);Socket=class extends WebSocket{constructor(url){super(url,{ca:tls.cert})}};}const events=[];const app=createCompanion({port: testPort(),tlsPort: testPort(),tls,host:'127.0.0.1',asset:async()=>Buffer.from('test'),startHelper:false,onEvent:f=>events.push(f),...options});const address=await app.listen();t.after(()=>app.close());return {app,events,address,Socket,endpoint:`${secure?'wss':'ws'}://127.0.0.1:${secure?address.tlsPort:address.port}/ws`,base:`http://127.0.0.1:${address.port}`};}
async function player(c){const q=new URL(c.address.joinURL),p=new URLSearchParams(q.hash.slice(1));const session=new Session({endpoint:c.endpoint,room:c.app.room,token:p.get('token'),WebSocketImpl:c.Socket||WebSocket,reconnect:false});await session.connect();return session;}
test('phone pairing, input normalization, release, rotating reconnect and owner-only actions',async t=>{const c=await setup(t),p=await player(c);t.after(()=>p.close());p.input({axes:[.5,0,0,0],buttons:[1,...Array(15).fill(0)]},true);await wait();assert(c.events.some(e=>e.type==='input'&&e.buttons[0]===1&&e.axes[0]>0));const ticket=p.resume;p.close();await wait();assert.equal(c.app.seats.get(p.playerId).input.buttons[0],0);const resumed=new Session({endpoint:c.endpoint,room:c.app.room,token:p.token,resume:ticket,WebSocketImpl:WebSocket,reconnect:false});await resumed.connect();t.after(()=>resumed.close());assert.notEqual(resumed.resume,ticket);assert.equal(resumed.playerId,p.playerId);const denied=await fetch(c.base+'/api/status');assert.equal(denied.status,403);const owner=await fetch(c.base+'/api/status',{headers:{Authorization:'Bearer '+c.app.ownerToken}});assert.equal(owner.status,200);const errors=[];resumed.on('error',e=>errors.push(e));resumed.event('system',{action:'key',key:'Enter',down:true});await barrier(resumed);assert.deepEqual(errors,[]);assert(!c.events.some(e=>e.type==='system'&&e.action==='key'));});
test('the QR contains only player authority and owner can revoke/rotate it',async t=>{const c=await setup(t),q=new URL(c.address.joinURL),token=new URLSearchParams(q.hash.slice(1)).get('token');const fake=new Session({endpoint:c.endpoint,room:c.app.room,token,role:'host',WebSocketImpl:WebSocket,reconnect:false});await assert.rejects(fake.connect(),/Desktop owner/);fake.close();const r=await fetch(c.base+'/api/action',{method:'POST',headers:{Authorization:'Bearer '+c.app.ownerToken,'Content-Type':'application/json'},body:JSON.stringify({action:'rotate'})});assert.equal(r.status,200);assert.notEqual(c.app.qrLink(),c.address.joinURL);const old=new Session({endpoint:c.endpoint,room:c.app.room,token,WebSocketImpl:WebSocket,reconnect:false});await assert.rejects(old.connect(),/current QR/);old.close();});
test('invalid input cannot reach the native helper, and foreign web origins are rejected',async t=>{const c=await setup(t),p=await player(c);t.after(()=>p.close());const error=new Promise(r=>p.on('error',r));p.send({type:'input',seq:2,axes:[8,0,0,0]});await error;assert(!c.events.some(e=>e.type==='input'));const response=await fetch(c.base+'/health',{headers:{Origin:'https://untrusted.example'}});assert.equal(response.status,403);});
test('desktop authorization is revoked when a live seat resumes elsewhere',async t=>{const c=await setup(t,true),p=await player(c);t.after(()=>p.close());await fetch(c.base+'/api/action',{method:'POST',headers:{Authorization:'Bearer '+c.app.ownerToken,'Content-Type':'application/json'},body:JSON.stringify({action:'allow-system',playerId:p.playerId,enabled:true})});assert.equal(c.app.seats.get(p.playerId).systemAllowed,true);const next=new Session({endpoint:c.endpoint,room:c.app.room,token:p.token,resume:p.resume,WebSocketImpl:c.Socket||WebSocket,reconnect:false});await next.connect();t.after(()=>next.close());assert.equal(c.app.seats.get(next.playerId).systemAllowed,false);assert.equal(c.app.seats.get(next.playerId).systemRequested,false);});
test('a silent socket is removed and its held input neutralized',async t=>{let now=1000;const events=[];const app=createCompanion({port: testPort(),host:'127.0.0.1',asset:async()=>Buffer.from('test'),startHelper:false,clock:()=>now,onEvent:e=>events.push(e)});const address=await app.listen();t.after(()=>app.close());const c={app,address,endpoint:`ws://127.0.0.1:${address.port}/ws`};const p=await player(c);t.after(()=>p.close());p.input({axes:[1,0,0,0],buttons:Array(16).fill(0)},true);await wait();now+=6000;await new Promise(r=>setTimeout(r,300));assert.equal(app.seats.get(p.playerId).ws,null);assert.equal(app.seats.get(p.playerId).input.axes[0],0);});
test('secure pairing advertises the exact certificate fingerprint and accepts a verified TLS socket',async t=>{
 const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path');const {localIdentity}=await import('../runtime/identity.mjs');const directory=await fs.mkdtemp(path.join(os.tmpdir(),'tap-tls-test-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));const identity=await localIdentity(directory);const app=createCompanion({port: testPort(),tlsPort: testPort(),tls:identity,host:'127.0.0.1',asset:async()=>Buffer.from('test'),startHelper:false});const address=await app.listen();t.after(()=>app.close());const params=new URLSearchParams(new URL(address.joinURL).hash.slice(1));assert.equal(params.get('pin'),identity.fingerprint);assert.equal(Number(params.get('tlsPort')),address.tlsPort);
 class TrustedSocket extends WebSocket {constructor(url){super(url,{ca:identity.cert})}}
 const player=new Session({endpoint:`wss://127.0.0.1:${address.tlsPort}/ws`,room:app.room,token:params.get('token'),WebSocketImpl:TrustedSocket,reconnect:false});await player.connect();t.after(()=>player.close());assert.equal(app.seats.get(player.playerId).ws.secure,true);
});

test('plain browser pairing cannot receive desktop-control authority',async t=>{const c=await setup(t),p=await player(c);t.after(()=>p.close());const r=await fetch(c.base+'/api/action',{method:'POST',headers:{Authorization:'Bearer '+c.app.ownerToken,'Content-Type':'application/json'},body:JSON.stringify({action:'allow-system',playerId:p.playerId,enabled:true})});assert.equal(r.status,409);assert.equal((await r.json()).error,'secure_phone_required');assert.equal(c.app.seats.get(p.playerId).systemAllowed,false);});
test('a browser phone presses game keys only after the owner picks a keyboard profile on the computer',async t=>{
 const c=await setup(t),p=await player(c);t.after(()=>p.close());
 const owner=body=>fetch(c.base+'/api/action',{method:'POST',headers:{Authorization:'Bearer '+c.app.ownerToken,'Content-Type':'application/json'},body:JSON.stringify(body)});
 const keys=()=>c.events.filter(e=>e.type==='system'&&e.action==='key');
 c.app.helperMessage({type:'system-permission',enabled:true});
 p.input({axes:[-1,0,0,0],buttons:Array(16).fill(0)},true);await wait();
 assert.equal(keys().length,0,'no keys before the owner chooses a keyboard profile');
 assert.equal((await owner({action:'mode',playerId:p.playerId,mode:'arrows'})).status,200);
 assert.equal(c.app.seats.get(p.playerId).gameKeysAllowed,true);
 assert(c.events.some(e=>e.type==='system-permission'&&e.enabled===true));
 p.input({axes:[-1,0,0,0],buttons:[1,...Array(15).fill(0)]},true);await wait();
 assert(keys().some(e=>e.key==='ArrowLeft'&&e.down===true));
 assert(keys().some(e=>e.key==='Space'&&e.down===true));
 assert.equal((await owner({action:'allow-system',playerId:p.playerId,enabled:true})).status,409,'full mouse and keyboard still need the encrypted native app');
 const errors=[];p.on('error',e=>errors.push(e));p.event('system',{action:'key',key:'KeyZ',down:true});await barrier(p);assert.deepEqual(errors,[]);
 assert(!keys().some(e=>e.key==='KeyZ'));
 await owner({action:'mode',playerId:p.playerId,mode:'gamepad'});
 assert.equal(c.app.seats.get(p.playerId).gameKeysAllowed,false);
 assert(c.events.some(e=>e.type==='system'&&e.action==='release'));
});

async function until(predicate) {
  for (let i = 0; i < 80; i++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.fail('Expected event did not arrive');
}
function ownerAction(c, body, token = c.app.ownerToken, origin) {
  return fetch(c.base + '/api/action', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token, 'Content-Type': 'application/json',
      ...(origin ? { Origin: origin } : {}),
    },
    body: JSON.stringify(body),
  });
}
const windowsMissing = {
  type: 'capabilities', os: 'Windows', vigemBus: 'missing',
  gamepadBackend: 'No gamepad driver installed', gamepadAvailable: false,
};

test('native rumble reaches only its phone, refreshes, and stops immediately at zero', async t => {
  const c = await setup(t), first = await player(c), second = await player(c);
  t.after(() => { first.close(); second.close(); });
  const received = [], other = [];
  first.on('feedback', f => received.push(f));
  second.on('feedback', f => other.push(f));
  first.input({ axes: [0,0,0,0], buttons: Array(16).fill(0) }, true);
  await until(() => !c.app.seats.get(first.playerId).neutral);
  c.app.helperMessage({ type: 'rumble', player: 0, low: 0.8, high: 0.3 });
  await until(() => received.filter(f => f.mode === 'rumble').length >= 2);
  for (const frame of received) {
    assert.equal(frame.type, 'feedback');
    assert.equal(frame.mode, 'rumble');
    assert.equal(frame.durationMs, 250);
    assert.equal(frame.low, 0.8);
    assert.equal(frame.high, 0.3);
  }
  assert.equal(other.length, 0);
  c.app.helperMessage({ type: 'rumble', player: 0, low: 0, high: 0 });
  await until(() => received.at(-1)?.mode === 'stop');
  assert.equal(received.at(-1).channel, 'vibration');
  const stoppedAt = received.length;
  await new Promise(resolve => setTimeout(resolve, 275));
  assert.equal(received.length, stoppedAt, 'no refresh after stop');
  assert.equal(c.app.seats.get(first.playerId).rumble, undefined);
});

test('rumble rejects invalid frames and stops on mode changes, device loss and disconnect', async t => {
  const c = await setup(t), p = await player(c), received = [];
  t.after(() => p.close());
  p.on('feedback', f => received.push(f));
  p.input({ axes: [0,0,0,0], buttons: Array(16).fill(0) }, true);
  await until(() => !c.app.seats.get(p.playerId).neutral);
  const seat = c.app.seats.get(p.playerId);
  for (const frame of [
    { player: -1, low: 1, high: 1 }, { player: 8, low: 1, high: 1 },
    { player: 0.5, low: 1, high: 1 }, { player: '0', low: 1, high: 1 },
    { player: 0, low: -0.1, high: 1 }, { player: 0, low: 1.1, high: 1 },
    { player: 0, low: '1', high: 1 }, { player: 0, low: 1, high: NaN },
  ]) c.app.helperMessage({ type: 'rumble', ...frame });
  await wait();
  assert.equal(received.length, 0);
  c.app.helperMessage({ type: 'rumble', player: 0, low: 1, high: 0 });
  await until(() => received.length === 1);
  // Coalesce rapid game updates rather than exhausting the phone's feedback budget.
  for (let i = 0; i < 20; i++) c.app.helperMessage({ type: 'rumble', player: 0, low: 0.5, high: 0.2 });
  assert.equal(seat.rumble.low, 0.5);
  await ownerAction(c, { action: 'mode', playerId: p.playerId, mode: 'arrows' });
  await until(() => received.at(-1)?.mode === 'stop');
  assert.equal(seat.rumble, undefined);
  c.app.helperMessage({ type: 'rumble', player: 0, low: 1, high: 1 });
  assert.equal(seat.rumble, undefined, 'keyboard profiles never receive gamepad rumble');
  await ownerAction(c, { action: 'mode', playerId: p.playerId, mode: 'gamepad' });
  p.input({ axes: [0,0,0,0], buttons: Array(16).fill(0) }, true);
  await until(() => !seat.neutral);
  c.app.helperMessage({ type: 'rumble', player: 0, low: 1, high: 1 });
  assert(seat.rumble);
  c.app.helperMessage({ type: 'device', player: 0, created: false });
  assert.equal(seat.rumble, undefined);
  c.app.helperMessage({ type: 'rumble', player: 0, low: 1, high: 1 });
  assert(seat.rumble);
  p.close();
  await until(() => !seat.ws);
  assert.equal(seat.rumble, undefined);
  c.app.helperMessage({ type: 'rumble', player: 0, low: 1, high: 1 });
  assert.equal(seat.rumble, undefined, 'disconnected slots cannot retain motor state');
});

test('a silent phone is neutralized and loses ongoing rumble', async t => {
  let now = 10000;
  const c = await setup(t, false, { clock: () => now }), p = await player(c);
  t.after(() => p.close());
  const received = [];
  p.on('feedback', f => received.push(f));
  p.input({ axes: [0,0,0,0], buttons: Array(16).fill(0) }, true);
  await until(() => !c.app.seats.get(p.playerId).neutral);
  c.app.helperMessage({ type: 'rumble', player: 0, low: 1, high: 0 });
  now += 1100;
  await until(() => c.app.seats.get(p.playerId).neutral);
  await until(() => received.at(-1)?.mode === 'stop');
  assert.equal(c.app.seats.get(p.playerId).rumble, undefined);
});

test('driver installation requires the local Windows owner and is never a phone action', async t => {
  let installs = 0, finish;
  const c = await setup(t, false, {
    platform: 'win32',
    installDriver: () => { installs++; return new Promise(resolve => { finish = resolve; }); },
  });
  c.app.helperMessage(windowsMissing);
  const p = await player(c);
  t.after(() => p.close());
  const body = { action: 'install-xbox-driver' };
  assert.equal((await ownerAction(c, body, 'wrong')).status, 403);
  assert.equal((await ownerAction(c, body, p.token)).status, 403);
  assert.equal((await ownerAction(c, body, c.app.ownerToken, 'https://untrusted.example')).status, 403);
  const errors=[];p.on('error',e=>errors.push(e));
  p.event('install-xbox-driver', {});
  p.send({ type: 'command', command: 'install-xbox-driver' });
  await barrier(p);assert.deepEqual(errors,[]);
  assert.equal(installs, 0);
  const installing = ownerAction(c, { ...body, path: 'untrusted.exe', args: ['untrusted'] });
  await until(() => installs === 1);
  assert.equal(c.app.getBackend().driverInstall, 'installing');
  assert.equal((await ownerAction(c, body)).status, 409);
  finish({ restartRequired: false });
  assert.equal((await installing).status, 200);
  assert.equal(installs, 1);
  assert.equal(c.app.getBackend().driverInstall, 'finished');
  assert(c.events.some(f => f.type === 'probe'));
  c.app.helperMessage({ ...windowsMissing, vigemBus: 'ready', gamepadAvailable: true, gamepadBackend: 'Xbox 360 (ViGEmBus)' });
  assert.equal((await ownerAction(c, body)).status, 409);
});

test('install action rejects other platforms and reports cancellation or restart without losing re-probe', async t => {
  let installs = 0;
  const mac = await setup(t, false, { platform: 'darwin', installDriver: async () => { installs++; } });
  mac.app.helperMessage(windowsMissing); // A helper frame cannot spoof the host platform.
  assert.equal((await ownerAction(mac, { action: 'install-xbox-driver' })).status, 400);
  assert.equal(installs, 0);
  const win = await setup(t, false, { platform: 'win32', installDriver: async () => { throw new Error('cancelled'); } });
  win.app.helperMessage(windowsMissing);
  const response = await ownerAction(win, { action: 'install-xbox-driver' });
  assert.equal(response.status, 500);
  assert.equal(win.app.getBackend().driverInstall, 'failed');
  assert(win.events.some(f => f.type === 'probe'));
  const reboot = await setup(t, false, { platform: 'win32', installDriver: async () => ({ restartRequired: true }) });
  reboot.app.helperMessage(windowsMissing);
  assert.equal((await ownerAction(reboot, { action: 'install-xbox-driver' })).status, 200);
  assert.equal(reboot.app.getBackend().driverInstall, 'restart-required');
});

test('a failed Xbox slot does not disable other slots and a successful re-probe clears the failure', async t => {
  const c = await setup(t), p = await player(c), other = await player(c);
  t.after(() => { p.close(); other.close(); });
  c.app.helperMessage({ ...windowsMissing, vigemBus: 'ready', gamepadAvailable: true });
  c.app.helperMessage({ type: 'error', code: 'gamepad_create_failed', player: 0 });
  assert.equal(c.app.getBackend().gamepadAvailable, true);
  p.input({ axes: [1,0,0,0], buttons: Array(16).fill(0) }, true);
  other.input({ axes: [1,0,0,0], buttons: Array(16).fill(0) }, true);
  await until(() => c.events.some(f => f.type === 'input' && f.player === 1));
  assert(!c.events.some(f => f.type === 'input' && f.player === 0));
  c.app.helperMessage({ ...windowsMissing, vigemBus: 'ready', gamepadAvailable: true });
  p.input({ axes: [1,0,0,0], buttons: Array(16).fill(0) }, true);
  await until(() => c.events.some(f => f.type === 'input' && f.player === 0));
  assert.equal(c.app.getBackend().error, undefined);
});
test('wire format 1: binary input reaches the helper, refreshes keep a held button held, and JSON phones still work',async t=>{
 const c=await setup(t),p=await player(c);t.after(()=>p.close());
 assert.equal(p.wire,true,'the desktop accepts binary input');
 p.input({axes:[0,0,0,0],buttons:[0,1,...Array(14).fill(0)]});await wait();
 assert(c.events.some(e=>e.type==='input'&&e.buttons[1]===1));
 await new Promise(r=>setTimeout(r,1400));
 assert.equal(c.app.seats.get(p.playerId).input.buttons[1],1,'the held button outlives the one-second release');
 const q=new URLSearchParams(new URL(c.address.joinURL).hash.slice(1));
 const old=new Session({endpoint:c.endpoint,room:c.app.room,token:q.get('token'),WebSocketImpl:WebSocket,reconnect:false,wire:false});await old.connect();t.after(()=>old.close());
 assert.equal(old.wire,false);
 old.input({axes:[0,0,0,0],buttons:[0,0,1,...Array(13).fill(0)]});await wait();
 assert(c.events.some(e=>e.type==='input'&&e.buttons[2]===1),'JSON input still reaches the helper');
});

test('a phone wheel turn reaches the virtual gamepad unchanged, however small', async t => {
  // The phone has already applied its own dead zone and smoothing; the bridge must not add one.
  const c = await setup(t), p = await player(c);
  t.after(() => p.close());
  // Axes travel at the wire's 1/127 resolution; the old 12% dead zone gave -0.356 and 0 here.
  const last = () => c.events.filter(e => e.type === 'input').at(-1);
  const near = (a, b) => assert(Math.abs(a - b) <= 1 / 127, `${a} != ${b}`);
  p.input({ axes: [-0.433, 0, 0, 0], buttons: Array(16).fill(0) }, true);
  await wait();
  near(last().axes[0], -0.433);
  p.input({ axes: [0.04, 0, 0, 0], buttons: Array(16).fill(0) }, true);
  await wait();
  near(last().axes[0], 0.04);
  assert(last().axes[0] > 0);
});
test('the input test on the computer sees changes live and always the final state', async t => {
  const c = await setup(t), p = await player(c);
  t.after(() => p.close());
  const host = new Session({ endpoint: c.endpoint, room: c.app.room, token: c.app.ownerToken, role: 'host', WebSocketImpl: WebSocket, reconnect: false });
  await host.connect();
  t.after(() => host.close());
  const seen = [];
  host.on('input-monitor', f => { if (f.player === p.playerId) seen.push({ y: f.axes[1], at: Date.now() }); });
  // Push the stick up in 20 steps 4 ms apart, then let go, as a fast thumb does.
  for (let i = 1; i <= 20; i++) {
    p.input({ axes: [0, -i / 20, 0, 0], buttons: Array(16).fill(0) }, true);
    await new Promise(r => setTimeout(r, 4));
  }
  p.input({ axes: [0, 0, 0, 0], buttons: Array(16).fill(0) }, true);
  await new Promise(r => setTimeout(r, 120));
  assert(seen.length >= 4, 'the test screen updated ' + seen.length + ' times for 21 changes');
  assert.equal(seen.at(-1).y, 0, 'the released stick shows released');
});
test('the input test shows a phone that leaves as released', async t => {
  const c = await setup(t), p = await player(c);
  const host = new Session({ endpoint: c.endpoint, room: c.app.room, token: c.app.ownerToken, role: 'host', WebSocketImpl: WebSocket, reconnect: false });
  await host.connect();
  t.after(() => host.close());
  const seen = [];
  host.on('input-monitor', f => { if (f.player === p.playerId) seen.push(f.axes[1]); });
  p.input({ axes: [0, -1, 0, 0], buttons: Array(16).fill(0) }, true);
  await new Promise(r => setTimeout(r, 60));
  assert.equal(seen.at(-1), -1);
  p.close();
  await new Promise(r => setTimeout(r, 200));
  assert.equal(seen.at(-1), 0, 'a phone that left shows released');
});
