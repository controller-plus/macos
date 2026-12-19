import { WebSocket } from "ws";

// Only protocol-specific messages can mark a connection ready. No credentials or peer errors
// are copied into diagnostics. Pending requests belong to one socket and never survive it.
export function createDeckSocket({ onOpen = () => {}, onFrame, onClose = () => {}, retryMin = 500, retryMax = 30000, timeout = 5000 } = {}) {
  let socket, endpoint, stopped = true, retry, handshake, heartbeat, backoff = retryMin, serial = 0;
  const pending = new Map();
  function rejectPending() { for (const p of pending.values()) { clearTimeout(p.timer); p.reject(new Error("disconnected")); } pending.clear(); }
  function drop() { clearTimeout(handshake); clearInterval(heartbeat); rejectPending(); }
  function connect() {
    if (stopped) return;
    const ws = socket = new WebSocket(endpoint, { maxPayload: 1024 * 1024, handshakeTimeout: timeout, perMessageDeflate: false });
    handshake = setTimeout(() => ws.terminate(), timeout); handshake.unref();
    ws.on("open", () => { if (socket === ws) { try { onOpen(); } catch { ws.terminate(); } } });
    ws.on("message", raw => { if (socket !== ws) return; try { onFrame(JSON.parse(raw.toString())); } catch { ws.terminate(); } });
    ws.on("error", () => {});
    ws.on("close", () => {
      if (socket !== ws) return;
      socket = null; drop(); onClose();
      if (!stopped) { retry = setTimeout(connect, backoff); retry.unref(); backoff = Math.min(retryMax, Math.max(retryMin, backoff * 2)); }
    });
  }
  return {
    start(url) { this.close(); endpoint = url; stopped = false; backoff = retryMin; connect(); },
    ready() {
      clearTimeout(handshake); backoff = retryMin;
      let alive = true;
      socket?.on("pong", () => { alive = true; });
      clearInterval(heartbeat);
      heartbeat = setInterval(() => { if (!alive) return socket?.terminate(); alive = false; socket?.ping(); }, 15000); heartbeat.unref();
    },
    send(frame) { if (socket?.readyState !== WebSocket.OPEN) throw new Error("disconnected"); socket.send(JSON.stringify(frame)); },
    request(make) {
      const id = String(++serial);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error("request_timeout")); }, timeout); timer.unref();
        pending.set(id, { resolve, reject, timer });
        try { this.send(make(id)); } catch (e) { clearTimeout(timer); pending.delete(id); reject(e); }
      });
    },
    reply(id, data, error = false) { const p = pending.get(id); if (!p) return; pending.delete(id); clearTimeout(p.timer); error ? p.reject(new Error("request_failed")) : p.resolve(data); },
    close() { stopped = true; clearTimeout(retry); const ws = socket; socket = null; drop(); ws?.terminate(); },
  };
}
