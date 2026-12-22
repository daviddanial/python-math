import * as THREE from 'three';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Pass, canAddUp, isTouch } from './gpu';
import { rigOf } from './light';
import type { Bloom } from './bloom';

/**
 * Draws the picture.
 *  - Moving: one quick pass per frame. If the device cannot keep up (more than about 28 ms a frame) the picture gets a
 *    little coarser while it moves, never while it rests.
 *  - At rest: 0.15 s after the last change the same view is drawn a few more times, each a fraction of a pixel to the side
 *    and with the sun a hair away, and averaged: fine lines (mullions, railings) become smooth and shadow edges soft.
 *    Then nothing is drawn at all until something changes: no battery used by a still picture.
 */
const REST = 150;   // ms without a change before the picture is refined
const COARSER = [1, 0.8, 0.65, 0.5];
const halton = (i: number, b: number) => { let f = 1, r = 0; for (let n = i; n > 0; n = Math.floor(n / b)) { f /= b; r += f * (n % b); } return r; };

class Refiner {
  private shot: THREE.FramebufferTexture | null = null;
  private sum: THREE.WebGLRenderTarget | null = null;
  private add = new Pass('uniform sampler2D uShot; varying vec2 vUv; void main() { gl_FragColor = texture2D(uShot, vUv); }', { uShot: { value: null } },
    { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
  private show = new Pass(`uniform sampler2D uSum; uniform float uN; varying vec2 vUv;
    void main() {   // half a colour step of noise: no bands in the sky
      float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
      vec4 c = texture2D(uSum, vUv) / uN;
      gl_FragColor = vec4(c.rgb + grain * c.a / 255.0, c.a);
    }`, { uSum: { value: null }, uN: { value: 1 } });
  private n = 0;
  constructor(private gl: THREE.WebGLRenderer) {}
  start() {
    const { width: w, height: h } = this.gl.domElement;
    if (!this.sum || this.sum.width !== w || this.sum.height !== h) {
      this.free();
      this.shot = new THREE.FramebufferTexture(w, h);
      this.sum = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
      this.add.material.uniforms.uShot.value = this.shot; this.show.material.uniforms.uSum.value = this.sum.texture;
    }
    this.n = 0;
    const a = this.gl.getClearAlpha(), c = this.gl.getClearColor(new THREE.Color());
    this.gl.setRenderTarget(this.sum); this.gl.setClearColor('#000000', 0); this.gl.clear(true, false, false); this.gl.setRenderTarget(null); this.gl.setClearColor(c, a);
  }
  /** One more pass of the same view; what is on the screen afterwards is the average so far. */
  pass(camera: THREE.PerspectiveCamera, draw: () => void) {
    const { width: w, height: h } = this.gl.domElement;
    this.n++;
    camera.setViewOffset(w, h, halton(this.n, 2) - 0.5, halton(this.n, 3) - 0.5, w, h);
    draw();
    camera.clearViewOffset();
    this.gl.copyFramebufferToTexture(this.shot!);
    this.add.render(this.gl, this.sum);
    this.show.material.uniforms.uN.value = this.n;
    this.show.render(this.gl, null);
  }
  free() { this.shot?.dispose(); this.sum?.dispose(); this.shot = this.sum = null; }
  dispose() { this.free(); this.add.dispose(); this.show.dispose(); }
}

export function Picture({ night = false, walking = false }: { night?: boolean; walking?: boolean }) {
  const gl = useThree((s) => s.gl), scene = useThree((s) => s.scene), invalidate = useThree((s) => s.invalidate);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size), dpr = useThree((s) => s.viewport.dpr);
  const bloom = useRef<Bloom | null>(null);
  const st = useRef({ last: 0, gap: 16, run: 0, coarser: 0, timer: 0, raf: 0, wobbled: false });
  const refiner = useMemo(() => (canAddUp(gl) ? new Refiner(gl) : null), [gl]);
  const passes = isTouch() ? 8 : 16;

  useLayoutEffect(() => {   // consistent filmic tone mapping so bright aluminium/white panels keep real texture detail without clipping
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = night ? 1.0 : 0.92;
    invalidate();
  }, [gl, night, invalidate]);
  useEffect(() => {   // the glow round the lights is a download of its own, for the night only
    if (!night) return;
    let on = true;
    import('./bloom').then((m) => { if (on) { bloom.current = m.makeBloom(gl, scene, camera); invalidate(); } }).catch(() => {});
    return () => { on = false; bloom.current?.dispose(); bloom.current = null; invalidate(); };
  }, [night, gl, scene, camera, invalidate]);

  const draw = () => { if (bloom.current) bloom.current.render(size.width, size.height, walking); else gl.render(scene, camera); };
  const ratio = (r: number) => { if (Math.abs(gl.getPixelRatio() - r) > 0.01) gl.setPixelRatio(r); };
  const latest = useRef({ draw, dpr });
  latest.current = { draw, dpr };

  const refine = () => {
    const s = st.current;
    s.run = 0;
    ratio(latest.current.dpr);
    if (!refiner) { latest.current.draw(); return; }
    refiner.start();
    let left = passes, t = performance.now(), slow = 0;
    const next = () => {
      const rig = rigOf(scene), now = performance.now();
      if (now - t > 120 && ++slow > 1) left = Math.min(left, 2);   // a slow device: fewer passes
      t = now;
      if (rig) { rig.wobble(left); s.wobbled = true; }
      refiner.pass(camera, latest.current.draw);
      if (--left > 0) s.raf = requestAnimationFrame(next);
      else gl.domElement.dataset.still = '1';   // finished: nothing more is drawn (the tests wait for this)
    };
    next();
  };

  useFrame(() => {   // priority 1: this draws the frame instead of fiber
    const s = st.current, now = performance.now(), gap = now - s.last;
    s.last = now;
    clearTimeout(s.timer); cancelAnimationFrame(s.raf);
    delete gl.domElement.dataset.still;
    if (s.wobbled) { rigOf(scene)?.settle(); s.wobbled = false; }
    if (gap < 250) {
      s.gap += (gap - s.gap) * 0.15;
      if (++s.run > 8) {
        if (s.gap > 28 && s.coarser < COARSER.length - 1) { s.coarser++; s.run = 0; s.gap = 20; }
        else if (s.gap < 13 && s.coarser > 0 && s.run > 90) { s.coarser--; s.run = 0; }
      }
    } else s.run = 0;
    ratio(dpr * (s.run > 1 || gap < 250 ? COARSER[s.coarser] : 1));
    draw();
    s.timer = window.setTimeout(refine, REST);
  }, 1);

  useEffect(() => () => { const s = st.current; clearTimeout(s.timer); cancelAnimationFrame(s.raf); refiner?.dispose(); }, [refiner]);
  return null;
}
