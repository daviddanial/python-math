"""Parametric ARCHITECTURAL FACADE for a built model: curtain wall, aluminium bands and cladding, shop fronts,
galleries with glass railings, roof overhang. Every part is real geometry (no painted texture), made from a spec
in which every number says where it came from (MAP / PHOTO / ASSUMED). See blender/FACADE_DETAIL.md.

Run after blender/build_from_layout.py, before blender/stamp_and_export.py:
  blender -b 3d-build/<code>.blend -P blender/facade_kit.py -- --layout 3d-build/layout.json --spec projects/<name>/facade_spec.yaml
  python blender/facade_kit.py --blend 3d-build/<code>.blend --layout ... --spec ...        (pip `bpy`)
The .blend is saved in place (or to --out-blend). Re-running replaces everything the kit made before.

What it makes (names are what three.js and the app see):
  SHELL_*                 facade families (kind=shell: never clickable, hidden by "Hide facade")
  SHOP_<FLOOR>_<nn>       one object per shop front, child of FLR_<key>, extras kind=shopfront + unit_number:
                          clicking it selects that unit in the app. SIGN_SHOP_<FLOOR>_<nn> = its blank sign board
                          (give it its own material + image to show a real sign: no invented brand text here).
                          A shop longer than `shops.door_every` has several doors. SHOP_<FLOOR>_TIP_<nn>: the tip's shop.
  SHELL_Entrance_*        the main door (spec `entrance:`) where the layout has floors[].entrance.alley: steps,
                          granite piers and round column, recessed glass front with a double door, glass box over it;
                          a glass door at the back end of the hall
  (floors below the street, spec `underground:`: shop fronts here, everything else in blender/underground_kit.py)
  REF_FACADE_GUIDES       the front as an editable Bezier curve (never exported)
Repeated parts are generated (one object per family, few materials) to keep draw calls low in three.js;
the corner column is one row of panels + an Array modifier, aluminium parts carry a Bevel modifier.
"""
import argparse
import json
import math
import os
import sys

import bpy
import bmesh

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "cad"))
from front_curve import bezier_controls, length, point_at, smooth_path, sub_path  # noqa: E402

KIT = "FACADE_KIT"
ORD = {"ground": "GROUND", "1": "FIRST", "2": "SECOND", "3": "THIRD", "4": "FOURTH", "5": "FIFTH", "6": "SIXTH",
       "7": "SEVENTH", "8": "EIGHTH", "9": "NINTH", "10": "TENTH", "b1": "BASEMENT", "b2": "BASEMENTTWO"}
SIGN_OF = {"clothing": 0, "bank": 1, "fastfood": 2}      # layout units[].use -> colour of its blank sign board


# ------------------------------------------------------------------ spec with provenance -----------------------------
class Spec:
    """Reads {v, src, note} values and remembers where each came from (for the report)."""
    log = []

    def __init__(self, d, path=""):
        self.d, self.path = d or {}, path

    def __call__(self, key, default=None):
        x = self.d.get(key, default)
        if isinstance(x, dict) and "v" in x:
            Spec.log.append((self.path + key, x["v"], x.get("src", "ASSUMED"), x.get("note", "")))
            return x["v"]
        if isinstance(x, list) and x and all(isinstance(i, dict) and "src" in i for i in x):
            return x   # a list whose items carry their own source (e.g. tower.bands): logged item by item
        if key in self.d:
            Spec.log.append((self.path + key, x, "ASSUMED", "plain value"))
        return x

    def sub(self, key):
        return Spec(self.d.get(key) or {}, self.path + key + ".")


def load_spec(p):
    if p.endswith(".json"):
        return json.load(open(p, encoding="utf-8"))
    try:
        import yaml
    except ImportError:   # Blender ships without PyYAML: use the .json copy next to the .yaml
        return json.load(open(p.rsplit(".", 1)[0] + ".json", encoding="utf-8"))
    return yaml.safe_load(open(p, encoding="utf-8"))


# ------------------------------------------------------------------ materials (glTF-safe PBR) -----------------------
def hexrgb(h):
    h = h.lstrip("#")
    srgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb)


def material(name, color, metallic=0.0, roughness=0.5, alpha=1.0, emission=0.0, double=False, specular=None):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    rgb = hexrgb(color) if isinstance(color, str) else color
    b.inputs["Base Color"].default_value = (*rgb, 1.0)
    b.inputs["Metallic"].default_value = metallic
    b.inputs["Roughness"].default_value = roughness
    b.inputs["Alpha"].default_value = alpha
    if specular is not None and "Specular IOR Level" in b.inputs:   # exported as KHR_materials_specular
        b.inputs["Specular IOR Level"].default_value = specular
    if emission:
        b.inputs["Emission Color"].default_value = (*rgb, 1.0)
        b.inputs["Emission Strength"].default_value = emission
    m.diffuse_color = (*rgb, alpha)
    m.use_backface_culling = not double
    if alpha < 1:
        if hasattr(m, "surface_render_method"):
            m.surface_render_method = "BLENDED"
        else:   # Blender < 4.2
            m.blend_method = "BLEND"
        if hasattr(m, "use_transparency_overlap"):
            m.use_transparency_overlap = False
    return m


# ------------------------------------------------------------------ geometry --------------------------------------------
def unit(dx, dy):
    L = math.hypot(dx, dy) or 1.0
    return dx / L, dy / L


def frame(a, b):
    """Chord frame: origin a, U along a->b, N = outward (U x Z). Returns (a, U, N, length)."""
    U = unit(b[0] - a[0], b[1] - a[1])
    return a, U, (U[1], -U[0]), math.dist(a, b)


def miter_normals(path, closed=False):
    n = len(path)
    seg = []
    for i in range(n if closed else n - 1):
        a, b = path[i], path[(i + 1) % n]
        u = unit(b[0] - a[0], b[1] - a[1])
        seg.append((u[1], -u[0]))
    out = []
    for i in range(n):
        if closed:
            p, q = seg[i - 1], seg[i % len(seg)]
        else:
            p = seg[max(0, i - 1)]
            q = seg[min(i, len(seg) - 1)]
        m = unit(p[0] + q[0], p[1] + q[1])
        c = max(0.33, m[0] * p[0] + m[1] * p[1])
        out.append((m[0] / c, m[1] / c))
    return out


def offset(path, nrm, d):
    return [(p[0] + n[0] * d, p[1] + n[1] * d) for p, n in zip(path, nrm)]


class Geo:
    """One object's mesh, built with bmesh. Faces wind outward (U x Z = N), so no normal recalculation is needed."""

    def __init__(self):
        self.bm, self.mats, self.tris = bmesh.new(), [], 0

    def mi(self, m):
        if m not in self.mats:
            self.mats.append(m)
        return self.mats.index(m)

    def face(self, pts, m):
        f = self.bm.faces.new([self.bm.verts.new(p) for p in pts])
        f.material_index = self.mi(m)
        self.tris += len(pts) - 2

    def box(self, O, U, N, u0, u1, n0, n1, z0, z1, m):
        vs = {}

        def v(a, b, c):
            if (a, b, c) not in vs:
                u, n, z = (u0, u1)[a], (n0, n1)[b], (z0, z1)[c]
                vs[(a, b, c)] = self.bm.verts.new((O[0] + U[0] * u + N[0] * n, O[1] + U[1] * u + N[1] * n, z))
            return vs[(a, b, c)]
        i = self.mi(m)
        turn = -1 if U[1] * N[0] - U[0] * N[1] < 0 else 1      # a frame of the other hand (U x Z = -N): the faces still look outward
        for f in (((0, 1, 0), (1, 1, 0), (1, 1, 1), (0, 1, 1)), ((1, 0, 0), (0, 0, 0), (0, 0, 1), (1, 0, 1)),
                  ((0, 0, 1), (0, 1, 1), (1, 1, 1), (1, 0, 1)), ((0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)),
                  ((1, 0, 0), (1, 0, 1), (1, 1, 1), (1, 1, 0)), ((0, 0, 0), (0, 1, 0), (0, 1, 1), (0, 0, 1))):
            self.bm.faces.new([v(*c) for c in f[::turn]]).material_index = i
        self.tris += 12

    def quad(self, O, U, N, u0, u1, n, z0, z1, m):
        """Vertical rectangle at distance n in front of the chord, facing +N."""
        P = lambda u, z: (O[0] + U[0] * u + N[0] * n, O[1] + U[1] * u + N[1] * n, z)
        self.face([P(u0, z0), P(u1, z0), P(u1, z1), P(u0, z1)], m)

    def hquad(self, O, U, N, u0, u1, n0, n1, z, m, up=True):
        P = lambda u, n: (O[0] + U[0] * u + N[0] * n, O[1] + U[1] * u + N[1] * n, z)
        pts = [P(u0, n0), P(u0, n1), P(u1, n1), P(u1, n0)]
        self.face(pts if up else pts[::-1], m)

    def strip_v(self, path, nrm, d, z0, z1, m, inward=False):
        A = offset(path, nrm, d)
        for i in range(len(A) - 1):
            a, b = A[i], A[i + 1]
            pts = [(a[0], a[1], z0), (b[0], b[1], z0), (b[0], b[1], z1), (a[0], a[1], z1)]
            self.face(pts[::-1] if inward else pts, m)

    def strip_h(self, path, nrm, d0, d1, z, m, up=True):
        A, B = offset(path, nrm, d0), offset(path, nrm, d1)
        for i in range(len(A) - 1):
            pts = [(*A[i], z), (*B[i], z), (*B[i + 1], z), (*A[i + 1], z)]
            self.face(pts if up else pts[::-1], m)

    def solid(self, path, nrm, d0, d1, z0, z1, m, m_bottom=None, m_out=None, caps=True):
        """A band along a path: outer face, inner face, top, bottom, end caps."""
        self.strip_v(path, nrm, d1, z0, z1, m_out or m)
        self.strip_v(path, nrm, d0, z0, z1, m, inward=True)
        self.strip_h(path, nrm, d0, d1, z1, m)
        self.strip_h(path, nrm, d0, d1, z0, m_bottom or m, up=False)
        if caps:
            A, B = offset(path, nrm, d0), offset(path, nrm, d1)
            self.face([(*A[0], z0), (*B[0], z0), (*B[0], z1), (*A[0], z1)], m)
            self.face([(*A[-1], z0), (*A[-1], z1), (*B[-1], z1), (*B[-1], z0)], m)

    def build(self, name, parent, coll, props=None, weld=False):
        old = bpy.data.objects.get(name)
        if old:
            bpy.data.objects.remove(old, do_unlink=True)
        if weld:
            bmesh.ops.remove_doubles(self.bm, verts=self.bm.verts[:], dist=1e-4)
        me = bpy.data.meshes.new(name)
        self.bm.to_mesh(me)
        self.bm.free()
        for m in self.mats:
            me.materials.append(m)
        ob = bpy.data.objects.new(name, me)
        coll.objects.link(ob)
        ob.parent = parent
        for k, v in (props or {}).items():
            ob[k] = v
        return ob


def s_on(path, p):
    """Arc length along `path` of the point nearest to p."""
    best, s_best, acc = 1e18, 0.0, 0.0
    for i in range(len(path) - 1):
        a, b = path[i], path[i + 1]
        dx, dy = b[0] - a[0], b[1] - a[1]
        L = math.hypot(dx, dy) or 1e-12
        t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (L * L)))
        d = math.dist(p, (a[0] + dx * t, a[1] + dy * t))
        if d < best:
            best, s_best = d, acc + t * L
        acc += L
    return s_best


def cut_runs(path, cuts, min_len=0.2):
    """`path` without the arc-length intervals in `cuts`: the pieces left, in order."""
    L, out, s = length(path), [], 0.0
    for a, b in sorted((max(0.0, a), min(L, b)) for a, b in cuts if b > a):
        if a - s > min_len:
            out.append(sub_path(path, s, a))
        s = max(s, b)
    if L - s > min_len:
        out.append(sub_path(path, s, L))
    return out


def clip_x(pts, x_lim, keep_below):
    """Clip a flat polygon (3D points) to x <= x_lim (keep_below) or x >= x_lim (Sutherland-Hodgman, one plane)."""
    f = (lambda q: x_lim - q[0]) if keep_below else (lambda q: q[0] - x_lim)
    out = []
    for i, cur in enumerate(pts):
        prev = pts[i - 1]
        fc, fp = f(cur), f(prev)
        if fc >= 0:
            if fp < 0:
                t = fp / (fp - fc)
                out.append(tuple(prev[j] + (cur[j] - prev[j]) * t for j in range(3)))
            out.append(cur)
        elif fp >= 0:
            t = fp / (fp - fc)
            out.append(tuple(prev[j] + (cur[j] - prev[j]) * t for j in range(3)))
    return out if len(out) >= 3 else []


def beam(g, p0, p1, w, m):
    """Square bar of width w from p0 to p1 (any direction)."""
    from mathutils import Vector
    a, b = Vector(p0), Vector(p1)
    d = b - a
    if d.length < 1e-6:
        return
    t = d.normalized()
    up = Vector((0, 0, 1)) if abs(t.z) < 0.9 else Vector((1, 0, 0))
    u = t.cross(up).normalized() * (w / 2)
    v = t.cross(u).normalized() * (w / 2)
    cs = (-u - v, u - v, u + v, -u + v)
    v0 = [g.bm.verts.new(a + c) for c in cs]
    v1 = [g.bm.verts.new(b + c) for c in cs]
    i = g.mi(m)
    for k in range(4):
        g.bm.faces.new([v0[k], v0[(k + 1) % 4], v1[(k + 1) % 4], v1[k]]).material_index = i
    g.bm.faces.new(v0[::-1]).material_index = i
    g.bm.faces.new(v1).material_index = i
    g.tris += 12


def cylinder(g, c, r, z0, z1, m, seg=24, cap_top=False):
    """Round column: sides (and an optional top), facing out."""
    ring = [(c[0] + r * math.cos(2 * math.pi * i / seg), c[1] + r * math.sin(2 * math.pi * i / seg)) for i in range(seg)]
    for i in range(seg):
        a, b = ring[i], ring[(i + 1) % seg]
        g.face([(*a, z0), (*b, z0), (*b, z1), (*a, z1)], m)
    if cap_top:
        g.face([(*q, z1) for q in ring], m)


def dome(g, c, r, h, z_rim, m_shade, m_lamp, seg=14, rings=4):
    """Dome lamp shade (open at the bottom, rim at z_rim) with a glowing disc in the rim."""
    pts = []
    for j in range(rings + 1):          # from the rim (j = 0) up to the top
        ph = (math.pi / 2) * j / rings
        rr = max(0.04, r * math.cos(ph))
        pts.append([(c[0] + rr * math.cos(2 * math.pi * i / seg), c[1] + rr * math.sin(2 * math.pi * i / seg),
                     z_rim + h * math.sin(ph)) for i in range(seg)])
    for j in range(rings):
        lo, hi = pts[j], pts[j + 1]
        for i in range(seg):
            g.face([lo[i], lo[(i + 1) % seg], hi[(i + 1) % seg], hi[i]], m_shade)
    g.face(pts[-1], m_shade)
    g.face([(q[0], q[1], z_rim + 0.01) for q in pts[0]][::-1], m_lamp)


def smooth_shade(ob):
    ob.data.polygons.foreach_set("use_smooth", [True] * len(ob.data.polygons))


def box_uv(ob, tile):
    """Box-projected UVs in world metres (one texture tile = `tile` m), for drawn textures on stone."""
    me = ob.data
    uvl = me.uv_layers.get("UVMap") or me.uv_layers.new(name="UVMap")
    wm = ob.matrix_world
    for poly in me.polygons:
        nx, ny, nz = (abs(c) for c in poly.normal)
        for li in poly.loop_indices:
            w = wm @ me.vertices[me.loops[li].vertex_index].co
            uv = (w.x, w.y) if nz >= max(nx, ny) else (w.y, w.z) if nx >= ny else (w.x, w.z)
            uvl.data[li].uv = (uv[0] / tile, uv[1] / tile)


def speckle_texture(name, base, dark, light, px=96, seed=7):
    """Speckled granite (one tile), drawn here: no photo is used. A few greys only, so the PNG stays small."""
    import random
    img = bpy.data.images.get(name)
    if img is None:
        img = bpy.data.images.new(name, px, px, alpha=False)
    rnd = random.Random(seed)
    srgb = lambda h: tuple(int(h.lstrip("#")[i:i + 2], 16) / 255 for i in (0, 2, 4))
    b, d, l = srgb(base), srgb(dark), srgb(light)
    mid = tuple((x + y) / 2 for x, y in zip(b, d))
    data = []
    for _ in range(px * px):
        r = rnd.random()
        c = d if r < 0.13 else mid if r < 0.3 else l if r > 0.93 else b
        data += [*c, 1.0]
    img.pixels = data
    img.file_format = "PNG"
    img.pack()
    return img


def textured(m, img):
    nt = m.node_tree
    tex = next((n for n in nt.nodes if n.type == "TEX_IMAGE"), None) or nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    nt.links.new(tex.outputs["Color"], nt.nodes.get("Principled BSDF").inputs["Base Color"])
    return m


def bevel(ob, width):
    md = ob.modifiers.new("Bevel", "BEVEL")
    md.width, md.segments, md.limit_method = width, 2, "ANGLE"
    md.angle_limit = math.radians(30)
    if hasattr(md, "harden_normals"):
        md.harden_normals = False


def divide(s0, s1, target):
    n = max(1, round((s1 - s0) / target))
    return [s0 + (s1 - s0) * i / n for i in range(n + 1)]


def chord(path, s0, s1):
    return frame(point_at(path, s0)[0], point_at(path, s1)[0])


def inside(pt, poly):
    x, y, c = pt[0], pt[1], False
    for i in range(len(poly)):
        (x1, y1), (x2, y2) = poly[i - 1], poly[i]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / ((y2 - y1) or 1e-12) + x1:
            c = not c
    return c


def runs_clear(path, poly, inward=0.0, step=0.2, min_len=0.3):
    """Parts of `path` not covered by `poly` (a point counts as covered when it lies `inward` m inside the path
    is inside poly). Used to stop podium elements where the tower comes down in front of them."""
    if not poly:
        return [path]
    L, res, s0, s = length(path), [], None, 0.0
    while True:
        p, t = point_at(path, min(s, L))
        q = (p[0] + t[1] * -inward, p[1] - t[0] * -inward)   # outward normal = (t.y, -t.x)
        clear = not inside(q, poly)
        if clear and s0 is None:
            s0 = s
        if not clear and s0 is not None:
            res.append((s0, s))
            s0 = None
        if s >= L:
            break
        s += step
    if s0 is not None:
        res.append((s0, L))
    return [sub_path(path, a, min(b, L)) for a, b in res if b - a > min_len]


def dist_to_path(p, path):
    best = 1e9
    for i in range(len(path) - 1):
        a, b = path[i], path[i + 1]
        dx, dy = b[0] - a[0], b[1] - a[1]
        t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / ((dx * dx + dy * dy) or 1e-12)))
        best = min(best, math.dist(p, (a[0] + dx * t, a[1] + dy * t)))
    return best


def faces_front(a, b, path, reach):
    """True when edge a-b lies along the curved front (near it AND roughly parallel): a shop/glass line, not an end wall."""
    m = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
    best, tan = 1e9, (1.0, 0.0)
    for i in range(len(path) - 1):
        p, q = path[i], path[i + 1]
        dx, dy = q[0] - p[0], q[1] - p[1]
        t = max(0.0, min(1.0, ((m[0] - p[0]) * dx + (m[1] - p[1]) * dy) / ((dx * dx + dy * dy) or 1e-12)))
        d = math.dist(m, (p[0] + dx * t, p[1] + dy * t))
        if d < best:
            best, tan = d, unit(dx, dy)
    e = unit(b[0] - a[0], b[1] - a[1])
    return best < reach and abs(e[0] * tan[0] + e[1] * tan[1]) > 0.7


def signed_area(poly):
    return sum(poly[i - 1][0] * poly[i][1] - poly[i][0] * poly[i - 1][1] for i in range(len(poly))) / 2


# ------------------------------------------------------------------ loop helpers (tower) ----------------------------
class Loop:
    """A closed outline walked anticlockwise from a start point; positions are metres along it (any s, wraps)."""

    def __init__(self, pts, start):
        if signed_area(pts) < 0:
            pts = pts[::-1]
        i0 = min(range(len(pts)), key=lambda i: math.dist(pts[i], start))
        self.p = pts[i0:] + pts[:i0]
        self.L = length(self.p + [self.p[0]])

    def path(self, s0, s1):
        """Open path from s0 to s1 (s1 > s0, may pass the start)."""
        ring = self.p + [self.p[0]]
        if s0 < 0:
            s0, s1 = s0 + self.L, s1 + self.L
        if s1 <= self.L:
            return sub_path(ring, s0, s1)
        return sub_path(ring, s0, self.L)[:-1] + sub_path(ring, 0, s1 - self.L)

    def edges(self):
        """[(s0, s1, outward normal)] for each straight edge of the outline."""
        out, s = [], 0.0
        for i in range(len(self.p)):
            a, b = self.p[i], self.p[(i + 1) % len(self.p)]
            L = math.dist(a, b)
            u = unit(b[0] - a[0], b[1] - a[1])
            out.append((s, s + L, (u[1], -u[0])))
            s += L
        return out


def runs(edges, pred):
    """Merge consecutive edges where pred(normal) is true into [s0, s1] runs."""
    out = []
    for s0, s1, n in edges:
        if pred(n):
            if out and abs(out[-1][1] - s0) < 1e-6:
                out[-1][1] = s1
            else:
                out.append([s0, s1])
    return out


# ------------------------------------------------------------------ the street stairs down to the underground ----------
class StreetStairs:
    """Where the sunken walk in front of the underground shops lies and where its stairs come down (spec
    `underground:`), shared with blender/underground_kit.py. Everything is measured along the street front's railing
    line R (metres from its left end); d = metres out from R. Along the street from the main door, both ways: every
    `stair_every` metres a landing, level with the pavement, that is also the bridge to the ground-floor shops, and a
    straight flight down along the building, towards the main door."""

    def __init__(self, S, layout, R, entrance=None):
        U = S.sub("underground")
        self.key = str(U("floor")) if U("floor") is not None else None
        self.floor = next((f for f in layout["floors"] if f["key"] == self.key), None)
        self.on = self.floor is not None
        if not self.on:
            return
        self.R, self.nR = R, miter_normals(R)
        self.d0, self.wide = 0.1, float(U("walk_width", 2.2))
        self.d1 = self.d0 + self.wide                         # the retaining wall's face on the street side
        self.cope = float(U("coping_width", 0.3))
        self.sw = float(U("stair_width", 1.5))
        self.ln = float(U("landing_length", 2.0))
        every = float(U("stair_every", 10.0))
        self.tread, rmax = float(U("tread", 0.28)), float(U("riser_max", 0.175))
        self.top = float(layout["slab_thickness_m"])
        self.bottom = float(self.floor["elevation_m"]) + self.top
        self.risers = int(math.ceil((self.top - self.bottom) / rmax - 1e-6))
        self.run = (self.risers - 1) * self.tread
        x0, x1 = float(U("from_x_m", R[0][0])), float(U("to_x_m", R[-1][0]))
        L = length(R)
        s_x = lambda x: next((s for s in (i * 0.05 for i in range(int(L / 0.05))) if point_at(R, s)[0][0] >= x and
                              point_at(R, s)[1][0] > 0.3), L)          # (the first piece of R goes round the corner)
        self.s0, self.s1 = s_x(x0), s_x(x1)
        # the lane of the stairs, along the retaining wall; positions on it differ a little from those on R (it is a curve)
        self.lane = offset(R, self.nR, self.d1 - self.sw / 2)
        on_lane = lambda s: s_on(self.lane, offset([point_at(R, s)[0]], [self._n(R, s)], self.d1 - self.sw / 2)[0])
        a0, a1 = on_lane(self.s0), on_lane(self.s1)
        e0, e1 = (on_lane(entrance[0]), on_lane(entrance[1])) if entrance else ((a0 + a1) / 2, (a0 + a1) / 2)
        gap = float(U("first_from_entrance", 1.0))
        self.entrance = (e0, e1) if entrance else None
        self.stairs = []                                       # landing l0..l1, flight f0 (top) -> f1 (foot), on the lane
        p = e1 + gap
        while p + self.run + self.ln <= a1:
            top = p + self.run
            self.stairs.append({"l0": top, "l1": top + self.ln, "f0": top, "f1": p, "dir": -1})
            p += every
        p = e0 - gap
        while p - self.run - self.ln >= a0:
            top = p - self.run
            self.stairs.append({"l0": top - self.ln, "l1": top, "f0": top, "f1": p, "dir": 1})
            p -= every
        self.stairs.sort(key=lambda s: s["l0"])

    @staticmethod
    def _n(path, s):
        t = point_at(path, s)[1]
        return t[1], -t[0]

    def at(self, s, d):
        """The place s along the lane, d metres out from the railing line (plan x, y)."""
        p, t = point_at(self.lane, s)
        k = d - (self.d1 - self.sw / 2)
        return p[0] + t[1] * k, p[1] - t[0] * k

    def on_R(self, s):
        """The same place as metres along the railing line."""
        return s_on(self.R, self.at(s, 0.0))

    def bridges(self):
        """Where the ground floor's railing and slab edge must be open (metres along R)."""
        return [(self.on_R(q["l0"]), self.on_R(q["l1"])) for q in self.stairs]


# ------------------------------------------------------------------ the kit ------------------------------------------
def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    ap = argparse.ArgumentParser()
    ap.add_argument("--blend", help="open this .blend first (pip bpy); with blender -b the open file is used")
    ap.add_argument("--layout", required=True)
    ap.add_argument("--spec", required=True)
    ap.add_argument("--out-blend")
    ap.add_argument("--report")
    args = ap.parse_args(argv)
    if args.blend:
        bpy.ops.wm.open_mainfile(filepath=args.blend)
    layout = json.load(open(args.layout, encoding="utf-8"))
    S = Spec(load_spec(args.spec))
    Spec.log.clear()

    # ---- clean: earlier kit output and the plain massing walls it replaces
    for ob in list(bpy.data.objects):
        if ob.get("facade_kit") or ob.name.startswith("SHELL_Facade"):
            bpy.data.objects.remove(ob, do_unlink=True)
    for c in list(bpy.data.collections):
        if c.name.startswith(KIT) or c.name == "REF_FACADE_GUIDES":
            bpy.data.collections.remove(c)
    root = bpy.data.collections.new(KIT)
    bpy.context.scene.collection.children.link(root)

    def coll(name):
        c = bpy.data.collections.new(f"{KIT}_{name}")
        root.children.link(c)
        return c
    C_TG, C_TA, C_SH, C_GA, C_RF, C_PW, C_EN = (coll(n) for n in ("Tower_Glass", "Tower_Aluminium", "Shopfronts",
                                                                  "Galleries", "Roof", "Podium_Walls", "Entrance"))
    bld = next(o for o in bpy.data.objects if o.name.startswith("BLD_"))
    flr = {o.get("floor_key"): o for o in bpy.data.objects if o.name.startswith("FLR_")}
    TAG = {"facade_kit": 1}
    SH = dict(TAG, kind="shell", clickable=False)

    ftf = float(S("floor_to_floor", layout["floor_to_floor_m"]))
    st = float(S("slab_thickness", layout["slab_thickness_m"]))
    elev = {f["key"]: float(f["elevation_m"]) for f in layout["floors"]}
    units_by_floor = {f["key"]: f["units"] for f in layout["floors"]}

    M = S.sub("materials")
    mat = {
        "cw": material("MAT_CW_GLASS", M("curtain_glass", "#2f8a8f"), 0.55, 0.06, 0.9),
        "spandrel": material("MAT_CW_SPANDREL", M("spandrel_glass", "#1f5c63"), 0.5, 0.1),
        "backing": material("MAT_CW_INTERIOR", "#0a1216", 0.0, 0.95),
        "glazed": material("MAT_GLAZED_GLASS", M("glazed_floor_glass", "#3a9a7a"), 0.5, 0.06, 0.85),
        "frame": material("MAT_ALU_FRAME", M("aluminium_frame", "#2b2f33"), 0.8, 0.35),
        "white": material("MAT_ALU_WHITE", M("aluminium_white", "#e8eaeb"), 0.35, 0.28),
        "edge": material("MAT_SLAB_EDGE", M("slab_edge", "#26292c"), 0.0, 0.9, specular=0.15),   # matt: stays near-black in sun
        "ceiling": material("MAT_GALLERY_CEILING", M("gallery_ceiling", "#e6e4df"), 0.0, 0.8),
        "downlight": material("MAT_DOWNLIGHT", "#fff6e0", 0.0, 0.5, emission=6.0),
        "rail_glass": material("MAT_RAILING_GLASS", "#a9c4c0", 0.0, 0.02, 0.16, double=True),
        "steel": material("MAT_STEEL", "#c4c9ce", 1.0, 0.22),
        "shop_glass": material("MAT_SHOP_GLASS", "#7f979b", 0.3, 0.03, 0.45),
        "fascia": material("MAT_SHOP_FASCIA", M("shop_fascia", "#2a2d31"), 0.3, 0.45),
        "interior": material("MAT_SHOP_INTERIOR", "#6e6656", 0.0, 0.85, emission=0.1),
        "sign": [material("MAT_SIGN_BLANK_LIGHT", "#f2efe8", 0.0, 0.5, emission=0.2),   # blank boards in the
                 material("MAT_SIGN_BLANK_BLUE", "#1d3f8a", 0.1, 0.45),                  # three colours the
                 material("MAT_SIGN_BLANK_RED", "#9b1f24", 0.1, 0.45)],                  # photos show most
        "soffit": material("MAT_SOFFIT_COPPER", M("soffit", "#9a5a35"), 0.65, 0.35),
        "inset": material("MAT_SOFFIT_INSET_LIGHT", "#ffffff", 0.0, 0.4, emission=3.0),
        "wall": material("MAT_WALL_RENDER", M("render_wall", "#d4d0c8"), 0.0, 0.85),
        "roof": material("MAT_SHELL_ROOF", "#5b5e63", 0.0, 0.9),
        # owner photos 2026-12-21: the tip block, the tower's right side, the fire stair, the green top floor
        "tip_frame": material("MAT_TIP_FRAME_WHITE", M("tip_frame", "#eef0f1"), 0.3, 0.3),
        "tip_band": material("MAT_TIP_SPANDREL", M("tip_spandrel", "#b9bec2"), 0.2, 0.5),
        "tip_glass": material("MAT_TIP_GLASS", M("tip_glass", "#5f8f8c"), 0.45, 0.06, 0.85),
        "clad": material("MAT_CLADDING_GREY", M("cladding_grey", "#c9cdd0"), 0.45, 0.35),
        "win_glass": material("MAT_WINDOW_GLASS", M("window_glass", "#22333a"), 0.5, 0.08),
        "crown_glass": material("MAT_CROWN_GLASS", M("crown_glass", "#4f9e86"), 0.5, 0.06, 0.85),
        "stair": material("MAT_FIRE_STAIR_STEEL", M("fire_stair", "#2d2a28"), 0.7, 0.45),
        # owner photos 2026-12-22: the main entrance
        "granite_black": material("MAT_GRANITE_BLACK", M("granite_black", "#16171a"), 0.0, 0.16),
        "granite_grey": material("MAT_GRANITE_GREY", M("granite_grey", "#8e8a84"), 0.0, 0.32),
        "granite_round": material("MAT_GRANITE_POLISHED", M("granite_column", "#77716b"), 0.0, 0.12),
        "soffit_white": material("MAT_SOFFIT_WHITE", M("soffit_white", "#f0f0ec"), 0.0, 0.6),
        "lamp_white": material("MAT_LAMP_WHITE", "#f3f2ee", 0.0, 0.3, emission=0.6),
    }

    # ======================================================== PODIUM ====================================================
    P = S.sub("podium")
    raw_front = [tuple(map(float, q)) for q in P("front_path")]
    guides = bpy.data.collections.new("REF_FACADE_GUIDES")      # editable Bezier guides of the curves (never exported)
    bpy.context.scene.collection.children.link(guides)

    # where the tower glass comes down over the podium top floor (photos 1 and 3), the podium's own glazed band
    # and roof edge stop: they would cut across the tower front otherwise
    T0 = S.sub("tower")
    t_from = T0("glass_from_floor", None)
    t_from = str(t_from) if t_from is not None else None
    segs_ = layout.get("shell_segments") or []
    t_cover = [tuple(q) for q in max(segs_, key=lambda x: x["z0"])["polygon"]] if (t_from and segs_) else None

    setback = float(P("shop_setback", 2.5))
    gset = float(P("glazed_setback", 1.5))
    SP = P.sub("shops")
    min_w, bay_max = float(SP("min_width", 1.8)), float(SP("bay_max", 1.6))
    door_w, door_h = float(SP("door_width", 1.8)), float(SP("door_height", 2.4))
    door_every = float(SP("door_every", 11.0))
    tr_z, top_z, fw = float(SP("transom", 2.6)), float(SP("glass_top", 3.05)), float(SP("frame_width", 0.06))
    sign_h, depth = float(SP("sign_height", 0.5)), float(SP("display_depth", 0.9))
    shop_floors = [str(k) for k in P("shop_floors", [])]
    CP = P.sub("columns")
    col_sp, col_sz = float(CP("spacing", 8.0)), float(CP("size", 0.45))
    levels = [str(x) for x in P("gallery_levels", [])]
    edge_h, edge_p = float(P("slab_edge_height", 0.65)), float(P("slab_edge_projection", 0.15))
    dl_sp = float(P("downlight_spacing", 3.0))
    roof_z = elev.get("4", 4 * ftf) + ftf
    roof_edge_h = float(P("roof_edge_height", 0.8))
    rh, post_sp = float(P("railing_height", 1.05)), float(P("railing_post_spacing", 1.6))
    railing_floors = [str(x) for x in P("railing_floors", [])]
    glazed_floors = [str(x) for x in P("glazed_floors", [])]

    # ---- main entrance (owner photos 2026-12-22): where the layout's alley meets the street front (rough_to_layout
    # `entrance:`), the ground-floor shop front gives way to a door; the look is spec `entrance:`
    E = S.sub("entrance")
    ent_floor = next((f for f in layout["floors"] if f.get("entrance")), None)
    ent_alley = {f["key"]: [tuple(q) for q in f["entrance"]["alley"]] for f in layout["floors"] if f.get("entrance")}
    under = {k for k, e in elev.items() if e < -0.01}            # floors below the street
    alley = [tuple(q) for q in ent_floor["entrance"]["alley"]] if ent_floor else None
    ent_key = ent_floor["key"] if ent_floor else None
    ax0 = ax1 = None
    if ent_floor:
        cx_, aw_ = float(ent_floor["entrance"]["centre_x_m"]), float(ent_floor["entrance"]["width_m"])
        ax0, ax1 = cx_ - aw_ / 2, cx_ + aw_ / 2
    ENT = "__entrance__"
    canopy_floors = [str(x) for x in (E.sub("canopy")("floors", ["1"]) or [])] if alley else []
    if alley:
        stone_img = speckle_texture("TEX_GRANITE_GREY", M("granite_grey", "#8e8a84"), "#5d5a56", "#c9c5be")
        textured(mat["granite_grey"], stone_img)
        textured(mat["granite_round"], speckle_texture("TEX_GRANITE_POLISHED", M("granite_column", "#77716b"),
                                                       "#3f3b38", "#b3aca4", seed=11))

    def build_entrance(R, nR, Sh, span, well=None):
        """The main door (photo 1 of 2026-12-22): black granite steps up from the street with glass handrails on
        steel posts, a glass front set back behind grey granite piers with a double glass door in the middle, a round
        polished granite column at its right corner, and a teal glass box over it whose white soffit carries a white
        dome lamp. Returns where the gallery railings and slab edges must stop (arc lengths on R, per floor)."""
        es0, es1 = span
        r0, r1 = sorted((s_on(R, point_at(Sh, es0)[0]), s_on(R, point_at(Sh, es1)[0])))
        recess, n_steps = float(E("recess", 1.5)), max(1, int(E("steps", 3)))
        tread, ov = float(E("step_tread", 0.5)), float(E("step_overhang", 1.0))
        dw, dh = float(E("door_width", 2.4)), float(E("door_height", 2.6))
        pier_w, col_r = float(E("pier_width", 0.9)), float(E("column_diameter", 0.6)) / 2
        CN = E.sub("canopy")
        proj, cpw = float(CN("projection", 0.6)), float(CN("panel_width", 1.5))
        lamp_r = float(E("lamp_diameter", 0.5)) / 2
        z1 = elev.get("1", ftf)
        z_s = z1 + st - edge_h                     # soffit: level with the bottom of the floor-1 gallery edge band
        sh_d = -setback + 0.15                     # shop glass line, measured from R (outward +)
        land = st + 0.06                           # top of the granite landing in front of the door
        st_g, fr_g, gl_g, lp_g, col_g = Geo(), Geo(), Geo(), Geo(), Geo()
        # -- granite landing (porch + walk in front of the door) and the steps down to the street
        Rw = sub_path(R, r0 - ov, r1 + ov)
        nRw = miter_normals(Rw)
        st_g.solid(Rw, nRw, sh_d, 0.1, 0.0, land, mat["granite_black"])
        Rp_ = sub_path(R, r0, r1)
        st_g.solid(Rp_, miter_normals(Rp_), sh_d - recess, sh_d + 0.02, 0.0, land, mat["granite_black"])
        if well:   # the granite landing goes on across the sunken walk of the underground shops, as a bridge
            st_g.solid(Rw, nRw, 0.1, well.d1 + well.cope, land - 0.26, land, mat["granite_black"])
        else:
            for i in range(1, n_steps):
                st_g.solid(Rw, nRw, 0.1 + (i - 1) * tread, 0.1 + i * tread, 0.0, land * (n_steps - i) / n_steps,
                           mat["granite_black"])
        d_bot = well.d1 + well.cope if well else 0.1 + (n_steps - 1) * tread
        # -- glass handrails on steel posts down both sides of the steps (level along the bridge)
        for s_side in (r0 - ov + 0.12, r1 + ov - 0.12):
            p, t = point_at(R, s_side)
            N = (t[1], -t[0])
            P = lambda d, z: (p[0] + N[0] * d, p[1] + N[1] * d, z)
            za, zb = land, land if well else 0.0
            da, db = -0.18, max(0.3, d_bot - 0.12)
            for d_, z_ in ((da, za), (db, zb)) + ((((da + db) / 2, za),) if well else ()):
                fr_g.box((p[0] + N[0] * d_, p[1] + N[1] * d_), N, (-t[0], -t[1]), -0.03, 0.03, -0.03, 0.03, z_, z_ + rh, mat["steel"])
            gl_g.face([P(da, za + 0.1), P(db, zb + 0.1), P(db, zb + rh - 0.08), P(da, za + rh - 0.08)], mat["rail_glass"])
            beam(fr_g, P(da, za + rh), P(db, zb + rh), 0.06, mat["steel"])
        # -- the glass front, set back behind the piers, with a double door in the middle
        Shs = sub_path(Sh, es0, es1)
        Rec = offset(Shs, miter_normals(Shs), -recess)
        LRec = length(Rec)
        c0, c1 = LRec / 2 - dw / 2, LRec / 2 + dw / 2
        cuts = sorted(set([round(c, 4) for c in divide(pier_w / 2, c0, 1.6) + divide(c1, LRec - pier_w / 2, 1.6)]))
        for i in range(len(cuts) - 1):
            a, b = cuts[i], cuts[i + 1]
            O, U, N, L = chord(Rec, a, b)
            fr_g.box(O, U, N, 0, 0.07, -0.05, 0.05, st, z_s, mat["frame"])                       # mullion
            for zz0, zz1 in ((st, st + 0.1), (st + dh, st + dh + 0.08), (z_s - 0.08, z_s)):    # rails
                fr_g.box(O, U, N, 0.07, L, -0.04, 0.04, zz0, zz1, mat["frame"])
            gl_g.quad(O, U, N, 0.07, L, 0.0, st + dh + 0.08, z_s - 0.08, mat["shop_glass"])       # glass over the door line
            if abs(a - c0) < 1e-3:                                                                 # the double door
                for l0, l1 in ((0.07, L / 2), (L / 2, L)):
                    for u0, u1, zz0, zz1 in ((l0, l0 + 0.07, st, st + dh), (l1 - 0.07, l1, st, st + dh),
                                             (l0, l1, st + 0.1, st + 0.22), (l0, l1, st + dh - 0.08, st + dh)):
                        fr_g.box(O, U, N, u0, u1, -0.07, -0.01, zz0, zz1, mat["frame"])
                    gl_g.quad(O, U, N, l0 + 0.07, l1 - 0.07, -0.04, st + 0.22, st + dh - 0.08, mat["shop_glass"])
                for hu in (L / 2 - 0.16, L / 2 + 0.12):                                            # pull handles
                    fr_g.box(O, U, N, hu, hu + 0.04, 0.0, 0.07, st + 0.9, st + 1.6, mat["steel"])
            else:
                gl_g.quad(O, U, N, 0.07, L, 0.0, st + 0.1, st + dh, mat["shop_glass"])
        O, U, N, L = chord(Rec, cuts[-2], cuts[-1])
        fr_g.box(O, U, N, L - 0.07, L, -0.05, 0.05, st, z_s, mat["frame"])
        # -- grey granite piers each side of the glass, as deep as the recess (they make its side walls)
        for es in (es0, es1):
            p, t = point_at(Sh, es)
            col_g.box(p, t, (t[1], -t[0]), -pier_w / 2, pier_w / 2, -recess - 0.1, 0.3, st, z_s, mat["granite_grey"])
        # -- round polished granite column at the right corner, in the gallery just inside the railing line
        p, t = point_at(R, r1 + pier_w / 2 + col_r + 0.25)
        N = (t[1], -t[0])
        cyl = Geo()
        cylinder(cyl, (p[0] - N[0] * (col_r + 0.3), p[1] - N[1] * (col_r + 0.3)), col_r, st, z1, mat["granite_round"])
        # -- white soffit over the porch and under the glass box, with the dome lamp in front of the door
        Rc = sub_path(R, r0 - pier_w / 2, r1 + pier_w / 2)
        nRc = miter_normals(Rc)
        fr_g.strip_h(Rc, nRc, sh_d - recess, proj, z_s, mat["soffit_white"], up=False)
        if len(ent_alley) > 1:                     # the hall is two floors high: inside, the porch's roof is a white ledge
            fr_g.solid(Shs, miter_normals(Shs), -recess, 0.0, z_s + 0.01, z1 + st, mat["soffit_white"])
        pm, tm = point_at(Sh, (es0 + es1) / 2)
        Nm = (tm[1], -tm[0])
        lc = (pm[0] - Nm[0] * recess * 0.45, pm[1] - Nm[1] * recess * 0.45)
        z_lamp = z_s - 0.85
        beam(lp_g, (*lc, z_s), (*lc, z_lamp + lamp_r * 0.9), 0.025, mat["steel"])
        dome(lp_g, lc, lamp_r, lamp_r * 0.9, z_lamp, mat["lamp_white"], mat["downlight"])
        # -- the glass box over the door (floor 1): teal glass in dark frames, out past the railing line
        cb_g, cg_g = Geo(), Geo()
        for k in canopy_floors:
            if k not in elev:
                continue
            nxt = [e for e in sorted(elev.values()) if e > elev[k] + 0.1]
            zb, zt = z_s if k == "1" else elev[k] + st - edge_h, (nxt[0] if nxt else elev[k] + ftf) + st - edge_h
            Rf = offset(Rc, nRc, proj)
            LRf = length(Rf)
            zrow = [zb, zb + 0.9, zt]
            for c_ in divide(0.0, LRf, cpw)[:-1]:
                O, U, N, L = chord(Rf, c_, c_ + LRf / max(1, round(LRf / cpw)))
                cb_g.box(O, U, N, -0.04, 0.04, -0.06, 0.04, zb, zt, mat["frame"])
                for zz in zrow:
                    cb_g.box(O, U, N, 0.04, L, -0.05, 0.03, zz - 0.04, zz + 0.04, mat["frame"])
                cg_g.quad(O, U, N, 0.04, L, 0.0, zb + 0.04, zt - 0.04, mat["cw"])
            O, U, N, L = chord(Rf, LRf - 0.1, LRf)
            cb_g.box(O, U, N, L - 0.04, L + 0.04, -0.06, 0.04, zb, zt, mat["frame"])
            for i_end, s_end in ((0, 0.0), (1, length(Rc))):         # the two side faces of the box
                p, t = point_at(Rc, s_end)
                N = (t[1], -t[0])
                a_ = (p[0] - N[0] * 0.05, p[1] - N[1] * 0.05)
                b_ = (p[0] + N[0] * proj, p[1] + N[1] * proj)
                O, U, Nn, L = frame(a_, b_) if i_end == 0 else frame(b_, a_)
                cg_g.quad(O, U, Nn, 0.0, L, 0.0, zb + 0.04, zt - 0.04, mat["cw"])
                for zz in zrow:
                    cb_g.box(O, U, Nn, 0.0, L, -0.04, 0.04, zz - 0.04, zz + 0.04, mat["frame"])
            cb_g.strip_h(Rc, nRc, 0.15, proj, zt, mat["white"])     # flat white top, past the floor-2 edge band
        st_g.build("SHELL_Entrance_Steps", bld, C_EN, SH)
        ob = col_g.build("SHELL_Entrance_Piers", bld, C_EN, SH)
        box_uv(ob, 0.8)
        ob = cyl.build("SHELL_Entrance_Column", bld, C_EN, SH, weld=True)
        smooth_shade(ob)
        box_uv(ob, 0.8)
        fr_g.build("SHELL_Entrance_Frames", bld, C_EN, SH)
        gl_g.build("SHELL_Entrance_Glass", bld, C_EN, SH)
        ob = lp_g.build("SHELL_Entrance_Lamp", bld, C_EN, SH, weld=True)
        smooth_shade(ob)
        if cg_g.tris:
            cb_g.build("SHELL_Entrance_CanopyFrames", bld, C_EN, SH)
            cg_g.build("SHELL_Entrance_CanopyGlass", bld, C_EN, SH)
        else:
            cb_g.bm.free()
            cg_g.bm.free()
        cut = {ent_key: [(r0 - ov, r1 + ov)]}
        for k in canopy_floors:
            cut[k] = [(r0 - pier_w / 2 - 0.05, r1 + pier_w / 2 + 0.05)]
        return cut, (es0, es1)

    def shop_bay(g, O, U, N, L, end0, end1, last, door, z_t):
        """One bay of a shop front between two frame posts: glass, transom and, when `door`, a double glass door with
        steel pull handles (the web finds the doors by their handles). Heights are above the floor's own zero."""
        g.box(O, U, N, 0, end0, -0.05, 0.05, st, z_t, mat["frame"])
        if last:
            g.box(O, U, N, L - end1, L, -0.05, 0.05, st, z_t, mat["frame"])
        tr = min(tr_z, z_t - 0.3)
        for z0, z1 in ((st, st + 0.08), (tr, tr + fw), (z_t - fw, z_t)):
            g.box(O, U, N, end0, L - (end1 if last else 0), -0.04, 0.04, z0, z1, mat["frame"])
        g.quad(O, U, N, end0, L - end1, 0.0, tr + fw, z_t - fw, mat["shop_glass"])      # clerestory
        if not (door and L > 1.2):
            g.quad(O, U, N, end0, L - end1, 0.0, st + 0.08, tr, mat["shop_glass"])
            return
        dw = min(door_w, L - 0.3)
        c0, c1 = (L - dw) / 2, (L + dw) / 2
        if c0 > end0 + 0.05:
            g.quad(O, U, N, end0, c0, 0.0, st + 0.08, tr, mat["shop_glass"])
            g.quad(O, U, N, c1, L - end1, 0.0, st + 0.08, tr, mat["shop_glass"])
        dz = min(tr, st + door_h)
        for l0, l1 in ((c0, (c0 + c1) / 2), ((c0 + c1) / 2, c1)):     # two door leaves
            for u0, u1, z0, z1 in ((l0, l0 + 0.07, st, dz), (l1 - 0.07, l1, st, dz),
                                   (l0, l1, st, st + 0.15), (l0, l1, dz - 0.08, dz)):
                g.box(O, U, N, u0, u1, -0.08, -0.02, z0, z1, mat["frame"])
            g.quad(O, U, N, l0 + 0.07, l1 - 0.07, -0.05, st + 0.15, dz - 0.08, mat["shop_glass"])
        cm = (c0 + c1) / 2
        for hu in (cm - 0.16, cm + 0.13):                                    # pull handles
            g.box(O, U, N, hu, hu + 0.03, -0.02, 0.04, st + 0.85, st + 1.45, mat["steel"])
        g.hquad(O, U, N, c0, c1, -0.45, -0.08, st + 0.005, mat["interior"])  # entrance floor

    def unit_spans(line, polys):
        """Which unit stands behind each stretch of a glass line: [[s0, s1, unit or None], ...], slivers joined."""
        spans, s, L_ = [], 0.0, length(line)
        while s < L_:
            p, t = point_at(line, s)
            hit = None
            for dd in (0.5, 1.0, 2.0):
                q = (p[0] - t[1] * dd, p[1] + t[0] * dd)
                hit = next((n for n, poly in polys if inside(q, poly)), None)
                if hit:
                    break
            if spans and spans[-1][2] == hit:
                spans[-1][1] = min(L_, s + 0.25)
            else:
                spans.append([s, min(L_, s + 0.25), hit])
            s += 0.25
        merged = []
        for sp_ in spans:
            if merged and (sp_[1] - sp_[0] < min_w or sp_[2] is None and merged[-1][2] is None):
                merged[-1][1] = sp_[1]
            elif merged and merged[-1][1] - merged[-1][0] < min_w:
                merged[-1][1], merged[-1][2] = sp_[1], sp_[2] or merged[-1][2]
            else:
                merged.append(list(sp_))
        return merged

    def gallery_face(raw, smooth, side):
        """One gallery face: shop fronts behind open galleries, white columns, gallery slabs with dark edges and
        downlit ceilings, glass railings, the green glazed top floor and the white roof edge (photos 1-3).
        side "front" = the street front; "back" = the back when it mirrors the front (owner, 2026-12-21).
        `raw` runs with the building on its LEFT (front: left to right as seen from the street; back: right to left)."""
        sfx, tag = ("", "") if side == "front" else ("_Back", "_BACK")
        R = smooth_path(raw, 0.5) if smooth else raw                   # railing line (outline)
        nR = miter_normals(R)
        name = "GUIDE_Podium" + side.capitalize()
        cu = bpy.data.curves.new(name, "CURVE")
        cu.dimensions = "3D"
        sp = cu.splines.new("BEZIER")
        ctl = bezier_controls(raw)
        sp.bezier_points.add(len(ctl) - 1)
        for bp, (p, hl, hr) in zip(sp.bezier_points, ctl):
            bp.co, bp.handle_left, bp.handle_right = (*p, 0), (*hl, 0), (*hr, 0)
            bp.handle_left_type = bp.handle_right_type = "FREE"
        guides.objects.link(bpy.data.objects.new(name, cu))

        Sh = offset(R, nR, -setback + 0.15)      # shop glass line = outer face of the floor (shell is +0.15)
        Gl = offset(R, nR, -gset + 0.15)
        LSh = length(Sh)

        # ---- shop fronts (one object per unit behind the gallery)
        shop_count = 0
        ent_span = None
        for k in shop_floors:
            if k not in flr:
                continue
            if k in under and side != "front":
                continue                                  # nothing behind the building down there
            polys = [(u["number"], u["polygon"]) for u in units_by_floor.get(k, [])]
            use_of = {u["number"]: u.get("use") for u in units_by_floor.get(k, [])}
            if k in ent_alley:
                polys.append((ENT, ent_alley[k]))
            merged = unit_spans(Sh, polys)
            nshop = 0
            e_here = next(((a, b) for a, b, un in merged if un == ENT), None)
            for s0, s1, un in merged:
                if un == ENT:
                    if side == "front" and k == ent_key:
                        ent_span = (s0, s1)               # the main door: build_entrance()
                    else:
                        hall_glass(Sh, s0, s1, k, side)   # the hall's window upstairs, its glass at the back
                    continue
                if k in under and un is None:             # no shop here: the stores' wall with a roller door
                    store_wall(Sh, s0, s1, k)
                    continue
                # the shops each side of the entrance alley: their display rooms stop at the alley wall
                clip = None
                if e_here and abs(s1 - e_here[0]) < 0.3:
                    clip = (ax0 - 0.05, True)
                elif e_here and abs(s0 - e_here[1]) < 0.3:
                    clip = (ax1 + 0.05, False)
                nshop += 1
                name = f"SHOP_{ORD.get(k, k.upper())}{tag}_{nshop:02d}"
                g, sg = Geo(), Geo()
                bays = divide(s0, s1, bay_max)
                nb = len(bays) - 1
                var = nshop % 3
                n_door = max(1, round((s1 - s0) / door_every)) if un else 0
                door_bays = {int((j + 0.5) * nb / n_door) for j in range(n_door)} if n_door > 1 else \
                    {{0: nb // 2, 1: min(1, nb - 1), 2: max(0, nb - 2)}[var]} if un else set()
                for bi in range(nb):
                    O, U, N, L = chord(Sh, bays[bi], bays[bi + 1])
                    end0, end1 = (0.1 if bi == 0 else fw / 2), (0.1 if bi == nb - 1 else fw / 2)
                    shop_bay(g, O, U, N, L, end0, end1, bi == nb - 1, bi in door_bays, top_z)
                    g.box(O, U, N, 0, L, -0.06, 0.02, top_z, ftf, mat["fascia"])               # bulkhead to the ceiling
                    # shallow lit display behind the glass
                    if clip:
                        Pq = lambda u, n, z: (O[0] + U[0] * u + N[0] * n, O[1] + U[1] * u + N[1] * n, z)
                        for pts in ([Pq(0, -depth, st + 0.01), Pq(0, -0.06, st + 0.01), Pq(L, -0.06, st + 0.01), Pq(L, -depth, st + 0.01)],
                                    [Pq(0, -depth, st), Pq(L, -depth, st), Pq(L, -depth, top_z), Pq(0, -depth, top_z)],
                                    [Pq(L, -depth, top_z - 0.01), Pq(L, -0.06, top_z - 0.01), Pq(0, -0.06, top_z - 0.01), Pq(0, -depth, top_z - 0.01)]):
                            cp = clip_x(pts, *clip)
                            if cp:
                                g.face(cp, mat["interior"])
                    else:
                        g.hquad(O, U, N, 0, L, -depth, -0.06, st + 0.01, mat["interior"])
                        g.quad(O, U, N, 0, L, -depth, st, top_z, mat["interior"])
                        g.hquad(O, U, N, 0, L, -depth, -0.06, top_z - 0.01, mat["interior"], up=False)
                # the sign: one blank board, a different width/place per shop (as on the photos)
                if un:
                    big = use_of.get(un)                 # the big shops: one long board over the whole front
                    frac = 0.94 if big else (0.55, 0.8, 0.4)[var]
                    shift = 0.0 if big else (0.0, -0.1, 0.18)[var] * (s1 - s0)
                    m0 = (s0 + s1) / 2 + shift - frac * (s1 - s0) / 2
                    m1 = m0 + frac * (s1 - s0)
                    m0, m1 = max(s0 + 0.15, m0), min(s1 - 0.15, m1)
                    for c0, c1 in zip(divide(m0, m1, bay_max)[:-1], divide(m0, m1, bay_max)[1:]):
                        O, U, N, L = chord(Sh, c0, c1)
                        sz0 = top_z + (ftf - top_z - sign_h) / 2
                        sg.box(O, U, N, 0, L, 0.02, 0.08, sz0, sz0 + sign_h, mat["sign"][SIGN_OF.get(big, (nshop + len(k)) % 3)])
                if depth > 1.2:      # shop room side walls (only when the interior is deep)
                    for s_ in (s0, s1):
                        if e_here and min(abs(s_ - e_here[0]), abs(s_ - e_here[1])) < 0.3:
                            continue     # the alley side: the interior kit puts glass shop fronts there
                        p_, t_ = point_at(Sh, s_)
                        g.box(p_, t_, (t_[1], -t_[0]), -0.05, 0.05, -depth + 0.02, -0.1, st, top_z, mat["interior"])
                props = dict(TAG, kind="shopfront", floor_key=k, shop_id=name, unit_number=str(un or ""),
                             clickable=bool(un), face=side)
                ob = g.build(name, flr[k], C_SH, props)
                if sg.tris:
                    sg.build("SIGN_" + name, ob, C_SH, dict(TAG, kind="sign", clickable=False))
                else:
                    sg.bm.free()
                shop_count += 1

        cut_r, well = {}, None
        if side == "front":
            a_, b_ = ((s_on(R, point_at(Sh, s_)[0]) + o_ for s_, o_ in zip(ent_span, (-1, 1))) if ent_span else (None, None))
            ov_ = float(E("step_overhang", 1.0)) - 1 if ent_span else 0
            well = StreetStairs(S, layout, R, (a_ - ov_, b_ + ov_) if ent_span else None)
            well = well if well.on else None
        if ent_span:
            cut_r, ent_span = build_entrance(R, nR, Sh, ent_span, well)
        if well:
            cut_r["ground"] = cut_r.get("ground", []) + well.bridges()

        # ---- white columns in the galleries (between shops)
        g = Geo()
        top_col = elev.get("4", 4 * ftf)
        red = [(k, a, b) for k in shop_floors if k in flr for a, b, un in unit_spans(Sh, [(u["number"], u["polygon"]) for u in units_by_floor.get(k, [])
                                                                                          if u.get("use") == "fastfood"]) if un]
        for s in divide(col_sp / 2, LSh - col_sp / 2, col_sp):
            if ent_span and ent_span[0] - 1.2 < s < ent_span[1] + 1.2:
                continue      # not in front of the main door
            p, t = point_at(Sh, s)
            N = (t[1], -t[0])
            down = well and well.s0 < s_on(R, p) < well.s1        # they stand on the underground's floor there
            g.box(p, t, N, -col_sz / 2, col_sz / 2, 0.25, 0.25 + col_sz, elev[well.key] if down else 0.0, top_col, mat["white"])
            for k in {k for k, a, b in red if a < s < b}:
                g.box(p, t, N, -col_sz / 2 - 0.03, col_sz / 2 + 0.03, 0.22, 0.28 + col_sz, elev[k] + st, elev[k] + ftf - 0.02, mat["sign"][2])
        g.build("SHELL_Gallery_Columns" + sfx, bld, C_GA, SH)

        # ---- gallery slabs, dark slab edges, white ceilings with downlights, glass railings
        ga, rl = Geo(), Geo()
        d_in = -setback + 0.05
        for k in ["ground"] + levels:
            if k not in elev:
                continue
            z = elev[k]
            ga.solid(R, nR, d_in, -0.05, z, z + st, mat["ceiling"])          # gallery floor (light paving) / ceiling below
            if k == "ground":
                for Re in cut_runs(R, cut_r.get(k, [])):      # (the steps to the main door stand in front)
                    ga.solid(Re, miter_normals(Re), -0.05, 0.1, 0.0, st, mat["edge"])
                if well:   # lights over the sunken walk, in the underside of this gallery
                    mid = offset(R, nR, -setback / 2)
                    for s in divide(well.s0 + dl_sp / 2, well.s1 - dl_sp / 2, dl_sp):
                        p, t = point_at(mid, s_on(mid, point_at(R, s)[0]))
                        ga.hquad(p, t, (t[1], -t[0]), -0.15, 0.15, -0.15, 0.15, -0.01, mat["downlight"], up=False)
                continue
            for Re in cut_runs(R, cut_r.get(k, [])):      # (stops where the glass box over the door is)
                ga.solid(Re, miter_normals(Re), -0.05, edge_p, z + st - edge_h, z + st, mat["edge"])
            mid = offset(R, nR, -setback / 2)
            for s in divide(dl_sp / 2, length(mid) - dl_sp / 2, dl_sp):
                p, t = point_at(mid, s)
                ga.hquad(p, t, (t[1], -t[0]), -0.15, 0.15, -0.15, 0.15, z - 0.01, mat["downlight"], up=False)
        if levels:   # roof over the glazed floor: runs out to the railing line, white edge
            ga.solid(R, nR, -gset + 0.05, -0.05, roof_z, roof_z + st, mat["ceiling"])
            for Rp in runs_clear(R, t_cover, inward=1.0):
                ga.solid(Rp, miter_normals(Rp), -0.05, 0.15, roof_z + st - roof_edge_h, roof_z + st + 0.25, mat["white"])
        ga.build("SHELL_Gallery_Slabs" + sfx, bld, C_GA, SH)

        Rr = offset(R, nR, -0.18)
        nRr = miter_normals(Rr)
        for k in railing_floors:
            if k not in elev:
                continue
            z0 = elev[k] + st
            # open where the steps come up to the main door, and behind the glass box over it
            cuts_rr = [(s_on(Rr, point_at(R, a)[0]), s_on(Rr, point_at(R, b)[0])) for a, b in cut_r.get(k, [])]
            for Rp in cut_runs(Rr, cuts_rr, min_len=0.6):
                nRp = miter_normals(Rp)
                posts = divide(0.0, length(Rp), post_sp)
                for i in range(len(posts) - 1):
                    O, U, N, L = chord(Rp, posts[i], posts[i + 1])
                    rl.box(O, U, N, 0, 0.05, -0.03, 0.03, z0, z0 + rh, mat["steel"])
                    rl.quad(O, U, N, 0.06, L - 0.01, 0.0, z0 + 0.1, z0 + rh - 0.08, mat["rail_glass"])
                O, U, N, L = chord(Rp, posts[-2], posts[-1])
                rl.box(O, U, N, L - 0.05, L, -0.03, 0.03, z0, z0 + rh, mat["steel"])
                rl.solid(Rp, nRp, -0.035, 0.035, z0 + rh - 0.05, z0 + rh, mat["steel"])    # handrail
                rl.solid(Rp, nRp, -0.04, 0.04, z0, z0 + 0.1, mat["frame"])                 # base shoe
        rl.build("SHELL_Gallery_Railings" + sfx, bld, C_GA, SH)

        # ---- glazed top podium floor: green curtain wall
        g = Geo()
        for k in glazed_floors:
            if k not in elev:
                continue
            z0, z1 = elev[k] + st, elev[k] + ftf
            zm = (z0 + z1) / 2
            for Gp in runs_clear(Gl, t_cover):
                cuts = divide(0.0, length(Gp), 1.2)
                for i in range(len(cuts) - 1):
                    O, U, N, L = chord(Gp, cuts[i], cuts[i + 1])
                    g.box(O, U, N, -0.03, 0.03, -0.04, 0.08, z0, z1, mat["frame"])
                    for zz in (z0, zm, z1 - 0.06):
                        g.box(O, U, N, 0.03, L - 0.03, -0.03, 0.05, zz, zz + 0.06, mat["frame"])
                    g.quad(O, U, N, 0.03, L - 0.03, 0.0, z0 + 0.06, zm, mat["glazed"])
                    g.quad(O, U, N, 0.03, L - 0.03, 0.0, zm + 0.06, z1 - 0.06, mat["glazed"])
        g.build("SHELL_Podium_GlazedFloor" + sfx, bld, C_TG, SH)
        return R, shop_count

    def hall_glass(Sh, s0, s1, k, side):
        """The entrance hall's own glass: its window over the main door (upstairs), and at the back a glass front with a
        double door on the ground floor. SHELL_Entrance_Glass* opens for someone who walks (web/src/three/walkmap.ts)."""
        z0, fr_g, gl_g = elev[k], Geo(), Geo()
        cuts = divide(s0, s1, bay_max)
        nb = len(cuts) - 1
        door = nb // 2 if k == ent_key else -1
        z_t = z0 + ftf - 0.02
        for i in range(nb):
            O, U, N, L = chord(Sh, cuts[i], cuts[i + 1])
            fr_g.box(O, U, N, 0, 0.07, -0.05, 0.05, z0 + st, z_t, mat["frame"])
            for za, zb in ((z0 + st, z0 + st + 0.1), (z0 + tr_z, z0 + tr_z + fw), (z_t - 0.08, z_t)):
                fr_g.box(O, U, N, 0.07, L, -0.04, 0.04, za, zb, mat["frame"])
            gl_g.quad(O, U, N, 0.07, L, 0.0, z0 + tr_z + fw, z_t - 0.08, mat["shop_glass"])
            gl_g.quad(O, U, N, 0.07, L, 0.0, z0 + st + 0.1, z0 + tr_z, mat["shop_glass"])
            if i == door:
                for l0, l1 in ((0.07, L / 2), (L / 2, L)):
                    for u0, u1, za, zb in ((l0, l0 + 0.06, st, tr_z), (l1 - 0.06, l1, st, tr_z), (l0, l1, st + 0.1, st + 0.2)):
                        fr_g.box(O, U, N, u0, u1, -0.07, -0.01, z0 + za, z0 + zb, mat["frame"])
                for hu in (L / 2 - 0.15, L / 2 + 0.11):
                    fr_g.box(O, U, N, hu, hu + 0.04, 0.0, 0.07, z0 + st + 0.9, z0 + st + 1.5, mat["steel"])
        O, U, N, L = chord(Sh, cuts[-2], cuts[-1])
        fr_g.box(O, U, N, L - 0.07, L, -0.05, 0.05, z0 + st, z_t, mat["frame"])
        name = ("Back" if side == "back" else "Hall") + ORD.get(k, k.upper()).capitalize()
        fr_g.build("SHELL_Entrance_Frames" + name, bld, C_EN, SH)
        gl_g.build("SHELL_Entrance_Glass" + name, bld, C_EN, SH)

    def store_wall(Sh, s0, s1, k):
        """The underground's front where there is no shop: a plain wall with a grey roller door into the stores."""
        z0, path = elev[k], sub_path(Sh, s0, s1)
        g = Geo()
        g.solid(path, miter_normals(path), -0.2, 0.0, z0 + st, 0.0, mat["wall"])
        if s1 - s0 > 4.5:
            O, U, N, L = chord(Sh, (s0 + s1) / 2 - 1.6, (s0 + s1) / 2 + 1.6)
            g.box(O, U, N, 0.0, L, 0.0, 0.08, z0 + st, z0 + st + 2.75, mat["frame"])
            n = 22
            for i in range(n):
                g.box(O, U, N, 0.12, L - 0.12, 0.08, 0.1 + 0.02 * (i % 2), z0 + st + 0.04 + i * 2.6 / n, z0 + st + 0.04 + (i + 0.92) * 2.6 / n, mat["clad"])
        g.build(f"SHELL_Basement_StoreWall_{round(s0)}", bld, C_PW, SH)

    faces = []
    R, shop_count = gallery_face(raw_front, P("front_smooth", True), "front")
    faces.append(R)
    raw_back = P("back_path", None)
    if raw_back:    # the back mirrors the front (owner, 2026-12-21): the same galleries along the back wall
        Rb, n_back = gallery_face([tuple(map(float, q)) for q in raw_back], P("back_smooth", True), "back")
        faces.append(Rb)
        shop_count += n_back

    # ---- the tip (owner photos 2026-12-21): the block at the right end has FLAT walls and no gallery. Big windows
    # in white frames with grey bands at the floor lines, shop glass and sign bands below, a balcony with a glass
    # railing on the top floor and a flat white roof canopy on thin posts. Follows the map's straight pieces.
    TP = S.sub("tip")
    raw_tip = TP("path", None)
    if raw_tip:
        Rt = [tuple(map(float, q)) for q in raw_tip]
        faces.append(Rt)
        nRt = miter_normals(Rt)
        wall, bal_set = float(TP("wall_setback", 0.3)), float(TP("balcony_setback", 1.5))
        bal_floors = [str(x) for x in TP("balcony_floors", ["4"])]
        tshop = [str(x) for x in TP("shop_floors", ["ground"])]
        sign_fl = [str(x) for x in TP("sign_band_floors", ["ground"])]
        msp, mwid, mdep = float(TP("mullion_spacing", 1.5)), float(TP("mullion_width", 0.12)), float(TP("mullion_depth", 0.15))
        band_h, sill = float(TP("spandrel_height", 0.9)), float(TP("sill_height", 0.9))
        c_proj, post_gap = float(TP("canopy_projection", 0.9)), float(TP("canopy_post_spacing", 6.0))
        n_tdoor, sh_band = int(TP("shop_doors", 2)), float(TP("shop_sign_band", 0.6))
        g, gw, gi, sg = Geo(), Geo(), Geo(), Geo()
        tip_floors = [k for k, e in sorted(elev.items(), key=lambda kv: kv[1]) if -0.01 < e < roof_z - 0.01]

        def tip_shop(k, un, G, s0, s1, idx):
            """A unit's own front on the tip: shop glass between dark frames, a sign band with one blank board per wall,
            and on the ground floor a double door in the middle of its first walls (`tip.shop_doors`)."""
            name = f"SHOP_{ORD.get(k, k.upper())}_TIP_{idx:02d}"
            use = next((u.get("use") for u in units_by_floor.get(k, []) if u["number"] == un), None)
            s_, sn = Geo(), Geo()
            z_top = ftf - band_h * 0.6
            z_g = z_top - sh_band
            line, doors, at_ = sub_path(G, s0, s1), 0, 0.0
            corners = [0.0]
            for a_, b_ in zip(line[:-1], line[1:]):
                corners.append(corners[-1] + math.dist(a_, b_))
            nl = miter_normals(line)
            s_.solid(line, nl, -0.02, 0.12, z_g, z_top, mat["fascia"])
            s_.strip_v(line, nl, -1.2, st, z_g, mat["interior"])                 # what is seen through the glass
            for i in range(len(line) - 1):
                O, U, N, L = frame(line[i], line[i + 1])
                if L < 0.4:
                    continue
                cuts = divide(0.0, L, bay_max + 0.15)
                nb = len(cuts) - 1
                door = nb // 2 if k == "ground" and doors < n_tdoor and L > 6 else -1
                doors += door >= 0
                for bi in range(nb):
                    o_ = (O[0] + U[0] * cuts[bi], O[1] + U[1] * cuts[bi])
                    shop_bay(s_, o_, U, N, cuts[bi + 1] - cuts[bi], 0.1 if bi == 0 else fw / 2, 0.1 if bi == nb - 1 else fw / 2,
                             bi == nb - 1, bi == door, z_g)
                if L > 2.0:
                    sn.box(O, U, N, 0.12 * L, 0.88 * L, 0.12, 0.18, z_g + 0.07, z_top - 0.07, mat["sign"][SIGN_OF.get(use, (i + 1) % 3)])
            ob = s_.build(name, flr[k], C_SH, dict(TAG, kind="shopfront", floor_key=k, shop_id=name, unit_number=str(un), clickable=True, face="tip"))
            if sn.tris:
                sn.build("SIGN_" + name, ob, C_SH, dict(TAG, kind="sign", clickable=False))
            else:
                sn.bm.free()

        for k in tip_floors:
            e = elev[k]
            balcony, shop = k in bal_floors, k in tshop
            G = offset(Rt, nRt, -(bal_set if balcony else wall) + 0.15)       # glass line (= outer face of the floor)
            nG = miter_normals(G)
            z_w0 = e + st + (0.0 if shop else 0.05)
            z_w1 = (roof_z - 0.15) if balcony else (e + ftf - band_h * 0.6)
            own = [q for q in unit_spans(G, [(u["number"], u["polygon"]) for u in units_by_floor.get(k, [])])
                   if q[2] and q[1] - q[0] > min_w] if shop and k in flr else []
            for j, (s0, s1, un) in enumerate(own):
                tip_shop(k, un, G, s0, s1, j + 1)
                shop_count += 1
            if own:                                                            # the rest of this floor: one plain wall piece
                rest = cut_runs(G, [(a_, b_) for a_, b_, _ in own], min_len=0.4)
                for q in rest:
                    gw.strip_v(q, miter_normals(q), 0.0, z_w0, z_w1, mat["shop_glass"])
                    gi.strip_v(q, miter_normals(q), -0.6, z_w0, z_w1, mat["interior"])
                g.solid(Rt, nRt, -0.25, 0.04 if k == "ground" else 0.06, e - (0.0 if k == "ground" else band_h * 0.6), e + st + 0.05, mat["tip_band"])
                continue
            if k in sign_fl:                                                 # dark sign band over the shops
                z_w1 = e + ftf - band_h * 0.6 - 1.0
                g.solid(G, nG, -0.02, 0.12, z_w1, e + ftf - band_h * 0.6, mat["fascia"])
            gi.strip_v(G, nG, -0.6, e + st, z_w1, mat["interior"])           # what is seen through the glass
            gm = mat["frame"] if shop else mat["tip_frame"]
            for i in range(len(G) - 1):
                O, U, N, L = frame(G[i], G[i + 1])
                if L < 0.3:
                    continue
                for c in divide(0.0, L, bay_max if shop else msp):          # mullions: dark on shops, white above
                    w2 = (fw if shop else mwid) / 2
                    g.box(O, U, N, max(0.0, c - w2), min(L, c + w2), -0.04, 0.06 if shop else mdep, z_w0, z_w1, gm)
                gw.quad(O, U, N, 0.0, L, 0.0, z_w0, z_w1, mat["shop_glass"] if shop else mat["tip_glass"])
                zt = e + (tr_z if shop else sill)
                if zt + 0.06 < z_w1:
                    g.box(O, U, N, 0.0, L, -0.03, 0.05 if shop else mdep * 0.8, zt, zt + 0.06, gm)
                if k in sign_fl and L > 2.0:                                  # one blank board per wall
                    sg.box(O, U, N, 0.18 * L, 0.82 * L, 0.12, 0.18, z_w1 + 0.12, z_w1 + 0.88, mat["sign"][(i + 1) % 3])
            if k == "ground" or k == tip_floors[0]:
                g.solid(Rt, nRt, -0.25, 0.04, e, e + st + 0.05, mat["tip_band"])      # plinth
            else:
                g.solid(Rt, nRt, -0.25, 0.06, e - band_h * 0.6, e + st + 0.05, mat["tip_band"])   # floor-line band
            if balcony:   # balcony floor, glass railing on the edge, thin white posts carrying the canopy
                g.strip_h(Rt, nRt, -bal_set + 0.15, -0.25, e + st + 0.05, mat["ceiling"])
                RL = offset(Rt, nRt, -0.12)
                for i in range(len(RL) - 1):
                    O, U, N, L = frame(RL[i], RL[i + 1])
                    gw.quad(O, U, N, 0.0, L, 0.0, e + st + 0.1, e + st + rh - 0.05, mat["rail_glass"])
                    for c in divide(0.0, L, post_sp):
                        g.box(O, U, N, max(0.0, c - 0.025), min(L, c + 0.025), -0.025, 0.025, e + st, e + st + rh, mat["steel"])
                    for c in divide(0.0, L, post_gap)[1:-1]:
                        g.box(O, U, N, c - 0.08, c + 0.08, -0.3, -0.14, e + st, roof_z - 0.15, mat["tip_frame"])
                g.solid(RL, miter_normals(RL), -0.035, 0.035, e + st + rh - 0.04, e + st + rh + 0.02, mat["steel"])
        # flat white roof canopy round the top, projecting past the walls
        g.solid(Rt, nRt, -bal_set - 0.2, c_proj, roof_z - 0.15, roof_z + st + 0.15, mat["tip_frame"])
        # the big roof sign stands on the tip (photos): its frame only, left blank on purpose
        RS = TP.sub("roof_sign")
        sw, sh_ = float(RS("width", 9.0)), float(RS("height", 1.6))
        if sw > 0:
            O, U, N, L = frame(Rt[0], Rt[1])
            u0 = max(0.3, (L - sw) / 2)
            u1 = min(L - 0.3, u0 + sw)
            zb = roof_z + st + 0.6
            sg.box(O, U, N, u0, u1, -1.45, -1.3, zb, zb + sh_, mat["fascia"])
            for uu in (u0 + 0.6, u1 - 0.6):
                g.box(O, U, N, uu - 0.06, uu + 0.06, -1.6, -1.45, roof_z + st, zb + sh_ - 0.1, mat["steel"])
        g.build("SHELL_Tip_Frames", bld, C_PW, SH)
        gw.build("SHELL_Tip_Glass", bld, C_TG, SH)
        gi.build("SHELL_Tip_Interior", bld, C_PW, SH)
        sg.build("SIGN_Tip_Boards", bld, C_SH, dict(TAG, kind="sign", clickable=False))

    # ---- the rest of the podium outline (ends, the notch behind the tower): no gallery, but the same language:
    # near-black slab edges at every floor line, shop glass between them, the green glazed band on the top floor
    # and the white roof edge (where the tower does not stand on it)
    g, gb = Geo(), Geo()
    for seg in layout.get("shell_segments") or []:
        if seg["z0"] >= roof_z - 0.01:
            continue
        poly = [tuple(q) for q in seg["polygon"]]
        if signed_area(poly) < 0:
            poly = poly[::-1]
        n = len(poly)
        on_face = [any(faces_front(poly[i], poly[(i + 1) % n], Rf, setback + 0.8) for Rf in faces) for i in range(n)]
        if all(on_face):
            continue
        i0 = on_face.index(True) if any(on_face) else 0
        side_paths, cur = [], None
        for i in list(range(i0, n)) + list(range(0, i0)):
            a, b = poly[i], poly[(i + 1) % n]
            if on_face[i] and any(on_face):
                if cur:
                    side_paths.append(cur)
                cur = None
            else:
                cur = cur + [b] if cur else [a, b]
        if cur:
            side_paths.append(cur)
        seg_floors = [k for k, e in sorted(elev.items(), key=lambda kv: kv[1]) if seg["z0"] - 0.01 <= e < seg["z1"] - 0.01]
        for path in side_paths:
            if length(path) < 0.5:
                continue
            nrm = miter_normals(path)
            gb.strip_v(path, nrm, -3.0, seg["z0"], seg["z1"], mat["interior"], inward=False)   # what is seen through the glass
            for k in seg_floors:
                e = elev[k]
                z_band0 = 0.0 if k == "ground" else e + st - edge_h
                g.solid(path, nrm, -0.02, edge_p, z_band0, e + st, mat["edge"])
                glazed = k in glazed_floors
                zt = min(seg["z1"], e + ftf + st - edge_h)
                cuts = divide(0.0, length(path), 1.2 if glazed else bay_max)
                for i in range(len(cuts) - 1):
                    O, U, N, L = chord(path, cuts[i], cuts[i + 1])
                    g.box(O, U, N, -0.03, 0.03, -0.04, 0.06, e + st, zt, mat["frame"])
                    g.quad(O, U, N, 0.03, L - 0.03, 0.0, e + st, zt, mat["glazed"] if glazed else mat["shop_glass"])
                if not glazed:   # shop transom line, as on the shop fronts
                    g.solid(path, nrm, -0.03, 0.04, e + tr_z, e + tr_z + fw, mat["frame"])
            if seg["z1"] >= roof_z - 0.01:
                for Rp in runs_clear(path, t_cover, inward=1.0):
                    g.solid(Rp, miter_normals(Rp), -0.05, 0.15, roof_z + st - roof_edge_h, roof_z + st + 0.25, mat["white"])
    g.build("SHELL_Podium_Sides", bld, C_PW, SH)
    gb.build("SHELL_Podium_SidesInterior", bld, C_PW, SH)

    # ======================================================== TOWER =====================================================
    T = S.sub("tower")
    tfloors = [str(x) for x in T("floors", [])]
    tseg = max((sg_ for sg_ in layout.get("shell_segments") or []), key=lambda x: x["z0"])
    z_base, z_top = float(tseg["z0"]), float(tseg["z1"])
    crown = str(T("crown_floor", tfloors[-1] if tfloors else ""))
    z_crown = elev.get(crown, z_top - ftf)
    CC = T.sub("corner_column")
    at = CC("at", None)
    tower_pts = [tuple(q) for q in tseg["polygon"]]
    if at is None:   # default: the tower corner nearest the left end of the front
        at = min(tower_pts, key=lambda q: math.dist(q, raw_front[1]))
    loop = Loop(tower_pts, at)
    edges = loop.edges()
    # white panel cladding on these faces (photo 2: the right side); the others are curtain glass
    clad_faces = set(T("cladding_faces", ["right", "back"]) or [])
    clad_pred = lambda n: (("right" in clad_faces and n[0] > 0.7) or ("back" in clad_faces and n[1] > 0.7)
                           or ("left" in clad_faces and n[0] < -0.7))
    col_fw, col_ret = float(CC("front_width", 4.5)), float(CC("return_width", 1.8))
    # the back mirrors the front (owner, 2026-12-21): glass, stepped white bands and a white corner column at the
    # back-left corner (the mirror image of the front-left one), from the podium roof up
    back_run = None
    if T("back_mirrors_front", False) and "back" not in clad_faces:
        br = runs(edges, lambda n: n[1] > 0.7)
        back_run = tuple(max(br, key=lambda r: r[1] - r[0])) if br else None
    b0, b1 = back_run if back_run else (None, None)
    holes = [(0.0, col_fw), (loop.L - col_ret, loop.L)]          # front corner column (around s = 0 = L)
    if back_run:
        holes.append((b1 - col_fw, b1 + col_ret))               # back corner column
    glass_runs = []
    for r0, r1 in runs(edges, lambda n: not clad_pred(n)):
        parts = [(r0, r1)]
        for c0, c1 in holes:
            nxt = []
            for a0, a1 in parts:
                if c1 <= a0 or c0 >= a1:
                    nxt.append((a0, a1))
                    continue
                if a0 < c0:
                    nxt.append((a0, c0))
                if c1 < a1:
                    nxt.append((c1, a1))
            parts = nxt
        glass_runs += [(a0, a1) for a0, a1 in parts if a1 - a0 > 0.3]
    clad_runs = [tuple(r) for r in runs(edges, clad_pred)]
    front_end = clad_runs[0][0] if clad_runs else loop.L - col_ret     # where the front meets the right side

    CW = T.sub("curtain_wall")
    pw, sp_h = float(CW("panel_width", 1.2)), float(CW("spandrel_height", 1.4))
    mw, md = float(CW("mullion_width", 0.05)), float(CW("mullion_depth", 0.08))
    th, tdp = float(CW("transom_height", 0.05)), float(CW("transom_depth", 0.06))
    body_floors = [k for k in tfloors if k != crown and k in elev]
    z_glass0 = z_base
    if t_from and t_from in elev and t_from not in body_floors:
        body_floors = [t_from] + body_floors          # e.g. floor 4 under the tower: tower glass, not the podium band
        z_glass0 = elev[t_from] + st
    gl, fr, bk = Geo(), Geo(), Geo()
    for r0, r1 in glass_runs:
        path = loop.path(r0, r1)
        cuts = divide(0.0, length(path), pw)
        street = any(point_at(path, c)[1][0] > 0.5 for c in (0.0, length(path) / 2))   # runs left to right: the front
        bk.strip_v(path, miter_normals(path), -0.12, z_glass0 if street else z_base, z_crown, mat["backing"])
        for i, c in enumerate(cuts):                      # continuous mullions
            p, t = point_at(path, c)
            fr.box(p, t, (t[1], -t[0]), -mw / 2, mw / 2, -0.04, md, z_glass0 if t[0] > 0.5 else z_base, z_crown, mat["frame"])
        for i in range(len(cuts) - 1):
            O, U, N, L = chord(path, cuts[i], cuts[i + 1])
            for k in body_floors:
                if k == t_from and N[1] > -0.5:       # below the tower floors: street-facing front only
                    continue
                e = elev[k]
                for zz, hh in ((e, 0.1), (e + sp_h, th), (e + sp_h + (ftf - sp_h) / 2, th)):
                    fr.box(O, U, N, mw / 2, L - mw / 2, -0.03, tdp, zz, zz + hh, mat["frame"])
                gl.quad(O, U, N, mw / 2, L - mw / 2, 0.0, e + 0.1, e + sp_h, mat["spandrel"])
                gl.quad(O, U, N, mw / 2, L - mw / 2, 0.0, e + sp_h + th, e + sp_h + (ftf - sp_h) / 2, mat["cw"])
                gl.quad(O, U, N, mw / 2, L - mw / 2, 0.0, e + sp_h + (ftf - sp_h) / 2 + th, e + ftf, mat["cw"])
    gl.build("SHELL_Tower_CurtainGlass", bld, C_TG, SH)
    fr.build("SHELL_Tower_CurtainFrames", bld, C_TG, SH)
    bk.build("SHELL_Tower_Interior", bld, C_TG, SH)

    # ---- white aluminium bands, stepped (photo 1): one band per floor line, from the corner column along the front
    bh, bd = float(T("band_height", 1.4)), float(T("band_depth", 0.12))
    g = Geo()
    for b in T("bands", []) or []:
        k = str(b["floor"])
        if k not in elev:
            continue
        Spec.log.append((f"tower.bands[{k}].length", b["length"], b.get("src", "ASSUMED"), ""))
        s0 = col_fw - 0.05
        s1 = front_end if b["length"] == "full" else min(front_end, col_fw + float(b["length"]))
        if s1 - s0 < 0.2:
            continue
        path = loop.path(s0, s1)
        e = elev[k]
        g.solid(path, miter_normals(path), -0.03, bd, e, e + bh, mat["white"])
        if back_run and e >= z_base - 0.01:   # mirror image on the back: from the back corner column to the right
            t1 = b1 - col_fw + 0.05
            t0 = b0 if b["length"] == "full" else max(b0, t1 - float(b["length"]))
            if t1 - t0 >= 0.2:
                path = loop.path(t0, t1)
                g.solid(path, miter_normals(path), -0.03, bd, e, e + bh, mat["white"])
    ob = g.build("SHELL_Tower_Bands", bld, C_TA, SH, weld=True)
    bevel(ob, float(T("band_bevel", 0.015)))

    # ---- corner column: one row of panels round the corner + Array modifier up the full height (photo 3)
    pw_c, ph_c = float(CC("panel_width", 0.9)), float(CC("panel_height", 0.95))
    seam, cdep = float(CC("seam", 0.015)), float(CC("depth", 0.35))
    z0c = 0.0 if CC("from_ground", True) else z_base
    g = Geo()
    path = loop.path(-col_ret, col_fw)
    cuts = divide(0.0, length(path), pw_c)
    for i in range(len(cuts) - 1):
        O, U, N, L = chord(path, cuts[i], cuts[i + 1])
        g.box(O, U, N, seam / 2, L - seam / 2, 0.0, cdep, z0c, z0c + ph_c - seam, mat["white"])
    ob = g.build("SHELL_Tower_CornerColumn", bld, C_TA, SH, weld=True)
    arr = ob.modifiers.new("Array", "ARRAY")
    arr.use_relative_offset, arr.use_constant_offset = False, True
    arr.constant_offset_displace = (0, 0, ph_c)
    arr.count = int(math.ceil((z_top + 1.0 - z0c) / ph_c))
    bevel(ob, 0.006)
    if back_run:   # its mirror image at the back-left corner, standing on the podium roof
        g = Geo()
        path = loop.path(b1 - col_fw, b1 + col_ret)
        cuts = divide(0.0, length(path), pw_c)
        for i in range(len(cuts) - 1):
            O, U, N, L = chord(path, cuts[i], cuts[i + 1])
            g.box(O, U, N, seam / 2, L - seam / 2, 0.0, cdep, z_base, z_base + ph_c - seam, mat["white"])
        ob = g.build("SHELL_Tower_CornerColumn_Back", bld, C_TA, SH, weld=True)
        arr = ob.modifiers.new("Array", "ARRAY")
        arr.use_relative_offset, arr.use_constant_offset = False, True
        arr.constant_offset_displace = (0, 0, ph_c)
        arr.count = int(math.ceil((z_top + 1.0 - z_base) / ph_c))
        bevel(ob, 0.006)

    # ---- light grey panel cladding on the right side with punched windows, a row per floor (owner photos
    # 2026-12-21, seen from the roundabout side); an optional full-height glass slot (cladding_slot_width > 0)
    g, gs, gwn = Geo(), Geo(), Geo()
    slot_w = float(T("cladding_slot_width", 0) or 0)
    PWn = T.sub("punched_windows")
    ww, wh = float(PWn("width", 1.5)), float(PWn("height", 1.3))
    wsill, wsp = float(PWn("sill", 0.95)), float(PWn("spacing", 3.2))
    win_floors = [k for k in tfloors if k != crown and k in elev]
    n_windows = 0
    for ri, (r0, r1) in enumerate(clad_runs):
        path = loop.path(r0, r1)
        Lr = length(path)
        cuts = divide(0.0, Lr, 1.2)
        slot = (Lr / 2 - slot_w / 2, Lr / 2 + slot_w / 2) if (ri == 0 and slot_w > 0) else None
        rows = [z_base + i * 0.95 for i in range(int((z_crown - z_base) / 0.95))]
        for i in range(len(cuts) - 1):
            O, U, N, L = chord(path, cuts[i], cuts[i + 1])
            mid_ = (cuts[i] + cuts[i + 1]) / 2
            if slot and slot[0] - 0.6 < mid_ < slot[1] + 0.6:
                gs.quad(O, U, N, 0, L, -0.05, z_base, z_crown, mat["cw"])
                continue
            for z in rows:
                g.box(O, U, N, 0.006, L - 0.006, 0.0, 0.06, z + 0.006, z + 0.95 - 0.006, mat["clad"])
        if wsp <= 0 or Lr < ww + 1.0:
            continue
        nwin = max(1, int((Lr - 0.8) // wsp))
        for j in range(nwin):
            c = Lr * (j + 0.5) / nwin
            if slot and slot[0] - ww < c < slot[1] + ww:
                continue
            p, t = point_at(path, c)
            N = (t[1], -t[0])
            for k in win_floors:
                z0 = elev[k] + wsill
                gwn.box(p, t, N, -ww / 2, ww / 2, 0.05, 0.11, z0, z0 + wh, mat["frame"])                   # frame
                gwn.quad(p, t, N, -ww / 2 + 0.06, ww / 2 - 0.06, 0.112, z0 + 0.06, z0 + wh - 0.06, mat["win_glass"])
                gwn.box(p, t, N, -ww / 2 - 0.06, ww / 2 + 0.06, 0.05, 0.17, z0 - 0.07, z0, mat["white"])   # sill
                n_windows += 1
    g.build("SHELL_Tower_Cladding", bld, C_TA, SH)
    if gs.tris:
        gs.build("SHELL_Tower_CladdingSlot", bld, C_TG, SH)
    else:
        gs.bm.free()
    gwn.build("SHELL_Tower_PunchedWindows", bld, C_TG, SH)

    # ---- external fire escape (owner photos 2026-12-21): a round steel cage with a spiral stair, standing on the
    # podium roof at the back end of the right side and running up past the tower roof
    FS = T.sub("fire_stair")
    if clad_runs and float(FS("diameter", 0) or 0) > 0:
        r = float(FS("diameter", 2.4)) / 2
        path = loop.path(*clad_runs[0])
        p, t = point_at(path, max(0.0, length(path) - float(FS("from_corner", 1.8))))
        Nw = (t[1], -t[0])
        cx, cy = p[0] + Nw[0] * (r + 0.45), p[1] + Nw[1] * (r + 0.45)
        z0s, z1s = z_base + st, z_top + float(FS("above_roof", 1.2))
        g = Geo()
        nseg = 16
        ring = [(cx + r * math.cos(2 * math.pi * i / nseg), cy + r * math.sin(2 * math.pi * i / nseg)) for i in range(nseg)]
        zz = z0s + 0.9
        while zz < z1s:                                                       # hoops
            for i in range(nseg):
                O, U, N, L = frame(ring[i], ring[(i + 1) % nseg])
                g.box(O, U, N, 0.0, L, -0.03, 0.03, zz, zz + 0.05, mat["stair"])
            zz += 0.9
        for i in range(nseg):                                                 # upright bars
            th_ = 2 * math.pi * i / nseg
            U = (-math.sin(th_), math.cos(th_))
            g.box(ring[i], U, (U[1], -U[0]), -0.025, 0.025, -0.025, 0.025, z0s, z1s, mat["stair"])
        g.box((cx, cy), (1.0, 0.0), (0.0, -1.0), -0.08, 0.08, -0.08, 0.08, z0s, z1s, mat["stair"])   # centre post
        nst = int((z1s - z0s - 1.0) / 0.19)
        for j in range(nst):                                                  # spiral steps
            th_ = math.radians(22.5 * j)
            U = (math.cos(th_), math.sin(th_))
            zz = z0s + j * 0.19
            g.box((cx, cy), U, (U[1], -U[0]), 0.1, r - 0.08, -0.22, 0.22, zz, zz + 0.05, mat["stair"])
        for k in win_floors + [crown]:                                        # a landing to the door on each floor
            if k in elev:
                zz = elev[k] + st
                g.box(p, Nw, (Nw[1], -Nw[0]), 0.0, r + 0.45, -0.55, 0.55, zz - 0.06, zz, mat["stair"])
        g.build("SHELL_Tower_FireStair", bld, C_TA, SH)

    # ---- short white fins on the right edge of the front, one per floor (photo 1)
    EF = T.sub("edge_fins")
    g = Geo()
    fl_len, fl_sz = float(EF("length", 0.9)), float(EF("size", 0.18))
    p, t = point_at(loop.path(front_end - 1.0, front_end), 1.0)
    fins = [(p, t, 0.0, fl_len)]
    if back_run:   # mirror image: on the right edge of the back, sticking out past the corner
        pb, tb = point_at(loop.path(b0, b0 + 1.0), 0.0)
        fins.append((pb, tb, -fl_len, 0.0))
    for k in tfloors:
        if k in elev:
            z = elev[k] + 2.0
            for p, t, u0, u1 in fins:
                g.box(p, t, (t[1], -t[0]), u0, u1, -fl_sz / 2 + 0.1, fl_sz / 2 + 0.1, z, z + fl_sz, mat["white"])
    g.build("SHELL_Tower_EdgeFins", bld, C_TA, SH)

    # ---- crown floor: glass behind closely spaced white vertical fins, white top beam (photo 2)
    CR = T.sub("crown")
    g, gc = Geo(), Geo()
    fin_sp, fin_d = float(CR("fin_spacing", 0.6)), float(CR("fin_depth", 0.25))
    rings = [(col_fw, b1 - col_fw), (b1 + col_ret, loop.L - col_ret)] if back_run else [(col_fw, loop.L - col_ret)]
    for c0, c1 in rings:   # round the tower, between the corner columns
        ring_path = loop.path(c0, c1)
        nr = miter_normals(ring_path)
        gc.strip_v(ring_path, nr, -0.02, z_crown, z_top, mat["crown_glass"])   # green ribbon (2026-12-21 photos)
        for c in divide(0.0, length(ring_path), fin_sp):
            p, t = point_at(ring_path, c)
            g.box(p, t, (t[1], -t[0]), -0.04, 0.04, 0.0, fin_d, z_crown, z_top, mat["white"])
        g.solid(ring_path, nr, -0.05, fin_d + 0.05, z_top - 0.45, z_top, mat["white"])
    g.build("SHELL_Tower_CrownFins", bld, C_TA, SH)
    gc.build("SHELL_Tower_CrownGlass", bld, C_TG, SH)

    # ---- roof overhang: flares up and out, brown/copper underside, ribs, white light insets (photo 1)
    RO = T.sub("roof_overhang")
    proj, rise = float(RO("projection", 2.2)), float(RO("rise", 1.0))
    thick, rib_sp, rib_d = float(RO("thickness", 0.35)), float(RO("rib_spacing", 2.4)), float(RO("rib_depth", 0.25))
    n_ins = int(RO("insets_per_face", 3))
    ins_w, ins_d = (RO("inset_size", [1.6, 0.9]) or [1.6, 0.9])
    ring_all = loop.p + [loop.p[0]]
    nn = miter_normals(loop.p, closed=True)
    nn = nn + [nn[0]]
    g = Geo()
    inner = offset(ring_all, nn, -0.1)
    outer = offset(ring_all, nn, proj)
    zi, zo = z_top, z_top + rise
    for i in range(len(ring_all) - 1):
        a0, a1, b0, b1 = inner[i], inner[i + 1], outer[i], outer[i + 1]
        g.face([(*a1, zi), (*b1, zo), (*b0, zo), (*a0, zi)], mat["soffit"])                       # underside
        g.face([(*a0, zi + thick), (*b0, zo + thick), (*b1, zo + thick), (*a1, zi + thick)], mat["roof"])  # top
        g.face([(*b0, zo), (*b1, zo), (*b1, zo + thick), (*b0, zo + thick)], mat["white"])       # white edge
    ribs = Geo()
    for c in divide(0.0, loop.L, rib_sp)[:-1]:
        p, t = point_at(ring_all, c)
        N = (t[1], -t[0])
        # a sloped fin under the soffit: four corners in the (N, z) plane, 0.1 m thick along the wall
        for (u0, u1) in ((-0.05, 0.05),):
            Pt = lambda u, n, z: (p[0] + t[0] * u + N[0] * n, p[1] + t[1] * u + N[1] * n, z)
            A = [Pt(u0, -0.1, zi), Pt(u0, proj - 0.2, zo - rise * 0.2 / proj), Pt(u0, proj - 0.2, zo - rise * 0.2 / proj - rib_d), Pt(u0, -0.1, zi - rib_d)]
            B = [Pt(u1, *q[1:]) for q in [(0, -0.1, zi), (0, proj - 0.2, zo - rise * 0.2 / proj), (0, proj - 0.2, zo - rise * 0.2 / proj - rib_d), (0, -0.1, zi - rib_d)]]
            ribs.face(A, mat["soffit"])
            ribs.face(B[::-1], mat["soffit"])
            ribs.face([A[1], A[2], B[2], B[1]][::-1], mat["soffit"])
            ribs.face([A[2], A[3], B[3], B[2]][::-1], mat["soffit"])
    # light insets: n per straight face, centred, in the underside plane
    for r0, r1, nrm_ in edges:
        if r1 - r0 < 6:
            continue
        for j in range(n_ins):
            c = r0 + (r1 - r0) * (j + 0.5) / n_ins
            p, t = point_at(ring_all, c)
            N = (t[1], -t[0])
            f0 = 0.5 * (proj - ins_d) / proj
            Pt = lambda u, f: (p[0] + t[0] * u + N[0] * (-0.1 + f * (proj + 0.1)), p[1] + t[1] * u + N[1] * (-0.1 + f * (proj + 0.1)), zi + f * rise - 0.012)
            f1 = f0 + ins_d / proj
            g.face([Pt(-ins_w / 2, f1), Pt(ins_w / 2, f1), Pt(ins_w / 2, f0), Pt(-ins_w / 2, f0)][::-1], mat["inset"])
    g.build("SHELL_Roof_Overhang", bld, C_RF, SH)
    ribs.build("SHELL_Roof_OverhangRibs", bld, C_RF, SH)

    # ---- tidy: guides never exported; report
    bpy.context.view_layer.layer_collection.children["REF_FACADE_GUIDES"].exclude = True
    out_blend = args.out_blend or bpy.data.filepath
    bpy.ops.wm.save_as_mainfile(filepath=out_blend)
    tris = sum(len(o.data.polygons) for o in bpy.data.objects if o.get("facade_kit") and o.type == "MESH")
    lines = [f"# Facade kit report: {os.path.basename(out_blend)}", "",
             f"- shop fronts: {shop_count} (SHOP_* objects, each linked to the unit behind it)",
             f"- facade objects: {sum(1 for o in bpy.data.objects if o.get('facade_kit'))}, faces before modifiers: {tris}", "",
             "| value | is | source | note |", "|---|---|---|---|"]
    seen = set()
    for k, v, src, note in Spec.log:
        if k in seen:
            continue
        seen.add(k)
        vv = json.dumps(v) if not isinstance(v, str) else v
        lines.append(f"| `{k}` | {vv[:60]} | **{src}** | {note} |")
    counts = {s: sum(1 for x in Spec.log if x[2] == s) for s in ("MAP", "PHOTO", "OWNER", "ASSUMED", "MEASURED")}
    lines += ["", "Sources: " + ", ".join(f"{k} {v}" for k, v in counts.items() if v)]
    rep = args.report or os.path.splitext(out_blend)[0] + "_facade_report.md"
    open(rep, "w", encoding="utf-8").write("\n".join(lines) + "\n")
    print(f"OK: facade added ({shop_count} shop fronts) -> {out_blend}; report {rep}; sources {counts}")


if __name__ == "__main__":
    main()
