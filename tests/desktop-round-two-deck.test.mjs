import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {setup,root,pause,until} from './support/desktop-review-fixture.mjs';

test('P1 a deck hotkey must not repeat a key held by a mapped controller',async t=>{
 const swift=await fs.readFile(new URL('../Sources/InputHelper.swift',import.meta.url),'utf8');
 // Project only the exact pure hotkey post/held condition into a recording stub.
 // No Swift helper or CGEvent is executed. The bridge and deck runner are real.
 assert.match(swift,/let added = keys.filter \{ !heldKeys.contains\(\$0\) \}/);
 const held=new Set(),trace=[],commands=[];
 const hotkey=(normal,_flags,heldKeys,post)=>{const added=normal.filter(key=>!heldKeys.has(key));for(const key of added)post(key,true);for(const key of added.reverse())post(key,false);};
 const spawnHelper=()=>{
  const proc=new EventEmitter();proc.stdin=new PassThrough();proc.stdout=new PassThrough();proc.stderr=new PassThrough();proc.exitCode=null;const exit=()=>{if(proc.exitCode!==null)return;proc.exitCode=0;proc.emit('exit',0);};proc.kill=exit;proc.stdin.on('finish',exit);
  proc.stdin.on('data',raw=>{for(const text of String(raw).trim().split('\n')){const f=JSON.parse(text);commands.push(f);if(f.type!=='system')continue;
   if(f.action==='key'){if(f.down)held.add(f.key);else held.delete(f.key);trace.push({key:f.key,down:f.down});}
   if(f.action==='hotkey')hotkey([f.keys.at(-1)],null,held,(key,down)=>trace.push({key,down,source:'exact Swift hotkey condition'}));
  }});return proc;
 };
 const c=await setup(t,{ask:false,helperOptions:{startHelper:true,helper:'/fixture/recording-helper',spawnHelper}}),p=await c.phone(),q=await c.phone();
 const response=await fetch(c.base+'/api/decks',{method:'POST',headers:{Authorization:'Bearer '+c.app.ownerToken,'Content-Type':'application/json'},body:JSON.stringify({name:'Space',pages:[{id:'main',name:'Main',keys:[{id:'space',label:'Space',action:{type:'hotkey',keys:['Space']}}]}]})});assert.equal(response.status,200);const deck=await response.json();
 assert.equal((await c.api({action:'controller',playerId:q.id,kind:'deck',deckId:deck.id})).status,200);
 p.input([0]);await until(()=>trace.some(e=>e.key==='Space'&&e.down));q.event('deck-key',{page:'main',key:'space'});await pause(25);await until(()=>q.seat().actionCount===0);p.input([]);await until(()=>trace.some(e=>e.key==='Space'&&!e.down));
 await fs.writeFile(path.join(root,'deck-held-key.json'),JSON.stringify({commands,trace},null,2));
 assert.deepEqual(trace.filter(e=>e.key==='Space').map(e=>e.down),[true,false]);
});
