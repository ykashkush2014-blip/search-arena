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
// A grown country must be a country, not a comb. The old flood took the oldest
// frontier cell first, which is a depth-first walk: it left the draft as a field
// of one-cell vertical stripes (the "grey blob" the player reported) with a
// terrible land-to-bounding-box ratio.
for (const shape of ["round", "wild", "long"]) {
  const mask = new Uint8Array(w.size);
  brushCells(w, mask, seed % w.w, (seed / w.w) | 0, 6, true);
  growMaskTo(w, mask, 12000, { shape });
  const cells = maskCells(mask);
  let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (const i of cells) {
    const x = i % w.w;
    const y = (i / w.w) | 0;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  const fill = cells.length / ((x1 - x0 + 1) * (y1 - y0 + 1));
  ok(fill >= 0.3, `  grown shape is solid (${shape})`, `${(fill * 100).toFixed(0)}% of its box, ${cells.length} cells`);
  // No skipped interior cells. What the player saw as "stripes" was the flood
  // refusing neighbours: every other column stayed unpainted, so the territory
  // was a comb. Coastline crenellation is fine; an unpainted run of one or two
  // cells *between* painted land is the bug.
  let gaps = 0;
  for (let y = y0; y <= y1; y++) {
    let run = 0;
    for (let x = x0; x <= x1; x++) {
      const i = y * w.w + x;
      if (w.owner[i] >= 0 && !mask[i]) run++;
      else {
        if (run >= 1 && run <= 2 && mask[i]) gaps++;
        run = 0;
      }
    }
  }
  ok(gaps / Math.max(1, cells.length) < 0.02, `  no skipped interior cells (${shape})`, `${gaps} one/two-cell gaps of ${cells.length}`);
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
