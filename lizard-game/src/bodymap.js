// bodymap.js — 2D "paint your chameleon" panel for the studio.
// Every stroke is converted into a UV coordinate and written into the real
// body-part textures, so the 3D model updates live while you paint.
const W = 700, H = 525;

const ZONES = [
  { key: 'crest',  names: ['crest'], x: 350, y: 40,  rx: 26, ry: 20, label: 'crest' },
  { key: 'head',   names: ['head', 'snout'], x: 350, y: 96,  rx: 56, ry: 52, label: 'head' },
  { key: 'torso',  names: ['torso'],  x: 350, y: 200, rx: 76, ry: 74, label: 'body' },
  { key: 'pelvis', names: ['pelvis'], x: 350, y: 282, rx: 44, ry: 32, label: 'hips' },
  { key: 'armL',   names: ['upperArmL', 'foreArmL', 'handL'], x: 248, y: 218, rx: 25, ry: 64 },
  { key: 'armR',   names: ['upperArmR', 'foreArmR', 'handR'], x: 452, y: 218, rx: 25, ry: 64 },
  { key: 'legL',   names: ['thighL', 'shinL', 'footL'], x: 310, y: 356, rx: 28, ry: 76 },
  { key: 'legR',   names: ['thighR', 'shinR', 'footR'], x: 390, y: 356, rx: 28, ry: 76 },
  { key: 'tail',   names: ['tail0', 'tail1', 'tail2', 'tail3', 'tail4', 'tail5'],
    x: 350, y: 462, rx: 32, ry: 30, label: 'tail' },
];

export class BodyMap {
  constructor(container, player) {
    this.container = container;
    this.player = player;
    this.canvas = document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    container.innerHTML = '';
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.painting = false;
    this.hover = null;
    this.color = '#d9a06a';
    this.brush = 14;

    this.canvas.addEventListener('pointerdown', (e) => {
      this.canvas.setPointerCapture(e.pointerId);
      this.painting = true;
      this._paintAt(this._pt(e));
    });
    this.canvas.addEventListener('pointermove', (e) => {
      this.hover = this._pt(e);
      if (this.painting) this._paintAt(this.hover);
      this.draw();
    });
    this.canvas.addEventListener('pointerup', () => { this.painting = false; });
    this.canvas.addEventListener('pointerleave', () => { this.hover = null; this.draw(); });
    this.canvas.addEventListener('pointercancel', () => { this.painting = false; });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.draw();
  }

  _pt(e) {
    const r = this.canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * W,
      y: ((e.clientY - r.top) / r.height) * H,
    };
  }

  _zoneAt(x, y) {
    // smaller zones first so the crest / tail win over larger neighbours
    const sorted = [...ZONES].sort((a, b) => a.rx * a.ry - b.rx * b.ry);
    for (const z of sorted) {
      const dx = (x - z.x) / z.rx, dy = (y - z.y) / z.ry;
      if (dx * dx + dy * dy <= 1.0) return z;
    }
    return null;
  }

  _paintAt(p) {
    const z = this._zoneAt(p.x, p.y);
    if (!z) return;
    // canvas ellipse → texture UV (texture is drawn with v flipped)
    const u = 0.5 + (p.x - z.x) / (z.rx * 2);
    const v = 0.5 - (p.y - z.y) / (z.ry * 2);
    this.player.paintZoneUV(z.names, this.color, u, v, Math.max(4, this.brush * 0.7));
    this.draw();
  }

  _zoneAvatar(zone) {
    const parts = this.player.parts.filter((p) => zone.names.includes(p.name));
    if (!parts.length) return null;
    const src = parts[0].canvas;
    const tmp = document.createElement('canvas');
    tmp.width = src.width;
    tmp.height = src.height;
    const t = tmp.getContext('2d');
    t.fillStyle = '#ffffff';
    t.fillRect(0, 0, tmp.width, tmp.height);
    parts.forEach((part, i) => {
      t.globalAlpha = i === 0 ? 1 : 0.5;
      t.drawImage(part.canvas, 0, 0);
    });
    t.globalAlpha = 1;
    return tmp;
  }

  draw() {
    const ctx = this.ctx;
    const bg = ctx.createRadialGradient(W / 2, H * 0.4, 40, W / 2, H * 0.5, W * 0.75);
    bg.addColorStop(0, '#2c2635');
    bg.addColorStop(1, '#16131c');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // shadow
    ctx.save();
    ctx.globalAlpha = 0.4;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.ellipse(W / 2, H - 42, 108, 15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    for (const z of ZONES) {
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(z.x, z.y, z.rx, z.ry, 0, 0, Math.PI * 2);
      ctx.clip();
      const tex = this._zoneAvatar(z);
      // textures are stored with v=1 at the top of the canvas, exactly how
      // the part textures are sampled, so no extra flip is needed here
      if (tex) ctx.drawImage(tex, z.x - z.rx, z.y - z.ry, z.rx * 2, z.ry * 2);
      const sh = ctx.createRadialGradient(
        z.x - z.rx * 0.3, z.y - z.ry * 0.4, 3, z.x, z.y, Math.max(z.rx, z.ry) * 1.2
      );
      sh.addColorStop(0, 'rgba(255,255,255,0.18)');
      sh.addColorStop(0.6, 'rgba(255,255,255,0)');
      sh.addColorStop(1, 'rgba(0,0,0,0.4)');
      ctx.fillStyle = sh;
      ctx.fillRect(z.x - z.rx, z.y - z.ry, z.rx * 2, z.ry * 2);
      ctx.restore();

      ctx.beginPath();
      ctx.ellipse(z.x, z.y, z.rx, z.ry, 0, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.15)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // eyes + mouth are details, not paintable
    for (const sx of [-1, 1]) {
      const ex = W / 2 + sx * 27, ey = 100;
      ctx.fillStyle = '#faf6ee';
      ctx.beginPath(); ctx.arc(ex, ey, 16, 0, 7); ctx.fill();
      ctx.fillStyle = '#241f1c';
      ctx.beginPath(); ctx.arc(ex + sx * 3, ey + 2, 7, 0, 7); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.95)';
      ctx.beginPath(); ctx.arc(ex + sx * 3 - 2.5, ey - 1.5, 2.2, 0, 7); ctx.fill();
    }
    ctx.strokeStyle = 'rgba(60,45,40,.45)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(W / 2, 128, 20, 0.4, Math.PI - 0.4);
    ctx.stroke();

    ctx.fillStyle = 'rgba(255,255,255,.26)';
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('CLICK + DRAG TO PAINT YOUR BODY', 16, 24);

    if (this.hover && this._zoneAt(this.hover.x, this.hover.y)) {
      ctx.beginPath();
      ctx.arc(this.hover.x, this.hover.y, Math.max(4, this.brush * 0.7), 0, 7);
      ctx.strokeStyle = 'rgba(255,255,255,.9)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = this.color;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  setColor(hex) { this.color = hex; }
  setBrush(v) { this.brush = v; }
  redraw() { this.draw(); }
  zoneByKey(key) { return ZONES.find((z) => z.key === key); }
}

export { ZONES as BODY_ZONES };
