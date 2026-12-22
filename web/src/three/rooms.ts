import * as THREE from 'three';
import { addPatch } from './gpu';
import { FRONT, frontOf, shared } from './indoors';
import { receiveAir } from './light';
import { shopTypeOf, type ShopType } from './shops';

/**
 * Units you can go into (Walk inside).
 *
 * The model has a closed box for every unit. For the one unit a person stands at or in, that box makes way for a real room
 * made here from the box's own outline: a glass front with an open door on the corridor, party walls, floor, ceiling with
 * light panels, and holes where the building really has glass, so one looks out of the real windows at the gallery and the
 * city. A let unit has shelves, clothes rails or desks along its walls, a free one is empty. Nothing is downloaded for it.
 *
 * Works from the geometry alone (no extra data), so units merged, hidden or drawn in the map editor work the same way.
 */

/** Where to stand: outside at the street or gallery door, outside at the corridor door, or inside. */
export type Side = 'front' | 'corridor' | 'in';
/** The middle of a door on the unit's wall; n points out of the unit; `half` = half its width. */
export interface Door { side: 'front' | 'corridor'; x: number; y: number; z: number; nx: number; nz: number; half: number }
/** Something solid to be a room: a unit's box in the model, or a room drawn in the map editor. */
export interface Solid { key: string; floorKey: string; geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; door?: THREE.Vector3 }
export interface RoomLook { status: THREE.Color; let: boolean; office: boolean; seed: string }

/** A wall seen from outside: `u` runs from (ax, az) along (-nz, nx), n points out. */
interface Edge { ax: number; az: number; len: number; nx: number; nz: number }
interface Outline { edges: Edge[]; tris: number[][]; lo: number; hi: number; box: THREE.Box3 }
interface Rect { u0: number; u1: number; v0: number; v1: number }

const HEAD = 3.0;       // the ceiling (m over the floor), lower in a lower unit
const OUT = 2.5;        // how far from a unit's wall the building's glass may stand (the tower's glass is a little off its units)
const cm = (v: number) => Math.round(v * 100);

/** The outline of a unit's floor: one edge per straight wall, and the floor's triangles (x, z of three corners). */
function outlineOf({ geometry: g, matrix }: Solid): Outline {
  const P = g.getAttribute('position'), I = g.index, n = I ? I.count : P.count, v = Array.from({ length: P.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(P, i).applyMatrix4(matrix));
  const box = new THREE.Box3().setFromPoints(v), lo = box.min.y, tris: number[][] = [];
  const once = new Map<string, { a: THREE.Vector3; b: THREE.Vector3; c: THREE.Vector3; n: number }>();
  for (let i = 0; i + 2 < n; i += 3) {
    const t = [0, 1, 2].map((k) => v[I ? I.getX(i + k) : i + k]);
    if (t.some((p) => p.y - lo > 0.03)) continue;
    if (Math.abs((t[1].x - t[0].x) * (t[2].z - t[0].z) - (t[2].x - t[0].x) * (t[1].z - t[0].z)) < 1e-5) continue;
    tris.push(t.flatMap((p) => [p.x, p.z]));
    for (let k = 0; k < 3; k++) {
      const a = t[k], b = t[(k + 1) % 3], c = t[(k + 2) % 3], key = [`${cm(a.x)},${cm(a.z)}`, `${cm(b.x)},${cm(b.z)}`].sort().join('|'), e = once.get(key);
      if (e) e.n++; else once.set(key, { a, b, c, n: 1 });
    }
  }
  const edges: Edge[] = [];
  for (const { a, b, c, n: count } of once.values()) {
    if (count !== 1) continue;   // inside the floor
    let nx = b.z - a.z, nz = a.x - b.x;
    const len = Math.hypot(nx, nz);
    if (len < 0.01) continue;
    nx /= len; nz /= len;
    if (nx * (c.x - a.x) + nz * (c.z - a.z) > 0) { nx = -nx; nz = -nz; }   // away from the floor
    const s = (b.x - a.x) * -nz + (b.z - a.z) * nx > 0 ? a : b;
    edges.push({ ax: s.x, az: s.z, len, nx, nz });
  }
  for (let again = true; again;) {   // a straight wall in several pieces is one wall
    again = false;
    for (let i = 0; i < edges.length && !again; i++) for (let j = 0; j < edges.length && !again; j++) {
      const e = edges[i], f = edges[j];
      if (i === j || e.nx * f.nx + e.nz * f.nz < 0.9999 || Math.hypot(e.ax - e.nz * e.len - f.ax, e.az + e.nx * e.len - f.az) > 0.02) continue;
      e.len += f.len; edges.splice(j, 1); again = true;
    }
  }
  return { edges, tris, lo, hi: box.max.y, box };
}

const inTri = (t: number[], x: number, z: number) => {
  const s = (a: number, b: number) => (t[b] - t[a]) * (z - t[a + 1]) - (t[b + 1] - t[a + 1]) * (x - t[a]), p = s(0, 2), q = s(2, 4), r = s(4, 0);
  return (p >= 0 && q >= 0 && r >= 0) || (p <= 0 && q <= 0 && r <= 0);
};

/** Flat pieces of floor, found by a point: the corridors. */
export class FloorPlan {
  private list: { t: number[]; y: number; x0: number; x1: number; z0: number; z1: number }[] = [];
  add(g: THREE.BufferGeometry, m: THREE.Matrix4) {
    const P = g.getAttribute('position'), I = g.index, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let i = 0, n = I ? I.count : P.count; i + 2 < n; i += 3) {
      a.fromBufferAttribute(P, I ? I.getX(i) : i).applyMatrix4(m); b.fromBufferAttribute(P, I ? I.getX(i + 1) : i + 1).applyMatrix4(m); c.fromBufferAttribute(P, I ? I.getX(i + 2) : i + 2).applyMatrix4(m);
      if (Math.abs(a.y - b.y) + Math.abs(a.y - c.y) > 0.02) continue;
      this.list.push({ t: [a.x, a.z, b.x, b.z, c.x, c.z], y: a.y, x0: Math.min(a.x, b.x, c.x), x1: Math.max(a.x, b.x, c.x), z0: Math.min(a.z, b.z, c.z), z1: Math.max(a.z, b.z, c.z) });
    }
  }
  at(x: number, y: number, z: number) { return this.list.some((f) => x >= f.x0 && x <= f.x1 && z >= f.z0 && z <= f.z1 && Math.abs(f.y - y) < 0.8 && inTri(f.t, x, z)); }
}

/** Triangles with colours: everything in a room that is not glass. */
class Pieces {
  private p: number[] = []; private n: number[] = []; private c: number[] = []; private g: number[] = [];
  quad(a: number[], b: number[], c: number[], d: number[], n: number[], color: THREE.Color, glow = 0) {
    for (const q of [a, b, c, a, c, d]) { this.p.push(q[0], q[1], q[2]); this.n.push(n[0], n[1], n[2]); this.c.push(color.r, color.g, color.b); this.g.push(color.r * glow, color.g * glow, color.b * glow, 0); }
  }
  /** A box on a wall: along it (u), up (v), and out of the room (w; into the room is minus). */
  box(e: Edge, lo: number, u0: number, u1: number, v0: number, v1: number, w0: number, w1: number, color: THREE.Color, glow = 0) {
    const at = (u: number, v: number, w: number) => [e.ax - e.nz * u + e.nx * w, lo + v, e.az + e.nx * u + e.nz * w], n = [e.nx, 0, e.nz], t = [-e.nz, 0, e.nx], back = (k: number[]) => k.map((x) => -x);
    this.quad(at(u0, v0, w1), at(u1, v0, w1), at(u1, v1, w1), at(u0, v1, w1), n, color, glow);
    this.quad(at(u0, v0, w0), at(u1, v0, w0), at(u1, v1, w0), at(u0, v1, w0), back(n), color, glow);
    this.quad(at(u0, v1, w0), at(u1, v1, w0), at(u1, v1, w1), at(u0, v1, w1), [0, 1, 0], color, glow);
    this.quad(at(u0, v0, w0), at(u1, v0, w0), at(u1, v0, w1), at(u0, v0, w1), [0, -1, 0], color, glow);
    this.quad(at(u0, v0, w0), at(u0, v0, w1), at(u0, v1, w1), at(u0, v1, w0), back(t), color, glow);
    this.quad(at(u1, v0, w0), at(u1, v0, w1), at(u1, v1, w1), at(u1, v1, w0), t, color, glow);
  }
  /** One upright face, seen from both sides. */
  face(e: Edge, lo: number, r: Rect, w: number, color: THREE.Color, glow = 0) {
    const at = (u: number, v: number) => [e.ax - e.nz * u + e.nx * w, lo + v, e.az + e.nx * u + e.nz * w];
    this.quad(at(r.u0, r.v0), at(r.u1, r.v0), at(r.u1, r.v1), at(r.u0, r.v1), [-e.nx, 0, -e.nz], color, glow);
  }
  get empty() { return !this.p.length; }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('glow', new THREE.Float32BufferAttribute(this.g, 4));
    g.setAttribute('wall', new THREE.BufferAttribute(new Float32Array((this.p.length / 3) * 4), 4));   // no painted shop front (three/indoors.ts)
    return g;
  }
}

const rgb = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b);
const PAINT = rgb(0.80, 0.79, 0.76), SKIRT = rgb(0.30, 0.29, 0.28), FRAME = rgb(0.022, 0.026, 0.03), STEEL = rgb(0.6, 0.6, 0.6), BOARD = rgb(0.88, 0.88, 0.86), GREY = rgb(0.34, 0.34, 0.34);
const WOOD = rgb(0.36, 0.25, 0.16), PALE = rgb(0.72, 0.68, 0.61), WHITE = rgb(0.84, 0.84, 0.82), DARK = rgb(0.03, 0.032, 0.036);
/** The quiet colours of goods, the same seven as in the painted shops (three/indoors.ts, visitTone). */
const GOODS = [rgb(0.72, 0.66, 0.56), rgb(0.40, 0.28, 0.18), rgb(0.10, 0.15, 0.25), rgb(0.42, 0.12, 0.09), rgb(0.22, 0.28, 0.20), rgb(0.80, 0.79, 0.76), rgb(0.07, 0.07, 0.08)];

/** Always the same numbers for the same unit: a shop looks the same each time one comes by. */
function dice(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h ^= h >>> 13; return (h >>> 0) / 4294967296; };
}

/** What is left of a wall with holes in it, as rectangles; and where a hole meets the wall. `on`: the hole goes on round
 *  the corner (a curved front is many short walls), so there is no edge at that end. */
function pierce(len: number, high: number, holes: Rect[], on: [boolean, boolean]) {
  const cuts = (list: number[], max: number) => [0, ...[...new Set(list.map((v) => Math.round(v * 200) / 200))].filter((v) => v > 0.004 && v < max - 0.004).sort((a, b) => a - b), max];
  const us = cuts(holes.flatMap((h) => [h.u0, h.u1]), len), vs = cuts(holes.flatMap((h) => [h.v0, h.v1]), high);
  const open = (i: number, j: number) => { const u = (us[i] + us[i + 1]) / 2, v = (vs[j] + vs[j + 1]) / 2; return holes.some((h) => u > h.u0 && u < h.u1 && v > h.v0 && v < h.v1); };
  const wall: Rect[] = [], rim: { u0: number; v0: number; u1: number; v1: number }[] = [];
  for (let j = 0; j + 1 < vs.length; j++) for (let i = 0; i + 1 < us.length; i++) {
    const o = open(i, j);
    if (!o) {
      let k = i;
      while (k + 2 < us.length && !open(k + 1, j)) k++;
      wall.push({ u0: us[i], u1: us[k + 1], v0: vs[j], v1: vs[j + 1] });
      i = k;
      continue;
    }
    if (i === 0 ? !on[0] : !open(i - 1, j)) rim.push({ u0: us[i], v0: vs[j], u1: us[i], v1: vs[j + 1] });
    if (i + 2 === us.length ? !on[1] : !open(i + 1, j)) rim.push({ u0: us[i + 1], v0: vs[j], u1: us[i + 1], v1: vs[j + 1] });
    if (j === 0 || !open(i, j - 1)) rim.push({ u0: us[i], v0: vs[j], u1: us[i + 1], v1: vs[j] });
    if (j + 2 === vs.length || !open(i, j + 1)) rim.push({ u0: us[i], v0: vs[j + 1], u1: us[i + 1], v1: vs[j + 1] });
  }
  return { wall, rim };
}

/** Floor and ceiling of the open room: boards underfoot, light panels set out evenly overhead and mirrored in the floor. */
const LAID = { at: { value: new THREE.Vector2() }, turn: { value: new THREE.Vector2(1, 0) }, grid: { value: new THREE.Vector2(3, 3) }, head: { value: HEAD } };
function floorAndCeiling() {
  const m = new THREE.MeshLambertMaterial({ name: 'ROOM_FLOOR', color: '#ffffff', side: THREE.DoubleSide });
  addPatch(m, 'room', (s) => {
    shared(s);
    Object.assign(s.uniforms, { uRoomAt: LAID.at, uRoomTurn: LAID.turn, uRoomGrid: LAID.grid, uRoomHead: LAID.head });
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      uniform vec2 uRoomAt, uRoomTurn, uRoomGrid; uniform float uRoomHead;
      vec2 roomPlace(vec2 p) { p -= uRoomAt; return vec2(dot(p, uRoomTurn), dot(p, vec2(-uRoomTurn.y, uRoomTurn.x))); }
      float roomPanel(vec2 q, float soft) {
        vec2 d = abs((fract(q / uRoomGrid) - 0.5) * uRoomGrid) - vec2(0.6, 0.15);
        d = 1.0 - smoothstep(vec2(-soft), vec2(soft), d);
        return d.x * d.y;
      }`).replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      vec2 q = roomPlace(vVisitP.xz), px = fwidth(q) * 0.75 + 0.001; vec3 lamp = visitLamp();
      if (vVisitP.y > cameraPosition.y) {
        diffuseColor.rgb = vec3(0.82, 0.82, 0.80);
        totalEmissiveRadiance += lamp * (roomPanel(q, 0.012 + max(px.x, px.y)) * mix(1.35, 1.5, uVisitNight) + mix(0.24, 0.05, uVisitNight));
      } else {
        float row = floor(q.y / 0.17), x = q.x + 0.61 * fract(row * 0.618) * 2.0, tone = fract(sin(dot(vec2(row, floor(x / 1.22)), vec2(12.9898, 78.233))) * 43758.5453);
        vec2 e = min(vec2(fract(x / 1.22) * 1.22, fract(q.y / 0.17) * 0.17), vec2(1.22, 0.17) - vec2(fract(x / 1.22) * 1.22, fract(q.y / 0.17) * 0.17));
        float gap = (1.0 - smoothstep(0.001, 0.002 + max(px.x, px.y), min(e.x, e.y))) * (1.0 - smoothstep(0.02, 0.09, max(px.x, px.y)));
        diffuseColor.rgb = vec3(0.47, 0.37, 0.27) * mix(1.0, 0.86 + 0.28 * tone, 1.0 - smoothstep(0.06, 0.2, max(px.x, px.y))) * (1.0 - 0.35 * gap);
        vec3 r = reflect(normalize(vVisitP - cameraPosition), vec3(0.0, 1.0, 0.0));
        float away = uRoomHead / max(r.y, 0.04), mirror = 0.03 + 0.6 * pow(1.0 - r.y, 5.0);
        totalEmissiveRadiance += lamp * roomPanel(roomPlace(vVisitP.xz + r.xz * away), 0.05 + away * 0.03) * mirror * (1.0 - smoothstep(6.0, 14.0, away));
      }`);
  });
  receiveAir(m);
  return m;
}
/** Clean glass: hardly there when looked through, a pale sheen at a flat angle. */
function pane() {
  const m = new THREE.MeshBasicMaterial({ name: 'ROOM_GLASS', transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
  addPatch(m, 'pane', (s) => {
    shared(s, 'normal');
    s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      float flat_ = 1.0 - abs(dot(normalize(vVisitN), normalize(vVisitP - cameraPosition)));
      diffuseColor = vec4(mix(vec3(0.66, 0.72, 0.72), vec3(0.16, 0.17, 0.20), uVisitNight), 0.07 + 0.5 * pow(flat_, 4.0));`);
  });
  return m;
}

export interface Room { group: THREE.Group; box: THREE.Box3; dispose(): void }

export class Rooms {
  private outlines = new Map<string, Outline>();
  private floor: THREE.MeshLambertMaterial | null = null;
  private glass: THREE.MeshBasicMaterial | null = null;
  /** `solids`: every unit of the building. `facade`: what the outside is made of (windows are looked for in it). */
  constructor(private solids: Map<string, Solid>, private corridor: FloorPlan, private facade: { mesh: THREE.Mesh; glass: boolean }[]) {}

  /** Rooms drawn in the map editor, besides the model's own units. */
  drawn(list: Solid[]) {
    for (const k of [...this.solids.keys()]) if (k.startsWith('shape:')) { this.solids.delete(k); this.outlines.delete(k); }
    for (const s of list) this.solids.set(s.key, s);
  }
  has(key: string) { return this.solids.has(key); }
  keys() { return [...this.solids.keys()]; }
  floorOf(key: string) { return this.solids.get(key)?.floorKey ?? null; }
  private outline(key: string) {
    let o = this.outlines.get(key);
    if (!o) { const s = this.solids.get(key); if (!s) return null; this.outlines.set(key, (o = outlineOf(s))); }
    return o;
  }
  /** The unit piece on which the spot (x, z) lies, on that floor. */
  at(floorKey: string, x: number, z: number, but?: Set<string>): string | null {
    for (const [k, s] of this.solids) {
      if (s.floorKey !== floorKey || but?.has(k)) continue;
      const o = this.outline(k)!;
      if (x >= o.box.min.x && x <= o.box.max.x && z >= o.box.min.z && z <= o.box.max.z && o.tris.some((t) => inTri(t, x, z))) return k;
    }
    return null;
  }

  private onCorridor(e: Edge, lo: number) {
    const spot = (k: number) => this.corridor.at(e.ax - e.nz * e.len * k + e.nx * 0.45, lo, e.az + e.nx * e.len * k + e.nz * 0.45);
    return e.len > 0.9 && (spot(0.5) || spot(0.2) || spot(0.8)) && this.holes(e, lo, HEAD, 0.6).cover < 0.4;   // a real shop front stands there already: that one counts
  }

  /** The doors of a unit's piece: the real one in its street or gallery front, and one in every corridor front. */
  doors(key: string): Door[] {
    const s = this.solids.get(key), o = this.outline(key), out: Door[] = [];
    if (!s || !o) return out;
    if (s.door) {   // where the handles are; the wall nearest to them
      let best: { e: Edge; u: number; d: number } | null = null;
      for (const e of o.edges) {
        const u = -e.nz * (s.door.x - e.ax) + e.nx * (s.door.z - e.az), w = e.nx * (s.door.x - e.ax) + e.nz * (s.door.z - e.az), d = Math.abs(w) + Math.max(0, -u, u - e.len) * 2;
        if (w > -0.3 && (!best || d < best.d)) best = { e, u: THREE.MathUtils.clamp(u, 0, e.len), d };
      }
      if (best && best.d < 2) out.push({ side: 'front', x: best.e.ax - best.e.nz * best.u, y: o.lo, z: best.e.az + best.e.nx * best.u, nx: best.e.nx, nz: best.e.nz, half: 0.7 });
    }
    for (const e of [...o.edges].sort((a, b) => b.len - a.len)) {
      if (!this.onCorridor(e, o.lo)) continue;
      const f = frontOf(e.len), u = f.door;
      const x = e.ax - e.nz * u, z = e.az + e.nx * u;
      if (u > 0 && this.corridor.at(x + e.nx * 0.7, o.lo, z + e.nz * 0.7)) out.push({ side: 'corridor', x, y: o.lo, z, nx: e.nx, nz: e.nz, half: Math.min(0.7, f.bay / 2) });
    }
    return out;
  }

  /** For the walk map of a floor (three/Walk.tsx): where the units are, the ways into them, the ways through merged ones, and
   *  the walls to keep off, because goods stand there. `together` gives the unit a piece belongs to (null = off the map). */
  ways(floorKey: string, together: (key: string) => string | null) {
    const doors: (Door & { unit: string; own?: boolean })[] = [], keepOff: [number, number, number, number][] = [], units: { unit: string; tris: number[][] }[] = [];
    for (const [k, s] of this.solids) {
      if (s.floorKey !== floorKey) continue;
      const unit = together(k), o = this.outline(k)!;
      if (unit === null) continue;
      units.push({ unit, tris: o.tris });
      doors.push(...this.doors(k).map((d) => ({ ...d, unit })));
      const own = new Set(this.keys().filter((p) => p !== k && together(p) === unit)), me = new Set([k]);
      const wide = Math.min(o.box.max.x - o.box.min.x, o.box.max.z - o.box.min.z) > 3;
      for (const e of o.edges) for (const seg of this.beside(e, floorKey, me, own)) {
        const u = (seg.u0 + seg.u1) / 2, half = (seg.u1 - seg.u0) / 2, x = e.ax - e.nz * u, z = e.az + e.nx * u;
        if (seg.kind === 'own' && half > 0.5) doors.push({ unit, own: true, side: 'corridor', x, y: o.lo, z, nx: e.nx, nz: e.nz, half: half - 0.3 });
        else if (seg.kind === 'party' && wide) for (const w of [0.3, 0.5]) {
          const at = (v: number): [number, number] => [e.ax - e.nz * v - e.nx * w, e.az + e.nx * v - e.nz * w];
          keepOff.push([...at(seg.u0), ...at(seg.u1)]);
        }
      }
    }
    return { units, doors, keepOff };
  }

  /** What stands behind a wall, piece by piece along it: another piece of the same unit, a neighbour, or neither. */
  private beside(e: Edge, floorKey: string, me: Set<string>, own: Set<string>) {
    const n = Math.max(1, Math.round(e.len / 0.25)), out: { u0: number; u1: number; kind: 'own' | 'party' | 'none' }[] = [];
    for (let i = 0; i < n; i++) {
      const u = ((i + 0.5) / n) * e.len, k = this.at(floorKey, e.ax - e.nz * u + e.nx * 0.35, e.az + e.nx * u + e.nz * 0.35, me), kind = k === null ? 'none' : own.has(k) ? 'own' : 'party', last = out[out.length - 1];
      if (last?.kind === kind) last.u1 = ((i + 1) / n) * e.len; else out.push({ u0: (i / n) * e.len, u1: ((i + 1) / n) * e.len, kind });
    }
    return out;
  }

  /** Where the building has glass in front of a wall, as holes in it; `cover` = the share of its length with glass. */
  private holes(e: Edge, lo: number, high: number, reach = OUT) {
    const at = (u: number, w: number) => new THREE.Vector3(e.ax - e.nz * u + e.nx * w, 0, e.az + e.nx * u + e.nz * w);
    const box = new THREE.Box3().setFromPoints([at(0, -0.3), at(e.len, -0.3), at(0, reach), at(e.len, reach)]);
    box.min.y = lo; box.max.y = lo + high;
    const holes: Rect[] = [], P = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], n = new THREE.Vector3(), q = new THREE.Vector3(), region = new THREE.Box3();
    let gap = reach, built = false;
    for (const f of this.facade) {
      const g = f.mesh.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      if (!region.copy(g.boundingBox!).applyMatrix4(f.mesh.matrixWorld).intersectsBox(box)) continue;
      const pos = g.getAttribute('position'), I = g.index;
      for (let i = 0, c = I ? I.count : pos.count; i + 2 < c; i += 3) {
        const r = { u0: Infinity, u1: -Infinity, v0: Infinity, v1: -Infinity };
        let near = Infinity, far = -Infinity;
        for (let k = 0; k < 3; k++) {
          const p = P[k].fromBufferAttribute(pos, I ? I.getX(i + k) : i + k).applyMatrix4(f.mesh.matrixWorld), w = e.nx * (p.x - e.ax) + e.nz * (p.z - e.az), u = -e.nz * (p.x - e.ax) + e.nx * (p.z - e.az), v = p.y - lo;
          near = Math.min(near, w); far = Math.max(far, w);
          r.u0 = Math.min(r.u0, u); r.u1 = Math.max(r.u1, u); r.v0 = Math.min(r.v0, v); r.v1 = Math.max(r.v1, v);
        }
        if (r.u1 < 0.02 || r.u0 > e.len - 0.02 || r.v1 < 0.05 || r.v0 > high - 0.05 || far > reach || near < -0.3) continue;
        n.crossVectors(q.subVectors(P[1], P[0]), P[2].clone().sub(P[0])).normalize();
        if (Math.abs(n.x * e.nx + n.z * e.nz) < 0.5) continue;
        if (!f.glass) { built ||= (r.u1 - r.u0) * (r.v1 - r.v0) > 0.25; continue; }
        // panes side by side make one opening: the building's own bars stand in it
        holes.push({ u0: Math.max(0, r.u0 - 0.12), u1: Math.min(e.len, r.u1 + 0.12), v0: r.v0 < 0.4 ? 0 : r.v0 - 0.06, v1: Math.min(high, r.v1 > high - 0.12 ? high : r.v1 + 0.06) });
        gap = Math.min(gap, Math.max(0, near));
      }
    }
    let cover = 0;
    for (let k = 0; k < 40; k++) { const u = ((k + 0.5) / 40) * e.len; if (holes.some((h) => u > h.u0 && u < h.u1)) cover += 1 / 40; }
    return { holes, cover, gap, built };
  }

  /** The room of a unit: all its pieces, with nothing between them. `paint` is the material of the units (their colours come with the corners). */
  build(keys: string[], look: RoomLook, paint: THREE.Material): Room {
    const solid = new Pieces(), glass = new Pieces(), flat = new Pieces(), roll = dice(look.seed), ink = rgb(1, 1, 1);
    const bounds = new THREE.Box3();
    let head = HEAD, longest: Edge | null = null;
    for (const key of keys) {
      const o = this.outline(key), s = this.solids.get(key);
      if (!o || !s) continue;
      const lo = o.lo, high = o.hi - lo, ceil = Math.min(HEAD, high - 0.1), others = new Set(keys.filter((k) => k !== key)), me = new Set([key]);
      head = ceil; bounds.union(o.box);
      for (const t of o.tris) {
        const up = (y: number) => [0, 1, 2].map((k) => [t[k * 2], y, t[k * 2 + 1]]);
        const f = up(lo + 0.015), c = up(lo + ceil);
        flat.quad(f[0], f[1], f[2], f[2], [0, 1, 0], ink); flat.quad(c[0], c[1], c[2], c[2], [0, -1, 0], ink);
      }
      const fronts = new Set(o.edges.filter((e) => this.onCorridor(e, lo))), glazed = new Map(o.edges.filter((e) => !fronts.has(e)).map((e) => [e, this.holes(e, lo, ceil)]));
      const ends = (e: Edge) => [[e.ax, e.az], [e.ax - e.nz * e.len, e.az + e.nx * e.len]];
      const goesOn = (e: Edge, end: 0 | 1) => {   // is the wall round this corner open up to the corner too?
        const [x, z] = ends(e)[end];
        for (const [f, { holes }] of glazed) for (const k of [0, 1]) {
          const [a, b] = ends(f)[k];
          if (f !== e && Math.hypot(a - x, b - z) < 0.03 && holes.some((h) => (k ? h.u1 > f.len - 0.02 : h.u0 < 0.02))) return true;
        }
        return false;
      };
      for (const e of o.edges) {
        if (!longest || e.len > longest.len) longest = e;
        const outside = glazed.get(e);
        if (!outside) { this.front(solid, glass, e, lo, high, ceil, look); continue; }
        for (const seg of this.beside(e, s.floorKey, me, others)) {
          const part: Edge = { ax: e.ax - e.nz * seg.u0, az: e.az + e.nx * seg.u0, len: seg.u1 - seg.u0, nx: e.nx, nz: e.nz };
          if (seg.kind === 'own') {   // merged units: one room, the thin gap between the two boxes is closed under foot and overhead
            const at = (u: number, w: number, y: number) => [part.ax - part.nz * u + part.nx * w, y, part.az + part.nx * u + part.nz * w];
            for (const [y, up] of [[lo + 0.015, 1], [lo + ceil, -1]]) flat.quad(at(0, 0, y), at(part.len, 0, y), at(part.len, 0.17, y), at(0, 0.17, y), [0, up, 0], ink);
            continue;
          }
          let holes: Rect[] = [];
          if (seg.kind === 'none') {
            holes = outside.holes.map((h) => ({ ...h, u0: h.u0 - seg.u0, u1: h.u1 - seg.u0 })).filter((h) => h.u1 > 0.02 && h.u0 < part.len - 0.02);
            // no facade in the model at all (a plain or rough one): an ordinary window, so the room has daylight
            if (!outside.holes.length && !outside.built && part.len > 1.6) holes = [{ u0: 0.4, u1: part.len - 0.4, v0: 0.9, v1: Math.min(2.5, ceil - 0.2) }];
          }
          const { wall, rim } = pierce(part.len, ceil, holes, [seg.u0 < 0.01 && goesOn(e, 0), seg.u1 > e.len - 0.01 && goesOn(e, 1)]), deep = Math.min(outside.gap, 0.35);
          for (const r of wall) solid.face(part, lo, r, 0, PAINT);
          for (const r of rim) {   // the sides of an opening, out to the real window
            const at = (u: number, v: number, w: number) => [part.ax - part.nz * u + part.nx * w, lo + v, part.az + part.nx * u + part.nz * w], upright = r.u0 === r.u1;
            solid.quad(at(r.u0, r.v0, 0), at(r.u1, r.v1, 0), at(r.u1, r.v1, deep), at(r.u0, r.v0, deep), upright ? [-part.nz, 0, part.nx] : [0, 1, 0], PAINT);
          }
          for (const r of wall) if (r.v0 < 0.01 && r.v1 > 0.12 && r.u1 - r.u0 > 0.15) solid.box(part, lo, r.u0, r.u1, 0.01, 0.1, -0.015, 0, SKIRT);
          if (!holes.length) solid.box(part, lo, 0, part.len, ceil - 0.17, ceil - 0.11, -0.012, 0, look.status, 0.2);   // a thin line in the colour of the unit's status
          if (look.let && seg.kind === 'party' && part.len > 1.4) this.furnish(solid, part, lo, roll, look.office, shopTypeOf(look.seed));
        }
      }
    }
    const e = longest!, turn = new THREE.Vector2(-e.nz, e.nx), c = bounds.getCenter(new THREE.Vector3());
    // the light panels: evenly over the room, measured along its walls
    const place = (x: number, z: number) => [(x - c.x) * turn.x + (z - c.z) * turn.y, -(x - c.x) * turn.y + (z - c.z) * turn.x], q = [Infinity, -Infinity, Infinity, -Infinity];
    for (const k of keys) for (const t of this.outline(k)?.tris ?? []) for (let i = 0; i < 6; i += 2) { const [a, b] = place(t[i], t[i + 1]); q[0] = Math.min(q[0], a); q[1] = Math.max(q[1], a); q[2] = Math.min(q[2], b); q[3] = Math.max(q[3], b); }
    const w = Math.max(1, q[1] - q[0]), d = Math.max(1, q[3] - q[2]);
    LAID.turn.value.copy(turn); LAID.head.value = head;
    LAID.grid.value.set(w / Math.max(1, Math.round(w / 2.9)), d / Math.max(1, Math.round(d / 2.3)));
    LAID.at.value.set(c.x + q[0] * turn.x - q[2] * turn.y, c.z + q[0] * turn.y + q[2] * turn.x);

    const group = new THREE.Group(), meshes: THREE.Mesh[] = [];
    const mesh = (p: Pieces, m: THREE.Material, order: number) => { const x = new THREE.Mesh(p.geometry(), m); x.renderOrder = order; x.receiveShadow = true; meshes.push(x); group.add(x); return x; };
    mesh(solid, paint, -2).castShadow = true;
    mesh(flat, (this.floor ??= floorAndCeiling()), -2).castShadow = true;
    if (!glass.empty) mesh(glass, (this.glass ??= pane()), 2).receiveShadow = false;
    group.name = 'ROOM';
    for (const m of meshes) { m.raycast = () => {}; m.userData.walkIgnore = true; m.matrixAutoUpdate = false; }
    return { group, box: bounds, dispose: () => { group.removeFromParent(); for (const m of meshes) m.geometry.dispose(); } };
  }
  /** The materials rooms are drawn with, besides the units' own. */
  materials(): THREE.Material[] { return [(this.floor ??= floorAndCeiling()), (this.glass ??= pane())]; }

  /** A shop front on the corridor: as the painted ones (three/indoors.ts), but real, with its door open. */
  private front(solid: Pieces, glass: Pieces, e: Edge, lo: number, high: number, ceil: number, look: RoomLook) {
    const f = frontOf(e.len), top = Math.min(high - 0.75, 2.75), bar = (u0: number, u1: number, v0: number, v1: number) => solid.box(e, lo, u0, u1, v0, v1, -0.05, 0.02, FRAME);
    const pan = (u0: number, u1: number, v0: number, v1: number) => glass.face(e, lo, { u0, u1, v0, v1 }, -0.02, WHITE);
    for (let b = 0; b <= f.bays; b++) { const u = b * f.bay; bar(Math.max(0, u - (b ? 0.03 : 0)), Math.min(e.len, u + (b === f.bays ? 0 : b ? 0.03 : 0.06)), 0, top); }
    bar(0, e.len, 2.16, FRONT.door + 0.03); bar(0, e.len, top - 0.05, top);
    for (let b = 0; b < f.bays; b++) {
      const u0 = b * f.bay + 0.03, u1 = (b + 1) * f.bay - 0.03, isDoor = f.door > u0 && f.door < u1;
      pan(u0, u1, FRONT.door + 0.03, top - 0.05);
      if (!isDoor) { bar(u0, u1, 0, 0.11); pan(u0, u1, 0.11, 2.16); continue; }
      // the door stands open into the room, on the side away from the middle of the wall
      const wide = u1 - u0 - 0.02, h = u0 + 0.01, leaf = (w0: number, w1: number, v0: number, v1: number, c = FRAME) => solid.box(e, lo, h, h + 0.04, v0, v1, -0.05 - w1, -0.05 - w0, c);
      leaf(0, 0.09, 0.01, 2.14); leaf(wide - 0.09, wide, 0.01, 2.14); leaf(0.09, wide - 0.09, 0.01, 0.12); leaf(0.09, wide - 0.09, 2.05, 2.14);
      solid.box(e, lo, h - 0.03, h + 0.07, 0.85, 1.5, -0.05 - wide + 0.12, -0.05 - wide + 0.15, STEEL);
      const side: Edge = { ax: e.ax - e.nz * (h + 0.02) - e.nx * 0.05, az: e.az + e.nx * (h + 0.02) - e.nz * 0.05, len: wide, nx: -e.nz, nz: e.nx };
      glass.face(side, lo, { u0: 0.09, u1: wide - 0.09, v0: 0.12, v1: 2.05 }, 0, WHITE);
    }
    // over the glass: the status strip and the blank sign board outside, plain wall inside
    solid.box(e, lo, 0, e.len, top, high, -0.03, 0.0, GREY);
    solid.face(e, lo, { u0: 0, u1: e.len, v0: top, v1: ceil }, -0.035, PAINT);
    solid.box(e, lo, 0, e.len, top + 0.02, top + 0.09, 0, 0.012, look.status, 0.45);
    solid.box(e, lo, 0.1, e.len - 0.1, top + 0.15, high - 0.09, 0, 0.03, BOARD, 0.3);
  }

  /** Along a wall with a neighbour behind it, 0.55 m deep at the most (the walk map keeps people off that strip). */
  private furnish(solid: Pieces, e: Edge, lo: number, roll: () => number, office: boolean, shop: ShopType | null = null) {
    const a = 0.5, b = e.len - 0.5, box = (u0: number, u1: number, v0: number, v1: number, w0: number, w1: number, c: THREE.Color) => solid.box(e, lo, u0, u1, v0, v1, -w1, -w0, c);
    const any = () => GOODS[Math.floor(roll() * GOODS.length)];
    const auto = office ? 3 + Math.floor(roll() * 2) : Math.floor(roll() * 3);
    // job 8 (demo): the shop type from the preview sheet picks the contents along the wall
    const kind = !shop ? auto
      : shop === 'hair' || shop === 'barber' ? 5
      : shop === 'menswear' || shop === 'womenswear' ? 1
      : shop === 'nails' || shop === 'beauty' ? 2 : auto;
    if (b - a < 0.6) return;
    if (kind === 0) {   // shelves with boxes
      const n = Math.max(1, Math.round((b - a) / 1.1)), w = (b - a) / n;
      box(a, b, 0.05, 2.32, 0.005, 0.02, PALE);
      for (let i = 0; i <= n; i++) box(a + i * w - 0.015, a + i * w + 0.015, 0, 2.34, 0.02, 0.36, PALE);
      for (const v of [0.1, 0.55, 1.0, 1.45, 1.9, 2.32]) box(a, b, v - 0.012, v + 0.012, 0.02, 0.36, PALE);
      for (let i = 0; i < n; i++) for (const v of [0.112, 0.562, 1.012, 1.462, 1.912]) {
        for (let u = a + i * w + 0.04; u < a + (i + 1) * w - 0.12;) { const s = Math.min(0.1 + 0.2 * roll(), a + (i + 1) * w - 0.03 - u); if (roll() > 0.16) box(u, u + s - 0.012, v, v + 0.13 + 0.24 * roll(), 0.05 + 0.08 * roll(), 0.33, any()); u += s; }
      }
    } else if (kind === 1) {   // clothes on two rails
      for (const v of [1.0, 2.1]) {
        box(a, b, v - 0.012, v + 0.012, 0.27, 0.294, STEEL);
        for (let u = a; u < b; u += 1.5) box(u, u + 0.02, 0, v, 0.27, 0.29, STEEL);
        for (let u = a + 0.08; u < b - 0.08;) { const run = Math.min(b - 0.08, u + 0.7 + 0.7 * roll()), c = any(), drop = 0.55 + 0.32 * roll(); for (; u < run; u += 0.055) box(u, u + 0.03, v - drop - 0.05 * roll(), v - 0.03, 0.08, 0.48, roll() > 0.75 ? any() : c); u += 0.18; }
      }
    } else if (kind === 2) {   // a counter with pictures over it
      box(a, b, 0, 0.06, 0.05, 0.4, DARK); box(a, b, 0.06, 0.86, 0.005, 0.45, WOOD); box(a - 0.01, b + 0.01, 0.86, 0.9, 0.005, 0.47, WHITE);
      for (let u = a + 0.3; u < b - 0.5; u += 0.9 + 0.8 * roll()) box(u, u + 0.12 + 0.2 * roll(), 0.9, 0.98 + 0.25 * roll(), 0.12, 0.32, any());
      for (let u = a + 0.15; u < b - 0.7; u += 1.25) { box(u, u + 0.8, 1.3, 2.05, 0.0, 0.025, DARK); box(u + 0.03, u + 0.77, 1.33, 2.02, 0.02, 0.03, any()); }
    } else if (kind === 3) {   // desks with screens
      for (let u = a; u + 1.4 <= b + 0.01; u += 1.62) {
        box(u, u + 1.4, 0.71, 0.74, 0.02, 0.54, PALE);
        for (const x of [u + 0.03, u + 1.33]) box(x, x + 0.04, 0, 0.71, 0.05, 0.5, STEEL);
        box(u + 0.42, u + 0.98, 0.86, 1.2, 0.13, 0.155, DARK); box(u + 0.66, u + 0.74, 0.74, 0.88, 0.12, 0.14, DARK); box(u + 0.48, u + 0.92, 0.74, 0.756, 0.3, 0.42, DARK);
        box(u + 0.46, u + 0.94, 0.42, 0.48, 0.12, 0.54, GOODS[2]);   // the chair, pushed under
      }
    } else if (kind === 5) {   // hair / barber: mirror stations — tall mirror, shelf, pedestal chair
      const MIRROR = rgb(0.72, 0.82, 0.9);
      for (let u = a + 0.15; u < b - 1.0; u += 1.45) {
        box(u, u + 0.85, 0.95, 2.25, 0.0, 0.03, DARK); box(u + 0.03, u + 0.82, 0.99, 2.21, 0.015, 0.03, MIRROR);
        box(u + 0.05, u + 0.8, 0.78, 0.82, 0.0, 0.24, WHITE);
        box(u + 0.28, u + 0.62, 0.4, 0.44, 0.42, 0.86, DARK); box(u + 0.44, u + 0.46, 0.44, 0.9, 0.62, 0.66, STEEL);
        box(u + 0.24, u + 0.66, 0.9, 0.96, 0.55, 0.9, DARK);
        if (shop === 'barber') box(u + 0.06, u + 0.26, 0.82, 1.05, 0.02, 0.28, WHITE);   // basin
      }
    } else {   // a low cabinet and boards on the wall
      const n = Math.max(1, Math.round((b - a) / 0.9)), w = (b - a) / n;
      for (let i = 0; i < n; i++) box(a + i * w, a + (i + 1) * w - 0.012, 0.04, 0.76, 0.005, 0.42, WHITE);
      box(a, b, 0.76, 0.79, 0.005, 0.44, WOOD);
      for (let u = a + 0.2; u < b - 0.9; u += 1.7) { box(u, u + 1.1, 1.2, 1.95, 0.0, 0.025, DARK); box(u + 0.03, u + 1.07, 1.23, 1.92, 0.02, 0.03, roll() > 0.5 ? BOARD : any()); }
    }
  }
}
