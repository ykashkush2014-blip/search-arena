// A ranked duel must be decided in about three minutes, not seven.
//
// Reported: "the conquest is slow and doesn't work like the ordinary game."
// Measured on the shipped build, with a real army behind the offensive:
//   * the front drew 114 000 men in 45 s while recruitment replaced 1 090/s,
//     so it bled down to a third of its strength and the capture rate fell from
//     177 cells/s to 80 — the offensive visibly starved while the player watched;
//   * the defender met the attack with 55% of an army that kept growing, so the
//     attacker/defender ratio fell from 1.97 to 1.67 the longer he pushed. Every
//     second of attacking made the match HARDER, which is the opposite of a duel;
//   * the pace divisor was 240 s of sustained pressure, which on a 55 000-cell
//     half meant ~440 s to a decision.
// The fix is scoped to `game.arena`, so the ordinary game keeps its pacing.
//
// This gate measures a whole match, not a formula: how long until it ends, and
// whether the capture rate holds up instead of decaying.
import fs from "node:fs";
import { JSDOM, VirtualConsole } from "jsdom";

const html = fs.readFileSync(new URL("../dist/conquest.html", import.meta.url), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (cond, label, extra = "") => {
  console.log(`${cond ? "OK  " : "FAIL"} ${label}${extra ? ` — ${extra}` : ""}`);
  if (!cond) failures++;
};

function stub(w) {
  const c = () =>
    new Proxy(
      {},
      {
        get(t, k) {
          if (k === "canvas") return { width: 1200, height: 700 };
          if (k === "measureText") return (s) => ({ width: String(s).length * 7 });
          if (k === "createImageData") return (a, b) => ({ data: new Uint8ClampedArray((a | 0) * (b | 0) * 4) });
          if (k === "getImageData") return (x, y, a, b) => ({ data: new Uint8ClampedArray((a | 0) * (b | 0) * 4) });
          if (k in t) return t[k];
          return () => undefined;
        },
        set: (t, k, v) => ((t[k] = v), true),
      },
    );
  w.HTMLCanvasElement.prototype.getContext = () => c();
  const r = () => ({ width: 1200, height: 700, top: 0, left: 0, right: 1200, bottom: 700, x: 0, y: 0 });
  w.HTMLCanvasElement.prototype.getBoundingClientRect = r;
  w.HTMLElement.prototype.getBoundingClientRect = r;
  w.requestAnimationFrame = () => 0;
  w.fetch = () => Promise.reject(new Error("offline"));
}

const d = new JSDOM(html, {
  runScripts: "dangerously", pretendToBeVisual: true, url: "https://x.test/",
  virtualConsole: new VirtualConsole(),
  beforeParse(w) { stub(w); w.localStorage.setItem("conquest.lang", "ar"); },
});
await sleep(900);
const w = d.window;
const room = new w.__ArenaRoom({
  pairId: "pace-1", era: "modern", hostName: "H", guestName: "G",
  send: () => {}, broadcast: () => {}, onEnd: () => {},
});
room.sendTo = () => {};
room.broadcastFn = () => {};
room.handle(0, { t: "hello", name: "H" });
room.start();
const g = room.game;
ok(!!g.arena, "the match is ranked");
const A = g.nationOfSeat(0);
const B = g.nationOfSeat(1);
const half = Math.max(g.arenaRule.start[0], g.arenaRule.start[1]);
ok(half > 10000, "each half is a continent-half", `${half} cells`);

g.ceasefireEndsAt = 0;

// A real player re-orders when a front dies; do the same so the match is paced
// by the game, not by one abandoned offensive.
let t = 0;
let relaunches = 0;
const rates = [];
let lastCells = B.cells;
let lastMark = 0;
g.launchAttack(A, B, 1);
while (t < 300 && !g.result) {
  g.update(0.08);
  t += 0.08;
  if (t - lastMark >= 10) {
    rates.push((lastCells - B.cells) / (t - lastMark));
    lastCells = B.cells;
    lastMark = t;
  }
  if (!g.attacks.some((a) => a.active) && A.army > 20000 && !g.result) {
    g.launchAttack(A, B, 1);
    relaunches++;
  }
}
ok(!!g.result, "the match reaches a decision", `result "${g.result}" at t=${t.toFixed(0)}s`);
ok(t <= 240, "inside four minutes of play", `${t.toFixed(0)}s`);

// The capture rate must not decay: an offensive that starves is the defect.
const early = rates.slice(0, 3).reduce((s, v) => s + v, 0) / Math.max(1, rates.slice(0, 3).length);
const late = rates.slice(-3).reduce((s, v) => s + v, 0) / Math.max(1, rates.slice(-3).length);
ok(early > 50, "the front takes ground fast from the start", `${early.toFixed(0)} cells/s`);
ok(late > early * 0.6, "and keeps its pace instead of starving", `${early.toFixed(0)} -> ${late.toFixed(0)} cells/s`);

// Recruitment has to be able to refill the army that fights here.
const p = g.player();
const refill = g.capacityOf(p) / Math.max(1, g.troopRate(p));
ok(refill < 120, "the army can be rebuilt inside two minutes", `${refill.toFixed(0)}s to refill ${Math.round(g.capacityOf(p))}`);

console.log(`relaunches: ${relaunches}`);
console.log(failures === 0 ? "arena pace clean" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
