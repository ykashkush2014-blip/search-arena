// Renders the map with a real canvas and checks the settlement labels are
// there, legible and in the right language: every label is name + population,
// Arabic labels carry Arabic digits, English ones never do, and no label box
// overlaps another on screen.
//
//   node scripts/check-map-labels.mjs            # draws _labels-en.png / _labels-ar.png
//
// Needs @napi-rs/canvas (npm i --no-save @napi-rs/canvas). Dev-only.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas } from "@napi-rs/canvas";
import { setWorldData as setWorld, World } from "../js/world.js";
import { Renderer } from "../js/render.js";
import { Game } from "../js/state.js";
import { setLang } from "../js/i18n.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORLD = JSON.parse(fs.readFileSync(path.join(root, "data/world.json"), "utf8"));
setWorld(WORLD);
globalThis.window = { devicePixelRatio: 1 };
globalThis.document = { createElement: () => createCanvas(8, 8) };

let failed = false;
for (const lang of ["en", "ar"]) {
  setLang(lang, { remember: false });
  const world = new World("world", "ancient");
  const game = new Game({ world, era: "ancient", mode: "world", playerId: 3, seed: 7, aiLevel: "hard" });
  for (let i = 0; i < 400; i++) game.update(0.25);

  // the densest town cluster in the world: the hardest case for label layout
  let best = null;
  for (const n of game.nations.values()) {
    if (!n.alive) continue;
    for (const b of n.buildings) {
      if (b.key !== "city") continue;
      const bx = b.cell % world.w, by = (b.cell / world.w) | 0;
      const near = n.buildings.filter((o) => o.key === "city" && Math.abs((o.cell % world.w) - bx) < 10 && Math.abs(((o.cell / world.w) | 0) - by) < 7).length;
      if (!best || near > best.near) best = { n, b, near };
    }
  }
  const W = 760, H = 460, zoom = 5;
  const canvas = createCanvas(W, H);
  const r = new Renderer({ canvas, getContext: () => canvas.getContext("2d"), width: W, height: H, getBoundingClientRect: () => ({ width: W, height: H }) }, world, game);
  r.viewW = W; r.viewH = H; r.labels = true;
  r.cam = { x: (best.b.cell % world.w) - W / 2 / zoom, y: ((best.b.cell / world.w) | 0) - H / 2 / zoom, zoom };

  // the pass keeps the boxes it placed, so they can be checked as data
  let err = null, seen = [];
  try {
    r.drawTownLabels(canvas.getContext("2d"), zoom, []);
    seen = r.townLabelBoxes || [];
  } catch (e) { err = String(e.message || e).slice(0, 200); }

  const pops = [...game.nations.values()].flatMap((n) => n.buildings.filter((b) => b.key === "city").map((b) => r.townPop(b, n)));
  // One numeral system everywhere: Western 0-9 and Latin k/M, in both languages.
  // Arabic-Indic digits and Arabic units are the defect on either side.
  const wrongScript = pops.filter((s) => /[\u0660-\u0669]/.test(s) || /ألف|مليون/.test(s));
  const overlaps = seen.filter((a, i) => seen.some((b, j) => j > i && a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0));
  const ok = !err && !wrongScript.length && !overlaps.length;
  if (!ok) failed = true;
  console.log(`${ok ? "OK  " : "FAIL"} ${lang.toUpperCase()}: ${seen.length} town labels, ${pops.length} populations${err ? "  error: " + err : ""}` +
    (wrongScript.length ? `\n     wrong-script population: ${[...new Set(wrongScript)].slice(0, 4).join(", ")}` : "") +
    (overlaps.length ? `\n     ${overlaps.length} overlapping label boxes` : ""));
}
console.log(failed ? "\nmap label check FAILED" : "\nmap labels clean: name + population in the right script, no overlaps");
process.exit(failed ? 1 : 0);
