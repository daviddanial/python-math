# CAD drawing standard: AutoCAD → 3D pipeline

The 3D model is built from **measured floor plans**, not from the photo (MASTER_PROMPT_v2 §3.1: a single photo cannot supply interior layout). One DXF per floor. `cad/dxf_to_layout.py` enforces every rule below and names the broken entity by its handle.

## 1. Files
| File | Content |
|---|---|
| `cad/building.json` | floor list: key, name, DXF file name, elevation (m), floor-to-floor height, slab thickness, unit height |
| `cad/drawings/FLR_ground.dxf`, `FLR_1.dxf` … | one plan per floor, same origin (0,0) and orientation on every floor |

Floor keys must equal the database `floor_key` values: `ground`, `1`, `2`, `3`, `4` (basement: `b1`).

## 2. Units & origin
- Drawing units: **meters** (`INSUNITS = 6`). Centimeter/millimeter drawings are converted automatically if INSUNITS is set; if it is unset, the converter assumes meters and warns.
- Every floor uses the **same origin**, e.g. the south-west corner of the building at (0,0), so floors stack correctly in 3D.
- Plan X = east, plan Y = north.

## 3. Layers (run `cad/autocad/setup_layers.scr` once per drawing: `SCRIPT` command)
| Layer | Entity | Rules |
|---|---|---|
| `A-FOOTPRINT` | 1 closed LWPOLYLINE | outer outline of the floor slab. Exactly one per drawing |
| `A-UNIT` | closed LWPOLYLINE per shop | the rentable area of each unit; must lie inside the footprint; units must not overlap (> 0.01 m²) |
| `A-UNIT-LABEL` | TEXT or MTEXT | exactly **one** label inside each unit outline = unit number exactly as in the system (`003`, `204` — keep leading zeros, capitals only) |
| `A-COMMON` | closed LWPOLYLINE (optional) | corridors, stairs, toilets: shown in 3D, clicking selects the floor |
| `A-WALL` | anything (optional) | ignored by the converter (for the architect's own use) |

Closed means the polyline's *Closed* property is Yes (PEDIT → Close), not just end points touching. Arcs inside polylines are fine (flattened to 5 cm chords). Do not use blocks, hatches, regions or splines on the A-* layers.

## 4. Unit numbering must match the database
Before building, `scripts/build_3d.sh` downloads `GET /api/v1/buildings/destabet/layout` and fails if any unit is in the drawings but not in the database, or the reverse, or is on another floor. Add missing units in the web app (Units → + Add) first, or fix the label.

Known gap: the Floor List shows **3 units on Floor 3**, but only **301** is known. The 2 others must be added to both the database and the drawings.

## 5. Export
`SAVEAS` (or `DXFOUT`), format **AutoCAD 2018 DXF**, file name `FLR_<key>.dxf`, to `cad/drawings/`. Copy them to the VPS:
`scp cad/drawings/*.dxf user@VPS:~/destabet-platform/cad/drawings/`

## 6. Checklist per floor
- [ ] INSUNITS = 6 (meters), origin consistent with other floors
- [ ] 1 closed footprint on A-FOOTPRINT
- [ ] every shop = 1 closed polyline on A-UNIT + 1 label on A-UNIT-LABEL inside it
- [ ] labels = database unit numbers (leading zeros kept)
- [ ] no overlaps, nothing outside the footprint
- [ ] saved as AutoCAD 2018 DXF named as in building.json
