// The life on the sea floor: rocks, corals, sponges, anemones, weed, kelp and the creatures swimming over them. Shapes are built here as
// indexed soups, then flattened into the renderer's own mesh with one flat colour a face. Low tessellation: they are seen at a few hundred pixels.
import { Mesh } from './mesh.js';

let DETAIL = 0.4, FAR = true; // coarse copies; the swimming creatures are built finer
const ANIM = { FISH: 2, WING: 3, JELLY: 5 };
const V3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scl: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
};
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// deterministic RNG so the world is the same every visit
function mulberry(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash3i(x, y, z) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 1440662683);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise3d(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  let fx = x - xi, fy = y - yi, fz = z - zi;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const c = (i, j, k) => hash3i(xi + i, yi + j, zi + k);
  return lerp(lerp(lerp(c(0, 0, 0), c(1, 0, 0), fx), lerp(c(0, 1, 0), c(1, 1, 0), fx), fy),
    lerp(lerp(c(0, 0, 1), c(1, 0, 1), fx), lerp(c(0, 1, 1), c(1, 1, 1), fx), fy), fz);
}
class Soup {
  constructor() { this.p = []; this.n = []; this.c = []; this.i = []; }
  get count() { return this.p.length / 3; }
  vert(p, n, c, w = 0) { this.p.push(p[0], p[1], p[2]); this.n.push(n[0], n[1], n[2]); this.c.push(c[0], c[1], c[2], w); return this.count - 1; }
  tri(a, b, c) { this.i.push(a, b, c); }
  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); }
  // grid of (nu+1)x(nv+1) vertices from fn(u,v) -> {p, c, w}; normals derived from neighbours
  surface(nu, nv, fn) {
    nu = Math.max(3, Math.round(nu * DETAIL));
    const base = this.count, pts = [];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) pts.push(fn(i / nu, j / nv, i, j));
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = base + j * (nu + 1) + i;
      this.quad(a, a + 1, a + nu + 2, a + nu + 1);
    }
    for (const q of pts) this.vert(q.p, [0, 0, 0], q.c, q.w || 0);
  }
  tube(path, radii, sides, color, weights) {
    const rings = path.length;
    this.surface(sides, rings - 1, (u, v, i, j) => {
      const t = V3.norm(V3.sub(path[Math.min(j + 1, rings - 1)], path[Math.max(j - 1, 0)]));
      const ref = Math.abs(t[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
      const a = V3.norm(V3.cross(ref, t)), b = V3.cross(t, a);
      const ang = -u * Math.PI * 2, r = radii[j];
      return {
        p: V3.add(path[j], V3.add(V3.scl(a, Math.cos(ang) * r), V3.scl(b, Math.sin(ang) * r))),
        c: typeof color === 'function' ? color(j / (rings - 1)) : color,
        w: weights ? weights[j] : 0,
      };
    });
  }
  ellipsoid(c, r, color, nu = 14, nv = 10, disp = null, w = 0) {
    nv = Math.max(3, Math.round(nv * DETAIL));
    this.surface(nu, nv, (u, v) => {
      const th = (1 - v) * Math.PI, ph = u * Math.PI * 2;
      const n = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
      const k = disp ? disp(n) : 1;
      return { p: [c[0] + n[0] * r[0] * k, c[1] + n[1] * r[1] * k, c[2] + n[2] * r[2] * k], c: typeof color === 'function' ? color(n, k) : color, w };
    });
  }
  // thin double-sided blade (fins, leaves)
  fin(pts, color, w = 0) {
    const n = V3.norm(V3.cross(V3.sub(pts[1], pts[0]), V3.sub(pts[pts.length - 1], pts[0])));
    const ids = pts.map((p) => this.vert(p, n, color, w));
    for (let i = 1; i < ids.length - 1; i++) this.tri(ids[0], ids[i], ids[i + 1]);
  }
}

function rockMesh(seed) {
  const m = new Soup();
  m.ellipsoid([0, 0, 0], [1, 0.75, 1], [1, 1, 1], 22, 16, (n) => {
    const a = noise3d(n[0] * 1.7 + seed, n[1] * 1.7, n[2] * 1.7), b = noise3d(n[0] * 4.5, n[1] * 4.5 + seed, n[2] * 4.5);
    return 0.62 + a * 0.62 + (b - 0.5) * 0.28;
  });
  return m;
}
function branchCoral(seed) {
  const m = new Soup(), R = mulberry(seed);
  const grow = (p, dir, r, depth) => {
    const L = 0.22 + R() * 0.14;
    const mid = V3.add(V3.add(p, V3.scl(dir, L * 0.5)), [(R() - 0.5) * 0.07, 0.02, (R() - 0.5) * 0.07]);
    const end = V3.add(mid, V3.scl(V3.norm([dir[0], dir[1] + 0.45, dir[2]]), L * 0.5));
    const tip = depth <= 0;
    m.tube(FAR ? [p, end] : [p, mid, end], FAR ? [r, tip ? r * 0.55 : r * 0.7] : [r, r * 0.85, tip ? r * 0.55 : r * 0.7], 6, (t) => (tip ? [1 + t * 0.5, 1 + t * 0.5, 1 + t * 0.5] : [1, 1, 1]), null);
    if (tip) return;
    const n = 2 + (R() < 0.35 ? 1 : 0);
    for (let k = 0; k < n; k++) grow(end, V3.norm([dir[0] + (R() - 0.5) * 1.7, dir[1] + R() * 0.4, dir[2] + (R() - 0.5) * 1.7]), r * 0.73, depth - 1);
  };
  for (let k = 0; k < 3; k++) grow([0, -0.05, 0], V3.norm([(R() - 0.5), 0.9, (R() - 0.5)]), 0.11, 3);
  return m;
}
function brainCoral() {
  const m = new Soup();
  m.ellipsoid([0, 0.15, 0], [0.55, 0.42, 0.55], (n) => {
    const g = Math.sin(noise3d(n[0] * 3.2, n[1] * 3.2, n[2] * 3.2) * 38);
    const s = 0.65 + 0.55 * smooth(-0.3, 0.6, g); return [s, s, s];
  }, 48, 30, (n) => 1 + 0.035 * Math.sin(noise3d(n[0] * 3.2, n[1] * 3.2, n[2] * 3.2) * 38));
  return m;
}
function fanCoral(seed) {
  const m = new Soup(), R = mulberry(seed);
  const grow = (p, ang, r, depth) => {
    const L = 0.17 + R() * 0.08;
    const e = [p[0] + Math.sin(ang) * L, p[1] + Math.cos(ang) * L, p[2] + (R() - 0.5) * 0.04];
    if (!FAR || depth > 0) m.tube([p, e], [r, r * (FAR && depth === 1 ? 1.1 : 0.75)], 4, [1, 1, 1], [clamp(p[1], 0, 1) * 0.5, clamp(e[1], 0, 1) * 0.5]);
    if (depth > 0) { grow(e, ang - 0.25 - R() * 0.4, r * 0.75, depth - 1); grow(e, ang + 0.25 + R() * 0.4, r * 0.75, depth - 1); if (R() < 0.4) grow(e, ang + (R() - 0.5) * 0.2, r * 0.6, depth - 1); }
  };
  grow([0, -0.05, 0], 0, 0.035, 5);
  return m;
}
function tubeSponge(seed) {
  const m = new Soup(), R = mulberry(seed);
  for (let k = 0; k < 6; k++) {
    const x = (R() - 0.5) * 0.45, z = (R() - 0.5) * 0.45, h = 0.3 + R() * 0.6, r = 0.05 + R() * 0.05;
    const lean = [(R() - 0.5) * 0.2, 0, (R() - 0.5) * 0.2];
    const path = [0, 0.35, 0.7, 0.95, 1].map((t) => [x + lean[0] * t, h * t - 0.05, z + lean[2] * t]);
    m.tube(path, [r * 0.7, r, r * 1.1, r * 1.3, r * 1.15], 10, (t) => [0.7 + t * 0.5, 0.7 + t * 0.5, 0.7 + t * 0.5]);
    m.tube([path[4], [path[4][0], path[4][1] - h * 0.3, path[4][2]]], [r * 1.1, r * 0.6], 10, [0.18, 0.18, 0.18]);
  }
  return m;
}
function anemone(seed) {
  const m = new Soup(), R = mulberry(seed);
  m.ellipsoid([0, 0.04, 0], [0.2, 0.12, 0.2], [0.5, 0.35, 0.35], 12, 8);
  for (let k = 0; k < (FAR ? 18 : 40); k++) {
    const a = R() * Math.PI * 2, rr = Math.sqrt(R()) * 0.17, h = 0.2 + R() * 0.18;
    const s = [Math.cos(a) * rr, 0.1, Math.sin(a) * rr];
    const e = [s[0] * 2.1, 0.1 + h, s[2] * 2.1];
    const mid = [(s[0] + e[0]) / 2, 0.1 + h * 0.65, (s[2] + e[2]) / 2];
    m.tube([s, mid, e], FAR ? [0.03, 0.022, 0.024] : [0.019, 0.015, 0.017], 5, (t) => [1, 0.8 + t * 0.4, 0.9 + t * 0.3], [0.1, 0.5, 1]);
  }
  return m;
}
function starfish() {
  const m = new Soup();
  for (let k = 0; k < 5; k++) {
    const a = k / 5 * Math.PI * 2;
    const p = [0, 0.3, 0.65, 1].map((t) => [Math.cos(a) * t * 0.5, 0.05 - t * 0.03, Math.sin(a) * t * 0.5]);
    m.tube(p, [0.1, 0.07, 0.045, 0.012], 7, [1, 1, 1]);
  }
  return m;
}
function kelp(seed) {           // unit height, scaled per instance
  const m = new Soup(), R = mulberry(seed), SEG = 22;
  const path = [], rad = [], w = [];
  for (let j = 0; j <= SEG; j++) {
    const t = j / SEG;
    path.push([Math.sin(t * 7 + seed) * 0.025, t, Math.cos(t * 5 + seed) * 0.025]); rad.push(0.006 * (1.2 - t * 0.6)); w.push(t);
  }
  m.tube(path, rad, 5, [0.5, 0.45, 0.15], w);
  for (let k = 2; k < SEG; k++) {
    const p = path[k], a = k * 2.4 + R(), t = k / SEG;
    const d = [Math.cos(a), 0, Math.sin(a)], s = [-d[2], 0, d[0]];
    const L = 0.09 + R() * 0.05;
    const at = (u, side) => [p[0] + d[0] * L * u + s[0] * side, p[1] + u * 0.055 + Math.sin(u * 9 + k) * 0.004, p[2] + d[2] * L * u + s[2] * side];
    const col = [0.75 + R() * 0.3, 0.7 + R() * 0.2, 0.18];
    m.fin([at(0, 0), at(0.3, 0.014), at(0.7, 0.016), at(1, 0), at(0.7, -0.012), at(0.3, -0.011)], col, t);
  }
  return m;
}
function seagrass(seed) {
  const m = new Soup(), R = mulberry(seed);
  for (let k = 0; k < (FAR ? 10 : 20); k++) {
    const x = (R() - 0.5) * 0.9, z = (R() - 0.5) * 0.9, h = 0.25 + R() * 0.45, a = R() * 6.28, wd = FAR ? 0.022 : 0.015;
    const s = [Math.cos(a) * wd, 0, Math.sin(a) * wd], lean = [(R() - 0.5) * 0.25, 0, (R() - 0.5) * 0.25];
    const base = m.count, n = V3.norm([-s[2], 0.3, s[0]]);
    const segs = FAR ? 1 : 3;
    for (let j = 0; j <= segs; j++) {
      const t = j / segs, c = [x + lean[0] * t * t, h * t - 0.03, z + lean[2] * t * t], f = 1 - t * t * 0.8;
      const col = [0.22 + t * 0.2, 0.42 + t * 0.22, 0.1];
      m.vert(V3.add(c, V3.scl(s, f)), n, col, t); m.vert(V3.sub(c, V3.scl(s, f)), n, col, t);
    }
    for (let j = 0; j < segs; j++) { const q = base + j * 2; m.quad(q, q + 1, q + 3, q + 2); }
  }
  return m;
}
// streamlined fish body, length 1, facing +z, countershaded
function fishMesh(opt = {}) {
  const m = new Soup();
  const o = Object.assign({ tall: 0.17, wide: 0.065, nu: 12, nv: 16, back: [0.55, 0.65, 0.8], belly: [1.25, 1.25, 1.2], stripe: true, shark: false }, opt);
  const prof = (z) => { const t = z + 0.5; return Math.max(0.04, Math.pow(Math.sin(Math.PI * clamp(t * 0.9 + 0.04, 0, 1)), 0.8) * smooth(-0.08, 0.35, t)); };
  m.surface(o.nu, o.nv, (u, v) => {
    const z = -0.38 + v * 0.88, a = -u * Math.PI * 2, r = prof(z);
    const y = Math.sin(a), x = Math.cos(a);
    const k = smooth(-0.55, 0.55, y);
    let c = [lerp(o.belly[0], o.back[0], k), lerp(o.belly[1], o.back[1], k), lerp(o.belly[2], o.back[2], k)];
    if (o.stripe && Math.abs(y) < 0.2) c = [c[0] * 1.25, c[1] * 1.2, c[2] * 0.8];
    if (z > 0.3 && z < 0.37 && y > 0.05 && y < 0.55 && Math.abs(x) > 0.6) c = [0.03, 0.03, 0.04];
    return { p: [x * r * o.wide, y * r * o.tall, z], c };
  });
  const fc = o.back;
  m.fin([[0, 0.01, -0.36], [0, o.tall * (o.shark ? 1.9 : 1.05), -0.55 - (o.shark ? 0.06 : 0)], [0, 0, -0.45], [0, -o.tall * (o.shark ? 0.9 : 1.05), -0.55]], fc);
  m.fin([[0, o.tall * 0.8, 0.12], [0, o.tall * (o.shark ? 2.1 : 1.45), -0.06], [0, o.tall * 0.55, -0.12]], fc);
  m.fin([[0, -o.tall * 0.7, -0.08], [0, -o.tall * 1.2, -0.24], [0, -o.tall * 0.4, -0.24]], fc);
  for (const s of [-1, 1]) m.fin([[s * o.wide * 0.8, -o.tall * 0.35, 0.2], [s * (o.wide + (o.shark ? 0.2 : 0.07)), -o.tall * (o.shark ? 0.9 : 0.55), 0.02], [s * o.wide * 0.7, -o.tall * 0.4, 0.06]], fc);
  return m;
}
function mantaMesh() {          // wingspan 2 (x), facing +z
  const m = new Soup();
  for (const side of [1, -1]) {   // top and bottom skins
    m.surface(30, 14, (u, v) => {
      const x = u * 2 - 1, ax = Math.abs(x);
      const lead = 0.42 - Math.pow(ax, 1.5) * 0.55, trail = -0.34 + Math.pow(ax, 0.7) * 0.2 - ax * 0.1;
      const z = lerp(trail, Math.max(lead, trail + 0.005), v);
      const th = 0.12 * Math.pow(Math.max(0, 1 - ax * 1.25), 1.6) * Math.sin(Math.PI * clamp(v, 0.02, 0.98)) + 0.006 * (1 - ax);
      const dark = side > 0 ? (noise3d(x * 5, v * 5, 1) > 0.72 && ax < 0.5 ? [0.35, 0.37, 0.42] : [0.07, 0.09, 0.13]) : [0.85, 0.87, 0.88];
      return { p: [side > 0 ? x : x, th * side, z], c: dark };
    });
  }
  m.tube([[0, 0, -0.3], [0, 0, -0.7], [0, 0, -1.1]], [0.025, 0.012, 0.003], 6, [0.07, 0.09, 0.12]);
  for (const s of [-1, 1]) m.tube([[s * 0.09, 0, 0.38], [s * 0.12, -0.01, 0.52], [s * 0.1, -0.03, 0.6]], [0.035, 0.022, 0.008], 6, [0.1, 0.12, 0.16]);
  return m;
}
function turtleMesh() {
  const m = new Soup();
  m.ellipsoid([0, 0.03, 0], [0.34, 0.17, 0.44], (n) => {
    const p = Math.abs(Math.sin(n[0] * 9) * Math.sin(n[2] * 7.5));
    return n[1] > -0.1 ? (p < 0.12 ? [0.45, 0.38, 0.16] : [0.17 + p * 0.1, 0.2 + p * 0.06, 0.07]) : [0.75, 0.68, 0.4];
  }, 32, 20);
  m.ellipsoid([0, 0.05, 0.53], [0.1, 0.09, 0.14], (n) => (Math.abs(n[0]) > 0.82 && n[1] > 0.1 ? [0.02, 0.02, 0.02] : [0.35, 0.4, 0.22]));
  const skin = [0.3, 0.36, 0.2];
  for (const s of [-1, 1]) {
    m.surface(8, 3, (u, v) => ({ p: [s * (0.25 + u * 0.62), 0.0, lerp(0.16 - u * 0.28, 0.32 - u * u * 0.42, v)], c: noise3d(u * 14, v * 6, 2) > 0.6 ? [0.55, 0.55, 0.3] : skin }));
    m.surface(4, 2, (u, v) => ({ p: [s * (0.22 + u * 0.22), -0.02, lerp(-0.42 - u * 0.14, -0.28 - u * 0.2, v)], c: skin }));
  }
  return m;
}
function jellyMesh() {
  const m = new Soup();
  m.surface(24, 10, (u, v) => {
    const th = (1 - v) * Math.PI * 0.56, ph = u * Math.PI * 2;
    const s = 0.75 + 0.3 * (Math.floor(u * 16) % 2) * (1 - v);
    return { p: [Math.sin(th) * Math.cos(ph) * 0.3, Math.cos(th) * 0.24, Math.sin(th) * Math.sin(ph) * 0.3], c: [s, s * 0.75, s] };
  });
  for (let k = 0; k < 14; k++) {
    const a = k / 14 * 6.283;
    const pts = [0, 1, 2, 3, 4, 5].map((j) => [Math.cos(a) * 0.24 + Math.sin(j * 2 + k) * 0.03, -j * 0.17, Math.sin(a) * 0.24 + Math.cos(j * 1.7 + k) * 0.03]);
    m.tube(pts, [0.007, 0.006, 0.005, 0.004, 0.003, 0.002], 4, [0.9, 0.7, 0.95]);
  }
  return m;
}

// ---------------------------------------------------------------- into the game's mesh
const lit = (c) => Math.min(1, Math.max(0, c) ** 0.72);
// put a soup into `m`: scaled, turned (yaw) and set down at (x, y, z). `tint` multiplies; `paint(x, y, z)` may give a face its own base colour
function stamp(m, q, x = 0, y = 0, z = 0, sc = 1, yaw = 0, tint = [1, 1, 1], paint) {
  const c = Math.cos(yaw) * sc, s = Math.sin(yaw) * sc, P = (i) => { const a = q.p[i * 3], b = q.p[i * 3 + 1], d = q.p[i * 3 + 2]; return [x + c * a + s * d, y + b * sc, z - s * a + c * d]; };
  for (let k = 0; k < q.i.length; k += 3) {
    const [i, j, l] = [q.i[k], q.i[k + 1], q.i[k + 2]], A = P(i), B = P(j), C = P(l), base = paint?.((A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3, (A[2] + B[2] + C[2]) / 3);
    m.tri(A, B, C, [0, 1, 2].map((n) => lit(((q.c[i * 4 + n] + q.c[j * 4 + n] + q.c[l * 4 + n]) / 3) * (base ? base[n] : tint[n]))));
  }
}
// rock is grown over: patches of green weed, pink crust and ochre on grey-brown stone
const stone = (x, y, z) => { const a = noise3d(x * 0.9, y * 0.9, z * 0.9), b = noise3d(x * 0.5 + 9, y * 0.5, z * 0.5); return b > 0.6 ? [0.1, 0.2, 0.08] : a > 0.66 ? [0.34, 0.12, 0.19] : a < 0.27 ? [0.46, 0.3, 0.09] : [0.2, 0.18, 0.15]; };

const CORAL = [[0.85, 0.25, 0.2], [0.95, 0.55, 0.12], [0.75, 0.22, 0.55], [0.35, 0.28, 0.75], [0.9, 0.8, 0.25], [0.25, 0.65, 0.55], [0.9, 0.45, 0.55], [0.8, 0.72, 0.5]];
const BRAIN = [[0.75, 0.62, 0.25], [0.45, 0.65, 0.3], [0.65, 0.42, 0.3]];
// what each world's floor carries: coral colours, how many reef mounds and loose corals, how much weed and grass
export const REEFS = {
  terra: { coral: CORAL, mounds: 16, loose: 100, grass: 200, kelp: 28, weed: [0.85, 0.75, 0.5] },
  asgard: { coral: [[0.6, 0.62, 0.68], [0.3, 0.4, 0.5], [0.45, 0.32, 0.26]], mounds: 12, loose: 24, grass: 130, kelp: 34, weed: [0.4, 0.55, 0.5] },
  atlantis: { coral: CORAL, mounds: 18, loose: 90, grass: 90, kelp: 14, weed: [0.5, 0.85, 0.7] },
  olympus: { coral: [[0.9, 0.5, 0.2], [0.8, 0.25, 0.2], [0.85, 0.78, 0.55]], mounds: 12, loose: 50, grass: 300, kelp: 16, weed: [0.9, 0.85, 0.45] },
};

let kit = null; // one of each, built once
const props = () => (kit ||= { rock: [rockMesh(1), rockMesh(13), rockMesh(29)], branch: [branchCoral(5), branchCoral(17)], brain: brainCoral(), fan: fanCoral(8), sponge: tubeSponge(3), anemone: anemone(4), star: starfish(), grass: seagrass(6) });

// places to put things round the wreck: `n` spots between `from` and `to`, none where something lies to be picked up (`keep`: [x, z])
export function spots(seed, n, from, to, keep = [], room = 2.5) {
  const R = mulberry(seed), out = [];
  for (let i = 0; out.length < n && i < n * 3; i++) {
    const a = R() * 6.283, d = from + Math.sqrt(R()) * (to - from), x = Math.cos(a) * d, z = Math.sin(a) * d, r = R(), q = R();
    if (!keep.some(([kx, kz]) => Math.hypot(x - kx, z - kz) < room)) out.push({ x, z, r, q, i: out.length });
  }
  return out;
}

// everything fixed to the floor round a wreck, as one mesh. `rise(x, z)` is the floor's height there
export function reefMesh(realm, seed, keep, rise, clear = 9) {
  const F = REEFS[realm] || REEFS.terra, K = props(), m = new Mesh(), R = mulberry(seed + 1), pick = (a) => a[(R() * a.length) | 0];
  const rock = (x, z, y, s) => stamp(m, pick(K.rock), x, y, z, s, R() * 6.28, undefined, stone);
  const coral = (x, z, y, big = 1) => {
    const t = R(), col = pick(F.coral), yaw = R() * 6.28, s = R();
    if (t < 0.36) stamp(m, pick(K.branch), x, y, z, (1 + s * 1.2) * big, yaw, col);
    else if (t < 0.5) stamp(m, K.brain, x, y - 0.05, z, (0.8 + s * 1.3) * big, yaw, pick(BRAIN));
    else if (t < 0.68) stamp(m, K.fan, x, y, z, (1.4 + s * 1.6) * big, yaw, col);
    else if (t < 0.82) stamp(m, K.sponge, x, y, z, (1 + s * 1.2) * big, yaw, col);
    else if (t < 0.95) stamp(m, K.anemone, x, y, z, (1.1 + s) * big, yaw, col);
    else stamp(m, K.star, x, y + 0.05, z, 0.8 + s * 0.6, yaw, col);
  };
  for (const p of spots(seed + 2, F.mounds, clear + 1, 40, keep, 4)) { // reef mounds: a rock crowned with coral
    const s = 0.9 + p.r * 1.7, y = rise(p.x, p.z) + s * 0.15; rock(p.x, p.z, y, s);
    for (let k = 0; k < 5 + s * 3; k++) { const a = R() * 6.28, rr = R() * s * 1.25, cx = p.x + Math.cos(a) * rr, cz = p.z + Math.sin(a) * rr; if (keep.some(([kx, kz]) => Math.hypot(cx - kx, cz - kz) < 2)) continue; coral(cx, cz, rr < s ? y + Math.sqrt(Math.max(0, 1 - (rr / (s * 1.15)) ** 2)) * s * 0.6 : rise(cx, cz)); }
  }
  for (const p of spots(seed + 3, F.loose, clear - 2, 38, keep, 2)) coral(p.x, p.z, rise(p.x, p.z), 0.85);
  for (const p of spots(seed + 4, 90, clear - 2, 58, keep, 1.5)) rock(p.x, p.z, rise(p.x, p.z), 0.15 + p.r * p.r * 0.7);
  for (const p of spots(seed + 5, F.grass * 2, clear - 2, 55, keep, 1.2)) if (noise3d(p.x * 0.09 + 11, seed % 17, p.z * 0.09) > 0.5) stamp(m, K.grass, p.x, rise(p.x, p.z), p.z, 1.4 + p.r * 1.3, p.q * 6.28);
  return m;
}

// a kelp stalk one unit tall (scaled up when placed, and swayed as a whole)
export function kelpMesh(realm, v) { const m = new Mesh(); stamp(m, kelp(v ? 4 : 1), 0, 0, 0, 1, 0, (REEFS[realm] || REEFS.terra).weed); return m; }

// a swimming creature in one of FRAMES poses of its stroke, nose toward +x. Colour it with the object's tint
export const FRAMES = 4;
const FISH = { tall: 0.27, stripe: false, back: [0.9, 0.9, 0.9], belly: [1.2, 1.2, 1.2] };
const BEASTS = {
  reefFish: [() => fishMesh(FISH), ANIM.FISH], fish: [() => fishMesh(), ANIM.FISH],
  shark: [() => fishMesh({ tall: 0.105, wide: 0.085, nu: 20, nv: 30, back: [0.22, 0.27, 0.32], belly: [0.82, 0.84, 0.84], stripe: false, shark: true }), ANIM.FISH],
  manta: [mantaMesh, ANIM.WING], turtle: [turtleMesh, ANIM.WING], jelly: [jellyMesh, ANIM.JELLY],
};
export function creatureMesh(kind, frame) {
  const [make, anim] = BEASTS[kind], fine = kind === 'manta' || kind === 'turtle' || kind === 'shark';
  if (fine) { DETAIL = 0.55; FAR = false; }
  const q = make(); DETAIL = 0.4; FAR = true;
  const ph = (frame / FRAMES) * 6.283, P = q.p;
  for (let k = 0; k < P.length; k += 3) {
    const x = P[k], y = P[k + 1], z = P[k + 2];
    if (anim === ANIM.FISH) { const t = clamp(0.35 - z, 0, 1); P[k] += Math.sin(z * 6 + ph) * t * t * 0.13; }
    else if (anim === ANIM.WING) { const w = Math.abs(x); P[k + 1] += Math.sin(ph - w * 2.2) * w * w * 0.55; }
    else { const n = Math.sin(ph + y * 2); P[k] = x * (1 + 0.18 * n) + Math.sin(ph + y * 3) * Math.max(-y, 0) * 0.12; P[k + 2] = z * (1 + 0.18 * n); }
  }
  const m = new Mesh(); stamp(m, q, 0, 0, 0, 1, Math.PI / 2); // built facing +z; turned to face +x
  return m;
}
