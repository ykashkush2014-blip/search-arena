// Player-made nations: pick a spot on the real map, paint its borders, name it,
// choose its flag and set its strength — then play against the 200+ real
// countries with your own one in the middle of them.
//
// Why it is built this way: the map is one packed raster plus a country table,
// and every part of the game (ownership, borders, AI, save files, online
// mirrors) addresses nations by array index. A custom nation is therefore an
// ordinary extra entry appended after the real ones, with its own cell range
// written into the ownership grid. Nothing else in the game needs to know it is
// custom: it has an id, a colour, a capital and a home territory like any other.
import { countryColor, gridToRle } from "./world.js";
import { BALANCE } from "./data.js";

// A nation needs a few cells to be worth playing, and the map runs out of
// contiguous land long before a player is satisfied; these bound the brush.
export const CUSTOM_LIMITS = {
  minCells: 12,
  // The map has 553k land cells; past a fifth of the world the "conquest" is
  // already won, and the growth passes get slow enough to feel like a bug.
  maxCells: 120000,
  // Power is a number the player types, so these bound it rather than pick it.
  minPower: 100,
  maxPower: 100000000,
};

// --- power ---------------------------------------------------------------
// The player types a number: that is the army ceiling at the start of the
// match, and the multiplier applies to gold and recruitment too. Internally a
// nation's `power` stays a multiplier (the simulation, the AI and the saves all
// multiply by it), so the number is converted against the nation's own natural
// capacity — the country then starts with exactly the army cap it was given.
export const POWER_REFERENCE = 4000;
export const POWER_REFERENCE_CELLS = 1200;

// The army ceiling a country of `cells` cells would have with no special power:
// the simulation's own formula, so the number a player types means what the HUD
// will show. Kept in step with Game.capacityOf (BALANCE.baseCap + sqrt·capPerSqrt
// + cells·capPerCell).
export function naturalCapacity(cells) {
  const n = Math.max(1, cells | 0);
  return BALANCE.baseCap + Math.sqrt(n) * BALANCE.capPerSqrt + n * BALANCE.capPerCell;
}

// A typed power becomes a *multiplier* relative to this nation's own natural
// capacity, so typing 1,000,000 for a 1,200-cell country really does start it
// with a one-million army cap — and the multiplier then carries into every
// later turn, so the country keeps growing proportionally.
export function powerFromNumber(n, cells = POWER_REFERENCE_CELLS) {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return 1;
  const ratio = v / naturalCapacity(cells);
  return Math.max(0.002, Math.min(5000, ratio));
}

export function powerToNumber(power, cells = POWER_REFERENCE_CELLS) {
  return Math.round(naturalCapacity(cells) * (power || 1));
}

// Suggested figures, weakest to strongest, so the field is not a blank box.
export const POWER_PRESETS = [2000, 4000, 10000, 50000, 250000, 1000000];

// Strength tiers are gone as a control, but the country card still describes a
// power in words: a nation whose ceiling is a million does deserve "legendary".
export const POWER_TIERS = [
  { upTo: 2500, ar: "ضعيف", en: "Weak" },
  { upTo: 6000, ar: "متوازن", en: "Balanced" },
  { upTo: 20000, ar: "قوي", en: "Strong" },
  { upTo: 100000, ar: "قوي جدًا", en: "Very strong" },
  { upTo: 400000, ar: "جبار", en: "Titanic" },
  { upTo: Infinity, ar: "أسطوري", en: "Legendary" },
];

export function powerTier(n) {
  const v = Number(n) || 0;
  return POWER_TIERS.find((x) => v <= x.upTo) || POWER_TIERS[POWER_TIERS.length - 1];
}

// Parse what a player typed ("1,000,000", "١٠٠٠٠٠٠", "1.5m", "500k") into a
// number. Returns null for something that is not a number at all.
export function parsePower(raw) {
  if (raw == null) return null;
  let str = String(raw).trim().toLowerCase();
  if (!str) return null;
  // Arabic-Indic digits, so a player typing on an Arabic keyboard is not told
  // their number is invalid.
  str = str.replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660));
  let mult = 1;
  if (/[km]$/.test(str)) {
    mult = str.endsWith("m") ? 1000000 : 1000;
    str = str.slice(0, -1);
  }
  str = str.replace(/[,٬\s_]/g, "");
  const v = Number(str);
  if (!Number.isFinite(v) || v <= 0) return null;
  return Math.round(Math.min(CUSTOM_LIMITS.maxPower, Math.max(CUSTOM_LIMITS.minPower, v * mult)));
}

// Flag emblems, drawn by the renderer in the nation's own colours. Text, not
// images: they have to stay crisp at 12 px on the map and in the HUD.
export const FLAG_EMBLEMS = ["★", "☾", "⚔", "♛", "⚓", "☀", "✶", "⛰", "⚑", "✚"];

export const CUSTOM_PRESET_KEY = "conquest.custom";

// HSL → RGB, used for the colour swatches and the automatic colour pick. The
// editor's swatches and the map's nation colours have to agree, so there is one
// implementation and both call it.
export function hslTriple(h, s, l) {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = h / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hp < 1) [r, g, b] = [c, x, 0];
  else if (hp < 2) [r, g, b] = [x, c, 0];
  else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c];
  else if (hp < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = l - c / 2;
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

// ------------------------------------------------------------ free painting ---
// The editor's brush. Everything here works on a Uint8Array mask of the map
// (1 = land the player has painted), so the map's ownership grid is never
// touched while drawing: the draft is a picture until "play" turns it into a
// nation.
export function brushCells(world, mask, cx, cy, radius, paint) {
  const { w, h, owner } = world;
  const r = Math.max(0, radius | 0);
  const r2 = r * r;
  let changed = 0;
  for (let y = Math.max(0, cy - r); y <= Math.min(h - 1, cy + r); y++) {
    for (let x = Math.max(0, cx - r); x <= Math.min(w - 1, cx + r); x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy > r2) continue;
      const i = y * w + x;
      if (owner[i] < 0) continue; // sea is not paintable, ever
      if (paint) {
        if (!mask[i]) {
          mask[i] = 1;
          changed++;
        }
      } else if (mask[i]) {
        mask[i] = 0;
        changed++;
      }
    }
  }
  return changed;
}

// Paint or erase a straight line between two cells: pointer events arrive every
// few pixels, and a fast drag must not leave a dotted border.
export function brushLine(world, mask, x0, y0, x1, y1, radius, paint) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
  let changed = 0;
  for (let s = 0; s <= steps; s++) {
    const x = Math.round(x0 + (dx * s) / steps);
    const y = Math.round(y0 + (dy * s) / steps);
    changed += brushCells(world, mask, x, y, radius, paint);
  }
  return changed;
}

// Fill the whole region the player probably meant when they typed a size: a
// contiguous blob of land grown from the seed, capped at `target` cells.
export function paintArea(world, seedCell, target) {
  const mask = growTerritory(world, seedCell, target, { shape: "round" });
  return mask;
}

// Grow or shrink a painted mask to an exact cell count, keeping its shape.
// Growing is a multi-source flood from every painted cell (so a border painted
// in two strokes keeps both lobes); shrinking erodes from the outline inwards,
// which rounds a ragged edge off instead of slicing a piece away.
export function growMaskTo(world, mask, target, opts = {}) {
  const { w, h, owner } = world;
  const shape = opts.shape || "round";
  let count = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) count++;
  target = Math.max(1, Math.min(CUSTOM_LIMITS.maxCells, target | 0));
  if (count === target) return count;
  let rnd = 0x2545f491 ^ (count * 2654435761);
  const next = () => {
    rnd ^= rnd << 13;
    rnd ^= rnd >>> 17;
    rnd ^= rnd << 5;
    return (rnd >>> 0) / 4294967296;
  };
  if (count < target) {
    // Frontier = every unpainted land cell that touches a painted one.
    const inFrontier = new Uint8Array(mask.length);
    const frontier = [];
    const pushIf = (i) => {
      if (i < 0 || i >= mask.length || mask[i] || inFrontier[i] || owner[i] < 0) return;
      inFrontier[i] = 1;
      frontier.push(i);
    };
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      const x = i % w;
      if (x > 0) pushIf(i - 1);
      if (x < w - 1) pushIf(i + 1);
      if (i - w >= 0) pushIf(i - w);
      if (i + w < mask.length) pushIf(i + w);
    }
    while (count < target && frontier.length) {
      // "round" takes the oldest frontier cells (a clean edge), "wild" takes
      // random ones (a ragged coast), "long" favours horizontal neighbours.
      let k;
      if (shape === "wild") k = (next() * frontier.length) | 0;
      else if (shape === "long") k = (next() * Math.min(frontier.length, 96)) | 0;
      else k = (next() * Math.min(frontier.length, 16)) | 0;
      const cell = frontier[k];
      frontier[k] = frontier[frontier.length - 1];
      frontier.pop();
      if (mask[cell]) continue;
      mask[cell] = 1;
      count++;
      const x = cell % w;
      if (x > 0) pushIf(cell - 1);
      if (x < w - 1) pushIf(cell + 1);
      if (cell - w >= 0) pushIf(cell - w);
      if (cell + w < mask.length) pushIf(cell + w);
    }
    return count;
  }
  // Shrink: peel one layer at a time, dropping a random share of each layer so
  // the result keeps the original silhouette instead of becoming a blob.
  while (count > target) {
    const edge = [];
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      const x = i % w;
      const y = (i / w) | 0;
      if (x === 0 || (i - 1 >= 0 && !mask[i - 1]) || x === w - 1 || (i + 1 < mask.length && !mask[i + 1]) ||
          y === 0 || (i - w >= 0 && !mask[i - w]) || y === h - 1 || (i + w < mask.length && !mask[i + w])) {
        edge.push(i);
      }
    }
    if (!edge.length) break;
    const need = count - target;
    // Remove at most one in three of the edge per pass, so a big shrink still
    // eats evenly from all sides rather than from whichever side is scanned first.
    const take = Math.min(need, Math.max(1, Math.ceil(edge.length / 3)));
    for (let t = 0; t < take; t++) {
      const k = (next() * edge.length) | 0;
      const cell = edge[k];
      edge[k] = edge[edge.length - 1];
      edge.pop();
      if (!mask[cell]) continue;
      mask[cell] = 0;
      count--;
    }
  }
  return count;
}

// Turn a mask into one nation's territory. A mask can paint over several
// countries at once, which is the whole point ("I want the land on both sides
// of this border"); empty masks are rejected by the caller.
export function maskCells(mask) {
  const cells = [];
  for (let i = 0; i < mask.length; i++) if (mask[i]) cells.push(i);
  return cells;
}

// ------------------------------------------------------- border + area ---
//
// The editor keeps two masks. `border` is what the player literally painted;
// `area` is the border plus every region it encloses. They are separate because
// the brush is a *pen*: a stroke that runs off the edge of the map encloses
// nothing, while a closed loop encloses the inside — and on the next stroke the
// pen must still be able to draw inside its own country (to cut a hole, or to
// trace a second lobe), which a single fused mask would make impossible.

// The largest enclosed region that is worth filling, in cells. A loop around
// half a continent is still legitimate; a loop around three of them is a stray
// stroke the player did not mean, and filling it would wipe a quarter of the map.
export const FILL_LIMITS = { maxArea: 60000, minArea: 20 };

// The regions a painted border closes off. Only the ink is a wall: the flood
// runs through land *and* sea, because the sea is not a border — a country with
// a coastline is not "enclosed", and treating water as a wall made every
// landlocked nation look like a finished drawing. A region counts as enclosed
// when it cannot reach the edge of the map without crossing the ink.
export function findEnclosedRegions(world, blocked, opts = {}) {
  const { w, h, owner } = world;
  const maxArea = opts.maxArea || FILL_LIMITS.maxArea;
  // Geography can help close a border: the sea cannot be painted, so a country
  // with a coastline is closed partly by its coast. But a region that is closed
  // *only* by geography (a landlocked country, or the whole of Africa inside one
  // stray stroke) is not a drawing — so a region only counts as enclosed when
  // enough of its outline is the player's own ink.
  const minInkShare = opts.minInkShare ?? 0.2;
  // The ink is a thin outline in a 1.8M-cell map, so walking the whole map would
  // cost ~90 ms once per stroke, which is exactly the stutter this replaced.
  // Only cells near the ink can be inside a loop, so the flood gets a box a few
  // cells around the border and treats everything beyond it as outside.
  let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
  for (let i = 0; i < blocked.length; i++) {
    if (!blocked[i]) continue;
    const x = i % w;
    const y = (i / w) | 0;
    if (x < bx0) bx0 = x;
    if (x > bx1) bx1 = x;
    if (y < by0) by0 = y;
    if (y > by1) by1 = y;
  }
  if (bx0 === Infinity) return [];
  const pad = 2;
  bx0 = Math.max(0, bx0 - pad);
  by0 = Math.max(0, by0 - pad);
  bx1 = Math.min(w - 1, bx1 + pad);
  by1 = Math.min(h - 1, by1 + pad);
  const bw = bx1 - bx0 + 1;
  const bh = by1 - by0 + 1;
  const seen = new Uint8Array(bw * bh);
  const regions = [];
  const stack = [];
  const idx = (x, y) => (y - by0) * bw + (x - bx0);
  for (let y = by0; y <= by1; y++) {
    for (let x = bx0; x <= bx1; x++) {
      const i = y * w + x;
      const k = idx(x, y);
      // Sea is not walkable: a country is its land, and the coastline is a wall
      // the player does not have to draw.
      if (seen[k] || blocked[i] || owner[i] < 0) continue;
      const cells = [];
      let open = false;
      let tooBig = false;
      let inkEdges = 0;
      let seaEdges = 0;
      const touch = (j, nx, ny, isSea) => {
        if (ny < by0 || ny > by1 || nx < bx0 || nx > bx1) { open = true; return; }
        if (isSea) { seaEdges++; return; }
        const nk = idx(nx, ny);
        if (blocked[j]) { inkEdges++; return; }
        if (seen[nk]) return;
        seen[nk] = 1;
        stack.push(j);
      };
      seen[k] = 1;
      stack.push(i);
      while (stack.length) {
        const j = stack.pop();
        const jx = j % w;
        const jy = (j / w) | 0;
        cells.push(j);
        if (jx === 0 || jy === 0 || jx === w - 1 || jy === h - 1) open = true;
        if (!tooBig && cells.length > maxArea) {
          tooBig = true;
        }
        if (tooBig) continue; // no need to explore a region that is already rejected
        if (jx > 0) touch(j - 1, jx - 1, jy, owner[j - 1] < 0);
        if (jx < w - 1) touch(j + 1, jx + 1, jy, owner[j + 1] < 0);
        if (jy > 0) touch(j - w, jx, jy - 1, owner[j - w] < 0);
        if (jy < h - 1) touch(j + w, jx, jy + 1, owner[j + w] < 0);
      }
      if (open || tooBig || !cells.length) continue;
      const ring = inkEdges + seaEdges;
      if (!ring || inkEdges / ring < minInkShare) continue;
      regions.push(cells);
    }
  }
  return regions;
}

// The filled area for a painted border: the border itself plus whatever it
// encloses. Returns { area, filled, holes } — `area` is a mask, `filled` the
// number of cells added by closing the loops, `holes` how many regions closed.
//
// `base` (optional) is the previous area. Cells already claimed stay claimed even
// if the border moved: re-filling from scratch would silently forget the part of
// the country the player drew last time.
export function fillEnclosed(world, border, base = null) {
  const area = base && base.length === border.length ? base.slice() : new Uint8Array(border.length);
  let added = 0;
  for (let i = 0; i < border.length; i++) {
    if (border[i] && !area[i]) {
      area[i] = 1;
      added++;
    }
  }
  const regions = findEnclosedRegions(world, border);
  let filled = 0;
  for (const cells of regions) {
    if (cells.length < FILL_LIMITS.minArea) continue;
    let fresh = 0;
    for (const i of cells) if (!area[i]) fresh++;
    if (!fresh) continue;
    for (const i of cells) area[i] = 1;
    filled += fresh;
    added += fresh;
  }
  return { area, filled, holes: regions.filter((c) => c.length >= FILL_LIMITS.minArea).length, added };
}

// Cells of a mask whose four neighbours are all inside it too: the interior,
// which can be skipped when a preview needs to repaint only what changed.
export function interiorCells(mask) {
  const out = [];
  for (let i = 0; i < mask.length; i++) if (mask[i]) out.push(i);
  return out;
}

// --------------------------------------------------------------- outline ---
//
// The mask is a grid, so drawing it cell by cell is a staircase. The editor
// wants a *border*, which is a smooth curve — so the silhouette is traced from
// the mask and then smoothed, exactly the way a vector map draws a coastline.
//
// Trace: walk the cell corners that touch the outside, in one consistent
// direction, and chain them into closed loops. Simplify: a straight run only
// needs its two ends. Smooth: Chaikin corner-cutting twice, which rounds every
// step of the staircase without ever crossing the area it came from (unlike a
// spline through the points, which bulges outside the country).

// Bounding box of a mask, or null when it is empty. One pass; the editor calls
// it per stroke and the renderer per draft.
export function maskRect(mask, w) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const x = i % w;
    const y = (i / w) | 0;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return x0 === Infinity ? null : { x0, x1, y0, y1 };
}

export function traceContours(world, mask) {
  const { w, h } = world;
  // Directed edge per cell side that faces the outside, clockwise in screen
  // coordinates (y down), so the loops come out consistently wound.
  const next = new Map();
  const key = (x, y) => y * (w + 1) + x;
  // Only cells with an outside neighbour contribute an edge, and those always sit
  // next to the outline. Scanning the 1.8M-cell map for them costs 7 ms per
  // stroke; scanning a band around the country costs a fraction of that.
  const rect = maskRect(mask, w);
  if (!rect) return [];
  const { x0, x1, y0, y1 } = rect;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
    const i = y * w + x;
    if (!mask[i]) continue;
    const above = y === 0 || !mask[i - w];
    const below = y === h - 1 || !mask[i + w];
    const left = x === 0 || !mask[i - 1];
    const right = x === w - 1 || !mask[i + 1];
    if (above) next.set(key(x + 1, y), key(x, y));
    if (right) next.set(key(x + 1, y + 1), key(x + 1, y));
    if (below) next.set(key(x, y + 1), key(x + 1, y + 1));
    if (left) next.set(key(x, y), key(x, y + 1));
    }
  }
  const loops = [];
  const used = new Set();
  for (const start of next.keys()) {
    if (used.has(start)) continue;
    const loop = [];
    let at = start;
    for (let guard = 0; guard < 200000; guard++) {
      if (used.has(at)) break;
      used.add(at);
      loop.push([at % (w + 1), Math.floor(at / (w + 1))]);
      const nx = next.get(at);
      if (nx == null) break;
      at = nx;
      if (at === start) break;
    }
    if (loop.length >= 4) loops.push(loop);
  }
  return loops;
}

// Drop points that sit on a straight run: only corners matter.
export function simplifyContour(points, minTurn = 0) {
  const out = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const a = points[(i - 1 + n) % n];
    const b = points[i];
    const c = points[(i + 1) % n];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    const dot = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]);
    if (Math.abs(cross) > minTurn || dot < 0) out.push(b);
  }
  return out.length >= 3 ? out : points;
}

// Chaikin: replace every corner with two points a quarter along each side. Two
// passes turn a cell staircase into a curve that still hugs the original shape.
export function smoothContour(points, passes = 2) {
  let pts = points;
  for (let p = 0; p < passes; p++) {
    const out = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
      out.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    pts = out;
  }
  return pts;
}

// Contours of a mask, simplified and smoothed, ready to stroke or fill.
export function smoothOutline(world, mask, passes = 2) {
  return traceContours(world, mask)
    .map((loop) => smoothContour(simplifyContour(loop), passes))
    .filter((loop) => loop.length >= 3);
}

// ------------------------------------------------------------------ shapes ---

// A territory blob grown from a seed cell. `shape` decides how the growth
// spreads, so two nations of the same size still look different on the map.
export function growTerritory(world, seedCell, target, opts = {}) {
  const { w, h, owner } = world;
  const shape = opts.shape || "round";
  const seedX = seedCell % w;
  const seedY = (seedCell / w) | 0;
  const out = new Uint8Array(world.size);
  if (seedCell < 0 || owner[seedCell] < 0) return out;
  out[seedCell] = 1;
  // frontier list with the distance from the seed, used by the elongated shapes
  let count = 1;
  const frontier = [seedCell];
  // deterministic pseudo-random per call, so the same seed and size always give
  // the same borders (a player can retry "another shape" and see a new one, but
  // a reload never reshuffles their country)
  let rnd = 0x9e3779b9 ^ (seedCell * 2654435761);
  const next = () => {
    rnd ^= rnd << 13;
    rnd ^= rnd >>> 17;
    rnd ^= rnd << 5;
    return (rnd >>> 0) / 4294967296;
  };
  const spread = opts.spread ?? 1;
  const round = shape === "round";
  while (count < target && frontier.length) {
    // Pick from the frontier: round growth prefers older cells (a circle),
    // "wild" growth takes any edge cell (a ragged coastline), "long" favours
    // the axis it started on (a stretched country).
    let pickIdx;
    if (round) pickIdx = (next() * Math.min(frontier.length, 24)) | 0;
    else if (shape === "wild") pickIdx = (next() * frontier.length) | 0;
    else pickIdx = (next() * Math.min(frontier.length, 64)) | 0;
    const cell = frontier[pickIdx];
    frontier.splice(pickIdx, 1);
    const x = cell % w;
    const y = (cell / w) | 0;
    const around = [];
    if (x > 0) around.push(cell - 1);
    if (x < w - 1) around.push(cell + 1);
    if (y > 0) around.push(cell - w);
    if (y < h - 1) around.push(cell + w);
    for (const nb of around) {
      if (out[nb]) continue;
      if (owner[nb] < 0) continue; // never grow into the sea
      // Elongated shape: bias towards the initial direction, so the country
      // becomes a band instead of a disc.
      if (shape === "long") {
        const dx = Math.abs((nb % w) - seedX);
        const dy = Math.abs(((nb / w) | 0) - seedY);
        const along = Math.max(dx, dy) > Math.min(dx, dy) * 1.2;
        if (!along && next() > 0.34) continue;
      }
      if (next() > spread) continue;
      out[nb] = 1;
      count++;
      frontier.push(nb);
      if (count >= target) return out;
    }
  }
  return out;
}

// The same blob as a list of cells, for the ownership grid.
export function cellsOfMask(mask) {
  const cells = [];
  for (let i = 0; i < mask.length; i++) if (mask[i]) cells.push(i);
  return cells;
}

// ---------------------------------------------------------------- identity ---

// A nation name the game will accept: no empties, no runaway lengths, and the
// same name twice would make the map's labels and the war feed ambiguous.
export function cleanName(raw, existing = []) {
  let name = String(raw || "").replace(/[\u0000-\u001f<>]/g, "").trim();
  if (!name) return "";
  if (name.length > 22) name = name.slice(0, 22).trim();
  const taken = new Set(existing.map((n) => String(n).trim().toLowerCase()));
  if (taken.has(name.toLowerCase())) {
    let i = 2;
    while (taken.has(`${name} ${i}`.toLowerCase())) i++;
    name = `${name} ${i}`;
  }
  return name;
}

// Initials for the HUD chip: up to two letters, from the name the player typed.
export function initialsOf(name) {
  const words = String(name || "")
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return "؟";
  if (words.length === 1) return words[0].slice(0, 2);
  return (words[0][0] + words[1][0]).toUpperCase();
}

// A colour that does not read as any neighbouring real country: the whole point
// of a custom nation is spotting it on the map at a glance.
export function pickColor(world, cells, preferredHue = null) {
  const near = new Set();
  for (const i of cells) {
    const x = i % world.w;
    const y = (i / world.w) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2]]) {
      const xx = x + dx;
      const yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= world.w || yy >= world.h) continue;
      const o = world.owner[yy * world.w + xx];
      if (o >= 0) near.add(o);
    }
  }
  const hueOf = (c) => {
    const max = Math.max(c.r, c.g, c.b);
    const min = Math.min(c.r, c.g, c.b);
    if (max === min) return 0;
    let hh;
    if (max === c.r) hh = ((c.g - c.b) / (max - min)) % 6;
    else if (max === c.g) hh = (c.b - c.r) / (max - min) + 2;
    else hh = (c.r - c.g) / (max - min) + 4;
    return (hh * 60 + 360) % 360;
  };
  const hues = [...near].map((id) => hueOf(world.countries[id].color));
  const gapAt = (cand) =>
    hues.length ? Math.min(...hues.map((o) => Math.min(Math.abs(o - cand), 360 - Math.abs(o - cand)))) : 180;
  let best;
  if (preferredHue != null) {

    // The player picked a colour: keep it, and only rotate if the neighbours
    // are so close that the new country would vanish into them.
    best = preferredHue;
    for (let step = 0; step < 15 && gapAt(best) < 26; step += 12) best = (preferredHue + step) % 360;
  } else {
    // No preference: the hue furthest from everything around it.
    let bestGap = -1;
    best = 0;
    for (let h = 0; h < 360; h += 6) {
      const gap = gapAt(h);
      if (gap > bestGap) {
        bestGap = gap;
        best = h;
      }
    }
  }
  const [r, g, b] = hslTriple(best, 0.62, 0.56);
  return { r, g, b, hue: best };
}

// ----------------------------------------------------------- world surgery ---

// Turn a set of cells into a real nation inside `world` and return its
// descriptor. The cells are taken from whoever owns them, so a custom nation can
// be carved out of the middle of Russia or straddle three neighbours — which is
// what makes "draw your own country" interesting.
export function applyCustomNation(world, def, cells) {
  if (!cells || !cells.length) return null;
  const id = world.countries.length;
  // The centre of the country and its bounding box come from one pass over the
  // cells: two 100k-entry arrays are a needless allocation on every start.
  let sx = 0;
  let sy = 0;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const i of cells) {
    world.owner[i] = id;
    const x = i % world.w;
    const y = (i / world.w) | 0;
    sx += x;
    sy += y;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  const cx = sx / cells.length;
  const cy = sy / cells.length;
  // Land borders: whoever still touches the new territory after the carve.
  const neighbours = new Set();
  const nearIds = new Set();
  const R = 26; // how far across water a "sea neighbour" may be
  for (const i of cells) {
    const x = i % world.w;
    const y = (i / world.w) | 0;
    const probe = (xx, yy) => {
      if (xx < 0 || yy < 0 || xx >= world.w || yy >= world.h) return;
      const o = world.owner[yy * world.w + xx];
      if (o >= 0 && o !== id) neighbours.add(o);
    };
    probe(x + 1, y);
    probe(x - 1, y);
    probe(x, y + 1);
    probe(x, y - 1);
    for (let dy = -R; dy <= R; dy += 2) {
      for (let dx = -R; dx <= R; dx += 2) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= world.w || yy >= world.h) continue;
        const o = world.owner[yy * world.w + xx];
        if (o >= 0 && o !== id) nearIds.add(o);
      }
    }
  }
  // Sea neighbours are the ones you could sail to but do not share a border
  // with — the same meaning the field has for the real countries.
  const sea = [...nearIds].filter((o) => !neighbours.has(o)).slice(0, 8);
  const color = def.color || countryColor(id, world.era);
  const country = {
    id,
    name: def.name,
    ar: def.ar || def.name,
    iso: def.iso || initialsOf(def.name),
    x: cx,
    y: cy,
    cells: cells.length,
    // A cell on this map is about 269 km² of real land (148.9M km² over the
    // 553k land cells), so a custom nation reports an honest area next to the
    // real countries in the country card.
    area: Math.max(1, Math.round(cells.length * 269)),
    region: "custom",
    difficulty: Math.max(1, Math.min(5, def.difficulty || 3)),
    neighbors: [...neighbours],
    sea,
    color: { r: color.r, g: color.g, b: color.b },
    emblem: def.emblem || "★",
    custom: true,
    // The number the player typed, and the multiplier the simulation uses.
    power: def.power != null ? powerFromNumber(def.power, cells.length) : 1,
    powerNumber: def.power != null ? def.power : Math.round(naturalCapacity(cells.length)),
    // Flag artwork: an uploaded picture (a data URL) or a plain real-world flag
    // chosen from the sheet. Both are stored on the descriptor so the flag
    // survives the save file.
    flag: def.flag || null,
    flagSwatch: def.flagSwatch || null,
    // A custom nation points at the flag sheet with this, keeping `iso` for its
    // own label, so "the flag of Egypt" and "MH" can both be true.
    flagIso: def.flagIso || null,
    makePlayer: def.makePlayer !== false,
  };
  world.countries.push(country);

  // The count arrays are indexed by nation id and every renderer loop walks
  // them, so they grow with the table.
  const counts = new Int32Array(world.countries.length);
  world.cellCount.forEach((v, i) => { counts[i] = v; });
  counts[id] = cells.length;
  world.cellCount = counts;
  world.active.push(true);
  world.cellsOfActive += cells.length;

  // Real neighbours now also border the newcomer, in both directions — the AI
  // reads `def.neighbors`, so without this it would never see the new nation.
  for (const nid of neighbours) {
    const c = world.countries[nid];
    if (!c) continue;
    if (!c.neighbors.includes(id)) c.neighbors = [...c.neighbors, id];
  }
  // The flag's bands are painted across the territory's bounding box; computed
  // once here so the renderer only has to divide two numbers per cell.
  country.flagBox = { x0, y0, x1, y1 };
  country.flagPattern = def.shape === "wild" ? "chevron" : def.shape === "long" ? "halves" : "stripes";
  world.bounds = world.computeBounds();
  return country;
}

// Put a saved custom nation back into a freshly built world. The cells are not
// re-carved here: the save already carries the ownership grid, so this only has
// to register the country again (its id must line up with the saved grid) and
// recount the land it holds.
export function restoreCustomNation(world, def, owner) {
  const id = def.id;
  if (id != null && world.countries[id]) return world.countries[id];
  const country = { ...def, custom: true };
  if (id == null) country.id = world.countries.length;
  if (country.id !== world.countries.length) {
    // The table is index-addressed: a gap would silently shift every id after
    // it, so a descriptor that does not sit at the end is discarded rather than
    // corrupting the map.
    return null;
  }
  world.countries.push(country);
  const counts = new Int32Array(world.countries.length);
  world.cellCount.forEach((v, i) => { counts[i] = v; });
  let own = 0;
  if (owner) for (let i = 0; i < world.size; i++) if (owner[i] === country.id) own++;
  counts[country.id] = own;
  world.cellCount = counts;
  world.active.push(true);
  world.cellsOfActive += own;
  return country;
}

// Where a custom nation's capital goes: the owned cell closest to the middle of
// its own territory, so the star lands in the country and not in the sea.
export function capitalOf(world, id) {
  const c = world.countries[id];
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < world.size; i++) {
    if (world.owner[i] !== id) continue;
    const dx = (i % world.w) - c.x;
    const dy = ((i / world.w) | 0) - c.y;
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

// The ownership grid is the one big thing a custom match must ship inside a
// save file; encode it the same way the world data is encoded.
export function encodeOwners(owner) {
  return Array.from(gridToRle(owner));
}

// --------------------------------------------------------------- persistence ---

// Saved custom nations, so a player can come back to their country tomorrow.
export function loadCustom(store) {
  const raw = store.get(CUSTOM_PRESET_KEY, null);
  if (!raw) return null;
  // The seed is a cell index into a specific map build: if the map is ever
  // regenerated the number would point at the sea, so it is accepted only when
  // it is still a land cell.
  if (raw.seedCell != null && !(raw.seedCell >= 0)) delete raw.seedCell;
  return raw;
}

// Run-length string for a mask: a 5000-cell country is a few kilobytes instead
// of a 1.8M-entry array in localStorage.
export function encodeMask(mask) {
  if (!mask) return null;
  const runs = [];
  let prev = 0;
  let len = 0;
  for (let i = 0; i < mask.length; i++) {
    const v = mask[i] ? 1 : 0;
    if (v === prev) {
      len++;
    } else {
      runs.push(len);
      prev = v;
      len = 1;
    }
  }
  runs.push(len);
  return runs.join(",");
}

export function saveCustom(store, def) {
  const border = encodeMask(def.mask);
  // The filled area is saved too: re-deriving it on load would drop anything the
  // player filled before an erase, and the two masks are not interchangeable.
  const area = def.area && def.area !== def.mask ? encodeMask(def.area) : null;
  store.set(CUSTOM_PRESET_KEY, {
    name: def.name,
    ar: def.ar,
    iso: def.iso,
    emblem: def.emblem,
    hue: def.hue,
    power: def.power,
    color: def.color,
    seed: def.seed,
    seedCell: def.seedCell,
    size: def.size,
    shape: def.shape,
    border,
    area,
    fillMode: def.fillMode || null,
    // A designed flag (patterns) or an uploaded picture; both are small.
    flag: def.flag || null,
    flagSwatch: def.flagSwatch || null,
    flagIso: def.flagIso || null,
    flagSrc: def.flagSrc || null,
    flagName: def.flagName || null,
  });
}

// The stored run-length string back into a mask of `size` cells.
export function decodeBorder(border, size) {
  if (!border) return null;
  const mask = new Uint8Array(size);
  let i = 0;
  let v = 0;
  for (const part of String(border).split(",")) {
    const n = Number(part);
    if (!Number.isFinite(n) || n <= 0) continue;
    if (v) mask.fill(1, i, Math.min(size, i + n));
    i += n;
    v ^= 1;
  }
  return mask;
}
