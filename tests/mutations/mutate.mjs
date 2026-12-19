#!/usr/bin/env node
// Desktop counterpart of mutate.py for environments restricted to Node.
// Preserve the 35 native behavioral reversions and add SDK-hook regressions.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const work = path.resolve(process.env.MUTATION_WORK || path.join(repo, 'tests/desktop-hooks-evidence/mutation-work'));
const evidence = path.resolve(process.env.MUTATION_EVIDENCE || path.join(work, 'evidence'));
const scratch = path.join(work, 'macos');
const args = process.argv.slice(2);
if (args[0] === 'desktop') args.shift();
const options = {};
while (args.length) {
  const name = args.shift();
  if (!['--only', '--seed'].includes(name) || !args.length) throw Error('Usage: node tests/mutations/mutate.mjs [desktop] [--only NAME,...] [--seed 1..3000]');
  options[name.slice(2)] = args.shift();
}
if (options.seed && (!/^\d+$/.test(options.seed) || +options.seed < 1 || +options.seed > 3000)) throw Error('Seed must be 1..3000');
if (scratch === repo || repo.startsWith(scratch + path.sep)) throw Error('Scratch directory must not contain the worktree');
const hash = value => createHash('sha256').update(value).digest('hex');
const change = (text, before, after) => {
  if (!text.includes(before)) throw Error('Mutation anchor missing: ' + before);
  return text.replace(before, () => after);
};
const r = fs.readFileSync(path.join(repo, 'runtime/remote.mjs'), 'utf8');
const b = fs.readFileSync(path.join(repo, 'runtime/bridge.mjs'), 'utf8');
const variants = new Map();
const add = (name, source, steps, tests) => {
  let mutant = source === 'remote' ? r : b;
  for (const [before, after] of steps) mutant = change(mutant, before, after);
  const original = source === 'remote' ? r : b;
  if (mutant === original) throw Error('No-op mutation: ' + name);
  variants.set(name, { file: `runtime/${source}.mjs`, original, mutant, tests });
};
add('r11-begin-proves-identity', 'remote', [['const activating = !ordered.active;', 'const activating = !ordered.active; if (payload?.begin) owner.packetIdentity = true;']]);
// Reproduce epoch-based unpinning before the new admission check can reject it.
add('r11-epoch-unpins', 'remote', [['owner.peers.add(meta);', 'owner.peers.add(meta); if (epoch) owner.socketOnly = false;']]);
add('r11-activation-unpins', 'remote', [['ordered.active = true;', 'ordered.active = true; owner.socketOnly = false; owner.packetIdentity = true;']]);
add('r11-new-incarnation-keeps-pin', 'remote', [['retireConnection(key(playerId));\n      if (active(playerId)) connection(key(playerId));', 'const pinned = connections.get(key(playerId))?.socketOnly;\n      retireConnection(key(playerId));\n      if (active(playerId)) connection(key(playerId)).socketOnly = pinned;']]);
add('r11-orphan-sequence-proves-identity', 'remote', [['!epochText(frame.inputEpoch) || ', '']]);
add('r4-fence-transition-count', 'remote', [['return changes.map(edge => ordered.apply(edge));', 'return [...changes, ...changes].map(edge => ordered.apply(edge));']]);
add('r6-fence-peer-owner', 'remote', [['link !== expectedPeer || ', '']]);
add('r4-peer-begin-activates', 'remote', [['if (link || payload?.begin !== true', 'if (payload?.begin !== true']]);
add('r7-candidate-disposal', 'bridge', [['const discardHandoff = p => settleHandoff(p, "dispose");', 'const discardHandoff = p => false;']]);
add('r4-analog-overwrites-buttons', 'remote', [['return this.snapshot(seq, input);', 'return this.snapshot(seq, input, { full: true });']]);
add('r5-snapshot-value-validation', 'remote', [['![...input.axes, ...input.buttons].every(v => typeof v === "number" && Number.isFinite(v))', 'false']]);
add('r10-legacy-json-promotion', 'remote', [
  ['        if (!owner.packetIdentity && !seamless) return;', '        /* unidentified peer promoted */'],
  ['activating && !owner.packetIdentity && !owner.socketOnly', 'false'],
  ['if (next === "open" && owner.socketOnly && !seamless) return void link.close(true);', '/* legacy peer promoted */'],
]);
add('oracle-desktop-transition-count', 'remote', [['for (const edge of changes) on.input(key(id), ordered.apply(edge));', 'for (const edge of [...changes, ...changes]) on.input(key(id), ordered.apply(edge));']]);
add('r4-peer-before-activation', 'remote', [['if (ordered && !ordered.active) return;', '/* peer input admitted before activation */']]);
add('r4-contiguous-revisions', 'remote', [
  ['if (edge.revision !== next + 1) return null;', '/* missing button predecessor admitted */'],
  ['changes.push(edge); next++;', 'changes.push(edge); next = edge.revision;'],
]);
add('r5-button-value-validation', 'remote', [["!edge.buttons.every(x => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 1)", 'false']]);
add('r5-input-expiry', 'bridge', [['activity.age > activity.window || activity.owner?.readyState !== 1', 'activity.owner?.readyState !== 1']]);
add('r7-peer-disposal', 'remote', [
  ['previous?.peer?.close(false);', '/* peer owner leaked on retirement */'],
  ['if (next === "failed") link.close(false);', '/* failed native peer retained after SDK disposal */'],
  ['const state = link.onState;', 'link.close = () => {};\n      const state = link.onState;'],
]);
add('r9-same-link-contract', 'remote', [['if (epoch !== previous || !!frame.data.extensions?.includes("path-handoff") !== !!existing.offer.extensions?.includes("path-handoff")) return false;', '/* same link contract overwritten */']]);
add('r8-1-signal-validation', 'remote', [['!validPeerSignal(frame.data)', '!true']]);
add('r9-4-candidate-fields', 'remote', [['(c.sdpMid === undefined || c.sdpMid === null || typeof c.sdpMid === "string" && c.sdpMid.length <= 256)', 'true']]);
add('r8-2-shared-order', 'remote', [['return this.snapshot(inputSeq, input, { full: !this.active });', 'return this.snapshot(seq, input, { json: true, full: !this.active });']]);
add('r8-2-interrupted-peer', 'remote', [[' || !link.open || owner.socketOnly) return;', ') return;']]);
add('r8-2-legacy-retirement', 'remote', [['for (const meta of [...owner.peers]) if (!meta.seamless) meta.context.link.close(true);', '/* peer incorrectly retained */']]);
add('r8-3-candidate-freshness', 'bridge', [
  ['age: remote ? remote.age :', 'age: p.handoff ? clock() - p.lastInput : remote ? remote.age :'],
  ['p.wseq = seq;\n          p.wpacket', 'p.lastInput = clock();\n          p.wseq = seq;\n          p.wpacket'],
]);
add('r8-6-rejoin', 'bridge', [
  ['if (p?.handoff) abandonHandoff(p);', 'if (false && p?.handoff) abandonHandoff(p);'],
  ['if (p?.ws && !p.ws.remote) p.ws.close(4001, "Resumed");', 'if (false && p?.ws && !p.ws.remote) p.ws.close(4001, "Resumed");'],
]);
add('r8-7-native-refresh', 'bridge', [['        deliver(p);\n      }\n      if (!p.ws', '        /* native refresh suppressed */\n      }\n      if (!p.ws']]);
add('r9-1-json-recovery', 'bridge', [['if (p.neutral && !p.handoff) { directInput(p, p.jpacket); return; }', '/* JSON duplicate discarded after expiry */']]);
add('r9-1-binary-identity', 'bridge', [['if (!sameInput(input, p.wpacket)) return;', '/* changed binary duplicate accepted */']]);
add('r9-1-json-identity', 'bridge', [['if (!sameInput(input, p.jpacket)) return;', '/* changed JSON duplicate accepted */']]);
add('r9-1-remote-recovery', 'remote', [['return changed || recovered;', 'return changed;']]);
add('r9-1-remote-identity', 'remote', [['if (!changed && !(json ? sameInput(input, this.jsonPacket) : sameWireInput(input, this.packet))) return false;', '/* changed remote duplicate refreshes */']]);
add('r9-1-common-precision', 'remote', [['sameWireInput(input, this.packet)', 'sameInput(input, this.packet)']]);
add('r9-2-contract-replacement', 'remote', [
  ['} else {\n        owner.legacy = copyReceiver(null, receiver(key(playerId)));', '} else if (!old) {\n        owner.legacy = copyReceiver(null, receiver(key(playerId)));'],
  ['      owner.peer = current.link;', '      if (!epoch && old) meta.ordered = old;\n      owner.peer = current.link;'],
]);
add('r9-3-open-peer-fallback', 'remote', [['      const accepted = f.wire === 1 ?', '      if (f.wire !== 1 && f.inputSeq === undefined && owner.peer?.open) return;\n      const accepted = f.wire === 1 ?']]);

const hookTests = ['tests/review-feedback-stop.test.mjs', 'tests/review-json-session.test.mjs', 'tests/review-same-route.test.mjs', 'tests/desktop-hooks.test.mjs'];
add('hooks-stop-feedback', 'remote', [['      if (frame.mode === "stop") return room.stopFeedback(pid, frame.channel);', '/* motor stop dropped */']], hookTests);
add('hooks-json-sdk-pinned', 'remote', [
  ['for (const meta of [...owner.peers]) if (!meta.seamless) meta.context.link.close(true);', 'for (const meta of [...owner.peers]) meta.context.link.close(true);'],
], hookTests);
add('hooks-same-route-ownership', 'remote', [
  ['r.on("active-link", ({ playerId, current }) => {', 'r.on("active-link", ({ playerId, previous, current }) => {\n      if (previous && current && previous.link.route === current.link.route) return;'],
], hookTests);
add('hooks-eager-candidate-epoch', 'remote', [
  ['      const meta = { context, seamless, epoch, ordered: null };', '      const meta = { context, seamless, epoch, ordered: null };\n      if (epoch && seamless) owner.ordered = copyReceiver(epoch, receiver(key(id)));'],
], hookTests);
add('hooks-stop-result-lost', 'bridge', [
  ['return remoteCtl?.feedback(rid, frame) ?? false;', 'remoteCtl?.feedback(rid, frame);'],
], ['tests/reviewer-stop-backpressure.test.mjs']);
add('hooks-stop-retry-lost', 'bridge', [
  ['    retryRumbleStops();\n    for (const p of seats.values())', '    /* refused stops discarded */\n    for (const p of seats.values())'],
], ['tests/reviewer-stop-backpressure.test.mjs']);
add('hooks-stop-resume-old-facade', 'bridge', [
  ['      const seat = queued.remote ? remoteSeat(target) : null;\n      const ws = queued.remote ? [seat?.ws, seat?.handoff?.ws].find(socket => socket?.remote && socket.rid === target) : queued;\n      if (queued.remote && seat && (!ws || ws.readyState !== 1)) continue;',
    '      const ws = queued;'],
], ['tests/feedback-resume-stop.test.mjs']);
add('hooks-socket-policy-after-promotion', 'remote', [
  ['        if (next === "open" && owner.socketOnly && !seamless) return void link.close(true);\n', ''],
  ['        if (next === "open" && !seamless) context.activateLegacy();', '        if (next === "open" && !seamless) context.activateLegacy();\n        if (next === "open" && owner.socketOnly && !seamless) return void link.close(true);'],
], ['tests/reviewer-pinned-owner.test.mjs']);
add('hooks-pending-json-handshake-lost', 'remote', [
  ['if (bytes.length <= 65536 && active(id)) {', 'if (bytes.length <= 65536 && active(id) && context.isActive()) {'],
], ['tests/reviewer-binary-handshake.test.mjs']);

const selected = options.only ? options.only.split(',') : [...variants.keys()];
for (const name of selected) if (!variants.has(name)) throw Error('Unknown mutation: ' + name);
fs.mkdirSync(evidence, { recursive: true });
fs.mkdirSync(path.join(work, 'system-tmp'), { recursive: true });
fs.rmSync(scratch, { recursive: true, force: true });
fs.mkdirSync(scratch, { recursive: true });
fs.cpSync(path.join(repo, 'runtime'), path.join(scratch, 'runtime'), { recursive: true });
fs.mkdirSync(path.join(scratch, 'tests'));
for (const name of fs.readdirSync(path.join(repo, 'tests'))) {
  if (name === 'desktop-hooks-evidence') continue;
  fs.cpSync(path.join(repo, 'tests', name), path.join(scratch, 'tests', name), { recursive: true });
}
fs.symlinkSync(fs.realpathSync(path.join(repo, 'node_modules')), path.join(scratch, 'node_modules'));
const results = {}, baselines = {};
const execute = (name, { file, original, mutant, tests }) => {
  const target = path.join(scratch, file), log = path.join(evidence, `macos-${name}.log`);
  fs.writeFileSync(target, mutant);
  const output = fs.openSync(log, 'w');
  const env = { ...process.env, TMPDIR: path.join(work, 'system-tmp') };
  delete env.UPGRADE_SEED;
  if (options.seed) env.UPGRADE_SEED = options.seed;
  let completed;
  try {
    completed = spawnSync(process.execPath, ['--import', path.join(scratch, 'tests/support/reserved-ports.mjs'),
      '--test', '--test-concurrency=1', ...(tests || ['tests/upgrade-model.test.mjs']).map(file => path.join(scratch, file))], { cwd: scratch, env, stdio: ['ignore', output, output] });
  } finally { fs.closeSync(output); fs.writeFileSync(target, original); }
  const text = fs.readFileSync(log, 'utf8'), seed = /UPGRADE_SEED=(\d+)/.exec(text);
  const record = { platform: 'macos', mutation: name, exit: completed.status, log,
    source_sha256: hash(original), mutant_sha256: hash(mutant),
    model_sha256: hash(fs.readFileSync(path.join(scratch, 'tests/upgrade-model.test.mjs'))) };
  if (name === 'baseline') {
    record.passed = completed.status === 0; record.failure_seed = seed ? +seed[1] : null;
    baselines['macos/baseline'] = record;
    fs.writeFileSync(path.join(evidence, 'baselines.json'), JSON.stringify(baselines, null, 2) + '\n');
    console.log('macos baseline', record.passed ? 'PASS' : 'FAIL');
    return record.passed;
  }
  record.caught = completed.status !== null && completed.status !== 0 && (tests || seed !== null) && /ERR_ASSERTION/.test(text);
  if (tests) record.tests = tests;
  record.seed = seed ? +seed[1] : null;
  results['macos/' + name] = record;
  fs.writeFileSync(path.join(evidence, 'results.json'), JSON.stringify(results, null, 2) + '\n');
  console.log('macos', name, record.caught ? 'CAUGHT' : 'MISSED OR HARNESS ERROR', record.seed);
  return record.caught;
};
console.log('Evidence:', evidence);
if (!execute('baseline', { file: 'runtime/remote.mjs', original: r, mutant: r })) process.exit(1);
let ok = true;
for (const name of selected) ok = execute(name, variants.get(name)) && ok;
process.exitCode = ok ? 0 : 1;
