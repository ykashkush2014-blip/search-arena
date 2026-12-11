// Revolutions, city names and the daily duel's map.
//
// Three things that all look at the map through a country's real identity:
//
//   • spawnRebelNation — when a country's happiness hits zero its people take
//     arms. The rebels are a real nation on the same map (a different colour, a
//     real flag), owning the cells nearest to a centre inside the country's own
//     territory. That is the "الثورة تكون عن كمية من جنوده على حسب سعادة الشعب"
//     part: the angrier the country, the bigger the slice of land and army.
//   • cityName — a town is named after the country it is built in (Ankara,
//     Istanbul in Turkey; Berlin, Munich in Germany), counted so a second town
//     in the same country never gets a number: the list wraps around.
//   • duelMap — the daily challenge is fought on one continent, between two
//     rival alliances that can never make peace, with building capped.
import { t, getLang } from "./i18n.js";
import { buildCityNames, CITIES } from "./cities.js";

// ------------------------------------------------------------------ naming ---

// Cities already standing on a cell set: "Ankara" once, never "Ankara 2".
export function usedCityNames(game) {
  const used = new Set();
  if (!game) return used;
  for (const n of game.nations.values()) {
    for (const b of n.buildings) if (b.name) used.add(b.name);
  }
  return used;
}

// The next free city name for a country, in the map's own language. The list is
// long (every real city we could name), and when it runs out it starts again,
// so a player who carpets Turkey with towns still gets Turkish city names
// instead of "Ankara 2".
// Arabic-Indic digits for the Arabic UI, plain digits for English, so a town
// label reads naturally in both languages.
function numberWord(n) {
  if (getLang() === "en") return String(n);
  return String(n).replace(/[0-9]/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);
}

export function cityName(world, countryId, used) {
  buildCityNames(world);
  const list = (world.cityNames && world.cityNames[countryId]) || [];
  const fallback = CITIES[world.countries[countryId]?.name] || [];
  const pool = list.length ? list : fallback;
  if (!pool.length) {
    const c = world.countries[countryId];
    return getLang() === "en" ? c?.name || "Town" : c?.ar || "بلدة";
  }
  world.cityTicks = world.cityTicks || {};
  // A monotonic counter per country, not a wrapping cursor: the lap number is
  // part of the name, so the counter has to know how many laps deep we are.
  let tick = world.cityTicks[countryId] || 0;
  for (let k = 0; k < pool.length; k++) {
    const t = tick + k;
    const name = pool[t % pool.length];
    if (!used || !used.has(name)) {
      world.cityTicks[countryId] = t + 1;
      if (used) used.add(name);
      return name;
    }
  }
  // Every name is taken: the list restarts with the lap number appended, so the
  // second lap is "أنقرة 2", the third "أنقرة 3" — never two towns with the
  // same label, and never a silent duplicate.
  const lap = Math.floor(tick / pool.length) + 1;
  const name = pool[tick % pool.length];
  const label = `${name} ${numberWord(lap)}`;
  world.cityTicks[countryId] = tick + 1;
  if (used) used.add(label);
  return label;
}

// ------------------------------------------------------------------ revolt ---

// Cut a rebel nation out of a country: the share of its land nearest to a
// centre that is not the capital, plus a share of the army. The rebels get a
// colour far from the parent's hue, the parent's flag with its own tint, and a
// name the whole map understands: "<country> الحرة".
export function spawnRebelNation(game, parent, opts = {}) {
  const world = game.world;
  const { w } = world;
  const shareAt = opts.shareAt ?? 0.42;
  const armyShare = opts.armyShare ?? 0.6;
  // Collect the parent's cells. A country of 40k cells is a 40k loop once per
  // revolt, not per frame: the cost is paid when the shot is fired.
  const cells = [];
  for (let i = 0; i < world.size; i++) if (game.owners[i] === parent.id) cells.push(i);
  if (cells.length < 40) return null;
  const need = Math.max(20, Math.round(cells.length * shareAt));
  // The centre of the rising: the far side of the country from the capital, so
  // a capital left standing is not immediately surrounded by its own rebels.
  const capX = parent.capital >= 0 ? parent.capital % w : world.countries[parent.id].x;
  let centre = cells[0];
  let bestD = -1;
  for (const i of cells) {
    const dx = (i % w) - capX;
    const dy = ((i / w) | 0) - ((parent.capital >= 0 ? (parent.capital / w) | 0 : world.countries[parent.id].y) | 0);
    const d = dx * dx + dy * dy;
    if (d > bestD) {
      bestD = d;
      centre = i;
    }
  }
  // Nearest-to-centre first: a revolution holds a heartland, not scattered
  // pixels across the whole empire.
  const cx = centre % w;
  const cy = (centre / w) | 0;
  cells.sort((a, b) => {
    const da = ((a % w) - cx) ** 2 + (((a / w) | 0) - cy) ** 2;
    const db = ((b % w) - cx) ** 2 + (((b / w) | 0) - cy) ** 2;
    return da - db;
  });
  const taken = cells.slice(0, need);
  const parentDef = parent.def || world.countries[parent.id];
  const name = parentDef.name;
  const ar = parentDef.ar || parentDef.name;
  const id = world.countries.length;
  const rebelColors = rebelColor(parentDef);
  const latinName = getLang() === "en" ? `${name} Free` : `${ar} الحرة`;
  const country = {
    id,
    name: latinName,
    ar: latinName,
    iso: (parentDef.iso || "").slice(0, 2),
    x: cx,
    y: cy,
    cells: taken.length,
    area: Math.max(1, Math.round(taken.length * 269)),
    region: parentDef.region || "custom",
    difficulty: parentDef.difficulty || 3,
    neighbors: [],
    sea: [],
    color: rebelColors,
    emblem: parentDef.emblem || "★",
    custom: true,
    // Rebels fly the parent's flag, tinted: the same country, at war with
    // itself.
    flagIso: parentDef.flagIso || parentDef.iso || null,
    flagSwatch: parentDef.flagSwatch || null,
    rebelOf: parent.id,
  };
  world.countries.push(country);
  world.active.push(true);
  country.neighbors = [...(parentDef.neighbors || [])].filter((x) => x !== parent.id);
  country.sea = [...(parentDef.sea || [])];
  // The nation object must exist before any cell changes hands: setOwner()
  // looks the new owner up by id, exactly like it does for a real country.
  const rebel = game.addNationFromDef(country);
  if (!rebel) return null;
  rebel.cells = 0;
  for (let k = 0; k < taken.length; k++) {
    // Rebels take from the crown: the same cells, the same buildings.
    game.setOwner(taken[k], id, { noRuinCheck: true });
  }
  // Buildings standing inside the new borders change hands with the land.
  for (let k = parent.buildings.length - 1; k >= 0; k--) {
    const b = parent.buildings[k];
    if (game.owners[b.cell] === id) rebel.buildings.push(parent.buildings.splice(k, 1)[0]);
  }
  if (rebel.cells) rebel.capital = world.capitalCandidate(id);
  // The army: a share of the standing army walks over to the rebellion. This is
  // the "الكمية تأتي من جنود اللاعب" the player asked for — a revolution is not
  // a free army, it is half of yours pointing the other way.
  // A revolution is not a free army and it is not a token either: the standing
  // army divides, and the majority of it goes over to the people (a 50,000-strong
  // army leaves ~20,000 to the crown and puts ~30,000 in the field against it).
  // Capped so the crown is never left literally unarmed at the moment it needs
  // to defend itself: it keeps at least a fifth of what it had.
  const total = Math.max(0, Math.floor(parent.army));
  const won = Math.max(0, Math.min(total - Math.max(0, Math.round(total * 0.2)), Math.round(total * armyShare)));
  rebel.army = won;
  parent.army = Math.max(0, total - won);
  // Rebels are soldiers first: they recruit and they push, but they do not
  // build towns while the war for their own country is on.
  rebel.ai = {
    aggression: 1.15,
    skill: 0.9,
    buildRate: 0.15,
    sizeFactor: 1,
    nextThink: 0.8,
    nextBuild: 30,
    nextWar: 25,
    nextPeace: 400,
    nextDiplo: 60,
    strikes: 0,
    target: -1,
    personality: "warlord",
  };
  rebel.rebel = true;
  rebel.tax = 3;
  rebel.wages = 6;
  rebel.shopTax = 2;
  rebel.happiness = 78; // a revolution starts hopeful, and that is its fuel
  if (parent.isPlayer) rebel.war.add(parent.id);
  game.refreshAgg(parent);
  game.refreshAgg(rebel);
  return rebel;
}

function rebelColor(parentDef) {
  const base = parentDef.color || { r: 120, g: 140, b: 160 };
  // Opposite-ish hue: unmistakably a different country on the map, while still
  // reading as "the same place in flames".
  const r = Math.min(255, Math.round(255 - base.r * 0.55));
  const g = Math.min(255, Math.round(70 + base.g * 0.35));
  const b = Math.min(255, Math.round(60 + base.b * 0.3));
  return { r, g, b };
}

// -------------------------------------------------------------------- duel ---

// The daily challenge's map: one continent, two rival alliances that will never
// make peace, and a building cap. `seed` decides which continent so the whole
// world plays the same one on the same day.
const DUEL_REGIONS = [
  { key: "europe", ar: t("أوروبا"), en: "Europe" },
  { key: "asia", ar: t("آسيا"), en: "Asia" },
  { key: "africa", ar: t("أفريقيا"), en: "Africa" },
  { key: "americas", ar: t("الأمريكتان"), en: "the Americas" },
  // No Oceania: the region has three playable states and a mission needs six.
  // No Middle East either — Turkey and its neighbours are tagged "asia" by the
  // map itself, and a mission there is the "same mission every time" the player
  // complained about.
];

// A small deterministic hash: the same day gives the same mission on every
// device, but consecutive days give genuinely different ones.
export function daySeedHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// The daily mission's map. `daySeed` is the day's own seed; `avoid` is a region
// to keep away from (the player's own home), so the mission is somewhere new
// instead of around the corner from their last match.
export function duelMap(daySeed, opts = {}) {
  const pool = DUEL_REGIONS.filter((r) => r.key !== opts.avoid);
  const usable = pool.length ? pool : DUEL_REGIONS;
  const r = usable[Math.abs(daySeed) % usable.length];
  return {
    region: r.key,
    nameAr: r.ar,
    nameEn: r.en,
    // Two alliances, not two countries: 3 states a side, all of them already at
    // war with the other side and unable to sign anything.
    sideSize: 3,
    // The cap moves with the day as well: 8..13 buildings. A fixed cap made
    // every mission feel like the same mission.
    maxBuildings: 8 + (Math.abs(daySeed) % 6),
    goal: 0.58 + (Math.abs(daySeed >> 3) % 3) * 0.02,
    ceasePeace: true,
  };
}

// The region a country belongs to, for the "keep the mission away from home"
// rule. The map bundle already tags every country, so this reads the same data
// the map does instead of keeping a second list that can drift.
export function regionOfCountry(world, countryId) {
  const c = world && world.countries && world.countries[countryId];
  return c && c.region ? c.region : null;
}

// Pick the two sides on an already-built world: the biggest nation of the
// region against the second biggest (or a far one for the Americas, where the
// map is split by an ocean).
export function pickDuelSides(world, rng) {
  const list = world.playable().slice().sort((a, b) => b.cells - a.cells);
  if (list.length < 2) return null;
  // The player always leads the side that is not the biggest: a duel where your
  // side already wins is not a challenge. The rival is the biggest nation.
  const rival = list[0];
  const player = list[1];
  const allyPool = list.filter((c) => c.id !== rival.id && c.id !== player.id);
  const allies = [];
  const rng2 = rng;
  for (let k = 0; k < 2 && allyPool.length; k++) {
    const pick = allyPool.splice(Math.floor(rng2.float() * allyPool.length), 1)[0];
    if (pick) allies.push(pick);
  }
  return { player, rival, allies };
}

// Once war is declared everywhere, make peace impossible: an offer between the
// two camps is answered with a refusal that the player sees.
export function duelPeaceRefused(game, a, b) {
  if (!game.duel) return false;
  const sideOf = (n) => (n.duelSide || 0);
  return sideOf(a) !== sideOf(b);
}

export function duelBuildingCap(game, n) {
  if (!game.duel) return null;
  return n && n.isPlayer ? game.duel.maxBuildings : Math.round(game.duel.maxBuildings * 1.6);
}
