// Opening something from a deck key on Linux, with real programs: the app must outlive the command
// that opened it, also when it prints messages, and the key answers at once.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {run} from '../runtime/deck-actions.mjs';

const skip = process.platform === 'win32' && 'needs a Unix shell';
async function programs(t, scripts) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-open-')), before = process.env.PATH;
  for (const [name, text] of Object.entries(scripts)) await fs.writeFile(path.join(dir, name), '#!/bin/sh\ncd "' + dir + '"\n' + text, {mode: 0o755});
  process.env.PATH = dir + path.delimiter + before;
  t.after(async () => { process.env.PATH = before; await fs.rm(dir, {recursive: true, force: true}); });
  const open = async (kind, value) => { const start = performance.now(), result = await run({type: 'open', target: {kind, value}}, {platform: 'linux', native: () => true}); return {...result, ms: performance.now() - start}; };
  const written = async name => { for (let i = 0; i < 500; i++) { const text = await fs.readFile(path.join(dir, name), 'utf8').catch(() => ''); if (text) return text.trim(); await new Promise(r => setTimeout(r, 20)); } return 'never'; };
  return {open, written};
}
// An app that prints, as most do. When Controller+ is done with a pipe, the next message ends the app.
const app = 'if [ -p /dev/fd/1 ] || [ -S /dev/fd/1 ]; then echo "finished, but its messages go to Controller+" > app.txt; exit; fi\n'
  + 'for i in 1 2 3 4 5; do echo "message $i" || exit 1; echo "message $i" >&2 || exit 1; sleep 0.5; done; echo "finished" > app.txt\n';

test('an app opened from a deck key keeps running and the key answers at once', {skip}, async t => {
  const c = await programs(t, {app, gio: 'echo "$@" > gio.txt\n./app &\n'});
  const opened = await c.open('app', '/usr/share/applications/example.desktop');
  assert.equal(opened.ok, true);
  assert(opened.ms < 1800, `the key answered after ${Math.round(opened.ms)} ms`);
  assert.equal(await c.written('gio.txt'), 'launch /usr/share/applications/example.desktop');
  assert.equal(await c.written('app.txt'), 'finished');
});
test('without a desktop, xdg-open stays as long as the app: the key still answers and the app is left alone', {skip}, async t => {
  const c = await programs(t, {'xdg-open': 'sleep 3\n' + app});
  const opened = await c.open('url', 'https://example.test/');
  assert.equal(opened.ok, true);
  assert(opened.ms > 1500 && opened.ms < 2900, `the key answered after ${Math.round(opened.ms)} ms`);
  assert.equal(await c.written('app.txt'), 'finished');
});
test('a target that cannot be opened says so', {skip}, async t => {
  const c = await programs(t, {'xdg-open': 'exit 2\n'});
  const failed = await c.open('file', '/no/such/file');
  assert.deepEqual({ok: failed.ok, error: failed.error}, {ok: false, error: 'action_failed'});
});
