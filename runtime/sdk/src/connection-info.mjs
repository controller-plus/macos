export function isLocalHost(host) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    h === "localhost" ||
    h === "::1" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".test")
  )
    return true;
  const p = h.split(".").map(Number);
  return (
    p.length === 4 &&
    p.every((x) => Number.isInteger(x) && x >= 0 && x <= 255) &&
    (p[0] === 127 ||
      p[0] === 10 ||
      (p[0] === 192 && p[1] === 168) ||
      (p[0] === 169 && p[1] === 254) ||
      (p[0] === 172 && p[1] >= 16 && p[1] <= 31))
  );
}
export function connectionInfo(
  endpoint,
  {
    route,
    transport,
    tier,
    pairing = "link",
    state = "connected",
    roundTripMs = null,
  } = {},
) {
  const url = new URL(endpoint);
  const kind = route || (isLocalHost(url.hostname) ? "local" : "developer");
  const labels = {
    // Plain words, as the website and the desktop app say them.
    local: "Same Wi-Fi",
    developer: "Game server",
    peer: "Direct",
    turn: "Nearby server",
    relay: tier === "premium" ? "Pro server" : "Via server",
  };
  return {
    state,
    route: kind,
    label: labels[kind] || "Direct connection",
    transport: transport || (url.protocol === "wss:" ? "Secure WebSocket" : "WebSocket"),
    secure: transport === "WebRTC" || url.protocol === "wss:",
    peer: url.host,
    pairing,
    roundTripMs,
    pingLabel:
      roundTripMs === null
        ? "—"
        : roundTripMs < 1
          ? "<1 ms"
          : Math.round(roundTripMs) + " ms",
  };
}
