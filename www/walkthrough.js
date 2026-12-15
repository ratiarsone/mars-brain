// The W-key walkthrough: a scripted 10-step tour (just under 2 minutes) that follows one prompt - "I fed the" - from deep space through every
// station of the model, and the answer back out, so a visitor sees the whole pipeline without waiting for Qwen4 to answer.
//
// It owns nothing that the live view needs: all its geometry (token balls, words, the output bar
// chart) is created once at startup and hidden again on exit, so pressing W twice returns the scene
// exactly as it was. While it runs, brain.js pauses the live animation and holds its auto captions off.
//
//   init(deps)     - build the geometry, return the controller
//   toggle()       - start or stop the tour (W key)
//   step(dt, now)  - per-frame driver, called from journey.js only while the tour is active
//   isActive()     - true while the tour owns the screen
//
// The camera is moved by writing camera.position and a look-at target every frame. brain.js's own moveCamera()
// is skipped while the tour runs (see its guard), so nothing fights for the camera; when the tour ends, the live
// orbit resumes from wherever it left off. Nothing here imports brain.js: everything it needs arrives through deps.

import * as THREE from 'three';
import { makeWordPool, WORD_IN, WORD_OUT } from './wordsprites.js';
import { makeTourCaption, FADE, BOX_HALF_H, BOX_HALF_W } from './tourcaption.js';
import { GOLD, FLY_Y, ROOF_FLY_Y, RING_HEIGHT, CHAT_HEIGHT, BALL_SIZE } from './entrance.js';

const UP = new THREE.Vector3(0, 1, 0);        // axis for the slow camera drift around each step's point of interest
const PROMPT = ['I', ' fed', ' the'];        // the example prompt, cut into three tokens as a tokenizer would
const ANSWER = 'cat';                        // ... and the made-up word the model picks next
const STOP_MOVE = 3.4;                       // ... and to a layer stop: the camera rises on the way, so the light can be followed
const MOVE_TIME = 2.4;                       // seconds the camera takes to glide between steps
const EXPERTS = 8;                           // brain.experts_used: how many of the 256 experts wake per word
const CHART_N = 12, CHART_STEP = 1.6, CHART_H = 7;   // the output step's bars: how many, spacing, tallest
// The chosen token's two ways, in seconds from the start of the split step (the 'again' step carries on the same clock).
const SPLIT_AT = 4.2, GO_AT = 10.2, FLY_TIME = 6.5, SPLIT_DUR = GO_AT + FLY_TIME + 0.2;   // it splits; both copies fly; next step
const DROP_AT = SPLIT_DUR + 4.5, DROP_LEN = 1.2, HOP_LEN = 1.4;       // the ball goes through the ring, then into layer 1
const RING_AT = DROP_AT + DROP_LEN * 0.62;                            // the moment it is level with the ring: gold from here on
const RISE_AT = SPLIT_DUR + 10, RISE_LEN = 5;                         // then the word rises from the chat panel into space
const SPACE_Y = 230;                         // where the tour's words come from and go to: far above the city (tower 12)
const FALL_FROM = 1.8, FALL_GAP = 0.06, FALL_TIME = 4.6;   // s: first word, between words, fall
const WORD_NEAR = 0.2;                       // size of a word at the chat panel, next to its size in space
// Where a step's subject goes: x from, x to, y from, y to, as fractions of half the screen (0 = middle, 1 = edge).
const ZONES = {
  below: [-0.8, 0.8, -0.94, -BOX_HALF_H - 0.04],
  above: [-0.5, 0.8, BOX_HALF_H + 0.04, 0.92],
  belowRight: [0, 0.75, -0.94, -BOX_HALF_H - 0.04],  // beside the arrow, not under it
  whole: [-0.94, 0.94, -0.9, 0.9],                  // all around the caption: the last step's city
  right: [BOX_HALF_W + 0.04, 0.96, -0.86, 0.86],
};
const DRIFT = 0.06;                          // radians the camera sways around each step's point of interest

// ---------------------------------------------------------------------------
// The ten steps. The three layer stops in the middle are picked at random each time (pickStops).
// Each step names where the camera looks (focus), the direction it looks from (cam, an offset from focus),
// what the caption says, and which visual effect fires while the step is on screen.
//   zone: the part of the screen, clear of the caption in the middle, where the subject goes (ZONES)
//   fit: the subject's outline. The camera backs away along cam, and the picture is shifted, until it fills that zone.
//   cap: [from, to] seconds the caption is up, if not from the end of the glide until just before the next one
//   fx:  'arrive' | 'cut' | 'ring' | 'stop' | 'wall' | 'split' | 'again' | 'done'
// ---------------------------------------------------------------------------
function buildSteps(d, stops) {
  const L = d.layout, G = d.GRID;
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const centre = (i) => {                    // centre of district i, at ground level
    const [ox, oz] = d.districtOrigin(i);
    return V(ox + G / 2, 0, oz + G / 2);
  };
  const l1 = centre(0);
  const TX = L.LASER_X, TZ = L.LASER_Z;      // the tower: chat panel on top, ring around it, mast = tokenizer
  const tower = [V(TX, 0, TZ), V(TX - 6, RING_HEIGHT, TZ), V(TX + 6, RING_HEIGHT, TZ), V(TX - 6, ROOF_FLY_Y + 6, TZ), V(TX + 6, ROOF_FLY_Y + 6, TZ)];
  const wall = [V(L.OUT_X - G / 2, 0, L.OUT_Z), V(L.OUT_X + G / 2, 0, L.OUT_Z), V(L.OUT_X - G / 2, 9, L.OUT_Z), V(L.OUT_X + G / 2, 9, L.OUT_Z)];
  const half = CHART_N * CHART_STEP / 2 + 1, cz = d.chartZ;
  const chart = [V(L.OUT_X - half, 0, cz), V(L.OUT_X + half, 0, cz), V(L.OUT_X - half, CHART_H + 1, cz), V(L.OUT_X + half, CHART_H + 1, cz)];
  const city = [0, 7, 32, 39].map((i) => centre(i)).flatMap((c) => [V(c.x - 10, 0, c.z - 9), V(c.x + 13, 0, c.z + 9), V(c.x + 11, 13, c.z)]);
  const acrossBack = V(L.OUT_X - TX, 0, L.OUT_Z - TZ).normalize();      // from the tower toward the output wall

  return [
    // The camera stands by the tower, looks up into space, and comes down with the words (trackArrive).
    { name: 'arrive', fx: 'arrive', dur: FALL_FROM + 2 * FALL_GAP + FALL_TIME + 2.6, zone: 'above',
      focus: V(TX, CHAT_HEIGHT - 2, TZ), cam: V(14, 9, -20), fit: [V(TX, CHAT_HEIGHT - 1, TZ), V(TX - 8, ROOF_FLY_Y + 5, TZ - 6), V(TX + 8, ROOF_FLY_Y + 5, TZ + 6)],
      title: 'Your message', detail: 'Your words arrive from outside the model.' },

    { name: 'tokenizer', fx: 'cut', dur: 10, zone: 'belowRight',
      focus: V(TX, CHAT_HEIGHT - 3, TZ), cam: V(18, 6, -16), fit: [...tower.slice(0, 3), V(TX - 9, ROOF_FLY_Y + 5, TZ - 6), V(TX + 9, ROOF_FLY_Y + 5, TZ + 6)],
      title: 'Tokenizer', detail: 'The tokenizer cuts your words into tokens: whole words or pieces of words.' },

    { name: 'embedding', fx: 'ring', dur: 10.5, zone: 'below',
      focus: V(TX, 5, TZ + 6), cam: V(26, 14, -14), fit: [...tower.slice(0, 3), V(l1.x, 0, l1.z), V(TX, CHAT_HEIGHT + 2, TZ)],
      title: 'Embedding', detail: 'Each token becomes 2,048 numbers as it passes through the ring. All of them enter layer 1 together.' },

    ...stops,

    { name: 'output', fx: 'wall', dur: 10, zone: 'below',
      focus: V(L.OUT_X, 4, (L.OUT_Z + cz) / 2), cam: V(-9, 12, 26), fit: [...wall, ...chart],
      title: 'Output wall', detail: 'The output head scores all 248,320 possible tokens and picks the next one. These bars are for show.' },

    // The token flashes at the wall and splits. Both copies hang there while the caption is up, then fly together; the
    // camera goes with them and ends exactly where the next step begins (trackSplit).
    { name: 'split', fx: 'split', zone: 'above', dur: SPLIT_DUR, cap: [MOVE_TIME, GO_AT - FADE - 0.1],
      focus: V(L.OUT_X, 8, L.OUT_Z), cam: acrossBack.clone().multiplyScalar(40).add(V(-acrossBack.z * 10, 14, acrossBack.x * 10)),
      fit: [...wall, V(L.OUT_X - acrossBack.z * 17, 22, L.OUT_Z + acrossBack.x * 17), V(L.OUT_X + acrossBack.z * 17, 22, L.OUT_Z - acrossBack.x * 17)],
      title: 'One token, two ways', detail: 'The chosen token goes two ways: as text to your chat, and back into the model to make the next token.' },

    // The ball goes through the ring into layer 1; then the camera looks up after the word (trackAgain).
    { name: 'again', fx: 'again', zone: 'below', dur: RISE_AT - SPLIT_DUR + RISE_LEN + 0.3, cap: [0.3, RISE_AT - SPLIT_DUR - FADE - 0.1],
      focus: V(TX, 5, TZ + 6), cam: V(30, 18, -26), fit: [...tower.slice(0, 3), V(l1.x - 8, 0, l1.z + 2), V(l1.x + 8, 0, l1.z + 2), V(TX, ROOF_FLY_Y + 8, TZ)],
      title: 'And again', detail: 'The new token goes back through the embedding, and the model runs again for the next one.' },

    { name: 'done', fx: 'done', dur: 6, zone: 'whole', cap: [MOVE_TIME, Infinity],
      focus: V(0, 0, 16), cam: V(d.R * 0.4, d.R * 0.45, d.R * 0.75), fit: [...city, ...wall, V(TX, CHAT_HEIGHT + 3, TZ)],
      title: 'Qwen4 · 35B', detail: '35 billion parameters, about 3 billion awake per token. Press W again to leave.' },
  ];
}
export function init(deps) {
  const { scene, camera, layout, brain, NL, GRID, R, districtOrigin } = deps;
  const L = layout;
  const chartZ = L.OUT_Z + 6;                         // the output step's bars stand just in front of the wall
  // Three layers, new ones every time W is pressed: one with linear attention, one with full attention, and any third
  // one for the experts. Sorted, so the token only ever moves forward.
  function pickStops() {
    const any = (list) => list[Math.floor(Math.random() * list.length)];
    const ids = brain.layers.map((_, i) => i);
    const linear = any(ids.filter((i) => brain.layers[i].attn !== 'full'));
    const full = any(ids.filter((i) => brain.layers[i].attn === 'full'));
    const experts = any(ids.filter((i) => i !== linear && i !== full));
    return [makeStop('linear', linear), makeStop('full', full), makeStop('experts', experts)].sort((a, b) => a.layer - b.layer);
  }
  function makeStop(kind, layer) {
    const [ox, oz] = districtOrigin(layer);
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    const bx = ox + GRID + 3, az = oz + GRID * 0.25, sz = oz + GRID * 0.72;      // attention building, shared expert
    const box = (x, z, w, h, dz) => [V(x - w, 0, z - dz), V(x + w, 0, z - dz), V(x - w, h, z - dz), V(x + w, h, z - dz), V(x - w, 0, z + dz), V(x + w, 0, z + dz)];
    const s = { name: `${kind} at layer ${layer + 1}`, fx: 'stop', kind, layer, move: STOP_MOVE, lift: 26, dur: STOP_MOVE + 9, zone: 'right' };
    if (kind === 'linear') return { ...s, focus: V(bx, 1.6, az), cam: V(10, 12, -20), fit: box(bx, az, 2, 5, 3.2), points: [V(bx, 2, az)],
      title: `Linear attention · layer ${layer + 1}`,
      detail: "Linear attention: keeps a running summary of everything so far. Fast, and it doesn't grow as the text gets longer. 30 of the 40 layers work this way." };
    if (kind === 'full') return { ...s, focus: V(bx, 6, az), cam: V(16, 12, -30), fit: box(bx, az, 2, 16, 2), points: [V(bx, 8, az)],
      title: `Full attention · layer ${layer + 1}`,
      detail: 'Full attention: compares this token with every earlier token. Slower but sharper. 1 layer in 4 works this way.' };
    const experts = pickExperts(layer);
    // Arrows: the shared column first, then each expert as it lights. brain.js: 16 rows of 16, one unit apart.
    const points = [V(bx, 6.5, sz), ...experts.map((e) => deps.expertTop(layer, e))];
    return { ...s, zone: 'below', points, experts, focus: V(ox + GRID / 2 + 3, 1, oz + GRID / 2), cam: V(-5, 26, -24),
      fit: [V(ox - 1, 0, oz - 1), V(ox - 1, 0, oz + GRID + 1), V(ox + GRID, 0, oz - 1), ...box(bx, sz, 2, 8, 2)],
      title: `Experts · layer ${layer + 1}`,
      detail: 'Experts: each layer has 256 small experts. A router wakes 8 for this token. The pink shared expert works on every token.' };
  }
  let steps = [];
  const caption = makeTourCaption();

  // ------------------------------------------------------------------ state
  let active = false;
  let stepIx = 0;          // index of the step on screen
  let stepT = 0;           // seconds spent in the current step
  let moving = false;      // camera is gliding toward the next step's framing
  let moveT = 0;
  let finished = false;
  let passAt = 0;          // the layer the token has reached in this pass (index)

  const fromPos = new THREE.Vector3(), fromTgt = new THREE.Vector3();
  const shift = new THREE.Vector2(), fromShift = new THREE.Vector2(), toShift = new THREE.Vector2(), stepShift = new THREE.Vector2();   // picture shift, see frameStep
  const toPos = new THREE.Vector3(), toTgt = new THREE.Vector3(), toOff = new THREE.Vector3();
  const curPos = new THREE.Vector3(), curTgt = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();   // where the camera is pointing this frame
  const tmpDir = new THREE.Vector3();       // scratch: the camera's current forward direction, for start()

  // ------------------------------------------------------------------ geometry: the three prompt tokens
  // One additive sprite per token, hidden until the tokenizer step makes them out of the words.
  const tokenSprites = PROMPT.map((text, i) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: deps.balls.tokenTex, blending: THREE.AdditiveBlending,
      transparent: true, depthWrite: false, depthTest: false, fog: false, opacity: 0,
    }));
    const size = BALL_SIZE * 2.6;
    s.scale.set(size, size, 1);
    s.position.set(L.LASER_X, CHAT_HEIGHT, L.LASER_Z);
    s.visible = false;
    scene.add(s);
    return s;
  });

  // ------------------------------------------------------------------ geometry: the words in space
  // Cyan for the prompt coming in, magenta for the answer going out. Made up, like every word on this page.
  const spaceWords = makeWordPool(scene, PROMPT.length + 1);
  const promptWords = PROMPT.map((text, i) => { spaceWords.setWord(spaceWords.pool[i], WORD_IN, text.trim()); return spaceWords.pool[i]; });
  const replyWord = spaceWords.pool[PROMPT.length];
  spaceWords.setWord(replyWord, WORD_OUT, ANSWER);

  // ------------------------------------------------------------------ the eight experts that wake
  // The experts stop lights the city's own towers (deps.soloLayer), so there is no extra geometry. One expert per
  // pair of rows, the tallest there that is not right beside the previous pick, so all eight can be seen.
  function pickExperts(layer) {
    const picked = [];
    for (let i = 0; i < EXPERTS; i++) {
      const rows = GRID / EXPERTS;
      let best = -1, bestH = -1;
      for (let e = i * rows * GRID; e < (i + 1) * rows * GRID; e++) {
        if (i > 0 && Math.abs((e % GRID) - (picked[i - 1] % GRID)) < 3) continue;
        const h = deps.hash(layer, e);                 // the same hash brain.js sizes the towers with
        if (h > bestH) { bestH = h; best = e; }
      }
      picked.push(best);
    }
    return picked;
  }

  // ------------------------------------------------------------------ geometry: the output bar chart
  // A small stand of bars in front of the output wall, one per candidate word. The tallest is the chosen one.
  const chartMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(GOLD), transparent: true, opacity: 0, fog: false, blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  chartMat.color.set(0xffffff);                        // the colour is per bar: the winner bright, the rest dim
  const chartMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1.1, 1, 1.1).translate(0, 0.5, 0), chartMat, CHART_N);
  chartMesh.visible = false;
  for (let i = 0; i < CHART_N; i++) chartMesh.setColorAt(i, new THREE.Color(GOLD).multiplyScalar(i === 0 ? 1.6 : 0.45));
  scene.add(chartMesh);
  // Heights as fractions of the tallest bar: the winner is obvious, the rest are plausible runners-up.
  const chartH = [1.0, 0.62, 0.55, 0.44, 0.38, 0.31, 0.26, 0.22, 0.18, 0.15, 0.12, 0.09];
  const chartX = L.OUT_X - (CHART_N - 1) * CHART_STEP / 2;   // centred on the wall

  // ------------------------------------------------------------------ helpers
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const lerp = (a, b, k) => a + (b - a) * k;

  // Park every visual at rest. Runs whenever a step ends, so a step never leaves anything behind for the next one.
  function resetVisuals() {
    for (const s of tokenSprites) { s.visible = false; s.material.opacity = 0; }
    if (deps.soloLayer) deps.soloLayer(-1);
    for (const s of tokenSprites) s.scale.setScalar(BALL_SIZE * 2.6);
    wordTrail.hide(); ballTrail.hide();
    landedWords = 0;
    for (const w of spaceWords.pool) { w.visible = false; w.material.opacity = 0; }
    chartMesh.visible = false; chartMat.opacity = 0;
  }
  // ------------------------------------------------------------------ the steps' effects
  // Each runs every frame while its step is on screen. t is seconds into the step, so effects can time themselves.
  const span = (t, from, len) => Math.min(1, Math.max(0, (t - from) / len));   // 0..1 over len seconds
  const TX = L.LASER_X, TZ = L.LASER_Z;
  const parkY = (i) => RING_HEIGHT + 1.6 + i * 1.6;   // the tokens wait one above the other on the mast, over the ring
  const show = (s, o) => { s.visible = o > 0; s.material.opacity = o; };

  // ---- words in space. h = 0 at the chat panel, 1 in deep space. They are slow and small near the panel.
  const WORD_Y = ROOF_FLY_Y + 2.5;
  const spaceY = (h) => lerp(WORD_Y, SPACE_Y, h);
  const spaceScale = (h) => lerp(WORD_NEAR, 1, h);
  const fallH = (t, i) => Math.pow(1 - span(t, FALL_FROM + i * FALL_GAP, FALL_TIME), 1.8);
  const right = new THREE.Vector3();                  // the camera's right, so the sentence reads left to right

  let landedWords = 0;
  function fxArrive(t) {
    // The three words of the prompt fall side by side out of space and stop just above the chat panel.
    right.setFromMatrixColumn(camera.matrixWorld, 0);
    promptWords.forEach((w, i) => {
      const t0 = FALL_FROM + i * FALL_GAP, h = fallH(t, i), scale = spaceScale(h);
      w.position.set(TX, spaceY(h), TZ).addScaledVector(right, (i - 1) * 34 * scale);
      spaceWords.setScale(w, scale);
      show(w, span(t, t0, 0.7));
      if (t >= t0 + FALL_TIME * 0.85 && landedWords === i) { landedWords++; deps.entrance.flashChatPanel(); }
    });
  }
  function trackArrive(t, s, pos, tgt) {
    pos.copy(toPos);
    tgt.copy(s.focus); tgt.y = lerp(s.focus.y, SPACE_Y, fallH(t, 1));        // follows the middle word
  }

  // ---- the two ways of the chosen token. T = seconds on the clock shared by the split and again steps, so a place on
  // either path is a plain function of time, and so is the trail behind it.
  const P = deps.words.paths;
  const wordTrail = deps.balls.pathTrail(WORD_OUT, 0.32), ballTrail = deps.balls.pathTrail('#FFFFFF', 0.2);
  const ballHang = P.outPath(0.5, new THREE.Vector3()).sub(P.returnPath(0.5, new THREE.Vector3())).setY(0).setLength(-11).setY(9);
  const wordHang = ballHang.clone().multiplyScalar(-1).setY(3);      // the copies part to opposite sides of the wall
  const flyAt = (T) => easeInOut(span(T, GO_AT, FLY_TIME));
  const hangAt = (T, g) => (1 - Math.pow(1 - span(T, SPLIT_AT, 1.6), 3)) * (1 - easeInOut(span(g, 0, 0.5)));
  const riseAt = (T) => Math.pow(span(T, RISE_AT, RISE_LEN), 1.8);
  function ballPos(T, out) {
    if (T >= DROP_AT + DROP_LEN) return P.hopPath(span(T, DROP_AT + DROP_LEN, HOP_LEN), out);
    if (T >= DROP_AT) { const k = span(T, DROP_AT, DROP_LEN); return out.lerpVectors(P.ringTop, P.ringLow, k * k); }
    const g = flyAt(T);
    return P.returnPath(g, out).addScaledVector(ballHang, hangAt(T, g));
  }
  function wordPos(T, out) {
    const g = flyAt(T);
    P.outPath(g, out).addScaledVector(wordHang, hangAt(T, g));
    out.y += (WORD_Y + 1.5 - ROOF_FLY_Y) * easeInOut(span(g, 0.7, 0.3)) + (SPACE_Y - WORD_Y) * riseAt(T);
    return out;
  }
  // Trails: the dots are shared out over the parts of the path where something moves. parts: [from, to, share].
  const BALL_PARTS = [[SPLIT_AT, SPLIT_AT + 1.6, 0.1], [GO_AT, GO_AT + FLY_TIME, 0.75], [DROP_AT, DROP_AT + DROP_LEN + HOP_LEN, 0.15]];
  const WORD_PARTS = [[SPLIT_AT, SPLIT_AT + 1.6, 0.1], [GO_AT, GO_AT + FLY_TIME, 0.6], [RISE_AT, RISE_AT + RISE_LEN, 0.3]];
  function trailOf(pos, parts, T) {
    const done = parts.map(([a, b, share]) => share * span(T, a, b - a));
    const total = done[0] + done[1] + done[2];
    return (u, out) => {
      let left = u * total, i = 0;
      while (i < 2 && left > done[i] && done[i + 1] > 0) left -= done[i++];
      const [a, b, share] = parts[i];
      return pos(a + Math.min(left, done[i]) / share * (b - a), out);
    };
  }
  const once = new Set();                              // things that happen at one moment of a step
  const at = (T, when, what) => { if (T >= when && !once.has(when)) { once.add(when); if (T < when + 0.5) what(); } };
  const bursts = (n, p) => { for (let i = 0; i < n; i++) deps.balls.spawnBurst(p.x, p.y, p.z); };

  function drawTwoWays(T) {
    // The ball: swells into a flash at the moment of the split. White until the ring, gold after it.
    const ball = tokenSprites[0];
    const flashK = Math.exp(-(((T - SPLIT_AT) / 0.32) ** 2));
    ballPos(T, ball.position);
    ball.material.map = T >= RING_AT ? deps.balls.numbersTex : deps.balls.tokenTex;
    ball.scale.setScalar(BALL_SIZE * (4.4 + 12 * flashK));
    show(ball, span(T, MOVE_TIME, 0.5) * (T < DROP_AT + DROP_LEN + HOP_LEN ? 1 : 0));
    // The word: the other copy, text from the split on.
    const g = flyAt(T), rise = span(T, RISE_AT, RISE_LEN);
    wordPos(T, replyWord.position);
    spaceWords.setScale(replyWord, lerp(0.42, WORD_NEAR * 1.4, g) + (1.5 - WORD_NEAR * 1.4) * riseAt(T));
    show(replyWord, span(T, SPLIT_AT, 0.25) * (1 - span(rise, 0.82, 0.18)));
    if (T > SPLIT_AT) {
      ballTrail.draw(trailOf(ballPos, BALL_PARTS, T));
      wordTrail.draw(trailOf(wordPos, WORD_PARTS, T));
    }
    if (rise >= 1) { wordTrail.hide(); ballTrail.hide(); }
    at(T, SPLIT_AT, () => bursts(5, P.wallTop));
    at(T, GO_AT + FLY_TIME * 0.93, () => deps.entrance.flashChatPanel());
    at(T, RING_AT, () => { deps.entrance.flashRing(); bursts(4, { x: P.ringTop.x, y: RING_HEIGHT, z: P.ringTop.z }); });
    at(T, DROP_AT + DROP_LEN + HOP_LEN, () => deps.enterLayer1());
  }
  const fxSplit = (t) => drawTwoWays(t);
  const fxAgain = (t) => drawTwoWays(SPLIT_DUR + t);

  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3();
  let next = null;                                     // framing of the step after this one
  function trackSplit(t, s, pos, tgt) {
    // Still while the copies hang at the wall, then along with the two of them, ending in the next step's framing.
    const k = span(t, GO_AT, FLY_TIME), end = easeInOut(span(k, 0.35, 0.65));
    v1.addVectors(ballPos(t, v1), wordPos(t, v2)).multiplyScalar(0.5);
    tgt.lerpVectors(s.focus, v1, easeInOut(span(k, 0, 0.4))).lerp(next.tgt, end);
    pos.lerpVectors(toOff, next.off, easeInOut(span(k, 0.1, 0.9))).add(tgt);
    pos.y += 14 * Math.sin(Math.PI * k);
    stepShift.lerpVectors(toShift, next.shift, easeInOut(k));
  }
  function trackAgain(t, s, pos, tgt) {
    const T = SPLIT_DUR + t;
    pos.copy(toPos);
    tgt.copy(s.focus); tgt.y += (SPACE_Y - s.focus.y) * riseAt(T);
    stepShift.copy(toShift).multiplyScalar(1 - easeInOut(span(T, RISE_AT, 2)));
  }

  let nextSweep = 0;                                  // step time of the next pulse sweep
  function sweepEvery(t, first, period) {
    if (nextSweep < first) nextSweep = first;
    if (t >= nextSweep && deps.pulseSweep) { deps.pulseSweep(1); nextSweep = t + period; }
  }
  function fxCut(t) {
    // One after another, each word sinks into the lit beam (the mast) and comes out as a white token ball, which
    // slides down to its own place above the ring.
    right.setFromMatrixColumn(camera.matrixWorld, 0);
    promptWords.forEach((w, i) => {
      const t0 = 3.4 + i * 1.1, over = easeInOut(span(t, t0, 0.7)), down = easeInOut(span(t, t0 + 0.7, 0.7));
      const scale = WORD_NEAR * (1 - 0.7 * over);
      w.position.set(TX, lerp(WORD_Y, CHAT_HEIGHT, over), TZ).addScaledVector(right, (i - 1) * 34 * WORD_NEAR * (1 - over));
      spaceWords.setScale(w, scale);
      show(w, 1 - span(over, 0.7, 0.3));
      tokenSprites[i].material.map = deps.balls.tokenTex;
      tokenSprites[i].position.set(TX, lerp(CHAT_HEIGHT, parkY(i), down), TZ);
      show(tokenSprites[i], span(over, 0.7, 0.3));
    });
  }

  const burst = [false, false, false];
  let nextWork = 0;
  function fxRing(t) {
    // All three drop through the ring together, turn gold there, and run side by side into layer 1.
    const drop = span(t, 4.6, 0.9), run = span(t, 5.5, 1.5);
    tokenSprites.forEach((s, i) => {
      s.position.set(TX + (i - 1) * 2.6 * drop, lerp(parkY(i), FLY_Y, drop * drop), lerp(TZ, L.firstZ, run));
      show(s, 1 - span(run, 0.95, 0.05));
      if (!burst[i] && s.position.y <= RING_HEIGHT) {
        burst[i] = true;
        s.material.map = deps.balls.numbersTex;
        deps.entrance.flashRing();
        for (let n = 0; n < 4; n++) deps.balls.spawnBurst(s.position.x, RING_HEIGHT, TZ);
      } else if (!burst[i]) s.material.map = deps.balls.tokenTex;
    });
    // Layer 1 works on them until the light moves on to the first stop.
    if (run >= 1 && t >= nextWork) { nextWork = t + 0.3; deps.enterLayer1(PROMPT.length, false); }
  }

  function fxStop(t, s) {
    // The light that left the last stop runs on through every layer between, in order, and stays at this one.
    if (t < s.move) return;
    if (s.kind === 'experts') {
      // The shared expert is on from the start; the eight wake one after another. Every other expert here stays dark.
      const n = Math.min(EXPERTS, Math.floor((t - s.move) / 0.3) + 1);
      deps.soloLayer(s.layer, s.experts.slice(0, n));
    } else deps.lightBuilding(s.layer, 0.75 + 0.2 * Math.sin(t * 3));
  }

  const m4 = new THREE.Matrix4();
  function fxWall(t) {
    // The bars rise in front of the output wall; the tallest and brightest is the chosen word.
    chartMesh.visible = true;
    const grow = easeInOut(span(t, 2.2, 1.6));        // once the light has reached layer 40
    chartMat.opacity = span(t, 2.0, 0.8) * 0.9;
    for (let i = 0; i < CHART_N; i++) {
      m4.makeScale(1, Math.max(0.01, chartH[i] * CHART_H * grow), 1).setPosition(chartX + i * CHART_STEP, 0.2, chartZ);
      chartMesh.setMatrixAt(i, m4);
    }
    chartMesh.instanceMatrix.needsUpdate = true;
  }

  function fxDone(t) {
    sweepEvery(t, 2.4, 3.0);
  }

  const FX = { arrive: fxArrive, cut: fxCut, ring: fxRing, stop: fxStop, wall: fxWall, split: fxSplit, again: fxAgain, done: fxDone };

  // Steps whose camera follows something. Each works out where the camera stands and looks at time t.
  const TRACK = { arrive: trackArrive, split: trackSplit, again: trackAgain };

  // ------------------------------------------------------------------ camera
  // The caption owns the middle of the screen, so a step's subject goes beside, above or below it (its zone). The camera
  // stands at cam from the point of interest, or further back along the same line until the subject is small enough
  // for the zone; then the whole picture is shifted (a lens shift: setViewOffset) to bring it there.
  const probe = new THREE.PerspectiveCamera();
  const probeV = new THREE.Vector3();
  const lo = new THREE.Vector2(), hi = new THREE.Vector2();
  function outline(s, k) {                             // the subject's extent on screen, over the whole drift
    lo.set(Infinity, Infinity); hi.set(-Infinity, -Infinity);
    for (const a of [-DRIFT, 0, DRIFT]) {
      probe.position.copy(s.cam).multiplyScalar(k).applyAxisAngle(UP, a).add(s.focus);
      probe.lookAt(s.focus); probe.updateMatrixWorld();
      for (const pt of s.fit) {
        probeV.copy(pt).project(probe);
        if (probeV.z >= 1) return false;
        lo.min(probeV); hi.max(probeV);
      }
    }
    return true;
  }
  function frame(s) {
    const [x0, x1, y0, y1] = ZONES[s.zone];
    let k = 1;
    const sh = new THREE.Vector2((x0 + x1) / 2, (y0 + y1) / 2);
    if (s.zone === 'above') sh.x = 0;                  // what comes from above or is followed stays over the text
    if (s.fit) {
      probe.fov = camera.fov; probe.aspect = camera.aspect; probe.near = camera.near; probe.far = camera.far;
      probe.updateProjectionMatrix();
      while (k < 12 && !(outline(s, k) && hi.x - lo.x <= x1 - x0 && hi.y - lo.y <= y1 - y0)) k *= 1.03;
      sh.x -= (lo.x + hi.x) / 2; sh.y -= (lo.y + hi.y) / 2;
    }
    return { tgt: s.focus, off: s.cam.clone().multiplyScalar(k), shift: sh };
  }
  function frameStep(ix) {
    const f = frame(steps[ix]);
    toTgt.copy(f.tgt); toOff.copy(f.off); toShift.copy(f.shift);
    toPos.copy(toTgt).add(toOff);
    stepShift.copy(toShift);
    next = steps[ix].fx === 'split' ? frame(steps[ix + 1]) : null;
  }

  // What the arrows point at, by effect: the very thing the caption talks about.
  const mast = new THREE.Vector3(TX, 4, TZ), ringRim = new THREE.Vector3(), wallTop = new THREE.Vector3(L.OUT_X, 7, L.OUT_Z);
  const ringMid = new THREE.Vector3(TX, RING_HEIGHT, TZ);
  function nearRim() {                                 // the point of the ring nearest the camera's left, where nothing hides it
    right.setFromMatrixColumn(camera.matrixWorld, 0);
    return ringRim.copy(ringMid).addScaledVector(right, -5);
  }
  const under = new THREE.Vector3();                   // just below the letters of a word
  const below = (w) => under.setFromMatrixColumn(camera.matrixWorld, 1).multiplyScalar(-0.27 * w.scale.y).add(w.position);
  const POINTS = {
    arrive: () => [below(promptWords[1])],
    cut: () => [mast],
    ring: () => [nearRim()],
    stop: (t, s) => s.kind === 'experts' ? s.points.slice(0, 1 + Math.min(EXPERTS, Math.max(0, Math.floor((t - s.move) / 0.3) + 1))) : s.points,
    wall: () => [wallTop],
    split: (t) => t < SPLIT_AT ? [tokenSprites[0].position] : [tokenSprites[0].position, below(replyWord)],
    again: () => [nearRim()],
    done: () => [],
  };

  function startStep(ix) {
    stepIx = ix;
    stepT = 0;
    nextSweep = 0; burst.fill(false); once.clear(); nextWork = 0;
    resetVisuals();
    frameStep(ix);
    const s = steps[ix];
    caption.hide();
    console.log(`[MARS] walkthrough step ${ix + 1}/${steps.length}: ${s.name}`);
    // The pass goes on: from the last stop through every layer up to this stop, or up to layer 40 for the output.
    const to = s.fx === 'stop' ? s.layer : s.fx === 'wall' ? NL - 1 : -1;
    if (to >= 0) { deps.startSweep(1, 0.5, passAt + 1, to, (s.move || MOVE_TIME) - 0.6); passAt = to; }
    else passAt = 0;
  }

  // ------------------------------------------------------------------ public controller
  function start() {
    if (active) return;
    active = true;
    finished = false;
    steps = buildSteps({ layout: L, districtOrigin, GRID, R, chartZ }, pickStops());
    startStep(0);
    // Glide straight into the first framing rather than snapping: start from wherever the camera is now. The
    // look-at target is seeded from the camera's current orientation (a point well in front of it), so the first
    // frame does not snap to looking at the world origin before the glide begins.
    if (deps.hideCaption) deps.hideCaption();      // the small live caption goes
    fromShift.set(0, 0);
    fromPos.copy(camera.position);
    camera.getWorldDirection(tmpDir);
    fromTgt.copy(camera.position).addScaledVector(tmpDir, 50);
    moving = true;
    moveT = 0;
    console.log('[MARS] walkthrough started (W)');
  }

  function stop() {
    if (!active) return;
    active = false;
    resetVisuals();
    caption.hide();
    camera.clearViewOffset();
    console.log('[MARS] walkthrough stopped');
  }

  function toggle() { active ? stop() : start(); }

  // Per-frame driver. Called from journey.js only while the tour is active, so it never touches the live view.
  function step(dt, now) {
    if (!active) return;

    // Camera: glide to the next framing when the step's hold time is up, otherwise hold with a slow drift.
    const track = TRACK[steps[stepIx].fx];
    if (track) {                           // glide onto the moving shot, then stay with it
      track(stepT, steps[stepIx], curPos, curTgt);
      if (moving) {
        moveT += dt / MOVE_TIME;
        const k = easeInOut(Math.min(1, moveT));
        curPos.lerpVectors(fromPos, curPos, k);
        curTgt.lerpVectors(fromTgt, curTgt, k);
        if (moveT >= 1) moving = false;
      }
    } else if (moving) {
      moveT += dt / (steps[stepIx].move || MOVE_TIME);
      const k = easeInOut(Math.min(1, moveT));
      curPos.lerpVectors(fromPos, toPos, k);
      curTgt.lerpVectors(fromTgt, toTgt, k);
      curPos.y += (steps[stepIx].lift || 0) * Math.sin(Math.PI * k);
      if (moveT >= 1) moving = false;
    } else {
      // A gentle orbit around the point of interest keeps the shot alive without moving the camera much.
      // It starts from zero when the glide ends, so the picture does not jump.
      const drift = Math.sin((stepT - (steps[stepIx].move || MOVE_TIME)) * 0.4) * DRIFT;
      curPos.copy(toOff).applyAxisAngle(UP, drift).add(toTgt);
      curTgt.copy(toTgt);
    }
    camera.position.copy(curPos);
    lookTarget.copy(curTgt);
    camera.lookAt(lookTarget);
    shift.lerpVectors(fromShift, stepShift, moving ? easeInOut(Math.min(1, moveT)) : 1);
    camera.setViewOffset(innerWidth, innerHeight, -shift.x * innerWidth / 2, shift.y * innerHeight / 2, innerWidth, innerHeight);

    stepT += dt;
    if (!moving && stepT >= steps[stepIx].dur) {
      if (stepIx + 1 >= steps.length) {
        // End of the tour: hold the last frame until W is pressed again.
        if (!finished) { finished = true; console.log('[MARS] walkthrough complete'); }
      } else {
        fromShift.copy(shift);
        fromPos.copy(camera.position);
        fromTgt.copy(lookTarget);
        startStep(stepIx + 1);
        moving = true;       // startStep() framed the new step; glide there from where we are
        moveT = 0;
      }
    }

    // Run this step's effect, timed by the seconds spent in the step.
    const s = steps[stepIx];
    FX[s.fx](stepT, s);
    // The tower: the beam and the ring light up while tokens pass, and the bursts fly and fade.
    deps.entrance.step(dt, s.fx === 'cut' || s.fx === 'ring' ? 1 : 0);
    deps.balls.stepBursts(dt);

    // The caption comes up when the camera has arrived and is gone before it leaves again.
    const [capFrom, capTo] = s.cap || [s.move || MOVE_TIME, s.dur - FADE - 0.1];
    if (stepT >= capFrom && stepT < capTo) { if (!caption.isShown()) caption.show(s.title, s.detail); }
    else caption.hide();
    caption.update(camera, POINTS[s.fx](stepT, s));
  }

  resetVisuals();   // nothing from the tour is on screen until W is pressed

  return { toggle, start, stop, step, isActive: () => active, currentStep: () => stepIx + 1, totalSteps: () => steps.length };
}