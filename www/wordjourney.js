// The full journey of your message and of the reply. All of it is for show: the timing follows the live counts, the
// words are made up.
//   in     - cyan words fall from the sky onto the chat panel at the top of the tower and slide into the mast, where
//            they become white token balls. stream.js takes those through the ring into layer 1, all together.
//   split  - at the output wall the chosen token flashes and splits in two. Both copies leave at the same moment:
//   out    - one turns into a magenta word (or a piece of one) right at the wall, flies to the chat panel, which
//            flashes, then rises into space and fades. It leaves a faint magenta trail
//   return - the other stays a white token ball, arcs high over the city, comes down through the embedding ring (not
//            the tokenizer mast: it already is a token), turns gold and drops into layer 1. Its trail is white
// Writing is one token at a time: the next one leaves the wall only after the last one has gone through the ring and
// all 40 layers. The real model does that dozens of times a second, so one token shown stands for many.

import * as THREE from 'three';
import { FLY_Y, ROOF_FLY_Y, RING_HEIGHT, SKY_Y, WALL_FLOAT_Y, layer1Center } from './entrance.js';
import { ROAD_TIME, RETURN_TIME } from './road.js';
import { makeWordPool, WORD_IN, WORD_OUT } from './wordsprites.js';

const FALL_TIME = 1.9;        // s, sky -> chat panel
const SINK_TIME = 0.35;       // s, the word shrinks into the mast while its gold ball appears
const FALL_GAP = 0.5;         // s between falling words
const LOOK_UP = 0.6;          // s the camera gets to look up before the first word appears
const LANE = 26;              // words come in from one side of the sky and leave to the other, so they never overlap
const WORDS_PER_MESSAGE = 3;  // words that fall when a message arrives; another group follows while a long one is read
const SPLIT_TIME = 0.45;      // s, the chosen token flashes at the wall before it splits
const OUT_TIME = 1.7;         // s, output wall -> chat panel
const RISE_TIME = 2.4;        // s, chat panel -> sky
const DROP_TIME = 0.35;       // s, the return ball falls through the embedding ring
const HOP_TIME = 0.6;         // s, and drops into the middle of layer 1, gold now
const DEMO_REPLY = 2;         // the T key: how many tokens come out
const SWEEP = ROAD_TIME + 0.35;   // s from entering layer 1 until the light has passed layer 40
const POOL = 3;               // flights per kind: more than can be in the air at these times
const BALL_SCALE = 5;         // return and output balls, times the shared ball size: readable from the far orbit
const TRAIL = 6;

const smooth = (x) => x * x * (3 - 2 * x);
const clamp01 = (x) => Math.min(1, Math.max(0, x));

export function init(deps) {
  const { scene, camera, live, layout, stream, entrance, balls } = deps;
  const { LASER_X, LASER_Z, OUT_X, OUT_Z } = layout;
  const words = makeWordPool(scene, 16);
  const glowSprite = (order) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: balls.tokenTex, blending: THREE.AdditiveBlending, transparent: true,
      depthWrite: false, depthTest: false, fog: false, opacity: 0,
    }));
    s.renderOrder = order; s.visible = false; scene.add(s);
    return s;
  };
  const makeFlights = (color, strength) => Array.from({ length: POOL }, () => ({
    t: -1, landed: false, word: null, sprite: glowSprite(11), trail: Array.from({ length: TRAIL }, () => glowSprite(10)),
    path: balls.pathTrail(color, strength, 5),
  }));
  const returns = makeFlights('#FFFFFF', 0.24);
  const outs = makeFlights(WORD_OUT, 0.42);
  const falls = [];           // { t, word, landed }

  // ---------- paths ----------
  const curve = (a, c, b) => (t, out) => {
    const u = 1 - t;
    return out.set(u * u * a.x + 2 * u * t * c.x + t * t * b.x,
                   u * u * a.y + 2 * u * t * c.y + t * t * b.y,
                   u * u * a.z + 2 * u * t * c.z + t * t * b.z);
  };
  const wallTop = new THREE.Vector3(OUT_X, WALL_FLOAT_Y + 8, OUT_Z);
  const panel = new THREE.Vector3(LASER_X, ROOF_FLY_Y, LASER_Z);       // the chat panel really sits on the mast
  // The return ball goes through the open part of the ring, between the mast and the rim, on the wall's side.
  const ringTop = new THREE.Vector3(OUT_X - LASER_X, 0, OUT_Z - LASER_Z).setLength(2.8).add(panel).setY(RING_HEIGHT + 2.2);
  const ringLow = ringTop.clone().setY(RING_HEIGHT - 3.5);
  const l1 = layer1Center(deps);
  const home = new THREE.Vector3(l1.x, FLY_Y, l1.z);                   // the middle of layer 1
  // side: how far the path swings out to one side, so the two copies clearly go different ways.
  const across = new THREE.Vector3(OUT_Z - LASER_Z, 0, LASER_X - OUT_X).normalize();
  const mid = (b, y, side = 0) => new THREE.Vector3((OUT_X + b.x) / 2, y, (OUT_Z + b.z) / 2).addScaledVector(across, side);
  const returnPath = curve(wallTop, mid(ringTop, 70, -14), ringTop);        // high: the top of the arc is about y = 40
  const outPath = curve(wallTop, mid(panel, 30, 26), panel);             // lower, so the two never overlap

  const hopPath = curve(ringLow, new THREE.Vector3((ringLow.x + home.x) / 2, 15, (ringLow.z + home.z) / 2), home);

  // Where the return ball is, s seconds into its flight: at the wall, over the city, down through the ring, then a hop
  // that drops it into the middle of layer 1.
  function returnAt(s, out) {
    s -= SPLIT_TIME;
    if (s < RETURN_TIME) return returnPath(Math.max(0, s / RETURN_TIME), out);
    const drop = (s - RETURN_TIME) / DROP_TIME;
    if (drop < 1) return out.lerpVectors(ringTop, ringLow, drop * drop);
    return hopPath(clamp01((s - RETURN_TIME - DROP_TIME) / HOP_TIME), out);
  }
  const RETURN_LANDS = SPLIT_TIME + RETURN_TIME + DROP_TIME + HOP_TIME;

  // ---------- launching ----------
  let wordsToFall = 0; let fallWait = 0;
  let clock = 0;
  let layersFree = 0;         // clock time at which the token now inside the city has passed layer 40
  let owed = 0;               // tokens still to show: 1 when the live count has moved on, or what is left of the demo
  let enteredBefore = 0;
  let lastTask = null; let lastDecoded = 0;

  function freeWord() { return words.pool.find((s) => !s.visible) || null; }

  function dropWord() {
    const word = freeWord();
    if (!word) return;
    words.setWord(word, WORD_IN);
    word.visible = true;
    falls.push({ t: 0, word, landed: false });
  }
  function launch(list) {
    const f = list.find((x) => x.t < 0);
    if (!f) return null;
    f.t = 0; f.landed = false; f.split = false; f.gold = false;
    for (const s of [f.sprite, ...f.trail]) s.material.map = balls.tokenTex;
    f.sprite.visible = true;
    for (const s of f.trail) { s.visible = true; s.material.opacity = 0; }
    return f;
  }
  function startFalling(n) {
    if (wordsToFall === 0 && !falls.length) fallWait = LOOK_UP;
    wordsToFall = n;
  }

  // Watch the live counts: a new task is a new message, a higher n_decoded is new words.
  function watch() {
    if (!live.busy) return;
    if (live.task !== lastTask) { lastTask = live.task; lastDecoded = 0; startFalling(WORDS_PER_MESSAGE); }
    const dec = live.decoded || 0;
    if (dec > lastDecoded) owed = Math.max(owed, 1);
    lastDecoded = dec;
    if (live.prompt && !entering()) startFalling(WORDS_PER_MESSAGE);     // a long message: still reading, next group
  }

  // Is any of your message still on its way to layer 1?
  const entering = () => wordsToFall > 0 || falls.length > 0 || stream.entranceCount() > 0;

  // One token at a time: the wall lets go of the next one when nothing is on its way in and the layers are free.
  function write() {
    if (stream.entries() > enteredBefore) { enteredBefore = stream.entries(); layersFree = clock + SWEEP; }
    if (!owed || entering() || clock < layersFree || returns.some((f) => f.t >= 0)) return;
    owed--;
    launch(returns); launch(outs);                 // the same token, two copies, the same moment
  }

  // The T key: a message in, then the first tokens of an answer. Same code as real activity.
  function demo() {
    startFalling(WORDS_PER_MESSAGE);
    owed = DEMO_REPLY;
  }

  // ---------- motion ----------
  const side = new THREE.Vector3();       // the camera's right, so both lanes are seen side by side from any angle
  // A point of the sky lanes: h = 0 at the chat panel, 1 at the top of the sky; dir = -1 in, +1 out.
  function skyPoint(h, dir, out) {
    side.setFromMatrixColumn(camera.matrixWorld, 0);
    return out.set(LASER_X, ROOF_FLY_Y + (SKY_Y - ROOF_FLY_Y) * h, LASER_Z).addScaledVector(side, dir * LANE * h);
  }

  function stepFalls(dt) {
    fallWait -= dt;
    if (wordsToFall > 0 && fallWait <= 0) { wordsToFall--; fallWait = FALL_GAP; dropWord(); }
    for (let i = falls.length - 1; i >= 0; i--) {
      const f = falls[i];
      f.t += dt;
      const m = f.word.material;
      if (f.t < FALL_TIME) {
        const k = f.t / FALL_TIME;
        skyPoint(1 - k * (0.6 + 0.4 * k), -1, f.word.position);       // picks up speed
        m.opacity = clamp01(k * 5);
        words.setScale(f.word, 1 - 0.45 * k * k * k);                 // smaller as it reaches the panel
        continue;
      }
      if (!f.landed) { f.landed = true; entrance.flashChatPanel(); stream.releaseTokenBall(); }
      const k = (f.t - FALL_TIME) / SINK_TIME;
      if (k >= 1) { f.word.visible = false; falls.splice(i, 1); continue; }
      f.word.position.y = ROOF_FLY_Y + (RING_HEIGHT - ROOF_FLY_Y) * k * 0.5;
      m.opacity = 1 - k;
      words.setScale(f.word, 0.55 * (1 - 0.8 * k));
    }
    if (!wordsToFall && falls.every((f) => f.landed)) stream.enterTogether();      // the whole group has landed
  }

  // at(s, out): where the ball is s seconds into its flight.
  function drawFlight(f, at) {
    const size = balls.getBallSize() * BALL_SCALE;
    const flash = f.t < SPLIT_TIME ? Math.sin((f.t / SPLIT_TIME) * Math.PI) : 0;     // swells once at the wall
    at(f.t, f.sprite.position);
    f.sprite.scale.setScalar(size * (1 + 1.8 * flash));
    f.sprite.material.opacity = 1;
    for (let j = 0; j < TRAIL; j++) {
      const s = f.trail[j]; const k = 1 - (j + 1) / (TRAIL + 1);
      at(Math.max(0, f.t - (j + 1) * 0.035), s.position);
      s.scale.setScalar(size * k * 0.8);
      s.material.opacity = flash ? 0 : k * 0.5;
    }
    if (f.t > SPLIT_TIME) f.path.draw((u, out) => at(SPLIT_TIME + u * (f.t - SPLIT_TIME), out));
  }
  function hideFlight(f) {
    f.t = -1;
    f.sprite.visible = false;
    for (const s of f.trail) s.visible = false;
    if (f.word) { f.word.visible = false; f.word = null; }
  }

  function stepReturns(dt) {
    for (const f of returns) {
      if (f.t < 0) { f.path.fade(dt); continue; }
      f.t += dt;
      if (f.t >= RETURN_LANDS) {                                        // into layer 1: the district gets to work
        hideFlight(f);
        layersFree = clock + SWEEP;
        deps.enterLayer1();
        continue;
      }
      drawFlight(f, returnAt);
      if (!f.split && f.t >= SPLIT_TIME) { f.split = true; splitBurst(); }
      if (!f.gold && f.sprite.position.y <= RING_HEIGHT && f.t > SPLIT_TIME + RETURN_TIME) {     // through the ring: now it is numbers
        f.gold = true;
        for (const s of [f.sprite, ...f.trail]) s.material.map = balls.numbersTex;
        for (let n = 0; n < 2; n++) balls.spawnBurst(f.sprite.position.x, RING_HEIGHT, f.sprite.position.z);
        entrance.flashRing();
      }
    }
  }
  function splitBurst() { for (let n = 0; n < 3; n++) balls.spawnBurst(wallTop.x, wallTop.y, wallTop.z); }

  // Where the reply's text is: at the wall, on its way to the chat panel, then up into space.
  function outAt(s, out) {
    s -= SPLIT_TIME;
    if (s < OUT_TIME) return outPath(smooth(clamp01(s / OUT_TIME)), out);
    return skyPoint(clamp01((s - OUT_TIME) / RISE_TIME), 1, out);
  }
  function stepOuts(dt) {
    for (const f of outs) {
      if (f.t < 0) { f.path.fade(dt); continue; }
      f.t += dt;
      if (f.t < SPLIT_TIME) { f.sprite.visible = false; continue; }     // still one token: the return ball shows it
      if (!f.word) {                                                    // the split: this copy is text from here on
        f.word = freeWord();
        if (!f.word) { hideFlight(f); continue; }
        words.setWord(f.word, WORD_OUT); f.word.visible = true;
        f.sprite.visible = false; for (const s of f.trail) s.visible = false;
      }
      const r = (f.t - SPLIT_TIME - OUT_TIME) / RISE_TIME;              // < 0 on the way to the panel
      if (r >= 0 && !f.landed) { f.landed = true; entrance.flashChatPanel(); }
      if (r >= 1) { hideFlight(f); continue; }
      outAt(f.t, f.word.position);
      words.setScale(f.word, 0.5 + 0.5 * clamp01(r / 0.3));
      f.word.material.opacity = clamp01((f.t - SPLIT_TIME) / 0.15) * clamp01((1 - r) / 0.4);          // gone by the top
      f.path.draw((u, out) => outAt(SPLIT_TIME + u * (f.t - SPLIT_TIME), out));
    }
  }

  function step(dt) {
    clock += dt;
    watch();
    write();
    stepFalls(dt);
    stepReturns(dt);
    stepOuts(dt);
  }

  // While the W tour runs: let what is in the air land, but start nothing new from live activity.
  function finish(dt) {
    clock += dt;
    wordsToFall = 0; owed = 0;
    stepFalls(dt); stepReturns(dt); stepOuts(dt);
  }

  // Is any word in the sky, or about to be? brain.js looks up while this is true.
  const inSky = () => live.busy || owed > 0 || entering() || outs.some((f) => f.t >= 0);

  const inFlight = (list) => list.filter((f) => f.t >= 0).length;
  return { step, finish, inSky, demo, paths: { outPath, returnPath, hopPath, wallTop, ringTop, ringLow },
           counts: () => ({ words: falls.length, output: inFlight(outs), ret: inFlight(returns) }) };
}
