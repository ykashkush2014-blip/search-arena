// A GUEST arriving at a ranked match must leave "connecting…" and paint its map.
//
// The reported bug: connectMatch's onMessage was `if (host && …)`, so on the
// guest — where `host` is false — every message the host sent was parsed and
// then dropped. Nothing called __arenaDeliver, so no mirror was ever built and
// the screen sat on "متصل. بدء المعركة…" for the whole match. Every earlier gate
// booted a guest by calling __arenaBoot or __arenaDeliver itself, which is
// precisely why they passed while the game did not.
//
// This gate drives the real thing: an ArenaRoom on one page produces the real
// messages, and a second, fresh page receives them exactly as Peer.onMessage
// would hand them over.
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
  w.RTCPeerConnection = class { close() {} };
  w.fetch = () => Promise.reject(new Error("offline"));
}
const page = async () => {
  const errs = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => errs.push(String((e && e.message) || e)));
  const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, url: "https://x.test/", virtualConsole: vc,
    beforeParse(w) { stub(w); w.localStorage.setItem("conquest.lang", "ar"); } });
  await sleep(1500);
  return { win: dom.window, doc: dom.window.document, errs };
};

// ---------- host: a real ArenaRoom, and we capture what it puts on the wire ----
const host = await page();
ok(typeof host.win.__ArenaRoom === "function", "the page exposes ArenaRoom");
const PAIR = "gate-guest-boot-pair";
const wire = [];
const room = new host.win.__ArenaRoom({
  pairId: PAIR, era: "modern", hostName: "المضيف", guestName: "الضيف",
  send: () => {}, broadcast: () => {}, onEnd: () => {},
});
room.sendTo = (seat, msg) => { if (seat !== 0) wire.push(msg); };
room.broadcastFn = (msg) => wire.push(msg);
room.handle(0, { t: "hello", name: "المضيف" });
const startErr = room.start();
ok(!startErr, "the room starts", String(startErr || ""));
ok(wire.length > 0, "and puts messages on the wire for the guest", `${wire.length} messages`);

const state = wire.find((m) => m && m.t === "state" && m.phase === "playing");
ok(!!state, "one of them is a playing 'state'");
ok(!!state && state.you != null, "the state names the guest's seat", state ? `you=${state.you}` : "none");
ok(!!state && !!state.nation, "and carries the guest's own nation");

// ---------- guest: a FRESH page, receiving that state the way Peer does --------
const guest = await page();
ok(typeof guest.win.__arenaDeliver === "function", "the guest page has __arenaDeliver");
const before = guest.doc.getElementById("obj-text")?.textContent?.trim() || "";
// The default objective row, in either numeral style: the copy is Arabic, so the
// percent sign and the digits are Arabic too (٥٠٪). Accepting only the Latin "%"
// here made the gate fail on a page that was correct.
ok(/على\s*[٥5][٠0]\s*[%٪]\s*من الأرض/.test(before), "the guest page starts on the default objective", before);

// Through the REAL router that connectMatch's onMessage calls — not
// __arenaDeliver directly, which would pass even when nothing routes to it.
ok(typeof guest.win.__routeIncoming === "function", "the guest page exposes the message router");
guest.win.__routeIncoming(false, state);
await sleep(1200);

const g = guest.doc.getElementById("map")?.__game;
ok(!!g, "one state message boots the guest's game", g ? `mode ${g.mode}` : "no game");
ok(!!g && g.remote === true, "the guest game is remote (no local simulation)");
ok(!!g && !!g.player(), "the guest has a player", g?.player()?.name || "none");
ok(!!g && (g.arena === true || g.mode === "duel"), "it knows the match is two-camp",
  g ? `mode=${g.mode} arena=${g.arena}` : "n/a");
const obj = guest.doc.getElementById("obj-text")?.textContent?.trim() || "";
ok(!/على ٥٠% من الأرض/.test(obj), "the objective row is no longer the default", obj);
ok(/نصف الخصم/.test(obj), "it says the ranked rule", obj);
const pctTxt = guest.doc.getElementById("obj-val")?.textContent?.trim() || "";
ok(pctTxt !== "", "and carries a number", pctTxt);
const barW = parseFloat(guest.doc.getElementById("goal-bar")?.style.width || "0");
ok(barW < 99, "and the bar is not full at kick-off, which would read as already won", `${barW}%`);
ok(guest.errs.length === 0, "no uncaught errors on the guest", guest.errs.join(" | "));

// ---- the opening frame -------------------------------------------------------
// A ranked match is fought on one continent. The camera must frame it, and the
// frame must COVER the canvas: a fit that only matches the shorter side leaves
// dark bands, and `zoom 3.4` on a 2160x840 world left the whole planet off
// screen behind a close-up of one capital — the letterboxed map in the report.
const cam = guest.win.__camState ? guest.win.__camState() : null;
ok(!!cam, "the guest's camera is readable");
if (cam) {
  const spanX = cam.viewW / cam.zoom;
  const spanY = cam.viewH / cam.zoom;
  // The land that is actually in play on this map, measured from the grid.
  const w = g.world;
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (let i = 0; i < w.size; i++) {
    if (w.owner[i] < 0) continue;
    const px = i % w.w, py = (i / w.w) | 0;
    if (px < x0) x0 = px;
    if (px > x1) x1 = px;
    if (py < y0) y0 = py;
    if (py > y1) y1 = py;
  }
  const landW = x1 - x0 + 1, landH = y1 - y0 + 1;
  ok(cam.zoom < 2, "the arena opens zoomed out to a continent, not 3.4x on a capital",
    `zoom ${cam.zoom.toFixed(2)}`);
  // No letterboxing: the viewport must not be WIDER than the continent in either
  // direction. Anything larger is empty sea above/below or beside the map, which
  // is the dark banding in the report.
  ok(spanX <= landW * 1.05 && spanY <= landH * 1.05,
    "the opening frame covers the canvas with the continent — no letterbox bands",
    `view ${spanX.toFixed(0)}x${spanY.toFixed(0)} vs land ${landW}x${landH}`);
  // And it is the whole continent, not a corner of it.
  ok(spanX >= landW * 0.9 && spanY >= landH * 0.9,
    "and shows the whole continent, both halves from the first frame",
    `view ${spanX.toFixed(0)}x${spanY.toFixed(0)} vs land ${landW}x${landH}`);
}

// ---- the HOST's opening frame ------------------------------------------------
// The guest's world comes through NetMirror, which reports mode "duel" — so the
// guest cannot be the witness for the arena camera branch. The host runs mode
// "arena", and that is the path that fell through to a 3.4x close-up on one
// capital with the rest of the continent off screen.
const hostPage = await page();
const hroom = new hostPage.win.__ArenaRoom({
  pairId: PAIR, era: "modern", hostName: "المضيف", guestName: "الضيف",
  send: () => {}, broadcast: () => {}, onEnd: () => {},
});
hroom.sendTo = () => {}; hroom.broadcastFn = () => {};
hroom.handle(0, { t: "hello", name: "المضيف" });
hroom.start();
hostPage.win.__arenaBoot({ role: "host", room: hroom, peer: null, setup: hroom.setup,
  pairId: PAIR, profile: { name: "المضيف", rating: 1000 }, onEnd: () => {} });
await sleep(1800);
const hg = hostPage.doc.getElementById("map")?.__game;
ok(!!hg && hg.mode === "arena", "the host page really is running mode 'arena'", hg ? hg.mode : "none");
const hcam = hostPage.win.__camState ? hostPage.win.__camState() : null;
ok(!!hcam, "the host's camera is readable");
if (hcam && hg) {
  const W = hg.world;
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (let i = 0; i < W.size; i++) {
    if (W.owner[i] < 0) continue;
    const px = i % W.w, py = (i / W.w) | 0;
    if (px < x0) x0 = px;
    if (px > x1) x1 = px;
    if (py < y0) y0 = py;
    if (py > y1) y1 = py;
  }
  const lw = x1 - x0 + 1, lh = y1 - y0 + 1;
  const sx = hcam.viewW / hcam.zoom, sy = hcam.viewH / hcam.zoom;
  ok(sx <= lw * 1.05 && sy <= lh * 1.05,
    "the host's opening frame does not letterbox the continent",
    `view ${sx.toFixed(0)}x${sy.toFixed(0)} vs land ${lw}x${lh}`);
  ok(sx >= lw * 0.9 && sy >= lh * 0.9,
    "and shows both halves of it, not one capital",
    `view ${sx.toFixed(0)}x${sy.toFixed(0)} vs land ${lw}x${lh}`);
}
console.log(fails ? `${fails} FAILED` : "guest boot clean");
process.exit(fails ? 1 : 0);
