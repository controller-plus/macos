#!/usr/bin/env node
// Reproducible studio QA: fixture phones, one headless Chrome, isolated local ports.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
const args=process.argv.slice(2),option=(name,fallback)=>args.includes(name)?args[args.indexOf(name)+1]:fallback;
const out=path.resolve(option('--out',path.join(os.tmpdir(),'controller-plus-studio-qa'))),state=await fs.mkdtemp(path.join(os.tmpdir(),'controller-plus-studio-state-'));
const sizes=option('--sizes','1280x900,1440x900,900x640');
if(!sizes.split(',').every(size=>/^\d{3,4}x\d{3,4}$/.test(size)))throw Error('Use --sizes widthxheight,widthxheight.');
const child=spawn(process.execPath,['--test','--test-concurrency=1','tests/studio-v2-browser.test.mjs'],{cwd:new URL('../',import.meta.url),stdio:'inherit',env:{...process.env,CONTROLLER_PLUS_STATE_DIR:state,CONTROLLER_PLUS_TEST_PORT_BASE:process.env.CONTROLLER_PLUS_TEST_PORT_BASE||'49700',STUDIO_QA_DIR:out,STUDIO_QA_SIZES:sizes,STUDIO_QA_ONLY:option('--only',''),CHROME_PATH:option('--chrome',process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')}});
const code=await new Promise(resolve=>child.on('close',resolve));await fs.rm(state,{recursive:true,force:true});console.log('Pictures and layout checks: '+out);process.exitCode=code??1;
