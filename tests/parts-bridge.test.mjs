// A controller built from parts, through the real bridge with scripted phones and a recording
// helper (qa/parts/CONTRACT.md): the profile's parts travel in the view with the fields older
// phones read; buttons with no gamepad button arrive as part-keys and go through the one table
// like any other control; and every held-input rule holds for them.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {setup, until, pause} from './support/desktop-review-fixture.mjs';
import {ALLOWED_KEYS, BUILT_INS, validatePreset, extraIds, usesPad, usesSystem} from '../runtime/web/preset-model.mjs';
import {presetOutput} from '../runtime/presets.mjs';
import {partRows} from '../runtime/sdk/web/gamepad-parts.mjs';

function recorder() { const wire = []; return {wire, startHelper:true, helper:'/fixture/record-only', spawnHelper() { const p = new EventEmitter(); p.stdin = new PassThrough(); p.stdout = new PassThrough(); p.stderr = new PassThrough(); p.exitCode = null; p.kill = () => { if (p.exitCode !== null) return; p.exitCode = 0; p.emit('exit', 0); }; p.stdin.on('finish', p.kill); p.stdin.on('data', raw => String(raw).trim().split('\n').forEach(s => wire.push(JSON.parse(s)))); return p; }}; }
// What the helper is holding after a list of frames.
function held(wire) { const h = new Set(); for (const f of wire) { if (f.type !== 'system') continue; if (f.action === 'release') h.clear(); if (['key', 'click'].includes(f.action)) { const id = f.action + ':' + (f.key ?? f.button); if (f.down) h.add(id); else h.delete(id); } } return [...h].sort(); }
const keys = (wire, down) => wire.filter(f => f.type === 'system' && f.action === 'key' && f.down === down).map(f => f.key);
const ups = (wire, key) => wire.filter(f => f.type === 'system' && f.action === 'key' && f.key === key && !f.down).length;
const pads = (wire, slot) => wire.filter(f => f.type === 'input' && (slot === undefined || f.player === slot));
const status = async c => (await (await fetch(c.base + '/api/status', {headers:{Authorization:'Bearer ' + c.app.ownerToken}})).json());
async function ok(c, body) { const r = await c.api(body); assert.equal(r.status, 200, JSON.stringify(r)); return r; }
const caps = (c, gamepad = true, os = 'macOS') => { c.app.helperMessage({type:'capabilities', os, gamepadEntitled:gamepad, gamepadAvailable:gamepad, gamepadBackend:'CoreHID', systemAvailable:true, systemEnabled:true, supportedKeys:ALLOWED_KEYS}); c.app.helperMessage({type:'system-permission', enabled:true}); };
const starter = id => structuredClone(BUILT_INS.find(p => p.id === id));
const pad = button => ({type:'pad', button}), key = (code, mods) => (mods ? {type:'key', code, mods} : {type:'key', code});
/** The owner edits this phone's table at the computer; returns the profile's id. */
async function table(c, p, edit, from = 'gamepad') { const preset = starter(from); edit(preset); return (await ok(c, {action:'studio-edit', playerId:p.id, mode:'gamepad', id:from, preset})).id; }
async function start(t, options = {}) { const rec = recorder(), c = await setup(t, {ask:false, ...options, helperOptions:{...rec, ...(options.helperOptions || {})}}); caps(c); return {c, rec, wire:rec.wire}; }
const settled = () => pause(40);
const NINES = {left:'buttons-9', right:'buttons-9', shoulders:'none'};
const LAYOUT = (value = 'classic') => ({id:'layout', title:'Layout', value, options:[['auto', 'Follow game'], ['full', 'Two sticks'], ['classic', 'D-pad'], ['stick', 'One stick'], ['two', 'Two buttons']]});
const PART_ROWS = (left, right, shoulders) => partRows({left, right, shoulders}).map(({help, ...row}) => row);

test('a profile stores its parts and a target for each extra button; nothing else changes', () => {
  const base = starter('gamepad');
  // Nine and nine: the right side takes the face buttons, L, R, L2, R2 and the stick clicks; the
  // left's 2 to 9 have no gamepad button and wait for a target.
  assert.deepEqual(extraIds(NINES), [2, 3, 4, 5, 6, 7, 8, 9].map(n => 'part.left.' + n));
  const saved = validatePreset({...base, id:'nines', name:'Nines', parts:{...NINES, names:{'part.left.5':'Esc'}, colors:{'part.left.5':1}},
    extras:{'part.left.5':key('Escape'), 'part.left.6':pad(9), 'part.left.7':{type:'mouse', button:1}, 'part.left.8':null, 'part.left.1':key('KeyZ'), 'part.right.9':key('KeyZ'), ['__proto__']:key('KeyZ')}});
  assert.deepEqual(saved.parts, {...NINES, names:{'part.left.5':'Esc'}, colors:{'part.left.5':1}});
  assert.deepEqual(saved.extras, {'part.left.5':key('Escape'), 'part.left.6':pad(9), 'part.left.7':{type:'mouse', button:1}}, 'targets of buttons that are not extras, and Nothing, are not stored');
  assert.equal(Object.getPrototypeOf(saved.extras), Object.prototype);
  assert.equal(usesSystem(saved), true); assert.equal(usesPad(saved), true);
  // Changing a side keeps every target whose button is still there.
  // A six on the left: its first button takes R3 (the last free gamepad button), 2 to 6 are extras.
  assert.deepEqual(Object.keys(validatePreset({...saved, parts:{...NINES, left:'buttons-6'}}).extras), ['part.left.5', 'part.left.6']);
  assert.deepEqual(Object.keys(validatePreset({...saved, parts:{...NINES, shoulders:'lr-triggers'}}).extras), ['part.left.5', 'part.left.6', 'part.left.7']);
  // A profile without parts is exactly what it was.
  assert.deepEqual(validatePreset(base), validatePreset(structuredClone(base)));
  assert.equal(Object.hasOwn(validatePreset(base), 'parts'), false); assert.equal(Object.hasOwn(validatePreset(base), 'extras'), false);
  for (const bad of [{parts:{left:'wheel', right:'dpad', shoulders:'lr'}}, {parts:'dpad'}, {extras:{}}, {parts:NINES, extras:[]}, {parts:NINES, extras:{'part.left.5':{type:'key', code:'NotAKey'}}}])
    assert.throws(() => validatePreset({...base, id:'bad', name:'Bad', ...bad}), Error, JSON.stringify(bad));
  // The engine: a held extra sends its target; one it does not know sends nothing.
  const out = presetOutput(saved, [0, 0, 0, 0], Array(16).fill(0), true, 16, ['part.left.5', 'part.left.6', 'part.left.7', 'part.left.8', 'part.left.1', 'toString']);
  assert.deepEqual([...out.keys], ['Escape']); assert.deepEqual([...out.mouse], [1]); assert.equal(out.pad.buttons[9], 1); assert.equal(out.pad.buttons.filter(Boolean).length, 1);
});

test('the view asks for the parts and fills the fields older phones read', async t => {
  const {c} = await start(t), p = await c.phone(), view = () => c.app.view(p.seat());
  assert.equal(view().parts, undefined); assert.equal(view().completeControls, true, 'a profile without parts: as before');
  await table(c, p, m => { m.parts = {left:'dpad', right:'buttons-6', shoulders:'none'}; });
  assert.deepEqual(view().parts, {left:'dpad', right:'buttons-6', shoulders:'none'});
  assert.equal(view().completeControls, false, 'C and Z send L and R: the D-pad layout has everything');
  await table(c, p, m => { m.parts = NINES; }, 'gamepad');
  assert.deepEqual(view().parts, NINES); assert.equal(view().completeControls, true, 'the nine needs L2, R2 and the stick clicks: the full layout');
});

test('extra buttons go through the one table: keys, gamepad buttons, the mouse, and only ids the profile knows', async t => {
  const {c, wire} = await start(t), p = await c.phone(), slot = p.seat().slot;
  await table(c, p, m => { m.parts = NINES; m.extras = {'part.left.5':key('KeyQ'), 'part.left.6':pad(4), 'part.left.7':key('KeyC', ['ControlLeft']), 'part.left.8':{type:'wheel', step:'down'}}; });
  const hold = async (held, ids = []) => { const mark = wire.length; p.input(ids); p.event('part-keys', {held}); await settled(); return wire.slice(mark); };
  let trace = await hold(['part.left.5']);
  assert.deepEqual(keys(trace, true), ['KeyQ']);
  trace = await hold(['part.left.5', 'part.left.6']);
  assert.equal(pads(trace, slot).at(-1).buttons[4], 1, 'an extra on a gamepad button presses it'); assert.deepEqual(keys(trace, true), [], 'Q stays down, not pressed again');
  trace = await hold(['part.left.7']);
  assert.deepEqual(keys(trace, false), ['KeyQ']); assert.deepEqual(keys(trace, true), ['ControlLeft', 'KeyC']); assert.equal(pads(trace, slot).at(-1).buttons[4], 0);
  trace = await hold(['part.left.8']); await pause(60); p.event('part-keys', {held:['part.left.8']}); await settled();
  assert.equal(wire.slice(wire.indexOf(trace[0])).filter(f => f.action === 'scroll').length, 1, 'a wheel step once per press');
  // Ids of buttons that are not extras, of another combination, or garbage: ignored.
  trace = await hold(['part.left.1', 'part.right.9', 'part.left.12', 'face.south']);
  assert.deepEqual(trace.filter(f => f.type === 'system' && f.down), []);
  for (const payload of [null, {}, {held:'part.left.5'}, {held:Array(19).fill('part.left.5')}, {held:[5]}]) { const mark = wire.length; p.event('part-keys', payload); await settled(); assert.deepEqual(wire.slice(mark).filter(f => f.type === 'system' && f.down), [], JSON.stringify(payload)); }
  await hold([]);
  assert.deepEqual(held(wire), []);
  // The studio sees held extras in its monitor.
  p.input([]); p.event('part-keys', {held:['part.left.5']}); await until(() => p.seat().extras?.size === 1);
  await hold([]);
});

test('held extras follow every held-input rule', async t => {
  async function scene(t) {
    const {c, wire} = await start(t), p = await c.phone({name:'First'}), q = await c.phone({name:'Second'});
    const id = await table(c, p, m => { m.parts = NINES; m.extras = {'part.left.5':key('Space'), 'part.left.6':key('KeyC', ['ControlLeft']), 'part.left.7':pad(4)}; });
    await ok(c, {action:'studio-select', playerId:q.id, mode:'gamepad', id:'arrows'});
    p.input([]); p.event('part-keys', {held:['part.left.5', 'part.left.6', 'part.left.7']}); q.input([0]);
    await until(() => ['key:ControlLeft', 'key:KeyC', 'key:Space'].every(x => held(wire).includes(x)) && pads(wire, p.seat().slot).at(-1)?.buttons[4] === 1, 'both phones hold');
    return {c, wire, p, q, id, mark:wire.length, slot:p.seat().slot};
  }
  async function finish(s) {
    const trace = s.wire.slice(s.mark);
    for (const k of ['KeyC', 'ControlLeft']) assert.equal(ups(trace, k), 1, k + ' released once');
    assert.equal(ups(trace, 'Space'), 0, 'the other phone still holds Space'); assert(held(s.wire).includes('key:Space'));
    s.q.input([]); await settled();
    assert.deepEqual(held(s.wire), []); assert.equal(ups(s.wire.slice(s.mark), 'Space'), 1);
  }
  await t.test('a profile switch', async t => { const s = await scene(t); await ok(s.c, {action:'studio-select', playerId:s.p.id, mode:'gamepad', id:'retro'}); await finish(s); });
  await t.test('changing the extra’s target', async t => {
    const s = await scene(t), preset = (await status(s.c)).presets.presets.find(x => x.id === s.id); preset.extras['part.left.6'] = key('KeyJ');
    await ok(s.c, {action:'studio-edit', playerId:s.p.id, mode:'gamepad', id:s.id, preset}); await finish(s);
  });
  await t.test('the phone leaving', async t => { const s = await scene(t); s.p.ws.terminate(); await until(() => !s.p.seat().ws); await finish(s); });
  await t.test('a mode change', async t => { const s = await scene(t); await ok(s.c, {action:'studio-select', playerId:s.p.id, mode:'keyboard', id:'typing'}); await finish(s); });
  await t.test('two phones holding the same key keep it down until both let go', async t => {
    const s = await scene(t);
    s.p.event('part-keys', {held:['part.left.6', 'part.left.7']}); await settled();
    assert.equal(ups(s.wire.slice(s.mark), 'Space'), 0, 'the second phone still holds Space');
    s.q.input([]); await settled(); assert.equal(ups(s.wire.slice(s.mark), 'Space'), 1);
    s.p.event('part-keys', {held:[]}); await settled(); assert.deepEqual(held(s.wire), []);
  });
});

test('stale input releases held extras', async t => {
  let now = 1000;
  const {c, wire} = await start(t, {clock:() => now}), p = await c.phone();
  await table(c, p, m => { m.parts = NINES; m.extras = {'part.left.5':key('KeyQ')}; });
  p.input([]); p.event('part-keys', {held:['part.left.5']}); await until(() => held(wire).includes('key:KeyQ'));
  const mark = wire.length; now += 5000;
  await until(() => ups(wire.slice(mark), 'KeyQ') === 1, 'the input watchdog lets go');
  await pause(80); assert.equal(ups(wire.slice(mark), 'KeyQ'), 1, 'once');
});

test('a profile’s parts show on the phone: a phone with its own layout is set back to Follow the game once', async t => {
  const {c} = await start(t), p = await c.phone();
  p.frame({type:'settings', settings:[LAYOUT('classic'), ...PART_ROWS('dpad', 'buttons-4', 'lr')]}); await until(() => p.seat().settings);
  const pushes = () => p.frames.filter(f => f.type === 'settings' && f.set?.layout === 'auto').length;
  const id = await table(c, p, m => { m.parts = NINES; });
  await until(() => pushes() === 1, 'the phone is asked to follow the profile');
  // Editing another control of the same profile does not ask again (the player may have chosen since).
  const preset = (await status(c)).presets.presets.find(x => x.id === id); preset.buttons[0] = key('Space');
  await ok(c, {action:'studio-edit', playerId:p.id, mode:'gamepad', id, preset}); await pause(60); assert.equal(pushes(), 1);
  // New parts ask again; a profile without parts never asks.
  preset.parts = {...NINES, left:'dpad'}; await ok(c, {action:'studio-edit', playerId:p.id, mode:'gamepad', id, preset}); await until(() => pushes() === 2);
  await ok(c, {action:'studio-select', playerId:p.id, mode:'gamepad', id:'gamepad'}); await pause(60); assert.equal(pushes(), 2);
  // A phone that follows the game already is not asked.
  const q = await c.phone({name:'Following'}); q.frame({type:'settings', settings:[LAYOUT('auto')]}); await until(() => q.seat().settings);
  await ok(c, {action:'studio-give', playerId:p.id, mode:'gamepad', id, to:q.id}); await pause(60);
  assert.equal(q.frames.filter(f => f.type === 'settings' && f.set).length, 0);
  assert.deepEqual(c.app.view(q.seat()).parts, {...NINES, left:'dpad'});
});

// What the phone draws decides what the computer makes for it (qa/parts/CONTRACT.md): a control the
// phone does not draw keeps its saved target, and asks for no gamepad and no Accessibility.
const FULL_ROWS = () => PART_ROWS('stick-dpad', 'stick-buttons', 'lr-triggers');
test('a built controller whose drawn controls all press keys makes no gamepad; its hidden gamepad targets come back with a layout that has them', async t => {
  const {c, wire} = await start(t), p = await c.phone({version:'1.13.0'}), slot = () => p.seat().slot, view = () => c.app.view(p.seat());
  // Nine and nine, no shoulders: every visible button presses a key. The D-pad and the sticks it
  // does not have keep the Gamepad starter's gamepad targets.
  p.frame({type:'settings', settings:[LAYOUT('auto'), ...FULL_ROWS()]}); await until(() => p.seat().settings);
  const id = await table(c, p, m => { m.parts = NINES; m.buttons = m.buttons.map(() => key('KeyJ')); m.extras = Object.fromEntries(extraIds(NINES).map(x => [x, key('KeyK')])); });
  const saved = (await status(c)).presets.presets.find(x => x.id === id);
  assert.deepEqual(saved.dpad, [12, 13, 14, 15].map(pad)); assert.deepEqual(saved.sticks.map(s => s.mode), ['left', 'right']);
  // The phone follows the computer and now draws the nine and nine.
  p.frame({type:'settings', settings:[LAYOUT('auto'), ...PART_ROWS('buttons-9', 'buttons-9', 'none')]}); await until(() => p.seat().settings.find(r => r.id === 'part-left').value === 'buttons-9');
  let mark = wire.length;
  p.input([0]); await settled(); p.input([]); p.event('part-keys', {held:['part.left.5']}); await settled(); p.event('part-keys', {held:[]}); await settled();
  assert.deepEqual(keys(wire.slice(mark), true), ['KeyJ', 'KeyK'], 'the visible buttons press their keys');
  assert.deepEqual(pads(wire.slice(mark)), [], 'no gamepad: no control the phone draws sends one');
  assert.match(view().hint, /ready to play/);
  assert.deepEqual(held(wire), []);
  // The player chooses Two sticks on the phone: the D-pad's saved gamepad buttons work again.
  p.frame({type:'settings', settings:[LAYOUT('full'), ...FULL_ROWS()]}); await until(() => p.seat().settings[0].value === 'full');
  mark = wire.length; p.input([12]); await settled();
  assert.equal(pads(wire.slice(mark), slot()).at(-1)?.buttons[12], 1, 'D-pad up sends its gamepad button');
  p.input([]); await settled();
  // Following the computer again: the nine and nine, and the gamepad goes.
  mark = wire.length;
  p.frame({type:'settings', settings:[LAYOUT('auto'), ...PART_ROWS('buttons-9', 'buttons-9', 'none')]}); await settled();
  assert.ok(wire.slice(mark).some(f => f.type === 'remove' && f.player === slot()), 'the gamepad is removed');
  mark = wire.length; p.input([0]); await settled(); p.input([]); await settled();
  assert.deepEqual(pads(wire.slice(mark)), []); assert.deepEqual(keys(wire.slice(mark), true), ['KeyJ']);
  // An older phone that cannot draw parts shows the nearest built-in layout, D-pad and sticks
  // included: its D-pad still sends the saved gamepad buttons.
  const old = await c.phone({name:'Older phone', version:'1.12.0'});
  old.frame({type:'settings', settings:[LAYOUT('auto')]}); await until(() => old.seat().settings);
  await ok(c, {action:'studio-give', playerId:p.id, mode:'gamepad', id, to:old.id});
  mark = wire.length; old.input([12]); await settled();
  assert.equal(pads(wire.slice(mark), old.seat().slot).at(-1)?.buttons[12], 1);
  old.input([]); await settled();
});

test('only the controls a phone draws ask this Mac for Accessibility', async t => {
  const {c, wire} = await start(t);
  // This Mac has not let Controller+ press keys.
  c.app.helperMessage({type:'capabilities', os:'macOS', gamepadEntitled:true, gamepadAvailable:true, gamepadBackend:'CoreHID', systemAvailable:false, systemEnabled:false, supportedKeys:ALLOWED_KEYS});
  c.app.helperMessage({type:'system-permission', enabled:false});
  const problem = async q => (await status(c)).room.players.find(x => x.id === q.id).inputProblem?.code ?? null;
  const asks = trace => trace.filter(f => f.type === 'system-permission' && f.enabled === true).length;
  const p = await c.phone({name:'Parts phone'}), old = await c.phone({name:'Older phone', version:'1.12.0'});
  p.frame({type:'settings', settings:[LAYOUT('auto'), ...FULL_ROWS()]}); old.frame({type:'settings', settings:[LAYOUT('auto')]});
  await until(() => p.seat().settings && old.seat().settings);
  // Four face buttons and nothing else, all on gamepad buttons; the D-pad it does not have presses the arrow keys.
  const FOUR = {left:'none', right:'buttons-4', shoulders:'none'};
  const id = await table(c, p, m => { m.parts = FOUR; m.dpad = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].map(code => key(code)); });
  p.frame({type:'settings', settings:[LAYOUT('auto'), ...PART_ROWS('none', 'buttons-4', 'none')]}); await until(() => p.seat().settings.find(r => r.id === 'part-left').value === 'none');
  assert.equal(await problem(p), null, 'nothing this phone draws presses a key');
  let mark = wire.length; await pause(1300);
  assert.equal(asks(wire.slice(mark)), 0, 'this Mac is not asked for Accessibility');
  mark = wire.length; p.input([0]); await settled(); p.input([]); await settled();
  assert.equal(pads(wire.slice(mark), p.seat().slot).some(f => f.buttons[0] === 1), true, 'A still sends its gamepad button');
  // The older phone shows the nearest built-in layout, which has the D-pad: its arrow keys need Accessibility.
  await ok(c, {action:'studio-give', playerId:p.id, mode:'gamepad', id, to:old.id});
  assert.equal(await problem(old), 'accessibility');
  mark = wire.length; await until(() => asks(wire.slice(mark)) > 0, 'this Mac is asked for Accessibility');
});
