import * as THREE from 'three';
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useBounds } from '@react-three/drei';
import { receiveAir } from './light';
import { isShown } from './model';
import type { Door, Side } from './rooms';

/**
 * Walk mode: a visit at eye level, for anyone who wants to see the building as a person would.
 *  - It starts on the street in front of the main door (the entrance steps and the alley from blender/facade_kit.py and
 *    interior_kit.py), or in front of the building when it has no entrance.
 *  - Click or tap the floor to walk there: the way goes round walls, shops and railings (A* on a walk map).
 *    Drag to look around. Keys: W A S D or the arrows (Shift = faster), Q / E turn, the mouse wheel steps.
 *  - The floor buttons are the lift: the walk goes on from the same spot on that floor.
 *  - Every unit has its doors. A walk can start right at a unit's door, outside or inside, and one can go in and out:
 *    click a door, or the floor behind it. The unit one stands at becomes a real room (three/rooms.ts); one at a time.
 * The walk map is made from the model itself (no extra data): per floor, a 25 cm grid of where there is something to
 * stand on (within 0.9 m of the slab) and where a wall, glass, railing or shop stands in the body's height band
 * (0.45 – 1.9 m above the floor). Steps up to 45 cm are walked (kerbs, the entrance steps); the main door's glass opens,
 * and so do the units' doors. The way from one place to another never leads through a shop.
 */

export const EYE = 1.62;                 // eyes above the floor (m)
const CELL = 0.25;                       // walk map grid (m)
const STEP = 0.45;                       // highest step walked up or down
const BODY: [number, number] = [0.45, 1.9];
const WALK = 2.2, RUN = 5.5, GLIDE = 3.0; // m/s: keys, Shift, a clicked target

export interface WalkFloor { key: string; obj: THREE.Object3D; slabTop: number }   // slabTop: in the floor's own frame
/** Where to go: the main door, another floor (the lift), or a unit's door, outside or inside. */
export type WalkTo = { at: 'door' } | { at: 'floor'; floorKey: string } | { at: 'unit'; unit: string; side: Side };
export interface WalkRequest { to: WalkTo; seq: number }   // seq = each press
export interface WalkWays {   // of one floor, from the units' own shapes (three/Building.tsx asks three/rooms.ts)
  units: { unit: string; tris: number[][] }[];   // the floor inside each unit (x, z of three corners)
  doors: (Door & { unit: string; own?: boolean })[];   // own: no door, but the opening between the parts of a merged unit
  keepOff: [number, number, number, number][];   // along party walls: goods stand there
}
export interface WalkRooms {
  ways(floorKey: string): WalkWays;
  /** A unit's door on that side, or (a shelf, an open area) just the place. */
  door(unit: string, side: Side): { floorKey: string; x: number; z: number; n: [number, number] | null } | null;
  open(unit: string | null): void;               // shows the unit as a real room
  unitOf(o: THREE.Object3D): string | null;      // the unit a clicked piece belongs to
}
interface Grid {
  key: string; slab: number; x0: number; z0: number; nx: number; nz: number;
  walk: Uint8Array; h: Float32Array;   // free to stand on; the height stood on
  reach: Uint8Array;                   // can be walked to from where the walk is now, without crossing a closed unit
  unit: Int16Array; units: string[];   // the unit each cell is in (-1 = none)
  doors: WalkWays['doors'];
  main: Uint8Array;                    // the floor's public walkway: its largest connected area (street + alley, corridors)
}

type Solid = { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 };
/** Everything that can be bumped into or stood on: building, drawn shapes and the surroundings; not the sky, the labels or
 *  the merged copies the building is drawn with (three/batch.ts). */
function solids(scene: THREE.Object3D) {
  const out: Solid[] = [];
  scene.traverseVisible((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.userData.walkIgnore || !m.geometry?.getAttribute('position')) return;
    if (/Entrance_Glass/.test(`${m.name} ${m.parent?.name ?? ''}`)) return;   // the main door opens
    if (/_INTERIOR/.test((m.material as THREE.Material).name)) return;   // the dark sheets behind shop windows and tower glass: not there for someone inside
    const many = m as THREE.InstancedMesh;
    if (!many.isInstancedMesh) { out.push({ geometry: m.geometry, matrix: m.matrixWorld }); return; }
    for (let i = 0; i < many.count; i++) { const k = new THREE.Matrix4(); many.getMatrixAt(i, k); out.push({ geometry: m.geometry, matrix: k.premultiply(m.matrixWorld) }); }   // trees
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

function buildGrid(key: string, slab: number, street: number | null, meshes: Solid[], area: THREE.Box3, ways: WalkWays): Grid {
  const nx = Math.max(1, Math.ceil((area.max.x - area.min.x) / CELL)), nz = Math.max(1, Math.ceil((area.max.z - area.min.z) / CELL));
  const x0 = area.min.x, z0 = area.min.z, N = nx * nz;
  const wall = new Uint8Array(N);
  const h = new Float32Array(N).fill(street ?? NaN);   // ground floor: the street is everywhere nothing else is
  const lo = slab + BODY[0], hi = slab + BODY[1], fLo = slab - 0.9, fHi = slab + 0.9;
  const mark = (x: number, z: number, is = 1) => {
    const ix = Math.floor((x - x0) / CELL), iz = Math.floor((z - z0) / CELL);
    if (ix >= 0 && iz >= 0 && ix < nx && iz < nz) wall[iz * nx + ix] = is;
  };
  const seg = (a: { x: number; z: number }, b: { x: number; z: number }) => {
    const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (CELL * 0.5)) + 1;
    for (let i = 0; i <= n; i++) mark(a.x + ((b.x - a.x) * i) / n, a.z + ((b.z - a.z) * i) / n);
  };
  const scan = (p: { x: number; z: number }[], put: (i: number, x: number, z: number) => void) => {   // every cell whose centre is in the triangle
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
      for (let ix = ix0; ix <= ix1; ix++) put(iz * nx + ix, x0 + (ix + 0.5) * CELL, zc);
    }
  };
  const fill = (p: THREE.Vector3[], n: THREE.Vector3) => {
    const d = n.dot(p[0]);
    scan(p, (i, x, z) => { const y = (d - n.x * x - n.z * z) / n.y; if (!(h[i] >= y)) h[i] = y; });   // the highest surface is the one stood on
  };
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), n = new THREE.Vector3();
  const box = new THREE.Box3();
  for (const { geometry: g, matrix: mw } of meshes) {
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    if (!g.boundingBox) g.computeBoundingBox();
    box.copy(g.boundingBox!).applyMatrix4(mw);
    if (box.max.y < fLo || box.min.y > hi || box.max.x < area.min.x || box.min.x > area.max.x || box.max.z < area.min.z || box.min.z > area.max.z) continue;
    const idx = g.index, cnt = idx ? idx.count : pos.count;
    for (let i = 0; i + 2 < cnt; i += 3) {
      a.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(mw);
      b.fromBufferAttribute(pos, idx ? idx.getX(i + 1) : i + 1).applyMatrix4(mw);
      c.fromBufferAttribute(pos, idx ? idx.getX(i + 2) : i + 2).applyMatrix4(mw);
      const yMin = Math.min(a.y, b.y, c.y), yMax = Math.max(a.y, b.y, c.y);
      if (yMax < fLo || yMin > hi || Math.max(a.x, b.x, c.x) < area.min.x || Math.min(a.x, b.x, c.x) > area.max.x
        || Math.max(a.z, b.z, c.z) < area.min.z || Math.min(a.z, b.z, c.z) > area.max.z) continue;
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
  const walk = new Uint8Array(N);
  const free = () => {   // a floor and no wall within one cell (keeps the eyes off the glass)
    for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
      const i = iz * nx + ix;
      let ok = Number.isNaN(h[i]) ? 0 : 1;
      for (let dz = -1; dz <= 1 && ok; dz++) for (let dx = -1; dx <= 1; dx++) {
        const x = ix + dx, z = iz + dz;
        if (x >= 0 && z >= 0 && x < nx && z < nz && wall[z * nx + x]) { ok = 0; break; }
      }
      walk[i] = ok;
    }
  };
  free();
  const g: Grid = { key, slab, x0, z0, nx, nz, walk, h, reach: new Uint8Array(N), main: new Uint8Array(N), unit: new Int16Array(N).fill(-1), units: [], doors: ways.doors };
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
  // the units: which cells are theirs, their goods, and their doors open
  for (const { unit, tris } of ways.units) {
    let k = g.units.indexOf(unit);
    if (k < 0) k = g.units.push(unit) - 1;
    for (const t of tris) scan([{ x: t[0], z: t[1] }, { x: t[2], z: t[3] }, { x: t[4], z: t[5] }], (i) => { g.unit[i] = k; });
  }
  for (const [ax, az, bx, bz] of ways.keepOff) seg({ x: ax, z: az }, { x: bx, z: bz });
  for (const d of ways.doors) for (let w = -0.4; w <= 0.5; w += CELL / 2) for (let u = -d.half; u <= d.half; u += CELL / 2) mark(d.x - d.nz * u + d.nx * w, d.z + d.nx * u + d.nz * w, 0);
  free();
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

/** Not inside a unit, except these two (the open one; the one gone to). */
const openTo = (g: Grid, i: number, a: number, b = a) => { const u = g.unit[i]; return u < 0 || u === a || u === b; };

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

/** Every cell that can be walked to from `start` (the rest is inside closed units, behind glass, or across the void). */
function flood(g: Grid, start: number, open: number) {
  g.reach.fill(0);
  if (start < 0) return;
  g.reach[start] = 1;
  spread(g, start, new Int32Array(g.nx * g.nz), (j) => (g.reach[j] || !openTo(g, j, open) ? false : (g.reach[j] = 1, true)));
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
  const mine = g.unit[s], there = g.unit[t], may = (i: number) => g.reach[i] === 1 || openTo(g, i, mine, there);   // never a short cut through a shop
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
      if (closed[j] || !passable(g, cur, j) || !may(j)) continue;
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

export function WalkController({ root, floors, req, rooms, onAt }: {
  root: THREE.Object3D;                       // the building (its shops are clickable: a click opens a shop's info instead of walking there)
  floors: WalkFloor[];
  req: WalkRequest;
  rooms: WalkRooms;
  onAt?: (floorKey: string, unit: string | null) => void;   // the floor the walk is on, and the unit one is in
}) {
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const gl = useThree((s) => s.gl), invalidate = useThree((s) => s.invalidate);   // the 3D draws only on request (three/Stage.tsx)
  const grids = useRef(new Map<string, Grid>());
  const st = useRef({ key: '', x: 0, z: 0, h: 0, y: 0, yaw: 0, pitch: 0.1, path: null as [number, number][] | null, dragging: false, open: null as string | null, cell: -1, told: '' });
  const latest = useRef(rooms);
  latest.current = rooms;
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
    const m = new THREE.Mesh(new THREE.CircleGeometry(400, 64).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: '#a3a6a2' }));
    m.raycast = () => {}; m.userData.walkIgnore = true; m.receiveShadow = true;
    receiveAir(m.material);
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
    g = buildGrid(key, slabY(f), street, solids(scene), area, latest.current.ways(key));
    grids.current.set(key, g);
    return g;
  }
  const openNo = (g: Grid) => (st.current.open === null ? -1 : g.units.indexOf(st.current.open));
  /** This unit is a real room from now on, and its floor can be walked on. */
  function openUnit(unit: string) {
    const s = st.current, g = grids.current.get(s.key);
    if (s.open !== unit) { s.open = unit; latest.current.open(unit); }
    if (g && s.cell >= 0) flood(g, s.cell, openNo(g));
    invalidate();
  }
  /** Puts the visitor on a cell, or exactly at `at` in it. */
  function settle(g: Grid, c: number, yaw: number, pitch: number, at?: [number, number]) {
    const s = st.current, [cx, cz] = at ?? centre(g, c);
    Object.assign(s, { key: g.key, x: cx, z: cz, h: g.h[c], y: g.h[c] + EYE, path: null, cell: c, yaw, pitch });
    flood(g, c, openNo(g));
    ring.visible = false;
    ground.position.y = (order.find((f) => f.key === groundKey)?.obj.getWorldPosition(new THREE.Vector3()).y ?? 0) - 0.03;
    tell(g);
    invalidate();
  }
  function tell(g: Grid) {   // the page shows the floor, and the unit one is in
    const s = st.current, u = s.cell >= 0 ? g.unit[s.cell] : -1, unit = u < 0 ? null : g.units[u], now = `${g.key}|${unit}`;
    if (now !== s.told) { s.told = now; onAt?.(g.key, unit); }
  }
  function place(key: string, x: number, z: number, yaw?: number) {
    const g = grid(key);
    if (!g) return;
    let c = nearest(g, x, z, 40, g.main);   // never inside a shop box: on the walkway nearest to (x, z)
    if (c < 0) { let bd = Infinity; for (let i = 0; i < g.main.length; i++) if (g.main[i]) { const [cx, cz] = centre(g, i), d = (cx - x) ** 2 + (cz - z) ** 2; if (d < bd) { bd = d; c = i; } } }
    if (c < 0) return;
    if (yaw !== undefined) { settle(g, c, yaw, 0.1); return; }
    // out of the lift: look the most open way, unless the view ahead is about as open
    const now = st.current.yaw;
    let best = now, run = openRun(g, c, now, 60) * 1.15;
    for (let k = 1; k < 32; k++) { const a = now + (k * Math.PI) / 16, r = openRun(g, c, a, 60); if (r > run + 0.5) { run = r; best = a; } }
    settle(g, c, best, 0.04);
  }
  const home = () => { const d = doorstep(root, camera); place(groundKey, d.x, d.z, d.yaw); };
  /** At a unit's door: outside, a few steps back and facing it, or just inside, looking into the room. */
  function stand(unit: string, side: Side) {
    const d = latest.current.door(unit, side), g = d && grid(d.floorKey);
    if (!d || !g) return;
    let c = -1, at: [number, number] | undefined, best = Infinity, n = d.n;
    if (!n) {   // no door (a shelf, an open area): from the walkway beside it
      const near = nearest(g, d.x, d.z, 60, g.main);
      if (near < 0) return;
      const [x, z] = centre(g, near), l = Math.hypot(x - d.x, z - d.z) || 1;
      n = [(x - d.x) / l, (z - d.z) / l];
    }
    const own = g.units.indexOf(unit), step: [number, number] = [d.x + n[0] * 0.6, d.z + n[1] * 0.6];
    const clear = (p: [number, number]) => { const l = Math.hypot(p[0] - step[0], p[1] - step[1]), k = Math.ceil(l / (CELL * 0.5)); for (let i = 0; i <= k; i++) { const j = cellAt(g, step[0] + ((p[0] - step[0]) * i) / (k || 1), step[1] + ((p[1] - step[1]) * i) / (k || 1)); if (j < 0 || !g.walk[j]) return false; } return true; };
    // inside: a step in from the door. Outside: about 3 m back and straight in front, or as near to that as columns and railings allow
    for (const a of side === 'in' ? [0] : [0, 0.2, -0.2, 0.4, -0.4, 0.6, -0.6, 0.8, -0.8]) for (let r = side === 'in' ? 0.5 : 1; r <= (side === 'in' ? 2 : 3.8); r += 0.1) {
      const nx = n[0] * Math.cos(a) - n[1] * Math.sin(a), nz = n[0] * Math.sin(a) + n[1] * Math.cos(a), way = side === 'in' ? -r : r, p: [number, number] = [d.x + nx * way, d.z + nz * way], i = cellAt(g, p[0], p[1]);
      const off = side === 'in' ? Math.abs(r - 1.1) : Math.abs(a) * 2.5 + Math.abs(r - 3.2);
      if (i < 0 || !g.walk[i] || off >= best || (side === 'in' ? g.unit[i] !== own : g.unit[i] >= 0 || (d.n && !clear(p)))) continue;
      c = i; at = p; best = off;
    }
    if (c < 0) c = nearest(g, d.x, d.z, 40, side === 'in' ? undefined : g.main);
    if (c < 0) return;
    const s = st.current;
    if (s.open !== unit) { s.open = unit; latest.current.open(unit); }
    const [x, z] = at ?? centre(g, c), yaw = side === 'in' ? Math.atan2(n[0], n[1]) : Math.atan2(x - d.x, z - d.z);   // into the room; at the door
    settle(g, c, yaw, side === 'in' ? 0 : 0.05, at);
  }
  const goTo = (to: WalkTo) => {
    if (to.at === 'door') home();
    else if (to.at === 'unit') stand(to.unit, to.side);
    else if (to.floorKey !== st.current.key) place(to.floorKey, st.current.x, st.current.z);   // the lift: same spot, other floor
  };

  useEffect(() => {   // eyes: wider view, near clipping close to the face; everything back as it was afterwards
    const saved = { p: camera.position.clone(), q: camera.quaternion.clone(), fov: camera.fov, near: camera.near, far: camera.far };
    camera.near = 0.05; camera.far = 3000; camera.updateProjectionMatrix();
    return () => {
      st.current.open = null; latest.current.open(null);
      camera.position.copy(saved.p); camera.quaternion.copy(saved.q);
      camera.fov = saved.fov; camera.near = saved.near; camera.far = saved.far; camera.updateProjectionMatrix();
      invalidate();
    };
  }, []);
  useEffect(() => {   // the first time after the building has shown its facade and every floor
    const t = requestAnimationFrame(() => goTo(req.to));
    return () => cancelAnimationFrame(t);
  }, [req.seq]);

  useEffect(() => {   // keys (not while typing in a field)
    const moveKeys = new Set(['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift']);
    const typing = (e: KeyboardEvent) => { const t = e.target as HTMLElement | null; return !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)); };
    const down = (e: KeyboardEvent) => { const k = e.key.toLowerCase(); if (typing(e) || !moveKeys.has(k)) return; keys.current.add(k); invalidate(); if (k.startsWith('arrow')) e.preventDefault(); };
    const up = (e: KeyboardEvent) => { keys.current.delete(e.key.toLowerCase()); };
    const clear = () => keys.current.clear();
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', clear);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', clear); };
  }, []);

  useEffect(() => {   // drag to look, click or tap to walk, wheel to step
    const el = gl.domElement, touch = el.style.touchAction;
    el.style.touchAction = 'none';
    const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
    ray.layers.enableAll();   // the building's own pieces are on a layer the camera does not draw
    let down: { x: number; y: number; t: number; id: number; moved: boolean } | null = null;
    const target = (cx: number, cy: number, withRay: boolean) => {
      const r = el.getBoundingClientRect(), s = st.current, g = grids.current.get(s.key);
      if (!g) return null;
      ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      let p: THREE.Vector3 | null = null;
      if (withRay) for (const hit of ray.intersectObject(root, true)) {
        if (!isShown(hit.object)) continue;
        const unit = latest.current.unitOf(hit.object);
        if (unit !== null && unit === s.open) continue;   // a real room now: its box and its shop window are not in the way
        if (unit !== null) {   // through the door it is the way in; anywhere else on a shop opens its info
          const d = g.doors.find((k) => k.unit === unit && !k.own && Math.abs((hit.point.x - k.x) * -k.nz + (hit.point.z - k.z) * k.nx) < k.half && Math.abs((hit.point.x - k.x) * k.nx + (hit.point.z - k.z) * k.nz) < 0.6 && hit.point.y < g.slab + 2.3);
          const c = d ? nearest(g, d.x - d.nx * 1.3, d.z - d.nz * 1.3, 4) : -1;
          return c >= 0 && g.units[g.unit[c]] === unit ? c : 'shop' as const;
        }
        if (hit.face && Math.abs(hit.face.normal.clone().transformDirection(hit.object.matrixWorld).y) > 0.6) p = hit.point;
        break;
      }
      if (!p) { p = new THREE.Vector3(); if (!ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -s.h), p)) return null; }
      if (p.distanceTo(camera.position) > 120) return null;
      const c = nearest(g, p.x, p.z, 12, g.reach);
      return c < 0 ? null : c;
    };
    const go = (c: number) => {
      const s = st.current, g = grids.current.get(s.key)!;
      if (g.unit[c] >= 0) openUnit(g.units[g.unit[c]]);
      let from = cellAt(g, s.x, s.z);
      if (from < 0 || !g.reach[from]) from = nearest(g, s.x, s.z, 8, g.reach);
      if (from < 0) return;
      const path = route(g, from, c);
      if (!path) return;
      s.path = path.slice(1);
      const [x, z] = centre(g, c);
      ring.position.set(x, g.h[c] + 0.03, z); ring.visible = true;
      invalidate();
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
          invalidate();
        }
        return;
      }
      if (e.pointerType !== 'mouse') return;
      const c = st.current.path ? null : target(e.clientX, e.clientY, false);   // where a click would go
      const g = grids.current.get(st.current.key);
      const was = ring.visible, x0 = ring.position.x, z0 = ring.position.z;
      if (typeof c === 'number' && g) { const [x, z] = centre(g, c); ring.position.set(x, g.h[c] + 0.03, z); ring.visible = true; }
      else if (!st.current.path) ring.visible = false;
      if (ring.visible !== was || ring.position.x !== x0 || ring.position.z !== z0) invalidate();
    };
    const onUp = (e: PointerEvent) => {
      if (!down || e.pointerId !== down.id) return;
      const tap = !down.moved && performance.now() - down.t < 700;
      down = null; st.current.dragging = false;
      if (!tap) return;
      const c = target(e.clientX, e.clientY, true);
      if (typeof c === 'number') go(c);
    };
    const onLeave = () => { if (!st.current.path && ring.visible) { ring.visible = false; invalidate(); } };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const s = st.current, g = grids.current.get(s.key);
      if (!g) return;
      s.path = null;
      const d = -Math.sign(e.deltaY) * 1.0;
      for (let i = 0; i < 8; i++) tryMove(g, (-Math.sin(s.yaw) * d) / 8, (-Math.cos(s.yaw) * d) / 8);
      invalidate();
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
      if (c !== s.cell) { s.cell = c; arrive(g, c); }
      return true;
    };
    return ok(s.x + dx, s.z + dz) || ok(s.x + dx, s.z) || ok(s.x, s.z + dz);   // slide along walls
  }
  /** Close to a door and facing it, or already in: that unit opens. */
  function arrive(g: Grid, c: number) {
    const s = st.current, sn = Math.sin(s.yaw), cs = Math.cos(s.yaw), here = g.unit[c] < 0 ? null : g.units[g.unit[c]];
    const next = here ?? (!s.path ? g.doors.find((d) => !d.own && Math.hypot(d.x - s.x, d.z - s.z) < 1.4 && sn * d.nx + cs * d.nz > 0.7)?.unit : null);
    if (next && next !== s.open) openUnit(next);
    tell(g);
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
    if (k.size || s.path || Math.abs(s.h + EYE - s.y) > 0.002) invalidate();   // still going: one more picture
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
