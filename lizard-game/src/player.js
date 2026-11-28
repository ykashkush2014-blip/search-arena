// player.js — the chameleon avatar, its paint system, animation and movement
import * as THREE from '../vendor/three.module.min.js';
import { clamp, collideCircle } from './world.js';

const BASE_W = 256, BASE_H = 192;   // resolution of each body part's paint layer

class BodyPart {
  constructor(name, geometry, matOpts = {}) {
    this.name = name;
    this.canvas = document.createElement('canvas');
    this.canvas.width = BASE_W;
    this.canvas.height = BASE_H;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.paintedPx = 0;
    this.avg = new THREE.Color(1, 1, 1);
    this._dirty = false;
    this.resetToWhite();
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.wrapS = this.tex.wrapT = THREE.RepeatWrapping;
    this.material = new THREE.MeshStandardMaterial({
      map: this.tex,
      roughness: matOpts.roughness ?? 0.62,
      metalness: matOpts.metalness ?? 0.02,
    });
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.paintedPx = 0;
    this.avg = new THREE.Color(1, 1, 1);
    this._dirty = false;
  }

  resetToWhite() {
    this.ctx.fillStyle = '#ffffff';
    this.ctx.fillRect(0, 0, BASE_W, BASE_H);
    this.paintedPx = 0;
    this.avg.setRGB(1, 1, 1);
    this._dirty = true;
    if (this.tex) this.tex.needsUpdate = true;
  }

  _blob(u, v, color, r, alpha) {
    const x = u * BASE_W, y = (1 - v) * BASE_H;
    const ctx = this.ctx;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * 0.8, Math.random() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
    // wrap-around so seams disappear
    ctx.beginPath();
    ctx.ellipse(x - BASE_W, y, r, r * 0.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x + BASE_W, y, r, r * 0.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  paint(uv, colorHex, radiusPx) {
    // a spray of soft dabs around the hit point
    const r = radiusPx * (BASE_W / 128);
    this._blob(uv.x, uv.y, colorHex, r, 0.95);
    for (let i = 0; i < 7; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.random() * r * 0.85;
      this._blob(uv.x + Math.cos(a) * d / BASE_W, uv.y + Math.sin(a) * d / BASE_H,
        colorHex, r * (0.25 + Math.random() * 0.45), 0.78);
    }
    this._dirty = true;
    this.tex.needsUpdate = true;
  }

  fill(colorHex) {
    this.ctx.fillStyle = colorHex;
    this.ctx.fillRect(0, 0, BASE_W, BASE_H);
    this._dirty = true;
    this.tex.needsUpdate = true;
  }

  refreshStats() {
    if (!this._dirty) return;
    this._dirty = false;
    const d = this.ctx.getImageData(0, 0, BASE_W, BASE_H).data;
    let painted = 0, total = 0, r = 0, g = 0, b = 0;
    for (let i = 0; i < d.length; i += 4 * 4) { // sample every 4th pixel
      total++;
      const dr = 255 - d[i], dg = 255 - d[i + 1], db = 255 - d[i + 2];
      if (dr + dg + db > 18) {
        painted++;
        r += d[i]; g += d[i + 1]; b += d[i + 2];
      }
    }
    this.paintedPx = total ? painted / total : 0;
    if (painted > 0) this.avg.setRGB(r / painted / 255, g / painted / 255, b / painted / 255).convertSRGBToLinear();
    else this.avg.setRGB(1, 1, 1);
  }
}

export class Player {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.parts = [];
    this.pos = new THREE.Vector3(0, 0, 6.5);
    this.vel = new THREE.Vector3();
    this.yaw = Math.PI;
    this.vertVel = 0;
    this.onGround = true;
    this.crouch = 0;         // 0 upright → 1 flat
    this.crouchTarget = 0;
    this.walkPhase = 0;
    this.pose = 0;
    this.radius = 0.42;
    this.height = 1.55;
    this.sprayCooldown = 0;
    this.speed = 0;
    this._build();
    this.parts.forEach((p) => p.mesh.geometry.computeBoundingSphere());
    this._sync(0);
  }

  _part(name, geo, parent, pos, rot, opts) {
    const p = new BodyPart(name, geo, opts);
    p.mesh.position.copy(pos);
    if (rot) p.mesh.rotation.set(rot.x || 0, rot.y || 0, rot.z || 0);
    const holder = new THREE.Group();
    holder.add(p.mesh);
    parent.add(holder);
    p.holder = holder;
    p.mesh.userData.part = p;
    this.parts.push(p);
    return p;
  }

  _build() {
    const white = 0xffffff;
    this.rig = new THREE.Group();
    this.root.add(this.rig);

    this.hips = new THREE.Group();
    this.hips.position.y = 0.78;
    this.rig.add(this.hips);

    // pelvis
    this.pelvis = this._part('pelvis', new THREE.CapsuleGeometry(0.21, 0.16, 6, 12),
      this.hips, new THREE.Vector3(0, 0, 0));

    // spine + chest
    this.chest = new THREE.Group();
    this.chest.position.y = 0.12;
    this.hips.add(this.chest);
    this.torso = this._part('torso', new THREE.CapsuleGeometry(0.235, 0.34, 6, 14),
      this.chest, new THREE.Vector3(0, 0.26, 0));
    this.torso.mesh.scale.set(1, 1, 0.82);

    // neck + head
    this.headGroup = new THREE.Group();
    this.headGroup.position.y = 0.62;
    this.chest.add(this.headGroup);
    this.head = this._part('head', new THREE.SphereGeometry(0.2, 20, 16),
      this.headGroup, new THREE.Vector3(0, 0.1, 0));
    this.head.mesh.scale.set(1, 0.94, 1.02);

    // chameleon snout / muzzle
    this.snout = this._part('snout', new THREE.ConeGeometry(0.14, 0.22, 12),
      this.headGroup, new THREE.Vector3(0, 0.06, 0.19), { x: Math.PI / 2 });
    this.snout.mesh.scale.set(1, 1, 0.8);

    // big cartoon eyes
    this.eyeL = this._eye(-0.13, 0.14, 0.1);
    this.eyeR = this._eye(0.13, 0.14, 0.1);
    this.headGroup.add(this.eyeL, this.eyeR);

    // head crest
    this.crest = this._part('crest', new THREE.ConeGeometry(0.12, 0.26, 8),
      this.headGroup, new THREE.Vector3(0, 0.26, -0.02), { x: -0.25 });
    this.crest.mesh.scale.set(0.55, 1, 0.9);

    // ---- arms ----
    this.arms = {};
    for (const side of [-1, 1]) {
      const key = side < 0 ? 'L' : 'R';
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.27, 0.45, 0);
      this.chest.add(shoulder);
      const upper = this._part(`upperArm${key}`, new THREE.CapsuleGeometry(0.082, 0.2, 4, 10),
        shoulder, new THREE.Vector3(0, -0.15, 0));
      const elbow = new THREE.Group();
      elbow.position.y = -0.3;
      shoulder.add(elbow);
      const fore = this._part(`foreArm${key}`, new THREE.CapsuleGeometry(0.072, 0.19, 4, 10),
        elbow, new THREE.Vector3(0, -0.14, 0));
      const hand = this._part(`hand${key}`, new THREE.SphereGeometry(0.095, 10, 8),
        elbow, new THREE.Vector3(0, -0.31, 0));
      hand.mesh.scale.set(1, 0.8, 1.1);
      this.arms[key] = { shoulder, elbow, upper, fore, hand, side };
    }

    // ---- legs ----
    this.legs = {};
    for (const side of [-1, 1]) {
      const key = side < 0 ? 'L' : 'R';
      const hip = new THREE.Group();
      hip.position.set(side * 0.12, -0.04, 0);
      this.hips.add(hip);
      const thigh = this._part(`thigh${key}`, new THREE.CapsuleGeometry(0.1, 0.22, 4, 10),
        hip, new THREE.Vector3(0, -0.17, 0));
      const knee = new THREE.Group();
      knee.position.y = -0.36;
      hip.add(knee);
      const shin = this._part(`shin${key}`, new THREE.CapsuleGeometry(0.083, 0.2, 4, 10),
        knee, new THREE.Vector3(0, -0.15, 0));
      const foot = this._part(`foot${key}`, new THREE.BoxGeometry(0.16, 0.08, 0.28),
        knee, new THREE.Vector3(0, -0.31, 0.06));
      this.legs[key] = { hip, knee, thigh, shin, foot, side };
    }

    // ---- curly chameleon tail ----
    this.tail = [];
    let parent = this.hips;
    let y = -0.05, z = -0.2;
    for (let i = 0; i < 6; i++) {
      const seg = new THREE.Group();
      seg.position.set(0, y, z);
      parent.add(seg);
      const r = 0.075 - i * 0.009;
      const p = this._part(`tail${i}`, new THREE.CapsuleGeometry(r, 0.1, 4, 8),
        seg, new THREE.Vector3(0, 0, -0.09), { x: Math.PI / 2 });
      this.tail.push(seg);
      parent = seg;
      y = 0.0; z = -0.18;
    }
  }

  _eye(x, y, z) {
    const g = new THREE.Group();
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0xfaf6ee, roughness: 0.35 }));
    bulb.castShadow = true;
    g.add(bulb);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.038, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0x241f1c, roughness: 0.25 }));
    pupil.position.set(0, 0.01, 0.055);
    g.add(pupil);
    g.position.set(x, y, z);
    return g;
  }

  paintables() {
    return this.parts.map((p) => p.mesh);
  }

  partFromObject(obj) {
    let o = obj;
    while (o) {
      if (o.userData && o.userData.part) return o.userData.part;
      o = o.parent;
    }
    return null;
  }

  paintHit(hit, color, radiusUv) {
    const part = this.partFromObject(hit.object);
    if (!part || !hit.uv) return false;
    part.paint(hit.uv, color, radiusUv);
    return true;
  }

  /** paint from the studio's 2D body map into one or more named parts */
  paintZoneUV(names, color, u, v, radiusPx) {
    for (const p of this.parts) {
      if (!names.includes(p.name)) continue;
      p.paint({ x: u, y: v }, color, radiusPx);
    }
  }

  fillAll(colorHex) {
    for (const p of this.parts) p.fill(colorHex);
  }

  resetPaint() {
    this.parts.forEach((p) => p.resetToWhite());
  }

  coverage() {
    let total = 0, sum = 0;
    for (const p of this.parts) {
      p.refreshStats();
      // bigger parts count more
      const w = p.mesh.geometry.boundingSphere ? p.mesh.geometry.boundingSphere.radius : 0.2;
      const weight = Math.max(0.15, Math.min(1.4, w));
      total += weight;
      sum += p.paintedPx * weight;
    }
    return total ? sum / total : 0;
  }

  avgColorFor(namePrefix) {
    const c = new THREE.Color(0, 0, 0);
    let n = 0;
    for (const p of this.parts) {
      if (!p.name.startsWith(namePrefix)) continue;
      p.refreshStats();
      c.add(p.avg);
      n++;
    }
    if (!n) return new THREE.Color(1, 1, 1);
    return c.multiplyScalar(1 / n);
  }

  /** world-space sample points + their approximate painted colour, for the AI's eyes */
  samplePoints() {
    const h = this.bodyHeight();
    const s = h / this.height;             // squash everything when lying flat
    const p = this.pos;
    const pt = (x, y, z) => new THREE.Vector3(
      p.x + x * Math.cos(this.yaw) + z * Math.sin(this.yaw),
      p.y + y * s,
      p.z - x * Math.sin(this.yaw) + z * Math.cos(this.yaw)
    );
    return [
      { pos: pt(0, 1.36, 0), color: this.avgColorFor('head') },
      { pos: pt(0, 0.95, 0), color: this.avgColorFor('torso') },
      { pos: pt(0, 0.62, 0), color: this.avgColorFor('pelvis') },
      { pos: pt(-0.42, 0.55, 0), color: this.avgColorFor('handL') },
      { pos: pt(0.42, 0.55, 0), color: this.avgColorFor('handR') },
    ];
  }

  update(dt, input, colliders) {
    const speed = (input.crouched ? 1.8 : input.run ? 5.6 : 3.6);
    let mx = input.moveX, mz = input.moveZ;
    const len = Math.hypot(mx, mz);
    if (len > 1) { mx /= len; mz /= len; }

    // movement relative to camera yaw
    const sin = Math.sin(input.camYaw), cos = Math.cos(input.camYaw);
    const wx = mx * cos + mz * sin;
    const wz = -mx * sin + mz * cos;

    const accel = 26;
    this.vel.x += (wx * speed - this.vel.x) * Math.min(1, accel * dt);
    this.vel.z += (wz * speed - this.vel.z) * Math.min(1, accel * dt);

    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    collideCircle(this.pos, this.radius, colliders);

    // face movement direction
    if (len > 0.1) {
      const targetYaw = Math.atan2(wx, wz);
      let d = targetYaw - this.yaw;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      this.yaw += d * Math.min(1, 10 * dt);
    }

    // jump / gravity
    if (input.jump && this.onGround) {
      this.vertVel = 5.2;
      this.onGround = false;
    }
    this.vertVel -= 16 * dt;
    this.pos.y += this.vertVel * dt;
    if (this.pos.y <= 0) {
      this.pos.y = 0;
      this.vertVel = 0;
      this.onGround = true;
    }

    this.crouchTarget = input.crouched ? 1 : 0;
    this.crouch += (this.crouchTarget - this.crouch) * Math.min(1, 9 * dt);

    const hspeed = Math.hypot(this.vel.x, this.vel.z);
    this.walkPhase += dt * (2.6 + hspeed * 1.7);
    this.speed = hspeed;
    this._sync(dt, input);
  }

  _sync(dt, input = {}) {
    const p = this.pos;
    this.root.position.set(p.x, p.y, p.z);
    this.root.rotation.y = this.yaw;
    this.root.updateMatrixWorld(true);

    const c = this.crouch;
    const hs = this.speed || 0;
    const moving = Math.min(1, hs / 3.2);
    const phase = this.walkPhase;
    const swing = Math.sin(phase) * 0.72 * moving;
    const swing2 = Math.cos(phase * 2) * 0.08 * moving;
    const air = this.onGround ? 0 : 1;

    // body pose — lying flat tips the whole rig over and squashes it down
    this.rig.rotation.x = c * 1.32;
    this.rig.scale.set(1 + c * 0.10, 1 - c * 0.18, 1 + c * 0.06);
    this.rig.position.set(0, this.crouchLift(c), 0);
    this.hips.position.y = 0.78 - c * 0.34 + Math.abs(swing2) * 0.6;
    this.chest.rotation.x = c * 0.55 + moving * 0.06 + air * 0.05;
    this.headGroup.rotation.x = -c * 0.35 + Math.sin(phase * 0.6) * 0.03;

    const poseOffset = this.pose === 1 ? -2.1 : this.pose === 2 ? -1.0 : 0;
    const poseZ = this.pose === 1 ? 0.7 : 0;

    // legs
    for (const key of ['L', 'R']) {
      const l = this.legs[key];
      const s = key === 'L' ? swing : -swing;
      const lift = Math.max(0, Math.sin(key === 'L' ? phase : phase + Math.PI)) * moving;
      l.hip.rotation.x = s - c * 0.60 + air * 0.5;
      l.knee.rotation.x = -Math.max(0, -s) * 0.9 - c * 1.00 - lift * 0.4 - air * 0.7;
      l.hip.rotation.z = l.side * (0.04 + c * 0.14);
    }

    // arms
    for (const key of ['L', 'R']) {
      const a = this.arms[key];
      const s = key === 'L' ? -swing : swing;
      let base = poseOffset;
      a.shoulder.rotation.x = base + s * 0.75 + c * 0.35 + air * 0.9;
      a.shoulder.rotation.z = -a.side * (0.16 + c * 0.1 + (this.pose === 1 ? 0.55 : 0)) - a.side * poseZ;
      a.elbow.rotation.x = -0.25 - Math.max(0, s) * 0.5 - c * 0.5 - air * 0.5;
    }

    // tail waves gently, tightens when crouched
    for (let i = 0; i < this.tail.length; i++) {
      const t = this.tail[i];
      const wobble = Math.sin(performance.now() * 0.0022 + i * 0.7) * 0.09 * (1 - c * 0.7);
      t.rotation.y = wobble + (this.pose === 2 ? 0.12 : 0);
      t.rotation.x = 0.16 - c * 0.22 + Math.sin(performance.now() * 0.0015 + i) * 0.04;
    }

    // eyes look around a bit
    const t = performance.now() * 0.0004;
    this.eyeL.rotation.y = Math.sin(t * 2.1) * 0.25;
    this.eyeR.rotation.y = Math.sin(t * 2.1 + 0.4) * 0.25;
  }

  /** world-space eye/focus height for the camera */
  /** keeps the body resting exactly on the pavement through the whole crouch */
  crouchLift(c) {
    c = Math.min(1, Math.max(0, c));
    if (c < 0.12) return 0.17 * c;          // legs still carrying the body
    return 0.02 + 0.57 * c;                // body swinging down to the floor
  }

  /** 1.55 standing → ~0.6 lying flat, used by camera + AI */
  bodyHeight() {
    return this.height * (1 - 0.62 * this.crouch);
  }

  focusHeight() {
    return 1.05 - this.crouch * 0.4 + this.pos.y * 0.6;
  }
}
