// Client for Monitorul Prețurilor (Consiliul Concurenței), the Romanian Competition Council's price service.
// The service answers one fuel, up to 5 km around one point, 50 stations at most. We stay inside that: only
// the area on screen is requested, on a fixed grid so answers can be reused, a few requests per view.

const API = 'https://monitorulpreturilor.info/pmonsvc/Gas/GetGasItemsByLatLon';
const TTL = 30 * 60e3, MAX_PER_VIEW = 6, PARALLEL = 3, LIMIT = 50;
const BIG = 6.8, KM_LAT = 111.32, KM_LON = 111.32 * Math.cos(46 * Math.PI / 180);

const done = new Map();       // request key -> { t, full }
const pending = new Map();    // request key -> promise

async function request(key, lon, lat, metres, fuel, onData) {
  const hit = done.get(key);
  if (hit && Date.now() - hit.t < TTL) return;
  if (pending.has(key)) return pending.get(key);
  const job = (async () => {
    const q = new URLSearchParams({ lon: lon.toFixed(5), lat: lat.toFixed(5), buffer: metres, CSVGasCatalogProductIds: fuel, OrderBy: 'dist' });
    const r = await fetch(`${API}?${q}`, { headers: { Accept: 'application/json' }, credentials: 'omit', signal: AbortSignal.timeout(15e3) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = await r.json();
    done.set(key, { t: Date.now(), full: (d.Stations || []).length < LIMIT });
    onData(d, fuel);
  })().finally(() => pending.delete(key));
  pending.set(key, job);
  return job;
}

async function pool(jobs) {
  let failed = 0;
  const next = async () => { for (let j; (j = jobs.shift());) await j().catch(() => failed++); };
  await Promise.all(Array.from({ length: PARALLEL }, next));
  return failed;
}

/** Load prices for the visible bounds. `hasStation(w,s,e,n)` lets us skip empty countryside. */
export async function loadView({ west, south, east, north, zoom }, fuel, hasStation, onData) {
  const level = zoom >= 13 ? 2 : 1;
  const dLat = BIG / level / KM_LAT, dLon = BIG / level / KM_LON;
  const cy = (south + north) / 2, cx = (west + east) / 2, cells = [];
  for (let i = Math.floor(south / dLat); i * dLat < north; i++) {
    for (let j = Math.floor(west / dLon); j * dLon < east; j++) {
      const w = j * dLon, s = i * dLat;
      if (!hasStation(w, s, w + dLon, s + dLat)) continue;
      const parent = level === 2 && done.get(`1:${i >> 1}:${j >> 1}:${fuel}`);
      if (parent?.full && Date.now() - parent.t < TTL) continue;
      const lat = s + dLat / 2, lon = w + dLon / 2;
      cells.push({ key: `${level}:${i}:${j}:${fuel}`, lat, lon, d: ((lat - cy) * KM_LAT) ** 2 + ((lon - cx) * KM_LON) ** 2 });
    }
  }
  cells.sort((a, b) => a.d - b.d);
  const metres = level === 2 ? 2550 : 5000;
  const failed = await pool(cells.slice(0, MAX_PER_VIEW).map(c => () => request(c.key, c.lon, c.lat, metres, fuel, onData)));
  return { failed, partial: cells.length > MAX_PER_VIEW };
}

/** Load prices around a handful of points (used along a route). */
export const loadPoints = (points, fuel, onData) =>
  pool(points.map(([lon, lat]) => () => request(`p:${lon.toFixed(3)}:${lat.toFixed(3)}:${fuel}`, lon, lat, 5000, fuel, onData)));

/** Load every fuel for one station. */
export const loadStation = (st, fuels, onData) =>
  pool(fuels.map(f => () => request(`s:${st.id}:${f}`, st.lon, st.lat, 400, f, onData)));
