"""Stairs and railings for blender/underground_kit.py and blender/interior_kit.py (DESTABET). No building data here.

A stair's mesh carries extras for the person view (web/src/three/walkmap.ts):
  stair       its id (rough_spec `stairs:`, or street_1, street_2 ... for the stairs down from the street)
  from_floor, to_floor   floor keys, the lower one first;  unit: the shop it stands in (inner stairs of the big shops)
  path        the line one walks, from the floor at its foot to the floor at its head: JSON [x, y, z, x, y, z, ...]
              in the plan's metres (x along the front, y backwards, z up from the street)
"""
import json
import math

from facade_kit import beam


def put(g, pts, want, m):
    """A flat face looking towards `want` (x, y, z), whichever way round its points are given."""
    n = [0.0, 0.0, 0.0]
    for i, (x1, y1, z1) in enumerate(pts):
        x2, y2, z2 = pts[(i + 1) % len(pts)]
        n[0] += (y1 - y2) * (z1 + z2)
        n[1] += (z1 - z2) * (x1 + x2)
        n[2] += (x1 - x2) * (y1 + y2)
    if n[0] * want[0] + n[1] * want[1] + n[2] * want[2] < 0:
        pts = pts[::-1]
    g.face(pts, m)


def flight(g, A, B, z0, riser, m, m_nose=None, thick=0.24, z_floor=None):
    """Steps going up between two edge lines. A, B: plan points (x, y) of the two edges at every riser, foot first, so
    n points = n risers and n - 1 treads; the last riser meets the upper floor. Closed sides, sloping underside."""
    n = len(A)
    z_floor = z0 if z_floor is None else z_floor
    soffit = lambda i: max(z_floor, z0 + i * riser - thick)
    for i in range(n):
        a, b = A[i], B[i]
        zl, zh = z0 + i * riser, z0 + (i + 1) * riser
        j = min(i, n - 2)
        back = (A[j][0] - A[j + 1][0], A[j][1] - A[j + 1][1], 0.0)            # towards the foot
        put(g, [(*a, zl), (*b, zl), (*b, zh), (*a, zh)], back, m)
        if i == n - 1:
            break
        c, d = A[i + 1], B[i + 1]
        put(g, [(*a, zh), (*b, zh), (*d, zh), (*c, zh)], (0, 0, 1), m)
        if m_nose:                                                              # a line on the edge of each step
            t = 0.05 / max(0.05, math.dist(a, c))
            e, f = (a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t), (b[0] + (d[0] - b[0]) * t, b[1] + (d[1] - b[1]) * t)
            put(g, [(*a, zh + 0.004), (*b, zh + 0.004), (*f, zh + 0.004), (*e, zh + 0.004)], (0, 0, 1), m_nose)
        s0, s1 = soffit(i), soffit(i + 1)
        for p, q, o in ((a, c, b), (b, d, a)):                                   # the two sides
            out = (p[0] - o[0], p[1] - o[1], 0.0)
            pts = [(*p, s0), (*q, s1), (*q, zh), (*p, zh)]
            put(g, pts if s0 < zh - 1e-6 else pts[1:], out, m)
        if s1 > z_floor + 1e-6:                                                  # underneath
            put(g, [(*a, s0), (*b, s0), (*d, s1), (*c, s1)], (0, 0, -1), m)
    # where the underside meets the upper floor
    a, b = A[-1], B[-1]
    put(g, [(*a, soffit(n - 1)), (*b, soffit(n - 1)), (*b, z0 + n * riser), (*a, z0 + n * riser)],
        (A[-1][0] - A[-2][0], A[-1][1] - A[-2][1], 0.0), m)


def guard(g, gg, pts, steel, glass, rh=1.05, every=1.4, base=0.1, posts=True):
    """A railing along a line of floor points (x, y, z): steel posts, a glass panel, a steel handrail."""
    seen = set()
    for (x0, y0, z0), (x1, y1, z1) in zip(pts[:-1], pts[1:]):
        L = math.hypot(x1 - x0, y1 - y0)
        if L < 0.05:
            continue
        n = max(1, round(L / every))
        P = lambda t, dz: (x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, z0 + (z1 - z0) * t + dz)
        if posts:
            for i in range(n + 1):
                q = P(i / n, 0.0)
                key = tuple(round(c, 1) for c in q)
                if key not in seen:
                    seen.add(key)
                    beam(g, q, P(i / n, rh - 0.02), 0.045, steel)
        gg.face([P(0, base), P(1, base), P(1, rh - 0.08), P(0, rh - 0.08)], glass)
        beam(g, P(0, rh), P(1, rh), 0.055, steel)


def walk_props(props, sid, lower, upper, path, unit=None):
    """Extras of a stair's mesh (see the top of this file)."""
    flat = [round(c, 2) for p in path for c in p]
    return dict(props, stair=sid, from_floor=lower, to_floor=upper, path=json.dumps(flat, separators=(",", ":")),
                **({"unit": unit} if unit else {}))
