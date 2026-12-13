// A GUEST must be able to attack the neighbour his army is touching.
//
// The reported screenshot: five stacked toasts reading "هذه الدولة ليست على حدودك
// — ابنِ ميناء للغزو البحري" over a ranked match where the two halves met along
// one long continental line. The player was looking at the shared frontier and
// the game was telling him to build a navy.
//
// Root cause, measured on the real build: NetMirror overrode
//   game.adjacent = (a, b) => a.def.neighbors.includes(b.id)
// — the STATIC ATLAS. The two sides of a ranked match are merged halves of a
// continent and are not atlas neighbours, so on the guest every adjacency test
// was false, every order was classified as amphibious, and launchAttack()
// answered "تحتاج ميناء للغزو البحري". `me.frontier` was empty too, because the
// wire carries the ownership grid but not the border registry.
//
// This gate runs the whole guest path: real ArenaRoom -> real state message ->
// routeIncoming -> the guest's own game object -> adjacent() -> launchAttack().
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
const page = async () => {
  const errs = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => errs.push(String((e && e.message) || e)));
  const d = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, url: "https://x.test/",
    virtualConsole: vc, beforeParse(w) { stub(w); w.localStorage.setItem("conquest.lang", "ar"); } });
  await sleep(1600);
  return { w: d.window, doc: d.window.document, errs };
};

const PAIRS = ["q-1", "q-2", "q-4"];
for (const pid of PAIRS) {
  const host = await page();
  const wire = [];
  const room = new host.w.__ArenaRoom({ pairId: pid, era: "modern", hostName: "H", guestName: "G",
    send: () => {}, broadcast: () => {}, onEnd: () => {} });
  room.sendTo = (s, m) => { if (s !== 0) wire.push(m); };
  room.broadcastFn = (m) => wire.push(m);
  room.handle(0, { t: "hello", name: "H" });
  room.start();
  const st = wire.find((m) => m && m.t === "state" && m.phase === "playing");
  ok(!!st, `[${pid}] the host broadcasts a playing state`);

  const guest = await page();
  guest.w.__routeIncoming(false, st);
  await sleep(1600);
  const g = guest.doc.getElementById("map")?.__game;
  ok(!!g, `[${pid}] the guest has a game`);
  if (!g) continue;
  const me = g.player();
  const foe = g.nationOfSeat(1 - g.mySeat);
  ok(!!me && !!foe && me !== foe, `[${pid}] the guest and the opponent are different nations`,
    `${me?.name}(${me?.id}) vs ${foe?.name}(${foe?.id})`);
  if (!me || !foe || me === foe) continue;

  // 1. The border registry has to exist on this client at all.
  ok(me.frontier.size > 0, `[${pid}] the guest's nation has a border on the board`,
    `frontier ${me.frontier.size} cells`);

  // 2. Adjacency must be answered from the board, not the atlas.
  const atlasSays = !!(me.def?.neighbors || []).includes(foe.id);
  // Only meaningful when the atlas really is blind; reported, not required, so a
  // pair that happens to share an atlas border does not fail the gate.
  console.log(`     (atlas neighbour? ${atlasSays} — neighbours ${JSON.stringify((me.def?.neighbors || []).slice(0, 5))}…)`);
  ok(g.adjacent(me, foe), `[${pid}] yet the guest sees the shared frontier`);

  // 3. And an attack must be a LAND attack, not a naval one demanding a port.
  ok(!g.hasPort(me), `[${pid}] the guest owns no port, so a naval order is impossible`);
  const err = g.launchAttack(me, foe, 0.5);
  ok(err !== "تحتاج ميناء للغزو البحري", `[${pid}] the guest is not asked to build a port`, String(err || "no error"));
  ok(!err, `[${pid}] the guest's attack is accepted`, String(err || "accepted"));
  const atk = g.attacks.find((a) => a.active);
  ok(!!atk && atk.naval === false, `[${pid}] and it is a land offensive`,
    atk ? `naval=${atk.naval}` : "no active attack");

  // 4. The guest's own simulation must not declare the match over.
  //    A ranked half IS half the continent, so any rule that ends the match at
  //    "own 50% of the land" fires on the first simulation step and freezes the
  //    board — every later update() returns at the top because a finished game
  //    does not step. That is what "the attack does nothing" looked like.
  g.update(0.1);
  g.update(0.1);
  ok(g.result == null, `[${pid}] the guest's match is still being played after two steps`,
    g.result ? `result=${JSON.stringify(g.result)}` : "running");
  ok(g.time > 0.15, `[${pid}] and its clock advances`, `time=${g.time}`);

  // 5. Ground actually changes hands.
  const before = foe.cells;
  for (let k = 0; k < 200; k++) g.update(0.1);
  ok(foe.cells < before, `[${pid}] and the enemy loses ground on the guest's screen`, `${before} -> ${foe.cells}`);
  ok(guest.errs.length === 0, `[${pid}] no uncaught errors`, guest.errs.join(" | "));
}

console.log(fails ? `${fails} FAILED` : "guest attack clean");
process.exit(fails ? 1 : 0);
