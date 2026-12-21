// One search box for places (Photon, OpenStreetMap data) and, around Bucharest, transit lines and stops.
import { $, esc, state, t, locate, toast, centre, inside, fit, closeCard } from './core.js';
import { openPlace } from './places.js';
import { trip, run } from './directions.js';
import { BUCHAREST, loadNet, net, plain, openLine, openGroup, lineBadge } from './transit.js';

let setMode = () => {};
export const bindSearch = f => { setMode = f; };

async function photon(q) {
  const [lon, lat] = centre();
  const ask = async extra => {
    const p = new URLSearchParams({ q, lat: lat.toFixed(2), lon: lon.toFixed(2), lang: state.lang === 'ro' ? 'default' : 'en', ...extra });
    const r = await fetch(`https://photon.komoot.io/api/?${p}`, { signal: AbortSignal.timeout(9000) });
    if (!r.ok) throw new Error(r.status);
    return (await r.json()).features;
  };
  // Towns first: a plain nearby search ranks a bus stop called "Brașov" above the city.
  const [towns, places] = await Promise.all([ask({ limit: 3, layer: 'city', zoom: 6, lang: 'default' }), ask({ limit: 8 })]);
  const seen = new Set();
  return [...towns, ...places].map(({ properties: a, geometry: g }, i) => ({
    exact: i < towns.length && plain(a.name || '') === plain(q),
    name: a.name || [a.street, a.housenumber].filter(Boolean).join(' '), at: g.coordinates, box: a.extent,
    sub: [...new Set([a.name && a.street, a.city, a.county, a.state, a.country])].filter(x => x && x !== a.name).join(', '),
  })).filter(f => { const k = `${f.name}|${f.sub}`; return f.name && !seen.has(k) && seen.add(k); }).slice(0, 7);
}
function transitHits(q) {
  if (!net) return [];
  const k = plain(q).replace(/^(linia|line|tramvai(ul)?|tram|autobuz(ul)?|bus|troleibuz(ul)?|metrou?)\s+/, '');
  return [...net.lines.filter(l => plain(l.n) === k).map(l => ({ line: l, name: `${t.kinds[l.k]} ${l.n}`, sub: l.ends.join(' – ') })),
    ...(k.length > 2 ? net.groups.filter(g => g.lines.length && g.key.includes(k)).sort((a, b) => b.metro - a.metro || a.key.indexOf(k) - b.key.indexOf(k) || b.lines.length - a.lines.length).slice(0, 3).map(g => ({ group: g, name: g.name, at: [g.lon, g.lat], sub: '' })) : [])];
}

let found = [], cursor = -1, field = 'q', timer, asked = 0;
const LIST = $('#results');
function show(html) { LIST.innerHTML = html; LIST.hidden = !html; $('#q').setAttribute('aria-expanded', !!html); }
export const hideResults = () => show('');
function draw() {
  show(found.map((f, i) => `<li role="option" data-i="${i}" aria-selected="${i === cursor}">${f.line ? lineBadge(f.line) : ''}${f.group?.metro ? '<span class="m">M</span>' : ''}<span>${esc(f.name)}<small>${f.group ? f.group.lines.slice(0, 8).map(i => lineBadge(net.lines[i])).join('') : esc(f.sub)}</small></span></li>`).join('') || `<li class="msg">${t.noPlace}</li>`);
}
function type(e) {
  field = e.target.id; const q = e.target.value.trim(), mine = ++asked; clearTimeout(timer);
  if (field !== 'q') trip[field] = null;
  if (!q) return show('');
  timer = setTimeout(async () => {
    if (inside(BUCHAREST, ...centre())) await loadNet().catch(() => {});
    const own = transitHits(q).filter(x => field === 'q' || x.at);
    if (mine !== asked) return;
    if (own.length) { found = own; cursor = 0; draw(); }
    if (q.length < 2) return own.length ? null : show('');
    try { const r = await photon(q); if (mine === asked) { found = [...own.filter(x => x.line), ...r.filter(x => x.exact), ...own.filter(x => x.group), ...r.filter(x => !x.exact)]; cursor = found.length ? 0 : -1; draw(); } }
    catch { if (mine === asked && !own.length) show(`<li class="msg">${t.searchFail}</li>`); }
  }, 280);
}
async function pick(f) {
  asked++; show('');
  if (f.me) { try { f = { ...f, at: await locate() }; } catch { return toast(t.locateFail); } }
  const el = $('#' + field);
  if (field !== 'q') {
    el.value = f.name; trip[field] = { name: f.name, at: f.at };
    if (trip.from && trip.to) { el.blur(); if (state.mode !== 'route') await setMode('route'); run(); } else $(trip.from ? '#to' : '#from').focus();
    return;
  }
  el.value = f.name; el.blur(); closeCard(true);
  if (f.line || f.group) { await setMode('transit'); f.line ? openLine(f.line.i) : openGroup(f.group.i); return; }
  if (f.box) { fit([[f.box[0], f.box[1]], [f.box[2], f.box[3]]], 10, 15); if (state.mode === 'places') openPlace(f, false); }
  else openPlace(f);
}
for (const id of ['q', 'from', 'to']) {
  const el = $('#' + id);
  el.addEventListener('input', type);
  el.addEventListener('focus', () => { el.select(); if (field !== id) show(''); field = id; if (id !== 'q' && !el.value) { found = [{ name: t.myLocation, sub: '', me: true }]; cursor = 0; draw(); } });
  el.addEventListener('keydown', e => {
    if (e.key === 'Escape') return show('');
    if (LIST.hidden || !found.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); cursor = (cursor + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length; draw(); }
    if (e.key === 'Enter' && found[cursor]) pick(found[cursor]);
  });
}
LIST.addEventListener('pointerdown', e => { const li = e.target.closest('[data-i]'); if (li) { e.preventDefault(); pick(found[li.dataset.i]); } });
