import { Suspense, useEffect, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Bounds, OrbitControls } from '@react-three/drei';
import { api, ApiError, buildingApi } from '../lib/api';
import { daysLabel, etb } from '../lib/format';
import type { Floor, Tenant } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { Building, Surroundings, STATUS_COLORS, SOFT_COLORS, type DisplayStatus, type Draft, type FloorPoint, type Pick } from '../three/Building';
import { MapEditor, type MapData, type Tool, type UnitRow } from './MapEditor';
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

export function Building3D({ title = '3D Building', canEdit = false, editUnit = null, cutaway: cutawayProp, onCutaway }: {
  title?: string;
  canEdit?: boolean;          // admin / manager: may change the 3D map
  editUnit?: string | null;   // open the editor on this unit (from Units → "Put on 3D map")
  cutaway?: string | null;    // controlled floor cut (e.g. Dashboard floor list)
  onCutaway?: (floorKey: string | null) => void;
}) {
  const model = useLoad(() => buildingApi<{ url: string; version: number; geometrySource?: string }>('/model').catch((e) => {
    if (e instanceof ApiError && e.status === 404) return null; throw e;
  }), []);
  const statusMap = useLoad(() => buildingApi<{ units: Record<string, { status: DisplayStatus }> }>('/unit-status'), []);
  const floors = useLoad(() => api<Floor[]>('/floors'), []);
  const [pick, setPick] = useState<Pick | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [cutawayState, setCutawayState] = useState<string | null>(null);
  const cutaway = cutawayProp !== undefined ? cutawayProp : cutawayState;
  const setCutaway = (v: string | null) => (cutawayProp !== undefined ? onCutaway?.(v) : setCutawayState(v));
  const [hideShell, setHideShell] = useState(true);
  const shellTouched = useRef(false);       // once the user ticks the box, don't auto-switch again
  const [look, setLook] = useState<'soft' | 'blueprint' | 'sharp'>(() => {
    const v = localStorage.getItem('destabet.look3d');
    return v === 'blueprint' || v === 'sharp' ? v : 'soft';
  });
  const changeLook = (v: 'soft' | 'blueprint' | 'sharp') => { setLook(v); localStorage.setItem('destabet.look3d', v); };
  const palette = look === 'soft' ? SOFT_COLORS : STATUS_COLORS;
  const [geometrySource, setGeometrySource] = useState('cad');
  const [dialog, setDialog] = useState<{ kind: 'rent' | 'bill'; tenant: Tenant } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // 3D map editing (merged units, closed alleys, corridor shelves)
  const map = useLoad(() => buildingApi<MapData>('/map'), []);
  const [mapData, setMapData] = useState<MapData | null>(null);
  const units = useLoad(() => (canEdit ? api<UnitRow[]>('/units') : Promise.resolve([] as UnitRow[])), [canEdit]);
  const [editing, setEditing] = useState(canEdit && !!editUnit);
  const [tool, setTool] = useState<Tool>('link');
  const [planView, setPlanView] = useState(true);   // flat floor plan while drawing (pick B)
  const [unitId, setUnitId] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [drawFloor, setDrawFloor] = useState('');
  const [modelUnits, setModelUnits] = useState<string[]>([]);
  const [surroundUrl, setSurroundUrl] = useState<string | null>(null);
  const [showSurround, setShowSurround] = useState(true);
  useEffect(() => { // Sculta-made ground layer (roads, parking, green) from OpenStreetMap, if this building has one
    const u = model.data?.url;
    if (!u) return;
    const su = u.replace(/(_v\d+)?\.glb(\?.*)?$/, '_surroundings.glb');
    if (su === u) return;
    fetch(su, { method: 'HEAD' }).then((r) => { if (r.ok) setSurroundUrl(su); }).catch(() => {});
  }, [model.data?.url]);
  const [detailUrl, setDetailUrl] = useState<string | null>(null);
  useEffect(() => { // Sculta-made facade details (e.g. the white wing on the tower's left), if this building has them
    const u = model.data?.url;
    if (!u) return;
    const du = u.replace(/(_v\d+)?\.glb(\?.*)?$/, '_details.glb');
    if (du === u) return;
    fetch(du, { method: 'HEAD' }).then((r) => { if (r.ok) setDetailUrl(du); }).catch(() => {});
  }, [model.data?.url]);
  useEffect(() => { if (map.data) setMapData(map.data); }, [map.data]);
  useEffect(() => { // preselect the unit sent from the Units page
    if (editUnit && units.data && !unitId) { const u = units.data.find((x) => x.unitNumber === editUnit); if (u) setUnitId(u.id); }
  }, [units.data, editUnit]);
  const drawing = editing && tool !== 'link' && tool !== 'erase';
  const erasing = editing && tool === 'erase';
  const pencilHeld = useRef(false);
  function addPoint(p: FloorPoint) {
    if (!drawFloor || p.floorKey !== drawFloor) { setErr(drawFloor ? 'Click on the chosen floor.' : 'Choose the floor first.'); return; }
    setErr(null);
    const sx = Math.round(p.x), sz = Math.round(p.z);   // snap to the 1 m plan grid
    if (tool === 'rect') {   // first corner, then the opposite corner → rectangle
      setDraft((d) => {
        if (d && d.floorKey === p.floorKey && d.points.length === 1) {
          const [x1, z1] = d.points[0];
          if (x1 === sx && z1 === sz) return d;
          const xa = Math.min(x1, sx), xb = Math.max(x1, sx), za = Math.min(z1, sz), zb = Math.max(z1, sz);
          return { ...d, points: [[xa, za], [xb, za], [xb, zb], [xa, zb]] };
        }
        return { floorKey: p.floorKey, points: [[sx, sz]], baseY: p.slabTop, height: 3 };
      });
      return;
    }
    setDraft((d) => d && d.floorKey === p.floorKey ? { ...d, points: [...d.points, [sx, sz]] }
      : { floorKey: p.floorKey, points: [[sx, sz]], baseY: p.slabTop, height: 3 });
  }
  function pencilDown(p: FloorPoint) {
    if (!drawFloor || p.floorKey !== drawFloor) { setErr(drawFloor ? 'Click on the chosen floor.' : 'Choose the floor first.'); return; }
    setErr(null); pencilHeld.current = true;
    setDraft({ floorKey: p.floorKey, points: [[Math.round(p.x), Math.round(p.z)]], baseY: p.slabTop, height: 3 });
  }
  function pencilMove(p: FloorPoint) {
    if (!pencilHeld.current) return;
    setDraft((d) => {
      if (!d || d.floorKey !== p.floorKey) return d;
      const [lx, lz] = d.points[d.points.length - 1];
      const sx = Math.round(p.x), sz = Math.round(p.z);
      if (sx === lx && sz === lz) return d;
      if (d.points.length > 1 && Math.hypot(sx - lx, sz - lz) < 1) return d;
      return { ...d, points: [...d.points, [sx, sz]] };
    });
  }
  const pencilUp = () => { pencilHeld.current = false; };
  useEffect(() => {
    const up = () => { pencilHeld.current = false; };
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, []);
  function handlePick(p: Pick | null) {
    if (erasing && p?.kind === 'unit' && p.shapeId) {   // eraser tool: click a drawn shape to delete it
      buildingApi(`/map/shapes/${p.shapeId}`, { method: 'DELETE' }).then(() => { map.reload(); statusMap.reload(); setPick(null); }).catch((e: Error) => setErr(e.message));
      return;
    }
    setPick(p);
  }
  useEffect(() => { if (drawing && drawFloor) { setCutaway(drawFloor); setHideShell(true); } }, [drawing, drawFloor]);
  // rough models: show the facade by default; a floor cut needs the facade hidden (the user can still tick the box)
  useEffect(() => {
    if (geometrySource === 'rough' && !shellTouched.current) setHideShell(!!cutaway);
  }, [cutaway, geometrySource]);

  useEffect(() => { // live-ish status: refresh every 60 s
    const t = setInterval(statusMap.reload, 60_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    setSummary(null);
    if (pick?.kind !== 'unit') return;
    buildingApi<Summary>(`/units/${pick.unitNumber}/summary`).then(setSummary).catch((e) => setErr(e.message));
  }, [pick]);

  const status: Record<string, DisplayStatus> = Object.fromEntries(Object.entries(statusMap.data?.units ?? {}).map(([k, v]) => [k, v.status]));
  async function openDialog(kind: 'rent' | 'bill') {
    if (!summary?.tenant) return;
    setDialog({ kind, tenant: await api<Tenant>(`/tenants/${summary.tenant.id}`).then((t) => ({ ...t, numberOfUnits: t.leases.length })) });
  }
  const refresh = () => { setDialog(null); statusMap.reload(); setPick(pick ? { ...pick } : null); };

  if (model.data === null) {
    return <section><h2>3D Building</h2><div className="card">No 3D model is registered yet. Build one with <code>scripts/build_3d.sh</code> (see AGENT_RUNBOOK.md, Phase 5).</div></section>;
  }
  return (
    <section className="viewer">
      <div className="toolbar">
        <h2>{title}</h2>
        <select value={cutaway ?? ''} onChange={(e) => setCutaway(e.target.value || null)}>
          <option value="">All floors</option>
          {floors.data?.map((f) => <option key={f.id} value={f.floorKey}>Up to {f.name}</option>)}
        </select>
        <label className="check"><input type="checkbox" checked={hideShell} onChange={(e) => { shellTouched.current = true; setHideShell(e.target.checked); }} /> Hide facade</label>
        {surroundUrl && <label className="check"><input type="checkbox" checked={showSurround} onChange={(e) => setShowSurround(e.target.checked)} /> Surroundings</label>}
        {surroundUrl && showSurround && <span className="muted" style={{ fontSize: 11 }}>Map © OpenStreetMap contributors (ODbL)</span>}
        <select value={look} onChange={(e) => changeLook(e.target.value as 'soft' | 'blueprint' | 'sharp')} aria-label="3D look">
          <option value="soft">Look: Soft</option>
          <option value="blueprint">Look: Blueprint</option>
          <option value="sharp">Look: Sharp</option>
        </select>
        {canEdit && <button className={editing ? 'active' : 'secondary'} onClick={() => { setEditing(!editing); setDraft(null); setPick(null); }}>
          {editing ? 'Done editing' : 'Edit 3D map'}</button>}
        {(geometrySource === 'rough' || model.data?.geometrySource === 'rough') && (
          <span className="badge approx" title="Built from a photo and rough sizes, not from measured plans. Unit positions and sizes are indicative only.">
            Approximate layout (not measured)
          </span>
        )}
        <span className="legend">{Object.entries(palette).map(([k, c]) => <span key={k}><i style={{ background: c }} />{k.replace(/_/g, ' ')}</span>)}</span>
      </div>
      <ErrorBox error={model.error ?? statusMap.error ?? err} />
      <div className="viewer-body">
        <div className="canvas-wrap" style={look === 'blueprint' ? { background: '#0e1a33' } : undefined}>
          {model.data && (
            <ModelBoundary><Canvas camera={{ position: [30, 25, 30], fov: 45 }} dpr={[1, 2]} gl={{ antialias: true }}>
              <hemisphereLight args={['#ffffff', '#b9c2cf', 0.55]} />
              <ambientLight intensity={0.45} />
              <directionalLight position={[20, 40, 10]} intensity={1.2} />
              <Suspense fallback={null}>
                <Bounds fit clip observe margin={1.2}>
                  <Building url={model.data.url} status={status} selected={pick} cutawayAbove={cutaway} hideShell={hideShell} onPick={handlePick}
                    palette={palette} look={look} planFloor={drawing && planView ? (drawFloor || null) : null}
                    links={mapData?.links} shapes={mapData?.shapes} draft={drawing ? draft : null}
                    onFloorPoint={drawing && tool !== 'pencil' ? addPoint : undefined}
                    onFloorPointerDown={drawing && tool === 'pencil' ? pencilDown : undefined}
                    onFloorPointerMove={drawing && tool === 'pencil' ? pencilMove : undefined}
                    onFloorPointerUp={drawing && tool === 'pencil' ? pencilUp : undefined}
                    onInfo={(i) => { setGeometrySource(i.geometrySource); setModelUnits(i.modelUnits); }} />
                </Bounds>
              </Suspense>
              {surroundUrl && showSurround && (
                <Suspense fallback={null}><Surroundings url={surroundUrl} /></Suspense>
              )}
              {detailUrl && !hideShell && (
                <Suspense fallback={null}><Surroundings url={detailUrl} /></Suspense>
              )}
              <OrbitControls makeDefault />
            </Canvas></ModelBoundary>
          )}
        </div>
        <aside className="panel">
          {editing && mapData && units.data ? (
            <MapEditor units={units.data} map={mapData} modelUnits={modelUnits} pick={pick} tool={tool} setTool={setTool}
              unitId={unitId} setUnitId={setUnitId} draft={draft} setDraft={setDraft} drawFloor={drawFloor} setDrawFloor={setDrawFloor}
              planView={planView} setPlanView={setPlanView}
              floors={floors.data ?? []} onChanged={(m) => { setMapData(m); statusMap.reload(); }} />
          ) : <>
          {!pick && <p className="muted">Click a unit or a floor slab.</p>}
          {pick?.kind === 'floor' && (() => {
            const f = floors.data?.find((x) => x.floorKey === pick.floorKey);
            return f ? <><h3>{f.name}</h3><p>{f.totalUnits} units · {f.rentedUnits} rented · {f.freeUnits} free · {f.underMaintenance} maintenance</p></> : null;
          })()}
          {summary && (
            <>
              <h3>Unit {summary.unit.unitNumber} <Badge value={summary.displayStatus} /></h3>
              <p>{summary.unit.floorName} · {etb(summary.unit.rentGross)} / month{summary.unit.sizeM2 ? ` · ${summary.unit.sizeM2} m²` : ''}</p>
              {summary.tenant ? <p><b>{summary.tenant.fullName}</b>{summary.tenant.phone ? ` · ${summary.tenant.phone}` : ''}
                {summary.late && <LateFlag flag={summary.late.lateFlag} overdueDays={summary.late.overdueDays} latePayments12m={summary.late.latePayments12m} />}</p> : <p>Free unit</p>}
              {summary.lease && (
                <ul>
                  <li>Rent: {daysLabel(summary.lease.rentDays)}</li>
                  <li>Bill: {daysLabel(summary.lease.billDays, 'No bill date')}</li>
                  <li>Contract: {daysLabel(summary.lease.contractDays)}</li>
                </ul>
              )}
              {summary.openPenalties.length > 0 && <p className="neg">Open penalties: {summary.openPenalties.map((p) => etb(p.amount)).join(', ')}</p>}
              {summary.parking.length > 0 && <p>Parked: {summary.parking.map((p) => `${p.plate} (${p.spaceId ?? '—'})`).join(', ')}</p>}
              <p className="muted">Equipment: {summary.unit.equipment || 'not specified'} · Problems: {summary.unit.problems || 'not specified'}</p>
              {summary.tenant && (
                <div className="row">
                  <button onClick={() => openDialog('rent')}>Collect Rent</button>
                  <button onClick={() => openDialog('bill')}>Add Bill</button>
                </div>
              )}
            </>
          )}
          </>}
        </aside>
      </div>
      {dialog?.kind === 'rent' && <CollectRent tenant={dialog.tenant} onClose={() => setDialog(null)} onSaved={refresh} />}
      {dialog?.kind === 'bill' && <BillPayment tenant={dialog.tenant} onClose={() => setDialog(null)} onSaved={refresh} />}
    </section>
  );
}
