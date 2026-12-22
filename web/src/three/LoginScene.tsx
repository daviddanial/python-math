import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { Building, type DisplayStatus } from './Building';
import { Lights, receiveAir } from './light';
import { Picture } from './Picture';
import { ModelProgress, Stage } from './Stage';

// Showcase colours for the login 3D: lit shop fronts (warm lights, one per room), no status colours.
const SHOWCASE: Record<string, string> = {
  free: '#ffd98a', occupied: '#ffe8b8', rent_due_soon: '#fff4dc', rent_overdue: '#ffcf73',
  contract_expired: '#ffddab', under_maintenance: '#d7ecff', unknown: '#c9d6e6',
};
const LIT_KEYS: DisplayStatus[] = ['free', 'occupied', 'rent_due_soon', 'rent_overdue', 'contract_expired', 'under_maintenance'];
const litKey = (unit: string) => { let h = 0; for (const ch of unit) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return LIT_KEYS[h % LIT_KEYS.length]; };

/** Frames the whole building from the scene bounds: camera front-right-above, orbit target at the model centre. */
function AutoFrame({ loaded }: { loaded: boolean }) {
  const scene = useThree((s) => s.scene), camera = useThree((s) => s.camera), invalidate = useThree((s) => s.invalidate);
  const controls = useThree((s) => s.controls) as { target: THREE.Vector3; update: () => void } | null;
  useEffect(() => {
    if (!loaded) return;
    const box = new THREE.Box3().setFromObject(scene);
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3());
    const sz = box.getSize(new THREE.Vector3());
    const r = Math.hypot(sz.x, sz.y, sz.z) / 2;
    const cam = camera as THREE.PerspectiveCamera;
    const d = (r / Math.sin((cam.fov * Math.PI) / 360)) * 1.14;
    const dir = new THREE.Vector3(0.5, 0.27, 1).normalize();   // low enough for the front to lead, high enough to see the skylight
    const ty = c.y - r * 0.28;   // aim a bit below centre so the building sits above the sign-in card
    cam.near = d / 50; cam.far = d * 10; cam.updateProjectionMatrix();   // a close range of depths: thin parts never flicker
    camera.position.set(c.x + dir.x * d, c.y + dir.y * d, c.z + dir.z * d);
    camera.lookAt(c.x, ty, c.z);
    if (controls) { controls.target.set(c.x, ty, c.z); controls.update(); }
    invalidate();
  }, [loaded, scene, camera, controls, invalidate]);
  return null;
}

/** A quiet piece of ground that fades out: the building stands on something, with its own shadow round its foot. */
function Ground({ loaded }: { loaded: boolean }) {
  const scene = useThree((s) => s.scene), invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    if (!loaded) return;
    const box = new THREE.Box3().setFromObject(scene), c = box.getCenter(new THREE.Vector3()), r = Math.hypot(box.max.x - box.min.x, box.max.z - box.min.z) / 2;
    const g = new THREE.RingGeometry(0.01, r * 1.7, 64, 12).rotateX(-Math.PI / 2), p = g.getAttribute('position'), col = new Float32Array(p.count * 4);
    for (let i = 0; i < p.count; i++) col.set([1, 1, 1, 1 - THREE.MathUtils.smoothstep(Math.hypot(p.getX(i), p.getZ(i)) / r, 0.95, 1.7)], i * 4);
    g.setAttribute('color', new THREE.BufferAttribute(col, 4));
    const m = new THREE.MeshLambertMaterial({ color: '#cfdbe8', vertexColors: true, transparent: true, depthWrite: false });
    receiveAir(m);
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(c.x, box.min.y - 0.05, c.z); mesh.receiveShadow = true; mesh.renderOrder = -10; mesh.raycast = () => {};
    scene.add(mesh);
    invalidate();
    return () => { mesh.removeFromParent(); g.dispose(); m.dispose(); };
  }, [loaded, scene, invalidate]);
  return null;
}

/** One slow turn round the building, then it rests (a page left open must not keep the graphics card busy). */
function OneTurn({ on, onDone }: { on: boolean; onDone: () => void }) {
  const t = useRef(0);
  useFrame((_, delta) => { if (on && (t.current += Math.min(delta, 0.1)) > 120) onDone(); });
  return null;
}

/** The login's live 3D building (lazy-loaded so the sign-in form paints before three.js arrives). */
export default function LoginScene({ url }: { url: string }) {
  const [loaded, setLoaded] = useState(false);
  const [turning, setTurning] = useState(() => !matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [showStatus, setShowStatus] = useState<Record<string, DisplayStatus>>({});
  return (
    <div className="login-3d" aria-label="3D building preview">
      <Stage position={[40, 40, 120]} fov={32} far={2000}>
        <Lights />
        <Building url={url} status={showStatus} palette={SHOWCASE} selected={null} cutawayAbove={null} hideShell={false} onPick={() => {}} look="soft"
          onInfo={(i) => {
            if (i.modelUnits.length) {
              setLoaded(true);
              setShowStatus((s) => Object.keys(s).length ? s : Object.fromEntries(i.modelUnits.map((u) => [u, litKey(u)])));
            }
          }} />
        <AutoFrame loaded={loaded} />
        <Ground loaded={loaded} />
        <OrbitControls makeDefault enablePan={false} enableZoom autoRotate={turning && loaded} autoRotateSpeed={0.5} />
        <OneTurn on={turning && loaded} onDone={() => setTurning(false)} />
        <Picture />
      </Stage>
      <ModelProgress url={url} />
    </div>
  );
}
