import * as THREE from 'three';
import { useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/**
 * Night time (owner's night photo of the front, 3d-build/facade_south_front_night.jpg): a dark sky with stars, every shop
 * front lit warm, the blank sign boards glowing, the lamps and downlights bright, offices lit here and there in the tower
 * and the neighbours, and a soft glow round the lights (bloom). Nothing is downloaded: the sky, the reflections and the
 * lit windows are made in the browser. Day stays exactly as it was.
 */

/** Sky colours from the zenith down to the ground (the dome and the glass reflections use the same ones). */
export const SKY = {
  day: { top: '#4f86c9', mid: '#9dc1ea', horizon: '#e9eef4', ground: '#8f9190' },
  night: { top: '#02060f', mid: '#0a1430', horizon: '#232640', ground: '#07080b' },
} as const;
/** The 3D view's background (and fog) at night: the sky just above the horizon, so distant neighbours fade into it. */
export const NIGHT_BG = '#121a30';

function skyColor(night: boolean, y: number) {   // y: -1 (straight down) … 1 (straight up)
  const s = night ? SKY.night : SKY.day;
  const top = new THREE.Color(s.top), mid = new THREE.Color(s.mid), hor = new THREE.Color(s.horizon), gr = new THREE.Color(s.ground);
  if (y < 0) return hor.lerp(gr, Math.min(1, -y * 6));
  return y < 0.25 ? hor.lerp(mid, y / 0.25) : mid.lerp(top, Math.min(1, (y - 0.25) / 0.75));
}

function skyDomeGeometry(night: boolean) {
  const geo = new THREE.SphereGeometry(1, 48, 24);
  const pos = geo.getAttribute('position'), col: number[] = [];
  for (let i = 0; i < pos.count; i++) { const c = skyColor(night, pos.getY(i)); col.push(c.r, c.g, c.b); }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return geo;
}

/** Night reflections for glass and metal: the night sky with a moon and warm city light along the horizon. */
const nightEnvs = new WeakMap<THREE.WebGLRenderer, THREE.Texture>();
export function nightEnv(gl: THREE.WebGLRenderer) {
  let t = nightEnvs.get(gl);
  if (t) return t;
  const geo = skyDomeGeometry(true);
  const sky = new THREE.Scene();
  sky.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  sky.scale.setScalar(100);
  const glowGeo = new THREE.SphereGeometry(3, 12, 6);
  const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.35, 0.6) });
  for (let i = 0; i < 14; i++) {   // street and shop light around the horizon
    const a = (i / 14) * Math.PI * 2 + 0.3 * Math.sin(i * 7.1), m = new THREE.Mesh(glowGeo, glowMat);
    m.position.set(Math.cos(a) * 90, 2 + 4 * Math.abs(Math.sin(i * 3.3)), Math.sin(a) * 90);
    m.scale.set(2.2, 0.5, 2.2);
    sky.add(m);
  }
  const moon = new THREE.Mesh(new THREE.SphereGeometry(4, 16, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.4, 2.6) }));
  moon.position.set(-45, 70, -40);
  sky.add(moon);
  const pm = new THREE.PMREMGenerator(gl);
  t = pm.fromScene(sky, 0.02).texture;
  pm.dispose(); geo.dispose(); glowGeo.dispose();
  nightEnvs.set(gl, t);
  return t;
}

/** A sky round the camera (walking, and at night): gradient dome, stars at night. Never clickable, never in the fog. */
export function SkyDome({ night }: { night: boolean }) {
  const camera = useThree((s) => s.camera);
  const sky = useMemo(() => {
    const g = new THREE.Group();
    const dome = new THREE.Mesh(skyDomeGeometry(night), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false }));
    dome.renderOrder = -1000;
    g.add(dome);
    if (night) {
      const n = 900, p = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {   // stars on the upper sky, fewer near the horizon (city light)
        const a = Math.random() * Math.PI * 2, y = 0.12 + 0.88 * Math.sqrt(Math.random()), r = Math.sqrt(1 - y * y);
        p.set([Math.cos(a) * r * 0.98, y * 0.98, Math.sin(a) * r * 0.98], i * 3);
      }
      const sg = new THREE.BufferGeometry();
      sg.setAttribute('position', new THREE.BufferAttribute(p, 3));
      const stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: '#cfd9ff', size: 1.6, sizeAttenuation: false, fog: false, depthWrite: false, transparent: true, opacity: 0.85 }));
      stars.renderOrder = -999;
      g.add(stars);
    }
    g.traverse((o) => { o.frustumCulled = false; o.raycast = () => {}; o.userData.walkIgnore = true; });
    g.userData.walkIgnore = true;
    return g;
  }, [night]);
  useFrame(() => {
    const cam = camera as THREE.PerspectiveCamera;
    sky.position.copy(cam.position);
    sky.scale.setScalar(Math.min(cam.far * 0.6, 4000));
  });
  useEffect(() => () => sky.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    if (m.material) (m.material as THREE.Material).dispose();
  }), [sky]);
  return <primitive object={sky} />;
}

/** The lights of the 3D view. Day is the look the app always had; night is moonlight plus a dim sky. */
export function SceneLights({ night = false, hemi = 0.55 }: { night?: boolean; hemi?: number }) {
  return night ? (
    <>
      <hemisphereLight args={['#8b9fd4', '#1d2029', 0.6]} />
      <ambientLight intensity={0.22} color="#c9d4ff" />
      <directionalLight position={[-30, 50, -20]} intensity={0.35} color="#b8c8ff" />
    </>
  ) : (
    <>
      <hemisphereLight args={['#ffffff', '#b9c2cf', hemi]} />
      <ambientLight intensity={0.45} />
      <directionalLight position={[20, 40, 10]} intensity={1.2} />
    </>
  );
}

/** Soft glow round everything brighter than white (lit shops, lamps, downlights). Mounted only at night. */
export function NightBloom({ strength = 0.75, radius = 0.55, threshold = 1.0 }: { strength?: number; radius?: number; threshold?: number }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const composer = useMemo(() => {
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    const c = new EffectComposer(gl, rt);
    c.addPass(new RenderPass(scene, camera));
    c.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), strength, radius, threshold));
    c.addPass(new OutputPass());
    return c;
  }, [gl, scene, camera, strength, radius, threshold]);
  useEffect(() => { composer.setPixelRatio(gl.getPixelRatio()); composer.setSize(size.width, size.height); }, [composer, gl, size]);
  useEffect(() => () => composer.dispose(), [composer]);
  useFrame(() => composer.render(), 1);   // priority 1: this renders the frame instead of the default render
  return null;
}

/** 1 at night: read by the lit-window shader of every patched material. */
export const NIGHT = { value: 0 };

/**
 * Lit windows at night, drawn by the shader from the world position (no texture, no new geometry):
 *  - 'tower': the dark plane behind the curtain wall and the punched windows; each glass panel (1.5 m) of each floor
 *    (3.8 m) is an office, lit or not, warm or cool white;
 *  - 'site': the neighbours' walls (3.3 m storeys, from cad/surroundings_from_osm.py); a window in the middle of each bay.
 * Vertical faces only, so roofs and ground stay dark.
 */
export function patchLitWindows(m: THREE.MeshStandardMaterial, kind: 'tower' | 'site') {
  if (m.userData.litWindows) return;
  m.userData.litWindows = kind;
  const [bay, storey, share, power] = kind === 'tower' ? ['1.5', '3.8', '0.42', '1.0'] : ['3.0', '3.3', '0.62', '0.55'];
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = NIGHT;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLitPos;\nvarying vec3 vLitN;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvLitPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvLitN = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLitPos;\nvarying vec3 vLitN;\nuniform float uNight;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (uNight > 0.5 && abs(vLitN.y) < 0.5) {
          vec2 t = normalize(vec2(-vLitN.z, vLitN.x));
          float u = dot(vLitPos.xz, t) / ${bay};
          float v = vLitPos.y / ${storey};
          vec3 id = vec3(floor(u), floor(v), floor(dot(vLitPos.xz, vec2(vLitN.x, vLitN.z)) * 0.25));
          float h = fract(sin(dot(id, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          float lit = step(${share}, h);
          ${kind === 'site' ? 'vec2 f = fract(vec2(u, v)); lit *= step(0.22, f.x) * step(f.x, 0.78) * step(0.3, f.y) * step(f.y, 0.78);' : ''}
          vec3 warm = mix(vec3(1.0, 0.78, 0.52), vec3(0.82, 0.9, 1.0), step(0.88, h));
          totalEmissiveRadiance += warm * lit * ${power} * (0.45 + 0.9 * fract(h * 13.0));
        }`);
  };
  m.customProgramCacheKey = () => `lit-windows-${kind}`;
  m.needsUpdate = true;
}

/**
 * The facade's lights at night, by material (names from blender/facade_kit.py and interior_kit.py). The day values are
 * kept on the material and put back for every other look.
 */
const NIGHT_LIGHT: { re: RegExp; color?: string; intensity?: number; times?: number; own?: number; opacity?: number }[] = [
  { re: /^MAT_(CW|TIP|CROWN)_GLASS/, opacity: 0.5 },                    // tower glass: less reflection, the lit offices show
  { re: /^MAT_SHOP_GLASS/, opacity: 0.65 },
  { re: /^MAT_SHOP_INTERIOR/, color: '#ffd09a', intensity: 1.6 },        // every shop lit warm behind its glass
  { re: /^MAT_SIGN_BLANK_LIGHT/, own: 1.25 },                             // blank sign boards: lit boxes in their own colour
  { re: /^MAT_SIGN_BLANK/, own: 3.2 },
  { re: /^MAT_PENDANT_DOME/, times: 2.4 },                                // the alley's dome lamps
  { re: /^MAT_LAMP_WHITE/, color: '#fff1d6', intensity: 3 },              // the dome lamp at the main door
  { re: /^MAT_SOFFIT_INSET_LIGHT/, times: 1.4 },
  { re: /^MAT_SKYLIGHT_GLASS/, color: '#ffe9c4', intensity: 0.35 },       // the atrium vault, lit from inside
  { re: /^MAT_GLAZED_GLASS/, color: '#cdeedd', intensity: 0.22 },         // the glazed top floor of the podium
];
export function applyNight(mats: Iterable<THREE.Material>, night: boolean) {
  for (const mat of mats) {
    const m = mat as THREE.MeshStandardMaterial;
    if (!m.isMeshStandardMaterial) continue;
    const rule = NIGHT_LIGHT.find((r) => r.re.test(m.name));
    if (!rule) continue;
    const day = (m.userData.dayLight ??= { e: m.emissive.clone(), i: m.emissiveIntensity, o: m.opacity });
    if (!night) { m.emissive.copy(day.e); m.emissiveIntensity = day.i; m.opacity = day.o; continue; }
    if (rule.opacity) m.opacity = day.o * rule.opacity;
    else if (rule.color) { m.emissive.set(rule.color); m.emissiveIntensity = rule.intensity ?? 1; }
    else if (rule.own) { m.emissive.copy(m.color); m.emissiveIntensity = rule.own; }
    else if (rule.times) { m.emissive.copy(day.e); m.emissiveIntensity = day.i * rule.times; }
  }
}
