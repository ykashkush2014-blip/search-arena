// The guest's army must grow like a real one.
//
// The shipped defect this exists to catch: the mirror overrode `troopRate` with
// `() => 0` and `capacityOf` with `n.cap || 1`, while every mirror nation started
// with `cap: 1`. The guest therefore recruited ZERO soldiers and his ceiling was a
// single man, so his army froze at whatever it booted with — visibly "٧.٢٨ك / ٧.٢٨ك"
// on screen — while the host's side recruited normally and rolled over him.
//
// A passing attack gate does not imply a playable economy: that gate was green
// while recruitment was zero. So this one asserts the economy directly, on the
// mirror, over simulated time, and checks the numbers are the ordinary game's.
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

const errors = [];
async function page() {
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => errors.push(e.message));
  const d = new JSDOM(html, {
    runScripts: "dangerously",
    pretendToBeVisual: true,
    url: "https://x.test/",
    virtualConsole: vc,
    beforeParse(w) {
      stub(w);
      w.localStorage.setItem("conquest.lang", "ar");
    },
  });
  await sleep(900);
  return d;
}

const host = await page();
const guest = await page();
const room = new host.window.__ArenaRoom({
  pairId: "army-1",
  era: "modern",
  hostName: "H",
  guestName: "G",
  send: () => {},
  broadcast: () => {},
  onEnd: () => {},
});
guest.window.__arenaBoot({ role: "guest", peer: { open: false, send: () => {} } });
room.sendTo = (s, m) => {
  if (s !== 0) guest.window.__routeIncoming(false, m);
};
room.broadcastFn = (m) => guest.window.__routeIncoming(false, m);
room.handle(0, { t: "hello", name: "H" });
room.start();
await sleep(400);

const gw = guest.window.document.getElementById("map").__game;
ok(!!gw, "the guest has its own game object");
const me = gw.player();
ok(!!me, "and it knows which nation is his");
ok((me.cells || 0) > 1000, "he owns real land", `${me.cells} cells`);

// 1. The ceiling is derived from land, cities and power — not a constant stub.
const cap = gw.capacityOf(me);
ok(cap > 1000, "capacityOf is the ordinary game's formula, not a stub", `cap ${Math.round(cap)}`);
ok(cap !== 1, "and it is not pinned to one soldier");
ok(me.cap > 1000, "the nation's own cap agrees", `n.cap ${Math.round(me.cap)}`);

// 2. The recruitment rate is real.
const rate = gw.troopRate(me);
ok(rate > 10, "troopRate produces soldiers", `${rate.toFixed(0)}/s`);

// 3. The army actually grows across time on the guest's own simulation.
const before = me.army;
for (let i = 0; i < 125; i++) gw.update(0.08);
const grew = me.army - before;
ok(grew > 0, "the army grows over 10 seconds, like a normal game", `+${Math.round(grew)}`);
ok(me.army <= cap * 1.05, "and it is held under the cap", `${Math.round(me.army)} / ${Math.round(cap)}`);

// 4. He can still reach the enemy and take ground (the previous round's bar).
const foe = gw.nationOfSeat(1 - gw.mySeat);
ok(!!foe, "the opponent is derived from the opposite seat");
ok(gw.adjacent(me, foe), "and the two halves still touch");
const foeCells = foe.cells;
gw.launchAttack(me, foe, 1);
for (let i = 0; i < 400; i++) gw.update(0.08);
ok(foe.cells < foeCells, "the guest's offensive takes ground", `${foeCells} -> ${foe.cells}`);

ok(errors.length === 0, "no uncaught errors", errors[0] || "");
console.log(failures === 0 ? "guest army clean" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
