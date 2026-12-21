// The Bucharest-Ilfov timetable: network, line files, clock, runs and where each vehicle should be. No drawing here.
import { live } from './live.js';

export const BUCHAREST = { west: 25.7, east: 26.5, south: 44.15, north: 44.78 };
export let net = null;
let netJob = null, allJob = null;
const lineFiles = new Map();

export const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
export const heading = h => h.replace(/\s*\(M[\d/]+\)$/, '');

export function decode(s) {
  const out = []; let i = 0, y = 0, x = 0;
  const next = () => { let r = 0, k = 0, b; do { b = s.charCodeAt(i++) - 63; r |= (b & 31) << k; k += 5; } while (b >= 32); return r & 1 ? ~(r >> 1) : r >> 1; };
  while (i < s.length) { y += next(); x += next(); out.push([x / 1e5, y / 1e5]); }
  return out;
}

export function loadNet() {
  return netJob ??= fetch('data/transit/network.json').then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }).then(d => {
    d.lines.forEach((l, i) => { l.i = i; });
    d.groups = d.groups.map(([name, lon, lat, metro, lines], i) => ({ i, name, lon, lat, metro: !!metro, lines, stops: [], key: plain(name) }));
    d.stops.forEach((s, i) => d.groups[s[3]].stops.push(i));
    return net = d;
  }).catch(e => { netJob = null; throw e; });
}
export function loadLine(i) {
  if (!lineFiles.has(i)) lineFiles.set(i, fetch(`data/transit/${i}.json`).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }).then(d => {
    for (const p of d.p) p.groups = p.s.map(s => net.stops[s][3]);
    return d;
  }).catch(e => { lineFiles.delete(i); throw e; }));
  return lineFiles.get(i);
}
/** Every line's timetable in one file (about 600 KB on the wire), for trip planning and vehicles across the map. */
export let table = null;
export function loadAll() {
  return allJob ??= Promise.all([loadNet(), fetch('data/transit/all.json').then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })]).then(([, all]) => {
    all.forEach((d, i) => { for (const p of d.p) p.groups = p.s.map(s => net.stops[s][3]); lineFiles.set(i, Promise.resolve(d)); });
    return table = all;
  }).catch(e => { allJob = null; throw e; });
}

/* ---------- time ---------- */
const clockFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Bucharest', hourCycle: 'h23', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
/** Bucharest wall clock: minutes since midnight, weekday (0 = Sunday) and date as YYYYMMDD. */
export function clock() {
  const p = Object.fromEntries(clockFmt.formatToParts(new Date()).map(x => [x.type, x.value]));
  return { min: +p.hour * 60 + +p.minute + p.second / 60, dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), date: p.year + p.month + p.day };
}
export const hhmm = m => { m = ((Math.floor(m) % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

/** Calls f(start, profile, pattern, tripId) for every run of yesterday, today and tomorrow, in minutes from today's midnight. */
export function eachRun(d, now, f, days = [-1, 0, 1]) {
  for (const off of days) for (const svc in d.t) {
    if (!net.days[svc]?.[(now.dow + off + 7) % 7]) continue;
    for (const [start, pi, trip] of d.t[svc]) {
      const prof = d.f[pi], pat = d.p[prof[0]];
      f(start + off * 1440, prof, pat, () => typeof trip === 'string' ? trip : d.x[`${svc}|${pat.d}`] + trip, off);
    }
  }
}

export function shapeOf(p) {
  if (!p.pts) {
    p.pts = decode(p.g); p.cum = [0];
    const kx = 111320 * Math.cos(44.43 * Math.PI / 180);
    for (let i = 1; i < p.pts.length; i++) p.cum.push(p.cum[i - 1] + Math.hypot((p.pts[i][0] - p.pts[i - 1][0]) * kx, (p.pts[i][1] - p.pts[i - 1][1]) * 111320));
  }
  return p;
}
export function along(p, m) {
  const { pts, cum } = shapeOf(p); let i = 1; while (i < cum.length - 1 && cum[i] < m) i++;
  const u = Math.max(0, Math.min(1, (m - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1)));
  return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * u, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * u];
}
/** The part of a pattern's shape between two of its stops. */
export function slice(p, i, j) {
  const { pts, cum } = shapeOf(p), a = p.m[i], b = p.m[j];
  return [along(p, a), ...pts.filter((_, k) => cum[k] > a && cum[k] < b), along(p, b)];
}

/* ---------- running vehicles ---------- */
/** Minutes a run is behind its timetable according to live predictions, or null when nothing is known. */
export function lateness(id, start, prof, pat, now, epoch = Date.now() / 1000) {
  const times = live.on && live.times.get(id); if (!times) return null;
  for (let j = 0; j < pat.s.length; j++) {
    const e = times.get(net.stops[pat.s[j]][0]); if (!e || e < epoch - 60) continue;
    const late = now.min + (e - epoch) / 60 - start - prof[j + 1];
    return Math.abs(late) < 90 ? late : null;                       // the same trip number also runs on other days
  }
  return null;
}
/* Traffic, measured by the vehicles themselves. There is no free street traffic feed for Bucharest, but every live bus
   shows how fast its street moves: its own recent pace carries it between reports, and buses without a tracker take the
   average delay of the others on their line and direction, when those agree. */
const track = new Map();
let delays = new Map(), measured = new Map(), snap = null;
const runKey = (li, id, start) => `${li}|${id}|${Math.round(start)}`;
/** Share of timetable speed a vehicle has been making over its last few minutes, halfway back to normal. */
function paceOf(key, fix) {
  let h = track.get(key); if (!h) track.set(key, h = []);
  if (h.at(-1)?.at !== fix.at) { h.push(fix); if (h.length > 14) h.shift(); }
  const old = h.find(x => fix.at - x.at < 200), mins = (fix.at - old.at) / 60;
  return mins > 0.5 ? Math.max(0.5, Math.min(1.4, 1 + ((fix.e - old.e) / mins - 1) / 2)) : 1;
}
/** Every run on the road and every reported vehicle, recomputed when new reports arrive or after 20 seconds. */
export function roads() {
  if (!snap || snap.from !== live.vehicles || Date.now() - snap.time > 20e3) snap = { ...running(), from: live.vehicles, time: Date.now() };
  return snap;
}
/** Expected delay of a run: reported, or borrowed from the same line when it is already on the road. Null when unknown. */
export function delayOf(li, id, start, prof, pat, now) {
  const own = ownDelay(li, id, start, prof, pat, now); if (own !== null) return own;
  if (!live.on || !table || start > now.min || start + prof.at(-1) < now.min - 20) return null;
  return delays.get(`${li}|${pat.d}`) ?? null;
}
/** Delay reported by the run's own vehicle, or null. */
export function ownDelay(li, id, start, prof, pat, now) {
  if (!live.on || !table) return lateness(id, start, prof, pat, now);
  roads(); return measured.get(runKey(li, id, start)) ?? lateness(id, start, prof, pat, now);
}
/** Current delay of one run on the road, by its key, or null. */
export function delayNow(key) {
  if (!table) return null;
  const r = roads().runs.find(x => x.key === key), now = clock(); return r && (r.fix || r.known || r.borrowed) ? now.min - r.start - elapsed(r, now) : null;
}
/** Every run on the road at the moment, matched with its live vehicle where there is one. */
export function running() {
  const now = clock(), epoch = Date.now() / 1000, out = [], taken = new Set(), claims = new Map(), lines = new Map(net.lines.map(l => [l.id, l.i]));
  // A vehicle names its trip, or its line, direction and start time. Parked vehicles keep an old claim, so several can make the same one.
  const sign = v => v.trip ?? `${lines.get(v.route)}|${v.dir}|${v.start}`;
  for (const v of live.vehicles) { const k = sign(v); claims.has(k) ? claims.get(k).push(v) : claims.set(k, [v]); }
  table.forEach((d, li) => eachRun(d, now, (start, prof, pat, trip) => {
    const end = start + prof.at(-1);
    if (end < now.min - 45 || start > now.min + 1.5) return;
    const id = trip(), late = lateness(id, start, prof, pat, now, epoch), claimed = claims.get(id) || claims.get(`${li}|${pat.d}|${((Math.round(start) % 1440) + 1440) % 1440}`);
    if (late === null && !claimed && end < now.min) return;
    const r = { key: `${li}|${id}`, li, id, start, prof, pat, late: late ?? 0, known: late !== null, fix: null };
    let best = Infinity, parked = false;
    for (const v of claimed || []) {
      if (taken.has(v.id)) continue;
      const fix = pinTo(r, v, now, epoch); if (!fix) continue;       // in the depot or on another street
      const behind = now.min - (epoch - v.at) / 60 - start - fix.e, waiting = fix.e < 0.5, done = fix.e > prof.at(-1) - 0.3;
      if (done) { parked = true; continue; }
      if (Math.abs(behind) > 60 || (waiting && behind > 15)) continue;
      if (Math.abs(behind) < best) { best = Math.abs(behind); r.fix = fix; r.by = v.id; r.behind = waiting ? Math.max(0, behind) : behind; }
    }
    if (r.fix) {
      taken.add(r.by); r.fix.pace = paceOf(r.key, r.fix);
      if (late === null) { r.late = r.behind; r.known = true; }
    } else if (parked || (late === null && end < now.min)) return;   // already at the end of the line
    out.push(r);
  }, [-1, 0]));
  measured = new Map(out.filter(r => r.known).map(r => [runKey(r.li, r.id, r.start), r.late]));
  const known = new Map();
  for (const r of out) if (r.known && Math.abs(r.late) < 30) { const k = `${r.li}|${r.pat.d}`; known.has(k) ? known.get(k).push(r.late) : known.set(k, [r.late]); }
  // Only when at least two vehicles agree: a single late bus says little about the next one.
  delays = new Map([...known].filter(([, v]) => v.length > 1 && Math.max(...v) - Math.min(...v) < 8).map(([k, v]) => [k, Math.max(-2, Math.min(20, v.reduce((a, b) => a + b, 0) / v.length))]));
  for (const r of out) if (!r.known && !r.fix && r.start <= now.min) { const d = delays.get(`${r.li}|${r.pat.d}`); if (d !== undefined) { r.late = d; r.borrowed = true; } }
  const keys = new Set(out.map(r => r.key)); for (const k of track.keys()) if (!keys.has(k)) track.delete(k);
  // Extra vehicles outside the timetable: shown only while on their line's streets, away from both ends.
  const runs = new Set(out.map(r => `${r.li}|${r.pat.d}|${((Math.round(r.start) % 1440) + 1440) % 1440}`));
  const loose = live.vehicles.filter(v => !taken.has(v.id) && lines.has(v.route) && !runs.has(sign(v))).filter(v => table[lines.get(v.route)].p.some(p => {
    if (v.dir !== undefined && p.d !== v.dir) return false;
    const { m, off } = nearest(p, v), end = p.m.at(-1); return off < 40 && m > 150 && m < end - 150;
  }));
  return { runs: out, loose: loose.map(v => ({ li: lines.get(v.route), at: [v.lon, v.lat] })) };
}
/** Puts a reported position on the run's shape and works out which timetable minute that spot belongs to. */
function pinTo(r, v, now, epoch) {
  const { m, off } = nearest(r.pat, v, metreAt(r, now.min - (epoch - v.at) / 60 - r.start - r.late));
  return off > 120 ? null : { e: minuteAt(r, m), at: v.at };
}
/** Closest point of a shape to a vehicle: metres along it and metres away. A guess helps where loops pass the same street twice. */
function nearest(pat, v, guess) {
  const { pts, cum } = shapeOf(pat), kx = 79480, ky = 111320;
  let best = Infinity, m = 0, away = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const ax = (pts[i - 1][0] - v.lon) * kx, ay = (pts[i - 1][1] - v.lat) * ky, dx = (pts[i][0] - pts[i - 1][0]) * kx, dy = (pts[i][1] - pts[i - 1][1]) * ky;
    const l = dx * dx + dy * dy, u = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0, off = Math.hypot(ax + u * dx, ay + u * dy); if (off > 120) continue;
    const s = cum[i - 1] + u * Math.sqrt(l), cost = off + (guess === undefined ? 0 : Math.abs(s - guess) * 0.02);
    if (cost < best) { best = cost; m = s; away = off; }
  }
  return { m, off: away };
}
/** Timetable minute at which a run passes a point of its shape; the reverse of metreAt. */
export function minuteAt({ prof, pat: { m: at, s } }, m) {
  let j = 1; while (j < s.length - 1 && at[j] < m) j++;
  return prof[j] + (prof[j + 1] - prof[j]) * Math.max(0, Math.min(1, (m - at[j - 1]) / ((at[j] - at[j - 1]) || 1)));
}
/** Minutes into its trip that a run has reached. Live vehicles keep moving at their recent pace between reports. */
export function elapsed(r, now, epoch = Date.now() / 1000) {
  if (r.fix && r.fix.e < 0.5 && now.min < r.start + r.late) return 0;   // waiting to leave the first stop
  return r.fix ? r.fix.e + Math.min(2, (epoch - r.fix.at) / 60) * r.fix.pace : now.min - r.start - r.late;
}
export function metreAt({ prof, pat }, e) {
  let j = 1; while (j < pat.s.length - 1 && prof[j + 1] < e) j++;
  const u = Math.max(0, Math.min(1, (e - prof[j]) / ((prof[j + 1] - prof[j]) || 1)));
  return pat.m[j - 1] + (pat.m[j] - pat.m[j - 1]) * u;
}

export async function departures(g, limit = 25) {
  const now = clock(), out = [], epoch = Date.now() / 1000;
  const data = await Promise.all(g.lines.map(i => loadLine(i).then(d => [i, d])));
  for (const [i, d] of data) eachRun(d, now, (start, prof, pat, trip, off) => {
    if (start + prof.at(-1) < now.min - 40 || start > now.min + 1440) return;
    pat.groups.forEach((x, j) => {
      if (x !== g.i || j === pat.s.length - 1) return;
      const id = off < 1 && live.on ? trip() : null, late = id && delayOf(i, id, start, prof, pat, now), isLive = !!id && ownDelay(i, id, start, prof, pat, now) !== null;
      const at = start + prof[j + 1] + (late ?? 0);
      if (at >= now.min - 0.4 && at <= now.min + 1440) out.push({ line: i, h: heading(pat.h), in: at - now.min, at, live: isLive });
    });
  });
  return out.sort((a, b) => a.in - b.in).slice(0, limit);
}

