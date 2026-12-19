// Extract only regular files and directories. Never let an archive tool follow links or
// interpret paths. Bounds apply to expanded data as well as the downloaded archive.
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { createGunzip, createInflateRaw } from 'node:zlib';
import { Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
export const MAX_EXPANDED = 1024 * 1024 * 1024;
const MAX_FILES = 20000;
export function safeEntry(name) {
  if (typeof name !== 'string' || !name.length || name.length > 1024 || /[\x00-\x1f\x7f\\:<>"|?*\ufffd]/u.test(name) || name.startsWith('/')) throw new Error('unsafe_archive_path');
  name = name.replace(/^(\.\/)+/, '').replace(/\/$/, '');
  if (!name || name.split('/').some(p => !p || p === '.' || p === '..' || /[. ]$/.test(p) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p))) throw new Error('unsafe_archive_path');
  return name;
}
function entries(root) {
  const seen = new Set(); let count = 0, total = 0;
  return async (name, directory, size, mode) => {
    name = safeEntry(name);
    const key = name.normalize('NFC').toLowerCase();
    if (seen.has(key) || ++count > MAX_FILES || !Number.isSafeInteger(size) || size < 0 || (total += size) > MAX_EXPANDED) throw new Error('invalid_archive_entry');
    seen.add(key);
    const destination = path.join(root, name);
    // A private, initially empty root; links and duplicate files are never created.
    if (directory) { if (size) throw new Error('invalid_directory'); await fs.mkdir(destination, { recursive: true, mode: 0o700 }); return null; }
    await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
    return fs.open(destination, 'wx', mode & 0o111 ? 0o700 : 0o600);
  };
}
async function readAt(file, offset, length) {
  const out = Buffer.alloc(length);
  const { bytesRead } = await file.read(out, 0, length, offset);
  if (bytesRead !== length) throw new Error('truncated_archive');
  return out;
}
async function unzip(archive, root) {
  const file = await fs.open(archive, 'r'), entry = entries(root);
  try {
    const size = (await file.stat()).size;
    if (size < 22) throw new Error('invalid_zip');
    const tail = await readAt(file, Math.max(0, size - 65557), Math.min(size, 65557));
    let end = tail.length - 22;
    for (; end >= 0; end--) if (tail.readUInt32LE(end) === 0x06054b50 && end + 22 + tail.readUInt16LE(end + 20) === tail.length) break;
    if (end < 0 || tail.readUInt16LE(end + 4) || tail.readUInt16LE(end + 6)) throw new Error('invalid_zip');
    const count = tail.readUInt16LE(end + 10), centralSize = tail.readUInt32LE(end + 12), central = tail.readUInt32LE(end + 16);
    if (!count || count > MAX_FILES || count !== tail.readUInt16LE(end + 8) || central + centralSize !== size - tail.length + end) throw new Error('invalid_zip_directory');
    let offset = central;
    for (let i = 0; i < count; i++) {
      const h = await readAt(file, offset, 46);
      if (h.readUInt32LE(0) !== 0x02014b50) throw new Error('invalid_zip_entry');
      const flags = h.readUInt16LE(8), method = h.readUInt16LE(10), compressed = h.readUInt32LE(20), expanded = h.readUInt32LE(24), nameSize = h.readUInt16LE(28), extra = h.readUInt16LE(30), comment = h.readUInt16LE(32), mode = h.readUInt32LE(38) >>> 16, start = h.readUInt32LE(42);
      if (flags & ~0x808 || ![0, 8].includes(method) || h.readUInt16LE(34) || !nameSize || nameSize > 1024 || expanded > MAX_EXPANDED || ![0, 0o100000, 0o040000].includes(mode & 0o170000)) throw new Error('unsupported_zip_entry');
      const rawName = await readAt(file, offset + 46, nameSize), name = rawName.toString('utf8');
      offset += 46 + nameSize + extra + comment;
      if (offset > central + centralSize) throw new Error('invalid_zip_directory');
      const local = await readAt(file, start, 30);
      if (local.readUInt32LE(0) !== 0x04034b50 || local.readUInt16LE(6) !== flags || local.readUInt16LE(8) !== method || local.readUInt16LE(26) !== nameSize || !(await readAt(file, start + 30, nameSize)).equals(rawName)) throw new Error('invalid_zip_header');
      const dataStart = start + 30 + nameSize + local.readUInt16LE(28);
      if (dataStart + compressed > central) throw new Error('invalid_zip_range');
      const output = await entry(name, name.endsWith('/'), expanded, mode);
      if (!output) continue;
      try {
        let bytes = 0;
        const limit = new Transform({ transform(chunk, _, done) { bytes += chunk.length; done(bytes > expanded ? new Error('expanded_size_mismatch') : null, chunk); } });
        if (compressed) {
          const input = createReadStream(archive, { start: dataStart, end: dataStart + compressed - 1 });
          const sink = new Writable({ write(chunk, _, done) { output.writeFile(chunk).then(() => done(), done); } });
          await pipeline(...(method === 8 ? [input, createInflateRaw(), limit, sink] : [input, limit, sink]));
        }
        if (bytes !== expanded) throw new Error('expanded_size_mismatch');
      } finally { await output.close(); }
    }
    if (offset !== central + centralSize) throw new Error('invalid_zip_directory');
  } finally { await file.close(); }
}
class Reader {
  constructor(stream) { this.iterator = stream[Symbol.asyncIterator](); this.buffer = Buffer.alloc(0); }
  async consume(size, sink) {
    while (size) {
      if (!this.buffer.length) { const next = await this.iterator.next(); if (next.done) throw new Error('truncated_tar'); this.buffer = next.value; }
      const chunk = this.buffer.subarray(0, Math.min(size, this.buffer.length));
      await sink(chunk); size -= chunk.length; this.buffer = this.buffer.subarray(chunk.length);
    }
  }
  async read(size) { const parts = []; await this.consume(size, c => { parts.push(c); }); return Buffer.concat(parts); }
}
const tarText = b => b.toString('utf8').replace(/\0.*$/s, '');
function octal(b) { const s = tarText(b).trim(); if (!/^[0-7]+$/.test(s)) throw new Error('invalid_tar_number'); return Number.parseInt(s, 8); }
function paxFields(data) {
  const out = {}; let pos = 0;
  while (pos < data.length) {
    const space = data.indexOf(32, pos), length = Number(data.subarray(pos, space).toString());
    if (space < pos || !Number.isSafeInteger(length) || length <= space - pos + 2 || pos + length > data.length || data[pos + length - 1] !== 10) throw new Error('invalid_pax');
    const line = data.subarray(space + 1, pos + length - 1).toString('utf8'), eq = line.indexOf('=');
    if (eq < 1) throw new Error('invalid_pax');
    const key = line.slice(0, eq);
    if (!['path', 'mtime', 'atime', 'ctime', 'uid', 'gid', 'uname', 'gname'].includes(key)) throw new Error('unsupported_pax');
    out[key] = line.slice(eq + 1); pos += length;
  }
  return out;
}
async function untar(archive, root) {
  const input = createReadStream(archive), unzip = createGunzip(); let expanded = 0;
  const limit = new Transform({ transform(chunk, _, done) { expanded += chunk.length; done(expanded > MAX_EXPANDED + MAX_FILES * 2048 ? new Error('expanded_archive_too_large') : null, chunk); } });
  // Keep the pipeline error observed while the asynchronous reader validates headers.
  const pumping = pipeline(input, unzip, limit); pumping.catch(() => {});
  const reader = new Reader(limit), entry = entries(root); let pax = null;
  try {
    for (;;) {
      const h = await reader.read(512);
      if (h.every(x => x === 0)) {
        if (pax || !(await reader.read(512)).every(x => x === 0)) throw new Error('invalid_tar_end');
        if (reader.buffer.some(x => x !== 0)) throw new Error('invalid_tar_tail');
        for await (const chunk of { [Symbol.asyncIterator]: () => reader.iterator }) if (chunk.some(x => x !== 0)) throw new Error('invalid_tar_tail');
        break;
      }
      const sum = h.reduce((s, v, i) => s + (i >= 148 && i < 156 ? 32 : v), 0);
      if (sum !== octal(h.subarray(148, 156))) throw new Error('tar_checksum_mismatch');
      const type = h[156], size = octal(h.subarray(124, 136)), mode = octal(h.subarray(100, 108));
      if (!Number.isSafeInteger(size) || size > MAX_EXPANDED) throw new Error('invalid_tar_size');
      if (type === 120) {
        if (pax || size > 16384) throw new Error('invalid_pax');
        pax = paxFields(await reader.read(size));
      } else {
        if (![0, 48, 53].includes(type)) throw new Error('unsupported_tar_entry');
        const prefix = tarText(h.subarray(345, 500));
        const name = pax?.path || (prefix ? prefix + '/' : '') + tarText(h.subarray(0, 100)); pax = null;
        const output = await entry(name, type === 53, size, mode);
        if (output) { try { await reader.consume(size, chunk => output.writeFile(chunk)); } finally { await output.close(); } }
      }
      await reader.read((512 - size % 512) % 512);
    }
    await pumping;
  } finally { input.destroy(); unzip.destroy(); limit.destroy(); await pumping.catch(() => {}); }
}
export async function unpackArchive(archive, root, target) {
  await fs.mkdir(root, { mode: 0o700 });
  try { await (target.startsWith('linux-') ? untar(archive, root) : unzip(archive, root)); }
  catch (error) { await fs.rm(root, { recursive: true, force: true }); throw error; }
}
