// The guest must SEE the war it is fighting.
//
// Reported from a screenshot of a live ranked match on the guest's machine: the
// continent was two flat colours with a red-white line between them and not one
// soldier on it. The host, playing the same match, had a manned front. Same build,
// same match, one screen had an army and the other had paint.
//
// The cause was a type mismatch on the wire. The host published
// `fronts: a.fronts.length` — a NUMBER — for each active offensive, while the
// client assigns that field to its own attack objects and the renderer walks it as
// a list of [myCell, enemyCell] pairs. A number became a single placeholder point,
// usually off screen. Measured: 220 points on the host's board, 1 on the guest's.
//
// This gate asserts the whole chain with numbers, not pixels: the wire carries
// real pairs, the guest's attack keeps them, and the renderer actually places
// banners on both sides of the line.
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

// ---- 1. the guest DEFENDS: the host attacks him ---------------------------
{
  const host = await page();
  const guest = await page();
  const room = new host.window.__ArenaRoom({
    pairId: "units-d", era: "modern", hostName: "H", guestName: "G",
    send: () => {}, broadcast: () => {}, onEnd: () => {},
  });
  guest.window.__arenaBoot({ role: "guest", peer: { open: false, send: () => {} } });
  room.sendTo = (s, m) => { if (s !== 0) guest.window.__routeIncoming(false, m); };
  room.broadcastFn = (m) => guest.window.__routeIncoming(false, m);
  room.handle(0, { t: "hello", name: "H" });
  room.start();
  await sleep(300);

  const g0 = room.game;
  const h = g0.nationOfSeat(0);
  const gs = g0.nationOfSeat(1);
  g0.ceasefireEndsAt = 0;
  g0.launchAttack(h, gs, 1);
  const hostAtk = g0.attacks.find((a) => a.active);
  for (let k = 0; k < 40; k++) {
    g0.update(0.08);
    if (k % 4 === 0) room.broadcastState();
  }
  await sleep(300);

  const gw = guest.window.document.getElementById("map").__game;
  const atk = gw.attacks.find((a) => a.active);
  ok(!!hostAtk && hostAtk.fronts.length > 100, "the host's offensive has a long front", `${hostAtk?.fronts?.length} pairs`);
  ok(!!atk, "the guest receives the offensive against him");
  ok(Array.isArray(atk?.fronts), "its front is a list of pairs, not a count");
  ok((atk?.fronts?.length || 0) > 100, "with the real geometry, not one point", `${atk?.fronts?.length} pairs`);
  ok(atk?.fronts?.[0]?.length === 2, "each entry is [myCell, enemyCell]", JSON.stringify(atk?.fronts?.[0]));
  ok(atk?.attacker?.id === h.id, "and it names the attacker as the enemy");
}

// ---- 2. the guest ATTACKS: his own click must produce a manned front -----
{
  const host = await page();
  const guest = await page();
  const room = new host.window.__ArenaRoom({
    pairId: "units-a", era: "modern", hostName: "H", guestName: "G",
    send: () => {}, broadcast: () => {}, onEnd: () => {},
  });
  guest.window.__arenaBoot({
    role: "guest",
    peer: { open: true, send: (m) => room.handle(1, m) },
  });
  room.sendTo = (s, m) => { if (s !== 0) guest.window.__routeIncoming(false, m); };
  room.broadcastFn = (m) => guest.window.__routeIncoming(false, m);
  room.handle(0, { t: "hello", name: "H" });
  room.start();
  await sleep(300);

  const gw0 = guest.window.document.getElementById("map").__game;
  const meId = gw0.player().id;
  const foeId = gw0.nationOfSeat(1 - gw0.mySeat).id;
  const g0 = room.game;
  g0.ceasefireEndsAt = 0;
  // exactly what the attack sheet sends (main.js: { target, frac })
  room.handle(1, { t: "act", a: "attack", target: foeId, frac: 1 });
  const hostAtk = g0.attacks.find((a) => a.active);
  ok(!!hostAtk && hostAtk.attacker.id === meId, "a guest's attack order starts an offensive for him");
  for (let k = 0; k < 40; k++) {
    g0.update(0.08);
    if (k % 4 === 0) room.broadcastState();
  }
  await sleep(300);
  const gw = guest.window.document.getElementById("map").__game;
  const atk = gw.attacks.find((a) => a.active);
  ok(!!atk && atk.attacker.id === meId, "and the guest sees himself as the attacker");
  ok((atk?.fronts?.length || 0) > 100, "with a manned front of his own", `${atk?.fronts?.length} pairs`);
  ok(gw.nationOfSeat(1 - gw.mySeat).cells === g0.byId[foeId].cells, "and the ground matches the host's");
}

// ---- 3. the renderer actually draws soldiers -----------------------------
{
  const host = await page();
  const room = new host.window.__ArenaRoom({
    pairId: "units-r", era: "modern", hostName: "H", guestName: "G",
    send: () => {}, broadcast: () => {}, onEnd: () => {},
  });
  room.sendTo = () => {};
  room.broadcastFn = () => {};
  room.handle(0, { t: "hello", name: "H" });
  room.start();
  host.window.__arenaBoot({ role: "host", room, pairId: "units-r", setup: null });
  await sleep(900);

  const g = room.game;
  const a = g.nationOfSeat(0);
  const b = g.nationOfSeat(1);
  g.ceasefireEndsAt = 0;
  g.launchAttack(a, b, 1);
  for (let k = 0; k < 60; k++) g.update(0.08);

  const mapEl = host.window.document.getElementById("map");
  const R = mapEl.__renderer || mapEl.__app?.renderer;
  ok(!!R, "the renderer is reachable");
  if (R) {
    let banners = 0;
    const orig = R.drawBanner.bind(R);
    R.drawBanner = (...args) => { banners++; return orig(...args); };
    const atk = g.attacks.find((x) => x.active);
    // Put the camera on the front, as a player has it when they are watching the
    // war: `drawColumns` culls everything off screen, so an uncentred camera
    // measures the harness, not the game.
    const zoom = R.cam?.zoom ?? 3;
    const zc = atk.fronts[Math.floor(atk.fronts.length / 2)][0];
    R.cam.x = (zc % g.world.w) - R.viewW / (2 * zoom);
    R.cam.y = ((zc / g.world.w) | 0) - R.viewH / (2 * zoom);
    R.drawColumns(R.ctx, zoom, atk, atk.fronts, R.nationRgb(a), true);
    ok(banners > 0, "the attacker's front is manned", `${banners} banners drawn`);
    banners = 0;
    const backs = atk.fronts.map((p) => [p[1], p[0]]);
    R.drawColumns(R.ctx, zoom, { seed: 1 }, backs, R.nationRgb(b), true, 0.5);
    ok(banners > 0, "and the defender stands on his own ground", `${banners} banners drawn`);
  }
}

ok(errors.length === 0, "no uncaught errors", errors[0] || "");
console.log(failures === 0 ? "guest units clean" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
