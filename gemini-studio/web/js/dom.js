/**
 * أدوات DOM صغيرة + مفاتيح وصول (وقت التشغيل).
 * لا نعتمد على أي إطار عمل؛ التطبيق كله vanilla JS.
 */
(function () {
  'use strict';

  var G = (window.GeminiStudio = window.GeminiStudio || {});

  G.keys = Object.freeze({
    ENTER: 'Enter',
    ESC: 'Escape',
    TAB: 'Tab',
    UP: 'ArrowUp',
    DOWN: 'ArrowDown',
    SLASH: '/',
    K: 'k',
  });

  G.dom = {
    $: function (sel, root) {
      return (root || document).querySelector(sel);
    },
    $$: function (sel, root) {
      return Array.prototype.slice.call((root || document).querySelectorAll(sel));
    },
    el: function (tag, attrs, children) {
      var node = document.createElement(tag);
      if (attrs) {
        Object.keys(attrs).forEach(function (k) {
          var v = attrs[k];
          if (v === null || v === undefined || v === false) return;
          if (k === 'class') node.className = v;
          else if (k === 'text') node.textContent = v;
          else if (k === 'html') node.innerHTML = v;
          else if (k === 'dataset') {
            Object.keys(v).forEach(function (dk) {
              node.dataset[dk] = v[dk];
            });
          } else if (k.slice(0, 2) === 'on' && typeof v === 'function') {
            node.addEventListener(k.slice(2).toLowerCase(), v);
          } else if (v === true) node.setAttribute(k, '');
          else node.setAttribute(k, v);
        });
      }
      (children || []).forEach(function (c) {
        if (c === null || c === undefined) return;
        node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
      });
      return node;
    },
    clear: function (node) {
      while (node && node.firstChild) node.removeChild(node.firstChild);
      return node;
    },
  };
})();
