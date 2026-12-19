// Profiles that switch by game (Pro on the phone): the link store, the switch and its release,
// a choice made by hand, Pro on the phone, the studio's actions, usage words, and saved files.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createGameLinks, openGameLinks, validateLink} from '../runtime/game-links.mjs';
import {appIdsIn, ownAppIds} from '../runtime/apps.mjs';
import {noUsage} from '../runtime/usage.mjs';
import {FEATURES} from '../runtime/web/usage-catalog.mjs';
import {setup, until, pause} from './support/desktop-review-fixture.mjs';
import {ALLOWED_KEYS} from '../runtime/web/preset-model.mjs';

const folder = async t => { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'profile-follow-')); t.after(() => fs.rm(dir, {recursive: true, force: true})); return dir; };
const RL = {id: 'com.psyonix.RocketLeague', name: 'Rocket League'}, MC = {id: 'com.mojang.minecraftlauncher', name: 'Minecraft'};
const OWN = 'desktop.controller.plus';

test('a game brings one profile per kind of phone; linking it again moves it', async () => {
  const links = createGameLinks();
  const rl = await links.link({profile: 'retro', name: 'Rocket League', apps: [RL.id]}, 'darwin');
  assert.equal(links.forApp('darwin', RL.id).profile, 'retro');
  assert.equal(links.forApp('darwin', 'com.other'), null);
  assert.equal(links.forApp('win32', RL.id), null, 'a Mac name says nothing on Windows');
  // The same game for another profile moves; the old link, left with no names, goes.
  const moved = await links.link({profile: 'wasd', name: 'Rocket League', apps: [RL.id]}, 'darwin');
  assert.equal(links.forApp('darwin', RL.id).profile, 'wasd'); assert.equal(links.list().length, 1); assert.notEqual(moved.id, rl.id);
  // Windows names compare without case, as the deck's pages do.
  await links.link({profile: 'retro', name: 'Game', apps: ['Game.EXE']}, 'win32');
  assert.equal(links.forApp('win32', 'game.exe').profile, 'retro');
  // A Steam game moves as one, whatever its names.
  await links.link({profile: 'arrows', name: 'Celeste', apps: ['com.celeste', 'com.celeste.launcher'], steam: '504230'}, 'darwin');
  await links.link({profile: 'retro', name: 'Celeste', apps: ['com.celeste'], steam: '504230'}, 'darwin');
  assert.equal(links.forApp('darwin', 'com.celeste.launcher'), null); assert.equal(links.forApp('darwin', 'com.celeste').profile, 'retro');
  // Unlink, retarget (an edited built-in became a copy) and a deleted profile's links.
  await links.retarget('wasd', 'p-copy', 'darwin', RL.id); assert.equal(links.forApp('darwin', RL.id).profile, 'p-copy');
  await links.removeProfile('p-copy'); assert.equal(links.forApp('darwin', RL.id), null);
  const id = links.forApp('win32', 'GAME.exe').id; assert.equal(await links.unlink(id), true); assert.equal(links.forApp('win32', 'game.exe'), null);
  await assert.rejects(links.link({profile: 'retro', name: 'X', apps: []}, 'darwin'), /Choose a game/);
  // Hostile shapes never load.
  for (const bad of [{}, {id: 'x', mode: 'gamepad', profile: 'retro', name: 'A', app: {mac: ['a']}}, {id: '0123456789abcdef', mode: 'gamepad', profile: 'retro', name: 'A', app: {mac: []}},
    {id: '0123456789abcdef', mode: 'gamepad', profile: 'retro', name: 'A\u0007', app: {mac: ['a']}}, {id: '0123456789abcdef', mode: 'gamepad', profile: 'retro', name: 'A', app: {dos: ['a']}},
    {id: '0123456789abcdef', mode: 'gamepad', profile: '../x', name: 'A', app: {mac: ['a']}}, {id: '0123456789abcdef', mode: 'gamepad', profile: 'retro', name: 'A', app: {mac: ['a']}, extra: 1}])
    assert.throws(() => validateLink(bad));
  // A link for a kind of phone a later version adds is kept as it is, and never used here.
  const later = createGameLinks({initial: {links: [{id: '0123456789abcdef', mode: 'trackpad', profile: 'pointer', name: 'Game', app: {mac: [RL.id]}}]}});
  assert.equal(later.forApp('darwin', RL.id), null); assert.equal(later.list()[0].mode, 'trackpad');
});

test('links are their own section of profiles-2.json; other sections and older files stay as they are', async t => {
  const dir = await folder(t), file = path.join(dir, 'profiles-2.json');
  await fs.writeFile(file, JSON.stringify({version: 2, controller: {custom: [], defaultId: null, assignments: {a: 'retro'}, layoutGrants: []}, later: {kept: true}}));
  const links = await openGameLinks(dir); assert.equal(links.warning, '');
  await links.link({profile: 'retro', name: 'Rocket League', apps: [RL.id]}, 'darwin'); await links.flush();
  const saved = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.deepEqual(saved.controller.assignments, {a: 'retro'}); assert.deepEqual(saved.later, {kept: true}); assert.equal(saved.games.links[0].name, 'Rocket League');
  assert.equal((await openGameLinks(dir)).forApp('darwin', RL.id).profile, 'retro');
  // A section this version cannot read is named and never replaced.
  await fs.writeFile(file, JSON.stringify({version: 2, games: {links: 'later'}}));
  const blocked = await openGameLinks(dir); assert.match(blocked.warning, /profiles-2\.json/);
  await assert.rejects(blocked.link({profile: 'retro', name: 'X', apps: ['x']}, 'darwin'), /Restore a readable file/);
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).games.links, 'later');
});

test('a Steam game is named by the apps in its folder; Controller+ knows its own name', async t => {
  const dir = await folder(t), plist = id => `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string></dict></plist>`;
  for (const [bundle, id] of [['Game/Rocket League.app', 'unity.Psyonix.Rocket League'], ['Game/Launcher/Launch.app', 'com.psyonix.launcher'], ['Game/Rocket League.app/Contents/Inner.app', 'inner.never.read']]) {
    await fs.mkdir(path.join(dir, bundle, 'Contents'), {recursive: true}); await fs.writeFile(path.join(dir, bundle, 'Contents/Info.plist'), plist(id));
  }
  assert.deepEqual((await appIdsIn(path.join(dir, 'Game'), {platform: 'darwin'})).sort(), ['com.psyonix.launcher', 'unity.Psyonix.Rocket League']);
  assert.deepEqual(await appIdsIn(path.join(dir, 'Game'), {platform: 'win32'}), []);
  assert.deepEqual(await appIdsIn('relative/Game', {platform: 'darwin'}), []);
  await fs.mkdir(path.join(dir, 'Controller+.app/Contents/Resources'), {recursive: true}); await fs.writeFile(path.join(dir, 'Controller+.app/Contents/Info.plist'), plist(OWN));
  assert.deepEqual(await ownAppIds({platform: 'darwin', executable: path.join(dir, 'Controller+.app/Contents/Resources/controller-plus-core')}), [OWN]);
  assert.deepEqual(await ownAppIds({platform: 'darwin', executable: '/usr/local/bin/node'}), []);
});

// A studio with the recording events, a usage recorder, apps and a Steam library.
async function studio(t, options = {}) {
  const counted = [], usage = {...noUsage, feature: (area, action, look) => counted.push({area, action, ...(look ? {look} : {})})};
  const c = await setup(t, {ask: false, helperOptions: {usage, ownApps: [OWN],
    readApps: async () => [{id: '0123456789abcdef', name: MC.name, value: MC.id, icon: ''}],
    readSteamLibrary: async () => [{appId: '252950', name: RL.name, installDir: '/library/Rocket League'}, {appId: '42', name: 'Lost Game', installDir: '/library/Lost'}],
    readGameApps: async folder => folder === '/library/Rocket League' ? [RL.id] : [], ...options}});
  const front = app => c.app.helperMessage({type: 'front-app', id: app.id, name: app.name});
  const pro = async (p, on = true) => { p.frame({type: 'status', pro: on}); await until(() => p.seat().pro === on, 'pro ' + on); };
  const select = (p, id) => c.api({action: 'studio-select', playerId: p.id, mode: 'gamepad', id});
  const link = (p, id, game) => c.api({action: 'studio-game-link', playerId: p.id, mode: 'gamepad', id, ...game});
  const lastView = p => [...p.frames].reverse().find(f => f.type === 'view')?.view;
  return {...c, counted, front, pro, select, link, lastView};
}
const keyEvents = (events, key) => events.filter(e => e.type === 'system' && e.action === 'key' && e.key === key).map(e => e.down);

test('while a linked game is in front a Pro phone uses its profile, and goes back when it leaves', async t => {
  const c = await studio(t), alex = await c.phone({name: 'Alex'}), sam = await c.phone({name: 'Sam'});
  assert.equal((await c.select(alex, 'arrows')).status, 200); assert.equal((await c.select(sam, 'arrows')).status, 200);
  await c.pro(alex);
  // A free phone sees the option and cannot link a game.
  const refused = await c.link(sam, 'retro', {source: 'steam', steam: '252950'});
  assert.equal(refused.status, 403); assert.equal(refused.error, 'pro_required'); assert.match(refused.message, /Pro/);
  const linked = await c.link(alex, 'retro', {source: 'steam', steam: '252950'});
  assert.equal(linked.status, 200, linked.message);
  assert.deepEqual(linked.studio.games.links.map(l => [l.profile, l.name, l.apps, l.steam]), [['retro', RL.name, [RL.id], '252950']]);
  c.front(RL);
  assert.equal(alex.seat().game.id, 'retro'); assert.equal(sam.seat().game, undefined, 'Pro on one phone never unlocks another');
  const players = (await (await fetch(c.base + '/api/status', {headers: {Authorization: 'Bearer ' + c.app.ownerToken}})).json()).room.players;
  const a = players.find(p => p.id === alex.id), s = players.find(p => p.id === sam.id);
  assert.deepEqual(a.game, {name: RL.name, profileId: 'retro'}); assert.equal(a.ownProfileId, 'arrows'); assert.equal(a.studioProfileId, 'retro'); assert.equal(a.lastProfiles.gamepad, 'arrows');
  assert.equal(s.game, null); assert.equal(s.studioProfileId, 'arrows');
  await until(() => c.lastView(alex)?.modeName === 'Rocket League · Retro', 'the phone names the game and its profile');
  assert.match(c.lastView(alex).hint, /^Retro/); assert.equal(c.lastView(sam).modeName, undefined, 'a phone that never switched keeps its usual words');
  // Controller+ itself in front (the studio) does not end the game.
  c.front({id: OWN, name: 'Controller+'}); assert.equal(alex.seat().game.id, 'retro');
  c.front({id: 'com.apple.Safari', name: 'Safari'}); assert.equal(alex.seat().game, undefined);
  await until(() => c.lastView(alex)?.modeName === 'Arrows and Space', 'the phone names its own profile again');
  // Usage counts switches by type, at most once a minute, never a name.
  c.front(RL); c.front(MC); c.front(RL);
  assert.deepEqual(c.counted.filter(x => ['game-switch', 'game-return'].includes(x.action)).map(x => x.action), ['game-switch', 'game-return']);
  assert(!JSON.stringify(c.counted).includes('Rocket'));
});

test('switching lets go of every key, mouse button and gamepad button the old profile held', async t => {
  const c = await studio(t), p = await c.phone();
  c.app.helperMessage({type: 'capabilities', os: 'macOS', gamepadEntitled: true, gamepadAvailable: true, gamepadBackend: 'CoreHID', systemAvailable: true, systemEnabled: true, supportedKeys: ALLOWED_KEYS});
  await c.pro(p);
  assert.equal((await c.link(p, 'retro', {source: 'app', app: MC.id})).status, 200);
  // Keys: Space held under Arrows and Space; Minecraft brings Retro, where that button is Z.
  await c.select(p, 'arrows'); c.events.length = 0;
  p.input([0]); await until(() => keyEvents(c.events, 'Space').includes(true), 'Space down');
  c.front(MC);
  assert.deepEqual(keyEvents(c.events, 'Space'), [true, false], 'Space let go when the game came forward');
  assert.deepEqual(keyEvents(c.events, 'KeyZ'), [], 'nothing pressed under the new profile until the phone reports its controls');
  p.input([0]); await until(() => keyEvents(c.events, 'KeyZ').includes(true), 'Z under the game profile');
  c.front({id: 'com.apple.finder', name: 'Finder'});
  assert.deepEqual(keyEvents(c.events, 'KeyZ'), [true, false], 'Z let go when the game left');
  // A mouse button held under WASD and mouse (the owner chose it here: the pointer is approved).
  p.input([]); await c.select(p, 'wasd'); await pause(30); c.events.length = 0;
  p.input([7]); await until(() => c.events.some(e => e.action === 'click' && e.button === 0 && e.down), 'left click down');
  c.front(MC);
  assert(c.events.some(e => e.action === 'click' && e.button === 0 && e.down === false), 'the click let go');
  c.front({id: 'com.apple.finder', name: 'Finder'});
  // A gamepad button held: the gamepad is set to rest, and goes when the game's profile sends none.
  p.input([]); await c.select(p, 'gamepad'); await pause(30);
  p.input([0]); await until(() => c.events.some(e => e.type === 'input' && e.buttons[0] === 1), 'pad A down'); c.events.length = 0;
  c.front(MC);
  assert(c.events.some(e => e.type === 'neutral' && e.player === p.seat().slot), 'the gamepad rests');
  assert(c.events.some(e => e.type === 'remove' && e.player === p.seat().slot), 'a game profile of keys alone leaves no gamepad');
  assert(!c.events.some(e => e.type === 'system' && e.down === true), 'nothing pressed by the switch itself');
});

test('a profile chosen by hand while the game is in front wins until the game leaves', async t => {
  const c = await studio(t), p = await c.phone();
  await c.pro(p); await c.select(p, 'arrows');
  await c.link(p, 'retro', {source: 'steam', steam: '252950'});
  c.front(RL); assert.equal(p.seat().game.id, 'retro');
  c.counted.length = 0;
  assert.equal((await c.select(p, 'wasd')).status, 200);
  assert.equal(p.seat().game, undefined); assert.equal(p.seat().profile.presetId, 'wasd');
  assert(c.counted.some(x => x.action === 'game-keep'));
  // Back and forth to the studio, and the game again: the choice still wins.
  c.front({id: OWN, name: 'Controller+'}); c.front(RL); assert.equal(p.seat().game, undefined);
  // The game leaves and comes back: it brings its profile again.
  c.front({id: 'com.apple.Safari', name: 'Safari'}); c.front(RL); assert.equal(p.seat().game.id, 'retro');
  c.front({id: 'com.apple.Safari', name: 'Safari'}); assert.equal(p.seat().profile.presetId, 'wasd', 'it goes back to the profile chosen by hand');
});

test('Pro is proven by each connection; losing it goes back', async t => {
  const c = await studio(t), p = await c.phone({remember: 'device-follow-1'});
  await c.pro(p); await c.select(p, 'arrows'); await c.link(p, 'retro', {source: 'steam', steam: '252950'});
  c.front(RL); assert.equal(p.seat().game.id, 'retro');
  await c.pro(p, false); assert.equal(p.seat().game, undefined, 'a phone that no longer has Pro goes back');
  await c.pro(p, true); assert.equal(p.seat().game.id, 'retro');
  // A reconnecting phone uses its own profile until it reports Pro again.
  const pairing = p.welcome.pairing, again = await c.phone({pairing});
  assert.equal(again.id, p.id); assert.equal(again.seat().game, undefined);
  await c.pro(again); assert.equal(again.seat().game.id, 'retro');
  // Trackpad, Keyboard and the deck are not switched by a Controller profile's games.
  await c.api({action: 'studio-select', playerId: again.id, mode: 'trackpad', id: 'pointer'});
  c.front({id: 'com.apple.Safari', name: 'Safari'}); c.front(RL); assert.equal(again.seat().game, undefined);
});

test('links follow the profile: an edited built-in moves the game to its copy; a deleted profile takes its games', async t => {
  const c = await studio(t), p = await c.phone(), other = await c.phone({name: 'Other'});
  await c.pro(p); await c.pro(other); await c.select(p, 'arrows'); await c.select(other, 'gamepad');
  await c.link(p, 'retro', {source: 'steam', steam: '252950'});
  c.front(RL); assert.equal(p.seat().game.id, 'retro'); assert.equal(other.seat().game.id, 'retro');
  // Editing the game's built-in profile while the game is in front: the game takes the copy.
  const retro = (await (await fetch(c.base + '/api/status', {headers: {Authorization: 'Bearer ' + c.app.ownerToken}})).json()).presets.presets.find(x => x.id === 'retro');
  retro.buttons[0] = {type: 'key', code: 'KeyB'};
  const edited = await c.api({action: 'studio-edit', playerId: p.id, mode: 'gamepad', id: 'retro', preset: retro});
  assert.equal(edited.status, 200, edited.message); assert.notEqual(edited.id, 'retro');
  assert.equal(p.seat().game.id, edited.id); assert.equal(other.seat().game.id, edited.id, 'every phone the game brought takes the copy');
  assert.equal(p.seat().profile.presetId, 'arrows', 'the phone keeps its own profile');
  assert.deepEqual(edited.studio.games.links.map(l => l.profile), [edited.id]);
  // Deleting it takes its games; phones go back to their own.
  const deleted = await c.api({action: 'studio-delete', playerId: p.id, mode: 'gamepad', id: edited.id});
  assert.equal(deleted.status, 200, deleted.message); assert.deepEqual(deleted.studio.games.links, []);
  assert.equal(p.seat().game, undefined); assert.equal(other.seat().game, undefined); assert.equal(p.seat().profile.presetId, 'arrows');
});

test('the studio links a game from the apps, from Steam or the game in front, and unlinks it', async t => {
  const c = await studio(t), p = await c.phone();
  await c.pro(p);
  // The game in front now is the last app in front other than Controller+.
  c.front(RL); c.front({id: OWN, name: 'Controller+'});
  let status = await (await fetch(c.base + '/api/status', {headers: {Authorization: 'Bearer ' + c.app.ownerToken}})).json();
  assert.deepEqual(status.studio.games.front, {id: RL.id, name: RL.name, profile: null}); assert.equal(status.studio.games.supported, true);
  const front = await c.link(p, 'wasd', {source: 'front'});
  assert.equal(front.status, 200, front.message); assert.equal(front.studio.games.front.profile, 'wasd');
  assert.equal(p.seat().game.id, 'wasd', 'linking the game in front switches at once');
  const app = await c.link(p, 'wasd', {source: 'app', app: MC.id});
  assert.equal(app.status, 200); assert.deepEqual(app.studio.games.links.map(l => l.name).sort(), [MC.name, RL.name]);
  for (const bad of [{source: 'app', app: 'com.not.listed'}, {source: 'steam', steam: '7'}, {source: 'steam', steam: 'x'}, {source: 'steam', steam: '42'}, {source: 'other'}]) {
    const r = await c.link(p, 'wasd', bad); assert.equal(r.status, 400, JSON.stringify(bad)); assert(r.message);
  }
  assert.match((await c.link(p, 'wasd', {source: 'steam', steam: '42'})).message, /Start Lost Game/);
  // Only a Controller profile takes games.
  assert.equal((await c.api({action: 'studio-game-link', playerId: p.id, mode: 'trackpad', id: 'pointer', source: 'front'})).status, 400);
  const rl = app.studio.games.links.find(l => l.name === RL.name);
  assert.equal((await c.api({action: 'studio-game-unlink', playerId: p.id, mode: 'gamepad', id: 'retro', link: rl.id})).status, 400, 'a game is unlinked from its own profile');
  const unlinked = await c.api({action: 'studio-game-unlink', playerId: p.id, mode: 'gamepad', id: 'wasd', link: rl.id});
  assert.equal(unlinked.status, 200); assert.deepEqual(unlinked.studio.games.links.map(l => l.name), [MC.name]);
  assert.equal(p.seat().game, undefined, 'unlinking the game in front goes back at once');
  // Usage: how each game was linked, never which.
  await pause(50);
  assert.deepEqual(c.counted.filter(x => x.action.startsWith('game-link') || x.action === 'game-unlink').map(x => x.action), ['game-link-front', 'game-link-app', 'game-unlink']);
  assert(FEATURES.profiles.includes('game-link-steam') && FEATURES.profiles.includes('game-keep'));
  // Nothing is known in front: the studio is told what to do.
  c.app.helperMessage({type: 'front-app', supported: false});
  status = await (await fetch(c.base + '/api/status', {headers: {Authorization: 'Bearer ' + c.app.ownerToken}})).json();
  assert.equal(status.studio.games.front, null); assert.equal(status.studio.games.supported, false);
  assert.match((await c.link(p, 'wasd', {source: 'front'})).message, /cannot tell/);
});

test('a switch during a hand-over from the relay to a direct connection retires the old route’s queued input', async t => {
  const {createCompanion} = await import('../runtime/bridge.mjs'), {localIdentity} = await import('../runtime/identity.mjs'), {openPairings} = await import('../runtime/pairings.mjs');
  const {WebSocket} = await import('ws');
  const dir = await folder(t), tls = await localIdentity(dir), pairings = await openPairings(dir), events = [], sockets = [];
  let on;
  const gameLinks = createGameLinks(); await gameLinks.link({profile: 'retro', name: RL.name, apps: [RL.id]}, 'darwin');
  const app = createCompanion({port: 49930, tlsPort: 49931, host: '127.0.0.1', tls, pairings, startHelper: false, platform: 'darwin', asset: async () => Buffer.from('test'), onEvent: e => events.push(e), gameLinks, ownApps: [OWN],
    remote: handlers => { on = handlers; return {status: () => ({state: 'ready'}), start() {}, close() {}, rotate() {}, view() {}, feedback() { return true; }, remove() {}}; }});
  const address = await app.listen();
  t.after(async () => { sockets.forEach(ws => ws.terminate()); await app.close(); });
  app.helperMessage({type: 'capabilities', os: 'macOS', gamepadEntitled: false, gamepadAvailable: false, systemAvailable: true, systemEnabled: true, supportedKeys: ALLOWED_KEYS});
  app.helperMessage({type: 'system-permission', enabled: true});
  // A remembered phone on the relay, using Arrows and Space, holding Space.
  const pairing = pairings.create({device: 'follow-handoff-phone'}), rid = 'ROOM:p1';
  on.join(rid, 'Phone', {pairing: pairing.id, app: {platform: 'ios', version: '1.13.0'}});
  const seat = [...app.seats.values()][0];
  const owner = body => fetch(`http://127.0.0.1:${address.port}/api/action`, {method: 'POST', headers: {Authorization: 'Bearer ' + app.ownerToken, 'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  assert.equal((await owner({action: 'studio-select', playerId: seat.id, mode: 'gamepad', id: 'arrows'})).status, 200);
  const held = on => ({axes: [0, 0, 0, 0], buttons: [on ? 1 : 0, ...Array(15).fill(0)]});
  on.input(rid, held(true)); await until(() => keyEvents(events, 'Space').includes(true), 'Space down over the relay');
  // The phone comes back on this Wi-Fi: its direct connection waits for the relay's last input (relay-drain).
  const ws = new WebSocket(`wss://127.0.0.1:${address.tlsPort}/ws`, {ca: tls.cert}), frames = []; sockets.push(ws);
  ws.on('message', d => frames.push(JSON.parse(d))); ws.on('error', () => {});
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  ws.send(JSON.stringify({v: 1, type: 'hello', role: 'player', pairing, features: ['relay-drain'], app: {platform: 'ios', version: '1.13.0'}}));
  await until(() => frames.some(f => f.type === 'welcome'), 'welcome');
  assert(seat.handoff?.drain, 'a hand-over is in progress');
  ws.send(JSON.stringify({v: 1, type: 'status', pro: true})); await until(() => seat.pro === true, 'pro over the direct connection');
  ws.send(JSON.stringify({v: 1, type: 'input', seq: 1, ...held(true)})); await until(() => seat.handoff?.pending.length === 1, 'direct input queued behind the relay');
  // The game comes forward mid hand-over: what Arrows and Space held lets go, and the queue is retired.
  app.helperMessage({type: 'front-app', id: RL.id, name: RL.name});
  assert.equal(seat.game?.id, 'retro');
  assert.deepEqual(keyEvents(events, 'Space'), [true, false], 'Space let go');
  assert.deepEqual(keyEvents(events, 'KeyZ'), [], 'the queued input is not replayed under the new profile');
  assert.equal(seat.handoff.pending.length, 0); assert.equal(seat.handoff.inputInvalidated, true);
});
