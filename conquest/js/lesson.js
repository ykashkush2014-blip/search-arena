// The first-run lesson.
//
// The old onboarding was three cards over a match the player had already been
// dropped into — they had to guess how to attack while the AI was already
// moving. This is the opposite: the lesson comes *before* the menu, on its own
// screen, and four of its six pages are hands-on, against a small live map the
// player cannot lose. It is skippable from the first frame, and finishing or
// skipping it lands on the main menu.
//
// Each page can draw a canvas illustration; the hands-on pages hand the whole
// right-hand side to a real exercise (paint a border, build a town, order an
// attack, drag the tax slider and watch the mood fall) and advance when the
// exercise is done, not when a "next" button is pressed.
import { t, getLang } from "./i18n.js";

// Stored on the game's own profile record (`conquest.io.profile.v1`), not on a
// key of its own: a player who clears one key and not the other would be shown
// the tutorial forever, or never.
const LESSON_KEY = "lesson";

// One-line exercises. `mount` gets the exercise host and a `done()` callback.
export const LESSON_PAGES = [
  {
    id: "welcome",
    tip: t("لا تحتاج أن تفوز في اليوم الأول: كل خلية تأخذها تزيد دخلك وتبعدك عن الهزيمة."),
    icon: "🌍",
    title: t("أهلًا بك في Conquest"),
    body: t("أنت حاكم دولة حقيقية على خريطة العالم. الناس في بلدك يعملون ويولدون ويغضبون، وجيرانك يتحركون حتى وأنت ساكت. خمس دقائق هنا تعلّمك كل ما تحتاجه: الهجوم، البناء، النقود، والثورة — وبعدها تختار مهنتك وتبدأ."),
    bullets: [
      t("الخريطة حقيقية: 236 دولة بحدودها الحقيقية."),
      t("هدفك النسبة أعلى الشاشة (افتراضيًا 50% من الأرض)."),
      t("زر «تخطّي الدرس» موجود دائمًا إن أردت البدء فورًا."),
    ],
    art: "globe",
  },
  {
    id: "attack",
    tip: t("ابدأ بجار صغير: كل دولة تأخذها تفتح حدودًا جديدة، والدولة الكبيرة تفتح حدودًا أكثر."),
    icon: "⚔️",
    title: t("الهجوم: اضغط العدو مرتين"),
    body: t("اضغط دولة مجاورة مرة لتحديدها، ثم اضغطها مرة ثانية لتأمر بالهجوم. شريط «قوة الهجوم» في الأسفل يحدد كم من جيشك يذهب — 50% يكفي غالبًا، ولا ترسل كل جيشك في معركة واحدة."),
    bullets: [
      t("الجيش يبقى في الاحتياط حتى ترسله: لا شيء يتحرك وحده."),
      t("مهاجمة الجبهة نفسها من جهتين (كمّاشة) تكسرها أسرع."),
      t("خسرت الجبهة؟ اسحب القوة إلى 20% وجرّب جارًا أضعف."),
    ],
    task: t("جرّب الآن: اضغط الدولة الحمراء المجاورة مرتين وأرسل هجومًا."),
    art: "attack",
  },
  {
    id: "build",
    tip: t("ابنِ مصنعًا في كل مدينة تقريبًا: الدخل هو ما يشتري الجيش، والجيش هو ما يشتري الأرض."),
    icon: "🏗️",
    title: t("البناء: مصنع أولًا، ثم مدينة"),
    body: t("اختر بناءً من الشريط السفلي ثم اضغط داخل أرضك لوضعه. المصنع يرفع دخلك، والمدينة ترفع سقف جيشك وتؤوي سكانها، والقاعدة العسكرية تسرّع التجنيد. كل مبنى تبنيه يجعل التالي أغلى — ابنِ بذكاء لا بسرعة."),
    bullets: [
      t("الميناء على الشاطئ فقط، والمخبأ يقوّي دفاع حدودك."),
      t("Shift مع السحب يبني مساحة كاملة (مستطيل)."),
      t("اضغط مبنى موجودًا لترقيتها حتى المستوى 5."),
    ],
    task: t("جرّب الآن: ابنِ مصنعًا واحدًا داخل أرضك."),
    art: "build",
  },
  {
    id: "money",
    tip: t("كل خط في المنتصف آمن. أقصى اليمين في أي خط يعني ثورة خلال نصف دقيقة."),
    icon: "⚖️",
    title: t("النقود: ثلاثة خطوط تحكم بلدك"),
    body: t("دخلك في الثانية يأتي من المصانع والمواني ومن أرضك، ثم يضاعفه أو يخفضه مزاج الناس. اضغط شريط السعادة في الأعلى (أو لوحة شعبك) لتضبط ثلاثة خطوط: الضرائب، أجور العمال، وضرائب المحلات. الوسط مريح، والأطراف قرار."),
    bullets: [
      t("ضرائب عالية: نقود أكثر الآن، وشعب أسرع غضبًا."),
      t("أجور عالية: شعب سعيد، ونقود أقل قليلًا."),
      t("ضرائب المحلات: دخل إضافي من المدن، لكنها تغضب التجار."),
    ],
    task: t("جرّب الآن: افتح لوحة الضرائب وارفع خط الضرائب — ثم انظر إلى وجه السعادة."),
    art: "money",
  },
  {
    id: "revolt",
    tip: t("الثورة لا تأخذ جيشك: تأخذ أرضك ووقتك. أرضِ الشعب قبل أن ينقسم البلد."),
    icon: "🔥",
    title: t("الثورة: عندما ينتفض الشعب"),
    body: t("إن تركت السعادة تنزل إلى الصفر يثور الشعب: يأخذ نصف أرضك، وجزءًا صغيرًا جدًا من جيشك (1%) يقف في وجهك، وتُسمّى دولتك «… الحرة». عندك طريقتان لإيقافها: أرضِهم — ارفع السعادة لتعود إليك الأرض — أو اهزم الثوار عسكريًا. إن استمرت الثورة دقيقة كاملة، تنقسم دولتك قسمين للأبد."),
    bullets: [
      t("السعادة تنزل تدريجيًا مع الوقت — لا تنزل فجأة."),
      t("«ادفع الأجور» في لوحة الشعب يهدئ الشعب بالذهب."),
      t("أرضِهم: كل أرض يأخذها الثوار تعود إليك عندما يعود الشعب راضيًا."),
      t("الصبر أغلى من الحرب: إن طال الثورة تنقسم الدولة ولا تعود."),
    ],
    task: t("جرّب الآن: اسحب الضرائب إلى أقصى اليمين وراقب السعادة والتحذير."),
    art: "revolt",
  },
  {
    id: "ready",
    tip: t("مهمة اليوم كل يوم على قارة مختلفة — ستلعب في مكان جديد كل مرة."),
    icon: "♛",
    title: t("مستعد؟"),
    body: t("الآن تختار مهنتك: بنّاء، تاجر، قائد، أو سياسي — لكلٍّ ميزة دائمة، ثم تختار دولتك وتبدأ. هذه المهنة تُحفظ وتبقى معك في كل المباريات، ومهمة اليوم تنتظرك كل يوم بخريطة جديدة."),
    bullets: [
      t("الدرس لن يعيد نفسه بعد إتمامه أو تخطّيه."),
      t("تجد «كيف تلعب» و«الدرس التعليمي» دائمًا في القائمة."),
      t("مهمة اليوم: قارة واحدة ومعسكران لا سلام بينهما."),
    ],
    art: "ready",
    final: true,
  },
];

// The lesson runs on a tiny world of its own so nothing it does leaks into a
// real match.
const lesson = {
  index: 0,
  active: false,
  host: null,
  done: false,
  ran: new Set(),
};

// The lesson's own page counter: Arabic-Indic digits in Arabic, plain in English.
function arDigits(n) {
  const s = String(n);
  return getLang() === "ar" ? s.replace(/[0-9]/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]) : s;
}

export function lessonCompleted(profile) {
  return !!(profile && profile[LESSON_KEY]);
}

export function lessonMarkDone(profile, save) {
  if (!profile) return;
  profile[LESSON_KEY] = true;
  if (save) save();
}

export function lessonStart(opts = {}) {
  lesson.index = 0;
  lesson.active = true;
  lesson.done = false;
  lesson.ran = new Set();
  lesson.onFinish = opts.onFinish || null;
  lesson.onSkip = opts.onSkip || null;
  lesson.mount = opts.mount || null; // (host, page, done) => cleanup
  render();
}

export function lessonIsActive() {
  return lesson.active;
}

export function lessonFinish(skipped) {
  if (!lesson.active) return;
  lesson.active = false;
  if (skipped) lesson.onSkip?.();
  else lesson.onFinish?.();
}

const $ = (sel) => document.querySelector(sel);

function render() {
  const page = LESSON_PAGES[lesson.index];
  if (!page) return;
  const body = $("#lesson-body");
  const dots = $("#lesson-dots");
  if (!body) return;
  dots.innerHTML = LESSON_PAGES.map((_, i) => `<i class="${i <= lesson.index ? "on" : ""}"></i>`).join("");
  $("#lesson-back").disabled = lesson.index === 0;
  const last = lesson.index === LESSON_PAGES.length - 1;
  $("#lesson-next").textContent = last ? t("ابدأ اللعب") : t("التالي");
  $("#lesson-hint").textContent = last ? t("اختر مهنتك ثم دولتك، وابدأ.") : t("يمكنك تخطّي الدرس في أي لحظة.");
  const task = page.task
    ? `<div class="lesson-do" id="lesson-do">🎯 ${escapeHtml(page.task)}</div>`
    : "";
  body.innerHTML = `
    <div class="lesson-card">
      <span class="l-num">${escapeHtml(t("الدرس"))} ${arDigits(lesson.index + 1)} / ${arDigits(LESSON_PAGES.length)}</span>
      <h2><span class="l-ico">${page.icon || "✦"}</span>${escapeHtml(page.title)}</h2>
      <p>${escapeHtml(page.body)}</p>
      <ul class="l-steps">${page.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join("")}</ul>
      ${page.tip ? `<div class="l-tip"><b>${escapeHtml(t("نصيحة"))}:</b> ${escapeHtml(page.tip)}</div>` : ""}
      ${task}
    </div>
    <div class="lesson-visual" id="lesson-visual"></div>
  `;
  // Hands-on page: the exercise takes over the right half.
  if (page.task && lesson.mount) {
    lesson.done = lesson.ran.has(page.id);
    const host = $("#lesson-visual");
    host.innerHTML = "";
    host.style.position = "relative";
    const done = () => {
      if (lesson.done) return;
      lesson.done = true;
      lesson.ran.add(page.id);
      const chip = $("#lesson-do");
      if (chip) chip.classList.add("done");
      $("#lesson-next")?.classList.add("pulse");
    };
    if (lesson.done) {
      const chip = $("#lesson-do");
      if (chip) chip.classList.add("done");
    }
    try {
      lesson.mount(host, page, done);
    } catch (err) {
      // A broken exercise must never trap the player in the lesson.
      console.error(err);
      done();
    }
  } else if (lesson.mount) {
    // A page with no exercise still shows the real map, through the same door:
    // a small picture of the country the page is about beats a painted one.
    try {
      lesson.mount($("#lesson-visual"), page, () => {});
    } catch (err) {
      console.error(err);
    }
  } else {
    drawArt($("#lesson-art"), page.art, lesson.index);
  }
}

// A tiny canvas illustration per page: enough to make the lesson look like the
// game, not a text file.
function drawArt(cv, art, idx) {
  if (!cv) return;
  const ctx = cv.getContext("2d");
  if (!ctx) return;
  const W = cv.width;
  const H = cv.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "#0a1220";
  ctx.fillRect(0, 0, W, H);
  // A grid of cells in a few country colours: the map, abstracted.
  const cell = 22;
  const palette = ["#4f7a63", "#6b7ea8", "#a67c52", "#7a5f8a", "#587f8a", "#8a7a4f"];
  let seed = 7 + idx * 13;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  for (let y = 0; y < H; y += cell) {
    for (let x = 0; x < W; x += cell) {
      const land = rnd() > 0.28;
      if (!land) continue;
      ctx.fillStyle = palette[Math.floor((x / cell + y / cell) / 4 + rnd() * 1.6) % palette.length];
      ctx.globalAlpha = 0.75;
      ctx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
    }
  }
  ctx.globalAlpha = 1;
  const label = (text, x, y, color = "#ffe9a8", size = 17) => {
    ctx.fillStyle = color;
    ctx.font = `700 ${size}px "Cairo", system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText(text, x, y);
  };
  if (art === "attack") {
    ctx.strokeStyle = "#ff7d74";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(W * 0.28, H * 0.62);
    ctx.lineTo(W * 0.7, H * 0.36);
    ctx.stroke();
    ctx.fillStyle = "#ff7d74";
    ctx.beginPath();
    ctx.moveTo(W * 0.72, H * 0.32);
    ctx.lineTo(W * 0.6, H * 0.36);
    ctx.lineTo(W * 0.68, H * 0.44);
    ctx.fill();
    label(t("هجوم"), W * 0.5, H * 0.8, "#ffb4ae");
  } else if (art === "build") {
    ctx.fillStyle = "#eab73f";
    ctx.fillRect(W * 0.42, H * 0.4, 34, 34);
    ctx.fillStyle = "#f6efdd";
    ctx.fillRect(W * 0.42, H * 0.32, 34, 8);
    ctx.fillStyle = "#8ed98a";
    ctx.fillRect(W * 0.62, H * 0.62, 26, 26);
    label(t("مصنع + مدينة"), W * 0.5, H * 0.86, "#cfe8c9");
  } else if (art === "money") {
    for (let i = 0; i < 4; i++) {
      const h = 40 + rnd() * 130;
      ctx.fillStyle = i === 3 ? "#e2705f" : "#eab73f";
      ctx.fillRect(90 + i * 90, H * 0.8 - h, 46, h);
    }
    label(t("دخل"), W * 0.5, H * 0.9, "#ffe9a8");
  } else if (art === "revolt") {
    // a country torn in two: half its old colour, half red
    ctx.fillStyle = "rgba(224,74,58,0.55)";
    ctx.fillRect(W * 0.3, H * 0.2, W * 0.4, H * 0.62);
    ctx.fillStyle = "#ff7d74";
    ctx.font = '700 34px "Cairo", system-ui, sans-serif';
    ctx.textAlign = "center";
    ctx.fillText("✊", W * 0.5, H * 0.55);
    label(t("الحرة"), W * 0.5, H * 0.88, "#ffb4ae");
  } else if (art === "ready") {
    ctx.font = '700 60px "Cairo", system-ui, sans-serif';
    ctx.textAlign = "center";
    ctx.fillStyle = "#eab73f";
    ctx.fillText("♛", W * 0.5, H * 0.55);
    label(t("اختر مهنتك"), W * 0.5, H * 0.8);
  } else {
    ctx.font = '700 60px "Cairo", system-ui, sans-serif';
    ctx.textAlign = "center";
    ctx.fillStyle = "#8fd0e8";
    ctx.fillText("🌍", W * 0.5, H * 0.55);
    label(t("236 دولة"), W * 0.5, H * 0.8);
  }
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function lessonNext() {
  if (!lesson.active) return;
  // Leaving a hands-on page through Next counts as doing it: a player who
  // pressed Next twice in a row should not be stuck on the same page.
  const page = LESSON_PAGES[lesson.index];
  if (page?.task) lesson.ran.add(page.id);
  if (lesson.index >= LESSON_PAGES.length - 1) {
    lessonFinish(false);
    return;
  }
  lesson.index++;
  render();
}

export function lessonBack() {
  if (!lesson.active || lesson.index === 0) return;
  lesson.index--;
  render();
}

// The page the player is on, so the caller can decide what to mount.
export function lessonCurrent() {
  return LESSON_PAGES[lesson.index];
}
