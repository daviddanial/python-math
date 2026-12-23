"""Read per-floor AutoCAD DXF plans (CAD_STANDARD.md) and write layout.json for blender/build_from_layout.py.

Usage:
  python cad/dxf_to_layout.py cad/building.json cad/drawings 3d-build/layout.json [--expect api_layout.json]

--expect: the JSON from GET /api/v1/buildings/<code>/layout. Every DB unit must exist in the drawings and vice versa.
Exit code 1 on any error; warnings do not fail the run.
"""
import argparse
import json
import re
import sys
from pathlib import Path

import ezdxf
from ezdxf import path as ezpath
from shapely.geometry import Point, Polygon
from shapely.validation import explain_validity

UNIT_RE = re.compile(r"^[0-9A-Z]{1,8}$")
SCALE_TO_M = {ezdxf.units.M: 1.0, ezdxf.units.CM: 0.01, ezdxf.units.MM: 0.001, 0: None}


def closed_polys(msp, layer):
    """Yield ((points, handle), None) for closed LWPOLYLINE/POLYLINE outlines on a layer, or (None, error).
    Arc segments (bulges) are flattened to 5 cm chords."""
    for e in msp.query(f'LWPOLYLINE POLYLINE[layer=="{layer}"]'):
        if not e.is_closed:
            yield None, f"open polyline on {layer} (handle {e.dxf.handle}) — close it (PEDIT > Close)"
            continue
        pts = [(v.x, v.y) for v in ezpath.make_path(e).flattening(0.05)]
        if len(pts) > 1 and pts[0] == pts[-1]:
            pts = pts[:-1]
        yield (pts, e.dxf.handle), None


def labels(msp):
    for e in msp.query('TEXT MTEXT[layer=="A-UNIT-LABEL"]'):
        txt = e.plain_text() if e.dxftype() == "MTEXT" else e.dxf.text
        if e.dxftype() == "TEXT":
            # aligned TEXT stores its anchor in align_point
            ins = e.dxf.align_point if e.dxf.hasattr("align_point") and (e.dxf.halign or e.dxf.valign) else e.dxf.insert
        else:
            ins = e.dxf.insert
        yield txt.strip().upper(), (ins.x, ins.y), e.dxf.handle


def read_floor(path: Path, floor: dict, errors: list, warnings: list):
    doc = ezdxf.readfile(path)
    msp = doc.modelspace()
    k = floor["key"]
    scale = SCALE_TO_M.get(doc.units, None)
    if scale is None:
        warnings.append(f"{path.name}: drawing units not set (INSUNITS); assuming meters")
        scale = 1.0

    def s(pts):
        return [(round(x * scale, 4), round(y * scale, 4)) for x, y in pts]

    fps = []
    for item, err in closed_polys(msp, "A-FOOTPRINT"):
        if err:
            errors.append(f"{path.name}: {err}")
        else:
            fps.append(item)
    if len(fps) != 1:
        errors.append(f"{path.name}: needs exactly 1 closed polyline on A-FOOTPRINT, found {len(fps)}")
        return None
    footprint = Polygon(s(fps[0][0]))
    if not footprint.is_valid:
        errors.append(f"{path.name}: footprint invalid: {explain_validity(footprint)}")

    unit_polys = []
    for item, err in closed_polys(msp, "A-UNIT"):
        if err:
            errors.append(f"{path.name}: {err}")
            continue
        poly = Polygon(s(item[0]))
        if not poly.is_valid:
            errors.append(f"{path.name}: unit outline {item[1]} invalid: {explain_validity(poly)}")
            continue
        unit_polys.append((poly, item[1]))

    lbls = [(t, Point(x * scale, y * scale), h) for t, (x, y), h in labels(msp)]
    units, seen = [], set()
    for poly, handle in unit_polys:
        inside = [t for t, p, _ in lbls if poly.contains(p)]
        if len(inside) != 1:
            errors.append(f"{path.name}: unit outline {handle} contains {len(inside)} labels {inside} (needs exactly 1)")
            continue
        num = inside[0]
        if not UNIT_RE.match(num):
            errors.append(f"{path.name}: label '{num}' is not a unit number (1-8 digits/capital letters, keep leading zeros)")
            continue
        if num in seen:
            errors.append(f"{path.name}: unit {num} drawn twice")
            continue
        seen.add(num)
        if not footprint.buffer(0.05).contains(poly):
            errors.append(f"{path.name}: unit {num} extends outside the footprint")
        if poly.area < 1.0:
            errors.append(f"{path.name}: unit {num} area {poly.area:.2f} m² < 1 m² — check drawing units")
        inset = poly.buffer(-0.08, join_style="mitre")  # 8 cm gap so neighbouring shops read as separate blocks
        if inset.is_empty or inset.geom_type != "Polygon":
            inset = poly
        units.append({"number": num, "polygon": list(poly.exterior.coords)[:-1],
                      "polygon_inset": [[round(x, 4), round(y, 4)] for x, y in list(inset.exterior.coords)[:-1]],
                      "area_m2": round(poly.area, 2)})
    for t, p, h in lbls:
        if not any(poly.contains(p) for poly, _ in unit_polys):
            errors.append(f"{path.name}: label '{t}' ({h}) is not inside any unit outline")
    polys = [(u["number"], Polygon(u["polygon"])) for u in units]
    for i in range(len(polys)):
        for j in range(i + 1, len(polys)):
            ov = polys[i][1].intersection(polys[j][1]).area
            if ov > 0.01:
                errors.append(f"{path.name}: units {polys[i][0]} and {polys[j][0]} overlap by {ov:.2f} m²")

    common = []
    for item, err in closed_polys(msp, "A-COMMON"):
        if err:
            warnings.append(f"{path.name}: {err}")
        else:
            common.append(s(item[0]))
    return {
        "key": k, "name": floor["name"], "elevation_m": floor["elevation_m"],
        "footprint": list(footprint.exterior.coords)[:-1],
        "shell": [[round(x, 4), round(y, 4)] for x, y in list(footprint.buffer(0.15, join_style="mitre").exterior.coords)[:-1]],
        "units": sorted(units, key=lambda u: u["number"]), "common": common,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("building_json")
    ap.add_argument("drawings_dir")
    ap.add_argument("out_json")
    ap.add_argument("--expect", help="GET /api/v1/buildings/<code>/layout response saved as JSON")
    a = ap.parse_args()
    cfg = json.loads(Path(a.building_json).read_text(encoding="utf-8"))
    errors, warnings, floors = [], [], []
    for f in cfg["floors"]:
        p = Path(a.drawings_dir) / f["dxf"]
        if not p.exists():
            errors.append(f"missing drawing {p}")
            continue
        fl = read_floor(p, f, errors, warnings)
        if fl:
            floors.append(fl)
    if a.expect:
        exp = json.loads(Path(a.expect).read_text(encoding="utf-8"))
        db = {(f["floorKey"], u) for f in exp["floors"] for u in f["units"]}
        cad = {(f["key"], u["number"]) for f in floors for u in f["units"]}
        drawn = {(f["floorKey"], u) for f in exp["floors"] for u in f.get("drawn") or []}   # drawn in the app (Edit 3D map): not expected in the drawings
        for fk, u in sorted(db - cad - drawn):
            errors.append(f"unit {u} (floor {fk}) is in the database but not in the drawings")
        for fk, u in sorted(cad - db):
            errors.append(f"unit {u} (floor {fk}) is in the drawings but not in the database (or on another floor)")
    layout = {
        "building": cfg["building"], "schema_version": 1,
        "floor_to_floor_m": cfg["floor_to_floor_m"], "slab_thickness_m": cfg["slab_thickness_m"], "unit_height_m": cfg["unit_height_m"],
        "floors": floors,
    }
    for w in warnings:
        print("WARNING:", w)
    if errors:
        print("\n".join("ERROR: " + e for e in errors))
        sys.exit(1)
    Path(a.out_json).parent.mkdir(parents=True, exist_ok=True)
    Path(a.out_json).write_text(json.dumps(layout, indent=1), encoding="utf-8")
    print(f"OK: {sum(len(f['units']) for f in floors)} units on {len(floors)} floors -> {a.out_json}")


if __name__ == "__main__":
    main()
