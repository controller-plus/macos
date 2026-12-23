import { FINISHES, FREE_FINISHES, finishName, padTheme, shade } from './finish-catalogue.mjs';

export const PARTS = ['body', 'buttons', 'screen', 'effect'];
export const SCREENS = [
  { id: 'green', name: 'Green', lcd: '#a9b88d', ink: '#132013' },
  { id: 'brick-green', name: 'Brick green', lcd: '#8bac0f', ink: '#080e00' },
  { id: 'amber', name: 'Amber', lcd: '#241600', ink: '#ffd36a' },
  { id: 'ice', name: 'Ice', lcd: '#071c29', ink: '#bfe8ff' },
  { id: 'paper', name: 'Paper', lcd: '#ffffff', ink: '#171717' },
  { id: 'night', name: 'Night', lcd: '#08090c', ink: '#f4f6ff' },
];
export const EFFECTS = ['none', 'sheen', 'neon', 'crystal', 'afterglow', 'indigo', 'galaxy', 'lava', 'synthwave', 'aurora', 'rainbow'];
export const SWATCHES = ['#dedcd6','#cbc7c1','#4b4c55','#f7f7f5','#ddd3bd','#8a94a3','#989c78','#e5484d','#ff9330','#ffd23f','#19c3c9','#3d6bff','#9b5cff','#ff7ab8','#b6f23a','#26262b'];
export const LOOK_HELP = {
  'look-body': 'Change the shell colour and material. Mixing parts needs Pro.',
  'look-buttons': 'Choose the face buttons, D-pad and sticks. Mixing parts needs Pro.',
  'look-screen': 'Choose the screen glass and text colours. Custom screens need Pro.',
  'look-effect': 'Add light or motion to the shell, under the controls. Custom effects need Pro.',
  'look-surprise': 'Try a random body, button set, screen and effect. Mixes need Pro.',
  'look-save': 'Name this look and keep it on this controller. You can save six.',
};
const color = value => typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value);
export function validPart(part, value) {
  if (typeof value !== 'string') return false;
  if (part === 'body') return FINISHES.includes(value) || color(value);
  if (part === 'buttons') return FINISHES.includes(value) || value.split(',').length === 4 && value.split(',').every(color);
  if (part === 'screen') return SCREENS.some(s => s.id === value) || value.startsWith('finish:') && FINISHES.includes(value.slice(7));
  return part === 'effect' && EFFECTS.includes(value);
}
export function matchedLook(finish = 'classic') {
  const id = finish === 'classic_dual' ? 'classic' : FINISHES.includes(finish) ? finish : 'classic';
  return { body: id, buttons: id, screen: 'finish:' + id, effect: padTheme(id).fx || 'none' };
}
export const validLook = look => !!look && PARTS.every(part => validPart(part, look[part]));
export function finishOf(look) {
  return FINISHES.find(id => PARTS.every(part => matchedLook(id)[part] === look?.[part])) || 'mix';
}
export const needsPro = look => !FREE_FINISHES.has(finishOf(look));
export function lookFromRows(rows = []) {
  const value = id => rows.find(r => r.id === id)?.value;
  const look = matchedLook(value('finish'));
  for (const part of PARTS) if (validPart(part, value('look-' + part))) look[part] = value('look-' + part);
  return look;
}
export function candidateLook(rows, set) {
  const saved = cleanSavedLooks(rows?.find(r => r.id === 'finish')?.looks).find(l => l.id === set.finish);
  const look = saved ? Object.fromEntries(PARTS.map(p => [p, saved[p]])) : FREE_FINISHES.has(set.finish) || FINISHES.includes(set.finish) ? matchedLook(set.finish) : lookFromRows(rows);
  for (const part of PARTS) if (validPart(part, set['look-' + part])) look[part] = set['look-' + part];
  return look;
}
export function partOptions(part) {
  if (part === 'screen') return [...SCREENS.map(s => [s.id, s.name]), ...FINISHES.map(id => ['finish:' + id, finishName(id) + ' screen'])];
  if (part === 'effect') return EFFECTS.map(id => [id, id === 'none' ? 'None' : finishName(id)]);
  return FINISHES.map(id => [id, finishName(id)]);
}
export const partName = (part, value) => partOptions(part).find(([id]) => id === value)?.[1] || (part === 'body' ? 'Own colour' : 'Own colours');
export function cleanSavedLooks(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  return value.slice(0, 6).filter(l => {
    if (!validLook(l) || !/^saved-[1-6]$/.test(l.id) || seen.has(l.id) || typeof l.name !== 'string' || !l.name.trim() || l.name.length > 24 || /\p{C}/u.test(l.name)) return false;
    seen.add(l.id); return true;
  }).map(l => ({ id: l.id, name: l.name.trim(), ...Object.fromEntries(PARTS.map(p => [p, l[p]])) }));
}
export function mixRows(look, saved = []) {
  return PARTS.map(part => {
    const options = partOptions(part), value = look[part];
    if (!options.some(([v]) => v === value)) options.push([value, partName(part, value)]);
    return { id: 'look-' + part, title: part[0].toUpperCase() + part.slice(1), value, options, help: LOOK_HELP['look-' + part],
      ...(part === 'body' ? { custom: 'color' } : part === 'buttons' ? { custom: 'colors4' } : {}) };
  }).concat([
    { id: 'look-surprise', title: 'Surprise me', value: 'random', options: [['random', 'Surprise me']], help: LOOK_HELP['look-surprise'] },
    { id: 'look-save', title: 'Save this look', value: 'save', options: [['save', 'Save this look']], help: LOOK_HELP['look-save'] },
  ]);
}
export function settingAllows(row, value) {
  if (typeof value !== 'string' || !row) return false;
  if (PARTS.some(p => row.id === 'look-' + p) && !validPart(row.id.slice(5), value)) return false;
  if (row.id === 'look-body' && row.custom === 'color' && color(value)) return true;
  if (row.id === 'look-buttons' && row.custom === 'colors4' && validPart('buttons', value) && value.startsWith('#')) return true;
  return row.type === 'color' ? /^#[a-f0-9]{6}$/i.test(value) : !!row.options?.some(([v]) => v === value);
}

const rgb = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
export function opaque(c, behind = '#0a0912') {
  const a = c.length === 9 ? parseInt(c.slice(7), 16) / 255 : 1;
  return '#' + rgb(c).map((v, i) => Math.round(v * a + rgb(behind)[i] * (1 - a)).toString(16).padStart(2, '0')).join('');
}
export function luminance(c) { return rgb(opaque(c)).map(v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0); }
export function contrast(a, b) { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); }
export const readableInk = c => contrast(c, '#000000') >= contrast(c, '#ffffff') ? '#000000' : '#ffffff';
const average = (a, b) => '#' + rgb(a).map((v, i) => Math.round((v + rgb(b)[i]) / 2).toString(16).padStart(2, '0')).join('');
export function mixTheme(look) {
  if (!validLook(look)) return padTheme('classic');
  const matched = finishOf(look);
  // Retain the existing finish exactly. Readability adjustments apply when parts are mixed.
  if (matched !== 'mix') return { ...padTheme(matched), bodyId: matched };
  const body = color(look.body) ? { ...padTheme('classic'), top: look.body, bottom: shade(look.body, -.25), bumper: look.body,
    dish: shade(look.body, -.24), recess: shade(look.body, -.12), rim: '#ffffff99', rubber: shade(look.body, -.5), texture: null, split: null } : padTheme(look.body);
  const buttons = FINISHES.includes(look.buttons) ? padTheme(look.buttons) : { buttons: look.buttons.split(','), dpad: look.buttons.split(',')[0], stick: look.buttons.split(',')[0] };
  const screen = SCREENS.find(s => s.id === look.screen) || padTheme(look.screen.slice(7));
  const effect = Object.values(Object.fromEntries(FINISHES.map(id => [id, padTheme(id)]))).find(t => t.fx === look.effect) || padTheme('classic');
  const shell = average(opaque(body.top), opaque(body.bottom));
  // A cap's shaded edge can approach the well even when its base colour does not.
  // A fine contrasting seam keeps every mixed control distinct at both edges.
  const buttonRim = readableInk(opaque(body.dish, shell)), controlRim = readableInk(opaque(body.recess, shell));
  return { ...body, bodyId: look.body, mixed: true, buttons: buttons.buttons, labels: buttons.buttons.map(readableInk),
    dpad: buttons.dpad, stick: buttons.stick, buttonFX: FINISHES.includes(look.buttons) ? buttons.fx : 'none',
    buttonRims: buttons.buttons.map(() => buttonRim), dpadRim: controlRim, stickRim: controlRim,
    print: readableInk(average(opaque(body.top), opaque(body.bottom))),
    lcd: screen.lcd, ink: contrast(screen.lcd, screen.ink) >= 7 ? screen.ink : readableInk(screen.lcd),
    bezel: screen.bezel || '#35343e', lcdGlow: !!screen.lcdGlow,
    fx: look.effect, accent: effect.accent, accents: effect.accents,
    // Gold keys keep their glint when they come from a finish; own colours are plain plastic.
    keyMetal: FINISHES.includes(look.buttons) ? buttons.keyMetal : undefined };
}
export function surpriseLook(random = Math.random) {
  const pick = list => list[Math.min(list.length - 1, Math.floor(Math.max(0, random()) * list.length))];
  // Every combination is readable: the composer chooses ink and adds separation rims.
  return { body: pick(FINISHES), buttons: pick(FINISHES), screen: pick(SCREENS).id, effect: pick(EFFECTS) };
}

/** Local state; previews never reach storage. Timers are injectable for deterministic tests. */
export function createLookStore({ read = () => null, write = () => {}, pro = () => false, change = () => {}, track = () => {}, later = setTimeout, cancel = clearTimeout } = {}) {
  let saved = [], committed = matchedLook(read('controller-skin')), current, timer;
  if (!pro() && needsPro(committed)) committed = matchedLook();
  try { const value = JSON.parse(read('controller-look')); if (validLook(value) && (pro() || !needsPro(value))) committed = value; } catch {}
  try { saved = cleanSavedLooks(JSON.parse(read('controller-looks'))); } catch {}
  current = { ...committed };
  function choose(next) {
    if (!validLook(next)) return false;
    cancel(timer); current = { ...next };
    const locked = needsPro(next) && !pro();
    track(locked ? 'look_mix_preview' : 'look_mix_set', { ...current });
    if (locked) timer = later(() => { current = { ...committed }; change(current, { ended: true }); }, 4000);
    else { committed = { ...next }; write('controller-look', JSON.stringify(committed)); write('controller-skin', finishOf(committed)); }
    change(current, { preview: locked }); return true;
  }
  return {
    get look() { return { ...current }; }, get saved() { return saved.map(l => ({ ...l })); },
    choose,
    set(set) { return choose(candidateLook([{ id: 'finish', value: finishOf(current), looks: saved }, ...mixRows(current)], set)); },
    surprise() { track('look_surprise'); return choose(surpriseLook()); },
    save(name, replace, look = current) {
      if (!validLook(look)) return false;
      name = String(name || '').trim();
      if (!name || name.length > 24 || /\p{C}/u.test(name)) return false;
      const id = replace && saved.some(l => l.id === replace) ? replace : Array.from({ length: 6 }, (_, i) => 'saved-' + (i + 1)).find(id => !saved.some(l => l.id === id));
      if (!id) return false;
      saved = [...saved.filter(l => l.id !== id), { id, name, ...look }].sort((a, b) => a.id.localeCompare(b.id));
      write('controller-looks', JSON.stringify(saved)); track('look_saved', { ...look }); change(current, { saved: true }); return true;
    },
    destroy() { cancel(timer); },
  };
}
