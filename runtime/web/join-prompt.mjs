import { tr } from './locale.mjs';
import {OPTION_HELP} from './option-help.mjs';
import { createJoinQueue } from './join-queue.mjs';
import { helpButton, closeHelp } from './help.mjs';

export const joinHelp = p => tr(OPTION_HELP.join).replace('{code}', p.pairingCode || 'the same code');

export function createJoinPrompt({ request, picture, select }) {
  const $ = id => document.getElementById(id), dialog = $('join-dialog'), queue = createJoinQueue();
  const originalTitle = () => tr('Controller+ · This computer');
  let current = null, details = '', restore = null, composing = false, busy = false;

  function rememberFocus() {
    const node = document.activeElement;
    return { node, id: node?.id, phone: node?.dataset.phone, key: node?.dataset.focusKey };
  }
  // The page changes while a request is open: what had the keyboard may be gone or hidden by then.
  // The phone's own card takes it instead, which opens the request again.
  function restoreFocus(phone) {
    const saved = restore; restore = null;
    const shown = n => n?.isConnected && n !== document.body && n.checkVisibility() ? n : null, all = [...document.querySelectorAll('[data-phone], [data-focus-key]')].filter(shown);
    const target = shown(saved?.node) || shown(saved?.id && $(saved.id)) ||
      all.find(n => saved?.phone ? n.dataset.phone === saved.phone : saved?.key && n.dataset.focusKey === saved.key) ||
      all.find(n => n.matches('.phone-card') && n.dataset.phone === phone) || shown($('rotate')) || $('settings-open');
    target.focus({ preventScroll: true });
  }
  function close() {
    if (!dialog.open) return;
    const phone = current;
    dialog.close(); current = null; details = '';
    // A help popover belongs to this request, not the next phone.
    closeHelp();
    restoreFocus(phone);
  }
  function blocked() {
    const active = document.activeElement;
    return composing || active?.matches('input, textarea, select') || active?.isContentEditable ||
      [...document.querySelectorAll('dialog[open]')].some(d => d !== dialog);
  }
  function render() {
    const state = queue.current(), p = state.phone;
    const title = state.waiting[0];
    document.title = title ? '● ' + tr('{0} wants to join',title.name) : originalTitle();
    if (!p) { close(); return; }
    if (!dialog.open && blocked()) return;
    const changed = current !== p.id;
    if (changed) {
      current = p.id;
      busy = false;
      $('join-error').textContent = '';
    }
    const nextDetails = JSON.stringify([document.documentElement.lang, p.name, p.pairingCode, p.controller, p.settings]);
    if (changed || details !== nextDetails) {
      details = nextDetails;
      $('join-title').textContent = tr('{0} wants to join',p.name);
      $('join-code').textContent = p.pairingCode || '—';
      $('join-picture').replaceChildren(picture(p));
      $('join-help').dataset.help = joinHelp(p);
    }
    $('join-count').textContent = state.position + (document.documentElement.lang === 'en' ? ' of ' : ' / ') + state.total;
    for (const id of ['join-let-in', 'join-remove']) $(id).disabled = busy;
    if (!dialog.open) {
      restore = rememberFocus();
      closeHelp();
      dialog.showModal();
    }
    // Initial focus is descriptive text. Enter has no action until a button is chosen.
    // Changing phones also resets focus, so Enter cannot accidentally accept the next one.
    if (changed) {
      closeHelp();
      $('join-title').focus({ preventScroll: true });
    }
  }
  function later() { queue.later(); close(); render(); }
  async function answer(action) {
    const p = queue.current().phone;
    if (!p || busy) return;
    const id = p.id;
    busy = true; render();
    try {
      await request('/api/action', { action, playerId: id });
      // The authoritative state frame closes or advances the dialog.
    } catch (error) {
      if (current === id) { busy = false; $('join-error').textContent = error.message; render(); }
    }
  }
  const help = helpButton(''); help.id = 'join-help'; help.setAttribute('aria-label', tr('Help with letting a phone in'));
  $('join-help-slot').append(help);
  $('join-let-in').addEventListener('click', () => answer('let-in'));
  $('join-remove').addEventListener('click', () => answer('remove'));
  $('join-later').addEventListener('click', later);
  dialog.addEventListener('cancel', e => { e.preventDefault(); later(); });
  dialog.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    const buttons = [...dialog.querySelectorAll('button:not(:disabled)')], first = buttons[0], last = buttons.at(-1);
    if (e.shiftKey && [first, $('join-title')].includes(document.activeElement)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && [last, $('join-title')].includes(document.activeElement)) { e.preventDefault(); first.focus(); }
  });
  document.addEventListener('compositionstart', () => { composing = true; });
  document.addEventListener('compositionend', () => { composing = false; setTimeout(render, 0); });
  document.addEventListener('focusout', () => setTimeout(render, 0));
  document.addEventListener('close', e => { if (e.target !== dialog) setTimeout(render, 0); }, true);
  return {
    update(rows) { queue.update(rows); render(); },
    open(id) { queue.open(id); select(id); render(); },
  };
}
