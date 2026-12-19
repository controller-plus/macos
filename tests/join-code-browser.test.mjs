import "./support/reserved-ports.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import {studioBrowser, studioPage} from './support/studio-browser.mjs';
import {joinCodeServer} from './support/join-code-server.mjs';
import {createJoinCode} from '../runtime/join-code.mjs';

// The Add a phone card shows the code phones can type only once controller.plus (a stand-in here)
// holds it, in the pixel font's regular weight; New code replaces it there; while controller.plus
// cannot keep it, the QR stays and the LCD says SCAN THE QR. The large code mirrors the card's LCD.
// Pictures go to JOIN_CODE_CAPTURES when it is set.
const captures = process.env.JOIN_CODE_CAPTURES || '';
const CODE = /^[ABCDEFGHJKMNPQRTUVWXY23456789]{6}$/;

test('the card and the large code show the registered code, a new one after New code, and SCAN THE QR while it cannot be kept', {timeout: 180000}, async t => {
  if (captures) await fs.mkdir(captures, {recursive: true});
  const stub = await joinCodeServer({port: 0});
  t.after(() => stub.close());
  const browser = await studioBrowser(t);
  for (const [width, height] of [[1280, 900], [1024, 700]]) {
    stub.control.fail = false;
    const {page, phone} = await studioPage(t, browser, width, height, {helperOptions: {joinCode: handlers => createJoinCode({origin: stub.origin, retryMs: [150], settleMs: 20, ...handlers})}});
    const lcd = () => page.$eval('#room-code', e => e.textContent);
    const shot = async name => { if (captures) await page.screenshot({path: path.join(captures, `${name}-${width}x${height}.png`)}); };
    const until = async (check, label) => { for (let i = 0; i < 300; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 20)); } assert.fail('Timed out: ' + label); };
    await page.waitForFunction(re => new RegExp(re).test(document.querySelector('#room-code').textContent), {}, CODE.source);
    await page.waitForFunction(() => document.querySelector('#qr').complete && document.querySelector('#qr').naturalWidth > 0);
    const first = await lcd();
    assert.ok(stub.codes.has(first), 'the card shows the code controller.plus holds');
    assert.equal(await page.$eval('#room-code', e => getComputedStyle(e).fontWeight), '400', 'regular weight: bold blurs 4 and W, 2 and Z');
    assert.equal(await page.$('#code-note'), null, 'no Wi-Fi-only line');
    await shot('studio-code');
    // The large code: the same LCD, in the same regular weight.
    await page.click('#qr-open');
    await page.waitForFunction(() => document.querySelector('#qr-dialog').open && !document.querySelector('.qr-device').getAnimations().length);
    assert.equal(await page.$eval('#qr-large-room', e => e.textContent), first);
    assert.equal(await page.$eval('#qr-large-room', e => getComputedStyle(e).fontWeight), '400');
    await shot('studio-code-large');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#qr-dialog').open);
    // New code: registered at controller.plus, the old one deleted; the card shows the new one.
    await page.click('#rotate');
    await page.waitForFunction((old, re) => { const t = document.querySelector('#room-code').textContent; return t !== old && new RegExp(re).test(t); }, {}, first, CODE.source);
    const second = await lcd();
    await until(() => stub.codes.has(second) && !stub.codes.has(first), 'replaced at controller.plus');
    // controller.plus cannot keep the next code: the QR stays, the LCD says SCAN THE QR (large too).
    stub.control.fail = true;
    await page.click('#rotate');
    await page.waitForFunction(() => document.querySelector('#room-code').textContent === 'SCAN THE QR');
    assert.ok(await page.$eval('#qr', img => img.naturalWidth > 0), 'the QR is still there');
    await shot('studio-scan-the-qr');
    await page.click('#qr-open');
    await page.waitForFunction(() => document.querySelector('#qr-dialog').open && document.querySelector('#qr-large-room').textContent === 'SCAN THE QR' && !document.querySelector('.qr-device').getAnimations().length);
    await shot('studio-scan-the-qr-large');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#qr-dialog').open);
    // With a phone in the rail.
    await phone({secure: true, name: 'Ada'});
    await page.waitForFunction(() => !document.body.classList.contains('first-open'));
    await shot('studio-scan-the-qr-rail');
    // controller.plus answers again: the code is registered and shown.
    stub.control.fail = false;
    await page.waitForFunction(re => new RegExp(re).test(document.querySelector('#room-code').textContent), {timeout: 10000}, CODE.source);
    assert.ok(stub.codes.has(await lcd()));
    await shot('studio-code-rail');
  }
});
