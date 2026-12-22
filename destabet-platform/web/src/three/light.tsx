import * as THREE from 'three';
import { useEffect, useLayoutEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import { Pass, addPatch, canAddUp, isTouch } from './gpu';

/**
 * The light of the 3D view.
 *  - A sun (the moon at night) that throws a real shadow. The shadow map is drawn again only when the building changes
 *    (a floor is chosen, the facade goes, a unit is drawn), never for a turn of the camera.
 *  - Sky light that knows where it can reach. When the building is shown, the graphics card looks at it from 64 directions
 *    (24 on a phone) and notes in a coarse 3D grid how much open sky each spot of air sees. The materials read that grid:
 *    it is darker under the canopy, between shops and at the foot of the building, and where no sky comes in at all the
 *    house lamps take over, so corridors are lit warm like a real mall. It costs one texture read, so it stays on while moving.
 */

/** Read by every lit material (receiveAir). `on` is 0 until the grid is ready, and in the flat Blueprint look. */
const AIR = {
  on: { value: 0 }, map: { value: null as THREE.Texture | null }, min: { value: new THREE.Vector3() }, scale: { value: new THREE.Vector3() },
  step: { value: 0.5 }, up: { value: 0.3 }, floor: { value: 0.45 }, reach: { value: 0.2 }, lamp: { value: new THREE.Color(0, 0, 0) },
  roomMin: { value: new THREE.Vector3() }, roomMax: { value: new THREE.Vector3() },
};
/** The open room (three/rooms.ts): its lamps reach every corner, however much sky comes in at the windows. */
export function lampsIn(box: THREE.Box3 | null) {
  if (box) { AIR.roomMin.value.copy(box.min).addScalar(-0.3); AIR.roomMax.value.copy(box.max).addScalar(0.3); } else { AIR.roomMin.value.setScalar(0); AIR.roomMax.value.setScalar(0); }
}

/** One look into the shadow map per pixel (the graphics card smooths it), not five: a still picture averages many slightly
 *  different ones anyway (LightRig.wobble), and that is smoother than five. */
THREE.ShaderChunk.shadowmap_pars_fragment = THREE.ShaderChunk.shadowmap_pars_fragment.replace(
  /float getShadow\( sampler2DShadow shadowMap[\s\S]*?(?=\s*#elif defined\( SHADOWMAP_TYPE_VSM \))/, `
  float getShadow( sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
    vec3 at = shadowCoord.xyz / shadowCoord.w;
    if (at.z > 1.0 || any(lessThan(at.xy, vec2(0.0))) || any(greaterThan(at.xy, vec2(1.0)))) return 1.0;
    vec2 edge = min(at.xy, 1.0 - at.xy);   // towards the end of the map the shadows fade: no neighbour's shadow is cut in half
    return mix(1.0, texture(shadowMap, vec3(at.xy, at.z + shadowBias)), shadowIntensity * clamp(min(edge.x, edge.y) * 12.0, 0.0, 1.0));
  }`);

export function receiveAir(m: THREE.Material) {
  if (!(m as THREE.MeshStandardMaterial).isMeshStandardMaterial && !(m as THREE.MeshLambertMaterial).isMeshLambertMaterial) return;
  addPatch(m, 'air', (s) => {
    Object.assign(s.uniforms, { uAirOn: AIR.on, uAir: AIR.map, uAirMin: AIR.min, uAirScale: AIR.scale, uAirStep: AIR.step, uAirUp: AIR.up, uAirFloor: AIR.floor, uAirLamp: AIR.lamp, uAirReach: AIR.reach, uRoomMin: AIR.roomMin, uRoomMax: AIR.roomMax });
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform highp sampler3D uAir; uniform vec3 uAirMin, uAirScale, uAirLamp, uRoomMin, uRoomMax; uniform float uAirOn, uAirStep, uAirUp, uAirFloor, uAirReach;`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        if (uAirOn > 0.0) {
          vec3 airN = (vec4(normal, 0.0) * viewMatrix).xyz;
          vec3 airP = ((vec4(-vViewPosition, 1.0) - viewMatrix[3]) * viewMatrix).xyz + airN * uAirStep * 1.05;   // a step off the surface
          #ifdef MIRRORED   // seen in a mirror (three/rooms.ts): the light of the place itself
            airN = mat3(uFlip) * airN; airP = (uFlip * vec4(airP, 1.0)).xyz;
          #endif
          vec3 q = (airP - uAirMin) * uAirScale;
          vec2 side = min(q.xz, 1.0 - q.xz) * 14.0;   // the grid ends softly a few metres from the building
          float inside = clamp(min(side.x, side.y), 0.0, 1.0) * clamp((1.0 - q.y) * 24.0, 0.0, 1.0) * step(-0.1, q.y) * uAirOn;
          if (inside > 0.0) {
            vec4 air = textureLod(uAir, clamp(q, 0.0, 1.0).xzy, 0.0);
            float seen = clamp((0.25 * air.a + 0.5 * dot(air.rgb * 2.0 - 1.0, airN)) / (0.25 + 0.5 * uAirUp * airN.y), 0.0, 1.0);
            seen = mix(1.0, seen, inside);
            vec3 room = min(airP - uRoomMin, uRoomMax - airP);
            float indoors = max(1.0 - smoothstep(0.02, uAirReach, air.a), clamp(min(room.x, min(room.y, room.z)) * 4.0, 0.0, 1.0)) * inside;
            reflectedLight.indirectDiffuse *= mix(uAirFloor, 1.0, seen);
            #ifdef LAMBERT
              reflectedLight.indirectDiffuse += uAirLamp * indoors * (0.8 + 0.2 * airN.y) * RECIPROCAL_PI * material.diffuseColor;
            #else
              reflectedLight.indirectDiffuse += uAirLamp * indoors * (0.8 + 0.2 * airN.y) * RECIPROCAL_PI * material.diffuseContribution;
              reflectedLight.indirectSpecular *= mix(0.3, 1.0, seen);
            #endif
          }
        }`);
  });
}

/** The dark sheets behind the building's shop windows: right from afar, but not in the open room (after receiveAir). */
export function notInRoom(m: THREE.Material) {
  addPatch(m, 'away', (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      vec3 here = ((vec4(-vViewPosition, 1.0) - viewMatrix[3]) * viewMatrix).xyz;
      if (all(greaterThan(here, uRoomMin)) && all(lessThan(here, uRoomMax))) discard;`);
  });
}

export type LightMode = 'day' | 'night' | 'flat';
const MODES: Record<LightMode, { from: [number, number, number]; sun: string; power: number; shadow: number; sky: string; ground: string; hemi: number; ambient: [string, number]; lamp: [string, number]; floor: number }> = {
  day: { from: [-0.5, 0.92, 0.72], sun: '#fff1dc', power: 2.55, shadow: 1, sky: '#eef5ff', ground: '#b5ab9c', hemi: 1.62, ambient: ['#ffffff', 0.12], lamp: ['#fff8ee', 2.05], floor: 0.32 },
  night: { from: [-0.5, 0.85, -0.35], sun: '#b8c8ff', power: 0.4, shadow: 0.85, sky: '#8b9fd4', ground: '#1d2029', hemi: 0.6, ambient: ['#c9d4ff', 0.2], lamp: ['#ffdcb0', 1.05], floor: 0.45 },
  flat: { from: [-0.5, 0.92, 0.72], sun: '#ffffff', power: 1.5, shadow: 0, sky: '#ffffff', ground: '#c5cbd6', hemi: 1.5, ambient: ['#ffffff', 0.4], lamp: ['#ffffff', 0], floor: 1 },
};

export interface SunState {
  from: [number, number, number];
  sun: string;
  power: number;
  shadow: number;
  sky: string;
  ground: string;
  hemi: number;
  ambientColor: string;
  ambientPower: number;
  lampColor: string;
  lampPower: number;
  floor: number;
  nightFactor: number;
  bg: string;
}

/** Computes realistic Addis Ababa solar arc + lighting colors for any hour between 6.0 (dawn) and 22.0 (night). */
export function sunStateForHour(hour: number): SunState {
  const h = THREE.MathUtils.clamp(hour, 6, 22);
  const c = (hex: string) => new THREE.Color(hex);
  const lerpHex = (a: string, b: string, t: number) => '#' + c(a).lerp(c(b), THREE.MathUtils.clamp(t, 0, 1)).getHexString();
  const mix = THREE.MathUtils.lerp;
  if (h >= 19.2 || h <= 6.0) {
    return {
      from: [-0.5, 0.85, -0.35], sun: '#b8c8ff', power: 0.42, shadow: 0.85,
      sky: '#8b9fd4', ground: '#1d2029', hemi: 0.62, ambientColor: '#c9d4ff', ambientPower: 0.2,
      lampColor: '#ffdcb0', lampPower: 1.15, floor: 0.45, nightFactor: 1, bg: '#121a30',
    };
  }
  const dayT = (h - 6) / 12.8;   // 0 sunrise .. 0.5 noon .. 1 sunset
  const az = mix(-1.15, 1.15, dayT);
  const elev = Math.max(0.14, Math.sin(Math.PI * THREE.MathUtils.clamp(dayT, 0, 1)) * 1.12);
  const from: [number, number, number] = [Math.sin(az) * Math.cos(elev * 0.65), elev, Math.cos(az) * 0.72 + 0.2];
  // Golden hour transition around morning (6..8.2) and evening (16.5..19.2)
  const dawnK = h < 8.2 ? 1 - (h - 6) / 2.2 : 0;
  const duskK = h > 16.5 ? (h - 16.5) / 2.7 : 0;
  const gold = THREE.MathUtils.clamp(Math.max(dawnK, duskK), 0, 1);
  const nf = h > 17.5 ? THREE.MathUtils.clamp((h - 17.5) / 1.7, 0, 1) : (h < 7.0 ? THREE.MathUtils.clamp((7.0 - h) / 1.0, 0, 1) : 0);
  const sun = lerpHex(lerpHex('#fff3e0', '#ffab66', gold), '#b8c8ff', nf * 0.85);
  const sky = lerpHex(lerpHex('#eef5ff', '#f3c19b', gold * 0.7), '#7b92c7', nf);
  const ground = lerpHex(lerpHex('#b5ab9c', '#7a6354', gold * 0.65), '#1d2029', nf);
  const bg = lerpHex(lerpHex('#e9eef5', '#efd2b7', gold * 0.55), '#121a30', nf);
  return {
    from,
    sun,
    power: mix(mix(2.55, 2.05, gold), 0.42, nf),
    shadow: mix(1.0, 0.85, nf),
    sky,
    ground,
    hemi: mix(mix(1.58, 1.15, gold), 0.62, nf),
    ambientColor: lerpHex('#ffffff', '#c9d4ff', nf),
    ambientPower: mix(0.12, 0.2, nf),
    lampColor: lerpHex('#fff8ee', '#ffdcb0', Math.max(gold * 0.5, nf)),
    lampPower: mix(2.05, 1.15, nf),
    floor: mix(0.32, 0.45, nf),
    nightFactor: nf,
    bg,
  };
}

/** The spots of air: enough for every material to be lit alike, few enough to be worked out in a blink. */
const AIR_SHADER = `
  uniform highp sampler2DShadow uDepth; uniform mat4 uLight; uniform vec3 uMin, uDir; uniform vec4 uGrid; uniform float uStep, uPower, uBias;
  void main() {
    ivec2 f = ivec2(gl_FragCoord.xy), n = ivec2(uGrid.xz), tile = f / n;
    int y = tile.x + tile.y * int(uGrid.w);
    if (tile.x >= int(uGrid.w) || y >= int(uGrid.y)) discard;
    ivec2 xz = f - tile * n;
    vec3 p = uMin + (vec3(float(xz.x), float(y), float(xz.y)) + 0.5) * uStep;
    vec3 s = (uLight * vec4(p, 1.0)).xyz * 0.5 + 0.5;
    bool off = any(lessThan(s.xy, vec2(0.0))) || any(greaterThan(s.xy, vec2(1.0)));   // beyond the building: nothing in the way
    float open = off ? 1.0 : texture(uDepth, vec3(s.xy, s.z - uBias));
    gl_FragColor = vec4(uDir * uPower, uPower) * open;
  }`;
const LAYER_SHADER = `
  uniform highp sampler2D uSum; uniform vec4 uGrid; uniform float uLayer;
  void main() {
    int c = int(uGrid.w), y = int(uLayer);
    ivec2 at = ivec2(gl_FragCoord.xy) + ivec2(y % c, y / c) * ivec2(uGrid.xz);
    vec4 v = texelFetch(uSum, at, 0);
    gl_FragColor = vec4(v.rgb * 0.5 + 0.5, v.a);
  }`;

type Drawn = { object: THREE.Mesh };
/** `wait`: ms until the light from the sky is worked out again (while somebody walks: once they stand still). */
export interface Shaped { facade: Drawn[]; inside: Drawn[]; box: THREE.Box3; facadeOn: boolean; cut: THREE.Plane | null; wait?: number }

export class LightRig {
  readonly sun = new THREE.DirectionalLight();
  private mode: LightMode = 'day';
  private customFrom: [number, number, number] | null = null;
  private box = new THREE.Box3();
  private at = new THREE.Vector3();
  private straight: THREE.Matrix4 | null = null;         // the shadow map's place before a phone's wobble
  private twins = new THREE.Scene();                     // the building again, as plain shapes: what stands in the light's way
  private twinOf = new Map<THREE.Mesh, THREE.Mesh>();
  private plain = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
  private plainCut = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
  private eye = new THREE.OrthographicCamera();
  private depth: THREE.WebGLRenderTarget | null = null;
  private sum: THREE.WebGLRenderTarget | null = null;
  private grid: THREE.WebGL3DRenderTarget | null = null;
  private add: Pass | null = null;
  private layer: Pass | null = null;
  private raf = 0; private timer = 0; private done = 0; private last = 0; private perFrame = 4; private shown = false;
  private readonly touch = isTouch();
  private readonly rays: THREE.Vector4[];
  constructor(private gl: THREE.WebGLRenderer, private invalidate: () => void) {
    const s = this.sun.shadow;
    this.sun.castShadow = true;
    s.mapSize.setScalar(this.touch ? 1536 : 3072);
    s.autoUpdate = false; s.radius = 2; s.bias = -0.0002; s.normalBias = 0.06;
    const n = this.touch ? 24 : 64, golden = Math.PI * (3 - Math.sqrt(5));
    this.rays = Array.from({ length: n }, (_, i) => {   // evenly round the ball: the sky above, the light the street throws back below
      const y = 1 - (2 * i + 1) / n, r = Math.sqrt(1 - y * y), a = i * golden;
      return new THREE.Vector4(Math.cos(a) * r, y, Math.sin(a) * r, y > 0 ? 0.75 + 0.5 * y : 0.35);
    });
    const all = this.rays.reduce((t, r) => t + r.w, 0);
    AIR.up.value = this.rays.reduce((t, r) => t + r.w * r.y, 0) / all;
    this.rays.forEach((r) => { r.w /= all; });
  }

  setMode(mode: LightMode, sunState?: SunState | null) {
    this.mode = mode;
    if (sunState && mode !== 'flat') {
      this.customFrom = sunState.from;
      this.sun.color.set(sunState.sun);
      this.sun.intensity = sunState.power;
      this.sun.shadow.intensity = sunState.shadow;
      AIR.lamp.value.set(sunState.lampColor).multiplyScalar(sunState.lampPower);
      AIR.floor.value = sunState.floor;
      AIR.reach.value = sunState.nightFactor > 0.45 ? 0.5 : 0.2;
      AIR.on.value = this.grid && AIR.map.value === this.grid.texture ? 1 : 0;
      this.aim();
      return;
    }
    this.customFrom = null;
    const m = MODES[mode];
    this.sun.color.set(m.sun); this.sun.intensity = m.power; this.sun.shadow.intensity = m.shadow;
    AIR.lamp.value.set(m.lamp[0]).multiplyScalar(m.lamp[1]);
    AIR.floor.value = m.floor;
    AIR.reach.value = mode === 'night' ? 0.5 : 0.2;   // how far the lamps reach out of the building: at night the lit shops light the pavement
    AIR.on.value = this.grid && AIR.map.value === this.grid.texture && mode !== 'flat' ? 1 : 0;
    this.aim();
  }

  /** Metres round the building that also get shadows: more when the surroundings are shown. */
  set surroundings(on: boolean) { this.around = on ? 34 : 9; this.aim(); this.invalidate(); }
  private around = 9;

  /** Points the sun at the building and fits its shadow picture closely round it (sharper shadows). */
  private aim(dx = 0, dy = 0) {
    if (this.box.isEmpty()) return;
    const c = this.box.getCenter(new THREE.Vector3()), r = this.box.getBoundingSphere(new THREE.Sphere()).radius;
    const baseFrom = this.customFrom ?? MODES[this.mode].from;
    const dir = new THREE.Vector3(...baseFrom).normalize(), side = new THREE.Vector3(0, 1, 0).cross(dir).normalize(), up = new THREE.Vector3().crossVectors(dir, side);
    dir.addScaledVector(side, dx).addScaledVector(up, dy).normalize();
    this.at.copy(c).addScaledVector(dir, r + 30 + this.around);
    this.sun.position.copy(this.at); this.sun.target.position.copy(c);
    this.sun.updateMatrixWorld(); this.sun.target.updateMatrixWorld();
    const cam = this.sun.shadow.camera;
    cam.position.copy(this.at); cam.lookAt(c); cam.updateMatrixWorld();
    const b = new THREE.Box3(), v = new THREE.Vector3(), inv = cam.matrixWorld.clone().invert();
    for (let i = 0; i < 8; i++) b.expandByPoint(v.set(i & 1 ? this.box.max.x : this.box.min.x, i & 2 ? this.box.max.y : this.box.min.y, i & 4 ? this.box.max.z : this.box.min.z).applyMatrix4(inv));
    const m = this.around;
    cam.left = b.min.x - m; cam.right = b.max.x + m; cam.bottom = b.min.y - m; cam.top = b.max.y + m;
    cam.near = 1; cam.far = -b.min.z + 60 + m;
    cam.updateProjectionMatrix();
    this.sun.shadow.needsUpdate = true;
    this.straight = null;
  }
  /** Softer shadow edges in a still picture: each of its passes sees the sun from a slightly different place. A phone keeps
   *  its one shadow map and looks at it a little to the side instead. */
  wobble(k: number) {
    const a = k * 2.399963, r = Math.sqrt((k % 16 + 0.5) / 16);
    if (!this.touch) { this.aim(Math.cos(a) * r * 0.012, Math.sin(a) * r * 0.012); return; }
    const s = this.sun.shadow;
    if (s.needsUpdate) return;
    this.straight ??= s.matrix.clone();
    s.matrix.copy(this.straight);
    s.matrix.elements[12] += Math.cos(a) * r * 1.8 / s.mapSize.x; s.matrix.elements[13] += Math.sin(a) * r * 1.8 / s.mapSize.y;
  }
  settle() { if (this.straight) { this.sun.shadow.matrix.copy(this.straight); this.straight = null; } else if (!this.touch) this.aim(); }

  /** The building changed (or is shown for the first time): new shadow, and the sky light worked out again. */
  refresh(b: Shaped) {
    this.box.copy(b.box);
    this.aim();
    this.plainCut.clippingPlanes = b.cut ? [b.cut] : null;
    const seen = new Set<THREE.Mesh>();
    const twin = (l: Drawn, material: THREE.Material, on: boolean) => {
      if (!l.object.castShadow) return;
      let t = this.twinOf.get(l.object);
      if (!t) { t = new THREE.Mesh(l.object.geometry, material); t.matrixAutoUpdate = false; t.matrix.copy(l.object.matrixWorld); t.frustumCulled = false; this.twins.add(t); this.twinOf.set(l.object, t); }
      t.material = material; t.visible = on && l.object.visible;
      seen.add(l.object);
    };
    for (const l of b.facade) twin(l, b.cut ? this.plainCut : this.plain, b.facadeOn);
    for (const l of b.inside) twin(l, this.plain, true);
    for (const [m, t] of this.twinOf) if (!seen.has(m)) { t.removeFromParent(); this.twinOf.delete(m); }
    cancelAnimationFrame(this.raf); clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.begin(), b.wait ?? (this.grid ? 30 : 0));   // several changes at once: worked out once
    this.invalidate();
  }

  private begin() {
    if (!canAddUp(this.gl)) return;
    const box = this.box.clone().expandByVector(new THREE.Vector3(8, 0, 8)), size = box.getSize(new THREE.Vector3());
    const step = THREE.MathUtils.clamp(Math.cbrt((size.x * (size.y + 3) * size.z) / (this.touch ? 0.7e6 : 2.6e6)), 0.4, 1.2);
    box.min.y -= step; box.max.y += 2.5 * step;
    box.getSize(size);
    const nx = Math.ceil(size.x / step), ny = Math.ceil(size.y / step), nz = Math.ceil(size.z / step);
    const across = Math.max(1, Math.floor(Math.min(4096, this.gl.capabilities.maxTextureSize) / nx)), high = Math.ceil(ny / across) * nz;
    if (!this.sum || this.sum.width !== nx * across || this.sum.height !== high || !this.grid || this.grid.depth !== ny) {
      this.freeGrid();
      this.sum = new THREE.WebGLRenderTarget(nx * across, high, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
      this.grid = new THREE.WebGL3DRenderTarget(nx, nz, ny, { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    }
    if (!this.depth) {
      const px = this.touch ? 512 : 1024;
      this.depth = new THREE.WebGLRenderTarget(px, px, { depthTexture: new THREE.DepthTexture(px, px) });
      const d = this.depth.depthTexture!;
      d.compareFunction = THREE.LessEqualCompare; d.minFilter = d.magFilter = THREE.LinearFilter;
      this.add = new Pass(AIR_SHADER, { uDepth: { value: d }, uLight: { value: new THREE.Matrix4() }, uMin: { value: new THREE.Vector3() }, uDir: { value: new THREE.Vector3() }, uGrid: { value: new THREE.Vector4() },
        uStep: { value: 1 }, uPower: { value: 1 }, uBias: { value: 0 } }, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
      this.layer = new Pass(LAYER_SHADER, { uSum: { value: null }, uGrid: { value: new THREE.Vector4() }, uLayer: { value: 0 } });
    }
    const u = this.add!.material.uniforms;
    u.uMin.value.copy(box.min); u.uStep.value = step; u.uGrid.value.set(nx, ny, nz, across);
    const old = this.gl.getClearAlpha(), oldC = this.gl.getClearColor(new THREE.Color());
    this.gl.setRenderTarget(this.sum); this.gl.setClearColor('#000000', 0); this.gl.clear(true, false, false); this.gl.setRenderTarget(null); this.gl.setClearColor(oldC, old);
    this.done = 0; this.last = performance.now();
    this.raf = requestAnimationFrame(() => this.work());
  }

  private work() {
    const now = performance.now(), took = now - this.last;
    this.last = now;
    if (this.done) this.perFrame = Math.max(1, Math.min(this.touch ? 4 : 16, took > 40 ? this.perFrame >> 1 : took < 20 ? this.perFrame + 1 : this.perFrame));
    for (let k = 0; k < this.perFrame && this.done < this.rays.length; k++) this.look(this.rays[this.done++]);
    this.gl.setRenderTarget(null);
    if (this.done < this.rays.length) this.raf = requestAnimationFrame(() => this.work());
    else this.finish();
  }
  /** One direction: which spots of air see the sky that way? */
  private look(ray: THREE.Vector4) {
    const c = this.box.getCenter(new THREE.Vector3()), r = this.box.getBoundingSphere(new THREE.Sphere()).radius + 0.5, e = this.eye;
    const dir = new THREE.Vector3(ray.x, ray.y, ray.z);
    e.left = e.bottom = -r; e.right = e.top = r; e.near = 0; e.far = 2 * r + 40;
    e.up.set(0, Math.abs(ray.y) > 0.98 ? 0 : 1, Math.abs(ray.y) > 0.98 ? 1 : 0);
    e.position.copy(c).addScaledVector(dir, r + 20); e.lookAt(c);
    e.updateProjectionMatrix(); e.updateMatrixWorld();
    const clip = this.gl.localClippingEnabled;
    this.gl.localClippingEnabled = true;
    this.gl.setRenderTarget(this.depth);
    this.gl.render(this.twins, e);
    this.gl.localClippingEnabled = clip;
    const u = this.add!.material.uniforms;
    u.uLight.value.multiplyMatrices(e.projectionMatrix, e.matrixWorldInverse);
    u.uDir.value.copy(dir); u.uPower.value = ray.w; u.uBias.value = 0.12 / (e.far - e.near);
    this.add!.render(this.gl, this.sum);
  }
  private finish() {
    const g = this.add!.material.uniforms, u = this.layer!.material.uniforms, [nx, ny, nz] = g.uGrid.value.toArray(), step = g.uStep.value as number;
    u.uSum.value = this.sum!.texture; u.uGrid.value.copy(g.uGrid.value);
    for (let y = 0; y < ny; y++) { u.uLayer.value = y; this.layer!.render(this.gl, this.grid!, y); }
    this.gl.setRenderTarget(null);
    AIR.map.value = this.grid!.texture; AIR.step.value = step;
    AIR.min.value.copy(g.uMin.value); AIR.scale.value.set(1 / (nx * step), 1 / (ny * step), 1 / (nz * step));
    if (this.mode === 'flat') AIR.on.value = 0;
    else if (this.shown) AIR.on.value = 1;
    else { this.shown = true; const t0 = performance.now(), fade = () => {   // the first time it comes up softly
      AIR.on.value = this.mode === 'flat' ? 0 : Math.min(1, (performance.now() - t0) / 350);
      this.invalidate();
      if (AIR.on.value > 0 && AIR.on.value < 1 || performance.now() - t0 < 20) this.raf = requestAnimationFrame(fade);
    }; fade(); }
    this.invalidate();
  }
  private freeGrid() {
    if (this.grid && AIR.map.value === this.grid.texture) { AIR.on.value = 0; AIR.map.value = null; }
    this.sum?.dispose(); this.grid?.dispose();
    this.sum = this.grid = null;
  }
  dispose() {
    cancelAnimationFrame(this.raf); clearTimeout(this.timer);
    this.freeGrid();
    this.depth?.depthTexture?.dispose(); this.depth?.dispose(); this.add?.dispose(); this.layer?.dispose();
    this.depth = this.add = this.layer = null;
    this.plain.dispose(); this.plainCut.dispose(); this.sun.shadow.dispose();
    this.twins.clear(); this.twinOf.clear();
  }
}

const rigs = new WeakMap<THREE.Scene, LightRig>();
export const rigOf = (scene: THREE.Scene) => rigs.get(scene) ?? null;

/** The lights of a 3D view: put it before the building. */
export function Lights({ mode = 'day', sunHour }: { mode?: LightMode; sunHour?: number }) {
  const gl = useThree((s) => s.gl), scene = useThree((s) => s.scene), invalidate = useThree((s) => s.invalidate);
  const rig = useMemo(() => new LightRig(gl, () => invalidate()), [gl, invalidate]);
  const sunState = useMemo(() => (sunHour !== undefined && mode !== 'flat' ? sunStateForHour(sunHour) : null), [sunHour, mode]);
  useLayoutEffect(() => {
    rigs.set(scene, rig);
    scene.fog ??= new THREE.Fog('#ffffff', 1e5, 2e5);   // far away until the surroundings use it (SiteFog)
    return () => { rigs.delete(scene); };
  }, [scene, rig]);
  useLayoutEffect(() => { rig.setMode(mode, sunState); invalidate(); }, [rig, mode, sunState, invalidate]);
  useEffect(() => () => rig.dispose(), [rig]);
  const m = MODES[mode];
  return (
    <>
      <hemisphereLight args={[sunState ? sunState.sky : m.sky, sunState ? sunState.ground : m.ground, sunState ? sunState.hemi : m.hemi]} />
      <ambientLight color={sunState ? sunState.ambientColor : m.ambient[0]} intensity={sunState ? sunState.ambientPower : m.ambient[1]} />
      <primitive object={rig.sun} />
      <primitive object={rig.sun.target} />
    </>
  );
}
