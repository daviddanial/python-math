import * as THREE from 'three';

/** Written labels and thick lines on the 3D view, each drawn in one go. */

export interface Label { text: string; color: string; height: number }   // height in metres; the width follows from the text

/**
 * All unit numbers and floor names in one draw: the words are written once into one picture, and each label is a small
 * card that always faces the camera. They are off until "Numbers" is ticked.
 */
export class Labels {
  readonly mesh: THREE.Mesh;
  readonly at: THREE.Vector3[];
  readonly on: boolean[];
  private box: Float32Array;    // each word's place in the picture
  private size: Float32Array;   // each card's size in metres
  private a: Record<'aAt' | 'aBox' | 'aSize', THREE.InstancedBufferAttribute>;
  constructor(private items: Label[], behindWalls: boolean) {
    const px = 96, pad = 10, W = 2048, n = Math.max(1, items.length);
    const c = document.createElement('canvas'), ctx = c.getContext('2d')!;
    const font = `bold ${px * 0.7}px system-ui, Arial, sans-serif`;
    ctx.font = font;
    const w = items.map((i) => Math.min(W, Math.ceil(ctx.measureText(i.text).width) + 2 * pad));
    let x = 0, y = 0;
    const pos = w.map((wi) => { if (x + wi > W) { x = 0; y += px; } const p = [x, y]; x += wi; return p; });
    c.width = W; c.height = Math.max(px, 2 ** Math.ceil(Math.log2(y + px)));
    ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    this.box = new Float32Array(n * 4); this.size = new Float32Array(n * 2);
    items.forEach((it, i) => {
      const [px0, py0] = pos[i], cx = px0 + w[i] / 2, cy = py0 + px / 2;
      ctx.lineWidth = 9; ctx.strokeStyle = 'rgba(255,255,255,0.95)'; ctx.strokeText(it.text, cx, cy);
      ctx.fillStyle = it.color; ctx.fillText(it.text, cx, cy);
      this.box.set([px0 / W, 1 - (py0 + px) / c.height, w[i] / W, px / c.height], i * 4);
      this.size.set([(it.height * w[i]) / px, it.height], i * 2);
    });
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    this.at = items.map(() => new THREE.Vector3());
    this.on = items.map(() => true);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.a = {
      aAt: new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3), aBox: new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4),
      aSize: new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2),
    };
    for (const [k, v] of Object.entries(this.a)) { v.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, v); }
    g.instanceCount = 0;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { uMap: { value: tex } }, transparent: true, depthTest: !behindWalls, depthWrite: false,
      vertexShader: `attribute vec3 aAt; attribute vec4 aBox; attribute vec2 aSize; varying vec2 vUv;
        void main() { vUv = aBox.xy + (position.xy + 0.5) * aBox.zw; vec4 p = viewMatrix * vec4(aAt, 1.0); p.xy += position.xy * aSize; gl_Position = projectionMatrix * p; }`,
      fragmentShader: `uniform sampler2D uMap; varying vec2 vUv;
        void main() { gl_FragColor = texture2D(uMap, vUv); if (gl_FragColor.a < 0.02) discard;
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.renderOrder = 20; this.mesh.frustumCulled = false; this.mesh.raycast = () => {}; this.mesh.userData.walkIgnore = true;
    this.mesh.matrixAutoUpdate = false;
  }
  /** Before a frame: the shown labels, farthest first, so that a near one covers a far one. */
  arrange(camera: THREE.Camera) {
    const dir = camera.getWorldDirection(new THREE.Vector3()), o = camera.position;
    const depth = this.at.map((p) => (p.x - o.x) * dir.x + (p.y - o.y) * dir.y + (p.z - o.z) * dir.z);
    const order = this.items.map((_, i) => i).filter((i) => this.on[i] && depth[i] > 0).sort((a, b) => depth[b] - depth[a]);
    order.forEach((i, k) => {
      this.at[i].toArray(this.a.aAt.array, k * 3);
      (this.a.aBox.array as Float32Array).set(this.box.subarray(i * 4, i * 4 + 4), k * 4);
      (this.a.aSize.array as Float32Array).set(this.size.subarray(i * 2, i * 2 + 2), k * 2);
    });
    for (const v of Object.values(this.a)) v.needsUpdate = true;
    (this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = order.length;
  }
  dispose() { const m = this.mesh.material as THREE.ShaderMaterial; (m.uniforms.uMap.value as THREE.Texture).dispose(); m.dispose(); this.mesh.geometry.dispose(); this.mesh.removeFromParent(); }
}

/** The edges of some boxes as lines of a given thickness on the screen (the browser's own lines are always one pixel thin). */
export function thickEdges(parts: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[], color: string, width: number) {
  const a: number[] = [], b: number[] = [], k: number[] = [], idx: number[] = [], p = new THREE.Vector3(), q = new THREE.Vector3();
  for (const { geometry, matrix } of parts) {
    const e = new THREE.EdgesGeometry(geometry, 25), P = e.getAttribute('position');
    for (let i = 0; i < P.count; i += 2) {
      p.fromBufferAttribute(P, i).applyMatrix4(matrix); q.fromBufferAttribute(P, i + 1).applyMatrix4(matrix);
      const n = a.length / 3;
      for (const [end, side] of [[0, -1], [0, 1], [1, 1], [1, -1]]) { a.push(p.x, p.y, p.z); b.push(q.x, q.y, q.z); k.push(end, side); }
      idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
    }
    e.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3)); g.setAttribute('b', new THREE.Float32BufferAttribute(b, 3)); g.setAttribute('k', new THREE.Float32BufferAttribute(k, 2));
  g.setIndex(idx);
  const group = new THREE.Group(), view = { value: new THREE.Vector2(1, 1) }, w = { value: width }, v4 = new THREE.Vector4();
  for (const front of [false, true]) {   // faint through walls, strong where it is in sight
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { uView: view, uWidth: w, uColor: { value: new THREE.Color(color) }, uAlpha: { value: front ? 1 : 0.35 } },
      transparent: true, depthTest: front, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: `attribute vec3 b; attribute vec2 k; uniform vec2 uView; uniform float uWidth;
        void main() {
          vec4 p = projectionMatrix * viewMatrix * vec4(position, 1.0), q = projectionMatrix * viewMatrix * vec4(b, 1.0);
          float n = 0.06;   // the part behind the eye is cut off
          if (p.w < n && q.w > n) p = mix(p, q, (n - p.w) / (q.w - p.w)); else if (q.w < n && p.w > n) q = mix(q, p, (n - q.w) / (p.w - q.w));
          vec2 d = (q.xy / q.w - p.xy / p.w) * uView;
          d = length(d) > 1e-4 ? normalize(d) : vec2(1.0, 0.0);
          vec4 c = k.x < 0.5 ? p : q;
          c.xy += (vec2(-d.y, d.x) * k.y + d * (k.x * 2.0 - 1.0)) * uWidth / uView * c.w;
          c.z -= 2e-4 * c.w;
          gl_Position = c;
        }`,
      fragmentShader: `uniform vec3 uColor; uniform float uAlpha;
        void main() { gl_FragColor = vec4(uColor, uAlpha);
          #include <colorspace_fragment>
        }`,
    }));
    m.renderOrder = front ? 19 : 18; m.frustumCulled = false; m.raycast = () => {}; m.userData.walkIgnore = true;
    m.onBeforeRender = (r) => { r.getCurrentViewport(v4); view.value.set(v4.z, v4.w); w.value = width * r.getPixelRatio(); };
    group.add(m);
  }
  group.userData.walkIgnore = true;
  return { group, dispose: () => { group.removeFromParent(); g.dispose(); group.children.forEach((m) => ((m as THREE.Mesh).material as THREE.Material).dispose()); } };
}
