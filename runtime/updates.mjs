import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import brand from './brand.json' with { type: 'json' };
import { directBuild, updateSource, validateManifest, fetchManifest, response, saveDownload } from './update-network.mjs';
import { unpackArchive } from './update-archive.mjs';
import { inspectInstall, validateUnpacked, privateDirectory, normalizeReplacement, handoff } from './update-install.mjs';
export const CHECK_INTERVAL = 6 * 60 * 60 * 1000;
export const START_DELAY = 15000;
// The site keeps only recent releases, so an offer found hours ago can name a file that is
// gone. An older offer is looked up again before its download starts.
export const OFFER_FRESH = 10 * 60 * 1000;
export function createUpdater({ build, platform = process.platform, arch = process.arch, execPath = process.execPath, env = process.env, stateDirectory, requestQuit = () => {}, getManifest = fetchManifest, getResponse = response, handoffInstall = handoff, log = message => console.error('Updates:', message), timers = globalThis, now = Date.now } = {}) {
  const enabled = directBuild(build, platform, arch);
  const resultFile = stateDirectory && path.join(stateDirectory, 'update-result.json');
  let state = { enabled, currentVersion: build?.version || null, channel: build?.channel || 'development', phase: 'idle', availableVersion: null, receivedBytes: 0, totalBytes: 0, message: '', downloadURL: new URL('/downloads', brand.publicBaseURL).href };
  let offer = null, offerAt = -Infinity, checking = null, installing = null, initialTimer, interval, stopped = false, handedOff = false;
  const abort = new AbortController();
  const status = () => ({ ...state });
  const set = changes => { state = { ...state, ...changes }; };
  const fresh = () => { const age = now() - offerAt; return age >= 0 && age < OFFER_FRESH; };
  async function check(manual = false) {
    if (!enabled || stopped || installing || handedOff) return status();
    if (checking) return checking;
    checking = (async () => {
      const previous = state.phase;
      if (manual) set({ phase: 'checking', message: '' });
      try {
        const source = updateSource(brand.publicBaseURL, env);
        const found = validateManifest(await getManifest(source, abort.signal), build, source);
        if (stopped) return status();
        offer = found; offerAt = now();
        set({ phase: found ? 'available' : 'current', availableVersion: found?.version || null, message: manual && !found ? 'You have the latest version.' : '', receivedBytes: 0, totalBytes: found?.bytes || 0 });
      } catch (error) {
        log(error.code || error.message);
        // Automatic failures never interrupt offline play or replace an existing offer.
        if (!stopped && manual) set({ phase: offer ? 'available' : 'error', message: 'Could not check for updates. Try again later.' });
        else if (!stopped) set({ phase: previous });
      }
      return status();
    })();
    try { return await checking; } finally { checking = null; }
  }
  async function apply() {
    const selected = offer; let temporary, work, failure;
    try {
      const install = await inspectInstall({ build, execPath, platform, stateDirectory });
      // Same-volume staging makes both replacement and rollback renames atomic.
      work = await fs.mkdtemp(path.join(path.dirname(install), '.controller-plus-update-'));
      await privateDirectory(work, { platform });
      temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'controller-plus-download-'));
      await privateDirectory(temporary, { platform });
      const archive = path.join(temporary, 'download');
      const source = updateSource(brand.publicBaseURL, env);
      const stream = await getResponse(selected.url, { source, timeout: 30 * 60 * 1000, signal: abort.signal });
      await saveDownload(stream, archive, selected, receivedBytes => set({ receivedBytes }));
      if (stopped) throw new Error('update_cancelled');
      set({ phase: 'verifying' });
      const root = path.join(temporary, 'unpacked');
      await unpackArchive(archive, root, build.target);
      const payload = await validateUnpacked({ root, offer: selected, install, platform });
      const staged = path.join(work, platform === 'darwin' ? 'replacement.app' : 'replacement');
      await fs.cp(payload, staged, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
      await normalizeReplacement(staged);
      // Verify the actual staged app, too, before giving the helper its paths.
      if (platform === 'darwin') {
        const { command } = await import('./update-install.mjs');
        await command('/usr/bin/codesign', ['--verify', '--deep', '--strict', staged]);
      }
      await inspectInstall({ build, execPath, platform, stateDirectory });
      if (stopped) throw new Error('update_cancelled');
      set({ phase: 'restarting' });
      await handoffInstall({ platform, install, staged, work, result: resultFile, corePid: process.pid, appPid: platform === 'darwin' && env.CONTROLLER_PLUS_APP_PID === String(process.ppid) ? process.ppid : 0, env, headless: process.argv.includes('--headless') });
      handedOff = true;
      timers.setTimeout(() => requestQuit(), 200);
    } catch (error) {
      log(error.code || error.message);
      offerAt = -Infinity;
      failure = error;
    } finally {
      if (temporary) await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
      if (work && !handedOff) await fs.rm(work, { recursive: true, force: true }).catch(() => {});
    }
    // Shown once the leftovers are gone, so the next press can start at once.
    if (failure) set({ phase: 'error', message: ['EACCES', 'EPERM', 'EROFS'].includes(failure.code) ? 'This copy cannot be replaced here. Download the update and move it to a folder you can write to.' : 'The update could not be installed. Try again or download it from controller.plus.' });
  }
  return {
    status, check,
    async install() {
      if (!enabled || stopped || installing || handedOff) return false;
      // Keep the owner's click while a launch/scheduled check refreshes the offer.
      // Recheck after waiting: another caller may have installed, or the offer may be gone.
      if (checking) await checking;
      // After ten minutes, or once a try has failed, ask the site what it offers now. Without
      // an answer the known offer still gets its try.
      else if (offer && !fresh()) await check();
      if (stopped || !offer || installing || handedOff) return false;
      set({ phase: 'downloading', receivedBytes: 0, totalBytes: offer.bytes, message: '' });
      installing = apply().finally(() => { installing = null; });
      return true;
    },
    async start() {
      if (!enabled || stopped || interval) return;
      if (resultFile) {
        try {
          const result = JSON.parse(await fs.readFile(resultFile, 'utf8'));
          if (result.status === 'failed') set({ phase: 'error', message: 'The update could not be installed. Your previous version is still here.' });
          await fs.rm(resultFile, { force: true });
        } catch { /* No previous handoff. */ }
      }
      initialTimer = timers.setTimeout(() => { void check(); }, START_DELAY); initialTimer.unref?.();
      interval = timers.setInterval(() => { void check(); }, CHECK_INTERVAL); interval.unref?.();
    },
    async close() {
      stopped = true; abort.abort(); timers.clearTimeout(initialTimer); timers.clearInterval(interval);
      await Promise.allSettled([checking, installing].filter(Boolean));
    },
  };
}
