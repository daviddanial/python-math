"""Build the semantic DESTABET building in Blender from layout.json (cad/dxf_to_layout.py) and export a GLB.

Run headless:
  blender -b -P blender/build_from_layout.py -- 3d-build/layout.json 3d-build/destabet_raw.glb [--blend 3d-build/destabet.blend] [--reference ai_blockout.glb]
or with the `bpy` pip module:
  python blender/build_from_layout.py 3d-build/layout.json 3d-build/destabet_raw.glb

Produces (MASTER_PROMPT_v2 §9.1):
  BLD_<CODE>                kind=building
  ├─ SHELL_Facade/Roof      kind=shell, clickable=false (glass box, hidden by default in the viewer)
  └─ FLR_<key>              kind=floor, floor_key   (empty at floor elevation)
     ├─ SLAB_<key>[_n]      floor slab (pieces around an open atrium), material MAT_FLR_<key> (click → floor)
     ├─ COMMON_<key>_<n>    corridors/common areas (click → floor)
     └─ UNIT_<number>       kind=unit, unit_number (string), material MAT_UNIT_<number>; part_of = the unit it belongs
                            to when a shop has a second floor (then it is no unit of its own in the app)
--reference imports an AI image-to-3D blockout into a REF collection (excluded from export) for visual comparison.
Rough layouts (cad/rough_to_layout.py, no AutoCAD) also get SHELL_Photo_<facing> planes textured with the
straightened facade photos, and extras geometry_source="rough" on BLD_ so the apps can say "approximate layout".
"""
import argparse
import json
import os
import sys

import bpy  # must come first: the pip `bpy` module only exposes bmesh after bpy is imported
import bmesh  # noqa: E402


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    ap = argparse.ArgumentParser()
    ap.add_argument("layout")
    ap.add_argument("out_glb")
    ap.add_argument("--blend", help="also save the .blend (for artists to refine by hand)")
    ap.add_argument("--reference", help="AI blockout GLB to import as a non-exported reference")
    return ap.parse_args(argv)


def material(name, rgba, roughness=0.6):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    if bpy.app.version < (5, 0, 0):  # node materials are always on from Blender 5
        m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Roughness"].default_value = roughness
    if rgba[3] < 1:
        bsdf.inputs["Alpha"].default_value = rgba[3]
        if hasattr(m, "surface_render_method"):   # Blender 4.2+
            m.surface_render_method = "BLENDED"
        else:
            m.blend_method = "BLEND"
    return m


def prism(name, polygon, z0, height, mat, parent, props=None):
    """Extrude a 2D polygon (list of [x, y], metres) from z0 to z0+height. Plan Y becomes Blender Y; Z is up."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    verts = [bm.verts.new((x, y, z0)) for x, y in polygon]
    face = bm.faces.new(verts)
    bmesh.ops.recalc_face_normals(bm, faces=[face])
    if face.normal.z > 0:          # make the bottom face point down before extruding up
        face.normal_flip()
    ext = bmesh.ops.extrude_face_region(bm, geom=[face])
    top = [g for g in ext["geom"] if isinstance(g, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, verts=top, vec=(0, 0, height))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = parent
    for k, v in (props or {}).items():
        obj[k] = v
    return obj


def photo_plane(photo, layout_dir, ground, top, parent, index=0):
    """A textured quad just outside the glass shell on one side of the building (kind=shell: hidden with the facade).
    photo bbox/z0/z1 (from rough_to_layout) place it on part of the building, e.g. only the podium or only the tower."""
    if photo.get("bbox"):
        x0, y0, x1, y1 = photo["bbox"]
    else:
        xs = [p[0] for p in ground["shell"]]
        ys = [p[1] for p in ground["shell"]]
        x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    z0, z1, e = photo.get("z0", 0.0), photo.get("z1", top), 0.03
    # corners bottom-left, bottom-right, top-right, top-left AS SEEN by someone standing outside that face
    side = photo["facing"]
    if side == "south":
        bl, br = (x0, y0 - e), (x1, y0 - e)
    elif side == "north":
        bl, br = (x1, y1 + e), (x0, y1 + e)
    elif side == "east":
        bl, br = (x1 + e, y0), (x1 + e, y1)
    else:  # west
        bl, br = (x0 - e, y1), (x0 - e, y0)
    name = f"SHELL_Photo_{side}" + (f"_{index + 1}" if index else "")
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([(*bl, z0), (*br, z0), (*br, z1), (*bl, z1)], [], [(0, 1, 2, 3)])  # CCW seen from outside
    uv = mesh.uv_layers.new(name="UVMap")
    for loop, coord in zip(mesh.loops, [(0, 0), (1, 0), (1, 1), (0, 1)]):
        uv.data[loop.index].uv = coord
    m = bpy.data.materials.new(name.replace("SHELL_Photo_", "MAT_SHELL_PHOTO_"))
    if bpy.app.version < (5, 0, 0):
        m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = 0.9
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(os.path.abspath(os.path.join(layout_dir, photo["file"])))
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    mesh.materials.append(m)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = parent
    obj["kind"], obj["clickable"], obj["facing"] = "shell", False, side
    return obj


def empty(name, parent=None, z=0.0, props=None):
    obj = bpy.data.objects.new(name, None)
    obj.empty_display_type = "PLAIN_AXES"
    obj.location.z = z
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = parent
    for k, v in (props or {}).items():
        obj[k] = v
    return obj


def main():
    a = parse_args()
    layout = json.load(open(a.layout, encoding="utf-8"))
    code = layout["building"]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = "METRIC"
    bpy.context.scene.unit_settings.scale_length = 1.0

    slab_t, unit_h = layout["slab_thickness_m"], layout["unit_height_m"]
    bld = empty(f"BLD_{code.upper()}", props={"kind": "building", "building_id": code, "schema_version": layout["schema_version"],
                                                 "geometry_source": layout.get("geometry_source", "cad")})
    if layout.get("left_out"):   # units of the app without a room in this plan (rough_to_layout init): tools/validate.mjs lets them pass
        bld["left_out"] = json.dumps(layout["left_out"], separators=(",", ":"))
    for k, v in (layout.get("place") or {}).items():   # front_bearing_deg, lat, lon, utc_offset: where the sun stands (web/src/three/sun.ts)
        bld[k] = float(v)
    common_mat = material("MAT_COMMON", (0.82, 0.82, 0.8, 1))

    top = 0.0
    for f in layout["floors"]:
        k = f["key"]
        z = f["elevation_m"]
        flr = empty(f"FLR_{k.capitalize() if k == 'ground' else k.upper()}", bld, z,          # FLR_Ground, FLR_1, FLR_B1
                    {"kind": "floor", "floor_key": k, "building_id": code, "clickable": True, "floor_name": f["name"]})
        slab_mat = material(f"MAT_FLR_{k}", (0.68, 0.7, 0.74, 1))
        for i, poly in enumerate(f.get("slabs") or [f["footprint"]]):   # several pieces when a floor has an open atrium
            prism(f"SLAB_{k}" if i == 0 else f"SLAB_{k}_{i + 1}", poly, 0.0, slab_t, slab_mat, flr)
        for i, c in enumerate(f["common"]):
            prism(f"COMMON_{k}_{i + 1}", c, slab_t, 0.02, common_mat, flr)
        for u in f["units"]:
            n = u["number"]
            prism(f"UNIT_{n}", u.get("polygon_inset") or u["polygon"], slab_t, unit_h,
                  material(f"MAT_UNIT_{n}", (0.8, 0.8, 0.8, 1)), flr,
                  {"kind": "unit", "unit_number": str(n), "floor_key": k, "building_id": code, "clickable": True,
                   # a shop on two floors: the upper part belongs to the unit below (rough_spec `part_of`), and how its front looks
                   **{key: str(u[key]) for key in ("part_of", "use") if u.get(key)}})
        top = max(top, z + layout["floor_to_floor_m"])

    glass = material("MAT_SHELL_GLASS", (0.55, 0.7, 0.85, 0.18), roughness=0.1)
    roof_mat = material("MAT_SHELL_ROOF", (0.35, 0.36, 0.4, 1))
    shell_props = {"kind": "shell", "clickable": False}
    ground = next((f for f in layout["floors"] if f["elevation_m"] > -0.01), layout["floors"][0])
    if layout.get("shell_segments"):   # stepped massing, e.g. a podium with a tower on part of it (rough_to_layout)
        for i, seg in enumerate(layout["shell_segments"]):
            prism("SHELL_Facade" if i == 0 else f"SHELL_Facade_{i + 1}", seg["polygon"], seg["z0"], seg["z1"] - seg["z0"], glass, bld, shell_props)
        for i, rf in enumerate(layout.get("roofs") or []):
            prism("SHELL_Roof" if i == 0 else f"SHELL_Roof_{i + 1}", rf["polygon"], rf["z"], 0.3, roof_mat, bld, shell_props)
    else:
        prism("SHELL_Facade", ground["shell"], 0.0, top, glass, bld, shell_props)
        prism("SHELL_Roof", ground["shell"], top, 0.3, roof_mat, bld, shell_props)

    seen_sides = {}
    for photo in layout.get("facade_photos") or []:
        idx = seen_sides.get(photo["facing"], 0)
        seen_sides[photo["facing"]] = idx + 1
        photo_plane(photo, os.path.dirname(os.path.abspath(a.layout)), ground, top, bld, idx)

    if a.reference:
        ref = bpy.data.collections.new("REF_AI_BLOCKOUT")
        bpy.context.scene.collection.children.link(ref)
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=a.reference)
        for o in set(bpy.data.objects) - before:
            for c in list(o.users_collection):
                c.objects.unlink(o)
            ref.objects.link(o)
        ref.hide_render = True
        bpy.context.view_layer.layer_collection.children["REF_AI_BLOCKOUT"].exclude = True  # never exported

    if a.blend:
        bpy.ops.wm.save_as_mainfile(filepath=bpy.path.abspath(a.blend))
    bpy.ops.export_scene.gltf(filepath=a.out_glb, export_format="GLB", export_extras=True, export_yup=True,
                              export_apply=True, use_visible=False, use_active_collection=False)
    n_units = sum(len(f["units"]) for f in layout["floors"])
    print(f"OK: exported {a.out_glb} with {len(layout['floors'])} floors and {n_units} units")


if __name__ == "__main__":
    main()
