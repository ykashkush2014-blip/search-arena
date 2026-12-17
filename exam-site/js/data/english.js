/* ===== بنك أسئلة ومادة شرح: اللغة الإنجليزية ===== */
window.QZ_DATA = window.QZ_DATA || [];
window.QZ_DATA.push({
  id: "english",
  name: "اللغة الإنجليزية",
  icon: "🔤",
  color: "#7c3aed",
  desc: "Grammar • Tenses • Vocabulary • Prepositions • Questions",
  topics: [
    {
      id: "tenses",
      name: "الأزمنة (Tenses)",
      grades: [7, 8, 9],
      summary: "المضارع البسيط والماضي البسيط والمستقبل.",
      lesson: [
        {
          t: "الأزمنة الثلاثة الأساسية",
          h: "<ul><li><b>Present Simple</b> للعادات والحقائق: I <b>play</b> football every day. (مع He/She/It نضيف s أو es)</li><li><b>Past Simple</b> للأحداث المنتهية: I <b>played</b> yesterday. (نضيف ed أو نستخدم الشكل الثاني الشاذ: go → went)</li><li><b>Future (will)</b> للأحداث القادمة: I <b>will play</b> tomorrow.</li></ul><div class='tip'>كلمات مفتاحية: every day ← مضارع، yesterday/ago ← ماضي، tomorrow/next ← مستقبل.</div>"
        }
      ],
      questions: [
        { id: "en-tn-1", skill: "tense-present", grade: "all", q: "She ___ to school every day.", options: ["goes", "go", "went", "going"], a: 0, exp: "مع She في المضارع البسيط نضيف s للفعل: go → goes." },
        { id: "en-tn-2", skill: "tense-past", grade: "all", q: "I ___ football yesterday.", options: ["played", "play", "will play", "playing"], a: 0, exp: "كلمة yesterday تدلّ على الماضي البسيط، والفعل play يأخذ ed في الماضي: played." },
        { id: "en-tn-3", skill: "tense-future", grade: "all", q: "They ___ visit their grandma tomorrow.", options: ["will", "did", "are yesterday", "was"], a: 0, exp: "tomorrow تدلّ على المستقبل، ونستخدم will قبل الفعل الأساسي: will visit." },
        { id: "en-tn-4", skill: "tense-past", grade: "all", q: "He ___ (go) to the park last week.", options: ["went", "goed", "goes", "gone"], a: 0, exp: "go فعل شاذ، ماضيه went، وlast week تدلّ على الماضي." },
        { id: "en-tn-5", skill: "tense-present", grade: "all", q: "We ___ (not / like) coffee.", options: ["don't like", "doesn't like", "not like", "aren't like"], a: 0, exp: "مع We في النفي نستخدم don't + الفعل الأساسي: don't like." },
        { id: "en-tn-6", skill: "tense-present", grade: "all", q: "Does he ___ English?", options: ["speak", "speaks", "spoke", "speaking"], a: 0, exp: "بعد Does نستخدم الفعل الأساسي بدون s: Does he speak?" },
        { id: "en-tn-7", skill: "tense-past", skill_alt: "", grade: "all", q: "They ___ (watch) a movie last night.", options: ["watched", "watch", "will watch", "watches"], a: 0, exp: "last night للماضي، وwatch يأخذ ed في الماضي البسيط: watched." },
        { id: "en-tn-8", skill: "tense-future", grade: "all", q: "I think it ___ rain tomorrow.", options: ["will", "is", "did", "does"], a: 0, exp: "الحدث مستقبلي (tomorrow)، فنستخدم will: will rain." }
      ]
    },
    {
      id: "vocab",
      name: "المفردات والأضداد (Vocabulary & Opposites)",
      grades: [7, 8, 9],
      summary: "كلمات شائعة وأضدادها في المرحلة الإعدادية.",
      lesson: [
        {
          t: "أضداد شائعة",
          h: "<ul><li>big ↔ small (كبير ↔ صغير)</li><li>hot ↔ cold (حار ↔ بارد)</li><li>happy ↔ sad (سعيد ↔ حزين)</li><li>easy ↔ difficult (سهل ↔ صعب)</li><li>fast ↔ slow (سريع ↔ بطيء)</li><li>old ↔ new (قديم ↔ جديد)</li><li>beautiful ↔ ugly (جميل ↔ قبيح)</li></ul><div class='tip'>احفظ الأضداد في أزواج؛ فهي تُسأل كثيرًا في الاختبارات!</div>"
        }
      ],
      questions: [
        { id: "en-vc-1", skill: "vocab-opposites", grade: "all", q: "What is the opposite of «big»?", options: ["small", "tall", "long", "old"], a: 0, exp: "big (كبير) ضدّها small (صغير)." },
        { id: "en-vc-2", skill: "vocab-opposites", grade: "all", q: "What is the opposite of «hot»?", options: ["cold", "warm", "cool weather", "fast"], a: 0, exp: "hot (حار) ضدّها cold (بارد)." },
        { id: "en-vc-3", skill: "vocab-opposites", grade: "all", q: "What is the opposite of «happy»?", options: ["sad", "glad", "angry", "tired"], a: 0, exp: "happy (سعيد) ضدّها sad (حزين)." },
        { id: "en-vc-4", skill: "vocab-meaning", grade: "all", q: "«Quick» means almost the same as:", options: ["fast", "slow", "weak", "heavy"], a: 0, exp: "quick وfast كلاهما يعني «سريع»." },
        { id: "en-vc-5", skill: "vocab-opposites", grade: "all", q: "What is the opposite of «easy»?", options: ["difficult", "simple", "light", "fun"], a: 0, exp: "easy (سهل) ضدّها difficult (صعب)." },
        { id: "en-vc-6", skill: "vocab-meaning", grade: "all", q: "«Beautiful» means:", options: ["جميل", "طويل", "سريع", "قوي"], a: 0, exp: "beautiful تعني جميل، وضدّها ugly (قبيح)." },
        { id: "en-vc-7", skill: "vocab-opposites", grade: "all", q: "What is the opposite of «old»?", options: ["new", "young", "big", "dark"], a: 0, exp: "old (قديم/عجوز) ضدّها new (جديد) في سياق الأشياء، وyoung في سياق العمر." },
        { id: "en-vc-8", skill: "vocab-meaning", grade: "all", q: "«Heavy» is the opposite of:", options: ["light", "dark", "soft", "hard"], a: 0, exp: "heavy (ثقيل) ضدّها light (خفيف)." }
      ]
    },
    {
      id: "preps",
      name: "حروف الجر والضمائر",
      grades: [7, 8],
      summary: "in / on / at / under / between، والضمائر الفاعلية والملكية.",
      lesson: [
        {
          t: "حروف الجر المكانية",
          h: "<ul><li><b>in</b>: داخل (in the box)</li><li><b>on</b>: فوق السطح (on the table)</li><li><b>at</b>: عند نقطة (at school, at 5 o'clock)</li><li><b>under</b>: تحت (under the chair)</li><li><b>between</b>: بين (between the two cars)</li></ul>"
        },
        {
          t: "الضمائر",
          h: "<ul><li>فاعلية: I / you / he / she / it / we / they (أنا، أنت، هو...)</li><li>ملكية: my / your / his / her / its / our / their (كتابي، كتابك...)</li></ul><div class='example'>This is <b>my</b> book. (هذا كتابي) — The book is <b>mine</b>. (الكتاب لي)</div>"
        }
      ],
      questions: [
        { id: "en-pr-1", skill: "prep-places", grade: "all", q: "The cat is ___ the table.", options: ["under", "in", "on at", "between to"], a: 0, exp: "under تعني «تحت»، والقطة تحت الطاولة: under the table." },
        { id: "en-pr-2", skill: "prep-places", grade: "all", q: "I live ___ Amman.", options: ["in", "on", "at", "under"], a: 0, exp: "نستخدم in مع المدن والدول: in Amman." },
        { id: "en-pr-3", skill: "prep-places", grade: "all", q: "The picture is ___ the wall.", options: ["on", "in", "at", "under"], a: 0, exp: "on تعني «فوق السطح»، والصورة ملتصقة بسطح الجدار: on the wall." },
        { id: "en-pr-4", skill: "pronouns", grade: "all", q: "This is ___ book. (كتابي)", options: ["my", "me", "I", "mine the"], a: 0, exp: "الضمير الملكي قبل الاسم هو my (كتابي = my book)." },
        { id: "en-pr-5", skill: "pronouns", grade: "all", q: "She loves ___ family.", options: ["her", "she", "hers", "his"], a: 0, exp: "الضمير الملكي مع She هو her (عائلتها = her family)." },
        { id: "en-pr-6", skill: "prep-places", grade: "all", q: "The bank is ___ the school and the mosque.", options: ["between", "under", "in", "on"], a: 0, exp: "between تعني «بين شيئين»: between the school and the mosque." },
        { id: "en-pr-7", skill: "pronouns", grade: "all", q: "We study English with ___ teacher.", options: ["our", "us", "we", "ours"], a: 0, exp: "الضمير الملكي مع We هو our (معلّمنا = our teacher)." },
        { id: "en-pr-8", skill: "prep-places", grade: "all", q: "The meeting is ___ 3 o'clock.", options: ["at", "in", "on", "under"], a: 0, exp: "نستخدم at مع التوقيت: at 3 o'clock." }
      ]
    },
    {
      id: "questions",
      name: "الأسئلة والإجابة القصيرة",
      grades: [7, 8, 9],
      summary: "أدوات الاستفهام Wh-questions وYes/No questions.",
      lesson: [
        {
          t: "أدوات الاستفهام",
          h: "<ul><li><b>What</b>: ماذا (What is your name?)</li><li><b>Where</b>: أين (Where do you live?)</li><li><b>When</b>: متى (When is the test?)</li><li><b>Why</b>: لماذا (Why are you late?)</li><li><b>How</b>: كيف (How are you?)</li><li><b>Who</b>: من (Who is your teacher?)</li></ul><div class='example'>إجابة سؤال بـDoes: Yes, he does. / No, he doesn't.</div>"
        }
      ],
      questions: [
        { id: "en-qz-1", skill: "wh-questions", grade: "all", q: "___ do you live? — In Baghdad.", options: ["Where", "What", "When", "Who"], a: 0, exp: "الإجابة In Baghdad تدلّ على المكان، فالأداة الصحيحة Where (أين)." },
        { id: "en-qz-2", skill: "wh-questions", grade: "all", q: "___ is your name? — Ali.", options: ["What", "Where", "When", "Why"], a: 0, exp: "نستخدم What لسؤال عن الاسم: What is your name?" },
        { id: "en-qz-3", skill: "yesno", grade: "all", q: "Does she like tea? — Yes, she ___.", options: ["does", "do", "likes", "is"], a: 0, exp: "الإجابة القصيرة عن Does هي does: Yes, she does." },
        { id: "en-qz-4", skill: "yesno", grade: "all", q: "Do they play football? — No, they ___.", options: ["don't", "doesn't", "aren't", "not"], a: 0, exp: "الإجابة القصيرة بالنفي عن Do هي don't: No, they don't." },
        { id: "en-qz-5", skill: "wh-questions", grade: "all", q: "___ is the test? — Tomorrow.", options: ["When", "Where", "Who", "What"], a: 0, exp: "الإجابة Tomorrow (غدًا) تدلّ على الزمان، فالأداة When (متى)." },
        { id: "en-qz-6", skill: "wh-questions", grade: "all", q: "___ is your English teacher? — Mr. Karim.", options: ["Who", "Where", "When", "How"], a: 0, exp: "نستخدم Who للسؤال عن الأشخاص: Who is your teacher?" },
        { id: "en-qz-7", skill: "wh-questions", grade: "all", q: "___ are you? — I am fine, thanks.", options: ["How", "What", "Where", "Who"], a: 0, exp: "How are you? تعني «كيف حالك؟» وهي من أشهر التعابير." },
        { id: "en-qz-8", skill: "yesno", grade: "all", q: "Is he a student? — Yes, he ___.", options: ["is", "does", "do", "are"], a: 0, exp: "الإجابة القصيرة عن Is هي is: Yes, he is." }
      ]
    }
  ]
});
