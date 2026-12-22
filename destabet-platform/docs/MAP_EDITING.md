# Keeping the 3D map in step with the units (no Blender needed)

Units change: an alley is closed and rented, shelves go into a corridor, two shops are rented together.
The published 3D model (GLB) does not have to be rebuilt for that. **Dashboard → Edit 3D map** (admin, manager):

| Situation | What to do |
|---|---|
| New unit added in Units | Units shows "Put it on the 3D map" → the editor opens with that unit chosen. The editor lists every unit **not on the 3D map yet**. |
| Two (or more) shops rented together as one unit | **Link pieces**: choose the unit, click each piece → "Give to unit …". All pieces then show that unit's colour and open its details. |
| A piece no longer exists (wall removed, space joined to the corridor) | Click the piece → **Hide piece**. |
| Closed alley / passage turned into a shop | **Draw a shape**: choose the floor (floors above hide), choose "Shop / room", click the corners on the floor (any number, any shape), set the height, Save. |
| Shelves or a kiosk in a corridor | Draw, "Shelf in a corridor" (1.8 m high by default), small outline. One unit can have several shelves. |
| Merged unit that also takes part of the corridor | Link its pieces **and** draw the extra part as "Extra floor area" (thin, see-through). |
| Wrong size | Size slider while drawing (50–200 %), or −10 % / +10 % / Taller / Lower on a saved shape. Delete and draw again for a new outline. |
| Undo | "Put back as …" for a piece; the list of changed pieces has "undo"; Delete for shapes. |

**Drawing on the plan (top view).** In "Draw a shape", choosing the floor turns the view flat, seen from above, with a 1 m grid:
- **How → Click the corners**: click each corner in turn (at least 3); "Undo corner" removes the last one.
- **How → One corner + type the sizes**: type Width (along the grid →) and Depth (↓) in metres, then click one corner. A minus size draws the other way.
- **Snap to**: off, 0.25 m, 0.5 m (default) or 1 m.
- The area in m² is shown while drawing; Height and a Size slider (50–200 %) adjust it before Save.

Everything is saved in the database (`unit_mesh_link`, `unit_shape`, migration 004), audited, and shown at once to every user
and on the **QR page for future tenants** (a drawn free shop is green there too).

- Coordinates are metres in the floor's own frame, on top of the floor slab, so shapes stay right when a new model version of the
  same layout is published. If the layout itself changes a lot (new CAD plan), redraw or, better, put the new units in
  `layout.json` and rebuild with Blender (then the drawn shapes for those units can be deleted).
- API: `GET /api/v1/buildings/<code>/map`, `PUT …/map/links {modelUnit, unitId|null, hidden}`, `POST …/map/shapes
  {unitId, floorKey, kind: room|shelf|area, points: [[x,z],…], baseY, height}`, `PUT/DELETE …/map/shapes/<id>`.
