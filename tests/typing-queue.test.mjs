import test from 'node:test';
import assert from 'node:assert/strict';
import {TypingQueue} from '../runtime/typing-queue.mjs';
import {readFile} from 'node:fs/promises';

test('busy helper has one in flight, bounded pending work, backpressure, and owner cancellation',()=>{
 let now=0;const sent=[];let writable=true;
 const queue=new TypingQueue({clock:()=>now,send:f=>{sent.push(f);return writable}});
 for(let i=0;i<30;i++)assert(queue.submit('human',{action:'edit',delete:64,text:'é'.repeat(256)},320));
 assert.equal(sent.length,1);assert.equal(queue.pending.length,29);
 queue.discard('human');queue.acknowledge(sent[0].typingId);assert.equal(sent.length,1);
 writable=false;assert(queue.submit('other',{action:'edit',delete:1,text:'가'},2));
 assert.equal(queue.submit('other',{action:'edit',delete:0,text:'x'},1),false);
 queue.acknowledge(sent.at(-1).typingId);queue.drain();writable=true;
 assert(queue.submit('other',{action:'tap',key:'Enter'},1));now=1001;
 assert.equal(queue.submit('other',{action:'edit',delete:0,text:'late'},4),false);
 queue.reset();now=0;
 let accepted=0;for(let i=0;i<240;i++)if(queue.submit('flood',{action:'edit',delete:64,text:''},64))accepted++;
 assert(accepted<=193);assert(queue.pending.reduce((sum,x)=>sum+x.work,0)<=12288);
 assert(queue.pending.reduce((sum,x)=>sum+x.bytes,0)<=65536);
});
test('one phone changing controllers discards only its pending typing',()=>{
 const sent=[],queue=new TypingQueue({send:f=>sent.push(f)});
 queue.submit('a',{text:'in flight'},1);queue.submit('a',{text:'cancelled'},1);queue.submit('b',{text:'retained'},1);
 queue.discard('a');queue.acknowledge(sent[0].typingId);
 assert.deepEqual(sent.map(f=>f.text),['in flight','retained']);
});
test('macOS atomic edit preserves held keys, clears modifier flags, and acknowledges after execution (source contract)',async()=>{
 const source=await readFile(process.env.CP_HELPER_SOURCE||new URL('../Sources/InputHelper.swift',import.meta.url),'utf8');
 const edit=source.slice(source.indexOf('    func editText('),source.indexOf('    func typeText('));
 assert(edit.includes('if !heldKeys.contains(key) { post(key,false) }'));
 assert(edit.includes('event?.flags = []'));assert(source.includes('.first(where: { !heldKeys.contains($0) })'));assert(source.includes('virtualKey:unicodeKey'));assert(edit.includes('tapKey(51)'));assert(edit.includes('typeText(text)'));
 assert(!/heldKeys\.(insert|remove)|for key in heldKeys/.test(edit));
 assert.match(source,/case "edit": editText\(r.delete \?\? 0,r.text \?\? ""\)/);
 assert.match(source,/defer \{ if let id = r.typingId \{ reply\(\["type":"typing-ack"/);
});

test('Swift utility taps use the normal guard; edits alone repeat a held Backspace without lifting it',async()=>{
 const source=await readFile(new URL('../Sources/InputHelper.swift',import.meta.url),'utf8');
 const tap=source.slice(source.indexOf('            case "tap":'),source.indexOf('            case "text":'));
 assert.match(tap,/if let key = keyCodes\[r.key \?\? ""\], !heldKeys.contains\(key\)/);
 assert.match(tap,/postKey\(key, true\)\s+postKey\(key, false\)/);assert(!tap.includes('editText'));
 const edit=source.slice(source.indexOf('    func editText('),source.indexOf('    func typeText('));
 assert.match(edit,/for _ in 0\.\.<max\(0,min\(64,deletes\)\) \{ tapKey\(51\) \}/);
 assert(!/heldKeys\.(insert|remove)|postKey\(/.test(edit));
 const repeat=edit.match(/value:(heldKeys.contains\(key\) && down \? 1 : 0)/)?.[1];assert(repeat);
 const isRepeat=Function('heldKeys','key','down','return '+repeat.replace('heldKeys.contains(key)','heldKeys.has(key)'));
 const release=edit.match(/if (!heldKeys.contains\(key\)) \{ post\(key,false\) \}/)?.[1];assert(release);
 const postsUp=Function('heldKeys','key','return '+release.replace('heldKeys.contains(key)','heldKeys.has(key)'));
 for(const held of [new Set(),new Set([0,51,56])]){
  const before=[...held],trace=[];
  for(let i=0;i<2;i++){trace.push({key:51,down:true,repeat:isRepeat(held,51,true)});if(postsUp(held,51))trace.push({key:51,down:false,repeat:0});}
  assert.deepEqual(trace,held.has(51)?[{key:51,down:true,repeat:1},{key:51,down:true,repeat:1}]:[{key:51,down:true,repeat:0},{key:51,down:false,repeat:0},{key:51,down:true,repeat:0},{key:51,down:false,repeat:0}]);
  assert.deepEqual([...held],before);
 }
 const unicode=source.slice(source.indexOf('    func typeText('),source.indexOf('    func hotkey('));
 assert.match(unicode,/guard let unicodeKey = .*first\(where: \{ !heldKeys.contains\(\$0\) \}\) else \{ return \}/);
 assert.match(unicode,/for down in \[true,false\]/);assert.match(unicode,/event.flags = \[\]/);
 assert(!/heldKeys\.(insert|remove)|\?\? 0/.test(unicode));
});
