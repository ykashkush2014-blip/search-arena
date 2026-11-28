// main.js — game loop, input, UI wiring
import * as THREE from '../vendor/three.module.min.js';
import { World, sampleSurfaceColor, blendScore, HALF, choice, clamp } from './world.js';
import { Player } from './player.js';
import { Seeker } from './ai.js';
import { Sfx } from './audio.js';
import { BodyMap } from './bodymap.js';

/* ------------------------------------------------------------------ */
/* renderer / scene                                                    */
/* ------------------------------------------------------------------ */

const canvas = document.getElementById('scene');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (err) {
  document.getElementById('loading')?.remove();
  document.getElementById('title')?.classList.add('hidden');
  document.getElementById('glfail').classList.remove('hidden');
  throw err;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xbfd6de);
scene.fog = new THREE.Fog(0xccdade, 38, 84);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.05, 200);

/* ------------------------------------------------------------------ */
/* lighting                                                            */
/* ------------------------------------------------------------------ */

const hemi = new THREE.HemisphereLight(0xdff0ff, 0xa08b74, 1.2);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xfff0d8, 2.35);
sun.position.set(26, 34, 16);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -40;
sun.shadow.camera.right = 40;
sun.shadow.camera.top = 40;
sun.shadow.camera.bottom = -40;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 120;
sun.shadow.bias = -0.0007;
sun.shadow.normalBias = 0.035;
scene.add(sun);
const sunTarget = new THREE.Object3D();
scene.add(sunTarget);
sun.target = sunTarget;

const fill = new THREE.DirectionalLight(0xa8c8e8, 0.5);
fill.position.set(-18, 14, -22);
scene.add(fill);

/* ------------------------------------------------------------------ */
/* game state                                                          */
/* ------------------------------------------------------------------ */

const sfx = new Sfx();
const world = new World(scene);
const player = new Player(scene);

const state = {
  mode: 'title',        // title | hiding | paused | won | caught
  timeLeft: 120,
  roundTime: 120,
  difficulty: 'normal',
  seekerCount: 2,
  stats: { spotted: 0, samples: 0, paints: 0 },
  studioOpen: false,
  preview: false,
};

let seekers = [];
let bodyMap = null;
const clock = new THREE.Clock();
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2(0, 0);
const pointerAim = new THREE.Vector2(0, 0);

const camState = {
  yaw: 0, pitch: 0.30, dist: 4.8,
  targetYaw: 0, targetPitch: 0.30, targetDist: 4.8,
};

/* ------------------------------------------------------------------ */
/* UI refs                                                             */
/* ------------------------------------------------------------------ */

const $ = (id) => document.getElementById(id);
const ui = {
  hud: $('hud'), title: $('title'), studio: $('studio'), pause: $('pause'), end: $('end'),
  timer: $('timer'), camoBar: $('camoBar'), camoPct: $('camoPct'),
  seekerState: $('seekerState'), radar: $('radar'),
  swatches: $('swatches'), studioSwatches: $('studioSwatches'),
  toast: $('toast'), alert: $('alert-msg'), crosshair: $('crosshair'),
  exposure: $('exposure'), exposureFill: $('exposureFill'),
  stunBtn: $('stunBtn'), stunCount: $('stunCount'),
  bodyMap: $('bodyMap'), hint: $('hint'), hurt: $('hurt'),
  brushSize: $('brushSize'), brushOut: $('brushOut'), colorPick: $('colorPick'),
  playBtn: $('playBtn'), againBtn: $('againBtn'), menuBtn: $('menuBtn'), resumeBtn: $('resumeBtn'),
  closeStudio: $('closeStudio'), addSwatch: $('addSwatch'), fillBody: $('fillBody'),
  resetBody: $('resetBody'),
  difficulty: $('difficulty'), roundLen: $('roundLen'), seekerCountSel: $('seekerCount'),
  endIcon: $('endIcon'), endTitle: $('endTitle'), endMsg: $('endMsg'),
  streak: $('streak'),
};

/* ------------------------------------------------------------------ */
/* tiny helpers                                                        */
/* ------------------------------------------------------------------ */

const hexToCss = (hex) => '#' + (hex & 0xffffff).toString(16).padStart(6, '0');

function toast(msg, warn = false) {
  ui.toast.textContent = msg;
  ui.toast.classList.toggle('warn', warn);
  ui.toast.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => ui.toast.classList.remove('show'), 2200);
}
function alertMsg(msg) {
  ui.alert.textContent = msg;
  ui.alert.classList.add('show');
  clearTimeout(alertMsg._t);
  alertMsg._t = setTimeout(() => ui.alert.classList.remove('show'), 1200);
}
function showHint(msg, ms = 9000) {
  ui.hint.textContent = msg;
  ui.hint.style.opacity = 0.7;
  clearTimeout(showHint._t);
  showHint._t = setTimeout(() => { ui.hint.style.opacity = 0.2; }, ms);
}
function flashHurt(ms = 320) {
  ui.hurt.classList.add('show');
  clearTimeout(flashHurt._t);
  flashHurt._t = setTimeout(() => ui.hurt.classList.remove('show'), ms);
}

/* ------------------------------------------------------------------ */
/* swatches                                                           */
/* ------------------------------------------------------------------ */

const STARTER = [0xd9a06a, 0x8fae94, 0xb58fb0, 0x6f8fae, 0xe0c690];
const swatches = [];
let activeSwatch = 0;
let bombCount = 3;
let winStreak = 0;
let paintDown = false;
let lastPaintTime = 0;
let rolling = 0;

function addSwatch(hex, { silent = false } = {}) {
  hex &= 0xffffff;
  const existing = swatches.indexOf(hex);
  if (existing >= 0) {
    activeSwatch = existing;
    renderSwatches();
    if (state.studioOpen) syncStudio();
    return;
  }
  if (swatches.length >= 8) swatches.shift();
  swatches.push(hex);
  activeSwatch = swatches.length - 1;
  renderSwatches();
  if (state.studioOpen) syncStudio();
  if (!silent) sfx.click();
}

function removeSwatch(i) {
  swatches.splice(i, 1);
  activeSwatch = clamp(activeSwatch, 0, Math.max(0, swatches.length - 1));
  renderSwatches();
  if (state.studioOpen) syncStudio();
}

function buildSwatchRow(container, showAdd) {
  container.innerHTML = '';
  swatches.forEach((hex, i) => {
    const d = document.createElement('div');
    d.className = 'swatch' + (i === activeSwatch ? ' active' : '');
    d.style.background = hexToCss(hex);
    d.title = `Colour ${hexToCss(hex)} — click to use, right-click to delete`;
    d.onclick = (e) => {
      e.stopPropagation();
      activeSwatch = i;
      renderSwatches();
      if (state.studioOpen) syncStudio();
      sfx.click();
    };
    d.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); removeSwatch(i); };
    const del = document.createElement('span');
    del.className = 'del';
    del.textContent = '×';
    del.onclick = (e) => { e.stopPropagation(); removeSwatch(i); };
    d.appendChild(del);
    container.appendChild(d);
  });
  if (showAdd && swatches.length < 8) {
    const add = document.createElement('div');
    add.className = 'swatch empty';
    add.textContent = '+';
    add.title = 'Add the colour currently in the picker';
    add.onclick = (e) => {
      e.stopPropagation();
      addSwatch(parseInt(ui.colorPick.value.slice(1), 16));
    };
    container.appendChild(add);
  }
}

function renderSwatches() {
  buildSwatchRow(ui.swatches, false);
  if (state.studioOpen) buildSwatchRow(ui.studioSwatches, true);
}

function syncStudio() {
  ui.colorPick.value = hexToCss(swatches[activeSwatch] ?? 0xd9a06a);
  if (bodyMap) {
    bodyMap.setColor(hexToCss(swatches[activeSwatch] ?? 0xd9a06a));
    bodyMap.redraw();
  }
}

/* ------------------------------------------------------------------ */
/* game flow                                                           */
/* ------------------------------------------------------------------ */

const DIFFICULTY = {
  easy:   { detect: 0.38, range: 9.5,  chase: 3.7, walk: 1.7, bombs: 4, fov: 28 },
  normal: { detect: 0.62, range: 12.5, chase: 4.6, walk: 2.0, bombs: 3, fov: 31 },
  hard:   { detect: 0.95, range: 15.5, chase: 5.6, walk: 2.5, bombs: 2, fov: 34 },
};

function clearSeekers() {
  seekers.forEach((s) => {
    scene.remove(s.group);
    s.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        if (o.material.map) o.material.map.dispose();
        o.material.dispose();
      }
    });
  });
  seekers = [];
}

function spawnSeekers() {
  clearSeekers();
  const d = DIFFICULTY[state.difficulty];
  const spots = [
    { x: -26, z: -26 }, { x: 26, z: -26 }, { x: 26, z: 25 }, { x: -26, z: 25 },
  ];
  for (let i = 0; i < state.seekerCount; i++) {
    const s = new Seeker(scene, world, spots[i % spots.length]);
    s.detectRate = d.detect;
    s.viewRange = d.range;
    s.viewHalfAngle = THREE.MathUtils.degToRad(d.fov);
    s.speedChase = d.chase;
    s.speedWalk = d.walk;
    // rebuild the cone footprint for the chosen FOV
    s.cone.geometry.dispose();
    s.cone.geometry = coneGeometry(s.viewRange * 0.95, s.viewHalfAngle);
    seekers.push(s);
  }
}

function coneGeometry(radius, halfAngle) {
  const a = Math.PI / 2 - halfAngle, b = Math.PI / 2 + halfAngle;
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.absarc(0, 0, radius, a, b, false);
  shape.lineTo(0, 0);
  return new THREE.ShapeGeometry(shape, 26);
}

const manualMode = typeof location !== 'undefined' && /[?&]manual(=1)?(&|$)/.test(location.search);

function startGame() {
  sfx.init();
  sfx.resume();
  state.difficulty = ui.difficulty.value;
  state.seekerCount = parseInt(ui.seekerCountSel.value, 10);
  state.roundTime = parseInt(ui.roundLen.value, 10) * 60;
  state.timeLeft = state.roundTime;
  state.stats = { spotted: 0, samples: 0, paints: 0 };
  state.mode = 'hiding';
  state.studioOpen = false;

  player.resetPaint();
  player.pos.set(0, 0, 7.2);
  player.vel.set(0, 0, 0);
  player.vertVel = 0;
  player.yaw = Math.PI;
  player.crouch = 0;
  player.crouchTarget = 0;
  crouching = false;

  camState.yaw = camState.targetYaw = 0;
  camState.pitch = camState.targetPitch = 0.30;
  camState.dist = camState.targetDist = 4.6;

  swatches.length = 0;
  STARTER.forEach((c) => swatches.push(c));
  activeSwatch = 1;
  bombCount = DIFFICULTY[state.difficulty].bombs;
  ui.stunCount.textContent = bombCount;
  ui.stunBtn.disabled = false;
  renderSwatches();

  spawnSeekers();
  clearSplats();

  // hide every screen
  [ui.title, ui.end, ui.pause, ui.studio].forEach((el) => el.classList.add('hidden'));
  ui.hud.classList.remove('hidden');
  ui.crosshair.classList.remove('studio');
  requestLock();
  sfx.start();
  showHint('Right-click a surface to steal its colour · Left-click to spray it on yourself · C to lie flat');
  toast('Seekers are sweeping the town… find a wall!', false);
}

function endGame(won, reason = '') {
  if (state.mode !== 'hiding') return;
  state.mode = won ? 'won' : 'caught';
  document.exitPointerLock?.();
  state.studioOpen = false;
  ui.hud.classList.add('hidden');
  ui.studio.classList.add('hidden');
  ui.pause.classList.add('hidden');
  ui.end.classList.remove('hidden');

  if (won) winStreak++; else winStreak = 0;
  const camo = Math.round(player.coverage() * 100);
  ui.endIcon.textContent = won ? '🦎' : '👁️';
  ui.endTitle.textContent = won ? 'YOU SURVIVED' : 'SPOTTED!';
  ui.endTitle.className = won ? 'win' : 'lose';
  const winLines = [
    'The Seekers clocked off without a single sighting. Masterpiece.',
    'Not one of them noticed the wall breathing.',
    'You are officially more wall than chameleon.',
    'The town was searched. You were the wallpaper.',
  ];
  const loseLines = [
    `A Seeker followed the outlines of your artwork.${reason ? ' ' + reason : ''}`,
    `Caught! Try lying flat with C and painting your whole body.${reason ? ' ' + reason : ''}`,
    `Tagged! Next time sample the ground colour under your feet too.${reason ? ' ' + reason : ''}`,
    `Busted. Startle them with a paint bomb (Q) if you get chased.${reason ? ' ' + reason : ''}`,
  ];
  ui.endMsg.textContent = choice(won ? winLines : loseLines);
  if (won && winStreak > 1) {
    ui.endMsg.textContent += ` \nWin streak: ${winStreak} rounds in a row!`;
  }
  $('statCamo').textContent = camo + '%';
  $('statNear').textContent = state.stats.spotted;
  $('statPaints').textContent = state.stats.samples;
  sfx[won ? 'win' : 'lose']();
}

function returnToMenu() {
  clearSeekers();
  clearSplats();
  state.mode = 'title';
  state.studioOpen = false;
  ui.hud.classList.add('hidden');
  ui.end.classList.add('hidden');
  ui.pause.classList.add('hidden');
  ui.studio.classList.add('hidden');
  ui.title.classList.remove('hidden');
  ui.crosshair.classList.remove('studio');
  document.exitPointerLock?.();
  player.pos.set(0, 0, 7.2);
  player.resetPaint();
  camState.targetDist = 5.6;
  camState.targetPitch = 0.26;
  camState.targetYaw = 0.6;
}

function togglePause() {
  if (state.mode === 'hiding') {
    state.mode = 'paused';
    ui.pause.classList.remove('hidden');
    document.exitPointerLock?.();
  } else if (state.mode === 'paused') {
    state.mode = 'hiding';
    ui.pause.classList.add('hidden');
    requestLock();
  }
}

function openStudio() {
  if (state.mode !== 'hiding' || state.studioOpen) return;
  state.studioOpen = true;
  state.preview = true;
  ui.studio.classList.remove('hidden');
  ui.crosshair.classList.add('studio');
  document.exitPointerLock?.();
  renderSwatches();
  if (!bodyMap) bodyMap = new BodyMap(ui.bodyMap, player);
  bodyMap.setBrush(parseInt(ui.brushSize.value, 10));
  syncStudio();
  camState.targetDist = 3.0;
  camState.targetPitch = 0.10;
}

function closeStudio() {
  if (!state.studioOpen) return;
  state.studioOpen = false;
  ui.studio.classList.add('hidden');
  ui.crosshair.classList.remove('studio');
  if (bodyMap) bodyMap.redraw();
  requestLock();
}

function requestLock() {
  if (window.matchMedia('(pointer: coarse)').matches) return;
  try { canvas.requestPointerLock?.(); } catch (e) { /* ignore */ }
}

/* ------------------------------------------------------------------ */
/* keyboard                                                           */
/* ------------------------------------------------------------------ */

const keys = {};
let crouching = false;

window.addEventListener('keydown', (e) => {
  const code = e.code;
  if (code === 'Tab') {
    e.preventDefault();
    if (state.studioOpen) closeStudio(); else openStudio();
    return;
  }
  if (code === 'Escape') {
    if (state.studioOpen) { closeStudio(); return; }
    togglePause();
    return;
  }
  if (state.mode !== 'hiding') return;

  keys[code] = true;

  if (code === 'KeyC') { crouching = !crouching; }
  if (code === 'KeyQ') useBomb();
  if (code === 'KeyE') taunt();
  if (code === 'KeyX') cyclePose();
  if (code === 'KeyR' && state.studioOpen) { player.resetPaint(); if (bodyMap) bodyMap.redraw(); toast('Paint stripped'); }
  if (code === 'KeyF' && state.studioOpen) {
    player.fillAll(hexToCss(swatches[activeSwatch] ?? 0xd9a06a));
    if (bodyMap) bodyMap.redraw();
    sfx.spray();
    toast('Body flood-filled');
  }

  // number keys pick swatches
  if (code.startsWith('Digit')) {
    const n = parseInt(code.slice(5), 10) - 1;
    if (n >= 0 && n < swatches.length) { activeSwatch = n; renderSwatches(); if (state.studioOpen) syncStudio(); }
  }
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });
window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

/* ------------------------------------------------------------------ */
/* mouse + touch                                                      */
/* ------------------------------------------------------------------ */

function isLocked() { return document.pointerLockElement === canvas; }

canvas.addEventListener('mousedown', (e) => {
  if (state.mode !== 'hiding') return;
  if (state.studioOpen) return;
  if (e.button === 2) { sampleColorAtPointer(); return; }
  if (e.button === 0) {
    if (!isLocked()) requestLock();
    if (isLocked()) {
      paintDown = true;
      paintAtPointer();
    }
  }
});
window.addEventListener('mouseup', (e) => {
  if (e.button === 0) paintDown = false;
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

window.addEventListener('mousemove', (e) => {
  if (isLocked()) {
    camState.targetYaw -= e.movementX * 0.0023;
    camState.targetPitch = clamp(camState.targetPitch + e.movementY * 0.0021, -0.30, 1.05);
  }
  pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
});

window.addEventListener('wheel', (e) => {
  if (state.mode !== 'hiding' || state.studioOpen) return;
  if (!swatches.length) return;
  activeSwatch = (activeSwatch + (e.deltaY > 0 ? 1 : -1) + swatches.length) % swatches.length;
  renderSwatches();
}, { passive: true });

// touch look + tap
let touchLook = null;
canvas.addEventListener('touchstart', (e) => {
  if (e.touches.length !== 1) return;
  touchLook = { x: e.touches[0].clientX, y: e.touches[0].clientY, moved: 0 };
}, { passive: true });
canvas.addEventListener('touchmove', (e) => {
  if (!touchLook || state.mode !== 'hiding' || state.studioOpen) return;
  const t = e.touches[0];
  const dx = t.clientX - touchLook.x, dy = t.clientY - touchLook.y;
  camState.targetYaw -= dx * 0.005;
  camState.targetPitch = clamp(camState.targetPitch + dy * 0.004, -0.3, 1.05);
  touchLook.x = t.clientX;
  touchLook.y = t.clientY;
  touchLook.moved += Math.abs(dx) + Math.abs(dy);
}, { passive: true });
canvas.addEventListener('touchend', () => {
  if (!touchLook || state.mode !== 'hiding' || state.studioOpen) { touchLook = null; return; }
  if (touchLook.moved < 14) {
    pointer.x = (touchLook.x / window.innerWidth) * 2 - 1;
    pointer.y = -(touchLook.y / window.innerHeight) * 2 + 1;
    paintAtPointer();
  }
  touchLook = null;
}, { passive: true });

/* ------------------------------------------------------------------ */
/* picking + painting                                                 */
/* ------------------------------------------------------------------ */

const tmpColor = new THREE.Color();

const SAMPLE_OFFSETS = [
  [0, 0], [0, -0.03], [0, -0.06], [-0.04, -0.02], [0.04, -0.02],
  [-0.08, -0.04], [0.08, -0.04], [0, 0.04], [-0.12, 0], [0.12, 0],
];

function sampleHits() {
  for (const [ox, oy] of SAMPLE_OFFSETS) {
    pointerAim.set(pointer.x + ox, pointer.y + oy);
    raycaster.setFromCamera(pointerAim, camera);
    raycaster.far = 70;
    const hits = raycaster.intersectObjects(scene.children, true)
      .filter((h) => h.object.isMesh && !player.partFromObject(h.object) && !h.object.isSprite);
    if (hits.length) return hits;
  }
  return [];
}

function sampleColorAtPointer() {
  if (state.mode !== 'hiding' || state.studioOpen) return;
  const hits = sampleHits();
  for (const h of hits) {
    const c = sampleSurfaceColor(h, tmpColor).clone().convertLinearToSRGB();
    const hex = c.getHex();
    addSwatch(hex);
    state.stats.samples++;
    sfx.tick();
    toast(`Colour stolen → ${hexToCss(hex).toUpperCase()}`);
    showHint('Now walk up to your body and left-click to spray · Tab opens the full Paint Studio');
    return;
  }
  toast('Nothing to sample there', true);
}

function bodyAverageColor() {
  const c = new THREE.Color(0, 0, 0);
  let n = 0;
  for (const p of player.parts) {
    p.refreshStats();
    c.add(p.avg);
    n++;
  }
  return n ? c.multiplyScalar(1 / n) : new THREE.Color(1, 1, 1);
}

/* a small spiral of sample directions so spraying feels forgiving */
const AIM_OFFSETS = [
  [0, 0], [0.012, 0], [-0.012, 0], [0, 0.02], [0, -0.02],
  [0.026, 0.014], [-0.026, 0.014], [0.026, -0.014], [-0.026, -0.014],
  [0.05, 0], [-0.05, 0], [0, 0.05], [0, -0.05],
];

function paintHits() {
  for (const [ox, oy] of AIM_OFFSETS) {
    pointerAim.set(pointer.x + ox, pointer.y + oy);
    raycaster.setFromCamera(pointerAim, camera);
    raycaster.far = 60;
    const hits = raycaster.intersectObjects(player.paintables(), false);
    if (hits.length) return hits;
  }
  return [];
}

function paintAtPointer() {
  if (state.mode !== 'hiding') return;
  rolling++;
  const now = performance.now();
  if (now - lastPaintTime < 55) return;
  lastPaintTime = now;
  const hits = paintHits();
  if (!hits.length) return;
  const css = hexToCss(swatches[activeSwatch] ?? 0xd9a06a);
  if (player.paintHit(hits[0], css, parseInt(ui.brushSize.value, 10))) {
    state.stats.paints++;
    if (rolling % 2 === 0) sfx.spray();
    ui.crosshair.classList.add('paint');
    clearTimeout(paintAtPointer._t);
    paintAtPointer._t = setTimeout(() => ui.crosshair.classList.remove('paint'), 90);
    if (state.studioOpen && bodyMap) bodyMap.redraw();
  }
}

/* ------------------------------------------------------------------ */
/* abilities                                                          */
/* ------------------------------------------------------------------ */

function nearestSeeker(maxDist) {
  let best = null, bd = maxDist;
  for (const s of seekers) {
    const d = Math.hypot(s.pos.x - player.pos.x, s.pos.z - player.pos.z);
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}

const splats = [];
function addSplat(pos) {
  const cols = [0xe2685f, 0x6fb3c9, 0xe9b955, 0x9ad0a0, 0xb58fb0];
  for (let i = 0; i < 5; i++) {
    const m = new THREE.Mesh(
      new THREE.CircleGeometry(0.18 + Math.random() * 0.4, 10),
      new THREE.MeshStandardMaterial({ color: choice(cols), roughness: 0.4, transparent: true, opacity: 0.9 })
    );
    m.rotation.x = -Math.PI / 2;
    m.position.set(pos.x + (Math.random() - 0.5) * 1.6, 0.04 + i * 0.002, pos.z + (Math.random() - 0.5) * 1.6);
    scene.add(m);
    splats.push({ mesh: m, life: 18 });
  }
}
function clearSplats() {
  splats.forEach((s) => {
    scene.remove(s.mesh);
    s.mesh.geometry.dispose();
    s.mesh.material.dispose();
  });
  splats.length = 0;
}

function useBomb() {
  if (state.mode !== 'hiding') return;
  if (bombCount <= 0) { toast('No paint bombs left', true); return; }
  const t = nearestSeeker(8);
  if (!t) { toast('No Seeker close enough — get nearer, then throw', true); return; }
  bombCount--;
  ui.stunCount.textContent = bombCount;
  ui.stunBtn.disabled = bombCount <= 0;
  t.stun(true);
  addSplat(t.pos);
  sfx.splat();
  toast('SPLAT! That Seeker is blinded for a moment');
}

const POSE_NAMES = ['standing', 'flat star', 'tucked ball'];
const POSE_TIPS = [
  'Pose: standing — good for reaching high wall patches',
  'Pose: flat star — widest spread, best against big flat walls',
  'Pose: tucked ball — small silhouette, best beside crates and barrels',
];

function cyclePose() {
  player.pose = (player.pose + 1) % 3;
  toast(POSE_TIPS[player.pose]);
  sfx.click();
}

function taunt() {
  if (state.mode !== 'hiding') return;
  sfx.taunt();
  toast('Taunt! Every Seeker heard that…', true);
  for (const s of seekers) s.hear(player.pos, 1.5);
}

/* ------------------------------------------------------------------ */
/* camera                                                            */
/* ------------------------------------------------------------------ */

const camTarget = new THREE.Vector3();
const camDesired = new THREE.Vector3();
const camDir = new THREE.Vector3();
const camRay = new THREE.Raycaster();
let camInit = false;

function updateCamera(dt) {
  const k = camInit ? Math.min(1, dt * 10) : 1;
  camState.yaw += (camState.targetYaw - camState.yaw) * k;
  camState.pitch += (camState.targetPitch - camState.pitch) * k;
  camState.dist += (camState.targetDist - camState.dist) * Math.min(1, dt * 5);

  const lookH = state.studioOpen ? 0.85 : player.focusHeight() + 0.18;
  camTarget.set(player.pos.x, player.pos.y + lookH, player.pos.z);

  const d = camState.dist;
  const cy = Math.cos(camState.pitch);
  camDesired.set(
    camTarget.x + Math.sin(camState.yaw) * d * cy,
    camTarget.y + Math.sin(camState.pitch) * d + 0.3,
    camTarget.z + Math.cos(camState.yaw) * d * cy
  );
  camDesired.x = clamp(camDesired.x, -HALF + 1.4, HALF - 1.4);
  camDesired.z = clamp(camDesired.z, -HALF + 1.4, HALF - 1.4);
  camDesired.y = Math.max(0.65, camDesired.y);

  // don't let walls get between the camera and the chameleon
  camDir.copy(camDesired).sub(camTarget);
  const len = camDir.length();
  if (len > 0.001) {
    camDir.multiplyScalar(1 / len);
    camRay.set(camTarget, camDir);
    camRay.far = len;
    const blocked = camRay.intersectObjects(world.occluders, false);
    if (blocked.length) {
      camDesired.copy(camTarget).addScaledVector(camDir, Math.max(0.6, blocked[0].distance - 0.35));
      camDesired.y = Math.max(0.65, camDesired.y);
    }
  }

  camera.position.lerp(camDesired, camInit ? Math.min(1, dt * 14) : 1);
  camera.lookAt(camTarget);
  camInit = true;
}

/* ------------------------------------------------------------------ */
/* HUD                                                                */
/* ------------------------------------------------------------------ */

let hudAcc = 0;
let coverage = 0;
let radarMe = null;
let radarFacing = null;
const radarBlips = [];
let blendAcc = 0;
let blend = 0;

function updateHud(dt) {
  hudAcc += dt;
  blendAcc += dt;
  if (hudAcc > 0.18) {
    hudAcc = 0;
    coverage = player.coverage();
  }
  if (blendAcc > 0.45) {
    blendAcc = 0;
    blend = blendScore(world, player.pos, bodyAverageColor());
  }
  const pct = Math.round(clamp(blend * 0.85 + coverage * 0.15, 0, 1) * 100);
  ui.camoBar.style.width = pct + '%';
  ui.camoPct.textContent = pct + '% blend · ' + Math.round(coverage * 100) + '% painted';

  const t = Math.max(0, state.timeLeft);
  const mm = Math.floor(t / 60);
  const ss = Math.floor(t % 60);
  ui.timer.textContent = `${mm}:${ss.toString().padStart(2, '0')}`;
  ui.timer.classList.toggle('danger', t < 15);
  if (ui.streak) {
    ui.streak.textContent = winStreak > 0 ? `WIN STREAK ×${winStreak}` : 'SURVIVE THE ROUND';
    ui.streak.classList.toggle('hot', winStreak > 1);
  }

  let maxAlert = 0, chasing = false;
  for (const s of seekers) {
    if (s.state !== 'stunned') maxAlert = Math.max(maxAlert, s.alert);
    if (s.state === 'chase') chasing = true;
  }
  ui.exposureFill.style.width = Math.round(maxAlert * 100) + '%';
  ui.exposure.classList.toggle('show', maxAlert > 0.06);
  ui.seekerState.textContent = chasing ? 'HUNTING YOU' : maxAlert > 0.3 ? 'suspicious…' : 'patrolling';
  ui.seekerState.className = chasing ? 'hunting' : maxAlert > 0.3 ? 'suspicious' : '';

  // radar (pooled elements — no per-frame DOM churn)
  if (!ui.radar.dataset.ready) {
    ui.radar.dataset.ready = '1';
    const me = document.createElement('div');
    me.className = 'me';
    ui.radar.appendChild(me);
    const facing = document.createElement('div');
    facing.className = 'facing';
    ui.radar.appendChild(facing);
    radarMe = me;
    radarFacing = facing;
  }
  const scale = 1;
  while (radarBlips.length < seekers.length) {
    const el = document.createElement('div');
    el.className = 'seeker';
    ui.radar.appendChild(el);
    radarBlips.push(el);
  }
  for (let i = 0; i < radarBlips.length; i++) {
    const el = radarBlips[i];
    const s = seekers[i];
    if (!s) { el.style.display = 'none'; continue; }
    el.style.display = 'block';
    const dx = s.pos.x - player.pos.x, dz = s.pos.z - player.pos.z;
    const dist = Math.hypot(dx, dz);
    const k = Math.min(1, dist / 30) * scale;
    const ang = Math.atan2(dx, dz) - camState.yaw;
    el.style.left = (50 + Math.sin(ang) * 44 * k) + '%';
    el.style.top = (50 - Math.cos(ang) * 44 * k) + '%';
    const cls = 'seeker' + (s.state === 'chase' ? ' chase' : s.state === 'stunned' ? ' stunned' : '');
    if (el.className !== cls) el.className = cls;
  }
  if (radarFacing) {
    radarFacing.style.transform = `translate(-50%,-50%) rotate(${(-player.yaw * 180 / Math.PI)}deg)`;
  }
}

/* ------------------------------------------------------------------ */
/* main loop                                                          */
/* ------------------------------------------------------------------ */

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const mode = state.mode;

  if (mode === 'title' || mode === 'won' || mode === 'caught') {
    camState.targetYaw += dt * 0.15;
    camState.targetPitch = 0.26;
    camState.targetDist = mode === 'title' ? 5.4 : 6.4;
  }


  if (mode === 'hiding' && !state.studioOpen) {
    const fwd = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
    const strafe = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
    const input = {
      moveX: strafe,
      moveZ: -fwd,
      camYaw: camState.yaw,
      crouched: crouching,
      run: keys.ShiftLeft || keys.ShiftRight,
      jump: keys.Space,
    };
    if (keys.Space) keys.Space = false;

    player.update(dt, input, world.colliders);

    // footsteps + noise
    const hs = player.speed;
    if (player.onGround && hs > 1.2) {
      stepAcc += dt;
      const interval = crouching ? 0.66 : input.run ? 0.26 : 0.4;
      if (stepAcc > interval) {
        stepAcc = 0;
        sfx.step();
        if (!crouching && hs > 3.2) for (const s of seekers) s.hear(player.pos, 0.5);
      }
    }

    if (paintDown) paintAtPointer();

    let caught = false;
    for (const s of seekers) {
      const wasChasing = s.state === 'chase';
      if (s.update(dt, player, world.colliders, hs > 0.5)) caught = true;
      if (!wasChasing && s.state === 'chase') {
        state.stats.spotted++;
        alertMsg('SPOTTED!');
        sfx.spotted();
        flashHurt(320);
      }
    }
    if (caught) {
      sfx.caught();
      flashHurt(800);
      endGame(false);
      return;
    }

    // splats fade
    for (let i = splats.length - 1; i >= 0; i--) {
      const sp = splats[i];
      sp.life -= dt;
      sp.mesh.material.opacity = Math.max(0, Math.min(0.9, sp.life * 0.3));
      if (sp.life <= 0) {
        scene.remove(sp.mesh);
        sp.mesh.geometry.dispose();
        sp.mesh.material.dispose();
        splats.splice(i, 1);
      }
    }

    state.timeLeft -= dt;
    if (state.timeLeft <= 0) { endGame(true); return; }
    updateHud(dt);
  } else if (state.studioOpen) {
    // frozen action, but the chameleon idles so you can see the paint
    player._sync(dt);
    if (bodyMap && (hudAcc += dt) > 0.12) { hudAcc = 0; bodyMap.draw(); }
  } else if (mode === 'paused') {
    // frozen
  } else {
    player._sync(dt);
  }

  updateCamera(dt);

  const time = performance.now() * 0.00002;
  sun.position.set(Math.cos(time) * 30 + 6, 34, Math.sin(time) * 30 + 8);
  sunTarget.position.copy(player.pos);

  renderer.render(scene, camera);
}

let stepAcc = 0;

/* ------------------------------------------------------------------ */
/* boot                                                               */
/* ------------------------------------------------------------------ */

function resize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}
window.addEventListener('resize', resize);

function boot() {
  // pre-fill the palette so the menu looks alive
  STARTER.forEach((c) => swatches.push(c));
  activeSwatch = 1;
  renderSwatches();

  ui.playBtn.onclick = () => startGame();
  ui.againBtn.onclick = () => startGame();
  ui.menuBtn.onclick = () => returnToMenu();
  ui.resumeBtn.onclick = () => togglePause();
  ui.closeStudio.onclick = () => closeStudio();
  ui.stunBtn.onclick = () => useBomb();
  ui.brushSize.oninput = () => {
    ui.brushOut.textContent = ui.brushSize.value;
    if (bodyMap) bodyMap.setBrush(parseInt(ui.brushSize.value, 10));
  };
  ui.colorPick.oninput = () => {
    const hex = parseInt(ui.colorPick.value.slice(1), 16);
    if (state.studioOpen && bodyMap) { bodyMap.setColor(ui.colorPick.value); }
    else addSwatch(hex, { silent: true });
  };
  ui.addSwatch.onclick = () => addSwatch(parseInt(ui.colorPick.value.slice(1), 16));
  ui.fillBody.onclick = () => {
    player.fillAll(hexToCss(swatches[activeSwatch] ?? 0xd9a06a));
    if (bodyMap) bodyMap.redraw();
    toast('Body flood-filled');
    sfx.spray();
  };
  ui.resetBody.onclick = () => {
    player.resetPaint();
    if (bodyMap) bodyMap.redraw();
    toast('Paint stripped');
  };

  // pausing when the user presses Esc (pointer lock is released)
  document.addEventListener('pointerlockchange', () => {
    if (manualMode) return;
    if (state.mode === 'hiding' && !state.studioOpen && !isLocked() &&
        !window.matchMedia('(pointer: coarse)').matches) {
      setTimeout(() => {
        if (state.mode === 'hiding' && !state.studioOpen && !isLocked()) togglePause();
      }, 150);
    }
  });

  setTimeout(() => {
    const loading = $('loading');
    if (loading) {
      loading.classList.add('done');
      setTimeout(() => loading.remove(), 700);
    }
  }, 250);

  animate();
}

boot();

// debugging handle used by the automated test harness
window.__THREE_TEST__ = THREE;
window.__chroma = {
  scene, world, player, state, camera,
  seekers: () => seekers,
  start: startGame,
  end: endGame,
};
