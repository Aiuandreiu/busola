// Guidance along a public transport journey: walk to the stop, wait, ride, get off, change, arrive. Pure logic: it is given
// a position (or none, as in the metro) and the time, and says what the traveller should be doing.
import { metres } from './core.js';
import { net, shapeOf, along, metreAt, minuteAt, delayNow } from './timetable.js';

const spot = s => net.stops[s].slice(1, 3);
export const createRide = (j, preview) => ({ j, i: 0, on: false, preview, told: '', warned: false });
/** Minutes behind the timetable: live when known, otherwise as planned. */
const late = (r, l) => (r.preview ? null : delayNow(l.key)) ?? l.late;
const depOf = (r, l) => l.start + l.prof[l.i + 1] + late(r, l), arrOf = (r, l) => l.start + l.prof[l.j + 1] + late(r, l);

/** Where the plan puts the traveller at a given minute. Used by the preview and when there is no GPS. */
export function expected(r, now) {
  const { parts } = r.j; let from = r.j.dep;
  for (const [k, p] of parts.entries()) {
    const next = parts[k + 1];
    if (!p.walk) {
      const e = now - p.start - late(r, p);
      if (e < p.prof[p.j + 1]) return { at: along(p.pat, metreAt(p, Math.max(p.prof[p.i + 1], e))), speed: 8 };
      from = arrOf(r, p); continue;
    }
    if (next && now >= depOf(r, next)) continue;
    const u = Math.max(0, Math.min(1, (now - from) / (p.min || 1))), c = p.coords ? [p.from, ...p.coords, p.to] : [p.from, p.to], cum = [0];
    for (let i = 1; i < c.length; i++) cum.push(cum[i - 1] + metres(...c[i - 1], ...c[i]));
    const m = cum.at(-1) * u; let i = 1; while (i < c.length - 1 && cum[i] < m) i++;
    const v = Math.min(1, (m - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1));
    return { at: [c[i - 1][0] + (c[i][0] - c[i - 1][0]) * v, c[i - 1][1] + (c[i][1] - c[i - 1][1]) * v], speed: u < 1 ? 1.3 : 0 };
  }
  return { at: parts.at(-1).to, speed: 0 };
}
/** Closest point of the ridden part of the line: { m: metres along the shape, off: metres away }. */
function project(l, [lon, lat]) {
  const { pts, cum } = shapeOf(l.pat), lo = l.pat.m[l.i] - 60, hi = l.pat.m[l.j] + 60, kx = 79480, ky = 111320; let off = Infinity, m = 0;
  for (let i = 1; i < pts.length; i++) {
    if (cum[i] < lo || cum[i - 1] > hi) continue;
    const ax = (pts[i - 1][0] - lon) * kx, ay = (pts[i - 1][1] - lat) * ky, dx = (pts[i][0] - pts[i - 1][0]) * kx, dy = (pts[i][1] - pts[i - 1][1]) * ky, q = dx * dx + dy * dy;
    const u = q ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / q)) : 0, d = Math.hypot(ax + u * dx, ay + u * dy);
    if (d < off) { off = d; m = cum[i - 1] + u * (cum[i] - cum[i - 1]); }
  }
  return { m, off };
}
function walkLeft(p, at) {
  const c = p.coords; if (!c || c.length < 2) return metres(...at, ...p.to) * 1.25;
  let best = Infinity, k = 0; c.forEach((x, i) => { const d = metres(...at, ...x); if (d < best) { best = d; k = i; } });
  let sum = best; for (let i = k + 1; i < c.length; i++) sum += metres(...c[i - 1], ...c[i]);
  return sum;
}
export function skip(r, by = 1) { r.i = Math.max(0, Math.min(r.j.parts.length - 1, r.i + by)); r.on = false; r.warned = false; }

/** fix: { at, speed } or null. Returns what to show: { kind: walk | wait | ride | done, ... , missed, arr }. */
export function step(r, fix, now) {
  const { parts } = r.j, forward = () => { r.i++; r.on = false; r.warned = false; };
  for (let guard = 0; guard <= parts.length * 2; guard++) {
    const p = parts[r.i], next = parts[r.i + 1], rides = parts.slice(r.i).filter(x => !x.walk), lastRide = rides.at(-1);
    const arr = lastRide ? arrOf(r, lastRide) + parts.at(-1).min : now + (fix ? walkLeft(p, fix.at) / 75 : p.min);
    if (p.walk) {
      const near = !next ? 25 : next.line.k === 'metro' ? 110 : 45, d = fix ? metres(...fix.at, ...p.to) : null;
      if (next && (p.change || (fix ? d < near : now >= depOf(r, next) - 0.2))) { forward(); continue; }
      if (!next && (fix ? d < near : now >= (r.done ??= arr))) return { kind: 'done', arr: now };
      const dep = next && depOf(r, next);
      return { kind: 'walk', p, next, left: fix ? walkLeft(p, fix.at) : null, dep, early: r.i === 0 && dep ? dep - p.min - now : 0, missed: !!next && now > dep + 0.7, arr };
    }
    const metro = p.line.k === 'metro', dep = depOf(r, p), hit = fix ? project(p, fix.at) : null;
    if (!r.on) {
      // A bus is boarded once we move along its route; underground there is no signal, so the timetable decides.
      const moving = hit && hit.off < 60 && now > dep - 3 && ((hit.m > p.pat.m[p.i] + 120 && fix.speed > 3) || hit.m > p.pat.m[p.i] + 400);
      if (moving || ((metro || !fix) && now >= dep + 0.3)) r.on = true;
      else return { kind: 'wait', p, dep, missed: !!fix && !metro && now > dep + (metres(...fix.at, ...spot(p.a)) < 80 ? 2.5 : 0.7), arr };
    }
    const seen = hit && hit.off < 150 && (!metro || r.preview), m = seen ? hit.m : metreAt(p, now - p.start - late(r, p));
    if (seen ? m >= p.pat.m[p.j] - 45 : now >= arrOf(r, p)) { forward(); continue; }
    let at = p.i; while (at < p.j - 1 && p.pat.m[at + 1] <= m + 30) at++;
    return { kind: 'ride', p, stops: p.j - at, nextStop: net.groups[p.pat.groups[at + 1]].name, arr: seen && p === lastRide ? now + p.prof[p.j + 1] - minuteAt(p, m) + parts.at(-1).min : arr };
  }
  return { kind: 'done', arr: now };
}
