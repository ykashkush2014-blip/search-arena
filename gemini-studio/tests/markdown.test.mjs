import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDom, loadScripts, readWeb } from './helpers.mjs';

function setup() {
  const env = makeDom();
  // نحمّل marked و DOMPurify الحقيقيين، مع hljs مبسّط للتحقق من تمرير اللغة الصحيحة
  // (hljs الحقيقي يُختبر في markdown-real.test.mjs)
  env.window.eval(readWeb('assets/vendor/marked.umd.js'));
  env.window.eval(readWeb('assets/vendor/purify.min.js'));
  env.window.hljs = {
    getLanguage: (l) => (l === 'python' ? {} : null),
    highlight: (code, opts) => ({
      value: code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
      language: opts && opts.language,
    }),
    highlightAuto: (code) => ({ value: code.replace(/</g, '&lt;') }),
  };
  loadScripts(env.window, ['js/config.js', 'js/dom.js', 'js/store.js', 'js/markdown.js']);
  return { ...env, md: env.window.GeminiStudio.md };
}

test('md.render: يحوّل Markdown إلى HTML مع كتل كود وأزرار نسخ', () => {
  const { md } = setup();
  const html = md.render('# عنوان\n\nنص **عريض** و `كود`\n\n```python\nprint("مرحبا")\n```');
  assert.match(html, /<h1>عنوان<\/h1>/);
  assert.match(html, /<strong>عريض<\/strong>/);
  assert.match(html, /class="codeblock"/);
  assert.match(html, /class="copybtn"/);
  assert.match(html, /data-copy="print\(%22%D9%85%D8%B1%D8%AD%D8%A8%D8%A7%22\)"/);
  assert.match(html, /<code class="hljs">print\("مرحبا"\)<\/code>/);
});

test('md.render: يعقّم HTML الخام (منع XSS)', () => {
  const { md } = setup();
  const evil = '<script>alert(1)</script>\n\n<img src=x onerror="alert(2)">\n\n[اضغط](javascript:alert(3))';
  const html = md.render(evil);
  assert.ok(!/<script/i.test(html), 'script يجب أن يُزال');
  assert.ok(!/onerror/i.test(html), 'onerror يجب أن يُزال');
  assert.ok(!/javascript:/i.test(html), 'روابط javascript يجب أن تُعطَّل');
});

test('md.render: الروابط الخارجية تُفتح في تبويب جديد', () => {
  const { md } = setup();
  const html = md.render('[مثال](https://example.com)');
  assert.match(html, /href="https:\/\/example\.com"/);
  assert.match(html, /target="_blank"/);
  assert.match(html, /rel="noopener noreferrer"/);
});

test('md.render: الجداول تُلفّ بحاوية قابلة للتمرير', () => {
  const { md } = setup();
  const html = md.render('| اسم | قيمة |\n|---|---|\n| أ | 1 |');
  assert.match(html, /<div class="table-wrap"><table>/);
  assert.match(html, /<th>اسم<\/th>/);
  assert.match(html, /<td>أ<\/td>/);
});

test('md.render: نص فارغ أو null يعيد سلسلة فارغة', () => {
  const { md } = setup();
  assert.equal(md.render(''), '');
  assert.equal(md.render(null), '');
  assert.equal(md.render(undefined), '');
});

test('md.safeDecode: يسترجع الكود الخام بأمان حتى مع مدخلات تالفة', () => {
  const { md } = setup();
  assert.equal(md.safeDecode(encodeURIComponent('a < b && c > d')), 'a < b && c > d');
  assert.equal(md.safeDecode('%E0%A4%A'), '');
});
