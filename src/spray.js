// What disturbs the sea: the drops that set ripples going, and the spray flung off the bows. Both are for the eye only (no game rules).
// Fixed-size buffers; nothing is allocated while playing.
import { wave } from './rules/sea.js';

export const MAX_DROPS = 48, MAX_SPRAY = 900, SPRAY_FLOATS = 5, RIPPLE_SPAN = 128; // metres the ripple window covers

// ---- ripples: (x, z, radius, height kick) in world units, collected anew each frame
export const newDrops = () => ({ data: new Float32Array(MAX_DROPS * 4), n: 0, x: 0, z: 0, dt: 0 });
export function drop(d, x, z, radius, kick) {
  if (d.n >= MAX_DROPS || Math.abs(x - d.x) > RIPPLE_SPAN / 2 || Math.abs(z - d.z) > RIPPLE_SPAN / 2) return;
  d.data.set([x, z, radius, kick], d.n++ * 4);
}
// a hull on the water: under way her bow heaps it up and her stern leaves a hollow; lying still she slaps it now and then
export function hullDrops(d, x, z, yaw, L, B, speed, t) {
  const c = Math.cos(yaw), s = Math.sin(yaw), at = (f, o) => [x + c * f * L - s * o * B, z + s * f * L + c * o * B], k = Math.min(speed, 16) * Math.min(d.dt * 60, 2);
  if (speed > 0.6) {
    drop(d, ...at(1.05, 0), Math.max(1.2, B * 0.7), 0.006 * k);
    drop(d, ...at(-1, 0), Math.max(1.4, B * 0.8), -0.0064 * k);
    for (const side of [-1, 1]) drop(d, ...at(0.2, side * 1.1), 1.2, 0.0024 * k * (0.5 + Math.random()));
  } else if (Math.random() < d.dt * 3) drop(d, ...at(Math.random() * 1.8 - 0.9, Math.random() < 0.5 ? -1.15 : 1.15), 1.6, 0.09);
}

// ---- spray
export const newSpray = () => ({ p: [], data: new Float32Array(MAX_SPRAY * SPRAY_FLOATS), n: 0 });
function fling(sp, x, y, z, vx, vy, vz, size, life) { if (sp.p.length < MAX_SPRAY) sp.p.push({ x, y, z, vx, vy, vz, size, life, age: 0 }); }
// `count` drops thrown off one bow (side -1 or 1), `force` the speed they leave with
function throwOff(sp, count, side, x, z, yaw, L, B, speed, force, t) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  for (let i = 0; i < count; i++) {
    const f = L * (0.7 + Math.random() * 0.35), o = side * B * (0.5 + Math.random() * 0.45), px = x + c * f - s * o, pz = z + s * f + c * o, out = side * (0.6 + Math.random() * 2.2) * force, on = speed * 0.55;
    fling(sp, px, wave(px, pz, t) + 0.3, pz, -s * out + c * on, (1.5 + Math.random() * 3) * force, c * out + s * on, 0.07 + Math.random() * 0.16, 2);
  }
}
// a ship driving along throws a steady fan from each bow
export function shipSpray(sp, x, z, yaw, L, B, speed, dt, t) {
  if (speed < 3) return;
  const rate = (speed - 3) * 7 * dt;
  for (const side of [-1, 1]) throwOff(sp, Math.floor(rate + Math.random()), side, x, z, yaw, L, B, speed, Math.min(1.3, 0.5 + speed / 24), t);
}
// and a sheet of it when her stem drives into a rising sea (k: how hard, 0..1.5)
export function burst(sp, x, z, yaw, L, B, speed, k, t) { for (const side of [-1, 1]) throwOff(sp, Math.round(40 * k), side, x, z, yaw, L, B, speed, 0.9 + k, t); }

export function stepSpray(sp, dt, t) {
  const drag = Math.exp(-0.5 * dt); let n = 0;
  for (let i = sp.p.length - 1; i >= 0; i--) {
    const q = sp.p[i]; q.age += dt; q.vy -= 9.8 * dt; q.vx *= drag; q.vz *= drag; q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt;
    if (q.age > q.life || (q.vy < 0 && q.y < wave(q.x, q.z, t))) { sp.p[i] = sp.p[sp.p.length - 1]; sp.p.pop(); continue; }
    sp.data.set([q.x, q.y, q.z, q.size, 0.85 * Math.min(1, (q.life - q.age) * 2)], n++ * SPRAY_FLOATS);
  }
  sp.n = n; return n;
}
