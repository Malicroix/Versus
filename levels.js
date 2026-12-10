'use strict';
// Versus - génération des obstacles par niveau et géométrie (unités : cm)

const TAU = Math.PI * 2;
const rnd = (a, b) => a + Math.random() * (b - a);

// ---- Formes de base (contours centrés sur 0,0) ----
function blob(size) {
  const n = 64, waves = [];
  for (let k = 2; k <= 5; k++) waves.push([k, rnd(0, 0.22) / (k - 1) * 1.6, rnd(0, TAU)]);
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    let r = 1; for (const [k, amp, ph] of waves) r += amp * Math.sin(k * a + ph);
    pts.push([Math.cos(a) * size * r, Math.sin(a) * size * r]);
  }
  return pts;
}

function crescent(size) {
  // disque de rayon R amputé d'un disque de rayon r décalé de d
  const R = size, r = R * rnd(0.7, 0.9), d = R * rnd(0.35, 0.6);
  const x = (d * d + R * R - r * r) / (2 * d), y = Math.sqrt(Math.max(0, R * R - x * x));
  const alpha = Math.atan2(y, x), beta = Math.atan2(y, x - d), pts = [], n = 40;
  for (let i = 0; i <= n; i++) { const a = alpha + (i / n) * (TAU - 2 * alpha); pts.push([Math.cos(a) * R, Math.sin(a) * R]); }
  for (let i = 1; i < n; i++) { const a = TAU - beta - (i / n) * (TAU - 2 * beta); pts.push([d + Math.cos(a) * r, Math.sin(a) * r]); }
  return pts;
}

function arc(size) {
  // anneau ouvert en forme de C, épaisseur irrégulière
  const span = rnd(3.6, 5.2), r2 = size, r1 = size * rnd(0.55, 0.72), n = 36, pts = [];
  const ph = rnd(0, TAU), wob = rnd(0.03, 0.09);
  for (let i = 0; i <= n; i++) { const a = -span / 2 + (i / n) * span; const w = 1 + wob * Math.sin(3 * a + ph); pts.push([Math.cos(a) * r2 * w, Math.sin(a) * r2 * w]); }
  for (let i = n; i >= 0; i--) { const a = -span / 2 + (i / n) * span; pts.push([Math.cos(a) * r1, Math.sin(a) * r1]); }
  return pts;
}

function star(size) {
  const k = Math.floor(rnd(4, 8)), inner = rnd(0.45, 0.65), n = k * 2, pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU, r = (i % 2 ? inner : 1) * size * rnd(0.9, 1.1);
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return pts;
}

function peanut(size) {
  const n = 64, pinch = rnd(0.25, 0.45), lobe = rnd(0, 0.12), pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const r = size * (1 - pinch + pinch * Math.abs(Math.cos(a)) + lobe * Math.cos(a));
    pts.push([Math.cos(a) * r, Math.sin(a) * r * 0.85]);
  }
  return pts;
}

const MAKERS = [blob, crescent, arc, star, peanut];

function makeShape(cx, cy, size) {
  const raw = MAKERS[Math.floor(Math.random() * MAKERS.length)](size);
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
  if (level === 1) { shapes.push(makeShape(W / 2, H / 2, rnd(2.5, 4.5))); return shapes; }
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
    shapes.push(makeShape(best[0], best[1], size));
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
