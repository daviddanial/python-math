// Money out (old reports "Expense", "Petty Cash", "Purchase"): what the building spends, the petty cash box, things bought, suppliers.
import { useState } from 'react';
import { Icon } from '../icons';
import { api, qs } from '../lib/api';
import { etb, ethLabel, today } from '../lib/format';
import { roleIs } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { CardTable, DateInput, ErrorBox, Field, Menu, Modal, Tabs } from '../ui';
import { label, MethodSelect, monthStart, PAID_FROM, RangeBar, sum, useAction, vatIn, VoidModal } from './shared';

type Tab = 'expenses' | 'petty' | 'purchases' | 'suppliers';
export const EXPENSE_CATEGORIES: [string, string][] = [
  ['cleaning', 'Cleaning'], ['security', 'Security / guards'], ['repairs', 'Repairs'], ['utilities', 'Utilities'], ['salaries', 'Salaries'],
  ['fuel', 'Generator fuel'], ['supplies', 'Supplies'], ['fees_taxes', 'Fees & taxes'], ['transport', 'Transport'], ['other', 'Other'],
];
const PURCHASE_CATEGORIES: [string, string][] = [
  ['furniture', 'Furniture'], ['equipment', 'Equipment'], ['electrical', 'Electrical'], ['plumbing', 'Plumbing'], ['cleaning', 'Cleaning'],
  ['office', 'Office'], ['safety', 'Safety / fire'], ['supplies', 'Supplies'], ['other', 'Other'],
];
const catLabel = (list: [string, string][], k: string) => list.find(([c]) => c === k)?.[1] ?? label(k);
const fromLabel = (k: string) => PAID_FROM.find(([p]) => p === k)?.[1] ?? label(k);

interface Expense { id: number; spentOn: string; category: string; description: string; amount: number; vat: number; paidFrom: string; method: string | null;
  reference: string | null; supplier: string | null; unitNumber: string | null; maintenanceId: number | null; createdBy: string | null }
interface Purchase { id: number; purchasedOn: string; supplier: string | null; itemName: string; category: string; quantity: number; unitPrice: number; vat: number;
  total: number; paidFrom: string; method: string | null; reference: string | null; itemId: number | null; note: string | null }
interface Petty { from: string; to: string; opening: number; totalIn: number; totalOut: number; closing: number;
  entries: { id: number; on: string; kind: 'top_up' | 'expense' | 'purchase'; description: string; reference: string | null; in: number; out: number; balance: number }[] }
export interface Supplier { id: number; name: string; phone: string | null; tin: string | null; notes: string | null }

export function MoneyOut({ role }: { role: string }) {
  const [tab, setTab] = useState<Tab>('expenses');
  return (
    <section>
      <div className="page-head"><h2>Money out</h2><p>Every birr the building spends, with the receipt reference.</p></div>
      <Tabs tabs={[['expenses', 'Expenses'], ['petty', 'Petty cash'], ['purchases', 'Purchases'], ['suppliers', 'Suppliers']]} value={tab} onChange={setTab} />
      {tab === 'expenses' && <Expenses role={role} />}
      {tab === 'petty' && <PettyCash role={role} />}
      {tab === 'purchases' && <Purchases role={role} />}
      {tab === 'suppliers' && <Suppliers role={role} />}
    </section>
  );
}

// ---------------------------------------------------------------- expenses
function Expenses({ role }: { role: string }) {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [category, setCategory] = useState('');
  const [paidFrom, setPaidFrom] = useState('');
  const list = useLoad(() => api<Expense[]>(`/expenses${qs({ from, to, category: category || undefined, paidFrom: paidFrom || undefined })}`), [from, to, category, paidFrom]);
  const canAdd = roleIs(role, 'admin', 'manager', 'accountant');
  const canVoid = roleIs(role, 'admin', 'manager');
  const [add, setAdd] = useState(false);
  const [cancel, setCancel] = useState<Expense | null>(null);
  const rows = list.data ?? [];
  return (
    <>
      <RangeBar from={from} to={to} setFrom={setFrom} setTo={setTo}>
        <Field label="Kind"><select value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All kinds</option>{EXPENSE_CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Paid from"><select value={paidFrom} onChange={(e) => setPaidFrom(e.target.value)}>
          <option value="">Anywhere</option>{PAID_FROM.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      </RangeBar>
      <div className="toolbar">
        {canAdd && <button className="cta ico" onClick={() => setAdd(true)}><Icon name="plus" size={16} />Add expense</button>}
        {rows.length > 0 && <span className="muted">{rows.length} entries · <b>{etb(sum(rows, (e) => e.amount))}</b> (VAT {etb(sum(rows, (e) => e.vat))})</span>}
      </div>
      <ErrorBox error={list.error} />
      {list.data && rows.length === 0 ? <div className="empty">No expenses in these dates.</div> : (
        <CardTable>
          <thead><tr><th>What</th><th>Date</th><th>Kind</th><th className="num">Amount</th><th className="num">VAT</th><th>Paid from</th><th>Actions</th></tr></thead>
          <tbody>{rows.map((e) => (
            <tr key={e.id}>
              <td><b>{e.description}</b><small className="muted">{e.supplier ? ` · ${e.supplier}` : ''}{e.unitNumber ? ` · unit ${e.unitNumber}` : ''}{e.maintenanceId ? ` · repair #${e.maintenanceId}` : ''}</small></td>
              <td>{ethLabel(e.spentOn)}</td>
              <td>{catLabel(EXPENSE_CATEGORIES, e.category)}</td>
              <td className="num">{etb(e.amount)}</td>
              <td className="num">{e.vat ? etb(e.vat) : '—'}</td>
              <td>{fromLabel(e.paidFrom)}<small className="muted">{e.reference ? ` · ${e.reference}` : ''}</small></td>
              <td className="actions">{canVoid && <Menu><button className="danger" onClick={() => setCancel(e)}>Cancel entry…</button></Menu>}</td>
            </tr>
          ))}</tbody>
        </CardTable>
      )}
      {add && <ExpenseModal onClose={() => setAdd(false)} onSaved={() => { setAdd(false); list.reload(); }} />}
      {cancel && <VoidModal title={`${cancel.description} ${etb(cancel.amount)}`} url={`/expenses/${cancel.id}/void`}
        onClose={() => setCancel(null)} onDone={() => { setCancel(null); list.reload(); }} />}
    </>
  );
}

/** Add an expense. From the petty cash tab it opens with "Petty cash box" chosen. */
export function ExpenseModal({ onClose, onSaved, pettyCash = false }: { onClose: () => void; onSaved: () => void; pettyCash?: boolean }) {
  const suppliers = useLoad(() => api<Supplier[]>('/suppliers'), []);
  const [f, setF] = useState({ spentOn: today(), category: pettyCash ? 'supplies' : 'cleaning', description: '', amount: '', vat: '',
    paidFrom: pettyCash ? 'petty_cash' : 'bank', method: '', reference: '', supplierId: '' });
  const a = useAction();
  const amount = Number(f.amount || 0);
  const save = () => a.run(() => api('/expenses', { method: 'POST', body: {
    spentOn: f.spentOn, category: f.category, description: f.description, amount, vat: Number(f.vat || 0), paidFrom: f.paidFrom,
    method: f.method || null, reference: f.reference || null, supplierId: f.supplierId ? Number(f.supplierId) : null } }), onSaved);
  return (
    <Modal title={pettyCash ? 'Small payment from petty cash' : 'Add expense'} onClose={onClose}>
      <Field label="What was it for*"><input autoFocus value={f.description} placeholder="e.g. cleaning detergent, guard salary December"
        onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      <div className="form-grid">
        <Field label="Kind"><select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
          {EXPENSE_CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <DateInput label="Date" value={f.spentOn} onChange={(v) => setF({ ...f, spentOn: v })} />
        <Field label="Amount paid (ETB)*" hint="including VAT"><input type="number" min={0} step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="VAT inside it" hint={<button type="button" className="link" disabled={!amount} onClick={() => setF({ ...f, vat: String(vatIn(amount)) })}>15% included → {amount ? etb(vatIn(amount)) : '…'}</button>}>
          <input type="number" min={0} step="0.01" value={f.vat} placeholder="0" onChange={(e) => setF({ ...f, vat: e.target.value })} /></Field>
        <Field label="Paid from"><select value={f.paidFrom} onChange={(e) => setF({ ...f, paidFrom: e.target.value })}>
          {PAID_FROM.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        {f.paidFrom === 'bank' && <MethodSelect value={f.method || 'bank_transfer'} onChange={(v) => setF({ ...f, method: v })} />}
        <Field label="Receipt / reference"><input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
        <Field label="Supplier"><select value={f.supplierId} onChange={(e) => setF({ ...f, supplierId: e.target.value })}>
          <option value="">—</option>{suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
      </div>
      <ErrorBox error={a.err} />
      <div className="row"><button className="secondary" onClick={onClose}>Cancel</button>
        <button className="cta" disabled={a.busy || !f.description.trim() || !amount} onClick={save}>Save expense</button></div>
    </Modal>
  );
}

// ---------------------------------------------------------------- petty cash box
function PettyCash({ role }: { role: string }) {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const p = useLoad(() => api<Petty>(`/petty-cash${qs({ from, to })}`), [from, to]);
  const canAdd = roleIs(role, 'admin', 'manager', 'accountant');
  const canVoid = roleIs(role, 'admin', 'manager');
  const [topUp, setTopUp] = useState(false);
  const [spend, setSpend] = useState(false);
  const [cancel, setCancel] = useState<Petty['entries'][number] | null>(null);
  const d = p.data;
  const voidUrl = (e: Petty['entries'][number]) => (e.kind === 'top_up' ? `/petty-cash/topups/${e.id}/void` : e.kind === 'expense' ? `/expenses/${e.id}/void` : `/purchases/${e.id}/void`);
  return (
    <>
      <RangeBar from={from} to={to} setFrom={setFrom} setTo={setTo} />
      {d && (
        <div className="sum-tiles">
          <div><b>{etb(d.opening)}</b><span>In the box on {ethLabel(from)}</span></div>
          <div><b>{etb(d.totalIn)}</b><span>Put in</span></div>
          <div><b>{etb(d.totalOut)}</b><span>Paid out</span></div>
          <div><b className={d.closing < 0 ? 'neg' : ''}>{etb(d.closing)}</b><span>Should be in the box on {ethLabel(to)}</span></div>
        </div>
      )}
      {canAdd && <div className="toolbar">
        <button className="cta ico" onClick={() => setTopUp(true)}><Icon name="plus" size={16} />Put money in</button>
        <button className="quiet ico" onClick={() => setSpend(true)}><Icon name="money" size={16} />Small payment</button>
      </div>}
      <ErrorBox error={p.error} />
      {d && d.entries.length === 0 ? <div className="empty">No petty cash movement in these dates.</div> : (
        <CardTable>
          <thead><tr><th>What</th><th>Date</th><th>Reference</th><th className="num">In</th><th className="num">Out</th><th className="num">Balance</th><th>Actions</th></tr></thead>
          <tbody>{d?.entries.map((e) => (
            <tr key={`${e.kind}${e.id}`}>
              <td><b>{e.description.replace(/^(\w+): /, (_, c: string) => `${catLabel(EXPENSE_CATEGORIES, c)}: `)}</b>
                <small className="muted"> · {e.kind === 'top_up' ? 'put in' : e.kind}</small></td>
              <td>{ethLabel(e.on)}</td>
              <td>{e.reference ?? '—'}</td>
              <td className="num">{e.in ? etb(e.in) : ''}</td>
              <td className="num">{e.out ? etb(e.out) : ''}</td>
              <td className={`num ${e.balance < 0 ? 'neg' : ''}`}>{etb(e.balance)}</td>
              <td className="actions">{canVoid && <Menu><button className="danger" onClick={() => setCancel(e)}>Cancel entry…</button></Menu>}</td>
            </tr>
          ))}</tbody>
        </CardTable>
      )}
      {topUp && <TopUpModal onClose={() => setTopUp(false)} onSaved={() => { setTopUp(false); p.reload(); }} />}
      {spend && <ExpenseModal pettyCash onClose={() => setSpend(false)} onSaved={() => { setSpend(false); p.reload(); }} />}
      {cancel && <VoidModal title={`${cancel.description} ${etb(cancel.in || cancel.out)}`} url={voidUrl(cancel)}
        onClose={() => setCancel(null)} onDone={() => { setCancel(null); p.reload(); }} />}
    </>
  );
}

function TopUpModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ toppedOn: today(), amount: '', reference: '', note: '' });
  const a = useAction();
  return (
    <Modal title="Put money in the petty cash box" onClose={onClose}>
      <div className="form-grid">
        <DateInput label="Date" value={f.toppedOn} onChange={(v) => setF({ ...f, toppedOn: v })} />
        <Field label="Amount (ETB)*"><input autoFocus type="number" min={0} step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="Cheque / withdrawal ref"><input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
      </div>
      <Field label="Note"><input value={f.note} placeholder="e.g. weekly float" onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      <ErrorBox error={a.err} />
      <div className="row"><button className="secondary" onClick={onClose}>Cancel</button>
        <button className="cta" disabled={a.busy || !Number(f.amount)} onClick={() => a.run(() => api('/petty-cash/topups', { method: 'POST', body: {
          toppedOn: f.toppedOn, amount: Number(f.amount), reference: f.reference || null, note: f.note || null } }), onSaved)}>Save</button></div>
    </Modal>
  );
}

// ---------------------------------------------------------------- purchases
function Purchases({ role }: { role: string }) {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const list = useLoad(() => api<Purchase[]>(`/purchases${qs({ from, to })}`), [from, to]);
  const canAdd = roleIs(role, 'admin', 'manager', 'accountant');
  const canVoid = roleIs(role, 'admin', 'manager');
  const [add, setAdd] = useState(false);
  const [cancel, setCancel] = useState<Purchase | null>(null);
  const rows = list.data ?? [];
  return (
    <>
      <RangeBar from={from} to={to} setFrom={setFrom} setTo={setTo} />
      <div className="toolbar">
        {canAdd && <button className="cta ico" onClick={() => setAdd(true)}><Icon name="plus" size={16} />Add purchase</button>}
        {rows.length > 0 && <span className="muted">{rows.length} purchases · <b>{etb(sum(rows, (p) => p.total))}</b></span>}
      </div>
      <ErrorBox error={list.error} />
      {list.data && rows.length === 0 ? <div className="empty">Nothing bought in these dates.</div> : (
        <CardTable>
          <thead><tr><th>Item</th><th>Date</th><th>Supplier</th><th className="num">Qty × price</th><th className="num">VAT</th><th className="num">Total</th><th>Paid from</th><th>Actions</th></tr></thead>
          <tbody>{rows.map((p) => (
            <tr key={p.id}>
              <td><b>{p.itemName}</b><small className="muted"> · {catLabel(PURCHASE_CATEGORIES, p.category)}</small>
                {p.itemId && <span className="chips"><span className="mini"><Icon name="box" />in item list</span></span>}</td>
              <td>{ethLabel(p.purchasedOn)}</td>
              <td>{p.supplier ?? '—'}</td>
              <td className="num">{p.quantity} × {etb(p.unitPrice).replace('ETB ', '')}</td>
              <td className="num">{p.vat ? etb(p.vat) : '—'}</td>
              <td className="num"><b>{etb(p.total)}</b></td>
              <td>{fromLabel(p.paidFrom)}<small className="muted">{p.reference ? ` · ${p.reference}` : ''}</small></td>
              <td className="actions">{canVoid && <Menu><button className="danger" onClick={() => setCancel(p)}>Cancel entry…</button></Menu>}</td>
            </tr>
          ))}</tbody>
        </CardTable>
      )}
      {add && <PurchaseModal onClose={() => setAdd(false)} onSaved={() => { setAdd(false); list.reload(); }} />}
      {cancel && <VoidModal title={`${cancel.itemName} ${etb(cancel.total)}`} url={`/purchases/${cancel.id}/void`}
        onClose={() => setCancel(null)} onDone={() => { setCancel(null); list.reload(); }} />}
    </>
  );
}

function PurchaseModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const suppliers = useLoad(() => api<Supplier[]>('/suppliers'), []);
  const [f, setF] = useState({ purchasedOn: today(), supplierId: '', itemName: '', category: 'supplies', quantity: '1', unitPrice: '', vat: '',
    paidFrom: 'bank', method: '', reference: '', note: '', addToItems: false, itemCode: '' });
  const a = useAction();
  const net = Math.round(Number(f.quantity || 0) * Number(f.unitPrice || 0) * 100) / 100;
  const total = net + Number(f.vat || 0);
  const save = () => a.run(() => api('/purchases', { method: 'POST', body: {
    purchasedOn: f.purchasedOn, supplierId: f.supplierId ? Number(f.supplierId) : null, itemName: f.itemName, category: f.category,
    quantity: Number(f.quantity), unitPrice: Number(f.unitPrice), vat: Number(f.vat || 0), paidFrom: f.paidFrom, method: f.method || null,
    reference: f.reference || null, note: f.note || null, addToItems: f.addToItems, itemCode: f.addToItems ? f.itemCode || null : null } }), onSaved);
  return (
    <Modal title="Add purchase" onClose={onClose}>
      <Field label="Item*"><input autoFocus value={f.itemName} placeholder="e.g. fire extinguisher 6 kg" onChange={(e) => setF({ ...f, itemName: e.target.value })} /></Field>
      <div className="form-grid">
        <Field label="Kind"><select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
          {PURCHASE_CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <DateInput label="Date" value={f.purchasedOn} onChange={(v) => setF({ ...f, purchasedOn: v })} />
        <Field label="Quantity*"><input type="number" min={0} step="any" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} /></Field>
        <Field label="Price each, before VAT*"><input type="number" min={0} step="0.01" value={f.unitPrice} onChange={(e) => setF({ ...f, unitPrice: e.target.value })} /></Field>
        <Field label="VAT" hint={<button type="button" className="link" disabled={!net} onClick={() => setF({ ...f, vat: String(Math.round(net * 15) / 100) })}>add 15% → {net ? etb(Math.round(net * 15) / 100) : '…'}</button>}>
          <input type="number" min={0} step="0.01" value={f.vat} placeholder="0" onChange={(e) => setF({ ...f, vat: e.target.value })} /></Field>
        <Field label="Supplier"><select value={f.supplierId} onChange={(e) => setF({ ...f, supplierId: e.target.value })}>
          <option value="">—</option>{suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="Paid from"><select value={f.paidFrom} onChange={(e) => setF({ ...f, paidFrom: e.target.value })}>
          {PAID_FROM.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        {f.paidFrom === 'bank' && <MethodSelect value={f.method || 'bank_transfer'} onChange={(v) => setF({ ...f, method: v })} />}
        <Field label="Receipt / reference"><input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
      </div>
      <label className="check"><input type="checkbox" checked={f.addToItems} onChange={(e) => setF({ ...f, addToItems: e.target.checked })} />
        Also add to the item list (Assets) — for things you keep, give out and get back</label>
      {f.addToItems && <Field label="Tag / code" hint="written on the item, e.g. FE-01"><input value={f.itemCode} onChange={(e) => setF({ ...f, itemCode: e.target.value })} /></Field>}
      <p className="total-line">Total <b>{etb(total)}</b></p>
      <ErrorBox error={a.err} />
      <div className="row"><button className="secondary" onClick={onClose}>Cancel</button>
        <button className="cta" disabled={a.busy || !f.itemName.trim() || !Number(f.quantity) || f.unitPrice === ''} onClick={save}>Save purchase</button></div>
    </Modal>
  );
}

// ---------------------------------------------------------------- suppliers
function Suppliers({ role }: { role: string }) {
  const list = useLoad(() => api<Supplier[]>('/suppliers'), []);
  const canAdd = roleIs(role, 'admin', 'manager', 'accountant', 'maintenance');
  const canDelete = roleIs(role, 'admin', 'manager', 'accountant');
  const [d, setD] = useState<{ name: string; phone: string; tin: string; notes: string } | null>(null);
  const a = useAction();
  const save = () => d && a.run(() => api('/suppliers', { method: 'POST', body: { name: d.name, phone: d.phone || null, tin: d.tin || null, notes: d.notes || null } }),
    () => { setD(null); list.reload(); });
  const remove = (s: Supplier) => confirm(`Remove supplier ${s.name}? Old expenses keep the name.`) &&
    a.run(() => api(`/suppliers/${s.id}`, { method: 'DELETE' }), list.reload);
  return (
    <>
      <div className="toolbar">{canAdd && <button className="cta ico" onClick={() => setD({ name: '', phone: '', tin: '', notes: '' })}><Icon name="plus" size={16} />Add supplier</button>}</div>
      <ErrorBox error={(!d && a.err) || list.error} />
      {list.data?.length === 0 ? <div className="empty">No suppliers yet.</div> : (
        <CardTable>
          <thead><tr><th>Supplier</th><th>Phone</th><th>TIN</th><th>Notes</th><th>Actions</th></tr></thead>
          <tbody>{list.data?.map((s) => (
            <tr key={s.id}><td><b>{s.name}</b></td><td>{s.phone ?? '—'}</td><td>{s.tin ?? '—'}</td><td>{s.notes ?? ''}</td>
              <td className="actions">{canDelete && <Menu><button className="danger" onClick={() => remove(s)}>Remove…</button></Menu>}</td></tr>
          ))}</tbody>
        </CardTable>
      )}
      {d && (
        <Modal title="Add supplier" onClose={() => setD(null)}>
          <Field label="Name*"><input autoFocus value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
          <div className="form-grid">
            <Field label="Phone"><input value={d.phone} onChange={(e) => setD({ ...d, phone: e.target.value })} /></Field>
            <Field label="TIN" hint="10 digits"><input value={d.tin} onChange={(e) => setD({ ...d, tin: e.target.value })} /></Field>
          </div>
          <Field label="Notes"><input value={d.notes} placeholder="what they sell, bank account …" onChange={(e) => setD({ ...d, notes: e.target.value })} /></Field>
          <ErrorBox error={a.err} />
          <div className="row"><button className="secondary" onClick={() => setD(null)}>Cancel</button><button className="cta" disabled={a.busy || !d.name.trim()} onClick={save}>Save</button></div>
        </Modal>
      )}
    </>
  );
}
