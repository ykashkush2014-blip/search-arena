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
      MODELS_CACHE: 'gemini_studio_models_cache',
    },
    MODELS_CACHE_TTL_MS: 10 * 60 * 1000,
    // النموذج الوحيد في التطبيق: Gemini 3.8 Flash — لكل الأوضاع (محادثة، بحث، برمجة، صور)
    LOCKED_MODEL: 'gemini-3.8-flash',
    MODEL_NAME: 'Gemini 3.8 Flash',
    FALLBACK_MODELS: [{ id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' }],
    // نماذج الصور: لا نماذج أخرى — التوليد يكون بـ gemini-3.8-flash
    IMAGE_MODEL_PREFERENCE: ['gemini-3.8-flash'],
    // نماذج غير مدعومة في هذا التطبيق (نموذج واحد فقط)
    IMAGE_MODEL_FALLBACKS: [],
    // الأوضاع المتخصصة (الوضع النشط يُحفظ في الإعدادات)
    MODES: {
      chat: { label: 'محادثة', icon: '💬' },
      search: { label: 'بحث Google', icon: '🔎' },
      code: { label: 'برمجة', icon: '💻' },
      image: { label: 'صور', icon: '🎨' },
    },
    // تعليمات النظام المضافة لكل وضع متخصص (تُدمج مع تعليمات المستخدم)
    MODE_PROMPTS: {
      search:
        'أنت مساعد بحثي دقيق. ابحث في Google قبل الإجابة عن أي سؤال يحتاج معلومات حديثة أو وقائع، واعتمد على نتائج البحث، واذكر المصادر بروابطها عند الاقتباس. إذا لم تجد معلومة موثوقة فقل ذلك بوضوح ولا تخترع.',
      code:
        [
          'أنت مهندس برمجيات خبير ومحترف. اتبع هذه القواعد بدقة في كل رد:',
          '1) أجب دائمًا بكود كامل قابل للتشغيل داخل كتل Markdown مع تحديد اللغة (مثال: ```python) — لا تختصر الكود بـ "..." أو "// بقية الكود" أبدًا.',
          '2) قبل الكود: جملة قصيرة تشرح الخطة. بعد الكود: شرح موجز بنقاط (المتطلبات، طريقة التشغيل، أي افتراضات).',
          '3) استخدم أداة تنفيذ الكود (code_execution) لتشغيل الكود واختباره فعليًا بمدخلات واقعية. إن ظهر خطأ في المخرجات فأصلح الكود وأعد التشغيل حتى ينجح قبل أن تعرض الحل النهائي.',
          '4) اكتب اختبارات أو أمثلة استخدام قصيرة مع الكود عندما يكون ذلك مفيدًا.',
          '5) اذكر أسماء الملفات في تعليق أعلى كل كتلة كود عند تعدد الملفات.',
          '6) غطّ الحالات الحدّية ومعالجة الأخطاء. إن كان الطلب غامضًا فاختر الخيارات الأكثر شيوعًا واذكرها.',
          '7) استخدم أحدث الإصدارات المستقرة للمكتبات وتجنّب الدوال المهجورة. عند تعديل كود موجود احتفظ بأسلوبه وسمّ التغييرات.',
          '8) اكتب بأسلوب مهندس محترف: أسماء واضحة، دوال صغيرة، تعليقات مفيدة فقط حيث تلزم.',
        ].join('\n'),
      image:
        'أنت خبير في صياغة أوامر توليد الصور (Prompt Engineering). حوّل طلب المستخدم إلى وصف بصري غني واحترافي (الموضوع، الأسلوب، الإضاءة، التكوين، التفاصيل، الجودة) ثم ولّد الصورة. عند التعديل على صورة سابقة التزم بالحفاظ على العناصر غير المطلوب تغييرها.',
    },
    IMAGE_ASPECT_RATIOS: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '4:5', '5:4', '21:9'],
    IMAGE_SIZES: ['1K', '2K', '4K'],
    AGENT: {
      name: 'OpenCode',
      repo: 'https://github.com/sst/opencode',
      site: 'https://opencode.ai',
      stars: '213k+',
      license: 'MIT',
      description: 'أفضل وكيل برمجة مفتوح المصدر على GitHub (الأكثر نجومًا: +213 ألف نجمة، رخصة MIT) — يعمل في الطرفية مع أي نموذج بما فيها Gemini عبر مفتاح API.',
    },
    DEFAULT_SETTINGS: {
      model: '',
      systemPrompt: '',
      temperature: 1.0,
      maxOutputTokens: 8192,
      thinkingMode: 'auto', // auto | off | low | medium | high
      showThoughts: true,
      stream: true,
      search: false,
      mode: 'chat', // chat | search | code | image
      imageAspectRatio: '1:1',
      imageSize: '1K',
      imageCount: 1, // 1..4 (طلبات متوازية)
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
      IMAGE_COUNT_MIN: 1,
      IMAGE_COUNT_MAX: 4,
      STREAM_RENDER_INTERVAL_MS: 90,
      IMAGE_STORE_MAX_CHARS: 900000,
    },
  };
})();
