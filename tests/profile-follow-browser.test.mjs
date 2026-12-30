// Profiles that switch by game, in the studio (headless Chrome, no input helper): the card on a
// Pro phone's profile, the chooser, the game in front, the line under the phone's name while a
// game's profile is in use, and a free phone's card with its Pro note.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {studioBrowser, studioPage, clickInView} from './support/studio-browser.mjs';
import {pause, until} from './support/desktop-review-fixture.mjs';
import {ALLOWED_KEYS} from '../runtime/web/preset-model.mjs';

const RL = {id: 'com.psyonix.RocketLeague', name: 'Rocket League'}, OWN = {id: 'desktop.controller.plus', name: 'Controller+'};
async function open(t, browser, [w, h], {pro = true, name = 'Alex’s iPhone'} = {}) {
  const c = await studioPage(t, browser, w, h, {helperOptions: {ownApps: [OWN.id],
    readApps: async () => [{id: '0123456789abcdef', name: 'Minecraft', value: 'com.mojang.minecraftlauncher', icon: ''}],
    readSteamLibrary: async () => [{appId: '252950', name: RL.name, installDir: '/library/Rocket League'}],
    readGameApps: async folder => folder === '/library/Rocket League' ? [RL.id] : []}}), page = c.page;
  await page.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'reduce'}]);
  c.app.helperMessage({type: 'capabilities', os: 'macOS', gamepadEntitled: true, gamepadAvailable: true, gamepadBackend: 'CoreHID', systemAvailable: true, systemEnabled: true, supportedKeys: ALLOWED_KEYS});
  c.app.helperMessage({type: 'system-permission', enabled: true});
  const p = await c.phone({name}); p.frame({type: 'status', pro});
  await page.waitForSelector('.game-follow' + (pro ? ':not(.locked)' : '.locked'));
  // The first minute is over.
  p.input([0]); await pause(60); p.input([]); await pause(2200); await c.api({action: 'first-minute-dismiss', playerId: p.id}); await pause(150);
  const tap = async selector => { await clickInView(page, selector); await pause(150); };
  return {c, page, p, tap};
}
const chips = page => page.$$eval('.game-follow .game-chip .game-name', list => list.map(e => e.textContent));
const uncovered = page => page.evaluate(async () => { await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); return (await import('/web/studio-help.mjs')).helpCoverage().filter(x => !x.covered).map(x => x.label + ' → ' + x.id); });

test('a Pro phone links games from the chooser; the page says when a game’s profile is in use, with the way back', {timeout: 180000}, async t => {
  const browser = await studioBrowser(t), {c, page, p, tap} = await open(t, browser, [1280, 900]);
  const card = await page.$eval('.game-follow', e => ({head: e.querySelector('.game-follow-head b').textContent, empty: e.querySelector('.game-empty')?.textContent, keys: [...e.querySelectorAll('.game-keys button')].map(b => b.textContent), help: !!e.querySelector('.game-follow-head .help')}));
  assert.deepEqual(card, {head: 'Use “Gamepad” for these games', empty: 'No games yet', keys: ['+ Add a game', 'Use for the game in front now'], help: true});
  assert.deepEqual(await uncovered(page), []);
  // The chooser opens under the picture on the Steam shelf; a click ticks a game.
  await tap('.game-add'); await page.waitForSelector('.page-games .game-tile[data-game="steam:252950"]');
  const order = await page.$$eval('#stage-phone .page > *', list => list.map(e => ['page-games', 'bench', 'page-look'].find(c => e.classList.contains(c)) || e.classList[0]));
  assert(await page.$('.bench .page-picture'));
  assert(order.indexOf('page-games') === order.indexOf('bench') + 1, 'the chooser sits right under the picture: ' + order);
  assert.equal(await page.$eval('.page-games .deck-chip.on', e => e.dataset.shelf), 'steam');
  await tap('.page-games .game-tile[data-game="steam:252950"]');
  await page.waitForSelector('.page-games .game-tile.on[data-game="steam:252950"]');
  assert.deepEqual(await chips(page), [RL.name]);
  assert(await page.$('.cartridge-load[data-profile=gamepad] .cartridge-games .game-icon'), 'the profile’s cartridge shows its game');
  // The Apps shelf, a search across both, and an untick.
  await tap('.page-games .deck-chip[data-shelf=apps]'); await page.waitForSelector('.page-games .game-tile[data-game="app:com.mojang.minecraftlauncher"]');
  await page.type('.page-games .game-search', 'rocket'); await page.waitForFunction(() => document.querySelectorAll('.page-games .game-tile').length === 1);
  await tap('.page-games .game-tile.on'); await page.waitForFunction(() => !document.querySelector('.game-follow .game-chip'));
  await tap('.page-games .game-tile'); await page.waitForSelector('.game-follow .game-chip');
  await tap('.game-done'); assert.equal(await page.$('.page-games'), null);
  // A game's profile in use: Rocket League brings Retro while the phone's own is Gamepad.
  const linked = await c.api({action: 'studio-game-link', playerId: p.id, mode: 'gamepad', id: 'retro', source: 'steam', steam: '252950'});
  assert.equal(linked.status, 200, linked.message);
  c.app.helperMessage({type: 'front-app', id: RL.id, name: RL.name});
  await page.waitForSelector('.stage-notices .game-now');
  const now = await page.$eval('.game-now', e => ({lcd: e.querySelector('.game-now-lcd').textContent, text: e.querySelector('.game-now-text span').textContent, key: e.querySelector('.game-own').textContent, help: !!e.querySelector('.help')}));
  assert.deepEqual(now, {lcd: 'Rocket League is in front', text: 'This phone uses “Retro” until you leave the game, then goes back to “Gamepad”.', key: 'Use “Gamepad” instead', help: true});
  assert.match(await page.$eval('.lcdbar', e => e.textContent), /ROCKET LEAGUE IN FRONT · RETRO/);
  assert(await page.$('.phone-card.switched'), 'the phone’s card shows it switched');
  assert.equal(await page.$eval('.cartridge.in .cartridge-load', e => e.dataset.profile), 'retro', 'the picture and rail show the game’s profile');
  // Controller+ in front (this window) changes nothing.
  c.app.helperMessage({type: 'front-app', ...OWN}); await pause(200); assert(await page.$('.game-now'));
  assert.equal(await page.$eval('.game-front-note', e => e.textContent), 'Rocket League uses this profile.');
  // The way back, by hand: it wins until the game leaves.
  await tap('.game-own'); await page.waitForFunction(() => !document.querySelector('.game-now'));
  assert.equal(p.seat().game, undefined); assert.equal(p.seat().profile.presetId, 'gamepad');
  assert.equal(await page.$eval('.game-follow .game-front-note', e => e.textContent), 'In front: Rocket League, which uses “Retro”.', 'adding it here would move it');
  c.app.helperMessage({type: 'front-app', id: 'com.apple.Safari', name: 'Safari'});
  await page.waitForFunction(() => document.querySelector('.lcdbar')?.textContent.startsWith('CONTROLLER'));
  c.app.helperMessage({type: 'front-app', id: RL.id, name: RL.name}); await page.waitForSelector('.game-now');
  assert.deepEqual(await uncovered(page), []);
});

test('“Use for the game in front now” counts down while the owner switches to the game', {timeout: 120000}, async t => {
  const browser = await studioBrowser(t), {c, page, p, tap} = await open(t, browser, [1024, 700]);
  assert.equal(await page.$('.game-front-note'), null, 'no game has been in front yet');
  await tap('.game-front'); await page.waitForFunction(() => document.querySelector('.game-front')?.textContent === 'Switch to the game now… 3');
  // The owner switches to the game: the page is drawn again, and the countdown goes on there.
  c.app.helperMessage({type: 'front-app', id: RL.id, name: RL.name});
  await page.waitForFunction(() => document.querySelector('.game-front')?.textContent === 'Switch to the game now… 1', {timeout: 5000});
  await page.waitForSelector('.game-follow .game-chip', {timeout: 6000});
  assert.deepEqual(await chips(page), [RL.name]);
  assert.equal(p.seat().game, undefined, 'the game was linked to this phone’s own profile: nothing to switch');
  assert.equal(await page.$eval('.game-front-note', e => e.textContent), 'Rocket League uses this profile.');
});

test('a free phone sees the option, a clear note and the way to Pro on that phone; nothing links', {timeout: 120000}, async t => {
  const browser = await studioBrowser(t), {c, page, p, tap} = await open(t, browser, [1680, 1050], {pro: false, name: 'Sam’s Pixel'});
  const card = await page.$eval('.game-follow', e => ({tag: !!e.querySelector('.game-follow-head .pro-tag'), note: e.querySelector('.game-pro-note span').textContent, open: e.querySelector('.deck-pro-open')?.textContent, list: e.querySelector('.game-list').hidden, keys: [...e.querySelectorAll('.game-keys button')].map(b => [b.firstChild.textContent, !!b.querySelector('.pro-tag')])}));
  assert.deepEqual(card, {tag: true, note: 'Comes with Pro on Sam’s Pixel.', open: 'Open Pro on Sam’s Pixel', list: true, keys: [['+ Add a game', true], ['Use for the game in front now', true]]});
  await tap('.game-add'); assert.equal(await page.$('.page-games'), null, 'no chooser without Pro'); assert(await page.$('.game-pro-note.asked'));
  await tap('.game-front'); await pause(100); assert.equal(await page.$eval('.game-front', b => b.firstChild.textContent), 'Use for the game in front now');
  await tap('.deck-pro-open'); await until(() => p.frames.some(f => f.type === 'open-pro'), 'Get Pro opens on that phone');
  const refused = await c.api({action: 'studio-game-link', playerId: p.id, mode: 'gamepad', id: 'gamepad', source: 'steam', steam: '252950'});
  assert.equal(refused.status, 403);
  assert.deepEqual(await uncovered(page), []);
});
