import { useState } from 'react';
import { api } from '../lib/api';
import type { Floor } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { ErrorBox, Field, Modal, CardTable } from '../ui';

export function Floors() {
  const { data, error, reload } = useLoad(() => api<Floor[]>('/floors'), []);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ floorKey: '', name: '', sortOrder: 5 });
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    try { await api('/floors', { method: 'POST', body: form }); setAdding(false); reload(); } catch (e) { setErr((e as Error).message); }
  }
  return (
    <section>
      <div className="toolbar"><h2>Floor List</h2><button onClick={() => setAdding(true)}>+ Add</button></div>
      <ErrorBox error={error} />
      <CardTable>
        <thead><tr><th>Floor Name</th><th>Total Units</th><th>Rented Units</th><th>Free Units</th><th>Under Maintenance</th></tr></thead>
        <tbody>{data?.map((f) => (
          <tr key={f.id}><td>{f.name}</td><td>{f.totalUnits}</td><td>{f.rentedUnits}</td><td className="key">{f.freeUnits}</td><td>{f.underMaintenance}</td></tr>
        ))}</tbody>
      </CardTable>
      {adding && (
        <Modal title="Add Floor" onClose={() => setAdding(false)}>
          <Field label="Floor key (3D: FLR_<key>)" hint="ground, 1, 2 … or b1"><input value={form.floorKey} onChange={(e) => setForm({ ...form, floorKey: e.target.value })} /></Field>
          <Field label="Name"><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Sort order"><input type="number" value={form.sortOrder} onChange={(e) => setForm({ ...form, sortOrder: Number(e.target.value) })} /></Field>
          <ErrorBox error={err} />
          <button onClick={save}>Save</button>
        </Modal>
      )}
    </section>
  );
}
