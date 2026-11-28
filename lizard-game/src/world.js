// world.js — procedural pastel town: buildings, props, colliders, navigation grid
import * as THREE from '../vendor/three.module.min.js';

export const HALF = 31;                 // town half-extent
const CELL = 1.0;                       // nav grid cell size

export const rand = (a, b) => a + Math.random() * (b - a);
export const randInt = (a, b) => Math.floor(rand(a, b + 1));
export const choice = (arr) => arr[(Math.random() * arr.length) | 0];
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/* ------------------------------------------------------------------ */
/* canvas helpers                                                      */
/* ------------------------------------------------------------------ */

export function createCanvas(w, h, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return { canvas, ctx, tex };
}

const pixelCache = new WeakMap();
export function invalidatePixels(canvas) { pixelCache.delete(canvas); }
export function canvasPixels(canvas) {
  let d = pixelCache.get(canvas);
  if (!d) {
    try {
      d = canvas.getContext('2d', { willReadFrequently: true })
        .getImageData(0, 0, canvas.width, canvas.height);
    } catch (e) {
      d = null;
    }
    pixelCache.set(canvas, d);
  }
  return d;
}

const wrap01 = (v) => v - Math.floor(v);

/** Read the real surface colour under a raycast hit (texture pixel or material colour). */
export function sampleSurfaceColor(hit, target = new THREE.Color()) {
  const mat = Array.isArray(hit.object.material)
    ? hit.object.material[hit.face ? hit.face.materialIndex || 0 : 0]
    : hit.object.material;
  const map = mat && mat.map;
  if (map && map.image && hit.uv) {
    const data = canvasPixels(map.image);
    if (data) {
      const u = wrap01(hit.uv.x * (map.repeat ? map.repeat.x : 1) + (map.offset ? map.offset.x : 0));
      const v = wrap01(hit.uv.y * (map.repeat ? map.repeat.y : 1) + (map.offset ? map.offset.y : 0));
      const x = clamp(Math.floor(u * data.width), 0, data.width - 1);
      const y = clamp(Math.floor((1 - v) * data.height), 0, data.height - 1);
      const i = (y * data.width + x) * 4;
      target.setRGB(data.data[i] / 255, data.data[i + 1] / 255, data.data[i + 2] / 255);
      target.convertSRGBToLinear();
      return target;
    }
  }
  if (mat && mat.color) return target.copy(mat.color);
  return target.setRGB(0.5, 0.5, 0.5);
}

/* ------------------------------------------------------------------ */
/* texture library                                                     */
/* ------------------------------------------------------------------ */

function noisyFill(ctx, w, h, base, amount = 16, count = 900) {
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < count; i++) {
    const a = Math.random() * 0.10 + 0.02;
    const light = Math.random() > 0.5;
    ctx.fillStyle = light ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`;
    const s = Math.random() * amount + 1;
    ctx.fillRect(Math.random() * w, Math.random() * h, s, s);
  }
}

export function makeFacadeTexture(pal) {
  return createCanvas(256, 256, (ctx, w, h) => {
    noisyFill(ctx, w, h, pal.base, 12, 1400);
    // plaster blotches
    for (let i = 0; i < 12; i++) {
      ctx.globalAlpha = 0.10;
      ctx.fillStyle = Math.random() > 0.5 ? pal.trim : pal.accent;
      ctx.beginPath();
      ctx.ellipse(Math.random() * w, Math.random() * h, rand(10, 50), rand(8, 34), rand(0, 3), 0, 7);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    const style = randInt(0, 3);
    if (style === 1) { // horizontal plaster bands
      ctx.globalAlpha = 0.22;
      ctx.fillStyle = pal.accent;
      for (let y = 20; y < h; y += 34) ctx.fillRect(0, y, w, 7);
      ctx.globalAlpha = 1;
    } else if (style === 2) { // stone blocks
      ctx.strokeStyle = 'rgba(0,0,0,0.10)';
      ctx.lineWidth = 2;
      for (let y = 0; y < h; y += 26) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
        for (let x = (y / 26) % 2 ? 0 : 26; x < w; x += 52) {
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 26); ctx.stroke();
        }
      }
    }

    // ---- window ----
    const wx = 58, wy = 54, ww = 140, wh = 132;
    // sill + surround
    ctx.fillStyle = pal.trim;
    ctx.fillRect(wx - 12, wy - 12, ww + 24, wh + 26);
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.fillRect(wx - 12, wy + wh + 8, ww + 24, 8);
    // glass
    const g = ctx.createLinearGradient(wx, wy, wx + ww, wy + wh);
    g.addColorStop(0, '#5c7385');
    g.addColorStop(0.45, '#334652');
    g.addColorStop(1, '#8fb0bf');
    ctx.fillStyle = g;
    ctx.fillRect(wx, wy, ww, wh);
    // reflection
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(wx + 12, wy + wh);
    ctx.lineTo(wx + ww * 0.75, wy);
    ctx.lineTo(wx + ww, wy);
    ctx.lineTo(wx + ww * 0.42, wy + wh);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
    // mullions
    ctx.fillStyle = pal.trim;
    ctx.fillRect(wx + ww / 2 - 4, wy, 8, wh);
    ctx.fillRect(wx, wy + wh / 2 - 4, ww, 8);
    // shutters
    const sw = 34;
    for (const sx of [wx - 12 - sw, wx + ww + 12]) {
      ctx.fillStyle = pal.accent;
      ctx.fillRect(sx, wy - 6, sw, wh + 20);
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      for (let y = wy - 2; y < wy + wh + 12; y += 9) ctx.fillRect(sx + 3, y, sw - 6, 3);
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(sx, wy - 6, 3, wh + 20);
    }
    // window box with flowers on some
    if (Math.random() > 0.45) {
      ctx.fillStyle = '#7c5a41';
      ctx.fillRect(wx - 6, wy + wh + 6, ww + 12, 16);
      for (let i = 0; i < 26; i++) {
        ctx.fillStyle = choice(['#e2554f', '#e8a33c', '#dd6fa0', '#f1e2a8', '#7fb069']);
        const r = rand(3, 7);
        ctx.beginPath();
        ctx.arc(wx - 4 + Math.random() * (ww + 8), wy + wh + 8 + rand(-6, 2), r, 0, 7);
        ctx.fill();
      }
    }
    // grime at the bottom
    const grime = ctx.createLinearGradient(0, h * 0.75, 0, h);
    grime.addColorStop(0, 'rgba(0,0,0,0)');
    grime.addColorStop(1, 'rgba(40,30,20,0.22)');
    ctx.fillStyle = grime;
    ctx.fillRect(0, h * 0.75, w, h * 0.25);
  });
}

export function makeCobbleTexture() {
  return createCanvas(256, 256, (ctx, w, h) => {
    noisyFill(ctx, w, h, '#a99b86', 10, 1600);
    const rows = 8, cols = 7;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = c * (w / cols) + ((r % 2) * (w / cols)) / 2;
        const y = r * (h / rows);
        ctx.fillStyle = `hsl(${rand(28, 40)}, ${rand(8, 20)}%, ${rand(48, 68)}%)`;
        ctx.beginPath();
        ctx.roundRect(x + 2, y + 2, w / cols - 5, h / rows - 5, 7);
        ctx.fill();
        ctx.strokeStyle = 'rgba(50,40,30,0.18)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
  });
}

export function makeMosaicTexture() {
  return createCanvas(256, 256, (ctx, w, h) => {
    const cols = ['#e3d6c2', '#cfd9c4', '#e8c7bb', '#c8d3e0', '#e8dcae'];
    const n = 4, s = w / n;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      ctx.fillStyle = cols[(x + y) % cols.length];
      ctx.fillRect(x * s, y * s, s, s);
      ctx.strokeStyle = 'rgba(80,70,60,0.25)';
      ctx.strokeRect(x * s, y * s, s, s);
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      ctx.beginPath();
      ctx.arc(x * s + s / 2, y * s + s / 2, s * 0.18, 0, 7);
      ctx.fill();
    }
  });
}

export function makeWoodTexture(base = '#8a6440') {
  return createCanvas(128, 128, (ctx, w, h) => {
    noisyFill(ctx, w, h, base, 8, 400);
    ctx.strokeStyle = 'rgba(40,24,12,0.35)';
    for (let y = 0; y < h; y += 16) {
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      ctx.lineWidth = 1;
      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        ctx.moveTo(0, y + rand(2, 14));
        ctx.bezierCurveTo(w * 0.3, y + rand(0, 16), w * 0.7, y + rand(0, 16), w, y + rand(2, 14));
        ctx.stroke();
      }
    }
  });
}

export function makeStripeTexture(a, b, vertical = true) {
  return createCanvas(128, 128, (ctx, w, h) => {
    ctx.fillStyle = a; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = b;
    const n = 8, s = (vertical ? w : h) / n;
    for (let i = 0; i < n; i += 2) {
      if (vertical) ctx.fillRect(i * s, 0, s, h);
      else ctx.fillRect(0, i * s, w, s);
    }
    ctx.globalAlpha = 0.08;
    for (let i = 0; i < 200; i++) {
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    }
  });
}

export function makePaintingTexture() {
  return createCanvas(128, 160, (ctx, w, h) => {
    // gold frame
    ctx.fillStyle = '#c9a24a';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#efd585';
    ctx.fillRect(4, 4, w - 8, h - 8);
    ctx.fillStyle = '#8d6b2a';
    ctx.fillRect(12, 12, w - 24, h - 24);
    // canvas art
    const art = ctx.createLinearGradient(0, 12, 0, h - 12);
    const skyA = choice(['#8fb8c9', '#d9a88a', '#b9c9a0', '#a9a2c9']);
    art.addColorStop(0, skyA);
    art.addColorStop(1, choice(['#e7dcc0', '#f0e0c8', '#dfe8cd']));
    ctx.fillStyle = art;
    ctx.fillRect(14, 14, w - 28, h - 28);
    // hills
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = `hsl(${rand(80, 150)}, ${rand(18, 40)}%, ${rand(30, 55)}%)`;
      ctx.beginPath();
      ctx.moveTo(14, h - 20 - i * 8);
      ctx.quadraticCurveTo(w * rand(0.3, 0.6), rand(20, 70), w - 14, h - 30 - i * 6);
      ctx.lineTo(w - 14, h - 14);
      ctx.lineTo(14, h - 14);
      ctx.closePath();
      ctx.fill();
    }
    // sun / moon
    ctx.fillStyle = choice(['#f2d07a', '#f7f0dd', '#e08a5a']);
    ctx.beginPath();
    ctx.arc(rand(30, w - 30), rand(30, 60), rand(7, 12), 0, 7);
    ctx.fill();
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = '#2a2a2a';
    ctx.fillRect(14, h - 30, w - 28, 16);
    ctx.globalAlpha = 1;
  });
}

/* ------------------------------------------------------------------ */
/* nav grid                                                            */
/* ------------------------------------------------------------------ */

export class NavGrid {
  constructor(half, cell, colliders) {
    this.half = half;
    this.cell = cell;
    this.size = Math.ceil((half * 2) / cell);
    this.blocked = new Uint8Array(this.size * this.size);
    this.colliders = colliders;
    this.rebuild();
  }

  rebuild() {
    const { size, cell, half } = this;
    for (let gz = 0; gz < size; gz++) {
      for (let gx = 0; gx < size; gx++) {
        const x = -half + (gx + 0.5) * cell;
        const z = -half + (gz + 0.5) * cell;
        let blocked = Math.abs(x) > half - 1.2 || Math.abs(z) > half - 1.2;
        if (!blocked) {
          for (const c of this.colliders) {
            if (c.type === 'box') {
              if (x > c.minX - 0.5 && x < c.maxX + 0.5 && z > c.minZ - 0.5 && z < c.maxZ + 0.5) { blocked = true; break; }
            } else {
              const dx = x - c.x, dz = z - c.z;
              const r = c.r + 0.5;
              if (dx * dx + dz * dz < r * r) { blocked = true; break; }
            }
          }
        }
        this.blocked[gz * size + gx] = blocked ? 1 : 0;
      }
    }
  }

  idx(gx, gz) { return gz * this.size + gx; }
  toCell(x, z) {
    return {
      gx: clamp(Math.floor((x + this.half) / this.cell), 0, this.size - 1),
      gz: clamp(Math.floor((z + this.half) / this.cell), 0, this.size - 1),
    };
  }
  toWorld(gx, gz) {
    return { x: -this.half + (gx + 0.5) * this.cell, z: -this.half + (gz + 0.5) * this.cell };
  }
  isOpen(gx, gz) {
    if (gx < 0 || gz < 0 || gx >= this.size || gz >= this.size) return false;
    return this.blocked[this.idx(gx, gz)] === 0;
  }
  nearestOpen(x, z) {
    let { gx, gz } = this.toCell(x, z);
    if (this.isOpen(gx, gz)) return this.toWorld(gx, gz);
    for (let r = 1; r < 14; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          if (this.isOpen(gx + dx, gz + dz)) return this.toWorld(gx + dx, gz + dz);
        }
      }
    }
    return { x: 0, z: 0 };
  }
  randomOpen(minDistFrom) {
    for (let tries = 0; tries < 400; tries++) {
      const gx = randInt(1, this.size - 2);
      const gz = randInt(1, this.size - 2);
      if (!this.isOpen(gx, gz)) continue;
      const p = this.toWorld(gx, gz);
      if (minDistFrom && Math.hypot(p.x - minDistFrom.x, p.z - minDistFrom.z) < minDistFrom.r) continue;
      return p;
    }
    return this.toWorld(1, 1);
  }

  /* A* — returns world-space waypoints (excluding start) */
  findPath(sx, sz, tx, tz) {
    const start = this.toCell(sx, sz);
    let goal = this.toCell(tx, tz);
    if (!this.isOpen(goal.gx, goal.gz)) {
      const p = this.nearestOpen(tx, tz);
      goal = this.toCell(p.x, p.z);
    }
    if (!this.isOpen(start.gx, start.gz)) {
      const p = this.nearestOpen(sx, sz);
      start.gx = this.toCell(p.x, p.z).gx;
      start.gz = this.toCell(p.x, p.z).gz;
    }
    const N = this.size * this.size;
    const gScore = new Float32Array(N).fill(Infinity);
    const came = new Int32Array(N).fill(-1);
    const closed = new Uint8Array(N);
    const startI = this.idx(start.gx, start.gz);
    const goalI = this.idx(goal.gx, goal.gz);
    if (startI === goalI) return [];
    const open = [startI];
    gScore[startI] = 0;
    const h = (i) => {
      const gx = i % this.size, gz = (i / this.size) | 0;
      const dx = Math.abs(gx - goal.gx), dz = Math.abs(gz - goal.gz);
      return (dx + dz) + (Math.SQRT2 - 2) * Math.min(dx, dz);
    };
    const f = new Map([[startI, h(startI)]]);
    let guard = 0;
    while (open.length && guard++ < 20000) {
      // pop lowest f
      let bi = 0, bf = Infinity;
      for (let i = 0; i < open.length; i++) {
        const v = f.get(open[i]) ?? Infinity;
        if (v < bf) { bf = v; bi = i; }
      }
      const cur = open.splice(bi, 1)[0];
      if (cur === goalI) {
        const path = [];
        let c = cur;
        while (c !== -1 && c !== startI) {
          const gx = c % this.size, gz = (c / this.size) | 0;
          path.push(this.toWorld(gx, gz));
          c = came[c];
        }
        path.reverse();
        return path;
      }
      closed[cur] = 1;
      const cgx = cur % this.size, cgz = (cur / this.size) | 0;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue;
          const nx = cgx + dx, nz = cgz + dz;
          if (!this.isOpen(nx, nz)) continue;
          if (dx && dz && (!this.isOpen(cgx + dx, cgz) || !this.isOpen(cgx, cgz + dz))) continue; // no corner cut
          const ni = this.idx(nx, nz);
          if (closed[ni]) continue;
          const step = dx && dz ? Math.SQRT2 : 1;
          const ng = gScore[cur] + step;
          if (ng < gScore[ni] - 1e-6) {
            gScore[ni] = ng;
            came[ni] = cur;
            f.set(ni, ng + h(ni));
            if (!open.includes(ni)) open.push(ni);
          }
        }
      }
    }
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* the town                                                            */
/* ------------------------------------------------------------------ */

const FACADE_PALETTES = [
  { base: '#d98a63', accent: '#9d4f39', trim: '#f6e6cd' },
  { base: '#e2c88b', accent: '#a07c3f', trim: '#fff6e2' },
  { base: '#a8c3b2', accent: '#5c7f70', trim: '#eef7ef' },
  { base: '#c9a9c4', accent: '#83617f', trim: '#fbf1fa' },
  { base: '#e9b3a0', accent: '#b06a55', trim: '#fff1ea' },
  { base: '#9fb6cf', accent: '#5a7290', trim: '#eef3fa' },
  { base: '#d7b8a1', accent: '#946a50', trim: '#f8ebdd' },
  { base: '#b8c07a', accent: '#77803f', trim: '#f4f6e2' },
  { base: '#e8d8b6', accent: '#b9a06a', trim: '#fffdf3' },
];

export class World {
  constructor(scene) {
    this.scene = scene;
    this.colliders = [];
    this.occluders = [];      // meshes that block sight
    this.buildings = [];
    this.spawn = new THREE.Vector3(0, 0, 6.5);
    this.tex = this._makeLibrary();
    this._buildGround();
    this._buildBoundary();
    this._buildBlocks();
    this._buildPlaza();
    this._scatterProps();
    this.nav = new NavGrid(HALF, CELL, this.colliders);
    this._registerOccluders();
  }

  _makeLibrary() {
    const wood = makeWoodTexture('#8a6440');
    const woodDark = makeWoodTexture('#5f4430');
    const cobble = makeCobbleTexture();
    const mosaic = makeMosaicTexture();
    return {
      wood, woodDark, cobble, mosaic,
      awnings: [
        makeStripeTexture('#e57373', '#fdf6ec'),
        makeStripeTexture('#5f9ea0', '#fdf6ec'),
        makeStripeTexture('#e8b64c', '#f7f1e4'),
        makeStripeTexture('#8e7cc3', '#fbf6ee'),
        makeStripeTexture('#7fb069', '#f6f1e3'),
      ],
      cloths: [
        makeStripeTexture('#d94f5c', '#f4e7d3'),
        makeStripeTexture('#4f7d94', '#eef1e8'),
        makeStripeTexture('#e0a03c', '#f6efe0'),
        makeStripeTexture('#6b8f52', '#f2f2e4'),
        makeStripeTexture('#9a6bb0', '#f6eff4'),
      ],
      metal: createCanvas(64, 64, (ctx, w, h) => {
        noisyFill(ctx, w, h, '#8d9296', 8, 200);
        ctx.strokeStyle = 'rgba(255,255,255,0.15)';
        for (let i = 0; i < 30; i++) ctx.strokeRect(Math.random() * w, Math.random() * h, 6, 2);
      }),
    };
  }

  _mat(texInfo, repeatX = 1, repeatY = 1, opts = {}) {
    const map = texInfo.tex.clone();
    map.needsUpdate = true;
    map.repeat.set(repeatX, repeatY);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    return new THREE.MeshStandardMaterial({
      map, roughness: opts.roughness ?? 0.92, metalness: opts.metalness ?? 0.0,
      color: opts.color ?? 0xffffff, emissive: opts.emissive ?? 0x000000,
      emissiveIntensity: opts.emissiveIntensity ?? 1, side: opts.side ?? THREE.FrontSide,
      transparent: !!opts.transparent, opacity: opts.opacity ?? 1,
    });
  }

  _solid(mesh, collider) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    this.occluders.push(mesh);
    if (collider) this.colliders.push(collider);
    return mesh;
  }

  _buildGround() {
    const groundTex = this.tex.cobble.tex.clone();
    groundTex.needsUpdate = true;
    groundTex.repeat.set(16, 16);
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(HALF * 2.4, HALF * 2.4),
      new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);
    this.ground = ground;

    // soft colour patches on the pavement (paint bait)
    const patchCols = ['#c98b6b', '#8fae94', '#b7a2c4', '#d9c08a', '#8fa9bd'];
    for (let i = 0; i < 26; i++) {
      const m = new THREE.Mesh(
        new THREE.CircleGeometry(rand(1.2, 3.4), 18),
        new THREE.MeshStandardMaterial({ color: new THREE.Color(choice(patchCols)), roughness: 1, transparent: true, opacity: 0.55 })
      );
      m.rotation.x = -Math.PI / 2;
      m.position.set(rand(-HALF + 3, HALF - 3), 0.012, rand(-HALF + 3, HALF - 3));
      m.receiveShadow = true;
      this.scene.add(m);
    }
  }

  _buildBoundary() {
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xb2a58e, roughness: 1 });
    const h = 2.6, th = 1.2;
    const specs = [
      [0, -HALF, HALF * 2, th], [0, HALF, HALF * 2, th],
      [-HALF, 0, th, HALF * 2], [HALF, 0, th, HALF * 2],
    ];
    for (const [x, z, w, d] of specs) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
      m.position.set(x, h / 2, z);
      this._solid(m, { type: 'box', minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 });
    }
    // stone caps
    const capMat = new THREE.MeshStandardMaterial({ color: 0x9c907c, roughness: 1 });
    for (const [x, z, w, d] of specs) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.25, d + 0.3), capMat);
      m.position.set(x, h + 0.1, z);
      m.castShadow = true;
      this.scene.add(m);
    }
  }

  addBuilding(x, z, w, d, h, pal) {
    const facade = makeFacadeTexture(pal);
    const repX = Math.max(1, Math.round(w / 3.6));
    const repY = Math.max(1, Math.round(h / 3.4));
    const map = facade.tex.clone();
    map.needsUpdate = true;
    map.repeat.set(repX, repY);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;

    // same canvas on all faces but with the right repeat for the depth faces
    const matX = new THREE.MeshStandardMaterial({ map, roughness: 0.93 });
    const mapZ = facade.tex.clone();
    mapZ.needsUpdate = true;
    mapZ.repeat.set(Math.max(1, Math.round(d / 3.6)), repY);
    const matZ = new THREE.MeshStandardMaterial({ map: mapZ, roughness: 0.93 });
    const matRoof = new THREE.MeshStandardMaterial({ color: 0x8a5c4b, roughness: 0.95 });

    // BoxGeometry face order: +x, -x, +y, -y, +z, -z
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [matX, matX, matRoof, matRoof, matZ, matZ]);
    mesh.position.set(x, h / 2, z);
    this._solid(mesh, { type: 'box', minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 });

    // roof
    const roof = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.7, 0.5, d + 0.7),
      new THREE.MeshStandardMaterial({ color: pal.accent, roughness: 0.9 })
    );
    roof.position.set(x, h + 0.22, z);
    roof.castShadow = true;
    roof.receiveShadow = true;
    this.scene.add(roof);

    // little roof details
    if (Math.random() > 0.4) {
      const tank = new THREE.Mesh(
        new THREE.CylinderGeometry(0.55, 0.55, 1.3, 12),
        new THREE.MeshStandardMaterial({ color: choice([0x8c6b4a, 0x6f7f8c, 0xa0553f]), roughness: 0.85 })
      );
      tank.position.set(x + rand(-w / 3, w / 3), h + 1.1, z + rand(-d / 3, d / 3));
      tank.castShadow = true;
      this.scene.add(tank);
    }
    const b = { x, z, w, d, h, pal };
    this.buildings.push(b);
    return b;
  }

  _buildBlocks() {
    const centers = [];
    for (const bx of [-20, 0, 20]) for (const bz of [-20, 0, 20]) {
      if (bx === 0 && bz === 0) continue;
      centers.push([bx, bz]);
    }
    for (const [cx, cz] of centers) {
      const pal = choice(FACADE_PALETTES);
      const pal2 = choice(FACADE_PALETTES);
      const splitX = Math.random() > 0.5;
      const bh = rand(5.2, 9.4);
      const bh2 = rand(4.6, 8.2);
      if (splitX) {
        this.addBuilding(cx - 2.7, cz, 5.0, rand(8.4, 10.2), bh, pal);
        this.addBuilding(cx + 2.7, cz, 5.0, rand(7.2, 10.2), bh2, pal2);
      } else {
        this.addBuilding(cx, cz - 2.7, rand(8.4, 10.2), 5.0, bh, pal);
        this.addBuilding(cx, cz + 2.7, rand(7.2, 10.2), 5.0, bh2, pal2);
      }
    }

    // wall decorations on some buildings — posters, lamps, awnings
    for (const b of this.buildings) {
      if (Math.random() > 0.55) this.addPoster(b);
      if (Math.random() > 0.5) this.addWallLamp(b);
    }
  }

  _faceSpot(b, height) {
    const side = randInt(0, 3);
    switch (side) {
      case 0: return { x: b.x + b.w / 2 + 0.08, z: b.z + rand(-b.d / 3, b.d / 3), rotY: Math.PI / 2, y: height };
      case 1: return { x: b.x - b.w / 2 - 0.08, z: b.z + rand(-b.d / 3, b.d / 3), rotY: -Math.PI / 2, y: height };
      case 2: return { x: b.x + rand(-b.w / 3, b.w / 3), z: b.z + b.d / 2 + 0.08, rotY: 0, y: height };
      default: return { x: b.x + rand(-b.w / 3, b.w / 3), z: b.z - b.d / 2 - 0.08, rotY: Math.PI, y: height };
    }
  }

  addPoster(b) {
    const spot = this._faceSpot(b, rand(1.9, Math.max(2.2, b.h - 1.4)));
    const art = makePaintingTexture();
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(1.24, 1.54, 0.06),
      new THREE.MeshStandardMaterial({ color: 0xb8912f, roughness: 0.5, metalness: 0.4 })
    );
    frame.position.set(spot.x, spot.y, spot.z);
    frame.rotation.y = spot.rotY;
    frame.castShadow = true;
    this.scene.add(frame);
    const canvas = new THREE.Mesh(
      new THREE.PlaneGeometry(1.14, 1.44),
      new THREE.MeshStandardMaterial({ map: art.tex, roughness: 0.75 })
    );
    canvas.position.set(spot.x, spot.y, spot.z);
    canvas.rotation.y = spot.rotY;
    canvas.translateZ(0.045);
    canvas.castShadow = false;
    canvas.receiveShadow = true;
    this.scene.add(canvas);
    this.occluders.push(frame);
  }

  addWallLamp(b) {
    const spot = this._faceSpot(b, rand(2.4, 3.4));
    const g = new THREE.Group();
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.5, 6),
      new THREE.MeshStandardMaterial({ color: 0x2f2b28, roughness: 0.6, metalness: 0.5 }));
    arm.rotation.x = Math.PI / 2;
    arm.position.set(0, 0.28, 0.25);
    g.add(arm);
    const shade = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.24, 8),
      new THREE.MeshStandardMaterial({ color: 0x33302c, roughness: 0.6, metalness: 0.4 }));
    shade.position.set(0, 0.2, 0.5);
    g.add(shade);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0xfff1c4, emissive: 0xffd98a, emissiveIntensity: 1.8 }));
    bulb.position.set(0, 0.1, 0.5);
    g.add(bulb);
    g.position.set(spot.x, spot.y, spot.z);
    g.rotation.y = spot.rotY;
    g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    this.scene.add(g);
  }

  _buildPlaza() {
    const plaza = new THREE.Mesh(
      new THREE.CircleGeometry(8.4, 48),
      (() => {
        const map = this.tex.mosaic.tex.clone();
        map.needsUpdate = true;
        map.repeat.set(5, 5);
        return new THREE.MeshStandardMaterial({ map, roughness: 0.85 });
      })()
    );
    plaza.rotation.x = -Math.PI / 2;
    plaza.position.y = 0.015;
    plaza.receiveShadow = true;
    this.scene.add(plaza);

    // fountain
    const stone = new THREE.MeshStandardMaterial({ color: 0xcfc2a8, roughness: 0.85 });
    const basin = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.25, 0.7, 28), stone);
    basin.position.set(0, 0.35, 0);
    this._solid(basin, { type: 'circle', x: 0, z: 0, r: 2.25 });
    const water = new THREE.Mesh(new THREE.CylinderGeometry(1.95, 1.95, 0.06, 28),
      new THREE.MeshStandardMaterial({ color: 0x6fb3c9, roughness: 0.18, metalness: 0.35, transparent: true, opacity: 0.9 }));
    water.position.set(0, 0.68, 0);
    this.scene.add(water);
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.5, 1.8, 16), stone);
    column.position.set(0, 1.5, 0);
    column.castShadow = true;
    this.scene.add(column);
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.4, 0.35, 16), stone);
    bowl.position.set(0, 2.3, 0);
    bowl.castShadow = true;
    this.scene.add(bowl);

    // benches around the plaza
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      this.addBench(Math.cos(a) * 5.4, Math.sin(a) * 5.4, -a + Math.PI / 2);
    }
  }

  addCrate(x, z, s = 1, col = null) {
    const mat = this._mat(this.tex.wood, 1, 1, { color: col ?? 0xffffff });
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.9 * s, 0.9 * s, 0.9 * s), mat);
    m.position.set(x, 0.45 * s, z);
    m.rotation.y = rand(0, Math.PI);
    this._solid(m, { type: 'circle', x, z, r: 0.55 * s });
    if (Math.random() > 0.5) {
      const m2 = new THREE.Mesh(new THREE.BoxGeometry(0.7 * s, 0.7 * s, 0.7 * s), mat);
      m2.position.set(x + rand(-0.1, 0.1), 0.9 * s + 0.35 * s, z + rand(-0.1, 0.1));
      m2.rotation.y = rand(0, Math.PI);
      m2.castShadow = true;
      this.scene.add(m2);
    }
  }

  addBarrel(x, z, col = null) {
    const m = new THREE.Mesh(
      new THREE.CylinderGeometry(0.38, 0.34, 0.95, 14),
      new THREE.MeshStandardMaterial({ color: col ?? choice([0x8a5a3b, 0x6d7f6a, 0xa06a4a]), roughness: 0.85 })
    );
    m.position.set(x, 0.48, z);
    this._solid(m, { type: 'circle', x, z, r: 0.42 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.37, 0.035, 6, 16),
      new THREE.MeshStandardMaterial({ color: 0x4c4a45, metalness: 0.7, roughness: 0.5 }));
    ring.rotation.x = Math.PI / 2;
    ring.position.set(x, 0.72, z);
    this.scene.add(ring);
  }

  addPlanter(x, z, s = 1) {
    const c = new THREE.Group();
    const pot = new THREE.Mesh(new THREE.BoxGeometry(0.85 * s, 0.7 * s, 0.85 * s),
      new THREE.MeshStandardMaterial({ color: choice([0xb9714f, 0xcbb79a, 0x9d6b52]), roughness: 0.95 }));
    pot.position.y = 0.35 * s;
    c.add(pot);
    for (let i = 0; i < 7; i++) {
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(rand(0.22, 0.4) * s, 8, 6),
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(choice(['#5f8f52', '#739e5c', '#4c7a45', '#8fae63'])),
          roughness: 0.9, flatShading: true,
        }));
      leaf.position.set(rand(-0.32, 0.32) * s, (0.75 + Math.random() * 0.45) * s, rand(-0.32, 0.32) * s);
      leaf.castShadow = true;
      c.add(leaf);
    }
    if (Math.random() > 0.4) {
      for (let i = 0; i < 5; i++) {
        const fl = new THREE.Mesh(new THREE.SphereGeometry(0.08 * s, 6, 5),
          new THREE.MeshStandardMaterial({ color: choice([0xe2554f, 0xf0c04a, 0xdd6fa0]), roughness: 0.8 }));
        fl.position.set(rand(-0.35, 0.35) * s, rand(0.9, 1.25) * s, rand(-0.35, 0.35) * s);
        c.add(fl);
      }
    }
    c.position.set(x, 0, z);
    c.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    this.scene.add(c);
    this.colliders.push({ type: 'circle', x, z, r: 0.55 * s });
    this.occluders.push(pot);
  }

  addBench(x, z, rotY = 0) {
    const g = new THREE.Group();
    const woodMat = this._mat(this.tex.wood, 1, 1);
    const seat = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.14, 0.62), woodMat);
    seat.position.y = 0.48;
    g.add(seat);
    const back = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.5, 0.12), woodMat);
    back.position.set(0, 0.82, -0.26);
    g.add(back);
    const legMat = new THREE.MeshStandardMaterial({ color: 0x3d3a36, roughness: 0.7, metalness: 0.4 });
    for (const sx of [-0.8, 0.8]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.48, 0.5), legMat);
      leg.position.set(sx, 0.24, 0);
      g.add(leg);
    }
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    this.scene.add(g);
    this.colliders.push({ type: 'circle', x, z, r: 1.05 });
    this.occluders.push(seat, back);
  }

  addLamp(x, z) {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, 4.2, 8),
      new THREE.MeshStandardMaterial({ color: 0x35322f, roughness: 0.6, metalness: 0.5 }));
    pole.position.y = 2.1;
    pole.castShadow = true;
    g.add(pole);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.26, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0xfff2c8, emissive: 0xffd88a, emissiveIntensity: 2.2 }));
    head.position.y = 4.3;
    g.add(head);
    g.position.set(x, 0, z);
    this.scene.add(g);
    this.colliders.push({ type: 'circle', x, z, r: 0.28 });
    this.occluders.push(pole);
    return g;
  }

  addStall(x, z, rotY = 0) {
    const g = new THREE.Group();
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x6c5b46, roughness: 0.9 });
    for (const [px, pz] of [[-1.1, -0.7], [1.1, -0.7], [-1.1, 0.7], [1.1, 0.7]]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.4, 6), poleMat);
      p.position.set(px, 1.2, pz);
      p.castShadow = true;
      g.add(p);
    }
    const counter = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.9, 1.5), this._mat(this.tex.wood, 1.5, 1));
    counter.position.y = 0.45;
    counter.castShadow = true;
    counter.receiveShadow = true;
    g.add(counter);
    const awning = new THREE.Mesh(
      new THREE.BoxGeometry(2.9, 0.08, 2.0),
      this._mat(choice(this.tex.awnings), 2, 2)
    );
    awning.position.y = 2.45;
    awning.castShadow = true;
    g.add(awning);
    // produce on the counter
    for (let i = 0; i < 9; i++) {
      const fruit = new THREE.Mesh(new THREE.SphereGeometry(rand(0.1, 0.17), 8, 6),
        new THREE.MeshStandardMaterial({ color: choice([0xd2452f, 0xe8a33c, 0x7fb069, 0xb45fb3]), roughness: 0.7 }));
      fruit.position.set(rand(-1.0, 1.0), 0.98, rand(-0.55, 0.55));
      fruit.castShadow = true;
      g.add(fruit);
    }
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    this.scene.add(g);
    this.colliders.push({ type: 'box', minX: x - 1.3, maxX: x + 1.3, minZ: z - 0.9, maxZ: z + 0.9 });
    this.occluders.push(counter, awning);
  }

  addLaundry(x, z, rotY = 0) {
    const g = new THREE.Group();
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x6b5b4a, roughness: 0.9 });
    for (const px of [-2.2, 2.2]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.0, 6), poleMat);
      p.position.set(px, 1.5, 0);
      p.castShadow = true;
      g.add(p);
    }
    const line = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 4.4, 4),
      new THREE.MeshStandardMaterial({ color: 0xe8e2d4, roughness: 1 }));
    line.rotation.z = Math.PI / 2;
    line.position.y = 2.85;
    g.add(line);
    for (let i = 0; i < 5; i++) {
      const h = rand(0.55, 1.05), w = rand(0.5, 0.8);
      const cloth = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        this._mat(choice(this.tex.cloths), 1, 1, { side: THREE.DoubleSide, roughness: 1 })
      );
      cloth.position.set(-1.8 + i * 0.9, 2.85 - h / 2 - 0.02, rand(-0.02, 0.02));
      cloth.rotation.y = rand(-0.06, 0.06);
      cloth.castShadow = true;
      g.add(cloth);
    }
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    this.scene.add(g);
    this.colliders.push({ type: 'box', minX: x - 2.2, maxX: x + 2.2, minZ: z - 0.2, maxZ: z + 0.2 });
    this.occluders.push(line);
  }

  addSofa(x, z, rotY = 0) {
    const g = new THREE.Group();
    const baseCol = choice([0x9c5b4f, 0x53707a, 0x7a6a95, 0x8a8352]);
    const body = new THREE.MeshStandardMaterial({ color: baseCol, roughness: 0.95 });
    const cushionCols = [0xd9a15c, 0x8fb2a3, 0xcf7f8a, 0xd6c78f];
    const seat = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.4, 0.95), body);
    seat.position.y = 0.45; seat.castShadow = true; seat.receiveShadow = true;
    g.add(seat);
    const back = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.75, 0.28), body);
    back.position.set(0, 0.95, -0.35); back.castShadow = true;
    g.add(back);
    for (const sx of [-0.95, 0.95]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.55, 0.95), body);
      arm.position.set(sx, 0.7, 0); arm.castShadow = true;
      g.add(arm);
    }
    for (let i = 0; i < 2; i++) {
      const c = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.14, 0.8),
        new THREE.MeshStandardMaterial({ color: choice(cushionCols), roughness: 1 }));
      c.position.set(-0.5 + i * 1.0, 0.72, 0.02);
      g.add(c);
    }
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    this.scene.add(g);
    this.colliders.push({ type: 'box', minX: x - 1.2, maxX: x + 1.2, minZ: z - 0.6, maxZ: z + 0.6 });
    this.occluders.push(seat, back);
  }

  addTileStack(x, z) {
    const g = new THREE.Group();
    const cols = [0xd9c6a5, 0x9db4a0, 0xc98f7a, 0x8fa4bb, 0xd3b26a];
    for (let i = 0; i < randInt(3, 6); i++) {
      const t = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.1, 0.9),
        new THREE.MeshStandardMaterial({ color: choice(cols), roughness: 0.7 }));
      t.position.set(rand(-0.12, 0.12), 0.06 + i * 0.11, rand(-0.12, 0.12));
      t.rotation.y = rand(-0.08, 0.08);
      t.castShadow = true; t.receiveShadow = true;
      g.add(t);
    }
    g.position.set(x, 0, z);
    this.scene.add(g);
    this.colliders.push({ type: 'circle', x, z, r: 0.6 });
    g.children.forEach((c) => this.occluders.push(c));
  }

  addCone(x, z) {
    const g = new THREE.Group();
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.7, 10),
      new THREE.MeshStandardMaterial({ color: 0xd8542f, roughness: 0.7 }));
    cone.position.y = 0.35;
    cone.castShadow = true;
    g.add(cone);
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.42),
      new THREE.MeshStandardMaterial({ color: 0xb84522, roughness: 0.8 }));
    base.position.y = 0.025;
    g.add(base);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.19, 0.11, 10),
      new THREE.MeshStandardMaterial({ color: 0xf2ece0, roughness: 0.8 }));
    band.position.y = 0.35;
    g.add(band);
    g.position.set(x, 0, z);
    this.scene.add(g);
    this.colliders.push({ type: 'circle', x, z, r: 0.24 });
    this.occluders.push(cone);
  }

  addRug(x, z, rotY = 0) {
    const texInfo = createCanvas(128, 128, (ctx, w, h) => {
      const c1 = choice(['#a34a3f', '#3f6b7a', '#6b5a8a', '#7a6a3a']);
      ctx.fillStyle = '#e8dcc4'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = c1; ctx.fillRect(6, 6, w - 12, h - 12);
      ctx.strokeStyle = '#e8dcc4'; ctx.lineWidth = 3;
      ctx.strokeRect(16, 16, w - 32, h - 32);
      ctx.fillStyle = '#e8dcc4';
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, 10 + i * 9, 0, 7);
        ctx.stroke();
      }
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.7),
      new THREE.MeshStandardMaterial({ map: texInfo.tex, roughness: 1 }));
    m.rotation.set(-Math.PI / 2, 0, rotY);
    m.position.set(x, 0.02, z);
    m.receiveShadow = true;
    this.scene.add(m);
    this.occluders.push(m);
  }

  addBush(x, z, s = 1) {
    const g = new THREE.Group();
    for (let i = 0; i < 4; i++) {
      const b = new THREE.Mesh(new THREE.SphereGeometry(rand(0.35, 0.55) * s, 8, 6),
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(choice(['#4f7a45', '#5f8f52', '#42673a'])),
          roughness: 0.95, flatShading: true,
        }));
      b.position.set(rand(-0.4, 0.4) * s, rand(0.3, 0.55) * s, rand(-0.4, 0.4) * s);
      b.castShadow = true; b.receiveShadow = true;
      g.add(b);
    }
    g.position.set(x, 0, z);
    this.scene.add(g);
    this.colliders.push({ type: 'circle', x, z, r: 0.6 * s });
    g.children.forEach((c) => this.occluders.push(c));
  }

  _freeSpot(r = 1.4, tries = 40) {
    for (let i = 0; i < tries; i++) {
      const p = this.nav ? this.nav.randomOpen() : { x: rand(-HALF + 4, HALF - 4), z: rand(-HALF + 4, HALF - 4) };
      if (Math.hypot(p.x, p.z) < 3.5) continue;
      let ok = true;
      for (const c of this.colliders) {
        if (c.type === 'box') {
          if (p.x > c.minX - r && p.x < c.maxX + r && p.z > c.minZ - r && p.z < c.maxZ + r) { ok = false; break; }
        } else {
          if (Math.hypot(p.x - c.x, p.z - c.z) < c.r + r) { ok = false; break; }
        }
      }
      if (ok) return p;
    }
    return null;
  }

  _scatterProps() {
    const kinds = ['crate', 'barrel', 'planter', 'stall', 'laundry', 'sofa', 'tiles', 'cone', 'rug', 'bush', 'bench', 'lamp'];
    const counts = {
      crate: 10, barrel: 9, planter: 12, stall: 4, laundry: 5, sofa: 5,
      tiles: 7, cone: 6, rug: 7, bush: 10, bench: 5, lamp: 8,
    };
    for (const kind of kinds) {
      for (let i = 0; i < counts[kind]; i++) {
        const p = this._freeSpot(kind === 'laundry' ? 2.6 : 1.6);
        if (!p) continue;
        switch (kind) {
          case 'crate': this.addCrate(p.x, p.z, rand(0.8, 1.35)); break;
          case 'barrel': this.addBarrel(p.x, p.z); break;
          case 'planter': this.addPlanter(p.x, p.z, rand(0.8, 1.2)); break;
          case 'stall': this.addStall(p.x, p.z, rand(0, Math.PI * 2)); break;
          case 'laundry': this.addLaundry(p.x, p.z, rand(0, Math.PI * 2)); break;
          case 'sofa': this.addSofa(p.x, p.z, rand(0, Math.PI * 2)); break;
          case 'tiles': this.addTileStack(p.x, p.z); break;
          case 'cone': this.addCone(p.x, p.z); break;
          case 'rug': this.addRug(p.x, p.z, rand(0, Math.PI * 2)); break;
          case 'bush': this.addBush(p.x, p.z, rand(0.8, 1.3)); break;
          case 'bench': this.addBench(p.x, p.z, rand(0, Math.PI * 2)); break;
          case 'lamp': this.addLamp(p.x, p.z); break;
        }
      }
    }
    // a cluster of colourful umbrellas near the plaza edge
    for (let i = 0; i < 3; i++) {
      const a = i * 2.1 + 0.6;
      const x = Math.cos(a) * 7.2, z = Math.sin(a) * 7.2;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.3, 6),
        new THREE.MeshStandardMaterial({ color: 0x6b5b4a, roughness: 0.9 }));
      pole.position.set(x, 1.15, z);
      pole.castShadow = true;
      this.scene.add(pole);
      const canopy = new THREE.Mesh(new THREE.ConeGeometry(1.25, 0.55, 10),
        new THREE.MeshStandardMaterial({ color: choice([0xd98a63, 0x7fa3a0, 0xc9a9c4, 0xe2c88b]), roughness: 0.9 }));
      canopy.position.set(x, 2.55, z);
      canopy.castShadow = true;
      this.scene.add(canopy);
      this.colliders.push({ type: 'circle', x, z, r: 0.25 });
      this.occluders.push(canopy);
    }
  }

  _registerOccluders() {
    // dedupe
    this.occluders = Array.from(new Set(this.occluders));
    this.occluders = this.occluders.filter((o) => o && o.isMesh);
  }
}

/* ------------------------------------------------------------------ */
/* blend meter: how well does the painted body match its surroundings?  */
/* ------------------------------------------------------------------ */

const _blendRay = new THREE.Raycaster();
const _blendDir = new THREE.Vector3();
const _blendCol = new THREE.Color();

export function blendScore(world, pos, bodyColor) {
  const origin = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const col = new THREE.Color();
  let best = 0;
  let hits = 0;
  const RAYS = 14;
  for (let i = 0; i < RAYS; i++) {
    const a = (i / RAYS) * Math.PI * 2;
    const y = 0.35 + (i % 3) * 0.55;
    origin.set(pos.x, pos.y + y, pos.z);
    dir.set(Math.sin(a), 0, Math.cos(a));
    _blendRay.set(origin, dir);
    _blendRay.far = 10;
    const h = _blendRay.intersectObjects(world.occluders, false);
    if (!h.length) continue;
    hits++;
    sampleSurfaceColor(h[0], col);
    const dr = col.r - bodyColor.r;
    const dg = col.g - bodyColor.g;
    const db = col.b - bodyColor.b;
    const contrast = Math.sqrt((dr * dr + dg * dg + db * db) / 3);
    const match = Math.max(0, 1 - contrast * 2.2);
    const near = 1 - 0.35 * Math.min(1, h[0].distance / 10);
    best = Math.max(best, match * near);
  }
  // nothing around you at all → you're a white blob in the middle of the street
  if (hits < 3) return Math.min(best, 0.18);
  return Math.min(1, best);
}

/* ------------------------------------------------------------------ */
/* collision helpers                                                   */
/* ------------------------------------------------------------------ */

export function collideCircle(pos, radius, colliders) {
  for (let pass = 0; pass < 2; pass++) {
    for (const c of colliders) {
      if (c.type === 'box') {
        const cx = clamp(pos.x, c.minX, c.maxX);
        const cz = clamp(pos.z, c.minZ, c.maxZ);
        let dx = pos.x - cx, dz = pos.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 < radius * radius) {
          if (d2 > 1e-7) {
            const d = Math.sqrt(d2);
            pos.x = cx + (dx / d) * radius;
            pos.z = cz + (dz / d) * radius;
          } else {
            // centre inside the box: push along the nearest face
            const left = Math.abs(pos.x - c.minX), right = Math.abs(c.maxX - pos.x);
            const back = Math.abs(pos.z - c.minZ), front = Math.abs(c.maxZ - pos.z);
            const m = Math.min(left, right, back, front);
            if (m === left) pos.x = c.minX - radius;
            else if (m === right) pos.x = c.maxX + radius;
            else if (m === back) pos.z = c.minZ - radius;
            else pos.z = c.maxZ + radius;
          }
        }
      } else {
        const dx = pos.x - c.x, dz = pos.z - c.z;
        const d = Math.hypot(dx, dz);
        const rr = radius + c.r;
        if (d < rr) {
          if (d > 1e-6) {
            pos.x = c.x + (dx / d) * rr;
            pos.z = c.z + (dz / d) * rr;
          } else {
            pos.x = c.x + rr;
          }
        }
      }
    }
  }
  const lim = HALF - 1.4;
  pos.x = clamp(pos.x, -lim, lim);
  pos.z = clamp(pos.z, -lim, lim);
}
