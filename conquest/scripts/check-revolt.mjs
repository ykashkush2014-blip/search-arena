// The revolution's numbers are the player's complaint: "the rebels are more
// than the army". A 50,000-strong country must rise with ~30,000 and leave the
// crown ~20,000 — rebels outnumbering the loyalists but never annihilating them.
// This gate pins the split so the numbers cannot drift back.
import fs from "node:fs";
import { createCanvas } from "@napi-rs/canvas";
globalThis.document = { createElement: () => createCanvas(1, 1) };
globalThis.window = { devicePixelRatio: 1, requestAnimationFrame: (f) => setTimeout(f, 16) };
globalThis.requestAnimationFrame = (f) => setTimeout(f, 16);
const base = new URL("../", import.meta.url).pathname;
const { setWorldData, World } = await import(base + "js/world.js");
const { spawnRebelNation } = await import(base + "js/unrest.js");
setWorldData(JSON.parse(fs.readFileSync(base + "data/world.json", "utf8")));

let failed = 0;
const ok = (cond, label, extra = "") => {
  console.log(`${cond ? "OK  " : "FAIL"} ${label}${extra ? ` — ${extra}` : ""}`);
  if (!cond) failed++;
};

// A game stub: spawnRebelNation only needs owners, nations, world, log, byId.
function fakeGame(parentCells, army) {
  const world = new World("world", "modern");
  const parent = {
    id: 7, alive: true, army, cells: parentCells, capital: 0, name: "Testland", color: [200, 80, 60],
    buildings: [], cities: [], ai: {}, def: null, happiness: 0,
  };
  const owners = new Int16Array(world.size).fill(-1);
  // Paint a block of land for the parent, big enough for a revolt.
  const w = world.w;
  let painted = 0;
  for (let y = 100; y < 400 && painted < parentCells; y++) {
    for (let x = 100; x < 400 && painted < parentCells; x++) {
      const i = y * w + x;
      if (world.owner[i] < 0) continue;
      owners[i] = parent.id;
      painted++;
    }
  }
  parent.cells = painted;
  const game = {
    world, owners, time: 0, nations: new Map([[parent.id, parent]]), byId: [],
    revolts: [], log: () => {}, declareWar: () => {}, player: () => null,
    feed: [], remote: false,
    // The two services spawnRebelNation asks the game for: create the nation
    // object, and move a cell to it.
    addNationFromDef(def) {
      const n = { ...def, alive: true, army: 0, buildings: [], cities: [], ai: {} };
      this.nations.set(n.id, n);
      this.byId[n.id] = n;
      return n;
    },
    refreshAgg() {},
    setOwner(cell, id) {
      this.owners[cell] = id;
      const n = this.byId[id];
      if (n) n.cells = (n.cells || 0) + 1;
      const prev = this.byId[this.world.owner[cell]];
      return true;
    },
  };
  game.byId[parent.id] = parent;
  return { game, parent };
}

for (const army of [50000, 14800, 3007]) {
  const { game, parent } = fakeGame(3000, army);
  const rebel = spawnRebelNation(game, parent, { shareAt: 0.46, armyShare: 0.6 });
  if (!rebel) {
    ok(false, `revolt spawns (army ${army})`);
    continue;
  }
  const r = rebel.army;
  const c = parent.army;
  ok(Math.abs(r + c - army) <= 1, `  army is conserved (${army})`, `${c} crown + ${r} rebels = ${r + c}`);
  ok(r > c, `  rebels outnumber the crown (${army})`, `${r} vs ${c}`);
  ok(r / (r + c) >= 0.55, `  rebels hold the majority (${army})`, `${((r / (r + c)) * 100).toFixed(0)}%`);
  ok(c >= Math.floor(army * 0.19), `  crown is not disarmed (${army})`, `${c} left`);
}

// The banner must say both numbers, so the player can see the split instead of
// guessing. (The string is what main.js renders; a missing key means the
// English build shows Arabic.)
const banner = fs.readFileSync(base + "js/main.js", "utf8");
ok(banner.includes("معهم {a}% من جيشك"), "revolt banner reports the army share");
const en = fs.readFileSync(base + "js/i18n-en.js", "utf8");
ok(en.includes("معهم {a}% من جيشك و{n}% من أرضك"), "revolt banner is translated");

console.log(failed ? `\n${failed} FAILED` : "\nrevolt split clean");
process.exit(failed ? 1 : 0);
