import { useCallback, useEffect, useState, type RefObject } from 'react';
import type { WalkRequest } from './Walk';

/** The page side of Walk inside (three/Walk.tsx), shared by the dashboard's 3D view and the visitors' QR page. */

export const floorLabel = (k: string) => (k === 'ground' ? 'G' : /^b\d+$/i.test(k) ? k.toUpperCase() : k);
export const floorRank = (k: string) => (k === 'ground' ? 0 : /^b\d+$/i.test(k) ? -Number(k.slice(1)) : Number(k) || 0);

/** Walk state: on or off, the floor the walk is on, the lift and "back to the door". Esc stops the walk. */
export function useWalk() {
  const [walking, setWalking] = useState(false);
  const [req, setReq] = useState<WalkRequest>({ floor: null, seq: 0, home: 0 });
  const [floor, setFloor] = useState<string | null>(null);
  const stop = useCallback(() => {
    setWalking(false); setFloor(null);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }, []);
  useEffect(() => {
    if (!walking) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.fullscreenElement) stop(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [walking, stop]);
  return {
    walking, floor, setFloor, stop,
    req: walking ? req : null,
    start: () => { setReq({ floor: null, seq: 0, home: 0 }); setWalking(true); },   // a new walk never replays the last one's lift
    lift: (floorKey: string) => setReq((r) => ({ ...r, floor: floorKey, seq: r.seq + 1 })),
    home: () => setReq((r) => ({ ...r, home: r.home + 1 })),
  };
}

/** The bar at the foot of the 3D while walking: where you are, how to move, Night or Day, back to the door, full screen, stop. */
export function WalkPanel({ floorName, night, onNight, onHome, onStop, fullScreenOf }: {
  floorName?: string | null; night: boolean; onNight: () => void; onHome: () => void; onStop: () => void;
  fullScreenOf?: RefObject<HTMLElement | null>;
}) {
  const canFull = typeof document !== 'undefined' && document.fullscreenEnabled && !!fullScreenOf;
  const full = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else fullScreenOf?.current?.requestFullscreen?.().catch(() => {});
  };
  return (
    <div className="walk-panel" role="group" aria-label="Walk">
      <p className="walk-hint"><b>{floorName ?? 'Getting ready…'}</b>
        <span> · <span className="on-mouse">Click</span><span className="on-touch">Tap</span> the floor to walk there · drag to look round</span>
        <span className="walk-keys"> · W A S D or arrows, Shift = faster</span></p>
      <div className="walk-buttons">
        <button onClick={onNight} aria-pressed={night}>{night ? 'Day' : 'Night'}</button>
        <button onClick={onHome}>Back to the door</button>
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
