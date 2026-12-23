# Project 1: Bole Medhanialem Mall (Addis Ababa)

This is the first real property on the platform. It uses the **no-AutoCAD path**: photos, rough sizes and the unit list
(see `cad/ROUGH_MODE.md`). Its deployment is separate from the DESTABET test data.

Evidence tags as in `MASTER_PROMPT_v2.md`:
- **[photo]**: seen in the photos received on 2026-12-17;
- **[map]**: seen in a phone screenshot of the map;
- **[OSM]**: measured from OpenStreetMap building data (via Overture Maps) with `cad/footprint_from_map.py`. Map data © OpenStreetMap contributors (ODbL);
- **[E]**: an estimate, which must be confirmed;
- **[ASK]**: only management can answer.

## 1. What we know so far

| Item | Value | Evidence |
|---|---|---|
| Name and place | Medhanialem Mall, Bole Medhanialem, Addis Ababa, next to the Medhanialem roundabout | [photo] signage, [map] |
| Building | **One building**: a 5-level mall podium (ground to 4) across the whole plot, plus **6 tower floors (5–10)** rising from its left part (as seen from the roundabout) | [photo]; [project lead, 2026-12-17]: the tower is the same building, with 6 extra floors |
| Levels | Podium: ground + 3 open-gallery floors + a glazed top floor. Tower: floors 5–10. Under the ground: one floor | [photo] street and interior; underground floor: [owner, 2026-12-23] |
| Two lower floors | Ground floor and floor 1 belong together: every shop has both and goes through from the front to the back, with no alley in the middle. From the tower end to the tip, in street units: bank (2), men's & women's clothing (2), main entrance with the stair at its end, bank (2), a big fast food (5), men's & women's clothing at the tip (2) | [owner, 2026-12-23]; where exactly each wall and stair is: **[E]** |
| Underground | Divided like floor 2. The front units are shops, reached from the roundabout by stairs, one every 10 m. The corridor and the back units are stores | [owner, 2026-12-23]; the unit numbers U01–U26 and the width of the sunken walk: **[E]** |
| Street facade | Curved open galleries (shop fronts ~2.5 m behind glass railings, thick near-black slab edges, downlit ceilings, white columns); a green glazed 4th floor; tower in blue-green panel glass with white horizontal bands that get shorter towards the bottom; a brown/copper flared roof overhang on the top floor | [photo] ref1–ref3, values in `facade_spec.yaml` |
| Tower footprint | Over the left (south) end of the podium, about 23 m along the front. Its glass front is flush with the gallery edge line (the galleries' downlit ceilings run under it) and follows the curve; a wide white corner column on its left runs from the street to the roof. OpenStreetMap has no separate tower outline | **[E]** from the 3 reference photos of 2026-12-18 (earlier estimate "6 m behind the front" corrected) |
| Interior | Shops on both sides of a central hall with an **open atrium**: glass railings, galleries, skylight, escalators/stairs | [photo] interior |
| Shape | Long block with a **convex curved front** facing the roundabout (compass bearing about 106°, east-south-east), a straighter back wall, and a small notch in the back wall about 16 m from the left end | [photo], **[OSM]** building w196817802 "Medhanialem Building" |
| Size | **80.2 m along the front × 34.1 m deep; 2,151 m² roof area; 201 m perimeter** (podium) | **[OSM]**: traced roof edge, ±1–2 m. Saved in `footprint_from_map.geojson` |
| Hall | About 12 m between shop fronts; about 6 m open void; galleries about 3 m | **[E]** |
| Storey height | About 3.8 m | **[E]** |
| Shops visible on the street side | In-N-Out Burger, TECNO, Safaricom, Sephora, Herbal Beauty Care, ONLY (Men's), Feben Dental Clinic, Danny Studio, Kelati Human Hair, Bridal shops, Star Gate, Mery's Fashion | [photo] use them to match the unit numbers when walking the floors |

`rough_spec.draft.yaml` holds all of the above as building settings. **No unit numbers are invented**: they come from management's list.

## 2. Ask management (one meeting, about 30 minutes)

1. The **unit list**. For each unit: floor, unit number exactly as on the door and in the lease, size in m², and monthly rent in ETB including VAT.
   Fill it into `units.template.csv` (one row per unit; Excel → Save As CSV UTF-8).
2. Is there a **basement** with shops or parking? Do levels have names other than Ground/1/2/3/4?
3. **Tower floors 5–10**: what is on them (offices, shops, hotel)? How are the units numbered (e.g. 501–506)? Is it the same management and the same rent and VAT rules?
4. Any **floor plan**, even a fire-escape plan photo or a leasing brochure. With one, we switch to the AutoCAD path or trace it.
5. The **current tenants and leases**: name, phone, start and end dates, paid-through date. These are entered in the app (Tenants → Add), not in this folder.
6. The penalty rule (grace days, %) and the VAT treatment, as in `MASTER_PROMPT_v2.md` §5.3 and §7.

## 3. Measure it yourself (about 1 hour, no tools needed)

| Measurement | How |
|---|---|
| Outside size and shape | **Done from the map ([OSM], 2026-12-17)**. Check it with the two long sides: pace the front from end to end (≈ 80 m along the curve) and one end (≈ 34 m). To measure another building, run `cad/footprint_from_map.py` (see `cad/ROUGH_MODE.md`). By hand: Google Maps on a computer: right-click the mall's corner → **Measure distance**, then click around the building. On a phone: long-press to drop a pin, then **Measure distance**. Write down each side's length |
| Front length | Pace it (1 step ≈ 0.75 m), or count the shop fronts and multiply by their typical width |
| Hall and atrium width | Inside, pace from a shop front to the railing, then across the void on a bridge |
| Storey height | Count the steps of one flight of stairs × about 17 cm, or 2 flights per storey |
| Shop order | Walk each floor along the front row left to right, then the back row. Write down the unit numbers in that order |

Put the numbers in `rough_spec.draft.yaml`:
- `footprint.outline`: the corner points in metres, in order around the building. x is along the front; y is from the front backwards. The curved corner is a few points along the curve.
- `corridor`;
- `floor_to_floor_m`.

Then change `[E]` to "measured" in §1.

## 4. Photos for the 3D facade

- Use **only photos you took yourself**, or have written permission to use. Of the photos received:
  - one is an **Alamy stock photo** (watermarked; it needs a licence);
  - one is a **Google Maps contributor's photo** with identifiable people and number plates.

  Use these only as references for estimating sizes, never as textures. The model file is downloaded by every app user.
- Shoot the **front from across the roundabout**, as straight-on as you can, with the whole podium in the frame. Daylight is better; morning avoids glare on the glass.
  Then take a **second shot of the tower's front** (floors 5–10). It goes on the tower with `from_floor: "5", up_to_floor: "10"`; see the commented example in `rough_spec.draft.yaml`.
  Take extra shots of the side streets if they have shop fronts.
- Before using a photo, crop or blur faces, number plates and phone numbers on signs.
- Save it as `projects/medhanialem/photos/front.jpg` and add it to the spec with its 4 corner pixels (`cad/ROUGH_MODE.md`, "Facade photos").

## 5. Build it (on the VPS, after `AGENT_RUNBOOK.md` Phases 0–3)

Medhanialem runs as **its own app next to the DESTABET test app**:
- its own database, API and web, on port **8089**;
- DESTABET stays on 8088;
- one admin login works for both.

The full step-by-step for an LLM agent is in **`LLM_INSTRUCTIONS.md`**. The short version:

```bash
# A. test it now with the 132 INVENTED demo units (ready-made 3D model, no Blender needed):
scripts/project.sh medhanialem all --demo        # -> http://<VPS-IP>:8089  -> 3D Building

# B. the real thing, once management's list is in projects/medhanialem/units.csv:
scripts/project.sh medhanialem reset --yes       # wipe the demo database
scripts/project.sh medhanialem all               # imports units.csv, builds the 3D model with Blender
#    then put each floor's units IN WALKING ORDER in projects/medhanialem/rough_spec.yaml, add the photo, and rebuild:
scripts/project.sh medhanialem model
```

Other commands:
- `scripts/project.sh medhanialem units FILE.csv [--apply]`: add units later. It is a dry run without `--apply`.
- `scripts/project.sh medhanialem lower-floors [--apply] [--end-leases]`: join the shops of the two lower floors and add the
  underground, as `lower_floors.csv` says. Once, for an app that was filled before 2026-12-23 (`LLM_INSTRUCTIONS.md` §7a).
- `scripts/project.sh medhanialem shops [--demo|FILE.csv] [--apply]`: the kind of business in each unit (`unit,shop_type`), for the 3D person view.
- `check`: smoke tests.
- `status`, `logs`, `down` (stop and keep the data).

Keep `units.csv` and `rough_spec.yaml` once they hold real data. They contain rents, so commit them only if the repository is private.
Photos and `projects/medhanialem/.env` are never committed (git-ignored).

### Ready-made 3D files (`3d/`)
- `medhanialem_demo.glb`: the app model for the demo units, **with the detailed facade**, the stairs and the underground (2.2 MB, 79 clickable shop fronts).
  `scripts/project.sh … model` publishes it when Blender is missing.
- `medhanialem.blend`: the same model for desktop Blender (collections `FACADE_KIT_*`, the front as a Bezier curve). See `blender/FACADE_DETAIL.md`.
- `facade_report.md`: every facade value and where it came from (MAP / PHOTO / ASSUMED).
- `renders/`: front, three-quarter, glass close-up, shops close-up, the 3 reference-photo viewpoints, the main door, the
  hall behind it and the underground's street side.
- `layout.demo.json`: the floor, unit and outline geometry behind it.
- `preview.html`: open it by double-click to look at the building in 3D without the app (needs internet for three.js).

All of these use the **map-measured podium outline** with an estimated tower, so they are **for testing only**.
With the real unit list, the model is rebuilt from the database (`model`, needs Blender).

### What was tested before packaging
`scripts/project.sh medhanialem all --demo` was run from an empty database twice: once with Blender, and once without Blender (ready-made model).
Both runs passed:
- all smoke tests;
- `/me` = "Medhanialem Mall / medhanialem";
- 11 floors and 153 units;
- the model validated and was served.

DESTABET ran at the same time on 8088 and was unaffected.
On 2026-12-18 `model` was run again with the facade kit (step 4b): validate said "OK: 153 units, 64 shop fronts", all smoke tests passed,
and in the browser a click on a ground-floor shop front opened unit G10's panel, with no console errors.
In the browser, the header showed "Medhanialem Mall", the 3D view had the "Approximate layout" badge, clicking unit 306 opened its panel, and there were no console errors.
That was the list before the lower floors were joined. Since 2026-12-23 the DEMO list has 12 floors and 132 units:
- U01–U13 (shops under the ground, 23–39 m²) and U14–U26 (stores);
- G01, G03, G05, G07, G12 (ground floor and floor 1 together, 333–1,578 m²); floor 1 has no units of its own;
- 201–226, 301–326 (58 m²);
- 401–413 (115 m²);
- 501–506 … 1001–1006 (60 m², tower).

`shops.DEMO.csv` holds invented kinds of business for them (`scripts/project.sh medhanialem shops --demo --apply`).

**Never load it into the real database**: use `reset --yes` first.

## 6. Done when

- [ ] Management's unit list is imported. `import_units.sh` (without `--apply`) shows nothing left to create.
- [ ] Every `[E]` in §1 is measured or confirmed by management.
- [ ] Your own front photo is on the model, and the corners check image looks right.
- [ ] The tenants and leases are entered, and the 3D colours match reality on a walk-through.
- [ ] Management has seen the "Approximate layout" model and agrees it is good enough, or provides plans for the AutoCAD path.
