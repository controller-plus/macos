import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {studioBrowser,studioPage} from './support/studio-browser.mjs';
import {heldFeedbackMatrix} from '../runtime/sdk/testing/paint-feedback.mjs';
test('held controls keep their own lit face and rim in every desktop finish and layout',{timeout:180000},async t=>{
 const browser=await studioBrowser(t),{page}=await studioPage(t,browser,1024,700);const result=await page.evaluate(heldFeedbackMatrix,{desktop:true,capture:!!process.env.LOOKS_POLISH_QA_DIR});if(process.env.LOOKS_POLISH_QA_DIR){const pictures=await page.evaluate(()=>window.feedbackPictures||{});for(const [name,data]of Object.entries(pictures))await fs.writeFile(process.env.LOOKS_POLISH_QA_DIR+'/desktop-'+name+'.png',Buffer.from(data,'base64'));}console.log(JSON.stringify({...result,errors:result.errors.slice(0,12)}));if(process.env.LOOKS_POLISH_QA_DIR)await fs.writeFile(process.env.LOOKS_POLISH_QA_DIR+'/desktop-held.json',JSON.stringify(result,null,2)+'\n');assert.equal(result.errorCount,0);
});
