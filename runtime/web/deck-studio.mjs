import { tr, currentTag } from './locale.mjs';
// The Button deck editor. The picture is the deck exactly as this phone draws it; above it, one
// key per page (app pages wear their apps' icons); beside it, the page or the clicked key; under
// it, the key shelf: every action drawn as the key it makes. Nothing selected: a click on the
// shelf adds that key. A key selected: a click on the shelf changes it. No forms of dropdowns.
import {mixTheme} from "../sdk/web/look-mix.mjs";
import {deckSurface, keyColor, DECK_COLORS, DECK_ICONS} from './deck-surface.mjs';
import {saidSurface} from './said-surface.mjs';
import {pick as choice} from './pick.mjs';
import {normalizeSurface, layoutSurface, surfaceFit, keyGrid} from '../sdk/src/surface.mjs';
import {paintSurfaceShell, paintSurfaceLCD, paintMenuKey, lcdGeometry, paintKey, surfaceOutline} from '../sdk/web/surface-paint.mjs';
import {paintBodyGlow, seeThroughBody, BODY_GLOW} from '../sdk/web/body-glow.mjs';
import {previewTheme} from './look-themes.mjs';
import {ALLOWED_KEYS} from './preset-model.mjs';
import {PRO_ACTIONS} from './pro-model.mjs';
import {helpButton} from './help.mjs';
import {catalog, SHELVES, shortcutEntry, shortcutText, recipeKeys, recipeForApp, RECIPES, APPS, osOf, phoneIcon, COLORS} from './deck-catalog.mjs';

const el = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children.filter(v => v != null && v !== false)); return n; };
const uid = () => crypto.randomUUID().replaceAll('-', '').slice(0, 16);
const short = (s, n = 14) => Array.from(String(s || '')).slice(0, n).join('');
const reportError = e => { const line = document.getElementById('error'); if (line) line.textContent = e?.message || String(e); };
// What each phone's editor was showing: it outlives a redraw.
const memory = new Map();
// What the computer reported, kept between redraws: its apps, their icons, Steam games, OBS.
let appsList = null, steamList = null, obsState = null;
const iconURLs = new Map();
const PLATFORM = {macOS: 'darwin', Windows: 'win32', Linux: 'linux'};
const MOD_KEYS = ['Meta', 'Control', 'Alt', 'Shift'];
// The page's one accent colour (--mode, desktop.mjs), for what is drawn on the picture.
const ACCENT = '#ff5a5f';

/** The words for what an action does, as the key card prints them. */
function doesText(a, platform, d) {
  if (!a) return tr('Nothing');
  switch (a.type) {
    case 'hotkey': return a.keys.length ? (shortcutEntry(a.keys, platform)?.name ? tr(shortcutEntry(a.keys, platform).name) + ' · ' : '') + shortcutText(a.keys, platform) : tr('A shortcut not recorded yet');
    case 'text': return a.text ? tr('Types') + ' “' + short(a.text, 40) + (a.text.length > 40 ? '…' : '') + '”' : tr('Types text you write below');
    case 'media': return {'play-pause': tr('Play or pause'), next: tr('Next track'), previous: tr('Previous track')}[a.key];
    case 'volume': return {up: tr('Volume up'), down: tr('Volume down'), mute: tr('Mutes or unmutes the sound'), set: tr('Sets the volume to ') + Math.round((a.value ?? 0) * 100) + '%'}[a.op];
    case 'mic': return {toggle: tr('Mutes or unmutes the microphone'), mute: tr('Mutes the microphone'), unmute: tr('Unmutes the microphone')}[a.op];
    case 'open': return a.target.kind === 'app' ? (a.target.value ? tr('Opens ') + (appsList?.find(x => x.value === a.target.value)?.name || Object.values(APPS).find(x => [x.mac, x.windows, x.linux].includes(a.target.value))?.name || tr('an app')) : tr('Opens an app you choose below')) : a.target.kind === 'url' ? (a.target.value ? tr('Opens ') + a.target.value : tr('Opens a website you write below')) : tr('Opens a file');
    case 'steam': return a.op === 'launch' ? tr('Starts a Steam game') : a.op === 'bigpicture' ? tr('Opens Steam Big Picture') : tr('Opens your Steam library');
    case 'page': return tr('Shows the page “{0}”',d?.pages.find(p => p.id === a.page)?.name || tr('Page'));
    case 'multi': return tr('Steps') + ': ' + a.steps.length;
    case 'obs': return a.op === 'mute-toggle' ? tr('OBS: mute “{0}”', a.input) : 'OBS: ' + ({scene: tr('switch to ') + a.scene, 'stream-start': tr('go live'), 'stream-stop': tr('stop the stream'), 'stream-toggle': tr('start or stop the stream'), 'record-toggle': tr('start or stop recording'), 'record-pause': tr('pause recording'), 'replay-save': tr('save the replay'), chapter: tr('add a chapter'), 'virtualcam-toggle': tr('virtual camera'), 'studio-transition': tr('Transition'), 'source-toggle': tr('show or hide ') + a.source}[a.op] || a.op);
    case 'counter': return tr('Counter') + ' “' + a.id + '”: ' + ({add: '+' + (a.step ?? 1), sub: '−' + (a.step ?? 1), reset: tr('back to 0')}[a.op]);
    case 'timer': return tr('Timer') + ' “' + a.id + '”: ' + ({start: tr('Start') + (a.seconds ? ' ' + Math.round(a.seconds / 60) + ' min' : ''), stop: tr('Pause'), reset: tr('Reset')}[a.op]);
    case 'streamerbot': return 'Streamer.bot: ' + a.name;
    case 'light': return 'Key Light: ' + a.op;
    case 'sound': return tr('Plays a sound');
    default: return '';
  }
}

// A page or a key named with one of the app's own words is written in the phone's language there, so it is here too.
// A sentence beside a heading that hides where it has no room: its title says it too.
const spare = e => { e.dataset.spare = ''; return e; };
const pageName = p => tr(p.name), onPhone = label => saidSurface({label}).label;

export function createDeckStudio({host, inspector, pageHost = null, keyHost = null, onKey = null, phone, deck, save, turnPage, request, upload, offer, openPro = null, beforeEdit, os = 'macOS', finish = 'classic', mixLook = null, animation = true, colour = null, lcdColour = null}) {
  if (!deck) return {monitor() {}, destroy() {}};
  const platform = PLATFORM[os] || 'darwin', mac = osOf(platform) === 'mac', computer = mac ? 'Mac' : os === 'Windows' ? 'PC' : currentTag === 'en' ? 'computer' : tr('Computer');
  const pro = phone.pro === true, newIcons = phone.newIcons === true, identities = phone.proIdentities || [];
  let d = structuredClone(deck);
  const state = memory.get(phone.id) || {page: 0, key: null, gesture: 'action', shelf: 'suggested', search: '', recording: false, armed: false, panel: null, flash: null, pro: ''};
  memory.set(phone.id, state);
  state.page = Math.max(0, Math.min(state.page, d.pages.length - 1));
  if (!pageOpen(d.pages[state.page])) state.page = 0;
  if (state.key && !page().keys.some(k => k.id === state.key)) { state.key = null; state.gesture = 'action'; }
  const events = new AbortController(), fieldTimers = new Map();
  let dead = false, drawing = false, pressed = '', pressTimer = 0, effectFrame = 0, lastEffect = 0, drag = null;
  const theme = mixLook ? mixTheme(mixLook) : previewTheme(finish, colour, lcdColour);
  const shelfEntries = catalog(platform);

  function page() { return d.pages[state.page]; }
  function key() { return page().keys.find(k => k.id === state.key) || null; }
  function pageOpen(p) { return !p?.proOwner || pro || identities.includes(p.proOwner); }
  const capacity = () => Math.min(32, (d.columns || 5) * (d.rows || 3));
  // Glass keys as this phone draws them: a free phone shows a glass deck's keys dark (deck-surface.mjs).
  const glass = () => d.style === 'glass' && pro;

  // ------------------------------------------------------------------------------------------
  // Saving: the edit changes the local draft at once; the queue applies only what changed to
  // the latest saved deck, in order (desktop.mjs, edit-queue.mjs).
  // A save rebuilds the stage, and this editor with it (desktop.mjs): set what the next editor
  // shows (in `state`) before saving, and do nothing in this one after the save.
  // The page may be drawn again while a question is open or while text waits to be saved. The edit
  // still counts: only what it changed goes to the latest deck.
  async function edit(fn, {redraw = true} = {}) {
    if (!await beforeEdit()) return false;
    const before = structuredClone(d);
    fn(d);
    if (redraw && !dead) { draw(); renderEditor(); }
    await save(structuredClone(d), before).catch(() => {});
    return !dead;
  }
  // Typing saves after a short pause, not every letter. The words as written stay in the field when
  // the page is drawn again (`state.writing`), until the field is left: a saved name is trimmed and
  // a website gets its https://, and neither may change under the hands of someone still writing.
  function typed(input, id, commit) {
    const place = JSON.stringify([id, page().id, state.key, state.gesture]), mine = () => state.writing?.input === input;
    const stop = field => { clearTimeout(fieldTimers.get(field)); fieldTimers.delete(field); };
    const save = () => { stop(input); if (mine()) state.writing.waiting = false; commit(input.value); };
    const wait = () => { stop(input); fieldTimers.set(input, setTimeout(save, 260)); };
    input.dataset.focusKey = id;
    if (state.writing?.place === place) {
      stop(state.writing.input);
      input.value = state.writing.text; state.writing = {...state.writing, input, save};
      if (state.writing.waiting) wait();
    }
    input.addEventListener('input', e => { if (e.isComposing) return; state.writing = {place, text: input.value, waiting: true, input, save}; wait(); });
    input.addEventListener('compositionend', () => input.dispatchEvent(new Event('input')));
    // Taken off the page by a redraw, a field is not left; nor when only the window loses the keyboard.
    const away = () => document.activeElement === input && !document.hasFocus();
    input.addEventListener('change', () => { if (dead || drawing) return; if (mine() && !away()) state.writing = null; save(); });
    input.addEventListener('blur', () => { if (dead || drawing || !mine() || away()) return; const {waiting} = state.writing; state.writing = null; if (waiting) save(); });
    return input;
  }
  // The page goes. If it is drawn again, its new field goes on with the words at once (typed);
  // without one (another phone or another control) they are saved from here.
  function keepWriting() {
    const writing = state.writing;
    if (writing) queueMicrotask(() => { if (state.writing !== writing) return; state.writing = null; if (writing.waiting) writing.save(); });
  }
  function needPro(text) {
    state.pro = text;
    renderEditor();
    reveal(inspector.querySelector('.deck-pro-note'));
  }

  // ------------------------------------------------------------------------------------------
  // The picture: the phone's own surface, painted with this phone's finish.
  const wrap = el('div', {className: 'deck-studio'}), pages = el('div', {className: 'deck-pages', role: 'group'}), art = el('div', {className: 'deck-art'});
  pages.setAttribute('aria-label', tr('Pages'));
  const canvas = el('canvas', {width: 1000, height: 470}), targets = el('div', {className: 'deck-targets'}), ctx = canvas.getContext('2d');
  art.append(canvas, targets); wrap.append(pages, el('div', {className: 'deck-stage'}, art)); host.append(wrap);
  // The glow behind the deck, as on the phone: its own layer under the picture, painted only when
  // the picture's size changes. It reaches past the picture's box so it fades out on the studio.
  const glow = el('canvas', {className: 'deck-glow'}); glow.setAttribute('aria-hidden', 'true'); art.style.isolation = 'isolate'; art.append(glow); // after the picture's canvas: it stays under it by z-index
  let glowKey = '';
  function paintGlow(fit, offset) {
    const key = JSON.stringify([fit.size, fit.scale, offset]);
    if (key === glowKey) return; glowKey = key;
    const reach = Math.ceil(BODY_GLOW.extent * fit.scale), w = 1000 + reach * 2, h = 470 + reach * 2, body = surfaceOutline(fit), cut = seeThroughBody(theme);
    glow.width = w; glow.height = h;
    Object.assign(glow.style, {position: 'absolute', zIndex: '-1', pointerEvents: 'none', left: -reach / 10 + '%', top: -reach / 4.7 + '%', width: w / 10 + '%', height: h / 4.7 + '%'});
    const g = glow.getContext('2d'); g.setTransform(fit.scale, 0, 0, fit.scale, offset[0] + reach, offset[1] + reach);
    paintBodyGlow(g, body, {...theme, bodyId: theme.bodyId || (colour ? null : finish)}, {cut: cut ? body : null});
  }
  // A click on the deck between its keys lets go of the selected key: the shelf adds keys again.
  art.addEventListener('click', e => { if (e.target.closest('.deck-hit,.deck-nav') || !state.key) return; stopRecording(); state.key = null; state.gesture = 'action'; draw(); renderEditor(); });
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const moving = () => animation && !!mixLook && theme.fx !== 'none' && !reduced.matches;

  function surfaceNow() {
    return saidSurface(deckSurface(d, state.page, {pro, identities, newIcons}));
  }
  function draw(artOnly = false, time = performance.now()) {
    if (dead) return;
    const view = surfaceNow(), desc = normalizeSurface(view.surface), fit = surfaceFit(1000, 470, {left: 0, right: 0, bottom: 0}), layout = layoutSurface(desc, fit);
    ctx.resetTransform(); ctx.clearRect(0, 0, 1000, 470);
    const offset = [(1000 - fit.size[0] * fit.scale) / 2, (470 - fit.size[1] * fit.scale) / 2];
    paintGlow(fit, offset);
    ctx.translate(...offset); ctx.scale(fit.scale, fit.scale);
    paintSurfaceShell(ctx, layout, fit, theme, finish, moving() ? time : null);
    if (!artOnly) targets.replaceChildren();
    for (const part of layout.parts) {
      if (part.node.type === 'lcd') {
        // The display as the phone draws it, with its MENU key: its words then keep to the glass.
        paintSurfaceLCD(ctx, part.rect, theme, part.node, {menu: !!part.menu, blink: true});
        if (part.menu) { const g = lcdGeometry(part.rect, true); paintMenuKey(ctx, g.menu, g.menuRadius, theme, false); }
      }
      if (part.node.type !== 'keys') continue;
      for (const cell of keyGrid(part.node, part.rect)) {
        const k = cell.key, r = cell.rect, nav = k.event === 'deck-page', add = k.event === 'deck-add', saved = !nav && !add ? page().keys.find(x => x.id === k.id) : null;
        if (add) paintAddKey(r, state.key === null);
        else paintKey(ctx, k, r, theme, {shape: part.node.shape, pressed: pressed === k.id, accent: ACCENT});
        if (state.flash === k.id) { ctx.save(); ctx.strokeStyle = ACCENT; ctx.lineWidth = 4; ctx.shadowColor = ACCENT; ctx.shadowBlur = 16; ctx.beginPath(); ctx.roundRect(r[0] - 4, r[1] - 4, r[2] + 8, r[3] + 8, 18); ctx.stroke(); ctx.restore(); }
        if (artOnly || (!saved && !nav && !add)) continue;
        targets.append(hitTarget(k, r, fit, offset, {nav, add, saved}));
      }
    }
  }
  function paintAddKey(r, on) {
    ctx.save();
    ctx.strokeStyle = on ? ACCENT : theme.print + 'aa'; ctx.lineWidth = on ? 3 : 2.4; ctx.setLineDash([9, 7]);
    if (on) { ctx.shadowColor = ACCENT; ctx.shadowBlur = 14; }
    ctx.beginPath(); ctx.roundRect(r[0] + 3, r[1] + 3, r[2] - 6, r[3] - 6, 14); ctx.stroke(); ctx.setLineDash([]); ctx.shadowBlur = 0;
    ctx.fillStyle = on ? ACCENT : theme.print; ctx.font = '800 ' + Math.round(r[3] * .36) + 'px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('+', r[0] + r[2] / 2, r[1] + r[3] * .44);
    ctx.font = '800 ' + Math.max(10, Math.round(r[3] * .13)) + 'px system-ui'; ctx.fillText('ADD', r[0] + r[2] / 2, r[1] + r[3] * .76);
    ctx.restore();
  }
  function hitTarget(k, r, fit, offset, {nav, add, saved}) {
    const b = el('button', {type: 'button', className: nav ? 'deck-nav' : 'deck-hit' + (add ? ' add-key' : '') + (saved?.id === state.key ? ' selected' : '')});
    b.dataset.key = nav ? k.id : add ? 'add' : saved.id;
    b.dataset.focusKey = 'deck-hit:' + b.dataset.key;
    b.setAttribute('aria-label', nav ? (k.payload.delta < 0 ? tr('Previous page') : tr('Next page')) : add ? tr('Add a key to ') + pageName(page()) : onPhone(saved.label) + ': ' + doesText(saved.action, platform, d));
    Object.assign(b.style, {left: (offset[0] + r[0] * fit.scale) / 10 + '%', top: (offset[1] + r[1] * fit.scale) / 4.7 + '%', width: r[2] * fit.scale / 10 + '%', height: r[3] * fit.scale / 4.7 + '%'});
    b.addEventListener('click', () => {
      if (nav) return showPage((state.page + k.payload.delta + d.pages.length) % d.pages.length);
      stopRecording();
      state.panel = null; state.pro = '';
      if (state.key !== saved.id) { state.key = saved.id; state.gesture = 'action'; }
      draw(); renderEditor(); reveal();
    });
    if (saved) {
      b.draggable = true;
      b.addEventListener('dragstart', e => { drag = saved.id; e.dataTransfer.setData('text/plain', saved.id); e.dataTransfer.effectAllowed = 'move'; });
      b.addEventListener('dragend', e => {
        // Dropped outside the picture: the key comes off the page.
        if (drag && e.dataTransfer.dropEffect === 'none') { const box = art.getBoundingClientRect(); if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) removeKey(drag); }
        drag = null;
      });
    }
    if (!nav) {
      b.addEventListener('dragover', e => e.preventDefault());
      b.addEventListener('drop', e => { e.preventDefault(); const id = e.dataTransfer.getData('text/plain'); drag = null; moveKeyTo(id, saved?.id ?? null); });
    }
    return b;
  }
  // Bring a part of the editor into view under the picture, which stays put (desktop.mjs).
  const reveal = (part = null) => requestAnimationFrame(() => inspector.closest('.page-editor')?.dispatchEvent(new CustomEvent('deck-reveal', {bubbles: true, detail: part})));

  // ------------------------------------------------------------------------------------------
  // Pages: one key per page above the picture. App pages wear their apps' icons.
  function appsOf(p) { const v = p?.followApp?.[osOf(platform)]; return !v ? [] : Array.isArray(v) ? v : [v]; }
  function appName(id) { return Object.values(APPS).find(a => [a.mac, a.windows, a.linux].includes(id))?.name || appsList?.find(a => a.value === id)?.name || String(id).split(/[./\\]/).filter(Boolean).at(-1)?.replace(/\.(exe|desktop|lnk)$/i, '') || id; }
  function appIcon(id, size = 22) {
    const holder = el('span', {className: 'app-icon', title: appName(id)});
    holder.style.setProperty('--size', size + 'px');
    holder.textContent = appName(id).slice(0, 1).toUpperCase();
    const known = Object.values(APPS).find(a => [a.mac, a.windows, a.linux].includes(id));
    if (known) holder.style.background = known.color;
    loadApps().then(list => {
      const app = list.find(a => a.value === id);
      if (app?.icon) iconURL(app).then(src => { if (src) { holder.textContent = ''; holder.style.background = 'none'; holder.append(el('img', {src, alt: ''})); } });
    });
    return holder;
  }
  function renderPages() {
    if (dead) return;
    pages.replaceChildren();
    d.pages.forEach((p, i) => {
      const apps = appsOf(p), on = i === state.page, open = pageOpen(p);
      const b = el('button', {type: 'button', className: 'deck-page' + (on ? ' on' : '') + (apps.length ? ' follows' : '') + (open ? '' : ' locked')});
      b.dataset.page = p.id; b.dataset.focusKey = 'deck-page:' + p.id;
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-label', pageName(p) + (apps.length ? tr(', shows while ') + apps.map(appName).join(' or ') + tr(' is in front') : i === 0 ? tr(', the first page') : ''));
      const art = el('span', {className: 'page-art'});
      if (apps.length) for (const id of apps.slice(0, 3)) art.append(appIcon(id, 20));
      else art.append(el('span', {className: 'page-glyph', textContent: i === 0 ? '⌂' : String(i + 1)}));
      b.append(art, el('span', {className: 'page-name', textContent: pageName(p)}));
      if (!open) b.append(el('span', {className: 'pro-tag', textContent: 'PRO'}));
      b.addEventListener('click', () => showPage(i));
      pages.append(b);
    });
    const add = el('button', {type: 'button', className: 'deck-page add'}, el('span', {className: 'page-glyph', textContent: '+'}), el('span', {className: 'page-name', textContent: tr('Page')}));
    add.dataset.focusKey = 'deck-page:add'; add.setAttribute('aria-label', tr('Add a page'));
    if (!pro) add.append(el('span', {className: 'pro-tag', textContent: 'PRO'}));
    add.disabled = d.pages.length >= 12;
    add.addEventListener('click', () => {
      if (!pro) return needPro(tr('Pages you add come with Pro: a page for any app or game that shows by itself, or a page you flip to.'));
      state.panel = {kind: 'new-page'}; state.key = null; renderEditor(); reveal();
    });
    pages.append(el('span', {className: 'option-with-help deck-add'}, add, helpButton('deck-pages')));
  }
  function showPage(i) {
    const target = d.pages[i];
    if (!pageOpen(target)) return needPro(tr('This page was added on a Pro phone. Pages you add come with Pro.'));
    stopRecording();
    state.page = i; state.key = null; state.gesture = 'action'; state.panel = null; state.pro = '';
    renderPages(); draw(); renderEditor();
    return turnPage?.(target.id);
  }

  // ------------------------------------------------------------------------------------------
  // The editor under the picture.
  function renderEditor() {
    if (dead) return;
    const active = document.activeElement, focused = state.focus || (inspector.contains(active) || pageHost?.contains(active) || keyHost?.contains(active) ? active?.dataset.focusKey : null);
    const caret = !state.focus && focused && typeof active.selectionStart === 'number' ? [active.value, active.selectionStart, active.selectionEnd, active.selectionDirection] : null;
    state.focus = null;
    drawing = true; inspector.replaceChildren(); pageHost?.replaceChildren(); keyHost?.replaceChildren(); drawing = false;
    const box = el('div', {className: 'deck-editor'});
    // Choosing an app for a new page is about that page, not the one shown.
    if (state.panel?.kind !== 'new-page') (pageHost || box).append(pageBar());
    if (state.pro && state.panel) box.append(proNote());
    if (state.panel) box.append(panel());
    else {
      const k = key();
      if (k) (keyHost || box).append(keyCard(k));
      box.append(shelf(k));
    }
    onKey?.(!!key() && !state.panel);
    inspector.append(box);
    const next = focused && [pageHost, keyHost, inspector].flatMap(part => [...(part?.querySelectorAll('[data-focus-key]') || [])]).find(n => n.dataset.focusKey === focused);
    next?.focus({preventScroll: true});
    if (next && caret && next.value === caret[0]) next.setSelectionRange?.(...caret.slice(1));
  }
  function proNote() {
    const note = el('div', {className: 'deck-pro-note', role: 'status'}, el('span', {className: 'pro-tag', textContent: 'PRO'}), el('span', {textContent: state.pro}));
    if (openPro) { const b = el('button', {type: 'button', className: 'btn primary small deck-pro-open', textContent: tr('Open Pro on {0}',phone.name)}); b.addEventListener('click', () => Promise.resolve(openPro()).catch(reportError)); note.append(b); }
    else note.append(el('span', {className: 'deck-pro-where', textContent: tr('Get Pro in the Controller+ app on this phone.')}));
    const close = el('button', {type: 'button', className: 'deck-pro-close editor-done', textContent: tr('OK')}); close.addEventListener('click', () => { state.pro = ''; renderEditor(); });
    note.append(close);
    return note;
  }
  // The page's name, what it follows, the look of every key, and removing the page.
  function pageBar() {
    const p = page(), apps = appsOf(p), first = state.page === 0;
    const bar = el('div', {className: 'deck-page-bar'});
    const name = typed(el('input', {value: pageName(p), maxLength: 24, className: 'lcd-input', ariaLabel: tr('Page name')}), 'deck-page-name', v => { const value = v.trim().slice(0, 24); if (value && value !== p.name && value !== pageName(p)) edit(x => { const target = x.pages.find(q => q.id === p.id); if (target) target.name = value; }, {redraw: false}).then(live => { if (live) { renderPages(); draw(); } }); });
    name.dataset.helpOption = 'page-name';
    bar.append(el('label', {className: 'inspector-field page-name-field'}, el('span', {textContent: tr('Page')}), name));
    const follow = el('div', {className: 'page-follow'});
    if (apps.length) {
      const icons = el('span', {className: 'follow-icons'}); for (const id of apps) icons.append(appIcon(id, 24));
      follow.append(el('span', {className: 'follow-text', textContent: tr('Shows by itself while')}), icons, el('span', {className: 'follow-text', textContent: (apps.length > 1 ? tr('one of these is') : appName(apps[0]) + ' is') + tr(' in front.')}));
    } else follow.append(el('span', {className: 'follow-text', textContent: first ? tr('Your phone’s main page.') : tr('A page you flip to with the arrows on your phone.')}));
    const change = el('button', {type: 'button', className: 'chip-btn follow-change', textContent: apps.length ? tr('Change apps') : tr('Follow an app')});
    change.dataset.focusKey = 'deck-follow'; change.dataset.helpOption = 'page-follow';
    change.addEventListener('click', () => { state.panel = {kind: 'follow'}; state.key = null; renderEditor(); reveal(inspector.querySelector('.deck-apps')); });
    follow.append(change);
    bar.append(follow);
    const tools = el('div', {className: 'page-tools'});
    const style = el('div', {className: 'deck-style', role: 'radiogroup', ariaLabel: tr('Keys')});
    style.dataset.helpOption = 'deck-style';
    for (const [id, title] of [['dark', tr('Dark')], ['glass', tr('Glass')]]) {
      // The choice this phone shows: a free phone shows a glass deck (from a Pro phone) as Dark.
      const on = (glass() ? 'glass' : 'dark') === id, b = el('button', {type: 'button', className: 'style-choice' + (on ? ' on' : ''), tabIndex: on ? 0 : -1});
      b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(on)); b.dataset.style = id; b.dataset.focusKey = 'deck-style:' + id;
      b.append(el('span', {className: 'style-art style-' + id}), el('span', {textContent: title}));
      if (id === 'glass' && !pro) b.append(el('span', {className: 'pro-tag', textContent: 'PRO'}));
      b.addEventListener('click', () => {
        if (on) return;
        if (id === 'glass' && !pro) return needPro(d.style === 'glass' ? tr('This deck has glass keys on Pro phones. This phone shows dark ones until it has Pro.') : tr('Glass keys come with Pro: dark glass keys with lit icons, like a studio deck.'));
        edit(x => { if (id === 'glass') x.style = 'glass'; else delete x.style; });
      });
      style.append(b);
    }
    tools.append(style);
    if (!first) {
      const remove = el('button', {type: 'button', className: 'chip-btn danger page-remove', textContent: tr('Remove page')});
      remove.dataset.focusKey = 'deck-page-remove'; remove.dataset.helpOption = 'remove-page';
      remove.addEventListener('click', removePage);
      tools.append(remove);
    }
    bar.append(tools);
    return bar;
  }
  function removePage() {
    const p = page(), index = state.page, previous = d.pages[Math.max(0, index - 1)].id;
    if (d.pages.length === 1 || index === 0) return;
    state.page = Math.max(0, index - 1); state.key = null; state.panel = null;
    edit(x => {
      x.pages = x.pages.filter(q => q.id !== p.id);
      const retarget = a => { if (a?.type === 'page' && a.page === p.id) a.page = previous; if (a?.type === 'multi') a.steps.forEach(s => retarget(s.action)); };
      for (const q of x.pages) for (const k of q.keys) for (const a of [k.action, k.hold, k.double]) retarget(a);
    }).then(live => { if (live) renderPages(); });
  }

  // The selected key: as it looks on the phone, its name, colour, icon, what each gesture does.
  function keyCard(k) {
    const card = el('section', {className: 'deck-keycard'}), here = page().id, slot = state.gesture;
    // The key these fields write to, wherever the studio is when the words are saved.
    const written = x => x.pages.find(q => q.id === here)?.keys.find(y => y.id === k.id);
    card.setAttribute('aria-label', tr('Selected key'));
    const preview = el('canvas', {className: 'key-preview', width: 240, height: 240});
    paintTile(preview, k, 120);
    const fields = el('div', {className: 'keycard-fields'});
    const shown = onPhone(k.label);
    const name = typed(el('input', {value: shown, maxLength: 14, className: 'lcd-input', ariaLabel: tr('Key name'), placeholder: tr('No name')}), 'deck-key-name', v => {
      const value = short(v.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ''));
      if (value !== k.label && value !== short(shown)) edit(x => { const target = written(x); if (target) target.label = value; }, {redraw: false}).then(live => { if (live) { draw(); paintTile(preview, key() || k, 120); } });
    });
    name.dataset.helpOption = 'key-name';
    const does = el('p', {className: 'key-does', textContent: k[slot] ? doesText(k[slot], platform, d) : tr('Nothing')});
    const top = el('div', {className: 'keycard-top'}, el('div', {className: 'key-preview-tray'}, preview), el('label', {className: 'inspector-field key-name-field'}, el('span', {textContent: tr('Name')}), name));
    // Tap, hold, double tap: which gesture the shelf below sets, and what it does now.
    const gestures = el('div', {className: 'key-gestures', role: 'radiogroup', ariaLabel: tr('When you')});
    gestures.dataset.helpOption = 'key-gesture';
    for (const [id, title] of [['action', tr('Tap')], ['hold', tr('Hold')], ['double', tr('Double tap')]]) {
      const on = slot === id, b = el('button', {type: 'button', className: 'gesture' + (on ? ' on' : '') + (id !== 'action' && k[id] ? ' set' : ''), tabIndex: on ? 0 : -1, textContent: title});
      b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(on)); b.dataset.gesture = id; b.dataset.focusKey = 'deck-gesture:' + id;
      if (k[id]) b.title = doesText(k[id], platform, d);
      b.addEventListener('click', () => { stopRecording(); state.gesture = id; renderEditor(); });
      gestures.append(b);
    }
    fields.append(top, el('div', {className: 'gesture-field'}, gestures), does);
    // Text to type, or a website: written here, saved as you type.
    const a = k[state.gesture];
    if (a?.type === 'text') {
      const box = typed(el('textarea', {value: a.text, maxLength: 1024, className: 'key-text', ariaLabel: tr('Text to type'), placeholder: tr('Write what this key types, such as your email address')}), 'deck-key-text', v => edit(x => { const t = written(x); if (!t?.[slot] || t[slot].type !== 'text') return; t[slot].text = v; if (slot === 'action' && (!t.label || t.label === 'Text' || t.label === short(a.text))) t.label = short(v) || tr('Text'); }, {redraw: false}).then(live => { if (live) { draw(); does.textContent = doesText(key()?.[slot], platform, d); } }));
      box.dataset.helpOption = 'key-text';
      fields.append(el('label', {className: 'inspector-field key-text-field'}, el('span', {textContent: tr('Types')}), box));
    } else if (a?.type === 'open' && a.target.kind === 'url') {
      const box = typed(el('input', {value: a.target.value, maxLength: 300, className: 'key-url', ariaLabel: tr('Website address'), placeholder: 'youtube.com/@yourchannel', spellcheck: false}), 'deck-key-url', v => {
        let value = v.trim(); if (value && !/^[a-z][a-z0-9+.-]*:/i.test(value)) value = 'https://' + value;
        let url = null; try { url = value ? new URL(value) : null; } catch {}
        if (value && (!url || !['http:', 'https:'].includes(url.protocol) || !url.hostname)) { does.textContent = tr('Write a website address, such as youtube.com'); return; }
        edit(x => { const t = written(x), s = t?.[slot]; if (s?.type !== 'open') return; s.target.value = url ? url.href : ''; if (slot === 'action' && url && ['Website', short(a.target.value.replace(/^https?:\/\/(www\.)?/, '').split('/')[0])].includes(t.label)) t.label = short(url.hostname.replace(/^www\./, '')); }, {redraw: false}).then(live => { if (live) { draw(); does.textContent = doesText(key()?.[slot], platform, d); } });
      });
      box.dataset.helpOption = 'key-website';
      fields.append(el('label', {className: 'inspector-field key-url-field'}, el('span', {textContent: tr('Website')}), box));
    } else if (a?.type === 'multi') fields.append(stepsEditor(k, a));
    // Colours and icons: lit LEDs and little keycaps, not lists.
    const colours = el('div', {className: 'key-colours', role: 'radiogroup', ariaLabel: tr('Colour')});
    colours.dataset.helpOption = 'key-colour';
    for (const c of DECK_COLORS) {
      const on = keyColor(k).toLowerCase() === c, b = el('button', {type: 'button', className: 'colour-led' + (on ? ' on' : ''), tabIndex: on ? 0 : -1});
      b.style.setProperty('--led', c); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(on)); b.setAttribute('aria-label', tr('Colour ') + c); b.dataset.focusKey = 'deck-colour:' + c;
      b.addEventListener('click', () => edit(x => { const t = x.pages[state.page].keys.find(y => y.id === k.id); if (t) t.color = c; }));
      colours.append(b);
    }
    const icons = el('div', {className: 'key-icons', role: 'radiogroup', ariaLabel: tr('Picture')});
    icons.dataset.helpOption = 'key-icon';
    // Only pictures this phone draws: an older phone has no copy or screenshot picture yet.
    for (const icon of [null, ...DECK_ICONS.filter(i => phoneIcon(i, newIcons) === i)]) {
      const on = (k.icon || null) === icon, b = el('button', {type: 'button', className: 'icon-cap' + (on ? ' on' : ''), tabIndex: on ? 0 : -1});
      b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(on)); b.setAttribute('aria-label', icon ? tr('Picture: ') + icon.replaceAll('-', ' ') : tr('No picture, a big name')); b.dataset.focusKey = 'deck-icon:' + icon;
      const c = el('canvas', {width: 64, height: 64}); b.append(c);
      paintIcon(c, icon, keyColor(k));
      b.addEventListener('click', () => edit(x => { const t = x.pages[state.page].keys.find(y => y.id === k.id); if (!t) return; if (icon) t.icon = icon; else delete t.icon; }));
      icons.append(b);
    }
    // Each is one line that shows what is chosen; the colours and pictures open under it.
    const now = el('canvas', {className: 'pick-icon', width: 64, height: 64}); paintIcon(now, k.icon || null, keyColor(k));
    const led = el('i', {className: 'pick-led'}); led.style.setProperty('--led', keyColor(k));
    fields.append(el('div', {className: 'keycard-looks'}, choice({title: tr('Colour'), value: led, content: colours, id: 'key-colour'}), choice({title: tr('Picture'), value: now, content: icons, id: 'key-icon'})));
    const tools = el('div', {className: 'keycard-tools'});
    if (state.gesture !== 'action' && k[state.gesture]) {
      const clear = el('button', {type: 'button', className: 'chip-btn gesture-clear', textContent: (state.gesture === 'hold' ? tr('Hold') : tr('Double tap')) + tr(' does nothing')});
      clear.dataset.helpOption = 'key-gesture-clear';
      clear.addEventListener('click', () => edit(x => { const t = x.pages[state.page].keys.find(y => y.id === k.id); if (t) delete t[state.gesture]; }));
      tools.append(clear);
    }
    const i = page().keys.findIndex(x => x.id === k.id);
    const left = el('button', {type: 'button', className: 'chip-btn key-move', textContent: '◀'}), right = el('button', {type: 'button', className: 'chip-btn key-move', textContent: '▶'});
    left.setAttribute('aria-label', tr('Move the key left')); right.setAttribute('aria-label', tr('Move the key right'));
    left.dataset.focusKey = 'deck-move-left'; right.dataset.focusKey = 'deck-move-right';
    left.disabled = i <= 0; right.disabled = i >= page().keys.length - 1;
    left.addEventListener('click', () => moveKeyBy(k.id, -1)); right.addEventListener('click', () => moveKeyBy(k.id, 1));
    const back = el('button', {type: 'button', className: 'chip-btn key-done', textContent: tr('Done')});
    back.dataset.focusKey = 'deck-key-done';
    back.addEventListener('click', () => { stopRecording(); state.key = null; state.gesture = 'action'; draw(); renderEditor(); });
    const remove = el('button', {type: 'button', className: 'chip-btn danger key-remove', textContent: tr('Remove key')});
    remove.dataset.focusKey = 'deck-key-remove'; remove.dataset.helpOption = 'remove-button';
    remove.addEventListener('click', () => removeKey(k.id));
    // One explanation for the pair of move keys.
    const moves = el('div', {className: 'inspector-field key-moves'}, el('span', {textContent: tr('Move')}), left, right);
    moves.dataset.helpOption = 'key-move';
    tools.append(moves, remove, back);
    fields.append(tools);
    card.append(fields);
    return card;
  }
  // Several steps on one key (Pro): the steps in order, each with its wait.
  function stepsEditor(k, a) {
    const box = el('div', {className: 'key-steps'}), here = page().id, slot = state.gesture;
    box.append(el('p', {className: 'steps-hint', textContent: a.steps.length ? tr('One press runs these in order. Click keys below to add more steps.') : tr('Click keys below to add them as steps. One press runs them in order.')}));
    const list = el('ol', {className: 'step-list'});
    a.steps.forEach((step, i) => {
      const c = el('canvas', {width: 72, height: 72}); paintTile(c, {...stepKey(step.action), id: 'step'}, 36);
      const wait = el('input', {type: 'number', min: 0, max: 10, step: 0.1, value: step.delay / 1000, className: 'step-wait', ariaLabel: tr('Wait before step ') + (i + 1) + ' (s)'});
      wait.dataset.helpOption = 'step-wait';
      typed(wait, 'deck-step-wait:' + i, v => edit(x => { const s = x.pages.find(q => q.id === here)?.keys.find(y => y.id === k.id)?.[slot]?.steps?.[i]; if (s) s.delay = Math.max(0, Math.min(10000, Math.round(Number(v) * 1000) || 0)); }, {redraw: false}));
      const remove = el('button', {type: 'button', className: 'step-remove', textContent: '×'}); remove.setAttribute('aria-label', tr('Remove step ') + (i + 1)); remove.dataset.helpOption = 'remove-step';
      remove.addEventListener('click', () => edit(x => { x.pages[state.page].keys.find(y => y.id === k.id)?.[state.gesture]?.steps.splice(i, 1); }));
      list.append(el('li', {className: 'step'}, el('span', {className: 'step-wait-line'}, tr('Wait '), wait, ' s'), c, el('span', {className: 'step-name', textContent: doesText(step.action, platform, d)}), remove));
    });
    const single = el('button', {type: 'button', className: 'chip-btn steps-off', textContent: tr('Make it one action again')});
    single.dataset.helpOption = 'key-steps';
    single.addEventListener('click', () => edit(x => { const t = x.pages[state.page].keys.find(y => y.id === k.id); if (!t) return; if (state.gesture === 'action') t.action = a.steps[0]?.action || {type: 'hotkey', keys: []}; else delete t[state.gesture]; }));
    box.append(list, single);
    return box;
  }
  const stepKey = action => { const e = shelfEntries.find(x => JSON.stringify(x.key.action) === JSON.stringify(action)); return e ? e.key : {label: action.type === 'hotkey' ? shortcutText(action.keys, platform) : action.type === 'text' ? tr('Text') : action.type, icon: action.type === 'hotkey' ? 'keyboard' : action.type === 'text' ? 'chat' : 'dot', color: COLORS.dark}; };

  // ------------------------------------------------------------------------------------------
  // The shelf: pick a key. Search covers every shelf.
  function specialTiles() {
    return [
      {id: 'record', name: state.recording ? 'Press the keys now…' : 'Press a shortcut', key: {label: state.recording ? tr('Listening') : tr('Shortcut'), icon: 'keyboard', color: COLORS.system}, group: 'suggested'},
      {id: 'app', name: 'Open an app', key: {label: tr('App'), icon: 'windows', color: COLORS.apps}, group: 'apps'},
      {id: 'website', name: 'Open a website', key: {label: tr('Website'), icon: 'globe', color: COLORS.web}, group: 'web'},
      {id: 'text', name: 'Type text', key: {label: tr('Text'), icon: 'chat', color: COLORS.text}, group: 'suggested'},
      {id: 'multi', name: 'Several steps, one press', pro: true, key: {label: tr('Steps'), icon: 'right', color: COLORS.system}, group: 'streaming'},
    ];
  }
  // The library contains fixed labels. Dynamic titles already contain a
  // game, page or device name and must never be translated as a whole.
  const tileName = entry => /^(?:steam|page|obs-scene|obs-mute):/.test(entry.id) ? entry.name : tr(entry.name);
  function shelfList() {
    const p = page(), recipe = appsOf(p).length ? recipeForApp(appsOf(p)[0], platform) : state.page === 0 ? 'home' : 'editing';
    const onPage = new Set(p.keys.map(k => JSON.stringify(k.action)));
    const pageTiles = d.pages.length > 1 ? d.pages.filter(q => q.id !== p.id).map(q => ({id: 'page:' + q.id, name: tr('Show the page “{0}”',pageName(q)), group: 'pages', key: {label: short(q.name), icon: 'right', color: COLORS.page, action: {type: 'page', page: q.id}}})) : [];
    const steam = (steamList || []).map(g => ({id: 'steam:' + g.appId, name: g.name, group: 'steam', key: {label: short(g.name), icon: 'gamepad', color: COLORS.steam, action: {type: 'steam', op: 'launch', appId: String(g.appId)}}}));
    const obs = obsState?.connected ? [...(obsState.scenes || []).map(scene => ({id: 'obs-scene:' + scene, name: tr('OBS: switch to “{0}”',scene), group: 'streaming', pro: true, key: {label: short(scene), icon: 'camera', color: COLORS.place, light: 'obs-scene:' + scene, action: {type: 'obs', op: 'scene', scene}}})), ...(obsState.inputs || []).map(input => ({id: 'obs-mute:' + input, name: tr('OBS: mute “{0}”',input), group: 'streaming', pro: true, key: {label: short(input), icon: 'mic-off', color: COLORS.talk, light: 'obs-mute:' + input, action: {type: 'obs', op: 'mute-toggle', input}}}))] : [];
    const all = [...specialTiles(), ...shelfEntries, ...pageTiles, ...steam, ...obs];
    const q = state.search.trim().toLowerCase();
    if (q) return all.filter(e => tileName(e).toLowerCase().includes(q) || e.name.toLowerCase().includes(q) || String(e.key.label).toLowerCase().includes(q) || (e.app || '').toLowerCase().includes(q));
    if (state.shelf === 'suggested') {
      const fromRecipe = recipeKeys(recipe, platform).map(k => shelfEntries.find(e => e.id === k.id)).filter(Boolean);
      const popular = ['play-pause', 'mute', 'mic', 'screenshot', 'copy', 'paste', 'undo', 'search', 'lock'].map(id => shelfEntries.find(e => e.id === id)).filter(Boolean);
      const fresh = e => !onPage.has(JSON.stringify(e.key.action));
      const specials = specialTiles().filter(t => ['record', 'app', 'website', 'text'].includes(t.id));
      return [...specials, ...[...new Set([...fromRecipe, ...popular])].filter(fresh), ...pageTiles.slice(0, 3)];
    }
    if (state.shelf === 'pages') return pageTiles;
    return all.filter(e => e.group === state.shelf);
  }
  function shelf(k) {
    const p = page(), full = !k && p.keys.length >= capacity(), multi = k?.[state.gesture]?.type === 'multi';
    const box = el('section', {className: 'deck-shelf' + (full ? ' full' : '')});
    box.setAttribute('aria-label', tr('Keys to pick from'));
    const keyName = k?.label ? onPhone(k.label) : tr('this key');
    const title = multi ? tr('Add a step to “{0}”',keyName) : k
      ? tr(state.gesture === 'action' ? 'Change what “{0}” does' : state.gesture === 'hold'
        ? 'Choose what holding “{0}” does' : 'Choose what a double tap on “{0}” does',keyName)
      : tr('Add a key to “{0}”',pageName(p));
    const sub = multi ? tr('Each key you click is added as the next step.') : k ? tr('Click a key below. Your phone changes at once.') : full ? tr('“{0}” is full: {1} of {2} keys. Remove one, or add a page.',pageName(p),p.keys.length,capacity()) : tr('Click a key below to put it on this page. To change a key instead, click it on the picture.');
    const search = el('input', {type: 'search', value: state.search, className: 'shelf-search', placeholder: tr('Find a key'), ariaLabel: tr('Find a key'), spellcheck: false});
    search.dataset.focusKey = 'deck-search'; search.dataset.helpOption = 'deck-search';
    search.addEventListener('input', () => { state.search = search.value; renderTiles(); });
    const chips = el('div', {className: 'deck-chips', role: 'group'});
    chips.setAttribute('aria-label', tr('Shelves'));
    const shelves = [...SHELVES, ...(d.pages.length > 1 ? [['pages', 'Pages']] : [])];
    for (const [id, name] of shelves) {
      const on = state.shelf === id && !state.search, b = el('button', {type: 'button', className: 'deck-chip' + (on ? ' on' : ''), textContent: tr(name)});
      b.dataset.shelf = id; b.dataset.focusKey = 'deck-shelf:' + id; b.setAttribute('aria-pressed', String(on));
      if (id === 'streaming' && !pro) b.append(el('span', {className: 'pro-tag', textContent: 'PRO'}));
      b.addEventListener('click', () => { state.shelf = id; state.search = ''; if (id === 'steam') loadSteam(); if (id === 'streaming') loadObs(); renderEditor(); });
      chips.append(b);
    }
    box.append(el('div', {className: 'shelf-line'}, el('div', {className: 'shelf-head'}, el('h3', {textContent: title}), spare(el('p', {textContent: sub, title: sub}))), search));
    // What Pro adds, said right where it was asked for.
    if (state.pro) box.append(proNote());
    box.append(chips);
    const tiles = el('div', {className: 'deck-tiles', role: 'list'});
    box.append(tiles);
    function renderTiles() {
      tiles.replaceChildren();
      const list = shelfList();
      if (!list.length) tiles.append(el('p', {className: 'shelf-empty', textContent: state.shelf === 'steam' && !state.search ? (steamList ? tr('No installed Steam games were found on this computer.') : tr('Looking for your Steam games…')) : state.shelf === 'streaming' && !state.search ? tr('Connect OBS to see your scenes here.') : tr('No key matches “') + state.search + '”.'}));
      for (const e of list) tiles.append(tile(e, k, full && !k));
      if (state.shelf === 'streaming' && !state.search) tiles.append(obsConnect());
    }
    renderTiles();
    if (state.shelf === 'steam' && !steamList) loadSteam();
    if (state.shelf === 'streaming' && !obsState) loadObs();
    return box;
  }
  function tile(e, k, blocked) {
    const locked = e.pro && !pro;
    const b = el('button', {type: 'button', className: 'deck-tile' + (e.id === 'record' && state.recording ? ' listening' : '') + (locked ? ' locked' : '')});
    b.dataset.entry = e.id; b.dataset.focusKey = 'deck-tile:' + e.id; b.setAttribute('role', 'listitem');
    const c = el('canvas', {width: 144, height: 144});
    paintTile(c, e.key, 72);
    b.append(c, el('span', {className: 'tile-name', textContent: tileName(e)}));
    if (locked) b.append(el('span', {className: 'pro-tag', textContent: 'PRO'}));
    b.addEventListener('click', () => pick(e).catch(reportError));
    if (e.id === 'record') b.addEventListener('keydown', ev => {
      // Esc pressed again on the shortcut key that just stopped listening: the Esc key itself.
      if (state.armed && ev.code === 'Escape' && !ev.repeat) { ev.preventDefault(); ev.stopPropagation(); state.armed = false; recorded(['Escape']); }
    });
    return b;
  }
  function obsConnect() {
    const saved = obsState?.saved || {};
    const box = el('div', {className: 'obs-connect'}, el('b', {textContent: obsState?.connected ? tr('OBS is connected') : tr('Connect OBS')}), el('p', {textContent: obsState?.connected ? tr('Your scenes and audio are on the shelf above.') : tr('In OBS: Tools › WebSocket Server Settings › Enable. Copy the port and password here.')}));
    if (!obsState?.connected) {
      const host = el('input', {value: saved.host || '127.0.0.1', ariaLabel: tr('OBS Studio address')}), port = el('input', {type: 'number', value: saved.port || 4455, ariaLabel: tr('OBS Studio port')}), pass = el('input', {type: 'password', placeholder: saved.hasPassword ? tr('Saved') : tr('Password, if set'), ariaLabel: tr('OBS Studio password'), autocomplete: 'off'});
      const go = el('button', {type: 'button', className: 'btn small', textContent: tr('Connect')});
      go.addEventListener('click', async () => {
        go.disabled = true; go.textContent = tr('Connecting…');
        try { await request('/api/obs', {host: host.value.trim(), port: Number(port.value), ...(pass.value ? {password: pass.value} : {})}); for (let i = 0; i < 10 && !obsState?.connected; i++) { await new Promise(r => setTimeout(r, 500)); await loadObs(true, false); } }
        catch (error) { reportError(error); }
        if (!dead) renderEditor();
      });
      box.append(el('div', {className: 'obs-fields'}, host, port, pass, go));
    }
    return box;
  }
  async function pick(e) {
    if (e.pro && !pro) return needPro(e.id === 'multi' ? tr('Several steps on one key come with Pro: one press can switch a scene, mute the mic and start a timer.') : tr('Streaming keys come with Pro: OBS scenes, going live, recording, replays, counters and timers.'));
    state.pro = '';
    const k = key(), slot = state.gesture;
    if (e.id === 'record') { state.recording ? stopRecording() : startRecording(); return; }
    stopRecording();
    if (e.id === 'app') { state.panel = {kind: 'key-app'}; renderEditor(); reveal(inspector.querySelector('.deck-apps')); return; }
    // A key of several steps takes what is clicked as its next step (see place); what is written first has no words yet.
    if (k?.[slot]?.type === 'multi' && ['website', 'text', 'multi'].includes(e.id)) return;
    const made = e.id === 'website' ? {label: tr('Website'), icon: 'globe', color: COLORS.web, action: {type: 'open', target: {kind: 'url', value: ''}}}
      : e.id === 'text' ? {label: tr('Text'), icon: 'chat', color: COLORS.text, action: {type: 'text', text: ''}}
      : e.id === 'multi' ? {label: tr('Steps'), icon: 'right', color: COLORS.system, action: {type: 'multi', steps: []}}
      : structuredClone(e.key);
    if (['website', 'text'].includes(e.id) && k && slot === 'action') state.focus = e.id === 'text' ? 'deck-key-text' : 'deck-key-url';
    await place(made, {select: ['website', 'text', 'multi'].includes(e.id)});
  }
  // A picked key: a new key on the page, or the selected key's tap, hold or double tap.
  async function place(made, {select = false} = {}) {
    const k = key(), slot = state.gesture;
    // A key of several steps takes it as its next step (an app or a pressed shortcut, as any key on the shelf).
    if (k?.[slot]?.type === 'multi') {
      if (made.action.type === 'multi') return;
      return edit(x => { const target = x.pages[state.page].keys.find(y => y.id === k.id)?.[slot]; if (target?.type === 'multi' && target.steps.length < 16) target.steps.push({action: made.action, delay: 0}); });
    }
    if (k) {
      return edit(x => {
        const t = x.pages[state.page].keys.find(y => y.id === k.id); if (!t) return;
        if (slot === 'action') {
          const {action, hold, double, ...look} = made;
          Object.assign(t, look, {action});
          for (const field of ['toggle', 'light']) if (!(field in look)) delete t[field];
          if (hold) t.hold = hold; if (double) t.double = double;
          if (!look.icon) delete t.icon;
        } else t[slot] = made.action;
      });
    }
    if (page().keys.length >= capacity()) return needPro(pro ? tr('This page is full. Remove a key, or add a page.') : tr('This page is full. Remove a key first. Pages you add come with Pro.'));
    const id = uid();
    if (select) { state.key = id; state.gesture = 'action'; state.focus = made.action.type === 'text' ? 'deck-key-text' : made.action.type === 'open' ? 'deck-key-url' : null; }
    else { state.flash = id; setTimeout(() => { if (state.flash === id) { state.flash = null; state.redraw?.(); } }, 900); }
    await edit(x => { x.pages[state.page].keys.push({id, ...made}); });
  }

  // ------------------------------------------------------------------------------------------
  // Recording a shortcut: press it and that is the key.
  function startRecording() { state.recording = true; state.armed = false; renderEditor(); inspector.querySelector('[data-entry=record]')?.focus({preventScroll: true}); }
  function stopRecording() { if (state.recording || state.armed) { state.recording = false; state.armed = false; } }
  function recorded(keys) {
    state.recording = false;
    const known = shortcutEntry(keys, platform);
    const made = known ? structuredClone(known.key) : {label: short(shortcutText(keys, platform)), icon: 'keyboard', color: COLORS.system, action: {type: 'hotkey', keys}};
    place(made).catch(reportError);
  }
  document.addEventListener('keydown', e => {
    if (!state.recording || document.querySelector('dialog[open]')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.repeat || MOD_KEYS.includes(e.key)) return;
    if (e.code === 'Escape' && !(e.ctrlKey || e.altKey || e.metaKey || e.shiftKey)) { state.recording = false; state.armed = true; renderEditor(); inspector.querySelector('[data-entry=record]')?.focus({preventScroll: true}); return; }
    if (!ALLOWED_KEYS.includes(e.code)) return;
    recorded([...(e.ctrlKey ? ['ctrl'] : []), ...(e.altKey ? ['alt'] : []), ...(e.shiftKey ? ['shift'] : []), ...(e.metaKey ? [mac ? 'cmd' : 'win'] : []), e.code]);
  }, {capture: true, signal: events.signal});
  document.addEventListener('keydown', e => {
    if (state.recording || document.querySelector('dialog[open]') || e.defaultPrevented) return;
    const typing = e.target.closest?.('input,textarea,select,[contenteditable]');
    if (e.key === 'Escape' && !typing && (state.key || state.panel || state.pro)) { state.key = null; state.panel = null; state.pro = ''; state.gesture = 'action'; draw(); renderEditor(); return; }
    if (['Delete', 'Backspace'].includes(e.key) && !typing && key()) { e.preventDefault(); removeKey(state.key); }
  }, {signal: events.signal});

  // ------------------------------------------------------------------------------------------
  // Keys moving and leaving.
  function removeKey(id) {
    if (!id) return;
    if (state.key === id) { state.key = null; state.gesture = 'action'; }
    edit(x => { const p = x.pages[state.page]; p.keys = p.keys.filter(k => k.id !== id); });
  }
  function moveKeyBy(id, delta) {
    const list = page().keys, i = list.findIndex(k => k.id === id), j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return;
    edit(x => { const keys = x.pages[state.page].keys, [moved] = keys.splice(i, 1); keys.splice(j, 0, moved); });
  }
  // The dragged key takes the place it is dropped on; on the + key it becomes the last one.
  function moveKeyTo(id, placeId) {
    if (!id || id === placeId) return;
    edit(x => {
      const keys = x.pages[state.page].keys, from = keys.findIndex(k => k.id === id), to = placeId ? keys.findIndex(k => k.id === placeId) : keys.length - 1;
      if (from < 0 || to < 0) return;
      const [moved] = keys.splice(from, 1); keys.splice(to, 0, moved);
    });
  }

  // ------------------------------------------------------------------------------------------
  // The computer's apps: to open with a key, to follow with a page, or a new page for one.
  // An answer that failed is not kept: the next time the list opens, the computer is asked again.
  function loadApps() { return appsList ? Promise.resolve(appsList) : (loadApps.pending ||= request('/api/apps').then(r => r.json()).then(list => (appsList = Array.isArray(list) ? list : [])).catch(() => []).finally(() => { loadApps.pending = null; })); }
  function iconURL(app) {
    if (!iconURLs.has(app.id)) iconURLs.set(app.id, request(app.icon).then(r => r.blob()).then(b => URL.createObjectURL(b)).catch(() => null));
    return iconURLs.get(app.id);
  }
  async function loadSteam() { if (steamList) return; try { const r = await (await request('/api/steam/library')).json(); steamList = Array.isArray(r) ? r : r.games || []; } catch { steamList = []; } if (!dead && state.shelf === 'steam') renderEditor(); }
  async function loadObs(force = false, redraw = true) { if (obsState && !force) return; try { obsState = await (await request('/api/obs')).json(); } catch { obsState = {connected: false}; } if (redraw && !dead && state.shelf === 'streaming') renderEditor(); }
  function panel() {
    const kind = state.panel.kind, p = page(), following = new Set(appsOf(p));
    const box = el('section', {className: 'deck-apps'});
    const title = kind === 'key-app' ? tr('Choose the app this key opens') : kind === 'follow' ? tr('Choose the apps “{0}” shows for',pageName(p)) : tr('Choose an app for the new page');
    const sub = kind === 'key-app' ? tr('Click an app. Its key opens it on this ') + computer + '.' : kind === 'follow' ? tr('Click to tick or untick. The page shows by itself while a ticked app is in front.') : tr('You get a page of that app’s own keys, which shows by itself while the app is in front.');
    const done = el('button', {type: 'button', className: 'btn light small editor-done', textContent: kind === 'follow' ? tr('Done') : tr('Cancel')});
    done.addEventListener('click', () => { state.panel = null; renderEditor(); });
    box.append(el('div', {className: 'shelf-head'}, el('div', {}, el('h3', {textContent: title}), el('p', {textContent: sub})), done));
    const search = el('input', {type: 'search', className: 'shelf-search', placeholder: tr('Find an app'), ariaLabel: tr('Find an app'), value: state.panel.search || '', spellcheck: false});
    search.dataset.focusKey = 'deck-app-search'; search.dataset.helpOption = 'deck-apps-search';
    const grid = el('div', {className: 'app-grid', role: 'list'});
    const front = el('button', {type: 'button', className: 'chip-btn pick-front'});
    front.dataset.helpOption = 'pick-front-app';
    front.addEventListener('click', () => pickFront(kind).catch(reportError));
    frontWords(front);
    box.append(el('div', {className: 'shelf-tools'}, search, kind === 'key-app' ? null : front), grid);
    // "Just a page" is drawn once and never redrawn: the computer's apps arrive a moment after the
    // chooser opens, and redrawing it then would lose a click that had already started on it.
    const blank = kind === 'new-page' ? el('button', {type: 'button', className: 'deck-app blank'}, el('span', {className: 'app-icon blank', textContent: '+'}), el('span', {className: 'app-name', textContent: tr('Just a page')})) : null;
    if (blank) { blank.setAttribute('role', 'listitem'); blank.addEventListener('click', () => addPage(null)); grid.append(blank); }
    let asked = false;
    const show = () => {
      const q = search.value.trim().toLowerCase(); state.panel.search = search.value;
      while (grid.lastChild && grid.lastChild !== blank) grid.lastChild.remove();
      if (!appsList && !asked) { grid.append(el('p', {className: 'shelf-empty', textContent: tr('Looking for your apps…')})); return; }
      const list = (appsList || []).filter(a => !q || a.name.toLowerCase().includes(q));
      if (!list.length) grid.append(el('p', {className: 'shelf-empty', textContent: appsList?.length ? tr('No app matches “') + search.value + '”.' : tr('No apps were found on this ') + computer + '.'}));
      for (const app of list.slice(0, 120)) {
        const on = following.has(app.value), b = el('button', {type: 'button', className: 'deck-app' + (on ? ' on' : '')});
        b.setAttribute('role', 'listitem'); b.dataset.app = app.value; b.dataset.focusKey = 'deck-app:' + app.value;
        if (kind === 'follow') b.setAttribute('aria-pressed', String(on));
        const art = el('span', {className: 'app-icon', textContent: app.name.slice(0, 1).toUpperCase()});
        if (app.icon) iconURL(app).then(src => { if (src) { art.textContent = ''; art.style.background = 'none'; art.append(el('img', {src, alt: ''})); } });
        b.append(art, el('span', {className: 'app-name', textContent: app.name}));
        if (kind === 'follow' && on) b.append(el('span', {className: 'tick', textContent: '✓'}));
        b.addEventListener('click', () => {
          if (kind === 'key-app') return openAppKey(app);
          if (kind === 'new-page') return addPage(app.value, app.name);
          return toggleFollow(app.value);
        });
        grid.append(b);
      }
    };
    search.addEventListener('input', show);
    show();
    if (!appsList) loadApps().then(() => { asked = true; if (!dead && state.panel) show(); });
    return box;
  }
  function openAppKey(app) {
    const known = Object.values(APPS).find(a => [a.mac, a.windows, a.linux].includes(app.value));
    const recipe = recipeForApp(app.value, platform), icon = recipe === 'browser' ? 'globe' : ['finder', 'files'].includes(recipe) ? 'folder' : known && ['spotify', 'music'].some(n => APPS[n] === known) ? 'music' : undefined;
    state.panel = null;
    place({label: short(app.name), ...(icon ? {icon} : {}), color: COLORS.apps, action: {type: 'open', target: {kind: 'app', value: app.value}}}).catch(reportError);
  }
  function toggleFollow(id) {
    const os = osOf(platform);
    edit(x => {
      const p = x.pages[state.page], now = appsOf(p), next = now.includes(id) ? now.filter(a => a !== id) : [...now, id].slice(0, 16);
      if (!next.length) { if (p.followApp) { delete p.followApp[os]; if (!Object.keys(p.followApp).length) delete p.followApp; } }
      else p.followApp = {...(p.followApp || {}), [os]: next.length === 1 ? next[0] : next};
    }).then(live => { if (live) renderPages(); });
  }
  function addPage(appId, name) {
    if (d.pages.length >= 12) return;
    const os = osOf(platform), recipe = appId ? recipeForApp(appId, platform) : null, id = uid();
    const keys = (appId ? recipeKeys(recipe, platform) : []).slice(0, capacity()).map(k => ({...k, id: uid()}));
    state.panel = null; state.key = null; state.gesture = 'action'; state.page = d.pages.length;
    edit(x => { x.pages.push({id, name: short(name || 'Page ' + (x.pages.length + 1), 24), ...(appId ? {followApp: {[os]: appId}} : {}), keys}); })
      .then(() => turnPage?.(id));
  }
  // For an app the list does not have (and on computers whose list names launchers, not apps):
  // a short countdown while the owner switches to it, then the computer says what is in front.
  // Another app in front draws the whole page again, so the countdown is kept with the open list
  // (`state.panel`): every new page shows it, and the one on screen at the end takes the app.
  function frontWords(button = inspector.querySelector('.pick-front')) {
    if (!button) return;
    const {count, unknown} = state.panel || {};
    button.disabled = !!count || !!unknown;
    button.textContent = count ? tr('Switch to the app now… ') + count : unknown ? tr('This ') + computer + tr(' cannot tell which app is in front') : tr('Not listed? Switch to it');
  }
  async function pickFront(kind) {
    const list = state.panel;
    for (list.count = 3; list.count > 0; list.count--) { state.editor.frontWords(); await new Promise(r => setTimeout(r, 1000)); if (state.panel !== list) return; }
    try {
      const front = await (await request('/api/front-app')).json();
      if (state.panel !== list) return;
      if (front?.supported && front.id) state.editor.takeFront(kind, front); else { list.unknown = true; state.editor.frontWords(); }
    } catch (error) { state.editor.frontWords(); throw error; }
  }
  function takeFront(kind, front) {
    if (appsList && !appsList.some(a => a.value === front.id)) appsList = [...appsList, {id: 'front-' + uid(), name: front.name || front.id, value: front.id, icon: null}];
    if (kind === 'new-page') addPage(front.id, front.name);
    else if (!appsOf(page()).includes(front.id)) toggleFollow(front.id);
    if (state.panel) renderEditor();
  }

  // ------------------------------------------------------------------------------------------
  // Little pictures: a key as the phone draws it, and an icon on its own.
  function paintTile(c, k, size) {
    const g = c.getContext('2d'), scale = c.width / size;
    g.resetTransform(); g.clearRect(0, 0, c.width, c.height); g.scale(scale, scale);
    const icon = phoneIcon(k.icon, newIcons);
    paintKey(g, {label: onPhone(k.label || ''), ...(icon ? {icon} : {}), color: keyColor(k), fill: !glass()}, [2, 2, size - 4, size - 4], theme, {shape: 'screen'});
  }
  function paintIcon(c, icon, color) {
    const g = c.getContext('2d'); g.resetTransform(); g.clearRect(0, 0, 64, 64); g.scale(2, 2);
    const shown = phoneIcon(icon, newIcons);
    paintKey(g, {label: icon && shown ? '' : 'Aa', ...(shown ? {icon: shown} : {}), color: color || COLORS.system, fill: !glass()}, [1, 1, 30, 30], theme, {shape: 'screen'});
  }

  // ------------------------------------------------------------------------------------------
  function animate(now) { effectFrame = 0; if (dead || !moving()) return; if (!document.hidden && now - lastEffect >= 40) { lastEffect = now; draw(true, now); } effectFrame = requestAnimationFrame(animate); }
  reduced.addEventListener('change', () => { if (!effectFrame && moving()) effectFrame = requestAnimationFrame(animate); else if (!moving()) draw(); }, {signal: events.signal});
  const redraw = () => draw(), editor = {frontWords, takeFront};
  state.redraw = redraw; state.editor = editor;
  renderPages(); draw(); renderEditor();
  if (moving()) effectFrame = requestAnimationFrame(animate);
  if (!appsList) loadApps().then(() => { if (!dead) { renderPages(); if (state.panel || appsOf(page()).length) renderEditor(); } });
  return {
    monitor(frame) {
      if (frame.page) { const i = d.pages.findIndex(p => p.id === frame.page); if (i >= 0 && i !== state.page && !state.key && !state.panel) { state.page = i; renderPages(); draw(); renderEditor(); } }
      if (frame.key) { pressed = frame.key; draw(); clearTimeout(pressTimer); pressTimer = setTimeout(() => { pressed = ''; if (!dead) draw(); }, 180); }
    },
    destroy() { if (state.redraw === redraw) state.redraw = null; dead = true; cancelAnimationFrame(effectFrame); for (const timer of fieldTimers.values()) clearTimeout(timer); fieldTimers.clear(); keepWriting(); events.abort(); clearTimeout(pressTimer); wrap.remove(); },
  };
}
