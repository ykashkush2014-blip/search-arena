// أدوات مشتركة لاختبارات الاستوديو (تعمل عبر node --test)
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

export const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const WEB_ROOT = path.join(APP_ROOT, 'web');

export function readWeb(rel) {
  return readFileSync(path.join(WEB_ROOT, rel), 'utf8');
}

export function makeDom({ html = '<!doctype html><html><body></body></html>', expose = {} } = {}) {
  const dom = new JSDOM(html, {
    url: 'http://localhost/',
    pretendToBeVisual: true,
    runScripts: 'outside-only',
  });
  const w = dom.window;
  w.AbortController = globalThis.AbortController;
  w.TextDecoder = globalThis.TextDecoder;
  w.TextEncoder = globalThis.TextEncoder;
  w.ReadableStream = globalThis.ReadableStream;
  for (const [k, v] of Object.entries(expose)) w[k] = v;
  return { dom, window: w, document: w.document };
}

/** تحميل ملفات JS في نافذة jsdom بالترتيب */
export function loadScripts(window, files) {
  for (const f of files) window.eval(readWeb(f));
}

/** استجابة fetch وهمية لـ streamGenerateContent (SSE) */
export function sseResponse(chunks, { status = 200 } = {}) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      for (const c of chunks) {
        const text = typeof c === 'string' ? c : `data: ${JSON.stringify(c)}\n\n`;
        controller.enqueue(encoder.encode(text));
      }
      controller.close();
    },
  });
  return new Response(body, { status, headers: { 'content-type': 'text/event-stream' } });
}

export function jsonResponse(obj, { status = 200 } = {}) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
}

export function makeModelResponse({ parts = [{ text: 'مرحبًا!' }], finishReason = 'STOP', usage, groundingMetadata } = {}) {
  const cand = { content: { role: 'model', parts }, finishReason };
  if (groundingMetadata) cand.groundingMetadata = groundingMetadata;
  const resp = { candidates: [cand] };
  if (usage) resp.usageMetadata = usage;
  return resp;
}
