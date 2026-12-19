// Saved data and profiles that switch by game: what 1.12.0 saved loads unchanged with game links
// beside it, and the real 1.12.0 still starts on the same folder afterwards (its own runtime,
// headless, with a recording helper that never presses anything).
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {legacyRuntime, RELEASE_1_12_0} from './support/legacy-runtime.mjs';
import {openPresets} from '../runtime/presets.mjs';
import {openProfiles} from '../runtime/profiles.mjs';
import {openGameLinks} from '../runtime/game-links.mjs';
import {setup, until} from './support/desktop-review-fixture.mjs';

const FIXTURES = fileURLToPath(new URL('./fixtures/desktop-1.12.0/', import.meta.url));
const RECORDER = fileURLToPath(new URL('./support/recording-keyboard-helper.mjs', import.meta.url));
const folder = async t => { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'profile-follow-compat-')); t.after(() => fs.rm(dir, {recursive: true, force: true})); return dir; };
const bytes = async dir => Object.fromEntries(await Promise.all(['presets.json', 'profiles.json'].map(async name => [name, await fs.readFile(path.join(dir, name), 'utf8')])));
const RL = {id: 'com.psyonix.RocketLeague', name: 'Rocket League'};

// 1.12.0's own main.mjs on `dir`, until it says it is ready; then its owner status, and a clean stop.
async function start1120(t, root, dir) {
  const log = path.join(dir, 'helper-record.jsonl'), helper = path.join(dir, 'record-only-helper');
  // A helper that only records: it answers like a helper and never posts an event.
  await fs.writeFile(helper, `#!/bin/sh\ncase "$*" in *--accessibility-probe*) exit 0;; esac\nexec "${process.execPath}" "${RECORDER}" "${log}"\n`, {mode: 0o755});
  const base = Math.floor(Number(process.env.CONTROLLER_PLUS_TEST_PORT_BASE || 49900) / 100) * 100 + 45;
  const child = spawn(process.execPath, [path.join(root, 'runtime/main.mjs'), '--headless', '--json'], {cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
    env: {...process.env, CONTROLLER_PLUS_STATE_DIR: dir, CONTROLLER_PLUS_PORT: String(base), CONTROLLER_PLUS_TLS_PORT: String(base + 1), CONTROLLER_PLUS_REMOTE: '0', CONTROLLER_PLUS_USAGE: '0', CONTROLLER_PLUS_INPUT_HELPER: helper, CONTROLLER_PLUS_HELPER_RECORD: '1'}});
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  let out = '', errors = '';
  child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { errors += d; });
  const exited = new Promise(resolve => child.once('exit', resolve));
  const ready = await Promise.race([
    (async () => { for (let i = 0; i < 300; i++) { const line = out.split('\n').find(l => l.startsWith('{"type":"ready"')); if (line) return JSON.parse(line); await new Promise(r => setTimeout(r, 50)); } return null; })(),
    exited.then(code => { throw Error('1.12.0 stopped (' + code + '): ' + errors); }),
  ]);
  assert(ready, '1.12.0 says it is ready: ' + errors);
  const token = new URLSearchParams(new URL(ready.ownerURL).hash.slice(1)).get('token');
  const status = await (await fetch(`http://127.0.0.1:${ready.port}/api/status`, {headers: {Authorization: 'Bearer ' + token}})).json();
  child.kill('SIGTERM');
  assert.equal(await exited, 0, '1.12.0 stops cleanly: ' + errors);
  return status;
}

test('1.12.0 files load unchanged with game links beside them, and 1.12.0 still starts after this build saved links', {timeout: 180000}, async t => {
  const root = await legacyRuntime(t, RELEASE_1_12_0), dir = await folder(t);
  for (const name of ['presets.json', 'profiles.json']) await fs.copyFile(path.join(FIXTURES, name), path.join(dir, name));
  const before = await bytes(dir), raw = JSON.parse(before['presets.json']), keys = raw.custom.filter(p => p.kind === 'keys');
  // This build: the profiles 1.12.0 saved load unchanged, and one of them takes a game, through the studio's own action.
  const presets = await openPresets(dir), profiles = await openProfiles(dir), links = await openGameLinks(dir);
  for (const p of keys) assert.deepEqual(presets.get(p.id), p);
  assert.equal(links.warning, '');
  const c = await setup(t, {ask: false, helperOptions: {presets, profiles, gameLinks: links, readSteamLibrary: async () => [{appId: '252950', name: RL.name, installDir: '/library/RL'}], readGameApps: async () => [RL.id]}});
  const phone = await c.phone(); phone.frame({type: 'status', pro: true}); await until(() => phone.seat().pro === true, 'pro');
  const linked = await c.api({action: 'studio-game-link', playerId: phone.id, mode: 'gamepad', id: keys[0].id, source: 'steam', steam: '252950'});
  assert.equal(linked.status, 200, linked.message);
  c.app.helperMessage({type: 'front-app', id: RL.id, name: RL.name}); assert.equal(phone.seat().game.id, keys[0].id);
  await Promise.all([links.flush(), presets.flush(), profiles.flush()]);
  const saved = JSON.parse(await fs.readFile(path.join(dir, 'profiles-2.json'), 'utf8'));
  assert.equal(saved.games.links[0].profile, keys[0].id); assert(saved.controller, 'the migrated profiles are there too');
  assert.deepEqual(await bytes(dir), before, 'the files 1.12.0 reads are byte for byte as it wrote them');
  // The next start of this build reads the links and the profiles as they were saved.
  const again = await openGameLinks(dir), presetsAgain = await openPresets(dir);
  assert.equal(again.forApp('darwin', RL.id).profile, keys[0].id); for (const p of keys) assert.deepEqual(presetsAgain.get(p.id), p);
  // 1.12.0's own readers find their files as they left them, and 1.12.0 itself starts and lists them.
  const [P, F] = await Promise.all(['runtime/presets.mjs', 'runtime/profiles.mjs'].map(name => import(pathToFileURL(path.join(root, name)))));
  assert.equal((await P.openPresets(dir)).snapshot().warning, ''); assert.equal((await F.openProfiles(dir)).warning, '');
  const status = await start1120(t, root, dir);
  for (const p of keys) assert.deepEqual(status.presets.presets.find(x => x.id === p.id), p, '1.12.0 lists ' + p.name);
  assert.deepEqual(await bytes(dir), before, 'and leaves them as they were');
  assert.equal(JSON.parse(await fs.readFile(path.join(dir, 'profiles-2.json'), 'utf8')).games.links[0].profile, keys[0].id, 'and never touches the links');
});
