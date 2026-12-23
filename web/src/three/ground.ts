import * as THREE from 'three';
import { addPatch } from './gpu';

/**
 * The street with a hole in it. A building with an underground floor has a sunken walk before it, reached by stairs from
 * the street (blender/underground_kit.py). The ground round the building is another file (the surroundings) and knows
 * nothing of that, so the building brings the outline of what is dug away (its extra "ground_opening") and every ground
 * that is drawn leaves it out.
 */
export type Ring = [x: number, z: number][];

/** The outline as a small picture seen from above. `at`: its corner (x, z), and one over its size. */
const HOLE = { map: { value: null as THREE.Texture | null }, at: { value: new THREE.Vector4() } };
let rings: Ring[] = [];

/** What is dug away from now on; an empty list closes the ground again. */
export function digOut(open: Ring[]) {
  rings = open;
  HOLE.map.value?.dispose(); HOLE.map.value = null; HOLE.at.value.set(0, 0, 0, 0);
  if (!open.length) return;
  const xs = open.flatMap((r) => r.map((p) => p[0])), zs = open.flatMap((r) => r.map((p) => p[1]));
  const x0 = Math.min(...xs) - 1, x1 = Math.max(...xs) + 1, z0 = Math.min(...zs) - 1, z1 = Math.max(...zs) + 1;
  const c = document.createElement('canvas'); c.width = 1024; c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#fff';
  for (const r of open) {
    g.beginPath();
    r.forEach(([x, z], i) => { const u = ((x - x0) / (x1 - x0)) * c.width, v = ((z - z0) / (z1 - z0)) * c.height; if (i) g.lineTo(u, v); else g.moveTo(u, v); });
    g.closePath(); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.flipY = false; t.generateMipmaps = false; t.minFilter = t.magFilter = THREE.LinearFilter;
  HOLE.map.value = t; HOLE.at.value.set(x0, z0, 1 / (x1 - x0), 1 / (z1 - z0));
}

/** Where the ground is dug away along the line z: from x to x. */
export const dugAlong = (z: number): [from: number, to: number][] => rings.flatMap((r) => {
  const xs: number[] = [];
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [ax, az] = r[i], [bx, bz] = r[j];
    if ((az > z) !== (bz > z)) xs.push(((bx - ax) * (z - az)) / (bz - az) + ax);
  }
  xs.sort((a, b) => a - b);
  return Array.from({ length: xs.length >> 1 }, (_, i): [number, number] => [xs[i * 2], xs[i * 2 + 1]]);
});

/** A ground that is not drawn where it is dug away. */
export function patchGround(m: THREE.Material) {
  addPatch(m, 'hole', (s) => {
    s.uniforms.uHole = HOLE.map; s.uniforms.uHoleAt = HOLE.at;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vGround;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvGround = (modelMatrix * vec4(transformed, 1.0)).xz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vGround; uniform sampler2D uHole; uniform vec4 uHoleAt;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        if (uHoleAt.z > 0.0) {
          vec2 hole = (vGround - uHoleAt.xy) * uHoleAt.zw;
          if (all(greaterThan(hole, vec2(0.0))) && all(lessThan(hole, vec2(1.0))) && texture2D(uHole, hole).r > 0.5) discard;
        }`);
  });
}
