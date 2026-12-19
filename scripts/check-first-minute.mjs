#!/usr/bin/env node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
const args=process.argv.slice(2),option=(name,fallback)=>args.includes(name)?args[args.indexOf(name)+1]:fallback;
const out=path.resolve(option('--out',path.join(os.tmpdir(),'controller-plus-first-minute-qa')));
const state=await fs.mkdtemp(path.join(os.tmpdir(),'controller-plus-first-minute-state-'));
const child=spawn(process.execPath,['--test','--test-concurrency=1','tests/first-minute.test.mjs','tests/first-minute-browser.test.mjs'],{
  cwd:new URL('../',import.meta.url),stdio:'inherit',env:{...process.env,CONTROLLER_PLUS_STATE_DIR:state,
    CONTROLLER_PLUS_TEST_PORT_BASE:process.env.CONTROLLER_PLUS_TEST_PORT_BASE||'49700',FIRST_MINUTE_QA_DIR:out,
    CHROME_PATH:option('--chrome',process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')},
});
const code=await new Promise(resolve=>child.on('close',resolve));
await fs.rm(state,{recursive:true,force:true});
console.log('Pictures and layout checks: '+out);
process.exitCode=code??1;
