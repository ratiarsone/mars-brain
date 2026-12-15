// How far back the orbiting camera has to be so the whole word journey stays on screen: the tower, layer 1, the top
// of the return arc and the output wall, and with sky: true also the sky above the tower, where the words are. The tower and the wall stand at opposite corners
// of the city, so the distance depends on the angle. It is worked out once for a ring of angles, then smoothed.

import { makeLayout, layer1Center, SKY_Y } from './entrance.js';
import { WORD_HEIGHT } from './wordsprites.js';

const STEPS = 72;
const SKY_PAD = 44;         // words drift sideways in the sky and are wide: room for that, left and right of the tower
const SIDE = 0.93, TOP = 0.94, BOTTOM = 0.88;    // how close to the screen edges (1 = the edge) a point may come

export function makeFraming({ NL, GRID, COLS, PITCH_X, districtOrigin, camera, minDist, target, rise, sky = false }) {
  const deps = { NL, GRID, COLS, PITCH_X, districtOrigin };
  const L = makeLayout(deps); const l1 = layer1Center(deps);
  const points = [
    [L.LASER_X, sky ? SKY_Y + WORD_HEIGHT * 0.4 : 43, L.LASER_Z, sky ? SKY_PAD : 0], [L.LASER_X, 0, L.LASER_Z], [l1.x, 0, l1.z],
    [(L.OUT_X + l1.x) / 2, 43, (L.OUT_Z + l1.z) / 2],
    [L.OUT_X - GRID / 2, 0, L.OUT_Z], [L.OUT_X + GRID / 2, 0, L.OUT_Z], [L.OUT_X, 14, L.OUT_Z],
  ];
  const tan = Math.tan((camera.fov * Math.PI) / 360);

  function fits(a, d) {
    const len = Math.hypot(d, rise);
    const ca = Math.cos(a), sa = Math.sin(a);
    const f = [-ca * d / len, -rise / len, -sa * d / len];       // camera -> target
    const r = [sa, 0, -ca];                                      // camera right
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    return points.every(([x, y, z, pad = 0]) => {
      const v = [x - target.x - ca * d, y - target.y - rise, z - target.z - sa * d];
      const dot = (b) => v[0] * b[0] + v[1] * b[1] + v[2] * b[2];
      const depth = dot(f); if (depth < 1) return false;
      const sy = dot(u) / (depth * tan);
      return (Math.abs(dot(r)) + pad) / (depth * tan * camera.aspect) <= SIDE && sy <= TOP && sy >= -BOTTOM;
    });
  }

  const need = Array.from({ length: STEPS }, (_, i) => {
    let d = minDist;
    while (!fits((i / STEPS) * 2 * Math.PI, d) && d < minDist * 3) d += 1;
    return d;
  });
  // Widest need of the neighbours, then an average over the same span: smooth, and never closer than needed.
  const near = (arr, i, pick) => pick([-2, -1, 0, 1, 2].map((o) => arr[(i + o + STEPS) % STEPS]));
  const wide = need.map((_, i) => near(need, i, (v) => Math.max(...v)));
  const ring = wide.map((_, i) => near(wide, i, (v) => v.reduce((x, y) => x + y) / v.length));

  return (angle) => {
    const x = ((angle / (2 * Math.PI)) % 1 + 1) % 1 * STEPS;
    const i = Math.floor(x) % STEPS; const k = x - Math.floor(x);
    return ring[i] * (1 - k) + ring[(i + 1) % STEPS] * k;
  };
}
