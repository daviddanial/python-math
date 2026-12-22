// Small pieces shared by the back-office pages (Utility, Money out, Assets).
import { useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { today } from '../lib/format';
import { PAYMENT_METHODS } from '../lib/types';
import { DateInput, ErrorBox, Field, Modal } from '../ui';

/** "bank_transfer" → "bank transfer"; empty → "—". */
export const label = (s: string | null | undefined) => (s ? s.replace(/_/g, ' ') : '—');
export const monthStart = () => `${today().slice(0, 7)}-01`;
export const sum = <T,>(rows: T[] | null | undefined, f: (r: T) => number) => Math.round((rows ?? []).reduce((a, r) => a + (f(r) || 0), 0) * 100) / 100;
/** VAT inside an amount that includes 15 % VAT (Ethiopia): amount × 15 / 115. */
export const vatIn = (amount: number) => Math.round((amount * 15 / 115) * 100) / 100;

/** Run a save / action: keeps the error message and a busy flag for the button. */
export function useAction() {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(fn: () => Promise<unknown>, after?: () => void) {
    setBusy(true); setErr(null);
    try { await fn(); after?.(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return { err, setErr, busy, run };
}

/** From / to dates with quick picks. */
export function RangeBar({ from, to, setFrom, setTo, children }: {
  from: string; to: string; setFrom: (v: string) => void; setTo: (v: string) => void; children?: ReactNode }) {
  const t = today();
  const lastMonth = () => {
    const d = new Date(`${t.slice(0, 7)}-01T00:00:00Z`); d.setUTCDate(0);
    setFrom(`${d.toISOString().slice(0, 7)}-01`); setTo(d.toISOString().slice(0, 10));
  };
  return (
    <div className="report-head">
      <DateInput label="From" value={from} onChange={setFrom} />
      <DateInput label="To" value={to} onChange={setTo} />
      <div className="row quick">
        <button className="quiet" onClick={() => { setFrom(monthStart()); setTo(t); }}>This month</button>
        <button className="quiet" onClick={lastMonth}>Last month</button>
        <button className="quiet" onClick={() => { setFrom(`${t.slice(0, 4)}-01-01`); setTo(t); }}>This year</button>
      </div>
      {children}
    </div>
  );
}

export function MethodSelect({ value, onChange, title = 'Method' }: { value: string; onChange: (v: string) => void; title?: string }) {
  return (
    <Field label={title}><select value={value} onChange={(e) => onChange(e.target.value)}>
      {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{label(m)}</option>)}
    </select></Field>
  );
}

/** Cancel a wrong money entry (admin / manager). The row stays in the audit log with the reason. */
export function VoidModal({ title, url, onClose, onDone }: { title: string; url: string; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const a = useAction();
  return (
    <Modal title={`Cancel — ${title}`} onClose={onClose}>
      <p className="muted">The entry stops counting in totals and reports. It is kept in the history with your reason.</p>
      <Field label="Why*" hint="at least 5 letters"><input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. entered twice" /></Field>
      <ErrorBox error={a.err} />
      <div className="row"><button className="secondary" onClick={onClose}>Keep it</button>
        <button className="solid-danger" disabled={a.busy || reason.trim().length < 5}
          onClick={() => a.run(() => api(url, { method: 'POST', body: { reason } }), onDone)}>Cancel the entry</button></div>
    </Modal>
  );
}

/** Paid-from choice used by expenses, purchases and repairs. */
export const PAID_FROM: [string, string][] = [['bank', 'Bank'], ['cash', 'Cash (office)'], ['petty_cash', 'Petty cash box']];
