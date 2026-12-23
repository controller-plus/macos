// The desktop shell is the only caller. The browser controller and any game-supplied
// UI keep the language requested by the phone or the game.
import { currentTag, dictionary, direction, languageName, resolveLanguage, tags, tr, useCatalog, validChoice } from './locale.mjs';
import { LAYOUTS, layoutFor } from '../sdk/src/keyboards.mjs';

const el = (tag, fields = {}) => Object.assign(document.createElement(tag), fields);
const fold = value => value.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replaceAll('_', '-');
const byId = id => document.getElementById(id);
const native = tag => languageName(tag);
const aliases = { 'es-419':'es-MX', 'zh-Hans':'zh-CN', 'zh-Hant':'zh-TW', 'zh-Hant-HK':'zh-HK yue', nb:'no nn', fil:'tl', he:'iw', id:'in' };
let hostLanguage = null;
const automatic = () => hostLanguage || resolveLanguage([...(navigator.languages || []), navigator.language]);
const appChoice = tag => ({
  id: tag, label: native(tag), hint: languageName(tag, currentTag),
  search: [tag, aliases[tag] || '', native(tag), languageName(tag,'en'), languageName(tag,currentTag)].join(' '),
});

async function load(tag) {
  if (tag === 'en') return new Map();
  if (!tags.includes(tag)) throw new TypeError('Invalid language');
  const res = await fetch('/web/locales/' + tag + '.json', { credentials:'omit', redirect:'error', signal:AbortSignal.timeout(3500) });
  if (!res.ok) throw new Error('Missing language');
  const catalog = dictionary(await res.json(), tag);
  if (!catalog.size) throw new Error('Empty language');
  return catalog;
}

// Capture text from the shipped HTML once, before dynamic controls are mounted.
// Never walk the live document looking for matching words. A user can name a
// phone, deck, key or profile "Settings" and it must keep that exact name.
function staticCopy() {
  const labels = [];
  const field = (node, get, set) => {
    const source = get();
    if (!source?.trim() || !/[a-z]/i.test(source)) return;
    let last = source;
    labels.push(() => {
      if (node.isConnected && get() === last) {
        last = tr(source);
        if (get() !== last) set(last);
      }
    });
  };
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let text = walk.nextNode(); text; text = walk.nextNode()) {
    if (!text.parentElement.closest('script, style, svg, [translate="no"], textarea, [contenteditable]'))
      field(text, () => text.data, value => { text.data = value; });
  }
  for (const attr of ['aria-label','title','alt','placeholder']) {
    for (const node of document.querySelectorAll('['+attr+']')) {
      field(node, () => node.getAttribute(attr), value => node.setAttribute(attr,value));
    }
  }
  const title = document.title;
  return () => { document.title = tr(title); for (const apply of labels) apply(); };
}

export async function startLanguage(owner, onChange) {
  const root = document.documentElement;
  const opener = byId('app-language'), settings = byId('settings-language');
  const dialog = byId('language-dialog'), options = byId('language-options');
  const copy = staticCopy();
  const search = byId('language-search'), problem = byId('language-error');
  let selected = 'auto', saving = false;

  async function preference(choice) {
    if (!owner) throw new Error('Desktop owner required');
    const response = await fetch('/api/ui-language', {
      method: choice ? 'POST' : 'GET', redirect:'error', cache:'no-store', signal:AbortSignal.timeout(2500),
      headers:{Authorization:'Bearer '+owner,'Content-Type':'application/json'},
      ...(choice ? {body: JSON.stringify({language:choice})} : {}),
    });
    if (!response.ok) throw new Error('Cannot load preference');
    const data = await response.json();
    if (!validChoice(data.language) || (choice && data.language !== choice)) throw new Error('Invalid preference');
    if (!choice && tags.includes(data.system)) hostLanguage = data.system;
    return data.language;
  }
  function show(choice, tag, messages) {
    selected = choice;
    useCatalog(tag, messages);
    root.lang = tag;
    root.dir = direction(tag);
    copy();
    const label = native(tag);
    const short = tag === 'zh-Hant-HK' ? 'HK' : tag.startsWith('zh-') ? (tag === 'zh-Hans' ? '简' : '繁') : tag.split('-')[0].toUpperCase();
    byId('app-language-code').textContent = short;
    opener.title = tr('App language') + ' · ' + label;
    opener.setAttribute('aria-label', opener.title);
    byId('settings-language-current').textContent = (choice === 'auto' ? tr('Auto')+' · ' : '') + label;
    byId('language-close').setAttribute('aria-label', tr('Close'));
  }
  async function choose(choice) {
    if (saving || !validChoice(choice)) return;
    const tag = choice === 'auto' ? automatic() : choice;
    saving = true;
    dialog.setAttribute('aria-busy','true');
    let catalog;
    try {
      catalog = await load(tag);
      await preference(choice);
    } catch {
      problem.textContent = tr('Save failed. Try again.');
      return;
    } finally {
      saving = false;
      dialog.removeAttribute('aria-busy');
    }
    dialog.close();
    show(choice,tag,catalog);
    document.dispatchEvent(new Event('controllerplus-languagechange'));
    onChange();
  }

  function choices() {
    const q = fold(search.value.trim());
    const rows = tags.map(appChoice).sort((a,b) => a.label.localeCompare(b.label,currentTag));
    // Keep both ways back (the selected language and System) in view.
    if (selected !== 'auto') {
      const index = rows.findIndex(row => row.id === selected);
      if (index > 0) rows.unshift(...rows.splice(index,1));
    }
    rows.unshift({id:'auto',label:tr('Use system language'),hint:native(automatic()),search:'auto system '+tr('Use system language')+' '+native(automatic())});
    const matching = rows.filter(row => fold(row.search).includes(q));
    options.replaceChildren(...matching.map(({id,label,hint}) => {
      const button = el('button', {type:'button',className:'language-option'});
      button.dataset.tag = id;
      button.setAttribute('aria-pressed',String(selected === id));
      const own = el('bdi',{textContent:label, lang:id==='auto' ? currentTag : id});
      button.append(own,el('small',{textContent:label === hint ? id : hint}));
      button.onclick = () => choose(id);
      return button;
    }));
    if (!matching.length) options.append(el('p',{textContent:tr('No matching languages')}));
    options.scrollTop = 0;
  }
  function open() {
    problem.textContent = '';
    search.value = '';
    choices();
    dialog.showModal();
    search.focus({preventScroll:true});
    options.scrollTop = 0;
  }
  search.oninput = choices;
  search.onkeydown = event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); options.querySelector('button')?.focus(); }
    if (event.key === 'Enter' && options.childElementCount === 1) options.querySelector('button')?.click();
  };
  options.onkeydown = event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const target = event.key === 'ArrowDown' ? event.target.nextElementSibling : event.target.previousElementSibling || search;
    target?.focus();
  };
  byId('language-close').onclick = () => { if (!saving) dialog.close(); };
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  opener.onclick = settings.onclick = open;
  try {
    if (owner) selected = await preference();
  } catch { /* An older helper can still display the system language. */ }
  const tag = selected === 'auto' ? automatic() : selected;
  try { show(selected,tag,await load(tag)); }
  catch { show(selected,'en',new Map()); }
  finally { root.removeAttribute('data-loading-language'); }
}

// The older native catalog has 65 layouts. An old phone would otherwise
// quietly type using a different set of letters. Never change a stored profile
// just because a phone using an old version connected to it.
const addedLayouts = new Set([
  'en-dvorak','en-colemak','en-workman','en-qwertz','en-azerty','tr-x-f','fr-CA','de-CH',
  'cs-qwerty','sk-qwerty','af','ca','eu','gl','bs','sq','eo','fo','mi','ku','lb','gd','br','ne','or',
]);

export function keyboardPicker(profileLanguage, save, legacy = false) {
  const needsUpdate = id => legacy && addedLayouts.has(layoutFor(id));
  const box = el('div',{className:'keyboard-language'});
  const search = el('input',{type:'search',autocomplete:'off',placeholder:tr('Search layouts')});
  search.setAttribute('aria-label',tr('Search layouts'));
  const select = el('select');
  select.setAttribute('aria-label',tr('Keyboard language'));
  box.dataset.helpOption = 'language';
  const system = el('button',{type:'button',className:'btn light small'});
  const current = layoutFor(currentTag);
  const baseNames = { en:'QWERTY', tr:'Q', de:'QWERTZ', fr:'AZERTY', cs:'QWERTZ', sk:'QWERTZ' };
  const name = layout => layout.nativeName + (baseNames[layout.id] ? ' · ' + baseNames[layout.id] : '');
  const layoutSearch = value => fold(value).replace(/[()·]+/gu,' ').replace(/\s+/gu,' ').trim();
  system.textContent = tr('Use computer language') + ' · ' + name(LAYOUTS.find(x=>x.id===current));
  let selected = profileLanguage || 'auto', pending = 0;
  const rows = LAYOUTS.map(layout => {
    const local = languageName(layout.id.split('-')[0],currentTag);
    const duplicate = fold(layout.nativeName).split(' · ')[0] === fold(local);
    const nativeLabel = name(layout);
    const hint = duplicate ? (nativeLabel.includes(' · ') ? '' : layout.name) : local;
    return {id:layout.id, label:nativeLabel + (!hint || fold(hint) === fold(nativeLabel) ? '' : ' · ' + hint),
      search:layoutSearch([layout.id,nativeLabel,layout.name,baseNames[layout.id] || '',local].join(' '))};
  }).sort((a,b)=>a.label.localeCompare(b.label,currentTag));
  const warning = el('small',{className:'layout-warning'});
  warning.setAttribute('role','status');
  function fill() {
    const q = layoutSearch(search.value);
    const matching = rows.filter(row=>row.search.includes(q));
    const buttons = matching.map(row=>{
      const option = new Option(row.label,row.id);
      option.disabled = needsUpdate(row.id);
      return option;
    });
    const unsupported = needsUpdate(selected) ? LAYOUTS.find(x=>x.id===layoutFor(selected))
      : q && matching.length && matching.every(row=>needsUpdate(row.id)) ? LAYOUTS.find(x=>x.id===matching[0].id) : null;
    warning.hidden = !legacy;
    if (legacy) warning.textContent = unsupported
      ? tr('Update the phone app to use {0}.',name(unsupported))
      : tr('Update the phone app') + ' · 1.26.0';
    system.disabled = needsUpdate(current);
    if (!q) {
      buttons.unshift(new Option(tr('Use phone language'), 'auto'));
      if (selected !== 'auto' && !rows.some(row=>row.id===selected)) {
        const base = rows.find(row=>row.id===layoutFor(selected));
        buttons.push(new Option(base.label+' ('+selected+')',selected));
      }
    }
    select.replaceChildren(...buttons);
    select.disabled = !buttons.length;
    select.value = selected;
    if (q && select.selectedIndex < 0) {
      const hint = new Option(buttons.length ? tr('Keyboard layout') : tr('No matching layouts'),'');
      hint.disabled = true;
      select.prepend(hint);
      select.value = '';
    }
    select.size = q ? Math.min(6, Math.max(2, select.options.length)) : 1;
  }
  async function choose(id) {
    if (needsUpdate(id) || (id !== 'auto' && !rows.some(row => row.id === id))) return;
    if (!pending && id === selected) { search.value = ''; fill(); return; }
    // The studio serializes writes for the current profile. Enqueue each
    // choice now, including a return to the original layout during a save.
    pending++;
    box.setAttribute('aria-busy','true');
    try { if (await save({language:id})) selected = id; }
    finally {
      if (--pending === 0) {
        box.removeAttribute('aria-busy');
        search.value = '';
        fill();
      }
    }
  }
  select.onchange = () => choose(select.value).catch(()=>{});
  system.onclick = () => choose(current).catch(()=>{});
  search.oninput = fill;
  search.onkeydown = event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); select.focus(); }
    if (event.key === 'Enter' && select.querySelectorAll('option:not([disabled])').length===1)
      choose(select.querySelector('option:not([disabled])').value).catch(()=>{});
  };
  fill();box.append(search,select,system);
  if (legacy) box.append(warning);
  return box;
}
