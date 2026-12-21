import { inflateRawSync } from 'node:zlib';
import { readdir, unlink } from 'node:fs/promises';

/** Read a zip archive held in memory: returns name -> Buffer. */
export function unzip(buf) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip file');
  const files = new Map();
  let p = buf.readUInt32LE(end + 16);
  for (let n = buf.readUInt16LE(end + 10); n--;) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), name = buf.toString('utf8', p + 46, p + 46 + buf.readUInt16LE(p + 28));
    const at = buf.readUInt32LE(p + 42), start = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28), raw = buf.subarray(start, start + size);
    files.set(name, method ? inflateRawSync(raw) : raw);
    p += 46 + buf.readUInt16LE(p + 28) + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return files;
}

/** CSV rows as objects, streamed one at a time (stop_times.txt is 70 MB). */
export function* csv(buf) {
  const text = buf.toString('utf8').replace(/^\uFEFF/, '');
  let head = null, i = 0;
  while (i < text.length) {
    let e = text.indexOf('\n', i); if (e < 0) e = text.length;
    let line = text.slice(i, e);
    while ((line.split('"').length - 1) % 2 && e < text.length) { const n = text.indexOf('\n', e + 1); e = n < 0 ? text.length : n; line = text.slice(i, e); }
    i = e + 1; line = line.replace(/\r$/, '');
    if (!line) continue;
    const cells = line.includes('"') ? [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(m => m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2]) : line.split(',');
    if (!head) { head = cells.map(c => c.trim()); continue; }
    const o = {}; for (let k = 0; k < head.length; k++) o[head[k]] = (cells[k] ?? '').trim();
    yield o;
  }
}

/** Delete generated files that the current run did not write. */
export async function prune(dir, keep) {
  for (const f of await readdir(dir)) if (f.endsWith('.json') && !keep.has(f)) await unlink(new URL(f, dir));
}
