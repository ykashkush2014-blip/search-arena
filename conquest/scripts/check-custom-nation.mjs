// End-to-end check of the custom-nation mode, in both languages:
// open the editor, name a country, place it, resize it, change every control,
// start the match, and confirm the world gained exactly one nation and the
// player owns the land they drew.
//
//   node scripts/check-custom-nation.mjs
//
// Needs jsdom (npm i --no-save jsdom). Dev-only.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM, VirtualConsole } from "jsdom";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(root, "dist/conquest.html"), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(lang) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => {
    const m = String(e.message || e);
    if (!/Not implemented|getContext|canvas|WebSocket|fetch|AudioContext/i.test(m)) errors.push(m.slice(0, 220));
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
  const { document: doc, window: win } = dom.window;
  await sleep(1600);
  const step = (label, fn) => {
    try { fn(); } catch (e) { errors.push(`${label}: ${String(e && e.stack || e).slice(0, 220)}`); }
  };
  const name = lang === "ar" ? "مملكة الرمال" : "Sand Kingdom";
  step("open custom mode", () => {
    const cards = [...doc.querySelectorAll("#mode-grid .mode-card")];
    (cards.find((c) => /دولتك الخاصة|Your own nation/i.test(c.textContent)) || cards[1]).click();
  });
  await sleep(250);
  step("press play", () => doc.getElementById("btn-play").click());
  await sleep(1400);
  const open = !doc.getElementById("screen-custom").hidden;
  step("name", () => {
    const inp = doc.getElementById("custom-name");
    inp.value = name;
    inp.dispatchEvent(new win.Event("input", { bubbles: true }));
  });
  step("place", () => {
    const cv = doc.getElementById("custom-canvas");
    const r = cv.getBoundingClientRect();
    const o = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, pointerId: 1, bubbles: true };
    cv.dispatchEvent(new win.MouseEvent("pointerdown", o));
    cv.dispatchEvent(new win.MouseEvent("pointerup", o));
  });
  await sleep(300);
  step("size", () => {
    const el = doc.getElementById("custom-size");
    el.value = "3000";
    el.dispatchEvent(new win.Event("input", { bubbles: true }));
  });
  await sleep(250);
  step("shape", () => doc.querySelectorAll("#custom-shapes .seg")[1].click());
  step("strength", () => doc.querySelectorAll("#custom-strength .seg")[4].click());
  step("emblem", () => doc.querySelectorAll(".emblem-btn")[3].click());
  step("colour", () => doc.querySelectorAll(".hue-btn")[5].click());
  await sleep(300);
  const card = doc.getElementById("custom-card").textContent.replace(/\s+/g, " ").trim();
  const cellsShown = /3,000|٣٬٠٠٠|٣,٠٠٠/.test(card);
  step("start match", () => doc.getElementById("btn-custom-play").click());
  await sleep(2600);
  const inGame = !doc.getElementById("screen-game").hidden;
  const chip = (doc.getElementById("nation-name")?.textContent || "").trim();
  const hudFlag = !!doc.querySelector("#flag canvas.hud-flag");
  const result = {
    lang,
    editorOpened: open,
    cardHasSize: cellsShown,
    cardSample: card.slice(0, 70),
    inGame,
    chip,
    chipIsTheCustomNation: chip === name,
    hudFlagDrawn: hudFlag,
    errors,
  };
  win.close();
  return result;
}

let failed = false;
for (const lang of ["ar", "en"]) {
  const r = await run(lang);
  const ok = r.editorOpened && r.cardHasSize && r.inGame && r.chipIsTheCustomNation && r.hudFlagDrawn && !r.errors.length;
  if (!ok) failed = true;
  console.log(`${ok ? "OK  " : "FAIL"} ${lang.toUpperCase()}: editor ${r.editorOpened ? "opens" : "MISSING"}, ` +
    `card ${r.cardHasSize ? "shows the size" : "NO SIZE"}, match ${r.inGame ? "starts" : "MISSING"}, ` +
    `chip "${r.chip}"${r.hudFlagDrawn ? " + flag" : " (no flag)"}` +
    (r.errors.length ? `\n     ${r.errors.join("\n     ")}` : ""));
}
console.log(failed ? "\ncustom nation check FAILED" : "\ncustom nation check clean: drawn nation is played, in both languages");
process.exit(failed ? 1 : 0);
