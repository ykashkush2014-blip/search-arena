/**
 * عرض Markdown بشكل آمن:
 *   marked (GFM) ← تلوين أكواد highlight.js ← تنقية DOMPurify قبل الإدراج.
 * أي HTML خام قادم من النموذج يُعقَّم بالكامل.
 */
(function () {
  'use strict';

  var G = (window.GeminiStudio = window.GeminiStudio || {});

  var markedInstance = null;

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function highlightCode(code, lang) {
    var hljs = window.hljs;
    var language = String(lang || '').trim().toLowerCase();
    try {
      if (hljs && language && hljs.getLanguage && hljs.getLanguage(language)) {
        return hljs.highlight(code, { language: language, ignoreIllegals: true }).value;
      }
      if (hljs && hljs.highlightAuto) {
        return hljs.highlightAuto(code).value;
      }
    } catch (e) {
      /* ignore */
    }
    return escapeHtml(code);
  }

  function ensureMarked() {
    if (markedInstance) return markedInstance;
    if (!window.marked || !window.marked.Marked) return null;

    markedInstance = new window.marked.Marked({
      gfm: true,
      breaks: true,
      pedantic: false,
    });

    markedInstance.use({
      renderer: {
        code: function (token) {
          var lang = (token.lang || '').trim().split(/\s+/)[0].toLowerCase();
          var code = token.text || '';
          var highlighted = highlightCode(code, lang);
          var label = lang ? escapeHtml(lang) : 'نص';
          var encoded = encodeURIComponent(code);
          return (
            '<div class="codeblock" data-lang="' + escapeHtml(lang || 'text') + '">' +
            '<div class="codebar"><span class="codelang">' + label + '</span>' +
            '<button class="copybtn" type="button" data-copy="' + encoded + '" aria-label="نسخ الكود">' +
            '<span class="copy-label">نسخ</span></button></div>' +
            '<pre><code class="hljs">' + highlighted + '</code></pre></div>'
          );
        },
        link: function (token) {
          var href = String(token.href || '').trim();
          var text = this.parser.parseInline(token.tokens || []);
          if (/^javascript:/i.test(href) || /^vbscript:/i.test(href) || /^data:/i.test(href)) {
            return text;
          }
          var external = /^https?:\/\//i.test(href);
          var attrs = ' href="' + escapeHtml(href) + '"';
          if (external) attrs += ' target="_blank" rel="noopener noreferrer"';
          return '<a' + attrs + '>' + text + '</a>';
        },
        table: function (token) {
          var headerCells = token.header || [];
          var bodyRows = token.rows || [];
          var out = '<div class="table-wrap"><table><thead><tr>';
          headerCells.forEach(function (cell) {
            var txt = cell && cell.tokens ? this.parser.parseInline(cell.tokens) : escapeHtml(cell && cell.text ? cell.text : '');
            out += '<th>' + txt + '</th>';
          }, this);
          out += '</tr></thead><tbody>';
          bodyRows.forEach(function (row) {
            out += '<tr>';
            row.forEach(function (cell) {
              var txt = cell && cell.tokens ? this.parser.parseInline(cell.tokens) : escapeHtml(cell && cell.text ? cell.text : '');
              out += '<td>' + txt + '</td>';
            }, this);
            out += '</tr>';
          }, this);
          out += '</tbody></table></div>';
          return out;
        },
      },
    });

    return markedInstance;
  }

  function sanitize(html) {
    var config = {
      FORBID_TAGS: ['style', 'form', 'iframe', 'object', 'embed', 'textarea', 'select', 'meta', 'link', 'base'],
      FORBID_ATTR: ['style', 'onerror', 'onclick', 'onload', 'srcset', 'formaction'],
      ADD_ATTR: ['target', 'rel'],
      ALLOW_DATA_ATTR: true,
    };
    if (window.DOMPurify && typeof window.DOMPurify.sanitize === 'function') {
      return window.DOMPurify.sanitize(html, config);
    }
    // احتياطي: إزالة الوسوم الخطرة يدويًا إذا لم تُحمَّل المكتبة
    return html
      .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, '')
      .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\sstyle\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/href\s*=\s*["']\s*javascript:[^"']*["']/gi, 'href="#"');
  }

  /**
   * يحوّل نص Markdown إلى HTML آمن جاهز للإدراج.
   */
  function render(markdown) {
    var text = markdown === null || markdown === undefined ? '' : String(markdown);
    if (!text) return '';
    var instance = ensureMarked();
    var html;
    if (instance) {
      try {
        html = instance.parse(text);
      } catch (e) {
        html = '<p>' + escapeHtml(text).replace(/\n/g, '<br>') + '</p>';
      }
    } else {
      html = '<p>' + escapeHtml(text).replace(/\n/g, '<br>') + '</p>';
    }
    return sanitize(html);
  }

  /**
   * استخراج كتل الكود من Markdown (ليُسترجَع الكود الخام عند النسخ).
   */
  function safeDecode(str) {
    try {
      return decodeURIComponent(str);
    } catch (e) {
      return '';
    }
  }

  G.md = {
    render: render,
    renderInline: function (text) {
      var instance = ensureMarked();
      if (!instance) return escapeHtml(text || '');
      try {
        return sanitize(instance.parseInline(String(text || '')));
      } catch (e) {
        return escapeHtml(text || '');
      }
    },
    escapeHtml: escapeHtml,
    safeDecode: safeDecode,
  };
})();
