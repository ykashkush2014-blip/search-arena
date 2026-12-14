// Host-authoritative match, running in the host's own browser tab.
//
// This is the same idea as server.js — one process owns the simulation, receives
// intents, and broadcasts state a few times a second — except the "process" is
// the host's tab and the "wire" is a WebRTC data channel (js/p2p.js). It reuses
// the browser's own `Game` and `World` classes, which are the same modules the
// Node server imports, so the rules cannot drift between the two transports.
//
// The message shapes are deliberately identical to server.js: hello/create/join/
// pick/ready/start/act/chat/lobby/state/end. A client (NetMirror + main.js) does
// not know, and must not care, which of the two it is talking to.
import { World, setWorldData, getWorldData } from "./world.js";
import { Game } from "./state.js";
import { t } from "./i18n.js";

// The simulation step. This was 250 ms, which made everything on the map arrive
// in four visible jumps a second: the front advanced a quarter-second of fighting
// at a time, army counters ticked in lumps, and progress bars lurched. Twelve
// steps a second. Each one is ~0.25 ms of work (measured), so this costs the host
// about 3 ms/s of CPU and removes the stutter entirely.
const TICK_MS = 80;
// The host tab is the server now, so it also pays the bandwidth of the whole
// ownership grid. Sending the full 1.8M-cell grid every tick would be ~24 KB
// times four per second per guest for nothing: the map barely changes between
// ticks. Two seconds between grid resends, and no grid at all when nothing
// moved, keeps a phone connection comfortable.
const GRID_RESEND_MS = 2000;

// Same rule the server uses to hand out starting nations, including the
// "spread out, not all in Europe" intent.
const START_PICKS = ["Germany", "France", "Brazil", "Japan", "Egypt", "Turkey", "Mexico", "India"];

function pickStartNation(world, seed, count) {
  const pool = world
    .playable()
    .filter((c) => c.cells >= 150 && c.cells <= 12000 && c.neighbors.length >= 2)
    .sort((a, b) => a.id - b.id);
  const idx = (seed * 37 + count * 11) % Math.max(1, pool.length);
  return pool.length ? pool[idx].id : world.playable()[0].id;
}

function defaultStartNation(world) {
  for (const name of START_PICKS) {
    const c = world.countries.find((x) => x && x.name === name && world.active[x.id] && world.cellCount[x.id] > 0);
    if (c) return c.id;
  }
  const pool = world.playable().filter((c) => c.cells > 120).sort((a, b) => b.cells - a.cells);
  return pool.length ? pool[Math.floor(pool.length / 2)].id : 0;
}

// The world data ships with the page (data/world-data.js), and world.js keeps a
// single module-level copy. Host and mirror both read it from there; setWorldData
// only has to run once, and only if nothing has loaded it yet.
let worldReady = false;
function ensureWorld() {
  if (worldReady) return;
  const data = getWorldData();
  if (!data) throw new Error("world data is not loaded");
  setWorldData(data);
  worldReady = true;
}

const worldCache = new Map();
function worldFor(map, era) {
  ensureWorld();
  const key = `${map}|${era}`;
  if (!worldCache.has(key)) worldCache.set(key, new World(map, era));
  return worldCache.get(key);
}

// --- ownership on the wire -------------------------------------------------
// Identical encoding to server.js: run-length of (zigzag owner, run length),
// base64. Kept in sync deliberately — a patch from one must read in the other.
function zig(v) {
  return v < 0 ? -v * 2 - 1 : v * 2;
}
function writeVarint(out, n) {
  let v = n >>> 0;
  while (v > 0x7f) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
}
function b64(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}
function encodeOwners(game, grid0) {
  const grid = grid0 || game.owners;
  const out = [];
  let prev = -2;
  let run = 0;
  for (let i = 0; i < grid.length; i++) {
    const v = grid[i];
    if (v === prev) run++;
    else {
      if (prev !== -2) {
        writeVarint(out, zig(prev));
        writeVarint(out, run);
      }
      prev = v;
      run = 1;
    }
  }
  if (prev !== -2) {
    writeVarint(out, zig(prev));
    writeVarint(out, run);
  }
  return b64(out);
}

// Delta patches.
//
// The full grid is 108 KB on an arena map, and the host used to re-send it every
// two seconds (plus on every ownership change). Over a WebRTC data channel that
// is ~434 KB/s during a war — enough to fill the send buffer, delay every state
// message behind it, and make the match lurch instead of run. The guest has had
// a `decodePatch()` for this format all along, but nothing ever produced one.
//
// A patch is the list of cells that changed owner since the last full grid:
// (zigzag(cellIndex - previous), zigzag(owner)), base64. A minute of fighting
// moves a few hundred cells, so this is tens of bytes where the grid is 108 KB.
function encodePatch(game, from, to) {
  const out = [];
  let prev = 0;
  for (let i = 0; i < to.length; i++) {
    if (to[i] === from[i]) continue;
    writeVarint(out, zig(i - prev));
    writeVarint(out, zig(to[i]));
    prev = i;
  }
  return b64(out);
}

// --- the room --------------------------------------------------------------

export class HostRoom {
  /**
   * @param {object} opts
   * @param {string} opts.code          the four-letter room tag players share
   * @param {(seat:number, msg:object)=>void} opts.send   deliver one message
   * @param {(msg:object)=>void} opts.broadcast          deliver to everyone
   * @param {(text:string)=>void} [opts.onLog]
   * @param {()=>void} [opts.onEnd]
   */
  constructor(opts = {}) {
    this.code = opts.code || "ROOM";
    this.sendTo = opts.send || (() => {});
    this.broadcastFn = opts.broadcast || (() => {});
    this.onLog = opts.onLog || (() => {});
    this.onEnd = opts.onEnd || (() => {});
    this.players = []; // { seat, name, connected, ready, nationId }
    this.game = null;
    this.phase = "lobby"; // lobby | playing | ended
    this.chat = [];
    this.map = "world";
    this.era = "modern";
    this.goal = 0.5;
    this.aiLevel = "normal";
    this.mode = "normal";
    this.timer = null;
    this.lastGridAt = 0;
    this.lastGridVersion = -1;
    this.baseVersion = 0;
    this.notice = "";
  }

  // ---------------------------------------------------------------- seats ---

  get hostSeat() {
    return this.players.length ? this.players[0].seat : 0;
  }

  addPlayer(name, seatWanted = null) {
    const known = seatWanted != null ? this.players.find((p) => p.seat === seatWanted) : null;
    if (known) {
      known.connected = true;
      if (this.game) this.game.setSeatDisconnected(known.seat, false);
      this.log(t("{n} عاد إلى الغرفة", { n: known.name }));
      this.broadcastLobby();
      return known;
    }
    if (this.phase !== "lobby" && this.phase !== "ended") return null;
    const used = new Set(this.players.map((p) => p.seat));
    let seat = 0;
    while (used.has(seat)) seat++;
    const player = {
      seat,
      name: String(name || "Player").slice(0, 18),
      connected: true,
      ready: false,
      nationId: null,
    };
    this.players.push(player);
    this.players.sort((a, b) => a.seat - b.seat);
    this.log(`${player.name} joined room ${this.code}`);
    return player;
  }

  removePlayer(seat) {
    const p = this.players.find((x) => x.seat === seat);
    if (!p) return;
    if (this.phase === "playing" && this.game) {
      p.connected = false;
      this.game.setSeatDisconnected(seat, true);
      this.notice = `${p.name} disconnected — the AI commands their nation`;
      this.broadcast({ t: "notice", text: this.notice });
      this.broadcastState();
      return;
    }
    this.players = this.players.filter((x) => x.seat !== seat);
    if (!this.players.length) this.destroy();
    else this.broadcastLobby();
  }

  log(text) {
    this.chat.push({ seat: -1, name: "room", text, at: Date.now(), t: "chat" });
    this.chat = this.chat.slice(-60);
    this.broadcast({ seat: -1, name: "room", text, at: Date.now(), t: "chat" });
    this.onLog(text);
  }

  broadcast(obj) {
    this.broadcastFn(obj, this);
  }

  send(seat, obj) {
    this.sendTo(seat, obj, this);
  }

  // -------------------------------------------------------------- protocol ---
  // Mirrors setupClient() in server.js message for message.
  handle(seat, msg) {
    const player = this.players.find((p) => p.seat === seat);
    if (!player) return;
    switch (msg.t) {
      case "hello":
        player.name = String(msg.name || player.name || "Player").slice(0, 18);
        this.send(seat, { t: "hello", name: player.name, online: true });
        this.broadcastLobby();
        break;
      case "resync":
        // The guest could not apply a patch (it lost the message the patch was
        // based on). Send it a full grid at once instead of making it wait two
        // seconds for the scheduled resend — two seconds of a board that is
        // visibly wrong is long enough to lose a war.
        this.resyncGrids();
        break;
      case "pick":
        this.handlePick(player, msg.nationId);
        break;
      case "ready":
        player.ready = !!msg.ready;
        // Mirror it onto the game's seat list too: that is the copy
        // startOnline() reads, and the two must never disagree.
        {
          const row = this.game && this.game.lobby && this.game.lobby.seats?.find((s2) => s2.id === seat);
          if (row) row.ready = player.ready;
          const built = this.seats && this.seats.find((s2) => s2.id === seat);
          if (built) built.ready = player.ready;
        }
        this.broadcastLobby();
        break;
      case "start":
        if (seat !== this.hostSeat) return this.send(seat, { t: "error", text: t("فقط صاحب الغرفة يبدأ") });
        {
          const err = this.start();
          if (err) this.broadcast({ t: "error", text: err });
        }
        break;
      case "act":
        if (!this.game || this.phase !== "playing") return;
        {
          // The guest's seat is an index into the room's player list; the
          // simulation finds a human by `lobby.seats[].id`. Those agree only as
          // long as the room never hands out a seat twice, so look the nation up
          // through the lobby row the game actually built.
          const n = this.nationForSeat(seat);
          if (!n) {
            this.send(seat, { t: "notice", text: t("دولتك غير موجودة في هذه المباراة"), bad: true });
            return;
          }
          const err = applyAction(this.game, n, msg);
          if (err) this.send(seat, { t: "notice", text: err, bad: true });
        }
        break;
      case "chat": {
        const text = String(msg.text || "").slice(0, 160);
        if (!text) return;
        const entry = { seat, name: player.name, text, at: Date.now(), t: "chat" };
        this.chat.push(entry);
        this.chat = this.chat.slice(-60);
        this.broadcast(entry);
        this.broadcastLobby();
        break;
      }
      case "leave":
        this.removePlayer(seat);
        this.send(seat, { t: "left" });
        break;
      default:
        break;
    }
  }

  handlePick(player, nationId) {
    const id = Number(nationId);
    if (!Number.isFinite(id)) {
      this.send(player.seat, { t: "notice", text: t("دولة غير معروفة"), bad: true });
      return;
    }
    // A pick on a nation that is not on this map would start the player
    // nowhere. Reject it with a reason instead of accepting and failing later.
    let onMap = true;
    try {
      const world = worldFor(this.map, this.era);
      onMap = !!(world && world.countries[id] && (world.active ? world.active[id] : true));
    } catch {
      onMap = true;
    }
    if (!onMap) {
      this.send(player.seat, { t: "notice", text: t("هذه الدولة ليست على هذه الخريطة"), bad: true });
      return;
    }
    if (this.players.some((p) => p !== player && p.nationId === id)) {
      this.send(player.seat, { t: "notice", text: t("الدولة محجوزة"), bad: true });
      return;
    }
    player.nationId = id;
    player.ready = false;
    this.send(player.seat, { t: "notice", text: "تم اختيار دولتك", bad: false });
    this.broadcastLobby();
  }

  // ----------------------------------------------------------------- start ---

  start() {
    if (this.game && this.phase === "playing") return t("المباراة بدأت");
    if (this.players.length < 2) return t("تحتاج لاعبين اثنين على الأقل");
    // Name who is holding the match up: "not everyone is ready" left the host
    // with no way to tell whether the button was broken or the friend forgot.
    const waiting = this.players.filter((p) => !p.ready && p.connected);
    if (waiting.length)
      return t("{who} — {state} بعد", {
        who: waiting.map((p) => p.name).join(", "),
        state: waiting.length > 1 ? t("لم يجهزوا") : t("لم يجهز"),
      });
    this.phase = "playing";
    this.buildGame();
    const err = this.game.startOnline();
    if (err) {
      this.phase = "lobby";
      this.game.onlinePhase = "lobby";
      return err;
    }
    this.game.onlinePhase = "playing";
    this.lastGridAt = 0;
    this.lastGridVersion = -1;
    this.broadcastLobby();
    this.broadcastState();
    this.startClock();
    return null;
  }

  startClock() {
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  buildGame() {
    const world = worldFor(this.map, this.era);
    const taken = new Set();
    let seats = this.players.map((p) => {
      let id = p.nationId;
      if (id == null || !world.active[id] || taken.has(id)) {
        id = world.active[defaultStartNation(world)] ? defaultStartNation(world) : pickStartNation(world, p.seat + 3, this.players.length);
        while (taken.has(id)) id = pickStartNation(world, id + 1, this.players.length + 1);
      }
      taken.add(id);
      p.nationId = id;
      // `id` is the seat index the simulation reads (`Game` maps a nation to a
      // human by matching lobby.seats[].id). `seat` is kept too because the UI
      // and the lobby view use that name.
      return { id: p.seat, seat: p.seat, name: p.name, nationId: id, ready: !!p.ready };
    });
    // The game validates `startOnline()` against *these* seats, so readiness has
    // to live here, not only on the room's player records. Before this, the room
    // said "everyone is ready" and the game said "not every player is ready",
    // because the seats were built at join time with `ready: false` and never
    // updated afterwards.
    const readyOf = (seat) => {
      const p = this.players.find((x) => x.seat === seat);
      return !!(p && p.ready);
    };

    this.seats = seats;
    const lobby = {
      owner: this.hostSeat,
      seats: seats.map((st) => ({ ...st, ready: readyOf(st.seat) })),
      chat: this.chat,
    };
    this.game = new Game({
      world,
      era: this.era,
      mode: "world",
      goal: this.goal,
      aiLevel: this.aiLevel,
      lobby,
      onlineMode: this.mode,
    });
    this.game.lobby = lobby;
    seats = lobby.seats;
    this.game.lobby.initialOwners = this.game.snapshotOwnership();
    this.game.lobby.ceasefire = 25;
    this.game.onlinePhase = "lobby";
    this.game.onEnd = () => {
      this.phase = "ended";
      this.game.onlinePhase = "ended";
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      this.broadcast({ t: "end", standings: this.standings() });
      this.onEnd();
    };
  }

  tick() {
    if (!this.game || this.phase !== "playing") return;
    const t0 = Date.now();
    try {
      this.game.update(TICK_MS / 1000);
    } catch (err) {
      console.error("[p2p room] update failed:", err);
      return;
    }
    const spent = Date.now() - t0;
    if (spent > TICK_MS) this.game.update(Math.min(1, (spent - TICK_MS) / 1000));
    if (this.game.result) {
      this.phase = "ended";
      return;
    }
    this.broadcastState();
  }

  // ------------------------------------------------------------- snapshots ---

  // One lookup used everywhere: seat -> nation. The simulation stores the link
  // on the nation (`n.seat`), and the lobby row carries the id we assigned at
  // start; asking both keeps the room correct even mid-transition.
  nationForSeat(seat) {
    if (!this.game) return null;
    const direct = this.game.nationOfSeat(seat);
    if (direct) return direct;
    const row = this.seats && this.seats.find((s2) => s2.id === seat);
    return row && row.nationId != null ? this.game.byId[row.nationId] || null : null;
  }

  lobbyView(viewerSeat) {
    const game = this.game;
    let world = null;
    try {
      world = worldFor(this.map, this.era);
    } catch {
      world = null;
    }
    const nationInfo = (seat, nationId) => {
      const n = this.nationForSeat(seat);
      if (n) {
        return {
          nationId: n.id,
          nation: n.ar,
          iso: n.def.iso,
          color: n.def.color,
          difficulty: n.def.difficulty,
          cells: n.cells,
          start: { x: n.def.x, y: n.def.y },
        };
      }
      const id = nationId != null ? nationId : null;
      const c = id != null && world ? world.countries[id] : null;
      return {
        nationId: id,
        nation: c ? c.ar : null,
        iso: c ? c.iso : "",
        color: c ? c.color : null,
        difficulty: c ? c.difficulty : 1,
        cells: c ? c.cells : 0,
        start: c ? { x: c.x, y: c.y } : null,
      };
    };
    const viewer = this.players.find((p) => p.seat === viewerSeat) || null;
    return {
      room: this.code,
      phase: this.phase,
      map: this.map,
      era: this.era,
      goal: this.goal,
      mode: this.mode,
      aiLevel: this.aiLevel,
      hostSeat: this.hostSeat,
      seats: this.players.map((p) => ({
        seat: p.seat,
        name: p.name,
        ready: !!p.ready,
        connected: p.connected,
        eliminated: false,
        ...nationInfo(p.seat, p.nationId ?? null),
      })),
      chat: this.chat,
      you: viewer ? viewer.seat : null,
      me: viewer
        ? { seat: viewer.seat, name: viewer.name, ready: !!viewer.ready, isHost: viewer.seat === this.hostSeat }
        : null,
      notice: this.notice || "",
    };
  }

  broadcastLobby() {
    for (const p of this.players) this.send(p.seat, { t: "lobby", ...this.lobbyView(p.seat) });
  }

  standings() {
    if (!this.game) return [];
    return this.players.map((p) => {
      const n = this.nationForSeat(p.seat);
      return { seat: p.seat, name: p.name, cells: n ? n.cells : 0, alive: n ? n.alive : false };
    });
  }

  snapshotState() {
    const game = this.game;
    if (!game) return null;
    let seats = this.players.map((p) => {
      const n = this.nationForSeat(p.seat);
      return {
        seat: p.seat,
        name: p.name,
        connected: p.connected,
        nationId: n ? n.id : null,
        nation: n ? n.ar : null,
        iso: n && n.def ? n.def.iso : "",
        color: n && n.def ? n.def.color : null,
        alive: n ? n.alive : false,
        out: game.surrendered.has(p.seat),
        cells: n ? n.cells : 0,
        army: n ? Math.round(n.army) : 0,
        cap: n ? Math.round(n.cap || 0) : 0,
        gold: n ? Math.round(n.gold) : 0,
        research: n ? Math.round(n.research) : 0,
        buildings: n ? n.buildings.length : 0,
        wars: n ? [...n.war].length : 0,
      };
    });
    const warsBySeat = this.players.map((p) => {
      const n = this.nationForSeat(p.seat);
      return [p.seat, n ? [...n.war] : []];
    });
    return {
      t: "state",
      time: Math.round(game.time * 100) / 100,
      phase: game.onlinePhase,
      // The map has to travel with the state. Without these three fields a
      // guest knows his nation and his cells but not that the match is ranked,
      // which continent it is, or which half is his — so the Arena map painted
      // as an ordinary 236-country world and the camps were invisible.
      arena: !!game.arena,
      mode: game.mode,
      map: game.world ? game.world.preset : null,
      era: game.era,
      // The countries each half is built from, as they were before the merge.
      // The guest paints its half's hue from the camps but its shape from this,
      // so without it the guest's continent came out as two flat blocks while
      // the host saw the countries inside each half.
      duel: game.duel
        ? {
          region: game.duel.region,
          regionName: game.duel.regionName,
          arena: !!game.duel.arena,
          rivalId: game.duel.rivalId != null ? game.duel.rivalId : null,
          camps: game.duel.camps || null,
          imbalance: game.duel.imbalance || 0,
        }
        : null,
      result: game.result,
      winners: game.winners || null,
      // The ranked win rule itself, not just a boolean: a guest can only say
      // "hold your half" if it knows how big each half started. Without this
      // the guest's HUD fell back to the conquest goal and told him to take
      // 50% of the land while the match was decided by his half being taken.
      arenaRule: game.arenaRule
        ? { start: game.arenaRule.start.slice(), share: game.arenaRule.share }
        : null,
      goal: game.goal,
      ceasefireLeft: Math.round(game.ceasefireLeft * 10) / 10,
      seats,
      ownerVersion: game.ownerVersion,
      attacks: seatAttacks(game),
      warsBySeat: Object.fromEntries(warsBySeat),
      feed: game.feed.slice(0, 12),
      offers: game.offers.map((o) => ({ id: o.id, from: o.from, to: o.to, type: o.type })),
      chat: this.chat,
    };
  }

  // Per-seat state. The owner (host) is a normal player here — it renders the
  // real Game it is simulating, not a mirror — so this exists for the guests.
  stateForSeat(base, seat) {
    const n = this.nationForSeat(seat);
    return {
      ...base,
      you: seat,
      nation: n
        ? {
          id: n.id,
          cells: n.cells,
          army: Math.round(n.army),
          cap: Math.round(n.cap || 0),
          gold: Math.round(n.gold),
          research: Math.round(n.research),
          tech: n.tech,
          buildings: n.buildings.map((b) => [b.key, b.cell, b.level, Math.round(b.cd * 10) / 10]),
          wars: [...n.war],
          allies: [...n.ally],
          alive: n.alive,
          out: this.game.surrendered.has(seat),
          capital: n.capital,
          stats: n.stats,
        }
        : null,
    };
  }

  // Repair every client's grid now, not at the next scheduled resend.
  //
  // A guest that cannot apply a patch asks for this. It MUST be a broadcast: the
  // delta base is shared, so handing one seat a fresh grid at a new version
  // would leave the others one version behind and cascade into a resync loop.
  // Sending the grid to everyone costs one 108 KB message on a rare packet loss
  // and keeps every client on the same version.
  resyncGrids() {
    if (!this.game || this.phase !== "playing") return;
    this.gridVersion = (this.gridVersion || 0) + 1;
    const pub = this.snapshotState();
    if (!pub) return;
    const base = this.game.world && this.game.world.arenaBase;
    const withGrid = {
      ...pub,
      owners: encodeOwners(this.game),
      ownersVersion: this.gridVersion,
      arenaBase: base ? encodeOwners(this.game, base) : undefined,
    };
    this.sentGrid = Int16Array.from(this.game.owners);
    this.lastGridAt = Date.now();
    this.lastGridVersion = this.game.ownerVersion;
    for (const p of this.players) {
      if (!p.connected) continue;
      this.send(p.seat, this.stateForSeat(withGrid, p.seat));
    }
  }

  broadcastState() {
    const pub = this.snapshotState();
    if (!pub) return;
    const now = Date.now();
    const moved = this.lastGridVersion !== this.game.ownerVersion;
    // A full grid only when a client could not have the previous one: at the
    // start, or after a resend window long enough that its copy may be stale
    // (a dropped patch leaves the guest's board wrong forever otherwise).
    const full = !this.sentGrid || now - this.lastGridAt > GRID_RESEND_MS;
    let withGrid;
    if (full) {
      this.gridVersion = (this.gridVersion || 0) + 1;
      // The pre-merge countries ride only with a full grid. They never change
      // during a match, and at 56 KB they were the largest field in every state
      // message — sent four times a second, forever, for data that had not moved.
      const base = this.game.world && this.game.world.arenaBase;
      withGrid = {
        ...pub,
        owners: encodeOwners(this.game),
        ownersVersion: this.gridVersion,
        arenaBase: base ? encodeOwners(this.game, base) : undefined,
      };
      this.sentGrid = Int16Array.from(this.game.owners);
      this.lastGridAt = now;
      this.lastGridVersion = this.game.ownerVersion;
    } else if (moved) {
      // Only what changed. This is the difference between 108 KB and ~40 bytes
      // on a tick where a few hundred cells changed hands.
      const delta = encodePatch(this.game, this.sentGrid, this.game.owners);
      // A patch is not always smaller: a breakthrough can flip tens of thousands
      // of cells at once. When it costs more than the grid it replaces, send the
      // grid — a delta exists to save bandwidth, not to honour a format.
      if (delta.length * 4 > this.sentGrid.length * 3) {
        this.gridVersion = (this.gridVersion || 0) + 1;
        withGrid = { ...pub, owners: encodeOwners(this.game), ownersVersion: this.gridVersion };
      } else {
        withGrid = { ...pub, ownersDelta: delta, ownersFrom: this.gridVersion };
        this.gridVersion = (this.gridVersion || 0) + 1;
      }
      this.sentGrid = Int16Array.from(this.game.owners);
      this.lastGridVersion = this.game.ownerVersion;
    } else {
      withGrid = { ...pub };
    }
    for (const p of this.players) {
      if (!p.connected) continue;
      this.send(p.seat, this.stateForSeat(withGrid, p.seat));
    }
  }

  destroy() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

function seatAttacks(game) {
  const out = [];
  for (const a of game.attacks) {
    if (!a.active) continue;
    out.push({
      id: a.id,
      a: a.attacker.id,
      d: a.defender.id,
      troops: Math.round(a.troops),
      ratio: Math.round((a.ratio || 0) * 100) / 100,
      naval: a.naval,
      landing: a.landingAt,
      from: a.attacker.seat,
      to: a.defender.seat,
      // The front itself, not its size.
      //
      // This used to publish `a.fronts.length` — a NUMBER. The client assigns
      // `state.attacks[].fronts` to its own attack objects and the renderer walks
      // it as a list of [myCell, enemyCell] pairs, so a number became one
      // placeholder point: a single banner per offensive, usually far off screen.
      // The host's own board drew 220 banners along the same front, so the whole
      // visual language of the war — the marching columns, the defended border —
      // existed only for the host. Measured: host saw a 220-point front, the
      // guest saw 1 point. Both now see the same line.
      fronts: a.fronts.slice(0, 220).map((p2) => [p2[0], p2[1]]),
    });
    if (out.length > 160) break;
  }
  return out;
}

// Same table as server.js applyAction(): one place decides which game methods an
// intent is allowed to reach, so a hostile guest cannot call arbitrary code.
function applyAction(game, n, msg) {
  switch (msg.a) {
    case "attack": {
      const target = game.byId[Number(msg.target)];
      if (!target) return "دولة غير موجودة";
      const frac = Math.min(1, Math.max(0.05, Number(msg.frac) || 0.5));
      return game.launchAttack(n, target, frac);
    }
    case "build": {
      if (!["city", "factory", "lab", "port", "base", "bunker", "silo", "aa"].includes(msg.key)) return "مبنى غير معروف";
      return game.build(n, msg.key, Number(msg.cell));
    }
    case "upgrade": {
      const b = n.buildings.find((x) => x.cell === Number(msg.cell));
      if (!b) return "لا يوجد مبنى هنا";
      return game.upgradeBuilding(n, b);
    }
    case "research":
      return game.doResearch(n, String(msg.key));
    case "strike":
      return game.launchStrike(n, Number(msg.cell), msg.kind === "nuke" ? "nuke" : "missile");
    case "reclaim":
      return game.reclaim(n, Number(msg.cell));
    case "reinforce": {
      const a = msg.id != null ? game.attackById(Number(msg.id)) : null;
      return game.fortify(n, a ? a.id : null);
    }
    case "retreat": {
      const a = game.attackById(Number(msg.id));
      if (!a || a.attacker !== n) return "هجوم غير موجود";
      game.retreat(a.id);
      return null;
    }
    case "declaw": {
      const target = game.byId[Number(msg.target)];
      if (!target) return "دولة غير موجودة";
      if (!game.canDeclare(n, target)) return "لا يمكن إعلان الحرب الآن";
      game.declareWar(n, target);
      return null;
    }
    case "offer": {
      const type = ["ceasefire", "alliance", "gift"].includes(msg.kind) ? msg.kind : null;
      if (!type) return "عرض غير معروف";
      return game.propose({ type, from: n.id, to: Number(msg.target) });
    }
    case "callallies": {
      const target = game.byId[Number(msg.target)];
      if (!target || !target.alive) return "هدف غير صالح";
      return game.callAllies(target);
    }
    case "answer": {
      const offer = game.offers.find((o) => o.id === Number(msg.id));
      if (!offer || offer.to !== n.id) return "عرض غير صالح";
      game.answerOffer(offer.id, !!msg.accept);
      return null;
    }
    case "melt":
      n.melt = !!msg.on;
      return null;
    // The people's three lines and the appeasement payment. Same validation as
    // everywhere else: a guest sends an intent, the host applies it to the
    // nation it actually owns.
    case "policy": {
      const key = ["tax", "wages", "shopTax"].includes(msg.key) ? msg.key : null;
      if (!key) return "سياسة غير معروفة";
      const v = Math.max(0, Math.min(10, Math.round(Number(msg.value) || 0)));
      n[key] = v;
      return null;
    }
    case "calm":
      return game.calmPeople(n);
    case "surrender": {
      game.surrendered.add(n.seat);
      n.isPlayer = false;
      n.ai = null;
      game.log(t("{n} استسلمت — خرج صاحبها من المباراة", { n: n.en || n.ar }), "bad", { seat: n.seat });
      game.checkOnlineEnd();
      return null;
    }
    default:
      return "أمر غير معروف";
  }
}

export { applyAction, worldFor, pickStartNation };
