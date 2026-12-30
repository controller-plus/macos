import './support/reserved-ports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {studioBrowser, studioPage} from './support/studio-browser.mjs';
import {OPTION_HELP} from '../runtime/web/option-help.mjs';

// hello@controller.plus in the desktop studio: on the first screen, in the rail once a phone is paired,
// in Settings, Connection details and Report a problem. The address is visible text and a blank mail link.
// Copy email works from the keyboard, says so at once, and falls back to selecting the address.
// The page's clipboard is a fake that only records, the mail link is never followed (the studio blocks it
// in automated browsers and this test blocks it again), and nothing is copied without a press.
// Pictures go to CONTACT_CAPTURES when it is set.
const captures = process.env.CONTACT_CAPTURES || '';
const ADDRESS = 'hello@controller.plus';

async function fakeClipboard(page) {
  await page.evaluate(() => {
    window.__writes = []; window.__execs = []; window.__followed = [];
    const fake = {writeText: async text => { window.__writes.push(text); }};
    Object.defineProperty(navigator, 'clipboard', {configurable: true, get: () => window.__clipboard === undefined ? fake : window.__clipboard});
    const exec = document.execCommand.bind(document);
    document.execCommand = (...args) => { window.__execs.push(args[0]); return args[0] === 'copy' ? false : exec(...args); };
    // Runs after the studio's own handlers: records whether the studio stopped the mail link, then stops it anyway.
    window.addEventListener('click', e => { const a = e.target.closest?.('a[href^="mailto:"]'); if (a) { window.__followed.push({href: a.getAttribute('href'), blocked: e.defaultPrevented}); e.preventDefault(); } });
  });
}
// `copies`: this place also has the Copy email key.
const layout = (page, box, copies = true) => page.evaluate((box, copies) => {
  const r = e => e.getBoundingClientRect(), hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const contact = document.querySelector(box), mail = contact.querySelector('.contact-mail'), copy = contact.querySelector('.contact-copy');
  const inWindow = e => { const b = r(e); return b.width > 0 && b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight; };
  const others = ['#qr-open', '.pairing-panel', '#settings-open', '.phones-card', '#usage-notice', '.status-card'].map(s => document.querySelector(s)).filter(e => e?.checkVisibility());
  // The topmost element at the middle of each key is the key itself: nothing covers it.
  const top = e => { const b = r(e), at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return at === e || e.contains(at); };
  return {visible: mail.checkVisibility() && copy.checkVisibility() === copies, text: mail.textContent, href: mail.getAttribute('href'), inWindow: inWindow(mail) && (!copies || inWindow(copy)),
    clear: others.filter(o => !o.contains(contact) && !contact.contains(o)).every(o => !hit(r(o), r(contact))), uncovered: top(mail) && (!copies || top(copy)),
    overflow: document.documentElement.scrollWidth > innerWidth, keyName: copy.getAttribute('aria-label') || copy.textContent};
}, box, copies);

test('hello@controller.plus: visible, a blank mail link, and Copy email only when pressed', {timeout: 180000}, async t => {
  if (captures) await fs.mkdir(captures, {recursive: true});
  const browser = await studioBrowser(t);
  const c = await studioPage(t, browser, 900, 640, {ask: false});
  const {page} = c;
  const shot = async name => { if (captures) await page.screenshot({path: path.join(captures, name + '.png')}); };
  await fakeClipboard(page);
  const writes = () => page.evaluate(() => window.__writes.slice());

  // 1. The first screen, at the smallest window: the QR card in the middle, the address in the rail.
  await page.waitForFunction(() => document.body.classList.contains('first-open') && document.querySelector('#qr').naturalWidth > 0);
  let l = await layout(page, '.rail-contact', false);
  assert.equal(l.text, ADDRESS); assert.equal(l.href, 'mailto:' + ADDRESS, 'a blank mail link: no subject, no body');
  assert.ok(l.visible && l.inWindow && l.uncovered, 'the address is on screen and nothing covers it: ' + JSON.stringify(l));
  assert.ok(l.clear, 'the contact line touches neither the QR card nor the other rail parts');
  assert.equal(l.overflow, false);
  assert.match(l.keyName, /Copy email/);
  assert.ok(await page.$eval('#qr', e => e.getBoundingClientRect().width >= 200), 'the QR keeps its size');
  // Tabbing through the page copies nothing.
  for (let i = 0; i < 12; i++) await page.keyboard.press('Tab');
  assert.deepEqual(await writes(), [], 'nothing is copied before Copy email is pressed');
  await shot('1-first-screen-900x640');

  // 2. Settings has Copy email. From the keyboard: the bare address, once, said at once.
  const box = '#settings-dialog .contact', said = box + ' .contact-said';
  await page.click('#settings-open'); await page.waitForSelector('#settings-dialog[open]');
  await page.$eval(box, e => e.scrollIntoView({block: 'center'}));
  await page.focus(box + ' .contact-copy');
  await page.keyboard.press('Enter');
  await page.waitForFunction(q => document.querySelector(q).textContent !== '', {}, said);
  assert.deepEqual(await writes(), [ADDRESS]);
  assert.equal(await page.$eval(said, e => e.checkVisibility() && e.textContent), 'Copied ' + ADDRESS);
  await shot('2-copied');
  await page.keyboard.press('Space');
  await page.waitForFunction(n => window.__writes.length === n, {}, 2);
  assert.deepEqual(await writes(), [ADDRESS, ADDRESS], 'Space works too, one copy per press');

  // 3. No clipboard here: the address is selected and the shortcut named. A refused clipboard is the same.
  for (const refuse of [null, {writeText: () => Promise.reject(new Error('denied'))}]) {
    await page.evaluate(refuse => { window.__clipboard = refuse ? {writeText: () => Promise.reject(new Error('denied'))} : null; getSelection().removeAllRanges(); document.querySelector('#settings-dialog .contact-said').textContent = ''; }, !!refuse);
    await page.click(box + ' .contact-copy');
    await page.waitForFunction(q => /^Selected\. Press (Ctrl\+C|⌘C) to copy it\.$/.test(document.querySelector(q).textContent), {}, said);
    assert.equal(await page.evaluate(() => getSelection().toString()), ADDRESS);
  }
  assert.deepEqual(await page.evaluate(() => window.__execs), [], 'the fallback never runs a copy command');
  await shot('3-no-clipboard');
  await page.evaluate(() => { window.__clipboard = undefined; getSelection().removeAllRanges(); });
  await page.click('#settings-close');

  // 4. The mail link: the studio stops it in a test browser and says so. No mail app opens.
  const before = page.url();
  await page.click('.rail-contact .contact-mail');
  await page.waitForFunction(() => /Email is off in this test browser/.test(document.querySelector('.rail-contact .contact-said').textContent));
  assert.deepEqual(await page.evaluate(() => window.__followed), [{href: 'mailto:' + ADDRESS, blocked: true}]);
  assert.equal(page.url(), before);

  // 5. Paired: the rail keeps the address, still clear of the roster and Settings, also at a short window.
  await c.phone({name: 'Contact phone'});
  await page.waitForFunction(() => !document.body.classList.contains('first-open'));
  for (const [w, h] of [[900, 640], [800, 520]]) {
    await page.setViewport({width: w, height: h});
    await new Promise(r => setTimeout(r, 250));
    l = await layout(page, '.rail-contact', false);
    assert.ok(l.visible && l.inWindow && l.uncovered && l.clear && !l.overflow, `paired at ${w}x${h}: ` + JSON.stringify(l));
    await shot(`4-paired-${w}x${h}`);
  }
  await page.setViewport({width: 900, height: 640});

  // 6. Settings, Connection details and Report a problem each show the address with Copy email.
  await page.click('#settings-open');
  await page.waitForSelector('#settings-dialog[open]');
  await page.$eval('#settings-dialog .contact', e => e.scrollIntoView({block: 'center'}));
  l = await layout(page, '#settings-dialog .contact');
  assert.ok(l.visible && l.inWindow && l.uncovered && l.href === 'mailto:' + ADDRESS, 'settings: ' + JSON.stringify(l));
  const n = (await writes()).length;
  await page.focus('#settings-dialog .contact-copy');
  await page.keyboard.press('Enter');
  await page.waitForFunction(n => window.__writes.length === n + 1, {}, n);
  assert.equal(await page.$eval('#settings-dialog .contact-said', e => e.textContent), 'Copied ' + ADDRESS);
  await shot('5-settings');
  await page.click('#details-open');
  await page.waitForSelector('#details-dialog[open]');
  await page.waitForFunction(() => document.querySelector('#details-now').children.length > 0);
  l = await layout(page, '.details-contact');
  assert.ok(l.visible && l.inWindow && l.uncovered && l.href === 'mailto:' + ADDRESS, 'details: ' + JSON.stringify(l));
  await shot('6-details');
  await page.click('#details-report');
  await page.waitForSelector('#report-dialog[open]');
  l = await layout(page, '.report-contact');
  assert.ok(l.visible && l.inWindow && l.uncovered && l.href === 'mailto:' + ADDRESS, 'report: ' + JSON.stringify(l));
  // The report keeps its own email with the report in it. The contact link stays blank.
  assert.match(await page.$eval('#report-email', e => e.getAttribute('href')), /^mailto:hello@controller\.plus\?subject=/);
  await shot('7-report');
  assert.equal((await writes()).length, n + 1, 'opening dialogs copies nothing');
  assert.ok((await writes()).every(w => w === ADDRESS), 'only the bare address is ever copied');
});

test('usage note: names profile counts and app health, and what is never sent', () => {
  const help = OPTION_HELP['usage-data'];
  assert.match(help, /how many profiles are made/);
  assert.match(help, /how well the app runs \(how long it ran, whether it slowed down and whether it crashed\)/);
  assert.match(help, /Never names, pairing data, keys, typed text or addresses, and never what your buttons do\./);
  assert.doesNotMatch(help, /[;—]/);
});
