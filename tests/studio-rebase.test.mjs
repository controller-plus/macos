import test from 'node:test';
import assert from 'node:assert/strict';
import {applyChanges} from '../runtime/web/edit-queue.mjs';
const key=(id,label=id)=>({id,label,action:{type:'text',text:id}});
test('queued deck fields preserve additions, deletions and changes in the latest saved page',async t=>{
 const before=[key('a'),key('b')],after=[key('a','Edited A'),key('b')];
 for(const [name,latest,expected]of [
  ['another field changed',[key('a'),key('b','New B')],[key('a','Edited A'),key('b','New B')]],
  ['a new key arrived',[key('a'),key('c'),key('b')],[key('a','Edited A'),key('c'),key('b')]],
  ['another key was removed',[key('a')],[key('a','Edited A')]],
  ['the edited key was removed',[key('b')],[key('b')]],
 ])await t.test(name,()=>assert.deepEqual(applyChanges(before,after,latest),expected));
});
test('queued structural deck edits preserve keys unknown to the earlier draft',async t=>{
 const before=[key('a'),key('b')],latest=[key('a','Latest A'),key('c'),key('b')];
 for(const [name,after,expected]of [
  ['add',[key('a'),key('b'),key('d')],[key('a','Latest A'),key('c'),key('b'),key('d')]],
  ['remove',[key('b')],[key('c'),key('b')]],
  ['reorder',[key('b'),key('a')],[key('b'),key('c'),key('a','Latest A')]],
 ])await t.test(name,()=>assert.deepEqual(applyChanges(before,after,latest),expected));
});
test('macro edits retain later fields and steps',()=>{
 const before=[{delay:0,action:{type:'text',text:'Before'}}],after=[{delay:50,action:{type:'text',text:'Before'}}],extra={delay:0,action:{type:'text',text:'Extra'}};
 assert.deepEqual(applyChanges(before,after,[{delay:0,action:{type:'text',text:'Latest'}},extra]),[{delay:50,action:{type:'text',text:'Latest'}},extra]);
 assert.deepEqual(applyChanges(before,[...before,{delay:5,action:{type:'text',text:'Added'}}],[...before,extra]),[...before,{delay:5,action:{type:'text',text:'Added'}},extra]);
});
