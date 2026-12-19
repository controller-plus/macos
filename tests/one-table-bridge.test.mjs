// The one mapping model, through the real bridge with scripted phones and a recording helper:
// every control can send a gamepad button, a key (with modifiers), the mouse or nothing; a
// profile may mix them; the computer's gamepad exists only while a control sends a gamepad
// signal; and every held-input rule the studio review established holds in the new model.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {setup, until, pause} from './support/desktop-review-fixture.mjs';
import {ALLOWED_KEYS, BUILT_INS} from '../runtime/web/preset-model.mjs';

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

test('one profile mixes gamepad buttons, keys with modifiers, the mouse, the wheel and nothing', async t => {
  const {c, wire} = await start(t), p = await c.phone(), slot = p.seat().slot;
  await table(c, p, m => {
    m.buttons[0] = key('Space'); m.buttons[1] = key('KeyK', ['ShiftLeft', 'ControlLeft']); m.buttons[2] = {type:'mouse', button:0}; m.buttons[3] = {type:'wheel', step:'up'};
    m.buttons[4] = null; m.buttons[5] = pad(3); m.dpad[0] = pad(12);
    m.sticks[0] = {mode:'keys', directions:['KeyW', 'KeyS', 'KeyA', 'KeyD'].map(code => key(code))}; m.sticks[1] = {mode:'left', directions:[null, null, null, null]};
  });
  const press = async (ids, axes) => { const mark = wire.length; p.input(ids, axes); await settled(); return wire.slice(mark); };
  await t.test('a key', async () => {
    const trace = await press([0]);
    assert.deepEqual(keys(trace, true), ['Space']); assert.equal(pads(trace, slot).at(-1).buttons[0], 0, 'the A button no longer presses gamepad A');
    assert.deepEqual(keys(await press([]), false), ['Space']);
  });
  await t.test('a key with modifiers: modifiers go down first and come up last', async () => {
    assert.deepEqual(keys(await press([1]), true), ['ControlLeft', 'ShiftLeft', 'KeyK']);
    assert.deepEqual(keys(await press([]), false), ['KeyK', 'ControlLeft', 'ShiftLeft']);
  });
  await t.test('a mouse button', async () => {
    assert.deepEqual((await press([2])).filter(f => f.action === 'click').map(f => [f.button, f.down]), [[0, true]]);
    assert.deepEqual((await press([])).filter(f => f.action === 'click').map(f => [f.button, f.down]), [[0, false]]);
  });
  await t.test('a wheel step: one per press, however long it is held', async () => {
    const trace = await press([3]); await pause(120); p.input([3]); await settled();
    assert.deepEqual(wire.slice(wire.indexOf(trace[0])).filter(f => f.action === 'scroll').map(f => [f.x, f.y]), [[0, 40]]);
    await press([]);
  });
  await t.test('nothing', async () => { const trace = await press([4]); assert.deepEqual(trace.filter(f => f.type === 'system'), []); assert.deepEqual(pads(trace, slot).at(-1).buttons, Array(16).fill(0)); await press([]); });
  await t.test('a gamepad button, and a stick as the gamepad’s other stick', async () => {
    const trace = await press([5, 12], [0, 0, .5, -1]), frame = pads(trace, slot).at(-1);
    assert.equal(frame.buttons[3], 1); assert.equal(frame.buttons[5], 0); assert.equal(frame.buttons[12], 1); assert.deepEqual(frame.axes, [.5, -1, 0, 0], 'the right stick drives the gamepad’s left stick');
    assert.deepEqual(trace.filter(f => f.type === 'system'), []); await press([]);
  });
  await t.test('a stick as four keys', async () => {
    assert.deepEqual(keys(await press([], [0, -1, 0, 0]), true), ['KeyW']); assert.deepEqual(keys(await press([], [1, 0, 0, 0]), true), ['KeyD']);
    assert.deepEqual(keys(await press([]), false).sort(), ['KeyD']);
  });
  assert.deepEqual(held(wire), []);
  // The phone is told the same way as before: captions for keys, nothing new on the wire.
  const view = c.app.view(p.seat());
  assert.equal(view.kind, 'gamepad'); assert.equal(view.labels, 'standard'); assert.equal(view.captions['face.south'], 'Space'); assert.equal(view.captions['face.east'], 'Ctrl+Shift+K'); assert.equal(view.captions['stick.left'], 'WASD');
  assert.deepEqual(Object.keys(view).filter(k => !['kind', 'title', 'completeControls', 'labels', 'faceLabels', 'captions', 'hint', 'desktop', 'modes'].includes(k)), []);
});

test('the computer’s gamepad exists only while a control of the phone sends a gamepad signal', async t => {
  const {c, wire} = await start(t), p = await c.phone(), slot = p.seat().slot;
  p.input([0]); await until(() => pads(wire, slot).length, 'the Gamepad starter creates the gamepad'); p.input([]); await settled();
  assert(!wire.some(f => f.type === 'remove'));
  // A real gamepad with one button that also presses Escape is legitimate: the gamepad stays.
  let mark = wire.length, id = await table(c, p, m => { m.buttons[9] = key('Escape'); });
  p.input([9, 0]); await settled();
  assert(!wire.slice(mark).some(f => f.type === 'remove')); assert.equal(pads(wire.slice(mark), slot).at(-1).buttons[0], 1); assert.deepEqual(keys(wire.slice(mark), true), ['Escape']);
  p.input([]); await settled();
  // Keys alone: the gamepad goes away, and nothing more is sent to it.
  mark = wire.length; await ok(c, {action:'studio-select', playerId:p.id, mode:'gamepad', id:'arrows'});
  assert.deepEqual(wire.slice(mark).filter(f => f.type === 'remove').map(f => f.player), [slot]);
  mark = wire.length; p.input([0]); await settled(); p.input([]); await settled();
  assert.deepEqual(pads(wire.slice(mark)), []); assert.deepEqual(keys(wire.slice(mark), true), ['Space']); assert(!wire.slice(mark).some(f => f.type === 'remove'), 'removed once');
  assert.equal((await status(c)).room.players[0].gamepadCreated, false);
  // One control that sends a gamepad button brings it back.
  mark = wire.length; id = await table(c, p, m => { m.buttons[7] = pad(7); }, 'arrows');
  p.input([7]); await until(() => pads(wire.slice(mark), slot).some(f => f.buttons[7] === 1)); p.input([]); await settled();
  // And taking that one control away removes it again.
  mark = wire.length; const preset = (await status(c)).presets.presets.find(q => q.id === id); preset.buttons[7] = null;
  await ok(c, {action:'studio-edit', playerId:p.id, mode:'gamepad', id, preset});
  assert.deepEqual(wire.slice(mark).filter(f => f.type === 'remove').map(f => f.player), [slot]);
  // A phone that becomes a trackpad has no gamepad either.
  await ok(c, {action:'studio-select', playerId:p.id, mode:'gamepad', id:'gamepad'}); p.input([0]); await until(() => pads(wire, slot).at(-1)?.buttons[0] === 1); p.input([]); await settled();
  mark = wire.length; await ok(c, {action:'studio-select', playerId:p.id, mode:'trackpad', id:'pointer'});
  assert.deepEqual(wire.slice(mark).filter(f => f.type === 'remove').map(f => f.player), [slot]);
});

test('held input: every rule of the studio review, in the one-table model', async t => {
  // Two phones. p holds Space (a key), Left Ctrl + C (a chord), the left mouse button and gamepad
  // button 3 from one mixed profile; q holds Space too, from the Arrows and Space starter.
  async function scene(t, options) {
    const {c, wire} = await start(t, options), p = await c.phone({name:'First'}), q = await c.phone({name:'Second'});
    const id = await table(c, p, m => { m.buttons[0] = key('Space'); m.buttons[1] = key('KeyC', ['ControlLeft']); m.buttons[2] = {type:'mouse', button:0}; m.buttons[5] = pad(3); });
    await ok(c, {action:'studio-select', playerId:q.id, mode:'gamepad', id:'arrows'});
    p.input([0, 1, 2, 5]); q.input([0]);
    await until(() => ['click:0', 'key:ControlLeft', 'key:KeyC', 'key:Space'].every(x => held(wire).includes(x)) && pads(wire, p.seat().slot).at(-1)?.buttons[3] === 1, 'both phones hold');
    return {c, wire, p, q, id, mark:wire.length, slot:p.seat().slot};
  }
  const own = ['KeyC', 'ControlLeft'];
  async function finish(s, {pLifted = true} = {}) {
    const trace = s.wire.slice(s.mark);
    // What only the first phone held came up exactly once; Space stays down for the second phone.
    if (pLifted) { for (const k of own) assert.equal(ups(trace, k), 1, k + ' released once'); assert.equal(trace.filter(f => f.action === 'click' && f.button === 0 && !f.down).length, 1, 'mouse button released once'); }
    assert.equal(ups(trace, 'Space'), 0, 'the key the other phone holds stays down');
    assert(held(s.wire).includes('key:Space'));
    s.p.input?.([]); s.q.input([]); await settled();
    assert.deepEqual(held(s.wire), [], 'nothing stays down once both let go');
    assert.equal(ups(s.wire.slice(s.mark), 'Space'), 1, 'Space released once, when the last phone lets go');
    for (const k of own) assert.equal(ups(s.wire.slice(s.mark), k), 1, k + ' never released twice');
  }
  await t.test('changing a control’s target releases what it was holding', async t => {
    const s = await scene(t), preset = (await status(s.c)).presets.presets.find(x => x.id === s.id); preset.buttons[1] = key('KeyJ');
    await ok(s.c, {action:'studio-edit', playerId:s.p.id, mode:'gamepad', id:s.id, preset});
    assert.equal(s.wire.slice(s.mark).filter(f => f.type === 'neutral' && f.player === s.slot).length, 1, 'its gamepad let go once');
    await finish(s);
  });
  await t.test('a profile switch releases held keys and buttons once', async t => {
    const s = await scene(t); await ok(s.c, {action:'studio-select', playerId:s.p.id, mode:'gamepad', id:'retro'});
    await finish(s);
  });
  await t.test('a phone leaving releases held keys and buttons once', async t => {
    const s = await scene(t); s.p.ws.terminate(); await until(() => !s.p.seat().ws); s.p.input = null;
    await finish(s);
  });
  await t.test('a mode change releases held keys and buttons once', async t => {
    const s = await scene(t); await ok(s.c, {action:'studio-select', playerId:s.p.id, mode:'keyboard', id:'typing'});
    await finish(s);
  });
  await t.test('giving the profile to the other phone releases that phone’s holds, not the giver’s', async t => {
    const s = await scene(t); await ok(s.c, {action:'studio-give', playerId:s.p.id, mode:'gamepad', id:s.id, to:s.q.id});
    const trace = s.wire.slice(s.mark); for (const k of own) assert.equal(ups(trace, k), 0);
    assert(held(s.wire).includes('key:Space'), 'the giver still holds Space'); assert.equal(ups(trace, 'Space'), 0);
    s.p.input([]); s.q.input([]); await settled(); assert.deepEqual(held(s.wire), []); assert.equal(ups(s.wire.slice(s.mark), 'Space'), 1);
  });
  await t.test('saving an unchanged profile releases nothing', async t => {
    const s = await scene(t), preset = (await status(s.c)).presets.presets.find(x => x.id === s.id);
    await ok(s.c, {action:'studio-edit', playerId:s.p.id, mode:'gamepad', id:s.id, preset});
    await ok(s.c, {action:'studio-rename', playerId:s.p.id, mode:'gamepad', id:s.id, name:'Same table, new name'});
    const trace = s.wire.slice(s.mark);
    assert.deepEqual(trace.filter(f => f.type === 'system' && ['key', 'click', 'release'].includes(f.action)), []); assert.deepEqual(trace.filter(f => ['neutral', 'remove'].includes(f.type)), []);
    assert.deepEqual(held(s.wire), ['click:0', 'key:ControlLeft', 'key:KeyC', 'key:Space']);
    await finish(s, {pLifted:false});
  });
  await t.test('two phones holding the same key keep it down until both let go', async t => {
    const s = await scene(t);
    s.p.input([]); await settled(); assert.equal(ups(s.wire.slice(s.mark), 'Space'), 0); assert(held(s.wire).includes('key:Space'));
    s.p.input([0]); await settled(); assert.equal(keys(s.wire.slice(s.mark), true).filter(k => k === 'Space').length, 0, 'a key already down is not pressed again');
    s.q.input([]); await settled(); assert.equal(ups(s.wire.slice(s.mark), 'Space'), 0, 'the first phone still holds it');
    s.p.input([]); await settled(); assert.equal(ups(s.wire.slice(s.mark), 'Space'), 1); assert.deepEqual(held(s.wire), []);
  });
  await t.test('a page turn releases what a deck button holds, once, and nothing another phone holds', async t => {
    let unblock, started = false;
    const actionRunner = async (_action, ctx) => { ctx.native({type:'system', action:'key', key:'KeyP', down:true}); started = true; await new Promise(r => unblock = r); ctx.native({type:'system', action:'key', key:'KeyP', down:false}); return {ok:true}; };
    const {c, wire} = await start(t, {helperOptions:{actionRunner}}), p = await c.phone({name:'Deck'}), q = await c.phone({name:'Second'});
    await ok(c, {action:'studio-select', playerId:q.id, mode:'gamepad', id:'arrows'}); q.input([0]); await until(() => held(wire).includes('key:Space'));
    p.frame({type:'status', pro:true});
    const made = await ok(c, {action:'studio-select', playerId:p.id, mode:'deck', id:'browser'}), deck = structuredClone(made.decks.find(d => d.id === 'browser')); deck.pages.push({id:'second', name:'Second', keys:[]});
    const own = await ok(c, {action:'studio-edit', playerId:p.id, mode:'deck', id:'browser', deck}), saved = own.decks.find(d => d.id === own.id);
    p.event('deck-key', {page:saved.pages[0].id, key:saved.pages[0].keys[0].id}); await until(() => started && held(wire).includes('key:KeyP'), 'the deck button holds a key');
    const mark = wire.length; await ok(c, {action:'studio-page', playerId:p.id, mode:'deck', id:own.id, pageId:'second'});
    assert.equal(ups(wire.slice(mark), 'KeyP'), 1); assert.equal(ups(wire.slice(mark), 'Space'), 0);
    unblock(); await settled(); assert.equal(ups(wire.slice(mark), 'KeyP'), 1, 'the late release of the retired action is refused');
    q.input([]); await settled(); assert.deepEqual(held(wire), []);
  });
});

test('where no gamepad can be made, gamepad targets do nothing and say so; keys and the mouse work', async t => {
  for (const os of ['macOS', 'Windows', 'Linux']) await t.test(os, async t => {
    const {c, wire} = await start(t), fresh = await c.phone({name:'Nobody chose'}), chosen = await c.phone({name:'Gamepad chosen'}), mixed = await c.phone({name:'Mixed'});
    await ok(c, {action:'studio-select', playerId:chosen.id, mode:'gamepad', id:'gamepad'});
    await table(c, mixed, m => { m.buttons[0] = key('KeyZ'); });
    caps(c, false, os);
    const player = async p => (await status(c)).room.players.find(x => x.id === p.id);
    // A phone nobody chose for starts with keys, so its first press does something.
    assert.equal((await player(fresh)).effectivePresetId, 'arrows'); assert.equal((await player(fresh)).inputProblem, null);
    // The Gamepad starter explains itself instead of silently doing nothing.
    const problem = (await player(chosen)).inputProblem;
    assert.equal(problem.code, 'gamepad'); assert.match(problem.text, /gamepad/i); assert.match(problem.text, /keys and the mouse work/);
    assert.equal((await player(chosen)).effectivePresetId, 'gamepad', 'the owner’s choice is not replaced');
    assert.match(c.app.view(chosen.seat()).hint, /Gamepad buttons are off/);
    const mark = wire.length;
    fresh.input([0]); chosen.input([0]); mixed.input([0, 1]); await settled();
    assert.deepEqual(pads(wire.slice(mark)), [], 'no gamepad frame is sent'); assert.deepEqual(keys(wire.slice(mark), true).sort(), ['KeyZ', 'Space']);
    fresh.input([]); chosen.input([]); mixed.input([]); await settled(); assert.deepEqual(held(wire), []);
    // When a gamepad can be made, the chosen and the mixed profile send to it, and the phone
    // nobody chose for becomes a gamepad too.
    caps(c, true, os); const again = wire.length;
    assert.equal((await player(fresh)).effectivePresetId, 'gamepad'); assert.equal((await player(chosen)).inputProblem, null);
    fresh.input([0]); chosen.input([0]); mixed.input([0, 1]); await settled();
    assert.deepEqual([...new Set(pads(wire.slice(again)).map(f => f.player))].sort(), [fresh, chosen, mixed].map(p => p.seat().slot).sort());
    assert.deepEqual(keys(wire.slice(again), true), ['KeyZ']);
  });
});

test('a stick tap that waited for a second tap is sent to the gamepad, and a double tap to the keyboard', async t => {
  let now = 1000;
  const {c, wire} = await start(t, {clock:() => now}), p = await c.phone(), slot = p.seat().slot;
  await table(c, p, m => { m.sticks[0].doubleTap = key('Escape'); });
  const keep = setInterval(() => p.seat() && (p.seat().lastInput = now), 5); t.after(() => clearInterval(keep));
  let mark = wire.length; p.input([10]); await settled(); p.input([]); await settled();
  assert(!pads(wire.slice(mark), slot).some(f => f.buttons[10]), 'the tap waits to see whether a second follows');
  now += 350; await until(() => pads(wire.slice(mark), slot).some(f => f.buttons[10] === 1), 'the single tap presses the stick button');
  await until(() => pads(wire.slice(mark), slot).at(-1).buttons[10] === 0, 'and lets go by itself');
  mark = wire.length; p.input([10]); await settled(); p.input([]); await settled(); now += 100; p.input([10]); await settled(); p.input([]); await settled();
  assert.deepEqual(keys(wire.slice(mark), true), ['Escape']); assert.deepEqual(keys(wire.slice(mark), false), ['Escape']);
  assert(!pads(wire.slice(mark), slot).some(f => f.buttons[10]));
});

test('a stick’s double tap keeps its modifiers: Cmd goes down before C and comes up after it', async t => {
  let now = 1000;
  const {c, wire} = await start(t, {clock:() => now}), p = await c.phone();
  await table(c, p, m => { m.sticks[0].doubleTap = key('KeyC', ['MetaLeft']); });
  const keep = setInterval(() => p.seat() && (p.seat().lastInput = now), 5); t.after(() => clearInterval(keep));
  const mark = wire.length; p.input([10]); await settled(); p.input([]); await settled(); now += 100; p.input([10]); await settled(); p.input([]); await settled();
  await until(() => keys(wire.slice(mark), false).includes('MetaLeft'), 'Cmd comes up');
  const order = wire.slice(mark).filter(f => f.type === 'system' && f.action === 'key').map(f => (f.down ? '+' : '-') + f.key);
  assert.deepEqual(order, ['+MetaLeft', '+KeyC', '-KeyC', '-MetaLeft']);
});

test('turning the last control to Nothing leaves everything off; the gamepad does not come back', async t => {
  const {c, wire} = await start(t), p = await c.phone(), slot = p.seat().slot;
  // Gamepad with everything off except A, then A off too, as the studio's Nothing tiles send it.
  let id = await table(c, p, m => { m.buttons = m.buttons.map((t, i) => i === 0 ? t : null); m.dpad = [null, null, null, null]; m.sticks.forEach(s => { s.mode = 'off'; }); });
  const saved = async () => (await status(c)).presets.presets.find(x => x.id === id);
  const preset = await saved(); assert.equal(preset.kind, 'gamepad', 'A alone still sends a gamepad button'); preset.buttons[0] = null;
  id = (await ok(c, {action:'studio-edit', playerId:p.id, mode:'gamepad', id, preset})).id;
  const after = await saved();
  assert.deepEqual([...after.buttons, ...after.dpad].filter(Boolean), [], 'every button and D-pad direction stays off');
  assert.deepEqual(after.sticks.map(s => s.mode), ['off', 'off']);
  const mark = wire.length; p.input([0]); await pause(120); p.input([]); await pause(60);
  assert(!pads(wire.slice(mark), slot).some(f => f.buttons[0]), 'A sends nothing');
});

test('what games see: the phone is told the family’s lettering, and shapes only if it can draw them', async t => {
  const {c} = await start(t), p = await c.phone();
  const view = () => c.app.view(p.seat());
  let id = await table(c, p, m => { m.type = 'playstation'; });
  assert.equal(view().labels, 'standard', 'a phone that does not list shapes keeps its letters'); assert.equal(view().faceLabels, undefined);
  p.frame({type:'settings', settings:[{id:'labels', title:'Button letters', value:'auto', options:[['auto', 'Follow game'], ['standard', 'A at the bottom (Xbox style)'], ['classic', 'B at the bottom (Nintendo style)'], ['playstation', 'Shapes (PlayStation style)']]}]});
  await until(() => p.seat().settings); assert.equal(view().labels, 'playstation');
  assert.equal((await status(c)).room.players[0].labelShapes, true);
  // Moving a face button sends what each one sends, in the standard letters, as before.
  const preset = (await status(c)).presets.presets.find(x => x.id === id); preset.buttons[0] = pad(3); preset.buttons[1] = key('Enter');
  await ok(c, {action:'studio-edit', playerId:p.id, mode:'gamepad', id, preset});
  assert.deepEqual(view().faceLabels, {'face.south':'Y', 'face.east':'B', 'face.west':'X', 'face.north':'Y'}); assert.equal(view().captions['face.east'], 'Enter');
  // Nintendo is its own arrangement: B at the bottom, and the bottom button sends B.
  await ok(c, {action:'studio-select', playerId:p.id, mode:'gamepad', id:'gamepad'});
  id = await table(c, p, m => { m.type = 'nintendo'; for (let i = 0; i < 4; i++) m.buttons[i] = pad([1, 0, 3, 2][i]); });
  assert.equal(view().labels, 'classic'); assert.equal(view().faceLabels, undefined);
  // The computer sets the phone's own choice only to a value the phone offered.
  assert.equal((await c.api({action:'phone-settings', playerId:p.id, set:{labels:'playstation'}})).status, 200);
  p.frame({type:'settings', settings:[{id:'labels', title:'Button letters', value:'auto', options:[['auto', 'Follow game'], ['standard', 'A'], ['classic', 'B']]}]});
  await until(() => !p.seat().settings[0].options.some(o => o[0] === 'playstation'));
  assert.equal((await c.api({action:'phone-settings', playerId:p.id, set:{labels:'playstation'}})).status, 400);
});
