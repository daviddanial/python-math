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
  INT_<floor>_Alley*       the entrance alley (layout floors[].entrance.alley, spec `entrance.alley`): black-and-white
                           checkerboard floor, white ceiling, dome lamps in two rows on small ceiling boxes, glass shop
                           fronts both sides, glass display kiosks, a BLANK wall panel and a BLANK band across its end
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

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from facade_kit import (Geo, Spec, beam, divide, dome, frame, load_spec, material, miter_normals, offset,  # noqa: E402
                        signed_area, smooth_shade)
from front_curve import length, point_at  # noqa: E402  (facade_kit put cad/ on the path)

TAG = {"interior_kit": 1}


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


def checker_texture(name, black, white, px=128):
    """Black and white squares, 2 x 2 per tile (one tile = two floor squares each way). Drawn, not photographed."""
    img = bpy.data.images.get(name)
    if img is None:
        img = bpy.data.images.new(name, px, px, alpha=False)
    srgb = lambda h: tuple(int(h.lstrip("#")[i:i + 2], 16) / 255 for i in (0, 2, 4))
    b, w = srgb(black), srgb(white)
    h = px // 2
    data = []
    for y in range(px):
        for x in range(px):
            data += [*(b if (x < h) == (y < h) else w), 1.0]
    img.pixels = data
    img.file_format = "PNG"
    img.pack()
    return img


def planar_uv(ob, tile, origin=(0.0, 0.0)):
    """UVs in world metres on the floor plane, from `origin`: one texture tile = `tile` metres."""
    me = ob.data
    uvl = me.uv_layers.get("UVMap") or me.uv_layers.new(name="UVMap")
    wm = ob.matrix_world
    for poly in me.polygons:
        for li in poly.loop_indices:
            w = wm @ me.vertices[me.loops[li].vertex_index].co
            uvl.data[li].uv = ((w.x - origin[0]) / tile, (w.y - origin[1]) / tile)


def build_alley(f, flr_ob, coll, S, st, mat, props):
    """The entrance alley behind the main door (owner photo 2, 2026-12-22), on the floor whose layout has
    `entrance.alley` (cad/rough_to_layout.py `entrance:`). Returns the number of objects made."""
    E = S.sub("entrance")
    A = E.sub("alley")
    k = f["key"]
    poly = [tuple(q) for q in f["entrance"]["alley"]]
    if signed_area(poly) < 0:
        poly = poly[::-1]
    xs, ys = [q[0] for q in poly], [q[1] for q in poly]
    ax0, ax1, y_back = min(xs), max(xs), max(ys)
    w = ax1 - ax0
    y_front = max(min((q[1] for q in poly if abs(q[0] - x_) < 0.05), default=min(ys)) for x_ in (ax0, ax1))
    recess = float(E("recess", 1.5))
    y_in = y_front + recess + 0.15                      # behind the door glass
    if y_back - y_in < 2.0:
        print(f"interior_kit: the entrance alley on floor {k} is too short for its fittings ({y_back - y_in:.1f} m)")
        return 0
    tile = float(A("floor_tile", 0.9))
    ch = float(A("ceiling_height", 3.4))
    zc = st + ch
    M = S.sub("materials")
    m_check = material("MAT_ALLEY_CHECKER", "#ffffff", 0.0, 0.1)
    m_check.use_nodes = True
    nt = m_check.node_tree
    tex = next((n for n in nt.nodes if n.type == "TEX_IMAGE"), None) or nt.nodes.new("ShaderNodeTexImage")
    tex.image = checker_texture("TEX_ALLEY_CHECKER", M("alley_black", "#101113"), M("alley_white", "#eeede9"))
    nt.links.new(tex.outputs["Color"], nt.nodes.get("Principled BSDF").inputs["Base Color"])
    m_box = material("MAT_LAMP_BOX", "#b4b8bb", 0.3, 0.45)
    cols = A("lamp_colours", ["#f39a2b", "#efe2a0"]) or ["#f39a2b"]
    m_shades = [material(f"MAT_PENDANT_DOME_{i + 1}", c, 0.0, 0.35, emission=1.2) for i, c in enumerate(cols)]
    m_kglass = material("MAT_KIOSK_GLASS", "#d6e9ec", 0.0, 0.04, 0.22, double=True)
    m_shelf = material("MAT_KIOSK_SHELF", "#d9d7d2", 0.0, 0.6)
    m_blank = bpy.data.materials.get("MAT_SIGN_BLANK_LIGHT") or material("MAT_SIGN_BLANK_LIGHT", "#f2efe8", 0.0, 0.5, emission=0.2)
    m_frame = bpy.data.materials.get("MAT_ALU_FRAME") or material("MAT_ALU_FRAME", "#2b2f33", 0.8, 0.35)
    m_sglass = bpy.data.materials.get("MAT_SHOP_GLASS") or material("MAT_SHOP_GLASS", "#7f979b", 0.3, 0.03, 0.45)
    made = 0

    # -- checkerboard floor (on the corridor floor piece) and the flat white ceiling (seen from below only)
    g = Geo()
    face(g, [(x, y, st + 0.04) for x, y in poly], m_check)
    ob = g.build(f"INT_{k}_AlleyFloor", flr_ob, coll, props)
    planar_uv(ob, 2 * tile, ((ax0 + ax1) / 2, y_in))       # squares centred on the alley, a row starting at the door
    g = Geo()
    face(g, [(x, y, zc) for x, y in poly][::-1], mat["white"])
    g.build(f"INT_{k}_AlleyCeiling", flr_ob, coll, props)
    made += 2

    # -- dome lamps in rows along the alley, each on a small square box at the ceiling
    rows = max(1, int(A("lamp_rows", 2)))
    sp = float(A("lamp_spacing", 3.0))
    drop = float(A("lamp_drop", 0.8))
    g = Geo()
    n_lamp = 0
    for ri in range(rows):
        x = ax0 + w * (ri + 0.5) / rows
        for y in divide(y_in + 0.9, y_back - 0.9, sp):
            g.box((x, y), (1.0, 0.0), (0.0, -1.0), -0.18, 0.18, -0.18, 0.18, zc - 0.24, zc, m_box)
            z_rim = zc - 0.24 - drop
            beam(g, (x, y, zc - 0.24), (x, y, z_rim + 0.3), 0.025, mat["steel"])
            dome(g, (x, y), 0.3, 0.32, z_rim, m_shades[n_lamp % len(m_shades)], mat["lamp"])
            n_lamp += 1
    ob = g.build(f"INT_{k}_AlleyLamps", flr_ob, coll, props, weld=True)
    smooth_shade(ob)
    made += 1

    # -- glass shop fronts down both sides (the shops each side of the alley); a blank wall panel on one side
    side_panel = str(A("wall_panel", "right") or "none")
    pl = float(A("wall_panel_length", 3.6))
    gf, gg = Geo(), Geo()
    for side in ("left", "right"):
        x = ax0 + 0.04 if side == "left" else ax1 - 0.04
        y0 = y_in
        if side == side_panel:            # a white wall with the big blank panel first, then glass
            a_, b_ = ((x, y_in), (x, y_in + pl + 0.4)) if side == "left" else ((x, y_in + pl + 0.4), (x, y_in))
            O, U, N, L = frame(a_, b_)
            gf.box(O, U, N, 0.0, L, -0.06, 0.02, st, zc, mat["white"])
            gf.box(O, U, N, 0.2, L - 0.2, 0.02, 0.07, st + 1.3, st + 3.25, m_frame)
            gf.box(O, U, N, 0.24, L - 0.24, 0.07, 0.09, st + 1.34, st + 3.21, m_blank)
            y0 = y_in + pl + 0.4
        y1 = y_back - 0.08
        if y1 - y0 < 1.0:
            continue
        a_, b_ = ((x, y0), (x, y1)) if side == "left" else ((x, y1), (x, y0))
        O, U, N, L = frame(a_, b_)
        cuts = divide(0.0, L, 1.6)
        for i in range(len(cuts) - 1):
            u0, u1 = cuts[i], cuts[i + 1]
            gf.box(O, U, N, u0, u0 + 0.06, -0.05, 0.05, st, zc, m_frame)                 # mullion
            for z0, z1 in ((st, st + 0.08), (st + 2.6, st + 2.66), (st + 3.0, st + 3.06)):
                gf.box(O, U, N, u0 + 0.06, u1, -0.04, 0.04, z0, z1, m_frame)
            gg.quad(O, U, N, u0 + 0.06, u1, 0.0, st + 0.08, st + 3.0, m_sglass)
            gf.box(O, U, N, u0 + 0.06, u1, -0.03, 0.03, st + 3.06, zc, m_blank)          # blank sign band
        gf.box(O, U, N, L - 0.06, L, -0.05, 0.05, st, zc, m_frame)
    gf.build(f"INT_{k}_AlleyFronts", flr_ob, coll, props)
    gg.build(f"INT_{k}_AlleyGlass", flr_ob, coll, props)
    made += 2

    # -- glass display kiosks down the middle, and a blank band hanging across the end of the alley
    g, gk = Geo(), Geo()
    nk = max(0, int(A("kiosks", 2) or 0))
    xm = (ax0 + ax1) / 2
    for i in range(nk):
        yk = y_in + 1.2 + (y_back - y_in - 2.4) * (i + 0.5) / nk
        O, U, N = (xm, yk - 0.7), (0.0, 1.0), (1.0, 0.0)
        g.box(O, U, N, 0.0, 1.4, -0.3, 0.3, st, st + 0.14, m_frame)                        # dark plinth
        g.box(O, U, N, 0.04, 1.36, -0.26, 0.26, st + 0.5, st + 0.53, m_shelf)               # shelf
        for u0, u1, n0, n1 in ((0.0, 1.4, 0.27, 0.3), (0.0, 1.4, -0.3, -0.27), (0.0, 0.03, -0.3, 0.3), (1.37, 1.4, -0.3, 0.3)):
            g.box(O, U, N, u0, u1, n0, n1, st + 1.02, st + 1.05, mat["white"])               # white top rim
        P = lambda u, n, z: (O[0] + U[0] * u + N[0] * n, O[1] + U[1] * u + N[1] * n, z)
        z0, z1 = st + 0.14, st + 1.02
        for a_, b_ in (((0.0, 0.3), (1.4, 0.3)), ((1.4, -0.3), (0.0, -0.3)), ((1.4, 0.3), (1.4, -0.3)), ((0.0, -0.3), (0.0, 0.3))):
            face(gk, [P(*a_, z0), P(*b_, z0), P(*b_, z1), P(*a_, z1)], m_kglass)
        face(gk, [P(0.0, 0.3, st + 1.04), P(1.4, 0.3, st + 1.04), P(1.4, -0.3, st + 1.04), P(0.0, -0.3, st + 1.04)], m_kglass)
    if A("end_sign", True):
        yb = y_back - 0.3
        O, U, N = (ax0 + 0.5, yb), (1.0, 0.0), (0.0, -1.0)
        g.box(O, U, N, 0.0, w - 1.0, -0.03, 0.03, st + 2.7, st + 3.15, m_blank)
        for u_ in (0.4, w - 1.4):
            beam(g, (O[0] + u_, yb, st + 3.15), (O[0] + u_, yb, zc), 0.02, mat["steel"])
    g.build(f"INT_{k}_AlleyFittings", flr_ob, coll, props)
    gk.build(f"INT_{k}_AlleyKioskGlass", flr_ob, coll, props)
    made += 2
    print(f"interior_kit: entrance alley on floor {k}: {w:.1f} x {y_back - y_front:.1f} m, {n_lamp} lamps, {nk} kiosks")
    return made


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

    # ---- the entrance alley behind the main door (owner photos 2026-12-22)
    for f in floors:
        if f.get("entrance") and f["key"] in flr:
            n_obj += build_alley(f, flr[f["key"]], coll, S, st, mat, props)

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
