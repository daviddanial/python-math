# Keeping the 3D map in step with the units (no Blender needed)

Units change: an alley is closed and rented, shelves go into a corridor, two shops are rented together.
The published 3D model (GLB) does not have to be rebuilt for that. **Dashboard → Edit 3D map** (admin, manager).

The editor opens on three jobs. Each job is a short list of numbered steps: the step you are on is marked, finished
steps get a tick, and the main button always says what it will do ("Merge 2 shops into 224", "Save as unit G27").
Nothing changes on the map until you press that button, and every change can be undone.

| Job | When | Steps |
|---|---|---|
| **Merge shops** | Two or more shops rented together become one unit | 1 Click the shop that **keeps its number** (tinted blue). 2 Click the shop(s) that **join it** (tinted amber; click one again to take it out). 3 **Merge N shops into X**. All the pieces then show that unit's colour, number and details. Drawn shapes can join too. |
| **Draw a new unit** | A shop that is not on the 3D yet, a closed alley turned into a shop, shelves or a kiosk in a corridor | 1 Floor (the view turns flat, seen from above, with a 1 m grid; floors above hide). 2 How to draw (below). 3 Draw on the plan. 4 **Which unit is it?** (units not on the 3D yet are listed first, then the ones of that floor), what it is (Shop / room, Shelf in a corridor, Extra floor area), height, size. 5 **Save as unit X**. |
| **Remove from the map** | A piece no longer exists (wall removed, space joined to the corridor) | 1 Click a shop or a drawn shape (tinted red). 2 **Remove X**. The unit and its tenant stay in the system; only its place on the 3D goes. |

**How to draw** (step 2 of Draw a new unit; one choice, not separate tools):
- **Rectangle** (default): click one corner, then the opposite corner.
- **Corners**: click each corner in turn, 3 or more, going round the shape. "Undo corner" (or Ctrl+Z) removes the last one.
- **Pencil**: press and drag on the plan to draw the outline by hand; let go to finish.
- **Exact size**: type Width (m →) and Depth (m ↓), then click where the first corner goes (a minus size draws the other way).
- **Corners snap to**: off, 0.25 m, 0.5 m (default) or 1 m. The area in m² shows while drawing; a Size slider (50–200 %)
  and the height adjust it before saving.

**Undo and keys.** The bar under the editor undoes the last change (merge, drawing, removal), up to the last 20, also with
**Ctrl+Z**. **Esc** goes one step back (clears the last choice, then leaves the job); **Enter** presses the step's main button.
Merged shops are listed with **Split again**; pieces taken off are listed with **Show again**; drawn shapes have −10 % / +10 % /
Taller / Lower and can be removed with the Remove job. A new unit added in Units shows "Put it on the 3D map": the editor then
opens on Draw a new unit with that unit chosen.

Everything is saved in the database (`unit_mesh_link`, `unit_shape`, migration 004), audited, and shown at once to every user
and on the **QR page for future tenants** (a drawn free shop is green there too).

- Coordinates are metres in the floor's own frame, on top of the floor slab, so shapes stay right when a new model version of the
  same layout is published. If the layout itself changes a lot (new CAD plan), redraw or, better, put the new units in
  `layout.json` and rebuild with Blender (then the drawn shapes for those units can be deleted).
- API: `GET /api/v1/buildings/<code>/map`, `PUT …/map/links {modelUnit, unitId|null, hidden}` (merge = give a piece to the
  unit that keeps its number; remove = `hidden: true`), `POST …/map/shapes {unitId, floorKey, kind: room|shelf|area,
  points: [[x,z],…], baseY, height}`, `PUT/DELETE …/map/shapes/<id>`.
