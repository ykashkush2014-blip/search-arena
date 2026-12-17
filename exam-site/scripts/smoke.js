/* اختبار تشغيل شامل: يحاكي المتصفح ويجري رحلة الطالب كاملة */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function makeEl(attrs) {
  return {
    innerHTML: "", textContent: "", value: "all", style: {}, disabled: false,
    classList: { add() { }, remove() { }, toggle() { } },
    listeners: {},
    addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); },
    getAttribute(k) { return attrs && attrs[k] !== undefined ? attrs[k] : null; },
    querySelectorAll(sel) { return documentStub.querySelectorAll(sel); },
    click() { (this.listeners.click || []).forEach((fn) => fn()); }
  };
}

const elements = {};
const selectorCache = {};
const handlers = {};

const documentStub = {
  getElementById(id) {
    if (!elements[id]) elements[id] = makeEl();
    return elements[id];
  },
  querySelectorAll(sel) {
    if (selectorCache[sel]) return selectorCache[sel];
    let list = [];
    if (sel === ".main-nav a") list = [makeEl({ "data-nav": "home" }), makeEl({ "data-nav": "study" })];
    else {
      const m = sel.match(/\[data-(opt|go|setup)\]/);
      if (m) {
        const key = "data-" + m[1];
        for (let i = 0; i < 4; i++) {
          const el = makeEl({ [key]: String(i) });
          if (key === "data-setup") el.getAttribute = (k) => (k === "data-setup" ? "count" : k === "data-val" ? String(5 + i * 5) : null);
          list.push(el);
        }
      }
    }
    selectorCache[sel] = list;
    return list;
  }
};

const store = {};
const storageStub = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; }
};

const locationStub = { hash: "#/" };

const sandbox = {
  window: {
    addEventListener: (t, fn) => { handlers[t] = fn; },
    scrollTo: () => { },
  },
  document: documentStub,
  location: locationStub,
  localStorage: storageStub,
  sessionStorage: storageStub,
  confirm: () => true,
  alert: () => { },
  setInterval: () => 0,
  clearInterval: () => { },
  console
};
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);

function run(file) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), sandbox, { filename: file });
}

if (process.env.SINGLE === "1") {
  const htmlSrc = fs.readFileSync(path.join(__dirname, "..", "exam-site-single.html"), "utf8");
  const m = htmlSrc.match(/<script>([\s\S]*)<\/script>/);
  if (!m) throw new Error("لم يُعثر على كتلة السكربت في الملف الموحّد");
  vm.runInContext(m[1], sandbox, { filename: "exam-site-single.html" });
  console.log("📦 اختبار الملف الموحّد exam-site-single.html");
} else {
  ["js/data/arabic.js", "js/data/math.js", "js/data/science.js", "js/data/english.js", "js/data/history_geo.js"].forEach(run);
  run("js/app.js");
}

function go(hash, label) {
  locationStub.hash = hash;
  handlers.hashchange();
  const html = elements["app"].innerHTML;
  if (!html || html.length < 50) throw new Error("صفحة فارغة: " + label);
  console.log("✅ " + label + " (" + html.length + " حرف)");
}

function assert(cond, msg) {
  if (!cond) throw new Error("فشل الاختيار: " + msg);
  console.log("✅ " + msg);
}

/* 1) المسارات الأساسية */
go("#/", "الرئيسية");
go("#/study", "ملفات الشرح");
go("#/study/math", "مواضيع الرياضيات");
go("#/study/math/angles", "درس الزوايا");
go("#/study/science/cell", "درس الخلية");
go("#/exam", "إعداد الامتحان");

/* 2) امتحان تدريبي (يبدأ تلقائيًا) */
go("#/exam?mode=practice", "بدء امتحان تدريبي");
assert(/السؤال 1 من/.test(elements["app"].innerHTML), "شاشة الأسئلة ظهرت");

/* الإجابة عن السؤال الأول ثم التنقل */
const optBtns = documentStub.querySelectorAll("[data-opt]");
optBtns[0].click();
assert(/selected/.test(elements["app"].innerHTML), "تم اختيار إجابة");

const goBtns = documentStub.querySelectorAll("[data-go]");
goBtns[3] ? goBtns[3].click() : goBtns[1].click();

/* إنهاء الامتحان */
elements["submit-exam"].click();
assert(/النتيجة/.test(elements["app"].innerHTML), "شاشة النتائج ظهرت");
assert(/لماذا/.test(elements["app"].innerHTML), "الشرح موجود في المراجعة");

/* 3) امتحان مشابه مع النجوم */
go("#/exam?similar=1", "امتحان مشابه ⭐");
assert(/السؤال 1 من/.test(elements["app"].innerHTML), "الامتحان المشابه يعمل");

/* 4) دفتر الأخطاء والسجل */
go("#/mistakes", "دفتر الأخطاء");
assert(/دفتر الأخطاء/.test(elements["app"].innerHTML), "دفتر الأخطاء يعرض");
go("#/history", "سجل النتائج");
assert(/نتائج|امتحان/.test(elements["app"].innerHTML), "سجل النتائج يعرض");

/* 5) تدريب على الأخطاء من الدفتر */
go("#/mistakes", "دفتر الأخطاء");
elements["practice-mistakes"].click();
assert(/السؤال 1 من/.test(elements["app"].innerHTML), "زر التدريب على الأخطاء يعمل");

/* 6) امتحان مادة بعينها */
locationStub.hash = "#/exam";
handlers.hashchange();
elements["start-exam"].click();
const htmlAfterStart = elements["app"].innerHTML;
assert(/السؤال 1 من|لا توجد أسئلة/.test(htmlAfterStart), "زر إنشاء الامتحان يعمل");

console.log("\n🎉 كل اختبارات التشغيل ناجحة!");
