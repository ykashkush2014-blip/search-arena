// اختبارات: المفتاح المضمَّن (EMBEDDED_API_KEY) + بناء الملف الواحد (scripts/build-single.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { JSDOM } from 'jsdom';
import { APP_ROOT, WEB_ROOT, makeDom, loadScripts, jsonResponse, sseResponse } from './helpers.mjs';
import { buildSingle, checkInlineSafety } from '../scripts/build-single.mjs';

const EMBEDDED = 'AQ.Ab8RN6TESTEMBEDDEDKEY_0123456789abcdefghij';
const USER_KEY = 'AIzaUSERKEY_1234567890abcdef';

// ---------------------------------------------------------------------------
// المتجر: أولوية المفتاح المضمَّن
// ---------------------------------------------------------------------------

function setupStore(embedded) {
  const env = makeDom();
  loadScripts(env.window, ['js/config.js', 'js/dom.js', 'js/store.js']);
  env.window.GeminiStudio.config.EMBEDDED_API_KEY = embedded;
  return { ...env, store: env.window.GeminiStudio.store };
}

test('المفتاح المضمَّن: يُستخدم تلقائيًا عند عدم وجود مفتاح للمستخدم', () => {
  const { store } = setupStore(EMBEDDED);
  assert.equal(store.getApiKey(), EMBEDDED);
  assert.equal(store.getKeySource(), 'embedded');
  assert.equal(store.hasEmbeddedKey(), true);
  assert.equal(store.getUserApiKey(), '');
});

test('المفتاح المضمَّن: مفتاح المستخدم المحفوظ يتقدّم عليه، وحذفه يعود إلى المضمَّن', () => {
  const { store } = setupStore(EMBEDDED);
  store.setApiKey(USER_KEY);
  assert.equal(store.getApiKey(), USER_KEY);
  assert.equal(store.getKeySource(), 'user');
  assert.equal(store.getUserApiKey(), USER_KEY);

  store.clearApiKey();
  assert.equal(store.getApiKey(), EMBEDDED, 'بعد حذف مفتاح المستخدم يبقى المضمَّن فعّالًا');
  assert.equal(store.getKeySource(), 'embedded');

  // setApiKey('') يحذف مفتاح المستخدم فقط
  store.setApiKey(USER_KEY);
  store.setApiKey('');
  assert.equal(store.getApiKey(), EMBEDDED);
});

test('المفتاح المضمَّن: بدونه يعمل السلوك القديم', () => {
  const { store } = setupStore('');
  assert.equal(store.getApiKey(), '');
  assert.equal(store.getKeySource(), '');
  assert.equal(store.hasEmbeddedKey(), false);
  store.setApiKey(USER_KEY);
  assert.equal(store.getApiKey(), USER_KEY);
});

// ---------------------------------------------------------------------------
// بناء الملف الواحد
// ---------------------------------------------------------------------------

test('checkInlineSafety: يرفض </script> و <!-- … <script> ويقبل <!-- العادية', () => {
  assert.throws(() => checkInlineSafety('var x = "</script>";', 't'), /<\/script/);
  assert.throws(() => checkInlineSafety('var a = "</SCRIPT>";', 't'));
  assert.doesNotThrow(() => checkInlineSafety('var a = "ok";', 't'));
  assert.doesNotThrow(() => checkInlineSafety('re = /<!--(?:-?>|)/; // مثل marked', 't'));
  assert.throws(() => checkInlineSafety('var s = "<!-- <script>";', 't'), /<!--/);
  assert.doesNotThrow(() => checkInlineSafety('var s = "<!-- x --> <script>";', 't'));
});

test('build: يبني ملف HTML واحدًا مستقلًا يحتوي المفتاح وكل السكربتات والخطوط', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'gs-build-'));
  const out = path.join(dir, 'single.html');
  try {
    const res = await buildSingle({ key: EMBEDDED, out });
    assert.equal(res.hasKey, true);
    assert.ok(res.scripts >= 24, 'كل السكربتات مضمَّنة');
    assert.ok(res.fonts >= 11, 'كل الخطوط مضمَّنة');
    const html = await readFile(out, 'utf8');
    assert.equal(html.includes(EMBEDDED), true, 'المفتاح مضمَّن');
    assert.match(html, /EMBEDDED_API_KEY: "AQ\.Ab8RN6TESTEMBEDDEDKEY_0123456789abcdefghij",/);
    assert.ok(!/<script[^>]+\bsrc=/i.test(html), 'لا سكربتات خارجية');
    assert.ok(!/<link[^>]+rel="stylesheet"/i.test(html), 'لا أنماط خارجية');
    assert.ok(!/href="css\/|src="assets\//.test(html), 'لا مراجع محلية متبقية');
    assert.ok(html.includes('data:font/woff2;base64,'), 'الخطوط base64');
    assert.ok(html.includes('data:image/svg+xml;base64,'), 'الأيقونة base64');
    assert.equal((html.match(/<script>/g) || []).length, (html.match(/<\/script>/g) || []).length, 'وسوم script متوازنة');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('build: يرفض البناء بدون مفتاح إلا مع allowEmptyKey', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'gs-build-'));
  const out = path.join(dir, 'single.html');
  try {
    await assert.rejects(() => buildSingle({ key: '', out }), /لا يوجد مفتاح/);
    const res = await buildSingle({ key: '', allowEmptyKey: true, out });
    assert.equal(res.hasKey, false);
    const html = await readFile(out, 'utf8');
    assert.match(html, /EMBEDDED_API_KEY: "",/);
    await assert.rejects(() => buildSingle({ key: 'AQ.bad key with spaces', out }), /فراغات|رموز/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('الملف الواحد: يعمل داخل jsdom بالمفتاح المضمَّن (إرسال رسالة + واجهة المفتاح)', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'gs-build-'));
  const out = path.join(dir, 'single.html');
  try {
    await buildSingle({ key: EMBEDDED, out });
    const html = await readFile(out, 'utf8');
    const requests = [];
    const dom = new JSDOM(html, {
      url: 'http://localhost/',
      pretendToBeVisual: true,
      runScripts: 'dangerously',
      beforeParse(w) {
        w.AbortController = globalThis.AbortController;
        w.TextDecoder = globalThis.TextDecoder;
        w.TextEncoder = globalThis.TextEncoder;
        w.ReadableStream = globalThis.ReadableStream;
        w.scrollTo = () => {};
        w.Element.prototype.scrollIntoView = () => {};
        w.fetch = async (url, init = {}) => {
          requests.push({ url: String(url), init });
          const u = String(url);
          if (init.method === 'GET' && u.includes('/v1beta/models')) {
            return jsonResponse({
              models: [{ name: 'models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', supportedGenerationMethods: ['generateContent'] }],
            });
          }
          if (u.includes(':streamGenerateContent')) {
            return sseResponse([
              { candidates: [{ content: { role: 'model', parts: [{ text: 'أهلًا بك!' }] }, finishReason: 'STOP' }] },
            ]);
          }
          if (u.includes(':generateContent')) return jsonResponse({ candidates: [{ content: { role: 'model', parts: [{ text: 'رد' }] }, finishReason: 'STOP' }] });
          throw new Error('Unexpected fetch: ' + u);
        };
      },
    });
    const w = dom.window;
    const d = w.document;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await wait(600);

    assert.equal(w.GeminiStudio.store.getKeySource(), 'embedded');
    assert.equal(d.querySelector('#key-label').textContent, 'المفتاح مُفعّل');
    assert.equal(d.querySelector('#key-modal').classList.contains('open'), false, 'لا تُفتح نافذة المفتاح');
    assert.equal(d.querySelector('#model-label').textContent, 'gemini-3.8-flash');
    const listReq = requests.find((r) => r.url.includes('/v1beta/models'));
    assert.equal(listReq.init.headers['x-goog-api-key'], EMBEDDED);
    assert.ok(!listReq.url.includes(EMBEDDED), 'المفتاح ليس في الرابط');

    const input = d.querySelector('#input');
    input.value = 'مرحبا';
    input.dispatchEvent(new w.Event('input', { bubbles: true }));
    d.querySelector('#composer-form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await wait(500);
    assert.equal(d.querySelectorAll('#messages .msg').length, 2);
    assert.match(d.querySelector('#messages .msg-model .msg-body').textContent, /أهلًا بك/);
    const genReq = requests.find((r) => r.url.includes(':streamGenerateContent'));
    assert.equal(genReq.init.headers['x-goog-api-key'], EMBEDDED);

    // نافذة المفتاح: لا تُظهر المفتاح المضمَّن ولا تسمح بحذفه، وتوضّح أنه جاهز
    d.querySelector('#key-btn').click();
    await wait(50);
    assert.equal(d.querySelector('#key-modal').classList.contains('open'), true);
    assert.equal(d.querySelector('#key-input').value, '');
    assert.equal(d.querySelector('#key-delete').hidden, true);
    assert.match(d.querySelector('#key-message').textContent, /مفتاحًا جاهزًا/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// الخادم: حقن المفتاح لحظة التقديم (بدون كتابته على القرص)
// ---------------------------------------------------------------------------

test('server.mjs: يحقن المفتاح في config.js المقدَّم دون تعديل الملف على القرص', async () => {
  const port = 4400 + Math.floor(Math.random() * 400);
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: APP_ROOT,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', GEMINI_API_KEY: EMBEDDED },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    let base = `http://127.0.0.1:${port}`;
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      await new Promise((r) => setTimeout(r, 100));
      try {
        const res = await fetch(base + '/');
        up = res.ok;
      } catch {
        /* retry */
      }
    }
    assert.ok(up, 'الخادم استمع على المنفذ');
    const served = await (await fetch(base + '/js/config.js')).text();
    assert.match(served, /EMBEDDED_API_KEY: "AQ\.Ab8RN6TESTEMBEDDEDKEY_0123456789abcdefghij",/);
    const disk = readFileSync(path.join(WEB_ROOT, 'js/config.js'), 'utf8');
    assert.equal(disk.includes(EMBEDDED), false, 'الملف على القرص لا يحتوي المفتاح');
    const home = await (await fetch(base + '/')).text();
    assert.ok(home.includes('js/config.js'), 'الصفحة الرئيسية تُقدَّم كما هي');
  } finally {
    child.kill('SIGTERM');
  }
});
