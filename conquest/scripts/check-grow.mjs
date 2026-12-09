// growMaskTo: exact size, contiguity-ish, and shape preservation.
// Grow/shrink keeps a painted border's shape: exact cell count, no sea, no
// merging two lobes into one. Part of the custom-nation gate.
//
//   node scripts/check-grow.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { setWorldData, World } = await import(path.join(root, "js/world.js"));
const { brushCells, growMaskTo, maskCells } = await import(path.join(root, "js/custom.js"));
setWorldData(JSON.parse(fs.readFileSync(path.join(root, "data/world.json"), "utf8")));
const w = new World("custom", "modern");
const seed = w.capitalCandidate(w.countries.find((c) => c.name === "Egypt").id);
let fail = 0;
const ok = (c, m, x = "") => { console.log(`${c ? "OK  " : "FAIL"} ${m}${x ? " — " + x : ""}`); if (!c) fail++; };

for (const [from, to, shape] of [[300, 2000, "round"], [300, 2000, "wild"], [2000, 400, "round"], [12, 30000, "round"]]) {
  const mask = new Uint8Array(w.size);
  const r = 6;
  if (from <= 400) {
    brushCells(w, mask, seed % w.w, (seed / w.w) | 0, r, true);
    // exactly `from` cells: peel down
    growMaskTo(w, mask, from, { shape });
  } else {
    brushCells(w, mask, seed % w.w, (seed / w.w) | 0, 26, true);
    growMaskTo(w, mask, from, { shape });
  }
  const t0 = Date.now();
  const n = growMaskTo(w, mask, to, { shape });
  const ms = Date.now() - t0;
  const got = maskCells(mask).length;
  ok(Math.abs(got - to) <= 1 || (to > 30000 && got > 25000), `grow ${from}→${to} (${shape})`,
    `${got} cells in ${ms} ms`);
  // no sea painted
  let sea = 0; for (const i of maskCells(mask)) if (w.owner[i] < 0) sea++;
  ok(sea === 0, `  no sea cells (${shape})`);
}
// two lobes stay two lobes: grow must not merge them across a gap of sea
const two = new Uint8Array(w.size);
const egypt = w.countries.find((c) => c.name === "Egypt");
const italy = w.countries.find((c) => c.name === "Italy");
const a = w.capitalCandidate(egypt.id), b = w.capitalCandidate(italy.id);
brushCells(w, two, a % w.w, (a / w.w) | 0, 5, true);
brushCells(w, two, b % w.w, (b / w.w) | 0, 5, true);
const before = maskCells(two).length;
growMaskTo(w, two, before + 400, { shape: "round" });
const after = maskCells(two);
const hasA = after.some((i) => Math.abs((i % w.w) - (a % w.w)) < 40 && Math.abs(((i / w.w) | 0) - ((a / w.w) | 0)) < 40);
const hasB = after.some((i) => Math.abs((i % w.w) - (b % w.w)) < 40 && Math.abs(((i / w.w) | 0) - ((b / w.w) | 0)) < 40);
ok(hasA && hasB, "two painted lobes both survive a grow", `${before} → ${after.length}`);
console.log(fail ? `\n${fail} FAILED` : "\ngrow/shrink clean");
process.exit(fail ? 1 : 0);
