import { useEffect, useRef, useState, type FormEvent } from 'react';
import * as THREE from 'three';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { api, setToken } from '../lib/api';
import type { Branding } from '../lib/types';
import { ErrorBox, Field } from '../ui';
import { Building, type DisplayStatus } from '../three/Building';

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

// Showcase colours for the login 3D: lit shop fronts (warm lights, one per room), no status colours.
const SHOWCASE: Record<string, string> = {
  free: '#ffd98a', occupied: '#ffe8b8', rent_due_soon: '#fff4dc', rent_overdue: '#ffcf73',
  contract_expired: '#ffddab', under_maintenance: '#d7ecff', unknown: '#c9d6e6',
};
const LIT_KEYS: DisplayStatus[] = ['free', 'occupied', 'rent_due_soon', 'rent_overdue', 'contract_expired', 'under_maintenance'];
const litKey = (unit: string) => { let h = 0; for (const ch of unit) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return LIT_KEYS[h % LIT_KEYS.length]; };

/** Frames the whole building from the scene bounds: camera front-right-above, orbit target at the model centre. */
function AutoFrame({ loaded }: { loaded: boolean }) {
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as { target: THREE.Vector3; update: () => void } | null;
  useEffect(() => {
    if (!loaded) return;
    const box = new THREE.Box3().setFromObject(scene);
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3());
    const sz = box.getSize(new THREE.Vector3());
    const r = Math.hypot(sz.x, sz.y, sz.z) / 2;
    const fov = ((camera as THREE.PerspectiveCamera).fov ?? 32) * Math.PI / 180;
    const d = (r / Math.sin(fov / 2)) * 1.14;
    const dir = new THREE.Vector3(0.5, 0.42, 1).normalize();
    const ty = c.y - r * 0.28;   // aim a bit below centre so the building sits above the sign-in card
    camera.position.set(c.x + dir.x * d, c.y + dir.y * d, c.z + dir.z * d);
    camera.lookAt(c.x, ty, c.z);
    if (controls) { controls.target.set(c.x, ty, c.z); controls.update(); }
  }, [loaded, scene, camera, controls]);
  return null;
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
  const [loaded, setLoaded] = useState(false);
  const [showStatus, setShowStatus] = useState<Record<string, DisplayStatus>>({});
  return (
    <div className="login-page login-split">
      <div className="login-left">
        <Slideshow branding={branding} />
      </div>
      <div className="login-right">
        {model && (
          <div className="login-3d" aria-label="3D building preview">
            <Canvas camera={{ position: [40, 40, 120], fov: 32, far: 2000 }} dpr={[1, 2]}>
              <hemisphereLight args={['#ffffff', '#b9c2cf', 0.6]} />
              <ambientLight intensity={0.5} />
              <directionalLight position={[20, 40, 10]} intensity={1.1} />
              <Building url={model.url} status={showStatus} palette={SHOWCASE} selected={null} cutawayAbove={null} hideShell={false} onPick={() => {}} look="soft"
                onInfo={(i) => {
                  if (i.modelUnits.length) {
                    setLoaded(true);
                    setShowStatus((s) => Object.keys(s).length ? s : Object.fromEntries(i.modelUnits.map((u) => [u, litKey(u)])));
                  }
                }} />
              <AutoFrame loaded={loaded} />
              <OrbitControls makeDefault enablePan={false} enableZoom autoRotate autoRotateSpeed={0.5} />
            </Canvas>
          </div>
        )}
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
