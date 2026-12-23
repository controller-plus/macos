// What the app must get through: a malformed request from the network, a request whose text
// arrives in pieces, a picture it cannot read, and an input helper that stops by itself.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {WebSocket} from 'ws';
import {createCompanion} from '../runtime/bridge.mjs';
import {Session} from '../runtime/sdk/src/client.mjs';

let nextPort = 47600;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, what, ms = 4000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(10)) if (check()) return;
  assert.fail('Timed out: ' + what);
}
async function setup(t, options = {}) {
  const app = createCompanion({port: nextPort++, host: '127.0.0.1', asset: async () => Buffer.from('test'), startHelper: false, ...options});
  const address = await app.listen(), sockets = [];
  t.after(async () => { for (const socket of sockets) socket.destroy(); await app.close(); });
  return {app, address, sockets};
}
async function phone(t, {app, address}) {
  const token = new URLSearchParams(new URL(address.joinURL).hash.slice(1)).get('token');
  const session = new Session({endpoint: `ws://127.0.0.1:${address.port}/ws`, room: app.room, token, WebSocketImpl: WebSocket, reconnect: false});
  await session.connect();
  t.after(() => session.close());
  return session;
}

test('malformed and reset WebSocket requests never end the app', {timeout: 6000}, async t => {
  const c = await setup(t);
  // An error nobody handles would be uncaught here, and the runner fails the file for it.
  const ask = (address, host, reset) => new Promise(resolve => {
    const socket = net.connect(c.address.port, '127.0.0.1', () => {
      socket.write(`GET ${address} HTTP/1.1\r\nHost: ${host}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\n\r\n`);
      if (reset) socket.resetAndDestroy();
    });
    socket.on('error', () => {});
    socket.on('close', () => setTimeout(resolve, 30));
    c.sockets.push(socket);
  });
  const own = '127.0.0.1:' + c.address.port;
  for (const [address, host] of [['//', own], ['//[', own], ['/ws', 'bad host'], ['/ws', '127.0.0.1:99999'], ['/other', own]]) {
    await ask(address, host);
    await ask(address, host, true);
  }
  await phone(t, c);
  assert.equal([...c.app.seats.values()].filter(seat => seat.ws).length, 1, 'a real phone still joins');
});

test('a saved name keeps every character when its request arrives in pieces', async t => {
  const c = await setup(t), name = 'Yayın ışığı 配信';
  const deck = Buffer.from(JSON.stringify({name, pages: [{name: 'Sayfa', keys: []}]}));
  const cut = deck.indexOf(Buffer.from('配')) + 1; // inside a three-byte character
  const saved = await new Promise((resolve, reject) => {
    const request = http.request({host: '127.0.0.1', port: c.address.port, path: '/api/decks', method: 'POST',
      headers: {Authorization: 'Bearer ' + c.app.ownerToken, 'Content-Type': 'application/json', 'Content-Length': deck.length}}, response => {
      let text = '';
      response.setEncoding('utf8').on('data', part => { text += part; }).on('end', () => resolve(JSON.parse(text)));
    });
    request.on('error', reject);
    request.write(deck.subarray(0, cut));
    setTimeout(() => request.end(deck.subarray(cut)), 60);
  });
  assert.equal(saved.name, name);
});

test('a game picture the app cannot read gets an error answer and never ends the app', {skip: process.platform === 'win32' && 'needs a file without read permission'}, async t => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'controller-plus-recovery-'));
  t.after(() => fs.rm(folder, {recursive: true, force: true}));
  const locked = path.join(folder, 'locked.jpg'), open = path.join(folder, 'open.jpg');
  await fs.writeFile(locked, 'picture', {mode: 0o000}); await fs.writeFile(open, 'picture');
  const c = await setup(t, {readSteamLibrary: async () => [{appId: '10', name: 'Locked', art: locked}, {appId: '20', name: 'Open', art: open}]});
  const ask = id => fetch(`http://127.0.0.1:${c.address.port}/api/steam/art/${id}`, {headers: {Authorization: 'Bearer ' + c.app.ownerToken}, signal: AbortSignal.timeout(2000)});
  assert.equal((await ask(10)).status, 500);
  const picture = await ask(20);
  assert.deepEqual([picture.status, await picture.text()], [200, 'picture']);
});

test('an input helper that stops by itself starts again, and stays off after three restarts in a minute', async t => {
  let now = 100000;
  const started = [];
  const spawnHelper = () => {
    const child = new EventEmitter();
    Object.assign(child, {stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, sent: ''});
    child.kill = () => child.stop();
    child.stop = () => { if (child.exitCode === null) { child.exitCode = 1; child.emit('exit', 1); } };
    child.stdin.on('data', data => { child.sent += data; }).on('finish', () => child.stop());
    child.say = frame => child.stdout.write(JSON.stringify(frame) + '\n');
    started.push(child);
    return child;
  };
  const c = await setup(t, {startHelper: true, helper: '/fixture/helper', spawnHelper, clock: () => now});
  const ready = child => {
    child.say({type: 'system-reset', reason: 'startup', enabled: false});
    child.say({type: 'capabilities', os: 'Test', gamepadAvailable: true, systemEnabled: true, supportedKeys: []});
  };
  ready(started[0]);
  const p = await phone(t, c);
  await until(() => c.app.getBackend().phase === 'ready', 'the first helper is ready');
  const press = down => p.input({axes: [0, 0, 0, 0], buttons: Object.assign(Array(16).fill(0), {0: down ? 1 : 0})}, true);
  press(true);
  await until(() => /"type":"input"/.test(started[0].sent), 'a press reaches the first helper');
  // It stops in the middle of play. The phone keeps its place and its next press works.
  started[0].stop();
  assert.equal(c.app.getBackend().phase, 'starting');
  await until(() => started.length === 2, 'a second helper');
  ready(started[1]);
  await until(() => c.app.getBackend().phase === 'ready', 'the second helper is ready');
  assert.equal([...c.app.seats.values()].filter(seat => seat.ws).length, 1, 'the phone never left');
  press(false); press(true);
  await until(() => /"type":"input"/.test(started[1].sent), 'the next press reaches the second helper');
  // Two more stops within the minute, then it stays off.
  started[1].stop(); await until(() => started.length === 3, 'a third helper');
  started[2].stop(); await until(() => started.length === 4, 'a fourth helper');
  started[3].stop();
  assert.equal(c.app.getBackend().phase, 'stopped', 'four stops in a minute: it cannot run here now');
  await pause(300);
  assert.equal(started.length, 4);
});

test('closing the app never starts another helper', async t => {
  const started = [];
  const spawnHelper = () => {
    const child = new EventEmitter();
    Object.assign(child, {stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, kill() {}});
    child.stdin.resume().on('finish', () => { child.exitCode = 0; child.emit('exit', 0); });
    started.push(child);
    return child;
  };
  const c = await setup(t, {startHelper: true, helper: '/fixture/helper', spawnHelper});
  started[0].exitCode = 1; started[0].emit('exit', 1); // stopped by itself, a restart is due
  await c.app.close();
  await pause(700);
  assert.equal(started.length, 1);
});
