import { tr, currentTag } from './locale.mjs';
// The desktop sends the words of the trackpad, the keyboard and the decks that come with the app in English,
// and a phone shows them in its own language (DesktopWords in the phone apps). The pictures here say what the
// phone says: the same fields, looked up the same way. Everything else stays as written.
const DRAWN = new Set(['title', 'text', 'sub', 'label', 'badge']);
/** The language's own capitals (Turkish i becomes İ), for words drawn in capitals on a picture. */
export const capitals = text => String(text).toLocaleUpperCase(currentTag);
const said = text => { const own = tr(text); return own === text ? text : capitals(own); };
export function saidSurface(value) {
  if (currentTag === 'en' || !value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(saidSurface);
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key,
    key === 'payload' ? v : typeof v === 'string' ? DRAWN.has(key) ? said(v) : v : saidSurface(v)]));
}
