// Keep the actual invitation in the fragment. A browser never sends that fragment
// as part of the page request. Never rewrite a developer's own game server.
export function cameraLink(original, registration, away = false) {
  if (!original) return original;
  const url = new URL(original);
  const fields = new URLSearchParams(url.hash.slice(1));
  const code = registration?.registered && /^[ABCDEFGHJKMNPQRTUVWXY23456789]{6}$/.test(registration.code)
    ? registration.code : null;
  if (away) {
    if (url.origin !== "https://controller.plus" || !["/", "/join", "/g"].includes(url.pathname)) return original;
    url.pathname = "/g";
  } else {
    // A local-only session still works with no Internet. The relay field also
    // gives earlier phone apps an alternative when they scan a new desktop QR.
    if (!code || !fields.has("relay") || url.protocol !== "http:" || !url.port ||
        url.username || url.password || url.pathname !== "/join" || url.hostname.includes(":")) return original;
    fields.set("local", url.host);
    url.href = "https://controller.plus/j";
  }
  if (code) fields.set("code", code);
  fields.set("via", "qr");
  url.hash = fields.toString();
  return url.href;
}
