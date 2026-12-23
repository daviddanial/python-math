import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, setToken } from '../lib/api';
import { firstCompany } from '../lib/first';
import type { Branding } from '../lib/types';
import { ErrorBox, Field, ModelBoundary } from '../ui';

const LoginScene = lazy(() => import('../three/LoginScene'));

/** The browser says this is a slow or paid-by-the-megabyte line (Save-Data, 2G, 3G): stills instead of clips. */
const thrifty = () => { const c = (navigator as unknown as { connection?: { saveData?: boolean; effectiveType?: string } }).connection; return !!c && (!!c.saveData || /2g|3g/.test(c.effectiveType ?? '')); };

/** Building photos (up to 3, set by the admin in Settings) cross-fade every 8 s; the Medhanialem login also plays the
 *  two building clips after them (they advance when they end). Each picture or clip is downloaded when its turn comes, not
 *  before. With "reduce motion" or a slow line the clips are stills, and so they are while `hold` is on: something that
 *  matters more needs the line first (the 3D building). */
export function Slideshow({ branding, className = '', hold = false }: { branding: Branding | null; className?: string; hold?: boolean }) {
  const photos = branding?.photos ?? [];
  const videos = /medhanialem/i.test(branding?.company.name ?? '') ? ['/videos/medhanialem-1', '/videos/medhanialem-2'] : [];
  const total = photos.length + videos.length;
  const [i, setI] = useState(0);
  const [calm] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [quiet] = useState(() => calm || thrifty()), stills = quiet || hold;
  const vids = useRef<(HTMLVideoElement | null)[]>([]);
  const isVideo = i >= photos.length && !stills;
  const [wanted, setWanted] = useState<Set<number>>(() => new Set([0]));   // slides downloaded so far: the one shown and, a little later, the next
  useEffect(() => {
    const want = (k: number) => setWanted((s) => (s.has(k) ? s : new Set(s).add(k)));
    want(i);
    const t = total > 1 ? setTimeout(() => want((i + 1) % total), 2500) : undefined;
    return () => clearTimeout(t);
  }, [i, total]);
  useEffect(() => {
    if (total < 2 || isVideo || calm) return;
    const t = setTimeout(() => setI((x) => (x + 1) % total), 8000);
    return () => clearTimeout(t);
  }, [i, total, isVideo, calm]);
  useEffect(() => {   // start / stop the clip that is on screen
    vids.current.forEach((v, k) => {
      if (!v) return;
      if (i === photos.length + k) { try { v.currentTime = 0; v.play().catch(() => {}); } catch { /* ignore */ } }
      else v.pause();
    });
  }, [i, photos.length, wanted, stills]);
  const cur = photos[i];
  return (
    <div className={`slides ${total ? '' : 'empty'} ${className}`} aria-roledescription="carousel">
      {photos.map((p, k) => <img key={p.position} src={wanted.has(k) ? p.url : undefined} decoding="async" alt={p.caption ?? `${branding?.company.name ?? 'Building'} photo ${k + 1}`} className={k === i ? 'on' : ''} />)}
      {videos.map((src, k) => {
        const n = photos.length + k, on = i === n ? 'on' : '', poster = wanted.has(n) ? `${src}.webp` : undefined;
        return stills ? <img key={src} src={poster} alt="" className={on} />
          : <video key={src} ref={(el) => { vids.current[k] = el; }} src={wanted.has(n) ? `${src}.mp4` : undefined} poster={poster} muted playsInline preload="auto"
              className={on} onEnded={() => setI((x) => (x + 1) % total)} />;
      })}
      {total > 1 && (
        <div className="dots">{Array.from({ length: total }, (_, k) => (
          <button key={k} className={k === i ? 'on' : ''} aria-label={`Slide ${k + 1}`} onClick={() => setI(k)} />
        ))}</div>
      )}
      <div className="shade">
        <h1>{branding?.company.name ?? ''}</h1>
        <p>{isVideo ? '' : (cur?.caption ?? branding?.company.tagline ?? '')}</p>
      </div>
    </div>
  );
}

function Then({ go }: { go: () => void }) { useEffect(go, [go]); return null; }

/** Login: photo slideshow on the left, live 3D building on the right (drag / zoom), glass card at the bottom. */
export function Login({ onDone }: { onDone: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [branding, setBranding] = useState<Branding | null>(null);
  useEffect(() => {
    void firstCompany().then((b) => { if (b) { setBranding(b); document.title = `${b.company.name} — sign in`; } });
  }, []);
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      const r = await api<{ token: string }>('/auth/login', { method: 'POST', body: { username, password } });
      setToken(r.token);
      onDone();
    } catch (err) { setError((err as Error).message); }
  }
  const model = branding?.model ?? null;
  const [shown, setShown] = useState(false), done = useCallback(() => setShown(true), []);   // the building is on the screen, or will not be: now the clips may have the line
  return (
    <div className="login-page login-split">
      <div className="login-left">
        <Slideshow branding={branding} hold={!!model && !shown} />
      </div>
      <div className="login-right">
        {/* a missing model or a device without 3D must never keep anyone from signing in */}
        {model && <ModelBoundary fallback={<Then go={done} />}><Suspense fallback={null}><LoginScene url={model.url} onShown={done} /></Suspense></ModelBoundary>}
        <form className="login glass" onSubmit={submit}>
          <h2>Sign in</h2>
          <p className="muted" style={{ margin: 0 }}>Sign in to manage the property</p>
          <Field label="Username"><input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required /></Field>
          <Field label="Password"><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></Field>
          <ErrorBox error={error} />
          <button type="submit">Login</button>
        </form>
        <p className="visit-hint muted">Looking for a shop to rent? Scan the QR code at the mall entrance to see the free shops in 3D.</p>
      </div>
    </div>
  );
}
