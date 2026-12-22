"""Generate SAMPLE floor-plan DXFs that follow CAD_STANDARD.md, so the whole 3D pipeline can be tested
before real measured drawings exist. Geometry is invented (a 40 x 20 m block with a central corridor);
unit numbers are the ones seen in the app screenshots. Replace these files with real AutoCAD exports.

Usage: python cad/make_sample_dxf.py cad/building.json cad/drawings
"""
import json
import sys
from pathlib import Path

import ezdxf

UNITS_BY_FLOOR = {
    "ground": ["003", "004", "005", "006", "007"],
    "1": ["101", "102", "106"],
    "2": ["201", "203", "204", "208"],
    "3": ["301"],          # Floor List says 3 units; only 301 is known — add the other two when known
    "4": [],
}
W, D, CORRIDOR = 40.0, 20.0, 4.0  # footprint width/depth, corridor depth (m)


def rect(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def make_floor(path: Path, key: str, units: list[str]):
    doc = ezdxf.new("R2018", setup=True)
    doc.units = ezdxf.units.M
    for name, color in [("A-FOOTPRINT", 7), ("A-UNIT", 3), ("A-UNIT-LABEL", 2), ("A-COMMON", 8), ("A-WALL", 1)]:
        doc.layers.add(name, color=color)
    msp = doc.modelspace()
    msp.add_lwpolyline(rect(0, 0, W, D), close=True, dxfattribs={"layer": "A-FOOTPRINT"})
    y_c0, y_c1 = (D - CORRIDOR) / 2, (D + CORRIDOR) / 2
    msp.add_lwpolyline(rect(0, y_c0, W, y_c1), close=True, dxfattribs={"layer": "A-COMMON"})
    # units alternate south/north of the corridor
    south = units[0::2]
    north = units[1::2]
    for row, y0, y1 in ((south, 0.0, y_c0), (north, y_c1, D)):
        if not row:
            continue
        w = W / len(row)
        for i, num in enumerate(row):
            x0, x1 = i * w, (i + 1) * w
            msp.add_lwpolyline(rect(x0, y0, x1, y1), close=True, dxfattribs={"layer": "A-UNIT"})
            msp.add_text(num, height=0.8, dxfattribs={"layer": "A-UNIT-LABEL"}).set_placement(
                ((x0 + x1) / 2, (y0 + y1) / 2), align=ezdxf.enums.TextEntityAlignment.MIDDLE_CENTER)
    msp.add_text(f"SAMPLE GEOMETRY - FLR_{key}", height=0.5, dxfattribs={"layer": "0"}).set_placement((0, -2))
    doc.saveas(path)


def main():
    cfg = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    out = Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    for f in cfg["floors"]:
        make_floor(out / f["dxf"], f["key"], UNITS_BY_FLOOR.get(f["key"], []))
        print("wrote", out / f["dxf"])


if __name__ == "__main__":
    main()
