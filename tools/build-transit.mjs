// Turns the official Bucharest-Ilfov GTFS feed (STB, Metrorex, STV...) into small files the app loads on demand:
//   data/transit/network.json   lines, stops, metro and tram shapes
//   data/transit/<n>.json       full timetable of line n
//   data/transit/all.json       every timetable in one file, for trip planning and vehicles across the map
// Usage: node tools/build-transit.mjs [local.zip]
import { readFile, writeFile } from 'node:fs/promises';
import { unzip, csv, prune } from './lib.mjs';

const FEED = 'https://gtfs.tpbi.ro/regional/BUCHAREST-REGION.zip';
const OUT = new URL('../data/transit/', import.meta.url);

let zip;
if (process.argv[2]) zip = await readFile(process.argv[2]);
else {
  const r = await fetch(FEED, { signal: AbortSignal.timeout(120e3), headers: { 'User-Agent': 'busola-map/1.0' } });
  if (!r.ok) throw new Error(`feed: HTTP ${r.status}`);
  zip = Buffer.from(await r.arrayBuffer());
}
const files = unzip(zip), rows = f => csv(files.get(f));

const KY = 111320, KX = KY * Math.cos(44.43 * Math.PI / 180);
const metres = (a, b) => Math.hypot((a[0] - b[0]) * KX, (a[1] - b[1]) * KY);
const secs = s => { const m = /^(\d+):(\d+):(\d+)$/.exec(s); return m ? m[1] * 3600 + m[2] * 60 + +m[3] : null; };
const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

function encode(pts) {                                    // Google polyline, 5 decimals, lat first
  let out = '', py = 0, px = 0;
  const put = v => { v = v < 0 ? ~(v << 1) : v << 1; while (v >= 32) { out += String.fromCharCode((32 | (v & 31)) + 63); v >>= 5; } out += String.fromCharCode(v + 63); };
  for (const [lon, lat] of pts) { const y = Math.round(lat * 1e5), x = Math.round(lon * 1e5); put(y - py); put(x - px); py = y; px = x; }
  return out;
}
function simplify(pts, tol) {
  const keep = new Set([0, pts.length - 1]), stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop(); let best = tol, at = -1;
    const dx = (pts[b][0] - pts[a][0]) * KX, dy = (pts[b][1] - pts[a][1]) * KY, len = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const x = (pts[i][0] - pts[a][0]) * KX, y = (pts[i][1] - pts[a][1]) * KY, u = len ? Math.max(0, Math.min(1, (x * dx + y * dy) / len)) : 0;
      const d = Math.hypot(x - u * dx, y - u * dy); if (d > best) { best = d; at = i; }
    }
    if (at > 0) { keep.add(at); stack.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep.has(i));
}
/** Distance of each stop along the shape, never going backwards. */
function along(shape, stops) {
  const out = []; let seg = 0, base = 0, floor = 0;
  const cum = [0]; for (let i = 1; i < shape.length; i++) cum.push(cum[i - 1] + metres(shape[i - 1], shape[i]));
  for (const s of stops) {
    let best = Infinity, at = floor, atSeg = seg;
    for (let i = seg; i < shape.length - 1; i++) {
      const [a, b] = [shape[i], shape[i + 1]], dx = (b[0] - a[0]) * KX, dy = (b[1] - a[1]) * KY, len = dx * dx + dy * dy;
      const u = len ? Math.max(0, Math.min(1, ((s[0] - a[0]) * KX * dx + (s[1] - a[1]) * KY * dy) / len)) : 0;
      const d = Math.hypot((s[0] - a[0]) * KX - u * dx, (s[1] - a[1]) * KY - u * dy), pos = cum[i] + u * Math.sqrt(len);
      if (pos < floor) continue;
      if (d < best - 1) { best = d; at = pos; atSeg = i; }
      if (best < 40 && cum[i] - at > 600) break;           // found it; do not jump to a later pass of a loop
    }
    seg = atSeg; floor = at; out.push(Math.round(at));
  }
  return out;
}

/* ---- read ---- */
const calendar = [...rows('calendar.txt')];
const rawStops = new Map([...rows('stops.txt')].map(s => [s.stop_id, s]));
const shapes = new Map();
for (const s of rows('shapes.txt')) {
  if (!shapes.has(s.shape_id)) shapes.set(s.shape_id, []);
  shapes.get(s.shape_id).push([+s.shape_pt_sequence, [+s.shape_pt_lon, +s.shape_pt_lat]]);
}
for (const [k, v] of shapes) shapes.set(k, simplify(v.sort((a, b) => a[0] - b[0]).map(x => x[1]), 4));

const KIND = { 0: 'tram', 1: 'metro', 3: 'bus', 11: 'trolley' }, ORDER = ['metro', 'tram', 'trolley', 'bus'];
const routes = [...rows('routes.txt')].map(r => ({ id: r.route_id, n: r.route_short_name, k: KIND[r.route_type] || 'bus', c: '#' + (r.route_color || '555555').toLowerCase(), name: r.route_long_name }))
  .sort((a, b) => ORDER.indexOf(a.k) - ORDER.indexOf(b.k) || a.n.localeCompare(b.n, 'ro', { numeric: true }) || (a.id < b.id ? -1 : 1));
const trips = new Map([...rows('trips.txt')].map(t => [t.trip_id, t]));
const times = new Map();
for (const s of rows('stop_times.txt')) {
  let a = times.get(s.trip_id); if (!a) times.set(s.trip_id, a = []);
  a.push([+s.stop_sequence, s.stop_id, secs(s.departure_time) ?? secs(s.arrival_time)]);
}

/* ---- stops: platforms with the same name close together become one place ---- */
const used = new Set(); for (const v of times.values()) for (const x of v) used.add(x[1]);
const stopIndex = new Map(), stops = [], groups = [];
const byName = new Map();
for (const id of [...used].sort()) {
  const s = rawStops.get(id); if (!s) continue;
  const parent = rawStops.get(s.parent_station), at = [+s.stop_lon, +s.stop_lat];
  const label = parent ? parent.stop_name.replace(/\s*\(M[\d/]+\)$/, '') : s.stop_name.replace(/\s+\d$/, ''), key = parent ? 'P' + s.parent_station : plain(label);
  if (!byName.has(key)) byName.set(key, []);
  let g = byName.get(key).find(g => parent || g.pts.some(p => metres(p, at) < 260));
  if (!g) { g = { name: label, pts: [], routes: new Set(), metro: !!parent }; byName.get(key).push(g); groups.push(g); }
  if (/[^\x00-\x7f]/.test(label)) g.name = label;
  g.pts.push(at); stopIndex.set(id, stops.length); stops.push({ id, at, g });
}
const gi = new Map(groups.map((g, i) => [g, i]));

/* ---- timetables ---- */
const perRoute = new Map(routes.map(r => [r.id, []]));
for (const t of trips.values()) if (times.has(t.trip_id)) perRoute.get(t.route_id)?.push(t);
const keep = new Set(['network.json', 'all.json']); let bytes = 0, holes = 0;
const lines = [], all = [];
for (const [ri, r] of routes.entries()) {
  const patterns = [], pKey = new Map(), profiles = [], fKey = new Map(), runs = {}, prefix = {};
  for (const t of perRoute.get(r.id).sort((a, b) => a.trip_id < b.trip_id ? -1 : 1)) {
    const seq = times.get(t.trip_id).sort((a, b) => a[0] - b[0]).filter(x => stopIndex.has(x[1]));
    if (seq.length < 2 || seq[0][2] === null) { holes++; continue; }
    const ids = seq.map(x => stopIndex.get(x[1])), pk = [t.direction_id, t.trip_headsign, t.shape_id, ids.join()].join('|');
    if (!pKey.has(pk)) {
      const at = ids.map(i => stops[i].at), shape = shapes.get(t.shape_id)?.length > 1 ? shapes.get(t.shape_id) : at;
      pKey.set(pk, patterns.length);
      patterns.push({ d: +t.direction_id || 0, h: t.trip_headsign, s: ids, m: along(shape, at), g: encode(shape), n: 0 });
      ids.forEach(i => stops[i].g.routes.add(ri));
    }
    const pi = pKey.get(pk), p = patterns[pi]; p.n++;
    const start = seq[0][2], off = seq.map(x => x[2] === null ? null : x[2] - start);
    for (let i = 1, last = 0; i < off.length; i++) if (off[i] !== null) {     // fill untimed stops by distance
      for (let j = last + 1; j < i; j++) off[j] = off[last] + (off[i] - off[last]) * ((p.m[j] - p.m[last]) / ((p.m[i] - p.m[last]) || 1));
      last = i;
    }
    if (off.at(-1) === null) { holes++; continue; }
    const prof = off.map(x => Math.round(x / 30) / 2), fk = pi + '|' + prof.join();
    if (!fKey.has(fk)) { fKey.set(fk, profiles.length); profiles.push([pi, ...prof]); }
    const cut = t.trip_id.lastIndexOf('_') + 1, stem = t.trip_id.slice(0, cut), num = t.trip_id.slice(cut), sk = `${t.service_id}|${p.d}`;
    prefix[sk] ??= stem;
    (runs[t.service_id] ??= []).push([start / 60, fKey.get(fk), prefix[sk] === stem && String(+num) === num ? +num : t.trip_id]);
  }
  for (const k in runs) runs[k].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const text = JSON.stringify({ p: patterns, f: profiles, t: runs, x: prefix });
  all.push(text); keep.add(`${ri}.json`); bytes += text.length; await writeFile(new URL(`${ri}.json`, OUT), text);
  const top = [0, 1].map(d => patterns.filter(p => p.d === d).sort((a, b) => b.n - a.n)[0]).filter(Boolean);
  // Metro branches (M1 Pantelimon, M5) need every distinct shape; trams just the main one each way.
  const drawn = r.k === 'metro' ? [...new Set(patterns.filter(p => p.s.length > 6).map(p => p.g))] : r.k === 'tram' ? top.map(p => p.g) : [];
  lines.push({ id: r.id, n: r.n, k: r.k, c: r.c, ends: top.map(p => p.h), ...(drawn.length ? { g: drawn } : {}) });
}
const network = JSON.stringify({
  from: calendar.map(c => c.start_date).sort()[0], to: calendar.map(c => c.end_date).sort().at(-1),
  days: Object.fromEntries(calendar.map(c => [c.service_id, ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map(d => +c[d])])),
  lines, stops: stops.map(s => [s.id, +s.at[0].toFixed(5), +s.at[1].toFixed(5), gi.get(s.g)]),
  groups: groups.map(g => [g.name, +(g.pts.reduce((a, p) => a + p[0], 0) / g.pts.length).toFixed(5), +(g.pts.reduce((a, p) => a + p[1], 0) / g.pts.length).toFixed(5), g.metro ? 1 : 0, [...g.routes].sort((a, b) => a - b)]),
});
if (lines.length < 100 || stops.length < 2000) throw new Error('feed looks incomplete; network.json left unchanged');
await writeFile(new URL('network.json', OUT), network); await writeFile(new URL('all.json', OUT), `[${all}]`); await prune(OUT, keep);
console.log(`${lines.length} lines, ${groups.length} places, ${stops.length} platforms, ${trips.size} trips (${holes} skipped); network ${network.length >> 10} KB, timetables ${bytes >> 10} KB`);
