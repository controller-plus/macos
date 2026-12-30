// The Button deck, redone (qa/deck-redo/DESIGN.md), in headless Chrome against the real bridge:
// a phone that becomes a deck gets a full, working Everyday deck; keys are added in one click and
// changed in two; shortcuts are recorded by pressing them; apps, text and websites are picked or
// typed, never chosen from a dropdown; pages follow the app in front; Pro is offered where it is
// used. Set DECK_QA_DIR to keep the pictures (1024x700, 1280x900, 1680x1050 and the phone).
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {openLine, studioBrowser, studioPage} from './support/studio-browser.mjs';
import {pause, until} from './support/desktop-review-fixture.mjs';
import {ALLOWED_KEYS} from '../runtime/web/preset-model.mjs';
import {createDeckStore} from '../runtime/decks.mjs';
import {deckSurface} from '../runtime/web/deck-surface.mjs';
import {installedApps} from '../runtime/apps.mjs';

const out = process.env.DECK_QA_DIR || '';
const SIZES = [[1024, 700], [1280, 900], [1680, 1050]];
const INSTALLED = new Set(['com.google.Chrome', 'us.zoom.xos', 'com.apple.iWork.Keynote', 'com.microsoft.VSCode']);
// The computer's apps: a fixed list for the checks; the real apps (with their icons) for pictures.
const FIXED_APPS = [['Safari', 'com.apple.Safari'], ['Google Chrome', 'com.google.Chrome'], ['Figma', 'com.figma.Desktop'], ['Notes', 'com.apple.Notes'], ['Spotify', 'com.spotify.client'], ['zoom.us', 'us.zoom.xos']].map(([name, value], i) => ({id: 'a' + i, name, value, icon: ''}));
let pictureApps = null;
// Clicks each flow took, as measured when its check ran (written to click-counts.json).
const measuredClicks = {};
const writeClicks = async () => { if (out) { await fs.mkdir(out, {recursive: true}); await fs.writeFile(path.join(out, 'click-counts.json'), JSON.stringify(measuredClicks, null, 2) + '\n'); } };
async function appsForPictures() {
  pictureApps ??= (await installedApps().catch(() => [])).filter(a => /^(Safari|Music|Finder|Google Chrome|Firefox|zoom\.us|Keynote|Visual Studio Code|Calculator|Notes|Mail|Photos|FaceTime|Messages|Calendar|Preview|Spotify|Slack|Discord|Figma|Terminal|System Settings|App Store|Maps|Podcasts|TV|Reminders|Pages|Numbers|Books|Stocks|Weather|Clock|Freeform|Contacts)$/.test(a.name));
  return pictureApps.length ? pictureApps : FIXED_APPS;
}

// The keys of a deck page: the one block of screens, wherever it stands in the layout.
const keysOf = surface => { const find = n => n.shape === 'screen' ? n : (n.children || []).map(find).find(Boolean); return find(surface.root); };
async function open(t, browser, [w, h], {pro = false, pictures = false, newIcons = false} = {}) {
  const actions = [], decks = createDeckStore({platform: 'darwin', installed: INSTALLED});
  const apps = pictures ? await appsForPictures() : FIXED_APPS;
  const c = await studioPage(t, browser, w, h, {helperOptions: {decks, readApps: async () => apps, ...(pictures ? {appIconCache: path.join(process.env.DESKTOP_FIXES_QA_DIR || '/tmp', 'deck-icons')} : {}), actionRunner: async (action, context) => { actions.push(action); return {ok: true}; }}});
  const page = c.page;
  await page.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'reduce'}]);
  c.app.helperMessage({type: 'capabilities', os: 'macOS', gamepadEntitled: true, gamepadAvailable: true, gamepadBackend: 'CoreHID', systemAvailable: true, systemEnabled: true, supportedKeys: ALLOWED_KEYS});
  c.app.helperMessage({type: 'system-permission', enabled: true});
  const p = await c.phone({name: 'Alex’s iPhone', features: ['surface-quick', 'surface-keyboard-live', ...(newIcons ? ['surface-icons-2'] : [])]});
  p.frame({type: 'status', pro});
  await until(() => p.seat()?.pro === pro, 'pro status');
  await c.api({action: 'first-minute-dismiss', playerId: p.id});
  const counts = {}; let step = '';
  const click = async selector => { await openLine(page, selector); await page.$eval(selector, e => e.scrollIntoView({block: 'center'})); await page.locator(selector).click(); if (step) counts[step] = (counts[step] || 0) + 1; await pause(140); };
  const begin = name => { step = name; counts[name] = 0; };
  // The flow is measured: keep its count and stop counting.
  const end = () => { if (step) measuredClicks[step] = counts[step]; step = ''; };
  const shot = async name => { if (!out) return; await page.evaluate(() => document.fonts.ready); await pause(280); await fs.mkdir(out, {recursive: true}); await page.screenshot({path: path.join(out, w + 'x' + h + '-' + name + '.png')}); };
  const deck = () => decks.get(p.seat().controller.deckId);
  const page0 = () => deck().pages.find(x => x.id === (p.seat().deckPage || deck().pages[0].id));
  const saved = async (check, label) => until(async () => { try { return !!check(deck()); } catch { return false; } }, label);
  const view = () => [...p.frames].reverse().find(f => f.type === 'view')?.view;
  const grid = v => keysOf(v.surface);
  return {c, page, p, actions, decks, deck, page0, saved, view, grid, click, begin, end, counts, shot};
}

test('the first minute: Button deck puts a full, working Everyday deck on the phone', {timeout: 240000}, async t => {
  const browser = await studioBrowser(t), s = await open(t, browser, [1280, 900]), {page, p} = s;
  s.begin('choose Button deck');
  await s.click('.mode-tile[data-mode=deck]');
  await until(() => p.seat().controller.kind === 'deck', 'deck chosen');
  assert.equal(s.counts['choose Button deck'], 1); s.end();
  assert.equal(s.deck().id, 'home', 'Everyday is the deck a phone gets first');
  assert.deepEqual(s.deck().pages.map(x => x.name), ['Home', 'Browser', 'Zoom', 'Keynote', 'Code', 'Finder']);
  await until(() => s.view()?.surface?.id?.startsWith('deck/home/home'), 'the phone shows Home');
  const keys = s.grid(s.view()).keys;
  assert.equal(keys.length, 15, 'fifteen keys');
  assert(keys.every(k => !k.disabled && k.label && k.event === 'deck-key'), 'no empty wells: every key does something');
  assert.deepEqual(keys.map(k => k.label), ['Play / pause', 'Previous', 'Next', 'Volume down', 'Volume up', 'Mute', 'Mute mic', 'Screenshot', 'All windows', 'Search', 'Chrome', 'Music', 'Finder', 'Desktop', 'Lock']);
  // Every key works: pressing each on the phone runs its action.
  for (const k of keys) p.event('deck-key', {page: 'home', key: k.id});
  await until(() => s.actions.length === 15, 'fifteen actions ran');
  assert.deepEqual(s.actions.map(a => a.type), ['media', 'media', 'media', 'volume', 'volume', 'volume', 'mic', 'hotkey', 'hotkey', 'hotkey', 'open', 'open', 'open', 'hotkey', 'hotkey']);
  assert.deepEqual(s.actions[10].target, {kind: 'app', value: 'com.google.Chrome'}, 'Chrome when it is installed');
  // The studio's picture is the phone's: the same fifteen keys, each one a target.
  assert.equal(await page.$$eval('.deck-hit', es => es.length), 15);
  assert.equal(await page.$$eval('.deck-page', es => es.filter(e => !e.classList.contains('add')).length), 6);
  // App pages follow the app in front, and give way when it leaves.
  s.c.app.helperMessage({type: 'front-app', id: 'com.google.Chrome', name: 'Google Chrome'});
  await until(() => p.seat().deckPage === 'browser', 'Chrome brings the Browser page');
  s.c.app.helperMessage({type: 'front-app', id: 'com.apple.Safari', name: 'Safari'});
  assert.equal(p.seat().deckPage, 'browser', 'one page follows every browser');
  s.c.app.helperMessage({type: 'front-app', id: 'us.zoom.xos', name: 'zoom.us'});
  assert.equal(p.seat().deckPage, 'zoom');
  await until(() => /ZOOM|Zoom/.test(JSON.stringify(s.view()?.surface?.root?.children?.[0] || {})), 'the phone names the page');
  s.c.app.helperMessage({type: 'front-app', id: 'com.apple.Music', name: 'Music'});
  assert.equal(p.seat().deckPage, 'home', 'back to Home; the one-purpose Media deck does not take over');
  assert.equal(p.seat().controller.deckId, 'home');
});

test('fewest clicks: add in one, change in two, record by pressing, apps, text and websites without dropdowns', {timeout: 300000}, async t => {
  const browser = await studioBrowser(t), s = await open(t, browser, [1280, 900]), {page, p} = s;
  await s.click('.mode-tile[data-mode=deck]');
  await page.waitForSelector('.deck-tile');
  assert.equal(await page.$$eval('#stage-phone select', es => es.length), 0, 'no dropdowns on the deck page');
  // One click adds a key: nothing is selected, so a shelf key goes on the page.
  await s.click('.deck-page[data-page=zoom]');
  s.begin('add a key');
  await s.click('.deck-chip[data-shelf=sound]');
  await s.click('.deck-tile[data-entry=volume-up]');
  const zoom = () => s.deck().pages.find(x => x.id === 'zoom');
  await s.saved(d => d.pages.find(x => x.id === 'zoom').keys.some(k => k.action.type === 'volume' && k.action.op === 'up'), 'Volume up added to Zoom');
  assert.equal(s.counts['add a key'], 2, 'a shelf, then the key'); s.end();
  // The first edit of a starter makes the phone's own copy; it keeps every page and key.
  assert.notEqual(s.deck().id, 'home'); assert.equal(s.deck().name, 'My Everyday'); assert.equal(zoom().keys.length, 11);
  // Two clicks change a key: the key on the picture, then what it should be.
  await s.click('.deck-page[data-page=home]');
  s.begin('change a key');
  await s.click('.deck-hit[data-key=lock]');
  await s.click('.deck-chip[data-shelf=system]');
  await s.click('.deck-tile[data-entry=emoji]');
  await s.saved(d => d.pages[0].keys.find(k => k.id === 'lock').label === 'Emoji', 'Lock became Emoji');
  assert.equal(s.counts['change a key'], 3, 'the key, a shelf, the new action'); s.end();
  // A search covers every shelf.
  await s.click('.deck-hit[data-key=desktop]');
  await page.type('.shelf-search', 'copy');
  assert.deepEqual(await page.$$eval('.deck-tile', es => es.map(e => e.dataset.entry)), ['copy']);
  await s.click('.deck-tile[data-entry=copy]');
  await s.saved(d => d.pages[0].keys.find(k => k.id === 'desktop').action.keys.join() === 'cmd,KeyC', 'Desktop became Copy');
  // A shortcut is recorded by pressing it; one the shelf knows takes its name.
  s.begin('record a shortcut');
  await s.click('.deck-hit[data-key=search]');
  await page.$eval('.shelf-search', e => { e.value = ''; e.dispatchEvent(new Event('input')); });
  await s.click('.deck-chip[data-shelf=suggested]');
  await s.click('.deck-tile[data-entry=record]');
  assert.equal(await page.$eval('.deck-tile[data-entry=record] .tile-name', e => e.textContent), 'Press the keys now…');
  await page.keyboard.down('Meta'); await page.keyboard.down('Shift'); await page.keyboard.press('Digit4'); await page.keyboard.up('Shift'); await page.keyboard.up('Meta');
  await s.saved(d => d.pages[0].keys.find(k => k.id === 'search').action.keys.join() === 'cmd,shift,Digit4', 'recorded ⌘⇧4');
  assert.equal(s.deck().pages[0].keys.find(k => k.id === 'search').label, 'Capture area');
  assert.equal(s.counts['record a shortcut'], 3); s.end();
  // An unknown shortcut is named by its keys.
  await s.click('.deck-hit[data-key=search]');
  await s.click('.deck-tile[data-entry=record]');
  await page.keyboard.down('Control'); await page.keyboard.down('Alt'); await page.keyboard.press('KeyJ'); await page.keyboard.up('Alt'); await page.keyboard.up('Control');
  await s.saved(d => d.pages[0].keys.find(k => k.id === 'search').label === '⌃⌥J', 'named ⌃⌥J');
  // Esc stops listening; pressed again it is the Esc key itself.
  await s.click('.deck-hit[data-key=search]');
  await s.click('.deck-tile[data-entry=record]');
  await page.keyboard.press('Escape');
  assert.equal(await page.$eval('.deck-tile[data-entry=record] .tile-name', e => e.textContent), 'Press a shortcut');
  await page.focus('.deck-tile[data-entry=record]'); await page.keyboard.press('Escape');
  await s.saved(d => d.pages[0].keys.find(k => k.id === 'search').action.keys.join() === 'Escape', 'the Esc key itself');
  // An app is picked from the computer's apps, by name.
  s.begin('open an app');
  await s.click('.deck-hit[data-key=music]');
  await s.click('.deck-tile[data-entry=app]');
  await page.waitForSelector('.deck-app[data-app="com.spotify.client"]');
  await s.click('.deck-app[data-app="com.spotify.client"]');
  await s.saved(d => d.pages[0].keys.find(k => k.id === 'music').action.target?.value === 'com.spotify.client', 'Music opens Spotify');
  assert.equal(s.deck().pages[0].keys.find(k => k.id === 'music').label, 'Spotify');
  assert.equal(s.counts['open an app'], 3); s.end();
  // Text: one click adds the key and its box; what you write is saved as you write.
  await s.click('.deck-page[data-page=browser]');
  s.begin('type text');
  await page.keyboard.press('Escape');
  await s.click('.deck-chip[data-shelf=suggested]');
  await s.click('.deck-tile[data-entry=text]');
  await page.waitForSelector('.key-text');
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('key-text')), true, 'the box is ready to type in');
  await page.keyboard.type('alex@example.com');
  await s.saved(d => d.pages.find(x => x.id === 'browser').keys.some(k => k.action.type === 'text' && k.action.text === 'alex@example.com'), 'text saved');
  assert.equal(s.counts['type text'], 2); s.end();
  // A website: the address alone; https:// is added.
  await page.keyboard.press('Escape');
  await s.click('.deck-tile[data-entry=website]');
  await page.waitForSelector('.key-url');
  await page.keyboard.type('youtube.com/@controllerplus');
  await s.saved(d => d.pages.find(x => x.id === 'browser').keys.some(k => k.action.type === 'open' && k.action.target.value === 'https://youtube.com/@controllerplus'), 'website saved');
  assert(s.deck().pages.find(x => x.id === 'browser').keys.some(k => k.label === 'youtube.com'));
  // Hold and double tap: the same shelf sets them.
  await s.click('.deck-page[data-page=home]');
  await s.click('.deck-hit[data-key=play-pause]');
  await s.click('.gesture[data-gesture=hold]');
  await s.click('.deck-chip[data-shelf=sound]');
  await s.click('.deck-tile[data-entry=mute]');
  await s.saved(d => d.pages[0].keys.find(k => k.id === 'play-pause').hold?.op === 'mute', 'hold mutes');
  assert.equal(s.deck().pages[0].keys.find(k => k.id === 'play-pause').label, 'Play / pause', 'a hold keeps the key as it is');
  // Name, colour and picture.
  await s.click('.gesture[data-gesture=action]');
  await page.$eval('.key-name-field input', e => e.select()); await page.keyboard.type('Music');
  await s.saved(d => d.pages[0].keys.find(k => k.id === 'play-pause').label === 'Music', 'renamed');
  await s.click('.colour-led[aria-label="Colour #ff6fae"]');
  await s.saved(d => d.pages[0].keys.find(k => k.id === 'play-pause').color === '#ff6fae', 'recoloured');
  await s.click('.icon-cap[aria-label="Picture: heart"]');
  await s.saved(d => d.pages[0].keys.find(k => k.id === 'play-pause').icon === 'heart', 'new picture');
  // Remove.
  await s.click('.key-remove');
  await s.saved(d => !d.pages[0].keys.some(k => k.id === 'play-pause'), 'removed');
  assert.equal(await page.$$eval('#stage-phone select', es => es.length), 0, 'still no dropdowns');
  // The phone shows every change: no key on it is an empty well.
  await until(() => s.grid(s.view()).keys.every(k => !k.disabled), 'no empty wells');
  await s.shot('fewest-clicks-end');
  await writeClicks();
});

test('pages: a free phone is offered Pro where it asks; a Pro phone adds an app page in two clicks and chooses its apps', {timeout: 240000}, async t => {
  const browser = await studioBrowser(t);
  const free = await open(t, browser, [1280, 900], {pro: false});
  await free.click('.mode-tile[data-mode=deck]');
  await free.click('.deck-page.add');
  await free.page.waitForSelector('.deck-pro-note');
  assert.match(await free.page.$eval('.deck-pro-note', e => e.textContent), /Pages you add come with Pro/);
  await free.click('.deck-pro-open');
  await until(() => free.p.frames.some(f => f.type === 'open-pro'), 'Pro opens on the phone');
  await free.click('.deck-chip[data-shelf=streaming]');
  await free.click('.deck-tile[data-entry=obs-live]');
  assert.match(await free.page.$eval('.deck-pro-note', e => e.textContent), /Streaming keys come with Pro/);
  await free.click('.style-choice[data-style=glass]');
  assert.match(await free.page.$eval('.deck-pro-note', e => e.textContent), /Glass keys come with Pro/);
  assert.equal(free.deck().id, 'home', 'nothing was changed');
  // A glass deck made on a Pro phone, given to this free phone: the phone draws its keys Dark,
  // the page shows Dark chosen, and asking for Glass says why. The deck stays glass.
  await free.decks.save({...structuredClone(free.decks.get('home')), id: 'glassy', name: 'Glassy', style: 'glass'});
  assert.equal((await free.c.api({action: 'studio-select', playerId: free.p.id, mode: 'deck', id: 'glassy'})).status, 200);
  await free.page.waitForSelector('.cartridge-load[data-profile=glassy][aria-pressed=true]');
  await until(() => { try { return free.grid(free.view()).keys.every(k => k.fill === true); } catch { return false; } }, 'the free phone draws Dark keys');
  await free.page.waitForSelector('.style-choice[data-style=dark].on', {timeout: 5000});
  assert.equal(await free.page.$eval('.style-choice[data-style=glass]', e => e.classList.contains('on') || e.getAttribute('aria-checked') === 'true'), false);
  assert.equal(await free.page.$$eval('.style-choice[data-style=glass] .pro-tag', es => es.length), 1);
  await free.click('.style-choice[data-style=glass]');
  assert.match(await free.page.$eval('.deck-pro-note', e => e.textContent), /glass keys on Pro phones/);
  assert.equal(free.deck().style, 'glass', 'the deck stays glass for Pro phones');
  await writeClicks();
  const s = await open(t, browser, [1280, 900], {pro: true}), {page, p} = s;
  await s.click('.mode-tile[data-mode=deck]');
  s.begin('add an app page');
  await s.click('.deck-page.add');
  await s.click('.deck-app[data-app="com.figma.Desktop"]');
  await s.saved(d => d.pages.some(x => x.followApp?.mac === 'com.figma.Desktop'), 'a Figma page');
  const figma = s.deck().pages.find(x => x.followApp?.mac === 'com.figma.Desktop');
  assert.equal(figma.name, 'Figma'); assert.deepEqual(figma.keys.map(k => k.label), ['Copy', 'Cut', 'Paste', 'Undo', 'Redo', 'Select all', 'Save', 'Find', 'New', 'Close']);
  assert.equal(s.counts['add an app page'], 2); s.end();
  s.c.app.helperMessage({type: 'front-app', id: 'com.figma.Desktop', name: 'Figma'});
  assert.equal(p.seat().deckPage, figma.id, 'the new page shows while Figma is in front');
  // Choosing the apps a page follows: ticks on the same app grid.
  await s.click('.follow-change');
  await s.click('.deck-app[data-app="com.apple.Notes"]');
  await s.saved(d => JSON.stringify(d.pages.find(x => x.id === figma.id).followApp) === JSON.stringify({mac: ['com.figma.Desktop', 'com.apple.Notes']}), 'follows Figma and Notes');
  await s.click('.deck-apps .editor-done');
  // Glass keys on a Pro phone, drawn as glass on the phone too.
  await s.click('.style-choice[data-style=glass]');
  await s.saved(d => d.style === 'glass', 'glass');
  await until(() => s.grid(s.view()).keys.every(k => !k.fill), 'glass keys on the phone');
  // Streaming keys on a Pro phone.
  await s.click('.deck-page[data-page=home]');
  await s.click('.deck-hit[data-key=lock]');
  await s.click('.deck-chip[data-shelf=streaming]');
  await s.click('.deck-tile[data-entry=obs-live]');
  await s.saved(d => d.pages[0].keys.find(k => k.id === 'lock').action.op === 'stream-start', 'Go live');
  const live = s.deck().pages[0].keys.find(k => k.id === 'lock');
  assert.deepEqual(live.hold, {type: 'obs', op: 'stream-stop'}); assert.equal(live.light, 'obs-live'); assert(live.proOwners?.action, 'owned by this Pro phone');
  // Several steps on one key.
  await s.click('.deck-hit[data-key=mute]');
  await s.click('.deck-tile[data-entry=multi]');
  await s.click('.deck-chip[data-shelf=sound]');
  await s.click('.deck-tile[data-entry=mic]');
  await s.click('.deck-tile[data-entry=volume-down]');
  await s.saved(d => d.pages[0].keys.find(k => k.id === 'mute').action.steps?.length === 2, 'two steps');
  // Removing a page returns to the one before it, on the phone too.
  await s.click('.deck-page[data-page="' + figma.id + '"]');
  await s.click('.page-remove');
  await s.saved(d => !d.pages.some(x => x.id === figma.id), 'page removed');
  await until(() => p.seat().deckPage !== figma.id, 'the phone left the removed page');
  await writeClicks();
});

test('every option on the deck page has a ? that explains it, in every editor state', {timeout: 240000}, async t => {
  const browser = await studioBrowser(t), s = await open(t, browser, [1280, 900], {pro: true}), {page} = s;
  const coverage = async state => { await pause(120); const rows = await page.evaluate(async () => { const {helpCoverage} = await import('/web/studio-help.mjs'); return helpCoverage(); }); assert.deepEqual(rows.filter(x => !x.covered), [], 'uncovered in ' + state); };
  await s.click('.mode-tile[data-mode=deck]'); await page.waitForSelector('.deck-tile');
  await coverage('add mode');
  await s.click('.deck-hit[data-key=screenshot]'); await coverage('a key selected');
  assert.equal(await page.$$eval('#stage-phone .help[data-help-id=key-move]', es => es.length), 1, 'one ? for both move keys');
  for (const shelf of ['sound', 'system', 'editing', 'apps', 'web', 'steam', 'streaming']) { await s.click('.deck-chip[data-shelf=' + shelf + ']'); await coverage('shelf ' + shelf); }
  for (const [entry, shelf] of [['text', 'suggested'], ['website', 'suggested'], ['multi', 'streaming']]) { await page.keyboard.press('Escape'); await s.click('.deck-chip[data-shelf=' + shelf + ']'); await s.click('.deck-tile[data-entry=' + entry + ']'); await coverage(entry + ' key'); }
  await page.keyboard.press('Escape'); await s.click('.deck-page[data-page=zoom]'); await coverage('an app page');
  await s.click('.follow-change'); await coverage('choosing apps to follow'); await s.click('.deck-apps .editor-done');
  // The ? buttons say something specific to the deck, not a generic line.
  const helpIds = () => page.$$eval('#stage-phone .help[data-help-id]', es => es.map(e => e.dataset.helpId));
  const texts = await helpIds();
  await s.click('.deck-page.add'); await coverage('choosing an app for a new page');
  texts.push(...await helpIds());
  for (const id of ['page-name', 'page-follow', 'deck-style', 'deck-pages', 'deck-apps-search']) assert(texts.includes(id), id);
});

test('pictures: the deck page at three sizes, every editor state, and the deck on a phone', {timeout: 600000, skip: !out && 'set DECK_QA_DIR to take the pictures'}, async t => {
  const browser = await studioBrowser(t);
  for (const size of SIZES) {
    const s = await open(t, browser, size, {pro: true, pictures: true}), {page} = s;
    await s.click('.mode-tile[data-mode=deck]');
    await page.waitForSelector('.deck-tile'); await pause(600);
    await page.evaluate(() => { const p = document.querySelector('#stage-phone .page'); (getComputedStyle(p).overflowY !== 'visible' ? p : document.querySelector('#stage-phone')).scrollTop = 0; });
    await s.shot('1-first-look');
    await s.click('.deck-hit[data-key=screenshot]'); await s.shot('2-key-selected');
    await s.click('.deck-page[data-page=zoom]'); await page.keyboard.press('Escape'); await s.shot('3-app-page');
    await s.click('.deck-chip[data-shelf=meetings]'); await page.$eval('.deck-shelf', e => e.scrollIntoView({block: 'end'})); await s.shot('4-shelf');
    await s.click('.deck-page.add'); await page.waitForSelector('.deck-app img'); await pause(400); await s.shot('5-new-page-apps');
    await page.keyboard.press('Escape');
    await s.click('.deck-page[data-page=home]'); await s.click('.deck-hit[data-key=lock]'); await s.click('.deck-chip[data-shelf=suggested]'); await s.click('.deck-tile[data-entry=record]'); await s.shot('6-recording');
    await page.keyboard.down('Meta'); await page.keyboard.down('Shift'); await page.keyboard.press('Digit4'); await page.keyboard.up('Shift'); await page.keyboard.up('Meta'); await pause(300);
    await s.click('.style-choice[data-style=glass]'); await pause(400);
    await page.evaluate(() => { const p = document.querySelector('#stage-phone .page'); (getComputedStyle(p).overflowY !== 'visible' ? p : document.querySelector('#stage-phone')).scrollTop = 0; });
    await s.shot('7-glass');
  }
  // A free phone asking for Pro.
  const free = await open(t, browser, [1280, 900], {pictures: true});
  await free.click('.mode-tile[data-mode=deck]'); await free.click('.deck-chip[data-shelf=streaming]'); await free.click('.deck-tile[data-entry=obs-live]'); await free.shot('8-pro-offer');
  // The deck on a phone: the browser controller drawing the views the bridge sends, landscape and portrait, older and newer icons.
  const phone = await browser.newPage(), c = free.c, starter = createDeckStore({platform: 'darwin', installed: INSTALLED}).get('home');
  await phone.setRequestInterception(true); phone.on('request', r => { const u = new URL(r.url()); return u.origin === c.base || ['data:', 'blob:'].includes(u.protocol) ? r.continue() : r.abort(); });
  await phone.evaluateOnNewDocument(first => { try { localStorage.setItem('tap-player-name', 'Phone QA'); } catch {} window.__deckFixture = first; const Original = window.WebSocket; window.WebSocket = class extends Original { constructor(...a) { super(...a); window.__phoneSocket = this; } addEventListener(type, l, o) { if (type !== 'message') return super.addEventListener(type, l, o); return super.addEventListener(type, e => { let f; try { f = JSON.parse(e.data); } catch {} return l.call(this, f?.type === 'view' && window.__deckFixture ? new MessageEvent('message', {data: JSON.stringify({...f, view: window.__deckFixture})}) : e); }, o); } }; }, {...deckSurface(starter, 0, {states: {volume: .6}}), desktop: true});
  const link = new URL((await (await fetch(c.base + '/api/status', {headers: {Authorization: 'Bearer ' + c.app.ownerToken}})).json()).joinURL); link.hostname = '127.0.0.1';
  await phone.setViewport({width: 844, height: 390, isMobile: true, hasTouch: true, deviceScaleFactor: 2}); await phone.goto(link.href, {waitUntil: 'networkidle0'});
  await phone.waitForFunction(() => document.querySelector('#drawn') && !document.querySelector('#drawn').hidden);
  for (const [width, height] of [[844, 390], [390, 844]]) {
    await phone.setViewport({width, height, isMobile: true, hasTouch: true, deviceScaleFactor: 2});
    for (const [index, name] of [[0, 'home'], [1, 'browser'], [2, 'zoom'], [3, 'keynote']]) for (const icons of [false, true]) {
      const fixture = {...deckSurface(starter, index, {newIcons: icons, states: {volume: .6}}), desktop: true};
      await phone.evaluate(v => { window.__deckFixture = v; window.__phoneSocket.dispatchEvent(new MessageEvent('message', {data: JSON.stringify({v: 1, type: 'view', view: v})})); }, fixture);
      await pause(300); await phone.screenshot({path: path.join(out, 'phone-' + width + 'x' + height + '-' + name + (icons ? '-new-icons' : '') + '.png')});
    }
  }
});
