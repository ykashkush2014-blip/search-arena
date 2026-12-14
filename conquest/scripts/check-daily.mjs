// The daily mission, as the player described it: one continent split between
// two named alliances, each holding half of it, and no peace until one camp has
// taken the other. This gate starts the mission for real (in the shipped bundle)
// and checks the halves, the names, the camps' allegiances and the end rule.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM, VirtualConsole } from "jsdom";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(root, "dist/conquest.html"), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  win.HTMLElement.prototype.getBoundingClientRect = () => ({ width: 1200, height: 700, top: 0, left: 0, right: 1200, bottom: 700, x: 0, y: 0 });
  win.requestAnimationFrame = (cb) => setTimeout(() => cb(16), 16);
  win.RTCPeerConnection = class { close() {} };
}

let fail = 0;
const ok = (c, m, x = "") => { console.log(`${c ? "OK  " : "FAIL"} ${m}${x ? " — " + x : ""}`); if (!c) fail++; };

const errors = [];
const vc = new VirtualConsole();
vc.on("jsdomError", (e) => {
  const m = String(e.message || e);
  if (!/Not implemented|WebSocket|AudioContext|RTCPeerConnection/i.test(m)) errors.push(m.slice(0, 200));
});
const dom = new JSDOM(html, {
  runScripts: "dangerously", pretendToBeVisual: true, url: "https://x.test/", virtualConsole: vc,
  beforeParse(win) { stubCanvas(win); win.localStorage.setItem("conquest.lang", "ar"); },
});
const win = dom.window;
const doc = win.document;
await sleep(900);

// Start today's mission from the menu, exactly as a player would.
const cards = [...doc.querySelectorAll("#mode-grid .mode-card")];
const duelCard = cards.find((c) => /المهام اليومية|مهمة اليوم|Daily/.test(c.textContent));
ok(!!duelCard, "the menu has the daily-mission card", duelCard ? duelCard.textContent.slice(0, 40) : "missing");
// The player asked for the alliance picture on this card to be removed: the
// mission says what it is in one line, and the illustration made the menu card
// taller than every other one.
ok(!duelCard?.querySelector("canvas.mode-mini"), "  the card no longer carries the alliance picture");
ok(!duelCard?.querySelector(".mini-legend"), "  nor the camp names under it");
duelCard?.click();
await sleep(200);
doc.getElementById("btn-play")?.click();
await sleep(1400);

const canvas = doc.getElementById("map");
const game = canvas?.__game;
ok(!!game, "the mission starts a match");
if (game) {
  console.log("mission:", JSON.stringify(game.duel?.regionName), "| camps:", game.duel?.camps?.my?.nameAr, "vs", game.duel?.camps?.rival?.nameAr);
  ok(!!game.duel, "the match is a daily mission");
  ok(/حلف|Pact/.test(game.duel?.camps?.my?.nameAr || ""), "the camps have names", `${game.duel?.camps?.my?.nameAr} / ${game.duel?.camps?.rival?.nameAr}`);
  const my = game.duel.camps.my;
  const rv = game.duel.camps.rival;
  const share = my.cells / (my.cells + rv.cells);
  ok(share > 0.38 && share < 0.62, "the two camps split the continent", `${(share * 100).toFixed(0)}% / ${(100 - share * 100).toFixed(0)}%`);
  ok(my.countries.length >= 3 && rv.countries.length >= 3, "each side is an alliance, not one country", `${my.countries.length} vs ${rv.countries.length}`);
  // What the player is TOLD the goal is. The mission is won by taking the other
  // camp (checkEnd returns from the camp rule before the 50% test), but the HUD
  // was still printing the ordinary conquest goal — "سيطر على ٥٠% من الأرض" —
  // right under a mission line saying no peace is possible until one side takes
  // it all. The two have to agree.
  const objText = (doc.getElementById("obj-text")?.textContent || "").trim();
  const goalLabel = (doc.getElementById("goal-label")?.textContent || "").trim();
  ok(/نصف/.test(objText) && !/سيطر على/.test(objText),
    "the mission HUD asks for the other camp's half, not 50% of the world", objText);
  ok(/نصف/.test(goalLabel) && !/%/.test(goalLabel),
    "and the goal row agrees with it", goalLabel);
  const shownPct = (doc.getElementById("obj-val")?.textContent || "").trim();
  ok(/[0-9٠-٩]/.test(shownPct), "with a live share of the camp war", shownPct);
  // The number must be the camp war's share, not the continent's: a two-camp
  // mission starts at roughly half, while the conquest ratio over the whole
  // continent reads about 8% from a corner of Africa. Reading the wrong one
  // made the HUD show ٨.٤% next to a goal that could never move.
  const shownN = Number(shownPct.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[^0-9.]/g, ""));
  ok(shownN > 25 && shownN < 75, "  and it is the camp's share, not the 8% continent slice", String(shownN));
  ok(!doc.getElementById("obj-mission")?.hidden, "the mission line is printed, not left hidden");
  // Everybody on the map is in exactly one camp, and the two camps are at war.
  let both = 0, atWar = 0, alliesPeace = 0;
  for (const n of game.nations.values()) {
    if (!n.duelSide) both++;
    if (n.duelSide === 1) for (const m of game.nations.values()) if (m.duelSide === 2 && n.war.has(m.id)) atWar++;
    if (n.duelSide === 1) for (const m of game.nations.values()) if (m.duelSide === 1 && n.id !== m.id && !n.war.has(m.id)) alliesPeace++;
  }
  ok(both === 0, "every nation is in a camp");
  ok(atWar > 0, "the camps start at war", `${atWar} war pairs`);
  ok(alliesPeace > 0, "allies inside a camp are not at war with each other", `${alliesPeace} peaceful pairs`);
  // The end rule: reaching the ordinary land goal must NOT end the mission.
  game.result = null;
  game.campGoal = { side: 1 };
  game.goal = 0.2;
  game.checkGoal();
  ok(game.result === null, "the mission does not end at the ordinary land goal", String(game.result));
  // Taking the other camp does.
  const enemy = [...game.nations.values()].filter((n) => n.duelSide === 2);
  for (const n of enemy) n.alive = false;
  game.checkGoal();
  ok(game.result === "win", "taking the other camp wins the mission", String(game.result));
}
// ---- campmates never fight each other ------------------------------------
if (game) {
  // Start a fresh mission and run it for a few minutes of game time: the
  // reported bug was two nations of the same camp declaring war on each other
  // about 40 seconds in, because the AI's ordinary target list still contained
  // its own campmates.
  const side = (n) => n.duelSide;
  let traitors = 0;
  let firstAt = null;
  for (let i = 0; i < 600; i++) {
    game.update(0.5);
    for (const n of game.nations.values()) {
      if (!n.alive) continue;
      for (const id of n.war) {
        const m = game.byId[id];
        if (!m || !m.alive || m.id === n.id) continue;
        if (side(n) === side(m)) {
          traitors++;
          if (firstAt == null) firstAt = game.time.toFixed(0);
        }
      }
    }
    if (traitors) break;
  }
  ok(traitors === 0, "campmates never go to war with each other", traitors ? `${traitors} pairs, first at ${firstAt}s` : "300s of game time");
  // The mission must open framed on its continent, not on the whole planet.
  const R = doc.getElementById("map")?.__renderer;
  if (R) {
    const w2 = R.world;
    let land = 0, seen = 0;
    for (let i = 0; i < w2.size; i++) {
      if (w2.owner[i] < 0) continue;
      land++;
      const sx = ((i % w2.w) - R.cam.x) * R.cam.zoom;
      const sy = (((i / w2.w) | 0) - R.cam.y) * R.cam.zoom;
      if (sx >= 0 && sy >= 0 && sx <= R.viewW && sy <= R.viewH) seen++;
    }
    ok(seen / Math.max(1, land) > 0.4, "the mission opens on its own continent", `${Math.round((seen / land) * 100)}% of the region in frame`);
  }
}

  // The map must show the two camps at a glance. This was silently missing: the
  // camp overlay existed in the renderer but nothing ever handed it the camps,
  // so a mission was fought on a map of ordinary nation colours.
  const campApp = doc.getElementById("map")?.__app;
  const cset = campApp?.renderer?.camps;
  ok(!!cset, "the map paints the two camps");
  if (cset) {
    const me = game.nations.get(game.playerId) || [...game.nations.values()].find((n) => n.isPlayer);
    const rv = game.byId[game.duel?.rivalId];
    ok(cset.sides.get(me?.id) === 1 && cset.sides.get(rv?.id) === 2, "  each camp is on its own side of the paint",
      `you ${cset.sides.get(me?.id)} / rival ${cset.sides.get(rv?.id)}`);
    ok(cset.leader === me?.id, "  and your own country is picked out on it", `leader ${cset.leader} = you ${me?.id}`);
    ok(cset.mine[0] > cset.theirs[0] && cset.theirs[2] < cset.mine[2], "  the two camp colours differ (gold vs red)",
      `mine ${cset.mine} theirs ${cset.theirs}`);
  }
  // Leaving the mission for ordinary play must clear the camps with it: abandon
  // goes straight back to the menu, then ordinary play starts a plain world.
  doc.getElementById("btn-abandon")?.click();
  await sleep(600);
  [...doc.querySelectorAll("#mode-grid .mode-card")][0]?.click();
  await sleep(200);
  doc.getElementById("btn-play")?.click();
  await sleep(900);
  doc.querySelectorAll("#country-list .list-item")[0]?.click();
  await sleep(500);
  (doc.getElementById("btn-start-game") || doc.getElementById("btn-play"))?.click();
  await sleep(1500);
  const plainApp = doc.getElementById("map")?.__app;
  ok(!!plainApp, "ordinary play starts after the mission");
  if (plainApp) ok(!plainApp.renderer?.camps, "  and it does not inherit the mission's two camps");

ok(errors.length === 0, "no uncaught errors", errors.join(" | "));

console.log(fail ? `\n${fail} FAILED` : "\ndaily mission clean");
process.exit(fail ? 1 : 0);
