import { useState } from 'react';
import { api, qs } from '../lib/api';
import { ethLabel, etb } from '../lib/format';
import type { Floor, Unit } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { SHOP_KINDS, isShopKind } from '../three/shopKinds';
import { Badge, ErrorBox, Field, Modal, CardTable, Tabs } from '../ui';
import { Owners } from './Owners';

type Editing = { id?: string; floorId: string; unitNumber: string; sizeM2: string; rentGross: string; equipment: string; problems: string; underMaintenance: boolean; shopType: string };

/** Units, and (for the office) who owns each unit: malls where shops were sold to separate owners. */
export function Units({ onMap3d, role = 'admin', initialSearch = '' }: { onMap3d?: (unitNumber: string) => void; role?: string; initialSearch?: string } = {}) {
  const [tab, setTab] = useState<'units' | 'owners'>('units');
  const seeOwners = ['admin', 'manager', 'accountant', 'auditor'].includes(role);
  return (
    <>
      {seeOwners && <Tabs tabs={[['units', 'Units'], ['owners', 'Owners']]} value={tab} onChange={setTab} />}
      {tab === 'units' || !seeOwners ? <UnitList onMap3d={onMap3d} initialSearch={initialSearch} /> : <Owners canEdit={['admin', 'manager'].includes(role)} />}
    </>
  );
}

function UnitList({ onMap3d, initialSearch = '' }: { onMap3d?: (unitNumber: string) => void; initialSearch?: string }) {
  const [status, setStatus] = useState<string>('');
  const [search, setSearch] = useState(initialSearch);
  const { data, error, reload } = useLoad(() => api<Unit[]>(`/units${qs({ status, search })}`), [status, search]);
  const floors = useLoad(() => api<Floor[]>('/floors'), []);
  const [details, setDetails] = useState<Unit | null>(null);
  const [edit, setEdit] = useState<Editing | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null); // a new unit must still be put on the 3D map

  async function save() {
    if (!edit) return;
    if (edit.underMaintenance && !edit.problems.trim()) {
      setErr('Under maintenance needs a reason — write it in "Reason for maintenance" (e.g. water leak, ceiling repair).');
      return;
    }
    const body = {
      floorId: edit.floorId, unitNumber: edit.unitNumber.trim().toUpperCase(), rentGross: Number(edit.rentGross),
      sizeM2: edit.sizeM2 === '' ? null : Number(edit.sizeM2), equipment: edit.equipment || null, problems: edit.problems || null,
      underMaintenance: edit.underMaintenance, shopType: edit.shopType || null,
    };
    try {
      await api(edit.id ? `/units/${edit.id}` : '/units', { method: edit.id ? 'PATCH' : 'POST', body });
      if (!edit.id) setAdded(body.unitNumber);
      setEdit(null); setErr(null); reload();
    } catch (e) { setErr((e as Error).message); }
  }
  async function remove(u: Unit) {
    if (!confirm(`Delete unit ${u.unitNumber}? (soft delete, audited)`)) return;
    try { await api(`/units/${u.id}`, { method: 'DELETE' }); reload(); } catch (e) { alert((e as Error).message); }
  }

  return (
    <section>
      <div className="toolbar">
        <h2>Unit List</h2>
        <button onClick={() => setEdit({ floorId: floors.data?.[0]?.id ?? '', unitNumber: '', sizeM2: '', rentGross: '', equipment: '', problems: '', underMaintenance: false, shopType: '' })}>+ Add</button>
        <button className="secondary" onClick={() => window.print()}>Print</button>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All</option><option value="free">Free</option><option value="occupied">Rented</option><option value="under_maintenance">Under maintenance</option>
        </select>
        <input placeholder="Search..." value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <ErrorBox error={error} />
      {added && onMap3d && (
        <div className="notice">Unit <b>{added}</b> was added. Put it on the 3D map: link it to a piece of the building or draw its outline.
          <span className="row"><button onClick={() => onMap3d(added)}>Put on 3D map</button><button className="link" onClick={() => setAdded(null)}>Later</button></span></div>
      )}
      <CardTable>
        <thead><tr><th>Unit Number</th><th>Size (m²)</th><th>Base Rent</th><th>Rent with VAT</th><th>Status</th><th>Floor</th><th>Tenant</th><th>Actions</th></tr></thead>
        <tbody>{data?.map((u) => (
          <tr key={u.id}>
            <td>{u.unitNumber}</td><td>{u.sizeM2 ?? '—'}</td><td>{u.baseRent.toFixed(2)}</td><td>{u.rentWithVat.toFixed(2)}</td>
            <td className="key"><Badge value={u.status} /></td><td>{u.floorName}</td><td>{u.tenantName ?? '—'}</td>
            <td className="actions">
              <button className="link" onClick={() => setEdit({ id: u.id, floorId: floors.data?.find((f) => f.floorKey === u.floorKey)?.id ?? '', unitNumber: u.unitNumber, sizeM2: u.sizeM2?.toString() ?? '', rentGross: String(u.rentWithVat), equipment: u.equipment ?? '', problems: u.problems ?? '', underMaintenance: u.status === 'under_maintenance', shopType: u.shopType ?? '' })}>Edit</button>
              <button className="link danger" onClick={() => remove(u)}>Delete</button>
              <button className="link" onClick={() => setDetails(u)}>Details</button>
              {onMap3d && <button className="link" onClick={() => onMap3d(u.unitNumber)}>3D map</button>}
            </td>
          </tr>
        ))}</tbody>
      </CardTable>
      {details && (
        <Modal title="Unit Details" onClose={() => setDetails(null)}>
          <dl className="details">
            <dt>Unit Number</dt><dd>{details.unitNumber}</dd>
            <dt>Size</dt><dd>{details.sizeM2 ? `${details.sizeM2} m²` : 'N/A'}</dd>
            <dt>Status</dt><dd><Badge value={details.status} /></dd>
            <dt>Rent with VAT</dt><dd>{etb(details.rentWithVat)} (base {etb(details.baseRent)})</dd>
            <dt>Shown in 3D as</dt><dd>{isShopKind(details.shopType) ? SHOP_KINDS[details.shopType] : 'not said: an example is shown'}</dd>
            <dt>Available Equipments</dt><dd>{details.equipment || 'not specified'}</dd>
            <dt>Problems</dt><dd>{details.problems || 'not specified'}</dd>
            <dt>Rented Date</dt><dd>{details.rentedDate ? `${details.rentedDate} · ${ethLabel(details.rentedDate)}` : '—'}</dd>
          </dl>
        </Modal>
      )}
      {edit && (
        <Modal title={edit.id ? `Edit unit ${edit.unitNumber}` : 'Add unit'} onClose={() => setEdit(null)}>
          <Field label="Floor"><select value={edit.floorId} onChange={(e) => setEdit({ ...edit, floorId: e.target.value })}>
            {floors.data?.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select></Field>
          <Field label="Unit Number*" hint="Keep leading zeros, e.g. 003"><input value={edit.unitNumber} onChange={(e) => setEdit({ ...edit, unitNumber: e.target.value })} /></Field>
          <Field label="Size (m²)" hint="At least 1 m²"><input type="number" step="0.01" value={edit.sizeM2} onChange={(e) => setEdit({ ...edit, sizeM2: e.target.value })} /></Field>
          <Field label="Rent with VAT (ETB)*"><input type="number" step="0.01" value={edit.rentGross} onChange={(e) => setEdit({ ...edit, rentGross: e.target.value })} /></Field>
          <Field label="Shown in 3D as" hint="What people see when they walk up to this unit in the 3D"><select value={edit.shopType} onChange={(e) => setEdit({ ...edit, shopType: e.target.value })}>
            <option value="">Not said: show an example</option>
            {Object.entries(SHOP_KINDS).map(([k, name]) => <option key={k} value={k}>{name}</option>)}
          </select></Field>
          <Field label="Available Equipments"><input value={edit.equipment} onChange={(e) => setEdit({ ...edit, equipment: e.target.value })} /></Field>
          {edit.underMaintenance
            ? <Field label="Reason for maintenance*" hint="Asked when a unit is put under maintenance — fix it before renting again"><input value={edit.problems} onChange={(e) => setEdit({ ...edit, problems: e.target.value })} placeholder="e.g. water leak in the ceiling" /></Field>
            : <Field label="Problems"><input value={edit.problems} onChange={(e) => setEdit({ ...edit, problems: e.target.value })} /></Field>}
          <label className="check"><input type="checkbox" checked={edit.underMaintenance} onChange={(e) => setEdit({ ...edit, underMaintenance: e.target.checked })} /> Under maintenance</label>
          <ErrorBox error={err} />
          <button onClick={save}>Save</button>
        </Modal>
      )}
    </section>
  );
}
