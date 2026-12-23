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

/** What the ground is made of, drawn by the shader (no picture to download): square paving stones with joints, asphalt or
 *  earth with a fine grain and faint larger patches. Where a stone is smaller than a dot on the screen only its average shows. */
const MADE_OF = {
  paving: `vec2 q = vGround / 0.5, w = fwidth(q) + 1e-4, d = 0.5 - abs(fract(q) - 0.5);
    float seen = 1.0 - smoothstep(0.2, 0.6, max(w.x, w.y)), joint = 1.0 - min(smoothstep(0.015, 0.03 + w.x, d.x), smoothstep(0.015, 0.03 + w.y, d.y));
    diffuseColor.rgb *= (1.0 - 0.05 * (1.0 - seen)) * (1.0 + seen * (0.09 * (groundHash(floor(q)) - 0.5) - 0.26 * joint));
    diffuseColor.rgb *= 0.965 + 0.07 * groundNoise(vGround * 0.23);`,
  rough: `vec2 q = vGround * 16.0; float seen = 1.0 - smoothstep(0.4, 1.2, max(fwidth(q).x, fwidth(q).y));
    diffuseColor.rgb *= 1.0 + seen * 0.16 * (groundHash(floor(q)) - 0.5);
    diffuseColor.rgb *= 0.9 + 0.13 * groundNoise(vGround * 0.16) + 0.07 * groundNoise(vGround * 0.9);`,
};
const NOISE = `float groundHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  float groundNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(groundHash(i), groundHash(i + vec2(1.0, 0.0)), f.x), mix(groundHash(i + vec2(0.0, 1.0)), groundHash(i + 1.0), f.x), f.y); }`;
export function paved(m: THREE.Material, of: keyof typeof MADE_OF) {   // after patchGround: it reads vGround
  addPatch(m, `made-of-${of}`, (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>\n{ ${MADE_OF[of]} }`)
      .replace('void main() {', `${NOISE} void main() {`);
  });
}

/** The same paving stones on the upper sides of a part of the building (the sunken walk, its stairs and little bridges). */
export function stoned(m: THREE.Material) {
  addPatch(m, 'stoned', (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vGround; varying float vUpward;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvGround = (modelMatrix * vec4(transformed, 1.0)).xz; vUpward = (modelMatrix * vec4(objectNormal, 0.0)).y;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vGround; varying float vUpward;')
      .replace('#include <color_fragment>', `#include <color_fragment>\nif (vUpward > 0.7) { ${MADE_OF.paving} }`)
      .replace('void main() {', `${NOISE} void main() {`);
  });
}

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
