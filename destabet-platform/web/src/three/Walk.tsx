import * as THREE from 'three';
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useBounds } from '@react-three/drei';
import { patchGround } from './ground';
import { lookOut, receiveAir } from './light';
import { isShown } from './model';
import type { Side, SolidAt, Stair } from './rooms';
import { EYE, STEP, buildGrid, cellAt, centre, comeIn, flood, furnish, indoors, landing, nearest, route, shopAhead, sight, solids, standAt, type DoorAt, type Grid, type WalkWays } from './walkmap';

/**
 * Walk mode: a visit at eye level, for anyone who wants to see the building as a person would.
 *  - It starts on the street in front of the main door (the entrance steps and the alley from blender/facade_kit.py and
 *    interior_kit.py), or in front of the building when it has no entrance.
 *  - Click or tap the floor to walk there: the way goes round walls, shops and railings (A* on a walk map).
 *    Drag to look around. Keys: W A S D or the arrows (Shift = faster), Q / E turn, the mouse wheel steps.
 *  - Stairs are taken by clicking them, by clicking a floor one sees below, or by walking into them: from the street down to
 *    the shops underground, from the entrance to the floors above, and inside a shop on two floors.
 *  - The floor buttons are the lift: the walk goes on from the same spot on that floor.
 *  - Every unit has its doors. A walk can start right at a unit's door, outside or inside, and one can go in and out:
 *    click a door, or the floor behind it.
 *  - Shops are empty and lit from afar. The one a person stands in front of and looks at (or is in) becomes a real room with
 *    its things in it (three/rooms.ts, three/shops.ts); one at a time, and only while walking.
 * The walk map (three/walkmap.ts) is made from the model itself. The main door's glass opens, and so do the units' doors;
 * the way from one place to another never leads through a shop.
 */

const WALK = 2.2, RUN = 5.5, GLIDE = 3.0, CLIMB = 2.3; // m/s: keys, Shift, a clicked target, along a stair

export interface WalkFloor { key: string; obj: THREE.Object3D; slabTop: number }   // slabTop: in the floor's own frame
/** Where to go: the main door, another floor (the lift), or a unit's door, outside or inside. */
export type WalkTo = { at: 'door' } | { at: 'floor'; floorKey: string } | { at: 'unit'; unit: string; side: Side };
export interface WalkRequest { to: WalkTo; seq: number }   // seq = each press
export interface WalkRooms {
  ways(floorKey: string): WalkWays;
  /** A unit's door on that side, or (a shelf, an open area) just the place. */
  door(unit: string, side: Side): DoorAt | null;
  /** Shows the unit as a real room; `ready` is told what stands in it, each time that changes (null: it is empty). */
  open(unit: string | null, ready: (solid: SolidAt | null) => void): void;
  unitOf(o: THREE.Object3D): string | null;      // the unit a clicked piece belongs to
  stairOf(o: THREE.Object3D): Stair | null;      // the stair it belongs to
}
/** A place on another floor. */
interface Away { floor: string; x: number; z: number }
/** On the way there: the stairs still to take. */
interface Trip { legs: { stair: Stair; up: boolean }[]; goal: Away }
/** On a stair: the way along it, how far each of its corners is, and how far one is (m). */
interface Ride { stair: Stair; up: boolean; path: THREE.Vector3[]; far: number[]; at: number }
const turnTo = (from: number, to: number) => { let d = to - from; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };

/** Where the visit starts: on the street, 6 m out from the main door, looking at it. */
export function doorstep(root: THREE.Object3D, camera: THREE.Camera) {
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

export function WalkController({ root, floors, stairs, req, rooms, onAt }: {
  root: THREE.Object3D;                       // the building (its shops are clickable: a click opens a shop's info instead of walking there)
  floors: WalkFloor[];
  stairs: Stair[];
  req: WalkRequest;
  rooms: WalkRooms;
  onAt?: (floorKey: string, unit: string | null, open: string | null) => void;   // the floor the walk is on, the unit one is in, and the one that is open: the same, or the one in front
}) {
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const gl = useThree((s) => s.gl), invalidate = useThree((s) => s.invalidate);   // the 3D draws only on request (three/Stage.tsx)
  const grids = useRef(new Map<string, Grid>());
  const st = useRef({ key: '', x: 0, z: 0, h: 0, y: 0, yaw: 0, pitch: 0.1, path: null as [number, number][] | null, goal: -1, dragging: false, open: null as string | null, cell: -1, told: '', seen: -1, room: 0, light: -1, fresh: null as { unit: string; door: DoorAt } | null, face: null as number | null, solid: null as SolidAt | null, trip: null as Trip | null, ride: null as Ride | null, calm: { x: 0, z: 0, yaw: 0, since: 0, seen: false } });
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
    receiveAir(m.material); patchGround(m.material);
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
    g = buildGrid(key, slabY(f), street, solids(scene, root), area, latest.current.ways(key));
    grids.current.set(key, g);
    const s = st.current, u = s.open === null ? -1 : g.units.indexOf(s.open);
    if (u >= 0 && s.solid) furnish(g, u, s.solid);   // the other floor of the shop that is open
    return g;
  }
  const openNo = (g: Grid) => (st.current.open === null ? -1 : g.units.indexOf(st.current.open));
  /** This unit is a real room from now on, and its floor can be walked on (null: none is). */
  function openUnit(unit: string | null) {
    const s = st.current, g = grids.current.get(s.key);
    if (s.open !== unit) {
      for (const m of grids.current.values()) if (m.full >= 0) furnish(m, -1, null);
      s.open = unit; s.solid = null;
      latest.current.open(unit, (solid) => { if (unit !== null && s.open === unit) fill(unit, solid); });
    }
    if (g && s.cell >= 0) { flood(g, s.cell, openNo(g)); tell(g); }
    invalidate();
  }
  /** Its things are here: one walks round them. */
  function fill(unit: string, solid: SolidAt | null) {
    const s = st.current;
    s.solid = solid;
    for (const g of grids.current.values()) {
      const u = g.units.indexOf(unit);
      if (u < 0) continue;
      furnish(g, u, solid);
      if (g.key !== s.key || s.cell < 0 || s.ride) continue;
      if (!g.walk[s.cell]) {   // someone stood where a thing is now: a step aside
        const c = nearest(g, s.x, s.z, 12);
        if (c >= 0) { [s.x, s.z] = centre(g, c); s.cell = c; s.h = g.h[c]; }
      }
      flood(g, s.cell, u);
      if (s.path) walkTo(g, s.goal);
      if (solid) lookIn(g);
    }
    invalidate();
  }
  /** Just put inside a shop, and its things are there: from the place where one sees most of it. */
  function lookIn(g: Grid) {
    const s = st.current, p = s.fresh && s.open === s.fresh.unit && g.key === s.key ? comeIn(g, s.fresh.door, s.fresh.unit) : null;
    if (p) { [s.x, s.z] = p.at; Object.assign(s, { cell: p.c, h: g.h[p.c], y: g.h[p.c] + EYE, yaw: p.yaw }); }
  }
  /** The way to a cell, or to the nearest one to it that can be walked to. */
  function walkTo(g: Grid, c: number) {
    const s = st.current;
    s.fresh = null;
    if (!g.reach[c]) { const [x, z] = centre(g, c); c = nearest(g, x, z, 12, g.reach); }
    let from = cellAt(g, s.x, s.z);
    if (from < 0 || !g.reach[from]) from = nearest(g, s.x, s.z, 8, g.reach);
    const path = c < 0 || from < 0 ? null : route(g, from, c);
    s.path = path ? path.slice(1) : null; s.goal = c;
    if (!path) { ring.visible = false; return; }
    const [x, z] = centre(g, c);
    ring.position.set(x, g.h[c] + 0.03, z); ring.visible = true;
    invalidate();
  }
  /** Puts the visitor on a cell, or exactly at `at` in it. */
  function settle(g: Grid, c: number, yaw: number, pitch: number, at?: [number, number]) {
    const s = st.current, [cx, cz] = at ?? centre(g, c);
    if (s.open !== null && !g.units.includes(s.open)) openUnit(null);   // another floor
    Object.assign(s, { key: g.key, x: cx, z: cz, h: g.h[c], y: g.h[c] + EYE, path: null, ride: null, cell: c, yaw, pitch, fresh: null });
    flood(g, c, openNo(g));
    ring.visible = false;
    ground.position.y = (order.find((f) => f.key === groundKey)?.obj.getWorldPosition(new THREE.Vector3()).y ?? 0) - 0.03;
    tell(g);
    invalidate();
  }
  function tell(g: Grid) {   // the page shows the floor, and the unit one is in or in front of
    const s = st.current, u = s.cell >= 0 ? g.unit[s.cell] : -1, unit = u < 0 ? null : g.units[u], now = `${g.key}|${unit}|${s.open}`;
    if (now !== s.told) { s.told = now; onAt?.(g.key, unit, s.open); }
  }
  function place(key: string, x: number, z: number, yaw?: number) {
    const g = grid(key);
    if (!g) return;
    let c = nearest(g, x, z, 40, g.main);   // never inside a shop box: on the walkway nearest to (x, z)
    if (c < 0) { let bd = Infinity; for (let i = 0; i < g.main.length; i++) if (g.main[i]) { const [cx, cz] = centre(g, i), d = (cx - x) ** 2 + (cz - z) ** 2; if (d < bd) { bd = d; c = i; } } }
    if (c < 0) return;
    settle(g, c, yaw ?? openView(g, c), yaw === undefined ? 0.04 : 0.1);
  }
  /** Out of the lift, off a stair: to where one sees farthest (over the railing into the hall too), unless the view ahead is about as open. */
  function openView(g: Grid, c: number, wide = 60) {
    const now = st.current.yaw;
    let best = now, far = sight(g, c, now, wide) * 1.15;
    for (let k = 1; k < 32; k++) { const a = now + (k * Math.PI) / 16, r = sight(g, c, a, wide); if (r > far + 0.5) { far = r; best = a; } }
    return best;
  }
  const home = () => { const d = doorstep(root, camera); place(groundKey, d.x, d.z, d.yaw); };
  /** At a unit's door: outside, a few steps back and facing it, or just inside, looking into the room. */
  function stand(unit: string, side: Side) {
    const d = latest.current.door(unit, side), g = d && grid(d.floorKey);
    if (!d || !g) return;
    const p = standAt(g, d, unit, side);
    if (!p) return;
    const [x, z] = p.at, [nx, nz] = p.n;
    settle(g, p.c, side === 'in' ? Math.atan2(nx, nz) : Math.atan2(x - p.look[0], z - p.look[1]), side === 'in' ? 0 : 0.05, p.at);   // looking into the room; at the door
    openUnit(unit);
    if (side !== 'in') return;
    st.current.fresh = { unit, door: d }; st.current.face = null;
    if (g.full >= 0 && g.units[g.full] === unit) { lookIn(g); invalidate(); }   // open already
  }
  /** The stairs from here to a place on another floor: as few as possible, and those with the shortest way. */
  function stairsTo(to: Away): Trip['legs'] | null {
    const s = st.current, use = stairs.filter((t) => !t.unit || t.unit === s.open), left = new Map([[to.floor, 0]]), todo = [to.floor], legs: Trip['legs'] = [];
    for (let k = todo.shift(); k !== undefined; k = todo.shift()) for (const t of use) for (const [a, b] of [[t.from, t.to], [t.to, t.from]]) if (a === k && !left.has(b)) { left.set(b, left.get(k)! + 1); todo.push(b); }
    let key = s.key, x = s.x, z = s.z;
    while (key !== to.floor) {
      let best: { stair: Stair; up: boolean; next: string; x: number; z: number } | null = null, least = 1000;
      for (const t of use) {
        const up = t.from === key, next = up ? t.to : t.from;
        if ((!up && t.to !== key) || left.get(next) !== (left.get(key) ?? 0) - 1) continue;
        const a = landing(t, key), b = landing(t, next), g = grid(key), n = next === to.floor ? grid(next) : null;
        let way = Math.hypot(a.x - x, a.z - z) + Math.hypot(b.x - to.x, b.z - to.z);
        if (g && key === s.key && nearest(g, a.x, a.z, 6, g.reach) < 0) way += 1000;   // cannot be walked to from here
        if (n) { const p = nearest(n, b.x, b.z, 6), q = nearest(n, to.x, to.z, 6); if (p < 0 || q < 0 || n.label[p] !== n.label[q]) way += 400; }   // comes out somewhere else
        if (way < least) { least = way; best = { stair: t, up, next, x: b.x, z: b.z }; }
      }
      if (!best) return null;
      legs.push({ stair: best.stair, up: best.up });
      key = best.next; x = best.x; z = best.z;
    }
    return legs;
  }
  /** Goes on with a trip: to the next stair, or after the last one to the place itself. */
  function goOn() {
    const s = st.current, g = grids.current.get(s.key), t = s.trip;
    if (!g || !t) return;
    const leg = t.legs[0], p = leg ? landing(leg.stair, g.key) : t.goal, c = nearest(g, p.x, p.z, leg ? 6 : 12, g.reach);
    if (!leg || c < 0) s.trip = null;
    if (c < 0 || (!leg && c === s.cell)) return;
    if (leg && c === s.cell) { t.legs.shift(); climb(leg.stair, leg.up); } else walkTo(g, c);
  }
  /** Takes a stair: the walk goes along it by itself, to the floor at its other end. */
  function climb(stair: Stair, up: boolean) {
    const s = st.current;
    if (!grid(up ? stair.to : stair.from)) return;   // the walk map of the next floor is ready before one is there
    const path = [new THREE.Vector3(s.x, s.h, s.z), ...(up ? stair.path : [...stair.path].reverse())], far = [0];
    for (let i = 1; i < path.length; i++) far.push(far[i - 1] + path[i].distanceTo(path[i - 1]));
    Object.assign(s, { path: null, fresh: null, ride: { stair, up, path, far, at: 0 } });
    ring.visible = false;
    invalidate();
  }
  function onStair(r: Ride, dt: number, back: boolean) {
    const s = st.current, end = r.far[r.far.length - 1], place_ = (at: number): [THREE.Vector3, number] => {
      let i = 1;
      while (i < r.far.length - 1 && r.far[i] < at) i++;
      const len = r.far[i] - r.far[i - 1];
      return [new THREE.Vector3().lerpVectors(r.path[i - 1], r.path[i], len > 0 ? THREE.MathUtils.clamp((at - r.far[i - 1]) / len, 0, 1) : 1), i];
    };
    r.at += (back ? -1 : 1) * CLIMB * dt;
    if (r.at >= end || r.at <= 0) {   // at its other end, or back where one came from
      const g = grid(r.at <= 0 ? s.key : r.up ? r.stair.to : r.stair.from)!, p = r.path[r.at <= 0 ? 0 : r.path.length - 1], y = s.y, here = cellAt(g, p.x, p.z), c = here >= 0 && g.walk[here] ? here : nearest(g, p.x, p.z, 8);
      s.ride = null;
      if (r.at <= 0) s.trip = null;
      if (c < 0) return;
      settle(g, c, s.yaw, s.pitch, c === here ? [p.x, p.z] : undefined);
      s.y = y;   // the eyes come after, as on any step
      goOn();
      if (!s.path && !s.ride && sight(g, c, s.yaw) < 3) s.face = openView(g, c, 14);   // a wall right ahead: turn away from it
      return;
    }
    const [p] = place_(r.at), [ahead] = place_(Math.min(end, r.at + 1.2)), dx = ahead.x - p.x, dz = ahead.z - p.z, flat = Math.hypot(dx, dz);
    s.x = p.x; s.z = p.z; s.h = p.y;
    if (s.dragging || back) return;
    if (flat > 0.2) s.yaw += turnTo(s.yaw, Math.atan2(-dx, -dz)) * Math.min(1, dt * 3.5);   // look where the steps go
    s.pitch += (THREE.MathUtils.clamp(Math.atan2(ahead.y - p.y, Math.max(flat, 0.4)) * 0.5, -0.35, 0.2) - s.pitch) * Math.min(1, dt * 2);
  }
  /** Walking into a stair: is its foot or its head right here, and does one go its way? */
  function intoStair(g: Grid, dx: number, dz: number) {
    const s = st.current, len = Math.hypot(dx, dz) || 1;
    for (const t of g.stairs) {
      if (t.unit && t.unit !== s.open) continue;
      const p = landing(t, g.key), ax = s.x - p.x, az = s.z - p.z, along = ax * p.dx + az * p.dz, aside = Math.abs(az * p.dx - ax * p.dz);
      if (along > -0.4 && along < 0.9 && aside < 0.75 && (dx * p.dx + dz * p.dz) / len > 0.6) { climb(t, t.from === g.key); return; }
    }
  }
  const goTo = (to: WalkTo) => {
    st.current.trip = null;
    if (to.at === 'door') home();
    else if (to.at === 'unit') stand(to.unit, to.side);
    else if (to.floorKey !== st.current.key) place(to.floorKey, st.current.x, st.current.z);   // the lift: same spot, other floor
  };

  useEffect(() => {   // eyes: wider view, near clipping close to the face; everything back as it was afterwards
    const saved = { p: camera.position.clone(), q: camera.quaternion.clone(), fov: camera.fov, near: camera.near, far: camera.far };
    camera.near = 0.05; camera.far = 3000; camera.updateProjectionMatrix();
    return () => {
      st.current.open = null; latest.current.open(null, () => {}); lookOut(gl, 0);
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
    /** Outside the open shop and looking at one of its doors: how far away that is, and the place just inside. */
    const wayIn = (g: Grid) => {
      const s = st.current, { origin: o, direction: v } = ray.ray;
      if (s.open === null || s.cell < 0 || g.unit[s.cell] === openNo(g)) return null;
      for (const d of g.doors) {
        const to = v.x * d.nx + v.z * d.nz;
        if (d.unit !== s.open || d.own || to >= 0) continue;   // seen from inside, or from the side
        const far = ((d.x - o.x) * d.nx + (d.z - o.z) * d.nz) / to, y = o.y + v.y * far;
        if (far <= 0 || y < g.slab - 0.1 || y > g.slab + 2.4 || Math.abs((o.x + v.x * far - d.x) * -d.nz + (o.z + v.z * far - d.z) * d.nx) > d.half) continue;
        const cell = nearest(g, d.x - d.nx * 1.3, d.z - d.nz * 1.3, 4, g.reach);
        if (cell >= 0 && g.unit[cell] === openNo(g)) return { far, cell };
      }
      return null;
    };
    const floorAt = (y: number) => order.find((f) => Math.abs(slabY(f) - y) < 0.9) ?? null, up = new THREE.Vector3(0, 1, 0);
    const target = (cx: number, cy: number, withRay: boolean): number | Away | 'shop' | null => {
      const r = el.getBoundingClientRect(), s = st.current, g = grids.current.get(s.key);
      if (!g) return null;
      ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      let p: THREE.Vector3 | null = null;
      const way = withRay ? wayIn(g) : null, inside = (c: number) => c >= 0 && g.unit[c] >= 0 && g.units[g.unit[c]] === s.open;
      if (withRay) for (const hit of ray.intersectObject(root, true)) {
        if (!isShown(hit.object)) continue;
        const unit = latest.current.unitOf(hit.object);
        if (unit !== null && unit === s.open) continue;   // a real room now: its box and its shop window are not in the way
        if (way && hit.distance > way.far) {   // through the open shop's door: a place on its floor, or else just in, also where one sees out again on the other side
          const c = hit.point.y < g.slab + 0.3 && hit.face && Math.abs(hit.face.normal.clone().transformDirection(hit.object.matrixWorld).y) > 0.6 ? nearest(g, hit.point.x, hit.point.z, 3, g.reach) : -1;
          return inside(c) ? c : way.cell;
        }
        const stair = latest.current.stairOf(hit.object);
        if (stair) {   // up or down it; one that does not touch this floor: to its nearer end
          if (stair.unit && stair.unit !== s.open) continue;
          const height = (k: string) => Math.abs((order.find((f) => f.key === k) ? slabY(order.find((f) => f.key === k)!) : Infinity) - g.slab);
          const to = stair.from === g.key ? stair.to : stair.to === g.key ? stair.from : height(stair.from) < height(stair.to) ? stair.from : stair.to, l = landing(stair, to);
          return { floor: to, x: l.x, z: l.z };
        }
        if (unit !== null) {   // through the door it is the way in; anywhere else on a shop opens its info
          const d = g.doors.find((k) => k.unit === unit && !k.own && Math.abs((hit.point.x - k.x) * -k.nz + (hit.point.z - k.z) * k.nx) < k.half && Math.abs((hit.point.x - k.x) * k.nx + (hit.point.z - k.z) * k.nz) < 0.6 && hit.point.y < g.slab + 2.3);
          const c = d ? nearest(g, d.x - d.nx * 1.3, d.z - d.nz * 1.3, 4) : -1;
          return c >= 0 && g.units[g.unit[c]] === unit ? c : 'shop' as const;
        }
        if (hit.face && Math.abs(hit.face.normal.clone().transformDirection(hit.object.matrixWorld).y) > 0.6) p = hit.point;
        if (p && p.y < g.slab - 1.2 && ray.ray.direction.y < 0) {   // lower than this floor: down through an opening, or through steps that take no clicks
          const here = ray.ray.intersectPlane(new THREE.Plane(up, -s.h), new THREE.Vector3()), c = here ? cellAt(g, here.x, here.z) : -1, f = floorAt(p.y);
          if (f && (c < 0 || Number.isNaN(g.h[c]))) return { floor: f.key, x: p.x, z: p.z };
          p = here;
        }
        break;
      }
      if (!p && way) return way.cell;
      if (!p) { p = new THREE.Vector3(); if (!ray.ray.intersectPlane(new THREE.Plane(up, -s.h), p)) return null; }
      if (p.distanceTo(camera.position) > 120) return null;
      const c = nearest(g, p.x, p.z, 12, g.reach);
      return c < 0 ? null : c;
    };
    const go = (to: number | Away) => {
      const s = st.current, g = grids.current.get(s.key)!;
      s.trip = null;
      if (typeof to === 'number') { if (g.unit[to] >= 0) openUnit(g.units[g.unit[to]]); walkTo(g, to); return; }
      const legs = stairsTo(to);
      if (legs?.length) { s.trip = { legs, goal: to }; goOn(); }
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
          s.dragging = true; s.fresh = null; s.face = null;
          down.x = e.clientX; down.y = e.clientY;
          invalidate();
        }
        return;
      }
      if (e.pointerType !== 'mouse') return;
      const c = st.current.path || st.current.ride ? null : target(e.clientX, e.clientY, false);   // where a click would go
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
      if (!tap || st.current.ride) return;
      const c = target(e.clientX, e.clientY, true);
      if (c !== null && c !== 'shop') go(c);
    };
    const onLeave = () => { if (!st.current.path && ring.visible) { ring.visible = false; invalidate(); } };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const s = st.current, g = grids.current.get(s.key);
      if (!g || s.ride) return;
      s.path = null; s.trip = null; s.fresh = null;
      const d = -Math.sign(e.deltaY) * 1.0;
      for (let i = 0; i < 8; i++) tryMove(g, (-Math.sin(s.yaw) * d) / 8, (-Math.cos(s.yaw) * d) / 8);
      intoStair(g, -Math.sin(s.yaw) * d, -Math.cos(s.yaw) * d);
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
  /** Standing still in front of a shop and looking at it for a moment: it opens. Well away from the open one: it closes. */
  function watch(g: Grid) {
    const s = st.current, c = s.calm, now = performance.now();
    if (s.path || s.cell < 0 || Math.abs(turnTo(c.yaw, s.yaw)) > 0.05 || Math.hypot(s.x - c.x, s.z - c.z) > 0.2) { s.calm = { x: s.x, z: s.z, yaw: s.yaw, since: now, seen: false }; if (!s.path) invalidate(); return; }
    if (c.seen) return;
    if (now - c.since < 220) { invalidate(); return; }
    c.seen = true;
    if (g.unit[s.cell] >= 0) return;   // in a shop: that one is open
    const next = shopAhead(g, s.x, s.z, s.yaw);
    if (next !== null && next !== s.open) openUnit(next);
    else if (next === null && s.open !== null && !g.doors.some((d) => d.unit === s.open && Math.hypot(d.x - s.x, d.z - s.z) < 7.5)) openUnit(null);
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
    if (fwd || side || turn) s.fresh = s.face = null;
    if (s.face !== null && (s.path || s.ride)) s.face = null;
    if (s.ride) onStair(s.ride, dt, fwd < 0);
    else if (fwd || side) {
      s.path = null; s.trip = null; ring.visible = false;
      const v = (k.has('shift') ? RUN : WALK) * dt, sn = Math.sin(s.yaw), cs = Math.cos(s.yaw), dx = -sn * fwd + cs * side, dz = -cs * fwd - sn * side;
      tryMove(g, dx * v, dz * v);
      intoStair(g, dx, dz);
    } else if (s.path?.length) {
      const [tx, tz] = s.path[0], dx = tx - s.x, dz = tz - s.z, d = Math.hypot(dx, dz);
      if (d < 0.06) { s.path.shift(); if (!s.path.length) { s.path = null; ring.visible = false; if (s.trip) { const leg = s.trip.legs.shift(); if (leg) climb(leg.stair, leg.up); else s.trip = null; } } }
      else {
        const m = Math.min(d, GLIDE * dt);
        if (!tryMove(g, (dx / d) * m, (dz / d) * m)) { s.path = null; s.trip = null; ring.visible = false; }
        else if (!s.dragging && d > 0.3) s.yaw += turnTo(s.yaw, Math.atan2(-dx, -dz)) * Math.min(1, dt * 2.5);   // look where you go
      }
    }
    if (s.face !== null) { const by = turnTo(s.yaw, s.face); s.yaw += by * Math.min(1, dt * 3); s.pitch += (0 - s.pitch) * Math.min(1, dt * 3); if (Math.abs(by) < 0.01) s.face = null; }
    s.y += (s.h + EYE - s.y) * Math.min(1, dt * 8);   // up and down steps smoothly
    if (!s.ride) {
      watch(g);
      if (s.cell !== s.seen && s.cell >= 0) { s.seen = s.cell; s.room = g.unit[s.cell] >= 0 || indoors(g, s.cell) ? 1 : 0; if (s.light < 0) s.light = s.room; }
    }
    const used = Math.abs(s.room - s.light) < 0.02;   // the eyes get used to a room, and to daylight again: in a second, also where pictures come slowly
    s.light = used ? s.room : s.room + (s.light - s.room) * Math.exp(-4 * Math.min(delta, 0.5));
    lookOut(gl, Math.max(0, s.light));
    const fov = camera.aspect < 1 ? 76 : 62;
    if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
    camera.position.set(s.x, s.y, s.z);
    camera.rotation.set(s.pitch, s.yaw, 0, 'YXZ');
    if (k.size || s.path || s.ride || s.face !== null || !used || Math.abs(s.h + EYE - s.y) > 0.002) invalidate();   // still going: one more picture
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
