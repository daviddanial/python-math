import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { useLoad } from '../lib/useLoad';
import type { Floor, Unit } from '../lib/types';
import { ErrorBox } from '../ui';

const Building3D = lazy(() => import('./Building3D').then((m) => ({ default: m.Building3D })));

interface Dash {
  units: { total: number; byStatus: Record<string, number> };
  latePayers: { tenantId: number; name: string | null; units: string[]; lateFlag: 'overdue' | 'repeat_late' | null; overdueDays: number; latePayments12m: number }[];
  lateCounts: { overdue: number; repeatLate: number };
  parking: { onSite: number; customers: number; visitors: number; capacity: number | null };
  collectedThisMonth: number | null;
}

const floorOrder = (key: string) => (key === 'ground' ? 0 : key.startsWith('b') ? -Number(key.slice(1)) : Number(key));

/** Admin home (pick: floors list + 3D): each floor with a rented / late / free bar; click a floor to cut the 3D to it. */
export function Dashboard({ onOpenTenants, canEdit = false, editUnit = null }: { onOpenTenants: () => void; canEdit?: boolean; editUnit?: string | null }) {
  const { data: d, error } = useLoad(() => api<Dash>('/dashboard'), []);
  const floors = useLoad(() => api<Floor[]>('/floors'), []);
  const units = useLoad(() => api<Unit[]>('/units'), []);
  const [cut, setCut] = useState<string | null>(null);
  // Phone + desktop: the floors card can be hidden (toggle, swipe left, or automatically after 10 s) so the 3D gets the space.
  // Once the user shows/hides it themselves, auto-hide stays off (remembered in this browser).
  const AUTO_KEY = 'destabet.floorsAutoHide';
  const [floorsOpen, setFloorsOpen] = useState(true);
  const autoHide = useRef(localStorage.getItem(AUTO_KEY) !== 'off');
  const touchX = useRef<number | null>(null);
  const floorsManual = (open: boolean) => {
    autoHide.current = false;
    try { localStorage.setItem(AUTO_KEY, 'off'); } catch { /* private mode */ }
    setFloorsOpen(open);
  };
  useEffect(() => {
    if (!autoHide.current) return;
    const t = setTimeout(() => { if (autoHide.current) setFloorsOpen(false); }, 10_000);
    return () => clearTimeout(t);
  }, []);

  const floorOf = new Map((units.data ?? []).map((u) => [u.unitNumber, u.floorKey]));
  const lateByFloor = new Map<string, number>();
  for (const t of d?.latePayers ?? []) if (t.lateFlag === 'overdue') {
    for (const n of t.units) { const fk = floorOf.get(n); if (fk) lateByFloor.set(fk, (lateByFloor.get(fk) ?? 0) + 1); }
  }
  const s = d?.units.byStatus ?? {};
  const occupied = (s.occupied ?? 0) + (s.rent_due_soon ?? 0) + (s.rent_overdue ?? 0) + (s.contract_expired ?? 0);
  const sorted = [...(floors.data ?? [])].sort((a, b) => floorOrder(a.floorKey) - floorOrder(b.floorKey));

  return (
    <section>
      <ErrorBox error={error} />
      {d && floors.data && (
        <div className={`dash-body dash-split${floorsOpen ? '' : ' collapsed'}`}>
          <aside className={`card dash-floors${floorsOpen ? '' : ' collapsed'}`}
            onTouchStart={(e) => { touchX.current = e.touches[0].clientX; }}
            onTouchEnd={(e) => {
              if (touchX.current !== null && touchX.current - e.changedTouches[0].clientX > 45) floorsManual(false);
              touchX.current = null;
            }}>
            <h3 style={{ marginTop: 0 }}>Floors <button type="button" className="link floors-hide" aria-label="Hide floors" onClick={() => floorsManual(false)}>Hide ✕</button></h3>
            <p className="muted" style={{ margin: '0 0 8px', fontSize: 12 }}>
              {occupied} / {d.units.total} rented · <span className="neg">⚑ {d.lateCounts.overdue} late now</span>
              {d.lateCounts.repeatLate ? <> · ⚑ {d.lateCounts.repeatLate} repeat</> : null}
            </p>
            <ul className="floor-list">
              {sorted.map((f) => {
                const late = Math.min(lateByFloor.get(f.floorKey) ?? 0, f.rentedUnits);
                const occ = Math.max(0, f.rentedUnits - late);
                const on = cut === f.floorKey;
                return (
                  <li key={f.id}>
                    <button type="button" className={`floor-row${on ? ' active' : ''}`} aria-pressed={on}
                      onClick={() => setCut(on ? null : f.floorKey)} title="Click to cut the 3D to this floor">
                      <span className="floor-head"><b>{f.name}</b><span>{f.totalUnits} units</span></span>
                      <span className="floor-bar" aria-hidden="true">
                        {f.totalUnits === 0 && <i style={{ flex: '1 0 0px', background: '#e3e8ef' }} />}
                        {occ > 0 && <i style={{ flex: `${occ} 0 0px`, background: '#3f6fd1' }} />}
                        {late > 0 && <i style={{ flex: `${late} 0 0px`, background: '#c62828' }} />}
                        {f.freeUnits > 0 && <i style={{ flex: `${f.freeUnits} 0 0px`, background: '#22a35a' }} />}
                        {f.underMaintenance > 0 && <i style={{ flex: `${f.underMaintenance} 0 0px`, background: '#9aa4b4' }} />}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className="muted" style={{ fontSize: 11, margin: '6px 0 0' }}>
              <span style={{ color: '#3f6fd1' }}>■</span> rented · <span style={{ color: '#c62828' }}>■</span> late · <span style={{ color: '#22a35a' }}>■</span> free
            </p>
            {d.latePayers.length > 0 && <button className="link" onClick={onOpenTenants}>⚑ Late payers ({d.lateCounts.overdue}) →</button>}
          </aside>
          {!floorsOpen && <button type="button" className="floors-show" onClick={() => floorsManual(true)}>▤ Show floors</button>}
          <Suspense fallback={<p>Loading 3D…</p>}>
            <Building3D title="Dashboard" canEdit={canEdit} editUnit={editUnit} cutaway={cut} onCutaway={setCut} />
          </Suspense>
        </div>
      )}
    </section>
  );
}
