import https from 'node:https';
import http from 'node:http';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';

export const MAX_MANIFEST = 256 * 1024;
export const MAX_DOWNLOAD = 400 * 1024 * 1024;
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
export function parseVersion(value) {
  const match = typeof value === 'string' && value.length <= 128 && VERSION.exec(value);
  if (!match || match[4]?.split('.').some(x => /^\d+$/.test(x) && x.length > 1 && x[0] === '0')) throw new Error('invalid_version');
  return { numbers: match.slice(1, 4).map(BigInt), pre: match[4]?.split('.') || [] };
}
export function compareVersions(a, b) {
  a = parseVersion(a); b = parseVersion(b);
  for (let i = 0; i < 3; i++) if (a.numbers[i] !== b.numbers[i]) return a.numbers[i] > b.numbers[i] ? 1 : -1;
  if (!a.pre.length || !b.pre.length) return Number(!a.pre.length) - Number(!b.pre.length);
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    if (a.pre[i] === undefined || b.pre[i] === undefined) return a.pre[i] === undefined ? -1 : 1;
    const x = a.pre[i], y = b.pre[i];
    if (x === y) continue;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx !== ny) return nx ? -1 : 1;
    return (nx ? BigInt(x) > BigInt(y) : x > y) ? 1 : -1;
  }
  return 0;
}
export const buildTarget = (platform, arch) => `${platform === 'win32' ? 'win' : platform}-${arch}`;
export function directBuild(build, platform = process.platform, arch = process.arch) {
  try { parseVersion(build?.version); } catch { return false; }
  return build.channel === 'direct' && build.target === buildTarget(platform, arch) && /^(darwin|linux)-(arm64|x64)$|^win-x64$/.test(build.target);
}
export function updateSource(origin, env = process.env) {
  const normal = new URL(origin);
  if (normal.protocol !== 'https:' || normal.username || normal.password || normal.pathname !== '/' || normal.search || normal.hash) throw new Error('invalid_update_origin');
  // A local test harness must opt in through this process's environment. Neither API nor
  // downloaded metadata can enable HTTP or select another origin. Never relax TLS globally.
  if (env.CONTROLLER_PLUS_UPDATE_TEST === '1' && env.CONTROLLER_PLUS_UPDATE_TEST_URL) {
    const test = new URL(env.CONTROLLER_PLUS_UPDATE_TEST_URL);
    const port = Number(test.port);
    if (!['127.0.0.1', '[::1]'].includes(test.hostname) || test.protocol !== 'http:' || port < 47000 || port > 47999 || (port >= 47800 && port <= 47830) || test.username || test.password || test.search || test.hash || test.pathname !== '/downloads.json') throw new Error('invalid_update_test_url');
    return { origin: test.origin, manifestURL: test.href, test: true };
  }
  return { origin: normal.origin, manifestURL: new URL('/downloads.json', normal).href, test: false };
}
export function downloadURL(raw, source) {
  if (typeof raw !== 'string' || !raw.length || raw.length > 2048 || /[\s\\%]/.test(raw)) throw new Error('invalid_download_url');
  const url = new URL(raw, source.origin);
  if (url.origin !== source.origin || url.username || url.password || url.search || url.hash || !/^\/downloads\/[A-Za-z0-9][A-Za-z0-9._+-]*\.(zip|tar\.gz)$/.test(url.pathname)) throw new Error('invalid_download_url');
  if (url.protocol !== 'https:' && !(source.test && url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname))) throw new Error('invalid_download_url');
  return url.href;
}
export function validateManifest(raw, build, source) {
  if (!(typeof raw === 'string' || Buffer.isBuffer(raw)) || Buffer.byteLength(raw) > MAX_MANIFEST) throw new Error('manifest_too_large');
  const value = JSON.parse(raw.toString());
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.files) || value.files.length > 256 || value.files.some(f => !f || typeof f !== 'object' || Array.isArray(f) || typeof f.kind !== 'string')) throw new Error('invalid_manifest');
  parseVersion(value.version);
  const candidates = value.files.filter(f => f && typeof f === 'object' && f.kind === build.target);
  if (candidates.length !== 1) throw new Error('missing_or_duplicate_target');
  const file = candidates[0];
  if (typeof file.sha256 !== 'string' || !/^[a-fA-F0-9]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.bytes) || file.bytes <= 0 || file.bytes > MAX_DOWNLOAD) throw new Error('invalid_download');
  const url = downloadURL(file.url, source);
  if (!url.endsWith(build.target.startsWith('linux-') ? '.tar.gz' : '.zip')) throw new Error('wrong_archive_format');
  if (compareVersions(value.version, build.version) <= 0) return null;
  return { version: value.version, target: build.target, url, bytes: file.bytes, sha256: file.sha256.toLowerCase() };
}
// No cookies, authorization, device ID, current version, telemetry headers, or redirects.
// rejectUnauthorized is explicit so NODE_TLS_REJECT_UNAUTHORIZED cannot weaken this request.
export function response(url, { timeout = 10000, signal, source } = {}) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && !(source?.test && parsed.origin === source.origin && parsed.protocol === 'http:')) throw new Error('https_required');
  return new Promise((resolve, reject) => {
    const req = (parsed.protocol === 'https:' ? https : http).get(parsed, { rejectUnauthorized: true, signal, headers: { Accept: 'application/octet-stream' } });
    const timer = setTimeout(() => req.destroy(new Error('update_timeout')), timeout);
    req.once('error', reject);
    req.once('close', () => clearTimeout(timer));
    req.once('response', res => {
      if (res.statusCode !== 200 || (res.headers['content-encoding'] && res.headers['content-encoding'] !== 'identity')) {
        res.destroy(); req.destroy(); reject(new Error('update_http_error')); return;
      }
      resolve(res);
    });
  });
}
export async function fetchManifest(source, signal) {
  const res = await response(source.manifestURL, { source, signal });
  const chunks = []; let size = 0;
  try {
    if (Number(res.headers['content-length']) > MAX_MANIFEST) throw new Error('manifest_too_large');
    for await (const chunk of res) { size += chunk.length; if (size > MAX_MANIFEST) throw new Error('manifest_too_large'); chunks.push(chunk); }
    return Buffer.concat(chunks);
  } finally { res.destroy(); }
}
export async function saveDownload(stream, destination, offer, progress = () => {}) {
  // The download's connection closes on every way out, including a file that cannot be opened
  // (a full disk, no permission).
  try {
    if (!Number.isSafeInteger(offer.bytes) || offer.bytes <= 0 || offer.bytes > MAX_DOWNLOAD) throw new Error('invalid_download_size');
    const file = await fs.open(destination, 'wx', 0o600), hash = createHash('sha256'); let count = 0;
    try {
      if (stream.headers?.['content-length'] !== undefined && Number(stream.headers['content-length']) !== offer.bytes) throw new Error('download_size_mismatch');
      for await (const chunk of stream) {
        count += chunk.length;
        if (count > offer.bytes) throw new Error('download_size_mismatch');
        hash.update(chunk); await file.writeFile(chunk); progress(count);
      }
      if (count !== offer.bytes) throw new Error('download_size_mismatch');
      if (hash.digest('hex') !== offer.sha256) throw new Error('download_hash_mismatch');
      await file.sync();
    } catch (error) { await file.close(); await fs.rm(destination, { force: true }).catch(() => {}); throw error; }
    finally { await file.close(); }
  } finally { stream.destroy?.(); }
}
