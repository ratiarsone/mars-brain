// MARS Brain: Qwen4 as a city, driven by llama-server counts (never text) through the local bridge.
// 40 districts (one per layer) in a 8 x 5 serpentine grid. Each district: 16 x 16 expert towers,
// a shared-expert tower, and an attention building (tall = full attention, low = linear attention).
// Which experts light up is decorative: the real routing is not captured (it would slow Qwen4).
// Cost limits: one InstancedMesh, no lights, no post-processing, 30 fps cap, pixel ratio 1.
// Hidden exit: hold Esc for 2 seconds.
// Debug: press D to toggle debug overlay.

const BUILD_VERSION = '1797355001';   // cyan words in, magenta words out; the W tour starts and ends in space

// Errors are collected here and shown in the D overlay. debugError() collapses repeats: an error thrown from a
// per-frame callback would otherwise append a new entry every frame and grow this array without bound.
const debugErrors = [];
function debugError(msg) {
  const text = String(msg);
  const lastErr = debugErrors[debugErrors.length - 1];
  if (lastErr && lastErr.msg === text) { lastErr.count++; return; }   // same error again: count it, don't re-add
  debugErrors.push({ msg: text, src: location.href, line: 0, count: 1 });
}
window.onerror = (msg, src, line, col, err) => {
  const text = String(msg);
  const lastErr = debugErrors[debugErrors.length - 1];
  if (lastErr && lastErr.msg === text) { lastErr.count++; return; }
  debugErrors.push({ msg: text, src, line, col, stack: err?.stack, count: 1 });
};

import * as THREE from 'three';
import { FLY_Y, STATION_BASE, BALL_SIZE } from './entrance.js';
import { makeFraming } from './framing.js';
import { WORD_IN, WORD_OUT } from './wordsprites.js';
import { ROAD_TIME } from './road.js';

const params = new URLSearchParams(location.search);
const TOKEN = params.get('token') || '';
const SCALE = Math.min(1, Math.max(0.5, Number(params.get('scale')) || 1));
const FPS = 30;
const RED = new THREE.Color('#FC1135');
const PURPLE = new THREE.Color('#7B2CFF');
const WHITE = new THREE.Color('#FFE6F0');

const brain = await (await fetch('/brain.json')).json();
const NL = brain.layers.length;
const NE = brain.experts || 256;
const GRID = Math.ceil(Math.sqrt(NE));           // 16
const COLS = 8;
const PITCH_X = GRID + 8;
const PITCH_Z = GRID + 6;
const ROWS = Math.ceil(NL / COLS);

// ---------- renderer, scene, camera ----------
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'default', alpha: false });
renderer.setPixelRatio(SCALE);
renderer.setSize(innerWidth, innerHeight);
renderer.setClearColor(0x000000, 1);
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);
const cityW = COLS * PITCH_X;
const cityD = ROWS * PITCH_Z;
const R = Math.max(cityW, cityD);

// Camera setup: will be updated after sceneBBox is computed to fit the entire scene
const camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 1, R * 6);
addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  // Recalculate fit distance for new aspect ratio
  fitDistance = calculateFitDistance();
  framing = null;   // rebuilt for the new shape on the next frame
});

// ---------- city layout ----------
// District origin (corner) for layer i, serpentine so layer i+1 sits next to layer i.
function districtOrigin(i) {
  const row = Math.floor(i / COLS);
  const c = i % COLS;
  const col = row % 2 === 0 ? c : COLS - 1 - c;
  return [col * PITCH_X - cityW / 2 + 4, row * PITCH_Z - cityD / 2 + 3];
}

// ---------- scene bounding box: from tokenizer gate to output wall ----------
// Compute the full extent of the scene including journey stations.
// All stations stay centered on x=0 (the city's middle axis). The tokenizer frame and embedding slab are
// compact (about one and two districts wide), but the output wall still spans the full city width, so the
// X extent of the scene is unchanged; only the Z margins around the stations were retuned.
const WALL_BARS = 240;  // from journey.js, needed for bbox calculation
function computeSceneBBox() {
  // City bounds (from district layout)
  const cityMinX = -cityW / 2;
  const cityMaxX = cityW / 2;
  const cityMinZ = -cityD / 2;
  const cityMaxZ = cityD / 2;

  // Journey station positions (from journey.js logic — all centered on x=0)
  const [gx0, gz0] = districtOrigin(0);
  const [ox0, oz0] = districtOrigin(NL - 1);
  const GAP = 6;
  const GATE_Z = gz0 - GRID / 2 - GAP;          // before the first row (portal frame + token row)
  const OUT_Z = oz0 + GRID + GAP;               // after the last row (output wall)

  // Full scene bounds (the output wall spans full city width, centered on x=0; X extent = city width)
  const minX = cityMinX;
  const maxX = cityMaxX;
  const minZ = Math.min(cityMinZ, GATE_Z - 5);   // slab sits ~4 units behind the frame
  const maxZ = Math.max(cityMaxZ, OUT_Z + 2);    // output wall extends a bit after the last row

  return {
    center: new THREE.Vector3((minX + maxX) / 2, 0, (minZ + maxZ) / 2),
    size: new THREE.Vector3(maxX - minX, 15, maxZ - minZ),  // assume ~15 units height for buildings
    min: new THREE.Vector3(minX, 0, minZ),
    max: new THREE.Vector3(maxX, 15, maxZ)
  };
}

const sceneBBox = computeSceneBBox();

// Set up fog and camera to fit the entire scene (tokenizer gate to output wall)
const sceneExtent = Math.max(sceneBBox.size.x, sceneBBox.size.z);
scene.fog = new THREE.Fog(0x000000, sceneExtent * 0.6, sceneExtent * 2.5);

// Calculate camera distance to fit the entire scene with margin
// Use aspect ratio to determine which dimension is constraining
function calculateFitDistance() {
  const fovRad = (camera.fov * Math.PI) / 180;
  const aspect = innerWidth / innerHeight;
  
  // Distance needed to fit width and height separately
  const distForWidth = sceneBBox.size.x / (2 * Math.tan(fovRad / 2) * aspect);
  const distForHeight = sceneBBox.size.y / (2 * Math.tan(fovRad / 2));
  
  // Use the larger distance, add 15% margin
  const fitDist = Math.max(distForWidth, distForHeight) * 1.15;
  return fitDist;
}

let fitDistance = calculateFitDistance();
const hash = (a, b) => { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); };

// Box with its base at y = 0 and faux shading baked into vertex colours (top bright, sides dimmer, base dark).
const geo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0).toNonIndexed();
{
  const pos = geo.attributes.position; const nor = geo.attributes.normal;
  const col = new Float32Array(pos.count * 3);
  for (let v = 0; v < pos.count; v++) {
    const y = pos.getY(v); const ny = nor.getY(v); const nx = nor.getX(v);
    let k = ny > 0.5 ? 1.0 : ny < -0.5 ? 0.15 : nx !== 0 ? 0.62 : 0.78;
    if (ny < 0.5) k *= 0.45 + 0.55 * y;            // darker toward the ground
    col.set([k, k, k], v * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

// Instance table: per layer NE experts, then 1 shared, then 1 attention.
const PER = NE + 2;
const N = NL * PER;
const mat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: true });
const mesh = new THREE.InstancedMesh(geo, mat, N);
mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
const base = new Float32Array(N * 3);   // idle colour per instance
const hot = new Float32Array(N * 3);    // colour when lit
const act = new Float32Array(N);        // activity, decays
const decay = new Float32Array(N);      // decay rate per instance
const m4 = new THREE.Matrix4();
const baseM = [];            // Matrix4 per instance, the resting shape (used to grow buildings)
const bAct = new Float32Array(N);   // 0..1 pulse for attention + shared instances (drives height and warmth)
const bMoving = new Uint8Array(N);  // was this instance's matrix written last frame? (to restore it once)
const centers = [];
const anchors = { full: [], linear: [], shared: [], grid: [], tokenizer: [], embedding: [], output: [] };   // { l, p: Vector3 } real objects, for the floating labels
// Journey stations (laser tokenizer, embedding ring, output wall) live in journey.js and its small modules
// (entrance.js, balls.js, stream.js, flow.js); they add their own anchors here. They are imported at the end of
// this file, once the scene is built.
const IDLE_E = new THREE.Color(0.11, 0.025, 0.16);
const IDLE_S = new THREE.Color(0.22, 0.03, 0.10);
const IDLE_AF = new THREE.Color(0.20, 0.07, 0.42);
const IDLE_AL = new THREE.Color(0.10, 0.04, 0.24);
const WORK_E = new THREE.Color(0.30, 0.10, 0.62);   // every expert tower of a district while a token is in it
const HOT_AF = new THREE.Color('#8F4DFF');  // tall full-attention tower when it flashes: lighter than the low boxes
const HOT_S = new THREE.Color('#FF5FA8');   // shared expert warms toward pink when its layer is crossed
const LINE = new THREE.Color(0x2a0a3a);
for (let l = 0; l < NL; l++) {
  const [ox, oz] = districtOrigin(l);
  centers.push(new THREE.Vector3(ox + GRID / 2 + 2, 0, oz + GRID / 2));
  for (let e = 0; e < NE; e++) {
    const gx = e % GRID; const gz = Math.floor(e / GRID);
    const h = 0.35 + 2.2 * hash(l, e) ** 3;
    m4.makeScale(0.7, h, 0.7).setPosition(ox + gx + 0.5, 0, oz + gz + 0.5);
    const k = l * PER + e;
    mesh.setMatrixAt(k, m4);
    IDLE_E.toArray(base, k * 3); RED.toArray(hot, k * 3); decay[k] = 3.2;
  }
  const ks = l * PER + NE;   // shared expert: tall pink tower beside the grid
  m4.makeScale(2.2, 6.5, 2.2).setPosition(ox + GRID + 3, 0, oz + GRID * 0.72);
  mesh.setMatrixAt(ks, m4);
  IDLE_S.toArray(base, ks * 3); HOT_S.toArray(hot, ks * 3); decay[ks] = 2.4;
  const ka = l * PER + NE + 1;   // attention building
  const full = brain.layers[l].attn === 'full';
  m4.makeScale(3.2, full ? 13 : 3.2, full ? 3.2 : 5.5).setPosition(ox + GRID + 3, 0, oz + GRID * 0.25);
  mesh.setMatrixAt(ka, m4);
  // Full attention flashes lighter, and lifts a little more.
  (full ? IDLE_AF : IDLE_AL).toArray(base, ka * 3); (full ? HOT_AF : PURPLE).toArray(hot, ka * 3); decay[ka] = 2.4;
  anchors[full ? 'full' : 'linear'].push({ l, p: new THREE.Vector3(ox + GRID + 3, full ? 13 : 3.2, oz + GRID * 0.25) });
  anchors.shared.push({ l, p: new THREE.Vector3(ox + GRID + 3, 6.5, oz + GRID * 0.72) });
  anchors.grid.push({ l, p: new THREE.Vector3(ox + GRID / 2, 2.4, oz + GRID / 2) });
}
// Resting shape of every instance, so a building can grow ~15% and settle back to exactly this.
for (let k = 0; k < N; k++) { const m = new THREE.Matrix4(); mesh.getMatrixAt(k, m); baseM.push(m); }
const colors = new Float32Array(N * 3);
colors.set(base);
mesh.instanceColor = new THREE.InstancedBufferAttribute(colors, 3);
mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
scene.add(mesh);

// Faint district outlines on the ground.
{
  const pts = [];
  for (let l = 0; l < NL; l++) {
    const [ox, oz] = districtOrigin(l);
    const x0 = ox - 1; const z0 = oz - 1; const x1 = ox + GRID + 5.5; const z1 = oz + GRID + 1;
    pts.push(x0, 0, z0, x1, 0, z0, x1, 0, z0, x1, 0, z1, x1, 0, z1, x0, 0, z1, x0, 0, z1, x0, 0, z0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  scene.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: LINE, fog: true })));
}

// Glow: one additive sprite per district, and one over each full-attention building.
const glowTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'); const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.25, 'rgba(255,255,255,0.45)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
})();
const glows = [];
for (let l = 0; l < NL; l++) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: PURPLE.clone(), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.1, fog: true }));
  s.position.copy(centers[l]).setY(3);
  s.scale.set(GRID * 2.2, GRID * 2.2, 1);
  scene.add(s);
  glows.push(s);
}
const dact = new Float32Array(NL);   // district activity, drives the sprites

// ---------- district numbers: one per layer, floating above its attention building ----------
// Sprites, not DOM, so they live in the 3D scene and turn with the city. Each number is drawn once into its
// own canvas texture; only opacity changes afterwards. Numbered 1..40 from the input end (layer index + 1);
// full-attention layers are gold #A9945E, the rest dim grey. Open Sans Light ("MB Sans").
const nums = [];   // { sprite, base } per layer
function makeNumTexture(text, color) {
  const W = 128, H = 64;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const draw = () => {
    g.clearRect(0, 0, W, H);
    g.font = '300 44px "MB Sans", sans-serif';   // Open Sans Light
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = color;
    g.fillText(text, W / 2, H / 2);
  };
  draw();
  const tex = new THREE.CanvasTexture(c);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { draw(); tex.needsUpdate = true; });
  return tex;
}
for (let l = 0; l < NL; l++) {
  const full = brain.layers[l].attn === 'full';
  const [ox, oz] = districtOrigin(l);
  const topY = full ? 13 : 3.2;                     // roof of the attention building
  const s = new THREE.Sprite(new THREE.SpriteMaterial({
    map: makeNumTexture(String(l + 1), full ? '#A9945E' : '#8a8a8a'),
    transparent: true, depthWrite: false, depthTest: false, fog: false, opacity: 0.85,
  }));
  s.position.set(ox + GRID + 3, topY + 1.6, oz + GRID * 0.25);   // just above the building
  s.scale.set(4.2, 2.1, 1);
  scene.add(s);
  nums.push({ sprite: s, base: full ? 0.95 : 0.8 });
}

// ---------- legend (top left) ----------
// Swatch colours come from the same THREE.Color objects as the city, as displayed (sRGB).
const hex = (c) => '#' + c.getHexString();
{
  const E = hex(IDLE_E); const Rd = hex(RED);
  const sq = (x, y, s, f) => `<rect x="${x}" y="${y}" width="${s}" height="${s}" fill="${f}"/>`;
  const ball = (c) => `<circle cx="5" cy="5" r="1.8" fill="${c}" style="filter: drop-shadow(0 0 3px ${c})"/>`;
  const word = (c) => `<text x="5" y="8" text-anchor="middle" font-size="9.5" fill="${c}" style="filter: drop-shadow(0 0 2px ${c})">a</text>`;
  let dots = ''; for (let j = 0; j < 9; j++) dots += sq(2.2 + (j % 3) * 2, 2.2 + Math.floor(j / 3) * 2, 1.4, E);
  let grid = ''; for (let j = 0; j < 16; j++) grid += sq((j % 4) * 2.6, Math.floor(j / 4) * 2.6, 1.9, j === 5 || j === 14 ? Rd : E);
  const items = [
    [`<rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="${hex(LINE)}" stroke-width="0.9"/>${dots}`, '40 layers'],
    [grid, '256 small experts per layer · a router wakes 8 per token'],
    [`<rect x="3.4" y="0" width="3.2" height="10" fill="${hex(IDLE_AF)}"/>`, 'full attention · 1 layer in 4'],
    [`<rect x="0.5" y="5.5" width="9" height="4.5" fill="${hex(IDLE_AL)}"/>`, 'linear attention · 30 of the 40 layers'],
    [`<rect x="3" y="1.5" width="4" height="8.5" fill="${hex(IDLE_S)}"/>`, 'shared expert · works on every token'],
    [`<circle cx="5" cy="5" r="2.2" fill="${Rd}" style="filter: drop-shadow(0 0 2px ${Rd})"/>`, 'light = activity · which experts light up is for show'],
    [ball('#FFFFFF'), 'white ball = a token'],
    [ball('#FFC854'), `gold ball = the token as ${(brain.embed || 2048).toLocaleString('en-US')} numbers`],
    [word(WORD_IN), 'cyan word = your message'],
    [word(WORD_OUT), "magenta word = Qwen4's reply (a word or a piece of one)"],
  ];
  const ul = document.getElementById('items');
  for (const [svg, text] of items) {
    const li = document.createElement('li');
    li.innerHTML = `<svg viewBox="0 0 10 10" aria-hidden="true">${svg}</svg>`;
    li.append(document.createTextNode(text));
    ul.append(li);
  }
}
const legendBody = document.getElementById('legend-body');
const legendKeys = document.getElementById('legend-keys');
const statusEl = document.getElementById('status');
function updateLegend(now) {
  const show = !live.busy && now - lastBusyAt >= 5;
  const o = show ? '1' : '0';
  if (legendBody.style.opacity !== o) legendBody.style.opacity = o;
  if (legendKeys.style.opacity !== o) legendKeys.style.opacity = o;   // keys fade with the rest of the legend
  // Status text is now handled by captions, keep it simple
  const text = live.busy ? 'active' : 'resting';
  if (statusEl.textContent !== text) statusEl.textContent = text;
  const c = live.busy ? '#FC1135' : '#8a8a8a';
  if (statusEl.dataset.c !== c) { statusEl.style.color = c; statusEl.dataset.c = c; }
}

// ---------- floating labels: continuous tour, 3 s hold, 0.5 s cross-fade ----------
const tag = document.getElementById('tag');
const tagLine = document.getElementById('tag-line');
const tagDot = document.getElementById('tag-dot');
const tagText = document.getElementById('tag-text');
const TAG_HOLD = 3;        // seconds a label stays up
const TAG_FADE = 0.5;      // cross-fade between labels
const IDLE_RESUME = 5;     // idle seconds before the tour comes back
const EMB_LABEL = (brain.embed || 2048).toLocaleString('en-US');       // 2,048
const VOCAB_LABEL = '248,320';   // possible next tokens scored by the output wall
// One short line each, as asked: the name in gold, then what it does.
const KINDS = [
  ['tokenizer', 'tokenizer', 'cuts your text into tokens'],
  ['embedding', 'embedding', `each token becomes ${EMB_LABEL} numbers`],
  ['full', 'full attention', 'compares each token with every earlier token · slower but sharper'],
  ['linear', 'linear attention', "keeps a running summary · fast, and it doesn't grow with the text"],
  ['shared', 'shared expert', 'works on every token'],
  ['grid', '256 experts', 'a router wakes 8 for each token'],
  ['output', 'output', `the output head scores all ${VOCAB_LABEL} tokens; one is picked`],
];
let kindIx = 0; let tagObj = null; let tagHoldUntil = 0; let tourActive = true;
let tagFade = null;   // { until } while a cross-fade is running; cancelled the instant Qwen4 goes busy
const v3 = new THREE.Vector3();
function toScreen(p) {
  v3.copy(p).project(camera);
  return { x: (v3.x + 1) / 2 * innerWidth, y: (1 - v3.y) / 2 * innerHeight, ok: v3.z < 1 && Math.abs(v3.x) < 1 && Math.abs(v3.y) < 1 };
}
function pickTag() {
  const [kind, name, detail] = KINDS[kindIx++ % KINDS.length];
  const ok = anchors[kind].filter((a) => {
    const s = toScreen(a.p);
    // Keep tour labels out of the legend's top-left corner box (16 px inset, ~32vw x ~45vh).
    const inLegend = s.x < innerWidth * 0.32 && s.y < innerHeight * 0.45;
    return s.ok && !inLegend && s.x > innerWidth * 0.12 && s.x < innerWidth * 0.78 && s.y > innerHeight * 0.2 && s.y < innerHeight * 0.85;
  });
  if (!ok.length) return null;
  const a = ok[Math.floor(Math.random() * ok.length)];
  return { a, name, detail };
}
function placeTag() {
  const s = toScreen(tagObj.a.p);
  const dx = innerHeight * 0.07; const dy = innerHeight * 0.065;
  const lx = s.x + dx; const ly = s.y - dy;
  tagDot.setAttribute('cx', s.x); tagDot.setAttribute('cy', s.y);
  tagLine.setAttribute('x1', s.x); tagLine.setAttribute('y1', s.y);
  tagLine.setAttribute('x2', lx); tagLine.setAttribute('y2', ly);
  tagText.style.left = `${lx + innerHeight * 0.006}px`;
  tagText.style.top = `${ly - innerHeight * 0.022}px`;
}
function setTagText(o) {
  tagText.replaceChildren(
    Object.assign(document.createElement('i'), { textContent: o.name }),
    document.createTextNode(` · ${o.detail}`)
  );
}
// Hide at once and forget any label or pending cross-fade. Called the moment Qwen4 goes busy.
function stopTag() {
  tagFade = null;
  tagObj = null;
  tag.style.opacity = '0';
  tagHoldUntil = 0;
}
function updateTag(now) {
  // The tour stops the instant Qwen4 is busy: no label left on screen, not even mid cross-fade.
  if (live.busy) { if (tagObj || tag.style.opacity !== '0') stopTag(); return; }
  // While the W-key walkthrough runs, the floating labels stay off: the tour's captions own the screen.
  if (walkthroughApi && walkthroughApi.isActive()) { if (tagObj || tagFade || tag.style.opacity !== '0') stopTag(); return; }
  // Not running yet: stay clear of the screen, and make sure nothing is left showing.
  if (!tourActive) { if (tagObj || tagFade || tag.style.opacity !== '0') stopTag(); return; }

  if (tagFade) {                       // mid cross-fade: swap at the halfway point, unless we were stopped
    if (now >= tagFade.until) {
      const next = tagFade.next; tagFade = null;
      if (next && !live.busy) { tagObj = next; setTagText(next); placeTag(); tag.style.opacity = '1'; tagHoldUntil = now + TAG_HOLD; }
    }
    return;
  }
  if (!tagObj) {
    if (now < tagHoldUntil) return;
    const o = pickTag();
    if (o) { tagObj = o; setTagText(o); placeTag(); tag.style.opacity = '1'; tagHoldUntil = now + TAG_HOLD; }
    else tagHoldUntil = now + 0.5;     // nothing on screen right now: retry soon
    return;
  }
  placeTag();                          // keep the leader line on the building as the city turns
  if (now >= tagHoldUntil) {
    const next = pickTag();
    tag.style.opacity = '0';
    if (next) tagFade = { next, until: now + TAG_FADE / 2 };
    else { tagObj = null; tagHoldUntil = now + 0.5; }
  }
}

// ---------- live data and captions ----------
const live = { busy: false, prompt: false, promptRate: 0, gain: 1, heat: 0, ok: false, readN: 0, wps: 0 };
let lastDecoded = null; let lastTask = null; let lastProcessed = 0; let lastT = 0;
let lastAcc = null; let lastDraft = null;
const pulses = [];   // running sweeps: { t0 start time (s), last layer lit, lit how many so far, tokens }
const LIVE_SWEEP_GAP = 0.4;
let lastSweepAt = -1e9;
let lastSweepLit = 0;   // layers lit by the last finished sweep, for the D overlay: always 40
// One token, or a whole message read in parallel, starts through the layers.
// from, to: layer indexes. The W tour runs one pass in pieces, pausing at its stops; everything else goes 1 to 40.
function startSweep(tokens = 1, delay = 0, from = 0, to = NL - 1, time = ROAD_TIME) {
  if (to >= from) pulses.push({ t0: performance.now() / 1000 + delay, from, to, time, last: from - 1, lit: 0, tokens });
}
let flash = 0;
let fpsReport = 0;
let lastBusyAt = -1e9;
let captionActive = false;
let captionTimeout = null;

const captionEl = document.getElementById('caption');
const captionTitle = document.getElementById('caption-title');
const captionDetail = document.getElementById('caption-detail');

function showCaption(title, detail) {
  if (captionActive && captionTitle.textContent === title && captionDetail.textContent === detail) return;
  captionTitle.textContent = title;
  captionDetail.textContent = detail;
  captionEl.style.opacity = '1';
  captionActive = true;
  if (tourActive) { tourActive = false; stopTag(); }   // the caption takes over: no label left on screen
}

function hideCaption() {
  if (!captionActive) return;
  captionEl.style.opacity = '0';
  captionActive = false;
  // Resume tour after 5 s idle (handled in updateLegend)
}

function updateCaption(now) {
  // While the W-key walkthrough runs, its own captions own the box: the live view's are held off completely.
  if (walkthroughApi && walkthroughApi.isActive()) return;
  // Priority while busy: MTP flash > high heat > writing > reading. Idle: hide and let the tour back in.
  if (flash > 0.3) {
    showCaption('drafts accepted', 'tokens guessed ahead and confirmed');
    return;
  }
  if (live.heat > 0.75 && live.busy) {
    showCaption('working hard', "the city glows with the GPU's heat and power draw");
    return;
  }
  if (live.busy && !live.prompt) {
    // Live: how fast it is writing. n_decoded counts tokens, not words.
    showCaption('writing', live.wps > 0 ? `one token at a time · ${Math.round(live.wps)} tokens per second` : 'one token at a time');
    return;
  }
  if (live.busy && live.prompt) {
    const n = live.readN > 0 ? `${live.readN.toLocaleString('en-US')} tokens` : 'tokens';
    showCaption('reading your message', `${n} · they go through all 40 layers together`);
    return;
  }
  // Idle: the caption goes away and the tour resumes once it has been quiet for 5 s.
  if (captionActive && now - lastBusyAt >= IDLE_RESUME) {
    hideCaption();
    tourActive = true;
  }
}

async function poll() {
  try {
    const r = await fetch(`/state?fps=${fpsReport.toFixed(1)}`, { headers: { 'x-mars-brain-token': TOKEN }, cache: 'no-store' });
    if (r.ok) ingest(await r.json());
  } catch { live.ok = false; }
  setTimeout(poll, 250);
}

function ingest(s) {
  const now = performance.now() / 1000;
  live.ok = s.llama_ok;
  if (live.busy) lastBusyAt = now;
  const slot = (s.slots || []).find((x) => x.is_processing) || null;
  const wasBusy = live.busy;
  live.busy = !!slot;
  if (!wasBusy && live.busy) lastBusyAt = now; // mark activity start
  if (slot) {
    const dec = slot.n_decoded || 0;
    if (slot.id_task !== lastTask) { lastTask = slot.id_task; lastDecoded = lastDecoded === null ? dec : 0; lastProcessed = 0; }
    live.task = slot.id_task;   // wordjourney.js: a new task is a new message
    live.prompt = dec === 0;
    const dp = (slot.n_prompt_tokens_processed || 0) - lastProcessed;
    if (lastT && dp > 0) live.promptRate = dp / Math.max(0.05, now - lastT);
    lastProcessed = slot.n_prompt_tokens_processed || 0;
    live.readN = lastProcessed;
    live.decoded = dec;   // wordjourney.js launches the return and output balls from this
    const k = dec - (lastDecoded ?? dec);
    if (lastT && dec > 0) {
      const inst = Math.max(0, k) / Math.max(0.05, now - lastT);
      live.wps = live.wps > 0 ? 0.7 * live.wps + 0.3 * inst : inst;
    }
    if (k > 0) {
      // Every token really crosses all 40 layers. At 80 tokens a second the sweeps would melt into one steady
      // light, so one is shown at most every LIVE_SWEEP_GAP seconds; each one lights all 40 layers, in order.
      if (now - lastSweepAt >= LIVE_SWEEP_GAP) { lastSweepAt = now; startSweep(); }
    }
    lastDecoded = dec;
  } else {
    live.prompt = false;
    live.wps = 0;
    if (lastDecoded === null) lastDecoded = 0;
  }
  lastT = now;
  const m = s.metrics || {};
  const acc = m.spec_decode_num_accepted_tokens_total; const dr = m.spec_decode_num_draft_tokens_total;
  if (acc !== undefined && dr !== undefined) {
    if (lastAcc !== null && acc > lastAcc && dr > lastDraft) flash = Math.max(flash, 0.35 + 0.9 * ((acc - lastAcc) / (dr - lastDraft)));
    lastAcc = acc; lastDraft = dr;
  }
  const g = (s.gpu || {})['0'];
  if (g) {
    const t = Math.min(1, Math.max(0, (g.temp - 40) / 40));
    const p = Math.min(1, Math.max(0, g.power / (g.limit || 280)));
    live.heat = 0.5 * t + 0.5 * p;
    live.gain = 0.75 + 0.6 * live.heat;
  }
}
poll();

// ---------- animation ----------
const light = (k, v) => { if (act[k] < v) act[k] = v; };
// A building pulse: sets how tall and how warm the attention/shared tower of layer l gets (0..1).
// Full-attention buildings lift a little more than the low linear boxes.
function lightBuilding(l, v) {
  const full = brain.layers[l].attn === 'full';
  const ka = l * PER + NE + 1, ks = l * PER + NE;
  light(ka, v); light(ks, v);
  bAct[ka] = Math.min(1, v * (full ? 1.15 : 0.9));   // full attention pulses a bit stronger
  bAct[ks] = Math.min(1, v * 0.9);
}
const solo = { l: -1, experts: [] };   // set by soloLayer(), read in step()
function soloLayer(l, experts = []) { solo.l = l; solo.experts = experts; }
function expertTop(l, e) {              // the roof of one expert tower, for the W tour's arrows
  const [ox, oz] = districtOrigin(l);
  return new THREE.Vector3(ox + (e % GRID) + 0.5, baseM[l * PER + e].elements[5], oz + Math.floor(e / GRID) + 0.5);
}
const randExpert = (l) => l * PER + Math.floor(Math.random() * NE);
const tmp = new THREE.Color();

// A layer at work on `tokens` tokens: the whole district lights up, 8 experts per token flash (picked at random: the
// real choice is not captured), and so do the shared expert and the attention building, tall or low.
function lightLayer(l, tokens = 1) {
  dact[l] = 1;
  lightBuilding(l, 1);
  const picked = new Set(); const want = (brain.experts_used || 8) * Math.min(tokens, 4);
  while (picked.size < want) picked.add(randExpert(l));
  for (const k of picked) light(k, 1);
}
// A token comes out of the ring into layer 1: the district gets to work, then the sweep runs on to layer 40.
function enterLayer1(tokens = 1, sweep = true) { lightLayer(0, tokens); if (sweep) startSweep(tokens, 0.25); }

function step(dt, now) {
  // Idle shimmer: a few towers glint, slower and fewer while busy.
  const glints = live.busy ? 2 : 6;
  for (let i = 0; i < glints; i++) { const k = Math.floor(Math.random() * N); light(k, 0.25 + 0.35 * Math.random()); decay[k] = Math.min(decay[k], 3.2); }

  // Each sweep lights every layer from 1 to 40, in order, in ROAD_TIME seconds. Layers that fall between two frames
  // are caught up, never skipped.
  for (let i = pulses.length - 1; i >= 0; i--) {
    const p = pulses[i];
    if (now < p.t0) continue;
    const at = Math.min(p.to, p.from + Math.floor(((now - p.t0) / p.time) * (p.to - p.from + 1)));
    for (let l = p.last + 1; l <= at; l++) { lightLayer(l, p.tokens); p.lit++; }
    p.last = at;
    if (at >= p.to) { if (p.from === 0 && p.to === NL - 1) lastSweepLit = p.lit; pulses.splice(i, 1); }
  }
  if (pulses.length > 400) pulses.splice(0, pulses.length - 400);

  // The W tour's experts step: in one layer only the named experts and the shared one are lit, nothing else.
  if (solo.l >= 0) {
    const k0 = solo.l * PER;
    dact[solo.l] = 0;
    for (let e = 0; e < PER; e++) act[k0 + e] = 0;
    for (const e of solo.experts) act[k0 + e] = 1;
    act[k0 + NE] = 1;
  }

  flash = Math.max(0, flash - dt * 1.4);

  // Colours.
  const gain = live.gain;
  for (let k = 0; k < N; k++) {
    const d = k % PER < NE ? dact[(k / PER) | 0] * 0.75 : 0;          // a working district: all its towers brighten
    let a = act[k];
    if (a > 0.001) { a *= Math.exp(-decay[k] * dt); act[k] = a; } else { a = 0; act[k] = 0; }
    const b = k * 3; const w = Math.min(1, a);
    const r0 = base[b] + (WORK_E.r - base[b]) * d, g0 = base[b + 1] + (WORK_E.g - base[b + 1]) * d, b0 = base[b + 2] + (WORK_E.b - base[b + 2]) * d;
    let r = r0 + (hot[b] - r0) * w;
    let g = g0 + (hot[b + 1] - g0) * w;
    let bl = b0 + (hot[b + 2] - b0) * w;
    const f = flash * (0.25 + 0.75 * w);
    r += (WHITE.r - r) * f * 0.5; g += (WHITE.g - g) * f * 0.5; bl += (WHITE.b - bl) * f * 0.5;
    colors[b] = r * gain; colors[b + 1] = g * gain; colors[b + 2] = bl * gain;
  }
  mesh.instanceColor.needsUpdate = true;

  // Buildings grow about 15% taller and settle back over ~0.5 s (decay 6 => e-fold in 1/6 s, gone in ~0.5 s).
  // Only the attention building and its shared-expert column move: 2 instances per layer, and the matrix is
  // written only while a layer is still moving, so an idle city costs nothing here.
  const SETTLE = 6.0;
  let moved = false;
  for (let l = 0; l < NL; l++) {
    const ka = l * PER + NE + 1, ks = l * PER + NE;
    let a = bAct[ka], s = bAct[ks];
    a = a > 0.002 ? a * Math.exp(-SETTLE * dt) : 0;
    s = s > 0.002 ? s * Math.exp(-SETTLE * dt) : 0;
    bAct[ka] = a; bAct[ks] = s;
    // Write when moving now, or once more to put the building back at its resting height.
    if (a > 0 || bMoving[ka]) { m4.copy(baseM[ka]); if (a > 0) m4.elements[5] *= 1 + 0.15 * a; mesh.setMatrixAt(ka, m4); moved = true; }
    if (s > 0 || bMoving[ks]) { m4.copy(baseM[ks]); if (s > 0) m4.elements[5] *= 1 + 0.15 * s; mesh.setMatrixAt(ks, m4); moved = true; }
    bMoving[ka] = a > 0; bMoving[ks] = s > 0;
  }
  if (moved) mesh.instanceMatrix.needsUpdate = true;

  // District glow: purple at rest, toward red when busy and when the 3090 runs hot.
  for (let l = 0; l < NL; l++) {
    dact[l] *= Math.exp(-4 * dt);
    const a = Math.min(1, dact[l] + flash * 0.4);
    tmp.copy(PURPLE).lerp(RED, Math.min(1, a * 0.8 + live.heat * 0.5));
    glows[l].material.color.copy(tmp);
    glows[l].material.opacity = (0.16 + 0.12 * live.heat) + 0.55 * a;
    // The district number stays visible always, and brightens a little as its layer is crossed.
    const n = nums[l];
    n.sprite.material.opacity = Math.min(1, n.base + 0.5 * a);
  }
}

// ---------- camera: slow auto-rotate, one turn in 150 s ----------
let angle = 0.6;
let framing = null;   // framing.js: how far back the camera must be at each angle to keep the whole journey in view
let skyFraming = null;                 // the same, with the high sky above the tower in view too
let skyView = 0;                       // 0 = city view, 1 = looking up to include the sky; eases between the two
const SKY_LOOK = 22;                   // how much higher the camera looks while words are in the sky
function moveCamera(dt, now) {
  // While the W-key walkthrough runs, it owns the camera completely: skip the orbit so nothing fights for it.
  if (walkthroughApi && walkthroughApi.isActive()) return;
  angle += dt * ((2 * Math.PI) / 150);
  // Orbit around the scene center (not origin), at the distance that fits the whole scene
  const centerY = sceneBBox.center.y + 8;  // look slightly above ground level for better view
  if (!framing) {
    const make = (up, sky) => makeFraming({ NL, GRID, COLS, PITCH_X, districtOrigin, camera, minDist: fitDistance, sky,
      target: { x: sceneBBox.center.x, y: centerY + up, z: sceneBBox.center.z }, rise: R * 0.3 - up });
    framing = make(0, false); skyFraming = make(SKY_LOOK, true);
  }
  // Words falling in or rising out: pull back and look up until they are gone, then settle on the city again.
  const want = journeyApi && journeyApi.words.inSky() ? 1 : 0;
  skyView += (want - skyView) * (1 - Math.exp(-dt * (want ? 3.5 : 1.2)));
  const dist = framing(angle) * (1 - skyView) + skyFraming(angle) * skyView;
  camera.position.set(
    sceneBBox.center.x + Math.cos(angle) * dist,
    centerY + R * 0.3 + Math.sin(now * 0.05) * R * 0.02,  // gentle vertical oscillation
    sceneBBox.center.z + Math.sin(angle) * dist
  );
  camera.lookAt(sceneBBox.center.x, centerY + SKY_LOOK * skyView, sceneBBox.center.z);
}

// ---------- loop, capped at 30 fps ----------
let last = performance.now(); let running = true;
// Rolling one-second fps average. A ring of per-frame timestamps, pruned to the last 1000 ms, so the number is a
// genuine trailing average and moves every frame instead of snapping once a second when a window resets.
const fpsStamps = [];
let fpsNow = 0;          // real frames per second over the last second, shown in the D overlay
function trackFps(t) {
  fpsStamps.push(t);
  while (fpsStamps.length > 1 && t - fpsStamps[0] >= 1000) fpsStamps.shift();
  const span = t - fpsStamps[0];
  // Only trust it once a full second has accumulated; before that the window is too short to be meaningful.
  fpsNow = span > 0 ? ((fpsStamps.length - 1) * 1000) / span : 0;
  fpsReport = fpsNow;   // feed the same number to /state; it was declared but never assigned, so the bridge saw 0.0
}
renderer.setAnimationLoop((t) => {
  if (!running) return;
  if (t - last < 1000 / FPS - 2) return;
  const dt = Math.min(0.1, (t - last) / 1000);
  last = t;
  const now = t / 1000;

  // Wrap animation step in try/catch so a crash doesn't kill the loop. The catch reports through debugError(),
  // which collapses repeats, because an error thrown every frame would otherwise grow the array without bound.
  try {
    step(dt, now);
  } catch (e) {
    debugError(`step() error: ${e && e.message ? e.message : e}`);
  }

  moveCamera(dt, now);

  try {
    if (journeyStep) journeyStep(dt, now);   // journey stations, once loaded (includes the T-key test balls)
  } catch (e) {
    debugError(`journeyStep() error: ${e && e.message ? e.message : e}`);
  }

  renderer.render(scene, camera);
  updateLegend(now);
  updateCaption(now);
  updateTag(now);
  updateDebug(now);
  trackFps(t);
});

renderer.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); setTimeout(() => location.reload(), 5000); });

// ---------- hidden exit: hold Esc for 2 s ----------
let escTimer = null;
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.repeat || escTimer) return;
  escTimer = setTimeout(async () => {
    running = false;
    renderer.setAnimationLoop(null);
    document.body.style.visibility = 'hidden';
    try { await fetch('/quit', { method: 'POST', headers: { 'x-mars-brain-token': TOKEN } }); } catch { /* bridge already gone */ }
  }, 2000);
});
addEventListener('keyup', (e) => { if (e.key === 'Escape') { clearTimeout(escTimer); escTimer = null; } });

// ---------- debug overlay: press D to toggle ----------
const debugEl = document.getElementById('debug');
let debugVisible = false;
let lastDebugUpdate = 0;
addEventListener('keydown', (e) => {
  if (e.key === 'd' || e.key === 'D') {
    debugVisible = !debugVisible;
    debugEl.style.display = debugVisible ? 'block' : 'none';
  }
});

// ---------- ball size tuning: [ and ] keys, and T to preview the whole word journey ----------
// One size for every ball in the scene. setBallSize() resizes the balls and their trails together, so
// entrance, output and return balls can never drift apart again.
let currentBallSize = BALL_SIZE;
addEventListener('keydown', (e) => {
  if (!journeyApi || !journeyApi.balls) return;   // journey not loaded yet
  if (e.key === '[') {
    currentBallSize = Math.max(0.25, currentBallSize - 0.25);
    journeyApi.balls.setBallSize(currentBallSize);
    console.log(`[MARS] ball size -> ${currentBallSize.toFixed(2)} (all balls)`);
  } else if (e.key === ']') {
    currentBallSize = Math.min(6, currentBallSize + 0.25);
    journeyApi.balls.setBallSize(currentBallSize);
    console.log(`[MARS] ball size -> ${currentBallSize.toFixed(2)} (all balls)`);
  } else if (e.key === 't' || e.key === 'T') {
    // Words fall in, then one token at a time goes round and out: the same code real activity uses (wordjourney.js).
    if (e.repeat || (walkthroughApi && walkthroughApi.isActive())) return;
    showCaption('demo', 'cyan words in · white token ball back to the ring, gold after it · magenta token text out');
    lastBusyAt = performance.now() / 1000 + 11;    // keep the caption up until the last word has gone
    journeyApi.words.demo();
  }
});

// ---------- W: the guided walkthrough ----------
// A scripted 10-step tour (just under 2 minutes) that follows "I fed the" through every station of the model. While it runs,
// journey.js returns early from its step() so the live animation is paused and the tour owns the frame; the auto
// captions are held off too (see updateCaption), so only the tour's own captions are on screen. W again leaves.
addEventListener('keydown', (e) => {
  if ((e.key !== 'w' && e.key !== 'W') || e.repeat) return;
  if (!walkthroughApi) { 
    console.log('[MARS] walkthrough not loaded');
    showCaption('walkthrough not installed', 'build it as a separate task');
    return; 
  }
  walkthroughApi.toggle();
});

function updateDebug(now) {
  if (!debugVisible) return;
  // Rebuild at most 4 times a second. This is a text panel nobody reads frame by frame, and rebuilding innerHTML
  // every frame was measurable work competing with the render for the same frame budget.
  if (now - lastDebugUpdate < 0.25) return;
  lastDebugUpdate = now;
  const idleSec = (now - lastBusyAt).toFixed(1);
  const tourLabel = tagObj ? `${tagObj.name} · ${tagObj.a.l < 0 || tagObj.a.l >= NL ? 'station' : `layer ${tagObj.a.l + 1}`}` : 'none';
  const status = live.busy ? `BUSY (${live.prompt ? 'reading' : 'writing'})` : 'IDLE';
  let html = `<b>Build:</b> ${BUILD_VERSION}<br>`;
  // Real measured fps over the last second, not the cap. The loop targets FPS, so this should sit just under it.
  const fpsCol = fpsNow >= FPS * 0.9 ? '#0f0' : (fpsNow >= FPS * 0.6 ? '#ff0' : '#f00');
  html += `<b>FPS:</b> <span style="color:${fpsCol}">${fpsNow.toFixed(1)}</span><br>`;
  html += `<b>Status:</b> ${status}<br>`;
  html += `<b>Idle for:</b> ${idleSec}s<br>`;
  html += `<b>Tour label:</b> ${tourLabel}<br>`;
  html += `<b>Tour active:</b> ${tourActive ? 'yes' : 'no'}<br>`;
  html += `<b>Caption active:</b> ${captionActive ? 'yes' : 'no'}<br>`;
  html += `<b>Journey:</b> ${journeyStep ? 'loaded' : 'not loaded'}<br>`;
  if (journeyApi && journeyApi.balls) {
    const activeCount = journeyApi.balls.countActive();
    const ballHeight = FLY_Y.toFixed(2);
    const c = journeyApi.ballCounts();
    html += `<b>Ball size:</b> ${currentBallSize.toFixed(2)} (press [ or ] to resize all balls)<br>`;
    html += `<b>Balls in flight:</b> ${activeCount}<br>`;
    html += `<b>Words falling:</b> ${c.words} &nbsp; <b>Entrance balls:</b> ${c.entrance}<br>`;
    html += `<b>Output balls:</b> ${c.output} &nbsp; <b>Return balls:</b> ${c.ret}<br>`;
    html += `<b>Last sweep lit:</b> ${lastSweepLit} of ${NL} layers<br>`;
    html += `<b>Ball height:</b> y=${ballHeight} (road surface + half ball + 0.5)<br>`;
  }
  if (debugErrors.length > 0) {
    // Total occurrences, not array length: a repeated error counts once per occurrence but lists once.
    const total = debugErrors.reduce((n, e) => n + (e.count || 1), 0);
    html += `<br><b style="color:#f00">Errors (${total}):</b><br>`;
    for (const e of debugErrors.slice(-3)) {
      const times = e.count > 1 ? ` (x${e.count})` : '';
      html += `${e.msg}${times}<br>at ${e.src}:${e.line}<br>`;
    }
  }
  debugEl.innerHTML = html;
}

// ---------- journey stations (tokenizer gate, embedding slab, output wall) ----------
// journey.js exports init(deps): it receives everything it needs from this file and imports nothing back,
// so there is no circular import. Loaded here, after the scene is built; any failure lands in debugErrors
// and shows in the D overlay instead of being swallowed.
let journeyApi = null;         // the whole journey object: step(), balls, ballCounts(), road, walkthrough
let journeyStep = null;        // just the per-frame function
let journeyRoad = null;        // the 40 road waypoints, filled in once journey.js is up
let walkthroughApi = null;     // walkthrough.js: the W-key guided tour
// Hooks the walkthrough calls through journey.js. They are defined here so the tour can drive the same caption
// box, building lights and pulse sweep the live view uses, instead of duplicating them.
function walkShowCaption(title, detail) { showCaption(title, detail); }
function walkHideCaption() { hideCaption(); }
function walkLightBuilding(layerIx, v) { lightBuilding(layerIx, v); }
function walkPulseSweep() { startSweep(); }
try {
  const m = await import('./journey.js');
  const j = m.init({ scene, camera, brain, NL, GRID, R, anchors, live, hash, districtOrigin, glowTex,
                     COLS, PITCH_X, ROWS, PITCH_Z, STATION_BASE,
                     showCaption: walkShowCaption, hideCaption: walkHideCaption,
                     lightBuilding: walkLightBuilding, pulseSweep: walkPulseSweep, enterLayer1, lightLayer, startSweep, soloLayer, expertTop });
  // Keep the whole object. Taking only j.step loses .balls, which is why [ and ] never resized anything before
  // this fix.
  journeyApi = j;
  journeyStep = j.step;
  journeyRoad = j.road || null;
  walkthroughApi = j.walkthrough || null;   // walkthrough.js: the W-key guided tour
} catch (e) {
  debugErrors.push({ msg: `journey.js failed to load or init: ${e && e.message ? e.message : e}`, src: location.href, line: 0 });
  console.error('journey.js failed:', e);
}
