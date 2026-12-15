// The W tour's caption: big, in the middle of the screen, with thin glowing arrows to what it is about.
// (The live view keeps its small caption at the bottom; that one belongs to brain.js.)
//
//   show(title, detail) / hide()   - fade in, fade out (FADE seconds); the arrows fade with the text
//   update(camera, points)         - every frame: one arrow per 3D point, from the edge of the text box to the point.
//                                    It is worked out again each frame, so arrows follow a moving camera or ball.

import * as THREE from 'three';

export const FADE = 0.5;
export const BOX_HALF_H = 0.24;      // room kept free for the text, as a fraction of half the screen height
export const BOX_HALF_W = 0.58;      // ... and of half the width
const MAX_ARROWS = 9;                // the experts stop needs the most: 8 experts and the shared one
const TIP_GAP = 7, HEAD = 11;        // px: the tip stops just short of its target; size of the arrow head
const SVG = 'http://www.w3.org/2000/svg';

export function makeTourCaption() {
  const root = document.createElement('div');
  root.id = 'tour';
  const svg = document.createElementNS(SVG, 'svg');
  const arrows = Array.from({ length: MAX_ARROWS }, () => {
    const g = document.createElementNS(SVG, 'g');
    const path = (cls) => { const p = document.createElementNS(SVG, 'path'); p.setAttribute('class', cls); g.append(p); return p; };
    const a = { g, glow: path('glow'), line: path('line') };
    g.style.display = 'none';
    svg.append(g);
    return a;
  });
  const box = document.createElement('div'); box.className = 'box';
  const title = document.createElement('div'); title.className = 'title';
  const detail = document.createElement('div'); detail.className = 'detail';
  box.append(title, detail);
  root.append(svg, box);
  document.body.append(root);

  let shown = false;
  let w = 0, h = 0;                  // half size of the text box, px
  function show(t, d) {
    title.textContent = t; detail.textContent = d;
    w = box.offsetWidth / 2; h = box.offsetHeight / 2;
    root.style.opacity = '1';
    shown = true;
  }
  function hide() { if (shown) { root.style.opacity = '0'; shown = false; } }

  const v = new THREE.Vector3();
  function update(camera, points) {
    camera.updateMatrixWorld();
    const cx = innerWidth / 2, cy = innerHeight / 2;
    arrows.forEach((a, i) => {
      const p = points[i];
      let d = '';
      if (p) {
        v.copy(p).project(camera);
        const dx = v.x * cx, dy = -v.y * cy;                                // from the middle of the screen, px
        const len = Math.hypot(dx, dy);
        const edge = 1 / Math.max(Math.abs(dx) / w, Math.abs(dy) / h);     // where the line leaves the text box
        const from = edge * len + 4, to = len - TIP_GAP;
        if (v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1 && to - from > HEAD) {
          const ux = dx / len, uy = dy / len;
          const at = (s, side = 0) => `${(cx + ux * s - uy * side).toFixed(1)} ${(cy + uy * s + ux * side).toFixed(1)}`;
          d = `M${at(from)}L${at(to)}M${at(to - HEAD, HEAD * 0.45)}L${at(to)}L${at(to - HEAD, -HEAD * 0.45)}`;
        }
      }
      a.g.style.display = d ? '' : 'none';
      if (d) { a.glow.setAttribute('d', d); a.line.setAttribute('d', d); }
    });
  }
  return { show, hide, update, isShown: () => shown };
}
