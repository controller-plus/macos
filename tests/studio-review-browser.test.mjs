import test from 'node:test';
import assert from 'node:assert/strict';
import {studioBrowser} from './support/studio-browser.mjs';
for(const name of ['screen-review','screen-edge-review'])test('independent review / '+name,async t=>{
 const m=await import('./support/studio-review/'+name+'.mjs'),c=await m.start();
 t.after(()=>c.close());const browser=await studioBrowser(t),page=await browser.newPage();
 await page.setViewport({width:1024,height:700});
 await m.walk(page,browser,c,page.goto.bind(page));
 assert.deepEqual(c.results.checks.filter(x=>x.pass===false),[]);
 assert.deepEqual(c.results.errors,[]);
 for(const layout of c.results.layouts){assert.deepEqual(layout.capOverlaps,[],layout.file);assert.deepEqual(layout.labelIssues,[],layout.file);}
});
