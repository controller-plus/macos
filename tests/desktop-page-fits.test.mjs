import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {studioBrowser, studioPage} from './support/studio-browser.mjs';
import {pause} from './support/desktop-review-fixture.mjs';
import {mixSettings} from './support/mix-match-fixture.mjs';
import {misplacedWords, untranslatedWords} from './support/page-words.mjs';
import {openLanguagePreference} from '../runtime/ui-language.mjs';
import {ALLOWED_KEYS} from '../runtime/web/preset-model.mjs';

// What a person sees at a glance: the pairing code fills the page while no phone is connected, look
// cards never lie on each other, words stay in their boxes and in one language, and the Mac window's
// three buttons have the corner to themselves. The Mac app shows this page in Safari's engine: look at
// it there too after a change of the page.
const WINDOW = [1320, 852]; // the page of the window the Mac app opens
const TONGUES = ['de', 'tr', 'pt-BR', 'el', 'ta', 'ar']; // long words, tall letters, right to left
const read = file => fs.readFile(new URL('../runtime/' + file, import.meta.url));

async function open(t, browser, [width, height], {language = 'en', asset} = {}) {
  const languagePreference = await openLanguagePreference(null, {system: language});
  const c = await studioPage(t, browser, width, height, {helperOptions: {languagePreference, ...(asset ? {asset} : {})}});
  await c.page.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'reduce'}]);
  c.app.helperMessage({type: 'capabilities', os: 'macOS', gamepadEntitled: true, gamepadAvailable: true, gamepadBackend: 'CoreHID', systemAvailable: true, systemEnabled: true, supportedKeys: ALLOWED_KEYS});
  c.app.helperMessage({type: 'system-permission', enabled: true});
  await c.page.waitForFunction(() => document.querySelector('#qr').naturalWidth > 0);
  return c;
}
async function join(c, name = 'Alex') {
  const on = [['on', 'On'], ['off', 'Off']], p = await c.phone({name, platform: 'ios', version: '2.1.1', remember: 'page-fits-' + name.toLowerCase(), pairingUpdates: 1, features: ['surface-quick', 'surface-keyboard-live']});
  const rows = [...mixSettings(), {id: 'mode', title: 'Mode', value: 'gamepad', options: [['gamepad', 'Gamepad'], ['wheel', 'Wheel'], ['flight', 'Flight'], ['remote', 'Motion remote']]},
    {id: 'button-sound', title: 'Button sound', value: 'click', options: [['off', 'Off'], ['click', 'Click'], ['retro', 'Retro']]}, {id: 'button-haptics', title: 'Button haptics', value: '1', options: [['0', 'Off'], ['1', 'Light'], ['2', 'Strong']]},
    {id: 'game-rumble', title: 'Game rumble', value: 'on', options: on}, {id: 'game-sounds', title: 'Game sounds', value: 'on', options: on}];
  p.frame({type: 'settings', settings: rows}); p.frame({type: 'status', pro: true, settingsKeys: rows.map(r => r.id)});
  await c.page.waitForSelector('.look-row .finish-tile'); await c.page.waitForSelector('.control-hit[data-control=b0] kbd'); await pause(200);
  return p;
}
const press = (page, selector) => page.$eval(selector, e => e.click());
// The page as a person goes through it. Each step leaves it ready for the next.
const STATES = [
  ['controller', page => press(page, '.mode-tile[data-mode=gamepad]')],
  ['mixer', page => press(page, '.shelf-chip[data-shelf=mix-match]')],
  ['a button', async page => { await press(page, '.shelf-chip[data-shelf=free]'); await press(page, '.control-hit[data-control=b0]'); }],
  ['its key', page => press(page, '.kind-tile[data-kind=key]')],
  ['a stick', async page => { await page.keyboard.press('Escape'); await press(page, '.control-hit[data-control=b20]'); }],
  ['trackpad', page => press(page, '.mode-tile[data-mode=trackpad]')],
  ['keyboard', page => press(page, '.mode-tile[data-mode=keyboard]')],
  ['button deck', page => press(page, '.mode-tile[data-mode=deck]')],
  ['settings', page => press(page, '#settings-open')],
];
async function visit(page, look) {
  const found = [];
  for (const [name, go] of STATES) {
    await go(page); const mode = {trackpad: 'trackpad', keyboard: 'keyboard', 'button deck': 'deck'}[name];
    if (mode) await page.waitForFunction(m => document.querySelector('#stage-phone').dataset.mode === m, {}, mode);
    await pause(350); for (const line of await look()) found.push(name + ': ' + line);
  }
  await press(page, '#settings-close'); return found;
}

test('the page shows the right thing at a size that fits', {timeout: 240000}, async t => {
  const browser = await studioBrowser(t);

  await t.test('without a phone here the code to scan is the page, also when phones are remembered', async t => {
    for (const size of [[900, 612], WINDOW, [1680, 1050]]) {
      const c = await open(t, browser, size), {page} = c;
      const front = () => page.evaluate(() => {
        const box = s => { const e = document.querySelector(s); return e.checkVisibility() ? e.getBoundingClientRect().toJSON() : null; }, q = box('#qr');
        return {pairing: document.body.classList.contains('nobody-here') && document.body.classList.contains('first-open'), title: document.querySelector('#add-title').textContent, code: q && Math.round(q.width),
          whole: !!q && q.left >= 0 && q.top >= 0 && q.right <= innerWidth && q.bottom <= innerHeight, scrolls: document.documentElement.scrollWidth > innerWidth};
      });
      const large = Math.min(200, size[1] * .3), check = (now, when) => {
        assert.deepEqual([now.pairing, now.title, now.whole, now.scrolls], [true, 'Connect your phone', true, false], when + ' ' + size + ': ' + JSON.stringify(now));
        assert(now.code >= Math.max(large, size[1] * .3), when + ' ' + size + ': the code is large: ' + now.code);
      };
      check(await front(), 'the first start');
      const p = await join(c); assert.equal((await front()).pairing, false, 'a phone that is here has the page');
      // It leaves. A moment later (a short break keeps its page) the code is back, large, and the phone stays in the list.
      p.ws.terminate(); await page.waitForSelector('.phone-card.absent'); await page.evaluate(() => { const now = Date.now; Date.now = () => now.call(Date) + 60000; });
      await page.waitForFunction(() => document.body.classList.contains('nobody-here') && document.body.classList.contains('first-open'), {timeout: 12000});
      check(await front(), 'the phone left');
      await page.reload({waitUntil: 'domcontentloaded'}); await page.waitForFunction(() => document.querySelector('#qr').naturalWidth > 0 && document.querySelector('.phone-card.absent'));
      check(await front(), 'a new start with a remembered phone');
      await page.close();
    }
  });

  await t.test('look cards lie beside each other, and the Mac window’s buttons have room', async t => {
    for (const size of [[900, 612], WINDOW, [1680, 1050]]) {
      const c = await open(t, browser, size), {page} = c; await join(c);
      await page.evaluate(() => document.documentElement.classList.add('mac-window'));
      const facts = await page.evaluate(() => {
        const covers = list => { const boxes = list.filter(e => e.checkVisibility()).map(e => e.getBoundingClientRect()); let n = 0; for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (Math.min(boxes[i].right, boxes[j].right) - Math.max(boxes[i].left, boxes[j].left) > 1 && Math.min(boxes[i].bottom, boxes[j].bottom) - Math.max(boxes[i].top, boxes[j].top) > 1) n++; return [boxes.length, n]; };
        const row = document.querySelector('.finish-tile').parentElement;
        return {looks: covers([...document.querySelectorAll('.finish-tile')]), narrow: [...document.querySelectorAll('.finish-tile')].filter(e => e.getBoundingClientRect().width < 60).length, columns: getComputedStyle(row).gridTemplateColumns, name: document.querySelector('.brand').getBoundingClientRect().top,
          pressable: [...document.querySelectorAll('button,a,input,select,summary')].filter(e => e.checkVisibility() && !e.closest('dialog')).filter(e => { const b = e.getBoundingClientRect(); return b.width && b.top < 30 && b.bottom > 0; }).map(e => e.id || e.className)};
      });
      assert(facts.looks[0] >= 7, 'the looks are there: ' + facts.looks[0]); assert.equal(facts.looks[1], 0, size + ': cards on each other'); assert.equal(facts.narrow, 0);
      // Safari's engine made the first columns of a fixed list 0 px wide in a row that flows sideways.
      assert.equal(facts.columns.split(' ').some(w => w === '0px'), false, facts.columns);
      assert(facts.name >= 30, size + ': the name stands under the window buttons: ' + facts.name); assert.deepEqual(facts.pressable, [], size + ': nothing to press under the window’s own strip');
      await press(page, '.shelf-chip[data-shelf=mix-match]'); await page.waitForSelector('.mix-tile'); await pause(200);
      const tiles = await page.evaluate(() => [...document.querySelectorAll('.mix-tile')].map(e => { const b = e.getBoundingClientRect(), s = e.querySelector('span').getBoundingClientRect(); return {part: e.closest('[data-part]').dataset.part, b: b.toJSON(), said: s.left >= b.left - 1 && s.right <= b.right + 1 && s.bottom <= b.bottom + 1 && s.width > 0}; }));
      assert(tiles.length > 20); assert(tiles.every(x => x.said), 'each name is whole and in its card');
      for (let i = 0; i < tiles.length; i++) for (let j = i + 1; j < tiles.length; j++) if (tiles[i].part === tiles[j].part) { const a = tiles[i].b, b = tiles[j].b; assert(Math.min(a.right, b.right) - Math.max(a.left, b.left) <= 1 || Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) <= 1, size + ': two parts on each other'); }
      await page.close();
    }
  });

  await t.test('words stay in their boxes in languages with long words', async t => {
    for (const language of TONGUES) {
      const c = await open(t, browser, WINDOW, {language}), {page} = c; assert.deepEqual(await page.evaluate(misplacedWords), [], language + ', the first start');
      await join(c); assert.deepEqual(await visit(page, () => page.evaluate(misplacedWords)), [], language); await page.close();
    }
  });

  await t.test('a label keeps its words whole, and only a word wider than its box is split', async t => {
    const c = await open(t, browser, WINDOW, {language: 'de'}), {page} = c; await join(c); await page.waitForSelector('.feel-triggers .feel-choice'); await pause(300);
    const look = () => page.evaluate(() => {
      const box = s => document.querySelector(s).getBoundingClientRect(), first = document.querySelector('.feel-triggers .feel-choice'), words = document.createRange(); words.selectNodeContents(first);
      return {split: [...document.querySelectorAll('.long-word')].map(e => e.textContent), hyphens: getComputedStyle(first).hyphens, free: box('.feel-triggers').width - box('.feel-triggers .feel-choices').width,
        inside: [...words.getClientRects()].every(r => r.left >= first.getBoundingClientRect().left && r.right <= first.getBoundingClientRect().right)};
    });
    const now = await look(); assert.deepEqual([now.split, now.hyphens, now.inside], [[], 'manual', true]); assert(now.free < 32, 'the three choices fill their card: ' + now.free);
    await page.evaluate(() => document.querySelector('.feel-triggers .feel-choice').append(' Gleichmäßigkeitsreaktion')); await pause(120);
    const long = await look(); assert.equal(long.split.length, 1); assert(long.inside, 'the long word stays in its box');
    // Chrome on Linux has no hyphenation dictionary: the word is then split without a hyphen.
    await page.addStyleTag({content: '.studio-body .long-word{-webkit-hyphens:manual!important;hyphens:manual!important}'}); await pause(120);
    const bare = await look(); assert.equal(bare.split.length, 1); assert(bare.inside, 'without a hyphen it stays in its box too'); await page.close();
  });

  await t.test('every word of the page goes through the translation', async t => {
    // A catalog that marks each message: whatever stands outside the marks never met the catalog.
    const real = JSON.parse(await read('web/locales/tr.json')), marked = JSON.stringify({...real, messages: Object.fromEntries(Object.keys(real.messages).map(k => [k, '⟦' + k + '⟧']))});
    const c = await open(t, browser, WINDOW, {language: 'tr', asset: async key => key === 'web/locales/tr.json' ? Buffer.from(marked) : read(key)}), {page} = c;
    const looks = await page.evaluate(async () => {
      const {FINISHES, finishName} = await import('/sdk/web/finish-catalogue.mjs'), {partName} = await import('/sdk/web/look-mix.mjs'), {supportedKeys, keyLabel} = await import('/web/preset-model.mjs');
      return [...FINISHES.map(finishName), ...['sheen', 'crystal', 'afterglow', 'neon', 'indigo'].map(e => partName('effect', e)), ...supportedKeys({}).map(k => keyLabel(k))];
    });
    // Names stay as they are in every language: the phone, its saved looks, the looks and keys, languages, apps.
    const pieces = words => words.split(/[^\p{L}\p{N}+]+/u).filter(w => /[A-Za-z]{2,}/.test(w)), known = new Set([...looks, 'Alex', 'Lemon dusk', 'Cherry ice', 'Controller+', 'PRO', 'Xbox', 'Türkçe', 'Cmd', 'Win', 'Super', 'ms', 'Finder', 'Safari', 'Music', 'Steam'].flatMap(pieces));
    const strange = async () => (await page.evaluate(untranslatedWords, '.keyboard-language,.language-row,#app-language,.code,#room-code,.contact-mail')).filter(w => pieces(w).some(p => !known.has(p)));
    const found = [...(await strange()).map(w => 'the first start: ' + w)]; await join(c); found.push(...await visit(page, strange));
    assert.deepEqual([...new Set(found.map(f => f.replace(/^[^:]*: /, '')))], [], found.length + ' words'); await page.close();
  });
});
