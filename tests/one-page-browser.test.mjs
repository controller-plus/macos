// The studio on one page, in headless Chrome against the real bridge: nothing is behind a switch,
// a tab, a menu or a disclosure triangle; every control is edited from the picture, by pointer
// and by keyboard; a first-time user changes a key, a stick, a finish and what games see, and
// the recording helper receives the keys. Set ONE_PAGE_QA_DIR to keep the pictures.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {studioBrowser, studioPage, clickInView, focusWhenReady} from './support/studio-browser.mjs';
import {pause, until} from './support/desktop-review-fixture.mjs';
import {mixSettings} from './support/mix-match-fixture.mjs';
import {ALLOWED_KEYS} from '../runtime/web/preset-model.mjs';
import {FINISH_SHELVES} from '../runtime/sdk/web/finish-catalogue.mjs';
import {createPresetStore} from '../runtime/presets.mjs';
import {createDeckStore} from '../runtime/decks.mjs';

const out = process.env.ONE_PAGE_QA_DIR || '';
const SIZES = [[1024, 700], [1280, 900], [1680, 1050]].filter(([w]) => !process.env.STUDIO_WIDTH || w === Number(process.env.STUDIO_WIDTH));
function recorder() { const wire = []; return {wire, startHelper:true, helper:'/fixture/record-only', spawnHelper() { const p = new EventEmitter(); p.stdin = new PassThrough(); p.stdout = new PassThrough(); p.stderr = new PassThrough(); p.exitCode = null; p.kill = () => { if (p.exitCode !== null) return; p.exitCode = 0; p.emit('exit', 0); }; p.stdin.on('finish', p.kill); p.stdin.on('data', raw => String(raw).trim().split('\n').forEach(s => wire.push(JSON.parse(s)))); return p; }}; }
const downs = wire => wire.filter(f => f.type === 'system' && f.action === 'key' && f.down).map(f => f.key);
// The rows a current phone reports: its look parts, layout, letters (with shapes), triggers, hand, sounds.
function phoneRows({shapes = true} = {}) {
  const rows = [...mixSettings(), {id:'mode', title:'Mode', value:'gamepad', options:[['gamepad', 'Gamepad'], ['wheel', 'Wheel'], ['flight', 'Flight'], ['remote', 'Motion remote']]},
    {id:'triggers', title:'Triggers', value:'inner', options:[['inner', 'Inner'], ['stacked', 'Stacked'], ['off', 'Off']]}, {id:'remote-hand', title:'Hand', value:'right', options:[['right', 'Right'], ['left', 'Left']]},
    {id:'button-sound', title:'Button sounds', value:'click', options:[['off', 'Off'], ['click', 'Click'], ['retro', 'Retro']]}, {id:'button-haptics', title:'Button haptics', value:'1', options:[['0', 'Off'], ['1', 'Light'], ['2', 'Strong']]},
    {id:'game-rumble', title:'Game rumble', value:'on', options:[['on', 'On'], ['off', 'Off']]}, {id:'game-sounds', title:'Game sounds', value:'on', options:[['on', 'On'], ['off', 'Off']]}, {id:'pixel-fx', title:'Pixel effects', value:'off', options:[['off', 'Off'], ['pixels', 'Pixels']]}];
  const letters = rows.find(r => r.id === 'labels'); letters.value = 'auto'; letters.options = [['auto', 'Follow the game'], ['standard', 'A at the bottom (Xbox style)'], ['classic', 'B at the bottom (Nintendo style)'], ...(shapes ? [['playstation', 'Shapes (PlayStation style)']] : [])];
  return rows;
}
async function open(t, browser, [w, h], {gamepad = true, shapes = true, record = null, stores = null} = {}) {
  const c = await studioPage(t, browser, w, h, record || stores ? {helperOptions:{...(record || {}), ...(stores || {})}} : {}), page = c.page;
  // The scripted pointer is faster than a person: the page moves to the editor at once instead of gliding there.
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion', value:'reduce'}]);
  const caps = (ok = gamepad) => { c.app.helperMessage({type:'capabilities', os:'macOS', gamepadEntitled:ok, gamepadAvailable:ok, gamepadBackend:'CoreHID', systemAvailable:true, systemEnabled:true, supportedKeys:ALLOWED_KEYS}); c.app.helperMessage({type:'system-permission', enabled:true}); };
  caps();
  const p = await c.phone({name:'Alex’s iPhone', features:['surface-quick', 'surface-keyboard-live']}), rows = phoneRows({shapes});
  p.frame({type:'settings', settings:rows}); p.frame({type:'status', pro:true, settingsKeys:rows.map(r => r.id)});
  await page.waitForSelector('.panel-choices .picture-choices'); await page.waitForSelector('.control-hit[data-control=b0] kbd');
  // As a person does: click a target where it is when it is in the window and not under the
  // picture (which stays put); otherwise scroll it to the middle first.
  const tap = selector => clickInView(page, selector);
  const shot = async name => { if (!out) return; await page.evaluate(() => document.fonts.ready); await pause(250); await fs.mkdir(out, {recursive:true}); await page.screenshot({path:path.join(out, w + 'x' + h + '-' + name + '.png')}); };
  const sends = id => page.$eval('.control-hit[data-control=' + id + '] kbd', k => k.dataset.sends);
  const scrollTo = y => page.evaluate(y => { const page = document.querySelector('#stage-phone .page'), s = getComputedStyle(page).overflowY !== 'visible' ? page : document.querySelector('#stage-phone'); s.scrollTop = y === 'end' ? s.scrollHeight : y === 'middle' ? (s.scrollHeight - s.clientHeight) / 2 : y; }, y);
  return {c, page, p, caps, shot, sends, scrollTo, tap, w, h};
}
// Counted clicks: the script never opens a menu, so every step is a click on something in view after scrolling.
function clicker(tap) { const counts = {}; let step = ''; return {counts, start(name) { step = name; counts[name] = 0; }, async click(selector) { await tap(selector); counts[step]++; await pause(120); }}; }

test('one page per phone: a line for every choice that says what is chosen, all of it in one window', {timeout:420000}, async t => {
  const browser = await studioBrowser(t);
  for (const size of SIZES) await t.test(size.join('x'), async t => {
    const s = await open(t, browser, size), {page} = s;
    const facts = await page.evaluate(() => {
      const stage = document.querySelector('#stage-phone'), paper = stage.querySelector('.page'), scroller = getComputedStyle(paper).overflowY !== 'visible' ? paper : stage, seen = e => e.checkVisibility();
      return {order:[...paper.children].filter(seen).map(e => e.className.split(' ').find(c => ['stage-head', 'page-what', 'bench', 'page-look', 'page-settings', 'play-offer'].includes(c))).filter(Boolean),
        tabs:[...stage.querySelectorAll('.mode-tab,[data-tab],[role=tab]:not(.shelf-chip)')].length, menus:stage.querySelectorAll('select[hidden],dialog,[popover]').length,
        lines:[...stage.querySelectorAll('.pick')].filter(seen).map(e => [e.querySelector('.pick-title').textContent, e.querySelector('.pick-now').textContent]),
        kinds:[...stage.querySelectorAll('.mode-bar [role=radio]')].map(b => b.querySelector('b').textContent), chips:[...stage.querySelectorAll('.shelf-chip')].filter(seen).map(b => b.dataset.shelf), finishes:[...stage.querySelectorAll('.finish-tile')].map(b => b.dataset.finish),
        tags:stage.querySelectorAll('.control-hit kbd').length, scrolls:scroller.scrollHeight - scroller.clientHeight, overflow:document.documentElement.scrollWidth > innerWidth};
    });
    assert.deepEqual(facts.order.filter(x => x !== 'play-offer'), ['stage-head', 'page-what', 'bench', 'page-look', 'page-settings'], 'the four modes, the picture with its panel, looks, sound and feel');
    assert.equal(facts.tabs, 0, 'no Controls / Look switch and no tabs'); assert.equal(facts.menus, 0);
    assert.deepEqual(facts.kinds, ['Controller', 'Trackpad', 'Keyboard', 'Button deck']);
    assert.deepEqual(facts.lines.map(([title]) => title), ['Profile', 'Button letters', 'Layout', 'Shape', 'Trigger position', 'Use it for these games', 'Trigger feel']);
    assert(facts.lines.every(([, now]) => now), 'each line says what is chosen: ' + JSON.stringify(facts.lines));
    assert.deepEqual(facts.finishes.slice(0, 7), ['classic', 'brick', 'graphite', 'snow', 'sand', 'slate', 'olive'], 'the free seven, in one click from the picture');
    assert.deepEqual(facts.chips, ['free', 'mix-match']); assert.equal(facts.tags, 16, 'a tag on every control');
    // From 1280 x 860 on nothing has to be scrolled to.
    if (size[0] >= 1280) assert(facts.scrolls <= 0, 'the whole page is in the window: ' + facts.scrolls);
    assert.equal(facts.overflow, false);
    // Every option of the page has its ? there, which shows when the option has the pointer or the keyboard.
    const inventory = ['mode', 'finish', 'controller-type', 'layout', 'shape', 'triggers', 'deadzone', 'trigger-feel', 'button-sound', 'button-haptics', 'game-rumble', 'game-sounds', 'effects', 'pixel-fx', 'profiles', 'save-profile', 'profile-name', 'reset-profile', 'export-profile', 'import-profile', 'give-profile'];
    const visible = ids => page.evaluate(async ids => {
      const missing = [], frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      for (const id of ids) {
        let seen = false; const keys = [...document.querySelectorAll('#stage-phone .help[data-help-id="' + id + '"]')];
        for (const key of keys) {
          const line = key.closest('.pick'); if (line && !line.open && !key.closest('summary')) { line.querySelector('summary').click(); await frame(); }
          let part = key.parentElement; while (part && !part.querySelector('summary,select,input,button:not(.help):not(:disabled),[tabindex="0"]')) part = part.parentElement;
          key.scrollIntoView({block:'center'}); part?.querySelector('summary,select,input,button:not(.help):not(:disabled),[tabindex="0"]')?.focus({preventScroll:true}); await frame();
          const r = key.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if (key.checkVisibility({visibilityProperty:true}) && r.width > 0 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && (top === key || key.contains(top))) { seen = true; break; }
        }
        if (!seen) missing.push(id + (keys.length ? ' (not reachable)' : ' (not on the page)'));
      }
      for (const line of document.querySelectorAll('.pick[open]')) line.open = false; return missing;
    }, ids);
    assert.deepEqual(await visible(inventory), []);
    await s.tap('.shelf-chip[data-shelf=mix-match]'); assert.deepEqual(await visible(['mix-match', 'look-body', 'look-effect']), []);
    if (size[0] === 1280) await s.shot('look-mix-and-match');
    await s.tap('.shelf-chip[data-shelf=free]');
    // The editor's own options: a button, then a stick, each tile in turn.
    await s.scrollTo(0); await s.tap('.control-hit[data-control=b0]'); assert.deepEqual(await visible(['sends', 'sends-pad']), []); await s.shot('editor-gamepad-button');
    await s.tap('.kind-tile[data-kind=key]'); assert.deepEqual(await visible(['record-key']), []); await s.shot('editor-key'); await page.keyboard.press('Escape');
    await s.tap('.kind-tile[data-kind=mouse]'); assert.deepEqual(await visible(['mouse-click']), []); await s.shot('editor-mouse');
    await s.tap('.kind-tile[data-kind=none]'); await page.waitForFunction(() => document.querySelector('.control-hit[data-control=b0] kbd').dataset.sends === 'nothing'); await s.shot('editor-nothing');
    await s.tap('.control-hit[data-control=b20]'); assert.deepEqual(await visible(['movement', 'sends-stick', 'deadzone', 'invert', 'stick-tap']), []);
    await s.tap('.kind-tile[data-kind=key]'); assert.deepEqual(await visible(['stick-keys']), []);
    await s.tap('.kind-tile[data-kind=mouse]'); await s.tap('.mouse-tile[data-mouse=mouse]'); await page.waitForSelector('[data-help-id=speed]'); assert.deepEqual(await visible(['stick-mouse', 'speed']), []);
    // Every option on the page carries its ? and its text.
    const uncovered = await page.evaluate(async () => { await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); return (await import('/web/studio-help.mjs')).helpCoverage().filter(x => !x.covered).map(x => x.label + ' → ' + x.id); });
    assert.deepEqual(uncovered, []);
    await s.tap('.editor-done'); await page.waitForSelector('.editor-hint');
    await s.scrollTo(0); await s.shot('page-top'); await s.scrollTo('middle'); await s.shot('page-middle'); await s.scrollTo('end'); await s.shot('page-bottom');
    await page.close();
  });
});

// The window opens at 1320 x 880, which leaves 852 for the page. A new owner has not allowed access yet,
// and a phone may not report its looks: neither makes the page longer than the window.
const PLATFORM = 'darwin', PAGES = 6;
test('the page fits the window it opens in, before access is allowed and for a phone that reports no looks', {timeout:120000}, async t => {
  const browser = await studioBrowser(t);
  for (const looks of [true, false]) await t.test(looks ? 'a phone app' : 'a phone that reports no looks', async t => {
    const c = await studioPage(t, browser, 1320, 852, {helperOptions:{decks:createDeckStore({platform:PLATFORM, installed:new Set(['com.google.Chrome', 'us.zoom.xos', 'com.apple.iWork.Keynote', 'com.microsoft.VSCode'])})}}), page = c.page;
    const capabilities = ok => { c.app.helperMessage({type:'capabilities', os:'macOS', gamepadEntitled:true, gamepadAvailable:true, gamepadBackend:'CoreHID', systemAvailable:true, systemEnabled:ok, supportedKeys:ALLOWED_KEYS}); c.app.helperMessage({type:'system-permission', enabled:ok}); };
    capabilities(false);
    const p = await c.phone({name:'Alex’s iPhone', features:['surface-quick', 'surface-keyboard-live']}), rows = phoneRows();
    if (looks) { p.frame({type:'settings', settings:rows}); p.frame({type:'status', pro:true, settingsKeys:rows.map(r => r.id)}); }
    await page.waitForSelector('.control-hit[data-control=b0] kbd'); await page.waitForFunction(() => document.querySelectorAll('.mode-fix').length === 3); await pause(400);
    const look = () => page.evaluate(() => { const g = document.querySelector('.page'), q = document.querySelector('.panel'), bar = document.querySelector('.mode-bar').getBoundingClientRect(); return {page:g.scrollHeight - g.clientHeight, panel:q.scrollHeight - q.clientHeight, more:q.classList.contains('more'), bar:Math.round(bar.height), inside:[...document.querySelectorAll('.mode-fix')].every(b => { const r = b.getBoundingClientRect(), s = b.closest('.mode-slot').getBoundingClientRect(); return r.left >= s.left && r.right <= s.right && r.top >= bar.top && r.bottom <= bar.bottom && b.scrollWidth <= b.clientWidth; }), note:document.querySelector('.card-head .settings-note')?.textContent || '', empty:[...document.querySelectorAll('.page>*')].filter(e => e.checkVisibility() && !e.innerText.trim() && !e.querySelector('canvas,input')).length}; });
    const waiting = await look(); if (out) { await fs.mkdir(out, {recursive:true}); await page.screenshot({path:path.join(out, 'before-access-' + (looks ? 'app' : 'no-looks') + '.png')}); }
    // Without the phone's own list the panel names every part of the controller, and still fits.
    assert(waiting.page <= 0 && waiting.panel <= 0, 'nothing has to be scrolled to: ' + JSON.stringify(waiting)); assert(waiting.inside, 'Allow access stands beside the name of its mode'); assert.equal(waiting.note, looks ? '' : 'Waiting for permission');
    capabilities(true); await page.waitForFunction(() => !document.querySelector('.mode-fix')); await pause(200);
    const allowed = await look(); assert(allowed.page <= 0 && allowed.panel === waiting.panel, JSON.stringify(allowed)); assert.equal(allowed.bar, waiting.bar, 'allowing access moves nothing');
    // Every mode: the picture is whole, also with the six pages a deck has on a computer with these apps, and no card is empty.
    for (const mode of ['trackpad', 'keyboard', 'deck']) {
      await page.click('.mode-tile[data-mode=' + mode + ']'); await page.waitForFunction(mode => document.querySelector('#stage-phone').dataset.mode === mode && document.querySelector('.deck-art,.surface-hero canvas'), {}, mode); await pause(300);
      const now = await look(), whole = await page.evaluate(() => { const art = document.querySelector('.deck-art,.surface-hero').getBoundingClientRect(), box = document.querySelector('.page-picture .hero').getBoundingClientRect(), line = document.querySelector('.hero-strip').getBoundingClientRect(); return art.bottom <= box.bottom - 1 && art.top >= line.bottom - 1 && art.left >= box.left && art.right <= box.right; });
      assert(whole, mode + ': the picture is whole'); assert(now.page <= 0 && now.panel <= 0 && !now.empty, mode + ' ' + JSON.stringify(now));
      if (mode === 'deck') assert.equal(await page.$$eval('.deck-page:not(.add)', l => l.length), PAGES);
    }
    await page.close();
  });
});

test('a gamepad phone reaches every mode: Allow access shows the steps, an allowed Mac locks nothing, and a phone that leaves moves nothing', {timeout:120000}, async t => {
  const browser = await studioBrowser(t), c = await studioPage(t, browser, 1320, 852), page = c.page;
  const access = (granted, enabled = false) => { c.app.helperMessage({type:'capabilities', os:'macOS', gamepadEntitled:true, gamepadAvailable:true, gamepadBackend:'CoreHID', systemAvailable:granted, systemEnabled:enabled, supportedKeys:ALLOWED_KEYS}); c.app.helperMessage({type:'system-permission', enabled, granted}); };
  access(false); const p = await c.phone({name:'Alex’s iPhone', features:['surface-quick', 'surface-keyboard-live']}), rows = phoneRows();
  p.frame({type:'settings', settings:rows}); p.frame({type:'status', pro:true, settingsKeys:rows.map(r => r.id)});
  await page.waitForFunction(() => document.querySelectorAll('.mode-fix').length === 3); assert.equal(await page.$('.permission-card'), null);
  const shot = async name => { if (out) { await fs.mkdir(out, {recursive:true}); await pause(250); await page.screenshot({path:path.join(out, name + '.png')}); } };
  const height = () => page.$eval('.page', g => g.scrollHeight - g.clientHeight);
  // Allow access: the two steps, with a way back to the page as it was.
  await page.click('.mode-fix'); await page.waitForSelector('.permission-card'); await shot('access-steps');
  assert.equal(await page.$eval('.permission-card ol', e => e.children.length), 2); assert(!/undefined/.test(await page.$eval('.permission-card', e => e.innerText)));
  await page.evaluate(() => [...document.querySelectorAll('.permission-actions button')].at(-1).click()); await page.waitForFunction(() => !document.querySelector('.permission-card')); assert(await height() <= 0);
  await page.click('.mode-fix'); await page.waitForSelector('.permission-card');
  // macOS says yes: the steps go, every mode opens, and it stays so while the phone is a gamepad.
  access(true); await page.waitForFunction(() => !document.querySelector('.permission-card') && !document.querySelector('.mode-fix')); assert(await height() <= 0);
  await page.click('.mode-tile[data-mode=trackpad]'); await page.waitForFunction(() => document.querySelector('#stage-phone').dataset.mode === 'trackpad');
  access(true, true); await page.click('.mode-tile[data-mode=gamepad]'); await page.waitForFunction(() => document.querySelector('#stage-phone').dataset.mode === 'gamepad');
  access(true); await pause(200); assert.equal(await page.$('.mode-fix'), null);
  // The phone leaves: the line over the picture says so, and the page keeps its size.
  p.ws.terminate(); await page.waitForFunction(() => /Reconnect this phone/.test(document.querySelector('.hero-hint')?.textContent || '')); await pause(200); await shot('phone-left');
  assert(await height() <= 0, 'nothing has to be scrolled to after a phone has left'); assert.equal(await page.$eval('.stage-notices', e => e.childElementCount), 0);
});

test('the control editor by pointer: gamepad button, key with modifiers, mouse, nothing, a stick, and Escape', {timeout:240000}, async t => {
  const browser = await studioBrowser(t), record = recorder(), s = await open(t, browser, [1280, 900], {record}), {page, p, sends} = s, wire = record.wire;
  const choose = async (control, kind) => { await s.tap('.control-hit[data-control=' + control + ']'); await page.waitForFunction(c => document.querySelector('.inspector-content').dataset.selected === c.slice(1), {}, control); if (kind) await s.tap('.kind-tile[data-kind=' + kind + ']'); };
  const becomes = (control, value) => page.waitForFunction((c, v) => document.querySelector('.control-hit[data-control=' + c + '] kbd')?.dataset.sends === v, {}, control, value);
  // A button: the heading names it, the four tiles show the current one, and the picture highlights it.
  await choose('b0');
  assert.equal(await page.$eval('.editor-title h3', e => e.textContent), 'A button sends');
  assert.deepEqual(await page.$$eval('.kind-tile', tiles => tiles.map(b => [b.querySelector('b').textContent, b.getAttribute('aria-checked')])), [['Gamepad button', 'true'], ['Key', 'false'], ['Mouse', 'false'], ['Nothing', 'false']]);
  assert.equal(await page.$eval('.control-hit[data-control=b0]', b => b.classList.contains('selected')), true);
  // Key: it listens at once; Space is shown as a keycap on the picture's tag.
  await s.tap('.kind-tile[data-kind=key]'); await page.waitForSelector('.key-target.listening'); assert.equal(await page.$eval('.key-target .key-prompt', e => e.textContent), 'Press any key now');
  await page.keyboard.press('Space'); await becomes('b0', 'key:Space');
  assert.equal(await page.$eval('.control-hit[data-control=b0] kbd', k => k.textContent), 'Space'); assert.equal(await page.$eval('.key-target .keycap', k => k.textContent), 'Space');
  assert.match(await page.$eval('.key-hint', e => e.textContent), /press Esc twice to use the Esc key itself/);
  // Modifiers are accepted with the key.
  await choose('b1', 'key'); await page.keyboard.down('Control'); await page.keyboard.down('Shift'); await page.waitForFunction(() => document.querySelectorAll('.key-target .keycap').length >= 2); await page.keyboard.press('KeyK'); await page.keyboard.up('Shift'); await page.keyboard.up('Control');
  await becomes('b1', 'key:ControlLeft+ShiftLeft+KeyK'); assert.equal(await page.$eval('.control-hit[data-control=b1] kbd', k => k.textContent), 'Ctrl+Shift+K');
  // A modifier pressed alone is the key.
  await choose('b4', 'key'); await page.keyboard.down('Shift'); await page.keyboard.up('Shift'); await becomes('b4', 'key:ShiftLeft');
  // Escape: with the field empty it stops listening; pressed again it is mapped.
  await choose('b8', 'key'); await page.waitForSelector('.key-target.listening'); await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.key-target.listening')); assert.equal(await sends('b8'), 'pad:8', 'the first Escape only stops listening');
  assert.match(await page.$eval('.key-hint', e => e.textContent), /Press Esc again/);
  await page.keyboard.press('Escape'); await becomes('b8', 'key:Escape');
  // Clear empties the field.
  await s.tap('.key-clear'); await becomes('b8', 'nothing'); assert.equal(await page.$eval('.kind-tile[data-kind=key]', b => b.getAttribute('aria-checked')), 'true', 'the Key tile stays open for the next key');
  // Mouse: tiles for the three buttons and the wheel.
  await choose('b2', 'mouse'); assert.deepEqual(await page.$$eval('.mouse-tile', tiles => tiles.map(b => b.textContent)), ['Left click', 'Right click', 'Middle click', 'Scroll up', 'Scroll down', 'Double click']);
  await s.tap('.mouse-tile[data-mouse="click:1"]'); await becomes('b2', 'mouse:1');
  await choose('b3', 'mouse'); await s.tap('.mouse-tile[data-mouse="wheel:down"]'); await becomes('b3', 'wheel:down');
  // Nothing.
  await choose('b5', 'none'); await becomes('b5', 'nothing');
  // Gamepad button: a drawn gamepad, no list of names; click L2 on it.
  await choose('b9', 'pad'); await page.waitForFunction(() => document.querySelectorAll('.pad-picker .pad-target').length === 16); assert.equal(await page.$$eval('.pad-picker select, .pad-picker option', n => n.length), 0, 'a drawn gamepad, not a list of names');
  await s.tap('.pad-picker .pad-target[data-pad="6"]'); await becomes('b9', 'pad:6');
  // A stick: four keys in one click, or the pointer, or a gamepad stick; its tap and double tap as before.
  await choose('b20'); assert.equal(await page.$eval('.editor-title h3', e => e.textContent), 'Left stick sends');
  await s.tap('.kind-tile[data-kind=key]'); await s.tap('.key-set[data-keys=wasd]'); await becomes('b20', 'keys'); assert.equal(await page.$eval('.control-hit[data-control=b20] kbd', k => k.textContent), 'WASD');
  await s.tap('.key-target[data-key-target="30"]'); await page.waitForSelector('.key-target[data-key-target="30"].listening'); await page.keyboard.press('KeyI');
  await page.waitForFunction(() => document.querySelector('.control-hit[data-control=b20] kbd').textContent.startsWith('I '));
  await choose('b21', 'mouse'); await s.tap('.mouse-tile[data-mouse=mouse]'); await becomes('b21', 'pointer');
  await s.tap('.tap-row[data-control=b17]'); await page.waitForFunction(() => document.querySelector('.editor-title h3').textContent === 'Right stick double tap sends'); await s.tap('.kind-tile[data-kind=key]'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.now-sends kbd')?.dataset.sends === 'key:Enter');
  await s.scrollTo(0); await s.shot('mixed-profile-tags');
  // What the picture says is what the computer receives.
  let mark = wire.length; p.input([0]); await until(() => downs(wire.slice(mark)).includes('Space'), 'A presses Space'); p.input([]);
  mark = wire.length; p.input([1]); await until(() => downs(wire.slice(mark)).join() === 'ControlLeft,ShiftLeft,KeyK', 'B presses Ctrl + Shift + K'); p.input([]);
  mark = wire.length; p.input([2]); await until(() => wire.slice(mark).some(f => f.action === 'click' && f.button === 1 && f.down), 'X right-clicks'); p.input([]);
  mark = wire.length; p.input([3]); await until(() => wire.slice(mark).some(f => f.action === 'scroll' && f.y < 0), 'Y turns the wheel down'); p.input([]);
  mark = wire.length; p.input([9]); await until(() => wire.slice(mark).some(f => f.type === 'input' && f.buttons[6] === 1), 'Start presses gamepad L2'); p.input([]);
  mark = wire.length; p.input([], [0, -1, 0, 0]); await until(() => downs(wire.slice(mark)).includes('KeyI'), 'the stick’s own key'); p.input([]); await until(() => wire.slice(mark).some(f => f.key === 'KeyI' && f.down === false), 'the stick lets go');
  mark = wire.length; p.input([5, 8]); await pause(80); assert.deepEqual(wire.slice(mark).filter(f => f.type === 'system' && ['key', 'click', 'scroll'].includes(f.action)), [], 'Nothing sends nothing'); p.input([]);
  await page.close();
});

test('the control editor by keyboard alone', {timeout:180000}, async t => {
  const browser = await studioBrowser(t), s = await open(t, browser, [1280, 900]), {page, sends} = s;
  const becomes = (control, value) => page.waitForFunction((c, v) => document.querySelector('.control-hit[data-control=' + c + '] kbd')?.dataset.sends === v, {}, control, value);
  const focused = () => page.evaluate(() => document.activeElement?.dataset.focusKey || document.activeElement?.className || '');
  // Focus lands on what is on the page now, in one step: page.focus finds the control and focuses it
  // in two, and a redraw in between (a save, a phone report) leaves it focusing a control that is gone.
  const focus = selector => focusWhenReady(page, selector);
  // Every control on the picture and every row of the legend is a button a keyboard reaches.
  assert.equal(await page.$$eval('.control-hit,.legend-row', n => n.filter(b => b.tabIndex < 0 || b.tagName !== 'BUTTON').length), 0);
  await focus('.control-hit[data-control=b0]'); await page.keyboard.press('Enter'); await page.waitForSelector('.target-kinds');
  // Tab to the tiles, arrow to Key (it listens at once), press a key.
  await focus('.kind-tile[aria-checked=true]'); await page.keyboard.press('ArrowRight'); await page.waitForSelector('.key-target.listening'); await page.keyboard.press('KeyJ'); await becomes('b0', 'key:KeyJ');
  // Back to Gamepad button with the arrows; Tab into the drawn gamepad, walk it with arrows, choose with Enter.
  await focus('.kind-tile[aria-checked=true]'); await page.keyboard.press('ArrowLeft'); await page.waitForSelector('.pad-picker .pad-target');
  await focus('.pad-picker .pad-target[data-pad="0"]'); await page.keyboard.press('ArrowUp'); const walked = await focused(); assert.match(walked, /^pad:/); assert.notEqual(walked, 'pad:0', 'the arrows move between targets');
  assert.equal(await sends('b0'), 'key:KeyJ', 'moving chooses nothing'); await page.keyboard.press('Enter'); await becomes('b0', walked);
  // The save redraws the page, and the keyboard keeps its place on the drawn gamepad.
  await page.waitForFunction(k => document.activeElement?.dataset.focusKey === k, {timeout:5000}, walked).catch(async () => assert.fail('focus left the chosen target after the save: ' + await focused()));
  // Mouse and Nothing by arrows; Escape closes the editor.
  await focus('.kind-tile[aria-checked=true]'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Escape'); await focus('.kind-tile[data-kind=key]'); await page.keyboard.press('ArrowRight'); await page.waitForSelector('.mouse-choices');
  await focus('.mouse-tile[tabindex="0"]'); await page.keyboard.press('Enter'); await becomes('b0', 'mouse:0');
  await focus('.kind-tile[aria-checked=true]'); await page.keyboard.press('ArrowRight'); await becomes('b0', 'nothing');
  await page.keyboard.press('Escape'); await page.waitForSelector('.editor-hint');
  // The picture is the door for a keyboard as well: Enter on the stick opens it.
  await focus('.control-hit[data-control=b20]'); await page.keyboard.press('Enter'); await page.waitForFunction(() => document.querySelector('.editor-title h3')?.textContent === 'Left stick sends');
  await page.close();
});

const LETTERS = '.panel-choices .pick:has(.type-tile) > summary';
test('a first-time user: A to Space, the left stick to W A S D, a finish, the button letters, and save, in few clicks', {timeout:180000}, async t => {
  const browser = await studioBrowser(t), record = recorder(), s = await open(t, browser, [1280, 900], {record}), {page, p, sends} = s, wire = record.wire, user = clicker(s.tap);
  const becomes = (control, value) => page.waitForFunction((c, v) => document.querySelector('.control-hit[data-control=' + c + '] kbd')?.dataset.sends === v, {}, control, value);
  user.start('A to the Space key'); await user.click('.control-hit[data-control=b0]'); await user.click('.kind-tile[data-kind=key]'); await page.keyboard.press('Space'); await becomes('b0', 'key:Space');
  user.start('left stick to W A S D'); await user.click('.control-hit[data-control=b20]'); await user.click('.kind-tile[data-kind=key]'); await user.click('.key-set[data-keys=wasd]'); await becomes('b20', 'keys');
  user.start('a finish'); await user.click('.finish-tile[data-finish=brick]'); await until(() => p.frames.some(f => f.type === 'settings' && f.set?.finish === 'brick'), 'the phone is asked for Brick');
  // The button's page is closed, and the line of what a game shows is opened: three clicks in all.
  user.start('button letters: PlayStation'); await user.click('.panel .editor-done'); await user.click(LETTERS); await user.click('.type-tile[data-type=playstation]'); await page.waitForFunction(() => document.querySelector('.type-tile[data-type=playstation]').getAttribute('aria-checked') === 'true'); assert.equal(s.c.app.view(p.seat()).labels, 'playstation');
  assert.equal(await sends('b0'), 'key:Space', 'the key survives'); assert.equal(await page.$$eval('.control-hit[data-control=b1] kbd .shape-icon', n => n.length), 1, 'tags show shapes');
  await s.shot('playstation-shapes');
  user.start('button letters: back to Xbox'); await user.click(LETTERS); await user.click('.type-tile[data-type=xbox]'); await page.waitForFunction(() => document.querySelector('.type-tile[data-type=xbox]').getAttribute('aria-checked') === 'true'); assert.equal(await sends('b0'), 'key:Space'); assert.equal(await sends('b20'), 'keys');
  user.start('save the profile'); const before = await page.$$eval('.cartridge', n => n.length); await user.click('.pick[data-pick=profile] > summary'); await user.click('.new-profile'); await page.waitForFunction(n => document.querySelectorAll('.cartridge').length === n + 1, {}, before);
  assert.equal(await page.$$eval('#stage-phone [role=menu]', n => n.length), 0);
  // The recording helper receives the keys.
  let mark = wire.length; p.input([0]); await until(() => downs(wire.slice(mark)).includes('Space'), 'Space reaches the helper'); p.input([]);
  mark = wire.length; p.input([], [0, -1, 0, 0]); await until(() => downs(wire.slice(mark)).includes('KeyW'), 'W reaches the helper'); p.input([]); await pause(40);
  assert.deepEqual(user.counts, {'A to the Space key':2, 'left stick to W A S D':3, 'a finish':1, 'button letters: PlayStation':3, 'button letters: back to Xbox':2, 'save the profile':2});
  console.log('first-time-user clicks ' + JSON.stringify(user.counts));
  if (out) await fs.writeFile(path.join(out, 'click-counts.json'), JSON.stringify(user.counts, null, 2) + '\n');
  await page.close();
});

test('PlayStation shapes on the picture, letters for a phone that cannot draw them, and the no-gamepad state', {timeout:240000}, async t => {
  const browser = await studioBrowser(t);
  // Pixels of the hero around the four face buttons, as a fingerprint of what is printed on them.
  const faces = page => page.evaluate(() => { const art = document.querySelector('.controller-art'), canvas = art.querySelector('canvas'), box = canvas.getBoundingClientRect(), ctx = canvas.getContext('2d'), sx = canvas.width / box.width; return ['b0', 'b1', 'b2', 'b3'].map(id => { const h = art.querySelector('[data-control=' + id + ']').getBoundingClientRect(), r = Math.round(h.width * sx * .3), x = Math.round((h.left + h.width / 2 - box.left) * sx), y = Math.round((h.top + h.height / 2 - box.top) * sx); return Array.from(ctx.getImageData(x - r, y - r, r * 2, r * 2).data).join(); }); });
  const differ = (a, b) => a.filter((x, i) => x !== b[i]).length;
  for (const shapes of [true, false]) await t.test(shapes ? 'a phone that lists shapes' : 'a phone that does not', async t => {
    const s = await open(t, browser, [1280, 900], {shapes}), {page, p} = s; await pause(300); const letters = await faces(page);
    await s.scrollTo(600); await s.tap('.type-tile[data-type=playstation]'); await page.waitForFunction(() => document.querySelector('.type-tile[data-type=playstation]').getAttribute('aria-checked') === 'true'); await s.scrollTo(0); await pause(400);
    assert.equal(s.c.app.view(p.seat()).labels, shapes ? 'playstation' : 'standard');
    // The tags show shapes either way; the buttons on the picture follow what the phone can draw.
    assert.equal(await page.$$eval('.control-hit kbd .shape-icon', n => n.length), 4); assert.equal(await page.$$eval('.control-hit kbd', n => n.filter(k => /[×○□△]/.test(k.textContent)).length), 0, 'shapes are drawn, not typed');
    assert.equal(differ(await faces(page), letters), shapes ? 4 : 0, shapes ? 'all four buttons changed' : 'the picture keeps the phone’s letters');
    assert.equal(await page.$eval('.editor-hint', e => !!e), true);
    await s.tap('.control-hit[data-control=b0]'); await page.waitForSelector('.editor-title'); assert.equal(await page.$eval('.editor-title h3', e => e.textContent), 'Cross button sends');
    if (shapes) await s.shot('playstation-editor');
    // The panel the owner flagged on 11 November ("Y button, Now sends △" over a small Sends
    // dropdown in an almost empty box) is gone: the Triangle button's editor names it in words,
    // shows the shape drawn, and offers four large tiles and a drawn gamepad. Nothing is a dropdown.
    await s.tap('.control-hit[data-control=b3]'); await page.waitForFunction(() => document.querySelector('.editor-title h3')?.textContent === 'Triangle button sends' && document.querySelectorAll('.pad-picker .pad-target').length === 16);
    const editor = await page.evaluate(() => { const e = document.querySelector('.page-editor'); return {selects:e.querySelectorAll('select,option').length, typed:/[×○□△✕◯]/u.test(e.textContent), drawn:!!e.querySelector('.now-sends kbd .shape-icon'), targets:e.querySelectorAll('.pad-picker .pad-target').length, tiles:[...e.querySelectorAll('.kind-tile')].map(b => Math.round(b.getBoundingClientRect().height))}; });
    assert.deepEqual({selects:editor.selects, typed:editor.typed, drawn:editor.drawn, targets:editor.targets}, {selects:0, typed:false, drawn:true, targets:16});
    assert(editor.tiles.length === 4 && editor.tiles.every(h => h >= 44), 'four large tiles: ' + editor.tiles);
    if (shapes) await s.shot('playstation-triangle-editor');
    // Letters chosen in the phone's own menu are what it shows: the line says so, and a choice here
    // makes the phone follow the computer again.
    await s.tap('.panel .editor-done'); const rows = phoneRows({shapes}); rows.find(r => r.id === 'labels').value = 'classic'; p.frame({type:'settings', settings:rows});
    const line = () => page.$eval('.panel-choices .pick:has(.type-tile) .pick-now', e => e.textContent.trim());
    await page.waitForFunction(() => document.querySelector('.type-tile[data-type=nintendo]').getAttribute('aria-checked') === 'true'); assert.match(await line(), /Nintendo/);
    const mark = p.frames.length; await s.tap('.type-tile[data-type=playstation]');
    await until(() => p.frames.slice(mark).some(f => f.type === 'settings' && f.set?.labels === 'auto'), 'the phone is asked to follow again');
    await page.close();
  });
  await t.test('no gamepad on this computer', async t => {
    const s = await open(t, browser, [1280, 900], {gamepad:false}), {page, p} = s;
    // A phone nobody chose for starts with keys; Gamepad cannot be chosen here and says why.
    await page.waitForFunction(() => document.querySelector('.cartridge.in .cartridge-load')?.dataset.profile === 'arrows');
    assert.deepEqual(await page.$eval('[data-input=pad]', b => [b.disabled, b.title]), [true, 'This copy of Controller+ cannot create a gamepad on this Mac, so gamepad buttons do nothing. Keys and the mouse work.']);
    // A phone that comes with a gamepad profile keeps it, and the page explains what is wrong.
    await s.c.api({action:'studio-select', playerId:p.id, mode:'gamepad', id:'gamepad'}); await page.waitForFunction(() => document.querySelector('.cartridge.in .cartridge-load')?.dataset.profile === 'gamepad');
    await page.waitForSelector('.stage-notices .input-problem'); assert.match(await page.$eval('.stage-notices .input-problem b', e => e.textContent), /cannot create a gamepad on this Mac.*keys and the mouse work/);
    assert.equal(await page.$$eval('.control-hit kbd.tag-pad:not(.unavailable)', n => n.length), 0, 'every gamepad tag is shown as off'); assert.equal(await page.$$eval('.control-hit kbd.tag-pad.unavailable', n => n.length), 16);
    await s.tap('.control-hit[data-control=b0]'); await page.waitForSelector('.pad-picker.unavailable'); assert.equal(await page.$$eval('.pad-picker .pad-target:not(:disabled)', n => n.length), 0);
    await s.shot('no-gamepad');
    // Key and mouse targets work.
    await s.tap('.kind-tile[data-kind=key]'); await page.keyboard.press('KeyZ'); await page.waitForFunction(() => document.querySelector('.control-hit[data-control=b0] kbd')?.dataset.sends === 'key:KeyZ');
    const mark = s.c.events.length; p.input([0]); await until(() => s.c.events.slice(mark).some(e => e.action === 'key' && e.key === 'KeyZ' && e.down), 'the key works without a gamepad'); p.input([]);
    // The existing way out: one button to keys.
    await s.scrollTo(0); await s.tap('.stage-notices .input-problem button'); await page.waitForFunction(() => document.querySelector('.cartridge.in .cartridge-load')?.dataset.profile === 'arrows');
    assert.equal(await page.$$eval('.stage-notices .input-problem', n => n.length), 0);
    await page.close();
  });
});

test('one edit queue: edits made while a save is still being written are applied in order and none is lost', {timeout:180000}, async t => {
  // The first of three saves is held in the store; the next two come from two different editors.
  let delay = false, started = false, unblock;
  const presets = createPresetStore({write:async () => { if (delay) { delay = false; started = true; await new Promise(r => unblock = r); } }});
  const browser = await studioBrowser(t), s = await open(t, browser, [1280, 900], {stores:{presets}}), {page, p, sends} = s;
  const becomes = (control, value) => page.waitForFunction((c, v) => document.querySelector('.control-hit[data-control=' + c + '] kbd')?.dataset.sends === v, {}, control, value);
  await s.tap('.control-hit[data-control=b0]'); await s.tap('.kind-tile[data-kind=key]'); await page.keyboard.press('KeyJ'); await becomes('b0', 'key:KeyJ');
  delay = true;
  await s.tap('.control-hit[data-control=b1]'); await s.tap('.kind-tile[data-kind=key]'); await page.keyboard.press('KeyK');
  await until(() => started, 'the first save is being written');
  assert.equal(await sends('b1'), 'pad:1', 'nothing is shown as saved before it is');
  await s.tap('.control-hit[data-control=b2]'); await s.tap('.kind-tile[data-kind=mouse]'); await s.tap('.mouse-tile[data-mouse="click:1"]');
  await s.tap('.panel .editor-done'); await s.tap('.type-tile[data-type=playstation]');
  await pause(150); unblock();
  await becomes('b1', 'key:KeyK'); await becomes('b2', 'mouse:1'); await page.waitForFunction(() => document.querySelector('.type-tile[data-type=playstation]')?.getAttribute('aria-checked') === 'true');
  assert.equal(await sends('b0'), 'key:KeyJ');
  const saved = presets.get(p.seat().profile.presetId);
  assert.deepEqual([saved.buttons[0], saved.buttons[1], saved.buttons[2], saved.type], [{type:'key', code:'KeyJ'}, {type:'key', code:'KeyK'}, {type:'mouse', button:1}, 'playstation']);
  assert.equal(presets.snapshot().presets.length, 5, 'one profile was made, not one per edit');
  await page.close();
});

// A stick's Keys listen at once, like a button's Key: the four arrow keys pressed in a row are the
// stick's Up, Down, Left and Right. (Before 1.13.1 nothing listened, so those arrows moved between
// the tiles and the stick stayed a gamepad stick: "I mapped L stick to arrow keys - but they don't work".)
test('a stick’s Keys: four keys pressed in a row, and the stick presses them', {timeout:240000}, async t => {
  const browser = await studioBrowser(t), record = recorder(), s = await open(t, browser, [1280, 900], {record}), {page, p, sends} = s, wire = record.wire;
  const becomes = (control, value) => page.waitForFunction((c, v) => document.querySelector('.control-hit[data-control=' + c + '] kbd')?.dataset.sends === v, {}, control, value);
  const hint = () => page.$eval('.stick-keys ~ .key-hint, .target-body .key-hint', e => e.textContent);
  // A profile already made his way: Y sends the Up arrow.
  await s.tap('.control-hit[data-control=b3]'); await s.tap('.kind-tile[data-kind=key]'); await page.keyboard.press('ArrowUp'); await becomes('b3', 'key:ArrowUp');
  // The left stick: Keys, and Up listens at once.
  await s.tap('.control-hit[data-control=b20]'); await s.tap('.kind-tile[data-kind=key]');
  await page.waitForSelector('.key-target[data-key-target="30"].listening');
  assert.equal(await hint(), 'Press the key for Up. Then Down, Left and Right. Esc stops listening.');
  // The arrows go to the stick, not to the tiles.
  await page.keyboard.press('ArrowUp'); await page.waitForSelector('.key-target[data-key-target="31"].listening');
  assert.equal(await hint(), 'Press the key for Down. Then Left and Right. Esc stops listening.');
  await page.keyboard.press('ArrowDown'); await page.waitForSelector('.key-target[data-key-target="32"].listening');
  await page.keyboard.press('ArrowLeft'); await page.waitForSelector('.key-target[data-key-target="33"].listening');
  await page.keyboard.press('ArrowRight'); await page.waitForFunction(() => !document.querySelector('.key-target.listening'));
  assert.equal(await page.$eval('.kind-tile[aria-checked=true]', b => b.dataset.kind), 'key', 'the Keys tile stays chosen');
  // The tag says keys from the first key on; the Arrow keys set lights once the fourth key is saved.
  await becomes('b20', 'keys'); await page.waitForFunction(() => document.querySelector('.key-set[data-keys=arrows]')?.getAttribute('aria-pressed') === 'true');
  // The phone's stick presses them; Y still presses Up.
  let mark = wire.length; p.input([], [0, -1, 0, 0]); await until(() => downs(wire.slice(mark)).includes('ArrowUp'), 'stick up presses Up'); p.input([]);
  mark = wire.length; p.input([], [-1, 0, 0, 0]); await until(() => downs(wire.slice(mark)).includes('ArrowLeft'), 'stick left presses Left'); p.input([]);
  mark = wire.length; p.input([3]); await until(() => downs(wire.slice(mark)).includes('ArrowUp'), 'Y still presses Up'); p.input([]);
  // Clicking the field that listens keeps it listening; a set chosen after Keys stops listening.
  await s.tap('.kind-tile[data-kind=pad]'); await page.waitForSelector('.pad-picker'); await s.tap('.kind-tile[data-kind=key]');
  assert.equal(await page.$$eval('.key-target.listening', n => n.length), 0, 'a full set does not listen again by itself');
  await s.tap('.key-target[data-key-target="32"]'); await page.waitForSelector('.key-target[data-key-target="32"].listening'); await page.keyboard.press('KeyA');
  await page.waitForFunction(() => !document.querySelector('.key-target.listening'));
  await s.tap('.key-set[data-keys=wasd]'); await page.waitForFunction(() => document.querySelector('.key-set[data-keys=wasd]')?.getAttribute('aria-pressed') === 'true');
  await page.keyboard.press('KeyX'); await pause(300);
  assert.equal(await page.$eval('.key-set[data-keys=wasd]', b => b.getAttribute('aria-pressed')), 'true', 'a key pressed after a set changes nothing');
  await page.close();
});
