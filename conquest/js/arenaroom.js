// A ranked Arena match, run in the host's tab.
//
// This is the friendly-room transport (js/hostroom.js) with three differences,
// and only three:
//
//   1. The map is not a choice: it is the continent the computer picked for this
//      pair, and both players already know which one that is.
//   2. The two players are already assigned their nations — one half of the
//      continent each — so there is no picking and no ready-up.
//   3. The match begins as a war between the two halves, and it ends when one
//      player holds the other's half, not at a land percentage.
//
// Everything else is shared with the room code: the host's browser runs the
// simulation, broadcasts state, and applies the guest's intents through the same
// whitelist (applyAction). Writing a second online path would mean two rule
// books, and the guest would eventually see a different game from the host.

import { HostRoom } from "./hostroom.js";
import { Game } from "./state.js";
import { arenaSetup } from "./arena.js";
import { t } from "./i18n.js";
import { BALANCE } from "./data.js";
import { setWorldData, getWorldData } from "./world.js";

let worldReady = false;
function ensureWorld() {
  if (worldReady) return;
  const data = getWorldData();
  if (!data) throw new Error("world data is not loaded");
  setWorldData(data);
  worldReady = true;
}

export class ArenaRoom extends HostRoom {
  /**
   * @param {object} opts
   * @param {string} opts.pairId      both peers agree on this; picks the map
   * @param {string} opts.era
   * @param {string} opts.hostName
   * @param {string} opts.guestName
   * @param {(seat:number,msg:object)=>void} opts.send
   * @param {(msg:object)=>void} opts.broadcast
   */
  constructor(opts = {}) {
    super({
      code: opts.pairId,
      send: opts.send,
      broadcast: opts.broadcast,
      onLog: opts.onLog,
      onEnd: opts.onEnd,
    });
    ensureWorld();
    this.pairId = opts.pairId;
    this.era = opts.era || "modern";
    this.hostName = String(opts.hostName || "").slice(0, 18) || t("المضيف");
    this.guestName = String(opts.guestName || "").slice(0, 18) || t("الخصم");
    this.setup = arenaSetup(this.pairId, this.era);
    this.ranked = true;
    // Both players are present and committed the moment the match exists, so
    // the room starts full and ready rather than waiting for a lobby ritual.
    this.addPlayer(this.hostName, 0);
    const guest = this.addPlayer(this.guestName, null);
    this.guestSeat = guest ? guest.seat : 1;
    if (guest) {
      guest.ready = true;
      guest.nationId = this.setup ? this.setup.seats[1].nationId : null;
    }
    const host = this.players.find((p) => p.seat === 0);
    if (host) {
      host.ready = true;
      host.nationId = this.setup ? this.setup.seats[0].nationId : null;
    }
    // The map and the halves are fixed before the first message, so both sides
    // can draw the "you are gold, he is red" preview while connecting.
    this.map = this.setup ? this.setup.region : "world";
    this.goal = 0.5;
    this.aiLevel = "normal";
    this.mode = "arena";
  }

  // Paint each half onto its player's country.
  //
  // The cut is by *cell*, not by country, and that is the whole point of the
  // mode: the player asked for "each of them occupying 50% of the continent".
  // Cutting between whole countries cannot deliver that — Russia is 72% of
  // Europe, so one player inherited a fifth of the continent and the other four
  // fifths before a shot was fired. Cutting the land at the same geographic line
  // the picker draws gives two empires of almost exactly equal size on every
  // continent, and it makes the border the players see on the thumbnail the
  // border they actually start with.
  mergeCamps(world, setup) {
    const owner = world.owner;
    const split = setup.split;
    const w = world.w;
    const target = setup.seats.map((st) => st.nationId);
    // `mid` came from splitCamps: the land-balanced cut along the continent's
    // long axis. A country straddling it is divided, which is the honest way to
    // halve a continent whose biggest country is a third of it.
    // Keep the pre-merge ownership: the map is painted from it so each half
    // still shows the countries it is made of. Without this the whole continent
    // collapsed into two featureless blocks — the halves were the right size and
    // the right colours, but no country border survived the merge.
    const base = Int16Array.from(owner);
    const mid = split.cut;
    const keyOf = (i) => (split.axis === "x" ? i % w : (i / w) | 0);
    let a = 0, b = 0;
    for (let i = 0; i < world.size; i++) {
      const o = owner[i];
      if (o < 0) continue;
      const side = keyOf(i) < mid ? 0 : 1;
      owner[i] = target[side];
      if (side === 0) a++;
      else b++;
    }
    // Recount: the nation list, the goal and the renderer all read these.
    world.cellCount.fill(0);
    let active = 0;
    for (let i = 0; i < world.size; i++) {
      const o = owner[i];
      if (o >= 0) {
        world.cellCount[o]++;
        active++;
      }
    }
    world.cellsOfActive = active;
    // NB: the countries that lost every cell stay active on purpose. Game's
    // buildNations() and playable() derive the nation list from the land, so
    // turning them off is unnecessary — and the empty nations are what the two
    // players take from each other as the war moves.
    world.arenaBase = base;
    setup.worldCells = [world.cellCount[target[0]], world.cellCount[target[1]]];
    setup.balance = Math.abs(a - b) / Math.max(1, a + b);
    return setup.worldCells;
  }

  // Hand the match to the game. Called instead of HostRoom.buildGame().
  buildGame() {
    const setup = this.setup;
    if (!setup) throw new Error("arena setup failed");
    const world = setup.world;
    // Each player *is* his half. Giving a player one country out of his camp's
    // thirty made the match lopsided before it began: on Asia the two seeds came
    // out as Kazakhstan (11,854 cells) against China (34,227) while the camps
    // themselves were 48/52. Merging the camp into its player is also what the
    // player asked for in as many words — "each of them occupying 50% of the
    // continent" — so the two starting empires are the two halves.
    this.mergeCamps(world, setup);
    const seats = this.players.map((p) => {
      const mine = setup.seats.find((s) => s.seat === p.seat) || setup.seats[0];
      p.nationId = mine.nationId;
      return { id: p.seat, seat: p.seat, name: p.name, nationId: mine.nationId, ready: true, camp: mine.camp };
    });
    this.seats = seats;
    const lobby = {
      owner: 0,
      seats,
      chat: this.chat,
      // Both halves start at war: no truce to sit out.
      ceasefire: 0,
    };
    const game = new Game({
      world,
      era: this.era,
      mode: "arena",
      goal: 0.5,
      aiLevel: "normal",
      lobby,
      onlineMode: "duel",
    });
    this.game = game;
    game.lobby = lobby;
    game.seats = seats;
    // Which seat this host page is. Both ranked seats are human on this
    // simulation, so `player()` cannot be "the first human" here — it has to be
    // the seat the page is playing. See Game.player().
    game.mySeat = 0;
    game.lobby.initialOwners = game.snapshotOwnership();
    game.lobby.ceasefire = 0;
    game.onlinePhase = "lobby";
    // The camps: the same shape the daily mission uses, so the map paints two
    // colours, the AI treats campmates as friends, and no peace is possible
    // between the two sides.
    game.duel = {
      region: setup.region,
      regionName: setup.regionAr,
      maxBuildings: 11,
      camps: {
        my: { side: 1, nameAr: t("نصفك"), nameEn: "Your half", countries: [setup.seats[0].nationId], cells: setup.worldCells[0] },
        rival: { side: 2, nameAr: t("نصف الخصم"), nameEn: "His half", countries: [setup.seats[1].nationId], cells: setup.worldCells[1] },
        axis: setup.split.axis,
      },
      imbalance: setup.imbalance,
      rivalId: setup.seats[1].nationId,
      arena: true,
    };
    game.arena = true;
    // Stamp the sides. The players are on opposite sides; everyone else joins
    // one of the two camps, so the continent is a war between two alliances and
    // not a free-for-all with two humans in it.
    const playerSeatOf = new Map(seats.map((s) => [s.nationId, s.seat]));
    for (const n of game.nations.values()) {
      const seat = playerSeatOf.get(n.id);
      n.duelSide = seat === 1 ? 2 : 1;
    }
    // War everywhere between the halves, alliance everywhere inside one.
    for (const n of game.nations.values()) {
      for (const m of game.nations.values()) {
        if (n.id === m.id) continue;
        if (n.duelSide === m.duelSide) {
          n.ally.add(m.id);
          m.ally.add(n.id);
          n.allySince = n.allySince || {};
          n.allySince[m.id] = 0;
        } else {
          n.war.add(m.id);
          m.war.add(n.id);
        }
      }
    }
    game.warVersion = (game.warVersion || 0) + 1;
    // Compensation for a lopsided continent. Some continents simply do not
    // halve evenly (the Americas are 110k cells of north against 79k of south),
    // and a ranked match must not be decided by which half the computer drew.
    // The smaller half starts with more men in the field and more money — and,
    // unlike the daily mission, this includes the *player*, because here the
    // player is the half.
    const boost = Math.max(0, Math.min(0.55, setup.imbalance));
    if (boost > 0) {
      const small = setup.worldCells[0] <= setup.worldCells[1] ? setup.seats[0].nationId : setup.seats[1].nationId;
      const n = game.nations.get(small);
      if (n) {
        const cap = game.capacityOf(n);
        n.army = Math.max(n.army, Math.floor(cap * (0.45 + boost * 0.7)));
        n.gold += Math.round(1200 + 5000 * boost);
      }
    }
    // The ranked end rule: one player must hold the other player's half. A
    // player who is left with almost nothing of his own half has lost — the
    // same 2% rule the daily mission uses, so a corner of resistance does not
    // keep a decided match alive.
    game.arena = true;
    // Each player is a whole half of the continent, so the HUD must not call him
    // "Kazakhstan" after his flag while his land is half of Asia. The two
    // empires are named after the halves they hold; the seed country only
    // supplies the flag and the capital.
    // Each half is stored on the wire with the name its OWNER would use for it,
    // and a client relabels both from its own seat (see seatNames()). Naming
    // them here from the host's point of view meant the guest read his own half
    // as "your half" on the host's board and the host's half as "his half", so
    // every message about the war named the wrong empire — including
    // "your half is advancing on your border", logged on the guest when he was
    // the one being invaded. The wire only carries the seed countries, so the
    // label has to be derived per viewer, not baked in here.
    setup.seats.forEach((st, i) => {
      const n = game.nations.get(st.nationId);
      if (!n) return;
      // The wire carries a NEUTRAL name per half, keyed by side. Possessive names
      // ("your half", "his half") are only correct for one reader, and the host's
      // simulation writes its feed once for both players: every message then
      // argued about the wrong empire. seatNames() re-labels both halves on each
      // client from its own seat, so the sim keeps a stable, unambiguous name.
      n.ar = t(i === 0 ? "النصف الأول" : "النصف الثاني");
      n.en = i === 0 ? "Half 1" : "Half 2";
      n.arenaHalf = i;
      n.halfNameAr = [t("النصف الأول"), t("النصف الثاني")];
      n.halfNameEn = ["Half 1", "Half 2"];
    });
    game.arenaRule = { start: setup.worldCells.slice(), share: 0.02 };
    game.checkArena = () => {
      if (game.result) return;
      const [a, b] = setup.seats.map((st) => game.nations.get(st.nationId));
      if (!a || !b) return;
      const total = Math.max(1, setup.worldCells[0] + setup.worldCells[1]);
      // The floor that ends a duel outright. 2% of the whole board left a beaten
      // player holding 98% of a continent, so the match ran on long after it was
      // decided — cleanup, not a finish. 6% ends it when the war is lost.
      const floor = Math.max(1, Math.round(total * (BALANCE.arenaEndFloor ?? 0.06)));
      const aCells = a.alive ? a.cells : 0;
      const bCells = b.alive ? b.cells : 0;
      if (bCells <= floor && aCells > floor) game.finish("win", { winners: [0] });
      else if (aCells <= floor && bCells > floor) game.finish("win", { winners: [1] });
    };
    game.onEnd = () => {
      this.phase = "ended";
      game.onlinePhase = "ended";
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      this.broadcast({ t: "end", standings: this.standings(), arena: this.arenaPayload() });
      this.onEnd();
    };
  }

  // What both sides need to settle the rating. Sent with "end" so the guest
  // does not have to trust a number the host computed for him: it recomputes
  // from these three inputs locally.
  arenaPayload() {
    const setup = this.setup;
    const winnerSeat = this.winnerSeat();
    return {
      pairId: this.pairId,
      region: setup.region,
      winnerSeat,
      winner: setup.seats[winnerSeat]?.nationId,
      seats: setup.seats.map((s) => ({ seat: s.seat, nationId: s.nationId, camp: s.camp })),
      camps: setup.split.camps.map((c) => c.cells),
    };
  }

  // Seat 0 or 1. Decided by which half is gone, not by which player is alive:
  // a player can lose his capital before he loses his last cell, and the match
  // is still his to win.
  winnerSeat() {
    const game = this.game;
    if (!game) return 0;
    // The simulation already decided the winner: checkArena() calls
    // finish("win", { winners: [seat] }) the moment one half is down to its
    // floor. That is the authoritative answer, and it is the only one that
    // survives a tie — which is exactly what the start of every match is,
    // 50/50 by construction. Comparing cell counts instead meant a match could
    // end with the guest credited for a win the host had just taken.
    const declared = game.winners;
    if (Array.isArray(declared) && declared.length) {
      const seat = Number(declared[0]);
      if (seat === 0 || seat === 1) return seat;
    }
    // No declared winner (a surrender or a disconnect, which finish() handles
    // elsewhere): fall back to the halves, and break a tie by seat 0 rather than
    // by whichever number came out one cell larger.
    const cellsOfSeat = (seat) => {
      let n = 0;
      for (const nat of game.nations.values()) {
        if ((nat.seat === seat || (seat === 0 ? nat.duelSide === 1 : nat.duelSide === 2)) && nat.alive) n += nat.cells;
      }
      return n;
    };
    const a = cellsOfSeat(0);
    const b = cellsOfSeat(1);
    if (a === b) return 0;
    return b < a ? 0 : 1;
  }

  start() {
    if (this.game && this.phase === "playing") return t("المباراة بدأت");
    try {
      this.buildGame();
    } catch (err) {
      this.phase = "lobby";
      return String(err && err.message ? err.message : err);
    }
    // startOnline() is what turns the lobby into a live match: it clears the
    // truce, hands each human their nation and — the part that was missing —
    // lets the AI start thinking. Without it the room broadcast a still map and
    // the two players watched an empty continent for the whole match.
    const started = this.game.startOnline();
    if (started) {
      this.phase = "lobby";
      return String(started);
    }
    this.game.onlinePhase = "playing";
    this.phase = "playing";
    this.lastGridAt = 0;
    this.lastGridVersion = -1;
    // The very first state message decides whether the guest can draw a map:
    // without the ownership grid the mirror has nations but no land, and the
    // guest sat in front of a black rectangle until the two-second resend. Send
    // a full grid first, and only then start the clock.
    this.lastGridAt = 0;
    this.lastGridVersion = -1;
    this.broadcastState();
    this.startClock();
    return null;
  }
}
