// Shops and trading: pure functions on the game state (no drawing, no DOM).
import { GOODS, portPrice } from '../gen/world.js';
import { foodCost, repairCost } from '../gen/style.js';

import { buyMult, sellMult, deed } from './rep.js';
import { SHIPS, SHIP_ORDER, TRADE_IN } from './ships.js';
import { hullBonus, holdBonus } from './parts.js';
import { EVENTS } from './events.js';
export const SHIP_PRICE = 300, RAM_PRICE = 500, FOOD_PRICE = 5, MAX_FOOD = 40;
export const cargoCount = (s) => GOODS.reduce((n, g) => n + (s.cargo[g] || 0), 0);
// trade ports deal a little better both ways; selling back can never pay more than buying costs
const eventAt = (s, port) => (port && s.ev && s.ev.iid === port.iid ? EVENTS[s.ev.key] : null);
export const foodPrice = (s, port) => eventAt(s, port)?.food ?? foodCost(port);
// a port's prices move with your trade: each crate you buy there raises that good's price by STEP, each crate you sell lowers it, and the market
// drifts back by one crate every RECOVER_S seconds. s.market[port][good] = [crates out of balance, when]
export const STEP = 0.04, RECOVER_S = 40, SWING_MIN = 0.5, SWING_MAX = 1.8;
export const pressure = (s, port, g) => { const m = s.market?.[port.iid]?.[g]; return m ? Math.sign(m[0]) * Math.max(0, Math.abs(m[0]) - Math.max(0, s.t - m[1]) / RECOVER_S) : 0; };
const swing = (s, port, g, off = 0) => 1 + STEP * Math.max((SWING_MIN - 1) / STEP, pressure(s, port, g) + off);
const shift = (s, port, g, d) => { ((s.market ||= {})[port.iid] ||= {})[g] = [Math.max((SWING_MIN - 1) / STEP, Math.min((SWING_MAX - 1) / STEP, pressure(s, port, g) + d)), s.t]; };
export const buyPrice = (s, port, g, off = 0) => Math.round(portPrice(port, g, s.seed) * swing(s, port, g, off) * buyMult(s, port.iid) * (port.style === 'trade' ? 0.95 : 1) * (eventAt(s, port)?.buy || 1));
// never more than the crate would cost to buy straight back, so trading to and fro in one port always loses
export const sellPrice = (s, port, g) => Math.min(buyPrice(s, port, g, -1) - 1, Math.floor(portPrice(port, g, s.seed) * swing(s, port, g) * 0.88 * sellMult(s, port.iid) * (port.style === 'trade' ? 1.05 : 1)));

export function buy(s, port, g, n = 1) {
  let k = 0; // crate by crate: each one moves the price
  for (; k < n && cargoCount(s) < s.hold && s.gold >= buyPrice(s, port, g); k++) { const p = buyPrice(s, port, g), c = ((s.paid ||= {})[g] ||= [0, 0]); c[0]++; c[1] += p; s.gold -= p; s.cargo[g] = (s.cargo[g] || 0) + 1; shift(s, port, g, 1); }
  if (k) deed(s, 'trade', port.iid, k);
  return k;
}
export function sell(s, port, g, n = 1) {
  n = Math.min(n, s.cargo[g] || 0);
  if (n <= 0) return 0;
  for (let k = 0; k < n; k++) { const p = sellPrice(s, port, g), c = s.paid?.[g]; if (c?.[0]) { const cost = c[1] / c[0]; c[0]--; c[1] -= cost; s.traded = (s.traded || 0) + Math.max(0, Math.round(p - cost)); } s.gold += p; s.cargo[g]--; shift(s, port, g, -1); }
  deed(s, 'trade', port.iid, n); return n;
}
export function buyFood(s, n = 1, port = null) {
  const each = foodPrice(s, port); n = Math.min(n, MAX_FOOD - s.food, Math.floor(s.gold / each));
  if (n <= 0) return 0;
  s.gold -= n * each; s.food += n; return n;
}
export function repair(s, port = null) {
  if (!s.ship) return 0;
  const each = repairCost(port), need = Math.ceil(s.maxHull - s.hull), pts = Math.min(need, Math.floor(s.gold / each));
  s.gold -= pts * each; s.hull = Math.min(s.maxHull, s.hull + pts); return pts;
}
// the shipwright: sells a ship moored at the dock of the island the player stands on. Buying a bigger one trades the old one in.
export function shipQuote(s, id) { const c = SHIPS[id], old = s.ship ? SHIPS[s.shipClass || 'sailboat'] : null; return old ? Math.round(c.price - old.price * TRADE_IN) : c.price; }
export function buyShip(s, isl, id = 'sailboat') {
  const c = SHIPS[id]; if (!c || !isl.port) return false;
  const old = s.ship ? SHIP_ORDER.indexOf(s.shipClass || 'sailboat') : -1;
  if (SHIP_ORDER.indexOf(id) <= old || s.gold < shipQuote(s, id)) return false;
  if (s.ship && Math.hypot(s.ship.x - isl.port.berth.x, s.ship.z - isl.port.berth.z) > 45) return false; // she must be here to be traded in
  const p = isl.port; s.gold -= shipQuote(s, id);
  s.ship = { x: p.berth.x, z: p.berth.z, yaw: p.berth.yaw, speed: 0, sail: 0.5, cd: [0, 0] };
  s.shipClass = id; s.maxHull = c.hull + hullBonus(s); s.hold = c.hold + holdBonus(s); s.hull = s.maxHull; return true;
}
export function buyRam(s) {
  if (s.upgrades.ram || s.gold < RAM_PRICE) return false;
  s.gold -= RAM_PRICE; s.upgrades.ram = true; return true;
}
