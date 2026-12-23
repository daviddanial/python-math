import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';
import { api } from '../lib/api';
import { etb } from '../lib/format';
import { useLoad } from '../lib/useLoad';
import { BarFallback, ErrorBox, LateFlag, type LateFlagValue } from '../ui';

const Building3D = lazy(() => import('./Building3D').then((m) => ({ default: m.Building3D })));

interface Dash {
  units: { total: number; byStatus: Record<string, number> };
  floors: { floorKey: string; name: string; total: number; rented: number; late: number; free: number; maintenance: number }[];
  latePayers: { tenantId: number; name: string | null; units: string[]; lateFlag: LateFlagValue; overdueDays: number; latePayments12m: number }[];
  lateCounts: { overdue: number; repeatLate: number };
  parking: { onSite: number; customers: number; visitors: number; capacity: number | null };
  collectedThisMonth: number | null;
}

/** Admin home: the 3D building is the dashboard, with the numbers that matter around it. */
export function Dashboard({ onOpenTenants, canEdit = false, editUnit = null }: { onOpenTenants: () => void; canEdit?: boolean; editUnit?: string | null }) {
  const { data: d, error, reload } = useLoad(() => api<Dash>('/dashboard'), []);
  const s = d?.units.byStatus ?? {};
  const occupied = (s.occupied ?? 0) + (s.rent_due_soon ?? 0) + (s.rent_overdue ?? 0) + (s.contract_expired ?? 0);
  const [focus, setFocus] = useState<string | null>(null); // floor chosen in the list → the 3D shows up to that floor
  // Phone + desktop: the floors side card hides (toggle, swipe left, or automatically 10 s after load) so the 3D gets the space.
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
  return (
    <section>
      <ErrorBox error={error} />
      {d && (
        <div className="kpis">
          <div className="kpi"><b>{occupied} / {d.units.total}</b><span>units rented · {d.units.total ? Math.round((occupied / d.units.total) * 100) : 0}%</span></div>
          <div className="kpi good"><b>{s.free ?? 0}</b><span>free units<i className="more"> (shown to future tenants)</i></span></div>
          <div className={`kpi ${d.lateCounts.overdue ? 'bad' : ''}`}><b>⚑ {d.lateCounts.overdue}</b><span>late now<i className="more"> (rent unpaid)</i></span></div>
          <div className={`kpi ${d.lateCounts.repeatLate ? 'warn' : ''}`}><b>⚑ {d.lateCounts.repeatLate}</b><span>paid late 2+ times<i className="more"> (12 months)</i></span></div>
          {d.collectedThisMonth !== null && <div className="kpi"><b>{etb(d.collectedThisMonth).replace('ETB ', '')}</b><span>ETB rent<i className="more"> collected</i> this month</span></div>}
          <div className="kpi"><b>{d.parking.onSite}{d.parking.capacity !== null ? ` / ${d.parking.capacity}` : ''}</b><span>cars parked<i className="more"> · {d.parking.customers} customers · {d.parking.visitors} visitors</i></span></div>
        </div>
      )}
      <div className={`dash-body${floorsOpen ? '' : ' collapsed'}`}>
        {/* option C: floors with bars beside the 3D; tap a floor to cut the building there */}
        <aside className={`dash-side${floorsOpen ? '' : ' collapsed'}`}
          onTouchStart={(e) => { touchX.current = e.touches[0].clientX; }}
          onTouchEnd={(e) => {
            if (touchX.current !== null && touchX.current - e.changedTouches[0].clientX > 45) floorsManual(false);
            touchX.current = null;
          }}>
          <div className="card floor-list">
            <h3 style={{ marginTop: 0 }}>Floors <button type="button" className="link floors-hide" aria-label="Hide floors" onClick={() => floorsManual(false)}>Hide ✕</button></h3>
            <button className={`floor-row ${focus === null ? 'on' : ''}`} onClick={() => setFocus(null)}><b>Whole building</b><span className="muted">{d?.units.total ?? 0} units</span></button>
            {[...(d?.floors ?? [])].reverse().map((f) => (
              <button key={f.floorKey} className={`floor-row ${focus === f.floorKey ? 'on' : ''}`} onClick={() => setFocus(focus === f.floorKey ? null : f.floorKey)}
                aria-pressed={focus === f.floorKey}>
                <b>{f.name}</b>
                <span className="muted">{!f.total ? 'part of the shops below' : f.free ? <span className="gr">{f.free} free</span> : 'full'}{f.late ? <> · <span className="rd">{f.late} late</span></> : null}{f.total ? ` · ${f.total}` : ''}</span>
                <span className="fbar" aria-hidden="true">
                  <i style={{ flex: f.rented, background: '#4a7bd0' }} /><i style={{ flex: f.late, background: '#d64545' }} />
                  <i style={{ flex: f.free, background: '#2e9d5b' }} /><i style={{ flex: f.maintenance, background: '#7a7a7a' }} />
                </span>
              </button>
            ))}
          </div>
          <div className="card">
          <h3 style={{ marginTop: 0 }}>⚑ Late payers</h3>
          {d && d.latePayers.length === 0 && <p className="muted">Nobody is late. 🎉</p>}
          <ul className="late-list">
            {d?.latePayers.slice(0, 8).map((t) => (
              <li key={t.tenantId}>
                <span>{t.name ?? `Tenant #${t.tenantId}`}<br /><small className="muted">Unit {t.units.join(', ') || '—'}</small></span>
                <LateFlag flag={t.lateFlag} overdueDays={t.overdueDays} latePayments12m={t.latePayments12m} />
              </li>
            ))}
          </ul>
          {d && d.latePayers.length > 0 && <button className="link" onClick={onOpenTenants}>Open the full list →</button>}
          </div>
        </aside>
        <Suspense fallback={<BarFallback />}><Building3D title="Dashboard" canEdit={canEdit} editUnit={editUnit} focusFloor={focus} onFloorChange={setFocus} onUnits={reload}
          tools={!floorsOpen && <button type="button" className="ico secondary floors-show" title="The list of floors, with what is free and who is late" onClick={() => floorsManual(true)}><Icon name="floors" size={16} />Show floors</button>} /></Suspense>
      </div>
    </section>
  );
}
