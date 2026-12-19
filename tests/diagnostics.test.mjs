import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {STATUS_CODES} from '../runtime/sdk/web/status.mjs';
import {CODES, codeInfo, phoneCodes, computerCodes, createConnectionLog, createStateWatcher, diagnosticSnapshot, problemReport, errorKind, PROBLEM_CODES} from '../runtime/diagnostics.mjs';
import {mailLink} from '../runtime/web/connection-details.mjs';
import {setup, pause, until} from './support/desktop-review-fixture.mjs';

test('every desktop code is one of the shared codes, with the same meaning', () => {
  for (const code of Object.keys(CODES)) assert.ok(Object.hasOwn(STATUS_CODES, code), code + ' is not in the shared table');
  // The computer words each code from its side; the subject stays the shared one.
  const subject = {S3: /code/i, J1: /let (it|you) in/i, J2: /removed/i, J3: /forgot/i, J5: /(full|seats|slots)/i, L4: /(server|controller\.plus)/i, N3: /(disconnect|reconnect|dropped)/i,
    N4: /slow/i, R1: /(ready|linked)/i, R2: /connecting/i, R3: /reconnecting/i, R4: /(cannot reach)/i, R5: /off/i, D1: /press keys/i, D2: /gamepad/i, D3: /(stopped|right now|reopen)/i,
    D5: /mouse and keyboard/i, D6: /direct connection/i, V1: /(update|too old)/i};
  for (const [code, pattern] of Object.entries(subject)) {
    assert.match(STATUS_CODES[code].join(' '), pattern, 'shared ' + code);
    assert.match(CODES[code].slice(1).join(' '), pattern, 'desktop ' + code);
  }
  for (const [, [level, text, action]] of Object.entries(CODES)) {
    assert.ok(['info', 'warning', 'error'].includes(level));
    assert.ok(text.length <= 160 && action.length <= 160 && !/[\p{Cc}\p{Cf}]/u.test(text + action));
  }
  for (const code of Object.values(PROBLEM_CODES)) assert.ok(CODES[code]);
  assert.match(codeInfo('D1', 'Windows').action, /input settings/);
  assert.match(codeInfo('D1', 'macOS').action, /Accessibility/);
  assert.equal(codeInfo('Z9'), null);
});

test('codes for a phone and for the computer', () => {
  assert.deepEqual(phoneCodes({connected: false, approved: true}), ['N3']);
  assert.deepEqual(phoneCodes({connected: true, approved: false}), ['J1']);
  assert.deepEqual(phoneCodes({connected: true, approved: true}), []);
  assert.deepEqual(phoneCodes({connected: true, approved: true, remote: true, pingMs: 210, inputProblem: {code: 'accessibility'}}), ['D1', 'N4', 'L4']);
  assert.deepEqual(phoneCodes({connected: true, approved: true, inputProblem: {code: 'helper'}}), ['D3']);
  assert.deepEqual(computerCodes({phase: 'ready', os: 'macOS', gamepadAvailable: false}, {state: 'error'}), ['R4', 'D2']);
  assert.deepEqual(computerCodes({phase: 'stopped'}, {state: 'ready'}), ['D3', 'R1']);
  assert.deepEqual(computerCodes({phase: 'starting'}, {}), [], 'a link not started yet has no code (no R5 at every launch)');
  assert.equal(errorKind(Object.assign(new Error('getaddrinfo ENOTFOUND controller.plus'), {cause: {code: 'ENOTFOUND'}})), 'ENOTFOUND');
  assert.equal(errorKind(new Error('https://secret.example/?token=abc')), null);
});

test('the log says what changed, in fixed words, and keeps the latest 200 steps', () => {
  let now = Date.UTC(2026, 10, 11, 9, 0, 0);
  const log = createConnectionLog({clock: () => now}), codes = [], joins = [];
  const watch = createStateWatcher(log, {onCode: (c, r) => codes.push([c, r]), onJoin: (r, a) => joins.push([r, a])});
  const backend = {phase: 'ready', os: 'macOS', gamepadAvailable: true}, remote = {state: 'ready'};
  const phone = {id: 'p1', name: 'Kaan’s secret phone', connected: true, approved: false, remote: false, route: 'local', app: {platform: 'ios', version: '1.12.0'}};
  watch({players: [phone], backend, remote});
  watch({players: [{...phone, approved: true}], backend, remote});
  watch({players: [{...phone, approved: true, remote: true, route: 'p2p'}], backend, remote});
  watch({players: [{...phone, approved: true, remote: true, route: 'p2p', inputProblem: {code: 'direct'}}], backend, remote});
  watch({players: [{...phone, approved: true, connected: false}], backend, remote: {state: 'error', attempt: 2, errorKind: 'ETIMEDOUT'}});
  watch({players: [], backend: {...backend, phase: 'stopped'}, remote: {state: 'error', attempt: 2, errorKind: 'ETIMEDOUT'}});
  const lines = log.read().map(e => (e.code ? e.code + ' ' : '') + e.text);
  assert.deepEqual(lines, [
    'Computer input is ready.',
    'This computer can create gamepads.',
    'R1 Linked to controller.plus. Phones on other networks can connect.',
    'Player 1 joined (iPhone app 1.12.0) directly on this Wi-Fi.',
    'J1 Player 1 is waiting for you to let it in.',
    'Player 1 was let in.',
    'L4 Player 1 now connects through controller.plus, then peer to peer.',
    'D6 Player 1: Trackpad, Keyboard and the deck need a direct connection.',
    'R4 Cannot reach controller.plus. Last try: the connection timed out. Attempt 2.',
    'N3 Player 1 disconnected. Its seat is kept for 5 minutes.',
    'D3 Computer input stopped. Quit and reopen Controller+.',
    "Player 1's seat is free again.",
  ]);
  assert.ok(!JSON.stringify(log.read()).includes('Kaan'));
  assert.deepEqual(joins, [['local', 'ios']]);
  assert.deepEqual(codes.map(c => c[0]), ['R1', 'J1', 'L4', 'D6', 'R4', 'N3', 'D3']);
  for (let i = 0; i < 250; i++) log.add('', 'Step ' + i);
  assert.equal(log.read().length, 200); assert.equal(log.read().at(-1).text, 'Step 249');
  log.add('Q7', 'An unknown code is not logged'); assert.equal(log.read().at(-1).text, 'Step 249');
});

test('the snapshot and the report carry no names, pairings, links or public addresses', () => {
  const rows = [{id: 'p1', name: 'Secret Name', pairingId: 'pairing-secret-123', resume: 'resume-token-secret', connected: true, approved: true, remote: true, route: 'turn', pingMs: 182.4,
    network: 'cellular', mode: 'deck', app: {platform: 'android', version: '1.12.0'}, inputProblem: {code: 'direct', text: 'https://evil.example/?token=1'}}];
  const entries = createConnectionLog({clock: () => Date.UTC(2026, 10, 11, 9, 30)});
  entries.add('', 'Player 1 joined (Android app 1.12.0) through controller.plus and a nearby relay.', 1);
  const d = diagnosticSnapshot({players: rows, backend: {phase: 'ready', os: 'macOS', gamepadAvailable: false, systemEnabled: true}, remote: {state: 'error', attempt: 3, errorKind: 'ECONNREFUSED', error: 'connect ECONNREFUSED 203.0.113.9:443 token=abc'},
    local: {address: '203.0.113.7', port: 4320, securePort: 4321}, entries: entries.read(), build: {version: '1.13.0', channel: 'direct'}, platform: 'darwin', clock: () => Date.UTC(2026, 10, 11, 9, 31)});
  const text = JSON.stringify(d), report = problemReport(d);
  for (const secret of ['Secret Name', 'pairing-secret-123', 'resume-token-secret', 'evil.example', 'token', '203.0.113']) {
    assert.ok(!text.includes(secret), 'snapshot leaked ' + secret);
    assert.ok(!report.body.includes(secret) && !decodeURIComponent(report.mailto).includes(secret), 'report leaked ' + secret);
  }
  assert.equal(d.computer.local.address, null, 'a public address is never shown');
  assert.deepEqual(d.phones[0].codes.map(c => c.code), ['N4', 'D6', 'L4']);
  assert.equal(d.computer.relay.error, 'the connection was refused');
  assert.match(report.subject, /^Controller\+ desktop 1\.13\.0 problem · R4$/);
  assert.match(report.body, /^What happened\?\n/);
  assert.match(report.body, /--- Details below \(you can edit or delete them\) ---/);
  assert.match(report.body, /Player 1: connected; through controller\.plus and a nearby relay; Android app 1\.12\.0; mobile data; 182 ms; Button deck; N4, D6, L4/);
  assert.match(report.body, /controller\.plus link: R4 · error, attempt 3, last error: the connection was refused/);
  assert.equal(report.to, 'hello@controller.plus');
  assert.ok(report.mailto.startsWith('mailto:hello@controller.plus?subject='));
  // A long log: the email draft keeps the newest steps within the mail link limit.
  const many = createConnectionLog();
  for (let i = 0; i < 200; i++) many.add('N4', `Player 1: This phone's connection is slow. (${200 + i} ms)`, 1);
  const long = problemReport({...d, entries: many.read()});
  assert.ok(long.mailto.length <= 7300, 'mail link length ' + long.mailto.length);
  assert.match(decodeURIComponent(long.mailto), /shortened; Copy details has every step/);
  assert.match(decodeURIComponent(long.mailto), /399 ms/, 'the newest step stays');
  assert.ok(long.body.includes('(220 ms)'), 'the copied report keeps the older steps');
  const edited = mailLink('Subject', long.body);
  assert.ok(edited.length <= 7000 && decodeURIComponent(edited).includes('What happened?'));
});

test('Connection details and the report are for the owner, and phones never see the codes', async t => {
  const c = await setup(t, {ask: true});
  const denied = await fetch(c.base + '/api/diagnostics'), deniedReport = await fetch(c.base + '/api/report', {headers: {Authorization: 'Bearer wrong'}});
  assert.equal(denied.status, 403); assert.equal(deniedReport.status, 403);
  const phone = await c.phone({name: 'Secret Phone Name', platform: 'ios', version: '1.12.0'});
  await until(async () => (await (await fetch(c.base + '/api/diagnostics', {headers: {Authorization: 'Bearer ' + c.app.ownerToken}})).json()).entries.some(e => e.code === 'J1'), 'waiting step');
  await c.api({action: 'let-in', playerId: phone.id});
  await pause(30);
  const get = async name => (await fetch(c.base + name, {headers: {Authorization: 'Bearer ' + c.app.ownerToken}})).json();
  const d = await get('/api/diagnostics'), report = await get('/api/report'), status = await get('/api/status');
  assert.deepEqual(d.phones.map(p => [p.player, p.connected, p.approved, p.route, p.app]), [[1, true, true, 'local', 'iPhone app 1.12.0']]);
  const lines = d.entries.map(e => (e.code ? e.code + ' ' : '') + e.text);
  assert.ok(/^Controller\+ .* started\.$/.test(lines[0]), lines.join('\n'));
  assert.ok(lines.some(l => /^Phones on this Wi-Fi connect on port \d+; the phone app's encrypted port is \d+\.$/.test(l)), lines.join('\n'));
  assert.ok(lines.includes('Player 1 joined (iPhone app 1.12.0) directly on this Wi-Fi.'), lines.join('\n'));
  assert.ok(lines.includes('J1 Player 1 is waiting for you to let it in.'));
  assert.ok(lines.includes('Player 1 was let in.'));
  const raw = JSON.stringify([d, report]);
  for (const secret of ['Secret Phone Name', c.app.room, c.app.ownerToken, new URL(status.joinURL).hash.slice(1), phone.seat().pairingCode]) assert.ok(!raw.includes(secret), 'leaked ' + secret);
  // The owner's state lists each phone's codes; the phone's own copy of the state does not.
  c.app.helperMessage({type: 'system-permission', enabled: false});
  await c.api({action: 'studio-give', playerId: phone.id, mode: 'keys', id: 'wasd', to: phone.id});
  await until(async () => (await get('/api/status')).room.players[0].status?.some(s => s.code === 'D1'), 'D1 for the owner');
  const owner = (await get('/api/status')).room.players[0].status.find(s => s.code === 'D1');
  assert.match(owner.action, /Accessibility/);
  const frames = phone.frames.filter(f => f.type === 'state');
  assert.ok(frames.length && frames.every(f => f.room.players.every(p => !('status' in p))), 'phones never receive the codes list');
  // Refusals are logged with their code: a stale join code.
  const stale = await c.phone({name: 'Late'}).catch(() => null);
  void stale;
  await c.api({action: 'rotate'});
  const after = (await get('/api/diagnostics')).entries.map(e => e.text);
  assert.ok(after.includes('New join code. Older codes no longer let new phones in.'));
  await c.api({action: 'remove', playerId: phone.id});
  const removed = (await get('/api/diagnostics')).entries.map(e => (e.code ? e.code + ' ' : '') + e.text);
  assert.ok(removed.includes('J2 You removed Player 1.'), removed.join('\n'));
  assert.ok(!removed.includes("Player 1's seat is free again."), 'a removal is not logged twice');
});
