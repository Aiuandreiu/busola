// General places: points of interest from the map tiles, and cards for any searched or pressed point.
import { $, esc, icon, map, state, t, dist, metres, origin, viewBounds, inside, setSource, point, openCard, drawCard, flyTo, copyLink, whenReady } from './core.js';
import { CATS, catOf, catExpr } from './categories.js';
import { directTo } from './directions.js';

const ZOOM = 14;
let cat = null, found = [];
const badge = k => `<span class="dot" style="background:${CATS[k]?.color || '#5d6b75'}"><svg viewBox="0 0 24 24"><path d="${CATS[k]?.glyph || 'M12 7v5l3 2'}"/></svg></span>`;

function applyFilter() {
  state.poiFilter = cat ? ['==', catExpr, cat] : null;
  whenReady(() => map.setFilter('poi', state.poiFilter || ['!=', catExpr, '']));
}

function collect() {
  const b = viewBounds(), [ox, oy] = origin(), seen = new Set();
  found = map.getZoom() < ZOOM || !map.getLayer('poi') ? [] : map.querySourceFeatures('omt', { sourceLayer: 'poi' }).flatMap(f => {
    const p = f.properties, k = catOf(p), [lon, lat] = f.geometry.coordinates, name = p[`name:${state.lang}`] || p.name;
    if (!k || !name || (cat && k !== cat) || !inside(b, lon, lat)) return [];
    const id = `${name}|${lon.toFixed(3)}|${lat.toFixed(3)}`; if (seen.has(id)) return []; seen.add(id);
    return [{ name, cat: k, at: [lon, lat], d: metres(ox, oy, lon, lat), rank: p.rank || 99 }];
  }).sort((a, b) => a.d - b.d).slice(0, 60);
}

function render() {
  const zoomed = map.getZoom() >= ZOOM;
  const html = `<div class="cats">${Object.keys(CATS).map(k => `<button data-cat="${k}" aria-pressed="${k === cat}">${badge(k)}<span>${t.cats[k]}</span></button>`).join('')}</div>
    <h2 class="sub">${t.nearby}</h2>
    ${!zoomed ? `<div class="hint">${t.placesZoom}<button class="btn" data-zoom="${ZOOM + 0.5}">${t.zoomHere}</button></div>` : found.length ? `<ol class="rows">${found.map((f, i) => `<li><button class="line" data-i="${i}">${badge(f.cat)}<span><b>${esc(f.name)}</b><small>${t.cats[f.cat]} · ${dist(f.d)}</small></span></button></li>`).join('')}</ol>` : `<div class="hint">${t.placesNone}</div>`}`;
  const el = $('#v-places'); if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
}
$('#v-places').addEventListener('click', e => {
  const c = e.target.closest('[data-cat]')?.dataset.cat, i = e.target.closest('[data-i]')?.dataset.i;
  if (c) { cat = cat === c ? null : c; applyFilter(); collect(); render(); }
  if (i) openPlace(found[i]);
});

/** p: { name, sub?, cat?, at } */
export function openPlace(p, fly = true) {
  setSource('selected', point(...p.at, { icon: 'pin|' }));
  if (fly) flyTo(p.at, Math.max(map.getZoom(), 15));
  const me = {
    render: () => `<div class="d-head">${p.cat ? badge(p.cat) : ''}<div><h1>${esc(p.name)}</h1>${p.cat ? `<p>${t.cats[p.cat]}</p>` : ''}${p.sub ? `<p>${esc(p.sub)}</p>` : ''}</div></div>
      <div class="acts"><button class="act main" data-a="to">${icon('route')}${t.goHere}</button><button class="act" data-a="from">${t.fromHere}</button>
      <button class="act" data-a="share">${icon('link')}${t.share}</button></div>
      <div class="facts"><p>${p.at[1].toFixed(5)}, ${p.at[0].toFixed(5)}</p></div>`,
    click: (e, b) => { const a = b.dataset.a; if (a === 'share') copyLink(); else if (a) directTo(p, a); },
    closed: () => setSource('selected', { type: 'FeatureCollection', features: [] }),
    replace: true,
  };
  openCard(me);
  if (!p.sub) address(p.at).then(a => { if (a) { p.sub = a.sub || a.name; if (p.unnamed && a.name) { p.name = a.name; p.sub = a.sub; } drawCard(); } }).catch(() => {});
}
async function address([lon, lat]) {
  const q = new URLSearchParams({ lon: lon.toFixed(5), lat: lat.toFixed(5), lang: state.lang === 'ro' ? 'default' : 'en' });
  const r = await fetch(`https://photon.komoot.io/reverse?${q}`, { signal: AbortSignal.timeout(8000) });
  const a = (await r.json()).features[0]?.properties; if (!a) return null;
  const street = [a.street, a.housenumber].filter(Boolean).join(' ');
  return { name: street || a.name || '', sub: [...new Set([street, a.district, a.city, a.country])].filter(Boolean).join(', ') };
}
export const dropPin = at => openPlace({ name: t.dropped, unnamed: true, at }, false);

export const places = {
  enter() { applyFilter(); collect(); render(); }, leave() {}, move() { collect(); render(); }, idle() { collect(); render(); }, render,
  layers: ['poi'],
  pick(f) { const p = f.properties; openPlace({ name: p[`name:${state.lang}`] || p.name || t.cats[catOf(p)], cat: catOf(p), at: f.geometry.coordinates }, false); },
};
