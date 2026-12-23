import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { nextNumber } from '../lib/unitNumber';
import { SHOP_KINDS } from '../three/shopKinds';
import type { UnitRow } from './MapEditor';

/** What the server needs for a new unit. No size = as drawn. */
export interface NewUnitValues { unitNumber: string; sizeM2?: number | null; rentGross: number; shopType: string | null }

/**
 * What makes a finished drawing a unit: its number (the next free one is filled in) and its size (as drawn, until somebody
 * types another). Rent and business can be added now or later under Units.
 */
export function NewUnit({ id, floorKey, floorName, m2, units, names, parts, busy, onMake, children }: {
  id: string; floorKey: string; floorName: string; m2: number;
  units: UnitRow[];
  names: string[];                  // the pieces of the 3D model: such a number would show in two places
  parts: Record<string, string>;    // upper floors of shops on two floors → the shop
  busy: boolean;
  onMake: (v: NewUnitValues) => Promise<boolean>;
  children?: ReactNode;             // stands above the button
}) {
  const [typed, setTyped] = useState<{ number?: string; size?: string; rent?: string; type?: string }>({});
  const next = useMemo(() => nextNumber(floorKey, units, [...names, ...Object.keys(parts)]), [floorKey, units, names, parts]);
  const number = typed.number ?? next, size = typed.size ?? (m2 >= 1 ? m2.toFixed(1) : '');
  const other = units.find((u) => u.unitNumber === number);
  const wrong = !number ? 'Give it a number.' : other ? `${number} is taken: a unit on ${other.floorName}.` : parts[number] ? `${number} is the upper floor of ${parts[number]} on the 3D.` : null;
  async function make(e: FormEvent) {
    e.preventDefault();
    if (wrong || busy) return;
    const ok = await onMake({ unitNumber: number, rentGross: Number(typed.rent) || 0, shopType: typed.type || null,
      ...(typed.size === undefined ? {} : { sizeM2: typed.size === '' ? null : Number(typed.size) }) });
    if (ok) setTyped({});
  }
  return (
    <form className="new-unit" id={id} onSubmit={make}>
      <div className="row">
        <label className="field"><span>Number</span>
          <input value={number} maxLength={8} aria-invalid={!!wrong} autoComplete="off" spellCheck={false}
            onChange={(e) => setTyped({ ...typed, number: e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, '') })} /></label>
        <label className="field"><span>Size (m²)</span>
          <input type="number" min="1" step="any" value={size} placeholder="under 1" onChange={(e) => setTyped({ ...typed, size: e.target.value })} /></label>
      </div>
      {wrong ? <small className="neg" role="alert">{wrong}</small>
        : names.includes(number) ? <small>{number} is also a place on the 3D without a unit. That place will show as {number} too.</small>
          : <small>{typed.number === undefined ? `The next free number on ${floorName}` : `${number} is free`}; the size is {typed.size === undefined ? 'as drawn' : `typed (drawn: ${m2.toFixed(1)})`}.</small>}
      <div className="row">
        <label className="field"><span>Rent with VAT</span>
          <input type="number" min="0" step="0.01" value={typed.rent ?? ''} placeholder="a month" onChange={(e) => setTyped({ ...typed, rent: e.target.value })} /></label>
        <label className="field"><span>Kind of shop</span>
          <select value={typed.type ?? ''} onChange={(e) => setTyped({ ...typed, type: e.target.value })}>
            <option value="">Later</option>{Object.entries(SHOP_KINDS).map(([k, name]) => <option key={k} value={k}>{name}</option>)}
          </select></label>
      </div>
      {children}
      <button disabled={!!wrong || busy} title="Enter">Make it unit {number || '…'}</button>
    </form>
  );
}
