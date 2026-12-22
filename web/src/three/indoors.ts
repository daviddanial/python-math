import * as THREE from 'three';
import { addPatch } from './gpu';

/**
 * What a visitor sees at eye level (Walk inside). The model has plain boxes for the units and bare slabs above the
 * corridors: right for a map from above, poor from inside. While walking, the graphics card draws the missing part on
 * those same surfaces, so nothing more is downloaded and clicks, the walk map and the overview stay as they are:
 *  - units: a glass front with posts, a door and a blank sign board over it (no names: the board waits for them), and
 *    behind the glass a lit room. The room's back wall and a strip under the sign board have the unit's status colour;
 *    a free unit is empty, a let one has goods on its shelves. Walls that do not face a corridor show the room only;
 *  - ceilings: tiles and light panels; corridor floors: polished, with the panels mirrored in them.
 */
/** A shop front on a corridor: panes of about 1.3 m, the door in the middle one. Painted below on every unit's box, and
 *  built for real where a person goes in (three/rooms.ts): both from these numbers, so nothing moves when a unit opens. */
export const FRONT = { pane: 1.3, door: 2.18 };
export function frontOf(len: number) {   // door: metres from the wall's start to the door's middle, -1 = too narrow for one
  const bays = Math.max(1, Math.floor(len / FRONT.pane + 0.5)), bay = len / bays;
  return { bays, bay, door: bay >= 0.75 ? (Math.floor(bays * 0.5) + 0.5) * bay : -1 };
}

const VISIT = { on: { value: 0 }, night: { value: 0 }, turn: { value: new THREE.Vector2(1, 0) }, head: { value: 3.4 } };

/** Walking or not, by day or night. `head` = height of the ceiling over the floor, `along` = the way the corridors run. */
export function setVisit(on: boolean, night: boolean, head: number, along: THREE.Vector2) {
  VISIT.on.value = on ? 1 : 0; VISIT.night.value = night ? 1 : 0; VISIT.head.value = head; VISIT.turn.value.copy(along);
}

const SHARED = `
  uniform float uVisit, uVisitNight, uVisitHead; uniform vec2 uVisitTurn;
  varying vec3 vVisitP; varying vec3 vVisitN;
  float visitIn(float x, float a, float b, float px) { return smoothstep(a - px, a + px, x) - smoothstep(b - px, b + px, x); }
  vec3 visitLamp() { return mix(vec3(1.0, 0.985, 0.955), vec3(1.0, 0.88, 0.70), uVisitNight); }
  /* the light panels in the ceiling, 1.5 x 0.3 m, one every 3.6 x 2.4 m; soft: how blurred they are seen (m) */
  float visitPanel(vec2 p, float soft) {
    vec2 q = vec2(dot(p, uVisitTurn), dot(p, vec2(-uVisitTurn.y, uVisitTurn.x)));
    vec2 d = abs((fract(q / vec2(3.6, 2.4)) - 0.5) * vec2(3.6, 2.4)) - vec2(0.75, 0.15);
    d = 1.0 - smoothstep(vec2(-soft), vec2(soft), d);
    return d.x * d.y;
  }`;

type Shader = THREE.WebGLProgramParametersWithUniforms;
export function shared(s: Shader, normal = 'objectNormal') {   // 'normal' for materials without light (MeshBasicMaterial)
  Object.assign(s.uniforms, { uVisit: VISIT.on, uVisitNight: VISIT.night, uVisitTurn: VISIT.turn, uVisitHead: VISIT.head });
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vVisitP; varying vec3 vVisitN;')
    .replace('#include <project_vertex>', '#include <project_vertex>\nvVisitP = (modelMatrix * vec4(transformed, 1.0)).xyz; vVisitN = mat3(modelMatrix) * ' + normal + ';');
  s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${SHARED}`);
}

/** Slabs and corridor floors (`floors`), or a roof: only its underside changes. */
export function patchCorridor(m: THREE.Material, floors = true) {
  addPatch(m, floors ? 'corridor' : 'under', (s) => {
    shared(s);
    s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      if (uVisit > 0.5 && abs(vVisitN.y) > 0.9) {
        vec3 lamp = visitLamp();
        if (vVisitP.y > cameraPosition.y) {   // over the eyes: the ceiling, whichever way the slab's faces point
          vec2 q = vec2(dot(vVisitP.xz, uVisitTurn), dot(vVisitP.xz, vec2(-uVisitTurn.y, uVisitTurn.x)));
          vec2 px = fwidth(q) * 0.75 + 0.001, e = abs(fract(q / 0.6) - 0.5) * 0.6;   // 60 cm tiles
          float gap = max(smoothstep(0.294 - px.x, 0.294 + px.x, e.x), smoothstep(0.294 - px.y, 0.294 + px.y, e.y)) * (1.0 - smoothstep(0.05, 0.25, max(px.x, px.y)));
          diffuseColor.rgb = mix(vec3(0.80, 0.80, 0.78), vec3(0.45, 0.44, 0.42), gap * 0.6);
          totalEmissiveRadiance += lamp * (visitPanel(vVisitP.xz, 0.012 + max(px.x, px.y)) * mix(1.35, 1.5, uVisitNight) + mix(0.27, 0.05, uVisitNight));
        } else if (${floors}) {
          vec3 r = reflect(normalize(vVisitP - cameraPosition), vec3(0.0, 1.0, 0.0));
          float away = uVisitHead / max(r.y, 0.04), mirror = 0.1 + 0.9 * pow(1.0 - r.y, 4.0);
          totalEmissiveRadiance += lamp * visitPanel(vVisitP.xz + r.xz * away, 0.03 + away * 0.016) * mirror * 1.6 * (1.0 - smoothstep(12.0, 34.0, away));
        }
      }`);
  });
}

/** Units. Their geometry needs the attribute 'wall' (wallsOf) before the walk. */
export function patchShops(m: THREE.Material) {
  addPatch(m, 'shops', (s) => {
    shared(s);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 wall; varying vec4 vWall;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWall = wall;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec4 vWall;
      float visitHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      /* what a shop sells, on a wall (metres along it, metres up from the floor): boxes on shelves, clothes on rails, or
         pictures over a counter. Seven quiet colours; one flat tone where it is too far away to tell things apart. */
      vec3 visitTone(float h) {
        h *= 7.0;
        return h < 1.0 ? vec3(0.72, 0.66, 0.56) : h < 2.0 ? vec3(0.40, 0.28, 0.18) : h < 3.0 ? vec3(0.10, 0.15, 0.25) : h < 4.0 ? vec3(0.42, 0.12, 0.09)
          : h < 5.0 ? vec3(0.22, 0.28, 0.20) : h < 6.0 ? vec3(0.80, 0.79, 0.76) : vec3(0.07, 0.07, 0.08);
      }
      vec3 visitGoods(vec2 p, vec3 wall, float seed, float px) {
        float kind = mod(seed, 3.0), soft = smoothstep(0.03, 0.14, px);
        if (p.y < 0.12 || p.y > 2.4) return wall;
        if (kind < 1.0) {
          float row = floor(p.y / 0.46), y = fract(p.y / 0.46) * 0.46, w = 0.15 + 0.2 * visitHash(vec2(row, seed)), col = floor(p.x / w), x = fract(p.x / w) * w;
          float a = visitHash(vec2(col + seed * 7.0, row)), thing = step(y, 0.16 + 0.22 * a) * step(0.01, x) * step(0.14, a);
          vec3 c = mix(wall * 0.62, visitTone(visitHash(vec2(col, row + 3.1 + seed))), thing);
          return mix(mix(c, vec3(0.70, 0.66, 0.60), step(0.43, y)), vec3(0.42, 0.38, 0.34), soft);
        }
        if (kind < 2.0) {
          float high = step(1.35, p.y), y = p.y - high * 1.35, w = 0.055 + 0.03 * visitHash(vec2(high, seed)), col = floor(p.x / w), run = floor(p.x / 1.5);
          float a = visitHash(vec2(col, high + seed)), drop = 0.12 + 0.3 * visitHash(vec2(run, high + seed + 4.0)) + 0.05 * a;   // hems: longer and shorter pieces
          vec3 c = mix(wall * 0.8, mix(visitTone(visitHash(vec2(run, high + seed))), visitTone(a), 0.35) * (0.8 + 0.4 * fract(p.x / w)), step(drop, y) * step(y, 0.98) * step(0.08, fract(p.x / 1.5)));
          return mix(mix(c, vec3(0.10), step(0.98, y) * step(y, 1.02)), vec3(0.36, 0.32, 0.29), soft * step(drop, y) * step(y, 1.0));
        }
        if (p.y < 1.02) return mix(vec3(0.30, 0.20, 0.13) * (0.85 + 0.3 * step(0.02, fract(p.x / 0.6) * 0.6)), vec3(0.75, 0.73, 0.70), step(0.97, p.y));
        float n = floor(p.x / 1.1), a = visitHash(vec2(n, seed)); vec2 e = abs(vec2(fract(p.x / 1.1) - 0.5, (p.y - 1.68) / 1.1)) * 1.1 - vec2(0.28 + 0.12 * a, 0.36);
        float in_ = max(e.x, e.y);
        return mix(wall, mix(visitTone(a), vec3(0.06), step(-0.03, in_)), step(in_, 0.0));
      }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      if (uVisit > 0.5 && vWall.y > 0.4 && abs(vVisitN.y) < 0.5) {
        vec3 n = normalize(vVisitN), ray = normalize(vVisitP - cameraPosition), status = diffuseColor.rgb, lamp = visitLamp();
        float u = vWall.x, len = vWall.y, v = vWall.z, high = abs(vWall.w), seed = floor(visitHash(vec2(len, vGlow.w + dot(status, vec3(1.0)))) * 90.0);
        bool front = vWall.w > 0.0;
        float px = fwidth(u) * 0.75 + 1e-4, py = fwidth(v) * 0.75 + 1e-4;
        // the room behind the glass: follow the eye to the wall, floor or ceiling it ends on
        float top = front ? min(high - 0.75, 2.75) : high - 0.05, left = front ? 0.0 : -4.0, right = front ? len : len + 4.0, deep = 4.4;
        vec3 r = vec3(dot(ray, vec3(-n.z, 0.0, n.x)), ray.y, max(-dot(ray, n), 0.03));
        vec3 t3 = vec3(((r.x > 0.0 ? right : left) - u) / (abs(r.x) < 1e-3 ? 1e-3 : r.x), ((r.y > 0.0 ? top : 0.0) - v) / (abs(r.y) < 1e-3 ? 1e-3 : r.y), deep / r.z);
        t3 = abs(t3);
        float t = min(t3.x, min(t3.y, t3.z)), far = px * (1.0 + t * 0.3);
        vec3 p = vec3(u, v, 0.0) + r * t, room;
        float sideD = min(p.x - left, right - p.x), upD = min(p.y, top - p.y), endD = min(p.z + 0.6, deep - p.z), corner;
        float goods = vGlow.w;
        if (t == t3.z) {
          room = mix(vec3(0.78, 0.77, 0.74), status, 0.62);
          if (goods > 0.5) room = mix(room, visitGoods(p.xy, room, seed, far), smoothstep(0.25, 0.3, sideD));
          corner = min(sideD, upD);
        } else if (t == t3.x) {
          room = vec3(0.76, 0.75, 0.72);
          if (goods > 0.5 && p.z > 0.7) room = visitGoods(p.zy, room, seed + 9.0, far) * 0.94;
          corner = min(upD, endD);
        } else if (r.y > 0.0) {
          room = vec3(0.82);
          corner = min(sideD, endD);
        } else {
          room = mix(vec3(0.50, 0.44, 0.37), status, 0.12) * (0.94 + 0.12 * visitHash(floor(vec2(p.x / 0.9, p.z / 0.16 ) + seed)) * (1.0 - smoothstep(0.02, 0.08, far)));
          corner = min(sideD, endD);
        }
        room *= mix(0.62, 1.0, smoothstep(0.0, 0.7, corner)) * mix(1.0, 0.78, smoothstep(0.4, 2.6, top - p.y)) * (1.0 - 0.045 * p.z);
        room *= lamp * mix(0.92, 0.72, uVisitNight);
        if (r.y > 0.0 && t == t3.y) {   // the room's own light strips
          float strip = visitIn(fract(p.x / 1.8) * 1.8, 0.82, 0.98, far + 0.01) * visitIn(p.z, 0.5, deep - 0.5, 0.02);
          room = mix(room, lamp * mix(1.25, 1.35, uVisitNight), strip);
        }
        float mirror = 0.05 + 0.95 * pow(1.0 - r.z, 5.0);
        room = mix(room * vec3(0.93, 0.98, 0.96), mix(vec3(0.50, 0.52, 0.53), vec3(0.10, 0.10, 0.13), uVisitNight), min(mirror * 1.1, 0.8));
        vec3 solid = vec3(0.0), own = vec3(0.0);
        float cover = 0.0;
        if (front) {
          float bays = max(1.0, floor(len / 1.3 + 0.5)), bay = len / bays, b = floor(min(u, len - 1e-3) / bay), x = u - b * bay, edge = min(x, bay - x);
          float isDoor = step(abs(b - floor(bays * 0.5)), 0.4) * step(0.75, bay);
          float frame = max(1.0 - smoothstep(0.03 - px, 0.03 + px, edge), 1.0 - smoothstep(0.06 - px, 0.06 + px, min(u, len - u)));
          frame = max(frame, visitIn(v, 2.16, 2.21, py) * step(v, top));
          frame = max(frame, visitIn(v, top - 0.05, top, py));
          frame = max(frame, 1.0 - smoothstep(0.11 - py, 0.11 + py, v));
          frame = max(frame, isDoor * step(v, 2.18) * (1.0 - smoothstep(0.1 - px, 0.1 + px, edge)));
          float over = smoothstep(top - py, top + py, v);
          solid = vec3(0.022, 0.026, 0.03);
          float handle = isDoor * visitIn(x, bay - 0.2, bay - 0.165, px) * visitIn(v, 0.85, 1.5, py);
          solid = mix(solid, vec3(0.75), handle); frame = max(frame, handle);
          // over the glass: a strip in the status colour, then the blank sign board
          float strip = visitIn(v, top + 0.02, top + 0.09, py), board = visitIn(v, top + 0.15, high - 0.09, py) * visitIn(u, 0.1, len - 0.1, px);
          vec3 above = mix(mix(vec3(0.34, 0.34, 0.34), status, strip), vec3(0.88, 0.88, 0.86), board);
          solid = mix(solid, above, over);
          own = over * (status * strip * mix(0.45, 0.7, uVisitNight) + vec3(1.0, 0.98, 0.94) * board * mix(0.30, 0.45, uVisitNight));
          cover = max(frame, over);
        }
        diffuseColor.rgb = solid * cover;
        totalEmissiveRadiance += room * (1.0 - cover) + own;
      }`);
  });
}

export interface Wall { u0: number; len: number; y0: number; high: number; front: boolean }

/**
 * Finds the upright walls of a merged unit mesh and writes, for every corner, its place on its wall: metres from the
 * wall's start, the wall's length, metres from the floor, the wall's height (minus = not on a corridor).
 * `onCorridor(x, y, z)` says whether a spot just outside a wall is corridor floor. Returns the way most fronts run.
 */
export function wallsOf(geometry: THREE.BufferGeometry, runs: { v0: number; v1: number }[], onCorridor: (x: number, y: number, z: number) => boolean): THREE.Vector2 {
  const P = geometry.getAttribute('position'), N = geometry.getAttribute('normal'), out = new Float32Array(P.count * 4);
  const along = new Map<number, number>();   // direction (degrees, 0 … 179) → metres of front
  for (const { v0, v1 } of runs) {
    const walls = new Map<string, { i: number[]; a: number; b: number; lo: number; hi: number; nx: number; nz: number; d: number }>();
    for (let i = v0; i < v1; i++) {
      const nx = N.getX(i), nz = N.getZ(i), flat = Math.hypot(nx, nz);
      if (flat < 0.7) continue;
      const x = P.getX(i), y = P.getY(i), z = P.getZ(i), ux = nx / flat, uz = nz / flat, d = x * ux + z * uz;
      const key = `${Math.round(ux * 40)},${Math.round(uz * 40)},${Math.round(d * 8)}`, u = -uz * x + ux * z;
      let w = walls.get(key);
      if (!w) walls.set(key, (w = { i: [], a: Infinity, b: -Infinity, lo: Infinity, hi: -Infinity, nx: ux, nz: uz, d }));
      w.i.push(i); w.a = Math.min(w.a, u); w.b = Math.max(w.b, u); w.lo = Math.min(w.lo, y); w.hi = Math.max(w.hi, y);
    }
    for (const w of walls.values()) {
      const len = w.b - w.a, high = w.hi - w.lo;
      const at = (k: number) => { const u = w.a + len * k, f = w.d + 0.45; return onCorridor(w.nx * f - w.nz * u, w.lo, w.nz * f + w.nx * u); };
      const front = len > 0.9 && high > 2 && (at(0.5) || at(0.2) || at(0.8));
      for (const i of w.i) {
        const u = -w.nz * P.getX(i) + w.nx * P.getZ(i);
        out[i * 4] = u - w.a; out[i * 4 + 1] = len; out[i * 4 + 2] = P.getY(i) - w.lo; out[i * 4 + 3] = front ? high : -high;
      }
      if (front) { const deg = ((Math.round((Math.atan2(w.nx, -w.nz) * 180) / Math.PI) % 180) + 180) % 180; along.set(deg, (along.get(deg) ?? 0) + len); }
    }
  }
  geometry.setAttribute('wall', new THREE.BufferAttribute(out, 4));
  let best = 0, most = 0;
  for (const deg of along.keys()) {   // neighbours within 3 degrees count together
    let sum = 0;
    for (let k = -3; k <= 3; k++) sum += along.get((deg + k + 180) % 180) ?? 0;
    if (sum > most) { most = sum; best = deg; }
  }
  return new THREE.Vector2(Math.cos((best * Math.PI) / 180), Math.sin((best * Math.PI) / 180));
}
