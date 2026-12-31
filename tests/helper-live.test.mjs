// The Mac input helper, compiled and run for real. Started with CONTROLLER_PLUS_HELPER_RECORD=1 it
// prints every event instead of posting it, so these tests execute the Swift that will press keys
// on a user's Mac (key codes, modifier order, typed text, click counts, scroll phases, releases)
// without touching the Mac they run on. Until 10 November 2026 this file was only type-checked.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const source = fileURLToPath(new URL('../Sources/InputHelper.swift', import.meta.url));
const xcode = '/Applications/Xcode.app/Contents/Developer';
const env = {...process.env, ...(process.env.DEVELOPER_DIR ? {} : {DEVELOPER_DIR: xcode})};
const canBuild = process.platform === 'darwin' && spawnSync('xcrun', ['--find', 'swiftc'], {env}).status === 0;
let binary;
async function helper() {
  if (binary) return binary;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-helper-'));
  const built = spawnSync('xcrun', ['swiftc', '-parse-as-library', '-swift-version', '6', '-Onone', '-o', path.join(dir, 'helper'), source], {env, encoding: 'utf8'});
  assert.equal(built.status, 0, built.stderr);
  return binary = path.join(dir, 'helper');
}
const NAMES = {1: 'left-down', 2: 'left-up', 3: 'right-down', 4: 'right-up', 5: 'move', 6: 'drag', 10: 'down', 11: 'up', 12: 'modifiers', 22: 'scroll'};
/** Runs one helper process through `requests` and returns what it would have posted, in order. */
async function session(requests) {
  const child = spawn(await helper(), [], {env: {...env, CONTROLLER_PLUS_HELPER_RECORD: '1'}, stdio: ['pipe', 'pipe', 'ignore']});
  let out = '';
  child.stdout.on('data', chunk => out += chunk);
  for (const request of [{type: 'system-permission', enabled: true}, ...requests]) child.stdin.write(JSON.stringify(request) + '\n');
  // Closing its input is how the app stops the helper: it must let go of everything it holds.
  await new Promise(resolve => setTimeout(resolve, 300));
  child.stdin.end();
  await new Promise(resolve => child.on('close', resolve));
  const frames = out.split('\n').filter(Boolean).map(line => JSON.parse(line));
  return {frames, sent: frames.filter(f => f.type === 'sent').map(f => ({...f, name: NAMES[f.event] ?? f.event}))};
}
const key = (key, down) => ({type: 'system', action: 'key', key, down});
const short = sent => sent.map(e => e.name + (e.key !== undefined && ['down', 'up'].includes(e.name) ? ':' + e.key : '') + (e.text ? ':"' + e.text + '"' : '') + (e.flags ? '+' + e.flags : ''));
const COMMAND = 0x100000, SHIFT = 0x20000;
const live = {skip: !canBuild && 'needs macOS with the Swift compiler', timeout: 180000};

test('record mode posts nothing, grants itself access and opens nothing', live, async () => {
  const {frames} = await session([{type: 'probe'}, {type: 'accessibility-open'}]);
  assert(frames.some(f => f.type === 'system-permission' && f.enabled === true), 'input is enabled without asking macOS');
  assert(frames.some(f => f.type === 'sent' && f.opened === 'accessibility-settings'), 'the settings request is only reported');
  const caps = frames.find(f => f.type === 'capabilities');
  assert.equal(caps.pointerMode, 'position');
  assert.equal(caps.gamepadAvailable, false, 'the recording test binary has no virtual-device entitlement');
  assert(caps.supportedKeys.includes('MetaLeft') && caps.supportedKeys.includes('Backspace') && caps.supportedKeys.includes('Numpad0'));
});

test('record mode reports audio writes, sound playback and gamepad creation without performing them', live, async () => {
  const ops = ['volume-up', 'volume-down', 'volume-set', 'volume-mute', 'mic-toggle', 'mic-mute', 'mic-unmute'];
  const {frames, sent} = await session([
    ...ops.map(op => ({type: 'audio', op, value: 0.25})),
    ...['play', 'toggle', 'loop'].map(mode => ({type: 'sound', id: 'record-test', file: '/does-not-exist.wav', mode, volume: 0.5})),
    {type: 'sound-stop', id: 'record-test'},
    {type: 'input', player: 2, axes: [0, 0, 0, 0], buttons: Array(16).fill(0)}
  ]);
  assert.deepEqual(sent.filter(f => f.audio).map(f => [f.audio, f.value]), ops.map(op => [op, 0.25]));
  assert.deepEqual(sent.filter(f => f.sound).map(f => [f.sound, f.mode, f.volume]), ['play', 'toggle', 'loop'].map(mode => ['record-test', mode, 0.5]));
  assert(sent.some(f => f.soundStop === 'record-test'));
  assert(sent.some(f => f.gamepad === 'create' && f.player === 2));
  assert(!frames.some(f => ['device', 'sound-state', 'error'].includes(f.type)), 'no device, playback attempt or hardware write');
});

test('a line break and a tab in typed text press Enter and Tab, between the text around them', live, async () => {
  const {sent} = await session([{type: 'system', action: 'text', text: 'ab\n\tc\r\n'}]);
  assert.deepEqual(short(sent), ['down:0:"ab"', 'up:0:"ab"', 'down:36', 'up:36', 'down:48', 'up:48', 'down:0:"c"', 'up:0:"c"', 'down:36', 'up:36']);
});

test('a key goes down and up with its Mac key code, and anything still held is let go when the helper stops', live, async () => {
  const {sent} = await session([key('KeyA', true), key('KeyA', false), key('Space', true), {type: 'system', action: 'click', button: 1, down: true}]);
  const names = short(sent);
  assert.deepEqual([...names].sort(), ['down:0', 'up:0', 'down:49', 'right-down', 'right-up', 'up:49'].sort(), 'A is pressed and released; Space and the right button are released at the end: ' + names.join(' '));
  assert(names.indexOf('down:0') < names.indexOf('up:0') && names.indexOf('down:49') < names.indexOf('up:49') && names.indexOf('right-down') < names.indexOf('right-up'));
});

for (const keys of [['cmd', 'KeyW'], ['KeyW', 'cmd'], ['KeyW', 'shift', 'cmd']])
  test('a hotkey holds its modifiers around the key, listed as ' + keys.join(', '), live, async () => {
    const {sent} = await session([{type: 'system', action: 'hotkey', keys}]);
    const flags = keys.includes('shift') ? COMMAND | SHIFT : COMMAND, w = sent.filter(e => e.key === 13);
    assert.deepEqual(w.map(e => [e.name, e.flags]), [['down', flags], ['up', flags]], 'W goes down and up carrying the modifiers');
    assert.equal(sent.at(-1).name, 'modifiers'); assert.equal(sent.at(-1).flags, 0, 'and the modifiers are let go last');
    assert(sent.findIndex(e => e.name === 'modifiers' && e.flags === flags) < sent.indexOf(w[0]), 'all modifiers are down before W');
  });

test('typed text arrives as text, and does not lift a key that is being held', live, async () => {
  const {sent} = await session([key('KeyA', true), {type: 'system', action: 'text', text: 'héllo 가 👍🏽'}, key('KeyA', false)]);
  const typed = sent.filter(e => e.text);
  assert.equal(typed.filter(e => e.name === 'down').map(e => e.text).join(''), 'héllo 가 👍🏽');
  assert(typed.every(e => e.key !== 0), 'the text events do not use the held key\'s code');
  assert.deepEqual(short(sent.filter(e => !e.text)), ['down:0', 'up:0'], 'A stays down throughout and comes up once, at its own release');
  assert.equal(sent.at(-1).name, 'up');
});

test('a live edit deletes and types in one step, acknowledged once, also while another phone holds Backspace', live, async () => {
  const plain = await session([{type: 'system', action: 'edit', delete: 2, text: '가', typingId: 7}]);
  assert.deepEqual(plain.sent.map(e => e.text ? e.name + ' ' + e.text : e.name + ' ' + e.key), ['down 51', 'up 51', 'down 51', 'up 51', 'down 가', 'up 가'], 'two Backspace presses, then the text');
  assert.deepEqual(plain.frames.filter(f => f.type === 'typing-ack').map(f => f.typingId), [7]);
  const held = await session([key('Backspace', true), {type: 'system', action: 'edit', delete: 1, text: '가', typingId: 8}, key('Backspace', false)]);
  const names = short(held.sent);
  assert.equal(names.filter(n => n === 'down:51').length, 2, 'the hold, then one more press for the edit: ' + names.join(' '));
  assert.equal(names.filter(n => n === 'up:51').length, 1, 'Backspace comes up once, when its holder lets go');
  assert(held.sent.findIndex(e => e.name === 'up' && e.key === 51) > held.sent.findIndex(e => e.name === 'up' && e.text), 'and only after the text was typed');
  assert.equal(held.sent.filter(e => e.text && e.name === 'down').map(e => e.text).join(''), '가');
});

test('a utility tap is one press, acknowledged', live, async () => {
  const {sent, frames} = await session([{type: 'system', action: 'tap', key: 'Enter', typingId: 9}]);
  assert.deepEqual(short(sent), ['down:36', 'up:36']);
  assert.deepEqual(frames.filter(f => f.type === 'typing-ack').map(f => f.typingId), [9]);
});

test('clicks count themselves by timing, and a named Double click is always one then two', live, async () => {
  const click = (down, count) => ({type: 'system', action: 'click', button: 0, down, ...(count ? {count} : {})});
  const timed = await session([click(true), click(false), click(true), click(false), click(true), click(false)]);
  assert.deepEqual(timed.sent.map(e => [e.name, e.clicks]), [['left-down', 1], ['left-up', 1], ['left-down', 2], ['left-up', 2], ['left-down', 3], ['left-up', 3]]);
  const named = await session([click(true), click(false), click(true, 1), click(false, 1), click(true, 2), click(false, 2)]);
  assert.deepEqual(named.sent.slice(2).map(e => [e.name, e.clicks]), [['left-down', 1], ['left-up', 1], ['left-down', 2], ['left-up', 2]], 'a click just before does not make it a triple');
});

test('trackpad movement is a relative move, and a scroll is a continuous gesture that is closed', live, async () => {
  const {sent} = await session([{type: 'system', action: 'move', x: 5, y: -3, trackpad: true},
    {type: 'system', action: 'scroll', x: 0, y: -12, trackpad: true, scrollPhase: 1, momentumPhase: 0},
    {type: 'system', action: 'scroll', x: 0, y: -8, trackpad: true, scrollPhase: 2, momentumPhase: 0}]);
  const move = sent.find(e => e.name === 'move'); assert.deepEqual([move.dx, move.dy], [5, -3]);
  const scrolls = sent.filter(e => e.name === 'scroll');
  assert(scrolls.every(e => e.continuous === 1));
  assert.deepEqual(scrolls.slice(0, 2).map(e => [e.dy, e.phase]), [[-12, 1], [-8, 2]]);
  assert([4, 8].includes(scrolls.at(-1).phase), 'the open gesture is ended or cancelled when the helper stops');
});

// The bridge and the real helper together. The recording stubs the other tests use never answer a
// "release", so they could not see that the helper's answer retired an owner's controller choice
// being saved, or a quick switch (found by the release-candidate review on 10 November).
test('with the real helper, a controller choice and a quick switch apply while the phone is in use, and typing arrives', {...live, timeout: 240000}, async t => {
  const {setup, until, pause} = await import('./support/desktop-review-fixture.mjs');
  const bin = await helper(), sent = []; let echoes = 0;
  const spawnHelper = (file, args, options) => {
    const child = spawn(file, args, {...options, env: {...env, CONTROLLER_PLUS_HELPER_RECORD: '1'}});
    let buffer = '';
    child.stdout.on('data', chunk => { buffer += chunk; for (let i; (i = buffer.indexOf('\n')) >= 0; buffer = buffer.slice(i + 1)) { try { const line = JSON.parse(buffer.slice(0, i)); if (line.type === 'sent') sent.push(line); if (line.type === 'system-reset' && line.reason === 'release') echoes++; } catch {} } });
    return child;
  };
  const c = await setup(t, {ask: true, helperOptions: {startHelper: true, helper: bin, helperArgs: [], spawnHelper}});
  // A phone the owner lets in and that is remembered: its choices are saved to disk, which is
  // the wait the helper's answer arrives in.
  const phone = await c.phone({features: ['surface-quick', 'surface-keyboard-live'], remember: 'live-helper', pairingUpdates: 1});
  assert.equal((await c.api({action: 'let-in', playerId: phone.id})).status, 200);
  await until(() => phone.frames.some(f => f.type === 'paired'), 'the phone is let in and remembered');
  const kind = async () => (await (await fetch(c.base + '/api/status', {headers: {Authorization: 'Bearer ' + c.app.ownerToken}})).json()).room.players.find(p => p.id === phone.id)?.controller?.kind;
  // A phone acts on a screen only once it has it.
  const screen = () => phone.frames.filter(f => f.type === 'view').at(-1)?.view?.surface?.id;
  const shown = target => until(async () => screen() === 'desktop/' + target && await kind() === target, target + ' is chosen and on the phone');
  await until(() => sent.length >= 0 && c.events.some(e => e.type === 'system-permission'), 'the helper is asked for input');
  // Start from mapped input: a native gamepad has no system keys for this helper to release.
  assert.equal((await c.api({action:'studio-select',playerId:phone.id,mode:'gamepad',id:'arrows'})).status,200);
  // A phone holding a button refreshes it every 400 ms (the SDK's input pacer), and so does this
  // one: the press survives the real helper taking its time to allow input on a busy computer.
  const heldAt=sent.length,holding=setInterval(()=>phone.input([0]),200);phone.input([0]);
  try{for(let i=0;i<600&&!sent.slice(heldAt).some(e=>e.event===10);i++)await pause(10);assert(sent.slice(heldAt).some(e=>e.event===10),'a mapped key is held by the real helper');}finally{clearInterval(holding);}
  // The owner picks a controller right after the phone was used (so the bridge releases, and the helper answers).
  for (const target of ['keyboard', 'gamepad', 'trackpad', 'gamepad', 'keyboard']) {
    if (target !== 'gamepad') { phone.input([0]); await pause(60); }
    assert.equal((await c.api({action: 'controller', playerId: phone.id, kind: target})).status, 200);
    await until(async () => await kind() === target, 'the owner\'s choice of ' + target + ' applies while the phone is in use');phone.input([]);
  }
  await shown('keyboard');
  await until(()=>echoes>=1,'the real helper answers the bridge release during a controller change');
  // Typing reaches the real helper as text.
  const before = sent.length;
  phone.event('keyboard-input', {deleteBefore: 0, text: 'hé'});
  await until(() => sent.slice(before).some(e => e.text === 'hé'), 'typed text reaches the helper').catch(error => { throw Error(error.message + ': helper saw ' + JSON.stringify(sent.slice(before)) + '; bridge sent ' + JSON.stringify(c.events.filter(e => e.type === 'system').slice(-4)) + '; phone got ' + JSON.stringify(phone.frames.filter(f => f.type === 'error').slice(-2))); });
  // The phone's own switch, pressed right after typing, and back right after moving.
  await pause(150);
  phone.event('surface-switch', {from: 'keyboard', to: 'trackpad'});
  await shown('trackpad');
  await pause(350);
  phone.event('pointer', {dx: 6, dy: 2});
  await until(() => sent.some(e => e.event === 5), 'the pointer move reaches the helper');
  phone.event('surface-switch', {from: 'trackpad', to: 'keyboard'});
  await shown('keyboard');
  // On a busy Mac a key is held long enough to repeat, as on a real keyboard. Nothing may stay down.
  const held = new Set();
  for (const e of sent) {
    if (e.event === 10) held.add('key ' + e.key); else if (e.event === 11) held.delete('key ' + e.key);
    else if ([1, 3].includes(e.event)) held.add('button ' + e.event); else if ([2, 4].includes(e.event)) held.delete('button ' + (e.event - 1));
  }
  assert.deepEqual([...held], [], 'every key or button that went down came up');
});

test('studio controller types, remapping and trigger feel reach the real helper in record mode', {...live, timeout:240000}, async t=>{
  const {setup,until,pause}=await import('./support/desktop-review-fixture.mjs');
  const {padConfig}=await import('../runtime/web/profile-model.mjs');
  const sent=[];
  const c=await setup(t,{ask:false,helperOptions:{startHelper:true,helper:await helper(),helperArgs:[],spawnHelper(file,args,options){
    const child=spawn(file,args,{...options,env:{...env,CONTROLLER_PLUS_HELPER_RECORD:'1'}});let buffer='';
    child.stdout.on('data',chunk=>{buffer+=chunk;for(let i;(i=buffer.indexOf('\n'))>=0;buffer=buffer.slice(i+1)){const f=JSON.parse(buffer.slice(0,i));if(f.type==='sent')sent.push(f);}});return child;
  }}});
  const p=await c.phone();await until(()=>c.app.getBackend().gamepadBackend==='CoreHID'&&c.app.getBackend().pointerMode==='position');await pause(80);
  // The record binary has no entitlement. Advertise availability only to exercise the
  // native report route; all device creation and HID writes remain recorded stubs.
  c.app.helperMessage({type:'capabilities',os:'macOS',gamepadAvailable:true,gamepadEntitled:true,gamepadBackend:'CoreHID'});
  // One Gamepad starter now; what games see is part of the profile (the first change makes "My Gamepad").
  let id='gamepad';assert.equal((await c.api({action:'studio-select',playerId:p.id,mode:'gamepad',id})).status,200);
  for(const type of ['xbox','playstation','nintendo']){
    const typed=await c.api({action:'studio-edit',playerId:p.id,mode:'gamepad',id,config:padConfig(type)});assert.equal(typed.status,200);id=typed.id;
    const mark=sent.length;p.input([0]);await until(()=>sent.slice(mark).some(f=>f.gamepad==='input'));
    const f=sent.slice(mark).find(f=>f.gamepad==='input');assert.equal(f.buttons[type==='nintendo'?1:0],1);assert.equal(f.report.length,64);p.input([]);await pause(30);
  }
  const config=padConfig();config.buttons[0]=3;config.buttons[1]=-1;config.triggerFeel='firm';
  assert.equal((await c.api({action:'studio-edit',playerId:p.id,mode:'gamepad',id,config})).status,200);
  const mark=sent.length;p.input([0,1]);await until(()=>sent.slice(mark).some(f=>f.gamepad==='input'));const f=sent.slice(mark).find(f=>f.gamepad==='input');assert.equal(f.buttons[3],1);assert.equal(f.buttons[1],0);p.input([]);
});
