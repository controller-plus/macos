import test from 'node:test';
import assert from 'node:assert/strict';
import * as model from '../runtime/web/preset-model.mjs';
const {BUILT_INS, startingPresetId, padReady, usesPad, usesSystem, validatePreset, validateTarget, layoutUsesMouse} = model;
import * as presets from '../runtime/presets.mjs';
const {createStickTaps, presetOutput} = presets;
const get = id => structuredClone(BUILT_INS.find(p => p.id === id));
const down = (...ids) => Array.from({length:16}, (_,i) => ids.includes(i) ? 1 : 0);
test('a phone nobody chose for starts with keys on a Mac or with a missing driver, and with Gamepad otherwise', () => {
  for (const os of ['macOS','Windows','Linux']) {
    assert.equal(startingPresetId({os, gamepadAvailable:false}), 'arrows');
    assert.equal(startingPresetId({os, gamepadAvailable:true}), 'gamepad');
    assert.equal(padReady({os, gamepadAvailable:false}), false);
  }
  assert.equal(startingPresetId({os:'macOS', gamepadEntitled:false, gamepadAvailable:true}), 'arrows');
  // A helper that has not said which system it is counts as able (source runs and tests).
  assert.equal(startingPresetId({}), 'gamepad');
  // The starters are what their names say: the Gamepad starter sends only gamepad signals, the others only keys and the mouse.
  assert.deepEqual(BUILT_INS.map(p => [p.id, usesPad(p), usesSystem(p)]), [['gamepad', true, false], ['arrows', false, true], ['wasd', false, true], ['retro', false, true]]);
});
test('stick settings and double clicks validate with backward compatible layouts', () => {
  const p = get('arrows'); p.sticks[0] = {...p.sticks[0], mode:'scroll', speed:1.5, doubleTap:{type:'double-click'}};
  assert.deepEqual(validatePreset(p), p);
  assert.equal(layoutUsesMouse(p), true);
  assert.deepEqual(validateTarget({type:'double-click'}), {type:'double-click'});
  for (const speed of [0, 5, NaN, '1']) assert.throws(() => validatePreset({...p, sticks:[{...p.sticks[0], speed},p.sticks[1]]}));
  assert.throws(() => validateTarget({type:'double-click', code:'KeyA'}));
  const slow = presetOutput(p, [0,1,0,0], down(), true, 16);
  assert.ok(slow.scroll[1] < 0); assert.deepEqual(slow.movement,[0,0]);
  assert.deepEqual(presetOutput(p,[0,1,0,0],down(),false,16).scroll,[0,0]);
});
test('single tap is immediate without a double mapping, even on a held press', () => {
  const p = get('arrows'); p.buttons[10] = {type:'key',code:'Space'};
  const taps = createStickTaps();
  assert.equal(taps.update(p,down(10),0).buttons[10],1);
  assert.equal(taps.update(p,down(10),100).buttons[10],1);
  assert.equal(taps.update(p,down(),110).buttons[10],0);
});
test('double tap waits 300 ms only when mapped; double replaces single', () => {
  for (const single of [null,{type:'key',code:'Enter'}]) {
    const p=get('arrows'); p.buttons[10]=single; p.sticks[0].doubleTap={type:'key',code:'Escape'};
    const taps=createStickTaps();
    assert.equal(taps.update(p,down(10),0).buttons[10],0);
    taps.update(p,down(),40);
    assert.deepEqual(taps.update(p,down(10),250).pulses,[p.sticks[0].doubleTap]);
    taps.update(p,down(),270);
    assert.deepEqual(taps.update(p,down(),600).pulses,[]);
    taps.update(p,down(10),1000); taps.update(p,down(),1050);
    assert.deepEqual(taps.update(p,down(),1301).pulses,single ? [single] : []);
  }
});
test('phone stick captions include its tap and double-tap keys without a phone update',()=>{
 const p=get('arrows');p.buttons[10]={type:'key',code:'Space'};p.sticks[0].doubleTap={type:'key',code:'Escape'};
 assert.equal(model.presetCaptions(p)['stick.left'],'Arrows · Tap Space · 2× Esc');
 p.sticks[0].mode='off';assert.equal(model.presetCaptions(p)['stick.left'],'Tap Space · 2× Esc');
});
