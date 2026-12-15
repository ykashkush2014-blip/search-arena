/**
 * واجهة المستخدم — استوديو Gemini
 * كل الحالة تُحفظ محليًا في المتصفح (localStorage)؛ لا خادم ولا قاعدة بيانات.
 */
(function () {
  'use strict';

  var G = (window.GeminiStudio = window.GeminiStudio || {});
  var dom = G.dom;
  var store = G.store;
  var api = G.api;
  var md = G.md;
  var config = G.config;
  var keys = G.keys;
  var $ = dom.$;
  var $$ = dom.$$;
  var el = dom.el;

  var els = {};
  var state = {
    chats: [],
    activeId: '',
    settings: null,
    apiKey: '',
    models: [],
    modelsStatus: 'idle', // idle | loading | ok | error
    modelsError: '',
    modelsForKey: '',
    streaming: null, // { chatId, msgId, controller, node, rafId, pending, retryInfo }
    sidebarOpen: false,
    confirmResolve: null,
    stickToBottom: true,
    generating: false, // توليد صور جارٍ (بدون بث)
  };

  var SUGGESTIONS = [
    { icon: '💻', title: 'فكرة → كود كامل', text: 'اكتب لي تطبيق ويب كامل بملف واحد: آلة حاسبة أنيقة تعمل على الجوال، مع اختبار للكود.' },
    { icon: '🐞', title: 'صحّح لي هذا الخطأ', text: 'لماذا تظهر رسالة TypeError: Cannot read properties of undefined في JavaScript؟ أعطني مثالًا للسبب وطريقة الإصلاح.' },
    { icon: '🔎', title: 'ابحث لي عن آخر الأخبار', text: 'ما آخر الأخبار المهمة في عالم الذكاء الاصطناعي هذا الأسبوع؟ ابحث في Google واذكر المصادر.' },
    { icon: '🎨', title: 'ولّد صورة احترافية', text: 'ولّد صورة لمدينة مستقبلية على البحر عند الغروب، بأسلوب سينمائي احترافي، إضاءة ذهبية، تفاصيل دقيقة.' },
  ];

  var BASE_SUGGESTIONS = SUGGESTIONS.slice();

  var MODE_SUGGESTIONS = {
    chat: null,
    search: [
      { icon: '🔎', title: 'أحدث الأخبار', text: 'ابحث لي عن آخر أخبار الذكاء الاصطناعي اليوم واذكر المصادر.' },
      { icon: '✅', title: 'تحقّق من معلومة', text: 'هل صحيح أن …؟ ابحث في Google وتحقق من المعلومة واذكر مصادر موثوقة.' },
      { icon: '📊', title: 'مقارنة موثّقة', text: 'قارن بين أفضل 5 هواتف ذكية لعام 2026 اعتمادًا على مصادر حديثة.' },
      { icon: '🧭', title: 'دليل سريع', text: 'أفضل مطاعم في نتانيا مع تقييماتها وأسعارها وفق آخر المصادر.' },
    ],
    code: [
      { icon: '🧩', title: 'دالة ويب كاملة', text: 'اكتب لي تطبيق ويب بملف HTML واحد: قائمة مهام أنيقة (إضافة، حذف، حفظ في localStorage) — واستخدم أداة تنفيذ الكود للتحقق.' },
      { icon: '🐍', title: 'سكربت Python', text: 'اكتب لي سكربت Python لتنظيف ملف CSV (إزالة التكرار، توحيد التواريخ، ملء الفراغات) مع شرح مختصر.' },
      { icon: '🧪', title: 'اختبارات وحدة', text: 'اكتب اختبارات وحدة لمكتبة JavaScript صغيرة: دالة تحسب أطول سلسلة فرعية بدون حروف مكررة — واستخدم code execution للتجربة.' },
      { icon: '🛠️', title: 'تصحيح خطأ', text: 'أظهرت لي هذه الرسالة: "Cannot read properties of undefined (reading \'map\')" — ما السبب وكيف أصلحه بأقل تغيير؟' },
    ],
    image: [
      { icon: '🏙️', title: 'مدينة مستقبلية', text: 'مدينة مستقبلية على البحر عند الغروب، بأسلوب سينمائي، إضاءة ذهبية، انعكاسات على الماء، تفاصيل فائقة.' },
      { icon: '🦁', title: 'صورة احترافية', text: 'صورة استوديو احترافية لأسد عربي هيب، خلفية تدرج داكن، إضاءة درامية، جودة 4K.' },
      { icon: '🍔', title: 'تصوير طعام', text: 'صورة تصوير طعام احترافي لبرغر طازج على لوح خشبي، إضاءة دافئة، خلفية متوهجة.' },
      { icon: '🎨', title: 'شعار أنيق', text: 'شعار حديث وبسيط لمقهى متخصص يسمى "سحابة": فنجان + سحابة، ألوان بنفسجية وكريمية، خلفية شفافة.' },
    ],
  };

  // المفتاح الفعّال: المضمَّن (إن وُجد) يُجلب تلقائيًا عند إكمال المفاتيح؛ وإلا مفتاح المستخدم المحفوظ
  function activeApiKey() {
    return state.apiKey || apiKeyResolver();
  }

  var apiKeyResolver = function () {
    return '';
  };

  // ---------------------------------------------------------------------------
  // التهيئة
  // ---------------------------------------------------------------------------

  function init() {
    cacheEls();
    state.settings = store.getSettings();
    state.apiKey = store.getApiKey();
    apiKeyResolver = function () {
      return store.getApiKey();
    };
    loadChats();
    bindEvents();
    populateModelSelect();
    applySettingsToUI();
    updateKeyBadge();
    applyModeUI();
    if (!store.available) {
      showToast('التخزين المحلي غير متاح في متصفحك؛ لن تُحفظ المحادثات عند إغلاق الصفحة.', 'warn', 6000);
    }
    renderAll();
    if (activeApiKey()) {
      if (!restoreModelsCache()) refreshModels({ silent: true });
    } else {
      // فتح نافذة المفتاح تلقائيًا عند أول زيارة
      window.setTimeout(function () {
        if (!activeApiKey() && !state.chats.length) openKeyModal();
      }, 450);
    }
  }

  function cacheEls() {
    [
      'sidebar', 'sidebar-backdrop', 'sidebar-close', 'menu-btn', 'new-chat', 'chat-list', 'chats-empty',
      'key-btn', 'key-dot', 'key-label', 'model-btn', 'model-label', 'chat-title', 'chat-sub',
      'messages', 'empty-state', 'suggestions', 'scroll-bottom', 'composer-form', 'input',
      'send-btn', 'stop-btn', 'hint', 'search-toggle', 'clear-chat-btn',
      'key-modal', 'key-input', 'key-eye', 'key-save', 'key-test', 'key-delete', 'key-message',
      'key-close', 'key-cancel', 'key-link',
      'settings-modal', 'settings-form', 'set-model', 'refresh-models', 'models-note',
      'set-use-custom', 'set-custom-model', 'custom-model-row', 'set-system',
      'set-temp', 'set-temp-val', 'set-tokens', 'set-thinking', 'set-thoughts', 'set-stream',
      'set-search', 'settings-save', 'settings-reset', 'settings-close', 'settings-cancel',
      'confirm-modal', 'confirm-title', 'confirm-body', 'confirm-ok', 'confirm-cancel', 'confirm-close',
      'toasts',
      'mode-tabs', 'mode-btn', 'mode-label', 'image-opts', 'img-ratio', 'img-size', 'img-count',
      'agent-btn', 'agent-modal', 'agent-close', 'agent-title', 'agent-body', 'agent-copy', 'agent-key',
      'set-image-model',
    ].forEach(function (id) {
      els[toCamel(id)] = document.getElementById(id);
    });
  }

  function activeMode() {
    var m = state.settings && state.settings.mode;
    return MODE_SUGGESTIONS[m] !== undefined ? m : 'chat';
  }

  function isImageMode() {
    return activeMode() === 'image';
  }

  function toCamel(id) {
    return id.replace(/-([a-z])/g, function (_, c) {
      return c.toUpperCase();
    });
  }

  // ---------------------------------------------------------------------------
  // المحادثات (الحالة والتخزين)
  // ---------------------------------------------------------------------------

  function uid() {
    try {
      if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    } catch (e) {
      /* ignore */
    }
    return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  function loadChats() {
    var raw = store.getChats();
    state.chats = raw
      .filter(function (c) {
        return c && typeof c === 'object' && Array.isArray(c.messages);
      })
      .map(function (c) {
        return {
          id: String(c.id || uid()),
          title: typeof c.title === 'string' && c.title ? c.title : 'محادثة',
          createdAt: Number(c.createdAt) || Date.now(),
          updatedAt: Number(c.updatedAt) || Number(c.createdAt) || Date.now(),
          mode: config.MODES[c.mode] ? c.mode : 'chat',
          messages: c.messages.filter(function (m) {
            return m && (m.role === 'user' || m.role === 'model');
          }),
        };
      })
      .sort(function (a, b) {
        return b.updatedAt - a.updatedAt;
      });
    state.activeId = store.getActiveChatId();
    if (!getChat(state.activeId)) {
      state.activeId = state.chats.length ? state.chats[0].id : '';
    }
    // أي رسالة عالقة بحالة "streaming" من جلسة سابقة تُعتبر متوقفة
    state.chats.forEach(function (c) {
      c.messages.forEach(function (m) {
        if (m.status === 'streaming') m.status = m.text || m.thought ? 'stopped' : 'error';
        if (m.status === 'error' && !m.errorText) {
          m.errorText = 'انقطع التوليد قبل اكتماله (أُغلقت الصفحة أثناء ذلك). اضغط «إعادة المحاولة».';
        }
      });
    });
  }

  function persistChats() {
    var ok = store.saveChats(state.chats);
    if (!ok) {
      // Maybe images are too large for localStorage: persist trimmed copies (dims without data),
      // keeping the originals in memory for this session.
      var trimmed = state.chats.map(function (c) {
        return {
          id: c.id,
          title: c.title,
          createdAt: c.createdAt,
          updatedAt: c.updatedAt,
          mode: c.mode,
          messages: c.messages.map(function (m) {
            if (!m.images || !m.images.length) return m;
            var copy = Object.assign({}, m);
            copy.images = m.images.map(function (img) {
              return { data: '', mimeType: img.mimeType, dropped: true };
            });
            return copy;
          }),
        };
      });
      store.saveChats(trimmed);
    }
    return ok;
  }

  function getChat(id) {
    for (var i = 0; i < state.chats.length; i++) {
      if (state.chats[i].id === id) return state.chats[i];
    }
    return null;
  }

  function activeChat() {
    return getChat(state.activeId);
  }

  function touchChat(chat) {
    chat.updatedAt = Date.now();
    state.chats.sort(function (a, b) {
      return b.updatedAt - a.updatedAt;
    });
  }

  function createChat() {
    var chat = {
      id: uid(),
      title: 'محادثة جديدة',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: [],
      mode: activeMode(),
    };
    state.chats.unshift(chat);
    state.activeId = chat.id;
    store.setActiveChatId(chat.id);
    persistChats();
    return chat;
  }

  function newChat() {
    if (state.streaming) stopGeneration();
    if (state.generating) return;
    var existing = activeChat();
    if (existing && existing.messages.length === 0) {
      closeSidebar();
      els.input && els.input.focus();
      return;
    }
    createChat();
    renderAll();
    closeSidebar();
    if (els.input) els.input.focus();
    scrollToBottom(true);
  }

  function selectChat(id) {
    if (state.streaming && state.streaming.chatId !== id) stopGeneration();
    if (!getChat(id)) return;
    state.activeId = id;
    store.setActiveChatId(id);
    state.stickToBottom = true;
    renderAll();
    closeSidebar();
  }

  function deleteChat(id) {
    var chat = getChat(id);
    if (!chat) return;
    var doDelete = function () {
      if (state.streaming && state.streaming.chatId === id) stopGeneration();
      state.chats = state.chats.filter(function (c) {
        return c.id !== id;
      });
      if (state.activeId === id) {
        state.activeId = state.chats.length ? state.chats[0].id : '';
        store.setActiveChatId(state.activeId);
      }
      persistChats();
      renderAll();
      showToast('تم حذف المحادثة', 'ok');
    };
    if (!chat.messages.length) {
      doDelete();
      return;
    }
    confirmDialog({
      title: 'حذف المحادثة؟',
      body: 'سيتم حذف «' + truncate(chat.title, 60) + '» وجميع رسائلها نهائيًا من هذا المتصفح.',
      okText: 'حذف',
      danger: true,
    }).then(function (ok) {
      if (ok) doDelete();
    });
  }

  function clearAllChats() {
    if (!state.chats.length) {
      showToast('لا توجد محادثات لحذفها', 'info');
      return;
    }
    confirmDialog({
      title: 'مسح كل المحادثات؟',
      body: 'سيتم حذف جميع المحادثات المحفوظة في هذا المتصفح نهائيًا. لا يمكن التراجع.',
      okText: 'مسح الكل',
      danger: true,
    }).then(function (ok) {
      if (!ok) return;
      if (state.streaming) stopGeneration();
      state.chats = [];
      state.activeId = '';
      store.setActiveChatId('');
      persistChats();
      renderAll();
      showToast('تم مسح جميع المحادثات', 'ok');
    });
  }

  function truncate(text, n) {
    var t = String(text || '').replace(/\s+/g, ' ').trim();
    return t.length > n ? t.slice(0, n - 1) + '…' : t;
  }

  function deriveTitle(text) {
    return truncate(text, 48) || 'محادثة جديدة';
  }

  // ---------------------------------------------------------------------------
  // النماذج والإعدادات
  // ---------------------------------------------------------------------------

  // نموذج الصور: اختيار المستخدم ← أول نموذج صور متاح لمفتاحه ← قائمة التفضيل الثابتة
  function effectiveImageModel() {
    var s = state.settings;
    if (s.imageModel && s.imageModel.trim()) return api.cleanModelId(s.imageModel);
    var pref = config.IMAGE_MODEL_PREFERENCE || [];
    if (state.models.length) {
      for (var i = 0; i < pref.length; i++) {
        for (var j = 0; j < state.models.length; j++) {
          if (state.models[j].id === pref[i]) return pref[i];
        }
      }
      // أي نموذج يحتوي "image" أو "banana" في قائمة نماذج مفتاحه
      for (var k = 0; k < state.models.length; k++) {
        if (/image|banana/i.test(state.models[k].id)) return state.models[k].id;
      }
    }
    return pref[0] || 'gemini-3-pro-image';
  }

  function imageModelOptions() {
    var out = [];
    var pref = (config.IMAGE_MODEL_PREFERENCE || []).slice();
    // إن كانت قائمة النماذج معروفة نعرض المتاح منها فقط + أي نموذج صور آخر
    if (state.models.length) {
      pref = pref.filter(function (id) {
        return state.models.some(function (m) { return m.id === id; });
      });
      state.models.forEach(function (m) {
        if (/image|banana/i.test(m.id) && pref.indexOf(m.id) < 0) pref.push(m.id);
      });
    }
    var cur = state.settings.imageModel;
    if (cur && pref.indexOf(cur) < 0) pref.unshift(cur);
    pref.forEach(function (id) {
      out.push({ id: id, name: id });
    });
    return out;
  }

  function effectiveModel() {
    var s = state.settings;
    if (s.useCustomModel && s.customModel.trim()) return api.cleanModelId(s.customModel);
    if (s.model && s.model.trim()) return api.cleanModelId(s.model);
    if (state.models.length) return state.models[0].id;
    if (config.FALLBACK_MODELS.length) return config.FALLBACK_MODELS[0].id;
    return 'gemini-2.5-flash';
  }

  function knownModels() {
    var list = state.models.length ? state.models.slice() : config.FALLBACK_MODELS.slice();
    var current = state.settings.model;
    if (current && !list.some(function (m) { return m.id === current; })) {
      list.unshift({ id: current, name: current + ' (محفوظ)' });
    }
    var custom = state.settings.customModel.trim();
    if (custom && !list.some(function (m) { return m.id === api.cleanModelId(custom); })) {
      list.push({ id: api.cleanModelId(custom), name: api.cleanModelId(custom) });
    }
    return list;
  }

  function populateModelSelect() {
    var select = els.setModel;
    if (!select) return;
    var current = state.settings.model;
    var list = knownModels();
    dom.clear(select);
    list.forEach(function (m) {
      var label = m.name && m.name !== m.id ? m.name + ' — ' + m.id : m.id;
      var opt = el('option', { value: m.id, text: label });
      if (m.id === current) opt.selected = true;
      select.appendChild(opt);
    });
    if (current && !list.some(function (m) { return m.id === current; })) {
      var extra = el('option', { value: current, text: current });
      extra.selected = true;
      select.appendChild(extra);
    }
    if (els.modelsNote) {
      if (state.modelsStatus === 'loading') els.modelsNote.textContent = 'جارٍ جلب النماذج المتاحة لمفتاحك…';
      else if (state.modelsStatus === 'ok') els.modelsNote.textContent = 'عُثر على ' + state.models.length + ' نموذجًا متاحًا لمفتاحك.';
      else if (state.modelsStatus === 'error') els.modelsNote.textContent = state.modelsError || 'تعذّر جلب قائمة النماذج؛ تُعرض نماذج افتراضية.';
      else els.modelsNote.textContent = 'أضف مفتاحك ثم اضغط «تحديث القائمة» لعرض كل النماذج المتاحة لك.';
    }
    updateHeader();
  }

  function keyFingerprint(key) {
    // بصمة غير حساسة للمقارنة فقط (لا تُخزَّن نسخة جديدة من المفتاح)
    var k = String(key || '');
    return k.length + ':' + k.slice(-6);
  }

  function readModelsCache(key) {
    try {
      var raw = window.localStorage.getItem(config.STORAGE.MODELS_CACHE);
      if (!raw) return null;
      var c = JSON.parse(raw);
      if (!c || !Array.isArray(c.models) || !c.models.length) return null;
      if (c.fp !== keyFingerprint(key)) return null;
      if (Date.now() - Number(c.ts || 0) > config.MODELS_CACHE_TTL_MS) return null;
      return c.models;
    } catch (e) {
      return null;
    }
  }

  function writeModelsCache(key, models) {
    try {
      window.localStorage.setItem(
        config.STORAGE.MODELS_CACHE,
        JSON.stringify({ fp: keyFingerprint(key), ts: Date.now(), models: models.map(function (m) {
          return { id: m.id, name: m.name, inputTokenLimit: m.inputTokenLimit || 0, outputTokenLimit: m.outputTokenLimit || 0 };
        }) })
      );
    } catch (e) {
      /* ignore */
    }
  }

  function restoreModelsCache() {
    var key = activeApiKey();
    if (!key) return false;
    var cached = readModelsCache(key);
    if (!cached) return false;
    state.models = cached;
    state.modelsStatus = 'ok';
    state.modelsForKey = key;
    state.modelsError = '';
    populateModelSelect();
    populateImageSelects();
    return true;
  }

  async function refreshModels(opts) {
    var options = opts || {};
    var key = activeApiKey();
    if (!key) {
      if (!options.silent) showToast('أدخل مفتاح Gemini API أولًا', 'warn');
      return false;
    }
    state.modelsStatus = 'loading';
    state.modelsError = '';
    state.modelsForKey = key;
    populateModelSelect();
    try {
      var models = await api.listModels(key);
      if (activeApiKey() !== state.modelsForKey) return false; // تغيّر المفتاح أثناء الجلب
      state.models = models;
      state.modelsStatus = 'ok';
      writeModelsCache(key, models);
      if (!state.settings.useCustomModel && (!state.settings.model || !models.some(function (m) { return m.id === state.settings.model; }))) {
        // اختر نموذجًا افتراضيًا مناسبًا: أول gemini flash غير معاينة، ثم أول gemini
        var pick = null;
        for (var i = 0; i < models.length; i++) {
          if (/^gemini-[\d.]+-flash$/i.test(models[i].id)) { pick = models[i]; break; }
        }
        if (!pick) for (var j = 0; j < models.length; j++) { if (/^gemini/i.test(models[j].id)) { pick = models[j]; break; } }
        if (!pick && models.length) pick = models[0];
        if (pick) {
          state.settings.model = pick.id;
          store.saveSettings(state.settings);
        }
      }
      // إن كان نموذج الصور المختار غير متاح لهذا المفتاح نُلغيه ليُختار تلقائيًا
      if (state.settings.imageModel && !models.some(function (m) { return m.id === state.settings.imageModel; })) {
        state.settings.imageModel = '';
        store.saveSettings(state.settings);
      }
      populateModelSelect();
      applyModeUI();
      return true;
    } catch (e) {
      if (activeApiKey() !== state.modelsForKey) return false;
      state.modelsStatus = 'error';
      state.modelsError = api.describeError(e);
      populateModelSelect();
      if (!options.silent) showToast(api.describeError(e), 'error', 6000);
      return false;
    }
  }

  function setSetting(key, value) {
    state.settings[key] = value;
    store.saveSettings(state.settings);
  }

  function applySettingsToUI() {
    var s = state.settings;
    if (els.setModel) els.setModel.value = s.model || (knownModels()[0] ? knownModels()[0].id : '');
    if (els.setUseCustom) els.setUseCustom.checked = !!s.useCustomModel;
    if (els.setCustomModel) els.setCustomModel.value = s.customModel || '';
    toggleCustomRow();
    if (els.setSystem) els.setSystem.value = s.systemPrompt || '';
    if (els.setTemp) els.setTemp.value = String(s.temperature);
    if (els.setTempVal) els.setTempVal.textContent = formatTemp(s.temperature);
    if (els.setTokens) els.setTokens.value = String(s.maxOutputTokens);
    if (els.setThinking) els.setThinking.value = s.thinkingMode;
    if (els.setThoughts) els.setThoughts.checked = !!s.showThoughts;
    if (els.setStream) els.setStream.checked = !!s.stream;
    if (els.setSearch) els.setSearch.checked = !!s.search;
    if (els.searchToggle) {
      els.searchToggle.setAttribute('aria-pressed', s.search ? 'true' : 'false');
      els.searchToggle.classList.toggle('active', !!s.search);
    }
    populateImageSelects();
    updateHeader();
    updateSendButtons();
  }

  function populateImageSelects() {
    var s = state.settings;
    if (els.imgRatio) {
      if (!els.imgRatio.options.length) {
        config.IMAGE_ASPECT_RATIOS.forEach(function (r) {
          els.imgRatio.appendChild(el('option', { value: r, text: r }));
        });
      }
      els.imgRatio.value = s.imageAspectRatio;
    }
    if (els.imgSize) {
      if (!els.imgSize.options.length) {
        config.IMAGE_SIZES.forEach(function (r) {
          els.imgSize.appendChild(el('option', { value: r, text: r }));
        });
      }
      els.imgSize.value = s.imageSize;
    }
    if (els.imgCount) {
      if (!els.imgCount.options.length) {
        for (var i = config.LIMITS.IMAGE_COUNT_MIN; i <= config.LIMITS.IMAGE_COUNT_MAX; i++) {
          els.imgCount.appendChild(el('option', { value: String(i), text: String(i) }));
        }
      }
      els.imgCount.value = String(s.imageCount);
    }
    if (els.setImageModel) {
      dom.clear(els.setImageModel);
      els.setImageModel.appendChild(el('option', { value: '', text: 'تلقائي (أفضل نموذج متاح لمفتاحك)' }));
      imageModelOptions().forEach(function (m) {
        els.setImageModel.appendChild(el('option', { value: m.id, text: m.name }));
      });
      if (s.imageModel && !imageModelOptions().some(function (m) { return m.id === s.imageModel; })) {
        els.setImageModel.appendChild(el('option', { value: s.imageModel, text: s.imageModel }));
      }
      els.setImageModel.value = s.imageModel || '';
    }
  }

  function toggleCustomRow() {
    if (!els.customModelRow) return;
    els.customModelRow.hidden = !(els.setUseCustom && els.setUseCustom.checked);
  }

  function collectSettingsFromForm() {
    var temp = parseFloat(els.setTemp.value);
    var tokens = parseInt(els.setTokens.value, 10);
    if (!isFinite(temp)) temp = config.DEFAULT_SETTINGS.temperature;
    if (!isFinite(tokens)) tokens = config.DEFAULT_SETTINGS.maxOutputTokens;
    return {
      model: els.setModel.value || state.settings.model,
      systemPrompt: els.setSystem.value || '',
      temperature: Math.min(config.LIMITS.TEMPERATURE_MAX, Math.max(config.LIMITS.TEMPERATURE_MIN, temp)),
      maxOutputTokens: Math.min(config.LIMITS.TOKENS_MAX, Math.max(config.LIMITS.TOKENS_MIN, Math.round(tokens))),
      thinkingMode: els.setThinking.value || 'auto',
      showThoughts: !!els.setThoughts.checked,
      stream: !!els.setStream.checked,
      search: !!els.setSearch.checked,
      useCustomModel: !!els.setUseCustom.checked,
      customModel: (els.setCustomModel.value || '').trim(),
      imageModel: els.setImageModel ? els.setImageModel.value || '' : state.settings.imageModel || '',
    };
  }

  function formatTemp(v) {
    var n = Number(v);
    if (!isFinite(n)) return '1.0';
    return (Math.round(n * 10) / 10).toFixed(1);
  }

  // ---------------------------------------------------------------------------
  // المفتاح
  // ---------------------------------------------------------------------------

  function keySource() {
    if (state.apiKey) {
      // هل المفتاح الفعّال هو المضمَّن أم مفتاح المستخدم؟
      if (store.getKeySource() === 'embedded') return 'embedded';
      return 'user';
    }
    return '';
  }

  function updateKeyBadge() {
    var has = !!state.apiKey;
    var src = keySource();
    if (els.keyDot) els.keyDot.classList.toggle('on', has);
    if (els.keyLabel) {
      // عندما يكون المفتاح مضمَّنًا في النسخة نُبقي النص الافتراضي «المفتاح مُفعّل»
      // (يُخفي حقيقة وجود المفتاح داخل الملف عن أي متصفح يفتحه أول مرة)
      els.keyLabel.textContent = has ? 'المفتاح مُفعّل' : 'أضف المفتاح';
    }
    if (els.keyBtn) {
      els.keyBtn.classList.toggle('has-key', has);
      els.keyBtn.title = src === 'embedded' ? 'المفتاح مضمَّن في هذه النسخة — اضغط لتغييره' : 'إدارة مفتاح Gemini API';
    }
  }

  function openKeyModal() {
    if (!els.keyModal) return;
    var src = keySource();
    els.keyInput.value = src === 'user' ? state.apiKey || '' : '';
    els.keyInput.type = 'password';
    if (els.keyEye) els.keyEye.textContent = 'إظهار';
    if (els.keyDelete) els.keyDelete.hidden = src !== 'user';
    if (src === 'embedded') {
      setKeyMessage('✅ هذه النسخة تحتوي مفتاحًا جاهزًا ومفعّلًا — يمكنك الكتابة مباشرةً. إن أردت استخدام مفتاحك الخاص، الصقه هنا وسيُحفظ في متصفحك ويُقدَّم على المضمَّن.', 'ok');
    } else {
      setKeyMessage('', '');
    }
    openModal(els.keyModal);
    window.setTimeout(function () {
      if (els.keyInput) els.keyInput.focus();
    }, 60);
  }

  function setKeyMessage(text, type) {
    if (!els.keyMessage) return;
    els.keyMessage.textContent = text || '';
    els.keyMessage.className = 'modal-msg' + (type ? ' ' + type : '');
    els.keyMessage.hidden = !text;
  }

  function basicKeyCheck(key) {
    var k = String(key || '').trim();
    if (!k) return 'الصق مفتاحك أولًا.';
    if (/\s/.test(k)) return 'المفتاح يحتوي على مسافات — تأكد من نسخه كاملًا دون فراغات.';
    if (k.length < 20) return 'هذا لا يبدو مفتاحًا صالحًا (قصير جدًا).';
    if (!/^AIza[0-9A-Za-z_\-]+$/.test(k) && !/^AQ\.[0-9A-Za-z_\-]+$/.test(k) && !/^[0-9A-Za-z_\-\.]{30,}$/.test(k)) {
      return 'صيغة المفتاح غير متوقعة. انسخه من Google AI Studio.';
    }
    return '';
  }

  async function saveKeyFromModal() {
    var key = (els.keyInput.value || '').trim();
    var problem = basicKeyCheck(key);
    if (problem) {
      setKeyMessage(problem, 'error');
      return;
    }
    if (els.keySave) els.keySave.disabled = true;
    setKeyMessage('جارٍ التحقق من المفتاح…', 'info');
    try {
      var models = await api.listModels(key);
      state.apiKey = key;
      state.models = models;
      state.modelsStatus = 'ok';
      state.modelsForKey = key;
      writeModelsCache(key, models);
      var saved = store.setApiKey(key);
      if (!saved) {
        setKeyMessage('المفتاح يعمل، لكن تعذّر حفظه في هذا المتصفح (التخزين ممتلئ أو معطّل). سيبقى فعّالًا في هذه الجلسة فقط.', 'warn');
      } else {
        setKeyMessage('✅ المفتاح صالح — عُثر على ' + models.length + ' نموذجًا متاحًا.', 'ok');
      }
      updateKeyBadge();
      if (!state.settings.model || !models.some(function (m) { return m.id === state.settings.model; })) {
        var pick = null;
        for (var i = 0; i < models.length; i++) {
          if (/^gemini-[\d.]+-flash$/i.test(models[i].id)) { pick = models[i]; break; }
        }
        if (!pick) for (var j = 0; j < models.length; j++) { if (/^gemini/i.test(models[j].id)) { pick = models[j]; break; } }
        if (!pick && models.length) pick = models[0];
        if (pick) setSetting('model', pick.id);
      }
      populateModelSelect();
      updateHeader();
      showToast('تم تفعيل المفتاح بنجاح', 'ok');
      if (saved) {
        window.setTimeout(function () {
          closeModal(els.keyModal);
        }, 650);
      }
    } catch (e) {
      setKeyMessage(api.describeError(e), 'error');
      // إن فشل التحقق من مفتاح المستخدم نُبقي المفتاح الحالي (المضمَّن) فعّالًا
      if (state.apiKey) updateKeyBadge();
    } finally {
      if (els.keySave) els.keySave.disabled = false;
    }
  }

  function deleteKey() {
    store.clearApiKey();
    var fallback = store.getApiKey(); // قد يكون هناك مفتاح مضمَّن
    if (fallback && store.getKeySource() === 'embedded') {
      state.apiKey = fallback;
      state.models = [];
      state.modelsStatus = 'idle';
      updateKeyBadge();
      populateModelSelect();
      if (els.keyInput) els.keyInput.value = '';
      if (els.keyDelete) els.keyDelete.hidden = true;
      setKeyMessage('تم حذف مفتاحك الخاص من هذا المتصفح. سيبقى المفتاح المضمَّن في النسخة فعّالًا.', 'ok');
      showToast('تم حذف مفتاحك الخاص — المفتاح المضمَّن فعّال', 'ok');
      refreshModels({ silent: true });
      return;
    }
    state.apiKey = '';
    state.models = [];
    state.modelsStatus = 'idle';
    updateKeyBadge();
    populateModelSelect();
    if (els.keyInput) els.keyInput.value = '';
    if (els.keyDelete) els.keyDelete.hidden = true;
    setKeyMessage('تم حذف المفتاح من هذا المتصفح.', 'ok');
    showToast('تم حذف المفتاح', 'ok');
  }

  // ---------------------------------------------------------------------------
  // النوافذ المنبثقة
  // ---------------------------------------------------------------------------

  function openModal(modal) {
    if (!modal) return;
    modal.hidden = false;
    modal.classList.add('open');
    document.body.classList.add('modal-open');
    var first = modal.querySelector('input, textarea, select, button:not(.modal-close)');
    window.setTimeout(function () {
      if (first && modal === els.keyModal) return;
      if (first) first.focus();
    }, 40);
  }

  function closeModal(modal) {
    if (!modal) return;
    modal.classList.remove('open');
    modal.hidden = true;
    if (!document.querySelector('.modal.open')) document.body.classList.remove('modal-open');
    if (modal === els.keyModal || modal === els.settingsModal) {
      updateSendButtons();
      if (els.input) els.input.focus();
    }
  }

  function openSettingsModal() {
    if (!els.settingsModal) return;
    applySettingsToUI();
    populateModelSelect();
    openModal(els.settingsModal);
  }

  function confirmDialog(opts) {
    return new Promise(function (resolve) {
      state.confirmResolve = resolve;
      els.confirmTitle.textContent = opts.title || 'تأكيد';
      els.confirmBody.textContent = opts.body || '';
      els.confirmOk.textContent = opts.okText || 'تأكيد';
      els.confirmOk.classList.toggle('btn-danger', !!opts.danger);
      els.confirmOk.classList.toggle('btn-primary', !opts.danger);
      els.confirmCancel.textContent = opts.cancelText || 'إلغاء';
      openModal(els.confirmModal);
      window.setTimeout(function () {
        els.confirmCancel.focus();
      }, 50);
    });
  }

  function resolveConfirm(value) {
    var resolve = state.confirmResolve;
    state.confirmResolve = null;
    closeModal(els.confirmModal);
    if (resolve) resolve(value);
  }

  // ---------------------------------------------------------------------------
  // التنبيهات (Toasts)
  // ---------------------------------------------------------------------------

  function showToast(message, type, duration) {
    if (!els.toasts) return;
    var node = el('div', { class: 'toast ' + (type || 'info'), role: 'status' }, [String(message || '')]);
    els.toasts.appendChild(node);
    var ms = duration || 3200;
    window.setTimeout(function () {
      node.classList.add('leaving');
      window.setTimeout(function () {
        if (node.parentNode) node.parentNode.removeChild(node);
      }, 260);
    }, ms);
  }

  // ---------------------------------------------------------------------------
  // العرض العام
  // ---------------------------------------------------------------------------

  function renderAll() {
    renderChatList();
    updateHeader();
    renderMessages();
    updateSendButtons();
  }

  function updateHeader() {
    var chat = activeChat();
    var mode = activeMode();
    if (els.chatTitle) els.chatTitle.textContent = chat && chat.messages.length ? chat.title : 'محادثة جديدة';
    if (els.modelLabel) els.modelLabel.textContent = mode === 'image' ? effectiveImageModel() : effectiveModel();
    if (els.chatSub) {
      if (mode === 'image') {
        els.chatSub.textContent = '🎨 توليد الصور · ' + effectiveImageModel() + ' · ' + state.settings.imageSize + ' · ' + state.settings.imageAspectRatio;
      } else if (mode === 'code') {
        els.chatSub.textContent = '💻 برمجة · ' + effectiveModel() + ' · تنفيذ الكود مفعّل';
      } else if (mode === 'search') {
        els.chatSub.textContent = '🔎 بحث Google · ' + effectiveModel();
      } else {
        els.chatSub.textContent = (state.settings.search ? '🔎 بحث Google مفعّل · ' : '') + effectiveModel();
      }
    }
    // حالة الأوضاع في التبويبات
    if (els.modeTabs) {
      dom.$$('.mode-tab', els.modeTabs).forEach(function (btn) {
        var on = btn.getAttribute('data-mode') === mode;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-selected', on ? 'true' : 'false');
      });
    }
    if (els.imageOpts) els.imageOpts.hidden = mode !== 'image';
  }

  function applyModeUI() {
    var mode = activeMode();
    if (els.input) {
      var placeholders = {
        chat: 'اكتب رسالتك هنا…',
        search: 'اسأل أي شيء وسأبحث في Google ثم أجيب…',
        code: 'اطلب كودًا أو ألصق كودًا لتصحيحه… (سأكتب كودًا كاملًا وأجربه)',
        image: 'صف الصورة التي تريد توليدها… (مثال: قطة ترتدي نظارة على الشاطئ عند الغروب)',
      };
      els.input.placeholder = placeholders[mode] || placeholders.chat;
    }
    if (els.searchToggle) {
      // زر البحث يظهر في كل الأوضاع عدا وضع الصور
      els.searchToggle.hidden = mode === 'image';
      // في وضع «بحث Google» البحث مفعّل دائمًا؛ في الأوضاع الأخرى يعتمد على الإعداد
      var searchOn = mode === 'search' ? true : !!state.settings.search;
      els.searchToggle.setAttribute('aria-pressed', searchOn ? 'true' : 'false');
      els.searchToggle.classList.toggle('active', searchOn);
    }
    if (els.suggestions) {
      SUGGESTIONS = mode === 'chat' ? BASE_SUGGESTIONS.slice() : MODE_SUGGESTIONS[mode].slice();
      var chat = activeChat();
      if (!chat || !chat.messages.length) renderSuggestions();
    }
    if (els.imageOpts) els.imageOpts.hidden = mode !== 'image';
    if (els.modeLabel) els.modeLabel.textContent = (config.MODES[mode] || config.MODES.chat).label;
    updateHeader();
    updateSendButtons();
  }

  function setMode(mode) {
    if (!config.MODES[mode]) return;
    state.settings.mode = mode;
    store.saveSettings(state.settings);
    applyModeUI();
    if (els.input) els.input.focus();
  }

  function renderChatList() {
    if (!els.chatList) return;
    dom.clear(els.chatList);
    var list = state.chats;
    if (els.chatsEmpty) els.chatsEmpty.hidden = list.length > 0;
    list.forEach(function (chat) {
      var item = el('div', {
        class: 'chat-item' + (chat.id === state.activeId ? ' active' : ''),
        role: 'button',
        tabindex: '0',
        title: chat.title,
        dataset: { chatId: chat.id },
        onclick: function () {
          selectChat(chat.id);
        },
        onkeydown: function (ev) {
          if (ev.key === keys.ENTER || ev.key === ' ') {
            ev.preventDefault();
            selectChat(chat.id);
          }
        },
      }, [
        el('div', { class: 'chat-item-main' }, [
          el('div', { class: 'chat-item-title', text: chat.title }),
          el('div', { class: 'chat-item-meta', text: timeAgo(chat.updatedAt) + ' · ' + chat.messages.length + ' رسالة' }),
        ]),
        el('button', {
          class: 'chat-item-del',
          type: 'button',
          title: 'حذف المحادثة',
          'aria-label': 'حذف المحادثة ' + chat.title,
          onclick: function (ev) {
            ev.stopPropagation();
            deleteChat(chat.id);
          },
        }, ['🗑']),
      ]);
      els.chatList.appendChild(item);
    });
  }

  function timeAgo(ts) {
    var diff = Date.now() - Number(ts || 0);
    if (diff < 60000) return 'الآن';
    try {
      var rtf = new Intl.RelativeTimeFormat('ar', { numeric: 'auto' });
      if (diff < 3600000) return rtf.format(-Math.round(diff / 60000), 'minute');
      if (diff < 86400000) return rtf.format(-Math.round(diff / 3600000), 'hour');
      if (diff < 7 * 86400000) return rtf.format(-Math.round(diff / 86400000), 'day');
    } catch (e) {
      /* ignore */
    }
    try {
      return new Date(Number(ts)).toLocaleDateString('ar', { day: 'numeric', month: 'short' });
    } catch (e2) {
      return '';
    }
  }

  function formatNum(n) {
    var num = Number(n);
    if (!isFinite(num)) return '0';
    try {
      return num.toLocaleString('ar-EG-u-nu-latn');
    } catch (e) {
      try {
        return num.toLocaleString('ar');
      } catch (e2) {
        return String(num);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // عرض الرسائل
  // ---------------------------------------------------------------------------

  function renderMessages() {
    if (!els.messages) return;
    var chat = activeChat();
    dom.clear(els.messages);
    var hasMessages = !!(chat && chat.messages.length);
    if (els.emptyState) els.emptyState.hidden = hasMessages;
    if (els.messages) els.messages.hidden = !hasMessages;
    if (els.composerForm) els.composerForm.classList.toggle('has-chat', hasMessages);

    if (!hasMessages) {
      renderSuggestions();
      state.stickToBottom = true;
      return;
    }

    chat.messages.forEach(function (msg, index) {
      var node = buildMessageNode(chat, msg, index);
      els.messages.appendChild(node);
    });
    scrollToBottom(true);
  }

  function renderSuggestions() {
    if (!els.suggestions) return;
    dom.clear(els.suggestions);
    SUGGESTIONS.forEach(function (s) {
      var card = el('button', {
        class: 'suggestion',
        type: 'button',
        onclick: function () {
          els.input.value = s.text;
          autosizeInput();
          updateSendButtons();
          els.input.focus();
          if (activeApiKey()) {
            submitText(s.text);
          } else {
            openKeyModal();
          }
        },
      }, [
        el('span', { class: 'suggestion-icon', 'aria-hidden': 'true', text: s.icon }),
        el('span', { class: 'suggestion-title', text: s.title }),
        el('span', { class: 'suggestion-text', text: s.text }),
      ]);
      els.suggestions.appendChild(card);
    });
  }

  function buildMessageNode(chat, msg, index) {
    var isUser = msg.role === 'user';
    var article = el('article', {
      class: 'msg ' + (isUser ? 'msg-user' : 'msg-model') + (msg.status === 'error' || msg.status === 'blocked' ? ' has-error' : ''),
      dataset: { msgId: msg.id },
    });

    var avatar = el('div', { class: 'avatar ' + (isUser ? 'avatar-user' : 'avatar-model'), 'aria-hidden': 'true' }, [
      isUser ? 'أ' : '✦',
    ]);

    var main = el('div', { class: 'msg-main' });

    if (!isUser) {
      var meta = el('div', { class: 'msg-meta' }, [
        el('span', { class: 'msg-model-name', text: msg.model || effectiveModel() }),
      ]);
      if (msg.status === 'streaming') {
        meta.appendChild(el('span', { class: 'status-badge streaming', text: 'يكتب…' }));
      } else if (msg.status === 'stopped') {
        meta.appendChild(el('span', { class: 'status-badge stopped', text: 'متوقف' }));
      }
      if (msg.thinkingDowngraded) {
        meta.appendChild(el('span', { class: 'status-badge subtle', text: 'بدون إعدادات تفكير' }));
      }
      if (msg.toolsDowngraded) {
        meta.appendChild(el('span', { class: 'status-badge subtle', text: 'بدون بحث Google' }));
      }
      if (msg.maxTokens) {
        meta.appendChild(el('span', { class: 'status-badge stopped', text: 'وصل حدّ الرموز' }));
      }
      if (msg.createdAt) meta.appendChild(el('span', { class: 'msg-time', text: clockTime(msg.createdAt) }));
      main.appendChild(meta);

      var details = el('details', { class: 'thought' });
      details.hidden = true;
      details.appendChild(el('summary', {}, [el('span', { class: 'thought-title', text: 'أفكار النموذج' }), el('span', { class: 'thought-count' })]));
      details.appendChild(el('div', { class: 'thought-body' }));
      main.appendChild(details);
    }

    var body = el('div', { class: 'msg-body ' + (isUser ? 'plain' : 'markdown') });
    main.appendChild(body);

    if (!isUser) {
      var imageGrid = el('div', { class: 'image-grid' });
      imageGrid.hidden = true;
      main.appendChild(imageGrid);

      var codeOut = el('div', { class: 'code-outputs' });
      codeOut.hidden = true;
      main.appendChild(codeOut);
    }

    var sources = el('details', { class: 'sources' });
    sources.hidden = true;
    main.appendChild(sources);

    var errorBox = el('div', { class: 'error-box' });
    errorBox.hidden = true;
    main.appendChild(errorBox);

    var usage = el('div', { class: 'msg-usage' });
    usage.hidden = true;
    main.appendChild(usage);

    var actions = el('div', { class: 'msg-actions' });
    main.appendChild(actions);

    article.appendChild(avatar);
    article.appendChild(main);

    fillMessageNode(article, chat, msg, index);
    return article;
  }

  function fillMessageNode(article, chat, msg, index) {
    var isUser = msg.role === 'user';
    // ملاحظة: index محجوز للتوافق مع الاستدعاءات القادمة من updateStreamingNode
    var body = article.querySelector('.msg-body');
    var details = article.querySelector('.thought');
    var imageGrid = article.querySelector('.image-grid');
    var codeOut = article.querySelector('.code-outputs');
    var sources = article.querySelector('.sources');
    var errorBox = article.querySelector('.error-box');
    var usage = article.querySelector('.msg-usage');
    var actions = article.querySelector('.msg-actions');

    // النص الأساسي
    if (isUser) {
      body.textContent = msg.text || '';
    } else if (msg.text) {
      body.innerHTML = md.render(msg.text);
    } else if (msg.status === 'streaming') {
      body.innerHTML = msg.thought
        ? '<div class="typing"><span></span><span></span><span></span></div>'
        : '<div class="typing"><span></span><span></span><span></span></div>';
    } else if (msg.status === 'stopped') {
      body.innerHTML = '<p class="muted">تم إيقاف التوليد قبل ظهور نص.</p>';
    } else if (msg.status === 'blocked') {
      body.innerHTML = '';
    } else {
      body.innerHTML = '';
    }

    // الصور المولَّدة
    if (imageGrid) {
      var imgs = !isUser && Array.isArray(msg.images) ? msg.images : [];
      var withData = imgs.filter(function (im) { return im && im.data; });
      if (withData.length) {
        imageGrid.hidden = false;
        dom.clear(imageGrid);
        imageGrid.dataset.count = String(withData.length);
        withData.forEach(function (im, idx) {
          var src = 'data:' + (im.mimeType || 'image/png') + ';base64,' + im.data;
          var figure = el('figure', { class: 'image-item' });
          var img = el('img', {
            src: src,
            alt: msg.text ? String(msg.text).slice(0, 120) : 'صورة مولَّدة ' + (idx + 1),
            loading: 'lazy',
            class: 'gen-image',
          });
          figure.appendChild(img);
          figure.appendChild(el('figcaption', {}, [
            el('button', {
              type: 'button',
              class: 'icon-btn',
              title: 'تنزيل الصورة',
              dataset: { action: 'download-img', msgId: msg.id, idx: String(idx) },
              text: '⬇ تنزيل',
            }),
            el('button', {
              type: 'button',
              class: 'icon-btn',
              title: 'تعديل هذه الصورة (اطلب التعديل في رسالتك التالية)',
              dataset: { action: 'edit-img', msgId: msg.id, idx: String(idx) },
              text: '✏️ تعديل',
            }),
          ]));
          imageGrid.appendChild(figure);
        });
      } else if (imgs.length && imgs[0].dropped) {
        imageGrid.hidden = false;
        dom.clear(imageGrid);
        imageGrid.appendChild(el('p', { class: 'muted', text: 'تم حذف الصور من هذه المحادثة القديمة لتوفير مساحة التخزين.' }));
      } else {
        imageGrid.hidden = true;
      }
    }

    // مخرجات تنفيذ الكود (code execution)
    if (codeOut) {
      var outs = !isUser && Array.isArray(msg.codeOutputs) ? msg.codeOutputs : [];
      if (outs.length) {
        codeOut.hidden = false;
        dom.clear(codeOut);
        outs.forEach(function (c) {
          var det = el('details', { class: 'code-output' });
          var summary = '🧪 مخرجات تنفيذ الكود' + (c.outcome ? ' — ' + c.outcome : '');
          det.appendChild(el('summary', {}, [summary]));
          if (c.code) {
            det.appendChild(el('pre', { class: 'code-output-src' }, [el('code', { text: c.code })]));
          }
          if (c.output) {
            det.appendChild(el('pre', { class: 'code-output-res' }, [el('code', { text: c.output })]));
          }
          codeOut.appendChild(det);
        });
      } else {
        codeOut.hidden = true;
      }
    }

    // أفكار النموذج
    if (details) {
      var thoughtText = msg.thought || '';
      if (!isUser && thoughtText) {
        details.hidden = false;
        var count = details.querySelector('.thought-count');
        if (count) count.textContent = formatNum(thoughtText.length) + ' حرف';
        details.querySelector('.thought-body').textContent = thoughtText;
        if (msg.status === 'streaming' && msg.thought && !msg.text) {
          details.open = true;
        }
      } else {
        details.hidden = true;
      }
    }

    // المصادر (البحث)
    if (sources) {
      var g = msg.grounding;
      if (!isUser && g && ((g.sources && g.sources.length) || (g.queries && g.queries.length))) {
        sources.hidden = false;
        dom.clear(sources);
        var totalSources = g.sources ? g.sources.length : 0;
        var totalQueries = g.queries ? g.queries.length : 0;
        sources.appendChild(el('summary', {}, ['🔎 المصادر (' + formatNum(totalSources) + ')' + (totalQueries ? ' · عمليات بحث (' + formatNum(totalQueries) + ')' : '')]));
        var wrap = el('div', { class: 'sources-body' });
        if (totalQueries) {
          var qWrap = el('div', { class: 'source-queries' });
          g.queries.forEach(function (q) {
            qWrap.appendChild(el('a', {
              class: 'query-chip',
              href: 'https://www.google.com/search?q=' + encodeURIComponent(q),
              target: '_blank',
              rel: 'noopener noreferrer',
              text: q,
            }));
          });
          wrap.appendChild(qWrap);
        }
        if (totalSources) {
          var list = el('ol', { class: 'source-list' });
          g.sources.forEach(function (s) {
            var title = s.title || 'مصدر';
            var item = el('li', {});
            if (s.uri && /^https?:\/\//i.test(s.uri)) {
              item.appendChild(el('a', { href: s.uri, target: '_blank', rel: 'noopener noreferrer', text: title }));
            } else {
              item.appendChild(el('span', { text: title }));
            }
            list.appendChild(item);
          });
          wrap.appendChild(list);
        }
        sources.appendChild(wrap);
      } else {
        sources.hidden = true;
      }
    }

    // صندوق الخطأ (يشمل حالة الحجب مع سببها)
    if (errorBox) {
      if ((msg.status === 'error' || msg.status === 'blocked') && msg.errorText) {
        errorBox.hidden = false;
        dom.clear(errorBox);
        errorBox.appendChild(el('div', { class: 'error-text', text: msg.errorText }));
        if (isLastAssistantMessage(chat, msg)) {
          errorBox.appendChild(el('div', { class: 'error-actions' }, [
            el('button', {
              class: 'btn btn-small btn-primary',
              type: 'button',
              dataset: { action: 'retry', msgId: msg.id },
              text: 'إعادة المحاولة',
            }),
            el('button', {
              class: 'btn btn-small btn-ghost',
              type: 'button',
              dataset: { action: 'open-key' },
              text: 'تغيير المفتاح',
            }),
          ]));
        }
      } else {
        errorBox.hidden = true;
      }
    }

    // الإحصاءات
    if (usage) {
      var u = msg.usage;
      if (!isUser && u && (u.promptTokenCount || u.candidatesTokenCount || u.totalTokenCount)) {
        usage.hidden = false;
        var parts = [];
        if (u.promptTokenCount) parts.push('الإدخال: ' + formatNum(u.promptTokenCount));
        if (u.candidatesTokenCount) parts.push('الإخراج: ' + formatNum(u.candidatesTokenCount));
        if (u.thoughtsTokenCount) parts.push('التفكير: ' + formatNum(u.thoughtsTokenCount));
        if (u.totalTokenCount) parts.push('الإجمالي: ' + formatNum(u.totalTokenCount));
        usage.textContent = '🪙 ' + parts.join(' · ');
        usage.style.direction = 'rtl';
        usage.style.unicodeBidi = 'isolate';
      } else {
        usage.hidden = true;
      }
    }

    // الأزرار
    if (actions) {
      dom.clear(actions);
      if (!isUser) {
        if (msg.text) {
          actions.appendChild(el('button', {
            class: 'icon-btn',
            type: 'button',
            title: 'نسخ الرد',
            dataset: { action: 'copy-msg', msgId: msg.id },
            text: '📋 نسخ',
          }));
        }
        var imageCount = Array.isArray(msg.images) ? msg.images.filter(function (im) { return im && im.data; }).length : 0;
        if (imageCount > 1) {
          actions.appendChild(el('button', {
            class: 'icon-btn',
            type: 'button',
            title: 'تنزيل كل الصور',
            dataset: { action: 'download-all-imgs', msgId: msg.id },
            text: '⬇ تنزيل الكل (' + imageCount + ')',
          }));
        }
        if (isLastAssistantMessage(chat, msg) && msg.status !== 'streaming' && msg.status !== 'error' && msg.status !== 'blocked') {
          actions.appendChild(el('button', {
            class: 'icon-btn',
            type: 'button',
            title: 'إعادة توليد الرد',
            dataset: { action: 'regenerate', msgId: msg.id },
            text: '🔄 إعادة التوليد',
          }));
        }
        if (isLastAssistantMessage(chat, msg) && msg.status === 'ok' && activeMode() === 'code') {
          actions.appendChild(el('button', {
            class: 'icon-btn',
            type: 'button',
            title: 'اطلب من النموذج إكمال الكود أو تحسينه',
            dataset: { action: 'continue-code' },
            text: '⏩ أكمل / حسّن الكود',
          }));
        }
        if (isLastAssistantMessage(chat, msg) && msg.status === 'ok' && activeMode() === 'image') {
          actions.appendChild(el('button', {
            class: 'icon-btn',
            type: 'button',
            title: 'أعد الصورة بنفس الوصف',
            dataset: { action: 'regen-image' },
            text: '🔁 صورة أخرى',
          }));
        }
      }
    }
  }

  function isLastAssistantMessage(chat, msg) {
    if (!chat) return false;
    for (var i = chat.messages.length - 1; i >= 0; i--) {
      if (chat.messages[i].role === 'model') return chat.messages[i].id === msg.id;
    }
    return false;
  }

  function clockTime(ts) {
    try {
      return new Date(ts).toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      return '';
    }
  }

  // ---------------------------------------------------------------------------
  // التمرير والمدخلات
  // ---------------------------------------------------------------------------

  function isNearBottom() {
    var c = els.messages;
    if (!c) return true;
    return c.scrollHeight - c.scrollTop - c.clientHeight < 90;
  }

  function scrollToBottom(force) {
    var c = els.messages;
    if (!c) return;
    if (force || state.stickToBottom) {
      c.scrollTop = c.scrollHeight;
      state.stickToBottom = true;
    }
    updateScrollButton();
  }

  function updateScrollButton() {
    if (!els.scrollBottom) return;
    var show = !state.stickToBottom && !els.messages.hidden;
    els.scrollBottom.hidden = !show;
  }

  function autosizeInput() {
    var ta = els.input;
    if (!ta) return;
    ta.style.height = 'auto';
    var max = Math.min(window.innerHeight * 0.4, 260);
    ta.style.height = Math.min(ta.scrollHeight, max) + 'px';
  }

  function updateSendButtons() {
    var streaming = !!state.streaming;
    var hasText = !!(els.input && els.input.value.trim());
    if (els.sendBtn) {
      els.sendBtn.disabled = streaming || !hasText;
      els.sendBtn.hidden = streaming;
      els.sendBtn.textContent = isImageMode() ? '🎨 ولّد الصورة' : 'إرسال ➤';
    }
    if (els.stopBtn) els.stopBtn.hidden = !streaming;
    if (els.input) els.input.disabled = false;
  }

  // ---------------------------------------------------------------------------
  // الإرسال والتوليد
  // ---------------------------------------------------------------------------

  function handleSubmit(ev) {
    if (ev) ev.preventDefault();
    if (state.streaming) return;
    var text = (els.input.value || '').trim();
    if (!text) return;
    submitText(text);
  }

  function submitText(text) {
    if (!activeApiKey()) {
      openKeyModal();
      return;
    }
    if (state.streaming || state.generating) return;
    var chat = activeChat();
    if (!chat) chat = createChat();
    if (!chat.mode) chat.mode = activeMode();
    if (chat.messages.length === 0) chat.title = deriveTitle(text);
    var userMsg = {
      id: uid(),
      role: 'user',
      text: text,
      createdAt: Date.now(),
    };
    chat.messages.push(userMsg);
    touchChat(chat);
    els.input.value = '';
    autosizeInput();
    state.stickToBottom = true;
    persistChats();
    renderAll();
    if (isImageMode()) generateImageReply(chat);
    else generateReply(chat);
  }

  function buildHistory(chat, uptoIndex) {
    var messages = chat.messages.slice(0, uptoIndex);
    var contents = [];
    var used = 0;
    var maxChars = config.LIMITS.MAX_HISTORY_CHARS;
    var targetModel = effectiveModel();

    // نبني من الأحدث للأقدم ثم نعكس، مع تجاهل الرسائل الفارغة/الفاشلة
    var eligible = messages.filter(function (m) {
      if (m.role === 'user') return !!m.text;
      if (m.role === 'model') return !!(m.text && m.status !== 'error' && m.status !== 'blocked');
      return false;
    });

    var picked = [];
    for (var i = eligible.length - 1; i >= 0; i--) {
      var m = eligible[i];
      var len = (m.text || '').length;
      if (picked.length && used + len > maxChars) break;
      used += len;
      picked.unshift(m);
    }
    // يجب أن تبدأ المحادثة برسالة مستخدم
    while (picked.length && picked[0].role !== 'user') picked.shift();

    var lastModelIndex = -1;
    for (var k = picked.length - 1; k >= 0; k--) {
      if (picked[k].role === 'model') {
        lastModelIndex = k;
        break;
      }
    }

    picked.forEach(function (m, idx) {
      if (m.role === 'user') {
        contents.push({ role: 'user', parts: [{ text: m.text }] });
      } else {
        var part = { text: m.text };
        // توقيع التفكير (لنماذج Gemini 3) يُعاد فقط مع أحدث رد بنفس النموذج لتجنّب رفض التواقيع القديمة
        if (idx === lastModelIndex && m.thoughtSignature && m.model === targetModel) {
          part.thoughtSignature = m.thoughtSignature;
        }
        contents.push({ role: 'model', parts: [part] });
      }
    });
    return contents;
  }

  function buildThinkingConfig(model) {
    var s = state.settings;
    var mode = s.thinkingMode || 'auto';
    // العائلات القديمة (1.5 / 2.0) لا تدعم إعدادات التفكير
    if (/gemini-(1\.|2\.0)/i.test(model) || /^gemma/i.test(model) || /learnlm/i.test(model)) return null;

    var is25 = /gemini-2\.5/i.test(model);
    var is3plus = /gemini-[3-9](\.\d+)?/i.test(model);
    var cfg = {};

    if (is25) {
      // نماذج 2.5: ميزانية تفكير رقمية (thinkingBudget)
      if (mode === 'off') {
        cfg.thinkingBudget = 0;
      } else {
        if (mode === 'low') cfg.thinkingBudget = 1024;
        else if (mode === 'medium') cfg.thinkingBudget = 8192;
        else if (mode === 'high') cfg.thinkingBudget = 24576;
        // auto: نترك الافتراضي للنموذج
        if (s.showThoughts) cfg.includeThoughts = true;
      }
    } else if (is3plus) {
      // نماذج 3+: مستويات تفكير نصية (thinkingLevel) — لا يمكن تعطيل التفكير فيها
      if (mode === 'low' || mode === 'medium' || mode === 'high') cfg.thinkingLevel = mode.toUpperCase();
      if (s.showThoughts) cfg.includeThoughts = true;
    } else {
      return null;
    }
    return Object.keys(cfg).length ? cfg : null;
  }

  function systemInstructionForMode(mode) {
    var user = (state.settings.systemPrompt || '').trim();
    var extra = (config.MODE_PROMPTS && config.MODE_PROMPTS[mode]) || '';
    if (user && extra) return user + '\n\n' + extra;
    return user || extra;
  }

  function toolsForMode(mode) {
    var tools = [];
    if (mode === 'search') tools.push({ google_search: {} });
    if (mode === 'code') tools.push({ code_execution: {} });
    if (state.settings.search && mode !== 'search') tools.push({ google_search: {} });
    // منع التكرار
    var seen = {};
    return tools.filter(function (t) {
      var k = Object.keys(t)[0];
      if (seen[k]) return false;
      seen[k] = true;
      return true;
    });
  }

  async function generateReply(chat, opts) {
    var options = opts || {};
    if (state.streaming || state.generating) return;
    var s = state.settings;
    var model = effectiveModel();
    if (!model) {
      showToast('اختر نموذجًا من الإعدادات أولًا', 'warn');
      return;
    }
    var key = activeApiKey();
    if (!key) {
      openKeyModal();
      return;
    }
    var mode = activeMode();

    var modelIndex = chat.messages.length;
    if (options.replaceMsgId) {
      var idx = chat.messages.findIndex(function (m) { return m.id === options.replaceMsgId; });
      if (idx >= 0) {
        chat.messages.splice(idx, 1);
        modelIndex = idx;
      }
    }

    var contents = buildHistory(chat, modelIndex);
    if (!contents.length || contents[contents.length - 1].role !== 'user') {
      showToast('لا توجد رسالة لإرسالها', 'warn');
      return;
    }

    var assistant = {
      id: uid(),
      role: 'model',
      text: '',
      thought: '',
      model: model,
      createdAt: Date.now(),
      status: 'streaming',
      grounding: null,
      usage: null,
      thoughtSignature: '',
      thinkingDowngraded: false,
      finishReason: '',
      images: [],
      codeOutputs: [],
      mode: mode,
    };
    chat.messages.splice(modelIndex, 0, assistant);
    touchChat(chat);
    persistChats();
    renderAll();

    var controller = new AbortController();
    state.streaming = { chatId: chat.id, msgId: assistant.id, controller: controller, index: modelIndex };
    updateSendButtons();

    var node = els.messages.querySelector('.msg[data-msg-id="' + cssEscape(assistant.id) + '"]');
    var stream = state.streaming;
    stream.node = node;
    state.thoughtToggled = false;

    var pendingRender = false;
    var lastRender = 0;
    var scheduleUpdate = function () {
      if (pendingRender) return;
      pendingRender = true;
      var interval = (config.LIMITS && config.LIMITS.STREAM_RENDER_INTERVAL_MS) || 80;
      var wait = Math.max(0, interval - (Date.now() - lastRender));
      var run = function () {
        pendingRender = false;
        lastRender = Date.now();
        if (!state.streaming || state.streaming.msgId !== assistant.id) return;
        updateStreamingNode(assistant, chat, modelIndex);
      };
      if (wait <= 0) window.requestAnimationFrame(run);
      else window.setTimeout(function () { window.requestAnimationFrame(run); }, wait);
    };

    var generationConfig = {
      temperature: s.temperature,
      maxOutputTokens: s.maxOutputTokens,
    };
    var thinkingConfig = buildThinkingConfig(model);
    if (thinkingConfig) generationConfig.thinkingConfig = thinkingConfig;

    var tools = toolsForMode(mode);
    var request = {
      model: model,
      contents: contents,
      systemInstruction: systemInstructionForMode(mode),
      generationConfig: generationConfig,
      tools: tools.length ? tools : undefined,
      stream: !!s.stream,
      signal: controller.signal,
      onUpdate: function (acc) {
        assistant.text = acc.text;
        assistant.thought = acc.thoughtText;
        assistant.grounding = acc.grounding;
        assistant.usage = acc.usage;
        assistant.thoughtSignature = acc.thoughtSignature || '';
        assistant.thinkingDowngraded = acc.thinkingDowngraded;
        assistant.toolsDowngraded = acc.toolsDowngraded;
        assistant.finishReason = acc.finishReason || '';
        if (acc.codeOutputs && acc.codeOutputs.length) assistant.codeOutputs = acc.codeOutputs.slice();
        scheduleUpdate();
      },
      onRetry: function (info) {
        var badge = node && node.querySelector('.status-badge.streaming');
        if (badge) badge.textContent = 'إعادة المحاولة بعد ' + Math.ceil(info.waitMs / 1000) + ' ث…';
      },
    };

    try {
      var result = await api.generate(key, request);
      assistant.text = result.text;
      assistant.thought = result.thoughtText;
      assistant.grounding = result.grounding && (result.grounding.sources.length || result.grounding.queries.length) ? result.grounding : null;
      assistant.usage = result.usage;
      assistant.thoughtSignature = result.thoughtSignature || '';
      assistant.thinkingDowngraded = result.thinkingDowngraded;
      assistant.toolsDowngraded = result.toolsDowngraded;
      assistant.finishReason = result.finishReason || '';
      if (result.codeOutputs && result.codeOutputs.length) assistant.codeOutputs = result.codeOutputs;
      if (result.images && result.images.length) {
        assistant.images = result.images.map(function (im) { return { data: im.data, mimeType: im.mimeType }; });
      }
      if (assistant.text || assistant.thought || assistant.images.length) {
        assistant.status = 'ok';
        if (result.finishReason === 'MAX_TOKENS' && assistant.text) {
          assistant.maxTokens = true;
        }
      } else if (result.blockReason) {
        assistant.status = 'blocked';
        assistant.errorText = blockReasonText(result.blockReason, result.blockMessage);
      } else if (result.finishReason === 'SAFETY' || result.finishReason === 'RECITATION' || result.finishReason === 'PROHIBITED_CONTENT') {
        assistant.status = 'blocked';
        assistant.errorText = blockReasonText(result.finishReason, '');
      } else {
        assistant.status = 'error';
        assistant.errorText = 'لم يُرجع النموذج أي نص. جرّب إعادة الصياغة أو إعادة المحاولة.';
      }
    } catch (e) {
      if (e && e.type === 'aborted') {
        assistant.status = assistant.text || assistant.thought ? 'stopped' : 'stopped';
        if (!assistant.text && !assistant.thought) assistant.errorText = '';
      } else if (e && (e.type === 'blocked' || e.type === 'maxtokens')) {
        if (e.type === 'blocked') {
          assistant.status = 'blocked';
          assistant.errorText = blockReasonText(e.code, e.message);
        } else {
          assistant.status = assistant.text ? 'ok' : 'error';
          assistant.maxTokens = true;
          if (!assistant.text) assistant.errorText = 'استهلك النموذج حد الرموز قبل أن يكتب ردًا. زِد «الحد الأقصى لرموز الإخراج» أو خفّض مستوى التفكير من الإعدادات.';
        }
      } else {
        assistant.status = 'error';
        assistant.errorText = api.describeError(e);
        assistant.errorRaw = e && e.message ? e.message : '';
      }
    } finally {
      state.streaming = null;
      controller = null;
      touchChat(chat);
      persistChats();
      updateStreamingNode(assistant, chat, modelIndex, true);
      updateHeader();
      renderChatList();
      updateSendButtons();
      scrollToBottom();
      if (els.input) els.input.focus();
    }
  }

  // ---------------------------------------------------------------------------
  // توليد الصور (Nano Banana) — طلب generateContent بلا بث، مع دعم تعديل صورة سابقة
  // ---------------------------------------------------------------------------

  function refImageFromChat(chat, uptoIndex) {
    // أحدث صورة مولَّدة قبل الرسالة الحالية (لتعديلها)، بحد أقصى صورتين مرجعيتين
    var refs = [];
    for (var i = uptoIndex - 1; i >= 0 && refs.length < 2; i--) {
      var m = chat.messages[i];
      if (!m || m.role !== 'model' || !Array.isArray(m.images)) continue;
      for (var j = 0; j < m.images.length && refs.length < 2; j++) {
        var im = m.images[j];
        if (im && im.data && /^image\//i.test(im.mimeType || '')) refs.push(im);
      }
    }
    return refs.reverse();
  }

  function buildImageContents(chat, uptoIndex) {
    // رسالة المستخدم الأخيرة + (اختياريًا) صور مرجعية للتعديل
    var userMsg = null;
    for (var i = uptoIndex - 1; i >= 0; i--) {
      if (chat.messages[i] && chat.messages[i].role === 'user' && chat.messages[i].text) {
        userMsg = chat.messages[i];
        break;
      }
    }
    if (!userMsg) return null;
    var parts = [{ text: userMsg.text }];
    var refs = refImageFromChat(chat, uptoIndex);
    refs.forEach(function (im) {
      parts.push({ inlineData: { mimeType: im.mimeType || 'image/png', data: im.data } });
    });
    return [{ role: 'user', parts: parts }];
  }

  function dataUrlToBytes(dataUrl) {
    var m = /^data:([^;]+);base64,(.*)$/.exec(dataUrl || '');
    if (!m) return null;
    return { mimeType: m[1], data: m[2] };
  }

  function triggerDownload(dataUrl, filename) {
    try {
      var a = document.createElement('a');
      a.href = dataUrl;
      a.download = filename;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      window.setTimeout(function () {
        if (a.parentNode) a.parentNode.removeChild(a);
      }, 100);
      return true;
    } catch (e) {
      return false;
    }
  }

  async function generateImageReply(chat, opts) {
    var options = opts || {};
    if (state.streaming || state.generating) return;
    var s = state.settings;
    var key = activeApiKey();
    if (!key) {
      openKeyModal();
      return;
    }
    var model = effectiveImageModel();

    var modelIndex = chat.messages.length;
    if (options.replaceMsgId) {
      var idx = chat.messages.findIndex(function (m) { return m.id === options.replaceMsgId; });
      if (idx >= 0) {
        chat.messages.splice(idx, 1);
        modelIndex = idx;
      }
    }
    var contents = buildImageContents(chat, modelIndex);
    if (!contents) {
      showToast('لا توجد رسالة لتحويلها إلى صورة', 'warn');
      return;
    }

    var count = Math.max(1, Math.min(config.LIMITS.IMAGE_COUNT_MAX, parseInt(s.imageCount, 10) || 1));
    if (options.count) count = Math.max(1, Math.min(config.LIMITS.IMAGE_COUNT_MAX, options.count));

    var assistant = {
      id: uid(),
      role: 'model',
      text: '',
      thought: '',
      model: model,
      createdAt: Date.now(),
      status: 'streaming',
      grounding: null,
      usage: null,
      thoughtSignature: '',
      finishReason: '',
      images: [],
      codeOutputs: [],
      mode: 'image',
    };
    chat.messages.splice(modelIndex, 0, assistant);
    touchChat(chat);
    persistChats();
    renderAll();

    var controller = new AbortController();
    state.generating = true;
    state.streaming = { chatId: chat.id, msgId: assistant.id, controller: controller, index: modelIndex, kind: 'image' };
    updateSendButtons();

    var node = els.messages.querySelector('.msg[data-msg-id="' + cssEscape(assistant.id) + '"]');
    if (state.streaming) state.streaming.node = node;
    if (node) {
      var badge = node.querySelector('.status-badge.streaming');
      if (badge) badge.textContent = 'يرسم الصورة… (' + formatNum(count) + ')';
      var ty = node.querySelector('.msg-body');
      if (ty) ty.innerHTML = '<div class="typing image-typing" aria-label="جارٍ رسم الصورة"><span></span><span></span><span></span></div>';
    }

    var generationConfig = {
      responseModalities: ['TEXT', 'IMAGE'],
      imageConfig: {
        aspectRatio: s.imageAspectRatio || '1:1',
        imageSize: s.imageSize || '1K',
      },
    };
    if (s.showThoughts) generationConfig.thinkingConfig = buildThinkingConfig(model) || { includeThoughts: true };

    var systemInstruction = systemInstructionForMode('image');
    var firstError = null;
    var done = 0;
    var usageTotal = null;

    var one = async function () {
      var request = {
        model: model,
        contents: contents,
        systemInstruction: systemInstruction,
        generationConfig: generationConfig,
        stream: false,
        signal: controller.signal,
      };
      var result = await api.generate(key, request);
      return result;
    };

    try {
      // طلبات متوازية (حتى 4) — أسرع من التتابع
      var tasks = [];
      for (var t = 0; t < count; t++) tasks.push(one());
      var settled = await Promise.allSettled(tasks);
      settled.forEach(function (r, i) {
        if (r.status === 'fulfilled') {
          var res = r.value;
          if (res.images && res.images.length) {
            res.images.forEach(function (im) {
              assistant.images.push({ data: im.data, mimeType: im.mimeType, thoughtSignature: im.thoughtSignature || '' });
            });
          }
          if (res.text && !assistant.text) assistant.text = res.text;
          if (res.thoughtText) assistant.thought += (assistant.thought ? '\n\n' : '') + res.thoughtText;
          if (res.thoughtSignature) assistant.thoughtSignature = res.thoughtSignature;
          if (res.grounding && (res.grounding.sources.length || res.grounding.queries.length)) assistant.grounding = res.grounding;
          if (res.usage) usageTotal = mergeUsage(usageTotal, res.usage);
          if (res.finishReason) assistant.finishReason = res.finishReason;
          if (res.blockReason && !assistant.images.length && !firstError) firstError = { type: 'blocked', code: res.blockReason, message: res.blockMessage };
          if (!res.images.length && !firstError && /^(IMAGE_SAFETY|SAFETY|PROHIBITED_CONTENT|RECITATION|BLOCKLIST|SPII)$/.test(res.finishReason || '')) {
            firstError = { type: 'blocked', code: res.finishReason === 'SAFETY' ? 'IMAGE_SAFETY' : res.finishReason };
          }
          done += 1;
          assistant.usage = usageTotal;
          // تحديث العدّاد في شارة الحالة مع كل صورة تصل
          if (state.streaming && state.streaming.msgId === assistant.id) {
            var liveNode = els.messages.querySelector('.msg[data-msg-id="' + cssEscape(assistant.id) + '"]');
            var liveBadge = liveNode && liveNode.querySelector('.status-badge.streaming');
            if (liveBadge) {
              liveBadge.textContent = assistant.images.length
                ? '🎨 ' + formatNum(assistant.images.length) + ' / ' + formatNum(count) + ' صورة…'
                : 'يرسم الصورة… (' + formatNum(count) + ')';
            }
          }
        } else {
          var err = r.reason;
          if (err && err.type === 'aborted') return;
          if (!firstError) firstError = err;
        }
      });

      assistant.usage = usageTotal;
      if (assistant.images.length) {
        assistant.status = 'ok';
        if (firstError && firstError.type === 'blocked') assistant.errorText = blockReasonText(firstError.code, firstError.message);
      } else if (firstError && firstError.type === 'blocked') {
        assistant.status = 'blocked';
        assistant.errorText = blockReasonText(firstError.code, firstError.message);
      } else {
        assistant.status = 'error';
        assistant.errorText = firstError ? api.describeError(firstError) : 'لم يُرجع النموذج أي صورة. جرّب وصفًا مختلفًا أو نموذج صور آخر من الإعدادات.';
        assistant.errorRaw = firstError && firstError.message ? firstError.message : '';
      }
    } catch (e) {
      if (e && e.type === 'aborted') {
        assistant.status = assistant.images.length ? 'stopped' : 'stopped';
      } else if (e && e.type === 'blocked') {
        assistant.status = 'blocked';
        assistant.errorText = blockReasonText(e.code, e.message);
      } else {
        assistant.status = 'error';
        assistant.errorText = api.describeError(e);
      }
    } finally {
      state.streaming = null;
      state.generating = false;
      controller = null;
      touchChat(chat);
      persistChats();
      updateStreamingNode(assistant, chat, modelIndex, true);
      updateHeader();
      renderChatList();
      updateSendButtons();
      scrollToBottom();
      if (els.input) els.input.focus();
    }
  }

  function mergeUsage(total, add) {
    if (!add) return total;
    var out = Object.assign({}, total || {});
    ['promptTokenCount', 'candidatesTokenCount', 'thoughtsTokenCount', 'totalTokenCount'].forEach(function (k) {
      if (typeof add[k] === 'number') out[k] = (out[k] || 0) + add[k];
    });
    return out;
  }

  function blockReasonText(reason, message) {
    var map = {
      SAFETY: 'أوقف النموذج الردّ لأسباب تتعلق بالسلامة.',
      PROHIBITED_CONTENT: 'أوقف النموذج الردّ لأنه محتوى محظور.',
      RECITATION: 'أوقف النموذج الردّ لتشابهه مع محتوى محمي بحقوق النشر.',
      BLOCKLIST: 'أوقف النموذج الردّ لاحتوائه على ألفاظ محظورة.',
      SPII: 'أوقف النموذج الردّ لاحتوائه على معلومات شخصية حساسة.',
      IMAGE_SAFETY: 'أوقف النموذج الردّ لأسباب تتعلق بسلامة المحتوى.',
      OTHER: 'أوقف النموذج الردّ دون توضيح السبب.',
      MAX_TOKENS: 'انتهى حد الرموز قبل اكتمال الرد.',
    };
    var base = map[reason] || 'تعذّر توليد رد لهذا الطلب.';
    if (reason === 'MAX_TOKENS' && /MAX_TOKENS|thought/i.test(message || '')) {
      return 'استهلك النموذج حد الرموز أثناء التفكير قبل أن يكتب ردًا. زِد «الحد الأقصى لرموز الإخراج» أو خفّض مستوى التفكير من الإعدادات. جرّب أيضًا إعادة المحاولة.';
    }
    if (message && message !== reason && message.length < 220) base += ' (' + message + ')';
    return base;
  }

  function cssEscape(value) {
    if (window.CSS && window.CSS.escape) return window.CSS.escape(value);
    return String(value).replace(/["\\]/g, '\\$&');
  }

  // تحديث عقدة الرسالة أثناء البث (أو بعد انتهائه)
  function updateStreamingNode(msg, chat, index, done) {
    var node = state.streaming && state.streaming.msgId === msg.id ? state.streaming.node : null;
    if (!node) node = els.messages.querySelector('.msg[data-msg-id="' + cssEscape(msg.id) + '"]');
    if (!node) return;

    var body = node.querySelector('.msg-body');
    var details = node.querySelector('.thought');
    var meta = node.querySelector('.msg-meta');

    if (msg.thought && details) {
      details.hidden = false;
      var count = details.querySelector('.thought-count');
      if (count) count.textContent = formatNum(msg.thought.length) + ' حرف';
      var tBody = details.querySelector('.thought-body');
      if (tBody) tBody.textContent = msg.thought;
      if (msg.status === 'streaming' && !msg.text && !state.thoughtToggled) details.open = true;
    }

    if (body) {
      if (msg.text) {
        var wasEmpty = !body.dataset.rendered;
        body.innerHTML = md.render(msg.text);
        body.dataset.rendered = '1';
        if (wasEmpty) {
          body.classList.add('grow-in');
          // عندما يبدأ الرد الفعلي بالوصول نطوي قسم الأفكار تلقائيًا (ما لم يفتحه المستخدم يدويًا)
          if (details && details.open && !state.thoughtToggled) details.open = false;
        }
      } else if (msg.status === 'streaming') {
        // مؤشر كتابة ثابت لا يُعاد إنشاؤه مع كل تحديث
        if (!body.querySelector('.typing')) {
          body.innerHTML = '<div class="typing" aria-label="جارٍ التفكير"><span></span><span></span><span></span></div>';
        }
      }
    }

    if (done) {
      if (meta) {
        var badge = meta.querySelector('.status-badge.streaming');
        if (badge) {
          if (msg.status === 'stopped') {
            badge.className = 'status-badge stopped';
            badge.textContent = 'متوقف';
          } else {
            badge.remove();
          }
        }
        if (msg.thinkingDowngraded && !meta.querySelector('.status-badge.subtle')) {
          meta.appendChild(el('span', { class: 'status-badge subtle', text: 'بدون إعدادات تفكير' }));
        }
        if (msg.toolsDowngraded && !meta.querySelector('.status-badge.tools')) {
          var tb = el('span', { class: 'status-badge subtle tools', text: 'بدون بحث Google' });
          meta.appendChild(tb);
        }
      }
      // نعيد بناء الرسالة كاملة لعرض المصادر والإحصاءات والأزرار والخطأ
      var fresh = buildMessageNode(chat, msg, index);
      if (node.parentNode) node.parentNode.replaceChild(fresh, node);
      if (state.streaming && state.streaming.msgId === msg.id) state.streaming.node = fresh;
      return;
    }

    // أثناء البث: حدّث زر الإيقاف/الإرسال والمصادر إن وُجدت مبكرًا
    var sources = node.querySelector('.sources');
    if (sources && msg.grounding && (msg.grounding.sources.length || msg.grounding.queries.length)) {
      // نتركها حتى الاكتمال لتجنّب إعادة البناء المتكرر
    }
    if (state.stickToBottom) {
      els.messages.scrollTop = els.messages.scrollHeight;
    }
  }

  function stopGeneration() {
    if (!state.streaming) return;
    try {
      state.streaming.controller.abort();
    } catch (e) {
      /* ignore */
    }
  }

  function retryMessage(msgId) {
    var chat = activeChat();
    if (!chat || state.streaming || state.generating) return;
    var target = chat.messages.find(function (m) { return m.id === msgId; });
    if (target && (target.mode === 'image' || (target.images && target.images.length))) {
      generateImageReply(chat, { replaceMsgId: msgId });
      return;
    }
    generateReply(chat, { replaceMsgId: msgId });
  }

  function regenerateLast(msgId) {
    var chat = activeChat();
    if (!chat || state.streaming || state.generating) return;
    var target = chat.messages.find(function (m) { return m.id === msgId; });
    if (!target) return;
    // يجب أن تكون آخر رسالة في المحادثة
    var last = chat.messages[chat.messages.length - 1];
    if (last !== target) {
      showToast('يمكن إعادة توليد آخر رد فقط', 'info');
      return;
    }
    if (target.mode === 'image' || (target.images && target.images.length) || isImageMode()) {
      generateImageReply(chat, { replaceMsgId: msgId });
      return;
    }
    generateReply(chat, { replaceMsgId: msgId });
  }

  // ---------------------------------------------------------------------------
  // النسخ
  // ---------------------------------------------------------------------------

  async function copyText(text, okMessage) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      showToast(okMessage || 'تم النسخ', 'ok', 1800);
    } catch (e) {
      showToast('تعذّر النسخ تلقائيًا — حدّد النص وانسخه يدويًا', 'warn');
    }
  }

  // ---------------------------------------------------------------------------
  // الشريط الجانبي (للجوال)
  // ---------------------------------------------------------------------------

  function openSidebar() {
    state.sidebarOpen = true;
    if (els.sidebar) els.sidebar.classList.add('open');
    if (els.sidebarBackdrop) els.sidebarBackdrop.hidden = false;
    document.body.classList.add('sidebar-open');
  }

  function closeSidebar() {
    state.sidebarOpen = false;
    if (els.sidebar) els.sidebar.classList.remove('open');
    if (els.sidebarBackdrop) els.sidebarBackdrop.hidden = true;
    document.body.classList.remove('sidebar-open');
  }

  // ---------------------------------------------------------------------------
  // ربط الأحداث
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // نافذة الوكيل (OpenCode) — أفضل وكيل برمجة مفتوح المصدر على GitHub
  // ---------------------------------------------------------------------------

  function installCommandsText(key) {
    var k = key || 'AQ.YOUR_GEMINI_API_KEY';
    var lines = [];
    lines.push('# 1) تثبيت OpenCode (أفضل وكيل برمجة مفتوح المصدر على GitHub — MIT)');
    lines.push('npm install -g @opencode/cli');
    lines.push('#    أو على macOS / Linux:');
    lines.push('curl -fsSL https://opencode.ai/v2/install | bash');
    lines.push('');
    lines.push('# 2) ربط مفتاح Gemini');
    lines.push('export GEMINI_API_KEY="' + k + '"');
    lines.push('');
    lines.push('# 3) داخل مشروعك: ابدأ الوكيل (ثم /connect لاختيار Google Gemini)');
    lines.push('cd your-project');
    lines.push('opencode');
    lines.push('');
    lines.push('# اختياري: وكيل جوجل الرسمي (يحتاج مفتاح API مدفوع):');
    lines.push('npm install -g @google/gemini-cli');
    lines.push('export GEMINI_API_KEY="' + k + '"');
    lines.push('gemini');
    return lines.join('\n');
  }

  function openAgentModal() {
    if (!els.agentModal) return;
    var a = config.AGENT;
    var key = activeApiKey();
    if (els.agentTitle) els.agentTitle.textContent = '🤖 أفضل وكيل برمجة على GitHub — ' + a.name;
    if (els.agentBody) {
      dom.clear(els.agentBody);
      var intro = el('p', { class: 'modal-lead' }, [
        a.description + ' يعمل في الطرفية (Terminal) داخل مشروعك: يقرأ الملفات، يكتب الكود، ينفّذ الأوامر، ويصلح الأخطاء — ويستخدم نماذج Gemini بمفتاحك.',
      ]);
      els.agentBody.appendChild(intro);
      els.agentBody.appendChild(el('div', { class: 'agent-badges' }, [
        el('span', { class: 'agent-badge', text: '⭐ ' + a.stars + ' نجمة' }),
        el('span', { class: 'agent-badge', text: '⚖️ ' + a.license }),
        el('a', { class: 'agent-badge link', href: a.repo, target: '_blank', rel: 'noopener noreferrer', text: 'GitHub ↗' }),
        el('a', { class: 'agent-badge link', href: a.site, target: '_blank', rel: 'noopener noreferrer', text: 'الموقع ↗' }),
      ]));
      els.agentBody.appendChild(el('h3', { class: 'set-title', text: 'أوامر التثبيت (انسخ والصق في الطرفية)' }));
      var pre = el('pre', { class: 'agent-commands' });
      pre.appendChild(el('code', { text: installCommandsText(key) }));
      els.agentBody.appendChild(pre);
      els.agentBody.appendChild(el('p', { class: 'field-note' }, [
        'ملاحظة: OpenCode هو الأعلى نجومًا (يتجاوز 213 ألف نجمة على GitHub) ويدعم أكثر من 75 مزوّد نماذج. بديل جوجل الرسمي: Gemini CLI (مفتوح المصدر، Apache-2.0) ويعمل بمفاتيح API المدفوعة أو Code Assist.',
      ]));
    }
    openModal(els.agentModal);
  }

  function bindEvents() {
    // نموذج الإرسال
    if (els.composerForm) els.composerForm.addEventListener('submit', handleSubmit);
    if (els.input) {
      els.input.addEventListener('input', function () {
        autosizeInput();
        updateSendButtons();
      });
      els.input.addEventListener('keydown', function (ev) {
        if (ev.key === keys.ENTER && !ev.shiftKey && !ev.isComposing && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
          if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return; // على الجوال: Enter سطر جديد
          ev.preventDefault();
          handleSubmit();
        }
      });
    }
    if (els.stopBtn) els.stopBtn.addEventListener('click', stopGeneration);

    // وضع التبويبات: محادثة / بحث / برمجة / صور
    if (els.modeTabs) {
      els.modeTabs.addEventListener('click', function (ev) {
        var tab = ev.target.closest ? ev.target.closest('.mode-tab') : null;
        if (!tab || state.streaming || state.generating) return;
        setMode(tab.getAttribute('data-mode'));
      });
    }
    // خيارات الصور
    if (els.imgRatio) {
      els.imgRatio.addEventListener('change', function () {
        setSetting('imageAspectRatio', els.imgRatio.value);
        updateHeader();
      });
    }
    if (els.imgSize) {
      els.imgSize.addEventListener('change', function () {
        setSetting('imageSize', els.imgSize.value);
        updateHeader();
      });
    }
    if (els.imgCount) {
      els.imgCount.addEventListener('change', function () {
        setSetting('imageCount', Math.max(1, Math.min(4, parseInt(els.imgCount.value, 10) || 1)));
        updateHeader();
      });
    }
    // نافذة الوكيل (OpenCode)
    if (els.agentBtn) els.agentBtn.addEventListener('click', openAgentModal);
    if (els.agentClose) els.agentClose.addEventListener('click', function () { closeModal(els.agentModal); });
    if (els.agentCopy) {
      els.agentCopy.addEventListener('click', function () {
        var key = activeApiKey();
        copyText(installCommandsText(key), 'تم نسخ أوامر التثبيت');
      });
    }
    if (els.agentKey) {
      els.agentKey.addEventListener('click', function () {
        closeModal(els.agentModal);
        openKeyModal();
      });
    }

    // البحث في الواجهة
    if (els.searchToggle) {
      els.searchToggle.addEventListener('click', function () {
        if (activeMode() === 'search') {
          // في وضع البحث: إيقافه يعيدك إلى وضع المحادثة
          setMode('chat');
          showToast('تم إيقاف وضع البحث — عدنا إلى المحادثة', 'info', 2200);
          return;
        }
        setSetting('search', !state.settings.search);
        applySettingsToUI();
        applyModeUI();
        showToast(state.settings.search ? 'تم تفعيل البحث في Google — سيردّ Gemini بعد البحث في الويب' : 'تم إيقاف البحث في Google', 'info', 2200);
      });
    }

    // أزرار الشريط الجانبي
    if (els.menuBtn) els.menuBtn.addEventListener('click', openSidebar);
    if (els.sidebarClose) els.sidebarClose.addEventListener('click', closeSidebar);
    if (els.sidebarBackdrop) els.sidebarBackdrop.addEventListener('click', closeSidebar);
    if (els.newChat) els.newChat.addEventListener('click', newChat);
    if (els.clearChatBtn) els.clearChatBtn.addEventListener('click', clearAllChats);
    if (els.keyBtn) els.keyBtn.addEventListener('click', openKeyModal);
    if (els.modelBtn) els.modelBtn.addEventListener('click', openSettingsModal);

    // الرسائل: تفويض الأحداث (نسخ / إعادة توليد / إعادة محاولة)
    if (els.messages) {
      els.messages.addEventListener('click', function (ev) {
        var copyBtn = ev.target.closest ? ev.target.closest('.copybtn') : null;
        if (copyBtn) {
          var raw = md.safeDecode(copyBtn.getAttribute('data-copy') || '');
          copyText(raw, 'تم نسخ الكود');
          var label = copyBtn.querySelector('.copy-label');
          if (label) {
            label.textContent = 'تم ✓';
            window.setTimeout(function () { label.textContent = 'نسخ'; }, 1400);
          }
          return;
        }
        var actionBtn = ev.target.closest ? ev.target.closest('[data-action]') : null;
        if (!actionBtn) return;
        var action = actionBtn.getAttribute('data-action');
        var msgId = actionBtn.getAttribute('data-msg-id');
        var chat = activeChat();
        if (action === 'copy-msg' && chat) {
          var msg = chat.messages.find(function (m) { return m.id === msgId; });
          if (msg) copyText(msg.text || '', 'تم نسخ الرد');
        } else if (action === 'regenerate' && msgId) {
          regenerateLast(msgId);
        } else if (action === 'retry' && msgId) {
          retryMessage(msgId);
        } else if (action === 'open-key') {
          openKeyModal();
        } else if (action === 'download-img' && chat) {
          var dmsg = chat.messages.find(function (m) { return m.id === msgId; });
          var di = parseInt(actionBtn.getAttribute('data-idx') || '0', 10) || 0;
          var dim = dmsg && dmsg.images ? dmsg.images[di] : null;
          if (dim && dim.data) {
            var ext = /\.jpe?g/i.test(dim.mimeType || '') ? 'jpg' : /\.webp/i.test(dim.mimeType || '') ? 'webp' : 'png';
            triggerDownload('data:' + (dim.mimeType || 'image/png') + ';base64,' + dim.data, 'gemini-image-' + (di + 1) + '.' + ext);
          }
        } else if (action === 'download-all-imgs' && chat) {
          var amsg = chat.messages.find(function (m) { return m.id === msgId; });
          if (amsg && amsg.images) {
            amsg.images.forEach(function (im, i) {
              if (!im || !im.data) return;
              var ext2 = /\.jpe?g/i.test(im.mimeType || '') ? 'jpg' : /\.webp/i.test(im.mimeType || '') ? 'webp' : 'png';
              window.setTimeout(function () {
                triggerDownload('data:' + (im.mimeType || 'image/png') + ';base64,' + im.data, 'gemini-image-' + (i + 1) + '.' + ext2);
              }, i * 350);
            });
          }
        } else if (action === 'edit-img' && chat) {
          var emsg = chat.messages.find(function (m) { return m.id === msgId; });
          var ei = parseInt(actionBtn.getAttribute('data-idx') || '0', 10) || 0;
          if (emsg && emsg.images && emsg.images[ei]) {
            // نجعل هذه الصورة هي المرجع الوحيد: نُبقيها كأحدث صورة قبل الرسالة التالية
            // (refImageFromChat يأخذ أحدث الصور تلقائيًا، لذا يكفي التركيز على حقل الإدخال)
            if (els.input) {
              els.input.value = '';
              els.input.placeholder = 'اكتب التعديل المطلوب على الصورة (مثال: اجعل السماء ليلية وأضف نجوماً)…';
              els.input.focus();
            }
            showToast('اكتب التعديل المطلوب وسيُرسل مع الصورة المرجعية', 'info', 2600);
          }
        } else if (action === 'regen-image') {
          var lastU = null;
          if (chat) {
            for (var z = chat.messages.length - 1; z >= 0; z--) {
              if (chat.messages[z].role === 'user') { lastU = chat.messages[z]; break; }
            }
          }
          if (lastU) submitText(lastU.text);
        } else if (action === 'continue-code') {
          if (els.input) {
            els.input.value = 'أكمل الكود السابق أو حسّنه: أضف معالجة الأخطاء والحالات الحدّية، مع الحفاظ على الكود كاملًا.';
            els.input.focus();
            updateSendButtons();
          }
        }
      });
      // تتبّع التمرير
      els.messages.addEventListener('scroll', function () {
        state.stickToBottom = isNearBottom();
        updateScrollButton();
      }, { passive: true });
    }
    if (els.scrollBottom) {
      els.scrollBottom.addEventListener('click', function () {
        scrollToBottom(true);
      });
    }

    // أفكار النموذج: تذكّر أن المستخدم فتحها/أغلقها يدويًا أثناء البث
    if (els.messages) {
      els.messages.addEventListener('toggle', function (ev) {
        var t = ev.target;
        if (t && t.classList && t.classList.contains('thought') && state.streaming) {
          state.thoughtToggled = true;
        }
      }, true);
    }

    // نافذة المفتاح
    if (els.keyClose) els.keyClose.addEventListener('click', function () { closeModal(els.keyModal); });
    if (els.keyCancel) els.keyCancel.addEventListener('click', function () { closeModal(els.keyModal); });
    if (els.keySave) els.keySave.addEventListener('click', saveKeyFromModal);
    if (els.keyTest) {
      els.keyTest.addEventListener('click', async function () {
        var key = (els.keyInput.value || '').trim();
        var problem = basicKeyCheck(key);
        if (problem) {
          setKeyMessage(problem, 'error');
          return;
        }
        els.keyTest.disabled = true;
        setKeyMessage('جارٍ اختبار المفتاح…', 'info');
        try {
          var models = await api.listModels(key);
          setKeyMessage('✅ المفتاح يعمل — ' + models.length + ' نموذجًا متاحًا. اضغط «حفظ وتفعيل».', 'ok');
        } catch (e) {
          setKeyMessage(api.describeError(e), 'error');
        } finally {
          els.keyTest.disabled = false;
        }
      });
    }
    if (els.keyDelete) els.keyDelete.addEventListener('click', deleteKey);
    if (els.keyEye) {
      els.keyEye.addEventListener('click', function () {
        var showing = els.keyInput.type === 'text';
        els.keyInput.type = showing ? 'password' : 'text';
        els.keyEye.textContent = showing ? 'إظهار' : 'إخفاء';
      });
    }
    if (els.keyInput) {
      els.keyInput.addEventListener('keydown', function (ev) {
        if (ev.key === keys.ENTER) {
          ev.preventDefault();
          saveKeyFromModal();
        }
      });
    }
    // نافذة الإعدادات
    if (els.settingsClose) els.settingsClose.addEventListener('click', function () { closeModal(els.settingsModal); });
    if (els.settingsCancel) els.settingsCancel.addEventListener('click', function () { closeModal(els.settingsModal); });
    if (els.settingsSave) {
      els.settingsSave.addEventListener('click', function () {
        var next = collectSettingsFromForm();
        if (next.useCustomModel) {
          if (!next.customModel) {
            showToast('اكتب معرّف النموذج المخصص أولًا', 'warn');
            return;
          }
          next.model = api.cleanModelId(next.customModel);
        }
        state.settings = next;
        store.saveSettings(state.settings);
        applySettingsToUI();
        populateModelSelect();
        applyModeUI();
        updateHeader();
        closeModal(els.settingsModal);
        showToast('تم حفظ الإعدادات', 'ok');
      });
    }
    if (els.settingsReset) {
      els.settingsReset.addEventListener('click', function () {
        var keepModel = state.settings.model;
        state.settings = Object.assign({}, config.DEFAULT_SETTINGS, { model: keepModel });
        store.saveSettings(state.settings);
        applySettingsToUI();
        populateModelSelect();
        applyModeUI();
        showToast('تمت استعادة الإعدادات الافتراضية', 'ok');
      });
    }
    if (els.refreshModels) {
      els.refreshModels.addEventListener('click', async function () {
        if (!activeApiKey()) {
          closeModal(els.settingsModal);
          openKeyModal();
          return;
        }
        els.refreshModels.disabled = true;
        var ok = await refreshModels({ silent: true });
        els.refreshModels.disabled = false;
        populateModelSelect();
        if (ok) showToast('تم تحديث قائمة النماذج (' + state.models.length + ')', 'ok');
        else showToast(state.modelsError || 'تعذّر تحديث القائمة', 'error', 5000);
      });
    }
    if (els.settingsForm) els.settingsForm.addEventListener('submit', function (ev) { ev.preventDefault(); });
    if (els.setTemp) {
      els.setTemp.addEventListener('input', function () {
        els.setTempVal.textContent = formatTemp(els.setTemp.value);
      });
    }
    if (els.setUseCustom) els.setUseCustom.addEventListener('change', toggleCustomRow);
    if (els.useCustomModel) els.useCustomModel.addEventListener('change', toggleCustomRow);

    // نافذة التأكيد
    if (els.confirmOk) els.confirmOk.addEventListener('click', function () { resolveConfirm(true); });
    if (els.confirmCancel) els.confirmCancel.addEventListener('click', function () { resolveConfirm(false); });
    if (els.confirmClose) els.confirmClose.addEventListener('click', function () { resolveConfirm(false); });

    // إغلاق النوافذ بالنقر على الخلفية
    [els.keyModal, els.settingsModal, els.confirmModal].forEach(function (modal) {
      if (!modal) return;
      modal.addEventListener('mousedown', function (ev) {
        if (ev.target === modal) {
          if (modal === els.confirmModal) resolveConfirm(false);
          else closeModal(modal);
        }
      });
    });

    // مفاتيح عامة
    document.addEventListener('keydown', function (ev) {
      if (ev.key === keys.ESC) {
        if (els.confirmModal && els.confirmModal.classList.contains('open')) {
          resolveConfirm(false);
          return;
        }
        var open = document.querySelector('.modal.open');
        if (open) {
          closeModal(open);
          return;
        }
        if (state.sidebarOpen) closeSidebar();
      }
      // Ctrl/Cmd+K: تركيز حقل الإدخال
      if ((ev.ctrlKey || ev.metaKey) && (ev.key === keys.K || ev.key === 'K')) {
        ev.preventDefault();
        if (els.input) els.input.focus();
      }
    });

    // عند العودة إلى التبويب
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && els.input) autosizeInput();
    });

    window.addEventListener('resize', function () {
      autosizeInput();
      updateScrollButton();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
