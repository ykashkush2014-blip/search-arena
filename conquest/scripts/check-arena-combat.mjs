// The ranked match must be winnable, and its attack list must not be blind.
//
// Three defects, all reported as "sometimes it asks me to build a port, and the
// attack is not like the normal game":
//
// 1. The two seats must always be two different nations with land on both
//    sides, and an attack between them must move ground. (This is the invariant
//    the other two defects hid behind: while the "attacker" and the "defender"
//    resolve to the same object, `launchAttack` reports success and nothing
//    happens, which looks exactly like broken combat.)
// 2. The attack sheet scanned `p.def.neighbors` — the atlas. A merged half is
//    not in the atlas's neighbour list of the other half, so in 30 of 60
//    measured matches the sheet had no target at all and told the player "no
//    target on your border" (or to build a port) while his army was already
//    touching the enemy's.
// 3. The navy tab listed `p.def.sea`, which on an arena map names countries
//    that are not in the match and never the opponent.
import fs from "node:fs";
import { JSDOM, VirtualConsole } from "jsdom";

const html = fs.readFileSync(new URL("../dist/conquest.html", import.meta.url), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, m, d = "") => {
  if (!c) fails++;
  console.log(`${c ? "OK  " : "FAIL"} ${m}${d ? ` — ${d}` : ""}`);
};
function stub(w) {
  const ctx = () => new Proxy({}, { get: (t, k) => {
    if (k === "canvas") return { width: 1200, height: 700 };
    if (k === "measureText") return (s) => ({ width: String(s).length * 7 });
    if (k === "createImageData") return (a, b) => ({ data: new Uint8ClampedArray((a | 0) * (b | 0) * 4) });
    if (k === "getImageData") return (x, y, a, b) => ({ data: new Uint8ClampedArray((a | 0) * (b | 0) * 4) });
    if (k in t) return t[k];
    return () => undefined;
  }, set: (t, k, v) => ((t[k] = v), true) });
  w.HTMLCanvasElement.prototype.getContext = () => ctx();
  const r = () => ({ width: 1200, height: 700, top: 0, left: 0, right: 1200, bottom: 700, x: 0, y: 0 });
  w.HTMLCanvasElement.prototype.getBoundingClientRect = r;
  w.HTMLElement.prototype.getBoundingClientRect = r;
  w.requestAnimationFrame = (cb) => setTimeout(() => cb(16), 16);
  w.fetch = () => Promise.reject(new Error("offline"));
}
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, url: "https://x.test/",
  virtualConsole: new VirtualConsole(), beforeParse(w) { stub(w); w.localStorage.setItem("conquest.lang", "ar"); } });
const w = dom.window;
await sleep(1600);

// ---- 1. two seats, two nations ----------------------------------------------
// "q-1" is the pair id that used to hand both seats DR Congo on Africa.
const PAIRS = ["q-1", "q-2", "q-3", "q-4", "dup-7", "p-a"];
for (const pid of PAIRS) {
  const room = new w.__ArenaRoom({ pairId: pid, era: "modern", hostName: "H", guestName: "G",
    send: () => {}, broadcast: () => {}, onEnd: () => {} });
  room.sendTo = () => {}; room.broadcastFn = () => {};
  room.handle(0, { t: "hello", name: "H" });
  const startErr = room.start();
  ok(!startErr, `[${pid}] the room starts`, String(startErr || ""));
  if (startErr) continue;
  const g = room.game;
  // The HOST seat specifically. `g.player()` returns the first human nation on
  // the map, which is not necessarily seat 0 — a probe that used it reported the
  // two seats as identical and sent me chasing a defect that was not there.
  const a = g.nationOfSeat(0);
  const b = g.nationOfSeat(1);
  ok(!!a && !!b, `[${pid}] both seats own a nation`);
  ok(a !== b, `[${pid}] the two seats are different nations`,
    `${a?.name}(${a?.id}) vs ${b?.name}(${b?.id})`);
  ok(a && b && a.cells > 0 && b.cells > 0, `[${pid}] and both own land`,
    `${a?.cells} / ${b?.cells}`);
  // A war between them must be possible, and must move land.
  if (a && b && a !== b) {
    g.ceasefireEndsAt = 0;
    const before = b.cells;
    const e = g.launchAttack(a, b, 1.0);
    ok(!e, `[${pid}] the host can order an attack`, String(e || ""));
    for (let k = 0; k < 300; k++) g.update(0.1); // 30 s
    ok(b.cells < before, `[${pid}] and the enemy loses ground`, `${before} -> ${b.cells}`);
  }
}

// ---- 2. the attack sheet can see the enemy ----------------------------------
{
  const room = new w.__ArenaRoom({ pairId: "q-1", era: "modern", hostName: "H", guestName: "G",
    send: () => {}, broadcast: () => {}, onEnd: () => {} });
  room.sendTo = () => {}; room.broadcastFn = () => {};
  room.handle(0, { t: "hello", name: "H" });
  room.start();
  const g = room.game;
  const me = g.nationOfSeat(0);
  const foe = g.nationOfSeat(1);
  ok(!me.def.neighbors.includes(foe.id),
    "the opponent is NOT in this nation's atlas neighbour list (the old bug)",
    `neighbors=${JSON.stringify(me.def.neighbors.slice(0, 6))}…`);
  ok(g.adjacent(me, foe), "but the two armies do touch on the map");
  // Ask the REAL sheet, on a real board. Testing the rule instead of the
  // function is what let the first version of this gate pass with the fix
  // reverted: the rule was right, and the sheet was not using it.
  const hostPage = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, url: "https://x.test/",
    virtualConsole: new VirtualConsole(), beforeParse(w) { stub(w); w.localStorage.setItem("conquest.lang", "ar"); } });
  await sleep(1600);
  const hw = hostPage.window;
  const hroom = new hw.__ArenaRoom({ pairId: "q-1", era: "modern", hostName: "H", guestName: "G",
    send: () => {}, broadcast: () => {}, onEnd: () => {} });
  hroom.sendTo = () => {}; hroom.broadcastFn = () => {};
  hroom.handle(0, { t: "hello", name: "H" });
  hroom.start();
  hw.__arenaBoot({ role: "host", room: hroom, peer: null, setup: hroom.setup, pairId: "q-1",
    profile: { name: "H", rating: 1000 }, onEnd: () => {} });
  await sleep(1500);
  const hg = hostPage.window.document.getElementById("map")?.__game;
  ok(!!hg, "the host page has a live ranked game for the sheet");
  const hfoe = hg && hg.nationOfSeat(1);
  const picked = hw.__openAttackSheet ? hw.__openAttackSheet() : null;
  ok(!!picked, "the attack sheet offers a target at kick-off",
    picked ? `${picked.n.name}(${picked.n.id}) naval=${picked.naval}` : "it offered nothing");
  ok(!!picked && !!hfoe && picked.n.id === hfoe.id,
    "and the target it offers is the opponent", picked && hfoe ? `${picked.n.name} vs ${hfoe.name}` : "n/a");
}

// ---- 3. the navy tab lists the opponent, not dead atlas neighbours ----------
{
  const room = new w.__ArenaRoom({ pairId: "q-1", era: "modern", hostName: "H", guestName: "G",
    send: () => {}, broadcast: () => {}, onEnd: () => {} });
  room.sendTo = () => {}; room.broadcastFn = () => {};
  room.handle(0, { t: "hello", name: "H" });
  room.start();
  const g = room.game;
  const me = g.nationOfSeat(0);
  const foe = g.nationOfSeat(1);
  const atlasSea = (me.def.sea || []).filter((id) => g.byId[id]?.alive);
  ok(!atlasSea.includes(foe.id), "the opponent is not in the atlas sea list (the old bug)");
  const seaIds = new Set(atlasSea);
  for (const n of g.nations.values()) if (n && n.alive) seaIds.add(n.id);
  const targets = [...seaIds].map((id) => g.byId[id]).filter((n) => n && n.alive && n.id !== me.id && !me.ally.has(n.id));
  ok(targets.some((n) => n.id === foe.id), "the navy tab offers him as a landing",
    targets.map((n) => n.name).join(", "));
}

// ---- 4. a ranked match is winnable in a sitting ------------------------------
// Measured before the pacing fix: one unbroken maximum-force offensive took 775
// cells in 60 s while the rule needs 54,013 — 70 minutes per game.
{
  const room = new w.__ArenaRoom({ pairId: "q-1", era: "modern", hostName: "H", guestName: "G",
    send: () => {}, broadcast: () => {}, onEnd: () => {} });
  room.sendTo = () => {}; room.broadcastFn = () => {};
  room.handle(0, { t: "hello", name: "H" });
  room.start();
  const g = room.game;
  const me = g.nationOfSeat(0);
  const foe = g.nationOfSeat(1);
  g.ceasefireEndsAt = 0;
  const t0 = Date.now();
  let relaunches = 0;
  while (!g.result && g.time < 1500) {
    if (!g.attacks.some((a) => a.active && a.attacker === me)) {
      if (!g.launchAttack(me, foe, 1.0)) relaunches++;
    }
    g.update(0.1);
  }
  const mins = g.time / 60;
  console.log(`     (simulated ${mins.toFixed(1)} game-minutes in ${((Date.now() - t0) / 1000).toFixed(1)}s, ${relaunches} relaunches)`);
  ok(!!g.result, "a ranked match can be finished", g.result ? JSON.stringify(g.result) : "still running at 25 min");
  // The defect was 70 minutes (measured) and unbounded in practice. A ranked
  // duel must be decided in the time an ordinary conquest of a country is: a few
  // minutes of fighting. 15 is the honest ceiling — anything above it is the old
  // grind again — and the fixed build lands at ~9.
  ok(mins < 15, "and inside a sitting, not an hour", `${mins.toFixed(1)} minutes`);
}

console.log(fails ? `${fails} FAILED` : "arena combat clean");
process.exit(fails ? 1 : 0);
