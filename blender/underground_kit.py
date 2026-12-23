"""The underground floor's street side and its stores (DESTABET).

Run after blender/facade_kit.py, before blender/interior_kit.py, on the same .blend:
  python blender/underground_kit.py --blend 3d-build/medhanialem.blend --layout 3d-build/layout.json \
      --spec projects/medhanialem/facade_spec.yaml

Only for a plan with a floor below the street (rough_spec `floors:` key b1) and `underground:` in the facade spec.
Between the building and the pavement the ground is open down to that floor: a sunken walk in front of its shops, partly
under the ground-floor gallery, with a stair down from the street every `stair_every` metres. Each stair starts on a
landing that is also the bridge to the ground-floor shops. The corridor behind the shops and the back units are stores.
  INT_b1_Walk             the sunken walk, the retaining wall with its stone edge, end walls
  INT_b1_Railings, INT_b1_RailGlass     steel-and-glass railing along the pavement and the bridges
  INT_b1_StreetStair_<n>  one stair with its railing; extras for the person view: see blender/stairs.py
  INT_ground_Bridges      the landings
  INT_b1_Walls            the outer walls of the floor, INT_b1_Racks shelves with boxes, INT_b1_Lights ceiling lights
INT_ objects have kind="interior": they stay when the facade is hidden, and a click goes through them; only the stairs
(extra `path`) and what one can stand on (extra `stand`: the walk, the landings) take one while walking.
BLD_ gets the extra `ground_opening` (JSON: list of outlines, plan metres): the viewer cuts the ground open there.
The shop fronts (SHOP_BASEMENT_<nn>) are made by facade_kit.py. No brand text anywhere.
"""
import argparse
import json
import math
import os
import random
import sys

import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from facade_kit import (Geo, Spec, StreetStairs, beam, cut_runs, divide, frame, load_spec, material, miter_normals,  # noqa: E402
                        offset, s_on, signed_area)
from front_curve import length, point_at, smooth_path, sub_path  # noqa: E402  (facade_kit put cad/ on the path)
from stairs import flight, guard, walk_props  # noqa: E402

TAG = {"underground_kit": 1}


def entrance_span(layout, R, S):
    """The main door's bridge, in metres along R (as facade_kit.build_entrance makes it)."""
    f = next((f for f in layout["floors"] if f.get("entrance")), None)
    if not f:
        return None
    cx, w = float(f["entrance"]["centre_x_m"]), float(f["entrance"]["width_m"])
    ov = float(S.sub("entrance")("step_overhang", 1.0))
    front = [p for p in f["entrance"]["alley"] if p[1] < sum(q[1] for q in f["entrance"]["alley"]) / len(f["entrance"]["alley"])]
    a = min(front, key=lambda p: abs(p[0] - (cx - w / 2)) + p[1] * 0.01)
    b = min(front, key=lambda p: abs(p[0] - (cx + w / 2)) + p[1] * 0.01)
    return s_on(R, a) - ov, s_on(R, b) + ov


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
    P = S.sub("podium")
    raw = [tuple(map(float, q)) for q in P("front_path")]
    R = smooth_path(raw, 0.5) if P("front_smooth", True) else raw
    for ob in list(bpy.data.objects):   # earlier output
        if ob.get("underground_kit"):
            bpy.data.objects.remove(ob, do_unlink=True)
    W = StreetStairs(S, layout, R, entrance_span(layout, R, S))
    Spec.log.clear()
    U = S.sub("underground")
    bld = next(o for o in bpy.data.objects if o.name.startswith("BLD_"))
    if not W.on:
        if "ground_opening" in bld.keys():
            del bld["ground_opening"]
        print("underground_kit: no floor below the street in this plan - nothing to do")
        return
    coll = bpy.data.collections.get("UNDERGROUND_KIT") or bpy.data.collections.new("UNDERGROUND_KIT")
    if coll.name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(coll)
    flr = {o.get("floor_key"): o for o in bpy.data.objects if o.name.startswith("FLR_")}
    k, st = W.key, float(layout["slab_thickness_m"])
    z_f = float(W.floor["elevation_m"])                         # objects under FLR_b1: heights are from its own zero
    Z = lambda z: z - z_f
    zb = W.bottom
    get = bpy.data.materials.get
    stone = material("MAT_STAIR_STONE", U("stone", "#8d8982"), 0.0, 0.55)
    nose = material("MAT_STAIR_NOSE", "#33322f", 0.0, 0.7)
    pave = material("MAT_WALK_PAVING", U("paving", "#aaa69d"), 0.0, 0.7)
    wall = get("MAT_WALL_RENDER") or material("MAT_WALL_RENDER", "#cbc6be", 0.0, 0.85)
    white = material("MAT_INT_WHITE", "#f1f1ee", 0.0, 0.55)
    steel = get("MAT_STEEL") or material("MAT_STEEL", "#c4c9ce", 1.0, 0.22)
    glass = get("MAT_RAILING_GLASS") or material("MAT_RAILING_GLASS", "#a9c4c0", 0.0, 0.02, 0.16, double=True)
    light = get("MAT_DOWNLIGHT") or material("MAT_DOWNLIGHT", "#fff6e0", 0.0, 0.5, emission=6.0)
    rack = material("MAT_RACK_STEEL", "#4a5560", 0.5, 0.5)
    boxes = [material("MAT_BOX_CARD", "#b08a5b", 0.0, 0.85), material("MAT_BOX_BLUE", "#5d7f9c", 0.0, 0.7)]
    props = dict(TAG, kind="interior", clickable=False)

    set_in = -float(P("shop_setback", 2.5))                      # the shops' line under the gallery
    cope_z, rh = float(U("coping_top", 0.4)), float(U("railing_height", 1.05))
    street = float(U("pavement_z", 0.25))
    d1, d2 = W.d1, W.d1 + W.cope
    Rw = sub_path(R, W.s0, W.s1)
    nw = miter_normals(Rw)

    # ---- the walk, the retaining wall and its stone edge (open at the landings and at the main door)
    g = Geo()
    g.solid(Rw, nw, set_in - 0.02, d1, Z(zb - st), Z(zb), pave)
    g.solid(Rw, nw, d1, d2, Z(zb - st), Z(W.top - 0.26), wall)
    ent = W.entrance
    gaps = [(W.on_R(q["l0"]), W.on_R(q["l1"])) for q in W.stairs] + ([(W.on_R(ent[0]), W.on_R(ent[1]))] if ent else [])
    edge = cut_runs(Rw, [(s_on(Rw, point_at(R, a)[0]), s_on(Rw, point_at(R, b)[0])) for a, b in gaps])
    for q in edge:
        n = miter_normals(q)
        g.solid(q, n, d1, d2, Z(W.top - 0.26), Z(cope_z - 0.08), wall)
        g.solid(q, n, d1 - 0.03, d2 + 0.03, Z(cope_z - 0.08), Z(cope_z), stone)
    for s_, sgn in ((W.s0, -1), (W.s1, 1)):                      # the two ends of the walk
        p, t = point_at(R, s_)
        N = (t[1], -t[0])
        a, b = sorted((0.0, 0.25 * sgn))
        g.box(p, t, N, a, b, set_in - 0.02, 0.1, Z(zb - st), Z(0.0), wall)
        g.box(p, t, N, a, b, 0.1, d2, Z(zb - st), Z(cope_z), wall)
        g.box(p, t, N, a - 0.02, b + 0.02, 0.1, d2 + 0.03, Z(cope_z), Z(cope_z + 0.04), stone)
    for s_ in divide(W.s0 + 1.2, W.s1 - 1.2, 3.2):                # low lights along the wall
        p, t = point_at(R, s_)
        N = (-t[1], t[0])
        o = (p[0] - N[0] * d1, p[1] - N[1] * d1)
        g.box(o, (-t[0], -t[1]), N, -0.12, 0.12, 0.0, 0.03, Z(zb + 0.45), Z(zb + 0.53), light)
    stand = dict(props, stand=1)                                 # one can stand on it: a click there is a place to walk to
    g.build(f"INT_{k}_Walk", flr[k], coll, stand)

    # ---- railings: along the pavement on the stone edge, across both ends, and at the landings
    r, rg = Geo(), Geo()
    r_h = street + rh - cope_z
    ground = lambda q, z: (q[0], q[1], Z(z))
    for q in edge:
        line = offset(q, miter_normals(q), (d1 + d2) / 2)
        cuts = divide(0.0, length(line), 1.6)
        guard(r, rg, [ground(point_at(line, c)[0], cope_z) for c in cuts], steel, glass, rh=r_h, every=9.0)
    for s_ in (W.s0, W.s1):
        p, t = point_at(R, s_)
        N = (t[1], -t[0])
        o = 0.12 if s_ == W.s1 else -0.12
        guard(r, rg, [ground((p[0] + t[0] * o + N[0] * d, p[1] + t[1] * o + N[1] * d), cope_z) for d in (0.0, (d1 + d2) / 2)],
              steel, glass, rh=r_h)
    d_in = d1 - W.sw                                              # the stairs' edge towards the building
    b_ = Geo()
    for i, q in enumerate(W.stairs):
        l0, l1, f0, f1, way = q["l0"], q["l1"], q["f0"], q["f1"], q["dir"]
        # -- the landing: a bridge from the pavement to the gallery of the ground floor
        steps = [l0 + (l1 - l0) * j / 3 for j in range(4)]
        A, B = [W.at(s_, 0.08) for s_ in steps], [W.at(s_, d2) for s_ in steps]
        for j in range(3):
            for z_, up in ((W.top, True), (W.top - 0.26, False)):
                pts = [(*A[j], z_), (*B[j], z_), (*B[j + 1], z_), (*A[j + 1], z_)]
                b_.face(pts if up else pts[::-1], stone)
        for s_, sgn in ((l0, -1), (l1, 1)):
            a, b = W.at(s_, 0.08), W.at(s_, d2)
            pts = [(*a, W.top - 0.26), (*b, W.top - 0.26), (*b, W.top), (*a, W.top)]
            b_.face(pts if sgn < 0 else pts[::-1], stone)
        a, b = W.at(l0, d2), W.at(l1, d2)
        b_.face([(*a, W.top - 0.26), (*b, W.top - 0.26), (*b, W.top), (*a, W.top)], stone)
        far = l0 + 0.04 if way > 0 else l1 - 0.04
        near = f0 - 0.04 * way
        guard(r, rg, [ground(W.at(far, d), W.top) for d in (-0.1, d2 - 0.05)], steel, glass, rh=rh)
        guard(r, rg, [ground(W.at(near, d), W.top) for d in (-0.1, d_in + 0.05)], steel, glass, rh=rh)
        # -- the flight, foot first, on the lane along the retaining wall (each step follows the curve)
        n = W.risers
        at = [f1 + (f0 - f1) * j / (n - 1) for j in range(n)]
        A, B = [W.at(s_, d_in) for s_ in at], [W.at(s_, d1 - 0.005) for s_ in at]
        s_g, s_r = Geo(), Geo()
        rise = (W.top - W.bottom) / n
        flight(s_g, A, B, Z(W.bottom), rise, stone, nose)
        inner = [(*W.at(s_, d_in + 0.05), Z(W.bottom + (j + 1) * rise)) for j, s_ in enumerate(at)]
        guard(s_g, s_r, [inner[j] for j in sorted({0, n // 3, 2 * n // 3, n - 1})], steel, glass, rh=rh - 0.1)
        hand = [(*W.at(s_, d1 - 0.07), Z(W.bottom + (j + 1) * rise + 0.9)) for j, s_ in enumerate(at)]
        for p0, p1 in ((0, n // 2), (n // 2, n - 1)):
            beam(s_g, hand[p0], hand[p1], 0.045, steel)
        mid = lambda s_, z: (*W.at(s_, d1 - W.sw / 2), z)
        path = [mid(f1 + 0.45 * way, W.bottom)] + [mid(at[j], W.bottom + (0 if j == 0 else (j + 1) * rise)) for j in (0, 5, 10, 15, n - 1)] \
            + [mid(f0 - 0.6 * way, W.top)]
        p_ = walk_props(props, f"street_{i + 1}", k, "ground", path)
        s_g.build(f"INT_{k}_StreetStair_{i + 1}", flr[k], coll, p_)
        s_r.build(f"INT_{k}_StreetStairGlass_{i + 1}", flr[k], coll, props)
    r.build(f"INT_{k}_Railings", flr[k], coll, props)
    rg.build(f"INT_{k}_RailGlass", flr[k], coll, props)
    if W.stairs:
        b_.build("INT_ground_Bridges", flr["ground"], coll, stand)
    else:
        b_.bm.free()

    # ---- the floor's outer walls, everywhere but behind the sunken walk
    ring = [tuple(q) for q in W.floor["footprint"]]
    ring = ring if signed_area(ring) > 0 else ring[::-1]
    pts = []
    for a, b in zip(ring, ring[1:] + ring[:1]):
        m = max(1, int(math.dist(a, b) / 0.5))
        pts += [(a[0] + (b[0] - a[0]) * j / m, a[1] + (b[1] - a[1]) * j / m) for j in range(m)]

    def open_side(a, b):
        c = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
        s_ = s_on(R, c)
        return W.s0 + 0.05 < s_ < W.s1 - 0.05 and math.dist(c, point_at(R, s_)[0]) < -set_in + 0.4
    runs, cur = [], None
    for a, b in zip(pts, pts[1:] + pts[:1]):
        if open_side(a, b):
            cur = None
        elif cur:
            cur.append(b)
        else:
            cur = [a, b]
            runs.append(cur)
    if len(runs) > 1 and runs[0][0] == runs[-1][-1]:
        runs[0] = runs.pop() + runs[0][1:]
    g = Geo()
    for q in runs:
        q2 = [q[0]] + [b for a, b, c in zip(q, q[1:], q[2:]) if abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) > 1e-4] + [q[-1]]
        g.solid(q2, miter_normals(q2), 0.0, 0.25, 0.0, Z(-0.01), white, m_out=wall)
    g.build(f"INT_{k}_Walls", flr[k], coll, props)

    # ---- the stores: racks with boxes down the middle of the corridor, lights under the ceiling
    common = max(W.floor["common"], key=lambda c: abs(signed_area([tuple(q) for q in c])), default=None)
    n_rack = 0
    if common:
        K = U.sub("racks")
        x0, x1 = float(K("from_x_m", 26.0)), float(K("to_x_m", 64.0))
        ym = float(K("centre_y_m", 18.3))
        g, gl = Geo(), Geo()
        rnd = random.Random(5)
        long_, deep, high = 2.4, 0.55, 2.2
        x = x0
        while x + long_ <= x1:
            for y in (ym - deep - 0.05, ym + 0.05):
                n_rack += 1
                o = (x, y)
                bx = lambda u0, u1, v0, v1, z0, z1, m: g.box(o, (1.0, 0.0), (0.0, 1.0), u0, u1, v0, v1, st + z0, st + z1, m)
                for u_ in (0.0, long_ - 0.05):
                    for v_ in (0.0, deep - 0.05):
                        bx(u_, u_ + 0.05, v_, v_ + 0.05, 0.0, high, rack)
                for j in range(3):
                    z_ = 0.15 + j * 0.72
                    bx(0.0, long_, 0.0, deep, z_, z_ + 0.04, rack)
                    u_ = 0.1
                    while u_ < long_ - 0.45:
                        w_ = rnd.uniform(0.35, 0.65)
                        if rnd.random() < 0.72 and u_ + w_ < long_ - 0.08:
                            bx(u_, u_ + w_, 0.06, deep - rnd.uniform(0.05, 0.14), z_ + 0.04, z_ + 0.04 + rnd.uniform(0.25, 0.5), boxes[rnd.random() < 0.3])
                        u_ += w_ + rnd.uniform(0.05, 0.3)
            x += long_ + 0.12 + (1.6 if n_rack % 8 == 0 else 0.0)      # a way through after every fourth pair
        xs = [q[0] for q in common]
        for y in (ym - 3.4, ym + 3.4):
            for x_ in divide(max(min(xs) + 3, 6.0), max(xs) - 6, 4.0):
                gl.box((x_, y), (1.0, 0.0), (0.0, 1.0), -0.6, 0.6, -0.07, 0.07, Z(-0.09), Z(-0.02), white)
                gl.hquad((x_, y), (1.0, 0.0), (0.0, -1.0), -0.58, 0.58, -0.05, 0.05, Z(-0.095), light, up=False)
        g.build(f"INT_{k}_Racks", flr[k], coll, props)
        gl.build(f"INT_{k}_Lights", flr[k], coll, props)

    # ---- where the ground must be open (the viewer's surroundings are flat ground)
    out = offset(pts, miter_normals(pts, closed=True), 0.2)
    band = offset(Rw, nw, set_in - 0.4) + offset(Rw, nw, d2 - 0.1)[::-1]
    r2 = lambda ring_: [[round(c, 2) for c in q] for q in ring_]
    thin = lambda ring_: [q for i, q in enumerate(ring_) if abs((q[0] - ring_[i - 1][0]) * (ring_[(i + 1) % len(ring_)][1] - q[1])
                                                               - (q[1] - ring_[i - 1][1]) * (ring_[(i + 1) % len(ring_)][0] - q[0])) > 1e-3]
    bld["ground_opening"] = json.dumps([r2(thin(out)), r2(band)], separators=(",", ":"))

    path_out = bpy.path.abspath(args.out_blend or bpy.data.filepath)
    bpy.ops.wm.save_as_mainfile(filepath=path_out)
    print(f"OK: underground street side added ({len(W.stairs)} stairs from the street, {W.risers} steps each, walk "
          f"{W.s1 - W.s0:.0f} m long, {n_rack} racks) -> {path_out}")


if __name__ == "__main__":
    main()
