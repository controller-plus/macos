// What a phone is, and the profiles of the kinds that are not a controller. A controller's
// profile (one table: what every control sends) lives in preset-model.mjs.
import {padConfig as legacyPadConfig} from './preset-model.mjs';
import {LAYOUTS} from '../sdk/src/keyboards.mjs';
import {tags as interfaceTags} from './locale.mjs';
const supportedLayouts = new Set([...interfaceTags,...LAYOUTS.map(layout => layout.id)]);
// "gamepad" is the Controller: one kind for gamepad buttons, keys and the mouse together.
export const MODES = Object.freeze([
  ['gamepad', 'Controller'], ['trackpad', 'Trackpad'], ['keyboard', 'Keyboard'], ['deck', 'Button deck'],
]);
/** Requests written for 1.12.0 named two controller modes. Both are the Controller now. */
export const modeId = mode => mode === 'keys' ? 'gamepad' : mode;
export const padConfig = legacyPadConfig;
export const identity = () => Array.from({length: 16}, (_, i) => i);
export const PROFILE_BUILT_INS = Object.freeze([
  {id: 'pointer', name: 'System trackpad', mode: 'trackpad', base: 'pointer', builtin: true, config: {speed: 1}},
  {id: 'typing', name: 'Phone language', mode: 'keyboard', base: 'typing', builtin: true, config: {language: 'auto'}},
]);
export function validateProfile(p) {
  if (!p || !/^[a-z0-9][a-z0-9_-]{0,39}$/.test(p.id) || typeof p.name !== 'string' || p.name.trim() !== p.name || !p.name.length || p.name.length > 40 || /[\p{C}\p{Zl}\p{Zp}]/u.test(p.name)) throw Error('Use a name with 1 to 40 characters.');
  const base = PROFILE_BUILT_INS.find(b => b.id === p.base && b.mode === p.mode), c = p.config;
  if (!base || !c || typeof c !== 'object') throw Error('Choose a profile for this mode.');
  let config;
  if (p.mode === 'trackpad') {
    if (!Number.isFinite(c.speed) || c.speed < .25 || c.speed > 3) throw Error('Choose a pointer speed from 0.25 to 3.');
    config = {speed:c.speed};
  } else {
    if (typeof c.language !== 'string' || (!supportedLayouts.has(c.language) && !/^(auto|[a-z]{2,3}(?:-[A-Z]{2})?)$/.test(c.language))) throw Error('Choose a keyboard language.');
    config = {language:c.language};
  }
  return {id:p.id,name:p.name,mode:p.mode,base:p.base,config};
}
// What a 1.12.0 gamepad configuration sends for one input. Kept as the reference the one-table
// engine is checked against.
export function gamepadOutput(config, input) {
  const axes = input.axes.map((x,i) => {
    const s = config.sticks[Math.floor(i/2)], a = Math.abs(x);
    return (a <= s.deadzone ? 0 : Math.sign(x)*(a-s.deadzone)/(1-s.deadzone)) * (i%2 && s.invertY ? -1 : 1);
  });
  if (config.swapSticks) axes.push(...axes.splice(0,2));
  const buttons = Array(16).fill(0);
  config.buttons.forEach((target,i) => { if (target >= 0) buttons[target] = Math.max(buttons[target],input.buttons[i] || 0); });
  for(const i of [6,7])buttons[i]=Math.pow(buttons[i],config.triggerFeel==='soft'?.65:config.triggerFeel==='firm'?1.6:1);
  return {axes,buttons};
}
