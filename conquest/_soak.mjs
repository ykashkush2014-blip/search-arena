// Quick regression soak: every mode still runs, and the custom mode runs with a
// painted border and a typed power.
import fs from "node:fs";
import { setWorldData, World } from "./js/world.js";
import { Game } from "./js/state.js";
import { brushCells, maskCells, applyCustomNation } from "./js/custom.js";
setWorldData(JSON.parse(fs.readFileSync("data/world.json", "utf8")));
const run = (label, game) => {
  let err = null;
  try { for (let i = 0; i < 4 * 240; i++) game.update(0.25); } catch (e) { err = e; }
  const p = game.player();
  console.log(`${err ? "FAIL" : "OK  "} ${label}: player ${p ? (p.alive ? "alive" : "dead") : "none"}, ` +
    `cells ${p ? p.cells : 0}, cap ${p ? p.cap : 0}${err ? " — " + err.message : ""}`);
  return !err;
};
let ok = true;
for (const preset of ["world", "europe", "africa"]) {
  const w = new World(preset, "modern");
  const pick = w.playable().sort((a, b) => b.cells - a.cells)[2];
  const g = new Game({ world: w, era: "modern", mode: "normal", goal: 0.5, aiLevel: "normal", playerId: pick.id, seed: 11 });
  g.startCeasefire(25);
  ok = run(`world/${preset} as ${pick.name}`, g) && ok;
}
for (const power of [2000, 1000000]) {
  const w = new World("custom", "modern");
  const seed = w.capitalCandidate(w.countries.find((c) => c.name === "Egypt").id);
  const mask = new Uint8Array(w.size);
  brushCells(w, mask, seed % w.w, (seed / w.w) | 0, 18, true);
  const nat = applyCustomNation(w, { name: "Painted", power }, maskCells(mask));
  const g = new Game({ world: w, era: "modern", mode: "custom", goal: 0.5, aiLevel: "normal", playerId: nat.id, seed: 5 });
  const p = g.nations.get(nat.id);
  p.cap = g.capacityOf(p);
  p.army = Math.floor(p.cap * 0.5);
  g.startCeasefire(25);
  ok = run(`custom power ${power} (${nat.cells} cells)`, g) && ok;
}
console.log(ok ? "\nsoak clean" : "\nsoak FAILED");
process.exit(ok ? 0 : 1);
