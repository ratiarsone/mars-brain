// The far end of the journey: the output wall.
//   A low translucent wall of 240 bars after layer 40, one bar per slice of the vocabulary. The bars are picked
//   at random, for show: one flashes gold for each word, then decays.
// The balls that leave this wall live in wordjourney.js.

import * as THREE from 'three';
import { GOLD, WALL_FLOAT_Y, stationBox } from './entrance.js';

const WALL_BARS = 240;        // also mirrored in brain.js for the scene bbox
const WALL_BAR_H = 8;         // bar height: tallest bar a little lower than tallest gold attention tower (~13)

export function init(deps) {
  const { scene, live, hash, layout } = deps;
  const { OUT_X, OUT_Z } = layout;

  // ---------- output wall: 240 translucent bars standing on the ground, no floating, no block under it ----------
  // The bars stand at ground level (WALL_FLOAT_Y=0); one bar per slice of the vocabulary. The bar for the token 
  // just written flashes gold, then decays. One district wide. Tallest bar is a little lower than tallest gold tower.
  const WALL_WIDTH = deps.GRID;   // exactly one district wide (GRID units)
  const wallMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: true, transparent: true, opacity: 0.5 });
  const wall = new THREE.InstancedMesh(stationBox(0.24, 1, 0.24), wallMat, WALL_BARS);
  wall.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  {
    const m4 = new THREE.Matrix4();
    const col = new Float32Array(WALL_BARS * 3);
    const barCol = new THREE.Color(0.13, 0.03, 0.20);
    for (let i = 0; i < WALL_BARS; i++) {
      const h = WALL_BAR_H * (0.55 + 0.45 * hash(i, 13) ** 1.6);   // bars: about 4.4 to 8 units tall
      const bx = OUT_X - WALL_WIDTH / 2 + (i / (WALL_BARS - 1)) * WALL_WIDTH;   // edge-to-edge spacing
      m4.makeScale(1, h, 1).setPosition(bx, WALL_FLOAT_Y, OUT_Z);   // bars stand on ground level
      wall.setMatrixAt(i, m4);
      barCol.toArray(col, i * 3);
    }
    wall.instanceColor = new THREE.InstancedBufferAttribute(col, 3);
    wall.instanceColor.setUsage(THREE.DynamicDrawUsage);
    scene.add(wall);
  }
  const wallBase = new Float32Array(WALL_BARS * 3);
  wallBase.set(wall.instanceColor.array);
  const wallHot = new THREE.Color(GOLD);
  let pickedBar = -1; let pickGlow = 0;

  // ---------- output wall shimmer and gold flash ----------
  let lastWordAt = -1e9;
  
  // Track bar heights for smooth animation
  const wallHeights = new Float32Array(WALL_BARS);
  const wallTargetHeights = new Float32Array(WALL_BARS);
  const wallBaseHeights = new Float32Array(WALL_BARS);
  {
    // Initialize base heights (same as initial static heights)
    for (let i = 0; i < WALL_BARS; i++) {
      const h = WALL_BAR_H * (0.55 + 0.45 * hash(i, 13) ** 1.6);
      wallBaseHeights[i] = h;
      wallHeights[i] = h;
      wallTargetHeights[i] = h;
    }
  }
  
  let reScorePhase = 0;   // 0 = idle/settled, >0 = counting down during re-score animation

  function stepWall(dt, now) {
    if (live.busy && !live.prompt) {
      lastWordAt = now;
      
      // Start a new re-score phase when a word is generated
      if (reScorePhase <= 0) {
        reScorePhase = 0.8;   // 0.8 seconds for the shuffle animation
        
        // Pick a new bar and set target heights: most stay low, a few rise high, one shoots up brightest
        pickedBar = Math.floor(Math.random() * WALL_BARS);
        
        for (let i = 0; i < WALL_BARS; i++) {
          if (i === pickedBar) {
            // The chosen word: shoots up tallest and brightest
            wallTargetHeights[i] = wallBaseHeights[i] * 2.5;
          } else if (Math.random() < 0.15) {
            // Top candidates: rise moderately high
            wallTargetHeights[i] = wallBaseHeights[i] * (1.5 + Math.random() * 0.8);
          } else {
            // Others: settle back to base or slightly lower
            wallTargetHeights[i] = wallBaseHeights[i] * (0.7 + Math.random() * 0.4);
          }
        }
      }
      
      reScorePhase -= dt;
      pickGlow = Math.max(pickGlow, 1 - reScorePhase / 0.8);   // glow peaks at start of animation
      
    } else {
      // Idle: settle back to base heights with slow shimmer
      pickGlow *= Math.exp(-2.2 * dt);
      
      for (let i = 0; i < WALL_BARS; i++) {
        const shim = 0.5 + 0.5 * Math.sin(now * 0.7 - i * 0.05);
        wallTargetHeights[i] = wallBaseHeights[i] * (0.9 + 0.1 * shim);
      }
    }
    
    // Smoothly interpolate heights toward targets
    const heightLerp = Math.min(1, dt * 8);
    for (let i = 0; i < WALL_BARS; i++) {
      wallHeights[i] += (wallTargetHeights[i] - wallHeights[i]) * heightLerp;
      
      // Update instance matrix with new height (bars stand on ground level)
      const m4 = new THREE.Matrix4();
      const bx = OUT_X - WALL_WIDTH / 2 + (i / (WALL_BARS - 1)) * WALL_WIDTH;   // edge-to-edge spacing
      m4.makeScale(1, wallHeights[i], 1).setPosition(bx, WALL_FLOAT_Y, OUT_Z);
      wall.setMatrixAt(i, m4);
    }
    wall.instanceMatrix.needsUpdate = true;
    
    // Update colors
    const arr = wall.instanceColor.array;
    for (let i = 0; i < WALL_BARS; i++) {
      const shim = 0.5 + 0.5 * Math.sin(now * 0.7 - i * 0.05);
      let k = (live.busy ? 0.3 : 0.12) * shim;
      if (i === pickedBar) k = Math.max(k, pickGlow);
      arr[i * 3] = wallBase[i * 3] + (wallHot.r - wallBase[i * 3]) * k;
      arr[i * 3 + 1] = wallBase[i * 3 + 1] + (wallHot.g - wallBase[i * 3 + 1]) * k;
      arr[i * 3 + 2] = wallBase[i * 3 + 2] + (wallHot.b - wallBase[i * 3 + 2]) * k;
    }
    wall.instanceColor.needsUpdate = true;
  }

  return { stepWall, lastWordAt: () => lastWordAt };
}
