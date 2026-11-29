// The story: a chain of quests from "buy a ship" to "break through the ice wall".
// Quests are data. done(s) is checked every step; target(s) is what the compass points at.
import { deed } from './rep.js';
import { hash } from '../gen/rng.js';
import { isNight, nowHour } from './daynight.js';
import { asgardLine } from './lore.js';
import { draugrRumour } from './draugr.js';
import { krakenRumour } from './kraken.js';
import { cyclopsRumour } from './cyclops.js';
import { hydraRumour } from './hydra.js';
import { harpyRumour } from './harpies.js';
import { wreckRumour } from './salvage.js';
import { learnQuest } from './map.js';
import { byId, resolved, LESSON_ID } from './hunt.js';
import { PASSAGE } from './contracts.js';
import { cargoCount } from './trade.js';
import { sectorOf, sectorIslands, KINDS } from '../gen/world.js';
// where the player is, on foot or afloat
const here = (s) => (s.mode === 'foot' || !s.ship ? s.foot : s.ship);
// the nearest live raider: the target for "Clear the Lanes"
export const nearestShip = (s, kind, label = KINDS[kind].label) => { const p = here(s); let best = null, bd = 1e12; for (const e of s.enemies.values()) if (e.kind === kind) { const d = Math.hypot(e.x - p.x, e.z - p.z); if (d < bd) { bd = d; best = e; } } return best && { x: best.x, z: best.z, label }; };
export const nearestRaider = (s) => nearestShip(s, 'raider', 'Raider ship');
// the nearest buried cache you have not dug up (searched a few sectors out, re-checked twice a second)
const tcache = new WeakMap();
const nearestTreasure = (s) => {
  const c = tcache.get(s); if (c && s.t - c.t < 0.5 && s.t >= c.t) return c.v;
  const p = here(s), cx = sectorOf(p.x), cz = sectorOf(p.z); let best = null, bd = 1e12;
  for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) for (const isl of sectorIslands(s.seed, cx + i, cz + j)) if (isl.treasure && !s.found.has(isl.id)) { const d = Math.hypot(isl.treasure.x - p.x, isl.treasure.z - p.z); if (d < bd) { bd = d; best = isl; } }
  const v = best && { x: best.treasure.x, z: best.treasure.z, label: s.mode === 'foot' && bd < 80 ? 'Dig at the red X (F)' : 'Island with buried treasure' };
  tcache.set(s, { t: s.t, v }); return v;
};
// the compass points at the port from the sea, and at the actual person once you are on foot
const aim = (s, t, kind, label) => { if (!t) return null; const p = s.mode === 'foot' && t.npcs?.find((o) => o.kind === kind); return { ...t, ...(p ? { x: p.x, z: p.z } : {}), label }; };

// The story teaches the core of the game on the way to the Wall. `skip`: a lesson the quest log lets you pass over; `hint`: said when it starts, with the keys.
export const QUESTS = [
  { id: 'ticket', title: 'One-Way Ticket', desc: 'The documentary said the Wall is real. Buy a boat from the shipwright in Port Haven.',
    done: (s) => !!s.ship, target: (s) => aim(s, s.targets.home, 'shipwright', 'Shipwright, Port Haven'), reward: 0,
    hint: 'Walk with W A S D and talk with F. The arrow under the quest shows the way.' },
  { id: 'supplies', title: 'Stock the Larder', desc: 'A sailor who starves goes nowhere. Buy 15 provisions from the merchant, then board your boat at the end of the dock.',
    done: (s) => s.food >= 15 && s.mode === 'ship', target: (s) => aim(s, s.targets.home, 'merchant', 'Merchant, Port Haven'), reward: 0,
    hint: 'One provision goes every 45 seconds at sea, so 15 is about 11 minutes. At zero you starve and the boat takes damage. Watch Provisions in the corner; it turns red below 5. Press F at the dock to board.' },
  { id: 'blade', title: 'Something Sharp', skip: true, desc: 'The sea is not friendly, and neither is every town. Buy a blade at the armoury.',
    done: (s) => Object.keys(s.weapons || {}).length > 0, target: (s) => aim(s, s.targets.home, 'smith', 'Armoury, Port Haven'), reward: 0,
    hint: 'Click or Q attacks, keys 1-5 change weapon. Hurting townsfolk where someone can see, or leaving them alive to tell, brings the guards.' },
  { id: 'passage', title: 'Paid Passage', skip: true, desc: 'Someone in {sailor} needs timber. Ask a tavern keeper in Port Haven for Work, and deliver it.',
    done: (s) => !!s.flags.passage, target: (s) => (s.contracts?.some((c) => c.id === PASSAGE) ? { ...s.targets.sailor, label: 'Tavern in ' + s.targets.sailor.island } : aim(s, s.targets.home, 'tavern', 'Tavern, Port Haven')), reward: 0,
    hint: 'At sea: W lets the sail out, A and D steer, Z and C swing the boom (keep the white mark on the gold one), O rows when the wind dies, F docks. Talk to the keeper there to be paid.' },
  { id: 'sailor', title: 'Whispers on the Water', desc: 'An old sailor in {sailor} claims he has seen the Wall. Find him and ask.',
    done: (s) => !!s.flags.sailor, target: (s) => aim(s, s.targets.sailor, 'sailor', 'Old sailor'), reward: 100,
    hint: 'Go ashore with F near a dock or a beach. People with something to say are worth finding.' },
  { id: 'trade', title: 'Buy Low, Sell High', skip: true, desc: '"Frostwatch will not help an empty purse," the sailor says. Make 100 gold trading.',
    done: (s) => (s.traded || 0) >= 100, target: () => null, reward: 50,
    hint: 'Each merchant has a cheap good and a dear one. Buy cheap, sail, sell where it is dear. Prices move against you as you trade, so do not milk one route.' },
  { id: 'raiders', title: 'Clear the Lanes', desc: 'Black sails hunt the northern lanes. Turn side-on and fire. Sink two of them, then repair.',
    done: (s) => (s.killsBy.raider || 0) >= 2, target: nearestRaider, reward: 300,
    hint: 'Q fires the left guns, E the right: turn until the raider is beside you. G boards a ship alongside. The shipwright sells repairs and special shot.' },
  { id: 'wanted', title: 'Wanted', skip: true, desc: 'A face on the notice board was last seen in Port Haven. Beat them and bring them to a guard station.',
    done: (s) => !!s.flags.lessonWanted && resolved(s, LESSON_ID), target: (s) => (s.prisoner === LESSON_ID ? aim(s, s.targets.home, 'guard', 'Guard station, Port Haven') : { ...lessonAt(s), label: 'Wanted' }), reward: 0,
    hint: 'Read the notice board for the face. Hit them until they drop, press F to bind them, and hand them in at any guard station. Dead pays less.' },
  { id: 'crew', title: 'Hands on Deck', skip: true, desc: 'The ice is no place to sail alone. Hire someone at a tavern.',
    done: (s) => (s.crew || []).length > 0, target: (s) => aim(s, s.targets.home, 'tavern', 'Tavern, Port Haven'), reward: 0,
    hint: 'Ask the keeper to Hire hands. Each one helps the ship and takes a wage every two minutes; unpaid hands leave.' },
  { id: 'map', title: 'A Lost Cache', desc: 'Expeditions are expensive. Dig up a buried supply cache: look for a red X on the beach of an island with no town.',
    done: (s) => s.found.size >= 1, target: nearestTreasure, reward: 100,
    hint: 'Sail close to an empty island, go ashore with F, walk to the red X and press F to dig.' },
  { id: 'frost', title: 'The Last Outpost', desc: 'Frostwatch is a long way out, on the rim. Stock up and repair, then speak to the Warden.',
    done: (s) => !!s.flags.warden, target: (s) => aim(s, s.targets.frost, 'warden', 'Warden, Frostwatch'), reward: 150,
    hint: 'Carry at least 20 provisions. Ghost ships haunt the cold waters: keep your hull repaired.' },
  { id: 'ram', title: 'Break the Ice', desc: 'The Warden sells an icebreaker ram for 500 gold.',
    done: (s) => !!s.upgrades.ram, target: (s) => aim(s, s.targets.frost, 'warden', 'Warden, Frostwatch'), reward: 0,
    hint: 'Contracts, trade, bounties, treasure and sunk raiders all pay.' },
  { id: 'wall', title: 'The Wall', desc: 'One stretch of the Wall is paler and cracked: thin ice, but still ice. Ram through it and see what lies beyond.',
    done: (s) => !!s.flags.crossed, target: (s) => ({ ...s.targets.gate, label: 'The Weak Spot' }), reward: 0,
    hint: 'Sail to the marked weak spot at full speed.' },
];

export const currentQuest = (s) => QUESTS[s.quest] || null;
export const questText = (s, q) => q.desc.replace('{sailor}', s.targets.sailor.island);
// where the lesson's wanted man is: where you last saw him, else the town he hides in
const lessonAt = (s) => { const h = s.hunts?.[LESSON_ID], w = byId(s, LESSON_ID); return h?.x !== undefined ? { x: h.x, z: h.z } : { x: w.x, z: w.z }; };
// the quest that has just come up: set up what it needs and say how to do it
function begin(s, say) {
  const q = currentQuest(s); s.flags.lessonWanted = q?.id === 'wanted'; if (!q) return;
  if (q.id === 'trade') s.traded = 0;
  say(s, `New quest: ${q.title}`); say(s, q.hint);
}
export function advanceQuests(s, say) {
  let q;
  if (s.flags.crossed && s.quest < QUESTS.length - 1) { s.quest = QUESTS.length - 1; s.flags.lessonWanted = false; } // through the Wall early: what was left of the story is behind you
  while ((q = QUESTS[s.quest]) && q.done(s)) {
    s.gold += q.reward; s.quest++;
    say(s, `Quest complete: ${q.title}${q.reward ? ` (+${q.reward} gold)` : ''}`);
    deed(s, 'quest'); s.events.push({ type: 'quest' }); if (q.id === 'map') s.events.push({ type: 'choice' }); const lq = learnQuest(s, q.id); if (lq) say(s, lq);
    begin(s, say);
  }
}
// pass over a lesson (no reward)
export function skipQuest(s, say) {
  const q = currentQuest(s); if (!q?.skip) return false;
  if (q.id === 'passage') s.contracts = (s.contracts || []).filter((c) => c.id !== PASSAGE);
  s.quest++; say(s, `Lesson skipped: ${q.title}`); begin(s, say); return true;
}

// what an NPC says and which shop it opens. Talking can also advance the story (flags).
export function dialog(s, npc) {
  switch (npc.kind) {
    case 'shipwright':
      return { lines: s.ship ? ['A fine boat you have there. Mind the rocks.'] : ['Looking for a ship? I have a few ships on the slip, from a handy sailboat to a galleon. They all float, most days.', 'The sailboat is three hundred gold and she is yours.'], panel: 'shipyard' };
    case 'merchant': return { lines: ['Provisions, powder, rum. Whatever your hold can carry.'], panel: 'market' };
    case 'tavern': return { lines: [(s.realm === 'asgard' && draugrRumour(s, npc.x, npc.z)) || (s.realm === 'atlantis' && Math.floor(s.t / 300) % 2 === 0 && krakenRumour(s, npc.x, npc.z)) || (s.realm === 'olympus' && Math.floor(s.t / 300) % 2 === 0 && ((Math.floor(s.t / 600) % 3 === 1 && hydraRumour(s, npc.x, npc.z)) || (Math.floor(s.t / 600) % 3 === 2 && harpyRumour(s, npc.x, npc.z)) || cyclopsRumour(s, npc.x, npc.z))) || (Math.floor(s.t / 300) % 2 && wreckRumour(s, npc.x, npc.z)) || asgardLine(s, npc.seed, Math.floor(s.t / 300))], panel: 'tavern' };
    case 'sailor':
      s.flags.sailor = true;
      return { lines: ['You are asking about the Wall? I have seen it. A cliff of ice taller than any mast, all the way round the world.', 'There is one weak spot in it, pale and cracked, but still sealed. The Warden at Frostwatch, out on the rim, knows how to break it.', 'The land past the ice? Asgard, the old ones call it. I will not say more than that, not until you have seen the Warden.', 'Keep a hand on your guns. The black sails have been busy.'], panel: null };
    case 'warden':
      s.flags.warden = true;
      return { lines: [asgardLine(s, npc.seed, 2), ...(s.upgrades.ram ? ['That ram will do it. Make for the weak spot and do not slow down.'] : ['So the stories got you here. The weak spot is thin ice, but only an icebreaker ram will crack it.', 'I can fit one to your ship. Five hundred gold.'])], panel: 'warden' };
    case 'smith': return { lines: !s.weapon || s.weapon === 'fists' ? ['Bare hands? That is no way to cross the sea, or to walk a strange town.', 'Have a look at what I have. A good blade pays for itself.'] : ['Keep it sharp. Anything else you need?'], panel: 'arms' };
    case 'guard': return { lines: s.bountyGold > 0 ? ['You are wanted. Pay what you owe and the matter is closed.'] : s.prisoner ? ['You have someone with you. Let us have a look.'] : [isNight(nowHour(s)) ? 'The night watch is out, so there are more of us about. Keep your blade sheathed till morning.' : 'Keep the peace in this town and we will get along. Break it and you will see our cell.', 'The wanted list is here if you want honest work.'], panel: 'guard' };
    case 'villager': { const h = hash(npc.seed >>> 0, Math.floor(s.t / 400), 5); if (npc.hamlet) return { lines: [HAMLET[npc.role][h % 4], HAMLET[s.realm in HAMLET ? s.realm : 'terra'][(h >>> 3) % 3]], panel: 'hamlet' }; return { lines: [h % 5 < 2 ? asgardLine(s, npc.seed, Math.floor(s.t / 400)) : ['Fine weather for it.', 'Mind the guards, they have short tempers.', 'The tide is late today.', 'If you need a drink, the tavern is the place.', 'I have lived here all my life and never left. Never wanted to.'][h % 5]], panel: null }; }
    default: return { lines: ['...'], panel: null };
  }
}
// what folk in a hamlet say (no port, no shops): their work, then something about their world
const HAMLET = {
  islander: ['Sit by the fire a while, if you like. The pot is only turnips, but it is hot.', 'A ship! We do not see many. Most sail past for the ports.', 'There is no tavern here, friend. Just us, the well and the weather.', 'My grandfather built the first house here. We have never wanted for much.'],
  fisher: ['The nets want mending every day. The sea is hard on rope.', 'We dry the catch on the racks and trade it at the port when we can.', 'Two boats, and one of them leaks. That is wealth, out here.', 'Fish at dawn, mend at noon, sleep at dusk. A good life, mostly.'],
  shepherd: ['Mind the gate on the pen. They are out the moment you turn your back.', 'I know every one of them by her face. Do not laugh, it is true.', 'Wool for the port, milk and cheese for us.', 'Wolves? No. Just the wind, and the odd ship looking for fresh meat.'],
  woodcutter: ['Good timber on this hill. The shipwrights at the port pay well for it.', 'Stand clear when I swing. The axe does not care who is in the way.', 'We cut one tree and plant two. That way the hill stays green.', 'Splitting logs warms you twice: once now, once in the winter.'],
  hermit: ['Few come this far. Fewer stay. Sit, if you must.', 'I came here to be quiet. The sea is the only one I talk to now.', 'The world out there is loud. Here there is the wind, and the gulls, and me.', 'I pray at the little shrine each morning. Mostly I just listen.'],
  keeper: ['Sixty steps up to the lamp, and I climb them every dusk.', 'The light keeps ships off the rocks. Not one wreck on my watch.', 'Oil, wicks, glass to polish. A lamp is a hungry thing.', 'From the gallery you can see every sail for a day around.'],
  squatter: ['Nobody owns these old walls any more. So they are ours.', 'Do not tell the port about us, will you? We keep to ourselves.', 'The stones were here long before us. Somebody grand lived here once.', 'The roof fell in long ago. We sleep under the stars, and a sail when it rains.'],
  farmer: ['The soil is thin, but it gives if you work it.', 'Keep off the beds, please. Those are the greens for next winter.', 'Rain last week, sun this week. That is all a crop asks.', 'The goats get into everything. Fences are half my work.'],
  terra: ['Folk say there is a wall of ice at the edge of the world. I will take their word for it.', 'We trade a little at the nearest port, when someone has a boat free.', 'The sea gives fish and takes boats. It always has.'],
  asgard: ['The winters here are long. We keep the fire lit and the mead close.', 'The old stones on the hills were here before us. We leave them be.', 'When the green lights dance in the sky, my mother says the gods are feasting.'],
  atlantis: ['The water here is so clear you can count the fish from the shore.', 'Sometimes at low tide you can see old walls under the water.', 'The crystal stones hum on still nights. You get used to it.'],
  olympus: ['The goats like the high slopes. So do the eagles, which is a worry.', 'We leave a little oil and bread at the statue. It does not hurt to.', 'Stay off the far beaches. Something big throws rocks there.'],
};
export { cargoCount };
