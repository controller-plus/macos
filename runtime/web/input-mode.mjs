import { tr } from './locale.mjs';
// What games get from a phone that is a Controller: a gamepad (the computer creates one for it)
// or keys and the mouse (each button presses what its profile maps). Shown at the top of the
// phone's page, with the two keys that switch between them. The words never promise a gamepad
// this computer cannot create.
import {usesPad, usesSystem, padReady} from './preset-model.mjs';

const NO_PAD = {
  macOS: 'This copy of Controller+ cannot create a gamepad on this Mac, so gamepad buttons do nothing. Keys and the mouse work.',
  Windows: 'Gamepad buttons do nothing until the gamepad driver is installed. Keys and the mouse work.',
  Linux: 'This computer has not let Controller+ create a gamepad, so gamepad buttons do nothing. Keys and the mouse work.',
};

// Why the Gamepad key is off, after the line for keys.
const PAD_LATER = {
  macOS: 'This copy cannot create a gamepad on this Mac.',
  Windows: 'Install the gamepad driver to use Gamepad.',
  Linux: 'This computer has not let Controller+ create a gamepad.',
};

/** Why gamepad buttons do nothing on this computer, in one sentence. */
export const noPadLine = (backend = {}) => tr(NO_PAD[backend.os] || NO_PAD.Linux);

/** Which of the two a profile is, and one sentence on what games see. */
export function inputModeOf(profile, backend = {}) {
  const pad = usesPad(profile), keys = usesSystem(profile), ready = padReady(backend) || backend.phase === 'starting';
  if (!pad) return {kind: 'keys', ready, line: tr('Games see key presses and the mouse, no controller.') + (ready ? '' : ' ' + tr(PAD_LATER[backend.os] || PAD_LATER.Linux))};
  if (!ready) return {kind: 'pad', ready, line: noPadLine(backend)};
  // The gamepad each computer creates, whatever letters are printed on the buttons.
  const seen = backend.os === 'macOS' ? tr('Games see a {0} controller.', 'PlayStation') : backend.os === 'Linux' ? tr('Games see a generic gamepad on Linux.') : tr('Games see an {0} controller.', 'Xbox');
  return {kind: 'pad', ready, line: seen + (keys ? tr(' Some buttons press keys.') : '')};
}

/** The profile a key switches to: the one this phone used last of that kind, else the first starter of it. */
export function profileFor(kind, profiles, last) {
  const fits = q => (kind === 'pad') === usesPad(q);
  return profiles.find(q => q.id === last && fits(q)) || profiles.find(q => q.builtin && fits(q)) || profiles.find(fits) || null;
}

/** First page sentence of the front page when this computer cannot do something a new phone needs. */
export function computerCheck(backend = {}) {
  if (['stopped', 'unavailable'].includes(backend.phase))
    return {code: 'stopped', text: tr('Controller+ cannot send input to this computer right now. Quit Controller+ and open it again.')};
  if (backend.phase !== 'ready' || padReady(backend)) return null;
  // Where no gamepad can be made, new phones start with keys: those need permission first.
  if (backend.os === 'macOS' && !backend.systemEnabled)
    return {code: 'access', text: tr('Allow Controller+ in Accessibility so your phone can press keys on this Mac.'), label: tr('Allow access'), help: 'mode-access'};
  if (backend.os === 'Windows' && backend.vigemBus === 'missing')
    return {code: 'driver', text: tr('Games will not see a gamepad until its driver is installed. Keys and the mouse work now.'), label: tr('Install driver'), help: 'mode-windows'};
  return {code: 'no-pad', text: backend.os === 'macOS' ? tr('This copy cannot create a gamepad on this Mac, so phones start with keys and the mouse.') : backend.os === 'Windows' ? tr('Games will not see a gamepad on this PC, so phones start with keys and the mouse.') : tr('This computer has not let Controller+ create a gamepad, so phones start with keys and the mouse.'), help: backend.os === 'macOS' ? 'mode-mac' : backend.os === 'Windows' ? 'mode-windows' : 'mode-linux'};
}
