// Ship wakes. Each ship remembers where its stern has been for a few seconds. From that trail come, every frame: a ribbon spreading at the
// wake angle (about 19.5 degrees), which the renderer paints smooth on the water as churned foam down the middle and a crest along each edge,
// and the dark patch under the hull that makes her read as sitting in the sea. Nothing is allocated per frame.
import { wave } from './rules/sea.js';

export const TTL = 9, STEP = 2.5, MAX_PTS = 60, JUMP = 40, SPREAD = 0.354, MAX_WAKE = 30000, WAKE_FLOATS = 6;
const ACROSS = [-1, -0.5, 0, 0.5, 1], SHADE = [0.05, 0.14, 0.22], SHADOW_VERTS = 7 * 18;
// an eight-sided patch (reads as round at the game's pixel size)
const RING = Array.from({ length: 8 }, (_, i) => [Math.cos((i / 8) * Math.PI * 2), Math.sin((i / 8) * Math.PI * 2)]);

export const newTrail = () => ({ pts: [], arr: new Float32Array(SHADOW_VERTS * 9) });
// every wake in view this frame: per vertex x, z, distance off the keel line, half width, strength, age
export const newRibbons = () => ({ data: new Float32Array(MAX_WAKE * WAKE_FLOATS), n: 0 });

const stern = (x, z, yaw, L) => [x - Math.cos(yaw) * L * 0.95, z - Math.sin(yaw) * L * 0.95];
const power = (speed) => Math.max(0, Math.min(1, (speed - 1.2) / 8));

// remember the stern's path (call every frame); a teleport clears it
export function feed(w, x, z, yaw, L, speed, t) {
  const [sx, sz] = stern(x, z, yaw, L), last = w.pts[w.pts.length - 1];
  if (last && (Math.hypot(sx - last.x, sz - last.z) > JUMP || t < last.t)) w.pts.length = 0;
  const prev = w.pts[w.pts.length - 1];
  if (speed > 1.2 && (!prev || Math.hypot(sx - prev.x, sz - prev.z) >= STEP)) w.pts.push({ x: sx, z: sz, t, v: speed });
  while (w.pts.length && (t - w.pts[0].t > TTL || w.pts.length > MAX_PTS)) w.pts.shift();
}

// add this ship's ribbon to `out`: the trail, closed by where the stern is now
export function buildRibbon(out, w, x, z, yaw, L, B, speed, t) {
  const n = w.pts.length; if (!n) return 0;
  const [sx, sz] = stern(x, z, yaw, L), at = (i) => (i < n ? w.pts[i] : { x: sx, z: sz, t, v: speed });
  const rows = []; let dist = 0;
  for (let i = n; i >= 0; i--) {
    const p = at(i), a = at(Math.max(i - 1, 0)), b = at(Math.min(i + 1, n));
    if (i < n) { const q = at(i + 1); dist += Math.hypot(q.x - p.x, q.z - p.z); }
    let tx = b.x - a.x, tz = b.z - a.z; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    const age = Math.max(0, t - p.t), half = B * 0.9 + Math.min(dist * SPREAD, 16), str = power(p.v) * Math.max(0, 1 - age / TTL);
    rows[i] = ACROSS.map((u) => [p.x - tz * u * half, p.z + tx * u * half, (u * half * 1.2) / Math.max(1.2, B * 0.8), half, str, age, u]);
  }
  const d = out.data, start = out.n;
  for (let i = 0; i < n; i++) for (let j = 0; j < 4; j++) {
    if (out.n + 6 > MAX_WAKE) return out.n - start;
    for (const v of [rows[i][j], rows[i + 1][j], rows[i][j + 1], rows[i][j + 1], rows[i + 1][j], rows[i + 1][j + 1]]) {
      const k = out.n++ * WAKE_FLOATS; d[k] = v[0]; d[k + 1] = v[1]; d[k + 2] = v[2]; d[k + 3] = v[6]; d[k + 4] = v[4]; d[k + 5] = v[5];
    }
  }
  return out.n - start;
}

// her shadow on the sea: a dark patch a little wider than the hull, lying on the swell. Fills w.arr; returns the number of vertices
export function buildShadow(w, x, z, yaw, L, B, t) {
  const a = w.arr, c = Math.cos(yaw), sn = Math.sin(yaw); let k = 0;
  const vert = (px, pz, y) => { a[k] = px; a[k + 1] = y; a[k + 2] = pz; a[k + 3] = 0; a[k + 4] = 1; a[k + 5] = 0; a[k + 6] = SHADE[0]; a[k + 7] = SHADE[1]; a[k + 8] = SHADE[2]; k += 9; };
  for (let i = 0; i < 7; i++) {
    const u = -0.9 + i * 0.3, cx = x + c * u * L, cz = z + sn * u * L, r = B * (0.55 + 0.9 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), 2.4)), 0.55)), lift = 0.07 + i * 0.002;
    const at = (j) => { const [p, q] = RING[j]; return [cx + (c * p * 1.15 - sn * q) * r, cz + (sn * p * 1.15 + c * q) * r]; }, put = (p) => vert(p[0], p[1], wave(p[0], p[1], t) + lift), p0 = at(0);
    for (let j = 1; j < 7; j++) { put(p0); put(at(j)); put(at(j + 1)); }
  }
  return k / 9;
}
