// Directions by car, bike, on foot or by public transport. The form lives in the search box; results show in the panel.
import { $, esc, icon, flyTo, state, t, dist, duration, metres, setSource, EMPTY, collection, point, lineOf, fit, closeCard } from './core.js';
import { net, clock, hhmm, slice, lineBadge, showTrip, pickVehicleOrStop } from './transit.js';
import { plan } from './planner.js';
import { polite } from './router.js';
import { startNav } from './navigate.js';

const PROFILE = { car: 'routed-car', bike: 'routed-bike', foot: 'routed-foot' };
export const trip = { from: null, to: null, by: 'car', routes: [], rides: [], pick: 0, busy: false, failed: false, away: false, leave: '' };
let setMode = () => {};
export const bindModes = f => { setMode = f; };
export const current = () => trip.routes[trip.pick] || null;

/** Start directions with a place already chosen as destination ('to') or start ('from'). */
export function directTo(place, end = 'to') {
  closeCard(true); trip[end] = place; if (end === 'to' && !trip.from && state.me) trip.from = { name: t.myLocation, at: state.me };
  setMode('route'); fillForm();
  if (trip.from && trip.to) run(); else $(trip.from ? '#to' : '#from').focus();
}
export function fillForm() { $('#from').value = trip.from?.name || ''; $('#to').value = trip.to?.name || ''; }

/** Road, cycle or walking routes, best first. `facing` (degrees) keeps a moving car from being sent backwards. */
export async function fetchRoutes(a, b, by, facing = null) {
  const q = new URLSearchParams({ overview: 'full', geometries: 'geojson', steps: 'true', alternatives: 'true' });
  if (facing !== null) q.set('bearings', `${Math.round(facing) % 360},70;`);
  const d = await polite(`${PROFILE[by]}/route/v1/driving/${a};${b}?${q}`);
  if (d.code !== 'Ok') { if (facing !== null) return fetchRoutes(a, b, by); throw new Error(d.code); }
  return d.routes.map(x => ({ coords: x.geometry.coordinates, metres: x.distance, secs: x.duration, steps: x.legs.flatMap(l => l.steps) }));
}

let ticket = 0;
export async function run() {
  if (!trip.from || !trip.to) return;
  const mine = ++ticket;
  Object.assign(trip, { routes: [], rides: [], pick: 0, busy: true, failed: false, away: false }); draw(); render();
  try {
    if (trip.by === 'transit') { const x = await plan(trip.from.at, trip.to.at, leaveAt()); if (mine !== ticket) return; trip.away = !x; trip.rides = x || []; }
    else { const x = await fetchRoutes(trip.from.at, trip.to.at, trip.by); if (mine !== ticket) return; trip.routes = x; }
  } catch (e) { if (mine !== ticket) return; console.error(e); trip.failed = true; }
  trip.busy = false; draw(); render();
  if (current()) fit(current().coords); else if (ride()) fitRide();
}
export function stop() { ticket++; Object.assign(trip, { from: null, to: null, routes: [], rides: [], pick: 0, busy: false, failed: false, away: false }); fillForm(); draw(); }

const fitRide = () => fit([trip.from.at, trip.to.at, ...ride().parts.flatMap(p => p.line ? slice(p.pat, p.i, p.j) : [])]);
const ride = () => trip.rides[trip.pick] || null;
/** Chosen departure in minutes from today's midnight; a time already past means tomorrow. */
function leaveAt() {
  if (!trip.leave) return null;
  const [h, m] = trip.leave.split(':').map(Number), now = clock().min, at = h * 60 + m; return at < now - 1 ? at + 1440 : at;
}

const walked = new Map();
/** Street geometry for the walking parts, fetched only for the journey on screen. */
async function traceWalks(r) {
  await Promise.all(r.parts.filter(p => p.walk && !p.change && metres(...p.from, ...p.to) > 60).map(async p => {
    const k = `${p.from}|${p.to}`;
    if (!walked.has(k)) walked.set(k, fetchRoutes(p.from, p.to, 'foot').then(x => x[0].coords).catch(() => { walked.delete(k); return null; }));
    p.coords = await walked.get(k); if (ride() === r) drawRide(r);
  }));
}
function drawRide(r) {
  setSource('trip', r ? collection(r.parts.flatMap(p => p.walk ? (p.change ? [] : [lineOf(p.coords ? [p.from, ...p.coords, p.to] : [p.from, p.to], { walk: true })])
    : [lineOf(slice(p.pat, p.i, p.j), { c: p.line.c }), point(...net.stops[p.a].slice(1, 3), { c: p.line.c, name: p.from }), point(...net.stops[p.b].slice(1, 3), { c: p.line.c, name: p.to })])) : EMPTY);
}
function draw() {
  setSource('route', current() ? lineOf(current().coords) : EMPTY);
  setSource('alts', collection(trip.routes.map((r, i) => lineOf(r.coords, { i })).filter((_, i) => i !== trip.pick)));
  const r = ride(); drawRide(r); showTrip(r?.legs); if (r) traceWalks(r);
}
/** A new plan found while travelling. */
export function adoptRides(list) { trip.rides = list; trip.pick = 0; draw(); }
export function choose(i) { trip.pick = +i; draw(); render(); }

export function stepText({ maneuver: m, name, ref }) {
  const s = t.steps, road = name || ref || '', side = m.modifier || 'straight', on = road ? ` ${s.via} ${road}` : '';
  switch (m.type) {
    case 'depart': return s.depart + on;
    case 'arrive': return s.arrive;
    case 'roundabout': case 'rotary': return s.round(m.exit || 1) + on;
    case 'fork': return (side.includes('left') ? s.keepleft : side.includes('right') ? s.keepright : s.straight) + on;
    case 'merge': return s.merge + on;
    case 'on ramp': return s.on + (road ? ` ${road}` : '');
    case 'off ramp': return s.off + on;
    default: return (s[side] || s.straight) + on;
  }
}
export const arrow = m => ({ left: 'left', 'sharp left': 'left', 'slight left': 'left', right: 'right', 'sharp right': 'right', 'slight right': 'right', uturn: 'uturn' }[m.modifier] && !/depart|arrive|roundabout|rotary/.test(m.type) ? ({ left: 'left', right: 'right', uturn: 'uturn' })[m.modifier.replace(/sharp |slight /, '')] : /roundabout|rotary/.test(m.type) ? 'round' : m.type === 'arrive' ? 'flag' : 'up');

/** Steps worth showing: small renames and roundabout exits add nothing. */
export const plainSteps = steps => steps.filter(s => !(s.maneuver.type === 'new name' && s.distance < 80) && !/^exit/.test(s.maneuver.type));

function render() {
  const el = $('#v-route'), r = current();
  document.querySelectorAll('#by button').forEach(b => { b.setAttribute('aria-pressed', b.dataset.by === trip.by); b.lastElementChild.textContent = t[b.dataset.by === 'transit' ? 'byTransit' : b.dataset.by]; });
  if (trip.by === 'transit') return renderRides(el);
  if (trip.busy) { el.innerHTML = `<div class="hint">${t.routing}</div>`; return; }
  if (trip.failed) { el.innerHTML = `<div class="hint">${t.routeFail}<button class="btn" data-a="again">${t.retry}</button></div>`; return; }
  if (!r) { el.innerHTML = `<div class="hint">${t.routeHint}<button class="btn" data-a="free">${icon('locate')}${t.freeDrive}</button></div>`; return; }
  const eta = new Date(Date.now() + r.secs * 1000).toLocaleTimeString(state.lang === 'ro' ? 'ro-RO' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
  const steps = plainSteps(r.steps);
  el.innerHTML = `${trip.routes.length > 1 ? `<div class="opts">${trip.routes.map((x, i) => `<button data-opt="${i}" aria-pressed="${i === trip.pick}">${duration(x.secs)}<small>${dist(x.metres)}</small></button>`).join('')}</div>` : ''}
    <div class="sum"><b>${duration(r.secs)}</b><span>${dist(r.metres)}, ${t.arrive} ${eta}</span>${trip.by === 'car' ? `<small>${t.noTraffic}</small>` : ''}</div>
    <div class="acts"><button class="act main" data-a="nav">${icon('locate')}${t.startNav}</button><button class="act" data-a="preview">${icon('play')}${t.preview}</button>${trip.by === 'car' ? `<button class="act wide" data-a="fuel">${icon('pump')}${t.fuelAlong}</button>` : ''}</div>
    <ol class="rows">${steps.map((s, i) => `<li><button class="line step" data-at="${s.maneuver.location}">${icon(arrow(s.maneuver))}<span><b>${esc(stepText(s))}</b>${s.distance ? `<small>${dist(s.distance)}</small>` : ''}</span></button></li>`).join('')}</ol>`;
}
const inDays = m => m >= 1440 ? ` (${t.tomorrow})` : '';
function renderRides(el) {
  const r = ride(), when = `<label class="leave"><span>${t.leaveAt}</span><input type="time" value="${trip.leave}">${trip.leave ? `<button data-a="now">${t.leaveNow}</button>` : ''}</label>`;
  const mins = x => duration((x.arr - x.dep) * 60), n = m => Math.max(1, Math.round(m));
  let body;
  if (trip.busy) body = `<div class="hint">${t.routing}</div>`;
  else if (trip.failed) body = `<div class="hint">${t.transitFail}<button class="btn" data-a="again">${t.retry}</button></div>`;
  else if (trip.away) body = `<div class="hint">${t.awayFromCity}</div>`;
  else if (!r) body = `<div class="hint">${trip.from && trip.to ? t.noRide : t.routeHint}</div>`;
  else {
    const chain = x => x.legs.length ? x.legs.map(l => lineBadge(l.line)).join(icon('next')) : `${icon('foot')}${t.foot}`;
    body = `<ol class="rides">${trip.rides.map((x, i) => `<li><button data-opt="${i}" aria-pressed="${i === trip.pick}"><span class="lbs">${chain(x)}</span><b>${mins(x)}</b><small>${hhmm(x.dep)} – ${hhmm(x.arr)}${inDays(x.dep)}, ${t.walkMin(n(x.walk))}</small></button></li>`).join('')}</ol>
      <div class="acts"><button class="act main" data-a="nav">${icon('locate')}${t.startNav}</button><button class="act" data-a="preview">${icon('play')}${t.preview}</button></div>
      <ol class="legs">${r.parts.map((p, i) => {
        if (!p.walk) return `<li style="--c:${p.line.c}"><div><time${p.live ? ' class="is-live"' : ''}>${hhmm(p.dep)}</time><b>${esc(p.from)}</b></div><p>${lineBadge(p.line)} ${t.towards} ${esc(p.h)}, ${t.ride(p.stops)}</p><div><time>${hhmm(p.arr)}</time><b>${esc(p.to)}</b></div></li>`;
        if (p.change) return `<li class="chg">${t.change} ${esc(p.name)}, ${t.waitMin(n(p.wait))}</li>`;
        const end = i === r.parts.length - 1; return `<li class="chg">${icon('foot')}${t.walkTo(n(p.min), end ? trip.to.name : p.name).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)}</li>`;
      }).join('')}</ol>${r.legs.some(l => l.live) ? `<p class="d-when"><span class="live">${t.liveShort}</span></p>` : ''}<p class="d-when note">${t.transitNote}</p>`;
  }
  el.innerHTML = when + body;
}
$('#v-route').addEventListener('change', e => { if (e.target.type === 'time') { trip.leave = e.target.value; render(); run(); } });
$('#v-route').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.opt) choose(b.dataset.opt);
  if (b.dataset.a === 'nav' || b.dataset.a === 'preview') startNav(current() || ride(), trip.by, b.dataset.a === 'preview');
  if (b.dataset.a === 'free') startNav(null, trip.by);
  if (b.dataset.a === 'now') { trip.leave = ''; run(); }
  if (b.dataset.a === 'again') run();
  if (b.dataset.a === 'fuel') setMode('fuel');
  if (b.dataset.at) flyTo(b.dataset.at.split(',').map(Number), 16.5);
});
$('#by').addEventListener('click', e => { const b = e.target.closest('[data-by]'); if (b) { trip.by = b.dataset.by; render(); run(); if (state.mode === 'fuel') setMode('route'); } });

/** Cumulative distance along a line. */
export function measure(c) { const cum = [0]; for (let i = 1; i < c.length; i++) cum.push(cum[i - 1] + metres(...c[i - 1], ...c[i])); return cum; }

export const directions = {
  enter() { draw(); render(); }, leave() { showTrip(null); setSource('trip', EMPTY); }, move() {}, idle() {}, render, layers: ['veh', 'veh-dot', 'alt'],
  pick(f) { if (f.properties.i !== undefined) choose(f.properties.i); else pickVehicleOrStop(f); },
};
// Leaving navigation brings back the planned route.
document.addEventListener('navended', () => { draw(); render(); if (current()) fit(current().coords); else if (ride()) fitRide(); });
