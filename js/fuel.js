// Petrol stations and pump prices. Nothing is loaded until the map is close enough (FUEL_ZOOM), and then only the
// data squares under the visible area; the same goes for prices.
import { $, esc, icon, map, mem, state, t, money, dist, metres, origin, viewBounds, inside, setSource, EMPTY, collection, point, flyTo, openCard, drawCard, cardOpen, copyLink, setHash, toast, centre } from './core.js';
import { BRANDS, PRICED, logoUrl } from './brands.js';
import * as store from './stations.js';
import { loadView, loadPoints, loadStation } from './prices.js';
import { signId } from './signs.js';
import { FUEL_ZOOM } from './style.js';
import { current, directTo, measure } from './directions.js';

const FUELS = [[11, 'petrol', false], [12, 'petrol', true], [21, 'diesel', false], [22, 'diesel', true], [31, 'lpg', false]];
const COVER = { west: 20.2, east: 29.8, south: 43.6, north: 48.3 };       // area the price service answers for
const f = {
  kind: mem.get('fuel', 'petrol'), premium: mem.get('premium', false), sort: 'price', brands: new Set(),
  saved: new Map(mem.get('saved', []).filter(Array.isArray)), onlySaved: false, open: null, best: null, load: {}, along: null,
};
const fuelId = () => FUELS.find(x => x[1] === f.kind && x[2] === (f.premium && f.kind !== 'lpg'))[0];
const priceOf = s => s.prices[fuelId()]?.value;
const passes = s => (!f.brands.size || f.brands.has(s.brand)) && (!f.onlySaved || f.saved.has(s.id));
const near = () => map.getZoom() >= FUEL_ZOOM;
const active = () => state.mode === 'fuel';

/* ---------- loading ---------- */
let ticket = 0;
async function update(again) {
  const mine = ++ticket, fuel = fuelId(), stale = () => mine !== ticket || !active();
  const merge = d => { store.mergePrices(d, fuel); later(); };
  f.load = {}; refresh();
  try {
    if (f.onlySaved) await store.loadPath([...f.saved.values()]);
    else if (f.along) { await store.loadPath(f.along.coords); if (stale()) return; f.along.stations = matchRoute(f.along); }
    else if (near()) await store.loadArea(viewBounds(0.15));
    else await store.loadIndex();
  } catch (e) { console.error(e); if (!stale()) { f.load = { broken: true }; refresh(); } return; }
  if (stale()) return;
  f.load = { loading: near() || !!f.along }; refresh();
  let failed = 0, partial = false;
  if (f.along) failed = await loadPoints(f.along.samples.filter(p => inside(COVER, ...p)), fuel, merge);
  else if (f.onlySaved) failed = await loadPoints([...f.saved.values()].filter(p => inside(COVER, ...p)).slice(0, 12), fuel, merge);
  else if (near()) ({ failed, partial } = await loadView(viewBounds(), fuel, (w, s, e, n) => inside(COVER, (w + e) / 2, (s + n) / 2) && store.hasStation(w, s, e, n), merge));
  if (stale()) return;
  f.load = { failed, partial }; refresh();
  if (again && failed) toast(t.failed);
}
let laterId;
const later = () => { clearTimeout(laterId); laterId = setTimeout(refresh, 80); };

/** Stations within 700 m of the route, with their distance from the start. */
function matchRoute({ coords: c, cum }) {
  const reach = 700, cell = 0.02, index = new Map(), kx = 111320 * Math.cos(c[c.length >> 1][1] * Math.PI / 180), ky = 111320;
  for (let i = 1; i < c.length; i++) {
    const [x0, x1] = [c[i - 1][0], c[i][0]].sort((p, q) => p - q), [y0, y1] = [c[i - 1][1], c[i][1]].sort((p, q) => p - q);
    for (let a = Math.floor(x0 / cell) - 1; a <= Math.floor(x1 / cell) + 1; a++) for (let b = Math.floor(y0 / cell) - 1; b <= Math.floor(y1 / cell) + 1; b++) {
      const k = `${a}:${b}`; index.has(k) ? index.get(k).push(i) : index.set(k, [i]);
    }
  }
  return store.all.filter(s => {
    let best = reach;
    for (const i of index.get(`${Math.floor(s.lon / cell)}:${Math.floor(s.lat / cell)}`) || []) {
      const ax = (c[i - 1][0] - s.lon) * kx, ay = (c[i - 1][1] - s.lat) * ky, dx = (c[i][0] - c[i - 1][0]) * kx, dy = (c[i][1] - c[i - 1][1]) * ky;
      const len = dx * dx + dy * dy, u = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0, d = Math.hypot(ax + u * dx, ay + u * dy);
      if (d < best) { best = d; s.along = cum[i - 1] + u * Math.sqrt(len); }
    }
    return best < reach;
  });
}
function followRoute() {
  const r = current();
  if (!r) { f.along = null; return; }
  if (f.along?.coords === r.coords) return;
  const cum = measure(r.coords), total = cum.at(-1), n = Math.min(12, Math.max(2, Math.ceil(total / 9000))), samples = [];
  for (let k = 0, i = 0; k < n; k++) { while (i < r.coords.length - 1 && cum[i] < total * (k + 0.5) / n) i++; samples.push(r.coords[i]); }
  f.along = { coords: r.coords, cum, samples, stations: [] };
}

/* ---------- drawing ---------- */
let shown = [];
const icons = (s, state) => { const p = priceOf(s); return signId(s.brand, p ? money(p) : '', state); };
function refresh() {
  if (!active()) return;
  let around = [], drawn = [];
  if (f.along) around = drawn = f.along.stations;
  else if (f.onlySaved) around = drawn = store.all.filter(s => f.saved.has(s.id));
  else if (near()) {
    const b = viewBounds(), wide = viewBounds(0.4);
    drawn = store.all.filter(s => inside(wide, s.lon, s.lat)); around = drawn.filter(s => inside(b, s.lon, s.lat));
  }
  shown = around.filter(passes);
  const priced = shown.map(priceOf).filter(Boolean);
  f.best = priced.length > 1 ? Math.min(...priced) : null;
  const isBest = p => p && f.best !== null && p < f.best + 0.005;
  setSource('stations', collection(drawn.filter(passes).map(s => { const p = priceOf(s); return point(s.lon, s.lat, { id: s.id, color: BRANDS[s.brand]?.color || '#7b8782', sort: p || (s.brand ? 100 : 200), icon: icons(s, isBest(p) ? 'best' : '') }); })));
  if (f.open) setSource('selected', point(f.open.lon, f.open.lat, { icon: icons(f.open, '') }));
  renderControls(around); renderList(isBest);
}

function logoHtml(slug) {
  const url = logoUrl(slug), b = BRANDS[slug];
  return url ? `<img class="lg" src="${url}" alt="${esc(b.label)}">` : b ? `<span class="plate" style="background:${b.color}">${esc(b.label.split(' ')[0])}</span>` : icon('pump');
}
const title = s => s.gov?.name && s.brand ? `${BRANDS[s.brand].label} ${nice(s.gov.name)}`.trim() : s.name || BRANDS[s.brand]?.label || t.unknown;
/** "MPP FERENTARI" -> "Ferentari": official names carry the brand and internal codes. */
function nice(n) {
  let v = n.replace(/\b(MPP|RO|OMV|PETROM|ROMPETROL|LUKOIL|SOCAR|MOL|GAZPROM)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  if (v === v.toUpperCase()) v = v.toLowerCase().replace(/(^|[\s\-.(])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
  return v;
}

function renderControls(around) {
  document.documentElement.style.setProperty('--fuel', `var(--${f.kind})`);
  document.querySelectorAll('#fuels button').forEach(b => { b.textContent = t[b.dataset.fuel]; b.setAttribute('aria-pressed', b.dataset.fuel === f.kind); });
  $('#premium').classList.toggle('off', f.kind === 'lpg'); $('#premium input').checked = f.premium; $('#premium input').disabled = f.kind === 'lpg'; $('#premium span').textContent = t.premium;
  $('#sort').innerHTML = icon('sort') + (f.sort === 'price' ? t.cheapest : f.along ? t.along : t.nearest);
  $('#brands').setAttribute('aria-label', t.brands);
  $('#fuel-back').hidden = !f.along; $('#fuel-back').innerHTML = `${icon('back')}${t.backToRoute}`;
  const n = new Map(); for (const s of around) if (s.brand) n.set(s.brand, (n.get(s.brand) || 0) + 1);
  for (const b of f.brands) if (!n.has(b)) n.set(b, 0);
  const html = `<button class="chip star" data-brand="*" aria-pressed="${f.onlySaved}" aria-label="${t.saved}" title="${t.saved}">${icon('star')}</button>`
    + [...n].sort((a, b) => b[1] - a[1]).slice(0, 16).map(([b]) => `<button class="chip" data-brand="${b}" aria-pressed="${f.brands.has(b)}" title="${esc(BRANDS[b].label)}">${logoHtml(b)}</button>`).join('');
  if ($('#brands').dataset.html !== html) { $('#brands').innerHTML = html; $('#brands').dataset.html = html; }
}

function renderList(isBest) {
  const [ox, oy] = origin(), far = !near() && !f.along && !f.onlySaved, l = f.load;
  $('#bar').hidden = far;
  $('#count').innerHTML = `${t.stations(shown.length)} <span>${f.along ? t.onRoute : f.onlySaved ? '' : t.inView}</span>`;
  const rows = shown.map(s => ({ s, p: priceOf(s), d: f.along ? s.along : metres(ox, oy, s.lon, s.lat) }));
  rows.sort(f.sort === 'price' ? (a, b) => (a.p ?? 99) - (b.p ?? 99) || a.d - b.d : (a, b) => a.d - b.d);
  $('#list').innerHTML = far ? `<li class="hint">${t.fuelZoom}<button class="btn" data-a="zoom">${t.zoomHere}</button></li>` : rows.slice(0, 80).map(({ s, p, d }) => `<li><button class="row${isBest(p) ? ' best' : ''}" data-id="${esc(s.id)}"><span class="tile">${logoHtml(s.brand)}</span>
    <span><b>${esc(title(s))}</b><small>${dist(d)}${s.gov?.addr ? ' · ' + esc(s.gov.addr) : ''}</small></span>${p ? `<span class="price">${money(p)}</span>` : `<span class="price none">${l.loading ? '' : t.noPrice}</span>`}</button></li>`).join('')
    || `<li class="hint">${l.broken ? t.loadFail : f.onlySaved && !f.saved.size ? t.emptySaved : t.empty}</li>`;
  let text = '';
  if (far) text = '';
  else if (l.loading) text = t.loadingPrices;
  else if (l.failed && !shown.some(priceOf)) text = `${t.failed}<button data-a="retry">${t.retry}</button>`;
  else if (f.along) text = t.routeNote;
  else if (shown.length && !shown.some(priceOf)) text = t.noPrices;
  else if (l.partial) text = t.partial;
  if ($('#status').innerHTML !== text) $('#status').innerHTML = text;
}

/* ---------- station card ---------- */
const reports = s => PRICED.has(s.brand) && inside(COVER, s.lon, s.lat);
function openStation(s, fly = true) {
  f.open = s; setHash('s', s.id);
  if (fly) flyTo([s.lon, s.lat], Math.max(map.getZoom(), 14));
  setSource('selected', point(s.lon, s.lat, { icon: icons(s, '') }));
  const me = {
    replace: true,
    render() {
      const g = s.gov, saved = f.saved.has(s.id), hours = s.hours === '24/7' ? t.nonstop : s.hours, dest = `${s.lat},${s.lon}`;
      return `<div class="d-head"><span class="tile">${logoHtml(s.brand)}</span><div><h1>${esc(title(s))}</h1>${g?.addr ? `<p>${esc(g.addr)}</p>` : ''}</div></div>
      ${g || reports(s) ? `<dl class="totem">${FUELS.map(([id, k, prem]) => { const p = s.prices[id]; return `<div class="f-${k}"><dt>${t[k]}${prem ? ' ' + t.premium.toLowerCase() : ''}${p ? `<small>${esc(p.name)}</small>` : ''}</dt>${p ? `<dd>${money(p.value)}</dd>` : `<dd class="none">${t.notSold}</dd>`}</div>`; }).join('')}</dl>
      ${g?.updated ? `<p class="d-when">${t.updated} ${t.ago(Math.round((new Date().setHours(0, 0, 0, 0) - new Date(g.updated).setHours(0, 0, 0, 0)) / 864e5))}. ${t.perLitre}</p>` : ''}` : `<p class="d-when">${t.notReported}</p>`}
      <div class="acts"><button class="act main" data-a="go">${icon('route')}${t.goHere}</button><button class="act${saved ? ' on' : ''}" data-a="save" aria-pressed="${saved}">${icon('star')}${saved ? t.savedOne : t.save}</button>
      <a class="act" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${dest}">Google Maps</a><a class="act" target="_blank" rel="noopener" href="https://waze.com/ul?ll=${dest}&navigate=yes">Waze</a>
      <button class="act" data-a="share">${icon('link')}${t.share}</button></div>
      <div class="facts">${hours ? `<h2>${t.hours}</h2><p>${esc(hours)}</p>` : ''}${g?.services?.length ? `<h2>${t.services}</h2><p>${esc(g.services.join(', '))}</p>` : ''}</div>`;
    },
    click(e, b) {
      const a = b.dataset.a;
      if (a === 'go') directTo({ name: title(s), at: [s.lon, s.lat] });
      if (a === 'share') copyLink();
      if (a === 'save') { f.saved.has(s.id) ? f.saved.delete(s.id) : f.saved.set(s.id, [s.lon, s.lat]); mem.set('saved', [...f.saved]); drawCard(); later(); }
    },
    closed() { f.open = null; setHash('s'); setSource('selected', EMPTY); },
  };
  openCard(me);
  if (s.gov || reports(s)) for (const [id] of FUELS) loadStation(s, [id], d => { store.mergePrices(d, id); if (cardOpen() === me) drawCard(); later(); });
}
/** Open a station from a shared link; the map is already centred on it. */
export async function openLinked(id) {
  try { await store.loadArea(viewBounds(0.5)); } catch { return; }
  if (store.byId.has(id)) openStation(store.byId.get(id), false);
}

/* ---------- controls ---------- */
$('#fuels').addEventListener('click', e => { const k = e.target.dataset.fuel; if (!k) return; f.kind = k; mem.set('fuel', k); update(); });
$('#premium input').addEventListener('change', e => { f.premium = e.target.checked; mem.set('premium', f.premium); update(); });
$('#sort').addEventListener('click', () => { f.sort = f.sort === 'price' ? 'dist' : 'price'; refresh(); });
$('#brands').addEventListener('click', e => {
  const b = e.target.closest('[data-brand]')?.dataset.brand; if (!b) return;
  if (b === '*') { f.onlySaved = !f.onlySaved; update(); } else { f.brands.has(b) ? f.brands.delete(b) : f.brands.add(b); refresh(); }
});
$('#v-fuel').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.id) openStation(store.byId.get(b.dataset.id));
  if (b.dataset.a === 'retry') update(true);
  if (b.dataset.a === 'zoom') flyTo(centre(), FUEL_ZOOM + 0.6);
});

export const fuel = {
  enter() { followRoute(); update(); },
  leave() { ticket++; f.along = null; setSource('stations', EMPTY); },
  move() { refresh(); if (!f.along && !f.onlySaved) update(); },
  idle() {
    if (map.getZoom() < 13 || !store.meta.bbox || f.along) return;
    if (store.addFromTiles(map.querySourceFeatures('omt', { sourceLayer: 'poi', filter: ['==', ['get', 'subclass'], 'fuel'] }))) later();
  },
  render: refresh, layers: ['st-sign', 'st-dot'],
  pick(x) { const s = store.byId.get(x.properties.id); if (s) openStation(s, false); },
  note: () => store.meta.updated ? t.fuelNote(new Date(store.meta.updated).toLocaleDateString(state.lang === 'ro' ? 'ro-RO' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' })) : '',
};
