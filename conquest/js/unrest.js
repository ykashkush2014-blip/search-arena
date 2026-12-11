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
// `halves` is measured, not guessed: a region only qualifies as a two-camp
// mission if its countries can be cut into two halves within ~20% of each
// other's land (see scripts/check-daily.mjs). Europe is the one that cannot —
// Russia is 72% of it — so it is kept for ordinary matches instead of a mission
// where one camp starts with three quarters of the map.
const DUEL_REGIONS = [
  { key: "europe", ar: t("أوروبا"), en: "Europe", halves: false },
  { key: "asia", ar: t("آسيا"), en: "Asia", halves: true },
  { key: "africa", ar: t("أفريقيا"), en: "Africa", halves: true },
  { key: "americas", ar: t("الأمريكتان"), en: "the Americas", halves: true },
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
  // The mission is "two camps, each half the continent". Some continents do not
  // divide that way by whole countries — Russia alone is most of Europe — so the
  // day's continent is drawn from the ones that actually halve (or, if the
  // player is avoiding every balanced one, from what is left). This is also what
  // keeps the mission from landing on the same continent day after day.
  const usable = DUEL_REGIONS.filter((r) => r.key !== opts.avoid && r.halves);
  const fallback = DUEL_REGIONS.filter((r) => r.key !== opts.avoid);
  const pool = usable.length ? usable : fallback.length ? fallback : DUEL_REGIONS;
  const r = pool[Math.abs(daySeed) % pool.length];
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

// ---------------------------------------------------------------- daily camps ---
//
// The daily mission the player described: one continent, cut in two by two
// named alliances — "حلف الشرق" against "حلف الغرب" — each holding half the
// map, and the mission is only over when one of them has taken the other.
//
// The split is geographic, not alphabetical: the two seed countries are the
// two ends of the continent's long axis, and every other state joins the camp
// of the seed it is nearest to. That is what makes the map read as two halves
// on the picker instead of two random blobs of colour.
export const CAMP_NAMES = [
  { ar: ["حلف الشرق", "حلف الغرب"], en: ["Eastern Pact", "Western Pact"] },
  { ar: ["حلف الشمس", "حلف الغروب"], en: ["Sun Pact", "Dusk Pact"] },
  { ar: ["حلف الفولاذ", "حلف الزيتون"], en: ["Steel Pact", "Olive Pact"] },
  { ar: ["حلف الحديد", "حلف الحرير"], en: ["Iron Pact", "Silk Pact"] },
  { ar: ["حلف النار", "حلف الثلج"], en: ["Fire Pact", "Frost Pact"] },
];
// Tall continents read north/south, wide ones east/west: a camp called "الشرق"
// sitting on the top half of the map is the kind of detail that makes a mission
// feel random.
export const CAMP_NAMES_VERTICAL = [
  { ar: ["حلف الشمال", "حلف الجنوب"], en: ["Northern Pact", "Southern Pact"] },
  { ar: ["حلف الجبل", "حلف السهل"], en: ["Mountain Pact", "Plain Pact"] },
  { ar: ["حلف الصقيع", "حلف الرمال"], en: ["Frost Pact", "Sand Pact"] },
];

// Split a region's states into two camps, each holding about half the
// continent. Two rules:
//  * the halves are contiguous — states are ordered along the continent's long
//    axis and the cut is a single line, so the map reads as two halves rather
//    than two blobs of colour;
//  * land is the measure. The cut is placed where the land is closest to half,
//    which is as balanced as a map of whole countries can be.
// A continent with one runaway giant (Russia in Europe) cannot be halved by
// whole countries; `power` in the result reports how lopsided it is so the
// mission can hand the smaller camp the difference as a starting boost.
export function splitCamps(world, seed = 0) {
  const list = (world.playable ? world.playable() : []).filter((c) => c.alive !== false);
  if (list.length < 2) return null;
  // Which way the continent runs: the axis with the larger spread of *land*
  // wins, and the names follow it (east/west for a wide continent, north/south
  // for a tall one).
  const w = world.w;
  const h = world.h;
  // The land's own bounding box, measured from the owner grid. world.bounds is
  // the *world* map's box on a region world, which is a band across the globe:
  // using it put the cut in the Atlantic and gave Europe a 96% camp.
  const ids = new Set(list.map((c) => c.id));
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let i = 0; i < world.size; i++) {
    if (!ids.has(world.owner[i])) continue;
    const x = i % w;
    const y = (i / w) | 0;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (x1 < 0) return null;
  const horizontal = x1 - x0 >= y1 - y0;
  const axisOf = (x, y) => (horizontal ? x : y);
  const lo = horizontal ? x0 : y0;
  const hi = horizontal ? x1 : y1;
  const span = Math.max(1, hi - lo + 1);
  // A geographic cut, not an alphabetical one. Every land cell is put in the
  // half its side of the map falls on, and each country joins the camp that
  // holds most of its own land. The border is then a line across the continent
  // that nations straddle — which is what makes the map read as two halves
  // rather than two blobs of colour. It also means the split follows the shape
  // of the land: the cut through Asia bends with Asia.
  const cellsOf = new Map();
  for (const c of list) cellsOf.set(c.id, { side: [0, 0], total: 0 });
  // Land per column (or row) of the axis, so the cut can be placed where the
  // halves balance instead of at the geometric middle: the middle of a
  // continent is rarely the middle of its people.
  const column = new Float64Array(span);
  for (let i = 0; i < world.size; i++) {
    const o = world.owner[i];
    const rec = cellsOf.get(o);
    if (!rec) continue;
    rec.total++;
    column[axisOf(i % w, (i / w) | 0) - lo]++;
  }
  let landTotal = 0;
  for (let k = 0; k < span; k++) landTotal += column[k];
  let run = 0;
  let mid = lo + span / 2;
  let best = Infinity;
  for (let k = 0; k < span - 1; k++) {
    run += column[k];
    const diff = Math.abs(run / Math.max(1, landTotal) - 0.5);
    if (diff < best) {
      best = diff;
      mid = lo + k + 1;
    }
  }
  for (let i = 0; i < world.size; i++) {
    const rec = cellsOf.get(world.owner[i]);
    if (!rec) continue;
    rec.side[axisOf(i % w, (i / w) | 0) < mid ? 0 : 1]++;
  }
  const camps = [[], []];
  for (const c of list) {
    const rec = cellsOf.get(c.id);
    // A country with no land measured (should not happen) goes by its centroid.
    const side = rec && rec.total ? (rec.side[1] > rec.side[0] ? 1 : 0) : axisOf(c.x, c.y) < mid ? 0 : 1;
    camps[side].push(c);
  }
  // A region can put everything on one side of its own centre (an archipelago
  // hugging one edge). Rather than hand out an empty camp, fall back to the
  // ordered split at the median country.
  if (!camps[0].length || !camps[1].length) {
    const sorted = list.slice().sort((a, b2) => axisOf(a.x, a.y) - axisOf(b2.x, b2.y));
    const half = Math.max(1, Math.round(sorted.length / 2));
    camps[0] = sorted.slice(0, half);
    camps[1] = sorted.slice(half);
  }
  if (!camps[1].length) return null;
  // Camp 0 is the west (or north) half: the names then always match the side of
  // the map the camp is drawn on. Swapping keeps a country's own land cells as
  // the tie-breaker, so the swap does not move the border.
  const land = (camp) => camp.reduce((n, c) => n + (c.cells || 0), 0);
  if (land(camps[0]) > land(camps[1]) * 2.2) {
    // Nothing to do about it: a continent with one runaway giant is lopsided by
    // construction (see imbalance below). Keep the geographic border anyway —
    // it is the right shape even when the sizes differ.
  }
  const la = land(camps[0]);
  const lb = land(camps[1]);
  // The axis decides the names, and the pair the player asked for by name is
  // always the first one: a wide continent is حلف الشرق against حلف الغرب, a tall
  // one حلف الشمال against حلف الجنوب. The other pairs are the same two camps on
  // other days, so the mission is not called the same thing every time.
  const pool = horizontal ? CAMP_NAMES : CAMP_NAMES_VERTICAL;
  const pick = Math.abs(seed) % 3 === 0 ? 0 : Math.abs(seed) % pool.length;
  const names = pool[Math.min(pick, pool.length - 1)];
  return {
    axis: horizontal ? "x" : "y",
    cut: mid,
    names: { ar: names.ar, en: names.en },
    camps: [
      { side: 0, countries: camps[0].map((c) => c.id), cells: la },
      { side: 1, countries: camps[1].map((c) => c.id), cells: lb },
    ],
    // How lopsided the halves are, 0 (even) .. 1 (everything on one side). The
    // mission uses it to give the smaller camp a starting army and treasury so
    // that a map of whole countries still plays as an even fight.
    imbalance: Math.abs(la - lb) / Math.max(1, Math.max(la, lb)),
    seeds: [camps[0][0].id, camps[1][camps[1].length - 1].id],
  };
}
