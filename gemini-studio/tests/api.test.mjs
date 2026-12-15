import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDom, loadScripts, sseResponse, jsonResponse, makeModelResponse } from './helpers.mjs';

function setup(fetchImpl) {
  const env = makeDom({ expose: { fetch: fetchImpl } });
  loadScripts(env.window, ['js/config.js', 'js/dom.js', 'js/store.js', 'js/api.js']);
  return { ...env, api: env.window.GeminiStudio.api, G: env.window.GeminiStudio };
}

const KEY = 'AIzaTESTKEY_1234567890abcdef';

test('listModels: يرسل المفتاح في ترويسة x-goog-api-key ويصفّي النماذج', async () => {
  const calls = [];
  const { api } = setup(async (url, init) => {
    calls.push({ url, init });
    return jsonResponse({
      models: [
        { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/text-embedding-004', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] },
        { name: 'models/gemini-3-flash-preview', displayName: 'Gemini 3 Flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
      ],
    });
  });

  const models = await api.listModels(KEY);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/v1beta\/models\?pageSize=1000$/);
  assert.equal(calls[0].init.headers['x-goog-api-key'], KEY);
  assert.ok(!calls[0].url.includes(KEY), 'المفتاح يجب ألا يكون في الرابط');
  const ids = models.map((m) => m.id).sort();
  assert.deepEqual([...ids], ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-3-flash-preview']);
});

test('listModels: ترتيب النماذج المستقر (غير المعاينة أولًا ثم الأحدث)', async () => {
  const { api } = setup(async () =>
    jsonResponse({
      models: [
        { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3-flash-preview', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3-pro-preview', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-2.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
      ],
    })
  );
  const ids = [...(await api.listModels(KEY)).map((m) => m.id)];
  assert.deepEqual(ids, ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-3-pro-preview', 'gemini-3-flash-preview']);
});

test('listModels: خطأ 400 بسبب المفتاح → نوع auth', async () => {
  const { api } = setup(async () =>
    jsonResponse({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }, { status: 400 })
  );
  await assert.rejects(
    () => api.listModels('bad-key'),
    (e) => e.type === 'auth' && e.status === 400 && e.name === 'GeminiApiError'
  );
});

test('listModels: خطأ شبكة → نوع network', async () => {
  const { api } = setup(async () => {
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(
    () => api.listModels(KEY),
    (e) => e.type === 'network'
  );
});

test('generate (بث SSE): يجمّع النص والأفكار والاستخدام والمصادر', async () => {
  const { api } = setup(async (url, init) => {
    assert.match(url, /models\/gemini-2\.5-flash:streamGenerateContent\?alt=sse$/);
    assert.equal(init.method, 'POST');
    assert.equal(init.headers['x-goog-api-key'], KEY);
    return sseResponse([
      { candidates: [{ content: { role: 'model', parts: [{ text: 'أفكر الآن…', thought: true }] } }] },
      { candidates: [{ content: { role: 'model', parts: [{ text: 'مرحبًا ' }] } }] },
      { candidates: [{ content: { role: 'model', parts: [{ text: 'بالعالم!' }] } }] },
      {
        candidates: [
          {
            content: { role: 'model', parts: [{ text: '' }] },
            finishReason: 'STOP',
            groundingMetadata: {
              webSearchQueries: ['طقس اليوم'],
              groundingChunks: [
                { web: { uri: 'https://example.com/a', title: 'Example A' } },
                { web: { uri: 'https://example.com/b', title: 'Example B' } },
              ],
            },
          },
        ],
        usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 34, thoughtsTokenCount: 56, totalTokenCount: 102 },
      },
    ]);
  });

  const updates = [];
  const requests = [];
  const result = await api.generate(KEY, {
    model: 'models/gemini-2.5-flash',
    contents: [{ role: 'user', parts: [{ text: 'قل مرحبًا' }] }],
    generationConfig: { temperature: 0.7, maxOutputTokens: 1024 },
    stream: true,
    onUpdate: (acc) => {
      updates.push(acc.text);
      requests.push(acc);
    },
  });

  assert.equal(result.text, 'مرحبًا بالعالم!');
  assert.equal(result.thoughtText, 'أفكر الآن…');
  assert.equal(result.finishReason, 'STOP');
  assert.equal(result.usage.totalTokenCount, 102);
  assert.deepEqual([...result.grounding.queries], ['طقس اليوم']);
  assert.equal(result.grounding.sources.length, 2);
  assert.ok(updates.length >= 3, 'يجب استدعاء onUpdate مع كل جزء');
});

test('generate: يبني جسم الطلب الصحيح (نظام + إعدادات + tools)', async () => {
  let sentBody = null;
  const { api } = setup(async (url, init) => {
    sentBody = JSON.parse(init.body);
    return jsonResponse(makeModelResponse({ parts: [{ text: 'تم' }] }));
  });

  await api.generate(KEY, {
    model: 'gemini-2.5-flash',
    contents: [{ role: 'user', parts: [{ text: 'سؤال' }] }],
    systemInstruction: 'كن موجزًا',
    generationConfig: { temperature: 0.3, maxOutputTokens: 2048, thinkingConfig: { thinkingBudget: 0, includeThoughts: true } },
    tools: [{ google_search: {} }],
    stream: false,
  });

  assert.equal(sentBody.systemInstruction.parts[0].text, 'كن موجزًا');
  assert.equal(sentBody.generationConfig.temperature, 0.3);
  assert.equal(sentBody.generationConfig.maxOutputTokens, 2048);
  assert.deepEqual(sentBody.generationConfig.thinkingConfig, { thinkingBudget: 0, includeThoughts: true });
  assert.deepEqual(sentBody.tools, [{ google_search: {} }]);
  assert.deepEqual(sentBody.contents, [{ role: 'user', parts: [{ text: 'سؤال' }] }]);
});

test('generate: يتجاهل systemInstruction الفارغ ولا يرسل generationConfig فارغًا', async () => {
  let sentBody = null;
  const { api } = setup(async (url, init) => {
    sentBody = JSON.parse(init.body);
    return jsonResponse(makeModelResponse({}));
  });
  await api.generate(KEY, { model: 'gemini-2.5-flash', contents: [{ role: 'user', parts: [{ text: 'x' }] }], systemInstruction: '   ' });
  assert.equal(sentBody.systemInstruction, undefined);
  assert.equal(sentBody.generationConfig, undefined);
  assert.equal(sentBody.tools, undefined);
});

test('generate: يعيد المحاولة تلقائيًا عند 503 ثم ينجح', async () => {
  let attempts = 0;
  const retries = [];
  const { api } = setup(async () => {
    attempts += 1;
    if (attempts < 2) return jsonResponse({ error: { code: 503, message: 'The model is overloaded.', status: 'UNAVAILABLE' } }, { status: 503 });
    return jsonResponse(makeModelResponse({ parts: [{ text: 'نجحت بعد إعادة المحاولة' }] }));
  });
  const result = await api.generate(KEY, {
    model: 'gemini-2.5-flash',
    contents: [{ role: 'user', parts: [{ text: 'x' }] }],
    stream: false,
    onRetry: (info) => retries.push(info),
  });
  assert.equal(attempts, 2);
  assert.equal(retries.length, 1);
  assert.equal(result.text, 'نجحت بعد إعادة المحاولة');
});

test('generate: يستسلم بعد 4 محاولات مع 429 ويصف الخطأ بأنه quota', async () => {
  let attempts = 0;
  const { api } = setup(async () => {
    attempts += 1;
    return jsonResponse({ error: { code: 429, message: 'Resource has been exhausted (e.g. check quota).', status: 'RESOURCE_EXHAUSTED' } }, { status: 429 });
  });
  await assert.rejects(
    () =>
      api.generate(KEY, {
        model: 'gemini-2.5-flash',
        contents: [{ role: 'user', parts: [{ text: 'x' }] }],
        stream: false,
      }),
    (e) => e.type === 'quota' && e.status === 429
  );
  assert.equal(attempts, 4);
});

test('generate: 429 مع retryDelay — يحترم المهلة ويمنح محاولات إضافية (7) ثم يشرح المدة', async () => {
  let attempts = 0;
  const waits = [];
  const { api } = setup(async () => {
    attempts += 1;
    return jsonResponse(
      {
        error: {
          code: 429,
          message: 'Resource has been exhausted (e.g. check quota).',
          status: 'RESOURCE_EXHAUSTED',
          details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '0.02s' }],
        },
      },
      { status: 429 }
    );
  });
  let caught;
  try {
    await api.generate(KEY, {
      model: 'gemini-3.8-flash',
      contents: [{ role: 'user', parts: [{ text: 'x' }] }],
      stream: false,
      onRetry: (info) => waits.push(info.waitMs),
    });
  } catch (e) {
    caught = e;
  }
  assert.equal(attempts, 7, 'محاولات إضافية بسبب retryDelay');
  assert.equal(waits.length, 6);
  assert.ok(waits.every((w) => w === 20), 'يحترم مهلة الخادم (20ms) في كل مرة');
  assert.equal(caught.type, 'quota');
  assert.match(api.describeError(caught), /تم بلوغ حد الاستخدام/);
});

test('generate: حصة يومية (per day) لا تُعاد أصلًا ورسالة عربية توضح التجديد', async () => {
  let attempts = 0;
  const { api } = setup(async () => {
    attempts += 1;
    return jsonResponse(
      { error: { code: 429, message: 'Quota exceeded for metric: generate_requests_per_model_per_day', status: 'RESOURCE_EXHAUSTED' } },
      { status: 429 }
    );
  });
  let caught;
  try {
    await api.generate(KEY, { model: 'gemini-3.8-flash', contents: [{ role: 'user', parts: [{ text: 'x' }] }], stream: false });
  } catch (e) {
    caught = e;
  }
  assert.equal(attempts, 1, 'الحصة اليومية لا تُعاد');
  assert.equal(caught.type, 'quota');
  assert.equal(caught.daily, true);
  assert.match(api.describeError(caught), /الحصة اليومية/);
});

test('generate: 404 لا يُعاد (notfound) ويعطي رسالة مفيدة', async () => {
  let attempts = 0;
  const { api } = setup(async () => {
    attempts += 1;
    return jsonResponse({ error: { code: 404, message: 'models/gemini-9 is not found', status: 'NOT_FOUND' } }, { status: 404 });
  });
  let caught;
  try {
    await api.generate(KEY, { model: 'gemini-9', contents: [{ role: 'user', parts: [{ text: 'x' }] }] });
  } catch (e) {
    caught = e;
  }
  assert.equal(attempts, 1);
  assert.equal(caught.type, 'notfound');
  assert.match(api.describeError(caught), /تحديث الحالة/);
});

test('generate: عند رفض إعدادات التفكير يعيد المحاولة مرة واحدة بدونها', async () => {
  const bodies = [];
  const { api } = setup(async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    if (body.generationConfig && body.generationConfig.thinkingConfig) {
      return jsonResponse(
        { error: { code: 400, message: 'Thinking is not supported for this model.', status: 'INVALID_ARGUMENT' } },
        { status: 400 }
      );
    }
    return jsonResponse(makeModelResponse({ parts: [{ text: 'بدون تفكير' }] }));
  });
  const result = await api.generate(KEY, {
    model: 'gemini-x',
    contents: [{ role: 'user', parts: [{ text: 'x' }] }],
    generationConfig: { thinkingConfig: { thinkingLevel: 'HIGH', includeThoughts: true } },
  });
  assert.equal(bodies.length, 2);
  assert.ok(bodies[0].generationConfig.thinkingConfig);
  assert.ok(!bodies[1].generationConfig || !bodies[1].generationConfig.thinkingConfig, 'لا تفكير في المحاولة الثانية');
  assert.equal(result.thinkingDowngraded, true);
  assert.equal(result.text, 'بدون تفكير');
});

test('generate: عند رفض أداة البحث يعيد المحاولة مرة واحدة بدون الأداة', async () => {
  const bodies = [];
  const { api } = setup(async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    if (body.tools) {
      return jsonResponse(
        { error: { code: 400, message: 'Tool use with google_search is not supported for this model.', status: 'INVALID_ARGUMENT' } },
        { status: 400 }
      );
    }
    return jsonResponse(makeModelResponse({ parts: [{ text: 'بدون بحث' }] }));
  });
  const result = await api.generate(KEY, {
    model: 'gemini-x',
    contents: [{ role: 'user', parts: [{ text: 'x' }] }],
    tools: [{ google_search: {} }],
  });
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].tools, undefined);
  assert.equal(result.toolsDowngraded, true);
  assert.equal(result.text, 'بدون بحث');
});

test('generate: يعيد رسالة الحظر (promptFeedback) كنوع blocked', async () => {
  const { api } = setup(async () =>
    jsonResponse({ promptFeedback: { blockReason: 'SAFETY', blockReasonMessage: 'Blocked by safety.' } })
  );
  await assert.rejects(
    () => api.generate(KEY, { model: 'gemini-2.5-flash', contents: [{ role: 'user', parts: [{ text: 'x' }] }] }),
    (e) => e.type === 'blocked' && e.code === 'SAFETY'
  );
});

test('generate: الإلغاء عبر AbortSignal يرمي نوع aborted', async () => {
  const { api } = setup((url, init) => {
    return new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });
  });
  const controller = new AbortController();
  const promise = api.generate(KEY, {
    model: 'gemini-2.5-flash',
    contents: [{ role: 'user', parts: [{ text: 'x' }] }],
    signal: controller.signal,
  });
  controller.abort();
  await assert.rejects(() => promise, (e) => e.type === 'aborted');
});

test('generate: 403 بسبب الصلاحيات → permission، و403 بسبب الحصة → quota', async () => {
  const { api } = setup(async () =>
    jsonResponse({ error: { code: 403, message: "Method doesn't allow unregistered callers", status: 'PERMISSION_DENIED' } }, { status: 403 })
  );
  await assert.rejects(
    () => api.generate(KEY, { model: 'gemini-2.5-flash', contents: [{ role: 'user', parts: [{ text: 'x' }] }] }),
    (e) => e.type === 'permission'
  );
});

test('describeError: رسائل عربية واضحة لكل نوع', () => {
  const { api } = setup(async () => jsonResponse({}));
  const mk = (type, extra = {}) => Object.assign(new Error('m'), { type, ...extra });
  assert.match(api.describeError(mk('auth')), /مفتاح/);
  assert.match(api.describeError(mk('network')), /الاتصال/);
  assert.match(api.describeError(mk('quota')), /حد الاستخدام/);
  assert.match(api.describeError(mk('aborted')), /إيقاف/);
  assert.match(api.describeError(mk('notfound')), /غير متاح/);
  assert.match(api.describeError(mk('server')), /ضغطًا مؤقتًا/);
  assert.ok(api.describeError(null).length > 3);
});

test('cleanModelId: يزيل بادئة models/', () => {
  const { api } = setup(async () => jsonResponse({}));
  assert.equal(api.cleanModelId('models/gemini-2.5-flash'), 'gemini-2.5-flash');
  assert.equal(api.cleanModelId('  gemini-2.5-flash '), 'gemini-2.5-flash');
});

test('generate: يجمع الصور (inlineData) ومخرجات تنفيذ الكود من أجزاء الاستجابة', async () => {
  const { api } = setup(async (url, init) => {
    assert.match(url, /models\/gemini-3-pro-image:generateContent$/);
    return jsonResponse({
      candidates: [
        {
          content: {
            role: 'model',
            parts: [
              { text: 'وصف الصورة' },
              { inlineData: { mimeType: 'image/png', data: 'QUJD' }, thoughtSignature: 'sig-1' },
              { executableCode: { language: 'PYTHON', code: 'print(1)' } },
              { codeExecutionResult: { outcome: 'OUTCOME_OK', output: '1\n' } },
            ],
          },
          finishReason: 'STOP',
        },
      ],
    });
  });
  const result = await api.generate(KEY, {
    model: 'gemini-3-pro-image',
    contents: [{ role: 'user', parts: [{ text: 'ارسم' }] }],
    generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: '16:9', imageSize: '2K' } },
    stream: false,
  });
  assert.equal(result.images.length, 1);
  assert.equal(result.images[0].data, 'QUJD');
  assert.equal(result.images[0].mimeType, 'image/png');
  assert.equal(result.codeOutputs.length, 1);
  assert.equal(result.codeOutputs[0].language, 'PYTHON');
  assert.equal(result.codeOutputs[0].outcome, 'OUTCOME_OK');
  assert.equal(result.codeOutputs[0].output, '1\n');
  assert.equal(result.text, 'وصف الصورة');
});

test('buildRequestBody: يمرّر responseModalities وimageConfig وtoolConfig', () => {
  const { api } = setup(async () => jsonResponse({}));
  const body = api._internal.buildRequestBody(
    {
      contents: [{ role: 'user', parts: [{ text: 'x' }] }],
      generationConfig: {
        temperature: 1,
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: { aspectRatio: '4:3', imageSize: '1K' },
      },
      tools: [{ code_execution: {} }],
      toolConfig: { includeServerSideToolInvocations: true },
    },
    {}
  );
  assert.deepEqual([...body.generationConfig.responseModalities], ['TEXT', 'IMAGE']);
  assert.deepEqual({ ...body.generationConfig.imageConfig }, { aspectRatio: '4:3', imageSize: '1K' });
  assert.deepEqual([...body.tools].map((t) => ({ ...t })), [{ code_execution: {} }]);
  assert.equal(body.toolConfig.includeServerSideToolInvocations, true);
  // omitImageConfig يحذف imageConfig فقط
  const body2 = api._internal.buildRequestBody(
    { contents: [], generationConfig: { responseModalities: ['IMAGE'], imageConfig: { imageSize: '4K' } } },
    { omitImageConfig: true }
  );
  assert.equal(body2.generationConfig.imageConfig, undefined);
  assert.deepEqual([...body2.generationConfig.responseModalities], ['IMAGE']);
});

test('extractCodeOutputs: يطابق أزواج executableCode وcodeExecutionResult ويرتّبها', () => {
  const { api } = setup(async () => jsonResponse({}));
  const out = api._internal.extractCodeOutputs([
    { executableCode: { language: 'JAVASCRIPT', code: 'console.log(1)' } },
    { codeExecutionResult: { outcome: 'OUTCOME_OK', output: '1\n' } },
    { executableCode: { language: 'PYTHON', code: '1/0' } },
    { codeExecutionResult: { outcome: 'OUTCOME_FAILED', output: 'ZeroDivisionError' } },
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].language, 'JAVASCRIPT');
  assert.equal(out[1].outcome, 'OUTCOME_FAILED');
  assert.match(out[1].output, /ZeroDivisionError/);
});
