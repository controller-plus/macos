// The studio's side of build your own controller, for every combination: which rows of the one
// table a built controller has, what each is called, what the phone shows, and how an extra
// button's target is read and written (qa/parts/CONTRACT.md, changes 3 to 6).
import test from 'node:test';
import assert from 'node:assert/strict';
import {phoneParts, partsTable, partsNote, EXTRA} from '../runtime/web/parts-studio.mjs';
import {tableAccess, controlName} from '../runtime/web/controller-hero.mjs';
import {BUILT_INS, validatePreset, extraIds, partsReach, drawnParts, reachableTable, usesPad, usesSystem, hasDoubleTap} from '../runtime/web/preset-model.mjs';
import {PART_IDS, SHOULDER_IDS, partsControls, partRows} from '../runtime/sdk/web/gamepad-parts.mjs';
import {BUTTONS} from '../runtime/sdk/src/controls.mjs';

const combinations = PART_IDS.flatMap(left => PART_IDS.flatMap(right => SHOULDER_IDS.map(shoulders => ({left, right, shoulders}))));
const STICK = 20;

test('every combination: its rows are the controls it has, its extras last, each with a name', () => {
  assert.equal(combinations.length, 867);
  for (const parts of combinations) {
    const where = parts.left + ' + ' + parts.right + ' + ' + parts.shoulders, table = partsTable(parts), controls = partsControls(parts, {body:'grip'});
    assert.deepEqual(table.rows, [...table.rows].sort((a, b) => a - b), where);
    assert.equal(new Set(table.rows).size, table.rows.length, where);
    // SELECT and START always; the shoulder row as chosen.
    for (const i of [8, 9]) assert.ok(table.rows.includes(i), where);
    assert.deepEqual([4, 5, 6, 7].filter(i => table.rows.includes(i) && !table.partOf.has(i)), parts.shoulders === 'none' ? [] : parts.shoulders === 'lr' ? [4, 5] : [4, 5, 6, 7], where + ': the body’s own shoulder keys');
    // Every button that sends a gamepad button has that button's row; every extra has a row from EXTRA on, in control order.
    for (const c of controls.filter(c => c.kind === 'button')) {
      const i = c.sends ? BUTTONS.indexOf(c.sends) : table.extras.find(e => e.id === c.id)?.index;
      assert.ok(table.rows.includes(i), where + ': ' + c.id); assert.equal(table.partOf.get(i).id, c.id, where);
    }
    assert.deepEqual(table.extras.map(e => e.id), extraIds(parts), where + ': extras in control order');
    assert.deepEqual(table.extras.map(e => e.index), table.extras.map((_, k) => EXTRA + k), where);
    // Sticks and D-pads: the first stick is the left stick's row; a second D-pad steering the right stick is its row.
    const sticks = controls.filter(c => c.kind === 'stick').map(c => c.sends), dpads = controls.filter(c => c.kind === 'dpad');
    assert.equal(table.rows.includes(STICK), sticks.includes('stick.left'), where);
    assert.equal(table.rows.includes(STICK + 1), sticks.includes('stick.right') || dpads.some(c => c.sends === 'stick.right'), where);
    assert.equal(table.rows.includes(12), dpads.some(c => c.sends === 'dpad'), where);
    // Every row has a name a person can read, and no two rows share one.
    const names = table.rows.map(i => controlName(i, 'xbox', table.names));
    assert.equal(new Set(names).size, names.length, where + ': ' + names.join(', '));
    for (const name of names) assert.ok(name && !/undefined|null|part\\.|Extra button/.test(name), where + ': ' + name);
  }
});

test('two parts on a side: the buttons are named after the buttons part, and both sticks have their rows', () => {
  const table = partsTable({left:'buttons-9-over-stick', right:'buttons-6-over-stick', shoulders:'lr'});
  // Both sticks and their clicks, the six's own names, the nine's buttons with no gamepad button as extras.
  for (const i of [STICK, STICK + 1, 10, 11]) assert.ok(table.rows.includes(i), 'row ' + i);
  assert.equal(table.extras.length, 9);
  assert.equal(controlName(EXTRA, 'xbox', table.names), 'Left side · Button 1'); assert.equal(controlName(6, 'xbox', table.names), 'Right side · Button C', 'buttons on both sides: each says its side');
  const fours = partsTable({left:'buttons-4-over-dpad', right:'stick-buttons', shoulders:'lr-triggers'});
  // The right four have the face buttons; the left four's first takes R3 (the one stick is the left stick), the rest are extras.
  assert.deepEqual(fours.extras.map(e => controlName(e.index, 'xbox', fours.names)), ['Left side · Four buttons · 2', 'Left side · Four buttons · 3', 'Left side · Four buttons · 4']);
});

test('the six and the nine are called by their names; two of them say their side', () => {
  const six = partsTable({left:'dpad', right:'buttons-6', shoulders:'none'});
  assert.deepEqual([0, 1, 4, 2, 3, 5].map(i => controlName(i, 'xbox', six.names)), ['Button A', 'Button B', 'Button C', 'Button X', 'Button Y', 'Button Z']);
  assert.equal(controlName(12, 'xbox', six.names), 'D-pad up');
  const nines = partsTable({left:'buttons-9', right:'buttons-9', shoulders:'none'});
  assert.equal(controlName(EXTRA, 'xbox', nines.names), 'Left side · Button 2');
  assert.equal(controlName(0, 'xbox', nines.names), 'Right side · Button 1');
  const fours = partsTable({left:'buttons-4', right:'buttons-4', shoulders:'lr-triggers'});
  assert.deepEqual(fours.extras.map(e => controlName(e.index, 'xbox', fours.names)), ['Left side · Four buttons · 3', 'Left side · Four buttons · 4']);
  assert.equal(controlName(0, 'playstation', fours.names), 'Cross', 'a four keeps the name of what it sends');
});

test('what the phone shows and where the tiles start', () => {
  const NINES = {left:'buttons-9', right:'buttons-9', shoulders:'none'}, own = {left:'buttons-6', right:'dpad', shoulders:'lr'};
  const rows = (layout, parts) => [{id:'layout', value:layout, options:[['auto', 'Follow game']]}, ...(parts ? partRows(parts) : [])];
  const profile = {...BUILT_INS[0], parts:NINES};
  // Following the computer: the profile's parts. A phone with its own combination: that. A named layout: the old path.
  assert.deepEqual(phoneParts({settings:rows('auto', NINES)}, profile), {knows:true, twoParts:true, follows:true, shown:NINES, current:NINES});
  assert.deepEqual(phoneParts({settings:rows('full', own)}, profile).shown, own);
  assert.equal(phoneParts({settings:rows('classic', {left:'dpad', right:'buttons-4', shoulders:'lr'})}, BUILT_INS[0]).shown, null);
  assert.deepEqual(phoneParts({settings:rows('classic', {left:'dpad', right:'buttons-4', shoulders:'lr'})}, BUILT_INS[0]).current, {left:'dpad', right:'buttons-4', shoulders:'lr'});
  // Nothing built and the phone follows the computer, which asks for every control: two sticks.
  assert.deepEqual(phoneParts({settings:rows('auto')}, BUILT_INS[0]).current, {left:'stick-dpad', right:'stick-buttons', shoulders:'lr-triggers'});
  assert.equal(phoneParts({settings:rows('auto')}, BUILT_INS[0]).knows, false);
  assert.deepEqual(phoneParts({}, profile).shown, NINES, 'a phone that reports nothing draws what the computer asks');
  // A phone whose settings have no part rows cannot draw parts: it shows the nearest built-in layout,
  // so the studio draws that layout (nothing from parts) and its tiles still show the profile's choice.
  assert.equal(phoneParts({settings:rows('auto')}, profile).shown, null, 'an older phone that follows the computer');
  assert.deepEqual(phoneParts({settings:rows('auto')}, profile).current, NINES);
  assert.equal(phoneParts({settings:rows('classic')}, profile).shown, null, 'an older phone with its own layout');
  // Two parts on a side: a phone whose app is from before them ignores the combination as a whole
  // and shows the nearest built-in layout, so nothing is drawn from parts for it; a current phone draws it.
  const KEYPAD = {left:'buttons-9-over-stick', right:'buttons-6-over-dpad', shoulders:'lr'}, keypad = {...BUILT_INS[0], parts:KEYPAD};
  const older = (layout, parts) => rows(layout, parts).map(r => r.id.startsWith('part-') && r.id !== 'part-shoulders' ? {...r, options:r.options.slice(0, 9)} : r);
  assert.deepEqual(phoneParts({settings:rows('auto', NINES)}, keypad).shown, KEYPAD);
  assert.equal(phoneParts({settings:older('auto', NINES)}, keypad).shown, null); assert.equal(phoneParts({settings:older('auto', NINES)}, keypad).twoParts, false);
  assert.deepEqual(phoneParts({settings:older('auto', NINES)}, keypad).current, KEYPAD, 'the tiles still show the profile’s choice');
  assert.deepEqual(phoneParts({settings:older('auto', NINES)}, profile).shown, NINES, 'a combination of single parts is drawn as before');
  assert.deepEqual(phoneParts({}, keypad).shown, KEYPAD, 'a phone that reports nothing draws what the computer asks');
  assert.match(partsNote({settings:older('auto', NINES)}, KEYPAD, true), /cannot draw two parts on one side yet/);
  assert.equal(partsNote({settings:rows('auto', NINES)}, KEYPAD, true), null);
  // The lines under the pickers.
  assert.match(partsNote({settings:rows('auto')}, NINES, false), /nearest built-in layout until it is updated/);
  assert.match(partsNote({settings:rows('auto', NINES)}, {left:'dpad', right:'buttons-9', shoulders:'lr-triggers'}, true), /drawn a little smaller/);
  assert.equal(partsNote({settings:rows('auto', NINES)}, {left:'dpad', right:'buttons-6', shoulders:'none'}, true), null);
});

test('an extra button’s target is read and written through the one table, and saves the combination', () => {
  const NINES = {left:'buttons-9', right:'buttons-9', shoulders:'none'}, table = partsTable(NINES), built = {parts:NINES, table};
  const access = tableAccess({profile:{}}, built), profile = structuredClone(BUILT_INS[0]);
  assert.equal(access.get(profile, EXTRA), null);
  access.set(profile, EXTRA + 3, {type:'key', code:'KeyQ'});
  assert.deepEqual(profile.parts, NINES, 'the phone’s combination is saved with the first target');
  assert.deepEqual(profile.extras, {'part.left.5':{type:'key', code:'KeyQ'}});
  assert.deepEqual(access.get(profile, EXTRA + 3), {type:'key', code:'KeyQ'});
  assert.deepEqual(validatePreset({...profile, id:'mine', name:'Mine'}).extras, {'part.left.5':{type:'key', code:'KeyQ'}});
  access.set(profile, EXTRA + 3, null); assert.equal(profile.extras, undefined, 'Nothing leaves no entry');
  // Ordinary rows are unchanged.
  access.set(profile, 0, {type:'key', code:'Space'}); assert.deepEqual(profile.buttons[0], {type:'key', code:'Space'});
});

test('what a phone can press is the rows the studio shows, for every combination', () => {
  for (const parts of combinations) {
    const where = parts.left + ' + ' + parts.right + ' + ' + parts.shoulders, reach = partsReach(parts), table = partsTable(parts);
    assert.deepEqual([...reach.buttons].sort((a, b) => a - b), table.rows.filter(i => i < 16), where);
    assert.deepEqual(reach.sticks, [table.rows.includes(STICK), table.rows.includes(STICK + 1)], where);
    assert.deepEqual([...reach.extras], table.extras.map(e => e.id), where);
  }
});

test('the controls a phone draws decide what its profile needs; the hidden ones keep their targets', () => {
  const NINES = {left:'buttons-9', right:'buttons-9', shoulders:'none'}, FOUR = {left:'none', right:'buttons-4', shoulders:'none'}, FULL = {left:'stick-dpad', right:'stick-buttons', shoulders:'lr-triggers'};
  const rows = (layout, parts, mode) => [...(mode ? [{id:'mode', value:mode, options:[['gamepad', 'Gamepad'], ['wheel', 'Wheel']]}] : []), {id:'layout', value:layout, options:[['auto', 'Follow game']]}, ...(parts ? partRows(parts) : [])];
  const key = code => ({type:'key', code}), pad = button => ({type:'pad', button});
  const keysOnly = validatePreset({...BUILT_INS[0], id:'nines', name:'Nines', parts:NINES, buttons:BUILT_INS[0].buttons.map(() => key('KeyJ')), extras:{'part.left.5':key('KeyK')}});
  // Which combination: the profile's while the phone follows the computer, its own otherwise; none when it cannot say.
  assert.deepEqual(drawnParts(rows('auto', FULL), keysOnly), NINES, 'following: the profile’s parts, before the phone reports them');
  assert.deepEqual(drawnParts(rows('full', FULL), keysOnly), FULL, 'its own layout');
  assert.deepEqual(drawnParts(rows('classic', FOUR), keysOnly), FOUR, 'its own parts (reported with the nearest layout)');
  assert.equal(drawnParts(rows('auto'), keysOnly), null, 'an older app without part rows shows the nearest built-in layout');
  assert.equal(drawnParts(undefined, keysOnly), null, 'a phone that has not reported its settings');
  assert.equal(drawnParts(rows('auto', NINES, 'wheel'), keysOnly), null, 'another shape draws its own controls');
  assert.deepEqual(drawnParts(rows('auto', NINES, 'gamepad'), keysOnly), NINES);
  assert.equal(drawnParts(rows('auto', FULL), BUILT_INS[0]), null, 'following a profile that builds nothing: every control');
  // The nine and nine have no D-pad and no sticks: their gamepad targets are hidden, not lost.
  const shown = reachableTable(keysOnly, NINES);
  assert.equal(usesPad(keysOnly), true); assert.equal(usesPad(shown), false); assert.equal(usesSystem(shown), true);
  assert.deepEqual(shown.dpad, [null, null, null, null]); assert.deepEqual(shown.sticks.map(s => s.mode), ['off', 'off']);
  assert.deepEqual(shown.buttons, keysOnly.buttons, 'the nines have all twelve buttons (L3 and R3 among them)');
  assert.deepEqual(shown.extras, {'part.left.5':key('KeyK')});
  assert.deepEqual(keysOnly.dpad, [12, 13, 14, 15].map(pad), 'the profile keeps them');
  assert.equal(reachableTable(keysOnly, null), keysOnly, 'a phone that draws every control: the whole table');
  assert.equal(usesPad(reachableTable(keysOnly, FULL)), true, 'a layout with a D-pad and sticks uses them again');
  assert.equal(reachableTable(keysOnly, FOUR).extras, undefined, 'extras of a combination the phone does not draw');
  // Keys on controls the phone does not draw ask for nothing: four face buttons on gamepad buttons, the missing D-pad on the arrow keys.
  const arrows = validatePreset({...BUILT_INS[0], id:'four', name:'Four', parts:FOUR, dpad:['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].map(key)});
  assert.equal(usesSystem(arrows), true); assert.equal(usesSystem(reachableTable(arrows, FOUR)), false); assert.equal(usesPad(reachableTable(arrows, FOUR)), true);
  // The seat's button map: output j comes from the phone's button map[j].
  const swap = Array.from({length:16}, (_, i) => i); swap[0] = 12; swap[12] = 0;
  const swapped = reachableTable(arrows, FOUR, swap);
  assert.equal(swapped.buttons[0], null, 'A comes from the D-pad the phone does not have'); assert.deepEqual(swapped.dpad[0], key('ArrowUp'), 'D-pad up comes from its A');
  assert.equal(usesSystem(swapped), true);
  // A stick's double tap needs the stick's press: the nines press both (as buttons), the four press neither.
  const tap = validatePreset({...arrows, sticks:[{mode:'left', directions:[null, null, null, null], doubleTap:key('KeyT')}, {mode:'right', directions:[null, null, null, null]}]});
  assert.equal(hasDoubleTap(reachableTable(tap, FOUR)), false); assert.equal(usesSystem(reachableTable(tap, FOUR)), false);
  assert.deepEqual(reachableTable(tap, NINES).sticks[0], {mode:'off', directions:[null, null, null, null], doubleTap:key('KeyT')});
  assert.deepEqual(reachableTable(tap, FULL).sticks[0], tap.sticks[0]);
});
