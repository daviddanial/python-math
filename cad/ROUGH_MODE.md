# No AutoCAD? Build the 3D model from a photo + rough sizes

Use this when the owner has **no floor plans**: only a photo of the building, an idea of its size, and the
list of shops per floor. The result is a working, clickable 3D model: every unit is coloured by status and
opens its panel. The geometry is **schematic**. Units are rectangles in rows along a corridor, sized from your
numbers. The web and mobile apps show **"Approximate layout (not measured)"** for these models.

You can replace it later with measured AutoCAD plans (`cad/CAD_STANDARD.md`). The unit numbers stay the same,
so nothing in the database changes.

```
units in the DB ──► rough_spec.yaml (sizes, corridor, photo corners) ──► layout.json ──► Blender ──► GLB
                         ▲ you fill this in                          (same format as the AutoCAD path)
front.jpg ──────────────┘  straightened and put on the facade
```

## 1. What to collect from the owner (10 minutes)

| Item | How to get it | Example |
|---|---|---|
| Outside width (street side) and depth | **From open map data** with `cad/footprint_from_map.py` (below), or pace it (1 step ≈ 0.75 m), or use a map's measure tool | 40 m × 20 m |
| Number of floors, and the storey height | Count windows in the photo; a storey is usually 3.2–4.0 m | 5 floors, 3.6 m |
| Corridor type | Ask "are shops on both sides of a corridor, or along an open gallery?" | central, 4 m |
| Shops per floor **in order** from the left of the street side | Walk the floor; the order matters more than the sizes | 003, 004, 005 / 006, 007 |
| Approximate size of each shop | m² from the lease, or shop-front width in steps | 004 ≈ 80 m² |
| 1–4 photos of the building faces | As straight-on as possible, whole face in the frame | front.jpg |

Every unit must already exist in the app (**Units → + Add**). The tool refuses unit numbers the database does not know.

### Outline from open map data (no tape measure)

Most city buildings are already drawn in OpenStreetMap. `cad/footprint_from_map.py` reads the outline at a map point
from Overture Maps: public files on AWS S3, no key needed, and they include OpenStreetMap, Microsoft and Google buildings.
It turns the outline into metres in this spec's frame and prints a `footprint: outline:` block ready to paste.

```bash
pip install -r cad/requirements.txt          # adds pyarrow and pyproj; needs internet access to *.amazonaws.com
# lat/lon: right-click the building in any map → copy the coordinates. --front-faces: the compass side the shop fronts face.
python cad/footprint_from_map.py --lat 8.997657 --lon 38.786218 --front-faces east \
    --out projects/medhanialem/footprint_from_map.geojson
```

- It takes the building polygon under (or nearest to) the point.
- "Front" is the side of the building's smallest bounding rectangle that faces closest to `--front-faces`.
- It prints the size along the front × depth, area, perimeter and source, e.g. `OpenStreetMap w196817802`.
- Open the `.geojson` on geojson.io or in QGIS to check that it picked the right building.
- A map outline is the **roof edge traced from aerial photos**, usually within 1–3 m. Mark it "from map" and pace the two long sides to confirm.
- It does not know storeys, inner walls or a tower on top: those still come from photos, the owner or measurement.
- Keep the attribution **"© OpenStreetMap contributors (ODbL)"** with the outline (the script writes it into the GeoJSON).
- Short Google Maps share links (`maps.app.goo.gl/...`) cannot be read by the script: open the link, then copy the coordinates.

## 2. Make the spec

```bash
scripts/build_3d.sh --rough-init 40 20      # width depth in metres → writes cad/rough_spec.yaml listing every DB unit
```
Edit `cad/rough_spec.yaml`. A full example is in `cad/rough_spec.example.yaml`. The rules:

- `floors[].key` must match the app's floor keys (`ground`, `1`, `2`, …, `b1`). Quote unit numbers: `"003"`.
- In each floor, list units **in order**: first along the front (street) side from left to right, then along the back.
  With `corridor.layout: central`, the tool splits them into front and back rows by size. To force a row, add `side: front` or `side: back`.
- Each unit can have one size:
  - `area_m2: 45`: the real area if you know it;
  - `width_m: 6`: the shop-front width (good when you paced it);
  - no size: the unit shares the remaining length equally with the other unsized units.
- If the sizes leave spare length in a row, it is drawn as grey common area (stairs, toilets). Set `stretch: true`
  (for the whole spec or one floor) to stretch units to fill the row instead. Sizes that do not fit are shrunk, with a warning.
- **Real shape instead of a rectangle**: `footprint: {outline: [[x, y], ...]}` in metres. x is along the front and y is from the front backwards.
  List the points in order around the building; a curved corner is a few points along the curve.
  Units are cut to the outline, so a unit at a curved corner becomes smaller.
  An example is `projects/medhanialem/rough_spec.draft.yaml`.
- **Open atrium** (a void in the middle of the hall, with galleries around it): `corridor: {layout: central, width_m: 12, atrium_m: 6, atrium_ends_m: 4}`.
  - The void is cut out of every floor except the lowest one listed. That floor is the atrium's floor.
  - Set `atrium: false` on a floor that covers the void, or `atrium: true` to force it.
- **Keep building settings when the unit list changes**: `scripts/build_3d.sh --rough-init OLD_OR_DRAFT.yaml NEW.yaml`.
  It keeps the footprint, corridor, heights, photos, per-floor overrides and per-unit sizes and order, and lists the database's current units.
  Units with a size in the database get it as `area_m2`.
- Per-floor overrides:
  - `footprint: {width_m, depth_m, offset_x_m, offset_y_m}` for set-back upper floors;
  - `corridor: {layout, width_m}`;
  - `elevation_m` for irregular floor heights.
- Corridor layouts:
  - `central`: shops on both sides;
  - `front`: a gallery on the street side, shops behind it;
  - `back`;
  - `none`: one row filling the whole depth.

### Facade photos (optional, recommended)
```yaml
facade_photos:
  - {file: photos/front.jpg, facing: south, corners: [[412, 180], [3610, 95], [3700, 2890], [380, 2950]]}
```
- Put the photo in `cad/photos/`. `facing: south` is the street/front side (the side the width is measured along).
  The other sides are `north` (back), `east` (right when facing the front) and `west`.
- `corners`: the pixel positions of the face's **top-left, top-right, bottom-right, bottom-left** corners in the photo.
- Optional per photo: `max_px: 1024 | 2048 | 4096` (texture size, default 2048; 4096 only for a close, sharp photo, the GLB grows)
  and `sharpen: 0..1` (unsharp mask after straightening, default 0.7; 0 = off). See `blender/EXTERIOR_SHARP.md` for the full sharp-exterior steps.
  Read them from any image viewer that shows pixel coordinates (GIMP, Photoshop, Paint, or `python -c "from PIL import Image; print(Image.open('cad/photos/front.jpg').size)"` for the size).
- The tool straightens the photo to the facade's real proportions: `3d-build/facade_south_front.jpg` (side + photo name).
- It also writes `3d-build/facade_south_front_corners_check.jpg` with your four corners drawn on the original. **Look at it.**
  The magenta outline must sit on the building's corners.
- Without `corners`, the whole photo is stretched onto the face. Only do that if it is already cropped straight-on.
- The photo is embedded in the GLB that everyone with the app downloads. Before using it, crop or blur faces,
  readable number plates and phone numbers.
- **Which part of the building a photo covers.** By default, a photo covers the lowest block: the whole podium, up to the last floor with the ground-floor outline.
  - `from_floor` / `up_to_floor` (floor keys) and `range_m: [from, to]` (plan metres: x for south/north, y for east/west) place a photo on part of the building, such as the tower:
    ```yaml
      - {file: photos/tower_front.jpg, facing: south, from_floor: "5", up_to_floor: "10", corners: [...]}
    ```
  - The photo goes on the face of `from_floor`'s outline. A tower that is set back from the podium front gets its photo on its own front.

### Podium + tower (floors with a smaller outline)
Give the upper floors their own `footprint: {outline: ...}`.
- The model then gets a stepped shell: the podium block up to its top floor, and the tower block above it.
- Each block has its own roof; the podium roof is left open where the tower stands.
- Tower floors normally have no atrium. Set `atrium: false` and a narrower `corridor` on them.

Example: `projects/medhanialem/rough_spec.draft.yaml` (5-level mall + 6 tower floors).

### Curved front, open galleries and a tower over one end
| key | where | what it does |
|---|---|---|
| `front: {path: [[x, y], …], smooth: true}` | top level | the street side: a run of consecutive `footprint.outline` points, left to right. With `smooth`, it becomes a smooth curve (Catmull-Rom = Bezier, `cad/front_curve.py`) |
| `front_setback_m: 2.5` | per floor | the shop fronts stand this far behind the front (the gallery depth). Units are cut to the smaller shape; gallery slabs and railings are drawn by `blender/facade_kit.py`, not as units |
| `clip_box: [x_min, y_min, x_max, y_max]` | per floor | keeps only this part of the outline, e.g. a tower over one end of the podium |
| `back: {path, smooth}` / `back_setback_m` | top level / per floor | the back has galleries too (it mirrors the front): same as `front`, the back's outline points right to left |
| `tip: {path, smooth: false}` / `tip_setback_m` | top level / per floor | a block at one end with flat walls and no gallery (its own facade in `facade_spec.yaml` `tip:`) |
| `corridor.atrium_from_x_m`, `atrium_to_x_m`, `atrium_centre_y_m`, `atrium_round_ends` | top level | where the open void runs, and galleries that curve round its ends |
| `entrance: {centre_x_m, width_m, floors: ["ground"]}` | top level | the main door: on those floors the street-side shop row leaves an **alley** from the shop fronts to the hall, `width_m` wide, centred at `x = centre_x_m`. The alley is common area; the row's shops get narrower, never fewer. The layout gets `floors[].entrance.alley`; the door and the alley's look come from `facade_spec.yaml` `entrance:` |
| `entrance.floors: ["ground", "1"]`, `entrance.hall_to_y_m: 14.6` | top level | a hall two floors high behind the main door: on the upper floor the hall is open up to that line, there a gallery crosses it |
| `stairs: [{id, from, to, x_m: [a, b], y_m: [c, d], first, turns, unit}]` | top level | stairs. The box (metres) is the hole in the slabs. `first` = the way one walks at the start (`left`/`right` along the street, `front`/`back` across). `turns: true` = two flights per floor with a landing. `unit: G05` = the shop's own stair, inside it. The person view walks up and down them |
| `x_m: [from, to]` | per unit | where the unit begins and ends along the street, instead of a size. `null` = to the end of the building. The units of one row all have it, or none |
| `part_of: "G05"` | per unit | this piece belongs to a shop on the floor below. It is drawn, but it is no unit of its own: not in the database, not counted by `--expect` |
| `use: bank` | per unit | how the front looks and what the person view shows as long as nobody has chosen the kind in the app (short names: `web/src/three/shopKinds.ts`) |
| `split_like: "2"` | per floor | the same walls as that floor. The units take its places in the order of the list: front row left to right, then the back row. Both floors need the same number of units |
| `key: "b1"` | per floor | a floor under the ground (`b1`, `b2` …): it gets a negative height by itself. The street side (sunken walk, stairs from the pavement) is in `facade_spec.yaml` `underground:` |
| `place: {lat, lon, utc_offset, front_bearing_deg}` | top level | where the building stands and which way its front faces (degrees from north, clockwise; 90 = east). The 3D's clock puts the sun where it really is (`docs/3D_VIEW.md`) |
| `draft_revision: N` | top level | in a project's `rough_spec.draft.yaml`: raise it when the draft changes, so `scripts/project.sh <name> model` makes `rough_spec.yaml` from the draft again (old one kept as `.bak`) |

Each unit row is spread over the length that is really inside the (curved, set-back) outline, so end units are not pushed off the curve.

**Shops joined over two floors.** Give both floors `corridor: {layout: none}`, so every shop goes through from the front to the back.
On the lower floor list the shops with `x_m`; on the upper floor the same pieces with `part_of`; and one stair with `unit:` for each.
In the app there is one unit per shop, with the size of both floors. Example: `projects/medhanialem/rough_spec.draft.yaml`.

**Units drawn in the app** (Edit 3D map → Draw a new unit) stay as drawn: `--rough-init` leaves them out of the spec and says so,
so no wall moves for them. Name one on its floor in the template and it becomes a unit of the plan (then remove its drawing).

**Units the plan has no place for.** When a floor of the template gives its units their places (`x_m`), units of the app it does not name
are left out: `--rough-init` prints a WARNING with their numbers and writes them under `left_out:` in the spec.
They keep working in the app, only the 3D does not show them. Give them a place in the plan, or take them out of the app.
The detailed facade (curtain wall, bands, shop fronts, galleries, roof) is a second step: `blender/FACADE_DETAIL.md`.

## 3. Build

```bash
scripts/build_3d.sh --rough                  # or: scripts/build_3d.sh --rough path/to/spec.yaml
```
Same 8 steps as the AutoCAD path: login, spec → layout (plus a database check), Blender, optimize, validate, publish, register.
The model is registered with `geometrySource: "rough"`, so the apps show the "approximate" notice.
In the web viewer, untick **Hide facade** to see the photo on the building.

Two helpers:
- **Look at it without the app:**
  `python3 cad/layout_preview.py 3d-build/layout.json preview.html --title "My Mall"` writes one .html file.
  Double-click it to orbit, step floors and click units. It needs internet for three.js.
- **No Blender on this machine:**
  `scripts/build_3d.sh --publish model.glb` checks a model built elsewhere against the database units, then publishes and registers it.

## 4. Errors you may see

| Message | Fix |
|---|---|
| `unit X is in the database but not in the spec` | Add it to the right floor (or delete the unit in the app if it does not exist) |
| `unit X is in the spec but not in the database (or on another floor)` | Typo, a missing quote (`003` → `"003"`), or the unit belongs to another floor |
| `shop-front widths in row N add up to … m` | The `width_m` values are bigger than the building: re-measure or use `area_m2` |
| `WARNING … shrunk to 80%` | Your areas are larger than the floor. This is fine for a rough model, but check the footprint |
| `corridor width … leaves no room` | Make the corridor narrower or the footprint deeper |
| `facade photo not found` | The path is relative to the spec file: `photos/front.jpg` means `cad/photos/front.jpg` |

## 5. For the LLM agent doing this

- **Never invent measurements silently.** If the owner gave no number, you may estimate from the photo with these references:
  - door ≈ 2.1 m high;
  - storey ≈ 3.2–4.0 m;
  - car ≈ 4.5 m long;
  - shop front ≈ 4–8 m.

  Write `# ESTIMATE from photo` next to the value, and list every estimate in your report for the owner to confirm.
- If you can view the photo, you may propose `corners`. Then **check `facade_*_corners_check.jpg`** and correct them before building.
- Unit numbers come only from the database (`--rough-init`) or the owner, never from a guess.
- An AI image-to-3D blockout (`AGENT_RUNBOOK.md` §7c) may help you judge proportions. Its geometry never becomes the units.
