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
}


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
    bpy.ops.mesh.primitive_plane_add(size=600, location=(40, 20, -0.02))
    g = bpy.context.active_object
    g.name = "REF_Ground"
    gm = bpy.data.materials.new("REF_Asphalt")
    gm.use_nodes = True
    gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.09, 0.09, 0.095, 1)
    gm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.9
    g.data.materials.append(gm)
    for c in g.users_collection:
        c.objects.unlink(g)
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
