import * as THREE from 'three';
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useBounds } from '@react-three/drei';

/**
 * Walk mode: a visit at eye level, for anyone who wants to see the building as a person would.
 *  - It starts on the street in front of the main door (the entrance steps and the alley from blender/facade_kit.py and
 *    interior_kit.py), or in front of the building when it has no entrance.
 *  - Click or tap the floor to walk there: the way goes round walls, shops and railings (A* on a walk map).
 *    Drag to look around. Keys: W A S D or the arrows (Shift = faster), Q / E turn, the mouse wheel steps.
 *  - The floor buttons are the lift: the walk goes on from the same spot on that floor.
 * The walk map is made from the model itself (no extra data): per floor, a 25 cm grid of where there is something to
 * stand on (within 0.9 m of the slab) and where a wall, glass, railing or shop stands in the body's height band
 * (0.45 – 1.9 m above the floor). Steps up to 45 cm are walked (kerbs, the entrance steps); the main door's glass opens.
 */

export const EYE = 1.62;                 // eyes above the floor (m)
const CELL = 0.25;                       // walk map grid (m)
const STEP = 0.45;                       // highest step walked up or down
const BODY: [number, number] = [0.45, 1.9];
const WALK = 2.2, RUN = 5.5, GLIDE = 3.0; // m/s: keys, Shift, a clicked target

export interface WalkFloor { key: string; obj: THREE.Object3D; slabTop: number }   // slabTop: in the floor's own frame
export interface WalkRequest { floor: string | null; seq: number; home: number }   // the lift (seq = each press), back to the door
interface Grid {
  key: string; slab: number; x0: number; z0: number; nx: number; nz: number;
  walk: Uint8Array; h: Float32Array;   // free to stand on; the height stood on
  reach: Uint8Array;                   // can be walked to from where the walk is now
  main: Uint8Array;                    // the floor's public walkway: its largest connected area (street + alley, corridors)
}

const shown = (o: THREE.Object3D | null) => { for (let n = o; n; n = n.parent) if (!n.visible) return false; return true; };

/** Everything that can be bumped into or stood on: building, drawn shapes and the surroundings; not the sky or labels. */
function walkMeshes(scene: THREE.Object3D) {
  const out: THREE.Mesh[] = [];
  scene.traverseVisible((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.userData.walkIgnore || !m.geometry?.getAttribute('position')) return;
    if (/Entrance_Glass/.test(`${m.name} ${m.parent?.name ?? ''}`)) return;   // the main door opens
    out.push(m);
  });
  return out;
}

function clipY(poly: THREE.Vector3[], y: number, above: boolean) {
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ia = above ? a.y >= y : a.y <= y, ib = above ? b.y >= y : b.y <= y;
    if (ia) out.push(a);
    if (ia !== ib) out.push(new THREE.Vector3().lerpVectors(a, b, (y - a.y) / (b.y - a.y)));
  }
  return out;
}

function buildGrid(key: string, slab: number, street: number | null, meshes: THREE.Mesh[], area: THREE.Box3): Grid {
  const nx = Math.max(1, Math.ceil((area.max.x - area.min.x) / CELL)), nz = Math.max(1, Math.ceil((area.max.z - area.min.z) / CELL));
  const x0 = area.min.x, z0 = area.min.z, N = nx * nz;
  const wall = new Uint8Array(N);
  const h = new Float32Array(N).fill(street ?? NaN);   // ground floor: the street is everywhere nothing else is
  const lo = slab + BODY[0], hi = slab + BODY[1], fLo = slab - 0.9, fHi = slab + 0.9;
  const mark = (x: number, z: number) => {
    const ix = Math.floor((x - x0) / CELL), iz = Math.floor((z - z0) / CELL);
    if (ix >= 0 && iz >= 0 && ix < nx && iz < nz) wall[iz * nx + ix] = 1;
  };
  const seg = (a: THREE.Vector3, b: THREE.Vector3) => {
    const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (CELL * 0.5)) + 1;
    for (let i = 0; i <= n; i++) mark(a.x + ((b.x - a.x) * i) / n, a.z + ((b.z - a.z) * i) / n);
  };
  const fill = (p: THREE.Vector3[], n: THREE.Vector3) => {   // scanline: the surface height at each cell centre
    const d = n.dot(p[0]);
    const iz0 = Math.max(0, Math.ceil((Math.min(p[0].z, p[1].z, p[2].z) - z0) / CELL - 0.5));
    const iz1 = Math.min(nz - 1, Math.floor((Math.max(p[0].z, p[1].z, p[2].z) - z0) / CELL - 0.5));
    for (let iz = iz0; iz <= iz1; iz++) {
      const zc = z0 + (iz + 0.5) * CELL;
      let xl = Infinity, xr = -Infinity;
      for (let e = 0; e < 3; e++) {
        const a = p[e], b = p[(e + 1) % 3];
        if ((a.z - zc) * (b.z - zc) > 0) continue;
        if (a.z === b.z) { xl = Math.min(xl, a.x, b.x); xr = Math.max(xr, a.x, b.x); continue; }
        const x = a.x + ((b.x - a.x) * (zc - a.z)) / (b.z - a.z);
        xl = Math.min(xl, x); xr = Math.max(xr, x);
      }
      if (xl > xr) continue;
      const ix0 = Math.max(0, Math.ceil((xl - x0) / CELL - 0.5)), ix1 = Math.min(nx - 1, Math.floor((xr - x0) / CELL - 0.5));
      for (let ix = ix0; ix <= ix1; ix++) {
        const y = (d - n.x * (x0 + (ix + 0.5) * CELL) - n.z * zc) / n.y, i = iz * nx + ix;
        if (!(h[i] >= y)) h[i] = y;   // the highest surface is the one stood on
      }
    }
  };
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), n = new THREE.Vector3();
  const box = new THREE.Box3();
  for (const mesh of meshes) {
    const g = mesh.geometry as THREE.BufferGeometry, pos = g.getAttribute('position') as THREE.BufferAttribute;
    if (!g.boundingBox) g.computeBoundingBox();
    box.copy(g.boundingBox!).applyMatrix4(mesh.matrixWorld);
    if (box.max.y < fLo || box.min.y > hi || box.max.x < area.min.x || box.min.x > area.max.x || box.max.z < area.min.z || box.min.z > area.max.z) continue;
    const idx = g.index, cnt = idx ? idx.count : pos.count, mw = mesh.matrixWorld;
    for (let i = 0; i + 2 < cnt; i += 3) {
      a.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(mw);
      b.fromBufferAttribute(pos, idx ? idx.getX(i + 1) : i + 1).applyMatrix4(mw);
      c.fromBufferAttribute(pos, idx ? idx.getX(i + 2) : i + 2).applyMatrix4(mw);
      const yMin = Math.min(a.y, b.y, c.y), yMax = Math.max(a.y, b.y, c.y);
      if (yMax < fLo || yMin > hi) continue;
      n.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a));
      const len = n.length();
      if (len < 1e-10) continue;
      n.divideScalar(len);
      if (Math.abs(n.y) > 0.6) {   // flat: a floor, a step, a landing, the street
        const ym = (a.y + b.y + c.y) / 3;
        if (ym > fLo && ym < fHi) fill([a, b, c], n);
        continue;
      }
      if (yMax < lo || yMin > hi) continue;   // upright: a wall only where it crosses the body's height band
      const poly = clipY(clipY([a.clone(), b.clone(), c.clone()], lo, true), hi, false);
      for (let k = 0; k < poly.length; k++) seg(poly[k], poly[(k + 1) % poly.length]);
    }
  }
  const walk = new Uint8Array(N);   // free = a floor and no wall within one cell (keeps the eyes off the glass)
  for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
    const i = iz * nx + ix;
    if (Number.isNaN(h[i])) continue;
    let free = 1;
    for (let dz = -1; dz <= 1 && free; dz++) for (let dx = -1; dx <= 1; dx++) {
      const x = ix + dx, z = iz + dz;
      if (x >= 0 && z >= 0 && x < nx && z < nz && wall[z * nx + x]) { free = 0; break; }
    }
    walk[i] = free;
  }
  const g: Grid = { key, slab, x0, z0, nx, nz, walk, h, reach: new Uint8Array(N), main: new Uint8Array(N) };
  // the largest connected area is the public walkway; the small ones are inside shop boxes, behind glass, on railings
  const label = new Int32Array(N).fill(-1), q = new Int32Array(N);
  let best = -1, bestSize = 0;
  for (let i = 0, comp = 0; i < N; i++) {
    if (!walk[i] || label[i] >= 0) continue;
    label[i] = comp;
    const size = spread(g, i, q, (j) => { if (label[j] >= 0) return false; label[j] = comp; return true; });
    if (size > bestSize) { bestSize = size; best = comp; }
    comp++;
  }
  for (let i = 0; i < N; i++) g.main[i] = label[i] === best && best >= 0 ? 1 : 0;
  return g;
}

const cellAt = (g: Grid, x: number, z: number) => {
  const ix = Math.floor((x - g.x0) / CELL), iz = Math.floor((z - g.z0) / CELL);
  return ix >= 0 && iz >= 0 && ix < g.nx && iz < g.nz ? iz * g.nx + ix : -1;
};
const centre = (g: Grid, i: number): [number, number] => [g.x0 + ((i % g.nx) + 0.5) * CELL, g.z0 + (Math.floor(i / g.nx) + 0.5) * CELL];
const NB: [number, number, number][] = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
const passable = (g: Grid, from: number, to: number) => g.walk[to] === 1 && Math.abs(g.h[to] - g.h[from]) <= STEP;

/** The walkable cell nearest to (x, z): `only` = among the reachable ones. -1 if none within maxR cells. */
function nearest(g: Grid, x: number, z: number, maxR: number, only?: Uint8Array) {
  const ix = Math.floor((x - g.x0) / CELL), iz = Math.floor((z - g.z0) / CELL), ok = only ?? g.walk;
  for (let r = 0; r <= maxR; r++) {
    let best = -1, bd = Infinity;
    for (let dz = -r; dz <= r; dz++) {
      const step = Math.abs(dz) === r ? 1 : 2 * r;   // the ring only
      for (let dx = -r; dx <= r; dx += Math.max(1, step)) {
        const cx = ix + dx, cz = iz + dz;
        if (cx < 0 || cz < 0 || cx >= g.nx || cz >= g.nz) continue;
        const i = cz * g.nx + cx;
        if (ok[i] && dx * dx + dz * dz < bd) { bd = dx * dx + dz * dz; best = i; }
      }
    }
    if (best >= 0) return best;
  }
  return -1;
}

/** Breadth-first from `start` (already taken) over the cells a person can step between; `take` claims a cell. Returns the count. */
function spread(g: Grid, start: number, q: Int32Array, take: (j: number) => boolean) {
  let head = 0, tail = 0;
  q[tail++] = start;
  while (head < tail) {
    const cur = q[head++], cx = cur % g.nx, cz = Math.floor(cur / g.nx);
    for (const [dx, dz] of NB) {
      const x = cx + dx, z = cz + dz;
      if (x < 0 || z < 0 || x >= g.nx || z >= g.nz) continue;
      const j = z * g.nx + x;
      if (!passable(g, cur, j)) continue;
      if (dx && dz && (!g.walk[cz * g.nx + x] || !g.walk[z * g.nx + cx])) continue;   // no squeezing past a corner
      if (take(j)) q[tail++] = j;
    }
  }
  return tail;
}

/** Every cell that can be walked to from `start` (the rest is inside shops, behind glass, or across the void). */
function flood(g: Grid, start: number) {
  g.reach.fill(0);
  if (start < 0) return;
  g.reach[start] = 1;
  spread(g, start, new Int32Array(g.nx * g.nz), (j) => (g.reach[j] ? false : (g.reach[j] = 1, true)));
}

/** How far one can walk from cell c towards yaw before something is in the way (m, at most `max`). */
function openRun(g: Grid, c: number, yaw: number, max = 30) {
  const [x0, z0] = centre(g, c), dx = -Math.sin(yaw), dz = -Math.cos(yaw);
  let prev = c;
  for (let d = CELL; d <= max; d += CELL) {
    const j = cellAt(g, x0 + dx * d, z0 + dz * d);
    if (j < 0 || (j !== prev && !passable(g, prev, j))) return d - CELL;
    prev = j;
  }
  return max;
}

class Heap {
  private i: number[] = []; private f: number[] = [];
  get size() { return this.i.length; }
  push(i: number, f: number) {
    this.i.push(i); this.f.push(f);
    for (let k = this.i.length - 1; k > 0;) { const p = (k - 1) >> 1; if (this.f[p] <= this.f[k]) break; this.swap(p, k); k = p; }
  }
  pop() {
    const top = this.i[0], li = this.i.pop()!, lf = this.f.pop()!;
    if (this.i.length) {
      this.i[0] = li; this.f[0] = lf;
      for (let k = 0; ;) {
        const l = 2 * k + 1, r = l + 1; let m = k;
        if (l < this.i.length && this.f[l] < this.f[m]) m = l;
        if (r < this.i.length && this.f[r] < this.f[m]) m = r;
        if (m === k) break;
        this.swap(m, k); k = m;
      }
    }
    return top;
  }
  private swap(a: number, b: number) { [this.i[a], this.i[b]] = [this.i[b], this.i[a]]; [this.f[a], this.f[b]] = [this.f[b], this.f[a]]; }
}

/** A* over the walk map, then straightened (string pulling) so the walk goes in straight lines between corners. */
function route(g: Grid, s: number, t: number): [number, number][] | null {
  const N = g.nx * g.nz, gs = new Float32Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
  const tx = t % g.nx, tz = Math.floor(t / g.nx);
  const heur = (i: number) => { const dx = Math.abs((i % g.nx) - tx), dz = Math.abs(Math.floor(i / g.nx) - tz); return dx + dz + (Math.SQRT2 - 2) * Math.min(dx, dz); };
  const open = new Heap();
  gs[s] = 0; open.push(s, heur(s));
  while (open.size) {
    const cur = open.pop();
    if (cur === t) break;
    if (closed[cur]) continue;
    closed[cur] = 1;
    const cx = cur % g.nx, cz = Math.floor(cur / g.nx);
    for (const [dx, dz, w] of NB) {
      const x = cx + dx, z = cz + dz;
      if (x < 0 || z < 0 || x >= g.nx || z >= g.nz) continue;
      const j = z * g.nx + x;
      if (closed[j] || !passable(g, cur, j)) continue;
      if (dx && dz && (!g.walk[cz * g.nx + x] || !g.walk[z * g.nx + cx])) continue;   // no cutting corners
      const ng = gs[cur] + w;
      if (ng < gs[j]) { gs[j] = ng; from[j] = cur; open.push(j, ng + heur(j)); }
    }
  }
  if (s !== t && from[t] < 0) return null;
  const cells: number[] = [];
  for (let i = t; i !== -1; i = i === s ? -1 : from[i]) cells.push(i);
  const pts = cells.reverse().map((i) => centre(g, i));
  const out: [number, number][] = [pts[0]];
  for (let i = 0; i < pts.length - 1;) {
    let j = i + 1;
    while (j + 1 < pts.length && straight(g, pts[i], pts[j + 1])) j++;
    out.push(pts[j]); i = j;
  }
  return out;
}
function straight(g: Grid, a: [number, number], b: [number, number]) {
  const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (CELL * 0.5));
  let prev = cellAt(g, a[0], a[1]);
  for (let k = 1; k <= n; k++) {
    const c = cellAt(g, a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n);
    if (c < 0 || (c !== prev && !passable(g, prev, c))) return false;
    prev = c;
  }
  return true;
}
const turnTo = (from: number, to: number) => { let d = to - from; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };

/** Where the visit starts: on the street, 6 m out from the main door, looking at it. */
function doorstep(root: THREE.Object3D, camera: THREE.Camera) {
  let steps: THREE.Object3D | null = null, alley: THREE.Object3D | null = null;
  root.traverse((o) => {
    if (!steps && /Entrance_Steps/.test(o.name)) steps = o;
    if (!alley && /AlleyFloor/.test(o.name)) alley = o;
  });
  if (steps && alley) {
    const s = new THREE.Box3().setFromObject(steps).getCenter(new THREE.Vector3()), a = new THREE.Box3().setFromObject(alley).getCenter(new THREE.Vector3());
    const d = new THREE.Vector2(s.x - a.x, s.z - a.z).normalize();
    return { x: s.x + d.x * 6, z: s.z + d.y * 6, yaw: Math.atan2(d.x, d.y) };
  }
  const box = new THREE.Box3().setFromObject(root), c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const d = new THREE.Vector2(camera.position.x - c.x, camera.position.z - c.z);
  if (d.lengthSq() < 1e-6) d.set(0, 1);
  d.normalize();
  const r = Math.max(size.x, size.z) / 2 + 6;
  return { x: c.x + d.x * r, z: c.z + d.y * r, yaw: Math.atan2(d.x, d.y) };
}

export function WalkController({ root, floors, req, onFloor, isShop }: {
  root: THREE.Object3D;                       // the building (its shops are clickable)
  floors: WalkFloor[];
  req: WalkRequest;
  onFloor?: (floorKey: string) => void;
  isShop: (o: THREE.Object3D) => boolean;   // a click on a shop or unit opens it instead of walking there
}) {
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const gl = useThree((s) => s.gl);
  const grids = useRef(new Map<string, Grid>());
  const st = useRef({ key: '', x: 0, z: 0, h: 0, y: 0, yaw: 0, pitch: 0.1, path: null as [number, number][] | null, dragging: false });
  const keys = useRef(new Set<string>());
  const order = useMemo(() => [...floors].sort((a, b) => a.obj.getWorldPosition(new THREE.Vector3()).y - b.obj.getWorldPosition(new THREE.Vector3()).y), [floors]);
  const groundKey = useMemo(() => (order.find((f) => f.key === 'ground') ?? order.find((f) => !/^b\d+$/i.test(f.key)) ?? order[0])?.key ?? '', [order]);
  const ring = useMemo(() => {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.3, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9, toneMapped: false, depthWrite: false }));
    m.renderOrder = 5; m.visible = false; m.raycast = () => {}; m.userData.walkIgnore = true;
    return m;
  }, []);
  const ground = useMemo(() => {   // a ground to stand on when the surroundings are not published (they cover it when they are)
    const m = new THREE.Mesh(new THREE.CircleGeometry(400, 64).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#a3a6a2', roughness: 1 }));
    m.raycast = () => {}; m.userData.walkIgnore = true;
    return m;
  }, []);

  const slabY = (f: WalkFloor) => f.obj.localToWorld(new THREE.Vector3(0, f.slabTop, 0)).y;
  function grid(key: string) {
    let g = grids.current.get(key);
    if (g) return g;
    const f = order.find((x) => x.key === key);
    if (!f) return null;
    scene.updateMatrixWorld(true);
    const area = new THREE.Box3().setFromObject(root);
    area.expandByVector(new THREE.Vector3(key === groundKey ? 30 : 3, 0, key === groundKey ? 30 : 3));
    const street = key === groundKey ? f.obj.getWorldPosition(new THREE.Vector3()).y : null;
    g = buildGrid(key, slabY(f), street, walkMeshes(scene), area);
    grids.current.set(key, g);
    return g;
  }
  function place(key: string, x: number, z: number, yaw?: number) {
    const g = grid(key);
    if (!g) return;
    let c = nearest(g, x, z, 40, g.main);   // never inside a shop box: on the walkway nearest to (x, z)
    if (c < 0) { let bd = Infinity; for (let i = 0; i < g.main.length; i++) if (g.main[i]) { const [cx, cz] = centre(g, i), d = (cx - x) ** 2 + (cz - z) ** 2; if (d < bd) { bd = d; c = i; } } }
    if (c < 0) return;
    flood(g, c);
    const s = st.current, [cx, cz] = centre(g, c);
    Object.assign(s, { key, x: cx, z: cz, h: g.h[c], y: g.h[c] + EYE, path: null });
    if (yaw !== undefined) { s.yaw = yaw; s.pitch = 0.1; }
    else if (openRun(g, c, s.yaw) < 6) {   // out of the lift facing a wall: turn to the most open way
      let best = s.yaw, run = -1;
      for (let k = 0; k < 24; k++) { const a = s.yaw + (k * Math.PI) / 12, r = openRun(g, c, a); if (r > run + 0.5) { run = r; best = a; } }
      s.yaw = best; s.pitch = 0.05;
    }
    ring.visible = false;
    ground.position.y = (order.find((f) => f.key === groundKey)?.obj.getWorldPosition(new THREE.Vector3()).y ?? 0) - 0.03;
    onFloor?.(key);
  }
  const home = () => { const d = doorstep(root, camera); place(groundKey, d.x, d.z, d.yaw); };

  useEffect(() => {   // eyes: wider view, near clipping close to the face; everything back as it was afterwards
    const saved = { p: camera.position.clone(), q: camera.quaternion.clone(), fov: camera.fov, near: camera.near, far: camera.far };
    camera.near = 0.05; camera.far = 3000; camera.updateProjectionMatrix();
    const t = requestAnimationFrame(() => home());   // after the building has shown its facade and every floor
    return () => {
      cancelAnimationFrame(t);
      camera.position.copy(saved.p); camera.quaternion.copy(saved.q);
      camera.fov = saved.fov; camera.near = saved.near; camera.far = saved.far; camera.updateProjectionMatrix();
    };
  }, []);
  useEffect(() => { if (req.home) home(); }, [req.home]);
  useEffect(() => {   // the lift: same spot, other floor
    if (req.seq && req.floor && req.floor !== st.current.key) place(req.floor, st.current.x, st.current.z);
  }, [req.seq]);

  useEffect(() => {   // keys (not while typing in a field)
    const moveKeys = new Set(['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift']);
    const typing = (e: KeyboardEvent) => { const t = e.target as HTMLElement | null; return !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)); };
    const down = (e: KeyboardEvent) => { const k = e.key.toLowerCase(); if (typing(e) || !moveKeys.has(k)) return; keys.current.add(k); if (k.startsWith('arrow')) e.preventDefault(); };
    const up = (e: KeyboardEvent) => { keys.current.delete(e.key.toLowerCase()); };
    const clear = () => keys.current.clear();
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', clear);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', clear); };
  }, []);

  useEffect(() => {   // drag to look, click or tap to walk, wheel to step
    const el = gl.domElement, touch = el.style.touchAction;
    el.style.touchAction = 'none';
    const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
    let down: { x: number; y: number; t: number; id: number; moved: boolean } | null = null;
    const target = (cx: number, cy: number, withRay: boolean) => {
      const r = el.getBoundingClientRect(), s = st.current, g = grids.current.get(s.key);
      if (!g) return null;
      ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      let p: THREE.Vector3 | null = null;
      if (withRay) {
        const hit = ray.intersectObject(root, true).find((x) => shown(x.object));
        if (hit && isShop(hit.object)) return 'shop' as const;
        if (hit?.face && Math.abs(hit.face.normal.clone().transformDirection(hit.object.matrixWorld).y) > 0.6) p = hit.point;
      }
      if (!p) { p = new THREE.Vector3(); if (!ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -s.h), p)) return null; }
      if (p.distanceTo(camera.position) > 120) return null;
      const c = nearest(g, p.x, p.z, 12, g.reach);
      return c < 0 ? null : c;
    };
    const go = (c: number) => {
      const s = st.current, g = grids.current.get(s.key)!;
      let from = cellAt(g, s.x, s.z);
      if (from < 0 || !g.reach[from]) from = nearest(g, s.x, s.z, 8, g.reach);
      if (from < 0) return;
      const path = route(g, from, c);
      if (!path) return;
      s.path = path.slice(1);
      const [x, z] = centre(g, c);
      ring.position.set(x, g.h[c] + 0.03, z); ring.visible = true;
    };
    const onDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, moved: false };
      el.setPointerCapture?.(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      if (down && e.pointerId === down.id) {
        const dx = e.clientX - down.x, dy = e.clientY - down.y;
        if (!down.moved && Math.hypot(dx, dy) > 6) down.moved = true;
        if (down.moved) {   // grab the view: it follows the finger
          const k = THREE.MathUtils.degToRad(camera.fov) / Math.max(200, el.clientHeight);
          const s = st.current;
          s.yaw += dx * k; s.pitch = THREE.MathUtils.clamp(s.pitch + dy * k, -1.25, 1.25);
          s.dragging = true;
          down.x = e.clientX; down.y = e.clientY;
        }
        return;
      }
      if (e.pointerType !== 'mouse') return;
      const c = st.current.path ? null : target(e.clientX, e.clientY, false);   // where a click would go
      const g = grids.current.get(st.current.key);
      if (typeof c === 'number' && g) { const [x, z] = centre(g, c); ring.position.set(x, g.h[c] + 0.03, z); ring.visible = true; }
      else if (!st.current.path) ring.visible = false;
    };
    const onUp = (e: PointerEvent) => {
      if (!down || e.pointerId !== down.id) return;
      const tap = !down.moved && performance.now() - down.t < 700;
      down = null; st.current.dragging = false;
      if (!tap) return;
      const c = target(e.clientX, e.clientY, true);
      if (typeof c === 'number') go(c);
    };
    const onLeave = () => { if (!st.current.path) ring.visible = false; };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const s = st.current, g = grids.current.get(s.key);
      if (!g) return;
      s.path = null;
      const d = -Math.sign(e.deltaY) * 1.0;
      for (let i = 0; i < 8; i++) tryMove(g, (-Math.sin(s.yaw) * d) / 8, (-Math.cos(s.yaw) * d) / 8);
    };
    el.addEventListener('pointerdown', onDown); el.addEventListener('pointermove', onMove); el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp); el.addEventListener('pointerleave', onLeave); el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('pointerdown', onDown); el.removeEventListener('pointermove', onMove); el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp); el.removeEventListener('pointerleave', onLeave); el.removeEventListener('wheel', onWheel);
      el.style.touchAction = touch;
    };
  }, [gl, camera, root]);

  function tryMove(g: Grid, dx: number, dz: number) {
    const s = st.current;
    const ok = (x: number, z: number) => {
      const c = cellAt(g, x, z);
      if (c < 0 || !g.walk[c] || Math.abs(g.h[c] - s.h) > STEP) return false;
      s.x = x; s.z = z; s.h = g.h[c];
      return true;
    };
    return ok(s.x + dx, s.z + dz) || ok(s.x + dx, s.z) || ok(s.x, s.z + dz);   // slide along walls
  }

  useFrame((_, delta) => {
    const s = st.current, g = grids.current.get(s.key);
    if (!g) return;
    const dt = Math.min(delta, 0.05), k = keys.current;
    const fwd = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0);
    const side = (k.has('d') ? 1 : 0) - (k.has('a') ? 1 : 0);
    const turn = (k.has('arrowleft') || k.has('q') ? 1 : 0) - (k.has('arrowright') || k.has('e') ? 1 : 0);
    s.yaw += turn * 1.8 * dt;
    if (fwd || side) {
      s.path = null; ring.visible = false;
      const v = (k.has('shift') ? RUN : WALK) * dt, sn = Math.sin(s.yaw), cs = Math.cos(s.yaw);
      tryMove(g, (-sn * fwd + cs * side) * v, (-cs * fwd - sn * side) * v);
    } else if (s.path?.length) {
      const [tx, tz] = s.path[0], dx = tx - s.x, dz = tz - s.z, d = Math.hypot(dx, dz);
      if (d < 0.06) { s.path.shift(); if (!s.path.length) { s.path = null; ring.visible = false; } }
      else {
        const m = Math.min(d, GLIDE * dt);
        if (!tryMove(g, (dx / d) * m, (dz / d) * m)) { s.path = null; ring.visible = false; }
        else if (!s.dragging && d > 0.3) s.yaw += turnTo(s.yaw, Math.atan2(-dx, -dz)) * Math.min(1, dt * 2.5);   // look where you go
      }
    }
    s.y += (s.h + EYE - s.y) * Math.min(1, dt * 8);   // up and down steps smoothly
    const fov = camera.aspect < 1 ? 76 : 62;
    if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
    camera.position.set(s.x, s.y, s.z);
    camera.rotation.set(s.pitch, s.yaw, 0, 'YXZ');
  });

  return <><primitive object={ring} /><primitive object={ground} /></>;
}

/** Back from a walk: frame the whole building again (inside drei's <Bounds>). */
export function RefitOnExit({ walking }: { walking: boolean }) {
  const bounds = useBounds();
  const was = useRef(walking);
  useEffect(() => {
    if (was.current && !walking) { const t = setTimeout(() => bounds.refresh().clip().fit(), 30); was.current = walking; return () => clearTimeout(t); }
    was.current = walking;
  }, [walking]);
  return null;
}
