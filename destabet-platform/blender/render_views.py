"""Check renders of a facade model (Cycles, CPU is fine): front, three-quarter, close-ups of the glass + aluminium and
of the shop fronts, plus the three photo viewpoints. Never changes the model: lights, ground, sky and cameras go in a
REF_RENDER collection that the export skips, and the .blend is not saved.

  python blender/render_views.py --blend 3d-build/medhanialem.blend --out 3d-build/renders [--samples 48] [--size 1600]
  blender -b 3d-build/medhanialem.blend -P blender/render_views.py -- --out 3d-build/renders
Views and cameras: projects/<name>/render_views.json if --views is given, else the Medhanialem defaults below.
"""
import argparse
import json
import math
import os
import sys

import bpy
from mathutils import Vector

VIEWS = {   # name: (camera position, look-at point, lens mm) in model metres (x along the front, y backwards, z up)
    "front":            ((40.0, -95.0, 16.0), (38.0, 12.0, 17.0), 30),
    "three_quarter":    ((96.0, -62.0, 14.0), (30.0, 12.0, 18.0), 28),
    "closeup_glass":    ((-9.0, -16.0, 27.0), (9.0, 6.0, 32.0), 40),
    "closeup_shops":    ((30.0, -6.5, 4.2), (30.5, 2.0, 3.0), 22),
    "photo1_below":     ((14.0, -36.0, 1.6), (34.0, 8.0, 22.0), 18),
    "photo2_roundabout": ((40.0, -62.0, 3.0), (34.0, 10.0, 17.0), 26),
    "photo3_corner_up": ((-5.0, -7.0, 1.6), (7.0, 6.0, 30.0), 15),   # left of the column, looking up-right
    "entrance_street":  ((19.5, -9.5, 1.5), (19.5, 3.0, 3.4), 19),
    "entrance_three_quarter": ((33.0, -13.0, 5.5), (19.5, 3.0, 3.5), 24),
    "alley_inside":     ((19.2, 5.3, 1.95), (19.8, 14.0, 3.2), 15),   # the hall behind the main door, two floors high, with the stair at its end
    "street_stairs":    ((36.0, -13.0, 7.5), (45.0, 3.5, -1.5), 26),  # down from the pavement to the underground shops
    "underground_walk": ((30.4, -1.3, -1.85), (38.0, 1.9, -1.9), 15), # along the underground shop fronts, a stair up to the pavement
}


def open_ground(rings, x0, x1, y0, y1, step=0.1):
    """Flat ground from (x0, y0) to (x1, y1) without what lies inside the outlines, in strips along x."""
    ys = [y for r in rings for _, y in r]
    lo, hi = min(ys), max(ys)
    rows = [(y0, lo), (hi, y1)] + [(lo + i * step, min(hi, lo + (i + 1) * step)) for i in range(math.ceil((hi - lo) / step))]
    quads = []
    for a, b in rows:
        y, spans = (a + b) / 2, []
        for r in rings:
            xs = sorted(p[0] + (q[0] - p[0]) * (y - p[1]) / (q[1] - p[1]) for p, q in zip(r, r[1:] + r[:1]) if (p[1] > y) != (q[1] > y))
            spans += zip(xs[::2], xs[1::2])
        x = x0
        for u, v in sorted(spans) + [(x1, x1)]:
            if u > x:
                quads.append([(x, a), (u, a), (u, b), (x, b)])
            x = max(x, v)
    return quads


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    ap = argparse.ArgumentParser()
    ap.add_argument("--blend")
    ap.add_argument("--out", required=True)
    ap.add_argument("--samples", type=int, default=48)
    ap.add_argument("--size", type=int, default=1600, help="image width in pixels (height = 9/16, close-ups 3/4)")
    ap.add_argument("--views", help="JSON file {name: [[x,y,z],[x,y,z],lens]} to override the default cameras")
    ap.add_argument("--only", help="comma-separated view names")
    ap.add_argument("--show-units", action="store_true", help="keep the coloured unit boxes (hidden by default)")
    a = ap.parse_args(argv)
    if a.blend:
        bpy.ops.wm.open_mainfile(filepath=a.blend)
    views = dict(VIEWS)
    if a.views:
        views.update({k: tuple(v) for k, v in json.load(open(a.views)).items()})
    if a.only:
        views = {k: v for k, v in views.items() if k in a.only.split(",")}
    os.makedirs(a.out, exist_ok=True)

    sc = bpy.context.scene
    ref = bpy.data.collections.new("REF_RENDER")
    sc.collection.children.link(ref)
    if not a.show_units:   # the boxes are the app's click targets; in a photo-like render they hide the shops
        for o in sc.objects:
            if o.name.startswith(("UNIT_", "COMMON_")):
                o.hide_render = True
    # ground + street
    rings = next((json.loads(o["ground_opening"]) for o in sc.objects if o.get("ground_opening")), [])
    quads = open_ground(rings, -260, 340, -280, 320) if rings else [[(-260, -280), (340, -280), (340, 320), (-260, 320)]]
    me = bpy.data.meshes.new("REF_Ground")
    me.from_pydata([(x, y, -0.02) for q in quads for x, y in q], [], [range(i * 4, i * 4 + 4) for i in range(len(quads))])
    g = bpy.data.objects.new("REF_Ground", me)
    gm = bpy.data.materials.new("REF_Asphalt")
    gm.use_nodes = True
    gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.09, 0.09, 0.095, 1)
    gm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.9
    g.data.materials.append(gm)
    ref.objects.link(g)
    # sun + sky (Addis, mid-morning, east-facing front)
    sun = bpy.data.objects.new("REF_Sun", bpy.data.lights.new("REF_Sun", "SUN"))
    sun.data.energy, sun.data.angle = 4.0, math.radians(1.0)
    sun.rotation_euler = (math.radians(50), 0, math.radians(-25))
    ref.objects.link(sun)
    w = bpy.data.worlds.new("REF_Sky")
    sc.world = w
    w.use_nodes = True
    nt = w.node_tree
    bg = nt.nodes["Background"]
    sky = nt.nodes.new("ShaderNodeTexSky")
    for t in ("MULTIPLE_SCATTERING", "NISHITA", "HOSEK_WILKIE", "PREETHAM"):
        try:
            sky.sky_type = t
            break
        except TypeError:
            continue
    if hasattr(sky, "sun_elevation"):
        sky.sun_elevation = math.radians(40)
        sky.sun_rotation = math.radians(115)
    nt.links.new(sky.outputs["Color"], bg.inputs["Color"])
    bg.inputs["Strength"].default_value = 0.35
    # renderer
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = a.samples
    sc.cycles.use_denoising = True
    sc.cycles.max_bounces = 6
    sc.cycles.transparent_max_bounces = 12
    try:
        sc.view_settings.view_transform = "AgX"
        sc.view_settings.look = "AgX - Medium High Contrast"
    except TypeError:
        pass
    sc.render.image_settings.file_format = "JPEG"
    sc.render.image_settings.quality = 90
    cam_data = bpy.data.cameras.new("REF_Cam")
    cam = bpy.data.objects.new("REF_Cam", cam_data)
    ref.objects.link(cam)
    sc.camera = cam
    cam_data.clip_end = 2000
    for name, (pos, look, lens) in views.items():
        cam.location = Vector(pos)
        d = Vector(look) - Vector(pos)
        cam.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
        cam_data.lens = lens
        close = name.startswith(("closeup", "photo3"))
        sc.render.resolution_x = a.size if not close else int(a.size * 0.75)
        sc.render.resolution_y = int(a.size * 9 / 16) if not close else int(a.size * 0.75 * 3 / 4)
        sc.render.filepath = os.path.join(a.out, f"{name}.jpg")
        bpy.ops.render.render(write_still=True)
        print("rendered", sc.render.filepath, flush=True)


if __name__ == "__main__":
    main()
