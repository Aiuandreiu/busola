// Detailed roads drawn inside the map: lanes, bridges, underpasses, tracks. They fade in when zoomed in, anywhere.
// In 3D navigation (`full`) also the route ribbon and position marker, and buildings that hide the road sink away.
import { map, state, raise } from './core.js';
import { Z, UNIT } from './roaddata.js';
import { LOOK, track, treeShape, puckMesh } from './roadmesh.js';

const N = 2 ** Z, tiles = new Map();
const SHOW = 15.4;      // zoom from which detailed roads are drawn
let theme = '', full = false, worker = null, gl = null, prog = null, shapes = null, puck = null, ribbon = null, here = null, route = null, done = 0, lastAsk = '';
const look = () => LOOK[state.theme === 'dark' ? 'dark' : 'light'];
const unit = ([lon, lat]) => [(lon + 180) / 360, 0.5 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / (2 * Math.PI)];

/* ---------- shaders ---------- */
const FRAG = `#version 300 es
precision mediump float; in vec4 c; in float d; uniform float far, alpha; out vec4 o;
void main() { float a = c.a * alpha * (1. - smoothstep(far * .7, far, d)); if (a < .004) discard; o = vec4(c.rgb * a, a); }`;
// Points below the ground can lie past the map's far limit when seen from above; they are kept just inside it.
const VERT = {
  mesh: `#version 300 es
precision highp float; layout(location=0) in vec3 p; layout(location=1) in vec4 k; uniform mat4 m; out vec4 c; out float d;
void main() { gl_Position = m * vec4(p, 1.); gl_Position.z = min(gl_Position.z, gl_Position.w * .99999); d = gl_Position.w; c = k; }`,
  tree: `#version 300 es
precision highp float; layout(location=0) in vec4 p; layout(location=1) in vec4 at; layout(location=2) in vec2 kind; uniform mat4 m; uniform vec3 leaf[3]; uniform vec3 trunk; uniform float pine; out vec4 c; out float d;
void main() { bool hide = kind.x != pine; gl_Position = hide ? vec4(2., 2., 2., 1.) : m * vec4(at.xyz + p.xyz * at.w, 1.); d = gl_Position.w;
  vec3 l = kind.y < .4 ? leaf[0] : kind.y < .7 ? leaf[1] : leaf[2]; if (pine > .5) l *= vec3(.86, .93, .95); c = vec4(min(vec3(1.), (p.w < 0. ? trunk : l) * abs(p.w)), 1.); }`,
  route: `#version 300 es
precision highp float; layout(location=0) in vec3 p; layout(location=1) in vec2 n; layout(location=2) in vec2 s; uniform mat4 m; uniform float half_, from; uniform vec3 tint; out vec4 c; out float d;
void main() { gl_Position = m * vec4(p.xy + n * half_, p.z, 1.); gl_Position.z = min(gl_Position.z, gl_Position.w * .99999); d = gl_Position.w; c = vec4(tint, s.x < from ? 0. : s.y); }`,
};
function compile(vs) {
  const p = gl.createProgram(); for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, FRAG]]) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); gl.attachShader(p, s); }
  gl.linkProgram(p); const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n.replace('[0]', '')] = gl.getUniformLocation(p, n); } return { p, u };
}
const buffer = data => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return b; };
function upload(data) {
  const vao = gl.createVertexArray(), b = buffer(data); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 16, 12); gl.bindVertexArray(null);
  return { vao, buffers: [b], n: data.length / 4 };
}
function uploadTrees(data) {
  const b = buffer(data);
  return shapes.map(s => { const vao = gl.createVertexArray(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, s.b); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, b); for (const [i, size, off] of [[1, 4, 0], [2, 2, 16]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, 24, off); gl.vertexAttribDivisor(i, 1); } gl.bindVertexArray(null); return { vao, buffers: [b], n: s.n, count: data.length / 6 }; });
}
const free = list => { for (const m of list) if (m) { gl.deleteVertexArray(m.vao); m.buffers.forEach(b => gl.deleteBuffer(b)); } };
function setup(_, g) {
  if (gl === g && prog) return; gl = g; prog = Object.fromEntries(Object.entries(VERT).map(([k, v]) => [k, compile(v)]));
  shapes = [false, true].map(c => { const a = treeShape(c); return { b: buffer(a), n: a.length / 4 }; }); puck = null; ribbon = null; tiles.clear(); lastAsk = '';
  setTimeout(browse);
}

/* ---------- drawing ---------- */
/** Map matrix for metres measured from (x, y) in world units, y south, z up. */
function matrix(M, x, y, k) { const o = new Float32Array(16); for (let r = 0; r < 4; r++) { o[r] = M[r] * k; o[4 + r] = M[4 + r] * k; o[8 + r] = M[8 + r] * k; o[12 + r] = M[r] * x + M[4 + r] * y + M[12 + r]; } return o; }
let frame = null;
/** 0 when zoomed out, 1 once detailed roads are fully shown. */
const fade = () => Math.max(0, Math.min(1, (map.getZoom() - SHOW) / 0.4));
function prepare(args) {
  const M = args.defaultProjectionData.mainMatrix, c = map.getCenter(), [x, y] = unit([c.lng, c.lat]), w = M[3] * x + M[7] * y + M[15];
  frame = { M, far: Math.min(w * 9, w + 2600 / 40075016 / Math.cos(c.lat * Math.PI / 180) * 512 * 2 ** map.getZoom()) };
}
const use = (name, m, alpha = 1) => { const { p, u } = prog[name]; gl.useProgram(p); gl.uniformMatrix4fv(u.m, false, m); gl.uniform1f(u.far, frame.far); gl.uniform1f(u.alpha, alpha); return u; };
const mats = () => [...tiles.values()].filter(t => t.flat).map(t => [t, matrix(frame.M, t.x / N, t.y / N, 1 / N / t.size)]);
const draw = m => { if (m?.n) { gl.bindVertexArray(m.vao); gl.drawArrays(gl.TRIANGLES, 0, m.n); } };
const blend = () => { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.CULL_FACE); gl.disable(gl.STENCIL_TEST); gl.colorMask(true, true, true, true); };

const ground = { id: 'scene-ground', type: 'custom', renderingMode: '3d', onAdd: setup, render(g, args) {
  const a = fade(); if (!a || !tiles.size) return; prepare(args); blend(); gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
  const list = mats(), pass = i => { for (const [t, m] of list) { use('mesh', m, a); draw(t.flat[i]); } };
  pass(0); pass(1); pass(2);
  // Underpasses: mark the holes in the depth buffer, then draw what lies below the ground only inside those marks.
  const holes = list.filter(([t]) => t.flat[4].n);
  if (holes.length) {
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.ALWAYS); gl.depthRange(0, 0); for (const [t, m] of holes) { use('mesh', m, a); draw(t.flat[4]); }
    gl.depthMask(false); gl.depthFunc(gl.EQUAL); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(gl.CCW); for (const [t, m] of holes) { use('mesh', m, a); draw(t.flat[5]); }
    gl.disable(gl.CULL_FACE); gl.depthMask(true); gl.depthFunc(gl.ALWAYS); gl.depthRange(1, 1); gl.colorMask(false, false, false, false); for (const [t, m] of holes) { use('mesh', m, a); draw(t.flat[4]); }
    gl.colorMask(true, true, true, true); gl.depthRange(0, 1); gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
  }
  pass(3);
  gl.bindVertexArray(null);
} };
const solid = { id: 'scene-top', type: 'custom', renderingMode: '3d', onAdd: setup, render(g, args) {
  const a = fade(); if (!a) return; prepare(args); blend(); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LEQUAL); gl.enable(gl.POLYGON_OFFSET_FILL);
  const list = mats(), l = look(), rgb = v => v.slice(0, 3).map(x => x / 255);
  for (const [t, m] of list) { use('mesh', m, a); gl.polygonOffset(0, 0); draw(t.raised[0]); draw(t.raised[1]); gl.polygonOffset(-1, -2); draw(t.raised[2]); }
  gl.polygonOffset(0, 0);
  for (const [t, m] of list) if (t.trees) t.trees.forEach((s, i) => { const u = use('tree', m, a); gl.uniform1f(u.pine, i); gl.uniform3fv(u.leaf, l.leaf.flatMap(rgb)); gl.uniform3fv(u.trunk, rgb(l.trunk)); gl.bindVertexArray(s.vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, s.n, s.count); });
  if (full && ribbon) {
    // Never thinner than about nine pixels; parts behind buildings or under bridges stay faintly visible.
    const mpp = 40075016 * Math.cos(map.getCenter().lat * Math.PI / 180) / 512 / 2 ** map.getZoom(), half = Math.max(1.9, 4.5 * mpp), m = matrix(frame.M, ribbon.x, ribbon.y, ribbon.k);
    gl.depthMask(false); gl.polygonOffset(-2, -6);
    for (const [func, alpha] of [[gl.GREATER, 0.28], [gl.LEQUAL, 1]]) { gl.depthFunc(func); for (const [extra, color] of alpha === 1 ? [[0.55, l.routeEdge], [0, l.route]] : [[0, l.route]]) { const u = use('route', m, alpha); gl.uniform1f(u.half_, half + extra * Math.max(1, mpp * 2.2)); gl.uniform1f(u.from, done); gl.uniform3fv(u.tint, rgb(color)); draw(ribbon.mesh); } }
    gl.depthFunc(gl.LEQUAL);
  }
  gl.disable(gl.POLYGON_OFFSET_FILL);
  if (full && here) {
    puck ??= { look: l, mesh: upload(puckMesh(l).data()) }; if (puck.look !== l) { free([puck.mesh]); puck = { look: l, mesh: upload(puckMesh(l).data()) }; }
    const c = map.getCenter(), k = 1 / 40075016.686 / Math.cos(here.at[1] * Math.PI / 180), mpp = 40075016 * Math.cos(c.lat * Math.PI / 180) / 512 / 2 ** map.getZoom(), r = 25 * mpp, a = here.dir * Math.PI / 180, [x, y] = unit(here.at), p = here.shift || [0, 0, 0];
    const B = matrix(frame.M, x + p[0] * k, y + p[1] * k, k), o = new Float32Array(16), C = Math.cos(a) * r, S = Math.sin(a) * r;
    for (let i = 0; i < 4; i++) { o[i] = B[i] * C + B[4 + i] * S; o[4 + i] = -B[i] * S + B[4 + i] * C; o[8 + i] = B[8 + i] * r; o[12 + i] = B[8 + i] * (p[2] + 0.1) + B[12 + i]; }
    gl.disable(gl.DEPTH_TEST); frame.far = 1e12; use('mesh', o); draw(puck.mesh);
  }
  gl.bindVertexArray(null);
} };

/* ---------- route ribbon: follows bridges and keeps to the right-hand carriageway ---------- */
function fitRoute() {
  if (ribbon) { free([ribbon.mesh]); ribbon = null; } if (!route || !gl || route.coords.length < 2) return;
  const lat = route.coords[0][1], K = 40075016.686 * Math.cos(lat * Math.PI / 180), o = unit(route.coords[0]), cells = new Map(), C = 40;
  const box = route.coords.map(c => { const u = unit(c); return [(u[0] - o[0]) * K, (u[1] - o[1]) * K]; });
  for (const t of tiles.values()) for (const w of t.ways || []) {
    const s = K / N / t.size, dx = (t.x / N - o[0]) * K, dy = (t.y / N - o[1]) * K; let last = null;
    for (const p of w.raw) { const q = [p[0] * s + dx, p[1] * s + dy, p[2]]; if (last) { const e = [w, last, q]; for (let x = Math.floor(Math.min(last[0], q[0]) / C); x <= Math.floor(Math.max(last[0], q[0]) / C); x++) for (let y = Math.floor(Math.min(last[1], q[1]) / C); y <= Math.floor(Math.max(last[1], q[1]) / C); y++) { const k = x + '_' + y; cells.has(k) ? cells.get(k).push(e) : cells.set(k, [e]); } } last = q; }
  }
  const find = ([x, y], dir) => { let best = 7, hit = null; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const [w, a, b] of cells.get((Math.floor(x / C) + i) + '_' + (Math.floor(y / C) + j)) || []) {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy); if (!l) continue; const u = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l / l)), d = Math.hypot(a[0] + u * dx - x, a[1] + u * dy - y), turn = Math.abs((dx * dir[0] + dy * dir[1]) / l); if (turn < 0.85) continue;
    const cost = d + (1 - turn) * 8; if (cost < best) { best = cost; hit = { w, h: a[2] + (b[2] - a[2]) * u, off: (a[0] + u * dx - x) * -dir[1] + (a[1] + u * dy - y) * dir[0] + (w.one ? 0 : w.width / 4) }; } } return hit; };
  const pts = [], raw = []; let s = 0; route.info = [];
  for (let i = 0; i < box.length; i++) {
    const a = box[i], b = box[i + 1], l = b ? Math.hypot(b[0] - a[0], b[1] - a[1]) : 0; if (b && l < 0.3) continue;
    const from = b ? a : box[i - 1], to = b || a, L = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1, dir = [(to[0] - from[0]) / L, (to[1] - from[1]) / L], n = b ? Math.max(1, Math.ceil(l / 12)) : 1;
    for (let j = 0; j < n; j++) { const p = b ? [a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n] : a, near = b ? [p[0] + dir[0] * 1.5, p[1] + dir[1] * 1.5] : p, h = find(near, dir); raw.push([p[0], p[1], h?.h ?? null]); pts.push({ s: s + l * j / n, side: h?.off ?? null, seen: h?.w.tunnel ? 0.3 : 1 }); route.info.push(h?.w || null); }
    s += l;
  }
  let o0 = pts.find(p => p.side !== null)?.side || 0; for (const p of pts) { p.side ??= o0; o0 = p.side; }
  let z = 0; for (const p of raw) { p[2] = p[2] ?? z; z = p[2]; }
  const ease = (g, r, set) => { const v = raw.map((_, i) => g(i)); v.forEach((_, i) => { let a = 0, n = 0; for (let j = Math.max(0, i - r); j <= Math.min(v.length - 1, i + r); j++) { a += v[j]; n++; } set(i, a / n); }); };
  ease(i => raw[i][2], 1, (i, v) => { raw[i][2] = v; }); ease(i => pts[i].side, 2, (i, v) => { pts[i].side = v; });
  const rounded = raw.map((p, i) => { const a = raw[Math.max(0, i - 1)], b = raw[Math.min(raw.length - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [p[0] - dy / l * pts[i].side, p[1] + dx / l * pts[i].side, p[2]]; }), t = track(rounded);
  const scale = pts.at(-1).s / t.len, data = new Float32Array((t.p.length - 1) * 42); let k = 0, at = 0;
  const v = (i, d) => { while (at < pts.length - 2 && pts[at + 1].s < t.at[i] * scale) at++; while (at && pts[at].s > t.at[i] * scale) at--; data.set([t.p[i][0], t.p[i][1], t.p[i][2] + 0.12, t.side[i][0] * d, t.side[i][1] * d, t.at[i] * scale, pts[at].seen], k); k += 7; };
  for (let i = 1; i < t.p.length; i++) { v(i - 1, -1); v(i - 1, 1); v(i, 1); v(i - 1, -1); v(i, 1); v(i, -1); }
  const vao = gl.createVertexArray(), b = buffer(data); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, b);
  for (const [i, size, off] of [[0, 3, 0], [1, 2, 12], [2, 2, 20]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, 28, off); } gl.bindVertexArray(null);
  ribbon = { x: o[0], y: o[1], k: 1 / K, mesh: { vao, buffers: [b], n: data.length / 7 }, pts, rounded, raw }; map.triggerRepaint();
}
let fitting = 0; const refit = () => { clearTimeout(fitting); fitting = setTimeout(fitRoute, 120); };
const place = s => { const p = ribbon.pts; let lo = 0, hi = p.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (p[m].s <= s) lo = m; else hi = m - 1; } return lo; };

/* ---------- which tiles to load ---------- */
function need([lon, lat], dir) {
  const [x, y] = unit([lon, lat]), k = 1 / 40075016.686 / Math.cos(lat * Math.PI / 180), a = (dir || 0) * Math.PI / 180, want = new Map();
  for (const [ahead, reach] of [[0, 450], [700, 600], [1500, 500]]) for (const i of [-1, 1]) for (const j of [-1, 1]) { const X = Math.floor((x + (Math.sin(a) * ahead + i * reach) * k) * N), Y = Math.floor((y + (-Math.cos(a) * ahead + j * reach) * k) * N); want.set(`${X}_${Y}`, [X, Y]); }
  focus = [lon, lat]; load(want, [...want.values()].sort((a, b) => Math.hypot(a[0] + 0.5 - x * N, a[1] + 0.5 - y * N) - Math.hypot(b[0] + 0.5 - x * N, b[1] + 0.5 - y * N)));
}
/** Browsing the map: the tiles in view, no farther than 1.8 km. Lane counts are asked for only in the middle, once the map rests. */
let rest = 0, focus = [0, 0];
function browse() {
  if (full || map.getZoom() < SHOW - 0.1) return;
  const c = map.getCenter(), k = 1 / 40075016.686 / Math.cos(c.lat * Math.PI / 180), [x, y] = unit([c.lng, c.lat]), r = 1800 * k, box = map.getCanvas(), w = box.clientWidth, h = box.clientHeight, want = new Map(), top = map.getPitch() > 40 ? h * 0.3 : 0;
  const pts = [[0, top], [w, top], [0, h], [w, h]].map(p => { const q = map.unproject(p), [a, b] = unit([q.lng, q.lat]); return [Math.max(x - r, Math.min(x + r, a)), Math.max(y - r, Math.min(y + r, b))]; }), xs = pts.map(p => p[0] * N), ys = pts.map(p => p[1] * N);
  for (let X = Math.floor(Math.min(...xs)); X <= Math.max(...xs); X++) for (let Y = Math.floor(Math.min(...ys)); Y <= Math.max(...ys); Y++) want.set(`${X}_${Y}`, [X, Y]);
  load(want, []); clearTimeout(rest);
  if (map.getZoom() > 15.9) rest = setTimeout(() => { if (!full) worker?.postMessage({ focus: [c.lng, c.lat], lanes: [...want.values()].sort((a, b) => Math.hypot(a[0] + 0.5 - x * N, a[1] + 0.5 - y * N) - Math.hypot(b[0] + 0.5 - x * N, b[1] + 0.5 - y * N)), ...(map.getZoom() > 16.3 ? { near: [[Math.floor(x * N), Math.floor(y * N)]] } : {}) }); }, 900);
}
const wipe = () => { for (const t of tiles.values()) if (t.flat) free([...t.flat, ...t.raised, ...(t.trees || [])]); tiles.clear(); lastAsk = ''; };
const start = () => { worker ??= Object.assign(new Worker(new URL('./roadworker.js', import.meta.url), { type: 'module' }), { onmessage: arrived }); };
function load(want, detailed) {
  if (!gl) return; const now = state.theme === 'dark' ? 'dark' : 'light';
  start();
  if (now !== theme) { theme = now; wipe(); worker.postMessage({ look: now }); }
  const list = [...want.keys()].join(); if (list === lastAsk) return; lastAsk = list;
  for (const [k, t] of tiles) if (!want.has(k) && tiles.size > 12) { if (t.flat) free([...t.flat, ...t.raised, ...(t.trees || [])]); tiles.delete(k); }
  for (const [k, [X, Y]] of want) if (!tiles.has(k)) { tiles.set(k, { x: X, y: Y }); worker.postMessage({ tile: [X, Y] }); }
  if (detailed.length) worker.postMessage({ focus, lanes: detailed, near: detailed });
}
function arrived({ data: d }) {
  const k = `${d.x}_${d.y}`, t = tiles.get(k); if (!t) return; if (d.failed) { tiles.delete(k); lastAsk = ''; return; }
  const old = t.flat && [...t.flat, ...t.raised, ...(t.trees || [])];
  Object.assign(t, { size: d.size, flat: d.flat.map(upload), raised: d.raised.map(upload), trees: d.trees.length ? uploadTrees(d.trees) : null, ways: d.ways, exact: d.exact, homes: index(d.homes) }); if (old) free(old);
  if (full) refit(); map.triggerRepaint();
}
/** Adds the two layers after any style change and keeps them in place: ground under the street names, the rest right above the buildings. */
function layers() {
  const own = l => l.startsWith('scene-'), rest = map.getLayersOrder().filter(l => !own(l)), i = rest.indexOf('building-3d'); if (i < 0) return;
  const street = rest.indexOf('l-street'), under = street >= 0 && street < i ? 'l-street' : 'building-3d', order = map.getLayersOrder();
  for (const [layer, before] of [[ground, under], [solid, rest[i + 1]]]) if (!map.getLayer(layer.id)) map.addLayer(layer, before); else if (order[order.indexOf(layer.id) + 1] !== before) map.moveLayer(layer.id, before);
  browse();
}
map.on('styledata', layers);
let soon = 0; map.on('move', () => { if (!soon && !full) soon = setTimeout(() => { soon = 0; browse(); }, 250); });

/* ---------- buildings in the way: they sink into the ground, and rise again once they no longer hide the road ---------- */
const CELL = 60, low = new Map(); let checked = 0, moving = 0;      // building id -> { v: 0 standing .. 1 flat, want, seen }
function index({ list, points }) {
  const cells = new Map();
  for (const b of list) { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (let i = 0; i < b[3]; i++) { const x = points[b[2] + i * 2], y = points[b[2] + i * 2 + 1]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    for (let x = Math.floor(x0 / CELL); x <= Math.floor(x1 / CELL); x++) for (let y = Math.floor(y0 / CELL); y <= Math.floor(y1 / CELL); y++) { const k = x + '_' + y; cells.has(k) ? cells.get(k).push(b) : cells.set(k, [b]); } }
  return { cells, points };
}
/** Where the camera is, in world units: the point the map matrix sends to x = y = w = 0. */
function camera() {
  const M = frame.M, c = map.getCenter(), [x, y] = unit([c.lng, c.lat]), m = [0, 1, 3].map(r => [M[r], M[4 + r], M[8 + r], -(M[r] * x + M[4 + r] * y + M[12 + r])]);
  const det = (a, b, d) => m[0][a] * (m[1][b] * m[2][d] - m[1][d] * m[2][b]) - m[0][b] * (m[1][a] * m[2][d] - m[1][d] * m[2][a]) + m[0][d] * (m[1][a] * m[2][b] - m[1][b] * m[2][a]), D = det(0, 1, 2);
  return [x + det(3, 1, 2) / D, y + det(0, 3, 2) / D, det(0, 1, 3) / D];
}
/** Does the sight line, seen from above from a to b, cross the building's outline? */
function crosses(p, from, n, a, b) {
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const x1 = p[from + j * 2], y1 = p[from + j * 2 + 1], x2 = p[from + i * 2], y2 = p[from + i * 2 + 1];
    if ((y1 > a[1]) !== (y2 > a[1]) && a[0] < (x2 - x1) * (a[1] - y1) / (y2 - y1) + x1) inside = !inside;
    const dx = b[0] - a[0], dy = b[1] - a[1], ex = x2 - x1, ey = y2 - y1, z = dx * ey - dy * ex; if (!z) continue;
    const u = ((x1 - a[0]) * ey - (y1 - a[1]) * ex) / z, v = ((x1 - a[0]) * dy - (y1 - a[1]) * dx) / z; if (u >= 0 && u <= 1 && v >= 0 && v <= 1) return true;
  }
  return inside;
}
function clearView([lon, lat], dir, s) {
  const now = performance.now(); if (now - checked < 180 || !frame) return; checked = now;
  const cam = camera(), k = 1 / 40075016.686 / Math.cos(lat * Math.PI / 180), spots = [];
  if (s !== null && ribbon) for (let d = 0; d <= 200; d += 10) { const i = place(s + d), p = ribbon.rounded[i], q = ribbon.rounded[Math.min(ribbon.rounded.length - 1, i + 1)], a = ribbon.pts[i], b = ribbon.pts[Math.min(ribbon.pts.length - 1, i + 1)], u = b.s > a.s ? Math.min(1, (s + d - a.s) / (b.s - a.s)) : 0; spots.push([ribbon.x + (p[0] + (q[0] - p[0]) * u) * ribbon.k, ribbon.y + (p[1] + (q[1] - p[1]) * u) * ribbon.k, Math.max(0, p[2])]); }
  else { const [x, y] = unit([lon, lat]), a = dir * Math.PI / 180; for (let d = 0; d <= 90; d += 10) spots.push([x + Math.sin(a) * d * k, y - Math.cos(a) * d * k, 0]); }
  const block = new Set();
  for (const t of tiles.values()) if (t.homes) {
    const m = N * t.size, X = cam[0] * m - t.x * t.size, Y = cam[1] * m - t.y * t.size, H = cam[2] / k;
    for (const [px, py, pz] of spots) {
      const x = px * m - t.x * t.size, y = py * m - t.y * t.size, seen = new Set(), far = Math.min(1, 160 / Math.max(1, H));      // no building taller than 160 m matters
      if (Math.max(x, x + (X - x) * far) < 0 || Math.min(x, x + (X - x) * far) > t.size || Math.max(y, y + (Y - y) * far) < 0 || Math.min(y, y + (Y - y) * far) > t.size) continue;
      const steps = Math.ceil(Math.hypot(X - x, Y - y) * far / (CELL / 2));
      for (let i = 0; i <= steps; i++) { const f = far * i / Math.max(1, steps), cx = x + (X - x) * f, cy = y + (Y - y) * f;
        for (const b of t.homes.cells.get(Math.floor(cx / CELL) + '_' + Math.floor(cy / CELL)) || []) { if (seen.has(b)) continue; seen.add(b); if (block.has(b[0]) || b[1] <= pz) continue; const e = Math.min(1, (b[1] - pz) / Math.max(1, H - pz)); if (crosses(t.homes.points, b[2], b[3], [x, y], [x + (X - x) * e, y + (Y - y) * e])) block.add(b[0]); } }
    }
  }
  for (const id of block) { const b = low.get(id) || { v: 0 }; b.want = 1; b.seen = now; low.set(id, b); }
  for (const b of low.values()) if (now - b.seen > 1200) b.want = 0;
  if (!moving && [...low.values()].some(b => b.v !== b.want)) moving = requestAnimationFrame(settle);
}
let ticked = 0;
function settle(time) {
  const dt = Math.min(0.06, (time - ticked) / 1000); if (dt < 0.03) { moving = requestAnimationFrame(settle); return; } ticked = time; moving = 0; let more = false;
  for (const [id, b] of low) { if (b.v === b.want) continue; b.v = b.want ? Math.min(1, b.v + dt * 3.2) : Math.max(0, b.v - dt * 2); more ||= b.v !== b.want; const e = b.v * b.v * (3 - 2 * b.v); map.setFeatureState({ source: 'omt', sourceLayer: 'building', id }, { low: e }); if (!b.v && !b.want) low.delete(id); }
  if (more) moving = requestAnimationFrame(settle);
}
function restore() { cancelAnimationFrame(moving); moving = 0; low.clear(); if (map.getSource('omt')) map.removeFeatureState({ source: 'omt', sourceLayer: 'building' }); }

/** The full 3D navigation scene on or off. Detailed roads stay on the normal map either way. */
export function showScene(yes) {
  if (yes === full) return; full = yes; raise(yes || state.threeD, yes); lastAsk = '';
  if (yes) return fitRoute();
  if (gl && ribbon) free([ribbon.mesh]); ribbon = null; here = null; restore(); worker?.postMessage({ near: [], lanes: [] }); browse();
}
export const sceneOn = () => full;
/** `steps` come from the router; their lane lists give the painted arrows at the junctions ahead. */
export function sceneRoute(coords, steps = []) {
  route = coords ? { coords } : null; done = 0; if (full) fitRoute(); if (!worker && !coords) return;
  const bit = i => /uturn|left/.test(i) ? 1 : /right/.test(i) ? 4 : 2, turns = [];
  for (const s of steps) for (const i of s.intersections || []) if (i.lanes?.length > 1 && i.bearings && i.in !== undefined) { const [x, y] = unit(i.location); turns.push({ x: x * N * UNIT, y: y * N * UNIT, dir: (i.bearings[i.in] + 180) % 360, masks: i.lanes.map(l => l.indications.reduce((m, v) => m | bit(v), 0)) }); }
  const hit = turns.map(t => `${Math.floor(t.x / UNIT)}_${Math.floor(t.y / UNIT)}`); start(); worker.postMessage({ turns, again: [...tiles].filter(([k, t]) => t.flat && hit.includes(k)).map(([, t]) => [t.x, t.y]) });
}
/** Position every frame: where, heading, and metres along the route (null when off it). `marker` draws the arrow. */
export function sceneAt(at, dir, s, marker = true) {
  here = marker ? { at, dir } : null; if (!full) return; need(at, dir); if (marker) clearView(at, dir, s);
  if (s !== null && ribbon) { done = s; const i = place(s), a = ribbon.pts[i], b = ribbon.pts[Math.min(ribbon.pts.length - 1, i + 1)], u = b.s > a.s ? (s - a.s) / (b.s - a.s) : 0, m = (p, q, j) => p[i][j] + ((p[Math.min(p.length - 1, i + 1)][j]) - p[i][j]) * u; here.shift = [m(ribbon.rounded, 0, 0) - m(ribbon.raw, 0, 0), m(ribbon.rounded, 0, 1) - m(ribbon.raw, 0, 1), m(ribbon.raw, 0, 2)]; }
}
/** The road being driven on, when known: { speed, lanes, ... }. */
export const roadAt = s => ribbon && route?.info ? route.info[place(s)] : null;
export const sceneInfo = () => ({ full, low: [...low.values()].filter(b => b.v > 0.5).length, tiles: [...tiles.values()].map(t => ({ x: t.x, y: t.y, ready: !!t.flat, exact: !!t.exact, raised: t.raised?.reduce((a, m) => a + m.n, 0) || 0, trees: t.trees?.[0].count || 0 })), ribbon: !!ribbon });
