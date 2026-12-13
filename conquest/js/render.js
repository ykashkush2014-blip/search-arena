// Canvas renderer. Draws the political map as chunky pixels (batched per
// scanline), plus country borders, ruins, capitals, buildings, missiles,
// explosions, attack fronts and labels. Deliberately avoids per-cell fillRect
// calls so a 1.8M-cell map stays smooth.
import { BUILDING_BY_KEY } from "./data.js";
import { getLang, t, arabicDigits } from "./i18n.js";
import { FLAG_SHEET, FLAG_SHEET_SIZE, FLAG_TILE, FLAG_INDEX, unpackFlags } from "./flags.js";

const OCEAN_DEEP = [13, 24, 39];
const OCEAN_SHALLOW = [26, 50, 76];
const OFFMAP_LAND = [40, 45, 54];
const RUIN_COLOR = [104, 88, 68];
const DEAD_LAND = [40, 40, 46];

// -------------------------------------------------------------- flag atlas ---
// Real country flags, baked into one sprite sheet at build time
// (scripts/gen-flags.mjs) instead of fetched per country: 233 requests and 233
// decoders on a 236-nation map is exactly the kind of thing that makes a map
// take a second to paint. The sheet is a data URL, so it works from file://,
// offline, and inside the single-file build.
let flagSheet = null;
let flagSheetReady = false;

export function loadFlags() {
  if (flagSheetReady) return Promise.resolve(flagSheet);
  // DecompressionStream is the one browser API this needs; a very old browser
  // simply keeps the generated banners, which every screen already falls back to.
  if (typeof DecompressionStream === "undefined") return Promise.resolve(null);
  return unpackFlags(FLAG_SHEET, FLAG_SHEET_SIZE)
    .then((canvas) => {
      // A canvas is a valid drawImage() source everywhere, and it is what
      // unpacking produced: the sheet never exists as an image element.
      flagSheet = canvas;
      flagSheetReady = true;
      return canvas;
    })
    .catch(() => null);
}

// Test seam: some checks (and the shot harnesses) already hold an unpacked
// sheet and want the renderer to use it without a DecompressionStream.
export function useFlagSheet(canvas) {
  flagSheet = canvas || null;
  flagSheetReady = !!canvas;
  return flagSheet;
}

export function flagsReady() {
  return flagSheetReady;
}

// The sheet rectangle for a country, or null when it has no artwork (the
// custom nation does not: the player brings or designs its flag).
export function flagRect(iso) {
  const box = FLAG_INDEX[String(iso || "").toUpperCase()];
  if (!box || !flagSheet) return null;
  return { sx: box[0], sy: box[1], sw: FLAG_TILE.w, sh: FLAG_TILE.h };
}

// Paint a real flag into a rectangle. `fit` is "stretch" (fill the box, used by
// the HUD chip and the capital banner) or "contain" (keep the flag's aspect,
// used where the box is not the flag's shape).
export function drawCountryFlag(ctx, iso, x, y, w, h, opts = {}) {
  const r = flagRect(iso);
  if (!r) return false;
  const smooth = opts.smooth ?? (w > FLAG_TILE.w * 0.5);
  const prev = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = smooth;
  if (opts.contain) {
    const k = Math.min(w / r.sw, h / r.sh);
    const dw = r.sw * k;
    const dh = r.sh * k;
    ctx.drawImage(flagSheet, r.sx, r.sy, r.sw, r.sh, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  } else {
    ctx.drawImage(flagSheet, r.sx, r.sy, r.sw, r.sh, x, y, w, h);
  }
  ctx.imageSmoothingEnabled = prev;
  return true;
}

// ---------------------------------------------------------------- banners ---
// A nation's flag is generated, never fetched: the nation's own colour plus a
// lighter field and an emblem. Drawing it here (instead of shipping images)
// keeps a 236-nation map light and lets a custom nation have a flag the moment
// the player types a name.

// The two colours of a flag: the nation colour, and partner tones shifted just
// far enough to read as a second stripe.
export function flagColors(color) {
  const { r, g, b } = color;
  const dark = { r: Math.round(r * 0.55), g: Math.round(g * 0.55), b: Math.round(b * 0.6) };
  const light = {
    r: Math.round(r + (255 - r) * 0.55),
    g: Math.round(g + (255 - g) * 0.55),
    b: Math.round(b + (255 - b) * 0.55),
  };
  return { base: { r, g, b }, dark, light };
}

// The single colour a draft's land is painted in: the player's own nation
// colour, pulled towards full saturation so it stays readable at 80% opacity
// over the map (the map's own countries are already muted).
function draftLandColor(def) {
  const c = (def && def.color) || { r: 84, g: 124, b: 168 };
  const mx = Math.max(c.r, c.g, c.b);
  if (mx < 70) return `rgb(${c.r},${c.g},${c.b})`;
  const lift = (v) => Math.round(Math.max(0, Math.min(255, v * 1.18 + 12)));
  return `rgb(${lift(c.r)},${lift(c.g)},${lift(c.b)})`;
}

// The flag identity a cached draft layer was painted with; when this changes the
// layer must be repainted (a new flag recolours the land).
function draftFlagKey(def) {
  if (!def) return "";
  if (def.flagSwatch) return "s:" + def.flagSwatch.map((x) => x.r + "," + x.g + "," + x.b).join("|");
  return "c:" + (def.color ? def.color.r + "," + def.color.g + "," + def.color.b : "");
}

// Flags come from a stable hash of the nation id, so a nation keeps the same
// banner for the whole match — and the same one on every client.
const FLAG_PATTERNS = ["stripes", "cross", "chevron", "canton", "diamond", "halves"];

export function flagPattern(id) {
  return FLAG_PATTERNS[Math.abs(id * 2654435761) % FLAG_PATTERNS.length];
}

// Paint a flag into a rectangle. Coordinates are in the caller's units, so the
// same function draws a 12 px map marker and a 64 px picker preview.
export function drawFlag(ctx, x, y, w, h, nation, opts = {}) {
  // A player-made nation's flag can come from an uploaded image; a real
  // country's is a tile in the baked sheet. Both win over the procedural
  // banner, which stays as the fallback for a draft that has neither yet.
  if (nation.flag && flagSheet) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.drawImage(nation.flag, x, y, w, h);
    ctx.restore();
    ctx.strokeStyle = "rgba(10,12,18,0.7)";
    ctx.lineWidth = Math.max(1, Math.min(w, h) * 0.06);
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    return;
  }
  // A real country, or a player-made one that chose a real flag: straight from
  // the sheet. The ISO code is the key — a custom nation keeps its own initials
  // in `iso` for the HUD text, so it points at the sheet with `flagIso`.
  const artIso = (nation.custom ? nation.flagIso : nation.iso) || null;
  if (artIso && flagSheet && FLAG_INDEX[String(artIso).toUpperCase()]) {
    drawCountryFlag(ctx, artIso, x, y, w, h, { smooth: h >= 18 });
    ctx.strokeStyle = "rgba(10,12,18,0.7)";
    ctx.lineWidth = Math.max(1, Math.min(w, h) * 0.06);
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    return;
  }
  const color = nation.color || { r: 120, g: 130, b: 150 };
  const { dark, light } = flagColors(color);
  const rgb = (c) => `rgb(${c.r},${c.g},${c.b})`;
  const pattern = opts.pattern || flagPattern(nation.id ?? 0);
  const emblem = nation.emblem || null;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = rgb(color);
  ctx.fillRect(x, y, w, h);
  const band = h / 3;
  if (pattern === "stripes") {
    ctx.fillStyle = rgb(dark);
    ctx.fillRect(x, y + band, w, band);
    ctx.fillStyle = rgb(light);
    ctx.fillRect(x, y + band * 2, w, band);
  } else if (pattern === "halves") {
    ctx.fillStyle = rgb(dark);
    ctx.fillRect(x, y + h / 2, w, h / 2);
  } else if (pattern === "cross") {
    ctx.fillStyle = rgb(light);
    ctx.fillRect(x + w * 0.4, y, w * 0.2, h);
    ctx.fillRect(x, y + h * 0.4, w, h * 0.2);
  } else if (pattern === "canton") {
    ctx.fillStyle = rgb(dark);
    ctx.fillRect(x, y, w * 0.45, h * 0.5);
  } else if (pattern === "chevron") {
    ctx.fillStyle = rgb(light);
    ctx.beginPath();
    ctx.moveTo(x, y + h);
    ctx.lineTo(x + w * 0.5, y + h * 0.45);
    ctx.lineTo(x + w, y + h);
    ctx.closePath();
    ctx.fill();
  } else if (pattern === "diamond") {
    ctx.fillStyle = rgb(light);
    ctx.beginPath();
    ctx.moveTo(x + w / 2, y + h * 0.18);
    ctx.lineTo(x + w * 0.82, y + h / 2);
    ctx.lineTo(x + w / 2, y + h * 0.82);
    ctx.lineTo(x + w * 0.18, y + h / 2);
    ctx.closePath();
    ctx.fill();
  }
  if (emblem && h >= 9) {
    // The emblem sits on a disc so it stays legible over any stripe behind it.
    const cx = x + w / 2;
    const cy = y + h / 2;
    const rad = Math.min(w, h) * 0.3;
    ctx.fillStyle = "rgba(12,14,20,0.55)";
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffe9a8";
    ctx.font = `700 ${Math.round(Math.min(w, h) * 0.52)}px "Cairo", system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(emblem, cx, cy + Math.min(w, h) * 0.03);
  }
  ctx.restore();
  // The frame is drawn unclipped and last, so it stays a crisp pixel line.
  ctx.strokeStyle = "rgba(10,12,18,0.7)";
  ctx.lineWidth = Math.max(1, Math.min(w, h) * 0.06);
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
}

export class Renderer {
  constructor(canvas, world, game) {
    this.canvas = canvas;
    // Shift+drag build rectangle: two corner cells, or null when idle.
    this.area = null;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.world = world;
    this.game = game;
    this.cam = { x: 0, y: 0, zoom: 3 };
    this.cellBuf = new Uint8Array(world.size * 4);
    this.oceanBuf = new Uint8Array(world.size * 4);
    this.mapCanvas = document.createElement("canvas");
    this.mapCtx = this.mapCanvas.getContext("2d");
    this.baseCanvas = document.createElement("canvas");
    this.bctx = this.baseCanvas.getContext("2d", { alpha: false });
    this.baseKey = "";
    this.baseOwn = -1;
    this.bufVersion = -1;
    this.showBuildings = true;
    this.dirty = true;
    this.highlight = null;
    this.selected = null;
    // Custom-nation editor preview: {cells, def} painted on top of the real
    // map without touching the ownership grid.
    this.draft = null;
    this.hoverCell = -1;
    this.brush = null;
    this.brushOk = true;
    this.labels = true;
    this.mode = "paint";
    this.strikeKind = "missile";
    this.dpr = 1;
    this.resize();
    this.buildOcean();
  }

  setGame(game) {
    this.game = game;
    this.world = game.world;
    this.cellBuf = new Uint8Array(game.world.size * 4);
    this.buildOcean();
    this.bufVersion = -1;
    this.bufWar = undefined;
    this.baseOwn = -1;
    this.baseKey = "";
    this.mmCanvas = null;
    this.dirty = true;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(320, Math.floor(rect.width || 800));
    const h = Math.max(240, Math.floor(rect.height || 600));
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.floor(w * this.dpr);
    this.canvas.height = Math.floor(h * this.dpr);
    this.viewW = w;
    this.viewH = h;
    this.ctx.imageSmoothingEnabled = false;
    this.baseCanvas.width = this.canvas.width;
    this.baseCanvas.height = this.canvas.height;
    this.baseKey = "";
    this.dirty = true;
  }

  // ------------------------------------------------------------- camera ----

  maxZoom() {
    return 16;
  }

  minZoom() {
    return Math.max(0.6, Math.min(this.viewW / this.world.w, this.viewH / this.world.h) * 0.9);
  }

  fitTo(bounds, pad = 0.94) {
    const bw = bounds.x1 - bounds.x0 + 1;
    const bh = bounds.y1 - bounds.y0 + 1;
    // pad 1 means "fill the panel": whatever is left over after matching the
    // aspect ratio is covered by zooming to the *larger* of the two fits, so the
    // map bleeds off the edges instead of leaving dark bands top and bottom.
    // Every picker, lobby and editor "fit" was leaving those bands.
    const fill = pad >= 1;
    const zoom = fill
      ? Math.max((this.viewW * pad) / bw, (this.viewH * pad) / bh)
      : Math.min((this.viewW * pad) / bw, (this.viewH * pad) / bh);
    // fitTo means "show me this region", so it must never be refused by the
    // camera's own zoom floor. minZoom() is 0.9× the whole-world fit: on a
    // panel smaller than the world map that floor is *greater* than a real fit,
    // so every picker/lobby/editor "fit" overshot and the map spilled out of
    // its box, leaving black bands at the top (the two screenshots). The floor
    // stays for pinch/wheel zoom; a fit is allowed to go down to 0.2.
    this.cam.zoom = Math.max(0.2, Math.min(this.maxZoom(), zoom));
    this.cam.x = bounds.x0 + bw / 2 - this.viewW / (2 * this.cam.zoom);
    this.cam.y = bounds.y0 + bh / 2 - this.viewH / (2 * this.cam.zoom);
    this.clampCam();
    this.dirty = true;
  }

  centerOn(cx, cy) {
    this.cam.x = cx - this.viewW / (2 * this.cam.zoom);
    this.cam.y = cy - this.viewH / (2 * this.cam.zoom);
    this.clampCam();
    this.dirty = true;
  }

  clampCam() {
    const { w, h } = this.world;
    const vw = this.viewW / this.cam.zoom;
    const vh = this.viewH / this.cam.zoom;
    const padX = Math.min(w * 0.6, vw * 0.3);
    const padY = Math.min(h * 0.6, vh * 0.3);
    if (vw >= w + padX * 2) this.cam.x = (w - vw) / 2;
    else this.cam.x = Math.min(w - vw + padX, Math.max(-padX, this.cam.x));
    if (vh >= h + padY * 2) this.cam.y = (h - vh) / 2;
    else this.cam.y = Math.min(h - vh + padY, Math.max(-padY, this.cam.y));
    this.dirty = true;
  }

  zoomAt(sx, sy, factor) {
    const before = this.screenToWorld(sx, sy);
    this.cam.zoom = Math.max(this.minZoom(), Math.min(this.maxZoom(), this.cam.zoom * factor));
    const after = this.screenToWorld(sx, sy);
    this.cam.x += before.x - after.x;
    this.cam.y += before.y - after.y;
    this.clampCam();
  }

  panBy(dx, dy) {
    this.cam.x += dx;
    this.cam.y += dy;
    this.clampCam();
  }

  screenToWorld(sx, sy) {
    return { x: this.cam.x + sx / this.cam.zoom, y: this.cam.y + sy / this.cam.zoom };
  }

  worldToScreen(wx, wy) {
    return { x: (wx - this.cam.x) * this.cam.zoom, y: (wy - this.cam.y) * this.cam.zoom };
  }

  cellToScreen(i) {
    const w = this.world.w;
    return this.worldToScreen(i % w, (i / w) | 0);
  }

  screenToCell(sx, sy) {
    const p = this.screenToWorld(sx, sy);
    return this.cellAt(p.x, p.y);
  }

  cellAt(wx, wy) {
    const x = Math.floor(wx);
    const y = Math.floor(wy);
    if (x < 0 || y < 0 || x >= this.world.w || y >= this.world.h) return -1;
    return y * this.world.w + x;
  }

  // ------------------------------------------------------------- buffers ---

  buildOcean() {
    const { w, h } = this.world;
    const buf = this.oceanBuf;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const n = Math.sin(x * 0.021) * Math.cos(y * 0.017) + Math.sin((x + y * 1.3) * 0.008) * 0.8;
        const t = Math.max(0, Math.min(1, 0.5 + n * 0.34 - (y / h) * 0.25));
        const o = (y * w + x) * 4;
        buf[o] = OCEAN_DEEP[0] + (OCEAN_SHALLOW[0] - OCEAN_DEEP[0]) * t;
        buf[o + 1] = OCEAN_DEEP[1] + (OCEAN_SHALLOW[1] - OCEAN_DEEP[1]) * t;
        buf[o + 2] = OCEAN_DEEP[2] + (OCEAN_SHALLOW[2] - OCEAN_DEEP[2]) * t;
        buf[o + 3] = 255;
        if ((x & 7) === 0 || (y & 7) === 0) {
          buf[o] += 2;
          buf[o + 1] += 3;
          buf[o + 2] += 4;
        }
      }
    }
  }

  // Full recompute of the colour buffer (only on load / era change).
  fullBuffer() {
    const { world, game } = this;
    const { w, h, owner } = world;
    for (let i = 0; i < w * h; i++) this.paintCell(i);
    this.bufVersion = game.ownerVersion || 0;
    this.dirty = true;
    this.bh = h;
    void owner;
  }

  // A flag swatch is worth painting only if it has some colour in it: three
  // tones that are all near-white, or all the same, carry no information and
  // would just paint the country pale.
  swatchIsReadable(sw) {
    let lo = 255;
    let hi = 0;
    let chroma = 0;
    for (const c of sw) {
      const mx = Math.max(c.r, c.g, c.b);
      const mn = Math.min(c.r, c.g, c.b);
      chroma = Math.max(chroma, mx - mn);
      const l = (mx + mn) / 2;
      lo = Math.min(lo, l);
      hi = Math.max(hi, l);
    }
    if (hi < 96) return true; // a dark flag is still a colour on the map
    return hi - lo >= 42 || chroma >= 48;
  }

  // The flag band covering a cell of a custom nation. Bands run across the
  // territory's own bounding box, so the flag reads as a flag on the map
  // instead of as noise: three horizontal stripes, light / base / dark.
  flagToneAt(def, i) {
    if (!def.flagBox) return null;
    const { x0, y0, x1, y1 } = def.flagBox;
    const x = i % this.world.w;
    const y = (i / this.world.w) | 0;
    const t = (y - y0) / Math.max(1, y1 - y0 + 1);
    const cx = (x - x0) / Math.max(1, x1 - x0 + 1);
    // On the map the flag is a tint, not a poster: the bands stay inside the
    // nation's own colour range, so the country still reads as one colour at a
    // glance while its pattern shows through. (The flag artwork itself, in the
    // HUD and the picker, uses the high-contrast version.)
    const base = def.color;
    const shade = (k) => ({
      r: Math.max(0, Math.min(255, Math.round(base.r * k))),
      g: Math.max(0, Math.min(255, Math.round(base.g * k))),
      b: Math.max(0, Math.min(255, Math.round(base.b * k))),
    });
    const colors = { base: shade(1), dark: shade(0.8), light: shade(1.22) };
    // A flag picked from the sheet, or an uploaded picture, echoes onto the
    // land as *light and shade* of the nation's own colour — never as the flag's
    // own hues. Painting the real red/white/black bands of Egypt across a
    // player's territory a few hundred kilometres away reads as a second Egypt;
    // brightness alone keeps the country one colour on a war map (which is how
    // you find your own land) while the flag still shows through. The flag
    // artwork itself, on the capital's pole, says whose it is.
    const sw = def.flagSwatch;
    if (sw && this.swatchIsReadable(sw)) {
      const lum = (c) => 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
      const l = sw.map(lum);
      const mean = Math.max(1, (l[0] + l[1] + l[2]) / 3);
      const r = (t < 0.5 ? l[0] : t < 0.8 ? l[1] : l[2]) / mean;
      // A third of the difference is enough to see the flag's shape; the rest
      // of the range would turn the country into a poster of it.
      return shade(Math.max(0.84, Math.min(1.16, 1 + (r - 1) * 0.36)));
    }
    switch (def.flagPattern) {
      case "halves":
        return t < 0.5 ? colors.base : colors.dark;
      case "cross": {
        const inCross = cx > 0.4 && cx < 0.6 || t > 0.4 && t < 0.6;
        return inCross ? colors.light : colors.base;
      }
      case "canton":
        return cx < 0.45 && t < 0.5 ? colors.dark : colors.base;
      case "diamond": {
        const d = Math.abs(cx - 0.5) + Math.abs(t - 0.5);
        return d < 0.34 ? colors.light : colors.base;
      }
      case "chevron":
        return Math.abs(t - 0.55) < cx * 0.6 ? colors.light : colors.base;
      default:
        // stripes: three horizontal bands
        return t < 0.33 ? colors.base : t < 0.66 ? colors.dark : colors.light;
    }
  }

  // Colour a single cell into the buffer (shared by full & incremental paths).
  // The camps can arrive after a match has already been painted (bootGame sets
  // them once the duel is built), so a new set forces the baked buffer to repaint.
  setCamps(c) {
    this.camps = c || null;
    // Repaint the cell buffer (the camp hue is baked into it) *and* throw away
    // the cached static layer. renderBase() decides whether to repaint from the
    // camera and the ownership version alone, so without this the board kept
    // showing the pixels from before the camps arrived: a match painted as an
    // ordinary world, two flat national colours, with the camp palette sitting
    // unused in the buffer. Every gate measured the buffer and passed.
    this.baseKey = "";
    this.baseOwn = -1;
    // The minimap is cached on its own canvas keyed by ownerVersion, and the
    // camp colours are painted from `camps`, so a camp change has to drop it too
    // — otherwise the HUD keeps drawing the previous palette beside a board
    // that has already switched.
    this.mmCanvas = null;
    this.fullBuffer();
  }

  paintCell(i) {
    const { world, game } = this;
    const o = world.owner[i];
    const buf = this.cellBuf;
    const b = i * 4;
    buf[b + 3] = 255;
    if (o === -1) {
      buf[b] = this.oceanBuf[b];
      buf[b + 1] = this.oceanBuf[b + 1];
      buf[b + 2] = this.oceanBuf[b + 2];
      return;
    }
    if (o === -2) {
      buf[b] = RUIN_COLOR[0];
      buf[b + 1] = RUIN_COLOR[1];
      buf[b + 2] = RUIN_COLOR[2];
      return;
    }
    if (o === -3) {
      buf[b] = OFFMAP_LAND[0];
      buf[b + 1] = OFFMAP_LAND[1];
      buf[b + 2] = OFFMAP_LAND[2];
      return;
    }
    // A nation object can be missing (or not yet marked alive) on screens that
    // paint the map without a running game: the country picker and the lesson
    // both render from a stub. Falling back to DEAD_LAND there painted every
    // country grey — the picker and the whole tutorial were a field of dust.
    // The map bundle carries each country's colour, so use it.
    const n = game.nations.get(o);
    if ((!n || !n.alive) && !world.countries[o]) {
      buf[b] = DEAD_LAND[0];
      buf[b + 1] = DEAD_LAND[1];
      buf[b + 2] = DEAD_LAND[2];
      return;
    }
    const def = (n && n.def) || world.countries[o];
    // An Arena half is one nation, so painting from `owner` alone flattened the
    // continent into two solid blocks with no borders inside them. `arenaBase`
    // keeps the ownership from before the halves were merged: the colour still
    // comes from the camp, so "whose side" is answered at a glance, but the
    // brightness comes from the original country, so the half still reads as
    // the countries it is made of.
    const baseOwner = world.arenaBase ? world.arenaBase[i] : o;
    const baseDef = world.arenaBase && baseOwner >= 0 ? world.countries[baseOwner] : null;
    const col = (baseDef && baseDef.color) || def.color;
    const sh = world.shade[i] * 0.01;
    let r = col.r * sh;
    let g = col.g * sh;
    let bl = col.b * sh;
    // A player-made nation wears its flag on its territory: the same bands the
    // banner uses, painted across the land so the country is recognisable from
    // its shape *and* its colours at any zoom.
    const flagTone = def.custom && n ? this.flagToneAt(def, i) : null;
    if (flagTone) {
      r = flagTone.r * sh;
      g = flagTone.g * sh;
      bl = flagTone.b * sh;
    }
    // In a daily mission the map has to answer one question at a glance: whose
    // land is this? Two camps, two banners — so every country is tinted towards
    // its camp's colour while its own colour and flag still show through. Before
    // this, the mission was fought on a map of 40 ordinary nation colours and
    // nothing told the player which of them were on his side.
    const camps = this.camps;
    if (camps && camps.sides) {
      const side = camps.sides.get(o);
      if (side) {
        const cc = side === 1 ? camps.mine : camps.theirs;
        const leader = side === 1 ? camps.leader : camps.rival;
        // In an Arena match a half *is* one nation — mergeCamps gives the whole
        // side to a single country. Exempting that country from the camp colour
        // therefore exempted the entire half: every cell took this branch, the
        // board painted in two national colours, and the two camp colours never
        // appeared at all. That is why every Arena map looked the same. The
        // exemption still applies in a daily mission, where a camp holds a
        // dozen countries and picking one out is useful.
        if (o === leader && camps.keepLeader !== false) {
          // The two countries that started the war keep their own colour, so
          // the player can always find himself and his enemy on the map.
          const t = camps.tintLeader;
          r = r * (1 - t) + cc[0] * t;
          g = g * (1 - t) + cc[1] * t;
          bl = bl * (1 - t) + cc[2] * t;
        } else {
          // Every other member of a camp wears the camp's colour. Mixing the
          // nation's own colour in at this level kept its shade (so the terrain
          // still reads) but made both camps a muddy warm brown: the whole
          // continent looked like one side. The camp hue is now near-total and
          // only the brightness carries over.
          const lum = (r * 0.299 + g * 0.587 + bl * 0.114) / 255;
          const f = 0.62 + 0.72 * Math.max(0, Math.min(1, lum));
          // `lum` is the *original country's*, so with arenaBase the half keeps
          // the internal borders of the countries it was built from while the
          // hue still says which side owns them.
          r = cc[0] * f;
          g = cc[1] * f;
          bl = cc[2] * f;
        }
      }
    }
    // Bake the border into the pixels: cells that touch another nation (or the
    // sea) get a darker rim, and war fronts glow red. This keeps the map
    // crunchy and pixel-perfect at every zoom level with zero line artefacts.
    const w2 = world.w;
    const x = i % w2;
    const y = (i / w2) | 0;
    let edge = 0;
    let war = false;
    let front = false;
    const chk = (j) => {
      const o2 = world.owner[j];
      if (o2 === o) return;
      edge = 1;
      // The seam between the two camps is the front line, not a skirmish. In a
      // duel *every* nation is at war with the other camp, so the war glow lit
      // the whole seam: blended over lilac land it came out pink and read as a
      // rendering artefact straight across the continent (the reported line).
      // The seam is drawn on purpose by drawCampsOverlay instead, so the red
      // wash is skipped exactly there.
      // Two cases, and both must be covered because the camp map is not
      // always there when the seam is painted (a mirror can boot before the
      // camp message arrives):
      //   * the camps are known and these two cells are on opposite sides;
      //   * or the two cells are the two *halves* of a duel — which is the
      //     same thing, expressed on the sides the game itself keeps.
      const campsHere = this.camps && this.camps.sides;
      if (campsHere && o >= 0 && o2 >= 0) {
        const a = campsHere.get(o);
        const b2 = campsHere.get(o2);
        if (a && b2 && a !== b2) { front = true; return; }
      }
      if (!campsHere && o >= 0 && o2 >= 0) {
        const na = game.byId ? game.byId[o] : null;
        const nb = game.byId ? game.byId[o2] : null;
        const sa = na && na.duelSide;
        const sb = nb && nb.duelSide;
        if (sa && sb && sa !== sb) { front = true; return; }
      }
      if (o2 >= 0 && n && n.war && n.war.has(o2)) war = true;
    };
    if (x > 0) chk(i - 1);
    if (x < w2 - 1) chk(i + 1);
    if (y > 0) chk(i - w2);
    if (y < world.h - 1) chk(i + w2);
    if (edge) {
      if (front) {
        // A clean edge on the front line; the gold seam goes on top of it.
        r *= 0.72;
        g *= 0.72;
        bl *= 0.76;
      } else if (war) {
        r = r * 0.55 + 190 * 0.45;
        g = g * 0.55 + 40 * 0.45;
        bl = bl * 0.55 + 36 * 0.45;
      } else {
        r *= 0.66;
        g *= 0.66;
        bl *= 0.7;
      }
    }
    buf[b] = Math.min(255, r);
    buf[b + 1] = Math.min(255, g);
    buf[b + 2] = Math.min(255, bl);
  }

  // Repaint only the cells that changed since the last frame.
  applyDirty() {
    const game = this.game;
    const list = game.dirtyCells;
    if (this.bufRepaint !== game.fullRepaint) {
      this.bufRepaint = game.fullRepaint;
      this.bufWar = game.warVersion;
      this.fullBuffer();
      if (list) list.length = 0;
      return;
    }
    if (this.bufWar !== game.warVersion) {
      this.bufWar = game.warVersion;
      this.fullBuffer();
      if (list) list.length = 0;
      return;
    }
    if (this.bufVersion === undefined || this.bufVersion < 0) {
      this.fullBuffer();
      if (list) list.length = 0;
      return;
    }
    if (!list || !list.length) {
      this.bufVersion = game.ownerVersion || 0;
      return;
    }
    const w = this.world.w;
    const h = this.world.h;
    const seen = this._seen || (this._seen = new Set());
    seen.clear();
    for (let k = 0; k < list.length; k++) {
      const i = list[k];
      if (seen.has(i)) continue;
      seen.add(i);
      this.paintCell(i);
      const x = i % w;
      const y = (i / w) | 0;
      // neighbours too, so coastlines and thin borders repaint correctly
      if (x > 0) this.paintCell(i - 1);
      if (x < w - 1) this.paintCell(i + 1);
      if (y > 0) this.paintCell(i - w);
      if (y < h - 1) this.paintCell(i + w);
    }
    list.length = 0;
    this.bufVersion = game.ownerVersion || 0;
  }

  drawMap(ctx) {
    if (!ctx) ctx = this.ctx;
    const world = this.world;
    const w = world.w;
    const zoom = this.cam.zoom;
    const camX = this.cam.x;
    const camY = this.cam.y;

    this.applyDirty();

    const firstCol = Math.max(0, Math.floor(camX) - 1);
    const lastCol = Math.min(w - 1, Math.ceil(camX + this.viewW / zoom) + 1);
    const firstRow = Math.max(0, Math.floor(camY) - 1);
    const lastRow = Math.min(world.h - 1, Math.ceil(camY + this.viewH / zoom) + 1);
    const cols = lastCol - firstCol + 1;
    const rows = lastRow - firstRow + 1;
    if (cols <= 0 || rows <= 0) return;

    if (this.mapCanvas.width !== cols || this.mapCanvas.height !== rows) {
      this.mapCanvas.width = cols;
      this.mapCanvas.height = rows;
    }
    // One ImageData, reused: a fresh ~230 KB allocation every frame is needless
    // GC pressure while the player pans.
    let img = this._mapImg;
    if (!img || img.width !== cols || img.height !== rows) {
      img = this._mapImg = this.mapCtx.createImageData(cols, rows);
    }
    const data = img.data;
    const src = this.cellBuf;
    const { coast, owner } = world;
    for (let y = 0; y < rows; y++) {
      const rowStart = (firstRow + y) * w + firstCol;
      let si = rowStart * 4;
      let di = y * cols * 4;
      for (let x = 0; x < cols; x++) {
        let r = src[si];
        let g = src[si + 1];
        let bl = src[si + 2];
        const i = rowStart + x;
        if (coast[i] && owner[i] >= 0) {
          r = Math.min(255, r * 1.1 + 13);
          g = Math.min(255, g * 1.12 + 14);
          bl = Math.min(255, bl * 1.05 + 12);
        }
        data[di] = r;
        data[di + 1] = g;
        data[di + 2] = bl;
        data[di + 3] = 255;
        si += 4;
        di += 4;
      }
    }
    this.mapCtx.putImageData(img, 0, 0);

    ctx.imageSmoothingEnabled = false;
    const dx = (firstCol - camX) * zoom;
    const dy = (firstRow - camY) * zoom;
    const snap = this.dpr;
    const sdx = Math.round(dx * snap) / snap;
    const sdy = Math.round(dy * snap) / snap;
    // One screen pixel of bleed on the right and bottom only. Rounding the blit
    // origin and the cell-snapped edge math leaves a hairline of background
    // where the map should meet the panel edge at fractional zooms. Bleeding the
    // *interior* side (not the top/left) cannot paint over anything real: every
    // cell is only ever the same cell squashed by a fraction of a pixel.
    const bleed = 1 / Math.max(1, snap);
    ctx.drawImage(
      this.mapCanvas,
      0, 0, cols, rows,
      sdx, sdy,
      cols * zoom + bleed, rows * zoom + bleed
    );
  }

  // ------------------------------------------------------------- borders ---

  drawBorders(ctx) {
    if (!ctx) ctx = this.ctx;
    const { world, game } = this;
    const { w, h, owner } = world;
    const zoom = this.cam.zoom;
    if (zoom < 1.05) return;
    const firstCol = Math.max(1, Math.floor(this.cam.x) - 1);
    const lastCol = Math.min(w - 2, Math.ceil(this.cam.x + this.viewW / zoom) + 1);
    const firstRow = Math.max(1, Math.floor(this.cam.y) - 1);
    const lastRow = Math.min(h - 2, Math.ceil(this.cam.y + this.viewH / zoom) + 1);
    ctx.lineWidth = zoom > 6 ? 1.4 : 1;
    ctx.setLineDash([]);

    const buckets = new Map();
    const push = (color, x1, y1, x2, y2) => {
      let arr = buckets.get(color);
      if (!arr) buckets.set(color, (arr = []));
      arr.push(x1, y1, x2, y2);
    };
    const atWar = new Set();
    for (const n of game.nations.values()) {
      for (const id of n.war) {
        atWar.add(n.id < id ? n.id + ":" + id : id + ":" + n.id);
      }
    }
    const sad = (a, b) => (a < b ? a + ":" + b : b + ":" + a);
    // Your own frontier is the one line you look for all match, so it is drawn
    // in gold over the normal border colour — the same cue the reference art
    // uses for the player's realm.
    const me = game.player()?.id ?? -1;

    for (let y = firstRow; y <= lastRow; y++) {
      for (let x = firstCol; x <= lastCol; x++) {
        const i = y * w + x;
        const o = owner[i];
        const r = owner[i + 1];
        if (o !== r) {
          let color = "rgba(10,12,18,0.72)";
          if (o === me || r === me) color = "rgba(255,213,110,0.95)";
          else if (o >= 0 && r >= 0 && atWar.has(sad(o, r))) color = "rgba(255,96,86,0.95)";
          else if (o === -2 || r === -2) color = "rgba(60,46,34,0.45)";
          push(color, x + 1, y, x + 1, y + 1);
        }
        const d = owner[i + w];
        if (o !== d) {
          let color = "rgba(10,12,18,0.72)";
          if (o === me || d === me) color = "rgba(255,213,110,0.95)";
          else if (o >= 0 && d >= 0 && atWar.has(sad(o, d))) color = "rgba(255,96,86,0.95)";
          else if (o === -2 || d === -2) color = "rgba(60,46,34,0.45)";
          push(color, x, y + 1, x + 1, y + 1);
        }
      }
    }
    const camX = this.cam.x;
    const camY = this.cam.y;
    for (const [color, arr] of buckets) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      for (let k = 0; k < arr.length; k += 4) {
        ctx.moveTo((arr[k] - camX) * zoom, (arr[k + 1] - camY) * zoom);
        ctx.lineTo((arr[k + 2] - camX) * zoom, (arr[k + 3] - camY) * zoom);
      }
      ctx.stroke();
    }
  }

  // ------------------------------------------------------------- overlays ---

  drawOverlay() {
    const ctx = this.ctx;
    const game = this.game;
    const zoom = this.cam.zoom;

    // selected / hovered country ring at its capital
    const id = this.selected != null ? this.selected : this.highlight;
    if (id != null) {
      const n = game.byId[id];
      if (n && n.alive && n.capital >= 0) {
        const s = this.cellToScreen(n.capital);
        ctx.save();
        ctx.globalAlpha = 0.25 + Math.sin(game.time * 3) * 0.08;
        ctx.strokeStyle = "#ffe9a8";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 22, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    this.drawBuildings(ctx, zoom);
    this.drawCapitals(ctx, zoom);
    this.drawAttacks(ctx, zoom);
    this.drawStrikes(ctx, zoom);
    if (this.brush && this.hoverCell >= 0) this.drawBrush(ctx, zoom);
    if (this.area) this.drawArea(ctx, zoom);
    if (this.labels && zoom > 1.5) {
      // Nation names first, settlements after: a town belongs to its country,
      // so the country's name keeps the position and the town steps aside.
      const taken = this.drawLabels(ctx, zoom);
      this.drawTownLabels(ctx, zoom, taken);
    }
  }

  // The tutorial's own layer. The lesson hands the renderer a small description
  // of what to point at — a pulsing ring around a country, a factory the player
  // just placed, a red wash while the people rise — and this is the only place
  // that knows how to draw it. Without it the exercises were changing state the
  // renderer never read, so a tap looked like it did nothing.
  drawLessonFX(ctx, zoom) {
    const fx = this.lessonFX || {};
    const { world } = this;
    const w = world.w;
    const toScreen = (cell) => ({ x: ((cell % w) - this.cam.x) * zoom, y: (((cell / w) | 0) - this.cam.y) * zoom });
    const inView = (p) => p.x > -80 && p.y > -80 && p.x < this.viewW + 80 && p.y < this.viewH + 80;
    const cellSize = Math.max(2, zoom);

    // A country outlined in a colour that pulses: "this is the one". The wash
    // behind the outline is what makes "the red country" literally red — the
    // lesson's text can point at a colour only if the map shows that colour.
    if (fx.ring != null && fx.wash) {
      const ownerArr = world.owner;
      ctx.save();
      ctx.globalAlpha = 0.26;
      ctx.fillStyle = fx.wash;
      for (let i = 0; i < ownerArr.length; i++) {
        if (ownerArr[i] !== fx.ring) continue;
        const p = toScreen(i);
        if (p.x < -4 || p.y < -4 || p.x > this.viewW + 4 || p.y > this.viewH + 4) continue;
        ctx.fillRect(p.x, p.y, cellSize, cellSize);
      }
      ctx.restore();
    }
    if (fx.ring != null) {
      const id = fx.ring;
      const pulse = 0.7 + Math.sin((this.time || 0) * 3.2) * 0.25;
      ctx.save();
      ctx.strokeStyle = fx.ringColor || "#ffd166";
      ctx.globalAlpha = pulse;
      ctx.lineWidth = Math.max(3, zoom * 0.9);
      ctx.beginPath();
      const owner = world.owner;
      for (let i = 0; i < owner.length; i++) {
        if (owner[i] !== id) continue;
        const p = toScreen(i);
        if (!inView(p)) continue;
        const x = i % w;
        const y = (i / w) | 0;
        if (x === 0 || owner[i - 1] !== id) { ctx.moveTo(p.x, p.y); ctx.lineTo(p.x, p.y + cellSize); }
        if (x === w - 1 || owner[i + 1] !== id) { ctx.moveTo(p.x + cellSize, p.y); ctx.lineTo(p.x + cellSize, p.y + cellSize); }
        if (y === 0 || owner[i - w] !== id) { ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + cellSize, p.y); }
        if (y === world.h - 1 || owner[i + w] !== id) { ctx.moveTo(p.x, p.y + cellSize); ctx.lineTo(p.x + cellSize, p.y + cellSize); }
      }
      ctx.stroke();
      ctx.restore();
    }

    // A placed building, drawn with the real sprite so it is recognisably the
    // thing the build bar sells.
    for (const spot of fx.placed || []) {
      const p = toScreen(spot.cell);
      if (!inView(p)) continue;
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = "#ffe9a8";
      ctx.beginPath();
      ctx.arc(p.x + cellSize / 2, p.y + cellSize / 2, Math.max(10, zoom * 3), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      this.drawIcon(ctx, { key: spot.key || "factory", level: 1 }, p.x - cellSize * 0.5, p.y - cellSize * 0.5, Math.max(zoom, 3.2), true);
    }

    // The country on fire: a red wash over its cells plus a capital ring.
    if (fx.burning != null) {
      const id = fx.burning;
      const owner = world.owner;
      ctx.save();
      ctx.globalAlpha = 0.22 + Math.sin((this.time || 0) * 4) * 0.08;
      ctx.fillStyle = "#ff5a48";
      for (let i = 0; i < owner.length; i++) {
        if (owner[i] !== id) continue;
        const p = toScreen(i);
        if (p.x < -4 || p.y < -4 || p.x > this.viewW + 4 || p.y > this.viewH + 4) continue;
        ctx.fillRect(p.x, p.y, cellSize, cellSize);
      }
      ctx.restore();
    }

    // The country's name in the corner of the map, so the demo always says what
    // it is showing.
    if (fx.tag) {
      ctx.save();
      ctx.font = '700 15px "Cairo", system-ui, sans-serif';
      const tw = ctx.measureText(fx.tag).width;
      const bx = 16;
      const by = 30;
      ctx.fillStyle = "rgba(8,14,24,0.85)";
      ctx.strokeStyle = "rgba(244,210,122,0.4)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(bx - 10, by - 18, tw + 20, 30, 8) : ctx.rect(bx - 10, by - 18, tw + 20, 30);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#ffe9a8";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(fx.tag, bx, by - 3);
      ctx.restore();
    }
  }

  drawBuildings(ctx, zoom) {
    if (zoom < 1.15) return;
    const { game } = this;
    const lod = zoom >= 2.4;
    const w = this.world.w;
    // Collected first, then drawn back to front: a tall temple must not be
    // painted over by a short factory standing in front of it.
    const onScreen = [];
    for (const n of game.nations.values()) {
      if (!n.alive) continue;
      for (const b of n.buildings) {
        const x = ((b.cell % w) - this.cam.x) * zoom;
        const y = (((b.cell / w) | 0) - this.cam.y) * zoom;
        if (x < -40 || y < -60 || x > this.viewW + 40 || y > this.viewH + 40) continue;
        onScreen.push({ b, n, x, y });
      }
    }
    onScreen.sort((p, q) => p.y - q.y);
    for (const { b, x, y } of onScreen) this.drawIcon(ctx, b, x, y, zoom, lod);

  }

  // Settlement labels. Drawn after the nation names so a town is never hidden
  // under its own country's name, and every label reserves the width it really
  // occupies, population part included — measuring is the only way to stop
  // "Abim 30k" from printing through "Karia".
  drawTownLabels(ctx, zoom, reserved = []) {
    if (zoom < 2.8) return;
    const { game } = this;
    const w = this.world.w;
    const onScreen = [];
    // every building on screen, towns or not: a label printed across the
    // factory next door is just as unreadable as one across a temple
    const obstacles = [];
    for (const n of game.nations.values()) {
      if (!n.alive) continue;
      for (const b of n.buildings) {
        const bx = ((b.cell % w) - this.cam.x) * zoom;
        const by = (((b.cell / w) | 0) - this.cam.y) * zoom;
        if (bx < -20 || by < -40 || bx > this.viewW + 20 || by > this.viewH + 20) continue;
        obstacles.push({ x0: bx - zoom * 1.05, y0: by - zoom * 2.05, x1: bx + zoom * 1.05, y1: by + zoom * 0.15 });
        if (b.key !== "city") continue;
        // the capital already carries the nation's name and its number badge
        if (n.capital >= 0) {
          const dx = Math.abs((b.cell % w) - (n.capital % w));
          const dy = Math.abs(((b.cell / w) | 0) - ((n.capital / w) | 0));
          if (dx <= 1 && dy <= 1) continue;
        }
        const x = ((b.cell % w) - this.cam.x) * zoom;
        const y = (((b.cell / w) | 0) - this.cam.y) * zoom;
        if (x < 10 || x > this.viewW - 10 || y < 44 || y > this.viewH - 6) continue;
        onScreen.push({ b, n, x, y });
      }
    }
    if (!onScreen.length) return;
    // Arabic glyphs are wide; at the same nominal size an Arabic name takes
    // roughly a third more room and the cluster stops being readable, so it is
    // set a notch smaller
    const size = Math.round(Math.max(11, Math.min(15, zoom * 1.5)) * (getLang() === "ar" ? 0.88 : 1));
    const popSize = Math.round(size * 0.84);
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const nameFont = `700 ${size}px "Cairo", "Tajawal", system-ui, sans-serif`;
    const popFont = `600 ${popSize}px "Cairo", "Tajawal", system-ui, sans-serif`;
    // Biggest settlements first: when two labels fight for a slot the larger
    // town keeps it, which is what the reference map looks like.
    onScreen.sort((a, b) => (b.b.level || 1) - (a.b.level || 1) || b.n.cells - a.n.cells);
    // Buildings are obstacles too: a name printed across the temple next door
    // is unreadable, so each icon's body is reserved before any label. Only the
    // body, not the whole cell: a dense cluster otherwise has no free pixel and
    // every town goes unnamed.
    const boxes = reserved.slice();
    // a label may ignore the one building it belongs to, no other
    onScreen.forEach((o) => {
      o.own = { x0: o.x - zoom * 1.05, y0: o.y - zoom * 2.05, x1: o.x + zoom * 1.05, y1: o.y + zoom * 0.15 };
    });
    const iconBoxes = obstacles;
    // A town is about two cells tall on screen; offsets are in screen pixels
    // derived from the zoom so the same layout holds at every scale.
    const iconTop = zoom * 1.9;
    const slots = [
      (y) => [y + Math.max(5, zoom * 0.55), 0],                 // under the temple
      (y) => [y - iconTop - size * 0.1, 0],                      // above it
      (y) => [y + Math.max(5, zoom * 0.55), zoom * 1.5],         // nudged right
      (y) => [y + Math.max(5, zoom * 0.55), -zoom * 1.5],        // nudged left
      (y) => [y + Math.max(5, zoom * 0.55) + size * 1.15, 0],    // one row lower
      (y) => [y - iconTop - size * 1.2, 0],                      // one row higher
    ];
    let drawn = 0;
    for (const { b, n, x, y, own } of onScreen) {
      if (drawn >= 26) break;
      const name = this.placeName(b, n);
      if (!name) continue;
      const pop = this.townPop(b, n);
      ctx.font = nameFont;
      const nw = ctx.measureText(name).width;
      ctx.font = popFont;
      const pw = ctx.measureText(pop).width;
      // the outline eats into a tight gap, so the two parts of the label are
      // kept clearly apart
      const gap = size * 0.46;
      const total = nw + gap + pw;
      // In Arabic the name comes first and the number trails to its left, the
      // way it reads in a right-to-left line; in English the number sits right.
      const rtl = getLang() === "ar";
      let at = null;
      for (const slot of slots) {
        const [ly, dx] = slot(y);
        const box = { x0: x + dx - total / 2 - 3, y0: ly - 1, x1: x + dx + total / 2 + 3, y1: ly + size + 1 };
        if (box.x0 < 2 || box.x1 > this.viewW - 2 || box.y0 < 2 || box.y1 > this.viewH - 2) continue;
        const hit = (o) => box.x0 < o.x1 && box.x1 > o.x0 && box.y0 < o.y1 && box.y1 > o.y0;
        // a label never covers another label; a nation name is a hard no too
        if (boxes.some(hit)) continue;
        // its own temple is not an obstacle: the name belongs to that building.
        // Other buildings are soft: in a dense town cluster no slot is ever
        // perfectly free, so the least-covered slot wins and the name is kept.
        const cover = iconBoxes.filter((o) => o !== own && hit(o)).length;
        if (!at || cover < at.cover) at = { box, ly, dx, cover };
        if (cover === 0) break;
      }
      // every slot is taken: a missing name beats two names printed through
      // each other, so the label is simply skipped
      if (!at) continue;
      boxes.push(at.box);
      const { ly, dx } = at;
      const left = x + dx - total / 2;
      const nameX = rtl ? left + pw + gap + nw / 2 : left + nw / 2;
      const popX = rtl ? left + pw / 2 : left + nw + gap + pw / 2;
      const ink = n.isPlayer ? "#ffe9a8" : "#fdf6e3";
      ctx.font = nameFont;
      ctx.lineWidth = Math.max(2.5, size * 0.34);
      ctx.strokeStyle = "rgba(8,10,16,0.9)";
      ctx.strokeText(name, nameX, ly);
      ctx.fillStyle = ink;
      ctx.fillText(name, nameX, ly);
      // population: same silhouette, one notch smaller and lighter, tucked
      // beside the name so it never competes with it
      ctx.font = popFont;
      ctx.lineWidth = Math.max(2, size * 0.28);
      ctx.strokeText(pop, popX, ly + size * 0.1);
      ctx.fillStyle = n.isPlayer ? "rgba(255,233,168,0.85)" : "rgba(253,246,227,0.8)";
      ctx.fillText(pop, popX, ly + size * 0.1);
      drawn++;
    }
    ctx.restore();
    // the boxes this pass occupied, kept for tests and for a future minimap
    // that wants to know where names are
    this.townLabelBoxes = boxes;
    return boxes;
  }

  // A capital's rank among the living nations, by land. Cached per draw pass
  // because every capital asks for it and sorting 200 nations per star would
  // be work for nothing.
  capitalRank(n) {
    const { game } = this;
    if (!this._rankCache || this._rankCache.version !== game.ownerVersion) {
      const alive = [...game.nations.values()].filter((p) => p.alive).sort((a, b) => b.cells - a.cells);
      const map = new Map();
      alive.forEach((p, i) => map.set(p.id, i + 1));
      this._rankCache = { version: game.ownerVersion, map };
    }
    return this._rankCache.map.get(n.id) || 0;
  }

  // A town's population, in thousands or millions. Derived, never stored: the
  // same town always reads the same number, and it grows with the town's level
  // the way a city does.
  townPop(b, n) {
    const lvl = Math.max(1, Math.min(5, b.level || 1));
    // the host nation's size sets the scale, the building level the rank
    const nation = this.world.countries[n.id] || {};
    const base = 22 + Math.round(Math.sqrt(Math.max(1, nation.area || 100000)) / 26);
    // Two towns in one empire are never the same size, so a stable hash of the
    // town's own cell spreads them over a realistic range.
    let h = (b.cell * 2654435761) >>> 0;
    h = (h ^ (h >>> 15)) >>> 0;
    const vary = 0.55 + ((h % 1000) / 1000) * 0.8;
    const k = Math.round(base * vary * (1 + (lvl - 1) * 0.62));
    // the map is bilingual: digits and the unit both follow the UI language,
    // so an Arabic map reads "٨٦ ألف" and an English one "86k"
    if (getLang() === "ar") {
      return k >= 1000 ? `${arabicDigits((k / 1000).toFixed(1))} مليون` : `${arabicDigits(String(k))} ألف`;
    }
    return k >= 1000 ? (k / 1000).toFixed(1) + "M" : k + "k";
  }

  // A town's name. The world data has no per-settlement table, so the name is
  // derived from the town's own cell: stable across clients and reloads, the
  // same town is called the same thing every time, and nothing extra is sent
  // over the wire. Each language gets its own syllable stock, so an English
  // map never shows an Arabic place name and vice versa.
  placeName(b, n) {
    if (b.name) return b.name;
    const en = {
      stem: ["Kar", "Mar", "Sar", "Tam", "Qas", "Sur", "Zaf", "Ab", "Nab", "Rub", "Ad", "Mel",
        "Gan", "Dar", "Ish", "Tir", "Hal", "Mal", "Bar", "Sam", "Waz", "Yan", "Kad", "Ruh"],
      tail: ["", "a", "an", "im", "ar", "is", "eth", "u", "at", "un", "ia", "or", "el"],
    };
    const ar = {
      stem: ["قر", "مأر", "صرو", "تم", "حض", "ظف", "شب", "أب", "نبط", "رد", "عد", "مل",
        "جن", "در", "إش", "تير", "حل", "بر", "سم", "وز", "ين", "كد", "روح"],
      tail: ["ة", "ان", "يم", "ار", "يس", "ات", "ون", "ا", "يا", "ور"],
    };
    const { stem, tail } = getLang() === "en" ? en : ar;
    let h = (b.cell ^ ((n.id + 1) * 2654435761)) >>> 0;
    const next = () => {
      h = (h * 1664525 + 1013904223) >>> 0;
      return h >>> 8;
    };
    return stem[next() % stem.length] + tail[next() % tail.length];
  }

  // Every building is a little pixel-art silhouette, not a coloured square:
  // on this map a temple has to read as a temple from a glance and a full
  // cell away, which is what the reference map does. Sprites are drawn in a
  // 16-unit grid with the origin at the bottom centre of the footprint, so the
  // same art scales cleanly from zoom 2 to zoom 16.
  drawIcon(ctx, b, x, y, size, lod) {
    const def = BUILDING_BY_KEY[b.key];
    if (!def) return;
    // About two cells tall at high zoom — the size the reference map gives a
    // town — and never taller than that, so a big city does not swallow the
    // border next to it.
    // A higher-level town is visibly grander, not just the same sprite with
    // more pips under it.
    const grow = 1 + Math.min(3, Math.max(0, (b.level || 1) - 1)) * 0.09;
    const s = Math.max(8, Math.min(48, size * 2.5)) * grow;
    const u = s / 16;
    // grid → screen: (gx, gy) is the bottom-left of a block, y measured upward
    const px = (gx, gy, gw, gh, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(gx * u, -(gy + gh) * u, gw * u, gh * u);
    };
    const INK = "#241a12";
    const MARBLE = "#f6efdd";
    const MARBLE2 = "#ddd3b8";
    const MARBLE3 = "#b3a78a";
    const GOLD = "#eab73f";
    const GOLD2 = "#a97d18";
    const STONE = "#9aa1ab";
    const STONE2 = "#6b727c";
    const WOOD = "#8b5a33";
    const WOOD2 = "#5f3c22";
    const KHAKI = "#c9b183";
    const RED = "#c95a3c";

    ctx.save();
    ctx.translate(x, y);
    // soft ground shadow, so the building stands on the cell
    ctx.fillStyle = "rgba(10,8,6,0.22)";
    ctx.beginPath();
    ctx.ellipse(0, u * 0.35, s * 0.46, s * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();

    if (!lod) {
      // Far out: one recognisable block in the building's own colour, still
      // outlined so it does not melt into the terrain.
      ctx.fillStyle = INK;
      ctx.fillRect(-s * 0.3, -s * 0.62, s * 0.6, s * 0.62);
      ctx.fillStyle = def.color;
      ctx.fillRect(-s * 0.24, -s * 0.55, s * 0.48, s * 0.48);
      ctx.restore();
      return;
    }

    switch (b.key) {
      case "city": {
        // marble temple: stepped stylobate, five columns, gold-trimmed
        // entablature and a pediment with a rosette
        px(-8, 0, 16, 1.3, MARBLE3);
        px(-7.2, 1.2, 14.4, 1.2, MARBLE2);
        px(-6.6, 2.3, 13.2, 0.8, INK);
        for (let i = 0; i < 5; i++) {
          const cx = -6 + i * 3;
          px(cx - 0.55, 3, 1.1, 5, MARBLE);
          px(cx - 0.55, 3, 0.35, 5, MARBLE2);
        }
        px(-7, 8, 14, 1.5, MARBLE);
        px(-7, 8, 14, 0.45, INK);
        px(-7, 8.9, 14, 0.4, GOLD);
        // pediment
        ctx.fillStyle = INK;
        ctx.beginPath();
        ctx.moveTo(-7.8 * u, -9.5 * u);
        ctx.lineTo(0, -13.6 * u);
        ctx.lineTo(7.8 * u, -9.5 * u);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = MARBLE;
        ctx.beginPath();
        ctx.moveTo(-6.9 * u, -9.9 * u);
        ctx.lineTo(0, -13 * u);
        ctx.lineTo(6.9 * u, -9.9 * u);
        ctx.closePath();
        ctx.fill();
        px(-1.1, 10.4, 2.2, 1.4, GOLD);
        px(-0.5, 10.3, 1, 0.5, GOLD2);
        break;
      }
      case "factory": {
        px(-7.5, 0, 15, 1.2, WOOD2);
        px(-7, 1, 14, 5.5, WOOD);
        px(-7, 4.2, 14, 2.3, "#a4703f");
        // sawtooth roof
        for (let i = 0; i < 3; i++) {
          const bx = -7 + i * 4.6;
          ctx.fillStyle = INK;
          ctx.beginPath();
          ctx.moveTo(bx * u, -6.5 * u);
          ctx.lineTo((bx + 2.3) * u, -8.4 * u);
          ctx.lineTo((bx + 4.6) * u, -6.5 * u);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = STONE;
          ctx.beginPath();
          ctx.moveTo((bx + 0.4) * u, -6.6 * u);
          ctx.lineTo((bx + 2.3) * u, -8.1 * u);
          ctx.lineTo((bx + 4.2) * u, -6.6 * u);
          ctx.closePath();
          ctx.fill();
        }
        // chimneys
        px(3.4, 8, 1.8, 5.5, STONE2);
        px(3.4, 12.6, 1.8, 0.8, INK);
        px(-6.2, 8, 1.6, 4.6, STONE2);
        // gold windows
        px(-5, 2.2, 2, 1.5, GOLD);
        px(-1.5, 2.2, 2, 1.5, GOLD);
        px(2, 2.2, 2, 1.5, GOLD);
        break;
      }
      case "lab": {
        px(-7, 0, 14, 1.3, STONE2);
        px(-6.2, 1.2, 12.4, 3.4, MARBLE2);
        px(-6.2, 1.2, 12.4, 0.5, MARBLE3);
        // dome
        ctx.fillStyle = INK;
        ctx.beginPath();
        ctx.arc(0, -4.6 * u, 5.4 * u, Math.PI, 0);
        ctx.fill();
        ctx.fillStyle = MARBLE;
        ctx.beginPath();
        ctx.arc(0, -4.7 * u, 4.6 * u, Math.PI, 0);
        ctx.fill();
        px(-0.8, 9.4, 1.6, 2.4, STONE);
        px(-1.6, 11.2, 3.2, 0.9, GOLD);
        // telescope barrel on the roof
        ctx.save();
        ctx.translate(3.4 * u, -7.4 * u);
        ctx.rotate(-0.5);
        ctx.fillStyle = INK;
        ctx.fillRect(-1.6 * u, -0.9 * u, 4.4 * u, 1.8 * u);
        ctx.fillStyle = STONE;
        ctx.fillRect(-1.2 * u, -0.5 * u, 3.6 * u, 1 * u);
        ctx.restore();
        px(-5, 2, 1.8, 1.6, GOLD);
        px(0, 2, 1.8, 1.6, GOLD);
        break;
      }
      case "port": {
        // dock on the water, a moored ship with a sail, crates
        px(-8, 0, 16, 1.1, WOOD2);
        for (let i = 0; i < 6; i++) px(-7.4 + i * 2.6, 0, 0.7, 2.6, WOOD);
        px(-3.5, 2.2, 7, 1.6, WOOD2);
        px(-1, 3.6, 1.2, 6.4, WOOD2);
        ctx.fillStyle = INK;
        ctx.beginPath();
        ctx.moveTo(0.4 * u, -4 * u);
        ctx.lineTo(5.4 * u, -4 * u);
        ctx.lineTo(0.4 * u, -9.2 * u);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = MARBLE;
        ctx.beginPath();
        ctx.moveTo(1 * u, -4.3 * u);
        ctx.lineTo(4.7 * u, -4.3 * u);
        ctx.lineTo(1 * u, -8.5 * u);
        ctx.closePath();
        ctx.fill();
        px(5.4, 2.2, 2.4, 2.4, WOOD);
        px(5.4, 2.2, 2.4, 0.6, WOOD2);
        px(-6.4, 2.2, 2, 2, WOOD);
        break;
      }
      case "base": {
        // army camp: palisade, two tents, a flag
        px(-8, 0, 16, 1.1, WOOD2);
        for (let i = 0; i < 9; i++) px(-7.6 + i * 1.9, 0.6, 0.8, 2.6, WOOD);
        const tent = (cx, w, hgt, fill) => {
          ctx.fillStyle = INK;
          ctx.beginPath();
          ctx.moveTo(cx * u, -(2.6 + hgt) * u);
          ctx.lineTo((cx + w) * u, -2.6 * u);
          ctx.lineTo((cx - w) * u, -2.6 * u);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = fill;
          ctx.beginPath();
          ctx.moveTo(cx * u, -(2.9 + hgt * 0.86) * u);
          ctx.lineTo((cx + w * 0.82) * u, -2.9 * u);
          ctx.lineTo((cx - w * 0.82) * u, -2.9 * u);
          ctx.closePath();
          ctx.fill();
        };
        tent(-3.4, 4.2, 5.4, KHAKI);
        tent(3.2, 3.4, 4.2, "#b9a273");
        px(-0.3, 9.6, 0.7, 5.4, WOOD2);
        px(0.4, 12.4, 3.4, 2.2, RED);
        break;
      }
      case "bunker": {
        ctx.fillStyle = INK;
        ctx.beginPath();
        ctx.arc(0, -1.6 * u, 6.6 * u, Math.PI, 0);
        ctx.fill();
        ctx.fillStyle = STONE;
        ctx.beginPath();
        ctx.arc(0, -1.9 * u, 5.8 * u, Math.PI, 0);
        ctx.fill();
        px(-6.4, 0, 12.8, 2.2, INK);
        px(-5.8, 0.4, 11.6, 1.6, STONE2);
        px(-3.4, 3.4, 6.8, 1, INK);
        px(-2.6, 3.4, 5.2, 0.5, "#1a1a1a");
        break;
      }
      case "silo": {
        px(-7, 0, 14, 1.4, STONE2);
        px(-6, 1.2, 1.6, 6, STONE);
        px(4.4, 1.2, 1.6, 6, STONE);
        px(-4.6, 6.4, 9.2, 1.2, STONE);
        // missile
        px(-1, 2.6, 2, 8.6, MARBLE);
        ctx.fillStyle = RED;
        ctx.beginPath();
        ctx.moveTo(0, -14.4 * u);
        ctx.lineTo(1.2 * u, -11.2 * u);
        ctx.lineTo(-1.2 * u, -11.2 * u);
        ctx.closePath();
        ctx.fill();
        px(-0.9, 3.2, 1.8, 1, INK);
        px(-2, 1.4, 4, 1.2, "#4a4f57");
        break;
      }
      default: {
        // air defence and anything else: a turret with twin barrels
        px(-7, 0, 14, 1.2, STONE2);
        px(-5, 1.1, 10, 1.6, INK);
        px(-4.4, 1.4, 8.8, 1, STONE2);
        ctx.save();
        ctx.translate(0, -3.6 * u);
        ctx.rotate(-0.62);
        ctx.fillStyle = INK;
        ctx.fillRect(-0.6 * u, -1.9 * u, 8.4 * u, 3.8 * u);
        ctx.fillStyle = STONE;
        ctx.fillRect(-0.3 * u, -1.4 * u, 7.4 * u, 1.1 * u);
        ctx.fillRect(-0.3 * u, 0.3 * u, 7.4 * u, 1.1 * u);
        ctx.restore();
        px(-2.6, 1.8, 5.2, 2.6, STONE);
        px(-2, 2.4, 4, 1.4, GOLD);
        break;
      }
    }

    if (b.cd > 0) {
      px(-8, 13.8, 16, 1.1, "rgba(255,255,255,0.8)");
      px(-8, 13.8, 16 * (1 - Math.min(1, b.cd / 26)), 1.1, "#ffb85c");
    } else if (b.level > 1) {
      for (let i = 0; i < Math.min(b.level, 5); i++) px(-8 + i * 1.6, 13.9, 1.2, 1.2, GOLD);
    }
    ctx.restore();
  }

  drawCapitals(ctx, zoom) {
    if (zoom < 0.9) return;
    const { game } = this;
    const w = this.world.w;
    this._badges = [];
    this._capPts = [];
    for (const n of game.nations.values()) {
      if (!n.alive || n.capital < 0) continue;
      const x = ((n.capital % w) - this.cam.x) * zoom;
      const y = (((n.capital / w) | 0) - this.cam.y) * zoom;
      if (x < -40 || y < -40 || x > this.viewW + 40 || y > this.viewH + 40) continue;
      const size = Math.max(3.5, Math.min(9, zoom * 1.9));
      // In a crowded neighbourhood (the Levant, the Balkans, Central America)
      // neighbouring capitals land within a few pixels of each other and the
      // markers drew through one another. One marker per patch of screen is
      // enough to say "this is settled"; the player's own capital always keeps
      // its marker and its flag.
      if (!n.isPlayer) {
        const near = this._capPts || (this._capPts = []);
        const minD = zoom >= 3 ? 34 : 16;
        let clash = false;
        for (const p of near) {
          if (Math.abs(p.x - x) < minD && Math.abs(p.y - y) < minD) { clash = true; break; }
        }
        if (clash) continue;
        near.push({ x, y });
      }
      ctx.save();
      ctx.translate(x, y - size * 0.7);
      // A player-made nation flies its flag over its capital, in the match and
      // not just in the editor: the whole point of designing one is seeing it
      // on the map. The territory already carries the flag's bands; this is the
      // banner on the pole.
      if (n.def && n.def.custom && n.isPlayer) {
        const fw = Math.max(26, Math.min(64, zoom * 7));
        const fh = fw * 0.66;
        drawFlag(ctx, -fw / 2, -size * 0.7 - fh * 1.05, fw, fh, n.def, {});
        // The name is drawn later, centred on the capital: this reserves the
        // banner's box so the label sits *above* it instead of through it.
        (this._badges || (this._badges = [])).push({
          x, y: y - size * 0.7 - fh * 1.05, half: fw / 2, h: fh, above: true,
        });
        ctx.restore();
        continue;
      }
      // Zoomed in, a capital shows its rank in a small gold badge instead of a
      // star — the reference map numbers its capitals — so the biggest empires
      // read as numbered powers. Far out the badge would be a smudge, and the
      // star carries the same "this is a capital" meaning at a glance.
      // Only a nation with enough land behind it earns a number. Running the
      // rank on every capital painted 200 numbered badges on top of each other
      // in Europe and the Middle East (a "1.67" landing on a "191"), which made
      // whole neighbourhoods unreadable.
      const rank = zoom >= 2.4 && n.cells >= 260 ? this.capitalRank(n) : 0;
      // Zoomed in, a real country's capital also flies its flag on a short pole,
      // under the rank badge: the map itself carries the flags, not just the
      // HUD and the lists. Small, because 236 flags at full size would bury the
      // borders the player is fighting over.
      const fiso = n.def ? (n.def.custom ? n.def.flagIso : n.def.iso) : null;
      // A capital flag is a landmark, not a texture: on a two-cell island state
      // it covered its neighbours' borders. Small nations keep the marker only.
      if (zoom >= 3.2 && n.cells >= 220 && fiso && flagSheet && FLAG_INDEX[String(fiso).toUpperCase()]) {
        const fw = Math.max(16, Math.min(34, zoom * 3.4));
        const fh = fw * 0.65;
        const fy = -size * 0.7 - fh - (rank ? Math.max(12, Math.min(19, zoom * 2.5)) * 0.62 : 0);
        ctx.strokeStyle = "rgba(12,14,20,0.85)";
        ctx.lineWidth = Math.max(1, fw * 0.045);
        ctx.beginPath();
        ctx.moveTo(-fw / 2, fy);
        ctx.lineTo(-fw / 2, fy + fh + 2);
        ctx.stroke();
        drawCountryFlag(ctx, fiso, -fw / 2, fy, fw, fh, { smooth: fh >= 18 });
        ctx.strokeStyle = "rgba(10,12,18,0.75)";
        ctx.lineWidth = Math.max(1, fw * 0.04);
        ctx.strokeRect(-fw / 2, fy, fw, fh);
        (this._badges || (this._badges = [])).push({ x, y: y + fy, half: fw / 2, h: fh, above: true });
      }
      if (rank) {
        const num = getLang() === "ar" ? arabicDigits(String(rank)) : String(rank);
        const bs = Math.max(11, Math.min(19, zoom * 2.5));
        ctx.font = `800 ${Math.round(bs * 0.78)}px "Cairo", "Tajawal", system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const bw = Math.max(bs, ctx.measureText(num).width + bs * 0.34);
        ctx.fillStyle = n.isPlayer ? "#ffe9a8" : "rgba(12,14,20,0.9)";
        ctx.strokeStyle = n.isPlayer ? "#7a5410" : "#e6c268";
        ctx.lineWidth = Math.max(1, bs * 0.09);
        const r = Math.min(bs * 0.24, bw / 2);
        // plain rect with cut corners: a badge has to survive every canvas
        // implementation, and arcTo fallbacks are where this kind of shape
        // quietly breaks
        ctx.beginPath();
        ctx.moveTo(-bw / 2 + r, -bs / 2);
        ctx.lineTo(bw / 2 - r, -bs / 2);
        ctx.lineTo(bw / 2, -bs / 2 + r);
        ctx.lineTo(bw / 2, bs / 2 - r);
        ctx.lineTo(bw / 2 - r, bs / 2);
        ctx.lineTo(-bw / 2 + r, bs / 2);
        ctx.lineTo(-bw / 2, bs / 2 - r);
        ctx.lineTo(-bw / 2, -bs / 2 + r);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = n.isPlayer ? "#3b2a08" : "#f6e3ab";
        ctx.fillText(num, 0, 0.5);
        // the nation name is drawn later and sits to the right of this number,
        // the way the reference map writes "2  Hadramawt  59k"
        (this._badges || (this._badges = [])).push({ x, y: y - size * 0.7, half: bw / 2 + bs * 0.3, h: bs });
        ctx.restore();
        continue;
      }
      ctx.fillStyle = n.isPlayer ? "#ffe9a8" : "rgba(14,16,22,0.85)";
      ctx.strokeStyle = n.isPlayer ? "#7a5410" : "#f2e6c4";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let k = 0; k < 5; k++) {
        const a = -Math.PI / 2 + (k * 4 * Math.PI) / 5;
        const xx = Math.cos(a) * size;
        const yy = Math.sin(a) * size;
        if (k === 0) ctx.moveTo(xx, yy);
        else ctx.lineTo(xx, yy);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  drawAttacks(ctx, zoom) {
    const { game } = this;
    const w = this.world.w;
    // Any AI-vs-AI offensive near the camera is drawn, not just the ones that
    // touch the player. The whole point of a world war is that you can see it:
    // the old rule hid every other nation's fighting unless you happened to
    // zoom past 1.6×, so a map with 160 AI wars in it looked completely dead.
    // Near = inside the visible frame plus a margin, measured in world cells for
    // the current zoom. The margin is generous (a full screen in each direction)
    // so a war one pan away is already drawn instead of popping in.
    const viewCellsX = (this.canvas.width || 1200) / zoom;
    const viewCellsY = (this.canvas.height || 700) / zoom;
    const near = (cell) => {
      const x = cell % w;
      const y = (cell / w) | 0;
      return Math.abs(x - this.cam.x) < viewCellsX * 1.5 && Math.abs(y - this.cam.y) < viewCellsY * 1.5;
    };
    // A marching column is far more visible than the old dots were, so only a
    // handful of wars that are not the player's are drawn at once. Without a
    // budget, a world war painted six columns on every border on screen.
    let distant = 0;
    for (const a of game.attacks) {
      if (!a.active) continue;
      const involved = a.attacker.isPlayer || a.defender.isPlayer;
      if (!involved) {
        if (zoom < 0.85) continue;
        // A column is a metre of ink compared with the old dots, so foreign wars
        // are rationed: a handful on screen, and only while zoomed in enough for
        // a banner to be more than a smudge.
        if (distant >= (zoom > 4 ? 4 : 2)) continue;
        const shown = (a.fronts.length ? a.fronts : [a.landingAt || -1]).some((c) => c >= 0 && near(c));
        const home = a.attacker.capital != null && a.attacker.capital >= 0 ? near(a.attacker.capital) : false;
        if (!shown && !home) continue;
        distant++;
      }
      const targets = a.fronts;
      if (a.naval) {
        // The fleet follows the water route the simulation computed, so the
        // ships visibly go around continents instead of flying over them.
        const route = a.route;
        if (!route || route.length < 2) continue;
        const mine = a.attacker.isPlayer;
        const atSea = !a.landed;
        const sx = (c) => (c % w) - this.cam.x;
        const sy = (c) => ((c / w) | 0) - this.cam.y;
        ctx.save();
        // the sailed path, faint: it shows the route without shouting
        ctx.globalAlpha = atSea ? 0.42 : 0.16;
        ctx.strokeStyle = mine ? "#8fe3ff" : "#ff9d8f";
        ctx.lineWidth = Math.max(1, zoom * 0.22);
        ctx.setLineDash([5, 6]);
        ctx.beginPath();
        for (let i = 0; i < route.length; i += 2) {
          const px = sx(route[i]) * zoom;
          const py = sy(route[i]) * zoom;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
        ctx.setLineDash([]);

        if (atSea && a.crossing > 0) {
          // position along the polyline, 0 at the port and 1 at the beach
          const t = Math.min(1, Math.max(0, 1 - a.landingTimer / a.crossing));
          const at = (k) => {
            const idx = Math.min(route.length - 1, Math.max(0, k * (route.length - 1)));
            const i0 = Math.floor(idx);
            const i1 = Math.min(route.length - 1, i0 + 1);
            const f = idx - i0;
            const c0 = route[i0];
            const c1 = route[i1];
            return {
              x: (sx(c0) + (sx(c1) - sx(c0)) * f) * zoom,
              y: (sy(c0) + (sy(c1) - sy(c0)) * f) * zoom,
            };
          };
          // a small convoy, spaced back along the route
          for (let i = 0; i < 3; i++) {
            const k = Math.max(0, t - i * 0.035);
            const p0 = at(k);
            const p1 = at(Math.min(1, k + 0.01));
            const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
            const s2 = Math.max(3, Math.min(9, zoom * 0.7));
            ctx.save();
            ctx.translate(p0.x, p0.y);
            ctx.rotate(ang);
            // hull
            ctx.fillStyle = i === 0 ? "#ffffff" : "rgba(220,240,255,0.85)";
            ctx.beginPath();
            ctx.moveTo(s2 * 0.6, 0);
            ctx.lineTo(-s2 * 0.5, s2 * 0.34);
            ctx.lineTo(-s2 * 0.3, 0);
            ctx.lineTo(-s2 * 0.5, -s2 * 0.34);
            ctx.closePath();
            ctx.fill();
            // wake
            ctx.strokeStyle = "rgba(160,220,255,0.55)";
            ctx.lineWidth = Math.max(1, s2 * 0.12);
            ctx.beginPath();
            ctx.moveTo(-s2 * 0.55, 0);
            ctx.lineTo(-s2 * 1.4, 0);
            ctx.stroke();
            ctx.restore();
          }
          // the destination pulses while the fleet is still at sea
          const endP = at(1);
          ctx.globalAlpha = 0.4 + 0.4 * Math.sin(game.time * 5);
          ctx.strokeStyle = mine ? "#8fe3ff" : "#ff9d8f";
          ctx.lineWidth = Math.max(1, zoom * 0.18);
          ctx.beginPath();
          ctx.arc(endP.x, endP.y, Math.max(4, zoom * 0.8), 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
        continue;
      }
      if (!targets.length) continue;
      // Land war: a marching column per offensive, coloured by the attacker.
      const rgb = this.nationRgb(a.attacker);
      this.drawColumns(ctx, zoom, a, involved ? targets : targets.slice(0, 18), rgb, involved);
      // The other half of the picture: the defender's own troops standing on
      // their ground facing the attack, so a contested border shows two armies
      // and not one. Only for the player's wars — foreign ones stay rationed.
      if (involved && a.defender && a.defender.alive && targets.length) {
        const backs = targets.map((pair) => [pair[1] ?? pair[0], pair[0] ?? pair[1]]);
        this.drawColumns(ctx, zoom, { seed: (a.seed || 0) + 2.1 }, backs, this.nationRgb(a.defender), true, 0.5);
      }
    }
  }

  // --------------------------------------------------------------- armies ---
  //
  // Reference look: no scatter of dots. Every offensive is a column of little
  // armies marching out of the attacker's land towards the contested border,
  // each column ending in a banner on a pole — so whose army it is comes from
  // the colour of the cloth. The columns step rather than glide, which is what
  // makes them read as marching instead of drifting.

  // The nation's own map colour, so two armies meeting at a border are told
  // apart at a glance. Player armies get a warm tint so the player can always
  // find their own columns in a busy war.
  nationRgb(n) {
    const c = (n?.def || this.world.countries?.[n?.id])?.color;
    let r = 220, g = 200, b = 150;
    if (c) {
      if (typeof c === "string") {
        const m = c.match(/rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/);
        if (m) [r, g, b] = [+m[1], +m[2], +m[3]];
      } else if (Array.isArray(c)) {
        [r, g, b] = c;
      } else if (typeof c === "object") {
        r = c.r ?? r;
        g = c.g ?? g;
        b = c.b ?? b;
      }
    }
    if (n?.isPlayer) {
      r = Math.min(255, r + 45);
      g = Math.min(255, g + 25);
      b = Math.max(0, b - 30);
    }
    return `${r},${g},${b}`;
  }

  // hsl round-trip used to push a muted map colour towards banner ink.
  static saturate([r, g, b], sat = 1.5, light = 1) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const l = Math.min(0.82, ((mx + mn) / 2) * light);
    let h = 0;
    let s0 = 0;
    const d = mx - mn;
    if (d > 1e-4) {
      s0 = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
      if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    const s1 = Math.min(1, s0 * sat);
    const q = l < 0.5 ? l * (1 + s1) : l + s1 - l * s1;
    const p0 = 2 * l - q;
    const hue = (t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p0 + (q - p0) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p0 + (q - p0) * (2 / 3 - t) * 6;
      return p0;
    };
    return [hue(h + 1 / 3), hue(h), hue(h - 1 / 3)].map((v) => Math.round(v * 255));
  }

  // One army, drawn the way the reference art draws them: a heraldic stack
  // standing on the ground — a soft shadow, a pole, a pale cloth carrying the
  // nation's colour in a band and an emblem, and a shield below in the same
  // colour. The cloth hangs to one side of the pole on purpose: a flag centred
  // on a pole above a shield reads as a television. Silhouette first, colour
  // inset, is what keeps a ten-pixel army legible instead of a smudge.
  // (x, y) is the point it stands on; the stack is about one map cell tall.
  drawBanner(ctx, x, y, size, color, alpha = 1) {
    const s = Math.max(5, size);
    // Reference order, which is what makes a ten-pixel figure legible: a dark
    // banner with a pale band across the top, the nation's colour in small
    // marks on it, and a shield below in the same colour, all inside one dark
    // outline. The cloth is a dark tint of the colour, never a pale wash, so
    // it stands out against terrain of the same family.
    const base = (color.match(/\d+/g) || [200, 150, 90]).map(Number);
    const mix = (v, k) => Math.round(v + (255 - v) * k);
    const cloth = `rgb(${Math.round(base[0] * 0.26 + 52)},${Math.round(base[1] * 0.26 + 46)},${Math.round(
      base[2] * 0.26 + 38
    )})`;
    const band = Renderer.saturate(base, 1.35, 0.86);
    const body = `rgb(${band[0]},${band[1]},${band[2]})`;
    const pale = `rgb(${mix(base[0], 0.9)},${mix(base[1], 0.88)},${mix(base[2], 0.82)})`;
    const ink = "rgba(32,24,18,0.95)";

    const inset = Math.max(1, Math.round(s * 0.1));
    // shield: shoulders square, tapering to a point on the ground
    const shieldW = Math.max(5, s * 0.64);
    const shieldH = Math.max(4, s * 0.62);
    const shieldTop = y - shieldH;
    // flag hangs above the shield, its pole at the fly-side edge
    const clothH = Math.max(4, s * 0.62);
    const clothW = Math.max(6, s * 1.0);
    const clothY = shieldTop - clothH - Math.max(1, s * 0.16);
    const poleX = x + s * 0.14;
    const poleW = Math.max(1, Math.round(s * 0.12));
    const clothX = poleX - clothW;
    const cx = clothX + clothW * 0.55; // the soldier stands under the cloth

    ctx.save();
    ctx.globalAlpha = alpha;
    // ground shadow, so the army stands on the cell instead of floating
    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.beginPath();
    ctx.ellipse(cx, y + s * 0.05, s * 0.52, s * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();
    // pole, from the top of the cloth down behind the shield
    ctx.fillStyle = ink;
    ctx.fillRect(poleX - poleW * 0.5, clothY - s * 0.04, poleW, shieldTop + s * 0.05 - clothY);
    // shield: dark silhouette, colour inset
    ctx.beginPath();
    ctx.moveTo(cx - shieldW * 0.5, shieldTop);
    ctx.lineTo(cx + shieldW * 0.5, shieldTop);
    ctx.lineTo(cx + shieldW * 0.5, y - shieldH * 0.38);
    ctx.lineTo(cx, y);
    ctx.lineTo(cx - shieldW * 0.5, y - shieldH * 0.38);
    ctx.closePath();
    ctx.fillStyle = ink;
    ctx.fill();
    if (shieldW - inset * 2 >= 2 && shieldH - inset * 2 >= 2) {
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.moveTo(cx - shieldW * 0.5 + inset, shieldTop + inset);
      ctx.lineTo(cx + shieldW * 0.5 - inset, shieldTop + inset);
      ctx.lineTo(cx + shieldW * 0.5 - inset, y - shieldH * 0.4);
      ctx.lineTo(cx, y - inset);
      ctx.lineTo(cx - shieldW * 0.5 + inset, y - shieldH * 0.4);
      ctx.closePath();
      ctx.fill();
    }
    // flag: dark outline, cloth, pale band across the top, colour marks below
    ctx.fillStyle = ink;
    ctx.fillRect(clothX - inset * 0.6, clothY - inset * 0.6, clothW + inset * 1.2, clothH + inset * 1.2);
    if (clothW - inset * 2 >= 2 && clothH - inset * 2 >= 2) {
      const fx = clothX + inset * 0.4;
      const fy = clothY + inset * 0.4;
      const fw = clothW - inset * 0.8;
      const fh = clothH - inset * 0.8;
      ctx.fillStyle = cloth;
      ctx.fillRect(fx, fy, fw, fh);
      const bandH = Math.max(1, Math.round(fh * 0.34));
      ctx.fillStyle = pale;
      ctx.fillRect(fx, fy, fw, bandH);
      const chipH = Math.max(1, Math.round(fh * 0.28));
      const chips = fw >= 12 ? 3 : 2;
      const gap = Math.max(1, Math.round(fw * 0.08));
      const chipW = Math.max(1, Math.floor((fw - gap * (chips + 1)) / chips));
      const chipY = fy + bandH + Math.max(0, Math.round((fh - bandH - chipH) * 0.5));
      if (fh - bandH >= chipH + 1 && chipW >= 1) {
        ctx.fillStyle = body;
        for (let c = 0; c < chips; c++) ctx.fillRect(fx + gap + c * (chipW + gap), chipY, chipW, chipH);
      }
    }
    // finial: a pale point on top of the pole
    ctx.fillStyle = "rgba(250,244,224,0.92)";
    ctx.beginPath();
    ctx.moveTo(poleX, clothY - Math.max(2, s * 0.3));
    ctx.lineTo(poleX + Math.max(1, s * 0.12), clothY - s * 0.04);
    ctx.lineTo(poleX - Math.max(1, s * 0.12), clothY - s * 0.04);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  drawColumns(ctx, zoom, a, targets, rgb, involved, share = 1) {
    const w = this.world.w;
    const { game } = this;
    // Below this the whole thing is a few pixels of noise on top of the border;
    // the war is still readable from the border colour alone.
    if (zoom < 2.6) return;
    // How many armies are on screen: the player's own offensives are the ones
    // they are watching, so they get the full line-up; distant AI wars get a
    // thin skirmish line so the map does not turn into confetti.
    const want = Math.max(4, Math.round((involved ? 40 : 9) * share));
    // Sized in cells, not screen pixels: a banner ends up a bit under a cell,
    // like the buildings, so the armies belong to the map instead of looking
    // like UI laid over it — and a long border still reads as a map rather
    // than as a hedge.
    const size = Math.max(9, Math.min(26, zoom * 1.3));
    // Close in, every so often a second figure stands beside the first, which
    // is how the reference art suggests a company rather than a single guard.
    // Further out a second figure per point would just double the ink and turn
    // the line into a hedge.
    const depth = zoom >= 5.5 ? 2 : 1;

    // Collect the contested cells that are actually on screen, then sort them
    // along the border so the columns form one continuous line instead of a
    // random scatter.
    const pts = [];
    for (const pair of targets) {
      const cell = pair[1] ?? pair[0];
      const sx = (cell % w) - this.cam.x;
      const sy = ((cell / w) | 0) - this.cam.y;
      if (sx < -4 || sy < -4 || sx * zoom > this.viewW + 40 || sy * zoom > this.viewH + 40) continue;
      pts.push({ cell, sx, sy, from: pair[0] ?? cell });
      if (pts.length >= 140) break; // a border longer than this looks the same
    }
    if (!pts.length) return;
    pts.sort((p, q) => p.sx - q.sx || p.sy - q.sy);

    // Thin the border down to one army per cell-and-a-half *on screen*, so the
    // line stays evenly manned at any zoom instead of bunching up when the
    // camera moves in. Distance is measured between kept points, not between
    // neighbours: a straight north-south front has every cell at x+0, so a
    // neighbour test only ever kept the first banner of the line.
    // Foreign wars keep a wider spacing: a dozen small conflicts inside one
    // screen (the Levant, the Caucasus) turned the borders into a hedge of
    // overlapping shields that buried the country names under them.
    const stepPx = Math.max(7, size * (involved ? 2.15 : 3.1));
    const line = [];
    for (const p of pts) {
      const last = line[line.length - 1];
      if (!last || Math.hypot((p.sx - last.sx) * zoom, (p.sy - last.sy) * zoom) >= stepPx) line.push(p);
      if (line.length >= want) break;
    }

    // One whole advance every two seconds, shared by the column: the line
    // steps forward and rests, rests and steps, which is what reads as marching
    // rather than as icons floating on the border.
    const march = (game.time * 0.5 + (a.seed || 0) * 0.15) % 1;
    const advance = march < 0.25 ? march / 0.25 : 1; // 0 → 1, then hold
    const resting = march >= 0.25;

    for (let i = 0; i < line.length; i++) {
      const p = line[i];
      // The army stands on the attacker's own border cell — each side keeps to
      // its own ground, so two armies facing each other are two distinct rows
      // instead of one stack of overlapping banners.
      const ax = (p.from % w) - this.cam.x;
      const ay = ((p.from / w) | 0) - this.cam.y;
      let dx = p.sx - ax;
      let dy = p.sy - ay;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
      // Advance into the contested cell and fall back: the rank steps forward,
      // rests, and steps again.
      const push = advance * 0.5 - 0.42; // 0.42 cells inward, stepping to the line
      const px = (ax + dx * push) * zoom;
      const py = (ay + dy * push) * zoom - (resting ? 0 : Math.sin(advance * Math.PI) * size * 0.1);
      // Alternating sizes and a hair of perpendicular wobble: a perfectly
      // uniform row of identical banners reads as a texture, not as an army.
      // The wobble stays small — the line still has to look like a line.
      const lead = i % 3 === 0;
      for (let row = 0; row < depth; row++) {
        // The second soldier stands *beside* the first, along the border, a
        // little further back and slightly smaller: two figures in a row read
        // as a formation, where one behind the other just reads as one smeared
        // figure at map scale.
        if (row && i % 4 !== 1) continue; // only some points get a companion
        const side = (i % 2 ? 1 : -1) * size * 0.9;
        const back = row * zoom * 0.28;
        const bx = px - dx * back - dy * side;
        const by = py - dy * back + dx * side;
        const sz = row ? size * 0.86 : lead ? size : size * 0.92;
        const al = row ? 0.92 : 1;
        const off = ((i + row) % 2 ? 0.1 : -0.06) * size;
        this.drawBanner(ctx, bx - dy * off, by + dx * off, sz, `rgb(${rgb})`, al);
      }
    }
  }

  drawStrikes(ctx, zoom) {
    const { game } = this;
    const w = this.world.w;
    for (const s of game.strikes) {
      const t = Math.min(1, s.t / s.dur);
      const x = s.x0 + (s.x1 - s.x0) * t;
      const y = s.y0 + (s.y1 - s.y0) * t - Math.sin(t * Math.PI) * 24;
      const px = (x - this.cam.x) * zoom;
      const py = (y - this.cam.y) * zoom;
      const tx = (s.x1 - this.cam.x) * zoom;
      const ty = (s.y1 - this.cam.y) * zoom;
      ctx.save();
      ctx.strokeStyle = "rgba(255,190,120,0.4)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.fillStyle = "#ffe0a8";
      const sz = Math.max(2.5, zoom * 0.35);
      ctx.fillRect(px - sz / 2, py - sz / 2, sz, sz);
      ctx.restore();
    }
    for (const e of game.explosions) {
      const t = e.t / 1.6;
      const r = Math.max(3, e.r * zoom * (0.35 + t * 1.4));
      const px = (e.x - this.cam.x) * zoom;
      const py = (e.y - this.cam.y) * zoom;
      ctx.save();
      const g = ctx.createRadialGradient(px, py, 0, px, py, r);
      g.addColorStop(0, `rgba(255,255,225,${1 - t})`);
      g.addColorStop(0.35, `rgba(255,165,70,${0.9 - t * 0.85})`);
      g.addColorStop(1, "rgba(70,36,18,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      void w;
    }
  }

  // The cell a click would build on. It used to be a 1.5px outline that
  // disappeared against the map's borders, so "where exactly is my building
  // going" was guesswork. Now it is a filled, pulsing square with a solid
  // outline, clipped to the cell, so the answer is obvious.
  drawBrush(ctx, zoom) {
    const s = this.cellToScreen(this.hoverCell);
    const ok = this.brushOk;
    const size = Math.max(9, zoom * 1.45);
    const x = s.x - size / 2;
    const y = s.y - size / 2;
    const fill = ok ? "rgba(184,240,160,0.30)" : "rgba(255,143,143,0.30)";
    const line = ok ? "#b8f0a0" : "#ff8f8f";
    const pulse = 0.55 + 0.45 * Math.sin((this.game?.time || 0) * 7);
    ctx.save();
    // soft halo so the square reads on any terrain colour
    ctx.fillStyle = ok ? "rgba(184,240,160,0.12)" : "rgba(255,143,143,0.12)";
    ctx.beginPath();
    ctx.arc(s.x, s.y, size * 0.95, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, size, size);
    ctx.globalAlpha = pulse;
    ctx.strokeStyle = line;
    ctx.lineWidth = Math.max(2, zoom * 0.16);
    ctx.strokeRect(x, y, size, size);
    // corner ticks: they make the square read as a selection, not a tile
    ctx.globalAlpha = 1;
    const t = size * 0.34;
    ctx.lineWidth = Math.max(2, zoom * 0.2);
    ctx.beginPath();
    ctx.moveTo(x, y + t); ctx.lineTo(x, y); ctx.lineTo(x + t, y);
    ctx.moveTo(x + size - t, y + size); ctx.lineTo(x + size, y + size); ctx.lineTo(x + size, y + size - t);
    ctx.stroke();
    ctx.restore();
  }

  // The rectangle being dragged for an area build: a translucent fill plus a
  // grid of dots on every cell that will be built, so the player sees exactly
  // what they are about to pay for before releasing.
  drawArea(ctx, zoom) {
    const { a, b, ok } = this.area;
    const w = this.world.w;
    const ax = a % w;
    const ay = (a / w) | 0;
    const bx = b % w;
    const by = (b / w) | 0;
    const x0 = Math.min(ax, bx);
    const x1 = Math.max(ax, bx);
    const y0 = Math.min(ay, by);
    const y1 = Math.max(ay, by);
    const px = (x0 - this.cam.x) * zoom;
    const py = (y0 - this.cam.y) * zoom;
    const pw = (x1 - x0 + 1) * zoom;
    const ph = (y1 - y0 + 1) * zoom;
    ctx.save();
    ctx.fillStyle = ok ? "rgba(184,240,160,0.18)" : "rgba(255,143,143,0.18)";
    ctx.strokeStyle = ok ? "rgba(184,240,160,0.9)" : "rgba(255,143,143,0.9)";
    ctx.lineWidth = Math.max(1, zoom * 0.2);
    ctx.fillRect(px, py, pw, ph);
    ctx.strokeRect(px, py, pw, ph);
    // one dot per cell that will receive a building
    ctx.fillStyle = ok ? "rgba(200,255,180,0.75)" : "rgba(255,180,180,0.7)";
    const r = Math.max(1, zoom * 0.16);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        ctx.beginPath();
        ctx.arc((x - this.cam.x) * zoom + zoom / 2, (y - this.cam.y) * zoom + zoom / 2, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // How many cells each country actually owns right now — cached, because the
  // label pass runs on every frame and a full scan of the map is not free.
  liveCellCounts() {
    const rev = this.game && this.game.ownerVersion;
    if (this._liveKey === rev && this._liveCounts) return this._liveCounts;
    const { owner, countries } = this.world;
    const counts = new Uint32Array(countries.length + 2);
    for (let i = 0; i < owner.length; i++) {
      const o = owner[i];
      if (o >= 0 && o < counts.length) counts[o]++;
    }
    this._liveCounts = counts;
    this._liveKey = rev;
    return counts;
  }

  drawLabels(ctx, zoom) {
    const { game, world } = this;
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const size = Math.max(10, Math.min(19, zoom * 2.6));
    ctx.font = `700 ${size}px "Cairo", "Tajawal", system-ui, sans-serif`;
    // Big nations first, so they always win a slot; then a hard budget of
    // labels on screen. Without the budget, zooming out drew a dozen names on
    // top of each other in Europe and none of them was readable.
    const list = [...game.nations.values()].sort((a, b) => b.cells - a.cells);
    // Screens that paint the map without a running game (the picker, the lesson)
    // have no nation objects. Fall back to the map bundle's own countries, so
    // those screens show names rather than a silent field of colours.
    if (!list.length) {
      // Current ownership, not the bundle's original counts: a country wiped off
      // this screen must not keep its name floating over somebody else's land.
      const counts = this.liveCellCounts();
      for (const c of world.countries) {
        if (!counts[c.id]) continue;
        list.push({ id: c.id, alive: true, cells: counts[c.id], ar: c.ar, name: c.name, def: c });
      }
      list.sort((a, b) => b.cells - a.cells);
    }
    const budget = zoom > 3 ? 40 : zoom > 2 ? 22 : 10;
    let drawn = 0;
    // every name the caller must not paint a settlement label on top of
    const taken = [];
    for (const n of list) {
      if (!n.alive) continue;
      if (drawn >= budget) break;
      const c = (n && n.def) || world.countries[n.id];
      // Threshold scales with the zoom: below it the name is smaller than its
      // own territory and would just overlap its neighbours.
      // A stub game has no live nations, so a country's size comes from the map
      // bundle. Without this the tutorial had no labels at all.
      const cells = n.cells || (world.cellCount ? world.cellCount[n.id] : 0) || 0;
      if (cells * zoom * zoom < 2400) continue;
      const x0 = (c.x - this.cam.x) * zoom;
      const y = (c.y - this.cam.y) * zoom;
      // A capital badge is drawn on this spot; the name belongs beside it, not
      // on top of it. The badge was placed by drawCapitals, which runs first.
      const badge = (this._badges || []).find((b) => Math.abs(b.x - x0) < b.half * 1.6 && Math.abs(b.y - y) < size * 1.2);
      // Nation names are data, not copy: the map bundle carries both spellings.
      // Canvas text is invisible to the DOM translator, so this is the one
      // place that has to pick the field itself.
      const label = getLang() === "en" ? c.name || n.ar : n.ar || c.name;
      let x = x0;
      // A banner marker means the name goes above it, centred on the capital.
      // Above the *banner*, not below: the banner sits over the capital, so a
      // label placed under it lands on the star. When there is no room left at
      // the top of the screen the name drops below the banner instead.
      let labelY = y;
      if (badge && badge.above) {
        const up = badge.y - badge.h * 0.5 - size * 0.45;
        labelY = up > size ? up : badge.y + badge.h * 0.5 + size * 1.35;
      } else if (zoom >= 1.5) {
        // The capital marker (star, or the numbered badge in its place) is drawn
        // on the country's anchor point. The name lifts just clear of it, so the
        // two read as one block instead of the name being pushed off the land.
        const lift = Math.max(size * 0.85, Math.min(10, zoom * 1.9) + size * 0.55);
        labelY = y - lift;
      }
      if (x < -60 || labelY < -30 || x > this.viewW + 60 || labelY > this.viewH + 30) continue;
      const half = ctx.measureText(label).width / 2;
      // Two names over the same pixels are worse than one name missing: the
      // reference map drops the smaller of two colliding labels, and so does
      // this (the player's own name is never dropped).
      if (!n.isPlayer) {
        const bx0 = x - half - 3, by0 = labelY - size * 0.72;
        const bx1 = x + half + 3, by1 = labelY + size * 0.72;
        let hit = false;
        for (const r2 of taken) {
          if (bx0 < r2.x1 && bx1 > r2.x0 && by0 < r2.y1 && by1 > r2.y0) { hit = true; break; }
        }
        if (hit) continue;
      }
      // sit the name beside the number, not on it: the reference writes
      // "2  Hadramawt", number first, then the name with a small gap. In Arabic
      // that line starts on the right, so the number keeps the right side and
      // the name hangs to its left.
      // A rank badge is small enough to sit under the name; stepping the label
      // sideways for it used to throw the name right off a narrow country and
      // into its neighbour (Syria's name landed on Jordan). Only a flag banner
      // is wide enough to be worth shifting for, and those are marked `above`.
      void 0;
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(8,10,16,0.75)";
      ctx.strokeText(label, x, labelY);
      ctx.fillStyle = n.isPlayer ? "#ffe9a8" : "rgba(255,255,255,0.9)";
      ctx.fillText(label, x, labelY);
      taken.push({ x0: x - half - 4, y0: labelY - size * 0.75, x1: x + half + 4, y1: labelY + size * 0.75 });
      drawn++;
    }
    ctx.restore();
    return taken;
  }

  // ------------------------------------------------------------- minimap ---

  // Minimap: rendered from the same colour buffer, only the cells that
  // changed since the previous frame are rewritten.
  drawMinimap(canvas, view) {
    const w = this.world.w;
    const h = this.world.h;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      this.mmCanvas = null;
    }
    const ctx = canvas.getContext("2d");
    if (!this.mmCanvas || this.mmCanvas.__ownerVersion !== this.game.ownerVersion) {
      const off = this.mmCanvas || document.createElement("canvas");
      off.width = w;
      off.height = h;
      off.__ownerVersion = this.game.ownerVersion;
      const octx = off.getContext("2d");
      const img = octx.createImageData(w, h);
      const d = img.data;
      const nations = this.game.nations;
      const { owner } = this.world;
      for (let i = 0; i < w * h; i++) {
        const o = owner[i];
        const b = i * 4;
        if (o === -1) {
          d[b] = 16;
          d[b + 1] = 28;
          d[b + 2] = 44;
        } else if (o === -2) {
          d[b] = 92;
          d[b + 1] = 78;
          d[b + 2] = 60;
        } else if (o < 0) {
          d[b] = 40;
          d[b + 1] = 45;
          d[b + 2] = 54;
        } else {
          const n = nations.get(o);
          // Same rule as paintCell: no stub nation, but a real country on the
          // map means "this is country o", not "this is dead land".
          const def = (n && n.alive && n.def) || (world.countries && world.countries[o]) || null;
          // An Arena half is one nation, so a minimap painted from the owner
          // alone shows two *national* colours while the board beside it shows
          // two *camp* colours: the same continent drawn twice in two palettes,
          // which reads as the map being broken. The camp hue wins, carrying the
          // country's own brightness over exactly as paintCell does.
          const campSide = this.camps && this.camps.sides ? this.camps.sides.get(o) : undefined;
          const campCol = campSide === 1 ? this.camps.mine : campSide === 2 ? this.camps.theirs : null;
          if (def) {
            const c = def.color;
            if (campCol) {
              const lum = (c.r * 0.299 + c.g * 0.587 + c.b * 0.114) / 255;
              const f = 0.62 + 0.72 * Math.max(0, Math.min(1, lum));
              d[b] = Math.min(255, campCol[0] * f);
              d[b + 1] = Math.min(255, campCol[1] * f);
              d[b + 2] = Math.min(255, campCol[2] * f);
            } else {
              d[b] = c.r;
              d[b + 1] = c.g;
              d[b + 2] = c.b;
            }
          } else {
            d[b] = 44;
            d[b + 1] = 44;
            d[b + 2] = 50;
          }
        }
        d[b + 3] = 255;
      }
      octx.putImageData(img, 0, 0);
      this.mmCanvas = off;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(off, 0, 0);
    }
    if (view) {
      const cw = canvas.clientWidth || 210;
      const ch = canvas.clientHeight || 86;
      const sx = (this.cam.x / w) * cw;
      const sy = (this.cam.y / h) * ch;
      const sw = (this.viewW / this.cam.zoom / w) * cw;
      const sh = (this.viewH / this.cam.zoom / h) * ch;
      view(sx, sy, sw, sh);
    }
  }

  camKeyFor() {
    const c = this.cam;
    return [c.x.toFixed(3), c.y.toFixed(3), c.zoom.toFixed(4), this.viewW, this.viewH, this.dpr,
      this.labels ? 1 : 0, this.showBuildings ? 1 : 0].join("|");
  }

  renderBase(force) {
    const camKey = this.camKeyFor();
    const ownKey = (this.game.ownerVersion || 0) + ":" + (this.game.warVersion || 0);
    const camSame = camKey === this.baseKey;
    const ownSame = ownKey === this.baseOwn;
    // `dirty` is set by fullBuffer() and applyDirty() — anything that changes the
    // cell buffer without touching ownership (the camp colours, a flag swap, a
    // rebuilt buffer) has to be able to reach the screen.
    if (camSame && ownSame && !this.dirty) return;
    if (camSame && !ownSame) {
      // Ownership changed (a capture). Rebuilding the static layer is the most
      // expensive path, so throttle it a little during big offensives.
      const now = performance.now();
      if (!force && this.lastBaseAt && now - this.lastBaseAt < 90) return;
    }
    this.lastBaseAt = performance.now();
    this.baseKey = camKey;
    this.baseOwn = ownKey;
    const b = this.bctx;
    b.setTransform(1, 0, 0, 1, 0, 0);
    b.imageSmoothingEnabled = false;
    b.fillStyle = "#0a1220";
    b.fillRect(0, 0, this.baseCanvas.width, this.baseCanvas.height);
    b.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.drawMap(b);
    // static markers (buildings, capitals, labels) are cached too
    this.drawBuildings(b, this.cam.zoom);
    this.drawCapitals(b, this.cam.zoom);
    if (this.labels && this.cam.zoom > 1.5) {
      const taken = this.drawLabels(b, this.cam.zoom);
      this.drawTownLabels(b, this.cam.zoom, taken);
    }
    this.dirty = false;
  }

  render() {
    this.renderBase(false);
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.baseCanvas, 0, 0);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.drawDynamic(ctx, this.cam.zoom);
    // NB: no requestFrame() here. render() is driven by the game loop every
    // frame *and* scheduled by pointer moves; asking for another frame from
    // inside render drew the whole scene twice per frame, forever, on every
    // screen — the "everything lags" complaint. Pointer-driven redraws still go
    // through requestFrame() from their own handlers.
  }

  // Coalesce redraws into one per animation frame. Anything that changes the
  // overlay (hover cell, brush, area rectangle, camera) calls this, so the
  // square never lags behind the cursor.
  requestFrame() {
    if (this._framePending) return;
    this._framePending = true;
    const run = () => {
      this._framePending = false;
      this.render();
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
    else setTimeout(run, 16);
  }

  // Animated layer: selection ring, attack fronts, missiles, explosions, brush.
  // Highlight the historical territory of the campaign being previewed.
  drawCampaignOverlay(ctx, zoom) {
    const camp = this.campaign;
    if (!camp) return;
    const w = this.world.w;
    const names = new Set([camp.country, ...camp.include]);
    const cells = [];
    for (let i = 0; i < this.world.size; i++) {
      const o = this.world.owner[i];
      if (o < 0) continue;
      if (names.has(this.world.countries[o].name)) cells.push(i);
    }
    if (!cells.length) return;
    ctx.save();
    ctx.globalAlpha = 0.18 + Math.sin(performance.now() / 380) * 0.05;
    ctx.fillStyle = "#f4d27a";
    const size = Math.max(1, zoom * 0.9);
    for (const i of cells) {
      const x = ((i % w) - this.cam.x) * zoom;
      const y = (((i / w) | 0) - this.cam.y) * zoom;
      ctx.fillRect(x, y, size, size);
    }
    ctx.restore();
    // outline the merged empire
    ctx.save();
    ctx.strokeStyle = "rgba(255,236,170,0.85)";
    ctx.lineWidth = Math.max(1, zoom * 0.22);
    ctx.beginPath();
    const set = new Uint8Array(this.world.size);
    for (const i of cells) set[i] = 1;
    for (const i of cells) {
      const x = i % w;
      const y = (i / w) | 0;
      const sx = (x - this.cam.x) * zoom;
      const sy = (y - this.cam.y) * zoom;
      const size2 = zoom;
      if (x > 0 && !set[i - 1]) {
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx, sy + size2);
      }
      if (x < w - 1 && !set[i + 1]) {
        ctx.moveTo(sx + size2, sy);
        ctx.lineTo(sx + size2, sy + size2);
      }
      if (i >= w && !set[i - w]) {
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + size2, sy);
      }
      if (i + w < this.world.size && !set[i + w]) {
        ctx.moveTo(sx, sy + size2);
        ctx.lineTo(sx + size2, sy + size2);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  // The daily mission's two camps, painted straight onto the picker: the whole
  // continent in the two camp colours, with the boundary between them. The
  // mission is "one continent, two halves", and the picker should show exactly
  // that before the player has read a word of the description.
  //   this.camps = { mine: Set<countryId>, theirs: Set<countryId>, colors: [a, b] }
  drawCampsOverlay(ctx, zoom) {
    const c = this.camps;
    if (!c || !c.sides) return;
    // The camps' colours are baked into the map pixels (see paintCell), which
    // keeps the front sharp at every zoom. What is drawn here is the *front
    // line itself*: the seam between the two halves, so "us" and "them" is
    // obvious the moment the mission opens.
    const world = this.world;
    const w = world.w;
    const owner = world.owner;
    if (zoom < 0.35) return;
    ctx.save();
    ctx.strokeStyle = c.line || "#ffffff";
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = Math.max(1, Math.min(3, zoom * 1.4));
    ctx.beginPath();
    const firstCol = Math.max(0, Math.floor(this.cam.x) - 1);
    const lastCol = Math.min(w - 1, Math.ceil(this.cam.x + this.viewW / zoom) + 1);
    const firstRow = Math.max(0, Math.floor(this.cam.y) - 1);
    const lastRow = Math.min(world.h - 1, Math.ceil(this.cam.y + this.viewH / zoom) + 1);
    for (let y = firstRow; y <= lastRow; y++) {
      for (let x = firstCol; x <= lastCol; x++) {
        const i = y * w + x;
        const o = owner[i];
        if (o < 0) continue;
        const side = c.sides.get(o);
        if (!side) continue;
        const sx = x * zoom - this.cam.x * zoom;
        const sy = y * zoom - this.cam.y * zoom;
        const sz = Math.max(1, zoom);
        const other = (j) => {
          if (j < 0) return false;
          const o2 = owner[j];
          if (o2 < 0) return false;
          const s2 = c.sides.get(o2);
          return !!s2 && s2 !== side;
        };
        // One segment per shared edge, so the seam reads as a line rather than
        // a smear of diagonal ticks.
        if (x > 0 && other(i - 1)) {
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx, sy + sz);
        }
        if (x < w - 1 && other(i + 1)) {
          ctx.moveTo(sx + sz, sy);
          ctx.lineTo(sx + sz, sy + sz);
        }
        if (y > 0 && other(i - w)) {
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx + sz, sy);
        }
        if (y < world.h - 1 && other(i + w)) {
          ctx.moveTo(sx, sy + sz);
          ctx.lineTo(sx + sz, sy + sz);
        }
      }
    }
    ctx.stroke();
    // Your own country is outlined in white: with two camps painted over the
    // whole continent, "which of these is me?" has to be answered by a line, not
    // by remembering where the capital was. The line hugs the player's borders
    // and, being white, cannot be mistaken for either camp's colour.
    const me = c.leader;
    if (me != null && me >= 0 && zoom >= 0.35) {
      ctx.globalAlpha = 0.92;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = Math.max(1.4, Math.min(3, zoom * 1.8));
      ctx.beginPath();
      for (let y = firstRow; y <= lastRow; y++) {
        for (let x = firstCol; x <= lastCol; x++) {
          const i = y * w + x;
          if (owner[i] !== me) continue;
          const sx = x * zoom - this.cam.x * zoom;
          const sy = y * zoom - this.cam.y * zoom;
          const sz = Math.max(1, zoom);
          const mine = (j) => {
            if (j < 0) return false;
            const o2 = owner[j];
            if (o2 < 0) return false;
            return o2 === me || (c.sides.get(o2) === c.sides.get(me));
          };
          if (!mine(x > 0 ? i - 1 : -1)) { ctx.moveTo(sx, sy); ctx.lineTo(sx, sy + sz); }
          if (!mine(x < w - 1 ? i + 1 : -1)) { ctx.moveTo(sx + sz, sy); ctx.lineTo(sx + sz, sy + sz); }
          if (!mine(y > 0 ? i - w : -1)) { ctx.moveTo(sx, sy); ctx.lineTo(sx + sz, sy); }
          if (!mine(y < world.h - 1 ? i + w : -1)) { ctx.moveTo(sx, sy + sz); ctx.lineTo(sx + sz, sy + sz); }
        }
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // The custom-nation draft: a translucent territory in the player's own
  // colours, its outline, a pulsing ring where the capital will be, and the
  // flag caption. Drawn on top of the real map so the player sees exactly which
  // land their country will take (and from whom).
  drawDraftTerritory(ctx, zoom) {
    const d = this.draft;
    const cells = d && d.cells;
    if (!cells || !cells.length) return;
    // The whole point of this layer is speed: a stroke can cover 40k cells, and
    // touching each one with fillRect (plus a Set membership test and a capital
    // search) every frame is what made the brush feel like glue. So the draft is
    // painted into a small offscreen canvas *at one pixel per cell* and then
    // blitted with image smoothing off; the frame cost becomes a single
    // drawImage no matter how big the country gets. Everything that depends on
    // the cells (bbox, capital) is cached until the cell list changes.
    const w = this.world.w;
    if (!this._draftCanvas) {
      this._draftCanvas = document.createElement("canvas");
      this._draftCtx = this._draftCanvas.getContext("2d");
    }
    const cv = this._draftCanvas;
    const g = this._draftCtx;
    const def = d.def || {};
    const geo = this._draftGeo;
    const flagKey = draftFlagKey(def);
    const same = geo && geo.cells === cells && geo.v === (cells.__v | 0) &&
      geo.n === (cells.__n ?? cells.length) && geo.flagKey === flagKey;
    if (!same) {
      let bx0 = Infinity, bx1 = -1, by0 = Infinity, by1 = -1;
      for (let k = 0; k < cells.length; k++) {
        const i = cells[k];
        const x = i % w;
        const y = (i / w) | 0;
        if (x < bx0) bx0 = x;
        if (x > bx1) bx1 = x;
        if (y < by0) by0 = y;
        if (y > by1) by1 = y;
      }
      if (bx1 < 0) return;
      const bw = bx1 - bx0 + 1;
      const bh = by1 - by0 + 1;
      if (cv.width < bw || cv.height < bh) {
        cv.width = Math.max(cv.width, bw);
        cv.height = Math.max(cv.height, bh);
        g.imageSmoothingEnabled = false;
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, bw, bh);
      // One fillRect per cell, but only when the cells changed — a stroke, not a
      // frame. The land colour is the nation's own colour, kept vivid: a
      // drafted country is one piece of ground, so it gets one colour. Painting
      // the flag's bands across the territory instead drew a pale horizontal
      // stripe over the whole country, which reads as a rendering fault.
      const landColor = draftLandColor(def);
      // Two pixels per cell. At one pixel per cell the blit left one-pixel gaps
      // between cells whenever the zoom was not a whole number, and the gaps
      // average out to grey: a 7-million-km² draft looked like a grey blob
      // instead of a country in its own colours.
      // Resolution of the offscreen draft. One pixel per cell is never enough:
      // blitted at a fractional zoom it lands on alternating screen columns and
      // the country turns into a field of vertical stripes (which, at a glance,
      // is a grey blob — exactly the report). So the layer is painted a few
      // pixels per cell and scaled down with smoothing on, which averages the
      // cells into one solid shape. The budget keeps a world-sized draft from
      // allocating a 100 MB canvas.
      const sc = 2;
      const cw = Math.ceil(bw * sc);
      const chh = Math.ceil(bh * sc);
      if (cv.width < cw || cv.height < chh) {
        cv.width = Math.max(cv.width, cw);
        cv.height = Math.max(cv.height, chh);
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, cw, chh);
      // One solid colour for the land. This used to paint the flag's three
      // bands across the whole draft, which drew a pale horizontal stripe over
      // the country from top to bottom — on the map that reads as a rendering
      // fault, not as a flag (real countries are not striped across their
      // land). The bands still describe the flag; they just live on the flag
      // badge, not on the territory.
      g.fillStyle = landColor;
      for (let k = 0; k < cells.length; k++) {
        const i = cells[k];
        const y = ((i / w) | 0) - by0;
        g.fillRect(((i % w) - bx0) * sc, y * sc, sc, sc);
      }
      // Capital = the painted cell nearest the bbox middle, computed once per
      // stroke instead of on every frame.
      const cx = (bx0 + bx1) / 2;
      const cy = (by0 + by1) / 2;
      let cap = cells[0];
      let best = Infinity;
      for (let k = 0; k < cells.length; k++) {
        const i = cells[k];
        const dx = (i % w) - cx;
        const dy = ((i / w) | 0) - cy;
        const dd = dx * dx + dy * dy;
        if (dd < best) { best = dd; cap = i; }
      }
      this._draftGeo = { cells, v: cells.__v || 0, n: cells.__n ?? cells.length, x0: bx0, y0: by0, w: bw, h: bh, cap, flagKey, sc };
    }
    const geo2 = this._draftGeo;
    if (!geo2) return;
    const px = (geo2.x0 - this.cam.x) * zoom;
    const py = (geo2.y0 - this.cam.y) * zoom;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = 1;
    // Half opacity over the real map: this is a *proposal* laid on the world,
    // not a country yet. At full opacity the draft hid the neighbours it is
    // about to take land from, which is the one thing the editor exists to show.
    ctx.globalAlpha = 0.8;
    // Smoothing ON for the draft blit: this layer is scaled down from a few
    // pixels per cell, and hard pixels there are the stripe artefact. (The map
    // itself stays crisp; this is a translucent overlay on top of it.)
    const dsc = geo2.sc || 1;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(cv, 0, 0, Math.ceil(geo2.w * dsc), Math.ceil(geo2.h * dsc), px, py, geo2.w * zoom, geo2.h * zoom);
    ctx.imageSmoothingEnabled = false;
    // The extent is published for the caller: the draft's own rectangle is the
    // cheapest thing to verify from a screenshot, and it is what tests assert.
    this.lastDraft = { x: px, y: py, w: geo2.w * zoom, h: geo2.h * zoom, cells: cells.length };
    ctx.globalAlpha = 1;
    // The outline: by default the rim of the block. A mask painted with the
    // brush is not a rectangle, so a plain strokeRect around the bbox told the
    // player their country was a box. When the renderer is handed the mask it
    // traces the real edge instead.
    ctx.strokeStyle = "#ffe9a8";
    ctx.lineWidth = Math.max(1.5, zoom * 0.28);
    const mask = this.draftMask;
    if (mask && mask.length === this.world.size) {
      const w2 = this.world.w;
      const h2 = this.world.h;
      const x0 = Math.max(0, Math.floor((0 - px) / zoom) + 0);
      const x1 = Math.min(w2 - 1, Math.ceil((this.viewW - px) / zoom));
      const y0 = Math.max(0, Math.floor((0 - py) / zoom));
      const y1 = Math.min(h2 - 1, Math.ceil((this.viewH - py) / zoom));
      ctx.beginPath();
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const i = y * w2 + x;
          if (!mask[i]) continue;
          const sx = (x - this.cam.x) * zoom;
          const sy = (y - this.cam.y) * zoom;
          if (x === 0 || !mask[i - 1]) { ctx.moveTo(sx, sy); ctx.lineTo(sx, sy + zoom); }
          if (x === w2 - 1 || !mask[i + 1]) { ctx.moveTo(sx + zoom, sy); ctx.lineTo(sx + zoom, sy + zoom); }
          if (y === 0 || !mask[i - w2]) { ctx.moveTo(sx, sy); ctx.lineTo(sx + zoom, sy); }
          if (y === h2 - 1 || !mask[i + w2]) { ctx.moveTo(sx, sy + zoom); ctx.lineTo(sx + zoom, sy + zoom); }
        }
      }
      ctx.stroke();
    } else {
      ctx.strokeRect(px - 0.5, py - 0.5, geo2.w * zoom + 1, geo2.h * zoom + 1);
    }
    // The capital the nation will get: the cell nearest its own middle.
    const s = this.cellToScreen(geo2.cap);
    const r = Math.max(9, Math.min(20, zoom * 3));
    ctx.globalAlpha = 0.5 + Math.sin(this.game.time * 3.2) * 0.16;
    ctx.beginPath();
    ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
    const fw = Math.max(22, Math.min(54, zoom * 6));
    drawFlag(ctx, s.x - fw / 2, s.y - r - fw * 0.98, fw, fw * 0.66, def, {});
    ctx.restore();
  }

  // The revolt, on the map: rebel territory gets a red edge and the country
  // that is burning gets a pulsing ring on its capital, so a player looking at
  // the map (not the HUD) still sees that something is wrong.
  drawRevoltGlow(ctx, zoom) {
    const game = this.game;
    if (!game || !game.revolts || !game.revolts.length) return;
    const w = this.world.w;
    const camX = this.cam.x;
    const camY = this.cam.y;
    const tick = game.time;
    ctx.save();
    for (const r of game.revolts) {
      const rebel = game.byId[r.rebelId];
      const crown = game.byId[r.by];
      if (!rebel || !rebel.alive) continue;
      if (crown && crown.revolt) {
        // crown capital: a slow red ring
        if (crown.capital >= 0) {
          const cx = crown.capital % w;
          const cy = (crown.capital / w) | 0;
          const s = { x: (cx - camX) * zoom, y: (cy - camY) * zoom };
          if (s.x > -40 && s.y > -40 && s.x < this.viewW + 40 && s.y < this.viewH + 40) {
            ctx.globalAlpha = 0.35 + Math.sin(tick * 2.4) * 0.2;
            ctx.strokeStyle = "#ff6a5a";
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(s.x, s.y, 26 + Math.sin(tick * 2.4) * 3, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      }
      // rebel cells: only the rim, so a 900-cell rebellion costs a few hundred
      // line segments rather than a fill per cell.
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = "#ff5a48";
      ctx.lineWidth = Math.max(1.5, zoom * 0.2);
      ctx.beginPath();
      const owner = game.owners;
      for (let i = 0; i < owner.length; i++) {
        if (owner[i] !== rebel.id) continue;
        const x = i % w;
        const y = (i / w) | 0;
        const px = (x - camX) * zoom;
        const py = (y - camY) * zoom;
        if (px < -4 || py < -4 || px > this.viewW + 4 || py > this.viewH + 4) continue;
        if (x === 0 || owner[i - 1] !== rebel.id) { ctx.moveTo(px, py); ctx.lineTo(px, py + zoom); }
        if (x === w - 1 || owner[i + 1] !== rebel.id) { ctx.moveTo(px + zoom, py); ctx.lineTo(px + zoom, py + zoom); }
        if (y === 0 || owner[i - w] !== rebel.id) { ctx.moveTo(px, py); ctx.lineTo(px + zoom, py); }
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  drawDynamic(ctx, zoom) {
    const game = this.game;
    // The lesson's layer first: it is the bottom of the overlay stack, so the
    // enemy outline is never hidden under a brush square or a label.
    if (this.lessonFX) this.drawLessonFX(ctx, zoom);
    this.drawRevoltGlow(ctx, zoom);
    const id = this.selected != null ? this.selected : this.highlight;
    if (id != null) {
      const n = game.byId[id];
      if (n && n.alive && n.capital >= 0) {
        const s = this.cellToScreen(n.capital);
        ctx.save();
        ctx.globalAlpha = 0.22 + Math.sin(game.time * 3) * 0.08;
        ctx.strokeStyle = "#ffe9a8";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 22, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
    if (this.draft) this.drawDraftTerritory(ctx, zoom);
    if (this.campaign) this.drawCampaignOverlay(ctx, zoom);
    if (this.camps) this.drawCampsOverlay(ctx, zoom);
    this.drawAttacks(ctx, zoom);
    this.drawStrikes(ctx, zoom);
    if (this.brush && this.hoverCell >= 0) this.drawBrush(ctx, zoom);
  }
}
