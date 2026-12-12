// Bug sweep: walk every screen, mode and in-game panel a player can reach, in
// both languages, and fail on any uncaught error. This is the net that catches
// "it broke somewhere I did not click".
//
//   node scripts/check-screens.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM, VirtualConsole } from "jsdom";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(root, "dist/conquest.html"), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function stubCanvas(win) {
  const ctx = () => new Proxy({}, {
    get: (t, k) => {
      if (k === "canvas") return { width: 1200, height: 700 };
      if (k === "measureText") return (s) => ({ width: String(s).length * 7 });
      if (k === "createImageData") return (w, h) => ({ data: new Uint8ClampedArray((w | 0) * (h | 0) * 4), width: w, height: h });
      if (k === "getImageData") return (x, y, w, h) => ({ data: new Uint8ClampedArray((w | 0) * (h | 0) * 4), width: w, height: h });
      if (k in t) return t[k];
      return () => undefined;
    },
    set: (t, k, v) => { t[k] = v; return true; },
  });
  win.HTMLCanvasElement.prototype.getContext = () => ctx();
  win.HTMLElement.prototype.getBoundingClientRect = () => ({ width: 1200, height: 700, top: 0, left: 0, right: 1200, bottom: 700, x: 0, y: 0 });
  win.requestAnimationFrame = (cb) => setTimeout(() => cb(16), 16);
  win.RTCPeerConnection = class { close() {} };
}

async function boot(lang) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => {
    const m = String(e.message || e);
    if (!/Not implemented|WebSocket|AudioContext|RTCPeerConnection/i.test(m)) errors.push(m.slice(0, 200));
  });
  const dom = new JSDOM(html, {
    runScripts: "dangerously", pretendToBeVisual: true, url: "https://x.test/", virtualConsole: vc,
    beforeParse(win) { stubCanvas(win); win.localStorage.setItem("conquest.lang", lang); },
  });
  await sleep(900);
  return { win: dom.window, doc: dom.window.document, errors };
}

// Which section is on screen, by id.
const shown = (doc) => [...doc.querySelectorAll(".screen")].filter((e) => !e.hidden).map((e) => e.id).join(",") || "none";

let fail = 0;
const ok = (c, m, x = "") => { console.log(`${c ? "OK  " : "FAIL"} ${m}${x ? " — " + x : ""}`); if (!c) fail++; };

for (const lang of ["en", "ar"]) {
  const { win, doc, errors } = await boot(lang);
  const back = () => doc.getElementById("btn-back-menu")?.click();
  // The mode cards: selecting one, then pressing Play, must land somewhere.
  // Named, not indexed: adding the Arena card renumbered the menu and this gate
  // started checking the wrong card (it called the online card "mode 5" and
  // followed it into the country picker). A card is looked up by its heading.
  // Today's mission builds its own world and drops the player straight into the
  // match (two camps, no peace), so it must reach the game screen.
  const modes = [
    ["world", "screen-country"],
    ["history", "screen-country"],
    ["custom", "screen-custom"],
    // The daily *challenge* is gone (the player asked for it to be deleted);
    // the daily *mission* is the only daily mode left.
    ["duel", "screen-game"],
    ["arena", "screen-arena"],
    ["online", "screen-online"],
  ];
  // By the card's own mode id (data-mode), not by its translated heading: the
  // English build renders these cards in English, and matching on Arabic text
  // made this gate fail for the wrong reason.
  const findCard = (id) => doc.querySelector(`#mode-grid .mode-card[data-mode="${id}"]`);
  for (const [label, want] of modes) {
    const card = findCard(label);
    if (!card) {
      ok(false, `${lang}: the menu has the ${label} card`);
      continue;
    }
    card.click();
    await sleep(150);
    const play = doc.getElementById("btn-play");
    // The Arena card opens its own screen at once: there is no Play step.
    const atNow = shown(doc);
    if (atNow !== want && play && !play.hidden) play.click();
    await sleep(900);
    const at = shown(doc);
    ok(at === want, `${lang}: ${label} opens ${want}`, at);
    // Today's mission starts a match directly, so coming back to the menu is
    // the abandon button rather than the picker's back arrow. The Arena screen
    // has its own back button.
    if (at === "screen-game") doc.getElementById("btn-abandon")?.click();
    else if (at === "screen-arena") doc.getElementById("btn-arena-back")?.click();
    else back();
    await sleep(400);
  }
  // The picker must not inherit the map of the mode that ran before it. The
  // reported bug: play a daily mission (one continent), go back, then open
  // ordinary play — the picker came up on that continent with 52 countries and
  // the rest of the world blacked out.
  {
    const cardList = [...doc.querySelectorAll("#mode-grid .mode-card")];
    cardList[0].click();
    await sleep(150);
    doc.getElementById("btn-play").click();
    await sleep(900);
    const before = [...doc.querySelectorAll("#country-list .list-item")].length;
    doc.getElementById("btn-back-menu")?.click();
    await sleep(400);
    // into a mission and straight back out
    [...doc.querySelectorAll("#mode-grid .mode-card")][4].click();
    await sleep(150);
    doc.getElementById("btn-play").click();
    await sleep(1600);
    doc.getElementById("btn-abandon")?.click();
    await sleep(500);
    [...doc.querySelectorAll("#mode-grid .mode-card")][0].click();
    await sleep(150);
    doc.getElementById("btn-play").click();
    await sleep(1000);
    const after = [...doc.querySelectorAll("#country-list .list-item")].length;
    ok(after === before && after > 100, `${lang}: ordinary play still lists the whole world after a mission`, `${before} then ${after}`);
    doc.getElementById("btn-back-menu")?.click();
    await sleep(300);
  }

  // A real match: pick a country and play, then open every in-game panel.
  const cards = [...doc.querySelectorAll("#mode-grid .mode-card")];
  cards[0].click();
  await sleep(150);
  doc.getElementById("btn-play").click();
  await sleep(800);
  doc.querySelectorAll("#country-list .list-item")[0]?.click();
  await sleep(500);
  (doc.getElementById("btn-start-game") || doc.getElementById("btn-play"))?.click();
  await sleep(1600);
  ok(shown(doc) === "screen-game", `${lang}: a match starts`, shown(doc));
  const panels = ["btn-research", "btn-build", "btn-attack", "btn-diplomacy", "btn-stats", "btn-menu-game", "btn-help"];
  for (const id of panels) {
    const before = errors.length;
    doc.getElementById(id)?.click();
    await sleep(220);
    ok(errors.length === before, `${lang}: ${id} opens cleanly`, errors.slice(before).join(" | "));
    // close whatever it opened
    for (const m of doc.querySelectorAll(".modal")) {
      if (m.hidden) continue;
      (m.querySelector("[data-close], .modal-close, .btn") || { click() {} }).click();
      await sleep(120);
    }
  }
  // The editor's controls, with a real stroke on the canvas.
  doc.getElementById("btn-abandon")?.click();
  await sleep(400);
  const cardList = [...doc.querySelectorAll("#mode-grid .mode-card")];
  cardList[2].click();
  await sleep(150);
  doc.getElementById("btn-play").click();
  await sleep(1100);
  const canvas = doc.getElementById("custom-canvas");
  const ev = (type, x, y) => canvas.dispatchEvent(new win.MouseEvent(type, { clientX: x, clientY: y, bubbles: true, button: 0 }));
  const cx = 600, cy = 340, R = 8;
  ev("pointerdown", cx - R, cy - R);
  for (const [tx, ty] of [[cx + R, cy - R], [cx + R, cy + R], [cx - R, cy + R], [cx - R, cy - R]]) {
    for (let t = 1; t <= 12; t++) ev("pointermove", cx - R + ((tx - (cx - R)) * t) / 12, cy - R + ((ty - (cy - R)) * t) / 12);
  }
  ev("pointerup", cx - R, cy - R);
  await sleep(400);
  // Clear last: it empties the drawing, and pressing Play on an empty map must
  // say so rather than start a match with no country.
  for (const id of ["btn-custom-undo", "btn-custom-fill-now", "btn-custom-clear"]) {
    const before = errors.length;
    doc.getElementById(id)?.click();
    await sleep(250);
    ok(errors.length === before, `${lang}: editor ${id} is clean`, errors.slice(before).join(" | "));
  }
  doc.getElementById("btn-custom-play")?.click();
  await sleep(600);
  ok(shown(doc) === "screen-custom", `${lang}: Play on an empty drawing stays in the editor`, shown(doc));
  // Draw again, grow it to a country, and play for real.
  ev("pointerdown", cx - R, cy - R);
  for (const [tx, ty] of [[cx + R, cy - R], [cx + R, cy + R], [cx - R, cy + R], [cx - R, cy - R]]) {
    for (let t = 1; t <= 12; t++) ev("pointermove", cx - R + ((tx - (cx - R)) * t) / 12, cy - R + ((ty - (cy - R)) * t) / 12);
  }
  ev("pointerup", cx - R, cy - R);
  await sleep(400);
  doc.getElementById("btn-custom-grow")?.click();
  await sleep(400);
  doc.getElementById("btn-custom-play")?.click();
  await sleep(1400);
  ok(shown(doc) === "screen-game", `${lang}: the editor starts a match`, shown(doc));
  ok(errors.length === 0, `${lang}: no uncaught errors in the whole walk`, errors.slice(0, 3).join(" | "));
  win.close();
}
console.log(fail ? `\n${fail} FAILED` : `\nscreen sweep clean: every mode, panel and editor button, in both languages`);
process.exit(fail ? 1 : 0);
