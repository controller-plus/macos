import test from 'node:test';
import assert from 'node:assert/strict';
import {inputModeOf, profileFor, computerCheck} from '../runtime/web/input-mode.mjs';
import {BUILT_INS, retype} from '../runtime/web/preset-model.mjs';

// What games get from a Controller, and what the front page says about this computer before the
// first phone: the words follow what the computer can really do.
const mac = {os: 'macOS', phase: 'ready', gamepadEntitled: true, gamepadAvailable: true, systemEnabled: true};
const macNoPad = {os: 'macOS', phase: 'ready', gamepadEntitled: false, gamepadAvailable: false, systemEnabled: true};
const winNoDriver = {os: 'Windows', phase: 'ready', vigemBus: 'missing', gamepadAvailable: false, systemEnabled: true};
const linuxNoPad = {os: 'Linux', phase: 'ready', gamepadAvailable: false, systemEnabled: true};
const starters = BUILT_INS.map(q => ({...q, builtin: true}));
const [gamepad, arrows, wasd] = starters;

test('a profile is a gamepad or keys and the mouse, and says what games see', () => {
  // Each computer creates its own kind of gamepad, whatever letters are printed on the buttons.
  assert.deepEqual(inputModeOf(gamepad, mac), {kind: 'pad', ready: true, line: 'Games see a PlayStation controller.'});
  assert.equal(inputModeOf(gamepad, {...mac, os: 'Windows'}).line, 'Games see an Xbox controller.');
  assert.equal(inputModeOf(retype(gamepad, 'playstation'), {...mac, os: 'Windows'}).line, 'Games see an Xbox controller.');
  assert.equal(inputModeOf(gamepad, {...mac, os: 'Linux'}).line, 'Games see a generic gamepad on Linux.');
  assert.equal(inputModeOf(retype(gamepad, 'playstation'), mac).line, 'Games see a PlayStation controller.');
  assert.equal(inputModeOf(arrows, mac).kind, 'keys');
  assert.equal(inputModeOf(arrows, mac).line, 'Games see key presses and the mouse, no controller.');
  // "No controller" in What games see makes even the Gamepad starter keys only.
  assert.equal(inputModeOf({...gamepad, type: 'none'}, mac).kind, 'keys');
  // A profile that mixes both is a gamepad that also presses keys.
  const mixed = {...gamepad, buttons: [arrows.buttons[0], ...gamepad.buttons.slice(1)]};
  assert.equal(inputModeOf(mixed, mac).line, 'Games see a PlayStation controller. Some buttons press keys.');
});

test('no gamepad is promised where this computer cannot create one', () => {
  for (const backend of [macNoPad, winNoDriver, linuxNoPad]) {
    const pad = inputModeOf(gamepad, backend), keys = inputModeOf(arrows, backend);
    assert.equal(pad.ready, false);
    assert.doesNotMatch(pad.line, /Games see an? \w+ controller/, backend.os);
    assert.match(pad.line, /do nothing/);
    assert.match(keys.line, /gamepad/, 'the keys line says why Gamepad is off');
  }
  // While the helper starts nothing is known yet: no warning.
  assert.equal(inputModeOf(gamepad, {os: 'macOS', phase: 'starting'}).ready, true);
});

test('each key loads the profile this phone used last of that kind, else the first starter of it', () => {
  assert.equal(profileFor('keys', starters, null).id, 'arrows');
  assert.equal(profileFor('keys', starters, 'wasd').id, 'wasd');
  assert.equal(profileFor('pad', starters, 'wasd').id, 'gamepad', 'a last profile of the other kind is ignored');
  const own = {...wasd, id: 'mine', builtin: false};
  assert.equal(profileFor('keys', [...starters, own], 'mine').id, 'mine');
  assert.equal(profileFor('pad', [arrows, wasd], null), null, 'nothing to switch to');
});

test('before the first phone: one problem with this computer, and the one thing to do', () => {
  assert.equal(computerCheck(mac), null);
  assert.equal(computerCheck({...mac, systemEnabled: false}), null, 'a gamepad needs no Accessibility');
  assert.equal(computerCheck({os: 'macOS', phase: 'starting'}), null);
  assert.equal(computerCheck({...macNoPad, systemEnabled: false}).label, 'Allow access');
  assert.equal(computerCheck(macNoPad).code, 'no-pad');
  assert.equal(computerCheck(macNoPad).label, undefined, 'nothing to press when nothing can be done here');
  assert.equal(computerCheck(winNoDriver).label, 'Install driver');
  assert.equal(computerCheck(linuxNoPad).code, 'no-pad');
  assert.equal(computerCheck({...mac, phase: 'stopped'}).code, 'stopped', 'stopped input comes first');
});
