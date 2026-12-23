// A stick set to scroll moves the page the way it is pushed, on every system. macOS counts sideways
// scrolling the other way round than Windows and Linux do.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {setup, until, pause} from './support/desktop-review-fixture.mjs';

for (const [platform, system] of [['darwin', 'macOS'], ['win32', 'Windows'], ['linux', 'Linux']]) test('a stick set to scroll, pushed right and down: ' + system, async t => {
  const c = await setup(t, {ask: false, platform}), p = await c.phone();
  c.app.helperMessage({type: 'capabilities', os: system, pointerMode: platform === 'darwin' ? 'position' : 'relative'});
  c.app.helperMessage({type: 'system-permission', enabled: true});
  const status = await (await fetch(c.base + '/api/status', {headers: {Authorization: 'Bearer ' + c.app.ownerToken}})).json();
  const preset = structuredClone(status.presets.presets.find(x => x.id === 'arrows'));
  preset.name = 'Scroller'; preset.sticks[0] = {...preset.sticks[0], mode: 'scroll', speed: 2};
  assert.equal((await c.api({action: 'studio-edit', playerId: p.id, mode: 'keys', id: 'arrows', preset})).status, 200);
  async function pushed(x, y) {
    const mark = c.events.length, seen = () => c.events.slice(mark).filter(e => e.action === 'scroll');
    const hold = setInterval(() => p.input([], [x, y, 0, 0]), 100); p.input([], [x, y, 0, 0]);
    try { await until(() => seen().length >= 2, 'scrolling'); } finally { clearInterval(hold); p.input(); }
    await pause(60);
    return seen().map(e => [Math.sign(e.x) || 0, Math.sign(e.y) || 0]);
  }
  const right = platform === 'darwin' ? -1 : 1;
  for (const [x, y] of await pushed(1, 0)) assert.deepEqual([x, y], [right, 0], 'right');
  for (const [x, y] of await pushed(-1, 0)) assert.deepEqual([x, y], [-right, 0], 'left');
  for (const [x, y] of await pushed(0, 1)) assert.deepEqual([x, y], [0, -1], 'down');
});
