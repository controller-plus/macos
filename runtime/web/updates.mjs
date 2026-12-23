import { tr } from './locale.mjs';
// The updater has its own quiet polling loop; it never interrupts a phone or a game.
export function mountUpdates({ request, root = document, timers = globalThis, clipboard = globalThis.navigator?.clipboard }) {
  const $ = id => root.getElementById(id);
  let versionKey = null, versionShown;
  // The installed release sits beside the Settings title, so it is seen without scrolling. It is
  // made once, written only when it changes and copies only on a deliberate click.
  function settingsVersionKey() {
    const existing = root.getElementById('settings-version');
    if (existing) return existing;
    const title = $('settings-title');
    if (typeof title?.after !== 'function' || typeof root.createElement !== 'function') return null;
    const key = root.createElement('button');
    key.id = 'settings-version'; key.type = 'button'; key.className = 'chip-btn';
    key.setAttribute('aria-live', 'polite');
    const restore = () => { if (key.dataset.version) key.textContent = 'v' + key.dataset.version; };
    key.addEventListener('click', async () => {
      const version = key.dataset.version;
      if (!version) return;
      let shown = tr('Copied');
      try { await clipboard.writeText('Controller+ ' + version); } catch { shown = tr('Could not copy'); }
      if (key.dataset.version === version) key.textContent = shown;
    });
    key.addEventListener('blur', restore);
    key.addEventListener('pointerleave', restore);
    title.after(key);
    // Opening Settings still focuses Done first, as before the version came before it.
    const done = $('settings-close');
    if (done && !done.autofocus) done.autofocus = true;
    return key;
  }
  function showVersion(current) {
    const version = typeof current === 'string' ? current.trim().replace(/^v/i, '') : '';
    if (version === versionShown) return;
    versionKey ||= settingsVersionKey();
    if (!versionKey) return;
    versionShown = version;
    versionKey.dataset.version = version;
    versionKey.textContent = version ? 'v' + version : tr('Development');
    versionKey.title = version ? tr('Copy the version number') : tr('Development builds have no release number');
    versionKey.disabled = !version;
  }
  const active = phase => ['checking', 'downloading', 'verifying', 'restarting'].includes(phase);
  let latest, pending = false, stopped = false, timer, actionError = '';
  let installAccepted = false, restartSeen = false;
  function render(state) {
    latest = state;
    if (state.phase === 'restarting') restartSeen = true;
    // A refusal stays readable until the owner retries or the updater makes progress.
    const s = actionError && !active(state.phase) ? { ...state, phase: 'error', message: actionError } : state;
    $('app-version').textContent = s.currentVersion ? 'Controller+ ' + s.currentVersion : 'Controller+ · ' + tr('Development');
    showVersion(s.currentVersion);
    const busy = active(s.phase) || s.phase === 'restarted';
    $('update-check').hidden = !s.enabled;
    $('update-check').disabled = busy || pending;
    $('update-check').textContent = s.phase === 'checking' ? tr('Checking…') : tr('Check for updates');
    $('update-channel').textContent = s.channel === 'steam' ? tr('Steam keeps this copy up to date.') : s.channel === 'development' ? tr('Updates are off in development builds.') : '';
    const visible = s.enabled && (!!s.availableVersion || !!s.message || s.phase === 'error');
    $('update-notice').hidden = !visible;
    $('update-title').textContent = s.availableVersion ? 'Controller+ ' + s.availableVersion + tr(' is available') : tr('App updates');
    if (s.phase === 'downloading') $('update-title').textContent = tr('Downloading Controller+');
    if (s.phase === 'verifying') $('update-title').textContent = tr('Checking the update');
    if (s.phase === 'restarting') $('update-title').textContent = tr('Restarting Controller+');
    $('update-message').textContent = s.phase === 'downloading' ? tr('Downloading the update…') : s.phase === 'verifying' ? tr('Checking the download…') : s.phase === 'restarting' ? tr('Restarting Controller+…') : s.message || '';
    $('update-install').hidden = !s.availableVersion;
    $('update-install').disabled = busy || pending;
    $('update-install').textContent = busy ? tr('Updating…') : s.phase === 'error' ? tr('Try update again') : tr('Update and restart');
    $('update-progress').hidden = !['downloading', 'verifying'].includes(s.phase);
    $('update-progress').max = s.totalBytes || 1;
    $('update-progress').value = s.receivedBytes || 0;
    $('update-fallback').hidden = !(s.phase === 'error' || s.message && !['current', 'restarted'].includes(s.phase));
    // Only a locally configured origin is returned by the owner API.
    if (s.downloadURL) { $('update-fallback').href = s.downloadURL; $('update-notes').href = s.downloadURL; }
  }
  function disconnectedAfterInstall(error) {
    stopped = true;
    timers.clearTimeout(timer);
    actionError = '';
    render({ ...latest, phase: 'restarted', availableVersion: null, message:
      restartSeen || error?.status === 403
        ? tr('Controller+ has restarted. Close this tab and open Controller+ again.')
        : tr('The connection to Controller+ closed. Close this tab and open Controller+ again.') });
  }
  async function refresh() {
    if (stopped) return;
    try {
      const state = await (await request('/api/updates')).json();
      if (!stopped && !pending) render(state);
    } catch (error) {
      // The native Mac window is replaced on launch. Portable builds leave this old tab
      // open, with an expired owner token. Stop polling it, even if it missed the brief
      // "restarting" phase between two polls during an accepted installation.
      if (!stopped && (restartSeen || installAccepted && active(latest?.phase))) disconnectedAfterInstall(error);
    }
    if (!stopped) timer = timers.setTimeout(refresh, ['downloading', 'verifying', 'restarting'].includes(latest?.phase) ? 500 : 15000);
  }
  async function action(url) {
    if (stopped || pending) return;
    actionError = ''; pending = true; if (latest) render(latest);
    try {
      const state = await (await request(url, {})).json();
      if (url === '/api/updates/install') installAccepted = true;
      if (!stopped) render(state);
    } catch (error) {
      if (!stopped && latest) {
        actionError = error?.status ? error.message : tr('Could not reach the updater. Try again in a moment.');
        render(latest);
      }
    } finally {
      pending = false;
      if (!stopped && latest) render(latest);
      timers.clearTimeout(timer);
      if (!stopped) timer = timers.setTimeout(refresh, 500);
    }
  }
  $('update-check').addEventListener('click', () => action('/api/updates/check'));
  $('update-install').addEventListener('click', () => action('/api/updates/install'));
  // Redraw the existing state immediately. Do not start a check or a second timer.
  const relabel = () => {
    versionShown = undefined;
    if (latest && !stopped) render(latest);
  };
  root.addEventListener?.('controllerplus-languagechange', relabel);
  void refresh();
  return () => {
    stopped = true;
    root.removeEventListener?.('controllerplus-languagechange', relabel);
    timers.clearTimeout(timer);
  };
}
