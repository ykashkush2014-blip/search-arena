/**
 * تخزين محلي آمن (localStorage) مع حماية من الأخطاء
 * (وضع التصفح الخاص، امتلاء المساحة، تعطيل التخزين...).
 */
(function () {
  'use strict';

  var G = (window.GeminiStudio = window.GeminiStudio || {});
  var STORAGE = G.config.STORAGE;

  var memory = {};
  var available = (function () {
    try {
      var k = '__gs_test__';
      window.localStorage.setItem(k, '1');
      window.localStorage.removeItem(k);
      return true;
    } catch (e) {
      return false;
    }
  })();

  function readRaw(key) {
    if (available) {
      try {
        return window.localStorage.getItem(key);
      } catch (e) {
        /* fallthrough */
      }
    }
    return Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : null;
  }

  function writeRaw(key, value) {
    memory[key] = value;
    if (available) {
      try {
        window.localStorage.setItem(key, value);
        return true;
      } catch (e) {
        return false;
      }
    }
    return false;
  }

  function removeRaw(key) {
    delete memory[key];
    if (available) {
      try {
        window.localStorage.removeItem(key);
      } catch (e) {
        /* ignore */
      }
    }
  }

  function readJSON(key, fallback) {
    var raw = readRaw(key);
    if (!raw) return fallback;
    try {
      var parsed = JSON.parse(raw);
      return parsed === null || parsed === undefined ? fallback : parsed;
    } catch (e) {
      return fallback;
    }
  }

  function embeddedKey() {
    var k = G.config && G.config.EMBEDDED_API_KEY ? String(G.config.EMBEDDED_API_KEY).trim() : '';
    return k;
  }

  G.store = {
    available: available,

    // ---- المفتاح ----
    // الأولوية: مفتاح المستخدم المحفوظ في المتصفح، ثم المفتاح المضمَّن في النسخة (إن وُجد).
    getApiKey: function () {
      var v = readRaw(STORAGE.KEY);
      if (v && String(v).trim()) return String(v).trim();
      return embeddedKey();
    },
    // مصدر المفتاح الفعّال: 'user' (أدخله المستخدم) أو 'embedded' (مضمَّن في الملف) أو '' (لا يوجد)
    getKeySource: function () {
      var v = readRaw(STORAGE.KEY);
      if (v && String(v).trim()) return 'user';
      return embeddedKey() ? 'embedded' : '';
    },
    getUserApiKey: function () {
      var v = readRaw(STORAGE.KEY);
      return v ? String(v).trim() : '';
    },
    hasEmbeddedKey: function () {
      return !!embeddedKey();
    },
    setApiKey: function (key) {
      var k = String(key || '').trim();
      if (!k) {
        removeRaw(STORAGE.KEY);
        return true;
      }
      return writeRaw(STORAGE.KEY, k);
    },
    clearApiKey: function () {
      removeRaw(STORAGE.KEY);
    },

    // ---- الإعدادات ----
    getSettings: function () {
      var saved = readJSON(STORAGE.SETTINGS, {});
      var out = {};
      var defaults = G.config.DEFAULT_SETTINGS;
      Object.keys(defaults).forEach(function (k) {
        out[k] =
          saved && Object.prototype.hasOwnProperty.call(saved, k) && saved[k] !== undefined && saved[k] !== null
            ? saved[k]
            : defaults[k];
      });
      // تنظيف الأنواع
      out.temperature = clamp(Number(out.temperature), G.config.LIMITS.TEMPERATURE_MIN, G.config.LIMITS.TEMPERATURE_MAX, defaults.temperature);
      out.maxOutputTokens = Math.round(clamp(Number(out.maxOutputTokens), G.config.LIMITS.TOKENS_MIN, G.config.LIMITS.TOKENS_MAX, defaults.maxOutputTokens));
      out.showThoughts = !!out.showThoughts;
      out.stream = !!out.stream;
      out.search = !!out.search;
      out.useCustomModel = !!out.useCustomModel;
      out.systemPrompt = typeof out.systemPrompt === 'string' ? out.systemPrompt : '';
      out.model = typeof out.model === 'string' ? out.model : '';
      out.customModel = typeof out.customModel === 'string' ? out.customModel : '';
      out.thinkingMode = ['auto', 'off', 'low', 'medium', 'high'].indexOf(out.thinkingMode) >= 0 ? out.thinkingMode : 'auto';
      out.mode = ['chat', 'search', 'code', 'image'].indexOf(out.mode) >= 0 ? out.mode : 'chat';
      out.imageModel = typeof out.imageModel === 'string' ? out.imageModel : '';
      out.imageAspectRatio = G.config.IMAGE_ASPECT_RATIOS.indexOf(out.imageAspectRatio) >= 0 ? out.imageAspectRatio : '1:1';
      out.imageSize = G.config.IMAGE_SIZES.indexOf(out.imageSize) >= 0 ? out.imageSize : '1K';
      out.imageCount = Math.round(clamp(Number(out.imageCount), G.config.LIMITS.IMAGE_COUNT_MIN, G.config.LIMITS.IMAGE_COUNT_MAX, 1));
      return out;
    },
    saveSettings: function (settings) {
      return writeRaw(STORAGE.SETTINGS, JSON.stringify(settings));
    },

    // ---- المحادثات ----
    getChats: function () {
      var chats = readJSON(STORAGE.CHATS, []);
      return Array.isArray(chats) ? chats : [];
    },
    saveChats: function (chats) {
      var ok = writeRaw(STORAGE.CHATS, JSON.stringify(chats));
      if (!ok) {
        // إعادة المحاولة بعد تقليم أقدم المحادثات (لتجنّب امتلاء المساحة)
        var trimmed = chats.slice();
        while (trimmed.length > 1 && !writeRaw(STORAGE.CHATS, JSON.stringify(trimmed))) {
          trimmed = trimmed.slice(0, Math.ceil(trimmed.length / 2));
        }
      }
      return ok;
    },
    getActiveChatId: function () {
      return readRaw(STORAGE.ACTIVE) || '';
    },
    setActiveChatId: function (id) {
      if (id) writeRaw(STORAGE.ACTIVE, id);
      else removeRaw(STORAGE.ACTIVE);
    },
  };

  function clamp(n, min, max, fallback) {
    if (!isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }
})();
