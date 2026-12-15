// How your message enters the city. Each word that reaches the tokenizer becomes a white token ball, which slides down
// the mast and waits above the ring. When the whole group is there, all of them drop through the ring together (it
// glows, throws off dots, and they turn gold: now they are numbers) and enter layer 1 side by side. From there on
// light carries them: the pulse sweep in brain.js. Reading is parallel, writing is one token at a time
// (wordjourney.js). The ball pool lives in balls.js; this file only decides where the token balls go.

import * as THREE from 'three';
import { FLY_Y, ROOF_FLY_Y, MAST_HEIGHT, RING_HEIGHT, WALL_FLOAT_Y } from './entrance.js';
import { roadWaypoints, checkRoadWaypoints } from './road.js';

const READ_SCALE = 3;         // token balls, times the shared ball size, so they read from the far orbit

export function init(deps) {
  const { NL, anchors, layout, balls, entrance } = deps;
  const { LASER_X, firstZ } = layout;

  // The road: one waypoint per district, in layer order. No ball follows it any more - the pulse sweep replaces
  // the writing ball - but the list is still checked once at startup so a broken city layout is caught early.
  const road = roadWaypoints(deps);
  const roadCheck = checkRoadWaypoints(road);
  if (!roadCheck.ok) console.warn('[MARS] road waypoints look wrong:', roadCheck.problems.join('; '));

  // ---------- anchors for the tour labels ----------
  // Tokenizer and embedding now label their CN Tower-style stations, output labels the wall's bar field.
  anchors.tokenizer = [{ l: -1, p: new THREE.Vector3(LASER_X, MAST_HEIGHT + 2, layout.LASER_Z) }];
  anchors.embedding = [{ l: -1, p: new THREE.Vector3(LASER_X, RING_HEIGHT + 2, layout.LASER_Z) }];
  anchors.output = [{ l: NL, p: new THREE.Vector3(layout.OUT_X, WALL_FLOAT_Y + 8, layout.OUT_Z) }];

  // ---------- reading ----------
  const SLIDE = 0.5, DROP = 0.35, RUN = 0.7;             // s: down the mast, through the ring, along the ground
  const reading = () => balls.balls.filter((b) => b.active && b.phase !== 'idle');
  const waiting = () => balls.balls.filter((b) => b.active && b.phase === 'waiting');

  // wordjourney.js calls this when a falling word reaches the tokenizer: one token ball out, for show.
  function releaseTokenBall() {
    const b = balls.acquire();
    if (!b) return;                                     // pool exhausted
    b.active = true;
    b.phase = 'waiting';
    b.t = 0;
    b.burstDone = false;
    b.layer = waiting().length - 1;                     // its place in the queue above the ring
    balls.setGold(b, false);
    b.sprite.position.set(LASER_X, ROOF_FLY_Y, layout.LASER_Z);   // the chat panel, at the top of the mast
    b.sprite.visible = true;
  }

  let goTogether = false;
  // The last word of the message has landed: everything above the ring goes in as one group.
  function enterTogether() { if (waiting().length) goTogether = true; }

  function stepReading(dt) {
    const size = balls.getBallSize() * READ_SCALE;
    const queue = waiting();
    if (goTogether && queue.every((b) => b.t >= SLIDE)) {
      goTogether = false;
      queue.forEach((b, i) => { b.phase = 'entering'; b.t = 0; b.side = (i - (queue.length - 1) / 2) * 2.4; b.lead = i === 0; b.group = queue.length; });
    }
    for (const b of reading()) {
      b.t += dt;
      b.sprite.scale.set(size, size, 1);
      const p = b.sprite.position;
      if (b.phase === 'waiting') {
        const k = Math.min(1, b.t / SLIDE);
        p.y = ROOF_FLY_Y + (RING_HEIGHT + 1.2 + (b.layer % 4) * 1.1 - ROOF_FLY_Y) * k;
        b.fromY = p.y;
      } else if (b.t < DROP) {                          // all at once, spreading out as they go through the ring
        const k = b.t / DROP;
        p.x = LASER_X + b.side * k;
        p.y = b.fromY + (FLY_Y - b.fromY) * k * k;
        if (p.y <= RING_HEIGHT && !b.burstDone) {
          b.burstDone = true;
          balls.setGold(b, true); balls.spawnBurst(p.x, RING_HEIGHT, p.z); entrance.flashRing();
        }
      } else {                                          // side by side into layer 1
        const k = Math.min(1, (b.t - DROP) / RUN);
        p.set(LASER_X + b.side, FLY_Y, layout.LASER_Z + k * (firstZ - layout.LASER_Z));
        if (k >= 1) {
          if (b.lead) { deps.enterLayer1(b.group); lastEntry++; }
          balls.release(b); continue;
        }
      }
      balls.updateTrails(b);
    }
  }
  let lastEntry = 0;                                    // how many groups have entered layer 1 so far

  // Token balls in flight between the tokenizer and layer 1, for the D overlay.
  const entranceCount = () => balls.balls.filter((b) => b.active).length;

  return { stepReading, releaseTokenBall, enterTogether, entries: () => lastEntry, road, entranceCount };
}
