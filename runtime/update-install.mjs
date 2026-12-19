import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { constants } from 'node:fs';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { updateSource } from './update-network.mjs';
import brand from './brand.json' with { type: 'json' };
import { SH_HELPER, PS_HELPER } from './update-helpers.mjs';
const exec = promisify(execFile);
export const command = (file, args) => exec(file, args, { encoding: 'utf8', timeout: 30000, maxBuffer: 1024 * 1024, windowsHide: true });
const inside = (child, parent) => child === parent || child.startsWith(parent + path.sep);
const portableFiles = new Set(['controller-plus', 'controller-plus.exe', 'build.json', 'LICENSE.md', 'NODE-LICENSE.txt', 'THIRD-PARTY-NOTICES.txt', 'README.txt']);
function sameBuild(info, build) {
  if (!info || info.version !== build.version || info.target !== build.target || info.channel !== 'direct') throw new Error('build_metadata_mismatch');
}
async function jsonFile(file, io = fs) {
  const st = await io.lstat(file);
  if (!st.isFile() || st.isSymbolicLink() || st.size > 65536) throw new Error('invalid_build_metadata');
  return JSON.parse(await io.readFile(file, 'utf8'));
}
export async function privateDirectory(directory, { io = fs, platform = process.platform, run = command } = {}) {
  await io.chmod(directory, 0o700);
  if (platform === 'win32') {
    const { stdout } = await run('whoami.exe', ['/user', '/fo', 'csv', '/nh']);
    const sid = stdout.match(/\bS-1-(?:\d+-){1,14}\d+\b/)?.[0];
    if (!sid) throw new Error('private_directory_unavailable');
    await run('icacls.exe', [directory, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`]);
  }
}
// The parent staging directory stays private. Its replacement must be usable by other
// accounts once moved into place. Set these modes before the final signature verification.
export async function normalizeReplacement(root, { io = fs } = {}) {
  const stat = await io.lstat(root);
  if (stat.isSymbolicLink()) throw new Error('unsafe_replacement_file');
  if (stat.isDirectory()) {
    for (const name of await io.readdir(root)) await normalizeReplacement(path.join(root, name), { io });
    await io.chmod(root, 0o755);
  } else if (stat.isFile()) {
    await io.chmod(root, stat.mode & 0o111 ? 0o755 : 0o644);
  } else throw new Error('unsafe_replacement_file');
}
export async function inspectInstall({ build, execPath = process.execPath, platform = process.platform, stateDirectory, io = fs }) {
  const executable = await io.realpath(execPath);
  let install = path.dirname(executable);
  if (platform === 'darwin') {
    install = path.dirname(path.dirname(install));
    if (!install.endsWith('.app') || executable !== path.join(install, 'Contents/Resources/controller-plus-core')) throw new Error('app_bundle_required');
  }
  if (install === path.parse(install).root || install === os.homedir()) throw new Error('unsafe_install_directory');
  const realState = await io.realpath(stateDirectory);
  if (inside(realState, install) || inside(install, realState)) throw new Error('state_inside_install');
  const metadata = path.join(install, platform === 'darwin' ? 'Contents/Resources/build.json' : 'build.json');
  sameBuild(await jsonFile(metadata, io), build);
  if (platform !== 'darwin') {
    for (const name of await io.readdir(install)) {
      if (!portableFiles.has(name) || !(await io.lstat(path.join(install, name))).isFile()) throw new Error('unexpected_install_files');
    }
  }
  await io.access(install, constants.W_OK);
  await io.access(path.dirname(install), constants.W_OK);
  return install;
}
async function executableFile(file, target, io) {
  const st = await io.lstat(file);
  if (!st.isFile() || st.isSymbolicLink() || st.size < 64) throw new Error('missing_update_executable');
  const handle = await io.open(file, 'r'); const bytes = Buffer.alloc(4096);
  try { await handle.read(bytes, 0, bytes.length, 0); } finally { await handle.close(); }
  const arch = target.endsWith('arm64') ? 'arm64' : 'x64';
  if (target.startsWith('darwin-')) {
    if (bytes.readUInt32LE(0) !== 0xfeedfacf || bytes.readUInt32LE(4) !== (arch === 'arm64' ? 0x100000c : 0x1000007)) throw new Error('wrong_executable_target');
  } else if (target.startsWith('linux-')) {
    if (bytes.subarray(0, 4).toString('hex') !== '7f454c46' || bytes[4] !== 2 || bytes[5] !== 1 || bytes.readUInt16LE(18) !== (arch === 'arm64' ? 183 : 62)) throw new Error('wrong_executable_target');
  } else {
    const pe = bytes.readUInt32LE(60);
    if (bytes.toString('ascii', 0, 2) !== 'MZ' || pe > bytes.length - 6 || bytes.readUInt32LE(pe) !== 0x4550 || bytes.readUInt16LE(pe + 4) !== 0x8664) throw new Error('wrong_executable_target');
  }
  if (!target.startsWith('win-') && !(st.mode & 0o111)) throw new Error('not_executable');
}
export async function validateUnpacked({ root, offer, install, platform = process.platform, io = fs, run = command }) {
  const build = { ...offer, channel: 'direct' };
  sameBuild(await jsonFile(path.join(root, 'build.json'), io), build);
  if (platform !== 'darwin') {
    for (const name of await io.readdir(root)) if (!portableFiles.has(name)) throw new Error('unexpected_update_files');
    await executableFile(path.join(root, platform === 'win32' ? 'controller-plus.exe' : 'controller-plus'), offer.target, io);
    return root;
  }
  const bundle = path.join(root, 'Controller+.app');
  sameBuild(await jsonFile(path.join(bundle, 'Contents/Resources/build.json'), io), build);
  await executableFile(path.join(bundle, 'Contents/Resources/controller-plus-core'), offer.target, io);
  await executableFile(path.join(bundle, 'Contents/MacOS/controller-plus'), offer.target, io);
  const plist = async app => JSON.parse((await run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path.join(app, 'Contents/Info.plist')])).stdout);
  const current = await plist(install), next = await plist(bundle);
  if (!current.CFBundleIdentifier || next.CFBundleIdentifier !== current.CFBundleIdentifier || next.CFBundleShortVersionString !== offer.version || next.CFBundleExecutable !== 'controller-plus' || next.CFBundlePackageType !== 'APPL') throw new Error('bundle_metadata_mismatch');
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle]);
  const team = async app => {
    const result = await run('/usr/bin/codesign', ['-d', '--verbose=4', app]);
    return (result.stderr + '\n' + result.stdout).match(/^TeamIdentifier=(.+)$/m)?.[1]?.trim();
  };
  const oldTeam = await team(install), newTeam = await team(bundle);
  if (oldTeam && oldTeam !== 'not set' && newTeam !== oldTeam) throw new Error('signing_team_mismatch');
  return bundle;
}
export function installPlan({ platform, install, staged, work, result, corePid, appPid = 0, env = {}, headless = false }) {
  if (!Number.isSafeInteger(corePid) || corePid < 1 || !Number.isSafeInteger(appPid) || appPid < 0) throw new Error('invalid_update_pid');
  const paths = platform === 'win32' ? path.win32 : path.posix;
  for (const p of [install, staged, work, result]) if (typeof p !== 'string' || !paths.isAbsolute(p) || p.includes('\0')) throw new Error('invalid_update_path');
  const backup = paths.join(work, 'previous');
  const args = [install, staged, backup, work, result, String(corePid), String(appPid)];
  if (platform === 'win32') return { script: PS_HELPER, name: 'install.ps1', command: 'powershell.exe', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', paths.join(work, 'install.ps1'), ...args, headless ? 'headless' : 'normal'] };
  if (!['darwin', 'linux'].includes(platform)) throw new Error('unsupported_update_platform');
  const launch = [];
  if (platform === 'darwin') {
    // open's environment flags keep explicitly configured ports and state across a restart.
    for (const key of ['CONTROLLER_PLUS_PORT', 'CONTROLLER_PLUS_TLS_PORT', 'CONTROLLER_PLUS_STATE_DIR', 'CONTROLLER_PLUS_REMOTE', 'CONTROLLER_PLUS_NO_PAIRINGS', 'CONTROLLER_PLUS_UPDATE_TEST', 'CONTROLLER_PLUS_UPDATE_TEST_URL']) {
      if (typeof env[key] === 'string') launch.push('--env', key + '=' + env[key]);
    }
    if (updateSource(brand.publicBaseURL, env).test) launch.push('--args', '--update-test-headless');
  } else if (headless) launch.push('--headless', '--json');
  return { script: SH_HELPER, name: 'install.sh', command: '/bin/sh', args: [paths.join(work, 'install.sh'), ...args, platform, ...launch] };
}
export async function handoff(options, { io = fs, spawnProcess = spawn } = {}) {
  const plan = installPlan(options);
  await io.writeFile(path.join(options.work, plan.name), plan.script, { flag: 'wx', mode: 0o700 });
  const log = await io.open(path.join(options.work, 'install.log'), 'wx', 0o600);
  let child;
  try {
    child = spawnProcess(plan.command, plan.args, { detached: true, stdio: ['ignore', log.fd, log.fd], windowsHide: true, cwd: path.parse(options.work).root, env: options.env });
    await new Promise((resolve, reject) => { child.once('error', reject); child.once('spawn', resolve); });
    child.unref();
    // Do not quit the app until the helper has parsed its script and begun waiting for us.
    for (let i = 0; i < 100; i++) {
      if (await io.stat(path.join(options.work, 'ready')).catch(() => null)) return child.pid;
      if (child.exitCode !== null) throw new Error('update_helper_stopped');
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    child.kill(); throw new Error('update_helper_timeout');
  } finally { await log.close(); }
}
