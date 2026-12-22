import { useEffect, useRef, useState } from 'react';
import { api, qs } from '../lib/api';
import { etb, ethLabel, today } from '../lib/format';
import { PAYMENT_METHODS, type ParkingSession, type ParkingTariff, type Tenant, type Vehicle } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { Badge, CardTable, ErrorBox, Field, Modal, Tabs } from '../ui';

/** Customers = tenants' registered cars (pass); visitors = everyone else, charged by the tariff the admin sets (Settings). */
export function Parking({ companyName = '' }: { companyName?: string }) {
  const [tab, setTab] = useState<'gate' | 'sessions' | 'cars'>('gate');
  const tariff = useLoad(() => api<ParkingTariff>('/parking/tariff'), []);
  const t = tariff.data;
  return (
    <section>
      <div className="toolbar">
        <h2>Parking</h2>
      </div>
      <Tabs tabs={[['gate', 'Gate'], ['sessions', 'Cars in / out'], ['cars', 'Customer cars (passes)']]} value={tab} onChange={setTab} />
      <p className="muted">
        Visitors: {t?.firstHour == null ? 'tariff not set (admin: Settings → Parking)' :
          `${t.freeMinutes ? `${t.freeMinutes} min free, then ` : ''}${etb(t.firstHour)} first hour + ${etb(t.perExtraHour ?? 0)} each extra hour${t.dailyMax != null ? `, max ${etb(t.dailyMax)} a day` : ''}`}
        {t?.telebirrMerchant ? ` · telebirr merchant ${t.telebirrMerchant}` : ''}
        {' · '}Customers with a pass: {t?.customerFree === false ? 'pay the visitor tariff' : 'free'}
        {t?.capacity != null ? ` · ${t.capacity} spaces${t.customerSpaces != null ? ` (${t.customerSpaces} for customers)` : ''}` : ''}
      </p>
      {tab === 'gate' ? <Gate companyName={companyName} /> : tab === 'sessions' ? <Sessions /> : <CustomerCars />}
    </section>
  );
}

function Sessions() {
  const [status, setStatus] = useState('on_parking');
  const { data, error, reload } = useLoad(() => api<ParkingSession[]>(`/parking${qs({ status })}`), [status]);
  const tenants = useLoad(() => api<Tenant[]>('/tenants'), []);
  const [adding, setAdding] = useState(false);
  const [exiting, setExiting] = useState<ParkingSession | null>(null);
  const [f, setF] = useState({ tenantId: '', plate: '', carName: '', spaceId: '' });
  const [err, setErr] = useState<string | null>(null);

  async function add() {
    try {
      await api('/parking', { method: 'POST', body: { tenantId: f.tenantId ? Number(f.tenantId) : null, plate: f.plate, carName: f.carName || null, spaceId: f.spaceId || null } });
      setAdding(false); setErr(null); setF({ tenantId: '', plate: '', carName: '', spaceId: '' }); reload();
    } catch (e) { setErr((e as Error).message); }
  }
  return (
    <>
      <div className="toolbar">
        <button onClick={() => setAdding(true)}>Add Parking</button>
        <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="on_parking">On Parking</option><option value="exited">Exited</option><option value="">All</option></select>
      </div>
      <ErrorBox error={error} />
      <CardTable>
        <thead><tr><th>Car Plate</th><th>Who</th><th>Car Name</th><th>Space</th><th>Time In</th><th>Time Out</th><th>Status</th><th>Fee</th><th>Actions</th></tr></thead>
        <tbody>{data?.map((p) => (
          <tr key={p.id}>
            <td>{p.plate}</td>
            <td><span className={`badge ${p.kind === 'customer' ? 'b-active' : ''}`}>{p.kind}</span>{p.tenantName ? <> {p.tenantName}{p.tenantUnits ? <small className="muted"> · unit {p.tenantUnits}</small> : null}</> : ''}</td>
            <td>{p.carName ?? '—'}</td><td>{p.spaceId ?? '—'}</td>
            <td>{new Date(p.timeIn).toLocaleString()}<br /><small>{ethLabel(new Date(Date.parse(p.timeIn) + 3 * 3600_000).toISOString())}</small></td>
            <td>{p.timeOut ? new Date(p.timeOut).toLocaleString() : '—'}</td><td><Badge value={p.status} /></td>
            <td>{etb(p.fee)}{p.paymentMethod ? <small className="muted"> · {p.paymentMethod.replace(/_/g, ' ')}{p.paymentRef ? ` ${p.paymentRef}` : ''}</small> : null}</td>
            <td className="actions">{p.status === 'on_parking' && <button onClick={() => setExiting(p)}>Exit</button>}</td>
          </tr>
        ))}</tbody>
      </CardTable>
      {adding && (
        <Modal title="Add Parking" onClose={() => setAdding(false)}>
          <Field label="Car Plate*" hint="A registered customer car is recognised automatically"><input value={f.plate} onChange={(e) => setF({ ...f, plate: e.target.value })} autoFocus /></Field>
          <PlateWho plate={f.plate} />
          <Field label="Tenant (customer)"><select value={f.tenantId} onChange={(e) => setF({ ...f, tenantId: e.target.value })}>
            <option value="">Visitor / not a tenant</option>{tenants.data?.map((t) => <option key={t.id} value={t.id}>{t.fullName}</option>)}</select></Field>
          <Field label="Car Name"><input value={f.carName} onChange={(e) => setF({ ...f, carName: e.target.value })} /></Field>
          <Field label="Parking Space ID"><input value={f.spaceId} onChange={(e) => setF({ ...f, spaceId: e.target.value })} /></Field>
          <p className="muted">Time In = now; Status = On Parking.</p>
          <ErrorBox error={err} />
          <button onClick={add}>Add Parking</button>
        </Modal>
      )}
      {exiting && <ExitDialog session={exiting} onClose={() => setExiting(null)} onDone={() => { setExiting(null); reload(); }} />}
    </>
  );
}

const normPlate = (s: string) => s.toUpperCase().replace(/[^0-9A-Z\u1200-\u137F]/g, '');
const hm = (min: number) => `${Math.floor(min / 60)} h ${Math.round(min % 60)} min`;
const AUTO_PRINT = 'destabet.autoPrint';

interface Receipt { id: number; plate: string; kind: string; timeIn: string; timeOut: string; fee: number | null; paymentMethod: string | null; paymentRef: string | null;
  tenantName?: string | null; tenantUnits?: string | null; carName?: string | null }
interface Lookup { registered: boolean; plate: string; carName?: string | null; color?: string | null; tenantName?: string; tenantUnits?: string | null;
  passValid?: boolean; passUntil?: string | null; onParking: { id: number; timeIn: string } | null }

/** While the plate is typed: whose car is it? (name + unit, pass valid?) — shown before "Car in". */
function useLookup(plate: string) {
  const [hit, setHit] = useState<Lookup | null>(null);
  const p = plate.trim();
  useEffect(() => {
    setHit(null);
    if (normPlate(p).length < 3) return;
    const t = setTimeout(() => { api<Lookup>(`/parking/lookup${qs({ plate: p })}`).then(setHit).catch(() => setHit(null)); }, 250);
    return () => clearTimeout(t);
  }, [p]);
  return hit;
}
function WhoBox({ hit }: { hit: Lookup | null }) {
  if (!hit) return null;
  if (!hit.registered) return <div className="who visitor"><b>{hit.plate}</b><small>Not registered — visitor tariff</small></div>;
  return (
    <div className={`who ${hit.passValid ? '' : 'warn'}`}>
      <div><b>{hit.tenantName}</b>{hit.tenantUnits ? ` · unit ${hit.tenantUnits}` : ''}<br />
        <small>{hit.plate}{hit.carName ? ` · ${hit.carName}` : ''}{hit.color ? `, ${hit.color}` : ''} · {hit.passValid ? 'customer pass valid' : 'pass expired — visitor tariff'}</small></div>
    </div>
  );
}
function PlateWho({ plate }: { plate: string }) { return <WhoBox hit={useLookup(plate)} />; }

/**
 * Picked option D — gate mode for the exit booth: type part of the plate, tap the car, take the money, "Pay & exit".
 * The receipt is shown on screen and printed (auto-print can be turned off; it is remembered on this computer).
 */
function Gate({ companyName }: { companyName: string }) {
  const [q, setQ] = useState('');
  const cars = useLoad(() => api<ParkingSession[]>(`/parking${qs({ status: 'on_parking' })}`), []);
  const [car, setCar] = useState<ParkingSession | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [autoPrint, setAutoPrint] = useState(() => localStorage.getItem(AUTO_PRINT) !== 'off');
  const [err, setErr] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const nq = normPlate(q);
  const hits = (cars.data ?? []).filter((c) => !nq || normPlate(c.plate).includes(nq));
  const who = useLookup(hits.length === 0 ? q : '');
  const next = () => { setReceipt(null); setCar(null); setQ(''); cars.reload(); setTimeout(() => box.current?.focus(), 0); };
  useEffect(() => { if (receipt && autoPrint) setTimeout(() => window.print(), 150); }, [receipt, autoPrint]);
  async function carIn() {
    try {
      const r = await api<{ kind: string; tenantName: string | null; tenantUnits: string | null; carName: string | null }>('/parking', { method: 'POST', body: { plate: q.trim().toUpperCase(), tenantId: null, carName: null, spaceId: null } });
      setErr(null); setQ(''); cars.reload();
      setFlash(r.kind === 'customer' ? `In: ${q.trim().toUpperCase()} — ${r.tenantName ?? 'customer'}${r.tenantUnits ? ` · unit ${r.tenantUnits}` : ''} (customer)` : `In: ${q.trim().toUpperCase()} — visitor`);
      setTimeout(() => setFlash(null), 6000);
      box.current?.focus();
    } catch (e) { setErr((e as Error).message); }
  }

  if (receipt) return (
    <div className="gate">
      <ReceiptCard r={receipt} companyName={companyName} />
      <div className="row no-print gate-after">
        <button onClick={() => window.print()}>Print receipt</button>
        <button className="secondary" onClick={next} autoFocus>Next car</button>
        <label className="check"><input type="checkbox" checked={autoPrint} onChange={(e) => { setAutoPrint(e.target.checked); localStorage.setItem(AUTO_PRINT, e.target.checked ? 'on' : 'off'); }} /> Print automatically</label>
      </div>
    </div>
  );
  return (
    <div className="gate">
      <input ref={box} className="gate-search" value={q} autoFocus placeholder="Type the plate (e.g. 3-A12345)" aria-label="Search plate" inputMode="text" autoComplete="off"
        onChange={(e) => { setQ(e.target.value); setCar(null); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && hits.length === 1) setCar(hits[0]); }} />
      <ErrorBox error={cars.error ?? err} />
      {flash && <div className="ok-line" role="status">{flash}</div>}
      {car ? (
        <GatePay car={car} onCancel={() => setCar(null)} onPaid={(r) => setReceipt({ ...r, plate: car.plate, tenantName: r.tenantName ?? car.tenantName, tenantUnits: r.tenantUnits ?? car.tenantUnits })} />
      ) : (
        <>
          <p className="muted">{cars.data ? `${cars.data.length} car${cars.data.length === 1 ? '' : 's'} parked now${nq ? ` · ${hits.length} match` : ''}` : '\u00a0'}</p>
          <div className="gate-list">
            {hits.slice(0, 30).map((c) => (
              <button key={c.id} className="gate-car" onClick={() => setCar(c)}>
                <b>{c.plate}</b>
                <span className={`badge ${c.kind === 'customer' ? 'b-active' : ''}`}>{c.kind}</span>
                {c.tenantUnits && <span className="unit-pill" title="Tenant's unit">{c.tenantUnits}</span>}
                <small>{c.tenantName ? <><b style={{ fontSize: 13, letterSpacing: 0 }}>{c.tenantName}</b> · </> : ''}in {new Date(c.timeIn).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {hm((Date.now() - Date.parse(c.timeIn)) / 60000)}</small>
              </button>
            ))}
          </div>
          {nq.length >= 3 && hits.length === 0 && <>
            <WhoBox hit={who} />
            <button className="cta" onClick={carIn}>Car coming in: add {q.trim().toUpperCase()}</button>
          </>}
        </>
      )}
    </div>
  );
}

function GatePay({ car, onCancel, onPaid }: { car: ParkingSession; onCancel: () => void; onPaid: (r: Omit<Receipt, 'plate'>) => void }) {
  const fee = useLoad(() => api<{ kind: string; minutes: number; customerPass: boolean; feeComputed: number | null; telebirrMerchant: string | null;
    tenantName: string | null; tenantUnits: string | null; carName: string | null }>(`/parking/${car.id}/fee`), [car.id]);
  const [method, setMethod] = useState('cash');
  const [ref, setRef] = useState('');
  const [override, setOverride] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const f = fee.data;
  const amount = override !== null && override !== '' ? Number(override) : f?.feeComputed ?? null;
  const needRef = !!amount && method !== 'cash';
  async function pay() {
    if (needRef && !ref.trim()) { setErr('Enter the transaction ID from the customer\'s phone.'); return; }
    setBusy(true);
    try {
      const r = await api<Omit<Receipt, 'plate'>>(`/parking/${car.id}/exit`, { method: 'POST', body: {
        ...(override !== null && override !== '' ? { fee: Number(override) } : {}),
        paymentMethod: amount ? method : null, paymentRef: needRef ? ref.trim() : null,
      } });
      onPaid(r);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <div className="card gate-pay">
      <div className="gate-pay-head"><b className="plate">{car.plate}</b><button className="link" onClick={onCancel}>✕ other car</button></div>
      <ErrorBox error={fee.error} />
      {f && <>
        {f.tenantName && <div className="who"><div><b>{f.tenantName}</b>{f.tenantUnits ? ` · unit ${f.tenantUnits}` : ''}{f.carName ? <small> · {f.carName}</small> : null}</div></div>}
        <p>{f.kind === 'customer' ? (f.customerPass ? 'Customer with a valid pass' : 'Customer — pass expired or not registered') : 'Visitor'} · {hm(f.minutes)}</p>
        <div className="gate-fee">{amount === null ? 'Tariff not set — enter the fee' : amount === 0 ? 'Free' : etb(amount)}</div>
        {override === null
          ? <button className="link" onClick={() => setOverride('')}>Change the fee</button>
          : <Field label="Fee to charge (ETB)"><input type="number" min="0" step="0.01" value={override} autoFocus onChange={(e) => setOverride(e.target.value)} /></Field>}
        {!!amount && (
          <div className="pay-methods" role="radiogroup" aria-label="Paid by">
            {(['cash', 'telebirr', 'cbe_birr'] as const).map((m) => (
              <button key={m} role="radio" aria-checked={method === m} className={method === m ? 'active' : 'secondary'} onClick={() => setMethod(m)}>{m === 'cbe_birr' ? 'CBE Birr' : m === 'telebirr' ? 'telebirr' : 'Cash'}</button>
            ))}
            <select aria-label="Other method" value={['cash', 'telebirr', 'cbe_birr'].includes(method) ? '' : method} onChange={(e) => e.target.value && setMethod(e.target.value)}>
              <option value="">Other…</option>
              {PAYMENT_METHODS.filter((m) => !['cash', 'telebirr', 'cbe_birr'].includes(m)).map((m) => <option key={m} value={m}>{m.replace(/_/g, ' ')}</option>)}
            </select>
          </div>
        )}
        {needRef && <Field label="Transaction ID*" hint={method === 'telebirr' && f.telebirrMerchant ? `telebirr merchant ${f.telebirrMerchant}` : undefined}>
          <input value={ref} onChange={(e) => setRef(e.target.value)} /></Field>}
        <ErrorBox error={err} />
        <button className="gate-go" disabled={busy || (amount === null)} onClick={pay}>{amount ? `Paid ${etb(amount)} — open gate` : 'Exit (no charge)'}</button>
      </>}
    </div>
  );
}

function ReceiptCard({ r, companyName }: { r: Receipt; companyName: string }) {
  const min = (Date.parse(r.timeOut) - Date.parse(r.timeIn)) / 60000;
  const ADDIS = 'Africa/Addis_Ababa';  // receipt times are mall time, whatever the booth computer's clock zone is
  const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: ADDIS, hour: '2-digit', minute: '2-digit' });
  const day = new Date(r.timeOut).toLocaleDateString('en-GB', { timeZone: ADDIS, day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <div className="receipt print-only-this">
      <h3>{companyName || 'Parking'}</h3>
      <p className="r-sub">Parking receipt · ደረሰኝ</p>
      <dl>
        <dt>Receipt no.</dt><dd>P-{String(r.id).padStart(6, '0')}</dd>
        <dt>Plate</dt><dd><b>{r.plate}</b></dd>
        <dt>Type</dt><dd>{r.kind === 'customer' ? 'Customer (pass)' : 'Visitor'}</dd>
        {r.tenantName && <><dt>Tenant</dt><dd>{r.tenantName}</dd></>}
        {r.tenantUnits && <><dt>Unit</dt><dd>{r.tenantUnits}</dd></>}
        <dt>Date</dt><dd>{day}</dd>
        <dt></dt><dd>{ethLabel(new Date(Date.parse(r.timeOut) + 3 * 3600_000).toISOString())}</dd>
        <dt>In / out</dt><dd>{hhmm(r.timeIn)} → {hhmm(r.timeOut)}</dd>
        <dt>Time</dt><dd>{hm(min)}</dd>
        <dt>Paid by</dt><dd>{r.paymentMethod ? r.paymentMethod.replace(/_/g, ' ') : '—'}{r.paymentRef ? ` · ${r.paymentRef}` : ''}</dd>
      </dl>
      <div className="r-total"><span>Total</span><b>{r.fee ? etb(r.fee) : 'Free'}</b></div>
      <p className="r-sub">Thank you · እናመሰግናለን</p>
    </div>
  );
}

function ExitDialog({ session, onClose, onDone }: { session: ParkingSession; onClose: () => void; onDone: () => void }) {
  const fee = useLoad(() => api<{ kind: string; minutes: number; customerPass: boolean; feeComputed: number | null; telebirrMerchant: string | null }>(`/parking/${session.id}/fee`), [session.id]);
  const [override, setOverride] = useState('');
  const [method, setMethod] = useState('cash');
  const [ref, setRef] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const f = fee.data;
  const amount = override !== '' ? Number(override) : f?.feeComputed ?? null;
  async function exit() {
    try {
      await api(`/parking/${session.id}/exit`, { method: 'POST', body: {
        ...(override !== '' ? { fee: Number(override) } : {}),
        paymentMethod: amount ? method : null, paymentRef: amount && method !== 'cash' ? ref || null : null,
      } });
      onDone();
    } catch (e) { setErr((e as Error).message); }
  }
  return (
    <Modal title={`Exit — ${session.plate}`} onClose={onClose}>
      <ErrorBox error={fee.error} />
      {session.tenantName && <div className="who"><div><b>{session.tenantName}</b>{session.tenantUnits ? ` · unit ${session.tenantUnits}` : ''}</div></div>}
      {f && (
        <div className="quote">
          {f.kind === 'customer' ? (f.customerPass ? 'Customer with a valid pass' : 'Customer — pass expired or not registered') : 'Visitor'}
          {' · '}{Math.floor(f.minutes / 60)} h {f.minutes % 60} min<br />
          <b>Fee: {f.feeComputed === null ? 'tariff not set — enter the fee' : etb(f.feeComputed)}</b>
        </div>
      )}
      <Field label="Fee to charge (ETB)" hint="Leave empty to charge the tariff fee"><input type="number" min="0" step="0.01" value={override} onChange={(e) => setOverride(e.target.value)} /></Field>
      {!!amount && (
        <div className="row">
          <Field label="Paid by"><select value={method} onChange={(e) => setMethod(e.target.value)}>
            {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m.replace(/_/g, ' ')}</option>)}</select></Field>
          {method !== 'cash' && <Field label="Transaction ID" hint={method === 'telebirr' && f?.telebirrMerchant ? `telebirr merchant ${f.telebirrMerchant}` : undefined}>
            <input value={ref} onChange={(e) => setRef(e.target.value)} /></Field>}
        </div>
      )}
      <ErrorBox error={err} />
      <div className="row"><button className="secondary" onClick={onClose}>Cancel</button><button onClick={exit}>Confirm exit</button></div>
    </Modal>
  );
}

function CustomerCars() {
  const { data, error, reload } = useLoad(() => api<Vehicle[]>('/parking/vehicles'), []);
  const tenants = useLoad(() => api<Tenant[]>('/tenants'), []);
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ tenantId: '', plate: '', carName: '', color: '', passUntil: '' });
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  async function add() {
    try {
      const r = await api<{ extra?: boolean }>('/parking/vehicles', { method: 'POST', body: { tenantId: Number(f.tenantId), plate: f.plate, carName: f.carName || null, color: f.color || null, passUntil: f.passUntil || null } });
      setNote(r?.extra ? 'This is a 2nd car for the same tenant — it pays the visitor (non-tenant) tariff, no pass.' : null);
      setAdding(false); setErr(null); setF({ tenantId: '', plate: '', carName: '', color: '', passUntil: '' }); reload();
    } catch (e) { setErr((e as Error).message); }
  }
  async function remove(v: Vehicle) {
    if (!confirm(`Remove ${v.plate} from ${v.tenantName}'s passes?`)) return;
    try { await api(`/parking/vehicles/${v.id}`, { method: 'DELETE' }); reload(); } catch (e) { alert((e as Error).message); }
  }
  return (
    <>
      <div className="toolbar"><button className="cta" onClick={() => setAdding(true)}>+ Register customer car</button>
        <span className="muted">{data ? `${data.length} cars, ${data.filter((v) => v.passValid).length} with a valid pass` : ''}</span></div>
      <ErrorBox error={error} />
      {note && <p className="notice">{note}</p>}
      <p className="muted">One car per unit is included (registered with a pass). A further car for the same tenant pays the visitor (non-tenant) tariff.</p>
      <CardTable>
        <thead><tr><th>Car Plate</th><th>Tenant</th><th>Unit</th><th>Car</th><th>Pass until</th><th>Actions</th></tr></thead>
        <tbody>{data?.map((v) => (
          <tr key={v.id}>
            <td>{v.plate}</td><td>{v.tenantName}</td><td>{v.tenantUnits ?? '—'}</td><td>{[v.carName, v.color].filter(Boolean).join(', ') || '—'}</td>
            <td className={v.passValid ? '' : 'neg'}>{v.passUntil ? `${v.passUntil} (${ethLabel(v.passUntil)})` : 'no end date'}{v.passValid ? '' : ' — expired'}</td>
            <td className="actions"><button className="link danger" onClick={() => remove(v)}>Remove</button></td>
          </tr>
        ))}</tbody>
      </CardTable>
      {adding && (
        <Modal title="Register customer car" onClose={() => setAdding(false)}>
          <Field label="Tenant*"><select value={f.tenantId} onChange={(e) => setF({ ...f, tenantId: e.target.value })}>
            <option value="">Select tenant</option>{tenants.data?.map((t) => <option key={t.id} value={t.id}>{t.fullName}</option>)}</select></Field>
          <Field label="Car Plate*"><input value={f.plate} onChange={(e) => setF({ ...f, plate: e.target.value })} /></Field>
          <div className="row">
            <Field label="Car Name"><input value={f.carName} onChange={(e) => setF({ ...f, carName: e.target.value })} /></Field>
            <Field label="Colour"><input value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })} /></Field>
          </div>
          <Field label="Pass valid until" hint="Empty = no end date"><input type="date" min={today()} value={f.passUntil} onChange={(e) => setF({ ...f, passUntil: e.target.value })} /></Field>
          <ErrorBox error={err} />
          <button onClick={add}>Register</button>
        </Modal>
      )}
    </>
  );
}
