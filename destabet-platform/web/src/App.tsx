import { lazy, Suspense, useState, useEffect } from 'react';
import { getMe, getToken, setToken } from './lib/api';
import { fetchEarly, firstCompany } from './lib/first';
import { useLoad } from './lib/useLoad';
import { Icon, type IconName } from './icons';
import { QuickSearch, type Jump } from './QuickSearch';
import { BarFallback, Toaster, TopBar } from './ui';
const Assets = lazy(() => import('./pages/Assets').then((m) => ({ default: m.Assets })));
const Floors = lazy(() => import('./pages/Floors').then((m) => ({ default: m.Floors })));
const MoneyOut = lazy(() => import('./pages/MoneyOut').then((m) => ({ default: m.MoneyOut })));
const Parking = lazy(() => import('./pages/Parking').then((m) => ({ default: m.Parking })));
const Penalties = lazy(() => import('./pages/Penalties').then((m) => ({ default: m.Penalties })));
const Reports = lazy(() => import('./pages/Reports').then((m) => ({ default: m.Reports })));
const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })));
const Tenants = lazy(() => import('./pages/Tenants').then((m) => ({ default: m.Tenants })));
const Units = lazy(() => import('./pages/Units').then((m) => ({ default: m.Units })));
const Utility = lazy(() => import('./pages/Utility').then((m) => ({ default: m.Utility })));
import { Login } from './pages/Login';

const Dashboard = lazy(() => import('./pages/Dashboard').then((m) => ({ default: m.Dashboard })));
const Visitor = lazy(() => import('./pages/Visitor').then((m) => ({ default: m.Visitor })));

// The 3D building is the admin's home page ("Dashboard"); #building still opens it for old links.
const PAGES = {
  dashboard: 'Dashboard', tenants: 'Tenants', units: 'Units', floors: 'Floors', penalties: 'Punishments', utility: 'Utility',
  money: 'Money out', reports: 'Reports', parking: 'Parking', assets: 'Assets', settings: 'Settings',
} as const;
type Page = keyof typeof PAGES;
const ICON: Record<Page, IconName> = {
  dashboard: 'dashboard', tenants: 'tenants', units: 'units', floors: 'floors', penalties: 'penalties', utility: 'utility',
  money: 'money', reports: 'reports', parking: 'parking', assets: 'assets', settings: 'settings',
};
// Menu groups, like the old system's side menu (Asset, Utility, Communication, Reports …), in one order everywhere.
const GROUPS: { name: string; pages: Page[] }[] = [
  { name: 'Overview', pages: ['dashboard'] },
  { name: 'Property', pages: ['tenants', 'units', 'floors'] },
  { name: 'Money', pages: ['utility', 'penalties', 'money', 'reports'] },
  { name: 'Operations', pages: ['parking', 'assets'] },
  { name: 'Admin', pages: ['settings'] },
];
// Words people use for each page (the old system's names too), so the search box finds "water", "expense", "car" …
const WORDS: Record<Page, string> = {
  dashboard: 'dashboard home 3d building map floors', tenants: 'tenants tenant renter lease rent payment receipt contract documents',
  units: 'units unit shop office room owner owners', floors: 'floors floor level', penalties: 'punishments penalty penalties fine late',
  utility: 'utility bill bills water electricity service meter', money: 'money expense expenses supplier petty cash purchase government',
  reports: 'reports report summary statement', parking: 'parking car cars vehicle gate plate', assets: 'assets asset item items maintenance repair return',
  settings: 'settings look theme sms qr photos profile',
};
const MONEY_VIEW = ['admin', 'manager', 'accountant', 'auditor'];
const canSee = (p: Page, role: string | undefined) =>
  p === 'settings' ? role === 'admin' : p === 'money' || p === 'reports' ? MONEY_VIEW.includes(role ?? '') : true;

function Shell() {
  const h = location.hash.slice(1);
  const initial: Page = h === 'building' ? 'dashboard' : (h as Page) in PAGES ? (h as Page) : 'dashboard';
  const [page, setPage] = useState<Page>(initial);
  const [tenantFilter, setTenantFilter] = useState('all');
  const [menu, setMenu] = useState(false); // phone: ☰ opens the page list from the side
  const [mapUnit, setMapUnit] = useState<string | null>(null); // Units → "Put on 3D map" opens the editor on that unit
  const [jumpQ, setJumpQ] = useState(''); // search box → Tenants / Units opened already searched for that name or unit
  const me = useLoad(getMe, []);
  useEffect(() => { if (me.data) document.title = `${me.data.company.name} — Property`; }, [me.data]);
  const go = (p: Page, q = '') => { if (p !== 'dashboard') setMapUnit(null); setJumpQ(q); setMenu(false); setPage(p); location.hash = p; window.scrollTo(0, 0); };
  const jump = (j: Jump) => (j.kind === 'page' ? go(j.page as Page) : j.kind === 'tenant' ? go('tenants', j.name) : go('units', j.unitNumber));
  useEffect(() => { if (!menu) return; const k = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [menu]);
  const role = me.data?.user.role;
  const groups = GROUPS.map((g) => ({ ...g, pages: g.pages.filter((p) => canSee(p, role)) })).filter((g) => g.pages.length);
  const logout = () => { setToken(null); location.hash = ''; location.reload(); };
  const canProperty = ['admin', 'manager'].includes(role ?? '');
  const searchPages = groups.flatMap((g) => g.pages).map((p) => ({ key: p, name: PAGES[p], words: WORDS[p] }));
  return (
    <div className="app with-side">
      <aside className="side" aria-label="Pages">
        <div className="brand"><i /><div><b>{me.data?.company.name ?? ''}</b><small>Property management</small></div></div>
        {groups.map((g) => (
          <div key={g.name} role="group" aria-label={g.name}>
            <div className="grp">{g.name}</div>
            {g.pages.map((p) => (
              <button key={p} className={`nav ${p === page ? 'on' : ''}`} aria-current={p === page ? 'page' : undefined} onClick={() => go(p)}>
                <Icon name={ICON[p]} />{PAGES[p]}
              </button>
            ))}
          </div>
        ))}
        <div className="side-foot">
          <span>{me.data ? `${me.data.user.username} · ${me.data.user.role}` : ''}</span>
          <button onClick={logout}><Icon name="logout" size={16} />Logout</button>
        </div>
      </aside>
      <div className="content">
        <header>
          <button className="menu-btn" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(true)}>☰</button>
          <b className="crumb">{PAGES[page]}</b>
          <div className="bar-search"><QuickSearch pages={searchPages} onJump={jump} /></div>
          <span className="when">{me.data ? `${me.data.todayEth} · ${me.data.company.today}` : ''}</span>
        </header>
        {menu && (
          <div className="drawer-backdrop" onClick={() => setMenu(false)}>
            <nav className="drawer" aria-label="Pages" onClick={(e) => e.stopPropagation()}>
              <div className="drawer-head"><b>{me.data?.company.name ?? ''}</b><button className="link" aria-label="Close menu" onClick={() => setMenu(false)}>✕</button></div>
              <QuickSearch pages={searchPages} onJump={jump} />
              {groups.map((g) => [
                <div key={`g-${g.name}`} className="grp">{g.name}</div>,
                ...g.pages.map((p) => (
                  <button key={p} className={`nav ${p === page ? 'on' : ''}`} aria-current={p === page ? 'page' : undefined} onClick={() => go(p)}>
                    <Icon name={ICON[p]} />{PAGES[p]}
                  </button>
                )),
              ])}
              <p className="muted">{me.data ? `${me.data.todayEth} · ${me.data.company.today}` : ''}<br />{me.data ? `${me.data.user.username} (${me.data.user.role})` : ''}</p>
              <button className="logout" onClick={logout}>Logout</button>
            </nav>
          </div>
        )}
        {/* "Opening a module: fade" (owner's pick): the new page fades in, about 0.25 s; none with "reduce motion" */}
        <main key={page} className="page-in">
          <Suspense fallback={<BarFallback />}>
          {page === 'dashboard' && <Suspense fallback={<BarFallback />}><Dashboard key={mapUnit ?? ''} editUnit={mapUnit} canEdit={canProperty}
            onOpenTenants={() => { setTenantFilter('late'); go('tenants'); }} /></Suspense>}
          {page === 'tenants' && <Tenants key={`${tenantFilter}|${jumpQ}`} initialFilter={tenantFilter} initialSearch={jumpQ} role={role ?? ''} />}
          {page === 'units' && <Units key={jumpQ} initialSearch={jumpQ} role={role ?? ''} onMap3d={canProperty ? (n) => { setMapUnit(n); go('dashboard'); } : undefined} />}
          {page === 'floors' && <Floors />}
          {page === 'penalties' && <Penalties />}
          {page === 'utility' && <Utility role={role ?? ''} />}
          {page === 'money' && <MoneyOut role={role ?? ''} />}
          {page === 'reports' && <Reports companyName={me.data?.company.name ?? ''} />}
          {page === 'parking' && <Parking companyName={me.data?.company.name ?? ''} />}
          {page === 'assets' && <Assets role={role ?? ''} />}
          {page === 'settings' && <Settings />}
          </Suspense>
        </main>
      </div>
    </div>
  );
}

// A start on a page with the 3D building: its parts come side by side, not one after the other.
{
  const h = location.hash.slice(1), visit = h.startsWith('visit'), home = !visit && !!getToken() && (h === 'dashboard' || !(h in PAGES));
  if (home) for (const part of [import('./pages/Dashboard'), import('./pages/Building3D')]) part.catch(() => {});   // the page itself says so when one fails
  if (home || visit || !getToken()) void firstCompany().then((c) => { if (c?.model) fetchEarly(c.model.url); });
}

export function App() {
  const [authed, setAuthed] = useState(!!getToken());
  // QR code for future tenants: /#visit=<token> (and /#visit after the token was exchanged)
  const visit = location.hash.match(/^#visit(?:=([A-Za-z0-9_-]{24,64}))?$/);
  return (
    <>
      <TopBar />
      {visit ? <Suspense fallback={<BarFallback />}><Visitor token={visit[1] ?? null} /></Suspense>
        : authed ? <><Shell /><Toaster /></> : <Login onDone={() => setAuthed(true)} />}
    </>
  );
}
