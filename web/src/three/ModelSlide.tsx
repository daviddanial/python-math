import { Suspense } from 'react';
import { Canvas } from '@react-three/fiber';
import { Bounds, OrbitControls } from '@react-three/drei';
import { ModelBoundary } from '../ui';
import { Building, type MapLink, type MapShape } from './Building';

/** Login slide: the building in 3D, neutral colours (no tenant data on a public page). Drag to turn, pinch/scroll to zoom. */
export default function ModelSlide({ url, map, onTouch }: { url: string; map?: { links: MapLink[]; shapes: MapShape[] }; onTouch: () => void }) {
  return (
    <div className="model-slide" onPointerDown={onTouch} onWheel={onTouch}>
      <ModelBoundary fallback={<div className="model-missing">3D view not available on this device.</div>}>
        <Canvas camera={{ position: [40, 28, 40], fov: 42 }} dpr={[1, 2]} gl={{ antialias: true }}>
          <hemisphereLight args={['#ffffff', '#8a95a8', 0.7]} />
          <ambientLight intensity={0.4} />
          <directionalLight position={[25, 40, 15]} intensity={1.3} />
          <Suspense fallback={null}>
            <Bounds fit clip margin={1.15}>
              <Building url={url} links={map?.links} shapes={map?.shapes} status={{}} palette={{ unknown: '#dfe4ec' }}
                selected={null} cutawayAbove={null} hideShell={false} onPick={() => {}} look="soft" />
            </Bounds>
          </Suspense>
          <OrbitControls makeDefault autoRotate autoRotateSpeed={0.6} enablePan={false} />
        </Canvas>
      </ModelBoundary>
    </div>
  );
}
