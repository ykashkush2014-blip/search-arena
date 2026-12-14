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

// Parse what a player typed ("1,000,000", "1000000", "1.5m", "500k") into a
// number. Returns null for something that is not a number at all.
export function parsePower(raw) {
  if (raw == null) return null;
  let str = String(raw).trim().toLowerCase();
  if (!str) return null;
  // Arabic-Indic digits are still accepted even though nothing prints them any
  // more: the HUD shows 50 in every language, but a player with an Arabic
  // keyboard types ٥٠, and telling him that number is invalid is its own bug.
  // The floor class is spelled with escapes so it cannot be confused with 0-9.
  str = str.replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660));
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
  const proj = projections.get(mask);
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
          if (proj && !proj.ids[i]) {
            proj.ids[i] = 1;
            proj.cells.push(i);
            proj.version++;
          }
        }
      } else if (mask[i]) {
        mask[i] = 0;
        changed++;
        if (proj) {
          proj.ids[i] = 0;
          proj.dirty = true;
          proj.version++;
        }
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
  // The flood writes the mask directly, so the cached projection is stale
  // *before* the call as well as after it: leaving it in place made the size
  // check read an old cell count, and the re-measure after the fill reported the
  // number from the previous stroke.
  dropCellSet(mask);
  const got = growMaskInPlace(world, mask, target, opts);
  dropCellSet(mask);
  return got;
}

function growMaskInPlace(world, mask, target, opts) {
  const { w, h, owner } = world;
  const shape = opts.shape || "round";
  // Which way the land under the paint runs, measured from the painted cells
  // themselves: the longer side of their bounding box decides the band's axis.
  let longAxis = null;
  if (shape === "long") {
    let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      const x = i % w;
      const y = (i / w) | 0;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    longAxis = x1 - x0 >= y1 - y0 ? { x: 1, y: 0 } : { x: 0, y: 1 };
    const seedCell = mask.indexOf(1);
    opts = { ...opts, seedX: seedCell % w, seedY: (seedCell / w) | 0 };
  }
  const seedX = opts.seedX ?? 0;
  const seedY = opts.seedY ?? 0;
  let count = mask.length ? cellSet(mask).cells.length : 0;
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
    // A breadth-first flood from every painted cell. Two rules matter here and
    // both were once wrong in a way the player could see on the map:
    //  * the frontier is picked at random, never "oldest first" — oldest-first
    //    is a depth-first walk, which runs to the edge of a continent in a thin
    //    stalk and left the editor's draft as a comb of vertical stripes;
    //  * nothing is ever refused, so the flood cannot punch holes: an interior
    //    hole is a stripe on screen. Shape comes from the frontier walk, size
    //    from the count.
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
      const k = (next() * frontier.length) | 0;
      const cell = frontier[k];
      frontier[k] = frontier[frontier.length - 1];
      frontier.pop();
      inFrontier[cell] = 0;
      if (mask[cell]) continue;
      // "long" keeps a band along the seed's axis. The test is deterministic so
      // it can only refuse cells *outside* the band; a random refusal punched
      // holes in the interior, which read as stripes on the map.
      if (shape === "long" && longAxis) {
        const dx = (cell % w) - seedX;
        const dy = ((cell / w) | 0) - seedY;
        const across = Math.abs(dx * longAxis.y - dy * longAxis.x);
        const along = Math.abs(dx * longAxis.x + dy * longAxis.y);
        if (across > 12 + along * 0.15) continue;
      }
      mask[cell] = 1;
      count++;
      const x = cell % w;
      if (x > 0) pushIf(cell - 1);
      if (x < w - 1) pushIf(cell + 1);
      if (cell - w >= 0) pushIf(cell - w);
      if (cell + w < mask.length) pushIf(cell + w);
    }
    // Thicken: a two-cell-wide strip survives the zoom-out, a one-cell spike
    // becomes a hairline. Two passes of "3 of 4 neighbours painted".
    for (let pass = 0; pass < 2; pass++) {
      const add = [];
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          if (mask[i] || owner[i] < 0) continue;
          const n = (mask[i - 1] ? 1 : 0) + (mask[i + 1] ? 1 : 0) + (mask[i - w] ? 1 : 0) + (mask[i + w] ? 1 : 0);
          if (n >= 3) add.push(i);
        }
      }
      if (!add.length) break;
      for (const i of add) mask[i] = 1;
    }
    fillPinholes(mask, owner, w, h, 2);
    // Count the grid itself, not the cached projection: the flood writes cells
    // straight into the array, so a projection taken earlier reports the old
    // size.
    count = 0;
    for (let i = 0; i < mask.length; i++) if (mask[i]) count++;
  }

  // Shrink: peel one layer at a time, dropping a random share of each layer so
  // the result keeps the original silhouette instead of becoming a blob. This
  // pass is also what trims the few cells fillPinholes() added past the target.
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

// A mask that knows its own cell list, so the editor never has to walk all 1.8M
// map cells to find out what the player painted. `maskCells` is O(map); this is
// O(changed) per stroke, which is what keeps the brush at frame rate on a
// country of forty thousand cells.
const projections = new WeakMap();

export function cellSet(mask) {
  let p = projections.get(mask);
  if (!p) {
    const cells = [];
    for (let i = 0; i < mask.length; i++) if (mask[i]) cells.push(i);
    p = { cells, ids: new Uint8Array(mask.length), dirty: false, version: 0 };
    for (let k = 0; k < cells.length; k++) p.ids[cells[k]] = 1;
    projections.set(mask, p);
  } else if (p.dirty) {
    // Erasing leaves holes: compact them once, on the next read, not per cell.
    p.cells = p.cells.filter((i) => p.ids[i]);
    p.dirty = false;
    p.version++;
  }
  // The list is handed out as-is (no copy per frame), so it carries its own
  // revision: the renderer repaints its layer when the revision moves.
  p.cells.__v = p.version;
  p.cells.__n = p.cells.length;
  return p;
}

// Forget the projection after a flood, a grow, or a wholesale replacement.
export function dropCellSet(mask) {
  if (mask) projections.delete(mask);
}

// Turn a mask into one nation's territory. A mask can paint over several
// countries at once, which is the whole point ("I want the land on both sides
// of this border"); empty masks are rejected by the caller.
export function maskCells(mask) {
  return cellSet(mask).cells;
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
  const banned = new Uint8Array(w.size);
  // Which way the land at the seed runs: the longest horizontal or vertical run
  // of land through the seed, measured up to 40 cells each way.
  let longAxis = null;
  if (shape === "long") {
    const run = (dx, dy) => {
      let n = 0;
      for (let s = 1; s <= 40; s++) {
        const x = seedX + dx * s;
        const y = seedY + dy * s;
        if (x < 0 || y < 0 || x >= w || y >= h || owner[y * w + x] < 0) break;
        n++;
      }
      return n;
    };
    const hx = run(1, 0) + run(-1, 0);
    const hy = run(0, 1) + run(0, -1);
    longAxis = hx >= hy ? { x: 1, y: 0 } : { x: 0, y: 1 };
  }
  while (count < target && frontier.length) {
    // The frontier is consumed in random order, never "oldest first": oldest
    // first is a depth-first walk, which runs to the edge of the continent in a
    // one-cell stalk. That is what turned a 40,000-cell draft into a field of
    // vertical stripes rather than a country.
    //
    // "round" — a disc. "long" — a slab, shaped in the neighbour test below.
    // "wild" (وعر) — a ragged coast: a share of frontier cells is banned, so the
    // border grows capes and inlets instead of a smooth arc. A ban can never land
    // in the interior (the frontier *is* the border) and fillPinholes() below
    // closes any single cell it strands, so the territory stays solid.
    if (shape === "wild" && next() < 0.2) {
      const k = (next() * frontier.length) | 0;
      banned[frontier[k]] = 1;
      frontier[k] = frontier[frontier.length - 1];
      frontier.pop();
      continue;
    }
    const pickIdx = (next() * frontier.length) | 0;
    // Swap-and-pop, not splice. splice() is O(n) and — worse — it shifts the
    // whole list, so the cell pushed a moment ago can end up at the index just
    // read and be dropped. The visible symptom was a draft that grew into
    // vertical stripes instead of a country: growth leaked its newly discovered
    // cells every few steps and only a narrow column survived.
    const cell = frontier[pickIdx];
    frontier[pickIdx] = frontier[frontier.length - 1];
    frontier.pop();
    const x = cell % w;
    const y = (cell / w) | 0;
    const around = [];
    if (x > 0) around.push(cell - 1);
    if (x < w - 1) around.push(cell + 1);
    if (y > 0) around.push(cell - w);
    if (y < h - 1) around.push(cell + w);
    for (const nb of around) {
      if (out[nb] || banned[nb]) continue;
      if (owner[nb] < 0) continue; // never grow into the sea
      // Elongated shape: a slab that widens as it runs along the axis the
      // seed's own land already follows. The test is *deterministic* and only
      // ever refuses cells outside the slab — a random per-cell refusal (the
      // old version) punched holes inside the territory, which read as stripes
      // on the map. Direction is measured once, from the land around the seed.
      if (shape === "long" && longAxis) {
        const dx = x - seedX;
        const dy = y - seedY;
        const across = Math.abs(dx * longAxis.y - dy * longAxis.x);
        const along = Math.abs(dx * longAxis.x + dy * longAxis.y);
        if (across > 16 + along * 0.1) continue;
      }
      if (next() > spread) continue;
      out[nb] = 1;
      count++;
      frontier.push(nb);
      if (count >= target) break;
    }
    if (count >= target) break;
  }
  fillPinholes(out, owner, w, h, opts.fill);
  return out;
}

// A grown territory is a country, not a comb. A single unpainted cell with
// painted land on all four sides is a hole the eye reads as a stripe on the
// map (one cell is a few screen pixels); closing those costs a pass over the
// bounding box and makes every shape solid.
export function fillPinholes(mask, owner, w, h, maxPasses = 2) {
  for (let pass = 0; pass < maxPasses; pass++) {
    const add = [];
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (mask[i] || owner[i] < 0) continue;
        // 3 of 4 rather than 4 of 4: a one-cell notch that a "wild" slope carved
        // off reads as a dot on the map, and closing it costs nothing.
        const n = (mask[i - 1] ? 1 : 0) + (mask[i + 1] ? 1 : 0) + (mask[i - w] ? 1 : 0) + (mask[i + w] ? 1 : 0);
        if (n >= 3) add.push(i);
      }
    }
    if (!add.length) return;
    for (const i of add) mask[i] = 1;
  }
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
  const xs = [];
  const ys = [];
  for (const i of cells) {
    world.owner[i] = id;
    xs.push(i % world.w);
    ys.push((i / world.w) | 0);
  }
  const cx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const cy = ys.reduce((a, b) => a + b, 0) / ys.length;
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
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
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

export function saveCustom(store, def) {
  // The painted border is the one thing that cannot be re-derived from a seed,
  // so it is stored as a run-length string: a 5000-cell country is a few
  // kilobytes instead of a 1.8M-entry array in localStorage.
  let border = null;
  if (def.mask) {
    const runs = [];
    let prev = 0;
    let len = 0;
    for (let i = 0; i < def.mask.length; i++) {
      const v = def.mask[i] ? 1 : 0;
      if (v === prev) {
        len++;
      } else {
        runs.push(len);
        prev = v;
        len = 1;
      }
    }
    runs.push(len);
    border = runs.join(",");
  }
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
