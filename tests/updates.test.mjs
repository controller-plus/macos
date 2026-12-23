import "./support/reserved-ports.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { gzipSync, deflateRawSync } from 'node:zlib';
import { compareVersions, parseVersion, validateManifest, updateSource, directBuild, MAX_MANIFEST, MAX_DOWNLOAD, fetchManifest, response, saveDownload } from '../runtime/update-network.mjs';
import { unpackArchive, safeEntry } from '../runtime/update-archive.mjs';
import { inspectInstall, validateUnpacked, installPlan, handoff, privateDirectory, normalizeReplacement } from '../runtime/update-install.mjs';
import { createUpdater, CHECK_INTERVAL, OFFER_FRESH, START_DELAY } from '../runtime/updates.mjs';
import { createCompanion } from '../runtime/bridge.mjs';
const source = updateSource('https://controller.plus', {});
const build = { version: '1.3.1', target: 'darwin-arm64', channel: 'direct' };
const manifest = () => ({ version: '1.4.0', files: [{ kind: build.target, url: '/downloads/app.zip', bytes: 100, sha256: 'a'.repeat(64) }] });
const validate = m => validateManifest(JSON.stringify(m), build, source);
const sha = b => createHash('sha256').update(b).digest('hex');
async function temporary(t) { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'controller-update-test-')); t.after(() => fs.rm(dir, { recursive: true, force: true })); return dir; }

test('SemVer compares numeric components, prereleases and build metadata without precision loss', () => {
  const ordered = ['0.9.9', '1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '1.3.9', '1.3.10', '1.10.0', '2.0.0', '9007199254740993000.0.0'];
  for (let i = 1; i < ordered.length; i++) { assert.equal(compareVersions(ordered[i], ordered[i-1]), 1); assert.equal(compareVersions(ordered[i-1], ordered[i]), -1); }
  assert.equal(compareVersions('1.0.0+one', '1.0.0+two'), 0);
  for (const value of [null, 2, '', '1.0', 'v1.0.0', '01.0.0', '1.0.0-01', '1.0.0-a..b', '1.0.0\n', '1.0.0+']) assert.throws(() => parseVersion(value));
});
test('manifest selects exactly one target, validates types, limits and semantic versions', () => {
  assert.equal(validate(manifest()).version, '1.4.0');
  for (const version of ['1.3.0', '1.3.1', '1.3.1+build', '1.3.1-beta']) assert.equal(validate({ ...manifest(), version }), null);
  for (const raw of ['{bad', 'null', '[]', 'x'.repeat(MAX_MANIFEST+1)]) assert.throws(() => validateManifest(raw, build, source));
  for (const patch of [{version:2}, {version:'1.04.0'}, {files:{}}, {files:[null]}, {files:[]}, {files:[...manifest().files, ...manifest().files]}]) assert.throws(() => validate({ ...manifest(), ...patch }));
  for (const patch of [{bytes:'100'}, {bytes:0}, {bytes:-1}, {bytes:0.5}, {bytes:MAX_DOWNLOAD+1}, {sha256:'g'.repeat(64)}, {sha256:42}, {kind:'linux-x64'}]) { const m=manifest(); Object.assign(m.files[0],patch); assert.throws(() => validate(m)); }
});
test('download URLs cannot escape the configured HTTPS download directory or redirect credentials', () => {
  for (const url of ['https://evil.example/downloads/app.zip', 'http://controller.plus/downloads/app.zip', '//evil.example/downloads/app.zip', 'https://controller.plus.evil.test/downloads/app.zip', 'https://user@controller.plus/downloads/app.zip', '/download/app.zip', '/downloads/../app.zip', '/downloads/%2e%2e/app.zip', '/downloads/app.zip?next=1', '/downloads/app.zip#token', '/downloads/\\evil.zip', '/downloads/app.exe', 42]) { const m = manifest(); m.files[0].url = url; assert.throws(() => validate(m), String(url)); }
  const m=manifest(); m.files[0].url='https://controller.plus/downloads/app.zip'; assert.equal(validate(m).url,m.files[0].url);
});
test('only a matching direct build checks; Steam, development, wrong arch and malformed build metadata do not', async () => {
  assert(directBuild(build, 'darwin', 'arm64'));
  for (const info of [null, {}, {...build, channel:'steam'}, {...build,channel:'unknown'}, {...build,target:'darwin-x64'}, {...build,version:'bad'}]) {
    let calls=0;
    const u=createUpdater({build:info,platform:'darwin',arch:'arm64',getManifest:()=>{ calls++; throw Error('must not fetch'); }});
    await u.start(); await u.check(true); assert.equal(await u.install(),false); await u.close(); assert.equal(calls,0); assert.equal(u.status().enabled,false);
  }
});
test('HTTP test overrides require an explicit local environment opt-in AND a numeric loopback 47xxx URL', () => {
  const url='http://127.0.0.1:47950/downloads.json';
  assert.equal(updateSource(source.origin,{CONTROLLER_PLUS_UPDATE_TEST_URL:url}).test,false);
  assert.equal(updateSource(source.origin,{CONTROLLER_PLUS_UPDATE_TEST:'1'}).test,false);
  assert.equal(updateSource(source.origin,{CONTROLLER_PLUS_UPDATE_TEST:'1',CONTROLLER_PLUS_UPDATE_TEST_URL:url}).manifestURL,url);
  for (const url of ['http://example.com:47950/downloads.json','http://localhost:47950/downloads.json','http://127.0.0.1:47800/downloads.json','http://127.0.0.1:8080/downloads.json','http://127.0.0.1:47950/other','http://127.0.0.1:47950/downloads.json?x=1']) assert.throws(()=>updateSource(source.origin,{CONTROLLER_PLUS_UPDATE_TEST:'1',CONTROLLER_PLUS_UPDATE_TEST_URL:url}));
});
test('checks start after 15 seconds, repeat every six hours, deduplicate and remain quiet on automatic failure', async () => {
  const scheduled=[], cleared=[], timers={setTimeout:(fn,ms)=>{scheduled.push({fn,ms});return 1;},setInterval:(fn,ms)=>{scheduled.push({fn,ms});return 2;},clearTimeout:x=>cleared.push(x),clearInterval:x=>cleared.push(x)};
  let finish,calls=0; const logs=[];
  const u=createUpdater({build,platform:'darwin',arch:'arm64',timers,log:x=>logs.push(x),getManifest:()=>{calls++;return new Promise(r=>finish=r);}});
  await u.start(); assert.deepEqual(scheduled.map(x=>x.ms),[START_DELAY,CHECK_INTERVAL]);
  const first=u.check(),second=u.check(true); assert.equal(calls,1); finish(JSON.stringify(manifest())); await Promise.all([first,second]); assert.equal(u.status().phase,'available');
  const check=u.check(); finish('bad json'); await check; assert.equal(u.status().phase,'available'); assert.equal(u.status().message,''); assert.equal(logs.length,1);
  const manual=u.check(true); finish('bad json'); await manual; assert.match(u.status().message,/Could not check/);
  await u.close(); assert.deepEqual(cleared,[1,2]);
});
test('HTTP fetch enforces status, no redirects, streaming cap, timeout and sends no identifiers', async t => {
  let mode='ok', seen;
  const server=http.createServer((req,res)=>{seen={url:req.url,headers:req.headers}; if(mode==='redirect'){res.writeHead(302,{Location:'/downloads/app.zip'});res.end();}else if(mode==='large'){res.writeHead(200);res.end(Buffer.alloc(MAX_MANIFEST+1));}else if(mode==='length'){res.writeHead(200,{'Content-Length':MAX_MANIFEST+1});res.flushHeaders();}else if(mode==='timeout'){}else res.end(JSON.stringify(manifest()));});
  await new Promise(r=>server.listen(47950,'127.0.0.1',r)); t.after(()=>{server.closeAllConnections(); return new Promise(r=>server.close(r));});
  const local=updateSource(source.origin,{CONTROLLER_PLUS_UPDATE_TEST:'1',CONTROLLER_PLUS_UPDATE_TEST_URL:'http://127.0.0.1:47950/downloads.json'});
  assert.equal(JSON.parse(await fetchManifest(local)).version,'1.4.0'); assert.equal(seen.url,'/downloads.json');
  assert.deepEqual(Object.keys(seen.headers).sort(),['accept','connection','host']);
  for (const next of ['redirect','large','length']) {mode=next;await assert.rejects(fetchManifest(local));}
  mode='timeout'; await assert.rejects(response(local.manifestURL,{source:local,timeout:30}),/timeout/);
  assert.throws(()=>response('http://example.com/downloads.json'),/https_required/);
});
test('download streams bytes, verifies SHA-256 and exact size, and deletes rejected files', async t => {
  const dir=await temporary(t), data=Buffer.from('download payload'), offer={bytes:data.length,sha256:sha(data)};
  const sizes=[]; await saveDownload(Readable.from([data.subarray(0,3),data.subarray(3)]),path.join(dir,'good'),offer,n=>sizes.push(n)); assert.deepEqual(sizes,[3,data.length]); assert.equal(await fs.readFile(path.join(dir,'good'),'utf8'),data.toString());
  for (const [i,patch] of [{bytes:data.length-1},{bytes:data.length+1},{sha256:'0'.repeat(64)}].entries()) { const file=path.join(dir,'bad'+i); await assert.rejects(saveDownload(Readable.from([data]),file,{...offer,...patch})); await assert.rejects(fs.stat(file),{code:'ENOENT'}); }
  const stream=Readable.from([data]); stream.headers={'content-length':'999'}; await assert.rejects(saveDownload(stream,path.join(dir,'length'),offer),/size_mismatch/);
});

// Minimal real ZIP and tar fixtures, including hostile metadata, with no tool dependencies.
function crc32(bytes) {let crc=0xffffffff;for(const b of bytes){crc^=b;for(let i=0;i<8;i++)crc=(crc>>>1)^(crc&1?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
function zip(rows) {
  const local=[],central=[];let offset=0;
  for(const [name,raw,mode=0o100755] of rows){const data=Buffer.from(raw),n=Buffer.from(name),compressed=deflateRawSync(data),h=Buffer.alloc(30),c=Buffer.alloc(46);h.writeUInt32LE(0x04034b50);h.writeUInt16LE(20,4);h.writeUInt16LE(8,8);h.writeUInt32LE(crc32(data),14);h.writeUInt32LE(compressed.length,18);h.writeUInt32LE(data.length,22);h.writeUInt16LE(n.length,26);c.writeUInt32LE(0x02014b50);c.writeUInt16LE(0x314,4);c.writeUInt16LE(20,6);c.writeUInt16LE(8,10);c.writeUInt32LE(crc32(data),16);c.writeUInt32LE(compressed.length,20);c.writeUInt32LE(data.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE((mode*65536)>>>0,38);c.writeUInt32LE(offset,42);local.push(h,n,compressed);central.push(c,n);offset+=h.length+n.length+compressed.length;}
  const cd=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(rows.length,8);end.writeUInt16LE(rows.length,10);end.writeUInt32LE(cd.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...local,cd,end]);
}
function tar(rows) {
  const blocks=[];for(const [name,raw,type='0'] of rows){const data=Buffer.from(raw),h=Buffer.alloc(512);h.write(name);h.write('0000755\0',100);h.write('0000000\0',108);h.write('0000000\0',116);h.write(data.length.toString(8).padStart(11,'0')+'\0',124);h.write('00000000000\0',136);h.fill(32,148,156);h.write(type,156);h.write('ustar\0',257);const sum=h.reduce((a,b)=>a+b,0);h.write(sum.toString(8).padStart(6,'0')+'\0 ',148);blocks.push(h,data,Buffer.alloc((512-data.length%512)%512));}return gzipSync(Buffer.concat([...blocks,Buffer.alloc(1024)]));
}
test('unpacks bounded ZIP/tar files and rejects traversal, symlinks, devices, duplicates and truncation', async t => {
  const dir=await temporary(t);let i=0;
  async function unpack(bytes,target='darwin-arm64'){const archive=path.join(dir,'archive'+i),root=path.join(dir,'root'+i++);await fs.writeFile(archive,bytes);await unpackArchive(archive,root,target);return root;}
  for(const [bytes,target] of [[zip([['Controller+.app/a','hello']]),'darwin-arm64'],[tar([['controller-plus','hello']]),'linux-x64']]){const root=await unpack(bytes,target);assert((await fs.readdir(root)).length);}
  for(const name of ['../outside','/absolute','a/../../escape','a\\escape','C:/escape','a/CON','a/file.','a//b']) {assert.throws(()=>safeEntry(name));await assert.rejects(unpack(zip([[name,'bad']])));}
  await assert.rejects(unpack(zip([['link','elsewhere',0o120777]])));
  await assert.rejects(unpack(zip([['same','a'],['SAME','b']])));
  await assert.rejects(unpack(zip([['a','b']]).subarray(0,20)));
  for(const type of ['1','2','3','6']) await assert.rejects(unpack(tar([['link','',type]]),'linux-x64'));
  const valid=tar([['a','b']]);await assert.rejects(unpack(valid.subarray(0,valid.length-10),'linux-x64'));
});
function executable(target) {const b=Buffer.alloc(4096);if(target.startsWith('darwin')){b.writeUInt32LE(0xfeedfacf);b.writeUInt32LE(target.endsWith('arm64')?0x100000c:0x1000007,4);}else if(target.startsWith('linux')){b.write('7f454c46',0,'hex');b[4]=2;b[5]=1;b.writeUInt16LE(target.endsWith('arm64')?183:62,18);}else{b.write('MZ');b.writeUInt32LE(128,60);b.writeUInt32LE(0x4550,128);b.writeUInt16LE(0x8664,132);}return b;}
test('unpacked apps must match version, target, channel, executable, bundle ID, signature and signing team', async t => {
  const dir=await temporary(t),root=path.join(dir,'unpacked');await fs.mkdir(root);
  const offer={version:'1.4.0',target:'darwin-arm64'},meta={...offer,channel:'direct'},bundle=path.join(root,'Controller+.app'),resources=path.join(bundle,'Contents/Resources');
  await fs.mkdir(resources,{recursive:true});await fs.mkdir(path.join(bundle,'Contents/MacOS'));
  const metadata=path.join(root,'build.json');await fs.writeFile(metadata,JSON.stringify(meta));await fs.writeFile(path.join(resources,'build.json'),JSON.stringify(meta));
  for(const file of [path.join(resources,'controller-plus-core'),path.join(bundle,'Contents/MacOS/controller-plus')])await fs.writeFile(file,executable(offer.target),{mode:0o700});
  let team='TEAM1',badSignature=false,badBundle=false;const calls=[];
  const run=async(cmd,args)=>{calls.push([cmd,args]);if(cmd.endsWith('plutil'))return {stdout:JSON.stringify({CFBundleIdentifier:badBundle&&args.at(-1).startsWith(root)?'other':'desktop.controller.plus',CFBundleExecutable:'controller-plus',CFBundlePackageType:'APPL',CFBundleShortVersionString:offer.version})};if(args[0]==='--verify'){if(badSignature)throw Error('invalid signature');return {stdout:'',stderr:''};}return {stdout:'',stderr:'TeamIdentifier='+(args.at(-1)===bundle?team:'TEAM1')};};
  const options={root,offer,install:'/test/Controller+.app',platform:'darwin',run};assert.equal(await validateUnpacked(options),bundle);assert(calls.some(([,a])=>a.slice(0,3).join(' ')==='--verify --deep --strict'));
  team='OTHER';await assert.rejects(validateUnpacked(options),/signing_team/);team='TEAM1';badSignature=true;await assert.rejects(validateUnpacked(options),/signature/);badSignature=false;badBundle=true;await assert.rejects(validateUnpacked(options),/bundle_metadata/);badBundle=false;
  for(const patch of [{version:'1.3.1'},{target:'darwin-x64'},{channel:'steam'}]){await fs.writeFile(metadata,JSON.stringify({...meta,...patch}));await assert.rejects(validateUnpacked(options),/metadata/);}await fs.writeFile(metadata,JSON.stringify(meta));
  await fs.writeFile(path.join(resources,'controller-plus-core'),executable('linux-x64'));await assert.rejects(validateUnpacked(options),/wrong_executable/);
  for(const [platform,target] of [['linux','linux-x64'],['win32','win-x64']]){const r=path.join(dir,target);await fs.mkdir(r);await fs.writeFile(path.join(r,'build.json'),JSON.stringify({...meta,target}));await fs.writeFile(path.join(r,platform==='win32'?'controller-plus.exe':'controller-plus'),executable(target),{mode:0o700});assert.equal(await validateUnpacked({root:r,offer:{...offer,target},platform}),r);}
});
test('install preflight refuses embedded user data, extra portable files and unwritable parents', async t => {
  const dir=await temporary(t),install=path.join(dir,'app'),state=path.join(dir,'state');await fs.mkdir(install);await fs.mkdir(state);await fs.writeFile(path.join(install,'controller-plus'),'test');await fs.writeFile(path.join(install,'build.json'),JSON.stringify(build));
  const opts={build,execPath:path.join(install,'controller-plus'),platform:'linux',stateDirectory:state};assert.equal(await inspectInstall(opts),await fs.realpath(install));
  await fs.writeFile(path.join(install,'my-notes.txt'),'user data');await assert.rejects(inspectInstall(opts),/unexpected_install/);await fs.rm(path.join(install,'my-notes.txt'));
  await assert.rejects(inspectInstall({...opts,stateDirectory:install}),/state_inside/);
  const io={...fs,access:async()=>{throw Object.assign(Error('read only'),{code:'EACCES'});}};await assert.rejects(inspectInstall({...opts,io}),{code:'EACCES'});
});
test('each platform hands paths to a constant private helper as arguments, never executable shell text', async () => {
  for(const platform of ['darwin','linux','win32']) {
    const prefix=platform==='win32'?'C:\\Temp\\':'/tmp/';
    const p=platform==='win32'?path.win32:path.posix;
    const base=prefix+'a $() `touch nope` & quoted',work=p.join(base,'work');
    const opts={platform,install:p.join(base,'Controller+.app'),staged:p.join(work,'replacement'),work,result:p.join(base,'state','result.json'),corePid:12345,appPid:12344,env:{CONTROLLER_PLUS_STATE_DIR:'a value; $(nope)'},headless:true};
    const plan=installPlan(opts);assert(!plan.script.includes(base));assert(!plan.script.includes(opts.env.CONTROLLER_PLUS_STATE_DIR));assert(plan.args.includes(opts.install));assert(plan.args.includes(opts.staged));assert(!plan.args.includes('-Command'));
    if(platform==='win32')assert.deepEqual(plan.args.slice(0,4),['-NoProfile','-ExecutionPolicy','Bypass','-File']);
    else assert.equal(plan.command,'/bin/sh');
    const written=[],spawned=[];
    const io={writeFile:async(...args)=>written.push(args),open:async()=>({fd:10,close:async()=>{}}),stat:async()=>({})};
    const spawnProcess=(...args)=>{spawned.push(args);const child=new EventEmitter();child.pid=54321;child.exitCode=null;child.unref=()=>{};queueMicrotask(()=>child.emit('spawn'));return child;};
    assert.equal(await handoff(opts,{io,spawnProcess}),54321);assert.equal(written[0][2].mode,0o700);assert.equal(written[0][2].flag,'wx');assert.deepEqual(spawned[0].slice(0,2),[plan.command,plan.args]);assert.equal(spawned[0][2].detached,true);assert.equal(spawned[0][2].shell,undefined);
  }
});
test('Windows temporary directories restrict the ACL before scripts or downloads are written', async () => {
  const calls=[];await privateDirectory('C:\\Temp\\private',{platform:'win32',io:{chmod:async()=>{}},run:async(file,args)=>{calls.push([file,args]);return {stdout:'"User","S-1-5-21-111-222-333-1001"'};}});
  assert.equal(calls[1][0],'icacls.exe');assert.deepEqual(calls[1][1],['C:\\Temp\\private','/inheritance:r','/grant:r','*S-1-5-21-111-222-333-1001:(OI)(CI)F']);
});
test('update status, checks and installation are protected by owner token, loopback and origin checks', async t => {
  let checks=0,installs=0;const updates={status:()=>({enabled:true,currentVersion:'1.3.1'}),check:async()=>{checks++;return updates.status();},install:()=>{installs++;return true;}};
  const app=createCompanion({port:47951,host:'0.0.0.0',asset:async()=>Buffer.from(''),startHelper:false,updates});await app.listen();t.after(()=>app.close());
  const base='http://127.0.0.1:47951',owner={Authorization:'Bearer '+app.ownerToken};
  const phone=new URLSearchParams(new URL(app.qrLink()).hash.slice(1)).get('token');
  for(const [url,method] of [['/api/updates','GET'],['/api/updates/check','POST'],['/api/updates/install','POST']]){
    for(const headers of [{},{Authorization:'Bearer '+phone},{...owner,Origin:'https://evil.example'}]) assert.equal((await fetch(base+url,{method,headers})).status,403);
    const lan=Object.values(os.networkInterfaces()).flat().find(x=>x&&!x.internal&&x.family==='IPv4')?.address;
    if(lan)assert.equal((await fetch('http://'+lan+':47951'+url,{method,headers:owner})).status,403);
    assert.equal((await fetch(base+url,{method,headers:owner})).status,url.endsWith('/install')?202:200);
  }
  assert.equal(checks,1);assert.equal(installs,1);
});

test('studio shows version, offer, progress and recovery, while Steam hides update actions', async () => {
  const { mountUpdates } = await import('../runtime/web/updates.mjs');
  const { documentFixture } = await import('./support/dom.mjs');
  const root=documentFixture(), $=id=>root.getElementById(id), scheduled=[];
  const timers={setTimeout:fn=>{scheduled.push(fn);return scheduled.length;},clearTimeout:()=>{}};
  let state={enabled:true,currentVersion:'1.3.1',channel:'direct',phase:'available',availableVersion:'1.4.0',downloadURL:'https://controller.plus/downloads'},calls=[];
  const stop=mountUpdates({root,timers,request:async(url,body)=>{calls.push([url,body]);return {json:async()=>state};}});
  await new Promise(r=>setImmediate(r));
  assert.equal($('app-version').textContent,'Controller+ 1.3.1');assert.equal($('update-title').textContent,'Controller+ 1.4.0 is available');assert.equal($('update-notice').hidden,false);assert.equal($('update-install').disabled,false);
  state={...state,phase:'downloading',receivedBytes:50,totalBytes:100};await $('update-install').click();assert.equal(calls.at(-1)[0],'/api/updates/install');assert.equal($('update-progress').value,50);assert.equal($('update-progress').hidden,false);assert.equal($('update-install').disabled,true);
  state={...state,phase:'error',message:'The update could not be installed.'};await scheduled.at(-1)();assert.equal($('update-fallback').hidden,false);assert.match($('update-message').textContent,/could not be installed/);
  state={enabled:false,channel:'steam',currentVersion:'1.3.1'};await scheduled.at(-1)();assert.equal($('update-check').hidden,true);assert.equal($('update-notice').hidden,true);assert.match($('update-channel').textContent,/Steam/);stop();
});

test('shell helper syntax and failed rename roll back without changing user data or running text from paths', async t => {
  if(process.platform==='win32')return t.skip('POSIX shell helper');
  const { execFile }=await import('node:child_process'),{promisify}=await import('node:util');const run=promisify(execFile);
  const dir=await temporary(t),install=path.join(dir,'app $(touch injected) & space'),work=path.join(dir,'work'),state=path.join(dir,'state');
  await fs.mkdir(install);await fs.mkdir(work);await fs.mkdir(state);
  // A test executable that exits immediately makes relaunch fail; the helper must restore old.
  await fs.writeFile(path.join(install,'controller-plus'),'#!/bin/sh\nexit 0\n',{mode:0o700});await fs.writeFile(path.join(install,'original'),'unchanged');await fs.writeFile(path.join(state,'sentinel'),'private data');
  const opts={platform:'linux',install,staged:path.join(work,'missing'),work,result:path.join(state,'result.json'),corePid:2147483647,headless:true};
  const plan=installPlan(opts),script=path.join(work,'install.sh');await fs.writeFile(script,plan.script,{mode:0o700});await run('/bin/sh',['-n',script]);
  await assert.rejects(run(plan.command,plan.args));
  assert.equal(await fs.readFile(path.join(install,'original'),'utf8'),'unchanged');assert.equal(await fs.readFile(path.join(state,'sentinel'),'utf8'),'private data');assert.equal(JSON.parse(await fs.readFile(opts.result,'utf8')).status,'failed');assert.equal((await fs.readdir(dir)).includes('injected'),false);
});

test('shutdown waits for pending remembered-phone writes before an updater can exit', async t => {
  let flushFinished=false;
  const pairings={list:()=>[],flush:async()=>{await new Promise(r=>setTimeout(r,25));flushFinished=true;}};
  const app=createCompanion({port:47953,host:'127.0.0.1',asset:async()=>Buffer.from(''),startHelper:false,pairings});
  await app.listen();await app.close();assert.equal(flushFinished,true);
});

test('HTTPS always rejects an untrusted certificate; a stalled response body also times out', async t => {
  const https=await import('node:https'),{localIdentity}=await import('../runtime/identity.mjs');const dir=await temporary(t),identity=await localIdentity(dir);
  const server=https.createServer(identity,(req,res)=>res.end('test'));await new Promise(r=>server.listen(47954,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();return new Promise(r=>server.close(r));});
  await assert.rejects(response('https://127.0.0.1:47954/downloads.json'),/self.signed certificate/);
  const stalled=http.createServer((req,res)=>{res.writeHead(200);res.write('{');});await new Promise(r=>stalled.listen(47955,'127.0.0.1',r));t.after(()=>{stalled.closeAllConnections();return new Promise(r=>stalled.close(r));});
  const local=updateSource(source.origin,{CONTROLLER_PLUS_UPDATE_TEST:'1',CONTROLLER_PLUS_UPDATE_TEST_URL:'http://127.0.0.1:47955/downloads.json'});
  const stream=await response(local.manifestURL,{source:local,timeout:30});await assert.rejects(async()=>{for await(const chunk of stream){void chunk;}},/aborted|timeout/);
});

test('replacement modes are public while staging remains private; links are never followed', async t => {
  const dir=await temporary(t),work=path.join(dir,'work'),replacement=path.join(work,'replacement');
  await fs.mkdir(replacement,{recursive:true,mode:0o700});await fs.chmod(work,0o700);
  await fs.mkdir(path.join(replacement,'folder'),{mode:0o700});
  await fs.writeFile(path.join(replacement,'folder','executable'),'binary',{mode:0o700});
  await fs.writeFile(path.join(replacement,'data.json'),'{}',{mode:0o600});
  await normalizeReplacement(replacement);
  for(const [name,mode] of [['',0o755],['folder',0o755],['folder/executable',0o755],['data.json',0o644]])assert.equal((await fs.stat(path.join(replacement,name))).mode&0o7777,mode,name);
  assert.equal((await fs.stat(work)).mode&0o777,0o700);
  await fs.symlink(path.join(replacement,'data.json'),path.join(replacement,'link'));
  await assert.rejects(normalizeReplacement(replacement),/unsafe_replacement/);
});

// Run the real helper with a tiny app that records its launch. Only the test's PATH can
// make mv fail. There is no failure injection switch in the production updater.
for(const scenario of ['success','first rename fails','backup directory exists','backup dangling link exists','wait times out']) {
  test('shell handoff: '+scenario,async t=>{
    if(process.platform==='win32')return t.skip('POSIX helper');
    const {execFile}=await import('node:child_process'),{promisify}=await import('node:util');const run=promisify(execFile);
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'controller-update-test-')),install=path.join(dir,'app $() & \'quoted\''),work=path.join(dir,'work'),staged=path.join(work,'replacement'),bin=path.join(dir,'bin'),proof=path.join(dir,'launch.json'),moves=path.join(dir,'moves.txt'),result=path.join(dir,'result.json');
    await fs.mkdir(install);await fs.mkdir(staged,{recursive:true,mode:0o700});await fs.chmod(work,0o700);await fs.mkdir(bin);
    t.after(async()=>{try{const {pid}=JSON.parse(await fs.readFile(proof,'utf8'));process.kill(pid,'SIGTERM');for(let i=0;i<100;i++){try{process.kill(pid,0);}catch{break;}await new Promise(r=>setTimeout(r,10));}}catch{}finally{await fs.rm(dir,{recursive:true,force:true});}});
    const fakeApp=version=>'#!'+process.execPath+'\nimport("node:fs").then(fs=>fs.writeFileSync(process.env.LAUNCH_PROOF,JSON.stringify({pid:process.pid,version:'+JSON.stringify(version)+'})));setInterval(()=>{},1000);\n';
    await fs.writeFile(path.join(install,'controller-plus'),fakeApp('old'),{mode:0o755});await fs.writeFile(path.join(install,'original'),'keep');
    await fs.writeFile(path.join(staged,'controller-plus'),fakeApp('new'),{mode:0o700});await fs.writeFile(path.join(staged,'build.json'),'{}',{mode:0o600});await normalizeReplacement(staged);
    await fs.writeFile(path.join(bin,'mv'),'#!/bin/sh\nprintf "move\\n" >> "$MOVE_LOG"\nif [ "$FAIL_FIRST_RENAME" = 1 ] && [ "$1" = "$TEST_INSTALL" ]; then exit 1; fi\nexec /bin/mv "$@"\n',{mode:0o700});
    if(scenario==='wait times out')await fs.writeFile(path.join(bin,'sleep'),'#!/bin/sh\nexit 0\n',{mode:0o700});
    if(scenario==='backup directory exists')await fs.mkdir(path.join(work,'previous'));
    if(scenario==='backup dangling link exists')await fs.symlink(path.join(dir,'absent'),path.join(work,'previous'));
    const plan=installPlan({platform:'linux',install,staged,work,result,corePid:scenario==='wait times out'?process.pid:2147483647,headless:true});
    await fs.writeFile(path.join(work,plan.name),plan.script,{mode:0o700});
    const operation=run(plan.command,plan.args,{env:{...process.env,PATH:bin+path.delimiter+process.env.PATH,LAUNCH_PROOF:proof,MOVE_LOG:moves,TEST_INSTALL:install,FAIL_FIRST_RENAME:scenario==='first rename fails'?'1':'0'},timeout:15000});
    if(scenario==='success')await operation;else await assert.rejects(operation);
    const outcome=JSON.parse(await fs.readFile(result,'utf8'));
    assert.equal(outcome.status,scenario==='success'?'installed':'failed');
    if(scenario==='wait times out'){await assert.rejects(fs.stat(proof),{code:'ENOENT'});return;}
    for(let i=0;i<500&&!(await fs.stat(proof).catch(()=>null));i++)await new Promise(r=>setTimeout(r,10));
    const launched=JSON.parse(await fs.readFile(proof,'utf8'));assert.equal(launched.version,scenario==='success'?'new':'old');
    if(scenario==='success'){
      for(const [name,mode] of [['',0o755],['controller-plus',0o755],['build.json',0o644]])assert.equal((await fs.stat(path.join(install,name))).mode&0o7777,mode,name);
    }else{
      assert.equal(await fs.readFile(path.join(install,'original'),'utf8'),'keep');
      const calls=await fs.readFile(moves,'utf8').catch(()=>'');assert.equal(calls,scenario==='first rename fails'?'move\n':'','guard must not move into an existing backup');
      const updater=createUpdater({build,platform:'darwin',arch:'arm64',stateDirectory:dir});
      await fs.rename(result,path.join(dir,'update-result.json'));await updater.start();
      assert.equal(updater.status().phase,'error');assert.match(updater.status().message,/previous version is still here/);await updater.close();
    }
  });
}

test('install waits for the running check, uses its latest offer once, and checks cannot undo handoff',async t=>{
  const dir=await temporary(t),install=path.join(dir,'app'),state=path.join(dir,'state');await fs.mkdir(install);await fs.mkdir(state);
  const current={version:'1.3.1',target:'linux-x64',channel:'direct'},next={...current,version:'1.4.0'};
  const binary=path.join(install,'controller-plus');await fs.writeFile(binary,executable(current.target),{mode:0o755});await fs.writeFile(path.join(install,'build.json'),JSON.stringify(current));
  const bytes=tar([['controller-plus',executable(next.target)],['build.json',JSON.stringify(next)]]);
  const offered={version:next.version,files:[{kind:next.target,url:'/downloads/app.tar.gz',bytes:bytes.length,sha256:sha(bytes)}]};
  let resolveCheck,checks=0,handoffs=0,quit;const quitting=new Promise(r=>quit=r);
  const updater=createUpdater({build:current,platform:'linux',arch:'x64',execPath:binary,stateDirectory:state,getManifest:()=>{checks++;return new Promise(r=>resolveCheck=r);},getResponse:async()=>Readable.from([bytes]),requestQuit:quit,handoffInstall:async options=>{handoffs++;assert.equal((await fs.stat(options.staged)).mode&0o777,0o755);}});
  t.after(()=>updater.close());
  const checking=updater.check();let answered=false;
  const first=updater.install().then(ok=>{answered=true;return ok;}),second=updater.install();
  await new Promise(r=>setImmediate(r));assert.equal(answered,false);assert.equal(handoffs,0);
  resolveCheck(JSON.stringify(offered));await checking;assert.deepEqual(await Promise.all([first,second]),[true,false]);
  await Promise.race([quitting,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('handoff did not finish')),5000);timer.unref();})]);
  assert.equal(handoffs,1);assert.equal(updater.status().phase,'restarting');
  await updater.check(true);await updater.check();assert.equal(checks,1);assert.equal(updater.status().phase,'restarting');assert.equal(await updater.install(),false);
});

test('an old offer, and one whose download failed, is looked up again before the next download',async t=>{
  const dir=await temporary(t),state=path.join(dir,'state');await fs.mkdir(state);
  const windows=process.platform==='win32',platform=windows?'win32':'linux',name=windows?'controller-plus.exe':'controller-plus';
  const current={version:'1.3.1',target:windows?'win-x64':'linux-x64',channel:'direct'};
  // A slow disk: clearing a failed download takes a while, and the next press must still work.
  const remove=fs.rm;t.mock.method(fs,'rm',async(...args)=>{await new Promise(r=>setTimeout(r,60));return remove.apply(fs,args);});
  const install=path.join(dir,'app'),binary=path.join(install,name);await fs.mkdir(install);
  await fs.writeFile(binary,executable(current.target),{mode:0o755});await fs.writeFile(path.join(install,'build.json'),JSON.stringify(current));
  // The site: a newer release replaces the older one's file.
  let clock=1e12,site='1.4.0',online=true,checks=0;const downloads=[];
  const file=version=>`/downloads/app-${version}.${windows?'zip':'tar.gz'}`;
  const updater=createUpdater({build:current,platform,arch:'x64',execPath:binary,stateDirectory:state,now:()=>clock,log:()=>{},
    getManifest:async()=>{checks++;if(!online)throw Error('offline');return JSON.stringify({version:site,files:[{kind:current.target,url:file(site),bytes:9,sha256:'a'.repeat(64)}]});},
    getResponse:async url=>{downloads.push(new URL(url).pathname);throw Error('update_http_error');}});
  t.after(()=>updater.close());
  const tried=async()=>{for(let i=0;i<500&&updater.status().phase!=='error';i++)await new Promise(r=>setTimeout(r,10));assert.equal(updater.status().phase,'error');};
  await updater.check();clock+=OFFER_FRESH-1;
  assert.equal(await updater.install(),true);await tried();assert.equal(checks,1,'a fresh offer needs no second look');assert.deepEqual(downloads,[file('1.4.0')]);
  site='1.5.0';
  assert.equal(await updater.install(),true);await tried();assert.equal(checks,2,'a failed try looks again');assert.equal(downloads.at(-1),file('1.5.0'));assert.equal(updater.status().availableVersion,'1.5.0');
  await updater.check();clock+=OFFER_FRESH;site='1.6.0';
  assert.deepEqual((await Promise.all([updater.install(),updater.install()])).sort(),[false,true],'two presses start one download');await tried();assert.equal(checks,4,'an old offer is looked up once');assert.equal(downloads.at(-1),file('1.6.0'));
  online=false;
  assert.equal(await updater.install(),true);await tried();assert.equal(downloads.at(-1),file('1.6.0'),'without an answer the known offer still gets its try');
  online=true;site=current.version;
  assert.equal(await updater.install(),false,'a withdrawn release is not installed');assert.equal(updater.status().phase,'current');assert.equal(downloads.length,4);
});

test('queued install respects a withdrawn offer and the API awaits refusals',async t=>{
  let complete;
  const updater=createUpdater({build,platform:'darwin',arch:'arm64',getManifest:()=>new Promise(r=>complete=r)});
  const checking=updater.check(),installing=updater.install();complete(JSON.stringify({...manifest(),version:build.version}));await checking;assert.equal(await installing,false);await updater.close();
  const app=createCompanion({port:47956,host:'127.0.0.1',asset:async()=>Buffer.from(''),startHelper:false,updates:{status:()=>({phase:'idle'}),install:async()=>false}});
  await app.listen();t.after(()=>app.close());
  const result=await fetch('http://127.0.0.1:47956/api/updates/install',{method:'POST',headers:{Authorization:'Bearer '+app.ownerToken}});
  assert.equal(result.status,409);assert.equal((await result.json()).message,'No update is ready to install.');
});

test('studio shows a real install refusal and keeps it through the next poll until retry',async()=>{
  const {mountUpdates}=await import('../runtime/web/updates.mjs'),{documentFixture}=await import('./support/dom.mjs');
  const root=documentFixture(),$=id=>root.getElementById(id),scheduled=[];
  const timers={setTimeout:fn=>{scheduled.push(fn);return scheduled.length;},clearTimeout:()=>{}};
  let refuse=true;const state={enabled:true,phase:'available',availableVersion:'1.4.0'};
  const stop=mountUpdates({root,timers,request:async(url)=>{if(url.endsWith('/install')&&refuse)throw Object.assign(Error('No update is ready to install.'),{status:409});return {json:async()=>state};}});
  await new Promise(r=>setImmediate(r));await $('update-install').click();assert.equal($('update-message').textContent,'No update is ready to install.');
  await scheduled.at(-1)();assert.equal($('update-message').textContent,'No update is ready to install.');
  refuse=false;await $('update-install').click();assert.equal($('update-message').textContent,'');stop();
});

for(const scenario of ['restarting then network failure','restarting then 403','missed handoff then 403']) {
  test('old studio tab: '+scenario,async()=>{
    const {mountUpdates}=await import('../runtime/web/updates.mjs'),{documentFixture}=await import('./support/dom.mjs');
    const root=documentFixture(),$=id=>root.getElementById(id),scheduled=[];
    const timers={setTimeout:fn=>{scheduled.push(fn);return scheduled.length;},clearTimeout:()=>{}};
    let refused=false,calls=0;
    const stop=mountUpdates({root,timers,request:async(url,body)=>{calls++;if(refused)throw scenario.includes('403')?Object.assign(Error('owner_required'),{status:403}):new TypeError('Failed to fetch');return {json:async()=>({enabled:true,phase:body?(scenario.startsWith('missed')?'downloading':'restarting'):'available',availableVersion:'1.4.0'})};}});
    await new Promise(r=>setImmediate(r));await $('update-install').click();refused=true;
    const count=scheduled.length;await scheduled.at(-1)();assert.equal(scheduled.length,count);
    assert.equal($('update-message').textContent,'Controller+ has restarted. Close this tab and open Controller+ again.');assert.equal($('update-install').hidden,true);assert.equal($('update-check').disabled,true);
    const requests=calls;await scheduled.at(-1)();assert.equal(calls,requests);stop();
  });
}


test('PowerShell relaunches after first-rename failure and resets only installed ACLs with rollback on ACL failure', async t => {
  const {execFile}=await import('node:child_process'),{promisify}=await import('node:util');const run=promisify(execFile);
  try { await run('pwsh',['--version']); } catch(error) { if(error.code==='ENOENT')return t.skip('pwsh is not installed'); throw error; }
  const {PS_HELPER}=await import('../runtime/update-helpers.mjs');
  const dir=await temporary(t),helper=path.join(dir,'install.ps1');await fs.writeFile(helper,PS_HELPER);
  const harness=fileURLToPath(new URL('./support/update-helper-harness.ps1',import.meta.url));
  for(const scenario of ['success','first-rename','acl-failure']){
    const trace=path.join(dir,scenario+'.jsonl');
    const op=run('pwsh',['-NoProfile','-NonInteractive','-File',harness,helper,scenario,trace]);
    if(scenario==='success')await op;else await assert.rejects(op);
    const events=(await fs.readFile(trace,'utf8')).trim().split('\n').map(line=>JSON.parse(line.replace(/^\uFEFF/,'')));
    const launches=events.filter(e=>e.op==='launch');assert.equal(launches.length,1);assert.equal(launches[0].copy,scenario==='success'?'new':'old');
    const result=events.find(e=>e.op==='write'&&e.path.endsWith('update-result.json'));assert.equal(JSON.parse(result.value).status,scenario==='success'?'installed':'failed');
    const acl=events.filter(e=>e.op==='acl');
    if(scenario==='first-rename'){assert.equal(events.filter(e=>e.op==='move').length,1);assert.equal(acl.length,0);}
    else {assert.equal(acl.length,1);assert.equal(acl[0].target,'C:\\Apps\\Controller+');assert.deepEqual(acl[0].options,['/reset','/T','/Q']);assert(events.indexOf(acl[0])<events.indexOf(launches[0]));}
  }
});
