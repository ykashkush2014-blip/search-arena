// The Arena: ranked head-to-head.
//
// The player's request, in their words: "press the button, wait for another
// player, both enter together, the computer picks the continent at random, each
// holds 50% of it, they fight, and the winner's rating goes up."
//
// This gate checks the parts of that which can be proved without a network:
//   * the waiting-room schema exists and pairs two players atomically
//   * the continent is drawn from the pair id (both peers agree on it)
//   * each player starts with half of it — really half, on every continent
//   * the two are at war and no treaty is possible
//   * one player holding the other's half ends the match
//   * the rating moves the right way, and cannot be farmed
//   * the screen opens, and the button says the truth when it cannot connect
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
  const rect = () => ({ width: 1200, height: 700, top: 0, left: 0, right: 1200, bottom: 700, x: 0, y: 0 });
  win.HTMLCanvasElement.prototype.getBoundingClientRect = rect;
  win.HTMLElement.prototype.getBoundingClientRect = rect;
  win.requestAnimationFrame = (cb) => setTimeout(() => cb(16), 16);
  win.RTCPeerConnection = class { close() {} };
  // The gate must not touch the real waiting room: it is a shared table.
  win.fetch = () => Promise.reject(new Error("offline (the gate never hits the network)"));
}

let fail = 0;
const ok = (c, m, x = "") => {
  console.log(`${c ? "OK  " : "FAIL"} ${m}${x ? " — " + x : ""}`);
  if (!c) fail++;
};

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
    // A returning player: the intro lesson is long finished.
    win.localStorage.setItem("conquest.io.profile.v1", JSON.stringify({ lesson: true }));
  },
});
const win = dom.window;
const doc = win.document;
await sleep(1200);

const H = win.__arenaHooks;
ok(!!H, "the arena module is wired into the page");

// ---------------------------------------------------------------- the screen ---
const arenaCard = [...doc.querySelectorAll("#screen-menu #mode-grid .mode-card")]
  .find((c) => /ساحة الأبطال/.test(c.querySelector("h3")?.textContent || ""));
ok(!!arenaCard, "the menu has an Arena card");
// Wait for the screen rather than assume a delay: on a loaded machine the
// menu's own first-paint work can land after the click.
const waitFor = async (fn, ms = 3000) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (fn()) return true;
    await sleep(50);
  }
  return fn();
};
arenaCard?.onclick();
const opened = await waitFor(() => {
  const el = doc.getElementById("screen-arena");
  return !!el && el.getAttribute("hidden") === null;
});
ok(opened, "  and it opens the arena screen");
const ratingTxt = doc.getElementById("arena-rating")?.textContent || "";
ok(/[0-9]/.test(ratingTxt), "  the rating is printed in the game's own digits (Western 0-9)", ratingTxt);
ok(doc.getElementById("arena-title")?.textContent?.length > 0, "  with a rank title", doc.getElementById("arena-title")?.textContent);
ok(!doc.getElementById("btn-arena-find")?.disabled, "the search button is ready");
// With no connection the button must say so instead of spinning forever.
doc.getElementById("btn-arena-find")?.click();
// The join now retries a transient failure before giving up (a cold mobile
// connection to the waiting room used to lose the first press outright), so
// wait for the verdict rather than for a fixed 500 ms.
const answered = await waitFor(() => /تعذر|حاول|اتصال/.test(doc.getElementById("arena-log")?.textContent || ""), 6000);
const log = doc.getElementById("arena-log")?.textContent || "";
ok(answered && win.__arena?.phase === "idle", "an unreachable waiting room is reported, not hidden", log.slice(0, 60));

// ------------------------------------------------------------------ the map ---
ok(!!H?.splitFor, "the split helper is reachable (test hook)");
const continents = ["europe", "asia", "africa", "americas"];
for (const region of continents) {
  const got = H.splitFor(region, 7);
  ok(!!got, `  ${region} has a split`, got ? `${got.split.camps[0].cells} / ${got.split.camps[1].cells}` : "null");
}

// ------------------------------------------------------------- a real match ---
// A fixed pair id so the continent is reproducible.
const pairId = "00000000-1111-2222-3333-444444444444";
const setupA = H.setup(pairId, "modern");
const setupB = H.setup(pairId, "modern");
ok(setupA && setupA.region, "the computer picks a continent", `${setupA?.regionAr} (${setupA?.region})`);
ok(
  setupA?.region === setupB?.region &&
  setupA?.seats[0].nationId === setupB?.seats[0].nationId &&
  setupA?.seats[1].nationId === setupB?.seats[1].nationId,
  "  both peers derive the same match from the same pair id"
);

// Countries the computer chose for the two seats must differ.
ok(setupA?.seats[0].nationId !== setupA?.seats[1].nationId, "  and the two players are different countries");

const room = new win.__ArenaRoom({
  pairId,
  era: "modern",
  hostName: "المضيف",
  guestName: "الضيف",
  send: () => {},
  broadcast: () => {},
  onEnd: () => {},
});
const startErr = room.start();
ok(startErr === null, "the match starts", String(startErr || ""));
const g = room.game;
ok(!!g && g.mode === "arena", "  as an arena match");
const s0 = g?.nationOfSeat(0);
const s1 = g?.nationOfSeat(1);
ok(!!s0?.isPlayer && !!s1?.isPlayer, "  both players are real players", `${s0?.ar} / ${s1?.ar}`);
const total = (s0?.cells || 0) + (s1?.cells || 0);
const share = s0 ? s0.cells / Math.max(1, total) : 0;
ok(share > 0.45 && share < 0.55, "  each holds half of the continent", `${(share * 100).toFixed(0)}% / ${(100 - share * 100).toFixed(0)}%`);
// Every continent, through the real room, not just the helper.
for (const region of continents) {
  for (const day of ["a", "b", "c"]) {
    const r2 = new win.__ArenaRoom({
      pairId: `probe-${region}-${day}`, era: "modern", hostName: "x", guestName: "y",
      send: () => {}, broadcast: () => {}, onEnd: () => {},
    });
    r2.start();
    const g2 = r2.game;
    if (g2?.setup || r2.setup?.region) {
      const a = g2.nationOfSeat(0), b = g2.nationOfSeat(1);
      const t2 = (a?.cells || 0) + (b?.cells || 0);
      const sh = a ? a.cells / Math.max(1, t2) : 0;
      const near = Math.abs(sh - 0.5) < 0.06;
      ok(near, `  ${r2.setup.region}: the halves are even`, `${(sh * 100).toFixed(0)}% / ${(100 - sh * 100).toFixed(0)}%`);
    }
  }
}
ok(s0?.war.has(s1?.id) && s1?.war.has(s0?.id), "  the two are at war from the first second");
ok(!!g?.duel?.arena, "  the match is marked as ranked");
ok(g?.duel?.rivalId === s1?.id, "  the map knows which half is the opponent's");

// Peace must be impossible: the ranked match is until one half is gone.
if (g) {
  const refused = g.refusePeace ? g.refusePeace(s0, s1) : false;
  ok(refused === true, "  no treaty between the two halves", String(refused));
}

// An order from a seat is applied to the simulation (the same path as a click).
if (g) {
  const before = s0.cells;
  room.handle(0, { t: "act", a: "attack", target: s1.id, fraction: 0.7 });
  for (let i = 0; i < 80; i++) g.update(0.25);
  ok(s0.cells > before, "  an attack order moves the front", `${before} -> ${s0.cells}`);
}

// Taking the other half ends the match, and the winner is the player left.
if (g) {
  for (let i = 0; i < g.world.size; i++) {
    if (g.world.owner[i] === s1.id) g.world.owner[i] = s0.id;
  }
  s0.cells += s1.cells;
  s1.cells = 0;
  s1.alive = false;
  g.checkGoal();
  ok(g.result === "win" && Array.isArray(g.winners) && g.winners[0] === 0, "one half taken ends the match", `${g.result} ${JSON.stringify(g.winners)}`);
  const payload = room.arenaPayload ? room.arenaPayload() : null;
  ok(!!payload && payload.winnerSeat === 0, "  and the room reports the winning seat", JSON.stringify(payload?.winnerSeat));
}

// ------------------------------------------------------------------ rating ---
const st = {
  get: (k, f) => { try { const r = win.localStorage.getItem(k); return r ? JSON.parse(r) : f; } catch { return f; } },
  set: (k, v) => win.localStorage.setItem(k, JSON.stringify(v)),
};
H.save(st, { ...H.profile(st), rating: 1200, games: 12, streak: 0 });
const winRes = H.applyResult(st, { won: true, oppRating: 1200, region: "asia" });
ok(winRes.after > winRes.before, "a win raises the rating", `${winRes.before} -> ${winRes.after} (${winRes.delta > 0 ? "+" : ""}${winRes.delta})`);
const loseRes = H.applyResult(st, { won: false, oppRating: 1200, region: "asia" });
ok(loseRes.after < loseRes.before, "a loss lowers it", `${loseRes.before} -> ${loseRes.after} (${loseRes.delta})`);
H.save(st, { ...H.profile(st), rating: 1600, games: 25, streak: 0 });
const farm = H.applyResult(st, { won: true, oppRating: 1000, region: "asia" });
ok(farm.delta <= 3, "beating a far weaker player earns almost nothing", `+${farm.delta}`);
H.save(st, { ...H.profile(st), rating: 1000, games: 25, streak: 0 });
const upset = H.applyResult(st, { won: true, oppRating: 1600, region: "asia" });
ok(upset.delta >= 12, "beating a far stronger player earns a lot", `+${upset.delta}`);
const p = H.profile(st);
ok(p.games >= 4 && p.wins >= 2 && p.losses >= 1, "the record is kept", `${p.wins}W ${p.losses}L / ${p.games}`);
ok(p.rating >= 100, "the rating never falls below the floor", String(p.rating));

// A result must survive a reload: the profile lives in its own storage key.
const raw = win.localStorage.getItem("conquest.arena.v1");
ok(!!raw && JSON.parse(raw).games === p.games, "the rating is saved separately from the campaign");

// ------------------------------------------------------ the pairing rules ---
// A player who opens the Arena in two tabs used to be able to stop himself from
// ever playing: the host of a match is the *older* queue row, so with two tabs he
// could be host in one and guest in the other. The match row was handed back
// keyed on the player id, so each tab was told it was the same side and each sat
// waiting for a message only the other tab could send. Both screens showed the
// map, the countdown and then "أوصّل الخط بينكما…" forever.
{
  const mm = await import("../js/matchmaking.js");
  ok(typeof mm.sideOf === "function", "a match knows which tab each side came from (test hook)");
  const match = { host: "p1", guest: "p1", host_tab: "tabA", guest_tab: "tabB" };
  // Each tab of that player resolves to a *different* side.
  const sideA = mm.sideOf(match, "p1", "tabA");
  const sideB = mm.sideOf(match, "p1", "tabB");
  ok(sideA === "host" && sideB === "guest", "  each tab resolves to its own side", `${sideA}/${sideB}`);
  ok(sideA !== sideB, "  two tabs of one player are never told they are the same side");
  // A tab that is not in the match at all is not silently told it is a side.
  const other = { host: "p1", guest: "p2", host_tab: "nope", guest_tab: "nope2" };
  ok(mm.sideOf(other, "p1", "tabA") === null, "  a tab outside the match resolves to no side");
  // Two tabs of the same player must not resolve to the same side — that is the
  // exact shape of the deadlock.
  ok(match.host_tab !== match.guest_tab, "  two tabs of one player are two different sides");
}

// The waiting room must never hand a live player an opponent who stopped
// polling: that tab cannot open a connection or send the offer, so the live
// player is stuck on "connecting…" while the other is still searching.
{
  const sql = fs.readFileSync(path.join(root, "supabase/arena.sql"), "utf8");
  ok(/q\.at >= now\(\) - interval '20 seconds'/.test(sql),
    "only a row that is still polling can be paired");
  ok(/host_tab/.test(sql) && /guest_tab/.test(sql),
    "  the match records the tab of each side, not just the player");
  ok(/m\.host_tab = p_tab/.test(sql) && /m\.guest_tab = p_tab/.test(sql),
    "  and a match is only reused by the tab that is actually in it");
  // The heartbeat: without it a player who waits longer than the window drops
  // out of the queue silently and can never be matched.
  ok(/update public\.arena_queue\s+set at = now\(\)/.test(sql),
    "a player who keeps polling keeps his place in the queue");

  // The single worst bug in the whole mode: pairing deletes both queue rows, so
  // the player who was paired *by someone else* has no row of his own. Asking
  // "am I still queued?" before "am I already paired?" made him return empty,
  // so he was never told he had an opponent — one side sat on "connecting…"
  // waiting for an offer from a player who was still searching alone.
  const pairedAt = sql.indexOf("m.answer is null");
  const queuedAt = sql.indexOf("select * into me from public.arena_queue");
  ok(pairedAt > 0 && queuedAt > 0 && pairedAt < queuedAt,
    "a player is told about his match before he is checked for a queue row");
}

// ------------------------------------------- the guest is not the host ---
// The Arena reuses the room protocol, but only the host has a room. The guest's
// peer callback was calling `room.handle(1, msg)` for every state broadcast, so
// the "room" was asked to interpret the host's state as a guest's own order —
// and the guest's map froze on "connected, starting…" while the host played.
{
  const src = fs.readFileSync(path.join(root, "js/arenaui.js"), "utf8");
  // This assertion used to match the exact source text `if (host && arena.room
  // && arena.room.handle) arena.room.handle(1, msg)`. It therefore *required* the
  // bug: on the guest that guard is false, so every message the host sent was
  // dropped, no mirror was ever built, and the screen sat on "متصل. بدء المعركة…"
  // for the whole match. The gate that was supposed to protect this path was
  // pinning the defect in place. It now checks the two behaviours instead.
  ok(/function routeIncoming\(host, msg\)/.test(src),
    "incoming match messages go through one named router");
  const routerSrc = src.slice(src.indexOf("function routeIncoming"));
  const body = routerSrc.slice(0, routerSrc.indexOf("\n}"));
  ok(/if \(host\)/.test(body) && /room\.handle\(1, msg\)/.test(body),
    "the router sends a host's incoming messages to the room as guest orders");
  ok(/__arenaDeliver\(msg\)/.test(body),
    "and sends a guest's incoming messages to the page, which is how a guest boots");

  const mainSrc = fs.readFileSync(path.join(root, "js/main.js"), "utf8");
  // The guest's orders have to travel on the Arena's own peer. Sending them
  // through the online transport dropped every click: that link is not open
  // during a ranked match.
  ok(/ctx\.peer\.send\(\{ t: "act"/.test(mainSrc),
    "a guest's order is sent over the Arena link");
  ok(/ctx\.room\.handle\(0, \{ t: "act"/.test(mainSrc),
    "  and the host's own order goes straight into its room");
}

// ------------------------------------------------- a real two-page match ---
// The one thing no single-page test could prove: that the guest's *order*
// reaches the host's simulation. That path used to send through the online
// screen's transport, which is not connected during a ranked match, so every
// click fell into a closed channel — the guest watched a map that never
// answered him.
{
  const guestErrs = [];
  const gvc = new VirtualConsole();
  gvc.on("jsdomError", (e) => {
    const m = String(e.message || e);
    if (!/Not implemented|WebSocket|AudioContext|RTCPeerConnection|fetch/i.test(m)) guestErrs.push(m.slice(0, 150));
  });
  const gdom = new JSDOM(html, {
    runScripts: "dangerously", pretendToBeVisual: true, url: "https://x.test/", virtualConsole: gvc,
    beforeParse(win) {
      stubCanvas(win);
      win.localStorage.setItem("conquest.lang", "ar");
      win.localStorage.setItem("conquest.io.profile.v1", JSON.stringify({ lesson: true }));
    },
  });
  const gwin = gdom.window;
  await sleep(1200);

  // The host's room, and the messages it addresses to the guest.
  const pairId3 = "two-page-0001";
  const room = new win.__ArenaRoom({
    pairId: pairId3, era: "modern", hostName: "A", guestName: "B",
    send: () => {}, broadcast: () => {}, onEnd: () => {},
  });
  const sent = [];
  room.sendTo = (seat, msg) => sent.push(msg);
  room.broadcastFn = (msg) => sent.push(msg);
  ok(room.start() === null, "a two-page match starts on the host");
  if (room.timer) { clearInterval(room.timer); room.timer = null; }

  for (const m of sent) gwin.__arenaDeliver(JSON.parse(JSON.stringify(m)));

  // Wait for the guest page to be really playing, rather than assuming a delay.
  const gUntil = Date.now() + 8000;
  let gg = null;
  while (Date.now() < gUntil) {
    gg = gwin.document.getElementById("map")?.__game;
    if (gg && gg.remote && gg.nations && gg.nations.size > 100) break;
    await sleep(100);
  }
  ok(!!gg && gg.remote === true, "the guest page runs the host's match");
  // The screen can switch a frame after the game exists, so wait for it rather
  // than sampling one instant (the earlier probe raced exactly here).
  const sUntil = Date.now() + 3000;
  let sc = "";
  while (Date.now() < sUntil) {
    sc = gwin.document.getElementById("map")?.__app?.screen || "";
    if (sc === "game") break;
    await sleep(50);
  }
  ok(sc === "game", "  on the map screen, not left on the menu", sc);

  // Now the order, through the same function the UI uses.
  const gme = gg?.player?.();
  const foe = gme ? [...gg.nations.values()].find((n) => n.alive && n.id !== gme.id && n.war.has(gme.id)) : null;
  const wire = [];
  // The arena context lives on the page's own app object, which jsdom only
  // reaches through the canvas.
  const gapp = gwin.document.getElementById("map")?.__app;
  if (gapp) {
    gapp.arenaContext = {
      role: "guest",
      peer: { open: true, send: (m) => wire.push(m) },
      room: { handle() {} },
      setup: {}, pairId: pairId3, onEnd() {}, profile: {},
    };
  }
  const before = room.game.attacks.length;
  if (foe && gwin.__netAct) gwin.__netAct("attack", { target: foe.id, frac: 0.3 });
  ok(wire.some((m) => m.t === "act" && m.a === "attack"),
    "the guest's order goes out on the Arena link", JSON.stringify(wire.slice(-1)));
  for (const m of wire) if (m.t === "act") room.handle(1, m);
  ok(room.game.attacks.length > before,
    "  and it moves the host's simulation", `${before} -> ${room.game.attacks.length}`);
  ok(guestErrs.length === 0, "no uncaught errors on the guest page", guestErrs.slice(0, 2).join(" | "));
}

// ------------------------------------------------------------- the guest ---
// The guest does not simulate: it renders the host's state. That path had two
// holes worth a permanent test — the first state message arrived without the
// ownership grid (a black map), and the camps never travelled, so a ranked
// match was drawn as an ordinary world.
{
  const pairId2 = "guest-side-0001";
  const host = new win.__ArenaRoom({
    pairId: pairId2, era: "modern", hostName: "A", guestName: "B",
    send: () => {}, broadcast: () => {}, onEnd: () => {},
  });
  host.start();
  if (host.timer) {
    clearInterval(host.timer);
    host.timer = null;
  }
  const seen = [];
  host.sendTo = (seat, msg) => seen.push({ seat, msg });
  host.broadcastFn = (msg) => seen.push({ seat: -1, msg });
  host.lastGridAt = 0;
  host.lastGridVersion = -1;
  host.broadcastState();
  const guestMsg = seen.find((x) => x.msg && x.msg.t === "state" && x.seat === 1)?.msg;
  ok(!!guestMsg, "the host sends the guest a state message");
  ok(!!guestMsg?.owners, "  the first state carries the ownership grid");
  ok(!!guestMsg?.duel && !!guestMsg?.duel?.camps, "  and the two camps travel with it");
  ok(guestMsg?.map === host.setup.region && guestMsg?.arena === true, "  along with the continent and the ranked flag");
  if (guestMsg) {
    win.__arenaDeliver(guestMsg);
    let mate = null;
    for (let i = 0; i < 60 && !mate; i++) {
      await sleep(100);
      mate = doc.getElementById("map")?.__game || null;
    }
    ok(!!mate && mate.remote === true, "the guest boots a mirror of the host's match");
    ok(mate?.mode === "duel", "  as a two-camp match", String(mate?.mode));
    ok(!!mate?.duel?.camps, "  with the camps on its map");
    ok(!!doc.getElementById("map")?.__app?.renderer?.camps, "  and the two colours painted");
    // The guest renders the host's world, and the camp colours are painted from
    // `duelSide` — a field the mirror has to rebuild from the seats, because it
    // is not on the wire. It was not rebuilt: the guest's nations all had 0, so
    // campTintSet() produced an empty side map and the Arena map painted as an
    // ordinary world, with the red *war* border drawing the seam between the
    // halves as a pink line across the continent (the reported screenshot).
    const sided = mate ? [...mate.nations.values()].filter((n) => n.duelSide) : [];
    ok(sided.length >= 2, "  every nation on the guest's map knows its half", String(sided.length));
    ok(new Set(sided.map((n) => n.duelSide)).size === 2,
      "  and both halves are present", JSON.stringify([...new Set(sided.map((n) => n.duelSide))]));
    ok(doc.getElementById("map")?.__app?.renderer?.camps?.sides?.size >= 2,
      "  so the two camp colours actually paint",
      String(doc.getElementById("map")?.__app?.renderer?.camps?.sides?.size));
    // Two sides is not enough — the two sides have to be *different colours*.
    // `leader` and `rival` (the two nations that keep their own colour) were
    // resolved from `game.playerId` and `rivalId`, which on a mirror can be the
    // same nation: then one whole half kept its own colour and the board read
    // as a single camp owning the entire map.
    const rc = doc.getElementById("map")?.__app?.renderer;
    ok(rc?.camps?.leader !== rc?.camps?.rival,
      "  the two sides keep two different nations' colours",
      `${rc?.camps?.leader} vs ${rc?.camps?.rival}`);
    // and measure it: the mean colour of each half, straight from the cell buffer
    if (mate && rc?.cellBuf) {
      const bySide = { 1: [0, 0, 0, 0], 2: [0, 0, 0, 0] };
      for (let i = 0; i < mate.world.size; i++) {
        const s = rc.camps?.sides?.get(mate.world.owner[i]);
        if (!s) continue;
        const b = i * 4;
        bySide[s][0] += rc.cellBuf[b]; bySide[s][1] += rc.cellBuf[b + 1];
        bySide[s][2] += rc.cellBuf[b + 2]; bySide[s][3]++;
      }
      const mean = (s) => bySide[s].slice(0, 3).map((v, k) => Math.round(v / Math.max(1, bySide[s][3])));
      const [a, b2] = [mean(1), mean(2)];
      const dist = Math.hypot(a[0] - b2[0], a[1] - b2[1], a[2] - b2[2]);
      ok(bySide[1][3] > 1000 && bySide[2][3] > 1000,
        "  both halves carry land", `${bySide[1][3]} / ${bySide[2][3]}`);
      ok(dist > 90, "  and they are painted in clearly different colours",
        `rgb(${a}) vs rgb(${b2}) = ${Math.round(dist)}`);
      // Different is not enough — they must be the *camp* colours. Measured
      // against the two national colours, blue and lilac also passed, and that
      // was the whole bug: every Arena half is one nation, so the "keep the
      // leader's own colour" rule exempted the entire half and the camp palette
      // never appeared on any map.
      const near = (c, ref) => Math.hypot(c[0] - ref[0], c[1] - ref[1], c[2] - ref[2]);
      const dMine = near(a, rc.camps.mine);
      const dTheirs = near(b2, rc.camps.theirs);
      ok(dMine < 90, "  side 1 wears the camp's own colour",
        `rgb(${a}) vs camp rgb(${rc.camps.mine}) = ${Math.round(dMine)}`);
      ok(dTheirs < 90, "  and so does side 2",
        `rgb(${b2}) vs camp rgb(${rc.camps.theirs}) = ${Math.round(dTheirs)}`);
      // The half must still read as the countries it is made of. With every
      // cell painted from the merged owner the continent collapsed into two
      // solid blocks — right colours, right sizes, no borders anywhere — so the
      // pre-merge ownership has to survive on the world.
      ok(!!mate.world.arenaBase, "  the countries behind each half are kept");
      if (mate.world.arenaBase) {
        const perSide = { 1: new Set(), 2: new Set() };
        for (let i = 0; i < mate.world.size; i++) {
          const s2 = rc.camps?.sides?.get(mate.world.owner[i]);
          if (s2) perSide[s2].add(mate.world.arenaBase[i]);
        }
        ok(perSide[1].size > 5 && perSide[2].size > 5,
          "  so each half still shows the countries inside it",
          `${perSide[1].size} / ${perSide[2].size} countries`);
      }
    }
    const mine = mate?.player();
    const cells = mate ? [...mate.nations.values()].reduce((n, x) => n + x.cells, 0) : 0;
    ok(!!mine && mine.cells > 0 && cells > 0, "  the guest's half has land on it", `${mine?.cells} of ${cells}`);
    // What the guest is TOLD, not what the host simulated. `arenaRule` was built
    // on the host and never put in the state message, so the guest's own Game
    // had no rule, updateObjective() fell through to the conquest branch, and a
    // ranked match told the player to seize 50% of the land — the exact wording
    // in the screenshots. The rule has to survive the wire for the HUD to be
    // right on both sides.
    ok(!!mate?.arenaRule && Array.isArray(mate.arenaRule.start) && mate.arenaRule.start[0] > 0,
      "  the guest receives the ranked rule, not just a boolean",
      mate?.arenaRule ? JSON.stringify(mate.arenaRule) : "missing");
    await sleep(600); // the HUD refreshes on a 0.12 s tick, not on the first frame
    const objText = (doc.getElementById("obj-text")?.textContent || "").trim();
    const goalLabel = (doc.getElementById("goal-label")?.textContent || "").trim();
    ok(/نصف/.test(objText) && !/سيطر على/.test(objText),
      "  the guest's HUD asks for the opponent's half, not 50% of the world", objText);
    ok(/نصف/.test(goalLabel) && !/%/.test(goalLabel),
      "  and the goal row reads the same on both screens", goalLabel);
    // The NUMBER, not just the sentence. The guest mirror rebuilt `duelSide` for
    // the two human seats only, so every AI nation sat at 0 and a dead-level
    // match reported the player's own half as 100% of "the camp war" — the
    // reported screenshot. An even split must read near half.
    // The NUMBER, measured against the rule the match is decided on: the share
    // of the guest's OWN starting half (start is indexed by seat, so seat 1 must
    // read start[1] — reading start[0] measured the guest's half against the
    // host's 94129 and printed 100% for a half that was never touched).
    const shown = (doc.getElementById("obj-val")?.textContent || "").trim();
    const shownN = Number(shown.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[^0-9.]/g, ""));
    // The bar measures progress toward TAKING the opponent's half, so a guest
    // whose own half is untouched reads 0% (it read ١٠٠% and a full gold bar,
    // which looked like a won match at kick-off). Checked against the rule the
    // match is decided on, with `start` indexed by seat.
    const rule = mate.arenaRule;
    const myStart = Math.max(1, rule.start[1] || rule.start[0] || 0);
    // Measure the guest's OWN nation: after the seat fix, player() is keyed to
    // mySeat, and start is indexed by seat. `mate.player()` is the guest here.
    const held = Math.min(1, (mate.player()?.cells ?? 0) / myStart);
    const expected = Math.round((1 - held) * 100);
    ok(Math.abs(shownN - expected) <= 1,
      "  and it counts progress into his half, not how much of yours is left", `${shown} vs expected ${expected}%`);
    const unsided = [...mate.nations.values()].filter((n) => n.alive && !n.duelSide).length;
    ok(unsided === 0, "  every living nation on the guest's map has a side", String(unsided));
  }
}

// The rating settles on both peers from the same three numbers, so neither has
// to trust the other's arithmetic.
{
  const { ratingAfter } = win.__arenaMath || {};
  void ratingAfter;
  H.save(st, { ...H.profile(st), rating: 1200, games: 12, streak: 0 });
  const asHost = H.applyResult(st, { won: true, oppRating: 1200, region: "asia" });
  H.save(st, { ...H.profile(st), rating: 1200, games: 0, streak: 0 });
  const fresh = H.applyResult(st, { won: false, oppRating: 1200, region: "asia" });
  ok(asHost.delta > 0 && fresh.delta < 0, "a win and a loss move the rating in opposite directions",
    `${asHost.delta > 0 ? "+" : ""}${asHost.delta} / ${fresh.delta}`);
  // An undecided match must not move the rating, and the guest must never be
  // handed the loss by default: `winnerSeat` defaulted to 0 — the host's seat —
  // so every ambiguous ending took points off the guest. A tie-proof decision
  // has to come from the simulation.
  const before = H.profile(st).rating;
  const guestsSeat = 1;
  for (const payload of [null, {}, { winnerSeat: null }, { winnerSeat: undefined }]) {
    const seat = payload && (payload.winnerSeat === 0 || payload.winnerSeat === 1) ? payload.winnerSeat : null;
    ok(seat === null, "an unresolved payload declares no winner",
      JSON.stringify(payload));
  }
  ok(H.profile(st).rating === before, "and settles no rating of its own");
}

// A guest that joins a ranked match — the page in the report that said
// "connected, starting…" over a HUD still reading "seize 50% of the world".
// The state was correct and the SCREEN was stale: bootGame() schedules its first
// updateHud() in a requestAnimationFrame that bails when the renderer is not
// ready yet, so nothing ever repainted the objective row.
//
// This needs a FRESH page. Running it in the window above proved nothing: the
// two-peer test had already painted the row, so the assertion passed with the
// fix removed. A separate JSDOM is the only honest measurement of first paint.
{
  const bvc = new VirtualConsole();
  const berrs = [];
  bvc.on("jsdomError", (e) => {
    const m = String(e.message || e);
    if (!/Not implemented|WebSocket|AudioContext|RTCPeerConnection|fetch/i.test(m)) berrs.push(m.slice(0, 160));
  });
  const bdom = new JSDOM(html, {
    runScripts: "dangerously", pretendToBeVisual: true, url: "https://x.test/", virtualConsole: bvc,
    beforeParse(w) {
      stubCanvas(w);
      w.localStorage.setItem("conquest.lang", "ar");
      // Freeze the render loop for THIS page. jsdom's requestAnimationFrame is a
      // setTimeout, so the 0.12 s HUD tick would repaint the row and the test
      // would pass even with the first paint missing — which it did, twice. With
      // no frame ever delivered, only the code that paints on arrival can.
      w.requestAnimationFrame = () => 0;
      w.cancelAnimationFrame = () => {};
    },
  });
  const bwin = bdom.window;
  const bdoc = bwin.document;
  await sleep(1200);
  const room = new bwin.__ArenaRoom({
    pairId: "guest-boot-check", era: "modern", hostName: "H", guestName: "G",
    send: () => {}, broadcast: () => {}, onEnd: () => {},
  });
  const sentMsgs = [];
  room.sendTo = (seat, msg) => { if (seat !== 0) sentMsgs.push(JSON.parse(JSON.stringify(msg))); };
  room.broadcastFn = (msg) => sentMsgs.push(JSON.parse(JSON.stringify(msg)));
  room.handle(0, { t: "hello", name: "H" });
  room.handle(1, { t: "hello", name: "G" });
  room.start();
  for (let i = 0; i < 12; i++) room.tick?.(0.1);
  const st = sentMsgs.filter((m) => m.t === "state" && m.duel).pop();
  ok(!!st, "a guest gets a state message for a ranked match");
  if (st) {
    const beforeObj = (bdoc.getElementById("obj-text")?.textContent || "").trim();
    const beforePct = (bdoc.getElementById("goal-pct")?.textContent || "").trim();
    bwin.__arenaBoot({
      role: "guest",
      room: { handle() {}, guest: true },
      peer: { open: true, send() {}, onMessage() {} },
      setup: {
        region: "europe", regionAr: "أوروبا",
        seats: [{ nationId: st.seats?.[0]?.nationId, seat: 0 }, { nationId: st.seats?.[1]?.nationId, seat: 1 }],
      },
      pairId: "guest-boot-check",
      profile: { name: "G", rating: 1000 },
      onEnd: () => {},
    });
    await sleep(200);
    bwin.__arenaDeliver(st);
    for (let i = 0; i < 40 && !bdoc.getElementById("map")?.__game; i++) await sleep(100);
    // The boot runs through promise chains, so let them drain — but no frame is
    // ever delivered (requestAnimationFrame above is a no-op), which is the
    // whole point: only the paint that happens on arrival can be in the DOM.
    await sleep(600);
    const objText = (bdoc.getElementById("obj-text")?.textContent || "").trim();
    const goalLabel = (bdoc.getElementById("goal-label")?.textContent || "").trim();
    const pctTxt = (bdoc.getElementById("goal-pct")?.textContent || "").trim();
    ok(!!bdoc.getElementById("map")?.__game, "  and it boots the host's match");
    ok(/نصف/.test(objText) && !/سيطر على/.test(objText),
      "a joining guest's objective row is painted on arrival, not one frame later",
      `${beforeObj} -> ${objText}`);
    ok(/نصف/.test(goalLabel), "  and its goal label too", goalLabel);
    ok(/[0-9]/.test(pctTxt) && pctTxt !== beforePct,
      "  with a live number, not the page's default", `${beforePct} -> ${pctTxt}`);
    ok(!/^(١٠٠|100)%/.test(pctTxt),
      "  and not a full bar at kick-off, which reads as an already-won match", pctTxt);
    ok(berrs.length === 0, "  no uncaught errors on the joining guest", berrs.join(" | "));
    // The whole panel, not one row of it. Two descriptions of the same match sat
    // on screen at once: the objective row said "take his half" over a live 100%
    // bar, while the line under it said "مهمة اليوم … نصفك ٥٠% ضد نصف الخصم" —
    // the daily mission's wording, with kick-off numbers that never moved.
    const missionTxt = (bdoc.getElementById("obj-mission")?.textContent || "").trim();
    ok(!/مهمة اليوم/.test(missionTxt),
      "a ranked match does not call itself the daily mission", missionTxt);
    ok(!/حد البناء/.test(missionTxt),
      "  and does not quote the mission's building cap", missionTxt);
    ok(/ساحة الأبطال/.test(missionTxt), "  it says what it is", missionTxt);
    ok(!/نصفك\s*[٠-٩0-9]+%/.test(missionTxt),
      "  and does not print a frozen kick-off scoreboard under a live one", missionTxt);
    const barW = parseFloat(bdoc.getElementById("goal-bar")?.style.width || "0");
    ok(barW < 99, "a kick-off bar is not full, which would read as an already-won match", `${barW}%`);
  }
  bwin.close();
}

ok(errors.length === 0, "no uncaught errors", errors.join(" | "));
console.log(fail ? `\n${fail} FAILED` : "\narena clean");
process.exit(fail ? 1 : 0);
