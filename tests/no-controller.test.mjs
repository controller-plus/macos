// What games see: No controller. The profile sends keys and the mouse only, and the computer
// keeps no gamepad for it (the bridge creates one only while usesPad is true).
import test from 'node:test';
import assert from 'node:assert/strict';
import {BUILT_INS,validatePreset,retype,usesPad,usesSystem,typeOf,profileTargets,keyTarget,padTarget} from '../runtime/web/preset-model.mjs';
import {presetOutput} from '../runtime/presets.mjs';
const mine=()=>{const p=structuredClone(BUILT_INS[0]);p.id='mine';p.name='Mine';p.type='playstation';p.buttons[4]=keyTarget('KeyK');p.sticks[0]={mode:'keys',directions:['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].map(c=>keyTarget(c))};return validatePreset(p);};
test('No controller removes every gamepad button and stick and keeps the keys',()=>{
 const before=mine();assert.equal(usesPad(before),true);
 const none=validatePreset(retype(before,'none'));
 assert.equal(typeOf(none),'none');assert.equal(none.kind,'keys');
 assert.equal(usesPad(none),false,'the computer keeps no gamepad for this profile');assert.equal(usesSystem(none),true);
 assert.deepEqual(profileTargets(none).map(t=>t.type),['key','key','key','key','key'],'the K and the four arrows are all it sends');
 assert.deepEqual(none.sticks.map(s=>s.mode),['keys','off']);
 // Every button held and both sticks pushed: keys only, nothing for a gamepad.
 const out=presetOutput(none,[1,-1,1,1],Array(16).fill(1),true);
 assert.deepEqual([...out.keys].sort(),['ArrowRight','ArrowUp','KeyK']);
 assert.equal(out.pad.buttons.some(Boolean)||out.pad.axes.some(Boolean),false);
});
test('a gamepad button cannot be saved into a profile that shows no controller',()=>{
 const none=retype(mine(),'none');none.buttons[0]=padTarget(0);none.sticks[1].mode='right';
 const saved=validatePreset(none);
 assert.equal(saved.buttons[0],null);assert.equal(saved.sticks[1].mode,'off');assert.equal(usesPad(saved),false);
});
test('back to a controller: empty controls get their gamepad buttons again, keys stay',()=>{
 const back=validatePreset(retype(validatePreset(retype(mine(),'none')),'playstation'));
 assert.deepEqual(back,mine());
 const nintendo=validatePreset(retype(validatePreset(retype(mine(),'none')),'nintendo'));
 assert.deepEqual(nintendo.buttons.slice(0,4).map(t=>t.button),[1,0,3,2]);assert.deepEqual(nintendo.buttons[4],keyTarget('KeyK'));
});
