// Rebuilds data/fuel/ (one small file per half-degree square) from OpenStreetMap. No dependencies: `node tools/update-stations.mjs`
// Tries Overpass first, then QLever (University of Freiburg's OSM mirror) if Overpass is overloaded.
import { readFile, writeFile } from 'node:fs/promises';
import { matchBrand, isGeneric } from '../js/brands.js';
import { prune } from './lib.mjs';

const OUT = new URL('../data/fuel/', import.meta.url), CELL = 0.5;
const [W, S, E, N] = [20.2, 43.6, 29.8, 48.3];           // Romania plus its borders
const UA = { 'User-Agent': 'busola-map/1.0' };

async function overpass(host) {
  const data = `[out:json][timeout:60];nwr["amenity"="fuel"](${S},${W},${N},${E});out center tags;`;
  const r = await fetch(host, { method: 'POST', headers: UA, body: new URLSearchParams({ data }), signal: AbortSignal.timeout(70e3) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()).elements.map(e => ({
    id: e.type[0] + e.id, lon: e.lon ?? e.center.lon, lat: e.lat ?? e.center.lat,
    brand: e.tags.brand, name: e.tags.name, op: e.tags.operator, hours: e.tags.opening_hours, access: e.tags.access,
  }));
}

async function qlever() {
  const query = `PREFIX k: <https://www.openstreetmap.org/wiki/Key:>
    PREFIX geo: <http://www.opengis.net/ont/geosparql#> PREFIX geof: <http://www.opengis.net/def/function/geosparql/>
    SELECT ?s ?c ?brand ?name ?op ?h ?a WHERE {
      ?s k:amenity "fuel" . ?s geo:hasGeometry/geo:asWKT ?g . BIND(geof:centroid(?g) AS ?c)
      FILTER(geof:latitude(?c)>${S} && geof:latitude(?c)<${N} && geof:longitude(?c)>${W} && geof:longitude(?c)<${E})
      OPTIONAL{?s k:brand ?brand} OPTIONAL{?s k:name ?name} OPTIONAL{?s k:operator ?op}
      OPTIONAL{?s k:opening_hours ?h} OPTIONAL{?s k:access ?a} }`;
  const r = await fetch('https://qlever.dev/api/osm-planet', { method: 'POST', body: new URLSearchParams({ query }),
    headers: { ...UA, Accept: 'application/sparql-results+json' }, signal: AbortSignal.timeout(90e3) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()).results.bindings.map(b => {
    const [, type, id] = b.s.value.match(/\/(node|way|relation)\/(\d+)$/);
    const [lon, lat] = b.c.value.match(/-?\d+(\.\d+)?/g).map(Number);
    return { id: type[0] + id, lon, lat, brand: b.brand?.value, name: b.name?.value, op: b.op?.value, hours: b.h?.value, access: b.a?.value };
  });
}

const sources = [
  ['overpass-api.de', () => overpass('https://overpass-api.de/api/interpreter')],
  ['overpass.private.coffee', () => overpass('https://overpass.private.coffee/api/interpreter')],
  ['qlever.dev', qlever],
];

const previous = await readFile(new URL('index.json', OUT), 'utf8').then(JSON.parse, () => null);
const floor = previous ? Object.values(previous.cells).reduce((a, b) => a + b, 0) * 0.85 : 3000;   // refuse a partial download

const only = process.argv[2];                             // optional: name of a single source to use
for (const [name, load] of sources) {
  if (only && name !== only) continue;
  try {
    const raw = await load();
    const seen = new Set();
    const stations = raw
      .filter(s => s.access !== 'private' && s.access !== 'no' && !seen.has(s.id) && seen.add(s.id))
      .sort((a, b) => a.id < b.id ? -1 : 1)
      .map(s => {
        const label = [s.name, s.brand, s.op].find(x => x && !isGeneric(x)) || '';
        return [s.id, +s.lon.toFixed(5), +s.lat.toFixed(5), matchBrand(s.brand, s.name, s.op), label, s.hours || ''];
      });
    if (stations.length < floor) throw new Error(`only ${stations.length} stations, expected at least ${Math.round(floor)}`);
    const cells = {};
    for (const st of stations) (cells[`${Math.floor(st[1] / CELL)}_${Math.floor(st[2] / CELL)}`] ??= []).push(st);
    for (const k in cells) await writeFile(new URL(`${k}.json`, OUT), '[\n' + cells[k].map(s => JSON.stringify(s)).join(',\n') + '\n]\n');
    const index = { updated: new Date().toISOString().slice(0, 10), source: name, bbox: [W, S, E, N], cell: CELL, cells: Object.fromEntries(Object.keys(cells).sort().map(k => [k, cells[k].length])) };
    await writeFile(new URL('index.json', OUT), JSON.stringify(index));
    await prune(OUT, new Set(['index.json', ...Object.keys(cells).map(k => k + '.json')]));
    console.log(`${stations.length} stations from ${name}`);
    process.exit(0);
  } catch (err) { console.warn(`${name}: ${err.message}`); }
}
console.error('All sources failed; data/fuel left unchanged.');
process.exit(1);
