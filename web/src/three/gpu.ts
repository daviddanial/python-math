import * as THREE from 'three';

/** Small helpers for the shaders and full-screen steps of the 3D view (light.tsx, Picture.tsx, Night.tsx, labels.ts). */

type Shader = THREE.WebGLProgramParametersWithUniforms;
const patches = new WeakMap<THREE.Material, { key: string; apply: (s: Shader) => void }[]>();

/** Adds a piece of shader code to a built-in material. Several can be added: each has a key, and the same key counts once. */
export function addPatch(m: THREE.Material, key: string, apply: (s: Shader) => void) {
  const list = patches.get(m) ?? [];
  if (list.some((p) => p.key === key)) return;
  list.push({ key, apply });
  patches.set(m, list);
  m.onBeforeCompile = (s) => list.forEach((p) => p.apply(s));
  m.customProgramCacheKey = () => list.map((p) => p.key).join('+');
  m.needsUpdate = true;
}

/** Draws one shader over a whole target (a render target, a layer of a 3D texture, or the canvas when target is null). */
export class Pass {
  readonly material: THREE.ShaderMaterial;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mesh: THREE.Mesh;
  constructor(fragmentShader: string, uniforms: Record<string, THREE.IUniform>, options: Partial<THREE.ShaderMaterialParameters> = {}) {
    this.material = new THREE.ShaderMaterial({
      uniforms, fragmentShader, vertexShader: 'varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false, ...options,
    });
    const g = new THREE.BufferGeometry();   // one triangle that covers the screen
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }
  render(gl: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null, layer = 0) {
    const auto = gl.autoClear;
    gl.autoClear = false;
    gl.setRenderTarget(target, layer);
    gl.render(this.scene, this.camera);
    gl.autoClear = auto;
  }
  dispose() { this.mesh.geometry.dispose(); this.material.dispose(); }
}

/** Pictures with more than 256 steps per colour can be drawn into and added up (every WebGL2 computer, nearly every phone). */
export const canAddUp = (gl: THREE.WebGLRenderer) => gl.extensions.has('EXT_color_buffer_float') || gl.extensions.has('EXT_color_buffer_half_float');

/** A phone or tablet: smaller shadow and light maps, a lighter picture while moving. */
export const isTouch = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** No graphics card: the processor draws (a server, a remote desktop, a missing driver). The 3D then does with as little as on a
 *  phone. To get the full quality there all the same (tests, pictures): localStorage.setItem('destabet-3d', 'full'). */
export function isSoftware(gl: THREE.WebGLRenderer) {
  try { if (localStorage.getItem('destabet-3d') === 'full') return false; } catch { /* no storage: as found */ }
  const c = gl.getContext(), plain = String(c.getParameter(c.RENDERER));
  const e = /^(webkit|mozilla)/i.test(plain) ? c.getExtension('WEBGL_debug_renderer_info') : null;
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(e ? String(c.getParameter(e.UNMASKED_RENDERER_WEBGL)) : plain);
}

/** Knows when the graphics card has really finished what it was given. Work that is spread over many frames asks `done()` before
 *  it hands out the next lot: otherwise a slow device gets a long queue, and the page stops answering until all of it is drawn. */
export class Pace {
  took = 0;   // ms the last lot needed
  private sync: WebGLSync | null = null;
  private since = 0;
  private c: WebGL2RenderingContext;
  constructor(gl: THREE.WebGLRenderer) { this.c = gl.getContext() as WebGL2RenderingContext; }
  given() {
    this.forget();
    this.sync = this.c.fenceSync(this.c.SYNC_GPU_COMMANDS_COMPLETE, 0);
    this.c.flush();
    this.since = performance.now();
  }
  done() {
    if (!this.sync) return true;
    const ms = performance.now() - this.since;
    if (this.c.getSyncParameter(this.sync, this.c.SYNC_STATUS) !== this.c.SIGNALED && ms < 5000 && !this.c.isContextLost()) return false;
    this.forget();
    this.took = ms;
    return true;
  }
  forget() { if (this.sync) this.c.deleteSync(this.sync); this.sync = null; this.took = 0; }
}
