"""Build the 3D surroundings (roads, parking, green areas) around a building from OpenStreetMap.

Writes a Sculta-Pipe script (for the pure-Rust `sculta` engine) that extrudes every
OpenStreetMap highway / amenity=parking / landuse / leisure polygon into flat meshes in the
same local frame as the building (x along the front, y from the front backwards,
z up). Same-category polygons are unioned first so no two surfaces overlap (coplanar
overlaps render as black triangles in Cycles/three.js).

    npx -y sculta-3d eval --scene --out medhanialem_surroundings.glb \
        projects/medhanialem/surroundings.sculta

Map data © OpenStreetMap contributors (ODbL).

Usage:
  python cad/surroundings_from_osm.py --osm osm.json \
      --footprint projects/medhanialem/footprint_from_map.geojson \
      --out projects/medhanialem/surroundings.sculta [--radius 170]
"""
import argparse
import json

import numpy as np
import shapely
from shapely.geometry import LineString, MultiPolygon, Point, Polygon
from shapely.ops import unary_union

ROAD_WIDTH = {  # full width in metres (both directions unless oneway)
    "motorway": 16, "trunk": 14, "primary": 12, "secondary": 10, "tertiary": 9,
    "unclassified": 7, "residential": 7, "living_street": 6, "service": 4.5,
    "pedestrian": 5, "footway": 2.2, "path": 1.5, "cycleway": 2, "steps": 1.5,
}
MATS = {
    "ground": ((0.72, 0.76, 0.72), 0.95),
    "asphalt": ((0.25, 0.26, 0.28), 0.9),
    "road": ((0.33, 0.34, 0.36), 0.9),
    "parking": ((0.42, 0.43, 0.45), 0.9),
    "grass": ((0.36, 0.55, 0.30), 0.95),
    "park": ((0.42, 0.58, 0.34), 0.95),
    "commercial": ((0.62, 0.61, 0.58), 0.9),
    "sports": ((0.55, 0.50, 0.42), 0.9),
}
# category -> (material, z0, z1). Higher categories sit safely above lower ones.
CATS = {
    "green": ("grass", 0.02, 0.05),
    "commercial": ("commercial", 0.02, 0.05),
    "sports": ("sports", 0.02, 0.05),
    "parking": ("parking", 0.06, 0.12),
    "footway": ("asphalt", 0.10, 0.15),
    "road": ("road", 0.16, 0.30),
}


def fit_affine(geo_ring, local):
    """Least-squares affine lon/lat -> local metres (x along front, y backwards).
    The local outline may be listed reversed (made counter-clockwise): try both."""
    a = np.array([[p[0], p[1], 1.0] for p in geo_ring])
    best = None
    for cand in (local, list(reversed(local))):
        b = np.array(cand, float)
        m, *_ = np.linalg.lstsq(a, b, rcond=None)
        rms = float(np.sqrt(((a @ m - b) ** 2).sum(axis=1).mean()))
        if best is None or rms < best[1]:
            best = (m, rms)
    m, rms = best
    if rms > 2:
        raise SystemExit(f"footprint/local frame do not agree (rms {rms:.1f} m)")
    return m, rms


def polys(geom):
    """Yield every Polygon of a shapely geometry."""
    if geom.is_empty:
        return
    if isinstance(geom, Polygon):
        yield geom
    elif isinstance(geom, MultiPolygon):
        yield from geom.geoms
    elif hasattr(geom, "geoms"):
        for g in geom.geoms:
            yield from polys(g)


def add(cats, name, geom, clip):
    geom = geom.intersection(clip)
    if geom.is_empty:
        return
    pol = list(polys(geom))
    if pol:
        cats.setdefault(name, []).extend(pol)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--osm", required=True)
    ap.add_argument("--footprint", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--radius", type=float, default=170.0, help="clip surroundings to this radius around the building")
    a = ap.parse_args()

    fp = json.load(open(a.footprint))["features"][0]
    g = fp["geometry"]
    if g["type"] != "Polygon":
        raise SystemExit("footprint geometry must be Polygon")
    ring = g["coordinates"][0]
    if ring[0] == ring[-1]:
        ring = ring[:-1]
    geo_ring = [(c[0], c[1]) for c in ring]
    local = fp["properties"]["outline_local_m"]
    m, rms = fit_affine(geo_ring, local)
    print(f"frame fit rms {rms:.2f} m over {len(local)} vertices")

    def to_local(lon, lat):
        return (float(m[0, 0] * lon + m[1, 0] * lat + m[2, 0]),
                float(m[0, 1] * lon + m[1, 1] * lat + m[2, 1]))

    cx, cy = float(np.mean([p[0] for p in local])), float(np.mean([p[1] for p in local]))
    clip = Point(cx, cy).buffer(a.radius, resolution=24)

    osm = json.load(open(a.osm))
    cats = {}
    for e in osm.get("elements", []):
        if e["type"] != "way" or "geometry" not in e:
            continue
        t = e.get("tags", {})
        pts = [to_local(p["lon"], p["lat"]) for p in e["geometry"]]
        if len(pts) < 2:
            continue
        if t.get("highway"):
            kind = t["highway"]
            w = ROAD_WIDTH.get(kind, 6.0)
            if kind == "primary":
                w = 9 if t.get("oneway") == "yes" else 12
            if t.get("lanes"):
                try:
                    w = max(w, float(t["lanes"]) * 3.3)
                except ValueError:
                    pass
            try:
                buff = LineString(pts).buffer(w / 2, cap_style=2, join_style=2, resolution=2)
            except Exception:
                continue
            cat = "footway" if kind in ("footway", "path", "steps", "pedestrian", "cycleway") else "road"
            add(cats, cat, buff, clip)
        elif t.get("amenity") == "parking" and len(pts) >= 4:
            poly = Polygon(pts)
            if not poly.is_valid:
                poly = poly.buffer(0)
            add(cats, "parking", poly, clip)
        elif t.get("landuse") or t.get("leisure") or t.get("natural"):
            if len(pts) < 4:
                continue
            poly = Polygon(pts)
            if not poly.is_valid:
                poly = poly.buffer(0)
            lu = t.get("landuse") or t.get("leisure") or t.get("natural")
            key = {"grass": "green", "park": "green", "garden": "green", "commercial": "commercial",
                   "sports_centre": "sports", "pitch": "sports"}.get(lu)
            if key:
                add(cats, key, poly, clip)

    lines = ["# Medhanialem surroundings from OpenStreetMap (© OpenStreetMap contributors, ODbL)",
             "units(\"m\")"]
    R = a.radius + 8
    base = [(cx - R, cy - R), (cx + R, cy - R), (cx + R, cy + R), (cx - R, cy + R)]
    lines.append("base = extrude2d([" + ",".join(f"({x:.1f},{y:.1f})" for x, y in base)
                 + "], -0.3, 0) | mat(\"ground\", color=(0.72, 0.76, 0.72), roughness=0.95)")

    n = 0
    for key in ("green", "commercial", "sports", "parking", "footway", "road"):
        if key not in cats:
            continue
        u = unary_union(cats[key])
        if not u.is_valid:
            u = u.buffer(0)
        mat, z0, z1 = CATS[key]
        col, rough = MATS[mat]
        for poly in polys(u):
            poly = poly.buffer(0.25).buffer(-0.25).simplify(0.25)
            if poly.is_empty or poly.area < 4:
                continue
            ext = list(poly.exterior.coords)[:-1]
            if len(ext) < 3:
                continue
            coords = ",".join(f"({x:.1f},{y:.1f})" for x, y in ext)
            holes = ""
            hs = [list(h.coords)[:-1] for h in poly.interiors if len(h.coords) >= 4]
            if hs:
                holes = ", holes=[" + ",".join("[" + ",".join(f"({x:.1f},{y:.1f})" for x, y in h) + "]" for h in hs) + "]"
            n += 1
            lines.append(f"{key}_{n} = extrude2d([{coords}], {z0}, {z1}{holes}) "
                         f"| mat(\"{mat}\", color=({col[0]}, {col[1]}, {col[2]}), roughness={rough})")

    open(a.out, "w").write("\n".join(lines) + "\n")
    print(f"wrote {a.out}: {n + 1} parts ({n} surroundings + base)")
    meta = {"source": "OpenStreetMap (ODbL)", "osm_elements": len(osm.get("elements", [])),
            "parts": n + 1, "radius_m": a.radius, "frame_rms_m": round(rms, 2),
            "center_local": [round(cx, 1), round(cy, 1)]}
    json.dump(meta, open(a.out.rsplit(".", 1)[0] + ".json", "w"), indent=1)


if __name__ == "__main__":
    main()
