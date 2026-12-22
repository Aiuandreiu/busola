// Turn-by-turn navigation: follows the GPS along a route, announces turns, and finds a new route after a wrong turn.
// With no route it is a plain moving map. "Preview" drives the same code with a simulated position.
import * as maplibregl from '../vendor/maplibre/maplibre-gl.mjs';
import { $, esc, icon, map, mem, state, t, dist, duration, metres, setSource, EMPTY, point, lineOf, fit, toast, raise } from './core.js';
import { trip, fetchRoutes, measure, stepText, arrow, plainSteps, adoptRides } from './directions.js';
import { createRide, step, skip, expected } from './ride.js';
import { plan } from './planner.js';
import { hhmm, lineBadge, slice } from './transit.js';
import { routeLimits, trailLimits, readySound, warn } from './limits.js';
import { showScene, sceneRoute, sceneAt, roadAt } from './scene.js';

const HOW = {
  car: { zoom: 17.5, near3d: 19, pitch: 65, off: 45, near: 7, far: 26, arrive: 30 },       // off, arrive: metres; near, far: seconds before a turn
  bike: { zoom: 17.6, near3d: 18.8, pitch: 61, off: 35, near: 7, far: 25, arrive: 20 },
  foot: { zoom: 18, near3d: 19, pitch: 58, off: 30, near: 9, far: 0, arrive: 15 },
  transit: { pitch: 45 },
};
let nav = null;
export const navigating = () => !!nav;

function use(route) {
  const cum = measure(route.coords), total = cum.at(-1), scale = total / (route.steps.reduce((a, s) => a + s.distance, 0) || 1), keep = new Set(plainSteps(route.steps));
  let at = 0, left = route.steps.reduce((a, s) => a + s.duration, 0); const marks = [];
  for (const s of route.steps) { marks.push({ at, step: s, left, show: keep.has(s), said: 0 }); at += s.distance * scale; left -= s.duration; }
  Object.assign(nav, { route, cum, total, marks, s: 0, shown: 0, seg: 1, off: 0, limits: nav.by === 'car' ? routeLimits(route.coords, cum) : null });
  setSource('alts', EMPTY); setSource('route', lineOf(route.coords)); sceneRoute(route.coords, route.steps);
}
const spotAt = s => {
  const { cum, route: { coords: c } } = nav; let lo = 1, hi = cum.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < s) lo = m + 1; else hi = m; }
  const u = Math.max(0, Math.min(1, (s - cum[lo - 1]) / ((cum[lo] - cum[lo - 1]) || 1)));
  return { at: [c[lo - 1][0] + (c[lo][0] - c[lo - 1][0]) * u, c[lo - 1][1] + (c[lo][1] - c[lo - 1][1]) * u], i: lo };
};
const heading = (a, b) => (Math.atan2((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]) * 180 / Math.PI + 360) % 360;
const turnTo = (a, b, k) => a + (((b - a + 540) % 360) - 180) * k;

/** Nearest point of the route: first close to where we were, then anywhere. */
function snap([lon, lat], reach) {
  const { cum, route: { coords: c }, s } = nav, kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 111320;
  const look = (from, to) => {
    let d = Infinity, at = 0;
    for (let i = 1; i < c.length; i++) {
      if (cum[i] < from || cum[i - 1] > to) continue;
      const ax = (c[i - 1][0] - lon) * kx, ay = (c[i - 1][1] - lat) * ky, dx = (c[i][0] - c[i - 1][0]) * kx, dy = (c[i][1] - c[i - 1][1]) * ky, l = dx * dx + dy * dy;
      const u = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0, e = Math.hypot(ax + u * dx, ay + u * dy);
      if (e < d) { d = e; at = cum[i - 1] + u * (cum[i] - cum[i - 1]); }
    }
    return { d, at };
  };
  const near = look(s - 60, s + 400); return near.d <= reach ? near : look(0, Infinity);
}

/* ---------- position updates, about once a second ---------- */
async function onFix(p) {
  if (!nav) return;
  const old = nav.fix, how = HOW[nav.by];
  const moved = old ? metres(...old.at, ...p.at) : 0;
  if (nav.ride) { nav.fix = p; state.me = p.at; return rideTick(); }
  p.dir = p.heading ?? (moved > 4 ? heading(old.at, p.at) : old?.dir ?? null);
  nav.fix = p; state.me = p.at;
  if (nav.route && !nav.done) {
    const reach = Math.min(90, Math.max(how.off, (p.accuracy || 0) * 1.2)), hit = snap(p.at, reach);
    if (hit.d <= reach) { nav.off = 0; if (!old) nav.shown = hit.at; nav.s = hit.at; }
    else if (++nav.off >= 3 || !old) return reroute(p);
    if (nav.total - nav.s < how.arrive) { nav.done = true; say(t.steps.arrive); }
    else announce(p);
    setSource('route', lineOf([spotAt(nav.s).at, ...nav.route.coords.slice(spotAt(nav.s).i)]));
  }
  speedCheck(p); hud(); wake();
}
/** Finds the limit here and warns once when it is passed, then again every half minute while it lasts. */
function speedCheck(p) {
  if (nav.by !== 'car') return;
  const s = nav.route && !nav.off ? nav.s : null, limit = nav.limit = s === null ? (nav.trail ??= trailLimits()).at(p) : nav.limits.at(s) || roadAt(s)?.speed || 0;
  const fast = limit > 0 && (p.speed || 0) * 3.6 > limit + 5; nav.fast = fast ? (nav.limitWas === limit ? nav.fast || 0 : 0) + 1 : 0; nav.limitWas = limit;
  if (nav.fast < 2 || (nav.warned?.limit === limit && Date.now() - nav.warned.at < 30e3)) return;
  nav.warned = { limit, at: Date.now() }; if (nav.quiet) return;
  warn(); if (!('speechSynthesis' in window) || !speechSynthesis.speaking) setTimeout(() => say(t.tooFast(limit)), 450);      // never talks over a turn
}
async function reroute(p) {
  if (nav.busy || Date.now() - (nav.tried || 0) < 8000) return hud();
  nav.busy = true; nav.tried = Date.now(); hud(); const mine = nav;
  try {
    const [r] = await fetchRoutes(p.at, nav.goal.at, nav.by, p.speed > 2 ? p.dir : null);
    if (nav !== mine) return;
    use(r); const hit = snap(p.at, 60); nav.s = nav.shown = hit.at; say(t.rerouted);
  } catch { /* tried again after the pause */ }
  if (nav === mine) { nav.busy = false; hud(); wake(); }
}
const nextMark = () => nav.marks.find((m, i) => i && m.show && m.at > nav.s + 2);
function announce(p) {
  const m = nextMark(); if (!m) return;
  const how = HOW[nav.by], v = Math.max(p.speed || 0, nav.by === 'car' ? 6 : 1.2), gap = m.at - nav.s;
  if (gap < Math.max(v * how.near, nav.by === 'foot' ? 15 : 35)) { if (m.said < 2) { m.said = 2; say(stepText(m.step)); } }
  else if (how.far && gap < Math.max(200, v * how.far) && m.said < 1) { m.said = 1; say(`${t.inDistance(gap)}, ${stepText(m.step).replace(/^./, c => c.toLowerCase())}`); }
}
function say(text) {
  if (!nav || nav.quiet || !('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text); u.lang = state.lang === 'ro' ? 'ro-RO' : 'en-GB';
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}

/* ---------- camera, every frame ---------- */
function frame(time) {
  if (!nav) return;
  nav.raf = requestAnimationFrame(frame);
  const dt = Math.min(0.1, (time - (nav.time || time)) / 1000), p = nav.fix; nav.time = time;
  if (nav.ride ? !nav.pos : !p) return;
  const age = p ? Math.min(2, (performance.now() - p.got) / 1000) : 0, k = Math.min(1, dt * 3); let at, dir;
  if (nav.ride) { const q = nav.at || nav.pos; at = [q[0] + (nav.pos[0] - q[0]) * k, q[1] + (nav.pos[1] - q[1]) * k]; dir = 0; }
  else if (nav.route && !nav.off) {
    nav.shown += (Math.min(nav.total, nav.s + (nav.done ? 0 : (p.speed || 0) * (p.rate || 1) * age)) - nav.shown) * k;
    at = spotAt(nav.shown).at; const ahead = spotAt(Math.min(nav.total, nav.shown + 14)).at, back = spotAt(Math.max(0, nav.shown - 4)).at; dir = heading(back, ahead);
  } else { const q = nav.at || p.at; at = [q[0] + (p.at[0] - q[0]) * k, q[1] + (p.at[1] - q[1]) * k]; dir = p.dir ?? nav.dir ?? 0; }
  nav.dir = nav.dir === undefined ? dir : turnTo(nav.dir, dir, k);
  if (nav.at && Math.abs(at[0] - nav.at[0]) + Math.abs(at[1] - nav.at[1]) < 2e-7 && Math.abs(nav.dir - nav.drawn) < 0.1 && !nav.moveCamera) return;
  nav.at = at; nav.drawn = nav.dir; nav.moveCamera = false;
  nav.puck.setLngLat(at).setRotation(nav.dir);
  if (nav.ride) sceneAt(at, 0, null, false); else sceneAt(at, nav.dir, nav.route && !nav.off ? nav.shown : null);
  if (nav.follow && !nav.held) {
    const how = HOW[nav.by], zoom = nav.ride ? { walk: 17, wait: 16.5, ride: 15.2 }[nav.now?.kind] || 17 : (nav.tilt ? how.near3d : how.zoom) - (nav.by === 'car' ? Math.min(nav.tilt ? 1.8 : 1.2, (p.speed || 0) / 16) : 0);
    const pitch = nav.tilt ? how.pitch : 0;
    nav.zoom = nav.zoom === undefined ? zoom : nav.zoom + (zoom - nav.zoom) * k;
    nav.pitch = nav.pitch === undefined ? pitch : Math.abs(pitch - nav.pitch) < 0.3 ? pitch : nav.pitch + (pitch - nav.pitch) * k;
    if (nav.pitch !== pitch || Math.abs(zoom - nav.zoom) > 0.01) nav.moveCamera = true;
    map.jumpTo({ center: at, bearing: nav.dir, pitch: nav.pitch, zoom: nav.zoom });
  }
}
function follow(on) {
  if (!nav) return;
  nav.follow = on; nav.zoom = nav.pitch = undefined; nav.moveCamera = true; $('#nav-centre').hidden = on;
  map.setPadding(on ? { top: nav.ride ? 60 : Math.round(innerHeight * 0.36), bottom: 0, left: 0, right: 0 } : { top: 0, bottom: 0, left: 0, right: 0 });
}
// A drag or wheel lets go of the camera; a simple tap does not.
let press = null;
map.getCanvasContainer().addEventListener('pointerdown', e => { if (nav) { nav.held = true; press = [e.clientX, e.clientY]; } });
addEventListener('pointerup', e => { if (nav?.held) { nav.held = false; nav.moveCamera = true; if (press && Math.hypot(e.clientX - press[0], e.clientY - press[1]) > 8) follow(false); press = null; } });
addEventListener('pointercancel', () => { if (nav?.held) { nav.held = false; follow(false); } });
map.getCanvasContainer().addEventListener('wheel', () => { if (nav?.follow) follow(false); }, { passive: true });

/* ---------- public transport ---------- */
const goodFix = () => nav.fix && performance.now() - nav.fix.got < 20e3 && (nav.fix.accuracy || 0) <= 120 ? nav.fix : null;
/** Minutes from the midnight the journey was planned on, so a trip can run past midnight. */
const minuteNow = () => nav.virtual ?? nav.ride.j.base + Date.now() / 60000;
function rideTick() {
  if (!nav?.ride) return;
  const now = minuteNow(), fix = goodFix(), s = nav.now = step(nav.ride, fix, now), { p } = s, r = nav.ride;
  // Underground, or before the first GPS signal, the dot moves where the timetable puts it.
  nav.pos = fix && !(s.kind === 'ride' && p.line.k === 'metro') ? fix.at : expected(r, now).at;
  if (s.missed && !nav.preview) replan(fix); else {
    const key = `${r.i}${s.kind}`;
    if (key !== r.told) { r.told = key; say(s.kind === 'walk' ? t.walkOnly(p.name ?? nav.goal.name) : s.kind === 'wait' ? t.take(p.line.n, p.h) : s.kind === 'ride' ? t.getOff(p.to) : t.steps.arrive); }
    if (s.kind === 'ride' && s.stops === 1 && !r.warned) { r.warned = true; if (p.stops > 1) { say(t.getOffNext(p.to)); navigator.vibrate?.([200, 100, 200]); } }
  }
  rideHud(s, now); wake();
}
async function replan(fix) {
  if (nav.busy || !fix || Date.now() - (nav.tried || 0) < 15e3) return;
  nav.busy = true; nav.tried = Date.now(); const mine = nav;
  try {
    const list = await plan(fix.at, nav.goal.at); if (nav !== mine) return;
    if (list?.length) { adoptRides(list); nav.ride = createRide(list[0], false); say(t.rerouted); }
  } catch (e) { console.error(e); }
  if (nav === mine) { nav.busy = false; rideTick(); }
}
function rideHud(s, now) {
  const inMin = m => m < 1 ? t.now : m < 60 ? t.inMin(Math.floor(m)) : hhmm(now + m), { p, next } = s;
  const show = (i, big, text, small = '') => `${icon(i)}<div><b>${big}</b><p>${text}</p>${small ? `<small>${small}</small>` : ''}</div>`;
  const take = (l, dep) => `${lineBadge(l.line)} ${t.towards} ${esc(l.h)}, ${dep > now + 0.5 ? inMin(dep - now) : t.now}`;
  $('#nav-top').innerHTML = (nav.busy ? `${icon('route')}<p>${t.rerouting}</p>`
    : s.kind === 'done' ? `${icon('flag')}<p>${t.steps.arrive}</p>`
    : s.kind === 'walk' ? show('foot', s.early > 2 ? `${t.leaveAt} ${hhmm(now + s.early)}` : s.left !== null ? dist(Math.max(10, s.left)) : `${Math.max(1, Math.round(p.min))} ${t.min}`, esc(t.walkOnly(next ? p.name : nav.goal.name)), next ? take(next, s.dep) : '')
    : s.kind === 'wait' ? show('bus', inMin(s.dep - now), `${lineBadge(p.line)} ${t.towards} ${esc(p.h)}`, esc(t.from + ': ' + p.from))
    : show('bus', t.ride(s.stops), esc(t.getOff(p.to)), s.stops > 1 ? esc(t.nextStop(s.nextStop)) : ''))
    + (s.kind === 'done' || nav.busy ? '' : `<button id="nav-skip" aria-label="${t.nextStep}" title="${t.nextStep}">${icon('next')}</button>`);
  $('#nav-top').hidden = false;
  $('#nav-left').innerHTML = s.kind === 'done' ? `<b>${esc(nav.goal.name)}</b>` : `<b>${duration(Math.max(1, s.arr - now) * 60)}</b><span>${t.arrive} ${hhmm(s.arr)}</span>`;
}
$('#nav-top').addEventListener('click', e => { if (nav?.ride && e.target.closest('#nav-skip')) { skip(nav.ride); rideTick(); } });

/* ---------- display ---------- */
/** Which lanes lead to the next turn, shown once it is near. */
function lanes(m) {
  const list = m.step.intersections?.[0]?.lanes; if (nav.by !== 'car' || !list || list.length < 2 || m.at - nav.s > 700 || list.every(l => l.valid)) return '';
  const turn = i => /uturn/.test(i) ? 'uturn' : /left/.test(i) ? 'left' : /right/.test(i) ? 'right' : 'straight', want = turn(m.step.maneuver.modifier || '');
  return `<div class="lanes" role="img" aria-label="${t.lanes}">${list.map(l => { const ways = l.indications.map(turn); return `<i class="${l.valid ? 'on' : ''}">${icon({ left: 'left', right: 'right', uturn: 'uturn' }[l.valid && ways.includes(want) ? want : ways[0]] || 'up')}</i>`; }).join('')}</div>`;
}
function hud() {
  if (nav.ride) return rideTick();
  const top = $('#nav-top'), p = nav.fix, m = nav.route && nextMark();
  if (!p) top.innerHTML = `<p>${t.gpsWait}</p>`;
  else if (nav.busy || nav.off >= 3) top.innerHTML = `${icon('route')}<p>${t.rerouting}</p>`;
  else if (nav.done) top.innerHTML = `${icon('flag')}<p>${t.steps.arrive}</p>`;
  else if (m) {
    const after = nav.marks.slice(nav.marks.indexOf(m) + 1).find(x => x.show), close = after && after.at - m.at < (nav.by === 'car' ? 180 : 50);
    top.innerHTML = `${icon(arrow(m.step.maneuver))}<div><b>${dist(Math.max(10, m.at - nav.s))}</b><p>${esc(stepText(m.step))}</p>${lanes(m)}</div>${close ? `<span>${t.then}${icon(arrow(after.step.maneuver))}</span>` : ''}`;
  }
  top.hidden = !!p && !nav.route;
  $('#nav-speed').innerHTML = `<b>${Math.round((p?.speed || 0) * 3.6)}</b>km/h`;
  const limit = nav.by === 'car' && p ? nav.limit : 0; $('#nav-limit').hidden = !limit; $('#nav-limit').textContent = limit || ''; for (const id of ['limit', 'speed']) $(`#nav-${id}`).classList.toggle('over', !!nav.fast); $('#nav-limit').setAttribute('aria-label', limit ? `${t.limit} ${limit}` : '');
  let left = '';
  if (nav.route && p) {
    const i = nav.marks.findLastIndex(x => x.at <= nav.s + 0.1), a = nav.marks[i], b = nav.marks[i + 1], u = b ? (nav.s - a.at) / ((b.at - a.at) || 1) : 1, secs = a.left - (a.left - (b?.left ?? 0)) * u;
    const eta = new Date(Date.now() + secs * 1000).toLocaleTimeString(state.lang === 'ro' ? 'ro-RO' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
    left = nav.done ? `<b>${esc(nav.goal.name)}</b>` : `<b>${duration(secs)}</b><span>${dist(nav.total - nav.s)} · ${eta}</span>`;
  }
  $('#nav-left').innerHTML = left || `<b>${nav.route ? '' : t.freeShort}</b>`;
}
function buttons() {
  $('#nav-end').innerHTML = icon('close'); $('#nav-voice').innerHTML = icon(nav.quiet ? 'mute' : 'voice'); $('#nav-all').innerHTML = icon('route'); $('#nav-centre').innerHTML = `${icon('locate')}${t.recentre}`;
  for (const [id, k] of [['end', 'endNav'], ['voice', 'voice'], ['all', 'overview']]) { $(`#nav-${id}`).title = t[k]; $(`#nav-${id}`).setAttribute('aria-label', t[k]); }
  $('#nav-voice').setAttribute('aria-pressed', !nav.quiet); $('#nav-all').hidden = !nav.route && !nav.ride;
  nav.puck.getElement().classList.toggle('gone', nav.tilt && !nav.ride);      // the 3D scene draws its own marker
  $('#nav-tilt').textContent = nav.tilt ? '2D' : '3D'; $('#nav-tilt').title = t.tilt; $('#nav-tilt').setAttribute('aria-pressed', nav.tilt); $('#nav-speed').hidden = !!nav.ride;
}

/** route: from directions, a transit journey when by is 'transit', or null for a moving map with no destination.
    preview: simulate the trip. */
export function startNav(route, by, preview = false) {
  if (nav) stopNav(); readySound();
  if (!preview && !navigator.geolocation) return toast(t.locateFail);
  const el = document.createElement('div'); el.className = 'puck'; el.innerHTML = '<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#fff"/><path d="M24 7l12 30-12-6-12 6z" fill="#1d5fc4"/></svg>';
  nav = { by, goal: trip.to, quiet: mem.get('quiet', false), tilt: mem.get('nav3d', false), off: 0, s: 0, preview, puck: new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat(route?.coords?.[0] || map.getCenter()).addTo(map) };
  const ride = by === 'transit' ? route : null;
  if (ride) { nav.ride = createRide(ride, preview); el.classList.add('spot'); el.innerHTML = ''; nav.timer = setInterval(rideTick, 1000); if (preview) nav.virtual = ride.dep; }
  else if (route) use(route);
  document.body.classList.add('nav'); $('#nav').hidden = false; setSource('me', EMPTY); if (!route || ride) sceneRoute(null); showScene(nav.tilt); buttons(); hud(); follow(true);
  if (route && !ride) say(stepText(route.steps[0]));                   // also unlocks speech on phones, which needs a press first
  if (preview && ride) simulateRide();
  else if (preview) simulate();
  else nav.watch = navigator.geolocation.watchPosition(
    ({ coords: c }) => onFix({ at: [c.longitude, c.latitude], speed: c.speed ?? 0, heading: c.speed > 1 && Number.isFinite(c.heading) ? c.heading : null, accuracy: c.accuracy, got: performance.now() }),
    e => { if (!nav || (e.code !== 1 && nav.fix)) return; if (!nav.told) toast(t.locateFail); nav.told = true; if (!nav.ride) stopNav(); }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20e3 });
  nav.raf = requestAnimationFrame(frame); wake();
}
function simulate() {
  const rate = 3; let s = 0;
  const go = () => {
    const i = nav.marks.findLastIndex(m => m.at <= s + 0.1), { step } = nav.marks[i], v = nav.done ? 0 : Math.max(1, step.distance / (step.duration || 1));
    onFix({ at: spotAt(s).at, speed: v, rate, heading: null, accuracy: 5, got: performance.now() });
    s = Math.min(nav.total, s + v * rate);
  };
  go(); nav.timer = setInterval(go, 1000);
}
/** Runs the journey at twelve times the speed, with positions taken from the plan. */
function simulateRide() {
  clearInterval(nav.timer);
  const go = () => { const x = expected(nav.ride, nav.virtual); onFix({ at: x.at, speed: x.speed, accuracy: 5, got: performance.now() }); if (nav && nav.now.kind !== 'done') nav.virtual += 0.2; };
  go(); nav.timer = setInterval(go, 1000);
}
export function stopNav() {
  if (!nav) return;
  const n = nav; if (n.watch !== undefined) navigator.geolocation.clearWatch(n.watch);
  clearInterval(n.timer); cancelAnimationFrame(n.raf); n.puck.remove(); n.lock?.release?.().catch(() => {}); if ('speechSynthesis' in window) speechSynthesis.cancel();
  nav = null; showScene(false); sceneRoute(null); raise(state.threeD); document.body.classList.remove('nav'); $('#nav').hidden = true;
  map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 }); map.jumpTo({ pitch: state.threeD ? 58 : 0, bearing: 0 });
  if (state.me && !n.preview) setSource('me', point(...state.me));
  document.dispatchEvent(new Event('navended'));
}
/** Keep the screen on. Browsers drop the lock when the tab is hidden, so it is asked for again. */
async function wake() {
  if (!nav || nav.asking || (nav.lock && !nav.lock.released) || document.hidden || !navigator.wakeLock) return;
  const mine = nav; mine.asking = true;
  try { const lock = await navigator.wakeLock.request('screen'); if (nav === mine) mine.lock = lock; else lock.release(); } catch { /* low battery or not allowed */ }
  mine.asking = false;
}
$('#nav-end').addEventListener('click', stopNav);
$('#nav-centre').addEventListener('click', () => follow(true));
$('#nav-voice').addEventListener('click', () => { nav.quiet = !nav.quiet; mem.set('quiet', nav.quiet); if (nav.quiet) speechSynthesis?.cancel(); buttons(); });
$('#nav-tilt').addEventListener('click', () => { nav.tilt = !nav.tilt; mem.set('nav3d', nav.tilt); nav.moveCamera = true; showScene(nav.tilt); buttons(); if (!nav.follow) map.easeTo({ pitch: nav.tilt ? HOW[nav.by].pitch : 0 }); });
$('#nav-all').addEventListener('click', () => {
  follow(false); map.jumpTo({ pitch: 0, bearing: 0 });
  if (nav.ride) return fit(nav.ride.j.parts.flatMap(p => p.walk ? [p.from, p.to] : slice(p.pat, p.i, p.j)), 60);
  fit([nav.at || nav.route.coords[0], ...nav.route.coords.slice(spotAt(nav.s).i)], 60);
});
