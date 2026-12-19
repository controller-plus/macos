// A stand-in for controller.plus's /api/join-codes (JOIN-CODE-CONTRACT.md section 2) for tests:
// PUT creates or renews (409 when another secret holds the code), DELETE removes, GET finds.
// It records every request and can be told to fail, to refuse codes or to answer slowly.
import http from 'node:http';

export async function joinCodeServer({port, ttlMs = 600000, clock = Date.now} = {}) {
  const codes = new Map(), requests = [];
  const control = {fail: false, taken: new Set(), delayMs: 0};
  const server = http.createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const code = decodeURIComponent(req.url.split('?')[0].replace(/^\/api\/join-codes\//, ''));
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch {}
    const entry = {method: req.method, code, body, at: clock()};
    requests.push(entry);
    if (control.delayMs) await new Promise(r => setTimeout(r, control.delayMs));
    const send = (status, data) => { entry.status = status; res.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*'}); res.end(data === undefined ? undefined : JSON.stringify(data)); };
    if (control.fail) return send(503, {error: 'unavailable'});
    const live = codes.get(code);
    if (live && live.until <= clock()) codes.delete(code);
    const current = codes.get(code);
    if (req.method === 'GET') return current ? send(200, {link: current.link}) : send(404, {error: 'not_found'});
    if (req.method === 'PUT') {
      if (control.taken.has(code) || (current && current.secret !== body?.secret)) return send(409, {error: 'code_taken'});
      codes.set(code, {link: body.link, secret: body.secret, until: clock() + ttlMs});
      return send(current ? 200 : 201, {ok: true, expiresInSeconds: ttlMs / 1000});
    }
    if (req.method === 'DELETE') {
      if (current && current.secret !== body?.secret) return send(409, {error: 'code_taken'});
      codes.delete(code);
      return send(204);
    }
    send(405, {error: 'method_not_allowed'});
  });
  await new Promise(r => server.listen(port, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    origin, codes, requests, control,
    lookup: async code => { const r = await fetch(`${origin}/api/join-codes/${code}`); return {status: r.status, link: r.ok ? (await r.json()).link : null}; },
    close: () => new Promise(r => { server.closeAllConnections(); server.close(r); }),
  };
}
