/** Outlines on a floor plan, in the floor's own metres (x →, z ↓ as the plan shows it). */
export type Point = [number, number];
/** How a new unit is drawn on the plan. */
export type DrawHow = 'rect' | 'corners' | 'pencil' | 'size';

const cm = (v: number) => Math.round(v * 100) / 100;

/** A point on the grid of corners (0 = no grid). */
export const snapTo = (p: { x: number; z: number }, step: number): Point => [p.x, p.z].map((v) => cm(step ? Math.round(v / step) * step : v)) as Point;

/** Rectangle from one corner and typed sizes (negative = the other direction). */
export const rectFrom = ([x, z]: Point, w: number, d: number): Point[] => [[x, z], [cm(x + w), z], [cm(x + w), cm(z + d)], [x, cm(z + d)]];

/** Rectangle between two opposite corners; null when they are on one line. */
export function rectBetween([ax, az]: Point, [bx, bz]: Point): Point[] | null {
  return ax === bx || az === bz ? null : rectFrom([Math.min(ax, bx), Math.min(az, bz)], Math.abs(bx - ax), Math.abs(bz - az));
}

export function area(p: Point[]) {
  return Math.abs(p.reduce((a, [x, z], i) => { const [nx, nz] = p[(i + 1) % p.length]; return a + x * nz - nx * z; }, 0)) / 2;
}

/** Grow or shrink an outline around its middle (1 = same size). */
export function scalePoints(p: Point[], f: number): Point[] {
  const cx = p.reduce((a, q) => a + q[0], 0) / p.length, cz = p.reduce((a, q) => a + q[1], 0) / p.length;
  return p.map(([x, z]) => [cm(cx + (x - cx) * f), cm(cz + (z - cz) * f)]);
}

/** What a click here would make, shown while the mouse moves; null = nothing to show. */
export function ghostOf(how: DrawHow, points: Point[], at: Point, size: { w: number; d: number }): Point[] | null {
  if (how === 'rect') return points.length === 1 ? rectBetween(points[0], at) : null;
  if (how === 'corners') return points.length ? [...points, at] : null;
  return how === 'size' && !points.length ? rectFrom(at, size.w, size.d) : null;
}

/** Its size in words: "6.0 × 4.5 m · 27.0 m²", or the length of the side being drawn. */
export function sizeWords(how: DrawHow, p: Point[]): string {
  const [a, b] = how === 'corners' ? p.slice(-2) : [p[0], p[2]], m2 = p.length > 2 ? ` · ${area(p).toFixed(1)} m²` : '';
  return (how === 'corners' ? `${Math.hypot(b[0] - a[0], b[1] - a[1]).toFixed(1)} m` : `${Math.abs(b[0] - a[0]).toFixed(1)} × ${Math.abs(b[1] - a[1]).toFixed(1)} m`) + m2;
}
