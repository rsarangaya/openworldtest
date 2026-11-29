// A crime nobody sees goes unpunished: ashore (walls hide you, a victim left alive tells) and at sea.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame, step, nearbyIslands, groundAt, grapple, retreat, npcAlive } from '../src/rules/game.js';
import { witnessed, seenAtSea, TELL_S } from '../src/rules/witness.js';
import { islandTown, townsfolk, folkPos } from '../src/gen/world.js';

const DAY_NPCS = (s) => nearbyIslands(s, 0, 0, 3).filter((i) => i.port);
// a spot on a port island from which nobody can see, and one beside a townsman where somebody can
function spots(s) {
  for (const isl of DAY_NPCS(s)) { const t = islandTown(isl);
    for (let a = 0; a < 6.28; a += 0.2) for (let r = isl.r * 0.9; r > 20; r -= 4) { const x = isl.x + Math.cos(a) * r, z = isl.z + Math.sin(a) * r; if (groundAt(s, x, z) > 0.8 && groundAt(s, x + 1.2, z) > 0.8 && !witnessed(s, isl, x, z, null, npcAlive) && !witnessed(s, isl, x, z, null, npcAlive, true)) return { isl, x, z }; } }
  throw new Error('no lonely spot');
}
// the shopkeeper, moved to a lonely spot, struck by you
function meet(s) {
  const L = spots(s), n = islandTown(L.isl).npcs.find((q) => q.kind === 'merchant'), old = { x: n.x, z: n.z };
  n.x = L.x + 1.2; n.z = L.z; s.foot = { x: L.x, z: L.z, y: groundAt(s, L.x, L.z), yaw: 0, vy: 0 }; s.weapons.axe = true; s.weapon = 'axe';
  const strike = () => { const hp = s.npcs?.[n.id]?.hp; s.foot.cd = 0; step(s, { attack: true, yaw: 0 }); return hp; };
  return { ...L, n, strike, put: () => Object.assign(n, old) };
}

test('killing someone with nobody about: no bounty, no lost name', () => {
  const s = newGame(1717); s.npcs = {}; const m = meet(s);
  try { for (let i = 0; i < 6 && !s.npcs[m.n.id]?.dead; i++) { s.foes = []; if (s.npcs[m.n.id]) s.npcs[m.n.id].away = false; m.strike(); } assert.ok(s.npcs[m.n.id]?.dead, 'dead'); for (let i = 0; i < 60 * (TELL_S + 2); i++) step(s, {});
    assert.equal(s.bountyGold, 0); assert.equal(s.rep.world, 0); assert.equal(s.murders, 1);
  } finally { m.put(); }
});

test('hurt someone and leave them alive: they tell, after a moment', () => {
  const s = newGame(1717); const m = meet(s); s.weapon = 'fists';
  try { m.strike(); assert.equal(s.bountyGold, 0, 'not yet'); s.foot.x -= 6; s.foes = []; if (s.npcs[m.n.id]) s.npcs[m.n.id].away = false; for (let i = 0; i < 60 * (TELL_S + 2); i++) { step(s, {}); s.foes = []; }
    assert.ok(s.bountyGold >= 5, 'reported');
  } finally { m.put(); }
});

test('in plain sight it is a crime at once, and walls hide you', () => {
  const s = newGame(1717), home = DAY_NPCS(s)[0], t = islandTown(home), v = townsfolk(home)[0], p = folkPos(v, s.t);
  assert.ok(witnessed(s, home, p.x + 1, p.z, null, npcAlive), 'a townsman beside you');
  const b = t.buildings.find((q) => !q.door); // a closed house: its walls block the view across it
  const only = { ...t.npcs[0] }, saved = t.npcs.splice(0, t.npcs.length, only); only.x = b.x - b.w / 2 - 1; only.z = b.z; s.raid = { isl: home.id };
  try { assert.ok(witnessed(s, home, only.x - 3, b.z, null, npcAlive), 'same side'); assert.ok(!witnessed(s, home, b.x + b.w / 2 + 1, b.z, null, npcAlive), 'behind the house'); assert.ok(witnessed(s, home, b.x + b.w / 2 + 1, b.z, null, npcAlive, true), 'a shot is heard'); }
  finally { t.npcs.splice(0, 1, ...saved); }
});

test('boarding a merchant in empty sea is no crime unless her crew get away to tell', () => {
  const s = newGame(1717); s.mode = 'ship'; s.ship = { x: 9000, z: 9000, yaw: 0, speed: 0, sail: 0, cd: [0, 0] }; s.enemies.clear();
  const make = () => s.enemies.set('t', { id: 't', seed: 3, kind: 'trader', name: 'Test', x: 9010, z: 9000, yaw: 0, speed: 0, hp: 40, maxHp: 40, cd: [99, 99] });
  assert.ok(!seenAtSea(s, 9000, 9000, null), 'empty sea'); make(); assert.equal(grapple(s).type, 'deck'); assert.equal(s.bountyGold, 0);
  retreat(s); assert.equal(s.bountyGold, 150, 'her crew report you');
});
