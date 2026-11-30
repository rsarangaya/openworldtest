// Ship wakes: a ribbon grows behind a ship under way, spreads at the wake angle and dies away once she stops.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newTrail, newRibbons, feed, buildRibbon, buildShadow, TTL, WAKE_FLOATS, MAX_WAKE } from '../src/wake.js';

test('the wake spreads astern and fades when she heaves to', () => {
  const w = newTrail(), r = newRibbons(); let x = 0, t = 0;
  for (; t < 8; t += 1 / 60) { x += 10 / 60; feed(w, x, 0, 0, 8, 10, t); }
  r.n = 0; const n = buildRibbon(r, w, x, 0, 0, 8, 3, 10, t); assert.ok(n > 100 && n % 6 === 0);
  let near = 0, far = 0, behind = true;
  for (let i = 0; i < n; i++) { const k = i * WAKE_FLOATS, px = r.data[k], pz = r.data[k + 1]; if (px > x - 6) behind = false; if (x - px < 15) near = Math.max(near, Math.abs(pz)); else far = Math.max(far, Math.abs(pz)); assert.ok(r.data[k + 4] >= 0 && r.data[k + 4] <= 1); }
  assert.ok(behind, 'foam ahead of the stern'); assert.ok(far > near + 5, 'it should widen: ' + near + ' -> ' + far);
  for (const end = t + TTL + 1; t < end; t += 1 / 60) feed(w, x, 0, 0, 8, 0, t);
  r.n = 0; assert.equal(buildRibbon(r, w, x, 0, 0, 8, 3, 0, t), 0);
  assert.equal(buildShadow(w, x, 0, 0, 8, 3, t) * 9, w.arr.length);
});

test('the wake follows her turns, and a jump clears it', () => {
  const w = newTrail(), r = newRibbons(); let x = 0, z = 0, yaw = 0, t = 0;
  for (let i = 0; i < 600; i++) { t += 1 / 30; yaw += i > 300 ? 0.008 : 0; x += Math.cos(yaw) * 15 / 30; z += Math.sin(yaw) * 15 / 30; feed(w, x, z, yaw, 6, 15, t); }
  const n = buildRibbon(r, w, x, z, yaw, 6, 2.2, 15, t); assert.ok(n > 200);
  for (let i = 0; i < n * WAKE_FLOATS; i++) assert.ok(Number.isFinite(r.data[i]));
  let off = 0; for (let i = 0; i < n; i++) off = Math.max(off, Math.abs(r.data[i * WAKE_FLOATS + 1] - z)); assert.ok(off > 20, 'it keeps to where she has been, not a straight line astern');
  feed(w, x + 900, z, 0, 6, 15, t + 0.1); assert.ok(w.pts.length <= 1, 'a teleport clears the trail');
});

test('many ships never overrun the shared buffer', () => {
  const r = newRibbons(), w = newTrail(); let x = 0, t = 0;
  for (; t < 8; t += 1 / 60) { x += 20 / 60; feed(w, x, 0, 0, 8, 20, t); }
  for (let i = 0; i < 100; i++) buildRibbon(r, w, x, 0, 0, 8, 3, 20, t);
  assert.ok(r.n <= MAX_WAKE);
});
