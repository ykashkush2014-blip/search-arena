#!/usr/bin/env node
/**
 * خادم ثابت (Static) بسيط لمعاينة تطبيق «استوديو Gemini» محليًا.
 * التطبيق نفسه يعمل بالكامل في المتصفح ويتصل مباشرة بـ Gemini API؛
 * هذا الخادم لا يرى مفاتيح API ولا يحتاج أي مفاتيح.
 *
 * التشغيل:  node server.mjs   (أو npm start)
 * المنفذ الافتراضي: 4173  (يمكن تغييره عبر متغير البيئة PORT)
 */
import http from 'node:http';
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.join(__dirname, 'web');
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  // كل الموارد محلية (خطوط ومكتبات) — لا نسمح بتحميل أي شيء خارجي.
  // الاتصال الخارجي الوحيد هو طلبات fetch التي يُنشئها التطبيق إلى Gemini API.
  // ملاحظة: لا نضع X-Frame-Options أو frame-ancestors حتى يعمل التطبيق داخل معاينة مضمنة (iframe).
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob:",
    "connect-src 'self' https://generativelanguage.googleapis.com",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; '),
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
      return;
    }

    const url = new URL(req.url || '/', 'http://localhost');
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      send(res, 400, 'Bad Request');
      return;
    }
    if (pathname.endsWith('/')) pathname += 'index.html';
    if (pathname === '/index.html' && url.pathname !== '/') {
      // توحيد الرابط إلى الجذر
      res.writeHead(301, { Location: '/' });
      res.end();
      return;
    }

    const filePath = path.resolve(WEB_ROOT, '.' + pathname);
    if (filePath !== WEB_ROOT && !filePath.startsWith(WEB_ROOT + path.sep)) {
      send(res, 403, 'Forbidden');
      return;
    }

    let stat;
    try {
      stat = await fs.stat(filePath);
    } catch {
      stat = null;
    }
    if (!stat) {
      send(res, 404, 'Not Found');
      return;
    }
    if (stat.isDirectory()) {
      res.writeHead(302, { Location: url.pathname.replace(/\/?$/, '/') });
      res.end();
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const isHtml = ext === '.html';
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': isHtml ? 'no-cache' : 'public, max-age=3600',
      ...SECURITY_HEADERS,
    };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(filePath).pipe(res);
  } catch (err) {
    console.error('[server] error:', err);
    if (!res.headersSent) send(res, 500, 'Internal Server Error');
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`✨ استوديو Gemini يعمل الآن على http://localhost:${PORT}`);
  console.log('   (افتح الرابط في المتصفح، ثم أدخل مفتاح Gemini API من الإعدادات)');
});

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(`المنفذ ${PORT} مستخدم بالفعل. جرّب: PORT=8080 node server.mjs`);
  } else {
    console.error(err);
  }
  process.exit(1);
});
