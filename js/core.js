// Shared pieces: the map, app state, the detail card, small helpers. Feature modules build on these.
import * as maplibregl from '../vendor/maplibre/maplibre-gl.mjs';
import { buildStyle } from './style.js';
import { install } from './signs.js';
import { strings } from './i18n.js';

export const $ = s => document.querySelector(s);
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const icon = n => `<svg class="i"><use href="#i-${n}"/></svg>`;
export const mem = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem('busola.' + k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem('busola.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};
export const EMPTY = { type: 'FeatureCollection', features: [] };
export const collection = features => ({ type: 'FeatureCollection', features });
export const point = (lon, lat, properties = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties });
export const lineOf = (coordinates, properties = {}) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates }, properties });
export const mobile = matchMedia('(max-width: 760px)');

export const state = {
  lang: mem.get('lang', navigator.language?.startsWith('ro') ? 'ro' : 'en'),
  theme: mem.get('theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
  mode: 'places', me: null, threeD: false, poiFilter: null,
};
export let t = strings(state.lang);
export function setLang(l) { state.lang = l; t = strings(l); mem.set('lang', l); }

/* ---------- map ---------- */
const sources = Object.fromEntries(['stations', 'route', 'alts', 'selected', 'me', 'lines', 'openline', 'stops', 'vehicles', 'trip'].map(k => [k, EMPTY]));
let raised = false, detailed = false;
const styleNow = () => buildStyle({ ...state, threeD: raised, detail: detailed, sources });
export const map = new maplibregl.Map({
  container: 'map', style: styleNow(), hash: 'map', bounds: [[20.2, 43.6], [29.8, 48.3]], fitBoundsOptions: { padding: padding(20) },
  attributionControl: false, canvasContextAttributes: { antialias: true }, maxPitch: 70,
});
map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
install(map);
let ready = false;
map.once('load', () => { ready = true; for (const id in sources) map.getSource(id)?.setData(sources[id]); });
export function setSource(id, data) { sources[id] = data; if (ready || map.getSource(id)) map.getSource(id)?.setData(data); }
export const restyle = () => map.setStyle(styleNow());
/** Raised buildings instead of flat ones; `detail` adds the colours of the 3D navigation scene. */
export function raise(on, detail = false) { raised = on; if (detail !== detailed) { detailed = detail; return restyle(); } for (const [id, show] of [['building-3d', on], ['building', !on]]) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', show ? 'visible' : 'none'); }
/** Run once the style can be edited. */
export const whenReady = f => ready ? f() : map.once('load', f);

export function padding(p = 0) {
  return mobile.matches ? { top: ($('#search')?.offsetHeight || 50) + 20 + p, left: p, right: 50 + p, bottom: Math.min($('#panel')?.offsetHeight || 0, innerHeight * 0.5) + p } : { top: p, bottom: p, right: 60 + p, left: 384 + p };
}
/** Centres on the visible part of the map. Uses an offset, because easeTo padding would stay on the map and add up. */
export function flyTo(center, zoom) {
  const p = padding();
  map.easeTo({ center, zoom, offset: [(p.left - p.right) / 2, (p.top - p.bottom) / 2], duration: 700 });
}
export function fit(coords, extra = 30, maxZoom = 16) {
  const xs = coords.map(p => p[0]), ys = coords.map(p => p[1]);
  map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: padding(extra), maxZoom });
}
/** Bounds of the part of the map not hidden behind the panel. */
export function viewBounds(grow = 0) {
  const w = innerWidth, h = innerHeight;
  const box = mobile.matches ? [0, 60, w, Math.max(160, h - $('#panel').offsetHeight)] : [390, 0, w, h];
  const pts = [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]]].map(p => map.unproject(p));
  const lon = pts.map(p => p.lng), lat = pts.map(p => p.lat);
  const b = { west: Math.min(...lon), east: Math.max(...lon), south: Math.min(...lat), north: Math.max(...lat), zoom: map.getZoom() };
  const gx = (b.east - b.west) * grow, gy = (b.north - b.south) * grow;
  return { ...b, west: b.west - gx, east: b.east + gx, south: b.south - gy, north: b.north + gy };
}
export const inside = (b, lon, lat) => lon > b.west && lon < b.east && lat > b.south && lat < b.north;
export function centre() { const b = viewBounds(); return [(b.west + b.east) / 2, (b.south + b.north) / 2]; }
export const origin = () => state.me || centre();

export function metres(aLon, aLat, bLon, bLat) {
  return Math.hypot((bLon - aLon) * Math.cos((aLat + bLat) * Math.PI / 360), bLat - aLat) * 111320;
}
const num = (v, d) => v.toFixed(d).replace('.', state.lang === 'ro' ? ',' : '.');
export const money = v => num(v, 2);
export const dist = m => m < 950 ? `${Math.round(m / 10) * 10} m` : `${num(m / 1000, m < 9950 ? 1 : 0)} km`;
export const duration = s => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };

export const locate = () => new Promise((ok, no) => navigator.geolocation
  ? navigator.geolocation.getCurrentPosition(p => { state.me = [p.coords.longitude, p.coords.latitude]; setSource('me', point(...state.me)); ok(state.me); }, no, { enableHighAccuracy: true, timeout: 12e3, maximumAge: 60e3 })
  : no());

let toastId;
export function toast(m) { $('#toast').textContent = m; $('#toast').classList.add('on'); clearTimeout(toastId); toastId = setTimeout(() => $('#toast').classList.remove('on'), 3200); }
export async function copyLink() { try { await navigator.clipboard.writeText(location.href); toast(t.copied); } catch { toast(location.href); } }

export function setHash(key, value) {
  const parts = location.hash.slice(1).split('&').filter(p => p && !p.startsWith(key + '='));
  if (value) parts.push(`${key}=${encodeURIComponent(value)}`);
  history.replaceState(null, '', '#' + parts.join('&'));
}
export const getHash = key => new URLSearchParams(location.hash.slice(1)).get(key);

/* ---------- phone sheet ---------- */
const snaps = () => [150, innerHeight * 0.46, innerHeight - 76];
let snap = 1;
export function sheet(i) { snap = i; document.documentElement.style.setProperty('--sheet', `${snaps()[i]}px`); }
export function setupSheet(onDone) {
  const grip = $('#grip'), panel = $('#panel');
  grip.addEventListener('pointerdown', e => {
    const y0 = e.clientY, h0 = panel.offsetHeight; let moved = 0;
    grip.setPointerCapture(e.pointerId); panel.classList.add('drag');
    const move = m => { moved = y0 - m.clientY; document.documentElement.style.setProperty('--sheet', `${Math.max(110, Math.min(innerHeight - 76, h0 + moved))}px`); };
    const up = () => {
      grip.removeEventListener('pointermove', move); panel.classList.remove('drag');
      if (Math.abs(moved) > 6) { const h = h0 + moved; sheet(snaps().map((s, i) => [Math.abs(s - h), i]).sort((a, b) => a[0] - b[0])[0][1]); onDone(); }
    };
    grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', up, { once: true }); grip.addEventListener('pointercancel', up, { once: true });
    grip.onclick = () => { if (Math.abs(moved) <= 6) sheet((snap + 1) % 3); };
  });
}

/* ---------- detail card: covers the panel until "Back" ---------- */
let card = null;
/** opts: { render() -> html, click(event, id), closed() }. A card opened from another card returns to it. */
export function openCard(opts) {
  opts.under = opts.replace ? card?.under : card; card = opts; drawCard(true);
  if (mobile.matches && snap === 0) sheet(1);
}
export function drawCard(top) {
  if (!card) return;
  const el = $('#card'), y = el.scrollTop;
  el.innerHTML = `<div class="d-top"><button id="card-back">${icon('back')}${t.back}</button></div>${card.render()}`;
  el.hidden = false; $('#views').hidden = true; el.scrollTop = top ? 0 : y;
}
export function closeCard(all) {
  if (!card) return false;
  const old = card; card = all ? null : old.under; old.closed?.();
  if (all) for (let c = old.under; c; c = c.under) c.closed?.();
  if (card) { drawCard(true); card.reopened?.(); } else { $('#card').hidden = true; $('#views').hidden = false; }
  return true;
}
export const cardOpen = () => card;
$('#card').addEventListener('click', e => {
  const b = e.target.closest('button, a'); if (!b) return;
  if (b.id === 'card-back') { closeCard(); document.dispatchEvent(new Event('cardclosed')); } else card?.click?.(e, b);
});
