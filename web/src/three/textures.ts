import * as THREE from 'three';
import { addPatch } from './gpu';
import { stoned } from './ground';

/**
 * Loads Nano Banana-generated WebP textures from /textures/ and patches facade materials in world-space
 * so even GLB meshes without UV coordinates (MAT_CLADDING_GREY, MAT_ALU_WHITE, MAT_SLAB_EDGE, MAT_SHOP_INTERIOR,
 * MAT_GLAZED_GLASS) render with crisp architectural detail, realistic scale, and zero stretching.
 *
 * Every loader fails softly to the existing built-in material colors/shaders if a texture is unavailable.
 */

const TEX_BASE = '/textures';
const loader = new THREE.TextureLoader();

/** The building first: these pictures make it finer, so they wait until it is on the screen (Building.tsx says when). */
let open = () => {};
const shown = new Promise<void>((r) => { open = r; });
export const picturesMayCome = () => open();

type Slot = { map: { value: THREE.Texture | null }; ready: { value: number } };
/** Puts a picture in its place and lets it come up softly: a wall must not jump from plain to patterned. */
function comeUp(slot: Slot, t: THREE.Texture, draw: () => void) {
  slot.map.value = t;
  const t0 = performance.now(), step = () => {
    slot.ready.value = Math.min(1, (performance.now() - t0) / 450);
    draw();
    if (slot.ready.value < 1) requestAnimationFrame(step);
  };
  step();
}

const cachedTex = new Map<string, Promise<THREE.Texture | null>>();
function loadTex(name: string, opts?: { equirect?: boolean; repeat?: boolean }): Promise<THREE.Texture | null> {
  let p = cachedTex.get(name);
  if (!p) {
    p = shown.then(() => new Promise<THREE.Texture | null>((resolve) => {
      loader.load(
        `${TEX_BASE}/${name}`,
        (t) => {
          t.colorSpace = THREE.SRGBColorSpace;
          if (opts?.equirect) {
            t.mapping = THREE.EquirectangularReflectionMapping;
          }
          if (opts?.repeat) {
            t.wrapS = THREE.RepeatWrapping;
            t.wrapT = THREE.RepeatWrapping;
          }
          t.needsUpdate = true;
          resolve(t);
        },
        undefined,
        () => resolve(null),
      );
    }));
    cachedTex.set(name, p);
  }
  return p;
}

type Env = { texture: THREE.Texture | null; coming: Promise<THREE.Texture | null> };
const skyEnvs = { day: new WeakMap<THREE.WebGLRenderer, Env>(), night: new WeakMap<THREE.WebGLRenderer, Env>() };

/** Returns the Nano Banana sky panorama as reflections, if it is ready. Otherwise it is loaded, and everyone who asked meanwhile is told by onReady(). */
export function loadSkyEnv(gl: THREE.WebGLRenderer, night: boolean, onReady: (env: THREE.Texture) => void): THREE.Texture | null {
  const envs = skyEnvs[night ? 'night' : 'day'];
  let e = envs.get(gl);
  if (e?.texture) return e.texture;
  if (!e) {
    const mine: Env = { texture: null, coming: loadTex(night ? 'sky_night_addis.webp' : 'sky_day_addis.webp', { equirect: true }).then((sky) => {
      if (!sky) return null;
      const pm = new THREE.PMREMGenerator(gl);
      mine.texture = pm.fromEquirectangular(sky).texture;
      pm.dispose(); sky.dispose();
      return mine.texture;
    }) };
    envs.set(gl, e = mine);
  }
  void e.coming.then((t) => { if (t) onReady(t); });
  return null;
}

/** Shared shop interior atlas uniform so both Walk parallax shader (indoors.ts) and exterior shop fronts reuse the same texture. */
export const SHOP_ATLAS = {
  map: { value: null as THREE.Texture | null },
  ready: { value: 0 },
};

/** The 3D views that are open now. The pictures are shared: one that arrives after a change of page must be drawn in the new view. */
const views = new Set<() => void>();
const draw = () => views.forEach((v) => v());

/** World-space triplanar texture blending for meshes with or without UVs (ACP cladding, white panels, weathered concrete). */
export function patchWorldTex(m: THREE.Material, key: string, texUniform: { value: THREE.Texture | null }, readyUniform: { value: number }, scaleMeters: number, strength = 0.85, tint?: THREE.Color) {
  addPatch(m, `wtex-${key}`, (s) => {
    Object.assign(s.uniforms, { uWMap: texUniform, uWReady: readyUniform, uWScale: { value: scaleMeters }, uWStr: { value: strength }, uWTint: { value: tint ?? new THREE.Color('#ffffff') } });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos; varying vec3 vWNrm;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vWNrm = normalize(mat3(modelMatrix) * objectNormal);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uWMap; uniform float uWReady, uWScale, uWStr; uniform vec3 uWTint; varying vec3 vWPos; varying vec3 vWNrm;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        if (uWReady > 0.0) {
          vec3 wn = abs(normalize(vWNrm));
          vec3 wp = vWPos / uWScale;
          vec3 wBlend = pow(wn, vec3(4.0));
          wBlend /= max(wBlend.x + wBlend.y + wBlend.z, 1e-4);
          vec3 cx = texture2D(uWMap, wp.zy).rgb;
          vec3 cy = texture2D(uWMap, wp.xz).rgb;
          vec3 cz = texture2D(uWMap, wp.xy).rgb;
          vec3 tri = (cx * wBlend.x + cy * wBlend.y + cz * wBlend.z) * uWTint;
          diffuseColor.rgb = mix(diffuseColor.rgb, tri, uWStr * uWReady);
        }`);
  });
}

/** Adds visible silver structural X-bracing trusses behind the green 4th-floor podium glass band (matches real photos). */
export function patchGlazedTruss(m: THREE.Material) {
  addPatch(m, 'glazed-truss', (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTrussP; varying vec3 vTrussN;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvTrussP = (modelMatrix * vec4(transformed, 1.0)).xyz; vTrussN = normalize(mat3(modelMatrix) * objectNormal);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTrussP; varying vec3 vTrussN;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        if (abs(vTrussN.y) < 0.5) {
          vec2 tang = normalize(vec2(-vTrussN.z, vTrussN.x));
          float u = fract(dot(vTrussP.xz, tang) / 3.2);
          float v = fract((vTrussP.y - 15.0) / 3.8);
          float d1 = abs(u - v);
          float d2 = abs((1.0 - u) - v);
          float midH = abs(v - 0.5);
          float brace = 1.0 - smoothstep(0.018, 0.042, min(min(d1, d2), midH * 0.95));
          float edge = 1.0 - smoothstep(0.0, 0.05, min(u, 1.0 - u));
          float steel = clamp(brace * 0.72 + edge * 0.35, 0.0, 0.78);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.76, 0.84, 0.82), steel * 0.55);
          diffuseColor.a = max(diffuseColor.a, steel * 0.88);
        }`);
  });
}

/** Projects the unbranded 4x2 shop_interior_atlas.webp behind exterior shop glass boxes (MAT_SHOP_INTERIOR) for lively galleries. */
export function patchExteriorShops(m: THREE.Material) {
  addPatch(m, 'ext-shop-atlas', (s) => {
    Object.assign(s.uniforms, { uShopAtlas: SHOP_ATLAS.map, uShopReady: SHOP_ATLAS.ready });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vExtSP; varying vec3 vExtSN;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvExtSP = (modelMatrix * vec4(transformed, 1.0)).xyz; vExtSN = normalize(mat3(modelMatrix) * objectNormal);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uShopAtlas; uniform float uShopReady; varying vec3 vExtSP; varying vec3 vExtSN;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        if (uShopReady > 0.0 && abs(vExtSN.y) < 0.5) {
          vec2 t = normalize(vec2(-vExtSN.z, vExtSN.x));
          float uRaw = dot(vExtSP.xz, t) / 5.2;
          float vRaw = (vExtSP.y - 0.3) / 3.8;
          float cellIdx = floor(fract(sin(dot(floor(vec2(uRaw, vRaw)), vec2(12.9898, 78.233))) * 43758.5453) * 8.0);
          float col = mod(cellIdx, 4.0);
          float row = floor(cellIdx / 4.0);
          vec2 cellUv = vec2(clamp(fract(uRaw), 0.02, 0.98), clamp(fract(vRaw), 0.05, 0.95));
          vec2 atlasUv = (vec2(col, row) + cellUv) / vec2(4.0, 2.0);
          vec3 shopCol = texture2D(uShopAtlas, atlasUv).rgb;
          diffuseColor.rgb = mix(diffuseColor.rgb, shopCol * 0.92, 0.88 * uShopReady);
        }`);
  });
}

const slot = (): Slot => ({ map: { value: null }, ready: { value: 0 } });
const facadeTexState = { acp: slot(), aluWhite: slot(), concrete: slot(), loading: false };

function loadPictures(gl: THREE.WebGLRenderer) {
  if (facadeTexState.loading) return;
  facadeTexState.loading = true;
  const maxA = Math.min(8, gl.capabilities.getMaxAnisotropy());
  const attach = (file: string, to: Slot, repeat = true) => {
    loadTex(file, { repeat }).then((t) => { if (t) { t.anisotropy = maxA; comeUp(to, t, draw); } });
  };
  attach('facade_acp_cladding.webp', facadeTexState.acp);
  attach('facade_alu_white.webp', facadeTexState.aluWhite);
  attach('facade_concrete_weathered.webp', facadeTexState.concrete);
  attach('shop_interior_atlas.webp', SHOP_ATLAS, false);
}

/** Applies calibrated real-photo material colors + Nano Banana world-space PBR textures + glass X-bracing + shop interiors.
 *  onUpdate: draw again, a picture has arrived. Gives back what to call when the view closes. */
export function enhanceFacadeMaterials(materials: THREE.MeshStandardMaterial[], gl: THREE.WebGLRenderer, onUpdate: () => void): () => void {
  views.add(onUpdate);
  loadPictures(gl);
  for (const m of materials) {
    const n = m.name || '';
    // Deepen glass & aluminium colors to match the real Bole Medhanialem Mall photos
    if (n === 'MAT_CW_GLASS') {
      m.color.set('#1c6068'); m.roughness = 0.08; m.metalness = 0.35; m.envMapIntensity = 1.45; m.opacity = Math.min(m.opacity, 0.88);
    } else if (n === 'MAT_CW_SPANDREL') {
      m.color.set('#123c42'); m.roughness = 0.14; m.metalness = 0.25; m.envMapIntensity = 1.3;
    } else if (n === 'MAT_GLAZED_GLASS') {
      m.color.set('#287d66'); m.roughness = 0.12; m.metalness = 0.2; m.envMapIntensity = 1.3; patchGlazedTruss(m);
    } else if (n === 'MAT_CROWN_GLASS') {
      m.color.set('#317462'); m.roughness = 0.1; m.metalness = 0.25; m.envMapIntensity = 1.35;
    } else if (n === 'MAT_TIP_GLASS') {
      m.color.set('#396768'); m.roughness = 0.1; m.metalness = 0.25; m.envMapIntensity = 1.35;
    } else if (n === 'MAT_WINDOW_GLASS') {
      m.color.set('#14242b'); m.roughness = 0.1; m.metalness = 0.35; m.envMapIntensity = 1.4;
    } else if (n === 'MAT_SHOP_GLASS') {
      m.roughness = 0.06; m.metalness = 0.18; m.envMapIntensity = 1.25; m.opacity = 0.36;
    } else if (n === 'MAT_CLADDING_GREY') {
      m.color.set('#8f969c'); m.roughness = 0.48; m.metalness = 0.28;
      patchWorldTex(m, 'acp', facadeTexState.acp.map, facadeTexState.acp.ready, 5.4, 0.9, new THREE.Color('#cfd5da'));
    } else if (n === 'MAT_TIP_SPANDREL') {
      m.color.set('#969da3'); m.roughness = 0.52; m.metalness = 0.2;
      patchWorldTex(m, 'tip-sp', facadeTexState.acp.map, facadeTexState.acp.ready, 6.0, 0.65, new THREE.Color('#e0e4e8'));
    } else if (n === 'MAT_ALU_WHITE' || n === 'MAT_TIP_FRAME_WHITE') {
      m.color.set('#d9dde0'); m.roughness = 0.38; m.metalness = 0.22;
      patchWorldTex(m, 'alu-w', facadeTexState.aluWhite.map, facadeTexState.aluWhite.ready, 4.8, 0.85);
    } else if (n === 'MAT_SLAB_EDGE' || n === 'MAT_SHOP_FASCIA') {
      m.color.set('#222428'); m.roughness = 0.78; m.metalness = 0.05;
      patchWorldTex(m, 'conc', facadeTexState.concrete.map, facadeTexState.concrete.ready, 5.5, 0.82);
    } else if (n === 'MAT_STEEL') {   // brushed stainless: a bare mirror of the sky looked painted blue
      m.color.set('#cdd0d2'); m.roughness = 0.34; m.metalness = 0.55;
    } else if (n === 'MAT_SOFFIT_COPPER') {
      m.color.set('#7c4d35'); m.roughness = 0.36; m.metalness = 0.45;
    } else if (n === 'MAT_WALK_PAVING' || n === 'MAT_STAIR_STONE') {
      stoned(m);
    } else if (n === 'MAT_SHOP_INTERIOR') {
      m.roughness = 0.65;
      patchExteriorShops(m);
    }
    m.needsUpdate = true;
  }
  return () => { views.delete(onUpdate); };
}
