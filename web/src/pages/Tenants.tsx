import { useState } from 'react';
import { Icon } from '../icons';
import { api, qs } from '../lib/api';
import { daysLabel, etb, today } from '../lib/format';
import { BILL_TYPES, roleIs, type Floor, type Tenant, type Unit } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { Badge, CardTable, DateInput, ErrorBox, Field, LateFlag, lateLevel, Menu, Modal } from '../ui';
import { BillPayment, CollectRent } from './Payments';
import {
  BillAmountsModal, BillLinesEditor, billLinesOf, CarsModal, ChargesModal, DocPicker, DocumentsModal, emptyBills, ItemsModal, uploadDocs, type PendingDoc,
} from './TenantExtras';

const FILTERS = [['all', 'All Tenants'], ['late', '⚑ Late payers'], ['rent_remaining', 'Rent Remaining'], ['rent_passed', 'Rent Passed'], ['bill_remaining', 'Bill Remaining'], ['bill_passed', 'Bill Passed']];

type Dialog = { kind: 'rent' | 'bill' | 'account' | 'billAmount' | 'details' | 'docs' | 'cars' | 'items' | 'charges'; tenant: Tenant } | { kind: 'add' } | null;

function toCsv(rows: Tenant[]) {
  const head = ['Full Name', 'Phone Number', 'Rent', 'Bill Amount', 'Unit Number', 'Number of Units', 'Floor', 'Rent Remaining Days', 'Bill Remaining Days', 'Contract Remaining Days'];
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = rows.map((t) => {
    const l = t.leases[0];
    return [t.fullName, t.phone, l?.rent, l?.billAmount ?? 'Please Fill', t.leases.map((x) => x.unitNumber).join(' '), t.numberOfUnits, l?.floorName,
      daysLabel(l?.rentDays), daysLabel(l?.billDays, 'No bill date'), daysLabel(l?.contractDays)].map(esc).join(',');
  });
  return [head.map(esc).join(','), ...lines].join('\n');
}

/** "Needs action": rent late or due within 7 days, bill passed, or contract ended. Shown first (option B + D grouping). */
export function needsAction(t: Tenant) {
  return t.lateFlag === 'overdue' || t.leases.some((l) => l.rentDays <= 7 || (l.billDays ?? 1) < 0 || l.contractDays < 0);
}

export function Tenants({ onChanged, initialFilter = 'all', initialSearch = '', role = 'admin' }: { onChanged?: () => void; initialFilter?: string; initialSearch?: string; role?: string }) {
  const canProperty = roleIs(role, 'admin', 'manager');
  const canMoney = roleIs(role, 'admin', 'manager', 'accountant', 'collector');
  const canDocs = roleIs(role, 'admin', 'manager', 'accountant', 'auditor');
  const [filter, setFilter] = useState(initialFilter);
  const [search, setSearch] = useState(initialSearch);   // the search box in the bar opens Tenants already searched
  const { data, error, reload } = useLoad(() => api<Tenant[]>(`/tenants${qs({ filter, search })}`), [filter, search]);
  const [dialog, setDialog] = useState<Dialog>(null);
  const done = () => { setDialog(null); reload(); onChanged?.(); };

  function exportCsv() {
    if (!data) return;
    const url = URL.createObjectURL(new Blob(['﻿' + toCsv(data)], { type: 'text/csv;charset=utf-8' }));
    Object.assign(document.createElement('a'), { href: url, download: `tenants-${filter}-${today()}.csv` }).click();
    URL.revokeObjectURL(url);
  }

  return (
    <section>
      <div className="toolbar">
        <h2>Tenants</h2>
        {canProperty && <button className="cta ico" onClick={() => setDialog({ kind: 'add' })}><Icon name="plus" size={16} />Add tenant</button>}
        <button className="secondary" onClick={exportCsv}>Export CSV</button>
        <button className="secondary" onClick={() => window.print()}>Print / PDF</button>
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>{FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <input placeholder="Search name or phone..." value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <ErrorBox error={error} />
      <CardTable>
        <thead><tr><th>Name</th><th>Phone Number</th><th>Rent</th><th>Bill Amount</th><th>Unit</th><th>Units</th><th>Floor</th><th>Rent due</th><th>Bill due</th><th>Contract</th><th>Actions</th></tr></thead>
        <tbody>{data && ([['Needs action', data.filter(needsAction)], ['All good', data.filter((t) => !needsAction(t))]] as const).flatMap(([label, rows]) => rows.length === 0 ? [] : [
          <tr key={label} className={`group ${label === 'Needs action' ? 'act' : 'ok'}`}><td colSpan={11}>{label} · {rows.length}</td></tr>,
          ...rows.map((t) => {
          const l = t.leases[0];
          return (
            <tr key={t.id} className={[t.status === 'inactive' ? 'inactive' : '', t.lateFlag === 'overdue' ? `late-overdue lv${lateLevel(t.overdueDays)}` : t.lateFlag === 'repeat_late' ? 'late-repeat' : ''].join(' ')}>
              <td>{t.fullName}<LateFlag flag={t.lateFlag} overdueDays={t.overdueDays} latePayments12m={t.latePayments12m} />
                <span className="chips">
                  {t.documents > 0 && <span className="mini" title={`${t.documents} document(s)`}><Icon name="doc" />{t.documents}</span>}
                  {t.plates.slice(0, 2).map((p) => <span key={p} className="mini" title="Car registered for parking"><Icon name="car" />{p}</span>)}
                  {t.leases.some((x) => x.chargesUnpaid > 0) && <span className="mini" title="Charges not paid back"><Icon name="bolt" />{etb(t.leases.reduce((a, x) => a + x.chargesUnpaid, 0))}</span>}
                </span></td>
              <td><a href={`tel:${t.phone}`}>{t.phone}</a></td><td>{l ? etb(l.rent) : '—'}</td>
              <td>{l ? (l.billAmount === null ? <span className="warn">Bill amount not set</span> : etb(l.billAmount)) : '—'}</td>
              <td>{t.leases.map((x) => x.unitNumber).join(', ') || '—'}</td><td>{t.numberOfUnits}</td><td>{l?.floorName ?? '—'}</td>
              <td className={`key ${l && l.rentDays < 0 ? 'neg' : ''}`}>{daysLabel(l?.rentDays)}</td>
              <td className={l && (l.billDays ?? 0) < 0 ? 'neg' : ''}>{l ? daysLabel(l.billDays, 'No bill date') : '—'}</td>
              <td className={l && l.contractDays < 0 ? 'neg' : ''}>{daysLabel(l?.contractDays)}</td>
              <td className="actions">
                {canMoney && <button className="cta" onClick={() => setDialog({ kind: 'rent', tenant: t })}>Rent</button>}
                {canMoney && <button onClick={() => setDialog({ kind: 'bill', tenant: t })}>Bill</button>}
                <Menu label={`More for ${t.fullName}`}>
                  <button onClick={() => setDialog({ kind: 'details', tenant: t })}><Icon name="info" />Details &amp; units</button>
                  {canProperty && <button onClick={() => setDialog({ kind: 'billAmount', tenant: t })}><Icon name="bill" />Bill amounts<small>{l?.billAmount == null ? 'not set' : etb(l.billAmount)}</small></button>}
                  {canDocs && <button onClick={() => setDialog({ kind: 'docs', tenant: t })}><Icon name="doc" />Documents<small>{t.documents || ''}</small></button>}
                  <button onClick={() => setDialog({ kind: 'cars', tenant: t })}><Icon name="car" />Cars<small>{t.plates.length || ''}</small></button>
                  <button onClick={() => setDialog({ kind: 'items', tenant: t })}><Icon name="box" />Items given</button>
                  <button onClick={() => setDialog({ kind: 'charges', tenant: t })}><Icon name="bolt" />Charges (meter top-up …)</button>
                  {canProperty && <><hr /><button onClick={() => setDialog({ kind: 'account', tenant: t })}><Icon name="user" />Account / status</button>
                  <button className="danger" onClick={async () => {
                    if (!confirm(`Delete ${t.fullName}?`)) return;
                    try { await api(`/tenants/${t.id}`, { method: 'DELETE' }); done(); } catch (e) { alert((e as Error).message); }
                  }}><Icon name="trash" />Delete</button></>}
                </Menu>
              </td>
            </tr>
          );
        })])}</tbody>
      </CardTable>
      {dialog?.kind === 'rent' && <CollectRent tenant={dialog.tenant} onClose={() => setDialog(null)} onSaved={done} />}
      {dialog?.kind === 'bill' && <BillPayment tenant={dialog.tenant} onClose={() => setDialog(null)} onSaved={done} />}
      {dialog?.kind === 'account' && <AccountModal tenant={dialog.tenant} onClose={() => setDialog(null)} onSaved={done} />}
      {dialog?.kind === 'billAmount' && <BillAmountsModal tenant={dialog.tenant} onClose={() => setDialog(null)} onSaved={done} />}
      {dialog?.kind === 'details' && <DetailsModal tenant={dialog.tenant} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'docs' && <DocumentsModal tenant={dialog.tenant} role={role} onClose={() => setDialog(null)} onChanged={reload} />}
      {dialog?.kind === 'cars' && <CarsModal tenant={dialog.tenant} role={role} onClose={() => setDialog(null)} onChanged={reload} />}
      {dialog?.kind === 'items' && <ItemsModal tenant={dialog.tenant} role={role} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'charges' && <ChargesModal tenant={dialog.tenant} role={role} onClose={() => setDialog(null)} onChanged={reload} />}
      {dialog?.kind === 'add' && <AddTenant onClose={() => setDialog(null)} onSaved={done} tenants={data ?? []} />}
    </section>
  );
}

function AccountModal({ tenant, onClose, onSaved }: { tenant: Tenant; onClose: () => void; onSaved: () => void }) {
  const [status, setStatus] = useState(tenant.status);
  const [sms, setSms] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    try { await api(`/tenants/${tenant.id}`, { method: 'PATCH', body: { status, resetPasswordAndSendSms: sms } }); onSaved(); }
    catch (e) { setErr((e as Error).message); }
  }
  return (
    <Modal title={`Account — ${tenant.fullName}`} onClose={onClose}>
      <Field label="Status*"><select value={status} onChange={(e) => setStatus(e.target.value as Tenant['status'])}>
        <option value="active">Active</option><option value="inactive">Inactive</option></select></Field>
      <label className="check"><input type="checkbox" checked={sms} onChange={(e) => setSms(e.target.checked)} /> Reset password and send SMS</label>
      <p className="muted">Documents (contract, ID, trade licence …) are under ⋯ → Documents.</p>
      <ErrorBox error={err} />
      <div className="row"><button className="secondary" onClick={onClose}>Cancel</button><button onClick={save}>Save</button></div>
    </Modal>
  );
}

function DetailsModal({ tenant, onClose }: { tenant: Tenant; onClose: () => void }) {
  return (
    <Modal title={tenant.fullName} onClose={onClose}>
      <dl className="details">
        <dt>Phone</dt><dd>{tenant.phone}</dd><dt>Email</dt><dd>{tenant.email ?? '—'}</dd>
        <dt>National ID</dt><dd>{tenant.nationalId ?? '—'}</dd><dt>TIN</dt><dd>{tenant.tin ?? '—'}</dd>
        <dt>Status</dt><dd><Badge value={tenant.status} /></dd>
        <dt>Payments</dt><dd>{tenant.lateFlag ? <LateFlag flag={tenant.lateFlag} overdueDays={tenant.overdueDays} latePayments12m={tenant.latePayments12m} /> : 'On time'}
          {tenant.latePayments12m > 0 && <small className="muted"> · {tenant.latePayments12m} late payment(s) in 12 months</small>}</dd>
      </dl>
      <dl className="details">
        <dt>Documents</dt><dd>{tenant.documents || 'none yet'}</dd>
        <dt>Cars</dt><dd>{tenant.plates.join(', ') || '—'}</dd>
      </dl>
      {tenant.leases.map((l) => (
        <div key={l.leaseId} className="card">
          <b>Unit {l.unitNumber}</b> · {l.floorName} · {etb(l.rent)}<br />
          Lease {l.startDate} → {l.endDate} · rent paid through {l.rentPaidThrough ?? '—'} · {daysLabel(l.contractDays)} on contract<br />
          Bills per month: {l.bills.length ? l.bills.map((b) => `${BILL_TYPES.find((x) => x.key === b.type)?.label} ${etb(b.monthly)}${b.note ? ` (${b.note})` : ''}`).join(' · ') : <span className="warn">not set</span>}
          {l.chargesUnpaid > 0 && <><br /><span className="neg">Charges not paid back: {etb(l.chargesUnpaid)}</span></>}
        </div>
      ))}
    </Modal>
  );
}

function AddTenant({ onClose, onSaved, tenants }: { onClose: () => void; onSaved: () => void; tenants: Tenant[] }) {
  const floors = useLoad(() => api<Floor[]>('/floors'), []);
  const free = useLoad(() => api<Unit[]>('/units?status=free'), []);
  const [accountType, setAccountType] = useState<'new' | 'existing'>('new');
  const [f, setF] = useState({ fullName: '', phone: '', email: '', nationalId: '', tin: '', tenantId: '', floorKey: '', unitId: '', rentGross: '', startDate: today(), endDate: '' });
  const [bills, setBills] = useState(emptyBills());
  const [docs, setDocs] = useState<PendingDoc[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ tenantId: number; leaseId: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const units = (free.data ?? []).filter((u) => !f.floorKey || u.floorKey === f.floorKey);
  async function save() {
    const lease = { unitId: f.unitId, rentGross: Number(f.rentGross), startDate: f.startDate, endDate: f.endDate, bills: billLinesOf(bills) };
    const body = accountType === 'existing'
      ? { accountType, tenantId: Number(f.tenantId), ...lease }
      : { accountType, fullName: f.fullName, phone: f.phone, email: f.email || null, nationalId: f.nationalId || null, tin: f.tin || null, ...lease };
    try {
      setBusy('Saving…');
      // after a failed upload, "Save" only retries the files: the tenant and lease are already saved
      const out = saved ?? await api<{ tenantId: number; leaseId: number }>('/tenants', { method: 'POST', body });
      setSaved(out);
      await uploadDocs(out.tenantId, out.leaseId, docs, (i) => setBusy(`Uploading document ${i + 1} of ${docs.length}…`));
      onSaved();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  }
  return (
    <Modal title="Add Tenant" onClose={onClose}>
      <div className="row">
        <label className="check"><input type="radio" checked={accountType === 'new'} onChange={() => setAccountType('new')} /> New</label>
        <label className="check"><input type="radio" checked={accountType === 'existing'} onChange={() => setAccountType('existing')} /> Existing</label>
      </div>
      {accountType === 'existing' ? (
        <Field label="Select Existing Tenant*"><select value={f.tenantId} onChange={(e) => setF({ ...f, tenantId: e.target.value })}>
          <option value="">Search tenant by name or phone...</option>
          {tenants.map((t) => <option key={t.id} value={t.id}>{t.fullName} ({t.phone})</option>)}
        </select></Field>
      ) : (
        <>
          <Field label="Full Name*"><input value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></Field>
          <Field label="Phone Number*" hint="09XXXXXXXX or +2519XXXXXXXX"><input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          <Field label="Email"><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <div className="row">
            <Field label="National ID"><input value={f.nationalId} onChange={(e) => setF({ ...f, nationalId: e.target.value })} /></Field>
            <Field label="TIN" hint="10 digits"><input value={f.tin} onChange={(e) => setF({ ...f, tin: e.target.value })} /></Field>
          </div>
        </>
      )}
      <div className="row">
        <Field label="Floor*"><select value={f.floorKey} onChange={(e) => setF({ ...f, floorKey: e.target.value, unitId: '' })}>
          <option value="">Select a Floor</option>{floors.data?.map((x) => <option key={x.id} value={x.floorKey}>{x.name}</option>)}</select></Field>
        <Field label="Unit*" hint={units.length ? undefined : 'No free units on this floor'}><select value={f.unitId} onChange={(e) => {
          const u = units.find((x) => x.id === e.target.value);
          setF({ ...f, unitId: e.target.value, rentGross: u ? String(u.rentWithVat) : f.rentGross });
        }}>
          <option value="">Select a Unit</option>{units.map((u) => <option key={u.id} value={u.id}>{u.unitNumber}</option>)}</select></Field>
      </div>
      <Field label="Rent* (ETB, VAT inclusive)"><input type="number" step="0.01" value={f.rentGross} onChange={(e) => setF({ ...f, rentGross: e.target.value })} /></Field>
      <div className="row"><DateInput label="Lease start*" value={f.startDate} onChange={(v) => setF({ ...f, startDate: v })} /><DateInput label="Lease end*" value={f.endDate} onChange={(v) => setF({ ...f, endDate: v })} /></div>
      <h4 style={{ margin: '14px 0 4px' }}>Monthly bills (utility and other)</h4>
      <BillLinesEditor value={bills} onChange={setBills} />
      <h4 style={{ margin: '14px 0 4px' }}>Documents for this rental</h4>
      <DocPicker value={docs} onChange={setDocs} />
      {saved && <p className="warn-line">The tenant and lease are saved. Some files did not upload — press Save to try them again, or close and use ⋯ → Documents.</p>}
      <ErrorBox error={err} />
      <div className="row"><button className="secondary" onClick={onClose}>Cancel</button><button className="cta" disabled={!!busy} onClick={save}>{busy ?? 'Save'}</button></div>
    </Modal>
  );
}
