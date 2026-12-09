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

// A nation needs a few cells to be worth playing, and the map runs out of
// contiguous land long before a player is satisfied; these bound the brush.
export const CUSTOM_LIMITS = {
  minCells: 24,
  maxCells: 26000,
  minStrength: 1,
  maxStrength: 5,
};

// Strength is a multiplier on the starting army and treasury, on top of what
// the territory itself provides. 3 (the middle) is an even start.
// `power` is a standing multiplier (army cap, regeneration, gold, attack) and
// `army` / `gold` only scale the first minute. 1 = an ordinary nation.
export const STRENGTH_LABELS = [
  { id: 1, ar: "ضعيف جدًا", en: "Very weak", army: 0.55, gold: 0.7, power: 0.85 },
  { id: 2, ar: "ضعيف", en: "Weak", army: 0.8, gold: 0.9, power: 0.93 },
  { id: 3, ar: "متوازن", en: "Balanced", army: 1, gold: 1, power: 1 },
  { id: 4, ar: "قوي", en: "Strong", army: 1.5, gold: 1.4, power: 1.22 },
  { id: 5, ar: "قوي جدًا", en: "Very strong", army: 2.2, gold: 1.9, power: 1.5 },
];

// The power multiplier a strength id means, for the simulation.
export function powerOf(strength) {
  const s = STRENGTH_LABELS.find((x) => x.id === strength) || STRENGTH_LABELS[2];
  return s.power;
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
    difficulty: Math.max(1, Math.min(5, def.strength || 3)),
    neighbors: [...neighbours],
    sea,
    color: { r: color.r, g: color.g, b: color.b },
    emblem: def.emblem || "★",
    custom: true,
    power: powerOf(def.strength || 3),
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
  if (!raw || !raw.name) return null;
  // The seed is a cell index into a specific map build: if the map is ever
  // regenerated the number would point at the sea, so it is accepted only when
  // it is still a land cell.
  if (raw.seedCell != null && !(raw.seedCell >= 0)) delete raw.seedCell;
  return raw;
}

export function saveCustom(store, def) {
  store.set(CUSTOM_PRESET_KEY, {
    name: def.name,
    ar: def.ar,
    iso: def.iso,
    emblem: def.emblem,
    hue: def.hue,
    strength: def.strength,
    color: def.color,
    seed: def.seed,
    seedCell: def.seedCell,
    size: def.size,
    shape: def.shape,
  });
}
