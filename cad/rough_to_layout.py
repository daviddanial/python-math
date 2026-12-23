"""NO-AUTOCAD PATH: build layout.json from a rough description (+ optional facade photo) instead of DXF plans.

For owners who only have a photo of the building and rough sizes ("about 40 m wide, 20 m deep, 5 floors,
ground floor has 5 shops, 004 is the big one"). The result has the same format as cad/dxf_to_layout.py, so the
rest of the pipeline (Blender, optimize, validate, publish) is identical. Units become rectangles placed in rows
along a corridor: a SCHEMATIC layout, clearly flagged as approximate (geometry_source = "rough") in the model.

Usage:
  # 1) start a spec from the units already in the database (every unit listed, sizes left for you to fill)
  python cad/rough_to_layout.py init 3d-build/api_layout.json cad/rough_spec.yaml --width 40 --depth 20
  # 2) edit cad/rough_spec.yaml, then build layout.json (and the straightened facade photo)
  python cad/rough_to_layout.py build cad/rough_spec.yaml 3d-build/layout.json --expect 3d-build/api_layout.json
"""
import argparse
import json
import re
import sys
from pathlib import Path

import numpy as np
import yaml
from PIL import Image, ImageDraw, ImageFilter
from shapely.geometry import LineString, MultiPolygon, Polygon, box
from shapely.ops import split

sys.path.insert(0, str(Path(__file__).resolve().parent))
from front_curve import smooth_path  # noqa: E402  (same curve as blender/facade_kit.py)

UNIT_RE = re.compile(r"^[0-9A-Z]{1,8}$")
FACINGS = ("south", "north", "east", "west")


# ---------------------------------------------------------------- init ---------------------------------------

SIDES = ("front", "back", "tip")   # outline runs with their own facade line (see cmd_build)


def level(key):
    """ground 0, "1" 1 ..., "b1" -1 (the first floor below the street)."""
    k = str(key).lower()
    m = re.fullmatch(r"(b?)(\d{1,2})", k)
    return 0 if k == "ground" or not m else -int(m[2]) if m[1] else int(m[2])


def cmd_init(a):
    """Starter spec listing every DB unit (with its DB size). --template keeps the building settings of an earlier
    spec (footprint/outline, corridor, heights, photos, per-floor overrides) and only refreshes floors and units."""
    api = json.loads(Path(a.api_layout).read_text(encoding="utf-8"))
    out = Path(a.out)
    if out.exists() and not a.force:
        sys.exit(f"{out} exists — use --force to overwrite")
    tpl = yaml.safe_load(Path(a.template).read_text(encoding="utf-8")) if a.template else None
    lines = [
        "# Rough building description for cad/rough_to_layout.py (no AutoCAD needed). See cad/ROUGH_MODE.md.",
        "# All sizes in metres. Estimates are fine — the model is marked 'approximate' in the apps.",
        "# Tips for estimating from a photo: a storey is usually 3.2-4.0 m; a door ~2.1 m high; a car ~4.5 m long;",
        "# a shop front is often 4-8 m wide. Pacing the street side (1 step ~ 0.75 m) is better than guessing.",
        f"building: {api['building']}",
    ]
    if tpl:
        lines.append(f"# building settings copied from {a.template}")
        settings = {k: v for k, v in tpl.items() if k not in ("building", "floors", "left_out")}
        lines += yaml.safe_dump(settings, sort_keys=False, default_flow_style=None, width=140).rstrip().split("\n")
        lines.append("")
    else:
        lines += [
            "footprint: {width_m: %s, depth_m: %s}   # outside size: width = street side (south/front), depth = front-to-back" % (a.width, a.depth),
            "# or the real shape: footprint: {outline: [[x, y], ...]} in metres, x along the street, y from the street backwards",
            "floor_to_floor_m: 3.6",
            "slab_thickness_m: 0.25",
            "unit_height_m: 3.0",
            "corridor: {layout: central, width_m: 4}   # central | front | back | none; atrium_m: 6 = open void in the corridor",
            "",
            "# Optional: photo(s) of the building, put on the facade of the 3D model.",
            "# corners = the 4 corners of the building face IN THE PHOTO, in pixels: top-left, top-right, bottom-right, bottom-left",
            "# (open the photo in any viewer that shows pixel coordinates). Without corners the whole photo is used.",
            "facade_photos: []",
            "#  - {file: photos/front.jpg, facing: south, corners: [[412, 180], [3610, 95], [3700, 2890], [380, 2950]]}",
            "",
        ]
    tpl_floors = {str(f.get("key")): f for f in (tpl or {}).get("floors") or []}
    tpl_units = {str(norm_unit(u)["number"]): norm_unit(u) for f in tpl_floors.values() for u in f.get("units") or []}
    all_units = {u for f in api["floors"] for u in f["units"]}
    # units made from a drawing in the app (Edit 3D map) have no room in the plan: they stay as drawn, and no wall moves for them.
    # Give one a place in the template by hand and it is a unit of the plan like the others.
    drawn = {u: f["floorKey"] for f in api["floors"] for u in f.get("drawn") or [] if u not in tpl_units}
    left_out = {}
    lines.append("floors:")
    for f in sorted(api["floors"], key=lambda f: level(f["floorKey"])):
        fk = f["floorKey"]
        lines.append(f"  - key: \"{fk}\"")
        lines.append(f"    name: \"{f.get('name', fk)}\"")
        for key, val in (tpl_floors.get(fk) or {}).items():   # keep per-floor overrides from the template
            if key not in ("key", "name", "units"):
                lines.append(f"    {key}: {json.dumps(val)}")
        # a shop that goes on on this floor (part_of) is no unit of its own: it comes from the template, not from the database
        parts = [norm_unit(u) for u in (tpl_floors.get(fk) or {}).get("units") or [] if isinstance(u, dict) and u.get("part_of")]
        for p in [p for p in parts if str(p["part_of"]).upper() not in all_units]:
            print(f"note: floor {fk}: {p['number']} left out, it is part of {p['part_of']}, which is not in the database")
            parts.remove(p)
        here = [u for u in f["units"] if u not in drawn]
        if not here and not parts:
            lines.append("    units: []")
            continue
        lines.append("    units:   # in order along the street side, then the back; optional area_m2 or width_m; side: front|back")
        sizes = f.get("unitSizes") or {}
        fixed = any(isinstance(u, dict) and u.get("x_m") for u in (tpl_floors.get(fk) or {}).get("units") or [])
        for u in here + [p["number"] for p in parts if p["number"] not in here]:
            entry = {"number": u}
            if u in tpl_units:
                entry.update({k: v for k, v in tpl_units[u].items() if k != "number"})
            elif fixed:   # this floor's walls are drawn in the template: a unit it does not know has no room of its own
                left_out[u] = fk
                continue
            elif sizes.get(u):
                entry["area_m2"] = float(sizes[u])
            lines.append("      - " + re.sub(r'"([a-z_0-9]+)":', r"\1:", json.dumps(entry, ensure_ascii=False)))
    if left_out:
        lines += ["", "# units that are still in the app but have no room in this plan (joined to a neighbour, or new): not in the 3D model.",
                  "# Take them out of the app, or give them their place (x_m) in the template, and make this file again.",
                  "left_out: " + json.dumps(left_out)]
        print(f"WARNING: {len(left_out)} unit(s) of the app have no place in this plan and will NOT be in the 3D model: "
              + ", ".join(f"{u} (floor {k})" for u, k in left_out.items()))
    if drawn:
        print(f"note: {len(drawn)} unit(s) drawn in the app stay as drawn, the plan does not change for them: " + ", ".join(f"{u} (floor {k})" for u, k in drawn.items()))
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"wrote {out} with {len(all_units) - len(left_out) - len(drawn)} units — now check order and sizes")


# ---------------------------------------------------------------- build --------------------------------------
def rows_for(width, depth, corridor):
    kind, c = corridor.get("layout", "central"), float(corridor.get("width_m", 0) or 0)
    if kind == "none" or c <= 0:
        return [(0.0, depth)], []
    if c >= depth - 2:
        raise ValueError(f"corridor width {c} m leaves no room for shops in a {depth} m deep floor")
    if kind == "central":
        y0, y1 = (depth - c) / 2, (depth + c) / 2
        return [(0.0, y0), (y1, depth)], [box(0, y0, width, y1)]
    if kind == "front":
        return [(c, depth)], [box(0, 0, width, c)]
    if kind == "back":
        return [(0.0, depth - c)], [box(0, depth - c, width, depth)]
    raise ValueError(f"corridor.layout must be central, front, back or none (got {kind})")


def pieces(geom, min_area=0.05):
    """Polygons without holes (Blender prisms cannot have holes): cut any holed polygon through its hole."""
    polys = list(geom.geoms) if isinstance(geom, MultiPolygon) else [geom] if isinstance(geom, Polygon) else \
        [g for g in getattr(geom, "geoms", []) if isinstance(g, Polygon)]
    out = []
    for p in polys:
        if p.is_empty or p.area < min_area:
            continue
        if not p.interiors:
            out.append(p)
            continue
        cx = Polygon(p.interiors[0]).centroid.x
        miny, maxy = p.bounds[1] - 1, p.bounds[3] + 1
        for part in split(p, LineString([(cx, miny), (cx, maxy)])).geoms:
            out.extend(pieces(part, min_area))
    return out


def ring(p):
    """Exterior points rounded to 0.1 mm, without repeats (Blender refuses faces with duplicate vertices)."""
    out = []
    for x, y in list(p.exterior.coords)[:-1]:
        pt = [round(x, 4), round(y, 4)]
        if not out or pt != out[-1]:
            out.append(pt)
    if len(out) > 1 and out[0] == out[-1]:
        out.pop()
    return out


def norm_unit(u):
    u = {"number": u} if isinstance(u, (str, int)) else dict(u)
    u["number"] = str(u["number"]).strip().upper()
    return u


def split_like(f, places, warnings):
    """Floor option `split_like: "2"`: the same walls as that floor. The units here, in the order of their list, take the
    places of the units there: the front row from left to right, then the back row."""
    units = [norm_unit(u) for u in f.get("units") or []]
    if not places or len(units) != len(places):
        warnings.append(f"floor {f['key']}: split_like {f['split_like']}: " + (f"it has {len(units)} units and that floor has {len(places)}" if places else "there is no such floor")
                        + ", so it is divided by the sizes of its own units")
        return f
    return {**f, "units": [{**u, "side": ("front", "back")[row], "x_m": [x0, x1]} for u, (row, x0, x1) in zip(units, places)]}


def place_floor(f, spec, errors, warnings):
    fp = {**spec["footprint"], **(f.get("footprint") or {})}
    k = str(f["key"])
    dx, dy = float(fp.get("offset_x_m", 0)), float(fp.get("offset_y_m", 0))
    if fp.get("outline"):   # real shape (e.g. traced from a map): units are cut to it
        outline = Polygon([(float(x) + dx, float(y) + dy) for x, y in fp["outline"]]).buffer(0)
        for side in SIDES:
            line = spec.get(f"_{side}_line")
            if f.get(f"{side}_setback_m") and line is not None:
                # open galleries along the street (and along the back, when the back mirrors the front): the shop
                # fronts stand this far behind the outline (= the railing line). The gallery slabs and railings are
                # added by blender/facade_kit.py, not as units. `tip` = a block at one end with its own, flat facade
                # (tip_setback_m: wall thickness, or a balcony on the top floor).
                cut = outline.difference(line.buffer(float(f[f"{side}_setback_m"]), cap_style=2, join_style=1, resolution=8))
                outline = max(pieces(cut), key=lambda g: g.area) if not cut.is_empty else cut
        if f.get("clip_box"):   # e.g. a tower over one end of the podium: [x_min, y_min, x_max, y_max]
            outline = outline.intersection(box(*map(float, f["clip_box"])))
            outline = max(pieces(outline), key=lambda g: g.area) if not outline.is_empty else outline
        if outline.is_empty or not isinstance(outline, Polygon) or outline.area < 10:
            errors.append(f"floor {k}: footprint.outline must be one closed shape of at least 10 m² (points in metres, in order around it)")
            return None
        ox, oy, mx, my = outline.bounds
        W, D = mx - ox, my - oy
    else:
        W, D = float(fp["width_m"]), float(fp["depth_m"])
        ox, oy = dx, dy
        outline = box(ox, oy, ox + W, oy + D)
    corridor = {**spec.get("corridor", {}), **(f.get("corridor") or {})}
    try:
        rows, common = rows_for(W, D, corridor)
    except ValueError as e:
        errors.append(f"floor {k}: {e}")
        return None
    common = [shift(c, ox, oy) for c in common]
    # open atrium (void) in a central corridor: no slab there, galleries on both sides
    void = None
    if f.get("_atrium") and corridor.get("layout", "central") == "central" and corridor.get("atrium_m"):
        a, c = float(corridor["atrium_m"]), float(corridor.get("width_m", 0))
        ends = float(corridor.get("atrium_ends_m", 3))
        if a > c - 2:
            errors.append(f"floor {k}: atrium_m {a} must be at least 2 m narrower than the corridor ({c} m) to leave galleries")
            return None
        ym = float(corridor["atrium_centre_y_m"]) if corridor.get("atrium_centre_y_m") is not None else oy + D / 2
        x0 = float(corridor["atrium_from_x_m"]) if corridor.get("atrium_from_x_m") is not None else ox + ends
        x1 = float(corridor["atrium_to_x_m"]) if corridor.get("atrium_to_x_m") is not None else ox + W - ends
        if x1 - x0 < a:
            errors.append(f"floor {k}: the atrium is shorter than it is wide (atrium_from_x_m / atrium_to_x_m)")
            return None
        if corridor.get("atrium_round_ends"):   # galleries curve round the ends of the void (stadium shape)
            void = LineString([(x0 + a / 2, ym), (x1 - a / 2, ym)]).buffer(a / 2, resolution=12).intersection(outline)
        else:
            void = box(x0, ym - a / 2, x1, ym + a / 2).intersection(outline)
        common = [g for c0 in common for g in pieces(c0.difference(void))]
    openings = [{"kind": "stair", "polygon": box(*st_["box"]), "stair": st_["id"]} for st_ in f.get("_stairs_up_here", [])]
    # main entrance (spec `entrance:`): an alley through the street-side row of shops, from the shop fronts to the
    # hall. It is common area (no unit); the shops of that row are made narrower, not fewer.
    gap, alley = None, None
    ent = f.get("_entrance")
    if ent:
        try:
            cx, aw = float(ent["centre_x_m"]), float(ent["width_m"])
        except (KeyError, TypeError, ValueError):
            errors.append(f"floor {k}: entrance needs centre_x_m and width_m (metres)")
            return None
        if aw < 1.5 or not (ox < cx - aw / 2 and cx + aw / 2 < ox + W):
            errors.append(f"floor {k}: entrance centre_x_m {cx} / width_m {aw} must lie inside the floor (x {ox:.1f}..{ox + W:.1f}), at least 1.5 m wide")
            return None
        if not rows or rows[0][0] > 0.01:
            errors.append(f"floor {k}: an entrance alley needs shops along the street (corridor.layout central, back or none)")
            return None
        gap = (cx - aw / 2, cx + aw / 2)
        y_row = rows[0][1]
        a_poly = box(gap[0], oy - 1.0, gap[1], oy + y_row).intersection(outline)
        a_parts = pieces(a_poly, 0.5)
        if not a_parts:
            errors.append(f"floor {k}: the entrance alley at x {gap[0]:.1f}..{gap[1]:.1f} falls outside the floor")
            return None
        alley = max(a_parts, key=lambda g: g.area)
        common.append(alley)
        # the hall behind the door is two floors high: upstairs the slab stops here (hall_to_y_m), with a balustrade
        if ent.get("hall_to_y_m") is not None and k != str(ent.get("floors", ["ground"])[0]):
            hall = max(pieces(box(gap[0], oy - 1.0, gap[1], float(ent["hall_to_y_m"])).intersection(outline)), key=lambda g: g.area, default=None)
            if hall is None or alley.difference(hall).area < 1:
                errors.append(f"floor {k}: entrance.hall_to_y_m {ent['hall_to_y_m']} must lie between the front and the back of the entrance")
                return None
            openings.append({"kind": "hall", "polygon": hall})
    units = [norm_unit(u) for u in (f.get("units") or [])]
    for u in units:
        if not UNIT_RE.match(u["number"]):
            errors.append(f"floor {k}: '{u['number']}' is not a unit number (1-8 digits/capital letters; quote it to keep leading zeros: \"003\")")
        for key in ("area_m2", "width_m"):
            if key in u and (not isinstance(u[key], (int, float)) or u[key] <= 0):
                errors.append(f"floor {k}: unit {u['number']}: {key} must be a positive number")
                u.pop(key)
        if u.get("side") not in (None, "front", "back"):
            errors.append(f"floor {k}: unit {u['number']}: side must be front or back")
        if u.get("x_m") is not None:
            r = u["x_m"]
            if not (isinstance(r, list) and len(r) == 2 and all(v is None or isinstance(v, (int, float)) for v in r)):
                errors.append(f"floor {k}: unit {u['number']}: x_m is [from, to] in metres along the street; null = to the end of the floor")
                u.pop("x_m")
            else:
                u["x_m"] = [float(ox - 1 if r[0] is None else r[0]), float(ox + W + 1 if r[1] is None else r[1])]
                if u["x_m"][1] - u["x_m"][0] < 1.5:
                    errors.append(f"floor {k}: unit {u['number']}: x_m {r} is less than 1.5 m wide")
    # --- 1. which row (front/back of the corridor) each unit goes in: explicit `side`, else balance by size
    def size_hint(u, d):
        if u.get("area_m2"):
            return float(u["area_m2"])
        if u.get("width_m"):
            return float(u["width_m"]) * d
        return None
    row_of = {u["number"]: 0 for u in units}
    if len(rows) == 2:
        d0 = rows[0][1] - rows[0][0]
        known = [h for h in (size_hint(u, d0) for u in units) if h]
        dflt = sum(known) / len(known) if known else 1.0
        weight = {u["number"]: size_hint(u, d0) or dflt for u in units}
        total = sum(weight.values())
        front_load = sum(weight[u["number"]] for u in units if u.get("side") == "front")
        target, acc = total / 2 - front_load, 0.0
        for u in units:
            side = u.get("side")
            if side in ("front", "back"):
                row_of[u["number"]] = 0 if side == "front" else 1
            elif acc + weight[u["number"]] / 2 <= target:
                row_of[u["number"]] = 0
                acc += weight[u["number"]]
            else:
                row_of[u["number"]] = 1
    # --- 2. widths along each row. Real sizes are kept when they fit; spare length becomes common area (grey)
    #        unless `stretch: true`; sizes that do not fit are scaled down with a warning.
    stretch = bool(f.get("stretch", spec.get("stretch", False)))
    out_units, places = [], []

    def add_unit(u, parts):
        n = u["number"]
        if len(parts) > 1:
            warnings.append(f"floor {k}: unit {n} is cut in two by the outline: only the larger part is drawn")
        poly = max(parts, key=lambda p: p.area)
        places.append((ri, *poly.bounds[::2]))   # its row and from where to where along the street
        inset = poly.buffer(-0.08, join_style="mitre")
        if inset.is_empty or not isinstance(inset, Polygon):
            inset = poly
        out_units.append({
            "number": n,
            "polygon": ring(poly),
            "polygon_inset": ring(inset),
            "area_m2": round(poly.area, 2),
            **({"requested_area_m2": float(u["area_m2"])} if u.get("area_m2") else {}),
            **({"part_of": str(u["part_of"]).strip().upper()} if u.get("part_of") else {}),   # a shop that goes on on this floor
            **({"use": str(u["use"])} if u.get("use") else {}),                          # how its front looks (blender/facade_kit.py)
        })
    for ri, (y0, y1) in enumerate(rows):
        d = y1 - y0
        row = [u for u in units if row_of[u["number"]] == ri]
        if not row:
            continue
        if any(u.get("x_m") for u in row):   # cut exactly where the plan says; what is left between them is common area
            left = [box(ox - 1, oy + y0, ox + W + 1, oy + y1).intersection(outline)]
            if gap and ri == 0:
                left = [p for q in left for p in pieces(q.difference(alley.buffer(1e-6)), 0.5)]
            for u in row:
                if not u.get("x_m"):
                    errors.append(f"floor {k}: unit {u['number']} has no place: the other units there have theirs in the plan (x_m: [from, to]); "
                                  "give it one too, or take the unit out of the app when it was joined to its neighbour")
                    continue
                want = box(u["x_m"][0], oy + y0, u["x_m"][1], oy + y1).intersection(outline)
                got = [p for q in left for p in pieces(q.intersection(want), 0.5)]
                if not got or sum(p.area for p in got) < want.area - 0.5:
                    errors.append(f"floor {k}: unit {u['number']} ({u['x_m'][0]:.2f} to {u['x_m'][1]:.2f} m) overlaps another unit or the entrance, or lies outside the floor")
                    continue
                add_unit(u, got)
                left = [p for q in left for p in pieces(q.difference(box(u["x_m"][0], oy + y0 - 1, u["x_m"][1], oy + y1 + 1)), 0.5)]
            common.extend(left)
            continue
        # usable length of this row: where its middle line is inside the outline (a curved or cut front
        # makes the front row shorter than the bounding box, so units are spread over that length only)
        rx0, RW = ox, W
        mid = LineString([(ox - 1, oy + (y0 + y1) / 2), (ox + W + 1, oy + (y0 + y1) / 2)]).intersection(outline)
        segs = [g for g in getattr(mid, "geoms", [mid]) if not g.is_empty and g.length > 0]
        if segs:
            seg = max(segs, key=lambda g: g.length)
            rx0, RW = seg.bounds[0], seg.bounds[2] - seg.bounds[0]
        fixed = sum(float(u["width_m"]) for u in row if u.get("width_m"))
        sized = [u for u in row if u.get("area_m2") and not u.get("width_m")]
        plain = [u for u in row if not u.get("area_m2") and not u.get("width_m")]
        g0 = g1 = None
        if gap and ri == 0:   # the entrance alley takes this much of the street-side row
            g0, g1 = max(0.0, gap[0] - rx0), min(RW, gap[1] - rx0)
            if g1 - g0 < 0.5:
                g0 = g1 = None
        avail = RW - fixed - ((g1 - g0) if g0 is not None else 0.0)
        if avail < 2.0 * len(plain + sized) - 1e-9 or avail < -0.01:
            errors.append(f"floor {k}: shop-front widths in row {ri + 1} add up to {fixed:.1f} m, the row is only {RW:.1f} m long")
            continue
        want = {u["number"]: float(u["area_m2"]) / d for u in sized}
        sized_w = sum(want.values())
        room_for_sized = avail - 2.0 * len(plain)
        scale = 1.0
        if sized_w > room_for_sized + 1e-9:
            scale = room_for_sized / sized_w
        elif not plain and stretch and sized_w > 0:
            scale = avail / sized_w
        if scale < 0.98:
            warnings.append(f"floor {k} row {ri + 1}: requested areas need {sized_w * d:.0f} m² but only {room_for_sized * d:.0f} m² is free: shrunk to {scale:.0%}")
        plain_w = (avail - sized_w * scale) / len(plain) if plain else 0.0
        widths = [float(u["width_m"]) if u.get("width_m") else want[u["number"]] * scale if u["number"] in want else plain_w
                  for u in row]
        starts, x = [], 0.0
        for w in widths:
            starts.append(x)
            x += w
        if g0 is not None:
            # shops whose middle falls before the alley fill the length up to it exactly; the rest start after it
            # (and fill the rest of the row when the row was full, else keep their widths)
            left = [i for i, w in enumerate(widths) if starts[i] + w / 2 <= g0]
            right = [i for i in range(len(widths)) if i not in left]
            wl, wr = sum(widths[i] for i in left), sum(widths[i] for i in right)
            full = x >= avail - 0.01
            sl = g0 / wl if wl > 0 else 1.0
            sr = ((RW - g1) / wr if full else min(1.0, (RW - g1) / wr)) if wr > 0 else 1.0
            if any(row[i].get("width_m") for i in left if abs(sl - 1) > 0.02) or any(row[i].get("width_m") for i in right if abs(sr - 1) > 0.02):
                warnings.append(f"floor {k} row 1: shop-front widths next to the entrance alley were changed to make room for it")
            if min(sl, sr) < 0.98:
                warnings.append(f"floor {k} row 1: the entrance alley ({g1 - g0:.1f} m) makes the shops of this row narrower ({min(sl, sr):.0%})")
            x = 0.0
            for i in left:
                widths[i] *= sl
                starts[i] = x
                x += widths[i]
            x = g1
            for i in right:
                widths[i] *= sr
                starts[i] = x
                x += widths[i]
            if not left and g0 > 0.3:   # nothing before the alley: that bit is common area
                common.extend(pieces(box(rx0, oy + y0, rx0 + g0, oy + y1).intersection(outline), 0.5))
            if not right:                 # nothing after it: the spare length starts behind the alley
                x = g1
        end = x
        for u, w, x0 in zip(row, widths, starts):
            n = u["number"]
            poly = box(rx0 + x0, oy + y0, rx0 + x0 + w, oy + y1).intersection(outline)
            parts = pieces(poly, 0.5)
            if not parts:
                errors.append(f"floor {k}: unit {n} falls outside the building outline: list it in another order, or make it smaller")
                continue
            add_unit(u, parts)
        if ox + W - (rx0 + end) > 0.3:   # spare length at the end of the row: stairs, toilets, storage... shown as common area
            common.extend(pieces(box(rx0 + end, oy + y0, ox + W, oy + y1).intersection(outline), 0.5))
    common = [p for c0 in common for p in pieces(c0.intersection(outline), 0.5)]
    floor_ = outline.difference(void) if void is not None and not void.is_empty else outline
    for o in openings:
        if not outline.contains(o["polygon"].buffer(-0.01)):
            errors.append(f"floor {k}: the opening for {o.get('stair', 'the hall')} does not fit in the floor")
            return None
        floor_ = floor_.difference(o["polygon"])
        common = [p for c0 in common for p in pieces(c0.difference(o["polygon"]), 0.05)]
    slabs = pieces(floor_)
    return {
        "key": k, "name": f.get("name", k), "elevation_m": None,
        "footprint": ring(outline),
        "slabs": [ring(p) for p in slabs],
        "shell": ring(outline.buffer(0.15, join_style="mitre")),
        "units": sorted(out_units, key=lambda u: u["number"]),
        "common": [ring(p) for p in common],
        "_places": sorted(places),
        **({"atrium_void": ring(void)} if void is not None and isinstance(void, Polygon) and not void.is_empty else {}),
        **({"openings": [{**o, "polygon": ring(o["polygon"])} for o in openings]} if openings else {}),
        **({"entrance": {"alley": ring(alley), "centre_x_m": round((gap[0] + gap[1]) / 2, 3),
                         "width_m": round(gap[1] - gap[0], 3)}} if alley is not None else {}),
    }


def shift(p, dx, dy):
    from shapely.affinity import translate
    return translate(p, dx, dy)


def perspective_coeffs(dst_pts, src_pts):
    """PIL PERSPECTIVE coefficients mapping output (dst) pixels to input (src) pixels."""
    A, b = [], []
    for (x, y), (u, v) in zip(dst_pts, src_pts):
        A.append([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.append(u)
        A.append([0, 0, 0, x, y, 1, -v * x, -v * y]); b.append(v)
    return np.linalg.solve(np.array(A, float), np.array(b, float)).tolist()


def prepare_photo(p, spec_dir, out_dir, face_w, face_h, errors):
    src = (spec_dir / p["file"]).resolve()
    facing = p.get("facing", "south")
    if facing not in FACINGS:
        errors.append(f"facade photo {p['file']}: facing must be one of {FACINGS}")
        return None
    if not src.exists():
        errors.append(f"facade photo not found: {src}")
        return None
    img = Image.open(src).convert("RGB")
    # output keeps the real facade proportions, longest side max_px (2048 default = every phone GPU; 4096 = sharper, desktop/new phones)
    max_px = int(p.get("max_px", 2048))
    if max_px not in (1024, 2048, 4096):
        errors.append(f"facade photo {p['file']}: max_px must be 1024, 2048 or 4096")
        return None
    scale = max_px / max(face_w, face_h)
    ow, oh = max(64, round(face_w * scale)), max(64, round(face_h * scale))
    if p.get("corners"):
        c = p["corners"]
        if len(c) != 4:
            errors.append(f"facade photo {p['file']}: corners needs 4 points (top-left, top-right, bottom-right, bottom-left)")
            return None
        src_pts = [tuple(map(float, pt)) for pt in c]
        coeffs = perspective_coeffs([(0, 0), (ow, 0), (ow, oh), (0, oh)], src_pts)
        out = img.transform((ow, oh), Image.Transform.PERSPECTIVE, coeffs, Image.Resampling.BICUBIC)
        # preview of the chosen corners on the original photo, to check them by eye
        prev = img.copy()
        d = ImageDraw.Draw(prev)
        lw = max(3, round(max(prev.size) / 400))
        d.line(src_pts + [src_pts[0]], fill=(255, 0, 255), width=lw)
        for (x, y), lbl in zip(src_pts, ("TL", "TR", "BR", "BL")):
            d.ellipse([x - 4 * lw, y - 4 * lw, x + 4 * lw, y + 4 * lw], outline=(255, 0, 255), width=lw)
            d.text((x + 5 * lw, y + 5 * lw), lbl, fill=(255, 0, 255), font_size=14 * lw)
        prev.thumbnail((1600, 1600))
        out_dir.mkdir(parents=True, exist_ok=True)
        prev.save(out_dir / f"facade_{facing}_{src.stem}_corners_check.jpg", quality=80)
    else:
        out = img.resize((ow, oh), Image.Resampling.LANCZOS)
    # sharpen after the perspective resample (which softens edges): unsharp mask, strength 0..1 (0 = off)
    sharpen = float(p.get("sharpen", 0.7))
    if not 0 <= sharpen <= 1:
        errors.append(f"facade photo {p['file']}: sharpen must be between 0 and 1")
        return None
    if sharpen > 0:
        out = out.filter(ImageFilter.UnsharpMask(radius=1.4, percent=round(40 + 100 * sharpen), threshold=3))
    out_dir.mkdir(parents=True, exist_ok=True)
    dst = out_dir / f"facade_{facing}_{src.stem}.jpg"
    out.save(dst, quality=90, optimize=True, subsampling=0)   # 4:4:4 keeps window edges and signage crisp
    return {"file": dst.name, "facing": facing}


def massing(floors, ftf):
    """Outer shell as stacked blocks: consecutive floors with the same outline share one block (podium, tower...).
    Each block gets a roof where nothing stands on it (the podium roof around a tower, the tower top)."""
    order = sorted((f for f in floors if f["elevation_m"] > -0.01), key=lambda f: f["elevation_m"])   # nothing underground
    blocks = []
    for f in order:
        if blocks and blocks[-1]["footprint"] == f["footprint"]:
            blocks[-1]["z1"] = f["elevation_m"] + ftf
            blocks[-1]["top"] = f
        else:
            blocks.append({"footprint": f["footprint"], "z0": f["elevation_m"], "z1": f["elevation_m"] + ftf, "top": f})
    segments, roofs = [], []
    for i, b in enumerate(blocks):
        shell = Polygon(b["footprint"]).buffer(0.15, join_style="mitre")
        segments.append({"z0": round(b["z0"], 4), "z1": round(b["z1"], 4), "polygon": ring(shell)})
        above = Polygon(blocks[i + 1]["footprint"]).buffer(0.15, join_style="mitre") if i + 1 < len(blocks) else None
        exposed = shell.difference(above) if above is not None else shell
        if b["top"].get("atrium_void"):   # the void runs up to the roof: leave the opening for the skylight
            exposed = exposed.difference(Polygon(b["top"]["atrium_void"]))
        for p in pieces(exposed, 0.5):
            roofs.append({"z": round(b["z1"], 4), "polygon": ring(p)})
    return segments, roofs


def photo_region(p, floors, by_key, segments, ftf, errors):
    """Where a facade photo goes: floors from_floor..up_to_floor (default: the lowest block, e.g. the podium),
    on the face of from_floor's outline, optionally limited along the face by range_m."""
    lo = by_key.get(str(p["from_floor"])) if p.get("from_floor") is not None else min((f for f in floors if f["elevation_m"] > -0.01), key=lambda f: f["elevation_m"])
    if p.get("up_to_floor") is not None:
        hi = by_key.get(str(p["up_to_floor"]))
        z1 = hi["elevation_m"] + ftf if hi else None
    else:
        z1 = next((s["z1"] for s in segments if s["z0"] <= lo["elevation_m"] < s["z1"]), None) if lo else None
    if lo is None or z1 is None:
        errors.append(f"facade photo {p.get('file')}: from_floor/up_to_floor must be floor keys listed in the spec")
        return None
    poly = Polygon(lo["footprint"]).buffer(0.15, join_style="mitre")
    minx, miny, maxx, maxy = poly.bounds
    if p.get("range_m"):   # [from, to] in plan metres: x for south/north faces, y for east/west faces
        r0, r1 = sorted(float(v) for v in p["range_m"])
        if p.get("facing", "south") in ("south", "north"):
            minx, maxx = max(minx, r0), min(maxx, r1)
        else:
            miny, maxy = max(miny, r0), min(maxy, r1)
        if minx >= maxx or miny >= maxy:
            errors.append(f"facade photo {p.get('file')}: range_m {p['range_m']} is outside the building")
            return None
    return {"bbox": [round(v, 4) for v in (minx, miny, maxx, maxy)], "z0": round(lo["elevation_m"], 4), "z1": round(z1, 4)}


def stairs_of(spec, elev, errors):
    """The stairs inside the building (spec `stairs:`): where they stand and which slabs they go through.
      {id: main, from: b1, to: "4", x_m: [17.5, 21.4], y_m: [16.2, 19.1], turns: true, first: left}     two flights a floor
      {id: G01, unit: G01, from: ground, to: "1", x_m: [8.5, 9.8], y_m: [15, 21], first: back}            one straight flight
    `first` = the way one walks at the start: left/right along the street, front/back across the building. The rest of the
    box at the foot and the head is floor. Blender builds them (blender/interior_kit.py), the walk goes up and down them."""
    out = []
    keys = sorted(elev, key=lambda k: elev[k])
    for s in spec.get("stairs") or []:
        sid = str(s.get("id", f"S{len(out) + 1}"))
        try:
            (x0, x1), (y0, y1) = map(float, s["x_m"]), map(float, s["y_m"])
            lo, hi, first = str(s["from"]), str(s["to"]), str(s["first"])
        except (KeyError, TypeError, ValueError):
            errors.append(f"stairs {sid}: needs from, to (floor keys), x_m: [from, to], y_m: [from, to], first: left|right|front|back")
            continue
        if lo not in elev or hi not in elev or elev[lo] >= elev[hi]:
            errors.append(f"stairs {sid}: from {lo} to {hi}: both must be floors of the plan, the lower one first")
            continue
        if first not in ("left", "right", "front", "back"):
            errors.append(f"stairs {sid}: first must be left, right, front or back")
            continue
        run, wide = (x1 - x0, y1 - y0) if first in ("left", "right") else (y1 - y0, x1 - x0)
        turns = bool(s.get("turns", False))
        if run < (3.4 if turns else 4.5) or wide < (2.0 if turns else 0.9):
            errors.append(f"stairs {sid}: {run:.1f} x {wide:.1f} m is too small for {'two flights' if turns else 'a straight flight'}")
            continue
        through = keys[keys.index(lo) + 1:keys.index(hi) + 1]
        out.append({"id": sid, "from": lo, "to": hi, "floors": [lo, *through], "through": through, "box": [x0, y0, x1, y1], "first": first,
                    "turns": turns, **({"unit": str(s["unit"]).strip().upper()} if s.get("unit") else {})})
    return out


def cmd_build(a):
    spec_path = Path(a.spec)
    spec = yaml.safe_load(spec_path.read_text(encoding="utf-8"))
    errors, warnings, floors = [], [], []
    for key in ("building", "footprint", "floors"):
        if key not in spec:
            sys.exit(f"ERROR: {spec_path}: missing '{key}'")
    ftf = float(spec.get("floor_to_floor_m", 3.6))
    seen = {}
    # front: {path: [the outline's street-side points, left to right], smooth: true}
    # back:  {path: [the outline's back points, right to left as seen from the street], smooth: true} - only when the
    #        back mirrors the front (galleries on both sides; floors then take back_setback_m like front_setback_m).
    # smooth = the map's straight pieces become one smooth curve (the same curve the facade kit uses)
    # tip:   {path: [the outline's points round one end, in the same order], smooth: false} - a block at the end with
    #        flat walls and no gallery (its floors take tip_setback_m)
    for side in SIDES:
        fr = spec.get(side) or {}
        if not fr.get("path"):
            continue
        path = [tuple(map(float, q)) for q in fr["path"]]
        out = [tuple(map(float, q)) for q in spec["footprint"]["outline"]]
        n = len(path)
        near = lambda a, b: abs(a[0] - b[0]) < 1e-6 and abs(a[1] - b[1]) < 1e-6   # the end the front curve shares
        at = next((i for i in range(len(out) - n + 1) if all(near(out[i + j], path[j]) for j in range(n))), None)
        if at is None:
            sys.exit(f"ERROR: {side}.path must be a run of consecutive points of footprint.outline, in the same order")
        curve = smooth_path(path, 0.5) if fr.get("smooth") else path
        spec["footprint"] = {**spec["footprint"], "outline": [list(q) for q in out[:at] + curve + out[at + n:]]}
        spec[f"_{side}_line"] = LineString(curve)
    spec["floors"] = sorted(spec["floors"], key=lambda f: level(f["key"]))
    below = sum(level(f["key"]) < 0 for f in spec["floors"])   # floors under the street: b1 is one storey down
    elev = {str(f["key"]): float(f.get("elevation_m", (i - below) * ftf)) for i, f in enumerate(spec["floors"])}
    stairs = stairs_of(spec, elev, errors)
    places = {}
    for i, f in sorted(enumerate(spec["floors"]), key=lambda t: "split_like" in t[1]):   # what is divided like another floor: after that one
        # an open atrium (corridor.atrium_m) is a hole in every floor except the lowest one above ground, unless `atrium:` says otherwise
        f = {**f, "_atrium": bool(f.get("atrium", i > below)), "_stairs_up_here": [s for s in stairs if str(f["key"]) in s["through"]]}
        ent = spec.get("entrance") or {}
        if ent and str(f["key"]) in [str(x) for x in ent.get("floors", ["ground"])]:
            f["_entrance"] = ent
        if f.get("split_like") is not None:
            f = split_like(f, places.get(str(f["split_like"])), warnings)
        fl = place_floor(f, spec, errors, warnings)
        if fl is None:
            continue
        places[fl["key"]] = fl.pop("_places")
        fl["elevation_m"] = elev[fl["key"]]
        for u in fl["units"]:
            if u["number"] in seen:
                errors.append(f"unit {u['number']} is listed on floor {seen[u['number']]} and floor {fl['key']}")
            seen[u["number"]] = fl["key"]
        floors.append(fl)
    floors.sort(key=lambda f: level(f["key"]))
    for f in floors:   # a shop on more than one floor: the parts belong to a unit that is really there
        for u in f["units"]:
            if u.get("part_of") and (u["part_of"] not in seen or u["part_of"] == u["number"]):
                errors.append(f"floor {f['key']}: {u['number']} is part_of {u['part_of']}, which is not in the plan")
    if a.expect:
        exp = json.loads(Path(a.expect).read_text(encoding="utf-8"))
        db = {(f["floorKey"], u) for f in exp["floors"] for u in f["units"]}
        got = {(f["key"], u["number"]) for f in floors for u in f["units"] if not u.get("part_of")}
        drawn = {(f["floorKey"], u) for f in exp["floors"] for u in f.get("drawn") or []}   # their drawing is on the map of the app
        out_ = {str(u): str(k) for u, k in (spec.get("left_out") or {}).items()}
        for fk, u in sorted(db - got - drawn):
            if out_.get(u) != fk:
                errors.append(f"unit {u} (floor {fk}) is in the database but not in the spec")
        for fk, u in sorted(got - db):
            errors.append(f"unit {u} (floor {fk}) is in the spec but not in the database (or on another floor)")
    out_path = Path(a.out_json)
    photos, segments, roofs = [], [], []
    if floors:
        segments, roofs = massing(floors, ftf)
        by_key = {f["key"]: f for f in floors}
        for p in spec.get("facade_photos") or []:
            region = photo_region(p, floors, by_key, segments, ftf, errors)
            if not region:
                continue
            face_w = region["bbox"][2] - region["bbox"][0] if p.get("facing", "south") in ("south", "north") \
                else region["bbox"][3] - region["bbox"][1]
            r = prepare_photo(p, spec_path.parent, out_path.parent, face_w, region["z1"] - region["z0"], errors)
            if r:
                photos.append({**r, **region})
    for w in warnings:
        print("WARNING:", w)
    if errors:
        print("\n".join("ERROR: " + e for e in errors))
        sys.exit(1)
    layout = {
        "building": spec["building"], "schema_version": 1, "geometry_source": "rough",
        "floor_to_floor_m": ftf, "slab_thickness_m": float(spec.get("slab_thickness_m", 0.25)),
        "unit_height_m": float(spec.get("unit_height_m", 3.0)), "floors": floors, "facade_photos": photos,
        "shell_segments": segments, "roofs": roofs, **({"stairs": stairs} if stairs else {}),
        **({"left_out": sorted(str(u) for u in spec["left_out"])} if spec.get("left_out") else {}),
        **({"place": {k: float(v) for k, v in spec["place"].items()}} if spec.get("place") else {}),   # where it stands: the sun in the 3D view
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(layout, indent=1), encoding="utf-8")
    n_parts = sum(1 for f in floors for u in f["units"] if u.get("part_of"))
    print(f"OK (approximate layout): {len(seen) - n_parts} units on {len(floors)} floors"
          + (f" ({n_parts} of them on two floors)" if n_parts else "") + f", {len(stairs)} stairs, {len(photos)} facade photo(s) -> {out_path}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    i = sub.add_parser("init", help="write a starter spec listing every unit from the database")
    i.add_argument("api_layout")
    i.add_argument("out")
    i.add_argument("--width", type=float, default=40)
    i.add_argument("--depth", type=float, default=20)
    i.add_argument("--force", action="store_true")
    i.add_argument("--template", help="earlier spec whose building settings and per-floor overrides are kept")
    b = sub.add_parser("build", help="spec (+photos) -> layout.json")
    b.add_argument("spec")
    b.add_argument("out_json")
    b.add_argument("--expect")
    a = ap.parse_args()
    cmd_init(a) if a.cmd == "init" else cmd_build(a)


if __name__ == "__main__":
    main()
