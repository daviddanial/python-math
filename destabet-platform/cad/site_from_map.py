"""The streets and neighbouring buildings around a property, from open map data, in the building's own frame.
Companion of cad/footprint_from_map.py: it reads the outline that script saved, rebuilds the same local frame
  x = along the FRONT, left to right seen from the street; y = from the front backwards; metres
and fetches from Overture Maps (public on AWS S3, no key):
  - road and path centre lines (theme=transportation, type=segment), with their class (primary, residential, ...)
  - neighbouring building outlines (theme=buildings), with height or floor count where the map has one.
The result is a JSON file for cad/site_to_sculta.py, which turns it into a site model (roads, kerbs, islands,
neighbour blocks, trees) that the 3D viewer and the renders show around the building.

Accuracy: centre lines and outlines are usually within 1-3 m. Road WIDTHS are not in the map: they come from the
class (see WIDTH, ASSUMED). Heights: map value if any, else floors x 3.3 m, else a seeded guess of 2-5 floors
(ASSUMED) - the neighbours are context only, drawn as plain massing, never as their real facades.

Usage:
  python cad/site_from_map.py --footprint projects/medhanialem/footprint_from_map.geojson \\
      --radius 220 --out projects/medhanialem/site_from_map.json
Needs: pip install pyarrow shapely pyproj numpy   (internet access to *.amazonaws.com)
Map data © OpenStreetMap contributors (ODbL) and the other Overture Maps sources; keep this attribution with it.
"""
import argparse
import json
import math
import os
import sys
import time

import numpy as np
import pyarrow.compute as pc
import pyarrow.dataset as ds
import shapely
from pyproj import Transformer
from shapely.geometry import LineString, Point, Polygon, box

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from footprint_from_map import BUCKET, latest_release, s3  # noqa: E402  (same S3 access, proxy and CA handling)

# carriageway width by Overture road class, metres (ASSUMED: the map has no widths)
WIDTH = {"motorway": 16.0, "trunk": 16.0, "primary": 14.0, "secondary": 11.0, "tertiary": 9.0,
         "residential": 7.0, "unclassified": 7.0, "living_street": 6.0, "service": 5.0, "unknown": 6.0,
         "pedestrian": 4.0, "footway": 2.5, "steps": 2.0, "cycleway": 2.0, "path": 2.0, "track": 3.0, "bridleway": 2.0}


def frame_from_footprint(feat):
    """Rebuild footprint_from_map.py's frame: returns to_local(x_utm, y_utm) -> (x, y) and the UTM transformer."""
    p = feat["properties"]
    ring = feat["geometry"]["coordinates"][0]
    lon, lat = ring[0]
    zone = int((lon + 180) // 6) + 1
    epsg = (32600 if lat >= 0 else 32700) + zone
    T = Transformer.from_crs(4326, epsg, always_xy=True)
    gm = Polygon([T.transform(x, y) for x, y in ring])
    bearing = float(p["front_bearing_deg"])
    mrr = list(gm.minimum_rotated_rectangle.exterior.coords)[:4]
    c = gm.centroid
    best = None
    for i in range(4):
        a, b = np.array(mrr[i]), np.array(mrr[(i + 1) % 4])
        e = (b - a) / np.linalg.norm(b - a)
        n = np.array([e[1], -e[0]])
        if np.dot(n, (a + b) / 2 - np.array([c.x, c.y])) < 0:
            n = -n
        nb = math.degrees(math.atan2(n[0], n[1])) % 360
        diff = abs((nb - bearing + 180) % 360 - 180)
        if best is None or diff < best[0]:
            best = (diff, n)
    n = best[1]
    u, v = np.array([-n[1], n[0]]), -n
    pts = np.array(gm.exterior.coords)[:-1]
    x0, y0 = (pts @ u).min(), (pts @ v).min()

    def to_local(xy):
        xy = np.asarray(xy, dtype=float)
        return np.column_stack([xy @ u - x0, xy @ v - y0])

    # check against the outline the footprint script saved (same building, same frame)
    mine = to_local(pts)
    saved = np.array(p["outline_local_m"], dtype=float)
    err = max(min(np.hypot(*(q - s)) for s in saved) for q in mine)
    if err > 0.2:
        sys.exit(f"frame check failed: the rebuilt outline is {err:.2f} m off the saved one")
    return to_local, T, err


def read(fs, release, theme, typ, cols, lon, lat, r_deg):
    d = ds.dataset(f"{BUCKET}/release/{release}/theme={theme}/type={typ}/", filesystem=fs, format="parquet")
    b = lambda k: pc.field(("bbox", k))  # noqa: E731
    flt = (b("xmin") < lon + r_deg) & (b("xmax") > lon - r_deg) & (b("ymin") < lat + r_deg) & (b("ymax") > lat - r_deg)
    return d.to_table(filter=flt, columns=[c for c in cols if c in d.schema.names]).to_pylist()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--footprint", required=True, help="GeoJSON saved by cad/footprint_from_map.py")
    ap.add_argument("--radius", type=float, default=220.0, help="half-size of the square around the building, metres")
    ap.add_argument("--release", help="Overture release (default: the one the footprint came from, else latest)")
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    feat = json.load(open(a.footprint))["features"][0]
    to_local, T, err = frame_from_footprint(feat)
    p = feat["properties"]
    fs = s3()
    release = a.release or p.get("overture_release") or latest_release(fs)
    ring = np.array(feat["geometry"]["coordinates"][0])
    lon, lat = ring[:, 0].mean(), ring[:, 1].mean()
    r_deg = (a.radius + 60) / 111_000 / max(0.2, math.cos(math.radians(lat)))
    own = Polygon(p["outline_local_m"])
    cx, cy = own.centroid.x, own.centroid.y
    clip = box(cx - a.radius, cy - a.radius, cx + a.radius, cy + a.radius)
    to_m = lambda g: shapely.transform(g, lambda c: to_local(np.column_stack(T.transform(c[:, 0], c[:, 1]))))  # noqa: E731
    t0 = time.time()

    print(f"reading Overture {release} roads near {lat:.6f}, {lon:.6f} ...", file=sys.stderr)
    roads = []
    for r in read(fs, release, "transportation", "segment", ("id", "geometry", "subtype", "class", "subclass", "names"), lon, lat, r_deg):
        if (r.get("subtype") or "road") != "road":
            continue
        g = to_m(shapely.from_wkb(r["geometry"])).intersection(clip)
        parts = [g] if g.geom_type == "LineString" else list(getattr(g, "geoms", []))
        cls = r.get("class") or "unknown"
        for part in parts:
            if part.geom_type != "LineString" or part.length < 1.0:
                continue
            roads.append({"id": r["id"], "class": cls, "subclass": r.get("subclass"),
                          "name": (r.get("names") or {}).get("primary"), "width_m": WIDTH.get(cls, 6.0),
                          "pts": [[round(x, 2), round(y, 2)] for x, y in part.coords]})

    print(f"reading Overture {release} buildings ...", file=sys.stderr)
    blds = []
    for r in read(fs, release, "buildings", "building", ("id", "geometry", "names", "height", "num_floors"), lon, lat, r_deg):
        if r["id"] == p.get("overture_id"):
            continue
        g = shapely.from_wkb(r["geometry"])
        polys = [g] if g.geom_type == "Polygon" else list(getattr(g, "geoms", []))
        for poly in polys:
            pm = to_m(poly).buffer(0)
            if pm.is_empty or pm.area < 12 or not pm.intersects(clip) or pm.intersects(own.buffer(-0.5)):
                continue
            pm = pm.intersection(clip)
            if pm.geom_type != "Polygon":
                continue
            pm = pm.simplify(0.3)
            h, floors = r.get("height"), r.get("num_floors")
            if h:
                src = "MAP"
            elif floors:
                h, src = floors * 3.3, "MAP floors x 3.3 m"
            else:
                seed = int(r["id"].replace("-", "")[:8], 16)
                h, src = 3.3 * (2 + seed % 4), "ASSUMED"
            blds.append({"id": r["id"], "name": (r.get("names") or {}).get("primary"), "height_m": round(float(h), 1),
                         "floors": floors, "height_src": src,
                         "outline": [[round(x, 2), round(y, 2)] for x, y in list(pm.exterior.coords)[:-1]]})

    out = {"attribution": "Map data © OpenStreetMap contributors (ODbL); Overture Maps Foundation",
           "overture_release": release, "footprint": os.path.basename(a.footprint), "frame_check_m": round(float(err), 3),
           "frame": "x = along the front (left to right seen from the street), y = from the front backwards, metres",
           "radius_m": a.radius, "centre": [round(cx, 2), round(cy, 2)],
           "road_widths": "ASSUMED from the road class: " + ", ".join(f"{k} {v:g} m" for k, v in WIDTH.items()),
           "own_outline": p["outline_local_m"], "roads": roads, "buildings": blds}
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    json.dump(out, open(a.out, "w"), indent=1)
    by = {}
    for r in roads:
        by[r["class"]] = by.get(r["class"], 0) + 1
    print(f"{len(roads)} road pieces {by}; {len(blds)} buildings "
          f"({sum(b['height_src'] == 'ASSUMED' for b in blds)} with assumed height); frame check {err:.3f} m; "
          f"{time.time() - t0:.0f} s -> {a.out}", file=sys.stderr)


if __name__ == "__main__":
    main()
