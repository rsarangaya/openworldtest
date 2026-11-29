// Prices that move with trade: buying makes a good dearer, selling makes it cheaper, the port settles again, and the same run cannot be milked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame, nearbyIslands } from '../src/rules/game.js';
import { buy, sell, buyPrice, sellPrice, pressure, RECOVER_S } from '../src/rules/trade.js';
import { serialize, deserialize } from '../src/rules/save.js';
import { GOODS } from '../src/gen/world.js';

const setup = () => { const s = newGame(1717); s.gold = 100000; s.hold = 90; return { s, ports: nearbyIslands(s, 0, 0, 3).filter((i) => i.port) }; };

test('buying raises the price, selling lowers it, and the port settles again (and it saves)', () => {
  const { s, ports: [a] } = setup(), g = 'silk', p0 = buyPrice(s, a.port, g);
  assert.equal(buy(s, a.port, g, 10), 10); const up = buyPrice(s, a.port, g); assert.ok(up > p0 * 1.2, 'dearer after ten crates');
  assert.equal(deserialize(serialize(s)).market[a.port.iid][g][0], 10, 'saved');
  s.t += 10 * RECOVER_S; assert.equal(pressure(s, a.port, g), 0); assert.ok(buyPrice(s, a.port, g) <= p0, 'settled');
  s.cargo[g] = 60; const q0 = sellPrice(s, a.port, g); sell(s, a.port, g, 60); assert.ok(sellPrice(s, a.port, g) < q0 * 0.7, 'a glut');
  s.t += 3600; assert.ok(sellPrice(s, a.port, g) >= q0, 'the glut clears');
});

test('buying and selling straight back never pays, in any port', () => {
  const { ports } = setup();
  for (const a of ports) for (const g of GOODS) for (const n of [1, 5, 40]) { const { s } = setup(); const k = buy(s, a.port, g, n); sell(s, a.port, g, k); assert.ok(s.gold <= 100000, `${a.port.name} ${g} x${n}`); }
});

test('the same run twice in a row earns far less the second time', () => {
  const { ports } = setup(); let best = null;
  for (const a of ports) for (const b of ports) for (const g of GOODS) { const { s } = setup(), m = sellPrice(s, b.port, g) - buyPrice(s, a.port, g); if (!best || m > best.m) best = { a, b, g, m }; }
  const { s } = setup(), lap = () => { const g0 = s.gold; buy(s, best.a.port, best.g, 20); sell(s, best.b.port, best.g, 20); return s.gold - g0; };
  const first = lap(), second = lap();
  assert.ok(first > 0 && first < 20 * best.m * 0.7, `first ${first} of a flat ${20 * best.m}`); assert.ok(second < 0, `second ${second}`);
});
