"""The curved street front, shared by cad/rough_to_layout.py (floor outlines) and blender/facade_kit.py (facade).

A map outline gives the front as a few straight pieces, but many malls (Bole Medhanialem) have one smooth curve.
smooth_path() runs a uniform Catmull-Rom spline through the map points: it passes exactly through every point,
and it is a cubic Bezier curve between each pair (bezier_controls() gives the handles, so Blender can show the
same curve as an editable Bezier object). Pure Python: no numpy, no shapely, works inside Blender too.
"""
import math


def _cr(p0, p1, p2, p3, t):
    t2, t3 = t * t, t * t * t
    return tuple(0.5 * (2 * p1[i] + (-p0[i] + p2[i]) * t + (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t2
                        + (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t3) for i in (0, 1))


def _ext(pts):
    """Phantom end points that continue the first and last piece straight (no hook at the ends)."""
    a, b = pts[0], pts[1]
    y, z = pts[-1], pts[-2]
    return [(2 * a[0] - b[0], 2 * a[1] - b[1])] + list(pts) + [(2 * y[0] - z[0], 2 * y[1] - z[1])]


def smooth_path(points, step=0.5):
    """Points about `step` metres apart along the smooth curve through `points` (first and last point kept)."""
    pts = [tuple(map(float, p)) for p in points]
    if len(pts) < 3:
        return pts
    e = _ext(pts)
    out = [pts[0]]
    for i in range(1, len(e) - 2):
        p0, p1, p2, p3 = e[i - 1], e[i], e[i + 1], e[i + 2]
        n = max(2, int(math.ceil(math.dist(p1, p2) / step)))
        out += [_cr(p0, p1, p2, p3, k / n) for k in range(1, n + 1)]
    return out


def bezier_controls(points):
    """[(point, handle_left, handle_right)] of the same curve as cubic Bezier pieces (uniform Catmull-Rom)."""
    pts = [tuple(map(float, p)) for p in points]
    e = _ext(pts)
    res = []
    for i in range(1, len(e) - 1):
        p, prev, nxt = e[i], e[i - 1], e[i + 1]
        d = ((nxt[0] - prev[0]) / 6, (nxt[1] - prev[1]) / 6)
        res.append((p, (p[0] - d[0], p[1] - d[1]), (p[0] + d[0], p[1] + d[1])))
    return res


def normals(path, closed=False):
    """Unit normals pointing OUT of the building, for a path that runs left to right along the front
    (and for a closed outline listed anticlockwise, x right / y back-to-front... i.e. y grows away from the street)."""
    n = len(path)
    res = []
    for i in range(n):
        a = path[i - 1] if (i > 0 or closed) else path[i]
        b = path[(i + 1) % n] if (i < n - 1 or closed) else path[i]
        dx, dy = b[0] - a[0], b[1] - a[1]
        L = math.hypot(dx, dy) or 1.0
        res.append((dy / L, -dx / L))
    return res


def offset_path(path, d, closed=False):
    """The path moved `d` metres outwards (negative = into the building), keeping its point count."""
    return [(p[0] + n[0] * d, p[1] + n[1] * d) for p, n in zip(path, normals(path, closed))]


def length(path):
    return sum(math.dist(path[i], path[i + 1]) for i in range(len(path) - 1))


def point_at(path, s):
    """(point, unit tangent) at distance s along the path (clamped to the ends)."""
    if s <= 0:
        a, b = path[0], path[1]
    acc = 0.0
    for i in range(len(path) - 1):
        a, b = path[i], path[i + 1]
        L = math.dist(a, b)
        if acc + L >= s or i == len(path) - 2:
            t = 0.0 if L == 0 else min(1.0, max(0.0, (s - acc) / L))
            return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t), ((b[0] - a[0]) / (L or 1), (b[1] - a[1]) / (L or 1))
        acc += L
    return path[-1], (0.0, 0.0)


def sub_path(path, s0, s1):
    """The part of the path between distances s0 and s1 (both ends included as exact points)."""
    out = [point_at(path, s0)[0]]
    acc = 0.0
    for i in range(len(path) - 1):
        L = math.dist(path[i], path[i + 1])
        if s0 < acc + L < s1:
            out.append(path[i + 1])
        acc += L
    out.append(point_at(path, s1)[0])
    return out
