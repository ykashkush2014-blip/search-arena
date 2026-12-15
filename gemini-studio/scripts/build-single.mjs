#!/usr/bin/env node
/**
 * يبني «استوديو Gemini» في ملف HTML واحد مستقل يعمل بالنقر المزدوج (file://) أو من أي استضافة.
 *
 *   node scripts/build-single.mjs            (المفتاح من متغير GEMINI_API_KEY أو من ملف .api-key)
 *   GEMINI_API_KEY=AQ.... node scripts/build-single.mjs
 *   node scripts/build-single.mjs --key=AQ....
 *   node scripts/build-single.mjs --allow-empty-key   (ملف بدون مفتاح مضمَّن)
 *
 * الناتج: dist/gemini-studio.html  (كل شيء مضمَّن: CSS والخطوط والمكتبات والتطبيق والمفتاح)
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web');
const OUT_DIR = path.join(ROOT, 'dist');
const OUT_FILE = path.join(OUT_DIR, 'gemini-studio.html');

const MIME = {
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function parseArgs(argv) {
  const opts = { key: '', allowEmptyKey: false, out: OUT_FILE };
  for (const a of argv.slice(2)) {
    if (a === '--allow-empty-key') opts.allowEmptyKey = true;
    else if (a.startsWith('--key=')) opts.key = a.slice(6);
    else if (a.startsWith('--out=')) opts.out = path.resolve(a.slice(6));
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error('خيار غير معروف: ' + a);
  }
  return opts;
}

async function readKey(opts) {
  if (opts.key) return opts.key.trim();
  if (process.env.GEMINI_API_KEY) return String(process.env.GEMINI_API_KEY).trim();
  try {
    return (await fs.readFile(path.join(ROOT, '.api-key'), 'utf8')).trim();
  } catch {
    return '';
  }
}

/** استبدال حرفي آمن (لا يتأثر بـ $& أو $1 كما في String.replace) */
function mustReplace(text, needle, replacement, label) {
  const idx = text.indexOf(needle);
  if (idx === -1) throw new Error('لم يُعثر على النص المطلوب في ' + label + ': ' + needle.slice(0, 60));
  return text.slice(0, idx) + replacement + text.slice(idx + needle.length);
}

/**
 * يتأكد أن النص آمن للتضمين داخل <script>…</script> وفق محلّل HTML:
 *  - يُمنع وجود </script> إطلاقًا (يُنهي الوسم مبكرًا).
 *  - وجود <!-- مسموح (يُدخل المتصفح في حالة "script data escaped") بشرط ألا يظهر <script
 *    قبل إغلاق التعليق بـ --> (وإلا دخل المتصفح في "script data double escaped" ولن يُغلق الوسم صحيحًا).
 */
export function checkInlineSafety(text, label) {
  if (/<\/script/i.test(text)) throw new Error(label + ': يحتوي على </script> — لا يمكن تضمينه داخل وسم script');
  let from = 0;
  for (;;) {
    const open = text.indexOf('<!--', from);
    if (open === -1) break;
    const close = text.indexOf('-->', open + 4);
    const scriptIdx = text.slice(open + 4).search(/<script(?=[\s/>])/i);
    if (scriptIdx !== -1 && (close === -1 || open + 4 + scriptIdx < close)) {
      throw new Error(label + ': تسلسل «<!-- … <script» غير آمن داخل وسم script');
    }
    from = open + 4;
  }
  return text;
}

export async function buildSingle({ key = '', allowEmptyKey = false, out = OUT_FILE } = {}) {
  const cleanKey = String(key || '').trim();
  if (!cleanKey && !allowEmptyKey) {
    throw new Error(
      'لا يوجد مفتاح Gemini API مضمَّن. مرّر GEMINI_API_KEY=… أو ضع المفتاح في الملف .api-key، ' +
        'أو استخدم --allow-empty-key لبناء نسخة بدون مفتاح (يُطلب من المستخدم إدخاله).'
    );
  }
  if (cleanKey && /\s/.test(cleanKey)) throw new Error('المفتاح يحتوي على فراغات أو أحرف سطر جديد.');
  if (cleanKey && /['"\\<>]/.test(cleanKey)) throw new Error('المفتاح يحتوي على رموز غير متوقعة.');
  if (cleanKey && !/^(AIza[0-9A-Za-z_-]+|AQ\.[0-9A-Za-z_-]+|[0-9A-Za-z_.-]{20,})$/.test(cleanKey)) {
    throw new Error('صيغة المفتاح تبدو غير صحيحة (المتوقع AIza… أو AQ.…).');
  }

  let html = await fs.readFile(path.join(WEB, 'index.html'), 'utf8');

  // ---------------------------------------------------------------------------
  // 1) CSS: fonts.css (مع تحويل الخطوط إلى data URI) + hljs CSS + styles.css
  // ---------------------------------------------------------------------------
  const cssFonts = await fs.readFile(path.join(WEB, 'css/fonts.css'), 'utf8');
  const fontCache = new Map();
  async function fontDataUrl(file) {
    if (!fontCache.has(file)) {
      const buf = await fs.readFile(path.join(WEB, 'assets/fonts', file));
      const ext = path.extname(file).toLowerCase();
      fontCache.set(file, 'data:' + (MIME[ext] || 'font/woff2') + ';base64,' + buf.toString('base64'));
    }
    return fontCache.get(file);
  }

  let fontsCss = '';
  {
    const re = /url\(\s*(['"]?)\.\.\/assets\/fonts\/([^'")]+)\1\s*\)/g;
    let last = 0;
    let m;
    while ((m = re.exec(cssFonts))) {
      fontsCss += cssFonts.slice(last, m.index);
      fontsCss += "url('" + (await fontDataUrl(m[2].trim())) + "')";
      last = re.lastIndex;
    }
    fontsCss += cssFonts.slice(last);
  }

  const hljsCss = await fs.readFile(path.join(WEB, 'assets/vendor/hljs/github-adaptive.min.css'), 'utf8');
  const stylesCss = await fs.readFile(path.join(WEB, 'css/styles.css'), 'utf8');
  for (const [name, css] of [['fonts.css', fontsCss], ['hljs css', hljsCss], ['styles.css', stylesCss]]) {
    if (/<\/style/i.test(css)) throw new Error(name + ': يحتوي على </style>');
    if (css.includes('<!--')) throw new Error(name + ': يحتوي على <!--');
    if (/(^|[^:\w])@import\b/.test(css)) throw new Error(name + ': يحتوي على @import');
    if (/url\((?!['"]?data:)/.test(css)) throw new Error(name + ': يحتوي على رابط url() غير مضمَّن');
  }
  const inlineCss = fontsCss + '\n' + hljsCss + '\n' + stylesCss;

  html = mustReplace(
    html,
    '  <link rel="stylesheet" href="css/fonts.css">\n  <link rel="stylesheet" href="assets/vendor/hljs/github-adaptive.min.css">\n  <link rel="stylesheet" href="css/styles.css">\n',
    '  <style>\n' + inlineCss + '\n  </style>\n',
    'index.html (وسوم CSS)'
  );

  // 2) favicon → data URI
  const favicon = await fs.readFile(path.join(WEB, 'favicon.svg'));
  html = mustReplace(
    html,
    '<link rel="icon" type="image/svg+xml" href="favicon.svg">',
    '<link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,' + favicon.toString('base64') + '">',
    'index.html (favicon)'
  );

  // ---------------------------------------------------------------------------
  // 3) السكربتات: كل <script defer src="..."></script> → <script>محتوى الملف</script>
  // ---------------------------------------------------------------------------
  const scripts = [];
  html = html.replace(/[ \t]*<script defer src="([^"]+)"><\/script>\r?\n?/g, (_m, rel) => {
    scripts.push(rel);
    return '\u0000SCRIPT:' + rel + '\u0000';
  });
  if (!scripts.length) throw new Error('لم يُعثر على أي وسم script في index.html');

  let rebuilt = '';
  {
    const tokenRe = /\u0000SCRIPT:([^\u0000]+)\u0000/g;
    let last = 0;
    let tm;
    while ((tm = tokenRe.exec(html))) {
      rebuilt += html.slice(last, tm.index);
      const rel = tm[1];
      let code = (await fs.readFile(path.join(WEB, rel), 'utf8')).replace(/\r\n/g, '\n');
      if (rel === 'js/config.js') {
        code = mustReplace(
          code,
          "EMBEDDED_API_KEY: '',",
          'EMBEDDED_API_KEY: ' + JSON.stringify(cleanKey) + ',',
          'config.js (EMBEDDED_API_KEY)'
        );
      }
      checkInlineSafety(code, rel);
      rebuilt += '<script>\n' + code + '\n</script>\n';
      last = tokenRe.lastIndex;
    }
    rebuilt += html.slice(last);
    html = rebuilt;
  }
  const leftoverScript = html.match(/<script[^>]+\bsrc="/);
  if (leftoverScript) throw new Error('بقي وسم script خارجي لم يُضمَّن: ' + leftoverScript[0]);

  // ---------------------------------------------------------------------------
  // 4) لا مراجع محلية متبقّية (src/href غير خارجية وغير data:) عدا الروابط التشعبية
  // ---------------------------------------------------------------------------
  const leftovers = [];
  // نتجاهل محتوى وسوم script/style (داخلها نصوص برمجية وليست وسومًا حقيقية)
  const htmlOutsideCode = html
    .replace(/<script>[\s\S]*?<\/script>/g, '<script></script>')
    .replace(/<style>[\s\S]*?<\/style>/g, '<style></style>');
  const attrRe = /\b(src|href)="([^"]*)"/g;
  let am;
  while ((am = attrRe.exec(htmlOutsideCode))) {
    const v = am[2];
    if (/^(https?:|data:|#|mailto:|javascript:)/i.test(v)) continue;
    leftovers.push(am[1] + '="' + v + '"');
  }
  if (leftovers.length) throw new Error('مراجع محلية لم تُضمَّن: ' + leftovers.join(', '));

  // 5) كتابة الملف
  await fs.mkdir(path.dirname(out), { recursive: true });
  await fs.writeFile(out, html, 'utf8');
  return {
    out,
    bytes: Buffer.byteLength(html, 'utf8'),
    scripts: scripts.length,
    fonts: fontCache.size,
    hasKey: !!cleanKey,
  };
}

async function main() {
  const opts = parseArgs(process.argv);
  if (opts.help) {
    console.log('الاستخدام: GEMINI_API_KEY=AQ.... node scripts/build-single.mjs [--allow-empty-key] [--out=file.html]');
    return;
  }
  const key = await readKey(opts);
  const res = await buildSingle({ key, allowEmptyKey: opts.allowEmptyKey, out: opts.out });
  console.log('✅ تم بناء الملف الواحد بنجاح:');
  console.log(
    '   ' +
      path.relative(ROOT, res.out) +
      '  (' +
      res.bytes.toLocaleString('en-US') +
      ' بايت ≈ ' +
      (res.bytes / 1024).toFixed(0) +
      ' KB)'
  );
  console.log('   ' + res.scripts + ' سكربتات مضمَّنة · ' + res.fonts + ' خطوط مضمَّنة (base64)');
  console.log(
    res.hasKey
      ? '   🔑 المفتاح مضمَّن داخل الملف (جاهز للاستخدام مباشرة)'
      : '   ⚠️ بدون مفتاح مضمَّن (سيُطلب من المستخدم إدخاله)'
  );
  console.log('   افتح الملف بالنقر المزدوج في المتصفح — يعمل بدون خادم وبدون إنترنت للخطوط والمكتبات.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('❌ فشل البناء:', err.message);
    process.exit(1);
  });
}
