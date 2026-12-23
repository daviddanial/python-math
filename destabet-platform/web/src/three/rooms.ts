import * as THREE from 'three';
import { addPatch } from './gpu';
import { CREAM, FRONT, STORE, frontOf, shared, storeDoor } from './indoors';
import { receiveAir } from './light';

/**
 * Units you can go into (Walk inside).
 *
 * The model has a closed box for every unit. For the one unit a person stands in front of or in, that box makes way for a
 * real room made here from the box's own outline: a glass front with an open door on the corridor, party walls, floor,
 * ceiling with lights, and holes where the building really has glass, so one looks out of the real windows at the gallery
 * and the city. Nothing is downloaded for it.
 *
 * What stands in it comes from three/shops.ts (a hair salon, a bank ...), a download of its own that starts with a walk:
 * this file only hands over the empty room (Space) and draws what comes back (Filled). A closed shop has no goods at all.
 *
 * Works from the geometry alone, so units merged, hidden or drawn in the map editor work the same way. A shop on two
 * floors (its pieces lie one over the other) is two rooms, with the shop's own stair from the model going up between them.
 */

/** Where to stand: outside at the street or gallery door, outside at the corridor door, or inside. */
export type Side = 'front' | 'corridor' | 'in';
/** The middle of a door on the unit's wall; n points out of the unit; `half` = half its width. 'stair': where the shop's own stair begins or ends. */
export interface Door { side: 'front' | 'corridor' | 'stair'; x: number; y: number; z: number; nx: number; nz: number; half: number }
/** A stair from one floor to another: the way up along it, from a step before its foot to a step after its head. `unit`: a shop's own. */
export interface Stair { id: string; from: string; to: string; unit: string | null; path: THREE.Vector3[] }
/** Something solid to be a room: a unit's box in the model, or a room drawn in the map editor. `doors`: near these the building
 *  has real ones; `keep`: what stands in it already (x from, z from, x to, z to); `stairs`: the unit's own; `fronts`: pieces a
 *  drawn room stands in the place of, whose shop fronts are its own now. */
export interface Solid { key: string; floorKey: string; geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; doors?: THREE.Vector3[]; keep?: number[][]; stairs?: Stair[]; fronts?: string[] }

/** Floor, walls and lights of a room. `size`: of one tile, stripe or board (m), `tilt`: its angle to the walls (degrees). */
export interface Style { wall: string; low?: string; floor: 'boards' | 'tiles' | 'stripes' | 'checks' | 'carpet'; a: string; b: string; size: number; tilt?: number; gloss: number; round?: boolean; slats?: boolean }
/** An empty room, for the one who fills it. A shop on two floors is filled floor by floor: `level` 0 and 1 of `levels` 2. */
export interface Space {
  level: number; levels: number;
  keep: number[][];                 // columns and the shop's stair: x from, z from, x to, z to
  lo: number; ceil: number;         // the floor's level, the ceiling's height over it
  tris: number[][]; box: THREE.Box3; turn: THREE.Vector2;   // the floor (x, z of three corners); the way its longest wall runs
  doors: Door[];                    // the floor behind them stays free
  walls: Edge[];                    // straight walls without windows, longest first
  shows: Edge[];                    // behind the shop windows, beside the doors
  seed: string;
}
export interface Filled {
  goods: THREE.BufferGeometry; patches: THREE.BufferGeometry; panes: THREE.BufferGeometry | null;   // things, the dark under them, their glass
  mirror: { wall: Edge; out: number; at: THREE.Vector4[]; soft: number } | null;   // mirrors on a wall, `out` m in front of it: middle (along, up) and half sizes; soft: round corners
  solid(x: number, z: number): boolean;   // something stands here: a walk goes round it
}
export interface Fit { style: Style; fill(space: Space): Filled }
/** Is something in the way here? y: the height of the floor one is on. */
export type SolidAt = (x: number, z: number, y: number) => boolean;
export interface RoomLook { status: THREE.Color; seed: string; fit: Fit | null; street?: THREE.Mesh[] }   // no fit: an empty room; street: the building's own shop window before it, shown as clean glass

/** A wall seen from outside: `u` runs from (ax, az) along (-nz, nx), n points out. */
export interface Edge { ax: number; az: number; len: number; nx: number; nz: number }
interface Outline { edges: Edge[]; tris: number[][]; lo: number; hi: number; box: THREE.Box3 }
interface Rect { u0: number; u1: number; v0: number; v1: number }
/** Openings side by side as stretches of the wall: panes with a bar or a narrow pier between them count as one. */
const runs = (holes: Rect[]) => [...holes].sort((a, b) => a.u0 - b.u0).reduce<[number, number][]>((out, { u0, u1 }) => { const last = out[out.length - 1]; if (last && u0 - last[1] < 0.45) last[1] = Math.max(last[1], u1); else out.push([u0, u1]); return out; }, []);

const HEAD = 3.0;       // the ceiling (m over the floor), lower in a lower unit
const OUT = 2.5;        // how far from a unit's wall the building's glass may stand (the tower's glass is a little off its units)

/** The outline of a unit's floor: one edge per straight wall, and the floor's triangles (x, z of three corners). */
function outlineOf({ geometry: g, matrix }: Solid): Outline {
  const P = g.getAttribute('position'), I = g.index, n = I ? I.count : P.count, v = Array.from({ length: P.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(P, i).applyMatrix4(matrix));
  const box = new THREE.Box3().setFromPoints(v), lo = box.min.y, tris: number[][] = [], corners: THREE.Vector3[] = [];
  // models have corners a few millimetres apart where there is one: those count as the same
  const corner = (p: THREE.Vector3) => { const i = corners.findIndex((q) => Math.hypot(q.x - p.x, q.z - p.z) < 0.02); return i < 0 ? corners.push(p) - 1 : i; };
  const once = new Map<string, { a: THREE.Vector3; b: THREE.Vector3; n: number }>();
  for (let i = 0; i + 2 < n; i += 3) {
    const t = [0, 1, 2].map((k) => v[I ? I.getX(i + k) : i + k]);
    if (t.some((p) => p.y - lo > 0.03)) continue;
    if (Math.abs((t[1].x - t[0].x) * (t[2].z - t[0].z) - (t[2].x - t[0].x) * (t[1].z - t[0].z)) > 1e-5) tris.push(t.flatMap((p) => [p.x, p.z]));
    const c = t.map(corner);
    if (c[0] === c[1] || c[1] === c[2] || c[2] === c[0]) continue;
    for (let k = 0; k < 3; k++) {
      const a = c[k], b = c[(k + 1) % 3], key = a < b ? `${a}|${b}` : `${b}|${a}`, e = once.get(key);
      if (e) e.n++; else once.set(key, { a: corners[a], b: corners[b], n: 1 });
    }
  }
  const edges: Edge[] = [], on = (x: number, z: number) => tris.some((t) => inTri(t, x, z));
  for (const { a, b, n: count } of once.values()) {
    if (count !== 1) continue;   // inside the floor
    const len = Math.hypot(b.x - a.x, b.z - a.z), x = (a.x + b.x) / 2, z = (a.z + b.z) / 2;
    let nx = (b.z - a.z) / len, nz = (a.x - b.x) / len;
    for (const off of [0.03, 0.08]) {   // away from the floor
      const here = on(x + nx * off, z + nz * off), there = on(x - nx * off, z - nz * off);
      if (here === there) continue;
      if (here) { nx = -nx; nz = -nz; }
      break;
    }
    const s = (b.x - a.x) * -nz + (b.z - a.z) * nx > 0 ? a : b;
    edges.push({ ax: s.x, az: s.z, len, nx, nz });
  }
  // a straight wall in several pieces is one wall, and a curved one is made of straight pieces that stay within 2.5 cm of it
  const via = new Map<Edge, number[][]>(edges.map((e) => [e, []])), end = (e: Edge) => [e.ax - e.nz * e.len, e.az + e.nx * e.len];
  for (let again = true; again;) {
    again = false;
    for (const e of edges) {
      const [x, z] = end(e), f = edges.find((g) => g !== e && Math.hypot(g.ax - x, g.az - z) < 0.005);
      if (!f || e.nx * f.nx + e.nz * f.nz < 0.98) continue;
      const [x1, z1] = end(f), len = Math.hypot(x1 - e.ax, z1 - e.az), nx = (z1 - e.az) / len, nz = (e.ax - x1) / len, through = [...via.get(e)!, [x, z], ...via.get(f)!];
      if (through.some(([p, q]) => Math.abs((p - e.ax) * nx + (q - e.az) * nz) > 0.025)) continue;
      Object.assign(e, { len, nx, nz }); via.set(e, through); edges.splice(edges.indexOf(f), 1); again = true;
      break;
    }
  }
  return { edges, tris, lo, hi: box.max.y, box };
}

const inTri = (t: number[], x: number, z: number) => {
  const s = (a: number, b: number) => (t[b] - t[a]) * (z - t[a + 1]) - (t[b + 1] - t[a + 1]) * (x - t[a]), p = s(0, 2), q = s(2, 4), r = s(4, 0);
  return (p >= 0 && q >= 0 && r >= 0) || (p <= 0 && q <= 0 && r <= 0);
};

/** What is left of a flat triangle (x, z of three corners) without some upright shafts (x from, z from, x to, z to). */
function cutOut(t: number[], wells: number[][]): number[][] {
  const clip = (p: number[][], k: 0 | 1, at: number, keep: 1 | -1) => {
    const out: number[][] = [];
    p.forEach((a, i) => {
      const b = p[(i + 1) % p.length], ia = (a[k] - at) * keep >= 0, ib = (b[k] - at) * keep >= 0;
      if (ia) out.push(a);
      if (ia !== ib) { const s = (at - a[k]) / (b[k] - a[k]); out.push([a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s]); }
    });
    return out;
  };
  return wells.reduce<number[][]>((list, [x0, z0, x1, z1]) => list.flatMap((q) => {
    const p = [[q[0], q[1]], [q[2], q[3]], [q[4], q[5]]], mid = clip(clip(p, 0, x0, 1), 0, x1, -1);
    if (mid.length < 3 || clip(clip(mid, 1, z0, 1), 1, z1, -1).length < 3) return [q];
    return [clip(p, 0, x0, -1), clip(p, 0, x1, 1), clip(mid, 1, z0, -1), clip(mid, 1, z1, 1)].flatMap((r) => r.slice(2).map((c, i) => [...r[0], ...r[i + 1], ...c]));
  }), [t]);
}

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

/** Triangles with colours: the walls, fronts and bars of a room. The front of each is the side its normal n points to. */
class Pieces {
  private p: number[] = []; private n: number[] = []; private c: number[] = []; private g: number[] = [];
  quad(a: number[], b: number[], c: number[], d: number[], n: number[], color: THREE.Color, glow = 0) {
    const side = (b[1] - a[1]) * (c[2] - a[2]) * n[0] - (b[2] - a[2]) * (c[1] - a[1]) * n[0] + ((b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2])) * n[1] + ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) * n[2];
    for (const q of side < 0 ? [a, c, b, a, d, c] : [a, b, c, a, c, d]) { this.p.push(q[0], q[1], q[2]); this.n.push(n[0], n[1], n[2]); this.c.push(Math.sqrt(color.r), Math.sqrt(color.g), Math.sqrt(color.b), 1); this.g.push(0, glow / 2, 0, 0); }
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
    g.setAttribute('tone', new THREE.Float32BufferAttribute(this.c, 4));
    g.setAttribute('sheen', new THREE.Float32BufferAttribute(this.g, 4));
    return g;
  }
}

const rgb = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b);
const SKIRT = rgb(0.30, 0.29, 0.28), FRAME = rgb(...CREAM), STEEL = rgb(0.6, 0.6, 0.6), BOARD = rgb(0.88, 0.88, 0.86), ABOVE = rgb(...CREAM).multiplyScalar(0.8);
const PLAIN: Style = { wall: '#e7e6e2', floor: 'boards', a: '#b6a48e', b: '#8d7a64', size: 0.17, gloss: 0.3 };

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

const below = (floorKey: string) => /^b\d+$/i.test(floorKey);   // under the street: stores
const FLOORS = ['boards', 'tiles', 'stripes', 'checks', 'carpet'];
/** The open room, read by all its surfaces: where its ceiling lights hang, what its floor is, and the mirrors on its wall. */
const LAID = {
  uRoomAt: { value: new THREE.Vector2() }, uRoomTurn: { value: new THREE.Vector2(1, 0) }, uRoomGrid: { value: new THREE.Vector2(3, 3) }, uRoomHead: { value: HEAD }, uRoomLo: { value: 0 }, uRoomUp: { value: 1e5 }, uRoomRound: { value: 0 }, uRoomSlats: { value: 0 },
  uFloorKind: { value: 0 }, uFloorA: { value: new THREE.Color() }, uFloorB: { value: new THREE.Color() }, uFloorSize: { value: 1 }, uFloorTilt: { value: new THREE.Vector2(1, 0) }, uFloorGloss: { value: 0 },
  uFlip: { value: new THREE.Matrix4() }, uGlassLo: { value: 0 }, uGlassAt: { value: new THREE.Vector4() }, uGlass: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) }, uGlasses: { value: 0 }, uGlassSoft: { value: 0 },
};
/** The room's light for its surfaces. In the mirrors (MIRRORED) everything is worked out as if one stood behind the glass. */
const ROOM_LIGHT = `
  #define ROOM_BRIGHT mix(1.3, 2.0, uVisitNight)   /* a shop is lit better than the corridor, by night most of all */
  uniform vec2 uRoomAt, uRoomTurn, uRoomGrid; uniform float uRoomHead, uRoomLo, uRoomUp, uRoomRound; uniform vec3 uFloorA;
  float roomLo(float y) { return uRoomLo + uRoomUp * floor(max(y + 0.2 - uRoomLo, 0.0) / uRoomUp); }   /* the floor of the storey this is on */
  #ifdef MIRRORED
    vec3 roomEye() { return (uFlip * vec4(cameraPosition, 1.0)).xyz; }
    vec3 roomWay(vec3 v) { return mat3(uFlip) * v; }
  #else
    vec3 roomEye() { return cameraPosition; }
    vec3 roomWay(vec3 v) { return v; }
  #endif
  vec2 roomPlace(vec2 p) { p -= uRoomAt; return vec2(dot(p, uRoomTurn), dot(p, vec2(-uRoomTurn.y, uRoomTurn.x))); }
  /* the ceiling lights: 1 on a light; soft: how blurred they are seen (m) */
  float roomLights(vec2 q, float soft) {
    vec2 c = (fract(q / uRoomGrid) - 0.5) * uRoomGrid;
    if (uRoomRound > 0.5) {   // four round lamps where a panel would be
      float r = length(abs(c) - uRoomGrid * 0.25);
      return (1.0 - smoothstep(0.10 - min(soft, 0.10), 0.10 + soft, r)) * 0.10 / (0.10 + soft);
    }
    vec2 d = 1.0 - smoothstep(vec2(-soft), vec2(soft), abs(c) - vec2(0.6, 0.15));
    return d.x * d.y;
  }
  /* what a shiny thing at p shows in the direction r: the lit ceiling, the walls, the floor */
  vec3 roomSeen(vec3 p, vec3 r, float soft) {
    float away = max(roomLo(p.y) + uRoomHead - p.y, 0.0) / max(r.y, 0.05), side = 0.5 + 0.5 * sin(atan(r.z, r.x) * 3.0 + 1.0);
    vec3 over = vec3(0.40 + 2.4 * roomLights(roomPlace(p.xz + r.xz * away), 0.02 + away * soft)), wall = vec3(mix(0.20, 0.66, side * side));
    return visitLamp() * mix(mix(uFloorA * 0.3, wall, smoothstep(-0.4, 0.0, r.y)), over, smoothstep(0.02, 0.3, r.y));
  }
  /* tops are lighter than undersides, and walls at an angle differ a little: that is what shows a shape indoors */
  float roomShape(vec3 n) { vec2 t = vec2(dot(n.xz, uRoomTurn), dot(n.xz, vec2(-uRoomTurn.y, uRoomTurn.x))); return mix(0.80, 1.22, 0.5 + 0.5 * n.y) * (1.0 + 0.08 * t.x) * (1.0 - 0.10 * abs(t.y)); }`;

/** The same surface as seen in the room's mirrors: drawn a second time, turned over at the mirrors' wall, and kept only
 *  where one looks at it through a mirror. This is drawn before everything else; then the mirrors' own glass (`seal`)
 *  hides from all that comes later what really is behind it. */
function mirrored(m: THREE.Material) {
  addPatch(m, 'mirrored', (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 uFlip;')
      .replace(/(vVisitN = [^;]*;)/, '$1\nvVisitP = (uFlip * vec4(vVisitP, 1.0)).xyz; vVisitN = mat3(uFlip) * vVisitN;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      #define MIRRORED
      uniform mat4 uFlip; uniform vec4 uGlassAt, uGlass[8]; uniform float uGlassSoft, uGlassLo; uniform int uGlasses;`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      vec3 there = (uFlip * vec4(vVisitP, 1.0)).xyz;
      float eyeOff = dot(cameraPosition.xz - uGlassAt.xy, uGlassAt.zw), off = dot(there.xz - uGlassAt.xy, uGlassAt.zw);
      if (eyeOff < 0.01 || off > 0.0) discard;
      vec3 on = mix(cameraPosition, there, eyeOff / (eyeOff - off));   // where the look meets the glass
      vec2 at = vec2(dot(on.xz - uGlassAt.xy, vec2(uGlassAt.w, -uGlassAt.z)), on.y - uGlassLo);
      float out_ = 1.0;
      for (int i = 0; i < 8; i++) if (i < uGlasses) { float k = min(uGlassSoft, min(uGlass[i].z, uGlass[i].w)); vec2 d = max(abs(at - uGlass[i].xy) - uGlass[i].zw + k, 0.0); out_ = min(out_, length(d) - k); }
      if (out_ > 0.0) discard;`);
  });
  return m;
}

/** The mirrors themselves: first what shows where the room behind the glass has none (its windows): the sky; last only their depth. */
function seal(sky: boolean) {
  if (!sky) return new THREE.MeshBasicMaterial({ name: 'ROOM_MIRROR', colorWrite: false, depthFunc: THREE.AlwaysDepth });
  const m = new THREE.MeshBasicMaterial({ name: 'ROOM_MIRROR', toneMapped: false, depthWrite: false });
  addPatch(m, 'sky', (s) => {
    shared(s, 'normal'); s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(vec3(0.72, 0.80, 0.90), vec3(0.012, 0.016, 0.035), uVisitNight);');
  });
  return m;
}
/** Boards with round corners on a wall, `out` in front of it: the shape of the mirrors. */
function plates(e: Edge, lo: number, out: number, at: THREE.Vector4[], soft: number) {
  const p: number[] = [], n: number[] = [];
  for (const g of at) {
    const r = Math.min(soft, g.z, g.w), steps = r > 0 ? 8 : 0, ring: number[][] = [];
    for (const [sx, sy, q] of [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]]) for (let k = 0; k <= steps; k++) { const t = (q + (steps ? k / steps : 0)) * Math.PI / 2; ring.push([g.x + sx * (g.z - r) + Math.cos(t) * r, g.y + sy * (g.w - r) + Math.sin(t) * r]); }
    const put = (u: number, v: number) => { p.push(e.ax - e.nz * u - e.nx * out, lo + v, e.az + e.nx * u - e.nz * out); n.push(-e.nx, 0, -e.nz); };
    ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length]; put(g.x, g.y); put(a[0], a[1]); put(b[0], b[1]); });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  return g;
}

/** The surface of walls and goods: light like the room's, and a shine that shows the ceiling lights, so chrome, glass
 *  bottles and leather read as such. Its corners bring colour (tone: the root of it) and sheen (gloss, glow). */
function surface() {
  const m = new THREE.MeshLambertMaterial({ name: 'ROOM_GOODS', side: THREE.DoubleSide });
  addPatch(m, 'goods', (s) => {
    Object.assign(s.uniforms, LAID);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 tone, sheen; varying vec3 vTone; varying vec2 vSheen;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTone = tone.rgb * tone.rgb; vSheen = sheen.xy;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vTone; varying vec2 vSheen;${ROOM_LIGHT}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = vTone;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        vec3 look = normalize(vVisitP - roomEye()), wn = roomWay(normalize((vec4(normal, 0.0) * viewMatrix).xyz));
        float shine = vSheen.x * vSheen.x, edge = pow(1.0 - clamp(-dot(look, wn), 0.0, 1.0), 5.0);
        float metal = smoothstep(0.55, 0.8, vSheen.x), mirror = shine * 0.85 + (1.0 - shine) * edge * min(1.0, vSheen.x * 2.2);
        totalEmissiveRadiance += roomSeen(vVisitP, reflect(look, wn), mix(0.30, 0.04, vSheen.x)) * mirror * mix(vec3(1.0), vTone, metal) + vTone * vSheen.y * 2.0 + visitLamp() * 0.022 * (1.0 - metal);   // even cloth has a faint sheen
        diffuseColor.rgb *= (1.0 - mirror) * mix(1.0, 0.25, metal) * (1.0 - vSheen.y);`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        reflectedLight.indirectDiffuse *= ROOM_BRIGHT * roomShape(wn) * mix(0.72, 1.0, smoothstep(0.0, 0.45, vVisitP.y - roomLo(vVisitP.y)));`);
    shared(s);   // last: what is put in later comes before, and ROOM_LIGHT needs it
  });
  receiveAir(m);
  return m;
}
/** Floor and ceiling: boards, tiles, stripes, checks or carpet underfoot, polished or not, and the lights overhead. */
function floorAndCeiling() {
  const m = new THREE.MeshLambertMaterial({ name: 'ROOM_FLOOR', color: '#ffffff', side: THREE.DoubleSide });
  addPatch(m, 'room', (s) => {
    Object.assign(s.uniforms, LAID);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${ROOM_LIGHT}
      uniform vec3 uFloorB; uniform vec2 uFloorTilt; uniform float uFloorKind, uFloorSize, uFloorGloss, uRoomSlats;
      float roomHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      float roomBand(float x, float px) { return smoothstep(0.5 - px, 0.5 + px, abs(fract(x * 0.5) * 2.0 - 1.0)); }   /* every other one; softer far away */
      float roomGap(vec2 at, vec2 size, vec2 px) {   /* the joints between tiles or boards */
        vec2 e = min(at, size - at);
        return (1.0 - smoothstep(0.0012, 0.0024 + max(px.x, px.y), min(e.x, e.y))) * (1.0 - smoothstep(0.02, 0.09, max(px.x, px.y)));
      }`).replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      vec2 q = roomPlace(vVisitP.xz), px = fwidth(q) * 0.75 + 0.001; vec3 lamp = visitLamp();
      if (vVisitP.y > cameraPosition.y) {
        float slat = uRoomSlats * (1.0 - smoothstep(0.08 - px.x, 0.08 + px.x, abs(fract(q.x / 0.55) - 0.5) * 0.55));
        diffuseColor.rgb = mix(vec3(0.82, 0.82, 0.80), vec3(0.025), slat);
        totalEmissiveRadiance += lamp * (roomLights(q, 0.012 + max(px.x, px.y)) * mix(1.35, 1.5, uVisitNight) + mix(0.24, 0.14, uVisitNight) * (1.0 - slat));
      } else {
        vec2 f = vec2(dot(q, uFloorTilt), dot(q, vec2(-uFloorTilt.y, uFloorTilt.x))), fx = fwidth(f) * 0.75 + 0.001; float S = uFloorSize;
        if (uFloorKind < 0.5) {
          float row = floor(f.y / S), L = S * 7.2, x = f.x + L * fract(row * 0.618), tone = roomHash(vec2(row, floor(x / L)));
          float gap = roomGap(vec2(fract(x / L) * L, fract(f.y / S) * S), vec2(L, S), fx);
          diffuseColor.rgb = mix(uFloorA, uFloorB, 0.55 * tone * (1.0 - smoothstep(0.06, 0.2, max(fx.x, fx.y)))) * (1.0 - 0.35 * gap);
        } else if (uFloorKind < 1.5) {
          vec2 t = f / S; float tone = roomHash(floor(t)), vein = sin(f.x * 2.1 + 1.7 * sin(f.y * 1.3 + tone * 9.0) + tone * 20.0) * sin(f.y * 2.7 + 1.3 * sin(f.x * 1.9));
          diffuseColor.rgb = mix(uFloorA * (0.95 + 0.07 * tone + 0.03 * vein), uFloorB, roomGap(fract(t) * S, vec2(S), fx) * 0.8);
        } else if (uFloorKind < 2.5) diffuseColor.rgb = mix(uFloorB, uFloorA, roomBand(f.x / S, fx.x / S));
        else if (uFloorKind < 3.5) {
          vec2 t = f / S; float a = roomBand(t.x + 0.5, fx.x / S), b = roomBand(t.y + 0.5, fx.y / S);
          diffuseColor.rgb = mix(uFloorA, uFloorB, a * (1.0 - b) + b * (1.0 - a)) * (1.0 - 0.3 * roomGap(fract(t) * S, vec2(S), fx));
        } else {
          vec2 t = f / S; float pile = roomHash(floor(f / 0.012)) - 0.5;
          diffuseColor.rgb = mix(uFloorA, uFloorB, step(0.5, roomHash(floor(t))) * 0.7) * (1.0 + 0.22 * pile * (1.0 - smoothstep(0.004, 0.02, max(fx.x, fx.y))));
        }
        vec3 r = reflect(normalize(vVisitP - roomEye()), vec3(0.0, 1.0, 0.0));
        float mirror = uFloorGloss * (0.09 + 0.91 * pow(1.0 - r.y, 4.5));
        totalEmissiveRadiance += roomSeen(vVisitP, r, mix(0.035, 0.012, uFloorGloss)) * mirror;
        diffuseColor.rgb *= 1.0 - mirror * 0.6;
      }`);
    shared(s);
  });
  receiveAir(m);
  return m;
}
/** Where things touch the floor it is a little darker. */
const contact = () => new THREE.MeshBasicMaterial({ name: 'ROOM_CONTACT', vertexColors: true, transparent: true, depthWrite: false, toneMapped: false });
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

/** `more` puts the things in the next storey, if there is one that still waits for them. */
export interface Room { group: THREE.Group; box: THREE.Box3; solid: SolidAt | null; more(): boolean; dispose(): void }
/** One storey of an open unit. */
interface Level { lo: number; ceil: number; tris: number[][]; box: THREE.Box3; walls: Edge[]; shows: Edge[]; doors: Door[]; steps: Door[]; keep: number[][] }
/** The shaft a shop's stair goes up in: the part of its floor that is kept free for it. */
function shaft(t: Stair, keep: number[][]) {
  const n = t.path.length, x = (t.path[1].x + t.path[n - 2].x) / 2, z = (t.path[1].z + t.path[n - 2].z) / 2;
  return keep.find((k) => x > k[0] && x < k[2] && z > k[1] && z < k[3]) ?? null;
}

export class Rooms {
  private outlines = new Map<string, Outline>();
  private made: { surface: THREE.Material; floor: THREE.Material; glass: THREE.Material; contact: THREE.Material; mirrors: Map<THREE.Material, THREE.Material>; sky: THREE.Material; seal: THREE.Material } | null = null;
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
  /** Where the building has real doors for a piece. */
  doorsAt(key: string) { return this.solids.get(key)?.doors ?? []; }
  /** The pieces whose shop fronts belong to this one: itself, and what a drawn room stands in the place of. */
  frontsOf(key: string) { return [key, ...(this.solids.get(key)?.fronts ?? [])]; }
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

  /** The pieces a drawn outline (x, z) lies on: how much of each it covers (0 to 1), and how much of the drawing that is.
   *  Counted in spots at least 25 cm apart. */
  under(floorKey: string, line: [number, number][]) {
    const inside = (x: number, z: number) => line.reduce((c, [ax, az], i) => {
      const [bx, bz] = line[(i + 1) % line.length];
      return (az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax ? !c : c;
    }, false);
    const reach = new THREE.Box3().setFromPoints(line.map(([x, z]) => new THREE.Vector3(x, 0, z))), out: { key: string; share: number; of: number }[] = [];
    const size = Math.abs(line.reduce((a, [x, z], i) => { const [nx, nz] = line[(i + 1) % line.length]; return a + x * nz - nx * z; }, 0)) / 2;
    for (const [key, s] of this.solids) {
      if (s.floorKey !== floorKey) continue;
      const { box: b, tris } = this.outline(key)!;
      if (b.max.x < reach.min.x || b.min.x > reach.max.x || b.max.z < reach.min.z || b.min.z > reach.max.z) continue;
      const step = Math.max(0.25, Math.sqrt(((b.max.x - b.min.x) * (b.max.z - b.min.z)) / 1500));
      let all = 0, both = 0;
      for (let x = b.min.x + step / 2; x < b.max.x; x += step) for (let z = b.min.z + step / 2; z < b.max.z; z += step) {
        if (!tris.some((t) => inTri(t, x, z))) continue;
        all++;
        if (inside(x, z)) both++;
      }
      if (both) out.push({ key, share: both / all, of: Math.min(1, (both * step * step) / size) });
    }
    return out;
  }

  private fronts = new WeakMap<Edge, boolean>();
  private onCorridor(e: Edge, lo: number) {
    let is = this.fronts.get(e);
    if (is === undefined) {
      const spot = (k: number) => this.corridor.at(e.ax - e.nz * e.len * k + e.nx * 0.45, lo, e.az + e.nx * e.len * k + e.nz * 0.45);
      is = e.len > 0.9 && (spot(0.5) || spot(0.2) || spot(0.8)) && this.holes(e, lo, HEAD, 0.6).cover < 0.4;   // a real shop front stands there already: that one counts
      this.fronts.set(e, is);
    }
    return is;
  }

  /** The doors of a unit's piece: the real one in its street or gallery front, and one in every corridor front. */
  doors(key: string): Door[] {
    const s = this.solids.get(key), o = this.outline(key), out: Door[] = [];
    if (!s || !o) return out;
    for (const h of s.doors ?? []) {   // where the handles are; the wall nearest to them
      let best: { e: Edge; u: number; d: number } | null = null;
      for (const e of o.edges) {
        const u = -e.nz * (h.x - e.ax) + e.nx * (h.z - e.az), w = e.nx * (h.x - e.ax) + e.nz * (h.z - e.az), d = Math.abs(w) + Math.max(0, -u, u - e.len) * 2;
        if (w > -0.3 && (!best || d < best.d)) best = { e, u: THREE.MathUtils.clamp(u, 0, e.len), d };
      }
      if (!best || best.d >= 2) continue;
      const x = best.e.ax - best.e.nz * best.u, z = best.e.az + best.e.nx * best.u;
      if (!out.some((d) => Math.hypot(d.x - x, d.z - z) < 1)) out.push({ side: 'front', x, y: o.lo, z, nx: best.e.nx, nz: best.e.nz, half: 0.7 });
    }
    for (const e of [...o.edges].sort((a, b) => b.len - a.len)) {
      if (!this.onCorridor(e, o.lo)) continue;
      const f = frontOf(e.len), u = f.door;
      const x = e.ax - e.nz * u, z = e.az + e.nx * u;
      if (u > 0 && this.corridor.at(x + e.nx * 0.7, o.lo, z + e.nz * 0.7)) out.push({ side: 'corridor', x, y: o.lo, z, nx: e.nx, nz: e.nz, half: below(s.floorKey) ? storeDoor(e.len).half : Math.min(0.7, f.bay / 2) });
    }
    return out;
  }

  /** For the walk map of a floor (three/Walk.tsx): where the units are, the ways into them and the ways through merged
   *  ones. `together` gives the unit a piece belongs to (null = off the map). */
  ways(floorKey: string, together: (key: string) => string | null) {
    const doors: (Door & { unit: string; own?: boolean })[] = [], units: { unit: string; tris: number[][] }[] = [];
    for (const [k, s] of this.solids) {
      const unit = s.floorKey === floorKey ? together(k) : null;
      if (unit === null) continue;
      const o = this.outline(k)!, own = new Set(this.keys().filter((p) => p !== k && together(p) === unit));
      units.push({ unit, tris: o.tris });
      doors.push(...this.doors(k).map((d) => ({ ...d, unit })));
      if (own.size) for (const e of o.edges) for (const seg of this.beside(e, floorKey, new Set([k]), own)) {
        const u = (seg.u0 + seg.u1) / 2, half = (seg.u1 - seg.u0) / 2;
        if (seg.kind === 'own' && half > 0.5) doors.push({ unit, own: true, side: 'corridor', x: e.ax - e.nz * u, y: o.lo, z: e.az + e.nx * u, nx: e.nx, nz: e.nz, half: half - 0.3 });
      }
    }
    return { units, doors };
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

  /** The building's outside at the height of a floor, found once per floor: x, y, z of three corners and "glass". */
  private skin(lo: number) {
    const key = Math.round(lo * 10);
    let s = this.skins.get(key);
    if (!s) {
      const out: number[] = [], b = new THREE.Box3(), v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
      for (const { mesh, glass } of this.facade) {
        const g = mesh.geometry, P = g.getAttribute('position'), I = g.index;
        if (!g.boundingBox) g.computeBoundingBox();
        b.copy(g.boundingBox!).applyMatrix4(mesh.matrixWorld);
        if (b.max.y < lo || b.min.y > lo + HEAD) continue;
        for (let i = 0, n = I ? I.count : P.count; i + 2 < n; i += 3) {
          for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(P, I ? I.getX(i + k) : i + k).applyMatrix4(mesh.matrixWorld);
          if (Math.max(v[0].y, v[1].y, v[2].y) < lo + 0.05 || Math.min(v[0].y, v[1].y, v[2].y) > lo + HEAD - 0.05) continue;
          for (const q of v) out.push(q.x, q.y, q.z);
          out.push(glass ? 1 : 0);
        }
      }
      this.skins.set(key, (s = new Float32Array(out)));
    }
    return s;
  }
  private skins = new Map<number, Float32Array>();
  private seen = new WeakMap<Edge, Map<number, { holes: Rect[]; cover: number; gap: number; built: boolean }>>();
  /** Where the building has glass in front of a wall, as holes in it; `cover` = the share of its length with glass. */
  private holes(e: Edge, lo: number, high: number, reach = OUT) {
    const known = this.seen.get(e)?.get(reach);
    if (known) return known;
    const holes: Rect[] = [], T = this.skin(lo), u = [0, 0, 0], v = [0, 0, 0], w = [0, 0, 0];
    let gap = reach, built = false;
    for (let i = 0; i < T.length; i += 10) {
      for (let k = 0; k < 3; k++) { const x = T[i + k * 3] - e.ax, z = T[i + k * 3 + 2] - e.az; u[k] = e.nx * z - e.nz * x; w[k] = e.nx * x + e.nz * z; v[k] = T[i + k * 3 + 1] - lo; }
      const u0 = Math.min(u[0], u[1], u[2]), u1 = Math.max(u[0], u[1], u[2]);
      if (u1 < 0.02 || u0 > e.len - 0.02) continue;
      const near = Math.min(w[0], w[1], w[2]);
      if (near < -0.3 || Math.max(w[0], w[1], w[2]) > reach) continue;
      const v0 = Math.min(v[0], v[1], v[2]), v1 = Math.max(v[0], v[1], v[2]);
      if (v1 < 0.05 || v0 > high - 0.05) continue;
      // how squarely it faces the wall: the triangle's normal along the wall's, over its length
      const a = [u[1] - u[0], v[1] - v[0], w[1] - w[0]], b = [u[2] - u[0], v[2] - v[0], w[2] - w[0]], nu = a[1] * b[2] - a[2] * b[1], nv = a[2] * b[0] - a[0] * b[2], nw = a[0] * b[1] - a[1] * b[0];
      if (Math.abs(nw) < 0.5 * Math.hypot(nu, nv, nw)) continue;
      if (!T[i + 9]) { built ||= (u1 - u0) * (v1 - v0) > 0.25; continue; }
      // panes side by side make one opening: the building's own bars stand in it
      holes.push({ u0: Math.max(0, u0 - 0.12), u1: Math.min(e.len, u1 + 0.12), v0: v0 < 0.4 ? 0 : v0 - 0.06, v1: Math.min(high, v1 > high - 0.12 ? high : v1 + 0.06) });
      gap = Math.min(gap, Math.max(0, near));
    }
    let cover = 0;
    for (let k = 0; k < 40; k++) { const at = ((k + 0.5) / 40) * e.len; if (holes.some((h) => at > h.u0 && at < h.u1)) cover += 1 / 40; }
    const found = { holes, cover, gap, built };
    if (!this.seen.has(e)) this.seen.set(e, new Map());
    this.seen.get(e)!.set(reach, found);
    return found;
  }

  /** The room of a unit: all its pieces, with nothing between them, and what stands in it, on the floor `first` to begin with. */
  build(keys: string[], look: RoomLook, first?: string): Room {
    const solid = new Pieces(), glass = new Pieces(), flat = new Pieces(), ink = rgb(1, 1, 1), style = look.fit?.style ?? PLAIN, paint = new THREE.Color(style.wall), low = style.low ? new THREE.Color(style.low) : null;
    const bounds = new THREE.Box3(), storeys = new Map<string, Level>(), stretch = (e: Edge, u0: number, u1: number, in_ = 0): Edge => ({ ax: e.ax - e.nz * u0 - e.nx * in_, az: e.az + e.nx * u0 - e.nz * in_, len: u1 - u0, nx: e.nx, nz: e.nz });
    let longest: Edge | null = null;
    for (const key of keys) {
      const o = this.outline(key), s = this.solids.get(key);
      if (!o || !s) continue;
      const lo = o.lo, high = o.hi - lo, ceil = Math.min(HEAD, high - 0.1), others = new Set(keys.filter((k) => k !== key)), me = new Set([key]);
      const level = storeys.get(s.floorKey) ?? { lo, ceil, tris: [], box: new THREE.Box3(), walls: [], shows: [], doors: [], steps: [], keep: [] }, { walls, shows } = level;
      storeys.set(s.floorKey, level);
      bounds.union(o.box); level.box.union(o.box); level.tris.push(...o.tris); level.doors.push(...this.doors(key)); level.keep.push(...(s.keep ?? []));
      const upWells: number[][] = [], downWells: number[][] = [];   // the shop's own stair: through the ceiling here, out of the floor there
      for (const t of s.stairs ?? []) {
        const hole = shaft(t, s.keep ?? []), n = t.path.length, up = t.from === s.floorKey;
        if (!hole || (!up && t.to !== s.floorKey)) continue;
        const [a, b] = up ? [t.path[0], t.path[1]] : [t.path[n - 1], t.path[n - 2]], len = Math.hypot(b.x - a.x, b.z - a.z) || 1, nx = (b.x - a.x) / len, nz = (b.z - a.z) / len;
        level.steps.push({ side: 'stair', x: b.x, y: lo, z: b.z, nx, nz, half: (Math.abs(nx) * (hole[3] - hole[1]) + Math.abs(nz) * (hole[2] - hole[0])) / 2 - 0.1 });
        if (!up) { downWells.push(hole); continue; }
        upWells.push(hole);
        const [x0, z0, x1, z1] = [hole[0] + 0.01, hole[1] + 0.01, hole[2] - 0.01, hole[3] - 0.01], y0 = lo + ceil, y1 = t.path[n - 2].y + 0.015;   // the sides of the shaft, up to the next floor
        solid.quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [0, 0, 1], paint); solid.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, -1], paint);
        solid.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [1, 0, 0], paint); solid.quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [-1, 0, 0], paint);
      }
      for (const [y, up, wells] of [[lo + 0.015, 1, downWells], [lo + ceil, -1, upWells]] as const) for (const t of o.tris) for (const q of cutOut(t, wells)) {
        const c = [0, 1, 2].map((k) => [q[k * 2], y, q[k * 2 + 1]]);
        flat.quad(c[0], c[1], c[2], c[2], [0, up, 0], ink);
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
        if (!outside) {
          if (below(s.floorKey)) { walls.push(...this.storeFront(solid, e, lo, high, ceil, look.status, paint).map(([a, b]) => stretch(e, a, b, 0.08))); continue; }
          const f = frontOf(e.len);
          this.front(solid, glass, e, lo, high, ceil, look.status, paint);
          if (f.door < 0) shows.push(e); else for (const [a, b] of [[0, f.door - f.bay / 2], [f.door + f.bay / 2, e.len]]) if (b - a > 0.6) shows.push(stretch(e, a, b));
          continue;
        }
        for (const seg of this.beside(e, s.floorKey, me, others)) {
          const part = stretch(e, seg.u0, seg.u1);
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
          for (const r of wall) {
            if (low && r.v0 < 1.05) solid.face(part, lo, { ...r, v1: Math.min(r.v1, 1.05) }, 0, low);
            if (!low || r.v1 > 1.05) solid.face(part, lo, { ...r, v0: low ? Math.max(r.v0, 1.05) : r.v0 }, 0, paint);
          }
          for (const r of rim) {   // the sides of an opening, out to the real window
            const at = (u: number, v: number, w: number) => [part.ax - part.nz * u + part.nx * w, lo + v, part.az + part.nx * u + part.nz * w], upright = r.u0 === r.u1;
            solid.quad(at(r.u0, r.v0, 0), at(r.u1, r.v1, 0), at(r.u1, r.v1, deep), at(r.u0, r.v0, deep), upright ? [-part.nz, 0, part.nx] : [0, 1, 0], paint);
          }
          for (const r of wall) if (r.v0 < 0.01 && r.v1 > 0.12 && r.u1 - r.u0 > 0.15) solid.box(part, lo, r.u0, r.u1, 0.01, 0.1, -0.015, 0, SKIRT);
          if (!holes.length) solid.box(part, lo, 0, part.len, ceil - 0.15, ceil - 0.125, -0.012, 0, look.status, 0.5);   // a thin line in the colour of the unit's status
          // things stand against it where it is bare, and are shown where it is glass down to the floor
          const open = runs(holes), tall = runs(holes.filter((h) => h.v0 < 0.1));
          let from = 0;
          for (const [a, b] of [...open, [part.len, part.len]]) { if (a - from > 0.7) walls.push(stretch(part, from, a)); from = Math.max(from, b); }
          for (const [a, b] of tall) if (b - a > 0.5) shows.push(stretch(part, Math.max(0, a), Math.min(part.len, b)));
        }
      }
    }
    const e = longest!, turn = new THREE.Vector2(-e.nz, e.nx), c = bounds.getCenter(new THREE.Vector3());
    const levels = [...storeys.values()].sort((a, b) => a.lo - b.lo), rise = levels.slice(1).map((l, i) => l.lo - levels[i].lo);
    // the light panels: evenly over the room, measured along its walls
    const place = (x: number, z: number) => [(x - c.x) * turn.x + (z - c.z) * turn.y, -(x - c.x) * turn.y + (z - c.z) * turn.x], q = [Infinity, -Infinity, Infinity, -Infinity];
    for (const k of keys) for (const t of this.outline(k)?.tris ?? []) for (let i = 0; i < 6; i += 2) { const [a, b] = place(t[i], t[i + 1]); q[0] = Math.min(q[0], a); q[1] = Math.max(q[1], a); q[2] = Math.min(q[2], b); q[3] = Math.max(q[3], b); }
    const w = Math.max(1, q[1] - q[0]), d = Math.max(1, q[3] - q[2]);
    const across = style.round ? [2.6, 2.6] : [2.9, 2.3], tilt = ((style.tilt ?? 0) * Math.PI) / 180;
    LAID.uRoomTurn.value.copy(turn); LAID.uRoomHead.value = levels[0].ceil; LAID.uRoomLo.value = levels[0].lo; LAID.uRoomUp.value = Math.min(1e5, ...rise); LAID.uRoomRound.value = style.round ? 1 : 0; LAID.uRoomSlats.value = style.slats ? 1 : 0;
    LAID.uRoomGrid.value.set(w / Math.max(1, Math.round(w / across[0])), d / Math.max(1, Math.round(d / across[1])));
    LAID.uRoomAt.value.set(c.x + q[0] * turn.x - q[2] * turn.y, c.z + q[0] * turn.y + q[2] * turn.x);
    LAID.uFloorKind.value = FLOORS.indexOf(style.floor); LAID.uFloorA.value.set(style.a); LAID.uFloorB.value.set(style.b);
    LAID.uFloorSize.value = style.size; LAID.uFloorGloss.value = style.gloss; LAID.uFloorTilt.value.set(Math.cos(tilt), Math.sin(tilt));

    const kit = (this.made ??= { surface: surface(), floor: floorAndCeiling(), glass: pane(), contact: contact(), mirrors: new Map(), sky: seal(true), seal: seal(false) });
    const group = new THREE.Group(), own: THREE.BufferGeometry[] = [];
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material, order: number, shadow: boolean) => {
      const x = new THREE.Mesh(g, m);
      x.renderOrder = order; x.castShadow = x.receiveShadow = shadow; x.raycast = () => {}; x.userData.walkIgnore = true; x.matrixAutoUpdate = false;
      group.add(x);
      return x;
    };
    const add = (g: THREE.BufferGeometry, m: THREE.Material, order: number, shadow: boolean) => { own.push(g); return mesh(g, m, order, shadow); };
    const shell = [add(solid.geometry(), kit.surface, -2, true), add(flat.geometry(), kit.floor, -2, true)];
    if (look.street) this.clean(glass, look.street);
    if (!glass.empty) add(glass.geometry(), kit.glass, 2, false);
    const filled: (Filled | null)[] = levels.map(() => null), begin = Math.max(0, levels.indexOf(storeys.get(first ?? '')!)), wait = levels.map((_, i) => i).sort((a, b) => Math.abs(a - begin) - Math.abs(b - begin));
    let mirrors = false;
    const more = () => {
      const level = wait.shift();
      if (level === undefined || !look.fit) return false;
      const l = levels[level], full = (filled[level] = look.fit.fill({ ...l, level, levels: levels.length, turn, doors: [...l.doors, ...l.steps], walls: l.walls.sort((a, b) => b.len - a.len), seed: level ? `${look.seed}/${level}` : look.seed }));
      const seen = [...shell, add(full.goods, kit.surface, -2, true)];
      add(full.patches, kit.contact, 1, false);
      if (full.panes) add(full.panes, kit.glass, 2, false);
      if (full.mirror?.at.length && !mirrors) {   // the room again, turned over at the mirrors' wall: one wall of the whole shop
        mirrors = true;
        const { wall, out, at, soft } = full.mirror, n = new THREE.Vector2(-wall.nx, -wall.nz), x = wall.ax + n.x * out, z = wall.az + n.y * out, k = 2 * (n.x * x + n.y * z);
        const { lo } = l;
        LAID.uGlassLo.value = lo; LAID.uGlassAt.value.set(x, z, n.x, n.y); LAID.uGlasses.value = Math.min(8, at.length); LAID.uGlassSoft.value = soft;
        at.slice(0, 8).forEach((r, i) => LAID.uGlass.value[i].copy(r));
        LAID.uFlip.value.set(1 - 2 * n.x * n.x, 0, -2 * n.x * n.y, k * n.x, 0, 1, 0, 0, -2 * n.x * n.y, 0, 1 - 2 * n.y * n.y, k * n.y, 0, 0, 0, 1);
        for (const s of seen) {
          const m = s.material as THREE.Material;
          if (!kit.mirrors.has(m)) kit.mirrors.set(m, mirrored(m === kit.floor ? floorAndCeiling() : surface()));
          const x = mesh(s.geometry, kit.mirrors.get(m)!, -11, true);
          x.castShadow = false; x.matrix.copy(LAID.uFlip.value);
        }
        mesh(add(plates(wall, lo, out, at.slice(0, 8), soft), kit.sky, -12, false).geometry, kit.seal, -10, false);
      }
      return true;
    };
    more();
    group.name = 'ROOM';
    const any = look.fit || levels.some((l) => l.keep.length);   // an empty shop still has its columns and its stair
    const at: SolidAt = (x, z, y) => {
      const i = levels.reduce((b, l, k) => (Math.abs(l.lo - y) < Math.abs(levels[b].lo - y) ? k : b), 0);
      return filled[i]?.solid(x, z) ?? levels[i].keep.some((k) => x > k[0] - 0.27 && x < k[2] + 0.27 && z > k[1] - 0.27 && z < k[3] + 0.27);
    };
    return { group, box: bounds, solid: any ? at : null, more, dispose: () => { group.removeFromParent(); for (const g of own) g.dispose(); } };
  }
  /** Frees the shaders of the rooms when the 3D view closes. */
  release() { if (this.made) for (const m of [this.made.surface, this.made.floor, this.made.glass, this.made.contact, this.made.sky, this.made.seal, ...this.made.mirrors.values()]) m.dispose(); this.made = null; }

  /** The building's own panes as clean glass. The model's are dense and grey: right from across the street, too dark for someone who looks in. */
  private clean(glass: Pieces, meshes: THREE.Mesh[]) {
    const [a, b, c, n, t] = Array.from({ length: 5 }, () => new THREE.Vector3());
    for (const { geometry: g, matrixWorld } of meshes) {
      const P = g.getAttribute('position'), I = g.index;
      for (let i = 0, end = I ? I.count : P.count; i + 2 < end; i += 3) {
        [a, b, c].forEach((v, k) => v.fromBufferAttribute(P, I ? I.getX(i + k) : i + k).applyMatrix4(matrixWorld));
        n.subVectors(b, a).cross(t.subVectors(c, a)).normalize();
        glass.quad(a.toArray(), b.toArray(), c.toArray(), c.toArray(), n.toArray(), BOARD);
      }
    }
  }

  /** The wall of a store on its corridor: as the painted ones (three/indoors.ts), but real, with its steel door open.
   *  Returns the bare stretches of wall beside the door. */
  private storeFront(solid: Pieces, e: Edge, lo: number, high: number, ceil: number, status: THREE.Color, paint: THREE.Color): [number, number][] {
    const { mid, half } = storeDoor(e.len), H = STORE.high, W = 0.08, hole: Rect[] = half > 0 ? [{ u0: mid - half, u1: mid + half, v0: 0, v1: H }] : [], wall = rgb(...STORE.wall), door = rgb(...STORE.door), dark = rgb(0.14, 0.16, 0.18);
    for (const r of pierce(e.len, high, hole, [false, false]).wall) solid.face(e, lo, r, 0, wall);
    for (const r of pierce(e.len, ceil, hole, [false, false]).wall) solid.face(e, lo, r, -W, paint);
    solid.box(e, lo, 0, e.len, high - 0.1, high - 0.04, 0, 0.012, status, 0.45);
    if (!hole.length) return [[0, e.len]];
    const rim = STORE.rim, bar = (u0: number, u1: number, v0: number, v1: number) => solid.box(e, lo, u0, u1, v0, v1, -W - 0.015, 0.015, dark);
    bar(mid - half - rim, mid - half, 0, H + rim); bar(mid + half, mid + half + rim, 0, H + rim); bar(mid - half, mid + half, H, H + rim);
    solid.box(e, lo, mid - 0.22, mid + 0.22, 2.26, 2.52, 0, 0.012, BOARD, 0.12);   // blank: its number goes here
    const wide = 2 * half - 0.02, h = mid - half + 0.01;   // the leaf stands open into the room
    solid.box(e, lo, h, h + 0.045, 0.01, H - 0.01, -W - 0.02 - wide, -W - 0.02, door);
    solid.box(e, lo, h - 0.05, h + 0.095, 1.02, 1.05, -W - 0.02 - wide + 0.05, -W - 0.02 - wide + 0.17, STEEL);
    const beside: [number, number][] = [[0, mid - half - rim], [mid + half + rim, e.len]];
    for (const [a, b] of beside) { solid.box(e, lo, a, b, 0.01, 0.12, 0, 0.012, SKIRT); solid.box(e, lo, a, b, 0.01, 0.1, -W - 0.015, -W, SKIRT); }
    return beside.filter(([a, b]) => b - a > 0.7);
  }

  /** A shop front on the corridor: as the painted ones (three/indoors.ts), but real, with its door open. */
  private front(solid: Pieces, glass: Pieces, e: Edge, lo: number, high: number, ceil: number, status: THREE.Color, paint: THREE.Color) {
    const f = frontOf(e.len), top = Math.min(high - 0.75, 2.75), bar = (u0: number, u1: number, v0: number, v1: number) => solid.box(e, lo, u0, u1, v0, v1, -0.05, 0.02, FRAME);
    const pan = (u0: number, u1: number, v0: number, v1: number) => glass.face(e, lo, { u0, u1, v0, v1 }, -0.02, BOARD);
    for (let b = 0; b <= f.bays; b++) { const u = b * f.bay; bar(Math.max(0, u - (b ? 0.03 : 0)), Math.min(e.len, u + (b === f.bays ? 0 : b ? 0.03 : 0.06)), 0, top); }
    bar(0, e.len, 2.16, FRONT.door + 0.03); bar(0, e.len, top - 0.05, top);
    for (let b = 0; b < f.bays; b++) {
      const u0 = b * f.bay + 0.03, u1 = (b + 1) * f.bay - 0.03, isDoor = f.door > u0 && f.door < u1;
      pan(u0, u1, FRONT.door + 0.03, top - 0.05);
      if (!isDoor) { bar(u0, u1, 0, 0.11); pan(u0, u1, 0.11, 2.16); continue; }
      // the door stands open into the room, on the side away from the middle of the wall
      const wide = u1 - u0 - 0.02, h = u0 + 0.01, leaf = (w0: number, w1: number, v0: number, v1: number, c = FRAME) => solid.box(e, lo, h, h + 0.04, v0, v1, -0.05 - w1, -0.05 - w0, c);
      leaf(0, 0.09, 0.01, 2.14); leaf(wide - 0.09, wide, 0.01, 2.14); leaf(0.09, wide - 0.09, 0.01, 0.12); leaf(0.09, wide - 0.09, FRONT.rail, FRONT.rail + 0.09); leaf(0.09, wide - 0.09, 2.05, 2.14);
      solid.box(e, lo, h - 0.03, h + 0.07, 0.98, 1.4, -0.05 - wide + 0.12, -0.05 - wide + 0.15, STEEL);
      const side: Edge = { ax: e.ax - e.nz * (h + 0.02) - e.nx * 0.05, az: e.az + e.nx * (h + 0.02) - e.nz * 0.05, len: wide, nx: -e.nz, nz: e.nx };
      glass.face(side, lo, { u0: 0.09, u1: wide - 0.09, v0: 0.12, v1: 2.05 }, 0, BOARD);
    }
    // over the glass: the status strip and the blank sign board outside, plain wall inside
    solid.box(e, lo, 0, e.len, top, high, -0.03, 0.0, ABOVE);
    solid.face(e, lo, { u0: 0, u1: e.len, v0: top, v1: ceil }, -0.035, paint);
    solid.box(e, lo, 0, e.len, top + 0.02, top + 0.09, 0, 0.012, status, 0.45);
    solid.box(e, lo, 0.1, e.len - 0.1, top + 0.15, high - 0.09, 0, 0.03, BOARD, 0.3);
  }
}
