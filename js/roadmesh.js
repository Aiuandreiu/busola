// Turns one tile of road detail (roaddata.js) into triangles: sidewalks, asphalt, lane markings, arrows, crossings, raised roads and trees.
// Everything is in metres from the tile's north-west corner: x east, y south, z up. Light is baked into the colours.
const LANE = 3.25;
export const LOOK = {
  light: { side: [250, 249, 246], road: [139, 143, 150], mark: [255, 255, 255], wall: [222, 220, 215], wallDark: [178, 178, 180], rail: [104, 108, 116], bed: [214, 211, 204], ballast: [190, 183, 172], hole: [44, 47, 52], shade: [40, 50, 60, 46],
    leaf: [[158, 205, 122], [141, 193, 110], [172, 214, 134]], trunk: [150, 124, 100], route: [10, 122, 255], routeEdge: [3, 72, 176], disc: [255, 255, 255], discSide: [196, 202, 210] },
  dark: { side: [58, 65, 70], road: [74, 80, 87], mark: [190, 197, 203], wall: [98, 106, 112], wallDark: [66, 73, 79], rail: [132, 139, 146], bed: [52, 57, 61], ballast: [56, 54, 51], hole: [8, 10, 12], shade: [0, 0, 0, 70],
    leaf: [[58, 98, 66], [50, 87, 60], [67, 108, 72]], trunk: [70, 62, 54], route: [70, 160, 255], routeEdge: [18, 88, 190], disc: [245, 248, 250], discSide: [150, 160, 170] },
};
export const hash = (x, y) => { const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return v - Math.floor(v); };

/** Growing list of coloured triangles: x, y, z as floats and one packed colour. */
class Mesh {
  constructor() { this.f = new Float32Array(4096); this.u = new Uint32Array(this.f.buffer); this.n = 0; }
  v(x, y, z, c) {
    if (this.n + 4 > this.f.length) { const g = new Float32Array(this.f.length * 2); g.set(this.f); this.f = g; this.u = new Uint32Array(g.buffer); }
    this.f[this.n] = x; this.f[this.n + 1] = y; this.f[this.n + 2] = z; this.u[this.n + 3] = c; this.n += 4;
  }
  tri(a, b, c, k) { this.v(...a, k); this.v(...b, k); this.v(...c, k); }
  quad(a, b, c, d, k) { this.tri(a, b, c, k); this.tri(a, c, d, k); }
  get count() { return this.n / 4; }
  data() { return this.f.slice(0, this.n); }
}
export const pack = ([r, g, b, a = 255], k = 1) => ((a << 24) | (Math.min(255, b * k) << 16) | (Math.min(255, g * k) << 8) | Math.min(255, r * k)) >>> 0;

/** A centre line with rounded corners, lengths, and at each point the vector that points one metre to the right. */
export function track(raw) {
  const p = [raw[0]];
  for (let i = 1; i < raw.length - 1; i++) {
    const a = raw[i - 1], b = raw[i], c = raw[i + 1], l1 = Math.hypot(b[0] - a[0], b[1] - a[1]), l2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (l1 < 0.5 || l2 < 0.5) { p.push(b); continue; }
    const cos = ((b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])) / (l1 * l2);
    if (cos > 0.998 || cos < 0.1) { p.push(b); continue; }
    const r = Math.min(14, l1 * 0.45, l2 * 0.45), s = b.map((v, k) => v + (a[k] - v) * r / l1), e = b.map((v, k) => v + (c[k] - v) * r / l2), n = cos > 0.97 ? 2 : 4;
    for (let k = 0; k <= n; k++) { const t = k / n, q = 1 - t; p.push(b.map((v, m) => q * q * s[m] + 2 * q * t * v + t * t * e[m])); }
  }
  p.push(raw.at(-1));
  const at = [0], side = [], dir = [];
  for (let i = 1; i < p.length; i++) { const dx = p[i][0] - p[i - 1][0], dy = p[i][1] - p[i - 1][1], l = Math.hypot(dx, dy) || 1e-6; at.push(at[i - 1] + l); dir.push([-dy / l, dx / l]); }
  for (let i = 0; i < p.length; i++) {
    const a = dir[Math.max(0, i - 1)], b = dir[Math.min(dir.length - 1, i)], x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y);
    if (l < 0.3) { side.push(b); continue; }
    const k = Math.min(1.8, 2 / l) / l; side.push([x * k, y * k]);
  }
  return { p, at, side, len: at.at(-1) };
}
const mixAt = (t, s) => {
  s = Math.max(0, Math.min(t.len, s)); let i = 1; while (i < t.at.length - 1 && t.at[i] < s) i++;
  const u = (s - t.at[i - 1]) / ((t.at[i] - t.at[i - 1]) || 1), m = (a, b) => a.map((v, k) => v + (b[k] - v) * u);
  return [m(t.p[i - 1], t.p[i]), m(t.side[i - 1], t.side[i])];
};
export const spot = (t, s, off = 0, up = 0) => { const [p, n] = mixAt(t, s); return [p[0] + n[0] * off, p[1] + n[1] * off, p[2] + up]; };
/** Points between two distances, with their sideways vectors. */
function cut(t, a, b) { const out = [mixAt(t, a)]; for (let i = 0; i < t.at.length; i++) if (t.at[i] > a + 0.01 && t.at[i] < b - 0.01) out.push([t.p[i], t.side[i]]); out.push(mixAt(t, b)); return out; }
/** Flat strip between two sideways offsets (positive is right). */
function strip(m, t, l, r, k, up = 0, a = 0, b = t.len, flat = false) {
  const c = cut(t, a, b), e = ([p, n], o) => [p[0] + n[0] * o, p[1] + n[1] * o, (flat ? 0 : p[2]) + up];
  for (let i = 1; i < c.length; i++) m.quad(e(c[i - 1], l), e(c[i - 1], r), e(c[i], r), e(c[i], l), k);
}
/** The ends of a road (see junctions.js): rounded by default, cut straight where lanes line up with the next road, and widened
    smoothly to the edges [left, right] of a road with more lanes. */
const TAPER = 24, reach = t => Math.min(TAPER, t.len * 0.6), ease = f => f * f * (3 - 2 * f);
function ends(m, w, half, extra, k) {
  const { t } = w, own = half + extra;
  for (const e of [0, 1]) {
    const to = w.join?.[e]; if (!to) { cap(m, t, e, own, k); continue; }
    // Straight ends reach one metre into each other, so no crack shows where their angles differ slightly.
    const [l, r] = to === 'flat' ? [-own, own] : [to[0] - extra, to[1] + extra], s0 = e ? t.len : 0, s1 = e ? t.len - 0.5 : 0.5, out = o => { const a = spot(t, s0, o), c = spot(t, s0), b = spot(t, s1), d = Math.hypot(c[0] - b[0], c[1] - b[1]) || 1; return [a[0] + (c[0] - b[0]) / d, a[1] + (c[1] - b[1]) / d, a[2]]; };
    m.quad(spot(t, s0, l), spot(t, s0, r), out(r), out(l), k);
    if (to === 'flat') continue;
    const L = reach(t), N = 7; let last = null;
    for (let i = 0; i <= N; i++) { const f = i / N, s = e ? t.len - L * f : L * f, g = ease(f), now = [spot(t, s, to[0] - extra + (-half - to[0]) * g), spot(t, s, to[1] + extra + (half - to[1]) * g)]; if (last) m.quad(last[0], last[1], now[1], now[0], k); last = now; }
  }
}
function wall(m, t, o, low, high, light, dark, a = 0, b = t.len) {
  const c = cut(t, a, b);
  for (let i = 1; i < c.length; i++) {
    const [p, n] = c[i - 1], [q, h] = c[i], x = p[0] + n[0] * o, y = p[1] + n[1] * o, X = q[0] + h[0] * o, Y = q[1] + h[1] * o;
    const lo = z => typeof low === 'function' ? low(z) : z + low, k = (Y - y) * Math.sign(o) > 0 ? light : dark;
    m.quad([x, y, lo(p[2])], [X, Y, lo(q[2])], [X, Y, q[2] + high], [x, y, p[2] + high], k);
  }
}
function cap(m, t, end, r, k, up = 0) {
  const [p, n] = mixAt(t, end ? t.len : 0), s = end ? -1 : 1, l = Math.hypot(...n), nx = n[0] / l, ny = n[1] / l; let last = null;
  for (let i = 0; i <= 6; i++) { const a = Math.PI * i / 6, c = Math.cos(a) * r, d = Math.sin(a) * r, q = [p[0] + nx * c - ny * d * s, p[1] + ny * c + nx * d * s, p[2] + up]; if (last) m.tri(p.length > 2 ? [p[0], p[1], p[2] + up] : p, last, q, k); last = q; }
}
/** Painted turn arrows. `mask`: 1 left, 2 straight on, 4 right. */
function arrow(m, t, s, off, mask, k, up) {
  const [p, n] = mixAt(t, s), l = Math.hypot(...n), rx = n[0] / l, ry = n[1] / l, fx = ry, fy = -rx, q = (f, r) => [p[0] + fx * f + rx * (off + r), p[1] + fy * f + ry * (off + r), p[2] + up];
  m.quad(q(-2.6, -0.1), q(-2.6, 0.1), q(mask & 2 ? 1.2 : 0.4, 0.1), q(mask & 2 ? 1.2 : 0.4, -0.1), k);
  if (mask & 2) m.tri(q(1.2, -0.45), q(1.2, 0.45), q(2.8, 0), k);
  for (const [bit, d] of [[1, -1], [4, 1]]) if (mask & bit) { m.quad(q(0.2, 0), q(0.5, 0), q(1.1, d * 0.75), q(0.8, d * 0.75), k); m.tri(q(0.3, d * 0.7), q(1.6, d * 0.7), q(1.1, d * 1.45), k); }
}
const spans = (len, gaps, ends = 0) => { const out = []; let a = ends; for (let i = 0; i < gaps.length; i += 2) { if (gaps[i] > a + 1) out.push([a, gaps[i]]); a = Math.max(a, gaps[i + 1]); } if (len - ends > a + 1) out.push([a, len - ends]); return out; };

/** Tells whether a spot lies on another road's asphalt at the same height. Roads that simply continue each other do not count. */
function overlaps(mask) {
  const C = 16, grid = new Map();
  mask.forEach((w, id) => { const p = w.raw, n = p.length - 1; for (let i = 1; i <= n; i++) { const a = p[i - 1], b = p[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (!l) continue; const s = [id, a, b, l, i === 1, i === n], seen = new Set();
    for (let d = 0; d <= Math.ceil(l / C); d++) { const u = Math.min(1, d * C / l), x = a[0] + (b[0] - a[0]) * u, y = a[1] + (b[1] - a[1]) * u, r = Math.ceil((w.half + C / 2) / C); for (let e = -r; e <= r; e++) for (let f = -r; f <= r; f++) { const k = (Math.floor(x / C) + e) + '_' + (Math.floor(y / C) + f); if (!seen.has(k)) { seen.add(k); grid.has(k) ? grid.get(k).push(s) : grid.set(k, [s]); } } } } });
  return (w, [x, y, z], edge) => {
    for (const [id, a, b, l, first, last] of grid.get(Math.floor(x / C) + '_' + Math.floor(y / C)) || []) {
      const o = mask[id]; if (id === w.src || (!edge && (o.rank < w.rank || (o.rank === w.rank && id > w.src)))) continue;
      let u = ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / l / l; if ((u < 0 && first) || (u > 1 && last)) continue; u = Math.max(0, Math.min(1, u));
      if (Math.hypot(a[0] + (b[0] - a[0]) * u - x, a[1] + (b[1] - a[1]) * u - y) < o.half + (edge ? -0.35 : 0.3) && Math.abs(a[2] + (b[2] - a[2]) * u - z) < 1.6) return true;
    }
    return false;
  };
}
function markings(m, w, k, up, taken) {
  const { t, lanes, fwd, one, width, gaps } = w, usable = width - 0.6, lane = lanes === 1 ? usable : Math.min(LANE, usable / lanes), left = -lane * lanes / 2, free = spans(t.len, gaps), wider = [0, 1].map(e => Array.isArray(w.join?.[e]) ? w.join[e] : null);
  // Lines stop where another road's asphalt begins, so markings never cross where roads merge.
  const solid = (o, a, b, half = 0.08, edge = false) => { const n = Math.max(1, Math.ceil((b - a) / 1.5)); let from = null; for (let i = 0; i <= n; i++) { const s = a + (b - a) * i / n, hit = taken(w, spot(t, s, o), edge); if (!hit && from === null) from = s; if (from !== null && (hit || i === n)) { const to = hit ? s - (b - a) / n : s; if (to - from > 1.4) strip(m, t, o - half, o + half, k, up, from, to); from = null; } } };
  const dash = (o, a, b, half) => { if (![a, (a + b) / 2, b].some(s => taken(w, spot(t, s, o), false))) strip(m, t, o - half, o + half, k, up, a, b); };
  for (const [a, b] of free) {
    if (w.c >= 3 || one) for (const d of [-1, 1]) {
      const o = -d * (left + 0.12), k0 = d < 0 ? 0 : 1, move = wider.map(v => v && Math.abs(v[k0] - d * width / 2) > 0.3), A = Math.max(a, move[0] ? reach(t) : 0), B = Math.min(b, t.len - (move[1] ? reach(t) : 0));
      if (B > A + 1) solid(o, A, B, 0.08, true);
      for (const e of [0, 1]) if (move[e]) {      // the edge line follows the widening
        const L = reach(t), N = 7, from = wider[e][k0] - d * 0.42; let last = null;
        for (let i = 0; i <= N; i++) { const f = i / N, s = e ? t.len - L * f : L * f, c = from + (o - from) * ease(f), p = spot(t, s, c), now = s >= a && s <= b && !taken(w, p, true) ? [spot(t, s, c - 0.08, up), spot(t, s, c + 0.08, up)] : null; if (last && now) m.quad(last[0], last[1], now[1], now[0], k); last = now; }
      }
    }
    for (let i = 1; i < lanes; i++) {
      const o = left + lane * i;
      if (!one && i === lanes - fwd) { if (lanes >= 4) { solid(o - 0.16, a, b); solid(o + 0.16, a, b); } else if (w.c >= 3) solid(o, a, b); else for (let s = a + 1; s + 2.5 < b; s += 6) dash(o, s, s + 2.5, 0.08); continue; }
      const last = w.turn && b > t.len - 14 ? Math.max(a, b - 26) : b;      // solid between lanes just before a junction
      for (let s = a + 1; s + 3 < last; s += 9) dash(o, s, s + 3, 0.07);
      if (last < b) solid(o, last, b, 0.07);
    }
  }
  // Two roads now side by side: a dashed line between their lanes, from where their surfaces touch.
  for (const e of [0, 1]) if (w.beside?.[e]) { const o = w.beside[e] * -left; for (let d = 1; d < Math.min(45, t.len * 0.6); d += 6) { const s = e ? t.len - d - 3 : d; if (s > 0 && s + 3 < t.len && taken(w, spot(t, s + 1.5, o * 1.06), true)) strip(m, t, o - 0.08, o + 0.08, k, up, s, s + 3); } }
  if (w.turn) {
    const n = w.turn.length, end = (gaps.length && gaps.at(-1) >= t.len - 2 ? gaps.at(-2) : t.len) - 6, first = one ? 0 : lanes - fwd;
    if (n === (one ? lanes : fwd)) for (const s of [end, end - 28]) if (s > 6) w.turn.forEach((mask, i) => { if (mask && !taken(w, spot(t, s, left + lane * (first + i + 0.5)), true)) arrow(m, t, s, left + lane * (first + i + 0.5), mask, k, up); });
  }
}

const NOBODY = { src: -1, rank: 0 };
/** Trenches down to tunnel mouths. `open` is the hole in the ground; `pit` is what can be seen through it, in drawing order. */
function underpasses(list, { open, pit, top, k, look, taken }) {
  const IN = 34, fade = u => look.road.map(v => v * (1 - 0.86 * u)), tone = (c, u) => pack(c.map(v => v * (1 - 0.86 * u)));
  const ends = list.filter(w => w.tunnel).flatMap(w => w.mouths.map((d, i) => d && { t: i ? track([...w.raw].reverse()) : w.t, half: w.width / 2 })).filter(Boolean), dug = list.filter(w => w.sunk), side = 0.45;
  // `s` is the side of the road; triangles face the road, so walls seen from behind can be skipped.
  const face = (t, s, half, a, b, u0, u1, high) => { const c = cut(t, a, b), n = c.length - 1; for (let i = 1; i <= n; i++) { const e = ([p, v], z) => [p[0] + v[0] * s * half, p[1] + v[1] * s * half, z], [p, q] = [c[i - 1], c[i]], col = tone(s * (q[0][1] - p[0][1]) > 0 ? look.wall : look.wallDark, u0 + (u1 - u0) * i / n), v = [e(p, Math.min(0, p[0][2])), e(q, Math.min(0, q[0][2])), e(q, high), e(p, high)]; if (s < 0) pit.quad(v[0], v[1], v[2], v[3], col); else pit.quad(v[3], v[2], v[1], v[0], col); } };
  for (const { t, half } of ends) for (let i = 4; i >= 0; i--) { const a = Math.min(t.len, IN * i / 5), b = Math.min(t.len, IN * (i + 1) / 5); if (b > a) strip(pit, t, -half - side, half + side, pack(fade((i + 1) / 5)), 0, a, b); }
  for (const w of dug) strip(pit, w.t, -w.width / 2 - side, w.width / 2 + side, k.road);
  for (const w of dug) if (w.marked) markings(pit, w, k.mark, 0.02, taken);
  for (const { t, half } of ends) for (const s of [-1, 1]) for (let i = 4; i >= 0; i--) { const a = Math.min(t.len, IN * i / 5), b = Math.min(t.len, IN * (i + 1) / 5); if (b > a) face(t, s, half + side, a, b, i / 5, (i + 1) / 5, -0.8); }
  for (const w of dug) {
    const h = w.width / 2 + side; for (const s of [-1, 1]) face(w.t, s, h, 0, w.t.len, 0, 0, 0);
    strip(open, w.t, -h, h, k.hole, 0, 0, w.t.len, true);
    for (let a = 0; a < w.t.len; a += 5) { const b = Math.min(w.t.len, a + 5); if (spot(w.t, (a + b) / 2)[2] > -0.9) continue; for (const s of [-1, 1]) parapet(top, k, spot(w.t, a, s * (h + 0.2)), spot(w.t, b, s * (h + 0.2))); }
  }
  for (const { t, half } of ends) {
    const [p, n] = mixAt(t, 0), l = Math.hypot(...n), h = half + side, e = (o, z) => [p[0] + n[0] / l * o, p[1] + n[1] / l * o, z];
    pit.quad(e(-h, -0.9), e(h, -0.9), e(h, 0), e(-h, 0), k.wall); pit.quad(e(h, -0.9), e(-h, -0.9), e(-h, 0), e(h, 0), k.wall);
    parapet(top, k, e(-h - 0.4, 0), e(h + 0.4, 0));
  }
}
/** A low wall on the ground between two points. */
function parapet(m, k, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, x = -dy / l * 0.2, y = dx / l * 0.2, H = 0.9, c = [[a[0] - x, a[1] - y], [b[0] - x, b[1] - y], [b[0] + x, b[1] + y], [a[0] + x, a[1] + y]];
  for (let i = 0; i < 4; i++) { const p = c[i], q = c[(i + 1) % 4]; m.quad([...p, 0], [...q, 0], [...q, H], [...p, H], i % 2 ? k.wallDark : k.wall); }
  m.quad(...c.map(p => [...p, H]), k.side);
}

/** Triangles for a tile: flat passes drawn in order, one solid mesh for raised things, and tree positions. */
export function buildTile(d, look) {
  const { ways } = d;
  const k = Object.fromEntries(Object.entries(look).filter(([, v]) => typeof v[0] === 'number').map(([n, v]) => [n, pack(v)]));
  const side = new Mesh(), road = new Mesh(), paint = new Mesh(), shade = new Mesh(), top = new Mesh(), deck = new Mesh(), deckPaint = new Mesh(), open = new Mesh(), pit = new Mesh(), taken = overlaps(d.mask), sunk = [];
  // Where raised roads run, so their railings do not cross each other's lanes.
  const cells = new Map(), key = (x, y) => Math.floor(x / 20) + '_' + Math.floor(y / 20);
  for (const w of ways) { w.t = track(w.raw); w.pts = []; for (let s = 0; s <= w.t.len; s += 4) { const p = spot(w.t, s); w.pts.push(p); const q = key(p[0], p[1]); cells.has(q) ? cells.get(q).push([w, p]) : cells.set(q, [[w, p]]); } }
  const clear = (w, [x, y, z], pad, below) => {
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const [o, p] of cells.get(key(x + i * 20, y + j * 20)) || [])
      if (o !== w && Math.hypot(p[0] - x, p[1] - y) < o.width / 2 + pad && (below ? p[2] < z - 2 : Math.abs(p[2] - z) < 1.5)) return false;
    return true;
  };
  const pillars = (w, offsets) => {
    for (let s = 14; s < w.t.len - 8; s += 28) for (const o of offsets) {
      const p = spot(w.t, s, o); if (p[2] < 3.4 || !clear(w, p, 1.2, true)) continue;
      const r = 0.65, z = p[2] - 1, q = [[-r, -r], [r, -r], [r, r], [-r, r]].map(([x, y]) => [p[0] + x, p[1] + y]);
      for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; top.quad([...a, 0], [...b, 0], [...b, z], [...a, z], i % 2 ? k.wall : k.wallDark); }
    }
  };
  for (const w of ways) {
    const half = w.width / 2, t = w.t;
    if (w.tunnel || w.sunk) { sunk.push(w); if (w.tunnel) continue; }
    if (w.rail) {
      const m = w.up ? deckPaint : paint, bed = w.rail === 2 ? k.ballast : k.bed;
      if (w.up) strip(shade, t, -half + 1, half + 2, k.shade, 0, 0, t.len, true);
      for (let a = 0; a < t.len; a += 6) { const b = Math.min(t.len, a + 6); if (w.up || !taken(NOBODY, spot(t, (a + b) / 2), true)) strip(w.up ? deck : side, t, -half, half, bed, 0, a, b); }
      for (const o of [-0.72, 0.72]) strip(m, t, o - 0.08, o + 0.08, k.rail, w.up ? 0.05 : 0);
      if (w.up) for (const s of [-1, 1]) wall(top, t, s * half, z => z > 2 ? z - 1 : -0.1, 0.25, k.wall, k.wallDark);
      if (w.up && w.bridge) pillars(w, [0]);
      continue;
    }
    if (!w.up) {
      const walk = w.c ? 1.9 : 0.5;
      strip(side, t, -half - walk, half + walk, k.side); ends(side, w, half, walk, k.side);
      strip(road, t, -half, half, k.road); ends(road, w, half, 0, k.road);
      if (w.marked && !w.sunk) markings(paint, w, k.mark, 0, taken);
      continue;
    }
    strip(shade, t, -half - 1 + 1.5, half + 3, k.shade, 0, 0, t.len, true);
    strip(deck, t, -half - 0.5, half + 0.5, k.road); ends(deck, w, half, 0, k.road);
    if (w.marked) markings(deckPaint, w, k.mark, 0.05, taken);
    const foot = z => w.bridge && z > 2 ? z - 1.2 : -0.1;
    for (const s of [-1, 1]) {
      wall(top, t, s * (half + 0.5), foot, 0, k.wall, k.wallDark);
      for (let a = 0; a < t.len; a += 6) {                             // low railing, left out where roads join
        const b = Math.min(t.len, a + 6), c = spot(t, (a + b) / 2, s * (half + 0.4)); if (c[2] < 0.8 || !clear(w, c, 0.4)) continue;
        wall(top, t, s * (half + 0.55), 0, 0.8, k.wall, k.wallDark, a, b); wall(top, t, s * (half + 0.25), 0, 0.8, k.wallDark, k.wall, a, b);
        strip(top, t, s * (half + 0.25), s * (half + 0.55), k.side, 0.8, a, b);
      }
    }
    if (w.bridge) pillars(w, w.width > 9 ? [-half * 0.55, half * 0.55] : [0]);
  }
  for (const [x, y, z, a, width] of d.zebra) {
    const m = z > 0.3 ? deckPaint : paint, c = Math.cos(a), s = Math.sin(a), half = width / 2 - 0.4, q = (f, r) => [x + c * f - s * r, y + s * f + c * r, z + 0.05];
    m.quad(q(-1.7, -half - 0.2), q(-1.7, half + 0.2), q(1.7, half + 0.2), q(1.7, -half - 0.2), k.road);
    for (let r = -half + 0.25; r < half - 0.3; r += 1) m.quad(q(-1.5, r), q(-1.5, r + 0.5), q(1.5, r + 0.5), q(1.5, r), k.mark);
  }
  underpasses(sunk, { open, pit, top, k, look, taken });
  const trees = [];
  for (const [x, y, kind] of d.trees) {
    const r = hash(x, y), size = 0.75 + r * 0.6; trees.push(x, y, 0, size, kind, hash(y, x));
    for (let j = 0; j < 7; j++) { const a = j * 2 * Math.PI / 7, b = (j + 1) * 2 * Math.PI / 7, q = v => [x + 0.9 + Math.cos(v) * 2.3 * size, y + 0.7 + Math.sin(v) * 2 * size, 0]; shade.tri([x + 0.9, y + 0.7, 0], q(a), q(b), k.shade); }
  }
  return { flat: [side, road, paint, shade, open, pit], raised: [deck, top, deckPaint], trees: new Float32Array(trees) };
}

/** Tree shapes around the origin: x, y, z, light. Round crown on a trunk, or a stack of cones. */
export function treeShape(conifer) {
  const out = [], v = (p, l) => out.push(...p, l), light = (nx, ny, nz) => 0.86 + 0.2 * nz + 0.09 * (-nx - ny);
  const box = (r, h) => { const q = [[-r, -r], [r, -r], [r, r], [-r, r]]; for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4], l = i % 2 ? -0.95 : -0.8; for (const p of [[...a, 0], [...b, 0], [...b, h], [...a, 0], [...b, h], [...a, h]]) v(p, l); } };   // negative: trunk colour
  if (conifer) {
    box(0.22, 1.6);
    for (const [r, z, h] of [[2.1, 1.2, 3.4], [1.6, 3.1, 3], [1.05, 5, 2.8]]) for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, b = a + Math.PI / 4, m = a + Math.PI / 8, l = light(Math.cos(m) * 0.8, Math.sin(m) * 0.8, 0.35); v([Math.cos(a) * r, Math.sin(a) * r, z], l * 0.9); v([Math.cos(b) * r, Math.sin(b) * r, z], l * 0.9); v([0, 0, z + h], l * 1.08); }
    return new Float32Array(out);
  }
  box(0.24, 2.4);
  for (const [cx, cy, cz, r] of [[0, 0, 4.1, 2.2], [0.9, 0.7, 3.4, 1.5], [-1, -0.4, 3.5, 1.45]]) {
    const R = 5, S = 8, p = (i, j) => { const a = Math.PI * i / R, b = 2 * Math.PI * j / S; return [Math.sin(a) * Math.cos(b), Math.sin(a) * Math.sin(b), Math.cos(a)]; };
    const put = n => v([cx + n[0] * r, cy + n[1] * r, cz + n[2] * r * 0.92], light(...n));
    for (let i = 0; i < R; i++) for (let j = 0; j < S; j++) { const a = p(i, j), b = p(i + 1, j), c = p(i + 1, j + 1), d = p(i, j + 1); if (i < R - 1) [a, b, c].forEach(put); if (i) [a, c, d].forEach(put); }
  }
  return new Float32Array(out);
}
/** The position marker: a thick white disc with a blue face and an arrow. Radius 1, height 0.3, pointing north. */
export function puckMesh(look) {
  const m = new Mesh(), N = 36, ring = (r, z, k, r0 = 0) => { for (let i = 0; i < N; i++) { const a = i * 2 * Math.PI / N, b = (i + 1) * 2 * Math.PI / N, q = (v, d) => [Math.cos(v) * d, Math.sin(v) * d, z]; m.quad(q(a, r0), q(a, r), q(b, r), q(b, r0), k); } };
  ring(1.12, 0, pack([0, 0, 0, 60])); 
  for (let i = 0; i < N; i++) { const a = i * 2 * Math.PI / N, b = (i + 1) * 2 * Math.PI / N; m.quad([Math.cos(a), Math.sin(a), 0], [Math.cos(b), Math.sin(b), 0], [Math.cos(b), Math.sin(b), 0.3], [Math.cos(a), Math.sin(a), 0.3], pack(look.discSide)); }
  ring(1, 0.3, pack(look.disc)); ring(0.82, 0.3, pack(look.route));
  m.tri([0, -0.58, 0.3], [0.46, 0.44, 0.3], [0, 0.2, 0.3], pack([255, 255, 255])); m.tri([0, -0.58, 0.3], [0, 0.2, 0.3], [-0.46, 0.44, 0.3], pack([232, 240, 250]));
  return m;
}
