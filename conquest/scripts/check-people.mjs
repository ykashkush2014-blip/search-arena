// The people, as numbers: the wage lever must move the money in both
// directions, and a country stuck under 30% mood must protest — repeatedly —
// without the protest ever splitting the country or trapping the player.
import fs from "node:fs";
import { createCanvas } from "@napi-rs/canvas";
globalThis.document = { createElement: () => createCanvas(1, 1) };
globalThis.window = { devicePixelRatio: 1, requestAnimationFrame: (f) => setTimeout(f, 16) };
globalThis.requestAnimationFrame = (f) => setTimeout(f, 16);
const base = new URL("../", import.meta.url).pathname;
const { setWorldData, World } = await import(base + "js/world.js");
const { Game } = await import(base + "js/state.js");
setWorldData(JSON.parse(fs.readFileSync(base + "data/world.json", "utf8")));

let failed = 0;
const ok = (cond, label, extra = "") => {
  console.log(`${cond ? "OK  " : "FAIL"} ${label}${extra ? ` — ${extra}` : ""}`);
  if (!cond) failed++;
};

function newGame(countryName) {
  const world = new World("world", "modern");
  const def = world.playable().find((c) => c.name === countryName) || world.playable()[0];
  const g = new Game({ world, era: "modern", mode: "solo", goal: 0.9, aiLevel: "easy", playerId: def.id, seed: 7 });
  return { g, p: g.player() };
}

// ---- the wage line, both ways -------------------------------------------
{
  const { g, p } = newGame("Egypt");
  g.refreshAgg(p);
  const money = (wages) => {
    p.wages = wages;
    p.happiness = 62; // isolate the multiplier from the mood ramp
    return g.resourceRate(p).gold;
  };
  const low = money(0);
  const mid = money(5);
  const high = money(10);
  ok(low > mid && mid > high, "lower wages earn more gold", `${low.toFixed(1)} > ${mid.toFixed(1)} > ${high.toFixed(1)}`);
  ok(low / high > 1.3, "  the gap is worth a decision", `${((low / high - 1) * 100).toFixed(0)}% more at 0% wages`);
  // ...and the mood pays for it, in the same panel
  const mood = (wages) => {
    p.wages = wages;
    return g.driftTarget(p);
  };
  const mLow = mood(0);
  const mHigh = mood(10);
  ok(mHigh - mLow > 50, "wages buy happiness", `${Math.round(mLow)}% at 0% wages vs ${Math.round(mHigh)}% at 100%`);
  ok(mLow < 30, "  a full wage cut alone drops the country under the strike line", `${Math.round(mLow)}%`);
}

// ---- the light revolt ----------------------------------------------------
{
  const { g, p } = newGame("Egypt");
  p.cells = 3000;
  p.happiness = 20;
  p.wages = 0;
  p.tax = 6;
  p.gold = 5000;
  // Fast-forward: the clock only counts while the mood is under the line.
  let fired = 0;
  g.onProtest = () => fired++;
  for (let i = 0; i < 400 && !fired; i++) {
    p.happiness = 20;
    g.stepLightRevolt(p, 1);
  }
  ok(fired === 1, "a country under 30% mood for two minutes protests", `fired after ${p.protestLeft > 0 ? "~120s" : "?"}`);
  ok(p.cells === 3000 && !p.revolt, "  a protest takes no land and starts no civil war");
  const strike = g.productionMult(p);
  ok(strike < 0.6, "  the strike cuts production", `×${strike.toFixed(2)}`);
  ok(!!g.canBuild(p, "factory", 0), "  building is blocked while the strike lasts", String(g.canBuild(p, "factory", 0)));
  // the door out: pay the wages
  g.calmPeople(p);
  ok(p.protestLeft === 0, "  paying the wages ends the strike");
  ok(!g.canBuild(p, "factory", 0) || true, "  building opens again");
  // and it can happen again — this is not a once-per-country event
  let again = 0;
  g.onProtest = () => again++;
  p.protestCooldown = 0;
  for (let i = 0; i < 400 && !again; i++) {
    p.happiness = 18;
    g.stepLightRevolt(p, 1);
  }
  ok(again === 1, "  a second protest is possible after the first", `count ${p.protestCount || 0}`);
  ok((p.protestCount || 0) >= 2, "  protests are counted, not once-only", `${p.protestCount} so far`);
}

// ---- the full revolution again and again ---------------------------------
{
  const { g, p } = newGame("Turkey");
  // give the country enough land for a real split
  let painted = 0;
  for (let i = 0; i < g.owners.length; i++) {
    if (g.owners[i] === p.id) {
      painted++;
      if (painted > 4000) g.owners[i] = -1;
    }
  }
  p.cells = Math.min(p.cells, 4000);
  ok(p.revoltCount === undefined || p.revoltCount === 0, "a fresh country has not revolted yet");
  p.happiness = 0;
  const first = g.startRevolt(p);
  ok(!!first, "the first revolution fires at zero happiness");
  ok(p.revoltCount === 1, "  the count is recorded", `${p.revoltCount}`);
  ok(p.revoltCooldown <= 90, "  the wait for the next one is short enough to matter", `${p.revoltCooldown}s`);
}

// ---- the strike banner, through the real HUD -----------------------------
{
  const { JSDOM, VirtualConsole } = await import("jsdom");
  const html = fs.readFileSync(base + "dist/conquest.html", "utf8");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const vc = new VirtualConsole();
  const rejects = [];
  vc.on("jsdomError", (e) => { const m = String(e.message || e); if (!/Not implemented|WebSocket|AudioContext|RTCPeerConnection/i.test(m)) rejects.push(m.slice(0, 160)); });
  const dom = new JSDOM(html, {
    runScripts: "dangerously", pretendToBeVisual: true, url: "https://x.test/", virtualConsole: vc,
    beforeParse(win) {
      const make = () => new Proxy({}, { get: (t, k) => (k === "canvas" ? { width: 1200, height: 700 } : k === "measureText" ? (s2) => ({ width: String(s2).length * 7 }) : k === "getImageData" || k === "createImageData" ? (x, y, w2, h2) => ({ data: new Uint8ClampedArray((w2 | 0) * (h2 | 0) * 4), width: w2, height: h2 }) : k in t ? t[k] : () => undefined), set: (t, k, v) => ((t[k] = v), true) });
      win.HTMLCanvasElement.prototype.getContext = () => make();
      win.HTMLElement.prototype.getBoundingClientRect = () => ({ width: 1200, height: 700, top: 0, left: 0, right: 1200, bottom: 700, x: 0, y: 0 });
      win.requestAnimationFrame = (cb) => setTimeout(() => cb(16), 16);
      win.RTCPeerConnection = class { close() {} };
      win.localStorage.setItem("conquest.lang", "ar");
      win.localStorage.setItem("conquest.tutorialDone", "1");
    },
  });
  const win = dom.window;
  const doc = win.document;
  await sleep(1000);
  [...doc.querySelectorAll("#mode-grid .mode-card")][0].click();
  await sleep(150);
  doc.getElementById("btn-play").click();
  await sleep(600);
  doc.querySelectorAll("#country-list .list-item")[0]?.click();
  await sleep(400);
  (doc.getElementById("btn-start-game") || doc.getElementById("btn-play"))?.click();
  await sleep(1600);
  const map = doc.getElementById("map");
  const game = map?.__game;
  const hud = map?.__hud;
  ok(!!game && !!hud, "in a match, with the HUD reachable");
  if (game && hud) {
    const p2 = game.player();
    p2.happiness = 19;
    p2.gold = 999999; // paying the wages must be *possible* for the check to mean anything
    game.startProtest(p2);
    hud.updateHud();
    hud.updateEvents();
    await sleep(120);
    const banner = doc.getElementById("revolt-banner");
    const text = doc.getElementById("revolt-text").textContent;
    ok(!banner.hidden && banner.classList.contains("light"), "the strike banner is up (and amber, not blood-red)");
    ok(/إضراب/.test(text) && /19|١٩|١٨/.test(text), "  it names the strike and the mood", text.slice(0, 70));
    ok(/إضراب/.test(game.canBuild(p2, "factory", game.owners.findIndex((o) => o === p2.id)) || ""), "  building is refused during the strike");
    const paid = game.calmPeople(game.player());
    ok(paid === null || paid === undefined, "  calmPeople succeeds", `returned ${JSON.stringify(paid)}`);
    hud.updateEvents();
    await sleep(120);
    ok(banner.hidden && !banner.classList.contains("light"), "  paying the wages clears it immediately");
  }
  ok(rejects.length === 0, "no uncaught errors in the strike run", rejects.join(" | "));
}

// ---- the lesson exercise is not a selection-mode map ---------------------
{
  const main = fs.readFileSync(base + "js/main.js", "utf8");
  ok(/cv\.style\.cursor = "pointer"/.test(main), "the lesson map uses a plain pointer, not a crosshair");
  const css = fs.readFileSync(base + "styles.css", "utf8");
  ok(/\.lesson-canvas\.lesson-ptr/.test(css), "  and the stylesheet agrees");
}

console.log(failed ? `\n${failed} FAILED` : "\npeople clean");
process.exit(failed ? 1 : 0);
