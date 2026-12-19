import "./support/reserved-ports.mjs";
// Defects found by a code review of the 1.4.x studio and updater, each reproduced before the fix.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import { createPresetStore } from '../runtime/presets.mjs';
import {profileSide} from '../runtime/web/profile-side.mjs';
import { saveDownload } from '../runtime/update-network.mjs';
import { documentFixture, deferred } from './support/dom.mjs';

test('Delete keeps the profile its confirmation named when an import finishes meanwhile',async()=>{
 const document=documentFixture();globalThis.document=document;
 try{
  const store=createPresetStore(),original=(await store.action({action:'preset-duplicate',id:'arrows'})).id,source=(await store.action({action:'preset-duplicate',id:'wasd'})).id;
  const asked=deferred(),answer=deferred(),importing=deferred(),finishImport=deferred();let deleted,imported;
  // (A file saved by 1.12.0 says mode "keys": it loads into the one Controller kind.)
  const profile={...store.get(original),mode:'gamepad',builtin:false};
  const side=profileSide({p:{id:'p1'},mode:'gamepad',profile,profiles:[profile],phones:[],identity:{playerId:'p1'},modeName:'Controller',tag:()=> 'P1',selectProfile(){},offer(){},askDelete:async()=>{asked.resolve();return answer.promise;},action:async body=>{
   if(body.action==='studio-import'){importing.resolve();await finishImport.promise;const result=await store.action({action:'preset-import',data:{version:1,presets:[body.preset]}});imported=result.id;return result;}
   if(body.action==='studio-delete'){deleted=body.id;return store.action({action:'preset-delete',id:body.id});}
  }});
  const file=side.all().find(n=>n.type==='file');file.files=[{text:async()=>JSON.stringify({mode:'keys',profile:store.get(source)})}];const loading=file.onchange();await importing.promise;
  const removing=side.all().find(n=>n.textContent==='Delete').onclick();await asked.promise;finishImport.resolve();await loading;answer.resolve(true);await removing;
  assert.equal(deleted,original);assert.equal(store.get(original),null);assert(store.get(imported));
 }finally{delete globalThis.document;}
});

test('a download whose file cannot be opened closes its connection', async () => {
  const stream = new PassThrough();
  stream.headers = { 'content-length': '100' };
  const destination = path.join(os.tmpdir(), 'controller-plus-missing-' + process.pid, 'download');
  await assert.rejects(saveDownload(stream, destination, { bytes: 100, sha256: '0'.repeat(64) }), { code: 'ENOENT' });
  assert.equal(stream.destroyed, true);
  await assert.rejects(fs.stat(destination));
});
