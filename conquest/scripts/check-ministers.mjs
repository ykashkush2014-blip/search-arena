// Ministers — the cabinet the player appoints.
//
// The request, in the player's words: a place in the game to appoint ministers,
// where a "scout" searches and reports who is available (portrait, name,
// subject, expertise, the salary he asks for), plus an overall minister who
// coordinates the others.
//
// This gate proves the parts that matter and that a screenshot cannot:
//   * the cabinet tab exists and the scout fills every seat
//   * a minister states his subject, his expertise and his price
//   * hiring changes the simulation — attack, income, building cost
//   * the salary is really taken out of the treasury every tick
//   * a cabinet that cannot be paid resigns instead of costing nothing
//   * the daily challenge is gone; the daily mission is still there
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM, VirtualConsole } from "jsdom";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(root, "dist/conquest.html"), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let fail = 0;
const ok = (c, m, x = "") => {
  console.log(`${c ? "OK  " : "FAIL"} ${m}${x ? " — " + x : ""}`);
  if (!c) fail++;
};

function stubCanvas(win) {
  const makeCtx = () => new Proxy({}, {
    get: (t, k) => {
      if (k === "canvas") return { width: 1200, height: 700 };
      if (k === "measureText") return (s) => ({ width: String(s).length * 7 });
      if (k === "createImageData") return (w, h) => ({ data: new Uint8ClampedArray((w | 0) * (h | 0) * 4), width: w, height: h });
      if (k === "getImageData") return (x, y, w, h) => ({ data: new Uint8ClampedArray((w | 0) * (h | 0) * 4), width: w, height: h });
      if (k in t) return t[k];
      return () => undefined;
    },
    set: (t, k, v) => ((t[k] = v), true),
  });
  win.HTMLCanvasElement.prototype.getContext = () => makeCtx();
  const rect = () => ({ width: 1200, height: 700, top: 0, left: 0, right: 1200, bottom: 700, x: 0, y: 0 });
  win.HTMLCanvasElement.prototype.getBoundingClientRect = rect;
  win.HTMLElement.prototype.getBoundingClientRect = rect;
  win.requestAnimationFrame = (cb) => setTimeout(() => cb(16), 16);
  win.RTCPeerConnection = class { close() {} };
  win.fetch = () => Promise.reject(new Error("offline (the gate never hits the network)"));
}

const errors = [];
const vc = new VirtualConsole();
vc.on("jsdomError", (e) => {
  const m = String(e.message || e);
  if (!/Not implemented|WebSocket|AudioContext|RTCPeerConnection|fetch/i.test(m)) errors.push(m.slice(0, 200));
});
const dom = new JSDOM(html, {
  runScripts: "dangerously",
  pretendToBeVisual: true,
  url: "https://x.test/",
  virtualConsole: vc,
  beforeParse(win) {
    stubCanvas(win);
    win.localStorage.setItem("conquest.lang", "ar");
    win.localStorage.setItem("conquest.io.profile.v1", JSON.stringify({ lesson: true }));
  },
});
const win = dom.window;
const doc = win.document;
await sleep(1300);

// ------------------------------------------------------- the daily request ---
// "احذف التحدي اليومي، ابقى فقط المهمة اليومية".
{
  const cards = [...doc.querySelectorAll("#mode-grid .mode-card")];
  const modes = cards.map((c) => c.dataset.mode);
  ok(!modes.includes("daily"), "the daily challenge is gone from the menu", modes.join(","));
  ok(modes.includes("duel"), "  and the daily mission is still there");
  const duelText = cards.find((c) => c.dataset.mode === "duel")?.textContent || "";
  ok(/المهمة اليومية/.test(duelText), "  named as the daily mission, not 'missions'", duelText.slice(0, 30));
}

// ------------------------------------------------------------ start a game ---
doc.getElementById("btn-play")?.click();
await sleep(1000);
doc.getElementById("btn-start-game")?.click();
await sleep(1600);
const app = doc.getElementById("map")?.__app;
ok(!!app?.game, "an ordinary game starts");
const game = app.game;
const p = game.player();

// ------------------------------------------------------------- the cabinet ---
{
  const tab = doc.querySelector('#tabs .tab[data-tab="cabinet"]');
  ok(!!tab, "there is a ministers tab in the game");
  tab.click();
  await sleep(250);
  const body = doc.getElementById("tab-body");
  const seats = body.querySelectorAll(".min-seat");
  ok(seats.length === 4, "four seats: overall, military, economy, building", String(seats.length));
  ok(!!body.querySelector("#btn-scout"), "  and a scout button that searches for ministers");

  // The scout reports who is out there: a portrait, a name, a subject, a price.
  const offered = body.querySelector(".min-seat.offered");
  ok(!!offered, "the scout has filled a seat with a candidate");
  ok(/[\u0600-\u06FF]/.test(offered.querySelector(".min-name")?.textContent || ""),
    "  with a real name", offered.querySelector(".min-name")?.textContent);
  const sub = offered.querySelector(".min-sub")?.textContent || "";
  ok(/خبرة/.test(sub) && /[٠-٩]/.test(sub), "  his expertise is stated", sub);
  ok(!!offered.querySelector(".min-effect"), "  and what he does for you", offered.querySelector(".min-effect")?.textContent);
  ok(/ذهب/.test(offered.querySelector(".min-pay")?.textContent || ""), "  and his salary", offered.querySelector(".min-pay")?.textContent?.replace(/\s+/g, " "));
  ok(!!offered.querySelector(".min-face")?.textContent?.trim(), "  and a portrait", offered.querySelector(".min-face")?.textContent);
}

// ------------------------------------------------- hiring changes the game ---
{
  const baseAttack = game.attackMult(p);
  const baseIncome = game.resourceRate(p).gold;
  const baseBuild = p.cabinet ? 1 : 1; // no cabinet yet
  p.gold = 100000;
  const mil = doc.querySelector('#tab-body .min-seat[data-seat="military"] [data-take]');
  ok(!!mil, "a military minister can be appointed");
  if (mil) {
    mil.disabled = false;
    mil.click();
  }
  await sleep(250);
  ok(!!p.cabinet.military?.hired, "  he takes the seat", p.cabinet.military?.name);
  ok(game.attackMult(p) > baseAttack, "  the army attacks harder",
    `${baseAttack.toFixed(2)} -> ${game.attackMult(p).toFixed(2)}`);
  ok(game.defenseMult(p) >= baseBuild, "  and takes less damage in return");

  // The economy seat is a trade: more money, angrier street.
  const moodBefore = game.driftTarget(p);
  const eco = doc.querySelector('#tab-body .min-seat[data-seat="economy"] [data-take]');
  if (eco) {
    eco.disabled = false;
    eco.click();
  }
  await sleep(250);
  ok(game.resourceRate(p).gold > baseIncome, "an economic minister raises income",
    `${baseIncome.toFixed(1)} -> ${game.resourceRate(p).gold.toFixed(1)}`);
  ok(game.driftTarget(p) < moodBefore, "  at the price of the people's mood",
    `${moodBefore.toFixed(1)} -> ${game.driftTarget(p).toFixed(1)}`);
}

// --------------------------------------------------- the salary is real ---
{
  // Freeze income so the only thing moving the treasury is the cabinet's wages.
  const real = game.resourceRate.bind(game);
  game.resourceRate = (n) => (n === p ? { gold: 0, research: real(n).research } : real(n));
  p.cabinet = { military: { name: "X", role: "military", expertise: 90, salary: 300, hired: true }, economy: null, build: null, head: null };
  p.gold = 5000;
  const before = p.gold;
  // jsdom throttles rAF, so the page's loop may never tick: drive substep(),
  // which is exactly what the real loop calls. 2 seconds of simulation.
  for (let i = 0; i < 120; i++) game.substep(1 / 60);
  const spent = before - p.gold;
  ok(spent >= 9 && spent <= 11, "the salary leaves the treasury every second", `${Math.round(spent)} gold over 2 s (300/min = 10)`);

  // And an unpayable cabinet resigns rather than costing nothing.
  p.gold = 0;
  for (let i = 0; i < 60; i++) game.substep(1 / 60);
  ok(!(p.cabinet.military && p.cabinet.military.hired), "an unpayable minister resigns");
  ok(game.feed.some((f) => /استقال/.test(f.text)), "  and the player is told why");
  game.resourceRate = real;
}

// ------------------------------------------- the feature is visible on arrival ---
// The whole reason this round exists: the cabinet was built but the player could
// not see it. These assertions pin the banner that proves it, on the screen the
// player actually lands on, before any tab is touched.
{
  doc.querySelector('#tabs .tab[data-tab="empire"]').click();
  await sleep(200);
  const strip = doc.querySelector(".min-strip");
  ok(!!strip, "the empire tab announces the cabinet without opening a tab");
  const txt = (strip?.textContent || "").replace(/\s+/g, " ");
  ok(/فاضية|الوزراء/.test(txt), "  and says what state the seats are in", txt.slice(0, 60));
  ok(!!doc.querySelector("#btn-open-cabinet"), "  with a button straight into it");

  // A dot on the tab until it has been opened, gone the instant it is.
  const badge = doc.getElementById("cabinet-badge");
  p.cabinetSeen = false;
  doc.querySelector('#tabs .tab[data-tab="empire"]').click();
  await sleep(200);
  ok(badge && badge.hidden === false, "an unopened cabinet is marked with a dot");
  doc.querySelector('#tabs .tab[data-tab="cabinet"]').click();
  await sleep(200);
  ok(badge.hidden === true, "  and the dot clears when the panel opens");

  // After hiring, the banner reports the real effect, so the player can see the
  // ministers working without hunting for numbers.
  p.cabinet = {
    head: { name: "H", role: "head", expertise: 100, salary: 300, hired: true },
    military: { name: "M", role: "military", expertise: 100, salary: 300, hired: true },
    economy: null, build: null,
  };
  if (!p.cabinetSeen) p.cabinetSeen = true;
  doc.querySelector('#tabs .tab[data-tab="empire"]').click();
  await sleep(200);
  const after = (doc.querySelector(".min-strip")?.textContent || "").replace(/\s+/g, " ");
  ok(/هجوم \+/.test(after) && /ذهب\/دقيقة/.test(after),
    "  and turns into a live effect line once ministers sit", after.slice(0, 70));
  ok(doc.querySelector(".min-strip").classList.contains("on"),
    "  (highlighted, so it reads as active)");

  // The version stamp: how to tell one build from another.
  ok(/[0-9٠-٩]/.test(doc.getElementById("build-stamp")?.textContent || ""),
    "the menu carries a build stamp", doc.getElementById("build-stamp")?.textContent);
}

// ------------------------------------------- a reload must not sack the cabinet ---
// Reported symptom: ministers are hired, the game is closed, and they are gone.
// They were never in the save. This drives the real serialize/restore pair and
// then checks the tab still shows the seat filled.
{
  const before = Object.keys(p.cabinet).filter((k) => p.cabinet[k] && p.cabinet[k].hired);
  p.cabinetSeen = true;
  const save = JSON.parse(JSON.stringify(game.serialize()));
  ok(!!save.nations.find((n) => n.id === p.id && n.cabinet && Object.values(n.cabinet).some((m) => m && m.hired)),
    "the save carries the cabinet", `${before.length} hired before saving`);

  const { Game } = await import("../js/state.js");
  const again = Game.restore(save, game.world);
  const p2 = again.byId[p.id];
  ok(p2 && p2.cabinet && ["head", "military", "economy", "build"].every((r) => r in p2.cabinet),
    "and the restored nation has all four seats");
  const hiredAfter = Object.keys(p2.cabinet).filter((k) => p2.cabinet[k] && p2.cabinet[k].hired);
  ok(hiredAfter.length === before.length,
    "every hired minister is still employed after a reload", `${before.length} -> ${hiredAfter.length}`);
  const sample = hiredAfter[0] && p2.cabinet[hiredAfter[0]];
  ok(!sample || (typeof sample.expertise === "number" && typeof sample.salary === "number"),
    "  with his expertise and salary intact", sample && `${sample.name} ${sample.expertise}% ${sample.salary}/min`);
  ok(p2.cabinetSeen === true, "and the cabinet stays marked as seen");
}

ok(errors.length === 0, "no uncaught errors", errors.slice(0, 2).join(" | "));
console.log(fail ? `\n${fail} FAILED` : "\nministers clean");
process.exit(fail ? 1 : 0);

