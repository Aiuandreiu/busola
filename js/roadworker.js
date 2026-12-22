// Background thread: fetches map tiles, works out the road detail around the driver and sends back finished triangles.
import { Z, UNIT, readVector, vectorWays, overpassQuery, overpassWays, detail, plant, lanePoints, inRows, laneQuestion, readLanes, applyLanes } from './roaddata.js';
import { LOOK, buildTile, hash } from './roadmesh.js';

const LAYERS = ['transportation', 'landcover', 'landuse', 'water', 'building'];
const HOSTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'], KEEP = 30 * 864e5, STORE = 'busola-roads-1';
const LANES = 'https://valhalla1.openstreetmap.de/trace_attributes', BATCH = 300;
const vectors = new Map(), extra = new Map(), lanes = new Map();      // "x_y" -> layers; "x_y" -> { ways, trees, cross }; "x_y" -> real lanes by point
let turns = [];      // junctions on the route, with the lanes the router reports
let template = null, look = LOOK.light;

const remember = (map, k, make, max) => { if (!map.has(k)) { map.set(k, make()); if (map.size > max) map.delete(map.keys().next().value); } return map.get(k); };
const vector = (x, y) => remember(vectors, `${x}_${y}`, async () => {
  template ??= fetch('https://tiles.openfreemap.org/planet').then(r => r.json()).then(d => d.tiles[0]);
  const url = await template.catch(e => { template = null; throw e; }), r = await fetch(url.replace('{z}', Z).replace('{x}', x).replace('{y}', y));
  return r.ok && r.status !== 204 ? readVector(await r.arrayBuffer(), LAYERS) : {};
}, 40).catch(() => { vectors.delete(`${x}_${y}`); return null; });

async function build(x, y) {
  const own = await vector(x, y); if (!own) return postMessage({ x, y, failed: true });
  const more = extra.get(`${x}_${y}`); let d;
  if (more) d = detail(x, y, more.ways, more.cross);
  else {
    const around = await Promise.all([[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]].map(async ([i, j]) => applyLanes(vectorWays(await vector(x + i, y + j) || {}, x + i, y + j), lanes.get(`${x + i}_${y + j}`), turns, y + j)));
    d = detail(x, y, applyLanes(vectorWays(own, x, y), lanes.get(`${x}_${y}`), turns, y), undefined, around.flat());
  }
  const u = d.size / UNIT; d.trees = plant(own, y, d.ways, (more?.trees || []).map(([a, b, k]) => [(a - x * UNIT) * u, (b - y * UNIT) * u, k]), hash);
  const { flat, raised, trees } = buildTile(d, look), f = flat.map(m => m.data()), r = raised.map(m => m.data());
  const ways = d.ways.filter(w => !w.rail && (w.c > 0 || w.up)).map(w => ({ tunnel: w.tunnel, raw: w.raw, one: w.one, width: w.width, lanes: w.lanes, speed: w.speed, c: w.c }));
  const homes = buildings(own, u, d.size);
  postMessage({ x, y, homes, size: d.size, flat: f, raised: r, trees, ways, exact: !!more, lift: d.ways.some(w => w.up) }, [...f, ...r, trees, homes.points].map(a => a.buffer));
}
/** Footprints and heights, so the scene can tell which buildings stand between the camera and the road. */
function buildings(layers, u, size) {
  const list = [], points = [];
  for (const f of layers.building || []) if (f.type === 3 && f.id !== undefined && !f.tags.hide_3d && f.tags.render_height > 3) for (const l of f.lines) { list.push([f.id, f.tags.render_height, points.length, l.length]); for (const p of l) points.push(p[0] * u, p[1] * u); }
  return { list, points: new Float32Array(points) };
}

const store = async (id, make) => {
  const box = await caches.open(STORE).catch(() => null), url = `https://busola.invalid/${id}`, hit = await box?.match(url);
  if (hit && Date.now() - hit.headers.get('x-at') < KEEP) return hit.json();
  const data = await make(); if (box) { await box.put(url, new Response(JSON.stringify(data), { headers: { 'x-at': Date.now() } })); const old = await box.keys(); for (const o of old.slice(0, Math.max(0, old.length - 200))) await box.delete(o); } return data;
};
/* Lanes and limits of the larger roads, from the free Valhalla server: a few small requests per tile, one a second, remembered for a month. */
const drop = (list, x, y) => { const i = list.findIndex(t => t[0] === x && t[1] === y); if (i >= 0) list.splice(i, 1); };      // the list may have changed meanwhile
let focus = [0, 0], counting = false, rested = 0; const waiting = [], settled = new Set();
async function count() {
  if (counting || !waiting.length || Date.now() < rested) return;
  counting = true; const [x, y] = waiting[0], k = `${x}_${y}`;
  try {
    const own = await vector(x, y); if (!own) throw new Error('no tile');
    const list = await store(`lanes/${k}`, async () => {
      const far = p => Math.hypot(p.lon - focus[0], (p.lat - focus[1]) * 1.4), points = lanePoints(vectorWays(own, x, y), x, y).sort((a, b) => far(a) - far(b)), out = [];
      for (let i = 0; i < points.length; i += BATCH) {
        const part = inRows(points.slice(i, i + BATCH)), { owner, body } = laneQuestion(part), r = await fetch(LANES, { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(20e3) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`); out.push(...readLanes(part, owner, await r.json()));
        if (!i && points.length > BATCH && !extra.has(k)) { lanes.set(k, new Map(out)); await build(x, y); }      // the nearest roads first
        await new Promise(f => setTimeout(f, 1200));
      }
      return out;
    });
    drop(waiting, x, y); lanes.set(k, new Map(list)); settled.add(k); if (lanes.size > 40) { const old = lanes.keys().next().value; lanes.delete(old); settled.delete(old); }
    if (list.length && !extra.has(k)) await build(x, y);
  } catch { rested = Date.now() + 20e3; }
  counting = false; if (waiting.length) setTimeout(count, Math.max(20, rested - Date.now()));
}

/* Crossings, painted arrows and mapped trees. One small question at a time, remembered for a month; backs off when the servers are busy. */
let asking = false, pause = 0, fails = 0; const queue = [];
async function ask() {
  if (asking || !queue.length || Date.now() < pause) return;
  asking = true; const [x, y] = queue[0], k = `${x}_${y}`;
  try {
    const data = await store(k, async () => {
      const r = await fetch(HOSTS[fails % HOSTS.length], { method: 'POST', body: new URLSearchParams({ data: overpassQuery(x, y) }), signal: AbortSignal.timeout(25e3) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const found = await r.json(); if (!found.elements || found.remark) throw new Error('incomplete'); pause = Date.now() + 1500; return found;
    });
    fails = 0; drop(queue, x, y); const o = overpassWays(data.elements);
    if (o.ways.length) { extra.set(k, o); if (extra.size > 30) extra.delete(extra.keys().next().value); await build(x, y); }
  } catch { fails++; pause = Date.now() + Math.min(600e3, 15e3 * 2 ** fails); }
  asking = false; setTimeout(ask, Math.max(50, pause - Date.now()));
}
onmessage = ({ data: m }) => {
  if (m.look) look = LOOK[m.look];
  if (m.tile) { const [x, y] = m.tile; build(x, y).catch(e => { console.error(e); postMessage({ x, y, failed: true }); }); }
  if (m.turns) { turns = m.turns; for (const [x, y] of m.again) build(x, y); }
  if (m.focus) focus = m.focus;
  if (m.lanes) { waiting.length = 0; waiting.push(...m.lanes.filter(([x, y]) => !settled.has(`${x}_${y}`))); count(); }
  if (m.near) { queue.length = 0; queue.push(...m.near.filter(([x, y]) => !extra.has(`${x}_${y}`))); ask(); }
};
