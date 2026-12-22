# Walk inside and Night: a visit at eye level, by day or night

For anyone who wants to see the building as a person standing in it would: owners and staff on the
**Dashboard** (3D view) and future tenants on the **QR page**. Nothing to install and no extra data. Everything
comes from the published model.

## Using it

| | Computer | Phone |
|---|---|---|
| Start | **Walk inside** above the 3D | **Walk inside** at the top right of the 3D |
| Walk somewhere | click the floor (a white ring shows where) | tap the floor |
| Look round | drag | drag one finger |
| Walk with keys | W A S D or the arrows, Shift = faster, Q / E turn, mouse wheel = a step | – |
| Other floor | the floor buttons on the right are the **lift** | same |
| Open a shop | click a shop: its panel opens as usual | tap a green (free) shop: it opens in the list |
| Night / Day | **Night** in the walk bar (or Look: Night in the menu) | **Night** on the 3D or in the walk bar |
| Back to the start | **Back to the door** | same |
| Stop | **Stop walking** or Esc | **Stop walking** |

- The walk starts on the street, about 6 m in front of the **main door**, facing it. The door's glass opens.
  Walk into the entrance alley and the hall from there.
- The lift keeps you at the same spot on the new floor, on the corridor (never inside a shop). If you
  would face a wall, it turns you to the most open way.
- **Night** works in the normal 3D view and while walking:
  - Lamps, lit shops and the sign boards glow.
  - Offices in the tower and the neighbours' windows are lit here and there.
  - There are stars, and glass and polished stone reflect the night sky.
  - **Day** goes back to the look you had (Soft, Sharp or Blueprint).
- **Full screen** (computer and Android) fills the screen with the 3D. Esc leaves full screen first, then the walk.

## The placeholders stay

- **Sign boards** above the shops stay blank (light, blue, red boards from the façade photos). They glow at
  night, ready for the names the owner will add. The model does not invent names or logos.
- **Numbers** (the tick box above the 3D) is **off** until ticked. When ticked while walking, each shop's number
  is on its wall facing you, just above head height, on the floor you are on (hidden by walls in between).
  New or re-numbered units show the same way once they are in the system (Units, `docs/MAP_EDITING.md`).

## How it works (for whoever maintains it)

Files, all in `web/src/three/`:
- `Walk.tsx`: the walk controller and the walk map.
- `WalkPanel.tsx`: the walk bar, the lift and `useWalk()`. Shared by `pages/Building3D.tsx` and `pages/Visitor.tsx`.
- `Night.tsx`: sky, night lights, bloom, lit windows, night materials.

**Walk map.** Per floor, built the first time you walk on it (about 1 s on a laptop, a little more on a phone):
- A 25 cm grid.
- A cell is free where there is something to stand on within 0.9 m of the floor, and no wall, glass,
  railing or shop crosses the body's height band (0.45 to 1.9 m above the floor), one cell around included.
- Steps up to 45 cm are walked: kerbs and the entrance steps.
- On the ground floor the street is everywhere nothing else is, 30 m round the building.
- The floor's largest connected area is the **walkway** (street + alley + hall; the corridors upstairs).
  The start and the lift always land on it.
- A click walks along an A* path, straightened between corners.

**Names it relies on.** Keep them when a model is rebuilt (`blender/facade_kit.py`, `blender/interior_kit.py`):

| Name in the GLB | Used for |
|---|---|
| `FLR_<floor_key>` nodes (`floor_key`, slab top) | one walk map per floor, the lift |
| `*Entrance_Steps*` and `*AlleyFloor*` | the start: 6 m out from the steps, facing the alley |
| `*Entrance_Glass*` | the main door: walked through, not a wall |
| `SHOP_*` / unit meshes (`unit_number`) | a click opens the shop instead of walking |

With no entrance in the model (rough or AutoCAD-only models), the walk starts in front of the building,
on the side the camera was looking from.

**Night.** `Look: Night` is a look like the others (saved per browser):
- The sky dome and stars are drawn round the camera.
- Moonlight replaces daylight (`SceneLights`).
- Glass and metal, and since this release polished stone, reflect a night sky with warm city light (`nightEnv`).
- A soft glow (bloom) is added to lamps.

Materials lit at night, by name (`NIGHT_LIGHT` in `Night.tsx`):

| Material | At night |
|---|---|
| `MAT_SHOP_INTERIOR` | warm shop light |
| `MAT_SIGN_BLANK_*` | the blank boards glow in their own colour |
| `MAT_PENDANT_DOME_*`, `MAT_LAMP_WHITE`, `MAT_SOFFIT_INSET_LIGHT` | brighter lamps |
| `MAT_SKYLIGHT_GLASS`, `MAT_GLAZED_GLASS` | a faint glow |
| `MAT_CW_GLASS`, `MAT_TIP_GLASS`, `MAT_CROWN_GLASS`, `MAT_SHOP_GLASS` | more see-through, so the lit inside shows |
| `MAT_CW_INTERIOR`, `MAT_WINDOW_GLASS` (tower) and `context_*` (neighbours, `site.glb`) | some windows lit, drawn by the shader; nothing is added to the file |

- Units glow softly in their status colour, less while walking.
- **Day** puts every value back.

## Limits (do not claim these)

- Floors are changed by the lift buttons. The stairs and escalators are not walked.
- Shops are closed boxes: you see them from the corridor, you do not walk into them.
- The walk map follows the model. If the model is only approximate (yellow badge), so is the walk.
- No people, cars or sounds. Bloom is the only effect; there are no shadows.
- Phones: the first walk on a floor freezes the 3D for a moment while its map is built ("Getting ready…").

## Check after a deploy

1. Dashboard → **Walk inside**:
   - You stand in front of the main door.
   - Click the floor twice: you walk through the door into the alley.
2. Lift → 2: you arrive on the gallery, facing the atrium, not inside a shop.
3. **Night**: lamps and shop fronts glow, and the sign boards glow blank. **Day** returns to your look.
4. Tick **Numbers** while walking: red numbers on the shop walls near you. Untick: gone.
5. QR page on a phone: **Walk inside**, tap the floor, drag to look, lift, **Night**, **Stop walking**.
   Tapping a green shop opens it in the list.
6. No errors in the browser console.
