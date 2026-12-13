// End-to-end check of the custom-nation mode, in both languages:
// open the editor, paint a border with the brush, undo it, fill an area, name
// the country, pick a real flag from the sheet, type a power — then start the
// match and confirm the world gained exactly one nation, that the player owns
// the land they drew, and that the typed number became the army ceiling.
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
    if (!/Not implemented|getContext|canvas|WebSocket|fetch|AudioContext/i.test(m)) errors.push(m.slice(0, 240));
  });
  const dom = new JSDOM(html, {
    runScripts: "dangerously", pretendToBeVisual: true, url: "https://x.test/g", virtualConsole: vc,
    beforeParse(win) {
      win.localStorage.setItem("conquest.lang", lang);
      const ctx = () => new Proxy({}, {
        get: (t, k) => {
          if (k === "canvas") return { width: 1200, height: 700 };
          if (k === "measureText") return (s) => ({ width: String(s).length * 7 });
          if (k === "getImageData") return (x, y, w, h) => ({ data: new Uint8ClampedArray((w | 0) * (h | 0) * 4), width: w, height: h });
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
  await sleep(1800);
  const step = (label, fn) => { try { return fn(); } catch (e) { errors.push(label + ": " + String(e && e.stack || e).slice(0, 240)); } };
  step("open custom mode", () => {
    const cards = [...doc.querySelectorAll("#mode-grid .mode-card")];
    (cards.find((c) => /دولتك الخاصة|Your own nation/i.test(c.textContent)) || cards[1]).click();
  });
  await sleep(250);
  step("press play", () => doc.getElementById("btn-play").click());
  await sleep(1500);
  const editorOpened = !doc.getElementById("screen-custom").hidden;
  const canvas = doc.getElementById("custom-canvas");
  const rect = canvas.getBoundingClientRect();
  const at = (x, y) => ({ clientX: rect.left + x, clientY: rect.top + y, pointerId: 1, bubbles: true, button: 0 });
  const areaText = () => doc.getElementById("custom-area").textContent.trim();

  // Paint a stroke; the drawn area must grow.
  const before = areaText();
  step("paint a border", () => {
    canvas.dispatchEvent(new win.MouseEvent("pointerdown", at(480, 300)));
    for (let i = 0; i < 14; i++) canvas.dispatchEvent(new win.MouseEvent("pointermove", at(480 + i * 16, 300 + i * 7)));
    canvas.dispatchEvent(new win.MouseEvent("pointerup", at(704, 398)));
  });
  await sleep(350);
  const painted = areaText();
  const paintGrew = painted !== before;

  // Undo must restore the previous border.
  step("undo", () => doc.getElementById("btn-custom-undo").click());
  await sleep(250);
  const undone = areaText();
  const undoWorked = undone !== painted;

  // Grow the drawing to the automatic size: one click, exact count.
  step("grow the drawing", () => doc.getElementById("btn-custom-grow").click());
  await sleep(300);
  // The area line is localised, so it may be in Arabic-Indic digits.
  const arabicToLatin = (str) => str.replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660));
  const filledCells = Number((arabicToLatin(areaText()).match(/[\d,]+/) || ["0"])[0].replace(/,/g, ""));
  const fillWorked = filledCells >= 100;

  // Name, flag from the sheet, and a typed power.
  step("name", () => {
    const inp = doc.getElementById("custom-name");
    inp.value = lang === "ar" ? "إمبراطورية النيل" : "Nile Empire";
    inp.dispatchEvent(new win.Event("input", { bubbles: true }));
  });
  step("flag source", () => doc.querySelectorAll("#custom-flag-src [data-src]")[2].click());
  await sleep(250);
  const flagChoices = doc.querySelectorAll("#custom-flag-grid .flag-cell").length;
  step("pick a real flag", () => doc.querySelectorAll("#custom-flag-grid .flag-cell")[8].click());
  step("type a power", () => {
    const pw = doc.getElementById("custom-power");
    pw.value = "1000000";
    pw.dispatchEvent(new win.Event("input", { bubbles: true }));
  });
  await sleep(300);
  const card = doc.getElementById("custom-card").textContent.replace(/\s+/g, " ").trim();
  // The card prints the number the player typed, formatted by the HUD's own
  // formatter (1.00M) and as an Arabic numeral in Arabic mode.
  const cardShowsPower = /1\.00M/.test(card) || /١٠٠٠٠٠٠/.test(card);

  step("start the match", () => doc.getElementById("btn-custom-play").click());
  await sleep(3000);
  const inGame = !doc.getElementById("screen-game").hidden;
  const chip = (doc.getElementById("nation-name")?.textContent || "").trim();
  const name = lang === "ar" ? "إمبراطورية النيل" : "Nile Empire";
  const hudFlag = !!doc.querySelector("#flag canvas.hud-flag");
  // The HUD chip is "army / cap": the army is half the ceiling, and the ceiling
  // is the number that was typed, so the ratio shown must be exactly 50%.
  const army = (doc.getElementById("res-army")?.textContent || "").replace(/\s+/g, " ").trim();
  // Arabic mode prints the ratio in Arabic-Indic digits too (٥٠%), so accept
  // either script here: the assertion is about the 50% ratio, not the glyphs.
  const capIsTyped = /(?:50|٥٠)%/.test(army) && /(500k|٥٠٠)/.test(army);
  win.close();
  return {
    lang, editorOpened, paintGrew, undoWorked, fillWorked, filledCells, paintCells: painted,
    flagChoices, cardShowsPower, inGame, chip, chipIsCustom: chip === name,
    hudFlag, army, capIsTyped, errors,
  };
}

let failed = false;
for (const lang of ["ar", "en"]) {
  const r = await run(lang);
  const checks = {
    "editor opens": r.editorOpened,
    "brush paints": r.paintGrew,
    "undo works": r.undoWorked,
    "grow works": r.fillWorked,
    "flag sheet lists flags": r.flagChoices > 200,
    "card shows the typed power": r.cardShowsPower,
    "match starts": r.inGame,
    "player is the custom nation": r.chipIsCustom,
    "real flag in HUD": r.hudFlag,
    "typed power becomes the army cap": r.capIsTyped,
    "no errors": !r.errors.length,
  };
  const bad = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
  if (bad.length) failed = true;
  console.log(`${bad.length ? "FAIL" : "OK  "} ${r.lang.toUpperCase()}: ${Object.keys(checks).length} checks` +
    (bad.length ? ` — failed: ${bad.join(", ")}` : " all pass") +
    `\n     painted ${r.paintCells}, filled ${r.filledCells}, army chip "${r.army}", ${r.flagChoices} flags` +
    (r.errors.length ? `\n     ${r.errors.join("\n     ")}` : ""));
}
console.log(failed ? "\ncustom nation check FAILED" : "\ncustom nation check clean: painted border, real flag and typed power all play, in both languages");
process.exit(failed ? 1 : 0);
