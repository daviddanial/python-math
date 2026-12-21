import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, setToken } from '../lib/api';
import type { Branding } from '../lib/types';
import { ErrorBox, Field } from '../ui';

const ModelSlide = lazy(() => import('../three/ModelSlide'));
const EVERY = 8000;      // picked: a new photo every 8 s, with a fade
const IDLE = 20000;      // after someone turns the 3D building, wait this long before moving on

/**
 * Full-screen slideshow behind the sign-in card: the admin's photos (up to 3, Settings → Company) plus, when a 3D model
 * is published and "Show 3D on login page" is on, one slide with the building in 3D that people can turn and zoom.
 * The 3D is only loaded when its slide comes up. Respects "reduce motion" (no automatic change).
 */
export function Slideshow({ branding }: { branding: Branding | null }) {
  const photos = branding?.photos ?? [];
  const model = branding?.model ?? null;
  const n = photos.length + (model ? 1 : 0);
  const [i, setI] = useState(0);
  const [seen3d, setSeen3d] = useState(false);
  const touched = useRef(0);
  const is3d = !!model && i === photos.length;
  useEffect(() => { if (is3d) setSeen3d(true); }, [is3d]);
  useEffect(() => {
    if (n < 2 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => { if (Date.now() - touched.current > IDLE) setI((x) => (x + 1) % n); }, EVERY);
    return () => clearInterval(t);
  }, [n]);
  const cur = photos[i];
  const caption = is3d ? 'Drag to turn the building · pinch or scroll to zoom' : (cur?.caption ?? branding?.company.tagline ?? '');
  return (
    <div className={`slides full ${n ? '' : 'empty'}`} aria-roledescription="carousel">
      {photos.map((p, k) => <img key={p.position} src={p.url} alt={p.caption ?? `${branding?.company.name ?? 'Building'} photo ${k + 1}`} className={k === i ? 'on' : ''} />)}
      {model && (
        <div className={`slide-3d ${is3d ? 'on' : ''}`} aria-hidden={!is3d}>
          {seen3d && <Suspense fallback={null}><ModelSlide url={model.url} map={model.map} onTouch={() => { touched.current = Date.now(); }} /></Suspense>}
        </div>
      )}
      {n > 1 && (
        <div className="dots">
          {Array.from({ length: n }, (_, k) => (
            <button key={k} className={`${k === i ? 'on' : ''} ${model && k === photos.length ? 'd3' : ''}`} aria-label={model && k === photos.length ? '3D building' : `Photo ${k + 1}`}
              onClick={() => { touched.current = Date.now(); setI(k); }}>{model && k === photos.length ? '3D' : ''}</button>
          ))}
        </div>
      )}
      <div className="shade">
        <h1>{branding?.company.name ?? ''}</h1>
        <p>{caption}</p>
      </div>
    </div>
  );
}

export function Login({ onDone }: { onDone: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [branding, setBranding] = useState<Branding | null>(null);
  useEffect(() => {
    api<Branding>('/public/branding').then((b) => { setBranding(b); document.title = `${b.company.name} — sign in`; }).catch(() => {});
  }, []);
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      const r = await api<{ token: string }>('/auth/login', { method: 'POST', body: { username, password } });
      setToken(r.token);
      onDone();
    } catch (err) { setError((err as Error).message); }
  }
  return (
    <div className="login-page full">
      <Slideshow branding={branding} />
      <div className="login-side">
        <form className="login card glass" onSubmit={submit}>
          <h2>Sign in</h2>
          <Field label="Username"><input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required /></Field>
          <Field label="Password"><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></Field>
          <ErrorBox error={error} />
          <button type="submit">Login</button>
          <p className="visit-hint">Looking for a shop to rent? Scan the QR code at the mall entrance to see the free shops in 3D.</p>
        </form>
      </div>
    </div>
  );
}
