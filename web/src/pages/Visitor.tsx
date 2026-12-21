import { Suspense, useEffect, useMemo, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Bounds, OrbitControls } from '@react-three/drei';
import { etb } from '../lib/format';
import type { Branding } from '../lib/types';
import { Building, type DisplayStatus, type MapLink, type MapShape, type Pick } from '../three/Building';
import { ErrorBox, ModelBoundary } from '../ui';

/**
 * Future tenants: opened by scanning a QR code (link /#visit=<token>). No staff account; the token is exchanged for a
 * short read-only "visitor" session that only reaches /visitor/overview (free shops, sizes, rents, contact, parking).
 * Pick: big 3D, list in a bottom sheet; rent hidden — "Call for price".
 */
interface Overview {
  company: { name: string; tagline: string | null; contactPhone: string | null; contactNote: string | null };
  building: { code: string; name: string };
  model: { url: string; geometrySource: string } | null;
  map?: { links: MapLink[]; shapes: MapShape[] };
  floors: { floorKey: string; name: string; total: number; free: number }[];
  units: { unitNumber: string; floorKey: string; floorName: string; available: boolean; sizeM2: number | null; rentWithVat: number | null }[];
  parking: { freeMinutes: number; firstHour: number; perExtraHour: number | null; dailyMax: number | null; capacity: number | null; telebirrMerchant: string | null } | null;
}

const KEY = 'destabet.visitor';
const PALETTE = { free: '#22a35a', unknown: '#d5dae2' };

async function vfetch<T>(path: string, init?: RequestInit): Promise<T> {
  const t = sessionStorage.getItem(KEY);
  const res = await fetch(`/api/v1${path}`, { ...init, headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.message ?? res.statusText), { status: res.status });
  return data as T;
}

export function Visitor({ token }: { token: string | null }) {
  const [o, setO] = useState<Overview | null>(null);
  const [branding, setBranding] = useState<Branding | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [floor, setFloor] = useState<string>('');

  useEffect(() => {
    (async () => {
      try {
        if (token) {
          const r = await vfetch<{ token: string }>('/auth/qr', { method: 'POST', body: JSON.stringify({ token }) });
          sessionStorage.setItem(KEY, r.token);
          // Keep the QR token in the address bar: it is a public poster token, and copying/sharing
          // the URL (or reopening it later) must keep working. Stripping it broke shared links.
        }
        if (!sessionStorage.getItem(KEY)) throw new Error('Scan the QR code at the mall to see the free shops.');
        const ov = await vfetch<Overview>('/visitor/overview');
        setO(ov);
        document.title = `${ov.company.name} — shops for rent`;
      } catch (e) {
        if ((e as { status?: number }).status === 401) sessionStorage.removeItem(KEY);
        setErr((e as Error).message);
      }
      fetch('/api/v1/public/branding').then((r) => r.json()).then(setBranding).catch(() => {});
    })();
  }, [token]);

  const status = useMemo(() => Object.fromEntries((o?.units ?? []).map((u) => [u.unitNumber, (u.available ? 'free' : 'unknown') as DisplayStatus])), [o]);
  const free = (o?.units ?? []).filter((u) => u.available && (!floor || u.floorKey === floor));
  const sel = pick?.kind === 'unit' ? o?.units.find((u) => u.unitNumber === pick.unitNumber) : null;
  const choose = (n: string, fk: string) => setPick({ kind: 'unit', unitNumber: n, floorKey: fk });
  const totalFree = (o?.units ?? []).filter((u) => u.available).length;

  return (
    <div className="app visitor visitor-big">
      <header><b>{o?.company.name ?? branding?.company.name ?? ''}</b><span className="muted">Shops for rent</span></header>
      <main>
        <ErrorBox error={err} />
        {o && (
          <>
            {o.model ? (
              <>
                <div className="visitor-stage">
                  <ModelBoundary fallback={<div className="model-missing">The 3D view is not available on this device — the list of free shops below has everything.</div>}>
                    <Canvas camera={{ position: [30, 25, 30], fov: 45 }} dpr={[1, 2]} gl={{ antialias: true }}>
                      <hemisphereLight args={['#ffffff', '#b9c2cf', 0.6]} />
                      <ambientLight intensity={0.45} />
                      <directionalLight position={[20, 40, 10]} intensity={1.2} />
                      <Suspense fallback={null}>
                        <Bounds fit clip observe margin={1.2}>
                          <Building url={o.model.url} links={o.map?.links} shapes={o.map?.shapes} status={status} palette={PALETTE} selected={pick} cutawayAbove={floor || null} hideShell
                            onPick={(p) => setPick(p && p.kind === 'unit' && status[p.unitNumber] === 'free' ? p : null)} />
                        </Bounds>
                      </Suspense>
                      <OrbitControls makeDefault />
                    </Canvas>
                  </ModelBoundary>
                  {o.model.geometrySource === 'rough' && <span className="badge approx visitor-badge">Approximate 3D — visit to see the real shop</span>}
                </div>
                <section className="sheet visitor-sheet">
                  <div className="grab" />
                  <div className="sheet-head">
                    <b>{totalFree} free {totalFree === 1 ? 'shop' : 'shops'}{floor ? ` · ${free.length} on this floor` : ''}</b>
                    <select value={floor} onChange={(e) => { setFloor(e.target.value); setPick(null); }} aria-label="Floor">
                      <option value="">All floors</option>
                      {o.floors.map((f) => <option key={f.floorKey} value={f.floorKey}>{f.name} ({f.free} free)</option>)}
                    </select>
                  </div>
                  <p className="muted" style={{ margin: '2px 0 6px', fontSize: 12 }}><span style={{ color: PALETTE.free }}>■</span> Green = free. Tap a green shop in 3D, or pick one below.</p>
                  {free.length === 0 && <p className="muted">No free shops on this floor right now.</p>}
                  <div className="sheet-list">
                    {free.map((u) => (
                      <button key={u.unitNumber} className={`sheet-row${sel?.unitNumber === u.unitNumber ? ' sel' : ''}`} onClick={() => choose(u.unitNumber, u.floorKey)}>
                        <b>Shop {u.unitNumber}</b><small>{u.floorName}{u.sizeM2 ? ` · ${u.sizeM2} m²` : ''}</small><span>Call for price</span>
                      </button>
                    ))}
                  </div>
                  {sel && (
                    <div className="sheet-sel">
                      <h3>Shop {sel.unitNumber} <span className="badge b-free">free</span></h3>
                      <p style={{ margin: '2px 0' }}>{sel.floorName}{sel.sizeM2 ? ` · ${sel.sizeM2} m²` : ''} · <b>Call for price</b></p>
                      <Contact o={o} unit={sel.unitNumber} />
                    </div>
                  )}
                  {o.parking && (
                    <p className="muted" style={{ fontSize: 12, margin: '8px 0 0' }}>
                      Parking: {o.parking.freeMinutes ? `first ${o.parking.freeMinutes} min free, then ` : ''}{etb(o.parking.firstHour)} first hour
                      {o.parking.perExtraHour ? `, ${etb(o.parking.perExtraHour)} each extra hour` : ''}{o.parking.dailyMax ? `, max ${etb(o.parking.dailyMax)} a day` : ''}. Pay at the exit.
                    </p>
                  )}
                </section>
              </>
            ) : (
              <>
                <div className="kpis">
                  <div className="kpi good"><b>{totalFree}</b><span>shops free now</span></div>
                  {o.floors.filter((f) => f.free > 0).slice(0, 4).map((f) => <div key={f.floorKey} className="kpi"><b>{f.free}</b><span>free on {f.name}</span></div>)}
                </div>
                <div className="shop-list">
                  {free.map((u) => (
                    <button key={u.unitNumber} className={`shop ${sel?.unitNumber === u.unitNumber ? 'sel' : ''}`} onClick={() => choose(u.unitNumber, u.floorKey)}>
                      <b>Shop {u.unitNumber}</b><small>{u.floorName}{u.sizeM2 ? ` · ${u.sizeM2} m²` : ''}</small><small>Call for price</small>
                    </button>
                  ))}
                </div>
                <Contact o={o} />
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function Contact({ o, unit }: { o: Overview; unit?: string }) {
  const c = o.company;
  if (!c.contactPhone && !c.contactNote) return null;
  return (
    <div className="contact">
      <b>Interested{unit ? ` in shop ${unit}` : ''}?</b>
      {c.contactNote && <p style={{ margin: '4px 0' }}>{c.contactNote}</p>}
      {c.contactPhone && <a className="call" href={`tel:${c.contactPhone}`}>Call {c.contactPhone}</a>}
    </div>
  );
}
