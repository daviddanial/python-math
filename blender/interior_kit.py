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
  INT_<floor>_Hall*        the same, two floors high, where the plan has an opening over it (rough_spec entrance.hall_to_y_m)
  INT_<floor>_Stair_<id>   the stairs of the plan (rough_spec `stairs:`) from this floor to the next, INT_<floor>_StairRail
                           the railings round their openings; extras for the person view: blender/stairs.py
  INT_<floor>_ShopColumns  columns inside the big shops and the underground (interior.shop_columns)
UNIT_ objects get the extra `keep` (JSON [[x0, y0, x1, y1], ...], plan metres): stairs and columns in the shop, where the
viewer must not put furniture.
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
from stairs import flight, guard, walk_props  # noqa: E402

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


def inside_ring(pt, ring):
    x, y, c = pt[0], pt[1], False
    for i in range(len(ring)):
        (x1, y1), (x2, y2) = ring[i - 1], ring[i]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / ((y2 - y1) or 1e-12) + x1:
            c = not c
    return c


def build_hall(lo, hi, flr, coll, S, st, ftf, mat, props):
    """The entrance hall where it is two floors high (owner photo 2 of 2026-12-22): lamps on long cables under the
    upper ceiling, glass shop fronts one above the other down both sides, and across the end the edge of the upper
    floor: a blank band with a steel-and-glass balustrade. Behind it, on both floors, the way to the stair and to the
    glass door at the back. `lo`, `hi`: the two layout floors."""
    A = S.sub("entrance").sub("alley")
    kl, kh = lo["key"], hi["key"]
    poly = [tuple(q) for q in lo["entrance"]["alley"]]
    hall = [tuple(q) for q in next(o["polygon"] for o in hi["openings"] if o["kind"] == "hall")]
    ax0, ax1 = min(q[0] for q in poly), max(q[0] for q in poly)
    y_hall = max(q[1] for q in hall)
    front = lambda x_: min(q[1] for q in poly if abs(q[0] - x_) < 0.05)
    back = lambda x_: max(q[1] for q in poly if abs(q[0] - x_) < 0.05)
    recess = float(S.sub("entrance")("recess", 1.5))
    y_in = max(front(ax0), front(ax1)) + recess + 0.15
    y_back = min(back(ax0), back(ax1)) - 0.1
    in_alley = lambda c: ax0 - 0.02 < sum(q[0] for q in c) / len(c) < ax1 + 0.02
    strips = lambda f: [[tuple(q) for q in c] for c in f["common"] if in_alley(c)]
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
    get = bpy.data.materials.get
    m_blank = get("MAT_SIGN_BLANK_LIGHT") or material("MAT_SIGN_BLANK_LIGHT", "#f2efe8", 0.0, 0.5, emission=0.2)
    m_frame = get("MAT_ALU_FRAME") or material("MAT_ALU_FRAME", "#2b2f33", 0.8, 0.35)
    m_sglass = get("MAT_SHOP_GLASS") or material("MAT_SHOP_GLASS", "#7f979b", 0.3, 0.03, 0.45)
    tile = float(A("floor_tile", 0.9))
    zl, zh = float(lo["elevation_m"]), float(hi["elevation_m"])
    zc = ftf - 0.04                                             # just under the next floor's slab
    n = 0

    # -- floors: black-and-white squares below; ceilings: under the upper floor, and under the floor above that
    g = Geo()
    for c in strips(lo):
        face(g, [(x, y, st + 0.04) for x, y in (c if signed_area(c) > 0 else c[::-1])], m_check)
    ob = g.build(f"INT_{kl}_AlleyFloor", flr[kl], coll, props)
    planar_uv(ob, 2 * tile, ((ax0 + ax1) / 2, y_in))
    g, g2 = Geo(), Geo()
    for c in strips(hi):
        c = c if signed_area(c) > 0 else c[::-1]
        face(g, [(x, y, zc) for x, y in c][::-1], mat["white"])
        face(g2, [(x, y, zc) for x, y in c][::-1], mat["white"])
    face(g2, [(x, y, zc) for x, y in (hall if signed_area(hall) > 0 else hall[::-1])][::-1], mat["white"])
    g.build(f"INT_{kl}_AlleyCeiling", flr[kl], coll, props)
    g2.build(f"INT_{kh}_HallCeiling", flr[kh], coll, props)
    n += 3

    # -- lamps: on long cables in the high part, close under the ceilings behind it
    rows, sp = max(1, int(A("lamp_rows", 2))), float(A("lamp_spacing", 3.0))
    keep_off = [o["polygon"] for o in lo.get("openings", []) + hi.get("openings", []) if o["kind"] == "stair"]
    near_stair = lambda x_, y_: any(min(q[0] for q in o) - 0.4 < x_ < max(q[0] for q in o) + 0.4 and
                                    min(q[1] for q in o) - 0.4 < y_ < max(q[1] for q in o) + 0.4 for o in keep_off)
    n_lamp = 0
    for k, y0, y1, drop in ((kh, y_in + 0.9, y_hall - 1.0, float(A("hall_lamp_drop", 1.9))),
                            (kl, y_hall + 1.0, y_back - 1.0, 0.45), (kh, y_hall + 1.0, y_back - 1.0, 0.45)):
        g = Geo()
        for ri in range(rows):
            x = ax0 + (ax1 - ax0) * (ri + 0.5) / rows
            for y in divide(y0, y1, sp):
                if y > y_hall and near_stair(x, y):
                    continue
                g.box((x, y), (1.0, 0.0), (0.0, -1.0), -0.16, 0.16, -0.16, 0.16, zc - 0.2, zc, m_box)
                z_rim = zc - 0.2 - drop
                beam(g, (x, y, zc - 0.2), (x, y, z_rim + 0.28), 0.022, mat["steel"])
                dome(g, (x, y), 0.3, 0.3, z_rim, m_shades[n_lamp % len(m_shades)], mat["lamp"], seg=12, rings=3)
                n_lamp += 1
        ob = g.build(f"INT_{k}_{'HallLamps' if y1 < y_hall else 'AlleyLamps'}", flr[k], coll, props, weld=True)
        smooth_shade(ob)
        n += 1

    # -- glass shop fronts down both sides on both floors; near the door one blank panel on a white wall
    side_panel, pl = str(A("wall_panel", "right") or "none"), float(A("wall_panel_length", 3.6))
    for k in (kl, kh):
        gf, gg = Geo(), Geo()
        for side in ("left", "right"):
            x = ax0 + 0.05 if side == "left" else ax1 - 0.05
            y0 = y_in if k == kl else front(ax0 if side == "left" else ax1) + 0.25
            zt = zc
            if k == kl and side == side_panel:
                a_, b_ = ((x, y0), (x, y0 + pl + 0.4)) if side == "left" else ((x, y0 + pl + 0.4), (x, y0))
                O, U, N, L = frame(a_, b_)
                gf.box(O, U, N, 0.0, L, -0.06, 0.02, st, zt + 0.04, mat["white"])
                gf.box(O, U, N, 0.2, L - 0.2, 0.02, 0.07, st + 1.1, st + 3.05, m_frame)
                gf.box(O, U, N, 0.24, L - 0.24, 0.07, 0.09, st + 1.14, st + 3.01, m_blank)
                y0 += pl + 0.4
            a_, b_ = ((x, y0), (x, y_back)) if side == "left" else ((x, y_back), (x, y0))
            O, U, N, L = frame(a_, b_)
            cuts = divide(0.0, L, 1.8)
            for i in range(len(cuts) - 1):
                u0, u1 = cuts[i], cuts[i + 1]
                gf.box(O, U, N, u0, u0 + 0.06, -0.05, 0.05, st, zt, m_frame)
                for z0, z1 in ((st, st + 0.08), (st + 2.55, st + 2.61), (st + 2.95, st + 3.01)):
                    gf.box(O, U, N, u0 + 0.06, u1, -0.04, 0.04, z0, z1, m_frame)
                gg.quad(O, U, N, u0 + 0.06, u1, 0.0, st + 0.08, st + 2.95, m_sglass)
            gf.box(O, U, N, L - 0.06, L, -0.05, 0.05, st, zt, m_frame)
            gf.box(O, U, N, 0.0, L, -0.03, 0.035, st + 3.01, zt + 0.04, m_blank)          # blank sign band
        if k == kh:                      # the edge of this floor along the high part: the line between the two fronts
            for x, sgn in ((ax0, 1), (ax1, -1)):
                g_y0 = front(x) + 0.05
                gf.box((x, g_y0), (0.0, 1.0), (float(sgn), 0.0), 0.0, y_hall - g_y0, 0.0, 0.12, -0.1, st, mat["white"])
        gf.build(f"INT_{k}_{'AlleyFronts' if k == kl else 'HallFronts'}", flr[k], coll, props)
        gg.build(f"INT_{k}_{'AlleyGlass' if k == kl else 'HallGlass'}", flr[k], coll, props)
        n += 2

    # -- across the end of the high part: the upper floor's edge with a blank band and a balustrade
    g, gg = Geo(), Geo()
    O, U, N = (ax0, y_hall), (1.0, 0.0), (0.0, -1.0)
    w = ax1 - ax0
    g.box(O, U, N, 0.0, w, -0.12, 0.06, -0.55, st, mat["white"])
    if A("end_sign", True):
        g.box(O, U, N, 0.5, w - 0.5, 0.06, 0.1, -0.46, 0.12, m_blank)
    guard(g, gg, [(ax0 + 0.05, y_hall + 0.06, st), (ax1 - 0.05, y_hall + 0.06, st)], mat["steel"], mat["rail"])
    g.build(f"INT_{kh}_HallEdge", flr[kh], coll, props)
    gg.build(f"INT_{kh}_HallRailGlass", flr[kh], coll, props)
    n += 2

    # -- glass display kiosks in the middle of the high part
    g, gk = Geo(), Geo()
    nk = max(0, int(A("kiosks", 2) or 0))
    xm = (ax0 + ax1) / 2
    for i in range(nk):
        yk = y_in + 0.9 + (y_hall - y_in - 0.9) * (i + 0.5) / nk
        O, U, N = (xm, yk - 0.7), (0.0, 1.0), (1.0, 0.0)
        g.box(O, U, N, 0.0, 1.4, -0.3, 0.3, st, st + 0.14, m_frame)
        g.box(O, U, N, 0.04, 1.36, -0.26, 0.26, st + 0.5, st + 0.53, m_shelf)
        for u0, u1, n0, n1 in ((0.0, 1.4, 0.27, 0.3), (0.0, 1.4, -0.3, -0.27), (0.0, 0.03, -0.3, 0.3), (1.37, 1.4, -0.3, 0.3)):
            g.box(O, U, N, u0, u1, n0, n1, st + 1.02, st + 1.05, mat["white"])
        P = lambda u, n_, z: (O[0] + U[0] * u + N[0] * n_, O[1] + U[1] * u + N[1] * n_, z)
        z0, z1 = st + 0.14, st + 1.02
        for a_, b_ in (((0.0, 0.3), (1.4, 0.3)), ((1.4, -0.3), (0.0, -0.3)), ((1.4, 0.3), (1.4, -0.3)), ((0.0, -0.3), (0.0, 0.3))):
            face(gk, [P(*a_, z0), P(*b_, z0), P(*b_, z1), P(*a_, z1)], m_kglass)
        face(gk, [P(0.0, 0.3, st + 1.04), P(1.4, 0.3, st + 1.04), P(1.4, -0.3, st + 1.04), P(0.0, -0.3, st + 1.04)], m_kglass)
    if nk:
        g.build(f"INT_{kl}_AlleyFittings", flr[kl], coll, props)
        gk.build(f"INT_{kl}_AlleyKioskGlass", flr[kl], coll, props)
        n += 2
    print(f"interior_kit: entrance hall on floors {kl} and {kh}: {w:.1f} m wide, high part {y_hall - y_in:.1f} m, {zh - zl + ftf:.1f} m high, "
          f"{y_back - y_in:.1f} m to the back door, {n_lamp} lamps")
    return n


def build_stairs(layout, flr, coll, I, st, mat, props):
    """The stairs of the plan (rough_spec `stairs:`), flight by flight, with a railing round each opening."""
    X = I.sub("stairs")
    rmax, rh = float(X("riser_max", 0.175)), float(X("railing_height", 1.0))
    dark = bpy.data.materials.get("MAT_GRANITE_BLACK") or material("MAT_GRANITE_BLACK", "#16171a", 0.0, 0.16)
    light = material("MAT_STAIR_STONE", "#8d8982", 0.0, 0.55)
    nose_d, nose_l = material("MAT_STAIR_EDGE", "#8a8c8e", 0.6, 0.4), material("MAT_STAIR_NOSE", "#33322f", 0.0, 0.7)
    D = {"left": (-1.0, 0.0), "right": (1.0, 0.0), "back": (0.0, 1.0), "front": (0.0, -1.0)}
    elev = {f["key"]: float(f["elevation_m"]) for f in layout["floors"]}
    n = 0
    for s in layout.get("stairs") or []:
        own = dict(props, unit=s["unit"]) if s.get("unit") else props      # a shop's own stair is shown with that shop
        x0, y0, x1, y1 = s["box"]
        d = D[s["first"]]
        along = abs(d[0]) > 0.5
        # u: metres in the first direction from the end one starts at; v: across, from the side of the first flight
        run, wide = (x1 - x0, y1 - y0) if along else (y1 - y0, x1 - x0)
        ou = (x1 if d[0] < 0 else x0) if along else (y1 if d[1] < 0 else y0)
        P = (lambda u, v: (ou + d[0] * u, y0 + v)) if along else (lambda u, v: (x0 + v, ou + d[1] * u))
        stone, nose = (dark, nose_d) if not s.get("unit") else (light, nose_l)
        for a, b in zip(s["floors"][:-1], s["floors"][1:]):
            if a not in flr:
                continue
            rise = elev[b] - elev[a]
            nr = max(2, math.ceil(rise / rmax - 1e-6))
            nr += nr % 2 if s["turns"] else 0
            r = rise / nr
            g, gg = Geo(), Geo()
            z3 = lambda q, z: (q[0], q[1], z)
            if s["turns"]:
                h, lane = nr // 2, (wide - 0.1) / 2
                mid_w = min(max(1.0, lane - 0.2), run - (h - 1) * 0.25)
                t = (run - mid_w) / (h - 1)
                va, vb = (0.0, lane), (wide - lane, wide)
                us = [i * t for i in range(h)]
                flight(g, [P(u, va[0]) for u in us], [P(u, va[1]) for u in us], st, r, stone, nose)
                zm = st + h * r                                         # the landing half way up
                c = [P(us[-1], 0.0), P(run, 0.0), P(run, wide), P(us[-1], wide)]
                for z_, up in ((zm, True), (zm - 0.2, False)):
                    q = [z3(p, z_) for p in (c if signed_area(c) > 0 else c[::-1])]
                    face(g, q if up else q[::-1], stone)
                cc = c if signed_area(c) > 0 else c[::-1]
                for p, q in zip(cc, cc[1:] + cc[:1]):
                    face(g, [z3(p, zm - 0.2), z3(q, zm - 0.2), z3(q, zm), z3(p, zm)], stone)
                ub = [us[-1] - i * t for i in range(h)]
                flight(g, [P(u, vb[0]) for u in ub], [P(u, vb[1]) for u in ub], zm, r, stone, nose, z_floor=st)
                hA = [z3(P(u, va[1] + 0.05), st + (i + 1) * r) for i, u in enumerate(us)]
                hB = [z3(P(u, vb[0] - 0.05), zm + (i + 1) * r) for i, u in enumerate(ub)]
                hO = [z3(P(u, 0.05), st + (i + 1) * r) for i, u in enumerate(us)]
                hR = [z3(P(u, wide - 0.05), zm + (i + 1) * r) for i, u in enumerate(ub)]
                guard(g, gg, [hA[0], hA[-1]], mat["steel"], mat["rail"], rh=rh - 0.1)
                guard(g, gg, [hB[0], hB[-1]], mat["steel"], mat["rail"], rh=rh - 0.1)
                guard(g, gg, [hO[0], hO[-1], z3(P(run - 0.05, 0.05), zm), z3(P(run - 0.05, wide - 0.05), zm), hR[0], hR[-1]],
                      mat["steel"], mat["rail"], rh=rh - 0.1)
                ma, mb, uo = (va[0] + va[1]) / 2, (vb[0] + vb[1]) / 2, us[-1] + mid_w / 2
                z_a, z_b = elev[a], elev[b]
                path = [z3(P(-0.45, ma), z_a + st), z3(P(0.0, ma), z_a + st), z3(P(us[-1], ma), z_a + zm), z3(P(uo, ma), z_a + zm),
                        z3(P(uo, mb), z_a + zm), z3(P(us[-1], mb), z_a + zm), z3(P(0.0, mb), z_b + st), z3(P(-0.45, mb), z_b + st)]
            else:
                t = run / (nr - 1)
                us = [i * t for i in range(nr)]
                flight(g, [P(u, 0.0) for u in us], [P(u, wide) for u in us], st, r, stone, nose)
                for v in (0.05, wide - 0.05):
                    h_ = [z3(P(u, v), st + (i + 1) * r) for i, u in enumerate(us)]
                    guard(g, gg, [h_[0], h_[-1]], mat["steel"], mat["rail"], rh=rh - 0.1)
                z_a, z_b, m = elev[a], elev[b], wide / 2
                path = [z3(P(-0.45, m), z_a + st), z3(P(0.0, m), z_a + st), z3(P(run, m), z_b + st), z3(P(run + 0.45, m), z_b + st)]
            g.build(f"INT_{a}_Stair_{s['id']}", flr[a], coll, walk_props(props, s["id"], a, b, path, s.get("unit")))
            gg.build(f"INT_{a}_StairGlass_{s['id']}", flr[a], coll, own)
            n += 2
        # railings round the opening on every floor it goes through: all round, but open where one steps on and off
        for k in s["through"]:
            if k not in flr:
                continue
            g, gg = Geo(), Geo()
            top = k == s["floors"][-1]
            q = lambda u, v: z3(P(u, v), st)
            o = 0.06
            if s["turns"]:
                lane = (wide - 0.1) / 2
                line = [q(0.0, -o), q(run + o, -o), q(run + o, wide + o), q(0.0, wide + o)]
                guard(g, gg, line, mat["steel"], mat["rail"], rh=rh)
                if top:                                     # no flight goes on from here: close that side too
                    guard(g, gg, [q(-o, -o), q(-o, lane + 0.05)], mat["steel"], mat["rail"], rh=rh)
            else:
                line = [q(run, -o), q(-o, -o), q(-o, wide + o), q(run, wide + o)]
                guard(g, gg, line, mat["steel"], mat["rail"], rh=rh)
            g.build(f"INT_{k}_StairRail_{s['id']}", flr[k], coll, own)
            gg.build(f"INT_{k}_StairRailGlass_{s['id']}", flr[k], coll, own)
            n += 2
    return n


def shop_columns(layout, flr, coll, size, xs, ys, st, unit_h, white, props):
    """White columns on the lines of the atrium's columns, inside the shops that go through the building and in the
    underground. Returns {unit number: [[x0, y0, x1, y1], ...]}: what stands in each shop (stairs too)."""
    keep, n = {}, 0
    stairs = layout.get("stairs") or []
    for f in layout["floors"]:
        k = f["key"]
        big = [u for u in f["units"] if u.get("use")]
        if k not in flr or not (big or f["elevation_m"] < -0.01):
            continue
        boxes = [s["box"] for s in stairs if k in s["floors"]]
        g, h = Geo(), size / 2
        n_k = 0
        for x in xs:
            for y in ys:
                r = [x - h, y - h, x + h, y + h]
                if any(b[0] - 0.9 < r[2] and b[2] + 0.9 > r[0] and b[1] - 0.9 < r[3] and b[3] + 0.9 > r[1] for b in boxes):
                    continue
                corners = [(x + dx, y + dy) for dx in (-h - 0.5, h + 0.5) for dy in (-h - 0.5, h + 0.5)]
                u = next((u for u in f["units"] if all(inside_ring(c, u["polygon"]) for c in corners)), None)
                if u is None and not any(all(inside_ring(c, q) for c in corners) for q in f["common"]):
                    continue
                g.box((x, y), (1.0, 0.0), (0.0, -1.0), -h, h, -h, h, st, st + unit_h - 0.01, white)
                n_k += 1
                if u:
                    keep.setdefault(u["number"], []).append(r)
        if n_k:
            g.build(f"INT_{k}_ShopColumns", flr[k], coll, props)
            n += 1
        else:
            g.bm.free()
        for u in f["units"]:
            for s in stairs:
                if s.get("unit") and s["unit"] in (u["number"], u.get("part_of")) and k in s["floors"]:
                    keep.setdefault(u["number"], []).append(list(s["box"]))
    return keep, n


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
        if ob.type != "MESH" or not ob.name.startswith("COMMON_") or m.name not in [s.name for s in ob.data.materials if s]:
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

    # ---- the entrance alley behind the main door (owner photos 2026-12-22), one floor high or two
    ent = [f for f in floors if f.get("entrance") and f["key"] in flr]
    if len(ent) > 1 and any(o["kind"] == "hall" for o in ent[1].get("openings", [])):
        n_obj += build_hall(ent[0], ent[1], flr, coll, S, st, ftf, mat, props)
    else:
        for f in ent:
            n_obj += build_alley(f, flr[f["key"]], coll, S, st, mat, props)

    # ---- the stairs, and the columns inside the big shops; what the viewer must keep free in each shop
    n_obj += build_stairs(layout, flr, coll, I, st, mat, props)
    size = float(I("shop_columns", 0.0) or 0.0)
    keep = {}
    if size and voids:
        void = voids[0]["atrium_void"]
        xs_, ys_ = [p[0] for p in void], [p[1] for p in void]
        rv_ = (max(ys_) - min(ys_)) / 2 if I("round_ends", True) else 0.0
        grid = divide(min(xs_) + rv_, max(xs_) - rv_, col_sp)
        grid = [grid[0] - (grid[1] - grid[0])] + grid + [grid[-1] + (grid[1] - grid[0])] if len(grid) > 1 else grid
        keep, n = shop_columns(layout, flr, coll, size, grid, (min(ys_) - col_off - col_sz / 2, max(ys_) + col_off + col_sz / 2),
                               st, float(layout["unit_height_m"]), mat["white"], props)
        n_obj += n
    for ob in bpy.data.objects:
        if ob.name.startswith("UNIT_"):
            if "keep" in ob.keys():
                del ob["keep"]
            r_ = keep.get(str(ob.get("unit_number")))
            if r_:
                ob["keep"] = json.dumps([[round(c, 2) for c in q] for q in r_], separators=(",", ":"))

    # ---- the underground's corridor is a store: plain grey floor instead of marble
    low = [f["key"] for f in floors if f["elevation_m"] < -0.01]
    m_store = material("MAT_STORE_FLOOR", "#9a9b98", 0.0, 0.8) if low else None
    for ob in bpy.data.objects:
        if m_store and ob.type == "MESH" and any(ob.name.startswith(f"COMMON_{k}_") for k in low):
            ob.data.materials.clear()
            ob.data.materials.append(m_store)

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
