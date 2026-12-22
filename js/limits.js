// Speed limits from OpenStreetMap, read live from the free Valhalla router run by FOSSGIS. Nothing is stored.
// It asks for at most one request a second, so requests queue; a drive needs about one for every 12 km.
import { measure } from './directions.js';

const URL_ = 'https://valhalla1.openstreetmap.de/trace_attributes', CHUNK = 12000;
let last = 0;
/** Limits along a line of [lon, lat]: [{ from, to, limit }] in metres from its start. 0 means none is mapped. */
async function ask(coords) {
  const wait = last + 1200 - Date.now(); last = Math.max(Date.now(), last + 1200); if (wait > 0) await new Promise(r => setTimeout(r, wait));
  const body = JSON.stringify({ shape: coords.map(([lon, lat]) => ({ lon: +lon.toFixed(6), lat: +lat.toFixed(6) })), costing: 'auto', shape_match: 'map_snap', filters: { attributes: ['edge.speed_limit', 'edge.length'], action: 'include' } });
  const r = await fetch(URL_, { method: 'POST', body, signal: AbortSignal.timeout(15e3) }); if (!r.ok) throw new Error(`limits: HTTP ${r.status}`);
  const { edges = [] } = await r.json(), sum = edges.reduce((a, e) => a + e.length, 0), total = measure(coords).at(-1), out = []; let at = 0;
  for (const e of edges) { const to = at + e.length / sum * total, v = e.speed_limit > 0 && e.speed_limit < 200 ? e.speed_limit : 0; if (out.length && out.at(-1).limit === v) out.at(-1).to = to; else out.push({ from: at, to, limit: v }); at = to; }
  return out;
}

/** Keeps the limits ahead on a route loaded. `at(s)` gives the limit at s metres, or 0 when unknown. */
export function routeLimits(coords, cum) {
  let list = [], until = 0, busy = false, again = 0;
  const load = async () => {
    if (busy || until >= cum.at(-1) || Date.now() < again) return; busy = true;
    const from = cum.findLastIndex(c => c <= until), end = cum.findIndex(c => c >= until + CHUNK), to = end < 0 ? cum.length - 1 : Math.max(end, from + 1), start = cum[from];
    try { list.push(...(await ask(coords.slice(from, to + 1))).map(x => ({ from: x.from + start, to: x.to + start, limit: x.limit }))); until = cum[to]; } catch { again = Date.now() + 20e3; }
    busy = false;
  };
  return { at(s) { if (s > until - 3000) load(); return list.findLast(x => x.from <= s && s <= x.to)?.limit || 0; } };
}

/** Without a route: looks up the road from the last few positions, about every 100 m. */
export function trailLimits() {
  let trail = [], limit = 0, known = null, busy = false, again = 0; const gap = (a, b) => measure([a, b])[1];
  return {
    at(p) {
      if (!trail.length || gap(trail.at(-1), p.at) > 12) { trail.push(p.at); if (trail.length > 7) trail.shift(); }
      if (known && gap(known, p.at) > 500) limit = 0;
      if (!busy && trail.length > 2 && Date.now() > again && (!known || gap(known, p.at) > 100)) {
        busy = true; const here = p.at; again = Date.now() + 5000;
        ask([...trail]).then(l => { const v = l.at(-1)?.limit || 0; limit = v < 20 ? 0 : v; known = here;      // under 20 it is nearly always a car park or alley beside the road
          }).catch(() => { again = Date.now() + 20e3; }).finally(() => { busy = false; });
      }
      return limit;
    },
  };
}

/* ---------- warning sound ---------- */
let audio = null;
/** Must first be called from a press, or browsers keep it silent. */
export function readySound() { try { audio ??= new AudioContext(); audio.resume(); } catch { /* no sound */ } }
export function warn() {
  navigator.vibrate?.([120, 80, 120]); if (!audio) return;
  for (const [i, f] of [880, 660].entries()) { const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i * 0.17; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15); o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.16); }
}
