// Bilingual audit of the built bundle. Boots dist/conquest.html in jsdom with a
// stubbed canvas, walks the visible DOM of the picker and of a live match, and
// switches language mid-session — the three ways a translated string used to
// escape. Exit code 1 when anything is in the wrong script, so this can gate a
// build.
//
//   node scripts/check-i18n.mjs            # both languages, all screens
//   node scripts/check-i18n.mjs en         # one language only
//
// Needs jsdom (npm i --no-save jsdom) — it is a dev-only dependency.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM, VirtualConsole } from "jsdom";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(root, "dist/conquest.html"), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot(lang) {
  const vc = new VirtualConsole();
  const errors = [];
  vc.on("jsdomError", (e) => {
    const m = String(e.message || e);
    // the stubs below are deliberate: only real script errors matter here
    if (!/Not implemented|getContext|canvas|WebSocket|fetch|AudioContext/i.test(m)) errors.push(m.slice(0, 200));
  });
  const dom = new JSDOM(html, {
    runScripts: "dangerously", pretendToBeVisual: true, url: "https://x.test/g", virtualConsole: vc,
    beforeParse(win) {
      win.localStorage.setItem("conquest.lang", lang);
      const ctx = () => new Proxy({}, {
        get: (t, k) => {
          if (k === "canvas") return { width: 1200, height: 700 };
          if (k === "measureText") return (s) => ({ width: String(s).length * 7 });
          if (k === "createImageData") return (w, h) => ({ data: new Uint8ClampedArray((w | 0) * (h | 0) * 4), width: w, height: h });
          if (k in t) return t[k];
          return () => undefined;
        },
        set: (t, k, v) => { t[k] = v; return true; },
      });
      win.HTMLCanvasElement.prototype.getContext = () => ctx();
      win.HTMLElement.prototype.getBoundingClientRect = () => ({ width: 1200, height: 700, top: 0, left: 0, right: 1200, bottom: 700, x: 0, y: 0 });
      win.requestAnimationFrame = (cb) => setTimeout(() => cb(16), 16);
      win.RTCPeerConnection = class {};
    },
  });
  await sleep(1300);
  return { win: dom.window, doc: dom.window.document, errors };
}

// Visible leaf text in the wrong script. Hidden panels are skipped: a tab the
// player cannot see is not a language bug, and translating every hidden panel
// eagerly would only add noise.
function offences(doc, root, lang) {
  const bad = [];
  const walk = (node) => {
    for (const c of node.children || []) {
      if (/^(SCRIPT|STYLE|TEMPLATE)$/.test(c.tagName)) continue;
      let n = c, hidden = false;
      while (n && n !== doc.body) {
        if (n.hidden || (n.style && n.style.display === "none") || /(^|\s)hidden(\s|$)/.test(n.className || "")) { hidden = true; break; }
        n = n.parentElement;
      }
      if (hidden) continue;
      if (!c.children.length) {
        const s = (c.textContent || "").trim();
        if (!s) continue;
        if (lang === "en" && /[\u0600-\u06FF]/.test(s)) bad.push("Arabic in English UI: " + s.slice(0, 60));
        if (lang === "en" && /[\u0660-\u0669]/.test(s)) bad.push("Arabic digits in English UI: " + s.slice(0, 60));
        // proper nouns and key names are allowed to stay Latin in Arabic
        if (lang === "ar" && /[A-Za-z]{3,}/.test(s) && !/^(English|Arabic|Space|Shift|WASD|wss)$/.test(s)) bad.push("English in Arabic UI: " + s.slice(0, 60));
      } else walk(c);
    }
  };
  walk(root);
  return [...new Set(bad)];
}

async function picker(lang) {
  const { doc, win, errors } = await boot(lang);
  doc.getElementById("btn-play").click();
  await sleep(700);
  doc.querySelectorAll("#country-list .list-item")[0]?.click();
  await sleep(500);
  const bad = offences(doc, doc.querySelector("#screen-country") || doc.body, lang);
  win.close();
  return { errors, bad };
}

async function inMatch(from, to) {
  const { doc, win, errors } = await boot(from);
  doc.getElementById("btn-play").click();
  await sleep(600);
  doc.querySelectorAll("#country-list .list-item")[0]?.click();
  await sleep(400);
  (doc.getElementById("btn-start-game") || doc.getElementById("btn-play"))?.click();
  await sleep(1500);
  if (to) {
    const sel = doc.getElementById("set-lang");
    sel.value = to;
    sel.dispatchEvent(new win.Event("change", { bubbles: true }));
    await sleep(1200);
  }
  const bad = offences(doc, doc.body, to || from);
  // One numeral system per language. Arabic-Indic digits beside Latin ones in
  // the same HUD read as two different apps stitched together: "+224/ث" next to
  // "٤٦٠٩٩ خلية". A few forms are legitimately Latin — a clock, a keyboard
  // shortcut, a room code — so those are named rather than pattern-matched.
  const lang2 = to || from;
  if (lang2 === "ar") {
    const ALLOW = [/^\d{1,2}:\d{2}$/];              // clock
    for (const el of doc.querySelectorAll("body *")) {
      if (el.children.length) continue;
      let s2 = (el.textContent || "").trim();
      if (!s2 || s2.length > 40) continue;
      if (/\.(hk|id)$/.test(el.className || "")) continue;   // key hints
      if (ALLOW.some((re) => re.test(s2))) continue;
      if (!/[0-9]/.test(s2)) continue;
      if (/[٠-٩]/.test(s2)) continue;         // already Arabic-Indic
      bad.push(`Latin digits in Arabic: ${el.id ? "#" + el.id : String(el.className).split(" ")[0] || el.tagName}=${JSON.stringify(s2)}`);
    }
  }
  win.close();
  return { errors, bad };
}

// The custom-nation editor is a screen of its own, with its own copy: it gets
// the same wrong-script walk as the picker.
async function editor(lang) {
  const { doc, win, errors } = await boot(lang);
  // Find the card by its mode id, not by its label: the label is translated, and
  // a test that greps copy breaks the moment the copy changes.
  const card = doc.querySelector('#mode-grid .mode-card[data-mode="custom"]')
    || [...doc.querySelectorAll("#mode-grid .mode-card")][1];
  card.click();
  await sleep(200);
  doc.getElementById("btn-play").click();
  await sleep(1400);
  const canvas = doc.getElementById("custom-canvas");
  const r = canvas.getBoundingClientRect();
  const ev = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, pointerId: 1, bubbles: true };
  canvas.dispatchEvent(new win.MouseEvent("pointerdown", ev));
  canvas.dispatchEvent(new win.MouseEvent("pointerup", ev));
  await sleep(400);
  const bad = offences(doc, doc.getElementById("screen-custom"), lang);
  win.close();
  return { errors, bad };
}

const only = process.argv[2];
const modes = only ? [only] : ["en", "ar"];
let failed = false;
const say = (label, r) => {
  const ok = !r.errors.length && !r.bad.length;
  if (!ok) failed = true;
  console.log(`${ok ? "OK  " : "FAIL"} ${label}` +
    (r.errors.length ? `\n     errors: ${r.errors.join(" | ")}` : "") +
    (r.bad.length ? `\n     ${r.bad.map((b) => "\n     - " + b).join("")}` : ""));
};
for (const lang of modes) say(`picker in ${lang.toUpperCase()}`, await picker(lang));
for (const lang of modes) say(`nation editor in ${lang.toUpperCase()}`, await editor(lang));
if (!only || only === "en") say("match: English, then switch to Arabic", await inMatch("en", "ar"));
if (!only || only === "ar") say("match: Arabic, then switch to English", await inMatch("ar", "en"));
console.log(failed ? "\nlanguage audit FAILED" : "\nlanguage audit clean: no text in the wrong script on either screen");
process.exit(failed ? 1 : 0);
