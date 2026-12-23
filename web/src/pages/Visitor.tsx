import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Bounds, OrbitControls } from '@react-three/drei';
import type { Box3 } from 'three';
import { Icon } from '../icons';
import { etb } from '../lib/format';
import type { Branding } from '../lib/types';
import { Building, LOOKS, SiteLayer, type DisplayStatus, type MapLink, type MapShape, type Pick } from '../three/Building';
import { Lights } from '../three/light';
import { SkyDome } from '../three/Night';
import { Picture } from '../three/Picture';
import { ModelProgress, Stage } from '../three/Stage';
import { MapBy, useSite } from '../three/ViewHud';
import { RefitOnExit } from '../three/Walk';
import type { Side } from '../three/rooms';
import { isShopKind, type ShopKind } from '../three/shopKinds';
import { InPerson, LiftStrip, ModelCredits, ShownAs, WalkPanel, useWalk } from '../three/WalkPanel';
import { ErrorBox, ModelBoundary } from '../ui';

/**
 * Future tenants: opened by scanning a QR code (link /#visit=<token>). No staff account; the token is exchanged for a
 * short read-only "visitor" session that only reaches /visitor/overview (free shops, sizes, contact, parking; rents only when
 * the admin turns on "Show rent prices on the QR page", otherwise "Call for price").
 * Picked layout: the 3D fills the screen, the free-shop list is a bottom sheet on a phone and a side panel on a computer.
 */
interface Overview {
  company: { name: string; tagline: string | null; contactPhone: string | null; contactNote: string | null; showRent?: boolean };
  building: { code: string; name: string };
  model: { url: string; geometrySource: string } | null;
  map?: { links: MapLink[]; shapes: MapShape[] };
  floors: { floorKey: string; name: string; total: number; free: number }[];
  units: { unitNumber: string; floorKey: string; floorName: string; available: boolean; sizeM2: number | null; rentWithVat: number | null; shopType?: string | null }[];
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
  // Walk inside at eye level from the main door, by day or night (three/Walk.tsx, three/Night.tsx)
  const walk = useWalk();
  const [sides, setSides] = useState<Side[]>([]);   // where the chosen shop can be seen from in person: its doors, inside
  const [night, setNight] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  // the streets round the building come after it, once it is on the screen
  const [shown, setShown] = useState(false), [above, setAbove] = useState<Box3 | null>(null);
  const siteUrl = useSite(o?.model, shown), back = LOOKS.find((l) => l.id === (night ? 'night' : 'soft'))!;

  useEffect(() => {
    (async () => {
      try {
        if (token) {
          const r = await vfetch<{ token: string }>('/auth/qr', { method: 'POST', body: JSON.stringify({ token }) });
          sessionStorage.setItem(KEY, r.token);
          history.replaceState(null, '', `${location.pathname}#visit`);   // the QR token leaves the address bar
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
  const shops = useMemo<Record<string, ShopKind>>(() => Object.fromEntries((o?.units ?? []).flatMap((u) => (isShopKind(u.shopType) ? [[u.unitNumber, u.shopType]] : []))), [o]);
  const kinds = useMemo(() => ({ ...shops, ...walk.tried }), [shops, walk.tried]);
  const free = (o?.units ?? []).filter((u) => u.available && (!floor || u.floorKey === floor));
  const sel = pick?.kind === 'unit' ? o?.units.find((u) => u.unitNumber === pick.unitNumber) : null;
  const choose = (n: string, fk: string) => setPick({ kind: 'unit', unitNumber: n, floorKey: fk });

  const [sheet, setSheet] = useState<'peek' | 'open'>('peek');
  const inPerson = sel && sides.length > 0 ? <InPerson unit={sel.unitNumber} floorKey={sel.floorKey} sides={sides} label={walk.walking ? `Shop ${sel.unitNumber}` : 'See it in person'}
    onGo={(u, s) => { setSheet('peek'); walk.visit(u, s); }} /> : null;
  const price = (u: { rentWithVat: number | null }) => (u.rentWithVat != null ? `${etb(u.rentWithVat)} / month` : 'Call for price');
  const freeCount = (o?.units ?? []).filter((u) => u.available).length;
  const name = o?.company.name ?? branding?.company.name ?? '';

  const list = o && (
    <>
      <div className="toolbar">
        <h2>Free shops</h2>
        <select value={floor} aria-label="Floor" onChange={(e) => { setFloor(e.target.value); setPick(null); }}>
          <option value="">All floors</option>
          {o.floors.map((f) => <option key={f.floorKey} value={f.floorKey}>{f.name} ({f.free} free)</option>)}
        </select>
      </div>
      <div className="shop-list">
        {free.map((u) => (
          <button key={u.unitNumber} className={`shop ${sel?.unitNumber === u.unitNumber ? 'sel' : ''}`} onClick={() => { choose(u.unitNumber, u.floorKey); setFloor(u.floorKey); setSheet('peek'); }}>
            <b>Shop {u.unitNumber}</b><small>{u.floorName}{u.sizeM2 ? ` · ${u.sizeM2} m²` : ''}</small><small className={u.rentWithVat == null ? 'cfp' : ''}>{price(u)}</small>
          </button>
        ))}
        {free.length === 0 && <p className="muted">No free shops on this floor right now.</p>}
      </div>
      {o.parking && (
        <div className="park-note">
          <b>Parking for visitors</b>
          <p>{o.parking.freeMinutes ? `First ${o.parking.freeMinutes} minutes free, then ` : ''}{etb(o.parking.firstHour)} the first hour
            {o.parking.perExtraHour ? `, ${etb(o.parking.perExtraHour)} each extra hour` : ''}{o.parking.dailyMax ? `, never more than ${etb(o.parking.dailyMax)} a day` : ''}.
            {o.parking.telebirrMerchant ? <> Pay cash or with <b>telebirr</b> (merchant {o.parking.telebirrMerchant}).</> : ' Pay at the exit.'}
            {' '}Tenants get a parking pass for their registered car.</p>
        </div>
      )}
    </>
  );

  return (
    <div className={`app visitor ${o?.model ? 'stage-mode' : ''}`}>
      <header><b>{name}</b><span className="muted">{o ? `${freeCount} shop${freeCount === 1 ? '' : 's'} for rent` : 'Shops for rent'}</span></header>
      {err && <main><ErrorBox error={err} /></main>}
      {o && o.model && (
        <div className="v-stage">
          <div className={`canvas-wrap v-canvas${walk.walking ? ' walking' : ''}`} ref={stageRef} style={{ background: back.back }}>
            <ModelBoundary fallback={<div className="model-missing">The 3D view is not available on this device — the list of free shops has everything.</div>}>
              <Stage>
                <Lights mode={night ? 'night' : 'day'} />
                {(walk.walking || night) && <SkyDome night={night} />}
                <Suspense fallback={null}>
                  <Bounds fit clip observe={!walk.walking} margin={1.05}>
                    <Building url={o.model.url} links={o.map?.links} shapes={o.map?.shapes} status={status} palette={PALETTE} selected={pick} cutawayAbove={floor || null} hideShell
                      look={night ? 'night' : 'soft'} walk={walk.req} onWalk={walk.onAt} kinds={kinds} onSides={setSides} onShown={() => setShown(true)} onInfo={(i) => setAbove(i.above)}
                      onPick={(p) => setPick(p && p.kind === 'unit' && status[p.unitNumber] === 'free' ? p : null)} />
                    <RefitOnExit walking={walk.walking} />
                  </Bounds>
                </Suspense>
                {siteUrl && above && <Suspense fallback={null}><SiteLayer url={siteUrl} around={above} bg={back.bg} /></Suspense>}
                {!walk.walking && <OrbitControls makeDefault />}
                <Picture night={night} walking={walk.walking} />
              </Stage>
              <ModelProgress url={o.model.url} />
            </ModelBoundary>
            {!walk.walking && <div className="v-legend"><span style={{ color: PALETTE.free }}>■</span> Green = free · tap one
              {o.model.geometrySource === 'rough' && <span className="badge approx">Approximate 3D</span>}</div>}
            {!walk.walking && (
              <div className="v-tools">
                <button className="ico" onClick={walk.home} title="See the mall as you would in person: start at the main door and tap the floor to walk"><Icon name="walk" size={16} />Walk inside</button>
                <button className="ico secondary" onClick={() => setNight(!night)} aria-pressed={night}><Icon name={night ? 'sun' : 'moon'} size={15} />{night ? 'Day' : 'Night'}</button>
              </div>
            )}
            {siteUrl && !walk.walking && <MapBy />}
            {walk.walking && <>
              <LiftStrip floors={o.floors} current={walk.floor} onLift={walk.lift} />
              <WalkPanel floorName={o.floors.find((f) => f.floorKey === walk.floor)?.name} unit={walk.unit} night={night} onNight={() => setNight(!night)}
                onHome={walk.home} onStop={walk.stop} fullScreenOf={stageRef}>
                {walk.open && walk.floor && <ShownAs unit={walk.open} floorKey={walk.floor} stored={shops[walk.open]} tried={walk.tried[walk.open]} example={walk.example} onTry={walk.show} />}
                {inPerson}</WalkPanel>
              <ModelCredits />
            </>}
          </div>
          <aside className={`v-sheet ${sheet}`} aria-label="Free shops">
            <button className="v-handle" aria-expanded={sheet === 'open'} onClick={() => setSheet(sheet === 'open' ? 'peek' : 'open')}>
              <i aria-hidden="true" /><span>{sheet === 'open' ? 'Show the 3D' : `See all ${freeCount} free shops`}</span>
            </button>
            <div className="v-sheet-body">
              {sel ? (
                <div className="v-sel">
                  <h3>Shop {sel.unitNumber} <span className="badge b-free">free</span></h3>
                  <p>{sel.floorName}{sel.sizeM2 ? ` · ${sel.sizeM2} m²` : ''} · <b>{sel.rentWithVat != null ? `${etb(sel.rentWithVat)} / month incl. 15% VAT` : 'Call for price'}</b></p>
                  {!walk.walking && inPerson}
                </div>
              ) : <p className="muted v-hint">Tap a green shop in the 3D, or pick one from the list.</p>}
              <Contact o={o} unit={sel?.unitNumber} />
              {list}
            </div>
          </aside>
        </div>
      )}
      {o && !o.model && <main><Contact o={o} />{list}</main>}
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
