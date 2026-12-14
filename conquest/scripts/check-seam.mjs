// The camp seam must read as one deliberate line, not as a war glow.
//
// Reported from a screenshot: a pink band straight across Africa. It was the
// war-red border wash (190,40,36 mixed 45% over the land) landing on the camp
// seam, where *every* pair of nations is at war because the camps are. Over
// lilac land that blend is (133,90,120) — pink, not red, and it covered the
// whole cut. This gate renders the duel and fails if any row is mostly pink.
//
//   node scripts/check-seam.mjs          # writes _seam.png
import fs from "node:fs";
import { createCanvas } from "@napi-rs/canvas";
import { setWorldData as setWorld, World } from "../js/world.js";
import { Renderer } from "../js/render.js";
import { Game } from "../js/state.js";
import { setLang } from "../js/i18n.js";

setWorld(JSON.parse(fs.readFileSync(new URL("../data/world.json", import.meta.url), "utf8")));
globalThis.window = { devicePixelRatio: 1 };
globalThis.document = { createElement: () => createCanvas(8, 8) };
setLang("ar", { remember: false });

let fail = 0;
const ok = (cond, label, detail) => {
  if (!cond) fail++;
  console.log(`${cond ? "OK  " : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
};

const world = new World("africa", "modern");
const game = new Game({ world, era: "modern", mode: "duel", playerId: 20, seed: 3, aiLevel: "hard", goal: 0.5 });
const ns = [...game.nations.values()];
const cut = world.h * 0.47;
ns.forEach((n) => { n.duelSide = ((n.capital / world.w) | 0) < cut ? 1 : 2; });
for (const a of ns) for (const b of ns) if (a !== b && a.duelSide !== b.duelSide) a.war.add(b.id);
game.warVersion++;

const W = 1520, H = 900;
const canvas = createCanvas(W, H);
const ctx = canvas.getContext("2d");
const r = new Renderer({ canvas, getContext: () => ctx, width: W, height: H, getBoundingClientRect: () => ({ width: W, height: H }) }, world, game);
r.viewW = W; r.viewH = H;
// the user's two camps: blue in the north, lilac in the south
r.setCamps({
  sides: new Map(ns.map((n) => [n.id, n.duelSide])),
  mine: [120, 168, 228], theirs: [150, 140, 232],
  line: "#ffe9a8", tintLeader: 0.16, leader: -1, rival: -1,
});
for (const zoom of [1.6, 3.2, 6]) {
  r.cam.zoom = zoom;
  r.cam.x = world.w / 2 - W / 2 / zoom;
  r.cam.y = world.h * 0.45 - H / 2 / zoom;
  r.renderBase(true); r.render();
  const d = ctx.getImageData(0, 0, W, H).data;
  let worstRow = 0, worstY = -1;
  for (let y = 0; y < H; y++) {
    let pink = 0, land = 0;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, R = d[i], G = d[i + 1], B = d[i + 2];
      if (R + G + B < 120) continue; // off-map / panel
      land++;
      // the artefact's own signature: red-dominant with blue still high
      if (R - G > 30 && B > G + 10 && R > 110) pink++;
    }
    if (land > W * 0.5 && pink / land > worstRow) { worstRow = pink / land; worstY = y; }
  }
  // Before the fix the seam row was 22% pink at 3.2x and 16% at 6x; with it,
  // none. The threshold sits well under the old value and well over the noise.
  ok(worstRow < 0.06, `zoom ${zoom}: no pink band across the map`,
    `worst row ${worstY} is ${(worstRow * 100).toFixed(0)}% pink`);
}

// ------------------------------------------------ the arena board itself ---
// The reported picture was an arena match: two halves of Africa, and a pink
// line straight across the cut. This case is *not* the same as the camps above:
// an arena mirror can paint the seam before the camp message lands, so the
// border wash has no camp map to consult. The fix has to work on the halves the
// game keeps, which is what this renders.
{
  const w2 = new World("africa", "modern");
  const g2 = new Game({ world: w2, era: "modern", mode: "arena", goal: 0.5, onlineMode: "duel" });
  const ids = [...new Set(Array.from(w2.owner).filter((o) => o >= 0))];
  const nA = g2.byId[ids[0]];
  const nB = g2.byId[ids[1]];
  // two halves, exactly as mergeCamps leaves the board
  let cut = w2.h / 2;
  for (let i = 0; i < w2.size; i++) {
    if (w2.owner[i] < 0) continue;
    w2.owner[i] = ((i / w2.w) | 0) < cut ? ids[0] : ids[1];
  }
  nA.duelSide = 1;
  nB.duelSide = 2;
  nA.war.add(nB.id);
  nB.war.add(nA.id);
  g2.warVersion++;
  const cv = createCanvas(1512, 800);
  const c2 = cv.getContext("2d");
  const rr = new Renderer({ canvas: cv, getContext: () => c2, width: 1512, height: 800, getBoundingClientRect: () => ({ width: 1512, height: 800 }) }, w2, g2);
  rr.viewW = 1512; rr.viewH = 800;
  // NB: no setCamps() — this is the state the bug was reported in.
  let bx0 = 1e9, by0 = 1e9, bx1 = -1, by1 = -1;
  for (let i = 0; i < w2.size; i++) {
    if (w2.owner[i] < 0) continue;
    const x = i % w2.w, y = (i / w2.w) | 0;
    if (x < bx0) bx0 = x; if (x > bx1) bx1 = x;
    if (y < by0) by0 = y; if (y > by1) by1 = y;
  }
  rr.fitTo({ x0: bx0, y0: by0, x1: bx1, y1: by1 }, 1);
  rr.renderBase(true); rr.render();
  const dd = c2.getImageData(0, 0, 1512, 800).data;
  let worst = 0, at = -1;
  for (let y = 0; y < 800; y++) {
    let pink = 0, land = 0;
    for (let x = 0; x < 1512; x++) {
      const i = (y * 1512 + x) * 4, R = dd[i], G = dd[i + 1], B = dd[i + 2];
      if (R + G + B < 90) continue;
      land++;
      if (R > G + 25 && B > G + 5) pink++;
    }
    if (land > 1512 * 0.3 && pink / land > worst) { worst = pink / land; at = y; }
  }
  ok(worst < 0.06, "an arena board with no camp map yet: the cut is not a red border",
    `worst row ${at} is ${(worst * 100).toFixed(0)}% pink`);
}

fs.writeFileSync(new URL("../dist/_seam.png", import.meta.url), canvas.toBuffer("image/png"));
console.log(fail ? `\n${fail} FAILED` : "\nseam clean");
process.exit(fail ? 1 : 0);
