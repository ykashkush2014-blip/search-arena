// Arena: the ranked head-to-head mode.
//
// What the player asked for, in their words: two players press the same button,
// get matched, the computer picks a random continent on its own, each starts
// holding half of it, they fight until one of them owns the other's half, and
// the winner's rating goes up.
//
// How it fits into a game that must stay ONE self-contained HTML file:
//
//   * The two browsers talk directly (js/p2p.js, the transport that already
//     exists for friendly rooms). No game server, no relay of the match itself.
//   * The only thing that cannot be done browser-to-browser is *finding* the
//     other player, so that one step uses Supabase: a "waiting room" table that
//     two strangers can both reach. Nothing about the match goes through it —
//     only "I am waiting" and, once paired, a two-kilobyte WebRTC offer.
//   * The match itself is host-authoritative, exactly like a friendly room:
//     the host's browser runs `Game`, the guest renders the state it is sent.
//     Both players hold half a continent, so both are real players — that
//     already works in the room code, and Arena reuses it rather than
//     inventing a second online path.
//
// This file holds the parts both peers must agree on and that must be testable
// without a network: which continent, which half, and how the rating moves.

import { World } from "./world.js";
import { splitCamps } from "./unrest.js";
import { t } from "./i18n.js";

// Continents a ranked match may be fought on. Drawn from the same list the
// daily mission uses, minus anything that cannot be halved fairly.
export const ARENA_REGIONS = [
  { key: "europe", ar: "أوروبا", en: "Europe" },
  { key: "asia", ar: "آسيا", en: "Asia" },
  { key: "africa", ar: "أفريقيا", en: "Africa" },
  { key: "americas", ar: "الأمريكتان", en: "the Americas" },
];

// The computer picks the continent, so the two players cannot argue about the
// map. Seeded by the pair id (both peers get the same string) so the same match
// always maps to the same continent — the host decides, and the guest can verify
// it without trusting the host's word for it.
export function regionForPair(pairId) {
  const s = String(pairId || "0");
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ARENA_REGIONS[(h >>> 0) % ARENA_REGIONS.length];
}

// Where each player starts. Two ranked players are two humans, so the match is a
// straight duel: seat 0 takes camp 0, seat 1 takes camp 1. The country inside a
// camp is always the camp's largest, so neither player is handed a microstate
// while the opponent gets a giant.
export function arenaSetup(pairId, era = "modern") {
  const region = regionForPair(pairId);
  const world = new World(region.key, era);
  const split = splitCamps(world, seedOf(pairId));
  if (!split) return null;
  const biggest = (ids) => {
    let best = -1;
    let bestCells = -1;
    for (const id of ids) {
      const n = world.cellCount[id] || 0;
      if (n > bestCells) {
        bestCells = n;
        best = id;
      }
    }
    return best;
  };
  const seatNation = [biggest(split.camps[0].countries), biggest(split.camps[1].countries)];
  if (seatNation[0] < 0 || seatNation[1] < 0) return null;
  // The match cuts the land itself at the balanced line, so the two halves are
  // measured here, once, from the same cut the room applies — the preview and
  // the match then cannot disagree about who holds what.
  const keyOf = (i) => (split.axis === "x" ? i % world.w : (i / world.w) | 0);
  let cellsA = 0;
  let cellsB = 0;
  for (let i = 0; i < world.size; i++) {
    if (world.owner[i] < 0) continue;
    if (keyOf(i) < split.cut) cellsA++;
    else cellsB++;
  }
  return {
    pairId: String(pairId),
    region: region.key,
    regionAr: region.ar,
    regionEn: region.en,
    era,
    world,
    split,
    // seat -> {nationId, camp}
    seats: [
      { seat: 0, nationId: seatNation[0], camp: 0, cells: split.camps[0].cells },
      { seat: 1, nationId: seatNation[1], camp: 1, cells: split.camps[1].cells },
    ],
    // How lopsided the two halves are, 0..1. The smaller camp gets a starting
    // army and treasury so a map of whole countries still plays even.
    imbalance: split.imbalance,
    // [your half, his half] in cells, as the match will hand them out.
    worldCells: [cellsA, cellsB],
    balance: Math.abs(cellsA - cellsB) / Math.max(1, cellsA + cellsB),
  };
}

// Test hook (and a debugging aid): the balance of a continent across seeds.
export function splitFor(region, seed) {
  const world = new World(region, "modern");
  const split = splitCamps(world, seed);
  return split ? { world, split } : null;
}

function seedOf(pairId) {
  const s = String(pairId || "0");
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h) % 9973;
}

// ---------------------------------------------------------------- rating ---
//
// A plain Elo, because it is the one rating players already understand and it
// cannot be farmed by playing the same person over and over: repeating a win
// against a much weaker opponent earns almost nothing. K is larger for the
// first few matches so a new player reaches their real level quickly instead of
// grinding through ten mismatches.
export const RATING_START = 1000;

export function ratingK(games, streak = 0) {
  if (games < 5) return 48;
  if (games < 15) return 32;
  // A run of wins moves you faster: the system is more confident you are
  // under-rated than the bare number suggests.
  return streak >= 3 ? 26 : 20;
}

export function expectedScore(mine, theirs) {
  return 1 / (1 + Math.pow(10, (theirs - mine) / 400));
}

// What the winner's and loser's new ratings are. Both peers can compute this
// from the same three numbers, so the guest never has to trust the host's
// arithmetic — only the outcome.
export function ratingAfter({ mine, theirs, won, games = 0, streak = 0 }) {
  const k = ratingK(games, streak);
  const e = expectedScore(mine, theirs);
  const delta = Math.round(k * ((won ? 1 : 0) - e));
  return { rating: Math.max(100, mine + delta), delta };
}

export function rankTitle(rating) {
  if (rating >= 1600) return { ar: "أسطورة", en: "Legend", ico: "👑" };
  if (rating >= 1400) return { ar: "قائد عظيم", en: "Warlord", ico: "🔥" };
  if (rating >= 1250) return { ar: "قائد", en: "Commander", ico: "⚔️" };
  if (rating >= 1100) return { ar: "ضابط", en: "Officer", ico: "🎖️" };
  if (rating >= 950) return { ar: "جندي", en: "Soldier", ico: "🛡️" };
  return { ar: "مبتدئ", en: "Recruit", ico: "🌱" };
}

// The profile the rating lives in. Kept in its own storage key so an Arena
// rating survives clearing the campaign save (and vice versa).
export const ARENA_KEY = "conquest.arena.v1";

export function defaultProfile() {
  return {
    id: makeId(),
    name: "",
    rating: RATING_START,
    games: 0,
    wins: 0,
    losses: 0,
    streak: 0,
    best: RATING_START,
    history: [], // {at, won, delta, rating, region, opponent}
  };
}

function makeId() {
  const A = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < 10; i++) out += A[Math.floor(Math.random() * A.length)];
  return out;
}

export function loadProfile(store) {
  const p = store.get(ARENA_KEY, null);
  if (p && typeof p.rating === "number") return { ...defaultProfile(), ...p };
  return defaultProfile();
}

export function saveProfile(store, p) {
  store.set(ARENA_KEY, p);
}

// Apply a finished match to the local profile. `oppRating` is what the opponent
// had *before* the match (so both sides compute from the same starting point).
export function applyResult(store, { won, oppRating, region, opponent }) {
  const p = loadProfile(store);
  const before = p.rating;
  const res = ratingAfter({
    mine: before,
    theirs: oppRating,
    won,
    games: p.games,
    streak: won ? p.streak : 0,
  });
  p.rating = res.rating;
  p.games++;
  if (won) {
    p.wins++;
    p.streak++;
  } else {
    p.losses++;
    p.streak = 0;
  }
  p.best = Math.max(p.best || 0, p.rating);
  p.history = [{ at: Date.now(), won, delta: res.delta, rating: p.rating, region, opponent: opponent || "" }]
    .concat(p.history || [])
    .slice(0, 30);
  saveProfile(store, p);
  return { before, after: p.rating, delta: res.delta, profile: p, title: rankTitle(p.rating) };
}

// A name to show the opponent. An anonymous player is not "Player 1": a short
// tag keeps two anonymous players distinguishable in the HUD.
export function displayName(name, id) {
  const n = String(name || "").trim();
  if (n) return n.slice(0, 18);
  // A short, readable tag: the queue stores it and the opponent sees it, so it
  // must be a name and not four hex digits.
  const tag = String(id || "").replace(/[^a-z0-9]/gi, "").slice(-4).toUpperCase() || "----";
  return t("قائد {id}", { id: tag });
}
