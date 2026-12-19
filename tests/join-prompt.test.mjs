import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { WebSocket } from 'ws';
import { createCompanion } from '../runtime/bridge.mjs';
import { memoryPhoneSettings } from '../runtime/phone-settings.mjs';

const model = () => import('../runtime/web/join-queue.mjs');
const phone = (id, extra = {}) => ({ id, name: id, approved: false, connected: true, ...extra });

test('waiting queue keeps arrival order, folds each request, and notices later connections', async () => {
  const { createJoinQueue } = await model(), q = createJoinQueue();
  q.update([phone('p1'), phone('p2')]);
  assert.equal(q.current().phone.id, 'p1');
  assert.equal(q.current().total, 2);
  q.update([phone('p2'), phone('p1')]);
  assert.equal(q.current().phone.id, 'p1');
  q.later();
  assert.equal(q.current().phone.id, 'p2');
  assert.equal(q.current().position, 2);
  q.later();
  assert.equal(q.current().phone, null);
  q.open('p1');
  assert.equal(q.current().phone.id, 'p1');
  q.update([phone('p1', { connected: false }), phone('p2', { approved: true })]);
  assert.equal(q.current().total, 0);
  q.update([phone('p1')]);
  assert.equal(q.current().phone.id, 'p1');
  q.update([]);
  assert.equal(q.current().phone, null);
});

test('attention is one JSON line per new waiting connection, with a separate title/clear state', async () => {
  const { createJoinAttention } = await model(), lines = [];
  const update = createJoinAttention(line => lines.push(line));
  update([phone('p1')]); update([phone('p1')]);
  update([phone('p1'), phone('p2')]);
  update([phone('p1', { approved: true }), phone('p2')]);
  update([]); update([phone('p1')]);
  const frames = lines.map(line => { assert.ok(line.endsWith('\n')); return JSON.parse(line); });
  assert.deepEqual(frames.filter(f => f.type === 'attention').map(f => f.playerId), ['p1', 'p2', 'p1']);
  assert.ok(frames.filter(f => f.type === 'attention').every(f => f.reason === 'join'));
  assert.ok(frames.some(f => f.type === 'join-requests' && f.phones.length === 0));
  assert.ok(frames.every(f => !('pairingCode' in f)), 'codes stay in the owner UI');
});

test('bridge observes waiting phones even without a studio, then clears on approval and leave', async t => {
  const frames = [];
  const app = createCompanion({ port: 0, host: '127.0.0.1', startHelper: false,
    asset: async () => Buffer.from(''), phoneSettings: memoryPhoneSettings({ askNewPhones: true }),
    onJoinRequests: rows => frames.push(rows.map(p => ({ id: p.id, approved: p.approved, connected: p.connected }))),
  });
  const address = await app.listen(), sockets = [];
  t.after(async () => { for (const ws of sockets) ws.terminate(); await app.close(); });
  const token = new URLSearchParams(new URL(address.joinURL).hash.slice(1)).get('token');
  async function connect(name) {
    const ws = new WebSocket(`ws://127.0.0.1:${address.port}/ws`); sockets.push(ws);
    await new Promise(resolve => ws.once('open', resolve));
    const welcome = new Promise(resolve => ws.on('message', data => { const f = JSON.parse(data); if (f.type === 'welcome') resolve(f); }));
    ws.send(JSON.stringify({ v: 1, type: 'hello', role: 'player', room: app.room, token, name }));
    return { ws, id: (await welcome).playerId };
  }
  const p = await connect('Kaan');
  assert.ok(frames.some(rows => rows.some(x => x.id === p.id && !x.approved && x.connected)));
  await fetch(`http://127.0.0.1:${address.port}/api/action`, { method: 'POST', headers: { Authorization: 'Bearer ' + app.ownerToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'let-in', playerId: p.id }) });
  assert.ok(frames.at(-1).find(x => x.id === p.id).approved);
  const second = await connect('Mira');
  second.ws.close();
  await new Promise(resolve => second.ws.once('close', resolve));
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(frames.at(-1).find(x => x.id === second.id).connected, false);
});

test('macOS shell handles critical join attention without activation and cancels it on open or resolution (source only)', async () => {
  const source = await fs.readFile(new URL('../Sources/DesktopApp.swift', import.meta.url), 'utf8');
  const attention = source.match(/private func joinAttention\([\s\S]*?\n    }/)?.[0] || '';
  assert.match(attention, /!NSApp\.isActive/);
  assert.match(attention, /NSApp\.requestUserAttention\(\.criticalRequest\)/);
  assert.doesNotMatch(attention, /activate|makeKeyAndOrderFront/);
  assert.match(source, /applicationDidBecomeActive[\s\S]*?cancelJoinAttention/);
  assert.match(source, /NSApp\.cancelUserAttentionRequest/);
  assert.match(source, /"join-requests"/);
  assert.match(source, /"● "/);
  assert.match(source, /phones\.isEmpty[\s\S]*?cancelJoinAttention/);
  const main = await fs.readFile(new URL('../runtime/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /onJoinRequests: createJoinAttention/);
  assert.match(main, /process\.stdout\.write\(line\)/);
});
