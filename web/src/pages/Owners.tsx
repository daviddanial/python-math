import { useState } from 'react';
import { api } from '../lib/api';
import type { Unit } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { CardTable, ErrorBox, Field, Modal } from '../ui';

interface Owner { id: number; fullName: string; phone: string | null; tin: string | null; bankAccount: string | null; feePercent: number; notes: string | null;
  units: { id: string; unitNumber: string }[] }
type Draft = { id?: number; fullName: string; phone: string; tin: string; bankAccount: string; feePercent: string; notes: string; unitIds: string[] };

/** Unit owners for "Tenant Report By Owner": rent collected for each owner, minus the management fee. */
export function Owners({ canEdit }: { canEdit: boolean }) {
  const list = useLoad(() => api<Owner[]>('/owners'), []);
  const units = useLoad(() => api<Unit[]>('/units'), []);
  const [d, setD] = useState<Draft | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const ownerOf = new Map((list.data ?? []).flatMap((o) => o.units.map((u) => [u.id, o.fullName] as const)));
  async function save() {
    if (!d) return;
    const body = { fullName: d.fullName, phone: d.phone || null, tin: d.tin || null, bankAccount: d.bankAccount || null, feePercent: Number(d.feePercent || 0), notes: d.notes || null };
    try {
      const id = d.id ?? (await api<{ id: number }>('/owners', { method: 'POST', body })).id;
      if (d.id) await api(`/owners/${d.id}`, { method: 'PATCH', body });
      await api(`/owners/${id}/units`, { method: 'PUT', body: { unitIds: d.unitIds } });
      setD(null); setErr(null); list.reload();
    } catch (e) { setErr((e as Error).message); }
  }
  async function remove(o: Owner) {
    if (!confirm(`Remove owner ${o.fullName}? Their units go back to the building company.`)) return;
    try { await api(`/owners/${o.id}`, { method: 'DELETE' }); list.reload(); } catch (e) { setErr((e as Error).message); }
  }
  const unowned = (units.data ?? []).filter((u) => !ownerOf.has(u.id)).length;
  return (
    <section>
      <div className="page-head"><h2>Owners</h2><p>Who owns each unit. Leave units without an owner if the building company owns them. Used by “Tenant Report By Owner”.</p></div>
      <div className="toolbar">
        {canEdit && <button className="cta" onClick={() => setD({ fullName: '', phone: '', tin: '', bankAccount: '', feePercent: '10', notes: '', unitIds: [] })}>+ Add owner</button>}
        <span className="muted">{units.data ? `${unowned} of ${units.data.length} units belong to the building company` : ''}</span>
      </div>
      <ErrorBox error={err ?? list.error} />
      {list.data?.length === 0 ? <div className="empty">No separate owners. All units belong to the building company.</div> : (
        <CardTable>
          <thead><tr><th>Owner</th><th>Units</th><th>Fee kept</th><th>Phone</th><th>TIN</th><th>Bank account</th><th>Actions</th></tr></thead>
          <tbody>{list.data?.map((o) => (
            <tr key={o.id}>
              <td>{o.fullName}</td><td className="key">{o.units.map((u) => u.unitNumber).join(', ') || '—'}</td><td>{o.feePercent}%</td>
              <td>{o.phone ?? '—'}</td><td>{o.tin ?? '—'}</td><td>{o.bankAccount ?? '—'}</td>
              <td className="actions">{canEdit && <>
                <button onClick={() => setD({ id: o.id, fullName: o.fullName, phone: o.phone ?? '', tin: o.tin ?? '', bankAccount: o.bankAccount ?? '',
                  feePercent: String(o.feePercent), notes: o.notes ?? '', unitIds: o.units.map((u) => u.id) })}>Edit</button>
                <button className="link danger" onClick={() => remove(o)}>Remove</button></>}</td>
            </tr>
          ))}</tbody>
        </CardTable>
      )}
      {d && (
        <Modal title={d.id ? `Owner — ${d.fullName}` : 'Add owner'} onClose={() => setD(null)}>
          <Field label="Full name*"><input value={d.fullName} onChange={(e) => setD({ ...d, fullName: e.target.value })} /></Field>
          <div className="form-grid">
            <Field label="Phone"><input value={d.phone} onChange={(e) => setD({ ...d, phone: e.target.value })} /></Field>
            <Field label="TIN" hint="10 digits"><input value={d.tin} onChange={(e) => setD({ ...d, tin: e.target.value })} /></Field>
            <Field label="Bank account"><input value={d.bankAccount} onChange={(e) => setD({ ...d, bankAccount: e.target.value })} /></Field>
            <Field label="Management fee %" hint="kept from the rent collected"><input type="number" min={0} max={100} step="0.5" value={d.feePercent} onChange={(e) => setD({ ...d, feePercent: e.target.value })} /></Field>
          </div>
          <Field label={`Units owned (${d.unitIds.length})`} hint="Hold Ctrl (or long-press on a phone) to pick several">
            <select multiple size={8} value={d.unitIds} onChange={(e) => setD({ ...d, unitIds: Array.from(e.target.selectedOptions).map((o) => o.value) })}>
              {units.data?.map((u) => <option key={u.id} value={u.id}>{u.unitNumber} · {u.floorName}{ownerOf.has(u.id) && !d.unitIds.includes(u.id) ? ` (now: ${ownerOf.get(u.id)})` : ''}</option>)}
            </select>
          </Field>
          <Field label="Notes"><input value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} /></Field>
          <ErrorBox error={err} />
          <div className="row"><button className="secondary" onClick={() => setD(null)}>Cancel</button><button className="cta" disabled={!d.fullName.trim()} onClick={save}>Save</button></div>
        </Modal>
      )}
    </section>
  );
}
