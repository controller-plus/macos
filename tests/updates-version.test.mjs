// The installed version beside the Settings title: made once from the updater's currentVersion,
// rewritten only when it changes, copied only on a click. A fake page and a fake clipboard: no
// browser, no real clipboard, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mountUpdates } from '../runtime/web/updates.mjs';

class FakeNode {
  constructor(page, tag, id = '') {
    Object.assign(this, { page, tagName: tag, id, dataset: {}, attributes: {}, listeners: {}, writes: 0, text: '', parent: null, children: [], disabled: false, hidden: false, autofocus: false });
  }
  get textContent() { return this.text; }
  set textContent(value) { this.writes++; this.text = String(value); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  async emit(type) { if (!this.disabled) await Promise.all((this.listeners[type] || []).map(fn => fn({ target: this }))); }
  append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
  after(node) { const list = this.parent.children; list.splice(list.indexOf(this) + 1, 0, node); node.parent = this.parent; }
}
function page() {
  const all = [], make = (tag, id) => { const node = new FakeNode(doc, tag, id); all.push(node); return node; };
  const doc = {
    createElement: tag => make(tag),
    getElementById: id => all.find(node => node.id === id && node.parent) || null,
  };
  const body = make('body'), heading = make('div'), title = make('h2', 'settings-title'), done = make('button', 'settings-close');
  title.text = 'Settings'; heading.append(title, done); body.append(heading);
  for (const id of ['app-version', 'update-check', 'update-channel', 'update-notice', 'update-title', 'update-message', 'update-install', 'update-progress', 'update-fallback', 'update-notes']) body.append(make('div', id));
  return { doc, heading, title, done };
}
const timers = () => { const queued = []; return { queued, setTimeout: fn => queued.push(fn), clearTimeout() {} }; };
const settle = () => new Promise(resolve => setImmediate(resolve));
function mount(doc, state, clipboard) {
  const t = timers();
  const stop = mountUpdates({ root: doc, timers: t, clipboard, request: async () => ({ json: async () => state.now }) });
  return { stop, poll: async () => { await t.queued.at(-1)(); await settle(); } };
}

test('Settings shows the installed version next to its title, once, from currentVersion only', async () => {
  const { doc, heading, title, done } = page(), state = { now: { enabled: true, channel: 'direct', phase: 'available', currentVersion: '1.17.0', availableVersion: '1.18.0' } };
  const { stop, poll } = mount(doc, state);
  await settle();
  const key = doc.getElementById('settings-version');
  assert.deepEqual(heading.children.map(node => node.id), ['settings-title', 'settings-version', 'settings-close']);
  assert.equal(key.tagName, 'button'); assert.equal(key.type, 'button'); assert.equal(key.className, 'chip-btn');
  assert.equal(key.textContent, 'v1.17.0'); assert.equal(key.disabled, false); assert.equal(key.title, 'Copy the version number');
  assert.equal(key.attributes['aria-live'], 'polite'); assert.equal(title.textContent, 'Settings');
  assert.equal(done.autofocus, true, 'Done keeps the first focus when Settings opens');
  const writes = key.writes;
  for (let i = 0; i < 3; i++) await poll();
  assert.equal(key.writes, writes, 'an unchanged version is not rewritten');
  assert.equal(heading.children.length, 3, 'no duplicate nodes');
  state.now = { ...state.now, availableVersion: '9.9.9' }; await poll();
  assert.equal(key.textContent, 'v1.17.0', 'never the offered version');
  stop();
  // Mounting again (a reloaded studio script) reuses the same key.
  const again = mount(doc, state); await settle(); again.stop();
  assert.equal(doc.getElementById('settings-version'), key);
  assert.equal(heading.children.filter(node => node.id === 'settings-version').length, 1);
});

test('development builds say so and copy nothing', async () => {
  const { doc } = page(), copies = [];
  const { stop } = mount(doc, { now: { enabled: false, channel: 'development', phase: 'idle' } }, { writeText: async text => copies.push(text) });
  await settle();
  const key = doc.getElementById('settings-version');
  assert.equal(key.textContent, 'Development'); assert.equal(key.disabled, true);
  key.disabled = false; await key.emit('click');
  assert.deepEqual(copies, []); assert.equal(key.textContent, 'Development');
  stop();
});

test('a click copies the version with feedback that leaves on blur, and a refused copy says so', async () => {
  const { doc } = page(), copies = [];
  let refuse = false;
  const clipboard = { writeText: async text => { if (refuse) throw new Error('denied'); copies.push(text); } };
  const { stop } = mount(doc, { now: { enabled: true, channel: 'direct', phase: 'current', currentVersion: 'v1.17.0' } }, clipboard);
  await settle();
  const key = doc.getElementById('settings-version');
  assert.equal(key.textContent, 'v1.17.0', 'a leading v is not doubled');
  await key.emit('click');
  assert.deepEqual(copies, ['Controller+ 1.17.0']); assert.equal(key.textContent, 'Copied');
  await key.emit('blur'); assert.equal(key.textContent, 'v1.17.0');
  refuse = true; await key.emit('click');
  assert.equal(key.textContent, 'Could not copy'); assert.equal(copies.length, 1);
  await key.emit('pointerleave'); assert.equal(key.textContent, 'v1.17.0');
  stop();
  const bare = page();
  const bareMount = mount(bare.doc, { now: { enabled: true, phase: 'current', currentVersion: '1.17.0' } }, undefined); await settle();
  const plain = bare.doc.getElementById('settings-version');
  await plain.emit('click'); assert.equal(plain.textContent, 'Could not copy', 'no clipboard API is a refusal, not a crash');
  bareMount.stop();
});

test('a page without the Settings title gets no version key and still runs the updater', async () => {
  const doc = { createElement: () => assert.fail('nothing to create'), getElementById: id => id === 'settings-title' || id === 'settings-version' ? null : { textContent: '', addEventListener() {}, dataset: {} } };
  const t = timers();
  const stop = mountUpdates({ root: doc, timers: t, request: async () => ({ json: async () => ({ enabled: true, currentVersion: '1.17.0', phase: 'current' }) }) });
  await settle(); assert.equal(t.queued.length, 1); stop();
});
