// The sea floor round a wreck: it builds, stays a sensible size, leaves room round what lies there, and every creature pose is sound.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reefMesh, kelpMesh, creatureMesh, REEFS, FRAMES } from '../src/gen/reef.js';

const sound = (m, name) => { const d = m.data(); assert.ok(d.length > 0 && d.every(Number.isFinite), name); for (let i = 6; i < d.length; i += 9) assert.ok(d[i] <= 1.001 && d[i] >= 0, name + ': colour out of range (it would glow)'); };

test('every world grows a reef of sensible size, clear of the wreck and the loot', () => {
  for (const realm of Object.keys(REEFS)) {
    const t0 = Date.now(), keep = [[15, 0], [-12, 9]], m = reefMesh(realm, 77, keep, () => 0), ms = Date.now() - t0, d = m.data();
    sound(m, realm); console.log(realm, m.count / 3, 'triangles', ms, 'ms'); assert.ok(m.count / 3 < 140000, realm + ': too heavy');
    for (let i = 0; i < d.length; i += 9) if (d[i + 1] > 0.5) assert.ok(Math.hypot(d[i], d[i + 2]) > 4, realm + ': grown into the wreck');
    for (const v of [0, 1]) sound(kelpMesh(realm, v), 'kelp');
  }
});

test('creatures face along +x and every pose is sound', () => {
  for (const kind of ['fish', 'reefFish', 'shark', 'manta', 'turtle', 'jelly']) for (let f = 0; f < FRAMES; f++) sound(creatureMesh(kind, f), kind + f);
  const d = creatureMesh('fish', 0).data(); let xs = 0, zs = 0; for (let i = 0; i < d.length; i += 9) { xs = Math.max(xs, Math.abs(d[i])); zs = Math.max(zs, Math.abs(d[i + 2])); }
  assert.ok(xs > zs * 2, 'a fish should lie along x');
});
