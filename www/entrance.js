// Entrance of the journey: one CN Tower-style structure beside layer 1.
//   mast    - tokenizer: one tall vertical glowing line rising from the ground, like a tower's mast.
//   ring    - embedding: concentric around the mast at ~2/3 height, like the CN Tower's pod.
//   chat    - chat panel: the white glowing piece at the top of the mast.
// Ball path in: starts at chat panel (top), goes down the mast (tokenizer), through the ring (embedding), 
//               down to ground, then into layer 1.
// This file also owns the geometry constants and colours that flow.js and balls.js need, so they are all exported here
// and there is exactly one definition of where the stations stand. Nothing is imported back from brain.js.

import * as THREE from 'three';

export const GOLD = '#A9945E';          // full attention / token colour
export const LASER_COL = '#FF5FA8';     // tokenizer mast, brightens pink while a word is read in
export const RING_COL = '#7B2CFF';      // embedding ring
export const OUT_COL = '#A9945E';       // output wall: gold like the ball it launches, readable from afar
export const LASER_DIM = 0x3a2a52;      // mast at rest, so it does not shout when idle
export const CHAT_COL = '#FFE6F0';      // chat panel glow (soft white-pink)
export const ROAD_SURFACE_Y = 0;        // the ground/road is flat at y=0 (no raised plate geometry)
export const BALL_SIZE = 1.25;          // ball diameter: reduced by half from 2.5
export const FLY_Y = ROAD_SURFACE_Y + BALL_SIZE / 2 + 0.5;   // balls sit on top of the road: surface + half ball + 0.5 clearance
export const SKY_Y = 88;                // high in the sky: where words appear, and where they fade out (the tower is 12)

// CN Tower-style entrance: one mast with ring and chat panel at different heights.
// Tallest gold attention tower is ~13 units, so keep this no taller than that.
export const STATION_BASE = 16;         // station footprint width: exactly one district (GRID)
export const MAST_HEIGHT = 12;          // tokenizer mast height (no taller than tallest gold tower)
export const RING_HEIGHT = MAST_HEIGHT * 0.67;   // embedding ring at ~2/3 up the mast, like CN Tower's pod
export const CHAT_HEIGHT = MAST_HEIGHT;          // chat panel at the top of the mast
export const WALL_FLOAT_Y = 0;          // output wall stands on ground level (no floating)

// Ball route: starts at chat panel (top), goes down mast, through ring, to ground, into layer 1.
// ROOF_FLY_Y is now the top of the mast where balls start their journey.
export const ROOF_FLY_Y = CHAT_HEIGHT + BALL_SIZE / 2 + 0.5;   // ball centre at chat panel (top of mast)

// The embedding ring: centered on the mast at RING_HEIGHT. One definition here so stream.js and entrance.js can 
// never drift apart.
export function ringCrossZ(layout) { return layout.LASER_Z; }   // ring is concentric with mast, same z position

// Centre of layer 1's district: where the return ball from layer 40 lands before it is removed. One definition,
// used by flow.js (the real return ball) and brain.js (the T-key test ball).
export function layer1Center(deps) {
  const { GRID, districtOrigin } = deps;
  const [ox, oz] = districtOrigin(0);
  return { x: ox + GRID / 2, z: oz + GRID / 2 };
}

// Where the stations stand, in city coordinates. Stations are placed at their corresponding district positions,
// centered on each district's x coordinate, and no wider than one district (GRID). The entrance flows into layer 1
// and the output wall sits beside layer 40. Each station is a full district deep along z, so they never overlap:
// chat panel -> tokenizer tower -> embedding ring tower -> layer 1, with a gap before each.
export function makeLayout(deps) {
  const { NL, GRID, COLS, PITCH_X, districtOrigin } = deps;
  const [gx0, gz0] = districtOrigin(0);            // first district: the entrance is just before it
  const [lx40, lz40] = districtOrigin(NL - 1);     // last district: the output wall is just after it
  return {
    cityW: COLS * PITCH_X,
    // Entrance stations placed at layer 1's x position, just before its z edge. Each tower occupies one full
    // district of depth (GRID), spaced a gap apart so the row reads chat -> tokenizer -> embedding -> layer 1.
    CHAT_X: gx0 + GRID / 2,                        // chat panel centered on layer 1's x
    CHAT_Z: gz0 - GRID / 2 - STATION_BASE - 8,     // one district deep + a gap before the tokenizer
    LASER_X: gx0 + GRID / 2,                       // tokenizer at layer 1's x
    LASER_Z: gz0 - GRID / 2 - STATION_BASE / 2 - 4,// one district deep + a gap before the ring
    RING_X: gx0 + GRID / 2,                        // embedding at layer 1's x
    RING_Z: gz0 - GRID / 2 - STATION_BASE / 2,     // just before layer 1's front edge
    // Output wall placed beside layer 40, one district deep, with a gap after it.
    OUT_X: lx40 + GRID / 2,                        // output wall centered on layer 40's x
    OUT_Z: lz40 + GRID + STATION_BASE / 2 + 4,     // a gap after layer 40
    firstZ: gz0 + GRID / 2,                        // front edge of district 1, where reading balls enter
  };
}

// Faux-shaded box with its base at y = 0: the same recipe the city uses, so stations look like they belong.
export function stationBox(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0).toNonIndexed();
  const pos = g.attributes.position; const nor = g.attributes.normal;
  const col = new Float32Array(pos.count * 3);
  for (let v = 0; v < pos.count; v++) {
    const y = pos.getY(v) / h; const ny = nor.getY(v); const nx = nor.getX(v);
    let k = ny > 0.5 ? 1.0 : ny < -0.5 ? 0.15 : nx !== 0 ? 0.62 : 0.78;
    if (ny < 0.5) k *= 0.45 + 0.55 * y;            // darker toward the ground
    col.set([k, k, k], v * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

export function init(deps) {
  const { scene, glowTex, layout } = deps;
  const { CHAT_X, LASER_X, RING_X, firstZ } = layout;
  const ringZ = ringCrossZ(layout);   // where reading balls cross the ring (one definition, see top of file)

  // ---------- ground path: faint glowing line from chat panel through all stations to output wall ----------
  // This is the visible route that balls follow. Drawn as a thin line on the ground plane. The entrance legs now
  // run along the tower centres (chat -> tokenizer -> ring -> layer 1), so the line passes under each station.
  const pathPoints = [
    new THREE.Vector3(CHAT_X, 0.1, layout.CHAT_Z),        // start at chat panel
    new THREE.Vector3(LASER_X, 0.1, layout.LASER_Z),      // through tokenizer
    new THREE.Vector3(RING_X, 0.1, layout.RING_Z),        // through embedding ring
    new THREE.Vector3(CHAT_X, 0.1, firstZ),               // into layer 1
  ];
  
  // Add all 40 district centers in serpentine order
  const { NL, GRID, districtOrigin } = deps;
  for (let i = 0; i < NL; i++) {
    const [dx, dz] = districtOrigin(i);
    pathPoints.push(new THREE.Vector3(dx + GRID / 2, 0.1, dz + GRID / 2));
  }
  
  // End at output wall (right beside layer 40)
  pathPoints.push(new THREE.Vector3(layout.OUT_X, 0.1, layout.OUT_Z));
  
  const pathGeom = new THREE.BufferGeometry().setFromPoints(pathPoints);
  const pathMat = new THREE.LineBasicMaterial({ 
    color: new THREE.Color('#7B2CFF'), 
    transparent: true, 
    opacity: 0.3,
    fog: false 
  });
  const groundPath = new THREE.Line(pathGeom, pathMat);
  scene.add(groundPath);

  // Log the first 5 waypoints so we can confirm balls follow the path from layer 1 to 40.
  console.log('[MARS] Ground path waypoints (first 5):');
  for (let i = 0; i < Math.min(5, pathPoints.length); i++) {
    const p = pathPoints[i];
    console.log(`  waypoint ${i}: x=${p.x.toFixed(2)}, y=${p.y.toFixed(2)}, z=${p.z.toFixed(2)}`);
  }
  console.log(`[MARS] Total waypoints: ${pathPoints.length} (expect 45: 4 entrance + 40 districts + 1 output)`);

  // ---------- CN Tower-style entrance: one mast with ring and chat panel ----------
  // No solid bases or tower boxes. Just the glowing mast, concentric ring, and chat panel at the top.

  // Chat panel: the white glowing piece at the top of the mast.
  const chatGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTex, color: new THREE.Color(CHAT_COL), blending: THREE.AdditiveBlending,
    transparent: true, depthWrite: false, fog: false, opacity: 0.4,
  }));
  chatGlow.scale.set(12, 6, 1);
  chatGlow.position.set(LASER_X, CHAT_HEIGHT, layout.LASER_Z);   // at the top of the mast
  scene.add(chatGlow);

  // Tokenizer mast: one tall vertical glowing line rising from the ground beside layer 1.
  const laserMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(LASER_DIM), fog: true });
  const laser = new THREE.Mesh(new THREE.BoxGeometry(0.3, MAST_HEIGHT, 0.3), laserMat);   // thin vertical mast
  laser.position.set(LASER_X, MAST_HEIGHT / 2, layout.LASER_Z);   // base at ground, rises to MAST_HEIGHT
  scene.add(laser);

  const laserGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTex, color: new THREE.Color(LASER_COL), blending: THREE.AdditiveBlending,
    transparent: true, depthWrite: false, fog: false, opacity: 0.3,
  }));
  laserGlow.scale.set(4, MAST_HEIGHT * 0.8, 1);   // glow halo along the mast
  laserGlow.position.set(LASER_X, MAST_HEIGHT / 2, layout.LASER_Z - 0.5);
  scene.add(laserGlow);

  // Embedding ring: concentric around the mast at ~2/3 height, like the CN Tower's pod.
  const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(RING_COL), fog: true });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(5, 0.35, 8, 48), ringMat);
  ring.position.set(LASER_X, RING_HEIGHT, layout.LASER_Z);   // centered on mast at RING_HEIGHT
  ring.rotation.x = Math.PI / 2;                   // horizontal, so mast passes through its middle
  scene.add(ring);

  const ringGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTex, color: new THREE.Color(RING_COL), blending: THREE.AdditiveBlending,
    transparent: true, depthWrite: false, fog: false, opacity: 0.25,
  }));
  ringGlow.scale.set(14, 14, 1);
  ringGlow.position.copy(ring.position);
  scene.add(ringGlow);

  // Colours are built once; the per-frame lerp only reads them.
  const laserDimC = new THREE.Color(LASER_DIM);
  const laserHotC = new THREE.Color(LASER_COL);
  const ringBaseC = new THREE.Color(RING_COL);
  const ringHotC = new THREE.Color('#F0E4FF');

  // Chat panel: base glow plus a flash that an arriving output ball sets off.
  const CHAT_BASE = 0.4;
  let chatFlash = 0;
  let ringFlash = 0;                                   // 1 the moment a token crosses the ring, then fades

  // heat 0..1: how strongly the entrance is being used right now. flow.js drives it.
  function step(dt, readHeat) {
    const k = Math.min(1, dt * 3);
    laserMat.color.lerp(readHeat ? laserHotC : laserDimC, k);
    laserGlow.material.opacity = 0.3 + readHeat * 0.4;
    // The ring brightens on its own slow pulse, and faster while tokens pass through it.
    const pulse = 0.25 + 0.12 * Math.sin(performance.now() / 1000 * (1.2 + readHeat * 3));
    ringFlash *= Math.exp(-2.6 * dt);
    ringGlow.material.opacity = Math.min(1, pulse + readHeat * 0.15 + ringFlash * 0.75);
    ringGlow.scale.setScalar(14 + 8 * ringFlash);
    ringMat.color.copy(ringBaseC).lerp(ringHotC, ringFlash);
    // Chat panel brightens a little while reading, and flashes hard when an output ball lands on it.
    chatFlash *= Math.exp(-3.2 * dt);                    // the flash decays away on its own
    chatGlow.material.opacity = Math.min(1, CHAT_BASE + readHeat * 0.25 + chatFlash);
  }

  // Called when a ball arrives at the chat panel: one bright flash that fades out over about a second.
  function flashChatPanel() { chatFlash = 0.6; }

  // Called each time a token passes through the ring: it glows for about a second.
  function flashRing() { ringFlash = 1; }

  return { step, flashChatPanel, flashRing, laser, ring, laserMat, ringMat, chatGlow };
}