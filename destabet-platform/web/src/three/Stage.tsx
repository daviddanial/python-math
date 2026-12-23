import { Component, Suspense, useInsertionEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot, events, extend, type ReconcilerRoot } from '@react-three/fiber';
import { AmbientLight, DirectionalLight, Group, HemisphereLight, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, PCFShadowMap, SphereGeometry } from 'three';
import { useModelProgress } from './loadModel';

/**
 * The canvas of every 3D view. It does what fiber's <Canvas> does for us, with two differences:
 *  - only the three.js parts listed here are in the download (<Canvas> brings all of three.js, about 130 KB more);
 *    a new <thing> in JSX must be added to extend() or fiber says "is not part of the THREE namespace";
 *  - it draws only when something changes (frameloop "demand"). A still picture costs no battery. Code that changes the
 *    scene by hand (not through JSX) must call invalidate().
 */
extend({ AmbientLight, DirectionalLight, Group, HemisphereLight, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, MeshStandardMaterial, SphereGeometry });

class Catch extends Component<{ onError: (e: unknown) => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { this.props.onError(e); }
  render() { return this.state.failed ? null : this.props.children; }
}

type Size = { width: number; height: number; top: number; left: number };

export function Stage({ children, position = [30, 25, 30], fov = 45, far = 1000 }: { children: ReactNode; position?: [number, number, number]; fov?: number; far?: number }) {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const root = useRef<ReconcilerRoot<HTMLCanvasElement> | null>(null);
  const [size, setSize] = useState<Size | null>(null);
  const [error, setError] = useState<{ e: unknown } | null>(null);
  if (error) throw error.e;   // to the page's ModelBoundary: "3D view not available", the rest of the page stays

  useLayoutEffect(() => {
    const el = box.current!;
    const read = () => {
      const r = el.getBoundingClientRect();
      setSize((s) => (s && s.width === r.width && s.height === r.height ? s : { width: r.width, height: r.height, top: r.top, left: r.left }));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useInsertionEffect(() => () => { root.current?.unmount(); root.current = null; }, []);   // frees the graphics memory

  useLayoutEffect(() => {
    if (!size?.width || !size.height || !canvas.current) return;
    try {
      root.current ??= createRoot(canvas.current);
      root.current.configure({
        size, events, frameloop: 'demand', dpr: [1, 2], camera: { position, fov, far },
        shadows: { type: PCFShadowMap }, gl: { antialias: true, powerPreference: 'high-performance' },
        // clicks search the model's own pieces too: they are on a layer the camera does not draw (three/batch.ts)
        onCreated: (s) => {
          s.raycaster.layers.enableAll(); s.events.connect?.(box.current!);
          s.gl.debug.checkShaderErrors = import.meta.env.DEV;   // asking for the error texts of every shader stops the page: only while developing
        },
      }).catch((e: unknown) => setError({ e }));
      root.current.render(<Catch onError={(e) => setError({ e })}><Suspense fallback={null}>{children}</Suspense></Catch>);
    } catch (e) { setError({ e }); }
  });

  return (
    <div ref={box} className="stage">
      <canvas ref={canvas} />
    </div>
  );
}

/** How much of the building's file has arrived, over the 3D view while it loads (nothing when it is already here). */
export function ModelProgress({ url }: { url: string | null | undefined }) {
  const p = useModelProgress(url);
  if (p === null) return null;
  const pct = Math.round(p * 100);
  return (
    <div className="model-progress" role="progressbar" aria-label="Loading the 3D building" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
      <span>{pct < 100 ? `Loading the building · ${pct}%` : 'Getting the building ready …'}</span>
      <i><b style={{ width: `${pct}%` }} /></i>
    </div>
  );
}
