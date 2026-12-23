# Keeping the 3D map in step with the units (no Blender needed)

Units change: an alley is closed and rented, shelves go into a corridor, two shops are rented together.
The published 3D model (GLB) does not have to be rebuilt for that. **Dashboard → Edit 3D map** (admin, manager).

The editor opens on three jobs. Each job is a short list of numbered steps: the step you are on is marked, finished
steps get a tick, and the main button always says what it will do ("Merge 2 shops into 224", "Make it unit 227").
Nothing changes on the map until you press that button, and every change can be undone.

| Job | When | Steps |
|---|---|---|
| **Merge shops** | Two or more shops rented together become one unit | 1 Click the shop that **keeps its number** (tinted blue). 2 Click the shop(s) that **join it** (tinted amber; click one again to take it out). 3 **Merge N shops into X**. All the pieces then show that unit's colour, number and details. Drawn shapes can join too. |
| **Draw a new unit** | A shop that is not on the 3D yet, a closed alley turned into a shop, shelves or a kiosk in a corridor | 1 Floor: the one chosen on the 3D already, or a click on it (the view turns flat, seen from above, with a 1 m grid; floors above hide). 2 How to draw (below). 3 Draw on the plan; then say what it is (Shop / room, Shelf in a corridor, Extra floor area) and its height. 4 **Make it a unit**: a **new unit on that floor** (below), or the place of **a unit in the list**. |
| **Remove from the map** | A piece no longer exists (wall removed, space joined to the corridor) | 1 Click a shop or a drawn shape (tinted red). 2 **Remove X**. The unit and its tenant stay in the system; only its place on the 3D goes. |

**A finished drawing becomes a unit** (step 4). The next free number of that floor and the drawn size are filled in: press
**Make it unit 227** (or Enter) and it is done. The unit is in Units, in the floor's numbers and on the QR page at once, free.
- Number, size, rent and kind of shop can be typed first, or changed later under Units. A number that is taken says where it is.
  Rent left empty = 0; future tenants then read "Call for price".
- **It lies on 205**: when the drawing covers other shops, they are listed with a tick box "Take 205 off the map". Nearly covered
  shops are ticked already, rented ones never. Off the map only: the unit and its tenant stay in Units (delete it there when it is
  gone for good). The new unit then has the shop front and the street door of the place, also when you walk up to it.
- **Two units out of one shop**: draw the first part, tick "Take 205 off the map", make it unit 227; then draw what is left of 205
  and choose **A unit in the list** → 205.
- A drawing that was made for another unit gets a number of its own later: **Drawings on …** → **Make it a new unit**.
- With **Numbers** ticked a drawn unit shows its number like any other. With a floor chosen only that floor's numbers show.
- Undo takes the unit back too, and what stood there returns, unless the unit is rented by then. When a drawn unit is deleted
  under Units, or its drawing is removed, the shops it stood in the place of are back on the map by themselves.
- **A new 3D model leaves drawn units alone** (`--rough`, `--rough-init`, CAD): the plan does not change for them, no wall moves,
  and the drawing stays where it is. The build lists them ("drawn in the app"). To give one a room in the plan, name it on its floor
  in `rough_spec.yaml` (the template) and rebuild; then remove its drawing.

**How to draw** (step 2 of Draw a new unit; one choice, not separate tools):
- **Rectangle** (default): click one corner, then the opposite corner; or press, drag and let go. With a mouse the rectangle and
  its size in metres are shown before the second click. Every click on the plan counts, also beside the floor slab.
- **Corners**: click each corner in turn, 3 or more, going round the shape. "Undo corner" (or Ctrl+Z) removes the last one.
- **Pencil**: press and drag on the plan to draw the outline by hand; let go to finish.
- **Exact size**: type Width (m →) and Depth (m ↓), then click where the first corner goes (a minus size draws the other way).
- **Corners snap to**: off, 0.25 m, 0.5 m (default) or 1 m. The area in m² shows while drawing; − and + make the finished drawing
  5 % smaller or bigger round its middle.

**Undo and keys.** The bar under the editor undoes the last change (merge, drawing, removal), up to the last 20, also with
**Ctrl+Z**. **Esc** goes one step back (clears the last choice, then leaves the job); **Enter** presses the step's main button.
Merged shops are listed with **Split again**; pieces taken off are listed with **Show again**; drawings have −10 % / +10 % /
Taller / Lower (the size of a unit made from a drawing follows, unless somebody typed another one) and can be removed with the
Remove job. A new unit added in Units shows "Put it on the 3D map": the editor then
opens on Draw a new unit with that unit chosen.

Everything is saved in the database (`unit_mesh_link`, `unit_shape`, migrations 004 and 010), audited, and shown at once to every user
and on the **QR page for future tenants** (a drawn free shop is green there too).

- Coordinates are metres in the floor's own frame, on top of the floor slab, so shapes stay right when a new model version of the
  same layout is published. If the layout itself changes a lot (new CAD plan), redraw or, better, put the new units in
  `layout.json` and rebuild with Blender (then the drawn shapes for those units can be deleted).
- API: `GET /api/v1/buildings/<code>/map`, `PUT …/map/links {modelUnit, unitId|null, hidden}` (merge = give a piece to the
  unit that keeps its number; remove = `hidden: true`; `shapeId` = off the map while that drawing stands there),
  `POST …/map/shapes {unitId, floorKey, kind: room|shelf|area, points: [[x,z],…], baseY, height, takeOff?}`,
  `PUT/DELETE …/map/shapes/<id>`, `POST …/map/shapes/<id>/restore`.
- API, drawing → unit in one step or not at all: `POST …/map/units {unitNumber, sizeM2?, rentGross?, shopType?, shape: {floorKey, kind,
  points, baseY, height} | shapeId, takeOff?: ["205", "shape:<id>"]}` → 201 `{id, unit, links, shapes}`. Size left out = as drawn;
  409 `duplicate` = the number is taken; `GET …/layout` lists such units per floor under `drawn`.
