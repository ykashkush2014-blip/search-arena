// ai.js — the Seekers: vision cone, camouflage scoring, pathfinding, states
import * as THREE from '../vendor/three.module.min.js';
import { sampleSurfaceColor, clamp, rand, collideCircle } from './world.js';

const _v = new THREE.Vector3();
const _c1 = new THREE.Color();
const _c2 = new THREE.Color();

export const SEEKER_STATES = ['patrol', 'investigate', 'chase', 'stunned'];

export class Seeker {
  constructor(scene, world, opts = {}) {
    this.scene = scene;
    this.world = world;
    this.pos = new THREE.Vector3(opts.x || 0, 0, opts.z || 0);
    this.yaw = rand(0, Math.PI * 2);
    this.speedWalk = 2.1;
    this.speedChase = 5.0;
    this.viewRange = 13.5;
    this.viewHalfAngle = THREE.MathUtils.degToRad(33);
    this.state = 'patrol';
    this.alert = 0;
    this.targetPos = null;
    this.path = [];
    this.pathIdx = 0;
    this.thinkTimer = 0;
    this.stunTimer = 0;
    this.investigateTimer = 0;
    this.animPhase = rand(0, 10);
    this.radius = 0.45;
    this.catchRadius = 1.35;
    this.lastSeen = 0;
    this.lostTimer = 0;
    this.hitCount = 0;
    this.detectRate = 0.85;
    this._build();
    this._setState('patrol');
    this.goPatrol();
  }

  _build() {
    const g = new THREE.Group();
    this.group = g;

    // floating tripod body
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x3a4450, roughness: 0.45, metalness: 0.55 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xe7d9b8, roughness: 0.5, metalness: 0.2 });
    const lensMat = new THREE.MeshStandardMaterial({
      color: 0xffc861, emissive: 0xffae37, emissiveIntensity: 2.0, roughness: 0.2,
    });

    this.base = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.42, 0.3, 8), bodyMat);
    this.base.position.y = 0.16;
    g.add(this.base);

    this.mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.85, 8), bodyMat);
    this.mast.position.y = 0.72;
    g.add(this.mast);

    this.torso = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.28, 0.55, 8), bodyMat);
    this.torso.position.y = 1.35;
    g.add(this.torso);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.05, 8, 20), trimMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 1.12;
    g.add(ring);

    // big rotating eye head
    this.head = new THREE.Group();
    this.head.position.y = 1.82;
    g.add(this.head);
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.36, 18, 14), trimMat);
    skull.scale.set(1, 0.9, 1);
    this.head.add(skull);
    const lensRing = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.1, 14), bodyMat);
    lensRing.rotation.x = Math.PI / 2;
    lensRing.position.z = 0.3;
    this.head.add(lensRing);
    this.lens = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 12), lensMat);
    this.lens.position.z = 0.36;
    this.lens.scale.set(1, 1, 0.6);
    this.head.add(this.lens);

    // antenna
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.35, 4), bodyMat);
    ant.position.y = 0.44;
    this.head.add(ant);
    this.antennaTip = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6),
      new THREE.MeshStandardMaterial({ color: 0xff4d4d, emissive: 0xff3333, emissiveIntensity: 2.4 }));
    this.antennaTip.position.y = 0.63;
    this.head.add(this.antennaTip);

    // shoulder searchlight
    const can = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, 0.28, 10), bodyMat);
    can.rotation.x = Math.PI / 2;
    can.position.set(0.32, 1.5, 0.12);
    g.add(can);
    const glow = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), lensMat);
    glow.position.set(0.32, 1.5, 0.27);
    g.add(glow);
    this.light = new THREE.PointLight(0xffc46b, 0.9, 7, 2);
    this.light.position.set(0.32, 1.5, 0.3);
    g.add(this.light);

    // legs / hover pucks
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.4, 6), bodyMat);
      leg.position.set(Math.cos(a) * 0.26, 0.2, Math.sin(a) * 0.26);
      leg.rotation.z = Math.cos(a) * 0.3;
      leg.rotation.x = -Math.sin(a) * 0.3;
      g.add(leg);
    }

    g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });

    // vision cone on the floor
    const segA = Math.PI / 2 - this.viewHalfAngle, segB = Math.PI / 2 + this.viewHalfAngle;
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.absarc(0, 0, this.viewRange * 0.95, segA, segB, false);
    shape.lineTo(0, 0);
    const geo = new THREE.ShapeGeometry(shape, 24);
    this.coneMat = new THREE.MeshBasicMaterial({
      color: 0xffcf5a, transparent: true, opacity: 0.10, depthWrite: false,
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    });
    this.cone = new THREE.Mesh(geo, this.coneMat);
    this.cone.rotation.x = Math.PI / 2;   // shape's +Y becomes the seeker's forward (+Z)
    this.cone.position.y = 0.05;
    g.add(this.cone);

    // exclamation mark sprite
    this.markCanvas = document.createElement('canvas');
    this.markCanvas.width = this.markCanvas.height = 128;
    const mctx = this.markCanvas.getContext('2d');
    mctx.fillStyle = '#ff5a4d';
    mctx.font = 'bold 108px system-ui, sans-serif';
    mctx.textAlign = 'center';
    mctx.textBaseline = 'middle';
    mctx.fillText('!', 64, 66);
    const markTex = new THREE.CanvasTexture(this.markCanvas);
    this.mark = new THREE.Sprite(new THREE.SpriteMaterial({ map: markTex, transparent: true, opacity: 0 }));
    this.mark.scale.set(0.8, 0.8, 1);
    this.mark.position.y = 2.7;
    g.add(this.mark);

    this.scene.add(g);
    this._pos = new THREE.Vector3();
    this._sightOrigin = new THREE.Vector3();
  }

  _setState(s) {
    if (this.state !== s) this.hitCount = 0;
    this.state = s;
    const col = s === 'chase' ? 0xff6b5a : s === 'investigate' ? 0xffb347 : s === 'stunned' ? 0x7fd4ff : 0xffcf5a;
    this.coneMat.color.setHex(col);
    this.antennaTip.material.emissive.setHex(col);
    this.lens.material.emissive.setHex(col);
  }

  goPatrol() {
    const p = this.world.nav.randomOpen({ x: this.pos.x, z: this.pos.z, r: 8 });
    this.setDestination(p.x, p.z);
    this.state = 'patrol';
  }

  setDestination(x, z) {
    this.path = this.world.nav.findPath(this.pos.x, this.pos.z, x, z);
    this.pathIdx = 0;
    this.destX = x;
    this.destZ = z;
  }

  stun(byUser = false) {
    this.stunTimer = byUser ? 3.2 : 3.6;
    this._setState('stunned');
    this.path = [];
    this.alert = 0;
  }

  hear(position, strength = 1) {
    if (this.state === 'chase' || this.state === 'stunned') return;
    if (Math.hypot(position.x - this.pos.x, position.z - this.pos.z) < 12 * strength) {
      this._setState('investigate');
      this.investigateTimer = 6;
      this.setDestination(position.x, position.z);
    }
  }

  /* ---------------- perception ---------------- */

  _los(eyePos, targetPos, playerMeshes) {
    const dir = _v.copy(targetPos).sub(eyePos);
    const dist = dir.length();
    dir.normalize();
    this.ray = this.ray || new THREE.Raycaster();

    // 1) can we reach the player at all? (walls & props block it)
    this.ray.set(eyePos, dir);
    this.ray.far = dist;
    const bgHits = this.ray.intersectObjects(this.world.occluders, false);
    if (bgHits.length && bgHits[0].distance < dist - 0.25) return false;

    // 2) and is a piece of the chameleon actually there?
    this.ray.set(eyePos, dir);
    this.ray.far = dist + 0.6;
    const hits = this.ray.intersectObjects(playerMeshes, false);
    return hits.length > 0 && hits[0].distance <= dist + 0.6;
  }

  _backgroundColor(eyePos, targetPos) {
    const dir = _v.copy(targetPos).sub(eyePos).normalize();
    const ray = (this.bgRay = this.bgRay || new THREE.Raycaster());
    ray.set(targetPos.clone().addScaledVector(dir, 0.25), dir);
    ray.far = 40;
    const hits = ray.intersectObjects(this.world.occluders, false);
    if (hits.length) return sampleSurfaceColor(hits[0], _c1);
    return _c1.setRGB(0.62, 0.6, 0.55);
  }

  /** returns exposure 0..1 for a sample point */
  exposureTo(player, point, camMoving) {
    const eye = this._sightOrigin.set(this.pos.x, 1.8, this.pos.z);
    const toP = _v.copy(point.pos).sub(eye);
    const dist = toP.length();
    if (dist > this.viewRange) return 0;

    // FOV check using seeker facing
    const forward = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const flat = new THREE.Vector3(point.pos.x - this.pos.x, 0, point.pos.z - this.pos.z);
    const dflat = flat.length() || 1;
    const angle = Math.acos(clamp(flat.dot(forward) / dflat, -1, 1));
    if (angle > this.viewHalfAngle + 0.06) return 0;

    if (!this._los(eye, point.pos, player.paintables())) return 0;

    const bg = _c2.copy(this._backgroundColor(eye, point.pos));
    const body = _c1.copy(point.color);
    const dr = bg.r - body.r, dg = bg.g - body.g, db = bg.b - body.b;
    const contrast = Math.sqrt((dr * dr + dg * dg + db * db) / 3);
    const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    const lumDiff = Math.abs(lum(bg) - lum(body));

    // colour + brightness mismatch = how visible you are against that surface
    let vis = clamp(contrast * 1.9 + lumDiff * 0.45, 0, 1);
    vis *= 0.35 + 0.65 * (1 - dist / this.viewRange);       // close = clearer
    vis *= 1 - 0.22 * (angle / this.viewHalfAngle);         // centre of the cone
    vis *= 1 - 0.35 * player.crouch;                        // lying flat is safer
    if (camMoving) vis = Math.min(1, vis * 1.2 + 0.06);     // moving betrays you
    if (this.state === 'chase') vis = Math.max(vis, 0.5);
    return clamp(vis, 0, 1);
  }

  perceive(dt, player, moving) {
    if (this.state === 'stunned') return 0;
    let maxVis = 0;
    let visiblePoint = null;
    for (const p of player.samplePoints()) {
      const v = this.exposureTo(player, p, moving);
      if (v > maxVis) { maxVis = v; visiblePoint = p; }
    }

    if (maxVis > 0.10) {
      this.alert += (maxVis - 0.08) * this.detectRate * dt * 2.6;
      this.lastSeen = 0;
      this.lastKnown = { x: player.pos.x, z: player.pos.z };
      if (this.state !== 'chase') {
        // look toward the player
        const target = Math.atan2(player.pos.x - this.pos.x, player.pos.z - this.pos.z);
        this.yaw = angleLerp(this.yaw, target, Math.min(1, dt * 2.2));
      }
      if (this.alert >= 1 && this.state !== 'chase') {
        this._setState('chase');
        this.setDestination(player.pos.x, player.pos.z);
      }
    } else {
      this.alert = Math.max(0, this.alert - dt * 0.55);
      this.lastSeen += dt;
    }

    if (this.state === 'chase') {
      this.lostTimer = maxVis > 0.05 ? 0 : this.lostTimer + dt;
      if (this.lostTimer > 6) {
        this._setState('investigate');
        this.investigateTimer = 5;
        if (this.lastKnown) this.setDestination(this.lastKnown.x, this.lastKnown.z);
      } else if (maxVis > 0.05 && this.lastKnown) {
        // update chase target roughly twice a second
        this.retargetTimer = (this.retargetTimer || 0) - dt;
        if (this.retargetTimer <= 0) {
          this.retargetTimer = 0.5;
          this.setDestination(this.lastKnown.x, this.lastKnown.z);
        }
      }
    }
    return maxVis;
  }

  /* ---------------- movement ---------------- */

  update(dt, player, colliders, movingPlayer) {
    this.animPhase += dt;

    if (this.state === 'stunned') {
      this.stunTimer -= dt;
      this.mark.material.opacity = this.stunTimer > 0 ? 0.9 : 0;
      this.group.rotation.z = Math.sin(this.animPhase * 22) * 0.12;
      if (this.stunTimer <= 0) {
        this.group.rotation.z = 0;
        this._setState('investigate');
        this.investigateTimer = 4;
        if (this.lastKnown) this.setDestination(this.lastKnown.x, this.lastKnown.z);
        else this.goPatrol();
      }
      this._apply();
      return 0;
    }

    this.group.rotation.z *= 0.9;
    const vis = this.perceive(dt, player, movingPlayer);
    this.mark.material.opacity = this.alert > 0.25 ? Math.min(1, this.alert * 1.4) : 0;
    this.mark.scale.setScalar(0.7 + Math.sin(this.animPhase * 8) * 0.05 + this.alert * 0.35);

    // state machine
    if (this.state === 'patrol') {
      this.thinkTimer -= dt;
      if (this.thinkTimer <= 0) {
        this.thinkTimer = rand(1.5, 3.5);
        // occasionally glance around
        if (Math.random() > 0.72) this.yaw += rand(-1.1, 1.1);
      }
      if (this.path.length) {
        this.moveAlongPath(dt, this.speedWalk);
      } else if (this._atDest(0.9)) {
        // idle sweep with the head
        this.yaw += Math.sin(this.animPhase * 0.8) * dt * 0.9;
        this.thinkTimer -= dt;
        if (this.thinkTimer <= 0) { this.thinkTimer = rand(0.4, 1.2); this.goPatrol(); }
      } else {
        this.goPatrol();
      }
    } else if (this.state === 'investigate') {
      this.investigateTimer -= dt;
      if (this.path.length) this.moveAlongPath(dt, this.speedWalk * 1.35);
      else this.yaw += dt * 1.1;
      if (this.investigateTimer <= 0) {
        this.alert = 0;
        this._setState('patrol');
        this.thinkTimer = 0;
        this.goPatrol();
      }
    } else if (this.state === 'chase') {
      this.moveAlongPath(dt, this.speedChase);
    }

    this._apply();

    // caught check
    const pd = Math.hypot(player.pos.x - this.pos.x, player.pos.z - this.pos.z);
    const sameHeight = Math.abs(player.pos.y) < 1.2;
    if (this.state === 'chase' && pd < this.catchRadius && sameHeight) return 1;
    return 0;
  }

  _atDest(tol = 0.8) {
    return Math.hypot(this.pos.x - (this.destX ?? 0), this.pos.z - (this.destZ ?? 0)) < tol;
  }

  moveAlongPath(dt, speed) {
    if (!this.path || this.pathIdx >= this.path.length) { this.path = []; return; }
    const wp = this.path[this.pathIdx];
    let dx = wp.x - this.pos.x, dz = wp.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.35) {
      this.pathIdx++;
      if (this.pathIdx >= this.path.length) this.path = [];
      return;
    }
    dx /= d; dz /= d;
    this.pos.x += dx * speed * dt;
    this.pos.z += dz * speed * dt;
    collideCircle(this.pos, this.radius, this.world.colliders);
    const targetYaw = Math.atan2(dx, dz);
    this.yaw = angleLerp(this.yaw, targetYaw, Math.min(1, dt * 6));
  }

  _apply() {
    this.pos.y = 0;
    this.group.position.set(this.pos.x, 0, this.pos.z);
    this.group.rotation.y = this.yaw;
    this.head.rotation.y = Math.sin(this.animPhase * 0.9) * 0.18;
    this.light.intensity = 0.8 + Math.sin(this.animPhase * 3) * 0.15;
  }
}

export function angleLerp(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
