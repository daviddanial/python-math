import { useMemo, useState } from 'react';
import { buildingApi } from '../lib/api';
import type { Draft, MapLink, MapShape, Pick } from '../three/Building';
import { ErrorBox } from '../ui';

export interface MapData { links: MapLink[]; shapes: MapShape[] }
export interface UnitRow { id: string; unitNumber: string; floorKey: string; floorName: string }
export type Tool = 'link' | 'draw' | 'rect' | 'pencil' | 'erase';
export type DrawHow = 'corners' | 'size';
/** Rectangle from one corner and typed sizes (negative = the other direction). */
export function rectFrom([x, z]: [number, number], w: number, d: number): [number, number][] {
  const r = (v: number) => Math.round(v * 100) / 100;
  return [[x, z], [r(x + w), z], [r(x + w), r(z + d)], [x, r(z + d)]];
}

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
  floors, onChanged, snap, setSnap, drawHow, setDrawHow, size, setSize }: {
  snap: number; setSnap: (n: number) => void; drawHow: DrawHow; setDrawHow: (h: DrawHow) => void;
  size: { w: number; d: number }; setSize: (s: { w: number; d: number }) => void;
  units: UnitRow[]; map: MapData; modelUnits: string[]; pick: Pick | null;
  tool: Tool; setTool: (t: Tool) => void; unitId: string; setUnitId: (id: string) => void;
  draft: Draft | null; setDraft: (d: Draft | null) => void; drawFloor: string; setDrawFloor: (k: string) => void;
  floors: { floorKey: string; name: string }[]; onChanged: (m: MapData) => void;
}) {
  const [kind, setKind] = useState<Kind>('room');
  const [scale, setScale] = useState(100);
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
          <div className="row">
            <label className="field"><span>How</span>
              <select value={drawHow} onChange={(e) => { setDrawHow(e.target.value as DrawHow); setDraft(null); }}>
                <option value="corners">Click the corners</option><option value="size">One corner + type the sizes</option>
              </select></label>
            <label className="field"><span>Snap to</span>
              <select value={snap} onChange={(e) => setSnap(Number(e.target.value))}>
                <option value={0}>off</option><option value={0.25}>0.25 m</option><option value={0.5}>0.5 m</option><option value={1}>1 m</option>
              </select></label>
          </div>
          {drawHow === 'size' && (
            <div className="row">
              <label className="field"><span>Width (m, along the grid →)</span><input type="number" step="0.1" value={size.w}
                onChange={(e) => { const w = Number(e.target.value) || 0; setSize({ ...size, w }); if (draft?.points[0]) setDraft({ ...draft, points: rectFrom(draft.points[0], w, size.d) }); }} /></label>
              <label className="field"><span>Depth (m, ↓)</span><input type="number" step="0.1" value={size.d}
                onChange={(e) => { const d = Number(e.target.value) || 0; setSize({ ...size, d }); if (draft?.points[0]) setDraft({ ...draft, points: rectFrom(draft.points[0], size.w, d) }); }} /></label>
            </div>
          )}
          <p className="muted">{!drawFloor ? 'Choose the floor first: the view turns flat, seen from above, with a 1 m grid.'
            : tool === 'rect' ? 'Rectangle: click one corner, then the opposite corner on the plan (snaps to the grid).'
            : tool === 'pencil' ? 'Pencil: press and drag on the plan to draw freely (snaps to the grid).'
            : drawHow === 'size' ? 'Click one corner on the plan; the shape uses the width and depth above (minus = the other way).'
            : 'Click the corners on the plan, one after another (at least 3). Corners snap to the grid.'}</p>
          {draft && (
            <>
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
