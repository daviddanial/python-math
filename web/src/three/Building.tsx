import * as THREE from 'three';
import { Fragment, useEffect, useMemo, useRef } from 'react';
import { createPortal } from '@react-three/fiber';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import { KTX2Loader } from 'three-stdlib'; // same loader family drei's useGLTF uses
import { NIGHT, NIGHT_BG, applyNight, nightEnv, patchLitWindows } from './Night';
import { WalkController, type WalkFloor, type WalkRequest } from './Walk';

/** unitNumber = the unit shown (after links); modelUnit = the model piece clicked; shapeId = a drawn shape. */
export type Pick = { kind: 'unit'; unitNumber: string; floorKey: string; modelUnit?: string; shapeId?: string } | { kind: 'floor'; floorKey: string };
export interface MapLink { modelUnit: string; unitId: string | null; unitNumber: string | null; hidden: boolean }
export interface MapShape { id: string; unitId: string; unitNumber: string; floorKey: string; kind: 'room' | 'shelf' | 'area'; points: [number, number][]; baseY: number; height: number }
export interface Draft { floorKey: string; points: [number, number][]; baseY: number; height: number }
/** Click on a floor while drawing: the point in that floor's own frame (x, z) and the slab top (y). */
export type FloorPoint = { floorKey: string; x: number; z: number; slabTop: number };
export type DisplayStatus = 'free' | 'occupied' | 'rent_due_soon' | 'rent_overdue' | 'contract_expired' | 'under_maintenance' | 'unknown';

export const STATUS_COLORS: Record<DisplayStatus, string> = {
  free: '#2e9d5b', occupied: '#4a7bd0', rent_due_soon: '#e0a526', rent_overdue: '#d64545',
  contract_expired: '#8e5bd0', under_maintenance: '#7a7a7a', unknown: '#cccccc',
};

/** 3D looks (owner's pick: soft by default; sharp outlines and blueprint as options; night time, three/Night.tsx). */
export type Look = 'soft' | 'sharp' | 'blueprint' | 'night';
export const LOOKS: { id: Look; label: string; bg: string }[] = [
  { id: 'soft', label: 'Soft', bg: '#eef1f6' }, { id: 'sharp', label: 'Sharp outlines', bg: '#e7ebf1' }, { id: 'blueprint', label: 'Blueprint', bg: '#0e1a33' },
  { id: 'night', label: 'Night', bg: NIGHT_BG },
];
const NAVY = '#1b2c52';
/** Map editor tints: blue keeps its number, amber joins it, red goes off the map. */
const MARK = { keep: '#2563eb', join: '#f59e0b', remove: '#dc2626' } as const;
/** The colour a status shows in a look: soft = lighter, blueprint = only the statuses that need attention are coloured. */
export function lookColor(hex: string, look: Look, status?: string) {
  if (look === 'soft') return '#' + new THREE.Color(hex).lerp(new THREE.Color('#ffffff'), 0.3).getHexString();
  if (look === 'blueprint' && (status === 'occupied' || status === 'unknown' || status === undefined)) return NAVY;
  return hex;
}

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

/** Interior detail (blender/interior_kit.py: atrium railings, columns): shown with its floor, never takes a click. */
export function inInterior(o: THREE.Object3D | null) {
  for (let n = o; n; n = n.parent) if (n.userData?.kind === 'interior') return true;
  return false;
}

/** Part of the architectural facade (glass, aluminium, shop fronts, signs): never recoloured by unit status. */
export function inFacade(o: THREE.Object3D | null) {
  for (let n = o; n; n = n.parent) if (['shell', 'shopfront', 'sign'].includes(n.userData?.kind)) return true;
  return false;
}

/**
 * Sky reflections for glass, metal and polished stone, made here (no HDR download): a gradient sky dome rendered once into a
 * prefiltered environment map per renderer. Only facade materials get it, so unit colours stay exactly as set.
 */
const skyEnvs = new WeakMap<THREE.WebGLRenderer, THREE.Texture>();
function skyEnv(gl: THREE.WebGLRenderer) {
  let t = skyEnvs.get(gl);
  if (t) return t;
  const geo = new THREE.SphereGeometry(100, 48, 24);
  const top = new THREE.Color('#5f95d1'), horizon = new THREE.Color('#e9eef4'), ground = new THREE.Color('#6a6a68');
  const pos = geo.getAttribute('position'), col: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / 100, c = y >= 0 ? horizon.clone().lerp(top, Math.pow(y, 0.6)) : horizon.clone().lerp(ground, Math.min(1, -y * 4));
    col.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const sky = new THREE.Scene();
  sky.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const sun = new THREE.Mesh(new THREE.SphereGeometry(6, 16, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 5.6, 5) }));
  sun.position.set(40, 60, 50);
  sky.add(sun);
  const pm = new THREE.PMREMGenerator(gl);
  t = pm.fromScene(sky, 0.02).texture;
  pm.dispose(); geo.dispose();
  skyEnvs.set(gl, t);
  return t;
}

const floorOrder = (key: string) => (key === 'ground' ? 0 : key.startsWith('b') ? -Number(key.slice(1)) : Number(key));

/**
 * "Sharp" look: dark outlines on every unit and slab edge (EdgesGeometry), full anisotropic filtering on the
 * facade photo texture (no blur at grazing angles) and sRGB colour. Added once per loaded scene.
 */
function sharpen(scene: THREE.Object3D, maxAniso: number) {
  if (scene.userData.sharpened) return;
  scene.userData.sharpened = true;
  const meshes: THREE.Mesh[] = [];
  scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
  for (const mesh of meshes) {
    for (const m of (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshStandardMaterial[]) {
      if (m.map) { m.map.anisotropy = maxAniso; m.map.colorSpace = THREE.SRGBColorSpace; m.map.needsUpdate = true; }
    }
    const name = mesh.name + ' ' + (mesh.parent?.name ?? '');
    if (/GLASS|Photo/i.test(name) || (mesh.material as THREE.Material).transparent) continue;   // no outlines on glass/photos
    if (inFacade(mesh)) continue;   // detailed facade: its own frames and seams are the edges
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 25),
      new THREE.LineBasicMaterial({ color: '#1d2330', transparent: true, opacity: 0.45 }));
    edges.raycast = () => {};          // outlines never steal clicks
    edges.userData.outline = true;
    mesh.add(edges);
  }
}

/** A drawn outline raised to its height, in the floor's frame. Shape (x, -z) extruded along +Z, then turned so it rises along +Y. */
export function shapeGeometry(points: [number, number][], height: number) {
  const sh = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: height, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  return g;
}

function ShapeMesh({ s, color, selected, look, mark }: { s: MapShape; color: string; selected: boolean; look: Look; mark?: keyof typeof MARK }) {
  const glow = look === 'night' && !mark && !selected;
  const geo = useMemo(() => shapeGeometry(s.points, s.height), [s.points, s.height]);
  const edges = useMemo(() => new THREE.EdgesGeometry(geo, 25), [geo]);
  useEffect(() => () => { geo.dispose(); edges.dispose(); }, [geo, edges]);
  return (
    <group position={[0, s.baseY + 0.005, 0]}>
      <mesh geometry={geo} userData={{ kind: 'unit', unit_number: s.unitNumber, floor_key: s.floorKey, shape_id: s.id }}>
        <meshStandardMaterial color={mark ? MARK[mark] : color} emissive={mark ? MARK[mark] : selected ? '#ffffff' : glow ? color : '#000000'} emissiveIntensity={mark || selected ? 0.35 : glow ? 0.28 : 0}
          transparent={s.kind === 'area'} opacity={s.kind === 'area' ? 0.75 : 1} />
      </mesh>
      {(look === 'sharp' || look === 'blueprint') && <lineSegments geometry={edges} raycast={() => null}>
        <lineBasicMaterial color={look === 'blueprint' ? '#cfe0ff' : '#1d2330'} transparent opacity={look === 'blueprint' ? 0.9 : 0.6} /></lineSegments>}
    </group>
  );
}

function DraftMesh({ d, overlayY }: { d: Draft; overlayY: number }) {
  // corners and outline sit on top of the floor's units, so they stay visible in the flat plan view
  const y = Math.max(d.baseY + 0.03, overlayY);
  const line = useMemo(() => new THREE.BufferGeometry().setFromPoints(
    [...d.points, ...(d.points.length > 2 ? [d.points[0]] : [])].map(([x, z]) => new THREE.Vector3(x, y, z))), [d, y]);
  const geo = useMemo(() => (d.points.length > 2 ? shapeGeometry(d.points, d.height) : null), [d]);
  const outline = useMemo(() => { const l = new THREE.Line(line, new THREE.LineBasicMaterial({ color: '#d97706' })); l.raycast = () => {}; return l; }, [line]);
  return (
    <group raycast={() => null}>
      {geo && <mesh geometry={geo} position={[0, d.baseY + 0.01, 0]} raycast={() => null}>
        <meshStandardMaterial color="#f5b700" transparent opacity={0.45} depthWrite={false} /></mesh>}
      <primitive object={outline} />
      {d.points.map(([x, z], i) => (
        <mesh key={i} position={[x, y + 0.02, z]} raycast={() => null}>
          <sphereGeometry args={[i === 0 ? 0.25 : 0.18, 12, 12]} /><meshBasicMaterial color={i === 0 ? '#b45309' : '#f59e0b'} />
        </mesh>
      ))}
    </group>
  );
}

export function Building({ url, status, selected, cutawayAbove, hideShell, onPick, onInfo, palette = STATUS_COLORS,
  links = [], shapes = [], draft = null, onFloorPoint, onFloorPointerDown, onFloorPointerMove, onFloorPointerUp, look = 'soft', planFloor = null,
  labels = false, floorNames = {}, marks, walk = null, onWalk }: {
  look?: Look;
  walk?: WalkRequest | null;     // eye-level walk through the building (three/Walk.tsx); null = the usual view
  onWalk?: (floorKey: string) => void; // the floor the walk is on
  planFloor?: string | null;     // drawing: look straight down on this floor, with a 1 m grid
  links?: MapLink[];             // model piece → another unit (merged) or hidden
  shapes?: MapShape[];           // outlines drawn in the 3D editor (closed alley, shelves, extra area)
  draft?: Draft | null;          // the outline being drawn right now
  onFloorPoint?: (p: FloorPoint) => void; // drawing mode: clicks give floor points instead of picks
  onFloorPointerDown?: (p: FloorPoint) => void;  // pencil tool: press on the floor
  onFloorPointerMove?: (p: FloorPoint) => void;  // pencil tool: drag across the floor
  onFloorPointerUp?: () => void;
  labels?: boolean;              // red unit numbers (+ floor names) shown on the 3D model
  marks?: Record<string, 'keep' | 'join' | 'remove'>; // map editor: pieces tinted (key = model piece or "shape:<id>")
  floorNames?: Record<string, string>;
  palette?: Record<string, string>; // colours per status (the visitor page uses free = green, everything else grey)
  url: string;
  status: Record<string, DisplayStatus>;
  selected: Pick | null;
  cutawayAbove: string | null;   // hide floors above this floor key (null = show all)
  hideShell: boolean;            // hide facade/roof so interior units are visible
  onPick: (p: Pick | null) => void;
  onInfo?: (info: { geometrySource: string; modelUnits: string[]; hasFacade: boolean }) => void; // "rough" = no-AutoCAD approximate layout (cad/rough_to_layout.py)
}) {
  const walking = !!walk;
  const gl = useThree((s) => s.gl);
  // Decoders are served from our own origin (web/scripts/copy-decoders.mjs) — no CDN needed.
  const { scene } = useGLTF(url, '/draco/', true, (loader) => {
    loader.setKTX2Loader(new KTX2Loader().setTranscoderPath('/basis/').detectSupport(gl));
  });

  const index = useMemo(() => {
    sharpen(scene, gl.capabilities.getMaxAnisotropy());
    const units = new Map<string, THREE.MeshStandardMaterial[]>();
    const unitMeshes = new Map<string, THREE.Object3D[]>();
    const floorObjs = new Map<string, THREE.Object3D>();
    const outlines: THREE.LineSegments[] = [];
    const structure: { m: THREE.MeshStandardMaterial; orig: THREE.Color }[] = []; // slabs and corridors (blueprint turns them navy)
    const unitFloor = new Map<string, string>();
    const floors: THREE.Object3D[] = [];
    const shells: THREE.Object3D[] = [];
    let geometrySource = 'cad';
    let hasFacade = false;   // detailed facade from blender/facade_kit.py (not just the plain glass box)
    const facadeMats = new Set<THREE.Material>();
    const interiorMats = new Set<THREE.Material>();   // atrium, alley: their lamps glow brighter at night
    const otherMats = new Set<THREE.Material>();
    scene.traverse((o) => { // materials used outside the facade: the facade gets its own copies, so a cut never touches them
      const m = (o as THREE.Mesh).isMesh && !inFacade(o) ? (o as THREE.Mesh).material : null;
      if (m) (Array.isArray(m) ? m : [m]).forEach((x) => otherMats.add(x));
    });
    const own = new Map<THREE.Material, THREE.Material>();
    scene.traverse((o) => {
      if (o.userData?.facade_kit || o.userData?.kind === 'shopfront') hasFacade = true;
      if (o.userData?.kind === 'building' && o.userData.geometry_source) geometrySource = String(o.userData.geometry_source);
      if (o.userData?.kind === 'floor') { floors.push(o); floorObjs.set(String(o.userData.floor_key), o); }
      if (o.userData?.kind === 'shell' || o.userData?.kind === 'shopfront') shells.push(o);   // "Hide facade" hides both
      if (o.userData?.outline) { outlines.push(o as THREE.LineSegments); return; }
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (mesh.parent?.userData?.outline) return;
      if (/^(SLAB|COMMON)_/.test(mesh.name) || /^(SLAB|COMMON)_/.test(mesh.parent?.name ?? '')) {
        for (const m of (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshStandardMaterial[])
          if (m.color && !structure.some((x) => x.m === m)) structure.push({ m, orig: m.color.clone() });
      }
      if (inInterior(mesh)) {   // railings and columns: a click goes to the unit behind
        mesh.raycast = () => {};
        (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((m) => interiorMats.add(m));
        return;
      }
      if (inFacade(mesh)) {   // reflections on glass and aluminium; shop fronts stay clickable, the rest never steals clicks
        const mine = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((m) => {
          if (!otherMats.has(m)) return m;
          if (!own.has(m)) own.set(m, m.clone());
          return own.get(m)!;
        });
        mesh.material = Array.isArray(mesh.material) ? mine : mine[0];
        mine.forEach((m) => facadeMats.add(m));
        for (const m of mine as THREE.MeshStandardMaterial[])   // polished stone too: black granite reflects the sky, or it reads as a hole
          if (m.isMeshStandardMaterial && (m.metalness > 0.05 || m.transparent || m.roughness < 0.35)) { m.envMap = skyEnv(gl); m.needsUpdate = true; }
        if (!resolvePick(mesh)) mesh.raycast = () => {};
        return;
      }
      const pick = resolvePick(mesh);
      if (!pick) { mesh.raycast = () => {}; return; } // shell, roof, glass never steal clicks
      if (pick.kind !== 'unit') return;
      const mats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((m) => (m as THREE.MeshStandardMaterial).clone());
      mesh.material = mats.length === 1 ? mats[0] : mats; // clone: highlight on one unit never bleeds into another
      units.set(pick.unitNumber, [...(units.get(pick.unitNumber) ?? []), ...mats]);
      unitMeshes.set(pick.unitNumber, [...(unitMeshes.get(pick.unitNumber) ?? []), mesh]);
      unitFloor.set(pick.unitNumber, pick.floorKey);
    });
    // slab top per floor (floor frame): drawings sit on it, even when the click landed on a unit's roof
    const slabTop = new Map<string, number>();
    const floorBox = new Map<string, THREE.Box3>(); // floor frame: slab + units (grid size, top of the units)
    for (const [k, f] of floorObjs) {
      f.updateWorldMatrix(true, true);
      const inv = new THREE.Matrix4().copy(f.matrixWorld).invert();
      let top = -Infinity;
      f.traverse((c) => {
        if (!(c as THREE.Mesh).isMesh || !/^SLAB_/.test(c.name + (c.parent?.name ?? ''))) return;
        const b = new THREE.Box3().setFromObject(c).applyMatrix4(inv);
        top = Math.max(top, b.max.y);
      });
      slabTop.set(k, Number.isFinite(top) ? top : 0);
      const all = new THREE.Box3();
      f.traverse((c) => { if ((c as THREE.Mesh).isMesh && !c.userData.outline) all.union(new THREE.Box3().setFromObject(c).applyMatrix4(inv)); });
      floorBox.set(k, all);
    }
    // where each floor ends (world height): the next floor's level. The facade is cut there when one floor is chosen.
    const order = [...floorObjs.keys()].sort((a, b) => floorOrder(a) - floorOrder(b));
    const floorTop = new Map<string, number>();
    order.forEach((k, i) => {
      const nxt = order[i + 1] ? floorObjs.get(order[i + 1]) : null;
      floorTop.set(k, nxt ? nxt.getWorldPosition(new THREE.Vector3()).y : Infinity);
    });
    // night: offices lit here and there behind the tower glass and in the punched windows (three/Night.tsx)
    for (const m of facadeMats) if (/^MAT_(CW_INTERIOR|WINDOW_GLASS)/.test(m.name)) patchLitWindows(m as THREE.MeshStandardMaterial, 'tower');
    return { units, unitMeshes, unitFloor, floors, floorObjs, shells, slabTop, floorBox, geometrySource, outlines, structure,
      hasFacade, facadeMats: [...facadeMats], interiorMats: [...interiorMats], floorTop };
  }, [scene]);

  useEffect(() => { onInfo?.({ geometrySource: index.geometrySource, modelUnits: [...index.units.keys()], hasFacade: index.hasFacade }); }, [index]);

  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as OrbitControlsImpl | null;
  useEffect(() => { // flat plan: camera straight above the floor, no rotating (pan and zoom still work)
    const f = planFloor ? index.floorObjs.get(planFloor) : null;
    if (!controls) return;
    if (!f) { controls.enableRotate = true; return; }
    const box = new THREE.Box3().setFromObject(f), c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
    const span = Math.max(size.x, size.z);
    camera.position.set(c.x, box.max.y + span * 1.15 + 5, c.z + 0.01);
    controls.target.set(c.x, box.min.y, c.z);
    controls.enableRotate = false;
    controls.update();
    return () => { controls.enableRotate = true; };
  }, [planFloor, index, controls, camera]);
  // Choosing a floor (strip, dashboard list) moves the camera up over that floor, so the cut floor is seen from above;
  // "All" goes back to a low three-quarter view of the whole building. 0.45 s ease-out; instant with "reduce motion".
  const fly = useRef<{ p0: THREE.Vector3; p1: THREE.Vector3; c0: THREE.Vector3; c1: THREE.Vector3; start: number } | null>(null);
  const firstCut = useRef(true);
  useEffect(() => {
    if (firstCut.current) { firstCut.current = false; if (cutawayAbove === null) return; }   // first view: Bounds frames the building
    if (planFloor || !controls) return;
    const obj = cutawayAbove ? index.floorObjs.get(cutawayAbove) : scene;
    if (!obj) return;
    const box = new THREE.Box3().setFromObject(obj);
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3()), r = box.getBoundingSphere(new THREE.Sphere()).radius;
    const dir = camera.position.clone().sub(controls.target).setY(0);
    if (dir.lengthSq() < 1e-6) dir.set(1, 0, 1);
    dir.normalize();
    const elev = THREE.MathUtils.degToRad(cutawayAbove ? 52 : 26);
    const cam = camera as THREE.PerspectiveCamera;
    const vfov = THREE.MathUtils.degToRad(cam.fov ?? 45);
    const fov = Math.min(vfov, 2 * Math.atan(Math.tan(vfov / 2) * (cam.aspect || 1)));   // a narrow canvas: fit the width
    const dist = (r * 1.12) / Math.sin(fov / 2);
    const p1 = c.clone().add(new THREE.Vector3(dir.x * Math.cos(elev), Math.sin(elev), dir.z * Math.cos(elev)).multiplyScalar(dist));
    fly.current = { p0: camera.position.clone(), p1, c0: controls.target.clone(), c1: c, start: performance.now() };
  }, [cutawayAbove]);
  useFrame(() => {
    const f = fly.current;
    if (!f || !controls) return;
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t = still ? 1 : Math.min(1, (performance.now() - f.start) / 450);
    const e = 1 - Math.pow(1 - t, 3);
    camera.position.lerpVectors(f.p0, f.p1, e);
    controls.target.lerpVectors(f.c0, f.c1, e);
    controls.update();
    if (t >= 1) fly.current = null;
  });
  const grid = useMemo(() => {
    const b = planFloor ? index.floorBox.get(planFloor) : null;
    if (!b || b.isEmpty()) return null;
    const size = Math.ceil(Math.max(b.max.x - b.min.x, b.max.z - b.min.z)) + 4;
    const g = new THREE.GridHelper(size, size, '#5b6b85', '#aab4c4');
    g.position.set((b.min.x + b.max.x) / 2, b.max.y + 0.04, (b.min.z + b.max.z) / 2);
    g.raycast = () => {};
    (g.material as THREE.Material).transparent = true; (g.material as THREE.Material).opacity = 0.7;
    return g;
  }, [planFloor, index]);

  const linkOf = useMemo(() => new Map(links.map((l) => [l.modelUnit, l])), [links]);
  /** The unit a model piece shows: its own number, the unit it was linked to, or null = hidden. */
  const shownAs = (modelUnit: string) => { const l = linkOf.get(modelUnit); return l ? (l.hidden ? null : l.unitNumber) : modelUnit; };

  useEffect(() => {
    index.units.forEach((mats, modelUnit) => {
      const unit = shownAs(modelUnit);
      index.unitMeshes.get(modelUnit)?.forEach((m) => { m.visible = unit !== null; });
      if (unit === null) return;
      const mk = marks?.[modelUnit];
      mats.forEach((m) => {
      if (mk) { m.color.set(MARK[mk]); m.emissive.set(MARK[mk]); m.emissiveIntensity = 0.35; return; }   // the editor's steps
      m.color.set(lookColor(palette[status[unit] ?? 'unknown'] ?? palette.unknown ?? '#cccccc', look, status[unit] ?? 'unknown'));
      const isSel = selected?.kind === 'unit' && selected.unitNumber === unit;
      const onSelFloor = selected?.kind === 'floor' && index.unitFloor.get(unit) === selected.floorKey;
      const glow = look === 'night' && !isSel && !onSelFloor;   // night: each unit glows softly in its status colour (less up close)
      if (glow) m.emissive.copy(m.color); else m.emissive.set(isSel || onSelFloor ? '#ffffff' : '#000000');
      m.emissiveIntensity = isSel ? 0.35 : onSelFloor ? 0.15 : glow ? (walking ? 0.1 : 0.28) : 0;
      });
    });
  }, [index, status, selected, palette, linkOf, look, marks, walking]);

  useEffect(() => {   // night: lamps, lit shops and sign boards (still blank), night reflections; day puts everything back
    const night = look === 'night';
    NIGHT.value = night ? 1 : 0;
    applyNight([...index.facadeMats, ...index.interiorMats], night);
    const env = night ? nightEnv(gl) : skyEnv(gl);
    for (const m of index.facadeMats as THREE.MeshStandardMaterial[]) if (m.envMap && m.envMap !== env) m.envMap = env;
  }, [index, look, gl]);

  useEffect(() => {
    for (const o of index.outlines) {
      o.visible = look === 'sharp' || look === 'blueprint';
      const m = o.material as THREE.LineBasicMaterial;
      m.color.set(look === 'blueprint' ? '#cfe0ff' : '#1d2330'); m.opacity = look === 'blueprint' ? 0.85 : 0.45;
    }
    for (const { m, orig } of index.structure) m.color.copy(look === 'blueprint' ? new THREE.Color('#24375f') : orig);
  }, [index, look]);

  // A floor chosen with the facade on: the facade is cut at the top of that floor (a section), so the floor and its
  // units show from above while the building below keeps its real look. With "Hide facade" the facade goes completely.
  const cut = useMemo(() => new THREE.Plane(new THREE.Vector3(0, -1, 0), 0), []);
  useEffect(() => {
    const cutTo = walking ? null : cutawayAbove, hide = walking ? false : hideShell;   // walking: every floor, the whole facade
    for (const f of index.floors) f.visible = cutTo === null || floorOrder(f.userData.floor_key) <= floorOrder(cutTo);
    for (const s of index.shells) s.visible = !hide;
    const top = cutTo === null ? Infinity : index.floorTop.get(cutTo) ?? Infinity;
    const on = !hide && Number.isFinite(top);
    gl.localClippingEnabled = true;
    cut.constant = on ? top : 0;
    for (const m of index.facadeMats) {
      const had = !!m.clippingPlanes?.length;
      m.clippingPlanes = on ? [cut] : null;
      if (had !== on) m.needsUpdate = true;   // the shader changes only when the cut appears or goes
    }
  }, [index, cutawayAbove, hideShell, gl, cut, walking]);

  const floorPointOf = (e: { object: THREE.Object3D; point: THREE.Vector3 }): FloorPoint | null => {
    // three.js raycasts hidden objects too: a hidden floor above the plan must not take the pencil (the next hit gets it)
    for (let n: THREE.Object3D | null = e.object; n; n = n.parent) if (!n.visible) return null;
    let f: THREE.Object3D | null = e.object;
    while (f && f.userData?.kind !== 'floor') f = f.parent;
    if (!f) return null;
    const key = String(f.userData.floor_key);
    const p = f.worldToLocal(e.point.clone());
    return { floorKey: key, x: Math.round(p.x * 100) / 100, z: Math.round(p.z * 100) / 100, slabTop: index.slabTop.get(key) ?? 0 };
  };

  // red unit numbers (e.g. 301, 302) and floor names drawn as sprites on the 3D model. Walking: the number of each shop
  // on the walk's floor sits on the side of the shop facing you, just above head height, hidden by walls in between.
  const walkFloor = useRef<string | null>(null);
  const walkLabels = useMemo(() => { const g = new THREE.Group(); g.userData.walkIgnore = true; return g; }, []);
  useEffect(() => {
    if (!labels) return;
    const made: THREE.Sprite[] = [];
    const make = (text: string, color: string, size: number, depth = false) => {
      const c = document.createElement('canvas'); c.width = 256; c.height = 128;
      const ctx = c.getContext('2d')!;
      ctx.font = `bold ${text.length > 5 ? 50 : 86}px system-ui, Arial, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 10; ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      ctx.strokeText(text, 128, 66); ctx.fillStyle = color; ctx.fillText(text, 128, 66);
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: depth, depthWrite: false }));
      s.scale.set(size * 2, size, 1); s.renderOrder = 20; s.raycast = () => {};
      return s;
    };
    const box = new THREE.Box3();
    if (walking) {
      index.unitMeshes.forEach((meshes, piece) => {
        const unit = shownAs(piece);
        if (unit === null) return;
        box.makeEmpty(); meshes.forEach((m) => box.expandByObject(m));
        if (box.isEmpty()) return;
        const s = make(unit, '#e02424', 0.42, true);
        s.userData.walk = { box: box.clone(), floorKey: index.unitFloor.get(piece) };
        s.visible = false; walkLabels.add(s); made.push(s);
      });
      return () => { made.forEach((s) => { s.parent?.remove(s); s.material.map?.dispose(); s.material.dispose(); }); };
    }
    index.unitMeshes.forEach((meshes, piece) => {
      const unit = shownAs(piece);   // merged: the unit it is part of; hidden: no label
      if (unit === null) return;
      const fk = index.unitFloor.get(piece); const fo = fk ? index.floorObjs.get(fk) : null;
      if (!fo) return;
      fo.updateWorldMatrix(true, false);
      box.makeEmpty(); meshes.forEach((m) => box.expandByObject(m));
      if (box.isEmpty()) return;
      const ctr = box.getCenter(new THREE.Vector3());
      const pos = new THREE.Vector3(ctr.x, box.max.y + 0.3, ctr.z);
      fo.worldToLocal(pos);
      const s = make(unit, '#e02424', 3.0);
      s.position.copy(pos); fo.add(s); made.push(s);
    });
    index.floorBox.forEach((bx, fk) => {
      const name = floorNames[fk]; if (!name) return;
      const fo = index.floorObjs.get(fk); if (!fo) return;
      const s = make(name, '#123a6b', 3.2);
      s.position.set(bx.min.x + 2.5, bx.max.y + 1.6, bx.max.z + 0.6);
      fo.add(s); made.push(s);
    });
    return () => { made.forEach((s) => { s.parent?.remove(s); s.material.map?.dispose(); s.material.dispose(); }); };
  }, [index, labels, JSON.stringify(floorNames), linkOf, walking]);
  useFrame(({ camera: cam }) => {
    if (!walking || !labels) return;
    const c = cam.position, p = new THREE.Vector3();
    for (const o of walkLabels.children) {
      const w = o.userData.walk as { box: THREE.Box3; floorKey: string };
      p.set(THREE.MathUtils.clamp(c.x, w.box.min.x, w.box.max.x), 0, THREE.MathUtils.clamp(c.z, w.box.min.z, w.box.max.z));
      const dx = c.x - p.x, dz = c.z - p.z, d = Math.hypot(dx, dz);
      o.visible = w.floorKey === walkFloor.current && d > 0.01 && d < 24;
      if (o.visible) o.position.set(p.x + (dx / d) * 0.45, w.box.min.y + 2.55, p.z + (dz / d) * 0.45);
    }
  });
  const walkFloors = useMemo<WalkFloor[]>(() => [...index.floorObjs].map(([key, obj]) => ({ key, obj, slabTop: index.slabTop.get(key) ?? 0 })), [index]);

  return (
    <>
      <primitive
        object={scene}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          // three.js raycasts hidden objects too: skip hits inside a hidden floor/shell/piece and let the next hit through
          for (let n: THREE.Object3D | null = e.object; n; n = n.parent) if (!n.visible) return;
          e.stopPropagation(); // nearest visible pickable hit only
          if (walking) {   // a shop opens; the floor is for walking (three/Walk.tsx); a drag was looking round
            if (e.delta > 6) return;
            const p = resolvePick(e.object);
            if (p?.kind === 'unit') { if (p.shapeId) onPick(p); else { const u = shownAs(p.unitNumber); if (u) onPick({ ...p, unitNumber: u, modelUnit: p.unitNumber }); } }
            return;
          }
          if (onFloorPoint) {
            let f: THREE.Object3D | null = e.object;
            while (f && f.userData?.kind !== 'floor') f = f.parent;
            if (!f) return;
            const key = String(f.userData.floor_key);
            const p = f.worldToLocal(e.point.clone());
            onFloorPoint({ floorKey: key, x: Math.round(p.x * 100) / 100, z: Math.round(p.z * 100) / 100, slabTop: index.slabTop.get(key) ?? 0 });
            return;
          }
          const p = resolvePick(e.object);
          if (p?.kind === 'unit' && !p.shapeId) { const u = shownAs(p.unitNumber); onPick(u ? { ...p, unitNumber: u, modelUnit: p.unitNumber } : null); }
          else onPick(p);
        }}
        onPointerMissed={() => { if (!onFloorPoint && !walking) onPick(null); }}
        // pencil only: without these handlers three.js does not raycast the whole model on every mouse move
        onPointerDown={onFloorPointerDown ? (e: ThreeEvent<PointerEvent>) => { const fp = floorPointOf(e); if (fp) { e.stopPropagation(); onFloorPointerDown(fp); } } : undefined}
        onPointerMove={onFloorPointerMove ? (e: ThreeEvent<PointerEvent>) => { const fp = floorPointOf(e); if (fp) onFloorPointerMove(fp); } : undefined}
        onPointerUp={onFloorPointerUp ? () => { onFloorPointerUp(); } : undefined}
      />
      {walk && <WalkController root={scene} floors={walkFloors} req={walk} isShop={(o) => resolvePick(o)?.kind === 'unit'}
        onFloor={(k) => { walkFloor.current = k; onWalk?.(k); }} />}
      {walk && labels && <primitive object={walkLabels} />}
      {shapes.map((s) => {
        const f = index.floorObjs.get(s.floorKey);
        return f ? <Fragment key={s.id}>{createPortal(<ShapeMesh s={s} look={look}
          color={lookColor(palette[status[s.unitNumber] ?? 'unknown'] ?? palette.unknown ?? '#cccccc', look, status[s.unitNumber] ?? 'unknown')}
          selected={selected?.kind === 'unit' && selected.unitNumber === s.unitNumber} mark={marks?.[`shape:${s.id}`]} />, f)}</Fragment> : null;
      })}
      {draft && index.floorObjs.get(draft.floorKey) && createPortal(<DraftMesh d={draft} overlayY={planFloor ? (index.floorBox.get(draft.floorKey)?.max.y ?? 0) + 0.06 : 0} />, index.floorObjs.get(draft.floorKey)!)}
      {grid && planFloor && index.floorObjs.get(planFloor) && createPortal(<primitive object={grid} />, index.floorObjs.get(planFloor)!)}
    </>
  );
}

/** Ground context around the building (site.glb built with Sculta from OpenStreetMap): roads, kerbs, islands, neighbours.
 *  At night (three/Night.tsx) the neighbours get lit windows, drawn by the shader.
 *  A quiet backdrop: never clickable, its colours pulled toward the page background (more in the dark Blueprint look)
 *  so the building stays the subject, and its far edges fade into the background with a fog that follows the camera. */
export function SiteLayer({ url, bg }: { url: string; bg?: string }) {
  const { scene } = useGLTF(url);
  useMemo(() => {
    const toward = bg ? new THREE.Color(bg) : null;
    const k = toward && toward.getHSL({ h: 0, s: 0, l: 0 }).l < 0.3 ? 0.6 : 0.35;
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.raycast = () => {};
      for (const mat of (Array.isArray(m.material) ? m.material : [m.material]) as THREE.MeshStandardMaterial[]) {
        if (!mat.color) continue;
        if (!mat.userData.builtColor) mat.userData.builtColor = mat.color.clone();   // as built, before any look
        mat.color.copy(mat.userData.builtColor as THREE.Color);
        if (toward) mat.color.lerp(toward, k);
        if (/^context_/.test(mat.name)) patchLitWindows(mat, 'site');   // the neighbours: some windows lit at night
      }
    });
  }, [scene, bg]);
  return <><primitive object={scene} />{bg && <SiteFog color={bg} />}</>;
}

/** Fog in the background colour, starting beyond the building whatever the zoom: the 440 m site ends softly. */
function SiteFog({ color }: { color: string }) {
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as { target?: THREE.Vector3 } | null;
  useEffect(() => {
    const f = new THREE.Fog(color, 200, 600);
    scene.fog = f;
    return () => { if (scene.fog === f) scene.fog = null; };
  }, [scene, color]);
  useFrame(() => {
    const f = scene.fog as THREE.Fog | null;
    if (!f) return;
    const d = controls?.target ? camera.position.distanceTo(controls.target) : camera.position.length();
    f.near = d * 1.25 + 30;   // the building (about 80 m long) stays clear of it
    f.far = d * 2.6 + 160;
  });
  return null;
}
