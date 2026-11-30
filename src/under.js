// Under the surface with your diver (round 131, the first step of underwater in 3D). While a diver is down, V puts the camera on the diver:
// down the line, round the wreck (or the kraken's den) and back up. The scene is the normal one seen from below, plus one small sea-floor
// mesh per world (built once), the wreck as an old hull with her masts gone lying tilted on it, and flat fish sprites. Thick water-coloured fog hides
// everything past a few dozen units, so nothing else needs drawing. The water surface and sky shaders have an "under" branch (gpu.js).
import { Mesh, shipMesh, shipParams } from './gen/mesh.js';
import { model } from './render/math.js';
import { hash } from './gen/rng.js';
import { reefMesh, kelpMesh, creatureMesh, spots, REEFS, FRAMES } from './gen/reef.js';

const N = 32, CELL = 4.5, HALF = N * CELL / 2; // the floor: 32 x 32 cells round the wreck
// per world: sand and its darker patches
const FLOORS = { terra: [[0.7, 0.62, 0.43], [0.55, 0.48, 0.34]], asgard: [[0.46, 0.47, 0.49], [0.34, 0.35, 0.39]], atlantis: [[0.84, 0.8, 0.64], [0.7, 0.66, 0.52]], olympus: [[0.7, 0.6, 0.45], [0.56, 0.47, 0.36]] };
const strHash = (t) => { let h = 2166136261; for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619); return h >>> 0; };
// the height of the floor over the dive's floor level: low dunes, and a rim that sags away into the murk
export const rise = (x, z) => 0.3 * Math.sin(x * 0.13 + 1.7) * Math.cos(z * 0.11) + 0.16 * Math.sin(x * 0.31 - z * 0.23) - Math.max(0, Math.hypot(x, z) - HALF * 0.8) * 0.12;
// shoal colours, drawn from in turn
const SHOALS = [[1, 0.55, 0.12], [0.8, 0.88, 0.95], [0.25, 0.5, 1], [0.8, 0.88, 0.95], [1, 0.86, 0.15], [0.45, 0.9, 0.7], [0.92, 0.25, 0.18]];

function floorMesh(realm, den) {
  const [sand, dark] = FLOORS[realm] || FLOORS.terra, m = new Mesh();
  const P = (i, j) => { const x = i * CELL - HALF, z = j * CELL - HALF; return [x, rise(x, z), z]; };
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const k = 0.35 + 0.35 * Math.sin(i * 0.41 + Math.sin(j * 0.23) * 2) * Math.sin(j * 0.37 + i * 0.11) + (hash(81, i, j) % 100) / 600; m.quad(P(i, j), P(i, j + 1), P(i + 1, j + 1), P(i + 1, j), sand.map((v, n) => v + (dark[n] - v) * k * 0.7)); } // broad soft patches of darker sand
  if (den) { // the kraken's den: a mound of rock with a black mouth facing the way the diver comes in
    for (let k = 0; k < 9; k++) { const a = (k / 9) * Math.PI * 2; m.blob(Math.cos(a) * 5, 2.2, Math.sin(a) * 5, 4.2, k % 2 ? dark : [0.36, 0.36, 0.38], 0.9); }
    m.blob(0, 5, 0, 5.5, [0.34, 0.34, 0.36], 0.8); m.box(0, 1.6, 5.3, 4, 3.2, 1.4, [0.03, 0.03, 0.04]);
  }
  return m;
}

export function createUnder(renderer) {
  const meshes = new Map(), kept = new Map(); // meshes: this dive's floor and reef (old ones are freed); kept: creatures and kelp
  const get = (k, make) => { let g = meshes.get(k); if (!g) { g = renderer.upload(make()); meshes.set(k, g); if (meshes.size > 8) { const [k0, g0] = meshes.entries().next().value; renderer.free(g0); meshes.delete(k0); } } return g; };
  const keep1 = (k, make) => { let g = kept.get(k); if (!g) kept.set(k, (g = renderer.upload(make()))); return g; };
  const hullOf = (seed, realm) => get('w' + seed + realm, () => shipMesh({ ...shipParams(seed, 'trader', realm === 'asgard' ? 'v' : ''), masts: 0, jib: false, crates: false }, [])); // the sails (a longship's) go to the unused list
  // add the floor, the reef, the wreck and the life round it for this frame; bb draws a flat sprite
  return (s, d, dv, objects, bb, sprites, t) => {
    const realm = d.realm, h = strHash(d.w.name), fy = dv.floor, seed = h % 9973, den = !!d.den;
    const keep = d.swim ? d.swim.loot.map((it) => [it.x - dv.wx, it.z - dv.wz]) : [], at = keep.map((k) => k.map(Math.round)).join();
    const turn = den ? Math.atan2(dv.z - dv.wz, dv.x - dv.wx) - Math.PI / 2 : 0;
    objects.push({ m: get('f' + realm + den, () => floorMesh(realm, den)), mat: model(dv.wx, fy, dv.wz, turn), tint: [1, 1, 1] });
    objects.push({ m: get('r' + realm + den + seed + ':' + at, () => reefMesh(realm, seed, keep, rise, den ? 13 : 9)), mat: model(dv.wx, fy, dv.wz), tint: [1, 1, 1] });
    if (!den) { const tilt = h & 1 ? 1 : -1; objects.push({ m: hullOf(h % 997, realm), mat: model(dv.wx, fy + 0.9, dv.wz, (h % 628) / 100, 0.1 * tilt, 0.42 * tilt, 0.75), tint: [0.8, 0.62, 0.45] }); } // an old hull on her side, half in the sand
    else if (sprites) { const ax = dv.wx + Math.cos(dv.yaw + Math.PI) * 6, az = dv.wz + Math.sin(dv.yaw + Math.PI) * 6; for (let i = 0; i < 2; i++) bb(sprites.critter('krarm', i ? 'L' : 'R', (Math.floor(t * 1.5) + i) % 2), ax + (i ? 3 : -3), fy + 2.6, az, 2.2); } // arms curling out of the den
    // kelp, leaning with the swell
    for (const p of spots(seed + 6, (REEFS[realm] || REEFS.terra).kelp, den ? 14 : 11, 48, keep, 3)) { const v = p.i & 1; objects.push({ m: keep1('k' + realm + v, () => kelpMesh(realm, v)), mat: model(dv.wx + p.x, fy + rise(p.x, p.z) - 0.2, dv.wz + p.z, p.q * 6.28, 0.07 * Math.sin(t * 0.9 + p.x * 0.3), 0.05 * Math.sin(t * 0.7 + p.z * 0.3), 5 + p.r * 7), tint: [1, 1, 1] }); }
    // one creature on a round path about the wreck: radius r, height y over the floor, heading the way it goes
    const swim = (kind, a, way, r, y, sc, rate, tint = [1, 1, 1], pitch = 0) => { const f = ((Math.floor(t * rate) % FRAMES) + FRAMES) % FRAMES; objects.push({ m: keep1(kind + f, () => creatureMesh(kind, f)), mat: model(dv.wx + Math.cos(a) * r, fy + y, dv.wz + Math.sin(a) * r, a + way * 1.5708, pitch, 0, sc), tint }); };
    for (let i = 0; i < 7; i++) { const way = i & 1 ? 1 : -1, a = t * (0.12 + (i % 4) * 0.03) * way + i * 1.9, r = 7 + ((i * 7) % 24), y = 2.5 + ((i * 5) % 10), kind = i % 2 ? 'reefFish' : 'fish'; // shoals at different depths
      for (let k = 0; k < 9; k++) swim(kind, a - way * ((k % 3) * 1.1 + (k % 2) * 0.5) / r, way, r + (((k / 3) | 0) - 1) * 1.1 + Math.sin(k * 7) * 0.4, y + Math.sin(t * 1.3 + k * 2) * 0.2 + ((k * 2) % 5) * 0.3, 0.75 + (k % 3) * 0.12, 7 + (k % 3), SHOALS[i]); }
    swim('manta', t * 0.07 + 2, 1, 19, 9 + Math.sin(t * 0.2), 3, 2.2);
    if (realm === 'asgard') { if (sprites) bb(sprites.critter('seal', 'R', ((t * 2) | 0) & 1), dv.wx + Math.cos(t * 0.12) * 14, fy + 6, dv.wz + Math.sin(t * 0.12) * 14, 1.5); }
    else for (let i = 0; i < 2; i++) { const way = i ? 1 : -1; swim('turtle', t * 0.09 * way + i * 3, way, 11 + i * 12, 4 + i * 4, 1.8, 2.5); }
    swim('shark', -t * 0.11, -1, 27, 11, 3.6, 4); // a reef shark that keeps its distance
    for (let i = 0; i < 8; i++) { const a = i * 2.4 + (h % 7), r = 10 + ((i * 11) % 28), f = (Math.floor(t * 3 + i) % FRAMES); // jellyfish, drifting up and sinking again
      objects.push({ m: keep1('jelly' + f, () => creatureMesh('jelly', f)), mat: model(dv.wx + Math.cos(a) * r + Math.sin(t * 0.2 + i) * 2, fy + 5 + (i % 4) * 2 + Math.sin(t * 0.45 + i * 2) * 1.5, dv.wz + Math.sin(a) * r, 0, 0, 0, 1.1 + (i % 3) * 0.35), tint: i & 1 ? [0.85, 0.6, 1] : [1, 0.65, 0.85] }); }
    if (!sprites) return;
    if (d.swim) for (const it of d.swim.loot) if (!it.got) { bb(sprites.prop({ k: it.k === 'coin' ? 'barrel' : 'crate', v: it.k === 'box' ? 1 : 0 }, 0), it.x, fy + 0.15, it.z, it.k === 'coin' ? 0.9 : 1.2); if (((t * 3 + it.x) | 0) % 3 === 0) bb(sprites.fx('flash'), it.x, fy + 1.4, it.z, 0.25); } // what you can pick up, with a glint to find it by
    for (let v = 0; v < 4; v++) for (let i = 0; i < 4; i++) { const a = v * 1.7 + (h % 11), r = 12 + v * 5, q = (t * 0.22 + i / 4 + v * 0.13) % 1; // strings of bubbles from the sand
      bb(sprites.fx('splash'), dv.wx + Math.cos(a) * r + Math.sin(q * 20 + i) * 0.25, fy + 0.3 + q * 9, dv.wz + Math.sin(a) * r, 0.05 + q * 0.06); }
    for (let i = 0; i < 3; i++) { const u = (t * 0.7 + i / 3) % 1; bb(sprites.fx('splash'), dv.x + Math.cos(dv.yaw) * 1.6 + (i - 1) * 0.3, dv.y + (d.swim ? 0.9 : -0.6) + u * 2.2, dv.z + Math.sin(dv.yaw) * 1.6, 0.05 + u * 0.05); } // the diver's own bubbles
  };
}
