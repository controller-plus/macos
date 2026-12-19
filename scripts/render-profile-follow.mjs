#!/usr/bin/env node
// Pictures of profiles that switch by game, at 1024×700, 1280×900 and 1680×1050: the card on a
// Pro phone's profile, the chooser of games under the picture, a game linked, the phone using
// the game's profile while it is in front (the line under its name, the LCD and its card), and
// a free phone's card with its Pro note. Fixture phones, headless Chrome, no input helper;
// nothing is pressed on this computer. With --real the chooser lists this computer's own apps
// and Steam games (read only). Usage: node scripts/render-profile-follow.mjs <folder> [--sizes 1280x900,...] [--real]
import '../tests/support/reserved-ports.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {studioBrowser, studioPage, clickInView} from '../tests/support/studio-browser.mjs';
import {pause} from '../tests/support/desktop-review-fixture.mjs';
import {mixSettings} from '../tests/support/mix-match-fixture.mjs';
import {ALLOWED_KEYS} from '../runtime/web/preset-model.mjs';
import {installedApps} from '../runtime/apps.mjs';
import {steamLibrary} from '../runtime/steam.mjs';
const out = process.argv[2]; if (!out) throw Error('Pass the output folder.'); await fs.mkdir(out, {recursive: true});
const args = process.argv.slice(3), real = args.includes('--real');
const SIZES = (args.includes('--sizes') ? args[args.indexOf('--sizes') + 1] : '1024x700,1280x900,1680x1050').split(',').map(size => size.split('x').map(Number));
const icons = await fs.mkdtemp(path.join(os.tmpdir(), 'profile-follow-icons-'));
// Without --real: a few of this Mac's own apps (their icons) and three Steam games with drawn covers.
const FIXTURE_APPS = ['Chess', 'Minecraft', 'Safari', 'Photo Booth', 'Music', 'Calculator'];
async function covers(browser) {
  const page = await browser.newPage(), made = [];
  for (const [appId, name, a, b] of [['413150', 'Stardew Valley', '#6fc06b', '#2f6db3'], ['212680', 'FTL: Faster Than Light', '#2a2f4a', '#c8463a'], ['252950', 'Rocket League', '#1e6fff', '#ff7a1e']]) {
    await page.setViewport({width: 300, height: 450});
    await page.setContent(`<body style="margin:0;width:300px;height:450px;display:grid;place-items:center;background:linear-gradient(160deg,${a},${b});font:900 34px system-ui;color:#fff;text-align:center;text-shadow:0 3px 0 #0005">${name}</body>`);
    const file = path.join(icons, appId + '.jpg'); await page.screenshot({path: file, type: 'jpeg', quality: 85});
    made.push({appId, name, installDir: '/library/' + name, art: file});
  }
  await page.close(); return made;
}
const cleanup = [], t = {after: fn => cleanup.push(fn)}, browser = await studioBrowser(t), made = [];
const steamGames = real ? null : await covers(browser);
const library = {
  readApps: real ? installedApps : async () => (await installedApps()).filter(a => FIXTURE_APPS.includes(a.name)),
  readSteamLibrary: real ? steamLibrary : async () => steamGames,
  readGameApps: async folder => real ? [] : ['com.example.' + path.basename(folder).replace(/[^A-Za-z]/g, '')],
  appIconCache: icons,
};
function phoneRows() {
  const rows = [...mixSettings(), {id: 'mode', title: 'Mode', value: 'gamepad', options: [['gamepad', 'Gamepad'], ['wheel', 'Wheel'], ['flight', 'Flight'], ['remote', 'Motion remote']]}];
  return rows;
}
async function open([w, h], {pro = true, name = 'Alex’s iPhone'} = {}) {
  const c = await studioPage(t, browser, w, h, {helperOptions: {...library, ownApps: ['desktop.controller.plus']}}), page = c.page;
  await page.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'reduce'}]);
  c.app.helperMessage({type: 'capabilities', os: 'macOS', gamepadEntitled: true, gamepadAvailable: true, gamepadBackend: 'CoreHID', systemAvailable: true, systemEnabled: true, supportedKeys: ALLOWED_KEYS}); c.app.helperMessage({type: 'system-permission', enabled: true});
  const p = await c.phone({name, features: ['surface-quick', 'surface-keyboard-live']}), rows = phoneRows();
  p.frame({type: 'settings', settings: rows}); p.frame({type: 'status', pro, settingsKeys: rows.map(r => r.id)});
  await page.waitForSelector('.game-follow');
  p.input([0]); await pause(60); p.input([]); await pause(2300); await c.api({action: 'first-minute-dismiss', playerId: p.id}); await pause(200);
  const tap = async s => { await clickInView(page, s); await pause(200); };
  const shot = async label => { await page.evaluate(() => document.fonts.ready); await pause(450); const file = w + 'x' + h + '-' + label + '.png'; await page.screenshot({path: path.join(out, file)}); made.push(file); };
  const scrollRail = () => page.evaluate(() => { const card = document.querySelector('.game-follow'); card?.scrollIntoView({block: 'center'}); });
  return {c, page, p, tap, shot, scrollRail};
}
try {
  for (const size of SIZES) {
    let s = await open(size);
    // The card on the loaded profile: no games yet, the game in front known.
    s.c.app.helperMessage({type: 'front-app', id: 'com.example.StardewValley', name: 'Stardew Valley'}); s.c.app.helperMessage({type: 'front-app', id: 'desktop.controller.plus', name: 'Controller+'});
    await pause(300); await s.scrollRail(); await s.shot('card-empty');
    // The chooser under the picture, with a game ticked.
    await s.tap('.game-add'); await s.page.waitForSelector('.page-games .game-tile'); await pause(500); await s.shot('chooser');
    await s.tap('.page-games .game-tile[data-game^="steam:"]'); await s.page.waitForSelector('.page-games .game-tile.on'); await pause(300); await s.shot('chooser-linked');
    await s.tap('.page-games .deck-chip[data-shelf=apps]'); await pause(400); await s.shot('chooser-apps');
    await s.tap('.game-done'); await pause(200);
    // The game in front linked at once, then the phone uses the game's profile while it is in front.
    const own = (await s.c.api({action: 'studio-copy', playerId: s.p.id, mode: 'gamepad', id: 'retro', name: 'Stardew keys'})); if (own.status !== 200) throw Error(own.message);
    await s.tap('.game-front'); await s.page.waitForFunction(() => document.querySelector('.game-front-note')?.textContent.includes('uses this profile'));
    await s.c.api({action: 'studio-select', playerId: s.p.id, mode: 'gamepad', id: 'gamepad'});
    s.c.app.helperMessage({type: 'front-app', id: 'com.apple.Safari', name: 'Safari'}); await pause(200);
    s.c.app.helperMessage({type: 'front-app', id: 'com.example.StardewValley', name: 'Stardew Valley'});
    await s.page.waitForSelector('.game-now'); await s.page.waitForFunction(() => document.querySelector('.lcdbar')?.textContent.includes('IN FRONT'));
    await s.page.evaluate(() => document.querySelector('#stage-phone .page')?.scrollTo(0, 0)); await pause(150); await s.shot('using-game-profile');
    await s.page.waitForFunction(() => !document.querySelector('.lcdbar.game-flash'), {timeout: 8000}); await s.scrollRail(); await s.shot('using-game-profile-rail');
    await s.page.close();
    // A free phone: the card with its Pro note.
    s = await open(size, {pro: false, name: 'Sam’s Pixel'});
    await s.scrollRail(); await s.tap('.game-add'); await s.shot('free-phone');
    await s.page.close();
  }
  // The phone: the browser controller before a game comes forward, with it in front, and after.
  // A browser phone cannot prove Pro (only the phone apps report it); for these pictures its seat
  // is told it has Pro, as an app phone's status would. The apps also show modeName on the LCD.
  {
    const c = await studioPage(t, browser, 1280, 900, {helperOptions: {...library, ownApps: ['desktop.controller.plus']}});
    const status = await (await fetch(c.base + '/api/status', {headers: {Authorization: 'Bearer ' + c.app.ownerToken}})).json();
    const phone = await browser.newPage(); await phone.setViewport({width: 844, height: 390, deviceScaleFactor: 2, isMobile: true, hasTouch: true});
    await phone.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'reduce'}]);
    await phone.setRequestInterception(true); phone.on('request', r => { const u = new URL(r.url()); return u.origin === c.base || ['blob:', 'data:'].includes(u.protocol) ? r.continue() : r.abort(); });
    await phone.goto(status.joinURL.replace(/\/\/[^/:]+:/, '//127.0.0.1:'), {waitUntil: 'networkidle0'});
    await phone.waitForSelector('#join-name'); await phone.type('#join-name', 'Mia'); await phone.click('#name-play');
    for (let i = 0; i < 100 && !c.app.seats.size; i++) await pause(50);
    const seat = [...c.app.seats.values()][0]; await pause(1500);
    const snap = async label => { await pause(700); const file = 'browser-phone-' + label + '.png'; await phone.screenshot({path: path.join(out, file)}); made.push(file); };
    await snap('own-profile');
    seat.pro = true;
    // The game comes forward, the owner links it from Controller+, and the phone switches at once.
    c.app.helperMessage({type: 'front-app', id: 'com.example.StardewValley', name: 'Stardew Valley'}); c.app.helperMessage({type: 'front-app', id: 'desktop.controller.plus', name: 'Controller+'});
    const linked = await c.api({action: 'studio-game-link', playerId: seat.id, mode: 'gamepad', id: 'retro', source: 'front'}); if (linked.status !== 200) throw Error(linked.message);
    await snap('game-in-front');
    c.app.helperMessage({type: 'front-app', id: 'com.apple.Safari', name: 'Safari'}); await snap('game-left');
    await phone.close();
  }
  console.log(JSON.stringify({pictures: made.length, out}));
} finally { for (const fn of cleanup.reverse()) try { await fn(); } catch {} await fs.rm(icons, {recursive: true, force: true}); }
