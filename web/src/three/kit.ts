import * as THREE from 'three';

/**
 * A small workshop for the things that stand in the shops (three/props.ts makes them, three/shops.ts sets them out).
 * Nothing is downloaded: everything is made from a few numbers, turned like a bottle, sewn over rings like a jacket, bent
 * from tube or sawn as a box with soft edges. A Mold is made once; Goods takes as many copies as a shop needs, each in its
 * own colour, into one mesh, so a full shop costs the graphics card one drawing.
 */
export type P3 = [number, number, number];
/** What a surface is made of. gloss: 0 cloth, 0.3 leather, 0.5 lacquer, 0.9 chrome. glow: it shines by itself.
 *  tint: takes the colour of the copy (1 = its first, 2 = its second colour). */
export interface Stuff { c: P3; gloss: number; glow: number; tint: 0 | 1 | 2 }
export const stuff = (hex: string, gloss = 0.08, more: Partial<Stuff> = {}): Stuff => ({ c: new THREE.Color(hex).toArray() as P3, gloss, glow: 0, tint: 0, ...more });

const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: P3): P3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

export class Mold {
  readonly p: number[] = []; readonly n: number[] = []; readonly s: Stuff[] = []; readonly i: number[] = [];
  private m = new THREE.Matrix4();
  private of: Stuff = stuff('#ffffff');
  /** A ready-made model (tools/props.mjs): colour and shine are at its corners; parts named "first" and "second" take the copy's colours. */
  static from(model: THREE.Object3D) {
    const m = new Mold(), v = new THREE.Vector3();
    model.updateWorldMatrix(true, true);
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const g = mesh.geometry, P = g.getAttribute('position'), N = g.getAttribute('normal'), C = g.getAttribute('color'), I = g.index!, base = m.s.length;
      const tint = Math.max(0, ['own', 'first', 'second'].indexOf((mesh.material as THREE.Material).name)) as 0 | 1 | 2;
      for (let i = 0; i < P.count; i++) {
        v.fromBufferAttribute(P, i).applyMatrix4(mesh.matrixWorld); m.p.push(v.x, v.y, v.z);
        v.fromBufferAttribute(N, i).transformDirection(mesh.matrixWorld); m.n.push(v.x, v.y, v.z);
        m.s.push({ c: [C.getX(i), C.getY(i), C.getZ(i)], gloss: C.getW(i), glow: 0, tint });
      }
      for (let i = 0; i < I.count; i++) m.i.push(base + I.getX(i));
    });
    return m;
  }
  use(s: Stuff) { this.of = s; return this; }
  /** Works moved and turned (radians, about x then y then z) until `draw` is done. */
  at(to: P3, turn: P3, draw: () => void) {
    const was = this.m.clone();
    this.m.multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...turn)).setPosition(...to));
    draw();
    this.m.copy(was);
    return this;
  }
  private corner(p: P3, n: P3) {
    const v = new THREE.Vector3(...p).applyMatrix4(this.m), k = new THREE.Vector3(...n).transformDirection(this.m);
    this.p.push(v.x, v.y, v.z); this.n.push(k.x, k.y, k.z); this.s.push(this.of);
    return this.s.length - 1;
  }
  /** A triangle, turned so that it faces the way its corners do. */
  private tri(a: number, b: number, c: number) {
    const P = (i: number): P3 => [this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]], N = (i: number): P3 => [this.n[i * 3], this.n[i * 3 + 1], this.n[i * 3 + 2]];
    const f = cross(sub(P(b), P(a)), sub(P(c), P(a)));
    if (Math.hypot(...f) < 1e-10) return;
    if (dot(f, N(a)) + dot(f, N(b)) + dot(f, N(c)) >= 0) this.i.push(a, b, c); else this.i.push(a, c, b);
  }

  /** A box: x, z of its middle, y of its underside; its edges rounded by `r`. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, r = 0) {
    const H = [w / 2, h / 2, d / 2], first = this.s.length, id = (k: number, a: number) => first + k * 3 + a;
    r = Math.min(r, ...H);
    if (r > 0.028) {   // upholstery: really round, as if a ball had been rolled along the inside
      const n = 3, N = 4 * (n + 1), lat = Array.from({ length: 2 * (n + 1) }, (_, i) => (i <= n ? -1 + i / n : (i - n - 1) / n) * Math.PI / 2);
      lat.forEach((b, i) => { for (let c = 0; c < N; c++) {
        const q = Math.floor(c / (n + 1)), t = (q + (c % (n + 1)) / n) * Math.PI / 2, u: P3 = [Math.cos(b) * Math.cos(t), Math.sin(b), Math.cos(b) * Math.sin(t)];
        this.corner([x + (q === 0 || q === 3 ? 1 : -1) * (H[0] - r) + u[0] * r, y + H[1] + (i > n ? 1 : -1) * (H[1] - r) + u[1] * r, z + (q < 2 ? 1 : -1) * (H[2] - r) + u[2] * r], u);
      } });
      for (let i = 0; i + 1 < lat.length; i++) for (let c = 0; c < N; c++) { const a = first + i * N + c, b = first + i * N + ((c + 1) % N); this.tri(a, a + N, b + N); this.tri(a, b + N, b); }
      for (const row of [0, lat.length - 1]) { const a = first + row * N; this.tri(a, a + n + 1, a + 2 * n + 2); this.tri(a, a + 2 * n + 2, a + 3 * n + 3); }
      return this;
    }
    for (let k = 0; k < 8; k++) for (let a = 0; a < 3; a++) {   // every corner three times, once for each face, drawn in by r
      const s = [k & 1 ? 1 : -1, k & 2 ? 1 : -1, k & 4 ? 1 : -1], q = H.map((v, i) => s[i] * (v - (i === a ? 0 : r))), n: P3 = [0, 0, 0];
      n[a] = s[a];
      this.corner([x + q[0], y + h / 2 + q[1], z + q[2]], n);
    }
    const quad = (a: number, b: number, c: number, e: number) => { this.tri(a, b, c); this.tri(a, c, e); };
    for (let a = 0; a < 3; a++) {
      const A = 1 << a, B = 1 << ((a + 1) % 3), C = 1 << ((a + 2) % 3);
      for (const k of [0, A]) quad(id(k, a), id(k | B, a), id(k | B | C, a), id(k | C, a));
      if (r) for (const k of [0, B, C, B | C]) quad(id(k, (a + 1) % 3), id(k | A, (a + 1) % 3), id(k | A, (a + 2) % 3), id(k, (a + 2) % 3));   // the rounding
    }
    if (r) for (let k = 0; k < 8; k++) this.tri(id(k, 0), id(k, 1), id(k, 2));
    return this;
  }

  /** A smooth skin over rows of points. round: the last point of a row lies next to its first. Its outside: rows upwards,
   *  points running from x towards z. `dye` gives single points another surface. */
  skin(rows: P3[][], round = true, dye?: (row: number, col: number) => Stuff | null) {
    const R = rows.length, C = rows[0].length, first = this.s.length, was = this.of;
    const at = (r: number, c: number) => rows[Math.max(0, Math.min(R - 1, r))][round ? (c + C) % C : Math.max(0, Math.min(C - 1, c))];
    const n = rows.map((row, r) => row.map((_, c) => cross(sub(at(r + 1, c), at(r - 1, c)), sub(at(r, c + 1), at(r, c - 1)))));
    n.forEach((row, r) => {   // a row that is one point (the tip of an egg, the middle of a lid): the way its neighbours look
      if (row.some((v) => Math.hypot(...v) > 1e-9)) return;
      const next = n[r ? r - 1 : 1], sum = next.reduce<P3>((t, v) => { const u = unit(v); return [t[0] + u[0], t[1] + u[1], t[2] + u[2]]; }, [0, 0, 0]);
      row.forEach((_, c) => { row[c] = sum; });
    });
    rows.forEach((row, r) => row.forEach((p, c) => { this.of = dye?.(r, c) ?? was; this.corner(p, unit(n[r][c])); }));
    this.of = was;
    for (let r = 0; r + 1 < R; r++) for (let c = 0; c < (round ? C : C - 1); c++) {
      const a = first + r * C + c, b = first + r * C + ((c + 1) % C);
      this.tri(a, a + C, b + C); this.tri(a, b + C, b);
    }
    return this;
  }
  /** Turned on a lathe: [radius, height] from the bottom up; corners sharper than about 40 degrees stay sharp. */
  turn(line: [number, number][], seg = 12, x = 0, z = 0) {
    for (let j = 1, from = 0; j < line.length; j++) {
      const a = Math.atan2(line[j][1] - line[j - 1][1], line[j][0] - line[j - 1][0]), next = line[j + 1], b = next ? Math.atan2(next[1] - line[j][1], next[0] - line[j][0]) : 9;
      if (next && Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a))) < 0.75) continue;
      this.skin(line.slice(from, j + 1).map(([r, y]) => Array.from({ length: seg }, (_, k): P3 => { const t = (k / seg) * Math.PI * 2; return [x + r * Math.cos(t), y, z + r * Math.sin(t)]; })));
      from = j;
    }
    return this;
  }
  /** Sewn over flat rings: [height, half width, half depth, x, z] from the bottom up; closed at both ends unless `open`. */
  sew(rings: number[][], seg = 12, open = false, dye?: (row: number, turn: number) => Stuff | null) {
    const ring = ([y, w, d, x = 0, z = 0]: number[]): P3[] => Array.from({ length: seg }, (_, k): P3 => { const t = (k / seg) * Math.PI * 2; return [x + w * Math.cos(t), y, z + d * Math.sin(t)]; });
    const a = rings[0], b = rings[rings.length - 1], all = open ? rings : [[a[0], 0, 0, a[3], a[4]], ...rings, [b[0], 0, 0, b[3], b[4]]];
    return this.skin(all.map(ring), true, dye && ((r, c) => dye(r, (c / seg) * Math.PI * 2)));
  }
  /** A curved wall round the y axis with soft edges: from radius r0 to r1, from angle a to b, y0 to y1. The back of a round chair. */
  bow(r0: number, r1: number, a: number, b: number, y0: number, y1: number, seg = 12) {
    const r = (r0 + r1) / 2, w = (r1 - r0) / 2, y = (y0 + y1) / 2, h = (y1 - y0) / 2, e = Math.min(1, w / h);
    const cut = [[1, 1 - e], [1, e - 1], [0.55, -1 + e * 0.12], [-0.55, -1 + e * 0.12], [-1, e - 1], [-1, 1 - e], [-0.55, 1 - e * 0.12], [0.55, 1 - e * 0.12]];
    const row = (t: number, k: number) => cut.map(([u, v]): P3 => [Math.cos(t) * (r + w * u * k), y + h * (1 - (1 - k) * 0.12) * v * (k || 1), Math.sin(t) * (r + w * u * k)]);
    const rows = Array.from({ length: seg + 1 }, (_, i) => row(a + ((b - a) * i) / seg, 1));
    const end = (t: number, d: number): P3[][] => [row(t + d * 0.6 * (w / r), 0.72), cut.map((): P3 => [Math.cos(t + d * 0.9 * (w / r)) * r, y, Math.sin(t + d * 0.9 * (w / r)) * r])];
    return this.skin([...end(a, -1).reverse(), ...rows, ...end(b, 1)]);
  }
  /** A tube along points; one radius, or one for each point. */
  tube(path: P3[], radius: number | number[], seg = 6, shut = false) {
    const T = path.map((p, i) => unit(sub(path[Math.min(path.length - 1, i + 1)], path[Math.max(0, i - 1)])));
    let a = unit(cross(T[0], Math.abs(T[0][1]) > 0.9 ? [0, 0, 1] : [0, 1, 0]));
    const rows = path.map((p, i) => {
      const k = dot(a, T[i]);
      a = unit([a[0] - k * T[i][0], a[1] - k * T[i][1], a[2] - k * T[i][2]]);   // carried along without a twist
      const b = cross(a, T[i]), r = typeof radius === 'number' ? radius : radius[i], u = a;
      return Array.from({ length: seg }, (_, j): P3 => { const t = (j / seg) * Math.PI * 2, c = Math.cos(t) * r, s = Math.sin(t) * r; return [p[0] + u[0] * c + b[0] * s, p[1] + u[1] * c + b[1] * s, p[2] + u[2] * c + b[2] * s]; });
    });
    if (shut) { const end = (p: P3) => Array.from({ length: seg }, () => p); rows.unshift(end(path[0])); rows.push(end(path[path.length - 1])); }
    return this.skin(rows);
  }
  /** Sawn from a board: an outline (x, y) from z0 to z1. */
  saw(line: [number, number][], z0: number, z1: number) {
    const flat = line.map(([x, y]) => new THREE.Vector2(x, y)), faces = THREE.ShapeUtils.triangulateShape(flat, []), turn = THREE.ShapeUtils.area(flat) > 0 ? 1 : -1;
    for (const [z, n] of [[z0, -1], [z1, 1]]) { const first = this.s.length; for (const [x, y] of line) this.corner([x, y, z], [0, 0, n]); for (const f of faces) this.tri(first + f[0], first + f[1], first + f[2]); }
    line.forEach(([x, y], k) => {
      const [u, v] = line[(k + 1) % line.length], n: P3 = [(v - y) * turn, (x - u) * turn, 0], a = this.corner([x, y, z0], n), b = this.corner([u, v, z0], n), c = this.corner([u, v, z1], n), e = this.corner([x, y, z1], n);
      this.tri(a, b, c); this.tri(a, c, e);
    });
    return this;
  }
  /** A leaf from the point `from`, first rising, then hanging; `way` = the direction it grows in (radians), `up` = how steeply. */
  leaf(from: P3, way: number, up: number, len: number, wide: number, hang = 1.4) {
    const rows: P3[][] = [], c = Math.cos(way), s = Math.sin(way), n = 5;
    let [x, y, z] = from;
    for (let k = 0; k <= n; k++) {
      const t = k / n, w = wide * Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.88)) ** 0.8 * 0.5, e = up - hang * t * t;
      rows.push([[x - s * w, y + w * 0.25, z + c * w], [x, y, z], [x + s * w, y + w * 0.25, z - c * w]]);
      x += (Math.cos(e) * c * len) / n; y += (Math.sin(e) * len) / n; z += (Math.cos(e) * s * len) / n;
    }
    return this.skin(rows, false);
  }
}

/** Made when first asked for, then kept. */
export const once = (make: (m: Mold) => void) => { let made: Mold | null = null; return () => { if (!made) { made = new Mold(); make(made); } return made; }; };

/** A place: x, y, z and the way it faces, (sin a, cos a). From there x runs to the right of someone looking at it, y up, z to the front. */
export class Spot {
  constructor(readonly x: number, readonly y: number, readonly z: number, readonly a: number) {}
  to(x: number, y: number, z: number, turn = 0) { const c = Math.cos(this.a), s = Math.sin(this.a); return new Spot(this.x + c * x + s * z, this.y + y, this.z - s * x + c * z, this.a + turn); }
}

const WHITE: P3 = [1, 1, 1];
/** Everything in a shop, collected into one mesh. */
export class Goods {
  private n = 0; private k = 0;
  private pos = new Float32Array(3 << 14); private nor = new Int8Array(4 << 14); private tone = new Uint8Array(4 << 14); private sheen = new Uint8Array(4 << 14); private idx = new Uint32Array(3 << 15);
  private room(v: number, i: number) {
    const grow = <T extends Float32Array | Int8Array | Uint8Array | Uint32Array>(a: T, need: number): T => { if (a.length >= need) return a; const b = new (a.constructor as new (n: number) => T)(Math.max(need, a.length * 2)); b.set(a as never); return b; };
    this.pos = grow(this.pos, (this.n + v) * 3); this.nor = grow(this.nor, (this.n + v) * 4); this.tone = grow(this.tone, (this.n + v) * 4); this.sheen = grow(this.sheen, (this.n + v) * 4); this.idx = grow(this.idx, this.k + i);
  }
  /** One more copy: where, in which colours, and how much larger (one number, or wide, high, deep). */
  put(m: Mold, at: Spot, first: P3 = WHITE, second: P3 = first, size: number | P3 = 1) {
    const N = m.s.length, c = Math.cos(at.a), s = Math.sin(at.a), [sx, sy, sz] = typeof size === 'number' ? [size, size, size] : size;
    this.room(N, m.i.length);
    const { pos, nor, tone, sheen, idx } = this, dye = (v: number) => Math.round(Math.sqrt(Math.min(1, v)) * 255);
    for (let i = 0, o = this.n; i < N; i++, o++) {
      const x = m.p[i * 3] * sx, z = m.p[i * 3 + 2] * sz;
      pos[o * 3] = at.x + c * x + s * z; pos[o * 3 + 1] = at.y + m.p[i * 3 + 1] * sy; pos[o * 3 + 2] = at.z - s * x + c * z;
      const nx = m.n[i * 3] / sx, ny = m.n[i * 3 + 1] / sy, nz = m.n[i * 3 + 2] / sz, l = 127 / (Math.hypot(nx, ny, nz) || 1);
      nor[o * 4] = (c * nx + s * nz) * l; nor[o * 4 + 1] = ny * l; nor[o * 4 + 2] = (c * nz - s * nx) * l;
      const q = m.s[i], t = q.tint === 1 ? first : q.tint === 2 ? second : WHITE;
      tone[o * 4] = dye(q.c[0] * t[0]); tone[o * 4 + 1] = dye(q.c[1] * t[1]); tone[o * 4 + 2] = dye(q.c[2] * t[2]); tone[o * 4 + 3] = 255;
      sheen[o * 4] = q.gloss * 255; sheen[o * 4 + 1] = Math.min(1, q.glow / 2) * 255;
    }
    for (let i = 0; i < m.i.length; i++) idx[this.k + i] = m.i[i] + this.n;
    this.n += N; this.k += m.i.length;
  }
  get corners() { return this.n; }
  geometry() {
    const g = new THREE.BufferGeometry(), n = this.n;
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(0, n * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor.slice(0, n * 4), 4, true));
    g.setAttribute('tone', new THREE.BufferAttribute(this.tone.slice(0, n * 4), 4, true));
    g.setAttribute('sheen', new THREE.BufferAttribute(this.sheen.slice(0, n * 4), 4, true));
    g.setIndex(new THREE.BufferAttribute(n < 65536 ? new Uint16Array(this.idx.subarray(0, this.k)) : this.idx.slice(0, this.k), 1));
    return g;
  }
}

/** Soft dark patches where things meet the floor: without them furniture seems to float. */
export class Patches {
  private p: number[] = []; private c: number[] = [];
  put(at: Spot, w: number, d: number, dark = 0.4, soft = 0.16) {
    const xs = [-w / 2 - soft, -w / 2 + soft * 0.4, w / 2 - soft * 0.4, w / 2 + soft], zs = [-d / 2 - soft, -d / 2 + soft * 0.4, d / 2 - soft * 0.4, d / 2 + soft];
    const q = (i: number, j: number) => { const s = at.to(xs[i], 0.019, zs[j]); this.p.push(s.x, s.y, s.z); this.c.push(0, 0, 0, i % 3 && j % 3 ? dark : 0); };
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (const [a, b] of (i === j ? [[0, 0], [0, 1], [1, 1], [0, 0], [1, 1], [1, 0]] : [[0, 0], [0, 1], [1, 0], [1, 0], [0, 1], [1, 1]])) q(i + a, j + b);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 4));
    return g;
  }
}
