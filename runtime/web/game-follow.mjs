import { tr, profileLabel } from './locale.mjs';
// Profiles that switch by game (Pro on the phone), in the studio: the card on the loaded
// profile in the rail, the chooser of games under the picture, and the line under a phone's
// name while a game's profile is in use. Games are picked from this computer's apps and Steam
// library, or as the game in front now, the way the Deck's app chooser picks apps: never an
// identifier typed. The runtime decides what switches (bridge.mjs, game-links.mjs).
import {helpButton} from './help.mjs';

const el = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children.filter(v => v != null && v !== false)); return n; };
const report = e => { const line = document.getElementById('error'); if (line) line.textContent = e?.message || String(e); };
const key = (text, fn, cls = 'chip-btn') => { const b = el('button', {type: 'button', className: cls, textContent: text}); b.addEventListener('click', () => Promise.resolve().then(fn).catch(report)); return b; };
const quote = name => '“' + name + '”';

// What each phone's chooser showed, and a countdown to the game in front: both outlive a redraw
// (the page is drawn again when the game comes to the front).
const memory = new Map();
const stateOf = id => { if (!memory.has(id)) memory.set(id, {open: false, shelf: null, search: '', counting: 0, timer: null}); return memory.get(id); };
export const chooserOpen = id => !!memory.get(id)?.open;

// The computer's apps and Steam games, and their pictures, kept between redraws. An answer that
// failed is not kept: the next time the chooser opens, the computer is asked again.
let apps = null, steam = null;
const pictures = new Map();
function loadApps(request) { return apps ? Promise.resolve(apps) : (loadApps.pending ||= request('/api/apps').then(r => r.json()).then(list => (apps = Array.isArray(list) ? list : [])).catch(() => []).finally(() => { loadApps.pending = null; })); }
function loadSteam(request) { return steam ? Promise.resolve(steam) : (loadSteam.pending ||= request('/api/steam/library').then(r => r.json()).then(list => (steam = Array.isArray(list) ? list : [])).catch(() => []).finally(() => { loadSteam.pending = null; })); }
function picture(request, url) { if (!pictures.has(url)) pictures.set(url, request(url).then(r => r.blob()).then(b => URL.createObjectURL(b)).catch(() => null)); return pictures.get(url); }

/** A game's picture: its Steam art, its app's icon, or its first letter on a key. */
export function gameIcon(request, game, size = 22) {
  const box = el('span', {className: 'app-icon game-icon', textContent: Array.from(game.name || '?')[0].toUpperCase()});
  box.style.setProperty('--size', size + 'px');
  const show = url => picture(request, url).then(src => { if (src) { box.textContent = ''; box.style.background = 'none'; box.append(el('img', {src, alt: ''})); } });
  if (game.steam) loadSteam(request).then(list => { const g = list.find(x => x.appId === game.steam); if (g?.art) show(g.art); });
  else loadApps(request).then(list => { const app = list.find(a => (game.apps || []).includes(a.value)); if (app?.icon) show(app.icon); });
  return box;
}

// The game in front now, pictured by its app's icon when the computer lists it.
const frontGame = games => games.front && {name: games.front.name, apps: [games.front.id]};

/**
 * "Use for the game in front now": at once when the computer knows the game that was in front
 * before Controller+; otherwise a short countdown while the owner switches to it.
 */
const frontLabel = s => s.counting ? tr('Switch to the game now… ') + s.counting : tr('Use for the game in front now');
function frontKey({p, profile, games, link, pro, needPro, profileName}) {
  const s = stateOf(p.id), front = games.front, here = front && front.profile === profile.id;
  // Every key of this phone shows the countdown, also one drawn again while it runs.
  const label = () => { for (const k of document.querySelectorAll('.game-front')) if (k.dataset.phone === p.id) { k.firstChild.textContent = frontLabel(s); k.disabled = !!s.counting || k.dataset.here === 'true'; } };
  const b = key(frontLabel(s), () => {
    if (!pro) return needPro();
    if (s.counting) return;
    if (front) return link({source: 'front'});
    s.counting = 3; label();
    s.timer = setInterval(() => {
      s.counting--; label();
      if (s.counting > 0) return;
      clearInterval(s.timer); s.timer = null;
      // The request names this phone and profile, whatever was drawn meanwhile.
      link({source: 'front'}).catch(report);
    }, 1000);
  }, 'chip-btn game-front');
  b.dataset.phone = p.id; b.dataset.here = String(!!here);
  b.disabled = here || games.supported === false || !!s.counting;
  if (!pro) b.append(el('span', {className: 'pro-tag', textContent: 'PRO'}));
  // The game in front may use another profile already: adding it here moves it.
  const note = games.supported === false ? tr('This computer cannot tell which game is in front.')
    : here ? tr('{0} uses this profile.',front.name) : front?.profile ? tr('In front: ') + front.name + tr(', which uses ') + quote(profileName(front.profile)) + '.' : front ? tr('In front: ') + front.name : '';
  return [b, note ? el('small', {className: 'game-front-note', textContent: note}) : null];
}

/** The card on the loaded Controller profile in the rail: its games, and the keys to add one. */
export function gameCard({p, profile, games, request, link, unlink, openPro, profileName, redraw}) {
  const s = stateOf(p.id), pro = p.pro === true, here = games.links.filter(l => l.profile === profile.id);
  if (!pro) s.open = false;
  const card = el('section', {className: 'game-follow' + (pro ? '' : ' locked')});
  card.dataset.helpOption = 'game-follow'; card.dataset.helpLinked = 'game-follow';
  card.setAttribute('aria-label', tr('Games that switch phones to {0}',quote(profileLabel(profile))));
  const help = helpButton('game-follow'); help.setAttribute('aria-label', tr('Help: games that switch to this profile'));
  card.append(el('div', {className: 'game-follow-head'}, el('b', {textContent: tr('Use {0} for these games',quote(profileLabel(profile)))}), pro ? null : el('span', {className: 'pro-tag', textContent: 'PRO'}), help));
  // A locked key points at the note: it lights up.
  const needPro = () => { const note = card.querySelector('.game-pro-note'); note?.classList.remove('asked'); void note?.offsetWidth; note?.classList.add('asked'); };
  // A free phone sees what Pro adds, with the way to it on that phone, as the Deck offers its Pro keys.
  if (!pro) {
    const note = el('div', {className: 'deck-pro-note game-pro-note', role: 'status'}, el('span', {textContent: tr('Comes with Pro on {0}.',p.name)}));
    if (openPro) note.append(key(tr('Open Pro on {0}',p.name), openPro, 'btn primary small deck-pro-open'));
    else note.append(el('span', {className: 'deck-pro-where', textContent: tr('Get Pro in the Controller+ app on this phone.')}));
    card.append(note);
  }
  const list = el('div', {className: 'game-list', role: 'list', hidden: !pro && !here.length});
  for (const l of here) {
    const chip = el('span', {className: 'game-chip', role: 'listitem'}, gameIcon(request, l, 18), el('span', {className: 'game-name', textContent: l.name, title: l.name}));
    const off = key('×', () => unlink(l), 'game-off'); off.setAttribute('aria-label', tr('Stop using ') + quote(profile.name) + ', ' + l.name);
    chip.append(off); list.append(chip);
  }
  if (!here.length) list.append(el('span', {className: 'game-empty', textContent: tr('No games yet')}));
  card.append(list);
  const add = key(tr('+ Add a game'), () => { if (!pro) return needPro(); s.open = true; s.shelf = null; redraw({reveal: true}); }, 'chip-btn game-add');
  if (!pro) add.append(el('span', {className: 'pro-tag', textContent: 'PRO'}));
  card.append(el('div', {className: 'game-keys'}, add, ...frontKey({p, profile, games, link, pro, needPro, profileName})));
  return card;
}

/** The chooser under the picture: Steam games and apps as tiles to tick, and the game in front. */
export function gameChooser({p, profile, games, request, link, unlink, profileName, redraw}) {
  const s = stateOf(p.id), pro = p.pro === true, links = games.links;
  const box = el('section', {className: 'page-section page-games'});
  box.setAttribute('aria-label', tr('Choose the games for “{0}”',profileLabel(profile)));
  const done = key(tr('Done'), () => { s.open = false; s.search = ''; redraw(); }, 'btn light small editor-done game-done');
  const help = helpButton('game-follow'); help.setAttribute('aria-label', tr('Help: games that switch to this profile'));
  box.append(el('div', {className: 'shelf-head'}, el('div', {}, el('h3', {}, tr('Choose the games for “{0}”',profileLabel(profile)), help),
    el('p', {textContent: tr('Click a game to tick or untick it. While a ticked game is in front, phones with Pro switch to ') + quote(profile.name) + tr(' by themselves.')})), done));
  const search = el('input', {type: 'search', className: 'shelf-search game-search', placeholder: tr('Find a game or app'), ariaLabel: tr('Find a game or app'), value: s.search, spellcheck: false});
  search.dataset.focusKey = 'game-search';
  const chips = el('div', {className: 'deck-chips', role: 'group'}); chips.setAttribute('aria-label', tr('Where to look'));
  const grid = el('div', {className: 'app-grid game-grid', role: 'list'});
  box.append(el('div', {className: 'shelf-tools'}, search, chips, ...frontKey({p, profile, games, link, pro, needPro: () => {}, profileName})), grid);
  // A game linked here is ticked; one another profile uses says which.
  const owner = tile => links.find(l => tile.steam ? l.steam === tile.steam : !l.steam && l.apps.includes(tile.value));
  function shelfChips() {
    chips.replaceChildren();
    for (const [id, name] of [['steam', tr('Steam games')], ['apps', tr('Apps')]]) {
      const on = s.shelf === id && !s.search, b = el('button', {type: 'button', className: 'deck-chip' + (on ? ' on' : ''), textContent: name});
      b.dataset.shelf = id; b.setAttribute('aria-pressed', String(on));
      b.addEventListener('click', () => { s.shelf = id; s.search = ''; search.value = ''; shelfChips(); show(); });
      chips.append(b);
    }
  }
  function tile(t) {
    const l = owner(t), on = l?.profile === profile.id;
    const b = el('button', {type: 'button', className: 'deck-app game-tile' + (on ? ' on' : '')});
    b.setAttribute('role', 'listitem'); b.setAttribute('aria-pressed', String(on));
    b.dataset.game = t.steam ? 'steam:' + t.steam : 'app:' + t.value;
    b.append(gameIcon(request, t.steam ? {name: t.name, steam: t.steam} : {name: t.name, apps: [t.value]}, 48), el('span', {className: 'app-name', textContent: t.name, title: t.name}));
    if (on) b.append(el('span', {className: 'tick', textContent: '✓'}));
    else if (l) b.append(el('small', {className: 'game-uses', textContent: tr('Uses ') + profileName(l.profile)}));
    b.addEventListener('click', () => (on ? unlink(l) : link(t.steam ? {source: 'steam', steam: t.steam} : {source: 'app', app: t.value})).catch(report));
    return b;
  }
  let asked = false;
  function show() {
    s.search = search.value;
    const q = s.search.trim().toLowerCase(), looking = !asked && (!steam || !apps);
    const steamTiles = (steam || []).map(g => ({name: g.name, steam: g.appId})), appTiles = (apps || []).map(a => ({name: a.name, value: a.value}));
    if (!s.shelf && steam && apps) { s.shelf = steamTiles.length ? 'steam' : 'apps'; shelfChips(); }
    const shown = q ? [...steamTiles, ...appTiles].filter(t => t.name.toLowerCase().includes(q)) : s.shelf === 'apps' ? appTiles : steamTiles;
    grid.replaceChildren();
    if (!shown.length) grid.append(el('p', {className: 'shelf-empty', textContent: q ? tr('No game or app matches ') + quote(s.search) + '.' : looking ? tr('Looking for your games…')
      : s.shelf === 'apps' ? tr('No apps were found on this computer.') : tr('No installed Steam games were found on this computer. Choose Apps, or use the game in front now.')}));
    for (const t of shown.slice(0, 160)) grid.append(tile(t));
  }
  search.addEventListener('input', show);
  shelfChips(); show();
  if (!steam || !apps) Promise.all([loadSteam(request), loadApps(request)]).then(() => { asked = true; s.shelf ||= steam?.length ? 'steam' : 'apps'; if (box.isConnected) { shelfChips(); show(); } });
  return box;
}

/** The line under a phone's name while a game's profile is in use, with the way back by hand. */
export function gameNow({p, games, request, profileName, useOwn}) {
  if (!p.game) return null;
  const link = games.links.find(l => l.profile === p.game.profileId && (games.front ? l.apps.includes(games.front.id) : l.name === p.game.name));
  const own = profileName(p.ownProfileId), used = profileName(p.game.profileId);
  const row = el('div', {className: 'game-now', role: 'status'},
    gameIcon(request, link || frontGame(games) || {name: p.game.name}, 34),
    el('div', {className: 'game-now-text'}, el('b', {className: 'game-now-lcd', textContent: p.game.name + tr(' is in front')}),
      el('span', {textContent: tr('This phone uses ') + quote(used) + tr(' until you leave the game, then goes back to ') + quote(own) + '.'})));
  const back = key(tr('Use {0} instead',quote(own)), useOwn, 'btn light small game-own');
  back.dataset.helpOption = 'game-own';
  row.append(back, helpButton('game-own'));
  return row;
}
