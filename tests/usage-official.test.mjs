// Only the downloads from controller.plus send usage data: the packaged app built --official.
// A self-build (packaged without --official), a source run and a recording run send nothing.
import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {officialBuild, usageEndpoint} from '../runtime/usage.mjs';

test('only an official download reports usage data to controller.plus', async () => {
  const official = {version: '1.17.0', official: true}, self = {version: '1.17.0', official: false}, older = {version: '1.17.0'};
  assert.equal(officialBuild({isSea: true, manifest: official, env: {}}), true);
  assert.equal(officialBuild({isSea: true, manifest: self, env: {}}), false, 'a packaged self-build');
  assert.equal(officialBuild({isSea: true, manifest: older, env: {}}), false, 'a manifest that does not say official');
  assert.equal(officialBuild({isSea: true, manifest: null, env: {}}), false, 'no manifest');
  assert.equal(officialBuild({isSea: false, manifest: official, env: {}}), false, 'a source run');
  assert.equal(officialBuild({isSea: true, manifest: official, env: {CONTROLLER_PLUS_HELPER_RECORD: '1'}}), false, 'a recording run');
  assert.equal(usageEndpoint({official: officialBuild({isSea: true, manifest: self, env: {}}), env: {}}), null, 'a self-build has nowhere to send');
  assert.equal(usageEndpoint({official: officialBuild({isSea: true, manifest: official, env: {}}), env: {}}), 'https://controller.plus/api/events');
  assert.equal(usageEndpoint({official: true, env: {CONTROLLER_PLUS_USAGE: '0'}}), null, 'the off switch wins over an official build');
  assert.equal(usageEndpoint({official: false, env: {CONTROLLER_PLUS_USAGE_URL: 'https://stats.example.org/api/events'}}), 'https://stats.example.org/api/events', 'a self-build opts in by naming a server');
  // The app takes the decision from its own manifest, and the build marks only --official downloads.
  const main = await fs.readFile(new URL('../runtime/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /usageEndpoint\(\{ official: officialBuild\(\{ isSea, manifest \}\)/);
  const build = await fs.readFile(new URL('../scripts/build.py', import.meta.url), 'utf8');
  assert.match(build, /'official':bool\(args\.official\)/);
  assert.match(build, /add_argument\('--official',action='store_true'/);
});

test('the build bundles through the esbuild JavaScript API, not the bin/esbuild file', async () => {
  // npm may install bin/esbuild as a native Mach-O executable, which node cannot run as a script.
  const build = await fs.readFile(new URL('../scripts/build.py', import.meta.url), 'utf8');
  assert.match(build, /run\(\[host_node,ROOT\/'scripts\/bundle-runtime\.cjs',ROOT\/'runtime\/main\.mjs',bundle\]\)/);
  assert.doesNotMatch(build, /run\(\[host_node,esbuild/);
  const bundler = await fs.readFile(new URL('../scripts/bundle-runtime.cjs', import.meta.url), 'utf8');
  assert.match(bundler, /require\('esbuild'\)/);
  assert.match(bundler, /buildSync\(/);
});
