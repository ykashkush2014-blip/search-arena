/* ===== اختباري — محرّك المنصة ===== */
(function () {
  "use strict";

  /* ================= البيانات ================= */
  const SUBJECTS = window.QZ_DATA || [];
  const QINDEX = {}; // معرف السؤال -> {q, topic, subject}

  SUBJECTS.forEach(function (s) {
    (s.topics || []).forEach(function (t) {
      (t.questions || []).forEach(function (q) {
        QINDEX[q.id] = { q: q, topic: t, subject: s };
      });
    });
  });

  /* ================= التخزين ================= */
  const LS_MISTAKES = "qz_mistakes_v1";
  const LS_HISTORY = "qz_history_v1";
  const LS_SEEN = "qz_seen_v1";

  function loadJSON(key, def) {
    try {
      const v = JSON.parse(localStorage.getItem(key));
      return v === null || v === undefined ? def : v;
    } catch (e) {
      return def;
    }
  }
  function saveJSON(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch (e) { /* الوضع الخاص قد يمنع التخزين */ }
  }

  function getMistakes() { return loadJSON(LS_MISTAKES, {}); }
  function getHistory() { return loadJSON(LS_HISTORY, []); }
  function getSeen() { return loadJSON(LS_SEEN, []); }

  function recordMistake(qid) {
    const m = getMistakes();
    const ref = QINDEX[qid];
    if (!m[qid]) {
      m[qid] = { count: 0, firstWrong: Date.now(), skill: ref ? ref.q.skill : "", topic: ref ? ref.topic.id : "" };
    }
    m[qid].count += 1;
    m[qid].lastWrong = Date.now();
    saveJSON(LS_MISTAKES, m);
  }
  function clearMistakes() { saveJSON(LS_MISTAKES, {}); }

  function recordSeen(qids) {
    const seen = getSeen().concat(qids);
    saveJSON(LS_SEEN, seen.slice(-600));
  }

  /* ================= أدوات ================= */
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function nl2br(s) { return esc(s).replace(/\n/g, "<br>"); }

  function fmtTime(sec) {
    sec = Math.max(0, Math.round(sec));
    const m = Math.floor(sec / 60), s = sec % 60;
    return (m < 10 ? "0" : "") + m + ":" + (s < 10 ? "0" : "") + s;
  }

  function fmtDate(ts) {
    try {
      return new Date(ts).toLocaleDateString("ar", { year: "numeric", month: "long", day: "numeric" });
    } catch (e) { return new Date(ts).toLocaleDateString(); }
  }

  const LETTERS = ["أ", "ب", "ج", "د"];

  function mistakeSkills() {
    const m = getMistakes();
    const sk = {};
    Object.keys(m).forEach(function (qid) {
      const ref = QINDEX[qid];
      if (ref) sk[ref.q.skill] = true;
    });
    return sk;
  }

  /* ================= اختيار الأسئلة ================= */
  function topicMatchesGrade(topic, grade) {
    if (grade === "all") return true;
    return (topic.grades || []).indexOf(parseInt(grade, 10)) !== -1;
  }

  function getPool(cfg) {
    const pool = [];
    SUBJECTS.forEach(function (s) {
      if (cfg.subjectId && cfg.subjectId !== "all" && s.id !== cfg.subjectId) return;
      (s.topics || []).forEach(function (t) {
        if (cfg.topicId && cfg.topicId !== "all" && t.id !== cfg.topicId) return;
        if (!topicMatchesGrade(t, cfg.grade || "all")) return;
        (t.questions || []).forEach(function (q) {
          pool.push({ q: q, topic: t, subject: s });
        });
      });
    });
    return pool;
  }

  function buildExam(cfg) {
    const mode = cfg.mode || "fresh";
    const mistakes = getMistakes();
    const skills = mistakeSkills();
    const seen = getSeen();
    let pool = getPool(cfg);

    if (pool.length === 0) return null;

    // ترتيب التفضيل: أسئلة جديدة (لم تُر) أولًا
    const unseen = pool.filter(function (p) { return seen.indexOf(p.q.id) === -1; });
    const seenPool = pool.filter(function (p) { return seen.indexOf(p.q.id) !== -1; });

    let chosen = [];
    const count = Math.min(cfg.count || 10, pool.length);

    if (mode === "practice") {
      // تدريب على الأخطاء: أسئلة جديدة بنفس مهارات الخطأ أولًا
      const weakNew = unseen.filter(function (p) { return skills[p.q.skill] && !mistakes[p.q.id]; });
      const weakOld = pool.filter(function (p) { return mistakes[p.q.id]; });
      const rest = unseen.filter(function (p) { return !skills[p.q.skill]; });
      chosen = shuffle(weakNew).concat(shuffle(weakOld), shuffle(rest)).slice(0, count);
    } else if (mode === "similar") {
      // امتحان مشابه للسابق: نفس المجال، مع نجمة على المشابه لأخطائنا
      const weakFirst = unseen.filter(function (p) { return skills[p.q.skill]; });
      chosen = shuffle(weakFirst).concat(shuffle(unseen.filter(function (p) { return !skills[p.q.skill]; })), shuffle(seenPool)).slice(0, count);
    } else {
      chosen = shuffle(unseen).concat(shuffle(seenPool)).slice(0, count);
    }

    const items = chosen.map(function (p) {
      const opts = p.q.options.map(function (txt, i) {
        return { text: txt, correct: i === p.q.a };
      });
      const shuf = shuffle(opts);
      let star = false, starReason = "";
      if (mode !== "fresh") {
        if (mistakes[p.q.id]) {
          star = true; starReason = "أخطأت بهذا السؤال سابقًا";
        } else if (skills[p.q.skill]) {
          star = true; starReason = "مشابه لسؤال أخطأت به سابقًا";
        }
      }
      return {
        qid: p.q.id,
        q: p.q,
        topic: p.topic,
        subject: p.subject,
        options: shuf,
        selected: -1,
        star: star,
        starReason: starReason
      };
    });

    return {
      id: "ex-" + Date.now(),
      createdAt: Date.now(),
      mode: mode,
      cfg: cfg,
      items: items,
      submitted: false,
      endsAt: Date.now() + items.length * 75 * 1000
    };
  }

  /* ================= حالة الامتحان الجاري ================= */
  let currentExam = null;
  let currentIdx = 0;
  let timerHandle = null;

  function saveCurrentExam() {
    try { sessionStorage.setItem("qz_current_exam", JSON.stringify({ exam: currentExam, idx: currentIdx })); } catch (e) { }
  }
  function loadCurrentExam() {
    try {
      const raw = sessionStorage.getItem("qz_current_exam");
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (e) { return null; }
  }

  /* ================= العرض ================= */
  const app = document.getElementById("app");

  function setNav(active) {
    document.querySelectorAll(".main-nav a").forEach(function (a) {
      a.classList.toggle("active", a.getAttribute("data-nav") === active);
    });
  }

  function render(html) {
    app.innerHTML = html;
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function subjectById(id) {
    for (let i = 0; i < SUBJECTS.length; i++) if (SUBJECTS[i].id === id) return SUBJECTS[i];
    return null;
  }

  function topicById(sid, tid) {
    const s = subjectById(sid);
    if (!s) return null;
    for (let i = 0; i < s.topics.length; i++) if (s.topics[i].id === tid) return s.topics[i];
    return null;
  }

  /* ================= الصفحة الرئيسية ================= */
  function renderHome() {
    setNav("home");
    const mistakes = getMistakes();
    const history = getHistory();
    const nMistakes = Object.keys(mistakes).length;
    const avg = history.length
      ? Math.round(history.reduce(function (a, h) { return a + h.pct; }, 0) / history.length)
      : 0;

    let subjectsHtml = SUBJECTS.map(function (s) {
      const topicsCount = (s.topics || []).length;
      return (
        '<div class="card hoverable subject-card" onclick="location.hash=\'#/exam?subject=' + esc(s.id) + '\'">' +
        '<div class="icon" style="background:' + esc(s.color || "#4f46e5") + '22">' + (s.icon || "📘") + "</div>" +
        "<h3>" + esc(s.name) + "</h3>" +
        "<p>" + esc(s.desc || "") + "</p>" +
        '<div class="tag-row"><span class="tag">' + topicsCount + " موضوعًا</span><span class='tag'>الصفوف 7–9</span></div>" +
        "</div>"
      );
    }).join("");

    render(
      '<section class="hero">' +
      "<h1>امتحاناتك المحوسبة ⭐<br>كل مرة امتحانٌ مختلف!</h1>" +
      "<p>اختر مادتك وموضوعك، وسنجعل لك امتحانًا محوسبًا. ترى أخطاءك مفصّلة مع شرح سبب كل خطأ، وبعد الامتحان تحصل على امتحان مشابه مع ⭐ على الأسئلة التي تحتاج تدريبًا!</p>" +
      '<div class="hero-badges"><span class="hero-badge">✅ امتحان مختلف كل مرة</span><span class="hero-badge">📕 شرح مفصّل لكل خطأ</span><span class="hero-badge">⭐ نجمة على نقاط ضعفك</span><span class="hero-badge">📚 ملفات شرح لكل مادة</span></div>' +
      '<div class="hero-actions">' +
      '<a class="btn btn-white" href="#/exam">🚀 ابدأ امتحانًا الآن</a>' +
      '<a class="btn btn-ghost-light" href="#/study">📚 ملفات الشرح</a>' +
      (nMistakes ? '<a class="btn btn-ghost-light" href="#/mistakes">📕 دفتر الأخطاء (' + nMistakes + ")</a>" : "") +
      "</div></section>" +

      '<div class="stats-row">' +
      '<div class="stat-box"><div class="num">' + history.length + '</div><div class="lbl">امتحانات أتممتها</div></div>' +
      '<div class="stat-box"><div class="num">' + avg + '%</div><div class="lbl">متوسط نتائجك</div></div>' +
      '<div class="stat-box"><div class="num">' + nMistakes + '</div><div class="lbl">خطأ محفوظ للتدريب</div></div>' +
      '<div class="stat-box"><div class="num">' + Object.keys(QINDEX).length + '</div><div class="lbl">سؤال في البنك</div></div>' +
      "</div>" +

      (nMistakes
        ? '<div class="notice warn">⭐ لديك ' + nMistakes + " سؤالًا أخطأت به. <a href='#/exam?mode=practice'>ابدأ امتحان تدريبي على أخطائك</a> وستظهر ⭐ على الأسئلة المشابهة!</div>"
        : "") +

      '<h2 class="section-title">📖 اختر المادة</h2>' +
      '<div class="grid grid-3">' + subjectsHtml + "</div>" +

      '<h2 class="section-title">⚡ اختصارات</h2>' +
      '<div class="grid grid-2">' +
      '<div class="card hoverable" onclick="location.hash=\'#/exam\'"><h3>📝 امتحان جديد</h3><p class="muted">اختر المادة والصف والمواضيع وعدد الأسئلة.</p></div>' +
      '<div class="card hoverable" onclick="location.hash=\'#/study\'"><h3>📚 ملفات الشرح</h3><p class="muted">شرح مبسّط لكل موضوع: القاعدة والأمثلة والنصائح.</p></div>' +
      "</div>"
    );
  }

  /* ================= ملفات الشرح ================= */
  function renderStudy() {
    setNav("study");
    const cards = SUBJECTS.map(function (s) {
      return (
        '<div class="card hoverable subject-card" onclick="location.hash=\'#/study/' + esc(s.id) + '\'">' +
        '<div class="icon" style="background:' + esc(s.color || "#4f46e5") + '22">' + (s.icon || "📘") + "</div>" +
        "<h3>" + esc(s.name) + "</h3><p>" + esc(s.desc || "") + "</p>" +
        '<div class="tag-row"><span class="tag">' + (s.topics || []).length + " ملف شرح</span></div></div>"
      );
    }).join("");
    render(
      '<div class="page-head"><h2>📚 ملفات الشرح</h2><p>اختر المادة لتشاهد شرحًا مبسّطًا لكل موضوعاتها.</p></div>' +
      '<div class="grid grid-3">' + cards + "</div>"
    );
  }

  function renderStudySubject(sid) {
    setNav("study");
    const s = subjectById(sid);
    if (!s) { renderHome(); return; }
    const cards = (s.topics || []).map(function (t) {
      return (
        '<div class="card hoverable subject-card" onclick="location.hash=\'#/study/' + esc(s.id) + "/" + esc(t.id) + '\'">' +
        "<h3>📄 " + esc(t.name) + "</h3><p>" + esc(t.summary || "") + "</p>" +
        '<div class="tag-row"><span class="tag">' + (t.questions || []).length + " سؤال تدريب</span>" +
        '<span class="tag">الصفوف ' + (t.grades || [7, 8, 9]).join("، ") + "</span></div></div>"
      );
    }).join("");
    render(
      '<div class="breadcrumbs"><a href="#/study">ملفات الشرح</a> ← ' + esc(s.name) + "</div>" +
      '<div class="page-head"><h2>' + (s.icon || "") + " " + esc(s.name) + '</h2><p>' + esc(s.desc || "") + "</p></div>" +
      '<div class="grid grid-2">' + cards + "</div>"
    );
  }

  function renderLesson(sid, tid) {
    setNav("study");
    const s = subjectById(sid);
    const t = topicById(sid, tid);
    if (!s || !t) { renderHome(); return; }
    const sections = (t.lesson || []).map(function (sec) {
      return "<h3>" + esc(sec.t) + "</h3>" + sec.h;
    }).join("");
    render(
      '<div class="breadcrumbs"><a href="#/study">ملفات الشرح</a> ← <a href="#/study/' + esc(s.id) + '">' + esc(s.name) + "</a> ← " + esc(t.name) + "</div>" +
      '<div class="page-head"><h2>📄 ' + esc(t.name) + '</h2><p>' + esc(t.summary || "") + "</p></div>" +
      '<div class="lesson-content">' + sections + "</div>" +
      '<div class="exam-nav">' +
      '<a class="btn btn-primary" href="#/exam?subject=' + esc(s.id) + "&topic=" + esc(t.id) + '">🚀 امتحان على هذا الموضوع</a>' +
      '<a class="btn btn-ghost" href="#/study/' + esc(s.id) + '">↩ العودة إلى المواد</a></div>'
    );
  }

  /* ================= إعداد الامتحان ================= */
  let setupState = { subjectId: "all", topicId: "all", grade: "all", count: 10 };

  function renderExamSetup(params) {
    setNav("");
    if (params && params.subject) setupState.subjectId = params.subject;
    if (params && params.topic) setupState.topicId = params.topic;

    const subjectChips = [{ id: "all", name: "كل المواد", icon: "🌈" }].concat(SUBJECTS).map(function (s) {
      return '<button class="chip' + (setupState.subjectId === s.id ? " selected" : "") + '" data-setup="subject" data-val="' + esc(s.id) + '">' + (s.icon || "") + " " + esc(s.name) + "</button>";
    }).join("");

    const gradeChips = [
      { id: "all", name: "كل الصفوف" }, { id: "7", name: "الصف السابع" },
      { id: "8", name: "الصف الثامن" }, { id: "9", name: "الصف التاسع" }
    ].map(function (g) {
      return '<button class="chip' + (setupState.grade === g.id ? " selected" : "") + '" data-setup="grade" data-val="' + g.id + '">' + g.name + "</button>";
    }).join("");

    const countChips = [5, 10, 15, 20].map(function (c) {
      return '<button class="chip' + (setupState.count === c ? " selected" : "") + '" data-setup="count" data-val="' + c + '">' + c + " أسئلة</button>";
    }).join("");

    // قائمة المواضيع حسب المادة والصف
    let topics = [];
    SUBJECTS.forEach(function (s) {
      if (setupState.subjectId !== "all" && s.id !== setupState.subjectId) return;
      (s.topics || []).forEach(function (t) {
        if (!topicMatchesGrade(t, setupState.grade)) return;
        topics.push({ id: t.id, name: (setupState.subjectId === "all" ? s.name + " — " : "") + t.name });
      });
    });
    const topicOptions = ['<option value="all"' + (setupState.topicId === "all" ? " selected" : "") + ">كل المواضيع (امتحان مختلط)</option>"]
      .concat(topics.map(function (t) {
        return '<option value="' + esc(t.id) + '"' + (setupState.topicId === t.id ? " selected" : "") + ">" + esc(t.name) + "</option>";
      })).join("");

    render(
      '<div class="page-head"><h2>📝 إنشاء امتحان محوسب</h2><p>اختر ما تريد وسنُنشئ لك امتحانًا مختلفًا عن كل الامتحانات السابقة.</p></div>' +
      '<div class="setup-panel">' +
      '<div class="form-row"><label>1) المادة</label><div class="choice-chips">' + subjectChips + "</div></div>" +
      '<div class="form-row"><label>2) الصف</label><div class="choice-chips">' + gradeChips + "</div></div>" +
      '<div class="form-row"><label>3) الموضوع</label><select id="setup-topic">' + topicOptions + "</select></div>" +
      '<div class="form-row"><label>4) عدد الأسئلة</label><div class="choice-chips">' + countChips + "</div></div>" +
      '<button class="btn btn-primary btn-block" id="start-exam">🚀 إنشاء الامتحان وبدء الحل</button>' +
      '<p class="muted" style="margin-top:12px">💡 كل امتحان يُخلط ترتيب أسئلته وخياراته، فلن تجد الامتحان نفسه مرتين.</p>' +
      "</div>"
    );

    app.querySelectorAll("[data-setup]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const kind = btn.getAttribute("data-setup");
        const val = btn.getAttribute("data-val");
        if (kind === "subject") { setupState.subjectId = val; setupState.topicId = "all"; }
        if (kind === "grade") { setupState.grade = val; setupState.topicId = "all"; }
        if (kind === "count") { setupState.count = parseInt(val, 10); }
        renderExamSetup({});
      });
    });
    const topicSel = document.getElementById("setup-topic");
    if (topicSel) topicSel.addEventListener("change", function () { setupState.topicId = topicSel.value; });
    document.getElementById("start-exam").addEventListener("click", function () {
      startExam({
        subjectId: setupState.subjectId,
        topicId: setupState.topicId || "all",
        grade: setupState.grade,
        count: setupState.count,
        mode: "fresh"
      });
    });
  }

  /* ================= تشغيل الامتحان ================= */
  function startExam(cfg) {
    const exam = buildExam(cfg);
    if (!exam) {
      render('<div class="notice warn">لا توجد أسئلة لهذا الاختيار. جرّب مادة أو موضوعًا آخر.</div>');
      return;
    }
    currentExam = exam;
    currentIdx = 0;
    recordSeen(exam.items.map(function (it) { return it.qid; }));
    saveCurrentExam();
    location.hash = "#/exam/run";
    renderExamRun();
  }

  function renderExamRun() {
    setNav("");
    if (!currentExam) {
      const saved = loadCurrentExam();
      if (saved && saved.exam && !saved.exam.submitted) {
        currentExam = saved.exam;
        currentIdx = saved.idx || 0;
      } else {
        render('<div class="notice info">لا يوجد امتحان جارٍ. <a href="#/exam">أنشئ امتحانًا جديدًا</a>.</div>');
        return;
      }
    }
    const exam = currentExam;
    const it = exam.items[currentIdx];
    const total = exam.items.length;
    const answered = exam.items.filter(function (x) { return x.selected >= 0; }).length;
    const pct = Math.round((answered / total) * 100);

    const opts = it.options.map(function (o, i) {
      return (
        '<button class="option-btn' + (it.selected === i ? " selected" : "") + '" data-opt="' + i + '">' +
        '<span class="option-letter">' + LETTERS[i] + "</span><span>" + esc(o.text) + "</span></button>"
      );
    }).join("");

    const dots = exam.items.map(function (x, i) {
      return '<button class="q-dot' + (x.selected >= 0 ? " answered" : "") + (i === currentIdx ? " current" : "") + (x.star ? " starred" : "") + '" data-go="' + i + '">' + (i + 1) + "</button>";
    }).join("");

    render(
      '<div class="exam-topbar">' +
      '<div class="exam-timer" id="exam-timer">⏱ --:--</div>' +
      '<div class="progress-wrap"><div class="progress-bar" style="width:' + pct + '%"></div></div>' +
      '<div class="muted"><b>' + answered + "</b> من <b>" + total + "</b> تمت الإجابة</div>" +
      "</div>" +

      '<div class="question-grid">' + dots + "</div>" +

      '<div class="question-card">' +
      '<div class="question-meta">' +
      '<span class="q-number">السؤال ' + (currentIdx + 1) + " من " + total + "</span>" +
      '<span class="tag">' + esc(it.subject.name) + " • " + esc(it.topic.name) + "</span>" +
      (it.star ? '<span class="star-badge">⭐ ' + esc(it.starReason) + "</span>" : "") +
      "</div>" +
      '<div class="question-text">' + nl2br(it.q.q) + "</div>" +
      '<div class="options-list">' + opts + "</div>" +
      '<div class="exam-nav">' +
      '<button class="btn btn-ghost" id="prev-q"' + (currentIdx === 0 ? " disabled" : "") + ">→ السابق</button>" +
      (currentIdx === total - 1
        ? '<button class="btn btn-ok" id="submit-exam">✅ إنهاء الامتحان وعرض النتيجة</button>'
        : '<button class="btn btn-primary" id="next-q">التالي ←</button>') +
      "</div></div>" +
      '<div class="exam-nav"><button class="btn btn-danger btn-sm" id="cancel-exam">إلغاء الامتحان</button></div>'
    );

    app.querySelectorAll("[data-opt]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        exam.items[currentIdx].selected = parseInt(btn.getAttribute("data-opt"), 10);
        saveCurrentExam();
        renderExamRun();
      });
    });
    app.querySelectorAll("[data-go]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        currentIdx = parseInt(btn.getAttribute("data-go"), 10);
        saveCurrentExam();
        renderExamRun();
      });
    });
    const prev = document.getElementById("prev-q");
    if (prev) prev.addEventListener("click", function () { if (currentIdx > 0) { currentIdx--; saveCurrentExam(); renderExamRun(); } });
    const next = document.getElementById("next-q");
    if (next) next.addEventListener("click", function () { if (currentIdx < exam.items.length - 1) { currentIdx++; saveCurrentExam(); renderExamRun(); } });
    const sub = document.getElementById("submit-exam");
    if (sub) sub.addEventListener("click", function () { submitExam(); });
    document.getElementById("cancel-exam").addEventListener("click", function () {
      if (confirm("هل تريد إلغاء الامتحان؟")) {
        currentExam = null;
        try { sessionStorage.removeItem("qz_current_exam"); } catch (e) { }
        location.hash = "#/";
      }
    });

    startTimer();
  }

  function startTimer() {
    if (timerHandle) clearInterval(timerHandle);
    function tick() {
      const el = document.getElementById("exam-timer");
      if (!el || !currentExam) { clearInterval(timerHandle); return; }
      const remaining = (currentExam.endsAt - Date.now()) / 1000;
      el.textContent = "⏱ " + fmtTime(remaining);
      if (remaining <= 60) el.classList.add("warn");
      if (remaining <= 0) {
        clearInterval(timerHandle);
        submitExam(true);
      }
    }
    tick();
    timerHandle = setInterval(tick, 1000);
  }

  /* ================= التسليم والنتائج ================= */
  function submitExam(auto) {
    if (!currentExam) return;
    if (!auto) {
      const unanswered = currentExam.items.filter(function (x) { return x.selected < 0; }).length;
      if (unanswered > 0 && !confirm("لديك " + unanswered + " سؤالًا بلا إجابة. هل تريد إنهاء الامتحان؟")) return;
    }
    if (timerHandle) clearInterval(timerHandle);
    currentExam.submitted = true;

    let correct = 0, wrong = 0;
    currentExam.items.forEach(function (it) {
      const ok = it.selected >= 0 && it.options[it.selected].correct;
      it.correct = ok;
      if (ok) correct++; else { wrong++; recordMistake(it.qid); }
    });
    currentExam.correct = correct;
    currentExam.wrong = wrong;
    currentExam.pct = Math.round((correct / currentExam.items.length) * 100);

    const hist = getHistory();
    hist.push({
      date: Date.now(),
      subject: currentExam.cfg.subjectId,
      topic: currentExam.cfg.topicId,
      label: examLabel(currentExam.cfg),
      total: currentExam.items.length,
      correct: correct,
      wrong: wrong,
      pct: currentExam.pct
    });
    saveJSON(LS_HISTORY, hist.slice(-100));
    saveCurrentExam();
    location.hash = "#/results";
    renderResults();
  }

  function examLabel(cfg) {
    let parts = [];
    if (cfg.subjectId && cfg.subjectId !== "all") {
      const s = subjectById(cfg.subjectId);
      if (s) parts.push(s.name);
    } else parts.push("كل المواد");
    if (cfg.topicId && cfg.topicId !== "all") {
      let tname = "";
      SUBJECTS.forEach(function (s) {
        (s.topics || []).forEach(function (t) {
          if (t.id === cfg.topicId) tname = t.name;
        });
      });
      if (tname) parts.push(tname);
    }
    return parts.join(" — ");
  }

  function renderResults() {
    setNav("");
    let exam = currentExam;
    if (!exam) {
      const saved = loadCurrentExam();
      if (saved && saved.exam && saved.exam.submitted) exam = saved.exam;
    }
    if (!exam) {
      render('<div class="notice info">لا توجد نتيجة لعرضها. <a href="#/exam">ابدأ امتحانًا</a>.</div>');
      return;
    }
    currentExam = exam;

    const total = exam.items.length;
    const pct = exam.pct;
    const msg = pct >= 85 ? "ممتاز جدًا! 🌟" : pct >= 70 ? "جيد جدًا! 👏" : pct >= 50 ? "لا بأس، تدرّب أكثر! 💪" : "تحتاج مراجعة الشرح والتدريب! 📚";

    const review = exam.items.map(function (it) {
      const selTxt = it.selected >= 0 ? it.options[it.selected].text : "لم تُجب";
      const correctOpt = it.options.filter(function (o) { return o.correct; })[0];
      return (
        '<div class="review-item' + (it.correct ? "" : " wrong") + (it.star ? " starred-q" : "") + '">' +
        '<div class="q-head"><div class="q-text">' + nl2br(it.q.q) + "</div>" +
        (it.star ? '<span class="star-badge">⭐ ' + esc(it.starReason) + "</span>" : "") + "</div>" +
        '<div class="answer-line"><span class="muted">إجابتك:</span><span class="answer-chip ' + (it.correct ? "good" : "bad") + '">' + esc(selTxt) + "</span></div>" +
        (it.correct ? "" : '<div class="answer-line"><span class="muted">الإجابة الصحيحة:</span><span class="answer-chip good">' + esc(correctOpt.text) + "</span></div>") +
        '<div class="explain-box"><div class="exp-title">💡 لماذا؟ شرح الإجابة</div><div>' + esc(it.q.exp) + "</div></div>" +
        "</div>"
      );
    }).join("");

    render(
      '<div class="result-hero">' +
      '<div class="score-ring-wrap"><div class="score-ring" style="--pct:' + pct + '%"><div class="inner"><div class="pct">' + pct + '%</div><div class="lbl">النتيجة</div></div></div></div>' +
      "<h2>" + msg + "</h2>" +
      "<p>أجبتَ إجابةً صحيحة عن <b>" + exam.correct + "</b> من <b>" + total + "</b> أسئلة، وعدد أخطائك: <b>" + exam.wrong + "</b>.</p>" +
      '<div class="result-actions">' +
      '<a class="btn btn-star" href="#/exam?similar=1">⭐ امتحان مشابه (مع نجمة على أخطائك)</a>' +
      '<a class="btn btn-white" href="#/exam?again=1">🔄 امتحان جديد مختلف</a>' +
      '<a class="btn btn-ghost-light" href="#/">🏠 الرئيسية</a>' +
      "</div></div>" +

      '<h2 class="section-title">📕 مراجعة الأسئلة والشرح</h2>' +
      '<div class="grid" style="grid-template-columns:1fr">' + review + "</div>" +

      '<div class="notice info">💡 حفظنا أخطائك في <a href="#/mistakes">دفتر الأخطاء</a> لتتدرب عليها في امتحانات قادمة مع ⭐ على الأسئلة المشابهة.</div>'
    );
  }

  /* ================= دفتر الأخطاء ================= */
  function renderMistakes() {
    setNav("mistakes");
    const mistakes = getMistakes();
    const ids = Object.keys(mistakes);
    if (ids.length === 0) {
      render(
        '<div class="page-head"><h2>📕 دفتر الأخطاء</h2></div>' +
        '<div class="empty-state"><div class="big">🎉</div><h3>لا أخطاء محفوظة!</h3><p>حلّ امتحانًا أولًا، وسنحفظ هنا كل سؤال أخطأت به لندرّبك عليه.</p><a class="btn btn-primary" href="#/exam">🚀 ابدأ امتحانًا</a></div>'
      );
      return;
    }

    const cards = ids.map(function (qid) {
      const ref = QINDEX[qid];
      if (!ref) return "";
      const m = mistakes[qid];
      const correctOpt = ref.q.options[ref.q.a];
      return (
        '<div class="mistake-card">' +
        '<div class="q-head"><div class="q-text">' + nl2br(ref.q.q) + "</div></div>" +
        '<div class="topic-tag">' + esc(ref.subject.name) + " • " + esc(ref.topic.name) + " • أخطأت " + m.count + " مرة</div>" +
        '<div class="answer-line"><span class="muted">الإجابة الصحيحة:</span><span class="answer-chip good">' + esc(correctOpt) + "</span></div>" +
        '<div class="explain-box"><div class="exp-title">💡 الشرح</div><div>' + esc(ref.q.exp) + "</div></div>" +
        "</div>"
      );
    }).join("");

    render(
      '<div class="page-head"><h2>📕 دفتر الأخطاء</h2><p>كل الأسئلة التي أخطأت بها، مع الإجابة الصحيحة والشرح. عالجها وستختفي نقاط ضعفك!</p></div>' +
      '<div class="exam-nav" style="margin-bottom:18px">' +
      '<button class="btn btn-star" id="practice-mistakes">⭐ امتحان تدريبي على أخطائي</button>' +
      '<button class="btn btn-danger btn-sm" id="clear-mistakes">🗑 مسح دفتر الأخطاء</button>' +
      "</div>" +
      '<div class="grid" style="grid-template-columns:1fr">' + cards + "</div>"
    );

    document.getElementById("practice-mistakes").addEventListener("click", function () {
      startExam({ subjectId: "all", topicId: "all", grade: "all", count: Math.min(10, ids.length + 5), mode: "practice" });
    });
    document.getElementById("clear-mistakes").addEventListener("click", function () {
      if (confirm("هل تريد مسح جميع الأخطاء المحفوظة؟")) {
        clearMistakes();
        renderMistakes();
      }
    });
  }

  /* ================= النتائج السابقة ================= */
  function renderHistory() {
    setNav("history");
    const hist = getHistory().slice().reverse();
    if (hist.length === 0) {
      render(
        '<div class="page-head"><h2>📊 نتائجي</h2></div>' +
        '<div class="empty-state"><div class="big">📊</div><h3>لا نتائج بعد</h3><p>أتمّ امتحانك الأول وستظهر نتائجك هنا.</p><a class="btn btn-primary" href="#/exam">🚀 ابدأ امتحانًا</a></div>'
      );
      return;
    }
    const rows = hist.map(function (h) {
      return (
        '<div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">' +
        "<div><b>" + esc(h.label || "امتحان") + "</b><div class='muted' style='font-size:.88rem'>" + fmtDate(h.date) + " • " + h.total + " أسئلة</div></div>" +
        '<div style="display:flex;gap:8px;align-items:center">' +
        '<span class="answer-chip good">صحيح: ' + h.correct + "</span>" +
        '<span class="answer-chip bad">خطأ: ' + h.wrong + "</span>" +
        '<span class="answer-chip neutral">' + h.pct + "%</span></div></div>"
      );
    }).join("");
    render(
      '<div class="page-head"><h2>📊 نتائجي</h2><p>سجلّ امتحاناتك وتطور نتائجك.</p></div>' +
      '<div class="grid" style="grid-template-columns:1fr">' + rows + "</div>"
    );
  }

  /* ================= الموجّه ================= */
  function parseHash() {
    const h = location.hash.replace(/^#\/?/, "");
    const split = h.split("?");
    const parts = split[0].split("/").filter(Boolean);
    const params = {};
    if (split[1]) {
      split[1].split("&").forEach(function (kv) {
        const p = kv.split("=");
        params[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || "");
      });
    }
    return { parts: parts, params: params };
  }

  function router() {
    const r = parseHash();
    const head = r.parts[0];

    if (!head) { renderHome(); return; }
    if (head === "study") {
      if (r.parts[1] && r.parts[2]) renderLesson(r.parts[1], r.parts[2]);
      else if (r.parts[1]) renderStudySubject(r.parts[1]);
      else renderStudy();
      return;
    }
    if (head === "exam") {
      if (r.parts[1] === "run") { renderExamRun(); return; }
      if (r.params.mode === "practice") {
        startExam({ subjectId: "all", topicId: "all", grade: "all", count: 10, mode: "practice" });
        return;
      }
      if (r.params.similar && currentExam) {
        startExam({
          subjectId: currentExam.cfg.subjectId,
          topicId: currentExam.cfg.topicId,
          grade: currentExam.cfg.grade,
          count: currentExam.cfg.count,
          mode: "similar"
        });
        return;
      }
      if (r.params.similar && !currentExam) {
        const saved = loadCurrentExam();
        const cfg = saved && saved.exam ? saved.exam.cfg : { subjectId: "all", topicId: "all", grade: "all", count: 10 };
        startExam({ subjectId: cfg.subjectId, topicId: cfg.topicId, grade: cfg.grade, count: cfg.count, mode: "similar" });
        return;
      }
      if (r.params.again && currentExam) {
        startExam({
          subjectId: currentExam.cfg.subjectId,
          topicId: currentExam.cfg.topicId,
          grade: currentExam.cfg.grade,
          count: currentExam.cfg.count,
          mode: "fresh"
        });
        return;
      }
      renderExamSetup(r.params);
      return;
    }
    if (head === "results") { renderResults(); return; }
    if (head === "mistakes") { renderMistakes(); return; }
    if (head === "history") { renderHistory(); return; }
    renderHome();
  }

  window.addEventListener("hashchange", router);
  if (!SUBJECTS.length) {
    app.innerHTML = '<div class="notice warn">تعذّر تحميل بنك الأسئلة. تأكد من تشغيل الملفات عبر خادم (وليس فتح الملف مباشرة).</div>';
  } else {
    router();
  }
})();
