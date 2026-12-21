// Bucharest-Ilfov public transport: stops, lines, departures and vehicle positions.
// The timetable itself is in timetable.js; live data is layered on top when available.
import { $, esc, map, state, t, dist, metres, origin, viewBounds, inside, setSource, EMPTY, collection, point, lineOf, fit, flyTo, openCard, drawCard, cardOpen, mobile, mem } from './core.js';
import { live, refreshLive } from './live.js';
import { BUCHAREST, net, loadNet, loadLine, loadAll, table, decode, shapeOf, along, clock, hhmm, heading, eachRun, departures, elapsed, metreAt, roads, delayOf } from './timetable.js';
import { STOP_ZOOM } from './style.js';
import { inkOn } from './signs.js';

export * from './timetable.js';

/* ---------- drawing helpers ---------- */
export const lineBadge = (l, big = '') => `<span class="lb ${l.k} ${big}" style="background:${l.c};color:${inkOn(l.c)}">${esc(l.n)}</span>`;
const inTime = m => m < 1 ? t.now : m < 60 ? `${Math.floor(m)} ${t.min}` : null;
const badges = (g, n = 7) => { const own = linesOf(g); return own.slice(0, n).map(i => lineBadge(net.lines[i])).join('') + (own.length > n ? `<span class="more">+${own.length - n}</span>` : ''); };

/* ---------- what is shown: everything or one kind ---------- */
const KINDS = ['metro', 'tram', 'trolley', 'bus'];
let failed = false, kind = mem.get('kind', 'all'); if (!KINDS.includes(kind)) kind = 'all';
export function setKind(k) { kind = k; mem.set('kind', k); if (state.mode === 'transit' && net) { drawNetwork(); render(); } }
const wanted = l => kind === 'all' || l.k === kind;
const linesOf = g => kind === 'all' ? g.lines : g.lines.filter(i => net.lines[i].k === kind);

let served = null;
/** Lines calling at each platform, once the full timetable is here. */
function platformLines() {
  if (!served && table) { served = net.stops.map(() => []); table.forEach((d, li) => { for (const p of d.p) for (const x of p.s) if (!served[x].includes(li)) served[x].push(li); }); }
  return served;
}
// M1 and M3 share a tunnel. Drawn in one direction and shifted to either side (o), both stay visible.
const eastward = p => p[0][0] > p.at(-1)[0] ? p.reverse() : p;
function drawNetwork() {
  // From afar one dot per place; close up every platform, since the two directions often stop on different streets.
  const places = net.groups.filter(g => linesOf(g).length).map(g => point(g.lon, g.lat, { gi: g.i, name: g.name, metro: g.metro, c: net.lines[linesOf(g)[0]].c }));
  const own = platformLines();
  const platforms = net.stops.flatMap(([, lon, lat, gi], i) => {
    const g = net.groups[gi], l = (own ? own[i] : g.lines).find(x => wanted(net.lines[x])); if (g.metro || l === undefined) return [];
    return [point(lon, lat, { gi, name: g.name, metro: false, platform: true, c: net.lines[l].c })];
  });
  setSource('stops', collection([...places, ...platforms]));
  // Trolleybus and bus shapes are only in the full timetable, so they join once it has loaded.
  const shapes = l => l.g || (table ? [0, 1].map(d => table[l.i].p.filter(p => p.d === d).sort((a, b) => b.n - a.n)[0]?.g).filter(Boolean) : []);
  setSource('lines', collection(net.lines.filter(wanted).reverse().flatMap(l => shapes(l).map(s => lineOf(eastward(decode(s)), { o: l.n === 'M1' ? -1 : l.n === 'M3' ? 1 : 0, c: l.c, k: l.k, w: l.k === 'metro' ? 3 : kind !== 'all' ? 2 : l.k === 'bus' ? 0 : 1 })))));
}

/* ---------- vehicles: only those that matter to the open line, stop, vehicle or trip ---------- */
const drawn = new Map();
let tripLegs = null, empty = true;
/** Rides of the journey in directions; their vehicles are drawn until they pass the stop where you get off. */
export function showTrip(legs) { tripLegs = legs?.length ? legs : null; if (tripLegs) tick(); else drawVehicles(); }
const onTrip = (r, e) => tripLegs.some(l => { if (l.line.i !== r.li) return false; const a = r.pat.s.indexOf(l.a), b = r.pat.s.indexOf(l.b, a + 1); return a >= 0 && b > 0 && e < r.prof[b + 1]; });
const picker = () => state.mode === 'route' ? (tripLegs ? onTrip : null) : state.mode === 'transit' ? cardOpen()?.runs || null : null;

function drawVehicles() {
  const wants = table && picker();
  if (!wants) { drawn.clear(); if (!empty) setSource('vehicles', EMPTY); empty = true; return; }
  const now = clock(), epoch = Date.now() / 1000, b = viewBounds(0.25), out = [], mine = new Set(tripLegs?.map(l => l.key));
  const add = (l, at, isLive, key) => { if (inside(b, ...at)) out.push(point(...at, { li: l.i, key, k: l.k, c: l.c, mine: mine.has(key), icon: `veh|${l.n}|${l.c}|${isLive ? 'live' : 'plan'}|${l.k}` })); };
  const { runs, loose } = roads(); drawn.clear();
  for (const r of runs) {
    const e = elapsed(r, now, epoch); if (e < 0 || e > r.prof.at(-1) || !wants(r, e)) continue;
    drawn.set(r.key, r); add(net.lines[r.li], along(r.pat, metreAt(r, e)), !!r.fix || r.known, r.key);
  }
  if (cardOpen()?.line !== undefined) for (const v of loose) if (v.li === cardOpen().line) add(net.lines[v.li], v.at, true);
  empty = false; setSource('vehicles', collection(out));
}
setInterval(() => { if (!document.hidden && !map.isMoving()) drawVehicles(); }, 1000);
export async function tick() {
  if (document.hidden || !net || !(tripLegs || (state.mode === 'transit' && cardOpen()))) return;
  await refreshLive(); drawVehicles();
  if (state.mode === 'transit') cardOpen()?.tick?.();
}
setInterval(tick, 5000);

/* ---------- cards ---------- */
/** opts: { fly } */
export function openGroup(gi, opts = {}) {
  const g = net.groups[gi]; let list = null, bad = false;
  const coming = (r, e) => { const j = r.pat.groups.indexOf(gi); return j >= 0 && j < r.pat.s.length - 1 && e < r.prof[j + 1] + 0.3 && r.prof[j + 1] - e < 45; };
  if (state.mode === 'transit') setSource('selected', point(g.lon, g.lat, { icon: 'pin|' }));
  if (opts.fly !== false) flyTo([g.lon, g.lat], Math.max(map.getZoom(), 15.5));
  const load = async () => { try { list = await departures(g); bad = false; } catch { bad = true; } if (cardOpen() === me) { drawCard(); drawVehicles(); } };
  const me = {
    runs: coming,
    render: () => `<div class="d-head"><div><h1>${esc(g.name)}</h1><p class="lbs">${g.lines.map(i => `<button data-line="${i}">${lineBadge(net.lines[i])}</button>`).join('')}</p></div></div>
      <h2 class="sub">${t.departures}${live.on && list?.some(x => x.live) ? `<span class="live">${t.liveShort}</span>` : ''}</h2>
      ${bad ? `<div class="hint">${t.transitFail}</div>` : !list ? `<div class="hint">${t.loading}</div>` : list.length ? `<ol class="rows">${list.map(x => `<li><button class="dep" data-line="${x.line}">${lineBadge(net.lines[x.line])}<b>${esc(x.h)}</b><span class="when${x.live ? ' is-live' : ''}">${inTime(x.in) ?? hhmm(x.at)}</span></button></li>`).join('')}</ol>` : `<div class="hint">${t.noDepartures}</div>`}`,
    click: (e, b) => { if (b.dataset.line) openLine(+b.dataset.line); },
    closed: () => { setSource('selected', EMPTY); drawVehicles(); }, tick: load, reopened: () => { if (state.mode === 'transit') setSource('selected', point(g.lon, g.lat, { icon: 'pin|' })); load(); },
  };
  openCard(me); load();
}

export function openLine(li, dir = 0) {
  const l = net.lines[li]; let d = null, bad = false;
  const main = x => d.p.filter(p => p.d === x).sort((a, b) => b.n - a.n)[0];
  const show = () => {
    const p = main(dir) || main(dir = 1 - dir), shapes = l.k === 'metro' ? [...new Set(d.p.map(x => x.g))].map(decode) : [shapeOf(p).pts];
    setSource('openline', collection([...shapes.map(s => lineOf(s, { c: l.c })), ...p.s.map((s, i) => point(net.stops[s][1], net.stops[s][2], { c: l.c, gi: p.groups[i] }))]));
    return p;
  };
  /** Next passing time at every stop, plus today's first and last departure. */
  const times = p => {
    const now = clock(), next = new Map(); let first = Infinity, last = -Infinity;
    eachRun(d, now, (start, prof, pat, trip, off) => {
      if (pat.d !== dir) return;
      if (off === 0) { first = Math.min(first, start); last = Math.max(last, start); }
      const late = off < 1 && live.on ? delayOf(li, trip(), start, prof, pat, now) ?? 0 : 0;
      pat.groups.forEach((g, j) => { const x = start + prof[j + 1] + late - now.min; if (x >= -0.4 && x < 1440 && !(next.get(g) <= x)) next.set(g, x); });
    });
    return { next, first, last, now };
  };
  const me = {
    line: li, runs: r => r.li === li,
    render() {
      const head = `<div class="d-head">${lineBadge(l, 'big')}<div><h1>${t.kinds[l.k]} ${esc(l.n)}</h1><p>${l.ends.map(e => esc(heading(e))).join(' – ')}</p></div></div>`;
      if (bad) return `${head}<div class="hint">${t.transitFail}</div>`;
      if (!d) return `${head}<div class="hint">${t.loading}</div>`;
      const p = main(dir), { next, first, last, now } = times(p);
      return `${head}<div class="opts">${[0, 1].filter(main).map(x => `<button data-dir="${x}" aria-pressed="${x === dir}"><small>${t.towards}</small>${esc(heading(main(x).h))}</button>`).join('')}</div>
        <p class="d-when">${first === Infinity ? t.notToday : `${t.first} ${hhmm(first)}, ${t.last.toLowerCase()} ${hhmm(last)}.`}</p>
        <h2 class="sub">${t.stopsOnLine(p.s.length)}</h2>
        <ol class="rows path" style="--c:${l.c}">${p.groups.map((g, i) => `<li><button class="dep" data-g="${g}"><i></i><b>${esc(net.groups[g].name)}</b><span class="when">${i === p.s.length - 1 || !next.has(g) ? '' : inTime(next.get(g)) ?? hhmm(now.min + next.get(g))}</span></button></li>`).join('')}</ol>`;
    },
    click(e, b) { if (b.dataset.dir) { dir = +b.dataset.dir; show(); drawCard(); } else if (b.dataset.g) openGroup(+b.dataset.g); },
    closed() { setSource('openline', EMPTY); drawVehicles(); },
    reopened() { if (d) { show(); drawVehicles(); drawCard(); } }, tick: () => drawCard(),
  };
  openCard(me);
  loadLine(li).then(async x => { d = x; if (cardOpen() !== me) return; const p = show(); fit(p.s.map(s => net.stops[s].slice(1, 3))); drawVehicles(); drawCard(); })
    .catch(e => { console.error(e); bad = true; if (cardOpen() === me) drawCard(); });
}

/** One bus, tram or train: where it is going and when it reaches each of its next stops. */
function openVehicle(key) {
  const first = drawn.get(key); if (!first) return;
  const l = net.lines[first.li];
  const outline = () => { setSource('openline', collection([lineOf(shapeOf(first.pat).pts, { c: l.c }), ...first.pat.s.map((s, i) => point(net.stops[s][1], net.stops[s][2], { c: l.c, gi: first.pat.groups[i] }))])); };
  const me = {
    runs: r => r.key === key,
    render() {
      const r = roads().runs.find(x => x.key === key) || first, now = clock(), e = elapsed(r, now), known = r.fix || r.known, late = Math.round(now.min - r.start - e);
      const next = r.pat.groups.map((g, j) => ({ g, in: r.prof[j + 1] - e, last: j === r.pat.s.length - 1 })).filter(x => x.in >= -0.3);
      return `<div class="d-head">${lineBadge(l, 'big')}<div><h1>${t.towards} ${esc(heading(r.pat.h))}</h1><p>${known ? `<span class="live">${t.liveShort}</span>, ${late > 1 ? t.late(late) : late < -1 ? t.early(-late) : t.onTime}` : r.borrowed && r.late > 1 ? `${t.planned}, ${t.asOthers(Math.round(r.late))}` : t.planned}</p></div></div>
        <h2 class="sub">${t.nextStops}</h2>${next.length ? `<ol class="rows path" style="--c:${l.c}">${next.map(x => `<li><button class="dep" data-g="${x.g}"><i></i><b>${esc(net.groups[x.g].name)}</b><span class="when${known ? ' is-live' : ''}">${inTime(x.in) ?? hhmm(now.min + x.in)}</span></button></li>`).join('')}</ol>` : `<div class="hint">${t.ended}</div>`}
        <div class="acts one"><button class="act" data-line="${l.i}">${t.wholeLine}</button></div>`;
    },
    click(e, b) { if (b.dataset.g) openGroup(+b.dataset.g); else if (b.dataset.line) openLine(+b.dataset.line, first.pat.d); },
    closed() { setSource('openline', EMPTY); drawVehicles(); }, reopened() { outline(); drawVehicles(); drawCard(); }, tick: () => drawCard(),
  };
  openCard(me); outline();
}

/* ---------- panel ---------- */
function render() {
  const el = $('#v-transit');
  if (failed) { el.innerHTML = `<div class="hint">${t.transitFail}<button class="btn" data-a="retry">${t.retry}</button></div>`; el.dataset.html = ''; return; }
  if (!net) { el.innerHTML = `<div class="hint">${t.loading}</div>`; el.dataset.html = ''; return; }
  const b = viewBounds(), c = [(b.west + b.east) / 2, (b.south + b.north) / 2], home = inside(BUCHAREST, ...c), [ox, oy] = origin();
  let near = `<div class="hint">${home ? t.stopsZoom : t.awayFromCity}<button class="btn" data-a="${home ? 'zoom' : 'city'}">${home ? t.zoomHere : t.goCity}</button></div>`;
  if (home && b.zoom >= STOP_ZOOM) {
    const list = net.groups.filter(g => linesOf(g).length && inside(b, g.lon, g.lat)).map(g => [metres(ox, oy, g.lon, g.lat), g]).sort((x, y) => x[0] - y[0]).slice(0, 12);
    if (list.length) near = `<h2 class="sub">${t.nearStops}</h2><ol class="rows">${list.map(([m, g]) => `<li><button class="line stop" data-g="${g.i}"><span><b>${g.metro ? '<span class="m">M</span>' : ''}${esc(g.name)}</b><small>${dist(m)}</small></span><span class="lbs">${badges(g, 5)}</span></button></li>`).join('')}</ol>`;
  }
  const html = `${clock().date > net.to ? `<div class="hint">${t.outdated}</div>` : ''}<div class="seg" role="group" aria-label="${t.showKinds}">${['all', ...KINDS].map(k => `<button data-kind="${k}" aria-pressed="${k === kind}">${k === 'all' ? t.all : t.kinds[k]}</button>`).join('')}</div>${near}${KINDS.filter(k => kind === 'all' || k === kind).map(k => `<h2 class="sub">${t.kinds[k]}</h2><div class="lbs grid">${net.lines.filter(l => l.k === k).map(l => `<button data-line="${l.i}">${lineBadge(l)}</button>`).join('')}</div>`).join('')}`;
  if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
}
$('#v-transit').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.kind) setKind(b.dataset.kind);
  if (b.dataset.g) openGroup(+b.dataset.g);
  if (b.dataset.line) openLine(+b.dataset.line);
  if (b.dataset.a === 'city') flyTo([26.1025, 44.435], mobile.matches ? 13 : 13.5);
  if (b.dataset.a === 'zoom') flyTo([(viewBounds().west + viewBounds().east) / 2, (viewBounds().south + viewBounds().north) / 2], 14.5);
  if (b.dataset.a === 'retry') transit.enter();
});

export const transit = {
  async enter() {
    failed = false; render();
    try { await loadNet(); } catch { failed = true; }
    if (state.mode !== 'transit') return;
    render(); if (!net) return;
    drawNetwork();
    loadAll().then(() => { if (state.mode === 'transit') { drawNetwork(); tick(); } }).catch(e => console.error(e));
  },
  leave() { for (const s of ['stops', 'lines', 'openline', 'vehicles']) setSource(s, EMPTY); },
  move() { render(); drawVehicles(); }, idle() {}, render,
  layers: ['veh', 'veh-dot', 'tr-metro', 'tr-open-stop', 'tr-stop'],
  pick: pickVehicleOrStop,
};
export function pickVehicleOrStop({ properties: p }) { if (p.key && drawn.has(p.key)) openVehicle(p.key); else if (p.li !== undefined) openLine(p.li); else if (p.gi !== undefined) openGroup(p.gi, { fly: false }); }
