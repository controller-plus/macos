// This module is shared with the local helper. The language catalog is data, not script.
export const tags = Object.freeze([
  'en','af','ar','az','bg','bn','ca','cs','da','de','el','es','es-419','et','fa','fi','fil',
  'fr','fr-CA','gu','he','hi','hr','hu','id','it','ja','kk','kn','ko','lt','lv','ml','mr',
  'ms','nb','ne','nl','or','pa','pl','pt-BR','pt-PT','ro','ru','sk','sl','sr','sv','sw','ta',
  'te','th','tr','uk','ur','uz','vi','zh-Hans','zh-Hant','zh-Hant-HK',
]);
const rtl = new Set(['ar','fa','he','ur']);
export const direction = tag => rtl.has(tag) ? 'rtl' : 'ltr';
export const validChoice = tag => tag === 'auto' || tags.includes(tag);

// Same regional choices as the phone. Explicit scripts take priority over regions.
// Reject paths and arbitrary settings before forming a catalog URL.
export function resolveLanguage(preferred = [], fallback = 'en') {
  for (const value of preferred) {
    if (typeof value !== 'string' || value.length > 96) continue;
    const name = value.trim().split(/[.@]/,1)[0].replaceAll('_','-');
    if (!/^[a-z]{2,3}(-[a-z0-9]{1,8})*$/i.test(name)) continue;
    let language, script, region;
    try { ({language,script,region} = new Intl.Locale(name)); } catch { continue; }
    if (language === 'yue') return script === 'Hans' ? 'zh-Hans' : 'zh-Hant-HK';
    if (language === 'zh') {
      const hk = region === 'HK' || region === 'MO';
      if (script === 'Hant' || (!script && (hk || region === 'TW'))) return hk ? 'zh-Hant-HK' : 'zh-Hant';
      if (!script || script === 'Hans') return 'zh-Hans';
      continue;
    }
    if (language === 'pt') return ['PT','AO','MZ','CV','GW','ST','TL','MO','LU','CH','GQ'].includes(region) ? 'pt-PT' : 'pt-BR';
    if (language === 'es') return !region || ['ES','EA','IC','GQ'].includes(region) ? 'es' : 'es-419';
    if (language === 'fr') return region === 'CA' ? 'fr-CA' : 'fr';
    if (['no','nn'].includes(language)) return 'nb';
    if (language === 'pa' && (script === 'Arab' || (!script && region === 'PK'))) continue;
    if (['uz','az','ms'].includes(language) && script === 'Arab') continue;
    if (tags.includes(language)) return language;
  }
  return fallback;
}
const markers = s => (s.match(/\{(?:\d+|code)\}/g) || []).sort().join(',');
// Right-to-left text moves a sign that ends a Latin word to the word's other side, so the app's name
// would read +Controller. A left-to-right mark after it keeps the plus in its place.
const latinInOrder = value => value.replace(/controller\+/gi, '$&\u200e');
export function dictionary(data, tag) {
  const entries = new Map();
  if (!tags.includes(tag) || data?.language !== tag || !data.messages || Array.isArray(data.messages)) return entries;
  for (const [key, value] of Object.entries(data.messages)) {
    if (typeof value !== 'string' || !value.trim() || value.length > 1600 ||
        /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value) ||
        /<\/?[a-z][^>]*>/i.test(value) || markers(value) !== markers(key)) continue;
    entries.set(key,rtl.has(tag) ? latinInOrder(value) : value);
  }
  return entries;
}
let messages = new Map();
export let currentTag = 'en';
export function useCatalog(tag, entries) {
  currentTag = tag;
  messages = entries;
}
// Only pass application strings here. Never look up a phone name, a user profile,
// a command, the contents of a text field, or a string supplied by a game.
export function tr(source, ...args) {
  if (typeof source !== 'string') return source;
  const key = source.trim();
  const translated = messages.get(key);
  const message = translated ? source.slice(0,source.indexOf(key)) + translated + source.slice(source.indexOf(key)+key.length) : source;
  return args.length ? message.replace(/\{(\d+)\}/g, (part,n) => n in args ? String(args[n]) : part) : message;
}
// "<1 ms" inside a sentence that reads from the right: without its own direction it turns into "ms 1>".
const MARK = [0x2066, 0x2069].map(code => String.fromCodePoint(code));
export const leftToRight = text => text && globalThis.document?.documentElement.dir === 'rtl' ? MARK[0] + text + MARK[1] : text;
// Some WebViews omit less common language data and silently display English.
// Keep each language searchable under its own name even on those machines.
const nativeNames = Object.freeze({
  "en": "English",
  "af": "Afrikaans",
  "ar": "العربية",
  "az": "azərbaycan",
  "bg": "български",
  "bn": "বাংলা",
  "ca": "català",
  "cs": "čeština",
  "da": "dansk",
  "de": "Deutsch",
  "el": "Ελληνικά",
  "es": "español",
  "es-419": "español (Latinoamérica)",
  "et": "eesti",
  "fa": "فارسی",
  "fi": "suomi",
  "fil": "Filipino",
  "fr": "français",
  "fr-CA": "français (Canada)",
  "gu": "ગુજરાતી",
  "he": "עברית",
  "hi": "हिन्दी",
  "hr": "hrvatski",
  "hu": "magyar",
  "id": "Bahasa Indonesia",
  "it": "italiano",
  "ja": "日本語",
  "kk": "қазақ тілі",
  "kn": "ಕನ್ನಡ",
  "ko": "한국어",
  "lt": "lietuvių",
  "lv": "latviešu",
  "ml": "മലയാളം",
  "mr": "मराठी",
  "ms": "Bahasa Melayu",
  "nb": "norsk bokmål",
  "ne": "नेपाली",
  "nl": "Nederlands",
  "or": "ଓଡ଼ିଆ",
  "pa": "ਪੰਜਾਬੀ",
  "pl": "polski",
  "pt-BR": "português (Brasil)",
  "pt-PT": "português (Portugal)",
  "ro": "română",
  "ru": "русский",
  "sk": "slovenčina",
  "sl": "slovenščina",
  "sr": "српски",
  "sv": "svenska",
  "sw": "Kiswahili",
  "ta": "தமிழ்",
  "te": "తెలుగు",
  "th": "ไทย",
  "tr": "Türkçe",
  "uk": "українська",
  "ur": "اردو",
  "uz": "o‘zbek",
  "vi": "Tiếng Việt",
  "zh-Hans": "简体中文",
  "zh-Hant": "繁體中文",
  "zh-Hant-HK": "繁體中文（香港）"
});
const languageNames = new Map();
export function languageName(tag, inTag = tag) {
  if (inTag === tag && Object.hasOwn(nativeNames,tag)) return nativeNames[tag];
  try {
    if (!languageNames.has(inTag)) languageNames.set(inTag, new Intl.DisplayNames([inTag], {type:'language',languageDisplay:'standard'}));
    const name = languageNames.get(inTag).of(tag);
    if (name) return name;
  } catch {}
  return tag;
}

// Only a profile supplied with the app has a translatable name. A user's copy
// retains the exact saved string even when it looks like one of our labels.
export function profileLabel(profile) {
  return profile?.builtin ? tr(profile.name) : profile?.name || '';
}
