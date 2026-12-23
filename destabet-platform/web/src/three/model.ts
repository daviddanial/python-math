import * as THREE from 'three';
import { patchCorridor, setVisit } from './indoors';
import { lampsIn } from './light';
import type { Ring } from './ground';
import type { Place } from './sun';
import { FloorPlan, Rooms, type Room, type RoomLook, type Solid, type Stair } from './rooms';
import { Layered, PICK_LAYER, UnitBatch, mergeByMaterial, mergeEdges, partsOf, solid, type Part } from './batch';
import { floorOrder } from './floors';

/** unitNumber = the unit shown (after links); modelUnit = the model piece clicked; shapeId = a drawn shape. */
export type Pick = { kind: 'unit'; unitNumber: string; floorKey: string; modelUnit?: string; shapeId?: string } | { kind: 'floor'; floorKey: string };

/** glTF extras arrive as userData. Multi-material objects become Groups of child meshes, so walk up from the hit mesh. */
export function resolvePick(o: THREE.Object3D | null): Pick | null {
  for (let n = o; n; n = n.parent) {
    const x = n.userData;
    // a shop front (blender/facade_kit.py) selects the unit behind it; one with no unit selects its floor
    if (x?.kind === 'shopfront') return x.unit_number
      ? { kind: 'unit', unitNumber: String(x.unit_number), floorKey: String(x.floor_key), modelUnit: String(x.unit_number) }
      : { kind: 'floor', floorKey: String(x.floor_key) };
    if (x?.kind === 'unit') return { kind: 'unit', unitNumber: String(x.unit_number), floorKey: String(x.floor_key),
      ...(x.shape_id ? { shapeId: String(x.shape_id) } : { modelUnit: String(x.unit_number) }) };
    if (x?.kind === 'floor') return { kind: 'floor', floorKey: String(x.floor_key) };
  }
  return null;
}

/** True when nothing above it is hidden (three.js finds hidden objects on a click too). */
export const isShown = (o: THREE.Object3D | null) => { for (let n = o; n; n = n.parent) if (!n.visible) return false; return true; };

const under = (o: THREE.Object3D | null, kinds: string[]) => { for (let n = o; n; n = n.parent) if (kinds.includes(n.userData?.kind)) return true; return false; };
/** Interior detail (blender/interior_kit.py: atrium railings, columns): shown with its floor, never takes a click. */
const inInterior = (o: THREE.Object3D) => under(o, ['interior']);
/** Part of the architectural facade (glass, aluminium, shop fronts, signs): never recoloured by unit status. */
const inFacade = (o: THREE.Object3D) => under(o, ['shell', 'shopfront', 'sign']);

export interface FloorInfo {
  key: string; obj: THREE.Object3D; rank: number;
  slabTop: number;      // in the floor's own frame: drawings sit on it, even when the click landed on a unit's roof
  box: THREE.Box3;      // in the floor's own frame: slab + units (grid size, top of the units)
  top: number;          // where the floor ends (world height): the next floor's level; the facade is cut there
}
export interface Piece { meshes: THREE.Mesh[]; floorKey: string; box: THREE.Box3 }

const ALWAYS = -1e6;   // things that belong to no floor stay when the building is cut

/** Something a piece of the model says about itself (glTF extras): itself, or the group it belongs to. */
const extra = (o: THREE.Object3D | null, name: string): unknown => { for (let n = o; n; n = n.parent) if (n.userData?.[name] !== undefined) return n.userData[name]; return undefined; };
/** The middle of every door in a shop window: its two pull handles are close together, the next door's are not. */
function doorsAt(steel: THREE.Mesh[], toRoot: THREE.Matrix4) {
  const doors: THREE.Box3[] = [], v = new THREE.Vector3(), c = new THREE.Vector3(), m = new THREE.Matrix4();
  for (const s of steel) {
    const P = s.geometry.getAttribute('position');
    m.multiplyMatrices(toRoot, s.matrixWorld);
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(m);
      const near = doors.find((d) => { d.getCenter(c); return Math.hypot(c.x - v.x, c.z - v.z) < 0.8; });
      if (near) near.expandByPoint(v); else doors.push(new THREE.Box3(v.clone(), v.clone()));
    }
  }
  return doors.map((d) => d.getCenter(new THREE.Vector3()));
}

/**
 * A loaded building, ready to show: which object is which unit, floor or facade, and the merged copies that are drawn
 * (three/batch.ts). Made once per file and kept with it: the login page and the dashboard share it.
 */
export class BuildingModel {
  geometrySource = 'cad';
  place: Partial<Place> = {};             // where it stands, if the plan file says so (three/sun.ts)
  hasFacade = false;                                  // detailed facade from blender/facade_kit.py (not just the plain glass box)
  readonly pieces = new Map<string, Piece>();         // model piece → its meshes
  readonly floors = new Map<string, FloorInfo>();     // lowest first
  readonly shells: THREE.Object3D[] = [];             // "Hide facade" hides these
  readonly box: THREE.Box3;                           // the whole building (world)
  readonly above: THREE.Box3;                         // without what is under the street: what a camera frames
  readonly partOf = new Map<string, string>();        // a shop on two floors: its piece upstairs → the unit it belongs to
  readonly uses = new Map<string, string>();          // what the plan says a unit is (three/shopKinds.ts), while nobody has said more
  readonly fronted = new Set<string>();               // pieces with a real shop front; the others are back rooms and offices
  readonly stairs: Stair[] = [];
  readonly opening: Ring[] = [];                      // the ground dug away for an underground floor (three/ground.ts)
  private keep = new Map<string, number[][]>();       // of a piece: what stands in it already, columns and its stair (x from, z from, x to, z to)
  private own: { unit: string; mesh: THREE.Mesh }[] = [];   // a shop's own stair: seen while that shop is open
  readonly drawn = new THREE.Group();
  readonly facadeGroup = new THREE.Group();
  readonly facade: Layered<THREE.Mesh>[];
  readonly structure: Layered<THREE.Mesh>[];          // slabs and corridors (blueprint turns them navy)
  readonly interior: Layered<THREE.Mesh>[];           // atrium, alley: their lamps glow brighter at night
  readonly other: Layered<THREE.Mesh>[];
  readonly units: UnitBatch | null;
  private edges: { part: Part; unit?: string }[] = [];
  private skins: { mesh: THREE.Mesh; glass: boolean }[] = [];   // what the building's outside is made of
  private lines: Layered<THREE.LineSegments> | null = null;
  private linesFor = '';
  private toRoot: THREE.Matrix4;

  constructor(readonly scene: THREE.Object3D) {
    scene.updateMatrixWorld(true);
    this.toRoot = scene.matrixWorld.clone().invert();
    this.box = new THREE.Box3().setFromObject(scene);
    const facade: { mesh: THREE.Mesh; rank: number }[] = [], structure: typeof facade = [], interior: typeof facade = [], other: typeof facade = [];
    const units: { unit: string; part: Part }[] = [], floors: THREE.Object3D[] = [];
    scene.traverse((o) => {
      o.matrixAutoUpdate = false;   // nothing in the building moves: no need to work out 1,000 positions for every picture
      const x = o.userData;
      if (x.facade_kit || x.kind === 'shopfront') this.hasFacade = true;
      if (x.kind === 'building' && x.geometry_source) this.geometrySource = String(x.geometry_source);
      if (x.kind === 'building' && x.front_bearing_deg !== undefined) this.place = { bearing: +x.front_bearing_deg, ...(x.lat !== undefined && x.lon !== undefined ? { lat: +x.lat, lon: +x.lon } : {}), ...(x.utc_offset !== undefined ? { zone: +x.utc_offset } : {}) };
      // the plan's metres (x, y to the back) are this frame's (x, -z)
      if (typeof x.ground_opening === 'string') this.opening.push(...(JSON.parse(x.ground_opening) as number[][][]).map((r) => r.map(([px, py]): [number, number] => [px, -py])));
      if (x.kind === 'shopfront' && x.unit_number) this.fronted.add(String(x.unit_number));
      if (typeof x.path === 'string') {
        const p = JSON.parse(x.path) as number[];
        this.stairs.push({ id: String(x.stair), from: String(x.from_floor), to: String(x.to_floor), unit: x.unit ? String(x.unit) : null,
          path: Array.from({ length: p.length / 3 }, (_, i) => new THREE.Vector3(p[i * 3], p[i * 3 + 2], -p[i * 3 + 1])) });
      }
      if (x.kind === 'floor') floors.push(o);
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) { if (x.kind === 'shell' || x.kind === 'shopfront' || x.kind === 'sign') this.shells.push(o); return; }
      if (x.kind === 'shell' || x.kind === 'shopfront' || x.kind === 'sign') this.shells.push(o);
      mesh.layers.set(PICK_LAYER);
      const floor = floorOf(mesh), rank = floor ? floorOrder(floor) : ALWAYS, pick = resolvePick(mesh);
      const glass = /GLASS/.test((mesh.material as THREE.Material).name) && !/RAIL|SKYLIGHT|KIOSK/.test((mesh.material as THREE.Material).name);
      if (inFacade(mesh)) {
        this.skins.push({ mesh, glass });
        facade.push({ mesh, rank });   // shop fronts stay clickable, the rest never steals clicks
        if (!pick) mesh.raycast = () => {};
        return;
      }
      const see = !/GLASS|Photo/i.test(`${mesh.name} ${mesh.parent?.name ?? ''}`) && !(Array.isArray(mesh.material) ? mesh.material : [mesh.material]).some((m) => m.transparent);
      const unit = pick?.kind === 'unit' && !inInterior(mesh) ? pick : null, owner = inInterior(mesh) ? extra(mesh, 'unit') : undefined;
      if (see && !owner) this.edges.push({ part: partsOf(mesh, rank)[0].part, unit: unit?.unitNumber });
      if (unit) {
        for (const { part } of partsOf(mesh, rank)) units.push({ unit: unit.unitNumber, part });
        const p = this.pieces.get(unit.unitNumber) ?? { meshes: [], floorKey: unit.floorKey, box: new THREE.Box3() };
        p.meshes.push(mesh); p.box.expandByObject(mesh);
        this.pieces.set(unit.unitNumber, p);
        const whole = extra(mesh, 'part_of'), use = extra(mesh, 'use'), keep = extra(mesh, 'keep');
        if (whole) this.partOf.set(unit.unitNumber, String(whole));
        if (use) this.uses.set(String(whole ?? unit.unitNumber), String(use));
        if (typeof keep === 'string') this.keep.set(unit.unitNumber, (JSON.parse(keep) as number[][]).map(([x0, y0, x1, y1]) => [x0, -y1, x1, -y0]));
        return;
      }
      if (owner) { this.own.push({ unit: String(owner), mesh }); mesh.userData.walkIgnore = true; mesh.visible = false; }   // stands in a shop: hidden with it, and the shop itself says where nobody can walk
      if (glass) this.skins.push({ mesh, glass });   // shop windows on the entrance alley
      if (inInterior(mesh) ? extra(mesh, 'path') === undefined && !extra(mesh, 'stand') : !pick) mesh.raycast = () => {};   // railings and columns: a click goes to the unit behind; stairs and walks are there to be taken
      const isSlab = /^(SLAB|COMMON)_/.test(mesh.name) || /^(SLAB|COMMON)_/.test(mesh.parent?.name ?? '');
      (inInterior(mesh) ? interior : isSlab ? structure : other).push({ mesh, rank });
    });

    floors.sort((a, b) => floorOrder(String(a.userData.floor_key)) - floorOrder(String(b.userData.floor_key)));
    floors.forEach((obj, i) => {
      const key = String(obj.userData.floor_key), inv = new THREE.Matrix4().copy(obj.matrixWorld).invert(), box = new THREE.Box3();
      let slab = -Infinity;
      obj.traverse((c) => {
        if (!(c as THREE.Mesh).isMesh) return;
        const b = new THREE.Box3().setFromObject(c).applyMatrix4(inv);
        box.union(b);
        if (/^SLAB_/.test(c.name + (c.parent?.name ?? ''))) slab = Math.max(slab, b.max.y);
      });
      const next = floors[i + 1];
      this.floors.set(key, { key, obj, rank: floorOrder(key), slabTop: Number.isFinite(slab) ? slab : 0, box,
        top: next ? next.getWorldPosition(new THREE.Vector3()).y : Infinity });
    });
    const street = [...this.floors.values()].find((f) => f.rank >= 0);
    this.above = this.box.clone();
    if (street && floors.length && floorOrder(String(floors[0].userData.floor_key)) < 0) this.above.min.y = Math.max(this.box.min.y, street.obj.getWorldPosition(new THREE.Vector3()).y - 0.05);

    this.facade = mergeByMaterial(facade, this.toRoot);
    this.structure = mergeByMaterial(structure, this.toRoot);
    this.interior = mergeByMaterial(interior, this.toRoot);
    this.other = mergeByMaterial(other, this.toRoot);
    this.units = units.length ? new UnitBatch(units, this.toRoot) : null;
    this.drawn.name = 'DRAWN';
    for (const { object } of this.facade) {
      const m = object.material as THREE.MeshStandardMaterial;
      m.clipShadows = true;
      if (m.transparent) m.depthWrite = m.opacity >= 0.8;   // dense glass: the pane behind must not be drawn over the one in front
      this.facadeGroup.add(object);
    }
    // Big plain things first, fine metal last: what they hide is then not worked out (a seventh less time for a picture).
    for (const { object } of [...this.facade, ...this.inside()]) {
      const m = object.material as THREE.Material;
      if (!m.transparent) object.renderOrder = (m as THREE.MeshLambertMaterial).isMeshLambertMaterial ? (object.parent === this.facadeGroup ? -2 : -3) : -1;
    }
    this.drawn.add(this.facadeGroup, ...this.inside().map((l) => l.object));
    scene.add(this.drawn);
    this.drawn.updateMatrixWorld(true);
  }

  /** The stair a piece belongs to. */
  stairOf(o: THREE.Object3D): Stair | null {
    const id = extra(o, 'stair'), from = extra(o, 'from_floor');
    return id === undefined ? null : this.stairs.find((s) => s.id === String(id) && s.from === String(from)) ?? null;
  }

  /** Everything that is not the facade. */
  inside(): Layered<THREE.Mesh>[] { return [...this.structure, ...this.interior, ...this.other, ...(this.units ? [this.units.layer] : [])]; }

  /** Shows the building up to a floor (Infinity = all). */
  upTo(rank: number) {
    for (const f of this.floors.values()) f.obj.visible = f.rank <= rank;
    for (const l of [...this.facade, ...this.inside()]) l.upTo(rank);
    this.lines?.upTo(rank);
  }

  /** The outlines of the "Sharp" and "Blueprint" looks, made when first asked for and again when units leave the map. */
  outlines(hidden: Set<string>, rank: number): THREE.LineSegments {
    const key = [...hidden].sort().join('|');
    if (!this.lines || this.linesFor !== key) {
      this.dropOutlines();
      this.lines = mergeEdges(this.edges.filter((e) => !e.unit || !hidden.has(e.unit)).map((e) => e.part), this.toRoot);
      this.linesFor = key;
      this.drawn.add(this.lines.object);
      this.lines.object.updateMatrixWorld(true);
    }
    this.lines.upTo(rank);
    return this.lines.object;
  }
  dropOutlines() {
    if (!this.lines) return;
    this.lines.object.removeFromParent();
    this.lines.object.geometry.dispose(); (this.lines.object.material as THREE.Material).dispose();
    this.lines = null;
  }

  materials() { return [...this.facade, ...this.inside()].map((l) => l.object.material as THREE.MeshStandardMaterial); }

  // ---------- the units one can go into (three/rooms.ts)
  private plan: FloorPlan | null = null;
  /** The corridors, seen from above. */
  private corridors() {
    if (this.plan) return this.plan;
    const plan = (this.plan = new FloorPlan());
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && /^COMMON_/.test(m.name + (m.parent?.name ?? ''))) plan.add(m.geometry, new THREE.Matrix4().multiplyMatrices(this.toRoot, m.matrixWorld));
    });
    return plan;
  }
  private made: Rooms | null = null;
  private behindGlass = new Map<string, THREE.Mesh[]>();   // the dark boxes behind the shop windows, by unit
  private shopGlass = new Map<string, THREE.Mesh[]>();     // the panes of those windows
  /** Doors and rooms of every unit, worked out when first asked for. */
  get rooms(): Rooms {
    if (this.made) return this.made;
    const doors = new Map<string, { street: THREE.Vector3[]; back: THREE.Vector3[] }>(), solids = new Map<string, Solid>();
    this.scene.traverse((o) => {
      if (o.userData.kind !== 'shopfront' || !o.userData.unit_number) return;
      const unit = String(o.userData.unit_number), steel: THREE.Mesh[] = [], back: THREE.Mesh[] = [], panes: THREE.Mesh[] = [];
      o.traverse((c) => {
        const m = c as THREE.Mesh;
        if (!m.isMesh) return;
        const name = (m.material as THREE.Material).name;
        if (/STEEL/.test(name)) steel.push(m);   // the doors' pull handles
        if (/SHOP_INTERIOR/.test(name)) back.push(m);
        if (/SHOP_GLASS/.test(name)) panes.push(m);
      });
      this.shopGlass.set(unit, [...(this.shopGlass.get(unit) ?? []), ...panes]);
      this.behindGlass.set(unit, [...(this.behindGlass.get(unit) ?? []), ...back]);
      const d = doors.get(unit) ?? { street: [], back: [] };
      d[o.userData.face === 'back' ? 'back' : 'street'].push(...doorsAt(steel, this.toRoot));   // the way in from the street comes first
      doors.set(unit, d);
    });
    for (const [key, p] of this.pieces) {
      const m = p.meshes[0], d = doors.get(key), unit = this.partOf.get(key) ?? key;
      solids.set(key, { key, floorKey: p.floorKey, geometry: m.geometry, matrix: new THREE.Matrix4().multiplyMatrices(this.toRoot, m.matrixWorld),
        doors: d && [...d.street, ...d.back], keep: this.keep.get(key), stairs: this.stairs.filter((s) => s.unit === unit) });
    }
    return (this.made = new Rooms(solids, this.corridors(), this.skins));
  }

  private off = new Set<string>();        // pieces taken off the map (merged away, a closed alley)
  private open: string[] = [];            // pieces shown as a room now
  private openFronts: string[] = [];      // the pieces whose shop windows are its own
  private room: Room | null = null;
  leaveOut(pieces: Set<string>) { this.off = pieces; this.redraw(); }
  /** Shows a unit (all its pieces) as a room one can stand in, instead of the one before; no keys = none. Returns what stands
   *  in it. A shop on two floors has its things on the floor `first`; `openMore` brings those of the other one. */
  openRoom(keys: string[], look?: RoomLook, first?: string): Room['solid'] {
    this.room?.dispose(); this.room = null; this.open = []; this.openFronts = [];
    if (keys.length && look && this.units) {
      const rooms = this.rooms;
      const fronts = keys.flatMap((k) => rooms.frontsOf(k));
      this.room = rooms.build(keys, { ...look, street: fronts.flatMap((k) => this.shopGlass.get(k) ?? []) }, first);
      this.open = keys; this.openFronts = fronts;
      this.drawn.add(this.room.group);
      this.room.group.updateMatrixWorld(true);
    }
    this.redraw();
    return this.room?.solid ?? null;
  }
  openMore() {
    if (!this.room?.more()) return false;
    this.room.group.updateMatrixWorld(true);
    return true;
  }
  private redraw() {
    const of = (keys: Iterable<string>) => new Set([...keys].flatMap((k) => this.pieces.get(k)?.meshes ?? []));
    this.units?.layer.without(of([...this.off, ...this.open]));
    // its shop window: the dark box behind it, and the panes, for the room has clean ones (what else is dark in there: notInRoom)
    const window_ = new Set(this.openFronts.flatMap((k) => [...(this.behindGlass.get(k) ?? []), ...(this.shopGlass.get(k) ?? [])]));
    for (const l of this.facade) l.without(window_);
    const open = new Set(this.open.map((k) => this.partOf.get(k) ?? k)), shut = new Set<THREE.Mesh>();   // the stairs of the other shops
    for (const { unit, mesh } of this.own) { mesh.visible = open.has(unit); if (!mesh.visible) shut.add(mesh); }
    for (const l of this.interior) l.without(shut);
    lampsIn(this.room?.box ?? null);
    // a room drawn in the map editor is a mesh of its own: while it is open it is there for clicks only
    this.scene.traverse((o) => { if (o.userData.shape_id) o.layers.set(this.open.includes(`shape:${o.userData.shape_id}`) ? PICK_LAYER : 0); });
  }
  /** What stands in the light's way: everything that is drawn, and the open room. */
  casters(): { object: THREE.Mesh }[] { return [...this.inside(), ...(this.room ? this.room.group.children.map((o) => ({ object: o as THREE.Mesh })) : [])]; }

  private along: THREE.Vector2 | null = null;
  /** Eye level or not: shop fronts, ceilings and polished floors are worked out at the first walk. */
  visit(on: boolean, night: boolean) {
    // The tower's glass and the dark sheet behind it keep the sky out: right from afar, wrong for someone standing in there
    for (const { object } of this.facade) if (/GLASS|CW_INTERIOR/.test(object.name)) object.castShadow = !on && solid(object.material as THREE.Material);
    if (on && !this.along) {
      const plan = this.corridors(), street = [...this.floors.values()].find((f) => f.rank >= 0);
      this.along = this.units?.fronts((x, y, z) => plan.at(x, y, z), street ? street.obj.getWorldPosition(new THREE.Vector3()).y - 1 : undefined) ?? new THREE.Vector2(1, 0);
      for (const { object } of this.structure) patchCorridor(object.material as THREE.Material);
      for (const { object } of this.facade) if (/ROOF/.test(object.name)) patchCorridor(object.material as THREE.Material, false);
    }
    const up = [...this.floors.values()].map((f) => f.top - f.obj.getWorldPosition(new THREE.Vector3()).y).filter(Number.isFinite).sort((p, q) => p - q);
    setVisit(on, night, Math.max(2.4, (up[up.length >> 1] ?? 3.8) - 0.4), this.along ?? new THREE.Vector2(1, 0));
  }

  /** Frees the graphics memory when the view closes; it is filled again when the building is shown the next time. */
  release() {
    this.dropOutlines();
    this.openRoom([]);
    this.made?.release();
    for (const l of [...this.facade, ...this.inside()]) {
      l.object.geometry.dispose();
      const m = l.object.material as THREE.MeshStandardMaterial;
      for (const t of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap, m.emissiveMap]) t?.dispose();
      m.dispose();
    }
  }
}

function floorOf(o: THREE.Object3D): string | null {
  for (let n: THREE.Object3D | null = o; n; n = n.parent) if (n.userData?.kind === 'floor') return String(n.userData.floor_key);
  return null;
}

const models = new WeakMap<THREE.Object3D, BuildingModel>();
export function buildingModel(scene: THREE.Object3D): BuildingModel {
  let m = models.get(scene);
  if (!m) { m = new BuildingModel(scene); models.set(scene, m); }
  return m;
}
