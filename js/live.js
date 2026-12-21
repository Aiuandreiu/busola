// Live vehicle positions. First choice: the feed behind TPBI's own map, maps.mo-bi.ro, which web pages may read directly
// and which covers nearly every bus, tram and trolleybus. Backup: the official GTFS-Realtime feed through tools/live-relay.
import { LIVE_URL } from './config.js';

const BASE = LIVE_URL.replace(/\/$/, '') || (['localhost', '127.0.0.1'].includes(location.hostname) ? 'live' : '');
const MAP = 'https://maps.mo-bi.ro/api/busData', FRESH = 20e3;
let noRelay = !BASE;
export const live = { on: false, vehicles: [], times: new Map() };

/* Minimal protobuf reader: returns [field, value] pairs; nested messages stay as bytes. */
const utf8 = new TextDecoder();
function fields(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), out = []; let i = 0;
  const varint = () => { let r = 0, m = 1, c; do { c = b[i++]; r += (c & 127) * m; m *= 128; } while (c > 127); return r; };
  while (i < b.length) {
    const k = varint(), f = Math.floor(k / 8);
    switch (k & 7) {
      case 0: out.push([f, varint()]); break;
      case 1: out.push([f, null]); i += 8; break;
      case 2: { const n = varint(); out.push([f, b.subarray(i, i + n)]); i += n; break; }
      case 5: out.push([f, v.getFloat32(i, true)]); i += 4; break;
      default: throw new Error('bad protobuf');
    }
  }
  return out;
}
const obj = b => Object.fromEntries(fields(b));
const text = b => b ? utf8.decode(b) : '';

async function read(path) {
  const r = await fetch(`${BASE}/${path}`, { signal: AbortSignal.timeout(10e3) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return fields(new Uint8Array(await r.arrayBuffer())).filter(x => x[0] === 2).map(x => obj(x[1]));
}

const recent = at => at > Date.now() / 1000 - 300;              // ignore vehicles silent for five minutes
async function fromMap() {
  const r = await fetch(MAP, { signal: AbortSignal.timeout(10e3) }); if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const list = (await r.json()).map(({ id, vehicle: v }) => {
    const [h, m] = (v.trip?.startTime || '').split(':').map(Number);
    return { id, route: v.trip?.routeId, dir: v.trip?.directionId ?? 0, start: h >= 0 && m >= 0 ? (h * 60 + m) % 1440 : null, lat: v.position?.latitude, lon: v.position?.longitude, at: +v.timestamp || 0 };
  }).filter(v => v.lat && v.route && recent(v.at));
  if (!list.length) throw new Error('no recent vehicles');
  live.vehicles = list; live.times = new Map();
}
async function fromRelay() {
  const [vehicles, trips] = await Promise.all([read('vehicles'), read('trips')]);
  live.vehicles = vehicles.filter(e => e[4]).map(e => {
    const v = obj(e[4]), trip = v[1] ? obj(v[1]) : {}, p = v[2] ? obj(v[2]) : {};
    return { id: text(e[1]), route: text(trip[5]), trip: text(trip[1]), lat: p[1], lon: p[2], at: v[5] || 0 };
  }).filter(v => v.lat && v.route && recent(v.at));
  live.times = new Map(trips.filter(e => e[3]).map(e => {
    const all = fields(e[3]), id = text(obj(all.find(x => x[0] === 1)[1])[1]);
    return [id, new Map(all.filter(x => x[0] === 2).map(x => { const s = obj(x[1]), ev = s[3] || s[2]; return [text(s[4]), ev ? obj(ev)[2] : 0]; }).filter(x => x[1]))];
  }));
}
let last = 0, running = null;
export function refreshLive() {
  if (Date.now() - last < FRESH) return Promise.resolve();
  return running ??= (async () => {
    try {
      try { await fromMap(); } catch (e) {
        if (noRelay) throw e;
        try { await fromRelay(); } catch (e2) { noRelay = true; throw e2; }
      }
      live.on = true;
    } catch { live.on = false; live.vehicles = []; live.times = new Map(); }   // the timetable takes over until the next try
    last = Date.now(); running = null;
  })();
}
