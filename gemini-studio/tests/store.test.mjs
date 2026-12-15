import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDom, loadScripts } from './helpers.mjs';

function setup() {
  const env = makeDom();
  loadScripts(env.window, ['js/config.js', 'js/dom.js', 'js/store.js']);
  return { ...env, store: env.window.GeminiStudio.store, G: env.window.GeminiStudio };
}

test('settings: يُرجع القيم الافتراضية ثم يحفظ ويلتزم بالحدود', () => {
  const { store } = setup();
  const defaults = store.getSettings();
  assert.equal(defaults.temperature, 1.0);
  assert.equal(defaults.maxOutputTokens, 8192);
  assert.equal(defaults.thinkingMode, 'auto');
  assert.equal(defaults.stream, true);

  store.saveSettings({ ...defaults, temperature: 99, maxOutputTokens: 5, thinkingMode: 'weird', stream: false });
  const loaded = store.getSettings();
  assert.equal(loaded.temperature, 2, 'درجة الحرارة تُقصّ عند 2');
  assert.equal(loaded.maxOutputTokens, 256, 'حد الرموز يُقصّ عند 256');
  assert.equal(loaded.thinkingMode, 'auto', 'قيمة تفكير غير صالحة تعود للافتراضي');
  assert.equal(loaded.stream, false);
});

test('apiKey: حفظ وقراءة وحذف', () => {
  const { store } = setup();
  assert.equal(store.getApiKey(), '');
  assert.equal(store.setApiKey('  AIzaABC123  '), true);
  assert.equal(store.getApiKey(), 'AIzaABC123');
  store.clearApiKey();
  assert.equal(store.getApiKey(), '');
  // إرسال سلسلة فارغة يحذف المفتاح
  store.setApiKey('AIzaXYZ');
  store.setApiKey('');
  assert.equal(store.getApiKey(), '');
});

test('chats: حفظ واسترجاع المحادثات', () => {
  const { store } = setup();
  assert.equal(store.getChats().length, 0);
  const chats = [{ id: 'a', title: 'تجربة', messages: [{ role: 'user', text: 'مرحبا' }] }];
  store.saveChats(chats);
  const loaded = store.getChats();
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].title, 'تجربة');
});

test('chats: JSON تالف في التخزين لا يكسر التطبيق', () => {
  const { store, window } = setup();
  window.localStorage.setItem('gemini_studio_chats', '{not json!!');
  assert.equal(store.getChats().length, 0);
  window.localStorage.setItem('gemini_studio_settings', 'null');
  assert.equal(store.getSettings().temperature, 1.0);
});

test('الصلابة: تعطيل localStorage بالكامل يعمل عبر الذاكرة', () => {
  const env = makeDom();
  Object.defineProperty(env.window, 'localStorage', {
    get() {
      throw new Error('SecurityError: localStorage disabled');
    },
  });
  loadScripts(env.window, ['js/config.js', 'js/dom.js', 'js/store.js']);
  const store = env.window.GeminiStudio.store;
  assert.equal(store.available, false);
  assert.equal(store.setApiKey('AIzaMEM'), false);
  assert.equal(store.getApiKey(), 'AIzaMEM');
  store.saveSettings({ ...store.getSettings(), temperature: 0.5 });
  assert.equal(store.getSettings().temperature, 0.5);
  store.saveChats([{ id: 'm', title: 'ذاكرة', messages: [] }]);
  assert.equal(store.getChats().length, 1);
});
