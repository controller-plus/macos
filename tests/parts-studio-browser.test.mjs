// Build your own controller in the studio, in headless Chrome against the real bridge: picture
// tiles for the left side, the right side and the keys on top; the big picture shows a choice at
// once; the profile saves it and the phone is told; every button of the built controller is a
// row of the one table, its extra buttons included, and each can be renamed and coloured.
// Set PARTS_QA_DIR to keep the pictures.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {studioBrowser, studioPage, reach, openLine} from './support/studio-browser.mjs';
import {pause, until} from './support/desktop-review-fixture.mjs';
import {mixSettings} from './support/mix-match-fixture.mjs';
import {ALLOWED_KEYS, BUILT_INS} from '../runtime/web/preset-model.mjs';
import {partRows, FIRST_IDS, SHOULDER_IDS} from '../runtime/sdk/web/gamepad-parts.mjs';

const out = process.env.PARTS_QA_DIR || '';
function recorder() { const wire = []; return {wire, startHelper:true, helper:'/fixture/record-only', spawnHelper() { const p = new EventEmitter(); p.stdin = new PassThrough(); p.stdout = new PassThrough(); p.stderr = new PassThrough(); p.exitCode = null; p.kill = () => { if (p.exitCode !== null) return; p.exitCode = 0; p.emit('exit', 0); }; p.stdin.on('finish', p.kill); p.stdin.on('data', raw => String(raw).trim().split('\n').forEach(s => wire.push(JSON.parse(s)))); return p; }}; }
// A current phone: its finish, letters, a Layout that follows the game, and the three part rows.
function phoneRows(parts = {left:'stick-dpad', right:'stick-buttons', shoulders:'lr-triggers'}) {
  const rows = mixSettings().filter(r => r.id !== 'layout');
  return [...rows, {id:'layout', title:'Layout', value:'auto', options:[['auto', 'Follow game'], ['full', 'Two sticks'], ['classic', 'D-pad'], ['stick', 'One stick'], ['two', 'Two buttons']]},
    ...partRows(parts).map(({help, ...row}) => row),
    {id:'triggers', title:'Triggers', value:'inner', options:[['inner', 'Inner'], ['stacked', 'Stacked']]}];
}

test('build your own controller from the page', {timeout:300000}, async t => {
  const browser = await studioBrowser(t), rec = recorder();
  const c = await studioPage(t, browser, 1280, 900, {helperOptions:rec}), page = c.page;
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion', value:'reduce'}]);
  c.app.helperMessage({type:'capabilities', os:'macOS', gamepadEntitled:true, gamepadAvailable:true, gamepadBackend:'CoreHID', systemAvailable:true, systemEnabled:true, supportedKeys:ALLOWED_KEYS});
  c.app.helperMessage({type:'system-permission', enabled:true});
  const p = await c.phone({name:'Alex’s iPhone'}), rows = phoneRows();
  p.frame({type:'settings', settings:rows}); p.frame({type:'status', pro:true, settingsKeys:rows.map(r => r.id)});
  // A ready-made layout first: Build your own starts from it and brings the five parts.
  await reach(page, '[data-choice=layout] .build-own');
  await page.waitForSelector('.panel-choices [data-choice=part-right] .picture-choice');
  const tap = selector => reach(page, selector);
  const shot = async name => { if (!out) return; await page.evaluate(() => document.fonts.ready); await pause(300); await fs.mkdir(out, {recursive:true}); await page.screenshot({path:path.join(out, 'studio-' + name + '.png')}); };
  const profile = async () => { const status = await (await fetch(c.base + '/api/status', {headers:{Authorization:'Bearer ' + c.app.ownerToken}})).json(); const id = status.room.players[0].effectivePresetId; return status.presets.presets.find(x => x.id === id); };
  const chosen = choice => page.$$eval(`[data-choice=${choice}] [role=radio]`, tiles => tiles.filter(b => b.getAttribute('aria-checked') === 'true').map(b => b.dataset.value));

  await t.test('picture tiles for each side’s first part, the one under it and the keys on top, starting from what the phone shows', async () => {
    const PICKERS = ['part-left', 'part-left-2', 'part-right', 'part-right-2', 'part-shoulders'];
    const facts = await page.evaluate(ids => Object.fromEntries(ids.map(id => {
      const group = document.querySelector(`[data-choice=${id}]`), field = group.closest('.inspector-field');
      return [id, {title:field.querySelector('.pick-title').textContent, help:field.dataset.helpOption, values:[...group.querySelectorAll('[role=radio]')].map(b => b.dataset.value), names:[...group.querySelectorAll('[role=radio]')].map(b => b.textContent)}];
    })), PICKERS);
    assert.deepEqual(facts['part-left'].values, FIRST_IDS); assert.deepEqual(facts['part-right'].values, FIRST_IDS); assert.deepEqual(facts['part-shoulders'].values, SHOULDER_IDS);
    assert.deepEqual(PICKERS.map(id => facts[id].title), ['Left side', 'Left side, second part', 'Right side', 'Right side, second part', 'Shoulders']);
    assert.deepEqual(facts['part-left'].names, ['D-pad', 'Stick', 'Two buttons', 'Four buttons', 'Six buttons', 'Nine buttons', 'Nothing']);
    // Under a stick: a D-pad. Under four buttons: a stick or a D-pad.
    assert.deepEqual([facts['part-left-2'].names, facts['part-right-2'].names], [['Nothing', 'D-pad'], ['Nothing', 'Stick', 'D-pad']]);
    for (const id of PICKERS) assert.equal(facts[id].help, id, 'every picker has its ?');
    // The phone follows the game and the computer asks for every control: the two-stick layout,
    // which is a stick over a D-pad and four buttons over a stick.
    assert.deepEqual(await Promise.all(PICKERS.map(chosen)), [['stick'], ['dpad'], ['buttons-4'], ['stick'], ['lr-triggers']]);
    // Every tile is a painted picture of that part (not an empty box): the tiles are drawn lazily.
    // Each picture also has a glow canvas behind it (body-glow); only the pictures are counted.
    for (const id of PICKERS) { await openLine(page, `[data-choice=${id}] .picture-choice`); await page.waitForFunction(id => [...document.querySelectorAll(`[data-choice=${id}] .choice-art`)].every(e => e.querySelector('canvas:not(.preview-glow)')), {}, id); }
    await until(async () => (await page.$$eval('[data-choice^=part-] .choice-art canvas:not(.preview-glow)', list => list.length)) === 22, 'every tile is painted');
    for (const id of ['part-right', 'part-right-2']) {
      const ink = await page.$$eval(`[data-choice=${id}] .choice-art canvas:not(.preview-glow)`, list => list.map(cv => { const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let n = 0; for (let k = 3; k < d.length; k += 4) if (d[k] > 0) n++; return n / (d.length / 4); }));
      assert(ink.every(share => share > .2), id + ': each tile shows the pad: ' + ink.map(v => v.toFixed(2)));
    }
    await shot('pickers');
  });

  await t.test('choosing a part shows it on the big picture at once, saves it in the profile and tells the phone', async () => {
    const tagsBefore = await page.$$eval('.control-hit', list => list.length);
    // Six buttons where the four were: the stick under them stays.
    await tap('[data-choice=part-right] [data-value=buttons-6]');
    await until(async () => (await profile())?.parts?.right === 'buttons-6-over-stick', 'the profile has the six over the stick');
    assert.deepEqual((await profile()).parts, {left:'stick-dpad', right:'buttons-6-over-stick', shoulders:'lr-triggers'}, 'changing the right side keeps the left and the keys on top');
    await until(async () => (await chosen('part-right'))[0] === 'buttons-6');
    assert.deepEqual(await chosen('part-right-2'), ['stick']);
    await until(() => p.frames.some(f => f.type === 'view' && f.view.parts?.right === 'buttons-6-over-stick'), 'the phone is asked for the parts');
    // Both sticks are on the picture, each with its click, and the six's own names.
    let names = await page.$$eval('.control-hit', list => list.map(b => b.getAttribute('aria-label').split(' · ')[0]));
    for (const name of ['C button', 'Z button', 'Left stick', 'Right stick']) assert(names.some(n => n.startsWith(name)), name + ' has a tag: ' + names.join(', '));
    await shot('six-over-stick');
    // Nothing under the six: six buttons alone.
    await tap('[data-choice=part-right-2] [data-value=none]');
    await until(async () => (await profile())?.parts?.right === 'buttons-6', 'the profile has the six alone');
    await until(() => p.frames.some(f => f.type === 'view' && f.view.parts?.right === 'buttons-6'), 'the phone is asked for the parts');
    // The six's A B X Y are the four face buttons; C takes R3 (the last free gamepad button, the body has
    // L, R, L2, R2 and the left stick clicks) and Z has none: Z is an extra, Off until given a target.
    names = await page.$$eval('.control-hit', list => list.map(b => b.getAttribute('aria-label').split(' · ')[0]));
    for (const name of ['C button', 'Z button']) assert(names.includes(name), name + ' has a tag: ' + names.join(', '));
    assert.notEqual(await page.$$eval('.control-hit', list => list.length), tagsBefore);
    // The built-in Layout tiles show none chosen: the parts are this phone's own layout now.
    assert.deepEqual(await chosen('layout'), []);
    await shot('six');
  });

  await t.test('nine and nine: the buttons with no gamepad button are rows of the table, each Off until given a target', async () => {
    // Nine where the stick was keeps the D-pad under it; then nothing under it.
    await tap('[data-choice=part-left] [data-value=buttons-9]');
    await until(async () => (await profile())?.parts?.left === 'buttons-9-over-dpad');
    await tap('[data-choice=part-left-2] [data-value=none]');
    await until(async () => (await profile())?.parts?.left === 'buttons-9');
    await tap('[data-choice=part-right] [data-value=buttons-9]');
    await until(async () => (await profile())?.parts?.right === 'buttons-9');
    await page.waitForSelector('.control-hit[data-control=b40]');
    const legend = await page.$$eval('.legend-row', list => list.map(b => [b.dataset.control, b.querySelector('span').textContent, b.querySelector('kbd').dataset.sends]));
    const extras = legend.filter(([id]) => Number(id.slice(1)) >= 40);
    assert.equal(extras.length, 12, 'left 1 to 9 and right 7 to 9: ' + JSON.stringify(extras));
    assert(extras.every(([, , sends]) => sends === 'nothing'), 'each is Off until it is given a target');
    assert.deepEqual(extras[0].slice(0, 2), ['b40', 'Left 1 button']);
    await shot('nines');
    // Give the left nine's 1 the Q key, by pointer: picture, Key tile, press Q.
    await tap('.control-hit[data-control=b40]');
    await tap('.kind-tile[data-kind=key]');
    await page.keyboard.press('KeyQ');
    await until(async () => (await profile())?.extras?.['part.left.1']?.code === 'KeyQ', 'the extra sends Q');
    await until(async () => await page.$eval('.control-hit[data-control=b40] kbd', k => k.dataset.sends) === 'key:KeyQ', 'the tag on the picture says Q');
    // The phone holds it: the recording helper presses Q, and lets go.
    const mark = rec.wire.length; p.input([]); p.event('part-keys', {held:['part.left.1']});
    await until(() => rec.wire.slice(mark).some(f => f.type === 'system' && f.action === 'key' && f.key === 'KeyQ' && f.down), 'Q goes down');
    p.event('part-keys', {held:[]});
    await until(() => rec.wire.slice(mark).some(f => f.type === 'system' && f.action === 'key' && f.key === 'KeyQ' && !f.down), 'and comes up');
    await shot('extra-key');
  });

  await t.test('a part button takes a name of up to three characters and a colour of the finish', async () => {
    await page.waitForSelector('.cap-fields input');
    await page.$eval('.cap-fields input', e => e.scrollIntoView({block:'center'}));
    await page.click('.cap-fields input', {clickCount:3}); await page.keyboard.type('Esc'); await page.keyboard.press('Enter');
    await until(async () => (await profile())?.parts?.names?.['part.left.1'] === 'Esc', 'the name is saved');
    await tap('.cap-colour[aria-label="Right button colour"]');
    await until(async () => (await profile())?.parts?.colors?.['part.left.1'] === 1, 'the colour is saved');
    await until(() => p.frames.some(f => f.type === 'view' && f.view.parts?.names?.['part.left.1'] === 'Esc' && f.view.parts?.colors?.['part.left.1'] === 1), 'the phone gets both');
    // A name with a space is refused, with a plain sentence.
    await page.$eval('.cap-fields input', e => e.scrollIntoView({block:'center'}));
    const refused = await page.$eval('.cap-fields input', i => { i.value = 'a b'; i.dispatchEvent(new Event('change')); return !i.closest('.cap-fields').querySelector('.warn').hidden; });
    assert.equal(refused, true, 'the sentence shows'); await pause(150); assert.equal((await profile()).parts.names['part.left.1'], 'Esc', 'and nothing is saved');
    await shot('rename');
  });

  await t.test('a built-in Layout replaces the parts', async () => {
    await page.keyboard.press('Escape');
    await tap('[data-choice=layout] [data-value=classic]');
    await until(async () => !(await profile())?.parts, 'the profile builds nothing now');
    await until(() => p.frames.some(f => f.type === 'settings' && f.set?.layout === 'classic'), 'the phone is set to the D-pad layout');
  });
});

test('a phone that cannot draw parts: the picture is the built-in layout it shows, not the parts', {timeout:180000}, async t => {
  const browser = await studioBrowser(t), rec = recorder();
  const c = await studioPage(t, browser, 1280, 900, {helperOptions:rec}), page = c.page;
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion', value:'reduce'}]);
  c.app.helperMessage({type:'capabilities', os:'macOS', gamepadEntitled:true, gamepadAvailable:true, gamepadBackend:'CoreHID', systemAvailable:true, systemEnabled:true, supportedKeys:ALLOWED_KEYS});
  c.app.helperMessage({type:'system-permission', enabled:true});
  // An older app: a Layout that follows the game, and no part rows.
  const p = await c.phone({name:'Older iPhone'});
  p.frame({type:'settings', settings:phoneRows().filter(r => !r.id.startsWith('part-'))}); await until(() => p.seat()?.settings);
  let id = 'gamepad';
  const build = async parts => { const preset = structuredClone(BUILT_INS[0]); preset.parts = parts; const r = await c.api({action:'studio-edit', playerId:p.id, mode:'gamepad', id, preset}); assert.equal(r.status, 200, JSON.stringify(r)); id = r.id; };
  const tags = () => page.$$eval('.control-hit', list => list.map(b => [b.dataset.control, b.getAttribute('aria-label').split(' · ')[0]]));
  // Nine and nine: its view asks for every control, so this phone shows the two-stick layout.
  await build({left:'buttons-9', right:'buttons-9', shoulders:'none'});
  await until(() => p.frames.some(f => f.type === 'view' && f.view.parts?.left === 'buttons-9' && f.view.completeControls === true), 'the view');
  await page.waitForFunction(() => ['b20', 'b21'].every(id => document.querySelector(`.control-hit[data-control=${id}]`)), {timeout:10000});
  const nines = await tags();
  assert.deepEqual(nines.filter(([control]) => Number(control.slice(1)) >= 40), [], 'no tags for extra buttons the phone does not have: ' + JSON.stringify(nines));
  assert.match((await page.$$eval('.parts-note', list => list.map(e => e.textContent))).join(' | '), /nearest built-in layout until it is updated/);
  assert.deepEqual(await page.$$eval('[data-choice=part-left] [aria-checked=true]', l => l.map(b => b.dataset.value)), ['buttons-9'], 'the tiles show the profile’s choice');
  // A D-pad and six buttons, no shoulders: every target is on the D-pad layout, which this phone shows: no
  // sticks, and L and R on the shoulders where the six has C and Z.
  await build({left:'dpad', right:'buttons-6', shoulders:'none'});
  await until(() => p.frames.some(f => f.type === 'view' && f.view.parts?.right === 'buttons-6' && f.view.completeControls === false), 'the view');
  await page.waitForFunction(() => !document.querySelector('.control-hit[data-control=b20]') && document.querySelector('.control-hit[data-control=b4]'), {timeout:10000});
  const six = Object.fromEntries(await tags());
  for (const control of ['b20', 'b21', 'b6', 'b7']) assert.equal(six[control], undefined, control + ' is not on the D-pad layout: ' + JSON.stringify(six));
  assert.deepEqual([six.b4, six.b5], ['Left shoulder', 'Right shoulder']);
});
