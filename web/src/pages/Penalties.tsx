import { useState } from 'react';
import { api, qs } from '../lib/api';
import { etb } from '../lib/format';
import type { Penalty } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { Badge, ErrorBox, Modal, CardTable } from '../ui';

const STATUSES = ['generated', 'negotiated', 'approved', 'paid', 'waived', 'cancelled'];
const NEXT: Record<string, string[]> = { generated: ['negotiate', 'approve', 'waive', 'cancel'], negotiated: ['negotiate', 'approve', 'waive', 'cancel'], approved: ['pay', 'cancel'] };

/** Punishment List (/app/punishment-view). UI keeps the app's word "Punishment"; API uses "penalty". */
export function Penalties() {
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const { data, error, reload } = useLoad(() => api<Penalty[]>(`/penalties${qs({ status, search })}`), [status, search]);
  const [result, setResult] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function generate() {
    try { const r = await api<{ message: string }>('/penalties/generate', { method: 'POST', body: {} }); setResult(r.message); reload(); }
    catch (e) { setErr((e as Error).message); }
  }
  async function act(p: Penalty, action: string) {
    const body: Record<string, unknown> = { action };
    if (action === 'negotiate') {
      const v = prompt(`Negotiated amount (max ${p.amount})`, String(p.negotiatedAmount ?? p.amount));
      if (v === null) return; body.negotiatedAmount = Number(v);
    }
    if (action === 'waive' || action === 'cancel') {
      const r = prompt('Reason (required)'); if (!r) return; body.reason = r;
    }
    try { await api(`/penalties/${p.id}`, { method: 'PATCH', body }); reload(); } catch (e) { setErr((e as Error).message); }
  }

  return (
    <section>
      <div className="toolbar">
        <h2>Punishment List</h2>
        <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">select status</option>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
        <button className="secondary" onClick={() => { setStatus(''); setSearch(''); }}>Reset</button>
        <button onClick={generate}>Generate Penalty</button>
        <button className="secondary" onClick={() => window.print()}>Print</button>
        <input placeholder="Search..." value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <ErrorBox error={error ?? err} />
      <CardTable>
        <thead><tr><th>Tenant</th><th>Unit</th><th>Amount</th><th>Negotiated</th><th>Status</th><th>Description</th><th>Actions</th></tr></thead>
        <tbody>
          {data?.length === 0 && <tr className="group"><td colSpan={7} className="muted">No results found</td></tr>}
          {data?.map((p) => (
            <tr key={p.id}>
              <td>{p.tenantName}</td><td>{p.unitNumber}</td><td>{etb(p.amount)}</td><td>{p.negotiatedAmount === null ? '—' : etb(p.negotiatedAmount)}</td>
              <td className="key"><Badge value={p.status} /></td><td>{p.description}</td>
              <td className="actions">{(NEXT[p.status] ?? []).map((a) => <button key={a} className="link" onClick={() => act(p, a)}>{a}</button>)}</td>
            </tr>
          ))}
        </tbody>
      </CardTable>
      {result && <Modal title="Penalty run finished" onClose={() => setResult(null)}><p>{result}</p><button onClick={() => setResult(null)}>Close</button></Modal>}
    </section>
  );
}
