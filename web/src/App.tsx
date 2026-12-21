import { lazy, Suspense, useState, useEffect } from 'react';
import { api, getToken, setToken } from './lib/api';
import { useLoad } from './lib/useLoad';
import { Floors } from './pages/Floors';
import { Login } from './pages/Login';
import { Parking } from './pages/Parking';
import { Penalties } from './pages/Penalties';
import { Settings } from './pages/Settings';
import { Tenants } from './pages/Tenants';
import { Units } from './pages/Units';

const Dashboard = lazy(() => import('./pages/Dashboard').then((m) => ({ default: m.Dashboard })));
const Visitor = lazy(() => import('./pages/Visitor').then((m) => ({ default: m.Visitor })));

// The 3D building is the admin's home page ("Dashboard"); #building still opens it for old links.
const PAGES = { dashboard: 'Dashboard', tenants: 'Tenants', units: 'Units', floors: 'Floors', penalties: 'Punishments', parking: 'Parking', settings: 'Settings' } as const;
type Page = keyof typeof PAGES;

interface Me { user: { username: string; role: string }; company: { name: string; today: string }; todayEth: string }

function Shell() {
  const h = location.hash.slice(1);
  const initial: Page = h === 'building' ? 'dashboard' : (h as Page) in PAGES ? (h as Page) : 'dashboard';
  const [page, setPage] = useState<Page>(initial);
  const [menu, setMenu] = useState(false);     // phone: ☰ opens the page list from the side
  const [tenantFilter, setTenantFilter] = useState('all');
  const [mapUnit, setMapUnit] = useState<string | null>(null); // Units → "Put on 3D map" opens the editor on that unit
  const me = useLoad(() => api<Me>('/me'), []);
  useEffect(() => { if (me.data) document.title = `${me.data.company.name} — Property`; }, [me.data]);
  const go = (p: Page) => { if (p !== 'dashboard') setMapUnit(null); setPage(p); location.hash = p; window.scrollTo(0, 0); };
  const pages = (Object.keys(PAGES) as Page[]).filter((p) => p !== 'settings' || me.data?.user.role === 'admin');
  return (
    <div className="app">
      <header>
        <button className="menu-btn" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(true)}>☰</button>
        <b>{me.data?.company.name ?? ''}</b>
        <nav>{pages.map((p) => <button key={p} className={p === page ? 'active' : 'link'} onClick={() => go(p)}>{PAGES[p]}</button>)}</nav>
        <span className="muted">{me.data ? `${me.data.todayEth} · ${me.data.company.today} · ${me.data.user.username} (${me.data.user.role})` : ''}</span>
        <button className="link" onClick={() => { setToken(null); location.hash = ''; location.reload(); }}>Logout</button>
      </header>
      {menu && (
        <div className="drawer-back" onClick={() => setMenu(false)}>
          <nav className="drawer" aria-label="All pages" onClick={(e) => e.stopPropagation()}>
            {pages.map((p) => (
              <button key={p} className={p === page ? 'active' : 'link'} onClick={() => { go(p); setMenu(false); }}>{PAGES[p]}</button>
            ))}
            <button className="link" onClick={() => { setToken(null); location.hash = ''; location.reload(); }}>Logout</button>
          </nav>
        </div>
      )}
      <main>
        {page === 'dashboard' && <Suspense fallback={<p>Loading 3D…</p>}><Dashboard key={mapUnit ?? ''} editUnit={mapUnit} canEdit={['admin', 'manager'].includes(me.data?.user.role ?? '')}
          onOpenTenants={() => { setTenantFilter('late'); go('tenants'); }} /></Suspense>}
        {page === 'tenants' && <Tenants key={tenantFilter} initialFilter={tenantFilter} />}
        {page === 'units' && <Units onMap3d={['admin', 'manager'].includes(me.data?.user.role ?? '') ? (n) => { setMapUnit(n); go('dashboard'); } : undefined} />}
        {page === 'floors' && <Floors />}
        {page === 'penalties' && <Penalties />}
        {page === 'parking' && <Parking />}
        {page === 'settings' && <Settings />}
      </main>
    </div>
  );
}

export function App() {
  const [authed, setAuthed] = useState(!!getToken());
  // QR code for future tenants: /#visit=<token> (and /#visit after the token was exchanged)
  const visit = location.hash.match(/^#visit(?:=([A-Za-z0-9_-]{24,64}))?$/);
  if (visit) return <Suspense fallback={<p style={{ padding: 16 }}>Loading…</p>}><Visitor token={visit[1] ?? null} /></Suspense>;
  return authed ? <Shell /> : <Login onDone={() => setAuthed(true)} />;
}
