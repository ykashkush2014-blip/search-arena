// The board as the SCREEN shows it, not as the cell buffer holds it.
//
// The Arena map spent three rounds looking wrong while every gate passed,
// because every gate read renderer.cellBuf. renderBase() caches the static
// layer and repainted only when the camera or the ownership version changed —
// so a camp colour baked into the buffer never reached the canvas, and the
// player kept looking at a board painted before the camps arrived.
//
// This renders for real, through the renderer's own render(), onto real
// canvases, and samples the displayed pixels.
//
//   node scripts/check-board-pixels.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas } from "@napi-rs/canvas";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let fail = 0;
const ok = (c, m, x = "") => { console.log(`${c ? "OK  " : "FAIL"} ${m}${x ? " — " + x : ""}`); if (!c) fail++; };

// A canvas with the handful of DOM bits the renderer touches. Real, so
// drawImage() accepts it as a source.
const mk = (w = 8, h = 8) => {
  const c = createCanvas(w, h);
  c.getBoundingClientRect = () => ({ width: c.width, height: c.height, top: 0, left: 0 });
  c.style = {};
  c.addEventListener = () => {};
  c.setAttribute = () => {};
  return c;
};
globalThis.document = { createElement: (t) => (t === "canvas" ? mk() : { style: {}, appendChild() {}, setAttribute() {} }) };
globalThis.window = { devicePixelRatio: 1, addEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
globalThis.performance = globalThis.performance || { now: () => Date.now() };

const { setWorldData } = await import("../js/world.js");
const { arenaSetup } = await import("../js/arena.js");
const { Renderer } = await import("../js/render.js");
setWorldData(JSON.parse(fs.readFileSync(path.join(root, "data/world.json"), "utf8")));

const W = 1568, H = 880;
const setup = arenaSetup("pixels-1", "modern");
const world = setup.world;
const target = setup.seats.map((s) => s.nationId);
const mid = setup.split.cut;
const keyOf = (i) => (setup.split.axis === "x" ? i % world.w : (i / world.w) | 0);
const base = Int16Array.from(world.owner);
for (let i = 0; i < world.size; i++) {
  if (world.owner[i] < 0) continue;
  world.owner[i] = target[keyOf(i) < mid ? 0 : 1];
}
world.arenaBase = base;

const game = {
  world, owners: world.owner, byId: [], nations: new Map(),
  player: () => null, arena: true, duel: { camps: { axis: setup.split.axis } },
  dirtyCells: [], fullRepaint: 1, warVersion: 1, ownerVersion: 1,
  time: 0, paused: true, attacks: [], strikes: [], explosions: [], feed: [], offers: [], stats: {},
};
for (let i = 0; i < world.countries.length; i++) {
  const def = world.countries[i];
  const n = { id: i, def, alive: world.cellCount[i] > 0, cells: world.cellCount[i],
    war: new Set(), ally: new Set(), tech: {}, agg: {}, buildings: [] };
  game.byId[i] = n; game.nations.set(i, n);
}

const canvas = mk(W, H);
const R = new Renderer(canvas, world, game);
R.viewW = W; R.viewH = H; R.dpr = 1;
let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
for (let i = 0; i < world.size; i++) {
  if (world.owner[i] < 0) continue;
  const x = i % world.w, y = (i / world.w) | 0;
  x0 = Math.min(x0, x); x1 = Math.max(x1, x);
  y0 = Math.min(y0, y); y1 = Math.max(y1, y);
}
R.fitTo({ x0, y0, x1, y1 }, 1);

const campSides = new Map(target.map((id, k) => [id, k === 0 ? 1 : 2]));
const sides = campSides;
const camps = { sides, mine: [238, 198, 96], theirs: [206, 74, 68], line: "#ffe9a8",
  tintLeader: 0.16, keepLeader: false, leader: target[0], rival: target[1] };

// 1. the board boots and paints BEFORE the camp message arrives — a mirror does
R.setCamps(null);
R.render();

// 2. the camp colours arrive
R.setCamps(camps);
R.render();                                  // no camera move, no capture

const shown = canvas.getContext("2d").getImageData(0, 0, W, H).data;
const cellAt = (cx, cy) => {
  const sx = Math.round((cx - R.cam.x) * R.cam.zoom);
  const sy = Math.round((cy - R.cam.y) * R.cam.zoom);
  if (sx < 0 || sy < 0 || sx >= W || sy >= H) return null;
  const b = (sy * W + sx) * 4;
  if (b + 2 >= shown.length) return null;
  return [shown[b], shown[b + 1], shown[b + 2]];
};
const near = (c, ref) => Math.hypot(c[0] - ref[0], c[1] - ref[1], c[2] - ref[2]);

// A sample well inside a half: find a cell whose neighbours share its owner, so
// the border rim and the seam cannot be what we are measuring.
// Returns the displayed colour of a cell of that side that is well away from
// any border AND inside the viewport — sampling a cell the camera does not show
// reads undefined, which is how the first version of this gate failed on a
// correct renderer.
const sampleOf = (want) => {
  const midX = Math.round((x0 + x1) / 2);
  for (let y = y0 + 10; y <= y1 - 10; y += 2) {
    for (let x = midX - 80; x <= midX + 80; x += 2) {
      const o = world.owner[y * world.w + x];
      if (o < 0 || sides.get(o) !== want) continue;
      if (world.owner[y * world.w + x + 8] !== o) continue;
      if (world.owner[(y + 8) * world.w + x] !== o) continue;
      if (world.owner[(y - 8) * world.w + x] !== o) continue;
      const p = cellAt(x + 4, y + 4);
      if (p && p.every((v) => typeof v === "number")) return p;
    }
  }
  return null;
};

const p1 = sampleOf(1), p2 = sampleOf(2);
ok(!!p1 && !!p2, "both halves have land on screen",
  p1 && p2 ? `rgb(${p1}) / rgb(${p2})` : "missing");
if (p1 && p2) {
  ok(near(p1, camps.mine) < 100,
    "the DISPLAYED board shows side 1 in its camp colour",
    `screen rgb(${p1}) vs camp rgb(${camps.mine}) = ${Math.round(near(p1, camps.mine))}`);
  ok(near(p2, camps.theirs) < 100,
    "and side 2 in its own",
    `screen rgb(${p2}) vs camp rgb(${camps.theirs}) = ${Math.round(near(p2, camps.theirs))}`);
}

// 3. The screen must follow a camp colour change with no camera move. This is
//    the actual bug the gate exists for: in the broken build the buffer held
//    the new camp colour while the cached static layer on screen still held the
//    pixels from before the camps arrived.
const imageOf = () => [...canvas.getContext("2d").getImageData(0, 0, W, H).data];
const b1 = imageOf();
R.setCamps({ ...camps, mine: [90, 200, 255] });
R.render();
const b2 = imageOf();
let diff = 0;
for (let i = 0; i < b1.length; i += 4) {
  if (Math.abs(b1[i] - b2[i]) + Math.abs(b1[i + 1] - b2[i + 1]) + Math.abs(b1[i + 2] - b2[i + 2]) > 12) diff++;
}
ok(diff > 20000, "a camp colour change reaches the screen with no camera move",
  `${diff} pixels changed`);

// restore the real camp palette before measuring the minimap (the block above
// deliberately changed it to prove the cache invalidation)
R.setCamps(camps);
R.render();

// 3b. The HUD's minimap draws the same continent. It was painted from the
//     owner alone, so it showed two national colours beside a board in two camp
//     colours — the "map is broken" look, in the corner of the screen.
const mm = mk(world.w, world.h);
R.drawMinimap(mm, null);
const mmd = mm.getContext("2d").getImageData(0, 0, world.w, world.h).data;
const mmAcc = { 1: [0, 0, 0, 0], 2: [0, 0, 0, 0] };
for (let i = 0; i < world.size; i++) {
  const s2 = campSides.get(world.owner[i]);
  if (!s2) continue;
  const b = i * 4;
  mmAcc[s2][0] += mmd[b]; mmAcc[s2][1] += mmd[b + 1]; mmAcc[s2][2] += mmd[b + 2]; mmAcc[s2][3]++;
}
const mmMean = (s2) => mmAcc[s2].slice(0, 3).map((v) => Math.round(v / Math.max(1, mmAcc[s2][3])));
const m1 = mmMean(1), m2 = mmMean(2);
ok(near(m1, camps.mine) < 100, "the minimap shows side 1 in its camp colour",
  `minimap rgb(${m1}) vs camp rgb(${camps.mine}) = ${Math.round(near(m1, camps.mine))}`);
ok(near(m2, camps.theirs) < 100, "and side 2 in its own",
  `minimap rgb(${m2}) vs camp rgb(${camps.theirs}) = ${Math.round(near(m2, camps.theirs))}`);

// 4. and the internal country borders are still visible on screen
const lum = (p) => p[0] * 0.299 + p[1] * 0.587 + p[2] * 0.114;
if (p1 && p2) {
  const rows = [];
  for (let y = y0 + 10; y < y1 - 10; y += 4) {
    const x = Math.round((x0 + x1) / 2);
    const p = cellAt(x, y);
    if (p) rows.push(lum(p));
  }
  const distinct = new Set(rows.map((v) => Math.round(v / 6))).size;
  ok(distinct > 3, "the half still shows the countries inside it", `${distinct} tone bands`);
}

console.log(fail ? `\n${fail} FAILED` : "\nboard pixels clean");
process.exit(fail ? 1 : 0);
