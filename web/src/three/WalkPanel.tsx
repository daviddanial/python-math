import { useCallback, useEffect, useState, type ReactNode, type RefObject } from 'react';
import { Icon } from '../icons';
import { floorLabel, floorOrder } from './floors';
import type { Side } from './rooms';
import { SHOP_KINDS, exampleKind, type ShopKind } from './shopKinds';
import CREDITS from './props/credits.json';
import type { WalkRequest, WalkTo } from './Walk';

/** The page side of Walk inside (three/Walk.tsx), shared by the dashboard's 3D view and the visitors' QR page. */

const NOWHERE = { floor: null as string | null, unit: null as string | null, open: null as string | null, example: null as ShopKind | null };
/** Walk state: on or off, the floor and unit the walk is in, the shop that is open in front (and what the plan has it as),
 *  what shops are shown as on this screen, and where to go: the main door, the lift, a unit's door. Esc stops the walk. */
export function useWalk() {
  const [walking, setWalking] = useState(false);
  const [req, setReq] = useState<WalkRequest>({ to: { at: 'door' }, seq: 0 });
  const [{ floor, unit, open, example }, setAt] = useState(NOWHERE);
  const [tried, setTried] = useState<Record<string, ShopKind>>({});   // shops shown as something else for now
  const stop = useCallback(() => {
    setWalking(false); setAt(NOWHERE);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }, []);
  useEffect(() => {
    if (!walking) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.fullscreenElement) stop(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [walking, stop]);
  const go = (to: WalkTo) => { setReq((r) => ({ to, seq: r.seq + 1 })); setWalking(true); };
  return {
    walking, floor, unit, open, example, tried, stop,
    onAt: useCallback((f: string, u: string | null, o: string | null, example: ShopKind | null = null) => setAt({ floor: f, unit: u, open: o, example }), []),
    show: (u: string, kind: ShopKind) => setTried((t) => ({ ...t, [u]: kind })),
    req: walking ? req : null,
    home: () => go({ at: 'door' }),   // also starts a walk
    lift: (floorKey: string) => go({ at: 'floor', floorKey }),
    visit: (u: string, side: Side) => go({ at: 'unit', unit: u, side }),
  };
}

/** "In person": the places from which a chosen unit can be seen at eye level; the first one is the main button. */
export function InPerson({ unit, floorKey, sides, onGo, label }: { unit: string; floorKey: string; sides: Side[]; onGo: (unit: string, side: Side) => void; label?: string }) {
  if (!sides.length) return null;
  const both = sides.includes('front') && sides.includes('corridor');
  const name = (s: Side) => (s === 'in' ? 'Inside' : !both ? 'At the door' : s === 'corridor' ? (floorOrder(floorKey) < 0 ? 'Back door' : 'Corridor door') : floorOrder(floorKey) < 0 ? 'Front door' : floorKey === 'ground' ? 'Street door' : 'Gallery door');
  const tell = (s: Side) => (s === 'in' ? 'Stand just inside the door and look round the unit' : `Stand outside in front of the ${name(s).toLowerCase().replace('at the ', '')}`);
  return (
    <div className="in-person" role="group" aria-label={`See unit ${unit} in person`}>
      <span>{label ?? 'In person'}</span>
      {sides.map((s, i) => <button key={s} className={i ? 'secondary' : ''} title={tell(s)} onClick={() => onGo(unit, s)}>{name(s)}</button>)}
    </div>
  );
}

/** The shop one stands in front of, or in, and the business it is shown as. When nobody has said what it is, it is an
 *  example and says so. `onSave` (the office): keeps the choice for the unit. */
export function ShownAs({ unit, floorKey, stored, tried, example, onTry, onSave }: { unit: string; floorKey: string; stored?: ShopKind; tried?: ShopKind; example?: ShopKind | null; onTry: (unit: string, kind: ShopKind) => void; onSave?: (unit: string, kind: ShopKind) => Promise<unknown> }) {
  const kind = tried ?? stored ?? example ?? exampleKind(floorKey, unit);
  const [busy, setBusy] = useState(false);
  return (
    <div className="shown-as" role="group" aria-label={`Unit ${unit} in the 3D`}>
      <label>Unit {unit} shown as{' '}
        <select value={kind} onChange={(e) => { onTry(unit, e.target.value as ShopKind); e.target.blur(); }}>{   /* blur: the letter keys walk again */
          (Object.entries(SHOP_KINDS) as [ShopKind, string][]).map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select></label>
      {kind !== stored && <span className="tag" title={onSave ? 'Nobody has said what is in this unit yet, or it is something else' : 'What this shop could look like'}>example</span>}
      {kind !== stored && onSave && <button className="secondary" disabled={busy} title={`Unit ${unit} is a ${SHOP_KINDS[kind].toLowerCase()} from now on, for everyone`}
        onClick={() => { setBusy(true); onSave(unit, kind).finally(() => setBusy(false)); }}>Save for this unit</button>}
    </div>
  );
}

/** Who made the models that were not made here: tools/props.mjs writes the list, and some of the licences ask for it. */
export function ModelCredits() {
  return (
    <details className="credits">
      <summary>3D credits</summary>
      <p>Some things in the shops, made smaller for the web:</p>
      <ul>{CREDITS.map((c) => <li key={c.url}><a href={c.url} target="_blank" rel="noreferrer">{c.by}</a> · <a href={c.terms} target="_blank" rel="noreferrer">{c.licence}</a></li>)}</ul>
    </details>
  );
}

/** Over the 3D while walking, and as little of it as possible: where you are and the shop in front (top left), how to move (for
 *  the first seconds, then behind the "?"), and at the foot Night or Day, back to the door, full screen, stop. */
export function WalkPanel({ floorName, unit, night, onNight, onHome, onStop, fullScreenOf, children }: {
  floorName?: string | null; unit?: string | null; night: boolean; onNight: () => void; onHome: () => void; onStop: () => void;
  fullScreenOf?: RefObject<HTMLElement | null>;
  children?: ReactNode;   // the shop in front (ShownAs), and the places of the unit chosen while walking (InPerson)
}) {
  const canFull = typeof document !== 'undefined' && document.fullscreenEnabled && !!fullScreenOf;
  const full = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else fullScreenOf?.current?.requestFullscreen?.().catch(() => {});
  };
  const [help, setHelp] = useState(true), ready = !!floorName;
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => setHelp(false), 10_000);
    return () => clearTimeout(t);
  }, [ready]);
  return (
    <div className="walk-panel" role="group" aria-label="Walk">
      <div className="walk-top on3d">
        <p className="walk-hint"><b>{floorName ?? 'Getting ready…'}{unit ? ` · in ${unit}` : ''}</b>
          <button className="ask" aria-label="How to walk" aria-expanded={help} title="How to walk" onClick={() => setHelp(!help)}>?</button></p>
        {children}
      </div>
      {help && ready && <p className="walk-help on3d">
        <span className="on-mouse">Click</span><span className="on-touch">Tap</span> the floor to walk there, a door to go in, a stair to take it. Drag to look round.
        <span className="walk-keys"> Keys: W A S D or the arrows, Shift = faster.</span></p>}
      <div className="walk-buttons on3d">
        <button className="ico" onClick={onNight} aria-pressed={night}><Icon name={night ? 'sun' : 'moon'} size={16} />{night ? 'Day' : 'Night'}</button>
        <button className="ico" onClick={onHome}><Icon name="door" size={16} />Main door</button>
        {canFull && <button className="ico" onClick={full}><Icon name="expand" size={16} />Full screen</button>}
        <button className="ico" onClick={onStop}><Icon name="close" size={16} />Stop<span className="more"> walking</span></button>
      </div>
    </div>
  );
}

/** The floors as a lift (top floor first), for pages without the dashboard's floor strip. */
export function LiftStrip({ floors, current, onLift }: { floors: { floorKey: string; name: string }[]; current: string | null; onLift: (floorKey: string) => void }) {
  const list = [...floors].sort((a, b) => floorOrder(b.floorKey) - floorOrder(a.floorKey));
  return (
    <nav className="floor-strip" aria-label="Lift">
      <span className="lift">Lift</span>
      <hr />
      {list.map((f) => (
        <button key={f.floorKey} className={current === f.floorKey ? 'on' : ''} aria-pressed={current === f.floorKey} title={`Lift to ${f.name}`}
          onClick={() => onLift(f.floorKey)}>{floorLabel(f.floorKey)}</button>
      ))}
    </nav>
  );
}
