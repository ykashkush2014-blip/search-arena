// اختبارات تكامل واجهة المستخدم: تحميل index.html الحقيقي + مكتبات البائع الحقيقية داخل jsdom
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { APP_ROOT, WEB_ROOT, sseResponse, jsonResponse, makeModelResponse } from './helpers.mjs';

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

function modelListPayload() {
  return {
    models: [
      { name: 'models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] },
    ],
  };
}

async function boot({ fetchImpl, storage = {}, withKey = true } = {}) {
  const dom = new JSDOM(INDEX_HTML, {
    url: 'http://localhost/',
    pretendToBeVisual: true,
    runScripts: 'outside-only',
  });
  const w = dom.window;
  w.AbortController = globalThis.AbortController;
  w.TextDecoder = globalThis.TextDecoder;
  w.TextEncoder = globalThis.TextEncoder;
  w.ReadableStream = globalThis.ReadableStream;
  w.scrollTo = () => {};
  w.Element.prototype.scrollIntoView = () => {};
  if (storage['gemini_studio_api_key'] === undefined && withKey) storage['gemini_studio_api_key'] = KEY;
  for (const [k, v] of Object.entries(storage)) w.localStorage.setItem(k, v);

  const defaultFetch = async (url, init = {}, method) => {
    const u = String(url);
    if (init.method === 'GET' && u.includes('/v1beta/models')) return jsonResponse(modelListPayload());
    if (u.includes(':streamGenerateContent')) {
      return sseResponse([
        { candidates: [{ content: { role: 'model', parts: [{ text: 'مرحبًا ' }] } }] },
        { candidates: [{ content: { role: 'model', parts: [{ text: 'بك في **الاستوديو**!' }] } }] },
        {
          candidates: [{ content: { role: 'model', parts: [{ text: '' }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 9, totalTokenCount: 14 },
        },
      ]);
    }
    if (u.includes(':generateContent')) {
      return jsonResponse(makeModelResponse({ parts: [{ text: 'رد غير متدفق' }], usage: { promptTokenCount: 2, candidatesTokenCount: 3, totalTokenCount: 5 } }));
    }
    throw new Error('Unexpected fetch: ' + u);
  };

  const requests = [];
  w.fetch = async (url, init) => {
    requests.push({ url: String(url), init: init || {} });
    return (fetchImpl || defaultFetch)(url, init || {});
  };

  for (const f of SCRIPT_ORDER) {
    w.eval(readFileSync(path.join(WEB_ROOT, f), 'utf8'));
  }
  // ننتظر انتهاء init غير المتزامنة (جلب النماذج)
  await flush(w, 30);
  return { dom, w, d: w.document, requests, fetch: w.fetch };
}

async function flush(w, ticks = 10) {
  for (let i = 0; i < ticks; i++) {
    await new Promise((r) => setTimeout(r, 5));
  }
}

function $(d, sel) {
  return d.querySelector(sel);
}

async function sendMessage(env, text) {
  const { w, d } = env;
  const input = $(d, '#input');
  input.value = text;
  input.dispatchEvent(new w.Event('input', { bubbles: true }));
  $(d, '#composer-form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  await flush(w, 30);
}

// ---------------------------------------------------------------------------

test('التهيئة: العناصر الأساسية موجودة، شريط النماذج يتعرض، والمفتاح يُكتشف تلقائيًا', async () => {
  const env = await boot();
  const { d, w, requests } = env;
  assert.ok($(d, '#input'), 'حقل الإدخال');
  assert.ok($(d, '#messages'), 'حاوية الرسائل');
  assert.ok($(d, '#send-btn'), 'زر الإرسال');
  assert.ok(!$(d, '#empty-state').hidden, 'شاشة الترحيب ظاهرة في البداية');
  assert.equal($(d, '#key-label').textContent, 'المفتاح مُفعّل');
  assert.ok(requests.some((r) => r.url.includes('/v1beta/models')), 'تم جلب النماذج عند البدء بمفتاح محفوظ');
  assert.ok(!$(d, '#key-modal').classList.contains('open'), 'نافذة المفتاح لا تُفتح عندما يوجد مفتاح');
  assert.equal($(d, '#model-label').textContent, 'gemini-3.8-flash', 'النموذج الوحيد هو Gemini 3.8 Flash');
  assert.equal($(d, '#suggestions').children.length, 4, 'بطاقات الاقتراحات');
});

test('إرسال رسالة: رد متدفق يظهر مع Markdown، ثم حفظ في التخزين المحلي', async () => {
  const env = await boot();
  const { d, w, requests } = env;

  await sendMessage(env, 'مرحبًا يا مساعد');

  const msgs = d.querySelectorAll('#messages .msg');
  assert.equal(msgs.length, 2, 'رسالة المستخدم + رد النموذج');
  assert.match(msgs[0].textContent, /مرحبًا يا مساعد/);
  const modelBody = msgs[1].querySelector('.msg-body');
  assert.equal(modelBody.innerHTML.includes('بك في <strong>الاستوديو</strong>!'), true, 'Markdown معروض بأمان');
  assert.match(msgs[1].querySelector('.msg-usage').textContent, /14/, 'إحصاءات الرموز تظهر');

  const genReq = requests.find((r) => r.url.includes(':streamGenerateContent'));
  assert.ok(genReq, 'استُخدم بث SSE');
  assert.equal(genReq.init.headers['x-goog-api-key'], KEY);
  assert.ok(!genReq.url.includes(KEY), 'المفتاح ليس في الرابط');
  const body = JSON.parse(genReq.init.body);
  assert.deepEqual(body.contents, [{ role: 'user', parts: [{ text: 'مرحبًا يا مساعد' }] }]);
  assert.equal(body.generationConfig.thinkingConfig.includeThoughts, true, 'طلب ملخص أفكار للنماذج 2.5');

  // حالة الواجهة بعد الرد
  assert.equal($(d, '#input').value, '');
  assert.equal($(d, '#empty-state').hidden, true);
  assert.equal($(d, '#send-btn').hidden, false);
  assert.equal($(d, '#stop-btn').hidden, true);

  // الحفظ المحلي
  const saved = JSON.parse(w.localStorage.getItem('gemini_studio_chats'));
  assert.equal(saved.length, 1);
  assert.equal(saved[0].title, 'مرحبًا يا مساعد');
  assert.equal(saved[0].messages.length, 2);
  assert.equal(saved[0].messages[1].status, 'ok');
  assert.equal(saved[0].messages[1].text, 'مرحبًا بك في **الاستوديو**!');
  // قائمة المحادثات الجانبية
  assert.equal(d.querySelectorAll('#chat-list .chat-item').length, 1);
});

test('محادثة متعددة الأدوار: يُرسل السياق السابق كاملًا', async () => {
  const env = await boot();
  const { d, requests } = env;
  await sendMessage(env, 'السؤال الأول');
  await sendMessage(env, 'السؤال الثاني');
  const streams = requests.filter((r) => r.url.includes(':streamGenerateContent'));
  assert.equal(streams.length, 2);
  const secondBody = JSON.parse(streams[1].init.body);
  assert.deepEqual(
    secondBody.contents.map((c) => c.role),
    ['user', 'model', 'user']
  );
  assert.equal(secondBody.contents[0].parts[0].text, 'السؤال الأول');
  assert.equal(secondBody.contents[1].parts[0].text, 'مرحبًا بك في **الاستوديو**!');
  assert.equal(secondBody.contents[2].parts[0].text, 'السؤال الثاني');
});

test('وضع عدم البث: يستخدم generateContent ويعرض الرد', async () => {
  const env = await boot({
    storage: { gemini_studio_settings: JSON.stringify({ stream: false, showThoughts: false }) },
  });
  const { d, requests } = env;
  await sendMessage(env, 'اختبار');
  assert.ok(requests.some((r) => r.url.includes(':generateContent') && !r.url.includes('stream')));
  const body = JSON.parse(requests.find((r) => r.url.includes(':generateContent')).init.body);
  assert.equal(body.generationConfig.thinkingConfig, undefined, 'بدون أفكار لا نرسل thinkingConfig في auto');
  assert.match(d.querySelector('#messages .msg-model .msg-body').textContent, /رد غير متدفق/);
});

test('التفكير والأفكار: تُعرض أفكار النموذج في قسم قابل للطي', async () => {
  const env = await boot({
    fetchImpl: async (url, init) => {
      if (init.method === 'GET') return jsonResponse(modelListPayload());
      return sseResponse([
        { candidates: [{ content: { role: 'model', parts: [{ text: 'أفكر في السؤال…', thought: true }] } }] },
        { candidates: [{ content: { role: 'model', parts: [{ text: 'الإجابة النهائية' }] } }] },
        { candidates: [{ content: { role: 'model', parts: [{ text: '' }] }, finishReason: 'STOP' }] },
      ]);
    },
  });
  const { d } = env;
  await sendMessage(env, 'سؤال صعب');
  const model = d.querySelector('#messages .msg-model');
  const thought = model.querySelector('details.thought');
  assert.equal(thought.hidden, false);
  assert.match(thought.querySelector('.thought-body').textContent, /أفكر في السؤال/);
  assert.match(model.querySelector('.msg-body').textContent, /الإجابة النهائية/);
  assert.ok(!model.querySelector('.msg-body').textContent.includes('أفكر في السؤال'), 'الأفكار لا تختلط بالرد');
});

test('التفكير والأفكار: تُطوى الأفكار تلقائيًا عند بدء وصول الرد الفعلي', async () => {
  let phase = 0;
  const env = await boot({
    fetchImpl: async (url, init) => {
      if (init.method === 'GET') return jsonResponse(modelListPayload());
      phase += 1;
      const encoder = new TextEncoder();
      const body = new ReadableStream({
        async start(controller) {
          const send = (o) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(o)}\n\n`));
          send({ candidates: [{ content: { role: 'model', parts: [{ text: 'أفكر أولًا…', thought: true }] } }] });
          await new Promise((r) => setTimeout(r, 30));
          send({ candidates: [{ content: { role: 'model', parts: [{ text: 'ثم أكتب الرد.' }] } }] });
          await new Promise((r) => setTimeout(r, 30));
          send({ candidates: [{ content: { role: 'model', parts: [{ text: '' }] }, finishReason: 'STOP' }] });
          controller.close();
        },
      });
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    },
  });
  const { d } = env;
  await sendMessage(env, 'سؤال يحتاج تفكيرًا');
  const model = d.querySelector('#messages .msg-model');
  const details = model.querySelector('details.thought');
  assert.equal(details.hidden, false);
  assert.match(details.querySelector('.thought-body').textContent, /أفكر أولًا/);
  assert.equal(details.open, false, 'تُطوى الأفكار بعد اكتمال الرد');
  assert.match(model.querySelector('.msg-body').textContent, /ثم أكتب الرد/);
});

test('البحث في Google: تفعيل المفتاح يرسل أداة google_search ويعرض المصادر', async () => {
  const env = await boot({
    fetchImpl: async (url, init) => {
      if (init.method === 'GET') return jsonResponse(modelListPayload());
      return sseResponse([
        {
          candidates: [
            {
              content: { role: 'model', parts: [{ text: 'الجواب مع مصادر.' }] },
              finishReason: 'STOP',
              groundingMetadata: {
                webSearchQueries: ['أفضل مطاعم نتانيا'],
                groundingChunks: [{ web: { uri: 'https://example.com/food', title: 'example.com' } }],
              },
            },
          ],
        },
      ]);
    },
  });
  const { d, requests } = env;
  $(d, '#search-toggle').click();
  assert.equal($(d, '#search-toggle').getAttribute('aria-pressed'), 'true');
  assert.match($(d, '#chat-sub').textContent, /بحث Google/);
  await sendMessage(env, 'أفضل مطاعم نتانيا؟');
  const body = JSON.parse(requests.find((r) => r.url.includes('streamGenerateContent')).init.body);
  assert.deepEqual(body.tools, [{ google_search: {} }]);
  const sources = d.querySelector('#messages .msg-model details.sources');
  assert.equal(sources.hidden, false);
  assert.match(sources.textContent, /أفضل مطاعم نتانيا/);
  assert.match(sources.textContent, /example\.com/);
  const link = sources.querySelector('.source-list a');
  assert.equal(link.getAttribute('href'), 'https://example.com/food');
  assert.equal(link.getAttribute('rel'), 'noopener noreferrer');
});

test('خطأ المفتاح: 400 اختصار مفتاح → رسالة عربية + زر تغيير المفتاح', async () => {
  const env = await boot({
    fetchImpl: async (url, init) => {
      if (init.method === 'GET') return jsonResponse(modelListPayload());
      return jsonResponse(
        { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } },
        { status: 400 }
      );
    },
  });
  const { d } = env;
  await sendMessage(env, 'مرحبا');
  const errorBox = d.querySelector('#messages .msg-model .error-box');
  assert.equal(errorBox.hidden, false);
  assert.match(errorBox.textContent, /مفتاح Gemini API غير صالح/);
  assert.ok(errorBox.querySelector('[data-action="retry"]'), 'زر إعادة المحاولة');
  assert.ok(errorBox.querySelector('[data-action="open-key"]'), 'زر تغيير المفتاح');
  assert.equal(d.querySelector('#messages .msg-model').classList.contains('has-error'), true);
  // لا يوجد زر إعادة توليد أسفل رسالة فاشلة
  assert.equal(d.querySelector('.msg-model [data-action="regenerate"]'), null);
});

test('إعادة المحاولة بعد الخطأ تعمل وتستبدل الرسالة الفاشلة', async () => {
  let fail = true;
  const env = await boot({
    fetchImpl: async (url, init) => {
      if (init.method === 'GET') return jsonResponse(modelListPayload());
      if (fail) {
        fail = false;
        // خطأ غير قابل لإعادة المحاولة التلقائية (403 صلاحيات) ليظهر فورًا في الواجهة
        return jsonResponse({ error: { code: 403, message: 'Permission denied', status: 'PERMISSION_DENIED' } }, { status: 403 });
      }
      return sseResponse([
        { candidates: [{ content: { role: 'model', parts: [{ text: 'نجح في المحاولة الثانية' }] }, finishReason: 'STOP' }] },
      ]);
    },
  });
  const { d, w } = env;
  await sendMessage(env, 'سؤال');
  assert.ok(d.querySelector('.msg-model .error-box:not([hidden])'), 'ظهر خطأ أولًا');
  d.querySelector('.error-box [data-action="retry"]').click();
  await flush(w, 40);
  const model = d.querySelector('#messages .msg-model');
  assert.match(model.querySelector('.msg-body').textContent, /نجح في المحاولة الثانية/);
  assert.equal(model.querySelector('.error-box').hidden, true);
  assert.equal(d.querySelectorAll('#messages .msg').length, 2, 'لا تتكرر الرسالة');
});

test('النموذج مثبّت: قائمة النماذج في الإعدادات تعرض Gemini 3.8 Flash فقط ولا تسمح بالتغيير', async () => {
  const env = await boot();
  const { d, w, requests } = env;
  $(d, '#model-btn').click();
  assert.equal($(d, '#settings-modal').classList.contains('open'), true);
  const select = $(d, '#set-model');
  assert.equal(select.options.length, 1, 'نموذج واحد فقط');
  assert.equal(select.value, 'gemini-3.8-flash');
  assert.equal(select.disabled, true, 'القائمة للعرض فقط');
  // لا توجد خيارات نموذج مخصص
  assert.equal($(d, '#set-use-custom'), null);
  assert.equal($(d, '#set-custom-model'), null);
  $(d, '#settings-save').click();
  assert.equal($(d, '#settings-modal').classList.contains('open'), false);
  assert.equal($(d, '#model-label').textContent, 'gemini-3.8-flash');
  await sendMessage(env, 'بأي نموذج؟');
  const req = requests.find((r) => r.url.includes('streamGenerateContent'));
  assert.match(req.url, /models\/gemini-3\.8-flash:streamGenerateContent/);
  const saved = JSON.parse(w.localStorage.getItem('gemini_studio_settings'));
  assert.equal(saved.model, 'gemini-3.8-flash');
});

test('نموذج محفوظ قديم في التخزين يُستبدل تلقائيًا بـ Gemini 3.8 Flash', async () => {
  const env = await boot({ storage: { gemini_studio_settings: JSON.stringify({ model: 'gemini-2.5-pro', stream: false, showThoughts: false }) } });
  const { d, requests } = env;
  assert.equal($(d, '#model-label').textContent, 'gemini-3.8-flash');
  await sendMessage(env, 'مرحبا');
  const req = requests.find((r) => r.url.includes(':generateContent'));
  assert.match(req.url, /models\/gemini-3\.8-flash:generateContent/);
});

test('إعدادات مخصصة: درجة الحرارة وحد الرموز والتعليمات ومستوى التفكير تُرسل للـ API', async () => {
  const env = await boot();
  const { d, requests } = env;
  $(d, '#model-btn').click();
  $(d, '#set-system').value = 'أجب باختصار';
  $(d, '#set-temp').value = '0.2';
  $(d, '#set-temp').dispatchEvent(new env.w.Event('input', { bubbles: true }));
  assert.equal($(d, '#set-temp-val').textContent, '0.2');
  $(d, '#set-tokens').value = '4096';
  $(d, '#set-thinking').value = 'high';
  $(d, '#settings-save').click();
  await sendMessage(env, 'مرحبا');
  const body = JSON.parse(requests.find((r) => r.url.includes('streamGenerateContent')).init.body);
  assert.equal(body.systemInstruction.parts[0].text, 'أجب باختصار');
  assert.equal(body.generationConfig.temperature, 0.2);
  assert.equal(body.generationConfig.maxOutputTokens, 4096);
  assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, 'HIGH');
});

test('مستوى التفكير: يُرسل كـ thinkingLevel لنموذج Gemini 3.8', async () => {
  const env = await boot({
    storage: {
      gemini_studio_settings: JSON.stringify({
        thinkingMode: 'medium',
        showThoughts: true,
        stream: false,
        maxOutputTokens: 16384,
      }),
    },
    fetchImpl: async (url, init) => {
      if (init.method === 'GET') return jsonResponse(modelListPayload());
      return jsonResponse(makeModelResponse({ parts: [{ text: 'رد' }] }));
    },
  });
  const { requests } = env;
  await sendMessage(env, 'مرحبا');
  const genReq = requests.find((r) => r.url.includes(':generateContent'));
  assert.ok(genReq, 'أُرسل طلب generateContent');
  assert.match(genReq.url, /models\/gemini-3\.8-flash:generateContent/);
  const body = JSON.parse(genReq.init.body);
  assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, 'MEDIUM');
  assert.equal(body.generationConfig.thinkingConfig.includeThoughts, true);
});

test('وضع البرمجة يستخدم تفكيرًا مرتفعًا (HIGH) تلقائيًا ما لم يختر المستخدم مستوى آخر', async () => {
  const env = await boot({
    storage: { gemini_studio_settings: JSON.stringify({ mode: 'code', stream: false, showThoughts: false }) },
    fetchImpl: async (url, init) => {
      if (init.method === 'GET') return jsonResponse(modelListPayload());
      return jsonResponse(makeModelResponse({ parts: [{ text: '```js\nconsole.log(1)\n```' }] }));
    },
  });
  const { requests } = env;
  await sendMessage(env, 'اكتب دالة');
  const body = JSON.parse(requests.find((r) => r.url.includes(':generateContent')).init.body);
  assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, 'HIGH');
  assert.deepEqual(body.tools, [{ code_execution: {} }]);
});

test('إدارة المحادثات: إنشاء، تبديل، حذف مع تأكيد', async () => {
  const env = await boot();
  const { d, w } = env;
  await sendMessage(env, 'محادثة أولى');
  $(d, '#new-chat').click();
  await flush(w, 5);
  assert.equal($(d, '#empty-state').hidden, false, 'شاشة الترحيب لمحادثة جديدة');
  assert.equal(d.querySelectorAll('#chat-list .chat-item').length, 2);

  // تبديل إلى المحادثة القديمة
  const items = d.querySelectorAll('#chat-list .chat-item');
  const firstTexts = Array.from(items).map((i) => i.querySelector('.chat-item-title').textContent);
  const oldIdx = firstTexts.indexOf('محادثة أولى');
  assert.ok(oldIdx >= 0);
  items[oldIdx].click();
  await flush(w, 5);
  assert.equal(d.querySelectorAll('#messages .msg').length, 2);

  // حذف يتطلب تأكيدًا
  d.querySelectorAll('#chat-list .chat-item')[oldIdx].querySelector('.chat-item-del').click();
  await flush(w, 5);
  assert.equal($(d, '#confirm-modal').classList.contains('open'), true, 'نافذة التأكيد');
  $(d, '#confirm-ok').click();
  await flush(w, 5);
  assert.equal(d.querySelectorAll('#chat-list .chat-item').length, 1);
});

test('إيقاف التوليد أثناء البث يحفظ الجزء المولَّد بحالة متوقف', async () => {
  let release;
  const env = await boot({
    fetchImpl: async (url, init) => {
      if (init.method === 'GET') return jsonResponse(modelListPayload());
      // بث بطيء: نرسل جزءًا ثم ننتظر الإلغاء
      const encoder = new TextEncoder();
      const body = new ReadableStream({
        async start(controller) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'جزء أول' }] } }] })}\n\n`));
          init.signal.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            controller.error(err);
          });
          await new Promise((r) => {
            release = r;
          });
        },
      });
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    },
  });
  const { d, w } = env;
  const input = $(d, '#input');
  input.value = 'اكتب قصة طويلة';
  input.dispatchEvent(new w.Event('input', { bubbles: true }));
  $(d, '#composer-form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  await flush(w, 10);
  assert.equal($(d, '#stop-btn').hidden, false, 'زر الإيقاف ظاهر أثناء البث');
  assert.equal($(d, '#send-btn').hidden, true, 'زر الإرسال مخفي أثناء البث');
  $(d, '#stop-btn').click();
  await flush(w, 30);
  if (release) release();
  const model = d.querySelector('#messages .msg-model');
  assert.match(model.querySelector('.msg-body').textContent, /جزء أول/);
  assert.ok(model.querySelector('.status-badge.stopped'), 'شارة «متوقف»');
  assert.equal($(d, '#send-btn').hidden, false);
  const saved = JSON.parse(w.localStorage.getItem('gemini_studio_chats'));
  assert.equal(saved[0].messages[1].status, 'stopped');
});

test('نافذة المفتاح: مفتاح غير صالح يعرض خطأً واضحًا ولا يُحفظ', async () => {
  const env = await boot({
    withKey: false,
    fetchImpl: async (url, init) => {
      if (init.method === 'GET') {
        const k = init.headers['x-goog-api-key'];
        if (k === 'AIzaGOODKEY_1234567890abcdef') return jsonResponse(modelListPayload());
        return jsonResponse({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }, { status: 400 });
      }
      return jsonResponse(makeModelResponse({}));
    },
  });
  const { d, w } = env;
  // عند عدم وجود مفتاح تُفتح نافذة المفتاح تلقائيًا بعد مهلة قصيرة
  await new Promise((r) => setTimeout(r, 600));
  assert.equal($(d, '#key-modal').classList.contains('open'), true, 'نافذة المفتاح تُفتح تلقائيًا');

  $(d, '#key-input').value = 'AIzaBADKEY_1234567890abcdef';
  $(d, '#key-save').click();
  await flush(w, 20);
  assert.match($(d, '#key-message').textContent, /غير صالح/);
  assert.equal($(d, '#key-message').className.includes('error'), true);
  assert.equal(w.localStorage.getItem('gemini_studio_api_key'), null, 'المفتاح الخاطئ لا يُحفظ');

  // الآن مفتاح صالح
  $(d, '#key-input').value = 'AIzaGOODKEY_1234567890abcdef';
  $(d, '#key-save').click();
  await flush(w, 20);
  assert.match($(d, '#key-message').textContent, /صالح/);
  assert.equal(w.localStorage.getItem('gemini_studio_api_key'), 'AIzaGOODKEY_1234567890abcdef');
  assert.equal($(d, '#key-label').textContent, 'المفتاح مُفعّل');
  await new Promise((r) => setTimeout(r, 800));
  assert.equal($(d, '#key-modal').classList.contains('open'), false, 'تُغلق النافذة بعد النجاح');
});

test('تحقق أساسي من صيغة المفتاح قبل الاتصال', async () => {
  const env = await boot({ withKey: false });
  const { d, w, requests } = env;
  $(d, '#key-btn').click();
  const before = requests.length;
  $(d, '#key-input').value = 'short';
  $(d, '#key-save').click();
  await flush(w, 5);
  assert.match($(d, '#key-message').textContent, /قصير/);
  assert.equal(requests.length, before, 'لا يُرسل طلب للخادم لمفتاح قصير');
});

test('الوضع الداكن: زر المظهر يبدّل data-theme ويحفظ الاختيار', async () => {
  const env = await boot();
  const { d, w } = env;
  const before = d.documentElement.getAttribute('data-theme');
  $(d, '#theme-btn').click();
  const after = d.documentElement.getAttribute('data-theme');
  assert.notEqual(after, before);
  assert.equal(w.localStorage.getItem('gemini_studio_theme'), after);
});

test('الاقتراحات: النقر على بطاقة يرسل نصها', async () => {
  const env = await boot();
  const { d, w } = env;
  d.querySelector('#suggestions .suggestion').click();
  await flush(w, 30);
  assert.equal(d.querySelectorAll('#messages .msg').length, 2);
  assert.ok(d.querySelector('#messages .msg-user').textContent.length > 10);
});

test('النسخ: زر نسخ الرد ينسخ النص الخام', async () => {
  const env = await boot();
  const { d, w } = env;
  let copied = null;
  Object.defineProperty(w.navigator, 'clipboard', {
    value: { writeText: async (t) => { copied = t; } },
    configurable: true,
  });
  await sendMessage(env, 'انسخني');
  d.querySelector('.msg-model [data-action="copy-msg"]').click();
  await flush(w, 5);
  assert.equal(copied, 'مرحبًا بك في **الاستوديو**!');
});

test('كتل الكود: تلوين نحوي حقيقي + زر نسخ يعيد الكود الخام', async () => {
  const env = await boot({
    fetchImpl: async (url, init) => {
      if (init.method === 'GET') return jsonResponse(modelListPayload());
      return sseResponse([
        {
          candidates: [
            {
              content: { role: 'model', parts: [{ text: 'هذا كود:\n\n```python\ndef hello():\n    return "مرحبا"\n```\n\nوهذا [رابط](https://example.org).' }] },
              finishReason: 'STOP',
            },
          ],
        },
      ]);
    },
  });
  const { d, w } = env;
  let copied = null;
  Object.defineProperty(w.navigator, 'clipboard', {
    value: { writeText: async (t) => { copied = t; } },
    configurable: true,
  });
  await sendMessage(env, 'أعطني كودًا');
  const model = d.querySelector('#messages .msg-model');
  assert.ok(model.querySelector('.codeblock pre code .hljs-keyword'), 'تلوين الكلمات المفتاحية موجود');
  const copyBtn = model.querySelector('.copybtn');
  assert.ok(copyBtn);
  copyBtn.click();
  await flush(w, 5);
  assert.equal(copied, 'def hello():\n    return "مرحبا"');
  const link = model.querySelector('.msg-body a');
  assert.equal(link.getAttribute('href'), 'https://example.org');
  assert.equal(link.getAttribute('target'), '_blank');
});

test('الاسترجاع بعد إعادة التحميل: المحادثات والإعدادات تبقى والرسالة العالقة تُصلَح', async () => {
  const staleChats = [
    {
      id: 'c1',
      title: 'محادثة محفوظة',
      createdAt: Date.now() - 5000,
      updatedAt: Date.now() - 1000,
      messages: [
        { id: 'm1', role: 'user', text: 'سؤال قديم', createdAt: Date.now() - 5000 },
        { id: 'm2', role: 'model', text: 'رد مكتمل', model: 'gemini-2.5-flash', status: 'ok', createdAt: Date.now() - 4000 },
        { id: 'm3', role: 'user', text: 'سؤال ثانٍ', createdAt: Date.now() - 3000 },
        { id: 'm4', role: 'model', text: 'جزء', model: 'gemini-2.5-flash', status: 'streaming', createdAt: Date.now() - 2000 },
      ],
    },
  ];
  const env = await boot({
    storage: {
      gemini_studio_chats: JSON.stringify(staleChats),
      gemini_studio_active_chat: 'c1',
    },
  });
  const { d } = env;
  assert.equal(d.querySelectorAll('#messages .msg').length, 4);
  assert.ok(d.querySelector('.msg-model .status-badge.stopped'), 'الرسالة العالقة صارت «متوقف»');
  assert.equal($(d, '#chat-title').textContent, 'محادثة محفوظة');
});

test('استجابة JSON بدل SSE (متصفح بلا دعم تدفق): تُعرض النتيجة كاملة', async () => {
  const env = await boot({
    fetchImpl: async (url, init) => {
      if (init.method === 'GET') return jsonResponse(modelListPayload());
      // الخادم أعاد JSON عاديًا رغم طلب alt=sse
      return jsonResponse(makeModelResponse({ parts: [{ text: 'رد من استجابة JSON' }] }));
    },
  });
  const { d } = env;
  await sendMessage(env, 'مرحبا');
  assert.match(d.querySelector('#messages .msg-model .msg-body').textContent, /رد من استجابة JSON/);
});

test('واجهة آمنة: HTML خام قادم من النموذج لا يُنفَّذ', async () => {
  const env = await boot({
    fetchImpl: async (url, init) => {
      if (init.method === 'GET') return jsonResponse(modelListPayload());
      return sseResponse([
        {
          candidates: [
            {
              content: { role: 'model', parts: [{ text: 'نص <img src=x onerror="window.__pwned=1"> <script>window.__pwned=2</script> **آمن**' }] },
              finishReason: 'STOP',
            },
          ],
        },
      ]);
    },
  });
  const { d, w } = env;
  await sendMessage(env, 'هجوم');
  const body = d.querySelector('#messages .msg-model .msg-body');
  assert.equal(body.querySelector('script'), null);
  const img = body.querySelector('img');
  assert.ok(!img || !img.getAttribute('onerror'), 'لا توجد معالجات أحداث على الصور');
  assert.equal(w.__pwned, undefined);
  assert.match(body.innerHTML, /<strong>آمن<\/strong>/);
});
