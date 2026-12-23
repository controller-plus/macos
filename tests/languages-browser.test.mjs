import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { studioBrowser, studioPage } from './support/studio-browser.mjs';
import { openLanguagePreference } from '../runtime/ui-language.mjs';
import { LAYOUTS } from '../runtime/sdk/src/keyboards.mjs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

test('desktop language and keyboard layout are independent and leave the session and custom names alone', {timeout:90000}, async t => {
  const browser=await studioBrowser(t);
  const languagePreference=await openLanguagePreference(null,{system:'fr-CA'});
  const {page,base,app,phone}=await studioPage(t,browser,1180,760,{helperOptions:{languagePreference}});
  const capture=async name=>{
    if (!process.env.LANGUAGE_CAPTURES) return;
    await mkdir(process.env.LANGUAGE_CAPTURES,{recursive:true});
    await page.screenshot({path:path.join(process.env.LANGUAGE_CAPTURES,name+'.png')});
  };
  const api=base+'/api/ui-language';
  assert.equal((await fetch(api)).status,403);
  const send=language=>fetch(api,{method:'POST',headers:{Authorization:'Bearer '+app.ownerToken,'Content-Type':'application/json'},body:JSON.stringify({language})});
  assert.equal((await send('../de')).status,400);
  assert.equal((await send('x'.repeat(300))).status,413);
  const choose=async(tag)=>{
    await page.click('#app-language');
    await page.waitForSelector('#language-dialog[open]');
    assert.equal(await page.$$eval('.language-option',els=>els.length),62);
    await page.click('.language-option[data-tag="'+tag+'"]');
    await page.waitForFunction(()=>!document.getElementById('language-dialog').open,{timeout:4500});
    assert.equal(languagePreference.value,tag);
    if(tag!=='auto')assert.equal(await page.evaluate(()=>document.documentElement.lang),tag);
  };
  await page.waitForFunction(()=>document.getElementById('qr').naturalWidth>0);
  assert.equal(await page.evaluate(()=>document.documentElement.lang),'fr-CA');
  assert.equal(languagePreference.value,'auto');
  const qr=await page.$eval('#qr',e=>e.src);
  const code=await page.$eval('#room-code',e=>e.textContent);
  await choose('tr');
  assert.match(await page.$eval('#settings-open',e=>e.textContent),/Ayarlar/);
  assert.equal(await page.$eval('#qr',e=>e.src),qr);
  assert.equal(await page.$eval('#room-code',e=>e.textContent),code);
  assert.equal(await page.$eval('.brand',e=>e.textContent),'Controller+');
  await capture('tr-home');
  await page.reload({waitUntil:'networkidle0'});
  assert.equal(await page.evaluate(()=>document.documentElement.lang),'tr');
  await page.click('#settings-open');await page.waitForSelector('#settings-dialog[open]');
  await capture('tr-options');
  await page.click('#settings-language');
  await page.type('#language-search','Turkce');
  await page.waitForSelector('[data-tag=tr]');
  await capture('picker');
  await page.click('#language-close');
  await page.click('#settings-close');
  const p=await phone({name:'Settings',version:'1.26.0'});
  await page.waitForSelector('.stage-title h1',{timeout:6800});
  await capture('tr-phone');
  await choose('ar');
  const arabic = await page.evaluate(async ()=>{
    const {tr} = await import('/web/locale.mjs');
    return [document.getElementById('settings-version').textContent === tr('Development'),
      document.getElementById('app-version').textContent === 'Controller+ · ' + tr('Development'),
      document.getElementById('update-channel').textContent === tr('Updates are off in development builds.')];
  });
  assert.deepEqual(arabic,[true,true,true]);
  await page.waitForSelector('.stage-title h1',{timeout:4500});
  assert.equal(await page.$eval('.stage-title h1',e=>e.textContent),'Settings');
  assert.equal(await page.evaluate(()=>document.documentElement.dir),'rtl');
  await capture('ar-phone');
  assert.equal(p.ws.readyState,1);
  await choose('de');
  assert.equal(await page.evaluate(()=>document.documentElement.dir),'ltr');
  await page.click('.mode-tile[data-mode=keyboard]');
  await page.waitForSelector('.keyboard-language select',{timeout:6000});
  assert.equal(await page.$$eval('.keyboard-language select option',els=>els.length),1+LAYOUTS.length);
  await page.type('.keyboard-language input','dvorak');
  await page.$eval('.keyboard-language input', e=>e.dispatchEvent(
    new KeyboardEvent('keydown',{key:'Enter',bubbles:true,isComposing:true})
  ));
  assert.equal(await page.$eval('.keyboard-language input',e=>e.value),'dvorak');
  assert.equal(p.frames.some(f=>JSON.stringify(f.view||{}).includes('en-dvorak')),false);
  await capture('de-keyboard');
  await page.select('.keyboard-language select','en-dvorak');
  await page.waitForFunction(()=>document.querySelector('.keyboard-language select')?.value==='en-dvorak',{timeout:7000});
  await page.waitForFunction(()=>document.querySelector('.keyboard-language select')?.value==='en-dvorak' && !document.querySelector('.keyboard-language input').value,{timeout:6000});
  assert.ok(p.frames.some(f=>JSON.stringify(f.view||{}).includes('en-dvorak')), 'the phone receives the selected layout');
  const after=await page.evaluate(async()=>{
    const {keyboardPicker}=await import('/web/language-picker.mjs');
    // Cancel the shared profile question, then simulate a failed disk write.
    let count=0;
    const picker=keyboardPicker('tr',async()=>{ if(++count===2)throw Error('disk'); });
    const select=picker.querySelector('select');
    const changes=[];
    for (const id of ['en','de']) {
      select.value=id;
      select.dispatchEvent(new Event('change'));
      await Promise.resolve();
      changes.push(select.value);
    }
    return changes;
  });
  assert.deepEqual(after,['tr','tr']);
  const older=await page.evaluate(async()=>{
    const {keyboardPicker}=await import('/web/language-picker.mjs');
    let writes=0;
    const element=keyboardPicker('tr', async()=>++writes, true);
    const select=element.querySelector('select');
    const allowed=select.querySelectorAll('option:not(:disabled)').length;
    select.value='tr-x-f';
    select.dispatchEvent(new Event('change'));
    return [allowed,element.querySelector('option[value=tr]').disabled,
      element.querySelector('option[value=tr-x-f]').disabled,writes];
  });
  assert.deepEqual(older,[66,false,true,0]); // 65 supported layouts and Auto.
  await choose('auto');
  assert.equal(await page.evaluate(()=>document.documentElement.lang),'fr-CA');
  assert.equal(p.ws.readyState,1);
  const old=await phone({name:'Earlier version',version:'1.25.0'});
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('.phone-card')).some(b=>b.querySelector('strong')?.textContent==='Earlier version'));
  await page.evaluate(()=>Array.from(document.querySelectorAll('.phone-card')).find(b=>b.querySelector('strong')?.textContent==='Earlier version').click());
  await page.click('.mode-tile[data-mode=keyboard]');
  await page.waitForSelector('.keyboard-language .layout-warning');
  assert.equal(await page.$$eval('.keyboard-language select option:not(:disabled)',els=>els.length),66);
  assert.equal(await page.$eval('.keyboard-language option[value=tr-x-f]',option=>option.disabled),true);
  assert.equal(old.ws.readyState,1);
  assert.equal(p.ws.readyState,1);
});
