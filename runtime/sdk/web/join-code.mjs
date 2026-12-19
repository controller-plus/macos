// ENTER CODE: join a Controller+ computer by typing the six characters it shows under its QR code.
// The computer keeps its code at controller.plus with the join link its QR carries; the phone
// asks for that link (GET /api/join-codes/<CODE>) and then joins exactly as a scanned QR would.
// The code itself is never stored or sent anywhere else.
import { joinURL, parseJoinURL } from "../src/protocol.mjs";
import { BUILT_IN_RELAY, RELAY_SOCKET_PATH, relayOrigin } from "../src/relays.mjs";

// No 0/O, 1/I/L, and no S or Z, which the LCD's pixel font draws like 5 and 2.
export const CODE_ALPHABET = "ABCDEFGHJKMNPQRTUVWXY23456789";
export const CODE_LENGTH = 6;
export const JOIN_CODE_API = "https://controller.plus/api/join-codes/";
export const LOOKUP_TIMEOUT_MS = 5000;
// The phone apps' words, and the same answers.
export const JOIN_CODE_TEXT = Object.freeze({
  title: "TYPE THE CODE UNDER THE QR",
  checking: "CHECKING THE CODE…",
  miss: "CODE NOT FOUND. CHECK IT ON YOUR COMPUTER.",
  limited: "TOO MANY TRIES. WAIT A MINUTE.",
  offline: "NO INTERNET. SCAN THE QR INSTEAD.",
  error: "CAN'T CHECK THE CODE RIGHT NOW. SCAN THE QR INSTEAD.",
});
const CODE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

/**
 * What the cells show while typing: capitals and digits, at most six, with a typed S shown as 5
 * and a typed Z as 2 (the characters a code really has). Spaces, dashes and anything else are
 * left out. 0, O, 1, I and L stay, so a code with one reads back as typed and is not found.
 */
export function typedCode(text) {
  let out = "";
  for (const ch of String(text ?? "").toUpperCase()) {
    if (!/^[A-Z0-9]$/.test(ch)) continue;
    out += ch === "S" ? "5" : ch === "Z" ? "2" : ch;
    if (out.length === CODE_LENGTH) break;
  }
  return out;
}

/** A computer's code as typed (spaces and dashes ignored, any case, S as 5 and Z as 2), or null. */
export function normalizeCode(text) {
  if (typeof text !== "string" || text.length > 32) return null;
  const code = text.replace(/[\s-]/g, "").toUpperCase().replace(/S/g, "5").replace(/Z/g, "2");
  return CODE.test(code) ? code : null;
}

/** Where to ask: controller.plus answers on its own origin; every other page asks controller.plus. */
export function joinCodeURL(code, page = globalThis.location) {
  const own = /(^|\.)controller\.plus$/i.test(page?.hostname || "") && page?.protocol === "https:";
  return (own ? page.origin + "/api/join-codes/" : JOIN_CODE_API) + encodeURIComponent(code);
}

/**
 * Asks controller.plus for the computer's join link. Resolves { result: "ok", link }, or "miss"
 * (not found or expired, or a code with 0, O, 1, I or L, which no computer has: not even asked),
 * "limited" (too many tries), "offline" (no answer within 5 seconds, or no network) or "error"
 * (controller.plus answered with something else). Scanning works whatever the answer.
 */
export async function lookupJoinCode(text, { fetchImpl = globalThis.fetch?.bind(globalThis), timeoutMs = LOOKUP_TIMEOUT_MS, page = globalThis.location, online = globalThis.navigator?.onLine !== false } = {}) {
  const code = normalizeCode(text);
  if (!code) return { result: "miss" };
  if (!online) return { result: "offline" };
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(joinCodeURL(code, page), { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", signal: controller.signal });
    if ([400, 404, 410].includes(response.status)) return { result: "miss" };
    if (response.status === 429) return { result: "limited" };
    if (response.status !== 200) return { result: "error" };
    let body = null;
    try { body = await response.json(); } catch {}
    return typeof body?.link === "string" && body.link && body.link.length <= 2048 ? { result: "ok", link: body.link } : { result: "error" };
  } catch {
    return { result: "offline" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A computer's QR link in its controller.plus form (https://controller.plus/j#v=1&local=<host>:<port>&…)
 * as the local link it stands for: http://<host>:<port>/join#v=1&… with every other field as it
 * was. Such a link is joined exactly as its local link would be, never trusted more. null for any
 * other link (local is read on no other link), and for a /j link whose local is missing, repeated or
 * not valid (joining it then says it is not a Controller+ code).
 */
export function localLink(link) {
  let url, origin;
  try { url = new URL(link); ({ origin } = parseJoinURL(link)); } catch { return null; }
  // parseJoinURL reads an address other than the link's own only for a /j link (http://<local>).
  if (origin === url.origin) return null;
  const fields = new URLSearchParams(url.hash.slice(1));
  fields.delete("local");
  const local = new URL("/join", origin);
  local.hash = fields.toString();
  return local.href;
}

/**
 * The link this page can join with. A secure page cannot open a plain (http) socket to a
 * computer's local address, so a computer's link from such a page joins through the computer's
 * relay room, which the same link names (relay=<room>~<token>, and relayorigin=<relay> when the
 * room is not on controller.plus); joining it checks that controller.plus lists that relay, as
 * for any link. A link without a relay room is opened the way the phone's camera opens it.
 * A computer's controller.plus link (localLink) takes the path of the local link it stands for;
 * controller.plus's join screen hands such a link over as controller.plus/j?browser#…, which this
 * page reads the same way. Every other link is joined as it is.
 */
export function pageJoinLink(link, page = globalThis.location) {
  link = localLink(link) ?? link;
  let url;
  try { url = new URL(link); } catch { return { join: link }; }
  if (page?.protocol !== "https:" || url.protocol !== "http:") return { join: link };
  const fields = new URLSearchParams(url.hash.slice(1));
  const relay = /^([A-Z0-9]{4,12})~([A-Za-z0-9_-]{20,128})$/.exec(fields.get("relay") || "");
  const origin = relayOrigin(fields.get("relayorigin") || BUILT_IN_RELAY);
  if (relay && origin) return { join: joinURL(origin, relay[1], relay[2], { path: RELAY_SOCKET_PATH, page: "/" }) };
  return { open: link };
}
