/* فحص بنك الأسئلة: التأكد من سلامة المعرفات والخيارات والإجابات */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const sandbox = { window: {}, console };
vm.createContext(sandbox);

const dataDir = path.join(__dirname, "..", "js", "data");
const files = fs.readdirSync(dataDir).filter((f) => f.endsWith(".js"));

let errors = 0;
let totalQ = 0;
let totalTopics = 0;
const allIds = new Set();

for (const f of files) {
  const code = fs.readFileSync(path.join(dataDir, f), "utf8");
  try {
    vm.runInContext(code, sandbox, { filename: f });
  } catch (e) {
    console.error(`❌ خطأ في تنفيذ ${f}: ${e.message}`);
    errors++;
  }
}

const subjects = sandbox.window.QZ_DATA || [];
if (subjects.length === 0) {
  console.error("❌ لا توجد مواد!");
  process.exit(1);
}

for (const s of subjects) {
  if (!s.id || !s.name || !Array.isArray(s.topics)) {
    console.error(`❌ مادة ناقصة البيانات: ${JSON.stringify(s.id)}`);
    errors++;
    continue;
  }
  for (const t of s.topics) {
    totalTopics++;
    if (!t.id || !t.name || !Array.isArray(t.questions) || !Array.isArray(t.lesson) || t.lesson.length === 0) {
      console.error(`❌ موضوع ناقص (${s.id}/${t.id})`);
      errors++;
      continue;
    }
    if (t.questions.length < 5) {
      console.error(`⚠️ عدد أسئلة قليل في ${s.id}/${t.id}: ${t.questions.length}`);
    }
    for (const q of t.questions) {
      totalQ++;
      if (!q.id || allIds.has(q.id)) {
        console.error(`❌ معرف سؤال مكرر أو مفقود: ${q.id}`);
        errors++;
      }
      allIds.add(q.id);
      if (!q.q || typeof q.q !== "string") { console.error(`❌ نص سؤال مفقود: ${q.id}`); errors++; }
      if (!Array.isArray(q.options) || q.options.length !== 4) { console.error(`❌ خيارات غير صالحة: ${q.id}`); errors++; }
      if (typeof q.a !== "number" || q.a < 0 || q.a > 3) { console.error(`❌ فهرس إجابة غير صالح: ${q.id}`); errors++; }
      if (!q.exp || typeof q.exp !== "string") { console.error(`❌ شرح مفقود: ${q.id}`); errors++; }
      if (!q.skill) { console.error(`❌ skill مفقود: ${q.id}`); errors++; }
      if (!Array.isArray(t.grades)) { console.error(`❌ grades مفقود في ${t.id}`); errors++; }
    }
  }
}

console.log(`✅ المواد: ${subjects.length} | المواضيع: ${totalTopics} | الأسئلة: ${totalQ}`);
if (errors) {
  console.error(`❌ عدد الأخطاء: ${errors}`);
  process.exit(1);
}
console.log("🎉 كل الفحوصات ناجحة!");
