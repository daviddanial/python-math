"""Blender check: import the building GLB + the Sculta surroundings GLB and verify them.

    blender -b --factory-startup -P scripts/check_surroundings_blender.py -- \
        <building.glb> <surroundings.glb> <render.png>

Checks: both files load, mesh/vertex counts, bounding boxes, the building sits inside the
surroundings frame, no NaN bounds. Renders a quick preview (Cycles CPU, 24 samples).
"""
import sys
import bpy
from mathutils import Vector

args = sys.argv[sys.argv.index("--") + 1:]
building, surroundings, out_png = args[0], args[1], args[2]

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=building)
b_objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
b_pieces = len(b_objs)


def bounds(objs):
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for o in objs:
        for c in o.bound_box:
            w = o.matrix_world @ Vector(c)
            lo = Vector((min(lo[i], w[i]) for i in range(3)))
            hi = Vector((max(hi[i], w[i]) for i in range(3)))
    return lo, hi


blo, bhi = bounds(b_objs)

before = set(bpy.context.scene.objects)
bpy.ops.import_scene.gltf(filepath=surroundings)
s_objs = [o for o in bpy.context.scene.objects if o not in before and o.type == "MESH"]
slo, shi = bounds(s_objs)

print("BLD pieces:", b_pieces, " bbox:", [round(v, 1) for v in blo], "..", [round(v, 1) for v in bhi])
print("SUR pieces:", len(s_objs), " bbox:", [round(v, 1) for v in slo], "..", [round(v, 1) for v in shi])
ok = True
for i, ax in enumerate("xy"):
    if not (slo[i] <= blo[i] and shi[i] >= bhi[i]):
        print("BAD: surroundings do not enclose building on", ax)
        ok = False
if not (slo[2] <= blo[2] + 0.5):
    print("BAD: surroundings ground is above the building base")
    ok = False
if any(abs(v) > 1e4 for v in list(blo) + list(bhi) + list(slo) + list(shi)):
    print("BAD: absurd bounds")
    ok = False
verts = sum(len(o.data.vertices) for o in s_objs)
tris = sum(len(o.data.polygons) for o in s_objs)
print("SUR vertices:", verts, "faces:", tris)
print("RESULT:", "PASS" if ok else "FAIL")

# --- quick preview render ---
scene = bpy.context.scene
cam_data = bpy.data.cameras.new("cam")
cam = bpy.data.objects.new("cam", cam_data)
scene.collection.objects.link(cam)
cam.location = (95, -100, 85)
direction = Vector((40, 17, 6)) - cam.location
cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
scene.camera = cam
sun_data = bpy.data.lights.new("sun", "SUN")
sun_data.energy = 4
sun = bpy.data.objects.new("sun", sun_data)
sun.rotation_euler = (0.9, 0.2, 0.6)
scene.collection.objects.link(sun)
scene.render.engine = "CYCLES"
scene.cycles.samples = 24
scene.cycles.device = "CPU"
scene.render.resolution_x = 900
scene.render.resolution_y = 640
scene.render.filepath = out_png
bpy.ops.render.render(write_still=True)
print("RENDER:", out_png)
sys.exit(0 if ok else 1)
