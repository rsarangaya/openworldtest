// The world as a function of (seed, sector). Nothing is stored: the same seed always gives the same sea.
// Realm "Terra": a round world of radius WALL_R, centred on (0,0), ringed by an ice wall with one gate.
// Sectors are SECTOR units square; islands stay in the middle of their sector so neighbours never overlap.
import { rngFor, hash, fbm, clamp, mix, sstep, pick, range } from './rng.js';
import { islandName, portName, shipName, captainName } from './names.js';
import { styleOf, LANDMARKS, markSolids } from './style.js';

export const SECTOR = 600, WALL_R = 6000, GATE_HALF = 70, TAU = Math.PI * 2;
export const GOODS = ['rum', 'sugar', 'timber', 'cannon', 'spice', 'silk'];
export const BASE_PRICE = { rum: 40, sugar: 28, timber: 18, cannon: 90, spice: 70, silk: 110 };
export const sectorOf = (x) => Math.floor(x / SECTOR);
export const zoneAt = (x, z) => Math.hypot(x, z) / WALL_R; // 0 centre .. 1 wall
export const gateAngle = (seed) => rngFor(seed, 77)() * TAU;
export const gatePos = (seed) => { const a = gateAngle(seed); return { x: Math.cos(a) * WALL_R, z: Math.sin(a) * WALL_R, angle: a }; };
const frostSpot = (seed) => { const g = gatePos(seed); return { x: Math.cos(g.angle) * (WALL_R - 300), z: Math.sin(g.angle) * (WALL_R - 300) }; };

// ---------------------------------------------------------------- islands
const BIOMES = { warm: ['tropical', 'tropical', 'tropical', 'sandbar', 'volcanic'], mild: ['temperate', 'temperate', 'rocky', 'rocky', 'sandbar'], cold: ['frozen', 'frozen', 'rocky', 'frozen'], north: ['frozen', 'frozen', 'frozen', 'frozen', 'rocky'], atlantis: ['tropical', 'tropical', 'tropical', 'sandbar', 'temperate'], olympus: ['rocky', 'rocky', 'temperate', 'temperate', 'temperate'] };
const cache = new Map(), tags = new Map(), WARM = { atlantis: 1, olympus: 1 }; // worlds with no ice rock
// which look a seed has: the seed of a realm is registered when you enter it (see rules/realm.js), Terra is the default
const THEMES = new Map();
export const setSeedTheme = (seed, th) => THEMES.set(seed, th);
export const themeOf = (seed) => THEMES.get(seed) || 'terra';
export const clearWorldCaches = () => { folkCache.clear(); townCache.clear(); }; // town layouts and folk are rebuilt lazily; island lists stay (cheap, keyed by seed)

function gen(seed, sx, sz) {
  const r = rngFor(seed, sx, sz, 1), out = [];
  if (Math.hypot((sx + 0.5) * SECTOR, (sz + 0.5) * SECTOR) > WALL_R + SECTOR) return out;
  const fw = frostSpot(seed), frostHere = !WARM[themeOf(seed)] && sectorOf(fw.x) === sx && sectorOf(fw.z) === sz, homeHere = sx === 0 && sz === 0; // no ice rock in warm Atlantis or sunny Olympus
  const want = homeHere ? 3 : (r() < 0.18 ? 0 : 1 + ((r() * 3) | 0));
  for (let tries = 0; (out.length < want || (frostHere && !out.some((o) => o.special))) && tries < 60; tries++) {
    const home = homeHere && out.length === 0, frost = frostHere && !out.some((o) => o.special) && (tries > 20 || out.length >= want);
    let x, z, rad;
    if (home) { x = 0.5 * SECTOR; z = 0.5 * SECTOR; rad = 62; }
    else if (frost) { x = fw.x; z = fw.z; rad = 46; }
    else { x = (sx + range(r, 0.25, 0.75)) * SECTOR; z = (sz + range(r, 0.25, 0.75)) * SECTOR; rad = 14 + 86 * Math.pow(r(), 2.2); }
    if (!home && !frost && Math.hypot(x, z) > WALL_R - 320) continue;
    if (out.some((o) => Math.hypot(o.x - x, o.z - z) < o.r + rad + 40)) continue;
    if (!frost && Math.hypot(x - fw.x, z - fw.z) < rad + 120) continue;
    const d = Math.hypot(x, z) / WALL_R;
    const th = themeOf(seed), biome = th === 'asgard' ? pick(r, BIOMES.north) : WARM[th] ? pick(r, BIOMES[th]) : home ? 'tropical' : frost ? 'frozen' : pick(r, d < 0.35 ? BIOMES.warm : d < 0.72 ? BIOMES.mild : BIOMES.cold);
    const base = biome === 'sandbar' ? 3 : biome === 'volcanic' ? range(r, 22, 34) : biome === 'rocky' ? range(r, 14, 24) : range(r, 9, 16);
    const hgt = biome === 'sandbar' ? 3 : base * clamp(0.7 + rad / 100, 0.7, 1.5) * (th === 'olympus' ? 1 + 0.5 * clamp((rad - 20) / 30, 0, 1) : 1); // Olympus: tall peaks on the bigger islands (islets stay walkable)
    const id = `${sx},${sz},${out.length}`, seedI = hash(seed, sx, sz, out.length + 11), nr = rngFor(seedI, 5);
    const isl = { id, seed: seedI, sx, sz, x, z, r: rad, h: hgt, biome, flat: home || (rad >= 30 && biome !== 'volcanic' && hash(seed, sx, sz, 700 + out.length) % 100 < 40), size: rad < 26 ? 'islet' : rad < 52 ? 'island' : 'large', tier: null, port: null, treasure: null, special: frost ? 'frost' : null, quest: null };
    isl.theme = themeOf(seed); isl.name = frost ? 'Frostwatch Rock' : islandName(nr, isl.theme);
    if (isl.theme === 'asgard' && rad >= 20 && !frost) { // Asgard coasts: one to three long narrow inlets cut into the land (own rng stream, so nothing else moves)
      const fr = rngFor(seedI, 13); isl.fjords = [];
      for (let k = 0, n = 1 + ((fr() * 2.6) | 0); k < n; k++) { const a = fr() * TAU; if (isl.fjords.every((f) => Math.abs(Math.atan2(Math.sin(a - f.a), Math.cos(a - f.a))) > 1.1)) isl.fjords.push({ a, c: Math.cos(a), s: Math.sin(a), t0: rad * (rad < 40 ? range(fr, 0.65, 0.85) : range(fr, 0.35, 0.6)), w: range(fr, 5, 7), bend: fr() * TAU }); }
    }
    if (home || frost || (rad >= 26 && biome !== 'volcanic' && biome !== 'sandbar' && r() < 0.65)) {
      isl.tier = rad < 36 ? 'village' : rad < 56 ? 'town' : 'city';
      if (home) isl.tier = 'city';
      const ang = home ? 1.2 : frost ? gatePos(seed).angle + Math.PI : r() * TAU, ca = Math.cos(ang), sa = Math.sin(ang);
      let shore = 0.5 * rad; // distance from the centre to the beach along the port direction
      const findShore = () => { for (let dd = rad * 1.5; dd > 0; dd -= 0.5) if (baseHeight(isl, x + ca * dd, z + sa * dd) > 0.6) return dd; return 0.5 * rad; };
      if (isl.fjords) { // the port stands at the head of a wide, straight fjord along the port bearing (villages: on the open coast, too cramped for one); other inlets keep clear of it
        isl.fjords = isl.fjords.filter((f) => Math.abs(Math.atan2(Math.sin(ang - f.a), Math.cos(ang - f.a))) > 1.1);
        if (rad >= 40) { shore = findShore(); isl.fjords.unshift({ a: ang, c: ca, s: sa, t0: shore - clamp(rad * 0.38, 12, 32), w: 13, port: true }); }
      }
      shore = findShore();
      // hilly islands get level ground where the town stands (small ones almost all over, big ones keep hills beyond it), so every building finds room
      if (!isl.flat) { const back = shore - Math.max(10, rad * 0.3); isl.shelf = { x: x + ca * back, z: z + sa * back, r: { village: 30, town: 40, city: 56 }[isl.tier] }; }
      // a 22-unit dock runs out from the beach; the boat is moored ALONGSIDE it (berth), never on top of it
      const mx = x + ca * (shore + 13), mz = z + sa * (shore + 13), wet = (px, pz) => baseHeight(isl, px, pz);
      const side = wet(mx - sa * 6.5, mz + ca * 6.5) < wet(mx + sa * 6.5, mz - ca * 6.5) ? 1 : -1;
      let off = 6.5; for (let k = 0; k < 10 && wet(mx - sa * off * side, mz + ca * off * side) > 0.2; k++) off += 1;
      isl.port = { iid: id, name: home && isl.theme === 'terra' ? 'Port Haven' : frost ? 'Frostwatch' : portName(nr, isl.theme), x: x + ca * (shore + 22), z: z + sa * (shore + 22), angle: ang, shore, home,
        dock: { x0: x + ca * (shore + 22), z0: z + sa * (shore + 22), x1: x + ca * (shore - 1), z1: z + sa * (shore - 1) },
        berth: { x: mx - sa * off * side, z: mz + ca * off * side, yaw: ang } };
      isl.port.cheap = pick(nr, GOODS); isl.port.dear = pick(nr, GOODS.filter((g) => g !== isl.port.cheap));
      isl.style = isl.port.style = home ? 'plain' : frost ? 'fortress' : styleOf(isl.tier, (hash(seed, sx, sz, 900 + out.length) >>> 0) % 1000 / 1000, (hash(seed, sx, sz, 950 + out.length) >>> 0) % 1000 / 1000);
      if (isl.style === 'mining') { isl.port.cheap = 'cannon'; if (isl.port.dear === 'cannon') isl.port.dear = 'rum'; } // the foundry by the mine casts guns
      else if (isl.style === 'temple') { isl.port.cheap = 'spice'; if (isl.port.dear === 'spice') isl.port.dear = 'cannon'; } // incense for the temple
      else if (isl.style === 'smuggler') { isl.port.cheap = 'rum'; if (isl.port.dear === 'rum') isl.port.dear = 'silk'; } // run in past the customs men
    } else if (rad >= 14 && r() < 0.6) {
      const ang = r() * TAU;
      isl.treasure = { x: x + Math.cos(ang) * rad * 0.62, z: z + Math.sin(ang) * rad * 0.62, gold: 150 + ((r() * 350) | 0) };
      // islands without a town have a beach landing where the treasure side meets the sea (the only place to go ashore)
      let sh = rad * 0.5; for (let dd = rad * 1.5; dd > 0; dd -= 0.5) if (baseHeight(isl, x + Math.cos(ang) * dd, z + Math.sin(ang) * dd) > 0.6) { sh = dd; break; }
      isl.landing = { x: x + Math.cos(ang) * sh, z: z + Math.sin(ang) * sh, a: ang };
      // lived-in islands: most bigger wild islands with a landing have a hamlet (a hash, not the island stream, so nothing else moves). Olympus's biggest wild islands are left to the cyclops and the harpies
      if (rad >= 24 && biome !== 'sandbar' && biome !== 'volcanic' && !(isl.theme === 'olympus' && rad >= 34) && (hash(seed, sx, sz, 1300 + out.length) >>> 0) % 100 < 75) {
        isl.hamlet = true; const hv = hash(seed, sx, sz, 1350 + out.length) >>> 0, ha = ang + (hv & 1 ? 1 : -1) * Math.PI * (0.4 + (hv % 100) / 250), hd = rad * 0.32; // hilly ones get a level shelf for it, off to one side of the landing
        if (!isl.flat) isl.shelf = { x: x + Math.cos(ha) * hd, z: z + Math.sin(ha) * hd, r: 12 + rad * 0.12 };
      }
    }
    out.push(isl);
  }
  return out;
}

// which islands carry the story: the informant's port and the outpost at the rim
export function questTags(seed) {
  let t = tags.get(seed);
  if (t) return t;
  t = { sailor: null, frost: null };
  const fw = frostSpot(seed); t.frost = gen(seed, sectorOf(fw.x), sectorOf(fw.z)).find((i) => i.special)?.id || null;
  loop: for (let ring = 1; ring <= 7; ring++) for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j++) {
    if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
    const c = gen(seed, i, j).find((p) => p.port && p.tier !== 'village' && zoneAt(p.x, p.z) < 0.6);
    if (c) { t.sailor = c.id; break loop; }
  }
  tags.set(seed, t); return t;
}
export function sectorIslands(seed, sx, sz) {
  const key = `${seed},${sx},${sz}`; let v = cache.get(key);
  if (v) return v;
  v = gen(seed, sx, sz);
  const t = questTags(seed);
  for (const i of v) i.quest = i.id === t.sailor ? 'sailor' : i.special === 'frost' ? 'warden' : null;
  cache.set(key, v); if (cache.size > 3000) cache.delete(cache.keys().next().value);
  return v;
}
export function questWorld(seed) {
  const t = questTags(seed), find = (id) => { if (!id) return null; const [a, b] = id.split(',').map(Number); return sectorIslands(seed, a, b).find((i) => i.id === id); }; // the cached, quest-tagged islands: a fresh gen() copy has no quest, and a town built from one would be cached without its sailor or warden
  const h = sectorIslands(seed, 0, 0)[0], s = find(t.sailor), f = find(t.frost), g = gatePos(seed);
  const pt = (i) => ({ id: i.id, name: i.port.name, x: i.port.x, z: i.port.z, island: i.name, get npcs() { return islandTown(i).npcs; } }); // npcs is looked up lazily: the island's quest tags are applied after this runs
  return { home: pt(h), sailor: pt(s), frost: f ? pt(f) : null, gate: { x: g.x, z: g.z, angle: g.angle } }; // Atlantis has no ice rock (the story there is long over)
}

// terrain height at (x,z): > 0 is land, sea level is 0. rawHeight is the natural island; islandHeight also flattens
// terraces under the town (every building and the plaza gets a level pad), so nothing ever floats or sinks.
// baseHeight is the island's natural shape (town layout decisions use it); rawHeight lifts the land a little proud of the sea
export const lift = (y) => (y > 0 ? y + 2.1 * sstep(0, 0.6, y) : y);
export const rawHeight = (isl, x, z) => lift(baseHeight(isl, x, z));
function baseHeight(isl, x, z) {
  const d = Math.hypot(x - isl.x, z - isl.z) / isl.r;
  if (d > 1.5) return -4;
  const t = clamp(1 - d / 1.25, 0, 1), s = t * t * (3 - 2 * t);
  const n = fbm(isl.seed, x * 0.045, z * 0.045, 3);
  let y = -4 + (isl.h + 4) * s * (0.65 + 0.7 * n);
  if (isl.biome === 'volcanic') y -= isl.h * 0.7 * Math.exp(-((d / 0.22) ** 2));
  if (isl.biome === 'rocky') y += 3 * Math.abs(fbm(isl.seed + 9, x * 0.09, z * 0.09, 2) - 0.5) * s * 4;
  const sh = isl.shelf;
  if (y > 0 && (isl.flat || sh)) {
    let k = 1;
    if (!isl.flat) { const q = (x - sh.x) ** 2 + (z - sh.z) ** 2; k = q <= sh.r * sh.r ? 1 : q >= (sh.r + 14) ** 2 ? 0 : 1 - sstep(sh.r, sh.r + 14, Math.sqrt(q)); }
    if (k > 0) y = mix(y, 3.4 * (1 - Math.exp(-y / 3)), k); // flat-topped plateau islands (and the ground under a town) instead of hills
  }
  if (isl.fjords && y > -3.2) for (const f of isl.fjords) { // fjords: along the inlet's bearing (t) and across it (q), sea is carved in from the head outward
    const dx = x - isl.x, dz = z - isl.z, t = dx * f.c + dz * f.s; if (t < f.t0 - 3) continue;
    const w = f.port ? f.w + (t - f.t0) * 0.15 : f.w * (0.45 + 0.55 * sstep(f.t0, f.t0 + f.w * 3, t)), q = Math.abs(dz * f.c - dx * f.s + (f.port ? 0 : Math.sin(t * 0.06 + f.bend) * f.w * 0.8));
    if (q < w) y = Math.min(y, mix(y, -3.2, (1 - sstep(w * 0.6, w, q)) * sstep(f.t0 - 3, f.t0 + 2, t)));
  }
  return y;
}
export function islandHeight(isl, x, z) {
  let y = rawHeight(isl, x, z);
  if (!(isl.port || isl.hamlet) || y < 0.2 || Math.hypot(x - isl.x, z - isl.z) > isl.r * 1.2) return y;
  const t = islandTown(isl), box = t.box;
  if (!box || x < box[0] || x > box[1] || z < box[2] || z > box[3]) return y; // open ground away from the town
  // a building's own footprint always wins (so a neighbour's terrace can never lift or sink it); then terraces blend out into the natural ground
  for (const b of t.buildings) if (Math.abs(x - b.x) <= b.w / 2 + 1.2 && Math.abs(z - b.z) <= b.d / 2 + 1.2) return b.pad;
  if (t.plaza) { const d = Math.hypot(x - t.plaza.x, z - t.plaza.z) - 9.5; if (d < 5) y = mix(y, t.plaza.y, 1 - sstep(0, 5, Math.max(d, 0))); }
  for (const b of t.buildings) {
    const d = Math.max(Math.abs(x - b.x) - b.w / 2 - 1.2, Math.abs(z - b.z) - b.d / 2 - 1.2);
    if (d < 4) y = mix(y, b.pad, 1 - sstep(0, 4, d));
  }
  return y > DOCK_Y ? Math.min(y, DOCK_Y + Math.max(0, dockDist(isl, x, z) - 1.6) * 0.9) : y; // the ground slopes down to the pier: a terrace never stands over the deck as a wall
}
const segDist = (px, pz, d) => { const bx = d.x1 - d.x0, bz = d.z1 - d.z0, h = clamp(((px - d.x0) * bx + (pz - d.z0) * bz) / (bx * bx + bz * bz || 1), 0, 1); return Math.hypot(px - d.x0 - bx * h, pz - d.z0 - bz * h); };
export const dockDist = (isl, x, z) => (isl.port ? segDist(x, z, isl.port.dock) : 1e9);
// distance to the dirt path from the plaza to the dock (used to paint it)
export const pathDist = (isl, x, z) => { if (!isl.port && !isl.hamlet) return 1e9; const t = islandTown(isl), a = t.plaza || t.yard, b = isl.port ? { x: isl.port.dock.x1, z: isl.port.dock.z1 } : isl.landing; return a ? segDist(x, z, { x0: a.x, z0: a.z, x1: b.x, z1: b.z }) : 1e9; }; // a hamlet's footpath runs from its yard to the beach landing
// props.js registers its generator here (world.js cannot import it: props needs world), so villagers can keep clear of trees, rocks, stalls and so on
let propsOf = () => [];
export const bindProps = (f) => { propsOf = f; };
const KEEP = { fire: 1.4, tree: 0.55, rock: 0.7, bush: 0.6, well: 1.6, lamp: 0.35, sign: 0.4, barrel: 0.6, crate: 0.6, bench: 1.4, stall: 2.2, board: 2.6 };
const folkCache = new Map();
// ambient villagers spread through the whole town: a few keep to the plaza, the rest each pace a small loop at their own spot between the houses.
// Every loop is checked: no building wall, prop, dock, water or steep ground (nobody clips or floats). Pure data, cached per island.
// where a villager is at time t (they pace a small loop)
export const folkPos = (f, t) => { const an = f.a0 + t * f.speed; return { x: f.cx + Math.cos(an) * f.rad, z: f.cz + Math.sin(an) * f.rad, an }; };
const loopClear = (isl, t, solids, cx, cz, w, y0) => { for (let k = 0; k < 13; k++) { const a = (k / 12) * TAU, x = k < 12 ? cx + Math.cos(a) * w : cx, z = k < 12 ? cz + Math.sin(a) * w : cz;
  if (Math.abs(islandHeight(isl, x, z) - y0) > 0.4 || islandHeight(isl, x, z) < 0.8 || dockDist(isl, x, z) < 3
    || t.buildings.some((b) => Math.abs(b.x - x) < b.w / 2 + 1 && Math.abs(b.z - z) < b.d / 2 + 1)
    || t.marks.some((b) => Math.abs(b.x - x) < b.w / 2 + 1 && Math.abs(b.z - z) < b.d / 2 + 1)
    || (isl.hamlet && t.npcs.some((n) => (n.x - x) ** 2 + (n.z - z) ** 2 < 1.4))
    || solids.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < (KEEP[p.k] + 0.9) ** 2)) return false; } return true; };
export function townsfolk(isl) {
  if (!isl.port && !isl.hamlet) return [];
  let out = folkCache.get(isl.seed); if (out) return out;
  const t = islandTown(isl), P = t.plaza || t.yard; if (!P) return [];
  const r = rngFor(isl.seed, 8), n = isl.port ? { village: 5, town: 10, city: 18 }[isl.tier] || 5 : 1 + ((r() * 2) | 0), solids = propsOf(isl).filter((p) => KEEP[p.k]), clear = (cx, cz, w, y0) => loopClear(isl, t, solids, cx, cz, w, y0);
  out = [];
  for (let i = 0; i < n; i++) {
    const seed = (isl.seed + i * 977) >>> 0, dir = r() < 0.5 ? -1 : 1, lin = 0.8 + r() * 0.6;
    if (isl.port && i % 4 === 0) { const rad = 2.4 + r() * 0.6; out.push({ seed, a0: r() * TAU, rad, speed: dir * lin / rad, cx: P.x, cz: P.z, y: P.y }); continue; }
    for (let tries = 0; tries < 60; tries++) { // pick a spot anywhere in the town (in a hamlet: near its yard)
      const a = r() * TAU, d = isl.port ? 11 + r() * Math.max(6, isl.r * 0.62 - 11) : 4 + r() * 9, w = 1.2 + r() * 1.6, cx = P.x + Math.cos(a) * d, cz = P.z + Math.sin(a) * d, y0 = islandHeight(isl, cx, cz);
      if (clear(cx, cz, w, y0)) { out.push({ seed, a0: r() * TAU, rad: w, speed: dir * lin / w, cx, cz, y: y0 }); break; }
    }
  }
  folkCache.set(isl.seed, out); if (folkCache.size > 80) folkCache.delete(folkCache.keys().next().value);
  return out;
}
// a hamlet's animals: two to four, each grazing round a small loop near the yard (a few steps, then a stop to graze). The kinds depend on the world.
const HERDS = { terra: ['sheep', 'chicken', 'goat'], asgard: ['sheep', 'goat', 'sheep'], atlantis: ['goat', 'chicken', 'chicken'], olympus: ['goat', 'sheep', 'goat'] };
const beastCache = new Map();
export function hamletBeasts(isl) {
  if (!isl.hamlet) return [];
  let out = beastCache.get(isl.seed); if (out) return out;
  const t = islandTown(isl); out = [];
  if (t.yard) { const r = rngFor(isl.seed, 9), sh = t.kind === 'shepherd', all = HERDS[isl.theme] || HERDS.terra, kinds = sh ? all.filter((k) => k !== 'chicken') : all, k0 = (r() * kinds.length) | 0, solids = propsOf(isl).filter((p) => KEEP[p.k]);
    for (let i = 0, n = sh ? 4 + ((r() * 3) | 0) : { farm: 2 + ((r() * 3) | 0), hermit: 1, ruin: 0, light: (r() * 2) | 0 }[t.kind] ?? 1 + ((r() * 2) | 0); i < n; i++) for (let tries = 0; tries < 40; tries++) { // a shepherds' steading keeps a flock; a ruin none
      const a = r() * TAU, d = 5 + r() * 10, w = 1 + r() * 1.5, cx = t.yard.x + Math.cos(a) * d, cz = t.yard.z + Math.sin(a) * d, y0 = islandHeight(isl, cx, cz);
      if (loopClear(isl, t, solids, cx, cz, w, y0)) { out.push({ kind: kinds[(k0 + (i >> 1)) % kinds.length], cx, cz, rad: w, a0: r() * TAU, off: r() * 9, dir: r() < 0.5 ? -1 : 1 }); break; }
    } }
  beastCache.set(isl.seed, out); if (beastCache.size > 40) beastCache.delete(beastCache.keys().next().value);
  return out;
}
// where an animal is at time t: two seconds walking a little way round its loop, then two seconds grazing
export const beastPos = (b, t) => { const u = t * 0.25 + b.off, k = Math.floor(u), f = u - k, walk = f < 0.5, an = b.a0 + b.dir * (k + (walk ? f * 2 : 1)) * (0.9 / b.rad); return { x: b.cx + Math.cos(an) * b.rad, z: b.cz + Math.sin(an) * b.rad, vx: -Math.sin(an) * b.dir, vz: Math.cos(an) * b.dir, walk }; };
// where you can stand: terrain, plus the dock planks (a little above the water)
export const DOCK_Y = 2.9; // pier deck height: above the highest wave crest
// beside the deck the dry ground ramps up to meet it, so there is never a lip too high to step (water beside the pier stays water)
export const walkHeight = (isl, x, z) => { const h = islandHeight(isl, x, z); if (!isl.port) return h; const d = dockDist(isl, x, z) - 1.6; return d < 0 ? Math.max(h, DOCK_Y) : h < -0.4 ? h : Math.max(h, DOCK_Y - d * 1.2); }; // -0.4: the tideline too, or a hairline of it fences the deck off from the sand

// ---------------------------------------------------------------- towns (size of the landmass decides the size of the town)
// Every NPC works inside their own shop: a hollow building with a doorway facing the plaza, a floor and a counter.
const DIRS = { '+x': [1, 0], '-x': [-1, 0], '+z': [0, 1], '-z': [0, -1] };
const EMPTY = { buildings: [], npcs: [], plaza: null, marks: [] };
const townCache = new Map();
function solidsOf(b) { // wall rectangles [x0,x1,z0,z1] used for walking collision
  const { x, z } = b, hw = b.w / 2, hd = b.d / 2, t = 0.5, g = 1.3;
  if (!b.door) return [[x - hw, x + hw, z - hd, z + hd]];
  const S = [], dx = DIRS[b.door][0], dz = DIRS[b.door][1];
  S.push(dz === -1 ? [x - hw, x - g, z - hd, z - hd + t] : [x - hw, x + hw, z - hd, z - hd + t]);
  if (dz === -1) S.push([x + g, x + hw, z - hd, z - hd + t]);
  S.push(dz === 1 ? [x - hw, x - g, z + hd - t, z + hd] : [x - hw, x + hw, z + hd - t, z + hd]);
  if (dz === 1) S.push([x + g, x + hw, z + hd - t, z + hd]);
  S.push(dx === -1 ? [x - hw, x - hw + t, z - hd, z - g] : [x - hw, x - hw + t, z - hd, z + hd]);
  if (dx === -1) S.push([x - hw, x - hw + t, z + g, z + hd]);
  S.push(dx === 1 ? [x + hw - t, x + hw, z - hd, z - g] : [x + hw - t, x + hw, z - hd, z + hd]);
  if (dx === 1) S.push([x + hw - t, x + hw, z + g, z + hd]);
  return S;
}
export function islandTown(isl) {
  if (!isl.port) return isl.hamlet ? hamletOf(isl) : EMPTY;
  let t = townCache.get(isl.seed);
  if (t) return t;
  const r = rngFor(isl.seed, 6), a = isl.port.angle, ca = Math.cos(a), sa = Math.sin(a);
  let dc = isl.port.shore - Math.max(10, isl.r * 0.3), cx = isl.x, cz = isl.z;
  for (let k = 0; k < 16; k++) { cx = isl.x + ca * dc; cz = isl.z + sa * dc; const h = baseHeight(isl, cx, cz); if (h >= 1.5 && h <= isl.h * 0.6) break; dc -= isl.r * 0.06; }
  const plaza = { x: cx, z: cz, y: lift(Math.max(1.2, baseHeight(isl, cx, cz))) };
  const kinds = ['merchant'], small = isl.tier === 'village' && !isl.port.home;
  if (!small) kinds.push('tavern');
  if (isl.port.home || isl.tier === 'city') kinds.push('shipwright');
  if (isl.quest === 'sailor') kinds.push('sailor');
  if (isl.quest === 'warden') kinds.push('warden');
  if (isl.tier !== 'village' || isl.port.home) kinds.push('smith'); // the armoury: weapons are bought here
  kinds.push('guard'); // the guard station: a real building with a barred jail cell inside (placed after the quest givers so it never takes their spot)
  if (small) kinds.push('tavern'); // every port has a tavern, where work is found; a village's goes up last, in whatever room is left
  const buildings = [], npcs = [], pre = []; // pre: a landmark placed before the houses (a temple town's temple, which a crowded city would leave no room for)
  // a spot is good when the ground is land, gently sloped, clear of the dock, the plaza and other buildings
  const R = (cx, cz, w, d) => [cx - w / 2, cx + w / 2, cz - d / 2, cz + d / 2], hit = (a, b) => a[0] < b[1] && a[1] > b[0] && a[2] < b[3] && a[3] > b[2];
  const strip = (cx, cz, d) => [cx - 3.2, cx + 3.2, cz + d / 2, cz + d / 2 + 6]; // the approach in front of a (south-facing) door must stay clear
  const spot = (x, z, w, d, shop, gap = 3.8, high = false) => { // high: may stand up the hill (a mine)
    const y = baseHeight(isl, x, z); if (y < 1.4 || (y > isl.h * 0.75 && !high)) return null;
    let lo = 1e9, hi = -1e9;
    for (const [ox, oz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const h = baseHeight(isl, x + (ox * w) / 2, z + (oz * d) / 2); lo = Math.min(lo, h); hi = Math.max(hi, h); }
    if (lo < 0.8 || hi - lo > 2.6 || dockDist(isl, x, z) < 8 || Math.hypot(Math.max(Math.abs(x - plaza.x) - w / 2, 0), Math.max(Math.abs(z - plaza.z) - d / 2, 0)) < 8.6) return null; // the whole building, not just its centre, stays out of the plaza
    if (shop) for (const f of [1.5, 3, 4.5, 6]) for (const dx of [-1.5, 0, 1.5]) if (baseHeight(isl, x + dx, z + d / 2 + f) < 1.2) return null; // a shop's door must open onto dry land, never the sea
    const rad = Math.max(w, d) / 2 + gap, mine = R(x, z, w, d);
    if (buildings.some((b) => b.door && hit(mine, strip(b.x, b.z, b.d)))) return null;
    if (shop && buildings.some((b) => hit(strip(x, z, d), R(b.x, b.z, b.w + 1, b.d + 1)))) return null;
    if (buildings.some((b) => Math.hypot(b.x - x, b.z - z) < b.rad + rad || (Math.abs(b.x - x) < (b.w + w) / 2 + 2.6 && Math.abs(b.z - z) < (b.d + d) / 2 + 2.6)) || pre.some((q) => Math.hypot(q.x - x, q.z - z) < Math.max(q.w, q.d) / 2 + rad)) return null; // and never so close that the level ground round two houses overlaps
    return { pad: lift(Math.round(((lo + hi) / 2) * 4) / 4), rad };
  };
  const toward = () => '+z'; // in the 2D view every door faces the viewer (south)
  kinds.forEach((k, i) => {
    const late = k === 'guard' || (small && k === 'tavern'); // these may search on, closer in, on a cramped island
    for (let tries = 0; tries < (!late ? 260 : small && k === 'tavern' ? 420 + 52 * 30 : 420); tries++) { // a village tavern ends with a sweep of every free spot
      const hall = k === 'tavern' && isl.theme === 'asgard' && tries < 130, hut = small && k === 'tavern' && tries >= 130, w = k === 'guard' ? (tries < 130 ? 10 : 9) : hall ? 13 : hut ? 6 : 8, d = (k === 'guard' && tries < 130) || hall ? 8 : hut ? 6 : 7; // the guard station and Asgard's mead hall are big; on a cramped island smaller ones are tried
      const sweep = tries - 420, last = tries >= 260, an = sweep >= 0 ? sweep * (TAU / 52) : (i / kinds.length) * TAU + (r() - 0.5) * 0.6 + tries * 0.21, ring = sweep >= 0 ? 9 + ((sweep / 52) | 0) : last ? 11 + (tries - 260) * 0.15 : 13 + r() * 6 + tries * 0.12, x = plaza.x + Math.cos(an) * ring, z = plaza.z + Math.sin(an) * ring, sp = spot(x, z, w, d, true, sweep >= 0 ? 0.4 : last ? 1.2 : 3.8); // last resort on a tiny island: search inward again, closer to its neighbours
      if (!sp) continue;
      const b = { x, z, w, d, h: hall ? 5 : 4, pad: sp.pad, rad: sp.rad, roof: (r() * 3) | 0, door: toward(x, z), kind: k, ...(hall ? { hall: true } : {}) };
      b.solids = solidsOf(b); buildings.push(b);
      if (k === 'guard') { // a barred cell in the back right corner: bars along its front (with a gate you can be locked behind) and its left side; the sergeant's desk is at the front left
        const cx = x + 0.7, bz = z - 0.8, bar = (x0, x1, z0, z1) => (b.bars ||= []).push([x0, x1, z0, z1]); // bars block walking but are drawn as thin iron bars (mesh.js), not walls
        bar(cx, x + 1.4, bz - 0.1, bz + 0.1); bar(x + 3.9, x + w / 2, bz - 0.1, bz + 0.1); bar(cx, cx + 0.2, z - d / 2, bz + 0.1);
        b.jail = { spawn: { x: x + 1.7, z: z - 1.8 } /* clear of the bunk: overlapping it froze the player in the cell */, gate: [x + 1.9, x + 3.9, bz - 0.15, bz + 0.15], cell: [cx, x + w / 2, z - d / 2, bz] };
      }
      npcs.push({ id: `${isl.id}:${k}`, kind: k, name: captainName(r, isl.theme), x: k === 'guard' ? x - 2.4 : x, z: k === 'guard' ? z + 1.4 : z - 1.4, y: sp.pad + 0.1, island: isl.id, shop: buildings.length - 1, seed: (isl.seed + i * 7919) >>> 0 });
      return;
    }
    const an = (i / kinds.length) * TAU, x = plaza.x + Math.cos(an) * 4, z = plaza.z + Math.sin(an) * 4; // no room: stand in the plaza
    npcs.push({ id: `${isl.id}:${k}`, kind: k, name: captainName(r, isl.theme), x, z, y: plaza.y, island: isl.id, shop: -1, seed: (isl.seed + i * 7919) >>> 0 });
  });
  const place = (k, w, d) => { for (let tries = 0; tries < 330; tries++) {
    const an = r() * TAU, hill = k === 'mine' || k === 'cave', last = tries >= 240, ring = last ? 10 + r() * 4 + (tries - 240) * 0.12 : 13 + r() * 8 + tries * (hill ? 0.1 : 0.14), x = plaza.x + Math.cos(an) * ring, z = plaza.z + Math.sin(an) * ring, sp = spot(x, z, w, d, false, last ? 1.2 : hill ? 2 : 3.8, hill); // a mine may sit closer to the houses and up the hill, but not far out; on a cramped island a last pass tries closer in
    if (!sp || marks.some((q) => Math.hypot(q.x - x, q.z - z) < (Math.max(q.w, q.d) + Math.max(w, d)) / 2 + 2.5) || buildings.some((b) => b.door && Math.abs(b.x - x) < (b.w + w) / 2 + 1 && z > b.z && z - b.z < (b.d + d) / 2 + 6)) continue;
    const m = { k, x, z, w, d, pad: sp.pad }; m.solids = markSolids(m); return m;
  } return null; };
  const marks = [], first = isl.style === 'temple' ? LANDMARKS.temple[0] : null;
  if (first) { const m = place(...first); if (m) pre.push(m); }
  const want = { village: 4, town: 9, city: 22 }[isl.tier] + kinds.length, span = isl.tier === 'city' ? 50 : isl.tier === 'town' ? 32 : 20;
  const lanes = streets(isl, plaza, pre[0]), huddle = isl.style === 'smuggler'; // the houses' street plan by kind of town (null: scattered round the plaza)
  for (let tries = 0, ci = 0; buildings.length < want && tries < 300; tries++) {
    const c = lanes && lanes[ci++]; // once the plan is used up (or will not fit), the rest scatter as in a plain town
    const ring = c ? 0 : 12 + r() * span * (huddle ? 0.75 : 1), an = c ? 0 : r() * TAU, big = isl.tier === 'city' && r() < 0.3, w = range(r, 4.5, 6.5) * (big ? 1.4 : 1), d = range(r, 4.5, 6.5) * (big ? 1.4 : 1);
    const x = c ? c[0] : plaza.x + Math.cos(an) * ring, z = c ? c[1] : plaza.z + Math.sin(an) * ring, sp = spot(x, z, w, d, false, c ? 1.6 : huddle ? 2.2 : 3.8); // a smugglers' cove huddles in narrow lanes
    if (!sp) continue;
    const b = { x, z, w, d, h: range(r, 3, 4.2) * (big ? 2.2 : isl.tier === 'city' ? 1.35 : 1), pad: sp.pad, rad: sp.rad, roof: (r() * 3) | 0, door: null, face: toward(x, z), kind: null };
    b.solids = solidsOf(b); buildings.push(b);
  }
  // the landmarks of this kind of town, on level open ground clear of every building and of each other
  marks.push(...pre); for (const lm of LANDMARKS[isl.style] || []) if (lm !== first) { const m = place(...lm); if (m) marks.push(m); }
  if (isl.style === 'fortress') marks.push(...townWall(isl, plaza, buildings, marks));
  const box = [plaza.x - 14.5, plaza.x + 14.5, plaza.z - 14.5, plaza.z + 14.5]; // the plaza and its blend, then every building's terrace
  for (const b of buildings) { const ex = b.w / 2 + 5.2, ez = b.d / 2 + 5.2; box[0] = Math.min(box[0], b.x - ex); box[1] = Math.max(box[1], b.x + ex); box[2] = Math.min(box[2], b.z - ez); box[3] = Math.max(box[3], b.z + ez); }
  t = { buildings, npcs, plaza, marks, box };
  townCache.set(isl.seed, t); return t;
}
// Street plans: where a town's houses go, as a list of spots tried in order (spot() still rejects water, slopes, shops' doorways).
// A fishing village is strung along the shore either side of the dock, a trade port is a grid of blocks round its plaza, a fortress
// town is rings of houses inside its wall, a temple town lines an avenue from the plaza to its temple, a mining town climbs one
// street up the hill. Plain towns (and smugglers' coves, which huddle) keep the scatter.
function streets(isl, P, temple) {
  const a = isl.port.angle, ca = Math.cos(a), sa = Math.sin(a), out = [], st = isl.style, n = { village: 3, town: 5, city: 7 }[isl.tier];
  if (st === 'fishing') { // two rows following the coastline: one just above the beach, one behind it
    for (let k = 1; k <= n + 3; k++) for (const s of [1, -1]) { const an = a + (s * k * 9.5) / Math.max(isl.port.shore, 20);
      let rad = isl.r * 1.3; while (rad > 4 && baseHeight(isl, isl.x + Math.cos(an) * rad, isl.z + Math.sin(an) * rad) < 1.6) rad -= 1.5;
      for (const back of [4.5, 13]) out.push([isl.x + Math.cos(an) * (rad - back), isl.z + Math.sin(an) * (rad - back)]); }
  } else if (st === 'trade') { // a grid of blocks on world axes, streets about 5 wide between them, nearest first
    const L = [13, 25, 37, 49, 61].slice(0, n - 1), g = [...L.map((v) => -v), 0, ...L];
    for (const i of g) for (const j of g) if (i || j) out.push([P.x + i, P.z + j]);
    out.sort((p, q) => Math.hypot(p[0] - P.x, p[1] - P.z) - Math.hypot(q[0] - P.x, q[1] - P.z));
  } else if (st === 'fortress') { // rings of houses round the plaza, a lane between each ring
    for (let i = 0; i < n - 1; i++) { const R = 15 + i * 11, m = Math.floor((TAU * R) / 12); for (let k = 0; k < m; k++) { const an = a + ((k + (i % 2) * 0.5) / m) * TAU; out.push([P.x + Math.cos(an) * R, P.z + Math.sin(an) * R]); } }
  } else if (st === 'temple' || st === 'mining') { // one street, houses on both sides: towards the temple, or straight up the hill
    let dx = -ca, dz = -sa; if (temple) { const l = Math.hypot(temple.x - P.x, temple.z - P.z) || 1; dx = (temple.x - P.x) / l; dz = (temple.z - P.z) / l; }
    for (let k = 0; k < n * 3; k++) { const s = st === 'mining' ? 13 + k * 8 : (13 + (k >> 1) * 8) * (k % 2 ? -1 : 1); for (const side of [1, -1]) out.push([P.x + dx * s - dz * side * 8.5, P.z + dz * s + dx * side * 8.5]); } // the temple's avenue runs on past the plaza too
  } else return null;
  return out;
}
// a fortress town's curtain wall: a ring of stone blocks beyond its houses, open where the road runs down to the dock and at three
// more gates, stopping at the water and around anything already standing (a shop out past the ring breaks the wall, never the other way)
function townWall(isl, P, buildings, marks) {
  let top = 0; for (const b of buildings) top = Math.max(top, Math.hypot(b.x - P.x, b.z - P.z) + Math.max(b.w, b.d) / 2); top += 6;
  const a = isl.port.angle, S = 2.4, dock = isl.port.dock, road = { x0: P.x, z0: P.z, x1: dock.x1, z1: dock.z1 };
  const ring = (R) => { const out = [], m = Math.ceil((TAU * R) / 2.2); let land = 0;
    for (let k = 0; k < m; k++) {
      const an = (k / m) * TAU, x = P.x + Math.cos(an) * R, z = P.z + Math.sin(an) * R, off = Math.abs(((an - a + Math.PI / 4) % (Math.PI / 2) + Math.PI / 2) % (Math.PI / 2) - Math.PI / 4) * R; // off: along the wall to the nearest of the four gates
      let lo = 1e9, hi = -1e9; for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const h = baseHeight(isl, x + u * 1.2, z + v * 1.2); lo = Math.min(lo, h); hi = Math.max(hi, h); }
      if (lo < 1) continue; land++;
      if (off < 3 || segDist(x, z, road) < 4 || dockDist(isl, x, z) < 5 || hi - lo > 2.5 || hi > isl.h * 0.8) continue;
      if (buildings.some((b) => Math.abs(b.x - x) < b.w / 2 + S / 2 + 0.8 && Math.abs(b.z - z) < b.d / 2 + S / 2 + (b.door ? 7 : 0.8)) || marks.some((q) => Math.abs(q.x - x) < q.w / 2 + S / 2 + 1.5 && Math.abs(q.z - z) < q.d / 2 + S / 2 + 1.5)) continue;
      const w = { k: 'wall', x, z, w: S, d: S, pad: lift(lo), h: lift(hi) - lift(lo), v: k & 1 }; w.solids = markSolids(w); out.push(w);
    }
    return { out, ok: land / m >= 0.45 && out.length >= 12 }; };
  // the widest ring that still stands mostly on land (a town on a point of the coast walls in its inner rings, the rest is outside the walls)
  let best = []; for (const R of [top, 64.5, 53.5, 42.5, 31.5].filter((v, i) => i === 0 || v < top)) { const g = ring(R); if (g.ok) return g.out; if (g.out.length > best.length) best = g.out; }
  return best;
}
// the kinds of hamlet, weighted per world [terra, asgard, atlantis, olympus], picked by a hash of the island so nothing else moves
const HAMLET_KINDS = { farm: [4, 2, 2, 3], fishing: [3, 4, 4, 2], shepherd: [2, 3, 0, 4], woods: [2, 4, 1, 1], hermit: [1, 1, 1, 2], light: [1, 1, 2, 1], ruin: [1, 1, 2, 3] };
export const HAMLET_SAY = { farm: 'a farmstead', fishing: 'a fishing camp', shepherd: "a shepherds' steading", woods: "a woodcutters' camp", hermit: "a hermit's hut", light: 'a lighthouse', ruin: 'an old ruin, with smoke rising from it' };
export const hamletKind = (isl) => { const c = { asgard: 1, atlantis: 2, olympus: 3 }[isl.theme] || 0, ks = Object.keys(HAMLET_KINDS); let v = (hash(isl.seed, 1401) >>> 0) % ks.reduce((n, k) => n + HAMLET_KINDS[k][c], 0); for (const k of ks) if ((v -= HAMLET_KINDS[k][c]) < 0) return k; return 'farm'; };
// a hamlet on a wild island (no port, no shops): two to five houses round a yard with a well, one or two fenced crop plots, a footpath to the
// beach landing and a boat hauled up beside it. It keeps clear of the landing (quest fights) and the treasure. Pure data, cached like a town.
function hamletOf(isl) {
  let t = townCache.get(isl.seed); if (t) return t;
  const r = rngFor(isl.seed, 6), L = isl.landing, T = isl.treasure, h = (x, z) => baseHeight(isl, x, z);
  const level = (x, z, w, d) => { let lo = 1e9, hi = -1e9; for (const [ox, oz] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]]) { const y = h(x + (ox * w) / 2, z + (oz * d) / 2); lo = Math.min(lo, y); hi = Math.max(hi, y); } return { lo, hi }; };
  let yard = null; const S = isl.shelf;
  for (let k = 0; k < 150 && !yard; k++) {
    if (S && k < 30) { const a = r() * TAU, e = r() * S.r * 0.5, x = S.x + Math.cos(a) * e, z = S.z + Math.sin(a) * e, v = level(x, z, 8, 8); if (v.lo >= 1.4 && v.hi - v.lo < 2.2 && Math.hypot(x - L.x, z - L.z) > 16 && (!T || Math.hypot(x - T.x, z - T.z) > 14)) yard = { x, z, y: lift(h(x, z)) }; continue; } // off to one side of the landing, on fairly level ground (later tries take steeper, higher ground)
    const a = L.a + (r() < 0.5 ? -1 : 1) * Math.PI * range(r, 0.3, 0.9), d = isl.r * range(r, 0.12, 0.6), x = isl.x + Math.cos(a) * d, z = isl.z + Math.sin(a) * d, v = level(x, z, 8, 8), easy = k >= 60;
    if (v.lo >= 1.4 && v.hi <= isl.h * (easy ? 0.85 : 0.65) && v.hi - v.lo < (easy ? 3.2 : 2.2) && Math.hypot(x - L.x, z - L.z) > 16 && (!T || Math.hypot(x - T.x, z - T.z) > 14)) yard = { x, z, y: lift(h(x, z)) };
  }
  const kind = hamletKind(isl), one = kind === 'hermit' || kind === 'light';
  t = yard ? { buildings: [], npcs: [], plaza: null, marks: [], yard, kind } : EMPTY;
  townCache.set(isl.seed, t); if (!yard) return t;
  const { buildings, marks } = t, path = { x0: yard.x, z0: yard.z, x1: L.x, z1: L.z };
  const clear = (x, z, w, d, gap, low = 1) => {
    const v = level(x, z, w, d), rad = Math.max(w, d) / 2 + gap; if (v.lo < low || v.hi - v.lo > 2.6 || v.hi > isl.h * 0.85) return null;
    if (Math.hypot(x - yard.x, z - yard.z) < rad + 2.5 || segDist(x, z, path) < Math.max(w, d) / 2 + 1.8 || (T && Math.hypot(x - T.x, z - T.z) < rad + 4)) return null;
    if (buildings.some((b) => Math.hypot(b.x - x, b.z - z) < b.rad + rad) || marks.some((q) => Math.hypot(q.x - x, q.z - z) < Math.max(q.w, q.d) / 2 + rad)) return null;
    return { pad: lift(Math.round(((v.lo + v.hi) / 2) * 4) / 4), rad };
  };
  const far = (x, z, rad) => Math.hypot(x - L.x, z - L.z) >= rad + 6; // the landing stays open
  for (let tries = 0, n = one ? 1 : 2 + ((r() * ({ farm: 4, fishing: 3, ruin: 3 }[kind] || 2)) | 0); buildings.length < n && tries < 200; tries++) {
    const an = r() * TAU, ring = 7 + r() * (9 + tries * 0.05), w = range(r, 4, 5.5), d = range(r, 4, 5.2), x = yard.x + Math.cos(an) * ring, z = yard.z + Math.sin(an) * ring, sp = clear(x, z, w, d, 2.6);
    if (!sp || !far(x, z, sp.rad)) continue;
    const b = { x, z, w, d, h: range(r, 2.6, 3.4), pad: sp.pad, rad: sp.rad, roof: (r() * 3) | 0, door: null, face: '+z', kind: null, ...(kind === 'ruin' ? { ruin: true } : {}) }; // a ruin's houses are roofless broken walls (mesh.js)
    b.solids = solidsOf(b); buildings.push(b);
  }
  if (buildings.length < (one ? 1 : 2)) { townCache.set(isl.seed, EMPTY); return EMPTY; } // too steep for a hamlet after all: the island stays wild
  // what the kind of hamlet works at: crop plots, fish racks, a sheep pen, a log pile, a hermit's shrine, or the lighthouse itself (on the highest open ground near the yard)
  const work = { farm: ['plot', 6, 8, 4.5, 6, 1 + (r() < 0.5 ? 1 : 0)], fishing: ['rack', 5, 5, 1.8, 1.8, 1 + (r() < 0.5 ? 1 : 0)], shepherd: ['pen', 7, 9, 6, 7, 1], woods: ['logs', 4.5, 4.5, 2.4, 2.4, 1], hermit: ['shrine', 2.6, 2.6, 2.6, 2.6, 1], light: ['light', 5, 5, 5, 5, 1] }[kind];
  if (work) { const [k, w0, w1, d0, d1, n] = work; let best = null;
    for (let tries = 0, got = 0; got < n && tries < 160; tries++) { // later tries look further out and take slightly rougher ground
      const an = r() * TAU, ring = 9 + r() * (10 + tries * 0.06), w = range(r, w0, w1), d = range(r, d0, d1), x = yard.x + Math.cos(an) * ring, z = yard.z + Math.sin(an) * ring, sp = clear(x, z, w, d, 1.5);
      if (!sp || !far(x, z, sp.rad) || level(x, z, w, d).hi - level(x, z, w, d).lo > (tries < 80 ? 1.2 : 1.8)) continue;
      const m = { k, x, z, w, d, pad: sp.pad }; m.solids = markSolids(m);
      if (k === 'light') { if (!best || m.pad > best.pad) best = m; if (tries > 40) got++; continue; } // a lighthouse keeps looking a while for higher ground
      marks.push(m); got++;
    }
    if (best) marks.push(best);
  }
  const ca = Math.cos(L.a), sa = Math.sin(L.a); // the boat: just up the beach beside the landing, off the path
  for (let i = 0, boats = kind === 'fishing' ? 2 : kind === 'ruin' ? 0 : 1, sides = [[3, 5], [3, -5], [5, 6], [5, -6], [2, 7], [2, -7], [7, 5], [7, -5], [9, 6], [9, -6], [4, 9], [4, -9]]; boats > 0 && i < sides.length; i++) { // a fishing camp has two boats; squatters in a ruin have none
    const [up, side] = sides[i], x = L.x - ca * up - sa * side, z = L.z - sa * up + ca * side, sp = clear(x, z, 5.5, 2.6, 0.5, 0.65);
    if (sp && Math.hypot(x - L.x, z - L.z) > 4) { const m = { k: 'boat', x, z, w: 5.5, d: 2.6, pad: sp.pad }; m.solids = markSolids(m); marks.push(m); boats--; }
  }
  const box = t.box = [yard.x - 8, yard.x + 8, yard.z - 8, yard.z + 8];
  for (const b of buildings) { const ex = b.w / 2 + 5.2, ez = b.d / 2 + 5.2; box[0] = Math.min(box[0], b.x - ex); box[1] = Math.max(box[1], b.x + ex); box[2] = Math.min(box[2], b.z - ez); box[3] = Math.max(box[3], b.z + ez); }
  // a cooking fire on the far side of the well from the landing with an islander beside it, and half the time a farmer at the first crop plot
  const away = Math.atan2(yard.z - L.z, yard.x - L.x);
  for (const da of [0.5, -0.5, 1.1, -1.1, 1.7, -1.7]) { const x = yard.x + Math.cos(away + da) * 3.8, z = yard.z + Math.sin(away + da) * 3.8; if (Math.hypot(x - yard.x - 2.6, z - yard.z - 2.8) > 2.4 && Math.hypot(x - yard.x, z - yard.z + 2.2) > 2.2 && !buildings.some((b) => Math.abs(b.x - x) < b.w / 2 + 1.5 && Math.abs(b.z - z) < b.d / 2 + 1.5)) { t.fire = { x, z }; break; } }
  const folk = (x, z, k, role) => t.npcs.push({ id: `${isl.id}:h${k}`, kind: 'villager', role, hamlet: true, name: captainName(r, isl.theme), x, z, y: islandHeight(isl, x, z), island: isl.id, seed: (isl.seed + k * 7919 + 3) >>> 0 });
  if (t.fire) { const a = Math.atan2(yard.z - t.fire.z, yard.x - t.fire.x) + 0.9; folk(t.fire.x + Math.cos(a) * 1.5, t.fire.z + Math.sin(a) * 1.5, 0, { hermit: 'hermit', light: 'keeper', ruin: 'squatter' }[kind] || 'islander');
    if (kind === 'ruin') folk(t.fire.x - Math.cos(a) * 1.5, t.fire.z - Math.sin(a) * 1.5, 1, 'squatter'); } // two squatters share the fire
  const wk = { farm: 'farmer', fishing: 'fisher', shepherd: 'shepherd', woods: 'woodcutter' }[kind], pl = wk && marks.find((m) => m.k === work[0]); // the one at work: half the time a farmer, always the others
  if (pl && (kind !== 'farm' || r() < 0.5)) { const z = pl.z + pl.d / 2 + 0.9; if (!buildings.some((b) => Math.abs(b.x - pl.x) < b.w / 2 + 0.6 && Math.abs(b.z - z) < b.d / 2 + 0.6) && !marks.some((m) => m !== pl && Math.abs(m.x - pl.x) < m.w / 2 + 0.6 && Math.abs(m.z - z) < m.d / 2 + 0.6)) folk(pl.x, z, 1, wk); }
  return t;
}

// ---------------------------------------------------------------- ships at sea
export const KINDS = {
  trader: { hp: 40, speed: 6, hostile: false, dmg: 0, gold: [80, 200], label: 'Merchantman' },
  navy: { hp: 75, speed: 8.4, hostile: 'bounty', dmg: 9, gold: [120, 260], label: 'Navy cutter' },
  raider: { hp: 38, speed: 9.2, hostile: true, dmg: 7, gold: [60, 180], label: 'Raider' },
  ghost: { hp: 62, speed: 8, hostile: true, dmg: 10, gold: [150, 320], label: 'Ghost ship' },
  draugr: { hp: 85, speed: 9, hostile: true, dmg: 9, gold: [140, 260], label: 'Draugr longship' }, // only raised from a sea barrow in Asgard (rules/draugr.js)
};
// is this point on (or right beside) an island: land, beach, docks or the town on it
export function onLand(seed, x, z, pad = 40) { const cx = Math.floor(x / SECTOR), cz = Math.floor(z / SECTOR); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const isl of sectorIslands(seed, cx + i, cz + j)) if (Math.hypot(isl.x - x, isl.z - z) < isl.r * 1.8 + pad) return true; return false; }
export function sectorEnemies(seed, sx, sz) {
  const r = rngFor(seed, sx, sz, 2), out = [];
  if (sx === 0 && sz === 0) return out; // the starting waters are safe
  const z = zoneAt((sx + 0.5) * SECTOR, (sz + 0.5) * SECTOR);
  if (z > 1.05) return out;
  const n = r() < 0.2 ? 0 : r() < 0.55 ? 1 : r() < 0.9 ? 2 : 3; // busy seas, but not a gauntlet: about 1.2 ships a sector
  for (let i = 0; i < n; i++) {
    const s = hash(seed, sx, sz, 100 + i), sr = rngFor(s, 1);
    const kind = z < 0.3 ? pick(r, ['trader', 'trader', 'navy', 'raider', 'raider']) : z < 0.7 ? pick(r, ['trader', 'raider', 'raider', 'navy']) : pick(r, ['ghost', 'ghost', 'raider']);
    let ex = (sx + range(r, 0.1, 0.9)) * SECTOR, ez = (sz + range(r, 0.1, 0.9)) * SECTOR;
    for (let k = 0; k < 12 && onLand(seed, ex, ez); k++) { ex = (sx + range(r, 0.05, 0.95)) * SECTOR; ez = (sz + range(r, 0.05, 0.95)) * SECTOR; } // never spawn a ship on an island, its docks or its town
    if (onLand(seed, ex, ez)) continue;
    out.push({ id: `e${sx},${sz},${i}`, seed: s, kind, x: ex, z: ez, yaw: r() * TAU, name: shipName(sr, themeOf(seed)), captain: captainName(sr, themeOf(seed)) });
  }
  return out;
}

export const portPrice = (port, good, seed = 0) => {
  const jitter = 0.85 + 0.3 * (hash(Math.round(port.x), Math.round(port.z), GOODS.indexOf(good), seed) / 4294967296);
  return Math.max(1, Math.round(BASE_PRICE[good] * (good === port.cheap ? 0.6 : good === port.dear ? 1.55 : 1) * jitter));
};
export { mix, sstep };
