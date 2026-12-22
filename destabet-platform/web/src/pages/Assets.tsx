// Assets (old menu "Asset"; reports "Item Assignment", "Return", "Maintenance"):
// the item list, what is given to whom and what came back, and repairs.
import { useState } from 'react';
import { Icon } from '../icons';
import { api, qs } from '../lib/api';
import { etb, ethLabel, today } from '../lib/format';
import { roleIs, type Assignment, type Item, type Tenant, type Unit } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { CardTable, DateInput, ErrorBox, Field, Menu, Modal, Tabs } from '../ui';
import type { Supplier } from './MoneyOut';
import { label, PAID_FROM, useAction } from './shared';

type Tab = 'items' | 'out' | 'repairs';
interface Ticket {
  id: number; title: string; description: string | null; priority: 'low' | 'normal' | 'high' | 'urgent'; status: 'open' | 'in_progress' | 'done' | 'cancelled';
  assignedTo: string | null; reportedOn: string; doneOn: string | null; cost: number | null; blocksUnit: boolean; area: string | null; unitId: string | null;
  unitNumber: string | null; tenantName: string | null; itemName: string | null; expenseId: number | null; chargeId: number | null; daysOpen: number;
}
const PRIORITY_TAG: Record<string, string> = { urgent: 'bad', high: 'warn', normal: 'info', low: '' };
const STATUS_TAG: Record<string, string> = { open: 'warn', in_progress: 'info', done: 'ok', cancelled: '' };

export function Assets({ role }: { role: string }) {
  const [tab, setTab] = useState<Tab>('items');
  return (
    <section>
      <div className="page-head"><h2>Assets</h2><p>{tab === 'items' ? 'Things the building owns: furniture, tools, fire extinguishers, keys …'
        : tab === 'out' ? 'What is given to tenants or staff, and what came back.' : 'Problems reported and repairs done.'}</p></div>
      <Tabs tabs={[['items', 'Items'], ['out', 'Given out & returns'], ['repairs', 'Repairs']]} value={tab} onChange={setTab} />
      {tab === 'items' && <Items role={role} />}
      {tab === 'out' && <GivenOut role={role} />}
      {tab === 'repairs' && <Repairs role={role} />}
    </section>
  );
}

// ---------------------------------------------------------------- items
type ItemDraft = { id?: number; name: string; code: string; category: string; quantity: string; cost: string; condition: string; problem: string;
  notes: string; unitId: string; purchasedOn: string; supplierId: string };
const blankItem = (): ItemDraft => ({ name: '', code: '', category: '', quantity: '1', cost: '', condition: 'good', problem: '', notes: '', unitId: '', purchasedOn: '', supplierId: '' });

function Items({ role }: { role: string }) {
  const [search, setSearch] = useState('');
  const list = useLoad(() => api<Item[]>(`/items${qs({ search: search.trim() || undefined })}`), [search]);
  const canEdit = roleIs(role, 'admin', 'manager', 'maintenance');
  const [d, setD] = useState<ItemDraft | null>(null);
  const [give, setGive] = useState<Item | null>(null);
  const a = useAction();
  const remove = (i: Item) => confirm(`Remove ${i.name} from the item list?`) && a.run(() => api(`/items/${i.id}`, { method: 'DELETE' }), list.reload);
  return (
    <>
      <div className="toolbar">
        {canEdit && <button className="cta ico" onClick={() => setD(blankItem())}><Icon name="plus" size={16} />Add item</button>}
        <input type="search" placeholder="Search name or tag…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <small className="muted">Bought items can be added from Money out → Purchases.</small>
      </div>
      <ErrorBox error={a.err ?? list.error} />
      {list.data?.length === 0 ? <div className="empty">{search ? 'Nothing matches.' : 'No items yet.'}</div> : (
        <CardTable>
          <thead><tr><th>Item</th><th className="num">Have</th><th className="num">Given out</th><th className="num">Free</th><th>Condition</th><th>Kept at</th><th>Actions</th></tr></thead>
          <tbody>{list.data?.map((i) => (
            <tr key={i.id}>
              <td><b>{i.name}</b>{i.code && <span className="chips"><span className="mini">{i.code}</span></span>}<small className="muted">{i.category ? ` · ${i.category}` : ''}</small></td>
              <td className="num">{i.quantity}</td>
              <td className="num">{i.out || '—'}</td>
              <td className="num"><b>{i.available}</b></td>
              <td><span className={`tag ${i.condition === 'broken' || i.condition === 'poor' ? 'bad' : i.condition === 'fair' ? 'warn' : 'ok'}`}>{i.condition ?? '—'}</span>
                {i.problem && <small className="muted"> · {i.problem}</small>}</td>
              <td>{i.unitNumber ? `Unit ${i.unitNumber}` : 'Store'}</td>
              <td className="actions">
                {canEdit && i.available > 0 && <button onClick={() => setGive(i)}>Give</button>}
                {canEdit && <Menu>
                  <button onClick={() => setD({ id: i.id, name: i.name, code: i.code ?? '', category: i.category ?? '', quantity: String(i.quantity), cost: i.cost === null ? '' : String(i.cost),
                    condition: i.condition ?? 'good', problem: i.problem ?? '', notes: i.notes ?? '', unitId: '', purchasedOn: i.purchasedOn ?? '', supplierId: '' })}>Edit</button>
                  <button className="danger" onClick={() => remove(i)}>Remove…</button>
                </Menu>}
              </td>
            </tr>
          ))}</tbody>
        </CardTable>
      )}
      {d && <ItemModal draft={d} onClose={() => setD(null)} onSaved={() => { setD(null); list.reload(); }} />}
      {give && <GiveModal item={give} onClose={() => setGive(null)} onSaved={() => { setGive(null); list.reload(); }} />}
    </>
  );
}

function ItemModal({ draft, onClose, onSaved }: { draft: ItemDraft; onClose: () => void; onSaved: () => void }) {
  const [d, setD] = useState(draft);
  const units = useLoad(() => api<Unit[]>('/units'), []);
  const suppliers = useLoad(() => api<Supplier[]>('/suppliers'), []);
  const a = useAction();
  const body = {
    name: d.name, code: d.code || null, category: d.category || null, quantity: Number(d.quantity || 0), cost: d.cost === '' ? null : Number(d.cost),
    condition: d.condition, problem: d.problem || null, notes: d.notes || null,
    ...(d.id ? {} : { unitId: d.unitId || null, purchasedOn: d.purchasedOn || null, supplierId: d.supplierId ? Number(d.supplierId) : null }),
  };
  const save = () => a.run(() => (d.id ? api(`/items/${d.id}`, { method: 'PATCH', body }) : api('/items', { method: 'POST', body })), onSaved);
  return (
    <Modal title={d.id ? `Edit — ${draft.name}` : 'Add item'} onClose={onClose}>
      <Field label="Name*"><input autoFocus value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
      <div className="form-grid">
        <Field label="Tag / code" hint="written on it, e.g. FE-01"><input value={d.code} onChange={(e) => setD({ ...d, code: e.target.value })} /></Field>
        <Field label="Kind"><input value={d.category} list="item-kinds" placeholder="furniture, tool, key …" onChange={(e) => setD({ ...d, category: e.target.value })} /></Field>
        <Field label="How many"><input type="number" min={0} value={d.quantity} onChange={(e) => setD({ ...d, quantity: e.target.value })} /></Field>
        <Field label="Cost each (ETB)"><input type="number" min={0} step="0.01" value={d.cost} onChange={(e) => setD({ ...d, cost: e.target.value })} /></Field>
        <Field label="Condition"><select value={d.condition} onChange={(e) => setD({ ...d, condition: e.target.value })}>
          {['new', 'good', 'fair', 'poor', 'broken'].map((c) => <option key={c}>{c}</option>)}</select></Field>
        {!d.id && <>
          <Field label="Kept at"><select value={d.unitId} onChange={(e) => setD({ ...d, unitId: e.target.value })}>
            <option value="">Store / office</option>{units.data?.map((u) => <option key={u.id} value={u.id}>Unit {u.unitNumber}</option>)}</select></Field>
          <DateInput label="Bought on" value={d.purchasedOn} onChange={(v) => setD({ ...d, purchasedOn: v })} />
          <Field label="Supplier"><select value={d.supplierId} onChange={(e) => setD({ ...d, supplierId: e.target.value })}>
            <option value="">—</option>{suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        </>}
      </div>
      <datalist id="item-kinds">{['furniture', 'equipment', 'tool', 'key', 'safety', 'electrical', 'cleaning', 'office'].map((k) => <option key={k} value={k} />)}</datalist>
      {(d.condition === 'poor' || d.condition === 'broken') && <Field label="What is wrong"><input value={d.problem} onChange={(e) => setD({ ...d, problem: e.target.value })} /></Field>}
      <Field label="Notes"><input value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} /></Field>
      <ErrorBox error={a.err} />
      <div className="row"><button className="secondary" onClick={onClose}>Cancel</button><button className="cta" disabled={a.busy || !d.name.trim()} onClick={save}>Save</button></div>
    </Modal>
  );
}

function GiveModal({ item, onClose, onSaved }: { item: Item; onClose: () => void; onSaved: () => void }) {
  const tenants = useLoad(() => api<Tenant[]>('/tenants'), []);
  const units = useLoad(() => api<Unit[]>('/units'), []);
  const [to, setTo] = useState<'tenant' | 'unit' | 'staff'>('tenant');
  const [f, setF] = useState({ tenantId: '', unitId: '', staffName: '', quantity: '1', conditionOut: item.condition === 'new' ? 'new' : 'good', assignedOn: today(), note: '' });
  const a = useAction();
  const ready = to === 'tenant' ? !!f.tenantId : to === 'unit' ? !!f.unitId : !!f.staffName.trim();
  const save = () => a.run(() => api(`/items/${item.id}/assign`, { method: 'POST', body: {
    quantity: Number(f.quantity), assignedOn: f.assignedOn, conditionOut: f.conditionOut, note: f.note || null,
    tenantId: to === 'tenant' ? Number(f.tenantId) : null, unitId: to === 'unit' ? f.unitId : null, staffName: to === 'staff' ? f.staffName : null } }), onSaved);
  return (
    <Modal title={`Give — ${item.name}${item.code ? ` (${item.code})` : ''}`} onClose={onClose}>
      <p className="muted">{item.available} free of {item.quantity}.</p>
      <div className="segmented" role="radiogroup" aria-label="Give to">
        {([['tenant', 'A tenant'], ['unit', 'A unit'], ['staff', 'Staff member']] as const).map(([k, l]) =>
          <button key={k} role="radio" aria-checked={to === k} className={to === k ? 'on' : ''} onClick={() => setTo(k)}>{l}</button>)}
      </div>
      <div className="form-grid">
        {to === 'tenant' && <Field label="Tenant*"><select value={f.tenantId} onChange={(e) => setF({ ...f, tenantId: e.target.value })}>
          <option value="">Choose…</option>{tenants.data?.filter((t) => t.status === 'active').map((t) => <option key={t.id} value={t.id}>{t.fullName}{t.leases.length ? ` · ${t.leases.map((l) => l.unitNumber).join(', ')}` : ''}</option>)}</select></Field>}
        {to === 'unit' && <Field label="Unit*"><select value={f.unitId} onChange={(e) => setF({ ...f, unitId: e.target.value })}>
          <option value="">Choose…</option>{units.data?.map((u) => <option key={u.id} value={u.id}>Unit {u.unitNumber}{u.tenantName ? ` · ${u.tenantName}` : ''}</option>)}</select></Field>}
        {to === 'staff' && <Field label="Name*"><input value={f.staffName} onChange={(e) => setF({ ...f, staffName: e.target.value })} /></Field>}
        <Field label="How many"><input type="number" min={1} max={item.available} value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} /></Field>
        <Field label="Condition"><select value={f.conditionOut} onChange={(e) => setF({ ...f, conditionOut: e.target.value })}>
          {['new', 'good', 'fair', 'poor'].map((c) => <option key={c}>{c}</option>)}</select></Field>
        <DateInput label="Given on" value={f.assignedOn} onChange={(v) => setF({ ...f, assignedOn: v })} />
      </div>
      <Field label="Note"><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      <ErrorBox error={a.err} />
      <div className="row"><button className="secondary" onClick={onClose}>Cancel</button><button className="cta" disabled={a.busy || !ready || !Number(f.quantity)} onClick={save}>Give</button></div>
    </Modal>
  );
}

// ---------------------------------------------------------------- given out and returns
function GivenOut({ role }: { role: string }) {
  const [open, setOpen] = useState<'1' | 'all'>('1');
  const list = useLoad(() => api<Assignment[]>(`/item-assignments${qs({ open: open === '1' ? '1' : undefined })}`), [open]);
  const canEdit = roleIs(role, 'admin', 'manager', 'maintenance');
  const [ret, setRet] = useState<Assignment | null>(null);
  return (
    <>
      <div className="toolbar"><select value={open} onChange={(e) => setOpen(e.target.value as typeof open)} aria-label="Show">
        <option value="1">Still out</option><option value="all">All, with returns</option></select></div>
      <ErrorBox error={list.error} />
      {list.data?.length === 0 ? <div className="empty">{open === '1' ? 'Nothing is out right now.' : 'Nothing given out yet.'}</div> : (
        <CardTable>
          <thead><tr><th>Item</th><th>Given to</th><th>Given</th><th>Came back</th><th>Actions</th></tr></thead>
          <tbody>{list.data?.map((x) => (
            <tr key={x.id}>
              <td><b>{x.quantity} × {x.itemName}</b>{x.itemCode && <span className="chips"><span className="mini">{x.itemCode}</span></span>}</td>
              <td>{x.tenantName ?? x.staffName ?? '—'}{x.unitNumber && <> <span className="unit-pill">{x.unitNumber}</span></>}{x.staffName && x.tenantName ? ` · ${x.staffName}` : ''}</td>
              <td>{ethLabel(x.assignedOn)}<small className="muted"> · {x.conditionOut}</small></td>
              <td>{x.returnedOn
                ? <span className={`tag ${x.conditionIn === 'missing' || x.conditionIn === 'damaged' || (x.returnQty ?? 0) < x.quantity ? 'bad' : 'ok'}`}>
                    {ethLabel(x.returnedOn)} · {x.returnQty} of {x.quantity} · {x.conditionIn}</span>
                : <span className="tag warn">still out</span>}</td>
              <td className="actions">{!x.returnedOn && canEdit && <button onClick={() => setRet(x)}>Take back</button>}</td>
            </tr>
          ))}</tbody>
        </CardTable>
      )}
      {ret && <ReturnModal a={ret} onClose={() => setRet(null)} onSaved={() => { setRet(null); list.reload(); }} />}
    </>
  );
}

function ReturnModal({ a: x, onClose, onSaved }: { a: Assignment; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ returnedOn: today(), conditionIn: 'good', returnQty: String(x.quantity), note: '' });
  const a = useAction();
  const lost = f.conditionIn === 'missing' ? x.quantity : x.quantity - Number(f.returnQty || 0);
  return (
    <Modal title={`Take back — ${x.quantity} × ${x.itemName}`} onClose={onClose}>
      <p className="muted">Given to {x.tenantName ?? x.staffName ?? `unit ${x.unitNumber}`} on {ethLabel(x.assignedOn)} ({x.conditionOut}).</p>
      <div className="form-grid">
        <DateInput label="Returned on" value={f.returnedOn} onChange={(v) => setF({ ...f, returnedOn: v })} />
        <Field label="Condition"><select value={f.conditionIn} onChange={(e) => setF({ ...f, conditionIn: e.target.value })}>
          {['good', 'fair', 'poor', 'damaged', 'missing'].map((c) => <option key={c}>{c}</option>)}</select></Field>
        {f.conditionIn !== 'missing' && <Field label="How many came back"><input type="number" min={0} max={x.quantity} value={f.returnQty} onChange={(e) => setF({ ...f, returnQty: e.target.value })} /></Field>}
      </div>
      {lost > 0 && <p className="warn-line">{lost} did not come back: they leave the item count.</p>}
      <Field label="Note"><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      <ErrorBox error={a.err} />
      <div className="row"><button className="secondary" onClick={onClose}>Cancel</button>
        <button className="cta" disabled={a.busy} onClick={() => a.run(() => api(`/item-assignments/${x.id}/return`, { method: 'POST', body: {
          returnedOn: f.returnedOn, conditionIn: f.conditionIn, returnQty: f.conditionIn === 'missing' ? 0 : Number(f.returnQty || 0), note: f.note || null } }), onSaved)}>Save</button></div>
    </Modal>
  );
}

// ---------------------------------------------------------------- repairs (maintenance)
function Repairs({ role }: { role: string }) {
  const [status, setStatus] = useState('active');
  const list = useLoad(() => api<Ticket[]>(`/maintenance${qs({ status: status === 'all' ? undefined : status })}`), [status]);
  const canEdit = roleIs(role, 'admin', 'manager', 'maintenance');
  const [report, setReport] = useState(false);
  const [done, setDone] = useState<Ticket | null>(null);
  const a = useAction();
  const patch = (t: Ticket, body: object) => a.run(() => api(`/maintenance/${t.id}`, { method: 'PATCH', body }), list.reload);
  return (
    <>
      <div className="toolbar">
        <button className="cta ico" onClick={() => setReport(true)}><Icon name="wrench" size={16} />Report a problem</button>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Show">
          <option value="active">Open and in progress</option><option value="done">Done</option><option value="cancelled">Cancelled</option><option value="all">All</option></select>
      </div>
      <ErrorBox error={a.err ?? list.error} />
      {list.data?.length === 0 ? <div className="empty">{status === 'active' ? 'No open problems.' : 'Nothing here.'}</div> : (
        <CardTable>
          <thead><tr><th>Problem</th><th>Where</th><th>Priority</th><th>Status</th><th>Reported</th><th>Who fixes</th><th className="num">Cost</th><th>Actions</th></tr></thead>
          <tbody>{list.data?.map((t) => (
            <tr key={t.id}>
              <td><b>{t.title}</b>{t.description && <small className="muted pre"> · {t.description}</small>}</td>
              <td>{t.unitNumber ? <span className="unit-pill">{t.unitNumber}</span> : t.area}{t.tenantName && <small className="muted"> · {t.tenantName}</small>}
                {t.blocksUnit && t.status !== 'done' && t.status !== 'cancelled' && <span className="chips"><span className="mini">closed for repair</span></span>}</td>
              <td><span className={`tag ${PRIORITY_TAG[t.priority]}`}>{t.priority}</span></td>
              <td><span className={`tag ${STATUS_TAG[t.status]}`}>{label(t.status)}</span></td>
              <td>{ethLabel(t.reportedOn)}<small className="muted"> · {t.status === 'done' ? `fixed in ${t.daysOpen} d` : `${t.daysOpen} d open`}</small></td>
              <td>{t.assignedTo ?? '—'}</td>
              <td className="num">{t.cost !== null ? etb(t.cost) : '—'}{t.chargeId && <small className="muted"><br />tenant pays</small>}</td>
              <td className="actions">{canEdit && (t.status === 'open' || t.status === 'in_progress') && <>
                {t.status === 'open' && <button onClick={() => { const who = prompt('Who will fix it?', t.assignedTo ?? ''); if (who !== null) patch(t, { status: 'in_progress', assignedTo: who.trim() || null }); }}>Start</button>}
                <button className="cta" onClick={() => setDone(t)}>Done</button>
                <Menu>
                  {(['urgent', 'high', 'normal', 'low'] as const).filter((p) => p !== t.priority).map((p) => <button key={p} onClick={() => patch(t, { priority: p })}>Priority: {p}</button>)}
                  <button className="danger" onClick={() => confirm(`Cancel "${t.title}"?`) && patch(t, { status: 'cancelled' })}>Cancel ticket</button>
                </Menu></>}</td>
            </tr>
          ))}</tbody>
        </CardTable>
      )}
      {report && <ReportProblem onClose={() => setReport(false)} onSaved={() => { setReport(false); list.reload(); }} />}
      {done && <DoneModal t={done} onClose={() => setDone(null)} onSaved={() => { setDone(null); list.reload(); }} />}
    </>
  );
}

function ReportProblem({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const units = useLoad(() => api<Unit[]>('/units'), []);
  const [f, setF] = useState({ title: '', description: '', where: 'unit' as 'unit' | 'area', unitId: '', area: '', priority: 'normal', blocksUnit: false, assignedTo: '' });
  const a = useAction();
  const unit = units.data?.find((u) => u.id === f.unitId);
  const save = () => a.run(() => api('/maintenance', { method: 'POST', body: {
    title: f.title, description: f.description || null, priority: f.priority, assignedTo: f.assignedTo || null,
    unitId: f.where === 'unit' ? f.unitId || null : null, area: f.where === 'area' ? f.area || null : null,
    tenantId: f.where === 'unit' ? unit?.tenantId ?? null : null, blocksUnit: f.where === 'unit' && f.blocksUnit } }), onSaved);
  return (
    <Modal title="Report a problem" onClose={onClose}>
      <Field label="What is wrong*"><input autoFocus value={f.title} placeholder="e.g. water leak from the ceiling" onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
      <div className="segmented" role="radiogroup" aria-label="Where">
        <button role="radio" aria-checked={f.where === 'unit'} className={f.where === 'unit' ? 'on' : ''} onClick={() => setF({ ...f, where: 'unit' })}>In a unit</button>
        <button role="radio" aria-checked={f.where === 'area'} className={f.where === 'area' ? 'on' : ''} onClick={() => setF({ ...f, where: 'area' })}>Shared area</button>
      </div>
      <div className="form-grid">
        {f.where === 'unit'
          ? <Field label="Unit*"><select value={f.unitId} onChange={(e) => setF({ ...f, unitId: e.target.value })}>
              <option value="">Choose…</option>{units.data?.map((u) => <option key={u.id} value={u.id}>Unit {u.unitNumber}{u.tenantName ? ` · ${u.tenantName}` : ''}</option>)}</select></Field>
          : <Field label="Area*"><input value={f.area} list="areas" placeholder="lift, stairs, parking, toilet 2F …" onChange={(e) => setF({ ...f, area: e.target.value })} /></Field>}
        <Field label="Priority"><select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>
          {['urgent', 'high', 'normal', 'low'].map((p) => <option key={p}>{p}</option>)}</select></Field>
        <Field label="Who fixes it"><input value={f.assignedTo} placeholder="optional" onChange={(e) => setF({ ...f, assignedTo: e.target.value })} /></Field>
      </div>
      <datalist id="areas">{['Lift', 'Stairs', 'Parking', 'Toilet', 'Generator', 'Water tank', 'Roof', 'Entrance', 'Corridor'].map((x) => <option key={x} value={x} />)}</datalist>
      {f.where === 'unit' && f.unitId && <label className="check"><input type="checkbox" checked={f.blocksUnit} onChange={(e) => setF({ ...f, blocksUnit: e.target.checked })} />
        The unit cannot be used until it is fixed (shows “under maintenance”)</label>}
      <Field label="Details"><textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      <ErrorBox error={a.err} />
      <div className="row"><button className="secondary" onClick={onClose}>Cancel</button>
        <button className="cta" disabled={a.busy || !f.title.trim() || (f.where === 'unit' ? !f.unitId : !f.area.trim())} onClick={save}>Send</button></div>
    </Modal>
  );
}

function DoneModal({ t, onClose, onSaved }: { t: Ticket; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ doneOn: today(), cost: t.cost === null ? '' : String(t.cost), paidFrom: 'cash', tenantPays: false, note: '' });
  const a = useAction();
  const cost = Number(f.cost || 0);
  return (
    <Modal title={`Done — ${t.title}`} onClose={onClose}>
      <div className="form-grid">
        <DateInput label="Fixed on" value={f.doneOn} onChange={(v) => setF({ ...f, doneOn: v })} />
        <Field label="Cost (ETB)" hint="0 or empty if free"><input type="number" min={0} step="0.01" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} /></Field>
        {cost > 0 && <Field label="Paid from"><select value={f.paidFrom} onChange={(e) => setF({ ...f, paidFrom: e.target.value })}>
          {PAID_FROM.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>}
      </div>
      {cost > 0 && <p className="muted">Saving books an expense “Repair: {t.title}” of {etb(cost)} under Money out.</p>}
      {cost > 0 && (t.unitNumber || t.tenantName) && <label className="check"><input type="checkbox" checked={f.tenantPays} onChange={(e) => setF({ ...f, tenantPays: e.target.checked })} />
        The tenant pays this back (adds a charge to {t.tenantName ?? `unit ${t.unitNumber}`})</label>}
      <Field label="Note"><input value={f.note} placeholder="what was done" onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      <ErrorBox error={a.err} />
      <div className="row"><button className="secondary" onClick={onClose}>Cancel</button>
        <button className="cta" disabled={a.busy} onClick={() => a.run(() => api(`/maintenance/${t.id}`, { method: 'PATCH', body: {
          status: 'done', doneOn: f.doneOn, cost: f.cost === '' ? null : cost, paidFrom: f.paidFrom, tenantPays: f.tenantPays, ...(f.note ? { note: f.note } : {}) } }), onSaved)}>Mark done</button></div>
    </Modal>
  );
}
