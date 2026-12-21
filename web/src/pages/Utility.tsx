// Utility (old menu "Utility"): the building's own bills to EEU, AAWSA, the city …, money charged to tenants
// (prepaid meter top-ups the office bought for them …) and the monthly bill amounts each tenant pays.
import { useState } from 'react';
import { Icon } from '../icons';
import { api, qs } from '../lib/api';
import { etb, ethLabel, today } from '../lib/format';
import { CHARGE_KINDS, roleIs, type Charge, type Tenant } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { CardTable, DateInput, ErrorBox, Field, Menu, Modal, Tabs } from '../ui';
import { ReportTable, useReport } from './Reports';
import { label, MethodSelect, monthStart, RangeBar, sum, useAction, VoidModal } from './shared';

type Tab = 'govt' | 'charges' | 'bills';
export const AUTHORITIES: [string, string][] = [
  ['electricity', 'Electricity — EEU'], ['water', 'Water — AAWSA'], ['land_lease', 'Land lease — city'], ['property_tax', 'Property tax'],
  ['telecom', 'Telephone / internet'], ['waste', 'Waste collection'], ['other', 'Other'],
];
const authLabel = (k: string) => AUTHORITIES.find(([a]) => a === k)?.[1] ?? label(k);
interface GovtBill {
  id: number; authority: string; accountNo: string | null; periodFrom: string; periodTo: string; amount: number; dueOn: string | null;
  paidOn: string | null; method: string | null; reference: string | null; note: string | null; status: 'paid' | 'overdue' | 'unpaid';
}
const STATUS_TAG: Record<string, string> = { paid: 'ok', overdue: 'bad', unpaid: 'warn' };

export function Utility({ role }: { role: string }) {
  const moneyView = roleIs(role, 'admin', 'manager', 'accountant', 'auditor');
  const tabs: [Tab, string][] = moneyView
    ? [['govt', 'Building bills'], ['charges', 'Charges to tenants'], ['bills', 'Tenant bill amounts']]
    : [['charges', 'Charges to tenants']];
  const [tab, setTab] = useState<Tab>(tabs[0][0]);
  return (
    <section>
      <div className="page-head"><h2>Utility</h2>
        <p>{tab === 'govt' ? 'Bills the building pays: electricity, water, land lease, tax …'
          : tab === 'charges' ? 'Money paid for a tenant that they pay back — mostly prepaid meter top-ups.'
            : 'What each tenant pays every month for service, water and electricity.'}</p></div>
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'govt' && <GovtBills role={role} />}
      {tab === 'charges' && <Charges role={role} />}
      {tab === 'bills' && <TenantBills />}
    </section>
  );
}

// ---------------------------------------------------------------- the building's own bills
function GovtBills({ role }: { role: string }) {
  const [status, setStatus] = useState<'unpaid' | 'paid' | 'all'>('unpaid');
  const list = useLoad(() => api<GovtBill[]>(`/govt-bills${qs({ status })}`), [status]);
  const canAdd = roleIs(role, 'admin', 'manager', 'accountant');
  const canVoid = roleIs(role, 'admin', 'manager');
  const [add, setAdd] = useState(false);
  const [pay, setPay] = useState<GovtBill | null>(null);
  const [cancel, setCancel] = useState<GovtBill | null>(null);
  const rows = list.data ?? [];
  const open = rows.filter((b) => b.status !== 'paid');
  return (
    <>
      <div className="toolbar">
        {canAdd && <button className="cta ico" onClick={() => setAdd(true)}><Icon name="plus" size={16} />Add bill</button>}
        <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Show">
          <option value="unpaid">Not paid yet</option><option value="paid">Paid</option><option value="all">All</option>
        </select>
      </div>
      {status !== 'paid' && rows.length > 0 && (
        <div className="sum-tiles">
          <div><b>{etb(sum(open, (b) => b.amount))}</b><span>Still to pay ({open.length})</span></div>
          <div><b className={open.some((b) => b.status === 'overdue') ? 'neg' : ''}>{open.filter((b) => b.status === 'overdue').length}</b><span>Past the due date</span></div>
        </div>
      )}
      <ErrorBox error={list.error} />
      {list.data && rows.length === 0 ? <div className="empty">{status === 'unpaid' ? 'Nothing waiting to be paid.' : 'No bills here yet.'}</div> : (
        <CardTable>
          <thead><tr><th>Bill</th><th>Period</th><th className="num">Amount</th><th>Due</th><th>Status</th><th>Paid</th><th>Actions</th></tr></thead>
          <tbody>{rows.map((b) => (
            <tr key={b.id}>
              <td><b>{authLabel(b.authority)}</b>{b.accountNo && <small className="muted"> · {b.accountNo}</small>}</td>
              <td>{ethLabel(b.periodFrom)} → {ethLabel(b.periodTo)}</td>
              <td className="num">{etb(b.amount)}</td>
              <td>{b.dueOn ? ethLabel(b.dueOn) : '—'}</td>
              <td><span className={`tag ${STATUS_TAG[b.status]}`}>{b.status}</span></td>
              <td>{b.paidOn ? <>{ethLabel(b.paidOn)}<small className="muted"> · {label(b.method)}{b.reference ? ` · ${b.reference}` : ''}</small></> : '—'}</td>
              <td className="actions">
                {!b.paidOn && canAdd && <button className="cta" onClick={() => setPay(b)}>Pay</button>}
                {canVoid && <Menu><button className="danger" onClick={() => setCancel(b)}>Cancel entry…</button></Menu>}
              </td>
            </tr>
          ))}</tbody>
        </CardTable>
      )}
      {add && <AddGovtBill onClose={() => setAdd(false)} onSaved={() => { setAdd(false); list.reload(); }} />}
      {pay && <PayModal title={`Pay ${authLabel(pay.authority)} — ${etb(pay.amount)}`} url={`/govt-bills/${pay.id}/pay`} refKey="reference"
        onClose={() => setPay(null)} onDone={() => { setPay(null); list.reload(); }} />}
      {cancel && <VoidModal title={`${authLabel(cancel.authority)} ${etb(cancel.amount)}`} url={`/govt-bills/${cancel.id}/void`}
        onClose={() => setCancel(null)} onDone={() => { setCancel(null); list.reload(); }} />}
    </>
  );
}

function AddGovtBill({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const t = today();
  const [f, setF] = useState({ authority: 'electricity', accountNo: '', periodFrom: monthStart(), periodTo: t, amount: '', dueOn: '', note: '',
    paid: false, paidOn: t, method: 'bank_transfer', reference: '' });
  const a = useAction();
  const save = () => a.run(() => api('/govt-bills', { method: 'POST', body: {
    authority: f.authority, accountNo: f.accountNo || null, periodFrom: f.periodFrom, periodTo: f.periodTo, amount: Number(f.amount),
    dueOn: f.dueOn || null, note: f.note || null, reference: f.reference || null,
    ...(f.paid ? { paidOn: f.paidOn, method: f.method } : {}) } }), onSaved);
  return (
    <Modal title="Add a building bill" onClose={onClose}>
      <div className="form-grid">
        <Field label="Office*"><select value={f.authority} onChange={(e) => setF({ ...f, authority: e.target.value })}>
          {AUTHORITIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Account / meter no."><input value={f.accountNo} onChange={(e) => setF({ ...f, accountNo: e.target.value })} /></Field>
        <DateInput label="Period from*" value={f.periodFrom} onChange={(v) => setF({ ...f, periodFrom: v })} />
        <DateInput label="Period to*" value={f.periodTo} onChange={(v) => setF({ ...f, periodTo: v })} />
        <Field label="Amount (ETB)*"><input type="number" min={0} step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <DateInput label="Pay by" value={f.dueOn} onChange={(v) => setF({ ...f, dueOn: v })} />
      </div>
      <label className="check"><input type="checkbox" checked={f.paid} onChange={(e) => setF({ ...f, paid: e.target.checked })} /> Already paid</label>
      {f.paid && <div className="form-grid">
        <DateInput label="Paid on" value={f.paidOn} onChange={(v) => setF({ ...f, paidOn: v })} />
        <MethodSelect value={f.method} onChange={(v) => setF({ ...f, method: v })} />
        <Field label={f.method === 'cash' ? 'Receipt / reference' : 'Bank / transaction ref*'}><input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
      </div>}
      <Field label="Note"><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      <ErrorBox error={a.err} />
      <div className="row"><button className="secondary" onClick={onClose}>Cancel</button>
        <button className="cta" disabled={a.busy || !f.amount} onClick={save}>Save bill</button></div>
    </Modal>
  );
}

/** Mark something paid: date, method, reference (required unless cash). Used for building bills and tenant charges. */
function PayModal({ title, url, refKey, onClose, onDone }: { title: string; url: string; refKey: 'reference' | 'transactionId'; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ paidOn: today(), method: refKey === 'reference' ? 'bank_transfer' : 'cash', ref: '' });
  const a = useAction();
  return (
    <Modal title={title} onClose={onClose}>
      <div className="form-grid">
        <DateInput label="Paid on" value={f.paidOn} onChange={(v) => setF({ ...f, paidOn: v })} />
        <MethodSelect value={f.method} onChange={(v) => setF({ ...f, method: v })} />
        <Field label={f.method === 'cash' ? 'Reference (optional)' : 'Transaction / bank reference*'}><input value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} /></Field>
      </div>
      <ErrorBox error={a.err} />
      <div className="row"><button className="secondary" onClick={onClose}>Cancel</button>
        <button className="cta" disabled={a.busy || (f.method !== 'cash' && !f.ref.trim())}
          onClick={() => a.run(() => api(url, { method: 'POST', body: { paidOn: f.paidOn, method: f.method, [refKey]: f.ref.trim() || null } }), onDone)}>Save</button></div>
    </Modal>
  );
}

// ---------------------------------------------------------------- charges to tenants ("Charging")
function Charges({ role }: { role: string }) {
  const [show, setShow] = useState<'1' | 'all'>('1');
  const list = useLoad(() => api<Charge[]>(`/charges${qs({ unpaid: show === '1' ? '1' : undefined })}`), [show]);
  const canAdd = roleIs(role, 'admin', 'manager', 'accountant', 'collector');
  const canVoid = roleIs(role, 'admin', 'manager');
  const [add, setAdd] = useState(false);
  const [pay, setPay] = useState<Charge | null>(null);
  const [cancel, setCancel] = useState<Charge | null>(null);
  const rows = list.data ?? [];
  const owed = rows.filter((c) => !c.paidOn);
  return (
    <>
      <div className="toolbar">
        {canAdd && <button className="cta ico" onClick={() => setAdd(true)}><Icon name="plus" size={16} />New charge</button>}
        <select value={show} onChange={(e) => setShow(e.target.value as typeof show)} aria-label="Show">
          <option value="1">Not paid back</option><option value="all">All</option></select>
        {owed.length > 0 && <span className="muted">Owed: <b>{etb(sum(owed, (c) => c.amount))}</b> by {new Set(owed.map((c) => c.tenantId)).size} tenant(s)</span>}
      </div>
      <ErrorBox error={list.error} />
      {list.data && rows.length === 0 ? <div className="empty">{show === '1' ? 'Every charge is paid back.' : 'No charges yet.'}</div> : (
        <CardTable>
          <thead><tr><th>Tenant</th><th>What</th><th>Date</th><th className="num">Amount</th><th>Paid back</th><th>Actions</th></tr></thead>
          <tbody>{rows.map((c) => (
            <tr key={c.id}>
              <td><b>{c.tenantName}</b> <span className="unit-pill">{c.unitNumber}</span></td>
              <td>{CHARGE_KINDS.find((k) => k.key === c.kind)?.label ?? label(c.kind)}
                <small className="muted">{c.meterNo ? ` · meter ${c.meterNo}` : ''}{c.kwh ? ` · ${c.kwh} kWh` : ''}{c.token ? ` · ${c.token}` : ''}{c.description ? ` · ${c.description}` : ''}</small></td>
              <td>{ethLabel(c.chargedOn)}</td>
              <td className="num">{etb(c.amount)}</td>
              <td>{c.paidOn ? <span className="tag ok">{ethLabel(c.paidOn)} · {label(c.method)}</span> : <span className="tag bad">owed · {ago(c.chargedOn)}</span>}</td>
              <td className="actions">
                {!c.paidOn && canAdd && <button className="cta" onClick={() => setPay(c)}>Paid back</button>}
                {canVoid && <Menu><button className="danger" onClick={() => setCancel(c)}>Cancel entry…</button></Menu>}
              </td>
            </tr>
          ))}</tbody>
        </CardTable>
      )}
      {add && <AddCharge onClose={() => setAdd(false)} onSaved={() => { setAdd(false); list.reload(); }} />}
      {pay && <PayModal title={`${pay.tenantName} paid back ${etb(pay.amount)}`} url={`/charges/${pay.id}/pay`} refKey="transactionId"
        onClose={() => setPay(null)} onDone={() => { setPay(null); list.reload(); }} />}
      {cancel && <VoidModal title={`${cancel.tenantName} ${etb(cancel.amount)}`} url={`/charges/${cancel.id}/void`}
        onClose={() => setCancel(null)} onDone={() => { setCancel(null); list.reload(); }} />}
    </>
  );
}
const ago = (iso: string) => {
  const d = Math.max(0, Math.round((Date.parse(today()) - Date.parse(iso.slice(0, 10))) / 86_400_000));
  return d === 0 ? 'today' : `${d} day${d === 1 ? '' : 's'}`;
};

function AddCharge({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const tenants = useLoad(() => api<Tenant[]>('/tenants'), []);
  const [tenantId, setTenantId] = useState('');
  const tenant = tenants.data?.find((t) => String(t.id) === tenantId);
  const [f, setF] = useState({ leaseId: '', kind: 'meter_topup', amount: '', meterNo: '', kwh: '', token: '', chargedOn: today(), description: '' });
  const leaseId = f.leaseId || String(tenant?.leases[0]?.leaseId ?? '');
  const a = useAction();
  const save = () => a.run(() => api('/charges', { method: 'POST', body: {
    leaseId: Number(leaseId), kind: f.kind, amount: Number(f.amount), meterNo: f.meterNo || null, kwh: f.kwh ? Number(f.kwh) : null,
    token: f.token || null, chargedOn: f.chargedOn, description: f.description || null } }), onSaved);
  return (
    <Modal title="New charge to a tenant" onClose={onClose}>
      <div className="form-grid">
        <Field label="Tenant*"><select value={tenantId} onChange={(e) => { setTenantId(e.target.value); setF({ ...f, leaseId: '' }); }}>
          <option value="">Choose…</option>
          {tenants.data?.filter((t) => t.leases.length).map((t) => <option key={t.id} value={t.id}>{t.fullName} · {t.leases.map((l) => l.unitNumber).join(', ')}</option>)}
        </select></Field>
        {tenant && tenant.leases.length > 1 && <Field label="Unit"><select value={leaseId} onChange={(e) => setF({ ...f, leaseId: e.target.value })}>
          {tenant.leases.map((l) => <option key={l.leaseId} value={l.leaseId}>Unit {l.unitNumber}</option>)}</select></Field>}
        <Field label="What"><select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
          {CHARGE_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</select></Field>
        <Field label="Amount (ETB)*"><input type="number" min={0} step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <DateInput label="Date" value={f.chargedOn} onChange={(v) => setF({ ...f, chargedOn: v })} />
        {f.kind === 'meter_topup' && <>
          <Field label="Meter no."><input value={f.meterNo} onChange={(e) => setF({ ...f, meterNo: e.target.value })} /></Field>
          <Field label="kWh"><input type="number" min={0} value={f.kwh} onChange={(e) => setF({ ...f, kwh: e.target.value })} /></Field>
          <Field label="Token / EEU ref"><input value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} /></Field>
        </>}
      </div>
      <Field label="Note"><input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      <ErrorBox error={a.err ?? tenants.error} />
      <div className="row"><button className="secondary" onClick={onClose}>Cancel</button>
        <button className="cta" disabled={a.busy || !leaseId || !f.amount} onClick={save}>Add charge</button></div>
    </Modal>
  );
}

// ---------------------------------------------------------------- what each tenant pays per month (set at the start of renting)
function TenantBills() {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const r = useReport('tenant-bills', from, to);
  return (
    <>
      <RangeBar from={from} to={to} setFrom={setFrom} setTo={setTo} />
      <p className="muted" style={{ marginTop: 0 }}>Amounts are set when renting starts (tenant ⋯ → Bill amounts). “Collected” counts the dates above.</p>
      <ErrorBox error={r.error} />
      {r.data && <ReportTable r={r.data} />}
    </>
  );
}
