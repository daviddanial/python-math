import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Goods, Mold, Patches, Spot, stuff, type P3, type Stuff } from './kit';
import * as P from './props';
import foodUrl from './props/food.glb?url';
import greenUrl from './props/green.glb?url';
import seatsUrl from './props/seats.glb?url';
import shoesUrl from './props/shoes.glb?url';
import type { Edge, Filled, Fit, Space, Style } from './rooms';
import { ShopFloor, type Area } from './shopFloor';
import type { ShopKind } from './shopKinds';

/**
 * The insides of the shops: a barber, a women's hair salon, a beauty shop, a nail salon, clothes for men and for women (or
 * both together), a lounge, a bank, fast food, offices and store rooms. Shown for one unit at a time, the one a person stands in front of (three/rooms.ts).
 *
 * Nothing here has fixed places: each kind says what belongs along which wall, in the middle and in the window, and Shop
 * finds the room for it in whatever outline the unit has, always leaving a way from every door (three/shopFloor.ts).
 * A large shop gets more of everything (Shop.up); one on two floors is filled floor by floor (Space.level).
 * The things come from three/props.ts (made here) and from web/src/three/props/*.glb (ready-made ones, tools/props.mjs).
 * No names, brands or prices anywhere: signs are lit but blank, they wait for the tenant's own.
 *
 * To add a kind: its name in three/shopKinds.ts, its style and `fill` in KINDS below, its value in the database and the API.
 */

// ---------- ready-made models, fetched when a shop first needs them
const SETS = { food: foodUrl, green: greenUrl, seats: seatsUrl, shoes: shoesUrl };
type SetName = keyof typeof SETS;
const fetched = new Map<SetName, Promise<Map<string, Mold>>>();
function models(set: SetName) {
  let p = fetched.get(set);
  if (!p) {
    p = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(SETS[set]).then((g) => new Map(g.scene.children.map((o) => [o.name, Mold.from(o)])));
    p.catch(() => fetched.delete(set));   // another try at the next shop
    fetched.set(set, p);
  }
  return p;
}

// ---------- surfaces and furniture made to measure
type Thing = Mold | (() => Mold);
const shape = (draw: (m: Mold) => void) => { const m = new Mold(); draw(m); return m; };
const hue = (hex: string): P3 => P.dye(hex)[0];
const paint = (hex: string, gloss = 0.24) => stuff(hex, gloss);
const LIT = stuff('#fff0da', 0.05, { glow: 0.42 });    // the lit back of a shelf
const SIGN = stuff('#f7f3ea', 0.1, { glow: 0.85 });    // a sign, lit and blank
const MARBLE = stuff('#eceae5', 0.52), CREAM = paint('#efe6d6'), PINE = paint('#22342f', 0.3), TEAL = paint('#12525c', 0.34), RED = paint('#b3261f', 0.4), INK = paint('#1b1c1f', 0.34);
const GLASS_EDGE = stuff('#a9c4bf', 0.7, { glow: 0.12 });
const WHITE_ = hue('#f4f2ed'), BLACK_ = hue('#1b1b1d');

interface Cabinet { of?: Stuff; back?: Stuff; base?: number; drawers?: Stuff; lit?: boolean; sides?: boolean }
/** An open cabinet against a wall: boards at these heights, a strip of light under each, drawers or a plinth below. */
function cabinet(w: number, h: number, d: number, boards: number[], { of = P.WHITE, back = of, base = 0.1, drawers, lit = true, sides = true }: Cabinet = {}) {
  const t = 0.03, inside = w - t * 2;
  return shape((m) => {
    m.use(back).box(0, base, 0.012, w - 0.004, h - base, 0.02);
    m.use(of);
    if (sides) for (const s of [-1, 1]) m.box(s * (w / 2 - t / 2), 0, d / 2, t, h, d);
    m.box(0, h - 0.06, d / 2, inside, 0.06, d);
    for (const y of boards) m.box(0, y - 0.028, d / 2, inside, 0.028, d - 0.01);
    if (drawers) {
      const rows = Math.max(1, Math.round((base - 0.08) / 0.24)), high = (base - 0.08) / rows, cols = w > 0.8 ? 2 : 1, wide = inside / cols;
      m.use(P.COAL).box(0, 0, d / 2 - 0.03, inside, base - 0.01, d - 0.05);
      for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
        const x = (k - (cols - 1) / 2) * wide, y = 0.08 + r * high;
        m.use(drawers).box(x, y + 0.004, d - 0.022, wide - 0.008, high - 0.008, 0.026, 0.004);
        m.use(P.GOLD).box(x, y + high * 0.72, d - 0.002, 0.12, 0.012, 0.016, 0.004);
      }
      m.use(of).box(0, base - 0.012, d / 2, inside, 0.022, d);
    } else m.box(0, 0, d / 2 - 0.02, inside, base, d - 0.04);
    if (lit) { m.use(P.LIGHT); for (const y of [...boards, h - 0.032]) if (y > 0.55) m.box(0, y - 0.04, d - 0.05, inside - 0.05, 0.01, 0.016); }
  });
}

interface Counter { top?: Stuff; front?: Stuff; ribs?: number; line?: boolean; sign?: boolean; accent?: Stuff }
/** A counter with its front to the guests (+z), a line of light under its top; ribs: so many battens down the front. */
function counter(w: number, d: number, h: number, { top = MARBLE, front = P.WHITE, ribs = 0, line = true, sign = false, accent }: Counter = {}) {
  return shape((m) => {
    m.use(P.COAL).box(0, 0, -0.01, w - 0.06, 0.09, d - 0.1);
    m.use(front).box(0, 0.09, 0, w - 0.01, h - 0.13, d - 0.06);
    if (ribs) for (let k = 0; k < ribs; k++) m.box((k - (ribs - 1) / 2) * ((w - 0.03) / ribs), 0.09, d / 2 - 0.03, ((w - 0.03) / ribs) * 0.72, h - 0.15, 0.036, 0.013);
    if (accent) m.use(accent).box(0, 0.09, d / 2 - 0.028, w - 0.012, 0.16, 0.008);
    if (sign) m.use(SIGN).box(0, h * 0.42, d / 2 - 0.028, Math.min(0.9, w * 0.5), 0.2, 0.016, 0.004);
    m.use(top).box(0, h - 0.04, 0, w, 0.04, d, 0.008);
    if (line) m.use(P.LIGHT).box(0, h - 0.054, d / 2 - 0.022, w - 0.06, 0.012, 0.012);
  });
}
/** Four slats round an opening whose middle is at height y: half width, half height. */
const rim = (m: Mold, hw: number, hh: number, y: number, t = 0.03, deep = 0.05) => m.box(0, y - hh - t, deep / 2, (hw + t) * 2, t, deep, 0.006).box(0, y + hh, deep / 2, (hw + t) * 2, t, deep, 0.006).box(-hw - t / 2, y - hh, deep / 2, t, hh * 2, deep).box(hw + t / 2, y - hh, deep / 2, t, hh * 2, deep);
/** The outline of a board with round corners, as a line that comes back to its start. */
function outline(hw: number, hh: number, r: number, y: number, z: number, n = 7): P3[] {
  const out: P3[] = [];
  for (const [sx, sy, a] of [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]]) for (let k = 0; k <= n; k++) { const t = (a + k / n) * Math.PI / 2; out.push([sx * (hw - r) + Math.cos(t) * r, y + sy * (hh - r) + Math.sin(t) * r, z]); }
  return [...out, out[0]];
}
/** A table: its top and four square legs, or a closed block under it. */
const desk = (w: number, d: number, h: number, top: Stuff, legs: Stuff = P.COAL) => shape((m) => {
  m.use(top).box(0, h - 0.035, 0, w, 0.035, d, 0.008); m.use(legs);
  for (const x of [-1, 1]) for (const z of [-1, 1]) m.box(x * (w / 2 - 0.045), 0, z * (d / 2 - 0.045), 0.045, h - 0.035, 0.045);
  m.box(0, h - 0.1, 0, w - 0.1, 0.05, 0.03);
});
const block = (w: number, h: number, d: number, of: Stuff, r = 0.01) => shape((m) => { m.use(of).box(0, 0, 0, w, h, d, r); });
const SOFA2 = P.sofa(2), SOFA3 = P.sofa(3);

// ---------- one shop
/** A wall seen from inside. u runs along it, from the end nearest the main door. */
interface Wall { e: Edge; len: number; back: boolean }
interface Row { from?: number; to?: number; most?: number; fill?: boolean; far?: boolean; closes?: boolean }

class Shop {
  private goods = new Goods(); private patches = new Patches();
  private glass: number[] = []; private glassN: number[] = [];
  private mirrors: { w: Wall; soft: number; at: THREE.Vector4[] } | null = null;
  readonly floor: ShopFloor; readonly walls: Wall[]; readonly shows: Wall[];
  private covered: { w: Wall; a: number; b: number }[] = [];
  readonly high: number;
  readonly area: number;            // m²
  readonly level: number;           // 0, or 1 on the upper floor of a shop on two
  private seed: number;

  constructor(readonly s: Space, private ready: Map<string, Mold>) {
    const d = s.doors.find((d) => d.side === 'corridor') ?? s.doors[0], far = (x: number, z: number) => (d ? Math.hypot(x - d.x, z - d.z) : 0);
    const wall = (e: Edge): Wall => ({ e, len: e.len, back: far(e.ax, e.az) > far(e.ax - e.nz * e.len, e.az + e.nx * e.len) });
    this.level = s.level; this.floor = new ShopFloor(s.tris, s.doors, s.keep); this.area = s.tris.reduce((m, [ax, az, bx, bz, cx, cz]) => m + Math.abs((bx - ax) * (cz - az) - (bz - az) * (cx - ax)) / 2, 0); this.walls = s.walls.map(wall); this.shows = s.shows.map(wall); this.high = s.ceil;
    this.seed = 2166136261;
    for (const k of s.seed) this.seed = Math.imul(this.seed ^ k.charCodeAt(0), 16777619);
  }
  /** Chance, but always the same for the same unit. */
  roll() { this.seed = Math.imul(this.seed ^ (this.seed >>> 15), 2246822507); this.seed ^= this.seed >>> 13; return (this.seed >>> 0) / 4294967296; }
  pick<T>(...list: T[]) { return list[Math.floor(this.roll() * list.length) % list.length]; }
  /** How many of something: `n`, or in a large shop one for every `per` m². */
  up(n: number, per: number) { return Math.max(n, Math.round(this.area / per)); }
  /** Several units joined into one hall. */
  get large() { return this.area > 160; }
  any(by: number) { return (this.roll() - 0.5) * 2 * by; }
  /** A ready-made model, or one of our own while it has not arrived. */
  model(name: string, own: Thing): Thing { return this.ready.get(name) ?? own; }
  has(name: string) { return this.ready.has(name); }

  /** The wall for what a shop is about (its counter, its chairs), the one across from it, and the others. The longest,
   *  but not the one right beside a door when the wall across is about as long: nobody comes in behind a counter. */
  get sides(): { a: Wall | null; b: Wall | null; rest: Wall[] } {
    const [long] = this.walls;
    if (!long) return { a: null, b: null, rest: [] };
    const across = this.walls.find((w) => w.e.nx * long.e.nx + w.e.nz * long.e.nz < -0.7) ?? null, rest = this.walls.filter((w) => w !== long && w !== across);
    const clear = ({ e }: Wall) => this.s.doors.reduce((far, d) => Math.min(far, (e.ax - d.x) * e.nx + (e.az - d.z) * e.nz), 99);   // from the nearest door to this wall
    return across && across.len > long.len * 0.8 && clear(across) > clear(long) + 0.3 ? { a: across, b: long, rest } : { a: long, b: across, rest };
  }
  /** A place on a wall, facing the room. */
  at(w: Wall, u: number, y = 0, z = 0, turn = 0) {
    const e = w.e, v = w.back ? w.len - u : u;
    return new Spot(e.ax - e.nz * v, this.s.lo, e.az + e.nx * v, Math.atan2(-e.nx, -e.nz)).to(0, y, z, turn);
  }

  // ----- putting things down
  put(t: Thing, at: Spot, first?: P3, second?: P3, size?: number | P3) { this.goods.put(typeof t === 'function' ? t() : t, at, first, second, size); }
  dark(at: Spot, w: number, d: number, much = 0.42, soft = 0.16) { this.patches.put(at, w, d, much, soft); }
  /** Furniture on the floor, if there is room for it. */
  stand(t: Thing, at: Spot, area: Area, first?: P3, second?: P3, size?: number | P3) {
    if (!this.floor.place(at, area)) return false;
    this.put(t, at, first, second, size);
    this.dark(at.to((area[0] + area[1]) / 2, 0, (area[2] + area[3]) / 2), (area[1] - area[0]) * 0.8, (area[3] - area[2]) * 0.8);
    return true;
  }
  /** Things side by side: `n` of them over `wide` metres, or as many as fit at this distance. */
  line(at: Spot, wide: number, pitch: number, put: (at: Spot, i: number, n: number) => void) {
    const n = Math.max(1, Math.floor(wide / pitch + 0.01));
    for (let i = 0; i < n; i++) put(at.to((i - (n - 1) / 2) * (wide / n), 0, 0), i, n);
  }
  /** Clothes on a rail; `at` is its middle. The same piece a few times, then the next colour. */
  rail(at: Spot, wide: number, what: Thing, dyes: P3[], { pitch = 0.085, second, run = 3, size = 1 }: { pitch?: number; second?: P3; run?: number; size?: number } = {}) {
    this.put(shape((m) => { m.use(P.CHROME).tube([[-wide / 2, 0, 0], [wide / 2, 0, 0]], 0.0125, 8); }), at);
    if (this.large) what = P.PLAIN.get(what) ?? what;
    const from = Math.floor(this.roll() * dyes.length);
    this.line(at.to(0, -0.002, 0), wide - 0.12, pitch, (p, i) => this.put(what, p.to(this.any(0.012), 0, 0, this.any(0.09)), dyes[(from + Math.floor(i / run)) % dyes.length], second, size));
  }
  /** Folded things on top of each other. */
  pile(at: Spot, n: number, what: Thing, high: number, dyes: P3[], second?: P3) {
    const from = Math.floor(this.roll() * dyes.length);
    for (let k = 0; k < n; k++) this.put(what, at.to(this.any(0.004), k * high, this.any(0.005), this.any(0.025)), dyes[(from + (n > 4 ? k >> 1 : 0)) % dyes.length], second);
  }
  /** Clean glass: upright (w wide, from y0 to y1), or lying at height y0 (d deep). */
  pane(at: Spot, w: number, y0: number, y1: number) { this.sheet([at.to(-w / 2, y0, 0), at.to(w / 2, y0, 0), at.to(w / 2, y1, 0), at.to(-w / 2, y1, 0)], [Math.sin(at.a), 0, Math.cos(at.a)]); }
  lid(at: Spot, w: number, d: number, y: number) { this.sheet([at.to(-w / 2, y, d / 2), at.to(w / 2, y, d / 2), at.to(w / 2, y, -d / 2), at.to(-w / 2, y, -d / 2)], [0, 1, 0]); }
  private sheet(q: Spot[], n: P3) { for (const k of [0, 1, 2, 0, 2, 3]) { this.glass.push(q[k].x, q[k].y, q[k].z); this.glassN.push(...n); } }
  /** A real mirror. All mirrors of a shop hang on one wall. */
  mirror(w: Wall, u: number, y: number, hw: number, hh: number, soft = 0) {
    this.mirrors ??= { w, soft, at: [] };
    if (this.mirrors.w === w) this.mirrors.at.push(new THREE.Vector4(w.back ? w.len - u : u, y, hw, hh));
  }

  // ----- finding room
  /** The stretches of a wall with empty floor in front of them, `deep` metres far. */
  private runs(w: Wall, deep: number, from: number, to: number) {
    const out: [number, number][] = [], step = 0.05;
    for (let u = Math.max(0, from) + step / 2; u < Math.min(w.len, to); u += step) {
      const [z] = this.floor.ahead(this.at(w, u), deep), last = out[out.length - 1];
      if (!z || z[0] > 0.12 || z[1] < deep - 0.11) continue;
      if (last && u - last[1] < step * 1.5) last[1] = u; else out.push([u, u]);
    }
    return out;
  }
  /** The longest stretch of a wall with `deep` metres of empty floor before it. */
  room(w: Wall | null, deep: number) { return w ? this.runs(w, deep, 0, 99).reduce((m, [a, b]) => Math.max(m, b - a), 0) : 0; }
  /** Things side by side along a wall, as many as fit. fill: made wide enough to close the row. far: from the far end. */
  row(w: Wall | null | undefined, wide: number, deep: number, put: (at: Spot, u: number, wide: number, i: number) => void, { from = 0, to = 99, most = 99, fill = false, far = false, closes = false }: Row = {}) {
    if (!w) return 0;
    let n = 0;
    const runs = this.runs(w, deep, from, to);
    for (const [a, b] of far ? runs.reverse() : runs) {
      const fits = Math.floor((b - a + 0.06) / wide), k = Math.min(most - n, fits);
      if (k < 1) continue;
      const p = Math.min((b - a) / k, wide * (fill ? 1.45 : 1.3)), start = far ? b - p * k : k < fits ? a : a + (b - a - p * k) / 2, half = (fill ? p : wide) / 2;
      for (let i = 0; i < k; i++) {
        const u = start + p * ((far ? k - 1 - i : i) + 0.5), at = this.at(w, u);
        if (!this.floor.place(at, [-half, half, 0, deep], { closes })) continue;
        this.covered.push({ w, a: u - half, b: u + half }); put(at, u, fill ? p : wide, n++);
      }
    }
    return n;
  }
  /** One thing by the first of these walls that has room for it. */
  one(walls: (Wall | null)[], wide: number, deep: number, put: (at: Spot, u: number, w: Wall) => void, o: Row = {}) {
    return walls.some((w) => w && this.row(w, wide, deep, (at, u) => put(at, u, w), { ...o, most: 1 }) > 0);
  }
  /** Something on every stretch of wall that nothing stands against: `wide` metres each, evenly spaced. */
  hang(wide: number, put: (at: Spot, i: number) => void, { pitch = wide + 0.7, most = 99 } = {}) {
    let n = 0;
    for (const w of this.walls) {
      let from = 0;
      for (const c of [...this.covered.filter((c) => c.w === w).sort((p, q) => p.a - q.a), { a: w.len, b: w.len }]) {
        const free = c.a - from, k = free < wide + 0.24 ? 0 : Math.max(1, Math.floor(free / pitch));
        for (let i = 0; i < k && n < most; i++) put(this.at(w, from + (free * (i + 0.5)) / k), n++);
        from = Math.max(from, c.b);
      }
    }
  }
  /** Things that stand free in the middle, in rows along the longest wall, with a way of at least `aisle` round them.
   *  even (large halls): when there is room for more than `most`, they stand further apart, over the whole room. */
  middle(long: number, deep: number, put: (at: Spot, i: number) => void, { aisle = 0.95, most = 99, rows = 99, from = 0, to = 99, even = this.large }: { aisle?: number; most?: number; rows?: number; from?: number; to?: number; even?: boolean } = {}) {
    const w = this.walls[0] ?? this.across(), step = 0.1, far = this.s.box.min.distanceTo(this.s.box.max);
    const all = Array.from({ length: Math.floor(Math.min(w.len, to) / step) }, (_, i) => this.floor.ahead(this.at(w, (i + 0.5) * step), far));
    const spots = (aisle: number) => {
      const out: Spot[] = [], need = deep + aisle * 2, ok = (i: number) => i * step >= from && !!all[i] && all[i].some(([a, b]) => b - a >= need);
      for (let i = 0; i < all.length; i++) {
        if (!ok(i)) continue;
        let j = i;
        while (ok(j + 1)) j++;
        const a = i * step, b = (j + 1) * step, k = Math.floor((b - a - aisle * 0.6) / (long + aisle));
        for (let c = 0; c < k; c++) {
          const u = a + ((b - a) * (c + 0.5)) / k;   // here; and across the room: wherever the floor is empty over the whole length of the thing (a column or a stair may stand in the row)
          const across = all.slice(Math.floor((u - long / 2) / step), Math.ceil((u + long / 2) / step)).reduce((p, q) => p.flatMap(([p0, p1]) => q.map(([q0, q1]): [number, number] => [Math.max(p0, q0), Math.min(p1, q1)])).filter(([z0, z1]) => z1 - z0 >= deep));
          for (const [z0, z1] of across) {
            const r = Math.min(even ? 99 : rows, Math.floor((z1 - z0 - aisle) / (deep + aisle) + 0.01)), gap = (z1 - z0 - r * deep) / (r + 1);
            for (let q = 0; q < r; q++) out.push(this.at(w, u, 0, z0 + gap * (q + 1) + deep * (q + 0.5)));
          }
        }
        i = j;
      }
      return out;
    };
    let list = spots(aisle), n = 0;
    if (even) for (let more = 0.2; list.length > most && more < 6; more += 0.2) { const next = spots(aisle + more); if (next.length < most * 0.75) break; list = next; }
    for (const at of list) if (n < most && this.floor.place(at, [-long / 2, long / 2, -deep / 2, deep / 2])) put(at, n++);
    return n;
  }
  /** Just inside the street doors, on both sides of the way in: turned to those who come in, `ahead` metres from the door. */
  greet(ahead: number, aside: number, [w, d]: [number, number], put: (at: Spot, i: number) => void, most = 99) {
    let n = 0;
    for (const door of this.s.doors) if (door.side === 'front') for (const side of [-1, 1]) {
      const at = new Spot(door.x, this.s.lo, door.z, Math.atan2(door.nx, door.nz)).to(side * aside, 0, -ahead);
      if (n < most && this.floor.place(at, [-w / 2, w / 2, -d / 2, d / 2])) put(at, n++);
    }
  }
  /** For a room of glass all round: a line beside it, along its longest side. */
  private across(): Wall {
    const { box, turn: t } = this.s, c = box.getCenter(new THREE.Vector3()), r = Math.hypot(box.max.x - box.min.x, box.max.z - box.min.z) / 2;
    return { e: { ax: c.x - t.x * r + t.y * r, az: c.z - t.y * r - t.x * r, len: r * 2, nx: t.y, nz: -t.x }, len: r * 2, back: false };
  }
  /** A large room has space to wait in its middle: sofas back to back on a rug. */
  lobby(dye: P3, cushion: P3, rug: string, edge: string) {
    this.middle(1.75, 1.7, (at) => {
      this.rug(at, 2.5, 2.5, rug, edge); this.dark(at, 1.6, 1.55, 0.5);
      for (const t of [0, Math.PI]) this.put(SOFA2, at.to(0, 0, 0, t).to(0, 0, 0.42), dye, cushion);
    }, { aisle: 1.35, most: this.up(3, 48), rows: 1 });
  }
  /** Behind the shop windows, looking out. */
  windows(put: (at: Spot, i: number) => void, { pitch = 0.95, most = 99, size = 0.6 } = {}) {
    let n = 0;
    for (const w of this.shows) {
      let k = 0;   // a hall has long windows: every second place stays free
      this.row(w, Math.min(pitch, 0.99), size + 0.16, (at) => { if (n < most && !(this.large && pitch < 1.5 && k++ % 2)) put(at.to(0, 0, 0.12 + size / 2, Math.PI), n++); }, { most: Math.max(1, Math.floor(w.len / pitch)) });
    }
    return n;
  }
  /** Corners that nobody needs, the ones far from the door first. */
  corners(most: number, put: (at: Spot) => void, r = 0.27) {
    const d = this.s.doors[0], spots = this.walls.flatMap((w) => [this.at(w, r + 0.04, 0, r + 0.04), this.at(w, w.len - r - 0.04, 0, r + 0.04)]).sort((p, q) => (d ? Math.hypot(q.x - d.x, q.z - d.z) - Math.hypot(p.x - d.x, p.z - d.z) : 0));
    let n = 0;
    for (const at of spots) if (n < most && this.floor.place(at, [-r, r, -r, r])) { put(at); n++; }
  }

  // ----- what many shops have
  plant(at: Spot, size = 1) {
    const pot = this.pick('#eceae4', '#2b2c2e', '#c8764f', '#d9d2c4'), potted = this.ready.get('pottedPlant');
    if (potted && this.roll() < 0.45) this.put(potted, at.to(0, 0, 0, this.roll() * 6), undefined, undefined, size * 1.35);
    else this.put(P.palm, at.to(0, 0, 0, this.roll() * 6), hue(pot), undefined, size);
    this.dark(at, 0.32 * size, 0.32 * size, 0.5);
  }
  flowers(at: Spot, vase = WHITE_, size = 1) {
    const f = this.ready.get('flowers');
    this.put(f ? P.vase : P.smallPlant, at, vase, undefined, size);
    if (f) for (const t of [0, 2.4]) this.put(f, at.to(0, 0.055 * size, 0, t + this.roll()), undefined, undefined, size);
  }
  /** The till: a counter before a wall, with room for one behind it. */
  till(walls: (Wall | null)[], o: Counter & { wide?: number; far?: boolean; extra?: (at: Spot) => void } = {}) {
    const wide = o.wide ?? 1.3, h = 1.02;
    return this.one(walls, wide, 1.2, (at) => {
      this.put(counter(wide, 0.5, h, o), at.to(0, 0, 0.92)); this.dark(at.to(0, 0, 0.92), wide, 0.42);
      this.put(P.till, at.to(-wide * 0.2, h, 0.88, Math.PI));
      this.put(P.stool, at.to(this.any(0.2), 0, 0.36), BLACK_, undefined, [1, 1.25, 1]);
      this.flowers(at.to(wide * 0.36, h, 0.95));
      o.extra?.(at);
    }, { far: o.far, closes: true });
  }
  /** Lamps on a rail under the ceiling, turned to a wall. */
  track(w: Wall | null | undefined, z = 1.0, hex = '#1f2022') {
    if (!w || w.len < 1.5) return;
    this.put(shape((m) => { m.use(paint(hex)).box(0, -0.022, 0, w.len - 0.6, 0.022, 0.036); }), this.at(w, w.len / 2, this.high, z));
    this.line(this.at(w, w.len / 2, this.high - 0.012, z, Math.PI), w.len - 0.8, 0.95, (at) => this.put(P.spot, at.to(0, 0, 0, this.any(0.3)), hue(hex)));
  }
  /** Upright battens on a wall. */
  slats(at: Spot, wide: number, y0: number, y1: number, of: Stuff, pitch = 0.075) {
    this.put(shape((m) => { m.use(P.COAL).box(0, y0, 0.006, wide, y1 - y0, 0.01); m.use(of); const n = Math.floor(wide / pitch); for (let k = 0; k < n; k++) m.box((k - (n - 1) / 2) * pitch, y0, 0.026, pitch * 0.55, y1 - y0, 0.032); }), at);
  }
  /** In a hall every fifth bay is a small stage: battens, a step with a line of light, somebody wearing the clothes. */
  stage(at: Spot, wide: number, of: Stuff, wear: (at: Spot) => void) {
    this.slats(at, wide - 0.02, 0.14, 2.4, of);
    this.put(shape((m) => {
      m.use(P.WHITE).box(0, 0, 0.27, wide - 0.02, 0.14, 0.54, 0.012); m.use(P.LIGHT).box(0, 0.03, 0.538, wide - 0.1, 0.012, 0.012).box(0, 2.38, 0.075, wide - 0.1, 0.014, 0.02);
    }), at);
    wear(at.to(0, 0.14, 0.27));
  }
  rug(at: Spot, w: number, d: number, hex: string, edge = hex) { this.put(shape((m) => { m.use(paint(edge, 0)).box(0, 0.01, 0, w, 0.014, d, 0.004); m.use(paint(hex, 0)).box(0, 0.012, 0, w - 0.14, 0.014, d - 0.14); }), at); }
  /** A framed picture, its middle at height y: a few plain shapes in these colours. */
  picture(at: Spot, w: number, h: number, y: number, frame: Stuff, hexes: string[], ground = '#efe9dc') {
    const a = this.roll(), b = this.roll(), k = Math.floor(this.roll() * 3), [c1, c2 = c1, c3 = c1] = hexes;
    this.put(shape((m) => {
      rim(m.use(frame), w / 2, h / 2, y, 0.022, 0.034); m.use(paint(ground, 0.12)).box(0, y - h / 2, 0.01, w, h, 0.012);
      const disc = (x: number, v: number, r: number, hex: string, z: number) => { m.use(paint(hex, 0.05)).at([x * w, y + v * h, z], [Math.PI / 2, 0, 0], () => { m.turn([[0, 0.002], [r, 0.002], [r, 0]], 28); }); };
      const bar = (x0: number, x1: number, v0: number, v1: number, hex: string, z: number) => m.use(paint(hex, 0.05)).box(((x0 + x1) / 2) * w, y + v0 * h, z, (x1 - x0) * w, (v1 - v0) * h, 0.002);
      if (k === 0) { bar(-0.4, 0.4, -0.4, -0.1 + a * 0.1, c1, 0.019); bar(-0.4, 0.1 + b * 0.3, -0.4, -0.25, c2, 0.021); disc(-0.12 + a * 0.24, 0.16, Math.min(w, h) * 0.17, c3, 0.02); }
      else if (k === 1) { for (let i = 0; i < 5; i++) bar(-0.36 + i * 0.15, -0.25 + i * 0.15, -0.36, -0.1 + (((i * 7 + Math.floor(a * 5)) % 5) / 5) * 0.46, [c1, c2, c3][i % 3], 0.019); }
      else { disc(-0.14, 0.12, Math.min(w, h) * 0.24, c1, 0.019); disc(0.14, -0.1, Math.min(w, h) * 0.3, c2, 0.0215); disc(0.1, 0.22, Math.min(w, h) * 0.1, c3, 0.024); }
    }), at);
  }
  /** Someone to wear it: 0 suit, 1 T-shirt, 2 pyjama, 3 robe. */
  dummy(kind: number, at: Spot, above: P3, below: P3) { this.put([...P.MEN, ...P.WOMEN][kind], at.to(0, 0, 0, this.any(0.25)), above, below); this.dark(at, 0.3, 0.3, 0.45); }

  done(): Filled {
    const g = this.glass.length ? new THREE.BufferGeometry() : null;
    g?.setAttribute('position', new THREE.Float32BufferAttribute(this.glass, 3)); g?.setAttribute('normal', new THREE.Float32BufferAttribute(this.glassN, 3));
    // a mat behind the way in: the door on the corridor, or every door on the street
    const real = this.s.doors.filter((d) => d.side !== 'stair'), main = real.find((d) => d.side === 'corridor');
    for (const d of main ? [main] : real) this.put(shape((m) => { m.use(paint('#3d3e40', 0)).box(0, 0.012, 0.52, d.half * 1.5, 0.012, 0.56, 0.003); }), new Spot(d.x, this.s.lo, d.z, Math.atan2(-d.nx, -d.nz)));
    const m = this.mirrors;
    return { goods: this.goods.geometry(), patches: this.patches.geometry(), panes: g, mirror: m && { wall: m.w.e, out: 0.045, at: m.at, soft: m.soft }, solid: (x, z) => this.floor.solid(x, z) };
  }
}

// ---------- the kinds
interface Kind { style: Style; needs: SetName[]; fill(s: Shop): void }
const SHIRTS = P.dye('#f1f0ec', '#a9c3dd', '#26324a', '#c9ced3', '#7d2233', '#6b7a5a', '#d8c6a4', '#4d6b8f'), JACKETS = P.dye('#1f2430', '#3a3f47', '#6d5a45', '#22304a', '#8a8d90', '#1b1b1d'), CHINOS = P.dye('#c3ad86', '#2a3040', '#6d6657', '#3d3f43', '#8c6f4e'), DENIM = P.dye('#2b4668', '#1f2c42', '#5b7ea6', '#3a3d44');
const PASTELS = P.dye('#f3c9d3', '#f7e4d8', '#d6c3e6', '#f1eee9', '#c7dcd8', '#e79ab0', '#b34a68', '#7c2440'), HAIR = P.dye('#16100d', '#2a1a12', '#16100d', '#5a2f1a', '#8a4a22', '#d9b06a', '#5a1f3a', '#8f78b8', '#c9a27a');
const LEATHERS = P.dye('#1c1a1b', '#5b2f1c', '#8c5a34', '#c8b59a', '#7a2230', '#e6ddd0');

/** Shelves full of bottles, tubes and boxes, one product after the other, each in its own colour. */
function bottles(s: Shop, at: Spot, wide: number, boards: number[], deep: number) {
  const dyes = P.dye('#5a37a8', '#2e7d5b', '#e6e1d6', '#c9372c', '#26262a', '#e59a2f', '#3b78b8', '#d77fa1', '#8c5a34', '#d9d0bd'), caps = P.dye('#2c1d63', '#f3f1ec', '#1b1b1d', '#e8c891', '#f3f1ec');
  for (const y of boards) {
    const parts = wide > 0.8 ? 2 : 1;
    for (let p = 0; p < parts; p++) {
      const a = s.pick(...dyes), b = s.pick(...caps), what = s.pick(...P.FLASKS, P.FLASKS[0], P.BOTTLES[4]), w = wide / parts - 0.05, box = what === P.BOTTLES[4];
      s.line(at.to((p - (parts - 1) / 2) * (wide / parts), y, deep), w, box ? 0.08 : 0.088, (q) => { s.put(what, q, a, b, box ? [1, 1.25, 1] : 1.12); if (box) s.put(what, q.to(0, 0, -0.07), a, b, [1, 1.25, 1]); });
    }
  }
}

/** Men's clothes: tall cabinets for the walls, a table for the middle, somebody for the window. */
function mens(s: Shop) {
  const wood = s.pick(P.OAK, P.WHITE, P.WALNUT), back = wood === P.WALNUT ? paint('#d9c9ae') : LIT, D = 0.56;
  const shoes = (at: Spot, wide: number, y: number, z: number, sneaker = s.model('sneakerFar', P.shoe)) => { const run = s.pick(true, false), dye = s.pick(...LEATHERS); s.line(at.to(0, y, z), wide, 0.27, (q) => { for (const x of [-0.055, 0.055]) if (run) s.put(sneaker, q.to(x, 0, 0, 0.35), hue(s.pick('#2b5fa8', '#b3261f', '#26262a', '#5b8a3a')), WHITE_); else s.put(P.shoe, q.to(x, 0, 0, 0.35), dye, BLACK_); }); };
  const bay = (at: Spot, wide: number, i: number) => {
    const w = wide - 0.06;
    s.dark(at.to(0, 0, D / 2), wide, D);
    if (s.large && i % 5 === 4) s.stage(at, wide, wood === P.WALNUT ? P.OAK : P.WALNUT, (q) => s.dummy(i % 2, q, i % 2 ? s.pick(...SHIRTS) : s.pick(...JACKETS), s.pick(...CHINOS)));
    else if (i % 3 === 0) {   // shirts over trousers
      s.put(cabinet(wide, 2.4, D, [1.18], { of: wood, back }), at);
      s.rail(at.to(0, 2.12, D / 2), w, P.shirt, SHIRTS, { second: s.pick(WHITE_, SHIRTS[1]) }); s.rail(at.to(0, 1.02, D / 2), w, P.trousers, s.pick(CHINOS, DENIM), { pitch: 0.075 });
    } else if (i % 3 === 1) {   // folded, shoes on top
      const y = [0.5, 0.86, 1.22, 1.58, 1.96];
      s.put(cabinet(wide, 2.4, D - 0.14, y, { of: wood, back, base: 0.46, drawers: wood }), at);
      for (const h of y.slice(0, 3)) s.line(at.to(0, h, 0.22), w, 0.35, (q) => (h < 0.6 ? s.pile(q, 4, P.jeans, 0.05, DENIM, DENIM[2]) : s.pile(q, 3 + Math.floor(s.roll() * 4), P.folded, 0.036, SHIRTS)));
      for (const h of y.slice(3)) shoes(at, w - 0.06, h, 0.22);
    } else {   // jackets, drawers below, caps above
      s.put(cabinet(wide, 2.4, D, [2.02], { of: wood, back, base: 0.72, drawers: wood }), at);
      s.rail(at.to(0, 1.86, D / 2), w, P.jacket, JACKETS, { pitch: 0.1, run: 2, second: s.pick(WHITE_, SHIRTS[1]) });
      s.line(at.to(0, 2.02, D / 2 + 0.02), w, 0.24, (q) => s.put(P.cap, q.to(0, 0, 0, s.any(0.4)), s.pick(...JACKETS, ...SHIRTS), s.pick(...JACKETS)));
      shoes(at, w - 0.06, 0.72, 0.3);
    }
  };
  const table = (at: Spot, i: number) => {
    s.rug(at, 2.3, 1.5, '#8b8172', '#5d564b');
    if (i % 3 === 2) { s.put(P.stool, at.to(-0.4, 0, 0), hue('#5b2f1c'), undefined, 1.1); s.put(P.stool, at.to(0.4, 0, 0), hue('#5b2f1c'), undefined, 1.1); s.dark(at.to(-0.4, 0, 0), 0.3, 0.3); s.dark(at.to(0.4, 0, 0), 0.3, 0.3); return; }
    s.put(shape((m) => { m.use(P.WHITE).box(0, 0.72, 0, 1.5, 0.05, 0.8, 0.01).box(0, 0.22, 0, 1.4, 0.03, 0.7); for (const x of [-0.7, 0.7]) m.box(x, 0, 0, 0.05, 0.72, 0.74); m.use(wood).box(0, 0.77, 0, 0.7, 0.14, 0.4, 0.01); }), at); s.dark(at, 1.4, 0.7);
    for (const x of [-0.55, 0.55]) for (const z of [-0.19, 0.19]) s.pile(at.to(x, 0.77, z, z < 0 ? Math.PI : 0), 3 + Math.floor(s.roll() * 3), P.folded, 0.036, SHIRTS);
    s.pile(at.to(-0.16, 0.91, 0), 3, P.folded, 0.036, SHIRTS); s.put(P.cap, at.to(0.17, 0.91, 0, 0.4), s.pick(...JACKETS), BLACK_);
    s.line(at.to(0, 0.25, 0), 1.2, 0.4, (q) => s.pile(q, 3, P.jeans, 0.05, DENIM, DENIM[2]));
  };
  const show = (at: Spot, i: number) => {
    if (i % 3 === 2) {   // a stand of shoes, as in the mall
      s.put(shape((m) => { m.use(P.WHITE); for (const x of [-0.42, 0.42]) m.box(x, 0, 0, 0.03, 1.65, 0.34); for (const h of [0.12, 0.5, 0.88, 1.26, 1.63]) m.box(0, h, 0, 0.82, 0.024, 0.34); m.use(P.LIGHT); for (const x of [-0.4, 0.4]) m.box(x, 0.1, 0.165, 0.012, 1.5, 0.012); }), at);
      for (const h of [0.144, 0.524, 0.904, 1.284]) shoes(at, 0.8, h, 0, s.model(s.large ? 'sneakerFar' : 'sneaker', P.shoe)); s.dark(at, 0.8, 0.3);
    } else s.dummy(i % 2 ? 1 : 0, at, i % 2 ? s.pick(...SHIRTS) : s.pick(...JACKETS, hue('#a5774a')), s.pick(...CHINOS));
  };
  return { deep: D, bay, table, show };
}
/** The same for women's wear and accessories. */
function womens(s: Shop) {
  const rose = paint('#e9a9ba', 0.4), D = 0.5;
  const bay = (at: Spot, wide: number, i: number) => {
    const w = wide - 0.06, k = i % 4;
    s.dark(at.to(0, 0, D / 2), wide, D);
    if (s.large && i % 5 === 4) s.stage(at, wide, rose, (q) => s.dummy(i % 2 ? 2 : 3, q, s.pick(...PASTELS), s.pick(...PASTELS)));
    else if (k === 0) { s.put(cabinet(wide, 2.4, D, [2.02], { back: LIT, base: 0.5, drawers: rose }), at); s.rail(at.to(0, 1.9, D / 2), w, P.robe, PASTELS, { pitch: 0.1, run: 2 }); s.line(at.to(0, 2.02, 0.24), w, 0.4, (q) => s.put(P.giftBox, q.to(0, 0, 0, s.any(0.1)), s.pick(...PASTELS), hue('#e8c891'))); }
    else if (k === 1) { const y = [0.74, 1.12, 1.5, 1.88]; s.put(cabinet(wide, 2.4, 0.36, y, { back: LIT, base: 0.7, drawers: rose }), at); for (const h of [y[0], y[2], y[3]]) s.line(at.to(0, h, 0.2), w - 0.04, 0.36, (q) => s.put(P.bag, q.to(0, 0, 0, s.any(0.25)), s.pick(...LEATHERS, hue('#d98aa3')), undefined, 0.98));
      s.line(at.to(0, y[1], 0.2), w - 0.04, 0.25, (q) => { const dye = s.pick(...LEATHERS, hue('#d98aa3'), hue('#b34a68')); for (const x of [-0.05, 0.05]) s.put(P.stiletto, q.to(x, 0, 0, 0.35), dye); }); }
    else if (k === 2) { s.put(cabinet(wide, 2.4, D, [1.24], { back: LIT, base: 0.4, drawers: rose }), at); s.rail(at.to(0, 2.2, D / 2), w, P.top, PASTELS); s.rail(at.to(0, 1.1, D / 2), w, P.top, PASTELS, { size: 0.95 }); }
    else { const y = [0.5, 0.82, 1.14, 1.46]; s.put(cabinet(wide, 2.4, 0.42, [...y, 1.74], { back: LIT, base: 0.46, drawers: rose }), at); for (const h of y) s.line(at.to(0, h, 0.22), w, 0.32, (q) => s.pile(q, 3 + Math.floor(s.roll() * 3), P.folded, 0.036, PASTELS)); s.line(at.to(0, 1.74, 0.22), w, 0.42, (q) => s.put(P.torso, q, s.pick(...PASTELS), undefined, 0.92)); }
  };
  const table = (at: Spot, i: number) => {
    s.dark(at, 1.35, 0.65);
    if (i % 2) {   // rings, necklaces and scent under glass
      s.put(shape((m) => { m.use(P.WHITE).box(0, 0, 0, 1.4, 0.62, 0.6, 0.01); m.use(P.GOLD); for (const x of [-0.69, 0.69]) for (const z of [-0.29, 0.29]) m.box(x, 0.62, z, 0.014, 0.44, 0.014); for (const z of [-0.29, 0.29]) m.box(0, 1.05, z, 1.38, 0.012, 0.014); m.use(paint('#f3dfe0', 0)).box(0, 0.62, 0, 1.36, 0.01, 0.56); m.use(P.LIGHT).box(0, 1.035, 0.28, 1.34, 0.01, 0.012); }), at);
      for (const z of [-0.29, 0.29]) s.pane(at.to(0, 0, z), 1.38, 0.63, 1.05); for (const x of [-0.69, 0.69]) s.pane(at.to(x, 0, 0, Math.PI / 2), 0.58, 0.63, 1.05); s.lid(at, 1.4, 0.6, 1.063);
      for (const t of [0, Math.PI]) { s.line(at.to(0, 0.63, 0, t).to(0, 0, 0.13), 0.9, 0.24, (q) => s.put(P.jewels, q)); s.line(at.to(0, 0.63, 0, t).to(0, 0, 0.23), 1.2, 0.13, (q) => s.put(P.perfume, q, s.pick(hue('#e6a5b5'), hue('#e8d3a0'), hue('#b9c9e6')))); }
    } else {   // small folded things in a low tray, bags in the middle
      s.put(shape((m) => { m.use(P.WHITE).box(0, 0.66, 0, 1.4, 0.04, 0.7, 0.01); for (const x of [-1, 1]) { m.box(x * 0.69, 0.7, 0, 0.02, 0.1, 0.7); m.use(P.GOLD); for (const z of [-0.31, 0.31]) m.tube([[x * 0.64, 0, z], [x * 0.64, 0.66, z]], 0.014, 7); m.use(P.WHITE); } for (const z of [-0.34, 0.34]) m.box(0, 0.7, z, 1.4, 0.1, 0.02); m.use(rose).box(0, 0.7, 0, 0.5, 0.2, 0.3, 0.01); }), at);
      for (const x of [-0.52, 0.52]) for (const z of [-0.17, 0.17]) for (const dx of [-0.1, 0.1]) s.pile(at.to(x + dx, 0.7, z, z < 0 ? Math.PI : 0), 3 + Math.floor(s.roll() * 2), shape((m) => { m.use(P.CLOTH).box(0, 0, 0, 0.17, 0.03, 0.26, 0.014); }), 0.03, PASTELS);
      for (const x of [-0.13, 0.13]) s.put(P.bag, at.to(x, 0.9, 0, x * 3), s.pick(...LEATHERS), undefined, 0.8);
    }
  };
  const show = (at: Spot, i: number) => s.dummy(i % 2 ? 2 : 3, at, s.pick(...PASTELS), s.pick(...PASTELS));
  return { deep: D, bay, table, show, rose };
}

const KINDS: Record<Exclude<ShopKind, 'empty'>, Kind> = {
  // ----- men's hair: chairs before their mirrors, dark green and walnut, a chequered floor
  barber: {
    style: { wall: '#e9e4d8', low: '#22342f', floor: 'checks', a: '#ece9e2', b: '#1f2226', size: 0.45, tilt: 45, gloss: 0.75, round: true },
    needs: ['green'],
    fill(s) {
      const { a, b, rest } = s.sides, hide = hue(s.pick('#571d15', '#1d1c1e', '#6a3f22', '#20382f'));
      const place = shape((m) => {
        m.use(P.WALNUT).box(0, 0.8, 0.17, 1.28, 0.05, 0.34, 0.012).box(0, 0.56, 0.15, 0.7, 0.24, 0.3, 0.006);
        m.use(P.GOLD); for (const x of [-0.17, 0.17]) m.box(x, 0.68, 0.304, 0.1, 0.014, 0.014, 0.004);
        rim(m.use(P.BLACK), 0.42, 0.56, 1.5, 0.028);
        for (const x of [-0.55, 0.55]) { m.use(P.GOLD).box(x, 1.08, 0.02, 0.075, 0.84, 0.04, 0.012); m.use(P.LIGHT).box(x, 1.11, 0.052, 0.045, 0.78, 0.03, 0.012); }
      });
      s.row(a, 1.5, 1.62, (at, u) => {
        s.put(place, at); s.mirror(a!, u, 1.5, 0.42, 0.56);
        s.put(P.combs, at.to(-0.52, 0.85, 0.2)); s.put(P.towels, at.to(0.42, 0.85, 0.16, 0.1), WHITE_);
        for (let k = 0; k < 4; k++) s.put(s.pick(...P.BOTTLES.slice(0, 4)), at.to(-0.4 + k * 0.1, 0.85, 0.12 + s.roll() * 0.08), hue(s.pick('#1d1c1e', '#6a3f22', '#c9b37e', '#24503f', '#e6e1d6')), hue(s.pick('#1d1c1e', '#e8c891', '#eeeae0')));
        s.put(P.barberChair, at.to(0, 0, 1.04, Math.PI + s.any(0.3)), hide); s.dark(at.to(0, 0, 1.04), 0.6, 0.62, 0.5);
      }, { from: 0.35, most: 7 });
      s.till([b, ...rest, a], { top: P.WALNUT, front: PINE, ribs: 16 });
      s.one([b, ...rest], 2.05, 0.95, (at) => {
        s.put(SOFA2, at.to(0, 0, 0.47), hide, hue('#c9a77c')); s.dark(at.to(0, 0, 0.47), 1.6, 0.7); s.put(P.clock, at.to(0, 2.0, 0));
        s.picture(at.to(-0.72, 0, 0), 0.46, 0.6, 1.62, P.BLACK, ['#22342f', '#b98a4a', '#6a3f22']); s.picture(at.to(0.72, 0, 0), 0.46, 0.6, 1.62, P.BLACK, ['#6a3f22', '#22342f', '#c9b37e']);
      });
      s.row(b ?? rest[0], 0.98, 1.28, (at) => { s.put(P.washPlace, at.to(0, 0, 0.62), BLACK_); s.dark(at.to(0, 0, 0.7), 0.55, 0.9); s.put(P.towels, at.to(0, 1.42, 0.12), WHITE_); s.put(block(0.6, 0.03, 0.24, P.WALNUT), at.to(0, 1.39, 0.12)); }, { far: true, most: 2 });
      s.lobby(hide, hue('#c9a77c'), '#22342f', '#b98a4a');
      s.windows((at, i) => {
        if (i % 2) return s.plant(at);
        s.put(block(0.34, 0.95, 0.34, PINE), at); s.put(P.barberPole, at.to(0, 0.95, 0), undefined, undefined, 1.3); s.dark(at, 0.34, 0.34);
      });
      s.corners(2, (at) => s.plant(at, 1.15));
      s.hang(0.62, (at) => s.picture(at, 0.6, 0.8, 1.62, P.BLACK, ['#22342f', '#b98a4a', '#6a3f22']));
    },
  },

  // ----- women's hair: round gold mirrors, blush chairs, dryers, basins, wigs in the window
  hair: {
    style: { wall: '#f1e6e1', floor: 'tiles', a: '#efece7', b: '#cdc6bd', size: 0.8, gloss: 0.8, round: true },
    needs: ['green', 'seats'],
    fill(s) {
      const { a, b, rest } = s.sides, blush = hue(s.pick('#dfaaa0', '#c98f86', '#b9a6b8', '#8fa399')), pale = paint('#e9cfc7', 0.3);
      const place = shape((m) => {
        m.use(P.OAK).box(0, 0.78, 0.15, 1.0, 0.045, 0.3, 0.016); m.use(P.GOLD).tube(outline(0.33, 0.62, 0.33, 1.52, 0.03), 0.014, 7);
        m.use(P.GOLD); for (const x of [-0.44, 0.44]) m.tube([[x, 0.78, 0.04], [x, 0.6, 0.04], [x, 0.6, 0.12], [x, 0.78, 0.26]], 0.008, 5);
        for (const x of [-0.5, 0.5]) { m.use(P.GOLD).tube([[x, 1.7, 0], [x, 1.7, 0.07]], 0.01, 6); m.at([x, 1.7, 0.1], [0, 0, 0], () => { m.use(P.LIGHT).turn([[0, -0.055], [0.04, -0.04], [0.055, 0], [0.04, 0.04], [0, 0.055]], 14); }); }
      });
      s.row(a, 1.42, 1.5, (at, u, _, i) => {
        s.put(place, at); s.mirror(a!, u, 1.52, 0.33, 0.62, 0.33);
        for (let k = 0; k < 3; k++) s.put(s.pick(...P.BOTTLES.slice(0, 4)), at.to(-0.38 + k * 0.1, 0.825, 0.1 + s.roll() * 0.08), hue(s.pick('#f3ede6', '#d9a9a0', '#7c5a86', '#c9a25a')), hue('#e8c891'));
        s.flowers(at.to(0.38, 0.825, 0.14), hue('#f4efe8'), 0.75);
        s.put(P.salonChair, at.to(0, 0, 1.0, Math.PI + s.any(0.5)), blush); s.dark(at.to(0, 0, 1.0), 0.5, 0.5, 0.5);
        if (i % 2 === 0) { s.put(P.trolley, at.to(0.62, 0, 0.72, s.any(0.4)), hue('#d77fa1'), hue('#7d5bb5')); s.dark(at.to(0.62, 0, 0.72), 0.3, 0.24); }
      }, { from: 0.35, most: 8 });
      s.till([b, ...rest, a], { front: pale, ribs: 18, wide: 1.45, extra: (at) => { s.put(shape((m) => { m.use(SIGN).box(0, 1.75, 0.01, 0.9, 0.4, 0.02, 0.006); }), at); } });
      s.row(b ?? rest[0], 0.98, 1.28, (at) => { s.put(P.washPlace, at.to(0, 0, 0.62), hue('#2b2a2c')); s.dark(at.to(0, 0, 0.7), 0.55, 0.9); s.put(P.towels, at.to(0, 1.42, 0.12), blush); s.put(block(0.7, 0.03, 0.24, P.OAK), at.to(0, 1.39, 0.12)); }, { far: true, most: 3 });
      s.row(b ?? rest[0], 0.86, 1.0, (at) => { s.put(P.armchair, at.to(0, 0, 0.52), hue('#efe7e0')); s.put(P.hoodDryer, at.to(0, 0, 0.44), blush); s.dark(at.to(0, 0, 0.5), 0.62, 0.62); }, { most: 3 });
      const shelf = (at: Spot, wide: number) => { const y = [0.5, 0.86, 1.22, 1.58, 1.94]; s.put(cabinet(wide, 2.3, 0.32, y, { back: LIT, drawers: pale, base: 0.46 }), at); s.dark(at.to(0, 0, 0.16), wide, 0.3); bottles(s, at, wide - 0.08, y, 0.2); };
      for (const w of [...rest, b]) s.row(w, 0.95, 0.4, (at, _, wide) => shelf(at, wide), { most: 2, fill: true });
      s.lobby(blush, hue('#efe7e0'), '#e3d3cb', '#c9a25a');
      s.windows((at, i) => { const h = [1.1, 0.8, 1.25][i % 3]; s.put(shape((m) => { m.use(P.PLATE).turn([[0, 0], [0.17, 0], [0.17, 0.02], [0.1, 0.05], [0.1, h - 0.03], [0.16, h - 0.01], [0.16, h], [0, h]], 24); }), at); s.put(s.pick(...P.WIGS), at.to(0, h + 0.02, 0, s.any(0.4)), s.pick(...HAIR)); s.dark(at, 0.26, 0.26); });
      s.corners(3, (at) => s.plant(at, 1.2));
      s.hang(0.6, (at) => s.picture(at, 0.55, 0.75, 1.62, P.GOLD, ['#dfaaa0', '#c9a25a', '#8f6f86'], '#f7f0ea'));
    },
  },

  // ----- beauty: bottles by the wall, wigs on chrome shelves, hair by the metre, dark slats overhead
  beauty: {
    style: { wall: '#efece6', floor: 'stripes', a: '#f1efea', b: '#1c1c1f', size: 0.34, tilt: 45, gloss: 0.9, slats: true, round: true },
    needs: ['green'],
    fill(s) {
      const { a, b, rest } = s.sides, boards = [0.12, 0.5, 0.88, 1.26, 1.64], deep = 0.38;
      s.till([...rest, b, a], { top: MARBLE, front: P.WHITE, wide: 1.6, sign: true, far: true });
      const wigs = (at: Spot, wide: number) => {
        const w = wide - 0.04, y = [0.42, 0.92, 1.42, 1.92];
        s.put(shape((m) => {
          m.use(LIT).box(0, 0.3, 0.008, w, 1.95, 0.012); m.use(P.CHROME); for (const x of [-w / 2, w / 2]) for (const z of [0.03, deep - 0.03]) m.tube([[x, 0, z], [x, 2.25, z]], 0.012, 6);
          for (const h of [0.1, ...y]) { for (const z of [0.03, deep - 0.03]) m.use(P.CHROME).tube([[-w / 2, h, z], [w / 2, h, z]], 0.008, 5); m.use(GLASS_EDGE).box(0, h + 0.006, deep / 2, w - 0.03, 0.008, deep - 0.05); }
        }), at);
        for (const h of y) s.line(at.to(0, h + 0.015, deep * 0.5), w - 0.08, 0.32, (q) => s.put(s.pick(...P.WIGS), q.to(0, 0, 0, s.any(0.5)), s.pick(...HAIR)));
        s.line(at.to(0, 0.115, deep * 0.55), w - 0.1, 0.28, (q) => s.put(P.giftBox, q, hue(s.pick('#2f2b3a', '#b9476a', '#e6e1d6')), hue('#e8c891'), [1, 0.9, 1.6]));
      };
      const packets = (at: Spot, wide: number) => {
        s.put(shape((m) => { m.use(paint('#2a2a2d')).box(0, 0.1, 0.014, wide - 0.02, 2.2, 0.024); m.use(P.CHROME); for (const h of [2.2, 1.5, 0.8]) for (let k = 0, n = Math.floor((wide - 0.1) / 0.125); k < n; k++) m.box((k - (n - 1) / 2) * 0.125, h, 0.11, 0.006, 0.006, 0.19); }), at);
        for (const h of [2.2, 1.5, 0.8]) { const dye = s.pick(...HAIR); s.line(at.to(0, h, 0), Math.floor((wide - 0.1) / 0.125) * 0.125, 0.125, (q, i) => { for (const z of [0.09, 0.17]) s.put(P.hairPacket, q.to(0, 0, z, s.any(0.08)), i % 4 === 3 ? s.pick(...HAIR) : dye, hue('#c2557f')); }); }
      };
      let n = 0;
      for (const w of [a, b, ...rest]) s.row(w, 0.98, deep + 0.03, (at, _, wide) => {
        const k = n++ % 4;
        s.dark(at.to(0, 0, 0.18), wide, 0.34);
        if (k === 1) return wigs(at, wide);
        if (k === 3) return packets(at, wide);
        s.put(cabinet(wide, 2.05, deep, boards, { back: LIT, of: INK }), at); bottles(s, at, wide - 0.1, boards, 0.25);
        s.line(at.to(0, 2.05, 0.2), wide - 0.1, 0.31, (q) => s.put(P.giftBox, q.to(0, 0, 0, s.any(0.1)), hue(s.pick('#d98aa8', '#e6e1d6', '#b9476a', '#8c6bb0', '#e6b85c')), hue('#f3efe6')));
      }, { fill: true });
      s.middle(1.3, 0.66, (at) => {
        const w = 1.3, y = [0.18, 0.56, 0.94];
        s.put(shape((m) => {
          m.use(INK).box(0, 0, 0, w, 0.16, 0.62, 0.01); m.use(P.WHITE).box(0, 0.16, 0, w, 1.12, 0.03); for (const x of [-w / 2 + 0.015, w / 2 - 0.015]) m.box(x, 0.16, 0, 0.03, 1.12, 0.5);
          for (const h of y.slice(1)) m.box(0, h - 0.02, 0, w - 0.06, 0.02, 0.52); m.use(INK).box(0, 1.28, 0, w, 0.05, 0.12, 0.006);
        }), at); s.dark(at, w, 0.6);
        for (const t of [0, Math.PI]) bottles(s, at.to(0, 0, 0, t), w - 0.12, y, 0.17);
      }, { most: s.up(4, 26), rows: 2 });
      s.track(a); s.track(b);
      s.windows((at, i) => { if (i % 3 === 2) return s.plant(at); s.put(block(0.4, 0.75, 0.4, INK), at); s.put(s.pick(...P.WIGS), at.to(0, 0.77, 0, s.any(0.3)), s.pick(...HAIR), undefined, 1.1); s.dark(at, 0.36, 0.36); });
      s.corners(1, (at) => s.plant(at));
    },
  },

  // ----- nails: a wall of varnish in all colours over the tables, deep chairs with basins across
  nails: {
    style: { wall: '#f6ece9', floor: 'boards', a: '#d9c3a6', b: '#bb9f7d', size: 0.15, gloss: 0.45, round: true },
    needs: ['green'],
    fill(s) {
      const { a, b, rest } = s.sides, rose = hue(s.pick('#e3b0b4', '#d8c4b8', '#c9b3cf')), pale = paint('#f4e3df', 0.3), room = a && b ? Math.abs((b.e.ax - a.e.ax) * a.e.nx + (b.e.az - a.e.az) * a.e.nz) : 9;
      const rack = (at: Spot, wide: number, y0: number) => {
        const rows = 5, n = Math.floor((wide - 0.06) / 0.052), col = new THREE.Color();
        s.put(shape((m) => { m.use(P.WHITE).box(0, y0, 0.01, wide, rows * 0.135 + 0.05, 0.02, 0.004); for (let r = 0; r < rows; r++) m.box(0, y0 + 0.03 + r * 0.135, 0.045, wide - 0.02, 0.012, 0.07); m.use(P.LIGHT).box(0, y0 + rows * 0.135 + 0.05, 0.03, wide, 0.016, 0.03); }), at);
        for (let r = 0; r < rows; r++) for (let k = 0; k < n; k++) { col.setHSL((0.92 + (k / n) * 0.86) % 1, 0.72 - r * 0.06, 0.24 + r * 0.115, THREE.SRGBColorSpace); s.put(P.polish, at.to((k - (n - 1) / 2) * 0.052, y0 + 0.042 + r * 0.135, 0.05), [col.r, col.g, col.b], r % 2 ? WHITE_ : BLACK_, 1.15); }
      };
      const across = room < 4.45, seat = (at: Spot, turn: number) => { s.put(P.salonChair, at.to(0, 0, 0, turn), rose); s.dark(at, 0.46, 0.46); };
      if (across) s.row(a, 1.95, 1.22, (at) => { rack(at, 1.5, 1.2); s.put(P.nailTable, at.to(0, 0, 0.62, Math.PI / 2), rose); s.dark(at.to(0, 0, 0.62), 0.5, 1.0); s.put(P.stool, at.to(-0.58, 0, 0.6), WHITE_); seat(at.to(0.62, 0, 0.62), -Math.PI / 2); }, { from: 0.3, most: 6 });
      else s.row(a, 1.45, 1.9, (at) => { rack(at, 1.3, 1.2); s.put(P.nailTable, at.to(0, 0, 0.95), rose); s.dark(at.to(0, 0, 0.95), 1.0, 0.44); s.put(P.stool, at.to(0, 0, 0.42), WHITE_); seat(at.to(0, 0, 1.52), Math.PI); }, { from: 0.3, most: 7 });
      s.till([b, ...rest, a], { front: pale, ribs: 18, wide: 1.4 });
      s.row(b ?? rest[0], 1.02, 1.3, (at) => { s.put(P.footChair, at.to(0, 0, 0.47), rose); s.dark(at.to(0, 0, 0.6), 0.75, 1.0); s.put(P.towels, at.to(0, 1.52, 0.1), WHITE_); s.put(block(0.5, 0.03, 0.2, P.OAK), at.to(0, 1.49, 0.1)); }, { most: 5, far: true });
      for (const w of [...rest, b]) s.row(w, 0.9, 0.36, (at, _, wide) => { const y = [0.5, 0.86, 1.22, 1.58, 1.94]; s.put(cabinet(wide, 2.3, 0.32, y, { back: LIT, base: 0.46, drawers: pale }), at); s.dark(at.to(0, 0, 0.16), wide, 0.3); bottles(s, at, wide - 0.08, y, 0.2); }, { most: 2, fill: true });
      s.lobby(rose, WHITE_, '#eadbd6', '#c9a25a');
      s.windows((at, i) => (i % 2 ? s.plant(at) : void (s.put(P.armchair, at.to(0, 0, 0, Math.PI), rose), s.dark(at, 0.6, 0.6))));
      s.corners(2, (at) => s.plant(at, 1.1));
      s.hang(0.6, (at) => s.picture(at, 0.55, 0.75, 1.62, P.GOLD, ['#e3b0b4', '#c9a25a', '#b3607a'], '#fbf5f1'));
    },
  },

  // ----- men's clothes: rails, folded shirts and shoes in tall cabinets, a table in the middle, suits in the window
  menswear: {
    style: { wall: '#e8e3da', floor: 'tiles', a: '#e7dfd1', b: '#8d8474', size: 0.6, gloss: 0.8, round: true },
    needs: ['shoes', 'green'],
    fill(s) {
      const { a, b, rest } = s.sides, { deep: D, bay, table, show } = mens(s);
      s.one([b, ...rest, a], 0.95, 0.35, (at, u, w) => { s.put(shape((m) => { rim(m.use(P.BLACK), 0.4, 0.95, 1.05, 0.03); m.box(0, 0, 0.05, 0.9, 0.05, 0.1); }), at); s.mirror(w, u, 1.05, 0.4, 0.95); }, { far: true });
      s.till([...rest, b, a], { top: P.WALNUT, front: P.WHITE, wide: 1.5, far: true, extra: (at) => { s.put(shape((m) => { m.use(SIGN).box(0, 1.8, 0.012, 1.0, 0.36, 0.024, 0.006); }), at); s.pile(at.to(0.1, 1.02, 0.95), 2, P.folded, 0.036, SHIRTS); } });
      let n = Math.floor(s.roll() * 3);
      for (const w of [a, b, ...rest]) s.row(w, 1.1, D + 0.03, (at, _, wide) => bay(at, wide, n++), { fill: true });
      s.middle(1.5, 0.8, table, { most: s.up(5, 20), rows: 2 });
      s.windows(show, { size: 0.56 });
      s.track(a, 1.25, '#e9e7e2'); s.track(b, 1.25, '#e9e7e2');
      s.corners(1, (at) => s.plant(at));
    },
  },

  // ----- women's wear and accessories: white cabinets with rose drawers, robes, bags, jewellery under glass
  womenswear: {
    style: { wall: '#f4ebe8', floor: 'tiles', a: '#ecdfd0', b: '#b39c86', size: 0.6, tilt: 45, gloss: 0.8, round: true },
    needs: ['green', 'seats'],
    fill(s) {
      const { a, b, rest } = s.sides, { deep: D, bay, table, show, rose } = womens(s);
      s.till([...rest, b, a], { top: MARBLE, front: rose, ribs: 18, wide: 1.4, far: true });
      s.one([b, ...rest, a], 0.95, 0.35, (at, u, w) => { s.put(shape((m) => { m.use(P.GOLD).tube(outline(0.36, 0.92, 0.36, 1.06, 0.03), 0.016, 7); }), at); s.mirror(w, u, 1.06, 0.36, 0.92, 0.36); }, { far: true });
      let n = Math.floor(s.roll() * 4);
      for (const w of [a, b, ...rest]) s.row(w, 1.05, D + 0.03, (at, _, wide) => bay(at, wide, n++), { fill: true });
      s.middle(1.45, 0.75, table, { most: s.up(5, 20), rows: 2 });
      s.windows(show, { size: 0.56 });
      s.one([...rest, b, a], 1.3, 0.95, (at) => { const seat = s.model('velvetSofa', P.armchair); s.put(seat, at.to(0, 0, 0.5), hue('#d58ea0'), undefined, seat === P.armchair ? 1 : 0.56); s.dark(at.to(0, 0, 0.5), 1.0, 0.6); });
      s.track(a, 1.2, '#f1efea'); s.track(b, 1.2, '#f1efea');
      s.corners(2, (at) => s.plant(at, 1.1));
    },
  },

  // ----- men's and women's clothes together, a large shop: a side for each, tables between them, cabins to try things on
  clothing: {
    style: { wall: '#efe9e1', floor: 'tiles', a: '#e9e2d6', b: '#a89c8a', size: 0.6, gloss: 0.8, round: true },
    needs: ['shoes', 'green', 'seats'],
    fill(s) {
      const { a, b, rest } = s.sides, men = mens(s), women = womens(s), D = Math.max(men.deep, women.deep), velvet = hue('#7d2233'), grey = hue('#4a4f57');
      const hers = (w: Wall, u: number) => (b ? w !== b : u < w.len / 2) === (s.level === 0);   // upstairs the other way round
      let left = s.up(2, 55);   // cabins: a curtain each, half of them drawn
      for (const w of [...rest, b, a]) left -= s.row(w, 1.1, 1.25, (at, _, wide, i) => {
        s.put(shape((m) => {
          m.use(P.WHITE); for (const x of [-1, 1]) m.box(x * (wide / 2 - 0.02), 0, 0.61, 0.04, 2.25, 1.2); m.box(0, 2.2, 1.2, wide, 0.24, 0.06, 0.01);
          m.use(P.CHROME).tube([[-wide / 2, 2.12, 1.15], [wide / 2, 2.12, 1.15]], 0.012, 6); m.use(P.LIGHT).box(0, 2.19, 1.0, wide * 0.6, 0.012, 0.06); m.use(P.OAK).box(0, 0.42, 0.2, wide - 0.1, 0.04, 0.36, 0.01);
        }), at);
        const open = s.roll() < 0.5, span = open ? 0.24 : wide - 0.1, n = open ? 15 : 33;   // drawn, or pushed to one side
        s.put(shape((m) => { m.use(P.CLOTH).skin([0.12, 1.1, 2.11].map((y) => Array.from({ length: n }, (_, k): P3 => [-wide / 2 + 0.05 + (span * k) / (n - 1), y, 1.15 + 0.032 * Math.sin(k * 1.55)])), false); }), at, i % 2 ? grey : velvet);
        s.dark(at.to(0, 0, 0.6), wide, 1.1, 0.3);
      }, { far: true, most: left, closes: true });
      const till = (dye: Stuff, wide: number) => s.till([...rest, b, a], { top: MARBLE, front: dye, ribs: 20, wide, far: true, extra: (at) => { s.put(shape((m) => { m.use(SIGN).box(0, 1.8, 0.012, 1.1, 0.36, 0.024, 0.006); }), at); s.pile(at.to(0.1, 1.02, 0.95), 2, P.folded, 0.036, SHIRTS); } });
      till(P.OAK, 1.9);
      s.one([b, ...rest, a], 0.95, 0.35, (at, u, w) => { s.put(shape((m) => { m.use(P.GOLD).tube(outline(0.4, 0.95, 0.05, 1.05, 0.03), 0.016, 7); }), at); s.mirror(w, u, 1.05, 0.4, 0.95); });
      let n = Math.floor(s.roll() * 4);
      for (const w of [a, b, ...rest]) if (w) s.row(w, 1.1, D + 0.03, (at, u, wide) => (hers(w, u) ? women : men).bay(at, wide, n++), { fill: true });
      const podium = (at: Spot, i: number) => {   // the two of them side by side, looking out
        s.put(shape((m) => { m.use(P.WHITE).box(0, 0, 0, 1.7, 0.11, 0.66, 0.012); m.use(P.LIGHT).box(0, 0.012, 0.322, 1.6, 0.012, 0.012); }), at); s.dark(at, 1.7, 0.62);
        women.show(at.to(-0.45, 0.11, 0), i); men.show(at.to(0.42, 0.11, 0), i % 2);
      };
      s.greet(2.9, 1.75, [1.75, 0.75], podium, 2);
      const low = (at: Spot, i: number) => {   // or a low bench with bags and shoes
        s.put(shape((m) => { m.use(P.WHITE).box(0, 0.06, 0, 1.6, 0.4, 0.5, 0.012); m.use(P.COAL).box(0, 0, 0, 1.5, 0.06, 0.42); m.use(P.OAK).box(0, 0.46, 0, 1.64, 0.03, 0.54, 0.008); }), at); s.dark(at, 1.6, 0.48);
        for (const [k, x] of [-0.6, -0.2].entries()) s.put(P.bag, at.to(x, 0.49, 0, s.any(0.3)), LEATHERS[(i * 2 + k) % LEATHERS.length], undefined, 1.05);
        for (const x of [0.2, 0.5]) { const dye = s.pick(...LEATHERS); for (const dx of [-0.055, 0.055]) if (i % 2) s.put(P.shoe, at.to(x + dx, 0.49, 0, 0.3), dye, BLACK_); else s.put(P.stiletto, at.to(x + dx, 0.49, 0, 0.3), dye); }
      };
      let stands = s.up(4, 26);
      for (const [k, w] of s.shows.entries()) s.row(w, 2.3, 0.86, (at, _, __, i) => { const q = at.to(0, 0, 0.45, Math.PI); if ((i + k) % 2 === 0 && stands-- > 0) podium(q, i + k); else low(q, i + k); }, { most: 5 });
      s.middle(1.5, 0.8, (at, i) => (i % 2 ? men : women).table(at, i >> 1), { most: s.up(5, 13) });
      s.track(a, 1.25, '#e9e7e2'); s.track(b, 1.25, '#e9e7e2');
      s.corners(3, (at) => s.plant(at, 1.2));
      s.hang(0.8, (at) => s.picture(at, 0.75, 0.95, 1.7, P.OAK, ['#7d2233', '#c9a25a', '#4a4f57'], '#f4eee4'), { pitch: 2.4 });
    },
  },

  // ----- lounge: a bar with stools, soft seats round low tables, the coffee corner of the house
  lounge: {
    style: { wall: '#d9c6ab', low: '#4a3626', floor: 'boards', a: '#7a5a3f', b: '#54392a', size: 0.17, gloss: 0.5, round: true },
    needs: ['food', 'seats', 'green'],
    fill(s) {
      const { a, b, rest } = s.sides, cloth = s.pick('#3f5f57', '#8a4b34', '#36455f'), wood = P.WALNUT;
      const wines = [s.model('redWine', P.BOTTLES[2]), s.model('whiteWine', P.BOTTLES[2])], long = [s.model('cocktail', P.mug), s.model('juice', P.mug)];
      const bar = (at: Spot, wide: number, i: number, stools = true) => {
        const y = [1.0, 1.36, 1.72, 2.08];
        s.put(cabinet(wide, 2.45, 0.38, y, { of: wood, back: LIT, base: 0.94, drawers: wood }), at); s.dark(at.to(0, 0, 0.2), wide, 0.36);
        if (i % 3 === 0) { s.put(P.coffeeMachine, at.to(0, 0.95, 0.3)); }
        else s.line(at.to(0, y[0], 0.2), wide - 0.12, 0.105, (q) => s.put(P.BOTTLES[0], q, hue(s.pick('#7a4a1f', '#d9b56a', '#2f5d3f', '#c9d6cf')), hue('#1d1c1e'), [0.95, 1.5, 0.95]));
        for (const h of y.slice(1, 3)) s.line(at.to(0, h, 0.2), wide - 0.12, 0.105, (q) => s.put(wines[s.roll() < 0.6 ? 0 : 1], q.to(0, 0, 0, s.roll() * 6)));
        s.line(at.to(0, y[3], 0.2), wide - 0.12, 0.1, (q) => s.put(P.cup, q, WHITE_, WHITE_, [1, 0.8, 1]));
        const front = at.to(0, 0, 1.42);
        s.put(counter(wide, 0.6, 1.08, { top: P.STONE, front: wood, ribs: Math.round(wide / 0.07) }), front); s.dark(front, wide, 0.55);
        if (stools) for (const x of [-wide / 4, wide / 4]) { s.put(P.barStool, front.to(x, 0, 0.62, s.any(0.5)), hue(cloth)); s.dark(front.to(x, 0, 0.62), 0.34, 0.34); }
        s.put(P.pendant, front.to(0, s.high, 0.05), hue('#c9a25a'));
        if (i % 2) {   // cakes under glass
          s.put(shape((m) => { m.use(P.WHITE).box(0, 1.08, 0, 0.8, 0.03, 0.4, 0.006); m.use(P.GOLD); for (const x of [-0.39, 0.39]) for (const z of [-0.19, 0.19]) m.box(x, 1.11, z, 0.01, 0.28, 0.01); }), front);
          for (const z of [-0.195, 0.195]) s.pane(front.to(0, 0, z), 0.8, 1.11, 1.39); for (const x of [-0.395, 0.395]) s.pane(front.to(x, 0, 0, Math.PI / 2), 0.39, 1.11, 1.39); s.lid(front, 0.8, 0.4, 1.395);
          s.put(s.model('cake', P.lowTable), front.to(-0.22, 1.11, 0), undefined, undefined, s.model('cake', P.lowTable) === P.lowTable ? 0.3 : 1);
          s.line(front.to(0.17, 1.11, 0.08), 0.34, 0.115, (q, k) => s.put(s.model(['donut', 'pinkDonut', 'muffin'][k % 3], P.cup), q)); s.line(front.to(0.17, 1.11, -0.08), 0.34, 0.16, (q) => s.put(s.model('croissant', P.cup), q.to(0, 0, 0, 1.4)));
          if (i % 4 === 3) s.put(s.model('pie', P.lowTable), front.to(-0.6, 1.09, 0.05), undefined, undefined, s.model('pie', P.lowTable) === P.lowTable ? 0.3 : 1);
        } else {
          s.put(P.mug, front.to(-0.3, 1.08, 0.1, s.roll() * 6)); s.put(long[0], front.to(0.12, 1.08, 0.12, s.roll() * 6)); s.put(long[1], front.to(0.27, 1.08, 0.02, s.roll() * 6));
          if (s.has('orange')) {   // fruit on a plate
            const plate = front.to(-wide / 2 + 0.24, 1.08, -0.05); s.put(s.model('plate', P.mug), plate);
            for (const [k, what] of ['orange', 'lemon', 'orange', 'orange', 'lemon'].entries()) { const t = k * 1.6; s.put(s.model(what, P.mug), plate.to(k < 4 ? Math.sin(t) * 0.052 : 0, k < 4 ? 0.018 : 0.066, k < 4 ? Math.cos(t) * 0.052 : 0, t)); }
          }
        }
      };
      const how = { far: true, most: s.up(3, 90), fill: true, closes: true };
      const has = s.row(a, 1.25, 2.3, (at, _, wide, i) => bar(at, wide, i), how) || s.row(a, 1.25, 1.75, (at, _, wide, i) => bar(at, wide, i, false), { ...how, most: 2 }), seated = has ? [b, ...rest] : [a, b, ...rest];   // a narrow room: no stools before the bar, or no bar at all
      const talk = (at: Spot, i: number) => {   // two or three seats round a low table; `at` = the table
        s.put(P.lowTable, at); s.dark(at, 0.4, 0.4);
        s.put(P.mug, at.to(-0.12, 0.4, 0.08, 1)); s.put(s.roll() < 0.4 ? long[i % 2] : P.mug, at.to(0.14, 0.4, -0.1, 4)); if (i % 2) s.flowers(at.to(0.02, 0.4, 0.2), hue('#c9764f'), 0.7);
      };
      const lounge = s.model('loungeChair', P.armchair), soft = s.model('velvetSofa', SOFA3);
      for (const w of seated) s.row(w, 2.75, 2.15, (at, _, wide, i) => {
        const grand = i % 2 === 0 && soft !== SOFA3;
        s.slats(at.to(0, 0, 0), wide - 0.1, 1.06, s.high - 0.3, P.WALNUT);
        s.put(grand ? soft : SOFA3, at.to(0, 0, 0.55), hue(cloth), hue('#d9a25a')); s.dark(at.to(0, 0, 0.52), 2.0, 0.75, 0.5);
        talk(at.to(0, 0, 1.3), i);
        for (const x of [-0.85, 0.85]) { s.put(P.armchair, at.to(x, 0, 1.62, Math.PI + x * -0.55), hue('#c27a4a')); s.dark(at.to(x, 0, 1.62), 0.6, 0.6); }
      }, { most: s.up(3, 55) });
      for (const w of has ? [...seated, a] : seated) s.row(w, 2.0, 1.28, (at, _, __, i) => {   // and where it is narrow
        s.slats(at, 1.9, 1.06, s.high - 0.3, P.WALNUT); s.put(SOFA2, at.to(0, 0, 0.47), hue(i % 2 ? cloth : '#a8583a'), hue('#d9a25a')); s.dark(at.to(0, 0, 0.47), 1.6, 0.7, 0.5); talk(at.to(0, 0, 1.06), i);
      }, { most: s.up(3, 55) });
      s.one([...rest, b, a], 1.5, 1.35, (at) => {   // coffee as it is served at home: grass on the floor, the pot, small cups
        s.rug(at.to(0, 0, 0.68), 1.45, 1.25, '#5f7d3a', '#4d6a2e'); s.put(P.jebena, at.to(0, 0, 0.72)); s.dark(at.to(0, 0, 0.72), 0.6, 0.4);
        for (const [x, z] of [[-0.55, 0.45], [0.55, 0.45]]) s.put(P.stool, at.to(x, 0, z), hue('#7a4a2a'), undefined, [0.9, 0.6, 0.9]);
      });
      s.middle(2.0, 2.0, (at, i) => {
        talk(at, i);
        for (let k = 0; k < 3; k++) { const t = (k / 3) * Math.PI * 2 + 0.4; const q = at.to(Math.sin(t) * 0.78, 0, Math.cos(t) * 0.78, t + Math.PI); s.put(i % 2 ? lounge : P.armchair, q, hue(i % 2 ? '#b5522e' : cloth), undefined, i % 2 && lounge !== P.armchair ? 0.9 : 1); s.dark(q, 0.55, 0.55); }
      }, { aisle: 0.9, most: s.up(6, 17) });
      s.windows((at, i) => { if (i % 2) return s.plant(at); s.put(lounge, at.to(0, 0, -0.05, Math.PI), hue('#b5522e'), undefined, lounge === P.armchair ? 1 : 0.92); s.dark(at, 0.7, 0.5); }, { size: 0.62 });
      s.corners(3, (at) => s.plant(at, 1.3));
      s.hang(0.8, (at, i) => {
        s.picture(at, 0.75, 0.95, 1.72, P.BLACK, [['#b5522e', '#3f5f57', '#d9a25a'], ['#36455f', '#c9a25a', '#8a4b34']][i % 2], '#e9dcc4');
        for (const x of [-0.62, 0.62]) s.put(shape((m) => { m.use(P.GOLD).tube([[x, 1.62, 0], [x, 1.62, 0.09], [x, 1.7, 0.09]], 0.009, 6); m.use(P.LIGHT); m.at([x, 1.7, 0.09], [0, 0, 0], () => { m.turn([[0.03, 0], [0.055, 0.14], [0, 0.14]], 14); }); }), at);
      }, { pitch: 1.7 });
    },
  },

  // ----- bank: tellers behind glass, a line to wait in, desks to talk at, a cash machine by the door; its offices upstairs
  bank: {
    style: { wall: '#eceae5', floor: 'tiles', a: '#d9d8d3', b: '#a8a69f', size: 0.9, gloss: 0.9 },
    needs: ['green'],
    fill(s) {
      if (s.level) return KINDS.office.fill(s);
      const { a, b, rest } = s.sides, dye = s.pick('#12525c', '#1d4f86', '#6b2036'), main = paint(dye, 0.36), hall = s.area > 150;
      s.row(a, 1.45, 1.75, (at, _, wide, i) => {
        s.put(shape((m) => {
          m.use(main).box(0, 0, 0.02, wide, 2.45, 0.03); if (i % 2 === 0) m.use(SIGN).box(0, 1.55, 0.04, wide * 0.62, 0.34, 0.02, 0.006);
          m.use(P.WHITE).box(0, 0, 0.2, wide, 0.74, 0.32); m.use(main); for (const x of [-wide / 4, wide / 4]) m.box(x, 0.06, 0.365, wide / 2 - 0.02, 0.64, 0.012);
          m.use(P.WHITE).box(0, 2.3, 1.44, wide, 0.34, 0.24, 0.01); m.use(P.LIGHT).box(0, 2.292, 1.44, wide - 0.1, 0.01, 0.06); m.use(SIGN).box(0, 2.37, 1.562, 0.42, 0.2, 0.012);   // the board over the window: its number comes later
          m.use(P.STEEL); for (const x of [-wide / 2 + 0.012, wide / 2 - 0.012]) m.box(x, 1.05, 1.5, 0.024, 1.25, 0.05); m.use(P.WHITE).box(-wide / 2 + 0.014, 0, 1.62, 0.028, 1.5, 0.26);
        }), at);
        s.put(counter(wide, 0.62, 1.05, { top: P.STONE, front: P.WHITE, accent: main }), at.to(0, 0, 1.42)); s.dark(at.to(0, 0, 1.42), wide, 0.55);
        s.pane(at.to(0, 0, 1.5), wide - 0.04, 1.22, 2.29); s.put(P.screen, at.to(-0.32, 1.05, 1.24, Math.PI)); s.put(P.officeChair, at.to(0, 0, 0.82, s.any(0.6)), hue('#2c3138')); s.dark(at.to(0, 0, 0.82), 0.5, 0.5);
        s.put(shape((m) => { m.use(P.STEEL).box(0.1, 1.05, 1.5, 0.34, 0.012, 0.24, 0.004); m.use(P.COAL).box(0.5, 1.05, 1.58, 0.09, 0.05, 0.13, 0.01); }), at);
      }, { far: true, most: s.up(5, 45), closes: true, fill: true });
      let machines = s.up(1, 110);
      for (const w of [...rest, b, a]) machines -= s.row(w, 0.85, 0.72, (at) => { s.put(P.cashMachine, at.to(0, 0, 0.32), hue(dye)); s.dark(at.to(0, 0, 0.32), 0.7, 0.58); }, { most: machines });
      const talk = shape((m) => { m.use(P.OAK).box(0, 0.7, 0, 1.5, 0.04, 0.75, 0.01); m.use(main).box(0, 0.08, 0.33, 1.4, 0.62, 0.03); m.use(P.WHITE).box(-0.6, 0, -0.05, 0.4, 0.7, 0.6).box(0.7, 0, 0, 0.04, 0.7, 0.7); });
      const advice = (at: Spot) => {
        s.put(P.officeChair, at.to(0, 0, 0.45), hue('#2c3138')); s.put(talk, at.to(0, 0, 1.05)); s.dark(at.to(0, 0, 1.05), 1.4, 0.65); s.put(P.screen, at.to(0.4, 0.74, 1.0, Math.PI - 0.4)); s.flowers(at.to(-0.55, 0.74, 1.1));
        for (const x of [-0.4, 0.4]) { s.put(P.chair, at.to(x, 0, 1.78, Math.PI + s.any(0.2)), hue(dye)); s.dark(at.to(x, 0, 1.78), 0.4, 0.4); }
      };
      s.row(b ?? rest[0], 1.75, 2.15, advice, { far: true, most: s.up(2, 80) });
      if (hall) {   // a large hall: somebody to ask by the door, places to wait back to back, desks with a screen on both sides
        s.greet(4.4, 2.1, [2.0, 1.5], (at) => {
          s.put(counter(1.7, 0.6, 1.08, { top: P.STONE, front: main, ribs: 22 }), at.to(0, 0, 0.35)); s.dark(at.to(0, 0, 0.35), 1.7, 0.5); s.put(P.screen, at.to(-0.4, 1.08, 0.25, Math.PI)); s.flowers(at.to(0.6, 1.08, 0.35)); s.put(P.officeChair, at.to(0, 0, -0.35, s.any(0.5)), hue('#2c3138')); s.dark(at.to(0, 0, -0.35), 0.5, 0.5);
        }, 1);
        const screens = shape((m) => { for (const x of [-1.02, 1.02]) { m.use(P.STEEL).box(x, 0, -0.1, 0.03, 1.5, 0.03).box(x, 0, 1.75, 0.03, 1.5, 0.03).box(x, 1.47, 0.82, 0.03, 0.03, 1.85); m.use(main).box(x, 0, 0.82, 0.02, 0.7, 1.82); } });
        s.middle(2.2, 2.3, (at, i) => {
          if (i % 3) { const q = at.to(0, 0, -1.1); s.put(screens, q); for (const x of [-1.02, 1.02]) s.pane(q.to(x, 0, 0.82, Math.PI / 2), 1.8, 0.7, 1.47); return advice(q); }
          for (const t of [0, Math.PI]) { const q = at.to(0, 0, 0, t); s.put(P.seats, q.to(0, 0, 0.34), hue(dye)); s.dark(q.to(0, 0, 0.34), 2.0, 0.42); }
          for (const x of [-0.75, 0.75]) s.plant(at.to(x, 0, 0), 0.8);
        }, { aisle: 1.25, most: s.up(0, 26) });
      }
      for (const w of [b, ...rest]) s.row(w, 2.3, 0.8, (at) => { s.put(P.seats, at.to(0, 0, 0.38), hue(dye)); s.dark(at.to(0, 0, 0.38), 2.1, 0.45); s.put(shape((m) => { m.use(P.COAL).box(0, 1.55, 0.02, 1.02, 0.6, 0.04, 0.01); m.use(P.SCREEN).box(0, 1.58, 0.042, 0.96, 0.54, 0.004); }), at); }, { most: 2 });
      s.middle(1.9, 1.0, (at) => {   // where one waits in line
        const x = [-0.85, 0, 0.85];
        for (const z of [-0.42, 0.42]) { for (const p of x) { s.put(P.post, at.to(p, 0, z)); s.dark(at.to(p, 0, z), 0.24, 0.24, 0.35); } s.put(shape((m) => { m.use(paint(dye, 0.1)); for (const p of [-0.425, 0.425]) m.box(p, 0.88, 0, 0.8, 0.05, 0.004); }), at.to(0, 0, z)); }
      }, { most: s.up(1, 170), aisle: 1.0 });
      s.windows((at) => s.plant(at, 1.1), { most: 3 });
      s.corners(3, (at) => s.plant(at, 1.3));
      s.hang(0.8, (at, i) => (i % 2 ? s.picture(at, 0.7, 0.95, 1.65, P.STEEL, [dye, '#c9b37e', '#8fa3ad'], '#f4f2ec') : s.put(shape((m) => { rim(m.use(main), 0.36, 0.5, 1.65, 0.03, 0.04); m.use(SIGN).box(0, 1.15, 0.012, 0.72, 1.0, 0.016); }), at)), { pitch: 1.8 });
    },
  },

  // ----- fast food: the kitchen behind its counter, boards with pictures only, tables with something on them; a large one has
  //       screens to order at by its doors, benches face to face and a corner for the children, and only tables upstairs
  fastfood: {
    style: { wall: '#f3e6cf', low: '#a8281f', floor: 'checks', a: '#f1ead9', b: '#c8a98a', size: 0.4, gloss: 0.6, round: true },
    needs: ['food', 'green'],
    fill(s) {
      const { a: long, b: other, rest } = s.sides, large = s.area > 160, dish = (name: string) => s.model(name, P.meal), ready = dish('burger') !== P.meal, red = hue('#b3261f'), amber = hue('#e59a2f');
      const [a, b] = large && s.room(other, 2) > s.room(long, 2) + 0.5 ? [other, long] : [long, other];   // the kitchen where it fits in one piece
      const near = (at: Spot) => s.s.doors.some((d) => Math.hypot(d.x - at.x, d.z - at.z) < 13);
      const meal = (at: Spot) => {
        if (!ready) return s.put(P.meal, at, red, red);
        const what = s.pick('burger', 'doubleBurger', 'hotdog', 'sandwich', 'sub', 'pizza', 'burger');
        s.put(P.tray, at, s.pick(red, BLACK_)); s.put(dish(what), at.to(-0.09, 0.014, what === 'pizza' ? 0 : 0.04, s.any(0.6)), undefined, undefined, what === 'pizza' ? 0.85 : 1.1); if (what !== 'pizza') s.put(dish('fries'), at.to(0.06, 0.014, -0.04, s.any(0.5)), undefined, undefined, 0.85);
        s.put(dish(s.pick('paperCup', 'paperCup', 'can', 'soda')), at.to(0.15, 0.012, 0.05), s.pick(red, amber));
      };
      if (!s.level) s.row(a, 1.3, 2.0, (at, _, wide, i) => {
        s.put(shape((m) => {   // the kitchen: steel, a hood, the fryer or the grill
          m.use(P.STEEL).box(0, 0.08, 0.36, wide - 0.01, 0.82, 0.68, 0.006); m.use(P.COAL).box(0, 0, 0.34, wide - 0.08, 0.08, 0.6);
          if (i % 2) { m.use(P.COAL).box(0, 0.9, 0.38, wide * 0.7, 0.03, 0.5, 0.006); m.use(P.STEEL); for (let k = 0; k < 9; k++) m.box((k - 4) * wide * 0.075, 0.93, 0.38, 0.018, 0.012, 0.46); }
          else for (const x of [-0.24, 0.24]) { m.use(P.BLACK).box(x, 0.9, 0.38, 0.4, 0.012, 0.46); m.use(stuff('#d9a83a', 0.5)).box(x, 0.906, 0.38, 0.36, 0.01, 0.42); m.use(P.STEEL).tube([[x, 0.93, 0.5], [x, 1.0, 0.62], [x, 1.02, 0.74]], 0.012, 6); }
          m.use(P.STEEL).saw([[-wide / 2, 1.85], [wide / 2, 1.85], [wide / 2 - 0.02, 2.35], [-wide / 2 + 0.02, 2.35]], 0.02, 0.62); m.use(P.LIGHT).box(0, 1.842, 0.3, wide * 0.6, 0.01, 0.08);
          m.use(paint('#e9e4da', 0.5)).box(0, 0.9, 0.008, wide, 0.95, 0.012);
          m.use(P.COAL).box(0, 2.12, 1.45, wide - 0.03, 0.62, 0.05, 0.008); m.use(SIGN).box(0, 2.15, 1.477, wide - 0.09, 0.56, 0.006);   // the board over the counter
        }), at);
        const front = at.to(0, 0, 1.68);
        s.put(counter(wide, 0.62, 1.0, { top: P.WHITE, front: RED, accent: paint('#e59a2f') }), front); s.dark(front, wide, 0.55);
        if (ready) s.line(at.to(0, 2.27, 1.49), wide - 0.2, 0.36, (q, k) => s.put(dish(['burger', 'fries', 'hotdog', 'frappe', 'sundae', 'salad', 'cupcake', 'paperCup', 'doubleBurger'][(k + i * 3) % 9]), q, amber, undefined, ((n) => [n, n, 0.12] as P3)([2.6, 2.1, 1.7, 1.8, 1.75, 1.9, 2.6, 2.0, 2.2][(k + i * 3) % 9])));
        if (i % 2 === 0) { s.put(P.till, front.to(-0.3, 1.0, -0.05, Math.PI)); meal(front.to(0.3, 1.0, 0.08)); if (ready) for (const x of [0.02, 0.16]) s.put(dish('paperBag'), front.to(x - 0.05, 1.0, -0.14, s.any(0.3))); }
        else {   // what is ready, kept warm under glass
          s.put(shape((m) => { m.use(P.STEEL).box(0, 1.0, 0, 0.95, 0.03, 0.44, 0.004).box(0, 1.4, 0, 0.95, 0.03, 0.44, 0.004); for (const x of [-0.46, 0.46]) for (const z of [-0.2, 0.2]) m.box(x, 1.03, z, 0.014, 0.37, 0.014); m.use(P.LIGHT).box(0, 1.392, 0, 0.8, 0.01, 0.05); }), front);
          s.pane(front.to(0, 0, 0.215), 0.93, 1.03, 1.4); for (const x of [-0.465, 0.465]) s.pane(front.to(x, 0, 0, Math.PI / 2), 0.42, 1.03, 1.4);
          for (const [z, what] of [[0.1, i % 4 === 1 ? 'burger' : 'sub'], [-0.09, i % 4 === 1 ? 'donut' : 'pie']] as const) s.line(front.to(0, 1.03, z), 0.84, 0.16, (q) => (ready ? s.put(dish(what), q.to(0, 0, 0, s.roll() * 3)) : undefined));
        }
      }, { far: true, most: s.up(4, 85), closes: true, fill: true });
      const seat = (at: Spot, turn: number) => { s.put(P.chair, at.to(0, 0, 0, turn + s.any(0.12)), s.pick(red, red, amber)); s.dark(at, 0.38, 0.38, 0.3); };
      const board = (at: Spot) => { s.put(P.table, at, WHITE_); s.dark(at, 0.4, 0.4); if (s.roll() < (near(at) ? 0.75 : 0.2)) { meal(at.to(-0.12, 0.756, 0.13, 0)); if (s.roll() < 0.6) meal(at.to(0.12, 0.756, -0.16, Math.PI)); } s.put(s.model('ketchup', P.BOTTLES[2]), at.to(0.27, 0.756, 0.05), red, red); s.put(s.model('mustard', P.BOTTLES[2]), at.to(0.27, 0.756, 0.12), amber, amber); };
      const framed = (at: Spot, i: number, y = 1.72) => {
        const what = ['burger', 'sundae', 'hotdog', 'fries', 'iceCream', 'cupcake', 'frappe'][i % 7], big = [4.6, 2.4, 2.25, 3, 2.5, 4.4, 2.6][i % 7];
        s.put(shape((m) => { rim(m.use(P.BLACK), 0.3, 0.38, y, 0.022, 0.034); m.use(paint(['#e59a2f', '#f3d9cf', '#22342f', '#b3261f', '#cfe0ea', '#dfe6e2', '#f1ead9'][i % 7], 0.1)).box(0, y - 0.38, 0.01, 0.6, 0.76, 0.012); }), at);
        if (ready) s.put(dish(what), at.to(0, y - 0.23, 0.02), red, undefined, [big, big, 0.14]);
      };
      if (large) {
        const box = (at: Spot, i: number) => {   // two benches face to face, the table between them
          for (const t of [-1, 1]) s.put(P.bench, at.to(t * 0.84, 0, 0, (-t * Math.PI) / 2), i % 3 === 2 ? amber : red);
          const top = at.to(0, 0, 0, Math.PI / 2); s.put(P.longTable, top, WHITE_); s.dark(at, 2.1, 1.05, 0.45); s.put(P.pendant, at.to(0, s.high, 0), i % 3 === 2 ? red : amber);
          if (s.roll() < (near(at) ? 0.7 : 0.2)) { meal(top.to(-0.27, 0.756, 0.16)); if (s.roll() < 0.6) meal(top.to(0.27, 0.756, -0.16, Math.PI)); }
        };
        if (!s.level) s.greet(4.6, 1.5, [0.7, 0.6], (at, i) => {
          s.put(P.kiosk, at, i % 4 < 2 ? red : BLACK_); s.dark(at, 0.5, 0.36);
          if (ready) for (let k = 0; k < 6; k++) s.put(dish(['burger', 'fries', 'hotdog', 'sundae', 'doubleBurger', 'paperCup'][(k + i) % 6]), at.to((k % 2 ? 1 : -1) * 0.13, 0.92 + Math.floor(k / 2) * 0.31, 0.056), amber, undefined, ((n) => [n, n, 0.1] as P3)([2.0, 1.6, 1.25, 1.35, 1.7, 1.5][(k + i) % 6]));
        }, 6);
        if (s.level || s.area > 300) s.one([...rest, b, a], 4.2, 2.6, (at) => {
          s.put(shape((m) => { m.use(paint('#3f8f6d', 0.05)).box(0, 0.01, 1.3, 4.1, 0.03, 2.5, 0.01); m.use(paint('#e9b13a', 0.05)).box(-1.5, 0.012, 1.3, 1.0, 0.032, 2.4); m.use(P.WHITE); for (const x of [-2.04, 2.04]) m.box(x, 0, 1.3, 0.05, 0.62, 2.5, 0.012); }), at); s.put(P.slide, at.to(0.15, 0.03, 0.8)); s.dark(at.to(-0.5, 0.03, 0.8), 0.9, 0.9);
          for (let k = 0; k < 6; k++) s.put(block(0.32, 0.32, 0.32, P.LACQUER, 0.03), at.to(-0.2 + (k % 3) * 0.42, 0.04 + (k > 3 ? 0.32 : 0), 2.1 - (k > 2 ? 0.05 : 0), s.any(0.4)), hue(['#2f6fb0', '#e9b13a', '#c2352b', '#3f8f6d', '#e9b13a', '#2f6fb0'][k]));
        }, { far: true });
        for (const w of [b, s.level ? a : null, ...rest]) s.row(w, 2.32, 1.24, (at, _, __, i) => box(at.to(0, 0, 0.62), i), { most: 6 });
        s.middle(2.32, 1.24, box, { aisle: 1.05, most: s.up(0, 48), rows: 2 });
      }
      s.row(b, 1.72, 0.84, (at, _, __, i) => { board(at.to(0, 0, 0.42)); seat(at.to(-0.57, 0, 0.42), Math.PI / 2); seat(at.to(0.57, 0, 0.42), -Math.PI / 2); s.put(P.pendant, at.to(0, s.high, 0.42), red); framed(at, i); }, { most: 7 });
      s.middle(1.75, 0.78, (at) => { board(at); seat(at.to(-0.57, 0, 0), Math.PI / 2); seat(at.to(0.57, 0, 0), -Math.PI / 2); }, { aisle: 0.92, most: s.up(14, 15) });
      for (const w of [...s.shows, ...rest]) s.row(w, large ? 0.98 : 0.66, 0.86, (at, _, wide) => {   // a narrow board along the glass, with stools
        s.put(shape((m) => { m.use(P.OAK).box(0, 1.02, 0.2, wide, 0.045, 0.36, 0.008); m.use(P.COAL).box(-wide / 2 + 0.03, 0, 0.2, 0.04, 1.02, 0.04); }), at); s.put(P.barStool, at.to(0, 0, 0.62, s.any(0.3)), red); s.dark(at.to(0, 0, 0.62), 0.34, 0.34);
        if (s.roll() < 0.4) s.put(dish('paperCup'), at.to(0.1, 1.065, 0.2), amber);
      }, { most: 5, fill: true });
      s.corners(2, (at) => { s.put(block(0.46, 1.1, 0.42, paint('#8c5a34')), at); s.put(block(0.3, 0.16, 0.02, P.BLACK), at.to(0, 0.8, 0.205)); s.put(P.tray, at.to(0, 1.1, 0), red); s.dark(at, 0.4, 0.38); });
      s.hang(0.64, (at, i) => framed(at, i + 2));
    },
  },

  // ----- office: desks in pairs with their screens, cabinets, a table to meet at
  office: {
    style: { wall: '#eeede9', floor: 'carpet', a: '#6d7680', b: '#59626c', size: 0.5, gloss: 0.03 },
    needs: ['green'],
    fill(s) {
      const { a, b, rest } = s.sides, dye = hue(s.pick('#3a4b66', '#2f5d56', '#6b4a3a')), top = s.pick(P.OAK, P.WHITE);
      const work = desk(1.5, 0.72, 0.74, top), sit = (at: Spot, turn: number) => { s.put(P.officeChair, at.to(0, 0, 0, turn + s.any(0.4)), dye); s.dark(at, 0.5, 0.5, 0.35); };
      s.till([...rest, b, a], { front: top, wide: 1.6, top: P.WHITE });
      for (const w of [b, ...rest]) s.row(w, 0.9, 0.45, (at, _, wide, i) => {
        s.dark(at.to(0, 0, 0.2), wide, 0.36);
        if (i % 3 === 2) { s.put(cabinet(wide, 1.1, 0.4, [0.42, 0.74], { of: top, lit: false }), at); s.flowers(at.to(-0.2, 1.1, 0.2)); for (const h of [0.42, 0.74]) s.line(at.to(0, h, 0.2), wide - 0.1, 0.09, (q) => s.put(block(0.07, 0.26, 0.22, paint(s.pick('#3a4b66', '#8c2f2a', '#26262a', '#c9b792', '#2f5d56'), 0.15), 0), q)); }
        else s.put(cabinet(wide, 1.1, 0.42, [], { of: P.WHITE, base: 1.04, drawers: P.WHITE, lit: false }), at);
      }, { most: s.up(6, 40), fill: true });
      s.middle(1.6, 2.5, (at, i) => {
        if (i === 2) {   // the table to meet at
          s.put(desk(2.2, 1.0, 0.74, top), at, undefined, undefined, [0.72, 1, 1]); s.dark(at, 1.5, 0.9);
          for (const x of [-0.45, 0.45]) { sit(at.to(x, 0, 0.82), Math.PI); sit(at.to(x, 0, -0.82), 0); } s.flowers(at.to(0, 0.74, 0)); return;
        }
        for (const t of [0, Math.PI]) {
          const q = at.to(0, 0, 0, t);
          s.put(work, q.to(0, 0, 0.37)); s.dark(q.to(0, 0, 0.37), 1.4, 0.6); s.put(P.screen, q.to(0, 0.74, 0.16)); sit(q.to(0, 0, 0.95), Math.PI);
          s.put(shape((m) => { m.use(P.WHITE).box(-0.52, 0.08, 0.4, 0.38, 0.52, 0.5, 0.01); m.use(P.PAPER).box(0.45, 0.74, 0.42, 0.21, 0.012, 0.3); }), q);
        }
        s.put(block(1.44, 0.36, 0.02, paint('#8f9aa5', 0)), at.to(0, 0.74, 0));
      }, { aisle: 0.95, most: s.up(8, 20) });
      s.row(a, 1.5, 1.3, (at) => { s.put(work, at.to(0, 0, 0.4)); s.dark(at.to(0, 0, 0.4), 1.4, 0.6); s.put(P.screen, at.to(0, 0.74, 0.22)); sit(at.to(0, 0, 0.98), Math.PI); s.put(shape((m) => { m.use(top).box(0, 1.5, 0.12, 1.3, 0.03, 0.24); }), at); s.line(at.to(0, 1.53, 0.12), 1.0, 0.09, (q) => s.put(block(0.07, 0.26, 0.2, paint(s.pick('#3a4b66', '#8c2f2a', '#26262a', '#c9b792', '#2f5d56'), 0.15), 0), q)); }, { most: 6 });
      s.windows((at) => s.plant(at, 1.1), { most: 3, pitch: 2 });
      s.corners(3, (at) => s.plant(at, 1.4));
      s.hang(0.9, (at) => s.picture(at, 0.85, 0.6, 1.6, P.STEEL, ['#3a4b66', '#c9b37e', '#8fa3ad'], '#f4f2ec'), { pitch: 1.9 });
    },
  },

  // ----- a store room: steel racks full of cartons, what came last still on its pallet
  store: {
    style: { wall: '#dedcd6', floor: 'tiles', a: '#b7b5af', b: '#92908a', size: 1.5, gloss: 0.1 },
    needs: [],
    fill(s) {
      const { a, b, rest } = s.sides, post = paint(s.pick('#2f5d8a', '#6f7a80', '#b8572a'), 0.35), brown = P.dye('#b98d5c', '#c39c6d', '#a97e50', '#cfb088', '#d9d4ca'), tape = hue('#e0cfa8'), plastic = P.dye('#2f5d8a', '#b3261f', '#3f7f5a', '#4a4f57'), cloth = P.dye('#e3ddcf', '#d5c9b0', '#ece9e2');
      const boards = [0.14, 0.74, 1.34, 1.94];
      /** What stands on a board, side by side, not higher than `room`. */
      const load = (at: Spot, wide: number, deep: number, room: number) => {
        const kind = s.roll();
        if (kind < 0.16) return s.line(at, wide, 0.6, (q) => { const dye = s.pick(...plastic); s.put(P.crate, q, dye); if (s.roll() < 0.4 && room > 0.62) s.put(P.crate, q.to(0, 0.29, 0), dye); });
        if (kind < 0.26) return s.line(at, wide, 0.82, (q) => { const dye = s.pick(...cloth); for (let k = 0, n = 1 + Math.floor(s.roll() * 3); k < n; k++) s.put(P.sack, q.to(0, k * 0.15, 0, s.any(0.05)), dye, WHITE_); });
        for (let x = -wide / 2 + 0.02; x < wide / 2 - 0.2;) {
          const w = Math.min(0.28 + s.roll() * 0.34, wide / 2 - x), h = Math.min(room - 0.04, 0.2 + s.roll() * 0.28), d = deep * (0.7 + s.roll() * 0.26);
          if (s.roll() < 0.9) {
            const dye = s.pick(...brown), q = at.to(x + w / 2, 0, s.any(0.02), s.any(0.06));
            s.put(P.carton, q, dye, tape, [w - 0.02, h, d]);
            if (h * 2 < room && s.roll() < 0.7) s.put(P.carton, q.to(0, h, 0, s.any(0.1)), dye, tape, [w - 0.02, h, d]);
          }
          x += w + 0.015;
        }
      };
      const rack = (at: Spot, wide: number, deep: number) => {   // its back at z = 0
        s.put(shape((m) => {
          m.use(post); for (const x of [-1, 1]) for (const z of [0.03, deep - 0.03]) m.box(x * (wide / 2 - 0.022), 0, z, 0.04, 2.3, 0.04);
          for (const y of boards) { m.use(P.STEEL).box(0, y - 0.03, deep / 2, wide - 0.05, 0.03, deep - 0.03); m.use(post).box(0, y - 0.07, deep - 0.02, wide - 0.05, 0.075, 0.02); }
        }), at);
        s.dark(at.to(0, 0, deep / 2), wide, deep, 0.5);
        for (const y of boards) load(at.to(0, y, deep / 2), wide - 0.12, deep - 0.06, y > 1.9 ? 0.75 : 0.52);
      };
      if (s.area > 17) s.one([...rest, b, a], 1.35, 1.1, (at) => {   // what came last
        s.put(P.pallet, at.to(0, 0, 0.55)); s.dark(at.to(0, 0, 0.55), 1.0, 0.8);
        const dye = s.pick(...brown), high = 0.32, n = 3 + Math.floor(s.roll() * 2);
        for (let y = 0; y < n; y++) for (const x of [-0.25, 0.25]) for (const z of [-0.2, 0.2]) if (y < n - 1 || s.roll() < 0.6) s.put(P.carton, at.to(x, 0.122 + y * high, 0.55 + z, s.any(0.02)), dye, tape, [0.485, high, 0.385]);
      });
      if (s.area > 14) s.one([b, a, ...rest], 0.62, 0.62, (at) => { s.put(P.handTruck, at.to(0, 0, 0.3), s.pick(...plastic)); s.dark(at.to(0, 0, 0.32), 0.45, 0.3); });
      for (const w of [a, b, ...rest]) s.row(w, 1.5, 0.63, (at, _, wide) => rack(at, wide, 0.6), { fill: true });
      s.middle(1.8, 1.2, (at) => { for (const t of [0, Math.PI]) rack(at.to(0, 0, 0, t), 1.8, 0.58); }, { aisle: 1.15, most: 14 });
      if (s.area > 20) s.one([...rest, b, a], 0.6, 0.85, (at) => { s.put(P.ladder, at.to(0, 0, 0.42), hue('#e9b13a')); s.dark(at.to(0, 0, 0.42), 0.4, 0.7); });
      s.corners(s.area > 20 ? 2 : 1, (at) => { const dye = s.pick(...cloth); for (let k = 0; k < 4; k++) s.put(P.sack, at.to(0, k * 0.15, 0, k * 1.5), dye, WHITE_, 0.68); s.dark(at, 0.4, 0.4); });
    },
  },
};

/** What a kind needs is fetched, then it can be set out in any unit. `empty`, or nothing known: null = the bare room. */
export async function fitFor(kind: ShopKind): Promise<Fit | null> {
  if (kind === 'empty') return null;
  const k = KINDS[kind], sets = await Promise.all(k.needs.map((n) => models(n).catch(() => new Map<string, Mold>()))), ready = new Map(sets.flatMap((m) => [...m]));
  return { style: k.style, fill: (space) => { const s = new Shop(space, ready); k.fill(s); return s.done(); } };
}
