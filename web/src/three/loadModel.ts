import { useEffect, useState } from 'react';
import { Loader, type WebGLRenderer } from 'three';
import { useLoader, useThree } from '@react-three/fiber';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { takeEarly } from '../lib/first';

/**
 * Loads a .glb once per address (shared by the login page and the dashboard) and says how much has arrived.
 * Our models use meshopt compression. The decoders for Draco meshes and KTX2 textures are bigger than the rest of the
 * loader, so they are fetched only for a file that says it needs them; both come from our own server (/draco/, /basis/).
 */

const progress = new Map<string, number | null>();   // 0 … 1 while it arrives, 1 while the scene is made, null = shown
const watchers = new Set<() => void>();
function report(url: string, v: number | null) {
  const old = progress.get(url);
  if (old === v || (typeof old === 'number' && typeof v === 'number' && v < 1 && v - old < 0.01)) return;
  progress.set(url, v);
  watchers.forEach((w) => w());
}
/** The building is on the screen: the progress line goes. */
export const modelShown = (url: string) => { if (progress.has(url)) report(url, null); };
export function useModelProgress(url: string | null | undefined): number | null {
  const [, tick] = useState(0);
  useEffect(() => { const w = () => tick((n) => n + 1); watchers.add(w); return () => { watchers.delete(w); }; }, []);
  return url ? progress.get(url) ?? null : null;
}

async function download(url: string): Promise<ArrayBuffer> {
  const res = await takeEarly(url) ?? await fetch(url);   // it may be on its way already (lib/first.ts)
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  if (!res.body) return res.arrayBuffer();
  const reader = res.body.getReader(), parts: Uint8Array[] = [];
  let got = 0, total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    // the file's own header says how long it is (bytes 8–11), so the share is right with and without gzip
    if (!total && parts[0].length >= 12) total = new DataView(parts[0].buffer, parts[0].byteOffset).getUint32(8, true);
    if (total) report(url, Math.min(0.99, got / total));
  }
  const all = new Uint8Array(got);
  let o = 0;
  for (const p of parts) { all.set(p, o); o += p.length; }
  return all.buffer;
}

/** The glTF extensions a .glb uses, read from its JSON part without parsing all of it. */
function extensionsOf(buf: ArrayBuffer): string {
  const v = new DataView(buf);
  if (buf.byteLength < 20 || v.getUint32(0, true) !== 0x46546c67) return '';
  const text = new TextDecoder().decode(new Uint8Array(buf, 20, v.getUint32(12, true)));
  return /"extensionsUsed"\s*:\s*\[([^\]]*)\]/.exec(text)?.[1] ?? '';
}

class ModelLoader extends Loader<GLTF, string> {
  gl: WebGLRenderer | null = null;
  load(url: string, onLoad: (g: GLTF) => void, _p?: (e: ProgressEvent) => void, onError?: (e: unknown) => void) {
    (async () => {
      report(url, 0);
      const buf = await download(url), uses = extensionsOf(buf);
      report(url, 1);
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
      if (uses.includes('KHR_draco_mesh_compression')) {
        const { DRACOLoader } = await import('three/addons/loaders/DRACOLoader.js');
        loader.setDRACOLoader(new DRACOLoader().setDecoderPath('/draco/'));
      }
      if (uses.includes('KHR_texture_basisu') && this.gl) {
        const { KTX2Loader } = await import('three/addons/loaders/KTX2Loader.js');
        loader.setKTX2Loader(new KTX2Loader().setTranscoderPath('/basis/').detectSupport(this.gl));
      }
      onLoad(await loader.parseAsync(buf, url.slice(0, url.lastIndexOf('/') + 1)));
    })().catch((e) => { report(url, null); onError?.(e); });
  }
}

export function useModel(url: string) {
  const gl = useThree((s) => s.gl);
  return useLoader(ModelLoader, url, (l) => { l.gl = gl; }).scene;
}
