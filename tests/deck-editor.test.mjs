import "./support/reserved-ports.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { tr } from '../runtime/web/locale.mjs';
import { createDeckStore, validateDeck } from '../runtime/decks.mjs';
import { deckSurface, DECK_ICONS, DECK_COLORS, keyColor } from '../runtime/web/deck-surface.mjs';
import { ALLOWED_KEYS } from '../runtime/web/preset-model.mjs';
import { documentFixture, deferred } from './support/dom.mjs';

async function setup({ beforeSave = async () => {}, games = [], integration = () => ({ connected: false }), askDelete = async () => true } = {}) {
  const document = documentFixture(), store = createDeckStore({ games }), calls = [], timers = new Map();
  const create = document.createElement;
  document.createElement = tag => { const el = create(tag); if (tag === 'canvas') el.getContext = () => ({ scale() {} }); return el; };
  const source = await fs.readFile(new URL('../runtime/web/deck-editor.mjs', import.meta.url), 'utf8');
  const context = vm.createContext({ document, tr, navigator: { userAgent: 'Mac' }, structuredClone,
    ALLOWED_KEYS, DECK_ICONS, DECK_COLORS, keyColor, deckSurface,
    createSurfaceView: () => ({ show() {} }), padTheme: () => ({}), paintKey() {},
    helpButton: () => create('button'), confirmDelete: async () => true,
    window: { addEventListener() {}, removeEventListener() {} },
    setTimeout(fn) { const id = timers.size + 1; timers.set(id, fn); return id; }, clearTimeout(id) { timers.delete(id); },
  });
  vm.runInContext(source.replace(/^import .*;\n/gm, '').replace('export function createDeckEditor', 'function createDeckEditor') + '\nglobalThis.factory = createDeckEditor;', context);
  const editor = context.factory({ askDelete: (...args) => askDelete(...args), api: async (method, route, body) => {
    calls.push({ method, route, body: body && structuredClone(body) });
    if (route === '/api/decks' && method === 'GET') return { decks: store.list(), choices: {} };
    if (route === '/api/decks' && method === 'POST') { await beforeSave(body); return store.save(body); }
    if (route === '/api/steam/library') return games;
    if (route === '/api/obs' || route === '/api/streamerbot') return integration(route);
    return {};
  } });
  await editor.open('media');
  editor.decks.find(d=>d.id==='media').columns=5;editor.decks.find(d=>d.id==='media').rows=3;
  const el = id => document.getElementById(id);
  el('deck-key-select').value = editor.decks.find(d => d.id === 'media').pages[0].keys[0].id;
  await el('deck-key-select').emit('change');
  const selects = () => el('deck-inspector').all().filter(n => n.tagName === 'select');
  const choose = async type => { const select = selects().find(n => n.dataset.actionType); select.value = type; await select.emit('change'); };
  const operation = async value => { const select = selects().find(n => !n.dataset.actionType && n.options.some(o => o.value === value)); assert(select, value); select.value = value; await select.emit('change'); };
  return { editor, store, el, calls, choose, operation, timers, current: () => editor.decks.find(d => d.id === 'media'), save: () => el('deck-close').emit('click') };
}

test('volume level and Steam operation changes always produce valid saved actions', async () => {
  const c = await setup();
  await c.choose('volume'); await c.operation('set'); await c.save();
  assert.deepEqual(c.store.get('media').pages[0].keys[0].action, { type: 'volume', op: 'set', value: .5 });
  await c.operation('up'); await c.save();
  assert.deepEqual(c.store.get('media').pages[0].keys[0].action, { type: 'volume', op: 'up' });
  await c.choose('steam'); await c.operation('launch');
  c.current().pages[0].keys[0].action.appId = '42';
  await c.operation('library'); await c.save();
  assert.deepEqual(c.store.get('media').pages[0].keys[0].action, { type: 'steam', op: 'library' });
});

test('deleting a page repairs links in taps, holds, double taps and multi-actions', async () => {
  const c = await setup(), d = c.current(), first = d.pages[0];
  await c.el('deck-pages').children.at(-1).click();
  const removed = d.pages.at(-1), go = () => ({ type: 'page', page: removed.id });
  first.keys[0].action = go(); first.keys[0].hold = go(); first.keys[0].double = { type: 'multi', steps: [{ action: go(), delay: 0 }] };
  await c.el('page-delete').click(); await c.save();
  const saved = c.store.get('media');
  assert.equal(saved.pages.length, 1); assert.doesNotThrow(() => validateDeck(saved));
  assert.equal(saved.pages[0].keys[0].double.steps[0].action.page, first.id);
});

test('page Delete removes the page its dialog named even when the decks reload and another deck opens meanwhile', async () => {
  const asked = deferred(), answer = deferred();
  const c = await setup({ askDelete: async () => { asked.resolve(); return answer.promise; } });
  await c.el('deck-pages').children.at(-1).click();
  await c.save();
  assert.equal(c.store.get('media').pages.length, 2);
  await c.editor.open('media');
  const deleting = c.el('page-delete').click(); await asked.promise;
  // While the dialog is open the decks reload (an import or a build does this) and another deck opens.
  await c.editor.open('browser');
  answer.resolve(true); await deleting;
  for (const fn of [...c.timers.values()]) await fn();
  await c.save();
  assert.equal(c.store.get('media').pages.length, 1, 'the named page is deleted from the named deck');
  assert.equal(c.store.get('browser').pages.length, 1, 'the deck now open is untouched');
});

test('overlapping saves serialize; Escape waits for the final save', async () => {
  const started = deferred(), finish = deferred(); let count = 0;
  const c = await setup({ beforeSave: async () => { if (++count === 1) { started.resolve(); await finish.promise; } } });
  c.el('deck-name').value = 'First'; await c.el('deck-name').emit('input');
  const closing = c.save(); await started.promise;
  c.el('deck-name').value = 'Second'; await c.el('deck-name').emit('input');
  let prevented = false;
  const escaping = c.el('deck-dialog').emit('cancel', { preventDefault() { prevented = true; } });
  assert.equal(c.calls.filter(c => c.method === 'POST').length, 1);
  assert.equal(c.el('deck-dialog').open, true); finish.resolve(); await Promise.all([closing, escaping]);
  assert.equal(prevented, true); assert.equal(c.store.get('media').name, 'Second');
  assert.equal(c.el('deck-dialog').open, false);
});

test('a rejected save keeps the editor and edits open for retry', async () => {
  let reject = true;
  const c = await setup({ beforeSave: async () => { if (reject) throw Error('Could not save'); } });
  c.el('deck-name').value = 'Keep this edit'; await c.el('deck-name').emit('input'); await c.save();
  assert.equal(c.el('deck-dialog').open, true); assert.equal(c.el('deck-saved').textContent, 'Not saved');
  reject = false; await c.save();
  assert.equal(c.store.get('media').name, 'Keep this edit'); assert.equal(c.el('deck-dialog').open, false);
});

test('a second save failure during closing leaves the latest edit open', async () => {
  const started = deferred(), finish = deferred(); let count = 0;
  const c = await setup({ beforeSave: async () => { if (++count === 1) { started.resolve(); await finish.promise; } else throw Error('Second save failed'); } });
  c.el('deck-name').value = 'First'; await c.el('deck-name').emit('input');
  const firstClose = c.save(); await started.promise;
  c.el('deck-name').value = 'Latest'; await c.el('deck-name').emit('input');
  const secondClose = c.save(); finish.resolve(); await Promise.all([firstClose, secondClose]);
  assert.equal(c.el('deck-dialog').open, true);
  assert.equal(c.el('deck-name').value, 'Latest'); assert.equal(c.el('deck-saved').textContent, 'Not saved');
});

test('a full page cannot hide keys when shrinking or exceed the 32-key storage limit', async () => {
  const c = await setup(), p = c.current().pages[0];
  while (p.keys.length < 15) await c.el('deck-add-key').click();
  assert.equal(p.keys.length, 15); assert.equal(c.el('deck-add-key').disabled, true);
  c.el('deck-columns').value = '3'; await c.el('deck-columns').emit('change');
  assert.equal(c.current().columns, 5); assert.match(c.el('deck-error').textContent, /making the grid smaller/);
  c.el('deck-columns').value = '8'; await c.el('deck-columns').emit('change');
  c.el('deck-rows').value = '5'; await c.el('deck-rows').emit('change');
  while (p.keys.length < 32) await c.el('deck-add-key').click();
  assert.equal(c.el('deck-add-key').disabled, true); await c.save(); assert.equal(c.store.get('media').pages[0].keys.length, 32);
});

test('Steam pages keep every game and fit the storage limit on an 8 by 5 grid', async () => {
  const games = Array.from({ length: 65 }, (_, i) => ({ appId: String(i + 1), name: 'Game ' + (i + 1) }));
  const c = await setup({ games });
  c.el('deck-columns').value = '8'; await c.el('deck-columns').emit('change');
  c.el('deck-rows').value = '5'; await c.el('deck-rows').emit('change');
  await c.el('deck-steam').click(); await c.save();
  const pages = c.store.get('media').pages.filter(p => p.name.startsWith('Steam '));
  assert(pages.every(p => p.keys.length <= 32));
  assert.equal(pages.flatMap(p => p.keys).filter(k => k.action.op === 'launch').length, 65);
});

test('timer input saves whole seconds even when number fields contain fractions', async () => {
  const c = await setup(); await c.choose('timer');
  const fields = c.el('deck-inspector').all();
  const minutes = fields.find(n => n.attributes['aria-label'] === 'Timer minutes');
  const seconds = fields.find(n => n.attributes['aria-label'] === 'Timer seconds');
  minutes.value = '1.25'; await minutes.emit('input'); seconds.value = '0.5'; await seconds.emit('input'); await c.save();
  assert.equal(c.store.get('media').pages[0].keys[0].action.seconds, 76);
});

test('streaming pickers refresh a cached disconnected state when reopened', async () => {
  let connected = false;
  const c = await setup({ integration: route => ({ connected, scenes: ['Game'], actions: route.includes('streamerbot') ? [{ id: 'cheer', name: 'Cheer', group: 'Stream' }] : [] }) });
  await c.choose('streamerbot'); await new Promise(setImmediate);
  assert(c.el('deck-inspector').all().some(n => n.textContent === 'Connect Streamer.bot in Streaming tools on the left.'));
  connected = true; await c.choose('hotkey'); await c.choose('streamerbot'); await new Promise(setImmediate);
  assert(!c.el('deck-inspector').all().some(n => n.textContent === 'Connect Streamer.bot in Streaming tools on the left.'));
  connected = false; await c.choose('obs'); await new Promise(setImmediate);
  connected = true; await c.choose('hotkey'); await c.choose('obs'); await new Promise(setImmediate);
  assert(c.el('deck-inspector').all().some(n => n.textContent === 'OBS is connected.'));
});
