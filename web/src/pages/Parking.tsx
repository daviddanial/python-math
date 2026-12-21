import { useState } from 'react';
import { api, qs } from '../lib/api';
import { etb, ethLabel, today } from '../lib/format';
import { PAYMENT_METHODS, type ParkingSession, type ParkingTariff, type Tenant, type Vehicle } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { Badge, CardTable, ErrorBox, Field, Modal } from '../ui';

/** Customers = tenants' registered cars (pass); visitors = everyone else, charged by the tariff the admin sets (Settings). */
export function Parking() {
  const [tab, setTab] = useState<'sessions' | 'gate' | 'cars'>('sessions');
  const tariff = useLoad(() => api<ParkingTariff>('/parking/tariff'), []);
  const t = tariff.data;
  return (
    <section>
      <div className="toolbar">
        <h2>Parking</h2>
        <button className={tab === 'sessions' ? 'active' : 'secondary'} onClick={() => setTab('sessions')}>Cars in / out</button>
        <button className={tab === 'gate' ? 'active' : 'secondary'} onClick={() => setTab('gate')}>Gate mode</button>
        <button className={tab === 'cars' ? 'active' : 'secondary'} onClick={() => setTab('cars')}>Customer cars (passes)</button>
      </div>
      <p className="muted">
        Visitors: {t?.firstHour == null ? 'tariff not set (admin: Settings → Parking)' :
          `${t.freeMinutes ? `${t.freeMinutes} min free, then ` : ''}${etb(t.firstHour)} first hour + ${etb(t.perExtraHour ?? 0)} each extra hour${t.dailyMax != null ? `, max ${etb(t.dailyMax)} a day` : ''}`}
        {t?.telebirrMerchant ? ` · telebirr merchant ${t.telebirrMerchant}` : ''}
        {' · '}Customers with a pass: {t?.customerFree === false ? 'pay the visitor tariff' : 'free'}
        {t?.capacity != null ? ` · ${t.capacity} spaces${t.customerSpaces != null ? ` (${t.customerSpaces} for customers)` : ''}` : ''}
      </p>
      {tab === 'sessions' ? <Sessions /> : tab === 'gate' ? <GateMode /> : <CustomerCars />}
    </section>
  );
}

/** Pick: gate mode — a plate search box on top and the cars inside below; tap one, then Pay & exit. */
function GateMode() {
  const { data, error, reload } = useLoad(() => api<ParkingSession[]>('/parking?status=on_parking'), []);
  const [q, setQ] = useState('');
  const [exiting, setExiting] = useState<ParkingSession | null>(null);
  const needle = q.replace(/\s+/g, '').toLowerCase();
  const list = (data ?? []).filter((p) => !needle || p.plate.replace(/\s+/g, '').toLowerCase().includes(needle));
  return (
    <div className="gate-mode">
      <h3 style={{ margin: '0 0 6px' }}>Gate · {data?.length ?? 0} inside</h3>
      <input className="gate-search" placeholder="Search plate… (e.g. AA-3-B1)" value={q} onChange={(e) => setQ(e.target.value)} autoFocus aria-label="Search plate" />
      <ErrorBox error={error} />
      <div className="gate-list">
        {list.slice(0, 50).map((p) => (
          <button key={p.id} type="button" className="gate-row" onClick={() => setExiting(p)}>
            <span><b>{p.plate}</b><small>{p.kind === 'customer' ? 'customer · pass' : 'visitor'} · in {new Date(p.timeIn).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}{p.carName ? ` · ${p.carName}` : ''}</small></span>
            <b>{p.kind === 'customer' ? 'free' : p.fee != null ? etb(p.fee) : 'fee at exit'}</b>
          </button>
        ))}
        {list.length === 0 && <p className="muted">No car inside matches “{q}”.</p>}
      </div>
      {exiting && <ExitDialog session={exiting} onClose={() => setExiting(null)} onDone={() => { setExiting(null); reload(); }} />}
    </div>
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
      const r = await api<{ kind: string }>('/parking', { method: 'POST', body: { tenantId: f.tenantId ? Number(f.tenantId) : null, plate: f.plate, carName: f.carName || null, spaceId: f.spaceId || null } });
      setAdding(false); setErr(null); setF({ tenantId: '', plate: '', carName: '', spaceId: '' }); reload();
      if (r.kind === 'customer') alert('Customer car (registered pass).');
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
            <td><span className={`badge ${p.kind === 'customer' ? 'b-active' : ''}`}>{p.kind}</span>{p.tenantName ? ` ${p.tenantName}` : ''}</td>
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

function ExitDialog({ session, onClose, onDone }: { session: ParkingSession; onClose: () => void; onDone: () => void }) {
  const fee = useLoad(() => api<{ kind: string; minutes: number; customerPass: boolean; feeComputed: number | null; telebirrMerchant: string | null }>(`/parking/${session.id}/fee`), [session.id]);
  const [override, setOverride] = useState('');
  const [method, setMethod] = useState('cash');
  const [ref, setRef] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [paid, setPaid] = useState<{ amount: number; method: string; ref: string | null; timeOut: string } | null>(null);
  const f = fee.data;
  const amount = override !== '' ? Number(override) : f?.feeComputed ?? null;
  async function exit() {
    try {
      const r = await api<{ timeOut?: string }>(`/parking/${session.id}/exit`, { method: 'POST', body: {
        ...(override !== '' ? { fee: Number(override) } : {}),
        paymentMethod: amount ? method : null, paymentRef: amount && method !== 'cash' ? ref || null : null,
      } });
      // Pick: after payment show the receipt on screen; the driver can also get a print.
      setPaid({ amount: amount ?? 0, method: amount ? method : 'free (pass)', ref: amount && method !== 'cash' ? ref || null : null, timeOut: r?.timeOut ?? new Date().toISOString() });
    } catch (e) { setErr((e as Error).message); }
  }
  if (paid) {
    return (
      <Modal title={`Paid — ${session.plate}`} onClose={onDone}>
        <div className="receipt print-receipt">
          <h3 style={{ margin: '0 0 6px' }}>Parking receipt</h3>
          <div className="rc-row"><span>Plate</span><b>{session.plate}</b></div>
          <div className="rc-row"><span>In</span><span>{new Date(session.timeIn).toLocaleString()}</span></div>
          <div className="rc-row"><span>Out</span><span>{new Date(paid.timeOut).toLocaleString()}</span></div>
          <div className="rc-row"><span>Fee</span><b>{paid.amount ? etb(paid.amount) : 'Free'}</b></div>
          <div className="rc-row"><span>Paid by</span><span>{paid.method}{paid.ref ? ` · ${paid.ref}` : ''}</span></div>
        </div>
        <p className="muted no-print" style={{ margin: '6px 0' }}>Payment recorded. The receipt is on screen; print it if the driver wants one.</p>
        <div className="row no-print"><button onClick={() => { document.body.classList.add('printing-receipt'); window.print(); setTimeout(() => document.body.classList.remove('printing-receipt'), 1500); }}>Print receipt</button><button className="secondary" onClick={onDone}>Done</button></div>
      </Modal>
    );
  }
  return (
    <Modal title={`Exit — ${session.plate}`} onClose={onClose}>
      <ErrorBox error={fee.error} />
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
  async function add() {
    try {
      await api('/parking/vehicles', { method: 'POST', body: { tenantId: Number(f.tenantId), plate: f.plate, carName: f.carName || null, color: f.color || null, passUntil: f.passUntil || null } });
      setAdding(false); setErr(null); setF({ tenantId: '', plate: '', carName: '', color: '', passUntil: '' }); reload();
    } catch (e) { setErr((e as Error).message); }
  }
  async function remove(v: Vehicle) {
    if (!confirm(`Remove ${v.plate} from ${v.tenantName}'s passes?`)) return;
    try { await api(`/parking/vehicles/${v.id}`, { method: 'DELETE' }); reload(); } catch (e) { alert((e as Error).message); }
  }
  return (
    <>
      <div className="toolbar"><button onClick={() => setAdding(true)}>+ Register customer car</button>
        <span className="muted">{data ? `${data.length} cars, ${data.filter((v) => v.passValid).length} with a valid pass` : ''}</span></div>
      <ErrorBox error={error} />
      <CardTable>
        <thead><tr><th>Car Plate</th><th>Tenant</th><th>Car</th><th>Pass until</th><th>Actions</th></tr></thead>
        <tbody>{data?.map((v) => (
          <tr key={v.id}>
            <td>{v.plate}</td><td>{v.tenantName}</td><td>{[v.carName, v.color].filter(Boolean).join(', ') || '—'}</td>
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
