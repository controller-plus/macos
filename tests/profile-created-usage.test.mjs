import './support/reserved-ports.mjs';
import test from 'node:test';
import {EVENT_SHAPES} from './support/usage-events-server.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {openUsage} from '../runtime/usage.mjs';
import {openPresets, createPresetStore} from '../runtime/presets.mjs';
import {openProfiles, createProfileStore} from '../runtime/profiles.mjs';
import {openDecks, createDeckStore} from '../runtime/decks.mjs';
import {createDeckAPI} from '../runtime/deck-api.mjs';
import {setup, root} from './support/desktop-review-fixture.mjs';
import {padConfig} from '../runtime/web/preset-model.mjs';

// profile_created: a profile genuinely added to this computer's library and saved, counted once
// where the store writes it. Proven against a local receiver (never controller.plus).
const shape = EVENT_SHAPES.profile_created;

async function receiver(t, respond = () => 202) {
  const batches = [], server = http.createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    const status = respond(req, body);
    batches.push(JSON.parse(body));
    res.writeHead(status, {'Content-Type': 'application/json'}); res.end('{}');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections?.(); server.close(r); }));
  return {batches, events: () => batches.flatMap(b => b.events), url: `http://127.0.0.1:${server.address().port}/api/events`};
}
const folder = async name => fs.mkdtemp(path.join(root, 'tmp', name + '-'));
async function usageFor(t, r, options = {}) {
  const usage = await openUsage({directory: await folder('usage'), endpoint: r.url, intervalMs: 3600000, firstDelayMs: 0, version: '1.17.0', platform: 'darwin', osRelease: '25.6.0', releaseEnv: 'test', watchCrashes: false, ...options});
  t.after(() => usage.close());
  await usage.shown();
  return usage;
}
const made = r => r.events().filter(e => e.n === 'profile_created').map(e => e.p);
const summary = r => made(r).map(p => [p.mode, p.source, p.count]);
async function diskStores(dir) {
  return {presets: await openPresets(dir), profiles: await openProfiles(dir), decks: await openDecks(dir, {platform: 'darwin', games: [], installed: null})};
}

test('the event is strict: fixed words, a count, a fresh record ID, the OS and the run kind', async t => {
  const r = await receiver(t), usage = await usageFor(t, r);
  usage.profileCreated({mode: 'deck', source: 'import', count: 3});
  usage.profileCreated({mode: 'trackpad', source: 'copy'});
  for (const bad of [{mode: 'keys', source: 'copy'}, {mode: 'deck', source: 'shared'}, {mode: 'deck', source: 'new', count: 0}, {mode: 'deck', source: 'new', count: 1001}, {mode: 'deck', source: 'new', count: 1.5}, {mode: 'deck', source: 'new', count: '2'}, null, undefined])
    usage.profileCreated(bad);
  assert.equal(await usage.flush(), true);
  const sent = made(r);
  assert.deepEqual(sent.map(p => [p.mode, p.source, p.count]), [['deck', 'import', 3], ['trackpad', 'copy', 1]]);
  for (const p of sent) { assert.ok(shape(p), JSON.stringify(p)); assert.equal(p.os, 'mac'); assert.equal(p.env, 'test'); }
  assert.notEqual(sent[0].rid, sent[1].rid);
  assert.equal(r.batches[0].platform, 'desktop');
  // A name, ID or anything else passed in is never copied.
  usage.profileCreated({mode: 'gamepad', source: 'new', count: 1, name: 'Secret name', id: 'p-secret', pairing: 'pair-secret'});
  await usage.flush();
  assert.deepEqual(Object.keys(made(r)[2]).sort(), ['count', 'env', 'mode', 'os', 'rid', 'source']);
  assert.ok(!JSON.stringify(r.batches).includes('secret'));
});

test('a batch the server could not take goes again with the same record ID; an OS outside the three is left out', async t => {
  let answer = 503;
  const r = await receiver(t, () => answer), usage = await usageFor(t, r, {platform: 'freebsd'});
  usage.profileCreated({mode: 'keyboard', source: 'starter'});
  assert.equal(await usage.flush(), false);
  answer = 202;
  assert.equal(await usage.flush(), true);
  const [first, second] = r.batches.map(b => b.events.find(e => e.n === 'profile_created'));
  assert.equal(first.p.rid, second.p.rid); assert.equal(first.t, second.t);
  assert.equal(second.p.os, undefined);
});

test('sharing off records nothing, and turning it off drops what was queued', async t => {
  const r = await receiver(t), usage = await usageFor(t, r);
  usage.profileCreated({mode: 'deck', source: 'new'});
  await usage.setEnabled(false);
  usage.profileCreated({mode: 'deck', source: 'copy'});
  assert.equal(usage.pending, 0);
  await usage.setEnabled(true);
  assert.equal(await usage.flush(), true);
  assert.deepEqual(made(r), []);
});

test('the stores count only after the file was written, never failures, limits or edits in place', async () => {
  const seen = [], failing = {on: false};
  const write = async () => { if (failing.on) throw Object.assign(Error('disk'), {code: 'EIO'}); };
  const presets = createPresetStore({write}), profiles = createProfileStore({write}), decks = createDeckStore({platform: 'darwin', write});
  for (const s of [presets, profiles, decks]) s.onCreated(e => seen.push([e.mode, e.source, e.count]));
  // A failed write adds nothing and counts nothing.
  failing.on = true;
  await assert.rejects(presets.action({action: 'preset-duplicate', id: 'arrows'}));
  await assert.rejects(profiles.edit('pointer', {copy: true}));
  await assert.rejects(decks.save({...decks.get('media'), id: undefined, name: 'Mine'}));
  assert.deepEqual(seen, []);
  failing.on = false;
  // Invalid input fails before any write.
  await assert.rejects(presets.action({action: 'preset-import', data: {version: 1, presets: []}}));
  await assert.rejects(presets.action({action: 'preset-duplicate', id: 'nope'}));
  // Built-in edits and copies.
  const copy = await presets.action({action: 'preset-duplicate', id: 'arrows'});
  await presets.action({action: 'preset-edit', id: 'wasd', preset: presets.get('wasd')});
  await presets.action({action: 'preset-edit', id: copy.id, preset: presets.get(copy.id), copy: true});
  await presets.action({action: 'preset-edit', id: 'gamepad', preset: presets.get('gamepad'), copy: true}, {implicit: true});
  const two = [presets.get('arrows'), presets.get('wasd')].map(({builtin, ...p}) => p);
  await presets.action({action: 'preset-import', data: {version: 1, presets: two}});
  // In place: saving, resetting, assigning and choosing what new phones start as add nothing.
  await presets.action({action: 'preset-save', id: copy.id, preset: presets.get(copy.id)});
  await presets.action({action: 'preset-reset', id: copy.id});
  await presets.action({action: 'preset-default', id: copy.id});
  await presets.assign('pairing-1', copy.id);
  await presets.action({action: 'preset-delete', id: copy.id});
  const tp = await profiles.edit('pointer', {name: 'Mine'});
  await profiles.edit('typing', {copy: true, source: 'import'});
  await profiles.edit(tp.id, {copy: true});
  await profiles.edit(tp.id, {name: 'Renamed'});
  await profiles.assign('pairing-1', tp.id);
  await profiles.remove(tp.id);
  // Saving a starter deck in place materializes the starters: none of them is new.
  await decks.save({...decks.get('media'), name: 'Media 2'});
  await decks.save({...decks.get('browser'), autoFollow: true});
  const deck = await decks.save({...decks.get('media'), id: undefined, name: 'From media'}, {source: 'starter'});
  await decks.save({...deck, name: 'Again'});
  await decks.save({name: 'Blank', columns: 5, rows: 3, pages: [{name: 'Main', keys: []}]});
  await decks.save({...decks.get('media'), id: undefined, name: 'Odd'}, {source: 'shared'});
  await decks.assign('pairing-1', {kind: 'deck', deckId: deck.id});
  await decks.remove(deck.id);
  assert.deepEqual(seen, [
    ['gamepad', 'copy', 1], ['gamepad', 'starter', 1], ['gamepad', 'copy', 1], ['gamepad', 'starter', 1], ['gamepad', 'import', 2],
    ['trackpad', 'starter', 1], ['keyboard', 'import', 1], ['trackpad', 'copy', 1],
    ['deck', 'starter', 1], ['deck', 'new', 1], ['deck', 'new', 1],
  ]);
  // The limit: a library that is full refuses and counts nothing.
  const full = createProfileStore({initial: {version: 2, assignments: {}, custom: Array.from({length: 96}, (_, i) => ({id: 's-' + i, name: 'P' + i, mode: 'trackpad', base: 'pointer', config: {speed: 1}}))}});
  full.onCreated(e => seen.push(e));
  await assert.rejects(full.edit('pointer', {copy: true}));
  // A listener that throws cannot break a save.
  decks.onCreated(() => { throw Error('listener'); });
  assert.ok((await decks.save({name: 'Still saved', columns: 5, rows: 3, pages: [{name: 'Main', keys: []}]})).id);
  assert.equal(seen.length, 12);
});

test('reopening saved libraries and migrating old files counts nothing', async () => {
  const dir = await folder('reopen'), seen = [];
  const first = await diskStores(dir);
  await first.presets.action({action: 'preset-duplicate', id: 'arrows'});
  await first.profiles.edit('pointer', {copy: true});
  await first.decks.save({name: 'Kept', columns: 5, rows: 3, pages: [{name: 'Main', keys: []}]});
  const again = await diskStores(dir);
  for (const s of Object.values(again)) s.onCreated(e => seen.push(e));
  assert.equal(again.presets.snapshot().presets.filter(p => p.id.startsWith('p-')).length, 1);
  // 1.12.0's files read into the new library (a migration).
  const old = await folder('legacy');
  await fs.writeFile(path.join(old, 'profiles.json'), JSON.stringify({version: 1, custom: [{id: 'old-pad', name: 'Old pad', mode: 'gamepad', config: {type: 'xbox'}}], assignments: {}}));
  const migrated = await diskStores(old);
  for (const s of Object.values(migrated)) s.onCreated(e => seen.push(e));
  await migrated.presets.flush();
  assert.deepEqual(seen, []);
});

test('every way the studio and the phone add a profile is counted once, through HTTP and the saved file', async t => {
  const r = await receiver(t), usage = await usageFor(t, r), dir = await folder('stores'), stores = await diskStores(dir);
  const c = await setup(t, {ask: false, helperOptions: {usage, ...stores}});
  const p = await c.phone({name: 'Kaan Secret Phone'});
  const ok = async (body, label) => { const res = await c.api({playerId: p.id, ...body}); assert.equal(res.status ?? 200, 200, label + ' ' + JSON.stringify(res)); assert.notEqual(res.ok, false, label); return res; };
  const before = () => summary(r).length;
  // Explicit copies.
  await ok({action: 'studio-copy', mode: 'keys', id: 'arrows', name: 'Kaan secret keys'}, 'copy keys');
  await ok({action: 'studio-copy', mode: 'gamepad', id: 'gamepad', name: 'Pad copy'}, 'copy pad');
  const tpCopy = await ok({action: 'studio-copy', mode: 'trackpad', id: 'pointer', name: 'Track copy'}, 'copy trackpad');
  await ok({action: 'studio-copy', mode: 'keyboard', id: 'typing', name: 'Typing copy'}, 'copy keyboard');
  const deckCopy = await ok({action: 'studio-copy', mode: 'deck', id: 'browser', name: 'Deck copy'}, 'copy deck');
  // A built-in's first edit or rename makes the owner's own profile.
  await ok({action: 'studio-rename', mode: 'keys', id: 'wasd', name: 'My WASD'}, 'rename keys');
  await ok({action: 'studio-rename', mode: 'keyboard', id: 'typing', name: 'My typing'}, 'rename keyboard');
  await ok({action: 'studio-edit', mode: 'trackpad', id: 'pointer', config: {speed: 1.5}}, 'edit trackpad');
  // Imports, one profile and several in one file, and an old 1.12.0 gamepad file.
  const two = stores.presets.snapshot().presets.filter(q => ['arrows', 'wasd'].includes(q.id)).map(({builtin, ...q}) => q);
  await ok({action: 'studio-import', mode: 'keys', id: 'arrows', preset: {version: 1, presets: two}}, 'import two');
  await ok({action: 'studio-import', mode: 'gamepad', id: 'gamepad', config: padConfig('xbox')}, 'import legacy');
  await ok({action: 'studio-import', mode: 'trackpad', id: 'pointer', config: {speed: 2}}, 'import trackpad');
  const pro = await c.api({action: 'studio-import', playerId: p.id, mode: 'deck', id: 'media', deck: stores.decks.get('media')});
  assert.equal(pro.status, 400, 'a second own deck needs Pro: refused and not counted');
  await usage.flush();
  const n = before();
  // In place: choosing, giving, renaming and editing an own profile, and failures, count nothing.
  await ok({action: 'studio-select', mode: 'trackpad', id: tpCopy.id}, 'select');
  await ok({action: 'studio-rename', mode: 'trackpad', id: tpCopy.id, name: 'Track renamed'}, 'rename own');
  await ok({action: 'studio-rename', mode: 'deck', id: deckCopy.id, name: 'Deck renamed'}, 'rename own deck');
  await ok({action: 'studio-default', mode: 'keys', id: 'arrows'}, 'default');
  assert.equal((await c.api({playerId: p.id, action: 'studio-copy', mode: 'trackpad', id: 'missing', name: 'X'})).status, 400);
  assert.equal((await c.api({playerId: p.id, action: 'studio-rename', mode: 'trackpad', id: 'pointer', name: ''})).status, 400);
  await usage.flush();
  assert.equal(before(), n, 'nothing new for in-place and failed operations');
  // The phone's own edit of a built-in it uses.
  const arrows = stores.presets.get('arrows');
  await ok({action: 'studio-select', mode: 'keys', id: 'arrows'}, 'select arrows');
  const phoneEdit = await c.api({action: 'preset-edit-phone', playerId: p.id, preset: {...arrows, builtin: undefined}});
  assert.equal(phoneEdit.ok, true, JSON.stringify(phoneEdit));
  // The native profile actions and the deck editor's routes.
  const raw = async (url, body) => { const res = await fetch(c.base + url, {method: 'POST', headers: {Authorization: 'Bearer ' + c.app.ownerToken, 'Content-Type': 'application/json'}, body: JSON.stringify(body)}); return {status: res.status, ...await res.json()}; };
  assert.equal((await raw('/api/action', {action: 'preset-duplicate', id: 'wasd'})).ok, true);
  assert.equal((await raw('/api/action', {action: 'preset-import', data: {version: 1, presets: two.slice(0, 1)}})).ok, true);
  assert.equal((await raw('/api/action', {action: 'preset-import', data: {version: 1, presets: []}})).status, 400);
  const blank = {name: 'Blank deck', columns: 5, rows: 3, pages: [{name: 'Main', keys: []}]};
  const saved = await raw('/api/decks', blank);
  assert.equal(saved.status, 200);
  assert.equal((await raw('/api/decks', {...stores.decks.get(saved.id), name: 'Blank again'})).status, 200, 'the same deck saved again is an edit');
  assert.equal((await raw('/api/decks', {name: ''})).status, 400);
  assert.equal((await raw('/api/decks/import', {version: 1, deck: blank})).status, 200);
  await usage.flush();
  assert.deepEqual(summary(r), [
    ['gamepad', 'copy', 1], ['gamepad', 'copy', 1], ['trackpad', 'copy', 1], ['keyboard', 'copy', 1], ['deck', 'copy', 1],
    ['gamepad', 'starter', 1], ['keyboard', 'starter', 1], ['trackpad', 'starter', 1],
    ['gamepad', 'import', 2], ['gamepad', 'import', 1], ['trackpad', 'import', 1],
    ['gamepad', 'starter', 1],
    ['gamepad', 'copy', 1], ['gamepad', 'import', 1],
    ['deck', 'new', 1], ['deck', 'import', 1],
  ]);
  for (const e of made(r)) assert.ok(shape(e), JSON.stringify(e));
  // Each was saved: the file holds every profile counted.
  const file = JSON.parse(await fs.readFile(path.join(dir, 'profiles-2.json'), 'utf8'));
  const decksFile = JSON.parse(await fs.readFile(path.join(dir, 'decks-3.json'), 'utf8'));
  const gamepads = made(r).filter(e => e.mode === 'gamepad').reduce((a, e) => a + e.count, 0);
  assert.equal(file.controller.custom.length, gamepads);
  assert.equal(file.other.custom.length, made(r).filter(e => ['trackpad', 'keyboard'].includes(e.mode)).length);
  assert.equal(decksFile.decks.filter(d => !stores.decks.starters().some(s => s.id === d.id)).length, made(r).filter(e => e.mode === 'deck').length);
  // The feature counts that were there before stay.
  const features = r.events().filter(e => e.n === 'feature_use').map(e => e.p.action);
  for (const action of ['copy', 'rename', 'import', 'edit']) assert.ok(features.includes(action), 'feature_use ' + action);
  // No names, IDs, pairing or room travel.
  const sent = JSON.stringify(r.batches);
  for (const secret of ['Kaan', 'Secret', 'secret', 'Deck copy', 'Blank', deckCopy.id, tpCopy.id, saved.id, p.seat().pairingId, c.app.room, c.app.ownerToken].filter(Boolean))
    assert.ok(!sent.includes(secret), 'leaked ' + secret);
});

test('a library that cannot be saved and a studio with sharing off count nothing', async t => {
  const r = await receiver(t), usage = await usageFor(t, r);
  const dir = await folder('blocked');
  await fs.writeFile(path.join(dir, 'profiles-2.json'), '{ not json');
  const stores = await diskStores(dir);
  const c = await setup(t, {ask: false, helperOptions: {usage, ...stores}});
  const p = await c.phone();
  assert.equal((await c.api({action: 'studio-copy', playerId: p.id, mode: 'keys', id: 'arrows', name: 'Blocked'})).error, 'profile_save_failed');
  assert.equal((await c.api({action: 'studio-copy', playerId: p.id, mode: 'trackpad', id: 'pointer', name: 'Blocked'})).error, 'profile_save_failed');
  await c.api({action: 'usage-data', enabled: false});
  assert.equal((await c.api({action: 'studio-copy', playerId: p.id, mode: 'deck', id: 'browser', name: 'Off deck'})).ok, true);
  await c.api({action: 'usage-data', enabled: true});
  await usage.flush();
  assert.deepEqual(made(r), []);
});

test('the streaming deck the editor builds from OBS counts as new', async t => {
  const r = await receiver(t), usage = await usageFor(t, r);
  const decks = createDeckStore({platform: 'darwin'});
  decks.onCreated(e => usage.profileCreated(e));
  const services = {obs: {status: () => ({connected: true, scenes: ['Secret scene'], inputs: ['Mic']}), refresh: async () => {}}};
  const json = (res, status, body) => { res.writeHead(status, {'Content-Type': 'application/json'}); res.end(JSON.stringify(body)); };
  const api = createDeckAPI({services, decks, platform: 'darwin', changed() {}, json});
  const server = http.createServer(async (req, res) => { if (!await api(req, res, new URL(req.url, 'http://x'))) json(res, 404, {}); });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => new Promise(done => { server.closeAllConnections?.(); server.close(done); }));
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/decks/streaming`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'});
  assert.equal(res.status, 200);
  await usage.flush();
  assert.deepEqual(summary(r), [['deck', 'new', 1]]);
  assert.ok(!JSON.stringify(r.batches).includes('Secret'));
});
