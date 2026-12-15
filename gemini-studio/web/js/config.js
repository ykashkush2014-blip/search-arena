/**
 * ثوابت وإعدادات التطبيق — استوديو Gemini
 * لا يحتوي هذا الملف على أي مفاتيح؛ مفتاح المستخدم يُخزَّن في متصفحه فقط.
 */
(function () {
  'use strict';

  var G = (window.GeminiStudio = window.GeminiStudio || {});

  G.config = {
    APP_NAME: 'استوديو Gemini',
    APP_VERSION: '1.0.0',
    // مفتاح مضمَّن اختياري — يُملأ تلقائيًا بأمر `npm run build:single` (من ملف .api-key أو متغير البيئة GEMINI_API_KEY)
    // ويُكتب داخل ملف واحد مستقل عند البناء. لا تضع مفتاحًا هنا يدويًا.
    EMBEDDED_API_KEY: '',
    API_ORIGIN: 'https://generativelanguage.googleapis.com',
    API_VERSION: 'v1beta',
    MODELS_ENDPOINT: 'https://generativelanguage.googleapis.com/v1beta/models',
    STORAGE: {
      KEY: 'gemini_studio_api_key',
      SETTINGS: 'gemini_studio_settings',
      CHATS: 'gemini_studio_chats',
      ACTIVE: 'gemini_studio_active_chat',
    },
    FALLBACK_MODELS: [
      { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' },
      { id: 'gemini-3.6-flash', name: 'Gemini 3.6 Flash' },
      { id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro' },
    ],
    DEFAULT_SETTINGS: {
      model: '',
      systemPrompt: '',
      temperature: 1.0,
      maxOutputTokens: 8192,
      thinkingMode: 'auto', // auto | off | low | medium | high
      showThoughts: true,
      stream: true,
      search: false,
      useCustomModel: false,
      customModel: '',
    },
    LIMITS: {
      TEMPERATURE_MIN: 0,
      TEMPERATURE_MAX: 2,
      TOKENS_MIN: 256,
      TOKENS_MAX: 65536,
      MAX_HISTORY_CHARS: 6000,
      RETRY_MAX_WAIT_MS: 20000,
      STREAM_IDLE_TIMEOUT_MS: 180000,
      REQUEST_TIMEOUT_MS: 240000,
    },
  };
})();
