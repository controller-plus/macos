// The two profile stores of 1.12.0 (presets.json: key layouts; profiles.json: gamepad, trackpad
// and keyboard profiles) are read into the one table without loss, written to a new file, and
// never touched again. The old stores here are made by the real 1.12.0 code (commit 5762061),
// and the copies under tests/fixtures/desktop-1.12.0 are what that code wrote on 11 November 2026
// (regenerate with ONE_TABLE_WRITE_FIXTURES=<folder> and this test).
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {legacyRuntime, RELEASE_1_12_0} from './support/legacy-runtime.mjs';
import {openPresets, presetOutput, migrateLegacy} from '../runtime/presets.mjs';
import {openProfiles} from '../runtime/profiles.mjs';
import {toPadConfig, padConfig, usesPad, usesSystem, BUILT_INS} from '../runtime/web/preset-model.mjs';

const FIXTURES = fileURLToPath(new URL('./fixtures/desktop-1.12.0/', import.meta.url));
const folder = async t => { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'one-table-')); t.after(() => fs.rm(dir, {recursive:true, force:true})); return dir; };
const bytes = async dir => Object.fromEntries(await Promise.all(['presets.json', 'profiles.json'].map(async name => [name, await fs.readFile(path.join(dir, name), 'utf8')])));

// Everything an owner could have saved in 1.12.0, through its own stores.
async function saveWith1120(root, dir) {
  const [P, F] = await Promise.all(['runtime/presets.mjs', 'runtime/profiles.mjs'].map(name => import(pathToFileURL(path.join(root, name)))));
  const presets = await P.openPresets(dir), profiles = await F.openProfiles(dir);
  // Key layouts: every kind of target 1.12.0 had, stick speed, tap and double tap.
  const shooter = (await presets.action({action:'preset-duplicate', id:'wasd', name:'Shooter keys'})).id, edited = presets.get(shooter);
  edited.buttons[0] = {type:'key', code:'Backspace'}; edited.buttons[1] = {type:'double-click'}; edited.buttons[2] = {type:'mouse', button:2}; edited.buttons[3] = null;
  edited.buttons[10] = {type:'key', code:'Escape'}; edited.sticks[0].doubleTap = {type:'key', code:'Enter'}; edited.sticks[1].speed = 2;
  edited.dpad[0] = {type:'key', code:'NumpadEnter'};
  await presets.action({action:'preset-save', id:shooter, preset:edited});
  const emulator = (await presets.action({action:'preset-duplicate', id:'retro', name:'Emulator'})).id;
  const scroller = (await presets.action({action:'preset-duplicate', id:'arrows', name:'Reader'})).id, reading = presets.get(scroller);
  reading.sticks[1] = {mode:'scroll', directions:[null, null, null, null], speed:.5}; reading.sticks[0] = {mode:'off', directions:[null, null, null, null]};
  await presets.action({action:'preset-save', id:scroller, preset:reading});
  // A copy of the Gamepad layout: in 1.12.0 that meant "this phone is the native gamepad".
  const plain = (await presets.action({action:'preset-duplicate', id:'gamepad', name:'Plain pad'})).id;
  // Gamepad profiles: type, shape, a remap, Nothing, two controls on one button, dead zones,
  // inversion, swapped sticks, trigger feel.
  const one = padConfig('nintendo'); one.shape = 'wheel'; one.sticks[0].deadzone = .1; one.sticks[1].invertY = true; one.buttons[4] = -1; one.swapSticks = true; one.triggerFeel = 'firm';
  const rocket = await profiles.edit('pad-nintendo', {name:'Rocket League', config:one});
  const two = padConfig('playstation'); two.buttons[0] = 3; two.buttons[1] = 3; two.buttons[12] = 0; two.sticks[1].deadzone = .25; two.triggerFeel = 'soft';
  const racer = await profiles.edit('pad-playstation', {name:'Racer', config:two});
  const fast = await profiles.edit('pointer', {name:'Fast pointer', config:{speed:2}});
  const turkish = await profiles.edit('typing', {name:'Turkish', config:{language:'tr'}});
  // Phones: a key layout with mouse approval; each built-in gamepad type; own gamepad profiles;
  // one that copied the Gamepad layout; one known only to the profile store.
  // (1.12.0 also kept a second pointer to a phone's key layout in profiles.json; a starter's name is used for it here.)
  await presets.assign('phone-layout', shooter); await profiles.reference('phone-layout', 'keys', 'wasd'); await presets.grantLayout('phone-layout');
  await presets.assign('phone-playstation', 'gamepad'); await profiles.assign('phone-playstation', 'pad-playstation');
  await presets.assign('phone-xbox', 'gamepad'); await profiles.assign('phone-xbox', 'pad-xbox');
  await presets.assign('phone-own', 'gamepad'); await profiles.assign('phone-own', rocket.id); await profiles.assign('phone-own', fast.id); await profiles.assign('phone-own', turkish.id); await profiles.reference('phone-own', 'deck', 'media');
  await presets.assign('phone-plain', plain); await profiles.assign('phone-plain', racer.id);
  await presets.assign('phone-emulator', emulator); await profiles.assign('phone-emulator', rocket.id);
  await profiles.assign('phone-nintendo', 'pad-nintendo');
  await profiles.setDefault('gamepad', racer.id);
  await presets.flush(); await profiles.flush();
  return {P, F, ids:{shooter, emulator, scroller, plain, rocket:rocket.id, racer:racer.id, fast:fast.id, turkish:turkish.id}};
}

// The properties that must hold for any pair of 1.12.0 files.
async function checkMigration(t, dir, old) {
  const before = await bytes(dir), rawPresets = JSON.parse(before['presets.json']), rawProfiles = JSON.parse(before['profiles.json']);
  const presets = await openPresets(dir), profiles = await openProfiles(dir);
  assert.equal(presets.warning, ''); assert.equal(profiles.warning, '');
  await t.test('every key layout is the same profile, with the same id, name and table', () => {
    for (const p of rawPresets.custom.filter(p => p.kind === 'keys')) assert.deepEqual(presets.get(p.id), p);
    for (const p of rawPresets.custom.filter(p => p.kind === 'gamepad')) {
      const next = presets.get(p.id);
      assert.equal(next.name, p.name); assert.equal(next.base, p.base);
      assert.deepEqual(toPadConfig(next), padConfig('xbox'), 'a copy of the native gamepad is the gamepad table');
    }
  });
  await t.test('every gamepad profile is the same profile, and sends what it sent', async () => {
    const {gamepadOutput} = await import(pathToFileURL(path.join(old.root, 'runtime/web/profile-model.mjs')));
    const inputs = [{axes:[.05, .6, -.5, .22], buttons:[1, 0, 1, 0, 1, 0, .4, .9, 0, 1, 1, 0, 1, 0, 0, 1]}, {axes:[-1, -1, 1, 1], buttons:Array(16).fill(1)}, {axes:[0, 0, 0, 0], buttons:Array(16).fill(0)}, {axes:[.3, -.11, .26, -.9], buttons:[0, 1, 0, 1, 0, 1, 1, .2, 1, 0, 0, 1, 0, 1, 1, 0]}];
    const pads = rawProfiles.custom.filter(p => p.mode === 'gamepad'); assert(pads.length >= 2);
    for (const p of pads) {
      const next = presets.get(p.id);
      assert.equal(next.name, p.name); assert.deepEqual(toPadConfig(next), p.config);
      assert.equal(usesPad(next), true); assert.equal(usesSystem(next), false);
      // Compared as the helper receives them (JSON has one zero).
      const wire = value => JSON.parse(JSON.stringify(value));
      for (const input of inputs) assert.deepEqual(wire(presetOutput(next, input.axes, input.buttons, true).pad), wire(gamepadOutput(p.config, input)), p.name);
    }
  });
  await t.test('every key layout presses what it pressed', async () => {
    const legacy = await import(pathToFileURL(path.join(old.root, 'runtime/presets.mjs')));
    for (const p of rawPresets.custom.filter(p => p.kind === 'keys')) for (const mouse of [true, false]) for (const [axes, buttons] of [[[.9, -.9, 1, 0], Array(16).fill(1)], [[0, .5, -.4, .7], [1, 1, 1, 1, 0, 0, 0, 1, 0, 0, 1, 1, 1, 0, 0, 0]], [[0, 0, 0, 0], Array(16).fill(0)]]) {
      const was = legacy.presetOutput(p, axes, buttons, mouse, 16), now = presetOutput(presets.get(p.id), axes, buttons, mouse, 16);
      assert.deepEqual([[...now.keys], [...now.mouse], now.movement, now.scroll], [[...was.keys], [...was.mouse], was.movement, was.scroll], p.name);
      assert.deepEqual(now.pad, {axes:[0, 0, 0, 0], buttons:Array(16).fill(0)}, 'a key layout sends no gamepad signal');
    }
  });
  await t.test('every phone keeps what it used, and new phones start as the owner chose', () => {
    const wasPad = new Set(['gamepad', ...rawPresets.custom.filter(p => p.kind === 'gamepad').map(p => p.id)]);
    for (const pairing of new Set([...Object.keys(rawPresets.assignments), ...Object.keys(rawProfiles.assignments)])) {
      const layout = rawPresets.assignments[pairing] ?? rawPresets.defaultId, pad = rawProfiles.assignments[pairing]?.gamepad, now = presets.assigned(pairing);
      if (!wasPad.has(layout)) { assert.equal(now.id, layout, pairing); continue; }
      // It was a native gamepad with this gamepad profile (the Xbox built-in when none was chosen).
      const config = pad && rawProfiles.custom.find(p => p.id === pad)?.config || padConfig((pad || 'pad-xbox').slice(4));
      if (!pad || pad === 'pad-xbox') { if (layout === 'gamepad') assert.equal(now, null, pairing + ' follows the starting profile'); else assert.deepEqual(toPadConfig(now), config, pairing); }
      else { assert.deepEqual(toPadConfig(now), config, pairing); if (pad.startsWith('pad-')) assert.equal(now.name, {'pad-playstation':'PlayStation', 'pad-nintendo':'Nintendo'}[pad]); }
    }
    assert.deepEqual(rawPresets.layoutGrants.filter(id => !presets.layoutApproved(id)), [], 'mouse approvals are kept');
    const chosen = rawProfiles.defaults;
    if (chosen?.mode === 'gamepad' && chosen.id !== 'pad-xbox') assert.deepEqual(toPadConfig(presets.default()), rawProfiles.custom.find(p => p.id === chosen.id)?.config || padConfig(chosen.id.slice(4)));
    else if (chosen?.mode === 'keys') assert.equal(presets.default().id, chosen.id);
    else assert.equal(presets.default(), null);
  });
  await t.test('trackpad and keyboard profiles and each phone’s choices are kept', () => {
    for (const p of rawProfiles.custom.filter(p => p.mode !== 'gamepad')) assert.deepEqual(profiles.get(p.id), p);
    for (const [pairing, choices] of Object.entries(rawProfiles.assignments)) for (const mode of ['trackpad', 'keyboard', 'deck']) assert.equal(profiles.idFor(pairing, mode), choices[mode], pairing + ' ' + mode);
  });
  await t.test('the files of 1.12.0 are never written again, whatever this version saves', async () => {
    assert.deepEqual(await bytes(dir), before, 'reading them changed nothing');
    const made = (await presets.action({action:'preset-duplicate', id:'gamepad', name:'Made here'})).id, mixed = presets.get(made);
    mixed.buttons[0] = {type:'key', code:'Escape', mods:['ControlLeft']}; mixed.buttons[1] = {type:'wheel', step:'up'}; mixed.type = 'playstation';
    await presets.action({action:'preset-save', id:made, preset:mixed});
    await presets.assign('phone-layout', made); await presets.setDefault('retro'); await presets.grantLayout('new-phone');
    await presets.action({action:'preset-delete', id:rawPresets.custom[0].id});
    await profiles.edit('pointer', {name:'Slow pointer', config:{speed:.5}}); await profiles.reference('phone-layout', 'deck', 'browser');
    await presets.flush(); await profiles.flush();
    assert.deepEqual(await bytes(dir), before);
    assert.deepEqual((await fs.readdir(dir)).sort(), ['presets.json', 'profiles-2.json', 'profiles.json']);
    const saved = JSON.parse(await fs.readFile(path.join(dir, 'profiles-2.json'), 'utf8'));
    assert.equal(saved.version, 2); assert(saved.controller.custom.some(p => p.id === made)); assert(saved.other.custom.some(p => p.name === 'Slow pointer'));
    // The next start reads the new file: nothing is migrated a second time.
    const again = await openPresets(dir);
    assert.deepEqual(again.get(made), presets.get(made)); assert.equal(again.assigned('phone-layout').id, made); assert.equal(again.default().id, 'retro'); assert.equal(again.get(rawPresets.custom[0].id), null);
    assert.equal((await openProfiles(dir)).idFor('phone-layout', 'deck'), 'browser');
  });
  return before;
}

test('1.12.0 profiles written by the real 1.12.0 code upgrade without loss and roll back untouched', {timeout:120000}, async t => {
  const root = await legacyRuntime(t, RELEASE_1_12_0), dir = await folder(t);
  const made = await saveWith1120(root, dir);
  if (process.env.ONE_TABLE_WRITE_FIXTURES) { await fs.mkdir(process.env.ONE_TABLE_WRITE_FIXTURES, {recursive:true}); for (const name of ['presets.json', 'profiles.json']) await fs.copyFile(path.join(dir, name), path.join(process.env.ONE_TABLE_WRITE_FIXTURES, name)); }
  const before = await checkMigration(t, dir, {root});
  await t.test('1.12.0 itself still reads its own files, and its real bridge still runs a remembered phone', async () => {
    const presets = await made.P.openPresets(dir), profiles = await made.F.openProfiles(dir);
    assert.equal(presets.snapshot().warning, ''); assert.equal(profiles.warning, '');
    const raw = JSON.parse(before['presets.json']), rawProfiles = JSON.parse(before['profiles.json']);
    for (const p of raw.custom) assert.deepEqual(presets.get(p.id), p);
    for (const p of rawProfiles.custom) assert.deepEqual(profiles.get(p.id), p);
    assert.equal(presets.forPhone('phone-layout').id, made.ids.shooter); assert(presets.layoutApproved('phone-layout'));
    assert.equal(profiles.choice('phone-own', 'gamepad').id, made.ids.rocket); assert.deepEqual(profiles.default(), {mode:'gamepad', id:made.ids.racer});
    // The real 1.12.0 bridge, on the same folder, after this version has written beside it.
    const fixture = await import(pathToFileURL(path.join(root, 'tests/support/desktop-review-fixture.mjs')));
    const c = await fixture.setup(t, {ask:false, helperOptions:{presets, profiles}}), phone = await c.phone();
    assert.equal((await c.api({action:'mode', playerId:phone.id, presetId:made.ids.shooter})).status, 200);
    phone.input([0]); await fixture.until(() => c.events.some(e => e.action === 'key' && e.key === 'Backspace' && e.down), '1.12.0 presses its own layout');
    phone.input([]); await fixture.until(() => c.events.some(e => e.action === 'key' && e.key === 'Backspace' && !e.down));
  });
});

test('the 1.12.0 files kept as fixtures upgrade the same way, and are what 1.12.0 reads', {timeout:120000}, async t => {
  const root = await legacyRuntime(t, RELEASE_1_12_0), dir = await folder(t);
  for (const name of ['presets.json', 'profiles.json']) await fs.copyFile(path.join(FIXTURES, name), path.join(dir, name));
  const [P, F] = await Promise.all(['runtime/presets.mjs', 'runtime/profiles.mjs'].map(name => import(pathToFileURL(path.join(root, name)))));
  // The real 1.12.0 readers accept the fixtures as they are (a reader that refused would rename or warn).
  const copy = await folder(t); for (const name of ['presets.json', 'profiles.json']) await fs.copyFile(path.join(FIXTURES, name), path.join(copy, name));
  assert.equal((await P.openPresets(copy)).snapshot().warning, ''); assert.equal((await F.openProfiles(copy)).warning, '');
  assert.deepEqual((await fs.readdir(copy)).sort(), ['presets.json', 'profiles.json']);
  const before = await checkMigration(t, dir, {root});
  assert.equal(before['presets.json'], await fs.readFile(path.join(FIXTURES, 'presets.json'), 'utf8'));
});

test('one unreadable 1.12.0 file is named and kept; the other is still shown; nothing is written', async t => {
  const dir = await folder(t);
  await fs.copyFile(path.join(FIXTURES, 'presets.json'), path.join(dir, 'presets.json'));
  await fs.writeFile(path.join(dir, 'profiles.json'), '{damaged');
  const presets = await openPresets(dir), profiles = await openProfiles(dir), raw = JSON.parse(await fs.readFile(path.join(FIXTURES, 'presets.json'), 'utf8'));
  assert.match(presets.warning, /profiles\.json/); assert.doesNotMatch(presets.warning, /presets\.json/); assert.match(profiles.warning, /profiles\.json/);
  for (const p of raw.custom.filter(p => p.kind === 'keys')) assert.deepEqual(presets.get(p.id), p);
  await assert.rejects(presets.assign('phone-layout', 'retro'), /profiles\.json/); await assert.rejects(profiles.edit('pointer', {config:{speed:2}}), /profiles\.json/);
  assert.deepEqual((await fs.readdir(dir)).sort(), ['presets.json', 'profiles.json']);
  assert.equal(await fs.readFile(path.join(dir, 'profiles.json'), 'utf8'), '{damaged');
});

test('a full 1.12.0 library fits: 32 key layouts, 96 gamepad profiles and both built-in variants', () => {
  const key = n => ({...structuredClone(BUILT_INS[1]), id:'p-key' + n, name:'Keys ' + n});
  const pad = n => ({id:'s-pad' + n, name:'Pad ' + n, mode:'gamepad', base:'pad-xbox', config:padConfig('xbox')});
  const state = migrateLegacy({version:1, custom:Array.from({length:32}, (_, n) => key(n)), defaultId:'gamepad', assignments:{a:'gamepad', b:'gamepad'}, layoutGrants:[]},
    {version:1, custom:Array.from({length:96}, (_, n) => pad(n)), assignments:{a:{gamepad:'pad-playstation'}, b:{gamepad:'pad-nintendo'}}, defaults:null});
  assert.equal(state.custom.length, 130); assert.equal(state.assignments.a, 'pad-playstation'); assert.equal(state.assignments.b, 'pad-nintendo');
});
