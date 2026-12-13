// The guest's board must stay identical to the host's while play stays smooth.
//
// Two shipped defects this catches:
//  1. The host re-sent the whole 108 KB ownership grid on every state message
//     (four a second, ~434 KB/s) because nothing produced the delta patches the
//     guest could already decode. Over a data channel that backs up the send
//     buffer and the match lurches.
//  2. A guest that missed one message could not apply any later patch, so its
//     board stayed wrong until the two-second resend — a visibly frozen front.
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
let bytes = 0, msgs = 0, big = 0, grids = 0, deltas = 0, resyncs = 0, dropFirst = 0;
const room = new host.window.__ArenaRoom({
  pairId: "smooth-1",
  era: "modern",
  hostName: "H",
  guestName: "G",
  send: () => {},
  broadcast: () => {},
  onEnd: () => {},
});
guest.window.__arenaBoot({
  role: "guest",
  peer: { open: true, send: (m) => { if (m.t === "resync") { resyncs++; room.handle(1, m); } } },
});
const deliver = (m) => {
  if (!m) return;
  const n = JSON.stringify(m).length;
  bytes += n;
  msgs++;
  if (n > 20000) big++;
  if (m.t === "state" && m.owners) grids++;
  if (m.t === "state" && m.ownersDelta) deltas++;
  guest.window.__routeIncoming(false, m);
};
room.sendTo = (s, m) => {
  if (s === 0) return;
  if (dropFirst > 0 && m.t === "state") {   // simulate a lost packet mid-war
    dropFirst--;
    return;
  }
  deliver(m);
};
room.broadcastFn = deliver;
room.handle(0, { t: "hello", name: "H" });
room.start();

const g0 = room.game;
const attacker = g0.nationOfSeat(0);
const defender = g0.nationOfSeat(1);
g0.ceasefireEndsAt = 0;
g0.launchAttack(attacker, defender, 1);

for (let step = 0; step < 600; step++) {
  g0.update(0.08);
  if (step === 120) dropFirst = 2;          // lose two state messages in a row
  room.broadcastState();
}
await sleep(400);

const mirror = guest.window.document.getElementById("map").__app?.netMirror;
const gw = mirror?.game;
ok(!!gw, "the guest has a mirror");
ok(deltas > 100, "ownership travels as patches, not the whole grid", `${deltas} patches, ${grids} full grids`);
ok(big <= 8, "few messages are large", `${big} over 20 KB of ${msgs}`);
const kbps = bytes / 1024 / (600 * 0.08);
ok(kbps < 120, "bandwidth stays small", `${kbps.toFixed(1)} KB/s`);
let diff = 0;
for (let i = 0; i < g0.world.size; i++) if (gw.world.owner[i] !== g0.owners[i]) diff++;
ok(diff === 0, "after lost packets the boards are identical", `${diff} cells differ`);
ok(resyncs >= 1, "the guest asked for a repair when it fell behind", `${resyncs} request(s)`);
ok(mirror.gridVersion === room.gridVersion, "and both sides agree on the grid version",
  `guest ${mirror.gridVersion} / host ${room.gridVersion}`);
ok(gw.feed.length > 0, "the feed arrived");
const leaked = gw.feed.filter((f) => f.seat != null && f.seat !== gw.mySeat);
ok(leaked.length === 0, "and carries nothing addressed to the other seat", `${leaked.length} leaked`);
ok(errors.length === 0, "no uncaught errors", errors[0] || "");
console.log(failures === 0 ? "guest smooth clean" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
