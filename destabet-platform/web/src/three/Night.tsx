import * as THREE from 'three';
import { useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { addPatch } from './gpu';
import type { Sky } from './sun';
import { loadSkyEnv } from './textures';

/**
 * The sky by day and by night, and what the glass reflects. Uses Nano Banana equirectangular sky & Addis Ababa skyline
 * panoramas (/textures/sky_day_addis.webp, /textures/sky_night_addis.webp) with the procedural dome+skyline as an instant
 * zero-latency fallback so the first frame never waits.
 * Night time (owner's night photo of the front): a dark sky with stars, every shop front lit warm, the blank sign boards
 * glowing, the lamps and downlights bright, offices lit here and there in the tower and the neighbours, and a soft glow
 * round the lights (three/bloom.ts).
 */

/** Sky colours from the zenith down to the ground (the dome and the glass reflections use the same ones). */
export const SKY = {
  day: { top: '#4f86c9', mid: '#9dc1ea', horizon: '#e9eef4', ground: '#8f9190' },
  night: { top: '#02060f', mid: '#0a1430', horizon: '#232640', ground: '#07080b' },
} as const;
/** The 3D view's background (and fog) at night: the sky just above the horizon, so distant neighbours fade into it. */
export const NIGHT_BG = '#121a30';

const skyPalette = (s: Sky) => ({ top: new THREE.Color(s.top), mid: new THREE.Color(s.mid), horizon: new THREE.Color(s.horizon), ground: new THREE.Color(s.ground) });
function skyColor({ top, mid, horizon, ground }: ReturnType<typeof skyPalette>, y: number, band = 0.25) {   // y: -1 (straight down) … 1 (straight up)
  if (y < 0) return horizon.clone().lerp(ground, Math.min(1, -y * 6));
  return y < band ? horizon.clone().lerp(mid, y / band) : mid.clone().lerp(top, Math.min(1, (y - band) / (1 - band)));
}

function skyDomeGeometry(night: boolean, pale = 0, sky?: Sky) {
  const colors = skyPalette(sky ?? SKY[night ? 'night' : 'day']);
  const geo = new THREE.SphereGeometry(1, 48, 48);
  const pos = geo.getAttribute('position'), col: number[] = [], white = new THREE.Color('#e4e9ee');
  for (let i = 0; i < pos.count; i++) { const c = skyColor(colors, pos.getY(i), sky ? 0.17 : 0.25).lerp(white, pale); col.push(c.r, c.g, c.b); }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return geo;
}

/**
 * What glass, metal and polished stone reflect, made once per renderer. Immediately returns a procedural PMREM map
 * and asynchronously swaps to the photorealistic Nano Banana Addis Ababa equirectangular panorama once loaded.
 */
const envs = { day: new WeakMap<THREE.WebGLRenderer, THREE.Texture>(), night: new WeakMap<THREE.WebGLRenderer, THREE.Texture>() };
export function reflections(gl: THREE.WebGLRenderer, night: boolean, onUpgraded?: (env: THREE.Texture) => void) {
  const realEnv = loadSkyEnv(gl, night, (env) => onUpgraded?.(env));
  if (realEnv) return realEnv;
  const kept = envs[night ? 'night' : 'day'], known = kept.get(gl);
  if (known) return known;
  const sky = new THREE.Scene(), geos: THREE.BufferGeometry[] = [skyDomeGeometry(night, night ? 0 : 0.4)];   // paler than the sky itself, or black stone turns navy
  sky.add(new THREE.Mesh(geos[0], new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  sky.children[0].scale.setScalar(100);
  const put = (g: THREE.BufferGeometry, color: THREE.ColorRepresentation, x: number, y: number, z: number, scale = [1, 1, 1], turn = 0) => {
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color }));
    m.position.set(x, y, z); m.scale.set(scale[0], scale[1], scale[2]); m.rotation.y = turn;
    if (!geos.includes(g)) geos.push(g);
    sky.add(m);
  };
  if (night) {
    const lamp = new THREE.SphereGeometry(3, 12, 6), warm = new THREE.Color(2.2, 1.35, 0.6);
    for (let i = 0; i < 14; i++) {   // street and shop light around the horizon
      const a = (i / 14) * Math.PI * 2 + 0.3 * Math.sin(i * 7.1);
      put(lamp, warm, Math.cos(a) * 90, 2 + 4 * Math.abs(Math.sin(i * 3.3)), Math.sin(a) * 90, [2.2, 0.5, 2.2]);
    }
    put(new THREE.SphereGeometry(4, 16, 8), new THREE.Color(2.4, 2.4, 2.6), -45, 70, -40);
  } else {
    const box = new THREE.BoxGeometry(1, 1, 1), tones = ['#c9c4ba', '#aeb4ba', '#8d97a1', '#d8d3c8', '#7e8b93', '#b9a894'];
    for (let i = 0; i < 46; i++) {   // the skyline: always the same one
      const r = (k: number) => { const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); };
      const a = (i / 46) * Math.PI * 2, d = 62 + 26 * r(1), h = 5 + 17 * r(2) * r(3);
      put(box, tones[i % tones.length], Math.cos(a) * d, h / 2 - 2, Math.sin(a) * d, [6 + 7 * r(4), h, 6], -a);
    }
    put(new THREE.SphereGeometry(6, 16, 8), new THREE.Color(9, 8.4, 7.2), -42, 62, 48);   // the sun, where light.tsx has it
  }
  const pm = new THREE.PMREMGenerator(gl), t = pm.fromScene(sky, night ? 0.02 : 0.006).texture;
  pm.dispose(); geos.forEach((g) => g.dispose());
  kept.set(gl, t);
  return t;
}

/** A sky round the camera (walking, any hour on the clock, and night): smooth gradient dome, stars appearing after dusk. Never
 *  clickable. `sky`: the colours of that hour (three/sun.ts). */
export function SkyDome({ night, nightFactor, sky: colors }: { night: boolean; nightFactor?: number; sky?: Sky }) {
  const nf = nightFactor ?? (night ? 1 : 0);
  const bucket = Math.round(nf * 20) / 20;
  const camera = useThree((s) => s.camera);
  const sky = useMemo(() => {
    const g = new THREE.Group();
    const dome = new THREE.Mesh(skyDomeGeometry(night, 0, colors), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false, dithering: true }));
    dome.renderOrder = -1000;
    g.add(dome);
    if (bucket > 0.55) {
      const n = 900, p = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {   // stars on the upper sky, fewer near the horizon (city light)
        const a = Math.sin(i * 12.9898) * 43758.5453;
        const b = Math.sin(i * 78.233) * 43758.5453;
        const ra = (a - Math.floor(a)) * Math.PI * 2;
        const rb = b - Math.floor(b);
        const y = 0.12 + 0.88 * Math.sqrt(rb), r = Math.sqrt(1 - y * y);
        p.set([Math.cos(ra) * r * 0.98, y * 0.98, Math.sin(ra) * r * 0.98], i * 3);
      }
      const sg = new THREE.BufferGeometry();
      sg.setAttribute('position', new THREE.BufferAttribute(p, 3));
      const starOpacity = THREE.MathUtils.clamp((bucket - 0.55) / 0.35, 0, 1) * 0.85;
      const stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: '#cfd9ff', size: 1.6, sizeAttenuation: false, fog: false, depthWrite: false, transparent: true, opacity: starOpacity }));
      stars.renderOrder = -999;
      g.add(stars);
    }
    g.traverse((o) => { o.frustumCulled = false; o.raycast = () => {}; o.userData.walkIgnore = true; });
    g.userData.walkIgnore = true;
    return g;
  }, [night, bucket, colors]);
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

/** Curtain-wall panes are never set perfectly even: each leans a hair differently, and ~12% tilt out like the real
 *  operable awning windows on Bole Medhanialem Mall so the sky reflection breaks up realistically pane by pane. */
export function patchPanes(m: THREE.Material) {
  addPatch(m, 'panes', (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vPaneP; varying vec3 vPaneN;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvPaneP = (modelMatrix * vec4(transformed, 1.0)).xyz; vPaneN = mat3(modelMatrix) * objectNormal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vPaneP; varying vec3 vPaneN;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (abs(vPaneN.y) < 0.5) {
          vec2 along = normalize(vec2(-vPaneN.z, vPaneN.x)), id = floor(vec2(dot(vPaneP.xz, along) / 1.2, vPaneP.y / 1.9));
          vec2 lean = fract(sin(vec2(dot(id, vec2(12.9898, 78.233)), dot(id, vec2(39.346, 11.135)))) * 43758.5453) - 0.5;
          float openHash = fract(sin(dot(id, vec2(91.345, 47.721))) * 43758.5453);
          float awning = step(0.88, openHash) * step(15.2, vPaneP.y) * 0.24;
          normal = normalize(normal + (viewMatrix * vec4(along.x * lean.x * 0.08, lean.y * 0.06 + awning, along.y * lean.x * 0.08, 0.0)).xyz);
        }`);
  });
}

/** 1 at night: read by the lit-window shader of every patched material. */
export const NIGHT = { value: 0 };

/**
 * Lit windows at night, drawn by the shader from the world position (no texture, no new geometry):
 *  - 'tower': the dark plane behind the curtain wall and the punched windows; each glass panel (1.5 m) of each floor
 *    (3.8 m) is an office, lit or not, warm or cool white;
 *  - 'site': the neighbours' walls (3.3 m storeys, from cad/site_to_sculta.py); a window in the middle of each bay. By day
 *    the same windows are a shade darker than the wall, so the plain blocks of the map have a scale.
 * Vertical faces only, so roofs and ground stay dark.
 */
export function patchLitWindows(m: THREE.MeshStandardMaterial, kind: 'tower' | 'site') {
  const [bay, storey, share, power] = kind === 'tower' ? ['1.5', '3.8', '0.42', '1.0'] : ['3.0', '3.3', '0.62', '0.55'];
  addPatch(m, `lit-windows-${kind}`, (shader) => {
    shader.uniforms.uNight = NIGHT;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLitPos;\nvarying vec3 vLitN;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvLitPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvLitN = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLitPos;\nvarying vec3 vLitN;\nuniform float uNight;')
      .replace('#include <color_fragment>', kind === 'tower' ? '#include <color_fragment>' : `#include <color_fragment>
        if (abs(vLitN.y) < 0.5) {
          vec2 q = vec2(dot(vLitPos.xz, normalize(vec2(-vLitN.z, vLitN.x))) / ${bay}, vLitPos.y / ${storey}), w = fwidth(q) + 1e-4, f = fract(q);
          vec2 pane = smoothstep(vec2(0.22, 0.3) - w, vec2(0.22, 0.3) + w, f) * (1.0 - smoothstep(vec2(0.78) - w, vec2(0.78) + w, f));
          diffuseColor.rgb *= 1.0 - 0.36 * mix(pane.x * pane.y, 0.27, smoothstep(0.25, 0.8, max(w.x, w.y)));   // too small to tell apart: their average
        } else diffuseColor.rgb *= 0.87;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (uNight > 0.2 && abs(vLitN.y) < 0.5) {
          float nightFade = smoothstep(0.2, 0.85, uNight);
          vec2 t = normalize(vec2(-vLitN.z, vLitN.x));
          float u = dot(vLitPos.xz, t) / ${bay};
          float v = vLitPos.y / ${storey};
          vec3 id = vec3(floor(u), floor(v), floor(dot(vLitPos.xz, vec2(vLitN.x, vLitN.z)) * 0.25));
          float h = fract(sin(dot(id, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          float lit = step(${share}, h);
          ${kind === 'site' ? 'vec2 f = fract(vec2(u, v)); lit *= step(0.22, f.x) * step(f.x, 0.78) * step(0.3, f.y) * step(f.y, 0.78);' : ''}
          vec3 warm = mix(vec3(1.0, 0.78, 0.52), vec3(0.82, 0.9, 1.0), step(0.88, h));
          totalEmissiveRadiance += warm * lit * ${power} * nightFade * (0.45 + 0.9 * fract(h * 13.0));
        }`);
  });
}

/**
 * The facade's lights at night, by material (names from blender/facade_kit.py and interior_kit.py). The day values are
 * kept on the material and put back for every other look.
 */
const NIGHT_LIGHT: { re: RegExp; color?: string; intensity?: number; times?: number; own?: number; opacity?: number }[] = [
  { re: /^MAT_(CW|TIP|CROWN)_GLASS/, opacity: 0.5 },                    // tower glass: less reflection, the lit offices show
  { re: /^MAT_SHOP_GLASS/, opacity: 0.65 },
  { re: /^MAT_SHOP_INTERIOR/, color: '#ffddb0', intensity: 0.95 },       // every shop lit warm behind its glass (preserves interior atlas detail)
  { re: /^MAT_SIGN_BLANK_LIGHT/, own: 1.25 },                             // blank sign boards: lit boxes in their own colour
  { re: /^MAT_SIGN_BLANK/, own: 3.2 },
  { re: /^MAT_PENDANT_DOME/, times: 1.5 },                                // the alley's dome lamps
  { re: /^MAT_LAMP_WHITE/, color: '#fff1d6', intensity: 2 },              // the dome lamp at the main door
  { re: /^MAT_SOFFIT_INSET_LIGHT/, times: 1.4 },
  { re: /^MAT_SKYLIGHT_GLASS/, color: '#ffe9c4', intensity: 0.35 },       // the atrium vault, lit from inside
  { re: /^MAT_GLAZED_GLASS/, color: '#cdeedd', intensity: 0.22 },         // the glazed top floor of the podium
];
export function applyNight(mats: Iterable<THREE.Material>, night: boolean) {
  for (const mat of mats) {
    const m = mat as THREE.MeshStandardMaterial;
    if (!m.emissive) continue;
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
