import { useCallback, useEffect, useState, type ReactNode, type RefObject } from 'react';
import type { Side } from './rooms';
import type { WalkRequest, WalkTo } from './Walk';

/** The page side of Walk inside (three/Walk.tsx), shared by the dashboard's 3D view and the visitors' QR page. */

export const floorLabel = (k: string) => (k === 'ground' ? 'G' : /^b\d+$/i.test(k) ? k.toUpperCase() : k);
export const floorRank = (k: string) => (k === 'ground' ? 0 : /^b\d+$/i.test(k) ? -Number(k.slice(1)) : Number(k) || 0);

/** Walk state: on or off, the floor and unit the walk is in, and where to go: the main door, the lift, a unit's door. Esc stops the walk. */
export function useWalk() {
  const [walking, setWalking] = useState(false);
  const [req, setReq] = useState<WalkRequest>({ to: { at: 'door' }, seq: 0 });
  const [{ floor, unit }, setAt] = useState<{ floor: string | null; unit: string | null }>({ floor: null, unit: null });
  const stop = useCallback(() => {
    setWalking(false); setAt({ floor: null, unit: null });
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
    walking, floor, unit, stop,
    onAt: useCallback((f: string, u: string | null) => setAt({ floor: f, unit: u }), []),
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
  const name = (s: Side) => (s === 'in' ? 'Inside' : !both ? 'At the door' : s === 'corridor' ? 'Corridor door' : floorKey === 'ground' ? 'Street door' : 'Gallery door');
  const tell = (s: Side) => (s === 'in' ? 'Stand just inside the door and look round the unit' : `Stand outside in front of the ${name(s).toLowerCase().replace('at the ', '')}`);
  return (
    <div className="in-person" role="group" aria-label={`See unit ${unit} in person`}>
      <span>{label ?? 'In person'}</span>
      {sides.map((s, i) => <button key={s} className={i ? 'secondary' : ''} title={tell(s)} onClick={() => onGo(unit, s)}>{name(s)}</button>)}
    </div>
  );
}

/** The bar over the 3D while walking: where you are, how to move, Night or Day, back to the door, full screen, stop. */
export function WalkPanel({ floorName, unit, night, onNight, onHome, onStop, fullScreenOf, children }: {
  floorName?: string | null; unit?: string | null; night: boolean; onNight: () => void; onHome: () => void; onStop: () => void;
  fullScreenOf?: RefObject<HTMLElement | null>;
  children?: ReactNode;   // the places of the unit chosen while walking (InPerson)
}) {
  const canFull = typeof document !== 'undefined' && document.fullscreenEnabled && !!fullScreenOf;
  const full = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else fullScreenOf?.current?.requestFullscreen?.().catch(() => {});
  };
  return (
    <div className="walk-panel" role="group" aria-label="Walk">
      <p className="walk-hint"><b>{floorName ?? 'Getting ready…'}{unit ? ` · in ${unit}` : ''}</b>
        <span> · <span className="on-mouse">Click</span><span className="on-touch">Tap</span> the floor to walk there, a door to go in · drag to look round</span>
        <span className="walk-keys"> · W A S D or arrows, Shift = faster</span></p>
      {children}
      <div className="walk-buttons">
        <button onClick={onNight} aria-pressed={night}>{night ? 'Day' : 'Night'}</button>
        <button onClick={onHome}>Main door</button>
        {canFull && <button onClick={full}>Full screen</button>}
        <button className="secondary" onClick={onStop}>Stop walking</button>
      </div>
    </div>
  );
}

/** The floors as a lift (top floor first), for pages without the dashboard's floor strip. */
export function LiftStrip({ floors, current, onLift }: { floors: { floorKey: string; name: string }[]; current: string | null; onLift: (floorKey: string) => void }) {
  const list = [...floors].sort((a, b) => floorRank(b.floorKey) - floorRank(a.floorKey));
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
