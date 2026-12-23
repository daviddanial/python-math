"""Validate, tag and export a HAND-MODELED .blend (artist path: AI blockout -> manual modeling in Blender).

Naming rules the artist follows (MASTER_PROMPT_v2 §9.1):
  BLD_<CODE>  (root empty)          FLR_Ground / FLR_1 / FLR_2 ...  (children of BLD)
  UNIT_<number> (mesh, child of its FLR, keep leading zeros: UNIT_003)
  SLAB_<key> / COMMON_* (meshes under a FLR — clicking them selects the floor)
  SHELL_* (facade, roof, glass — never clickable)      REF_* collections are never exported.

Run:
  blender -b my_building.blend -P blender/stamp_and_export.py -- 3d-build/destabet_raw.glb [--building destabet] [--fix-materials]
  python blender/stamp_and_export.py --blend my_building.blend 3d-build/destabet_raw.glb      (pip `bpy`)
Exit code 1 (nothing exported) if any rule is broken.
"""
import argparse
import re
import sys

import bpy

UNIT = re.compile(r"^UNIT_([0-9A-Z]{1,8})$")
FLR = re.compile(r"^FLR_(Ground|B?\d{1,2})$")
SHOP = re.compile(r"^SHOP_[A-Z]+(?:_BACK|_TIP)?_\d{2,3}$")   # _BACK: the back galleries (when the back mirrors the front)


def args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    ap = argparse.ArgumentParser()
    ap.add_argument("out_glb")
    ap.add_argument("--blend", help="open this .blend first (when run with the pip bpy module)")
    ap.add_argument("--building", default="destabet")
    ap.add_argument("--fix-materials", action="store_true", help="give every unit/slab its own correctly named material")
    return ap.parse_args(argv)


def floor_key(name):
    k = FLR.match(name).group(1)
    return "ground" if k == "Ground" else k.lower()


def main():
    a = args()
    if a.blend:
        bpy.ops.wm.open_mainfile(filepath=a.blend)
    errors, warnings = [], []
    exported = [o for o in bpy.context.scene.objects
                if not any(c.name.startswith("REF_") for c in o.users_collection)]

    roots = [o for o in exported if o.name.startswith("BLD_")]
    if len(roots) != 1:
        errors.append(f"need exactly one BLD_<CODE> root, found {[o.name for o in roots]}")
    else:
        roots[0]["kind"], roots[0]["building_id"], roots[0]["schema_version"] = "building", a.building, 1

    seen_units = {}
    for o in exported:
        n = o.name
        if re.search(r"\.\d{3}$", n):
            errors.append(f"{n}: Blender duplicate suffix — rename it")
            continue
        if n.startswith("FLR_"):
            if not FLR.match(n):
                errors.append(f"{n}: floor names are FLR_Ground, FLR_1, FLR_2 … (B1 for basement)")
                continue
            o["kind"], o["floor_key"], o["building_id"], o["clickable"] = "floor", floor_key(n), a.building, True
        elif n.startswith("UNIT_"):
            m = UNIT.match(n)
            if not m:
                errors.append(f"{n}: unit names are UNIT_<number> with 1-8 digits/capital letters (UNIT_003)")
                continue
            if o.type != "MESH":
                errors.append(f"{n}: must be a mesh")
                continue
            p = o.parent
            if not (p and FLR.match(p.name)):
                errors.append(f"{n}: parent must be a FLR_ object (Ctrl+P in Blender)")
                continue
            num = m.group(1)
            seen_units[num] = n
            o["kind"], o["unit_number"], o["floor_key"] = "unit", num, floor_key(p.name)
            o["building_id"], o["clickable"] = a.building, True
            if o.get("part_of") is not None and not bpy.data.objects.get(f"UNIT_{o['part_of']}"):
                errors.append(f"{n}: part_of {o['part_of']}: there is no UNIT_{o['part_of']}")
            want = f"MAT_UNIT_{num}"
            mats = [s.material for s in o.material_slots if s.material]
            if len(mats) != 1 or mats[0].name != want or mats[0].users > 1:
                if a.fix_materials:
                    base = mats[0] if mats else None
                    new = base.copy() if base else bpy.data.materials.new(want)
                    new.name = want
                    o.data = o.data.copy() if o.data.users > 1 else o.data
                    o.data.materials.clear()
                    o.data.materials.append(new)
                else:
                    errors.append(f"{n}: needs exactly one material named {want} used by no other object (or run with --fix-materials)")
        elif n.startswith("SLAB_") and o.parent and FLR.match(o.parent.name) and a.fix_materials and o.type == "MESH":
            key = floor_key(o.parent.name)
            mats = [s.material for s in o.material_slots if s.material]
            if not mats or mats[0].name != f"MAT_FLR_{key}":
                new = (mats[0].copy() if mats else bpy.data.materials.new("x"))
                new.name = f"MAT_FLR_{key}"
                o.data.materials.clear()
                o.data.materials.append(new)
        elif n.startswith("SHELL_"):
            o["kind"], o["clickable"] = "shell", False
        elif n.startswith("SHOP_"):
            # shop front from blender/facade_kit.py: clicking it selects the unit behind it (extras.unit_number)
            p = o.parent
            if not SHOP.match(n):
                errors.append(f"{n}: shop front names are SHOP_<FLOOR>_<nn>, SHOP_<FLOOR>_BACK_<nn> or SHOP_<FLOOR>_TIP_<nn> (SHOP_GROUND_01)")
            elif not (p and FLR.match(p.name)):
                errors.append(f"{n}: parent must be a FLR_ object")
            else:
                un = str(o.get("unit_number", "") or "")
                if un and un not in [x.name[5:] for x in p.children if x.name.startswith("UNIT_")]:
                    warnings.append(f"{n}: unit {un} is not on {p.name}: the shop front will select the floor instead")
                    un = ""
                o["kind"], o["floor_key"], o["unit_number"], o["clickable"] = "shopfront", floor_key(p.name), un, True
                o["building_id"] = a.building
        elif n.startswith("SIGN_"):
            o["kind"], o["clickable"] = "sign", False
        for k in ("tenant_id", "tenant_name", "rent_with_vat", "status", "bill_status"):
            if k in o.keys():
                errors.append(f"{n}: custom property '{k}' is business data — delete it (status comes from the API)")

    # Scale sanity: a mall is metres-high, not centimetres or kilometres
    zs = [(o.matrix_world @ v.co).z for o in exported if o.type == "MESH" for v in o.data.vertices]
    if zs:
        h = max(zs) - min(zs)
        if not 2 <= h <= 300:
            errors.append(f"building height is {h:.2f} m — fix scale (Scene units = metres, apply scale with Ctrl+A)")
    if not seen_units:
        errors.append("no UNIT_ objects found")

    for w in warnings:
        print("WARNING:", w)
    if errors:
        print("\n".join("ERROR: " + e for e in errors))
        sys.exit(1)
    for c in bpy.context.view_layer.layer_collection.children:
        if c.name.startswith("REF_"):
            c.exclude = True
    bpy.ops.export_scene.gltf(filepath=a.out_glb, export_format="GLB", export_extras=True, export_yup=True, export_apply=True)
    upstairs = sum(1 for o in bpy.data.objects if o.name.startswith("UNIT_") and o.get("part_of"))
    print(f"OK: {len(seen_units) - upstairs} units{f' (+ {upstairs} pieces of them upstairs)' if upstairs else ''} exported to {a.out_glb}")


if __name__ == "__main__":
    main()
