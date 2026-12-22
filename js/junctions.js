// Lines up lanes where roads merge, split or change width, the way city-building games do.
// At such a point the roads on each side are sorted from left to right and given their own lanes of the shared cross-section:
// the leftmost road keeps the left edge, the rightmost the right edge. Each road is then bent smoothly into its lanes.
const LANE = 3.25, STRAIGHT = 48 * Math.PI / 180;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

/** Point, height and direction at distance s from one end of a line of nodes. */
function walk(ns, end, s) {
  const n = ns.length, at = i => ns[end ? n - 1 - i : i];
  for (let i = 1; i < n; i++) { const a = at(i - 1), b = at(i), l = Math.hypot(b.x - a.x, b.y - a.y); if (s <= l || i === n - 1) { const u = l ? Math.min(1, s / l) : 0; return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, h: a.h + (b.h - a.h) * u, i }; } s -= l; }
}
const length = ns => { let l = 0; for (let i = 1; i < ns.length; i++) l += Math.hypot(ns[i].x - ns[i - 1].x, ns[i].y - ns[i - 1].y); return l; };

/** Takes and returns lists of roads whose `ns` are shared nodes; returned roads may be cut in two and end beside a node instead of on it. */
export function alignLanes(lists, isRoad) {
  const major = w => isRoad(w) && w.c >= 2, at = new Map();
  for (const w of lists.flat()) if (isRoad(w)) w.ns.forEach((n, i) => { if (!at.has(n)) at.set(n, []); at.get(n).push([w, i]); });
  // 1. Which points count, and which roads face each other there.
  const plans = new Map(), cuts = new Map();
  for (const [n, here] of at) {
    const arms = [];
    for (const [w, i] of here) for (const side of [-1, 1]) { const part = side < 0 ? w.ns.slice(0, i + 1) : w.ns.slice(i); if (part.length < 2) continue; const p = walk(part, side < 0 ? 1 : 0, 16); arms.push({ w, side, a: Math.atan2(p.y - n.y, p.x - n.x) }); }
    if (arms.length < 2 || arms.length > 5 || (arms.length > 2 && !arms.every(m => major(m.w)))) continue;
    // Sort the arms into two sides that run straight through.
    let best = null;
    for (const m of arms) { const A = arms.filter(o => Math.abs(wrap(o.a - m.a)) < STRAIGHT), B = arms.filter(o => Math.abs(wrap(o.a - m.a - Math.PI)) < STRAIGHT); if (A.length && B.length && A.length + B.length === arms.length && (!best || Math.min(A.length, B.length) < Math.min(best[0].length, best[1].length))) best = A.length <= B.length ? [A, B] : [B, A]; }
    if (!best) continue; const [A, B] = best;
    if (arms.length === 2 && (A[0].w === B[0].w || (Math.abs(A[0].w.width - B[0].w.width) < 0.1 && Math.abs(wrap(A[0].a - B[0].a - Math.PI)) < 0.06))) continue;
    if (arms.length > 2 && !B.every(m => m.w.one || A.some(o => !o.w.one))) continue;                     // an ordinary crossing with two-way side roads
    plans.set(n, [A, B]);
    for (const [w, i] of here) if (i > 0 && i < w.ns.length - 1) { if (!cuts.has(w)) cuts.set(w, []); cuts.get(w).push(i); }
  }
  if (!plans.size) return lists;
  // 2. Cut roads that run through such a point.
  const pieces = new Map();
  const out = lists.map(list => list.flatMap(w => {
    const c = cuts.get(w); if (!c) { pieces.set(w, [w]); return [w]; }
    const e = [0, ...c.sort((a, b) => a - b), w.ns.length - 1], made = e.slice(1).map((to, k) => ({ ...w, ns: w.ns.slice(e[k], to + 1), turn: k === e.length - 2 ? w.turn : null })); pieces.set(w, made); return made;
  }));
  // 3. Give every road its place across the shared cross-section.
  const moves = [];
  for (const [n, sides] of plans) {
    for (const s of sides) for (const m of s) { m.w = pieces.get(m.w).find(p => p.ns[m.side < 0 ? p.ns.length - 1 : 0] === n); m.end = m.side < 0 ? 1 : 0; }
    const [A, B] = sides, sum = s => s.reduce((t, m) => t + m.w.lanes, 0), pair = A.length === 1 && B.length === 1;
    let fixed = A.length === 1 ? A[0] : null; const even = pair && Math.abs(A[0].w.width - B[0].w.width) < 0.1; if (even) fixed = null; else if (pair && B[0].w.width > A[0].w.width) fixed = B[0];      // `even`: one road in two pieces, only its corner is smoothed
    const total = fixed ? fixed.w.lanes : Math.max(sum(A), sum(B));
    const weigh = B.concat(A).reduce((v, m) => { const f = (A.includes(m) ? 1 : -1) * m.w.lanes; return [v[0] + Math.cos(m.a) * f, v[1] + Math.sin(m.a) * f]; }, [0, 0]), axis = fixed ? fixed.a + (A.includes(fixed) ? 0 : Math.PI) : Math.atan2(weigh[1], weigh[0]);
    const ax = Math.cos(axis), ay = Math.sin(axis), wide = fixed ? fixed.w.width : even ? A[0].w.width : total * LANE + 0.6;                 // from the B side to the A side; right of it is (-ay, ax)
    for (const s of sides) {
      if (fixed && s.length === 1 && s[0] === fixed) { (fixed.w.join ||= [null, null])[fixed.end] = 'flat'; continue; }
      const sign = s === A ? 1 : -1, across = m => { const p = walk(m.w.ns, m.end, Math.min(30, length(m.w.ns))); return (p.x - n.x) * -ay + (p.y - n.y) * ax; };
      const list = s.map(m => ({ m, o: across(m) })).sort((a, b) => a.o - b.o).map(v => v.m);
      const lanes = list.map(m => m.w.lanes), all = lanes.reduce((a, b) => a + b, 0), extra = total - all; let used = 0;
      list.forEach((m, k) => {
        // Spare or missing lanes are spread between the outer roads, so both outer edges always line up.
        let left = used + (list.length > 1 ? extra * k / (list.length - 1) : extra / 2); used += lanes[k];
        if (list.length === 1 && m.w.one && (!fixed || fixed.w.one)) {
          // One road gaining or losing lanes: they are added on the right, except for lanes that only turn left.
          const flow = (m.end === 1 ? 1 : -1) * sign * -1, spare = Math.abs(extra), t = fixed?.w.turn, onLeft = t ? Math.min(spare, t.findIndex(v => v !== 1) < 0 ? 0 : t.findIndex(v => v !== 1)) : 0;
          left = flow > 0 ? onLeft : extra - onLeft;
        }
        const room = Math.max(0, (wide - m.w.width) / 2), off = Math.max(-room, Math.min(room, (left + lanes[k] / 2 - total / 2) * LANE));
        moves.push({ m, n, off, even, ax: ax * sign, ay: ay * sign, rx: -ay, ry: ax, wide, single: list.length === 1, right: k > 0 && extra >= 0 && m.w.one && list[k - 1].w.one && list[k - 1].end === m.end });
      });
    }
  }
  // 4. Bend the ends into place.
  const busy = new Map(); for (const v of moves) busy.set(v.m.w, (busy.get(v.m.w) || 0) + 1);
  const originals = new Map(moves.map(v => [v.m.w, v.m.w.ns]));
  for (const { m, n, off, ax, ay, rx, ry, wide, single, even, right } of moves) {
    const { w, end } = m, ns = originals.get(w), len = length(ns), goal = { x: n.x + rx * off, y: n.y + ry * off };
    let R = Math.min(even ? 22 : single ? 32 : 58, len * (busy.get(w) > 1 ? 0.46 : 0.85));
    // Leave the next junction along the road where it is.
    let d = 0; for (let i = 1; i < ns.length - 1; i++) { const a = ns[end ? ns.length - i : i - 1], b = ns[end ? ns.length - 1 - i : i]; d += Math.hypot(b.x - a.x, b.y - a.y); if (d > 14 && (at.get(b)?.length || 0) > 1) { R = Math.min(R, d); break; } }
    let p, tx, ty;
    for (;;) { p = walk(ns, end, R); const q = walk(ns, end, Math.min(len, R + 4)), o = walk(ns, end, Math.max(0, R - 4)), l = Math.hypot(o.x - q.x, o.y - q.y) || 1; tx = (o.x - q.x) / l; ty = (o.y - q.y) / l; if (R < 14 || tx * -ax + ty * -ay > 0.6) break; R *= 0.75; }
    const chord = Math.hypot(goal.x - p.x, goal.y - p.y), bend = [], N = 9;
    for (let i = 0; i <= N; i++) { const u = i / N, a = 2 * u ** 3 - 3 * u * u + 1, b = u ** 3 - 2 * u * u + u, c = -2 * u ** 3 + 3 * u * u, e = u ** 3 - u * u; bend.push({ x: a * p.x + b * chord * tx + c * goal.x - e * chord * ax, y: a * p.y + b * chord * ty + c * goal.y - e * chord * ay, h: walk(ns, end, R * (1 - u)).h, edges: [], ways: new Set() }); }
    // Keep what lies beyond the bend.
    const keep = end ? w.ns.slice(0, w.ns.length - p.i) : w.ns.slice(p.i); w.ns = end ? [...keep, ...bend] : [...bend.reverse(), ...keep];
    const own = (end === 1 ? 1 : -1) * (rx * ay - ry * ax > 0 ? 1 : -1);      // does the road's own right-hand side point the same way as the shared one?
    (w.join ||= [null, null])[end] = single && Math.abs(wide - w.width) > 0.1 ? (own > 0 ? [-wide / 2 - off, wide / 2 - off] : [off - wide / 2, off + wide / 2]) : 'flat';
    if (right) (w.beside ||= [0, 0])[end] = own > 0 ? -1 : 1;      // the edge shared with the road next to it: dashed once they touch
  }
  return out;
}
