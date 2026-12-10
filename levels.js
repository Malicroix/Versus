'use strict';
// Versus - génération des obstacles par niveau et géométrie (unités : cm)

const TAU = Math.PI * 2;
const rnd = (a, b) => a + Math.random() * (b - a);

// ---- Formes géométriques (contours centrés sur 0,0, « size » ≈ rayon englobant) ----
function regular(k, size, phase = 0) {
  const pts = [];
  for (let i = 0; i < k; i++) { const a = phase + (i / k) * TAU; pts.push([Math.cos(a) * size, Math.sin(a) * size]); }
  return pts;
}
function ellipsePts(rx, ry, n = 48) {
  const pts = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * TAU; pts.push([Math.cos(a) * rx, Math.sin(a) * ry]); }
  return pts;
}

const GEO = {
  carre: (s) => regular(4, s, Math.PI / 4),
  rond: (s) => ellipsePts(s * 0.85, s * 0.85),
  rectangle: (s) => { const w = s * 0.95, h = s * 0.45; return [[-w, -h], [w, -h], [w, h], [-w, h]]; },
  lune: (s) => {
    // disque de rayon R amputé d'un disque de rayon r décalé de d
    const R = s, r = R * 0.8, d = R * 0.45;
    const x = (d * d + R * R - r * r) / (2 * d), y = Math.sqrt(Math.max(0, R * R - x * x));
    const alpha = Math.atan2(y, x), beta = Math.atan2(y, x - d), pts = [], n = 40;
    for (let i = 0; i <= n; i++) { const a = alpha + (i / n) * (TAU - 2 * alpha); pts.push([Math.cos(a) * R, Math.sin(a) * R]); }
    for (let i = 1; i < n; i++) { const a = TAU - beta - (i / n) * (TAU - 2 * beta); pts.push([d + Math.cos(a) * r, Math.sin(a) * r]); }
    return pts;
  },
  losange: (s) => [[0, -s], [s * 0.6, 0], [0, s], [-s * 0.6, 0]],
  triangle: (s) => regular(3, s, -Math.PI / 2),
  pentagone: (s) => regular(5, s, -Math.PI / 2),
  hexagone: (s) => regular(6, s),
  octogone: (s) => regular(8, s, Math.PI / 8),
  ellipse: (s) => ellipsePts(s, s * 0.55),
  etoile: (s) => { const pts = []; for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i / 10) * TAU, r = i % 2 ? s * 0.45 : s; pts.push([Math.cos(a) * r, Math.sin(a) * r]); } return pts; },
  croix: (s) => { const a = s * 0.75, b = s * 0.27; return [[-b, -a], [b, -a], [b, -b], [a, -b], [a, b], [b, b], [b, a], [-b, a], [-b, b], [-a, b], [-a, -b], [-b, -b]]; },
  trapeze: (s) => [[-s * 0.5, -s * 0.5], [s * 0.5, -s * 0.5], [s * 0.95, s * 0.5], [-s * 0.95, s * 0.5]],
  demicercle: (s) => { const pts = []; for (let i = 0; i <= 24; i++) { const a = Math.PI + (i / 24) * Math.PI; pts.push([Math.cos(a) * s, Math.sin(a) * s + s * 0.4]); } return pts; },
};

// ---- Formes biscornues : contour en étoile avec rayons et angles très irréguliers ----
function jagged(size) {
  const n = Math.floor(rnd(9, 17)), pts = [];
  const angles = [];
  for (let i = 0; i < n; i++) angles.push((i + rnd(-0.4, 0.4)) / n * TAU);
  angles.sort((a, b) => a - b);
  for (const a of angles) {
    let r = size * rnd(0.45, 1.05);
    if (Math.random() < 0.18) r = size * rnd(0.25, 0.4);   // encoche profonde
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  // quelques sommets intermédiaires pour casser les arêtes droites
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    out.push(p);
    if (Math.random() < 0.5) {
      const t = rnd(0.3, 0.7), k = rnd(0.75, 1.2);
      out.push([(p[0] + (q[0] - p[0]) * t) * k, (p[1] + (q[1] - p[1]) * t) * k]);
    }
  }
  return out;
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// Chaque arène tire un style : géométrique (jamais deux fois la même forme) ou biscornu
function makePicker() {
  if (Math.random() < 0.5) {
    const deck = shuffle(Object.keys(GEO));
    return { style: 'geo', next: () => GEO[deck.pop()] };
  }
  return { style: 'irregular', next: () => jagged };
}

function makeShape(cx, cy, size, maker) {
  const raw = maker(size);
  const rot = rnd(0, TAU), c = Math.cos(rot), s = Math.sin(rot);
  const pts = raw.map(([x, y]) => [+(cx + x * c - y * s).toFixed(3), +(cy + x * s + y * c).toFixed(3)]);
  return withBox(pts);
}

function withBox(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { pts, box: [x0, y0, x1, y1] };
}

// ---- Niveau : n formes (niveau 1 = une forme au centre) ----
function generateLevel(level, W, H) {
  const shapes = [];
  if (level <= 0) return shapes;
  const pick = makePicker();
  if (level === 1) { shapes.push(makeShape(W / 2, H / 2, rnd(2.5, 4.5), pick.next())); return shapes; }
  const placed = [];
  for (let i = 0; i < level; i++) {
    const size = rnd(1.8, 3.6);
    let best = null, bestGap = -Infinity;
    for (let k = 0; k < 300; k++) {
      const c = [rnd(W * 0.15, W * 0.85), rnd(H * 0.2, H * 0.8)];
      const gap = placed.length ? Math.min(...placed.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1]) - p[2] - size)) : Infinity;
      if (gap > bestGap) { best = c; bestGap = gap; }
      if (gap >= 3) break;   // laisse un passage d'au moins 3 cm entre deux formes
    }
    placed.push([best[0], best[1], size]);
    shapes.push(makeShape(best[0], best[1], size, pick.next()));
  }
  return shapes;
}

// ---- Géométrie ----
function pointInPoly(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function distSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  let t = l ? ((px - ax) * dx + (py - ay) * dy) / l : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

// un disque (x, y, r) touche-t-il un obstacle ?
function circleHits(shapes, x, y, r) {
  for (const s of shapes) {
    const [x0, y0, x1, y1] = s.box;
    if (x < x0 - r || x > x1 + r || y < y0 - r || y > y1 + r) continue;
    if (pointInPoly(x, y, s.pts)) return true;
    const p = s.pts;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) if (distSeg(x, y, p[j][0], p[j][1], p[i][0], p[i][1]) < r) return true;
  }
  return false;
}

function segCross(ax, ay, bx, by, cx, cy, dx, dy) {
  const d1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const d2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  const d3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
  const d4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

// le segment [a, b] traverse-t-il un obstacle ? (tirs et ligne de vue)
function segmentBlocked(shapes, ax, ay, bx, by) {
  for (const s of shapes) {
    const [x0, y0, x1, y1] = s.box;
    if (Math.max(ax, bx) < x0 || Math.min(ax, bx) > x1 || Math.max(ay, by) < y0 || Math.min(ay, by) > y1) continue;
    if (pointInPoly(bx, by, s.pts)) return true;
    const p = s.pts;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) if (segCross(ax, ay, bx, by, p[j][0], p[j][1], p[i][0], p[i][1])) return true;
  }
  return false;
}

module.exports = { generateLevel, circleHits, segmentBlocked, MAX_LEVEL: 5 };
