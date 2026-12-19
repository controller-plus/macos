import "./support/reserved-ports.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { installXboxDriver, launchXboxDriverInstaller } from '../runtime/windows-driver.mjs';

test('installer never launches on other platforms or with modified bundled bytes', async () => {
  let reads = 0, launches = 0;
  const asset = async () => { reads++; return Buffer.from('modified'); };
  const spawnProcess = () => { launches++; throw new Error('must not execute'); };
  await assert.rejects(installXboxDriver({ asset, platform: 'darwin', spawnProcess }), /Windows/);
  assert.equal(reads, 0);
  await assert.rejects(installXboxDriver({ asset, platform: 'win32', spawnProcess }), /integrity/);
  assert.equal(launches, 0);
});

test('elevated installer invocation keeps paths out of PowerShell source and accepts reboot exit codes', async () => {
  const file = "C:\\Users\\A 'name;$(Get-Process)\\driver.exe";
  for (const exitCode of [0, 1641, 3010]) {
    let calls = 0;
    const result = await launchXboxDriverInstaller(file, {
      platform: 'win32',
      spawnProcess: (command, args, options) => {
        calls++;
        assert.match(command, /\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/);
        assert(args.includes('-NoProfile'));
        const script = Buffer.from(args.at(-1), 'base64').toString('utf16le');
        assert(script.includes('-Verb RunAs'));
        assert(script.includes('-Wait -PassThru'));
        assert(script.includes('$env:CONTROLLER_PLUS_DRIVER_INSTALLER'));
        assert(!script.includes(file));
        assert.equal(options.shell, false);
        assert.equal(options.env.CONTROLLER_PLUS_DRIVER_INSTALLER, file);
        const child = new EventEmitter();
        queueMicrotask(() => child.emit('exit', exitCode));
        return child;
      },
    });
    assert.equal(calls, 1);
    assert.equal(result.restartRequired, exitCode !== 0);
  }
});

test('installer process failure and cancellation are not reported as success', async () => {
  for (const error of [new Error('spawn failed'), 1, null]) {
    await assert.rejects(launchXboxDriverInstaller('C:\\driver.exe', {
      platform: 'win32',
      spawnProcess: () => {
        const child = new EventEmitter();
        queueMicrotask(() => error instanceof Error ? child.emit('error', error) : child.emit('exit', error));
        return child;
      },
    }));
  }
});
