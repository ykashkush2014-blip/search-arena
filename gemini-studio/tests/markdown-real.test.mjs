import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDom, readWeb } from './helpers.mjs';

// اختبار تكامل حقيقي مع مكتبات البائع (marked + DOMPurify + highlight.js)
function setup() {
  const env = makeDom();
  env.window.eval(readWeb('assets/vendor/hljs/highlight.min.js'));
  env.window.eval(readWeb('assets/vendor/marked.umd.js'));
  env.window.eval(readWeb('assets/vendor/purify.min.js'));
  env.window.eval(readWeb('js/config.js'));
  env.window.eval(readWeb('js/dom.js'));
  env.window.eval(readWeb('js/markdown.js'));
  return { ...env, md: env.window.GeminiStudio.md };
}

test('تكامل حقيقي: marked + DOMPurify + highlight.js', () => {
  const { md, document } = setup();
  const src = [
    '## العنوان',
    '',
    'فقرة فيها **عريض** و *مائل* و [رابط آمن](https://example.org).',
    '',
    '```js',
    'const x = "<tag>"; // تعليق',
    'console.log(x);',
    '```',
    '',
    '| عمود | آخر |',
    '| --- | --- |',
    '| 1 | 2 |',
    '',
    '- [x] منجز',
    '- [ ] قيد التنفيذ',
  ].join('\n');

  const html = md.render(src);
  const host = document.createElement('div');
  host.innerHTML = html;

  assert.ok(host.querySelector('h2'), 'العنوان موجود');
  assert.ok(host.querySelector('strong'));
  const link = host.querySelector('a');
  assert.equal(link.getAttribute('href'), 'https://example.org');
  assert.equal(link.getAttribute('target'), '_blank');
  assert.equal(link.getAttribute('rel'), 'noopener noreferrer');

  const code = host.querySelector('.codeblock pre code');
  assert.ok(code, 'كتلة الكود موجودة');
  assert.ok(host.querySelector('.codeblock pre code .hljs-keyword'), 'التلوين النحوي يعمل');
  assert.equal(code.textContent.includes('const x = "<tag>";'), true);

  const copy = host.querySelector('.copybtn');
  assert.ok(copy);
  assert.equal(md.safeDecode(copy.getAttribute('data-copy')), 'const x = "<tag>"; // تعليق\nconsole.log(x);');

  assert.ok(host.querySelector('.table-wrap table th'));
  assert.ok(host.querySelector('input[type="checkbox"][checked]'));
});

test('تكامل حقيقي: منع XSS عبر DOMPurify', () => {
  const { md, document } = setup();
  const attacks = [
    '<script>window.__x=1</script>',
    '<img src=x onerror="window.__x=2">',
    '<a href="javascript:window.__x=3">click</a>',
    '<iframe src="https://evil.example"></iframe>',
    '<svg onload="window.__x=4"></svg>',
    '<div style="background:url(javascript:alert(1))">x</div>',
    '**نص** <b onclick="x()">عريض</b>',
  ];
  for (const attack of attacks) {
    const host = document.createElement('div');
    host.innerHTML = md.render(attack);
    assert.equal(host.querySelector('script'), null, 'script: ' + attack);
    assert.equal(host.querySelector('iframe'), null, 'iframe: ' + attack);
    for (const el of host.querySelectorAll('*')) {
      for (const attr of el.attributes) {
        assert.ok(!/^on/i.test(attr.name), `on* attribute found (${attr.name}) in ${attack}`);
        assert.ok(!/^\s*javascript:/i.test(attr.value), `javascript: url found in ${attack}`);
        assert.notEqual(attr.name, 'style', 'style attribute should be stripped');
      }
    }
    assert.equal(host.querySelector('foreignObject'), null);
    assert.equal(host.querySelector('a[href^="javascript:"]'), null);
  }
});

test('تكامل حقيقي: كود بلغة غير مدعومة يُهرَّب بأمان', () => {
  const { md, document } = setup();
  const html = md.render('```unknownlang\n<x> & y\n```');
  const host = document.createElement('div');
  host.innerHTML = html;
  const code = host.querySelector('.codeblock pre code');
  assert.ok(code);
  assert.equal(code.textContent.trim(), '<x> & y');
  assert.equal(host.querySelector('x'), null);
});
