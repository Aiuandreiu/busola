// Entry point: switches between features and wires the map, search box and buttons to them.
import { $, map, mem, state, t, setLang, locate, flyTo, toast, setupSheet, closeCard, cardOpen, drawCard, restyle, raise, setHash, getHash, whenReady } from './core.js';
import { places, dropPin } from './places.js';
import { directions, bindModes, stop as stopRoute, fillForm, current } from './directions.js';
import { transit, setKind } from './transit.js';
import { navigating } from './navigate.js';
import { fuel, openLinked } from './fuel.js';
import { bindSearch, hideResults } from './search.js';

const MODES = { places, transit, fuel, route: directions };

async function setMode(m) {
  const old = state.mode; closeCard(true); hideResults();
  MODES[old]?.leave();
  // The route form stays open for directions and for petrol stations along that route.
  const routing = m === 'route' || (m === 'fuel' && document.body.classList.contains('routing') && old === 'route' && current());
  if (!routing && document.body.classList.contains('routing')) stopRoute();
  document.body.classList.toggle('routing', routing); $('#field-main').hidden = routing; $('#route-form').hidden = !routing;
  state.mode = m; document.body.dataset.mode = m;
  for (const k in MODES) $(`#v-${k}`).hidden = k !== m;
  document.querySelectorAll('#tabs button').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === m));
  setHash('m', m === 'places' || m === 'route' ? '' : m);
  whenReady(() => map.setLayoutProperty('poi', 'visibility', state.mode === 'places' ? 'visible' : 'none'));
  await MODES[m].enter(); note();
}
bindModes(setMode); bindSearch(setMode);

function note() {
  const text = state.mode === 'fuel' ? fuel.note() : state.mode === 'transit' ? t.transitNote : '';
  $('#note').textContent = text; $('#note').hidden = !text;
}
function applyText() {
  document.documentElement.lang = state.lang; document.documentElement.dataset.theme = state.theme;
  document.querySelectorAll('[data-t]').forEach(e => { e.textContent = t[e.dataset.t]; });
  for (const [id, k] of [['q', 'search'], ['from', 'from'], ['to', 'to']]) { $('#' + id).placeholder = t[k]; $('#' + id).setAttribute('aria-label', t[k]); }
  for (const [id, k] of [['locate', 'locate'], ['zin', 'zin'], ['zout', 'zout'], ['tilt', 'tilt'], ['theme', 'theme'], ['lang', 'language'], ['route-close', 'close'], ['grip', 'sheet']]) { $('#' + id).setAttribute('aria-label', t[k]); $('#' + id).title = t[k]; }
  $('#lang').textContent = state.lang === 'ro' ? 'EN' : 'RO'; note();
}

$('#tabs').addEventListener('click', e => { const b = e.target.closest('[data-mode]'); if (b) setMode(b.dataset.mode); });
$('#route-open').addEventListener('click', () => { setMode('route'); fillForm(); $('#from').focus(); });
$('#route-close').addEventListener('click', () => setMode('places'));
$('#fuel-back').addEventListener('click', () => setMode('route'));
$('#zin').addEventListener('click', () => map.zoomIn());
$('#zout').addEventListener('click', () => map.zoomOut());
$('#locate').addEventListener('click', async () => { try { flyTo(await locate(), 15); } catch { toast(t.locateFail); } });
$('#tilt').addEventListener('click', () => {
  state.threeD = !state.threeD; $('#tilt').setAttribute('aria-pressed', state.threeD);
  raise(state.threeD);
  map.easeTo({ pitch: state.threeD ? 58 : 0, bearing: state.threeD ? map.getBearing() : 0 });
});
$('#theme').addEventListener('click', () => { state.theme = state.theme === 'dark' ? 'light' : 'dark'; mem.set('theme', state.theme); applyText(); restyle(); });
$('#lang').addEventListener('click', () => { setLang(state.lang === 'ro' ? 'en' : 'ro'); applyText(); restyle(); MODES[state.mode].render(); if (cardOpen()) drawCard(); });
document.addEventListener('cardclosed', () => { if (!cardOpen()) MODES[state.mode].move(); });

let moveId;
const moved = () => { if (navigating()) return; clearTimeout(moveId); moveId = setTimeout(() => MODES[state.mode].move(), 200); };
map.on('moveend', moved);
setupSheet(moved);
map.on('idle', () => MODES[state.mode].idle());
const hit = (p, r) => { const l = MODES[state.mode].layers.filter(x => map.getLayer(x)); return l.length ? map.queryRenderedFeatures([[p.x - r, p.y - r], [p.x + r, p.y + r]], { layers: l })[0] : null; };
map.on('click', e => {
  if (navigating()) return;
  hideResults(); const f = hit(e.point, 7);
  if (f) MODES[state.mode].pick(f); else if (cardOpen()) { closeCard(true); MODES[state.mode].move(); }
});
map.on('contextmenu', e => { if (state.mode === 'places' && !navigating()) dropPin(e.lngLat.toArray()); });
map.on('mousemove', e => { if (navigating()) return; map.getCanvas().style.cursor = hit(e.point, 0) ? 'pointer' : ''; });

/* start: fonts first, because the map signs are drawn with them */
applyText();
await Promise.all([document.fonts.load('700 17px "Barlow Condensed"'), document.fonts.load('700 17px "Barlow Condensed"', 'ș')]).catch(() => {});
const linked = getHash('s'); let first = linked ? 'fuel' : getHash('m');
if (first === 'metro') { first = 'transit'; setKind('metro'); }       // links from before the metro moved onto the map
await setMode(['transit', 'fuel'].includes(first) ? first : 'places');
if (linked) openLinked(linked);
