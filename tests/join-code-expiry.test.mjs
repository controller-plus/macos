import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setup, until} from './support/desktop-review-fixture.mjs';

const require = createRequire(new URL('../package.json', import.meta.url));
const {WebSocket} = require('ws');

// A join code lasts twelve hours. Before, nothing replaced it: the studio kept showing a code that
// refused every phone that scanned it. Now the runtime replaces it at once and tells the studio.
test('an expired join code is replaced at once: the studio is told, the old code refuses, the new one lets a phone in', async t => {
  let ahead = 0;
  const c = await setup(t, {ask: false, clock: () => Date.now() + ahead});
  const tokenOf = link => new URLSearchParams(new URL(link).hash.slice(1)).get('token');
  // A connection to the runtime that says hello and keeps every frame: the studio's (host) or a
  // phone browser's (player, with a join code).
  async function connect(hello) {
    const ws = new WebSocket(`ws://127.0.0.1:${c.address.port}/ws`), frames = [];
    t.after(() => ws.terminate());
    ws.on('message', d => frames.push(JSON.parse(d))); ws.on('error', () => {});
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    ws.send(JSON.stringify({v: 1, type: 'hello', room: c.app.room, ...hello}));
    return frames;
  }
  async function join(token) {
    const frames = await connect({role: 'player', token, name: 'Browser phone'});
    await until(() => frames.some(f => ['welcome', 'error'].includes(f.type)), 'an answer');
    return frames.find(f => ['welcome', 'error'].includes(f.type)).type;
  }
  const studio = await connect({role: 'host', token: c.app.ownerToken});
  const shown = () => studio.filter(f => f.type === 'desktop-status').at(-1);
  await until(() => shown(), 'the studio has the code');
  const first = shown();
  assert.ok(first.expires > Date.now() + 11.9 * 3600000 && first.expires <= Date.now() + 12 * 3600000, 'a code lasts twelve hours');
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.equal(shown().joinURL, first.joinURL, 'a code is not replaced before it expires');

  ahead = 12 * 3600000 + 1000;
  await until(() => shown().joinURL !== first.joinURL, 'the studio was told the new code');
  const second = shown();
  assert.notEqual(tokenOf(second.joinURL), tokenOf(first.joinURL));
  assert.ok(second.expires > Date.now() + ahead + 11.9 * 3600000, 'the new code lasts twelve hours from now');
  const status = await (await fetch(c.base + '/api/status', {headers: {Authorization: 'Bearer ' + c.app.ownerToken}})).json();
  assert.equal(status.joinURL, second.joinURL);
  const log = (await (await fetch(c.base + '/api/diagnostics', {headers: {Authorization: 'Bearer ' + c.app.ownerToken}})).json()).entries.map(e => e.text);
  assert.ok(log.includes('The join code was twelve hours old. A new one replaced it.'), log.join('\n'));
  assert.equal(await join(tokenOf(first.joinURL)), 'error', 'the old code no longer lets a phone in');
  assert.equal(await join(tokenOf(second.joinURL)), 'welcome', 'the new code does');
  // Replaced once, not on every tick.
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.equal(shown().joinURL, second.joinURL);
});
