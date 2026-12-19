#!/usr/bin/env node
// Run the complete regression suite with isolated state and a reserved local test port range.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
const directory=await fs.mkdtemp(path.join(os.tmpdir(),'controller-plus-studio-tests-'));
const names=(await fs.readdir(new URL('../tests/',import.meta.url))).filter(n=>n.endsWith('.test.mjs')).sort().map(n=>'tests/'+n);
const child=spawn(process.execPath,['--import','./tests/support/reserved-ports.mjs','--test','--test-concurrency=1',...names],{cwd:new URL('../',import.meta.url),stdio:'inherit',env:{...process.env,CONTROLLER_PLUS_STATE_DIR:directory,CONTROLLER_PLUS_TEST_PORT_BASE:process.env.CONTROLLER_PLUS_TEST_PORT_BASE||'49700'}});
const code=await new Promise(resolve=>child.on('close',resolve));await fs.rm(directory,{recursive:true,force:true});process.exitCode=code??1;
