// اختبارات الأوضاع المتخصصة: بحث Google · برمجة (code_execution) · صور (Gemini 3.8 Flash) · نافذة الوكيل
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { WEB_ROOT, jsonResponse, sseResponse } from './helpers.mjs';

const INDEX_HTML = readFileSync(path.join(WEB_ROOT, 'index.html'), 'utf8');
const SCRIPT_ORDER = [
  'assets/vendor/hljs/highlight.min.js',
  'assets/vendor/hljs/languages/dockerfile.min.js',
  'assets/vendor/marked.umd.js',
  'assets/vendor/purify.min.js',
  'js/config.js',
  'js/dom.js',
  'js/store.js',
  'js/api.js',
  'js/markdown.js',
  'js/theme.js',
  'js/ui.js',
];
const KEY = 'AIzaTESTKEY_1234567890abcdef';
const FAKE_PNG = Buffer.from('fake-png-bytes').toString('base64');

const MODELS = {
  models: [
    { name: 'models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-3-pro-image', displayName: 'Gemini 3 Pro Image', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-nano-banana-3', displayName: 'Nano Banana 3', supportedGenerationMethods: ['generateContent'] },
  ],
};

async function boot({ fetchImpl, storage = {} } = {}) {
  const dom = new JSDOM(INDEX_HTML, { url: 'http://localhost/', pretendToBeVisual: true, runScripts: 'outside-only' });
  const w = dom.window;
  w.AbortController = globalThis.AbortController;
  w.TextDecoder = globalThis.TextDecoder;
  w.TextEncoder = globalThis.TextEncoder;
  w.ReadableStream = globalThis.ReadableStream;
  w.scrollTo = () => {};
  w.Element.prototype.scrollIntoView = () => {};
  if (storage['gemini_studio_api_key'] === undefined) storage['gemini_studio_api_key'] = KEY;
  for (const [k, v] of Object.entries(storage)) w.localStorage.setItem(k, v);
  const requests = [];
  const defaultFetch = async (url, init = {}) => {
    const u = String(url);
    if (init.method === 'GET' && u.includes('/v1beta/models')) return jsonResponse(MODELS);
    if (u.includes(':streamGenerateContent')) {
      return sseResponse([
        { candidates: [{ content: { role: 'model', parts: [{ text: 'أهلًا' }] }, finishReason: 'STOP' }] },
      ]);
    }
    if (u.includes(':generateContent')) {
      return jsonResponse({ candidates: [{ content: { role: 'model', parts: [{ text: 'نتيجة' }] }, finishReason: 'STOP' }] });
    }
    throw new Error('Unexpected fetch: ' + u);
  };
  w.fetch = async (url, init = {}) => {
    requests.push({ url: String(url), init });
    return (fetchImpl || defaultFetch)(url, init);
  };
  for (const f of SCRIPT_ORDER) w.eval(readFileSync(path.join(WEB_ROOT, f), 'utf8'));
  await flush(w, 30);
  return { dom, w, d: w.document, requests };
}

async function flush(w, ticks = 10) {
  for (let i = 0; i < ticks; i++) await new Promise((r) => setTimeout(r, 5));
}
const $ = (d, sel) => d.querySelector(sel);

async function send(env, text) {
  const { w, d } = env;
  const input = $(d, '#input');
  input.value = text;
  input.dispatchEvent(new w.Event('input', { bubbles: true }));
  $(d, '#composer-form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  await flush(w, 40);
}

function lastBody(requests, part) {
  const list = requests.filter((r) => r.url.includes(part));
  return JSON.parse(list[list.length - 1].init.body);
}

// ---------------------------------------------------------------------------

test('تبويبات الأوضاع: أربعة أوضاع وتتغير الاقتراحات وزر الإرسال وفق الوضع', async () => {
  const env = await boot();
  const { d } = env;
  const tabs = [...d.querySelectorAll('#mode-tabs .mode-tab')].map((t) => t.getAttribute('data-mode'));
  assert.deepEqual(tabs, ['chat', 'search', 'code', 'image']);
  assert.equal($(d, '#mode-tabs .mode-tab.active').getAttribute('data-mode'), 'chat');
  assert.equal($(d, '#suggestions').children.length, 4);
  const chatFirst = $(d, '#suggestions .suggestion-title').textContent;

  $(d, '.mode-tab[data-mode="image"]').click();
  assert.equal($(d, '.mode-tab.active').getAttribute('data-mode'), 'image');
  assert.equal($(d, '#image-opts').hidden, false, 'خيارات الصور تظهر');
  assert.equal($(d, '#search-toggle').hidden, true, 'زر البحث يختفي في وضع الصور');
  assert.match($(d, '#send-btn').textContent, /ولّد الصورة/);
  assert.match($(d, '#chat-sub').textContent, /توليد الصور/);
  assert.notEqual($(d, '#suggestions .suggestion-title').textContent, chatFirst, 'اقتراحات الصور مختلفة');
  assert.equal(JSON.parse(env.w.localStorage.getItem('gemini_studio_settings')).mode, 'image', 'الوضع يُحفظ');

  $(d, '.mode-tab[data-mode="code"]').click();
  assert.match($(d, '#chat-sub').textContent, /برمجة/);
  assert.equal($(d, '#image-opts').hidden, true);
  assert.equal($(d, '#search-toggle').hidden, false);
});

test('وضع البرمجة: يرسل أداة code_execution + تعليمات المهندس، ويعرض مخرجات التنفيذ', async () => {
  const env = await boot({
    fetchImpl: async (url, init = {}) => {
      const u = String(url);
      if (init.method === 'GET' && u.includes('/v1beta/models')) return jsonResponse(MODELS);
      return sseResponse([
        {
          candidates: [
            {
              content: {
                role: 'model',
                parts: [
                  { text: 'سأكتب الكود وأجربه:' },
                  { executableCode: { language: 'PYTHON', code: 'print(2+2)' } },
                  { codeExecutionResult: { outcome: 'OUTCOME_OK', output: '4\n' } },
                  { text: 'النتيجة 4.' },
                ],
              },
              finishReason: 'STOP',
            },
          ],
        },
      ]);
    },
  });
  const { d, requests } = env;
  $(d, '.mode-tab[data-mode="code"]').click();
  await send(env, 'اجمع 2+2 بالكود');
  const body = lastBody(requests, 'streamGenerateContent');
  assert.deepEqual(body.tools, [{ code_execution: {} }], 'أداة تنفيذ الكود مرسلة');
  assert.match(body.systemInstruction.parts[0].text, /مهندس برمجيات/, 'تعليمات وضع البرمجة مدمجة');
  const out = $(d, '#messages .code-output');
  assert.ok(out, 'مخرجات تنفيذ الكود معروضة');
  assert.match(out.textContent, /OUTCOME_OK/);
  assert.match(out.textContent, /print\(2\+2\)/);
  assert.match(out.textContent, /4/);
  const saved = JSON.parse(env.w.localStorage.getItem('gemini_studio_chats'));
  assert.equal(saved[0].mode, 'code', 'وضع المحادثة محفوظ');
  assert.equal(saved[0].messages[1].codeOutputs.length, 1);
});

test('وضع بحث Google: يفرض أداة google_search ويعرض المصادر، والإيقاف يعيد لوضع المحادثة', async () => {
  const env = await boot({
    fetchImpl: async (url, init = {}) => {
      const u = String(url);
      if (init.method === 'GET' && u.includes('/v1beta/models')) return jsonResponse(MODELS);
      return sseResponse([
        {
          candidates: [
            {
              content: { role: 'model', parts: [{ text: 'الجواب من الويب.' }] },
              finishReason: 'STOP',
              groundingMetadata: {
                webSearchQueries: ['اخبار الذكاء الاصطناعي'],
                groundingChunks: [{ web: { uri: 'https://example.com/news', title: 'Example News' } }],
              },
            },
          ],
        },
      ]);
    },
  });
  const { d, requests } = env;
  $(d, '.mode-tab[data-mode="search"]').click();
  assert.equal($(d, '#search-toggle').getAttribute('aria-pressed'), 'true');
  await send(env, 'ما آخر الأخبار؟');
  const body = lastBody(requests, 'streamGenerateContent');
  assert.deepEqual(body.tools, [{ google_search: {} }]);
  assert.match(body.systemInstruction.parts[0].text, /مساعد بحثي/);
  assert.ok($(d, '#messages .msg-model .sources'), 'قسم المصادر');
  assert.match($(d, '#messages .msg-model .sources').textContent, /Example News/);

  // إيقاف البحث من زر البحث => رجوع لوضع المحادثة
  $(d, '#search-toggle').click();
  assert.equal($(d, '.mode-tab.active').getAttribute('data-mode'), 'chat');
  assert.equal(JSON.parse(env.w.localStorage.getItem('gemini_studio_settings')).mode, 'chat');
});

test('وضع الصور: يرسل responseModalities + imageConfig ويعرض الصور مع أزرار التنزيل والإعادة', async () => {
  const env = await boot({
    storage: {
      gemini_studio_settings: JSON.stringify({ mode: 'image', imageCount: 1, imageSize: '2K', imageAspectRatio: '16:9' }),
    },
    fetchImpl: async (url, init = {}) => {
      const u = String(url);
      if (init.method === 'GET' && u.includes('/v1beta/models')) return jsonResponse(MODELS);
      if (u.includes(':generateContent')) {
        return jsonResponse({
          candidates: [
            {
              content: { role: 'model', parts: [{ text: 'مدينة مستقبلية' }, { inlineData: { mimeType: 'image/png', data: FAKE_PNG }, thoughtSignature: 'sig-img' }] },
              finishReason: 'STOP',
            },
          ],
          usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 10, totalTokenCount: 15 },
        });
      }
      throw new Error('Unexpected fetch: ' + u);
    },
  });
  const { d, requests } = env;
  assert.equal($(d, '#image-opts').hidden, false);
  assert.equal($(d, '#img-ratio').value, '16:9');
  assert.equal($(d, '#img-size').value, '2K');
  await send(env, 'مدينة مستقبلية على البحر');
  const req = requests.find((r) => r.url.includes(':generateContent'));
  assert.match(req.url, /models\/gemini-3\.8-flash:generateContent$/, 'النموذج الوحيد Gemini 3.8 Flash حتى للصور');
  const body = JSON.parse(req.init.body);
  assert.deepEqual(body.generationConfig.responseModalities, ['TEXT', 'IMAGE']);
  assert.deepEqual(body.generationConfig.imageConfig, { aspectRatio: '16:9', imageSize: '2K' });
  assert.match(body.systemInstruction.parts[0].text, /توليد الصور/);
  const part = body.contents[body.contents.length - 1].parts[0];
  assert.equal(part.text, 'مدينة مستقبلية على البحر');

  const img = $(d, '#messages .image-grid img.gen-image');
  assert.ok(img, 'الصورة معروضة');
  assert.equal(img.getAttribute('src'), 'data:image/png;base64,' + FAKE_PNG);
  assert.ok($(d, '[data-action="download-img"]'), 'زر تنزيل الصورة');
  assert.ok($(d, '[data-action="edit-img"]'), 'زر تعديل الصورة');
  assert.ok($(d, '[data-action="regen-image"]'), 'زر صورة أخرى');
  assert.equal($(d, '#messages .msg-model .error-box').hidden, true);
  const saved = JSON.parse(env.w.localStorage.getItem('gemini_studio_chats'));
  assert.equal(saved[0].messages[1].images.length, 1);
  assert.equal(saved[0].messages[1].status, 'ok');
});

test('وضع الصور: العدد > 1 يُرسل طلبات متوازية ويعرض كل الصور + زر تنزيل الكل', async () => {
  const env = await boot({
    storage: { gemini_studio_settings: JSON.stringify({ mode: 'image', imageCount: 3 }) },
    fetchImpl: async (url, init = {}) => {
      const u = String(url);
      if (init.method === 'GET' && u.includes('/v1beta/models')) return jsonResponse(MODELS);
      if (u.includes(':generateContent')) {
        await new Promise((r) => setTimeout(r, 20));
        return jsonResponse({
          candidates: [{ content: { role: 'model', parts: [{ inlineData: { mimeType: 'image/png', data: FAKE_PNG } }] }, finishReason: 'STOP' }],
        });
      }
      throw new Error('Unexpected fetch: ' + u);
    },
  });
  const { d, requests } = env;
  await send(env, 'ثلاث صور لقلعة');
  const gens = requests.filter((r) => r.url.includes(':generateContent'));
  assert.equal(gens.length, 3, 'ثلاثة طلبات متوازية');
  assert.equal(d.querySelectorAll('#messages .image-grid img.gen-image').length, 3);
  assert.ok($(d, '[data-action="download-all-imgs"]'), 'زر تنزيل الكل');
  const saved = JSON.parse(env.w.localStorage.getItem('gemini_studio_chats'));
  assert.equal(saved[0].messages[1].images.length, 3);
  assert.equal(saved[0].messages[1].status, 'ok');
});

test('وضع الصور: تعديل صورة سابقة يرسل الصورة المرجعية inlineData مع الرسالة الجديدة', async () => {
  const env = await boot({
    fetchImpl: async (url, init = {}) => {
      const u = String(url);
      if (init.method === 'GET' && u.includes('/v1beta/models')) return jsonResponse(MODELS);
      if (u.includes(':generateContent')) {
        return jsonResponse({
          candidates: [{ content: { role: 'model', parts: [{ inlineData: { mimeType: 'image/png', data: FAKE_PNG } }] }, finishReason: 'STOP' }],
        });
      }
      throw new Error('Unexpected fetch: ' + u);
    },
  });
  const { d, requests } = env;
  $(d, '.mode-tab[data-mode="image"]').click();
  await send(env, 'قطة على الشاطئ');
  await send(env, 'اجعل السماء ليلية');
  const gens = requests.filter((r) => r.url.includes(':generateContent'));
  assert.equal(gens.length, 2);
  const body = JSON.parse(gens[1].init.body);
  const parts = body.contents[0].parts;
  assert.match(parts[0].text, /اجعل السماء ليلية/);
  assert.match(parts[0].text, /عدّل الصورة المرفقة/, 'توجيه التعديل يوضح أن الصورة المرفقة مرجع');
  assert.equal(parts[1].inlineData.mimeType, 'image/png', 'الصورة السابقة أُرسلت كمرجع للتعديل');
  assert.equal(parts[1].inlineData.data, FAKE_PNG);
});

test('وضع الصور: عند رفض النموذج aspectRatio يزيل النسبة ثم imageConfig كاملًا حتى ينجح', async () => {
  const bodies = [];
  const env = await boot({
    storage: { gemini_studio_settings: JSON.stringify({ mode: 'image', imageCount: 1, imageSize: '4K', imageAspectRatio: '1:1' }) },
    fetchImpl: async (url, init = {}) => {
      const u = String(url);
      if (init.method === 'GET' && u.includes('/v1beta/models')) return jsonResponse(MODELS);
      const body = JSON.parse(init.body);
      bodies.push(body);
      const ic = body.generationConfig.imageConfig;
      if (ic && ic.aspectRatio) {
        return jsonResponse({ error: { code: 400, message: 'Aspect ratio is not enabled for this model.', status: 'INVALID_ARGUMENT' } }, { status: 400 });
      }
      if (ic && ic.imageSize) {
        return jsonResponse({ error: { code: 400, message: 'imageConfig.imageSize is not supported for this model.', status: 'INVALID_ARGUMENT' } }, { status: 400 });
      }
      return jsonResponse({
        candidates: [{ content: { role: 'model', parts: [{ inlineData: { mimeType: 'image/png', data: FAKE_PNG } }] }, finishReason: 'STOP' }],
      });
    },
  });
  const { d } = env;
  await send(env, 'صورة كبيرة');
  assert.equal(bodies.length, 3, '٣ مراحل: كامل ← بلا نسبة ← بلا imageConfig');
  assert.deepEqual({ ...bodies[0].generationConfig.imageConfig }, { aspectRatio: '1:1', imageSize: '4K' });
  assert.deepEqual({ ...bodies[1].generationConfig.imageConfig }, { imageSize: '4K' }, 'المرحلة 1: أزيل aspectRatio فقط');
  assert.equal(bodies[2].generationConfig.imageConfig, undefined, 'المرحلة 2: أزيل imageConfig بالكامل');
  assert.ok(bodies.every((b) => Array.isArray(b.generationConfig.responseModalities)), 'responseModalities باقٍ في كل المحاولات');
  assert.equal(d.querySelectorAll('#messages .image-grid img.gen-image').length, 1);
  assert.equal($(d, '#messages .msg-model .error-box').hidden, true);
});

test('وضع الصور: إذا رفض النموذج الوحيد responseModalities يعيد المحاولة نصيًا ويعرض الرد بدل خطأ فارغ', async () => {
  const calls = [];
  const env = await boot({
    storage: { gemini_studio_settings: JSON.stringify({ mode: 'image', imageCount: 1 }) },
    fetchImpl: async (url, init = {}) => {
      const u = String(url);
      if (init.method === 'GET' && u.includes('/v1beta/models')) return jsonResponse(MODELS);
      const body = JSON.parse(init.body);
      calls.push(body);
      if (body.generationConfig.responseModalities) {
        return jsonResponse({ error: { code: 400, message: 'responseModalities IMAGE is not supported for this model.', status: 'INVALID_ARGUMENT' } }, { status: 400 });
      }
      return jsonResponse({ candidates: [{ content: { role: 'model', parts: [{ text: 'لا أستطيع توليد الصور مباشرة، لكن هذا وصف تفصيلي للمشهد.' }] }, finishReason: 'STOP' }] });
    },
  });
  const { d } = env;
  await send(env, 'لوحة زيتية لجبل');
  assert.equal(calls.length, 2, 'محاولتان: مع الصور ثم نصية');
  assert.equal(calls[1].generationConfig.responseModalities, undefined);
  assert.equal(calls[1].generationConfig.imageConfig, undefined);
  const msg = $(d, '#messages .msg-model');
  assert.equal(msg.querySelector('.error-box').hidden, true, 'لا خطأ أحمر');
  assert.match(msg.textContent, /وصف تفصيلي للمشهد/);
  assert.match(msg.textContent, /ردّ بنص فقط/);
});

test('وضع الصور: رد بلا صورة (حجب) يظهر رسالة خطأ عربية واضحة', async () => {
  const env = await boot({
    storage: { gemini_studio_settings: JSON.stringify({ mode: 'image' }) },
    fetchImpl: async (url, init = {}) => {
      const u = String(url);
      if (init.method === 'GET' && u.includes('/v1beta/models')) return jsonResponse(MODELS);
      return jsonResponse({ candidates: [{ content: { role: 'model', parts: [{ text: '' }] }, finishReason: 'IMAGE_SAFETY' }] });
    },
  });
  const { d } = env;
  await send(env, 'شيء مرفوض');
  const err = $(d, '#messages .msg-model .error-box');
  assert.equal(err.hidden, false);
  assert.match(err.textContent, /سلامة المحتوى/);
});

test('نافذة الوكيل: تعرض OpenCode مع الأوامر والمفتاح الحالي', async () => {
  const env = await boot();
  const { d } = env;
  $(d, '#agent-btn').click();
  assert.equal($(d, '#agent-modal').classList.contains('open'), true);
  assert.match($(d, '#agent-title').textContent, /OpenCode/);
  const cmds = d.querySelector('.agent-commands').textContent;
  assert.match(cmds, /npm install -g @opencode\/cli/);
  assert.match(cmds, /export GEMINI_API_KEY="AIzaTESTKEY_1234567890abcdef"/, 'المفتاح الحالي مضمّن في الأمر');
  assert.match(cmds, /opencode/);
  assert.ok(d.querySelector('#agent-modal a[href="https://github.com/sst/opencode"]'));
  $(d, '#agent-close').click();
  assert.equal($(d, '#agent-modal').classList.contains('open'), false);
});
