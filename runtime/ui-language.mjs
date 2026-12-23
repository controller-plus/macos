import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { validChoice, resolveLanguage, dictionary } from './web/locale.mjs';

// This preference belongs to the computer. A phone, an imported profile or a
// relay cannot change it. It survives restarts on a different local port.
export function preferredSystemLanguage(env = process.env, platform = process.platform, windowsUILanguages = []) {
  // Only the resolved tag reaches the desktop page. Never return environment data to the browser.
  const raw = platform === 'darwin' ? env.CONTROLLER_PLUS_PREFERRED_LANGUAGES
    : platform === 'linux' ? [env.LANGUAGE, env.LC_ALL || env.LC_MESSAGES || env.LANG].filter(Boolean).join(':') : '';
  const preferred = (raw || '').split(':').filter(x => x && !/^C(?:\.|$)|^POSIX$/i.test(x));
  if (preferred.length) return resolveLanguage(preferred, null);
  // Prefer the Windows display language over the date and number format.
  if (platform === 'win32') return resolveLanguage([...windowsUILanguages, Intl.DateTimeFormat().resolvedOptions().locale]);
  return null;
}
export async function nativeMessages(asset, language) {
  if (!asset || !validChoice(language) || language === 'en' || language === 'auto') return new Map();
  try {
    const data = await asset('web/locales/' + language + '.json');
    return dictionary(JSON.parse(data.toString('utf8')), language);
  } catch { return new Map(); }
}

export async function openLanguagePreference(directory, { system = null, onChange = null } = {}) {
  const file = directory && path.join(directory, 'interface-language.json');
  let choice = 'auto';
  if (file) {
    try {
      const info = await fs.lstat(file);
      if (info.isFile() && info.size <= 256) {
        const saved = JSON.parse(await fs.readFile(file,'utf8')).language;
        if (validChoice(saved)) choice = saved;
      }
    } catch { /* The first run, or a damaged preference, uses the system languages. */ }
  }
  let pending = Promise.resolve();
  return {
    get value() { return choice; },
    get system() { return system; },
    get effective() { return choice === 'auto' ? system || 'en' : choice; },
    async set(language) {
      if (!validChoice(language)) throw new TypeError('Invalid interface language');
      const task = pending.then(async () => {
        if (file) {
          await fs.mkdir(directory,{recursive:true,mode:0o700});
          const temporary = file + '.' + randomUUID() + '.tmp';
          try {
            await fs.writeFile(temporary, JSON.stringify({language})+'\n', {flag:'wx',mode:0o600});
            await fs.rename(temporary,file);
          } finally { await fs.unlink(temporary).catch(()=>{}); }
        }
        choice = language;
        // Native shell labels are optional. They never grant control or change inputs.
        if (onChange) {
          try { await onChange(choice === 'auto' ? system || 'en' : choice); }
          catch { /* The saved language is still valid if the native window closed. */ }
        }
      });
      pending = task.catch(()=>{});
      return task;
    },
  };
}
