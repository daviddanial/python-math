"""Turn site_from_map.json (roads + neighbouring buildings in the building's frame) into a Sculta-Pipe script,
then (with --run) let Sculta build the site model:  site.glb + a preview picture.

Sculta (https://github.com/wrong-nebula/sculta, GPL-3.0, `npx -y sculta-3d`) is a headless, deterministic modeller:
the same JSON always gives the same model, which is why the site lives there and not in hand-made Blender files.
What it builds (all heights in metres, z up, same x/y as the building, so the two GLBs line up with no offset):
  ground     the plots, a 0.4 m slab with its top at 0.00
  roads      asphalt ribbons, top 0.04; width from the road class (ASSUMED, see site_from_map.json)
  sidewalks  3 m on each side of every road, top 0.15 (kerb height)
  islands    roundabout centre, splitter islands and medians (= holes in the road network), grass, top 0.25
  marking    lane dashes on the bigger roads and zebra crossings where they reach the roundabout (DECORATIVE, not surveyed)
  context_*  the neighbours as plain massing in three muted tones; height from the map, else ASSUMED. Outlines traced from
             pictures have saw teeth: tidy() straightens them
  trees      street trees on the sidewalks, a seeded scatter (DECORATIVE, not surveyed)
The building itself is NOT in here: it stays in its own GLB with the unit click targets.

  python cad/site_to_sculta.py projects/medhanialem/site_from_map.json --out projects/medhanialem/3d/site.sculta --run
Needs: pip install shapely ; Node 18+ for npx (sculta-3d is fetched from npm on first use).
"""
import argparse
import json
import math
import os
import subprocess
import sys

from shapely.geometry import LineString, Point, Polygon, box
from shapely.geometry.polygon import orient
from shapely.ops import unary_union
from shapely.strtree import STRtree

TREE_ROADS = {"primary": 9.0, "secondary": 10.0, "tertiary": 11.0, "residential": 12.0, "unclassified": 12.0}
SIDEWALK = 3.0


def polys(g):
    if g.is_empty:
        return []
    if g.geom_type == "Polygon":
        return [g]
    return [p for p in getattr(g, "geoms", []) if p.geom_type == "Polygon"]


def ring(cs):
    return "[" + ", ".join(f"({x:.2f}, {y:.2f})" for x, y in cs) + "]"


def clean(cs):
    """Rounded to 1 cm (as written), without repeated points or the closing point."""
    out = []
    for x, y in cs:
        q = (round(x, 2), round(y, 2))
        if not out or q != out[-1]:
            out.append(q)
    if len(out) > 1 and out[0] == out[-1]:
        out.pop()
    return out


def ext(poly, z0, z1, min_hole=0.5):
    """extrude2d(...) for a polygon, or None when simplifying leaves nothing Sculta can extrude."""
    p = poly.simplify(0.15)
    if p.is_empty or p.geom_type != "Polygon" or not p.is_valid or p.area < 1.0:
        return None
    p = orient(p, 1.0)
    e = clean(p.exterior.coords)
    if len(e) < 3 or not Polygon(e).is_valid or Polygon(e).area < 1.0:
        return None
    holes = [h for h in (clean(r.coords) for r in p.interiors) if len(h) >= 3 and Polygon(h).area > min_hole]
    s = f"extrude2d({ring(e)}, {z0:g}, {z1:g}"
    if holes:
        s += ", holes=[" + ", ".join(ring(h) for h in holes) + "]"
    return s + ")"


def ext_list(ps, z0, z1, min_hole=0.5):
    return [s for s in (ext(p, z0, z1, min_hole) for p in ps) if s]


def tidy(poly, tooth=1.6):
    """An outline without its saw teeth: notches and spikes narrower than 2 x tooth go, then nearly straight edges become straight."""
    if len(poly.exterior.coords) < 9:
        return poly
    how = {"join_style": "mitre", "mitre_limit": 2.0}
    tooth = tooth if len(poly.exterior.coords) < 20 else 1.7 * tooth
    p = poly.buffer(tooth, **how).buffer(-2 * tooth, **how).buffer(tooth, **how)
    p = max(polys(p), key=lambda q: q.area, default=None)
    if p is None or not 0.8 * poly.area < p.area < 1.25 * poly.area:
        return poly
    p = Polygon(p.exterior).simplify(1.5)
    return p if p.is_valid and p.geom_type == "Polygon" else poly


def bar(x, y, ux, uy, length, width):
    """A painted bar: centre, direction, length along it, width across it."""
    a, b = length / 2, width / 2
    return [(round(x + ux * i * a - uy * j * b, 2), round(y + uy * i * a + ux * j * b, 2)) for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))]


def along(line, at):
    """The point `at` metres along a line and the direction there."""
    p, q = line.interpolate(max(0.0, at - 0.5)), line.interpolate(min(line.length, at + 0.5))
    d = math.hypot(q.x - p.x, q.y - p.y) or 1.0
    m = line.interpolate(at)
    return m.x, m.y, (q.x - p.x) / d, (q.y - p.y) / d


def markings(car, road, islands):
    """Lane dashes (3 m, 5 m apart) in the middle of the bigger roads, and a zebra crossing where such a road reaches the roundabout."""
    big = [(g, r["width_m"]) for g, r in car if r["class"] in ("primary", "secondary", "tertiary") and g.length > 10]
    inner = road.buffer(-0.25)
    out, crossings = [], []
    rounds = [p for p in islands if 200 < p.area and p.area / (math.pi * p.minimum_rotated_rectangle.length ** 2 / 64) > 0.8]
    for isl in rounds:
        c, r0 = isl.centroid, math.sqrt(isl.area / math.pi)
        for g, w in big:
            ring_road = max(Point(q).distance(c) for q in g.coords) < r0 + 1.2 * w
            if ring_road:
                continue
            edge = c.buffer(r0 + 24, 48).exterior
            for hit in getattr(g.intersection(edge), "geoms", [g.intersection(edge)]):
                if hit.is_empty or hit.geom_type != "Point":
                    continue
                x, y, ux, uy = along(g, g.project(hit))
                if any(math.hypot(x - a, y - b) < 9 for a, b in crossings):
                    continue
                crossings.append((x, y))
                n = int((w - 1.0) // 1.1)
                for k in range(n + 1):
                    s = (k - n / 2) * 1.1
                    q = bar(x - uy * s, y + ux * s, ux, uy, 3.4, 0.55)
                    if inner.contains(Polygon(q)):
                        out.append(q)
    for i, (g, w) in enumerate(big):
        near = [(h, v) for j, (h, v) in enumerate(big) if j != i and h.distance(g) < v]
        for k in range(int(g.length // 8)):
            x, y, ux, uy = along(g, 4 + k * 8)
            p = Point(x, y)
            if any(p.distance(Point(c)) < 7 for c in crossings):
                continue
            busy = False
            for h, v in near:   # another carriageway over or beside this one: no line there
                if h.distance(p) < v / 2 + 0.5:
                    _, _, vx, vy = along(h, h.project(p))
                    ends = min(h.project(p), h.length - h.project(p)) < 1.0 and abs(ux * vx + uy * vy) > 0.94
                    busy = busy or not ends
            q = bar(x, y, ux, uy, 3.0, 0.22)
            if not busy and inner.contains(Polygon(q)):
                out.append(q)
    return out


def rnd(i, k):   # same seeded hash idea as Sculta's rand(i, seed): repeatable jitter
    x = math.sin(i * 12.9898 + k * 78.233) * 43758.5453
    return x - math.floor(x)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("site")
    ap.add_argument("--out", required=True, help="the .sculta script to write")
    ap.add_argument("--run", action="store_true", help="also run Sculta: <out>.glb and <out>_preview.png next to it")
    ap.add_argument("--max-trees", type=int, default=420)
    a = ap.parse_args()
    d = json.load(open(a.site))
    R, (cx, cy) = d["radius_m"], d["centre"]
    sq = box(cx - R, cy - R, cx + R, cy + R)
    own = Polygon(d["own_outline"])

    lines = [(LineString(r["pts"]), r) for r in d["roads"] if len(r["pts"]) >= 2]
    car = [(g, r) for g, r in lines if r["class"] not in ("footway", "path", "steps", "cycleway", "bridleway")]
    road = unary_union([g.buffer(r["width_m"] / 2, cap_style="round", join_style="round") for g, r in car]).intersection(sq)
    walk = unary_union([g.buffer(r["width_m"] / 2) for g, r in lines if (g, r) not in car]).intersection(sq)
    nb = [tidy(Polygon(b["outline"])) for b in d["buildings"]]
    blocked = unary_union(nb + [own.buffer(0.3)])
    # islands = small holes in the road network (roundabout centre, splitter islands, medians)
    islands = [Polygon(h) for p in polys(road) for h in p.interiors if 15 < Polygon(h).area < 6000]
    road_solid = unary_union([Polygon(p.exterior) for p in polys(road)])
    road = road_solid.difference(unary_union(islands)) if islands else road
    side = unary_union([g.buffer(r["width_m"] / 2 + SIDEWALK) for g, r in car]).intersection(sq)
    side = side.difference(road_solid).difference(blocked).union(walk.difference(road_solid).difference(blocked))

    # street trees: both sides of the bigger roads, in the middle of the sidewalk
    roads_tree = STRtree([p for p in polys(road_solid)])
    trees, tree_pts = [], []
    for gi, (g, r) in enumerate(car):
        step = TREE_ROADS.get(r["class"])
        if not step or g.length < step:
            continue
        off = r["width_m"] / 2 + SIDEWALK / 2
        for side_sign in (-1, 1):
            o = g.offset_curve(side_sign * off, join_style="round")
            for part in ([o] if o.geom_type == "LineString" else list(getattr(o, "geoms", []))):
                n = int(part.length // step)
                for k in range(n):
                    i = len(trees) + gi * 1000 + k
                    p = part.interpolate((k + 0.5 + (rnd(i, 1) - 0.5) * 0.5) * step)
                    if not sq.buffer(-6).contains(p) or blocked.buffer(1.8).contains(p) or own.buffer(4).contains(p):
                        continue
                    if any(roads_tree.geometries[j].buffer(0.9).contains(p) for j in roads_tree.query(p.buffer(1.0))):
                        continue
                    if any(p.distance(q) < 6.0 for q in tree_pts[-40:]):
                        continue
                    tree_pts.append(p)
                    s = 0.8 + 0.45 * rnd(i, 2)
                    trees.append((p.x, p.y, s, 360 * rnd(i, 3)))
                    if len(trees) >= a.max_trees:
                        break

    L = ["# Site around the building: generated by cad/site_to_sculta.py from " + os.path.basename(a.site) + " - do not edit by hand.",
         "# " + d["attribution"] + ". Road widths, most neighbour heights and the trees are ASSUMED (see the JSON).",
         "# Frame: " + d["frame"] + "; z up. Same frame as the building GLB.",
         ""]
    L.append(f"ground = {ext(sq, -0.4, 0.0)} | mat(\"site_ground\", color=(0.83, 0.82, 0.78), roughness=0.95)")
    L.append("roads = [" + ", ".join(ext_list([p for p in polys(road) if p.area > 4], 0.0, 0.04, 15)) +
             "] | mat(\"asphalt\", color=(0.22, 0.23, 0.25), roughness=0.92)")
    L.append("sidewalks = [" + ", ".join(ext_list([p for p in polys(side) if p.area > 2], 0.0, 0.15)) +
             "] | mat(\"paving\", color=(0.78, 0.76, 0.71), roughness=0.9)")
    forecourt = [p for p in islands if p.intersects(own)]   # streets all round the building: its own plot is paved, not a lawn
    lawns = [p for p in islands if not p.intersects(own)]
    if forecourt:
        L.append("forecourt = [" + ", ".join(ext_list([p.buffer(-0.2) for p in forecourt], 0.0, 0.16)) +
                 "] | mat(\"paving\", color=(0.78, 0.76, 0.71), roughness=0.9)")
    if lawns:
        L.append("islands = [" + ", ".join(ext_list([p.buffer(-0.2) for p in lawns], 0.0, 0.25)) +
                 "] | mat(\"grass\", color=(0.42, 0.53, 0.33), roughness=0.95)")
    paint = markings(car, road, islands)
    if paint:
        L.append("marks = [" + ", ".join(f"extrude2d({ring(q)}, 0.04, 0.055)" for q in paint) +
                 "] | mat(\"marking\", color=(0.93, 0.93, 0.90), roughness=0.8)")
    tones = [("context_light", (0.90, 0.89, 0.86)), ("context_mid", (0.84, 0.83, 0.80)), ("context_warm", (0.88, 0.85, 0.80))]
    for i, (b, poly) in enumerate(zip(d["buildings"], nb)):
        name, col = tones[i % 3]
        s = ext(poly, 0.0, float(b["height_m"]))
        if s:
            L.append(f"nb_{i} = {s} | mat(\"{name}\", color={col}, roughness=0.88)")
    if trees:
        L.append("_trunk = cyl(0.16, 2.6, segs=6, z0=0) | mat(\"bark\", color=(0.35, 0.29, 0.23), roughness=0.9)")
        L.append("_crown = icosphere(1.0, subdiv=1) | scale(1.7, 1.7, 2.0) | move(0, 0, 3.7) | mat(\"leaves\", color=(0.30, 0.43, 0.25), roughness=0.85)")
        L.append("_tree = _trunk | add(_crown)")
        L.append("inst(_tree, at=[" + ", ".join(f"({x:.2f}, {y:.2f}, 0.15)" for x, y, _, _ in trees) + "], rot=[" +
                 ", ".join(f"(0, 0, {r:.0f})" for _, _, _, r in trees) + "], scale=[" +
                 ", ".join(f"({s:.2f}, {s:.2f}, {s:.2f})" for _, _, s, _ in trees) + "], group=\"context/trees\", name=\"tree\")")
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    open(a.out, "w").write("\n".join(L) + "\n")
    print(f"{a.out}: {len(polys(road))} road pieces, {len(polys(side))} sidewalk pieces, {len(islands)} islands, "
          f"{len(nb)} neighbours, {len(trees)} trees, {len(paint)} painted bars", file=sys.stderr)
    if a.run:
        base = os.path.splitext(a.out)[0]
        cmd = ["npx", "-y", "sculta-3d", "eval", "--strict", "--scene", "--out", base + ".glb", "--render", base + "_preview.png"]
        print("running: " + " ".join(cmd) + " < " + a.out, file=sys.stderr)
        r = subprocess.run(cmd, input=open(a.out).read(), capture_output=True, text=True)
        log = (r.stdout or "") + (r.stderr or "")
        open(base + "_sculta.log", "w").write(log)
        print("\n".join(log.strip().splitlines()[-12:]), file=sys.stderr)
        sys.exit(r.returncode)


if __name__ == "__main__":
    main()
