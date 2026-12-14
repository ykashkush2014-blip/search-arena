// Game simulation: nations, economy, front-line combat, strikes, diplomacy,
// victory conditions and serialisation. No DOM access in this file.
import { BALANCE, BUILDINGS, BUILDING_BY_KEY, ERAS, MAX_TECH, OPENING_TRUCE, RANKS, RESEARCH } from "./data.js";
import { t, tnum, getLang } from "./i18n.js";
import { gridToRle, rleToGrid } from "./world.js";
import { restoreCustomNation } from "./custom.js";
import { spawnRebelNation, cityName, usedCityNames, duelPeaceRefused, duelBuildingCap } from "./unrest.js";
import { cabinetEffects, payCabinet } from "./ministers.js";

// Log lines compose an Arabic sentence around a nation name. In English mode
// the name must come out in English too, or the feed reads "Russia أعلنت الحرب".
// `dispAr`/`dispEn` win when present: on a ranked client they hold the half's
// name as THIS player says it ("نصفك" for his own, "نصف الخصم" for the other),
// while `ar`/`en` stay neutral because the host's feed is written once and read
// by both players.
const natName = (n) =>
  (n &&
    (getLang() === "en"
      ? n.dispEn || n.en || n.ar
      : n.dispAr || n.ar || n.en)) ||
  "—";

// Relative strength of every nation, used by the online lobby screen.
export function powerSnapshot(game) {
  const rows = [];
  for (const n of game.nations.values()) {
    if (!n.alive) continue;
    rows.push({
      id: n.id,
      seat: n.seat,
      ar: n.ar,
      cells: n.cells,
      army: Math.round(n.army),
      cap: Math.round(n.cap || 0),
      gold: Math.round(n.gold),
      share: n.cells / Math.max(1, game.totalCells),
      buildings: n.buildings.length,
      wars: n.war.size,
    });
  }
  rows.sort((a, b) => (a.seat != null ? -1 : 1) - (b.seat != null ? -1 : 1) || b.share - a.share);
  return { time: game.time, rows, result: game.result };
}
import { Rng } from "./rng.js";

const B = BALANCE;
const ERA_ORDER = ["ancient", "medieval", "sail", "imperial", "modern"];
const RUIN = -2;
const OFFMAP = -3;

let uidCounter = 1;

const clampNum = (v, a, b) => (v < a ? a : v > b ? b : v);

// How long a revolt must last before the country is cut in two.
export const REVOLT_GRACE = 75;

// A "light" revolt: a protest, not a civil war. The street takes to the squares,
// stops working, and the state has to calm it down — but no land changes hands,
// so a player can be punished repeatedly without losing their country to a
// mechanic they did not understand yet. It fires when happiness has been under
// LIGHT_MOOD for LIGHT_AFTER seconds, i.e. "a few minutes", not instantly.
const LIGHT_MOOD = 30;
const LIGHT_AFTER = 120;
// Space between protests, so the country is not permanently on strike.
const LIGHT_GAP = 150;

export class Nation {
  constructor(def, isPlayer, world) {
    this.id = def.id;
    this.name = def.name;
    this.ar = def.ar;
    this.isPlayer = !!isPlayer;
    this.alive = true;
    this.cells = 0;
    this.army = 0;
    this.gold = 0;
    this.tech = { weapons: 0, defense: 0, logistics: 0, economy: 0, population: 0, artillery: 0 };
    this.research = 0;
    this.buildings = []; // {key, cell, level, cd}
    this.capital = def.startCell ?? -1;
    this.originalCells = 0;
    this.war = new Set();
    this.ally = new Set();
    // Nations this human has touched. Empty for bots; it is the switch that
    // allows an AI to fight back (see playerProvoked).
    this.provoked = new Set();
    this.peace = new Map(); // id -> timestamp (seconds)
    this.frontier = new Set();
    this.totalFront = 0;
    this.stats = { kills: 0, losses: 0, captures: 0, capitals: 0, strikes: 0, naval: 0 };
    this.ai = null;
    this.cooldown = 0;
    this.agg = null;
    // Custom nations: their strength as a permanent multiplier (1 = normal).
    this.power = def.power || 1;
    this.lastAttackAt = -99;
    this.pendingOffers = new Map(); // nation id -> {type:'ceasefire'|'alliance', at}
    this.relationsDirty = true;
    // --- the people ---
    // Happiness is 0..100 and it is not decoration: it scales production, it
    // can be spent to douse a revolt, and at zero the country splits in two.
    // The three policy lines are the player's levers (0..10 each):
    //   tax     — money now, grumbling later
    //   wages   — the workers' share of the take
    //   shopTax — money from the shops in the towns
    this.happiness = 62;
    this.tax = 4;
    this.wages = 5;
    this.shopTax = 4;
    this.revolt = null; // {nation, share, shareAt, shareArmy, startedAt} or null
    this.revoltCooldown = 0;
    this.rankTitle = 0; // 0..4, how the country thinks of its ruler
  }

  get era() {
    return this._era || "modern";
  }
}

class Attack {
  constructor(attacker, defender, troops, opts = {}) {
    this.id = uidCounter++;
    // Stable per-attack phase, so its arrow animation is out of step with the
    // neighbour's instead of every front pulsing in unison.
    this.seed = (uidCounter * 2.399) % (Math.PI * 2);
    this.attacker = attacker;
    this.defender = defender;
    this.troops = Math.max(1, Math.floor(troops));
    this.startTroops = this.troops;
    // Force the player explicitly ordered to this front (reinforcements add to
    // it; the automatic supply drip does not).
    this.ordered = this.troops;
    this.progress = 0;
    this.naval = !!opts.naval;
    this.landingAt = opts.landingAt ?? -1;
    this.landingTimer = opts.naval ? 1.6 : 0;
    this.fronts = [];
    this.frontTimer = 0;
    this.engaged = 0;
    this.ratio = 1;
    this.active = true;
    this.createdAt = 0;
  }
}

export class Game {
  constructor(opts) {
    this.world = opts.world;
    this.era = opts.era || "modern";
    this.eraIndex = Math.max(0, ERA_ORDER.indexOf(this.era));
    this.mode = opts.mode || "world";
    this.goal = opts.goal ?? 0.5;
    this.aiLevel = opts.aiLevel || "normal";
    this.rng = new Rng(opts.seed ?? Date.now());
    this.time = 0;
    this.paused = false;
    this.speed = 1;
    this.attacks = [];
    this.strikes = []; // missiles in flight
    this.explosions = [];
    this.feed = []; // event log for the HUD
    this.offers = []; // incoming diplomacy offers for the player
    this.result = null;
    this.startedAt = Date.now();
    this.attackFraction = 0.5; // player attack force slider (0.1..1)
    this.daily = opts.daily || null;
    // --- online lobby (multiplayer) ---
    this.onlineMode = opts.onlineMode || "normal"; // normal | coop | ffa
    this.lobby = opts.lobby || null;
    if (this.lobby && !this.lobby.owner) this.lobby.owner = null;
    this.onlinePhase = this.lobby ? "lobby" : "playing";
    this.seatOf = new Map(); // player id -> seat index (online only)
    this.mySeat = null; // local seat (client mirror / server host view)
    this.seatByNation = new Map(); // nation id -> seat index
    this.humanCount = opts.humanCount || 0;
    this.disconnected = new Set(); // seats whose client dropped (AI takes over)
    this.surrendered = new Set();
    this.eliminatedSeats = new Map(); // seat -> {by, at}
    this.melt = false; // player "army -> gold" toggle
    // ---- the people (see Nation.happiness) ----
    this.happinessOf = null; // cached Map<nationId, number> per substep
    this.revolts = []; // [{by, rebelId, at}] — for the HUD and the log
    this.pendingPeace = []; // duels: a peace that the warring sides refuse
    this.duel = opts.duel || null; // {region, rivalId, maxBuildings, ...}
    this.ceasefireUntil = 0;
    this.openedAt = 0;
    this.ownerVersion = 1;
    this.warVersion = 1;
    this.dirtyCells = [];
    this.xpTotal = 0;
    this.medals = new Set();
    this.stats = { attacks: 0, conquered: 0, lost: 0, built: 0 };

    this.nations = new Map();
    this.byId = [];
    this.buildNations(opts.playerId);
    this.buildIndex();
    this.computeAllFrontiers();
    for (const n of this.nations.values()) {
      n.originalCells = n.cells;
      this.refreshAgg(n);
    }
    for (const n of this.nations.values()) {
      const cap = this.capacityOf(n);
      n.army = Math.floor(cap * (n.isPlayer ? 0.45 : 0.5));
      if (opts.startGold && n.isPlayer) n.gold = opts.startGold;
      n.gold = n.isPlayer ? 1400 : 600;
    }
    if (opts.startBuildings && opts.playerId != null) {
      const p = this.nations.get(opts.playerId);
      if (p) {
        for (const key of opts.startBuildings) this.freeBuild(p, key, { paid: false });
      }
    }
    this.log(t("بدء المباراة: {n}", { n: this.nations.get(opts.playerId)?.en || this.nations.get(opts.playerId)?.ar || "—" }), "info");
    if (this.lobby) {
      this.log(t("مباراة أونلاين — {n} لاعبين", { n: tnum(this.lobby.seats.length) }), "good");
    }
  }

  // ------------------------------------------------------------ set-up ---

  buildNations(playerId) {
    const { world } = this;
    const active = world.playable();
    const ids = new Set(active.map((c) => c.id));
    const counts = new Int32Array(world.countries.length);
    for (let i = 0; i < world.size; i++) {
      const o = world.owner[i];
      if (o >= 0) counts[o]++;
    }
    for (const def of active) {
      if (counts[def.id] < 1) continue;
      const n = new Nation(def, def.id === playerId, world);
      n.cells = counts[def.id];
      n._era = this.era;
      n.def = def;
      const level = this.aiLevel;
      const skillMap = { easy: 0.55, normal: 0.8, hard: 1.0, brutal: 1.22 };
      const aggrMap = { easy: 0.5, normal: 0.78, hard: 1.05, brutal: 1.35 };
      // Bigger nations are a bit more patient; tiny ones are scrappy.
      const sizeFactor = Math.min(1.5, Math.max(0.55, Math.log10(n.cells + 10) / 2.2));
      n.ai = {
        aggression: aggrMap[level] * this.rng.range(0.75, 1.25),
        skill: skillMap[level] * this.rng.range(0.85, 1.15),
        buildRate: (level === "easy" ? 0.6 : level === "normal" ? 1 : level === "hard" ? 1.35 : 1.7),
        sizeFactor,
        nextThink: this.rng.range(0.4, 2.2),
        nextBuild: this.rng.range(1.5, 6),
        nextWar: this.rng.range(35, 95) / (0.6 + sizeFactor),
        nextPeace: this.rng.range(30, 120),
        nextDiplo: this.rng.range(20, 70),
        strikes: 0,
        target: -1,
        personality: this.rng.pick(["builder", "warlord", "trader", "opportunist"]),
      };
      if (n.cells < 6) {
        // A tiny nation used to be flagged "lite" and skipped entirely, so
        // micro-states froze forever. Slow them down instead of stopping them.
        n.ai.aggression *= 0.4;
        n.ai.buildRate *= 0.4;
        n.ai.nextThink = Math.max(n.ai.nextThink, 2.5);
      }
      if (this.lobby) {
        const seat = this.lobby.seats.find((s2) => s2.nationId === n.id);
        if (seat) {
          n.seat = seat.id;
          n.isPlayer = true;
          n.ai = null;
          this.humanCount++;
          this.seatByNation.set(n.id, seat.id);
        } else {
          n.seat = null;
          n.isPlayer = false;
        }
      } else if (n.isPlayer) {
        n.seat = 0;
        this.seatByNation.set(n.id, 0);
        this.humanCount = 1;
      }
      this.nations.set(n.id, n);
      this.byId[n.id] = n;
    }
    // Capitals near centroid.
    for (const n of this.nations.values()) {
      const c = world.capitalCandidate(n.id);
      n.capital = c;
    }
  }

  // A nation object for a country that was added to the world after the match
  // started (a rebellion, a partition). Everything else in the simulation looks
  // a nation up by id, so this is all it takes for the rebels to be real.
  addNationFromDef(def) {
    const n = new Nation(def, false, this.world);
    n._era = this.era;
    n.def = def;
    n.cells = 0;
    n.capital = this.world.capitalCandidate(def.id);
    this.nations.set(n.id, n);
    this.byId[n.id] = n;
    return n;
  }

  buildIndex() {
    const { world } = this;
    this.owners = world.owner; // mutated in place
    this.totalCells = 0;
    for (const n of this.nations.values()) this.totalCells += n.cells;
    this.idsByCellOwner = null;
  }

  computeAllFrontiers() {
    const { world, owners } = this;
    for (const n of this.nations.values()) {
      n.frontier.clear();
      n._pair = new Map();
      n._byDef = new Map();
    }
    for (let i = 0; i < world.size; i++) {
      const o = owners[i];
      if (o < 0) continue;
      const n = this.nations.get(o);
      if (!n) continue;
      this.updatePair(n, i);
    }
    for (const n of this.nations.values()) n.totalFront = n.frontier.size;
  }



  // ------------------------------------------------------------- helpers ---

  player() {
    // Which human this page is.
    //
    // In a single-player game there is exactly one `isPlayer`, so "the first one"
    // is unambiguous. In a ranked match BOTH seats are human on the host's own
    // simulation, so `find(n => n.isPlayer)` returned whichever nation happened
    // to come first in the map — which is frequently the opponent. Every screen
    // built on `game.player()` then described the wrong empire: the attack sheet
    // excluded the opponent and offered the player himself as the target, and the
    // adjacency test ran from the opponent's borders, so a war fought along a
    // shared frontier was reported as "not on your border — build a port".
    //
    // A seat index settles it: `mySeat` is set by the room for the host (0) and
    // by the mirror for the guest (1). Only fall back to "the first human" when
    // there is no seat to go by.
    if (this.mySeat != null) {
      const own = this.nationOfSeat(this.mySeat);
      if (own) return own;
    }
    return [...this.nations.values()].find((n) => n.isPlayer) || null;
  }

  // Every human seat, in single-player and online alike. `player()` returns
  // just the first one, which is what the offline HUD and camera want; AI
  // diplomacy has to treat *all* human seats as protected.
  humans() {
    return [...this.nations.values()].filter((n) => n.isPlayer);
  }

  // Online: the nation owned by a given seat (null if knocked out).
  nationOfSeat(seat) {
    return [...this.nations.values()].find((n) => n.seat === seat) || null;
  }

  isHuman(n) {
    return !!(n && n.isPlayer);
  }

  get nationList() {
    return [...this.nations.values()];
  }

  log(text, kind = "info", extra = {}) {
    this.feed.unshift({ text, kind, t: this.time, ...extra });
    if (this.feed.length > 90) this.feed.length = 90;
  }

  rel(a, b) {
    if (!a || !b) return "neutral";
    if (a.ally.has(b.id)) return "ally";
    if (a.war.has(b.id)) return "war";
    const until = a.peace.get(b.id) || 0;
    if (until > this.time) return "peace";
    return "neutral";
  }

  relationLabel(a, b) {
    const r = this.rel(a, b);
    return { ally: t("حليف"), war: t("حرب"), peace: t("هدنة"), neutral: t("محايد") }[r];
  }

  capacityOf(n) {
    const cities = n.agg ? n.agg.city : 0;
    // Cities give diminishing returns past the tenth one, so the army cap
    // follows land more than building spam.
    const cityCap = cities <= 10 ? cities * B.capPerCity : 10 * B.capPerCity + (cities - 10) * B.capPerCity * 0.4;
    const land = Math.sqrt(n.cells) * B.capPerSqrt + n.cells * B.capPerCell;
    // A player-made nation's strength is a standing advantage, not just a
    // starting bonus: the whole point of setting it is to play a strong or a
    // scrappy country, and a slider that stops mattering after a minute would
    // be a lie. 0.85× at "very weak" to 1.5× at "very strong".
    const power = n.power || 1;
    return Math.floor((B.baseCap + cityCap + land) * power *
      (1 + n.tech.logistics * 0.12) * (1 + n.tech.population * 0.1));
  }

  // ------------------------------------------------------------- the people ---
  //
  // One number drives a lot: happiness. It is quoted from the three policy
  // lines (tax, wages, shop tax) every simulation step, then spent:
  //
  //   • production  — resourceRate() and troopRate() multiply by it, so a
  //                   country that squeezes its people earns more for a while
  //                   and less once they stop working;
  //   • revolt      — at zero the people rise: the country is renamed
  //                   "<name> الحرة", half its land and a share of its army go
  //                   to the rebels, and the rebels take the field;
  //   • partition   — a revolt that is still alive after the grace period
  //                   splits the country: the rebels' half becomes its own
  //                   nation for good.
  //
  // Costs and gains are tuned so the middle of every slider is comfortable and
  // both extremes are a decision, not a free win (see balanceOf).
  balanceOf(n) {
    const tax = n.tax ?? 4;
    const wages = n.wages ?? 5;
    const shop = n.shopTax ?? 4;
    // Gold: the tax line fills the treasury (+55% at 10) and the wage line
    // empties it. Cutting wages is a real lever, not a rounding error: at the
    // bottom of the wage slider the state keeps ~18% more of everything it
    // earns, at the top it hands ~18% back. Both choices show up in the same
    // panel, so "خفض الأجور يزيد الفلوس" is something the player can see.
    const gold = 1 + tax * 0.055 - (wages - 5) * 0.036;
    // Worker happiness: wages buy it, both taxes cost it. Centred so the
    // defaults (4 / 5 / 4) read ~ +2, i.e. the country is content to start.
    // ...and wages are the price of a quiet street. A full wage cut costs 37
    // points of mood (enough to reach zero on its own from the default), a full
    // raise buys 37. Cutting wages to fund an army is the trade the game is
    // about: more gold now, a rebellion a minute later.
    const mood = (wages - 5) * 7.5 - (tax - 4) * 9 - (shop - 4) * 3.2;
    // Jobs: the shops pay the treasury and keep the towns busy.
    const shops = 1 + shop * 0.03;
    // Armed forces obey a country that is not starving: a miserable army
    // fights worse and a happy one a little better.
    const morale = 0.78 + (Math.max(0, Math.min(100, n.happiness ?? 62)) / 100) * 0.34;
    return { gold, mood, shops, morale };
  }

  // Where happiness settles for the current policy, ignoring the hit of a
  // running revolt. The HUD shows this as the "target" so the player can see
  // where a slider is taking them before they get there.
  driftTarget(n) {
    const b = this.balanceOf(n);
    // A cabinet's mood cost is part of the policy line: the economic minister's
    // money comes out of the people, so his bonus must show up here or the
    // happiness panel would lie about where the country is heading.
    const cabinetMood = cabinetEffects(n.cabinet).mood;
    const base = 62 + b.mood + cabinetMood - (n.revolt ? 30 : 0) - Math.max(0, 3 - (n.tech?.economy || 0)) * 1.5;
    return Math.max(0, Math.min(100, base));
  }

  // Happiness moves toward its target at 6 points a second when falling and 3
  // when rising: a slider is a decision that plays out over half a minute, not
  // an instant switch. At the bottom of a slider the wait is the point — the
  // player has time to fix it before the country snaps, and time to watch it go
  // wrong if they do not.
  stepHappiness(n, dt) {
    if (n.revoltCooldown > 0) n.revoltCooldown = Math.max(0, n.revoltCooldown - dt);
    const target = this.driftTarget(n);
    const cur = n.happiness ?? 62;
    // A failed push at zero must not leave the country pinned to the floor:
    // nudge it off the bottom so the next attempt can actually happen.
    if (cur <= 0.2 && target > cur) n.happiness = 0.4;
    // A country already sitting where its policy is pushing it still has to be
    // able to rise: this used to return early at zero, so once a fleet of
    // sliders had pinned a nation to the floor it never revolted again — the
    // tyrant was safe exactly where the game says they should not be.
    if (cur === target) {
      if ((n.happiness ?? 0) <= 0.1 && !n.revolt && (n.revoltCooldown || 0) <= 0) this.startRevolt(n);
      return;
    }
    // How fast a country changes its mood. Slow enough that a slider is a
    // decision with a consequence a few seconds later (not an instant switch),
    // fast enough that the player sees cause and effect inside one fight: the
    // bottom of every slider is a revolt in about half a minute.
    const rate = target < cur ? 6 : 3; // misery spreads faster than trust
    const next = cur + clampNum(target - cur, -rate * dt, rate * dt);
    n.happiness = Math.round(clampNum(next, 0, 100) * 10) / 10;
    // Grievance: how long the country has been miserable, 0..1. The rebellion
    // draws its soldiers from the player's own army, and this is what scales the
    // share — a people squeezed for a minute turn more men than one squeezed for
    // five seconds. It is also what the HUD reads to warn before the fall.
    const g = n.grievance || 0;
    if (n.happiness < 42) n.grievance = Math.min(1, g + dt / 45);
    else if (n.happiness > 58) n.grievance = Math.max(0, g - dt / 60);
    this.stepLightRevolt(n, dt);
    if (n.happiness <= 0.1 && !n.revolt && (n.revoltCooldown || 0) <= 0) this.startRevolt(n);
  }

  // The middle of the scale, between "grumbling" and "civil war". Happiness
  // below LIGHT_MOOD for LIGHT_AFTER seconds provokes a *light* revolt: a strike
  // that costs money and freezes building for a while, with a banner the player
  // can answer (pay the wages, or ride it out). It never splits the country,
  // and it can happen again and again — the point is a punishment the player
  // can recover from, unlike the full revolution at zero happiness.
  stepLightRevolt(n, dt) {
    if (!n || !n.alive) return;
    if (n.protestLeft > 0) {
      n.protestLeft = Math.max(0, n.protestLeft - dt);
      if (n.protestLeft === 0) {
        n.protestCooldown = LIGHT_GAP;
        this.log(t("🛠️ عاد العمال في {n} إلى العمل — لكن الغضب باقٍ", { n: natName(n) }), "info", { nation: n.id });
      }
      return;
    }
    if (n.revolt) {
      // A full revolution supersedes any protest: the barricades are already up.
      n.protestUnder = 0;
      return;
    }
    if (n.happiness >= LIGHT_MOOD) {
      // Recovering above the line clears the clock, so a short dip is harmless.
      n.protestUnder = 0;
      return;
    }
    if ((n.protestCooldown || 0) > 0) {
      n.protestCooldown = Math.max(0, n.protestCooldown - dt);
      return;
    }
    n.protestUnder = (n.protestUnder || 0) + dt;
    if (n.protestUnder < LIGHT_AFTER) return;
    this.startProtest(n);
  }

  // A light revolt: the street stops. Production drops (the strike multiplier in
  // productionMult), building is frozen for the duration, and the log/banner
  // says why. No land changes hands and no army mutinies: the land-taking
  // revolution is the zero-happiness event, this is the warning shot.
  startProtest(n) {
    if (!n || !n.alive || n.revolt) return false;
    n.protestUnder = 0;
    // Duration: a short strike for a country just under the line, a long one
    // for a country pinned near zero. `Math.max(0, …)` is not decoration — a
    // nation at 62% (a probe, or a modded save) produced a *negative* duration,
    // which the step then read as "already over" and the strike never showed.
    const below = Math.max(0, LIGHT_MOOD - (n.happiness ?? LIGHT_MOOD));
    n.protestLeft = 30 + Math.round(Math.min(60, below * 2.4));
    n.protestCount = (n.protestCount || 0) + 1;
    // The shops shut and the docks slow: a visible dent, not a catastrophe.
    n.protestSeverity = Math.max(0.25, Math.min(0.6, 0.25 + below / 60));
    this.log(t("✊ إضراب في {n}: الشعب غاضب ({m}%) — الأجور متأخرة والإنتاج متوقف جزئيًا", {
      n: natName(n), m: n.happiness ?? 0,
    }), "bad", { nation: n.id });
    this.onProtest?.(n);
    return true;
  }

  // End a protest early: the player paid the wages (calmPeople) or the mood
  // recovered. Kept separate so the UI can say "المصنع فتح" only once.
  endProtest(n, why) {
    if (!n || !(n.protestLeft > 0)) return false;
    n.protestLeft = 0;
    n.protestCooldown = LIGHT_GAP;
    n.protestUnder = 0;
    if (why === "paid") {
      this.log(t("🤝 دفعت أجور العمال في {n} — عادوا إلى العمل", { n: natName(n) }), "good", { nation: n.id });
    }
    return true;
  }

  // A revolution: the people take a share of the land and of the army. The
  // share is the size of the grievance — a country at zero is half gone. The
  // player keeps the other half and, crucially, keeps the crown: winning the
  // civil war ends the revolt (see checkRevoltOutcome).
  startRevolt(n) {
    if (!n || !n.alive || n.revolt) return null;
    n.happiness = 0;
    // You cannot revolt against an empire you can see the edge of, but a
    // country of a single cell has nothing to split.
    if (n.cells < 40) {
      n.revoltCooldown = 45;
      n.happiness = 6;
      return null;
    }
    // A country already at zero is as angry as it gets, so the share is fixed
    // by how much of the army the people can turn rather than by the mood
    // number at the instant of the revolt (which is always 0 here).
    const shareAt = 0.46;
    // The army itself splits, and the rebels get the bigger half: a country of
    // 50,000 soldiers rises with ~30,000 under the rebellion and ~20,000 left
    // to the crown. Most of the soldiers are the people, not the palace guard.
    const armyShare = 0.6;
    const rebel = spawnRebelNation(this, n, { shareAt, armyShare });
    if (!rebel) return null;
    const entry = { by: n.id, rebelId: rebel.id, at: this.time };
    n.revolt = { ...entry, share: shareAt, shareArmy: armyShare, startedAt: this.time };
    n.revoltCount = (n.revoltCount || 0) + 1;
    this.revolts.push(entry);
    n.revoltCooldown = 90;
    n.protestLeft = 0;
    this.declareWar(rebel, n, true);
    this.declareWar(n, rebel, true);
    this.log(t("🔥 الثورة! {n} انتفض شعبها — {x} الحرة عليها", { n: natName(n), x: natName(rebel) }), "bad", {
      nation: n.id,
    });
    this.onRevolt?.(n, rebel);
    return rebel;
  }

  // Revolts end two ways: the crown wins the civil war, or the rebels hold on
  // for the whole grace period and the country is cut in two for good.
  // The crown's own goal during a civil war: hold the capital and keep more than
  // a third of the country. Doing that for the grace period is a win too.
  checkRevoltOutcome(n) {
    if (!n.revolt || !n.alive) return;
    const rebel = this.byId[n.revolt.rebelId];
    if (!rebel || !rebel.alive) {
      // crushed: the people go quiet for a while, out of exhaustion
      n.revolt = null;
      n.revoltCooldown = 150;
      n.happiness = Math.max(n.happiness, 34);
      n.grievance = 0;
      this.log(t("✅ سُحقت الثورة في {n} — الشعب هدأ", { n: natName(n) }), "good", { nation: n.id });
      this.onRevoltEnd?.(n, "crushed");
      return;
    }
    // Pleasing the people is the other way out — and it has to be a real one.
    // Once the mood is back to content, the rebellion dissolves and every cell
    // the rebels took returns to the crown. Otherwise the player would calm the
    // street and still be left with a grey, unowned country in the middle of
    // their own territory, which is what the map looked like before this.
    if ((n.happiness ?? 0) >= 48) {
      const land = Math.round(rebel.cells);
      this.absorbRebels(n, rebel);
      this.log(t("🕊️ {x} ألقى السلاح وعادت الأرض إلى {n} — الشعب راضٍ", { n: natName(n), x: natName(rebel) }), "good", {
        nation: n.id,
      });
      this.onRevoltEnd?.(n, "appeased", land);
      return;
    }
    const elapsed = this.time - n.revolt.startedAt;
    if (elapsed < REVOLT_GRACE) return;
    // The country divides. The rebels keep what they hold and stop being
    // rebels: from now on it is an ordinary rival on the map.
    n.revolt = null;
    // Revolutions are not once-per-country. After a split the crown has lost
    // half its land and its army and is *more* fragile, not less: the wait is
    // short enough that a player who keeps squeezing the people sees it again.
    n.revoltCooldown = 70;
    n.happiness = Math.max(n.happiness, 22);
    n.grievance = 0;
    n.revoltCount = (n.revoltCount || 0) + 1;
    rebel.rebel = false;
    rebel.alive = true;
    this.log(t("⚔️ انقسمت {n} — {x} انتزعت استقلالها", { n: natName(n), x: natName(rebel) }), "bad", { nation: n.id });
    this.onRevoltEnd?.(n, "split");
  }

  // Peace with a rebellion is allowed (the diplomacy code will let a ceasefire
  // through), but it never ends the rebellion: a truce only stops the shooting.
  // The land still comes home when the people are content again, or the country
  // still splits when the grace period runs out. This is what keeps a peace deal
  // from turning a civil war into a silent, permanent grey hole on the map.
  // Hand every rebel-held cell back to the crown, quietly: owners change, the
  // rebel nation is retired, the revolt is over. Used when appeasement wins.
  absorbRebels(n, rebel) {
    const ids = [];
    for (let i = 0; i < this.owners.length; i++) if (this.owners[i] === rebel.id) ids.push(i);
    // The land goes home, whatever the capture rules would say about it: this is
    // a reconciliation, not a conquest. setOwner is skipped because it can
    // destroy buildings (a random 50% chance per cell) and count capitals as
    // captured — a forgiving peace must not quietly burn the country down.
    for (const i of ids) {
      const prev = this.owners[i];
      this.owners[i] = n.id;
      const rn = this.byId[prev];
      if (rn) rn.cells--;
      n.cells++;
      if (!this.dirtyCells) this.dirtyCells = [];
      this.dirtyCells.push(i);
    }
    this.ownerVersion = (this.ownerVersion || 0) + 1;
    n.revolt = null;
    n.revoltCooldown = 120;
    n.grievance = 0;
    n.happiness = Math.max(n.happiness ?? 0, 55);
    rebel.alive = false;
    rebel.rebel = false;
    n.war.delete(rebel.id);
    rebel.war.delete(n.id);
    this.warVersion = (this.warVersion || 0) + 1;
    this.refreshAgg(n);
    this.refreshAgg(rebel);
    this.computeAllFrontiers();
    return ids.length;
  }

  // What it costs to calm the street down by force (paying the wages due). The
  // price is in gold and grows with how angry the country is, so a rich empire
  // can buy itself out of a crisis it caused.
  calmCost(n) {
    const anger = 100 - Math.max(0, Math.min(100, n.happiness ?? 62));
    return Math.round((260 + n.cells * 0.55) * (0.55 + anger / 100));
  }

  // Pay it: happiness jumps, the revolt loses its opening momentum (it keeps
  // its land — this is appeasement, not a victory).
  calmPeople(n) {
    if (!n) return t("لا شيء لتهدئته");
    const cost = this.calmCost(n);
    if (n.gold < cost) return t("الذهب غير كافٍ");
    n.gold -= cost;
    n.happiness = Math.min(100, (n.happiness ?? 0) + 26);
    // Paying the wages also ends a plain strike.
    if (n.protestLeft > 0) this.endProtest(n, "paid");
    if (n.revolt) {
      // Paying the wages is the peaceful way out of a civil war: the rebels
      // lose their reason to fight, so a large part of their army goes home and
      // the crown gets the credit. Without this the only way out of a revolt
      // was a war the player may not be able to win — a softlock.
      const rebel = this.byId[n.revolt.rebelId];
      if (rebel && rebel.alive) {
        const desert = Math.max(1, Math.floor(rebel.army * 0.3));
        rebel.army = Math.max(1, rebel.army - desert);
        n.happiness = Math.min(100, n.happiness + 8);
      }
      n.revoltCooldown = Math.max(n.revoltCooldown, 40);
    }
    this.log(t("🕊️ حكومة {n} دفعت الأجور — الشعب هدأ", { n: natName(n) }), "good", { nation: n.id });
    return null;
  }

  // How strongly the people's mood bites on the economy, 0.45..1.3.
  productionMult(n) {
    const h = Math.max(0, Math.min(100, n.happiness ?? 62));
    let m = 0.45 + (h / 100) * 0.85;
    // A strike in progress: the shops are shut, the docks idle.
    if (n.protestLeft > 0) m *= 0.55;
    return m;
  }

  // Recompute cached building stats after any build/upgrade/destroy.
  refreshAgg(n) {
    const agg = {
      city: 0, factory: 0, lab: 0, port: 0, base: 0, bunker: 0, silo: 0, aa: 0,
      byKey: {},
    };
    for (const b of n.buildings) {
      if (!BUILDING_BY_KEY[b.key]) continue;
      agg[b.key] += b.level;
      (agg.byKey[b.key] ||= []).push(b);
    }
    n.agg = agg;
    n.cap = this.capacityOf(n);
  }

  buildingCost(key, level) {
    const def = BUILDING_BY_KEY[key];
    const eraMult = (ERAS[this.era] || ERAS.modern).costMult;
    return Math.round(def.cost * eraMult * Math.pow(1.62, level - 1));
  }

  // What the *next* one of this kind actually costs the player. Every building
  // already owned of the same type makes the next one dearer, so a row of ten
  // factories is a real commitment rather than ten copies of the same cheap
  // card. Level upgrades keep their own exponential curve (buildingCost).
  buildPrice(n, key, level = 1) {
    const base = this.buildingCost(key, level);
    if (!n || !n.buildings) return base;
    const owned = this.countBuilding(n, key);
    if (!owned) return base;
    const step = (BALANCE && BALANCE.buildPriceStep) || 0.18;
    return Math.round(base * Math.pow(1 + step, owned));
  }

  // How many of a type a nation has, capped so the price cannot explode for an
  // empire that has been building for an hour.
  countBuilding(n, key) {
    let c = 0;
    for (const b of n.buildings) if (b.key === key) c++;
    return c;
  }

  // Percentage the next copy costs above the base card price — the HUD shows
  // this so the escalation is visible rather than mysterious.
  buildInflation(n, key) {
    const base = this.buildingCost(key, 1);
    const now = this.buildPrice(n, key, 1);
    return Math.max(0, Math.round((now / Math.max(1, base) - 1) * 100));
  }

  resourceRate(n) {
    const agg = n.agg || { factory: 0, port: 0, lab: 0 };
    const economy = n.tech.economy || 0;
    // The people produce: the policy lines and their mood are a multiplier on
    // everything the country earns, not a separate number in a panel. Push the
    // tax line and the treasury fills faster — until the street pushes back.
    const pol = this.balanceOf(n);
    const mood = this.productionMult(n);
    // Towns are where the shops are: each city also pays its share of shop tax.
    const shops = (agg.city || 0) * 0.5 * pol.shops * (n.cells > 0 ? 1 : 0);
    // The economic minister's effect lands here, on the one number the economy
    // panel shows: a good treasurer is visible as a moving income line, not as a
    // footnote.
    const cabinet = cabinetEffects(n.cabinet);
    const gold = (B.baseGoldRate + agg.factory * B.goldPerFactory + (agg.port || 0) * B.portGold +
      shops + n.cells * B.goldPerCell * 0.4) * (1 + economy * 0.12) * (n.power || 1) *
      pol.gold * mood * cabinet.income;
    const research = (0.35 + (agg.lab || 0) * 0.55) * (1 + (n.ai ? n.ai.skill : 1) * 0.1) * mood;
    return { gold, research };
  }

  // How much of its own recruitment a nation can still manage during a duel.
  //
  // 1.0 while it holds its half; falling with the land it has lost, floored so a
  // rump state still mans a border. Ranked only — an ordinary game keeps the
  // national recruitment rate it was tuned with.
  arenaUnderSiege(n) {
    if (!this.arena || !n) return 1;
    // Which index in `arenaRule.start` this nation's half is. `duelSide` is the
    // camp (1 or 2); the camps are stored host-half first, so side 2 is index 1.
    // If the side is unknown, the larger of the two is the safe assumption: it can
    // only under-throttle, never starve a player for being on the other half.
    const start = this.arenaRule && this.arenaRule.start;
    if (!start || !(start[0] > 0)) return 1;
    const idx = n.duelSide === 2 ? 1 : n.duelSide === 1 ? 0 : start[1] > start[0] ? 1 : 0;
    const share = start[idx] || start[0];
    const held = Math.max(0, Math.min(1, n.cells / share));
    // Recruiting follows the country, not the ruin of it: at 100% of its half a
    // nation raises men at the normal duel rate, at half its land at ~55%, and at
    // a quarter or less at a third. This is what stops a half that is being overrun
    // from replacing its losses faster than the front can spend them, which is the
    // starvation measured as a capture rate decaying 201 -> 117 cells/s.
    return Math.max(0.3, Math.min(1, held * 1.05));
  }

  troopRate(n) {
    const agg = n.agg || { base: 0 };
    const cap = this.capacityOf(n);
    const fill = Math.max(0, 1 - n.army / Math.max(1, cap));
    const eraMult = (ERAS[this.era] || ERAS.modern).armyMult;
    const base = (B.baseTroopRate + (agg.base || 0) * B.troopRatePerBase) * (0.35 + 0.85 * fill);
    const skill = n.ai ? n.ai.skill : 1;
    // An army is made of people too: recruits arrive slowly in a country at
    // war with itself and quickly in one that is content.
    const morale = this.balanceOf(n).morale;
    const cabinet = cabinetEffects(n.cabinet);
    // A ranked duel is not a country at war: both sides are a whole half of a
    // continent with a single shared front, and there is nowhere else to raise an
    // army. Measured on the shipped build, a full offensive drained a 114 000-man
    // reserve in 45 seconds while the replacement rate was 760–1 090 soldiers a
    // second — refilling the same army takes 231 seconds. The front therefore bled
    // out to a third of its strength and the capture rate visibly fell from 177
    // cells/s to 80 within a minute, which is what "the conquest is slow and not
    // smooth" describes: not a slow simulation, but an offensive that starves.
    //
    // Ordinary matches keep the base rate: there a small country's 760/s against a
    // 20 000 cap is correct pacing, and a raid on the human is meant to spend
    // itself.
    const duelRecruit = this.arena ? B.arenaRecruitMult : 1;
    return base * (1 + n.tech.population * 0.1) * eraMult * (n.isPlayer ? 1 : 0.92 + skill * 0.18) * (n.power || 1) * morale * cabinet.recruit * duelRecruit;
  }

  attackMult(n) {
    const era = (ERAS[this.era] || ERAS.modern).armyMult;
    // The military minister is the difference between a general and a clerk: he
    // is the reason hiring one changes the outcome of a battle rather than just
    // a line in a panel.
    const cabinet = cabinetEffects(n.cabinet);
    return (1 + n.tech.weapons * 0.1) * era * (n.isPlayer ? 1.02 : 0.94 + (n.ai ? n.ai.skill : 1) * 0.1) * cabinet.attack;
  }

  defenseMult(n, cell) {
    const era = (ERAS[this.era] || ERAS.modern).armyMult;
    let m = (1 + n.tech.defense * 0.09) * era;
    // Alliances are a defensive pact: +18% defence per living ally (max 2).
    m *= 1 + Math.min(2, this.allyCount(n)) * 0.18;
    // A cabinet's defence bonus is expressed as *less damage taken*, and the
    // combat model reads a larger multiplier as "harder to take", so the two are
    // inverses. Kept explicit: mixing the two directions is how a bonus silently
    // becomes a penalty.
    m *= 1 / cabinetEffects(n.cabinet).defense;
    if (cell != null && this.bunkerCover(n, cell)) m *= 1.35;
    return m;
  }

  bunkerCover(n, cell) {
    const list = n.agg && n.agg.byKey && n.agg.byKey.bunker;
    if (!list || !list.length) return 0;
    const { world } = this;
    const x = cell % world.w;
    const y = (cell / world.w) | 0;
    for (const b of list) {
      const bx = b.cell % world.w;
      const by = (b.cell / world.w) | 0;
      const r = 5 + b.level * 2;
      if ((bx - x) ** 2 + (by - y) ** 2 <= r * r) return 1;
    }
    return 0;
  }

  // ------------------------------------------------------------ ownership ---

  setOwner(cell, newOwner, opts = {}) {
    const { world, owners } = this;
    const old = owners[cell];
    if (old === newOwner) return;
    if (opts.noRuinCheck === undefined && newOwner >= 0 && old === RUIN) {
      // reclaiming a ruin is allowed
    }
    if (old >= 0) {
      const prev = this.byId[old];
      if (prev) {
        prev.cells--;
        // A human is not eliminated by losing the last cell of the *slice* that
        // happens to be counted here — that is how an idle player vanished at
        // 1051 cells in a 1205-cell nation. Their real land is counted below,
        // after the ownership change, so the knockout check happens there.
        if (prev.cells <= 0) {
          if (prev.isPlayer) {
            // Count the human's land before deciding they are gone. The
            // incremental counter can read 0 while they still hold hundreds of
            // cells; a knockout is too expensive to leave to a counter.
            const real = this.countOwnedCells(prev);
            if (real > 0) {
              prev.cells = real;
            } else if (!this.cheapExitGuard(prev, newOwner)) {
              this.eliminate(prev, newOwner >= 0 ? newOwner : -1);
            } else {
              prev.cells = 1;
            }
          } else {
            this.eliminate(prev, newOwner >= 0 ? newOwner : -1);
          }
        }
      }
    }
    owners[cell] = newOwner;
    if (!this.ruins) this.ruins = new Set();
    if (newOwner === RUIN) this.ruins.add(cell);
    else this.ruins.delete(cell);
    this.ownerVersion = (this.ownerVersion || 0) + 1;
    if (!this.dirtyCells) this.dirtyCells = [];
    this.dirtyCells.push(cell);
    if (this.dirtyCells.length > 9000) {
      // too many changes to track individually: ask the renderer for a full pass
      this.dirtyCells.length = 0;
      this.fullRepaint = (this.fullRepaint || 0) + 1;
    }
    if (newOwner >= 0) {
      const n = this.byId[newOwner];
      n.cells++;
      // transfer buildings standing on the captured cell
      const prevOwner = old >= 0 ? this.byId[old] : null;
      if (prevOwner) {
        for (let k = prevOwner.buildings.length - 1; k >= 0; k--) {
          const b = prevOwner.buildings[k];
          if (b.cell === cell) {
            if (this.rng.chance(0.5)) {
              prevOwner.buildings.splice(k, 1);
            } else {
              prevOwner.buildings.splice(k, 1);
              b.level = Math.max(1, b.level - 1);
              n.buildings.push(b);
              this.refreshAgg(n);
            }
          }
        }
        if (prevOwner.capital === cell && !prevOwner.isPlayer) prevOwner.capital = -1;
        if (prevOwner.capital === cell) {
          // capital lost: big army hit
          const lost = Math.floor(prevOwner.army * B.capitalArmyLoss);
          prevOwner.army = Math.max(0, prevOwner.army - lost);
          this.log(t("سقطت عاصمة {n}! خسر {lost} جندي", { n: prevOwner.en || prevOwner.ar, lost: tnum(lost) }), "bad", {
            nation: prevOwner.id,
          });
          n.stats.capitals++;
          this.checkMedal("capital_capture");
        }
      }
    }
    // frontier bookkeeping (cells + their cached border pairs)
    this.refreshPairsAround(cell);
  }

  // How many cells this nation really owns, counted from the grid.
  countOwnedCells(n) {
    let c = 0;
    const owners = this.owners;
    for (let i = 0; i < owners.length; i++) if (owners[i] === n.id) c++;
    return c;
  }

  // No human loses the match inside the opening minutes, whatever the counters
  // say.
  cheapExitGuard(n, by) {
    if (!n.isPlayer) return false;
    const elapsed = this.time - (this.openedAt || 0);
    return elapsed < 180;
  }

  eliminate(n, by) {
    if (!n.alive) return;
    // Never finish off a player who has not taken a single country yet. They
    // keep a last redoubt instead of being knocked out of a game they had not
    // started playing; the protection lifts the moment they capture anything.
    if (n.isPlayer && (n.stats.captures || 0) === 0 && this.playerProtectedFrom(n, this.byId[by] || n)) {
      n.cells = Math.max(1, n.cells);
      n.alive = true;
      if (!n.redoubted) {
        n.redoubted = true;
        this.log(t("نجت عاصمتك — بقي لك معقل أخير"), "info");
      }
      return;
    }
    n.alive = false;
    n.cells = 0;
    n.army = 0;
    for (const [id, other] of this.nations) {
      other.war.delete(id);
      other.ally.delete(id);
    }
    this.attacks = this.attacks.filter((a) => a.attacker !== n && a.defender !== n);
    if (n.seat != null) {
      this.surrendered.add(n.seat);
      n.isPlayer = false;
      n.ai = null;
      this.log(`تم احتلال ${natName(n)} — خرج صاحبها من اللعبة`, "bad", { seat: n.seat });
      if (this.lobby) this.checkOnlineEnd();
      return;
    }
    if (n.isPlayer) {
      this.finish("lose");
      this.log(t("سقطت دولتك… انتهت الحملة"), "bad");
    } else {
      this.log(`تم احتلال ${natName(n)} بالكامل`, "good", { nation: n.id, conquered: n.id });
      this.stats.conquered++;
      if (by != null && this.byId[by]) {
        this.byId[by].stats.captures++;
        this.awardXP(40, this.byId[by]);
      }
      if (this.mode === "history" || this.mode === "daily") {
        // nothing special; goal progress is land based
      }
      // A nation can die with cells still pointing at its id (a rebellion that
      // is absorbed, an elimination that races a capture). Those cells are what
      // show up as grey, ownerless land in the middle of a country, so they are
      // handed back to the ground they came from instead of being abandoned.
      this.reclaimOrphans(n.id);
      this.checkGoal();
    }
  }

  // Hand every cell still owned by `id` back to the land under it. Called when
  // a nation stops existing: a country's territory must never be grey.
  reclaimOrphans(id) {
    if (!this.world || !this.world.origin) return 0;
    const owners = this.owners;
    let n = 0;
    const back = new Map();
    for (let i = 0; i < owners.length; i++) {
      if (owners[i] !== id) continue;
      const origin = this.world.origin[i];
      const to = origin >= 0 && origin !== id && this.byId[origin] && this.byId[origin].alive ? origin : -2;
      back.set(i, to);
      n++;
    }
    for (const [cell, to] of back) {
      owners[cell] = to;
      const dest = to >= 0 ? this.byId[to] : null;
      if (dest) dest.cells++;
      if (!this.dirtyCells) this.dirtyCells = [];
      this.dirtyCells.push(cell);
    }
    if (back.size) {
      this.ownerVersion = (this.ownerVersion || 0) + 1;
      this.computeAllFrontiers?.();
    }
    return n;
  }

  // ---------------------------------------------------------------- build ---

  canBuild(n, key, cell) {
    if (!n.alive) return t("دولتك سقطت");
    // A strike shuts the sites: the workers are in the square, not on the
    // scaffold. Temporary and self-clearing, so it never traps the player.
    if (n.protestLeft > 0) return t("إضراب: العمال لا يبنون الآن — ادفع الأجور أو انتظر");
    if (this.owners[cell] !== n.id) return t("يجب البناء داخل أرضك");
    if (n.gold < this.buildPrice(n, key, 1)) return t("الذهب غير كافٍ");
    if (n.buildings.some((b) => b.cell === cell)) return t("يوجد مبنى هنا");
    // A port is a harbour: it has to touch the sea. Allowed to be placed on any
    // owned coastal cell, since the fleet needs a shore on both ends.
    if (key === "port" && !this.isCoastalCell(cell)) return t("الميناء يُبنى على الشاطئ فقط");
    // The daily duel caps how much a side may build: the fight is the point,
    // not an economy race behind a wall of factories.
    if (this.duel && n.buildings.length >= duelBuildingCap(this, n)) {
      return t("وصلت إلى حد المباني في هذه المهمة");
    }
    return null;
  }

  // Does this cell have a water neighbour? Used for ports and for the landing
  // maths, which must never put a fleet down inland.
  isCoastalCell(cell) {
    const { world, owners } = this;
    const w = world.w;
    const x = cell % w;
    const y = (cell / w) | 0;
    return (
      (x > 0 && owners[cell - 1] < 0) ||
      (x < w - 1 && owners[cell + 1] < 0) ||
      (y > 0 && owners[cell - w] < 0) ||
      (y < world.h - 1 && owners[cell + w] < 0)
    );
  }

  build(n, key, cell) {
    const err = this.canBuild(n, key, cell);
    if (err) return err;
    const cost = this.buildPrice(n, key, 1);
    n.gold -= cost;
    const b = { key, cell, level: 1, cd: 0 };
    // A town is named after the country it stands in — Ankara in Turkey, Berlin
    // in Germany — and never twice: the list wraps instead of numbering.
    if (key === "city") {
      b.name = this._townName(cell);
    }
    n.buildings.push(b);
    this.refreshAgg(n);
    this.stats.built++;
    if (n.isPlayer) {
      this.log(`تم بناء ${BUILDING_BY_KEY[key].ar}`, "good");
      this.checkMedal("build");
    }
    return null;
  }

  freeBuild(n, key, opts = {}) {
    // Place a level-1 building on an owned cell. Prefer cells near the capital
    // and next to existing buildings so AI empires look organic.
    // NOTE: this *charges* the building cost unless opts.paid === false
    // (setup/starting buildings are the only free ones). Before this, the AI
    // built dozens of cities per minute for free, which made land worthless.
    const { world, owners } = this;
    const cost = this.buildPrice(n, key, 1);
    if (opts.paid !== false) {
      if (!n.alive) return false;
      if (n.gold < cost) return false;
    }
    // Hard cap: past this the empire is maxed out, so conquest — not building
    // spam — is the only way to keep growing. Without it, a big AI snowballs
    // into 5x the gold of a human who is busy taking land and wins by economy.
    const cap = B.maxBuildings ?? 40;
    const scaled = cap + Math.floor(Math.min(40, Math.max(0, n.cells - n.originalCells / 2) / 900));
    if (n.buildings.length >= Math.min(cap * 2, scaled)) return false;
    const free = (i) =>
      owners[i] === n.id &&
      !n.buildings.some((b) => b.cell === i) &&
      (key !== "port" || this.isCoastalCell(i));
    let tries = 0;
    if (n.buildings.length) {
      for (let k = 0; k < 400; k++) {
        const b = n.buildings[Math.floor(this.rng.float() * n.buildings.length)];
        const x = (b.cell % world.w) + this.rng.int(-6, 6);
        const y = ((b.cell / world.w) | 0) + this.rng.int(-6, 6);
        if (x < 0 || y < 0 || x >= world.w || y >= world.h) continue;
        const i = y * world.w + x;
        if (!free(i)) continue;
        if (opts.paid !== false) n.gold -= cost;
        n.buildings.push({ key, cell: i, level: 1, cd: 0, ...(key === "city" ? { name: this._townName(i) } : {}) });
        this.refreshAgg(n);
        return true;
      }
    }
    const cx = n.capital >= 0 ? n.capital % world.w : world.countries[n.id].x;
    const cy = n.capital >= 0 ? (n.capital / world.w) | 0 : world.countries[n.id].y;
    while (tries++ < 3000) {
      const x = Math.round(cx + this.rng.range(-40, 40));
      const y = Math.round(cy + this.rng.range(-40, 40));
      if (x < 0 || y < 0 || x >= world.w || y >= world.h) continue;
      const i = y * world.w + x;
      if (!free(i)) continue;
      if (opts.paid !== false) n.gold -= cost;
      n.buildings.push({ key, cell: i, level: 1, cd: 0, ...(key === "city" ? { name: this._townName(i) } : {}) });
      this.refreshAgg(n);
      return true;
    }
    return false;
  }

  // The name for a town built on this cell: the country that owns the ground
  // decides the language of the names, the country's own list decides which.
  _townName(cell) {
    if (!this._cityUsed) this._cityUsed = usedCityNames(this);
    // Named for the region, not the flag: build in Germany as Turkey and the
    // town is still Berlin or Munich.
    return cityName(this.world, this.world.originAt(cell), this._cityUsed);
  }

  upgradeBuilding(n, b) {
    if (b.level >= 5) return t("المستوى الأقصى");
    const cost = this.buildingCost(b.key, b.level + 1);
    if (n.gold < cost) return t("الذهب غير كافٍ");
    n.gold -= cost;
    b.level++;
    this.refreshAgg(n);
    return null;
  }

  // --------------------------------------------------------------- combat ---

  canDeclare(a, b) {
    if (!a || !b || !a.alive || !b.alive) return false;
    if (a.id === b.id) return false;
    // A daily mission's camps are alliances, not just a starting line-up: two
    // nations flying the same camp's banner never declare war on each other.
    // Without this, allies drifted back into war with each other a minute into
    // the mission (a neighbour was still a valid target for the AI's ordinary
    // target list) and the player watched his own side fight itself.
    if (this.duel && (a.duelSide || 0) !== 0 && a.duelSide === b.duelSide) return false;
    // A duel is two camps that will not sit at the same table: no treaty, no
    // alliance, no peace offer. The only end is a winner.
    if (this.duel && duelPeaceRefused(this, a, b)) return true;
    if (a.ally.has(b.id)) return false;
    if (this.ceasefireLeft > 0) return false; // opening truce is sacred
    return true;
  }

  declareWar(a, b, silent = false) {
    if (!this.canDeclare(a, b)) return false;
    // Alliance pact: attacking an ally's ally drags you into war with it too.
    // This is what makes alliances mean something (and makes betrayals costly).
    for (const allyId of [...b.ally]) {
      const ally = this.byId[allyId];
      if (ally && ally.alive && ally.id !== a.id && !ally.ally.has(a.id) && !ally.war.has(a.id)) {
        ally.war.add(a.id);
        a.war.add(ally.id);
        this.warVersion = (this.warVersion || 0) + 1;
        if (a.isPlayer || ally.isPlayer) {
          this.log(`${natName(ally)} تدخلت في الحرب إلى جانب حليفها ${natName(b)}`, a.isPlayer ? "bad" : "info", { nation: ally.id });
        }
      }
    }
    if (a.ally.has(b.id)) {
      a.ally.delete(b.id);
      b.ally.delete(a.id);
      if (a.isPlayer || b.isPlayer) this.log(t("تحالف انكسر… خيانة!"), "bad");
    }
    a.war.add(b.id);
    b.war.add(a.id);
    a.peace.delete(b.id);
    b.peace.delete(a.id);
    // A human who declares war has touched that nation (and, through the pact
    // above, its allies): from now on they may hit back. This is the only thing
    // that wakes an AI up to the player.
    if (a.isPlayer) {
      a.provoked = a.provoked || new Set();
      a.provoked.add(b.id);
      for (const allyId of b.ally) a.provoked.add(allyId);
    }
    this.warVersion = (this.warVersion || 0) + 1;
    if (!silent) {
      this.log(`${natName(a)} أعلنت الحرب على ${natName(b)}`, b.isPlayer ? "bad" : "info", {
        nation: b.id,
      });
    }
    return true;
  }

  adjacent(a, b) {
    // Do these nations share a land border?
    if (a.def.neighbors.includes(b.id)) return true;
    for (const c of a.frontier) {
      const { world, owners } = this;
      const x = c % world.w;
      const y = (c / world.w) | 0;
      if (x > 0 && owners[c - 1] === b.id) return true;
      if (x < world.w - 1 && owners[c + 1] === b.id) return true;
      if (y > 0 && owners[c - world.w] === b.id) return true;
      if (y < world.h - 1 && owners[c + world.w] === b.id) return true;
    }
    return false;
  }

  // Naval reach: from any neighbour's coast, plus that neighbour's neighbours
  // (one extra "hop" across the water). Before this, holding a single port
  // meant every country on the planet was a legal target, so the whole world
  // declared war on the player at once and buried them in 100+ fronts.
  // With a port, a nation can launch an amphibious assault on any coastal
  // country it is not already bound to, anywhere in the world.
  //
  // This used to be "my neighbours and their neighbours", which meant a player
  // who built a port still saw "this country is too far from your supply
  // lines" for most of the map — the port bought almost nothing. Real reach is
  // what a port implies: the sea.
  navalReach(n) {
    const set = new Set();
    if (this.hasPort(n)) {
      for (const c of this.world.countries) {
        if (!c || c.id === n.id) continue;
        // Coastal or not, a fleet can reach it: the landing picker only needs a
        // shore cell, and inland targets are still attackable by land. Adding
        // every living nation is the honest answer to "I have a navy, what can
        // it hit" — filtering by coast is what made most of the map unreachable.
        const other = this.byId[c.id];
        if (other && other.alive) set.add(c.id);
      }
      set.delete(n.id);
      return set;
    }
    for (const id of n.def.neighbors) {
      set.add(id);
      const other = this.byId[id];
      if (other) for (const id2 of other.def.neighbors) set.add(id2);
    }
    set.delete(n.id);
    return set;
  }

  // True when the two nations share no land border, so an attack has to go by
  // sea. Callers use this to decide between the land path and the fleet path.
  overseas(n, target) {
    return !this.adjacent(n, target);
  }

  canReach(n, target) {
    if (this.adjacent(n, target)) return true;
    if (!this.hasPort(n)) return false;
    return this.navalReach(n).has(target.id);
  }

  hasPort(n) {
    return !!(n.agg && n.agg.port);
  }

  launchAttack(attacker, defender, fraction) {
    if (!attacker.alive || !defender.alive) return t("دولة غير موجودة");
    if (attacker.ally.has(defender.id)) return t("لا يمكنك مهاجمة حليفك");
    if (attacker.army < 200) return t("جيشك صغير جدًا");
    if (this.ceasefireLeft > 0) return `الهدنة سارية — تبقى ${Math.ceil(this.ceasefireLeft)} ثانية`;
    const naval = !this.adjacent(attacker, defender);
    if (naval && !this.hasPort(attacker)) return t("تحتاج ميناء للغزو البحري");
    if (naval && !this.canReach(attacker, defender)) return t("هذه الدولة بعيدة عن موانئك");
    // Never let a nation commit its last soldiers: keep a garrison floor, so a
    // single over-committed offensive can't leave the homeland defenceless.
    const cap = this.capacityOf ? this.capacityOf(attacker) : attacker.cap || attacker.army;
    // The garrison is a slice of the army that exists, not of the army the
    // nation could theoretically support. Keyed to capacity, a nation holding
    // 17k of a 68k capacity was told it had "no reserve left" and stood still —
    // which is why early wars were declared and never fought.
    const garrison = Math.max(600, Math.min(cap, attacker.army) * (attacker.isPlayer ? 0.18 : 0.25));
    const available = Math.floor(attacker.army - garrison);
    if (available < 200) {
      return attacker.isPlayer
        ? t("احتياطيك منخفض — انتظر تجنيداً أو اسحب قواتك")
        : t("لا يوجد احتياطي كافٍ");
    }
    const existing = this.attacks.find((a) => a.attacker === attacker && a.defender === defender && a.active);
    if (existing) {
      // reinforce the running offensive instead of issuing a duplicate order
      const extra = Math.min(available, Math.floor(attacker.army * fraction));
      attacker.army -= extra;
      existing.troops += extra;
      existing.startTroops += extra;
      existing.ordered = (existing.ordered || 0) + extra;
      if (existing.fronts.length === 0 && !existing.naval) existing.frontTimer = 0;
      return null;
    }
    if (!attacker.war.has(defender.id)) this.declareWar(attacker, defender);
    if (!attacker.isPlayer && this.attacks.length > 150) return t("الحد الأقصى للهجمات");
    const troops = Math.min(available, Math.floor(attacker.army * fraction));
    if (troops < 100) return t("جيشك صغير جدًا");
    attacker.army -= troops;
    const atk = new Attack(attacker, defender, troops, { naval });
    atk.createdAt = this.time;
    if (naval) {
      atk.landingAt = this.findLandingCell(attacker, defender);
      if (atk.landingAt < 0) {
        attacker.army += troops;
        return t("لا يوجد ساحل يمكن الوصول إليه");
      }
      // The fleet sails from the nearest port, along water only.
      atk.sailFrom = this.findSailingCell(attacker, atk.landingAt);
      const route = this.seaRoute(atk.sailFrom, atk.landingAt);
      if (!route) {
        attacker.army += troops;
        return t("لا يوجد طريق بحري مفتوح إلى هذا الساحل");
      }
      atk.route = route;
      // The timer is the journey along that route, in cells — so a fleet that
      // has to sail around a continent visibly takes longer, and the ships are
      // never drawn over land.
      atk.crossing = Math.max(2.5, Math.min(18, route.length * 0.12));
      atk.landingTimer = atk.crossing;
    }
    this.attacks.push(atk);
    void naval;
    if (attacker.isPlayer) {
      this.stats.attacks++;
      this.log(`هجوم على ${natName(defender)} بـ ${tnum(troops)} جندي`, "info", {
        nation: defender.id,
      });
    }
    if (defender.isPlayer) {
      this.log(`${natName(attacker)} تهجم عليك!`, "bad", { nation: attacker.id });
    }
    return null;
  }

  // Seconds a fleet needs to cross from the attacker's coast to the beachhead.
  // Distance in map cells → seconds, clamped so a cross-Pacific invasion is a
  // long moment rather than an eternity.
  crossingTime(attacker, landingCell) {
    const w = this.world.w;
    const home = attacker.capital != null ? attacker.capital : attacker.def ? attacker.def.x + attacker.def.y * w : 0;
    const ax = home % w;
    const ay = (home / w) | 0;
    const bx = landingCell % w;
    const by = (landingCell / w) | 0;
    const dist = Math.hypot(ax - bx, ay - by);
    return Math.max(2.5, Math.min(14, dist * 0.22));
  }

  // Where the troop ships leave from: the attacker's own port nearest the
  // beachhead. The user asked for exactly this — a naval attack picks the
  // closest port — and it also makes the port you built matter: no port, no
  // fleet, no invasion overseas.
  findSailingCell(attacker, landingCell) {
    const w = this.world.w;
    const bx = landingCell % w;
    const by = (landingCell / w) | 0;
    let best = -1;
    let bestD = Infinity;
    for (const b of attacker.buildings) {
      if (b.key !== "port") continue;
      const x = b.cell % w;
      const y = (b.cell / w) | 0;
      const d = (x - bx) ** 2 + (y - by) ** 2;
      if (d < bestD) {
        bestD = d;
        best = b.cell;
      }
    }
    if (best >= 0) return best;
    // Legacy saves may have ports that predate the coastal rule. Fall back to
    // the closest coastal cell the nation owns, which is the same thing.
    for (const cell of attacker.frontier) {
      if (!this.isCoastalCell(cell)) continue;
      const d = (cell % w - bx) ** 2 + (((cell / w) | 0) - by) ** 2;
      if (d < bestD) {
        bestD = d;
        best = cell;
      }
    }
    if (best >= 0) return best;
    if (attacker.capital != null && attacker.capital >= 0) return attacker.capital;
    const home = attacker.def;
    return home ? home.x + home.y * w : -1;
  }

  // A sea route from the port to the beach that does not cross land.
  //
  // The old rendering drew a straight dashed line from the capital to the
  // beachhead, which read as an army flying over every country in between. This
  // walks water cells (breadth-first, 8-neighbour, so it can cut corners in open
  // sea) and returns a polyline the renderer animates the ships along. If no
  // water path exists the fleet is refused rather than teleported.
  //
  // The queue and the predecessor map are typed arrays reused between calls:
  // an ocean crossing can visit a few hundred thousand cells, and allocating
  // that much memory per AI naval attack would stutter the frame.
  seaRoute(from, to, limit = 900000) {
    const { world, owners } = this;
    const w = world.w;
    const h = world.h;
    const size = w * h;
    if (from < 0 || to < 0 || from >= size || to >= size) return null;
    if (!this._seaPrev || this._seaPrev.length !== size) {
      this._seaPrev = new Int32Array(size).fill(-2);
      this._seaQueue = new Int32Array(size);
    }
    const prev = this._seaPrev;
    const queue = this._seaQueue;
    // -2 = unvisited, -1 = the start
    prev.fill(-2);
    let head = 0;
    let tail = 0;
    queue[tail++] = from;
    prev[from] = -1;
    let visited = 0;
    let found = false;
    while (head < tail && visited++ < limit) {
      const cur = queue[head++];
      if (cur === to) {
        found = true;
        break;
      }
      const x = cur % w;
      const y = (cur / w) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          const nc = ny * w + nx;
          if (prev[nc] !== -2) continue;
          // water only, plus the two land ends (the harbour and the beach)
          if (nc !== to && owners[nc] >= 0) continue;
          prev[nc] = cur;
          queue[tail++] = nc;
        }
      }
    }
    if (!found) return null;
    const path = [];
    let c = to;
    while (c !== from) {
      path.push(c);
      c = prev[c];
      if (c < 0) break;
    }
    path.push(from);
    path.reverse();
    return path;
  }

  findLandingCell(attacker, defender) {
    const { world, owners } = this;
    // coast cell of the defender that is closest to any attacker cell
    let best = -1;
    let bestD = Infinity;
    for (const cell of defender.frontier) {
      const x = cell % world.w;
      const y = (cell / world.w) | 0;
      // must touch ocean to be a beach
      const coastal =
        (x > 0 && owners[cell - 1] < 0) ||
        (x < world.w - 1 && owners[cell + 1] < 0) ||
        (y > 0 && owners[cell - world.w] < 0) ||
        (y < world.h - 1 && owners[cell + world.w] < 0);
      if (!coastal) continue;
      const dx = x - world.countries[attacker.id].x;
      const dy = y - world.countries[attacker.id].y;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = cell;
      }
    }
    if (best >= 0) return best;
    // fallback: any coastal owned cell at all
    for (let i = 0; i < owners.length; i++) {
      if (owners[i] === defender.id) {
        const x = i % world.w;
        const y = (i / world.w) | 0;
        if ((x > 0 && owners[i - 1] < 0) || (x < world.w - 1 && owners[i + 1] < 0) ||
          (y > 0 && owners[i - world.w] < 0) || (y < world.h - 1 && owners[i + world.w] < 0)) return i;
      }
    }
    return -1;
  }

  attackById(id) {
    return this.attacks.find((a) => a.id === id) || null;
  }

  retreat(attackId) {
    const a = this.attackById(attackId);
    if (!a) return;
    const back = Math.floor(a.troops * (1 - B.retreatLoss));
    a.attacker.army += back;
    a.active = false;
    a.troops = 0;
    if (a.attacker.isPlayer) this.log(t("انسحاب — خسرت 25% من القوة"), "warn");
    this.attacks = this.attacks.filter((x) => x !== a);
  }

  // Incremental border registry: for every owned border cell we remember which
  // neighbouring nation it faces. Ownership changes only touch a handful of
  // cells, so this stays cheap even with 200 nations fighting at once.
  updatePair(n, cell) {
    if (!n) return;
    if (!n._pair) {
      n._pair = new Map(); // attacker cell -> [target cell, defender id]
      n._byDef = new Map(); // defender id -> Set(attacker cell)
    }
    const old = n._pair.get(cell);
    if (old) {
      const set = n._byDef.get(old[1]);
      if (set) set.delete(cell);
      n._pair.delete(cell);
    }
    const { world, owners } = this;
    const w = world.w;
    const x = cell % w;
    const y = (cell / w) | 0;
    const test = (o, target) => {
      if (o < 0 || o === n.id) return false;
      n._pair.set(cell, [target, o]);
      let set = n._byDef.get(o);
      if (!set) n._byDef.set(o, (set = new Set()));
      set.add(cell);
      n.frontier.add(cell);
      return true;
    };
    const ok =
      (x > 0 && test(owners[cell - 1], cell - 1)) ||
      (x < w - 1 && test(owners[cell + 1], cell + 1)) ||
      (y > 0 && test(owners[cell - w], cell - w)) ||
      (y < world.h - 1 && test(owners[cell + w], cell + w));
    if (!ok) n.frontier.delete(cell);
  }

  refreshPairsAround(cell) {
    const { world, owners } = this;
    const w = world.w;
    const x = cell % w;
    const y = (cell / w) | 0;
    const visit = (c) => {
      const o = owners[c];
      if (o >= 0) this.updatePair(this.byId[o], c);
    };
    visit(cell);
    if (x > 0) visit(cell - 1);
    if (x < w - 1) visit(cell + 1);
    if (y > 0) visit(cell - w);
    if (y < world.h - 1) visit(cell + w);
  }

  rebuildFronts(a) {
    const attacker = a.attacker;
    const set = attacker._byDef && attacker._byDef.get(a.defender.id);
    const list = [];
    if (set) {
      for (const cell of set) {
        const pair = attacker._pair.get(cell);
        if (!pair) continue;
        list.push([cell, pair[0]]);
        if (list.length >= 220) break;
      }
    }
    a.fronts = list;
    a.frontTimer = 0.5 + this.rng.float() * 0.3;
  }

  // TACTICS ---------------------------------------------------------------
  // An offensive that pushes from several directions at once splits the
  // defender's attention (a pincer). Coordinated multi-nation offensives get a
  // bigger bonus, which is what makes alliances and timing matter.
  // Returns {directions, pincer, coordinated} where pincer is a 0.85..1.45 mult.
  tacticalRead(a) {
    const defender = a.defender;
    const fronts = a.fronts;
    if (!fronts.length) return { directions: 0, pincer: 1, coordinated: 1 };
    const { world } = this;
    // count how many distinct sides of the defender we are entering from
    const cx = world.countries[defender.id] ? world.countries[defender.id].x : 0;
    const cy = world.countries[defender.id] ? world.countries[defender.id].y : 0;
    const dirs = new Set();
    let sumX = 0, sumY = 0, n = 0;
    for (const [ac] of fronts) {
      const x = ac % world.w;
      const y = (ac / world.w) | 0;
      sumX += x; sumY += y; n++;
      const dx = x - cx, dy = y - cy;
      // 4-way compass with a diagonal band
      const ang = Math.atan2(dy, dx);
      dirs.add(Math.round(((ang + Math.PI) / (Math.PI / 2))) % 4);
    }
    const directions = dirs.size;
    const pincer = Math.min(1.45, 0.85 + (directions - 1) * 0.22);
    // multiple allied nations hitting the same defender at the same time
    let attackers = 0;
    for (const other of this.attacks) {
      if (!other.active) continue;
      if (other.defender !== defender) continue;
      if (other.attacker === a.attacker) continue;
      const atk = other.attacker;
      if (atk.ally.has(a.attacker.id) || a.attacker.ally.has(atk.id)) attackers++;
    }
    const coordinated = 1 + Math.min(2, attackers) * 0.12;
    a.directions = directions;
    void sumX; void sumY; void n;
    return { directions, pincer, coordinated };
  }

  defenderLocalStrength(a) {
    // How much of the defender's army stands on the piece of border this
    // offensive is pushing. The defender spreads its army over all the borders
    // it has to hold; a nation fighting five neighbours cannot meet a full
    // offensive on one of them with everything it owns.
    const def = a.defender;
    const pairs = a.fronts.length;
    if (!pairs) return def.army;
    const total = Math.max(1, def.totalFront || pairs);
    // `pairs / total` is the share of his border this front touches, and it is
    // the right question in an ordinary world war — but it returns 1.0 whenever
    // the defender has no other front, and in a ranked match that is always:
    // each player IS one half of a continent, so the two halves share one long
    // border (measured: 187 cells) and the front touches all of it. The enemy
    // therefore met every offensive with his entire army while the player could
    // only commit 50% by default — the reported "attacks are not like the normal
    // game". Measured on the real build: 24 full-force offensives over two
    // minutes moved 1.4% of the continent.
    //
    // The honest answer for a single-front war is not "he fights with all of
    // it": no army can deploy along a border in full depth. Cap the deployable
    // share, so a single front defends like one front rather than like the whole
    // army, and the ceiling is what a normal defensive line holds.
    // The tighter a single-front war is, the more the cap matters: two camps
    // facing each other across one line is a war of attrition, not a wall.
    // In a duel the defensive wall must not grow faster than the offensive that
    // has to break it. Measured on the shipped build: the defender deployed 55%
    // of his army, his army kept recruiting every second, and the attacker's front
    // was losing men at the same time — so `ratio` fell from 1.97 to 1.67 over one
    // minute of pushing and the capture rate decayed from 177 cells/s to 61. The
    // longer the player attacked, the HARDER the match became, which reads exactly
    // as "the conquest is slow and doesn't work like the normal game".
    //
    // A single shared front is a line, not a wall: cap it so one offensive can
    // always be met and beaten by a properly supplied one. This does not make the
    // defence free — an unsupplied attack still stalls out below `haltRatio`.
    const singleFront = !!this.arena;
    const share = singleFront
      ? Math.min(0.3, Math.max(0.16, pairs / total))
      : Math.min(1, Math.max(0.14, pairs / total));
    return Math.max(150, def.army * share);
  }

  // Troops still standing when an offensive ends are not lost: they march back
  // into the nation's reserve army (or, if the nation has fallen, they simply
  // disband). Without this, every halted offensive silently vaporised tens of
  // thousands of soldiers, which is why big attacks looked like a death spiral.
  endAttack(a, why) {
    if (!a.active) return;
    a.active = false;
    const atk = a.attacker;
    const left = Math.max(0, Math.floor(a.troops));
    a.troops = 0;
    if (left <= 0) return;
    if (atk && atk.alive) {
      const cap = this.capacityOf ? this.capacityOf(atk) : atk.cap || Infinity;
      atk.army = Math.min(cap, (atk.army || 0) + left);
      if (atk.isPlayer && why) this.log(t("{why} — عاد {n} جندي إلى الاحتياط", { why: t(why), n: tnum(left) }), "info");
    }
  }

  stepAttack(a, dt) {
    const attacker = a.attacker;
    const defender = a.defender;
    if (!attacker.alive || !defender.alive || a.troops <= 0) {
      a.active = false;
      return;
    }
    if (a.naval && !a.landed) {
      a.landingTimer -= dt;
      if (a.landingTimer > 0) return;
      // Establish the beachhead: the landing cell and its neighbourhood go to
      // the attacker (paid for in troops), then the invasion becomes a normal
      // land offensive from that foothold.
      const { world, owners } = this;
      if (a.landingAt < 0 || owners[a.landingAt] !== defender.id) return;
      const w = world.w;
      const x = a.landingAt % w;
      const y = (a.landingAt / w) | 0;
      let taken = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= world.h) continue;
          const i = yy * w + xx;
          if (owners[i] !== defender.id) continue;
          this.setOwner(i, attacker.id);
          taken++;
        }
      }
      a.landed = true;
      a.naval = false;
      a.troops = Math.max(1, a.troops - taken * 160);
      a.fronts = [];
      a.frontTimer = 0;
      this.log(
        attacker.isPlayer
          ? `نجح الإنزال البحري على سواحل ${natName(defender)}!`
          : `إنزال بحري من ${natName(attacker)} على سواحلك!`,
        attacker.isPlayer ? "good" : "bad",
        { nation: defender.id }
      );
      attacker.stats.naval = (attacker.stats.naval || 0) + 1;
      if (attacker.isPlayer) this.checkMedal("naval");
      return;
    }
    a.frontTimer -= dt;
    if (a.frontTimer <= 0 || a.fronts.length === 0) this.rebuildFronts(a);
    if (!a.fronts.length) {
      if (!a.naval) {
        // The shared border is gone: the offensive has nothing left to attack.
        this.endAttack(a, null);
      }
      return;
    }

    const pairs = a.fronts.length;
    const defLocal = this.defenderLocalStrength(a);
    const tac = this.tacticalRead(a);
    // Reinforcements fight: troops shipped to this front raise the defence it
    // presents, which is the whole point of spending army instead of gold.
    const reinforce = a.defBoost || 1;
    const mult = (this.attackMult(attacker) * tac.pincer * tac.coordinated) /
      Math.max(0.25, this.defenseMult(defender, a.fronts[0][1]) * reinforce);
    const ratio = (a.troops * mult) / Math.max(1, defLocal);
    a.ratio = ratio;
    const force = Math.min(a.troops * mult, defLocal * 3);

    // Battle casualties: the committed force bleeds (it is already subtracted
    // from the nation's army) and so does the defender's army.
    const atkLoss = Math.min(a.troops, force * B.attackerAttrition * dt);
    a.troops -= atkLoss;
    attacker.stats.losses += atkLoss;
    defender.stats.kills += atkLoss;
    if (a.troops <= 0) {
      a.active = false;
      return;
    }
    this.damageArmy(defender, force * B.defenderAttrition * dt, attacker);

    // Reinforcements: a nation keeps feeding an active offensive with fresh
    // troops (up to 1/(reinforceCapTime) of its army per second). Without this,
    // the ~20k committed force decayed to nothing while the enemy rebuilt,
    // which made attacking a bigger neighbour a guaranteed loss.
    // Keep the front supplied, but only up to ~2x the local defence: a stalled
    // or hopeless push must not drain the whole reserve army (that turned a
    // single bad attack into a death spiral). The reserve also keeps a floor,
    // so losing a front never leaves the homeland undefended.
    // Also cap by what one front can physically absorb (~a third of the army),
    // otherwise a long war piles 100k+ soldiers onto a single stalled border
    // instead of keeping them in the national reserve.
    // Absorb at most a fixed slice of the *reserve* (never the troops already
    // committed), so the fed force converges instead of overshooting.
    // How many troops this front may hold: enough to keep pushing against a
    // comparable defence, but bounded by the initial order so a long war never
    // turns one border into a bottomless troop sink.
    // `ordered` is the force the player explicitly put on this front; it only
    // grows when they reinforce, never from the automatic drip feed.
    const ordered = a.ordered || a.startTroops || a.troops;
    // Opening pressure on the human is a raid that spends itself: the supply
    // line may top the force up but never grows it beyond the original order,
    // so the offensive takes a strip of border and then stalls out. Without
    // this the drip feed scaled with the *defender's* army, so a small raid
    // snowballed into a 15 000-strong invasion and deleted an idle player at
    // minute five — the attack the player asked to see turned into the only
    // thing that happened in the match.
    const humanOpening = a.defender.isPlayer && this.time - (this.openedAt || 0) < 360;
    // In a ranked duel the whole point is that the two halves grind each other
    // down, so a front may draw on the nation's reserve the way an ordinary war
    // draws on a country's — the ceiling that matters is the defender's strength,
    // not the size of the opening order.
    //
    // Outside an arena this stays capped at the order (plus a margin) on purpose:
    // a small raid on the human must spend itself instead of snowballing into a
    // 15 000-strong invasion that deletes an idle player at minute five.
    const supplyLine = humanOpening
      ? ordered * 1.05
      : this.arena
        ? Math.min(defLocal * 3.2, Math.max(ordered * 2.2, defLocal * 1.6))
        : Math.min(defLocal * 2.5, Math.max(ordered * 1.6, defLocal * 1.2));
    // The reserve floor keeps a homeland garrison. A flat 4000 is right for a
    // country of 40 000 soldiers; on an arena half with a 114 000-strong army it
    // locked 25% of the entire force — 28 500 men standing still while the front
    // starved. Scale it to the army, and keep it small in a duel where the reserve
    // is meant to be spent.
    const reserve = this.arena
      ? Math.max(Math.min(attacker.cap || attacker.army, attacker.army) * 0.08, 4000)
      : Math.max(Math.min(attacker.cap || attacker.army, attacker.army) * 0.25, 4000);
    // Supplies reach the front faster in a duel: ten seconds to turn the whole
    // reserve over made the front bleed out to a third of its strength before the
    // reinforcements arrived, and the player watched their own offensive slow from
    // 177 cells/s to 80 for no reason they could see.
    const feedTime = this.arena ? 4 : (B.reinforceCapTime ?? 10);
    if (attacker.alive && attacker.army > reserve && a.troops < supplyLine && ratio >= B.haltRatio * 0.85) {
      const feed = Math.min(attacker.army - reserve, Math.min(supplyLine - a.troops, attacker.army * dt / feedTime));
      if (feed > 0) {
        attacker.army -= feed;
        a.troops += feed;
        // NOTE: startTroops is the *ordered* force (plus explicit reinforcement
        // orders). Growing it with the drip feed made the "we've lost 65% of
        // the attack" abort test unreachable, so stalled fronts ran forever.
      }
    }

    if (ratio < B.haltRatio) {
      // Stalled front: the attacker burns supplies and slowly loses ground.
      a.progress = Math.max(0, a.progress - dt * 0.1);
      a.stalled = (a.stalled || 0) + dt;
      if (a.troops < (a.ordered || a.startTroops) * 0.35 || a.stalled > 18) {
        this.endAttack(a, `توقف الهجوم على ${natName(defender)}`);
        // Second person is only true for one of the two readers, and this feed is
        // broadcast verbatim. "You held off X" appeared on the ATTACKER's screen
        // too, congratulating him for a defence he never made.
        if (attacker.isPlayer) {
          this.log(`توقف الهجوم على ${natName(defender)} — أرسل تعزيزات أو انسحب`, "warn", {
            seat: attacker.seat,
          });
        } else if (defender.isPlayer) {
          this.log(`صُدّ هجوم ${natName(attacker)}`, "good", { seat: defender.seat });
        }
      }
      return;
    }
    a.stalled = 0;

    const pressure = Math.min(3.4, Math.pow(Math.max(0, ratio - B.haltRatio) / (1 - B.haltRatio), 1.25));
    // How fast a winning front takes ground.
    //
    // The formula and its 24 cells/sec ceiling were tuned on a 5,653-cell
    // nation: it crushes that in ~85 s, which is the right pace for an ordinary
    // war. A ranked match is not fought over one nation. Each player IS half a
    // continent — about 55,000 cells each — so the ground behind the same border
    // is a thousand times larger, and measured live the front moved 13 cells/sec:
    // one ranked game needed 70 minutes of unbroken maximum attack to win.
    //
    // The rate has to be a property of the MATCH, not of the atlas. A ranked duel
    // should be decided the way a conquest of a country is decided — a few
    // minutes of real fighting — so pace it by the half that must fall. The arena
    // rule breaks the defender at 45% of his half (see the capitulation block
    // below), so aim that grind at roughly four minutes of pressure, which leaves
    // room for a match to end earlier on a breakthrough and later on a stalemate.
    let adv;
    if (this.arena && this.arenaRule) {
      const half = Math.max(
        this.arenaRule.start?.[0] || 1,
        this.arenaRule.start?.[1] || 1,
      );
      // Cells/sec needed to grind 45% of a half inside a match that a human will
      // actually finish. The comment said 240 s, the code divided by 240 — and on
      // an arena half of ~55 000 cells that is 103 cells/s of *average* pressure
      // spread over a 3.4x peak, so the real ceiling landed near 30 cells/s: the
      // measured grind to a decision was 440 seconds of unbroken pressure. Seven
      // minutes of holding one button is not a match, it is a wait.
      //
      // 150 s of sustained pressure, floored so a small continent still moves.
      // Deliberately still paced by the size of the half, so the duel is decided
      // by the land in play and not by the size of the atlas.
      const arenaPace = Math.max(B.frontSpeedCap ?? 24, (half * 0.45) / 150);
      // Same pressure curve as an ordinary war: a stronger attacker still moves
      // faster, a stalling one still crawls. `pressure` peaks at 3.4, so divide
      // by that to make the pace the ceiling rather than the average.
      adv = Math.min(arenaPace, (arenaPace / 3.4) * pressure) *
        (1 - this.bunkerSlow(defender, a)) * (attacker.ai ? 0.95 + attacker.ai.skill * 0.1 : 1);
    } else {
      adv = Math.min(B.frontSpeedCap ?? 0.75,
        B.frontWidthFactor * Math.pow(pairs, 0.75) * pressure *
        (1 - this.bunkerSlow(defender, a)) * (attacker.ai ? 0.95 + attacker.ai.skill * 0.1 : 1));
    }
    a.progress += adv * dt;

    let guard = 0;
    while (a.progress >= 1 && guard++ < 30) {
      let best = -1;
      let bestScore = Infinity;
      const n = Math.min(pairs, 25);
      for (let k = 0; k < n; k++) {
        const pair = a.fronts[Math.floor(this.rng.float() * a.fronts.length)];
        if (!pair) continue;
        const dc = pair[1];
        if (this.owners[dc] !== defender.id) continue;
        const score = this.rng.float();
        if (score < bestScore) {
          bestScore = score;
          best = dc;
        }
      }
      if (best < 0) {
        this.rebuildFronts(a);
        if (!a.fronts.length) break;
        a.progress -= 1;
        guard += 1;
        continue;
      }
      // Taking ground costs troops in proportion to the local defence, but a
      // single cell must never cost more than a small slice of the offensive:
      // with 130 borders the old (defLocal/pairs)*0.55 formula charged ~2,600
      // per cell, which is more than the whole committed force — that is why
      // advances froze right after a breakthrough.
      // What one cell of ground costs in soldiers.
      //
      // This is `defenderArmy / borderCells`, which is the right question when a
      // nation is a few thousand cells: the defender's whole strength spread
      // over the line the offensive touches. It is the wrong question in a
      // ranked match, where the two sides are halves of a continent and the
      // border between them is a 220-cell straight line while the ground behind
      // it is 55,000 cells. Measured there: 218 troops per cell, 84 cells in 5
      // seconds, ≈23,000 troops burned per 5 seconds against a 105,000-strong
      // army — the offensive died in 25 seconds, and each soldier bought a
      // quarter of a cell of the 54,013 cells the match required.
      //
      // Scale the price by the land in play, so the same army buys ground at the
      // rate an ordinary conquest buys it, capped so a cell never becomes free.
      const landInPlayCost = this.arena && this.arenaRule
        ? (this.arenaRule.start?.[0] || 0) + (this.arenaRule.start?.[1] || 0)
        : 0;
      const costScale = landInPlayCost > 0 ? Math.max(1, Math.min(10, landInPlayCost / 5653)) : 1;
      const perCell = Math.min(defLocal / Math.max(1, pairs), a.troops * 0.02) / costScale;
      const cellCost = Math.max(30, Math.min(1200, perCell * 0.55));
      if (a.troops < cellCost) {
        this.endAttack(a, `نفدت قوات الهجوم على ${natName(defender)}`);
        break;
      }
      a.troops -= cellCost;
      this.setOwner(best, attacker.id);
      a.progress -= 1;
      attacker.stats.kills += cellCost;
      this.awardXP(B.xpPerCell, attacker);
      defender.stats.losses += cellCost * 0.3;
      // Tell the defender that the front is moving — but once, not once per cell.
      //
      // This used to roll a 4% chance per captured cell. A single offensive
      // converts hundreds of cells in the same tick, so a defender under attack
      // got a stack of seven identical "+30 losses" notices at once: the feed
      // became a wall of duplicates, and it looked like the game was shouting at
      // the player rather than reporting. Rate-limit to one notice every few
      // seconds of match time and report the total taken in that window, so the
      // number says something and the feed stays readable.
      if (defender.isPlayer) {
        defender._lossLogAt = defender._lossLogAt == null ? -99 : defender._lossLogAt;
        defender._lossTaken = (defender._lossTaken || 0) + cellCost * 0.3;
        if (this.time - defender._lossLogAt >= 4) {
          defender._lossLogAt = this.time;
          // Neutral phrasing on purpose. This feed is broadcast verbatim to both
          // players, so "on YOUR border" is a claim only the defender can make:
          // the attacker read the same sentence and was told his own advance was
          // an invasion of himself. Naming both sides is true for every reader.
          const lost = tnum(defender._lossTaken);
          defender._lossTaken = 0;
          this.log(
            this.isHuman(attacker)
              ? `${natName(attacker)} تتقدم على ${natName(defender)} (+${lost} خسائر)`
              : `${natName(attacker)} تتقدم على حدود ${natName(defender)} (+${lost} خسائر)`,
            "bad",
            { nation: attacker.id, defender: defender.id },
          );
        }
      }
      if (!defender.alive) break;
      if (a.progress < 1) break;
    }

    if (defender.alive && defender.cells > 0) {
      // Capitulation: losing the capital is decisive, and so is losing half your
      // land — otherwise a big country bleeds for minutes after the outcome is
      // already decided. This is what makes conquest feel fast.
      const capitalLost = defender.capital < 0 || this.owners[defender.capital] !== defender.id;
      // What "losing" means in a ranked duel is losing YOUR HALF, not losing the
      // land your seed country happened to own.
      //
      // Measured on the shipped build: a defender who started with a 46 099-cell
      // half had 84 029 cells forty seconds into the war — he annexed neutral
      // countries while being invaded. `lostShare` was computed against
      // `originalCells` (46 099), so it sat at 0.110 while he actually GREW, and
      // the break at 0.45 could not fire until the attacker had also conquered
      // everything the defender had taken from third parties. The match therefore
      // never ended on the break rule at all: it ended when the map was swept
      // clean, which is the "slow" the player reports.
      //
      // A duel is decided by the half. Measure the loss against the half's size, so
      // the target is a fixed number of cells the attacker can actually see coming
      // down, and expanding into neutral land cannot make the enemy harder to beat
      // than the match's own objective.
      const rankedHalf = this.arena && this.arenaRule && this.arenaRule.start
        ? this.arenaRule.start[defender.duelSide === 2 ? 1 : defender.duelSide === 1 ? 0 : 0] || 0
        : 0;
      const lostBasis = Math.max(1, rankedHalf > 0 ? rankedHalf : defender.originalCells);
      const lostShare = 1 - defender.cells / lostBasis;
      // A human never surrenders in one push. The instant collapse that makes
      // AI conquest feel fast also ended a real player's game in about a
      // minute, which is why an idle match could be over before the first
      // factory finished. A human's nation now has to be ground down to a
      // redoubt before it falls: the same rule as the AI, with a much lower
      // floor, so losing still feels like losing — just not like a cutscene.
      const human = defender.isPlayer;
      // ...and never in the opening minutes, no matter how big the attacker is.
      if (human && this.time - (this.openedAt || 0) < 150) return;
      // A human holds on far longer than an AI — that is the point of the rule
      // above. But in a ranked match the defender being human is the NORMAL
      // case: both players are human by definition, and each owns half a
      // continent. The 0.94 floor therefore applied to every ranked match, so
      // the opponent never broke: measured on the real build, one unbroken
      // maximum-force offensive took 775 cells in 60 s while the match needed
      // 54,013 cells taken — 70 minutes of unbroken attack to win one game.
      // That is the reported "attacks are not like the normal game": an
      // ordinary conquest breaks a nation in about a minute.
      //
      // A ranked duel is not a player defending a campaign they are still
      // learning; it is two equals, and the arena's own end rule already says
      // the match is decided when one half is reduced to 2%. Pace it like a
      // normal conquest: break at 45%, so the match is decided by the war and
      // not by who has the patience to grind for an hour. The 2% end rule in
      // checkArena() stays as the backstop.
      const ranked = !!this.arena;
      const crushShare = ranked
        ? (B.arenaCapitulation ?? 0.35)
        : human ? 0.94 : (B.capitulation ?? 0.45);
      const redoubtCells = human ? 18 : 12;
      const crushed = lostShare >= crushShare;
      const collapsing =
        (capitalLost && defender.cells < defender.originalCells * (human && !ranked ? 0.03 : B.capitulateFraction)) ||
        defender.cells < redoubtCells;
      if (crushed || collapsing) this.capitulate(defender, attacker);
    }
  }

  // Reinforcement, not a paid border buff.
  //
  // This used to cost 650 gold for +30% defence on every border for 20 seconds,
  // which is a spell. What the player actually wants when an invasion is rolling
  // in is troops: bodies on the front. It now ships soldiers out of the reserve
  // and into the front that needs them, so the input is army — the resource you
  // spent the whole match building — and using it weakens every other front.
  fortify(n, attackId = null) {
    if (!n.alive) return t("دولتك سقطت");
    const reserve = this.fortifyReserve(n);
    if (reserve < 200) return t("لا يوجد احتياطي كافٍ للتحصين");

    const incoming = this.attacks.filter((a) => a.active && a.defender === n);
    if (!incoming.length) return t("لا يوجد هجوم جارٍ لتعزيزه");

    // The front closest to breaking gets the troops; sorting by how badly it is
    // losing means the reinforcement goes where it can still matter.
    const target =
      (attackId != null && incoming.find((a) => a.id === attackId)) ||
      incoming.slice().sort((a, b) => (a.ratio || 0) - (b.ratio || 0))[0];
    if (!target) return t("لا يوجد هجوم جارٍ لتعزيزه");

    // Send as many as the reserve allows, capped per order so one click cannot
    // empty the homeland.
    const send = Math.min(reserve, Math.max(200, Math.floor(this.capacityOf(n) * 0.25)));
    n.army -= send;
    target.troops += send;
    target.startTroops = (target.startTroops || target.troops) + send;
    // The defenders now fight with everything they have at that front.
    target.reinforced = send;
    target.defBoost = 1 + Math.min(0.6, send / Math.max(1, target.troops) * 0.8);
    target.stalled = 0;
    // Ongoing reinforcement costs the attacker ground for a moment: the extra
    // bodies buy time even if the math still favours the invader.
    target.progress = Math.max(0, (target.progress || 0) - 0.15);

    if (n.isPlayer) {
      this.log(`${t("أرسلت")} ${tnum(send)} ${t("جنديًا لتعزيز الجبهة")}`, "good", {
        nation: target.attacker.id,
      });
    }
    if (target.attacker.isPlayer) {
      this.log(`${natName(n)} ${t("عزّزت جبهتها بـ")} ${tnum(send)} ${t("جندي")}`, "warn", {
        nation: n.id,
      });
    }
    return null;
  }

  // Soldiers available to move to a front: everything above a garrison floor.
  fortifyReserve(n) {
    const cap = this.capacityOf(n);
    const floor = Math.max(600, cap * 0.18);
    return Math.floor(n.army - floor);
  }

  bunkerSlow(defender, a) {
    const cover = defender.agg && defender.agg.bunker ? defender.agg.bunker : 0;
    return Math.min(B.bunkerMax, cover * B.bunkerSlow);
  }

  damageArmy(n, amount, by) {
    const dmg = Math.min(n.army, Math.max(0, amount));
    n.army -= dmg;
    n.stats.losses += dmg;
    if (by) by.stats.kills += dmg;
    if (n.army <= 0) n.army = 0;
  }

  capitulate(defender, attacker) {
    this.log(`${natName(defender)} استسلمت!`, "good", { nation: defender.id });
    const { owners } = this;
    for (let i = 0; i < owners.length; i++) {
      if (owners[i] === defender.id) this.setOwner(i, attacker.id);
    }
    for (const b of defender.buildings) attacker.buildings.push(b);
    defender.buildings = [];
    this.refreshAgg(attacker);
    this.refreshAgg(defender);
    this.eliminate(defender, attacker.id);
  }

  // --------------------------------------------------------------- strikes ---

  canStrike(n) {
    if (!n.agg || !n.agg.silo) return t("تحتاج منصة صواريخ");
    const ready = n.buildings.filter((b) => b.key === "silo" && b.cd <= 0).length;
    if (ready <= 0) return t("الصاروخ قيد التجهيز");
    if (n.gold < B.missileCost) return t("الذهب غير كافٍ");
    return null;
  }

  launchStrike(n, cell, kind = "missile") {
    const cost = kind === "nuke" ? B.nukeCost : B.missileCost;
    if (!n.agg || !n.agg.silo) return t("تحتاج منصة صواريخ");
    if (n.gold < cost) return t("الذهب غير كافٍ");
    const silo = n.buildings.find((b) => b.key === "silo" && b.cd <= 0);
    if (!silo) return t("الصاروخ قيد التجهيز");
    silo.cd = kind === "nuke" ? B.missileChargeTime * 2 : B.missileChargeTime;
    n.gold -= cost;
    n.stats.strikes++;
    const targetOwner = this.owners[cell];
    this.strikes.push({
      id: uidCounter++,
      from: n.id,
      cell,
      kind,
      t: 0,
      dur: 1.5,
      x0: silo.cell % this.world.w,
      y0: (silo.cell / this.world.w) | 0,
      x1: cell % this.world.w,
      y1: (cell / this.world.w) | 0,
    });
    if (n.isPlayer) this.log(kind === "nuke" ? t("أُطلق سلاح نووي!") : t("أُطلق صاروخ كروز"), "warn");
    return null;
  }

  detonate(strike) {
    const { world } = this;
    const radius = strike.kind === "nuke" ? B.nukeRadius : B.missileRadius;
    const damage = strike.kind === "nuke" ? B.nukeDamage : B.missileDamage;
    const cx = strike.cell % world.w;
    const cy = (strike.cell / world.w) | 0;
    const by = this.byId[strike.from];
    let interceptor = null;
    // air defense check
    for (const [id, n] of this.nations) {
      if (!n.alive || !n.agg || !n.agg.aa || n.id === strike.from) continue;
      if (!n.agg.byKey.aa) continue;
      for (const b of n.agg.byKey.aa) {
        const bx = b.cell % world.w;
        const byy = (b.cell / world.w) | 0;
        const r = 26 + b.level * 6;
        if ((bx - cx) ** 2 + (byy - cy) ** 2 <= r * r && this.owners[cx + cy * world.w - 0] !== undefined) {
          interceptor = b;
          break;
        }
      }
      if (interceptor) break;
    }
    let blocked = false;
    if (interceptor && this.rng.chance(0.35 + interceptor.level * 0.1)) blocked = true;

    const affected = new Map();
    const ruinChance = strike.kind === "nuke" ? 0.55 : 0.28;
    for (let dy = -radius; dy <= radius; dy++) {
      const y = cy + dy;
      if (y < 0 || y >= world.h) continue;
      for (let dx = -radius; dx <= radius; dx++) {
        const x = cx + dx;
        if (x < 0 || x >= world.w) continue;
        if (dx * dx + dy * dy > radius * radius) continue;
        const i = y * world.w + x;
        const o = this.owners[i];
        if (o < 0) continue;
        affected.set(o, (affected.get(o) || 0) + 1);
        if (!blocked && this.rng.chance(ruinChance * 0.06)) {
          // some cells are blown into unowned ruins
          this.setOwner(i, RUIN);
        }
      }
    }
    const scale = (blocked ? 0.25 : 1) * (strike.kind === "nuke" ? 1 : 0.5);
    for (const [id, cells] of affected) {
      const n = this.byId[id];
      if (!n) continue;
      const share = cells / Math.max(1, radius * radius);
      const dmg = Math.min(n.army, damage * scale * Math.min(1, share * 2.4));
      this.damageArmy(n, dmg, by);
      // buildings in blast radius can be destroyed
      for (let k = n.buildings.length - 1; k >= 0; k--) {
        const b = n.buildings[k];
        const bx = b.cell % world.w;
        const byy = (b.cell / world.w) | 0;
        if ((bx - cx) ** 2 + (byy - cy) ** 2 <= radius * radius && this.rng.chance(0.35)) {
          n.buildings.splice(k, 1);
          this.refreshAgg(n);
        }
      }
    }
    this.explosions.push({
      x: cx,
      y: cy,
      r: radius,
      kind: strike.kind,
      t: 0,
      blocked: !!blocked,
      by: strike.from,
    });
    if (by && by.isPlayer) {
      this.log(blocked ? t("اعترض الدفاع الجوي الصاروخ!") : t("إصابة مباشرة!"), blocked ? "warn" : "good");
      if (strike.kind === "nuke") this.checkMedal("nuke");
    }
    const victim = this.nations.get(this.owners[strike.cell]);
    if (victim && victim.isPlayer) this.log(t("ضربة صاروخية على أرضك!"), "bad");
  }

  // ------------------------------------------------------------ diplomacy ---

  propose(offer) {
    // offer: {type:'ceasefire'|'alliance'|'peace', from, to, cost}
    const from = this.byId[offer.from];
    const to = this.byId[offer.to];
    if (!from || !to || !from.alive || !to.alive) return t("دولة غير متاحة");
    if (offer.type === "ceasefire") {
      if (!from.war.has(to.id)) return t("لا توجد حرب");
      // Refuse before taking the gold: an offer that cannot be accepted must not
      // cost the player a coin. A rebellion is never a negotiating partner.
      if (this.refusePeace(from, to)) return t("لا سلام مع الثوار");
      if (from.gold < B.ceasefireCost) return t("الذهب غير كافٍ");
      from.gold -= B.ceasefireCost;
      if (to.isPlayer) {
        this.offers.push({ ...offer, id: uidCounter++, at: this.time });
        return null;
      }
      // AI decides
      const willingness = this.aiAcceptsCeasefire(to, from);
      if (willingness) {
        this.makePeace(from, to);
        return null;
      }
      this.log(`${natName(to)} رفضت وقف إطلاق النار`, "warn");
      return t("مرفوض");
    }
    if (offer.type === "gift") {
      if (from.gold < B.giftCost) return t("الذهب غير كافٍ");
      from.gold -= B.giftCost;
      to.gold += B.giftCost;
      if (from.isPlayer) this.log(`أرسلت هدية إلى ${natName(to)}`, "good");
      if (to.ai) to.ai.attitude = (to.ai.attitude || 0) + 1;
      return null;
    }
    if (offer.type === "alliance") {
      if (from.ally.has(to.id)) return t("أنتما حلفاء بالفعل");
      if (from.ally.size >= 2) return t("لا يمكنك تحالف أكثر من دولتين");
      if (from.gold < 1000) return t("الذهب غير كافٍ");
      from.gold -= 1000;
      if (to.isPlayer) {
        this.offers.push({ ...offer, id: uidCounter++, at: this.time });
      } else if (this.aiAcceptsAlliance(to, from)) {
        this.formAlliance(from, to);
      } else {
        this.log(`${natName(to)} رفضت التحالف`, "warn");
        return t("مرفوض");
      }
      return null;
    }
    return t("طلب غير معروف");
  }

  aiAcceptsCeasefire(ai, other) {
    if (!ai.alive) return false;
    const losing = ai.army < other.army * 0.7;
    const weak = ai.war.size > 1 || ai.army < this.capacityOf(ai) * 0.25;
    return this.rng.chance((losing ? 0.75 : 0.35) + (weak ? 0.25 : 0) + ai.ai.skill * 0.1);
  }

  aiAcceptsAlliance(ai, other) {
    if (!ai.alive) return false;
    if (ai.ai.aggression > 1.1) return this.rng.chance(0.25);
    const friendly = !ai.war.has(other.id);
    const threatened = ai.army < this.capacityOf(ai) * 0.45;
    return this.rng.chance((friendly ? 0.35 : 0.1) + (threatened ? 0.3 : 0) + (ai.ai.attitude || 0) * 0.15);
  }

  formAlliance(a, b) {
    a.ally.add(b.id);
    b.ally.add(a.id);
    a.war.delete(b.id);
    b.war.delete(a.id);
    a.peace.delete(b.id);
    b.peace.delete(a.id);
    a.allySince = a.allySince || {};
    b.allySince = b.allySince || {};
    a.allySince[b.id] = this.time;
    b.allySince[a.id] = this.time;
    // An alliance is a defensive pact: defensive strength and troop growth get
    // a real boost, so an ally is worth keeping instead of a free liability.
    this.refreshAgg(a);
    this.refreshAgg(b);
    this.log(`تحالف بين ${natName(a)} و${natName(b)} — دفاع مشترك`, "good");
    if (a.isPlayer || b.isPlayer) this.checkMedal("alliance");
  }

  // Count of living allies (alliance value scales with this).
  allyCount(n) {
    let c = 0;
    for (const id of n.ally) {
      const o = this.byId[id];
      if (o && o.alive) c++;
    }
    return c;
  }

  // Called on the player's behalf: ask allies to join the war on a target.
  callAllies(target) {
    const p = this.player();
    if (!p || !p.alive || !target || !target.alive) return t("لا يوجد هدف");
    let joined = 0;
    let strikes = 0;
    for (const id of [...p.ally]) {
      const ally = this.byId[id];
      if (!ally || !ally.alive || ally.war.has(target.id)) continue;
      // A pact is a pact: the ally always enters the war (that alone splits the
      // enemy's front and drags its reserves). Only the *offensive* needs a
      // land border or a reachable port.
      this.declareWar(ally, target, true);
      joined++;
      const reachable = this.canReach(ally, target);
      if (reachable) {
        const ratio = (ally.army * this.attackMult(ally)) / Math.max(1, target.army * this.defenseMult(target));
        if (ratio > 0.55) {
          if (!this.launchAttack(ally, target, 0.45)) strikes++;
        }
      } else {
        // Too far to open a front: a real ally sends materiel instead. The
        // expeditionary corps joins the player's capital garrison and the war
        // chest, so even a distant pact is worth signing.
        const corps = Math.floor(ally.army * 0.12);
        const gold = Math.floor(ally.gold * 0.1);
        if (corps > 200) {
          ally.army -= corps;
          p.army = Math.min(this.capacityOf(p), p.army + corps);
          strikes++;
        }
        if (gold > 50) {
          ally.gold -= gold;
          p.gold += gold;
        }
        if (corps > 200 || gold > 50) {
          const parts = [];
          if (corps > 200) parts.push(`${tnum(corps)} ${t("جندي")}`);
          if (gold > 50) parts.push(`${tnum(gold)} ${t("ذهب")}`);
          this.log(t("{ally} أرسلت لك {what} دعماً", { ally: ally.ar, what: parts.join(t(" و")) }), "good");
        }
      }
      this.log(
        reachable
          ? `${natName(ally)} انضمت إلى حربك ضد ${natName(target)} وفتحت جبهة`
          : `${natName(ally)} أعلنت الحرب على ${natName(target)} دعماً لك`,
        "good",
        { nation: ally.id }
      );
    }
    if (!joined) return t("لم ينضم أي حليف — لا تملك تحالفات حيّة");
    if (!strikes) return null;
    // Silence is bad UX: report that they joined but are far from the front.
    this.log(`حلفاؤك في الحرب، لكن ${strikes} منهم بعيدون عن جبهة ${natName(target)}`, "info");
    return null;
  }

  // In a duel a peace offer is not just refused, it is explained: the two sides
  // are at war until one of them is gone.
  refusePeace(a, b) {
    // There is no talking to rebels. A rebellion ends in one of three ways and
    // none of them is a treaty: crushed, appeased (the land returns), or the
    // country splits. A ceasefire here would have left the player with a
    // stranger holding half their land and no way to get it back except by
    // force — which is exactly the deal the people refuse to sign.
    const rebel = (a && a.rebel && a) || (b && b.rebel && b) || null;
    if (rebel) {
      const crown = rebel === a ? b : a;
      if (crown && !crown.rebel) {
        this.log(t("🚫 لا سلام مع الثوار — الأرض تعود بالإرضاء أو بالسيف، لا بالمعاهدات"), "warn", {
          nation: crown.id,
        });
        return true;
      }
    }
    if (!this.duel) return false;
    if (!duelPeaceRefused(this, a, b)) return false;
    if (a.isPlayer || b.isPlayer) {
      this.log(t("🚫 المهمة اليومية: لا سلام بين المعسكرين — الحرب حتى النهاية"), "info", { nation: a.isPlayer ? a.id : b.id });
    }
    return true;
  }

  makePeace(a, b) {
    if (this.refusePeace(a, b)) return;
    a.war.delete(b.id);
    b.war.delete(a.id);
    this.warVersion = (this.warVersion || 0) + 1;
    a.peace.set(b.id, this.time + B.ceasefireTime);
    b.peace.set(a.id, this.time + B.ceasefireTime);
    for (const atk of this.attacks) {
      if ((atk.attacker === a && atk.defender === b) || (atk.attacker === b && atk.defender === a)) {
        atk.active = false;
      }
    }
    this.attacks = this.attacks.filter((x) => x.active);
    this.computeAllFrontiers();
    this.log(`وقف إطلاق النار بين ${natName(a)} و${natName(b)}`, "info");
  }

  answerOffer(offerId, accept) {
    const idx = this.offers.findIndex((o) => o.id === offerId);
    if (idx < 0) return;
    const offer = this.offers[idx];
    this.offers.splice(idx, 1);
    const from = this.byId[offer.from];
    const to = this.byId[offer.to];
    if (!from || !to) return;
    if (!accept) {
      this.log(`رفضت عرض ${natName(from)}`, "warn");
      return;
    }
    if (offer.type === "ceasefire") {
      // An offer that was made before a revolt (or by a rebel) can still be
      // sitting in the list. Refusing it out loud is better than a dead button.
      if (this.refusePeace(from, to)) return;
      this.makePeace(from, to);
    } else if (offer.type === "alliance") this.formAlliance(from, to);
  }

  // -------------------------------------------------------------- reclaim ---

  reclaim(n, cell) {
    const { world, owners } = this;
    if (owners[cell] !== RUIN) return t("ليست أرضًا خربة");
    // must be reachable from the player's territory
    const x = cell % world.w;
    const y = (cell / world.w) | 0;
    const near =
      (x > 0 && owners[cell - 1] === n.id) ||
      (x < world.w - 1 && owners[cell + 1] === n.id) ||
      (y > 0 && owners[cell - world.w] === n.id) ||
      (y < world.h - 1 && owners[cell + world.w] === n.id);
    if (!near) return t("الأرض الخربة بعيدة عن حدودك");
    // reclaim a small blob around the click
    let claimed = 0;
    for (let dy = -2; dy <= 2 && claimed < 16; dy++) {
      for (let dx = -2; dx <= 2 && claimed < 16; dx++) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || xx >= world.w || yy < 0 || yy >= world.h) continue;
        const i = yy * world.w + xx;
        if (owners[i] === RUIN) {
          this.setOwner(i, n.id);
          claimed++;
        }
      }
    }
    if (claimed && n.isPlayer) this.log(t("استعادة أرض خربة"), "good");
    return null;
  }

  // ------------------------------------------------------------- research ---

  researchCost(key, n) {
    const lvl = n.tech[key] || 0;
    return Math.round(55 * Math.pow(1.75, lvl));
  }

  doResearch(n, key) {
    if (!(key in n.tech)) return t("بحث غير معروف");
    if (n.tech[key] >= MAX_TECH) return t("أعلى مستوى");
    const cost = this.researchCost(key, n);
    if (n.research < cost) return t("نقاط البحث غير كافية");
    n.research -= cost;
    n.tech[key]++;
    if (n.isPlayer) {
      const def = RESEARCH.find((r) => r.key === key);
      this.log(`بحث ${natName(def)} → المستوى ${n.tech[key]}`, "good");
      if (n.tech[key] >= MAX_TECH) this.checkMedal("tech");
    }
    return null;
  }

  // ---------------------------------------------------------------- goals ---

  playerShare() {
    const p = this.player();
    if (!p || this.totalCells <= 0) return 0;
    return p.cells / this.totalCells;
  }

  checkGoal() {
    if (this.result) return;
    // A ranked Arena match has its own ending: one player reduced to nothing of
    // his half. It is checked before the lobby rules, because those would end
    // the match at the ordinary land goal instead.
    if (this.arena && this.checkArena) {
      this.checkArena();
      return;
    }
    // A two-camp match is decided by the camps, never by the land goal — and it
    // has to be checked BEFORE the lobby rules.
    //
    // This block used to sit below `if (this.lobby)`. A guest mirror always has a
    // lobby, so it never reached here: it fell into checkOnlineEnd(), which is
    // the ordinary "own N% of the land" rule. A ranked half IS half the
    // continent, so the guest's own simulation declared `result: "win"` on the
    // very first step and `update()` returned at the top ever after, because a
    // finished game does not step. Nothing the guest ordered could move, which
    // is exactly what the reported screen showed: land never changed hands.
    if (this.duel && this.campGoal) {
      const cells = (side) => {
        let n = 0;
        for (const m of this.nations.values()) if (m.alive && (m.duelSide || 0) === side) n += m.cells;
        return n;
      };
      const mine = cells(this.campGoal.side);
      const theirs = cells(3 - this.campGoal.side);
      this.campShare = mine / Math.max(1, mine + theirs);
      if (theirs <= Math.max(1, Math.round((mine + theirs) * 0.02))) return this.finish("win");
      if (mine <= Math.max(1, Math.round((mine + theirs) * 0.02))) return this.finish("lose");
      return;
    }
    if (this.lobby) {
      this.checkOnlineEnd();
      return;
    }
    const p = this.player();
    if (!p) return;
    const share = this.playerShare();
    if (share >= this.goal) this.finish("win");
  }

  // Online victory: reach the land goal (normal/coop), own the whole arena
  // (coop with several humans), or be the last human standing (FFA).
  humanCells() {
    let cells = 0;
    for (const n of this.nations.values()) if (n.isPlayer && n.alive) cells += n.cells;
    return cells;
  }

  checkOnlineEnd() {
    if (this.result || !this.lobby) return;
    const total = Math.max(1, this.totalCells);
    // An AI nation reaching the land goal ends the match against the humans.
    for (const n of this.nations.values()) {
      if (n.isPlayer || !n.alive) continue;
      if (n.cells / total >= this.goal) return this.finish("lose", { reason: "ai", by: n.id });
    }
    const alive = [...this.nations.values()].filter((n) => n.isPlayer && n.alive);
    if (this.onlineMode === "coop" && alive.length) {
      if (this.humanCells() / total >= this.goal) return this.finish("win", { winners: alive.map((n) => n.seat) });
    }
    if (this.onlineMode === "ffa") {
      for (const n of alive) if (n.cells / total >= this.goal) return this.finish("win", { winners: [n.seat] });
      if (alive.length <= 1) return this.finish("win", { winners: alive.map((n) => n.seat) });
      return;
    }
    for (const n of alive) {
      if (n.cells / Math.max(1, this.totalCells) >= this.goal) {
        return this.finish("win", { winners: [n.seat] });
      }
    }
    if (!alive.length) {
      // everyone is out: the last seat standing (even if now eliminated) takes it
      const winners = this.winners && this.winners.length ? this.winners : [];
      return this.finish(winners.length ? "win" : "lose", { winners });
    }
  }

  finish(result, extra = {}) {
    if (this.result) return;
    if (this.mySeat == null && this.lobby) this.mySeat = this.lobby.you != null ? this.lobby.you : null;
    const p = this.player();
    this.result = result;
    this.winners = extra.winners || null;
    if (result === "win" && p) {
      this.awardXP(500 * this.goal, p);
      if (this.playerShare() >= 0.5) this.unlockMedal("world_ruler");
      if ((this.lostHalfAt || Infinity) < (this.wonAt || Infinity)) this.unlockMedal("comeback");
    }
    const me = this.lobby ? this.nationOfSeat(this.mySeat) || this.player() : p;
    const stats = {
      result,
      reason: extra.reason || null,
      by: extra.by != null ? extra.by : null,
      seat: this.mySeat != null ? this.mySeat : null,
      time: this.time,
      share: me ? me.cells / Math.max(1, this.totalCells) : 0,
      cells: me ? me.cells : 0,
      conquered: this.stats.conquered,
      attacks: this.stats.attacks,
      built: this.stats.built,
      xp: Math.round(this.xpTotal || 0),
      rank: this.rankName(p),
    };
    this.summary = stats;
    this.log(result === "win" ? t("🏆 النصر! سيطرت على الأرض") : t("💀 الهزيمة"), result === "win" ? "good" : "bad");
    if (this.onEnd) this.onEnd(stats);
  }

  awardXP(amount, n) {
    if (!n || !n.isPlayer) return;
    this.xpTotal = (this.xpTotal || 0) + amount;
    this.xp = this.xpTotal;
  }

  rankIndex() {
    const xp = this.xpTotal || 0;
    let idx = 0;
    for (let i = 0; i < RANKS.length; i++) if (xp >= RANKS[i].xp) idx = i;
    return idx;
  }

  rankName(n) {
    // RANKS translated itself once, at module load, so .ar holds whichever
    // language was active then. Read the active language here instead, or an
    // Arabic rank shows up in the English build after a switch.
    const rank = RANKS[this.rankIndex()];
    const en = getLang() === "en";
    return (en ? rank.nameEn || rank.en : rank.nameAr) || rank.ar;
  }

  unlockMedal(id) {
    this.medals = this.medals || new Set();
    if (this.medals.has(id)) return;
    this.medals.add(id);
    if (this.onMedal) this.onMedal(id);
  }

  checkMedal(kind) {
    const p = this.player();
    if (!p) return;
    if (kind === "capital_capture" && p.stats.capitals >= 3) this.unlockMedal("capital_hunter");
    if (kind === "nuke") this.unlockMedal("nuke_them");
    if (kind === "build" && this.stats.built >= 25) this.unlockMedal("builder");
    if (kind === "tech") this.unlockMedal("tech_master");
    if (kind === "alliance") this.unlockMedal("alliance_king");
    if (kind === "naval" && p.stats.naval >= 3) this.unlockMedal("navy");
    if (p.stats.captures >= 1) this.unlockMedal("first_blood");
    if (p.stats.captures >= 5) this.unlockMedal("five_nations");
    if (p.stats.captures >= 10) this.unlockMedal("ten_nations");
    if (p.army >= 1e6) this.unlockMedal("billion_troops");
    if (this.rankIndex() >= RANKS.length - 1) this.unlockMedal("emperor");
  }

  // An idle player should not be wiped out in the first two minutes: while the
  // opening grace is running (or the player has done nothing at all), an
  // offensive cannot finish them off. This is a floor under the difficulty
  // curve, not a cheat — once the player takes land, the gloves are off.
  playerProtectedFrom(p, attacker) {
    if (!p || !p.isPlayer) return false;
    const elapsed = this.time - (this.openedAt || 0);
    const idle = (p.stats.captures || 0) === 0;
    return idle && elapsed < 150 && p.cells < attacker.cells * 0.5;
  }

  // Grace period at the start of a match (the classic 25s ceasefire).
  startCeasefire(seconds) {
    this.ceasefireEndsAt = this.time + Math.max(0, seconds);
    this.openedAt = this.ceasefireEndsAt;
  }

  get ceasefireLeft() {
    if (!this.openedAt) return 0;
    return Math.max(0, this.openedAt - this.time);
  }

  // ----------------------------------------------------------------- tick ---

  update(dt) {
    if (this.paused || this.result) return;
    if (this.onlinePhase === "lobby") return; // frozen until the host starts
    const scaled = dt * this.speed;
    if (scaled <= 0) return;
    this.time += scaled;
    const step = Math.min(scaled, 0.25);
    const iterations = Math.max(1, Math.ceil(step / 0.09));
    const sub = step / iterations;
    for (let k = 0; k < iterations; k++) this.substep(sub);
    // resolve finished attacks (survivors march back into the reserve army)
    for (const a of this.attacks) {
      if (!a.active && a.troops > 0) {
        a.attacker.army += a.troops;
        a.troops = 0;
      }
    }
    this.attacks = this.attacks.filter((a) => a.active && a.troops > 0);
    this.checkGoal();
  }

  substep(dt) {
    const { world, owners } = this;

    for (const n of this.nations.values()) {
      if (!n.alive) continue;
      if (!n.agg) this.refreshAgg(n);
      const rate = this.resourceRate(n);
      const skill = n.ai ? n.ai.skill : 0.5;
      n.gold += rate.gold * dt * (n.isPlayer ? 1 : 0.6 + skill * 0.5);
      n.research += rate.research * dt * (n.isPlayer ? 1 : 0.7);
      // The cabinet is paid out of the same treasury. This is the whole point of
      // ministers being a decision: the income line is up, the treasury line is
      // down, and the player can see both.
      if (n.cabinet) {
        const paid = payCabinet(n.cabinet, n.gold, dt);
        n.gold = paid.gold;
        for (const gone of paid.resigned) {
          // Only the player's own cabinet is news; the AI has no screen to read.
          if (n.isPlayer) {
            this.log(
              t("{who} استقال — الخزينة لا تكفي أجره", { who: gone.name }),
              "bad",
            );
          }
        }
      }
      n.cap = this.capacityOf(n);

      // troop growth / melt
      if (n.isPlayer && this.melt) {
        const sell = Math.min(n.army, n.army * 0.02 * dt + 0.5);
        n.army -= sell;
        n.gold += sell * 0.085;
      } else {
        const cap = n.cap;
        // Under siege a country cannot raise a fresh army behind a collapsing
        // front. In an ordinary world war that does not matter — the attacker is
        // one of five neighbours and the defender keeps recruiting nationally. In
        // a ranked duel there is exactly ONE front, and both halves were refilling
        // at full rate while it burned: measured, the defender's army fell from
        // 176 000 to 118 000 and then climbed back, the attacker/defender ratio
        // never settled, and the capture rate decayed from 201 to 117 cells/s
        // mid-match. An offensive that stalls forever is the "slow" the player sees.
        //
        // Recruitment is throttled by the fraction of the country still held, so a
        // half that has lost most of its land cannot sustain the army defending it.
        // It still recruits — a beaten player always has something to fight with.
        const siege = this.arenaUnderSiege(n);
        if (n.army < cap * 1.05) {
          n.army += this.troopRate(n) * siege * dt;
          if (n.army > cap) n.army = cap + (n.army - cap) * 0.02;
        }
      }
      if (n.army < 0) n.army = 0;

      // The people: mood drifts toward what the policy earns it, and a country
      // pushed to zero rises up. Bots run the same machinery, so an AI that
      // fleeces its citizens can lose half its land to its own rebels.
      this.stepHappiness(n, dt);
      if (n.revolt) this.checkRevoltOutcome(n);

      // building cooldowns
      for (const b of n.buildings) {
        if (b.cd > 0) b.cd = Math.max(0, b.cd - dt);
      }
      // Passive small-scale AI economy handled in the ai module.
      // NOTE: this used to be gated on `!this.lobby` — but every online match
      // HAS a lobby object, so in online mode all 230+ AI nations stood still
      // while only their armies grew: the world map never moved and the other
      // players were the only thing happening. The lobby only matters during
      // the lobby phase, which is already frozen above (onlinePhase check).
      if (!n.isPlayer && n.ai && !n.ai.lite) this.stepAI(n, dt);
      if (!n.isPlayer && n.ai) {
        // Bots are not immune to their own people: they keep a policy line too,
        // centred on the same defaults a player starts with, and a warlord
        // personality now and then squeezes harder (and pays for it).
        n.tax = n.ai.personality === "trader" ? 5 : n.ai.personality === "warlord" ? 6 : 4;
        n.wages = n.ai.personality === "warlord" ? 4 : 5;
        n.shopTax = n.ai.personality === "builder" ? 5 : 4;
      }
    }

    // combat
    for (const a of this.attacks) {
      if (a.active) this.stepAttack(a, dt);
    }

    // AI nations reclaim their ruined land quickly (the human has to click).
    if (this.ruins && this.ruins.size && this.time % 0.5 < dt) {
      let budget = 6;
      for (const cell of this.ruins) {
        if (budget-- <= 0) break;
        const { world, owners } = this;
        const x = cell % world.w;
        const y = (cell / world.w) | 0;
        let owner = -1;
        let landing = -1;
        if (x > 0 && owners[cell - 1] >= 0) {
          owner = owners[cell - 1];
          landing = cell - 1;
        } else if (x < world.w - 1 && owners[cell + 1] >= 0) {
          owner = owners[cell + 1];
          landing = cell + 1;
        } else if (y > 0 && owners[cell - world.w] >= 0) {
          owner = owners[cell - world.w];
          landing = cell - world.w;
        } else if (y < world.h - 1 && owners[cell + world.w] >= 0) {
          owner = owners[cell + world.w];
          landing = cell + world.w;
        }
        if (owner < 0 || this.rng.chance(0.35)) continue;
        this.setOwner(cell, owner);
        void landing;
      }
    }

    // missiles
    for (const s of this.strikes) {
      s.t += dt;
      if (s.t >= s.dur) {
        this.detonate(s);
        s.done = true;
      }
    }
    this.strikes = this.strikes.filter((s) => !s.done);
    for (const e of this.explosions) e.t += dt;
    this.explosions = this.explosions.filter((e) => e.t < 1.6);

    // expired offers
    if (this.time % 5 < dt) {
      this.offers = this.offers.filter((o) => this.time - o.at < 30);
    }
  }

  stepAI(n, dt) {
    const ai = n.ai;
    // cheap continuous behaviour
    if (n.buildings.length < 40 && this.rng.chance(dt * 0.5 * ai.buildRate)) this.aiBuild(n);
    if (this.rng.chance(dt * 0.35)) this.aiResearch(n);
    ai.nextThink -= dt;
    if (ai.nextThink <= 0) {
      ai.nextThink = 1.2 + this.rng.float() * 1.6;
      this.aiThink(n);
    }
    ai.nextWar -= dt;
    if (ai.nextWar <= 0) {
      ai.nextWar = Math.max(18, (80 / (0.5 + ai.sizeFactor)) * (1.4 - ai.aggression) + this.rng.float() * 30);
      this.aiConsiderWar(n);
    }
    // Opening pressure: until the human has been in a war, a few neighbours
    // check every few seconds whether it is time.
    //
    // Without this the player's first war simply waited for whichever AI
    // happened to roll its 18–40 s dice in the player's favour, which measured
    // out at 3–5 minutes or never. The guarantee the player asked for — an
    // attack inside the opening three minutes — cannot be left to that lottery.
    if (!n.isPlayer && !this.openingWarDone()) {
      ai.openingTick = (ai.openingTick || 0) - dt;
      if (ai.openingTick <= 0) {
        ai.openingTick = 2 + this.rng.float() * 2;
        const p = this.player();
        if (p && p.alive && this.adjacent(n, p)) this.aiConsiderWar(n, true);
      }
    }
    ai.nextPeace -= dt;
    if (ai.nextPeace <= 0) {
      ai.nextPeace = 40 + this.rng.float() * 60;
      this.aiConsiderPeace(n);
    }
    if (n.agg && n.agg.silo && this.rng.chance(dt * 0.01 * ai.aggression)) this.aiStrike(n);
  }

  aiBuild(n) {
    const p = n.ai.personality;
    const weights = {
      builder: { city: 3, factory: 3, lab: 2.4, port: 1, base: 1.4, bunker: 1.2, silo: 0.5, aa: 0.4 },
      warlord: { city: 2, factory: 2, lab: 1, port: 0.7, base: 3, bunker: 1.8, silo: 1.4, aa: 0.9 },
      trader: { city: 2.5, factory: 3.5, lab: 1.6, port: 2.4, base: 1, bunker: 0.8, silo: 0.6, aa: 0.5 },
      opportunist: { city: 2, factory: 2.2, lab: 1.4, port: 1.4, base: 2, bunker: 1.4, silo: 1, aa: 0.7 },
    }[p];
    const keys = BUILDINGS.map((b) => b.key);
    const maxByCells = Math.max(2, Math.min(26, Math.floor(n.cells / 14)));
    if (n.buildings.length < maxByCells && n.gold > 400) {
      let pick = null;
      for (const key of keys) {
        const w = weights[key];
        if (!w) continue;
        const cost = this.buildingCost(key, 1);
        if (n.gold < cost) continue;
        const count = n.buildings.filter((b) => b.key === key).length;
        const want = Math.max(1, Math.round(w * maxByCells / 8));
        if (count >= want) continue;
        if (key === "silo" && n.cells < 60) continue;
        if (this.rng.chance(0.5)) {
          pick = key;
          break;
        }
        pick = pick || key;
      }
      if (pick && this.freeBuild(n, pick)) return;
    }
    // upgrade something affordable
    if (n.gold > 2600 && n.buildings.length && this.rng.chance(0.5)) {
      const b = this.rng.pick(n.buildings);
      if (b && b.level < 5 && n.gold >= this.buildingCost(b.key, b.level + 1)) {
        this.upgradeBuilding(n, b);
      }
    }
  }

  aiResearch(n) {
    const order = {
      builder: ["economy", "population", "logistics", "defense", "weapons", "artillery"],
      warlord: ["weapons", "logistics", "artillery", "defense", "population", "economy"],
      trader: ["economy", "population", "logistics", "defense", "weapons", "artillery"],
      opportunist: ["weapons", "economy", "logistics", "artillery", "defense", "population"],
    }[n.ai.personality];
    for (const key of order) {
      if (n.tech[key] >= MAX_TECH) continue;
      if (n.research >= this.researchCost(key, n)) {
        this.doResearch(n, key);
        return;
      }
    }
  }

  aiThink(n) {
    // make sure a war we are in still has an offensive running
    for (const enemyId of n.war) {
      const enemy = this.byId[enemyId];
      if (!enemy || !enemy.alive) continue;
      const running = this.attacks.some((a) => a.attacker === n && a.defender === enemy && a.active);
      if (running) continue;
      if (!this.canReach(n, enemy)) continue;
      const ratio = n.army / Math.max(1, enemy.army);
      // A nation that has been attacked fights back with whatever it has.
      //
      // The strength gate below is sensible for picking a fight, but it also
      // meant that a defender being ground down by a much bigger attacker never
      // launched a counter-offensive — it just lost. Provoked wars skip the
      // gate: if launching fails for a real reason (no reserve, no border) it
      // fails, but the attempt is made.
      const defensive = enemy.isPlayer && this.provokedByPlayer(n);
      if (defensive) {
        // A nation fighting for its life does not keep pushing two other fronts
        // while its capital is being overrun: it pulls one offensive back and
        // puts those soldiers in front of the invader. Without this, a defender
        // with a full war budget was mathematically unable to counter-attack —
        // every soldier it had was already committed elsewhere.
        const own = this.attacks.filter((a) => a.active && a.attacker === n && a.defender !== enemy);
        if (own.length >= 2) {
          const weakest = own.slice().sort((a, b) => (a.ratio || 0) - (b.ratio || 0))[0];
          this.retreat(weakest.id);
        }
      }
      // The opening war on the human is exempt from the strength gate: the
      // player is at their troop cap by the first minute while every neighbour
      // is still filling up, so a strict comparison made the early declaration a
      // dead letter — war announced at 70 s, no soldier moved until minute four.
      // The raid is small and its supply line is capped, which is what keeps it
      // a fight rather than an execution.
      const openingWar = enemy.isPlayer && this.time - (this.openedAt || 0) < 360;
      const strongEnough = defensive || openingWar || ratio > 0.55 * (1.4 - n.ai.aggression * 0.4) || n.army > this.capacityOf(n) * 0.8;
      // A human is never knocked out in the opening minutes. The attacker may
      // take ground — that is the fight — but it cannot finish the player off
      // before they have had a chance to play.
      // This used to skip the whole offensive for the first three minutes "so
      // the human is never knocked out early" — but capitulation is already
      // guarded in stepAttack, so all it did was declare a war on the player
      // and then stand still for two and a half minutes. The player asked to be
      // attacked, not to be told about it.
      if (strongEnough) {
        if (this.rng.chance(defensive ? 0.9 : 0.55 + n.ai.aggression * 0.2)) {
          // The opening war on the human is a probing raid, not a full
          // invasion: the point is that the player sees the attack coming
          // inside the first three minutes, not that they are erased before
          // they have spent a single gold coin. Full-strength offensives
          // resume after the opening.
          const openingRaid = enemy.isPlayer && this.time - (this.openedAt || 0) < 360;
          // One order per front. launchAttack() on a front that is already
          // running *reinforces* it and raises `ordered`, and `ordered` sets how
          // many troops the supply line keeps feeding in — so re-ordering the
          // same war on every think tick compounded into a 29 000-strong
          // invasion out of an 8 % raid and erased an idle player at minute
          // five. The automatic supply line already keeps a live front fed.
          const running = this.attacks.some((a) => a.active && a.attacker === n && a.defender === enemy);
          if (running) continue;
          if (openingRaid) {
            const already = this.attacks.filter((a) => a.active && a.defender === enemy).length;
            if (already < 2) this.launchAttack(n, enemy, this.rng.range(0.3, 0.5));
          } else {
            this.launchAttack(n, enemy, this.rng.range(0.35, 0.7));
          }
        }
      }
      // pull back hopeless pushes
      for (const a of this.attacks) {
        if (a.attacker === n && a.ratio < 0.3 && this.rng.chance(0.25)) this.retreat(a.id);
      }
    }
  }

  // Has this nation itself been touched by the human? (War is already declared
  // by the time aiThink runs, so check the provocation ledger.)
  provokedByPlayer(n) {
    const p = this.player();
    if (!p || !p.provoked) return false;
    if (p.provoked.has(n.id)) return true;
    for (const allyId of n.ally) if (p.provoked.has(allyId)) return true;
    return false;
  }

  // Has the player ever given this nation a reason to fight? True when the
  // player attacked it, attacked one of its allies, or already has a live
  // offensive against it. A bot with no answer here leaves the human alone.
  playerProvoked(n, p) {
    if (!p || !p.isPlayer || !n) return false;
    if (p.war.has(n.id)) return true;              // already at war
    if (p.provoked && p.provoked.has(n.id)) return true;   // hit us directly
    for (const id of n.ally) if (p.provoked && p.provoked.has(id)) return true; // hit our ally
    for (const a of this.attacks) if (a.active && a.attacker === p && a.defender === n) return true;
    return false;
  }

  // The window in which a neighbour is expected to open the war on the human.
  openingAttackWindow(p) {
    if (!p || !p.isPlayer || !p.alive) return false;
    const elapsed = this.time - (this.openedAt || 0);
    return elapsed >= 65 && elapsed <= 175 && p.war.size === 0;
  }

  // Rises from 0 at 55 s to almost certain by 160 s, so the first war lands
  // inside the player's three-minute window in essentially every match.
  openingAttackChance(p) {
    const elapsed = this.time - (this.openedAt || 0);
    return Math.min(0.97, 0.26 + (elapsed - 65) * 0.015);
  }

  // True once the human has been at war at least once. Used only to decide
  // whether the fast opening scan is still needed.
  openingWarDone() {
    const p = this.player();
    if (!p) return true;
    if (p.war.size > 0) {
      this.openingWarSeen = true;
      return true;
    }
    return !!this.openingWarSeen;
  }

  aiConsiderWar(n, openingPass = false) {
    // The opening pass skips the war budget: during the first three minutes a
    // border nation of the human is supposed to open that war even if it is
    // already busy elsewhere. Every other consideration still applies below.
    if (!openingPass) {
      if (n.war.size >= 2 && n.ai.aggression < 1.1) return;
      // Two simultaneous wars per nation. Without this, a strong AI kept opening
      // a new front every time it finished one, and the attack table filled up so
      // a defender could never get a counter-offensive in edgewise (the cap is
      // global, 150, and it was already full).
      const ownWar = this.attacks.filter((a) => a.active && a.attacker === n).length;
      if (ownWar >= 2) return;
    }
    const candidates = [];
    const targets = [...n.def.neighbors];
    if (this.hasPort(n) && this.rng.chance(0.45)) {
      const reach = this.navalReach(n);
      for (const id of n.def.sea) if (reach.has(id)) targets.push(id);
    }
    for (const id of targets) {
      const other = this.byId[id];
      if (!other || !other.alive) continue;
      if (n.ally.has(id)) continue;
      if (n.peace.get(id) > this.time) continue;
      if (n.war.has(id)) continue;
      // don't dogpile a nation that is already collapsing
      const strength = other.army * this.attackMult(other);
      const mine = n.army * this.attackMult(n) * (1 + n.ai.aggression * 0.35);
      const p0 = other.isPlayer ? other : null;
      const isPlayerTarget = !!p0;
      if (isPlayerTarget) {
        // The opening rule comes first and overrides the general war budget: a
        // neighbour of the human is expected to press the attack while the match
        // is young, even if it is already busy elsewhere. Without this exemption
        // the "attack within three minutes" guarantee was silently impossible —
        // every neighbour had already spent its war budget on other AI nations by
        // the time the player was eligible.
        const opening = openingPass && this.openingAttackWindow(p0);
        if (opening && !this.playerProvoked(n, p0)) {
          if (!n.war.has(p0.id) && this.adjacent(n, p0) && this.rng.chance(this.openingAttackChance(p0))) {
            candidates.push({ id: p0.id, score: 1e6 });
          }
          continue;
        }
        // The bots mostly leave the human alone — but not always, and not
        // forever.
        //
        // A provoked nation always fights back, and so do its allies. An
        // unprovoked AI only picks the human occasionally: a rising chance over
        // the first few minutes, gated on being genuinely stronger, so an idle
        // player can be attacked without the map turning into a dogpile. This
        // is the middle ground between "never attacked" (which the world felt
        // dead) and "attacked from minute one" (which felt unfair).
        const provoked = this.playerProvoked(n, p0);
        if (!provoked) {
          // The player asked for the first attack inside three minutes, every
          // time. Being "stronger" cannot be the gate for that, because in the
          // opening minutes nobody is much stronger than anybody: the map opens
          // with comparable armies, so the previous gate produced one attack in
          // ten matches. What guards the player instead is TIME (nothing before
          // ~70 s) and a hard one-attacker limit (see below), not a strength
          // comparison.
          const elapsed = this.time - (this.openedAt || 0);
          if (elapsed < 70) continue;
          // After the 70 s mark the chance climbs steeply, so by the three
          // minute mark the human has certainly been noticed.
          const minutes = elapsed / 60;
          const opening = elapsed < 180 ? 0.16 + (minutes - 1) * 0.34 : 0.5;
          const chance = Math.min(0.55, opening);
          if (strength < 1) continue;              // never attack a nation with no army
          // Only refuse if the player is vastly stronger (3x): a modest edge is
          // no reason for the whole world to sit still.
          if (mine < strength * 0.34) continue;
          if (!this.rng.chance(chance * (n.ai.aggression || 1))) continue;
        }
        const elapsed = this.time - (this.openedAt || 0);
        const aggressive = (p0.stats.captures || 0) >= 2;
        // Once provoked, a short grace period still applies so the very first
        // skirmish does not instantly become a three-front war.
        const grace = this.mode === "daily" ? 30 : 60;
        if (elapsed < grace) continue;
        if (!aggressive && mine < strength * 1.45) continue;
        if (aggressive && mine < strength * 1.1) continue;
        const alreadyAtWar = [...p0.war].some((id) => id !== other.id && this.byId[id]?.alive);
        // Two simultaneous attackers is plenty for a player who has not taken
        // anything yet; the old limit of 1 meant a player who fought one war off
        // was invisible to the rest of the world.
        const limit = aggressive ? 3 : 2;
        if (alreadyAtWar && [...p0.war].length >= limit) continue;
      }
      // A declared target that is not a nation (a ruin) is skipped; otherwise the
      // shared strength gate. The human already went through the opening rules
      // above, so they must not be filtered again by this line — that double
      // gate is why the first attack landed at minute four instead of minute two.
      const alreadyCleared = isPlayerTarget && !this.playerProvoked(n, p0);
      if (!alreadyCleared && mine < strength * 0.75) continue;
      const juicy = other.cells / Math.max(1, n.cells);
      const score = (mine / Math.max(1, strength)) * (0.5 + juicy) * this.rng.range(0.6, 1.5);
      candidates.push({ id, score });
    }
    if (!candidates.length) return;
    candidates.sort((a, b) => b.score - a.score);
    // AI avoids attacking a human that is far stronger, and hesitates early on.
    let target = candidates[0];
    const tn = this.byId[target.id];
    if (tn && tn.isPlayer && (tn.cells > n.cells * 2.2 || this.time < 25)) {
      target = candidates.find((c) => !this.byId[c.id]?.isPlayer) || target;
    }
    if (!target) return;
    if (this.rng.chance(0.55 * n.ai.aggression)) {
      const other = this.byId[target.id];
      // AI-vs-AI declarations are logged by the throttled branch below, so
      // declareWar must not also write its own line — otherwise the feed got one
      // entry per declaration (219 of them in a 400s sim) and drowned everything
      // the player actually cares about.
      this.declareWar(n, other, !n.isPlayer && !other.isPlayer);
      if (!n.isPlayer && !other.isPlayer) {
        // The log used to show AI-vs-AI wars only when a player neighbour was
        // involved, so the world could burn without the human ever reading a
        // word about it — which is exactly why "the bots only attack me" was a
        // reasonable read of the screen. Surface wars anywhere, throttled so the
        // feed stays readable.
        this.aiWarLog = this.aiWarLog || { last: 0 };
        if (this.time - this.aiWarLog.last > 9) {
          this.aiWarLog.last = this.time;
          this.log(`${natName(n)} أعلنت الحرب على ${natName(other)}`, "info", { nation: other.id });
        }
      }
    }
  }

  aiConsiderPeace(n) {
    const p = this.player();
    for (const enemyId of [...n.war]) {
      const enemy = this.byId[enemyId];
      if (!enemy || !enemy.alive) {
        n.war.delete(enemyId);
        continue;
      }
      // Nobody negotiates with a rebellion — not the crown, not the rebels, and
      // not another AI. Without this the bots paid the ceasefire price every
      // few seconds for a peace that can never be signed.
      if (n.rebel || enemy.rebel) continue;
      const losing = n.army < enemy.army * 0.6 || n.cells < n.originalCells * 0.55;
      if (losing && this.rng.chance(0.45)) {
        if (n.gold >= B.ceasefireCost) {
          this.propose({ type: "ceasefire", from: n.id, to: enemy.id });
        }
      } else if (p && enemyId === p.id && n.army > p.army * 0.5 && this.rng.chance(0.15)) {
        if (n.gold >= B.ceasefireCost) this.propose({ type: "ceasefire", from: n.id, to: p.id });
      }
    }
    // alliances with friendly neutrals
    if (n.ally.size === 0 && this.rng.chance(0.12 * (n.ai.personality === "trader" ? 2 : 1))) {
      const opts = n.def.neighbors
        .map((id) => this.byId[id])
        .filter((o) => o && o.alive && !n.war.has(o.id) && !o.isPlayer);
      if (opts.length) {
        const other = this.rng.pick(opts);
        if (this.aiAcceptsAlliance(other, n)) this.formAlliance(n, other);
      }
    }
  }

  aiStrike(n) {
    const p = this.player();
    if (!p || !p.alive) return;
    // only strike nations we are at war with
    const enemies = [...n.war].map((id) => this.byId[id]).filter((e) => e && e.alive);
    if (!enemies.length) return;
    if (n.army < this.capacityOf(n) * 0.5) return;
    const enemy = this.rng.pick(enemies);
    if (!enemy.capital || this.owners[enemy.capital] !== enemy.id) return;
    if (n.gold < B.missileCost || !n.buildings.some((b) => b.key === "silo" && b.cd <= 0)) return;
    this.launchStrike(n, enemy.capital);
  }

  // ------------------------------------------------------------- online jobs ---

  onlineLobby() {
    if (!this.lobby) return null;
    const hostId = this.lobby.owner;
    const hostNation = hostId != null ? this.nationOfSeat(hostId) : null;
    const ready = this.lobby.seats.every((st) => st.ready || st.disconnected);
    return {
      map: this.lobby.map || "world",
      era: this.era,
      goal: this.goal,
      mode: this.onlineMode,
      aiLevel: this.aiLevel,
      hostSeat: hostId,
      hostNation: hostNation ? { ar: hostNation.ar, x: hostNation.def.x, y: hostNation.def.y } : null,
      ready,
      seats: this.lobby.seats.map((st) => {
        const n = this.nationOfSeat(st.id);
        return {
          id: st.id,
          name: st.name,
          ready: !!st.ready,
          disconnected: !!st.disconnected,
          nationId: st.nationId,
          nation: n ? n.ar : null,
          iso: n && n.def ? n.def.iso : "",
          color: n && n.def ? n.def.color : null,
          difficulty: n && n.def ? n.def.difficulty : 1,
          cells: n ? n.cells : 0,
          start: n && n.def ? { x: n.def.x, y: n.def.y } : null,
          eliminated: st.eliminated || false,
        };
      }),
      chat: this.lobby.chat || [],
    };
  }

  setSeatReady(seat, ready) {
    const st = this.lobby && this.lobby.seats.find((x) => x.id === seat);
    if (!st) return t("مقعد غير موجود");
    st.ready = !!ready;
    return null;
  }

  setSeatNation(seat, nationId) {
    const st = this.lobby && this.lobby.seats.find((x) => x.id === seat);
    if (!st) return t("مقعد غير موجود");
    if (this.onlinePhase !== "lobby") return t("المباراة بدأت");
    const nation = this.byId[nationId];
    if (!nation || !nation.def) return t("دولة غير صالحة");
    if (this.lobby.seats.some((x) => x.id !== seat && x.nationId === nationId)) return t("الدولة محجوزة");
    const old = this.byId[st.nationId];
    st.nationId = nationId;
    st.ready = false;
    if (old) {
      old.isPlayer = false;
      old.seat = null;
      old.ai = this.makeAI(old);
      this.seatByNation.delete(old.id);
    }
    nation.isPlayer = true;
    nation.seat = seat;
    nation.ai = null;
    if (nation.capital < 0) nation.capital = this.world.capitalCandidate(nation.id);
    this.seatByNation.set(nationId, seat);
    this.log(`${st.name} اختار ${natName(nation)}`, "info");
    return null;
  }

  makeAI(n) {
    const level = this.aiLevel;
    const defaults = {
      aggression: { easy: 0.5, normal: 0.78, hard: 1.05, brutal: 1.35 }[level] || 0.78,
      skill: { easy: 0.55, normal: 0.8, hard: 1.0, brutal: 1.22 }[level] || 0.8,
      buildRate: level === "easy" ? 0.6 : level === "normal" ? 1 : level === "hard" ? 1.35 : 1.7,
      sizeFactor: Math.min(1.5, Math.max(0.55, Math.log10(n.cells + 10) / 2.2)),
      nextThink: 1,
      nextBuild: 2,
      nextWar: 40,
      nextPeace: 60,
      nextDiplo: 40,
      strikes: 0,
      target: -1,
      personality: "opportunist",
      lite: n.cells < 6,
    };
    if (!n.agg) this.refreshAgg(n);
    return defaults;
  }

  setSeatDisconnected(seat, on) {
    const st = this.lobby && this.lobby.seats.find((x) => x.id === seat);
    if (!st) return;
    st.disconnected = !!on;
    if (on) {
      this.disconnected.add(seat);
      const n = this.nationOfSeat(seat);
      // the AI takes over until the player comes back
      if (n && n.alive) n.ai = n.ai || this.makeAI(n);
    } else {
      this.disconnected.delete(seat);
      const n = this.nationOfSeat(seat);
      if (n && n.alive && st.ready) n.ai = null;
    }
  }

  startOnline() {
    if (this.onlinePhase !== "lobby") return t("المباراة بدأت بالفعل");
    if (this.lobby.seats.some((st) => !st.ready && !st.disconnected)) return t("ليس كل اللاعبين جاهزين");
    this.onlinePhase = "playing";
    this.startCeasefire(this.lobby.ceasefire ?? 25);
    for (const st of this.lobby.seats) {
      const n = this.nationOfSeat(st.id);
      if (n && n.ai) n.ai = null;
      st.ready = true;
    }
    this.log(t("بدأت المباراة!"), "good");
    return null;
  }

  onlineRematch() {
    if (!this.lobby) return t("لا توجد مباراة أونلاين");
    this.result = null;
    this.winners = null;
    this.attacks = [];
    this.strikes = [];
    this.explosions = [];
    this.feed = [];
    this.offers = [];
    this.time = 0;
    this.openedAt = 0;
    this.xpTotal = 0;
    this.surrendered.clear();
    this.disconnected.clear();
    this.onlinePhase = "lobby";
    for (const n of this.nations.values()) {
      n.alive = true;
      n.cells = 0;
      n.war.clear();
      n.ally.clear();
      n.peace.clear();
      n.buildings = [];
      n.stats = { kills: 0, losses: 0, captures: 0, capitals: 0, strikes: 0, naval: 0 };
      this.refreshAgg(n);
    }
    for (const st of this.lobby.seats) {
      const n = this.nationOfSeat(st.id);
      if (n) n.isPlayer = true;
    }
    this.restoreInitialOwnership();
    for (const n of this.nations.values()) {
      n.originalCells = n.cells;
      this.refreshAgg(n);
      const cap = this.capacityOf(n);
      n.army = Math.floor(cap * (n.isPlayer ? 0.45 : 0.5));
      n.gold = n.isPlayer ? 1400 : 600;
    }
    this.computeAllFrontiers();
    this.ownerVersion++;
    this.log(t("مباراة جديدة — الجميع جاهز؟"), "info");
    return null;
  }

  addChat(seat, text) {
    if (!this.lobby) return t("لا توجد غرفة");
    const st = this.lobby.seats.find((x) => x.id === seat);
    if (!st) return t("مقعد غير موجود");
    const clean = String(text || "").slice(0, 240).replace(/[<>]/g, "");
    if (!clean.trim()) return t("رسالة فارغة");
    this.lobby.chat = this.lobby.chat || [];
    this.lobby.chat.push({ seat, name: st.name, text: clean, t: Math.round(this.time) });
    if (this.lobby.chat.length > 60) this.lobby.chat.shift();
    return null;
  }

  // Snapshot used for rematches in online lobbies.
  snapshotOwnership() {
    return Int16Array.from(this.owners);
  }

  restoreInitialOwnership() {
    const snap = this.lobby && this.lobby.initialOwners;
    if (!snap || snap.length !== this.owners.length) return;
    this.owners.set(snap);
    this.dirtyCells = this.dirtyCells || [];
    this.dirtyCells.length = 0;
    this.fullRepaint = (this.fullRepaint || 0) + 1;
    this.ownerVersion = (this.ownerVersion || 0) + 1;
    this.ruins = new Set();
    for (let i = 0; i < this.owners.length; i++) {
      if (this.owners[i] === -2) this.ruins.add(i);
    }
    for (const n of this.nations.values()) n.cells = 0;
    for (let i = 0; i < this.owners.length; i++) {
      const o = this.owners[i];
      if (o >= 0) {
        const n = this.byId[o];
        if (n) n.cells++;
      }
    }
  }

  // ---------------------------------------------------------------- saving ---

  serialize() {
    const nations = [];
    for (const n of this.nations.values()) {
      nations.push({
        id: n.id,
        ar: n.ar,
        alive: n.alive,
        army: Math.round(n.army),
        gold: Math.round(n.gold),
        research: n.research,
        tech: n.tech,
        cells: n.cells,
        capital: n.capital,
        war: [...n.war],
        ally: [...n.ally],
        peace: [...n.peace],
        // who the human has touched — without it a reload would make the bots
        // forget they are allowed to fight back
        provoked: n.provoked ? [...n.provoked] : [],
        buildings: n.buildings.map((b) => [b.key, b.cell, b.level, Math.round(b.cd * 10) / 10, b.name || null]),
        happiness: Math.round((n.happiness ?? 62) * 10) / 10,
        tax: n.tax, wages: n.wages, shopTax: n.shopTax,
        revolt: n.revolt ? { rebelId: n.revolt.rebelId, startedAt: n.revolt.startedAt } : null,
        revoltCooldown: n.revoltCooldown,
        grievance: Math.round((n.grievance || 0) * 100) / 100,
        duelSide: n.duelSide || 0,
        // The cabinet is part of the nation's state, so it has to travel with
        // the save. Without these two lines a reload silently sacked every
        // minister the player had hired — the salary stopped, the bonuses went,
        // and the panel came back empty.
        cabinet: n.cabinet || null,
        cabinetSeen: !!n.cabinetSeen,
        rebel: !!n.rebel,
        stats: n.stats,
        originalCells: n.originalCells,
        ai: n.ai
          ? {
            aggression: n.ai.aggression,
            skill: n.ai.skill,
            buildRate: n.ai.buildRate,
            sizeFactor: n.ai.sizeFactor,
            personality: n.ai.personality,
            nextThink: n.ai.nextThink,
            nextBuild: n.ai.nextBuild,
            nextWar: n.ai.nextWar,
            nextPeace: n.ai.nextPeace,
            strikes: n.ai.strikes,
          }
          : null,
        isPlayer: n.isPlayer,
      });
    }
    return {
      v: 1,
      era: this.era,
      mode: this.mode,
      goal: this.goal,
      aiLevel: this.aiLevel,
      preset: this.world.preset,
      time: this.time,
      playerId: this.player()?.id ?? null,
      // A player-made nation is not in the world data, so the save carries its
      // descriptor; without it "continue" would rebuild a world where the
      // player's own country does not exist.
      custom: [...this.nations.values()].filter((n) => n.def && n.def.custom).map((n) => ({ ...n.def })),
      owners: Array.from(gridToRle(this.owners)),
      nations,
      attacks: this.attacks.map((a) => ({
        attacker: a.attacker.id,
        defender: a.defender.id,
        troops: Math.round(a.troops),
        naval: a.naval,
        landingAt: a.landingAt,
        progress: a.progress,
      })),
      feed: this.feed.slice(0, 20),
      stats: this.stats,
      attackFraction: this.attackFraction,
      melt: this.melt,
      result: this.result,
      seed: this.seedValue,
    };
  }

  static restore(save, world) {
    // The custom nation has to exist in the country table before the ownership
    // grid is applied, or every id in the save would point one country off.
    for (const def of save.custom || []) restoreCustomNation(world, def, null);
    const game = new Game({
      world,
      era: save.era,
      mode: save.mode,
      goal: save.goal,
      aiLevel: save.aiLevel,
      playerId: save.playerId,
    });
    game.time = save.time;
    game.owners = new Int16Array(rleToGrid(Int32Array.from(save.owners), world.size));
    world.owner = game.owners;
    game.nations = new Map();
    game.byId = [];
    for (const ns of save.nations) {
      const def = world.countries[ns.id];
      const n = new Nation(def, ns.isPlayer, world);
      n._era = save.era;
      n.def = def;
      Object.assign(n, {
        alive: ns.alive,
        army: ns.army,
        gold: ns.gold,
        research: ns.research,
        tech: { ...ns.tech },
        cells: ns.cells,
        capital: ns.capital,
        war: new Set(ns.war),
        provoked: new Set(ns.provoked || []),
        ally: new Set(ns.ally),
        peace: new Map(ns.peace),
        stats: ns.stats,
        originalCells: ns.originalCells,
      });
      n.buildings = ns.buildings.map(([key, cell, level, cd, name]) => ({ key, cell, level, cd, name: name || null }));
      n.happiness = ns.happiness ?? 62;
      n.grievance = ns.grievance || 0;
      if (ns.tax != null) n.tax = ns.tax;
      if (ns.wages != null) n.wages = ns.wages;
      if (ns.shopTax != null) n.shopTax = ns.shopTax;
      n.revoltCooldown = ns.revoltCooldown || 0;
      n.duelSide = ns.duelSide || 0;
      // Restore the cabinet, and make sure a half-written entry cannot crash
      // the salary pass on the next tick.
      if (ns.cabinet && typeof ns.cabinet === "object") {
        n.cabinet = {};
        for (const role of ["head", "military", "economy", "build"]) {
          const m = ns.cabinet[role];
          if (m && m.hired && typeof m.salary === "number") n.cabinet[role] = m;
          else n.cabinet[role] = null;
        }
      }
      n.cabinetSeen = !!ns.cabinetSeen;
      n.rebel = !!ns.rebel;
      if (ns.revolt) n.revolt = { ...ns.revolt, share: 0.42, shareArmy: 0.3 };
      if (ns.ai) n.ai = { ...ns.ai, target: -1 };
      game.nations.set(n.id, n);
      game.byId[n.id] = n;
      game.refreshAgg(n);
    }
    game.totalCells = 0;
    for (const n of game.nations.values()) game.totalCells += n.cells;
    game.computeAllFrontiers();
    for (const a of save.attacks || []) {
      const attacker = game.byId[a.attacker];
      const defender = game.byId[a.defender];
      if (!attacker || !defender) continue;
      const atk = new Attack(attacker, defender, a.troops, { naval: a.naval, landingAt: a.landingAt });
      atk.progress = a.progress;
      game.attacks.push(atk);
    }
    game.feed = save.feed || [];
    game.stats = save.stats || game.stats;
    game.attackFraction = save.attackFraction ?? 0.5;
    game.melt = !!save.melt;
    game.result = save.result || null;
    return game;
  }
}
