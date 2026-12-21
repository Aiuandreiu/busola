// Petrol station store: OpenStreetMap snapshot (loaded by area) + stations found in map tiles elsewhere in the world + official prices.
import { matchBrand, isGeneric } from './brands.js';

export const all = [];
export const byId = new Map();
export let meta = {};
const byGov = new Map(), grid = new Map(), G = 0.02;
const gkey = (lon, lat) => `${Math.floor(lon / G)}:${Math.floor(lat / G)}`;

function add(s) {
  s.prices = {};
  all.push(s); byId.set(s.id, s);
  const k = gkey(s.lon, s.lat);
  grid.has(k) ? grid.get(k).push(s) : grid.set(k, [s]);
  return s;
}

export function metres(aLon, aLat, bLon, bLat) {
  const x = (bLon - aLon) * Math.cos((aLat + bLat) * Math.PI / 360), y = bLat - aLat;
  return Math.hypot(x, y) * 111320;
}

function near(lon, lat, max, test) {
  let best = null, bd = max;
  const i = Math.floor(lon / G), j = Math.floor(lat / G);
  for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) for (const s of grid.get(`${a}:${b}`) || []) {
    const d = metres(lon, lat, s.lon, s.lat);
    if (d < bd && test(s)) { best = s; bd = d; }
  }
  return best;
}

/* The Romania region is split into half-degree files; only the ones asked for are downloaded, once each. */
const files = new Map();
export async function loadIndex() {
  if (meta.cells) return;
  const r = await fetch('data/fuel/index.json');
  if (!r.ok) throw new Error(`fuel index: HTTP ${r.status}`);
  meta = await r.json();
}
function loadFile(key) {
  if (!meta.cells[key]) return null;
  if (!files.has(key)) files.set(key, fetch(`data/fuel/${key}.json`).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
    .then(list => { for (const [id, lon, lat, brand, name, hours] of list) if (!byId.has(id)) add({ id, lon, lat, brand, name, hours }); })
    .catch(e => { files.delete(key); throw e; }));
  return files.get(key);
}
export async function loadArea({ west, south, east, north }) {
  await loadIndex();
  const c = meta.cell, jobs = [];
  for (let i = Math.floor(west / c); i <= Math.floor(east / c); i++) for (let j = Math.floor(south / c); j <= Math.floor(north / c); j++) jobs.push(loadFile(`${i}_${j}`));
  await Promise.all(jobs);
}
export async function loadPath(coords) {
  await loadIndex();
  await Promise.all([...new Set(coords.map(([x, y]) => `${Math.floor(x / meta.cell)}_${Math.floor(y / meta.cell)}`))].map(loadFile));
}

export function hasStation(w, s, e, n) {
  for (let i = Math.floor(w / G); i <= Math.floor(e / G); i++) for (let j = Math.floor(s / G); j <= Math.floor(n / G); j++) {
    if (grid.get(`${i}:${j}`)?.some(p => p.lon >= w && p.lon <= e && p.lat >= s && p.lat <= n)) return true;
  }
  return false;
}

/** Fuel POIs read from the vector tiles, for everywhere the snapshot does not reach. */
export function addFromTiles(features) {
  const [W, S, E, N] = meta.bbox || [0, 0, 0, 0];
  let added = 0;
  for (const f of features) {
    if (f.geometry.type !== 'Point') continue;
    const [lon, lat] = f.geometry.coordinates;
    if (lon > W && lon < E && lat > S && lat < N) continue;
    const id = `t${lon.toFixed(4)}_${lat.toFixed(4)}`;
    if (byId.has(id) || near(lon, lat, 25, () => true)) continue;
    const name = f.properties.name || '';
    add({ id, lon, lat, brand: matchBrand(name, f.properties['name:latin'], f.properties['name:en']), name: isGeneric(name) ? '' : name, hours: '' });
    added++;
  }
  return added;
}

/** Merge one API answer. Official stations are matched to the OSM pump of the same brand close by. */
export function mergePrices(d, fuel) {
  const services = new Map();
  for (const s of Array.isArray(d.services) ? d.services : []) {
    if (!services.has(s.stationid)) services.set(s.stationid, new Set());
    services.get(s.stationid).add(s.name);
  }
  for (const g of d.Stations || []) {
    const { Lat: lat, Lon: lon } = g.addr?.location || {};
    if (!lat || !lon) continue;
    const brand = matchBrand(g.network?.id, g.network?.name);
    const gid = `${brand}:${g.id}`;
    let st = byGov.get(gid);
    if (!st) {
      const free = s => !s.gov;
      st = near(lon, lat, 300, s => free(s) && s.brand === brand) || near(lon, lat, 60, s => free(s) && !s.brand)
        || near(lon, lat, 40, free)                    // same forecourt, OSM still has the previous brand
        || add({ id: `g${brand}-${g.id}`, lon, lat, brand, name: '', hours: '' });
      st.brand = brand; byGov.set(gid, st);
    }
    st.gov = { id: g.id, name: g.name, addr: g.addr.addrstring || '', updated: parseDate(g.updatedate), services: [...(services.get(g.id) || st.gov?.services || [])] };
    delete st.prices[fuel];
  }
  for (const p of d.Products || []) {
    const st = byGov.get(`${matchBrand(p.network?.id, p.network?.name)}:${p.stationid}`);
    if (!st || !(p.price > 0)) continue;
    const old = st.prices[fuel];
    if (!old || p.price < old.value) st.prices[fuel] = { value: p.price, name: p.name };
  }
}

function parseDate(s) {
  const m = /(\d+)\/(\d+)\/(\d+)\s+(\d+):(\d+)/.exec(s || '');
  return m ? new Date(+m[3], m[2] - 1, +m[1], +m[4], +m[5]) : null;
}
