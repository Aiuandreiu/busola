// Draws the map signs (logo + price plate) and road shields on demand as crisp canvas images.
import { BRANDS, logoUrl } from './brands.js';
import { CATS } from './categories.js';

const R = 3;                         // drawing scale, sharp on phone screens
const logos = new Map();
const FONT = '"Barlow Condensed", sans-serif';

function logo(slug) {
  if (!logos.has(slug)) logos.set(slug, new Promise(done => {
    const url = logoUrl(slug);
    if (!url) return done(null);
    const img = new Image();
    img.onload = () => done(img); img.onerror = () => done(null); img.src = url;
  }));
  return logos.get(slug);
}

const canvas = (w, h) => {
  const c = document.createElement('canvas');
  c.width = Math.ceil(w * R); c.height = Math.ceil(h * R);
  const g = c.getContext('2d'); g.scale(R, R);
  return [c, g];
};
const measure = canvas(1, 1)[1];
const textWidth = (t, font) => { measure.font = font; return measure.measureText(t).width; };
const pixels = (c, g) => g.getImageData(0, 0, c.width, c.height);

function pump(g, x, y, color) {                       // 14 x 16 pump glyph for stations with no known brand
  g.save(); g.translate(x, y); g.fillStyle = color; g.strokeStyle = color; g.lineWidth = 1.5; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); g.roundRect(0.5, 0.5, 8.5, 14.5, 1.4); g.fill();
  g.fillStyle = '#fff'; g.fillRect(2.3, 2.6, 4.9, 4);
  g.beginPath(); g.moveTo(9.5, 8.5); g.lineTo(10.8, 8.5); g.quadraticCurveTo(11.6, 8.5, 11.6, 9.4); g.lineTo(11.6, 12); g.quadraticCurveTo(12.6, 13.6, 13.4, 12); g.lineTo(13.4, 5.4); g.lineTo(11, 2.6); g.stroke();
  g.restore();
}

async function sign(slug, price, state) {
  const img = await logo(slug), b = BRANDS[slug];
  const H = 26, pad = 4, tip = 5, m = 3;              // m leaves room for the shadow
  const priceFont = `700 17px ${FONT}`, plateFont = `700 13px ${FONT}`;
  const plate = b && !img ? b.label.split(' ')[0] : '';
  let lw = 14, lh = 16;
  if (img) { const k = Math.min(19 / img.height, 44 / img.width); lw = img.width * k; lh = img.height * k; }
  else if (plate) { lw = textWidth(plate, plateFont) + 8; lh = 18; }
  const box = Math.max(lw, 18);
  const pw = price ? textWidth(price, priceFont) + 6 : 0;
  const W = pad + box + pad + pw;
  const [c, g] = canvas(W + 2 * m, H + tip + 2 * m);
  g.translate(m, m);

  const best = state === 'best', fill = best ? '#0a7a42' : '#ffffff';
  const path = new Path2D(); path.roundRect(0, 0, W, H, 6);
  path.moveTo(W / 2 - 5, H - 0.5); path.lineTo(W / 2, H + tip); path.lineTo(W / 2 + 5, H - 0.5); path.closePath();
  g.save(); g.shadowColor = 'rgba(12,22,20,.45)'; g.shadowBlur = 3 * R; g.shadowOffsetY = 1 * R; g.fillStyle = fill; g.fill(path); g.restore();
  g.fillStyle = fill; g.fill(path);
  if (best) { g.fillStyle = '#fff'; g.beginPath(); g.roundRect(2, 2, box + 2 * pad - 4, H - 4, 4.5); g.fill(); }

  const lx = pad + (box - lw) / 2, ly = (H - lh) / 2;
  if (img) { g.imageSmoothingQuality = 'high'; g.drawImage(img, lx, ly, lw, lh); }
  else if (plate) {
    g.fillStyle = b.color; g.beginPath(); g.roundRect(lx, ly, lw, lh, 3); g.fill();
    g.fillStyle = '#fff'; g.font = plateFont; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(plate, lx + lw / 2, H / 2 + 0.7);
  } else pump(g, lx, ly, '#56625d');
  if (price) {
    g.font = priceFont; g.fillStyle = best ? '#fff' : '#17201d'; g.textAlign = 'left'; g.textBaseline = 'middle';
    g.fillText(price, pad * 2 + box, H / 2 + 1);
  }
  return pixels(c, g);
}

/** Road numbers in the colours of Romanian road signs; a neutral plate anywhere else. */
function shield(ref) {
  const t = ref.split(/[;,/]/)[0].trim().slice(0, 9);
  const [bg, fg, line] = /^(A\d|E ?\d)/.test(t) ? ['#0b7a4b', '#fff', '#fff'] : /^DN/.test(t) ? ['#c4262e', '#fff', '#fff']
    : /^DJ/.test(t) ? ['#1c5fb0', '#fff', '#fff'] : ['#fdfdfb', '#39443f', '#7d8882'];
  const font = `700 11px ${FONT}`, W = textWidth(t, font) + 9, H = 15;
  const [c, g] = canvas(W + 2, H + 2);
  g.fillStyle = bg; g.beginPath(); g.roundRect(1, 1, W, H, 3); g.fill();
  g.strokeStyle = line; g.lineWidth = 0.9; g.beginPath(); g.roundRect(2, 2, W - 2, H - 2, 2); g.stroke();
  g.fillStyle = fg; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, 1 + W / 2, 1 + H / 2 + 0.6);
  return pixels(c, g);
}

/** Black or white text, whichever reads better on the given colour. */
export function inkOn(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 165 ? '#17201d' : '#ffffff';
}

function poi(cat) {
  const [c, g] = canvas(24, 24), k = CATS[cat];
  if (!k) return pixels(c, g);
  g.fillStyle = '#fff'; g.beginPath(); g.arc(12, 12, 11.5, 0, 7); g.fill();
  g.fillStyle = k.color; g.beginPath(); g.arc(12, 12, 10.3, 0, 7); g.fill();
  g.translate(5.4, 5.4); g.scale(0.55, 0.55); g.strokeStyle = '#fff'; g.lineWidth = 2.6; g.lineCap = g.lineJoin = 'round'; g.stroke(new Path2D(k.glyph));
  return pixels(c, g);
}

const BODY = 'M7.5 4h9A2.5 2.5 0 0 1 19 6.5v9a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 15.5v-9A2.5 2.5 0 0 1 7.5 4zM5 12h14M8 18v3M16 18v3';
const RIDE = { bus: BODY, tram: BODY + 'M12 4V.5M8.5.5h7', trolley: BODY + 'M10 4L6 .3M15 4l-4-3.7', metro: 'M4.5 18V6l7.5 8 7.5-8v12' };
/** A bus, trolleybus, tram or metro plate with its line number; a dashed edge means "estimated". */
function vehicle(n, color, live, kind) {
  const font = `700 14px ${FONT}`, tw = textWidth(n, font), W = 18 + tw + 7, H = 20, ink = inkOn(color), [c, g] = canvas(W + 6, H + 6);
  g.translate(3, 3); g.shadowColor = 'rgba(12,22,20,.5)'; g.shadowBlur = 2.5 * R;
  g.fillStyle = '#fff'; g.beginPath(); g.roundRect(-1.5, -1.5, W + 3, H + 3, 7); g.fill(); g.shadowColor = 'transparent';
  g.fillStyle = color; g.beginPath(); g.roundRect(0, 0, W, H, 5.5); g.fill();
  if (!live) { g.strokeStyle = ink; g.lineWidth = 0.9; g.setLineDash([2, 2]); g.beginPath(); g.roundRect(1.3, 1.3, W - 2.6, H - 2.6, 4.3); g.stroke(); g.setLineDash([]); }
  g.save(); g.translate(3.5, 3.2); g.scale(0.56, 0.56); g.strokeStyle = ink; g.lineWidth = 2.3; g.lineCap = g.lineJoin = 'round'; g.stroke(new Path2D(RIDE[kind] || BODY)); g.restore();
  g.fillStyle = ink; g.font = font; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(n, 18.5, H / 2 + 0.7);
  return pixels(c, g);
}

function metro() {
  const [c, g] = canvas(22, 22);
  g.fillStyle = '#fff'; g.beginPath(); g.roundRect(0.5, 0.5, 21, 21, 5.5); g.fill();
  g.fillStyle = '#1b4fa0'; g.beginPath(); g.roundRect(2, 2, 18, 18, 4); g.fill();
  g.strokeStyle = '#fff'; g.lineWidth = 2.4; g.lineCap = g.lineJoin = 'round'; g.stroke(new Path2D('M6.5 15.5V7l4.5 5 4.5-5v8.5'));
  return pixels(c, g);
}

function pin() {
  const [c, g] = canvas(32, 42);
  g.shadowColor = 'rgba(12,22,20,.45)'; g.shadowBlur = 3 * R; g.fillStyle = '#d4313c';
  g.beginPath(); g.moveTo(16, 39); g.bezierCurveTo(13, 30, 4, 25, 4, 15.5); g.arc(16, 15.5, 12, Math.PI, 0); g.bezierCurveTo(28, 25, 19, 30, 16, 39); g.fill();
  g.shadowColor = 'transparent'; g.fillStyle = '#fff'; g.beginPath(); g.arc(16, 15.5, 4.6, 0, 7); g.fill();
  return pixels(c, g);
}

export const signId = (brand, price, state) => `sign|${brand}|${price}|${state}`;

export function install(map) {
  map.setMissingStyleImageResolver(async id => {
    const [kind, a, b, c, d] = id.split('|');
    const data = kind === 'sign' ? await sign(a, b, c) : kind === 'shield' ? shield(a) : kind === 'poi' ? poi(a) : kind === 'veh' ? vehicle(a, b, c === 'live', d) : kind === 'metro' ? metro() : kind === 'pin' ? pin() : null;
    if (data && !map.hasImage(id)) map.addImage(id, data, { pixelRatio: R });
  });
}
