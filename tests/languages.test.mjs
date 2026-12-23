import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm, readdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {resolveLanguage, direction, dictionary, tags, useCatalog, tr} from '../runtime/web/locale.mjs';
import {openLanguagePreference} from '../runtime/ui-language.mjs';
import {layoutFor, LAYOUTS, keyRows} from '../runtime/sdk/src/keyboards.mjs';
import {validateProfile} from '../runtime/web/profile-model.mjs';

test('region, script and fallback choices match the mobile app', () => {
  assert.equal(tags.length,61);
  assert.equal(new Set(tags).size,tags.length);
  for (const tag of tags) {
    assert.equal(resolveLanguage([tag]),tag);
    if (tag!=='en') assert.notEqual(layoutFor(tag),'en',tag);
  }
  for (const [locale,want] of Object.entries({
    'fr_CA.UTF-8':'fr-CA','zh_TW':'zh-Hant','zh-Hant-HK':'zh-Hant-HK','zh-Hans-HK':'zh-Hans','yue':'zh-Hant-HK',
    'es-MX':'es-419','es-ES':'es','pt':'pt-BR','pt-AO':'pt-PT','iw':'he','tl':'fil','no':'nb','in':'id',
    'uz-Cyrl':'uz','mo':'ro','tr-TR-u-hc-h12':'tr','sr-Latn':'sr','tr_TR':'tr'
  })) assert.equal(resolveLanguage([locale]),want,locale);
  assert.equal(resolveLanguage([null,'../../tr','pa-PK','ms-Arab','tr-TR','en-US']),'tr');
  assert.equal(resolveLanguage(['unknown','en-GB','tr']),'en');
  assert.equal(resolveLanguage([]),'en');
  assert.deepEqual(tags.filter(tag=>direction(tag)==='rtl'),['ar','fa','he','ur']);
});

test('language selections survive a restart, malformed or unsupported choices stay local',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'controller-language-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const prefs=await openLanguagePreference(root);
  assert.equal(prefs.value,'auto');
  await Promise.all([prefs.set('tr'),prefs.set('zh-Hant-HK')]);
  await assert.rejects(()=>prefs.set('../en'),/Invalid/);
  assert.equal((await openLanguagePreference(root)).value,'zh-Hant-HK');
  const file=path.join(root,'interface-language.json');
  assert.deepEqual(JSON.parse(await readFile(file,'utf8')),{language:'zh-Hant-HK'});
  await prefs.set('auto');
  assert.equal((await openLanguagePreference(root)).value,'auto');
  await writeFile(file,'{broken');
  assert.equal((await openLanguagePreference(root)).value,'auto');
});

test('catalogs are plain text, cannot substitute extra arguments and never retranslate values',()=>{
  const messages=dictionary({language:'tr',messages:{
    Hello:'Merhaba', 'Help {0}':'Yardım {0}', 'Drop {0}':'Eksik',Markup:'<img src=x>',Empty:' ', Bad:'\u202Etext'
  }},'tr');
  assert.deepEqual([...messages.keys()],['Hello','Help {0}']);
  assert.equal(dictionary({language:'it',messages:{a:'b'}},'tr').size,0);
  useCatalog('tr',messages);
  assert.equal(tr('Help {0}','Hello'),'Yardım Hello');
  assert.equal(tr('Help {0}','{0} $&'),'Yardım {0} $&');
  assert.equal(tr('Drop {0}','ABCDEF'),'Drop ABCDEF');
  assert.equal(tr(' Hello '),' Merhaba ');
  useCatalog('en',new Map());
});

test('every exported keyboard ID survives profile import and produces real keys',()=>{
  const profile=language=>validateProfile({id:'typing',name:'Settings',base:'typing',mode:'keyboard',config:{language}});
  for(const id of ['auto','en-US','sr-Latn','uz-Latn',...LAYOUTS.map(x=>x.id)]){
    assert.equal(profile(id).config.language,id);
    if(id!=='auto' && id!=='en-US')assert.equal(keyRows(id).id,id);
  }
  for(const invalid of ['en/../../fr','sr-Other','de-CH/','\n',null,123])assert.throws(()=>profile(invalid));
});

test('system defaults are derived locally and a preference change reaches the native shell',async()=>{
  const {preferredSystemLanguage} = await import('../runtime/ui-language.mjs');
  assert.equal(preferredSystemLanguage({CONTROLLER_PLUS_PREFERRED_LANGUAGES:'xx:zh_HK:en'},'darwin'),'zh-Hant-HK');
  assert.equal(preferredSystemLanguage({LANGUAGE:'es_MX:de',LANG:'en_US.UTF-8'},'linux'),'es-419');
  assert.equal(preferredSystemLanguage({LANG:'C.UTF-8'},'linux'),null);
  assert.equal(preferredSystemLanguage({LANGUAGE:'xx:xx-XX',LC_MESSAGES:'fr_CA.UTF-8'},'linux'),'fr-CA');
  assert.equal(preferredSystemLanguage({},'win32',['xx','fr-CA','en-US']),'fr-CA');
  const events=[];
  const preference=await openLanguagePreference(null,{system:'ko',onChange:async tag=>events.push(tag)});
  assert.equal(preference.effective,'ko');
  await preference.set('de');
  await preference.set('auto');
  assert.deepEqual(events,['de','ko']);
  assert.equal(preference.effective,'ko');
});

test('all bundled languages contain the same validated messages, including permissions',async()=>{
  const folder=new URL('../runtime/web/locales/',import.meta.url);
  const files=(await readdir(folder)).filter(x=>x.endsWith('.json')).sort();
  assert.deepEqual(files,tags.filter(t=>t!=='en').map(t=>t+'.json').sort());
  let reference;
  for (const file of files) {
    const data=JSON.parse(await readFile(new URL(file,folder),'utf8'));
    const messages=dictionary(data,file.slice(0,-5));
    assert.equal(messages.size,Object.keys(data.messages).length,file);
    const keys=[...messages.keys()].sort();
    reference ??= keys;
    assert.deepEqual(keys,reference,file);
    for(const text of ['App language','Use system language','Save failed. Try again.',
      'Search languages','Use phone language','Search layouts','No matching layouts',
      'This lets {0} move the pointer and type on this computer.',
      'This lets {0} move the pointer and type on this Mac.','{0} wants to join',
      'Let in','Give “{0}” to','Settings','Remove','Keyboard language']) {
      assert.ok(messages.has(text),file+' '+text);
    }
  }
});

// Right-to-left text moves a sign that ends a Latin word: without a mark after it the app's name reads +Controller.
test('the app name keeps its plus behind it in Arabic, Persian, Hebrew and Urdu',async()=>{
  const folder=new URL('../runtime/web/locales/',import.meta.url),mark=String.fromCharCode(0x200e);
  for (const tag of tags.filter(t=>t!=='en')) {
    const values=[...dictionary(JSON.parse(await readFile(new URL(tag+'.json',folder),'utf8')),tag).values()];
    const named=values.flatMap(value=>[...value.matchAll(/controller\+/gi)].map(m=>value[m.index+m[0].length]===mark));
    assert.ok(named.length>50,tag+' names the app '+named.length+' times');
    assert.ok(named.every(marked=>marked===(direction(tag)==='rtl')),tag);
  }
});
