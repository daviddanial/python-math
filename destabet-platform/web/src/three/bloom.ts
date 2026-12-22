import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/** Soft glow round everything brighter than white (lit shops, lamps, downlights). Downloaded only when Night is chosen. */
export function makeBloom(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
  const c = new EffectComposer(gl, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
  c.addPass(new RenderPass(scene, camera));
  const glow = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.75, 0.55, 1.0);
  c.addPass(glow);
  c.addPass(new OutputPass());
  let w = 0, h = 0, r = 0;
  return {
    /** `indoors`: among the lamps themselves a strong glow is only haze. */
    render(width: number, height: number, indoors: boolean) {
      glow.strength = indoors ? 0.2 : 0.75; glow.radius = indoors ? 0.3 : 0.55;
      const ratio = gl.getPixelRatio();
      if (width !== w || height !== h || ratio !== r) { c.setPixelRatio(ratio); c.setSize(width, height); w = width; h = height; r = ratio; }
      c.render();
    },
    dispose() { for (const p of c.passes) p.dispose(); c.dispose(); },
  };
}
export type Bloom = ReturnType<typeof makeBloom>;
