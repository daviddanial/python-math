import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { buildingApi } from '../lib/api';
import type { Draft, MapLink, MapShape, Pick } from '../three/Building';
import { ErrorBox } from '../ui';

export interface MapData { links: MapLink[]; shapes: MapShape[] }
export interface UnitRow { id: string; unitNumber: string; floorKey: string; floorName: string }
/** The editor's three jobs, and the start screen that offers them. */
export type Tool = 'choose' | 'merge' | 'draw' | 'erase';
/** How a new unit is drawn on the plan. */
export type DrawHow = 'rect' | 'corners' | 'pencil' | 'size';
/** Pieces tinted on the 3D model while editing. Key: the model piece ("102") or "shape:<id>" for a drawn shape. */
export type Marks = Record<string, 'keep' | 'join' | 'remove'>;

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

/** The key a pick is marked and compared by: the model piece, or the drawn shape. */
export const pickKey = (p: Pick) => (p.kind === 'unit' ? (p.shapeId ? `shape:${p.shapeId}` : p.modelUnit ?? p.unitNumber) : '');

const svg = (d: ReactNode) => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
const TASKS = {
  merge: { title: 'Merge shops', hint: 'Two or more shops rented together become one unit.',
    icon: svg(<><rect x="2.5" y="6" width="8" height="12" rx="1.5" /><rect x="13.5" y="6" width="8" height="12" rx="1.5" strokeDasharray="2 2" /><path d="M8 12h8m-2.5-2.5L16 12l-2.5 2.5" /></>) },
  draw: { title: 'Draw a new unit', hint: 'A shop that is not on the 3D yet, a closed alley, shelves in a corridor.',
    icon: svg(<><path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 013 3L8 19l-4 1z" /><path d="M14.5 6.5l3 3" /></>) },
  erase: { title: 'Remove from the map', hint: 'Take a shop or a drawn shape off the 3D. The unit and its tenant stay.',
    icon: svg(<><path d="M7 20h13" /><path d="M5.5 15.5l8.8-8.8a2 2 0 012.8 0l2.2 2.2a2 2 0 010 2.8L13 18H8z" /><path d="M10 11l5 5" /></>) },
} as const;
const HOW: Record<DrawHow, { label: string; hint: string }> = {
  rect: { label: 'Rectangle', hint: 'Click one corner on the plan, then the opposite corner. Click again to start over.' },
  corners: { label: 'Corners', hint: 'Click each corner in turn (3 or more), going round the shape.' },
  pencil: { label: 'Pencil', hint: 'Press and drag on the plan to draw the outline by hand; let go to finish.' },
  size: { label: 'Exact size', hint: 'Type the width and depth, then click where the first corner goes (minus = the other way).' },
};

type Done = { label: string; undo: () => Promise<unknown> };

/**
 * Edit the 3D map in three plain jobs, each in numbered steps: merge shops (click the one that keeps its number,
 * click the ones that join it, Merge), draw a new unit (floor, how, draw, which unit, Save), remove from the map
 * (click, confirm). The pieces involved are tinted on the 3D model. Every change can be undone; Esc steps back,
 * Enter does the step's main button, Ctrl+Z undoes (or takes back the last corner while drawing).
 */
export function MapEditor({ units, map, modelUnits, pick, setPick, tool, setTool, unitId, setUnitId, draft, setDraft, drawFloor, setDrawFloor,
  floors, onChanged, snap, setSnap, drawHow, setDrawHow, size, setSize, onMarks }: {
  snap: number; setSnap: (n: number) => void; drawHow: DrawHow; setDrawHow: (h: DrawHow) => void;
  size: { w: number; d: number }; setSize: (s: { w: number; d: number }) => void;
  units: UnitRow[]; map: MapData; modelUnits: string[]; pick: Pick | null; setPick: (p: Pick | null) => void;
  tool: Tool; setTool: (t: Tool) => void; unitId: string; setUnitId: (id: string) => void;
  draft: Draft | null; setDraft: (d: Draft | null) => void; drawFloor: string; setDrawFloor: (k: string) => void;
  floors: { floorKey: string; name: string }[]; onChanged: (m: MapData) => void; onMarks: (m: Marks) => void;
}) {
  const [kind, setKind] = useState<Kind>('room');
  const [scale, setScale] = useState(100);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [keep, setKeep] = useState<Pick | null>(null);     // merge: the shop that keeps its number
  const [join, setJoin] = useState<Pick[]>([]);            // merge: the shops that become part of it
  const [target, setTarget] = useState<Pick | null>(null); // remove: what goes off the map
  const [done, setDone] = useState<Done[]>([]);            // undo history, newest last
  const [note, setNote] = useState<string | null>(null);   // what the last action did
  const unit = units.find((u) => u.id === unitId) ?? null;
  const unitByNumber = useMemo(() => new Map(units.map((u) => [u.unitNumber, u])), [units]);
  const linkOf = useMemo(() => new Map(map.links.map((l) => [l.modelUnit, l])), [map.links]);
  const floorName = (k: string) => floors.find((f) => f.floorKey === k)?.name ?? k;
  const pickName = (p: Pick) => p.kind !== 'unit' ? '' : p.shapeId ? `drawn ${p.unitNumber}`
    : p.modelUnit && p.modelUnit !== p.unitNumber ? `${p.modelUnit} (part of ${p.unitNumber})` : p.unitNumber;

  const onMap = useMemo(() => {
    const s = new Set<string>();
    for (const m of modelUnits) { const l = linkOf.get(m); if (!l) s.add(m); else if (!l.hidden && l.unitNumber) s.add(l.unitNumber); }
    for (const sh of map.shapes) s.add(sh.unitNumber);
    return s;
  }, [map, modelUnits, linkOf]);
  const missing = units.filter((u) => !onMap.has(u.unitNumber));

  // a new job starts clean
  useEffect(() => { setKeep(null); setJoin([]); setTarget(null); setNote(null); setErr(null); }, [tool]);
  // clicks on the 3D model fill the current step
  const seen = useRef<Pick | null>(null);
  useEffect(() => {
    if (pick === seen.current) return;
    seen.current = pick;
    if (!pick || pick.kind !== 'unit') return;
    if (tool === 'merge') {
      setNote(null);
      if (!keep) { setKeep(pick); return; }
      const k = pickKey(pick);
      if (k === pickKey(keep)) return;                       // the kept shop again: nothing to add
      setJoin((j) => (j.some((x) => pickKey(x) === k) ? j.filter((x) => pickKey(x) !== k) : [...j, pick]));
    } else if (tool === 'erase') { setNote(null); setTarget(pick); }
  }, [pick, tool]);
  // tint what the steps hold: blue keeps its number, amber joins it, red goes off the map
  useEffect(() => {
    const m: Marks = {};
    if (tool === 'merge') { if (keep) m[pickKey(keep)] = 'keep'; for (const p of join) m[pickKey(p)] = 'join'; }
    if (tool === 'erase' && target) m[pickKey(target)] = 'remove';
    onMarks(m);
  }, [tool, keep, join, target]);
  useEffect(() => () => onMarks({}), []);

  async function call<T = MapData>(path: string, method: string, body?: object): Promise<T | null> {
    setBusy(true);
    try { const r = await buildingApi<T>(`/map${path}`, { method, body }); onChanged(r as unknown as MapData); setErr(null); return r; }
    catch (e) { setErr((e as Error).message); return null; }
    finally { setBusy(false); }
  }
  const remember = (label: string, undo: () => Promise<unknown>) => setDone((d) => [...d.slice(-19), { label, undo }]);
  /** Put a model piece back the way it was: its earlier link, or its own number. */
  const restoreLink = (piece: string, before: MapLink | undefined) =>
    call('/links', 'PUT', { modelUnit: piece, unitId: before?.unitId ?? null, hidden: before?.hidden ?? false });
  async function undoLast() {
    const last = done[done.length - 1];
    if (!last || busy) return;
    setDone((d) => d.slice(0, -1));
    await last.undo();
    setNote(`Undone: ${last.label}.`);
  }

  // ---- merge
  const keepUnit = keep?.kind === 'unit' ? unitByNumber.get(keep.unitNumber) ?? null : null;
  const startAgain = () => { setKeep(null); setJoin([]); setPick(null); setNote(null); };
  async function doMerge() {
    if (!keepUnit || !join.length || busy) return;
    const back: (() => Promise<unknown>)[] = [];
    for (const p of join) {
      if (p.kind !== 'unit') continue;
      if (p.shapeId) {   // a drawn shape now belongs to the kept unit
        const s = map.shapes.find((x) => x.id === p.shapeId);
        if (!(await call(`/shapes/${p.shapeId}`, 'PUT', { unitId: keepUnit.id }))) return;
        if (s) back.push(() => call(`/shapes/${p.shapeId}`, 'PUT', { unitId: s.unitId }));
      } else if (p.modelUnit) {
        const piece = p.modelUnit, before = linkOf.get(piece);
        if (!(await call('/links', 'PUT', { modelUnit: piece, unitId: keepUnit.id, hidden: false }))) return;
        back.push(() => restoreLink(piece, before));
      }
    }
    const names = join.map(pickName).join(', ');
    remember(`merged ${names} into ${keepUnit.unitNumber}`, async () => { for (const b of back.reverse()) await b(); });
    setNote(`Done: ${names} ${join.length > 1 ? 'are' : 'is'} now part of unit ${keepUnit.unitNumber}.`);
    setKeep(null); setJoin([]); setPick(null);
  }
  const merges = useMemo(() => {   // unit number -> pieces given to it
    const g = new Map<string, string[]>();
    for (const l of map.links) if (!l.hidden && l.unitNumber) g.set(l.unitNumber, [...(g.get(l.unitNumber) ?? []), l.modelUnit]);
    return [...g.entries()].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
  }, [map.links]);
  async function split(unitNumber: string, pieces: string[]) {
    for (const piece of pieces) if (!(await call('/links', 'PUT', { modelUnit: piece, unitId: null, hidden: false }))) return;
    const u = unitByNumber.get(unitNumber);
    if (u) remember(`split ${pieces.join(', ')} from ${unitNumber}`, async () => {
      for (const piece of pieces) await call('/links', 'PUT', { modelUnit: piece, unitId: u.id, hidden: false });
    });
    setNote(`Split: ${pieces.join(', ')} ${pieces.length > 1 ? 'have' : 'has'} its own number again.`);
  }

  // ---- remove
  async function doRemove() {
    if (!target || target.kind !== 'unit' || busy) return;
    const name = pickName(target);
    if (target.shapeId) {
      const s = map.shapes.find((x) => x.id === target.shapeId);
      if (!(await call(`/shapes/${target.shapeId}`, 'DELETE'))) return;
      if (s) remember(`removed ${name}`, () => call('/shapes', 'POST',
        { unitId: s.unitId, floorKey: s.floorKey, kind: s.kind, points: s.points, baseY: s.baseY, height: s.height }));
    } else if (target.modelUnit) {
      const piece = target.modelUnit, before = linkOf.get(piece);
      if (!(await call('/links', 'PUT', { modelUnit: piece, unitId: null, hidden: true }))) return;
      remember(`removed ${name} from the map`, () => restoreLink(piece, before));
    }
    setNote(`Removed ${name} from the 3D map. Undo brings it back.`);
    setTarget(null); setPick(null);
  }
  const hiddenPieces = map.links.filter((l) => l.hidden);

  // ---- draw
  const scaled = draft && draft.points.length > 2 ? scalePoints(draft.points, scale / 100) : draft?.points ?? [];
  const drawn = !!draft && draft.points.length >= 3;
  async function saveShape() {
    if (!unit || !draft || draft.points.length < 3 || busy) return;
    const r = await call<MapData & { id: string }>('/shapes', 'POST',
      { unitId: unit.id, floorKey: draft.floorKey, kind, points: scaled, baseY: draft.baseY, height: draft.height });
    if (!r) return;
    const id = r.id, n = unit.unitNumber;
    remember(`drew unit ${n}`, () => call(`/shapes/${id}`, 'DELETE'));
    setNote(`Saved: unit ${n} is on the 3D map. Draw the next one, or go back to all tools.`);
    setDraft(null); setScale(100);
  }
  const myShapes = map.shapes.filter((s) => s.unitId === unitId);

  // keyboard: Esc steps back, Enter = the step's main button, Ctrl+Z = undo (last corner while drawing)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName);
      if (e.key === 'Escape') {
        if (draft) setDraft(null);
        else if (keep || join.length || target) { setKeep(null); setJoin([]); setTarget(null); setPick(null); }
        else if (tool !== 'choose') setTool('choose');
        return;
      }
      if (typing) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (tool === 'draw' && draft?.points.length) setDraft({ ...draft, points: draft.points.slice(0, -1) });
        else undoLast();
        return;
      }
      if (e.key === 'Enter') {
        if (tool === 'merge') doMerge();
        else if (tool === 'erase') doRemove();
        else if (tool === 'draw') saveShape();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const step = (state: 'now' | 'done' | '', title: string, body?: ReactNode, hint?: string) => (
    <li className={state}><b>{title}</b>{hint && <small>{hint}</small>}{body}</li>
  );
  // which unit a new shape is: the ones not on the 3D yet first, then the floor being drawn on, then the rest
  const opt = (u: UnitRow) => <option key={u.id} value={u.id}>{u.unitNumber} · {u.floorName}</option>;
  const placed = units.filter((u) => onMap.has(u.unitNumber));
  const unitOptions = (
    <>
      <option value="">Choose the unit…</option>
      {missing.length > 0 && <optgroup label="Not on the 3D map yet">{missing.map(opt)}</optgroup>}
      {drawFloor && <optgroup label={`On ${floorName(drawFloor)}`}>{placed.filter((u) => u.floorKey === drawFloor).map(opt)}</optgroup>}
      <optgroup label={drawFloor ? 'Other floors' : 'Already on the 3D map'}>{placed.filter((u) => !drawFloor || u.floorKey !== drawFloor).map(opt)}</optgroup>
    </>
  );

  return (
    <div className="map-editor">
      <div className="me-head">
        {tool !== 'choose' && <button className="link" onClick={() => setTool('choose')} title="Esc">← All tools</button>}
        <h3>{tool === 'choose' ? 'Edit the 3D map' : TASKS[tool].title}</h3>
      </div>

      {tool === 'choose' && (
        <>
          <p className="muted">What do you want to change? It shows at once for everyone, the QR page too, and every change can be undone.</p>
          <div className="tasks">
            {(['merge', 'draw', 'erase'] as const).map((t) => (
              <button key={t} className="task" onClick={() => setTool(t)}>
                <span className="ico" aria-hidden="true">{TASKS[t].icon}</span>
                <span><b>{TASKS[t].title}</b><small>{TASKS[t].hint}</small></span>
              </button>
            ))}
          </div>
          {missing.length > 0 && (
            <p className="warn-line">{missing.length} unit{missing.length > 1 ? 's are' : ' is'} not on the 3D map: {missing.slice(0, 8).map((u) => u.unitNumber).join(', ')}{missing.length > 8 ? '…' : ''}.{' '}
              <button className="link" onClick={() => setTool('draw')}>Draw {missing.length > 1 ? 'them' : 'it'}</button></p>
          )}
        </>
      )}

      {tool === 'merge' && (
        <>
          <ol className="steps">
            {step(!keep ? 'now' : 'done', 'Click the shop that keeps its number',
              keep && <span className="chips"><span className="chip keep">{pickName(keep)} · {floorName(keep.kind === 'unit' ? keep.floorKey : '')}
                <button aria-label="Choose another" onClick={startAgain}>×</button></span></span>,
              keep ? undefined : 'on the 3D model; choose a floor on the strip to see inside')}
            {step(keep && !join.length ? 'now' : join.length ? 'done' : '', 'Click the shop(s) that join it',
              join.length > 0 && <span className="chips">{join.map((p) => (
                <span key={pickKey(p)} className="chip join">{pickName(p)}
                  <button aria-label={`Take ${pickName(p)} out`} onClick={() => setJoin(join.filter((x) => pickKey(x) !== pickKey(p)))}>×</button></span>))}</span>,
              keep ? 'click a shop again to take it out' : undefined)}
            {step(keepUnit && join.length ? 'now' : '', 'Merge',
              <div className="row">
                <button disabled={!keepUnit || !join.length || busy} onClick={doMerge} title="Enter">
                  {keepUnit && join.length ? `Merge ${join.length + 1} shops into ${keepUnit.unitNumber}` : 'Merge'}</button>
                {(keep || join.length > 0) && <button className="secondary" onClick={startAgain} title="Esc">Start again</button>}
              </div>)}
          </ol>
          {keep && !keepUnit && <p className="warn-line">Unit {keep.kind === 'unit' ? keep.unitNumber : ''} is not in the unit list, so nothing can join it. Add it under Units first.</p>}
          {merges.length > 0 && (
            <details className="me-list"><summary>Merged shops ({merges.length})</summary>
              <ul className="plain">{merges.map(([n, pieces]) => (
                <li key={n}><b>{n}</b> ← {pieces.join(', ')} <button className="link" disabled={busy} onClick={() => split(n, pieces)}>Split again</button></li>))}</ul>
            </details>
          )}
        </>
      )}

      {tool === 'erase' && (
        <>
          <ol className="steps">
            {step(!target ? 'now' : 'done', 'Click what to take off the map',
              target && <span className="chips"><span className="chip remove">{pickName(target)} · {floorName(target.kind === 'unit' ? target.floorKey : '')}
                <button aria-label="Choose another" onClick={() => { setTarget(null); setPick(null); }}>×</button></span></span>,
              target ? undefined : 'a shop, a room or a shape you drew')}
            {step(target ? 'now' : '', 'Confirm',
              <div className="row">
                <button className="solid-danger" disabled={!target || busy} onClick={doRemove} title="Enter">{target ? `Remove ${pickName(target)}` : 'Remove'}</button>
                {target && <button className="secondary" onClick={() => { setTarget(null); setPick(null); }} title="Esc">Cancel</button>}
              </div>, 'the unit and its tenant stay in the system; only its place on the 3D map goes')}
          </ol>
          {hiddenPieces.length > 0 && (
            <details className="me-list"><summary>Taken off the map ({hiddenPieces.length})</summary>
              <ul className="plain">{hiddenPieces.map((l) => (
                <li key={l.modelUnit}>{l.modelUnit} <button className="link" disabled={busy} onClick={async () => {
                  if (await call('/links', 'PUT', { modelUnit: l.modelUnit, unitId: null, hidden: false })) {
                    remember(`showed ${l.modelUnit} again`, () => call('/links', 'PUT', { modelUnit: l.modelUnit, unitId: null, hidden: true }));
                    setNote(`${l.modelUnit} is back on the 3D map.`);
                  }
                }}>Show again</button></li>))}</ul>
            </details>
          )}
        </>
      )}

      {tool === 'draw' && (
        <>
          <ol className="steps">
            {step(!drawFloor ? 'now' : 'done', 'Floor',
              <select value={drawFloor} onChange={(e) => { setDrawFloor(e.target.value); setDraft(null); }} aria-label="Floor">
                <option value="">Choose the floor…</option>{floors.map((f) => <option key={f.floorKey} value={f.floorKey}>{f.name}</option>)}
              </select>, drawFloor ? undefined : 'the view turns flat, seen from above, with a 1 m grid')}
            {step(drawFloor && !draft ? 'now' : drawFloor ? 'done' : '', 'How',
              <>
                <div className="seg how">{(Object.keys(HOW) as DrawHow[]).map((h) => (
                  <button key={h} className={drawHow === h ? 'active' : 'secondary'} aria-pressed={drawHow === h}
                    onClick={() => { setDrawHow(h); setDraft(null); }}>{HOW[h].label}</button>))}</div>
                <small>{HOW[drawHow].hint}</small>
                {drawHow === 'size' && (
                  <div className="row">
                    <label className="field"><span>Width (m →)</span><input type="number" step="0.1" value={size.w}
                      onChange={(e) => { const w = Number(e.target.value) || 0; setSize({ ...size, w }); if (draft?.points[0]) setDraft({ ...draft, points: rectFrom(draft.points[0], w, size.d) }); }} /></label>
                    <label className="field"><span>Depth (m ↓)</span><input type="number" step="0.1" value={size.d}
                      onChange={(e) => { const d = Number(e.target.value) || 0; setSize({ ...size, d }); if (draft?.points[0]) setDraft({ ...draft, points: rectFrom(draft.points[0], size.w, d) }); }} /></label>
                  </div>
                )}
                <label className="field inline"><span>Corners snap to</span>
                  <select value={snap} onChange={(e) => setSnap(Number(e.target.value))}>
                    <option value={0}>off</option><option value={0.25}>0.25 m</option><option value={0.5}>0.5 m</option><option value={1}>1 m</option>
                  </select></label>
              </>)}
            {step(drawFloor && draft && !drawn ? 'now' : drawn ? 'done' : '', 'Draw on the plan',
              draft && (
                <>
                  <span className="muted">{draft.points.length} corner{draft.points.length === 1 ? '' : 's'}{scaled.length > 2 ? ` · about ${area(scaled).toFixed(1)} m²` : ''}</span>
                  <div className="row">
                    <button className="secondary" disabled={!draft.points.length} onClick={() => setDraft({ ...draft, points: draft.points.slice(0, -1) })} title="Ctrl+Z">Undo corner</button>
                    <button className="secondary" onClick={() => { setDraft(null); setScale(100); }} title="Esc">Clear</button>
                  </div>
                </>
              ), drawFloor && !draft ? HOW[drawHow].hint : undefined)}
            {step(drawn ? 'now' : '', 'Which unit is it?',
              <>
                <div className="row">
                  <label className="field"><span>Unit</span><select value={unitId} onChange={(e) => setUnitId(e.target.value)}>{unitOptions}</select></label>
                  <label className="field"><span>What is it?</span>
                    <select value={kind} onChange={(e) => { const k = e.target.value as Kind; setKind(k); if (draft) setDraft({ ...draft, height: KINDS[k].height }); }}>
                      {(Object.keys(KINDS) as Kind[]).map((k) => <option key={k} value={k}>{KINDS[k].label}</option>)}
                    </select></label>
                </div>
                {draft && (
                  <div className="row">
                    <label className="field"><span>Height (m)</span><input type="number" min="0.05" max="20" step="0.1" value={draft.height}
                      onChange={(e) => setDraft({ ...draft, height: Math.max(0.05, Number(e.target.value) || 0.05) })} /></label>
                    <label className="field"><span>Size {scale}%</span><input type="range" min="50" max="200" step="5" value={scale}
                      onChange={(e) => setScale(Number(e.target.value))} aria-label="Scale the shape" /></label>
                  </div>
                )}
                <div className="row">
                  <button disabled={!unit || !drawn || busy} onClick={saveShape} title="Enter">{unit ? `Save as unit ${unit.unitNumber}` : 'Choose the unit'}</button>
                </div>
              </>)}
          </ol>
          {unit && myShapes.length > 0 && (
            <div className="shapes">
              <b>Drawn for unit {unit.unitNumber}</b>
              {myShapes.map((s) => (
                <div key={s.id} className="shape-row">
                  <span>{KINDS[s.kind].label} · {floorName(s.floorKey)} · {area(s.points).toFixed(1)} m² · {s.height} m</span>
                  <span className="row">
                    <button className="secondary" disabled={busy} onClick={() => call(`/shapes/${s.id}`, 'PUT', { points: scalePoints(s.points, 0.9) })} aria-label="Smaller">−10%</button>
                    <button className="secondary" disabled={busy} onClick={() => call(`/shapes/${s.id}`, 'PUT', { points: scalePoints(s.points, 1.1) })} aria-label="Bigger">+10%</button>
                    <button className="secondary" disabled={busy} onClick={() => call(`/shapes/${s.id}`, 'PUT', { height: Math.min(20, s.height + 0.5) })}>Taller</button>
                    <button className="secondary" disabled={busy || s.height <= 0.5} onClick={() => call(`/shapes/${s.id}`, 'PUT', { height: Math.max(0.1, s.height - 0.5) })}>Lower</button>
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {note && <p className="ok-line">{note}</p>}
      {done.length > 0 && (
        <div className="undo-bar">
          <span>Last change: {done[done.length - 1].label}</span>
          <button className="secondary" disabled={busy} onClick={undoLast} title="Ctrl+Z">Undo</button>
        </div>
      )}
      {tool !== 'choose' && <p className="keys muted"><kbd>Esc</kbd> back · <kbd>Enter</kbd> {tool === 'merge' ? 'merge' : tool === 'erase' ? 'remove' : 'save'} · <kbd>Ctrl</kbd>+<kbd>Z</kbd> undo</p>}
      <ErrorBox error={err} />
    </div>
  );
}
