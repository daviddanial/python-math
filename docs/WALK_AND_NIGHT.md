# Walk inside and Night: a visit at eye level, by day or night

For anyone who wants to see the building as a person standing in it would: owners and staff on the
**Dashboard** (3D view) and future tenants on the **QR page**. Nothing to install and no extra data. Everything
comes from the published model.

## Using it

| | Computer | Phone |
|---|---|---|
| Start | **Walk inside** above the 3D | **Walk inside** at the foot of the 3D |
| Walk somewhere | click the floor (a white ring shows where) | tap the floor |
| Look round | drag | drag one finger |
| Walk with keys | W A S D or the arrows, Shift = faster, Q / E turn, mouse wheel = a step | – |
| Other floor | the floor buttons on the right are the **lift**; or click a stair, or walk into it | the lift, or tap a stair |
| Stand at a unit's door | choose the unit, then **Corridor door**, **Gallery door** / **Street door** or **Inside** | tap a free unit, then the same buttons |
| Go into a shop | click its door, or the floor behind it | tap the same |
| See a shop's panel | click its wall or front: the panel opens as usual | tap a green (free) shop: it opens in the list |
| Night / Day | **Night** in the walk bar (or Look: Night in the menu) | **Night** on the 3D or in the walk bar |
| Back to the start | **Main door** | same |
| Stop | **Stop walking** or Esc | **Stop** |
| How it works, again | **?** beside the floor's name (shown by itself for the first 10 seconds) | same |

- The walk starts on the street, about 6 m in front of the **main door**, facing it. The door's glass opens.
  Walk into the entrance alley and the hall from there.
- **Straight to a unit:** choose a floor and a unit in the 3D. "See unit 305 in person" shows the places it can be
  seen from. On the ground, first and second floors the door outside comes first; from the third floor up, **Inside**.
  Units without a street or gallery front have one door only (**At the door**). Underground shops have a **Front door**
  (from the sunken walk) and a **Back door** (from the store corridor).
- **Stairs** are walked: a click on one, or on the floor you can see at its end, takes you there; keys and the mouse wheel work
  too. At Medhanialem: the main stair at the end of the entrance hall (underground to floor 4), the stairs from the pavement
  down to the underground shops, and the stair inside each shop that has two floors (when you are in that shop).
- **Shops on two floors** (the banks, the clothing shops, the fast food): one unit in the app, one shop to walk through.
  Upstairs belongs to the same business: offices over the bank's hall, more tables over the restaurant.
- The lift keeps you at the same spot on the new floor, on the corridor (never inside a shop), and turns you to where you
  see farthest.
- **Night** works in the normal 3D view and while walking:
  - Lamps, lit shops and the sign boards glow.
  - Offices in the tower and the neighbours' windows are lit here and there.
  - There are stars, and glass and polished stone reflect the night sky.
  - **Day** goes back to the look you had (Soft, Sharp or Blueprint).
- **Full screen** (computer and Android) fills the screen with the 3D. Esc leaves full screen first, then the walk.

## What is inside the shops

Shops are **empty** in the normal 3D view and from afar. The one you stand in front of (or in) becomes a real room with
its things in it, one shop at a time, and only while walking.

- **Prepared interiors:** men's hair salon, women's hair salon, beauty shop, nail salon, men's clothing, women's wear &
  accessories, men's & women's clothing together, lounge & coffee, bank, fast food, office, store room, and empty. Each fills
  a small room as well as a hall of several joined units.
- **Until somebody says what is in a unit, an example is shown**, and the walk bar says "example": what the building plan
  says (`use:` in the rough spec), else bank, lounge or fast food on the ground floor, salons and clothes on floors 1 to 4
  and in the underground shops, store rooms behind them, offices above.
- **To change it on the spot:** stand at the shop and choose from **Unit … shown as**. That is only for your own screen
  until an admin or manager presses **Save for this unit**; then everybody sees it, on the QR page too.
- **Or in the list:** Units → Edit → **Shown in 3D as**. "Not said: show an example" takes it back.
- **Or all at once** from a list with the columns `unit,shop_type`: `scripts/project.sh medhanialem shops FILE.csv` shows what would
  change, `--apply` writes it (`--demo`: the invented list `shops.DEMO.csv`).
- Every interior fits itself to the unit's own outline and doors, so it also works for merged units and for units drawn
  in the map editor. There is always a free way from every door.
- No brand names, logos or prices: signs, menus and posters are blank or pictures only.
- Some of the things are ready-made models by others (food, two chairs, plants, a shoe, a sneaker): **3D credits** in the walk and
  `docs/CREDITS_3D.md`. If they cannot be downloaded, the app's own simpler ones stand there instead.

## The placeholders stay

- **Sign boards** above the shops stay blank (light, blue, red boards from the façade photos). They glow at
  night, ready for the names the owner will add. The model does not invent names or logos.
- **Numbers** (the tick box above the 3D) is **off** until ticked. When ticked while walking, each shop's number
  is on its wall facing you, just above head height, on the floor you are on (hidden by walls in between).
  New or re-numbered units show the same way once they are in the system (Units, `docs/MAP_EDITING.md`).

## How it works (for whoever maintains it)

The 3D view itself (loading, light, drawing, all files): `docs/3D_VIEW.md`.

Files, all in `web/src/three/`:
- `Walk.tsx`: the walk controller, the stairs too. `walkmap.ts`: the walk map, the ways, where to stand at a door, which shop
  is ahead, how far one sees.
- `model.ts`: what is in the loaded model: units, their pieces upstairs, shop fronts, stairs, the opening in the ground.
- `ground.ts`: cuts the surroundings open where the underground floor lies open to the street; paving and asphalt.
- `WalkPanel.tsx`: the walk bar, the lift, **Unit … shown as** and `useWalk()`. Shared by `pages/Building3D.tsx` and
  `pages/Visitor.tsx`.
- `rooms.ts`: a unit as a real room (walls, floor, ceiling, doors, light), made from its outline when somebody stands at it.
- `shops.ts`: what stands in each kind of shop. `shopFloor.ts` finds the free places; `props.ts` and `kit.ts` make the
  things; `props/*.glb` are the ready-made ones. All of this is downloaded only when somebody starts a walk.
- `shopKinds.ts`: the list of kinds and the examples.
- `Night.tsx`: sky, night lights, lit windows, night materials.

**What a unit is shown as** is stored in `unit.shop_type` (`db/migrations/008_shop_type.sql`, applied by itself when the
API starts; empty = example). `GET /units`, `GET /buildings/:code/unit-status` and `GET /visitor/overview` send it as
`shopType`; `POST /units` and `PATCH /units/:id` take it (`null` = example again).

**To add a kind of shop**, use the same short name in four places:
1. `web/src/three/shopKinds.ts`: the name people read.
2. `web/src/three/shops.ts`: its colours and what stands in it (`KINDS`, copy the nearest one).
3. `api/src/routes/property.ts`: `SHOP_TYPES`.
4. A new migration that widens the `CHECK` on `unit.shop_type`, like `009_shop_type_clothing_store.sql` (do not edit one that
   has run).

**To add a ready-made model:** only with a licence that allows it, and without logos. Put it in `tools/props.json`, run
`node tools/props.mjs <folder with the downloaded models>`; it makes the model small and writes the credits.

**Walk map.** Per floor, built the first time you walk on it (about 1 s on a laptop, a little more on a phone):
- A 25 cm grid.
- A cell is free where there is something to stand on within 0.9 m of the floor, and no wall, glass,
  railing or shop crosses the body's height band (0.45 to 1.9 m above the floor), one cell around included.
- Steps up to 45 cm are walked: kerbs and the entrance steps.
- On the ground floor the street is everywhere nothing else is, 30 m round the building.
- The areas where the public stairs come out are the **walkway** (street + entrance hall; the corridors and galleries upstairs);
  without stairs, the floor's largest connected area. The start and the lift always land on it.
- A stair belongs to no floor's map: it is a line from its foot to its head (extra `path`), walked in one go.
- Units have doors too: one goes in and out through them, but a way to somewhere else never leads through a shop.
- In a furnished shop one walks round the things in it.
- A click walks along an A* path, straightened between corners.

**Names it relies on.** Keep them when a model is rebuilt (`blender/facade_kit.py`, `blender/interior_kit.py`):

| Name in the GLB | Used for |
|---|---|
| `FLR_<floor_key>` nodes (`floor_key`, slab top) | one walk map per floor, the lift |
| `*Entrance_Steps*` and `*AlleyFloor*` | the start: 6 m out from the steps, facing the hall |
| `*Entrance_Glass*` | the main door: walked through, not a wall |
| unit meshes (`unit_number`) | the outline a room is made from; a click on them opens the shop's panel. `part_of`: a piece upstairs that belongs to that unit; `use`: what the plan says is in it; `keep`: where its stair and columns stand |
| meshes with `path`, `stair`, `from_floor`, `to_floor`, `unit` | the stairs (`blender/stairs.py`) |
| meshes with `stand` | what one can click to walk on outside the floors: the sunken walk, its bridges |
| `BLD_*` `ground_opening` | where the ground is cut open |
| `SHOP_*` (`kind: shopfront`, `unit_number`) | the glass front and its double door (every unit also gets a door on its corridor side) |
| materials `MAT_SHOP_GLASS*`, `MAT_SHOP_INTERIOR*` | the panes and the dark box behind them: taken away for the open shop |

With no entrance in the model (rough or AutoCAD-only models), the walk starts in front of the building,
on the side the camera was looking from.

**Night.** `Look: Night` is a look like the others (saved per browser):
- The sky dome and stars are drawn round the camera.
- Moonlight replaces daylight (`SceneLights`).
- Glass and metal, and since this release polished stone, reflect a night sky with warm city light (`nightEnv`).
- A soft glow (bloom) is added to lamps.
- The open shop is lit brighter than by day against the dark street, as shops are.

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

- The stairs' places at Medhanialem are estimates from photos and from what the owner told; the escalators are not there.
- Interiors are examples made by the app, not the tenant's real shop. They say so until the unit's kind is saved, and
  even then only the kind of business is right, not the furniture.
- The walk map follows the model. If the model is only approximate (yellow badge), so is the walk.
- No people, moving cars or sounds.
- Phones: the first walk on a floor freezes the 3D for a moment while its map is built ("Getting ready…").

## Check after a deploy

1. Dashboard → **Walk inside**:
   - You stand in front of the main door.
   - Click the floor twice: you walk through the door into the hall. Click the stair at its end: you climb to floor 1.
2. Lift → 2: you arrive on the corridor with an open view, not inside a shop. Lift → B1: in front of the underground shops.
3. **Night**: lamps and shop fronts glow, and the sign boards glow blank. **Day** returns to your look.
4. **Stop walking**, floor 3, click a unit → **Inside**: you stand in a furnished room and can look round. The walk bar
   says what it is shown as, with "example" beside it. Choose another kind: the room changes.
5. As admin: **Save for this unit** → "example" goes away. Reload the page: still so. Units → Edit shows the same.
6. Tick **Numbers** while walking: red numbers on the shop walls near you. Untick: gone.
7. QR page on a phone: **Walk inside**, tap the floor, drag to look, lift, **Night**, **Stop walking**.
   Tapping a green shop opens it in the list.
8. No errors in the browser console.
