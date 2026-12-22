"""Interior details of the floors: what you see when one floor is chosen in the 3D dashboard (DESTABET).

Run after blender/facade_kit.py, before blender/stamp_and_export.py, on the same .blend:
  python blender/interior_kit.py --blend 3d-build/medhanialem.blend --layout 3d-build/layout.json \
      --spec projects/medhanialem/facade_spec.yaml

Reads `interior:` from the facade spec (every number says where it comes from: MAP / PHOTO / OWNER / ASSUMED)
and the atrium voids from layout.json (cad/rough_to_layout.py: corridor.atrium_m and friends). Makes:
  INT_<floor>_AtriumEdge   white edge band round the void, glass railing on steel posts, steel handrail
  INT_<floor>_Columns      white columns at the gallery edge, on every floor round the void and on the floor under it
  SHELL_Podium_Skylight    glass vault with white ribs over the void on the roof, and pendant lamps hanging into it.
                           A facade part: the dashboard cuts it away with the facade when one floor is chosen.
  MAT_COMMON (corridors)   marble floor: white with black diagonal lines, from a small texture DRAWN HERE (no photo)
INT_ objects have kind="interior", sit under their FLR_ (they hide with the floor) and never take clicks.
No business data, no brand text: the shop units stay the coloured UNIT_ boxes the dashboard colours by status.
"""
import argparse
import json
import math
import os
import sys

import bpy
import bmesh
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from facade_kit import Geo, Spec, divide, frame, load_spec, material, miter_normals, offset, signed_area  # noqa: E402
from front_curve import length, point_at  # noqa: E402  (facade_kit put cad/ on the path)

TAG = {"interior_kit": 1}


def beam(g, p0, p1, w, m):
    """Square bar of width w from p0 to p1 (any direction)."""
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


def face(g, pts, m):
    g.bm.faces.new([g.bm.verts.new(p) for p in pts]).material_index = g.mi(m)
    g.tris += len(pts) - 2


def closed(ring):
    """A closed path (first point repeated) and its mitred normals; counter-clockwise, so N points away from the void."""
    ring = [tuple(p) for p in ring]
    if signed_area(ring) < 0:
        ring = ring[::-1]
    nrm = miter_normals(ring, closed=True)
    return ring + [ring[0]], nrm + [nrm[0]]


def marble_texture(name, px=256, line=0.04, warm=(0.93, 0.92, 0.9), dark=(0.05, 0.05, 0.06)):
    """White marble with black lines along both diagonals (one tile of the floor). Drawn, not photographed."""
    img = bpy.data.images.get(name)
    if img is None:
        img = bpy.data.images.new(name, px, px, alpha=False)
    data = []
    for y in range(px):
        for x in range(px):
            a = ((x + y) % px) / px
            b = ((x - y) % px) / px
            d = min(a, 1 - a, b, 1 - b)
            vein = 0.012 * math.sin(x * 0.11 + math.sin(y * 0.07) * 3)        # faint veining
            c = dark if d < line else tuple(min(1.0, w + vein) for w in warm)
            data += [*c, 1.0]
    img.pixels = data
    img.file_format = "PNG"
    img.pack()
    return img


def marble_material(img, tile):
    m = bpy.data.materials.get("MAT_COMMON")
    if m is None:
        return None
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tex = next((n for n in nt.nodes if n.type == "TEX_IMAGE"), None) or nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.22
    m.diffuse_color = (0.9, 0.9, 0.88, 1.0)
    n = 0
    for ob in bpy.data.objects:   # planar UVs in world metres: one texture tile = `tile` metres
        if ob.type != "MESH" or not ob.name.startswith("COMMON_"):
            continue
        me = ob.data
        uvl = me.uv_layers.get("UVMap") or me.uv_layers.new(name="UVMap")
        wm = ob.matrix_world
        for poly in me.polygons:
            for li in poly.loop_indices:
                w = wm @ me.vertices[me.loops[li].vertex_index].co
                uvl.data[li].uv = (w.x / tile, w.y / tile)
        n += 1
    return n


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    ap = argparse.ArgumentParser()
    ap.add_argument("--blend", help="open this .blend first (pip bpy); with blender -b the open file is used")
    ap.add_argument("--layout", required=True)
    ap.add_argument("--spec", required=True)
    ap.add_argument("--out-blend")
    args = ap.parse_args(argv)
    if args.blend:
        bpy.ops.wm.open_mainfile(filepath=args.blend)
    layout = json.load(open(args.layout, encoding="utf-8"))
    S = Spec(load_spec(args.spec))
    Spec.log.clear()
    I = S.sub("interior")
    if not I.d:
        print("interior_kit: no `interior:` in the spec - nothing to do")
        return

    for ob in list(bpy.data.objects):   # earlier output
        if ob.get("interior_kit"):
            bpy.data.objects.remove(ob, do_unlink=True)
    coll = bpy.data.collections.get("INTERIOR_KIT") or bpy.data.collections.new("INTERIOR_KIT")
    if coll.name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(coll)

    bld = next(o for o in bpy.data.objects if o.name.startswith("BLD_"))
    flr = {o.get("floor_key"): o for o in bpy.data.objects if o.name.startswith("FLR_")}
    ftf, st = float(layout["floor_to_floor_m"]), float(layout["slab_thickness_m"])
    floors = sorted(layout["floors"], key=lambda f: f["elevation_m"])
    M = S.sub("materials")
    mat = {
        "white": material("MAT_INT_WHITE", M("interior_white", "#f1f1ee"), 0.0, 0.55),
        "steel": bpy.data.materials.get("MAT_STEEL") or material("MAT_STEEL", "#c4c9ce", 1.0, 0.22),
        "rail": bpy.data.materials.get("MAT_RAILING_GLASS") or material("MAT_RAILING_GLASS", "#a9c4c0", 0.0, 0.02, 0.16, double=True),
        "sky": material("MAT_SKYLIGHT_GLASS", M("skylight_glass", "#bfe3e0"), 0.1, 0.05, 0.28, double=True),
        "rib": bpy.data.materials.get("MAT_ALU_WHITE") or material("MAT_ALU_WHITE", "#e8eaeb", 0.35, 0.28),
        "shade": material("MAT_PENDANT_SHADE", M("pendant_shade", "#3d5a55"), 0.6, 0.4),
        "lamp": bpy.data.materials.get("MAT_DOWNLIGHT") or material("MAT_DOWNLIGHT", "#fff6e0", 0.0, 0.5, emission=6.0),
    }
    rh, post_sp = float(I("railing_height", 1.05)), float(I("railing_post_spacing", 1.4))
    edge_h = float(I("void_edge_height", 0.55))
    C = I.sub("columns")
    col_sp, col_sz, col_off = float(C("spacing", 7.5)), float(C("size", 0.5)), float(C("offset", 0.45))
    props = dict(TAG, kind="interior", clickable=False)

    voids = [f for f in floors if f.get("atrium_void")]
    n_obj = 0
    for f in voids:   # ---- the edge of the void on each gallery floor
        k = f["key"]
        if k not in flr:
            continue
        path, nrm = closed(f["atrium_void"])
        g, gg = Geo(), Geo()
        g.strip_v(path, nrm, 0.0, -edge_h, st, mat["white"], inward=True)          # slab edge + downstand, into the void
        g.strip_h(path, nrm, 0.0, 0.12, -edge_h, mat["white"], up=False)
        R = offset(path, nrm, 0.12)
        nR = miter_normals(R[:-1], closed=True) + [None]
        nR[-1] = nR[0]
        for i in range(len(R) - 1):
            O, U, N, L = frame(R[i], R[i + 1])
            if L > 0.02:
                gg.quad(O, U, N, 0.0, L, 0.0, st + 0.06, st + rh - 0.08, mat["rail"])
        LR = length(R)
        for c in divide(0.0, LR, post_sp)[:-1]:
            p, t = point_at(R, c)
            g.box(p, t, (t[1], -t[0]), -0.025, 0.025, -0.025, 0.025, st, st + rh, mat["steel"])
        g.solid(R, nR, -0.03, 0.03, st + rh - 0.05, st + rh + 0.01, mat["steel"], caps=False)
        g.build(f"INT_{k}_AtriumEdge", flr[k], coll, props)
        gg.build(f"INT_{k}_AtriumRailGlass", flr[k], coll, props)
        n_obj += 2

    # ---- white columns at the gallery edge: on every void floor and on the floor under the lowest one
    col_floors = {f["key"]: f["atrium_void"] for f in voids}
    if voids:
        below = [f for f in floors if f["elevation_m"] < voids[0]["elevation_m"]]
        if below:
            col_floors.setdefault(below[-1]["key"], voids[0]["atrium_void"])
    for k, void in col_floors.items():
        if k not in flr:
            continue
        xs_, ys_ = [p[0] for p in void], [p[1] for p in void]
        x0, x1, y0, y1 = min(xs_), max(xs_), min(ys_), max(ys_)
        r = (y1 - y0) / 2 if I("round_ends", True) else 0.0
        g = Geo()
        for x in divide(x0 + r, x1 - r, col_sp):
            for y in (y0 - col_off - col_sz / 2, y1 + col_off + col_sz / 2):
                g.box((x, y), (1.0, 0.0), (0.0, -1.0), -col_sz / 2, col_sz / 2, -col_sz / 2, col_sz / 2, st, ftf, mat["white"])
        g.build(f"INT_{k}_Columns", flr[k], coll, props)
        n_obj += 1

    # ---- glass vault over the void on the roof, with pendant lamps (a facade part: cut away with the facade)
    SK = I.sub("skylight")
    if voids and SK("rise", None):
        top = voids[-1]
        void = top["atrium_void"]
        xs_, ys_ = [p[0] for p in void], [p[1] for p in void]
        x0, x1, y0, y1 = min(xs_), max(xs_), min(ys_), max(ys_)
        ym, rv = (y0 + y1) / 2, (y1 - y0) / 2 + 0.25
        rise, arch_sp = float(SK("rise", 2.2)), float(SK("arch_spacing", 2.5))
        z_roof = top["elevation_m"] + ftf + st
        zs = z_roof + 0.45
        xa, xb = x0 + (y1 - y0) / 2, x1 - (y1 - y0) / 2
        g, gl, gu = Geo(), Geo(), Geo()
        cpath, cn = closed(void)
        gu.solid(cpath, cn, 0.0, 0.3, z_roof - st - 0.05, zs, mat["white"], caps=False)    # upstand round the opening
        nphi = 8
        prof = [(math.pi * j / nphi) for j in range(nphi + 1)]
        P = lambda x, ph: (x, ym - rv * math.cos(ph), zs + rise * math.sin(ph))
        for x in divide(xa, xb, arch_sp):                                                       # arches
            for j in range(nphi):
                beam(g, P(x, prof[j]), P(x, prof[j + 1]), 0.09, mat["rib"])
        for j in range(nphi + 1):                                                               # purlins
            beam(g, P(xa, prof[j]), P(xb, prof[j]), 0.06, mat["rib"])
        for j in range(nphi):                                                                   # glass
            face(gl, [P(xa, prof[j]), P(xb, prof[j]), P(xb, prof[j + 1]), P(xa, prof[j + 1])], mat["sky"])
        nth, nel = 8, 4                                                                         # half-domes at the ends
        for cx, sgn in ((xb, 1.0), (xa, -1.0)):
            D = lambda th, el: (cx + sgn * rv * math.cos(el) * math.cos(th), ym + rv * math.cos(el) * math.sin(th),
                                zs + rise * math.sin(el))
            ths = [-math.pi / 2 + math.pi * i / nth for i in range(nth + 1)]
            els = [(math.pi / 2) * j / nel for j in range(nel + 1)]
            for i in range(nth):
                for j in range(nel):
                    q = [D(ths[i], els[j]), D(ths[i + 1], els[j]), D(ths[i + 1], els[j + 1]), D(ths[i], els[j + 1])]
                    if j == nel - 1:
                        face(gl, q[:3], mat["sky"])
                    else:
                        face(gl, q, mat["sky"])
                beam(g, D(ths[i], 0.0), D(ths[i + 1], 0.0), 0.08, mat["rib"])
            for i in range(nth + 1):
                for j in range(nel):
                    beam(g, D(ths[i], els[j]), D(ths[i], els[j + 1]), 0.07, mat["rib"])
        n_lamps = int(I("pendants", 6) or 0)
        z_lamp = top["elevation_m"] + st + float(I("pendant_height", 2.7))
        for x in (divide(xa, xb, (xb - xa) / max(1, n_lamps - 1)) if n_lamps > 1 else [(xa + xb) / 2]):
            beam(g, (x, ym, zs + rise - 0.05), (x, ym, z_lamp + 0.35), 0.02, mat["steel"])      # cable
            nseg = 10
            top_r, bot_r = 0.1, 0.32
            ring_t = [(x + top_r * math.cos(2 * math.pi * i / nseg), ym + top_r * math.sin(2 * math.pi * i / nseg)) for i in range(nseg)]
            ring_b = [(x + bot_r * math.cos(2 * math.pi * i / nseg), ym + bot_r * math.sin(2 * math.pi * i / nseg)) for i in range(nseg)]
            for i in range(nseg):
                a, b = i, (i + 1) % nseg
                face(g, [(*ring_b[a], z_lamp), (*ring_b[b], z_lamp), (*ring_t[b], z_lamp + 0.35), (*ring_t[a], z_lamp + 0.35)], mat["shade"])
            face(g, [(*ring_t[i], z_lamp + 0.35) for i in range(nseg)], mat["shade"])
            face(g, [(*ring_b[i], z_lamp + 0.01) for i in range(nseg)][::-1], mat["lamp"])
        bmesh.ops.recalc_face_normals(g.bm, faces=g.bm.faces[:])
        ob = g.build("SHELL_Podium_Skylight", bld, coll, dict(TAG, kind="shell", clickable=False))
        gl.build("SHELL_Podium_SkylightGlass", bld, coll, dict(TAG, kind="shell", clickable=False))
        gu.build("SHELL_Podium_SkylightCurb", bld, coll, dict(TAG, kind="shell", clickable=False))
        n_obj += 3

    tile = float(I("floor_tile_m", 2.0))
    n_common = 0
    if I("floor_pattern", "marble_lines") == "marble_lines":
        n_common = marble_material(marble_texture("TEX_MARBLE_LINES"), tile) or 0

    out = bpy.path.abspath(args.out_blend or bpy.data.filepath)
    bpy.ops.wm.save_as_mainfile(filepath=out)
    srcs = {}
    for _, _, src, _ in Spec.log:
        srcs[src] = srcs.get(src, 0) + 1
    print(f"OK: interior added ({n_obj} objects, {len(voids)} atrium floors, marble on {n_common} corridor pieces) -> {out}; sources {srcs}")


if __name__ == "__main__":
    main()
