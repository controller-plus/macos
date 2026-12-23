// Usage counts for the server that serves this page, tied to a random install ID kept in this
// browser (see controller.plus/privacy): a batch to POST /api/events on the page's own origin, in the background. A server without that endpoint answers 404 and
// nothing else happens, so self-hosted copies report nowhere. No names, no input, no IP storage.
// Counting is optional: nothing here may ever stop a phone from joining or playing.
import { SDK_VERSION } from "../src/protocol.mjs";

const KEY = "controller-plus-install";
const queue = [];
let install = null, timer = null, transport = null;

// Embedded controllers can use their existing authenticated local transport.
export function setTelemetryTransport(send) { transport = typeof send === "function" ? send : null; }

// crypto.randomUUID exists only on secure pages (HTTPS, localhost); a phone that opens a game on
// a home network address over plain HTTP has crypto.getRandomValues, which is enough here.
function randomId() {
  const bytes = new Uint8Array(16);
  try { crypto.getRandomValues(bytes); }
  catch { for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256); }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function id() {
  if (install) return install;
  try {
    install = localStorage.getItem(KEY);
    if (!install) {
      install = randomId();
      localStorage.setItem(KEY, install);
      queue.push({ n: "first_open", t: Date.now() });
    }
  } catch {
    install = install || randomId();
  }
  return install;
}

// A browser that asks not to be tracked (Global Privacy Control or Do Not Track) sends nothing.
const optedOut = navigator.globalPrivacyControl === true || navigator.doNotTrack === "1";

/** Records an event (name from the server's list) with small plain props. Never throws. */
export function track(name, props = {}) {
  if (optedOut) return;
  try {
    id();
    queue.push({ n: name, t: Date.now(), p: props });
    if (queue.length >= 20) flush();
    else if (!timer) timer = setTimeout(flush, 10000);
  } catch {}
}

export function flush() {
  try {
    clearTimeout(timer);
    timer = null;
    if (!queue.length) return;
    const body = JSON.stringify({ install: id(), platform: "web", version: SDK_VERSION, events: queue.splice(0, 50) });
    if (transport) { Promise.resolve().then(() => transport(JSON.parse(body))).catch(() => {}); return; }
    try {
      if (navigator.sendBeacon?.("/api/events", new Blob([body], { type: "application/json" }))) return;
    } catch {}
    fetch("/api/events", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
  } catch {}
}

addEventListener("pagehide", flush);
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flush());
