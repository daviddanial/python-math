import * as THREE from 'three';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useBounds } from '@react-three/drei';
import { createPortal, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { mergeStatic } from './batch';
import { floorOrder } from './floors';
import { digOut, patchGround, paved } from './ground';
import { Labels, thickEdges, type Label } from './labels';
import { notInRoom, receiveAir, rigOf } from './light';
import { modelShown, useModel } from './loadModel';
import { buildingModel, isShown, resolvePick, type BuildingModel, type Pick } from './model';
import type { Fit, Side } from './rooms';
import { exampleKind, isShopKind, type ShopKind } from './shopKinds';
import { NIGHT, NIGHT_BG, applyNight, patchLitWindows, reflections, patchPanes } from './Night';
import type { Place } from './sun';
import { enhanceFacadeMaterials, picturesMayCome } from './textures';
import { growTrees } from './town';
import { WalkController, doorstep, type WalkFloor, type WalkRequest, type WalkRooms } from './Walk';

export type CameraPreset = 'hero' | 'entrance' | 'corner' | 'tower' | 'top';
export interface CameraPresetReq { id: CameraPreset; seq: number }

export type { Pick } from './model';
/** A piece of the model shown as another unit, or off the map. shapeId: that drawing stands in its place and has its shop front. */
export interface MapLink { modelUnit: string; unitId: string | null; unitNumber: string | null; hidden: boolean; shapeId?: string }
export interface MapShape { id: string; unitId: string; unitNumber: string; floorKey: string; kind: 'room' | 'shelf' | 'area'; points: [number, number][]; baseY: number; height: number; drawnOnly?: boolean }
/** Something a drawing lies on: a piece of the model or an earlier drawing ("shape:<id>"), the unit it shows, how much of it
 *  is covered (0 to 1) and how much of the drawing that is. */
export interface Under { key: string; unit: string; share: number; of: number }
export interface Draft { floorKey: string; points: [number, number][]; baseY: number; height: number }
/** Click on a floor while drawing: the point in that floor's own frame (x, z) and the slab top (y). */
export type FloorPoint = { floorKey: string; x: number; z: number; slabTop: number };
/** The pencil on the plan: pressed, moved, let go. */
export interface Pencil { down: (p: FloorPoint) => void; move: (p: FloorPoint) => void; up: () => void }
export type DisplayStatus = 'free' | 'occupied' | 'rent_due_soon' | 'rent_overdue' | 'contract_expired' | 'under_maintenance' | 'unknown';
/** What the mouse is over (x, y inside the 3D view), for the small card beside the pointer. */
export type Hover = { unitNumber: string; floorKey: string; status: DisplayStatus; x: number; y: number };

export const STATUS_COLORS: Record<DisplayStatus, string> = {
  free: '#2e9d5b', occupied: '#4a7bd0', rent_due_soon: '#e0a526', rent_overdue: '#d64545',
  contract_expired: '#8e5bd0', under_maintenance: '#7a7a7a', unknown: '#cccccc',
};

/** 3D looks (owner's pick: soft by default; sharp outlines and blueprint as options; night time, three/Night.tsx).
 *  `bg` is the colour the surroundings fade into, `back` what is behind the building (the same colour at the horizon). */
export type Look = 'soft' | 'sharp' | 'blueprint' | 'night';
export const LOOKS: { id: Look; label: string; bg: string; back: string }[] = [
  { id: 'soft', label: 'Soft', bg: '#e9eef5', back: 'linear-gradient(#c9dcf0, #e9eef5 46%, #e9eef5)' },
  { id: 'sharp', label: 'Sharp outlines', bg: '#e7ebf1', back: 'linear-gradient(#d6e0eb, #e7ebf1 46%, #e7ebf1)' },
  { id: 'blueprint', label: 'Blueprint', bg: '#0e1a33', back: '#0e1a33' },
  { id: 'night', label: 'Night', bg: NIGHT_BG, back: NIGHT_BG },
];
const NAVY = '#1b2c52';
const NO_LINKS: MapLink[] = [], NO_SHAPES: MapShape[] = [], NOTHING: Under[] = [], NO_KINDS: Record<string, ShopKind> = {};   // always the same empty lists: a new one each time would redo the work that depends on them
/** Map editor tints: blue keeps its number, amber joins it, red goes off the map. */
const MARK = { keep: '#2563eb', join: '#f59e0b', remove: '#dc2626' } as const;
const WHITE = new THREE.Color('#ffffff'), SLAB_BLUE = new THREE.Color('#24375f');
/** The colour a status shows in a look: soft = lighter, blueprint = only the statuses that need attention are coloured. */
export function lookColor(hex: string, look: Look, status?: string) {
  if (look === 'soft') return '#' + new THREE.Color(hex).lerp(WHITE, 0.3).getHexString();
  if (look === 'blueprint' && (status === 'occupied' || status === 'unknown' || status === undefined)) return NAVY;
  return hex;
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
  const material = useMemo(() => { const m = new THREE.MeshLambertMaterial(); receiveAir(m); return m; }, []);
  useEffect(() => () => { geo.dispose(); edges.dispose(); }, [geo, edges]);
  useEffect(() => () => material.dispose(), [material]);
  return (
    <group position={[0, s.baseY + 0.005, 0]}>
      <mesh geometry={geo} castShadow={s.kind !== 'area'} receiveShadow userData={{ kind: 'unit', unit_number: s.unitNumber, floor_key: s.floorKey, shape_id: s.id }}>
        <primitive object={material} attach="material" color={mark ? MARK[mark] : color} emissive={mark ? MARK[mark] : selected ? '#ffffff' : glow ? color : '#000000'}
          emissiveIntensity={mark || selected ? 0.35 : glow ? 0.28 : 0} transparent={s.kind === 'area'} opacity={s.kind === 'area' ? 0.75 : 1} />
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
  const geo = useMemo(() => (d.points.length > 2 ? shapeGeometry(d.points, 0.02) : null), [d]);
  const outline = useMemo(() => { const l = new THREE.Line(line, new THREE.LineBasicMaterial({ color: '#d97706' })); l.raycast = () => {}; return l; }, [line]);
  return (
    <group raycast={() => null}>
      {geo && <mesh geometry={geo} position={[0, y - 0.02, 0]} raycast={() => null}>
        <meshBasicMaterial color="#f5b700" transparent opacity={0.4} depthWrite={false} /></mesh>}
      <primitive object={outline} />
      {d.points.map(([x, z], i) => (
        <mesh key={i} position={[x, y + 0.02, z]} raycast={() => null}>
          <sphereGeometry args={[i === 0 ? 0.25 : 0.18, 12, 12]} /><meshBasicMaterial color={i === 0 ? '#b45309' : '#f59e0b'} />
        </mesh>
      ))}
    </group>
  );
}

/** The plan while somebody draws: an unseen sheet over the floor, at the height of the grid. Every click on it counts, exactly
 *  under the mouse, also beside the slab. What a click would make is shown before it is made (computers only). */
const SHEET = new THREE.PlaneGeometry(600, 600).rotateX(-Math.PI / 2);
function PlanSheet({ floor, draft, ghost, onGhost, onPoint, onDrag, pencil }: {
  floor: { key: string; obj: THREE.Object3D; box: THREE.Box3; slabTop: number }; draft: Draft | null;
  ghost?: (p: FloorPoint, from?: FloorPoint) => [number, number][] | null; onGhost?: (points: [number, number][] | null, x: number, y: number) => void;
  onPoint: (p: FloorPoint) => void; onDrag?: (a: FloorPoint, b: FloorPoint) => void; pencil?: Pencil;
}) {
  const [maybe, setMaybe] = useState<[number, number][] | null>(null), pressed = useRef<{ p: FloorPoint; x: number; y: number } | null>(null), y = floor.box.max.y + 0.06;
  const show = (points: [number, number][] | null, e?: ThreeEvent<PointerEvent>) => { setMaybe(points); onGhost?.(points, e?.nativeEvent.offsetX ?? 0, e?.nativeEvent.offsetY ?? 0); };
  useEffect(() => { show(null); return () => onGhost?.(null, 0, 0); }, [draft, onGhost]);
  const at = (e: { point: THREE.Vector3 }): FloorPoint => {
    const p = floor.obj.worldToLocal(e.point.clone());
    return { floorKey: floor.key, x: Math.round(p.x * 100) / 100, z: Math.round(p.z * 100) / 100, slabTop: floor.slabTop };
  };
  const far = (e: ThreeEvent<PointerEvent>) => !!pressed.current && Math.hypot(e.nativeEvent.offsetX - pressed.current.x, e.nativeEvent.offsetY - pressed.current.y) > 6;
  return (
    <>
      <mesh geometry={SHEET} visible={false} position={[(floor.box.min.x + floor.box.max.x) / 2, y, (floor.box.min.z + floor.box.max.z) / 2]}
        onClick={(e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); if (!pencil && e.delta <= 6) onPoint(at(e)); }}
        onPointerDown={(e: ThreeEvent<PointerEvent>) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          if (!e.nativeEvent.isPrimary) { pressed.current = null; pencil?.up(); show(null); return; }   // a second finger: zooming, not drawing
          if (pencil) pencil.down(at(e)); else pressed.current = { p: at(e), x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY };
        }}
        onPointerMove={(e: ThreeEvent<PointerEvent>) => {
          if (pencil) { pencil.move(at(e)); return; }
          if (!(e.nativeEvent.buttons & 1)) pressed.current = null;   // let go outside the picture
          if (e.nativeEvent.pointerType !== 'mouse' && !far(e)) return;
          show(ghost?.(at(e), onDrag && far(e) ? pressed.current!.p : undefined) ?? null, e);
        }}
        onPointerUp={(e: ThreeEvent<PointerEvent>) => { if (pencil) pencil.up(); else if (onDrag && far(e)) onDrag(pressed.current!.p, at(e)); pressed.current = null; }}
        onPointerOut={() => show(null)} />
      {maybe ? <DraftMesh d={{ floorKey: floor.key, points: maybe, baseY: floor.slabTop, height: 1 }} overlayY={y} /> : draft && <DraftMesh d={draft} overlayY={y} />}
    </>
  );
}

/** A clear line round a unit: strong where it is in sight, faint through the facade and walls. */
function UnitEdges({ model, pieces, shapes, color, width }: { model: BuildingModel; pieces: string[]; shapes: MapShape[]; color: string; width: number }) {
  const key = pieces.join('|') + '#' + shapes.map((s) => s.id).join('|');
  const edges = useMemo(() => thickEdges([
    ...pieces.flatMap((p) => model.pieces.get(p)?.meshes ?? []).map((m) => ({ geometry: m.geometry, matrix: m.matrixWorld })),
    ...shapes.flatMap((s) => {
      const f = model.floors.get(s.floorKey);
      return f ? [{ geometry: shapeGeometry(s.points, s.height), matrix: f.obj.matrixWorld.clone().multiply(new THREE.Matrix4().makeTranslation(0, s.baseY + 0.005, 0)) }] : [];
    }),
  ], color, width), [model, key, color, width]);
  useEffect(() => () => edges.dispose(), [edges]);
  return <primitive object={edges.group} />;
}

/** Makes the shaders of an object ready before it is shown, without stopping the page: true when it can be drawn. */
function useReady(object: THREE.Object3D, onReady?: () => void) {
  const gl = useThree((s) => s.gl), scene = useThree((s) => s.scene), camera = useThree((s) => s.camera), invalidate = useThree((s) => s.invalidate);
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    let on = true;
    const done = () => { if (on) { on = false; setReady(true); onReady?.(); invalidate(); } };
    const late = setTimeout(done, 5000);   // a driver that never says "ready": show it anyway
    gl.compileAsync(object, camera, scene).then(done, done);
    return () => { on = false; clearTimeout(late); };
  }, [object, gl]);
  return ready;
}

export function Building({ url, status, selected, cutawayAbove, hideShell, onPick, onInfo, palette = STATUS_COLORS,
  links = NO_LINKS, shapes = NO_SHAPES, draft = null, onFloorPoint, onFloorDrag, pencil, ghost, onGhost, look = 'soft', planFloor = null,
  labels = false, floorNames = {}, marks, walk = null, onWalk, onSides, onHover, onShown, onUnder, kinds = NO_KINDS, nightFactor, cameraPreset = null }: {
  look?: Look;
  nightFactor?: number;          // optional continuous dusk/night factor (0 = day .. 1 = night) driven by time-of-day slider
  cameraPreset?: CameraPresetReq | null; // one-click smooth camera preset (Hero, Entrance, Tower, Top)
  walk?: WalkRequest | null;     // eye-level walk through the building (three/Walk.tsx); null = the usual view
  onWalk?: (floorKey: string, unit: string | null, open: string | null, example: ShopKind | null) => void; // the floor the walk is on, the unit one is in, the one that is open (in front of one, or the same) and what that is shown as while nobody has said more
  kinds?: Record<string, ShopKind>; // the business in a unit, seen when one stands in front of it; not in here = an example (three/shopKinds.ts)
  onSides?: (sides: Side[]) => void; // the chosen unit can be seen in person from here (its doors, inside), the best place first
  onUnder?: (list: Under[]) => void; // map editor: what the drawing lies on, most of it first
  onShown?: () => void;          // the building is on the screen: what only makes it better may come now (clips, surroundings)
  onHover?: (h: Hover | null) => void; // the unit under the mouse (computers only); without it nothing lights up
  planFloor?: string | null;     // drawing: look straight down on this floor, with a 1 m grid
  links?: MapLink[];             // model piece → another unit (merged) or hidden
  shapes?: MapShape[];           // outlines drawn in the 3D editor (closed alley, shelves, extra area)
  draft?: Draft | null;          // the outline being drawn right now
  onFloorPoint?: (p: FloorPoint) => void; // drawing mode: clicks give floor points instead of picks
  onFloorDrag?: (a: FloorPoint, b: FloorPoint) => void; // on the plan: pressed at one point, let go at another
  pencil?: Pencil;               // on the plan: the outline is drawn by hand instead
  ghost?: (p: FloorPoint, from?: FloorPoint) => [number, number][] | null; // on the plan: what a click here would make (from = being dragged)
  onGhost?: (points: [number, number][] | null, x: number, y: number) => void; // the same, for the words beside the mouse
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
  onInfo?: (info: { geometrySource: string; modelUnits: string[]; parts: Record<string, string>; hasFacade: boolean; above: THREE.Box3; place: Partial<Place> }) => void; // "rough" = no-AutoCAD approximate layout (cad/rough_to_layout.py); above = the building without what is under the street
}) {
  const walking = !!walk;
  const nf = nightFactor ?? (look === 'night' ? 1 : 0);
  const night = look === 'night' || nf >= 0.55;
  const gl = useThree((s) => s.gl), stage = useThree((s) => s.scene), invalidate = useThree((s) => s.invalidate);
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as OrbitControlsImpl | null;
  const scene = useModel(url);
  const model = useMemo(() => buildingModel(scene), [scene]);
  const linkOf = useMemo(() => new Map(links.map((l) => [l.modelUnit, l])), [links]);
  /** The piece a unit is known by: a shop on two floors is its piece on the lower one. */
  const base = (piece: string) => model.partOf.get(piece) ?? piece;
  /** What the map editor says about a piece. The upper floor of a shop goes with the shop, unless it has a line of its own. */
  const linkFor = (piece: string) => linkOf.get(piece) ?? linkOf.get(base(piece));
  /** The unit a model piece shows: its own number, the unit it was linked to, or null = hidden. */
  const shownAs = (piece: string) => { const l = linkFor(piece); return l ? (l.hidden ? null : l.unitNumber) : base(piece); };
  /** What was clicked, as the unit it is now: merged, drawn, or none (off the map). */
  const asUnit = (p: Pick | null): Pick | null => {
    if (p?.kind !== 'unit' || p.shapeId) return p;
    const by = linkFor(p.unitNumber)?.shapeId, s = by ? shapes.find((x) => x.id === by) : null;
    if (s) return { kind: 'unit', unitNumber: s.unitNumber, floorKey: s.floorKey, shapeId: s.id };   // the shop front of a place where a drawing stands now
    const u = shownAs(p.unitNumber);
    return u ? { ...p, unitNumber: u, modelUnit: base(p.unitNumber) } : null;
  };

  useEffect(() => { onInfo?.({ geometrySource: model.geometrySource, modelUnits: [...model.pieces.keys()].filter((p) => !model.partOf.has(p)), parts: Object.fromEntries(model.partOf), hasFacade: model.hasFacade, above: model.above, place: model.place }); }, [model]);
  useLayoutEffect(() => { digOut(model.opening); invalidate(); return () => digOut([]); }, [model, invalidate]);   // the street has a hole where the underground floor lies open

  useLayoutEffect(() => {   // once per view: what the materials can do beyond three.js + Nano Banana world-space PBR textures
    const mats = model.materials();
    for (const m of mats) {
      receiveAir(m); if (/^MAT_SHOP_INTERIOR/.test(m.name)) notInRoom(m);
      if (m.transparent) m.forceSinglePass = true;   // panes are thin: one draw, not back and front apart
      if (m.map) m.map.anisotropy = gl.capabilities.getMaxAnisotropy();   // facade photos stay sharp at a flat angle
    }
    const leave = enhanceFacadeMaterials(mats, gl, () => invalidate());
    // night: offices lit here and there behind the tower glass and in the punched windows (three/Night.tsx)
    for (const { object } of model.facade) { const m = object.material as THREE.MeshStandardMaterial; if (/^MAT_(CW_INTERIOR|WINDOW_GLASS)/.test(m.name)) patchLitWindows(m, 'tower'); if (/^MAT_(CW|TIP|CROWN|GLAZED|WINDOW)_(GLASS|SPANDREL)/.test(m.name)) patchPanes(m); }
    return () => { leave(); model.release(); };
  }, [model, gl]);

  useLayoutEffect(() => {   // night: lamps, lit shops and sign boards (still blank), night reflections; day puts everything back
    let active = true;
    NIGHT.value = nf;
    applyNight([...model.facade, ...model.interior].map((l) => l.object.material as THREE.Material), night);
    const applyEnv = (env: THREE.Texture) => {
      for (const { object } of [...model.facade, ...model.interior]) {   // polished stone too: black granite reflects the sky, or it reads as a hole
        const m = object.material as THREE.MeshStandardMaterial;
        if (m.isMeshStandardMaterial && (m.metalness > 0.05 || m.transparent || m.roughness < 0.35)) {
          m.envMap = env;
          m.needsUpdate = true;
        }
      }
      invalidate();
    };
    const env = reflections(gl, night, (upgraded) => { if (active) applyEnv(upgraded); });
    applyEnv(env);
    return () => { active = false; };
  }, [model, night, nf, gl, invalidate]);

  useLayoutEffect(() => { model.visit(walking, night); invalidate(); return () => model.visit(false, false); }, [model, walking, night, invalidate]);   // eye level: shop fronts (three/indoors.ts)

  // A floor chosen with the facade on: the facade is cut at the top of that floor (a section), so the floor and its
  // units show from above while the building below keeps its real look. With "Hide facade" the facade goes completely.
  const cut = useMemo(() => new THREE.Plane(new THREE.Vector3(0, -1, 0), 0), []);
  const rank = walking || cutawayAbove === null ? Infinity : floorOrder(cutawayAbove);   // walking: every floor, the whole facade
  const facadeOn = walking || !hideShell;
  const lines = look === 'sharp' || look === 'blueprint';
  const cutAt = rank === Infinity ? Infinity : model.floors.get(cutawayAbove!)?.top ?? Infinity, cutOn = facadeOn && Number.isFinite(cutAt);
  const relight = (wait?: number) => rigOf(stage)?.refresh({ facade: model.facade, inside: model.casters(), box: model.box, facadeOn, cut: cutOn ? cut : null, wait });
  useLayoutEffect(() => {
    const hidden = new Set([...model.pieces.keys()].filter((p) => shownAs(p) === null));
    for (const [k, p] of model.pieces) for (const m of p.meshes) m.visible = !hidden.has(k);
    model.leaveOut(hidden);
    model.upTo(rank);
    for (const s of model.shells) s.visible = facadeOn;
    model.facadeGroup.visible = facadeOn;
    gl.localClippingEnabled = true;
    cut.constant = cutOn ? cutAt : 0;
    for (const { object } of model.facade) (object.material as THREE.Material).clippingPlanes = cutOn ? [cut] : null;
    if (lines) {
      const m = model.outlines(hidden, rank).material as THREE.LineBasicMaterial;
      m.color.set(look === 'blueprint' ? '#cfe0ff' : '#1d2330'); m.opacity = look === 'blueprint' ? 0.85 : 0.45;
    } else model.dropOutlines();
    for (const { object } of model.structure) {
      const m = object.material as THREE.MeshStandardMaterial;
      m.userData.built ??= m.color.clone();
      m.color.copy(look === 'blueprint' ? SLAB_BLUE : m.userData.built as THREE.Color);
    }
    relight();
    invalidate();
  }, [model, linkOf, rank, facadeOn, walking, look, gl, cut, stage, invalidate]);

  // ---------- colours: status, selection, the editor's steps, the unit under the mouse
  const hover = useRef<string | null>(null);
  const paint = (piece: string) => {
    const unit = shownAs(piece);
    if (unit === null || !model.units) return;
    const c = new THREE.Color(), mk = marks?.[base(piece)];
    if (mk) { c.set(MARK[mk]); model.units.paint(piece, c, c, 0.35); return; }   // the editor's steps
    const st = status[unit] ?? 'unknown';
    c.set(lookColor(palette[st] ?? palette.unknown ?? '#cccccc', look, st));
    const isSel = selected?.kind === 'unit' && selected.unitNumber === unit;
    const onSelFloor = selected?.kind === 'floor' && model.pieces.get(piece)?.floorKey === selected.floorKey;
    const over = hover.current === unit ? 0.14 : 0;
    // night: each unit glows softly in its status colour (less up close)
    if (night && !isSel && !onSelFloor) model.units.paint(piece, c, c, (walking ? 0.03 : 0.28) + over * 2);
    else model.units.paint(piece, c, WHITE, (isSel ? 0.22 : onSelFloor && !walking ? 0.08 : 0) + over);
  };
  const latest = useRef({ paint, shownAs, asUnit, onHover, status });
  latest.current = { paint, shownAs, asUnit, onHover, status };
  useLayoutEffect(() => { for (const p of model.pieces.keys()) paint(p); invalidate(); }, [model, status, selected, palette, linkOf, look, marks, walking, invalidate]);

  // ---------- units one can go into (three/rooms.ts): the model's own, merged ones, and rooms drawn in the map editor
  const drawnFor = useRef<{ model: BuildingModel; shapes: MapShape[]; links: MapLink[] } | null>(null);
  const rooms = () => {
    if (drawnFor.current?.model !== model || drawnFor.current.shapes !== shapes || drawnFor.current.links !== links) {
      drawnFor.current = { model, shapes, links };
      // a room drawn in the place of shops has their shop fronts, and their doors to the street or the gallery
      const fronts = (s: MapShape) => [...model.pieces].filter(([k, p]) => p.floorKey === s.floorKey && linkFor(k)?.shapeId === s.id).map(([k]) => k);
      model.rooms.drawn(shapes.filter((s) => s.kind === 'room' && model.floors.has(s.floorKey)).map((s) => ({ key: `shape:${s.id}`, floorKey: s.floorKey, geometry: shapeGeometry(s.points, s.height),
        matrix: model.floors.get(s.floorKey)!.obj.matrixWorld.clone().multiply(new THREE.Matrix4().makeTranslation(0, s.baseY + 0.005, 0)),
        fronts: fronts(s), doors: fronts(s).flatMap((k) => model.rooms.doorsAt(k)) })));
    }
    return model.rooms;
  };
  const unitOfKey = (key: string) => (key.startsWith('shape:') ? shapes.find((s) => s.id === key.slice(6))?.unitNumber ?? null : shownAs(key));
  /** The pieces of a unit, the lowest floor first. */
  const keysOf = (unit: string) => { const r = rooms(); return r.keys().filter((k) => unitOfKey(k) === unit).sort((a, b) => floorOrder(r.floorOf(a)!) - floorOrder(r.floorOf(b)!)); };
  const doorsOf = (unit: string) => { const r = rooms(); return keysOf(unit).flatMap((k) => r.doors(k).map((d) => ({ ...d, floorKey: r.floorOf(k)! }))); };
  /** What a unit is shown as while nobody has said it: what the plan says, else an example. */
  const exampleOf = (unit: string): ShopKind => {
    const keys = keysOf(unit), use = keys.map((k) => model.uses.get(k)).find(isShopKind);
    return use ?? exampleKind(rooms().floorOf(keys[0] ?? '') ?? 'ground', unit, keys.some((k) => model.fronted.has(k) || k.startsWith('shape:')));
  };
  const [opened, setOpened] = useState<string | null>(null);   // the unit that is a real room now (only while walking)
  // What is in it: downloaded when a walk begins and put in when somebody stands in front of a shop; until then, or if
  // the download fails, the room is empty.
  const fits = useRef(new Map<ShopKind, Fit | null>()), inside = useRef<{ unit: string | null; kind: ShopKind; ready: Parameters<WalkRooms['open']>[1]; as: unknown[] }>({ unit: null, kind: 'empty', ready: () => {}, as: [] });
  const fetchFit = (kind: ShopKind) => import('./shops').then((m) => m.fitFor(kind)).then((f) => { fits.current.set(kind, f); return f; });
  const rest = useRef(0);
  const openRoom = (unit: string | null, ready = inside.current.ready) => {
    const keys = unit ? keysOf(unit) : [], st = unit ? status[unit] ?? 'unknown' : 'unknown';
    const kind = !unit || !keys.length ? 'empty' : kinds[unit] ?? exampleOf(unit), again = unit !== null && inside.current.unit === unit;
    const colour = palette[st] ?? palette.unknown ?? '#cccccc', as = [kind, colour, model, linkOf, shapes];
    if (again && as.every((x, i) => x === inside.current.as[i])) { inside.current.ready = ready; return; }   // nothing one can see has changed
    const show = (fit: Fit | null) => {
      const solid = model.openRoom(keys, { status: new THREE.Color(colour), seed: unit ?? '', fit }, walkFloor.current ?? undefined);
      const now = () => { inside.current.ready(solid); relight(700); invalidate(); };   // its shadow at once, the light from the sky once one stands still
      now();
      clearTimeout(rest.current);
      if (fit && keys.length > 1) rest.current = window.setTimeout(() => { if (inside.current.unit === unit && model.openMore()) now(); }, 250);   // its other floor, once this one is seen
    };
    inside.current = { unit, kind, ready, as };
    setOpened(unit);
    const fit = fits.current.get(kind);
    if (fit !== undefined || kind === 'empty') { show(fit ?? null); return; }
    if (!again) show(null);
    fetchFit(kind).then((f) => { if (inside.current.unit === unit && inside.current.kind === kind && f) show(f); }, () => {});
  };
  useLayoutEffect(() => { if (opened) openRoom(opened); }, [status, palette, linkOf, shapes, kinds]);   // changed while someone stands at it: its tenant, its business
  useEffect(() => {   // a walk begins: all of it is fetched while the page has nothing else to do
    if (!walking) return;
    const all = [...new Set([...new Set([...model.pieces.keys()].map(shownAs))].map((u) => (u ? kinds[u] ?? exampleOf(u) : 'empty')))].filter((k) => k !== 'empty' && !fits.current.has(k));
    let on = true;
    const next = () => { const k = all.shift(); if (on && k) fetchFit(k).then(() => { timer = window.setTimeout(next, 200); }, () => {}); };
    let timer = window.setTimeout(next, 600);
    return () => { on = false; clearTimeout(timer); };
  }, [walking, model]);
  const visit: WalkRooms = {
    ways: (floorKey) => ({ ...rooms().ways(floorKey, unitOfKey), stairs: model.stairs.filter((s) => s.from === floorKey || s.to === floorKey) }),
    stairOf: (o) => model.stairOf(o),
    open: openRoom,
    unitOf: (o) => { const p = asUnit(resolvePick(o)); return p?.kind === 'unit' ? p.unitNumber : null; },
    door: (unit, side) => {
      const all = doorsOf(unit), want = side === 'in' ? (floorOrder(all[0]?.floorKey ?? '1') <= 0 ? 'front' : 'corridor') : side, list = all.filter((x) => x.side === want), f0 = list[0] ?? all[0];
      // a wide shop has several doors to the street: the one nearest to the middle of them
      const row = (list.length ? list : all).filter((x) => x.floorKey === f0.floorKey && x.nx * f0.nx + x.nz * f0.nz > 0.8), mx = row.reduce((t, x) => t + x.x, 0) / row.length, mz = row.reduce((t, x) => t + x.z, 0) / row.length;
      const d = row.sort((p, q) => Math.hypot(p.x - mx, p.z - mz) - Math.hypot(q.x - mx, q.z - mz))[0];
      if (d) return { floorKey: d.floorKey, x: d.x, z: d.z, n: [d.nx, d.nz] };
      const s = shapes.find((x) => x.unitNumber === unit), f = s && model.floors.get(s.floorKey);   // a shelf or an open area: beside it
      if (!s || !f) return null;
      const at = f.obj.localToWorld(new THREE.Vector3(s.points.reduce((t, p) => t + p[0], 0) / s.points.length, 0, s.points.reduce((t, p) => t + p[1], 0) / s.points.length));
      return { floorKey: s.floorKey, x: at.x, z: at.z, n: null };
    },
  };
  useEffect(() => {   // on the street and the lower floors people come from outside; higher up the unit itself is what they want to see
    if (!onSides) return;
    const unit = selected?.kind === 'unit' && !marks ? selected.unitNumber : null;
    if (!unit) { onSides([]); return; }
    const doors = doorsOf(unit), out = (['front', 'corridor'] as Side[]).filter((s) => doors.some((d) => d.side === s));
    if (!doors.length) { onSides(shapes.some((s) => s.unitNumber === unit) ? ['corridor'] : []); return; }
    onSides(floorOrder(doors[0].floorKey) >= 3 ? ['in', ...out.reverse()] : [...out, 'in']);
  }, [selected, model, linkOf, shapes, !marks]);

  useEffect(() => {   // the map editor: what the drawing lies on
    if (!onUnder) return;
    const f = draft && draft.points.length > 2 ? model.floors.get(draft.floorKey) : null;
    if (!draft || !f) { onUnder(NOTHING); return; }
    const line = draft.points.map(([x, z]): [number, number] => { const v = f.obj.localToWorld(new THREE.Vector3(x, 0, z)); return [v.x, v.z]; });
    onUnder(rooms().under(draft.floorKey, line).flatMap((u) => { const unit = unitOfKey(u.key); return unit ? [{ ...u, unit }] : []; }).sort((a, b) => b.share - a.share));
  }, [draft, shapes, linkOf, model, !onUnder]);

  const drawing = !!onFloorPoint;
  const [over, setOver] = useState<string | null>(null);
  useEffect(() => {   // the mouse over a unit lights it up; at most one look per frame, never while the view is dragged
    if (!onHover || walking || drawing) return;
    const el = gl.domElement, ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
    ray.layers.enableAll();
    let raf = 0, at: { x: number; y: number } | null = null;
    const set = (unit: string | null) => {
      if (unit === hover.current) return;
      const was = hover.current;
      hover.current = unit; setOver(unit);
      for (const p of model.pieces.keys()) { const u = latest.current.shownAs(p); if (u !== null && (u === was || u === unit)) latest.current.paint(p); }
      el.style.cursor = unit ? 'pointer' : '';
      invalidate();
    };
    const see = () => {
      raf = 0;
      if (!at) return;
      ndc.set((at.x / el.clientWidth) * 2 - 1, 1 - (at.y / el.clientHeight) * 2);
      ray.setFromCamera(ndc, camera);
      const hit = ray.intersectObject(scene, true).find((h) => isShown(h.object)), p = hit ? latest.current.asUnit(resolvePick(hit.object)) : null;
      const unit = p?.kind === 'unit' ? p.unitNumber : null;
      set(unit);
      latest.current.onHover?.(unit && p ? { unitNumber: unit, floorKey: p.floorKey, status: latest.current.status[unit] ?? 'unknown', x: at.x, y: at.y } : null);
    };
    const move = (e: PointerEvent) => { if (e.pointerType !== 'mouse' || e.buttons) return; at = { x: e.offsetX, y: e.offsetY }; raf ||= requestAnimationFrame(see); };
    const leave = () => { at = null; set(null); latest.current.onHover?.(null); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerleave', leave); el.addEventListener('pointerdown', leave);
    return () => { cancelAnimationFrame(raf); leave(); el.removeEventListener('pointermove', move); el.removeEventListener('pointerleave', leave); el.removeEventListener('pointerdown', leave); };
  }, [!onHover, walking, drawing, model, scene, gl, camera, invalidate]);

  // ---------- camera
  const bounds = useBounds();
  const mine = () => { bounds?.refresh(model.above); };   // ends a fit that is still running: it would take the camera back from the plan, a floor, a view or the walk
  useLayoutEffect(() => { if (walking) mine(); }, [walking]);
  /** How high above a floor the whole of it is in view, in the window as it is now. */
  const upFor = (floor: THREE.Vector3) => {
    const half = Math.tan(THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov / 2)), el = gl.domElement;
    return Math.max(floor.z / 2 / half, floor.x / 2 / (half * Math.max(0.2, el.clientWidth / Math.max(1, el.clientHeight))));
  };
  const plan = useRef({ up: 0, size: new THREE.Vector3() }), windowSize = useThree((s) => s.size);
  useEffect(() => { // flat plan: camera straight above the whole floor, no rotating (pan and zoom still work); afterwards the view from before
    const f = planFloor ? model.floors.get(planFloor) : null;
    if (!controls || !f) return;
    const cam = camera as THREE.PerspectiveCamera, el = gl.domElement, before = { at: cam.position.clone(), to: controls.target.clone(), wide: el.clientWidth };
    const box = f.box.clone().applyMatrix4(f.obj.matrixWorld), c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()), up = plan.current.up = upFor(size);
    plan.current.size = size;
    mine(); fly.current = null;
    cam.position.set(c.x, box.max.y + up * 1.1, c.z + 0.01);
    controls.target.set(c.x, box.min.y, c.z);
    controls.enableRotate = false;
    controls.update();
    return () => {
      mine(); fly.current = null;
      controls.enableRotate = true;
      cam.position.copy(before.at); controls.target.copy(before.to); controls.update();
      if (Math.abs(el.clientWidth - before.wide) > 40) bounds?.refresh(model.above).clip().fit();   // the window has another shape now
    };
  }, [planFloor, model, controls, camera]);
  useEffect(() => {   // the window got another shape (the floor list folds): the same part of the plan fills it, never turned round
    if (!planFloor || !controls || !plan.current.up) return;
    const up = upFor(plan.current.size), k = up / plan.current.up;
    plan.current.up = up;
    if (Math.abs(k - 1) < 0.01) return;
    camera.position.sub(controls.target).multiplyScalar(k).add(controls.target);
    controls.update(); invalidate();
  }, [windowSize]);
  // Choosing a floor (strip, dashboard list) moves the camera up over that floor, so the cut floor is seen from above;
  // "All" goes back to a low three-quarter view of the whole building. 0.45 s ease-out; instant with "reduce motion".
  const fly = useRef<{ p0: THREE.Vector3; p1: THREE.Vector3; c0: THREE.Vector3; c1: THREE.Vector3; start: number } | null>(null);
  const firstCut = useRef(true);
  const across = () => { const cam = camera as THREE.PerspectiveCamera, v = THREE.MathUtils.degToRad(cam.fov ?? 45); return Math.min(v, 2 * Math.atan(Math.tan(v / 2) * (cam.aspect || 1))); };   // a narrow canvas: fit the width
  useLayoutEffect(() => {   // the first view: the front and the tip, from above the neighbours' roofs (Bounds then fits the distance)
    const c = model.above.getCenter(new THREE.Vector3()), r = model.above.getBoundingSphere(new THREE.Sphere()).radius, d = (r * 1.05) / Math.sin(across() / 2), up = THREE.MathUtils.degToRad(24), a = THREE.MathUtils.degToRad(38);
    camera.position.set(c.x + Math.sin(a) * Math.cos(up) * d, c.y + Math.sin(up) * d, c.z + Math.cos(a) * Math.cos(up) * d);
    camera.lookAt(c);
  }, [model]);
  useEffect(() => {
    if (firstCut.current) { firstCut.current = false; if (cutawayAbove === null) return; }   // the first view is set above
    if (planFloor || !controls) return;
    const f = cutawayAbove ? model.floors.get(cutawayAbove) : null;
    if (cutawayAbove && !f) return;
    const box = f ? f.box.clone().applyMatrix4(f.obj.matrixWorld) : model.above;
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3()), r = box.getBoundingSphere(new THREE.Sphere()).radius;
    const dir = camera.position.clone().sub(controls.target).setY(0);
    if (dir.lengthSq() < 1e-6) dir.set(1, 0, 1);
    dir.normalize();
    const elev = THREE.MathUtils.degToRad(cutawayAbove ? 52 : 24);
    const dist = (r * 1.05) / Math.sin(across() / 2);
    const p1 = c.clone().add(new THREE.Vector3(dir.x * Math.cos(elev), Math.sin(elev), dir.z * Math.cos(elev)).multiplyScalar(dist));
    mine(); fly.current = { p0: camera.position.clone(), p1, c0: controls.target.clone(), c1: c, start: performance.now() };
    invalidate();
  }, [cutawayAbove]);
  useEffect(() => {
    if (!cameraPreset || !controls || walking || planFloor) return;
    const b = model.above;
    if (b.isEmpty()) return;
    const c = b.getCenter(new THREE.Vector3()), size = b.getSize(new THREE.Vector3()), r = b.getBoundingSphere(new THREE.Sphere()).radius;
    const distFit = (r * 1.05) / Math.sin(across() / 2);
    let target = c.clone();
    let pos = camera.position.clone();
    if (cameraPreset.id === 'hero') {
      const elev = THREE.MathUtils.degToRad(24), az = THREE.MathUtils.degToRad(38);
      pos.set(c.x + Math.sin(az) * Math.cos(elev) * distFit, c.y + Math.sin(elev) * distFit, c.z + Math.cos(az) * Math.cos(elev) * distFit);
    } else if (cameraPreset.id === 'entrance') {   // from the pavement across the street, a little to the side of the main door
      const d = doorstep(model.scene, camera), ox = Math.sin(d.yaw), oz = Math.cos(d.yaw);
      target.set(d.x - 6 * ox + 2.5 * oz, b.min.y + 4.2, d.z - 6 * oz - 2.5 * ox);
      pos.set(d.x + 9 * ox + 8 * oz, b.min.y + 3.4, d.z + 9 * oz - 8 * ox);
    } else if (cameraPreset.id === 'corner') {   // the end of the building at the roundabout
      target.set(b.max.x - size.x * 0.12, b.min.y + 9, b.max.z - size.z * 0.42);
      pos.set(b.max.x + 14, b.min.y + 11, b.max.z + 24);
    } else if (cameraPreset.id === 'tower') {
      target.set(b.min.x + size.x * 0.16, b.min.y + size.y * 0.62, c.z);
      pos.set(target.x - size.x * 0.24, b.min.y + size.y * 0.42, b.max.z + size.z * 1.45);
    } else if (cameraPreset.id === 'top') {
      pos.set(c.x, b.max.y + Math.max(size.x, size.z) * 1.32, c.z + 0.05);
    }
    mine(); fly.current = { p0: camera.position.clone(), p1: pos, c0: controls.target.clone(), c1: target, start: performance.now() };
    invalidate();
  }, [cameraPreset?.seq]);
  useFrame(() => {
    const f = fly.current;
    if (!f || !controls) return;
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t = still ? 1 : Math.min(1, (performance.now() - f.start) / 450);
    const e = 1 - Math.pow(1 - t, 3);
    camera.position.lerpVectors(f.p0, f.p1, e);
    controls.target.lerpVectors(f.c0, f.c1, e);
    controls.update();
    if (t >= 1) fly.current = null; else invalidate();
  });
  const grid = useMemo(() => {
    const b = planFloor ? model.floors.get(planFloor)?.box : null;
    if (!b || b.isEmpty()) return null;
    const size = Math.ceil(Math.max(b.max.x - b.min.x, b.max.z - b.min.z)) + 4;
    const g = new THREE.GridHelper(size, size, '#5b6b85', '#aab4c4');
    g.position.set((b.min.x + b.max.x) / 2, b.max.y + 0.04, (b.min.z + b.max.z) / 2);
    g.raycast = () => {};
    (g.material as THREE.Material).transparent = true; (g.material as THREE.Material).opacity = 0.7;
    return g;
  }, [planFloor, model]);

  // ---------- red unit numbers (e.g. 301, 302) and floor names. Walking: the number of each shop on the walk's floor sits
  // on the side of the shop facing you, just above head height, hidden by walls in between.
  const walkFloor = useRef<string | null>(null);
  const tags = useMemo(() => {
    if (!labels) return null;
    const items: (Label & { floorKey: string; box: THREE.Box3; at: THREE.Vector3 })[] = [];
    for (const [piece, p] of model.pieces) {
      const unit = shownAs(piece);   // merged: the unit it is part of; hidden: no label
      if (unit === null || p.box.isEmpty()) continue;
      const c = p.box.getCenter(new THREE.Vector3());
      items.push({ text: unit, color: '#e02424', height: walking ? 0.4 : 2.9, floorKey: p.floorKey, box: p.box, at: new THREE.Vector3(c.x, p.box.max.y + 0.3, c.z) });
    }
    for (const s of shapes) {   // units drawn in the map editor carry their number too
      const f = model.floors.get(s.floorKey);
      if (!f || !s.unitNumber) continue;
      const box = new THREE.Box3().setFromPoints(s.points.flatMap(([x, z]) => [s.baseY, s.baseY + s.height].map((y) => f.obj.localToWorld(new THREE.Vector3(x, y, z)))));
      const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
      items.push({ text: s.unitNumber, color: '#e02424', height: walking ? 0.4 : THREE.MathUtils.clamp(Math.min(size.x, size.z) * 0.5, 1.3, 2.9),   // a small kiosk: a smaller card
        floorKey: s.floorKey, box, at: new THREE.Vector3(c.x, box.max.y + 0.3, c.z) });
    }
    if (!walking) for (const f of model.floors.values()) {
      const name = floorNames[f.key];
      if (name) items.push({ text: name, color: '#123a6b', height: 2, floorKey: f.key, box: f.box, at: f.obj.localToWorld(new THREE.Vector3(f.box.min.x + 2.5, f.box.max.y + 1.6, f.box.max.z + 0.6)) });
    }
    const t = new Labels(items, !walking);
    items.forEach((it, i) => t.at[i].copy(it.at));
    return { t, items };
  }, [model, labels, JSON.stringify(floorNames), linkOf, shapes, walking]);
  useEffect(() => () => tags?.t.dispose(), [tags]);
  useFrame(({ camera: cam }) => {
    if (!tags) return;
    const { t, items } = tags, c = cam.position;
    items.forEach((it, i) => {
      if (!walking) { t.on[i] = rank === Infinity || floorOrder(it.floorKey) === rank; return; }   // a floor is chosen: its numbers only, not those below it
      const x = THREE.MathUtils.clamp(c.x, it.box.min.x, it.box.max.x), z = THREE.MathUtils.clamp(c.z, it.box.min.z, it.box.max.z);
      const dx = c.x - x, dz = c.z - z, d = Math.hypot(dx, dz);
      t.on[i] = it.floorKey === walkFloor.current && d > 0.01 && d < 24;
      if (t.on[i]) t.at[i].set(x + (dx / d) * 0.45, it.box.min.y + 2.55, z + (dz / d) * 0.45);
    });
    t.arrange(cam);
  });
  const walkFloors = useMemo<WalkFloor[]>(() => [...model.floors.values()].map(({ key, obj, slabTop }) => ({ key, obj, slabTop })), [model]);

  useLayoutEffect(() => { const s = rigOf(stage)?.sun.shadow; if (s) s.needsUpdate = true; invalidate(); }, [shapes, draft, stage, invalidate]);   // drawn rooms throw a shadow too
  const ready = useReady(model.drawn, () => { modelShown(url); rigOf(stage)?.shown(); picturesMayCome(); onShown?.(); });
  const piecesOf = (unit: string) => [...model.pieces.keys()].filter((p) => shownAs(p) === unit && floorOrder(model.pieces.get(p)!.floorKey) <= rank);
  const shapesOf = (unit: string) => shapes.filter((s) => s.unitNumber === unit && floorOrder(s.floorKey) <= rank);
  const chosen = selected?.kind === 'unit' && !marks ? selected.unitNumber : null;
  const dark = look === 'night' || look === 'blueprint';

  return (
    <>
      <primitive
        object={scene} visible={ready}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          // three.js raycasts hidden objects too: skip hits inside a hidden floor/shell/piece and let the next hit through
          if (!isShown(e.object) || (walking && opened !== null && visit.unitOf(e.object) === opened)) return;   // (a unit that is open: through it)
          e.stopPropagation(); // nearest visible pickable hit only
          if (e.delta > 6) return;   // the end of a turn of the view, not a click
          if (walking) {   // a shop opens; the floor is for walking (three/Walk.tsx)
            const p = asUnit(resolvePick(e.object));
            if (p?.kind === 'unit') onPick(p);
            return;
          }
          if (onFloorPoint) {   // no plan yet: which floor is meant (on the plan: PlanSheet)
            const floorKey = planFloor ? null : resolvePick(e.object)?.floorKey;
            if (floorKey) onFloorPoint({ floorKey, x: 0, z: 0, slabTop: 0 });
            return;
          }
          onPick(asUnit(resolvePick(e.object)));
        }}
        onPointerMissed={() => { if (!onFloorPoint && !walking) onPick(null); }}
      />
      {walk && <WalkController root={scene} floors={walkFloors} stairs={model.stairs} req={walk} rooms={visit} onAt={(k, u, o) => { walkFloor.current = k; onWalk?.(k, u, o, o ? exampleOf(o) : null); }} />}
      {ready && tags && <primitive object={tags.t.mesh} />}
      {ready && chosen && chosen !== opened && <UnitEdges model={model} pieces={piecesOf(chosen)} shapes={shapesOf(chosen)} color={dark ? '#ffffff' : '#0b1b33'} width={3} />}
      {ready && over && over !== chosen && <UnitEdges model={model} pieces={piecesOf(over)} shapes={shapesOf(over)} color={dark ? '#dbe6ff' : '#2a3f63'} width={1.5} />}
      {shapes.map((s) => {
        const f = model.floors.get(s.floorKey)?.obj;
        return f ? <Fragment key={s.id}>{createPortal(<ShapeMesh s={s} look={look}
          color={lookColor(palette[status[s.unitNumber] ?? 'unknown'] ?? palette.unknown ?? '#cccccc', look, status[s.unitNumber] ?? 'unknown')}
          selected={selected?.kind === 'unit' && selected.unitNumber === s.unitNumber} mark={marks?.[`shape:${s.id}`]} />, f)}</Fragment> : null;
      })}
      {onFloorPoint && planFloor && model.floors.get(planFloor) && createPortal(
        <PlanSheet floor={model.floors.get(planFloor)!} draft={draft} ghost={ghost} onGhost={onGhost} onPoint={onFloorPoint} onDrag={onFloorDrag} pencil={pencil} />, model.floors.get(planFloor)!.obj)}
      {grid && planFloor && model.floors.get(planFloor) && createPortal(<primitive object={grid} />, model.floors.get(planFloor)!.obj)}
    </>
  );
}

/** Ground context around the building (site.glb built with Sculta from OpenStreetMap): roads, kerbs, islands, neighbours.
 *  At night (three/Night.tsx) the neighbours get lit windows, drawn by the shader.
 *  A quiet backdrop: never clickable, its colours pulled toward the page background (more in the dark Blueprint look)
 *  so the building stays the subject, and its far edges fade into the background with a fog that follows the camera. */
export function SiteLayer({ url, bg, around }: { url: string; bg: string; around: THREE.Box3 }) {
  const scene = useModel(url);
  const invalidate = useThree((s) => s.invalidate);
  const stage = useThree((s) => s.scene);
  useMemo(() => { mergeStatic(scene); growTrees(scene, around); }, [scene, around]);
  useLayoutEffect(() => {
    const toward = new THREE.Color(bg), dark = toward.getHSL({ h: 0, s: 0, l: 0 }).l < 0.3, k = dark ? 0.6 : 0.42, grey = new THREE.Color();
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.receiveShadow = true;
      for (const mat of (Array.isArray(m.material) ? m.material : [m.material]) as THREE.MeshStandardMaterial[]) {
        if (!mat.color) continue;
        if (!mat.userData.builtColor) mat.userData.builtColor = mat.color.clone();   // as built, before any look
        const c = mat.color.copy(mat.userData.builtColor as THREE.Color), g = c.r * 0.3 + c.g * 0.55 + c.b * 0.15;
        const green = /^(leaves|grass|bark)$/.test(mat.name), painted = mat.name === 'marking';
        if (!dark) c.lerp(grey.setRGB(g, g, g), green ? 0.12 : 0.45);   // quieter colours by day, so the building is the one with colour
        c.lerp(toward, painted ? 0.1 : green ? k * 0.5 : k);
        receiveAir(mat);
        if (/^context_/.test(mat.name)) patchLitWindows(mat, 'site');   // the neighbours: windows, some of them lit at night
        else if (!(m as THREE.InstancedMesh).isInstancedMesh) {   // streets, pavement, grass: open where the building has an underground floor
          patchGround(mat); m.castShadow = false;
          if (painted) { mat.polygonOffset = true; mat.polygonOffsetFactor = -2; mat.polygonOffsetUnits = -2; }
          else paved(mat, mat.name === 'paving' ? 'paving' : 'rough');
        }
      }
    });
    invalidate();
  }, [scene, bg, invalidate]);
  useEffect(() => () => scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose()); } }), [scene]);
  const ready = useReady(scene);
  useLayoutEffect(() => {
    const rig = rigOf(stage);
    if (!ready || !rig) return;
    rig.surroundings = true;
    return () => { rig.surroundings = false; };
  }, [ready, stage]);
  return <><primitive object={scene} visible={ready} /><SiteFog color={bg} /></>;
}

/** Fog in the background colour, starting beyond the building whatever the zoom: the 440 m site ends softly.
 *  The fog itself is always there (three/light.tsx puts it far away), so no shader has to be made again when the site arrives. */
function SiteFog({ color }: { color: string }) {
  const camera = useThree((s) => s.camera), scene = useThree((s) => s.scene);
  const controls = useThree((s) => s.controls) as unknown as { target?: THREE.Vector3 } | null;
  useLayoutEffect(() => {
    const f = scene.fog as THREE.Fog | null;
    f?.color.set(color);
    return () => { if (f) { f.near = 1e5; f.far = 2e5; } };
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
