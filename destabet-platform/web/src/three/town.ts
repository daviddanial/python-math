import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { addPatch } from './gpu';

/**
 * The street round the building, better than the file that carries it (cad/site_to_sculta.py: a ball on a stick for a
 * tree). The trees are made here, so they cost nothing to download: an uneven crown of several lumps with a ragged edge
 * near the building, a simple one further off. Leaves are speckled by the shader.
 */
const rnd = (i: number, k = 0) => { const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); };

/** One lump of leaves: a ball with bumps. `low` = how dark its underside is. */
function lump(at: THREE.Vector3, r: number, detail: number, seed: number) {
  const g = new THREE.IcosahedronGeometry(1, detail), p = g.getAttribute('position'), v = new THREE.Vector3();
  const shade = new Float32Array(p.count * 3), light = 0.9 + 0.2 * rnd(seed, 5);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const key = Math.round(v.x * 50) * 3 + Math.round(v.y * 50) * 5 + Math.round(v.z * 50) * 7;   // the same corner moves the same way in every triangle
    const bump = 0.84 + 0.3 * rnd(key, seed), y = v.y;
    v.multiplyScalar(r * bump);
    v.y *= y < 0 ? 0.72 : 0.95;
    p.setXYZ(i, v.x + at.x, v.y + at.y, v.z + at.z);
    shade.fill(light * (0.62 + 0.38 * THREE.MathUtils.smoothstep(y, -0.7, 0.6)), i * 3, i * 3 + 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(shade, 3));
  g.deleteAttribute('uv');
  return g;
}

/** Leaves catch the light as one soft mass: every normal leans towards "away from the middle of the crown". */
function soften(g: THREE.BufferGeometry, middle: THREE.Vector3) {
  g.computeVertexNormals();
  const p = g.getAttribute('position'), n = g.getAttribute('normal'), a = new THREE.Vector3(), b = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    a.fromBufferAttribute(p, i).sub(middle).normalize(); b.fromBufferAttribute(n, i).lerp(a, 0.62).normalize();
    n.setXYZ(i, b.x, b.y, b.z);
  }
  return g;
}

function stick(from: THREE.Vector3, to: THREE.Vector3, r0: number, r1: number, sides: number) {
  const d = to.clone().sub(from), g = new THREE.CylinderGeometry(r1, r0, d.length(), sides, 1, true);
  g.applyMatrix4(new THREE.Matrix4().compose(from.clone().addScaledVector(d, 0.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()), new THREE.Vector3(1, 1, 1)));
  g.deleteAttribute('uv');
  return g;
}

/** Leaves and wood of a tree about 6 m high, its foot at 0 (y up). Near: 6 lumps and branches (about 500 triangles); far: 2 (110). */
function tree(near: boolean) {
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z), middle = V(0, 3.9, 0);
  const lumps = near
    ? [lump(V(0.05, 4.7, 0), 1.35, 1, 1), lump(V(1.0, 3.9, 0.35), 1.12, 1, 2), lump(V(-0.9, 4.0, 0.6), 1.1, 1, 3), lump(V(-0.35, 3.75, -1.0), 1.15, 1, 4), lump(V(0.75, 4.25, -0.8), 0.95, 1, 5), lump(V(0.1, 3.5, 0.95), 0.95, 1, 6)]
    : [lump(V(0.1, 4.2, 0), 1.75, 1, 7), lump(V(-0.7, 3.7, 0.5), 1.25, 0, 8)];
  const wood = near
    ? [stick(V(0, -0.15, 0), V(0.05, 2.5, 0.03), 0.17, 0.11, 7), stick(V(0.05, 2.3, 0.03), V(0.85, 3.7, 0.3), 0.08, 0.035, 4), stick(V(0.04, 2.1, 0.02), V(-0.75, 3.7, 0.5), 0.08, 0.035, 4), stick(V(0.05, 2.45, 0.03), V(0, 4.2, -0.5), 0.09, 0.03, 4)]
    : [stick(V(0, -0.15, 0), V(0.04, 3.0, 0), 0.17, 0.1, 4)];
  const leaves = soften(mergeGeometries(lumps)!, middle), stem = mergeGeometries(wood)!;
  [...lumps, ...wood].forEach((g) => g.dispose());
  return { leaves, stem };
}

/** Speckled leaves; near the outline of a lump some of them are left out, so the crown has no hard edge. */
function patchLeaves(m: THREE.Material) {
  addPatch(m, 'leaves', (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLeaf;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLeaf = position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vLeaf;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec3 leafAt = vLeaf * 6.5;
        float leafSmall = max(length(dFdx(leafAt)), length(dFdy(leafAt))), leafSeen = 1.0 - smoothstep(0.35, 1.1, leafSmall);
        vec3 leafId = floor(leafAt + 0.35 * sin(leafAt.yzx * 1.7));
        float leafHash = fract(sin(dot(leafId, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        // close by, every patch breaks up into leaves
        float leafNear = 1.0 - smoothstep(0.05, 0.2, leafSmall), leafRim = abs(dot(normal, normalize(vViewPosition)));
        vec3 leafFine = leafAt * 3.7 + 0.9 * sin(leafAt.zxy * 5.3) + 4.0 * leafHash;
        float leafOne = fract(sin(dot(floor(leafFine), vec3(39.3468, 11.1351, 83.1554))) * 24634.6345);
        diffuseColor.rgb *= (1.0 + leafSeen * (leafHash - 0.5) * mix(0.62, 0.3, leafNear)) * (1.0 + leafNear * (leafOne - 0.5) * 0.85);
        if (leafSeen > 0.05 && mix(leafHash, leafOne, leafNear) > 0.42 + 1.5 * leafRim) discard;`);
  });
}

/** Swaps the plain trees of a loaded site for these: the ones within `reach` metres of `around` in detail. */
export function growTrees(site: THREE.Object3D, around: THREE.Box3, reach = 40) {
  if (site.userData.grown) return;
  site.userData.grown = true;
  const plain: THREE.InstancedMesh[] = [];
  site.traverse((o) => { const m = o as THREE.InstancedMesh; if (m.isInstancedMesh && /^(leaves|bark)$/.test((m.material as THREE.Material).name)) plain.push(m); });
  if (plain.length !== 2) return;   // another site file: its own trees stay
  const box = around.clone().expandByScalar(reach), one = plain[0], at = new THREE.Matrix4(), where = new THREE.Vector3(), sets: number[][] = [[], []];
  const frame = one.matrixWorld, turned = new THREE.Matrix4();
  // the file's tree stands along its own up axis and in its own units: keep the place and the size, and stand the new one up straight
  const place: THREE.Matrix4[] = [], ball = plain.find((m) => (m.material as THREE.Material).name === 'leaves')!.geometry;
  if (!ball.boundingSphere) ball.computeBoundingSphere();
  const unit = ball.boundingSphere!.radius / 2;   // its crown is 2 m from the middle to the top at size 1
  for (let i = 0; i < one.count; i++) {
    one.getMatrixAt(i, at); turned.multiplyMatrices(frame, at);
    const size = turned.getMaxScaleOnAxis() * unit; where.setFromMatrixPosition(turned);
    place.push(new THREE.Matrix4().compose(where, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd(i, 3) * Math.PI * 2), new THREE.Vector3(size, size * (0.92 + 0.22 * rnd(i, 4)), size)));
    where.y = around.min.y + 1;
    sets[box.containsPoint(where) ? 0 : 1].push(i);
  }
  const back = new THREE.Matrix4().copy(site.matrixWorld).invert(), tint = new THREE.Color();
  for (const [far, set] of sets.entries()) {
    if (!set.length) continue;
    const g = tree(!far);
    for (const old of plain) {
      const mat = old.material as THREE.MeshStandardMaterial, green = mat.name === 'leaves', mesh = new THREE.InstancedMesh(green ? g.leaves : g.stem, mat, set.length);
      set.forEach((i, k) => {
        mesh.setMatrixAt(k, turned.multiplyMatrices(back, place[i]));
        if (green) mesh.setColorAt(k, tint.setRGB(0.86 + 0.3 * rnd(i, 7), 0.9 + 0.2 * rnd(i, 8), 0.8 + 0.25 * rnd(i, 9)));
      });
      if (green) { mat.vertexColors = true; mat.roughness = 0.95; patchLeaves(mat); }
      mesh.raycast = () => {}; mesh.userData.walkIgnore = old.userData.walkIgnore; mesh.name = `${mat.name}${far ? '_far' : ''}`;
      mesh.receiveShadow = true; mesh.castShadow = !far && green;
      mesh.computeBoundingSphere();
      site.add(mesh);
    }
  }
  for (const m of plain) { m.removeFromParent(); m.geometry.dispose(); }
}
