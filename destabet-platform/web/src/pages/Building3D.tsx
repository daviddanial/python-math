import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Bounds, OrbitControls } from '@react-three/drei';
import type { Box3 } from 'three';
import { api, ApiError, buildingApi } from '../lib/api';
import { daysLabel, etb } from '../lib/format';
import { area, ghostOf, rectBetween, rectFrom, sizeWords, snapTo, type DrawHow, type Point } from '../lib/plan';
import type { Floor, Tenant } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { Icon } from '../icons';
import { Building, LOOKS, SiteLayer, STATUS_COLORS, type CameraPresetReq, type DisplayStatus, type Draft, type FloorPoint, type Hover, type Look, type Pick, type Under } from '../three/Building';
import { Lights } from '../three/light';
import { sunStateForHour, type Place } from '../three/sun';
import { SkyDome } from '../three/Night';
import { Picture } from '../three/Picture';
import { ModelProgress, Stage } from '../three/Stage';
import { Legend, MapBy, ViewBar, useSite } from '../three/ViewHud';
import { RefitOnExit } from '../three/Walk';
import { floorLabel, floorOrder } from '../three/floors';
import type { Side } from '../three/rooms';
import { isShopKind, type ShopKind } from '../three/shopKinds';
import { InPerson, ModelCredits, ShownAs, WalkPanel, useWalk } from '../three/WalkPanel';
import { MapEditor, type MapData, type Marks, type Tool, type UnitRow } from './MapEditor';
import { Badge, ErrorBox, LateFlag, ModelBoundary } from '../ui';
import { BillPayment, CollectRent } from './Payments';

interface Summary {
  unit: { unitNumber: string; floorName: string; rentGross: number; sizeM2: number | null; equipment: string | null; problems: string | null };
  lease: { leaseId: number; rentDays: number; billDays: number | null; contractDays: number; endDate: string } | null;
  tenant: { id: number; fullName: string; phone?: string } | null;
  openPenalties: { id: number; amount: number; status: string }[];
  parking: { plate: string; spaceId: string | null }[];
  items: { name: string; quantity: number }[];
  displayStatus: DisplayStatus;
  late?: { lateFlag: 'overdue' | 'repeat_late' | null; overdueDays: number; latePayments12m: number };
}

const FACADE_KEY = 'destabet.hideFacade';
const NO_UNITS: Record<string, { status: DisplayStatus; shopType?: string | null }> = {};

export function Building3D({ title = '3D Building', canEdit = false, editUnit = null, focusFloor, onFloorChange, onUnits, tools }: {
  onUnits?: () => void;        // the map editor made a unit, or took one back (Dashboard reads its numbers again)
  tools?: ReactNode;           // more buttons for the line above the 3D (Dashboard: the list of floors)
  focusFloor?: string | null; // Dashboard floor list: show the building up to this floor (null = all)
  onFloorChange?: (floorKey: string | null) => void; // the floor strip on the 3D changed the floor (Dashboard keeps its list in step)
  title?: string;
  canEdit?: boolean;          // admin / manager: may change the 3D map
  editUnit?: string | null;   // open the editor on this unit (from Units → "Put on 3D map")
}) {
  const model = useLoad(() => buildingApi<{ url: string; version: number; geometrySource?: string }>('/model').catch((e) => {
    if (e instanceof ApiError && e.status === 404) return null; throw e;
  }), []);
  // quiet: refreshed every minute in the background, so no top bar each time
  const statusMap = useLoad(() => buildingApi<{ units: typeof NO_UNITS }>('/unit-status', { quiet: true }), []);
  const floors = useLoad(() => api<Floor[]>('/floors'), []);
  const [pick, setPick] = useState<Pick | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [cutaway, setCutaway] = useState<string | null>(null);
  // Facade: shown when the model has the detailed facade (the building looks like the photos) and the floors stay one
  // click away on the floor strip; a plain glass-box model hides it. A person's own choice is remembered on the device.
  const [hideShellPref, setHideShellPref] = useState<boolean | null>(() => { try { const v = localStorage.getItem(FACADE_KEY); return v === null ? null : v === '1'; } catch { return null; } });
  const [hasFacade, setHasFacade] = useState(false);
  const hideShell = hideShellPref ?? !hasFacade;
  const setHideShell = (v: boolean, remember = false) => { setHideShellPref(v); if (remember) try { localStorage.setItem(FACADE_KEY, v ? '1' : '0'); } catch { /* private mode */ } };
  const [geometrySource, setGeometrySource] = useState('cad');
  const [dialog, setDialog] = useState<{ kind: 'rent' | 'bill'; tenant: Tenant } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // own key: 'destabet.look' is the app's Look (theme, buttons …) and must not be overwritten by the 3D look
  const [look, setLookState] = useState<Look>(() => { try { const v = localStorage.getItem('destabet.look3d'); return LOOKS.some((l) => l.id === v) ? v as Look : 'soft'; } catch { return 'soft'; } });
  const setLook = (l: Look) => { setLookState(l); setHour(null); try { localStorage.setItem('destabet.look3d', l); } catch { /* private mode */ } };
  const [hour, setHour] = useState<number | null>(null);   // the time of day chosen on the clock; null = the light of the look
  const [view, setView] = useState<CameraPresetReq | null>(null);
  // 3D map editing (merged units, closed alleys, corridor shelves)
  const map = useLoad(() => buildingApi<MapData>('/map'), []);
  const [mapData, setMapData] = useState<MapData | null>(null);
  const units = useLoad(() => (canEdit ? api<UnitRow[]>('/units') : Promise.resolve([] as UnitRow[])), [canEdit]);
  const [editing, setEditing] = useState(canEdit && !!editUnit);
  const [tool, setTool] = useState<Tool>(editUnit ? 'draw' : 'choose');   // from Units → "Put on 3D map": straight to drawing
  const [marks, setMarks] = useState<Marks>({});   // pieces the editor's steps hold, tinted on the model
  const [unitId, setUnitId] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [drawFloor, setDrawFloor] = useState('');
  const [modelUnits, setModelUnits] = useState<string[]>([]);
  const [parts, setParts] = useState<Record<string, string>>({});   // the upper floors of shops on two floors, and the shop
  const [under, setUnder] = useState<Under[]>([]);                  // what the drawing lies on
  const [showSite, setShowSite] = useState(true);
  const [showLabels, setShowLabels] = useState(false);  // red unit numbers + floor names on the 3D model: off until ticked (owner, 2026-12-22)
  const [shown, setShown] = useState(false), onShown = useCallback(() => setShown(true), []);   // the building is on the screen: now the surroundings
  const siteUrl = useSite(model.data, shown);   // roads, kerbs, islands, neighbours, trees
  const [snap, setSnap] = useState(0.5);                       // corners snap to this many metres (0 = off)
  const [drawHow, setDrawHow] = useState<DrawHow>('rect');   // rectangle (2 clicks), corners, pencil, or exact size
  const [size, setSize] = useState({ w: 3, d: 4 });
  useEffect(() => { if (map.data) setMapData(map.data); }, [map.data]);
  useEffect(() => { // preselect the unit sent from the Units page
    if (editUnit && units.data && !unitId) { const u = units.data.find((x) => x.unitNumber === editUnit); if (u) setUnitId(u.id); }
  }, [units.data, editUnit]);
  const drawing = editing && tool === 'draw';
  const pencilHeld = useRef(false);
  useEffect(() => {
    if (focusFloor === undefined) return;
    setCutaway(focusFloor);
    setPick(focusFloor ? { kind: 'floor', floorKey: focusFloor } : null);
  }, [focusFloor]);
  const chooseFloor = (k: string | null) => { setCutaway(k); setPick(k ? { kind: 'floor', floorKey: k } : null); onFloorChange?.(k); };
  // 360°: the camera turns slowly round the building (or round the chosen floor); any drag stops it
  const [spin, setSpin] = useState(false);
  // Walk inside: eye level, from the main door (three/Walk.tsx). The floor strip is the lift while walking.
  const walk = useWalk(), walking = walk.walking, walkFloor = walk.floor;
  const wrapRef = useRef<HTMLDivElement>(null);
  const [built, setBuilt] = useState<{ above: Box3; place: Partial<Place> } | null>(null);   // how big the model is and where it stands
  const sun = useMemo(() => (hour === null ? null : sunStateForHour(hour, built?.place)), [hour, built]);
  const night = sun ? sun.nightFactor >= 0.55 : look === 'night';
  const dayLook = useRef<Look>(look === 'night' ? 'soft' : look);   // Night ↔ the day look chosen before
  useEffect(() => { if (look !== 'night') dayLook.current = look; }, [look]);
  const startWalk = () => { setEditing(false); setTool('choose'); setDraft(null); setSpin(false); walk.home(); };
  const [sides, setSides] = useState<Side[]>([]);   // where the chosen unit can be seen from in person: its doors, inside
  const inPerson = pick?.kind === 'unit' && !editing && sides.length > 0
    ? <InPerson unit={pick.unitNumber} floorKey={pick.floorKey} sides={sides} label={walking ? `Unit ${pick.unitNumber}` : `See unit ${pick.unitNumber} in person`} onGo={(u, s) => { setSpin(false); walk.visit(u, s); }} /> : null;
  const stopWalk = walk.stop, lift = walk.lift;
  const calm = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const stripFloors = [...(floors.data ?? [])].sort((a, b) => floorOrder(b.floorKey) - floorOrder(a.floorKey));
  // drawing on the plan: a click is a corner (three/Building.tsx PlanSheet gives every point under the mouse)
  const begin = (p: FloorPoint, points: Point[]): Draft => ({ floorKey: p.floorKey, points, baseY: p.slabTop, height: 3 });
  function addPoint(p: FloorPoint) {
    if (!drawFloor) { setDrawFloor(p.floorKey); return; }   // the first click on the 3D chooses the floor
    const at = snapTo(p, snap);
    if (drawHow === 'size') { setDraft(begin(p, rectFrom(at, size.w, size.d))); return; }
    setDraft((d) => {
      if (!d || d.floorKey !== p.floorKey || (drawHow === 'rect' && d.points.length !== 1)) return begin(p, [at]);
      const points = drawHow === 'rect' ? rectBetween(d.points[0], at) : [...d.points, at];
      return points ? { ...d, points } : d;
    });
  }
  function dragged(a: FloorPoint, b: FloorPoint) {   // pressed at one corner, let go at the opposite one
    const points = rectBetween(snapTo(a, snap), snapTo(b, snap));
    if (points) setDraft(begin(a, points));
  }
  function pencilDown(p: FloorPoint) { pencilHeld.current = true; setDraft(begin(p, [snapTo(p, snap)])); }
  function pencilMove(p: FloorPoint) {
    if (!pencilHeld.current) return;
    const at = snapTo(p, snap);
    setDraft((d) => {
      if (!d || d.floorKey !== p.floorKey) return d;
      const [lx, lz] = d.points[d.points.length - 1];
      if ((at[0] === lx && at[1] === lz) || (d.points.length > 1 && Math.hypot(at[0] - lx, at[1] - lz) < 1)) return d;
      return { ...d, points: [...d.points, at] };
    });
  }
  const pencilUp = () => { pencilHeld.current = false; };
  useEffect(() => {
    const up = () => { pencilHeld.current = false; };
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, []);
  // what a click would make, with its size beside the mouse
  const ghost = useCallback((p: FloorPoint, from?: FloorPoint) => ghostOf(drawHow, from ? [snapTo(from, snap)] : draft?.points ?? [], snapTo(p, snap), size), [drawHow, draft, snap, size]);
  const onGhost = useCallback((points: Point[] | null, x: number, y: number) => {
    const el = tip.current;
    if (!el) return;
    el.hidden = !points;
    if (!points) return;
    el.style.transform = `translate(${x + 14}px, ${y + 14}px)`;
    el.style.setProperty('--c', '#d97706');
    el.textContent = sizeWords(drawHow, points);
  }, [drawHow]);
  // the editor reads every click from pick (merge: the shops, remove: the target); nothing is changed by a click alone
  const handlePick = (p: Pick | null) => setPick(p);
  const scrollTo = (el: Element | null | undefined, block: ScrollLogicalPosition) => el?.scrollIntoView({ block, behavior: calm ? 'auto' : 'smooth' });
  useEffect(() => {
    if (!drawing || !drawFloor) return;
    setCutaway(drawFloor); setHideShellPref(true);
    if ((wrapRef.current?.getBoundingClientRect().top ?? 0) < 0) scrollTo(wrapRef.current, 'start');   // on a phone the steps are below the plan: back up to it
  }, [drawing, drawFloor]);

  useEffect(() => { // live-ish status: refresh every 60 s
    const t = setInterval(statusMap.reload, 60_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    setSummary(null);
    if (pick?.kind !== 'unit') return;
    buildingApi<Summary>(`/units/${pick.unitNumber}/summary`).then(setSummary).catch((e) => setErr(e.message));
  }, [pick]);

  const statuses = statusMap.data?.units ?? NO_UNITS;   // kept as one object: the 3D repaints its units only when it changes
  const status = useMemo<Record<string, DisplayStatus>>(() => Object.fromEntries(Object.entries(statuses).map(([k, v]) => [k, v.status])), [statuses]);
  // what is in each unit, for the walk: as the office saved it, or as chosen on this screen for now
  const shops = useMemo<Record<string, ShopKind>>(() => Object.fromEntries(Object.entries(statuses).flatMap(([k, v]) => (isShopKind(v.shopType) ? [[k, v.shopType]] : []))), [statuses]);
  const kinds = useMemo(() => ({ ...shops, ...walk.tried }), [shops, walk.tried]);
  async function saveKind(unit: string, shopType: ShopKind) {
    const id = units.data?.find((u) => u.unitNumber === unit)?.id;
    try { await api(`/units/${id}`, { method: 'PATCH', body: { shopType } }); setErr(null); statusMap.reload(); } catch (e) { setErr((e as Error).message); }
  }
  const counts = useMemo(() => { const n: Partial<Record<DisplayStatus, number>> = {}; for (const { status } of Object.values(statuses)) n[status] = (n[status] ?? 0) + 1; return n; }, [statuses]);
  const names = useMemo(() => Object.fromEntries((floors.data ?? []).map((f) => [f.floorKey, f.name])), [floors.data]);
  // the small card beside the mouse: written straight into the page, so moving the mouse never redraws the dashboard
  const tip = useRef<HTMLDivElement>(null);
  const onHover = useCallback((h: Hover | null) => {
    const el = tip.current;
    if (!el) return;
    el.hidden = !h;
    if (!h) return;
    el.style.transform = `translate(${h.x + 14}px, ${h.y + 14}px)`;
    el.style.setProperty('--c', STATUS_COLORS[h.status]);
    el.textContent = `${showLabels ? `${h.unitNumber} · ` : ''}${names[h.floorKey] ?? h.floorKey} · ${h.status === 'unknown' ? 'no status yet' : h.status.replace(/_/g, ' ')}`;
  }, [names, showLabels]);
  async function openDialog(kind: 'rent' | 'bill') {
    if (!summary?.tenant) return;
    setDialog({ kind, tenant: await api<Tenant>(`/tenants/${summary.tenant.id}`).then((t) => ({ ...t, numberOfUnits: t.leases.length })) });
  }
  const refresh = () => { setDialog(null); statusMap.reload(); setPick(pick ? { ...pick } : null); };

  // what is chosen: a floor in numbers, or a unit with its tenant, its dates and what is still to be paid
  const floorOf = pick?.kind === 'floor' ? floors.data?.find((x) => x.floorKey === pick.floorKey) : null;
  const card = floorOf ? (
    <><h3>{floorOf.name}</h3>
      {floorOf.totalUnits ? <p>{floorOf.totalUnits} units · {floorOf.rentedUnits} rented · {floorOf.freeUnits} free{floorOf.underMaintenance ? ` · ${floorOf.underMaintenance} maintenance` : ''}</p>
        : <p>The shops below reach up to this floor; it has no units of its own.</p>}
      {cutaway === floorOf.floorKey && <p className="muted">{hideShell ? '' : 'Cut through the facade. '}Click a unit to see more.</p>}</>
  ) : pick?.kind === 'unit' ? (summary ? (
    <><h3>Unit {summary.unit.unitNumber} <Badge value={summary.displayStatus} /></h3>
      <p>{summary.unit.floorName} · {etb(summary.unit.rentGross)} / month{summary.unit.sizeM2 ? ` · ${summary.unit.sizeM2} m²` : ''}</p>
      {summary.tenant ? <p><b>{summary.tenant.fullName}</b>{summary.tenant.phone ? ` · ${summary.tenant.phone}` : ''}
        {summary.late && <LateFlag flag={summary.late.lateFlag} overdueDays={summary.late.overdueDays} latePayments12m={summary.late.latePayments12m} />}</p> : null}
      {summary.lease && (
        <ul>
          <li>Rent: {daysLabel(summary.lease.rentDays)}</li>
          <li>Bill: {daysLabel(summary.lease.billDays, 'No bill date')}</li>
          <li>Contract: {daysLabel(summary.lease.contractDays)}</li>
        </ul>
      )}
      {summary.openPenalties.length > 0 && <p className="neg">Open penalties: {summary.openPenalties.map((p) => etb(p.amount)).join(', ')}</p>}
      {summary.parking.length > 0 && <p>Parked: {summary.parking.map((p) => `${p.plate} (${p.spaceId ?? '—'})`).join(', ')}</p>}
      {(summary.unit.equipment || summary.unit.problems) && <p className="muted">{summary.unit.equipment && <>Equipment: {summary.unit.equipment}<br /></>}{summary.unit.problems && <>Problems: {summary.unit.problems}</>}</p>}
      {summary.tenant && (
        <div className="row">
          <button onClick={() => openDialog('rent')}>Collect Rent</button>
          <button className="secondary" onClick={() => openDialog('bill')}>Add Bill</button>
        </div>
      )}</>
  ) : <h3>Unit {pick.unitNumber}</h3>) : null;

  if (model.data === null) {
    return <section><h2>3D Building</h2><div className="card">No 3D model is registered yet. Build one with <code>scripts/build_3d.sh</code> (see AGENT_RUNBOOK.md, Phase 5).</div></section>;
  }
  return (
    <section className="viewer">
      <div className="toolbar view-tools">
        <h2 className="sr-only">{title}</h2>
        {tools}
        <button className={`ico${walking ? ' active' : ''}`} onClick={() => (walking ? stopWalk() : startWalk())} disabled={editing}
          title={editing ? 'Close the map editor first (Done editing)' : 'See the building as a visitor would, at eye level: start at the main door and click the floor to walk'}>
          <Icon name="walk" size={17} />{walking ? 'Stop walking' : 'Walk inside'}</button>
        {canEdit && <button className={`ico ${editing ? 'active' : 'secondary'}`} disabled={walking} onClick={() => { setEditing(!editing); setDraft(null); setPick(null); setTool('choose'); }}>
          <Icon name="edit" size={16} />{editing ? 'Done editing' : 'Edit 3D map'}</button>}
        <span className="toggles">
          <label className="check"><input type="checkbox" checked={hideShell} onChange={(e) => setHideShell(e.target.checked, true)} /> Hide facade</label>
          <label className="check"><input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} /> Numbers</label>
          {siteUrl && <label className="check"><input type="checkbox" checked={showSite} onChange={(e) => setShowSite(e.target.checked)} /> Site</label>}
        </span>
        <select value={look} onChange={(e) => setLook(e.target.value as Look)} aria-label="3D look">{LOOKS.map((l) => <option key={l.id} value={l.id}>Look: {l.label}</option>)}</select>
        {(geometrySource === 'rough' || model.data?.geometrySource === 'rough') && (
          <span className="badge approx" title="Built from a photo and rough sizes, not from measured plans. Unit positions and sizes are indicative only.">
            Approximate layout (not measured)
          </span>
        )}
      </div>
      <ErrorBox error={model.error ?? statusMap.error ?? err} />
      <div className={`viewer-body${editing ? ' editing' : ''}`}>
        <div className={`canvas-wrap${walking ? ' walking' : ''}`} ref={wrapRef} style={{ background: sun?.bg ?? LOOKS.find((l) => l.id === look)?.back }}>
          {model.data && (
            <ModelBoundary>
              <Stage>
                <Lights mode={sun ? 'day' : night ? 'night' : look === 'blueprint' ? 'flat' : 'day'} sun={sun} />
                {(walking || night || sun) && <SkyDome night={night} nightFactor={sun?.nightFactor} sky={sun?.dome} />}
                <Suspense fallback={null}>
                  {/* not on the plan: a window that changes its size (the floor list folds) would turn it round while somebody draws */}
                  <Bounds fit clip observe={!walking && !(drawing && drawFloor)} margin={1.05}>
                    <Building url={model.data.url} status={status} selected={pick} cutawayAbove={cutaway} hideShell={hideShell} onPick={handlePick}
                      look={look} nightFactor={sun?.nightFactor} cameraPreset={view} planFloor={drawing && drawFloor ? drawFloor : null} links={mapData?.links} shapes={mapData?.shapes} draft={drawing ? draft : null}
                      labels={showLabels} floorNames={names}
                      onFloorPoint={drawing ? addPoint : undefined} onFloorDrag={drawHow === 'rect' ? dragged : undefined}
                      pencil={drawHow === 'pencil' ? { down: pencilDown, move: pencilMove, up: pencilUp } : undefined} ghost={ghost} onGhost={onGhost}
                      marks={editing ? marks : undefined} walk={walk.req} onWalk={walk.onAt} kinds={kinds} onSides={setSides} onHover={onHover} onShown={onShown}
                      onUnder={drawing ? setUnder : undefined}
                      onInfo={(i) => { setGeometrySource(i.geometrySource); setModelUnits(i.modelUnits); setParts(i.parts); setHasFacade(i.hasFacade); setBuilt(i); }} />
                    <RefitOnExit walking={walking} />
                  </Bounds>
                </Suspense>
                {siteUrl && showSite && built && (
                  <Suspense fallback={null}><SiteLayer url={siteUrl} around={built.above} bg={sun?.bg ?? LOOKS.find((l) => l.id === look)!.bg} /></Suspense>
                )}
                {!walking && <OrbitControls makeDefault autoRotate={spin} autoRotateSpeed={1.6} onStart={() => setSpin(false)} />}
                <Picture night={night} walking={walking} />
              </Stage>
              <ModelProgress url={model.data.url} />
              <div className="unit-tip" ref={tip} hidden aria-hidden="true" />
              {drawing && draft && draft.points.length > 2 && (
                <button className="plan-next" onClick={() => scrollTo(document.getElementById('make-unit'), 'center')}>{area(draft.points).toFixed(1)} m² · Make it a unit ↓</button>)}
            </ModelBoundary>
          )}
          {/* quiet floor strip: every floor one click away, with the facade on (the building is cut at that floor) or off */}
          {stripFloors.length > 0 && !drawing && (
            <nav className="floor-strip" aria-label={walking ? 'Lift' : 'Floors'}>
              {walking ? <span className="lift" title="Walking: the floors are a lift">Lift</span>
                : <button className={`all ${cutaway === null ? 'on' : ''}`} aria-pressed={cutaway === null} title="Whole building" onClick={() => chooseFloor(null)}>All</button>}
              <hr />
              {stripFloors.map((f) => {
                const on = (walking ? walkFloor : cutaway) === f.floorKey;
                return <button key={f.id} className={on ? 'on' : ''} aria-pressed={on} title={walking ? `Lift to ${f.name}` : f.name}
                  onClick={() => (walking ? lift(f.floorKey) : chooseFloor(cutaway === f.floorKey ? null : f.floorKey))}>{floorLabel(f.floorKey)}</button>;
              })}
              {!calm && !walking && <>
                <hr />
                <button className={`spin ${spin ? 'on' : ''}`} aria-pressed={spin} title="Turn 360° round the building or the chosen floor (drag to stop)"
                  onClick={() => setSpin((v) => !v)}>360°</button>
              </>}
            </nav>
          )}
          {walking && <WalkPanel floorName={stripFloors.find((f) => f.floorKey === walkFloor)?.name} unit={walk.unit} night={night}
            onNight={() => setLook(night ? (look === 'night' ? dayLook.current : look) : 'night')} onHome={walk.home} onStop={stopWalk} fullScreenOf={wrapRef}>
            {walk.open && walkFloor && <ShownAs unit={walk.open} floorKey={walkFloor} stored={shops[walk.open]} tried={walk.tried[walk.open]} example={walk.example} onTry={walk.show}
              onSave={canEdit && units.data?.some((u) => u.unitNumber === walk.open) ? saveKind : undefined} />}
            {inPerson}</WalkPanel>}
          {walking && <ModelCredits />}
          {!walking && !editing && card && (
            <aside className="unit-card on3d" aria-label="What is chosen">
              <button className="ico ask" aria-label="Close" onClick={() => setPick(null)}><Icon name="close" size={14} /></button>
              {card}
              {inPerson && <div className="spot-bar">{inPerson}</div>}
            </aside>
          )}
          {!walking && !editing && !card && (
            <div className="floor-hint">{cutaway === null ? 'Click a unit or a floor' : `${stripFloors.find((f) => f.floorKey === cutaway)?.name ?? cutaway}${hideShell ? '' : ' · cut through the facade'} · click a unit`}</div>
          )}
          {!walking && (
            <div className="view-foot">
              {(hideShell || cutaway !== null) ? <Legend counts={counts} look={look} /> : <span />}
              {!drawing && <ViewBar hour={hour} onHour={(h) => { if (look === 'night') setLookState('soft'); setHour(h); }}
                onView={(id) => { setSpin(false); if (cutaway !== null) chooseFloor(null); setView((v) => ({ id, seq: (v?.seq ?? 0) + 1 })); }} />}
              {siteUrl && showSite ? <MapBy /> : <span />}
            </div>
          )}
        </div>
        {editing && mapData && units.data && (
          <aside className="panel">
            <MapEditor units={units.data} map={mapData} modelUnits={modelUnits} pick={pick} setPick={setPick} tool={tool} onMarks={setMarks}
              setTool={(t) => { setTool(t); if (t === 'draw' && !drawFloor && cutaway) setDrawFloor(cutaway); }}   // the floor one is looking at
              unitId={unitId} setUnitId={setUnitId} draft={draft} setDraft={setDraft} drawFloor={drawFloor} setDrawFloor={setDrawFloor}
              snap={snap} setSnap={setSnap} drawHow={drawHow} setDrawHow={setDrawHow} size={size} setSize={setSize}
              floors={floors.data ?? []} under={under} parts={parts} onChanged={(m) => { setMapData(m); statusMap.reload(); }}
              onUnits={() => { units.reload(); floors.reload(); statusMap.reload(); onUnits?.(); }} />
          </aside>
        )}
      </div>
      {dialog?.kind === 'rent' && <CollectRent tenant={dialog.tenant} onClose={() => setDialog(null)} onSaved={refresh} />}
      {dialog?.kind === 'bill' && <BillPayment tenant={dialog.tenant} onClose={() => setDialog(null)} onSaved={refresh} />}
    </section>
  );
}
