# Detailed architectural facade (Blender → three.js)

`blender/facade_kit.py` turns the simple massing model (boxes for floors, units and a glass skin) into a
recognisable building:

- a curtain wall made of real glass panels, mullions and transoms;
- white aluminium bands and corner cladding with real depth, bevels and panel seams;
- one shopfront object per shop;
- galleries with dark slab edges, glass railings and downlit ceilings;
- the roof overhang.

Everything is generated from a **spec file** in which every number says where it came from.
Nothing is sculpted or painted on.

It is part of `scripts/build_3d.sh --rough …` (step 4b) whenever a `facade_spec.yaml` sits next to the rough spec.
For Bole Medhanialem: `projects/medhanialem/facade_spec.yaml`.

## 1. Rules (read before changing anything)

1. **Reference photos first.** Read every value off the photos, and only the owner's own photos:
   `projects/<name>/photos/ref*.jpg`, listed in `reference_photos:`. Write down what each photo shows.
   Never use stock or Google Maps contributor photos.
2. **Say where each number comes from.** Write it as `{v: 1.4, src: PHOTO, note: "…"}`:
   - `MAP`: from the map outline;
   - `MEASURED`: taped or paced on site;
   - `PHOTO`: proportion read off a photo and scaled from a known size;
   - `ASSUMED`: not visible anywhere.

   The kit writes `3d-build/<code>_facade_report.md` with the full list and a count per source.
   **Do not invent** what cannot be seen: leave it `ASSUMED` and say so.
3. **Never rename or touch** `BLD_*`, `FLR_*`, `UNIT_*`, `SLAB_*` or `MAT_UNIT_*`. The app's clicks and status colours depend on them.
   The kit only adds objects. It also removes the plain `SHELL_Facade*` skin it replaces, and its own earlier output.
4. **No brand names or logos.** Sign boards are blank (`SIGN_SHOP_*`, three plain colours seen on the photos).
   To show a real sign, you need the tenant's permission. Then give that one `SIGN_` object its own material with the sign image.
5. **The geometry must fit the massing.** Gallery depth (`podium.shop_setback`) must equal `front_setback_m` in the rough spec,
   and the front curve must equal its `front.path` (same smoothing: `cad/front_curve.py`).
   Otherwise unit boxes poke through the galleries.

## 2. What the kit makes

| Object (glTF node) | What | Collection |
|---|---|---|
| `SHELL_Tower_CurtainGlass`, `…Frames`, `…Interior` | panel glass (spandrel row + 2 vision rows per floor), mullions, transoms, dark interior behind | `FACADE_KIT_Tower_Glass` |
| | `tower.glass_from_floor: "4"` brings the tower glass down one podium floor; the podium's glazed band and roof edge then stop at the tower (`runs_clear`) | |
| `SHELL_Tower_Bands` | stepped white bands (Bevel modifier) | `FACADE_KIT_Tower_Aluminium` |
| `SHELL_Tower_CornerColumn` | rows of flat panels round the corner; grey behind the seams (fronts only: a quarter of the model's triangles went into the unseen backs before) | 〃 |
| `SHELL_Tower_Cladding`, `…CladdingSlot`, `…EdgeFins`, `…CrownFins`, `…CrownGlass` | white panel sides with seams, glass slot, edge brackets, crown floor | 〃 |
| `SHELL_Roof_Overhang`, `…OverhangRibs` | flared overhang: copper underside, white edge, light insets, ribs | `FACADE_KIT_Roof` |
| `SHELL_Gallery_Slabs`, `…Railings`, `…Columns` | gallery floors and ceilings, near-black slab edges, downlights, glass railings with steel posts, handrail and shoe, white columns | `FACADE_KIT_Galleries` |
| `SHELL_Podium_GlazedFloor`, `SHELL_Podium_Walls` | green glazed top floor, plain back and side walls | |
| `SHOP_<FLOOR>_<nn>` (child of `FLR_<key>`) | **one per shop**: perimeter and division frames, clear glass, double door with pull handles, clerestory, bulkhead, shallow lit display | `FACADE_KIT_Shopfronts` |
| | a front longer than `shops.door_every` (11 m) gets several doors; shops of the tip block: `SHOP_<FLOOR>_TIP_<nn>` (`tip.shop_floors`) | |
| `SIGN_SHOP_<FLOOR>_<nn>` | its blank sign board | 〃 |
| `GUIDE_PodiumFront` | the front as an editable **Bezier** curve (`REF_FACADE_GUIDES`, never exported) | |
| `SHELL_Tip_*`, `SHELL_Tower_PunchedWindows`, `SHELL_Tower_FireStair`, `…_Back` | the white tip block at the right end, the tower's right side with punched windows and the round fire-escape cage, the back mirroring the front (`tip:`, `tower:`) | |
| `SHELL_Entrance_Steps`, `…Piers`, `…Column`, `…Frames`, `…Glass`, `…Lamp`, `…CanopyFrames`, `…CanopyGlass` | **main door** (`entrance:`): black granite landing and steps with glass handrails, grey granite piers, round polished granite column, recessed glass front with a double door, white soffit with a dome lamp, the teal glass box over it. The gallery railing, slab edge and white column stop there | `FACADE_KIT_Entrance` |

`blender/interior_kit.py` runs after the kit (same spec) and adds what the dashboard shows when one floor is chosen:
`INT_<floor>_AtriumEdge` / `…AtriumRailGlass` / `…Columns`, `SHELL_Podium_Skylight*` (glass vault + pendants), the striped
marble on the corridors, and the **entrance alley** `INT_<floor>_Alley*` (`entrance.alley:`): checkerboard floor, white
ceiling (faces down, so it never hides the floor seen from above), dome lamps in two rows on square ceiling boxes, glass
shop fronts both sides, glass display kiosks, a blank wall panel and a blank band across the end. `INT_` objects are
`kind: "interior"`, hide with their floor and never take clicks. The alley itself comes from the layout:
`cad/rough_to_layout.py` writes `floors[].entrance.alley` for the rough spec's `entrance: {centre_x_m, width_m, floors}`.
With `entrance.hall_to_y_m` in the rough spec the alley becomes a **hall two floors high** (`INT_<floor>_Hall*`): the lamps
hang from the upper ceiling and a gallery with a balustrade crosses its end.
It also makes the **stairs** of the rough spec (`INT_<floor>_Stair_<id>`, `…_StairRail`; steps: `interior.stairs`, shared code in
`blender/stairs.py`) and white columns inside the big shops (`…_ShopColumns`, `interior.shop_columns`).

`blender/underground_kit.py` runs between the two, only when the plan has a floor under the ground (`key: b1`) and the spec has
`underground:`. In front of that floor's shops the ground is open: a sunken walk (`INT_b1_Walk`) with a stair down from the
pavement every `stair_every` metres (`INT_b1_StreetStair_<n>`), landings that are also the bridges to the ground-floor shops
(`INT_ground_Bridges`), railings, and shelves in the store corridor (`INT_b1_Racks`). `BLD_*` gets the outline of the opening
(`ground_opening`); the viewer cuts the surroundings open there.

There is one object per family, with few materials, so the three.js scene stays under about 1,000 draw calls.
Medhanialem (2026-12-23, with the joined lower floors, the stairs and the underground): about 2.2 MB GLB (433 KB over the line), 184 k triangles, 900 primitives in the file (the viewer draws them in far fewer calls: `web/src/three/batch.ts`).
Shops are separate objects so they can be clicked.

**Shop ↔ unit.** With `shops.modules: per_unit`, each stretch of the front where one unit stands behind the glass becomes one shop.
Its extras say `kind: "shopfront", unit_number: "G02"`.
In the app, clicking a shopfront selects that unit, and "Hide facade" hides all shopfronts.
Shopfronts follow the units, so with the real unit list the shopfronts move to the real shop boundaries on the next build.

## 3. Materials (PBR, exported to glTF as metallic/roughness, alpha blend, emissive)

| Material | Look |
|---|---|
| `MAT_CW_GLASS` / `MAT_CW_SPANDREL` | blue-green reflective glass (metallic 0.55, roughness 0.06, alpha 0.9) / darker spandrel |
| `MAT_CW_INTERIOR` | near-black plane 0.12 m behind the glass = interior depth |
| `MAT_ALU_WHITE` / `MAT_ALU_FRAME` | coated white aluminium / dark anodised frames |
| `MAT_SHOP_GLASS`, `MAT_RAILING_GLASS` | clear glass (railing glass double-sided) |
| `MAT_SLAB_EDGE`, `MAT_SHOP_FASCIA` | near-black edges and bulkheads |
| `MAT_SOFFIT_COPPER` | brown/copper overhang underside |
| `MAT_DOWNLIGHT`, `MAT_SOFFIT_INSET_LIGHT`, `MAT_SHOP_INTERIOR` | emissive (strip lights, lit shops) |
| `MAT_GRANITE_BLACK`, `MAT_GRANITE_GREY`, `MAT_GRANITE_POLISHED` | polished black steps; speckled grey piers and round column (small speckle textures **drawn by the kit**, ~8 KB each, no photo) |
| `MAT_ALLEY_CHECKER`, `MAT_PENDANT_DOME_*`, `MAT_KIOSK_GLASS` | alley floor (drawn 2 × 2 checker texture), amber / pale yellow glowing lamp domes, clear kiosk glass |

The glass must reflect in three.js. The app gives facade materials a sky reflection map made in the browser:
`skyEnv()` in `web/src/three/Building.tsx`, with no HDR download. Glass, metal and polished stone (roughness < 0.35)
get it; black granite without it reads as a black hole at eye level. Unit colours are left untouched.

**Walk inside and Night depend on these names** (`docs/WALK_AND_NIGHT.md`). Keep them when you rebuild:
- `*Entrance_Steps*` + `*AlleyFloor*`: the walk starts 6 m out from the steps, facing the alley.
- `*Entrance_Glass*`: the main door, walked through.
- `MAT_SHOP_INTERIOR`, `MAT_SIGN_BLANK_*`, `MAT_PENDANT_DOME_*`, `MAT_LAMP_WHITE`, `MAT_SOFFIT_INSET_LIGHT`,
  `MAT_SKYLIGHT_GLASS`, `MAT_GLAZED_GLASS`: lit at night.
- `MAT_CW_INTERIOR`, `MAT_WINDOW_GLASS`: tower windows lit here and there at night.

Sign boards stay blank: no names or logos in the model. The owner adds the names later.
No `KHR_materials_transmission`: it doubles the render cost on phones.

## 4. Run it

```bash
# whole pipeline (needs the API for the unit list):
scripts/project.sh medhanialem model
# or step by step on an existing build:
python blender/facade_kit.py --blend 3d-build/medhanialem.blend --layout 3d-build/layout.json --spec projects/medhanialem/facade_spec.yaml
python blender/stamp_and_export.py --blend 3d-build/medhanialem.blend 3d-build/medhanialem_raw.glb --building medhanialem
node tools/optimize.mjs 3d-build/medhanialem_raw.glb 3d-build/medhanialem_opt.glb
node tools/validate.mjs 3d-build/medhanialem_opt.glb 3d-build/api_layout.json   # demo units: "OK: 132 units (5 of them on two floors), 79 shop fronts"
# check renders, about 40 s per view on 4 CPU cores (8 min for all 12; --only name,name for some of them):
python blender/render_views.py --blend 3d-build/medhanialem.blend --out 3d-build/renders
```

(`python` = a Python with the `bpy` module, or use `blender -b FILE.blend -P script.py -- args`.)

`render_views.py` renders these views:
- `front`, `three_quarter`, `closeup_glass`, `closeup_shops`;
- `photo1_below`, `photo2_roundabout`, `photo3_corner_up`, the three reference viewpoints;
- `entrance_street`, `entrance_three_quarter`, `alley_inside` (the main door and the hall behind it), `street_stairs` and
  `underground_walk` (down to the underground shops, and in front of them).

Lay each one beside its photo (Pillow only; `--overlay 0.5` adds a blended panel):
```bash
python3 tools/compare_sheet.py projects/medhanialem/photos/ref1_front_low.jpg 3d-build/renders/photo1_below.jpg 3d-build/renders/compare1.jpg --title "Photo 1"
```
Keep comparison sheets in `3d-build/` (not in git, never in the app): they contain the photos, which show other businesses' signs.
The photos themselves are kept out of git too (`.gitignore`: `projects/*/photos/*.jpg`); copy them to the VPS by hand.

**Ready-made for Medhanialem** (demo units, built with this kit): `projects/medhanialem/3d/`
- `medhanialem.blend`: open in desktop Blender (collections `FACADE_KIT_*`, Bezier `GUIDE_PodiumFront`);
- `medhanialem_demo.glb`: the optimized app model (what `scripts/project.sh medhanialem model` publishes without Blender);
- `facade_report.md`: every value with its source;
- `renders/`: the 12 views above.

## 5. Check before publishing

- [ ] The report has no `ASSUMED` value that a photo could answer.
- [ ] Side-by-side renders:
  - band lengths and levels match the photo;
  - the corner column has the right width and panel grid;
  - the gallery edges and railings are at the right floors;
  - the glazed floor colour is right;
  - the overhang is on the right floor.
- [ ] `validate.mjs` reports OK, with N shopfronts.
- [ ] GLB ≤ 8 MB. In the app, "Hide facade" shows the units, and clicking a shopfront opens its unit.
- [ ] In Blender, change one band length in the spec and rebuild. Only that band changes.

## 6. Editing in desktop Blender (and sculpting)

The spec is the source of truth: change a value and re-run the kit.
For a one-off tweak, edit the generated objects directly. A re-run replaces them, so put lasting changes in the spec.
Use sculpting only for organic parts the kit cannot describe (trees, a statue, irregular rock). Never use it for regular façade elements.
Put such pieces in their own `SHELL_` object (non-clickable) and keep them light.
