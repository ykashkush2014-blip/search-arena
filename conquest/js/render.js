// Canvas renderer. Draws the political map as chunky pixels (batched per
// scanline), plus country borders, ruins, capitals, buildings, missiles,
// explosions, attack fronts and labels. Deliberately avoids per-cell fillRect
// calls so a 1.8M-cell map stays smooth.
import { BUILDING_BY_KEY } from "./data.js";
import { getLang } from "./i18n.js";

const OCEAN_DEEP = [13, 24, 39];
const OCEAN_SHALLOW = [26, 50, 76];
const OFFMAP_LAND = [40, 45, 54];
const RUIN_COLOR = [104, 88, 68];
const DEAD_LAND = [40, 40, 46];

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
    const zoom = Math.min((this.viewW * pad) / bw, (this.viewH * pad) / bh);
    this.cam.zoom = Math.max(this.minZoom(), Math.min(this.maxZoom(), zoom));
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

  // Colour a single cell into the buffer (shared by full & incremental paths).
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
    const n = game.nations.get(o);
    if (!n || !n.alive) {
      buf[b] = DEAD_LAND[0];
      buf[b + 1] = DEAD_LAND[1];
      buf[b + 2] = DEAD_LAND[2];
      return;
    }
    const col = (n.def || world.countries[o]).color;
    const sh = world.shade[i] * 0.01;
    let r = col.r * sh;
    let g = col.g * sh;
    let bl = col.b * sh;
    // Bake the border into the pixels: cells that touch another nation (or the
    // sea) get a darker rim, and war fronts glow red. This keeps the map
    // crunchy and pixel-perfect at every zoom level with zero line artefacts.
    const w2 = world.w;
    const x = i % w2;
    const y = (i / w2) | 0;
    let edge = 0;
    let war = false;
    const chk = (j) => {
      const o2 = world.owner[j];
      if (o2 === o) return;
      edge = 1;
      if (o2 >= 0 && n.war && n.war.has(o2)) war = true;
    };
    if (x > 0) chk(i - 1);
    if (x < w2 - 1) chk(i + 1);
    if (y > 0) chk(i - w2);
    if (y < world.h - 1) chk(i + w2);
    if (edge) {
      if (war) {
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
    const img = this.mapCtx.createImageData(cols, rows);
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
    ctx.drawImage(this.mapCanvas, 0, 0, cols, rows, sdx, sdy, cols * zoom, rows * zoom);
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
    if (this.labels && zoom > 1.5) this.drawLabels(ctx, zoom);
  }

  drawBuildings(ctx, zoom) {
    if (zoom < 1.15) return;
    const { game } = this;
    const lod = zoom >= 2.4;
    const w = this.world.w;
    for (const n of game.nations.values()) {
      if (!n.alive) continue;
      for (const b of n.buildings) {
        const x = ((b.cell % w) - this.cam.x) * zoom;
        const y = (((b.cell / w) | 0) - this.cam.y) * zoom;
        if (x < -30 || y < -30 || x > this.viewW + 30 || y > this.viewH + 30) continue;
        this.drawIcon(ctx, b, x, y, zoom, lod);
      }
    }
  }

  drawIcon(ctx, b, x, y, size, lod) {
    const def = BUILDING_BY_KEY[b.key];
    if (!def) return;
    const s = Math.max(4, size * 0.92);
    const h = s / 2;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = "rgba(8,10,16,0.55)";
    ctx.fillRect(-h - 0.5, -h - 0.5, s + 1, s + 1);
    ctx.fillStyle = def.color;
    if (!lod) {
      ctx.fillRect(-h * 0.55, -h * 0.55, s * 0.55, s * 0.55);
      ctx.restore();
      return;
    }
    const u = s / 8;
    switch (b.key) {
      case "city":
        ctx.fillRect(-h, -h * 0.3, s * 0.42, s * 0.8);
        ctx.fillRect(-h * 0.1, -h * 0.8, s * 0.34, s * 0.8);
        ctx.fillRect(h * 0.4, -h * 0.1, s * 0.34, s * 0.6);
        break;
      case "factory":
        ctx.fillRect(-h, -h * 0.15, s, s * 0.65);
        ctx.beginPath();
        ctx.moveTo(-h, -h * 0.15);
        ctx.lineTo(-h * 0.1, -h * 0.8);
        ctx.lineTo(-h * 0.1, -h * 0.15);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = "#d8d8d8";
        ctx.fillRect(h * 0.45, -h * 1.05, u, s * 0.42);
        break;
      case "lab":
        ctx.fillRect(-h, -h * 0.25, s, s * 0.7);
        ctx.beginPath();
        ctx.arc(0, -h * 0.4, s * 0.3, Math.PI, 0);
        ctx.fill();
        ctx.fillStyle = "#e6fbff";
        ctx.fillRect(-u * 0.6, -h * 0.75, u * 1.2, u * 1.2);
        break;
      case "port":
        ctx.fillRect(-h, -h * 0.05, s * 0.3, s * 0.65);
        ctx.fillRect(-h * 0.7, -h * 0.05, s * 0.85, u);
        ctx.fillStyle = "#eef4ff";
        ctx.beginPath();
        ctx.moveTo(h * 0.05, -h * 0.1);
        ctx.lineTo(h * 0.05, -h * 1.0);
        ctx.lineTo(h * 0.85, -h * 0.35);
        ctx.closePath();
        ctx.fill();
        break;
      case "base":
        ctx.beginPath();
        ctx.moveTo(0, -h);
        ctx.lineTo(h, h * 0.6);
        ctx.lineTo(-h, h * 0.6);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = "#243320";
        ctx.fillRect(-u * 0.6, -h * 0.05, u * 1.2, u * 1.2);
        break;
      case "bunker":
        ctx.beginPath();
        ctx.arc(0, h * 0.15, h * 0.95, Math.PI, 0);
        ctx.fill();
        ctx.fillStyle = "#333a44";
        ctx.fillRect(-u * 1.3, h * 0.1, u * 2.6, u);
        break;
      case "silo":
        ctx.beginPath();
        ctx.ellipse(0, h * 0.15, h * 0.9, h * 0.42, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#f0e6d0";
        ctx.beginPath();
        ctx.moveTo(-u, h * 0.15);
        ctx.lineTo(0, -h * 1.1);
        ctx.lineTo(u, h * 0.15);
        ctx.closePath();
        ctx.fill();
        break;
      case "aa":
        ctx.fillRect(-h, h * 0.15, s, u * 1.6);
        ctx.fillRect(-u * 0.7, -h * 0.4, u * 1.4, s * 0.6);
        ctx.fillStyle = "#f8f4ff";
        ctx.fillRect(-u * 1.3, -h * 0.5, u * 2.6, u);
        break;
      default:
        ctx.fillRect(-h * 0.55, -h * 0.55, s * 0.55, s * 0.55);
    }
    if (b.cd > 0) {
      ctx.fillStyle = "rgba(255,255,255,0.8)";
      ctx.fillRect(-h, h * 0.8, s, u * 0.7);
      ctx.fillStyle = "#ffb85c";
      ctx.fillRect(-h, h * 0.8, s * (1 - Math.min(1, b.cd / 26)), u * 0.7);
    } else if (b.level > 1) {
      ctx.fillStyle = "#ffd97a";
      for (let i = 0; i < b.level; i++) ctx.fillRect(-h + i * (u * 1.15), h * 0.75, u * 0.85, u * 0.85);
    }
    ctx.restore();
  }

  drawCapitals(ctx, zoom) {
    if (zoom < 0.9) return;
    const { game } = this;
    const w = this.world.w;
    for (const n of game.nations.values()) {
      if (!n.alive || n.capital < 0) continue;
      const x = ((n.capital % w) - this.cam.x) * zoom;
      const y = (((n.capital / w) | 0) - this.cam.y) * zoom;
      if (x < -40 || y < -40 || x > this.viewW + 40 || y > this.viewH + 40) continue;
      const size = Math.max(3.5, Math.min(9, zoom * 1.9));
      ctx.save();
      ctx.translate(x, y - size * 0.7);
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
    const want = Math.max(4, Math.round((involved ? 40 : 16) * share));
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
    const stepPx = Math.max(7, size * 2.15);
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
    const budget = zoom > 3 ? 40 : zoom > 2 ? 22 : 10;
    let drawn = 0;
    for (const n of list) {
      if (!n.alive) continue;
      if (drawn >= budget) break;
      const c = n.def || world.countries[n.id];
      // Threshold scales with the zoom: below it the name is smaller than its
      // own territory and would just overlap its neighbours.
      if (n.cells * zoom * zoom < 2400) continue;
      const x = (c.x - this.cam.x) * zoom;
      // Nation names are data, not copy: the map bundle carries both spellings.
      // Canvas text is invisible to the DOM translator, so this is the one
      // place that has to pick the field itself.
      const label = getLang() === "en" ? c.name || n.ar : n.ar || c.name;
      const y = (c.y - this.cam.y) * zoom;
      if (x < -60 || y < -30 || x > this.viewW + 60 || y > this.viewH + 30) continue;
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(8,10,16,0.75)";
      ctx.strokeText(label, x, y);
      ctx.fillStyle = n.isPlayer ? "#ffe9a8" : "rgba(255,255,255,0.9)";
      ctx.fillText(label, x, y);
      drawn++;
    }
    ctx.restore();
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
          if (n && n.alive) {
            const c = n.def.color;
            d[b] = c.r;
            d[b + 1] = c.g;
            d[b + 2] = c.b;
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
    if (camSame && ownSame) return;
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
    if (this.labels && this.cam.zoom > 1.5) this.drawLabels(b, this.cam.zoom);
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
    // Keep one frame alive even when the game loop is paused or between ticks:
    // the hover square has to be on screen the instant the pointer moves, not on
    // the next simulation frame. Cheap (drawImage of a ready base layer).
    this.requestFrame();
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

  drawDynamic(ctx, zoom) {
    const game = this.game;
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
    if (this.campaign) this.drawCampaignOverlay(ctx, zoom);
    this.drawAttacks(ctx, zoom);
    this.drawStrikes(ctx, zoom);
    if (this.brush && this.hoverCell >= 0) this.drawBrush(ctx, zoom);
  }
}
