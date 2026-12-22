// Tenant ⋯ menu dialogs: bill amounts per type, documents, cars, items given, charges (meter top-ups …).
import { useState } from 'react';
import { Icon } from '../icons';
import { api, qs } from '../lib/api';
import { fileToBase64, openProtected } from '../lib/files';
import { etb, ethLabel, today } from '../lib/format';
import {
  BILL_TYPES, CHARGE_KINDS, DOC_TYPES, PAYMENT_METHODS, roleIs,
  type Assignment, type BillLine, type BillType, type Charge, type DocumentRow, type Item, type Tenant, type Vehicle,
} from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { DateInput, ErrorBox, Field, Modal } from '../ui';

// ---------------------------------------------------------------- bill amounts (set when renting starts)
export type BillDraft = Record<BillType, { monthly: string; note: string }>;
export const emptyBills = (lines: BillLine[] = []): BillDraft =>
  Object.fromEntries(BILL_TYPES.map(({ key }) => {
    const l = lines.find((x) => x.type === key);
    return [key, { monthly: l ? String(l.monthly) : '', note: l?.note ?? '' }];
  })) as BillDraft;
export const billLinesOf = (d: BillDraft) =>
  BILL_TYPES.filter(({ key }) => d[key].monthly.trim() !== '').map(({ key }) => ({ type: key, monthly: Number(d[key].monthly), note: d[key].note.trim() || null }));

export function BillLinesEditor({ value, onChange }: { value: BillDraft; onChange: (d: BillDraft) => void }) {
  const total = billLinesOf(value).reduce((a, l) => a + (Number.isFinite(l.monthly) ? l.monthly : 0), 0);
  return (
    <div>
      <div className="bill-lines">
        {BILL_TYPES.map(({ key, label }) => [
          <span key={`${key}-l`} className="lbl">{label}</span>,
          <input key={`${key}-a`} type="number" min={0} step="0.01" inputMode="decimal" aria-label={`${label} per month (ETB)`} placeholder="ETB / month"
            value={value[key].monthly} onChange={(e) => onChange({ ...value, [key]: { ...value[key], monthly: e.target.value } })} />,
          <input key={`${key}-n`} className="note" aria-label={`${label} note`} placeholder={key === 'other' ? 'What? e.g. generator share' : 'Note (optional)'}
            value={value[key].note} onChange={(e) => onChange({ ...value, [key]: { ...value[key], note: e.target.value } })} />,
        ])}
      </div>
      <small className="muted">Leave a line empty if the tenant does not pay it. Total per month: <b>{etb(total)}</b></small>
    </div>
  );
}

export function BillAmountsModal({ tenant, onClose, onSaved }: { tenant: Tenant; onClose: () => void; onSaved: () => void }) {
  const [leaseId, setLeaseId] = useState(tenant.leases[0]?.leaseId);
  const lease = tenant.leases.find((l) => l.leaseId === leaseId);
  const [draft, setDraft] = useState<BillDraft>(() => emptyBills(lease?.bills));
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    try { await api(`/leases/${leaseId}`, { method: 'PATCH', body: { bills: billLinesOf(draft) } }); onSaved(); }
    catch (e) { setErr((e as Error).message); }
  }
  if (!lease) return <Modal title="Bill amounts" onClose={onClose}><p>No active lease.</p></Modal>;
  return (
    <Modal title={`Bill amounts — ${tenant.fullName}`} onClose={onClose}>
      {tenant.leases.length > 1 && (
        <Field label="Unit"><select value={leaseId} onChange={(e) => {
          const id = Number(e.target.value); setLeaseId(id); setDraft(emptyBills(tenant.leases.find((l) => l.leaseId === id)?.bills));
        }}>{tenant.leases.map((l) => <option key={l.leaseId} value={l.leaseId}>Unit {l.unitNumber}</option>)}</select></Field>
      )}
      <p className="muted">Monthly amounts agreed when renting started. The "Bill" button uses them to fill the amount.</p>
      <BillLinesEditor value={draft} onChange={setDraft} />
      <ErrorBox error={err} />
      <div className="row"><button className="secondary" onClick={onClose}>Cancel</button><button className="cta" onClick={save}>Save</button></div>
    </Modal>
  );
}

// ---------------------------------------------------------------- documents
const docLabel = (k: string) => DOC_TYPES.find((d) => d.key === k)?.label ?? k;
const kb = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export interface PendingDoc { file: File; docType: string }
/** Pick files and say what each is (used when adding a tenant: uploaded right after the lease is saved). */
export function DocPicker({ value, onChange }: { value: PendingDoc[]; onChange: (v: PendingDoc[]) => void }) {
  return (
    <div>
      <label className="drop">
        <input type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" style={{ display: 'none' }}
          onChange={(e) => { onChange([...value, ...Array.from(e.target.files ?? []).map((file) => ({ file, docType: guessType(file.name) }))]); e.target.value = ''; }} />
        <Icon name="doc" /> Add files — contract, ID, trade licence, TIN … (PDF or photo, up to 10 MB each)
      </label>
      {value.length > 0 && (
        <ul className="doc-list">
          {value.map((d, i) => (
            <li key={i}>
              <span className="doc-ico">{d.file.type === 'application/pdf' ? 'PDF' : 'IMG'}</span>
              <span className="grow">{d.file.name}<small>{kb(d.file.size)}</small></span>
              <select value={d.docType} aria-label="What is it?" onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, docType: e.target.value } : x)))}>
                {DOC_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
              </select>
              <button className="link danger" onClick={() => onChange(value.filter((_, j) => j !== i))}>Remove</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
function guessType(name: string) {
  const n = name.toLowerCase();
  if (/contract|lease|ውል/.test(n)) return 'contract';
  if (/licen[cs]e|ንግድ/.test(n)) return 'trade_license';
  if (/\btin\b|tin[-_ ]/.test(n)) return 'tin_certificate';
  if (/vat/.test(n)) return 'vat_certificate';
  if (/\bid\b|kebele|passport|መታወቂያ/.test(n)) return 'id_card';
  return 'other';
}
export async function uploadDocs(tenantId: number, leaseId: number | null, docs: PendingDoc[], onProgress?: (i: number) => void) {
  for (let i = 0; i < docs.length; i++) {
    onProgress?.(i);
    const { dataBase64, fileName } = await fileToBase64(docs[i].file);
    await api(`/tenants/${tenantId}/documents`, { method: 'POST', body: { docType: docs[i].docType, fileName, dataBase64, leaseId } });
  }
}

export function DocumentsModal({ tenant, role, onClose, onChanged }: { tenant: Tenant; role: string; onClose: () => void; onChanged: () => void }) {
  const list = useLoad(() => api<DocumentRow[]>(`/tenants/${tenant.id}/documents`), [tenant.id]);
  const canEdit = roleIs(role, 'admin', 'manager');
  const [pending, setPending] = useState<PendingDoc[]>([]);
  const [leaseId, setLeaseId] = useState<number | ''>(tenant.leases[0]?.leaseId ?? '');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function upload() {
    try {
      await uploadDocs(tenant.id, leaseId === '' ? null : leaseId, pending, (i) => setBusy(`Uploading ${i + 1} of ${pending.length}…`));
      setPending([]); setErr(null); list.reload(); onChanged();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  }
  async function remove(d: DocumentRow) {
    if (!confirm(`Delete "${d.fileName}"?`)) return;
    try { await api(`/documents/${d.id}`, { method: 'DELETE' }); list.reload(); onChanged(); } catch (e) { setErr((e as Error).message); }
  }
  return (
    <Modal title={`Documents — ${tenant.fullName}`} onClose={onClose}>
      {list.data?.length === 0 && <p className="muted">No documents yet. Upload the signed contract and the tenant's ID first.</p>}
      <ul className="doc-list">
        {list.data?.map((d) => (
          <li key={d.id}>
            <span className="doc-ico">{d.contentType === 'application/pdf' ? 'PDF' : 'IMG'}</span>
            <span className="grow"><b>{docLabel(d.docType)}</b>{d.unitNumber ? ` · unit ${d.unitNumber}` : ''}
              <small>{d.fileName} · {kb(d.bytes)} · {ethLabel(d.uploadedAt)}{d.uploadedBy ? ` · ${d.uploadedBy}` : ''}
                {d.expiresOn && <> · <span className={d.expired ? 'neg' : ''}>{d.expired ? 'expired' : 'valid to'} {ethLabel(d.expiresOn)}</span></>}</small></span>
            <button className="quiet" onClick={() => openProtected(`/documents/${d.id}/file`).catch((e) => setErr(e.message))}>Open</button>
            <button className="link" onClick={() => openProtected(`/documents/${d.id}/file`, d.fileName).catch((e) => setErr(e.message))}>Download</button>
            {canEdit && <button className="link danger" onClick={() => remove(d)}>Delete</button>}
          </li>
        ))}
      </ul>
      {canEdit && (
        <div className="inline-form">
          <h4>Upload</h4>
          {tenant.leases.length > 0 && (
            <Field label="For unit"><select value={leaseId} onChange={(e) => setLeaseId(e.target.value === '' ? '' : Number(e.target.value))}>
              {tenant.leases.map((l) => <option key={l.leaseId} value={l.leaseId}>Unit {l.unitNumber}</option>)}<option value="">Not for one unit</option></select></Field>
          )}
          <DocPicker value={pending} onChange={setPending} />
          <div className="row"><button className="cta" disabled={!pending.length || !!busy} onClick={upload}>{busy ?? `Upload ${pending.length || ''}`}</button></div>
        </div>
      )}
      <ErrorBox error={err ?? list.error} />
      <p className="muted"><small>Files are kept in the database (backed up every night). Opening one is recorded with your name.</small></p>
    </Modal>
  );
}

// ---------------------------------------------------------------- cars (their names show at the parking gate)
export function CarsModal({ tenant, role, onClose, onChanged }: { tenant: Tenant; role: string; onClose: () => void; onChanged: () => void }) {
  const list = useLoad(() => api<Vehicle[]>(`/parking/vehicles${qs({ tenantId: tenant.id })}`), [tenant.id]);
  const canEdit = roleIs(role, 'admin', 'manager');
  const [f, setF] = useState({ plate: '', carName: '', color: '', passUntil: '' });
  const [err, setErr] = useState<string | null>(null);
  async function add() {
    try {
      await api('/parking/vehicles', { method: 'POST', body: { tenantId: tenant.id, plate: f.plate, carName: f.carName || null, color: f.color || null, passUntil: f.passUntil || null } });
      setF({ plate: '', carName: '', color: '', passUntil: '' }); setErr(null); list.reload(); onChanged();
    } catch (e) { setErr((e as Error).message); }
  }
  async function remove(v: Vehicle) {
    if (!confirm(`Remove ${v.plate}? It will be a visitor car at the gate.`)) return;
    try { await api(`/parking/vehicles/${v.id}`, { method: 'DELETE' }); list.reload(); onChanged(); } catch (e) { setErr((e as Error).message); }
  }
  return (
    <Modal title={`Cars — ${tenant.fullName}`} onClose={onClose}>
      <p className="muted">At the gate these plates show <b>{tenant.fullName}</b> · unit {tenant.leases.map((l) => l.unitNumber).join(', ') || '—'} and park as customers.</p>
      {list.data?.length === 0 && <p className="muted">No cars yet.</p>}
      <ul className="doc-list">
        {list.data?.map((v) => (
          <li key={v.id}>
            <span className="doc-ico"><Icon name="car" /></span>
            <span className="grow"><b>{v.plate}</b> {v.carName ?? ''} {v.color ? `· ${v.color}` : ''}
              <small>{v.passUntil ? `Pass until ${ethLabel(v.passUntil)}` : 'Pass with no end date'} · {v.passValid ? 'valid' : 'expired'}</small></span>
            {canEdit && <button className="link danger" onClick={() => remove(v)}>Remove</button>}
          </li>
        ))}
      </ul>
      {canEdit && (
        <div className="inline-form">
          <h4>Add a car</h4>
          <div className="form-grid">
            <Field label="Plate*"><input value={f.plate} placeholder="AA-3-B12345" onChange={(e) => setF({ ...f, plate: e.target.value.toUpperCase() })} /></Field>
            <Field label="Car"><input value={f.carName} placeholder="Toyota Vitz" onChange={(e) => setF({ ...f, carName: e.target.value })} /></Field>
            <Field label="Colour"><input value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })} /></Field>
            <DateInput label="Pass until (optional)" value={f.passUntil} onChange={(v) => setF({ ...f, passUntil: v })} />
          </div>
          <div className="row"><button className="cta" disabled={f.plate.trim().length < 2} onClick={add}>Add car</button></div>
        </div>
      )}
      <ErrorBox error={err ?? list.error} />
    </Modal>
  );
}

// ---------------------------------------------------------------- items given to this tenant (keys, extinguisher, furniture …)
export function ItemsModal({ tenant, role, onClose }: { tenant: Tenant; role: string; onClose: () => void }) {
  const list = useLoad(() => api<Assignment[]>(`/item-assignments${qs({ tenantId: tenant.id })}`), [tenant.id]);
  const items = useLoad(() => api<Item[]>('/items'), []);
  const canEdit = roleIs(role, 'admin', 'manager', 'maintenance');
  const [f, setF] = useState({ itemId: '', quantity: '1', conditionOut: 'good', assignedOn: today(), note: '', unitId: '' });
  const [ret, setRet] = useState<{ id: number; conditionIn: string; returnQty: string; note: string; returnedOn: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function give() {
    try {
      await api(`/items/${f.itemId}/assign`, { method: 'POST', body: { tenantId: tenant.id, quantity: Number(f.quantity), conditionOut: f.conditionOut, assignedOn: f.assignedOn, note: f.note || null } });
      setF({ ...f, itemId: '', quantity: '1', note: '' }); setErr(null); list.reload(); items.reload();
    } catch (e) { setErr((e as Error).message); }
  }
  async function giveBack() {
    if (!ret) return;
    try {
      await api(`/item-assignments/${ret.id}/return`, { method: 'POST', body: { returnedOn: ret.returnedOn, conditionIn: ret.conditionIn, returnQty: Number(ret.returnQty), note: ret.note || null } });
      setRet(null); setErr(null); list.reload(); items.reload();
    } catch (e) { setErr((e as Error).message); }
  }
  return (
    <Modal title={`Items — ${tenant.fullName}`} onClose={onClose}>
      {list.data?.length === 0 && <p className="muted">Nothing given to this tenant.</p>}
      <ul className="doc-list">
        {list.data?.map((a) => (
          <li key={a.id}>
            <span className="doc-ico"><Icon name="box" /></span>
            <span className="grow"><b>{a.quantity} × {a.itemName}</b>{a.itemCode ? ` · ${a.itemCode}` : ''}
              <small>Given {ethLabel(a.assignedOn)} ({a.conditionOut}){a.returnedOn ? ` · returned ${ethLabel(a.returnedOn)}: ${a.returnQty} back, ${a.conditionIn}` : ''}</small></span>
            {!a.returnedOn && canEdit && <button className="quiet" onClick={() => setRet({ id: a.id, conditionIn: 'good', returnQty: String(a.quantity), note: '', returnedOn: today() })}>Return</button>}
          </li>
        ))}
      </ul>
      {ret && (
        <div className="inline-form">
          <h4>Take it back</h4>
          <div className="form-grid">
            <DateInput label="Returned on" value={ret.returnedOn} onChange={(v) => setRet({ ...ret, returnedOn: v })} />
            <Field label="How many came back"><input type="number" min={0} value={ret.returnQty} onChange={(e) => setRet({ ...ret, returnQty: e.target.value })} /></Field>
            <Field label="Condition"><select value={ret.conditionIn} onChange={(e) => setRet({ ...ret, conditionIn: e.target.value })}>
              {['good', 'fair', 'poor', 'damaged', 'missing'].map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Note"><input value={ret.note} onChange={(e) => setRet({ ...ret, note: e.target.value })} /></Field>
          </div>
          <div className="row"><button className="secondary" onClick={() => setRet(null)}>Cancel</button><button className="cta" onClick={giveBack}>Save return</button></div>
        </div>
      )}
      {canEdit && (
        <div className="inline-form">
          <h4>Give an item</h4>
          <div className="form-grid">
            <Field label="Item*"><select value={f.itemId} onChange={(e) => setF({ ...f, itemId: e.target.value })}>
              <option value="">Choose…</option>
              {items.data?.filter((i) => i.available > 0).map((i) => <option key={i.id} value={i.id}>{i.name}{i.code ? ` (${i.code})` : ''} — {i.available} free</option>)}
            </select></Field>
            <Field label="How many"><input type="number" min={1} value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} /></Field>
            <Field label="Condition"><select value={f.conditionOut} onChange={(e) => setF({ ...f, conditionOut: e.target.value })}>
              {['new', 'good', 'fair', 'poor'].map((c) => <option key={c}>{c}</option>)}</select></Field>
            <DateInput label="Given on" value={f.assignedOn} onChange={(v) => setF({ ...f, assignedOn: v })} />
          </div>
          <Field label="Note"><input value={f.note} placeholder="e.g. 2 keys for the back door" onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
          <div className="row"><button className="cta" disabled={!f.itemId} onClick={give}>Give</button><small className="muted">New items are added under Assets.</small></div>
        </div>
      )}
      <ErrorBox error={err ?? list.error} />
    </Modal>
  );
}

// ---------------------------------------------------------------- charges (prepaid meter top-ups and other one-off charges)
export function ChargesModal({ tenant, role, onClose, onChanged }: { tenant: Tenant; role: string; onClose: () => void; onChanged: () => void }) {
  const list = useLoad(() => api<Charge[]>(`/charges${qs({ tenantId: tenant.id })}`), [tenant.id]);
  const canEdit = roleIs(role, 'admin', 'manager', 'accountant', 'collector');
  const [f, setF] = useState({ leaseId: String(tenant.leases[0]?.leaseId ?? ''), kind: 'meter_topup', amount: '', meterNo: '', kwh: '', token: '', chargedOn: today(), description: '' });
  const [pay, setPay] = useState<{ id: number; method: string; transactionId: string; paidOn: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function add() {
    try {
      await api('/charges', { method: 'POST', body: { leaseId: Number(f.leaseId), kind: f.kind, amount: Number(f.amount), meterNo: f.meterNo || null,
        kwh: f.kwh ? Number(f.kwh) : null, token: f.token || null, chargedOn: f.chargedOn, description: f.description || null } });
      setF({ ...f, amount: '', kwh: '', token: '', description: '' }); setErr(null); list.reload(); onChanged();
    } catch (e) { setErr((e as Error).message); }
  }
  async function paid() {
    if (!pay) return;
    try {
      await api(`/charges/${pay.id}/pay`, { method: 'POST', body: { paidOn: pay.paidOn, method: pay.method, transactionId: pay.transactionId || null } });
      setPay(null); setErr(null); list.reload(); onChanged();
    } catch (e) { setErr((e as Error).message); }
  }
  const owed = (list.data ?? []).filter((c) => !c.paidOn).reduce((a, c) => a + c.amount, 0);
  return (
    <Modal title={`Charges — ${tenant.fullName}`} onClose={onClose}>
      <p className="muted">Money the office paid for this tenant — mostly prepaid electricity meter top-ups — to be paid back. Still owed: <b>{etb(owed)}</b></p>
      <ul className="doc-list">
        {list.data?.map((c) => (
          <li key={c.id}>
            <span className="doc-ico"><Icon name={c.kind === 'meter_topup' ? 'bolt' : 'bill'} /></span>
            <span className="grow"><b>{etb(c.amount)}</b> · {CHARGE_KINDS.find((k) => k.key === c.kind)?.label ?? c.kind} · unit {c.unitNumber}
              <small>{ethLabel(c.chargedOn)}{c.meterNo ? ` · meter ${c.meterNo}` : ''}{c.kwh ? ` · ${c.kwh} kWh` : ''}{c.token ? ` · token ${c.token}` : ''}
                {c.paidOn ? ` · paid ${ethLabel(c.paidOn)} (${c.method?.replace(/_/g, ' ')})` : ''}</small></span>
            {c.paidOn ? <span className="tag ok">paid</span> : canEdit ? <button className="quiet" onClick={() => setPay({ id: c.id, method: 'cash', transactionId: '', paidOn: today() })}>Paid back</button> : <span className="tag bad">owed</span>}
          </li>
        ))}
      </ul>
      {pay && (
        <div className="inline-form">
          <h4>Paid back</h4>
          <div className="form-grid">
            <DateInput label="Paid on" value={pay.paidOn} onChange={(v) => setPay({ ...pay, paidOn: v })} />
            <Field label="Method"><select value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>
              {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m.replace(/_/g, ' ')}</option>)}</select></Field>
            <Field label={pay.method === 'cash' ? 'Transaction ID' : 'Transaction ID*'}><input value={pay.transactionId} onChange={(e) => setPay({ ...pay, transactionId: e.target.value })} /></Field>
          </div>
          <div className="row"><button className="secondary" onClick={() => setPay(null)}>Cancel</button><button className="cta" onClick={paid}>Save</button></div>
        </div>
      )}
      {canEdit && tenant.leases.length > 0 && (
        <div className="inline-form">
          <h4>New charge</h4>
          <div className="form-grid">
            {tenant.leases.length > 1 && <Field label="Unit"><select value={f.leaseId} onChange={(e) => setF({ ...f, leaseId: e.target.value })}>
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
          <div className="row"><button className="cta" disabled={!f.amount || !f.leaseId} onClick={add}>Add charge</button></div>
        </div>
      )}
      <ErrorBox error={err ?? list.error} />
    </Modal>
  );
}
