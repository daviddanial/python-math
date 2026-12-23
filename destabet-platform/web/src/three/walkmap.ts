import * as THREE from 'three';
import { dugAlong } from './ground';
import type { Door, Side, SolidAt, Stair } from './rooms';

/**
 * The walk map (three/Walk.tsx): where one can stand and walk on a floor, the way from one place to another, where to stand
 * at a unit's door, and which shop one is in front of. Made from the model itself, no extra data: per floor, a 25 cm grid of
 * where there is something to stand on (within 0.9 m of the slab) and where a wall, glass, railing or shop stands in the
 * body's height band (0.45 – 1.9 m above the floor). Steps up to 45 cm are walked (kerbs, the entrance steps). A stair from
 * one floor to the next is not part of any floor's grid: it is a way of its own, from its foot to its head (three/Walk.tsx).
 */

export const CELL = 0.25;                       // walk map grid (m)
export const STEP = 0.45;                       // highest step walked up or down
export const EYE = 1.62;                        // eyes above the floor (m)
const BODY: [number, number] = [0.45, 1.9];

export interface WalkWays {   // of one floor, from the units' own shapes (three/Building.tsx asks three/rooms.ts)
  units: { unit: string; tris: number[][] }[];   // the floor inside each unit (x, z of three corners)
  doors: (Door & { unit: string; own?: boolean })[];   // own: no door, but the opening between the parts of a merged unit
  stairs: Stair[];                               // those that begin or end on this floor
}
/** Where a stair meets a floor: the step before its first (or after its last) one, and the way it goes from there. */
export function landing(s: Stair, floorKey: string) {
  const up = s.from === floorKey, n = s.path.length, p = s.path[up ? 0 : n - 1], q = s.path[up ? 1 : n - 2], len = Math.hypot(q.x - p.x, q.z - p.z) || 1;
  return { x: p.x, z: p.z, dx: (q.x - p.x) / len, dz: (q.z - p.z) / len };
}
export interface Grid {
  key: string; slab: number; x0: number; z0: number; nx: number; nz: number;
  walk: Uint8Array; h: Float32Array;   // free to stand on; the height stood on
  wall: Uint8Array;                    // something upright: a wall, glass, a railing, a column (1); 3 = as high as the eyes
  bare: Uint8Array;                    // `walk` with every unit empty; the open unit's things are taken off it (furnish)
  full: number;                        // the unit that is furnished now, -1 = none
  reach: Uint8Array;                   // can be walked to from where the walk is now, without crossing a closed unit
  unit: Int16Array; units: string[];   // the unit each cell is in (-1 = none)
  doors: WalkWays['doors']; stairs: Stair[];
  main: Uint8Array;                    // the floor's public walkways (street + entrance, corridors): where the public stairs come out, or the largest connected area
  label: Int32Array;                   // the connected area a cell belongs to while every shop is closed, -1 = none
}

type Mass = { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; ground: boolean };   // ground: of the surroundings, which know nothing of a hole in the street
/** Everything that can be bumped into or stood on: building, drawn shapes and the surroundings; not the sky, the labels or
 *  the merged copies the building is drawn with (three/batch.ts). */
export function solids(scene: THREE.Object3D, building: THREE.Object3D) {
  const out: Mass[] = [], own = new Set<THREE.Object3D>();
  building.traverse((o) => { own.add(o); });
  scene.traverseVisible((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.userData.walkIgnore || !m.geometry?.getAttribute('position')) return;
    if (/Entrance_Glass/.test(`${m.name} ${m.parent?.name ?? ''}`)) return;   // the main door opens
    if (/_INTERIOR/.test((m.material as THREE.Material).name)) return;   // the dark sheets behind shop windows and tower glass: not there for someone inside
    const many = m as THREE.InstancedMesh;
    if (!many.isInstancedMesh) { out.push({ geometry: m.geometry, matrix: m.matrixWorld, ground: !own.has(m) }); return; }
    for (let i = 0; i < many.count; i++) { const k = new THREE.Matrix4(); many.getMatrixAt(i, k); out.push({ geometry: m.geometry, matrix: k.premultiply(m.matrixWorld), ground: !own.has(m) }); }   // trees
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

export function buildGrid(key: string, slab: number, street: number | null, meshes: Mass[], area: THREE.Box3, ways: WalkWays): Grid {
  const nx = Math.max(1, Math.ceil((area.max.x - area.min.x) / CELL)), nz = Math.max(1, Math.ceil((area.max.z - area.min.z) / CELL));
  const x0 = area.min.x, z0 = area.min.z, N = nx * nz;
  const wall = new Uint8Array(N);
  const h = new Float32Array(N).fill(street ?? NaN);   // ground floor: the street is everywhere nothing else is
  const hole = new Uint8Array(N);                      // but not where the underground floor lies open
  if (street !== null) for (let iz = 0; iz < nz; iz++) for (const [from, to] of dugAlong(z0 + (iz + 0.5) * CELL))
    for (let ix = Math.max(0, Math.ceil((from - x0) / CELL - 0.5)); ix <= Math.min(nx - 1, Math.floor((to - x0) / CELL - 0.5)); ix++) { hole[iz * nx + ix] = 1; h[iz * nx + ix] = NaN; }
  let around = false;   // what is looked at now belongs to the surroundings
  const lo = slab + BODY[0], hi = slab + BODY[1], eye = slab + EYE, fLo = slab - 0.9, fHi = slab + 0.9;
  const mark = (x: number, z: number, is = 1) => {
    const ix = Math.floor((x - x0) / CELL), iz = Math.floor((z - z0) / CELL);
    if (ix >= 0 && iz >= 0 && ix < nx && iz < nz && !(around && hole[iz * nx + ix])) wall[iz * nx + ix] |= is;
  };
  const seg = (a: { x: number; z: number }, b: { x: number; z: number }, is: number) => {
    const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (CELL * 0.5)) + 1;
    for (let i = 0; i <= n; i++) mark(a.x + ((b.x - a.x) * i) / n, a.z + ((b.z - a.z) * i) / n, is);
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
    scan(p, (i, x, z) => { if (around && hole[i]) return; const y = (d - n.x * x - n.z * z) / n.y; if (!(h[i] >= y)) h[i] = y; });   // the highest surface is the one stood on
  };
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), n = new THREE.Vector3();
  const box = new THREE.Box3();
  for (const { geometry: g, matrix: mw, ground } of meshes) {
    around = ground;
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
      for (let k = 0; k < poly.length; k++) seg(poly[k], poly[(k + 1) % poly.length], yMin < eye && yMax > eye ? 3 : 1);
    }
  }
  around = false;
  const shut = new Uint8Array(N);   // the steps of the stairs
  for (const { path: p } of ways.stairs) for (let k = 1; k + 2 < p.length; k++) {
    const len = Math.hypot(p[k + 1].x - p[k].x, p[k + 1].z - p[k].z), dx = (p[k + 1].x - p[k].x) / (len || 1), dz = (p[k + 1].z - p[k].z) / (len || 1);
    for (let a = CELL * 0.4; a < len; a += CELL / 2) for (let b = -0.6; b <= 0.6; b += CELL / 2) {
      const ix = Math.floor((p[k].x + dx * a - dz * b - x0) / CELL), iz = Math.floor((p[k].z + dz * a + dx * b - z0) / CELL);
      if (ix >= 0 && iz >= 0 && ix < nx && iz < nz) shut[iz * nx + ix] = 1;
    }
  }
  const walk = new Uint8Array(N), close = new Uint8Array(N);   // close: right before a door one may brush past a column
  const free = () => {   // a floor and no wall within one cell (keeps the eyes off the glass)
    for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
      const i = iz * nx + ix;
      let ok = Number.isNaN(h[i]) || shut[i] || (close[i] && wall[i]) ? 0 : 1;
      if (!close[i]) for (let dz = -1; dz <= 1 && ok; dz++) for (let dx = -1; dx <= 1; dx++) {
        const x = ix + dx, z = iz + dz;
        if (x >= 0 && z >= 0 && x < nx && z < nz && wall[z * nx + x]) { ok = 0; break; }
      }
      walk[i] = ok;
    }
  };
  free();
  const label = new Int32Array(N).fill(-1), q = new Int32Array(N);
  const g: Grid = { key, slab, x0, z0, nx, nz, walk, wall, bare: walk, full: -1, h, reach: new Uint8Array(N), main: new Uint8Array(N), label, unit: new Int16Array(N).fill(-1), units: [], doors: ways.doors, stairs: ways.stairs };
  // the connected areas: the public walkways, and the insides of the shops, which are closed still
  let best = -1, bestSize = 0;
  for (let i = 0, comp = 0; i < N; i++) {
    if (!walk[i] || label[i] >= 0) continue;
    label[i] = comp;
    const size = spread(g, i, q, (j) => { if (label[j] >= 0) return false; label[j] = comp; return true; });
    if (size > bestSize) { bestSize = size; best = comp; }
    comp++;
  }
  const halls = new Set(ways.stairs.filter((s) => !s.unit).map((s) => { const p = landing(s, key), c = nearest(g, p.x, p.z, 6); return c < 0 ? -1 : label[c]; }).filter((l) => l >= 0));
  if (!halls.size && best >= 0) halls.add(best);
  for (let i = 0; i < N; i++) g.main[i] = halls.has(label[i]) ? 1 : 0;
  // the units: which cells are theirs; and their doors open
  for (const { unit, tris } of ways.units) {
    let k = g.units.indexOf(unit);
    if (k < 0) k = g.units.push(unit) - 1;
    for (const t of tris) scan([{ x: t[0], z: t[1] }, { x: t[2], z: t[3] }, { x: t[4], z: t[5] }], (i) => { g.unit[i] = k; });
  }
  for (const d of ways.doors) for (let w = -0.4; w <= 1.7; w += CELL / 2) for (let u = -1.4; u <= 1.4; u += CELL / 2) {
    const i = cellAt(g, d.x - d.nz * u + d.nx * w, d.z + d.nx * u + d.nz * w);
    if (i < 0) continue;
    if (w <= 0.5 && Math.abs(u) <= d.half) { wall[i] = 0; if (Number.isNaN(h[i])) h[i] = slab; }   // a sill: there may be a thin gap between the unit and the gallery
    if (w > 0 && !d.own) close[i] = 1;
  }
  free();
  g.bare = walk.slice();
  return g;
}

export const cellAt = (g: Grid, x: number, z: number) => {
  const ix = Math.floor((x - g.x0) / CELL), iz = Math.floor((z - g.z0) / CELL);
  return ix >= 0 && iz >= 0 && ix < g.nx && iz < g.nz ? iz * g.nx + ix : -1;
};
export const centre = (g: Grid, i: number): [number, number] => [g.x0 + ((i % g.nx) + 0.5) * CELL, g.z0 + (Math.floor(i / g.nx) + 0.5) * CELL];
const NB: [number, number, number][] = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
const passable = (g: Grid, from: number, to: number) => g.walk[to] === 1 && Math.abs(g.h[to] - g.h[from]) <= STEP;

/** The walkable cell nearest to (x, z): `only` = among the reachable ones. -1 if none within maxR cells. */
export function nearest(g: Grid, x: number, z: number, maxR: number, only?: Uint8Array) {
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
export function flood(g: Grid, start: number, open: number) {
  g.reach.fill(0);
  if (start < 0) return;
  g.reach[start] = 1;
  spread(g, start, new Int32Array(g.nx * g.nz), (j) => (g.reach[j] || !openTo(g, j, open) ? false : (g.reach[j] = 1, true)));
}

/** How far one can see from cell c towards yaw (m, at most `max`): over railings and through the open middle of a hall, not through walls or glass. */
export function sight(g: Grid, c: number, yaw: number, max = 30) {
  const [x0, z0] = centre(g, c), dx = -Math.sin(yaw), dz = -Math.cos(yaw);
  for (let d = CELL; d <= max; d += CELL) { const j = cellAt(g, x0 + dx * d, z0 + dz * d); if (j >= 0 && g.wall[j] & 2) return d - CELL; }
  return max;
}

/** Walls on nearly every side: a room, a corridor, the hall. On the street, a gallery or a terrace the view is open. */
export function indoors(g: Grid, c: number) {
  let shut = 0;
  for (let k = 0; k < 8; k++) if (sight(g, c, (k * Math.PI) / 4, 45) < 45) shut++;
  return shut >= 7;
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
export function route(g: Grid, s: number, t: number): [number, number][] | null {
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
    while (j + 1 < pts.length && straight(g, pts[i], pts[j + 1], may)) j++;
    out.push(pts[j]); i = j;
  }
  return out;
}
function straight(g: Grid, a: [number, number], b: [number, number], may: (i: number) => boolean) {
  const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (CELL * 0.5));
  let prev = cellAt(g, a[0], a[1]);
  for (let k = 1; k <= n; k++) {
    const c = cellAt(g, a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n);
    if (c < 0 || (c !== prev && (!passable(g, prev, c) || !may(c)))) return false;
    prev = c;
  }
  return true;
}

/** The things in the open unit are in the way from now on (none: an empty room); the unit furnished before is empty again. */
export function furnish(g: Grid, unit: number, solid: SolidAt | null) {
  for (let i = 0; i < g.unit.length; i++) {
    const u = g.unit[i];
    if (u < 0 || (u !== unit && u !== g.full)) continue;
    const [x, z] = centre(g, i);
    g.walk[i] = g.bare[i] && !(u === unit && solid?.(x, z, g.slab)) ? 1 : 0;
  }
  g.full = solid ? unit : -1;
}

/** Nothing upright between two places. */
function sees(g: Grid, ax: number, az: number, bx: number, bz: number) {
  const n = Math.ceil(Math.hypot(bx - ax, bz - az) / (CELL * 0.4));
  for (let k = 0; k <= n; k++) { const c = cellAt(g, ax + ((bx - ax) * k) / (n || 1), az + ((bz - az) * k) / (n || 1)); if (c < 0 || g.wall[c]) return false; }
  return true;
}

export interface DoorAt { floorKey: string; x: number; z: number; n: [number, number] | null }   // n: out of the unit; null: no door (a shelf, an open area)
/** Where to stand for a look at a unit, and what to look at. Outside: about 3 m from its door and straight in front, or as
 *  near to that as the place allows, where most of its front is seen (a column may stand before it). Inside: a step in. */
export function standAt(g: Grid, d: DoorAt, unit: string, side: Side): { c: number; at: [number, number]; n: [number, number]; look: [number, number] } | null {
  let n = d.n;
  if (!n) {   // from the walkway beside it
    const c = nearest(g, d.x, d.z, 60, g.main);
    if (c < 0) return null;
    const [x, z] = centre(g, c), l = Math.hypot(x - d.x, z - d.z) || 1;
    n = [(x - d.x) / l, (z - d.z) / l];
  }
  const own = g.units.indexOf(unit), inside = side === 'in', [ox, oz] = n;
  // the door, and the unit's front to its left and right; how much each counts
  const front = [[0, 3], [-0.5, 2], [0.5, 2], [-1, 1], [1, 1], [-1.5, 1], [1.5, 1]].map(([k, w]) => ({ x: d.x - oz * k, z: d.z + ox * k, w })).filter(({ x, z }, k) => k === 0 || g.unit[cellAt(g, x - ox * 0.6, z - oz * 0.6)] === own);
  const total = front.reduce((sum, p) => sum + p.w, 0);
  let c = -1, at: [number, number] = [0, 0], look: [number, number] = [d.x, d.z], best = Infinity;
  for (let k = 0; k <= (inside ? 0 : 20); k++) for (let r = inside ? 0.5 : 1; r <= (inside ? 2 : 4.2); r += 0.1) {
    const a = Math.ceil(k / 2) * (k % 2 ? 0.1 : -0.1), nx = ox * Math.cos(a) - oz * Math.sin(a), nz = ox * Math.sin(a) + oz * Math.cos(a), way = inside ? -r : r, x = d.x + nx * way, z = d.z + nz * way, i = cellAt(g, x, z);
    if (i < 0 || !g.walk[i] || (inside ? g.unit[i] !== own : g.unit[i] >= 0)) continue;
    let off = inside ? Math.abs(r - 1.1) : a * a * 3.2 + Math.max(0, 3.2 - r) * 0.8 + Math.max(0, 1.8 - r) * 2 + Math.max(0, r - 3.2) + (g.main[i] ? 0 : 2);
    if (off >= best) continue;
    let to: [number, number] = [d.x, d.z];
    if (!inside && d.n) {
      const seen = front.filter((p) => sees(g, x, z, p.x + ox * 0.45, p.z + oz * 0.45));
      off += (1 - seen.reduce((sum, p) => sum + p.w, 0) / total) * 3 + (seen[0] === front[0] ? 0 : 1.2);
      if (!seen.length || off >= best) continue;
      if (seen[0] !== front[0]) to = [seen.reduce((sum, p) => sum + p.x, 0) / seen.length, seen.reduce((sum, p) => sum + p.z, 0) / seen.length];
    }
    c = i; at = [x, z]; look = to; best = off;
  }
  if (c < 0) { c = nearest(g, d.x, d.z, 40, inside ? undefined : g.main); if (c >= 0) at = centre(g, c); }
  return c < 0 ? null : { c, at, n, look };
}

/** Inside a shop with its things in it: from which place near the door one sees most of it, and which way to look. That is
 *  where the longest way in begins, beside a counter's end and not before it, and never on the staff's side. */
export function comeIn(g: Grid, d: DoorAt, unit: string): { c: number; at: [number, number]; yaw: number } | null {
  const own = g.units.indexOf(unit), R = 3.2;
  if (!d.n || own < 0) return null;
  const [ox, oz] = d.n, ahead = Math.atan2(ox, oz), free = (x: number, z: number) => { const i = cellAt(g, x, z); return i >= 0 && g.reach[i] === 1 && g.unit[i] === own; };
  let best = -Infinity, out: { c: number; at: [number, number]; yaw: number } | null = null;
  for (let z = d.z - R; z <= d.z + R; z += CELL) for (let x = d.x - R; x <= d.x + R; x += CELL) {
    const c = cellAt(g, x, z);
    if (c < 0 || g.unit[c] !== own || !g.reach[c]) continue;
    const at = centre(g, c), deep = -((at[0] - d.x) * ox + (at[1] - d.z) * oz), aside = Math.abs((at[0] - d.x) * -oz + (at[1] - d.z) * ox);
    if (deep < 0.7 || deep > 2.4 || aside > 1.8) continue;
    for (let k = -14; k <= 14; k++) {
      const yaw = ahead + k * 0.07, dx = -Math.sin(yaw), dz = -Math.cos(yaw);
      let run = 0;
      while (run < 9 && free(at[0] + dx * (run + CELL), at[1] + dz * (run + CELL))) run += CELL;
      const tight = [-1, 1].filter((s) => !free(at[0] - dz * s * CELL * 1.2, at[1] + dx * s * CELL * 1.2)).length;
      const worth = run - aside * 0.8 - Math.abs(k) * 0.08 - Math.abs(deep - 1.1) * 0.6 - tight * 0.3;
      if (worth > best) { best = worth; out = { c, at, yaw }; }
    }
  }
  if (!out) return null;
  // beside a wall: the eyes turn a little into the room, to where more of it is in view
  const [ax, az] = out.at, way = out.yaw, rooms: number[] = [];
  for (let i = 0; i < g.unit.length; i++) if (g.unit[i] === own) { const [x, z] = centre(g, i); if (Math.hypot(x - ax, z - az) > 0.8) rooms.push(Math.atan2(ax - x, az - z) - way); }
  let most = 0;
  for (let turn = -0.35; turn <= 0.351; turn += 0.05) {
    const seen = rooms.filter((a) => Math.abs(Math.atan2(Math.sin(a - turn), Math.cos(a - turn))) < 0.5).length / (rooms.length || 1) - Math.abs(turn) * 0.1;
    if (seen > most) { most = seen; out.yaw = way + turn; }
  }
  return out;
}

/** The shop one stands in front of and looks at: a few metres ahead, over open floor (its glass may be between), and with
 *  its door on this side. null: a corridor, a blank wall, the shops across the void. */
export function shopAhead(g: Grid, x: number, z: number, yaw: number, max = 5.5): string | null {
  for (const turn of [0, 0.15, -0.15, 0.3, -0.3]) {
    const dx = -Math.sin(yaw + turn), dz = -Math.cos(yaw + turn);
    for (let d = 0, thick = 0, gap = 0; d <= max && thick < 0.9; d += CELL / 2) {
      const c = cellAt(g, x + dx * d, z + dz * d);
      gap = c < 0 || Number.isNaN(g.h[c]) ? gap + CELL / 2 : 0;
      if (gap > 0.5) break;   // nothing to stand on there: the void
      if (gap) continue;
      const u = g.unit[c];
      thick = g.wall[c] ? thick + CELL / 2 : 0;
      if (u < 0) continue;
      if (g.doors.some((k) => !k.own && k.unit === g.units[u] && (x - k.x) * k.nx + (z - k.z) * k.nz > 0.2 && -(dx * k.nx + dz * k.nz) > 0.45 && Math.hypot(x - k.x, z - k.z) < 7)) return g.units[u];
      break;
    }
  }
  return null;
}
