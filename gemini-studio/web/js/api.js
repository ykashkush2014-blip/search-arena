/**
 * طبقة الاتصال بـ Gemini API (REST) — تعمل مباشرة من المتصفح.
 * المفتاح يُرسل في ترويسة x-goog-api-key ولا يُسجَّل ولا يُرسل لأي جهة أخرى.
 */
(function () {
  'use strict';

  var G = (window.GeminiStudio = window.GeminiStudio || {});
  var C = G.config;
  var L = C.LIMITS;

  // ---------------------------------------------------------------------------
  // أدوات مساعدة
  // ---------------------------------------------------------------------------

  function cleanModelId(id) {
    return String(id || '')
      .trim()
      .replace(/^models\//, '');
  }

  function sleep(ms, signal) {
    return new Promise(function (resolve, reject) {
      if (signal && signal.aborted) {
        reject(makeError({ type: 'aborted' }));
        return;
      }
      var timer = setTimeout(function () {
        cleanup();
        resolve();
      }, ms);
      function onAbort() {
        clearTimeout(timer);
        cleanup();
        reject(makeError({ type: 'aborted' }));
      }
      function cleanup() {
        if (signal && signal.removeEventListener) signal.removeEventListener('abort', onAbort);
      }
      if (signal && signal.addEventListener) signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  function makeError(props) {
    var e = new Error(props.message || props.type || 'error');
    e.name = 'GeminiApiError';
    e.type = props.type || 'unknown';
    e.status = props.status || 0;
    e.retryable = !!props.retryable;
    e.waitMs = props.waitMs || 0;
    e.code = props.code || '';
    return e;
  }

  function mapHttpError(status, payload) {
    var err = payload && payload.error ? payload.error : {};
    var message = String(err.message || (payload && payload.message) || '');
    var code = String(err.status || '');
    var type = 'unknown';
    var retryable = false;

    if (status === 400) {
      type = /API[_ ]?KEY|api key/i.test(message) ? 'auth' : 'invalid';
    } else if (status === 401) {
      type = 'auth';
    } else if (status === 403) {
      if (/quota|billing|exceeded|limit/i.test(message) || /RESOURCE_EXHAUSTED/i.test(code)) type = 'quota';
      else type = 'permission';
      retryable = type === 'quota';
    } else if (status === 404) {
      type = 'notfound';
    } else if (status === 429) {
      type = 'quota';
      retryable = true;
    } else if (status >= 500) {
      type = 'server';
      retryable = true;
    } else if (status === 408) {
      type = 'timeout';
      retryable = true;
    }
    var waitMs = 0;
    if (type === 'quota' && retryable) {
      // قد يرسل الخادم RetryInfo.retryDelay (مثل "37s" أو "1.5s")
      try {
        var details = (err && err.details) || [];
        for (var di = 0; di < details.length; di++) {
          var d = details[di] || {};
          var delay = d.retryDelay || (d['@type'] && /RetryInfo/i.test(d['@type']) ? d.retryDelay : null);
          if (delay) {
            var mm = /^(\d+(?:\.\d+)?)s$/.exec(String(delay).trim());
            if (mm) waitMs = Math.round(parseFloat(mm[1]) * 1000);
          }
        }
      } catch (e0) { /* تجاهل */ }
    }
    return makeError({ type: type, status: status, message: message, retryable: retryable, code: code, waitMs: waitMs });
  }

  function describeError(e) {
    if (!e) return 'حدث خطأ غير معروف.';
    var detail = e.message && e.message !== e.type ? ' (' + e.message + ')' : '';
    switch (e.type) {
      case 'auth':
        return 'مفتاح Gemini API غير صالح أو غير مفعّل. انسخه كاملًا من Google AI Studio ثم ألصقه من زر «المفتاح» في الأعلى.';
      case 'permission':
        return 'مفتاحك لا يملك صلاحية استخدام النموذج gemini-3.8-flash' + detail + '. تأكد أن المفتاح من مشروع مفعّل له Gemini API، أو أنشئ مفتاحًا جديدًا من Google AI Studio.';
      case 'quota': {
        if (e.daily) {
          return 'استهلكت الحصة اليومية المجانية لهذا النموذج على مفتاحك. تتجدد الحصة عادةً منتصف الليل بتوقيت المحيط الهادئ (PT) — أي نحو الساعة 9–10 صباحًا بتوقيتك. يمكنك المتابعة بمفتاح آخر من Google AI Studio.';
        }
        var hint = '';
        if (e.waitMs && e.waitMs >= 1000) hint = ' الخادم طلب الانتظار نحو ' + Math.ceil(e.waitMs / 1000) + ' ثانية.';
        return 'تم بلوغ حد الاستخدام أو السرعة المسموح به لمفتاحك.' + hint + ' التطبيق يعيد المحاولة تلقائيًا؛ إن استمرت الرسالة انتظر دقيقة ثم أعد المحاولة.';
      }
      case 'notfound':
        return 'النموذج gemini-3.8-flash غير متاح لهذا المفتاح. اضغط «تحديث الحالة» في الإعدادات للتحقق من توفره لهذا المفتاح.';
      case 'invalid':
        return 'طلب غير صالح' + detail + '.';
      case 'network':
        return 'تعذّر الاتصال بـ Gemini API. تحقق من اتصالك بالإنترنت، ومن أن مانع الإعلانات أو جدار الحماية لا يحجب generativelanguage.googleapis.com.';
      case 'timeout':
        return 'انتهت مهلة الانتظار دون رد من الخادم. جرّب مرة أخرى.';
      case 'aborted':
        return 'تم إيقاف التوليد.';
      case 'server':
        return 'خدمة Gemini تواجه ضغطًا مؤقتًا (خطأ ' + (e.status || 5) + '). أعد المحاولة بعد لحظات.';
      default:
        return 'حدث خطأ غير متوقع' + detail + '.';
    }
  }

  function isAbortError(e) {
    return e && (e.name === 'AbortError' || e.type === 'aborted' || e.code === 20);
  }

  function authHeaders(apiKey) {
    return {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    };
  }

  // ---------------------------------------------------------------------------
  // قائمة النماذج
  // ---------------------------------------------------------------------------

  function prettyVersion(id) {
    var m = /gemini-(\d+)(?:\.(\d+))?/i.exec(id);
    if (!m) return [0, 0];
    return [parseInt(m[1], 10) || 0, parseInt(m[2] || '0', 10) || 0];
  }

  function sortModels(a, b) {
    var ap = /preview|exp|experimental/i.test(a.id) ? 1 : 0;
    var bp = /preview|exp|experimental/i.test(b.id) ? 1 : 0;
    if (ap !== bp) return ap - bp;
    var ag = /^gemini/i.test(a.id) ? 0 : 1;
    var bg = /^gemini/i.test(b.id) ? 0 : 1;
    if (ag !== bg) return ag - bg;
    var av = prettyVersion(a.id);
    var bv = prettyVersion(b.id);
    if (av[0] !== bv[0]) return bv[0] - av[0];
    if (av[1] !== bv[1]) return bv[1] - av[1];
    // نفس الإصدار: pro قبل flash قبل lite
    var rank = function (id) {
      if (/pro/i.test(id)) return 0;
      if (/flash(?!-lite)/i.test(id)) return 1;
      if (/flash-lite/i.test(id)) return 2;
      return 3;
    };
    var ar = rank(a.id);
    var br = rank(b.id);
    if (ar !== br) return ar - br;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  }

  async function listModels(apiKey, options) {
    var opts = options || {};
    var signal = opts.signal;
    if (!apiKey) throw makeError({ type: 'auth' });

    var models = [];
    var pageToken = '';
    var pages = 0;

    while (pages < 6) {
      pages += 1;
      var url = C.MODELS_ENDPOINT + '?pageSize=1000';
      if (pageToken) url += '&pageToken=' + encodeURIComponent(pageToken);

      var res;
      try {
        res = await fetch(url, {
          method: 'GET',
          headers: { 'x-goog-api-key': apiKey },
          signal: signal,
          cache: 'no-store',
        });
      } catch (e) {
        if (isAbortError(e)) throw makeError({ type: 'aborted' });
        throw makeError({ type: 'network', message: String(e && e.message ? e.message : e) });
      }

      var payload = null;
      try {
        payload = await res.json();
      } catch (e) {
        payload = null;
      }
      if (!res.ok) throw mapHttpError(res.status, payload);

      (payload && payload.models ? payload.models : []).forEach(function (m) {
        var methods = m.supportedGenerationMethods || [];
        if (methods.indexOf('generateContent') < 0) return;
        var id = cleanModelId(m.name);
        if (!id) return;
        models.push({
          id: id,
          name: m.displayName || id,
          description: m.description || '',
          inputTokenLimit: m.inputTokenLimit || 0,
          outputTokenLimit: m.outputTokenLimit || 0,
          thinking: !!m.thinking,
        });
      });

      pageToken = (payload && payload.nextPageToken) || '';
      if (!pageToken) break;
    }

    // إزالة المكرر
    var seen = {};
    models = models.filter(function (m) {
      if (seen[m.id]) return false;
      seen[m.id] = true;
      return true;
    });
    models.sort(sortModels);
    return models;
  }

  // ---------------------------------------------------------------------------
  // توليد المحتوى (مع بث اختياري)
  // ---------------------------------------------------------------------------

  function normalizeGenerationConfig(cfg) {
    var out = {};
    if (!cfg) return out;
    if (typeof cfg.temperature === 'number' && isFinite(cfg.temperature)) out.temperature = cfg.temperature;
    if (typeof cfg.maxOutputTokens === 'number' && cfg.maxOutputTokens > 0) out.maxOutputTokens = Math.round(cfg.maxOutputTokens);
    if (cfg.thinkingConfig && Object.keys(cfg.thinkingConfig).length) out.thinkingConfig = cfg.thinkingConfig;
    if (cfg.responseMimeType) out.responseMimeType = cfg.responseMimeType;
    if (Array.isArray(cfg.responseModalities) && cfg.responseModalities.length) {
      out.responseModalities = cfg.responseModalities.slice();
    }
    if (cfg.imageConfig && Object.keys(cfg.imageConfig).length) {
      var ic = {};
      if (cfg.imageConfig.aspectRatio) ic.aspectRatio = String(cfg.imageConfig.aspectRatio);
      if (cfg.imageConfig.imageSize) ic.imageSize = String(cfg.imageConfig.imageSize);
      if (Object.keys(ic).length) out.imageConfig = ic;
    }
    return out;
  }

  function withGenConfig(req, patch) {
    // نسخة من الطلب مع تعديل جزء من generationConfig دون المساس بالأصل
    var gc = {};
    var src = req.generationConfig || {};
    Object.keys(src).forEach(function (k) { gc[k] = src[k]; });
    Object.keys(patch || {}).forEach(function (k) {
      if (patch[k] === undefined || patch[k] === null) delete gc[k];
      else gc[k] = patch[k];
    });
    var out = {};
    Object.keys(req).forEach(function (k) { if (k !== 'generationConfig') out[k] = req[k]; });
    out.generationConfig = gc;
    return out;
  }

  function hasConfigKeys(obj, keys) {
    if (!obj) return false;
    return keys.some(function (k) { return obj[k] !== undefined && obj[k] !== null; });
  }

  function buildRequestBody(req, state) {
    var body = { contents: req.contents || [] };
    if (req.systemInstruction && String(req.systemInstruction).trim()) {
      body.systemInstruction = { parts: [{ text: String(req.systemInstruction) }] };
    }
    var gcfg = normalizeGenerationConfig(req.generationConfig);
    if (state && state.omitThinking && (gcfg.thinkingConfig || gcfg.thinking)) {
      delete gcfg.thinkingConfig;
      delete gcfg.thinking;
    }
    if (state && state.omitImageConfig && gcfg.imageConfig) delete gcfg.imageConfig;
    if (state && state.omitModalities) {
      delete gcfg.responseModalities;
      delete gcfg.imageConfig;
    }
    if (Object.keys(gcfg).length) body.generationConfig = gcfg;
    if (req.tools && req.tools.length && !(state && state.omitTools)) body.tools = req.tools;
    if (req.toolConfig && Object.keys(req.toolConfig).length && !(state && state.omitTools)) body.toolConfig = req.toolConfig;
    return body;
  }

  function mergeGrounding(current, incoming) {
    var out = current || { queries: [], sources: [], supports: [], rendered: '' };
    if (!incoming) return out;
    if (Array.isArray(incoming.webSearchQueries)) {
      incoming.webSearchQueries.forEach(function (q) {
        if (q && out.queries.indexOf(q) < 0) out.queries.push(q);
      });
    }
    if (Array.isArray(incoming.groundingChunks)) {
      incoming.groundingChunks.forEach(function (ch) {
        var web = ch && ch.web ? ch.web : ch && ch.retrievedContext ? ch.retrievedContext : null;
        if (!web) return;
        var uri = web.uri || '';
        var title = web.title || '';
        if (!uri && !title) return;
        var key = uri || title;
        var exists = out.sources.some(function (s) {
          return (s.uri || s.title) === key;
        });
        if (!exists) out.sources.push({ uri: uri, title: title });
      });
    }
    if (Array.isArray(incoming.groundingSupports)) {
      incoming.groundingSupports.forEach(function (s) {
        out.supports.push(s);
      });
    }
    if (incoming.searchEntryPoint && incoming.searchEntryPoint.renderedContent && !out.rendered) {
      out.rendered = incoming.searchEntryPoint.renderedContent;
    }
    return out;
  }

  function createAccumulator(model) {
    return {
      model: model,
      text: '',
      thoughtText: '',
      toolCalls: [],
      images: [], // [{ data (base64), mimeType, thoughtSignature }]
      codeOutputs: [], // [{ language, code, outcome, output }]
      finishReason: '',
      blockReason: '',
      blockMessage: '',
      grounding: { queries: [], sources: [], supports: [], rendered: '' },
      usage: null,
      thoughtSignature: '',
      thinkingDowngraded: false,
      toolsDowngraded: false,
      imageConfigDowngraded: false,
      modalitiesDowngraded: false,
      genErr: null,
      responseId: '',
      rawChunks: 0,
    };
  }

  function extractCodeOutputs(parts) {
    // أزواج executableCode (من النموذج) و codeExecutionResult (من الخادم) في أجزاء الاستجابة
    var out = [];
    var pending = null;
    parts.forEach(function (part) {
      if (!part) return;
      if (part.executableCode && part.executableCode.code) {
        pending = {
          language: String(part.executableCode.language || ''),
          code: String(part.executableCode.code),
        };
        return;
      }
      if (part.codeExecutionResult) {
        var r = part.codeExecutionResult;
        var outcome = String(r.outcome || '');
        if (pending) {
          pending.outcome = outcome;
          pending.output = typeof r.output === 'string' ? r.output : '';
          out.push(pending);
          pending = null;
        } else {
          out.push({ language: '', code: '', outcome: outcome, output: typeof r.output === 'string' ? r.output : '' });
        }
      }
    });
    if (pending) {
      pending.outcome = '';
      pending.output = '';
      out.push(pending);
    }
    return out;
  }

  function consumeResponse(acc, resp) {
    if (!resp || typeof resp !== 'object') return;
    acc.rawChunks += 1;
    if (resp.responseId) acc.responseId = resp.responseId;

    if (resp.error) {
      var status = Number(resp.error.code) || 0;
      throw mapHttpError(status || 500, resp);
    }

    if (resp.promptFeedback) {
      var pf = resp.promptFeedback;
      if (pf.blockReason) {
        acc.blockReason = String(pf.blockReason);
        if (pf.blockReasonMessage) acc.blockMessage = String(pf.blockReasonMessage);
      }
    }

    var cand = resp.candidates && resp.candidates[0];
    if (cand) {
      if (cand.content && Array.isArray(cand.content.parts)) {
        var codeParts = [];
        cand.content.parts.forEach(function (part) {
          if (!part) return;
          if (typeof part.text === 'string') {
            if (part.thought === true) acc.thoughtText += part.text;
            else acc.text += part.text;
          }
          if (part.inlineData && part.inlineData.data) {
            // صورة مولَّدة (قد ترافقها فقرة نصية وصفية)
            var mime = String(part.inlineData.mimeType || 'image/png');
            if (/^image\//i.test(mime) && part.thought !== true) {
              acc.images.push({ data: String(part.inlineData.data), mimeType: mime, thoughtSignature: part.thoughtSignature || '' });
            }
          }
          if (part.thoughtSignature) acc.thoughtSignature = part.thoughtSignature;
          if (part.functionCall) acc.toolCalls.push(Object.assign({}, part.functionCall, {
            _thoughtSignature: part.thoughtSignature || '',
          }));
          if (part.executableCode || part.codeExecutionResult) codeParts.push(part);
        });
        if (codeParts.length) {
          extractCodeOutputs(codeParts).forEach(function (c) {
            acc.codeOutputs.push(c);
          });
        }
      }
      if (cand.finishReason) acc.finishReason = String(cand.finishReason);
      if (cand.groundingMetadata) acc.grounding = mergeGrounding(acc.grounding, cand.groundingMetadata);
    }

    if (resp.usageMetadata) acc.usage = resp.usageMetadata;
  }

  /**
   * إرسال طلب توليد إلى Gemini.
   * @param {string} apiKey
   * @param {object} req  { model, contents, systemInstruction, generationConfig, tools, stream, signal, onUpdate, onMeta }
   * @returns {Promise<object>} النتيجة المجمّعة (انظر createAccumulator)
   */
  async function generate(apiKey, req) {
    if (!apiKey) throw makeError({ type: 'auth' });
    var model = cleanModelId(req.model);
    if (!model) throw makeError({ type: 'invalid', message: 'لم يتم تحديد نموذج' });

    var userSignal = req.signal || null;
    var acc = createAccumulator(model);
    var state = {
      omitThinking: false,
      thinkingRetryUsed: false,
      omitTools: false,
      toolsRetryUsed: false,
      omitImageConfig: false,
      imageConfigRetryUsed: false,
      omitModalities: false,
      modalitiesRetryUsed: false,
      // تدرّج إعدادات الصور في نماذج لا تدعمها: النسبة والدقة ← الدقة فقط ← بدون أي منهما (مع إبقاء responseModalities)
      imageStage: 0, // 0: كامل · 1: بلا aspectRatio · 2: بلا aspectRatio/imageSize (بلا imageConfig)
      imageRetryCount: 0,
    };

    var maxAttempts = 4;
    var lastError = null;
    var totalAttempts = 0; // يزداد لكل إرسال فعلي (حتى مع معالجات 400 الخاصة)
    var MAX_TOTAL_ATTEMPTS = 9;

    for (var attempt = 1; attempt <= maxAttempts; attempt++) {
      if (userSignal && userSignal.aborted) throw makeError({ type: 'aborted' });
      acc.text = '';
      acc.thoughtText = '';
      acc.toolCalls = [];
      acc.images = [];
      acc.codeOutputs = [];
      acc.finishReason = '';
      acc.blockReason = '';
      acc.blockMessage = '';
      acc.grounding = { queries: [], sources: [], supports: [], rendered: '' };
      acc.usage = null;
      acc.thoughtSignature = '';

      var controller = new AbortController();
      var timedOut = false;
      var timeoutMs = req.stream ? L.STREAM_IDLE_TIMEOUT_MS : L.REQUEST_TIMEOUT_MS;
      var timer = null;
      var armTimer = function () {
        if (timer) clearTimeout(timer);
        timer = setTimeout(function () {
          timedOut = true;
          controller.abort();
        }, timeoutMs);
      };
      var disarmTimer = function () {
        if (timer) clearTimeout(timer);
        timer = null;
      };
      var onUserAbort = function () {
        controller.abort();
      };
      if (userSignal) {
        if (userSignal.aborted) throw makeError({ type: 'aborted' });
        userSignal.addEventListener('abort', onUserAbort, { once: true });
      }

      var cleanup = function () {
        disarmTimer();
        if (userSignal && userSignal.removeEventListener) userSignal.removeEventListener('abort', onUserAbort);
      };

      try {
        var body = buildRequestBody(req, state);
        var wantStream = !!req.stream;
        var url;
        if (wantStream) {
          url = C.API_ORIGIN + '/' + C.API_VERSION + '/models/' + encodeURIComponent(model) + ':streamGenerateContent?alt=sse';
        } else {
          url = C.API_ORIGIN + '/' + C.API_VERSION + '/models/' + encodeURIComponent(model) + ':generateContent';
        }

        armTimer();
        totalAttempts += 1;
        var res;
        try {
          res = await fetch(url, {
            method: 'POST',
            headers: authHeaders(apiKey),
            body: JSON.stringify(body),
            signal: controller.signal,
            cache: 'no-store',
          });
        } catch (e) {
          cleanup();
          if (timedOut) throw makeError({ type: 'timeout', retryable: true });
          if (userSignal && userSignal.aborted) throw makeError({ type: 'aborted' });
          if (isAbortError(e)) throw makeError({ type: 'aborted' });
          throw makeError({ type: 'network', message: String(e && e.message ? e.message : e), retryable: true });
        }

        if (!res.ok) {
          cleanup();
          var errPayload = null;
          try {
            errPayload = await res.json();
          } catch (e2) {
            errPayload = null;
          }
          var mapped = mapHttpError(res.status, errPayload);
          // ترويسة Retry-After إن وُجدت (ثوانٍ) أدق من التراجع الأُسّي
          try {
            var ra = res.headers && res.headers.get && res.headers.get('retry-after');
            if (ra) {
              var raSecs = parseFloat(ra);
              if (isFinite(raSecs) && raSecs > 0 && raSecs < 120) mapped.waitMs = Math.round(raSecs * 1000);
            }
          } catch (eRA) { /* تجاهل */ }
          // حصة يومية (per day): إعادة المحاولة الفورية لا تفيد — نوضّح ذلك للمستخدم
          if (mapped.type === 'quota' && /per[_\s-]?day|daily/i.test(mapped.message || '')) {
            mapped.retryable = false;
            mapped.daily = true;
          }
          // معالجة خاصة: بعض النماذج ترفض إعدادات التفكير — نعيد المحاولة مرة واحدة بدونها
          if (
            mapped.type === 'invalid' &&
            !state.thinkingRetryUsed &&
            body.generationConfig &&
            body.generationConfig.thinkingConfig &&
            /think/i.test(mapped.message || '')
          ) {
            state.thinkingRetryUsed = true;
            state.omitThinking = true;
            acc.thinkingDowngraded = true;
            attempt -= 1; // لا تُحسب كمحاولة فاشلة
            continue;
          }
          // معالجة خاصة: النموذج لا يدعم أداة البحث — نعيد المحاولة مرة واحدة بدون الأداة
          if (
            mapped.type === 'invalid' &&
            !state.toolsRetryUsed &&
            body.tools &&
            body.tools.length &&
            /tool|google[_ ]?search|grounding|function/i.test(mapped.message || '')
          ) {
            state.toolsRetryUsed = true;
            state.omitTools = true;
            acc.toolsDowngraded = true;
            attempt -= 1;
            continue;
          }
          // معالجة خاصة: بعض النماذج ترفض aspectRatio (أو الدقة) — تدرّج: بلا نسبة ← بلا imageConfig إطلاقًا
          // (مع إبقاء responseModalities حتى نحصل على صورة فعلية إن أمكن)
          var noAspect = /aspect[_ ]?ratio/i.test(mapped.message || '');
          var noImageCfg = /image_?config|image_?size/i.test(mapped.message || '');
          var imgCfg = req.generationConfig ? req.generationConfig.imageConfig : null;
          if (mapped.type === 'invalid' && imgCfg && (noAspect || noImageCfg)) {
            // المرحلة 1: إزالة aspectRatio فقط (نُبقي imageSize إن وُجد)
            if (state.imageStage < 1 && hasConfigKeys(imgCfg, ['aspectRatio']) && (noAspect || hasConfigKeys(imgCfg, ['imageSize']))) {
              state.imageStage = 1;
              state.imageRetryCount += 1;
              acc.imageConfigDowngraded = true;
              var onlySize = {};
              if (imgCfg.imageSize) onlySize.imageSize = imgCfg.imageSize;
              req = withGenConfig(req, { imageConfig: Object.keys(onlySize).length ? onlySize : null });
              attempt -= 1;
              continue;
            }
            // المرحلة 2: إزالة imageConfig بالكامل
            if (state.imageStage < 2 && hasConfigKeys(imgCfg, ['aspectRatio', 'imageSize'])) {
              state.imageStage = 2;
              state.imageRetryCount += 1;
              acc.imageConfigDowngraded = true;
              state.omitImageConfig = true;
              attempt -= 1;
              continue;
            }
          }
          // معالجة خاصة: النموذج لا يدعم responseModalities / توليد الصور — نعيد المحاولة نصيًا فقط
          if (
            mapped.type === 'invalid' &&
            !state.modalitiesRetryUsed &&
            body.generationConfig &&
            body.generationConfig.responseModalities &&
            /response_?modalit|modalit|image|inline_?data|not supported for this model/i.test(mapped.message || '')
          ) {
            state.modalitiesRetryUsed = true;
            state.omitModalities = true;
            acc.modalitiesDowngraded = true;
            attempt -= 1;
            continue;
          }
          acc.genErr = mapped;
          throw mapped;
        }

        // نجح الاتصال — نقرأ الاستجابة
        var contentType = (res.headers && res.headers.get && res.headers.get('content-type')) || '';
        var isJsonResponse = contentType.indexOf('application/json') >= 0;

        if (wantStream && res.body && res.body.getReader && !isJsonResponse) {
          await readSseStream(res, acc, armTimer, req.onUpdate);
        } else {
          // استجابة غير متدفقة (أو متصفح لا يدعم قراءة التدفق)
          var payload = null;
          try {
            payload = await res.json();
          } catch (e3) {
            cleanup();
            throw makeError({ type: 'invalid', message: 'تعذّر قراءة استجابة الخادم' });
          }
          cleanup();
          if (Array.isArray(payload)) {
            for (var i = 0; i < payload.length; i++) {
              consumeResponse(acc, payload[i]);
              if (req.onUpdate) req.onUpdate(acc);
            }
          } else {
            consumeResponse(acc, payload);
            if (req.onUpdate) req.onUpdate(acc);
          }
        }
        cleanup();

        // فحص الأسباب التي تمنع وجود إجابة إطلاقًا (حظر الطلب قبل التوليد)
        if (acc.blockReason && !acc.text && !acc.toolCalls.length && !acc.images.length) {
          throw makeError({
            type: 'blocked',
            message: acc.blockMessage || acc.blockReason,
            code: acc.blockReason,
          });
        }

        return acc;
      } catch (e) {
        cleanup();
        if (timedOut && !(userSignal && userSignal.aborted)) {
          e = makeError({ type: 'timeout', retryable: true });
        }
        if (userSignal && userSignal.aborted) {
          throw makeError({ type: 'aborted' });
        }
        lastError = e;

        var hasPartial = !!(acc.text || acc.thoughtText || acc.toolCalls.length || acc.images.length);
        // أخطاء الحصة (429) التي تحمل retryDelay صريحًا من الخادم: نمنحها محاولات إضافية (حتى 7) ونحترم المهلة
        var quotaBoost = e && e.type === 'quota' && e.status === 429 && e.waitMs > 0 && totalAttempts < 7;
        var canRetry = e && e.retryable && (attempt < maxAttempts || quotaBoost) && !hasPartial && totalAttempts < MAX_TOTAL_ATTEMPTS;
        if (!canRetry) throw e;
        if (quotaBoost && maxAttempts <= attempt) maxAttempts = attempt + 1;

        var wait = e.waitMs || Math.min(L.RETRY_MAX_WAIT_MS, 800 * Math.pow(2, attempt - 1)) + Math.floor(Math.random() * 400);
        // لا ننتظر أطول من حد أقصى معقول (25 ثانية) مهما كان retryDelay
        wait = Math.min(wait, 25000);
        if (req.onRetry) req.onRetry({ attempt: attempt, waitMs: wait, error: e });
        await sleep(wait, userSignal);
      }
    }

    throw lastError || makeError({ type: 'unknown' });
  }

  async function readSseStream(res, acc, armTimer, onUpdate) {
    var reader = res.body.getReader();
    var decoder = new TextDecoder('utf-8');
    var buffer = '';
    var eventLines = [];

    function dispatchEvent() {
      if (!eventLines.length) return;
      var data = eventLines.join('\n').trim();
      eventLines = [];
      if (!data || data === '[DONE]') return;
      var parsed;
      try {
        parsed = JSON.parse(data);
      } catch (e) {
        // أحيانًا تصل أجزاء JSON على أسطر متعددة دون فواصل أحداث واضحة
        return;
      }
      consumeResponse(acc, parsed);
      if (onUpdate) onUpdate(acc);
    }

    function processLine(line) {
      var clean = line.replace(/\r$/, '');
      if (clean === '') {
        dispatchEvent();
        return;
      }
      if (clean.charAt(0) === ':') return; // تعليق SSE
      if (clean.indexOf('data:') === 0) {
        var payload = clean.slice(5);
        if (payload.charAt(0) === ' ') payload = payload.slice(1);
        eventLines.push(payload);
        return;
      }
      // أسطر أخرى (event:, id:, retry:) نتجاهلها
    }

    try {
      for (;;) {
        var chunk = await reader.read();
        if (chunk.done) break;
        if (armTimer) armTimer();
        buffer += decoder.decode(chunk.value, { stream: true });
        var idx;
        while ((idx = buffer.indexOf('\n')) >= 0) {
          var line = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 1);
          processLine(line);
        }
      }
      buffer += decoder.decode();
      if (buffer.length) processLine(buffer);
      dispatchEvent();
    } finally {
      try {
        reader.releaseLock();
      } catch (e) {
        /* ignore */
      }
    }
  }

  G.api = {
    listModels: listModels,
    generate: generate,
    describeError: describeError,
    mapHttpError: mapHttpError,
    cleanModelId: cleanModelId,
    sortModels: sortModels,
    mergeGrounding: mergeGrounding,
    _internal: {
      buildRequestBody: buildRequestBody,
      consumeResponse: consumeResponse,
      createAccumulator: createAccumulator,
      extractCodeOutputs: extractCodeOutputs,
    },
  };
})();
