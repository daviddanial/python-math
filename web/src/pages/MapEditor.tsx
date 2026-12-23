import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, buildingApi } from '../lib/api';
import { area, rectFrom, scalePoints, type DrawHow } from '../lib/plan';
import type { Draft, MapLink, MapShape, Pick, Under } from '../three/Building';
import { ErrorBox } from '../ui';
import { NewUnit, type NewUnitValues } from './NewUnit';

export interface MapData { links: MapLink[]; shapes: MapShape[] }
export interface UnitRow { id: string; unitNumber: string; floorKey: string; floorName: string; status?: string }
/** The editor's three jobs, and the start screen that offers them. */
export type Tool = 'choose' | 'merge' | 'draw' | 'erase';
/** Pieces tinted on the 3D model while editing. Key: the model piece ("102") or "shape:<id>" for a drawn shape. */
export type Marks = Record<string, 'keep' | 'join' | 'remove'>;

const KINDS = { room: { label: 'Shop / room', height: 3 }, shelf: { label: 'Shelf in a corridor', height: 1.8 }, area: { label: 'Extra floor area', height: 0.1 } } as const;
type Kind = keyof typeof KINDS;

/** The key a pick is marked and compared by: the model piece, or the drawn shape. */
export const pickKey = (p: Pick) => (p.kind === 'unit' ? (p.shapeId ? `shape:${p.shapeId}` : p.modelUnit ?? p.unitNumber) : '');

const svg = (d: ReactNode) => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
const TASKS = {
  merge: { title: 'Merge shops', hint: 'Two or more shops rented together become one unit.',
    icon: svg(<><rect x="2.5" y="6" width="8" height="12" rx="1.5" /><rect x="13.5" y="6" width="8" height="12" rx="1.5" strokeDasharray="2 2" /><path d="M8 12h8m-2.5-2.5L16 12l-2.5 2.5" /></>) },
  draw: { title: 'Draw a new unit', hint: 'Draw it on its floor and give it a number: it is a unit at once. A shop, a closed alley, shelves in a corridor.',
    icon: svg(<><path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 013 3L8 19l-4 1z" /><path d="M14.5 6.5l3 3" /></>) },
  erase: { title: 'Remove from the map', hint: 'Take a shop or a drawn shape off the 3D. The unit and its tenant stay.',
    icon: svg(<><path d="M7 20h13" /><path d="M5.5 15.5l8.8-8.8a2 2 0 012.8 0l2.2 2.2a2 2 0 010 2.8L13 18H8z" /><path d="M10 11l5 5" /></>) },
} as const;
const HOW: Record<DrawHow, { label: string; hint: string }> = {
  rect: { label: 'Rectangle', hint: 'Click one corner on the plan, then the opposite one (or press and drag). Click again to start over.' },
  corners: { label: 'Corners', hint: 'Click each corner in turn (3 or more), going round the shape.' },
  pencil: { label: 'Pencil', hint: 'Press and drag on the plan to draw the outline by hand; let go to finish.' },
  size: { label: 'Exact size', hint: 'Type the width and depth, then click where the first corner goes (minus = the other way).' },
};

type Done = { label: string; undo: () => Promise<unknown> };   // null = it did not work, and the reason is on the screen
/** What gives a drawing back to the unit it was drawn for. */
const redraw = (s: MapShape) => ({ unitId: s.unitId, drawnOnly: !!s.drawnOnly });

/**
 * Edit the 3D map in three plain jobs, each in numbered steps: merge shops (click the one that keeps its number,
 * click the ones that join it, Merge), draw a new unit (floor, how, draw, make it a unit), remove from the map
 * (click, confirm). The pieces involved are tinted on the 3D model. Every change can be undone; Esc steps back,
 * Enter does the step's main button, Ctrl+Z undoes (or takes back the last corner while drawing).
 *
 * A finished drawing becomes a new unit on that floor in one step (number, size as drawn), or the place of a unit that is
 * in the list already. When it lies on other shops, they can go off the map in the same step.
 */
export function MapEditor({ units, map, modelUnits, pick, setPick, tool, setTool, unitId, setUnitId, draft, setDraft, drawFloor, setDrawFloor,
  floors, onChanged, onUnits, under, parts, snap, setSnap, drawHow, setDrawHow, size, setSize, onMarks }: {
  snap: number; setSnap: (n: number) => void; drawHow: DrawHow; setDrawHow: (h: DrawHow) => void;
  size: { w: number; d: number }; setSize: (s: { w: number; d: number }) => void;
  units: UnitRow[]; map: MapData; modelUnits: string[]; pick: Pick | null; setPick: (p: Pick | null) => void;
  tool: Tool; setTool: (t: Tool) => void; unitId: string; setUnitId: (id: string) => void;
  draft: Draft | null; setDraft: (d: Draft | null) => void; drawFloor: string; setDrawFloor: (k: string) => void;
  floors: { floorKey: string; name: string }[]; onChanged: (m: MapData) => void; onMarks: (m: Marks) => void;
  onUnits: () => void;                // a unit was added or taken back: lists and numbers are read again
  under: Under[];                     // what the drawing lies on
  parts: Record<string, string>;      // upper floors of shops on two floors → the shop
}) {
  const [kind, setKind] = useState<Kind>('room');
  const [as, setAs] = useState<'new' | 'list'>('new');      // the drawing: a new unit, or one from the list
  const [ticks, setTicks] = useState<Record<string, boolean>>({});   // what it lies on: off the map, yes or no
  const [own, setOwn] = useState<string | null>(null); // an earlier drawing that gets a unit of its own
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
  // units with a room in the model; the others exist by their drawing alone, and a new model must not make room for them
  const inModel = useMemo(() => new Set([...modelUnits, ...map.links.flatMap((l) => (l.unitNumber && !l.hidden ? [l.unitNumber] : []))]), [modelUnits, map.links]);

  // a new job starts clean
  useEffect(() => { setKeep(null); setJoin([]); setTarget(null); setNote(null); setErr(null); setOwn(null); }, [tool]);
  useEffect(() => { if (unitId) setAs('list'); }, [unitId]);   // sent here with a unit (Units → 3D map)
  useEffect(() => { if (!draft) { setTicks({}); setKind('room'); } }, [!draft]);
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

  async function call<T = MapData>(path: string, method: string, body?: object): Promise<T | null> {   // no toast: the panel says what was done, beside Undo
    setBusy(true);
    try { const r = await buildingApi<T>(`/map${path}`, { method, body, toast: false }); onChanged(r as unknown as MapData); setErr(null); return r; }
    catch (e) { setErr((e as Error).message); return null; }
    finally { setBusy(false); }
  }
  const remember = (label: string, undo: () => Promise<unknown>) => setDone((d) => [...d.slice(-19), { label, undo }]);
  /** Put a model piece back the way it was: its earlier link, or its own number. */
  const restoreLink = (piece: string, before: MapLink | undefined) =>
    call('/links', 'PUT', before?.shapeId ? { modelUnit: piece, shapeId: before.shapeId } : { modelUnit: piece, unitId: before?.unitId ?? null, hidden: before?.hidden ?? false });
  async function undoLast() {
    const last = done[done.length - 1];
    if (!last || busy) return;
    if ((await last.undo()) === null) { setNote(null); return; }
    setDone((d) => d.filter((x) => x !== last));
    setNote(`Undone: ${last.label}.`);
  }
  /** The pieces of the model that are off the map because this drawing stands in their place. They are back when it goes. */
  const placeOf = (shapeId: string) => map.links.filter((l) => l.shapeId === shapeId);
  /** Puts back what a drawing took the place of: earlier drawings with what they stood for, pieces with their earlier link. */
  const putBack = (keys: string[]) => {
    const steps = keys.flatMap((k): (() => Promise<unknown>)[] => {
      if (!k.startsWith('shape:')) { const link = linkOf.get(k); return [() => restoreLink(k, link)]; }
      const id = k.slice(6);
      return [() => call(`/shapes/${id}/restore`, 'POST'), ...placeOf(id).map((l) => () => restoreLink(l.modelUnit, l))];
    });
    return async () => { for (const s of steps) if ((await s()) === null) return null; return true; };
  };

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
        if (!(await call(`/shapes/${p.shapeId}`, 'PUT', { unitId: keepUnit.id, drawnOnly: !inModel.has(keepUnit.unitNumber) }))) return;
        if (s) back.push(() => call(`/shapes/${p.shapeId}`, 'PUT', redraw(s)));
      } else if (p.modelUnit) {
        const piece = p.modelUnit, before = linkOf.get(piece);
        if (!(await call('/links', 'PUT', { modelUnit: piece, unitId: keepUnit.id, hidden: false }))) return;
        back.push(() => restoreLink(piece, before));
      }
    }
    const names = join.map(pickName).join(', ');
    remember(`merged ${names} into ${keepUnit.unitNumber}`, async () => { for (const b of back.reverse()) if ((await b()) === null) return null; return true; });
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
    let back = '';
    if (target.shapeId) {
      const id = target.shapeId, stood = placeOf(id).map((l) => l.modelUnit);
      if (!(await call(`/shapes/${id}`, 'DELETE'))) return;
      remember(`removed ${name}`, () => call(`/shapes/${id}/restore`, 'POST'));
      if (stood.length) back = ` ${stood.join(', ')} ${stood.length > 1 ? 'are' : 'is'} back in its place.`;
    } else if (target.modelUnit) {
      const piece = target.modelUnit, before = linkOf.get(piece);
      if (!(await call('/links', 'PUT', { modelUnit: piece, unitId: null, hidden: true }))) return;
      remember(`removed ${name} from the map`, () => restoreLink(piece, before));
    }
    setNote(`Removed ${name} from the 3D map.${back} Undo brings it back.`);
    setTarget(null); setPick(null);
  }
  const hiddenPieces = map.links.filter((l) => l.hidden);

  // ---- draw
  const drawn = !!draft && draft.points.length >= 3;
  const shape = () => draft && { floorKey: draft.floorKey, kind, points: draft.points, baseY: draft.baseY, height: draft.height };
  // what it lies on: nearly covered shops go off the map with it, unless somebody rents them; the person can say otherwise
  const lies = under.filter((u) => u.share >= 0.05 || u.of >= 0.3 || (as === 'list' && u.unit === unit?.unitNumber));
  const goes = (u: Under) => ticks[u.key] ?? ((as === 'list' && u.unit === unit?.unitNumber) || (u.share >= 0.7 && unitByNumber.get(u.unit)?.status !== 'occupied'));
  const takeOff = lies.filter(goes).map((u) => u.key);
  const divided = lies.find((u) => u.share < 0.7 && !u.key.startsWith('shape:'));   // only a part of a shop is drawn on
  const placeName = (u: Under) => (u.key.startsWith('shape:') ? `the drawing of ${u.unit}` : parts[u.key] ? `${u.unit}, upper floor` : u.key !== u.unit ? `${u.key}, part of ${u.unit}` : u.unit);
  async function saveShape() {
    if (!unit || !draft || draft.points.length < 3 || busy) return;
    const back = putBack(takeOff);
    const r = await call<MapData & { id: string }>('/shapes', 'POST', { unitId: unit.id, ...shape(), drawnOnly: !inModel.has(unit.unitNumber), takeOff });
    if (!r) return;
    const id = r.id, n = unit.unitNumber;
    remember(`drew unit ${n}`, async () => ((await call(`/shapes/${id}`, 'DELETE')) === null ? null : back()));
    setNote(`Saved: unit ${n} is on the 3D map. Draw the next one, or go back to all tools.`);
    setDraft(null);
  }
  /** The drawing (or an earlier one, shapeId) becomes a unit of its own. Taking it back takes the unit back too, unless it is rented by then. */
  async function makeUnit(v: NewUnitValues, was?: MapShape): Promise<boolean> {
    if ((!was && !drawn) || busy) return false;
    const back = putBack(was ? [] : takeOff);
    const r = await call<MapData & { id: string; unit: { id: string; unitNumber: string; floorName: string; sizeM2: number | null } }>('/units', 'POST',
      { ...v, ...(was ? { shapeId: was.id } : { shape: shape(), takeOff }) });
    if (!r) return false;
    const { id, unit: u } = r;
    onUnits();
    remember(`made unit ${u.unitNumber}`, async () => {
      setBusy(true);
      try { await api(`/units/${u.id}`, { method: 'DELETE', toast: false }); }
      catch (e) { setErr(`Unit ${u.unitNumber} stays: ${(e as Error).message}`); return null; }
      finally { setBusy(false); }
      const ok = was ? await call(`/shapes/${id}`, 'PUT', redraw(was)) : await call(`/shapes/${id}`, 'DELETE');
      onUnits();
      return ok === null ? null : back();
    });
    setNote(`Done: unit ${u.unitNumber} is on ${u.floorName}${u.sizeM2 ? `, ${u.sizeM2} m²` : ''}, free. It is in Units, in the floor's numbers and on the QR page too.`);
    if (was) setOwn(null); else setDraft(null);
    return true;
  }
  const drawings = map.shapes.filter((s) => !drawFloor || s.floorKey === drawFloor).sort((a, b) => Number(b.unitId === unitId) - Number(a.unitId === unitId));
  /** This drawing is all there is of its unit: it is a unit of its own already. */
  const alone = (s: MapShape) => !inModel.has(s.unitNumber) && !map.shapes.some((x) => x.unitNumber === s.unitNumber && x.id !== s.id);
  async function adjust(s: MapShape, what: string, body: object) {
    if (await call(`/shapes/${s.id}`, 'PUT', body)) remember(`made ${s.unitNumber} ${what}`, () => call(`/shapes/${s.id}`, 'PUT', { points: s.points, height: s.height }));
  }
  const drawMissing = () => {   // units of the list without a place: from the list, and on their floor if they are all on one
    setAs('list'); setUnitId(missing.length === 1 ? missing[0].id : '');
    if (new Set(missing.map((u) => u.floorKey)).size === 1) setDrawFloor(missing[0].floorKey);
    setTool('draw');
  };

  // keyboard: Esc steps back, Enter = the step's main button, Ctrl+Z = undo (last corner while drawing)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName);
      if (e.key === 'Escape') {
        if (typing) (e.target as HTMLElement).blur();   // out of the field first; the drawing stays
        else if (draft) setDraft(null);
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
      if (e.key === 'Enter' && !(e.target as HTMLElement).closest?.('button, a, summary')) {   // on a button, Enter is that button
        if (tool === 'merge') doMerge();
        else if (tool === 'erase') doRemove();
        else if (tool === 'draw' && drawn) { if (as === 'list') saveShape(); else (document.getElementById('new-unit') as HTMLFormElement | null)?.requestSubmit(); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // a finished drawing brings its last step into view, in a panel that scrolls by itself (on a phone the page would jump)
  const last = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const li = last.current, panel = li?.closest('.panel');
    if (drawn && li && panel && panel.scrollHeight > panel.clientHeight + 4) panel.scrollTo({ top: panel.scrollTop + li.getBoundingClientRect().bottom - panel.getBoundingClientRect().bottom + 12 });
  }, [drawn, as, lies.length]);

  const step = (state: 'now' | 'done' | '', title: string, body?: ReactNode, hint?: string, ref?: typeof last) => (
    <li className={state} ref={ref} id={ref && 'make-unit'}><b>{title}</b>{hint && <small>{hint}</small>}{body}</li>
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

  const liesOn = lies.length > 0 && (
    <fieldset className="lies-on">
      <legend>It lies on {lies.length === 1 ? placeName(lies[0]) : `${lies.length} shops`}</legend>
      {lies.map((u) => (
        <label key={u.key} className="check"><input type="checkbox" checked={goes(u)} onChange={(e) => setTicks({ ...ticks, [u.key]: e.target.checked })} />
          <span>Take {placeName(u)} off the map <small>{u.share > 0.97 ? 'all of it' : `${Math.round(u.share * 100)} % of it`}{unitByNumber.get(u.unit)?.status === 'occupied' ? ', rented' : ''}</small></span></label>
      ))}
      <small>{takeOff.length ? 'Off the map only: the unit and its tenant stay in Units.' : 'Without a tick both stand in the same place and hide each other.'}
        {divided && ` To divide ${divided.unit}: ${goes(divided) ? '' : 'tick it, '}make this unit, then draw what is left of ${divided.unit} and choose “A unit in the list”.`}</small>
    </fieldset>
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
              <button className="link" onClick={drawMissing}>Draw {missing.length > 1 ? 'them' : 'it'}</button></p>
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
                <li key={l.modelUnit}>{l.modelUnit}{l.shapeId ? ` · ${l.unitNumber} is drawn in its place` : ''} <button className="link" disabled={busy} onClick={async () => {
                  if (await call('/links', 'PUT', { modelUnit: l.modelUnit, unitId: null, hidden: false })) {
                    remember(`showed ${l.modelUnit} again`, () => restoreLink(l.modelUnit, l));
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
              </select>, drawFloor ? undefined : 'here or with a click on the 3D; the view turns flat, seen from above, with a 1 m grid')}
            {step(drawFloor && !draft ? 'now' : drawFloor ? 'done' : '', 'How', drawn && drawHow !== 'size' ? <span className="muted">{HOW[drawHow].label}{snap ? `, corners every ${snap} m` : ''}</span>
              : <>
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
                  <div className="row tight">
                    <span className="muted">{draft.points.length} corner{draft.points.length === 1 ? '' : 's'}{drawn ? ` · about ${area(draft.points).toFixed(1)} m²` : ''}</span>
                    {drawn && <span className="pair">
                      <button className="secondary" onClick={() => setDraft({ ...draft, points: scalePoints(draft.points, 0.95) })} aria-label="Smaller" title="5 % smaller, round its middle">−</button>
                      <button className="secondary" onClick={() => setDraft({ ...draft, points: scalePoints(draft.points, 1.05) })} aria-label="Bigger" title="5 % bigger, round its middle">+</button></span>}
                  </div>
                  <div className="row tight">
                    <button className="secondary" disabled={!draft.points.length} onClick={() => setDraft({ ...draft, points: draft.points.slice(0, -1) })} title="Ctrl+Z">Undo corner</button>
                    <button className="secondary" onClick={() => setDraft(null)} title="Esc">Clear</button>
                  </div>
                  {drawn && (
                    <div className="row">
                      <label className="field"><span>What is it?</span>
                        <select value={kind} onChange={(e) => { const k = e.target.value as Kind; setKind(k); setDraft({ ...draft, height: KINDS[k].height }); }}>
                          {(Object.keys(KINDS) as Kind[]).map((k) => <option key={k} value={k}>{KINDS[k].label}</option>)}
                        </select></label>
                      <label className="field short"><span>Height (m)</span><input type="number" min="0.05" max="20" step="0.1" value={draft.height}
                        onChange={(e) => setDraft({ ...draft, height: Math.max(0.05, Number(e.target.value) || 0.05) })} /></label>
                    </div>
                  )}
                </>
              ), drawFloor && !draft ? HOW[drawHow].hint : undefined)}
            {step(drawn ? 'now' : '', 'Make it a unit', drawn && draft && (
              <>
                <div className="seg as">
                  <button className={as === 'new' ? 'active' : 'secondary'} aria-pressed={as === 'new'} onClick={() => setAs('new')}>New unit on {floorName(draft.floorKey)}</button>
                  <button className={as === 'list' ? 'active' : 'secondary'} aria-pressed={as === 'list'} onClick={() => setAs('list')}>A unit in the list</button>
                </div>
                {as === 'new' ? (
                  <NewUnit id="new-unit" floorKey={draft.floorKey} floorName={floorName(draft.floorKey)} m2={area(draft.points)} units={units} names={modelUnits} parts={parts} busy={busy} onMake={makeUnit}>{liesOn}</NewUnit>
                ) : (
                  <>
                    <label className="field"><span>Unit</span><select value={unitId} onChange={(e) => setUnitId(e.target.value)}>{unitOptions}</select></label>
                    {unit && liesOn}
                    <button disabled={!unit || busy} onClick={saveShape} title="Enter">{unit ? `Save as unit ${unit.unitNumber}` : 'Choose the unit'}</button>
                  </>
                )}
              </>
            ), drawn ? undefined : as === 'list' && unit ? `it will be unit ${unit.unitNumber}` : 'a new unit on this floor, or one from your list', last)}
          </ol>
          {drawings.length > 0 && (
            <details className="me-list" open={as === 'list' && drawings[0].unitId === unitId}><summary>Drawings on {drawFloor ? floorName(drawFloor) : 'the map'} ({drawings.length})</summary>
              <div className="shapes">{drawings.map((s) => (
                <div key={s.id} className="shape-row">
                  <span><b>{s.unitNumber}</b> · {KINDS[s.kind].label} · {drawFloor ? '' : `${floorName(s.floorKey)} · `}{area(s.points).toFixed(1)} m² · {s.height} m</span>
                  <span className="row tight">
                    <button className="secondary" disabled={busy} onClick={() => adjust(s, 'smaller', { points: scalePoints(s.points, 0.9) })} aria-label="Smaller">−10%</button>
                    <button className="secondary" disabled={busy} onClick={() => adjust(s, 'bigger', { points: scalePoints(s.points, 1.1) })} aria-label="Bigger">+10%</button>
                    <button className="secondary" disabled={busy} onClick={() => adjust(s, 'taller', { height: Math.min(20, s.height + 0.5) })}>Taller</button>
                    <button className="secondary" disabled={busy || s.height <= 0.5} onClick={() => adjust(s, 'lower', { height: Math.max(0.1, s.height - 0.5) })}>Lower</button>
                    {!alone(s) && <button className="secondary" disabled={busy} aria-expanded={own === s.id} onClick={() => setOwn(own === s.id ? null : s.id)}>Make it a new unit</button>}
                  </span>
                  {own === s.id && <NewUnit id="own-unit" floorKey={s.floorKey} floorName={floorName(s.floorKey)} m2={area(s.points)} units={units} names={modelUnits} parts={parts} busy={busy} onMake={(v) => makeUnit(v, s)} />}
                </div>
              ))}</div>
            </details>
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
