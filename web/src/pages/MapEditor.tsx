import { useMemo, useState } from 'react';
import { buildingApi } from '../lib/api';
import type { Draft, MapLink, MapShape, Pick } from '../three/Building';
import { ErrorBox } from '../ui';

export interface MapData { links: MapLink[]; shapes: MapShape[] }
export interface UnitRow { id: string; unitNumber: string; floorKey: string; floorName: string }
export type Tool = 'link' | 'draw' | 'rect' | 'pencil' | 'erase';

const KINDS = { room: { label: 'Shop / room', height: 3 }, shelf: { label: 'Shelf in a corridor', height: 1.8 }, area: { label: 'Extra floor area', height: 0.1 } } as const;
type Kind = keyof typeof KINDS;

export function area(p: [number, number][]) {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const [x1, z1] = p[i], [x2, z2] = p[(i + 1) % p.length]; a += x1 * z2 - x2 * z1; }
  return Math.abs(a) / 2;
}
/** Grow or shrink an outline around its middle (1 = same size). */
export function scalePoints(p: [number, number][], f: number): [number, number][] {
  const cx = p.reduce((a, q) => a + q[0], 0) / p.length, cz = p.reduce((a, q) => a + q[1], 0) / p.length;
  return p.map(([x, z]) => [Math.round((cx + (x - cx) * f) * 100) / 100, Math.round((cz + (z - cz) * f) * 100) / 100]);
}

/** Show which units are on the 3D map, link model pieces to units (merge / hide), draw new shapes. */
export function MapEditor({ units, map, modelUnits, pick, tool, setTool, unitId, setUnitId, draft, setDraft, drawFloor, setDrawFloor,
  floors, onChanged, planView, setPlanView }: {
  units: UnitRow[]; map: MapData; modelUnits: string[]; pick: Pick | null;
  tool: Tool; setTool: (t: Tool) => void; unitId: string; setUnitId: (id: string) => void;
  draft: Draft | null; setDraft: (d: Draft | null) => void; drawFloor: string; setDrawFloor: (k: string) => void;
  floors: { floorKey: string; name: string }[]; onChanged: (m: MapData) => void;
  planView: boolean; setPlanView: (v: boolean) => void;
}) {
  const [kind, setKind] = useState<Kind>('room');
  const [scale, setScale] = useState(100);
  const [rw, setRw] = useState('');
  const [rd, setRd] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const unit = units.find((u) => u.id === unitId) ?? null;

  const onMap = useMemo(() => {
    const link = new Map(map.links.map((l) => [l.modelUnit, l]));
    const s = new Set<string>();
    for (const m of modelUnits) { const l = link.get(m); if (!l) s.add(m); else if (!l.hidden && l.unitNumber) s.add(l.unitNumber); }
    for (const sh of map.shapes) s.add(sh.unitNumber);
    return s;
  }, [map, modelUnits]);
  const missing = units.filter((u) => !onMap.has(u.unitNumber));

  async function call(path: string, method: string, body?: object) {
    setBusy(true);
    try { const r = await buildingApi<MapData>(`/map${path}`, { method, body }); onChanged(r); setErr(null); return true; }
    catch (e) { setErr((e as Error).message); return false; }
    finally { setBusy(false); }
  }
  const link = (modelUnit: string, id: string | null, hidden = false) => call(`/links`, 'PUT', { modelUnit, unitId: id, hidden });

  const scaled = draft && draft.points.length > 2 ? scalePoints(draft.points, scale / 100) : draft?.points ?? [];
  async function saveShape() {
    if (!unit || !draft || draft.points.length < 3) return;
    const ok = await call(`/shapes`, 'POST', { unitId: unit.id, floorKey: draft.floorKey, kind, points: scaled, baseY: draft.baseY, height: draft.height });
    if (ok) { setDraft(null); setScale(100); }
  }
  const myShapes = map.shapes.filter((s) => s.unitId === unitId);
  const piece = pick?.kind === 'unit' && pick.modelUnit ? pick.modelUnit : null;
  const pieceLink = piece ? map.links.find((l) => l.modelUnit === piece) : undefined;

  return (
    <div className="map-editor">
      <h3>Edit the 3D map</h3>
      <p className="muted">Use this when shops are merged, an alley is closed and rented, or shelves are put in a corridor. Changes show at once for everyone, including the QR page.</p>
      <label className="field"><span>Unit</span>
        <select value={unitId} onChange={(e) => setUnitId(e.target.value)}>
          <option value="">Choose a unit…</option>
          {missing.length > 0 && <optgroup label="Not on the 3D map yet">{missing.map((u) => <option key={u.id} value={u.id}>{u.unitNumber} · {u.floorName}</option>)}</optgroup>}
          <optgroup label="On the 3D map">{units.filter((u) => onMap.has(u.unitNumber)).map((u) => <option key={u.id} value={u.id}>{u.unitNumber} · {u.floorName}</option>)}</optgroup>
        </select>
      </label>
      {missing.length > 0 && <p className="warn-line">{missing.length} unit{missing.length > 1 ? 's are' : ' is'} not on the 3D map: {missing.slice(0, 8).map((u) => u.unitNumber).join(', ')}{missing.length > 8 ? '…' : ''}</p>}
      <div className="seg" role="tablist">
        <button role="tab" aria-selected={tool === 'link'} className={tool === 'link' ? 'active' : 'secondary'} onClick={() => { setTool('link'); setDraft(null); }}>Link pieces</button>
        <button role="tab" aria-selected={tool === 'draw'} className={tool === 'draw' ? 'active' : 'secondary'} onClick={() => setTool('draw')}>Draw a shape</button>
        <button role="tab" aria-selected={tool === 'rect'} className={tool === 'rect' ? 'active' : 'secondary'} onClick={() => setTool('rect')}>Rectangle</button>
        <button role="tab" aria-selected={tool === 'pencil'} className={tool === 'pencil' ? 'active' : 'secondary'} onClick={() => setTool('pencil')}>Pencil</button>
        <button role="tab" aria-selected={tool === 'erase'} className={tool === 'erase' ? 'active' : 'secondary'} onClick={() => { setTool('erase'); setDraft(null); }}>Eraser</button>
      </div>

      {tool === 'link' && (
        <div>
          <p className="muted">Click a piece of the building. Give it to the chosen unit (two shops rented together = give both pieces to one unit), hide it, or put it back.</p>
          {piece && (
            <div className="piece">
              <b>Piece {piece}</b> {pieceLink ? (pieceLink.hidden ? '· hidden' : `· shown as unit ${pieceLink.unitNumber}`) : '· its own unit'}
              <div className="row">
                <button disabled={!unit || busy} onClick={() => unit && link(piece, unit.id)}>{unit ? `Give to unit ${unit.unitNumber}` : 'Choose a unit first'}</button>
                <button className="secondary" disabled={busy} onClick={() => link(piece, null, true)}>Hide piece</button>
                {pieceLink && <button className="link" disabled={busy} onClick={() => link(piece, null, false)}>Put back as {piece}</button>}
              </div>
            </div>
          )}
          {map.links.length > 0 && (
            <details><summary>{map.links.length} changed piece{map.links.length > 1 ? 's' : ''}</summary>
              <ul className="plain">{map.links.map((l) => <li key={l.modelUnit}>{l.modelUnit} → {l.hidden ? 'hidden' : `unit ${l.unitNumber}`} <button className="link" onClick={() => link(l.modelUnit, null, false)}>undo</button></li>)}</ul>
            </details>
          )}
        </div>
      )}

      {(tool === 'draw' || tool === 'rect' || tool === 'pencil') && (
        <div>
          <div className="row">
            <label className="field"><span>Floor</span>
              <select value={drawFloor} onChange={(e) => { setDrawFloor(e.target.value); setDraft(null); }}>
                <option value="">Choose…</option>{floors.map((f) => <option key={f.floorKey} value={f.floorKey}>{f.name}</option>)}
              </select></label>
            <label className="field"><span>What is it?</span>
              <select value={kind} onChange={(e) => { const k = e.target.value as Kind; setKind(k); if (draft) setDraft({ ...draft, height: KINDS[k].height }); }}>
                {(Object.keys(KINDS) as Kind[]).map((k) => <option key={k} value={k}>{KINDS[k].label}</option>)}
              </select></label>
          </div>
          <p className="muted">{!drawFloor ? 'Choose the floor first: the floors above it are hidden so you can click on it.'
            : tool === 'rect' ? 'Rectangle: click one corner, then the opposite corner on the floor (snaps to the 1 m grid).'
            : tool === 'pencil' ? 'Pencil: press and drag on the floor to draw freely (snaps to the 1 m grid).'
            : planView ? 'Flat floor plan: click the corners on the floor (they snap to the 1 m grid), one after another (at least 3).'
            : 'Click the corners on the floor, one after another (at least 3). The yellow shape follows your clicks.'}</p>
          <label className="check"><input type="checkbox" checked={planView} onChange={(e) => setPlanView(e.target.checked)} /> Flat floor plan from above (1 m grid, snaps)</label>
          {draft && (
            <>
              <div className="row">
                <label className="field"><span>Width (m)</span><input type="number" min="0.5" step="0.5" value={rw} onChange={(e) => setRw(e.target.value)} /></label>
                <label className="field"><span>Depth (m)</span><input type="number" min="0.5" step="0.5" value={rd} onChange={(e) => setRd(e.target.value)} /></label>
                <button className="secondary" disabled={!draft.points.length || !(Number(rw) > 0) || !(Number(rd) > 0)} onClick={() => {
                  const [x, z] = draft.points[draft.points.length - 1];
                  const w = Number(rw), d = Number(rd);
                  setDraft({ ...draft, points: [[x, z], [x + w, z], [x + w, z + d], [x, z + d]] });
                }}>Make rectangle (w × d)</button>
              </div>
              <div className="row">
                <label className="field"><span>Height (m)</span><input type="number" min="0.05" max="20" step="0.1" value={draft.height}
                  onChange={(e) => setDraft({ ...draft, height: Math.max(0.05, Number(e.target.value) || 0.05) })} /></label>
                <label className="field"><span>Size {scale}%</span><input type="range" min="50" max="200" step="5" value={scale}
                  onChange={(e) => setScale(Number(e.target.value))} aria-label="Scale the shape" /></label>
              </div>
              <p className="muted">{draft.points.length} corner{draft.points.length === 1 ? '' : 's'}{scaled.length > 2 ? ` · about ${area(scaled).toFixed(1)} m²` : ''}</p>
              <div className="row">
                <button className="secondary" disabled={!draft.points.length} onClick={() => setDraft({ ...draft, points: draft.points.slice(0, -1) })}>Undo corner</button>
                <button className="secondary" onClick={() => { setDraft(null); setScale(100); }}>Clear</button>
                <button disabled={!unit || draft.points.length < 3 || busy} onClick={saveShape}>{unit ? `Save for unit ${unit.unitNumber}` : 'Choose a unit'}</button>
              </div>
            </>
          )}
        </div>
      )}

      {tool === 'erase' && (
        <p className="muted">Eraser: click a drawn shape on the 3D model to delete it. (The list below also deletes.)</p>
      )}

      {unit && myShapes.length > 0 && (
        <div className="shapes">
          <b>Drawn for unit {unit.unitNumber}</b>
          {myShapes.map((s) => (
            <div key={s.id} className="shape-row">
              <span>{KINDS[s.kind].label} · {floors.find((f) => f.floorKey === s.floorKey)?.name ?? s.floorKey} · {area(s.points).toFixed(1)} m² · {s.height} m</span>
              <span className="row">
                <button className="secondary" disabled={busy} onClick={() => call(`/shapes/${s.id}`, 'PUT', { points: scalePoints(s.points, 0.9) })} aria-label="Smaller">−10%</button>
                <button className="secondary" disabled={busy} onClick={() => call(`/shapes/${s.id}`, 'PUT', { points: scalePoints(s.points, 1.1) })} aria-label="Bigger">+10%</button>
                <button className="secondary" disabled={busy} onClick={() => call(`/shapes/${s.id}`, 'PUT', { height: Math.min(20, s.height + 0.5) })}>Taller</button>
                <button className="secondary" disabled={busy || s.height <= 0.5} onClick={() => call(`/shapes/${s.id}`, 'PUT', { height: Math.max(0.1, s.height - 0.5) })}>Lower</button>
                <button className="link danger" disabled={busy} onClick={() => call(`/shapes/${s.id}`, 'DELETE')}>Delete</button>
              </span>
            </div>
          ))}
        </div>
      )}
      <ErrorBox error={err} />
    </div>
  );
}
