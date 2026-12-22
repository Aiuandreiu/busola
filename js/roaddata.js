// Works out road detail for one zoom-14 map tile, anywhere in the world: lanes, gaps at junctions, bridge heights, trees.
// Roads come from the OpenStreetMap tiles the map itself uses, or, when it answers, from Overpass with real lane counts.
import { alignLanes } from './junctions.js';
export const Z = 14, UNIT = 4096;
const CLASS = ['service', 'residential', 'tertiary', 'secondary', 'primary', 'trunk', 'motorway'];
const LANE = 3.25, CLEAR = 6, SLOPE = 0.06, RUN = CLEAR * 3 / SLOPE;   // metres per lane, bridge height over a road, steepest ramp
export const latOf = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / 2 ** Z))) * 180 / Math.PI;
/** Metres in one unit of a tile's grid. */
export const unitOf = y => 40075016.686 * Math.cos(latOf(y + 0.5) * Math.PI / 180) / 2 ** Z / UNIT;

/* ---------- vector tiles ---------- */
function* fields(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength); let i = 0;
  const varint = () => { let r = 0, m = 1, c; do { c = b[i++]; r += (c & 127) * m; m *= 128; } while (c > 127); return r; };
  while (i < b.length) { const k = varint(), w = k & 7, f = k >>> 3; if (w === 0) yield [f, varint()]; else if (w === 2) { const n = varint(); yield [f, b.subarray(i, i += n)]; } else if (w === 5) { yield [f, v.getFloat32(i, true)]; i += 4; } else { yield [f, v.getFloat64(i, true)]; i += 8; } }
}
const packed = b => { const out = []; let i = 0; while (i < b.length) { let r = 0, m = 1, c; do { c = b[i++]; r += (c & 127) * m; m *= 128; } while (c > 127); out.push(r); } return out; };
const utf = new TextDecoder();
/** The wanted layers of a vector tile: name -> [{ tags, type, lines }], coordinates in tile units. */
export function readVector(buf, want) {
  const out = {};
  for (const [f, layer] of fields(new Uint8Array(buf))) {
    if (f !== 3) continue; let name = '', extent = 4096; const keys = [], values = [], raw = [];
    for (const [g, v] of fields(layer)) if (g === 1) name = utf.decode(v); else if (g === 2) raw.push(v); else if (g === 3) keys.push(utf.decode(v)); else if (g === 4) for (const [h, x] of fields(v)) values.push(h === 1 ? utf.decode(x) : h === 6 ? (x % 2 ? -(x + 1) / 2 : x / 2) : x); else if (g === 5) extent = v;
    if (!want.includes(name)) continue;
    out[name] = raw.map(b => {
      const tags = {}, lines = []; let type = 0, geo = [], id;
      for (const [g, v] of fields(b)) if (g === 1) id = v; else if (g === 2) { const p = packed(v); for (let i = 0; i < p.length; i += 2) tags[keys[p[i]]] = values[p[i + 1]]; } else if (g === 3) type = v; else if (g === 4) geo = packed(v);
      let x = 0, y = 0, line = null; const zig = n => n % 2 ? -(n + 1) / 2 : n / 2, k = UNIT / extent;
      for (let i = 0; i < geo.length;) { const c = geo[i] & 7; let n = geo[i++] >>> 3; if (c === 7) { if (line) line.push(line[0]); continue; } for (; n; n--) { x += zig(geo[i++]); y += zig(geo[i++]); if (c === 1) lines.push(line = []); line.push([x * k, y * k]); } }
      return { id, tags, type, lines };
    });
  }
  return out;
}

/* ---------- roads in one common form ---------- */
const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
/** Fills in what is unknown with what is usual for the kind of road. */
function finish(w, g = {}) {
  const lanes = num(g.lanes), usual = w.c === 0 ? 1 : w.one ? (w.link || w.c < 3 ? 1 : w.c < 6 ? 2 : 3) : w.c >= 5 ? 4 : 2;
  w.lanes = Math.max(1, Math.min(8, Math.round(lanes ?? usual)));
  w.fwd = w.one ? w.lanes : Math.max(0, Math.min(w.lanes, num(g['lanes:forward']) ?? (num(g['lanes:backward']) !== null ? w.lanes - num(g['lanes:backward']) : Math.ceil(w.lanes / 2))));
  w.width = w.c === 0 ? 3.6 : w.c === 1 ? (w.one ? Math.max(4, w.lanes * 3) : Math.max(5.8, w.lanes * 3)) : w.lanes * LANE + (w.lanes === 1 ? 1.4 : 0.6);
  w.marked = w.c >= 2 || (w.c === 1 && w.lanes >= 3);
  w.speed = /mph/.test(g.maxspeed || '') ? 0 : num(g.maxspeed) || 0;
  const turn = w.one ? g['turn:lanes'] : g['turn:lanes:forward'];
  w.turn = turn ? turn.split('|').map(x => x.split(';').reduce((m, v) => m | (/merge/.test(v) ? 0 : /left|reverse/.test(v) ? 1 : /right/.test(v) ? 4 : /through/.test(v) ? 2 : 0), 0)) : null;
  if (w.rail) Object.assign(w, { width: w.rail === 2 ? 3.4 : 2.7, marked: false, turn: null });
  w.rank = w.rail ? 0 : w.c * 100 + w.lanes * 10 - (w.link ? 50 : 0);      // who keeps its markings where roads overlap
  return w;
}
/** Roads of a vector tile, in units of the whole-world grid so that neighbouring tiles share their points. */
/** Tiles repeat a strip of their neighbours. Cuts a line exactly at the tile's edge, so every stretch of road exists once and the halves meet there. */
function clip(line) {
  const out = []; let now = [];
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]]; let from = 0, to = 1;
    for (const k of [0, 1]) { const d = b[k] - a[k]; if (!d) { if (a[k] < 0 || a[k] > UNIT) to = -1; continue; } const u = -a[k] / d, v = (UNIT - a[k]) / d; from = Math.max(from, Math.min(u, v)); to = Math.min(to, Math.max(u, v)); }
    if (from >= to) { if (now.length > 1) out.push(now); now = []; continue; }
    const at = f => f === 0 ? a : f === 1 ? b : [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    if (from > 0 || !now.length) { if (now.length > 1) out.push(now); now = [at(from)]; }
    now.push(at(to)); if (to < 1) { out.push(now); now = []; }
  }
  if (now.length > 1) out.push(now); return out;
}
export function vectorWays(layers, tx, ty) {
  const out = [];
  for (const { tags: g, type, lines } of layers.transportation || []) {
    if (type !== 2) continue;
    const rail = g.class === 'transit' && /tram|light_rail/.test(g.subclass || '') ? 1 : g.class === 'rail' ? 2 : 0, tunnel = g.brunnel === 'tunnel', c = CLASS.indexOf(g.class === 'minor' ? 'residential' : g.class);
    if ((c < 0 && !rail) || (tunnel && (rail || c < 2)) || /parking_aisle|driveway/.test(g.service || '')) continue;
    for (const l of lines.flatMap(clip)) {
      const pts = l.map(([x, y]) => [Math.round(x) + tx * UNIT, Math.round(y) + ty * UNIT]).filter((p, i, a) => !i || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]); if (pts.length < 2) continue;
      const w = { c: Math.max(0, c), rail, link: g.ramp === 1, one: g.oneway === 1 || g.oneway === -1, tunnel, bridge: g.brunnel === 'bridge', pts, ids: pts.map(p => p.join()) };
      w.layer = g.layer ?? (w.bridge ? 1 : 0); if (g.oneway === -1) { w.pts.reverse(); w.ids.reverse(); }
      out.push(finish(w));
    }
  }
  return out;
}
/* ---------- real lane counts ---------- */
const STEP = 45;      // metres between the points that are looked up along larger roads
/** Points to look up: { key, lon, lat, dir }, for roads that reach into this tile. */
export function lanePoints(ways, tx, ty) {
  const out = new Map(), u = unitOf(ty);
  for (const w of ways) if (w.c >= 2 && !w.rail) for (const s of samples(w, u)) if (s.x >= tx * UNIT - 60 && s.x < (tx + 1) * UNIT + 60 && s.y >= ty * UNIT - 60 && s.y < (ty + 1) * UNIT + 60)
    out.set(s.key, { key: s.key, lon: +(s.x / UNIT / 2 ** Z * 360 - 180).toFixed(6), lat: +latOf(s.y / UNIT).toFixed(6), dir: s.dir, one: w.one });
  return [...out.values()];
}
function samples(w, u) {
  const at = [0]; for (let i = 1; i < w.pts.length; i++) at.push(at[i - 1] + Math.hypot(w.pts[i][0] - w.pts[i - 1][0], w.pts[i][1] - w.pts[i - 1][1]) * u);
  const n = Math.max(1, Math.round(at.at(-1) / STEP)), out = []; w.at = at;
  for (let j = 0, i = 1; j < n; j++) { const s = at.at(-1) * (j + 0.5) / n; while (i < at.length - 1 && at[i] < s) i++; const a = w.pts[i - 1], b = w.pts[i], k = (s - at[i - 1]) / ((at[i] - at[i - 1]) || 1), x = Math.round(a[0] + (b[0] - a[0]) * k), y = Math.round(a[1] + (b[1] - a[1]) * k); out.push({ s, x, y, key: `${x},${y}`, dir: (Math.atan2(b[0] - a[0], a[1] - b[1]) * 180 / Math.PI + 360) % 360 }); }
  return out;
}
/** The question for the lane server: a hop of 16 m along the road at every point, and one back on two-way roads.
    This answer is ten times smaller than asking about each point by itself. */
export function laneQuestion(points) {
  const shape = [], owner = [];
  points.forEach((p, i) => { const a = p.dir * Math.PI / 180, dy = Math.cos(a) * 8 / 111320, dx = Math.sin(a) * 8 / 111320 / Math.cos(p.lat * Math.PI / 180); for (const way of p.one ? [1] : [1, -1]) { for (const s of [-way, way]) shape.push({ lon: +(p.lon + dx * s).toFixed(6), lat: +(p.lat + dy * s).toFixed(6) }); owner.push([i, way]); } });
  return { owner, body: { shape, costing: 'auto', shape_match: 'map_snap', trace_options: { search_radius: 10, gps_accuracy: 4, interpolation_distance: 1, breakage_distance: 20 }, filters: { attributes: ['edge.lane_count', 'edge.speed_limit', 'matched.edge_index', 'matched.distance_from_trace_point'], action: 'include' } } };
}
/** Orders points in rows, back and forth: the server limits the distance from first to last, jumps included. */
export function inRows(points) { const row = p => Math.floor(p.lat / 0.0016); return [...points].sort((a, b) => row(a) - row(b) || (row(a) % 2 ? b.lon - a.lon : a.lon - b.lon)); }
/** Its answer as [key, [lanes along, lanes against, speed limit]]. */
export function readLanes(points, owner, { edges = [], matched_points: spots = [] }) {
  const out = points.map(p => [p.key, [0, 0, 0]]);
  owner.forEach(([i, way], n) => { const m = spots[n * 2 + 1], e = edges[m?.edge_index]; if (!e?.lane_count || m.distance_from_trace_point > 8) return; out[i][1][way > 0 ? 0 : 1] = e.lane_count; out[i][1][2] ||= e.speed_limit || 0; });
  return out.filter(([, v]) => v[0] || v[1]);
}
/** Gives roads their real lanes. A line that covers stretches with different lane counts is split where they change.
    `turns` are junctions on the route: { x, y, dir, masks }, one mask per lane. */
export function applyLanes(ways, known, turns, ty) {
  const u = unitOf(ty), used = new Map(), out = []; for (const w of ways) if (!w.rail) for (const id of w.ids) used.set(id, (used.get(id) || 0) + 1);
  for (const w of ways) {
    if (w.c < 2 || w.rail) { out.push(w); continue; }
    const list = samples(w, u), len = w.at.at(-1), parts = []; let last = null;
    for (const s of list) { const k = known?.get(s.key); s.k = k && (w.one ? k[0] : k[0] || k[1]) ? k : null; }
    for (let i = 0; i < list.length; i++) list[i].k ??= list[i - 1]?.k || list.slice(i + 1).find(s => s.k)?.k || null;
    for (const s of list) { const v = s.k ? w.one ? `${s.k[0]}` : `${s.k[0]}|${s.k[1]}` : ''; if (last && last.v === v) last.end = s.s; else parts.push(last = { v, k: s.k, begin: s.s, end: s.s, cut: 0, turn: null }); }
    // The change is put at the junction between the two points, if there is one.
    for (let i = 1; i < parts.length; i++) { const a = parts[i - 1].end, b = parts[i].begin; let cut = (a + b) / 2, best = Infinity; w.at.forEach((s, j) => { if (s > a && s < b && used.get(w.ids[j]) > 1 && Math.abs(s - (a + b) / 2) < best) { best = Math.abs(s - (a + b) / 2); cut = s; } }); parts[i].cut = cut; }
    for (const t of turns || []) {
      let hit = null; for (let i = 1; i < w.pts.length; i++) { const [ax, ay] = w.pts[i - 1], [bx, by] = w.pts[i], dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy; if (!l) continue; const f = Math.max(0, Math.min(1, ((t.x - ax) * dx + (t.y - ay) * dy) / l)), d = Math.hypot(ax + dx * f - t.x, ay + dy * f - t.y) * u, s = w.at[i - 1] + (w.at[i] - w.at[i - 1]) * f; if (d < (hit?.d ?? 5) && s > 15 && Math.abs((((Math.atan2(dx, -dy) * 180 / Math.PI) - t.dir + 900) % 360) - 180) < 30) hit = { d, s }; }
      if (!hit) continue; let i = parts.findLastIndex(p => p.cut < hit.s - 12); if (i < 0) continue; const p = parts[i], next = parts[i + 1];
      if (next && Math.abs(next.cut - hit.s) < 30) next.cut = hit.s; else if (hit.s < len - 5) parts.splice(i + 1, 0, { ...p, cut: hit.s, turn: null });
      if (!p.k) { if (hit.s - p.cut > 90) { parts.splice(i + 1, 0, { ...p, cut: hit.s - 80 }); i++; } parts[i].k = [t.masks.length, w.one ? 0 : Math.max(1, w.lanes - w.fwd), 0]; }
      parts[i].turn = t.masks;
    }
    const at = s => { const i = Math.max(1, w.at.findIndex(v => v >= s - 0.01)), a = w.pts[i - 1], b = w.pts[i], f = (s - w.at[i - 1]) / ((w.at[i] - w.at[i - 1]) || 1); if (Math.abs(s - w.at[i]) < 0.5) return [b, w.ids[i]]; const p = [Math.round(a[0] + (b[0] - a[0]) * f), Math.round(a[1] + (b[1] - a[1]) * f)]; return [p, p.join()]; };
    const made = parts.map((p, i) => {
      const from = p.cut, to = parts[i + 1]?.cut ?? len, n = { ...w, pts: [], ids: [] }, add = ([q, id]) => { if (n.ids.at(-1) !== id) { n.pts.push(q); n.ids.push(id); } };
      if (parts.length === 1) { n.pts = w.pts; n.ids = w.ids; } else { add(i ? at(from) : [w.pts[0], w.ids[0]]); w.at.forEach((s, j) => { if (s > from + 0.5 && s < to - 0.5) add([w.pts[j], w.ids[j]]); }); add(i < parts.length - 1 ? at(to) : [w.pts.at(-1), w.ids.at(-1)]); }
      if (p.k) { const on = p.k[0] || p.k[1], back = w.one ? 0 : p.k[1] || on; finish(n, { lanes: on + back, 'lanes:forward': on }); if (p.k[2] > 0 && p.k[2] < 200) n.speed = p.k[2]; }
      if (p.turn && p.turn.length === n.fwd) n.turn = p.turn; return n;
    }).filter(n => n.pts.length > 1);
    out.push(...made);
  }
  return out;
}

const world = (lon, lat) => [(lon + 180) / 360 * 2 ** Z * UNIT, (0.5 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / (2 * Math.PI)) * 2 ** Z * UNIT];
export const overpassQuery = (tx, ty) => {
  const pad = 0.09, lon = x => x / 2 ** Z * 360 - 180, box = [latOf(ty + 1 + pad), lon(tx - pad), latOf(ty - pad), lon(tx + 1 + pad)].map(v => v.toFixed(5)).join();
  return `[out:json][timeout:20][bbox:${box}];(way[highway~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service)(_link)?$"][service!~"parking_aisle|driveway"];way[railway~"^(tram|light_rail|rail)$"];node[natural=tree];node[highway=crossing];);out body geom qt;`;
};
export function overpassWays(elements) {
  const ways = [], trees = [], cross = new Set();
  for (const e of elements) {
    const g = e.tags || {};
    if (e.type === 'node') { if (g.natural === 'tree') trees.push([...world(e.lon, e.lat), g.leaf_type === 'needleleaved' ? 1 : 0]); else if (g.crossing !== 'unmarked' && g['crossing:markings'] !== 'no') cross.add(e.id); continue; }
    if (!e.geometry) continue; const tunnel = !!g.tunnel && g.tunnel !== 'no', rail = g.highway ? 0 : g.railway === 'rail' ? 2 : g.railway ? 1 : 0;
    const base = (g.highway || '').replace('_link', ''), pts = [], ids = [];
    e.geometry.forEach((p, i) => { if (p && e.nodes[i] !== ids.at(-1)) { pts.push(world(p.lon, p.lat)); ids.push(e.nodes[i]); } }); if (pts.length < 2) continue;
    const bridge = !!g.bridge && g.bridge !== 'no', w = { rail, tunnel, link: base !== g.highway, bridge, layer: num(g.layer) ?? (bridge ? 1 : 0), pts, ids };
    w.c = Math.max(0, CLASS.indexOf({ unclassified: 'residential', living_street: 'residential' }[base] || base));
    if (tunnel && (rail || w.c < 2)) continue;
    w.one = ['yes', '1', 'true', '-1'].includes(g.oneway) || g.junction === 'roundabout' || base === 'motorway'; if (g.oneway === '-1') { pts.reverse(); ids.reverse(); }
    ways.push(finish(w, g));
  }
  return { ways, trees, cross };
}

/* ---------- heights: a bridge rises where it crosses another road, and the roads it joins ramp down ---------- */
class Heap {
  a = [];
  push(k, v) { const a = this.a; let i = a.length; a.push(0); while (i) { const p = (i - 1) >> 1; if (a[p][0] <= k) break; a[i] = a[p]; i = p; } a[i] = [k, v]; }
  pop() { const a = this.a, top = a[0], last = a.pop(); if (a.length) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= a.length) break; if (c + 1 < a.length && a[c + 1][0] < a[c][0]) c++; if (a[c][0] >= last[0]) break; a[i] = a[c]; i = c; } a[i] = last; } return top; }
}
function spread(starts, ok, limit) {
  const best = new Map(), heap = new Heap(), add = (n, d) => { if (d < limit && d < (best.get(n) ?? Infinity)) { best.set(n, d); heap.push(d, n); } };
  for (const [n, d] of starts) add(n, d);
  while (heap.a.length) { const [d, n] = heap.pop(); if (d <= best.get(n)) for (const [o, l, w] of n.edges) if (ok(w)) add(o, d + l); }
  return best;
}
function heights(ways, nodes, rail) {
  const mine = w => !!w.rail === rail && !w.tunnel, isBridge = w => w.bridge && w.layer > 0 && mine(w); if (!ways.some(isBridge)) return;
  const CELL = 60, grid = new Map(), starts = [], each = (a, b, f) => { for (let x = Math.floor(Math.min(a.x, b.x) / CELL); x <= Math.floor(Math.max(a.x, b.x) / CELL); x++) for (let y = Math.floor(Math.min(a.y, b.y) / CELL); y <= Math.floor(Math.max(a.y, b.y) / CELL); y++) f(x + '_' + y); };
  for (const w of ways) for (let i = 1; i < w.ns.length; i++) { const s = [w, w.ns[i - 1], w.ns[i]]; each(s[1], s[2], k => { grid.has(k) ? grid.get(k).push(s) : grid.set(k, [s]); }); }
  for (const w of ways.filter(isBridge)) for (let i = 1; i < w.ns.length; i++) {
    const a = w.ns[i - 1], b = w.ns[i], dx = b.x - a.x, dy = b.y - a.y, seen = new Set();
    each(a, b, k => { for (const s of grid.get(k) || []) {
      const [o, c, d] = s; if (seen.has(s) || o === w || o.tunnel || o.layer >= w.layer || c === a || c === b || d === a || d === b) continue; seen.add(s);
      const ex = d.x - c.x, ey = d.y - c.y, z = dx * ey - dy * ex; if (!z) continue;
      const u = ((c.x - a.x) * ey - (c.y - a.y) * ex) / z, v = ((c.x - a.x) * dy - (c.y - a.y) * dx) / z; if (u < 0 || u > 1 || v < 0 || v > 1) continue;
      const need = CLEAR * Math.max(1, Math.min(3, w.layer - Math.min(0, o.layer))); starts.push([a, RUN - need / SLOPE], [b, RUN - need / SLOPE]);
    } });
  }
  const ends = [...nodes.values()].filter(n => { const b = n.edges.filter(e => isBridge(e[2])).length; return b && b < n.edges.length; });
  for (const [n, d] of spread(ends.map(n => [n, 0]), isBridge, 3000)) if (d > 70) starts.push([n, RUN - Math.min(CLEAR, (d - 40) * SLOPE) / SLOPE]);   // long viaducts stay up
  for (const [n, d] of spread(starts, w => w.layer >= 0 && mine(w), RUN)) if (rail ? [...n.ways].every(w => w.rail) : true) n.h = Math.max(n.h, (RUN - d) * SLOPE);
}
/** Tram tracks beside a raised road rise with it. */
function lift(ways) {
  const C = 30, grid = new Map(), STEP = 12, up = [];
  for (const w of ways) if (!w.rail) for (let i = 1; i < w.ns.length; i++) if (w.ns[i].h > 0.3 || w.ns[i - 1].h > 0.3) up.push([w.ns[i - 1], w.ns[i]]);
  if (!up.length) return;
  for (const s of up) for (let x = Math.floor(Math.min(s[0].x, s[1].x) / C); x <= Math.floor(Math.max(s[0].x, s[1].x) / C); x++) for (let y = Math.floor(Math.min(s[0].y, s[1].y) / C); y <= Math.floor(Math.max(s[0].y, s[1].y) / C); y++) { const k = x + '_' + y; grid.has(k) ? grid.get(k).push(s) : grid.set(k, [s]); }
  for (const w of ways) if (w.rail === 1) {
    const out = [w.ns[0]];
    for (let i = 1; i < w.ns.length; i++) { const a = w.ns[i - 1], b = w.ns[i], l = Math.hypot(b.x - a.x, b.y - a.y), n = Math.ceil(l / STEP); for (let j = 1; j < n; j++) out.push({ x: a.x + (b.x - a.x) * j / n, y: a.y + (b.y - a.y) * j / n, h: a.h + (b.h - a.h) * j / n, edges: [], ways: new Set([w]) }); out.push(b); }
    let any = false;
    const h = out.map((p, i) => { const q = out[Math.min(out.length - 1, i + 1)], o = out[Math.max(0, i - 1)], dx = q.x - o.x, dy = q.y - o.y, l = Math.hypot(dx, dy) || 1; let best = 13, v = 0;
      for (let i2 = -1; i2 < 2; i2++) for (let j = -1; j < 2; j++) for (const [a, b] of grid.get((Math.floor(p.x / C) + i2) + '_' + (Math.floor(p.y / C) + j)) || []) {
        const ex = b.x - a.x, ey = b.y - a.y, m = Math.hypot(ex, ey); if (!m || Math.abs(ex * dx + ey * dy) / m / l < 0.93) continue; const u = ((p.x - a.x) * ex + (p.y - a.y) * ey) / m / m; if (u < 0 || u > 1) continue;
        const d = Math.abs((p.x - a.x) * ey - (p.y - a.y) * ex) / m; if (d < best) { best = d; v = a.h + (b.h - a.h) * u; any = true; } }
      return Math.max(v, 0); });
    if (!any) continue;
    for (let i = 1; i < h.length; i++) h[i] = Math.max(h[i], h[i - 1] - STEP * 0.08); for (let i = h.length - 2; i >= 0; i--) h[i] = Math.max(h[i], h[i + 1] - STEP * 0.08);
    w.ns = out.map((p, i) => ({ ...p, h: h[i] }));
  }
}
/** Underpasses: the road runs down to the tunnel mouth, as far back as the last junction allows. */
const DEEP = 5.6;
function dig(ways, nodes) {
  const real = w => w.c > 0 && !w.rail;
  for (const n of nodes.values()) if (n.edges.length && n.edges.every(e => e[2].tunnel)) n.h = -DEEP;
  for (const n of [...nodes.values()]) {
    const open = n.edges.filter(e => !e[2].tunnel && real(e[2])); if (open.length !== 1 || !n.edges.some(e => e[2].tunnel) || n.h > 0.3) continue;
    const path = [[n, 0, null]]; let [next, len, way] = open[0], prev = n, d = 0;
    for (;;) { d += len; path.push([next, d, way]); if (d >= 85 || next.h > 0.3) break; const on = next.edges.filter(e => e[0] !== prev && real(e[2])); if (on.length !== 1 || next.edges.some(e => e[2].rail)) break; prev = next; [next, len, way] = on[0]; }
    const L = Math.min(85, d), depth = Math.min(DEEP, L * 0.12); if (depth < 2.6) continue;
    n.h = -depth; n.mouth = depth;
    for (let i = 1; i < path.length; i++) {
      const [p, at, w] = path[i], [q, from] = path[i - 1]; if (at <= L) { p.h = -depth * (1 - at / L); continue; }
      const u = (L - from) / (at - from), a = w.ns.indexOf(p), b = w.ns.indexOf(q); if (Math.abs(a - b) !== 1) break;
      w.ns.splice(Math.max(a, b), 0, { x: q.x + (p.x - q.x) * u, y: q.y + (p.y - q.y) * u, h: 0, edges: [], ways: new Set([w]) }); break;
    }
  }
}


/** Everything the mesh builder needs for tile (tx, ty), in metres from its north-west corner. */
export function detail(tx, ty, ways, cross = new Set(), others = []) {
  const u = unitOf(ty), S = UNIT * u, nodes = new Map(); let all = [...ways, ...others];
  if (!cross.size) connect(all, u);
  for (const w of all) {
    w.ns = w.ids.map((id, i) => { let n = nodes.get(id); if (!n) nodes.set(id, n = { id, x: (w.pts[i][0] - tx * UNIT) * u, y: (w.pts[i][1] - ty * UNIT) * u, h: 0, edges: [], ways: new Set() }); return n; });
    w.ns.forEach((a, i) => { a.ways.add(w); const b = w.ns[i + 1]; if (b) { const d = Math.hypot(a.x - b.x, a.y - b.y); a.edges.push([b, d, w]); b.edges.push([a, d, w]); } });
  }
  heights(all, nodes, false); heights(all, nodes, true); dig(all, nodes); lift(all);
  const real = w => w.c > 0 && !w.rail && !w.tunnel;
  [ways, others] = alignLanes([ways, others], real); all = [...ways, ...others];
  for (const n of nodes.values()) n.ways.clear(); for (const w of all) for (const n of w.ns) n.ways.add(w);
  const out = [], zebra = [], near = w => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const n of w.ns) { a = Math.min(a, n.x); b = Math.min(b, n.y); c = Math.max(c, n.x); d = Math.max(d, n.y); } return a < S + 25 && c > -25 && b < S + 25 && d > -25; };
  const mask = all.filter(w => real(w) && near(w)), index = new Map(mask.map((w, i) => [w, i]));
  for (const w of ways) {
    const at = [0]; w.ns.forEach((n, i) => { if (i) at.push(at[i - 1] + Math.hypot(n.x - w.ns[i - 1].x, n.y - w.ns[i - 1].y)); });
    const gaps = [];
    if (!w.rail) w.ns.forEach((n, i) => {
      const o = [...n.ways].filter(x => x !== w && real(x) && x.rank >= w.rank);
      if (o.length && n.edges.filter(e => real(e[2])).length >= 3) { const r = Math.max(...o.map(x => x.width)) / 2 + 1.5; gaps.push([at[i] - r, at[i] + r]); }
      if (cross.has(n.id) && real(w) && n.h > -0.3 && n.x >= 0 && n.x < S && n.y >= 0 && n.y < S) { gaps.push([at[i] - 3.4, at[i] + 3.4]); if (i || n.ways.size === 1) { const a = w.ns[Math.max(0, i - 1)], b = w.ns[Math.min(w.ns.length - 1, i + 1)]; zebra.push([n.x, n.y, n.h, Math.atan2(b.y - a.y, b.x - a.x), w.width]); } }
    });
    gaps.sort((a, b) => a[0] - b[0]); const clean = []; for (const g of gaps) if (clean.length && g[0] <= clean.at(-1)[1] + 2) clean.at(-1)[1] = Math.max(clean.at(-1)[1], g[1]); else clean.push([...g]);
    // Cut exactly at the tile's edge, so neighbouring tiles meet without overlapping.
    let run = null, from = 0;
    const close = to => { if (run && run.length > 1) { out.push({ src: index.get(w), rail: w.rail, tunnel: w.tunnel, sunk: !w.tunnel && run.some(p => p[2] < -0.3), rank: w.rank, mouths: w.tunnel ? [from === 0 && w.ns[0].mouth, to === at.at(-1) && w.ns.at(-1).mouth] : null, c: w.c, lanes: w.lanes, fwd: w.fwd, one: w.one, bridge: w.bridge, marked: w.marked, width: w.width, speed: w.speed, raw: run, up: run.some(p => p[2] > 0.3), join: [from === 0 && w.join?.[0] || null, to === at.at(-1) && w.join?.[1] || null], beside: [from === 0 && w.beside?.[0] || 0, to === at.at(-1) && w.beside?.[1] || 0], gaps: clean.filter(g => g[1] > from && g[0] < to).flatMap(g => [Math.max(0, g[0] - from), Math.min(to, g[1]) - from]), turn: to === at.at(-1) && to > 30 ? w.turn : null }); } run = null; };
    for (let i = 1; i < w.ns.length; i++) {
      const a = w.ns[i - 1], b = w.ns[i], len = at[i] - at[i - 1]; let t0 = 0, t1 = 1;
      for (const [p, q] of [[a.x - b.x, a.x], [b.x - a.x, S - a.x], [a.y - b.y, a.y], [b.y - a.y, S - a.y]]) { if (!p) { if (q < 0) t1 = -1; } else if (p < 0) t0 = Math.max(t0, q / p); else t1 = Math.min(t1, q / p); }
      if (t0 >= t1) { close(at[i - 1]); continue; }
      const P = t => [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.h + (b.h - a.h) * t];
      if (!run || t0 > 0) { close(at[i - 1]); run = [P(t0)]; from = at[i - 1] + t0 * len; }
      run.push(P(t1)); if (t1 < 1) close(at[i - 1] + t1 * len);
    }
    close(at.at(-1));
  }
  return { size: S, ways: out, zebra, mask: mask.map(w => ({ raw: w.ns.map(n => [n.x, n.y, n.h]), half: w.width / 2, rank: w.rank })) };
}
/** Map tiles are simplified, so a ramp may end on a road that has no point there. Gives the road that point, or joins two ends that nearly touch. */
function connect(ways, u) {
  const roads = ways.filter(w => w.rail || w.c > 0), C = 200, grid = new Map(), used = new Map(), cell = (x, y) => Math.floor(x / C) + '_' + Math.floor(y / C);
  for (const w of roads) { w.ids.forEach(id => used.set(id, (used.get(id) || 0) + 1)); const seen = new Set(); for (let i = 1; i < w.pts.length; i++) { const [a, b] = [w.pts[i - 1], w.pts[i]]; for (let x = Math.floor((Math.min(a[0], b[0]) - 12) / C); x <= Math.floor((Math.max(a[0], b[0]) + 12) / C); x++) for (let y = Math.floor((Math.min(a[1], b[1]) - 12) / C); y <= Math.floor((Math.max(a[1], b[1]) + 12) / C); y++) seen.add(x + '_' + y); } for (const k of seen) grid.has(k) ? grid.get(k).push(w) : grid.set(k, [w]); }
  for (const w of roads) for (const e of [0, w.pts.length - 1]) {
    if (used.get(w.ids[e]) > 1) continue; const p = w.pts[e]; let best = null;
    for (const o of grid.get(cell(...p)) || []) {
      if (o === w || o.layer !== w.layer || !!o.tunnel !== !!w.tunnel || o.rail !== w.rail) continue;
      for (let i = 1; i < o.pts.length; i++) { const a = o.pts[i - 1], b = o.pts[i], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy); if (!l) continue; const f = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l / l)), d = Math.hypot(a[0] + f * dx - p[0], a[1] + f * dy - p[1]) * u; if (d < (best?.d ?? (w.rail ? 0.8 : 2.5))) best = { d, o, i, f, l: l * u }; }
    }
    if (!best) continue; const { o, i, f, l } = best, near = f * l < 2.5 ? i - 1 : (1 - f) * l < 2.5 ? i : -1;
    if (near >= 0) { w.pts[e] = o.pts[near]; w.ids[e] = o.ids[near]; } else { o.pts.splice(i, 0, p); o.ids.splice(i, 0, w.ids[e]); }
    used.set(w.ids[e], 2);
  }
}

/* ---------- trees: mapped ones, plus parks and woods filled in around paths, buildings and water ---------- */
export function plant(layers, ty, roads, mapped, noise) {
  const u = unitOf(ty), S = UNIT * u, STEP = 2, N = Math.ceil(S / STEP), green = new Uint8Array(N * N), out = [];
  const small = (lines, value, only) => { let a = Infinity, b = -Infinity; for (const l of lines) for (const p of l) { a = Math.min(a, p[1]); b = Math.max(b, p[1]); } if (b < 0 || a > UNIT) return; band(lines, value, only, Math.max(0, Math.floor(a * u / STEP)), Math.min(N - 1, Math.ceil(b * u / STEP))); };
  // Edge crossings are sorted into rows once, instead of testing every edge on every row.
  const band = (lines, value, only, r0, r1) => {
    const rows = Array.from({ length: Math.max(0, r1 - r0 + 1) }, () => []), k = u / STEP;
    for (const l of lines) for (let i = 1; i < l.length; i++) { const ax = l[i - 1][0] * k, ay = l[i - 1][1] * k - 0.5, bx = l[i][0] * k, by = l[i][1] * k - 0.5; if (ay === by) continue; const m = (bx - ax) / (by - ay); for (let r = Math.max(r0, Math.ceil(Math.min(ay, by))); r <= r1 && r < Math.max(ay, by); r++) rows[r - r0].push(ax + (r - ay) * m); }
    rows.forEach((xs, q) => { const o = (q + r0) * N; xs.sort((a, b) => a - b); for (let i = 0; i + 1 < xs.length; i += 2) for (let c = Math.max(0, Math.ceil(xs[i] - 0.5)); c < Math.min(N, xs[i + 1] - 0.5); c++) if (!only || green[o + c]) green[o + c] = value; });
  };
  const stamp = (x, y, r) => { for (let j = Math.max(0, Math.floor((y - r) / STEP)); j <= Math.min(N - 1, (y + r) / STEP); j++) for (let i = Math.max(0, Math.floor((x - r) / STEP)); i <= Math.min(N - 1, (x + r) / STEP); i++) if (Math.hypot((i + 0.5) * STEP - x, (j + 0.5) * STEP - y) <= r) green[j * N + i] = 0; };
  const near = (x, y, r) => { const R = Math.ceil(r / STEP), i = Math.floor(x / STEP), j = Math.floor(y / STEP); for (const [a, b] of [[0, 0], [-R, 0], [R, 0], [0, -R], [0, R]]) if (green[(j + b) * N + i + a]) return true; return false; };
  const along = (l, r, k = 1) => { for (let i = 1; i < l.length; i++) { const [ax, ay] = l[i - 1], [bx, by] = l[i], d = Math.hypot(bx - ax, by - ay) * k, n = Math.ceil(d / 3); for (let j = 0; j <= n; j++) { const x = (ax + (bx - ax) * j / n) * k, y = (ay + (by - ay) * j / n) * k; if (near(x, y, r)) stamp(x, y, r); } } };
  for (const f of layers.landcover || []) if (f.type === 3) { if (f.tags.class === 'wood') small(f.lines, 2); else if (f.tags.class === 'grass' && /park|garden|cemetery|recreation|village_green/.test(f.tags.subclass || '')) small(f.lines, 1); }
  for (const f of layers.landuse || []) if (f.type === 3 && f.tags.class === 'cemetery') small(f.lines, 1);
  for (const name of ['water', 'building']) for (const f of layers[name] || []) if (f.type === 3) { small(f.lines, name === 'building' ? 9 : 0, name === 'water'); }
  for (const f of layers.transportation || []) if (f.type === 2) for (const l of f.lines) along(l, 3.4, u);
  for (const w of roads) if (!w.tunnel) along(w.raw, w.width / 2 + 4);
  for (const [x, y, k] of mapped) { if (x >= 0 && y >= 0 && x < S && y < S) out.push([x, y, k]); stamp(x, y, 7); }
  for (let y = 5; y < S; y += 9) for (let x = 5; x < S; x += 9) {
    const a = noise(x, y), b = noise(y + 3, x), X = x + (a - 0.5) * 8, Y = y + (b - 0.5) * 8, at = (i, j) => green[Math.floor(j / STEP) * N + Math.floor(i / STEP)], g = at(X, Y);
    if (g === 9 || at(X - 3, Y) === 9 || at(X + 3, Y) === 9 || at(X, Y - 3) === 9 || at(X, Y + 3) === 9) continue;
    if (g && noise(x + 7, y + 1) < (g === 2 ? 0.85 : 0.34)) out.push([X, Y, noise(x, y + 9) < 0.16 ? 1 : 0]);
  }
  return out.length > 6000 ? out.filter((_, i) => i % Math.ceil(out.length / 6000) === 0) : out;
}
