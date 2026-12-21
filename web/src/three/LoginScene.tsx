import { useEffect, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { Building, type DisplayStatus } from './Building';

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

/** The login's live 3D building (lazy-loaded so the sign-in form paints before three.js arrives). */
export default function LoginScene({ url }: { url: string }) {
  const [loaded, setLoaded] = useState(false);
  const [showStatus, setShowStatus] = useState<Record<string, DisplayStatus>>({});
  return (
    <div className="login-3d" aria-label="3D building preview">
      <Canvas camera={{ position: [40, 40, 120], fov: 32, far: 2000 }} dpr={[1, 2]}>
        <hemisphereLight args={['#ffffff', '#b9c2cf', 0.6]} />
        <ambientLight intensity={0.5} />
        <directionalLight position={[20, 40, 10]} intensity={1.1} />
        <Building url={url} status={showStatus} palette={SHOWCASE} selected={null} cutawayAbove={null} hideShell={false} onPick={() => {}} look="soft"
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
  );
}
