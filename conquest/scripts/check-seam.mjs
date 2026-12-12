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
fs.writeFileSync(new URL("../dist/_seam.png", import.meta.url), canvas.toBuffer("image/png"));
console.log(fail ? `\n${fail} FAILED` : "\nseam clean");
process.exit(fail ? 1 : 0);
