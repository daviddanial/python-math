import { useEffect, useState } from 'react';
import { api, qs } from '../lib/api';
import { daysLabel, etb, ethLabel } from '../lib/format';
import { PAYMENT_METHODS, type Lease, type Tenant } from '../lib/types';
import { DateInput, ErrorBox, Field, Modal } from '../ui';

interface Quote {
  from: string; to: string; months: number; days: number; paidDays: number; amountDue: number;
  vat: { net: number; vat: number }; leaseEnd: string; exceedsLease: boolean;
}

function PaymentMeta({ v, set }: { v: Meta; set: (m: Meta) => void }) {
  return (
    <>
      <Field label="Payment Method*"><select value={v.method} onChange={(e) => set({ ...v, method: e.target.value })}>
        {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m.replace(/_/g, ' ')}</option>)}
      </select></Field>
      <Field label={v.method === 'cash' ? 'Transaction ID' : 'Transaction ID*'}><input value={v.transactionId} onChange={(e) => set({ ...v, transactionId: e.target.value })} placeholder="e.g. v2-hHfCxF7885t4jRFc9Ks7" /></Field>
      <Field label="FS Number (optional)"><input value={v.fsNumber} onChange={(e) => set({ ...v, fsNumber: e.target.value })} placeholder="Fiscal / FS number" /></Field>
      <label className="check"><input type="checkbox" checked={v.receiptTaken} onChange={(e) => set({ ...v, receiptTaken: e.target.checked })} /> Receipt taken</label>
      <Field label="Description (Optional)"><textarea value={v.description} onChange={(e) => set({ ...v, description: e.target.value })} placeholder="Description or notes about this payment..." /></Field>
    </>
  );
}
interface Meta { method: string; transactionId: string; fsNumber: string; receiptTaken: boolean; description: string }
const emptyMeta = (): Meta => ({ method: 'cash', transactionId: '', fsNumber: '', receiptTaken: false, description: '' });
const metaBody = (m: Meta) => ({
  method: m.method, transactionId: m.transactionId.trim() || null, fsNumber: m.fsNumber.trim() || null,
  receiptTaken: m.receiptTaken, description: m.description.trim() || null,
});

function useLeasePicker(tenant: Tenant) {
  const [leaseId, setLeaseId] = useState<number | undefined>(tenant.leases[0]?.leaseId);
  const lease = tenant.leases.find((l) => l.leaseId === leaseId) as Lease | undefined;
  const picker = (
    <Field label="Unit"><select value={leaseId} onChange={(e) => setLeaseId(Number(e.target.value))}>
      {tenant.leases.map((l) => <option key={l.leaseId} value={l.leaseId}>Unit {l.unitNumber} - {l.floorName} : {l.assignmentType}</option>)}
    </select></Field>
  );
  return { lease, picker };
}

/** Collect Rent (/app/rent-collection-add?tenantId=…) */
export function CollectRent({ tenant, onClose, onSaved }: { tenant: Tenant; onClose: () => void; onSaved: () => void }) {
  const { lease, picker } = useLeasePicker(tenant);
  const [months, setMonths] = useState(1);
  const [to, setTo] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [amountPaid, setAmountPaid] = useState('');
  const [meta, setMeta] = useState(emptyMeta());
  const [err, setErr] = useState<string | null>(null);
  const [key] = useState(() => crypto.randomUUID());

  useEffect(() => {
    if (!lease) return;
    api<Quote>(`/leases/${lease.leaseId}/rent-quote${qs(to ? { to } : { months })}`)
      .then((q) => { setQuote(q); setAmountPaid(String(q.amountDue)); setErr(null); })
      .catch((e) => setErr(e.message));
  }, [lease?.leaseId, months, to]);

  async function save() {
    if (!lease || !quote) return;
    try {
      await api(`/leases/${lease.leaseId}/rent-payments`, { method: 'POST', body: {
        periodFrom: quote.from, periodTo: quote.to, amountPaid: Number(amountPaid), idempotencyKey: key, ...metaBody(meta) } });
      onSaved();
    } catch (e) { setErr((e as Error).message); }
  }

  if (!lease) return <Modal title="Collect Rent" onClose={onClose}><p>This tenant has no active lease.</p></Modal>;
  return (
    <Modal title={`Collect Rent — ${tenant.fullName}`} onClose={onClose}>
      {picker}
      <p className="muted">Unit {lease.unitNumber} Rent: {etb(lease.rent)} · lease {lease.startDate} → {lease.endDate} · rent {daysLabel(lease.rentDays)}</p>
      <div className="row">
        <Field label="Months"><input type="number" min={1} max={24} value={months} onChange={(e) => { setTo(''); setMonths(Number(e.target.value)); }} /></Field>
        <DateInput label="Rent To (optional exact date)" value={to} onChange={setTo} />
      </div>
      {quote && (
        <div className="quote">
          <div>Rent From <b>{quote.from}</b> · {ethLabel(quote.from)}</div>
          <div>Rent To <b>{quote.to}</b> · {ethLabel(quote.to)}</div>
          <div>{quote.months} month(s) + {quote.days} day(s) · Paid Days {quote.paidDays}</div>
          <div>Total Amount <b>{etb(quote.amountDue)}</b> (net {etb(quote.vat.net)} + VAT {etb(quote.vat.vat)})</div>
          {quote.exceedsLease && <div className="error">Lease ends {quote.leaseEnd}. Renew the lease before collecting for later dates.</div>}
        </div>
      )}
      <Field label="Amount Paid*"><input type="number" step="0.01" value={amountPaid} onChange={(e) => setAmountPaid(e.target.value)} /></Field>
      <PaymentMeta v={meta} set={setMeta} />
      <ErrorBox error={err} />
      <button onClick={save} disabled={!quote || quote.exceedsLease}>Collect Rent</button>
    </Modal>
  );
}

/** Add Tenant Payments (/app/tenant-bill-add?tenantId=…) */
export function BillPayment({ tenant, onClose, onSaved }: { tenant: Tenant; onClose: () => void; onSaved: () => void }) {
  const { lease, picker } = useLeasePicker(tenant);
  const [billType, setBillType] = useState('service');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [amountPaid, setAmountPaid] = useState('');
  const [meta, setMeta] = useState(emptyMeta());
  const [err, setErr] = useState<string | null>(null);
  const [key] = useState(() => crypto.randomUUID());
  const paidDays = from && to && to >= from ? Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1 : 0;

  async function save() {
    if (!lease) return;
    try {
      await api(`/leases/${lease.leaseId}/bill-payments`, { method: 'POST', body: {
        billType, periodFrom: from, periodTo: to, amountPaid: Number(amountPaid), idempotencyKey: key, ...metaBody(meta) } });
      onSaved();
    } catch (e) { setErr((e as Error).message); }
  }
  if (!lease) return <Modal title="Add Tenant Payments" onClose={onClose}><p>This tenant has no active lease.</p></Modal>;
  return (
    <Modal title={`Add Tenant Payments — ${tenant.fullName} (${tenant.phone})`} onClose={onClose}>
      {picker}
      <p className="muted">Bill amount: {lease.billAmount === null ? 'not set (set it under "Bill Amount")' : etb(lease.billAmount)} · bill {daysLabel(lease.billDays, 'No bill date')}</p>
      <Field label="Bill type"><select value={billType} onChange={(e) => setBillType(e.target.value)}>
        <option value="service">Service</option><option value="water">Water</option><option value="electricity">Electricity</option><option value="other">Other</option>
      </select></Field>
      <div className="row"><DateInput label="Start Date*" value={from} onChange={setFrom} required /><DateInput label="End Date*" value={to} onChange={setTo} required /></div>
      <p>Paid Days: <b>{paidDays}</b></p>
      <Field label="Amount Paid*"><input type="number" step="0.01" value={amountPaid} onChange={(e) => setAmountPaid(e.target.value)} /></Field>
      <PaymentMeta v={meta} set={setMeta} />
      <ErrorBox error={err} />
      <button onClick={save} disabled={!from || !to || !amountPaid}>Save payment</button>
    </Modal>
  );
}
