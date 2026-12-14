// Drawing a *border* that closes around land must fill the enclosed area, in the
// editor and in the match. This is the behaviour the mode is named after, so it
// gets its own gate.
//
//   node scripts/check-border-fill.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { setWorldData, World } = await import(path.join(root, "js/world.js"));
const { brushCells, brushLine, fillEnclosed, findEnclosedRegions, maskCells } =
  await import(path.join(root, "js/custom.js"));
setWorldData(JSON.parse(fs.readFileSync(path.join(root, "data/world.json"), "utf8")));

let fail = 0;
const ok = (c, m, x = "") => { console.log(`${c ? "OK  " : "FAIL"} ${m}${x ? " — " + x : ""}`); if (!c) fail++; };

const world = new World("custom", "modern");
const w = world.w;
// A flat stretch of land far from the coasts, so a loop around it is pure land.
const country = world.countries.find((c) => c.name === "Egypt");
const seed = world.capitalCandidate(country.id);
// Deep inside the Sahara: two loops here are nowhere near a coast, so the test
// measures the fill, not the map's geography.
const sx = (seed % w) - 90;
const sy = (seed / w) | 0;

// Paint a closed square border, one cell thick, and let the fill run.
const border = new Uint8Array(world.size);
// A brush of radius 2 is the realistic case: at radius 0 a diagonal line is
// dotted, and a dotted line is legitimately not a closed border.
const R = 9;
const B = 2;
for (let x = sx - R; x <= sx + R; x++) {
  brushCells(world, border, x, sy - R, B, true);
  brushCells(world, border, x, sy + R, B, true);
}
for (let y = sy - R; y <= sy + R; y++) {
  brushCells(world, border, sx - R, y, B, true);
  brushCells(world, border, sx + R, y, B, true);
}
const borderCount = maskCells(border).length;
const res = fillEnclosed(world, border);
const areaCount = maskCells(res.area).length;
ok(res.holes === 1, "one closed border is found", `${res.holes} regions`);
ok(res.filled > 150, "the inside is filled", `${res.filled} cells added`);
ok(areaCount > borderCount * 1.2, "the area is bigger than the stroke", `${borderCount} border → ${areaCount} area`);
ok(res.area[sy * w + sx] === 1, "the middle of the loop is inside the country");
// every filled cell is land
let sea = 0;
for (const i of maskCells(res.area)) if (world.owner[i] < 0) sea++;
ok(sea === 0, "no sea is claimed", `${sea} sea cells`);

// An open stroke must not fill anything.
const open = new Uint8Array(world.size);
brushLine(world, open, sx - R, sy - R, sx + R, sy + R, 2, true);
const openRes = fillEnclosed(world, open);
ok(openRes.filled === 0, "an open line fills nothing", `${openRes.filled} cells`);

// Ink drawn inside the loop on a later stroke must not split the fill or lose
// the land it already claimed (the pen has to work inside its own country).
const closedArea = res.area.slice();
brushCells(world, border, sx, sy, 2, true);
const second = fillEnclosed(world, border, closedArea);
ok(maskCells(second.area).length >= areaCount, "the area never shrinks when ink is added inside", `${areaCount} → ${maskCells(second.area).length}`);

// Two separate loops both fill.
const two = new Uint8Array(world.size);
for (const [ox, oy, rr] of [[0, 0, 8], [-30, 0, 8]]) {
  for (let x = sx + ox - rr; x <= sx + ox + rr; x++) {
    brushCells(world, two, x, sy + oy - rr, B, true);
    brushCells(world, two, x, sy + oy + rr, B, true);
  }
  for (let y = sy + oy - rr; y <= sy + oy + rr; y++) {
    brushCells(world, two, sx + ox - rr, y, B, true);
    brushCells(world, two, sx + ox + rr, y, B, true);
  }
}
const twoRes = fillEnclosed(world, two);
ok(twoRes.holes === 2, "two loops give two filled regions", `${twoRes.holes}`);

// A region limit keeps a stray giant loop from swallowing a continent.
const huge = new Uint8Array(world.size);
for (let x = 0; x < w; x += 1) {
  brushCells(world, huge, x, 0, 0, true);
}
const regions = findEnclosedRegions(world, huge, { maxArea: 50 });
ok(regions.length === 0, "the area limit rejects a continent-sized loop", `${regions.length} regions`);

console.log(fail ? `\n${fail} FAILED` : "\nborder fill clean: a closed stroke becomes a country");
process.exit(fail ? 1 : 0);
