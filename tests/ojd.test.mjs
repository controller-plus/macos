import "./support/reserved-ports.mjs";
// Keep test listeners in the reserved local 47xxx range.
let nextTestPort = 47300;
const testPort = () => nextTestPort++;
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { WebSocket } from 'ws';
import { createCompanion } from '../runtime/bridge.mjs';
import { Session } from '../runtime/sdk/src/client.mjs';
import { findOjd, ojdFrame, ojdRumble, createOjdGamepads } from '../runtime/ojd.mjs';

const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const buttons = (pressed = {}) => Array.from({ length: 16 }, (_, i) => pressed[i] ?? 0);

function fakeSpawn() {
  const calls = [];
  const spawnProcess = (file, args, options) => {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.lines = [];
    child.stdin.setEncoding('utf8');
    child.stdin.on('data', (chunk) => child.lines.push(...chunk.split('\n').filter(Boolean)));
    calls.push({ file, args, options, child });
    return child;
  };
  return { calls, spawnProcess };
}

test('frames use OpenJoystickDriver names; neutral controls are omitted', () => {
  assert.deepEqual(ojdFrame([0, 0, 0, 0], buttons()), {});
  assert.deepEqual(
    ojdFrame([-1, 0.5, 0, -0.25], buttons({ 0: 1, 3: 1, 5: 1, 6: 0.4, 7: 1, 9: 1, 11: 1, 12: 1, 15: 1 })),
    {
      buttons: ['South', 'North', 'RightShoulder', 'Start', 'RightStickClick'],
      dpad: ['DpadUp', 'DpadRight'],
      axes: { LeftStickX: -1, LeftStickY: 0.5, RightStickY: -0.25, LeftTrigger: 0.4, RightTrigger: 1 },
    },
  );
  assert.deepEqual(ojdFrame([9, NaN, 0, 0], buttons({ 6: 2 })), { axes: { LeftStickX: 1, LeftTrigger: 1 } });
});

test('rumble lines become 0..1 motor levels; other lines are ignored', () => {
  assert.deepEqual(
    ojdRumble('{"apiVersion":"openjoystickdriver/v1alpha1","kind":"RumbleCommand","type":"SetRumble","intensities":{"lowFrequency":65535,"highFrequency":32768,"leftTrigger":0,"rightTrigger":0,"leftHaptic":0,"rightHaptic":0},"durationMilliseconds":200}'),
    { low: 1, high: 32768 / 65535 },
  );
  assert.deepEqual(ojdRumble('{"kind":"RumbleCommand","type":"StopRumble"}'), { low: 0, high: 0 });
  assert.equal(ojdRumble('Started the virtual gamepad.'), null);
  assert.equal(ojdRumble('{"kind":"Status"}'), null);
});

test('finds the ojd link or the app, and honours CONTROLLER_PLUS_OJD', () => {
  const have = (...files) => (file) => files.includes(file);
  assert.equal(findOjd({ env: { PATH: '/bin:/usr/local/bin' }, exists: have('/usr/local/bin/ojd'), home: '/Users/x' }), '/usr/local/bin/ojd');
  assert.equal(
    findOjd({ env: { PATH: '' }, exists: have('/Applications/OpenJoystickDriver.app/Contents/MacOS/OpenJoystickDriver'), home: '/Users/x' }),
    '/Applications/OpenJoystickDriver.app/Contents/MacOS/OpenJoystickDriver',
  );
  assert.equal(findOjd({ env: { CONTROLLER_PLUS_OJD: '/missing' }, exists: have('/usr/local/bin/ojd') }), null);
  assert.equal(findOjd({ env: { PATH: '' }, exists: have(), home: '/Users/x' }), null);
});

test('one feed per phone: lines, rumble, removal, exit and the four-feed limit', async () => {
  const { calls, spawnProcess } = fakeSpawn();
  const frames = [];
  const pads = createOjdGamepads({ executable: '/usr/local/bin/ojd', emit: (f) => frames.push(f), spawnProcess });
  pads.handle({ type: 'input', player: 0, axes: [0, 0, 0, 0], buttons: buttons({ 0: 1 }) });
  pads.handle({ type: 'input', player: 0, axes: [0, 0, 0, 0], buttons: buttons({ 0: 1 }) });
  pads.handle({ type: 'neutral', player: 0 });
  await wait();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, ['virtual', 'feed', '--as', 'sdl-compatible', '--json']);
  assert.equal(calls[0].options.argv0, 'ojd');
  assert.deepEqual(calls[0].child.lines, ['{"buttons":["South"]}', '{}']);
  assert.deepEqual(frames.shift(), { type: 'device', player: 0, created: true });
  calls[0].child.stdout.write('{"kind":"RumbleCommand","type":"SetRumble","intensities":{"lowFrequency":0,"highFrequency":65535}}\n');
  await wait();
  assert.deepEqual(frames.shift(), { type: 'rumble', player: 0, low: 0, high: 1 });
  pads.handle({ type: 'remove', player: 0 });
  assert.equal(calls[0].child.stdin.writableEnded, true);
  calls[0].child.emit('exit', 0);
  assert.deepEqual(frames.splice(0), [{ type: 'rumble', player: 0, low: 0, high: 0 }, { type: 'device', player: 0, created: false }]);
  pads.handle({ type: 'input', player: 1, axes: [0, 0, 0, 0], buttons: buttons() });
  calls[1].child.emit('exit', 1); // OpenJoystickDriver not running.
  assert.equal(frames.at(-1).code, 'gamepad_create_failed');
  for (const player of [2, 3, 4, 5, 6]) pads.handle({ type: 'input', player, axes: [0, 0, 0, 0], buttons: buttons() });
  assert.equal(calls.length, 6); // players 2-5 run; the fifth live feed (player 6) is refused
  assert.equal(frames.at(-1).code, 'gamepad_create_failed');
  assert.match(frames.at(-1).message, /four/);
  pads.close();
});

test('Mac saves no choice over the phone but maps keys while its entitlement is pending', async (t) => {
  const handled = [];
  let emitToBridge;
  const app = createCompanion({
    port: testPort(), host: '127.0.0.1', asset: async () => Buffer.from('test'), startHelper: false,
    gamepadFallback: (emit) => { emitToBridge = emit; return { name: 'OpenJoystickDriver', handle: (m) => handled.push(m), close() {} }; },
  });
  const address = await app.listen();
  t.after(() => app.close());
  app.helperMessage({ type: 'capabilities', gamepadBackend: 'CoreHID', gamepadEntitled: false, os: 'macOS' });
  const q = new URL(address.joinURL), hash = new URLSearchParams(q.hash.slice(1));
  const phone = new Session({ endpoint: `ws://127.0.0.1:${address.port}/ws`, room: app.room, token: hash.get('token'), WebSocketImpl: WebSocket, reconnect: false });
  await phone.connect();
  t.after(() => phone.close());
  phone.input({ axes: [0.5, 0, 0, 0], buttons: buttons({ 1: 1 }) }, true);
  await wait(60);
  const input = handled.find((m) => m.type === 'input');
  assert.equal(input, undefined, 'native gamepad mode is temporarily disabled on Mac');
  assert.equal(app.seats.get(phone.playerId).profile.presetId, undefined);
  assert.equal(app.view(app.seats.get(phone.playerId)).captions['face.south'], 'Space');
  app.helperMessage({type:'capabilities',os:'macOS',gamepadEntitled:true,gamepadAvailable:true});
  phone.input({axes:[0,0,0,0],buttons:buttons({1:1})},true);
  await wait(40);
  assert.ok(handled.some(m=>m.type==='input'), 'saved gamepad mode returns when available');
});

test('a hid_unavailable error switches to the fallback too', async (t) => {
  const handled = [];
  const app = createCompanion({
    port: testPort(), host: '127.0.0.1', asset: async () => Buffer.from('test'), startHelper: false,
    gamepadFallback: () => ({ name: 'OpenJoystickDriver', handle: (m) => handled.push(m), close() {} }),
  });
  await app.listen();
  t.after(() => app.close());
  app.helperMessage({ type: 'error', code: 'hid_unavailable', message: 'no entitlement' });
  const q = new URL(app.qrLink()), hash = new URLSearchParams(q.hash.slice(1));
  const phone = new Session({ endpoint: `ws://127.0.0.1:${q.port || new URL(app.qrLink()).port}/ws`, room: app.room, token: hash.get('token'), WebSocketImpl: WebSocket, reconnect: false });
  await phone.connect();
  t.after(() => phone.close());
  phone.input({ axes: [0, 0, 0, 0], buttons: buttons({ 0: 1 }) }, true);
  await wait(60);
  assert.ok(handled.some((m) => m.type === 'input' && m.buttons[0] === 1));
});
