// Who saw it? A crime nobody sees goes unpunished: no bounty, no guards, no lost standing. Ashore a witness is a living person within sight
// (walls hide you; a pistol shot is heard regardless) or the victim, if they live to tell. At sea it is another honest ship, or a port close by.
// Pure functions on the game state.
import { islandTown, townsfolk, folkPos, sectorOf, sectorIslands, KINDS } from '../gen/world.js';
import { isNight, nowHour } from './daynight.js';

export const SIGHT = 18, SIGHT_NIGHT = 10, HEARD = 30, SEA_SIGHT = 300, PORT_SIGHT = 150, TELL_S = 6;

// is there a wall between two spots in this town?
function walled(town, ax, az, bx, bz) {
  const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.4);
  for (let i = 1; i < n; i++) { const x = ax + ((bx - ax) * i) / n, z = az + ((bz - az) * i) / n;
    for (const b of town.buildings) if (Math.abs(x - b.x) < b.w / 2 + 0.1 && Math.abs(z - b.z) < b.d / 2 + 0.1) for (const [x0, x1, z0, z1] of b.solids) if (x > x0 && x < x1 && z > z0 && z < z1) return true; }
  return false;
}
// does anyone but `skip` see (or hear) what happens at (x, z) on this port island? alive(s, id) says who is still standing.
export function witnessed(s, isl, x, z, skip, alive, loud = false) {
  if (!isl?.port) return false;
  const town = islandTown(isl), r = loud ? HEARD : isNight(nowHour(s)) ? SIGHT_NIGHT : SIGHT;
  const sees = (px, pz) => Math.hypot(px - x, pz - z) <= r && (loud || !walled(town, px, pz, x, z));
  if ((s.guards || []).some((g) => g.isl === isl.id && g.hp > 0 && g.id !== skip && sees(g.x, g.z))) return true;
  if ((s.foes || []).some((o) => o.isl === isl.id && o.id !== skip && sees(o.x, o.z))) return true;
  if (town.npcs.some((n) => n.id !== skip && alive(s, n.id) && sees(n.x, n.z))) return true;
  return s.raid?.isl !== isl.id && townsfolk(isl).some((v) => { const id = `v${isl.id}:${v.seed}`; if (id === skip || !alive(s, id) || (s.foes || []).some((o) => o.id === id)) return false; const p = folkPos(v, s.t); return sees(p.x, p.z); });
}
// at sea: is another honest sail, or a port, close enough to see what you did to `victim`?
export function seenAtSea(s, x, z, victim) {
  for (const e of s.enemies.values()) if (e !== victim && e.hp > 0 && KINDS[e.kind].hostile !== true && Math.hypot(e.x - x, e.z - z) < SEA_SIGHT) return true;
  const cx = sectorOf(x), cz = sectorOf(z);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const isl of sectorIslands(s.seed, cx + i, cz + j)) if (isl.port && Math.hypot(isl.x - x, isl.z - z) < isl.r + PORT_SIGHT) return true;
  return false;
}
