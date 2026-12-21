// Public transport trip planner. Works in rounds, one vehicle per round (the RAPTOR method), over the whole timetable
// in the browser; repeated for a few later departures so the choice is not only "leave this second".
import { metres } from './core.js';
import { live, refreshLive } from './live.js';
import { net, table, loadAll, clock, eachRun, heading, delayOf, ownDelay } from './timetable.js';
import { polite } from './router.js';

const PACE = 75, DETOUR = 1.3;              // metres walked per minute; streets are longer than the straight line
const MAX_WALK = 1100, MAX_RIDES = 5, CHANGE_WALK = 420;
const DOWN = 2, UP = 1;                     // minutes between the street and a metro platform
const walkMin = m => m * DETOUR / PACE;

let fixed = null;
/** Things that never change: stop kinds, patterns by stop and walks between nearby stops. */
function prepare() {
  const n = net.stops.length, metro = new Uint8Array(n), at = Array.from({ length: n }, () => []), pats = [];
  table.forEach((d, li) => d.p.forEach((pat, i) => {
    const id = pats.push({ li, pat, runs: [] }) - 1; pat.id = id;
    pat.s.forEach((s, j) => { at[s].push(id, j); if (net.lines[li].k === 'metro') metro[s] = 1; });
  }));
  const cell = 0.006, grid = new Map(), k = (x, y) => `${x}:${y}`;
  net.stops.forEach((s, i) => { const q = k(Math.floor(s[1] / cell), Math.floor(s[2] / cell)); grid.has(q) ? grid.get(q).push(i) : grid.set(q, [i]); });
  const links = net.stops.map((s, i) => {
    const out = [i, metro[i] ? 1.5 : 0.7], cx = Math.floor(s[1] / cell), cy = Math.floor(s[2] / cell);
    for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (const o of grid.get(k(x, y)) || []) {
      if (o === i) continue;
      const m = metres(s[1], s[2], net.stops[o][1], net.stops[o][2]); if (m > CHANGE_WALK) continue;
      const inside = metro[i] && metro[o] && net.stops[i][3] === net.stops[o][3];
      out.push(o, inside ? 2.5 : 0.7 + walkMin(m) + (metro[i] ? UP : 0) + (metro[o] ? DOWN : 0));
    }
    return out;
  });
  fixed = { n, metro, at, pats, links };
}

/** Stops within walking distance of a point, as [stop, metres], nearest first. */
function nearby([lon, lat]) {
  const near = net.stops.map((s, i) => [i, metres(lon, lat, s[1], s[2])]).filter(x => fixed.at[x[0]].length).sort((a, b) => a[1] - b[1]);
  if (near[0][1] > 3000) return null;
  const limit = Math.max(MAX_WALK, near[3][1]);
  return near.filter(([i, m]) => m <= limit || (fixed.metro[i] && m < 1600));
}
/** Minutes on foot from the start to its stops and from the last stops to the destination. The nearest ones are measured
    on real streets, in a single request because the free router allows about one a second; the rest are estimates. */
async function reach(from, to) {
  const a = nearby(from), b = nearby(to); if (!a || !b) return null;
  const N = 48, pa = a.slice(0, N), pb = b.slice(0, N); let real = null;
  try {
    const at = [from, to, ...[...pa, ...pb].map(([i]) => spot(i))].map(p => p.map(v => (+v).toFixed(5)).join()).join(';');
    const d = await polite(`routed-foot/table/v1/driving/${at}?sources=0;1&annotations=duration`, 3500); if (d.code === 'Ok') real = d.durations;
  } catch { /* the estimate is good enough */ }
  const walk = (row, skip, extra) => ([i, m], x) => { const v = x < N ? real?.[row][skip + x] : null; return [i, (v != null ? v / 60 : walkMin(m)) + (fixed.metro[i] ? extra : 0)]; };
  return [new Map(a.map(walk(0, 2, DOWN))), new Map(b.map(walk(1, 2 + pa.length, UP))), real?.[0][1] != null ? real[0][1] / 60 : null];
}

function fillRuns(from, to, now) {
  for (const p of fixed.pats) p.runs = [];
  table.forEach((d, li) => eachRun(d, now, (start, prof, pat, trip, off) => {
    if (start + prof.at(-1) < from || start > to) return;
    const id = trip(), late = live.on && off < 1 ? delayOf(li, id, start, prof, pat, now) : null;
    fixed.pats[pat.id].runs.push({ t: start + (late ?? 0), start, prof, key: `${li}|${id}`, live: late !== null && ownDelay(li, id, start, prof, pat, now) !== null });
  }));
  for (const p of fixed.pats) { p.runs.sort((a, b) => a.t - b.t); p.slack = p.pat.s.map((_, j) => p.runs.reduce((m, r) => Math.max(m, r.prof[j + 1]), 0)); }
}
/** First run of a pattern that leaves its stop j at or after the given time. */
function catchRun(p, j, time) {
  const { runs } = p; let lo = 0, hi = runs.length; const floor = time - p.slack[j];
  while (lo < hi) { const mid = (lo + hi) >> 1; if (runs[mid].t < floor) lo = mid + 1; else hi = mid; }
  let best = null, dep = Infinity;
  for (; lo < runs.length && runs[lo].t < dep; lo++) { const x = runs[lo].t + runs[lo].prof[j + 1]; if (x >= time && x < dep) { dep = x; best = runs[lo]; } }
  return best;
}

function search(start, access, egress) {
  const { n, at, pats, links } = fixed, best = new Float64Array(n).fill(Infinity), rides = [], walks = [], found = [];
  let ready = new Float64Array(n).fill(Infinity), marked = new Set(), goal = Infinity;
  for (const [s, m] of access) { ready[s] = start + m; marked.add(s); }
  for (let k = 0; k < MAX_RIDES && marked.size; k++) {
    const queue = new Map(), ride = new Map(), arrive = new Map();
    for (const s of marked) for (let i = 0; i < at[s].length; i += 2) if (!(queue.get(at[s][i]) <= at[s][i + 1])) queue.set(at[s][i], at[s][i + 1]);
    for (const [id, from] of queue) {
      const p = pats[id], { s } = p.pat; let run = null, i = 0;
      for (let j = from; j < s.length; j++) {
        const st = s[j];
        if (run) { const a = run.t + run.prof[j + 1]; if (a < best[st] && a < goal) { best[st] = a; arrive.set(st, a); ride.set(st, { p, run, i, j }); } }
        if (j < s.length - 1 && ready[st] <= (run ? run.t + run.prof[j + 1] : Infinity)) { const c = catchRun(p, j, ready[st]); if (c && c !== run && (!run || c.t + c.prof[j + 1] < run.t + run.prof[j + 1])) { run = c; i = j; } }
      }
    }
    rides.push(ride);
    let end = null;
    for (const [s, a] of arrive) { const m = egress.get(s); if (m !== undefined && a + m < goal) { goal = a + m; end = s; } }
    if (end !== null) found.push({ k, end, arr: goal });
    const walk = new Map(), next = new Float64Array(n).fill(Infinity); marked = new Set();
    for (const [s, a] of arrive) for (let i = 0; i < links[s].length; i += 2) { const o = links[s][i], x = a + links[s][i + 1]; if (x < next[o] && x < goal) { next[o] = x; walk.set(o, s); marked.add(o); } }
    walks.push(walk); ready = next;
  }
  return found.map(({ k, end, arr }) => {
    const legs = []; let s = end;
    for (let r = k; r >= 0; r--) {
      const x = rides[r].get(s), { p, run, i, j } = x;
      legs.unshift({ line: net.lines[p.li], pat: p.pat, i, j, a: p.pat.s[i], b: p.pat.s[j], dep: run.t + run.prof[i + 1], arr: run.t + run.prof[j + 1], h: heading(p.pat.h), live: run.live, key: run.key, start: run.start, late: run.t - run.start, prof: run.prof });
      if (r) s = walks[r - 1].get(p.pat.s[i]);
    }
    const first = access.get(legs[0].a), last = egress.get(end);
    return { legs, dep: legs[0].dep - first, arr, walk: first + last, first, last };
  });
}

const spot = s => net.stops[s].slice(1, 3), nameOf = s => net.groups[net.stops[s][3]].name;
/** Best journeys between two points. `when` is in minutes from today's midnight in Bucharest, or null for now.
    Returns null when one end has no public transport nearby. */
export async function plan(from, to, when = null) {
  await loadAll(); if (!fixed) prepare();
  const [ends] = await Promise.all([reach(from, to), refreshLive()]);
  if (!ends) return null;
  const [a, b, measured] = ends;
  const now = clock(), start = when ?? now.min; let all = [];
  for (const span of [240, 960]) {                                     // look further ahead only when nothing runs soon
    fillRuns(start - 5, start + span, now); let time = start;
    for (let i = 0; i < 6 && time < start + (span > 240 ? span : 45); i++) {
      const got = search(time, a, b); if (!got.length) break;
      all.push(...got); time = Math.max(time, Math.min(...got.map(x => x.dep))) + 0.5;
    }
    if (all.length) break;
  }
  const onFoot = measured ?? walkMin(metres(...from, ...to));
  all = all.filter(x => x.arr - x.dep < onFoot);                       // no ride that is slower than walking
  if (onFoot < 40) all.push({ legs: [], dep: start, arr: start + onFoot, walk: onFoot });
  // Cost in minutes: time until arrival, plus what makes a trip unpleasant (changes and walking), minus time left at home.
  for (const x of all) x.cost = x.arr - start + Math.max(0, x.legs.length - 1) * 4 + x.walk * 0.4 - (x.dep - start) * 0.25;
  all = all.filter(x => !all.some(y => y !== x && y.dep >= x.dep && y.arr <= x.arr && y.legs.length <= x.legs.length && y.walk <= x.walk + 1 && (y.dep > x.dep || y.arr < x.arr || y.legs.length < x.legs.length || y.walk < x.walk)));
  const seen = new Set();
  return all.sort((x, y) => x.cost - y.cost).filter(x => { const k = x.legs.map(l => l.line.i).join('>'); return !seen.has(k) && seen.add(k); })
    .filter((x, i, l) => x.cost < l[0].cost + 25).slice(0, 4).map(x => {
      const parts = []; let here = from, name = null;
      x.legs.forEach((l, i) => {
        const prev = x.legs[i - 1], m = i ? metres(...spot(prev.b), ...spot(l.a)) : 0;
        if (!i) parts.push({ walk: true, from, to: spot(l.a), name: nameOf(l.a), min: x.first });
        else parts.push({ walk: true, change: net.stops[prev.b][3] === net.stops[l.a][3] || m < 40, from: spot(prev.b), to: spot(l.a), name: nameOf(l.a), min: walkMin(m), wait: l.dep - prev.arr });
        parts.push({ ...l, from: nameOf(l.a), to: nameOf(l.b), stops: l.j - l.i });
      });
      if (x.legs.length) here = spot(x.legs.at(-1).b);
      parts.push({ walk: true, from: here, to, name, min: x.legs.length ? x.last : x.walk });
      return { ...x, parts, base: now.min - Date.now() / 60000 };
    });
}
