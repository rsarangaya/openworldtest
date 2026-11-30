// Ripple drops and bow spray: made by moving hulls, kept inside their buffers, and gone again soon after.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDrops, drop, hullDrops, newSpray, shipSpray, burst, stepSpray, MAX_DROPS, MAX_SPRAY, SPRAY_FLOATS } from '../src/spray.js';

test('a hull under way stirs the water; drops outside the window or past the limit are left out', () => {
  const d = newDrops(); d.dt = 1 / 60;
  hullDrops(d, 0, 0, 0, 8, 3, 12, 1); assert.equal(d.n, 4); assert.ok(d.data[0] > 0 && d.data[3] > 0 && d.data[7] < 0, 'heap at the bow, hollow at the stern');
  drop(d, 500, 0, 1, 1); assert.equal(d.n, 4);
  for (let i = 0; i < 100; i++) drop(d, 0, 0, 1, 1); assert.equal(d.n, MAX_DROPS);
});

test('spray flies off the bows at speed, falls back, and never overruns', () => {
  const sp = newSpray(); let t = 0;
  shipSpray(sp, 0, 0, 0, 8, 3, 1, 1, t); assert.equal(sp.p.length, 0, 'none at a crawl');
  for (let i = 0; i < 60; i++) { shipSpray(sp, 0, 0, 0, 8, 3, 14, 1 / 60, t); t += 1 / 60; stepSpray(sp, 1 / 60, t); }
  assert.ok(sp.n > 20, 'a fan of it: ' + sp.n); assert.ok(sp.data.subarray(0, sp.n * SPRAY_FLOATS).every(Number.isFinite));
  for (let i = 0; i < 100; i++) burst(sp, 0, 0, 0, 8, 3, 14, 1.5, t); assert.ok(sp.p.length <= MAX_SPRAY);
  for (let i = 0; i < 200; i++) { t += 1 / 60; stepSpray(sp, 1 / 60, t); } assert.equal(sp.n, 0, 'all gone');
});
