// Static game data: eras, buildings, research, ranks, medals, balance knobs.
// All player-facing copy is Arabic-first with English fallbacks. Every label
// runs through t() so the whole table is translated once, at load time, by the
// active language in i18n.js.
import { t } from "./i18n.js";

export const ERAS = {
  ancient: {
    id: "ancient",
    ar: t("العصور القديمة"),
    arText: "العصور القديمة",
    en: "Ancient",
    years: t("٣٠٠٠ ق.م"),
    yearsEn: "3000 BCE",
    costMult: 0.55,
    armyMult: 1.0,
    tint: "ancient",
    unit: { ar: t("رماحون"), en: "Spearmen" },
    missile: { ar: t("منجنيق"), en: "Catapult" },
  },
  medieval: {
    id: "medieval",
    ar: t("العصور الوسطى"),
    arText: "العصور الوسطى",
    en: "Medieval",
    years: t("١٢٠٠ م"),
    yearsEn: "1200 CE",
    costMult: 0.7,
    armyMult: 1.15,
    tint: "medieval",
    unit: { ar: t("فرسان"), en: "Knights" },
    missile: { ar: t("مدفع حجري"), en: "Bombard" },
  },
  sail: {
    id: "sail",
    ar: t("عصر الشراع"),
    arText: "عصر الشراع",
    en: "Age of Sail",
    years: t("١٦٥٠ م"),
    yearsEn: "1650 CE",
    costMult: 0.85,
    armyMult: 1.3,
    tint: "sail",
    unit: { ar: t("مشاة الخط"), en: "Line Infantry" },
    missile: { ar: t("مدفع ميدان"), en: "Field Cannon" },
  },
  imperial: {
    id: "imperial",
    ar: t("العصر الإمبراطوري"),
    arText: "العصر الإمبراطوري",
    en: "Imperial",
    years: t("١٨٥٠ م"),
    yearsEn: "1850 CE",
    costMult: 1.0,
    armyMult: 1.5,
    tint: "imperial",
    unit: { ar: t("بنادق"), en: "Riflemen" },
    missile: { ar: t("مدفعية"), en: "Artillery" },
  },
  modern: {
    id: "modern",
    ar: t("العصر الحديث"),
    arText: "العصر الحديث",
    en: "Modern",
    years: t("٢٠٢٦ م"),
    yearsEn: "2026 CE",
    costMult: 1.25,
    armyMult: 1.8,
    tint: "modern",
    unit: { ar: t("مشاة آلية"), en: "Mech Infantry" },
    missile: { ar: t("صاروخ كروز"), en: "Cruise Missile" },
  },
};

// Building slots. Order matters: it is the 1..8 hotkey order.
export const BUILDINGS = [
  {
    key: "city",
    hotkey: "1",
    icon: "city",
    cost: 900,
    ar: t("مدينة"),
    en: "City",
    descAr: t("ترفع سقف الجيش والذهب. كل مستوى +١٢ ألف جندي."), descArRaw: "ترفع سقف الجيش والذهب. كل مستوى +١٢ ألف جندي.",
    descEn: "Raises troop and treasury caps. +12k troops per level.",
    color: "#e6c86e",
  },
  {
    key: "factory",
    hotkey: "2",
    icon: "factory",
    cost: 620,
    ar: t("مصنع"),
    en: "Factory",
    descAr: t("يدفع الذهب كل ثانية. +١٦ ذهب للمستوى."), descArRaw: "يدفع الذهب كل ثانية. +١٦ ذهب للمستوى.",
    descEn: "Produces gold every second. +16 gold per level.",
    color: "#c98a5c",
  },
  {
    key: "lab",
    hotkey: "3",
    icon: "lab",
    cost: 720,
    ar: t("مختبر أبحاث"),
    en: "Research Lab",
    descAr: t("ينتج نقاط بحث. +٠.٥٥ نقطة/ثانية للمستوى."), descArRaw: "ينتج نقاط بحث. +٠.٥٥ نقطة/ثانية للمستوى.",
    descEn: "Generates research points. +0.55/s per level.",
    color: "#7ad0e8",
  },
  {
    key: "port",
    hotkey: "4",
    icon: "port",
    cost: 780,
    ar: t("ميناء"),
    en: "Port",
    descAr: t("يفتح الغزو البحري ويضيف ذهبًا وتجارة."), descArRaw: "يفتح الغزو البحري ويضيف ذهبًا وتجارة.",
    descEn: "Enables naval invasions, adds trade gold.",
    color: "#6fa8d8",
  },
  {
    key: "base",
    hotkey: "5",
    icon: "base",
    cost: 560,
    ar: t("قاعدة عسكرية"),
    en: "Army Base",
    descAr: t("تسرّع تجنيد الجنود. +٤٠ جندي/ثانية للمستوى."), descArRaw: "تسرّع تجنيد الجنود. +٤٠ جندي/ثانية للمستوى.",
    descEn: "Recruits troops faster. +40/s per level.",
    color: "#8fae7a",
  },
  {
    key: "bunker",
    hotkey: "6",
    icon: "bunker",
    cost: 480,
    ar: t("مخبأ"),
    en: "Bunker",
    descAr: t("يقوّي الدفاع على حدودك. يبطئ أي هجوم عليك ٩%."), descArRaw: "يقوّي الدفاع على حدودك. يبطئ أي هجوم عليك ٩%.",
    descEn: "Fortifies borders. Slows attacks on you by 9%.",
    color: "#9aa4b5",
  },
  {
    key: "silo",
    hotkey: "7",
    icon: "silo",
    cost: 4200,
    ar: t("منصة صواريخ"),
    en: "Missile Silo",
    descAr: t("تطلق صواريخ كروز على أي هدف في الخريطة."), descArRaw: "تطلق صواريخ كروز على أي هدف في الخريطة.",
    descEn: "Launches cruise missiles anywhere.",
    color: "#e07a7a",
  },
  {
    key: "aa",
    hotkey: "8",
    icon: "aa",
    cost: 3000,
    ar: t("دفاع جوي"),
    en: "Air Defense",
    descAr: t("يعترض الصواريخ حوله ويخفف الأضرار."), descArRaw: "يعترض الصواريخ حوله ويخفف الأضرار.",
    descEn: "Intercepts missiles near it.",
    color: "#b58fe0",
  },
];

export const BUILDING_BY_KEY = Object.fromEntries(BUILDINGS.map((b) => [b.key, b]));

// Era-specific display names for each slot (same ids/effects).
export const ERA_BUILDING_NAMES = {
  ancient: [
    t("قرية"), t("منجم"), t("معبد الكهنة"), t("مرسى سفن"), t("معسكر"), t("حصن"), t("منجنيق"), t("أبراج مراقبة"),
  ],
  medieval: [
    t("مدينة"), t("ورشة"), t("مكتبة"), t("ميناء"), t("ثكنة"), t("قلعة"), t("مدفع"), t("أبراج حراسة"),
  ],
  sail: [
    t("مدينة"), t("مصنع"), t("أكاديمية"), t("حوض بناء"), t("ثكنة"), t("حصن نجمي"), t("مدفعية"), t("بطاريات"),
  ],
  imperial: [
    t("مدينة"), t("مصنع"), t("جامعة"), t("ميناء"), t("ثكنة"), t("حصن"), t("مدفعية ثقيلة"), t("دفاعات"),
  ],
  modern: [
    t("مدينة"), t("مصنع"), t("مختبر أبحاث"), t("ميناء"), t("قاعدة عسكرية"), t("مخبأ"), t("منصة صواريخ"), t("دفاع جوي"),
  ],
};

export const RESEARCH = [
  {
    key: "weapons",
    ar: t("الأسلحة"),
    en: "Weapons",
    icon: "⚔",
    per: 0.10,
    descAr: t("قوة هجومك +١٠% لكل مستوى"), descArRaw: "قوة هجومك +١٠% لكل مستوى",
  },
  { key: "defense", ar: t("الدفاعات"), en: "Defense", icon: "🛡", per: 0.09, descAr: t("دفاعك +٩% لكل مستوى") },
  { key: "logistics", ar: t("اللوجستيات"), en: "Logistics", icon: "🚚", per: 0.12, descAr: t("سقف جيشك +١٢%") },
  { key: "economy", ar: t("الاقتصاد"), en: "Economy", icon: "💰", per: 0.12, descAr: t("ذهبك +١٢%") },
  { key: "population", ar: t("السكان"), en: "Population", icon: "👥", per: 0.10, descAr: t("سقف السكان +١٠%") },
  { key: "artillery", ar: t("المدفعية"), en: "Artillery", icon: "🎯", per: 0.15, descAr: t("قوة الضربات +١٥%") },
];

export const MAX_TECH = 5;

export const RANKS = [
  { ar: t("مجنّد"), nameAr: "مجنّد", nameEn: "Recruit", en: "Recruit", xp: 0 },
  { ar: t("جندي"), nameAr: "جندي", nameEn: "Soldier", en: "Soldier", xp: 60 },
  { ar: t("رقيب"), nameAr: "رقيب", nameEn: "Sergeant", en: "Sergeant", xp: 180 },
  { ar: t("نقيب"), nameAr: "نقيب", nameEn: "Captain", en: "Captain", xp: 420 },
  { ar: t("رائد"), nameAr: "رائد", nameEn: "Major", en: "Major", xp: 900 },
  { ar: t("عقيد"), nameAr: "عقيد", nameEn: "Colonel", en: "Colonel", xp: 1800 },
  { ar: t("عميد"), nameAr: "عميد", nameEn: "Brigadier", en: "Brigadier", xp: 3400 },
  { ar: t("لواء"), nameAr: "لواء", nameEn: "General", en: "General", xp: 6000 },
  { ar: t("فريق أول"), en: "Field Marshal", xp: 10000 },
  { ar: t("إمبراطور"), en: "Emperor", xp: 16000 },
];

export const MEDALS = [
  { id: "first_blood", ar: t("أول ضربة"), en: "First Blood", hintAr: t("احتلال أول دولة") },
  { id: "five_nations", ar: t("الفاتح"), en: "Conqueror", hintAr: t("احتلال ٥ دول") },
  { id: "ten_nations", ar: t("الإسكندر"), en: "Alexander", hintAr: t("احتلال ١٠ دول") },
  { id: "quick_war", ar: t("حرب خاطفة"), en: "Blitz", hintAr: t("احتلال دولة في أقل من ٦٠ ثانية") },
  { id: "billion_troops", ar: t("جيش لا يُهزم"), en: "Unstoppable", hintAr: t("امتلاك مليون جندي") },
  { id: "capital_hunter", ar: t("قنّاص العواصم"), en: "Capital Hunter", hintAr: t("إسقاط ٣ عواصم") },
  { id: "nuke_them", ar: t("الفطر"), en: "Mushroom", hintAr: t("استخدام سلاح نووي") },
  { id: "alliance_king", ar: t("دبلوماسي"), en: "Diplomat", hintAr: t("عقد تحالفين") },
  { id: "survivor", ar: t("الصامد"), en: "Survivor", hintAr: t("صد ١٠ هجمات") },
  { id: "world_ruler", ar: t("حاكم العالم"), en: "World Ruler", hintAr: t("الوصول إلى ٥٠% من الأرض") },
  { id: "builder", ar: t("المعماري"), en: "Architect", hintAr: t("بناء ٢٥ مبنى") },
  { id: "tech_master", ar: "عالِم", en: "Scientist", hintAr: t("الوصول لأعلى مستوى في أي بحث") },
  { id: "no_mercy", ar: "بلا رحمة", en: "No Mercy", hintAr: t("احتلال دولة كبرى (أكثر من ١٠٠٠ خلية)") },
  { id: "comeback", ar: t("العودة"), en: "Comeback", hintAr: t("الفوز بعد خسارة نصف أرضك") },
  { id: "daily_3", ar: t("مثابر"), en: "Persistent", hintAr: t("سلسلة ٣ أيام في التحدي اليومي") },
  { id: "speed_demon", ar: t("برق"), en: "Lightning", hintAr: t("احتلال ٣ دول في أول ٣ دقائق") },
  { id: "peace", ar: t("الحكيم"), en: "The Wise", hintAr: t("إنهاء ٣ حروب بوقف إطلاق النار") },
  { id: "navy", ar: t("أمير البحر"), en: "Sea Lord", hintAr: t("نجاح ٣ غزوات بحرية") },
  { id: "emperor", ar: t("الإمبراطور"), en: "Emperor", hintAr: t("الوصول لأعلى رتبة") },
];

// Opening truce in seconds. 25 was a long time to watch a still map; 10 still
// lets a player place a first building before the AI moves. Daily challenges
// can override it in their own config.
export const OPENING_TRUCE = 10;

export const BALANCE = {
  tick: 0.1, // simulation step (seconds)

  // --- economy ---
  // Each building you already own of a type makes the next one 15% dearer.
  // Paying the same 620 for the tenth factory as for the first made "build
  // wide" strictly better than "fight", which is not the game.
  buildPriceStep: 0.15,
  baseGoldRate: 3.4,
  goldPerFactory: 17,
  goldPerCell: 0.01,
  portGold: 9,
  // army cap: flat base + land term (sub-linear) + cities
  baseCap: 4000,
  capPerSqrt: 900,
  capPerCell: 1.2,
  capPerCity: 5200,
  baseTroopRate: 760,
  reinforceCapTime: 10, // seconds for an offensive to absorb battlefield reinforcements
  troopRatePerBase: 90,
  troopRateFrac: 0.008,
  popGrowth: 3.2, // per second fraction of (cap - army) handled separately below

  // --- combat ---
  // advances: cells/sec = frontWidthFactor * fronts^0.75 * ratio^0.7 (capped)
  frontWidthFactor: 0.2, // how fast a winning front physically advances
  maxBuildings: 40, // hard cap per nation (grows slightly with land)
  // Conquest pace. Measured on Sudan (5,653 cells): cap 14 → 217s, cap 18 →
  // 114s. 24 lands the same conquest near ~85s, which keeps a 50%-of-world
  // online match inside a sitting instead of dragging for many minutes.
  frontSpeedCap: 24, // max cells/sec one offensive can take (hard ceiling)
  // Ranked duels only. A half-continent army fights on a single front, so its
  // recruitment has to keep up with that front's burn rate or the offensive
  // starves in under a minute (measured: 114 000 men spent in 45 s against a
  // 1 090/s replacement rate). 3.5x brings refill time to ~66 s.
  arenaRecruitMult: 3.5,
  capitulation: 0.45, // a nation that loses this share of its land surrenders at once
  // Ranked duels only. A duel is won by taking the enemy's HALF, so the break has
  // to come at a share a player can reach in a match: measured, a 94 410-cell half
  // needed 42 484 cells taken before the break could fire, and the 2% floor the
  // arena rule enforces on top of that is another 3 771 — the objective read as
  // "erase him" rather than "beat him". 0.35 of the half means the match is decided
  // by winning the war, and the 2% end rule stays as the backstop.
  arenaCapitulation: 0.35,
  // ...and the floor that ends a duel outright, as a share of the whole board
  // (both halves). 2% of a duel board is a rounding error, so a beaten player keeps
  // 98% of a continent and the last minutes are cleanup instead of a finish.
  arenaEndFloor: 0.06,
  haltRatio: 0.2, // attacker/defender engagement ratio below which a front stalls
  // After taking a capital, a nation breaks much faster (was 0.22).
  capitulateFraction: 0.3,
  attackerAttrition: 0.0085,
  defenderAttrition: 0.022,
  retreatLoss: 0.25,
  bunkerSlow: 0.09,
  bunkerMax: 0.55,
  capitalArmyLoss: 1 / 3,

  // --- strikes ---
  missileCost: 2600,
  missileRadius: 11,
  missileDamage: 26000,
  missileChargeTime: 26,
  maxMissiles: 3,
  nukeRadius: 34,
  nukeDamage: 120000,
  nukeCost: 12000,

  // --- diplomacy ---
  ceasefireCost: 900,
  ceasefireTime: 45,
  allianceTime: 120,
  giftCost: 500,
  betrayalPenalty: 60,

  // --- misc ---
  xpPerCell: 0.02,
  xpPerNation: 40,
  ruinReclaim: 6,
  aiRuinReclaim: 1.6,
  navalSpeed: 55, // cells per second
};

// Difficulty presets for the player's rivals.
export const AI_LEVELS = {
  // ar is the source text; en and arText are the two spellings, so a language
  // switch can rebuild the picker without reloading the page.
  easy: { ar: t("سهل"), arText: "سهل", en: "Easy", aggression: 0.55, skill: 0.55, buildRate: 0.6 },
  normal: { ar: t("عادي"), arText: "عادي", en: "Normal", aggression: 0.8, skill: 0.8, buildRate: 1.0 },
  hard: { ar: t("صعب"), arText: "صعب", en: "Hard", aggression: 1.05, skill: 1.0, buildRate: 1.35 },
  brutal: { ar: t("وحشي"), arText: "وحشي", en: "Brutal", aggression: 1.35, skill: 1.2, buildRate: 1.7 },
};

export const MODES = [
  {
    id: "world",
    ar: t("فتح العالم"),
    en: "World Conquest",
    descAr: t("اختر أي دولة على خريطة العالم وابدأ من حدودها الحقيقية."), descArRaw: "اختر أي دولة على خريطة العالم وابدأ من حدودها الحقيقية.",
    icon: "globe",
  },
  {
    id: "history",
    ar: t("الحملات التاريخية"),
    en: "History",
    descAr: t("قُد إسكندر أو روما أو جنكيز خان من حدودهم التاريخية."), descArRaw: "قُد إسكندر أو روما أو جنكيز خان من حدودهم التاريخية.",
    icon: "scroll",
  },
  {
    id: "daily",
    ar: t("التحدي اليومي"),
    en: "Daily Challenge",
    descAr: t("دولة واحدة للجميع كل يوم، وهدف متغيّر. الفوز يبني سلسلتك."), descArRaw: "دولة واحدة للجميع كل يوم، وهدف متغيّر. الفوز يبني سلسلتك.",
    icon: "star",
  },
];
