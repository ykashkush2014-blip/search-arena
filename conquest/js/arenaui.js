// Arena, from the player's side: the screen, the search, and the handshake.
//
// One button. Press it, and one of three things happens:
//
//   * Nobody else is waiting  -> the radar keeps turning, and the player is told
//     plainly that he is the first one here (never a spinner that pretends to
//     be working).
//   * Someone else is waiting -> both are paired, the computer's continent is
//     shown for a three-second countdown, and the match begins.
//   * Matchmaking cannot be reached -> the player is told why, in one sentence,
//     and sent back to the menu rather than left waiting forever.
//
// The web side of the match is deliberately the existing peer link
// (js/p2p.js): the host offers, the guest answers, and Supabase only carries
// those two blobs between them. After that the browsers talk to each other.

import {
  SUPABASE, matchmakingReady, joinQueue, getMatch, postOffer, postAnswer, waitFor, dropMatch, sideOf, isOnline,
} from "./matchmaking.js";
import {
  arenaSetup, splitFor, loadProfile, saveProfile, applyResult, rankTitle, displayName, regionForPair, RATING_START,
} from "./arena.js";
import { Peer, p2pSupported } from "./p2p.js";
import { Wire, wireSupported } from "./wire.js";
import { ArenaRoom } from "./arenaroom.js";
import { t, getLang } from "./i18n.js";

const $ = (sel) => document.querySelector(sel);

// Everything about "where am I in the Arena flow" lives here, so a cancel, a
// back button or a dropped connection can all stop the same three things.
export const arena = {
  open: false,
  phase: "idle", // idle | searching | found | connecting | playing | over
  queue: null,
  match: null,
  peer: null,
  room: null,
  role: null, // "host" | "guest"
  setup: null,
  cancelled: false,
  pollTimer: null,
  countdownTimer: null,
  onEnd: null, // set by main.js so it can show the result screen
  lastEnd: null,
};

// The store the Arena screen was opened with. `connectMatch` runs from a timer,
// long after the click that started the search, so it cannot rely on a closure
// for the one thing a retry needs.
let arenaStore = null;

export function arenaProfile(store) {
  return loadProfile(store);
}

// ---------------------------------------------------------------- the UI ---

function lang(ar, en) {
  return getLang() === "en" ? en : ar;
}

// The rest of the game prints Arabic-Indic digits (see arNum in main.js, and the
// translator walks the DOM on every language switch). Anything this module
// writes after that walk has to do the same, or the rating reads "1000" next to
// a HUD that reads "1000".
// Numbers stay 0-9 in Arabic too: the player asked for Western digits in every
// language ("50, not 50"). Kept as an identity so call sites do not change.
const DIGITS = "0123456789";
function num(n) {
  return getLang() === "ar" ? String(n).replace(/\d/g, (d) => DIGITS[+d]) : String(n);
}

function setLog(text) {
  const el = $("#arena-log");
  if (el) el.textContent = text || "";
}

function setPhaseUI(phase) {
  arena.phase = phase;
  const scan = $("#arena-scan");
  const found = $("#arena-found");
  const search = $("#arena-search");
  const find = $("#btn-arena-find");
  const hint = $("#arena-hint");
  if (!scan || !found || !search) return;
  const searching = phase === "searching";
  const matched = phase === "found" || phase === "connecting";
  scan.hidden = !searching;
  found.hidden = !matched;
  find.hidden = searching || matched;
  if (hint) hint.hidden = searching || matched;
}

export function renderArenaProfile(profile) {
  const title = rankTitle(profile.rating);
  const fresh = !profile.games;
  const avatar = $("#arena-avatar");
  if (avatar) avatar.textContent = title.ico;
  if ($("#arena-face-you")) $("#arena-face-you").textContent = title.ico;
  const name = $("#arena-name");
  if (name) name.textContent = displayName(profile.name, profile.id);
  const ttl = $("#arena-title");
  // Before the first match the rank is not an achievement — it is the default
  // every new player has. Saying "Soldier" next to a 1000 rating read as a
  // rank already earned; "rating starting point" is what is actually true.
  if (ttl) ttl.textContent = fresh ? lang("نقطة البداية", "starting rating") : lang(title.ar, title.en);
  const rating = $("#arena-rating");
  if (rating) rating.textContent = num(profile.rating);
  const rec = $("#arena-record");
  if (rec) {
    rec.textContent = fresh ? lang("لم تلعب مباراة بعد", "no match yet") : lang(
      `${num(profile.wins)} فوز · ${num(profile.losses)} خسارة`,
      `${profile.wins}W · ${profile.losses}L`,
    );
  }
}

// The preview both players see while the match is being set up: the continent,
// painted in the two camp colours, and which half is whose.
function paintArenaThumb(setup) {
  const cv = $("#arena-thumb");
  const world = setup && setup.world;
  if (!cv || !world) return;
  const g = cv.getContext("2d");
  if (!g) return;
  const W = cv.width;
  const H = cv.height;
  g.clearRect(0, 0, W, H);
  // Fit the land, not the grid: a region world is a band across the globe.
  let x0 = world.w, y0 = world.h, x1 = -1, y1 = -1;
  for (let i = 0; i < world.size; i++) {
    if (world.owner[i] < 0) continue;
    const x = i % world.w;
    const y = (i / world.w) | 0;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (x1 < 0) return;
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const s = Math.min(W / bw, H / bh) * 0.96;
  const ox = (W - bw * s) / 2 - x0 * s;
  const oy = (H - bh * s) / 2 - y0 * s;
  // The border drawn here is the border the match uses: the land-balanced cut
  // along the continent's long axis, cell by cell. Painting whole countries
  // would show a lopsided split (the Americas read 58/42 that way) while the
  // match itself starts at 50/50.
  const menu = setup.split;
  const mid = menu.cut;
  const keyOf = (i) => (menu.axis === "x" ? i % world.w : (i / world.w) | 0);
  for (let i = 0; i < world.size; i++) {
    if (world.owner[i] < 0) continue;
    g.fillStyle = keyOf(i) < mid ? "#f2c664" : "#e0564a";
    g.fillRect(ox + (i % world.w) * s, oy + ((i / world.w) | 0) * s, Math.ceil(s), Math.ceil(s));
  }
}

function showFound(setup, foe) {
  arena.setup = setup;
  const name = $("#arena-map-name");
  if (name) name.textContent = lang(setup.regionAr, setup.regionEn);
  paintArenaThumb(setup);
  const halves = $("#arena-halves");
  if (halves) {
    // The two halves are equal by construction (the match cuts the land at the
    // balanced line), so the label reads them off that cut instead of quoting
    // the country-level split, which is lopsided on most continents.
    const campA = setup.worldCells ? setup.worldCells[0] : setup.split.camps[0].cells;
    const campB = setup.worldCells ? setup.worldCells[1] : setup.split.camps[1].cells;
    const mine = Math.round((campA / Math.max(1, campA + campB)) * 100);
    halves.innerHTML =
      `<span class="a"><i class="a"></i>${lang("نصفك", "your half")} ${num(mine)}%</span>` +
      `<span class="b"><i class="b"></i>${lang("نصفه", "his half")} ${num(100 - mine)}%</span>`;
  }
  const foeFace = $("#arena-face-foe");
  if (foeFace) foeFace.textContent = rankTitle(foe && foe.rating ? foe.rating : RATING_START).ico;
  setPhaseUI("found");
}

function showCountdown(n, done) {
  const el = $("#arena-count");
  if (!el) return done();
  el.textContent = num(n);
  clearTimeout(arena.countdownTimer);
  // Stamped so a *stale* countdown (one left over from a match that already
  // ended, or from the other tab) can be told apart from the live one.
  arena.countdownAt = Date.now();
  if (n <= 0) {
    el.textContent = "⚔️";
    arena.countdownTimer = setTimeout(done, 350);
    return;
  }
  arena.countdownTimer = setTimeout(() => showCountdown(n - 1, done), 900);
}

// The "found" panel must never show a number it is not actually counting down
// from. Both tabs in a failed handshake used to keep the last ⚔️ on screen under
// the log line "أوصّل الخط بينكما…" — the countdown had finished and started a
// connection that never opened, so the panel was frozen mid-flow.
function resetFoundPanel() {
  clearTimeout(arena.countdownTimer);
  arena.countdownTimer = null;
  arena.countdownAt = 0;
  const el = $("#arena-count");
  if (el) el.textContent = "3";
}

// ------------------------------------------------------------ the search ---

export async function openArena(store, hooks = {}) {
  arenaStore = store;
  arena.open = true;
  arena.cancelled = false;
  arena.lastEnd = null;
  if (hooks.onEnd) arena.onEnd = hooks.onEnd;
  renderArenaProfile(loadProfile(store));
  setPhaseUI("idle");
  setLog("");
  const hint = $("#arena-hint");
  if (hint) {
    hint.textContent = matchmakingReady()
      ? lang("اضغط الزر وانتظر — أول لاعب آخر يضغط يبدأ معك فورًا.", "Press it and wait — the next player who presses it starts with you.")
      : lang("الساحة تحتاج تهيئة الخادم. اللعب الفردي يعمل كالمعتاد.", "The arena needs its server configured. Single-player works as usual.");
  }
  const find = $("#btn-arena-find");
  if (find) find.disabled = !matchmakingReady() || !p2pSupported();
}

export function closeArena() {
  arena.cancelled = true;
  arena.open = false;
  clearTimeout(arena.pollTimer);
  clearTimeout(arena.countdownTimer);
  if (arena.queue) arena.queue.leave();
  arena.queue = null;
  if (arena.peer) {
    arena.peer.close();
    arena.peer = null;
  }
  if (arena.wire && arena.wire !== arena.peer) {
    arena.wire.close();
    arena.wire = null;
  }
  if (arena.room) {
    arena.room.destroy();
    arena.room = null;
  }
  arena.match = null;
  arena.role = null;
  resetFoundPanel();
  setPhaseUI("idle");
}

// Press the button.
// How long to wait for the other player's half of the handshake before giving
// up. 24 x 600 ms is 14 s: long enough for a slow phone on a bad line, short
// enough that "أوصّل الخط بينكما…" never just sits there for a minute.
const HANDSHAKE_TRIES = 24;

// ICE gathering plus one direct connection, realistically: a few seconds on a
// good line. This is the one thing the server cannot help with, so when it
// fails the player gets a real message and his place in the queue back.
const OPEN_TIMEOUT_MS = 12000;

function waitForOpen(ms) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const step = () => {
      if (!arena.peer) return reject(new Error("no peer"));
      if (arena.peer.open) return resolve();
      if (Date.now() - t0 > ms) return reject(new Error("transport never opened"));
      setTimeout(step, 200);
    };
    step();
  });
}

export async function findArenaMatch(store, profile) {
  if (!matchmakingReady()) {
    setLog(lang("مطلوب إعداد الاتصال بالساحة أولًا.", "the arena connection is not configured yet."));
    return;
  }
  if (!p2pSupported()) {
    setLog(lang("متصفحك لا يدعم الاتصال المباشر (WebRTC).", "your browser does not support direct links (WebRTC)."));
    return;
  }
  arena.cancelled = false;
  setPhaseUI("searching");
  setLog(lang("أبحث… قد يظهر خصمك في أي لحظة.", "Searching… an opponent can appear at any moment."));
  const me = {
    playerId: profile.id,
    name: displayName(profile.name, profile.id),
    rating: profile.rating,
  };
  try {
    arena.queue = await joinQueue(me);
  } catch (err) {
    setPhaseUI("idle");
    // Two different failures used to print one sentence. A phone that is simply
    // offline (no bars, data off, airplane mode) is not a server that is down —
    // and telling its owner to "try again shortly" sends him back to the same
    // button with the same dead connection.
    setLog(
      isOnline()
        ? lang("تعذر الوصول إلى طابور الساحة. حاول بعد قليل.", "could not reach the arena queue. Try again shortly.")
        : lang("لا يوجد اتصال بالإنترنت. افتح الشبكة ثم اضغط مرة أخرى.", "No internet connection. Turn the network on and press again."),
    );
    return;
  }
  const started = Date.now();
  const tick = async () => {
    if (arena.cancelled || arena.phase !== "searching") return;
    let row = null;
    try {
      row = await arena.queue.poll();
    } catch {
      // A single failed poll is not a failed search: a parked database or a
      // flaky phone connection recovers on the next one.
      row = null;
    }
    if (arena.cancelled || arena.phase !== "searching") return;
    if (row) return onPaired(row, profile, store);
    const waited = Math.round((Date.now() - started) / 1000);
    setLog(
      waited < 8
        ? lang("أبحث… قد يظهر خصمك في أي لحظة.", "Searching… an opponent can appear at any moment.")
        : lang(`ما زال أحدهم يستطيع اللحاق بك — إن طال الانتظار يمكنك الإلغاء (${waited}ث).`, `someone can still join you — cancel if it takes too long (${waited}s).`)
    );
    arena.pollTimer = setTimeout(tick, 1200);
  };
  arena.pollTimer = setTimeout(tick, 400);
}

async function onPaired(row, profile, store = null) {
  // Stop polling the queue the moment a match exists: a player who is already
  // paired must not keep looking for a second opponent.
  clearTimeout(arena.pollTimer);
  arena.pollTimer = null;
  arena.match = row;
  // Which side of this match *this tab* is. The player id is not enough: the
  // host is the older queue row, so a player with two tabs can be host in one
  // and guest in the other, and the wrong answer here means each tab waits for
  // a message that only the other tab could have sent.
  // Which side of this match *this tab* is. The player id is not enough: the host
  // is the older queue row, so a player with two tabs can be host in one and
  // guest in the other. Then each tab waits for a message that only the other
  // tab could send, and both sit on "connecting…" forever — the map and the
  // countdown appear on both, then nothing. Keyed on the tab, that cannot happen.
  const role = sideOf(row, profile.id) || (row.host === profile.id ? "host" : "guest");
  arena.role = role;
  const foe = {
    name: arena.role === "host" ? t("الخصم") : t("الخصم"),
    rating: arena.role === "host" ? row.guest_rating : row.host_rating,
  };
  // Both sides compute the same continent from the same pair id, so this is not
  // "the host's map": it is the map the match *is*.
  const setup = arenaSetup(row.id, "modern");
  if (!setup) {
    setLog(lang("تعذر تجهيز خريطة المباراة.", "could not prepare the match map."));
    await dropMatch(row.id);
    resetFoundPanel();
    setPhaseUI("idle");
    return;
  }
  showFound(setup, foe);
  showCountdown(3, () => connectMatch(row, setup, profile, store));
}

// One incoming message, two directions, two different jobs — and the guest's
// job was missing entirely.
//
// At the HOST, what arrives is the guest's intents (pick/ready/act), and they go
// through the room's action whitelist as seat 1.
//
// At the GUEST, what arrives is the host's simulation: "state", "end",
// "notice". `handle(1, …)` must not be called with those — that is what once
// made the room read a state message as a guest action. But doing nothing at all
// is the other half of the same bug: this is the ONLY path into a guest's page,
// and `__arenaDeliver` is the only function that builds the guest's mirror. With
// `if (host && …)` alone a guest received every byte the host sent and dropped
// all of it, so the screen stayed on "متصل. بدء المعركة…" — connected, starting
// — for the whole match, over the map that was on screen before it.
//
// It is a named function, and exposed on window, so a test can drive it instead
// of calling __arenaDeliver itself. A gate that calls __arenaDeliver directly
// proves that booting works, not that a real message ever reaches it — which is
// exactly how this bug survived every previous run.
export function routeIncoming(host, msg) {
  if (!msg) return;
  if (host) {
    if (arena.room && arena.room.handle) arena.room.handle(1, msg);
    return;
  }
  if (typeof window !== "undefined" && typeof window.__arenaDeliver === "function") {
    window.__arenaDeliver(msg);
  }
}

async function connectMatch(row, setup, profile, store) {
  setPhaseUI("connecting");
  setLog(lang("أوصّل الخط بينكما…", "connecting you both…"));
  const host = arena.role === "host";

  // Two transports, one match.
  //
  // The direct link (js/p2p.js) is the better one: two browsers talking to each
  // other with no server in the middle. It needs a network path between the two
  // phones, and on 2026-12-14 a real ranked match proved that path often does
  // not exist — the SDP in the database carried host (mDNS, unresolvable),
  // srflx (both phones behind the SAME public IP) and NO relay candidate at
  // all, because the "free TURN relay" in ICE had been dead for months. The
  // countdown finished and the link never opened, so the player saw the match
  // start and then vanish.
  //
  // The wire (js/wire.js) is the message layer over an ordinary WSS connection
  // on port 443, which every network allows. It is slower than a direct link
  // and it costs a Supabase message, so the direct link gets a head start and
  // wins when it works. When it does not, the match runs on the wire instead of
  // not running at all.
  let begun = false;
  let t0 = Date.now();
  let wireTimer = null;
  const begin = (how) => {
    if (begun) return;
    begun = true;
    clearTimeout(wireTimer);
    arena.transport = how;
    setLog(lang("متصل. بدء المعركة…", "connected. starting…"));
    startMatch(row, setup, profile);
  };

  const direct = new Peer({
    onOpen: () => { if (arena.peer === direct) begin("direct"); },
    onMessage: (msg) => routeIncoming(host, msg),
    onClose: () => {
      if (arena.phase === "playing") setLog(lang("انقطع الاتصال بالخصم.", "the opponent disconnected."));
      // A direct link that dies mid-match must not end the match: hand the rest
      // of it to the wire.
      if (begun && arena.peer === direct) promoteWire();
    },
  });
  arena.peer = direct;

  // How long the direct link gets to open before the wire takes over. Long
  // enough for a normal direct connection (usually well under a second), short
  // enough that a player on a network with no working path is not left staring
  // at "connecting you both…".
  const WIRE_HEADSTART_MS = 3500;

  const wire = wireSupported()
    ? new Wire({
      pairId: row.id,
      seat: host ? "host" : "guest",
      onOpen: () => {
        if (begun) return;
        const wait = WIRE_HEADSTART_MS - (Date.now() - t0);
        if (wait <= 0) promoteWire();
        else wireTimer = setTimeout(promoteWire, wait);
      },
      onMessage: (msg) => routeIncoming(host, msg),
      onClose: (why) => {
        if (arena.phase === "playing" && arena.peer === wire) {
          setLog(lang("انقطع الاتصال بالخصم.", "the opponent disconnected."));
        }
      },
    })
    : null;
  if (wire) { arena.wire = wire; wire.start(); }

  function promoteWire() {
    if (begun || !wire || !wire.open) return;
    try { direct.close(); } catch { /* ignore */ }
    arena.peer = wire;
    begin("wire");
  }

  try {
    if (host) {
      const offer = await arena.peer.offer();
      await postOffer(row.id, offer);
      // Two windows, deliberately: the shorter one looks for the guest's answer
      // to *this* offer, the longer one is only reachable if he asked for the
      // offer before we published it (a guest that starts his own search the
      // instant he sees the match). Without the second window a fast guest and a
      // slow host could each time out waiting for the other.
      let answered = await waitFor(row.id, "answer", { tries: HANDSHAKE_TRIES, every: 600 });
      if (!answered) {
        // He never answered, so re-offer in case his first attempt missed it.
        await postOffer(row.id, offer);
        answered = await waitFor(row.id, "answer", { tries: HANDSHAKE_TRIES, every: 600 });
      }
      if (!answered) throw new Error("no answer");
      await arena.peer.accept(answered.answer);
      await waitForOpen(OPEN_TIMEOUT_MS);
    } else {
      const offered = await waitFor(row.id, "offer", { tries: HANDSHAKE_TRIES, every: 600 });
      if (!offered) throw new Error("no offer");
      const answer = await arena.peer.answer(offered.offer);
      await postAnswer(row.id, answer);
      // The guest's transport is still gathering ICE candidates at this point.
      // Publishing the answer is not the same as being connected: `onOpen` fires
      // when the two browsers actually reach each other, and if they never do
      // the player must be told rather than left on "connecting…".
      await waitForOpen(OPEN_TIMEOUT_MS);
    }
  } catch (err) {
    // The direct link failed, but the wire may already be carrying the match.
    // Tearing it down here is how a fallback would turn into "it counted three
    // seconds and then exited".
    if (begun) return;
    if (wire && wire.open) { promoteWire(); return; }
    setLog(lang("تعذر إتمام الاتصال. أعد المحاولة.", "could not finish the handshake. Try again."));
    resetFoundPanel();
    setPhaseUI("idle");
    if (arena.peer) arena.peer.close();
    arena.peer = null;
    // Both sides drop it. The pairing function is what decides who is host, so
    // the guest has no way of knowing the host vanished — and the host's row is
    // the one that keeps a dead match alive for the reuse window. Either side
    // cleaning up ends the match for both.
    await dropMatch(row.id);
    // And go straight back to searching. A handshake can fail for reasons that
    // have nothing to do with the opponent (a blocked TURN relay, a flaky line),
    // and leaving the player on an idle screen after fourteen seconds of waiting
    // turns one bad connection into a dead end. The flat 1.5 s pause keeps this
    // from turning into a hot loop if the failure is systematic.
    if (arena.open && !arena.cancelled) {
      setTimeout(() => {
        if (arena.phase === "idle" && arena.open && !arena.cancelled) {
          // Re-enter with a freshly read profile: the rating may have moved.
          const st = store || arenaStore;
          if (st) findArenaMatch(st, loadProfile(st));
        }
      }, 1500);
    }
  }
}

function startMatch(row, setup, profile) {
  const host = arena.role === "host";
  const me = profile;
  if (host) {
    // The host runs the simulation; the guest renders what it sends.
    arena.room = new ArenaRoom({
      pairId: row.id,
      era: "modern",
      hostName: displayName(me.name, me.id),
      guestName: t("الخصم"),
      send: (seat, msg) => {
        if (arena.peer && arena.peer.open) arena.peer.send(msg);
        else arena.room && arena.room.handle(0, msg);
      },
      broadcast: (msg) => {
        if (arena.peer && arena.peer.open) arena.peer.send(msg);
        if (arena.room) arena.room.handle(0, msg);
      },
      onEnd: () => {
        // Fallback: the "end" message is what normally finishes the match, but
        // if it was lost the tab still has to stop.
        if (arena.phase === "playing") finishArena(row, setup, profile);
      },
    });
    // Everything the room says reaches the host's own page *and* the guest: the
    // host's UI is driven by the same state messages, which is what keeps the
    // two screens identical.
    const room = arena.room;
    room.sendTo = (seat, msg) => {
      if (seat === 0 || seat === -1) window.__arenaDeliver(msg);
      if (seat !== 0 && arena.peer && arena.peer.open) arena.peer.send(msg);
    };
    room.broadcastFn = (msg) => {
      window.__arenaDeliver(msg);
      if (arena.peer && arena.peer.open) arena.peer.send(msg);
    };
    // The host's own seat has to be introduced the same way a guest's is.
    room.handle(0, { t: "hello", name: displayName(me.name, me.id) });
    if (arena.peer && arena.peer.open) arena.peer.send({ t: "hello", name: t("الخصم") });
    const err = room.start();
    if (err) {
      setLog(String(err));
      return;
    }
  } else {
    // The guest runs no simulation: it renders the host's "state" broadcasts,
    // and its own input is sent as intents. This object exists only so the rest
    // of the module can ask "is there a room?" without knowing which side it is
    // on — it must never be handed a state message to apply.
    arena.room = {
      handle: () => {},
      guest: true,
    };
  }
  beginArenaSession(row, setup, profile);
}

function beginArenaSession(row, setup, profile) {
  arena.phase = "playing";
  if (typeof window.__arenaBoot === "function") {
    window.__arenaBoot({
      role: arena.role,
      room: arena.room,
      peer: arena.peer,
      setup,
      pairId: row.id,
      profile,
      onEnd: (payload) => finishArena(row, setup, profile, payload),
    });
  }
}

// The match is over. Both sides settle their own rating from the same three
// inputs (who won, both pre-match ratings), so neither has to trust the other's
// arithmetic — only the outcome, which the host's simulation decides.
export async function finishArena(row, setup, profile, payload) {
  if (arena.phase === "over") return;
  arena.phase = "over";
  const hostRating = row.host_rating || RATING_START;
  const guestRating = row.guest_rating || RATING_START;
  // `payload.winnerSeat` is the host's decision and it travels with both the
  // "end" message and the final state. Defaulting it to 0 — the host's seat —
  // meant every unresolved ending moved the *guest's* rating down and the
  // host's up, which is the one bug in this file the player pays for in points.
  const declared = payload && (payload.winnerSeat === 0 || payload.winnerSeat === 1)
    ? payload.winnerSeat
    : null;
  const mySeat = arena.role === "host" ? 0 : 1;
  // A match nobody won must not move the rating at all.
  const decided = declared !== null && !(payload && payload.draw);
  const winnerSeat = decided ? declared : null;
  const won = decided && declared === mySeat;
  const oppRating = arena.role === "host" ? guestRating : hostRating;
  arena.lastEnd = { won, winnerSeat, draw: !decided, row, region: setup.region };
  if (arena.onEnd) {
    arena.onEnd({
      won,
      // `rated: false` tells the caller to show the result without touching the
      // profile: an undecided match is not a loss.
      rated: decided,
      draw: !decided,
      region: setup.region,
      oppRating,
      opponent: t("خصم"),
    });
  }
  // Close the meeting point: it has done its job and must not pair these two
  // again by accident.
  await dropMatch(row.id);
  if (arena.peer) {
    arena.peer.close();
    arena.peer = null;
  }
  if (arena.wire && arena.wire !== arena.peer) {
    arena.wire.close();
    arena.wire = null;
  }
}

export function cancelSearch() {
  clearTimeout(arena.pollTimer);
  if (arena.queue) arena.queue.leave();
  arena.queue = null;
  arena.phase = "idle";
  resetFoundPanel();
  setPhaseUI("idle");
  setLog(lang("أُلغي البحث.", "search cancelled."));
}

// Test hooks: the whole flow must be drivable without a network, so each step
// is reachable from here rather than only from a click handler.
if (typeof window !== "undefined") {
  window.__arena = arena;
  window.__arenaHooks = {
    setup: arenaSetup,
    splitFor,
    region: regionForPair,
    onPaired,
    showFound,
    startMatch,
    finishArena,
    setPhaseUI,
    profile: loadProfile,
    save: saveProfile,
    applyResult,
    rankTitle,
  };
}
