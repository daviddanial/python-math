import type { Spot } from './kit';
import type { Door } from './rooms';

/**
 * The floor of a shop as small squares: what is free, what is taken, and whether one can still walk from door to door.
 * three/shops.ts asks it before it puts anything down, so a shop of any outline (merged, curved, drawn in the map editor)
 * keeps a way in to every corner that is meant for guests.
 */
/** Around a spot: x from, x to, z from, z to (see Spot: x to the right of someone looking at it, z to its front). */
export type Area = [number, number, number, number];

const CELL = 0.1;
const BODY = 0.27;        // nobody walks closer to a thing than this
const AISLE = 0.46;       // half of the narrowest way that is left open (a walk's own squares are 0.25 m)
const WALL = 0.6;         // how far a walk keeps from a bare wall
const LOST = 45;          // so many squares (0.45 m²) may be cut off by a thing without it counting as a closed way
const OUT = 0, FREE = 1, DOOR = 2, TAKEN = 3;
const CLOSE = 1, TIGHT = 2;   // near: a body does not fit; a way does not fit

export class ShopFloor {
  private x0: number; private z0: number; private w: number; private h: number;
  private is: Uint8Array; private near: Uint8Array;
  private starts: number[] = []; private reach = 0;
  private todo: Int32Array; private last: { seen: Uint8Array; n: number } | null = null;   // what one can walk to now, as long as nothing is put down

  constructor(tris: number[][], doors: Door[], keep: number[][] = []) {
    const xs = tris.flatMap((t) => [t[0], t[2], t[4]]), zs = tris.flatMap((t) => [t[1], t[3], t[5]]), min = (a: number[]) => a.reduce((p, v) => Math.min(p, v), Infinity), max = (a: number[]) => a.reduce((p, v) => Math.max(p, v), -Infinity);
    this.x0 = min(xs) - 3 * CELL; this.z0 = min(zs) - 3 * CELL;
    this.w = Math.ceil((max(xs) - this.x0) / CELL) + 4; this.h = Math.ceil((max(zs) - this.z0) / CELL) + 4;
    const { w, h } = this, is = (this.is = new Uint8Array(w * h));
    this.near = new Uint8Array(w * h); this.todo = new Int32Array(w * h);
    for (const [ax, az, bx, bz, cx, cz] of tris) {
      const area = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
      if (Math.abs(area) < 1e-6) continue;
      const i0 = this.i(Math.min(ax, bx, cx)) - 1, i1 = this.i(Math.max(ax, bx, cx)) + 1, j0 = this.j(Math.min(az, bz, cz)) - 1, j1 = this.j(Math.max(az, bz, cz)) + 1;
      for (let j = Math.max(0, j0); j <= Math.min(h - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(w - 1, i1); i++) {
        const x = this.x0 + (i + 0.5) * CELL, z = this.z0 + (j + 0.5) * CELL;
        const s = ((bx - x) * (cz - z) - (bz - z) * (cx - x)) / area, t = ((cx - x) * (az - z) - (cz - z) * (ax - x)) / area;
        if (s >= 0 && t >= 0 && s + t <= 1) is[j * w + i] = FREE;
      }
    }
    // merged units have a thin gap between them: closed (one square grown, one taken away again)
    const grown = is.slice();
    for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) { const k = j * w + i; if (!is[k] && (is[k - 1] || is[k + 1] || is[k - w] || is[k + w])) grown[k] = FREE; }
    for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) { const k = j * w + i; if (!is[k] && grown[k] && grown[k - 1] && grown[k + 1] && grown[k - w] && grown[k + w]) is[k] = FREE; }
    // a walk keeps off the walls
    const r = Math.ceil(WALL / CELL), round: [number, number][] = [];
    for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) if (Math.hypot(a, b) * CELL <= WALL) round.push([a, b]);
    for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) {
      const k = j * w + i;
      if (is[k] || !(is[k - 1] || is[k + 1] || is[k - w] || is[k + w])) continue;
      for (const [a, b] of round) { const p = i + a, q = j + b; if (p >= 0 && q >= 0 && p < w && q < h) this.near[q * w + p] |= TIGHT; }
    }
    // columns, and the shop's own stair
    for (const [x0, z0, x1, z1] of keep) this.each({ x: (x0 + x1) / 2, z: (z0 + z1) / 2 }, 0, [(x0 - x1) / 2, (x1 - x0) / 2, (z0 - z1) / 2, (z1 - z0) / 2], AISLE, (k, away) => {
      if (away <= 0.03 && is[k]) is[k] = TAKEN;
      this.near[k] |= away <= BODY ? CLOSE | TIGHT : TIGHT;
    });
    // the floor behind the doors stays free, further in where there is much of it
    const large = is.reduce((n, v) => n + (v ? 1 : 0), 0) * CELL * CELL > 140;
    for (const d of doors) {
      const a = Math.atan2(-d.nx, -d.nz), half = d.half + 0.28;
      this.each(d, a, [-half, half, -0.2, d.side === 'front' && large ? 3.6 : 1.5], 0, (k) => { if (is[k] === FREE) is[k] = DOOR; });
      const s = this.open(d.x - d.nx * 0.95, d.z - d.nz * 0.95);
      if (s >= 0) this.starts.push(s);
    }
    this.reach = this.flood().n;
  }
  private i(x: number) { return Math.floor((x - this.x0) / CELL); }
  private j(z: number) { return Math.floor((z - this.z0) / CELL); }
  private k(x: number, z: number) { const i = this.i(x), j = this.j(z); return i < 0 || j < 0 || i >= this.w || j >= this.h ? -1 : j * this.w + i; }

  /** Every square whose middle is at most `far` from the area (seen from a place that faces `a`), with its distance. */
  private each(at: { x: number; z: number }, a: number, [x0, x1, z0, z1]: Area, far: number, fn: (k: number, away: number) => void) {
    const c = Math.cos(a), s = Math.sin(a), r = Math.hypot(Math.max(Math.abs(x0), Math.abs(x1)) + far, Math.max(Math.abs(z0), Math.abs(z1)) + far) + CELL;
    for (let j = Math.max(0, this.j(at.z - r)); j <= Math.min(this.h - 1, this.j(at.z + r)); j++) for (let i = Math.max(0, this.i(at.x - r)); i <= Math.min(this.w - 1, this.i(at.x + r)); i++) {
      const dx = this.x0 + (i + 0.5) * CELL - at.x, dz = this.z0 + (j + 0.5) * CELL - at.z, x = c * dx - s * dz, z = s * dx + c * dz;
      const away = Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1));
      if (away <= far) fn(j * this.w + i, away);
    }
  }
  /** The nearest square a person can stand on, or -1. */
  private open(x: number, z: number) {
    let best = -1, far = 0.6;
    this.each({ x, z }, 0, [0, 0, 0, 0], 0.6, (k, away) => { if (away < far && this.is[k] && this.is[k] !== TAKEN && !this.near[k]) { best = k; far = away; } });
    return best;
  }
  /** All floor one can walk to from the first door. */
  private flood() {
    if (this.last) return this.last;
    const { w, is, near, todo } = this, seen = new Uint8Array(is.length);
    let n = 0, top = 0;
    const go = (k: number) => { if (!seen[k] && is[k] && is[k] !== TAKEN && !near[k]) { seen[k] = 1; n++; todo[top++] = k; } };
    if (this.starts.length) go(this.starts[0]);
    while (top) { const k = todo[--top]; go(k - 1); go(k + 1); go(k - w); go(k + w); }
    return (this.last = { seen, n });
  }

  /** The empty stretches of floor in front of a spot, straight ahead of it: [from, to] in metres, up to `far`. */
  ahead(at: Spot, far: number): [number, number][] {
    const out: [number, number][] = [], step = CELL / 2, dx = Math.sin(at.a) / CELL, dz = Math.cos(at.a) / CELL, x = (at.x - this.x0) / CELL, y = (at.z - this.z0) / CELL, { is, w, h } = this;
    let last: [number, number] | null = null;
    for (let z = step; z < far; z += step) {
      const i = Math.floor(x + dx * z), j = Math.floor(y + dz * z);
      if (i < 0 || j < 0 || i >= w || j >= h || is[j * w + i] !== FREE) continue;
      if (last && z - last[1] < step * 1.5) last[1] = z; else out.push((last = [z, z]));
    }
    return out;
  }
  /** Is all of this area empty floor? */
  free(at: Spot, [x0, x1, z0, z1]: Area) {
    let ok = true;
    const in_ = 0.045, { is, w } = this;
    this.each(at, at.a, [x0 + in_, x1 - in_, z0 + in_, z1 - in_], 0, (k) => { if (is[k] !== FREE) ok = false; });
    // its corners must lie in the room too (give or take one square: the walls run at any angle to them)
    for (const x of [x0 + in_, x1 - in_]) for (const z of [z0 + in_, z1 - in_]) { const p = at.to(x, 0, z), k = this.k(p.x, p.z); if (k < 0 || !(is[k] || is[k - 1] || is[k + 1] || is[k - w] || is[k + w])) ok = false; }
    return ok;
  }
  /** Takes the floor for a thing. False when something is there already, or when nobody could get past it any more. With
   *  `closes` the floor behind it may be shut off (the staff's side of a counter), but never a door. */
  place(at: Spot, area: Area, { closes = false }: { closes?: boolean } = {}): boolean {
    if (!this.free(at, area)) return false;
    const is = this.is.slice(), near = this.near.slice(), before = this.starts.length ? this.flood() : null;
    this.each(at, at.a, area, AISLE, (k, away) => {
      if (away <= 0.03 && this.is[k]) this.is[k] = TAKEN;
      this.near[k] |= away <= BODY ? CLOSE | TIGHT : TIGHT;
    });
    this.last = null;
    if (!before) return true;
    if (this.round(at, area, before)) return true;
    const now = this.flood();
    let lost = 0;   // floor one could walk on, still wide enough, but no longer to be reached
    if (!closes) for (let k = 0; k < now.seen.length; k++) if (before.seen[k] && !now.seen[k] && !this.near[k]) lost++;
    if (lost > LOST || this.starts.some((s) => before.seen[s] && !now.seen[s])) { this.is = is; this.near = near; this.last = before; return false; }
    this.reach = now.n;
    return true;
  }
  /** After putting something down: is the floor one walked on round about it still in one piece? Then nothing is cut off
   *  anywhere, and one does not have to walk the whole floor to know. `was`: where one could walk before; brought up to date. */
  private round(at: Spot, [x0, x1, z0, z1]: Area, was: { seen: Uint8Array; n: number }) {
    const { is, near, w, todo } = this, { seen } = was, r = Math.hypot(Math.max(Math.abs(x0), Math.abs(x1)) + AISLE, Math.max(Math.abs(z0), Math.abs(z1)) + AISLE) + 3 * CELL;
    if (this.starts.some((s) => seen[s] && (near[s] || is[s] === TAKEN))) return false;
    const i0 = Math.max(1, this.i(at.x - r)), i1 = Math.min(w - 2, this.i(at.x + r)), j0 = Math.max(1, this.j(at.z - r)), j1 = Math.min(this.h - 2, this.j(at.z + r)), gone: number[] = [];
    let left = 0, first = -1;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * w + i; if (seen[k] === 1) { if (near[k] || is[k] === TAKEN) gone.push(k); else { left++; first = k; } } }
    if (first < 0) return false;
    let top = 1, n = 1;
    todo[0] = first; seen[first] = 2;   // 2: walked on this time
    const go = (k: number) => { if (seen[k] === 1 && !near[k] && is[k] !== TAKEN) { seen[k] = 2; n++; todo[top++] = k; } };
    while (top) { const k = todo[--top], i = k % w, j = (k - i) / w; if (i > i0) go(k - 1); if (i < i1) go(k + 1); if (j > j0) go(k - w); if (j < j1) go(k + w); }
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * w + i; if (seen[k] === 2) seen[k] = 1; }
    if (n < left) return false;
    for (const k of gone) seen[k] = 0;
    was.n -= gone.length;
    this.last = was; this.reach = was.n;
    return true;
  }
  /** Does a thing stand here, or so near that a person does not fit? */
  solid(x: number, z: number) { const k = this.k(x, z); return k >= 0 && (this.near[k] & CLOSE) !== 0; }
  /** The floor guests can walk to (m²), and whether every door is joined to the first. */
  get open_() { const f = this.flood(); return { area: f.n * CELL * CELL, doors: this.starts.every((s) => f.seen[s]), was: this.reach * CELL * CELL }; }
}
