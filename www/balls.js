// The glowing balls: one token is always one ball, in every part of the journey.
// Two pools of additive sprites, both fixed size so nothing is allocated while the model runs:
//   balls - the tokens. White until the embedding ring, gold after it: a token is an id number until the ring
//           turns it into 2,048 numbers.
//   dots  - pink, tiny sparks thrown off when a ball crosses the embedding ring; they stand in for the
//           2,048 numbers a token turns into. Ten per burst, so one token never floods the pool.
// flow.js owns the motion; this file only hands out sprites and flies the dots.

import * as THREE from 'three';
import { LASER_COL, BALL_SIZE } from './entrance.js';

const BALL_POOL_SIZE = 60;    // reading stream is capped at 20 in flight, so 60 leaves room for bursts
const DOT_POOL_SIZE = 200;
const DOTS_PER_BURST = 10;
const DOT_LIFE = 0.5;         // seconds a dot stays visible
const TRAIL_LENGTH = 8;       // number of trail segments per ball

// One size for every ball in the scene - entrance, road, output and return alike. It is mutable so the [ and ]
// keys can resize the whole scene at once; nothing else is allowed to pick its own scale.
let ballSize = BALL_SIZE;

// A ball with a hot centre and a halo: reads as a ball, not a smudge, at any distance.
function makeBallTexture(core, mid, edge) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'); const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, `rgba(${core},1)`); r.addColorStop(0.2, `rgba(${core},1)`);
  r.addColorStop(0.36, `rgba(${mid},0.6)`); r.addColorStop(1, `rgba(${edge},0)`);
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// A faint line of light along a whole flight path, from where it began to where the ball or word is now.
const PATH_DOTS = 160;
// A thin line keeps it continuous close up, soft dots give it body from afar (size: theirs, in city units).
function makePathTrail(scene, map, color, strength = 0.3, size = 2.6) {
  const pos = new THREE.BufferAttribute(new Float32Array(PATH_DOTS * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const geo = new THREE.BufferGeometry().setAttribute('position', pos);
  const mat = new THREE.PointsMaterial({ map, color, size, sizeAttenuation: true, blending: THREE.AdditiveBlending,
    transparent: true, depthWrite: false, depthTest: false, fog: false, opacity: 0 });
  const dots = new THREE.Points(geo, mat);
  dots.frustumCulled = false; dots.visible = false; dots.renderOrder = 9;
  const lineMat = new THREE.LineBasicMaterial({ color, blending: THREE.AdditiveBlending, transparent: true,
    depthWrite: false, depthTest: false, fog: false, opacity: 0 });
  const line = new THREE.Line(geo, lineMat);
  line.frustumCulled = false; line.visible = false; line.renderOrder = 9;
  scene.add(dots, line);
  const set = (o) => { mat.opacity = o; lineMat.opacity = Math.min(1, o * 1.8); dots.visible = line.visible = o > 0; };
  const p = new THREE.Vector3();
  return {
    // at(u, out): the path from its start (u = 0) to the present place (u = 1).
    draw(at) {
      for (let i = 0; i < PATH_DOTS; i++) { at(i / (PATH_DOTS - 1), p); pos.setXYZ(i, p.x, p.y, p.z); }
      pos.needsUpdate = true; set(strength);
    },
    fade(dt) { if (dots.visible) set(Math.max(0, mat.opacity - strength * dt / 0.8)); },
    hide() { set(0); },
  };
}

export function init(deps) {
  const { scene, glowTex } = deps;
  const tokenTex = makeBallTexture('255,255,255', '225,235,255', '190,210,255');    // white: a token
  const numbersTex = makeBallTexture('255,200,84', '240,160,40', '230,130,10');     // gold: its 2,048 numbers

  // ---------- ball pool ----------
  const balls = [];
  for (let i = 0; i < BALL_POOL_SIZE; i++) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tokenTex, blending: THREE.AdditiveBlending,
      transparent: true, depthWrite: false, depthTest: false, fog: false, opacity: 0.95,
    }));
    sprite.scale.set(ballSize, ballSize, 1);
    sprite.visible = false;
    scene.add(sprite);
    
    // Trail sprites: smaller, fading behind the ball
    const trail = [];
    for (let j = 0; j < TRAIL_LENGTH; j++) {
      const ts = new THREE.Sprite(new THREE.SpriteMaterial({
        map: tokenTex, blending: THREE.AdditiveBlending,
        transparent: true, depthWrite: false, depthTest: false, fog: false, opacity: 0,
      }));
      const trailScale = ballSize * (0.3 - j * 0.025);
      ts.scale.set(trailScale, trailScale, 1);
      ts.visible = false;
      scene.add(ts);
      trail.push(ts);
    }
    
    balls.push({ sprite, active: false, phase: 'idle', t: 0, layer: -1, burstDone: false, trail });
  }

  // ---------- dot pool ----------
  const dots = [];
  for (let i = 0; i < DOT_POOL_SIZE; i++) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, color: new THREE.Color(LASER_COL), blending: THREE.AdditiveBlending,
      transparent: true, depthWrite: false, depthTest: false, fog: false, opacity: 0.7,
    }));
    sprite.scale.set(1.2, 1.2, 1);
    sprite.visible = false;
    scene.add(sprite);
    dots.push({ sprite, active: false, t: 0, vx: 0, vy: 0, vz: 0 });
  }

  // Take a free ball, or null when the pool is exhausted. The caller sets phase and position.
  function acquire() {
    for (const b of balls) if (!b.active) return b;
    return null;
  }

  // Set a ball's colour, trail included: false = white token, true = gold numbers.
  function setGold(b, gold) {
    const tex = gold ? numbersTex : tokenTex;
    b.sprite.material.map = tex;
    for (const ts of b.trail) ts.material.map = tex;
  }

  // Return a ball to the pool. Safe to call twice.
  function release(b) {
    if (!b || !b.active) return;
    b.active = false;
    b.phase = 'idle';
    b.t = 0;
    b.layer = -1;
    b.burstDone = false;
    b.sprite.visible = false;
    // Hide all trail segments
    for (const ts of b.trail) ts.visible = false;
  }

  // Update ball trails: shift positions and fade opacity
  function updateTrails(b) {
    if (!b.active || !b.trail) return;
    const pos = b.sprite.position;
    
    // Shift trail positions (newest first)
    for (let i = b.trail.length - 1; i > 0; i--) {
      b.trail[i].position.copy(b.trail[i - 1].position);
      b.trail[i].material.opacity = b.trail[i - 1].material.opacity * 0.75;
    }
    
    // Set newest trail segment to current ball position
    b.trail[0].position.copy(pos);
    b.trail[0].material.opacity = 0.6;
    b.trail[0].visible = true;
    
    // Show all trail segments
    for (const ts of b.trail) {
      if (ts.material.opacity > 0.01) ts.visible = true;
    }
  }

  // How many balls are in flight, for the debug overlay.
  function countActive() {
    let n = 0;
    for (const b of balls) if (b.active) n++;
    return n;
  }

  // Throw DOTS_PER_BURST dots outward from a point on a flat disc. Called when a ball crosses the ring.
  function spawnBurst(x, y, z) {
    let spawned = 0;
    for (const d of dots) {
      if (spawned >= DOTS_PER_BURST) break;
      if (d.active) continue;
      const angle = Math.random() * Math.PI * 2;
      const speed = 8 + Math.random() * 8;
      d.active = true;
      d.t = 0;
      d.vx = Math.cos(angle) * speed;
      d.vy = (Math.random() - 0.5) * speed;
      d.vz = Math.sin(angle) * speed;
      d.sprite.position.set(x, y, z);
      d.sprite.visible = true;
      spawned++;
    }
  }

  // Fly the dots and fade them out. No allocation per frame.
  function stepBursts(dt) {
    for (const d of dots) {
      if (!d.active) continue;
      d.t += dt;
      if (d.t >= DOT_LIFE) { d.active = false; d.sprite.visible = false; continue; }
      const p = d.sprite.position;
      p.x += d.vx * dt; p.y += d.vy * dt; p.z += d.vz * dt;
      d.sprite.material.opacity = (1 - d.t / DOT_LIFE) * 0.7;
    }
  }

  // Resize every ball in the scene at once - pool balls and their trails. stream.js and wordjourney.js read it every frame. This is the only place a
  // ball's scale is allowed to change, so [ and ] always move all four kinds together.
  function setBallSize(size) {
    ballSize = size;
    for (const b of balls) {
      b.sprite.scale.set(size, size, 1);
      for (let j = 0; j < b.trail.length; j++) {
        const s = size * (0.3 - j * 0.025);
        b.trail[j].scale.set(s, s, 1);
      }
    }
  }

  return { pathTrail: (color, strength, size) => makePathTrail(scene, glowTex, color, strength, size), balls, tokenTex, numbersTex, setGold, acquire, release, countActive, spawnBurst, stepBursts, getBallSize: () => ballSize, setBallSize, updateTrails };
}