import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, setToken } from '../lib/api';
import type { Branding } from '../lib/types';
import { ErrorBox, Field } from '../ui';

const LoginScene = lazy(() => import('../three/LoginScene'));

/** Building photos (up to 3, set by the admin in Settings) cross-fade every 8 s; the Medhanialem login also plays the
 *  two building clips after them (they advance when they end). Respects "reduce motion". */
export function Slideshow({ branding, className = '' }: { branding: Branding | null; className?: string }) {
  const photos = branding?.photos ?? [];
  const videos = /medhanialem/i.test(branding?.company.name ?? '') ? ['/videos/medhanialem-1.mp4', '/videos/medhanialem-2.mp4'] : [];
  const total = photos.length + videos.length;
  const [i, setI] = useState(0);
  const vids = useRef<(HTMLVideoElement | null)[]>([]);
  const isVideo = i >= photos.length;
  useEffect(() => {
    if (total < 2 || isVideo || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setTimeout(() => setI((x) => (x + 1) % total), 8000);
    return () => clearTimeout(t);
  }, [i, total, isVideo]);
  useEffect(() => {   // start / stop the clip that is on screen
    vids.current.forEach((v, k) => {
      if (!v) return;
      if (i === photos.length + k) { try { v.currentTime = 0; void v.play(); } catch { /* ignore */ } }
      else v.pause();
    });
  }, [i, photos.length]);
  const cur = photos[i];
  return (
    <div className={`slides ${total ? '' : 'empty'} ${className}`} aria-roledescription="carousel">
      {photos.map((p, k) => <img key={p.position} src={p.url} alt={p.caption ?? `${branding?.company.name ?? 'Building'} photo ${k + 1}`} className={k === i ? 'on' : ''} />)}
      {videos.map((src, k) => (
        <video key={src} ref={(el) => { vids.current[k] = el; }} src={src} muted playsInline preload="metadata"
          className={i === photos.length + k ? 'on' : ''} onEnded={() => setI((x) => (x + 1) % total)} />
      ))}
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

/** Login: photo slideshow on the left, live 3D building on the right (drag / zoom), glass card at the bottom. */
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
  const model = branding?.model ?? null;
  return (
    <div className="login-page login-split">
      <div className="login-left">
        <Slideshow branding={branding} />
      </div>
      <div className="login-right">
        {model && <Suspense fallback={null}><LoginScene url={model.url} /></Suspense>}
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
