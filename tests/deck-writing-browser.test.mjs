// The Button deck editor while the page around it is drawn again (a save, another phone, the app in
// front), in headless Chrome against the real bridge: what is being written, asked or picked stays.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {studioBrowser, studioPage, reach} from './support/studio-browser.mjs';
import {pause, until} from './support/desktop-review-fixture.mjs';
import {ALLOWED_KEYS} from '../runtime/web/preset-model.mjs';
import {createDeckStore} from '../runtime/decks.mjs';

const APPS = [['Safari', 'com.apple.Safari'], ['Notes', 'com.apple.Notes']].map(([name, value], i) => ({id: 'a' + i, name, value, icon: null}));
async function open(t, {pro = true, helperOptions = {}} = {}) {
  const browser = await studioBrowser(t), decks = createDeckStore({platform: 'darwin', installed: new Set(['com.google.Chrome'])});
  const c = await studioPage(t, browser, 1280, 900, {helperOptions: {decks, readApps: async () => APPS, ...helperOptions}}), {page} = c;
  await page.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'reduce'}]);
  c.app.helperMessage({type: 'capabilities', os: 'macOS', gamepadEntitled: true, gamepadAvailable: true, gamepadBackend: 'CoreHID', systemAvailable: true, systemEnabled: true, supportedKeys: ALLOWED_KEYS});
  c.app.helperMessage({type: 'system-permission', enabled: true});
  const phone = async (name, isPro = pro) => {
    const p = await c.phone({name, features: ['surface-quick', 'surface-keyboard-live']});
    p.frame({type: 'status', pro: isPro}); await until(() => p.seat()?.pro === isPro, 'pro status');
    await c.api({action: 'first-minute-dismiss', playerId: p.id});
    return p;
  };
  const p = await phone('Alex’s iPhone');
  await reach(page, '.mode-tile[data-mode=deck]');
  await until(() => p.seat().controller.kind === 'deck', 'deck chosen');
  await page.waitForSelector('.deck-hit');
  const click = async selector => { await reach(page, selector); await pause(140); };
  const deck = (q = p) => decks.get(q.seat().controller.deckId), key = (id, i = 0) => deck().pages[i].keys.find(k => k.id === id);
  const saved = (check, label) => until(async () => { try { return !!check(); } catch { return false; } }, label);
  // In one step: on a slow machine the page is drawn again between finding a field and selecting its text.
  const select = selector => page.evaluate(q => { const e = document.querySelector(q); e.focus(); e.select(); }, selector);
  // A slow typist: every letter comes after the last one was saved.
  const write = async (text, delay) => { for (const letter of text) { await page.keyboard.type(letter); await pause(delay); } };
  return {c, page, p, phone, decks, deck, key, saved, click, select, write};
}

test('a name, a page name and a website keep every letter of a slow typist', {timeout: 240000}, async t => {
  const s = await open(t), {page} = s;
  await s.click('.deck-hit[data-key=mute]');
  for (const delay of [270, 290, 320]) {
    await s.select('.key-name-field input');
    await s.write('Sound off', delay);
    assert.equal(await page.$eval('.key-name-field input', e => e.value), 'Sound off', delay + ' ms between letters');
    await s.saved(() => s.key('mute').label === 'Sound off', 'the name is saved');
    await s.select('.key-name-field input'); await page.keyboard.type('Mute'); await s.saved(() => s.key('mute').label === 'Mute', 'named again');
  }
  await s.click('.key-done');
  await s.select('.page-name-field input');
  await s.write('My main page', 400);
  assert.equal(await page.$eval('.page-name-field input', e => e.value), 'My main page');
  await s.saved(() => s.deck().pages[0].name === 'My main page', 'the page name is saved');
  await page.keyboard.press('Escape');
  await s.click('.deck-hit[data-key=lock]');
  await s.click('.deck-tile[data-entry=website]');
  await page.waitForSelector('.key-url');
  await page.focus('.key-url');
  await s.write('you', 60); await pause(700); await s.write('tube.com/watch', 330);
  await s.saved(() => s.key('lock').action.target.value === 'https://youtube.com/watch', 'the website is saved: ' + s.key('lock').action.target.value);
  assert.equal(await page.$eval('.key-url', e => e.value), 'youtube.com/watch', 'the field shows what was written');
  await page.$eval('.key-url', e => e.blur());
  s.c.app.helperMessage({type: 'front-app', id: 'com.apple.Notes', name: 'Notes'}); await pause(300);
  assert.equal(await page.$eval('.key-url', e => e.value), 'https://youtube.com/watch', 'and the whole address once it is left');
});

test('text still waiting to be saved is saved when another phone is chosen', {timeout: 240000}, async t => {
  const s = await open(t), {page} = s, second = await s.phone('Sam’s phone');
  await s.click('.deck-hit[data-key=mute]');
  await s.select('.key-name-field input');
  await page.keyboard.type('Quiet');
  s.c.app.helperMessage({type: 'front-app', id: 'com.apple.Notes', name: 'Notes'});
  await pause(30);
  assert.equal(await page.$eval('.key-name-field input', e => e.value), 'Quiet', 'the redraw keeps the text');
  await s.saved(() => s.key('mute').label === 'Quiet', 'and it is saved');
  await s.select('.key-name-field input');
  await page.keyboard.type('Hush');
  await page.evaluate(id => [...document.querySelectorAll('.phone-card,[data-phone]')].find(e => e.dataset?.phone === id && e.id !== 'stage-phone')?.click(), second.id);
  await s.saved(() => s.key('mute').label === 'Hush', 'saved after the change of phone');
});

test('an app and a recorded shortcut are added to a key of several steps', {timeout: 240000}, async t => {
  const s = await open(t), {page} = s, steps = () => s.key('mute').action.steps;
  await s.click('.deck-hit[data-key=mute]');
  await s.click('.deck-chip[data-shelf=streaming]');
  await s.click('.deck-tile[data-entry=multi]');
  await s.click('.deck-chip[data-shelf=sound]');
  await s.click('.deck-tile[data-entry=volume-down]');
  await s.saved(() => steps().length === 1, 'the first step');
  await s.click('.deck-chip[data-shelf=suggested]');
  await s.click('.deck-tile[data-entry=app]');
  await s.click('.deck-app[data-app="com.apple.Notes"]');
  await s.saved(() => steps().length === 2, 'an app is the second step');
  await s.click('.deck-tile[data-entry=record]');
  await page.keyboard.down('Control'); await page.keyboard.press('KeyJ'); await page.keyboard.up('Control');
  await s.saved(() => steps().length === 3, 'a shortcut is the third');
  assert.deepEqual(steps().map(x => x.action.type), ['volume', 'open', 'hotkey']);
});

test('a dragged key takes the place it is dropped on, also one to the right and the last', {timeout: 240000}, async t => {
  const s = await open(t), order = () => s.deck().pages[0].keys.map(k => k.id), start = order();
  const drag = (from, to) => s.page.evaluate((from, to) => {
    const data = new DataTransfer(), at = id => document.querySelector('.deck-hit[data-key="' + id + '"]');
    at(from).dispatchEvent(new DragEvent('dragstart', {dataTransfer: data, bubbles: true}));
    at(to).dispatchEvent(new DragEvent('drop', {dataTransfer: data, bubbles: true, cancelable: true}));
  }, from, to);
  await drag(start[0], start[1]);
  await s.saved(() => order()[0] === start[1] && order()[1] === start[0], 'one place to the right');
  const now = order();
  await drag(now[2], now.at(-1));
  await s.saved(() => order().at(-1) === now[2], 'to the end of a full page');
  const last = order();
  await drag(last.at(-1), last[0]);
  await s.saved(() => order()[0] === last.at(-1), 'to the front');
  assert.deepEqual([...order()].sort(), [...start].sort(), 'no key is lost');
});

test('glass keys go back to dark', {timeout: 240000}, async t => {
  const s = await open(t);
  await s.click('.style-choice[data-style=glass]'); await s.saved(() => s.deck().style === 'glass', 'glass');
  await s.click('.style-choice[data-style=dark]'); await s.saved(() => s.deck().style === undefined, 'dark again');
});

test('an app that is not in the list is taken when the owner switches to it', {timeout: 240000}, async t => {
  const s = await open(t), {page} = s;
  await s.click('.deck-page[data-page=browser]');
  await s.click('.follow-change');
  await s.click('.pick-front');
  await pause(1200);
  assert.match(await page.$eval('.pick-front', e => e.textContent), /Switch to the app now/);
  s.c.app.helperMessage({type: 'front-app', id: 'com.example.tool', name: 'Tool'});
  await pause(300);
  assert.match(await page.$eval('.pick-front', e => e.textContent), /Switch to the app now/, 'the countdown goes on in the new page');
  await until(async () => { await pause(20); return JSON.stringify(s.deck().pages.find(x => x.id === 'browser').followApp).includes('com.example.tool'); }, 'the page follows it');
});

test('a question about a shared deck stays until it is answered, and never holds up the studio', {timeout: 240000}, async t => {
  const s = await open(t), {page} = s, second = await s.phone('Sam’s phone');
  await s.click('.style-choice[data-style=glass]'); await s.saved(() => s.deck().style === 'glass', 'an own deck');
  const id = s.deck().id;
  assert.equal((await s.c.api({action: 'studio-select', playerId: second.id, mode: 'deck', id})).status, 200);
  await until(() => second.seat().controller.deckId === id, 'both phones use it');
  await pause(400);
  await s.click('.deck-hit[data-key=mute]');
  await s.click('.colour-led[aria-label="Colour #ff6fae"]');
  await page.waitForSelector('.shared-edit-notice');
  s.c.app.helperMessage({type: 'front-app', id: 'com.apple.Notes', name: 'Notes'});
  await pause(300);
  assert.equal(await page.$$eval('.shared-edit-notice', es => es.length), 1, 'the page was drawn again and still asks');
  await s.click('.shared-edit-notice .btn.primary');
  await s.saved(() => s.key('mute').color === '#ff6fae', 'the change is made');
  // A question left unanswered: choosing the other phone drops it, and the studio goes on.
  await s.decks.save({...structuredClone(s.deck()), id: 'second', name: 'Second'});
  for (const q of [s.p, second]) assert.equal((await s.c.api({action: 'studio-select', playerId: q.id, mode: 'deck', id: 'second'})).status, 200);
  await until(() => s.p.seat().controller.deckId === 'second' && second.seat().controller.deckId === 'second', 'the second deck'); await pause(400);
  await s.click('.deck-hit[data-key=mute]');
  await s.click('.colour-led[aria-label="Colour #a3e635"]');
  await page.waitForSelector('.shared-edit-notice');
  await page.evaluate(id => [...document.querySelectorAll('[data-phone]')].find(e => e.dataset.phone === id && e.id !== 'stage-phone')?.click(), second.id);
  await page.waitForFunction(id => document.getElementById('stage-phone').dataset.phone === id, {}, second.id);
  await s.click('.mode-tile[data-mode=gamepad]');
  await until(() => second.seat().controller.kind !== 'deck', 'the studio still works');
  assert.notEqual(s.key('mute').color, '#22c55e', 'the unanswered change was not made');
});
