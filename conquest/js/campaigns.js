// Historical campaigns. Each one pins a playable nation, an era, a starting
// territory set (the empire's real historical borders, expressed as the modern
// countries that covered that land) and a victory goal. Copy goes through t()
// so the campaign list follows the selected language.
import { t } from "./i18n.js";
export const CAMPAIGNS = [
  {
    id: "alexander",
    ar: t("الإسكندر الأكبر"),
    en: "Alexander the Great",
    year: t("336 ق.م"),
    era: "ancient",
    country: "Macedonia",
    goal: 0.16,
    arBlurb: "من مقدونيا إلى حدود الهند. وحّد الشرق القديم في عشر سنوات.",
    include: [
      "Macedonia", "Greece", "Bulgaria", "Turkey", "Syria", "Lebanon", "Israel",
      "Palestine", "Jordan", "Egypt", "Libya", "Iraq", "Iran", "Afghanistan",
      "Pakistan", "Cyprus", "Kuwait", "Armenia", "Azerbaijan", "Georgia",
      "Turkmenistan", "Tajikistan", "Uzbekistan",
    ],
    exclude: ["Macedonia"],
  },
  {
    id: "rome",
    ar: t("صعود روما"),
    en: "Rise of Rome",
    year: t("117 م"),
    era: "ancient",
    country: "Italy",
    goal: 0.17,
    arBlurb: "أقصى اتساع للإمبراطورية الرومانية: من ضفاف الفرات إلى أسكتلندا.",
    include: [
      "Italy", "Spain", "Portugal", "France", "Belgium", "Switzerland",
      "Germany", "Netherlands", "Luxembourg", "Austria", "Greece", "Turkey",
      "Syria", "Israel", "Palestine", "Jordan", "Egypt", "Libya", "Tunisia",
      "Algeria", "Morocco", "Croatia", "Bosnia and Herzegovina", "Serbia",
      "Slovenia", "Albania", "Macedonia", "Bulgaria", "Romania", "Hungary",
      "United Kingdom", "Iraq", "Cyprus", "Montenegro", "Kosovo", "Moldova",
    ],
    exclude: ["Italy"],
  },
  {
    id: "genghis",
    ar: t("جنكيز خان"),
    en: "Genghis Khan",
    year: t("1227 م"),
    era: "medieval",
    country: "Mongolia",
    goal: 0.45,
    arBlurb: "أكبر إمبراطورية متصلة في التاريخ، من سهوب منغوليا إلى الشام.",
    include: [
      "Mongolia", "China", "Kazakhstan", "Uzbekistan", "Turkmenistan",
      "Kyrgyzstan", "Tajikistan", "Afghanistan", "Iran", "Iraq", "Syria",
      "Pakistan", "Armenia", "Azerbaijan", "Georgia", "Russia", "Ukraine",
      "Belarus", "South Korea", "North Korea", "Turkey", "Lebanon", "Israel",
      "Palestine", "Jordan", "Kuwait", "Moldova", "Romania", "Hungary", "Poland",
    ],
    exclude: ["Mongolia"],
  },
  {
    id: "constantinople",
    ar: t("سقوط القسطنطينية"),
    en: "Fall of Constantinople",
    year: t("1453 م"),
    era: "medieval",
    country: "Turkey",
    goal: 0.14,
    arBlurb: "السلطان محمد الفاتح يفتح المدينة التي عصت على ألف عام.",
    include: [
      "Turkey", "Greece", "Bulgaria", "Serbia", "Bosnia and Herzegovina",
      "Albania", "Macedonia", "Romania", "Moldova", "Syria", "Lebanon",
      "Israel", "Palestine", "Jordan", "Egypt", "Libya", "Tunisia", "Algeria",
      "Iraq", "Cyprus", "Montenegro", "Kosovo", "Croatia", "Hungary", "Armenia",
      "Georgia", "Azerbaijan",
    ],
    exclude: ["Turkey"],
  },
  {
    id: "new_world",
    ar: t("فتح العالم الجديد"),
    en: "Conquest of the New World",
    year: t("1532 م"),
    era: "sail",
    country: "Spain",
    goal: 0.2,
    arBlurb: "اسبانيا تعبر الأطلسي. مهمتك: إخضاع الأزتك والإنكا.",
    include: [
      "Spain", "Portugal", "Mexico", "Guatemala", "Honduras", "El Salvador",
      "Nicaragua", "Costa Rica", "Panama", "Colombia", "Venezuela", "Ecuador",
      "Peru", "Bolivia", "Chile", "Argentina", "Paraguay", "Uruguay", "Cuba",
      "Dominican Republic", "Haiti", "Jamaica", "Puerto Rico", "Belize",
      "Trinidad and Tobago", "Morocco", "Algeria", "Tunisia", "Italy",
      "Netherlands", "Belgium", "France", "Germany", "Austria", "Switzerland",
    ],
    exclude: ["Spain"],
  },
  {
    id: "british",
    ar: t("الإمبراطورية البريطانية"),
    en: "The British Empire",
    year: t("1920 م"),
    era: "imperial",
    country: "United Kingdom",
    goal: 0.4,
    arBlurb: "الإمبراطورية التي لا تغيب عنها الشمس، من الهند إلى كندا.",
    include: [
      "United Kingdom", "Ireland", "India", "Pakistan", "Bangladesh", "Myanmar",
      "Sri Lanka", "Nepal", "Bhutan", "Afghanistan", "Australia",
      "New Zealand", "Canada", "South Africa", "Egypt", "Sudan", "Kenya",
      "Uganda", "Nigeria", "Ghana", "Tanzania", "Zambia", "Zimbabwe", "Malaysia",
      "Singapore", "Brunei", "Jamaica", "Bahamas", "Trinidad and Tobago",
      "Guyana", "Belize", "Cyprus", "Israel", "Palestine", "Jordan", "Iraq",
      "Kuwait", "Qatar", "United Arab Emirates", "Oman", "Yemen", "Somalia",
      "Somaliland", "Malawi", "Botswana", "Namibia", "Sierra Leone", "Gambia",
      "Lesotho", "eSwatini", "Fiji", "Papua New Guinea", "Solomon Islands",
      "Vanuatu", "Seychelles", "Mauritius", "Malta", "New Caledonia",
    ],
    exclude: ["United Kingdom"],
  },
  {
    id: "napoleon",
    ar: t("نابليون"),
    en: "Napoleon",
    year: t("1805 م"),
    era: "sail",
    country: "France",
    goal: 0.4,
    arBlurb: "من تولون إلى موسكو. اجعل أوروبا كلها تحت راية واحدة.",
    include: [
      "France", "Spain", "Portugal", "Italy", "Netherlands", "Belgium",
      "Luxembourg", "Switzerland", "Germany", "Austria", "Poland", "Denmark",
      "Norway", "Sweden", "Finland", "Czechia", "Slovakia", "Hungary",
      "Croatia", "Slovenia", "Serbia", "Bosnia and Herzegovina", "Montenegro",
      "Albania", "Greece", "Macedonia", "Bulgaria", "Romania", "Moldova",
      "Ukraine", "Belarus", "Lithuania", "Latvia", "Estonia", "Russia",
      "United Kingdom", "Ireland", "Turkey", "Egypt", "Syria", "Libya", "Tunisia",
    ],
    exclude: ["France"],
  },
];

// Daily challenge: deterministic nation + twist from the date.
export function dailyChallenge(dateKey) {
  const twists = [
    {
      id: "blitz",
      ar: t("حرب خاطفة"),
      arBlurb: "لا هدنة في البداية — الحرب تبدأ فورًا.",
      goal: 0.45,
      ceasefire: 0,
      ai: "hard",
    },
    {
      id: "frugal",
      ar: t("اقتصاد حرب"),
      arBlurb: "تبدأ بذهب قليل، والهدف أرض أكثر.",
      goal: 0.55,
      gold: 200,
      ai: "normal",
    },
    {
      id: "navy_day",
      ar: t("يوم البحرية"),
      arBlurb: "ميناء مجاني في البداية. استخدم البحر.",
      goal: 0.5,
      startBuildings: ["port", "port"],
      ai: "normal",
    },
    {
      id: "fortress",
      ar: t("الحصار"),
      arBlurb: "مخابئ مجانية، لكن الأعداء أكثر شراسة.",
      goal: 0.5,
      startBuildings: ["bunker", "bunker", "city"],
      ai: "brutal",
    },
    {
      id: "great_power",
      ar: t("قوة عظمى"),
      arBlurb: "ابدأ بدولة صغيرة… والعالم كله ضدك.",
      goal: 0.4,
      ai: "hard",
      smallNation: true,
    },
    {
      id: "industrial",
      ar: t("الثورة الصناعية"),
      arBlurb: "مصانع مجانية، لكن الهدف أعلى.",
      goal: 0.6,
      startBuildings: ["factory", "factory", "factory"],
      ai: "normal",
    },
    {
      id: "arms_race",
      ar: t("سباق التسلح"),
      arBlurb: "الأعداء يبنون جيوشًا أسرع. تسليحك هو الحل.",
      goal: 0.5,
      ai: "brutal",
      startBuildings: ["base", "base"],
    },
  ];
  let seed = 0;
  for (let i = 0; i < dateKey.length; i++) seed = (seed * 31 + dateKey.charCodeAt(i)) >>> 0;
  const twist = twists[seed % twists.length];
  const nationIdx = (seed >>> 5) % 236;
  return { ...twist, seed, nationIdx, dateKey };
}

// Twists for the daily mission (two camps, one continent). Kept small and
// legible: each one changes how the mission must be fought, not the rules.
export const DUEL_TWISTS = [
  { id: "plain", ar: t("حرب مباشرة"), blurb: "لا مفاجآت: ابنِ ما يكفي وقاتل.", extraBuildings: 0 },
  { id: "siege", ar: t("حصار"), blurb: "حدّ بناء أقل — الاقتصاد في الخلفية.", extraBuildings: -4 },
  { id: "rush", ar: t("هجوم خاطف"), blurb: "تبدأ بذهب إضافي لبناء أول جيش.", extraBuildings: 0, gold: 2600 },
  { id: "fortress", ar: t("خط محصّن"), blurb: "تبدأ بمخابئ على الحدود.", extraBuildings: 1, startBuildings: ["bunker", "bunker"] },
  { id: "industry", ar: t("قاعدة صناعية"), blurb: "مصنعان مجانًا، لكن العدو أكبر.", extraBuildings: 2, startBuildings: ["factory", "factory"] },
];
