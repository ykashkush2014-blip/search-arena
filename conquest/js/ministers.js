// Ministers — the government the player hires.
//
// The player asked for a cabinet: a place in the game where you appoint
// ministers, a "scout" who finds them and shows you who they are before you
// hire them, and each one asks for a salary and gives you something back.
//
// The design rule that keeps this from being a stat shop: a minister is a pair
// of *decisions*, not a bonus. He costs money every second out of the treasury,
// and he does one thing well in a way that costs you something else — the
// military man wins battles and empties the treasury, the economic man fills it
// and makes the street angrier, the builder keeps the books level and slows the
// army down.
//
// Everything here is data plus small pure helpers, so the whole cabinet can be
// tested without a running game (see scripts/check-ministers.mjs).

import { t, getLang } from "./i18n.js";

// ---------------------------------------------------------------- the roster ---
//
// `role` fixes which of the three seats a minister can fill. A country has one
// military seat, one economic seat, one building seat — and then the overall
// minister, who is the one the player asked for last: "هذا يتحكم بكل الوزراء
// ويرسل لهم معلومات تساعدهم".
export const MINISTER_ROLES = ["military", "economy", "build"];

// Salary is quoted per minute of play, because that is how the player thinks
// about money in this game (the HUD shows gold/second and gold/minute).
//
// `expertise` is 10..100 in steps that matter: below 40 a minister is cheap and
// barely better than nobody; at 90+ he is expensive and genuinely decisive.
export const MINISTER_POOL = [
  // ------------------------------------------------------------- military ---
  { key: "general", role: "military", ar: "فريق أول", en: "General", face: "🎖️" },
  { key: "marshal", role: "military", ar: "مشير", en: "Marshal", face: "🪖" },
  { key: "admiral", role: "military", ar: "أمير البحر", en: "Admiral", face: "⚓" },
  { key: "spymaster", role: "military", ar: "رئيس المخابرات", en: "Spymaster", face: "🕵️" },
  // -------------------------------------------------------------- economy ---
  { key: "treasurer", role: "economy", ar: "أمين الخزينة", en: "Treasurer", face: "💰" },
  { key: "taxman", role: "economy", ar: "رئيس الجباية", en: "Tax Collector", face: "🧾" },
  { key: "merchant", role: "economy", ar: "تاجر الدولة", en: "State Merchant", face: "🏪" },
  { key: "banker", role: "economy", ar: "مدير المصرف", en: "Banker", face: "🏦" },
  // --------------------------------------------------------------- build ---
  { key: "engineer", role: "build", ar: "كبير المهندسين", en: "Chief Engineer", face: "📐" },
  { key: "architect", role: "build", ar: "المعماري", en: "Architect", face: "🏛️" },
  { key: "foreman", role: "build", ar: "رئيس العمال", en: "Foreman", face: "🔧" },
  { key: "inspector", role: "build", ar: "مفتش المباني", en: "Inspector", face: "📋" },
];

// What each role actually does, in the player's words. Shown above the roster so
// "لماذا أوظف هذا؟" has an answer on screen instead of only in the effects.
export const ROLE_BLURB = {
  military: {
    ar: "يقود جيشك: هجوم أقوى، وعدوك يخسر أكثر في كل معركة. أجره هو الأغلى.",
    en: "Commands your army: stronger attacks, and the enemy loses more in every battle. The most expensive seat.",
  },
  economy: {
    ar: "يدير المال: دخل أعلى كل ثانية، لكن الشعب يغضب أسرع لأن المال يأتي منه.",
    en: "Runs the money: more income every second, but the street angers faster because it comes from them.",
  },
  build: {
    ar: "يدير البناء: مبانٍ أرخص وأسرع، لكن الجيش يتأخر قليلًا في التجنيد.",
    en: "Runs construction: cheaper and faster buildings, but recruitment slows a little.",
  },
};

// ------------------------------------------------------------------ names ---
//
// Names are generated per country so a minister reads as belonging to the map
// the player is on ("اسم على حسب الدولة"). Two pools: given names and family
// names, picked from the same seed so a minister keeps his name for the whole
// match and both peers agree on it.
const FIRST_NAMES = {
  ar: ["سليم", "فاروق", "كمال", "أنور", "حسام", "طلال", "منصور", "رامي", "نبيل", "عادل", "سامي", "مروان", "زياد", "بشير", "غازي", "عصام"],
  en: ["Salim", "Farouk", "Kamal", "Anwar", "Husam", "Talal", "Mansour", "Rami", "Nabil", "Adel", "Sami", "Marwan", "Ziyad", "Bashir", "Ghazi", "Isam"],
};
const FAMILY_NAMES = {
  ar: ["الحلبي", "الطرابلسي", "المصري", "البغدادي", "الشامي", "القرشي", "الأنصاري", "الظاهري", "السعدي", "الرفاعي", "العبدلي", "الكناني"],
  en: ["al-Halabi", "al-Tarabulsi", "al-Masri", "al-Baghdadi", "al-Shami", "al-Qurashi", "al-Ansari", "al-Zahiri", "al-Saadi", "al-Rifai", "al-Abdali", "al-Kanani"],
};

// A tiny seeded RNG. Kept local so a minister's identity never depends on the
// global Math.random state — the host and the guest must draw the same cabinet.
export function rng(seed) {
  let s = (seed | 0) || 1;
  return () => {
    s ^= s << 13;
    s |= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s |= 0;
    return ((s >>> 0) % 100000) / 100000;
  };
}

// ------------------------------------------------------------- a candidate ---
//
// One minister, as the scouting panel shows him: portrait, name, subject, how
// good he is, and what he wants to be paid.
//
//   portrait — an emoji "face" (the game has no character art, and a generated
//              icon reads better than a grey box)
//   subject  — "military" | "economy" | "build"
//   expertise— 10..100; drives how strong the effect is
//   salary   — gold per minute, derived from expertise so the quote is fair
export function makeCandidate(seed, role, countryName = "") {
  const r = rng(seed);
  const pool = MINISTER_POOL.filter((m) => m.role === role);
  const base = pool[Math.floor(r() * pool.length) % pool.length] || pool[0];
  const lang = getLang() === "en" ? "en" : "ar";
  const first = FIRST_NAMES[lang][Math.floor(r() * FIRST_NAMES[lang].length) % FIRST_NAMES[lang].length];
  const family = FAMILY_NAMES[lang][Math.floor(r() * FAMILY_NAMES[lang].length) % FAMILY_NAMES[lang].length];
  // Expertise is rounded to 5 so the numbers on screen look deliberate rather
  // than random: "٧٥٪" reads like a rating, "٧٣.٤٪" reads like noise.
  const expertise = 10 + Math.round((r() * 90) / 5) * 5;
  const salary = salaryFor(expertise);
  return {
    id: `${role}-${base.key}-${Math.floor(r() * 1e6)}`,
    key: base.key,
    role,
    face: base.face,
    ar: base.ar,
    en: base.en,
    // The full name the game prints, e.g. "فاروق الحلبي — فريق أول".
    name: `${first} ${family}`,
    title: lang === "en" ? base.en : base.ar,
    subject: role,
    expertise,
    salary,
    // The country he is offered as a subject of — the player's own, so the
    // roster reads like a national cabinet rather than a generic list.
    country: countryName,
    hired: false,
  };
}

// Gold per minute. Kept deliberately blunt: 20 expertise ≈ 60/min, 100 ≈ 300/min.
// A cabinet of three at the top of the range costs ~900 gold a minute, which is
// a serious fraction of an ordinary income — hiring the best is a strategy, not
// a free upgrade.
export function salaryFor(expertise) {
  return Math.round((40 + expertise * 2.6) / 5) * 5;
}

// ----------------------------------------------------------------- effects ---
//
// The one place that turns a cabinet into multipliers. Every number here is read
// by state.js, so a change to the balance is a change in one file.
//
// A missing cabinet is the identity: no minister, no effect, nothing breaks.
export function cabinetEffects(cabinet) {
  const out = {
    attack: 1, // damage dealt by this country's attacks
    defense: 1, // damage taken (lower is better for the defender)
    income: 1, // gold per second
    buildCost: 1, // multiplier on building cost
    recruit: 1, // troop growth
    mood: 0, // flat happiness drift, the price of a good economic minister
    salaryPerMin: 0, // total gold/minute the cabinet costs
  };
  if (!cabinet) return out;
  for (const role of MINISTER_ROLES) {
    const m = cabinet[role];
    if (!m || !m.hired) continue;
    // 10..100 expertise maps to 0..1 of the role's full effect.
    const k = Math.max(0, Math.min(1, (m.expertise - 10) / 90));
    out.salaryPerMin += m.salary || 0;
    if (role === "military") {
      // Up to +45% attack and -25% damage taken. The military man is the one
      // that decides fights, which is why he is priced highest.
      out.attack *= 1 + k * 0.45;
      out.defense *= 1 - k * 0.25;
    } else if (role === "economy") {
      // Up to +50% income, paid for with a mood penalty of up to 8 points: the
      // money comes out of the people's pockets, and the game already has a
      // happiness system that punishes exactly that.
      out.income *= 1 + k * 0.5;
      out.mood -= k * 8;
    } else if (role === "build") {
      // Up to -35% building cost and +20% recruitment, but the army grows 10%
      // slower — builders are not soldiers.
      out.buildCost *= 1 - k * 0.35;
      out.recruit *= 1 + k * 0.2;
      out.attack *= 1 - k * 0.05;
    }
  }
  // The overall minister, if appointed, sharpens whoever is already in the
  // cabinet instead of adding a fourth effect. That is what "يتحكم بكل الوزراء"
  // means in practice: he makes the others better.
  const head = cabinet.head;
  if (head && head.hired) {
    out.salaryPerMin += head.salary || 0;
    const k = Math.max(0, Math.min(1, (head.expertise - 10) / 90));
    out.attack *= 1 + k * 0.12;
    out.income *= 1 + k * 0.12;
    out.buildCost *= 1 - k * 0.12;
    out.mood += k * 2;
  }
  return out;
}

// The salary the player owes this second, out of cabinetEffects.
export function salaryPerSecond(cabinet) {
  return cabinetEffects(cabinet).salaryPerMin / 60;
}

// ---------------------------------------------------------------- the seat ---
//
// A minister is "in office" only while he is paid. When the treasury cannot
// cover his salary he resigns, which is the honest failure: the player sees the
// cabinet empty instead of a silent -50% income he cannot explain.
export function payCabinet(cabinet, gold, dt) {
  const due = salaryPerSecond(cabinet) * dt;
  if (!due) return { gold, resigned: [] };
  if (gold >= due) return { gold: gold - due, resigned: [] };
  // Not enough gold: the cheapest minister goes first, and only one per step so
  // the player has a moment to react rather than losing the cabinet at once.
  const seated = [...MINISTER_ROLES, "head"]
    .map((r) => cabinet[r])
    .filter((m) => m && m.hired)
    .sort((a, b) => (a.salary || 0) - (b.salary || 0));
  if (!seated.length) return { gold, resigned: [] };
  const gone = seated[0];
  gone.hired = false;
  return { gold, resigned: [gone] };
}

// A short line for the HUD: who is in office and what he costs.
export function cabinetSummary(cabinet) {
  const eff = cabinetEffects(cabinet);
  const seated = [...MINISTER_ROLES, "head"].filter((r) => cabinet[r] && cabinet[r].hired);
  return {
    count: seated.length,
    salaryPerMin: Math.round(eff.salaryPerMin),
    attack: Math.round((eff.attack - 1) * 100),
    income: Math.round((eff.income - 1) * 100),
    public: seated.map((r) => cabinet[r]),
  };
}
