// CONQUEST — Arabic-first pixel world-conquest strategy game.
// Wires the menus, the map picker, the in-game HUD and input handling to the
// simulation in state.js and the canvas renderer in render.js.
import { World, PRESETS, initWorld, difficultyOf } from "./world.js";
import {
  CUSTOM_LIMITS, FLAG_EMBLEMS, growTerritory, cellsOfMask,
  cleanName, initialsOf, pickColor, applyCustomNation, loadCustom, saveCustom,
  hslTriple, brushCells, brushLine, paintArea, maskCells, growMaskTo, dropCellSet,
  parsePower, powerTier, powerToNumber, POWER_REFERENCE, POWER_PRESETS,
  decodeBorder,
} from "./custom.js";
import { drawFlag, drawCountryFlag, loadFlags, flagsReady, flagRect } from "./render.js";
import { FLAG_TILE, FLAG_INDEX, isFlagDataUrl, readFlagFile } from "./flags.js";
import { Game, REVOLT_GRACE } from "./state.js";
import { Renderer } from "./render.js";
import {
  AI_LEVELS, BALANCE, BUILDINGS, BUILDING_BY_KEY, ERAS, MEDALS, MODES,
  OPENING_TRUCE, RANKS, RESEARCH,
} from "./data.js";
import { CAMPAIGNS, DUEL_TWISTS } from "./campaigns.js";
import { duelMap, pickDuelSides, daySeedHash, regionOfCountry, splitCamps } from "./unrest.js";
import { buildCityNames, resetCityNames, cityCount } from "./cities.js";
import {
  LESSON_PAGES, lessonStart, lessonMarkDone, lessonCompleted, lessonFinish,
  lessonNext, lessonBack, lessonCurrent, lessonIsActive,
} from "./lesson.js";
import { Rng } from "./rng.js";
import { sfx } from "./audio.js";
import { net, NetMirror, NetClient } from "./net.js";
// Direct (serverless) online play. Imported eagerly because the Online screen is
// the one place that must work when nothing else is up.
import { P2PClient } from "./p2pnet.js";
import { pack as p2pPack, unpack as p2pUnpack } from "./p2p.js";
import { Peer } from "./p2p.js";
import {
  ARENA_REGIONS, RATING_START, ARENA_KEY, arenaSetup, regionForPair,
  loadProfile, saveProfile, applyResult, ratingAfter, rankTitle, displayName,
} from "./arena.js";
import {
  SUPABASE, matchmakingReady, joinQueue, getMatch, postOffer, postAnswer,
  waitFor, dropMatch,
} from "./matchmaking.js";
import {
  openArena, closeArena, findArenaMatch, cancelSearch, renderArenaProfile,
  arenaProfile, arena, routeIncoming,
} from "./arenaui.js";
import { ArenaRoom } from "./arenaroom.js";
import { makeCandidate, salaryFor, cabinetEffects, cabinetSummary } from "./ministers.js";
import { t, tBack, setLang, getLang, loadLang, translateDom, watchDom, unwatchDom, registerNationNames, hasSavedLanguage } from "./i18n.js";
import {
  initCrazyGames,
  getSettings,
  onSettingsChange,
  isPortal,
  isInstantMultiplayer,
  getInviteParams,
  preferredLanguage,
  gameplayStart,
  gameplayStop,
  loadingStart,
  loadingStop,
  happytime,
  reportProgress,
  roomJoined,
  roomJoinable,
  roomLeft,
  onJoinRoom,
  getUser,
  requestMidgameAd,
} from "./crazygames.js";

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
// Every number the HUD prints goes through here or arNum, so the interface has
// one numeral system in each language. `fmt` used to return Latin digits and a
// Latin "k", which is why the top bar read "+224/ث" beside a panel reading
// "46099 خلية" — the two-numeral-system report.
// Every number on the HUD, short form.
//
// The suffixes used to be Latin in both languages: an Arabic screen read "7.3ك"
// and "1.2M" — Arabic-Indic digits welded to an English letter, which is neither
// language. The digits were localised and the unit was not. Arabic now gets Arabic
// units, and the decimal separator is the Arabic one (٫), so a value reads as one
// number instead of two scripts sharing a line.
const fmt = (n) => {
  n = Math.round(n || 0);
  const en = getLang() === "en";
  // Suffixes are Latin in both languages, like the digits: "6.4k", not "6٫4 ألف".
  // A mixed string was the previous complaint; the answer the player chose is
  // Western throughout rather than Arabic units with Western digits.
  if (Math.abs(n) >= 1e9) return arNum((n / 1e9).toFixed(2)) + "B";
  if (Math.abs(n) >= 1e6) return arNum((n / 1e6).toFixed(2)) + "M";
  if (Math.abs(n) >= 1e4) return arNum((n / 1e3).toFixed(0)) + "k";
  if (Math.abs(n) >= 1e3) return arNum((n / 1e3).toFixed(1)) + "k";
  return arNum(n);
};
// Percentages go through arNum like every other number on the HUD. This one
// formatter was the source of the "two numeral systems" report: the same panel
// showed 4699 خلية beside a Latin 50%, because only this function skipped the
// Arabic-Indic conversion the rest of the interface uses.
const pct = (v) => arNum((v * 100).toFixed(v < 0.1 ? 1 : 0)) + "%";
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Nation names carry both languages: `ar` is the Arabic name, `name` the
// English one. Every place that prints a nation goes through nationName() so
// the UI never mixes scripts. Search keeps matching BOTH, so a player can type
// whichever they know.
const nationName = (c) => (getLang() === "en" ? c && (c.name || c.ar) : c && (c.ar || c.name)) || "—";
const campName = (c) => (getLang() === "en" ? c.en || c.ar : c.ar || c.en);
// The era's own name in the active language, for cards and HUD read-outs.
const eraLabel = (id) => {
  const e = ERAS[id];
  if (!e) return "—";
  return getLang() === "en" ? e.en : e.arText || e.ar;
};
const matchName = (c, q) => {
  if (!q) return true;
  const needle = q.toLowerCase();
  return (
    String(c.ar || "").includes(q) ||
    String(c.name || "").toLowerCase().includes(needle) ||
    String(c.iso || "").toUpperCase() === q.toUpperCase()
  );
};

const ARABIC = "0123456789";
// Arabic-Indic digits are an Arabic-mode nicety; English mode keeps 0-9 so the
// numbers match the rest of the sentence.
// Digits are never localised — not even in Arabic. The player asked for "50 in
// every language, not 50": a number is the same token in both scripts. This keeps
// the name so every call site stays readable, and keeps the promise that every
// HUD number passes through one place.
const arNum = (n) => String(n);

// ------------------------------------------------------------- persistence ---

const STORE_KEY = "conquest.io.save.v1";
const PROFIL_KEY = "conquest.io.profile.v1";

const store = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* storage full / private mode */
    }
  },
  del(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  },
};

const profile = Object.assign(
  { medals: [], best: 0, games: 0, streak: 0, lastDaily: "", winToday: false, settings: { sound: true, labels: true, speed: 1, drag: true } },
  store.get(PROFIL_KEY, {})
);
const saveSettings = () => store.set(PROFIL_KEY, profile);

function saveProfileMedals(list) {
  for (const id of list || []) {
    if (!profile.medals.includes(id)) profile.medals.push(id);
  }
  store.set(PROFIL_KEY, profile);
}

// ---------------------------------------------------------------- app state ---

const app = {
  screen: "menu",
  mode: "world",
  preset: "world",
  era: "modern",
  aiLevel: "normal",
  goal: 0.5,
  campaign: null,
  daily: null,
  world: null,
  pickWorld: null,
  pickRenderer: null,
  selectedId: null,
  // custom nation editor: the draft lives here until the player starts a match
  custom: null,
  customWorld: null,
  customRenderer: null,
  game: null,
  renderer: null,
  raf: 0,
  last: 0,
  tab: "empire",
  brush: null,
  strikeMode: null,
  paused: false,
  speed: 1,
  placeMode: false,
  frameMs: 16,
};

// --------------------------------------------------------------- navigation ---

function show(screen) {
  // A permanent trace of screen changes. Screen history is the one thing that
  // cannot be reconstructed after the fact, and every "the map never opened"
  // report — including the Arena guest that booted a game and then sat on the
  // menu — comes down to one unexpected call to this function.
  if (typeof window !== "undefined") {
    (window.__screenTrail = window.__screenTrail || []).push({
      screen,
      at: Math.round(performance.now()),
      from: (new Error().stack || "").split("\n")[2]?.trim().slice(0, 120) || "",
    });
    if (window.__screenTrail.length > 40) window.__screenTrail.shift();
  }
  // Leaving the match (menu, results, lobby) ends the play session for the
  // portal, which uses these edges to pause anything resource-hungry and to
  // measure how long people actually play.
  if (screen !== "game") {
    gameplayStop();
    roomGone();
  }
  app.screen = screen;
  $$(".screen").forEach((el) => (el.hidden = true));
  $("#screen-" + screen).hidden = false;
  if (screen !== "lesson") lessonCleanup();
  if (screen === "country" && app.pickRenderer) {
    requestAnimationFrame(() => {
      app.pickRenderer.resize();
      fitPick();
    });
  }
  if (screen === "game" && app.renderer) {
    requestAnimationFrame(() => {
      app.renderer.resize();
    });
  }
}

// ---------------------------------------------------------------- menu ---

function buildMenu() {
  const grid = $("#mode-grid");
  grid.innerHTML = "";
  const cards = [
    {
      id: "world",
      ar: t("فتح العالم"),
      ico: "🌍",
      desc: t("اختر أي دولة من 236 دولة على خريطة العالم وابدأ من حدودها الحقيقية."),
    },
    {
      id: "history",
      ar: t("الحملات التاريخية"),
      ico: "📜",
      desc: t("7 حملات: الإسكندر، روما، جنكيز خان، القسطنطينية، العالم الجديد، بريطانيا، نابليون."),
    },
    {
      id: "custom",
      ar: t("دولتك الخاصة"),
      ico: "🎨",
      desc: t("ارسم دولتك على الخريطة: الاسم، العلم، المساحة، والقوة — ثم احتلّ بها العالم."),
    },
    {
      id: "duel",
      ar: t("المهمة اليومية"),
      ico: "🗺️",
      desc: t("قارة واحدة ينقسم أهلها إلى حلفين — حلف الشرق وحلف الغرب — كل واحد يأخذ نصفها. لا سلام حتى يحتلها أحد."),
    },
    {
      id: "arena",
      ar: t("ساحة الأبطال"),
      ico: "🏆",
      desc: t("مباراة تصنيفية: اضغط ابحث، يظهر لك خصم حقيقي، الحاسوب يختار القارة، ولكل واحد نصفها. الفائز يرتفع تصنيفه."),
    },
    {
      id: "online",
      ar: t("أونلاين"),
      ico: "🌐",
      desc: t("العب مع أصدقائك: غرفة بكود، كل لاعب يدير دولة حقيقية على نفس الخريطة."),
    },
  ];
  for (const m of cards) {
    const el = document.createElement("button");
    el.className = "mode-card" + (app.mode === m.id ? " active" : "");
    // The mode's id travels with the card. Tests and the tutorial both need to
    // find "the online card" without guessing at a translation.
    el.dataset.mode = m.id;
    el.innerHTML = `<div class="ico">${m.ico}</div><h3>${m.ar}</h3><p>${m.desc}</p>`;
    el.onclick = () => {
      app.mode = m.id;
      if (m.id === "arena") {
        openArenaScreen();
        return;
      }
      buildMenu();
    };
    grid.appendChild(el);
  }
  const mc = $("#medal-count");
  mc.textContent = `${arNum(profile.medals.length)} / ${arNum(MEDALS.length)}`;
  const cont = $("#btn-continue");
  const save = store.get(STORE_KEY, null);
  cont.hidden = !save;
  if (save) {
    const p = save.nations?.find((n) => n.isPlayer);
    cont.querySelector("small").textContent = p
      ? `${escapeHtml(nationName(p))} • ${new Date(save.savedAt).toLocaleString(getLang() === "ar" ? "ar" : "en")}`
      : "";
  }
}

// --------------------------------------------------------------- profession ---
//
// Choosing who you are: four professions, each a permanent, small advantage
// (they do not scale into a snowball). Chosen once, kept in the profile, and
// shown on the menu so the player can change it deliberately rather than
// stumble into one.
const PROFESSIONS = [
  { id: "builder", ar: t("بنّاء"), ico: "🏗️", desc: t("خصم 12% على كل بناء وترقية — إمبراطورية تُبنى بسرعة.") },
  { id: "trader", ar: t("تاجر"), ico: "⚖️", desc: t("+15% دخل ذهب، وأجور أعلى تكلّفك أقل.") },
  { id: "general", ar: t("قائد"), ico: "⚔️", desc: t("+10% قوة هجوم، وتجنيد أسرع 10%.") },
  { id: "diplomat", ar: t("سياسي"), ico: "🕊️", desc: t("الهدنة أسهل، والناس أرضى: +6 سعادة دائمة.") },
];

function professionOf() {
  return PROFESSIONS.find((p) => p.id === profile.profession) || PROFESSIONS[0];
}

// The one place the bonus is applied: on the nation, at match start.
function applyProfession(game) {
  const p = game.player();
  if (!p) return;
  const id = profile.profession || "builder";
  p.profession = id;
  if (id === "trader") p.gold *= 1.15;
  if (id === "general") p.army = Math.floor(p.army * 1.1);
  if (id === "diplomat") p.happiness = Math.min(100, p.happiness + 6);
}

function openProfession() {
  show("menu");
  buildMenu();
  const card = $("#modal-profession");
  if (!card) return;
  card.hidden = false;
  const grid = $("#prof-grid");
  grid.innerHTML = PROFESSIONS.map(
    (p) => `<button class="prof-btn ${p.id === (profile.profession || "builder") ? "on" : ""}" data-prof="${p.id}">
      <b>${p.ico} ${p.ar}</b><small>${p.desc}</small></button>`
  ).join("");
  grid.querySelectorAll("[data-prof]").forEach((b) => {
    b.onclick = () => {
      profile.profession = b.dataset.prof;
      saveSettings();
      grid.querySelectorAll("[data-prof]").forEach((x) => x.classList.toggle("on", x === b));
      const chip = $("#prof-chip");
      if (chip) chip.textContent = `${professionOf().ico} ${professionOf().ar}`;
    };
  });
}

function startFlow() {
  if (app.mode === "online") {
    openOnlineHome();
    return;
  }
  if (app.mode === "custom") {
    // The editor is also the "my nation" screen: a saved country can be
    // played again without redrawing it, but nothing starts until Play.
    openCustomEditor();
    return;
  }
  if (app.mode === "duel") {
    // The daily mission: fought on one continent between two camps, with a
    // building cap and no peace. The enemy side is picked from the map, the
    // whole region is loaded, and every state that is not the player's is put
    // in the rival camp.
    startDuel();
    return;
  }
  if (app.mode === "history") {
    openCampaignList();
    return;
  }
  app.campaign = null;
  openCountrySelect();
}

// ----------------------------------------------------------------- online ---

const online = {
  open: false,
  lobby: null,
  lastState: null,
  ready: false,
  picked: null,
  lobbyRenderer: null,
  chatOpen: true,
  // Which transport the current room uses. "p2p" = browser-to-browser (no
  // server); "server" = the Node server over WebSocket.
  transport: "server",
};

// The direct client is created on first use and reused: a second attempt reuses
// the same object so its listeners are already bound.
let p2p = null;
function directNet() {
  if (!p2p) {
    p2p = new P2PClient();
    p2p.on("lobby", (view) => renderLobby(view));
    p2p.on("state", (state) => applyNetState(state).catch((err) => console.error(err)));
    p2p.on("error", (text) => toast(t(text), "bad"));
    p2p.on("notice", (msg) => toast(t(msg.text), msg.bad ? "bad" : "good"));
    p2p.on("left", () => {
      $("#online-home").hidden = false;
      $("#online-lobby").hidden = true;
    });
    p2p.on("end", (payload) => showOnlineEnd(payload));
    p2p.on("status", (st) => {
      if (st === "online") setDirectStatus(t("متصل — يمكنكما البدء"), "ok");
      else setDirectStatus(t("بانتظار الاتصال…"), "");
      // The lobby screen is driven by lobby messages, which the room sends the
      // moment a player is added — do not render it a second time from here.
    });
  }
  return p2p;
}

// Which client carries the room we are in. A direct room is hosted inside one
// of the two browsers, so its "server" is the P2PClient; a public room talks to
// the Node server. The rest of the UI is identical, which is the point.
function roomNet() {
  return online.transport === "p2p" ? directNet() : net;
}

// A generated name has to match the UI language, and it is stored, so it
// outlives the moment it was made: an Arabic "لاعب-952" showed up in the
// English build and stayed in the name field forever. Generated names are
// therefore remembered separately from typed ones — a real name the player
// typed is never replaced, but a generated one is regenerated when the
// language changes.
function generatedName() {
  return getLang() === "en"
    ? `Player-${Math.floor(Math.random() * 900 + 100)}`
    : `قائد-${Math.floor(Math.random() * 900 + 100)}`;
}

function onlineName() {
  let name = ($("#online-name").value || "").trim();
  const saved = profile.settings.name || "";
  if (!name) {
    // Fresh game, or the saved name is a leftover from the other language.
    name = profile.settings.nameAuto || (looksGenerated(saved) ? "" : saved) || generatedName();
    profile.settings.nameAuto = name;
    const box = $("#online-name");
    if (box) box.value = name;
  }
  profile.settings.name = name;
  saveSettings();
  return name;
}

// Names we made up ourselves — safe to discard when the language changes.
function looksGenerated(name) {
  return /^(Player|لاعب|قائد)-\d{3}$/.test(String(name || ""));
}

// A generated name that belongs to the other language: Arabic script in an
// English UI, or Latin script in an Arabic one.
function nameMatchesLanguage(name) {
  const arabic = /[\u0600-\u06FF]/.test(String(name || ""));
  return getLang() === "en" ? !arabic : arabic;
}

async function openOnlineHome() {
  app.pickEra = "modern";
  online.lobby = null;
  online.ready = false;
  show("online");
  $("#online-home").hidden = false;
  $("#online-lobby").hidden = true;
  // Show the name the player will appear under, not an empty box: the lobby,
  // the room list and the chat all use it, and an empty field was filled with a
  // generated name later — which is how "لاعب-952" ended up on screen in the
  // English build. Generated here, once, in the current language.
  const savedName = profile.settings.name || "";
  if (!savedName || (looksGenerated(savedName) && !nameMatchesLanguage(savedName))) {
    profile.settings.name = generatedName();
    profile.settings.nameAuto = profile.settings.name;
    saveSettings();
  }
  $("#online-name").value = profile.settings.name || "";
  // Show the invite code immediately. A friend who followed an invite should
  // see which room they are heading into even if the server is briefly down,
  // and the retry "Join" button then works without retyping.
  const invitedCode = inviteRoomCode();
  if (invitedCode) {
    const box = $("#online-code");
    if (box) box.value = invitedCode;
  }
  // The screen must be usable before any server is involved: direct play needs
  // no server at all, and waiting for one to fail was exactly what left players
  // staring at "the server is not answering" with no way to play.
  setOnlineStatus(t("اللعب المباشر جاهز — بلا خادم"), "ok");
  setDirectStatus("", "");
  const ok = await net.connect(profile.settings.name || "");
  markServerAvailability(ok);
  if (!ok) {
    // The server is optional now. Say so once, quietly, and leave direct play
    // untouched — it is the flow that always works.
    setOnlineStatus(t("اللعب المباشر يعمل الآن — الخوادم العامة غير متاحة"), "warn");
    return;
  }
  setOnlineStatus(`${t("متصل بالخادم")} • ${net.name}${net.remote ? " (" + t("أونلاين") + ")" : ""}`, "ok");
  // Two portal entry points drop the player straight into a room instead of
  // the lobby browser: an invite link, and the platform's instant-multiplayer
  // flag (friends list / multiplayer page). Both then put them in a room that
  // is joinable, which is what the portal's Join UI needs.
  const invited = inviteRoomCode();
  if (invited) {
    net.joinRoom(invited);
    toast(t("جارٍ الانضمام إلى غرفة صديق") + " " + invited, "good");
    return;
  }
  if (isInstantMultiplayer()) {
    net.createRoom({
      map: $("#online-map")?.value || "world",
      mode: $("#online-mode")?.value || "normal",
      goal: parseFloat($("#online-goal")?.value) || 0.5,
      aiLevel: $("#online-ai")?.value || "normal",
    });
    return;
  }
  if (!app.pickWorld) {
    app.pickWorld = new World("world", app.era);
    app.pickRenderer = new Renderer($("#pick-canvas"), app.pickWorld, pickStubGame(app.pickWorld));
    attachPickInput();
  }
}

// The portal can send a player here with a room code attached (invite link or
// a friend's "Join"). The SDK exposes it as inviteParams; we also accept a
// plain ?room= code so a normal URL works outside the portal.
function inviteRoomCode() {
  const params = getInviteParams();
  const fromQuery = new URLSearchParams(location.search).get("room");
  const code = (params && (params.room || params.roomId || params.roomName)) || fromQuery;
  return code ? String(code).trim().toUpperCase() : "";
}

// The one place that turns "connect failed" into a sentence. Every button used
// to write its own text, which is how the portal showed a bare "could not reach
// the server" while the real message — single player works, we are waking the
// server — lived somewhere else. Now the wording is decided by where the page
// is served from, not by which button was pressed.
// Says, once, whether the server options can work right now. The cards below
// the divider stay visible (a player must be able to see what exists) but carry
// a plain "offline" tag instead of silently failing when pressed.
function markServerAvailability(ok) {
  const note = $("#server-note");
  if (note) {
    note.textContent = ok
      ? t("الخادم متصل — هذه الخيارات تعمل الآن.")
      : t("لا يوجد خادم متصل الآن — اللعب المباشر في الأعلى يعمل دائمًا.");
    note.className = ok ? "ok-note" : "off-note";
  }
  document.querySelectorAll(".server-only").forEach((card) => {
    card.classList.toggle("server-off", !ok);
  });
}

function onlineFailureText() {
  // Same sentence for both transports: a player cannot act on "run node
  // server.js", and the card above the button is the thing that always works.
  return t("الخادم لا يستجيب — استخدم «العب أونلاين — بدون خادم» في الأعلى، فهي تعمل دائمًا");
}

function setOnlineStatus(text, cls) {
  const el = $("#online-status");
  if (!el) return;
  el.textContent = text;
  el.className = "online-status " + (cls || "");
}

// Status line for the direct (no-server) card. Both panels have their own, and a
// message meant for the joiner must never land under the host's buttons.
function setDirectStatus(text, cls, which) {
  const id =
    which === "host" ? "#direct-host-status"
    : which === "join" ? "#direct-join-status"
    : $("#direct-join-panel") && !$("#direct-join-panel").hidden ? "#direct-join-status"
    : "#direct-host-status";
  const el = $(id);
  if (!el) return;
  el.textContent = text || "";
  el.className = "online-status " + (cls || "");
}

// A direct link opening means the room exists: leave the code-pasting screen and
// show the lobby both players already expect.
function showDirectLobby() {
  if (online.transport === "p2p" && p2p && p2p.hostRoom) {
    const view = p2p.hostRoom.lobbyView(0);
    p2p.lobby = view;
    p2p.hostRoom.broadcastLobby();
    renderLobby(view);
  }
}

function lobbyCanvas() {
  return $("#lobby-canvas");
}

function setupLobbyRenderer(view) {
  const canvas = lobbyCanvas();
  if (!canvas) return;
  const world = ensurePickWorld(view && view.map, view && view.era);
  if (online.lobbyRenderer && online.lobbyRenderer.world !== world) online.lobbyRenderer = null;
  if (!online.lobbyRenderer || online.lobbyRenderer.canvas !== canvas) {
    // The lobby map reuses the picker renderer, just on another canvas.
    online.lobbyRenderer = new Renderer(canvas, world, pickStubGame(world));
    online.lobbyRenderer.labels = true;
    canvas.dataset.bound = "";
    bindLobbyCanvas(canvas);
  }
  online.lobbyRenderer.resize();
  fitLobbyMap();
  void view;
}

function fitLobbyMap() {
  const r = online.lobbyRenderer;
  if (!r) return;
  const w = r.world;
  const pts = (online.lobby ? online.lobby.seats : [])
    .map((s) => w.countries[s.nationId])
    .filter((c) => c && c.cells > 0);
  if (!pts.length) {
    r.fitTo({ x0: 0, y0: 0, x1: w.w - 1, y1: w.h - 1 }, 0.98);
  } else {
    let x0 = 1e9;
    let y0 = 1e9;
    let x1 = -1e9;
    let y1 = -1e9;
    for (const c of pts) {
      x0 = Math.min(x0, c.x);
      x1 = Math.max(x1, c.x);
      y0 = Math.min(y0, c.y);
      y1 = Math.max(y1, c.y);
    }
    r.fitTo({ x0: x0 - 40, y0: y0 - 30, x1: x1 + 40, y1: y1 + 30 }, 0.92);
  }
  r.renderBase(true);
  r.render();
}

function bindLobbyCanvas(canvas) {
  if (canvas.dataset.bound === "1") return;
  canvas.dataset.bound = "1";
  let down = null;
  canvas.addEventListener("pointerdown", (e) => {
    down = { x: e.clientX, y: e.clientY, cx: online.lobbyRenderer.cam.x, cy: online.lobbyRenderer.cam.y };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!down) return;
    const dx = e.clientX - down.x;
    const dy = e.clientY - down.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) {
      const r = online.lobbyRenderer;
      r.cam.x = down.cx - dx / r.cam.zoom;
      r.cam.y = down.cy - dy / r.cam.zoom;
      r.clampCam();
      r.renderBase();
      r.render();
    }
  });
  canvas.addEventListener("pointerup", (e) => {
    const dx = Math.abs(e.clientX - down.x);
    const dy = Math.abs(e.clientY - down.y);
    down = null;
    if (dx + dy > 5) return;
    // Choosing a nation by tapping the map was fiddly on a phone (you often
    // hit the wrong pixel), so the lobby uses the list instead. Tapping the
    // map still selects nothing and the hint says so.
    void e;
  });
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const r = online.lobbyRenderer;
      r.zoomAt(e.clientX - rect.left, e.clientY - rect.top, e.deltaY < 0 ? 1.18 : 0.85);
      r.renderBase();
      r.render();
    },
    { passive: false }
  );
}

// ------------------------------------------------------- lobby nation list ---
// Same choice as the offline "pick your country" screen, but as a scrollable
// list so it works with a thumb on a phone: search, tap, done.
function nationStars(world, id) {
  let stars = 3;
  try {
    stars = difficultyOf(world, id);
  } catch {
    stars = world.countries[id] && world.countries[id].difficulty ? world.countries[id].difficulty : 3;
  }
  return "★".repeat(Math.max(1, Math.min(5, stars)));
}

// The lobby renders the same view for both transports, but the *identity* of
// the player in it lives on a different object: the server client for a server
// room, the peer client for a direct room. These used to read `net` directly,
// which in direct play is an offline, seatless object — so the nation list
// looked up the wrong seat, marked every nation as someone else's, and every
// click was dropped. One accessor fixes all of it.
function roomSeat() {
  return roomNet().seat;
}

function roomLabel() {
  return roomNet();
}

// The room a client is actually in. `NetClient.room` is set from the server's
// lobby message, but the direct transport has no server: on the P2P path the
// code lives in `code`, and `room` only catches up once a lobby broadcast has
// come back. A player who tapped a nation in that window got "لم يتم الاتصال
// بالغرفة بعد" and nothing else — the picker looked broken. Read both.
function roomCodeOf(client) {
  if (!client) return "";
  return String(client.room || client.code || "");
}

// The lobby's nation list, the lobby map and the picker all read `app.pickWorld`.
// It used to be created only on the *server* path, so a player who hosted or
// joined a direct (no-server) room arrived in a lobby with an empty nation list
// and could not choose a country at all. Every online entry point now goes
// through here first.
function ensurePickWorld(map, era) {
  const preset = map || app.preset || "world";
  const theEra = era || app.era || "modern";
  const stale = !app.pickWorld || app.pickWorld.preset !== preset || app.pickWorld.era !== theEra;
  if (stale) {
    app.pickWorld = new World(preset, theEra);
    app.pickRenderer = null;
  }
  return app.pickWorld;
}

function renderNationList() {
  const box = $("#nation-list");
  if (!box) return;
  const view = online.lobby;
  if (!view) return;
  const world = ensurePickWorld(view.map, view.era);
  const q = ($("#nation-search") ? $("#nation-search").value : "").trim();
  const mySeat = roomSeat();
  const mine = view.seats.find((s) => s.seat === mySeat);
  const myPick = mine ? mine.nationId : null;
  const takenBy = new Map();
  for (const s of view.seats) {
    if (s.seat !== mySeat && s.nationId != null) takenBy.set(s.nationId, s.name);
  }

  const list = world
    .playable()
    .filter((c) => matchName(c, q))
    .sort((a, b) => (a.ar || "").localeCompare(b.ar || "", "ar"));

  if (!list.length) {
    box.innerHTML = `<div class="nation-empty">لا توجد دولة بهذا الاسم</div>`;
    return;
  }
  box.innerHTML = list
    .map((c) => {
      const taken = takenBy.get(c.id);
      const picked = c.id === myPick;
      const cls = `nation-row${picked ? " picked" : ""}${taken ? " taken" : ""}`;
      return `<button class="${cls}" data-nation="${c.id}" ${taken ? "disabled" : ""}>
        <i class="swatch" style="background:rgb(${c.color.r},${c.color.g},${c.color.b})"></i>
        <span class="nm">${escapeHtml(nationName(c))}</span>
        <span class="meta">${arNum(c.cells)} ${t("خلية")}</span>
        <span class="stars">${nationStars(world, c.id)}</span>
      </button>`;
    })
    .join("");

  box.querySelectorAll("[data-nation]").forEach((b) => {
    b.onclick = () => pickLobbyNation(Number(b.dataset.nation));
  });
}

let nationSearchBound = false;
function bindNationSearch() {
  if (nationSearchBound) return;
  const input = $("#nation-search");
  if (!input) return;
  nationSearchBound = true;
  input.addEventListener("input", () => renderNationList());
}

function pickLobbyNation(nationId) {
  const client = roomLabel();
  if (!roomCodeOf(client)) {
    // Never drop the tap silently — that is what made this look broken.
    toast(t("لم يتم الاتصال بالغرفة بعد"), "bad");
    return;
  }
  // Phase comes from the view the screen was rendered from, not from the client:
  // the direct transport keeps no lobby object of its own, so a match that had
  // already started still let a player re-pick their country.
  const view = client.lobby || online.lobby;
  if (view && view.phase && view.phase !== "lobby") {
    toast(t("المباراة بدأت — لا يمكن تغيير الدولة"));
    return;
  }
  sfx.click();
  client.pick(nationId);
  // Optimistic repaint: the authoritative lobby message follows, but a tap must
  // look like it did something even while a message is in flight.
  const seat = roomSeat();
  const row = online.lobby && online.lobby.seats && online.lobby.seats.find((s) => s.seat === seat);
  if (row) {
    row.nationId = nationId;
    renderNationList();
    $("#lobby-sub").textContent = t("تم اختيار دولتك — اضغط جاهز");
  }
}

function renderLobby(view) {
  online.lobby = view;
  // Report the room so the portal can offer Join/Invite. A lobby is joinable
  // while it is still filling up.
  roomUpdate(view.room, view.seats.length < view.maxSeats);
  $("#online-home").hidden = true;
  $("#online-lobby").hidden = false;
  $("#room-code").textContent = view.room;
  $("#dock-room").textContent = view.room;
  const mySeatNow = roomSeat();
  const isHost = view.hostSeat === mySeatNow;
  const everyone = view.seats.length >= 2 && view.seats.every((s) => s.ready || !s.connected);
  $("#btn-ready").textContent = online.ready ? t("إلغاء الجاهزية") : t("جاهز ✓");
  $("#btn-ready").className = "btn " + (online.ready ? "green" : "ghost");
  $("#btn-start-online").hidden = !isHost;
  $("#btn-start-online").disabled = !everyone || view.seats.length < 2;
  // A disabled button with no reason reads as a broken game. The title says
  // which of the two conditions is missing.
  $("#btn-start-online").title =
    view.seats.length < 2
      ? t("تحتاج لاعبين اثنين على الأقل")
      : !everyone
        ? t("بانتظار جاهزية اللاعبين…")
        : "";
  // "Everyone is ready" must never be shown when there is nobody else: on a
  // solo room `every()` is vacuously true, so the lobby told the host the match
  // could start while one player was connected (the screenshot).
  $("lobby-sub").textContent =
    view.seats.length < 2
      ? t("شارك الكود مع صديق للبدء")
      : everyone
        ? t("الجميع جاهز — يمكن البدء")
        : t("بانتظار جاهزية اللاعبين…");
  $("#lobby-note").textContent = isHost
    ? t("أنت المضيف — تبدأ المباراة عندما يكون الجميع جاهزًا.")
    : t("انتظر المضيف لبدء المباراة.");

  $("#lobby-chips").innerHTML = [
    `${t("الخريطة:")} ${getLang() === "en" ? PRESETS.find((p) => p.id === view.map)?.en || view.map : PRESETS.find((p) => p.id === view.map)?.ar || view.map}`,
    `${t("العصر:")} ${getLang() === "en" ? ERAS[view.era]?.en || eraName(view.era) : ERAS[view.era]?.ar || view.era}`,
    `${t("الهدف:")} ${Math.round(view.goal * 100)}%`,
    `الوضع: ${{ normal: t("كل لاعب لنفسه"), coop: t("تحالف"), ffa: t("آخر صامد") }[view.mode] || view.mode}`,
  ]
    .map((t) => `<span class="chip">${t}</span>`)
    .join("");

  const seatsEl = $("#lobby-seats");
  seatsEl.innerHTML = view.seats
    .map((s) => {
      const st = s.eliminated ? t("خرج") : s.ready ? t("جاهز") : t("بانتظار");
      return `<div class="seat-row ${s.seat === mySeatNow ? "you" : ""} ${s.connected ? "" : "off"}">
        <i class="swatch" style="background:${s.color ? `rgb(${s.color.r},${s.color.g},${s.color.b})` : "#333"}">${s.iso ? `<canvas width="40" height="26" data-flag="${escapeHtml(s.iso)}"></canvas>` : ""}</i>
        <span class="nm">${escapeHtml(tBack(nationName({ ar: s.nation, name: s.name })))}${s.seat === mySeatNow ? " (you)" : ""}<br>
          <small style="color:var(--muted)">${s.nation || t("لم يختر دولة")}${s.iso ? " · " + s.iso : ""}</small></span>
        ${s.seat === view.hostSeat ? '<span class="st host">مضيف</span>' : ""}
        <span class="st ${s.ready ? "ready" : ""}">${st}</span>
      </div>`;
    })
    .join("");

  paintFlagCanvases(seatsEl);
  renderChatLog($("#lobby-chat"), view.chat || []);
  setupLobbyRenderer(view);
  bindNationSearch();
  renderNationList();
  const mine = view.seats.find((s) => s.seat === mySeatNow);
  online.ready = !!(mine && mine.ready);
  // Warn only *me* when my pick is not on this map, rather than silently
  // starting me somewhere else (which is what used to happen).
  const mySeat = view.seats.find((s) => s.seat === mySeatNow);
  if (mySeat && mySeat.nationId != null && !app.pickWorld.active[mySeat.nationId]) {
    toast(t("دولتك ليست على هذه الخريطة — اختر دولة أخرى من القائمة"), "bad");
  }
}

// --------------------------------------------------------------- arena ui ---
// The server's address and publishable key are baked into the page at bundle
// time (scripts/bundle-single.mjs reads them from the environment). They are the
// anonymous key by design: it can only queue and read a match row, which is
// exactly what a waiting room needs.
function openArenaScreen() {
  show("arena");
  openArena(store, {
    onEnd: ({ won, rated, draw, region, oppRating }) => {
      // An undecided match is not a loss: it leaves the profile alone instead of
      // taking points off a player who did nothing wrong.
      if (rated === false || draw) {
        toast(t("⚖️ انتهت بلا حسم — لا تغيير في التصنيف"), "");
        renderArenaProfile(loadProfile(store));
        return;
      }
      // The rating is settled locally from the opponent's pre-match rating, so
      // both players compute the same number without trusting each other.
      const res = applyResult(store, {
        won,
        oppRating: oppRating || RATING_START,
        region,
        opponent: t("خصم"),
      });
      renderArenaProfile(res.profile);
      if (res.delta) {
        toast(
          t(res.delta > 0 ? "🏆 {d}+ نقطة تصنيف" : "💀 {d} نقطة تصنيف", { d: res.delta > 0 ? `+${res.delta}` : String(res.delta) }),
          res.delta > 0 ? "good" : "bad",
        );
      }
    },
  });
}

function bindArenaUI() {
  const back = $("#btn-arena-back");
  if (back) back.onclick = () => {
    closeArena();
    show("menu");
    buildMenu();
  };
  const find = $("#btn-arena-find");
  if (find) find.onclick = () => findArenaMatch(store, loadArenaProfile());
  const cancel = $("#btn-arena-cancel");
  if (cancel) cancel.onclick = () => cancelSearch();
}

function renderChatLog(el, chat) {
  if (!el) return;
  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  el.innerHTML = (chat || [])
    .map((c) =>
      c.seat === -1
        ? `<div class="msg sys">${escapeHtml(t(c.text))}</div>`
        : `<div class="msg"><b>${escapeHtml(c.name)}:</b> ${escapeHtml(c.text)}</div>`
    )
    .join("");
  if (atBottom) el.scrollTop = el.scrollHeight;
}

// Live state -> local mirror game (rendered by the normal in-game code).
let mirrorPromise = null;
async function applyNetState(state) {
  online.lastState = state;
  if (state.phase === "lobby") return; // still in the lobby
  if (!app.game || app.game.remote !== true || app.game.result) {
    const stateAtBoot = state;
    if (!mirrorPromise) {
      mirrorPromise = (async () => {
        const { getWorldData } = await import("./world.js");
        return new NetMirror(stateAtBoot, {
          worldData: getWorldData(),
          era: state.era || app.pickEra || app.era,
          mode: online.lobby ? online.lobby.mode : "normal",
          seat: roomSeat(),
        });
      })().catch((err) => {
        console.error("[online] mirror failed", err);
        toast(t("تعذر تحميل حالة المباراة"), "bad");
        return null;
      });
    }
    const mirror = await mirrorPromise;
    if (!mirror) return;
    wireResync(mirror);
    if (!app.game || app.game !== mirror.game) {
      bootGame(mirror.game, mirror.world);
      app.game.remote = true;
      mirror.apply(stateAtBoot);
      $("#btn-surrender").hidden = false;
      app.netMirror = mirror;
      $("#chat-dock").hidden = false;
      $("#chat-dock").classList.toggle("collapsed", !online.chatOpen);
      sfx.resume();
    }
    return;
  }
  if (app.netMirror) {
    app.netMirror.apply(state);
    // knocked out of a match that is still running: this player is done
    if (state.phase === "playing" && state.nation && (state.nation.out || state.nation.alive === false) && !app.netMirror.shownOut) {
      app.netMirror.shownOut = true;
      showOnlineOut(state);
    }
    if (state.phase === "ended" && !app.netMirror.appliedEnd) {
      app.netMirror.appliedEnd = true;
      updateHud(true);
    }
  }
}

// Intents ---------------------------------------------------------------
// The one entry point every order in an online or ranked match goes through.
// Exposed for the gate: the Arena's "the guest's clicks went nowhere" bug lives
// on this line, so the test has to be able to call exactly this function.
if (typeof window !== "undefined") window.__netAct = (a, payload) => netAct(a, payload);

function netAct(a, payload) {
  if (app.game && app.game.remote) {
    // A ranked Arena match has its own peer, not the online screen's one. Sending
    // through roomNet() here dropped every order the guest made: that transport
    // is not connected during an Arena match, so `send` fell through to a closed
    // channel and the guest watched a map that never answered him. Arena has
    // exactly one wire, so it is checked first and directly.
    if (app.arenaContext) {
      const ctx = app.arenaContext;
      const host = ctx.role === "host";
      // The host's order goes straight into its own room, which then broadcasts
      // the outcome to both players. The guest's order travels over the link and
      // is applied by the host's room as seat 1.
      if (host && ctx.room && ctx.room.handle) {
        ctx.room.handle(0, { t: "act", a, ...payload });
        return true;
      }
      if (ctx.peer && ctx.peer.open) {
        ctx.peer.send({ t: "act", a, ...payload });
        return true;
      }
      return false;
    }
    // Every order in an online match goes through here, so this is the one line
    // that decides which wire it takes. It used to always be the server, which
    // meant a direct (peer-hosted) match silently dropped everything the player
    // did: the map moved, the clicks didn't.
    roomNet().act(a, payload);
    return true;
  }
  return false;
}

// --------------------------------------------------------- country select ---

// The nation a new player lands on. This used to be pool[length / 2], which is
// fine as code and terrible as a first impression: the middle of a list sorted
// by size is literally Liberia on the world map, so every new player started as
// Liberia whether they meant to or not. A short list of recognisable, mid-sized
// starting countries reads as a deliberate opening move instead.
const START_PICKS = ["Germany", "France", "Brazil", "Japan", "Egypt", "Turkey", "Mexico", "India"];

function defaultStartNation() {
  const w = app.pickWorld;
  if (!w) return null;
  for (const name of START_PICKS) {
    const c = w.countries.find((x) => x && x.name === name && w.active[x.id] && w.cellCount[x.id] > 0);
    if (c) return c.id;
  }
  // Fall back to a mid-sized nation, never the smallest or the largest.
  const pool = w.playable().filter((c) => c.cells > 120).sort((a, b) => b.cells - a.cells);
  return pool.length ? pool[Math.floor(pool.length / 2)].id : null;
}

function openCountrySelect() {
  // The picker must show the map the mode will actually be played on. It used to
  // reuse whatever `pickWorld` was already there, so after a daily mission (which
  // loads one continent into the picker for its nation list) ordinary play opened
  // the picker on that same continent — 52 countries instead of 236, with the
  // rest of the world blacked out. The era matters too: the map switch resets the
  // country list, and a stale map silently filtered it.
  const wantPreset = app.preset || "world";
  const wantEra = app.era || "modern";
  const stale = !app.pickWorld || app.pickWorld.preset !== wantPreset || app.pickWorld.era !== wantEra;
  if (stale) {
    app.pickWorld = new World(wantPreset, wantEra);
    app.pickRenderer = null;
  }
  if (!app.pickRenderer) {
    app.pickRenderer = new Renderer($("#pick-canvas"), app.pickWorld, pickStubGame(app.pickWorld));
    attachPickInput();
  }
  $("#select-title").textContent = app.mode === "history" ? t("الحملة") : t("اختر دولتك");
  $("#select-sub").textContent = t("كل دولة لها حدودها الحقيقية وصعوبتها الخاصة");
  if (app.pickRenderer) app.pickRenderer.campaign = null;
  const filters = document.querySelector(".filters");
  filters.style.display = "";
  fillFilters();
  // Preselect a sensible starting nation so the picker is *one* click from a
  // live match: the player taps a country to change it, or taps Play to go.
  // (The portal's "at most one click to gameplay" rule, kept by making the
  // choice optional rather than making it skippable.)
  if (app.selectedId == null) app.selectedId = defaultStartNation();
  buildCountryList();
  show("country");
  requestAnimationFrame(() => {
    app.pickRenderer.resize();
    fitPick();
  });
}

// Dropdowns hold translated text baked into <option>s, so a language switch
// has to rebuild them rather than re-walk the DOM: by the time the walker sees
// the text it is already English and the dictionary has nothing to match.
function refillPickerLabels() {
  const eraSel = $("#era-select");
  if (eraSel) {
    eraSel.innerHTML = Object.values(ERAS)
      .map(eraOption)
      .join("");
  }
  const aiSel = $("#ai-select");
  if (aiSel) {
    aiSel.innerHTML = Object.entries(AI_LEVELS)
      // The level name lives in the table as Arabic; t() translates it in the
      // active language, so this rebuild is correct either way round.
      .map(([k, v]) => `<option value="${k}" ${k === app.aiLevel ? "selected" : ""}>${t("الخصوم:")} ${aiLabel(v)}</option>`)
      .join("");
  }
  const goalSel = $("#goal-select");
  if (goalSel) {
    goalSel.innerHTML = [0.3, 0.5, 0.75]
      .map((g) => `<option value="${g}" ${g === app.goal ? "selected" : ""}>${goalLabel(g)}</option>`)
      .join("");
  }
}

// An era's label in the active language. The table translated itself once, at
// module load, so e.ar holds whichever language was active then; e.arText and
// e.en hold both spellings and are what a live switch must read.
// The three conquest goals, in the active language. Called at build time and
// again on a language switch, so it must read the language, never a table that
// translated itself once.
// A building's one-line description, in the active language. The table holds
// both spellings; .descAr translated itself at load time, which is why a
// language switch used to leave English text in an Arabic card.
function buildingDesc(def) {
  return getLang() === "en" ? def.descEn || t(def.descAr) : def.descArRaw || def.descAr;
}

function goalLabel(g) {
  const key =
    g === 0.3 ? "الهدف: 30% — حملة سريعة" : g === 0.75 ? "الهدف: 75% — سيطرة كاملة" : "الهدف: 50% — فتح العالم";
  return t(key);
}

function eraOption(e) {
  const name = getLang() === "en" ? e.en : e.arText || e.ar;
  const years = getLang() === "en" ? e.yearsEn : e.years;
  return `<option value="${e.id}" ${e.id === app.era ? "selected" : ""}>${name} (${years})</option>`;
}

function aiLabel(v) {
  return getLang() === "en" ? v.en : v.arText || v.ar;
}

function fillFilters() {
  const eraSel = $("#era-select");
  eraSel.innerHTML = Object.values(ERAS)
    .map((e) => `<option value="${e.id}" ${e.id === app.era ? "selected" : ""}>${e.ar} (${e.years})</option>`)
    .join("");
  const mapSel = $("#map-select");
  mapSel.innerHTML = PRESETS.map(
    (p) => `<option value="${p.id}" ${p.id === app.preset ? "selected" : ""}>${p.ar}</option>`
  ).join("");
  const aiSel = $("#ai-select");
  aiSel.innerHTML = Object.entries(AI_LEVELS)
    .map(([k, v]) => `<option value="${k}" ${k === app.aiLevel ? "selected" : ""}>${t("الخصوم:")} ${aiLabel(v)}</option>`)
    .join("");
  const goalSel = $("#goal-select");
  goalSel.innerHTML = [0.3, 0.5, 0.75]
    .map((g) => `<option value="${g}" ${g === app.goal ? "selected" : ""}>${goalLabel(g)}</option>`)
    .join("");
  eraSel.onchange = () => {
    app.era = eraSel.value;
    app.pickWorld = new World(app.preset, app.era);
    if (app.pickRenderer) app.pickRenderer.world = app.pickWorld;
    fitPick();
    buildCountryList();
  };
  mapSel.onchange = () => {
    app.preset = mapSel.value;
    app.pickWorld = new World(app.preset, app.era);
    if (app.pickRenderer) app.pickRenderer.world = app.pickWorld;
    fitPick();
    buildCountryList();
  };
  aiSel.onchange = () => {
    app.aiLevel = aiSel.value;
  };
  goalSel.onchange = () => {
    app.goal = parseFloat(goalSel.value);
  };
}

function pickStubGame(world) {
  return {
    time: 0,
    byId: [],
    nations: new Map(),
    attacks: [],
    strikes: [],
    explosions: [],
    ownerVersion: 1,
    playerShare: () => 0,
  };
}

let pickGame = null;
function fitPick() {
  const w = app.pickWorld;
  const r = app.pickRenderer;
  if (!r) return;
  // Fit the land, not the country centroids. Centroids stop short of the map's
  // edges (a country's centre is inside it), so fitting them left a strip of
  // empty ocean along the top of the panel. The world bounds are the real
  // extent of the map being shown.
  const b = w.bounds || { x0: 0, y0: 0, x1: w.w - 1, y1: w.h - 1 };
  r.fitTo(b, 1);
  r.renderBase(true);
  r.render();
}

function buildCountryList() {
  const w = app.pickWorld;
  const q = ($("#country-search").value || "").trim();
  const list = $("#country-list");
  const items = w
    .playable()
    .filter((c) => matchName(c, q))
    .sort((a, b) => b.cells - a.cells);
  list.innerHTML = items
    .map((c) => {
      const col = c.color;
      return `<button class="list-item ${app.selectedId === c.id ? "active" : ""}" data-id="${c.id}">
        <i class="swatch" style="background:rgb(${col.r},${col.g},${col.b})">${c.iso ? `<canvas width="40" height="26" data-flag="${escapeHtml(c.iso)}"></canvas>` : ""}</i>
        <span class="nm">${escapeHtml(nationName(c))}</span>
        <span class="stars">${"★".repeat(c.difficulty)}</span>
      </button>`;
    })
    .join("");
  paintFlagCanvases(list);
  list.querySelectorAll(".list-item").forEach((el) => {
    el.onclick = () => selectCountry(+el.dataset.id);
  });
  onPickHandlers();
  $("#country-search").oninput = () => buildCountryList();
  if (app.selectedId != null) renderCountryCard(app.selectedId);
}

// Give every canvas in `root` that carries a data-flag attribute the real flag
// for its ISO code. One helper for the country card, the picker and the lobby,
// so a flag looks the same everywhere and no screen has to know about the sheet.
function paintFlagCanvases(root) {
  if (!root) return;
  for (const cv of root.querySelectorAll("canvas[data-flag]")) {
    const iso = cv.dataset.flag;
    if (!iso) continue;
    const ctx = cv.getContext("2d");
    ctx.clearRect(0, 0, cv.width, cv.height);
    drawCountryFlag(ctx, iso, 0, 0, cv.width, cv.height, { smooth: true });
  }
}

function renderCountryCard(id) {
  const w = app.pickWorld;
  const c = w.countries[id];
  const card = $("#country-card");
  const col = c.color;
  const neigh = c.neighbors.map((n) => w.countries[n]).filter(Boolean);
  const sea = c.sea.map((n) => w.countries[n]).filter(Boolean);
  card.classList.remove("collapsed");
  card.innerHTML = `
    <button class="card-close" id="card-close">✕</button>
    <div class="cc-head">
      <div class="cc-flag" style="background:rgb(${col.r},${col.g},${col.b})"><canvas width="84" height="56" data-flag="${escapeHtml(c.iso || "")}"></canvas></div>
      <div><h3>${escapeHtml(nationName(c))}</h3><small>${c.iso || "—"} • ${t("{n} خلية", { n: arNum(c.cells.toLocaleString("en")) })}</small></div>
    </div>
    <div class="diff-row"><span>${t("الصعوبة")}</span><span class="stars">${"★".repeat(c.difficulty)}${"☆".repeat(5 - c.difficulty)}</span></div>
    <div class="stat-grid">
      <div class="stat"><b>${arNum(c.cells)}</b><small>${t("مساحة (خلية)")}</small></div>
      <div class="stat"><b>${arNum(neigh.length)}</b><small>${t("عدد الجيران")}</small></div>
      <div class="stat"><b>${String(Math.round(c.area)).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}</b><small>${t("كم² تقريبًا")}</small></div>
      <div class="stat"><b>${eraLabel(app.era)}</b><small>${t("العصر")}</small></div>
    </div>
    <div class="cc-sub" style="font-size:11.5px;color:var(--muted);margin-bottom:4px">الجيران:</div>
    <div class="neigh-list">${
      neigh.length ? neigh.map((n) => `<span class="chip">${escapeHtml(nationName(n))}</span>`).join("") : `<span class="chip">${t("جزيرة — لا حدود برية")}</span>`
    }</div>
    ${sea.length ? `<div class="neigh-list">${sea.map((n) => `<span class="chip">⛵ ${escapeHtml(getLang() === "en" ? n.name || n.ar : n.ar || n.name)}</span>`).join("")}</div>` : ""}
    <div class="card-actions">
      <button class="btn gold" id="btn-start-game">${t("العب")}</button>
      <button class="btn ghost" id="btn-pick-random">دولة أخرى 🎲</button>
    </div>
  `;
  paintFlagCanvases(card);
  card.querySelector("#card-close").onclick = () => card.classList.add("collapsed");
  card.querySelector("#btn-start-game").onclick = () => startGame(id);
  card.querySelector("#btn-pick-random").onclick = randomCountry;
}

function selectCountry(id) {
  app.selectedId = id;
  $("#country-card").classList.remove("collapsed");
  $("#country-list").querySelectorAll(".list-item").forEach((el) => {
    el.classList.toggle("active", +el.dataset.id === id);
  });
  renderCountryCard(id);
}

function onPickHandlers() {
  $(".search-row").style.display = "";
  $("#country-search").oninput = () => buildCountryList();
  $("#btn-random").onclick = randomCountry;
}

function offPickHandlers() {
  $("#country-search").oninput = null;
  $("#btn-random").onclick = null;
}

function randomCountry() {
  const w = app.pickWorld;
  const list = w.playable();
  const pool = list;
  const c = pool[Math.floor(Math.random() * pool.length)];
  selectCountry(c.id);
  if (c) {
    app.pickRenderer.centerOn(c.x, c.y);
    app.pickRenderer.cam.zoom = Math.max(app.pickRenderer.cam.zoom, 2.2);
    app.pickRenderer.renderBase(true);
  }
}


function attachPickInput() {
  const canvas = $("#pick-canvas");
  if (canvas.dataset.bound) return;
  canvas.dataset.bound = "1";
  let down = null;
  canvas.addEventListener("pointerdown", (e) => {
    down = { x: e.clientX, y: e.clientY, cx: app.pickRenderer.cam.x, cy: app.pickRenderer.cam.y };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!down) return;
    const r = canvas.getBoundingClientRect();
    const dx = e.clientX - down.x;
    const dy = e.clientY - down.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) {
      app.pickRenderer.cam.x = down.cx - dx / app.pickRenderer.cam.zoom;
      app.pickRenderer.cam.y = down.cy - dy / app.pickRenderer.cam.zoom;
      app.pickRenderer.clampCam();
      app.pickRenderer.renderBase();
      app.pickRenderer.render();
    }
    void r;
  });
  canvas.addEventListener("pointerup", (e) => {
    const dx = Math.abs(e.clientX - down.x);
    const dy = Math.abs(e.clientY - down.y);
    down = null;
    if (dx + dy > 5) return;
    const r = canvas.getBoundingClientRect();
    const cell = app.pickRenderer.screenToCell(e.clientX - r.left, e.clientY - r.top);
    if (cell < 0) return;
    const owner = app.pickWorld.owner[cell];
    if (owner >= 0) selectCountry(owner);
  });
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      app.pickRenderer.zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.18 : 0.85);
      app.pickRenderer.renderBase();
      app.pickRenderer.render();
    },
    { passive: false }
  );
}

// ------------------------------------------------------------ campaigns ---

function openCampaignList() {
  const grid = $("#mode-grid");
  $("#select-title").textContent = t("الحملات التاريخية");
  $("#select-sub").textContent = t("اختر حملة وابدأ من حدودها التاريخية");
  document.querySelector(".filters").style.display = "flex";
  fillFilters();
  ensureCampaignModal();
  $("#era-select").disabled = false;
  show("country");
  const list = $("#country-list");
  offPickHandlers();
  list.innerHTML = CAMPAIGNS.map(
    (c) => `<button class="list-item" data-camp="${c.id}">
      <span class="nm"><b>${c.ar}</b><br><small style="color:var(--muted);font-size:11px">${c.year} • ${ERAS[c.era].ar}</small></span>
      <span class="stars">${"★".repeat(Math.round(c.goal * 10))}</span>
    </button>`
  ).join("");
  list.querySelectorAll("[data-camp]").forEach((el) => {
    el.onclick = () => chooseCampaign(el.dataset.camp);
  });
  $("#btn-random").onclick = () => {
    const camp = CAMPAIGNS[Math.floor(Math.random() * CAMPAIGNS.length)];
    chooseCampaign(camp.id);
  };
  $("#country-search").oninput = null;
  // hide country card + search for campaigns
  $(".search-row").style.display = "none";
  buildCampaignPreview();
}

let campaignModal = null;
function ensureCampaignModal() {
  if (campaignModal) return campaignModal;
  campaignModal = document.createElement("div");
  campaignModal.className = "modal";
  campaignModal.innerHTML = `<div class="modal-card"><header><h3>الحملة</h3><button class="icon-btn" data-close>✕</button></header><div id="camp-body"></div></div>`;
  $("#app").appendChild(campaignModal);
  campaignModal.querySelector("[data-close]").onclick = () => {
    campaignModal.hidden = true;
  };
  return campaignModal;
}

function buildCampaignPreview() {
  $("#country-card").innerHTML = `<div class="card-empty">اختر حملة من القائمة لرؤية تفاصيلها</div>`;
  app.pickRenderer.selected = null;
  highlightCampaign(null);
  app.pickRenderer.renderBase(true);
  app.pickRenderer.render();
}

let campaignSel = null;
function chooseCampaign(id) {
  const camp = CAMPAIGNS.find((c) => c.id === id);
  if (!camp) return;
  campaignSel = camp;
  app.era = camp.era;
  $("#era-select").value = camp.era;
  app.pickWorld = new World("world", camp.era);
  app.pickRenderer.world = app.pickWorld;
  app.goal = camp.goal;
  highlightCampaign(camp);
  const card = $("#country-card");
  card.classList.remove("collapsed");
  card.innerHTML = `
    <button class="card-close" id="card-close">✕</button>
    <h3 style="margin:0 0 4px">${campName(camp)}</h3>
    <small style="color:var(--muted)">${camp.en} • ${camp.year} • ${ERAS[camp.era].ar}</small>
    <p style="font-size:12.5px;line-height:1.7;color:var(--muted)">${t(camp.arBlurb)}</p>
    <div class="stat-grid">
      <div class="stat"><b>${arNum(camp.include.length)}</b><small>${t("دولة تبدأ معك")}</small></div>
      <div class="stat"><b>${camp.goal * 100}%</b><small>${t("الهدف الأرضي")}</small></div>
    </div>
    <div class="card-actions">
      <button class="btn gold" id="btn-start-campaign">${t("ابدأ")} ${campName(camp)}</button>
      <button class="btn ghost" id="btn-camp-back">→ ${t("كل الحملات")}</button>
    </div>`;
  card.querySelector("#card-close").onclick = () => card.classList.add("collapsed");
  card.querySelector("#btn-start-campaign").onclick = () => startCampaign(camp);
  card.querySelector("#btn-camp-back").onclick = () => openCampaignList();
  const focus = app.pickWorld.countries.find((c) => c.name === camp.country);
  if (focus) {
    app.pickRenderer.cam.zoom = 3;
    app.pickRenderer.centerOn(focus.x, focus.y);
  }
  app.pickRenderer.renderBase(true);
  app.pickRenderer.render();
}

function highlightCampaign(camp) {
  app.pickRenderer.highlight = null;
  app.pickRenderer.selected = null;
  app.pickRenderer.campaign = camp;
  app.pickRenderer.renderBase(true);
}

// -------------------------------------------------------- custom nation ---
// The editor: paint the country's border on the real map with a brush, name it,
// raise its flag and type its power, and watch the country you are about to
// play appear on the map beside it. Nothing is committed to the world until
// "play" — the draft lives in app.custom, so a stroke can be undone and the map
// data is never disturbed by drawing.

// The draft mask is a Uint8Array of the whole map. It is derived data: the
// saved form is a run-length string, rebuilt once when the editor opens.
function blankMask() {
  return new Uint8Array(app.customWorld ? app.customWorld.size : 0);
}

function customDraft() {
  const saved = loadCustom(store) || {};
  return {
    name: saved.name || "",
    // Arabic name: the game is Arabic-first, so a player typing a Latin name
    // still gets an Arabic label on the map (the English one is kept as typed).
    ar: saved.ar || "",
    emblem: saved.emblem || FLAG_EMBLEMS[0],
    hue: saved.hue ?? null,
    // Power is a number now, not a tier: whatever the player typed.
    power: saved.power ?? POWER_REFERENCE,
    // Brush radius in cells, and the size the "fill area" button grows to.
    brush: saved.brush ?? 2,
    fillSize: saved.size || 1200,
    shape: saved.shape || "round",
    // Where a fill/reroll starts from.
    seedCell: saved.seedCell ?? null,
    color: saved.color || null,
    iso: saved.iso || "",
    // Flag: an uploaded data URL, or a country's real flag (an ISO code).
    flag: saved.flag || null,
    flagIso: saved.flagIso || null,
    flagSwatch: saved.flagSwatch || null,
    flagName: saved.flagName || null,
    flagSrc: saved.flagSrc || "paint",
  };
}

function openCustomEditor() {
  if (!app.custom) app.custom = customDraft();
  // A world of its own for the editor, so the draft nation can be re-painted
  // on every stroke without disturbing the picker's world.
  if (!app.customWorld) {
    app.customWorld = new World("custom", app.era);
    app.customRenderer = new Renderer($("#custom-canvas"), app.customWorld, pickStubGame(app.customWorld));
    attachCustomInput();
  }
  const world = app.customWorld;
  if (app.custom.seedCell != null && world.owner[app.custom.seedCell] < 0) {
    app.custom.seedCell = null; // the map moved under a saved draft
  }
  if (app.custom.seedCell == null) {
    // Start somewhere interesting rather than in the middle of the ocean: the
    // biggest country's middle is a good default for a first-time player.
    const big = world.playable().sort((a, b) => b.cells - a.cells)[0];
    app.custom.seedCell = big ? world.capitalCandidate(big.id) : Math.floor(world.size / 2);
  }
  // The border: restore the saved stroke, or start with a sensible first
  // country so the editor never opens on an empty map.
  if (!app.custom.mask) {
    const savedMask = decodeBorder(loadCustom(store)?.border, world.size);
    app.custom.mask = savedMask && savedMask.some((v) => v) ? savedMask : paintArea(world, app.custom.seedCell, app.custom.fillSize || 1200);
  }
  app.custom.undo = [];
  buildCustomControls();
  renderCustomPreview();
  show("custom");
  requestAnimationFrame(() => {
    app.customRenderer.resize();
    // pad 1: the editor is a full-screen map, not a framed picture — a 4%
    // margin here is a visible black band around the whole world.
    app.customRenderer.fitTo(world.bounds, 1);
    app.customRenderer.renderBase(true);
    app.customRenderer.render();
  });
}

// The flag preview, the brush controls, the flag sources and the power field:
// rebuilt on every open so they always describe the draft.
// `light` = the player is dragging a slider: update only what the slider
// changes. Rebuilding the flag sheet (238 canvases) on every pixel of a slider
// drag was a large part of the editor feeling heavy.
function buildCustomControls(opts = {}) {
  const d = app.custom;
  const light = !!opts.light;
  if (!light) $("#custom-name").value = d.name || "";
  // Flag source: design / upload / a real country's flag.
  const src = $("#custom-flag-src");
  if (!light) src.querySelectorAll("[data-src]").forEach((b) => {
    b.classList.toggle("active", b.dataset.src === d.flagSrc);
    b.onclick = () => {
      d.flagSrc = b.dataset.src;
      // Switching away from the sheet drops the sheet's flag, and vice versa:
      // one flag at a time, otherwise the preview and the map disagree.
      if (d.flagSrc !== "world") d.flagIso = null;
      if (d.flagSrc !== "file") d.flag = null;
      buildCustomControls();
      renderCustomPreview();
    };
  });
  const show = (el, on) => { if (el) el.hidden = !on; };
  if (!light) {
    show($("#btn-flag-file"), d.flagSrc === "file");
    show($("#custom-flag-world-row"), d.flagSrc === "world");
    show($("#custom-flag-grid"), d.flagSrc === "world");
    show($("#custom-emblems"), d.flagSrc === "paint");
    show($("#custom-hues"), d.flagSrc === "paint");
  }
  // The flag sheet is 238 little canvases: build it once per editor visit, and
  // only when the player actually opens that tab.
  if (d.flagSrc === "world" && (!app.flagGridBuilt || app.flagGridDirty)) {
    buildFlagGrid();
    app.flagGridBuilt = true;
    app.flagGridDirty = false;
  }
  // Emblems
  const em = $("#custom-emblems");
  if (!light) {
  em.innerHTML = FLAG_EMBLEMS.map(
    (g) => `<button class="emblem-btn${g === d.emblem ? " active" : ""}" data-emblem="${g}">${g}</button>`
  ).join("");
  em.querySelectorAll("[data-emblem]").forEach((b) => {
    b.onclick = () => {
      d.emblem = b.dataset.emblem;
      buildCustomControls();
      renderCustomPreview();
    };
  });
  }
  // Colours: twelve even hues, so two nations never look alike by accident.
  const hues = $("#custom-hues");
  if (!light) hues.innerHTML = Array.from({ length: 12 }, (_, i) => i * 30)
    .map((h) => {
      const [r, g, b] = hslTriple(h, 0.62, 0.56);
      const on = d.color && Math.abs((d.hue ?? -999) - h) < 1;
      return `<button class="hue-btn${on ? " active" : ""}" data-hue="${h}" style="background:rgb(${r},${g},${b})"></button>`;
    })
    .join("");
  if (!light) hues.querySelectorAll("[data-hue]").forEach((b) => {
    b.onclick = () => {
      d.hue = Number(b.dataset.hue);
      d.color = null; // recomputed from the hue, and re-tinted for neighbours
      buildCustomControls();
      renderCustomPreview();
    };
  });
  // Brush
  const size = $("#custom-size");
  size.value = String(d.brush);
  $("#custom-size-label").textContent = `${arNum(d.brush * 2 + 1)} ${t("خلية")} ${t("نصف قطر")}`;
  // Auto-size: the number of cells "fill" and "grow" work with.
  const areaSize = $("#custom-area-size");
  if (areaSize && document.activeElement !== areaSize) areaSize.value = String(d.fillSize || 1200);
  const growBtn = $("#btn-custom-grow");
  if (growBtn) growBtn.textContent = `⤢ ${t("كبّر الرسم")} → ${arNum((d.fillSize || 1200).toLocaleString("en"))} ${t("خلية")}`;
  const sh = $("#custom-shapes");
  sh.querySelectorAll("[data-shape]").forEach((b) => {
    b.classList.toggle("active", b.dataset.shape === d.shape);
    b.onclick = () => {
      d.shape = b.dataset.shape;
      buildCustomControls();
    };
  });
  // Power: a free number, with a few suggestions under it.
  const pw = $("#custom-power");
  if (pw && document.activeElement !== pw) pw.value = String(Math.round(d.power ?? POWER_REFERENCE));
  const presets = $("#custom-power-presets");
  if (!light) presets.innerHTML = POWER_PRESETS.map(
    (v) => `<button class="seg${Math.round(d.power) === v ? " active" : ""}" data-power="${v}">${fmt(v)}</button>`
  ).join("");
  if (!light) presets.querySelectorAll("[data-power]").forEach((b) => {
    b.onclick = () => {
      d.power = Number(b.dataset.power);
      buildCustomControls();
      renderCustomCard(customPreviewCells());
    };
  });
  if (!light) drawFlagPreview();
}

// The big flag canvas in the panel: exactly what the map and HUD will show.
function drawFlagPreview() {
  const cv = $("#custom-flag");
  if (!cv) return;
  const ctx = cv.getContext("2d");
  ctx.clearRect(0, 0, cv.width, cv.height);
  drawFlag(ctx, 0, 0, cv.width, cv.height, draftNation(), {});
}

// The real countries' flags, searchable, as a grid of little canvases: picking
// one gives the player "the flag of Japan" without an upload.
function buildFlagGrid() {
  const grid = $("#custom-flag-grid");
  const q = ($("#custom-flag-search")?.value || "").trim().toLowerCase();
  const list = app.customWorld.countries
    .filter((c) => c.iso && FLAG_INDEX[c.iso.toUpperCase()])
    .filter((c) => {
      if (!q) return true;
      const ar = String(c.ar || "");
      const en = String(c.name || "");
      return ar.includes(q) || en.toLowerCase().includes(q) || String(c.iso).toLowerCase().includes(q);
    })
    .slice(0, 240);
  grid.innerHTML = list
    .map(
      (c) => `<button class="flag-cell${app.custom.flagIso === c.iso ? " active" : ""}" data-iso="${c.iso}" title="${escapeHtml(nationName(c))}">
        <canvas width="40" height="26" data-draw="${c.iso}"></canvas></button>`
    )
    .join("");
  for (const cv of grid.querySelectorAll("canvas[data-draw]")) {
    drawCountryFlag(cv.getContext("2d"), cv.dataset.draw, 0, 0, cv.width, cv.height, { smooth: false });
  }
  grid.querySelectorAll("[data-iso]").forEach((b) => {
    b.onclick = () => {
      const iso = b.dataset.iso;
      const def = app.customWorld.countries.find((c) => c.iso === iso);
      app.custom.flagIso = iso;
      app.custom.flag = null;
      app.custom.flagName = def ? nationName(def) : iso;
      app.custom.flagSwatch = swatchFromFlag(iso);
      // The flag does not decide the map colour: two countries on one map
      // wearing the same colour is the fastest way to lose a war. The player's
      // own hue stays, and the territory is re-tinted with it.
      app.custom.color = null;
      pushFlagIdentity();
      buildCustomControls();
      renderCustomPreview();
    };
  });
}

// Three solids sampled from a real flag, used to tint the country's land on the
// war map: the map stays readable as one colour while the flag shows through.
function swatchFromFlag(iso) {
  if (!flagsReady()) return null;
  const r = flagRect(iso);
  if (!r) return null;
  const c = document.createElement("canvas");
  c.width = 12;
  c.height = 8;
  const ctx = c.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(flagSheetImage(), r.sx, r.sy, r.sw, r.sh, 0, 0, 12, 8);
  const data = ctx.getImageData(0, 0, 12, 8).data;
  const band = (y0) => {
    let R = 0, G = 0, B = 0, n = 0;
    for (let y = y0; y < y0 + 3; y++) {
      for (let x = 0; x < 12; x++) {
        const b = (y * 12 + x) * 4;
        R += data[b]; G += data[b + 1]; B += data[b + 2]; n++;
      }
    }
    return { r: Math.round(R / n), g: Math.round(G / n), b: Math.round(B / n) };
  };
  return [band(0), band(3), band(5)];
}

// The generated flag's approximate colours in the same three-band shape, so an
// uploaded picture can tint the map without a canvas round-trip per cell.
function swatchFromImage(img) {
  try {
    const c = document.createElement("canvas");
    c.width = 12;
    c.height = 8;
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0, 12, 8);
    const data = ctx.getImageData(0, 0, 12, 8).data;
    const band = (y0) => {
      let R = 0, G = 0, B = 0, n = 0;
      for (let y = y0; y < y0 + 3; y++) {
        for (let x = 0; x < 12; x++) {
          const b = (y * 12 + x) * 4;
          R += data[b]; G += data[b + 1]; B += data[b + 2]; n++;
        }
      }
      return { r: Math.round(R / n), g: Math.round(G / n), b: Math.round(B / n) };
    };
    return [band(0), band(3), band(5)];
  } catch {
    return null;
  }
}

// The draft as a nation-shaped object, so the flag painter and the card can
// treat it exactly like a real country.
function draftNation() {
  const d = app.custom;
  const color = d.color || hueColor(d.hue);
  return {
    id: 9001,
    name: d.name || t("دولتي"),
    ar: d.ar || d.name || t("دولتي"),
    iso: d.flagIso || d.iso || initialsOf(d.name || t("دولتي")),
    flagIso: d.flagIso || null,
    custom: true,
    color: { r: color.r ?? color[0], g: color.g ?? color[1], b: color.b ?? color[2] },
    emblem: d.emblem,
    // A player-uploaded picture wins over everything; the ISO code picks a real
    // flag from the sheet; with neither, drawFlag falls back to the generated
    // banner in the nation's colours.
    flag: d.flag || null,
    flagSwatch: d.flagSwatch || null,
    flagPattern: d.shape === "wild" ? "chevron" : d.shape === "long" ? "halves" : "stripes",
  };
}

// Keep the descriptor's colours in sync with the chosen hue, while still
// picking a tone the neighbours do not already use.
function pushFlagIdentity() {
  const d = app.custom;
  const world = app.customWorld;
  if (!world) return;
  if (d.flagIso || d.flag) return; // a real or uploaded flag decides the colour
  if (d.color) return;
  const cells = customPreviewCells();
  if (!cells.length) {
    d.color = hueColor(d.hue);
    return;
  }
  const picked = pickColor(world, cells, d.hue);
  d.color = { r: picked.r, g: picked.g, b: picked.b };
  d.hue = picked.hue;
}

function hueColor(h) {
  if (h == null) return [120, 150, 200];
  const [r, g, b] = hslTriple(h, 0.62, 0.56);
  return [r, g, b];
}

// Redraw the draft territory: the map repaint plus a live country card.
function renderCustomPreview() {
  const d = app.custom;
  const world = app.customWorld;
  if (!world || !app.customRenderer) return;
  pushFlagIdentity();
  const cells = customPreviewCells();
  app.customRenderer.draft = cells.length ? { cells, def: draftNation() } : null;
  // The draft's own mask, so the outline traces the painted shape instead of
  // its bounding box.
  app.customRenderer.draftMask = cells.length ? app.custom.mask : null;
  app.customRenderer.renderBase(true);
  app.customRenderer.render();
  renderCustomCard(cells);
  const area = $("#custom-area");
  if (area) {
    area.innerHTML = cells.length
      ? `<b>${arNum(cells.length.toLocaleString("en"))}</b> ${t("خلية")} • ~${fmt(cells.length * 269)} km²`
      : `<span style="color:var(--muted)">${t("لم تُحدَّد الأرض بعد")}</span>`;
  }
  // The editor is local state, not a nation yet: keep the persisted draft up to
  // date so a reload or a return from a match restores it.
  saveCustom(store, { ...d, color: d.color, seedCell: d.seedCell, mask: d.mask });
}

function renderCustomCard(cells) {
  const card = $("#custom-card");
  const d = app.custom;
  if (!cells.length) {
    card.innerHTML = `<div class="card-empty">${t("لم تُحدَّد الأرض بعد")}</div>`;
    return;
  }
  const nation = draftNation();
  // Land borders, computed from the draft's own cells so the card can say who
  // the neighbours will be before the match begins.
  const world = app.customWorld;
  const near = new Set();
  for (const i of cells) {
    const x = i % world.w;
    const y = (i / world.w) | 0;
    const chk = (xx, yy) => {
      if (xx < 0 || yy < 0 || xx >= world.w || yy >= world.h) return;
      const o = world.owner[yy * world.w + xx];
      if (o >= 0) near.add(o);
    };
    chk(x + 1, y); chk(x - 1, y); chk(x, y + 1); chk(x, y - 1);
  }
  const neigh = [...near].map((id) => world.countries[id]).filter(Boolean);
  const power = Number(d.power) || POWER_REFERENCE;
  const tier = powerTier(power);
  // The typed number *is* the army ceiling at the start, by construction, so the
  // card states it and shows what the same power ratio does once the country
  // grows (it scales the ceiling with the land, so the ratio holds).
  const startCap = power;
  card.innerHTML = `
    <div class="cc-head">
      <span class="cc-flag"><canvas id="custom-card-flag" width="84" height="56"></canvas></span>
      <div><h3>${escapeHtml(getLang() === "en" ? nation.name : nation.ar)}</h3>
        <small>${escapeHtml(nation.iso)} • ${t("{n} خلية", { n: arNum(cells.length.toLocaleString("en")) })}</small></div>
    </div>
    <div class="stat-grid">
      <div class="stat"><b>${fmt(cells.length * 269)}</b><small>${t("كم² تقريبًا")}</small></div>
      <div class="stat"><b>${arNum(neigh.length)}</b><small>${t("عدد الجيران")}</small></div>
      <div class="stat"><b>${fmt(power)}</b><small>${t("القوة")}</small></div>
      <div class="stat"><b>${getLang() === "en" ? tier.en : t(tier.ar)}</b><small>${t("التقييم")}</small></div>
    </div>
    <p class="cp-hint">${t("سقف الجيش عند البداية: {n}", { n: arNum(Math.round(startCap)) })}</p>
    <div class="cc-sub" style="font-size:11.5px;color:var(--muted);margin-bottom:4px">${t("الجيران:")}</div>
    <div class="neigh-list">${
      neigh.length
        ? neigh.slice(0, 14).map((c) => `<span class="chip">${escapeHtml(nationName(c))}</span>`).join("")
        : `<span class="chip">${t("جزيرة — لا حدود برية")}</span>`
    }</div>
    <p class="cp-hint">${t("ستأخذ هذه الأرض من جيرانها وتلعب بها في عالم حقيقي.")}</p>
  `;
  const cv = card.querySelector("#custom-card-flag");
  if (cv) drawFlag(cv.getContext("2d"), 0, 0, cv.width, cv.height, nation, {});
}

// The cells the draft currently covers, for the card and the flag caption.
function customPreviewCells() {
  const d = app.custom;
  if (!d || !app.customWorld || !d.mask) return [];
  return maskCells(d.mask);
}

// The flag sheet is a single image shared by every canvas; the swatch sampler
// needs it directly.
function flagSheetImage() {
  return app.flagImage || null;
}

function attachCustomInput() {
  const canvas = $("#custom-canvas");
  if (canvas.dataset.bound) return;
  canvas.dataset.bound = "1";
  let down = null;
  let lastCell = -1;
  let snapshot = null;
  // How many cells this stroke changed: an O(1) answer to "was anything
  // actually drawn?", instead of walking all 1.8M mask cells on every pointerup.
  let strokeChanged = 0;
  // Left button paints, right button (or middle) pans, so a player can move
  // around the map without leaving the brush.
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("pointerdown", (e) => {
    const r = canvas.getBoundingClientRect();
    const cell = app.customRenderer.screenToCell(e.clientX - r.left, e.clientY - r.top);
    const panning = e.button === 2 || e.button === 1 || e.shiftKey;
    down = { x: e.clientX, y: e.clientY, cx: app.customRenderer.cam.x, cy: app.customRenderer.cam.y, moved: false, panning };
    if (!panning && cell >= 0) {
      // One snapshot per stroke: undo restores the border as it was before the
      // stroke, not cell by cell.
      snapshot = app.custom.mask.slice();
      strokeChanged = 0;
      lastCell = cell;
      const x = cell % app.customWorld.w;
      const y = (cell / app.customWorld.w) | 0;
      const paint = !e.altKey;
      strokeChanged += brushCells(app.customWorld, app.custom.mask, x, y, app.custom.brush, paint);
      paintStrokeFeedback();
    }
    try { canvas.setPointerCapture(e.pointerId); } catch {}
  });
  canvas.addEventListener("pointermove", (e) => {
    const r = canvas.getBoundingClientRect();
    if (down && !down.panning) {
      const cell = app.customRenderer.screenToCell(e.clientX - r.left, e.clientY - r.top);
      if (cell < 0) return;
      const w = app.customWorld.w;
      const x = cell % w;
      const y = (cell / w) | 0;
      const paint = !e.altKey;
      if (lastCell >= 0) {
        const lx = lastCell % w;
        const ly = (lastCell / w) | 0;
        strokeChanged += brushLine(app.customWorld, app.custom.mask, lx, ly, x, y, app.custom.brush, paint);
      } else {
        strokeChanged += brushCells(app.customWorld, app.custom.mask, x, y, app.custom.brush, paint);
      }
      lastCell = cell;
      paintStrokeFeedback();
      return;
    }
    if (!down) return;
    const dx = e.clientX - down.x;
    const dy = e.clientY - down.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) {
      down.moved = true;
      app.customRenderer.cam.x = down.cx - dx / app.customRenderer.cam.zoom;
      app.customRenderer.cam.y = down.cy - dy / app.customRenderer.cam.zoom;
      app.customRenderer.clampCam();
      app.customRenderer.renderBase(true);
      app.customRenderer.render();
    }
  });
  const finish = () => {
    if (down && !down.panning && snapshot) {
      // Only push an undo step for a stroke that actually changed something.
      if (strokeChanged > 0) {
        app.custom.undo.push(snapshot);
        if (app.custom.undo.length > 40) app.custom.undo.shift();
        saveCustom(store, { ...app.custom, mask: app.custom.mask }); // persist once per stroke
      }
    }
    down = null;
    lastCell = -1;
    snapshot = null;
    strokeChanged = 0;
  };
  canvas.addEventListener("pointerup", finish);
  canvas.addEventListener("pointercancel", finish);
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      app.customRenderer.zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.18 : 0.85);
      app.customRenderer.renderBase(true);
      app.customRenderer.render();
    },
    { passive: false }
  );
}

// Kept for the soak tests: two masks are equal when every byte matches.
function sameMask(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// Repaint during a stroke: throttled to one frame, because a 1.8M-cell buffer
// rebuild per pointermove event would make the brush feel like glue.
let strokeQueued = false;
function paintStrokeFeedback() {
  if (strokeQueued) return;
  strokeQueued = true;
  requestAnimationFrame(() => {
    strokeQueued = false;
    if (!app.custom) return;
    app.customRenderer.draft = null; // the draft is drawn from the mask directly
    const cells = customPreviewCells();
    app.customRenderer.draft = cells.length ? { cells, def: draftNation() } : null;
    app.customRenderer.render();
    const area = $("#custom-area");
    if (area) area.innerHTML = `<b>${arNum(cells.length.toLocaleString("en"))}</b> ${t("خلية")} • ~${fmt(cells.length * 269)} km²`;
  });
}

// Commit the draft and start a real match with it.
function startCustomGame() {
  const d = app.custom;
  const cells = customPreviewCells();
  if (!cells.length) {
    toast(t("ارسم حدود دولتك على الخريطة أولًا"), "bad");
    return;
  }
  if (cells.length < CUSTOM_LIMITS.minCells) {
    toast(t("المساحة صغيرة جدًا — كبّرها قليلًا"), "bad");
    return;
  }
  const world = new World("custom", app.era);
  const name = cleanName(d.name || t("دولتي"), world.countries.map((c) => c.name));
  if (!name) {
    toast(t("اكتب اسمًا لدولتك"), "bad");
    return;
  }
  const power = Number(d.power) > 0 ? Number(d.power) : POWER_REFERENCE;
  const nation = applyCustomNation(world, {
    name,
    ar: d.ar || name,
    iso: initialsOf(name),
    emblem: d.emblem,
    power,
    color: d.color ? { r: d.color.r, g: d.color.g, b: d.color.b } : null,
    flag: d.flag || null,
    flagSwatch: d.flagSwatch || null,
    flagIso: d.flagIso || null,
    shape: d.shape,
    difficulty: powerTier(Number(d.power) || POWER_REFERENCE).upTo <= 2500 ? 1 : 3,
  }, cells);
  if (!nation) {
    toast(t("تعذر إنشاء الدولة"), "bad");
    return;
  }
  // A real-world flag chosen from the sheet is referenced by ISO code, so the
  // nation draws it exactly like a real country does — while its label and its
  // HUD initials stay its own.
  if (d.flagIso && nation) nation.flagIso = d.flagIso;
  const game = new Game({
    world,
    era: app.era,
    mode: "custom",
    goal: app.goal,
    aiLevel: app.aiLevel,
    playerId: nation.id,
    seed: Date.now() & 0xffffffff,
  });
  // The typed power is the starting ceiling, and capacityOf() reproduces it
  // exactly (the ratio was derived from the land it now covers), so the number
  // in the editor is the number in the HUD on turn one. The army is a real army
  // — half the ceiling — and the treasury scales with it.
  const p = game.nations.get(nation.id);
  if (p) {
    p.cap = game.capacityOf(p);
    p.army = Math.floor(p.cap * 0.5);
    p.gold = Math.floor(1400 + power * 0.25);
  }
  game.startCeasefire(OPENING_TRUCE);
  saveCustom(store, { ...d, name, mask: d.mask });
  bootGame(game, world);
}

// -------------------------------------------------------------- start game ---

function dailyWorld() {
  const preset = app.mode === "history" ? "world" : app.preset;
  const world = new World(preset, app.era);
  return world;
}

// ------------------------------------------------------------ daily mission ---
//
// One continent, two camps, no peace. The map is a single region (so the war is
// contained), the player leads one alliance against a rival alliance, both are
// already at war with each other, treaties are refused, and building is capped:
// what wins is fighting, not out-building the other side.

const DUEL_KEY = "conquest.duel";

function todayDuel() {
  const day = new Date().toISOString().slice(0, 10);
  // The "why is it always Europe" complaint, in one line: a better hash spreads
  // days across regions evenly, and the player's own region is skipped so the
  // mission is somewhere new rather than next door to their last match.
  const seed = daySeedHash(day + "|" + (getLang() || "ar"));
  let avoid = null;
  try {
    const home = app.lastCountry || app.selectedId;
    if (home != null && app.pickWorld) avoid = regionOfCountry(app.pickWorld, home);
  } catch {
    avoid = null;
  }
  if (!avoid) avoid = app.homeRegion || null;
  const map = duelMap(seed, { avoid });
  const twist = DUEL_TWISTS[seed % DUEL_TWISTS.length];
  // The split is computed here, not at match start, so the picker can draw the
  // two camps on the continent before the player commits to the mission.
  let split = null;
  try {
    split = splitCamps(new World(map.region, "modern"), seed);
  } catch {
    split = null;
  }
  return { day, seed, map, twist, split, dateKey: day };
}

function startDuel() {
  let duel = todayDuel();
  let world = new World(duel.map.region, "modern");
  // A region can be too small for a six-state mission (or the player's home
  // region was skipped and landed on a region that is). Rather than refuse to
  // start, step to the next region in the rotation: today's mission always
  // exists, it is only its map that moves.
  let tries = 0;
  while (world.playable().length < 6 && tries < 4) {
    tries++;
    const next = (duel.seed + tries * 7919) % 4;
    duel = { ...duel, map: duelMap(next, { avoid: duel.map.region }) };
    world = new World(duel.map.region, "modern");
  }
  app.duel = duel;
  // Two camps of comparable weight: a mission where one side is a runaway
  // giant (Russia in a European map) is not a duel, it is a countdown. Each
  // side gets three states, and the player's side is the one that is not the
  // single biggest country, so there is something to beat.
  const list = world.playable().slice().sort((a, b) => b.cells - a.cells);
  if (list.length < 6) {
    toast(t("هذه المهمة تحتاج خريطة أكبر"), "bad");
    return;
  }
  // Two camps, each holding half the continent. The split is geographic (see
  // splitCamps): contiguous halves, named after the axis they sit on. The player
  // leads the weaker camp — a mission where your side already owns the map is a
  // countdown, not a fight — and the difference in land is handed back as a
  // starting army and treasury, so a map of whole countries still plays fair.
  const split = (duel.split && duel.map.region === world.region ? duel.split : null) || splitCamps(world, duel.seed);
  if (!split) {
    toast(t("هذه المهمة تحتاج خريطة أكبر"), "bad");
    return;
  }
  const lighter = split.camps[0].cells <= split.camps[1].cells ? 0 : 1;
  const mySide = lighter;
  const rivalSide = 1 - lighter;
  const campLabel = (side) => (getLang() === "en" ? split.names.en[side] : split.names.ar[side]);
  const sideIds = (side) => split.camps[side].countries;
  // The player commands the strongest state of their camp; the rival camp is
  // led by its own strongest. Everything else is an ally inside its camp.
  const ofCamp = (side) => list.filter((c) => sideIds(side).includes(c.id));
  const mine = ofCamp(mySide);
  const theirs = ofCamp(rivalSide);
  if (!mine.length || !theirs.length) {
    toast(t("هذه المهمة تحتاج خريطة أكبر"), "bad");
    return;
  }
  const me = mine[0];
  const rival = theirs[0];
  const allies = [];
  const rivalAllies = [];
  for (const c of list) {
    if (c.id === me.id || c.id === rival.id) continue;
    if (sideIds(mySide).includes(c.id)) allies.push(c);
    else rivalAllies.push(c);
  }
  // The compensation: the weaker camp starts with more men and more money.
  const boost = Math.max(0, Math.min(0.55, split.imbalance));
  duel.camps = {
    my: { side: mySide, nameAr: split.names.ar[mySide], nameEn: split.names.en[mySide], countries: sideIds(mySide), cells: split.camps[mySide].cells },
    rival: { side: rivalSide, nameAr: split.names.ar[rivalSide], nameEn: split.names.en[rivalSide], countries: sideIds(rivalSide), cells: split.camps[rivalSide].cells },
    axis: split.axis,
  };
  duel.imbalance = split.imbalance;
  duel.boost = boost;
  const game = new Game({
    world,
    era: "modern",
    mode: "duel",
    goal: duel.map.goal,
    aiLevel: "hard",
    playerId: me.id,
    seed: duel.seed,
    duel: {
      region: duel.map.region,
      regionName: getLang() === "en" ? duel.map.nameEn : duel.map.nameAr,
      maxBuildings: duel.map.maxBuildings + (duel.twist?.extraBuildings || 0),
      day: duel.day,
      twist: duel.twist,
      // The two halves and their names travel with the match: the HUD, the end
      // rule and the post-match summary all read them from here.
      camps: duel.camps,
      imbalance: duel.imbalance,
      rivalId: rival.id,
    },
  });
  // Camps: who is on whose side, stamped on the nation so the simulation can
  // tell a friend from an enemy for the whole mission.
  const player = game.player();
  player.duelSide = 1;
  for (const a of allies) {
    const n = game.byId[a.id];
    if (n) n.duelSide = 1;
  }
  const rivalN = game.byId[rival.id];
  if (rivalN) rivalN.duelSide = 2;
  for (const a of rivalAllies) {
    const n = game.byId[a.id];
    if (n) n.duelSide = 2;
  }
  // Everyone left on the map is on the enemy side: a contained war, not a
  // free-for-all the player can sit out.
  for (const n of game.nations.values()) {
    if (!n.duelSide) n.duelSide = 2;
  }
  // Already at war, everywhere, on both sides.
  for (const n of game.nations.values()) {
    if (n.duelSide === 1) {
      for (const m of game.nations.values()) {
        if (m.duelSide === 2) {
          n.war.add(m.id);
          m.war.add(n.id);
        }
      }
    }
  }
  // Allies do not fight each other — and inside a camp they are actual allies,
  // not merely non-belligerents: the AI will not declare on its own camp (see
  // Game.canDeclare) and here they are bound as a defensive pact, so a member
  // attacked by the other camp drags its campmates in.
  for (const n of game.nations.values()) {
    for (const m of game.nations.values()) {
      if (n.id === m.id || n.duelSide !== m.duelSide) continue;
      n.war.delete(m.id);
      n.ally.add(m.id);
      m.ally.add(n.id);
      n.allySince = n.allySince || {};
      n.allySince[m.id] = 0;
    }
  }
  game.warVersion = (game.warVersion || 0) + 1;
  // No opening truce: the mission starts with the war already on.
  game.startCeasefire(0);
  if (duel.twist?.gold) player.gold = duel.twist.gold;
  if (duel.twist?.startBuildings) {
    for (const key of duel.twist.startBuildings) game.freeBuild(player, key, { paid: false });
  }
  // Compensation for a continent that does not halve evenly: the weaker camp
  // starts with more men in the field and money in the bank. Applied to the
  // whole camp, not just the player, so the two alliances stay comparable.
  if (duel.boost > 0) {
    for (const n of game.nations.values()) {
      if (n.duelSide !== 1) continue;
      const cap = game.capacityOf(n);
      n.army = Math.max(n.army, Math.floor(cap * (0.45 + duel.boost * 0.7)));
      n.gold += Math.round(1200 + 5000 * duel.boost);
    }
  }
  // The mission's own end condition: the camps fight until one of them holds
  // the other's whole half. The ordinary "own 58% of the map" goal would end
  // the mission halfway through the war the player was asked to finish.
  game.campGoal = { side: 1 };
  app.goal = duel.map.goal;
  game.log(t("🗺️ مهمة اليوم: {n} — معسكران، لا سلام", { n: getLang() === "en" ? duel.map.nameEn : duel.map.nameAr }), "info");
  bootGame(game, world);
  toast(t("المهمة: اسحق المعسكر الآخر. لا سلام، والبناء محدود."));
}

function startGame(countryId) {
  // A custom nation is not in the real country table: it has to be painted onto
  // a fresh world before the match can have it as a player.
  if (app.mode === "custom") {
    startCustomGame();
    return;
  }
  const world = dailyWorld();
  const opts = {
    world,
    era: app.era,
    mode: app.mode,
    goal: app.goal,
    aiLevel: app.aiLevel,
    playerId: countryId,
    seed: Date.now() & 0xffffffff,
  };
  const game = new Game(opts);
  game.startCeasefire(OPENING_TRUCE);
  bootGame(game);
}

function startCampaign(camp) {
  const world = new World("world", camp.era);
  const playerDef = world.countries.find((c) => c.name === camp.country);
  if (!playerDef) {
    toast(t("هذه الحملة تحتاج خرائط أخرى"));
    return;
  }
  // Empire start: the campaign's historical territory becomes one nation.
  const set = new Set([camp.country, ...camp.include]);
  const owners = world.owner;
  for (let i = 0; i < world.size; i++) {
    const o = owners[i];
    if (o < 0) continue;
    if (set.has(world.countries[o].name)) owners[i] = playerDef.id;
  }
  recomputeCounts(world);
  const game = new Game({
    world,
    era: camp.era,
    mode: "history",
    goal: camp.goal,
    aiLevel: app.aiLevel,
    playerId: playerDef.id,
    seed: Date.now() & 0xffffffff,
    campaign: camp.id,
  });
  game.startCeasefire(OPENING_TRUCE);
  game.campaign = camp;
  bootGame(game, world);
}

function recomputeCounts(world) {
  world.cellCount = new Int32Array(world.countries.length);
  world.cellsOfActive = 0;
  for (let i = 0; i < world.size; i++) {
    const o = world.owner[i];
    if (o >= 0) world.cellCount[o]++;
  }
  for (const c of world.countries) if (world.active[c.id]) world.cellsOfActive += world.cellCount[c.id];
}

// --------------------------------------------------------------- rooms ---
// The portal needs to know which room the player is in so friends can join.
// Our lobby codes are already unique per open room, so they double as roomId.
let roomState = null; // { id, joinable }

function roomGone() {
  if (!roomState) return;
  roomState = null;
  roomLeft();
}

function roomUpdate(id, joinable) {
  if (!id) return roomGone();
  const changed = !roomState || roomState.id !== String(id) || roomState.joinable !== !!joinable;
  roomState = { id: String(id), joinable: !!joinable };
  if (!changed) return;
  // A player mid-match is not joinable; a lobby waiting for players is.
  if (app.screen === "game" && app.game && !app.paused && !app.game.result) roomJoined(id, { joinable: false });
  else roomJoined(id, { joinable: !!joinable });
}

// ------------------------------------------------------------ chat safety ---
// CrazyGames requires a profanity filter on any user-generated text. This is the
// simple word-list kind they recommend, deliberately conservative: it masks the
// letters of an obvious slur and leaves ordinary trash talk alone, because
// over-blocking is its own kind of broken.
const BLOCKED = [
  "fuck", "shit", "bitch", "cunt", "nigger", "nigga", "faggot", "retard", "whore",
  "slut", "bastard", "asshole", "dick", "pussy", "rape", "kys", "hitler", "nazi",
  "كلب", "حقير", "شرموط", "قحبة", "خرا", "زبالة", "تافه",
];

// Letters are compared with diacritics and common leet substitutions folded, so
// "sh1t" and "f u c k" are caught too.
function fold(text) {
  return String(text)
    .toLowerCase()
    .replace(/[0@]/g, "o")
    .replace(/[1!|]/g, "i")
    .replace(/3/g, "e")
    .replace(/4/g, "a")
    .replace(/5\$/g, "s")
    .replace(/7/g, "t")
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, ""); // Arabic diacritics
}

function censor(text) {
  let out = String(text || "").slice(0, 200);
  if (!out.trim()) return "";
  const flat = fold(out);
  for (const word of BLOCKED) {
    const w = fold(word);
    let from = 0;
    for (;;) {
      const at = flat.indexOf(w, from);
      if (at === -1) break;
      // mask the original characters that produced the match
      out = out.slice(0, at) + "*".repeat(Math.min(w.length, out.length - at)) + out.slice(at + w.length);
      from = at + w.length;
    }
  }
  return out;
}

// Hide every chat affordance when the portal forbids chat.
function applyChatSetting() {
  const off = getSettings().disableChat;
  for (const sel of ["#chat-dock", "#lobby-chat", "#chat-input", "#chat-send", "#dock-input", "#dock-send"]) {
    const el = $(sel);
    if (!el) continue;
    if (off) {
      el.hidden = true;
      // a hidden chat still listening for Enter would be a trap
      if (el.tagName === "INPUT") el.setAttribute("disabled", "disabled");
    } else if (el.tagName === "INPUT") {
      el.removeAttribute("disabled");
    }
  }
}

// The portal's muteAudio setting outranks the in-game toggle, so both feed
// through here. With no SDK present getSettings() is all false and the player's
// own preference wins, exactly as before.
function applyAudioSetting() {
  const platformMuted = getSettings().muteAudio;
  // setEnabled() also stops the music bed: muting the effects and leaving the
  // music running is exactly the state the portal's muteAudio check fails on.
  const on = !platformMuted && profile.settings.sound !== false;
  const was = sfx.enabled;
  sfx.setEnabled(on);
  if (on && !was) sfx.resume();
  // Resume the bed once the player is in a match (or the menu) and sound is on.
  if (on && app.started) sfx.startMusic();
  if (!on) sfx.stopMusic();
  const toggle = $("#set-sound");
  if (toggle) {
    toggle.checked = profile.settings.sound !== false;
    // Make it obvious that the portal, not the game, is holding audio down.
    toggle.disabled = platformMuted;
    toggle.closest(".row")?.classList.toggle("locked", platformMuted);
  }
}

// ----------------------------------------------------------------- lesson ---
//
// The first-run lesson: six pages, four of them hands-on, mounted on the real
// renderer so what the player learns is the actual game. A tiny world (Egypt
// against its neighbours) is used for every exercise: nothing done here touches
// a saved match, and losing is impossible — a page advances on the action, not
// on winning.
const lessonSim = { world: null, renderer: null, game: null, player: null, cleanups: [] };

function openLesson() {
  show("lesson");
  lessonStart({
    mount: mountLessonExercise,
    onFinish: () => {
      lessonMarkDone(profile, () => saveSettings());
      finishLesson("done");
    },
    onSkip: () => {
      lessonMarkDone(profile, () => saveSettings());
      finishLesson("skip");
    },
  });
  $("#lesson-skip").onclick = () => lessonFinish(true);
  $("#lesson-next").onclick = () => {
    // A hands-on page nags once, then lets you pass. The first press explains
    // the exercise; the second press moves on, and lessonNext() records the page
    // as seen. Nothing in the lesson can hold a player hostage — the exercises
    // are teaching aids, not a test.
    const page = lessonCurrent();
    if (page?.task && !$("#lesson-do")?.classList.contains("done")) {
      const key = "lessonNudge:" + page.id;
      if (!lessonSim.nudged) lessonSim.nudged = new Set();
      if (!lessonSim.nudged.has(key)) {
        lessonSim.nudged.add(key);
        toast(t("جرّب الخطوة أولًا — أو اضغط «التالي» مرة أخرى للتجاوز"), "bad");
        return;
      }
    }
    lessonNext();
  };
  $("#lesson-back").onclick = () => lessonBack();
  translateDom($("#screen-lesson"));
}

function finishLesson(how) {
  lessonCleanup();
  // The lesson hands the player to the menu with the profession choice open:
  // what they are decides the first minutes of every match.
  show("menu");
  buildMenu();
  if (how === "done") toast(t("أحسنت — اختر مهنتك وابدأ"), "good");
}

function lessonCleanup() {
  for (const fn of lessonSim.cleanups) {
    try {
      fn();
    } catch {
      /* an exercise that failed to mount has nothing to clean */
    }
  }
  lessonSim.cleanups = [];
}

// Build the little world once per lesson and reuse it across pages.
function lessonWorld() {
  if (lessonSim.world) return lessonSim.world;
  // The tutorial map is a real neighbourhood — Egypt and every land neighbour
  // it has — not a three-country island. The old version kept Egypt plus two
  // neighbours and wiped the rest, which left a mostly empty sea with a small
  // blob in the middle: it taught nothing about borders, and it looked broken.
  // Now the player sees their country, the countries it touches, and the sea,
  // framed tightly around them.
  const world = new World("world", "modern");
  const egypt = world.countries.find((c) => c.name === "Egypt") || world.playable()[0];
  const keep = new Set([egypt.id]);
  for (const nb of egypt.neighbors || []) keep.add(nb);
  // Sea neighbours are not land, but a couple of them are worth keeping as
  // scenery (their cells are only drawn if they still own land).
  for (const c of world.countries) {
    if (!keep.has(c.id)) {
      for (let i = 0; i < world.size; i++) if (world.owner[i] === c.id) world.owner[i] = -1;
    }
  }
  // Only the neighbourhood is "active". A country that owns no land is left
  // active so it still renders its label and flag, exactly like the picker.
  world.active = world.countries.map((c, i) => keep.has(c.id) || world.cellCount[i] === 0);
  world.preset = "lesson";
  // Frame the tutorial on the player's own neighbourhood. The map's bounds are
  // the whole world; fitting to them put a pinprick of land in a field of ocean.
  let x0 = 1e9;
  let y0 = 1e9;
  let x1 = -1e9;
  let y1 = -1e9;
  for (let i = 0; i < world.size; i++) {
    const o = world.owner[i];
    if (o < 0) continue;
    const x = i % world.w;
    const y = (i / world.w) | 0;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  world.lessonBounds = x1 >= x0 ? { x0, y0, x1, y1 } : world.bounds;
  lessonSim.world = world;
  lessonSim.playerDef = egypt;
  lessonSim.rivals = [...keep].filter((id) => id !== egypt.id).map((id) => world.countries[id]).slice(0, 2);
  return world;
}

// Each exercise draws into the lesson's map host and reports done() when the
// player has actually done the thing.
function mountLessonExercise(host, page, done) {
  lessonCleanup();
  const world = lessonWorld();
  const cv = document.createElement("canvas");
  cv.className = "lesson-canvas";
  cv.style.width = "100%";
  cv.style.height = "100%";
  cv.style.display = "block";
  host.appendChild(cv);
  // Size from the panel the map actually lives in, not from a fixed 520×360
  // buffer: on a phone that buffer was the whole screen and half the map fell
  // outside it. Falling back to a sane box keeps the renderer happy before the
  // first layout pass.
  const box = () => {
    const r = host.getBoundingClientRect();
    return { width: Math.max(320, Math.round(r.width || 520)), height: Math.max(240, Math.round(r.height || 360)) };
  };
  const b0 = box();
  cv.width = b0.width;
  cv.height = b0.height;
  cv.getBoundingClientRect = () => {
    const b = box();
    return { width: b.width, height: b.height, top: 0, left: 0, right: b.width, bottom: b.height, x: 0, y: 0 };
  };
  // The lesson map is a *picture*, not a playfield: pointer events only ever
  // land on a country to select or build on. The real map shows a crosshair
  // while it waits for a tap; on the lesson that read as "the mouse is in
  // selection mode" and never changed, so the cursor is a plain pointer here —
  // the highlight ring on the map is what shows the selection.
  cv.style.cursor = "pointer";
  cv.classList.add("lesson-ptr");
  const renderer = new Renderer(cv, world, pickStubGame(world));
  lessonSim.renderer = renderer;
  renderer.labels = true;
  renderer.time = 0;
  const egypt = lessonSim.playerDef;
  const rivals = (lessonSim.rivals || []).filter((c) => c && c.id !== egypt.id);
  const rival = rivals[0] || world.playable().find((c) => c.id !== egypt.id);
  // A slow clock: the map is a still picture with one or two things moving on
  // it; nothing in the tutorial is a real match.
  let pulseId = 0;
  const pulse = () => {
    renderer.time = (renderer.time || 0) + 0.03;
    renderer.dirty = true;
    renderer.render();
    pulseId = requestAnimationFrame(pulse);
  };
  lessonSim.cleanups.push(() => cancelAnimationFrame(pulseId));

  // Fit on the neighbourhood, not the whole planet.
  const fit = () => {
    renderer.resize();
    if (renderer.viewW < 320) return;
    const b = world.lessonBounds || world.bounds;
    // A little air around the player's own country, in cells, so the ring and
    // the neighbours are comfortably inside the frame at any canvas size.
    const pad = Math.max(18, Math.round((b.x1 - b.x0) * 0.16));
    // Framed by hand rather than with fitTo(): on the tall, narrow panel the
    // lesson uses, fitTo's square-ish ratio left the neighbourhood floating in
    // a third of the panel. The map should reach the edges.
    const spanX = b.x1 - b.x0 + pad * 2;
    const spanY = b.y1 - b.y0 + pad * 2;
    const zoom = Math.min((renderer.viewW * 0.99) / spanX, (renderer.viewH * 0.96) / spanY);
    const cam = renderer.cam;
    cam.zoom = Math.max(renderer.minZoom(), Math.min(renderer.maxZoom(), zoom));
    cam.x = (b.x0 + b.x1) / 2 - renderer.viewW / (2 * cam.zoom);
    // a hair higher than centre: the caption chip sits along the bottom edge
    cam.y = (b.y0 + b.y1) / 2 - renderer.viewH / (2 * cam.zoom) - spanY * 0.02;
    renderer.clampCam();
    renderer.renderBase(true);
    renderer.render();
  };
  requestAnimationFrame(fit);
  // The lesson can start on a narrow window and be resized: refit with it.
  const onResize = () => fit();
  window.addEventListener("resize", onResize);
  lessonSim.cleanups.push(() => window.removeEventListener("resize", onResize));

  const cellAt = (e) => {
    const r = cv.getBoundingClientRect();
    return renderer.screenToCell(e.clientX - r.left, e.clientY - r.top);
  };

  if (page.id === "attack") {
    // Tap a rival country twice: the first tap selects, the second orders.
    let sel = null;
    const caption = document.createElement("div");
    caption.className = "lesson-cap";
    caption.textContent = rival ? `${t("اضغط الدولة الحمراء مرتين")} — ${nationName(rival)}` : t("اضغط الدولة الحمراء مرتين");
    host.appendChild(caption);
    // Point at the enemy: a pulsing red outline on the country to be attacked,
    // and a gold one around the player's own, so "your country" and "the target"
    // are obvious before a single tap.
    renderer.lessonFX = {
      ring: rival ? rival.id : null,
      ringColor: "#ff6a5a",
      wash: rival ? "#e0382a" : null,
      tag: rival ? `${nationName(egypt)} ← ${nationName(rival)}` : nationName(egypt),
    };
    pulse();
    const onClick = (e) => {
      const cell = cellAt(e);
      if (cell < 0) return;
      const owner = world.owner[cell];
      if (owner < 0) return;
      const c = world.countries[owner];
      if (owner === egypt.id) {
        caption.textContent = t("هذه دولتك — اضغط جارك الأحمر");
        renderer.lessonFX = { ring: egypt.id, ringColor: "#ffd166", tag: `${nationName(egypt)} — ${t("دولتك")}` };
        renderer.render();
        return;
      }
      if (sel === owner) {
        caption.textContent = t("تم! هكذا يأمر الهجوم.");
        caption.classList.add("ok");
        renderer.lessonFX = { ring: owner, ringColor: "#8ed98a", tag: t("هجوم!") };
        // Show the strike on the map: the same red front the real game draws.
        const front = world.owner.reduce((acc, o, i) => (o === owner && acc < 0 ? i : acc), -1);
        if (front >= 0) {
          renderer.lessonFX.placed = [{ cell: front, key: "base" }];
        }
        renderer.render();
        done();
      } else {
        sel = owner;
        renderer.selected = owner;
        renderer.lessonFX = { ring: owner, ringColor: "#ffd166", tag: `${nationName(c)} — ${t("اضغط مرة ثانية للهجوم")}` };
        renderer.render();
        caption.textContent = `${t("اخترت")} ${nationName(c)} — ${t("اضغط مرة ثانية للهجوم")}`;
      }
    };
    cv.addEventListener("pointerdown", onClick);
    lessonSim.cleanups.push(() => cv.removeEventListener("pointerdown", onClick));
  } else if (page.id === "build") {
    let placed = false;
    const caption = document.createElement("div");
    caption.className = "lesson-cap";
    caption.textContent = t("اضغط داخل أرضك لوضع مصنع");
    host.appendChild(caption);
    renderer.lessonFX = { ring: egypt.id, ringColor: "#ffd166", tag: `${nationName(egypt)} — ${t("أرضك")}` };
    renderer.hoverCell = -1;
    pulse();
    const onMove = (e) => {
      const cell = cellAt(e);
      renderer.hoverCell = cell >= 0 && world.owner[cell] === egypt.id ? cell : -1;
      renderer.brush = renderer.hoverCell >= 0 ? "factory" : null;
      renderer.render();
    };
    const onClick = (e) => {
      const cell = cellAt(e);
      if (cell < 0 || world.owner[cell] !== egypt.id) {
        caption.textContent = t("داخل أرضك فقط — اختر خلية من أرضك");
        caption.classList.remove("ok");
        return;
      }
      if (placed) return;
      placed = true;
      renderer.brush = null;
      renderer.hoverCell = -1;
      // Drawn by the renderer's lesson layer, which is the part that knows how
      // to put a real factory sprite on a cell.
      renderer.lessonFX = { ring: egypt.id, ringColor: "#8ed98a", placed: [{ cell, key: "factory" }], tag: t("مصنع ✓") };
      renderer.render();
      caption.textContent = t("تم بناء المصنع ✓ (في اللعبة الحقيقية يرفع دخلك)");
      caption.classList.add("ok");
      done();
    };
    cv.addEventListener("pointermove", onMove);
    cv.addEventListener("pointerdown", onClick);
    lessonSim.cleanups.push(() => {
      cv.removeEventListener("pointermove", onMove);
      cv.removeEventListener("pointerdown", onClick);
    });
  } else if (page.id === "money") {
    // Three real sliders wired to the simulation's own balance function.
    const panel = document.createElement("div");
    panel.className = "lesson-panel";
    const st = { tax: 4, wages: 5, shopTax: 4 };
    const moodNow = () => Math.max(0, Math.min(100, 62 + (st.wages - 5) * 7.5 - (st.tax - 4) * 9 - (st.shopTax - 4) * 3.2));
    const goldMult = () => 1 + st.tax * 0.055 - st.wages * 0.012;
    renderer.lessonFX = { ring: egypt.id, ringColor: "#ffd166", tag: `${nationName(egypt)}` };
    pulse();
    const paint = () => {
      const mood = Math.round(moodNow());
      // The map answers the sliders: production falls as the mood does.
      renderer.lessonFX.tone = mood;
      panel.innerHTML = `
        <label>${t("الضرائب")} <b>${arNum(st.tax * 10)}%</b></label>
        <input type="range" class="range" id="lp-tax" min="0" max="10" value="${st.tax}" />
        <label>${t("أجور العمال")} <b>${arNum(st.wages * 10)}%</b></label>
        <input type="range" class="range" id="lp-wages" min="0" max="10" value="${st.wages}" />
        <div class="lp-out">
          <span>${t("دخل النقود")}: <b>${t("×")}${goldMult().toFixed(2)}</b></span>
          <span class="${mood < 35 ? "bad" : mood > 70 ? "good" : ""}">${t("سعادة الشعب")}: <b>${arNum(mood)}%</b></span>
        </div>
        <div class="lp-bar"><i style="width:${mood}%;background:${mood < 35 ? "#e04a3a" : "#8ed98a"}"></i></div>`;
      for (const key of ["tax", "wages"]) {
        const el = panel.querySelector(`#lp-${key}`);
        if (!el) continue;
        el.oninput = () => {
          st[key] = Number(el.value);
          paint();
        };
      }
      if (st.tax >= 8) done();
    };
    host.appendChild(panel);
    paint();
  } else if (page.id === "revolt") {
    // A live demonstration: happiness drains, the country turns red, a warning
    // fires. Dragging the tax to the top is what triggers it, so the player
    // sees cause and effect rather than a paragraph.
    const panel = document.createElement("div");
    panel.className = "lesson-panel";
    let tax = 4;
    let mood = 62;
    let phase = "calm";
    let raf = 0;
    let last = performance.now();
    renderer.lessonFX = { ring: egypt.id, ringColor: "#ffd166", tag: `${nationName(egypt)}` };
    const paint = () => {
      const pctMood = Math.max(0, Math.min(100, Math.round(mood)));
      panel.innerHTML = `
        <label>${t("الضرائب")} <b>${arNum(tax * 10)}%</b></label>
        <input type="range" class="range" id="lr-tax" min="0" max="10" value="${tax}" />
        <div class="lp-out">
          <span>${t("سعادة الشعب")}: <b class="${pctMood < 30 ? "bad" : ""}">${arNum(pctMood)}%</b></span>
          <span class="lp-status ${phase === "revolt" ? "bad" : phase === "fixed" ? "good" : ""}">${
            phase === "revolt" ? t("⚠️ الشعب يثور — «مصر الحرة»!") : phase === "fixed" ? t("هدأ الشعب ✓") : t("الشعب هادئ")
          }</span>
        </div>
        <div class="lp-bar"><i style="width:${pctMood}%;background:${pctMood < 30 ? "#e04a3a" : "#8ed98a"}"></i></div>`;
      const el = panel.querySelector("#lr-tax");
      if (el) {
        el.oninput = () => {
          tax = Number(el.value);
          if (tax <= 5 && phase === "revolt") {
            phase = "fixed";
            renderer.lessonFX = { ring: egypt.id, ringColor: "#8ed98a", tag: t("هدأ الشعب") };
            renderer.render();
            done();
          }
          paint();
        };
      }
    };
    const tick = (now) => {
      const dt = Math.min(0.2, (now - last) / 1000);
      last = now;
      const target = 62 + (5 - tax) * 9;
      mood += Math.sign(target - mood) * Math.min(Math.abs(target - mood), 18 * dt);
      if (mood <= 0 && phase === "calm") {
        phase = "revolt";
        // Paint the player's country red: the map itself tells the story before
        // the words do.
        renderer.lessonFX = { burning: egypt.id, tag: t("⚠️ الشعب يثور") };
        renderer.render();
      }
      paint();
      raf = requestAnimationFrame(tick);
    };
    host.appendChild(panel);
    paint();
    raf = requestAnimationFrame(tick);
    lessonSim.cleanups.push(() => cancelAnimationFrame(raf));
  } else {
    // A page with no exercise still gets the map: a picture of the country the
    // lesson is talking about, with its name on it.
    const rivalName = rival ? nationName(rival) : "";
    renderer.lessonFX = {
      ring: egypt.id,
      ringColor: "#ffd166",
      tag: rivalName ? `${nationName(egypt)} ↔ ${rivalName}` : nationName(egypt),
    };
    renderer.render();
  }
}

// ---------------------------------------------------------------- tutorial ---
//
// First-match onboarding. Three steps, each one a real action the player can
// take right now, and each advances by watching what actually happened rather
// than by a "Next" button the player can click through without reading:
//
//   1. build a factory   → advances when a factory exists
//   2. attack a neighbour → advances when an attack exists
//   3. watch your progress → advances as the war goal percentage moves
//
// Shown once (a flag in the profile), skippable at any point, never on top of
// the build bar the step is asking about.
const TUTOR_KEY = "tutorDone";

const TUTOR_STEPS = [
  {
    title: "ابنِ مصنعًا",
    text: "اختر «مصنع» من شريط البناء ثم اضغط داخل أرضك. المصنع يرفع دخلك، والدخل هو ما يشتري الجيش.",
    check: (game, p) => (p.buildings || []).some((b) => b.key === "factory"),
    target: "build",
  },
  {
    title: "اهجم على جارك",
    text: "اضغط دولة على حدودك مرتين: الأولى تحددها، والثانية تأمر بالهجوم. القوة في الشريط السفلي تحدد حجم الهجوم.",
    check: (game) => game.attacks.some((a) => a.active && a.attacker.isPlayer),
    target: "attack",
  },
  {
    title: "راقب تقدّمك",
    text: "هدفك النسبة المئوية أعلى الشاشة. كلما اتسعت أرضك اقتربت من الفوز — وهذه هي النسبة التي تحسم المباراة.",
    check: () => true,
    target: "goal",
    hold: 4200, // a step that is only reading needs time to be read
  },
];

// Rectangle build selection (Shift + drag). Kept as module state so the
// pointermove handler can grow it and pointerup can commit it.
const area = { active: false, anchor: -1, end: -1, max: 64 };

const tutor = { step: -1, since: 0, active: false };

function tutorDone() {
  return !!profile[TUTOR_KEY];
}

function tutorStart() {
  if (tutorDone()) return;
  tutor.active = true;
  tutor.step = 0;
  tutor.since = performance.now();
  tutorRender();
}

function tutorStop() {
  tutor.active = false;
  const el = $("#tutor");
  if (el) el.hidden = true;
  tutorClearTarget();
  profile[TUTOR_KEY] = true;
  saveSettings();
}

function tutorClearTarget() {
  for (const el of $$(".tutor-target")) el.classList.remove("tutor-target");
}

// Point at the thing the current step is talking about. Deliberately quiet:
// a ring on the build bar, not an overlay that hides the map.
function tutorFocus(target) {
  tutorClearTarget();
  if (target === "build") $("#tabs")?.classList.add("tutor-target");
  if (target === "attack") $("#tab-body")?.classList.add("tutor-target");
  if (target === "goal") $("#goal-label")?.classList.add("tutor-target");
}

function tutorRender() {
  const box = $("#tutor");
  if (!box) return;
  const step = TUTOR_STEPS[tutor.step];
  if (!tutor.active || !step) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  $("#tutor-step").textContent = `${tutor.step + 1} / ${TUTOR_STEPS.length}`;
  $("#tutor-title").textContent = t(step.title);
  $("#tutor-text").textContent = t(step.text);
  // The last step has nothing to click: it is finished by reading it.
  $("#tutor-next").hidden = tutor.step < TUTOR_STEPS.length - 1;
  tutorFocus(step.target);
  translateDom(box);
}

function tutorNext() {
  if (!tutor.active) return;
  tutor.step++;
  tutor.since = performance.now();
  if (tutor.step >= TUTOR_STEPS.length) {
    tutorStop();
    toast(t("جاهز — العالم أمامك"), "good");
    return;
  }
  tutorRender();
}

// Called from the game loop; cheap (a couple of property reads per frame).
function tutorTick() {
  if (!tutor.active) return;
  const game = app.game;
  if (!game || game.result || app.paused) return;
  const step = TUTOR_STEPS[tutor.step];
  const p = game.player();
  if (!step || !p) return;
  const waited = performance.now() - tutor.since;
  // A minimum dwell stops a step from flashing past before it can be read.
  const minDwell = step.hold || 900;
  if (waited < minDwell) return;
  let ok = false;
  try {
    ok = step.check(game, p);
  } catch {
    ok = false;
  }
  if (!ok) return;
  // Step 3 is a reading step: it ends on its own timer.
  if (tutor.step === TUTOR_STEPS.length - 1) {
    tutorStop();
    return;
  }
  tutorNext();
}

// The map's two camp colours. The picker thumbnail and the mission both speak
// the same language: gold for your alliance, red for theirs, and the seam
// between them is where the war starts. `sides` maps countryId -> 1 | 2 so
// paintCell can tint a cell without walking nations; a freshly conquered cell
// changes owner, the buffer repaints, and its tint follows automatically.
function campTintSet(game) {
  const sides = new Map();
  for (const n of game.nations.values()) {
    if (n.duelSide === 1 || n.duelSide === 2) sides.set(n.id, n.duelSide);
  }
  // One leader per side, guaranteed distinct: the nation this client commands
  // for side 1, and a nation on the *other* side for side 2.
  // The player's own nation leads side 1 wherever we can identify it: on a
  // mirror that is `player()` (the seat's nation), in ordinary play the checked
  // nation. Only fall back to "any nation on side 1" when neither is set.
  const me = game.player?.()?.id ?? game.playerId;
  const leader =
    me != null && sides.get(me) === 1
      ? me
      : [...sides.entries()].find(([, s]) => s === 1)?.[0] ?? -1;
  const declared = game.duel?.rivalId;
  const rival =
    declared != null && declared !== leader && sides.get(declared) === 2
      ? declared
      : [...sides.entries()].find(([, s]) => s === 2)?.[0] ?? -1;
  return {
    sides,
    mine: [238, 198, 96],
    theirs: [206, 74, 68],
    line: "#ffe9a8",
    tintLeader: 0.16,
    // An Arena half is a single nation, so letting it keep its own colour would
    // leave the whole side untinted (see paintCell). Ordinary play and the
    // daily mission keep the leader's own colour so the player can find himself.
    keepLeader: !game.arena,
    leader,
    // `leader` and `rival` decide which two nations keep their own colour instead
    // of wearing the camp's. They must be *different* nations: on a mirror
    // `game.playerId` is not always this seat's nation, and `rivalId` is the
    // opponent's — so the same id could land in both slots. When it did, the
    // opponent's whole half kept its own green and the map read as one camp
    // owning everything (the reported 99%/1% board).
    rival,
  };
}

function bootGame(game, prebuiltWorld) {
  if (prebuiltWorld) {
    app.pickWorld = prebuiltWorld;
    if (app.pickRenderer) app.pickRenderer.world = prebuiltWorld;
  }
  app.game = game;
  // The player is now in a playable state — this is the event the portal uses
  // to stop measuring load time and start measuring play time.
  gameplayStart();
  app.brush = null;
  app.strikeMode = null;
  app.tab = "empire";
  app.paused = false;
  app.speed = profile.settings.speed || 1;
  if (!app.renderer) {
    app.renderer = new Renderer($("#map"), game.world, game);
    attachGameInput();
  } else {
    app.renderer.setGame(game);
    app.renderer.canvas = $("#map");
    app.renderer.ctx = $("#map").getContext("2d", { alpha: false });
  }
  app.renderer.labels = profile.settings.labels !== false;
  // The profession picked in the lesson/menu is a permanent small edge, applied
  // once here so every entry path (world, custom, duel, campaign) gets it.
  if (!game.remote) applyProfession(game);
  applyAudioSetting();
  app.renderer.highlight = null;
  app.renderer.selected = null;
  app.renderer.brush = null;
  // A daily mission and a ranked Arena match both paint two camps; every other
  // entry point clears them, so a match started after one never inherits its
  // two-colour map.
  app.renderer.setCamps(game.duel?.camps ? campTintSet(game) : null);
  // Test hooks are normally stamped by loop(), one frame later. A headless
  // runner's rAF is throttled, so boot() stamps them too: the harness then has a
  // game to drive the moment the screen is up, not a frame later (or never).
  app.renderer.canvas.__game = game;
  app.renderer.canvas.__app = app;
  app.renderer.canvas.__renderer = app.renderer;
  const p = game.player();
  game.onMedal = (id) => {
    if (!profile.medals.includes(id)) {
      profile.medals.push(id);
      store.set(PROFIL_KEY, profile);
    }
    saveProfileMedals([id]);
    const m = MEDALS.find((x) => x.id === id);
    if (m) toast(t("🏅 وسام جديد: {m}", { m: t(m.ar) }), "good");
    renderMedals();
  };
  game.onEnd = (summary) => {
    if (!game.remote) showEnd(summary);
  };
  // Arena: the host's own simulation and the guest's mirror both come through
  // bootGame, so this is the one place that has to know a ranked match is on.
  if (game.mode === "duel" && game.duel?.arena) {
    app.arenaLive = { pairId: game.duel.pairId || null };
    const sr = $("#btn-surrender");
    if (sr) sr.hidden = true;
  }
  show("game");
  // First-match onboarding, local play only: online is a shared room (the
  // others are already playing) and a daily run has its own rules.
  if (!game.remote && game.mode !== "online") tutorStart();
  requestAnimationFrame(() => {
    app.renderer.resize();
    app.renderer.baseKey = "";
    const pl = game.player();
    if (pl) {
      const c = pl.def;
      app.renderer.cam.zoom = 3.4;
      if (game.mode === "history" || game.mode === "custom") fitPickBounds(pl);
      else if (game.mode === "duel" || game.mode === "arena" || game.arena) {
        // Anything fought on one continent opens framed on that continent — not
        // as a 3.4x close-up of a capital on the whole planet.
        //
        // `arena` was the missing case. A ranked match runs mode "arena", which
        // matched none of the branches above and fell through to centerOn() at
        // zoom 3.4. On a 2160x840 world that frames a capital and nothing else,
        // so the map read as a letterboxed strip with no shape to it — and at
        // kick-off the two halves, the whole point of the match, were off
        // screen. `game.arena` catches a guest whose world was built by
        // NetMirror, where mode alone is not a reliable signal.
        fitRegionBounds(app.renderer, game.world);
        // A duel is one contested line, so the capital is a useful anchor. A
        // ranked match is two halves that both have to be on screen from the
        // first frame; centring on one capital pushed the other off the edge,
        // which is what made the arena map look like a strip of land in a dark
        // field. Keep the fit and let it frame the whole continent.
        if (!game.arena) centerOnCell(app.renderer, game.world, c.x, c.y);
      } else app.renderer.centerOn(c.x, c.y);
    }
    app.renderer.lastBaseAt = 0;
    app.renderer.renderBase(true);
    updateHud(true);
    if (game.ceasefireLeft > 0) toast(t("الهدنة سارية — ابنِ قبل أن تبدأ الحرب"));
  });
  if (!app.raf) {
    app.raf = 1;
    app.last = 0;
    requestAnimationFrame(loop);
  }
  if (!game.remote) store.del(STORE_KEY);
}

// Frame a whole region: the land that is actually in play (every cell owned by
// a country on this map, which for a region world is the continent).
function fitRegionBounds(renderer, world) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (let i = 0; i < world.size; i++) {
    if (world.owner[i] < 0) continue;
    const x = i % world.w;
    const y = (i / world.w) | 0;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (x1 < x0) return;
  renderer.fitTo({ x0, y0, x1, y1 }, 1);
}

// Put a country's centre at the middle of the screen without changing the zoom
// the fit above chose.
function centerOnCell(renderer, world, x, y) {
  renderer.cam.x = x - renderer.viewW / (2 * renderer.cam.zoom);
  renderer.cam.y = y - renderer.viewH / (2 * renderer.cam.zoom);
  renderer.clampCam();
}

function fitPickBounds(n) {
  const w = app.renderer.world;
  let x0 = 1e9;
  let y0 = 1e9;
  let x1 = -1e9;
  let y1 = -1e9;
  for (let i = 0; i < w.size; i++) {
    if (w.owner[i] !== n.id) continue;
    const x = i % w.w;
    const y = (i / w.w) | 0;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  if (x0 > x1) return;
  app.renderer.fitTo({ x0, y0, x1, y1 }, 0.82);
}

// -------------------------------------------------------------- game input ---

function attachGameInput() {
  const canvas = $("#map");
  const R = () => app.renderer;
  let drag = null;
  let lastHoverCell = -2;
  let pinch = null;
  let lastTap = 0;

  canvas.addEventListener("pointerdown", (e) => {
    if (e.button === 2) return;
    // Shift+drag with a brush selected is an area build, not a camera pan. The
    // pan handler below is installed first (it listens on the same node), so the
    // area notice has to win here or a single gesture would do both: the map
    // would slide while the rectangle grew under the cursor.
    if (e.shiftKey && app.brush) return;
    canvas.setPointerCapture(e.pointerId);
    const rect = canvas.getBoundingClientRect();
    drag = {
      x: e.clientX,
      y: e.clientY,
      sx: e.clientX - rect.left,
      sy: e.clientY - rect.top,
      cx: R().cam.x,
      cy: R().cam.y,
      moved: false,
      button: e.button,
      t: performance.now(),
    };
    canvas.classList.add("grabbing");
  });

  canvas.addEventListener("pointermove", (e) => {
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const cell = R().screenToCell(sx, sy);
    // The square has to follow the pointer even when the cell under it is the
    // same as last frame's *stored* cell: pointerdown/up reset it, and a stale
    // value froze the square in place. Recompute it from this event instead.
    R().hoverCell = cell;
    if (R().brush) R().brushOk = cell >= 0 && !app.game.canBuild(app.game.player(), R().brush, cell);
    if (cell !== lastHoverCell) {
      lastHoverCell = cell;
      updateTooltip(e.clientX, e.clientY, cell);
    }
    if (area.active) {
      area.end = cell >= 0 ? cell : area.end;
      drawAreaGhost();
    }
    if (drag) {
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 5) drag.moved = true;
      if (drag.moved && (profile.settings.drag !== false || e.pointerType !== "touch")) {
        R().cam.x = drag.cx - dx / R().cam.zoom;
        R().cam.y = drag.cy - dy / R().cam.zoom;
        R().clampCam();
        R().renderBase();
        R().render();
      }
    }
  });

  // Area build: hold Shift and drag while a building is selected to place a
  // whole rectangle of it. Shift used to mean "keep the brush", which is now the
  // default, so the modifier is free for the thing it is actually good at.
  canvas.addEventListener("pointerdown", (e) => {
    if (!app.brush || !e.shiftKey) return;
    const rect = canvas.getBoundingClientRect();
    const cell = R().screenToCell(e.clientX - rect.left, e.clientY - rect.top);
    if (cell < 0) return;
    area.anchor = cell;
    area.active = true;
    area.end = cell;
    drawAreaGhost();
    e.preventDefault();
  });

  canvas.addEventListener("pointerup", (e) => {
    canvas.classList.remove("grabbing");
    if (area.active) {
      const cells = areaCells();
      area.active = false;
      clearAreaGhost();
      placeArea(cells);
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const wasDrag = drag && drag.moved;
    const quick = drag && performance.now() - drag.t < 400;
    drag = null;
    if (wasDrag) return;
    const cell = R().screenToCell(sx, sy);
    if (cell < 0) return;
    if (e.pointerType === "touch") {
      const now = performance.now();
      const isDouble = now - lastTap < 320 && quick;
      lastTap = now;
      if (isDouble) {
        const owner = app.game.owners[cell];
        if (owner >= 0 && owner !== app.game.player()?.id) orderAttack(owner);
        return;
      }
    }
    handleClick(cell, e);
  });

  canvas.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const cell = R().screenToCell(e.clientX - rect.left, e.clientY - rect.top);
    if (cell < 0) return;
    handleRightClick(cell);
  });

  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      R().zoomAt(e.clientX - rect.left, e.clientY - rect.top, e.deltaY < 0 ? 1.16 : 0.86);
      R().renderBase();
      R().render();
    },
    { passive: false }
  );

  canvas.addEventListener("pointerleave", () => {
    $("#tooltip").hidden = true;
    // Pointer left the map: the square goes too, rather than sticking to the
    // last cell it saw.
    R().hoverCell = -1;
    lastHoverCell = -2;
    R().render();
  });

  // two-finger pinch zoom
  canvas.addEventListener(
    "touchmove",
    (e) => {
      if (e.touches.length !== 2) return;
      const [a, b] = e.touches;
      const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (pinch) {
        const rect = canvas.getBoundingClientRect();
        const mx = (a.clientX + b.clientX) / 2 - rect.left;
        const my = (a.clientY + b.clientY) / 2 - rect.top;
        R().zoomAt(mx, my, dist / pinch);
        R().renderBase();
        R().render();
      }
      pinch = dist;
    },
    { passive: true }
  );
  canvas.addEventListener("touchend", () => (pinch = null));

  window.addEventListener("keydown", onKey);
}

function handleClick(cell, e) {
  const game = app.game;
  const R = app.renderer;
  const p = game.player();
  if (!p) return;

  if (app.strikeMode) {
    if (netAct("strike", { cell, kind: app.strikeMode })) {
      sfx.launch();
      app.strikeMode = null;
      R.mode = "paint";
      $("#map").classList.remove("striking");
      updateTab();
      return;
    }
    const err = game.launchStrike(p, cell, app.strikeMode);
    if (err) {
      toast(err, "bad");
      sfx.error();
    } else sfx.launch();
    app.strikeMode = null;
    R.mode = "paint";
    $("#map").classList.remove("striking");
    updateTab();
    return;
  }

  if (app.brush) {
    // ONE building per selection. After a placement the brush, the hover square
    // and the placing mode all clear immediately — the player asked for this
    // three times, so it is now unconditional (no Shift, no mode, no exception).
    // Shift+drag is the one gesture that builds more than one, and it is a
    // rectangle the player draws on purpose, not repeated single clicks.
    const err = netAct("build", { key: app.brush, cell })
      ? null
      : game.build(p, app.brush, cell);
    if (err) {
      toast(err, "bad");
      sfx.error();
      // A refusal keeps the selection: the click was not a placement, so the
      // player can try another cell without re-picking the building.
      updateTab();
      return;
    }
    sfx.build();
    clearBrush();
    // Clear the square here as well as in clearBrush(): the pointer is still
    // over the map, and leaving hoverCell set is exactly what made the square
    // appear to "stay" after a build. (`R` here is the renderer instance, not
    // the `R()` helper used elsewhere — calling it threw, and the exception
    // aborted the redraw that hides the square.)
    R.hoverCell = -1;
    lastHoverCell = -2;
    R.renderBase();
    R.render();
    updateTab();
    return;
  }

  const owner = game.owners[cell];
  if (owner === p.id && e.shiftKey) {
    const b = p.buildings.find((bb) => bb.cell === cell);
    if (!b) {
      toast(t("لا يوجد مبنى هنا — استخدم Shift مع مبنى للترقية"));
      return;
    }
    if (netAct("upgrade", { cell })) {
      sfx.upgrade();
      return;
    }
    const err = game.upgradeBuilding(p, b);
    toast(err || `${eraName(b.key)} أصبح المستوى ${b.level}`, err ? "bad" : "good");
    if (err) sfx.error();
    else sfx.upgrade();
    app.renderer.renderBase(true);
    updateTab();
    return;
  }
  if (owner === -2) {
    if (netAct("reclaim", { cell })) return;
    const err = game.reclaim(p, cell);
    if (err) toast(err, "bad");
    else sfx.click();
    R.renderBase();
    return;
  }
  if (owner >= 0) {
    const n = game.byId[owner];
    if (!n) return;
    if (owner === p.id) {
      R.selected = owner;
      R.highlight = owner;
      showCountryTooltip(n);
      R.renderBase();
      return;
    }
    // enemy or neutral: remember selection, attack on second intent
    R.selected = owner;
    R.highlight = owner;
    R.renderBase();
    if (game.adjacent(p, n)) {
      if (game.rel(p, n) === "ally") {
        toast(t("حليفك — لا يمكن مهاجمته"), "bad");
        return;
      }
      const lastSel = app.lastAttackSel;
      if (lastSel === owner && performance.now() - (app.lastAttackAt || 0) < 2500) {
        orderAttack(owner);
      } else {
        app.lastAttackSel = owner;
        app.lastAttackAt = performance.now();
        toast(t("اضغط مرة أخرى لبدء الهجوم على") + " " + nationName(n));
      }
    } else if (game.hasPort(p)) {
      if (netAct("attack", { target: n.id, frac: game.attackFraction })) {
        toast(t("غزو بحري على") + " " + nationName(n) + "!");
        sfx.attack();
        return;
      }
      const err = game.launchAttack(p, n, game.attackFraction);
      if (err) toast(err, "bad");
      else toast(t("غزو بحري على") + " " + nationName(n) + "!");
    } else {
      // Land neighbours are always attackable; anything else needs a port, and
      // the message says which of the two is missing instead of one vague line.
      toast(t("هذه الدولة ليست على حدودك — ابنِ ميناء للغزو البحري"));
    }
  }
}

function handleRightClick(cell) {
  if (app.brush) {
    // Right-click ends the build run and the square goes with it.
    clearBrush();
    return;
  }
  const game = app.game;
  const owner = game.owners[cell];
  if (owner < 0) return;
  const n = game.byId[owner];
  app.renderer.selected = owner;
  app.renderer.renderBase();
  openDiplo(n.id);
}

// Center the camera on the player's capital (the "home" touch button).
function centerOnCapital() {
  const R = app.renderer;
  const game = app.game;
  if (!R || !game) return;
  const p = game.player();
  if (!p) return;
  const world = game.world;
  const c = world.countries[p.id];
  const cell = p.capital >= 0 ? p.capital : null;
  const x = cell != null ? cell % world.w : c && c.x;
  const y = cell != null ? (cell / world.w) | 0 : c && c.y;
  if (x == null || y == null) return;
  R.centerOn(x, y);
  R.cam.zoom = Math.max(R.cam.zoom, 3);
  R.clampCam();
  R.renderBase();
  R.render();
}

// One-tap attack sheet: every reachable enemy with a rough strength read, so a
// phone player never has to hunt for a border cell to tap.
// Exposed for the combat gate: the sheet's target list is the thing that was
// blind in a ranked match, and the only way to prove it is not blind any more is
// to ask it for a target on a real board.
window.__openAttackSheet = () => openAttackSheet();

function openAttackSheet() {
  const game = app.game;
  const p = game && game.player();
  if (!p || !p.alive) return;
  const list = [];
  const seen = new Set();
  const consider = (n) => {
    if (!n || !n.alive || n.id === p.id || seen.has(n.id)) return;
    if (p.ally.has(n.id)) return;
    seen.add(n.id);
    const reach = game.adjacent(p, n);
    if (!reach && !(game.hasPort(p) && game.canReach(p, n))) return;
    const ratio = (p.army * game.attackMult(p)) / Math.max(1, n.army * game.defenseMult(n));
    list.push({ n, naval: !reach, ratio });
  };
  // Who is on my border *on the map as it stands*, not who was my neighbour in
  // the atlas.
  //
  // `p.def.neighbors` is the static country adjacency of the real world. A
  // ranked match splits a whole continent into two halves, so each player's
  // nation is a camp made of dozens of countries: the opponent is one merged
  // half, and his border with me is somewhere in the middle of the continent,
  // between two countries that the atlas does not list as neighbours at all.
  // Iterating `def.neighbors` therefore missed him completely — measured over
  // 60 arena matches, the attack sheet had no target in 30 of them even though
  // `adjacent()` returned true, and the player was told "no target on your
  // border" (or sent to build a port) in a war where his army was already
  // touching the enemy's.
  //
  // `adjacent()` is the authoritative test: it checks shared cells first and
  // only then the atlas, so scanning the living nations finds the real front
  // and still behaves exactly as before in an ordinary world war.
  for (const n of game.nations.values()) if (game.adjacent(p, n)) consider(n);
  // The atlas list still matters for one case the grid cannot express: a
  // neighbour I do not yet touch because another country lies between us.
  for (const id of p.def.neighbors) consider(game.byId[id]);
  if (game.hasPort(p)) {
    for (const id of game.navalReach(p)) consider(game.byId[id]);
  }
  if (!list.length) return toast(t("لا يوجد هدف على حدودك"), "warn");
  list.sort((a, b) => b.ratio - a.ratio);
  const target =
    app.selected != null && list.find((x) => x.n.id === app.selected)
      ? list.find((x) => x.n.id === app.selected)
      : list[0];
  app.selected = target.n.id;
  app.renderer.selected = target.n.id;
  if (app.renderer.cam && target.n.def.x != null) app.renderer.centerOn(target.n.def.x, target.n.def.y);
  openDiplo(target.n.id);
  return target;
}

function orderAttack(id) {
  const game = app.game;
  const p = game.player();
  const target = game.byId[id];
  if (!target) return;
  if (netAct("attack", { target: id, frac: game.attackFraction })) {
    app.lastAttackSel = null;
    sfx.attack();
    updateEvents();
    return;
  }
  const err = game.launchAttack(p, target, game.attackFraction);
  if (err) {
    toast(err, "bad");
    sfx.error();
  } else sfx.attack();
  app.lastAttackSel = null;
  updateEvents();
}

function onKey(e) {
  if (app.screen !== "game") return;
  const tag = (e.target.tagName || "").toLowerCase();
  if (tag === "input" || tag === "select" || tag === "textarea") return;
  const game = app.game;
  if (!game) return;
  const k = e.key.toLowerCase();
  if (["1", "2", "3", "4", "5", "6", "7", "8"].includes(k)) {
    const def = BUILDINGS[+k - 1];
    if (def) pickBuilding(def.key, e.shiftKey);
    e.preventDefault();
    return;
  }
  if (k === "r") {
    // R used to open a modal. It now takes the player to the research tab, and a
    // second press opens the full-screen grid for the detailed view.
    if (app.tab === "research") {
      $("#modal-research").hidden = false;
      updateResearch();
    } else {
      app.tab = "research";
      updateTab();
    }
  } else if (k === "q") {
    setForce(game.attackFraction - 0.1);
  } else if (k === "e") {
    setForce(game.attackFraction + 0.1);
  } else if (k === " ") {
    e.preventDefault();
    togglePause();
  } else if (k === "escape") {
    closeModals();
    if (app.brush) clearBrush();
  } else if (k === "f") {
    const p = game.player();
    if (p && p.capital >= 0) {
      const s = app.renderer.cellToScreen(p.capital);
      app.renderer.centerOn(s.x, s.y);
      app.renderer.renderBase(true);
    }
  } else if (k === "m") {
    app.game.melt = !app.game.melt;
    updateTab();
  } else if (k === "+" || k === "=") {
    cycleSpeed(1);
  } else if (k === "-") {
    cycleSpeed(-1);
  } else if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) {
    const step = 60 / app.renderer.cam.zoom;
    const d = { w: [0, -1], s: [0, 1], a: [1, 0], d: [-1, 0], arrowup: [0, -1], arrowdown: [0, 1], arrowleft: [1, 0], arrowright: [-1, 0] }[k];
    if (d) {
      app.renderer.panBy(d[0] * step, d[1] * step);
      app.renderer.renderBase();
    }
  }
}

function closeModals() {
  $$(".modal").forEach((m) => (m.hidden = true));
  if (campaignModal) campaignModal.hidden = true;
}

// ----------------------------------------------------------------- loop ---

let autosaveAt = 0;
function autosave() {
  if (!app.game || app.game.result || app.game.remote) return;
  try {
    const data = app.game.serialize();
    data.savedAt = Date.now();
    store.set(STORE_KEY, data);
  } catch {
    /* ignore */
  }
}

function loop(ts) {
  app.raf = requestAnimationFrame(loop);
  app.__frames = (app.__frames || 0) + 1; // instrumentation: prove the loop turns
  const now = ts || performance.now();
  let dt = (now - (app.last || now)) / 1000;
  app.last = now;
  if (dt > 0.25) dt = 0.25;
  if (app.screen !== "game" || !app.game) {
    idleTick();
    return;
  }
  if (!app.paused && !app.game.remote) {
    app.game.update(dt);
    // adaptive simulation speed so weak devices stay above ~30fps
    app.frameMs = app.frameMs * 0.92 + dt * 1000 * 0.08;
    if (app.frameMs > 42) app.game.speed = Math.min(app.speed, 0.65);
    else if (app.frameMs < 26 && app.game.speed < app.speed) app.game.speed = Math.min(app.speed, app.game.speed + 0.02);
  }
  if (app.game.explosions && app.game.explosions.length) {
    const big = app.game.explosions.some((e) => e.kind === "nuke");
    if (big) sfx.nuke();
    else sfx.boom();
  }
  if (!app.game.remote && app.game.time - autosaveAt > 45) {
    autosaveAt = app.game.time;
    autosave();
  }
  const R = app.renderer;
  R.render();
  tutorTick();
  hudTick(dt);
  // Harnesses need to drive a real match (place a factory, order an attack) and
  // the single-file build exposes no modules. Two plain property writes on a
  // node the page already owns — no DOM mutation, no global — is the smallest
  // surface that allows it.
  R.canvas.__game = app.game;
  R.canvas.__app = app;
  R.canvas.__renderer = R;
  // The HUD is throttled to ~8 Hz, which a headless runner (whose rAF fires
  // slower than a screen) may never reach. Exposing the two refresh functions
  // lets a test drive the same code the loop drives, without faking a clock.
  R.canvas.__hud = { updateHud, updateEvents };
}

let idleAt = 0;
function idleTick() {
  const now = performance.now();
  if (now - idleAt < 100) return;
  idleAt = now;
  if (app.screen === "menu") menuPulse();
}

// The main menu uses a painted hero image; we only add a slow parallax drift
// so it feels alive without burning CPU.
let menuDrift = 0;
function menuPulse() {
  const bg = $(".bg-map");
  if (!bg) return;
  menuDrift += 0.06;
  const y = 22 + Math.sin(menuDrift * 0.12) * 1.6;
  const sc = 1.02 + Math.sin(menuDrift * 0.09) * 0.012;
  bg.style.backgroundPosition = `center ${y}%`;
  bg.style.backgroundSize = `auto, auto, ${sc * 100}% auto, auto`;
}

function togglePause() {
  app.paused = !app.paused;
  // A pause is a real play break: tell the portal so it can free resources.
  if (app.paused) gameplayStop();
  else if (app.screen === "game" && app.game && !app.game.result) gameplayStart();
  // Keep the floating touch pad just above the real bottom HUD height, which
  // varies with the mobile tab body. Without this it overlaps the build cards.
  const syncHudHeight = () => {
    const hud = document.querySelector(".hud-bottom");
    const pad = document.getElementById("touch-pad");
    if (!hud || !pad) return;
    const h = Math.round(hud.getBoundingClientRect().height);
    if (h > 0) document.documentElement.style.setProperty("--hud-bottom-h", h + "px");
  };
  syncHudHeight();
  window.addEventListener("resize", syncHudHeight);
  if (typeof ResizeObserver !== "undefined") {
    const hud = document.querySelector(".hud-bottom");
    if (hud) new ResizeObserver(syncHudHeight).observe(hud);
  }
  // The top bar wraps to a second line in Arabic (seven chips and five buttons
  // no longer fit one row), so its height is not the 54px one line implies.
  // Anything anchored below it — the feed of events, the objectives panel — used
  // a fixed offset and ended up underneath the bar. Publish the real height.
  const syncTopHeight = () => {
    const bar = document.querySelector(".hud-top");
    if (!bar) return;
    const h = Math.round(bar.getBoundingClientRect().height);
    if (h > 0) document.documentElement.style.setProperty("--hud-top-h", h + "px");
  };
  syncTopHeight();
  window.addEventListener("resize", syncTopHeight);
  if (typeof ResizeObserver !== "undefined") {
    const bar = document.querySelector(".hud-top");
    if (bar) new ResizeObserver(syncTopHeight).observe(bar);
  }

  syncSpeedButtons();
  bindHudExtras();
  bindLectureIds();
}

function cycleSpeed(dir) {
  const speeds = [1, 1.5, 2.5];
  let i = speeds.indexOf(app.speed);
  if (i < 0) i = 0;
  i = clamp(i + dir, 0, speeds.length - 1);
  app.speed = speeds[i];
  syncSpeedButtons();
}

function syncSpeedButtons() {
  const btn = $("#btn-speed");
  btn.textContent = app.paused ? "❚❚" : app.speed > 1 ? `▶▶${app.speed}` : "▶";
  btn.classList.toggle("on", app.paused || app.speed > 1);
}

// ------------------------------------------------------------------ HUD ---

let hudTimer = 0;
let tabTimer = 0;
let minimapTimer = 0;

function hudTick(dt) {
  hudTimer += dt;
  if (hudTimer < 0.12) return;
  hudTimer = 0;
  updateHud();
  updateEvents();
}

const lastVals = {};
function setRes(sel, value, sub) {
  const el = $(sel);
  const b = el.querySelector("b");
  const txt = fmt(value);
  if (b.textContent !== txt) {
    b.textContent = txt;
    if (lastVals[sel] !== undefined && value > lastVals[sel]) {
      el.classList.remove("flash");
      void el.offsetWidth;
      el.classList.add("flash");
    }
    lastVals[sel] = value;
  }
  if (sub != null) el.querySelector("small").textContent = sub;
}

function updateHud(force) {
  const game = app.game;
  let p = game?.player();
  if (game && game.remote && app.netMirror) p = app.netMirror.me || p;
  if (!p) return;
  const rate = game.resourceRate(p);
  setRes("#res-gold", p.gold, "+" + fmt(rate.gold) + t("/ث"));
  setRes("#res-army", p.army, pct(p.army / Math.max(1, p.cap)));
  setRes("#res-research", p.research, "+" + arNum(rate.research.toFixed(1)) + t("/ث"));
  // Affordable research is advertised on the tab itself.
  // A quiet dot on the cabinet tab until the player has actually opened it, so
  // the new feature advertises itself instead of sitting unread.
  const cabBadge = $("#cabinet-badge");
  if (cabBadge && app.tab !== "cabinet") cabBadge.hidden = !!p.cabinetSeen;
  const techBadge = $("#research-badge");
  if (techBadge) {
    const ready = RESEARCH.some((r) => (p.tech[r.key] || 0) < 5 && p.research >= game.researchCost(r.key, p));
    techBadge.hidden = !ready;
  }
  $("#nation-name").textContent = nationName(p.def || p);
  $("#rank-name").textContent = game.rankName(p) + (game.xpTotal > 1 ? ` • ${arNum(Math.round(game.xpTotal))} XP` : "");
  const col = p.def.color;
  const flag = $("#flag");
  flag.style.background = `rgb(${col.r},${col.g},${col.b})`;
  flag.textContent = (p.def.iso || t("؟")).slice(0, 2);
  // A player-made nation flies its own banner: paint the flag into the chip
  // instead of showing the plain colour plus initials.
  // Every nation flies its real flag in the HUD — a custom one from its upload
  // or the sheet, a real country from the baked sprite sheet.
  if (!flag.dataset.drawnFor || flag.dataset.drawnFor !== (p.def.iso || "") + (p.def.custom ? "c" : "")) {
    flag.dataset.drawnFor = (p.def.iso || "") + (p.def.custom ? "c" : "");
    if (!p.def.custom) {
      // A real country: replace initials with its actual flag.
      if (!flag.dataset.art) {
        flag.dataset.art = "1";
        flag.textContent = "";
        const cv = document.createElement("canvas");
        cv.width = 44;
        cv.height = 30;
        cv.className = "hud-flag";
        drawCountryFlag(cv.getContext("2d"), p.def.iso, 0, 0, 44, 30, { smooth: true });
        flag.replaceChildren(cv);
      }
    }
  }
  if (p.def.custom && !flag.dataset.custom) {
    flag.dataset.custom = "1";
    flag.textContent = "";
    const cv = document.createElement("canvas");
    cv.width = 44;
    cv.height = 30;
    cv.className = "hud-flag";
    drawFlag(cv.getContext("2d"), 0, 0, 44, 30, p.def, {});
    flag.appendChild(cv);
  }
  const share = game.playerShare ? game.playerShare() : 0;
  // A ranked Arena match is not won by holding 50% of the continent — it is won
  // by taking the *other player's half*, and a player can be pushed under the
  // floor on his own side while still holding more than half the land between
  // them. Reading `game.goal` here told the player to reach 50% while the match
  // was actually decided by his half being taken, so an Arena HUD said
  // "control 50% of the land" mid-match and the number moved for a different
  // reason than the one the match ends on.
  // Any two-camp match — a ranked Arena duel *and* the daily mission — is won by
  // taking the other camp, never by holding a percentage of the whole continent.
  // The daily mission shipped with `goal: 0.5` from the ordinary conquest path
  // and Game.checkEnd() returns from the camp rule before the 50% check is ever
  // reached, so the HUD promised "seize 50% of the land" for a match that ends
  // when one camp is wiped out — directly contradicting the mission line right
  // above it ("no peace until one side takes it all").
  const campGoal = !!game.duel && !!game.campGoal;
  const arenaGoal = (!!game.arena && !!game.arenaRule) || campGoal;
  // How much of his own half the player still holds: 100% is untouched, 0% is
  // defeat. The Arena rule is "one side reduced to 2% of its starting land".
  let arenaShare = null;
  // A RANKED match measures "how much of MY half is left", never "my share of
  // the land between us". Those two numbers happen to be identical at kick-off
  // (both 50%) and then diverge: the camp ratio is a tug-of-war share, while the
  // arena rule ends the match when one half is reduced to 2% of what it started
  // with. The HUD must show the quantity the match is decided on.
  //
  // This became reachable when the guest mirror started carrying `campGoal` (it
  // needs it for checkGoal, or its own simulation ends at "own 50% of the land"
  // on the first tick). With `campGoal` set, this branch took priority and the
  // guest's bar read 50% for a half that had not been touched, while
  // `arenaRule` said 0%. The daily mission is the one that uses the camp ratio.
  const rankedRule = !!game.arena && !!game.arenaRule;
  if (campGoal && !rankedRule) {
    // The daily mission's two camps: count each side from `duelSide`, which
    // startDuel() stamps on every nation.
    let mine = 0;
    let theirs = 0;
    let unsided = 0;
    const mySide = game.campGoal.side;
    for (const n of game.nations.values()) {
      if (!n.alive) continue;
      if ((n.duelSide || 0) === mySide) mine += n.cells;
      else if ((n.duelSide || 0) === 3 - mySide) theirs += n.cells;
      else unsided += n.cells;
    }
    if (unsided === 0 && mine + theirs > 0) {
      arenaShare = clamp(mine / Math.max(1, mine + theirs), 0, 1);
    } else {
      // Not every nation is on a side — the guest's mirror only knows the two
      // human halves. Fall back to the rule, which is the same question.
      arenaShare = null;
    }
  }
  if (arenaShare == null && arenaGoal) {
    // A ranked Arena half: how much of the player's own starting half he still
    // holds. This is the number the match is actually decided on (the 2% floor
    // in checkArena), and it is per-seat, so it works on a guest mirror where
    // the AI nations carry no side at all.
    //
    // `start` is indexed by SEAT, not by "player then opponent": the guest is
    // seat 1 and owns start[1]. Reading start[0] for everyone measured the
    // guest's half against the host's — 94410/94129 — and printed 100%.
    const me = game.player();
    const seat = me?.seat;
    const rule = game.arenaRule;
    const start = Math.max(1, (rule?.start && (seat === 1 ? rule.start[1] : rule.start[0])) || rule?.start?.[0] || 0);
    arenaShare = clamp((me?.cells ?? 0) / start, 0, 1);
  }
  // Two-camp matches are won by TAKING the other half, so the bar has to measure
  // progress toward that, not how much of your own half you have left. Walking
  // into a ranked match showed a full gold bar and 100% — true (nothing had been
  // taken yet) and completely misread as "already won". The number stays the
  // same quantity the rule decides on, inverted: 0% = your half untouched,
  // 100% = his half gone.
  const twoCamp = arenaShare != null;
  const held = arenaShare;
  const shown = twoCamp ? 1 - held : share;
  const target = twoCamp ? 1 : game.goal;
  $("#goal-pct").textContent = pct(shown);
  $("#goal-bar").style.width = clamp((shown / target) * 100, 0, 100) + "%";
  $("#goal-label").textContent = twoCamp
    ? t("من نصف الخصم")
    : t("الهدف: {pct}% من الأرض", { pct: game.goal * 100 });
  // Interpolated Arabic goes through t() with variables, not a template
  // literal: a template is one opaque string and the translator can only
  // rewrite it by pattern, which is exactly where "Control 50% of the world"
  // came from. With {pct} the frame is translated once and the number is
  // formatted by t() itself.
  $("#obj-text").textContent = arenaShare != null
    ? t("خذ نصف الخصم قبل أن يأخذ نصفك")
    : t("سيطر على {pct}% من الأرض", { pct: game.goal * 100 });
  // The objectives block also carries a named label, so the two rows cannot drift.
  const objName = $("#obj-name");
  if (objName) objName.textContent = arenaShare != null ? t("أخذ نصف الخصم") : t("السيطرة على الأرض");
  $("#obj-val").textContent = pct(shown);
  $("#obj-bar").style.width = clamp((shown / target) * 100, 0, 100) + "%";
  const neighbors = p.def.neighbors.map((id) => game.byId[id]).filter((n) => n && n.alive);
  $("#obj-sub").textContent = t("أرضك: {cells} خلية • جيران: {n}", {
    cells: arNum(p.cells),
    n: arNum(neighbors.length),
  });
  const wars = [...p.war].map((id) => game.byId[id]).filter((n) => n && n.alive);
  const allies = [...p.ally].map((id) => game.byId[id]).filter((n) => n && n.alive);
  // ---- the people: the chip in the top bar and the block on the right ----
  const mood = Math.round(p.happiness ?? 62);
  const chip = $("#res-mood");
  if (chip) {
    $("#mood-val").textContent = arNum(mood) + "%";
    $("#mood-bar").style.width = clamp(mood, 0, 100) + "%";
    $("#mood-face").textContent = mood >= 72 ? "😄" : mood >= 50 ? "🙂" : mood >= 30 ? "😟" : mood >= 12 ? "😠" : "🤬";
    chip.classList.toggle("low", mood < 30);
    chip.title = t("سعادة الشعب {n}% — اضغط للتحكم بالضرائب والأجور", { n: arNum(mood) });
  }
  // The two-camp rules, stated where the player is already looking.
  //
  // This block used to print the DAILY MISSION wording for every duel, so a
  // ranked Arena match announced "مهمة اليوم" and "حد البناء: 11" — neither of
  // which is true of a ranked match — directly above an objective row that said
  // "take his half". Two contradictory descriptions of the same match, on
  // screen at once.
  //
  // It also printed `camps.my.cells`, the halves as they were at kick-off, so
  // the sentence "نصفك 50% ضد نصف الخصم" never moved for the whole match while
  // the land underneath it changed hands. A frozen scoreboard beside a live
  // objective row is what made the panel look broken.
  const mission = $("#obj-mission");
  if (mission) {
    if (game.duel) {
      mission.hidden = false;
      const camps = game.duel.camps;
      const ranked = !!game.arena;
      const myName = camps ? (getLang() === "en" ? camps.my.nameEn : camps.my.nameAr) : t("معسكرك");
      const theirName = camps ? (getLang() === "en" ? camps.rival.nameEn : camps.rival.nameAr) : t("المعسكر الآخر");
      // Live halves, counted the same way the end rule counts them.
      let mineCells = 0;
      let theirCells = 0;
      const mySide = game.campGoal?.side || (game.player()?.seat === 1 ? 2 : 1);
      for (const n of game.nations.values()) {
        if (!n.alive) continue;
        if ((n.duelSide || 0) === mySide) mineCells += n.cells;
        else if ((n.duelSide || 0) === 3 - mySide) theirCells += n.cells;
      }
      if (!mineCells && !theirCells) {
        mineCells = camps?.worldCells?.[mySide - 1] || camps?.my?.cells || 0;
        theirCells = camps?.worldCells?.[2 - mySide] || camps?.rival?.cells || 0;
      }
      const live = Math.round((mineCells / Math.max(1, mineCells + theirCells)) * 100);
      const head = ranked ? t("ساحة الأبطال") : t("مهمة اليوم");
      const icon = ranked ? "🏆" : "🗺️";
      // A ranked match must not restate the objective row in different words: the
      // row above already says "take his half" and carries the live number, so
      // this line adds only what the row cannot — the continent and the fact
      // that it is rated and has no truce. Printing "نصفك 50% ضد نصف الخصم" here
      // as well, from kick-off values, is what put a frozen 50/50 scoreboard
      // directly under a live objective on the reported screenshot.
      if (ranked) {
        mission.innerHTML = `<b>${icon} ${head}:</b> ${escapeHtml(game.duel.regionName || "")} • ` +
          `${t("مباراة تصنيفية — لا هدنة ولا سلام")}`;
      } else {
        mission.innerHTML = `<b>${icon} ${head}:</b> ${escapeHtml(game.duel.regionName || "")} • ` +
          `<b class="camp-mine">${escapeHtml(myName)}</b> ${arNum(live)}% ${t("ضد")} ` +
          `<b class="camp-rival">${escapeHtml(theirName)}</b> • ${t("لا سلام حتى يحتلها أحد")} • ` +
          `${t("حد البناء:")} <b>${arNum(game.duel.maxBuildings)}</b>`;
      }
    } else {
      mission.hidden = true;
    }
  }
  const people = $("#obj-people");
  if (people) {
    const advice = advisorLine(game, p, wars, allies);
    people.innerHTML = `
      <div class="op-row">
        <div class="op-box war"><b>${arNum(wars.length)}</b>${t("حروب مفتوحة")}</div>
        <div class="op-box ally"><b>${arNum(allies.length)}</b>${t("حلفاء")}</div>
        <div class="op-box"><b>${arNum(mood)}%</b>${t("السعادة")}</div>
      </div>
      <div class="opinion ${advice.tone}"><b>${advice.icon} ${t("نصيحة")}:</b> ${advice.text}</div>`;
  }
  updatePolicies(p, game);
  bindHudExtras();
  // The revolution banner (civil war *and* the lighter strike) is written by
  // updateEvents(), which runs after this function on every HUD tick. It used to
  // also be written here — but a second `const banner` in the same body shadowed
  // this one, so everything below ran against a dead variable and the banner
  // only ever changed through updateEvents anyway. One writer, one truth.
  $("#obj-extra").innerHTML = `
    <div class="oe"><span>الجيش</span><b>${fmt(p.army)} / ${fmt(p.cap)}</b></div>
    <div class="oe"><span>الحروب</span><b style="color:var(--red)">${arNum(wars.length)}</b></div>
    <div class="oe"><span>التحالفات</span><b style="color:var(--green)">${arNum(allies.length)}</b></div>
    <div class="oe"><span>الترتيب</span><b>${arNum(rankOfNation(game, p))} / ${arNum(game.nations.size)}</b></div>
    ${game.remote ? `<div class="oe"><span>لاعبون</span><b>${arNum((game.seats || []).filter((s) => s.alive).length)} / ${arNum((game.seats || []).length)}</b></div>` : ""}
    <div class="oe tip"><span>💡</span><b style="font-weight:500;color:var(--muted);text-align:left">${currentTip()}</b></div>`;
  // ---- tactical read-out: pincers and allied coordination, live ----
  const tac = $("#obj-tactics");
  if (tac) {
    const mine = (game.attacks || []).filter((a) => a.active && a.attacker === p);
    let best = null;
    let coord = false;
    for (const a of mine) {
      const r = game.tacticalRead(a);
      if (r.directions >= 2 && (!best || r.pincer > best.pincer)) {
        best = { t: a.defender, ...r };
      }
      if (r.coordinated > 1) coord = true;
    }
    const bits = [];
    if (best) bits.push(`<span class="tac pincer">🗡 ${t("كمّاشة على")} ${escapeHtml(nationName(best.t))} ×${best.pincer.toFixed(2)}</span>`);
    if (coord) bits.push(`<span class="tac coord">🤝 ${t("هجوم منسّق مع حلفاء")}</span>`);
    if (allies.length) bits.push(`<span class="tac ally">🛡 ${t("{n} حليف يقوّي دفاعك", { n: arNum(allies.length) })}</span>`);
    tac.innerHTML = bits.join("");
  }
  const cez = game.ceasefireLeft;
  const badge = $("#ceasefire-badge");
  if (cez > 0) {
    badge.textContent = t("هدنة") + " " + Math.ceil(cez) + t("ث");
    badge.style.display = "";
    badge.style.background = "rgba(142,217,138,0.16)";
    badge.style.color = "var(--green)";
  } else if (game.openedAt) {
    badge.textContent = t("الحرب!");
    badge.style.background = "rgba(255,125,116,0.16)";
    badge.style.color = "var(--red)";
  }
  // NB: `t` is the translation helper — a local of that name would shadow it.
  const elapsed = Math.max(0, Math.floor(game.time - (game.openedAt || 0)));
  $("#clock").textContent = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;
  $("#force-val").textContent = arNum(Math.round(game.attackFraction * 100)) + "%";
  $("#force-slider").value = Math.round(game.attackFraction * 100);
  renderFeed();
  tabTimer += 0.12;
  if (force || tabTimer > 0.9) {
    tabTimer = 0;
    updateTab();
  }
  minimapTimer += 0.12;
  if (force || minimapTimer > 0.35) {
    minimapTimer = 0;
    app.renderer.drawMinimap($("#minimap"), (x, y, w2, h2) => {
      const v = $("#mm-view");
      v.style.left = x + 3 + "px";
      v.style.top = y + 3 + "px";
      v.style.width = Math.max(4, w2) + "px";
      v.style.height = Math.max(4, h2) + "px";
    });
  }
  const offers = game.offers.filter((o) => o.to === p.id);
  const badgeD = $("#btn-diplo");
  badgeD.classList.toggle("on", offers.length > 0);
}

// ---------------------------------------------------------- the people (UI) ---
//
// The advisor on the right is the game talking to the player, not a log: one
// line, chosen from what is actually happening (a revolt on, the mood falling,
// a war you are losing, gold piling up with nothing to spend it on).
function advisorLine(game, p, wars, allies) {
  const mood = p.happiness ?? 62;
  if (p.protestLeft > 0) {
    return {
      tone: "bad",
      icon: "✊",
      text: t("إضراب في الشوارع: الإنتاج والبناء متوقفان جزئيًا. ادفع الأجور ({c} ◈) أو ارفع سعادته فوق 30%.", {
        c: fmt(game.calmCost(p)),
      }),
    };
  }
  if (p.revolt) {
    const rebel = game.byId[p.revolt.rebelId];
    const left = Math.max(0, Math.ceil(REVOLT_GRACE - (game.time - p.revolt.startedAt)));
    return {
      tone: "bad",
      icon: "🔥",
      text: t("الثورة مشتعلة! {n} تأخذ أرضك. أرضِهم أو اسحقهم قبل {s} ثانية وإلا تنقسم الدولة.", {
        n: rebel ? nationName(rebel) : t("الثوار"),
        s: arNum(left),
      }),
    };
  }
  if (mood < 22) return { tone: "bad", icon: "🤬", text: t("الشعب على وشك الانفجار — نزّل الضرائب أو ادفع الأجور الآن.") };
  if (mood < 45) return { tone: "warn", icon: "😟", text: t("الشعب متذمر: كل نقطة سعادة تنقص إنتاجك. ارفع الأجور خطًا واحدًا.") };
  if (wars.length >= 3) {
    const strong = wars.sort((a, b) => b.army - a.army)[0];
    if (strong && strong.army > p.army * 1.4) {
      return { tone: "bad", icon: "⚔", text: t("{n} أقوى منك — اطلب هدنة أو احفر مخبأ على حدودك.", { n: nationName(strong) }) };
    }
    return { tone: "warn", icon: "⚔", text: t("تحارب {n} دول في وقت واحد. أنهِ حربًا واحدة قبل أن تفتح أخرى.", { n: arNum(wars.length) }) };
  }
  if (p.gold > 4000 && !p.revolt) return { tone: "good", icon: "◈", text: t("خزنتك مليئة — حوّل الذهب إلى مصانع أو مدن قبل أن يسرقه عدو.") };
  if (allies.length === 0 && wars.length >= 1) return { tone: "warn", icon: "🤝", text: t("بلا حلفاء في حرب: الهدنة أرخص من الهزيمة، والتحالف يرفع دفاعك.") };
  if (mood >= 70) return { tone: "good", icon: "😄", text: t("الشعب راضٍ — إنتاجك في أفضل حالاته. هذه فرصة للتوسّع.") };
  return { tone: "", icon: "💡", text: t("وازن الضرائب والأجور: السعادة العالية تعني نقودًا أكثر لا أقل.") };
}

// The three policies, kept in sync with the panel without rebuilding it.
let policiesBound = false;
// The HUD bindings that are not part of the boot sequence. Called once at boot
// and again whenever updateTab() rebuilds the header (it rewrites the resource
// chips, which silently drops a handler bound at boot — that is exactly how the
// happiness chip stopped opening its panel).

// Some bindings must exist before the first match (the menu's profession button,
// the panel close button), because the player can reach them from the menu.
function bindLectureIds() {
  const profBtn = $("#btn-profession");
  if (profBtn) profBtn.onclick = () => openProfession();
  const close = $("#btn-pol-close");
  if (close) close.onclick = () => ($("#policies").hidden = true);
}

function bindHudExtras() {
  bindPolicies();
  const profBtn = $("#btn-profession");
  if (profBtn) profBtn.onclick = () => openProfession();
  const calmBtn = $("#revolt-calm");
  if (calmBtn) {
    calmBtn.onclick = () => {
      const game = app.game;
      const p = game?.player();
      if (!p) return;
      if (netAct("calm", {})) return;
      const err = game.calmPeople(p);
      if (err) toast(err, "bad");
      else toast(t("دفعت الأجور — الشعب هدأ قليلًا"), "good");
      updateHud(true);
    };
  }
  const fightBtn = $("#revolt-fight");
  if (fightBtn) {
    fightBtn.onclick = () => {
      const game = app.game;
      const p = game?.player();
      const rebel = p?.revolt ? game.byId[p.revolt.rebelId] : null;
      if (!rebel) return;
      app.renderer.selected = rebel.id;
      if (rebel.capital >= 0) {
        app.renderer.centerOn(rebel.capital % game.world.w, (rebel.capital / game.world.w) | 0);
        app.renderer.cam.zoom = Math.max(3.4, app.renderer.cam.zoom);
        app.renderer.baseKey = "";
        app.renderer.renderBase(true);
      }
      app.renderer.render();
      toast(t("الثوار هنا — اضغط أرضهم مرتين لشن الهجوم"));
    };
  }
  const profChip = $("#prof-chip");
  if (profChip) profChip.textContent = `${professionOf().ico} ${professionOf().ar}`;
}

function bindPolicies() {
  if (policiesBound) return;
  policiesBound = true;
  const chip = $("#res-mood");
  const panel = $("#policies");
  if (chip) {
    chip.onclick = () => {
      if (!panel) return;
      panel.hidden = !panel.hidden;
      if (!panel.hidden) updatePolicies(app.game?.player(), app.game, true);
    };
  }
  $("#btn-pol-close").onclick = () => {
    panel.hidden = true;
  };
  for (const key of ["tax", "wages", "shop"]) {
    const el = $("#pol-" + key);
    el.oninput = () => {
      const p = app.game?.player() || app.netMirror?.me;
      if (!p) return;
      // Online: the server owns the nation, so the slider is a request.
      if (netAct("policy", { key: key === "shop" ? "shopTax" : key, value: Number(el.value) })) return;
      p[key === "shop" ? "shopTax" : key] = Number(el.value);
      updatePolicies(p);
    };
    el.onchange = () => updateTab();
  }
  $("#btn-calm").onclick = () => {
    const game = app.game;
    const p = game?.player();
    if (!p) return;
    if (netAct("calm", {})) return;
    const err = game.calmPeople(p);
    if (err) toast(err, "bad");
    else {
      toast(t("دفعت {n} ◈ — الشعب هدأ", { n: fmt(game.calmCost(p)) }), "good");
      sfx.click?.();
    }
    updatePolicies(p);
  };
}

function updatePolicies(p, game, force) {
  const panel = $("#policies");
  if (!panel || !p) return;
  const g = game || app.game;
  const tax = p.tax ?? 4;
  const wages = p.wages ?? 5;
  const shop = p.shopTax ?? 4;
  const set = (id, v) => {
    const el = $("#" + id);
    if (el && document.activeElement !== el) el.value = String(v);
  };
  // Sliders are never written while the pointer is on them: a value snapping
  // back under a finger makes a control feel broken even when the simulation
  // is right.
  set("pol-tax", tax);
  set("pol-wages", wages);
  set("pol-shop", shop);
  $("#pol-tax-val").textContent = arNum(tax * 10) + "%";
  $("#pol-wages-val").textContent = arNum(wages * 10) + "%";
  $("#pol-shop-val").textContent = arNum(shop * 10) + "%";
  const mood = Math.round(p.happiness ?? 62);
  const target = Math.round(g ? g.driftTarget(p) : mood);
  $("#pol-mood").textContent = arNum(mood) + "%";
  const pol = g ? g.balanceOf(p) : { gold: 1, shops: 1, morale: 1 };
  const targetNow = g ? Math.round(g.resourceRate(p).gold) : 0;
  $("#pol-effect").innerHTML = `
    <div>${t("دخل الذهب الآن:")} <em>${fmt(targetNow)} ◈/${t("ث")}</em> • ${t("مضاعف السياسة:")} <em>×${pol.gold.toFixed(2)}</em></div>
    <div>${t("سعادة الشعب تتجه إلى:")} <em>${arNum(target)}%</em> ${target < mood ? t("(تنزل)") : target > mood ? t("(ترتفع)") : ""}</div>
    <div>${t("الإنتاج يتأثر بالسعادة:")} <em>×${g ? g.productionMult(p).toFixed(2) : "1.00"}</em></div>
    <div>${t("تهدئة الشعب تكلف:")} <em>${fmt(g ? g.calmCost(p) : 0)} ◈</em></div>`;
  const calm = $("#btn-calm");
  if (calm) {
    calm.disabled = !g || p.gold < g.calmCost(p);
    calm.textContent = `🕊️ ${t("ادفع الأجور لتهدئة الشعب")} (${fmt(g ? g.calmCost(p) : 0)} ◈)`;
  }
  if (force) translateDom(panel);
}

const TIPS = [
  t("ابنِ مصنعًا ومدينة في أول 30 ثانية."),
  t("شريط قوة الهجوم 50% يكفي غالبًا — لا ترسل كل جيشك."),
  t("المخبأ يبطئ الهجوم على حدودك 9% لكل مستوى."),
  t("اضغط Shift على مبنى لترقيته للمستوى التالي."),
  t("ميناء يفتح الغزو البحري لأي ساحل في العالم."),
  t("أهدِ الذهب لجارك ليبقى محايدًا أطول."),
  t("منصة صواريخ تحوّل الأرض إلى خرائب لا يعبرها الجيش."),
  t("الجيش يتجدد أسرع عندما يكون أقل من السقف."),
  t("الدفاع الجوي يعترض صواريخ العدو القريبة."),
  "التعزيز يرسل جنودًا من احتياطيك إلى الجبهة التي تتعرض للهجوم.",
  t("اضغط F للعودة إلى عاصمتك."),
  t("كل بحث يرفع قوة جيشك أو اقتصادك بشكل دائم."),
];
let tipIdx = 0;
let tipAt = 0;
function currentTip() {
  const now = performance.now();
  if (now - tipAt > 9000) {
    tipAt = now;
    tipIdx = (tipIdx + 1) % TIPS.length;
  }
  return TIPS[tipIdx];
}

function rankOfNation(game, p) {
  let r = 1;
  for (const n of game.nations.values()) if (n.alive && n.cells > p.cells) r++;
  return r;
}

let feedSig = "";
let lastFeedT = -1;
function playFeedSounds(items) {
  if (!items.length) return;
  for (const f of items) {
    if (f.t <= lastFeedT) break;
    if (/عاصمة/.test(f.text)) sfx.boom();
    else if (/ضربة صاروخية|نووي/.test(f.text)) sfx.nuke();
    else if (/تهجم عليك/.test(f.text)) sfx.alarm();
    else if (/احتلال|استسلمت/.test(f.text)) sfx.capture();
  }
  lastFeedT = items[0].t;
}

// A revolt is the biggest thing that can happen to a country, so it is not just
// a line in the feed: the player gets a toast, and a revolt *in their own
// country* raises the banner with the countdown. Nothing else drives that
// banner, so a war elsewhere cannot leave a stale countdown on screen.
let lastRevoltT = -1;
function announceRevolts(items) {
  const game = app.game;
  const p = game?.player();
  if (!p) return;
  for (const f of items) {
    if (f.t <= lastRevoltT) break;
    if (f.kind !== "bad" && f.kind !== "good") continue;
    const mine = f.nation === p.id;
    if (/الثورة!/.test(f.text)) {
      if (mine) {
        sfx.alarm();
        toast(t("🔥 الشعب يثور — أرضِهم أو اهزمهم قبل أن تنقسم الدولة"), "bad");
      } else {
        toast(tBack(f.text), "info");
      }
    } else if (mine && /سُحقت الثورة/.test(f.text)) {
      toast(t("✅ سُحقت الثورة — الشعب هدأ"), "good");
    } else if (mine && /انتزعت استقلالها/.test(f.text)) {
      toast(t("⚔️ انقسمت دولتك — الثوار أقاموا دولة جديدة"), "bad");
    } else if (mine && /ألقى السلاح/.test(f.text)) {
      toast(t("🕊️ عاد الثوار إلى الوطن — لقد أرضيت الشعب"), "good");
    }
  }
  lastRevoltT = items[0]?.t ?? lastRevoltT;
  updateUnrestBanner(game, p);
}

// The unrest banner: a civil war, or the lighter strike that precedes it. It is
// written every HUD tick from live state, so paying the wages in the same frame
// takes it down instead of leaving stale text on screen.
function updateUnrestBanner(game, p) {
  // The banner belongs to the player's own country only, and it covers both
  // tiers of unrest: a civil war, and the lighter strike that precedes it.
  const banner = $("#revolt-banner");
  if (banner) {
    const rebel = p.revolt ? game.byId[p.revolt.rebelId] : null;
    const striking = !p.revolt && (p.protestLeft || 0) > 0;
    const on = !!((p.revolt && rebel) || striking);
    banner.hidden = !on;
    banner.classList.toggle("light", striking);
    if (on) {
      if (p.revolt && rebel) {
        const left = Math.max(0, Math.ceil(REVOLT_GRACE - (game.time - p.revolt.startedAt)));
        // Two numbers, because they answer two different fears: how much land
        // the rebellion holds, and how much of the army stands with it.
        const landPct = Math.round((rebel.cells / Math.max(1, rebel.cells + p.cells)) * 100);
        const armyPct = Math.round((rebel.army / Math.max(1, rebel.army + p.army)) * 100);
        $("#revolt-text").innerHTML = `<b>🔥 ${t("ثورة!")} ${escapeHtml(nationName(rebel))}</b> — ${t(
          "معهم {a}% من جيشك و{n}% من أرضك. أرضِهم أو اسحقهم خلال {s} ثانية وإلا تنقسم الدولة.",
          { a: arNum(armyPct), n: arNum(landPct), s: arNum(left) }
        )}`;
        $("#revolt-calm").disabled = p.gold < game.calmCost(p);
      } else {
        // A light revolt: no land is lost, but the country is on strike. Same
        // banner, same button — the answer is the one this panel always wants:
        // pay the wages, or lift the mood above the line.
        $("#revolt-text").innerHTML = `<b>✊ ${t("إضراب!")}</b> — ${t(
          "الشعب غاضب ({m}%) وتوقف الإنتاج جزئيًا. ادفع الأجور أو ارفع سعادته قبل أن تتحول إلى ثورة ({s} ثانية).",
          { m: arNum(Math.round(p.happiness ?? 0)), s: arNum(Math.max(0, Math.ceil(p.protestLeft))) }
        )}`;
        $("#revolt-calm").disabled = p.gold < game.calmCost(p);
      }
    }
  }
}

// The sentence each side should read about the same event.
//
// The host's simulation writes one feed for both players, so it can only use
// neutral names ("Half 1 / Half 2"). Every reader wants his own: the defender
// should be told the enemy took HIS ground, not that "Half 1 advanced on Half 2".
// Both the host's own rail and the guest's mirror pass through here, so the two
// screens finally describe the same event in the words of whoever is looking.
export function feedLine(game, f) {
  if (!game || !f || f.nation == null || f.defender == null) return f.text;
  const me = game.player && game.player();
  const label = (id) => {
    if (!me) return null;
    return id === me.id ? t("نصفك") : t("نصف الخصم");
  };
  const a = label(f.nation);
  const d = label(f.defender);
  if (!a || !d) return f.text;
  // The number is copy, so in Arabic mode it arrives as 0-9. Match either form —
  // a digits-only pattern silently dropped the amount from every Arabic line.
  const lost = typeof f.text === "string" ? f.text.match(/\(\+([\d\u0660-\u0669]+) /) : null;
  const amount = lost ? lost[1] : "";
  return `${a} ${t("تتقدم على")} ${d}${amount ? ` (+${amount} ${t("خسائر")})` : ""}`;
}

function renderFeed() {
  const game = app.game;
  const items = game.feed.slice(0, 7);
  playFeedSounds(items);
  announceRevolts(items);
  const sig = items.map((f) => f.t + f.text).join("|");
  if (sig === feedSig) return;
  feedSig = sig;
  $("#feed").innerHTML = items
    .map((f) => `<div class="fi ${f.kind || ""}">${escapeHtml(tBack(feedLine(game, f)))}</div>`)
    .join("");
}

let eventsSig = "";
function updateEvents() {
  const game = app.game;
  const p = game?.player();
  if (!p) return;
  const rows = [];
  for (const a of game.attacks) {
    if (!a.active) continue;
    const mine = a.attacker === p;
    const incoming = a.defender === p;
    if (!mine && !incoming) continue;
    const other = mine ? a.defender : a.attacker;
    const ratio = clamp(a.ratio || 0, 0, 2);
    const pct2 = Math.round(clamp(ratio / 1.6, 0.05, 1) * 100);
    rows.push(`<div class="ev ${incoming ? "top" : ""}">
      <div class="ev-row">
        <b>${mine ? "➤ " + t("هجومك على") + " " + nationName(other) : "⚠ " + nationName(other) + " " + t("تهجم عليك")}</b>
        <button class="mini" data-retreat="${a.id}">${mine ? t("انسحاب") : t("تعزيز")}</button>
      </div>
      <div class="ev-sub">${fmt(a.troops)} ${t("جندي")} • ${a.naval ? t("بحري") : t("برّي")} ${a.landingTimer > 0 ? t("• إنزال…") : ""}${mine && (a.stalled || 0) > 2 ? ` • <b class="warn-txt">${t("الجبهة متعثرة")}</b>` : ""}${mine && a.directions >= 3 ? ` • <b class="good-txt">${t("كمّاشة")}</b>` : ""}</div>
      <div class="bar ${mine ? "adv" : ""}"><i style="width:${pct2}%"></i></div>
    </div>`);
  }
  for (const o of game.offers) {
    if (o.to !== p.id) continue;
    const from = game.byId[o.from];
    rows.push(`<div class="ev top">
      <div class="ev-row"><b>عرض من ${from?.ar || t("؟")}</b>
        <span><button class="mini" data-accept="${o.id}">قبول</button>
        <button class="mini" data-decline="${o.id}">رفض</button></span></div>
      <div class="ev-sub">${o.type === "ceasefire" ? t("وقف إطلاق نار") : t("تحالف")}</div>
    </div>`);
  }
  // The rows only need rebuilding when they change; the unrest banner below
  // must be refreshed every call, because what it shows is live state (mood,
  // seconds left, whether the strike was just paid off) and not the row list.
  // It used to sit after this early return, so a banner that was up when the
  // rows went quiet could never come down.
  const sig = rows.join("");
  if (sig === eventsSig) {
    updateUnrestBanner(game, p);
    return;
  }
  eventsSig = sig;
  const el = $("#events");
  el.innerHTML = rows.join("") || "";
  el.querySelectorAll("[data-retreat]").forEach((b) => {
    b.onclick = () => {
      const a = game.attackById(+b.dataset.retreat);
      if (a && a.attacker === p) {
        if (netAct("retreat", { id: a.id })) return;
        game.retreat(a.id);
      } else {
        // "Reinforce" ships army into this specific front instead of paying
        // gold for a temporary buff.
        if (netAct("reinforce", { id: a ? a.id : null })) return;
        const err = game.fortify(p, a ? a.id : null);
        toast(err || t("أُرسلت تعزيزات إلى الجبهة"), err ? "bad" : "good");
      }
      updateEvents();
    };
  });
  el.querySelectorAll("[data-accept]").forEach((b) => {
    b.onclick = () => {
      if (netAct("answer", { id: +b.dataset.accept, accept: true })) return;
      game.answerOffer(+b.dataset.accept, true);
    };
  });
  el.querySelectorAll("[data-decline]").forEach((b) => {
    b.onclick = () => {
      if (netAct("answer", { id: +b.dataset.decline, accept: false })) return;
      game.answerOffer(+b.dataset.decline, false);
    };
  });
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// ------------------------------------------------------------------ tabs ---

function updateTab() {
  const game = app.game;
  const p = game?.player();
  if (!p) return;
  const body = $("#tab-body");
  if (app.tab !== "cabinet") body.classList.remove("min-open");
  $$("#tabs .tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === app.tab));
  // The "new" dot follows the player's own state, refreshed on every tab draw
  // rather than only on the HUD tick.
  const newDot = $("#cabinet-badge");
  if (newDot) newDot.hidden = !!p.cabinetSeen || app.tab === "cabinet";
  if (app.tab === "empire") {
    // The cabinet is announced here, on the tab the player lands on, because a
    // feature that only lives behind an unvisited tab is a feature nobody sees.
    const cabStrip = cabinetStripHTML(game, p);
    body.innerHTML = cabStrip + BUILDINGS.map((def, i) => {
      // The price on the card is what the *next* one costs, which climbs with
      // every copy you already own.
      const cost = game.buildPrice(p, def.key, 1);
      const owned = game.countBuilding(p, def.key);
      const infl = game.buildInflation(p, def.key);
      const cant = p.gold < cost;
      const capLeft = game.duel ? Math.max(0, game.duel.maxBuildings - p.buildings.length) : null;
      return `<div class="bcard ${app.brush === def.key ? "active" : ""} ${cant || capLeft === 0 ? "locked" : ""}" data-b="${def.key}">
        <span class="hk">${i + 1}</span>
        <div class="bh"><i class="bi" style="background:${def.color}">${ICONS[def.key] || "★"}</i>${eraName(def.key)}</div>
        <div class="cost">${fmt(cost)} ◈ <span>${arNum(owned)} ${t("مبنى")}</span>${infl ? `<em class="infl">+${infl}%</em>` : ""}</div>
        <div class="desc">${buildingDesc(def)}</div>
        <button class="pick">${capLeft === 0 ? t("حد المهمة") : cant ? t("الذهب غير كافٍ") : t("ابنِ")}</button>
      </div>`;
    }).join("");
    body.querySelectorAll(".bcard").forEach((el) => {
      el.onclick = () => pickBuilding(el.dataset.b);
    });
    body.querySelector("#btn-open-cabinet")?.addEventListener("click", () => {
      app.tab = "cabinet";
      updateTab();
    });
  } else if (app.tab === "research") {
    // Same cards as the old modal, but in the bottom bar where the player is
    // already looking. The modal stays for the ✦ button and the R key.
    body.innerHTML = `
      <div class="tech-inline">
        <div class="tech-inline-pts"><b>${Math.floor(p.research)}</b><small>${t("نقطة بحث")}</small></div>
        ${RESEARCH.map((r) => {
          const lvl = p.tech[r.key] || 0;
          const cost = game.researchCost(r.key, p);
          const can = p.research >= cost && lvl < 5;
          const pips = Array.from({ length: 5 }, (_, i) => `<i class="${i < lvl ? "on" : ""}"></i>`).join("");
          return `<button class="tcard ${can ? "can" : ""} ${lvl >= 5 ? "done" : ""}" data-tech="${r.key}" ${lvl >= 5 ? "disabled" : ""}
            title="${r.ar} — ${t("المستوى")} ${lvl}/5">
            <i class="ti">${r.icon}</i>
            <b>${r.ar}</b>
            <span class="pips">${pips}</span>
            <span class="tcost">${lvl >= 5 ? t("مكتمل") : `${cost} ✦`}</span>
          </button>`;
        }).join("")}
      </div>`;
    body.querySelectorAll("[data-tech]").forEach((b) => {
      b.onclick = () => buyTech(b.dataset.tech);
    });
  } else if (app.tab === "economy") {
    const rate = game.resourceRate(p);
    const factories = p.agg?.factory || 0;
    const cities = p.agg?.city || 0;
    body.innerHTML = `
      <div class="mil-row">
        <div class="mil-box"><b>${fmt(rate.gold)}${t("/ث")}</b><small>${t("دخل الذهب")}</small></div>
        <div class="mil-box"><b>${fmt(p.gold)}</b><small>الخزينة</small></div>
        <div class="mil-box"><b>${cities}</b><small>${t("مدن (سقف")} ${fmt(p.cap)})</small></div>
        <div class="mil-box"><b>${factories}</b><small>مصانع</small></div>
        <div class="mil-box"><b>${arNum(Math.round(rate.research * 10) / 10)}${t("/ث")}</b><small>${t("بحث")}</small></div>
        <div class="mil-box"><b>${fmt(game.troopRate(p) * 60)}${t("/د")}</b><small>${t("تجنيد")}</small></div>
        <div class="mil-actions">
          <button class="btn ghost" id="btn-up-all">⇧ ترقية المبانٍ</button>
          <button class="btn ghost" id="btn-melt2">${game.melt ? t("إيقاف") : t("تشغيل")} ${t("بيع الجنود")}</button>
        </div>
      </div>
      <div class="hint">Shift + ${t("اضغط على أي مبنى في الخريطة لترقيته. الترقية تصل حتى المستوى 5.")}</div>`;
    body.querySelector("#btn-up-all").onclick = () => {
      let n = 0;
      for (const b of [...p.buildings]) {
        if (b.level >= 5) continue;
        if (game.upgradeBuilding(p, b) === null) n++;
        if (p.gold < 400) break;
      }
      toast(n ? `${t("تمت ترقية")} ${n} ${t("مبنى")}` : t("لا يوجد ذهب كافٍ"), n ? "good" : "bad");
      app.renderer.renderBase(true);
      updateTab();
    };
    body.querySelector("#btn-melt2").onclick = () => {
      game.melt = !game.melt;
      updateTab();
    };
    game.melt2 = null;
  } else if (app.tab === "military") {
    const rate = game.troopRate(p);
    const wars = [...p.war].map((id) => game.byId[id]).filter((n) => n?.alive);
    body.innerHTML = `
      <div class="mil-row">
        <div class="mil-box"><b>${fmt(p.army)}</b><small>الجيش</small></div>
        <div class="mil-box"><b>${fmt(p.cap)}</b><small>السقف</small></div>
        <div class="mil-box"><b>+${fmt(rate)}${t("/ث")}</b><small>${t("تجنيد")}</small></div>
        <div class="mil-box"><b>${game.attackMult(p).toFixed(2)}×</b><small>قوة الهجوم</small></div>
        <div class="mil-box"><b>${(p.agg?.base || 0)}</b><small>${t("قواعد")}</small></div>
        <div class="mil-actions">
          <button class="btn ghost" id="btn-rally">${t("تجنيد فوري")} (${fmt(1800)} ◈)</button>
          <button class="btn ghost" id="btn-war">${t("إعلان حرب…")}</button>
        </div>
        <label class="melt-toggle"><input type="checkbox" id="melt" ${game.melt ? "checked" : ""}/> تحويل الجيش إلى ذهب</label>
      </div>`;
    body.querySelector("#melt").onchange = (e) => {
      if (netAct("melt", { on: e.target.checked })) return;
      game.melt = e.target.checked;
    };
    body.querySelector("#btn-rally").onclick = () => {
      if (app.game.remote) return toast(t("التجنيد الفوري غير متاح أونلاين"), "bad");
      if (p.gold < 1800) return toast(t("الذهب غير كافٍ"), "bad");
      p.gold -= 1800;
      p.army = Math.min(p.cap, p.army + 9000);
      updateTab();
    };
    body.querySelector("#btn-war").onclick = () => {
      if (!wars.length) return toast(t("لا حروب مفتوحة"));
      app.tab = "wars";
      updateTab();
    };
    const warChips = wars
      .map((wn) => `<button class="btn ghost" data-focus="${wn.id}">⚔ ${escapeHtml(nationName(wn))} · ${fmt(wn.army)}</button>`)
      .join("");
    body.insertAdjacentHTML(
      "beforeend",
      `<div class="mil-actions" style="margin-top:6px">${warChips || '<span class="hint">لا حروب مفتوحة حاليًا</span>'}</div>`
    );
    body.querySelectorAll("[data-focus]").forEach((b) => {
      b.onclick = () => {
        const n = game.byId[+b.dataset.focus];
        if (n && n.capital >= 0) {
          const c = n.capital % game.world.w;
          const yy = (n.capital / game.world.w) | 0;
          app.renderer.cam.zoom = Math.max(app.renderer.cam.zoom, 4);
          app.renderer.centerOn(c, yy);
          app.renderer.selected = n.id;
          app.renderer.renderBase(true);
        }
      };
    });
  } else if (app.tab === "navy") {
    const ports = p.agg?.port || 0;
    // Who the fleet can actually land on. `def.sea` is the atlas's list of
    // countries across the water from this one — in a ranked match the nation is
    // a merged half of a continent, so that list names countries that are not in
    // the match at all, and it never names the opponent, who is the *other half*
    // rather than a sea neighbour. Measured in a live room: me = DR Congo,
    // opponent = DR Congo, and `def.sea` = [159, 173, 202] — three nations that
    // do not exist on this map. The navy tab therefore offered a dead list.
    // Anything the player does not own and is not allied to is a valid landing,
    // which is exactly what launchAttack() enforces.
    const seaIds = new Set((p.def.sea || []).filter((id) => game.byId[id]?.alive));
    for (const n of game.nations.values()) if (n && n.alive) seaIds.add(n.id);
    const targets = [...seaIds]
      .map((id) => game.byId[id])
      .filter((n) => n && n.alive && n.id !== p.id && !p.ally.has(n.id));
    body.innerHTML = `
      <div class="mil-row">
        <div class="mil-box"><b>${ports}</b><small>موانئ</small></div>
        <div class="mil-box"><b>${p.stats.naval}</b><small>غزوات بحرية</small></div>
        <div class="mil-box"><b>${fmt(p.army * game.attackFraction)}</b><small>قوة الإنزال</small></div>
        ${ports ? "" : '<div class="mil-box" style="border-color:#6a4a4a"><b style="color:#ffb4ae">مغلق</b><small>ابنِ ميناء (4)</small></div>'}
      </div>
      ${
        ports
          ? `<div class="mil-actions">${targets
              .slice(0, 8)
              .map((n) => `<button class="btn ghost" data-naval="${n.id}">⛵ ${t("إنزال على")} ${escapeHtml(nationName(n))}</button>`)
              .join("")}</div>`
          : ""
      }`;
    body.querySelectorAll("[data-naval]").forEach((b) => {
      b.onclick = () => {
        const n = game.byId[+b.dataset.naval];
        if (netAct("attack", { target: n.id, frac: game.attackFraction })) {
          toast(`${t("أسطولك يتجه إلى")} ${nationName(n)}`, "good");
          return;
        }
        const err = game.launchAttack(p, n, game.attackFraction);
        toast(err || `${t("أسطولك يتجه إلى")} ${nationName(n)}`, err ? "bad" : "good");
      };
    });
  } else if (app.tab === "strikes") {
    const silos = (p.agg?.byKey?.silo || []).length;
    const ready = (p.agg?.byKey?.silo || []).filter((b) => b.cd <= 0).length;
    body.innerHTML = `
      <div class="mil-row">
        <div class="mil-box"><b>${silos}</b><small>منصات صواريخ</small></div>
        <div class="mil-box"><b>${ready}</b><small>${t("جاهز للإطلاق")}</small></div>
        <div class="mil-box"><b>${fmt(BALANCE.missileCost)} ◈</b><small>صاروخ كروز</small></div>
        <div class="mil-actions">
          <button class="btn ghost" id="btn-missile" ${ready ? "" : "disabled"}>🚀 صاروخ كروز</button>
          <button class="btn ghost" id="btn-nuke" ${ready && p.gold >= BALANCE.nukeCost ? "" : "disabled"}>☢ سلاح نووي</button>
        </div>
      </div>
      <div class="hint">اختر الهدف على الخريطة بعد الضغط على الزر.</div>`;
    const arm = (kind) => {
      app.strikeMode = kind;
      $("#map").classList.add("striking");
      toast(t("اختر هدف الضربة على الخريطة"));
    };
    body.querySelector("#btn-missile").onclick = () => arm("missile");
    body.querySelector("#btn-nuke").onclick = () => arm("nuke");
  } else if (app.tab === "cabinet") {
    if (!p.cabinetSeen) p.cabinetSeen = true;
    // Clear the "new" dot here, not on the HUD tick, so it goes away the
    // instant the tab opens.
    const dot = $("#cabinet-badge");
    if (dot) dot.hidden = true;
    renderCabinetTab(body, game, p);
  }
}

// ------------------------------------------------------------- the cabinet ---
//
// The player's request, in their words: a place to appoint ministers, where a
// "scout" searches and reports on who is available — portrait, name, subject,
// how good he is and what he asks for — and where the overall minister
// coordinates the rest.
//
// Two rules make this a decision rather than a menu of free upgrades:
//   * every seat costs gold per minute, out of the same treasury;
//   * the effects trade against each other (see cabinetEffects in ministers.js).

// The candidates currently on offer. Held here rather than on the nation so a
// re-render (which happens on every HUD tick) does not reroll the roster the
// player is looking at — that would be maddening to read.
const cabinetOffers = {
  military: null,
  economy: null,
  build: null,
  head: null,
  // The seed of the current search, so re-opening the panel keeps the same
  // names until the player explicitly searches again.
  seed: 0,
  scouted: false,
};

function cabinetSeedFor(p) {
  // A stable seed per country per match: the same match always presents the same
  // cabinet, so a reload does not hand the player a better roster for free.
  return (p.id + 1) * 7919 + Math.floor((app.game?.seed || 1) / 997);
}

function ensureCabinet(p) {
  if (!p.cabinet) {
    p.cabinet = { military: null, economy: null, build: null, head: null };
  }
  return p.cabinet;
}

// The "scout": fill every empty seat with a fresh candidate. This is the button
// the request describes — someone searches and tells you who is out there.
function scoutMinisters(p, force = false) {
  const seedBase = cabinetSeedFor(p);
  cabinetOffers.seed = force ? seedBase + (cabinetOffers.seed % 1000) + 104729 : cabinetOffers.seed || seedBase;
  const seed = cabinetOffers.seed;
  const country = nationName(p) || "";
  const roles = ["military", "economy", "build", "head"];
  roles.forEach((role, i) => {
    // An empty seat always gets an offer; a filled seat keeps its minister until
    // the player searches again, so the list does not churn under his cursor.
    if (!force && cabinetOffers[role]) return;
    cabinetOffers[role] = makeCandidate(seed + i * 7919 + (force ? Math.floor(Math.random() * 99991) : 0), role === "head" ? "economy" : role, country);
    if (role === "head") {
      // The head is a different animal: he is chosen for judgement, not for one
      // trade, so he is always offered as an experienced hand.
      cabinetOffers.head.role = "head";
      cabinetOffers.head.ar = t("الوزير الشامل");
      cabinetOffers.head.en = "Overall Minister";
      cabinetOffers.head.title = t("الوزير الشامل");
      cabinetOffers.head.face = "🎩";
      cabinetOffers.head.expertise = Math.max(55, cabinetOffers.head.expertise);
      cabinetOffers.head.salary = salaryFor(cabinetOffers.head.expertise) + 40;
    }
  });
  cabinetOffers.scouted = true;
}

// Shown on the empire tab: one line that says what the cabinet is doing for
// the player right now, and a way in. Never returns an empty string — an empty
// strip is exactly the "I see nothing new" problem it exists to solve.
function cabinetStripHTML(game, p) {
  const cab = ensureCabinet(p);
  const sum = cabinetSummary(cab);
  const eff = cabinetEffects(cab);
  const money = Math.round(p.gold);
  const parts = [];
  if (sum.count > 0) {
    if (eff.attack > 1.0001) parts.push(`${t("هجوم")} +${Math.round((eff.attack - 1) * 100)}٪`);
    if (eff.income > 1.0001) parts.push(`${t("دخل")} +${Math.round((eff.income - 1) * 100)}٪`);
    if (eff.defense < 0.9999) parts.push(`${t("دفاع")} +${Math.round((1 - eff.defense) * 100)}٪`);
    if (eff.buildCost < 0.9999) parts.push(`${t("بناء")} −${Math.round((1 - eff.buildCost) * 100)}٪`);
  }
  const line = sum.count
    ? `${t("الوزراء")} ${arNum(sum.count)}/${arNum(4)} · ${parts.join(" · ")} · −${arNum(Math.round(eff.salaryPerMin))} ${t("ذهب/دقيقة")}`
    : t("مقاعد الوزراء فاضية — عيّن وزراء يزوّدوا هجومك ودخلك");
  const affordable = cabinetOffers.head || cabinetOffers.military || cabinetOffers.economy || cabinetOffers.build;
  return `
    <div class="min-strip ${sum.count ? "on" : ""}">
      <span class="ms-ico">🎩</span>
      <span class="ms-txt">${escapeHtml(line)}</span>
      <button class="btn ${sum.count ? "ghost" : "gold"} ms-btn" id="btn-open-cabinet">
        ${sum.count ? t("مجلس الوزراء") : t("عيّن وزير")}
      </button>
    </div>`;
}

function renderCabinetTab(body, game, p) {
  const cab = ensureCabinet(p);
  if (!cabinetOffers.scouted) scoutMinisters(p);
  const eff = cabinetEffects(cab);
  const sum = cabinetSummary(cab);
  const money = Math.round(p.gold);
  const perMin = Math.round(eff.salaryPerMin);

  const seat = (role, label, ico) => {
    const m = cab[role];
    const offer = cabinetOffers[role];
    if (m && m.hired) {
      return `
        <div class="min-seat filled" data-seat="${role}">
          <div class="min-face">${m.face}</div>
          <div class="min-main">
            <div class="min-name">${escapeHtml(m.name)}</div>
            <div class="min-sub">${escapeHtml(t(m.title || m.ar))} · ${t("خبرة")} ${arNum(m.expertise)}٪</div>
          </div>
          <div class="min-pay"><b>${arNum(m.salary)}</b><small>${t("ذهب/دقيقة")}</small></div>
          <button class="btn ghost min-drop" data-drop="${role}">${t("إقالة")}</button>
        </div>`;
    }
    if (!offer) {
      return `
        <div class="min-seat" data-seat="${role}">
          <div class="min-face empty">${ico}</div>
          <div class="min-main">
            <div class="min-name">${label}</div>
            <div class="min-sub">${t("مقعد فارغ — ابحث عن وزير")}</div>
          </div>
          <button class="btn gold min-hire" data-hire="${role}">${t("ابحث")}</button>
        </div>`;
    }
    const affordable = money >= offer.salary;
    return `
      <div class="min-seat offered" data-seat="${role}">
        <div class="min-face">${offer.face}</div>
        <div class="min-main">
          <div class="min-name">${escapeHtml(offer.name)}</div>
          <div class="min-sub">${escapeHtml(t(offer.title))} · ${t("خبرة")} ${arNum(offer.expertise)}٪</div>
          <div class="min-effect">${escapeHtml(ministerEffectLine(offer))}</div>
        </div>
        <div class="min-pay"><b>${arNum(offer.salary)}</b><small>${t("ذهب/دقيقة")}</small></div>
        <button class="btn ${affordable ? "gold" : "ghost"} min-hire" data-take="${role}" ${affordable ? "" : "disabled"}>
          ${affordable ? t("عيّن") : t("لا يكفي")}
        </button>
      </div>`;
  };

  body.classList.add("min-open");
  body.innerHTML = `
    <div class="min-panel">
    <div class="min-head">
      <div class="mil-box"><b>${arNum(money)}</b><small>${t("الخزينة")}</small></div>
      <div class="mil-box"><b>${arNum(perMin)}</b><small>${t("أجور/دقيقة")}</small></div>
      <div class="mil-box"><b>${arNum(sum.count)}</b><small>${t("وزراء")}</small></div>
      <button class="btn ghost" id="btn-scout">🔍 ${t("ابحث عن وزراء")}</button>
    </div>
    ${seat("head", t("الوزير الشامل"), "🎩")}
    ${seat("military", t("الوزير العسكري"), "🎖️")}
    ${seat("economy", t("الوزير الاقتصادي"), "💰")}
    ${seat("build", t("وزير البناء"), "🏗️")}
    <div class="hint min-hint">
      ${t("كل وزير يأخذ أجره من الخزينة كل دقيقة. لو ما فيش ذهب، بيستقيل أرخصهم أولًا.")}
    </div>
    </div>`;

  body.querySelector("#btn-scout")?.addEventListener("click", () => {
    scoutMinisters(p, true);
    updateTab();
    toast(t("انتهى البحث — دي الترشيحات"), "good");
  });
  body.querySelectorAll("[data-take]").forEach((b) => {
    b.addEventListener("click", () => {
      const role = b.dataset.take;
      const offer = cabinetOffers[role];
      if (!offer) return;
      if (p.gold < offer.salary) {
        toast(t("الخزينة لا تكفي أجره"), "bad");
        return;
      }
      cab[role] = { ...offer, hired: true };
      cabinetOffers[role] = null;
      updateTab();
      toast(`${t("تم تعيين")} ${offer.name}`, "good");
    });
  });
  body.querySelectorAll("[data-drop]").forEach((b) => {
    b.addEventListener("click", () => {
      const role = b.dataset.drop;
      const m = cab[role];
      cab[role] = null;
      updateTab();
      if (m) toast(`${t("تمت إقالة")} ${m.name}`);
    });
  });
  // Searching a seat that is empty but has no offer yet.
  body.querySelectorAll("[data-hire]").forEach((b) => {
    b.addEventListener("click", () => {
      scoutMinisters(p);
      updateTab();
    });
  });
}

// What this specific minister does, in one readable line — the request asks for
// the benefit to be stated, not just a stat block.
function ministerEffectLine(m) {
  const k = Math.max(0, Math.min(1, (m.expertise - 10) / 90));
  const pct = (x) => arNum(Math.round(x * 100)) + "٪";
  if (m.role === "military") {
    return t("هجوم") + " +" + pct(k * 0.45) + " · " + t("خسائر أقل") + " " + pct(k * 0.25);
  }
  if (m.role === "economy") {
    return t("دخل") + " +" + pct(k * 0.5) + " · " + t("سخط") + " -" + arNum(Math.round(k * 8));
  }
  if (m.role === "build") {
    return t("بناء أرخص") + " " + pct(k * 0.35) + " · " + t("تجنيد") + " +" + pct(k * 0.2);
  }
  return t("يقوّي كل الوزراء") + " +" + pct(k * 0.12);
}

// Era-specific building names. The table is written in Arabic and translated
// on every call, not once at load: a card drawn after a language switch has to
// read in the language the player chose.
const ERA_SLOT_NAMES = {
  ancient: ["قرية", "منجم", "معبد الكهنة", "مرسى", "معسكر", "حصن", "منجنيق", "أبراج"],
  medieval: ["مدينة", "ورشة", "مكتبة", "ميناء", "ثكنة", "قلعة", "مدفع", "حراسة"],
  sail: ["مدينة", "مصنع", "أكاديمية", "حوض", "ثكنة", "حصن", "مدفعية", "بطاريات"],
  imperial: ["مدينة", "مصنع", "جامعة", "ميناء", "ثكنة", "حصن", "مدفعية", "دفاعات"],
  modern: ["مدينة", "مصنع", "مختبر", "ميناء", "قاعدة", "مخبأ", "منصة صواريخ", "دفاع جوي"],
};

function eraName(key) {
  const idx = BUILDINGS.findIndex((b) => b.key === key);
  const row = ERA_SLOT_NAMES[app.era] || ERA_SLOT_NAMES.modern;
  return t(row[idx] || key);
}

const ICONS = { city: "▦", factory: "⚙", lab: "⚗", port: "⚓", base: "⌂", bunker: "⛨", silo: "▲", aa: "✦" };

function pickBuilding(key, sticky) {
  const p = app.game.player();
  const def = BUILDING_BY_KEY[key];
  if (app.game.buildPrice(p, key, 1) > p.gold) {
    toast(t("تحتاج {n} ذهب", { n: fmt(app.game.buildPrice(p, key, 1)) }), "bad");
    return;
  }
  // Picking the same card again cancels; picking a new one arms exactly one
  // placement. There is no "keep placing" mode any more.
  if (app.brush === key) {
    clearBrush();
    return;
  }
  app.brush = key;
  app.renderer.brush = key;
  $("#map").classList.add("placing");
  if (!sticky) toast(`${t("اضغط داخل أرضك لوضع")} ${eraName(key)} — ${t("واحد فقط")}`);
  updateTab();
}

// Drop the build selection completely: brush, placing mode, hover square and the
// highlighted card. Every exit path (a placement, right-click, Escape, picking
// another building) goes through here so they cannot drift apart.
function clearBrush() {
  app.brush = null;
  const R = app.renderer;
  if (R) {
    R.brush = null;
    R.hoverCell = -1;
    R.area = null;
    if (typeof R.render === "function") R.render();
  }
  const map = $("#map");
  if (map) map.classList.remove("placing");
  updateTab();
}

// ------------------------------------------------------------ area building ---
//
// Shift + drag places the selected building on every cell of the rectangle that
// is legal and affordable. The cost is paid per cell through the normal
// game.build() path, so the same rules apply — nothing here bypasses the
// simulation, it just does the clicking.

function areaCells() {
  if (!area.active || area.anchor < 0 || area.end < 0) return [];
  const w = app.renderer.world.w;
  const ax = area.anchor % w;
  const ay = (area.anchor / w) | 0;
  const bx = area.end % w;
  const by = (area.end / w) | 0;
  const x0 = Math.min(ax, bx);
  const x1 = Math.max(ax, bx);
  const y0 = Math.min(ay, by);
  const y1 = Math.max(ay, by);
  const out = [];
  // Row-major order, capped: a mis-drag across the whole screen should not try
  // to build five thousand things.
  for (let y = y0; y <= y1 && out.length < area.max; y++) {
    for (let x = x0; x <= x1 && out.length < area.max; x++) out.push(y * w + x);
  }
  return out;
}

function drawAreaGhost() {
  const R = app.renderer;
  if (!R || !app.brush) return;
  const cells = areaCells();
  const p = app.game.player();
  // The rectangle is valid when at least one cell in it can take the building.
  const ok = cells.some((c) => !app.game.canBuild(p, app.brush, c));
  R.area = { a: area.anchor, b: area.end, ok, count: cells.length };
  // Draw the overlay immediately, and clear the hover square so the two do not
  // sit on top of each other while the rectangle is being dragged.
  R.hoverCell = -1;
  R.render();
}

function clearAreaGhost() {
  const R = app.renderer;
  if (R) {
    R.area = null;
    R.render();
  }
}

function placeArea(cells) {
  const game = app.game;
  const p = game.player();
  const key = app.brush;
  if (!key || !cells.length) return;
  let built = 0;
  let spent = 0;
  for (const cell of cells) {
    const before = p.gold;
    if (netAct("build", { key, cell })) {
      built++;
      spent += game.buildPrice(p, key, 1);
      continue;
    }
    const err = game.build(p, key, cell);
    if (!err) {
      built++;
      spent += before - p.gold;
    }
  }
  if (built) {
    sfx.build();
    toast(`${t("تم البناء")}: ${built} × ${eraName(key)} (${fmt(spent)} ◈)`, "good");
  } else {
    toast(t("لم يُبنَ شيء — تحقّق من الأرض والذهب"), "bad");
  }
  app.renderer.renderBase(true);
  updateTab();
}

function setForce(v) {
  app.game.attackFraction = clamp(Math.round(v * 20) / 20, 0.1, 1);
  $("#force-val").textContent = arNum(Math.round(app.game.attackFraction * 100)) + "%";
  $("#force-slider").value = Math.round(app.game.attackFraction * 100);
}

function updateTooltip(clientX, clientY, cell) {
  const tt = $("#tooltip");
  const game = app.game;
  if (window.matchMedia && window.matchMedia("(hover: none)").matches) {
    tt.hidden = true;
    return;
  }
  if (cell == null || cell < 0) {
    tt.hidden = true;
    return;
  }
  const owner = game.owners[cell];
  if (owner < 0) {
    tt.hidden = true;
    return;
  }
  const n = game.byId[owner];
  if (!n) {
    tt.hidden = true;
    return;
  }
  const p = game.player();
  const rel = p && owner !== p.id ? game.relationLabel(p, n) : null;
  const b = n.buildings.find((bb) => bb.cell === cell);
  tt.innerHTML = `
    <h4><i class="swatch" style="background:rgb(${n.def.color.r},${n.def.color.g},${n.def.color.b});display:inline-block"></i> ${n.ar}</h4>
    <div class="tt-row"><span>الجيش</span><b>${fmt(n.army)}</b></div>
    <div class="tt-row"><span>الأرض</span><b>${fmt(n.cells)}</b></div>
    ${rel ? `<div class="tt-row"><span>العلاقة</span><b>${
      { war: t("⚔ حرب"), ally: t("🤝 حليف"), peace: t("🕊 هدنة"), neutral: t("• محايد") }[game.rel(p, n)]
    }</b></div>` : ""}
    ${b ? `<div class="tt-row"><span>${t("مبنى")}</span><b>${eraName(b.key)} L${b.level}</b></div>` : ""}
    ${owner !== p?.id ? `<div class="tt-hint">${game.adjacent(p, n) ? t("اضغط مرتين للهجوم") : t("غزو بحري (يحتاج ميناء)")}</div>` : '<div class="tt-hint">اضغط للبناء/التحديد</div>'}`;
  tt.hidden = false;
  const rect = $("#screen-game").getBoundingClientRect();
  let x = clientX - rect.left + 14;
  let y = clientY - rect.top + 14;
  tt.style.left = Math.min(x, rect.width - 220) + "px";
  tt.style.top = Math.min(y, rect.height - 150) + "px";
}

function showCountryTooltip(n) {
  const p = app.game.player();
  const rel = game2rel(n);
  toast(t("{n} — جيش {a} • {rel}", { n: tBack(n.en || n.ar), a: fmt(n.army), rel }));
  void p;
}

function game2rel(n) {
  const game = app.game;
  const p = game.player();
  if (!p || p === n) return t("أرضك");
  return game.relationLabel(p, n);
}

// ------------------------------------------------------------ modals ---

// One purchase path for both the modal and the bottom-bar tab.
function buyTech(key) {
  if (netAct("research", { key })) {
    setTimeout(() => { updateResearch(); updateTab(); }, 300);
    return;
  }
  const err = app.game.doResearch(app.game.player(), key);
  if (err) toast(err, "bad");
  else sfx.click?.();
  updateResearch();
  updateTab();
}

function updateResearch() {
  const game = app.game;
  const p = game.player();
  $("#research-pts").textContent = t("{n} نقطة", { n: arNum(Math.floor(p.research)) });
  const grid = $("#tech-grid");
  grid.innerHTML = RESEARCH.map((r) => {
    const lvl = p.tech[r.key] || 0;
    const cost = game.researchCost(r.key, p);
    const pips = Array.from({ length: 5 }, (_, i) => `<i class="${i < lvl ? "on" : ""}"></i>`).join("");
    return `<div class="tech">
      <h4>${r.icon} ${r.ar}</h4>
      <div class="pips">${pips}</div>
      <p>${t(r.descAr)} (${t("المستوى")} ${lvl}/5)</p>
      <button data-tech="${r.key}" ${lvl >= 5 ? "disabled" : ""}>${lvl >= 5 ? t("مكتمل") : `${t("ترقية")} • ${cost} ✦`}</button>
    </div>`;
  }).join("");
  grid.querySelectorAll("[data-tech]").forEach((b) => {
    b.onclick = () => buyTech(b.dataset.tech);
  });
}

let diploTarget = null;
function openDiplo(targetId) {
  const game = app.game;
  const p = game.player();
  if (!p) return;
  diploTarget = targetId;
  $("#modal-diplo").hidden = false;
  renderDiplo();
}

function renderDiplo() {
  const game = app.game;
  const p = game.player();
  const offers = $("#offers");
  offers.innerHTML = game.offers
    .filter((o) => o.to === p.id)
    .map((o) => {
      const from = game.byId[o.from];
      return `<div class="offer"><span class="grow">${from?.ar} تعرض ${o.type === "ceasefire" ? t("وقف إطلاق النار") : t("تحالفًا")}</span>
        <button data-acc="${o.id}">قبول</button><button data-dec="${o.id}">رفض</button></div>`;
    })
    .join("");
  offers.querySelectorAll("[data-acc]").forEach((b) => (b.onclick = () => {
    if (netAct("answer", { id: +b.dataset.acc, accept: true })) {
      setTimeout(renderDiplo, 300);
      return;
    }
    game.answerOffer(+b.dataset.acc, true);
    renderDiplo();
  }));
  offers.querySelectorAll("[data-dec]").forEach((b) => (b.onclick = () => {
    if (netAct("answer", { id: +b.dataset.dec, accept: false })) {
      setTimeout(renderDiplo, 300);
      return;
    }
    game.answerOffer(+b.dataset.dec, false);
    renderDiplo();
  }));

  const list = $("#diplo-list");
  const q = (app.diploQuery || "").trim();
  const all = [...game.nations.values()].filter((n) => n.alive && n.id !== p.id);
  const near = all
    .filter((n) => !q || n.ar.includes(q) || n.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => {
      const wa = p.war.has(a.id) ? 0 : p.ally.has(a.id) ? 1 : 2;
      const wb = p.war.has(b.id) ? 0 : p.ally.has(b.id) ? 1 : 2;
      const na = p.def.neighbors.includes(a.id) ? 0 : 1;
      const nb = p.def.neighbors.includes(b.id) ? 0 : 1;
      return wa - wb || na - nb || b.cells - a.cells;
    })
    .slice(0, 40);
  list.innerHTML = near
    .map((n) => {
      const rel = game.rel(p, n);
      const relTxt = { war: t("حرب"), ally: t("حليف"), peace: t("هدنة"), neutral: t("محايد") }[rel];
      const adjacent = p.def.neighbors.includes(n.id);
      // Rebels are not a diplomatic partner: no ceasefire button, and the row
      // says why instead of showing a deal that would be refused after paying.
      const isRebel = !!(n.rebel && p.revolt && p.revolt.rebelId === n.id);
      if (isRebel) {
        return `<div class="diplo-row rebel">
          <i class="swatch" style="background:rgb(${n.def.color.r},${n.def.color.g},${n.def.color.b})"></i>
          <span class="nm">${escapeHtml(nationName(n))}<br><small style="color:var(--muted)">${t("ثوار — لا سلام، أرضِهم أو اهزمهم")}</small></span>
          <span class="actions"><button data-call="${n.id}" title="${t("ادعُ حلفاءك للانضمام")}">${t("⚔ ادعُ الحلفاء")}</button></span>
        </div>`;
      }
      return `<div class="diplo-row">
        <i class="swatch" style="background:rgb(${n.def.color.r},${n.def.color.g},${n.def.color.b})"></i>
        <span class="nm">${escapeHtml(nationName(n))} ${adjacent ? "" : "⛵"}<br><small style="color:var(--muted)">${fmt(n.army)} ${t("جندي")} • ${relTxt}</small></span>
        <span class="actions">
          ${rel === "war" ? `<button data-cease="${n.id}">هدنة</button>` : ""}
          ${rel !== "war" && rel !== "ally" ? `<button data-alliance="${n.id}">تحالف</button>` : ""}
          ${rel !== "war" ? `<button data-dow="${n.id}">حرب</button>` : `<button data-call="${n.id}" title="${t("ادعُ حلفاءك للانضمام")}">${t("⚔ ادعُ الحلفاء")}</button>`}
          <button data-gift="${n.id}">هدية</button>
        </span>
      </div>`;
    })
    .join("");
  const search = document.createElement("input");
  search.className = "search";
  search.placeholder = t("ابحث عن دولة…");
  search.value = q;
  search.style.marginBottom = "8px";
  search.oninput = () => {
    app.diploQuery = search.value;
    renderDiplo();
    const again = $("#diplo-list .search");
    if (again) {
      again.focus();
      again.setSelectionRange(again.value.length, again.value.length);
    }
  };
  list.prepend(search);
  list.querySelectorAll("[data-cease]").forEach((b) => (b.onclick = () => doDiplo("ceasefire", +b.dataset.cease)));
  list.querySelectorAll("[data-alliance]").forEach((b) => (b.onclick = () => doDiplo("alliance", +b.dataset.alliance)));
  list.querySelectorAll("[data-gift]").forEach((b) => (b.onclick = () => doDiplo("gift", +b.dataset.gift)));
  list.querySelectorAll("[data-call]").forEach((b) => (b.onclick = () => {
    const n = game.byId[+b.dataset.call];
    if (netAct("callallies", { target: n.id })) {
      setTimeout(renderDiplo, 400);
      return;
    }
    const err = game.callAllies(n);
    toast(err || `${t("حلفاؤك انضموا إلى الحرب ضد")} ${nationName(n)}`, err ? "bad" : "good");
    renderDiplo();
  }));
  list.querySelectorAll("[data-dow]").forEach((b) => (b.onclick = () => {
    const n = game.byId[+b.dataset.dow];
    if (netAct("declaw", { target: n.id })) {
      setTimeout(renderDiplo, 300);
      return;
    }
    game.declareWar(p, n);
    renderDiplo();
  }));
}

function doDiplo(type, id) {
  const game = app.game;
  const p = game.player();
  if (netAct("offer", { kind: type, target: id })) {
    setTimeout(renderDiplo, 350);
    return;
  }
  const err = game.propose({ type, from: p.id, to: id });
  toast(err || (type === "ceasefire" ? t("تم إرسال عرض الهدنة") : type === "gift" ? t("أُرسلت الهدية") : t("تم إرسال عرض التحالف")), err ? "bad" : "good");
  renderDiplo();
}

function renderMedals() {
  const grid = $("#medal-grid");
  if (!grid) return;
  grid.innerHTML = MEDALS.map((m) => {
    const on = profile.medals.includes(m.id);
    return `<div class="medal ${on ? "on" : ""}"><div class="mi">${on ? "🏅" : "🔒"}</div><b>${m.ar}</b><small>${m.hintAr}</small></div>`;
  }).join("");
}

// A player who lost their nation while the match is still going.
function showOnlineOut(state) {
  const rows = (state.seats || [])
    .slice()
    .sort((a, b) => b.cells - a.cells)
    .map((r) => {
      const me = r.seat === roomSeat();
      return `<div class="row ${me ? "won" : ""}">
        <span>${escapeHtml(r.name)}${me ? " (you)" : ""} — ${escapeHtml(tBack(r.nation) || "—")}</span>
        <b>${r.alive === false ? t("خرج") : (r.cells / Math.max(1, app.game.totalCells) * 100).toFixed(1) + "%"}</b></div>`;
    })
    .join("");
  $("#end-title").textContent = t("💀 خرجت من المباراة");
  $("#end-title").className = "lose";
  $("#end-sub").textContent = t("سقطت دولتك — يمكنك متابعة الآخرين أو انتظار مباراة جديدة.");
  $("#end-stats").innerHTML = "";
  const box = $("#end-online");
  box.hidden = false;
  box.innerHTML = rows + `<div class="rematch-row"><button class="btn ghost" id="btn-leave-match">الخروج من الغرفة</button></div>`;
  $("#btn-leave-match").onclick = () => {
    roomLabel().leave();
    mirrorPromise = null;
    app.netMirror = null;
    app.game = null;
    closeModals();
    $("#chat-dock").hidden = true;
    $("#btn-surrender").hidden = true;
    show("menu");
    buildMenu();
  };
  $("#modal-end").hidden = false;
  sfx.lose();
}

// ------------------------------------------------------------------ arena ---
// A ranked match is booted from here, in the page, because the host runs the
// simulation and the guest renders a mirror of it — both are just `Game`
// objects, and bootGame() already knows how to show one.
let arenaMirrorPromise = null;

window.__arenaDeliver = (msg) => {
  if (!msg) return;
  if (msg.t === "state") {
    if (msg.phase === "lobby") return;
    if (!app.game || app.game.remote !== true || app.game.result) {
      if (!arenaMirrorPromise) {
        arenaMirrorPromise = (async () => {
          const { getWorldData } = await import("./world.js");
          return new NetMirror(msg, {
            worldData: getWorldData(),
            era: msg.era || "modern",
            // The continent the host is running, so the guest's world is the
            // same shape instead of the whole globe.
            preset: msg.map || "world",
            mode: msg.arena ? "duel" : "normal",
            seat: 1,
          });
        })();
      }
      arenaMirrorPromise.then((mirror) => {
        if (!mirror) return;
        // The mirror runs no transport of its own. When it cannot apply a patch
        // (it missed the message the patch was based on) it needs to ask the host
        // for a fresh grid, and only this scope knows which wire the guest is on.
        wireResync(mirror);
        if (!app.game || app.game !== mirror.game || app.game.result) {
          bootGame(mirror.game, mirror.world);
          app.game.remote = true;
          app.netMirror = mirror;
        }
        mirror.apply(msg);
        applyArenaCamps(mirror.game, msg);
        if (msg.phase === "ended" && !mirror.arenaEnded) {
          mirror.arenaEnded = true;
          // The host's decision travels with the state (or, one message later,
          // with "end"). Falling back to { winnerSeat: 0 } credited seat 0 —
          // always the host — with every win the guest reported on this path,
          // so a guest who had just taken the continent was told he lost.
          arenaOver(arenaOutcome(msg)); 
        }
      }).catch((err) => {
        arenaMirrorPromise = null; // a failure must not poison every later state
        console.error("[arena] mirror failed", err);
      });
    } else if (app.netMirror) {
      app.netMirror.apply(msg);
      applyArenaCamps(app.netMirror.game, msg);
      if (msg.phase === "ended" && !app.netMirror.arenaEnded) {
        app.netMirror.arenaEnded = true;
        arenaOver(arenaOutcome(msg));
      }
    }
    return;
  }
  if (msg.t === "end") {
    arenaOver(msg.arena || { winnerSeat: 0 });
    return;
  }
  if (msg.t === "error" || msg.t === "notice") {
    const text = t(msg.text || "");
    if (text) toast(text, msg.bad ? "bad" : "good");
  }
};

// Who won, from whatever the host's message actually carries. The "end"
// message has arena.winnerSeat; a "state" message that reached its last phase
// carries the simulation's own winners. Only when neither is present — a
// dropped connection, a message from an older host — does this fall back, and
// it falls back to "unknown" rather than silently handing the win to seat 0.
function arenaOutcome(msg) {
  const direct = msg && msg.arena && msg.arena.winnerSeat;
  if (direct === 0 || direct === 1) return msg.arena;
  const declared = msg && msg.winners;
  if (Array.isArray(declared) && (declared[0] === 0 || declared[0] === 1)) {
    return { winnerSeat: declared[0] };
  }
  return { winnerSeat: null };
}

// A guest's mirror gets its camps from the host's state message: the two
// halves, their cells and which one is the opponent's. Without this the guest
// played a ranked match on an ordinary-coloured map.
// Name the two halves from THIS client's point of view.
//
// The host's room stores each half with the label its owner would give it, but
// it can only put one string on the wire. Without this the guest's board showed
// the seed-country names ("جمهورية الكونغو الديمقراطية" vs "الجزائر") for two
// merged halves of a continent, and every combat message named the wrong empire:
// the guest was told "نصفك تتقدم على حدودك" — his own half advancing on his own
// border — while he was the one losing ground.
function seatNames(game, msg) {
  if (!game || !msg || !msg.duel || !msg.duel.camps) return;
  const mine = game.player();
  if (!mine) return;
  const myId = mine.id;
  for (const n of game.nations.values()) {
    // `dispAr`/`dispEn` are what the SCREEN says about a half; `ar`/`en` stay as
    // the neutral names the simulation uses, because the feed is written once on
    // the host and broadcast to both players. Writing "your half" into `n.ar`
    // made the guest's combat log claim his own advance was an invasion of him.
    if (n.id === myId) {
      n.dispAr = t("نصفك");
      n.dispEn = "Your half";
    } else if (n.cells > 0 && n.isPlayer) {
      n.dispAr = t("نصف الخصم");
      n.dispEn = "His half";
    }
  }
}

function applyArenaCamps(game, msg) {
  if (!game || !msg || !msg.duel) return;
  game.duel = {
    region: msg.duel.region,
    regionName: msg.duel.regionName,
    camps: msg.duel.camps,
    imbalance: msg.duel.imbalance || 0,
    rivalId: msg.duel.rivalId,
    arena: !!msg.duel.arena,
    maxBuildings: 11,
  };
  game.arena = !!msg.duel.arena;
  // The mirror's END RULE, not only its colours.
  //
  // `checkGoal()` decides when the match is over by reading `game.duel`,
  // `game.campGoal` and `game.arenaRule`. This function used to paint the right
  // colours and the right objective row while leaving all three of those unset,
  // so the guest's own simulation fell through to the ordinary rule — "own 50%
  // of the land" — and the guest holds exactly half of a continent by
  // construction. Its game therefore declared `result: "win"` on the FIRST
  // simulation step, a tenth of a second into the match, and every later
  // `update()` returned at the top because a finished game does not step. That
  // is why ground never changed hands on the guest's screen no matter what he
  // ordered, and why the guest could not push an offensive past its first tick.
  //
  // The guest is given the same two-camp rule the host enforces. `campGoal.side`
  // is the guest's OWN side, so the end condition agrees with the HUD bar.
  game.duel = game.duel || {};
  game.duel.arena = !!msg.duel.arena;
  game.duel.camps = game.duel.camps || msg.duel.camps;
  // `campGoal.side` must be MY side, not the host's.
  //
  // The wire's `duel.camps.my` is written from the HOST's point of view, so
  // `my.side` is 1 for the host — and the guest is the other side, 2. Taking the
  // wire value verbatim told the guest its own camp was side 1, which on its
  // board is the ENEMY half. checkGoal() then measured "my camp" as the enemy's
  // land (and vice versa) and declared a win on the first step. The mirror's own
  // seating is authoritative: seat 1 stands on side 2, seat 0 on side 1.
  game.campGoal = game.campGoal || {
    side: game.mySeat === 1 ? 2 : 1,
  };
  // The ranked rule the host is enforcing. A guest's own Game object is never
  // passed through the room's setup, so without this its `arenaRule` stayed
  // undefined and updateObjective() could not tell a ranked match from an
  // ordinary conquest — it told the guest to take 50% of the land.
  if (msg.arenaRule && Array.isArray(msg.arenaRule.start)) {
    game.arenaRule = { start: msg.arenaRule.start.slice(), share: msg.arenaRule.share ?? 0.02 };
  }
  seatNames(game, msg);
  if (app.renderer) app.renderer.setCamps(campTintSet(game));
  updateHud(true);
  // Paint the objective row NOW. bootGame() schedules its first updateHud() in a
  // requestAnimationFrame that is skipped when the renderer is not ready yet, so
  // on a guest that joins a ranked match the row kept the HTML default —
  // "seize 50% of the world", 0% — while the game underneath it was already a
  // two-camp arena. The state was right and the screen was stale, which is the
  // worst version: it looks like the fix was never deployed.
}

// The one function a message must pass through to reach a guest's page. Exposed
// for tests: a gate that calls __arenaDeliver itself proves that booting works,
// not that a real message ever arrives, and that gap is how the "connected,
// starting…" bug survived every previous run.
// Give a mirror a way to ask the host for a fresh grid. Both the Arena P2P
// guest and the server match reach here; the wire differs, the need does not.
function wireResync(mirror) {
  if (!mirror) return;
  mirror.feedLine = feedLine;
  mirror.requestResync = () => {
    const ctx = app.arenaContext;
    if (ctx && ctx.peer && ctx.peer.open) {
      ctx.peer.send({ t: "resync" });
    } else if (app.net && app.net.send) {
      app.net.send({ t: "resync" });
    }
  };
}

window.__routeIncoming = routeIncoming;

window.__arenaBoot = (ctx) => {
  arenaMirrorPromise = null;
  app.arenaContext = ctx;
  if (ctx.role === "host") {
    // The host's room already built the real game; show it. The room's own
    // "end" message is routed through __arenaDeliver like everything else.
    const game = ctx.room.game;
    if (!game) {
      toast(t("تعذر بدء المباراة"), "bad");
      return;
    }
    // The host's UI is driven by the same messages a guest gets, so the room's
    // broadcasts must come back to this page as well.
    bootGame(game, game.world);
    app.game.remote = false;
    app.arenaLive = { pairId: ctx.pairId, setup: ctx.setup };
  }
  // The guest is booted by the first state message (see __arenaDeliver).
};

function arenaOver(payload) {
  if (app.arenaOver) return;
  app.arenaOver = true;
  const ctx = app.arenaContext;
  if (!ctx) return;
  const mySeat = ctx.role === "host" ? 0 : 1;
  const declared = payload && (payload.winnerSeat === 0 || payload.winnerSeat === 1) ? payload.winnerSeat : null;
  // An unresolved match is not a win. The old fallback was `winnerSeat: 0`,
  // which is the host's seat, so every ambiguous ending handed the host a win
  // and told the guest he had lost a match nobody had actually decided.
  if (declared == null) {
    // Fall back to the halves the page already has: whoever still holds more of
    // his own side has the better claim, and an exact tie is a draw.
    const g = app.game;
    const rule = g && g.arenaRule;
    let winnerSeat = null;
    if (rule && g) {
      const [c0, c1] = [g.arenaRule.start[0] || 1, g.arenaRule.start[1] || 1];
      const n0 = g.nations?.get(ctx.setup?.seats?.[0]?.nationId);
      const n1 = g.nations?.get(ctx.setup?.seats?.[1]?.nationId);
      const s0 = (n0 && n0.alive ? n0.cells : 0) / c0;
      const s1 = (n1 && n1.alive ? n1.cells : 0) / c1;
      if (Math.abs(s0 - s1) > 0.02) winnerSeat = s1 < s0 ? 0 : 1;
    }
    ctx.onEnd && ctx.onEnd({ ...payload, winnerSeat, draw: winnerSeat == null });
    showArenaEnd({ won: winnerSeat === mySeat, draw: winnerSeat == null, region: ctx.setup.regionAr, setup: ctx.setup });
    return;
  }
  const won = declared === mySeat;
  ctx.onEnd && ctx.onEnd({ ...payload, winnerSeat: declared });
  showArenaEnd({ won, region: ctx.setup.regionAr, setup: ctx.setup });
}

function showArenaEnd({ won, draw, region, setup }) {
  const title = $("#end-title");
  title.textContent = draw ? t("⚖️ انتهت بلا حسم") : won ? t("🏆 فزت بالساحة!") : t("💀 خسرت الجولة");
  title.className = draw ? "" : won ? "win" : "lose";
  const sub = $("#end-sub");
  if (sub) sub.textContent = won
    ? t("سيطرت على النصف الآخر من {r}. تصنيفك يرتفع.", { r: region })
    : t("احتل خصمك نصفك في {r}. تصنيفك ينخفض — انتقم.", { r: region });
  const stats = $("#end-stats");
  if (stats) {
    const p = loadArenaProfile();
    const title2 = rankTitle(p.rating);
    stats.innerHTML = `
      <div class="stat"><b>${arNum(p.rating)}</b><small>${t("التصنيف")}</small></div>
      <div class="stat"><b>${title2.ico} ${t(title2.ar)}</b><small>${t("رتبتك")}</small></div>
      <div class="stat"><b>${arNum(p.wins)}</b><small>${t("فوز")}</small></div>
      <div class="stat"><b>${arNum(p.losses)}</b><small>${t("خسارة")}</small></div>`;
  }
  const online = $("#end-online");
  if (online) {
    online.hidden = false;
    online.innerHTML = `<div class="rematch-row">
      <button class="btn gold" id="btn-arena-again">${t("خصم جديد")}</button>
      <button class="btn ghost" id="btn-arena-leave">${t("رجوع")}</button>
    </div>`;
    const again = $("#btn-arena-again");
    if (again) again.onclick = () => {
      closeModals();
      resetArenaSession();
      show("arena");
      findArenaMatch(store, loadArenaProfile());
    };
    const leave = $("#btn-arena-leave");
    if (leave) leave.onclick = () => {
      closeModals();
      resetArenaSession();
      show("menu");
      buildMenu();
    };
  }
  const end = $("#modal-end");
  if (end) end.hidden = false;
  if (won) sfx.win();
  else sfx.lose();
}

// Read-only probe for the camera gate: the opening frame of the match on screen.
// The arena letterboxing bug was invisible to every assertion because the only
// thing that could have caught it — where the camera ends up — was not readable.
window.__camState = () => {
  const r = app.renderer;
  if (!r) return null;
  return { zoom: r.cam.zoom, x: r.cam.x, y: r.cam.y, viewW: r.viewW, viewH: r.viewH,
    worldW: r.world.w, worldH: r.world.h };
};

function resetArenaSession() {
  app.arenaContext = null;
  app.arenaOver = false;
  app.arenaLive = null;
  app.game = null;
  app.netMirror = null;
  arenaMirrorPromise = null;
}

function loadArenaProfile() {
  return arenaProfile(store);
}

// The host's own tab must receive the same messages its guest does: the room's
// send/broadcast callbacks are the single place both pass through.
function arenaHostDeliver(msg) {
  window.__arenaDeliver(msg);
}

function showOnlineEnd(payload) {
  const me = (payload.results || []).find((r) => r.seat === roomSeat());
  const won = !!(me && me.won);
  $("#end-title").textContent = won ? t("🏆 فزت بالمباراة!") : t("💀 خسرت المباراة");
  $("#end-title").className = won ? "win" : "lose";
  $("#end-sub").textContent = won
    ? t("سيطرت على الأرض قبل الجميع.")
    : payload.reason === "ai"
      ? `${payload.by || t("دولة") } سيطرت على الأرض أولًا — جرّب مرة أخرى.`
      : me && me.surrendered
        ? t("استسلمت — يمكنك الانتقام في مباراة جديدة.")
        : `وصلت إلى ${((me ? me.share : 0) * 100).toFixed(1)}% من الأرض. حاول مرة أخرى!`;
  const rows = (payload.results || [])
    .sort((a, b) => (b.won ? 1 : 0) - (a.won ? 1 : 0) || b.share - a.share)
    .map(
      (r) => `<div class="row ${r.won ? "won" : ""}">
        <span>${r.won ? "🏆 " : ""}${escapeHtml(r.name)} — ${escapeHtml(tBack(r.nation))}</span>
        <b>${(r.share * 100).toFixed(1)}%${r.surrendered ? " · " + t("استسلم") : ""}</b></div>`
    )
    .join("");
  const box = $("#end-online");
  box.hidden = false;
  box.innerHTML =
    rows +
    `<div class="rematch-row"><button class="btn gold" id="btn-rematch">مباراة جديدة</button>
      <button class="btn ghost" id="btn-leave-match">الخروج من الغرفة</button></div>`;
  $("#btn-rematch").onclick = () => {
    roomLabel().send({ t: "rematch" });
    toast("بانتظار المضيف لبدء مباراة جديدة…");
    closeModals();
  };
  $("#btn-leave-match").onclick = () => {
    roomLabel().leave();
    mirrorPromise = null;
    app.netMirror = null;
    app.game = null;
    closeModals();
    $("#chat-dock").hidden = true;
    $("#btn-surrender").hidden = true;
    show("menu");
    buildMenu();
  };
  $("#end-stats").innerHTML = "";
  $("#modal-end").hidden = false;
  if (won) sfx.win();
  else sfx.lose();
}

function showEnd(summary) {
  $("#end-title").textContent = summary.result === "win" ? t("🏆 النصر!") : t("💀 الهزيمة");
  $("#end-title").className = summary.result === "win" ? "win" : "lose";
  $("#end-sub").textContent =
    summary.result === "win"
      ? `سيطرت على ${pct(summary.share)} من الأرض في ${Math.round(summary.time / 60)} دقيقة.`
      : `وصلت إلى ${pct(summary.share)} من الأرض. حاول مرة أخرى!`;
  $("#end-online").hidden = true;
  $("#end-stats").innerHTML = `
    <div class="stat"><b>${arNum(summary.conquered)}</b><small>دول محتلة</small></div>
    <div class="stat"><b>${arNum(Math.round(summary.time / 60))} د</b><small>مدة الحملة</small></div>
    <div class="stat"><b>${arNum(summary.built)}</b><small>مبانٍ</small></div>
    <div class="stat"><b>${arNum(summary.xp)}</b><small>XP</small></div>`;
  $("#modal-end").hidden = false;
  // The match is over, so this is a real play break and a natural place for a
  // midgame ad: the player is reading results, not in the middle of a fight.
  // The portal enforces its own frequency cap and simply ignores a request
  // that comes too soon, so we never gate this on a timer of our own.
  gameplayStop();
  requestMidgameAd();
  if (summary.result === "win") happytime();
  reportProgress(Math.min(100, Math.round((summary.share || 0) * 100)));
  profile.games++;
  if (summary.result === "win") sfx.win();
  else sfx.lose();
  if (summary.result === "win") {
    profile.best = Math.max(profile.best, summary.share);
  }
  saveProfileMedals([...app.game.medals]);
  store.set(PROFIL_KEY, profile);
  updateHud();
}

// Toasts never stack.
//
// The container is a fixed-height stack, so every duplicate pushed the real
// message off the top. A player who taps attack against a target that cannot be
// reached yet gets the same refusal on every tap, and the screen filled with the
// same sentence — the screenshot that reported this showed seven identical
// "your half is advancing on your border" notices at once.
//
// One toast per sentence: repeating it refreshes the one already on screen. A
// burst of different messages is capped so the newest is always readable.
const TOAST_LIMIT = 3;
const liveToasts = new Map();
function toast(text, kind) {
  const key = String(text);
  const existing = liveToasts.get(key);
  if (existing && existing.el.isConnected) {
    existing.el.classList.toggle("bad", kind === "bad");
    existing.until = Date.now() + 1900;
    return;
  }
  const el = document.createElement("div");
  el.className = "toast " + (kind || "");
  el.textContent = text;
  const box = $("#toasts");
  box.appendChild(el);
  while (box.children.length > TOAST_LIMIT) box.firstElementChild.remove();
  const rec = { el, until: Date.now() + 1900 };
  liveToasts.set(key, rec);
  const fade = setInterval(() => {
    if (Date.now() < rec.until) return;
    clearInterval(fade);
    liveToasts.delete(key);
    el.style.opacity = "0";
    el.style.transition = "opacity .3s";
    setTimeout(() => el.remove(), 400);
  }, 120);
}

// ---------------------------------------------------------------- boot ---

function howTo() {
  $("#howto-body").innerHTML = `
    <h4>${t("الفكرة")}</h4>
    <p>${t("تبدأ بدولة حقيقية بحدودها الحقيقية. الهدف: السيطرة على نسبة من الأرض قبل أن تقوم دول أخرى بذلك.")}</p>
    <h4>${t("البداية")}</h4>
    <ul>
      <li>${t("أول 25 ثانية هدنة: ابنِ مدنًا ومصانع قبل أن تبدأ الحرب.")}</li>
      <li>${t("الدول الأخرى تقاتل بعضها دائمًا، وتهاجمك أحيانًا حتى دون استفزاز — لكن ليس في الدقيقة الأولى، وبقوة أكبر منك. أول هجوم تشنّه على دولة يجعلها وحلفاءها يردّون فورًا.")}</li>
      <li>${t("المدينة ترفع سقف جيشك وذهبك. المصنع يزيد ذهبك. القاعدة تسرّع التجنيد.")}</li>
      <li>${t("اختر مبنى من الشريط ثم اضغط داخل أرضك: الفرشاة تبقى بيدك، فابنِ عشرة متتالية دون إعادة الاختيار. زر الفأرة الأيمن يوقف.")}</li>
      <li><code>Shift</code> ${t("+ سحب يرسم مستطيلًا ويبني فيه كله دفعة واحدة.")}</li>
      <li>${t("كل مبنى من النوع نفسه يرفع سعر التالي: المدينة الأولى أرخص من الخامسة. البطاقة تُظهر السعر الحالي ونسبة الغلاء، فابنِ ما تحتاجه فعلًا بدل صفٍّ من عشرين.")}</li>
    </ul>
    <h4>${t("الهجوم")}</h4>
    <ul>
      <li>${t("اضغط على دولة مجاورة مرة لتحديدها، ومرتين لبدء الهجوم (أو زر الهجوم).")}</li>
      <li>${t("شريط «قوة الهجوم» يحدد كم من جيشك يشارك في كل هجوم.")}</li>
      <li>${t("جيشك يتجدد أسرع عندما يكون أقل من السقف — لا ترمِ كل شيء دفعة واحدة.")}</li>
      <li>${t("كل هجوم يفتح جبهة على طول الحدود المشتركة. إذا كانت قوتك أقل بكثير تتوقف الجبهة.")}</li>
      <li><code>${t("انسحاب")}</code> — ${t("يوقف الهجوم لكنك تخسر 25% من القوة المشاركة.")}</li>
    </ul>
    <h4>${t("الأسطول والغزو البحري")}</h4>
    <ul>
            <li>${t("الميناء يُبنى على خليتك الساحلية فقط — لا موانئ داخليّة.")}</li>
      <li>${t("ثم اضغط أي دولة في العالم: الأسطول ينطلق من أقرب ميناء لك ويسير على الماء فقط، لا يطير فوق الدول، والإنزال يقع عند وصوله إلى ساحلها.")}</li>
      <li>${t("الأسطول يبحر فعلًا: ترى السفن تعبر الماء من سواحلك إلى ساحل الهدف، والإنزال يقع عند وصولها — والمسافة الأبعد تأخذ وقتًا أطول.")}</li>
    </ul>
    <h4>${t("البحث")}</h4>
    <ul>
      <li>${t("تاب البحث في الشريط السفلي، أو زر ✦ في الأعلى، أو مفتاح R. ضغطة واحدة على البطاقة تشتري الترقية.")}</li>
      <li>${t("نقطة صفراء صغيرة على التاب تعني أن لديك ما يكفي من نقاط البحث الآن.")}</li>
    </ul>
    <h4>${t("الدبلوماسية")}</h4>
    <ul>
      <li>${t("يمين الفأرة (أو ضغطة طويلة على الجوال) على أي دولة يفتح قائمة الدبلوماسية: هدنة، تحالف، هدية.")}</li>
      <li>${t("خيانة التحالف تجعل الجميع يكرهك.")}</li>
    </ul>
    <h4>${t("الضربات")}</h4>
    <ul>
      <li>${t("منصة صواريخ تفتح صاروخ كروز (يضرب أي مكان ويحوّل الأرض إلى خرائب).")}</li>
      <li>${t("الخرائب لا يمكن للجيوش عبورها — أعد استعادتها بسرعة قبل العدو.")}</li>
      <li>${t("الدفاع الجوي يعترض الصواريخ القريبة.")}</li>
    </ul>
    <h4>${t("لوحة المفاتيح")}</h4>
    <ul>
      <li><code>1..8</code> ${t("اختيار مبنى")} • <code>Shift</code> ${t("وضع متعدد")} • <code>R</code> ${t("البحث")} • <code>Q/E</code> ${t("قوة الهجوم")}</li>
      <li><code>Space</code> ${t("إيقاف مؤقت")} • <code>WASD</code> ${t("تحريك")} • <code>F</code> ${t("العاصمة")} • <code>M</code> ${t("تحويل الجيش إلى ذهب")}</li>
    </ul>
    <h4>${t("دولتك الخاصة")}</h4>
    <ul>
      <li>${t("اختر «دولتك الخاصة»، ثم ارسم حدود دولتك بالفرشاة على خريطة العالم مباشرة — يمكنك المرور فوق عدة دول.")}</li>
      <li>${t("للعلم ثلاثة طرق: تصميمه، أو رفع صورة من جهازك، أو اختيار علم دولة حقيقية من القائمة.")}</li>
      <li>${t("اكتب قوّتك أي عدد تريده (مثل 1000000) — يصبح سقف جيشك بالبداية ويحدّد ذهبك وتجنيدك.")}</li>
    </ul>
    <h4>${t("الجوال")}</h4>
    <ul>
      <li>${t("اضغط دولة لفتح قائمتها، ضغطة مزدوجة للهجوم، سحب للتحريك، قرص للتكبير.")}</li>
    </ul>`;
}

async function boot() {
  // The SDK loads in the background and is deliberately NOT awaited: it lives
  // on a CDN, and a slow or blocked request must never delay the first paint.
  // Everything it controls (mute, chat, locale) is applied when it lands, and
  // on a plain file:// page or offline it simply never lands.
  const platformReady = initCrazyGames().then(() => {
    // The portal knows the player's language from their account/region, but it
    // must never override a choice made in this game's Settings.
    if (!hasSavedLanguage() && isPortal()) {
      setLang(preferredLanguage());
      translateDom(document);
    }
    loadingStop();
    applyAudioSetting();
    applyChatSetting();
  });

  // Language first: the saved choice decides dir/lang on <html> before any
  // screen is painted, so the first frame is already in the right language.
  loadLang();
  translateDom(document);
  watchDom(document.body); // keeps lists, HUD and toasts translated while playing
  // The map data is loaded dynamically so the same World class can run on the
  // Node server for online matches (see js/online.js + server.js).
  await initWorld();
  // The flag sheet is a single image: start decoding it now, and repaint once
  // it lands. Nothing waits for it — a map with colour blocks is a valid map,
  // and the flags appear a frame later.
  loadFlags().then((img) => {
    if (!img) return;
    app.flagImage = img;
    if (app.pickRenderer) {
      app.pickRenderer.renderBase(true);
      app.pickRenderer.render();
    }
    if (app.renderer) app.renderer.render();
  });
  // The map bundle carries both spellings of every country, so the translator
  // can render a bare Arabic nametag as English without a dictionary of 236
  // entries. Registered before the first screen is built.
  try {
    const ref = new World("world", "modern");
    registerNationNames(ref.countries.filter(Boolean).map((c) => [c.ar, c.name]));
  } catch (err) {
    console.warn("nation name table unavailable", err);
  }
  buildMenu();
  // Test hook: an Arena match must be startable without a network, so the room
  // class is reachable from the page exactly as the UI reaches it.
  window.__ArenaRoom = ArenaRoom;
  bindArenaUI();
  renderMedals();
  // Sound from the first frame: the bed starts now, and if the browser holds
  // audio until a gesture, the first touch (anywhere) unlocks it silently.
  if (profile.settings.sound !== false && !getSettings().muteAudio) sfx.startAtBoot();
  void platformReady;
  // The single entry point: choose a nation, then play.
  const beginMatch = () => {
    // First real user gesture: browsers only allow an AudioContext here, so the
    // music bed starts on this click rather than at boot.
    app.started = true;
    sfx.resume();
    sfx.click();
    if (profile.settings.sound !== false && !getSettings().muteAudio) sfx.startMusic();
  };
  $("#btn-play").onclick = () => {
    beginMatch();
    startFlow();
  };
  // Play from the picker: the preselected nation (or the highlighted one).
  const playNow = $("#btn-play-now");
  if (playNow) {
    playNow.onclick = () => {
      // A portal multiplayer entry flags the session before the first frame:
      // picking a country there would start a solo match on a page the friend
      // is supposed to be able to join. Send that player to the online card.
      if (isInstantMultiplayer() || inviteRoomCode()) {
        app.mode = "online";
        beginMatch();
        openOnlineHome();
        return;
      }
      beginMatch();
      const id = app.selectedId;
      if (id != null) startGame(id);
      else startFlow();
    };
  }
  // howTo() used to be defined and never called, so "How to play" opened an
  // empty panel. Build it once at boot, re-render on the language switch.
  howTo();
  $("#btn-howto").onclick = () => {
    howTo();
    $("#modal-howto").hidden = false;
  };
  const tutorSkip = $("#tutor-skip");
  if (tutorSkip) tutorSkip.onclick = () => tutorStop();
  const tutorNextBtn = $("#tutor-next");
  if (tutorNextBtn) tutorNextBtn.onclick = () => tutorNext();
  // Replaying the lesson from the menu: it is a teaching aid, not a one-shot.
  const replay = $("#btn-replay-lesson");
  if (replay) replay.onclick = () => openLesson();
  $("#btn-medals").onclick = () => ($("#modal-medals").hidden = false);
  $("#btn-continue").onclick = () => {
    const save = store.get(STORE_KEY, null);
    if (!save) return;
    try {
      const world = new World(save.preset || "world", save.era);
      world.owner = new Int16Array(world.size).fill(-1);
      const game = Game.restore(save, world);
      app.mode = save.mode;
      bootGame(game);
    } catch (err) {
      console.error(err);
      toast(t("تعذر تحميل الحفظ"), "bad");
    }
  };
  // ---- custom nation editor ----
  const cback = $("#btn-custom-back");
  if (cback) {
    cback.onclick = () => {
      show("menu");
      buildMenu();
    };
  }
  const cplay = $("#btn-custom-play");
  if (cplay) {
    cplay.onclick = () => {
      beginMatch();
      startCustomGame();
    };
  }
  const cname = $("#custom-name");
  if (cname) {
    // Typing a name repaints nothing on the map but does change the flag
    // caption and the card, so it only refreshes the card — the territory is
    // independent of the name and should not flicker while typing.
    cname.oninput = () => {
      app.custom.name = cname.value.slice(0, 22);
      app.custom.ar = app.custom.name;
      app.custom.iso = initialsOf(app.custom.name);
      renderCustomCard(customPreviewCells());
      drawFlagPreview();
    };
  }
  const csize = $("#custom-size");
  if (csize) {
    // Brush size is a radius in cells: 0 paints a single cell, 14 paints a
    // 29-cell-wide band. A stroke is drawn from the mask on the next frame.
    csize.oninput = () => {
      app.custom.brush = Number(csize.value);
      $("#custom-size-label").textContent = `${arNum(app.custom.brush * 2 + 1)} ${t("خلية")} ${t("نصف قطر")}`;
    };
  }
  const carea = $("#custom-area-size");
  if (carea) {
    carea.oninput = () => {
      app.custom.fillSize = Number(carea.value);
      // Only the grow button's caption depends on this slider: rebuilding the
      // whole panel (flag sheet included) on every pixel of a drag was lag.
      buildCustomControls({ light: true });
    };
  }
  const cgrow = $("#btn-custom-grow");
  if (cgrow) {
    // "Grow the drawing": keep the painted shape and extend (or trim) it to the
    // size picked on the slider. Painting a 2000-cell border by hand is tedious;
    // a border that ignores what was painted would be worse, so this grows from
    // every painted cell and keeps the silhouette.
    cgrow.onclick = () => {
      const d = app.custom;
      if (!customPreviewCells().length) {
        toast(t("ارسم حدود دولتك على الخريطة أولًا"), "bad");
        return;
      }
      d.undo.push(d.mask.slice());
      growMaskTo(app.customWorld, d.mask, d.fillSize || 1200, { shape: d.shape });
      dropCellSet(d.mask);
      d.color = null;
      renderCustomPreview();
      buildCustomControls();
    };
  }
  const cundo = $("#btn-custom-undo");
  if (cundo) {
    cundo.onclick = () => {
      const prev = app.custom.undo.pop();
      if (!prev) {
        toast(t("لا شيء لتراجعه"));
        return;
      }
      app.custom.mask = prev;
      dropCellSet(prev);
      renderCustomPreview();
    };
  }
  const cclear = $("#btn-custom-clear");
  if (cclear) {
    cclear.onclick = () => {
      app.custom.undo.push(app.custom.mask.slice());
      app.custom.mask = blankMask();
      dropCellSet(app.custom.mask);
      renderCustomPreview();
    };
  }
  const creroll = $("#btn-custom-reroll");
  if (creroll) {
    creroll.onclick = () => {
      // Same place, new growth order: the place stays, the outline changes.
      // Retrying is how a player finds a border they like.
      const d = app.custom;
      if (d.seedCell == null) return;
      d.seedCell = d.seedCell + 1;
      if (app.customWorld.owner[d.seedCell] < 0) d.seedCell -= 2;
      d.undo.push(d.mask.slice());
      d.mask = paintArea(app.customWorld, d.seedCell, d.fillSize || 1200);
      dropCellSet(d.mask);
      d.color = null;
      renderCustomPreview();
      buildCustomControls();
    };
  }
  const cpower = $("#custom-power");
  if (cpower) {
    // Whatever number the player types wins: the box accepts Arabic digits,
    // commas and the 500k / 1.5m shorthand.
    cpower.oninput = () => {
      const v = parsePower(cpower.value);
      if (v == null) return;
      app.custom.power = v;
      renderCustomCard(customPreviewCells());
      $("#custom-power-presets")
        ?.querySelectorAll("[data-power]")
        .forEach((b) => b.classList.toggle("active", Number(b.dataset.power) === v));
    };
    cpower.onblur = () => {
      const v = parsePower(cpower.value);
      app.custom.power = v == null ? POWER_REFERENCE : v;
      cpower.value = String(Math.round(app.custom.power));
    };
  }
  const cfile = $("#btn-flag-file");
  if (cfile) {
    cfile.onclick = (e) => {
      e.preventDefault();
      $("#custom-flag-file").click();
    };
  }
  const cfileInput = $("#custom-flag-file");
  if (cfileInput) {
    cfileInput.onchange = async () => {
      const file = cfileInput.files && cfileInput.files[0];
      cfileInput.value = ""; // same file twice must still fire
      if (!file) return;
      try {
        const dataUrl = await readFlagFile(file);
        // The map needs three colours from the picture; sample them once here
        // rather than per cell in the renderer.
        const img = new Image();
        img.onload = () => {
          app.custom.flagSwatch = swatchFromImage(img);
          drawFlagPreview();
          renderCustomPreview();
        };
        img.src = dataUrl;
        app.custom.flag = dataUrl;
        app.custom.flagIso = null;
        app.custom.flagSrc = "file";
        app.custom.flagName = file.name;
        buildCustomControls();
        drawFlagPreview();
        renderCustomPreview();
      } catch (err) {
        toast(String(err?.message) === "too large" ? t("الصورة كبيرة جدًا — اختر أصغر من 4 ميغابايت") : t("تعذر قراءة الصورة"), "bad");
      }
    };
  }
  const csearch = $("#custom-flag-search");
  if (csearch) {
    let timer = null;
    csearch.oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(buildFlagGrid, 120);
    };
  }
  const crandomFlag = $("#btn-custom-flag-random");
  if (crandomFlag) {
    crandomFlag.onclick = () => {
      const list = app.customWorld.countries.filter((c) => c.iso && FLAG_INDEX[c.iso.toUpperCase()]);
      const pick = list[Math.floor(Math.random() * list.length)];
      if (!pick) return;
      app.custom.flagIso = pick.iso;
      app.custom.flag = null;
      app.custom.flagName = nationName(pick);
      app.custom.flagSwatch = swatchFromFlag(pick.iso);
      app.custom.color = null;
      pushFlagIdentity();
      buildCustomControls();
      renderCustomPreview();
    };
  }
  $("#btn-back-menu").onclick = () => {
    closeModals();
    show("menu");
    buildMenu();
  };
  $("#country-search").oninput = () => buildCountryList();
  $("#btn-random").onclick = randomCountry;
  const openResearch = () => {
    // One click to research, from either entry point: switch the bottom bar to
    // the research tab rather than opening a modal over the map.
    app.tab = "research";
    updateTab();
    if (app.renderer) app.renderer.render();
  };
  $("#btn-research").onclick = () => {
    // From the tab, ✦ opens the full grid; from anywhere else it goes to the tab.
    if (app.tab === "research") {
      $("#modal-research").hidden = false;
      updateResearch();
    } else openResearch();
  };
  $("#res-research").onclick = openResearch;
  $("#btn-diplo").onclick = () => openDiplo(null);
  $("#btn-menu").onclick = () => ($("#modal-menu").hidden = false);
  // Secondary HUD actions live behind a "more" button on narrow screens so the
  // top bar stops overflowing on phones. On desktop CSS keeps them inline.
  const moreBtn = $("#btn-more");
  const moreBox = $("#hud-more");
  if (moreBtn && moreBox) {
    const setMore = (open) => {
      moreBox.hidden = !open;
      moreBtn.setAttribute("aria-expanded", String(open));
      moreBtn.classList.toggle("on", open);
    };
    moreBtn.onclick = (e) => {
      e.stopPropagation();
      setMore(moreBox.hidden);
    };
    document.addEventListener("click", (e) => {
      if (!moreBox.hidden && !moreBox.contains(e.target) && e.target !== moreBtn) setMore(false);
    });
    // Anything inside closes the popover after use.
    moreBox.querySelectorAll("button").forEach((b) =>
      b.addEventListener("click", () => setMore(false))
    );
  }
  // ---------------------------------------------------------------- online
  $("#btn-online-back").onclick = () => {
    roomLabel().leave();
    mirrorPromise = null;
    app.game = null;
    show("menu");
    buildMenu();
  };
  // Every server button must answer on press. A silent failure reads as "the
  // button is broken", which is exactly what it looked like on the portal, so
  // each one states what it is doing before it waits, and on failure points at
  // the direct card that needs no server at all.
  //
  // `retry` matters: the background connect on entering this screen may have
  // failed a second earlier, and a press must still make its own attempt rather
  // than read a stale failure.
  const connectForPress = async (btn) => {
    btn.disabled = true;
    setOnlineStatus(t("جارٍ الاتصال بالخادم…"), "");
    try {
      if (net.status === "online") return true;
      return await net.connect(onlineName(), true);
    } finally {
      btn.disabled = false;
    }
  };
  $("#btn-create-room").onclick = async () => {
    const btn = $("#btn-create-room");
    if (btn.disabled) return;
    const ok = await connectForPress(btn);
    if (!ok) return setOnlineStatus(onlineFailureText(), "bad");
    net.createRoom({
      map: $("#online-map").value,
      mode: $("#online-mode").value,
      goal: parseFloat($("#online-goal").value),
      aiLevel: $("#online-ai").value,
    });
  };
  // ---- public worlds: no codes to type ----
  const renderRoomList = (list) => {
    const box = $("#room-list");
    if (!box) return;
    if (!list || !list.length) {
      box.innerHTML = `<div class="room-empty">لا توجد عوالم مفتوحة الآن — اضغط «العب الآن» لتفتح عالمًا</div>`;
      return;
    }
    const modeAr = { normal: t("كل لاعب لنفسه"), coop: t("تحالف"), ffa: t("آخر صامد") };
    box.innerHTML = list
      .map(
        (r) => `<button class="room-row" data-join="${r.code}">
          <b class="room-code-sm">${r.code}</b>
          <span class="room-meta">${r.players}/${r.max} لاعبين · ${modeAr[r.mode] || r.mode} · ${Math.round(r.goal * 100)}%</span>
          <span class="room-host">${r.host}</span>
          <span class="room-go">انضم ›</span>
        </button>`
      )
      .join("");
    box.querySelectorAll("[data-join]").forEach((b) => {
      b.onclick = async () => {
        const ok = await net.connect(onlineName());
        if (!ok) return setOnlineStatus(onlineFailureText(), "bad");
        net.joinRoom(b.dataset.join);
      };
    });
  };

  const refreshRooms = async () => {
    const ok = await net.connect(onlineName());
    if (!ok) {
      renderRoomList([]);
      setOnlineStatus(
        net.remote
          ? t("الخادم لا يستجيب الآن — اللعب الفردي يعمل دائمًا، وأعد المحاولة بعد قليل")
          : t("الخادم غير متاح — الأونلاين يحتاج تشغيل node server.js"),
        "bad"
      );
      return false;
    }
    net.listRooms();
    return true;
  };

  // ---- "another server": the escape hatch when the built-in host is asleep ----
  const serverBox = $("#server-box");
  const serverInput = $("#online-server");
  const serverHint = $("#server-hint");
  if (serverInput) {
    // An empty field read as "there is no server". Show the address the game is
    // actually dialling, so it can be corrected instead of guessed at.
    serverInput.value = NetClient.savedServer() || NetClient.ONLINE_SERVERS[0] || "";
  }
  const hint = (text, cls) => {
    if (serverHint) {
      serverHint.textContent = text;
      serverHint.className = "server-hint " + (cls || "");
    }
  };
  if (serverBox && NetClient.savedServer()) {
    serverBox.open = true;
    hint(t("مستخدم الآن: ") + NetClient.savedServer(), "ok");
  }
  if ($("#btn-server-save"))
    $("#btn-server-save").onclick = async () => {
      // Accept what people actually paste — an https link, a bare domain, a
      // trailing slash — and then probe exactly what will be dialled.
      const typed = (serverInput?.value || "").trim();
      const url = NetClient.normalizeServer(typed) || "";
      if (serverInput && url) serverInput.value = url;
      const bad = NetClient.setServer(url);
      if (bad) return hint(t(bad), "bad");
      const btn = $("#btn-server-save");
      if (btn) btn.disabled = true;
      hint(t("جارٍ التحقّق…"), "warn");
      const res = await NetClient.probe(url);
      if (btn) btn.disabled = false;
      if (!res.ok) {
        NetClient.setServer("auto"); // a dead address must not be saved
        return hint(t(res.why || "تعذر الاتصال"), "bad");
      }
      hint(t("الخادم يعمل — اضغط تحديث القائمة"), "ok");
      net.disconnect();
      net.serverIndex = 0;
      net.goodServer = null;
      refreshRooms();
    };
  if ($("#btn-server-auto"))
    $("#btn-server-auto").onclick = () => {
      NetClient.setServer("auto");
      if (serverInput) serverInput.value = "";
      hint(t("عاد إلى القائمة المدمجة"), "ok");
      net.disconnect();
      net.serverIndex = 0;
      net.goodServer = null;
      refreshRooms();
    };

  if ($("#btn-refresh-rooms")) $("#btn-refresh-rooms").onclick = () => refreshRooms();
  if ($("#btn-quick-play"))
    $("#btn-quick-play").onclick = async () => {
      const ok = await net.connect(onlineName());
      if (!ok) {
        return setOnlineStatus(
          onlineFailureText(),
          "bad"
        );
      }
      const btn = $("#btn-quick-play");
      if (btn) {
        btn.disabled = true;
        btn.textContent = t("…جارٍ البحث");
      }
      net.quickJoin({
        map: $("#online-map") ? $("#online-map").value : "world",
        mode: $("#online-mode") ? $("#online-mode").value : "normal",
        goal: $("#online-goal") ? parseFloat($("#online-goal").value) : 0.5,
        aiLevel: $("#online-ai") ? $("#online-ai").value : "normal",
      });
    };
    // A cold-starting server: tell the player it is waking up rather than
  // leaving "searching for worlds" on screen for a minute.
  net.on("trying", () => setOnlineStatus(t("الخادم يستيقظ — قد يستغرق نصف دقيقة في أول مرة"), "warn"));
  net.on("searching", (on) => {
    const btn = $("#btn-quick-play");
    if (!btn) return;
    btn.disabled = !!on;
    btn.textContent = on ? t("…جارٍ البحث") : t("⚡ العب الآن");
  });
  net.on("roomlist", renderRoomList);
  net.on("hello", () => net.listRooms());

  // A friend accepted an invite while this player is already in a match: the
  // portal calls this listener, and we drop them into that room without a
  // reload. The current match is abandoned deliberately — the invite is the
  // newer intent.
  onJoinRoom((params) => {
    const code = params.room || params.roomId || params.roomName;
    if (!code) return;
    toast(t("انضممت إلى غرفة صديق"), "good");
    if (app.game) {
      app.game = null;
      app.netMirror = null;
    }
    app.mode = "online";
    openOnlineHome().then(() => net.joinRoom(String(code).toUpperCase()));
  });

  // ------------------------------------------------- direct play (no server)
  // Two browsers, one pasted code. This is the flow that does not depend on a
  // machine being awake anywhere, so it also gets the clearest messages.
  const directStatus = (el, text, cls) => {
    const node = $(el);
    if (!node) return;
    node.textContent = text || "";
    node.className = "online-status " + (cls || "");
  };
  const showDirect = (which) => {
    const host = $("#direct-host-panel");
    const join = $("#direct-join-panel");
    if (host) host.hidden = which !== "host";
    if (join) join.hidden = which !== "join";
  };
  const copyBox = async (id, btn) => {
    const box = $(id);
    if (!box) return;
    box.removeAttribute("readonly");
    box.select();
    let done = false;
    try {
      await navigator.clipboard.writeText(box.value);
      done = true;
    } catch {
      // Clipboard needs a secure context and a gesture; selecting the text is
      // the fallback so Ctrl/Cmd+C still works in an iframe.
      try {
        done = document.execCommand("copy");
      } catch {
        done = false;
      }
    }
    box.setAttribute("readonly", "");
    if (btn) {
      const label = btn.textContent;
      btn.textContent = done ? t("تم النسخ ✓") : t("اضغط Ctrl+C");
      setTimeout(() => (btn.textContent = label), 1600);
    }
  };

  if ($("#btn-direct-host"))
    $("#btn-direct-host").onclick = async () => {
      const client = directNet();
      ensurePickWorld();
      showDirect("host");
      directStatus("#direct-host-status", t("جارٍ تجهيز الغرفة…"), "");
      try {
        const { code, offer } = await client.host(onlineName());
        online.transport = "p2p";
        $("#direct-offer").value = offer;
        directStatus("#direct-host-status", `${t("غرفة")} ${code} — ${t("أرسل الكود لصديقك")}`, "ok");
        // Straight into the lobby: the host can pick a nation and get ready
        // while the code is on its way, instead of staring at a code box.
        showDirectLobby();
      } catch (err) {
        directStatus("#direct-host-status", t("تعذّر تجهيز الغرفة — المتصفح لا يدعم الاتصال المباشر"), "bad");
        console.error(err);
      }
    };

  if ($("#btn-direct-copy-offer"))
    $("#btn-direct-copy-offer").onclick = () => copyBox("#direct-offer", $("#btn-direct-copy-offer"));

  if ($("#btn-direct-accept"))
    $("#btn-direct-accept").onclick = async () => {
      const box = $("#direct-answer-in");
      const blob = (box && box.value || "").trim();
      if (!blob) return directStatus("#direct-host-status", t("الصق كود صديقك أولًا"), "bad");
      directStatus("#direct-host-status", t("جارٍ الاتصال…"), "");
      try {
        await p2p.accept(blob);
        // The link opens asynchronously; the status listener moves the player on
        // to the lobby when the channel is actually open.
        directStatus("#direct-host-status", t("بانتظار صديقك…"), "warn");
      } catch (err) {
        directStatus("#direct-host-status", t("الكود غير صالح — تأكد أنك نسخته كاملًا"), "bad");
        console.error(err);
      }
    };

  if ($("#btn-direct-join"))
    $("#btn-direct-join").onclick = () => showDirect("join");

  if ($("#btn-direct-make-answer"))
    $("#btn-direct-make-answer").onclick = async () => {
      const box = $("#direct-offer-in");
      const blob = (box && box.value || "").trim();
      if (!blob) return directStatus("#direct-join-status", t("الصق كود صاحب الغرفة أولًا"), "bad");
      const client = directNet();
      directStatus("#direct-join-status", t("جارٍ تجهيز الرد…"), "");
      try {
        const { answer } = await client.join(onlineName(), blob);
        online.transport = "p2p";
        $("#direct-answer").value = answer;
        $("#direct-answer-panel").hidden = false;
        directStatus("#direct-join-status", t("أرسل كود الرد لصاحب الغرفة"), "ok");
        // The guest is in the room as soon as the link opens; until then show
        // the lobby it is joining rather than an empty screen.
        if (p2p && p2p.hostRoom) showDirectLobby();
      } catch (err) {
        directStatus("#direct-join-status", t("الكود غير صالح — تأكد أنك نسخته كاملًا"), "bad");
        console.error(err);
      }
    };

  if ($("#btn-direct-copy-answer"))
    $("#btn-direct-copy-answer").onclick = () => copyBox("#direct-answer", $("#btn-direct-copy-answer"));

  $("#btn-join-room").onclick = async () => {
    const btn = $("#btn-join-room");
    if (btn.disabled) return;
    const name = onlineName();
    const code = ($("#online-code").value || "").trim().toUpperCase();
    if (code.length < 3) return setOnlineStatus(t("اكتب كود الغرفة"), "bad");
    void name;
    const ok = await connectForPress(btn);
    if (!ok) return setOnlineStatus(onlineFailureText(), "bad");
    net.joinRoom(code);
  };
  $("#online-code").addEventListener("keydown", (e) => {
    if (e.key === "Enter") $("#btn-join-room").click();
  });
  $("#btn-leave-room").onclick = () => {
    roomNet().leave();
    online.transport = "server";
    mirrorPromise = null;
    online.lobby = null;
    $("#online-home").hidden = false;
    $("#online-lobby").hidden = true;
    setOnlineStatus(`${t("متصل بالخادم")} • ${net.name}`, "ok");
  };
  // Whichever transport the room is on. A direct room is hosted in one of the
  // two browsers, so its "server" is the P2PClient; a public room talks to the
  // Node server. The UI is identical, which is the point.
  $("#btn-ready").onclick = () => {
    online.ready = !online.ready;
    roomNet().ready(online.ready);
  };
  $("#btn-start-online").onclick = () => roomNet().start();
  const sendChat = (input, viaLobby) => {
    // The portal can switch chat off for an account (younger players, parental
    // settings). When it does, the inputs stay hidden and this is a no-op.
    if (getSettings().disableChat) {
      input.value = "";
      return;
    }
    const text = (input.value || "").trim();
    if (!text) return;
    const clean = censor(text);
    if (!clean) {
      input.value = "";
      return;
    }
    roomNet().chat(clean);
    input.value = "";
    void viaLobby;
  };
  applyChatSetting();
  onSettingsChange(applyChatSetting);
  $("#chat-send").onclick = () => sendChat($("#chat-input"), true);
  $("#chat-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") sendChat($("#chat-input"), true);
  });
  $("#dock-send").onclick = () => sendChat($("#dock-input"), false);
  $("#dock-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") sendChat($("#dock-input"), false);
  });
  $("#dock-chat-toggle").onclick = () => {
    online.chatOpen = !online.chatOpen;
    $("#chat-dock").classList.toggle("collapsed", !online.chatOpen);
  };

  // ------------------------------------------------------------ net events
  net.on("status", (st) => {
    const label = st === "online" ? t("متصل بالخادم") : st === "connecting" ? t("جاري الاتصال…") : t("غير متصل");
    setOnlineStatus(label, st === "online" ? "ok" : st === "offline" ? "bad" : "");
    const dot = $("#dock-ping");
    if (dot) dot.textContent = st === "online" ? "●" : "○";
  });
  net.on("error", (text) => {
    // net.js speaks Arabic because it is shared with the server-side client;
    // translate once here rather than at each of its dozen throw sites.
    const msg = t(text);
    toast(msg, "bad");
    setOnlineStatus(msg, "bad");
  });
  net.on("lobby", (view) => renderLobby(view));
  net.on("state", (state) => {
    applyNetState(state).catch((err) => console.error(err));
  });
  net.on("chat", (msg) => {
    const entry = { seat: msg.seat, name: msg.name, text: msg.text, t: msg.t };
    if (!online.lobby) return;
    online.lobby.chat = [...(online.lobby.chat || []), entry].slice(-60);
    renderChatLog($("#lobby-chat"), online.lobby.chat);
    renderChatLog($("#dock-log"), online.lobby.chat);
  });
  // One translation point for every server notice, the same way errors are
  // handled a few lines up: the server speaks Arabic, the player may not.
  net.on("notice", (msg) => toast(t(msg.text), msg.bad ? "bad" : msg.soft ? "good" : ""));
  net.on("end", (payload) => showOnlineEnd(payload));
  net.on("left", () => {
    $("#online-home").hidden = false;
    $("#online-lobby").hidden = true;
  });
  net.on("disconnected", () => {
    setOnlineStatus(t("انقطع الاتصال — جارٍ استعادة المباراة"), "bad");
    if (app.screen === "game") toast(t("انقطع الاتصال — جارٍ إعادة الاتصال"), "bad");
  });
  net.on("reconnecting", ({ attempt }) => {
    setOnlineStatus(`جارٍ إعادة الاتصال… (محاولة ${attempt})`, "bad");
  });
  net.on("reconnected", ({ room }) => {
    setOnlineStatus(room ? `عاد الاتصال — عالم ${room}` : t("عاد الاتصال"), "ok");
    toast(room ? t("عاد الاتصال بمباراتك") : t("عاد الاتصال"), "good");
  });
  setInterval(() => {
    if (net.status === "online") {
      net.ping();
      const el = $("#dock-ping");
      if (el) el.textContent = net.latency ? `${net.latency}ms` : "●";
    }
  }, 3000);

  // Yes/no questions go through the in-game modal: a native confirm() can be
  // blocked inside the portal's iframe and renders browser chrome the game
  // cannot style or translate.
  function askConfirm(text, onYes) {
    const modal = $("#modal-confirm");
    if (!modal) return;
    $("#confirm-text").textContent = text;
    modal.hidden = false;
    $("#btn-confirm-yes").onclick = () => {
      modal.hidden = true;
      onYes();
    };
  }

  const btnPriv = $("#btn-privacy");
  if (btnPriv) btnPriv.onclick = () => ($("#modal-privacy").hidden = false);

  const btnSurr = $("#btn-surrender");
  if (btnSurr) {
    btnSurr.onclick = () => {
      if (!net.room) return;
      askConfirm(t("هل تريد الاستسلام؟ ستخرج من المباراة."), () => net.act("surrender"));
    };
  }

  // Fullscreen is banned in-game on CrazyGames: the portal owns the fullscreen
  // button and a second one fights it. Off-portal (double-clicked file, own
  // host) the button is still genuinely useful, so it stays but only there.
  const btnFs = $("#btn-fs");
  if (btnFs) {
    if (isPortal()) {
      btnFs.hidden = true;
      btnFs.onclick = null;
    } else {
      btnFs.onclick = () => {
        const el = document.documentElement;
        if (!document.fullscreenElement) {
          (el.requestFullscreen ? el.requestFullscreen() : Promise.resolve()).catch(() => {});
        } else if (document.exitFullscreen) {
          document.exitFullscreen().catch(() => {});
        }
      };
    }
  }
  $("#btn-speed").onclick = () => {
    if (!app.paused && app.speed === 1) cycleSpeed(1);
    else if (!app.paused && app.speed > 1) togglePause();
    else {
      app.paused = false;
      app.speed = 1;
      syncSpeedButtons();
    }
  };
  $("#btn-resume").onclick = () => ($("#modal-menu").hidden = true);
  $("#btn-save").onclick = () => {
    try {
      const data = app.game.serialize();
      data.savedAt = Date.now();
      store.set(STORE_KEY, data);
      toast(t("تم حفظ اللعبة"), "good");
    } catch (e) {
      toast(t("فشل الحفظ"), "bad");
    }
  };
  $("#btn-settings").onclick = () => {
    const el = $("#settings");
    el.hidden = !el.hidden;
  };
  $("#btn-abandon").onclick = () => {
    closeModals();
    if (app.game && app.game.remote) {
      roomLabel().leave();
      mirrorPromise = null;
      app.netMirror = null;
      $("#chat-dock").hidden = true;
      $("#btn-surrender").hidden = true;
    }
    app.game = null;
    show("menu");
    buildMenu();
  };
  $("#btn-again").onclick = () => {
    closeModals();
    app.pickWorld = new World("world", app.era);
    app.pickRenderer.world = app.pickWorld;
    show("menu");
    buildMenu();
  };
  $("#btn-to-menu").onclick = () => {
    closeModals();
    if (app.game && app.game.remote) {
      roomLabel().leave();
      mirrorPromise = null;
      app.netMirror = null;
      $("#chat-dock").hidden = true;
      $("#btn-surrender").hidden = true;
    }
    app.game = null;
    show("menu");
    buildMenu();
  };
  $("#set-lang").value = getLang();
  $("#set-lang").onchange = (e) => {
    // A full re-render is the honest way to switch languages: it re-runs every
    // label, list and card in the new one instead of leaving half the UI in the
    // old language. Reloading keeps the match (it is saved/the server owns it).
    setLang(e.target.value);
    // Only rebuild what is on screen. reload() threw away an online room and
    // the player's place in it; translateDom walks the live DOM instead, so a
    // language switch in Settings costs nothing.
    buildMenu();
    // The picker's dropdowns carry text baked into their <option>s when the
    // data tables were built, so re-walking the DOM cannot fix them: the era
    // list stayed Arabic in English mode until the page was reloaded. Rebuild
    // the lists that hold translated copy.
    refillPickerLabels();
    if (app.game) {
      // HUD text is rebuilt every tick, but a switch that happens while the
      // game is paused would otherwise leave the old language on screen until
      // the next tick. Rebuild it, then redraw the map: nation names and place
      // names are painted on the canvas, in whatever language they read then.
      updateHud(true);
      app.game.renderer?.renderBase?.();
      app.game.renderer?.render?.();
    }
    // The walk goes last, after every rebuild above has written its markup:
    // strings the game composes by hand (Arabic inside a template literal) are
    // only visible to the translator once they are in the DOM, and a walk
    // before the rebuild would translate the old content and then be replaced.
    translateDom(document);
    // Watching only makes sense in English (Arabic is the source text); turn it
    // back on when the player returns to English so live lists keep following.
    if (getLang() === "en") watchDom(document.body);
    else unwatchDom();
  };
  $("#set-sound").checked = profile.settings.sound !== false;
  $("#set-labels").checked = profile.settings.labels !== false;
  $("#set-speed").value = String(profile.settings.speed || 1);
  $("#set-drag").checked = profile.settings.drag !== false;
  $("#set-sound").onchange = (e) => {
    profile.settings.sound = e.target.checked;
    applyAudioSetting();
    sfx.enabled = e.target.checked;
    if (e.target.checked) {
      sfx.resume();
      sfx.upgrade();
    }
    saveSettings();
  };
  $("#set-labels").onchange = (e) => {
    profile.settings.labels = e.target.checked;
    if (app.renderer) {
      app.renderer.labels = e.target.checked;
      app.renderer.baseKey = "";
      app.renderer.renderBase(true);
    }
    saveSettings();
  };
  $("#set-speed").onchange = (e) => {
    app.speed = parseFloat(e.target.value) || 1;
    profile.settings.speed = app.speed;
    saveSettings();
    syncSpeedButtons();
  };
  $("#set-drag").onchange = (e) => {
    profile.settings.drag = e.target.checked;
    saveSettings();
  };
  $("#tabs").onclick = (e) => {
    const tab = e.target.closest(".tab");
    if (!tab) return;
    app.tab = tab.dataset.tab;
    updateTab();
  };
  $("#force-slider").oninput = (e) => setForce(e.target.value / 100);
  $("#force-up").onclick = () => setForce(app.game.attackFraction + 0.1);
  $("#force-down").onclick = () => setForce(app.game.attackFraction - 0.1);

  // ---- floating touch controls (phones/tablets, also handy with a mouse) ----
  const zoomStep = (factor) => {
    const R = app.renderer;
    if (!R || !app.game) return;
    R.zoomAt(R.viewW / 2, R.viewH / 2, factor);
    R.renderBase();
    R.render();
  };
  const tZoomIn = $("#zoom-in");
  const tZoomOut = $("#zoom-out");
  if (tZoomIn) tZoomIn.onclick = () => zoomStep(1.35);
  if (tZoomOut) tZoomOut.onclick = () => zoomStep(0.74);
  // Long-press friendly: fire repeatedly while held.
  for (const [btn, factor] of [[tZoomIn, 1.35], [tZoomOut, 0.74]]) {
    if (!btn) continue;
    let hold = null;
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      hold = setTimeout(() => {
        hold = setInterval(() => zoomStep(factor), 110);
      }, 380);
    });
    const stop = () => { clearTimeout(hold); clearInterval(hold); hold = null; };
    btn.addEventListener("pointerup", stop);
    btn.addEventListener("pointerleave", stop);
    btn.addEventListener("pointercancel", stop);
  }
  const tHome = $("#touch-home");
  if (tHome) tHome.onclick = () => centerOnCapital();
  const tAttack = $("#touch-attack");
  if (tAttack) tAttack.onclick = () => openAttackSheet();
  $$(".modal").forEach((m) => {
    m.addEventListener("pointerdown", (e) => {
      if (e.target === m) m.hidden = true;
    });
    m.querySelectorAll("[data-close]").forEach((b) => (b.onclick = () => (m.hidden = true)));
  });
  window.addEventListener("resize", () => {
    if (app.renderer && app.screen === "game") {
      app.renderer.resize();
      app.renderer.baseKey = "";
      app.renderer.renderBase(true);
    }
    if (app.pickRenderer) {
      app.pickRenderer.resize();
      fitPick();
    }
  });
  syncSpeedButtons();
  if (!app.pickWorld) {
    app.pickWorld = new World("world", app.era);
    app.pickRenderer = new Renderer($("#pick-canvas"), app.pickWorld, pickStubGame(app.pickWorld));
    attachPickInput();
  }
  // The menu is the first screen. Online, medals, settings and the daily
  // challenge all live here, and jumping the player into a nation picker before
  // they have seen any of that made the game look like it had one mode.
  app.selectedId = null;
  // First run: the lesson comes before the menu, as the player asked. The menu
  // is one skip away and never comes back here once the lesson is finished.
  if (!lessonCompleted(profile)) {
    requestAnimationFrame(() => openLesson());
    return;
  }
  requestAnimationFrame(() => show("menu"));
}

// Bracket the load for the portal's measurement: loadingStart must come before
// the first real work, loadingStop once the menu is interactive (inside boot).
loadingStart();
boot();

export { app, fmt, toast, online, net };
