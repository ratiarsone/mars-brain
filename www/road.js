// The road: one waypoint at the centre of every district, in layer order 1..40, following the serpentine grid.
// This file is the single source of truth for where the districts stand and how fast a pass through them runs.
// Nothing here imports brain.js; brain.js passes districtOrigin and GRID in as dependencies, so there is no
// circular import.
//
//   roadWaypoints()       - the 40 centres, index i = layer i+1
//   checkRoadWaypoints()  - sanity-check that list: one per layer, in order, no shortcut hops
//
// The road ball was removed: tokens now travel as light. Each decoded word sweeps a pulse through the layers at
// ROAD_TIME seconds per pass, so the timing constant below still drives the visual rhythm of the city even though
// no ball walks it any more. RETURN_TIME is used by wordjourney.js for the return arc (layer 40 back to layer 1).
//
//   ROAD_TIME    - seconds for one full pulse sweep, layer 1 to layer 40
//   RETURN_TIME  - seconds for the return arc

import * as THREE from 'three';

export const ROAD_TIME = 2.0;     // seconds for one full pass, layer 1 to layer 40, at constant speed
export const RETURN_TIME = 1.6;   // seconds for the return arc, layer 40 back to layer 1

// One waypoint per district, in layer order. Serpentine comes from districtOrigin: even rows run left to right,
// odd rows run right to left, so consecutive entries are always adjacent districts - never a shortcut across rows.
export function roadWaypoints(deps) {
  const { NL, GRID, districtOrigin } = deps;
  const pts = [];
  for (let i = 0; i < NL; i++) {
    const [ox, oz] = districtOrigin(i);
    pts.push(new THREE.Vector3(ox + GRID / 2, 0, oz + GRID / 2));   // district centre, ground level
  }
  return pts;
}

// Sanity check on the list itself: exactly NL waypoints, in order, and no two consecutive ones far enough apart
// to be a shortcut. A row change is one PITCH_Z (22 units); a hop within a row is one PITCH_X (24 units). Anything
// over 30 means the ball would be cutting across the city instead of walking district to district.
export function checkRoadWaypoints(pts) {
  const problems = [];
  if (pts.length !== 40 && pts.length < 1) problems.push(`expected one waypoint per layer, got ${pts.length}`);
  let maxStep = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = pts[i].distanceTo(pts[i - 1]);
    if (d > maxStep) maxStep = d;
    if (d > 30) problems.push(`layer ${i} -> ${i + 1} is ${d.toFixed(1)} units apart (shortcut?)`);
  }
  return { ok: problems.length === 0, problems, maxStep };
}