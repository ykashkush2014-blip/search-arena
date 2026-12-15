/**
 * تبديل المظهر (فاتح / داكن) — يُحفظ في المتصفح.
 */
(function () {
  'use strict';

  var G = (window.GeminiStudio = window.GeminiStudio || {});
  var STORAGE_KEY = 'gemini_studio_theme';

  function currentTheme() {
    var attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'dark' || attr === 'light') return attr;
    var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    return prefersDark ? 'dark' : 'light';
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0b1020' : '#4f46e5');
    var btn = document.getElementById('theme-btn');
    if (btn) {
      btn.textContent = theme === 'dark' ? '☀️' : '🌙';
      btn.setAttribute('aria-label', theme === 'dark' ? 'تبديل المظهر إلى الفاتح' : 'تبديل المظهر إلى الداكن');
      btn.title = theme === 'dark' ? 'المظهر الفاتح' : 'المظهر الداكن';
    }
  }

  function init() {
    applyTheme(currentTheme());
    var btn = document.getElementById('theme-btn');
    if (btn) {
      btn.addEventListener('click', function () {
        var next = currentTheme() === 'dark' ? 'light' : 'dark';
        try {
          window.localStorage.setItem(STORAGE_KEY, next);
        } catch (e) {
          /* ignore */
        }
        applyTheme(next);
      });
    }
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      var listener = function (ev) {
        // نتابع تفضيل النظام فقط إذا لم يختر المستخدم يدويًا
        try {
          if (!window.localStorage.getItem(STORAGE_KEY)) applyTheme(ev.matches ? 'dark' : 'light');
        } catch (e) {
          /* ignore */
        }
      };
      if (mq.addEventListener) mq.addEventListener('change', listener);
      else if (mq.addListener) mq.addListener(listener);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  G.theme = { currentTheme: currentTheme, applyTheme: applyTheme };
})();
