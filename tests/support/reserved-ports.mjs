// Test harness only. Preserve fixture URLs while restricting every live TCP
// listener and connection to a reserved loopback range, one test file at a time.
import net from 'node:net';
import dns from 'node:dns';
import os from 'node:os';
const localAddresses = new Set(Object.values(os.networkInterfaces()).flat().filter(Boolean).map(x => x.address));
const loopback = h => !h || localAddresses.has(h) || ['localhost','127.0.0.1','::1','[::1]'].includes(h);
const lookup = dns.lookup;
dns.lookup = function(host, ...args) { if (!loopback(host) && host !== "0.0.0.0") throw Error('Non-localhost lookup blocked: ' + host); return lookup.call(this,host,...args); };
const assigned = new Map();
const first = Number(process.env.CONTROLLER_PLUS_TEST_PORT_BASE || 49900), last = Math.floor(first / 100) * 100 + 99;
// One hundred ports inside 48000-49999 for this run; 48600-48699 stay reserved for other local services.
// An offset can avoid another local suite without leaving this hundred.
if (!(Number.isInteger(first) && first >= 48000 && first <= 49999 && Math.floor(first / 100) !== 486)) throw Error('Unreserved test TCP range');
let next = first;
function mapped(port, listening = false) {
  const p = Number(port);
  if (p >= first && p <= last) return port;
  if (!(p === 0 || p >= 47000 && p <= 49999 || [4317,4320,4321,4330,8080].includes(p))) {
    throw Error('Test TCP port outside task range: ' + port);
  }
  if (p === 0) { if (next > last) throw Error('Task ports exhausted'); return next++; }
  if (!assigned.has(p)) { if (next > last) throw Error('Task ports exhausted'); assigned.set(p, next++); }
  return assigned.get(p);
}
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function(...args) {
  if (typeof args[0] === 'object' && args[0] !== null && 'port' in args[0]) args[0] = {...args[0], port: mapped(args[0].port, true)};
  else if (typeof args[0] === 'number') args[0] = mapped(args[0], true);
  return listen.apply(this,args);
};
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function(...args) {
  if (typeof args[0] === 'object' && args[0] !== null && !Array.isArray(args[0]) && 'port' in args[0]) args[0] = {...args[0], port: mapped(args[0].port)};
  else if (Array.isArray(args[0]) && args[0][0]?.port) { const normalized = args[0]; normalized[0] = {...normalized[0],port:mapped(normalized[0].port)}; }
  else if (typeof args[0] === 'number') args[0] = mapped(args[0]);
  const opts = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof opts === 'object' ? opts?.host : typeof args[1] === 'string' ? args[1] : undefined;
  if (!loopback(host)) throw Error('Non-localhost connection blocked: ' + host);
  return connect.apply(this,args);
};
