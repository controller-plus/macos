#!/usr/bin/env python3
"""Replay behavioral reversions against the permanent seeded models in scratch copies.

Run from anywhere: python3 path/to/tests/mutations/mutate.py [desktop|android|ios|all]
Optional --only NAME and --seed N replay one mutation/seed. No worktree is mutated.
The default platform is this repository. All platforms run sequentially.
Sibling repositories may be selected with SOURCE_COPY_ROOT. Historical method
reversions are pinned to their pre-fix commits; no-op edits and compile errors
cannot count as catches. A 3,000-seed baseline must pass before each platform.
"""
from pathlib import Path
import argparse, hashlib, json, os, re, shutil, subprocess, sys, tempfile
HERE = Path(__file__).resolve().parent
REPO = next(p for p in HERE.parents if (p / '.git').exists())
SELF = 'macos' if (REPO/'runtime/remote.mjs').exists() else 'android' if (REPO/'app/src').exists() else 'ios'
SOURCE = Path(os.environ.get('SOURCE_COPY_ROOT', str(REPO.parent))).resolve()
REPOS = {p: REPO if p == SELF and 'SOURCE_COPY_ROOT' not in os.environ else SOURCE/p for p in ['macos','android','ios']}
WORK = Path(os.environ['MUTATION_WORK'] if 'MUTATION_WORK' in os.environ else tempfile.mkdtemp(prefix='controller-upgrade-mutations-')).resolve()
EVIDENCE = Path(os.environ.get('MUTATION_EVIDENCE', str(WORK/'evidence'))).resolve()
EVIDENCE.mkdir(parents=True, exist_ok=True)
WORK.mkdir(parents=True, exist_ok=True)
RESULTS = EVIDENCE / 'results.json'

def change(text, before, after, count=1):
    found = text.count(before)
    if found < count:
        raise ValueError(f'mutation anchor missing: {before[:100]!r} ({found})')
    return text.replace(before, after, count)

def body(text, marker):
    a = text.index(marker); z = text.index('{', a) + 1; depth = 1
    while depth:
        depth += (text[z] == '{') - (text[z] == '}'); z += 1
    return text[a:z]

def old(platform, revision, file):
    return subprocess.check_output(['git', '-C', str(REPOS[platform]), 'show', f'{revision}:{file}'], text=True)

def snapshot(platform):
    dest = WORK/platform
    if dest.exists(): shutil.rmtree(dest)
    repo = REPOS[platform]
    if not repo.is_dir(): raise ValueError(f'Missing {platform} repository: {repo}; set SOURCE_COPY_ROOT to their parent')
    dest.mkdir()
    if platform == 'macos':
        for name in ['runtime','tests']:
            shutil.copytree(repo/name, dest/name, symlinks=True)
        (dest/'node_modules').symlink_to((repo/'node_modules').resolve())
    elif platform == 'android':
        shutil.copytree(repo/'app/src', dest/'app/src', symlinks=True)
    else:
        for name in ['Sources','tests']:
            shutil.copytree(repo/name, dest/name, symlinks=True)
    return dest


def desktop_mutations(r, b):
    return {
      'r11-begin-proves-identity': ('runtime/remote.mjs', change(r, 'const activating = !ordered.active;', 'const activating = !ordered.active; if (payload?.begin) owner.packetIdentity = true;')),
      'r11-epoch-unpins': ('runtime/remote.mjs', change(r, 'owner.ordered = null;', 'owner.ordered = null; owner.socketOnly = false;')),
      'r11-activation-unpins': ('runtime/remote.mjs', change(r, 'ordered.active = true;', 'ordered.active = true; owner.socketOnly = false; owner.packetIdentity = true;')),
      'r11-new-incarnation-keeps-pin': ('runtime/remote.mjs', change(r, 'retireConnection(key(player.id));\n            if (active(player.id)) connection(key(player.id));', 'const pinned = connections.get(key(player.id))?.socketOnly;\n            retireConnection(key(player.id));\n            if (active(player.id)) connection(key(player.id)).socketOnly = pinned;')),
      'r11-orphan-sequence-proves-identity': ('runtime/remote.mjs', change(r, '!epochText(frame.inputEpoch) || ', '')),
      'r4-fence-transition-count': ('runtime/remote.mjs', change(r, 'return changes.map(edge => ordered.apply(edge));', 'return [...changes, ...changes].map(edge => ordered.apply(edge));')),
      'r6-fence-peer-owner': ('runtime/remote.mjs', change(r, 'link !== expectedPeer || ', '')),
      'r4-peer-begin-activates': ('runtime/remote.mjs', change(r, 'if (link || payload?.begin !== true', 'if (payload?.begin !== true')),
      'r7-candidate-disposal': ('runtime/bridge.mjs', change(b, 'const discardHandoff = p => settleHandoff(p, "dispose");', 'const discardHandoff = p => false;')),
      'r4-analog-overwrites-buttons': ('runtime/remote.mjs', change(r, 'return this.snapshot(seq, input);', 'return this.snapshot(seq, input, { full: true });')),
      'r5-snapshot-value-validation': ('runtime/remote.mjs', change(r, '![...input.axes, ...input.buttons].every(v => typeof v === "number" && Number.isFinite(v))', 'false')),
      'r10-legacy-json-promotion': ('runtime/remote.mjs', change(change(change(r, '        if (!owner.packetIdentity && !seamless) return;', '        /* unidentified peer promoted */'), 'activating && !owner.packetIdentity && !owner.socketOnly', 'false'), 'if (next === "open" && owner.socketOnly) link.close(true);', '/* legacy peer promoted */')),
      'oracle-desktop-transition-count': ('runtime/remote.mjs', change(r, 'for (const edge of changes) on.input(key(id), ordered.apply(edge));', 'for (const edge of [...changes, ...changes]) on.input(key(id), ordered.apply(edge));')),
      'r4-peer-before-activation': ('runtime/remote.mjs', change(r, 'if (ordered && !ordered.active) return;', '/* peer input admitted before activation */')),
      'r4-contiguous-revisions': ('runtime/remote.mjs', change(change(r, 'if (edge.revision !== next + 1) return null;', '/* missing button predecessor admitted */'), 'changes.push(edge); next++;','changes.push(edge); next = edge.revision;')),
      'r5-button-value-validation': ('runtime/remote.mjs', change(r, "!edge.buttons.every(x => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 1)", 'false')),
      'r5-input-expiry': ('runtime/bridge.mjs', change(b, 'activity.age > activity.window || activity.owner?.readyState !== 1', 'activity.owner?.readyState !== 1')),
      # The current SDK also closes failed links. Disable that shared disposal
      # seam to retain the historical resource-leak mutation's actual effect.
      'r7-peer-disposal': ('runtime/remote.mjs', change(change(change(r, 'previous?.peer?.close(false);', '/* peer owner leaked on retirement */'), 'if (next === "failed") link.close(false);','/* failed native peer retained after SDK disposal */'), 'const state = link.onState;', 'link.close = () => {};\n      const state = link.onState;')),
      'r9-same-link-contract': ('runtime/remote.mjs', change(r, 'if ([r.links.get(frame.playerId), r.pendingLinks.get(frame.playerId)].some(entry => entry?.id === frame.link)) return;', '/* same link contract overwritten */')),
      'r8-1-signal-validation': ('runtime/remote.mjs', change(r, '!validPeerSignal(frame.data)', '!true')),
      'r9-4-candidate-fields': ('runtime/remote.mjs', change(r,
        '(c.sdpMid === undefined || c.sdpMid === null || typeof c.sdpMid === "string" && c.sdpMid.length <= 256)', 'true')),
      'r8-2-shared-order': ('runtime/remote.mjs', change(r, 'return this.snapshot(inputSeq, input, { full: !this.active });', 'return this.snapshot(seq, input, { json: true, full: !this.active });')),
      'r8-2-interrupted-peer': ('runtime/remote.mjs', change(r, ' || !link.open || owner.socketOnly) return;', ') return;')),
      'r8-2-legacy-retirement': ('runtime/remote.mjs', change(r, 'r.links.get(f.playerId)?.link.close(true);', '/* peer incorrectly retained */')),
      'r8-3-candidate-freshness': ('runtime/bridge.mjs', change(b, 'age: remote ? remote.age :', 'age: p.handoff ? clock() - p.lastInput : remote ? remote.age :').replace('p.wseq = seq;\n          p.wpacket', 'p.lastInput = clock();\n          p.wseq = seq;\n          p.wpacket')),
      'r8-6-rejoin': ('runtime/bridge.mjs', change(change(b, 'if (p?.handoff) abandonHandoff(p);', 'if (false && p?.handoff) abandonHandoff(p);'), 'if (p?.ws && !p.ws.remote) p.ws.close(4001, "Resumed");', 'if (false && p?.ws && !p.ws.remote) p.ws.close(4001, "Resumed");')),
      'r8-7-native-refresh': ('runtime/bridge.mjs', change(b, '        deliver(p);\n      }\n      if (!p.ws', '        /* native refresh suppressed */\n      }\n      if (!p.ws')),
      'r9-1-json-recovery': ('runtime/bridge.mjs', change(b, 'if (p.neutral && !p.handoff) { directInput(p, p.jpacket); return; }', '/* JSON duplicate discarded after expiry */')),
      'r9-1-binary-identity': ('runtime/bridge.mjs', change(b, 'if (!sameInput(input, p.wpacket)) return;', '/* changed binary duplicate accepted */')),
      'r9-1-json-identity': ('runtime/bridge.mjs', change(b, 'if (!sameInput(input, p.jpacket)) return;', '/* changed JSON duplicate accepted */')),
      'r9-1-remote-recovery': ('runtime/remote.mjs', change(r, 'return changed || recovered;', 'return changed;')),
      'r9-1-remote-identity': ('runtime/remote.mjs', change(r, 'if (!changed && !(json ? sameInput(input, this.jsonPacket) : sameWireInput(input, this.packet))) return false;', '/* changed remote duplicate refreshes */')),
      'r9-1-common-precision': ('runtime/remote.mjs', change(r, 'sameWireInput(input, this.packet)', 'sameInput(input, this.packet)')),
      'r9-2-contract-replacement': ('runtime/remote.mjs', change(r, 'if (old && !frame.data.extensions?.includes("path-handoff")) {\n              owner.ordered = null;', 'if (false && old) {\n              owner.ordered = null;')),
      'r9-3-open-peer-fallback': ('runtime/remote.mjs', change(r, '      const accepted = f.wire === 1 ?', '      if (f.wire !== 1 && f.inputSeq === undefined && r.links.get(f.playerId)?.link.open) return;\n      const accepted = f.wire === 1 ?')),
    }


def phone_mutations(platform, source):
    kotlin = platform == 'android'
    path = 'app/src/main/java/controller/plus/ControllerSession.kt' if kotlin else 'Sources/Session.swift'
    marker = 'private fun sendBytes(' if kotlin else 'func sendBytes('
    previous = old(platform, 'c8930c6' if kotlin else '40ea2aa', path)
    result = {
      'r4-peer-before-activation': (path, change(source,
        '(!peerDrain.negotiated || peerDrain.activated)', 'true')),
      'r8-4-failed-repeat': (path, change(source, body(source,marker), body(previous,marker)))}
    if not kotlin:
        marker = 'func connectionLost('
        result['r8-5-watchdog-cleanup'] = (path, change(source, body(source,marker), body(previous,marker)))
    marker = 'private fun receivePeerSignal(' if kotlin else 'func receivePeerSignal('
    if kotlin:
        former = '''private fun receivePeerSignal(data: JSONObject, link: SessionPeer) {
          if (link !== peer) return
          if (data.optJSONObject("description")?.optString("type") == "answer") {
            peerDrain.negotiated = PeerSignal.numbered(data) && data.optJSONObject("peerDrain")?.optString("epoch") == peerDrain.epoch
          }
          link.receive(data)
        }'''
    else:
        former = body(old(platform,'f68d6f5',path), marker)
    result['r9-4-answer-negotiation'] = (path, change(source, body(source,marker), former))
    result['r9-4-complete-validation'] = (path, change(source, '!PeerSignal.valid(data)' if kotlin else ', PeerSignal.valid(data)', 'false' if kotlin else ''))
    result['r9-2-conflicting-answers'] = (path, change(source,
      'if (answeredPeerId == link.id && numbered != answeredPeerNumbered) return' if kotlin else 'if answeredPeerID == link.id, numbered != answeredPeerNumbered { return }',
      '/* conflicting answer admitted */'))
    result['r9-1-common-json'] = (path, change(source,
      'f.put("axes", JSONArray(common.axes.toList())).put("buttons", JSONArray(common.buttons.toList()))' if kotlin else 'f["axes"] = common.axes; f["buttons"] = common.buttons',
      '/* JSON incorrectly reuses unquantized source values */'))
    # The review's direct oracle mutation: snapshots and journal survive, but no
    # serialized reliable record leaves the peer. An honest model must fail.
    start = source.index('private fun sendBytes(' if kotlin else 'func sendBytes(')
    prefix, send = source[:start], source[start:]
    send = change(send, 'if (change != null) {' if kotlin else 'if change != nil {', 'if (false && change != null) {' if kotlin else 'if false, change != nil {')
    result['oracle-serialized-records'] = (path, prefix+send)
    return result


def execute(platform, name, file, mutant, dest, original, seed):
    target = dest/file
    if name != "baseline" and mutant == original: raise ValueError("No-op mutation: " + platform + "/" + name)
    target.write_text(mutant)
    log = EVIDENCE/(platform+'-'+name+'.log')
    env = {**os.environ, 'TMPDIR':str(WORK/'system-tmp')}
    if seed: env['UPGRADE_SEED'] = str(seed)
    else: env.pop('UPGRADE_SEED',None)
    if platform == 'macos':
        args = ['node','--import',str(dest/'tests/support/reserved-ports.mjs'),'--test',str(dest/'tests/upgrade-model.test.mjs')]
    else:
        env.update(SOURCE_ROOT=str(WORK),HOSTED_WORK=str(WORK/'hosted'),HOSTED_EVIDENCE=str(EVIDENCE),PERMANENT='1',NEW='1',SIXTH='1',SEVENTH='1',LIFECYCLE='1',EIGHTH='1',MODEL='1',MODEL_ONLY='1',PHASE=platform+'-'+name)
        args = [sys.executable,str(HERE/'run-hosted.py'),'kotlin' if platform=='android' else 'swift']
    if platform != 'macos':
        previous_log=EVIDENCE/((('android' if platform=='android' else 'ios')+'-repro-'+platform+'-'+name+'.log'))
        previous_log.unlink(missing_ok=True)
    try:
        with log.open('w') as out:
            completed = subprocess.run(args,env=env,cwd=dest,stdout=out,stderr=subprocess.STDOUT)
    finally:
        target.write_text(original)
    output = log.read_text()
    # Hosted Swift prints the seed to its test log and may emit enough context
    # that the compile driver truncates it. Read the test log as well.
    if platform != 'macos':
        resultlog = EVIDENCE/((('android' if platform=='android' else 'ios')+'-repro-'+platform+'-'+name+'.log'))
        if resultlog.exists(): output += resultlog.read_text()
    caught = re.search(r'UPGRADE_SEED=(\d+)', output)
    test_ran = platform == 'macos' or resultlog.exists()
    record = {'platform':platform,'mutation':name,'exit':completed.returncode,
      'log':str(log), 'source_sha256':hashlib.sha256(original.encode()).hexdigest(),
      'mutant_sha256':hashlib.sha256(mutant.encode()).hexdigest(),
      'model_sha256':hashlib.sha256((dest/('tests/upgrade-model.test.mjs' if platform=='macos' else 'app/src/test/java/controller/plus/UpgradeModelTest.kt' if platform=='android' else 'tests/UpgradeModelTests.swift')).read_bytes()).hexdigest()}
    if name == 'baseline':
        record['passed'] = completed.returncode == 0
        record['failure_seed'] = int(caught[1]) if caught else None
    else:
        record['caught'] = completed.returncode != 0 and caught is not None and test_ran
        record['seed'] = int(caught[1]) if caught else None
    destination = EVIDENCE/'baselines.json' if name == 'baseline' else RESULTS
    results = json.loads(destination.read_text()) if destination.exists() else {}
    results[platform+'/'+name] = record
    destination.write_text(json.dumps(results,indent=2)+'\n')
    if name == 'baseline':
        print(platform,'baseline','PASS' if record['passed'] else 'FAIL',flush=True)
        return record['passed']
    print(platform,name,'CAUGHT' if record['caught'] else 'MISSED OR HARNESS ERROR',record['seed'],flush=True)
    return record['caught']

if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('platform',nargs='?',choices=['desktop','android','ios','all'],default='desktop' if SELF=='macos' else SELF)
    parser.add_argument('--only');parser.add_argument('--seed',type=int)
    args=parser.parse_args()
    if args.seed is not None and not 1 <= args.seed <= 3000: parser.error('--seed must be 1..3000')
    print('Evidence:',EVIDENCE,flush=True)
    (WORK/'system-tmp').mkdir(exist_ok=True)
    ok=True
    for platform in (['macos','android','ios'] if args.platform=='all' else ['macos' if args.platform=='desktop' else args.platform]):
        dest=snapshot(platform)
        if platform=='macos':
            variants=desktop_mutations((dest/'runtime/remote.mjs').read_text(),(dest/'runtime/bridge.mjs').read_text())
        else:
            variants=phone_mutations(platform,(dest/('app/src/main/java/controller/plus/ControllerSession.kt' if platform=='android' else 'Sources/Session.swift')).read_text())
            signalpath='app/src/main/java/controller/plus/PeerSignal.kt' if platform=='android' else 'Sources/PeerSignal.swift'
            signal=(dest/signalpath).read_text()
            anchor='if (mid != null && mid !== JSONObject.NULL && (mid !is String || mid.length > 256)) return false' if platform=='android' else 'guard let text = mid as? String, text.utf16.count <= 256 else { return false }'
            variants['r9-4-candidate-fields']=(signalpath,change(signal,anchor,'/* wrong candidate type accepted */'))
        if platform != 'macos':
            journalpath='app/src/main/java/controller/plus/DirectUpgrade.kt' if platform=='android' else 'Sources/DirectUpgrade.swift'
            journal=(dest/journalpath).read_text()
            anchor='epoch = java.util.UUID.randomUUID().toString()' if platform=='android' else 'epoch = UUID().uuidString'
            # Change only reset(), leaving the initial random epoch intact.
            start=journal.index('fun reset()' if platform=='android' else 'func reset()')
            variants['r5-reset-epoch']=(journalpath,journal[:start]+change(journal[start:],anchor,'/* old epoch retained */'))
            anchor='revision < 0 || revision > this.revision' if platform=='android' else 'revision >= 0, revision <= self.revision'
            variants['r4-future-receipt']=(journalpath,change(journal,anchor,'revision < 0' if platform=='android' else 'revision >= 0'))
        if args.only and not set(args.only.split(',')) <= variants.keys():
            parser.error('unknown mutation for '+platform+': '+args.only)
        baseline_file=next(iter(variants.values()))[0]
        original=(dest/baseline_file).read_text()
        if not execute(platform,'baseline',baseline_file,original,dest,original,args.seed):
            ok=False
            continue
        for name,(file,mutant) in variants.items():
            if args.only and name not in args.only.split(','): continue
            original=(dest/file).read_text()
            ok=execute(platform,name,file,mutant,dest,original,args.seed) and ok
    raise SystemExit(0 if ok else 1)
