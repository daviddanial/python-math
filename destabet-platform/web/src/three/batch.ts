import * as THREE from 'three';
import { addPatch } from './gpu';
import { patchShops, wallsOf } from './indoors';

/**
 * Fewer, bigger pieces to draw.
 *
 * The model comes as about 900 small meshes: every shop front, sign board, unit and railing is its own named object, so it
 * can be clicked, renamed or replaced (the blank SIGN_SHOP_… boards wait for their names). Drawing them one by one is what
 * costs time: about 1,200 draw calls for one picture. So the browser draws merged copies, one mesh per material for the
 * whole building (about 45), and keeps the pieces themselves in the scene on a layer only clicks and the walk look at.
 *
 * Inside the building the triangles of a merged mesh are sorted from the lowest floor up. Cutting the building at a floor
 * then only means drawing fewer of them: nothing is rebuilt.
 */
export const PICK_LAYER = 1;   // the model's own pieces: found by clicks, never drawn

export const floorOrder = (key: string) => (key === 'ground' ? 0 : key.startsWith('b') ? -Number(key.slice(1)) : Number(key));

export interface Part { mesh: THREE.Mesh; start: number; count: number; rank: number }   // rank: the floor's order

const materialsOf = (m: THREE.Mesh) => (Array.isArray(m.material) ? m.material : [m.material]) as THREE.MeshStandardMaterial[];

/** One part per material of a mesh (a glTF mesh has one; others may have groups). */
export function partsOf(mesh: THREE.Mesh, rank: number): { part: Part; material: THREE.MeshStandardMaterial }[] {
  const g = mesh.geometry, all = g.index ? g.index.count : g.getAttribute('position').count, mats = materialsOf(mesh);
  if (!Array.isArray(mesh.material)) return [{ part: { mesh, start: 0, count: all, rank }, material: mats[0] }];
  return g.groups.map((x) => ({ part: { mesh, start: x.start, count: Math.min(x.count, all - x.start), rank }, material: mats[x.materialIndex ?? 0] }));
}

export interface MergedGeometry { geometry: THREE.BufferGeometry; order: Part[]; firstVertex: number[]; ends: [rank: number, end: number][] }

/** Merges parts into one geometry in the root's own frame, lowest floor first. Normals take 4 bytes instead of 12. */
export function mergeParts(parts: Part[], toRoot: THREE.Matrix4): MergedGeometry {
  const order = [...parts].sort((a, b) => a.rank - b.rank);
  let nv = 0, ni = 0, hasUv = false, hasColor = false;
  for (const p of order) {
    const g = p.mesh.geometry;
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    nv += g.getAttribute('position').count; ni += p.count;
    hasUv ||= !!g.getAttribute('uv') && !!materialsOf(p.mesh).some((m) => m.map || m.normalMap || m.roughnessMap || m.emissiveMap);
    hasColor ||= !!g.getAttribute('color');
  }
  const pos = new Float32Array(nv * 3), nor = new Int8Array(nv * 4), uv = hasUv ? new Float32Array(nv * 2) : null;
  const col = hasColor ? new Float32Array(nv * 4).fill(1) : null;
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  const ends: [number, number][] = [], firstVertex: number[] = [];
  const m = new THREE.Matrix4(), nm = new THREE.Matrix3(), v = new THREE.Vector3();
  let vo = 0, io = 0;
  for (const p of order) {
    const g = p.mesh.geometry, P = g.getAttribute('position'), N = g.getAttribute('normal'), T = g.getAttribute('uv'), C = g.getAttribute('color'), I = g.index;
    m.multiplyMatrices(toRoot, p.mesh.matrixWorld);
    nm.getNormalMatrix(m);
    for (let i = 0; i < P.count; i++) {
      const k = vo + i;
      v.fromBufferAttribute(P, i).applyMatrix4(m);
      pos[k * 3] = v.x; pos[k * 3 + 1] = v.y; pos[k * 3 + 2] = v.z;
      v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize();
      nor[k * 4] = Math.round(v.x * 127); nor[k * 4 + 1] = Math.round(v.y * 127); nor[k * 4 + 2] = Math.round(v.z * 127);
      if (uv && T) { uv[k * 2] = T.getX(i); uv[k * 2 + 1] = T.getY(i); }
      if (col && C) { col[k * 4] = C.getX(i); col[k * 4 + 1] = C.getY(i); col[k * 4 + 2] = C.getZ(i); }
    }
    const flip = m.determinant() < 0;   // a mirrored piece: its triangles turn the other way
    for (let k = 0; k < p.count; k += 3) {
      const a = p.start + k, x = I ? I.getX(a) : a, y = I ? I.getX(a + 1) : a + 1, z = I ? I.getX(a + 2) : a + 2;
      idx[io + k] = vo + x; idx[io + k + 1] = vo + (flip ? z : y); idx[io + k + 2] = vo + (flip ? y : z);
    }
    firstVertex.push(vo);
    vo += P.count; io += p.count;
    if (ends.length && ends[ends.length - 1][0] === p.rank) ends[ends.length - 1][1] = io; else ends.push([p.rank, io]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
  if (uv) geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) geometry.setAttribute('color', new THREE.BufferAttribute(col, 4));
  geometry.setIndex(new THREE.BufferAttribute(idx, 1));
  return { geometry, order, firstVertex, ends };
}

/** Where a piece's triangles are in a merged mesh. */
interface Run { mesh: THREE.Mesh; i0: number; i1: number; rank: number }
const runsOf = (order: Part[]): Run[] => { let io = 0; return order.map((p) => ({ mesh: p.mesh, i0: io, i1: (io += p.count), rank: p.rank })); };

/** A merged mesh (or its outlines) that can stop at a floor, and be drawn without some of its pieces. */
export class Layered<T extends THREE.Mesh | THREE.LineSegments = THREE.Mesh | THREE.LineSegments> {
  private rank = Infinity;
  private out = new Set<THREE.Mesh>();
  private full: Uint16Array | Uint32Array | null = null;
  constructor(readonly object: T, private ends: [number, number][], private runs: Run[] = []) { quiet(object); }
  /** Leaves these pieces out (merged away, a closed alley, a unit someone is in); an empty set brings all of them back. */
  without(meshes: Set<THREE.Mesh>) {
    const out = new Set(this.runs.map((r) => r.mesh).filter((m) => meshes.has(m)));
    if (out.size === this.out.size && [...out].every((m) => this.out.has(m))) return;
    this.out = out;
    const index = this.object.geometry.index!, idx = index.array as Uint16Array | Uint32Array, ends: [number, number][] = [];
    this.full ??= idx.slice();
    let o = 0;
    for (const r of this.runs) {
      if (out.has(r.mesh)) continue;
      idx.set(this.full.subarray(r.i0, r.i1), o); o += r.i1 - r.i0;
      if (ends.length && ends[ends.length - 1][0] === r.rank) ends[ends.length - 1][1] = o; else ends.push([r.rank, o]);
    }
    index.needsUpdate = true;
    this.ends = ends; this.upTo(this.rank);
  }
  upTo(rank: number) {
    this.rank = rank;
    let end = 0;
    for (const [r, e] of this.ends) if (r <= rank) end = e;
    this.object.geometry.setDrawRange(0, end);
    this.object.visible = end > 0;
  }
}

/** Drawn only: never clicked, never walked into (the pieces it was made from are). */
function quiet(o: THREE.Object3D) { o.raycast = () => {}; o.userData.walkIgnore = true; o.matrixAutoUpdate = false; }

/** Two materials that look the same are drawn together. The name stays in (night lighting goes by name), except the floors' own. */
const looksLike = (m: THREE.MeshStandardMaterial) => [m.type, m.name.replace(/^(MAT_FLR)_.*/, '$1'), m.color?.getHex(), m.opacity, m.transparent, m.side, m.roughness, m.metalness,
  m.emissive?.getHex(), m.emissiveIntensity, m.map?.uuid, m.normalMap?.uuid, m.roughnessMap?.uuid, m.emissiveMap?.uuid, m.alphaTest, m.vertexColors].join('|');

/** Dense glass keeps the light out, thin glass (shop windows, railings) lets it through. */
export const solid = (m: THREE.Material) => !m.transparent || m.opacity >= 0.8;

/** Rough things (concrete, paint, paving, the neighbours) get the matte shader: they look the same and cost about half as
 *  much per pixel. Glass, metal and polished stone keep the full one. */
function dress(b: THREE.MeshStandardMaterial): THREE.Material {
  if (!b.isMeshStandardMaterial || b.metalness > 0.05 || b.roughness < 0.5 || b.transparent || b.normalMap || b.roughnessMap || b.metalnessMap || b.aoMap) return b.clone();
  const m = new THREE.MeshLambertMaterial({ name: b.name, color: b.color, map: b.map, emissive: b.emissive, emissiveMap: b.emissiveMap, emissiveIntensity: b.emissiveIntensity,
    side: b.side, alphaTest: b.alphaTest, vertexColors: b.vertexColors });
  m.userData = { ...b.userData };
  return m;
}

/** Groups meshes by material and merges each group. Every group gets its own copy of the material, so a cut through the
 *  facade or a night lamp never touches anything else that was made with the same one. */
export function mergeByMaterial(meshes: { mesh: THREE.Mesh; rank: number }[], toRoot: THREE.Matrix4) {
  const groups = new Map<string, { material: THREE.MeshStandardMaterial; parts: Part[] }>();
  for (const { mesh, rank } of meshes) for (const { part, material } of partsOf(mesh, rank)) {
    const k = looksLike(material);
    if (!groups.has(k)) groups.set(k, { material, parts: [] });
    groups.get(k)!.parts.push(part);
  }
  return [...groups.values()].map(({ material: built, parts }) => {
    const { geometry, ends, order } = mergeParts(parts, toRoot), material = dress(built);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `DRAWN_${material.name}`;
    mesh.castShadow = mesh.receiveShadow = solid(material);
    material.shadowSide = THREE.DoubleSide;   // many facade panels are single sheets: they throw a shadow from both sides
    return new Layered(mesh, ends, runsOf(order));
  });
}

function unitMaterial() {
  const m = new THREE.MeshLambertMaterial({ name: 'UNITS', vertexColors: true, side: THREE.DoubleSide, shadowSide: THREE.DoubleSide });
  addPatch(m, 'glow', (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 glow;\nvarying vec4 vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vGlow;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vGlow.rgb;');
  });
  patchShops(m);   // seen from the corridors: a shop front (three/indoors.ts)
  return m;
}

/** Every unit box in one mesh. Its colour and glow are stored per corner, so a new status only repaints numbers. */
export class UnitBatch {
  readonly layer: Layered<THREE.Mesh>;
  private range = new Map<string, { v0: number; v1: number }[]>();
  constructor(parts: { unit: string; part: Part }[], toRoot: THREE.Matrix4) {
    const unitOf = new Map(parts.map((p) => [p.part, p.unit]));
    const { geometry, order, firstVertex, ends } = mergeParts(parts.map((p) => p.part), toRoot);
    const n = geometry.getAttribute('position').count;
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(0.8), 3));
    geometry.setAttribute('glow', new THREE.BufferAttribute(new Float32Array(n * 4), 4));
    geometry.setAttribute('wall', new THREE.BufferAttribute(new Float32Array(n * 4), 4));
    order.forEach((p, k) => {
      const u = unitOf.get(p)!;
      this.range.set(u, [...(this.range.get(u) ?? []), { v0: firstVertex[k], v1: firstVertex[k + 1] ?? n }]);
    });
    const mesh = new THREE.Mesh(geometry, unitMaterial());
    mesh.name = 'DRAWN_UNITS'; mesh.castShadow = mesh.receiveShadow = true;
    this.layer = new Layered(mesh, ends, runsOf(order));
  }
  /** `let_`: the unit has a tenant (its shop is drawn with goods while walking). */
  paint(unit: string, color: THREE.Color, glow: THREE.Color, glowBy: number, let_ = false) {
    const g = this.layer.object.geometry, c = g.getAttribute('color') as THREE.BufferAttribute, e = g.getAttribute('glow') as THREE.BufferAttribute;
    for (const r of this.range.get(unit) ?? []) for (let i = r.v0; i < r.v1; i++) { c.setXYZ(i, color.r, color.g, color.b); e.setXYZW(i, glow.r * glowBy, glow.g * glowBy, glow.b * glowBy, let_ ? 1 : 0); }
    c.needsUpdate = e.needsUpdate = true;
  }
  /** Works out the shop fronts for the walk; returns the way they run. */
  fronts(onCorridor: (x: number, y: number, z: number) => boolean) { return wallsOf(this.layer.object.geometry, [...this.range.values()].flat(), onCorridor); }
}

/** The outlines of the "Sharp" and "Blueprint" looks: one set of lines per call, sorted by floor like the meshes. */
export function mergeEdges(parts: Part[], toRoot: THREE.Matrix4) {
  const order = [...parts].sort((a, b) => a.rank - b.rank), out: number[] = [], ends: [number, number][] = [];
  const m = new THREE.Matrix4(), v = new THREE.Vector3(), done = new Set<THREE.Mesh>();
  for (const p of order) {
    if (done.has(p.mesh)) continue;
    done.add(p.mesh);
    const e = new THREE.EdgesGeometry(p.mesh.geometry, 25), P = e.getAttribute('position');
    m.multiplyMatrices(toRoot, p.mesh.matrixWorld);
    for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).applyMatrix4(m); out.push(v.x, v.y, v.z); }
    e.dispose();
    const end = out.length / 3;
    if (ends.length && ends[ends.length - 1][0] === p.rank) ends[ends.length - 1][1] = end; else ends.push([p.rank, end]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  return new Layered(new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: '#1d2330', transparent: true, opacity: 0.45 })), ends);
}

/** The surroundings: nothing in them is clicked, so everything with the same material becomes one mesh (trees stay instanced). */
export function mergeStatic(scene: THREE.Object3D) {
  if (scene.userData.merged) return;
  scene.userData.merged = true;
  scene.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.raycast = () => {}; if (!(m as THREE.InstancedMesh).isInstancedMesh) meshes.push(m); } });
  if (meshes.length < 24) return;   // already merged by tools/optimize_site.mjs
  const toRoot = new THREE.Matrix4().copy(scene.matrixWorld).invert();
  const merged = mergeByMaterial(meshes.map((mesh) => ({ mesh, rank: 0 })), toRoot);
  for (const m of meshes) { m.removeFromParent(); m.geometry.dispose(); }
  for (const { object } of merged) { object.userData.walkIgnore = false; scene.add(object); }   // streets are walked on
}
