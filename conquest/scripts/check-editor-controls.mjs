// The editor's new controls: the random-flag button, the automatic-size slider
// and the grow button must exist, localise, and be wired in both languages.
import fs from "node:fs";
import { JSDOM } from "jsdom";

// The editor's controls exist, localise, and are wired in both languages.
//
//   node scripts/check-editor-controls.mjs
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = fs.readFileSync(path.join(root, "dist/conquest.html"), "utf8");
const errors = [];
const dom = new JSDOM(script, { runScripts: "dangerously", pretendToBeVisual: true, url: "https://x.test/",
  beforeParse(win) {
    const ctx = () => new Proxy({}, {
      get: (t, k) => {
        if (k === "canvas") return { width: 1200, height: 700 };
        if (k === "measureText") return (x) => ({ width: String(x).length * 7 });
        if (k === "createImageData") return (w, h) => ({ data: new Uint8ClampedArray((w | 0) * (h | 0) * 4), width: w, height: h });
        if (k in t) return t[k];
        return () => undefined;
      },
      set: (t, k, v) => { t[k] = v; return true; },
    });
    win.HTMLCanvasElement.prototype.getContext = () => ctx();
    win.HTMLElement.prototype.getBoundingClientRect = () => ({ width: 1200, height: 700, top: 0, left: 0, right: 1200, bottom: 700, x: 0, y: 0 });
    win.requestAnimationFrame = (cb) => setTimeout(() => cb(16), 16);
    win.RTCPeerConnection = class { close() {} };
    win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    win.addEventListener("error", (e) => errors.push(String(e.message || e.error)));
  },
});
const win = dom.window;
const doc = win.document;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(600);

let fail = 0;
const ok = (c, m, x = "") => { console.log(`${c ? "OK  " : "FAIL"} ${m}${x ? " — " + x : ""}`); if (!c) fail++; };
const has = (id) => !!doc.getElementById(id);

ok(has("btn-custom-flag-random"), "random-flag button exists");
ok(has("custom-area-size"), "automatic-size slider exists");
ok(has("btn-custom-grow"), "grow button exists");
ok(has("custom-flag-world-row"), "world-flag row wrapper exists");

for (const lang of ["en", "ar"]) {
  // the app's own language switch, on the menu
  const sel = doc.getElementById("set-lang");
  sel.value = lang;
  sel.dispatchEvent(new win.Event("change", { bubbles: true }));
  await sleep(400);
  const cards = [...doc.querySelectorAll("#mode-grid .mode-card")];
  (cards.find((c) => /دولتك الخاصة|Your own nation/i.test(c.textContent)) || cards[1])?.click();
  await sleep(200);
  doc.getElementById("btn-play").click();
  await sleep(1200);
  const grow = doc.getElementById("btn-custom-grow");
  const screen = doc.getElementById("screen-custom");
  const visible = !doc.getElementById("screen-custom").hidden;
  const txt = grow ? grow.textContent.trim() : "";
  const arabic = /[\u0600-\u06FF]/.test(txt);
  ok(visible, `${lang}: custom screen opens`);
  ok(txt.length > 0, `${lang}: grow button labelled`, txt.slice(0, 40));
  if (lang === "en") ok(!arabic, "en: grow label is English", txt);
  else ok(arabic, "ar: grow label is Arabic", txt);
  // clicking grow with nothing painted must warn, not throw
  const before = errors.length;
  grow?.click();
  await sleep(150);
  ok(errors.length === before, `${lang}: grow with an empty map is handled`, errors.slice(before).join("; ").slice(0, 80));
}
console.log(errors.length ? `\npage errors: ${errors.slice(0, 3).join(" | ")}` : "");
console.log(fail ? `\n${fail} FAILED` : "\neditor controls clean");
process.exit(fail || errors.length ? 1 : 0);
