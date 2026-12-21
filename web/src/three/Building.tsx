import * as THREE from 'three';
import { Fragment, useEffect, useMemo } from 'react';
import { createPortal } from '@react-three/fiber';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import { KTX2Loader } from 'three-stdlib'; // same loader family drei's useGLTF uses
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'; // reflections for the glass (no network)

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

/** glTF extras arrive as userData. Multi-material objects become Groups of child meshes, so walk up from the hit mesh. */
export function resolvePick(o: THREE.Object3D | null): Pick | null {
  for (let n = o; n; n = n.parent) {
    const x = n.userData;
    if (x?.kind === 'unit') return { kind: 'unit', unitNumber: String(x.unit_number), floorKey: String(x.floor_key),
      ...(x.shape_id ? { shapeId: String(x.shape_id) } : { modelUnit: String(x.unit_number) }) };
    if (x?.kind === 'floor') return { kind: 'floor', floorKey: String(x.floor_key) };
  }
  return null;
}

const floorOrder = (key: string) => (key === 'ground' ? 0 : key.startsWith('b') ? -Number(key.slice(1)) : Number(key));

/** Lighter palette for the "soft" 3D look (pick: soft, no outlines). */
export const SOFT_COLORS: Record<DisplayStatus, string> = {
  free: '#8fceaa', occupied: '#9fb7e6', rent_due_soon: '#f1cf86', rent_overdue: '#ec9a9a',
  contract_expired: '#c3a8e6', under_maintenance: '#b4bac4', unknown: '#d7dce4',
};

/** Procedural facade look for rough (no-CAD) models — colours and patterns taken from the building
 *  photos (white slab bands, warm lit shopfronts, green-glass tower ribbons); no photo textures. */
function facadeCanvas(kind: 'podium' | 'tower', storeys: number): HTMLCanvasElement {
  const W = 1024;
  const SH = 64;
  const H = SH * storeys;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d')!;
  let seed = 987654321;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  if (kind === 'tower') {
    // Blue-teal glass curtain wall (sky reflection) with staggered white bands, as on the real tower.
    const g0 = ctx.createLinearGradient(0, 0, 0, H);
    g0.addColorStop(0, '#4aa8c2'); g0.addColorStop(0.5, '#2f8aa8'); g0.addColorStop(1, '#1f6f8b');
    ctx.fillStyle = g0; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(14,38,50,0.42)'; ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 32) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let i = 0; i <= storeys; i++) { const y = i * SH; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    const bandSets: [number, number][][] = [
      [[0, 0.62]], [[0, 0.34]], [[0.16, 0.5]], [[0, 0.86]], [[0, 0.24]], [[0.28, 0.55]], [[0, 0.72]], [[0, 0.42]],
    ];
    for (let i = 0; i < storeys; i++) {
      const y = H - (i + 1) * SH;
      const segs = bandSets[i % bandSets.length];
      for (const [x0, w] of segs) {
        ctx.fillStyle = '#eef1ee';
        ctx.fillRect(x0 * W, y + SH * 0.24, w * W, SH * 0.20);
        ctx.fillStyle = 'rgba(90,110,112,0.25)';
        ctx.fillRect(x0 * W, y + SH * 0.44, w * W, 2);
      }
    }
    // white solid end walls (the tower's two ends are white panel cladding)
    for (const x0 of [0, W * 0.92]) {
      ctx.fillStyle = '#edf0ec'; ctx.fillRect(x0, 0, W * 0.08, H);
      ctx.strokeStyle = 'rgba(120,130,128,0.35)'; ctx.lineWidth = 1;
      for (let yy = 0; yy <= H; yy += SH / 3) { ctx.beginPath(); ctx.moveTo(x0, yy); ctx.lineTo(x0 + W * 0.08, yy); ctx.stroke(); }
    }
    ctx.strokeStyle = 'rgba(120,130,128,0.4)'; ctx.lineWidth = 1;   // vertical seam in the white-wall swatch
    ctx.beginPath(); ctx.moveTo(W * 0.04, 0); ctx.lineTo(W * 0.04, H); ctx.stroke();
    ctx.fillStyle = '#1b2930'; ctx.fillRect(0, 0, W, 7);   // dark roof-edge band
  } else {
    ctx.fillStyle = '#1d2226'; ctx.fillRect(0, 0, W, H);
    const bands = ['#ffd98a', '#ffe8b8', '#fff4dc', '#ffcf73', '#ffddab', '#d7ecff', '#ffd09a'];
    const signColors = ['#b5121b', '#f1f1f1', '#12924a', '#0b4f9e', '#111111', '#e0b100'];
    for (let i = 0; i < storeys; i++) {
      const y = H - (i + 1) * SH;
      if (i === storeys - 1) {   // top podium store: green-glass box (as on the real podium roof)
        const g = ctx.createLinearGradient(0, y, 0, y + SH);
        g.addColorStop(0, '#63b39a'); g.addColorStop(0.5, '#3f8a72'); g.addColorStop(1, '#2a5a48');
        ctx.fillStyle = g; ctx.fillRect(0, y, W, SH);
        ctx.strokeStyle = 'rgba(16,26,32,0.65)'; ctx.lineWidth = 2;
        for (let x = 0; x <= W; x += 48) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + SH); ctx.stroke(); }
        for (let ry = 1; ry <= 3; ry++) { ctx.beginPath(); ctx.moveTo(0, y + (SH * ry) / 4); ctx.lineTo(W, y + (SH * ry) / 4); ctx.stroke(); }
        ctx.fillStyle = 'rgba(255,230,170,0.20)';
        for (let x = 0; x < W; x += 48) if (rnd() < 0.35) ctx.fillRect(x + 2, y + 2, 44, SH - 4);
        continue;
      }
      ctx.fillStyle = '#1c2227'; ctx.fillRect(0, y, W, SH);
      const bw = 64;
      for (let x = 0; x < W; x += bw) {
        const lit = rnd() < 0.86;
        if (lit) {
          ctx.fillStyle = bands[Math.floor(rnd() * bands.length)];
          ctx.fillRect(x + 3, y + SH * 0.30, bw - 6, SH * 0.63);
          ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(x + bw / 2, y + SH * 0.30); ctx.lineTo(x + bw / 2, y + SH * 0.93); ctx.stroke();
          ctx.fillStyle = 'rgba(90,60,30,0.25)';
          ctx.fillRect(x + 5, y + SH * 0.72, bw - 10, SH * 0.15);
        } else {
          ctx.fillStyle = '#27313a'; ctx.fillRect(x + 3, y + SH * 0.30, bw - 6, SH * 0.63);
        }
        if (rnd() < 0.6) {
          ctx.fillStyle = signColors[Math.floor(rnd() * signColors.length)];
          ctx.fillRect(x + 5, y + SH * 0.17, bw - 10, SH * 0.11);
        }
      }
      ctx.fillStyle = '#ecefe9'; ctx.fillRect(0, y, W, SH * 0.16);
      ctx.fillStyle = 'rgba(0,0,0,0.22)'; ctx.fillRect(0, y + SH * 0.16, W, 2);
      ctx.strokeStyle = 'rgba(200,214,218,0.85)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(0, y + SH * 0.30); ctx.lineTo(W, y + SH * 0.30); ctx.stroke();
    }
  }
  return c;
}

/** Paint a rough model's shell with the procedural facade; UVs in world space (optimized GLBs quantize positions). */
function paintFacade(mesh: THREE.Mesh) {
  mesh.updateWorldMatrix(true, false);
  const box = new THREE.Box3().setFromObject(mesh);
  const size = new THREE.Vector3();
  box.getSize(size);
  const height = Math.max(1, size.y);
  const storeys = Math.max(1, Math.round(height / 3.8));
  const kind: 'podium' | 'tower' = size.x * size.z < 1000 ? 'tower' : 'podium';
  const geom = mesh.geometry;
  const g = geom.index ? geom.toNonIndexed() : geom;
  const pos = g.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  const a = new THREE.Vector3(); const b = new THREE.Vector3(); const c = new THREE.Vector3();
  const e1 = new THREE.Vector3(); const e2 = new THREE.Vector3(); const n = new THREE.Vector3();
  const dx = Math.max(1e-6, size.x); const dz = Math.max(1e-6, size.z);
  for (let t = 0; t < pos.count; t += 3) {
    a.fromBufferAttribute(pos, t).applyMatrix4(mesh.matrixWorld);
    b.fromBufferAttribute(pos, t + 1).applyMatrix4(mesh.matrixWorld);
    c.fromBufferAttribute(pos, t + 2).applyMatrix4(mesh.matrixWorld);
    e1.subVectors(b, a); e2.subVectors(c, a); n.crossVectors(e1, e2);
    const side = Math.abs(n.x) > Math.abs(n.z);
    const whiteWall = kind === 'tower' && side;   // the tower's end walls are white panel cladding (see photo)
    [a, b, c].forEach((p, k) => {
      const s = side ? (p.z - box.min.z) / dz : (p.x - box.min.x) / dx;
      uv[(t + k) * 2] = whiteWall ? 0.02 + s * 0.04 : s;
      uv[(t + k) * 2 + 1] = (p.y - box.min.y) / height;
    });
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  mesh.geometry = g;
  const tex = new THREE.CanvasTexture(facadeCanvas(kind, storeys));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  mesh.material = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, metalness: 0.02 });
}

/**
 * "Sharp" look: dark outlines on every unit and slab edge (EdgesGeometry), full anisotropic filtering on the
 * facade photo texture (no blur at grazing angles) and sRGB colour. Added once per loaded scene.
 */
function sharpen(scene: THREE.Object3D, maxAniso: number) {
  if (scene.userData.sharpened) return;
  scene.userData.sharpened = true;
  const meshes: THREE.Mesh[] = [];
  const outlineList: THREE.LineSegments[] = [];
  scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
  for (const mesh of meshes) {
    for (const m of (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshStandardMaterial[]) {
      if (m.map) { m.map.anisotropy = maxAniso; m.map.colorSpace = THREE.SRGBColorSpace; m.map.needsUpdate = true; }
    }
    const name = mesh.name + ' ' + (mesh.parent?.name ?? '');
    if (/GLASS|Photo/i.test(name) || (mesh.material as THREE.Material).transparent) continue;   // no outlines on glass/photos
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 25),
      new THREE.LineBasicMaterial({ color: '#1d2330', transparent: true, opacity: 0.45 }));
    edges.raycast = () => {};          // outlines never steal clicks
    edges.userData.outline = true;
    outlineList.push(edges);
    mesh.add(edges);
  }
  scene.userData.outlines = outlineList;
}

/** A drawn outline raised to its height, in the floor's frame. Shape (x, -z) extruded along +Z, then turned so it rises along +Y. */
export function shapeGeometry(points: [number, number][], height: number) {
  const sh = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: height, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  return g;
}

function ShapeMesh({ s, color, selected }: { s: MapShape; color: string; selected: boolean }) {
  const geo = useMemo(() => shapeGeometry(s.points, s.height), [s.points, s.height]);
  const edges = useMemo(() => new THREE.EdgesGeometry(geo, 25), [geo]);
  useEffect(() => () => { geo.dispose(); edges.dispose(); }, [geo, edges]);
  return (
    <group position={[0, s.baseY + 0.005, 0]}>
      <mesh geometry={geo} userData={{ kind: 'unit', unit_number: s.unitNumber, floor_key: s.floorKey, shape_id: s.id }}>
        <meshStandardMaterial color={color} emissive={selected ? '#ffffff' : '#000000'} emissiveIntensity={selected ? 0.35 : 0}
          transparent={s.kind === 'area'} opacity={s.kind === 'area' ? 0.75 : 1} />
      </mesh>
      <lineSegments geometry={edges} raycast={() => null}><lineBasicMaterial color="#1d2330" transparent opacity={0.6} /></lineSegments>
    </group>
  );
}

function DraftMesh({ d }: { d: Draft }) {
  const line = useMemo(() => new THREE.BufferGeometry().setFromPoints(
    [...d.points, ...(d.points.length > 2 ? [d.points[0]] : [])].map(([x, z]) => new THREE.Vector3(x, d.baseY + 0.03, z))), [d]);
  const geo = useMemo(() => (d.points.length > 2 ? shapeGeometry(d.points, d.height) : null), [d]);
  const outline = useMemo(() => { const l = new THREE.Line(line, new THREE.LineBasicMaterial({ color: '#d97706' })); l.raycast = () => {}; return l; }, [line]);
  return (
    <group raycast={() => null}>
      {geo && <mesh geometry={geo} position={[0, d.baseY + 0.01, 0]} raycast={() => null}>
        <meshStandardMaterial color="#f5b700" transparent opacity={0.45} depthWrite={false} /></mesh>}
      <primitive object={outline} />
      {d.points.map(([x, z], i) => (
        <mesh key={i} position={[x, d.baseY + 0.05, z]} raycast={() => null}>
          <sphereGeometry args={[i === 0 ? 0.25 : 0.18, 12, 12]} /><meshBasicMaterial color={i === 0 ? '#b45309' : '#f59e0b'} />
        </mesh>
      ))}
    </group>
  );
}

export function Building({ url, status, selected, cutawayAbove, hideShell, onPick, onInfo, palette = STATUS_COLORS,
  links = [], shapes = [], draft = null, onFloorPoint, onFloorPointerDown, onFloorPointerMove, onFloorPointerUp, look = 'soft', planFloor = null }: {
  look?: 'soft' | 'blueprint' | 'sharp';   // 3D look preference: soft (no outlines) | blueprint (dark + white lines) | sharp (as before)
  planFloor?: string | null;               // flat floor-plan view (top-down + 1 m grid) while drawing that floor
  links?: MapLink[];             // model piece → another unit (merged) or hidden
  shapes?: MapShape[];           // outlines drawn in the 3D editor (closed alley, shelves, extra area)
  draft?: Draft | null;          // the outline being drawn right now
  onFloorPoint?: (p: FloorPoint) => void; // drawing mode: clicks give floor points instead of picks
  onFloorPointerDown?: (p: FloorPoint) => void;  // pencil tool: press on the floor
  onFloorPointerMove?: (p: FloorPoint) => void;  // pencil tool: drag across the floor
  onFloorPointerUp?: () => void;
  palette?: Record<string, string>; // colours per status (the visitor page uses free = green, everything else grey)
  url: string;
  status: Record<string, DisplayStatus>;
  selected: Pick | null;
  cutawayAbove: string | null;   // hide floors above this floor key (null = show all)
  hideShell: boolean;            // hide facade/roof so interior units are visible
  onPick: (p: Pick | null) => void;
  onInfo?: (info: { geometrySource: string; modelUnits: string[]; center?: [number, number, number]; size?: [number, number, number] }) => void; // "rough" = no-AutoCAD approximate layout (cad/rough_to_layout.py)
}) {
  const gl = useThree((s) => s.gl);
  const rscene = useThree((s) => s.scene);
  useEffect(() => { // studio environment so metallic/glass facade materials reflect light instead of rendering black
    const pm = new THREE.PMREMGenerator(gl);
    const tex = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    rscene.environment = tex;
    rscene.environmentIntensity = 0.75;
    pm.dispose();
    return () => { rscene.environment = null; tex.dispose(); };
  }, [gl, rscene]);
  // Decoders are served from our own origin (web/scripts/copy-decoders.mjs) — no CDN needed.
  const { scene } = useGLTF(url, '/draco/', true, (loader) => {
    loader.setKTX2Loader(new KTX2Loader().setTranscoderPath('/basis/').detectSupport(gl));
  });

  const index = useMemo(() => {
    sharpen(scene, gl.capabilities.getMaxAnisotropy());
    const units = new Map<string, THREE.MeshStandardMaterial[]>();
    const unitMeshes = new Map<string, THREE.Object3D[]>();
    const floorObjs = new Map<string, THREE.Object3D>();
    const unitFloor = new Map<string, string>();
    const floors: THREE.Object3D[] = [];
    const shells: THREE.Object3D[] = [];
    let geometrySource = 'cad';
    scene.traverse((o) => {
      if (o.userData?.kind === 'building' && o.userData.geometry_source) geometrySource = String(o.userData.geometry_source);
      if (o.userData?.kind === 'floor') { floors.push(o); floorObjs.set(String(o.userData.floor_key), o); }
      if (o.userData?.kind === 'shell') shells.push(o);
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (mesh.parent?.userData?.outline) return;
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
    }
    if (geometrySource === 'rough') {
      // Rough models: paint the shell with the procedural facade (no photo textures).
      for (const s of shells) {
        const m = s as THREE.Mesh;
        if (m.isMesh && m.name.startsWith('SHELL_Facade')) paintFacade(m);
      }
    }
    return { units, unitMeshes, unitFloor, floors, floorObjs, shells, slabTop, geometrySource };
  }, [scene]);

  useEffect(() => {
    const box = new THREE.Box3().setFromObject(scene);
    const c = box.getCenter(new THREE.Vector3());
    const s = box.getSize(new THREE.Vector3());
    onInfo?.({ geometrySource: index.geometrySource, modelUnits: [...index.units.keys()], center: [c.x, c.y, c.z], size: [s.x, s.y, s.z] });
  }, [index]);

  // Pick (drawing in 3D): flat floor plan from above with a 1 m grid; restores the camera when done.
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3; update?: () => void } | null;
  useEffect(() => {
    if (!planFloor) return;
    const f = index.floorObjs.get(planFloor);
    if (!f) return;
    const b = new THREE.Box3().setFromObject(f);
    const c = b.getCenter(new THREE.Vector3());
    const sz = b.getSize(new THREE.Vector3());
    const span = Math.max(sz.x, sz.z) * 1.35;
    const prevPos = camera.position.clone();
    const prevTarget = controls?.target.clone();
    camera.position.set(c.x, b.max.y + span, c.z + 0.01);
    camera.lookAt(c.x, b.max.y, c.z);
    if (controls) { controls.target.set(c.x, b.max.y, c.z); controls.update?.(); }
    const grid = new THREE.GridHelper(span, Math.max(4, Math.round(span)), 0x94a3b8, 0xcbd5e1);
    grid.position.set(c.x, b.max.y + 0.02, c.z);
    grid.raycast = () => {};
    (scene as THREE.Object3D).add(grid);
    return () => {
      (scene as THREE.Object3D).remove(grid);
      camera.position.copy(prevPos);
      if (controls && prevTarget) { controls.target.copy(prevTarget); controls.update?.(); }
    };
  }, [planFloor, index]);

  // 3D look: soft = no outlines, blueprint = light lines on dark, sharp = dark thin outlines
  useEffect(() => {
    const lines = (scene.userData.outlines as THREE.LineSegments[] | undefined) ?? [];
    for (const e of lines) {
      e.visible = look !== 'soft';
      const mt = e.material as THREE.LineBasicMaterial;
      mt.color.set(look === 'blueprint' ? '#cfe0ff' : '#1d2330');
      mt.opacity = look === 'blueprint' ? 0.7 : 0.45;
    }
  }, [scene, look]);

  const linkOf = useMemo(() => new Map(links.map((l) => [l.modelUnit, l])), [links]);
  /** The unit a model piece shows: its own number, the unit it was linked to, or null = hidden. */
  const shownAs = (modelUnit: string) => { const l = linkOf.get(modelUnit); return l ? (l.hidden ? null : l.unitNumber) : modelUnit; };

  useEffect(() => {
    index.units.forEach((mats, modelUnit) => {
      const unit = shownAs(modelUnit);
      index.unitMeshes.get(modelUnit)?.forEach((m) => { m.visible = unit !== null; });
      if (unit === null) return;
      mats.forEach((m) => {
      m.color.set(palette[status[unit] ?? 'unknown'] ?? palette.unknown ?? '#cccccc');
      const isSel = selected?.kind === 'unit' && selected.unitNumber === unit;
      const onSelFloor = selected?.kind === 'floor' && index.unitFloor.get(unit) === selected.floorKey;
      m.emissive.set(isSel || onSelFloor ? '#ffffff' : '#000000');
      m.emissiveIntensity = isSel ? 0.35 : onSelFloor ? 0.15 : 0;
      });
    });
  }, [index, status, selected, palette, linkOf]);

  useEffect(() => {
    for (const f of index.floors) f.visible = cutawayAbove === null || floorOrder(f.userData.floor_key) <= floorOrder(cutawayAbove);
    for (const s of index.shells) s.visible = !hideShell;
  }, [index, cutawayAbove, hideShell]);

  const floorPointOf = (e: { object: THREE.Object3D; point: THREE.Vector3 }): FloorPoint | null => {
    let f: THREE.Object3D | null = e.object;
    while (f && f.userData?.kind !== 'floor') f = f.parent;
    if (!f) return null;
    const key = String(f.userData.floor_key);
    const p = f.worldToLocal(e.point.clone());
    return { floorKey: key, x: Math.round(p.x * 100) / 100, z: Math.round(p.z * 100) / 100, slabTop: index.slabTop.get(key) ?? 0 };
  };

  return (
    <>
      <primitive
        object={scene}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          // three.js raycasts hidden objects too: skip hits inside a hidden floor/shell/piece and let the next hit through
          for (let n: THREE.Object3D | null = e.object; n; n = n.parent) if (!n.visible) return;
          e.stopPropagation(); // nearest visible pickable hit only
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
        onPointerMissed={() => { if (!onFloorPoint) onPick(null); }}
        onPointerDown={(e: ThreeEvent<PointerEvent>) => { if (!onFloorPointerDown) return; const fp = floorPointOf(e); if (fp) { e.stopPropagation(); onFloorPointerDown(fp); } }}
        onPointerMove={(e: ThreeEvent<PointerEvent>) => { if (!onFloorPointerMove) return; const fp = floorPointOf(e); if (fp) onFloorPointerMove(fp); }}
        onPointerUp={() => { onFloorPointerUp?.(); }}
      />
      {shapes.map((s) => {
        const f = index.floorObjs.get(s.floorKey);
        return f ? <Fragment key={s.id}>{createPortal(<ShapeMesh s={s} color={palette[status[s.unitNumber] ?? 'unknown'] ?? palette.unknown ?? '#cccccc'}
          selected={selected?.kind === 'unit' && selected.unitNumber === s.unitNumber} />, f)}</Fragment> : null;
      })}
      {draft && index.floorObjs.get(draft.floorKey) && createPortal(<DraftMesh d={draft} />, index.floorObjs.get(draft.floorKey)!)}
    </>
  );
}

/** Ground layer around the building (roads, parking, green) — a separate GLB made with Sculta from OpenStreetMap. */
export function Surroundings({ url }: { url: string }) {
  const { scene } = useGLTF(url);
  useMemo(() => {
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.raycast = () => {};
    });
  }, [scene]);
  return <primitive object={scene} />;
}
