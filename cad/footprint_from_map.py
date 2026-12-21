"""Measure a building's outline from open map data (no AutoCAD, no tape measure) for cad/rough_to_layout.py.

Reads the building footprint at a latitude/longitude from Overture Maps. Overture combines OpenStreetMap,
Microsoft and Google building outlines; the files are public on AWS S3 and need no key. The script converts
the outline to metres in the rough-spec frame:
  x = along the FRONT, left to right as seen by someone standing in front of it,
  y = from the front backwards.
It prints a `footprint: {outline: ...}` block to paste into the spec, plus the size, and saves the outline as
GeoJSON for checking on any map.

Accuracy: map outlines are usually within 1-3 m in cities, but they are traced from aerial photos, so the
ROOF edge is drawn, not the walls. Mark the values as "from map" and confirm the long sides with a pacing or a tape.

Usage:
  python cad/footprint_from_map.py --lat 8.997657 --lon 38.786218 --front-faces east \\
      --out projects/medhanialem/footprint_from_map.geojson
  --front-faces: the compass direction the main entrance/shop fronts face (n, ne, e, se, s, sw, w, nw, or degrees).
Needs: pip install pyarrow shapely pyproj numpy   (internet access to *.amazonaws.com)
Map data © OpenStreetMap contributors (ODbL) and the other Overture sources; keep this attribution with the outline.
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
import pyarrow.fs as pafs
import shapely
from pyproj import Transformer
from shapely.geometry import Point, Polygon

BUCKET = "overturemaps-us-west-2"
COMPASS = {"n": 0, "ne": 45, "e": 90, "se": 135, "s": 180, "sw": 225, "w": 270, "nw": 315,
           "north": 0, "east": 90, "south": 180, "west": 270}


def s3():
    proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    kw = {"anonymous": True, "region": "us-west-2"}
    if proxy:
        kw["proxy_options"] = proxy
    ca = os.environ.get("AWS_CA_BUNDLE") or os.environ.get("SSL_CERT_FILE")
    if ca:
        kw["tls_ca_file_path"] = ca
    return pafs.S3FileSystem(**kw)


def latest_release(fs):
    sel = pafs.FileSelector(f"{BUCKET}/release/", recursive=False)
    rels = sorted(i.base_name for i in fs.get_file_info(sel) if i.type == pafs.FileType.Directory)
    if not rels:
        sys.exit("no Overture releases found")
    return rels[-1]


def buildings_near(fs, release, lat, lon, r_deg=0.0012):
    d = ds.dataset(f"{BUCKET}/release/{release}/theme=buildings/type=building/", filesystem=fs, format="parquet")
    b = lambda k: pc.field(("bbox", k))  # noqa: E731
    flt = (b("xmin") < lon + r_deg) & (b("xmax") > lon - r_deg) & (b("ymin") < lat + r_deg) & (b("ymax") > lat - r_deg)
    cols = [c for c in ("id", "geometry", "names", "height", "num_floors", "sources") if c in d.schema.names]
    return d.to_table(filter=flt, columns=cols).to_pylist()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--lat", type=float, required=True)
    ap.add_argument("--lon", type=float, required=True)
    ap.add_argument("--front-faces", required=True, help="compass direction the front faces: n/ne/e/... or degrees")
    ap.add_argument("--release", help="Overture release (default: latest)")
    ap.add_argument("--out", help="save the outline (lon/lat) and its metadata as GeoJSON")
    a = ap.parse_args()
    ff = a.front_faces.lower()
    bearing = float(COMPASS[ff]) if ff in COMPASS else float(ff)

    fs = s3()
    release = a.release or latest_release(fs)
    t0 = time.time()
    print(f"reading Overture {release} building outlines near {a.lat}, {a.lon} (about 30-90 s)...", file=sys.stderr)
    rows = buildings_near(fs, release, a.lat, a.lon)
    zone = int((a.lon + 180) // 6) + 1
    epsg = (32600 if a.lat >= 0 else 32700) + zone          # UTM zone of the point: metres
    T = Transformer.from_crs(4326, epsg, always_xy=True)
    to_m = lambda g: shapely.transform(g, lambda c: np.column_stack(T.transform(c[:, 0], c[:, 1])))  # noqa: E731
    here = to_m(Point(a.lon, a.lat))
    best = None
    for r in rows:
        g = shapely.from_wkb(r["geometry"])
        if g.geom_type == "MultiPolygon":
            g = max(g.geoms, key=lambda p: p.area)
        if g.geom_type != "Polygon":
            continue
        gm = to_m(g)
        d = gm.distance(here)
        if best is None or d < best[0] or (d == 0 and gm.area > best[2].area):
            best = (d, r, gm, g)
    if best is None or best[0] > 25:
        sys.exit(f"no building outline within 25 m of {a.lat}, {a.lon} — check the point, or trace the outline by hand")
    dist, row, gm, gll = best
    srcs = sorted({f"{s.get('dataset')} {s.get('record_id') or ''}".strip() for s in (row.get("sources") or [])})
    name = (row.get("names") or {}).get("primary")

    # frame: front = the side of the minimum rotated rectangle whose outward normal is closest to the given bearing
    mrr = list(gm.minimum_rotated_rectangle.exterior.coords)[:4]
    c = gm.centroid
    best_side = None
    for i in range(4):
        p, q = np.array(mrr[i]), np.array(mrr[(i + 1) % 4])
        mid = (p + q) / 2
        e = (q - p) / np.linalg.norm(q - p)
        n = np.array([e[1], -e[0]])                                # perpendicular to the side...
        if np.dot(n, mid - np.array([c.x, c.y])) < 0:              # ...pointing out of the building
            n = -n
        nb = math.degrees(math.atan2(n[0], n[1])) % 360          # compass bearing of the outward normal
        diff = abs((nb - bearing + 180) % 360 - 180)
        if best_side is None or diff < best_side[0]:
            best_side = (diff, n, nb, float(np.linalg.norm(q - p)))
    diff, n, nb, front_len = best_side
    if diff > 30:
        print(f"WARNING: the closest side faces {nb:.0f}°, {diff:.0f}° away from --front-faces {bearing:.0f}°", file=sys.stderr)
    u = np.array([-n[1], n[0]])   # along the front, to the RIGHT of a viewer facing the building
    v = -n                        # from the front backwards
    pts = np.array(gm.exterior.coords)[:-1]
    xs, ys = pts @ u, pts @ v
    x0, y0 = xs.min(), ys.min()
    local = [[round(float(x - x0), 1), round(float(y - y0), 1)] for x, y in zip(xs, ys)]
    poly = Polygon(local)
    if not poly.exterior.is_ccw:
        local = local[::-1]
    w, dpt = float(xs.max() - x0), float(ys.max() - y0)

    print(f"# Building: {name or '(no name)'}  — sources: {', '.join(srcs)}  — Overture {release}")
    print(f"# Map data © OpenStreetMap contributors (ODbL) and other Overture Maps sources.")
    print(f"# Outline area {gm.area:.0f} m², perimeter {gm.length:.0f} m; {dist:.1f} m from the given point.")
    print(f"# Front faces {nb:.0f}° (asked {bearing:.0f}°). Size in this frame: {w:.1f} m along the front x {dpt:.1f} m deep.")
    print(f"# x = along the front, left to right seen from the street; y = from the front backwards. Values are FROM MAP (roof edge).")
    print("footprint:")
    print("  outline: " + json.dumps(local))
    print(f"done in {time.time() - t0:.0f} s", file=sys.stderr)
    if a.out:
        feat = {"type": "Feature", "geometry": json.loads(shapely.to_geojson(gll)),
                "properties": {"name": name, "sources": srcs, "overture_release": release, "overture_id": row.get("id"),
                               "area_m2": round(gm.area, 1), "front_bearing_deg": round(nb, 1),
                               "along_front_m": round(w, 1), "depth_m": round(dpt, 1), "outline_local_m": local,
                               "attribution": "© OpenStreetMap contributors (ODbL); Overture Maps Foundation"}}
        os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
        json.dump({"type": "FeatureCollection", "features": [feat]}, open(a.out, "w"), indent=1)
        print(f"saved {a.out}", file=sys.stderr)


if __name__ == "__main__":
    main()
