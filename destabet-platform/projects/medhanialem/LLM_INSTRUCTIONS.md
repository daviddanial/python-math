# LLM instructions: put Bole Medhanialem Mall into the app (with its 3D building)

You are an LLM agent with shell access to the VPS where this package is installed. You may also have Blender and AutoCAD.
Follow these steps **in order**. Stop at a failed **GATE** and fix it using §8 before going on.
Report to the human with the template in §9.

**Result:** Medhanialem Mall runs as **its own app next to the DESTABET test app**:

| App | Web address | Database |
|---|---|---|
| DESTABET (test data) | `http://<VPS-IP>:8088` | its own, unchanged |
| **Medhanialem Mall** | **`http://<VPS-IP>:8089`** | its own: company `MEDHANIALEM`, building `medhanialem` |

One admin login works for both: the `ADMIN_USERNAME` / `ADMIN_PASSWORD` in `./.env`.

## 0. Rules

1. **Do not edit `./.env` to switch the DESTABET app to Medhanialem.** The company is created on the first start.
   Changing `.env` afterwards leaves the admin in DESTABET, and Medhanialem never appears.
   This is the usual reason "I can't find Medhanialem". Use `scripts/project.sh medhanialem …`: it has its own settings in `projects/medhanialem/`.
2. **Demo units are invented.** `units.DEMO.csv` (132 units) exists only for testing.
   Before loading real units, wipe the demo database with `scripts/project.sh medhanialem reset --yes`.
3. **Unit numbers come only from management's list** (`units.csv`). Never guess them.
4. **Every size has a source.** The podium outline is **from the map**: OpenStreetMap; keep "© OpenStreetMap contributors (ODbL)" with it.
   The tower, storey height, hall and atrium are **estimates**. Say so in your report.
5. **Photos.** Never use the Alamy stock photo or the Google Maps contributor photo as textures. Use only photos the owner took.
6. **Secrets.** Never commit or print `.env` or `projects/medhanialem/.env`.

## 1. Install or update the package

**Fresh VPS:** follow `AGENT_RUNBOOK.md` Phases 0–2 first: bootstrap, `scripts/gen_env.sh`, DESTABET up. Then come back here.

**Package already installed (DESTABET running):** unzip the new package **over** the old folder.
Your `.env`, database and `3d-build/` are not in the zip, so they are kept.
```bash
cd ~ && unzip -o destabet-platform.zip && cd destabet-platform && chmod +x scripts/*.sh
docker compose up -d --build          # refresh the DESTABET app with the new code (its data is kept)
scripts/smoke_test.sh                 # GATE 1: ALL SMOKE TESTS PASSED (DESTABET still fine)
```

Prerequisites on the VPS (all installed by `scripts/vps_bootstrap.sh`):
- `docker compose`, `node` 22 and `python3`;
- `blender`: optional. Without it, the ready-made demo 3D model is used.

## 2. Start Medhanialem with demo units (one command)

```bash
scripts/project.sh medhanialem all --demo
```
This command:
1. writes `projects/medhanialem/.env`: new secrets, with the admin login copied from `./.env`;
2. starts Docker Compose project `medhanialem` (database, API, web) on port **8089**;
3. loads 12 floors and 132 demo units;
4. publishes the 3D model:
   - with Blender, it **builds** the model from the units in the database, using `rough_spec.draft.yaml`, then adds the detailed facade from `facade_spec.yaml`;
   - without Blender, it **publishes** the ready-made `3d/medhanialem_demo.glb`, after checking it against the database;
5. runs the checks.

**GATE 2.** The output ends with:
```
PASS model served (/models/medhanialem_v1.glb, model/gltf-binary)
ALL SMOKE TESTS PASSED
company: Medhanialem Mall | building: medhanialem - Medhanialem Mall
floors: 12, units: 132
PASS: Medhanialem Mall is running.
```
To re-run only one part: `scripts/project.sh medhanialem up`, `… units --demo --apply`, `… model`, or `… check`.

## 3. Open port 8089 to the browser

```bash
sudo ufw status | grep -q active && sudo ufw allow 8089/tcp
curl -fsS http://localhost:8089/api/v1/health      # {"ok":true}
```
If the VPS provider has a firewall or security group (Hetzner, AWS, DigitalOcean …), also allow **TCP 8089** there.

**GATE 3.** `http://<VPS-IP>:8089` shows the login page from your own computer.

## 4. Check it in the browser

Open `http://<VPS-IP>:8089` and log in as admin. Then check:
- [ ] The header and tab title say **Medhanialem Mall**, not DESTABET.
- [ ] **Floors**: 12 floors, Underground, Ground Floor … Floor 10 (tower).
- [ ] **Units**: 132 units (U01…, G01…, 201…, 1006). Floor 1 has none of its own: its rooms belong to the shops below.
- [ ] **3D Building** shows a long, curved 5-level podium with a tower of 6 more floors on its left end, and the yellow **"Approximate layout (not measured)"** badge.
- [ ] Clicking a unit, e.g. 306, opens its panel. "All floors" → Floor 5 shows only the tower floor.

- [ ] **Dashboard** is the first page after login (numbers + 3D + late payers).
- [ ] Do the feature checks in `AGENT_RUNBOOK.md` §5b (login photos, QR page, parking, 3D map editing, SMS) on port 8089.
- [ ] **Walk inside** on the Dashboard:
  - You start on the street in front of the main door (granite piers, glass doors, the hall behind, two floors high).
  - Click the floor to walk in, then the stair at the end of the hall: you climb to floor 1.
  - Lift → B1: in front of the underground shops. Lift → 2 and Lift → 7 (tower) land on corridors.
  - **Night**: lit shops and lamps; the sign boards glow and stay **blank** (no shop names: the owner adds them later).
  - **Numbers** stays unticked until someone ticks it.
  - Steps and limits: `docs/WALK_AND_NIGHT.md`.

**GATE 4.** All the boxes are ticked.

There is also a stand-alone preview with no server: `projects/medhanialem/3d/preview.html`.
Copy it to any computer and double-click it (it needs internet for three.js).

## 5. Mobile app (optional)

Build the app pointing at the Medhanialem server:
```bash
flutter run --dart-define=API_BASE=http://<VPS-IP>:8089
```
See `AGENT_RUNBOOK.md` §8. The app takes the name and building from the server: "Medhanialem Mall".

## 6. Switch from demo to real data (when management's list arrives)

1. Fill `projects/medhanialem/units.template.csv` with management's units. Columns:
   - `floor_key`: `ground`, `1` … `10`, `b1` for a basement;
   - `floor_name`;
   - `unit_number`, exactly as on the door;
   - `size_m2`;
   - `rent_gross`: monthly ETB including VAT.

   Save it as `projects/medhanialem/units.csv` (UTF-8).
2. Check the list:
   ```bash
   scripts/project.sh medhanialem reset --yes            # deletes the DEMO database
   scripts/project.sh medhanialem up
   scripts/project.sh medhanialem units                  # dry run: fix every error it prints, then:
   scripts/project.sh medhanialem units --apply
   ```
3. Build the 3D model. This **needs Blender**: the ready-made model only fits the demo units.
   ```bash
   scripts/project.sh medhanialem model                  # writes rough_spec.yaml from the draft + the database units
   ```
4. Put each floor's units **in walking order** in `projects/medhanialem/rough_spec.yaml`: the front row left → right as seen from the roundabout, then the back row.
   Use `side: front|back` where needed. Then rebuild with `scripts/project.sh medhanialem model`. Each run publishes a new version.
5. Run `scripts/project.sh medhanialem check`, then repeat §4 with the real numbers.

## 7a. The two lower floors and the underground (an app filled before 2026-12-23)

The owner's plan: ground floor and floor 1 joined into five big shops, an entrance hall with a stair, an underground floor.
The **data** must be changed first, then the 3D model. A new app (`all --demo`, or a new `units.csv`) has it already.
```bash
scripts/project.sh medhanialem up                                   # new code; the database gets migrations 009 and 010 by itself
scripts/project.sh medhanialem lower-floors --end-leases            # dry run: read what it would do
docker compose -p medhanialem --env-file projects/medhanialem/.env exec -T db pg_dump -U destabet -Fc destabet > ~/medhanialem-before-lower-floors.dump
scripts/project.sh medhanialem lower-floors --apply --end-leases    # 26 underground units in, 5 shops joined, 47 old units out
scripts/project.sh medhanialem model                                # new model (Blender), or the ready-made one without it
scripts/project.sh medhanialem check
```
- **`--end-leases` only while the app holds test data**: it ends the leases on the units that disappear. The owner said so on
  2026-12-23 ("we are testing, so the rented units are really not rented"). With real leases leave it away: such units are
  then listed, kept in the app and left out of the 3D (a warning names them), until somebody has moved or ended the lease.
- `lower_floors.csv` says which unit keeps the number, which units join it, the sizes and the kinds of business. The sizes are
  taken from the plan, not measured. New units have rent 0.
- Running it again changes nothing that is already done.
- To move a wall or a stair: `rough_spec.draft.yaml` (`x_m` of the shops, `stairs:`), raise `draft_revision`, then `model`.
  The street side of the underground (stairs every 10 m, width of the sunken walk): `facade_spec.yaml` `underground:`.

## 7. Make the 3D model more accurate (in order of value)

| What | How | File |
|---|---|---|
| Tower size and position (biggest guess) | Pace the tower's front and side; measure the set-back from the podium front. Edit the 6 tower `clip_box: [x_min, y_min, x_max, y_max]` lines | `rough_spec.draft.yaml`, floors 5–10 |
| Big shops and stairs of the two lower floors | Pace from the left end of the front to each wall between the shops and to each stair | `x_m` of the units of floors `ground` and `1`, and `stairs:` in `rough_spec.draft.yaml` |
| Underground | Width of the sunken walk, where its first and last stair are | `underground:` in `facade_spec.yaml` |
| Main entrance (owner photos 2026-12-22) | Pace from the left end of the front to the middle of the main door, and the alley width shop front to shop front | `entrance: {centre_x_m, width_m}` in `rough_spec.draft.yaml`; its look in `facade_spec.yaml` `entrance:` |
| Atrium (the void with the glass vault) | Pace where it starts and ends along the hall | `corridor.atrium_from_x_m` / `atrium_to_x_m` |
| Storey height, hall, atrium | Count stair steps × 17 cm; pace the hall and void | `floor_to_floor_m`, `corridor` |
| Real facade | The owner's straight-on photo of the front (and the tower); 4 corner pixels | `facade_photos` (see `cad/ROUGH_MODE.md`) |
| Outline check | Pace the front (≈ 80 m along the curve) and one end (≈ 34 m). The outline came from `cad/footprint_from_map.py`; re-run it if OpenStreetMap is improved | `footprint.outline` |
| Real plans | Fire-escape plan or leasing brochure → trace in AutoCAD → the AutoCAD path (`cad/CAD_STANDARD.md`) | `cad/drawings/` |

After each change, run `scripts/project.sh medhanialem model` and look at the 3D Building page again.
When you change `rough_spec.draft.yaml`, raise its `draft_revision` by one: `model` then makes `rough_spec.yaml` from the draft
again (the old one is kept as `rough_spec.yaml.bak`). Without that, `model` keeps the older `rough_spec.yaml` and the change
never reaches the model. After changing `facade_spec.yaml`, regenerate `facade_spec.json` (Blender has no PyYAML; the command
is in `AGENT_RUNBOOK.md` §7d).
To refresh the stand-alone preview:
```bash
python3 cad/layout_preview.py 3d-build/layout.json projects/medhanialem/3d/preview.html --title "Medhanialem Mall"
```

## 7b. Units that change after the model is built (no Blender)

Closed alleys rented as shops, shelves in corridors, shops merged: use **Dashboard → Edit 3D map** (docs/MAP_EDITING.md).
It has three jobs in numbered steps: **Merge shops** (blue = keeps its number, amber = joins it), **Draw a new unit**
(Rectangle / Corners / Pencil / Exact size) and **Remove from the map**; every change can be undone (Undo bar, Ctrl+Z).
A finished drawing becomes a **new unit on that floor** in one step (next free number, drawn size), or the place of a unit from the
list; after importing the real unit list, the units **not on the 3D map yet** come first there. A new model keeps drawn units as drawn.
Rebuild the GLB with Blender only when the whole layout changes.

## 7c. SMS reminders and the sharper exterior

- SMS: Settings → SMS reminders (docs/SMS.md). To send automatically, put the gateway keys in `projects/medhanialem/.env`
  (`SMS_PROVIDER`, `SMS_API_TOKEN`, `SMS_SENDER`, `SMS_IDENTIFIER`), then `scripts/project.sh medhanialem up`. Never commit them.
- Sharper facade from the mall's own photos: `blender/EXTERIOR_SHARP.md`.
- Detailed architectural facade (already set up for this building): `blender/FACADE_DETAIL.md`. Change values in `facade_spec.yaml`, never in the generated objects;
  mark each one `MEASURED` once it is taped on site. If you change `front_setback_m` in the rough spec, change `podium.shop_setback` to match.

## 8. Troubleshooting

| Symptom | Fix |
|---|---|
| Only DESTABET appears / "can't find Medhanialem" | You are on port **8088**: open **8089**. If someone edited `./.env` to MEDHANIALEM, put the DESTABET values back and run `docker compose up -d`. Medhanialem lives in `projects/medhanialem/`, not in `./.env` |
| 8089 does not load from outside, but `curl localhost:8089` works | Firewall: `sudo ufw allow 8089/tcp`, and the provider's firewall or security group |
| `port is already allocated` | Change `WEB_PORT` / `DB_PORT` in `projects/medhanialem/project.env` **and** `projects/medhanialem/.env`, then `scripts/project.sh medhanialem up` |
| `projects/medhanialem/.env missing` | `scripts/project.sh medhanialem env` |
| `ADMIN_PASSWORD not set` | `./.env` is missing: run `scripts/gen_env.sh`, then delete `projects/medhanialem/.env` and run `env` again (only before any data exists) |
| Login fails on 8089 | Its admin was created with the password in `projects/medhanialem/.env` at first start. Use that password, or `reset --yes` and start again |
| `model` stops and says the lower floors are not in the app yet | Do §7a first |
| `WARNING: … unit(s) of the app have no place in this plan` | Units that joined a neighbour are still in the app (they have a lease): §7a. The model is built without them |
| `validate`: "exists in the database but not in the model" while publishing the ready-made model | The database has real (non-demo) units. Install Blender and run `scripts/project.sh medhanialem model` |
| `is a model of building 'destabet', not 'medhanialem'` | Wrong file passed to `--publish`. Use `projects/medhanialem/3d/medhanialem_demo.glb` |
| "shrunk to N%" warnings | The listed sizes do not fit the floor. Check the sizes or the tower outline. The model still builds |
| 3D page says "No 3D model is registered yet" | `scripts/project.sh medhanialem model`, then `check` |
| Model 403 / not served | Re-run `model`. Published files are made world-readable (`chmod 644`) |
| Docker Hub "too many requests" during `up` | Wait and retry, or `docker login`. `NO_BUILD=1 scripts/project.sh medhanialem up` reuses images that are already built |

## 9. Report to the human

```
Medhanialem Mall — status
Web: http://<VPS-IP>:8089   (DESTABET test app still on :8088)
Gates: 1 package [PASS/FAIL] · 2 all --demo [ ] · 3 port 8089 [ ] · 4 browser [ ] · real units [not yet / N units]
Lower floors: [joined and underground added | N units still wait, they have a lease]
3D: [ready-made demo model | built with Blender vN] · geometry: approximate (outline from OpenStreetMap; tower/heights estimated)
Estimates still to confirm: tower ≈22×20 m at the south end; storey 3.8 m; hall 12 m / atrium 6 m
Waiting for management: unit list (units.csv), tower floors 5–10 use and numbering, numbers of the underground units, own facade photos
```

## Files for this project

| File | What |
|---|---|
| `project.env` | Non-secret settings: company, building code, ports 8089/5434, no test seed |
| `.env` | Generated by `scripts/project.sh medhanialem env`: secrets. Git-ignored, never share |
| `rough_spec.draft.yaml` | Building settings: map outline, curved front, back and tip, gallery setbacks, heights, hall, atrium, tower, main entrance, the big shops of the two lower floors, stairs, underground; `draft_revision` |
| `rough_spec.yaml` | Generated by `model`: the draft + the database units. Put the units in walking order here. Made again from the draft when the draft's `draft_revision` is higher |
| `units.template.csv` / `units.DEMO.csv` / `units.csv` | Empty template / 132 invented units / management's real list |
| `lower_floors.csv` | Which units are joined on the two lower floors, and the underground units (§7a) |
| `shops.DEMO.csv` | Invented kinds of business for the demo units. Your own list: `shops.csv` (`unit,shop_type`), loaded with `scripts/project.sh medhanialem shops [--apply]` |
| `footprint_from_map.geojson` | The measured outline (OpenStreetMap w196817802) for checking on any map |
| `facade_spec.yaml` | Detailed facade (glass panels, white bands, corner column, shop fronts, galleries, roof, tip block, tower sides, main entrance), the interior (atrium, entrance hall, stairs) and the underground's street side: every value MAP/PHOTO/OWNER/ASSUMED. Used by `model` (step 4b). Rules: `blender/FACADE_DETAIL.md` |
| `facade_spec.json` | The same spec as JSON, for Blender without PyYAML. Regenerate it after editing the yaml |
| `photos/ref1_front_low.jpg`, `ref2_roundabout.jpg`, `ref3_corner_up.jpg` | The 3 reference photos the facade was read from. Git-ignored: copy them by hand; never put them in the app or the GLB (they show other businesses' signs) |
| `3d/medhanialem_demo.glb` | Ready-made app model for the demo units, with the detailed facade (used without Blender) |
| `3d/medhanialem.blend`, `3d/facade_report.md`, `3d/renders/` | The Blender file, the value-source report and the check renders (incl. the main door, the hall and the underground) |
| `3d/site.glb` (+ `site.sculta`) | Surroundings (roads, neighbours, trees from OpenStreetMap; © OpenStreetMap contributors): published as `medhanialem_site.glb`, never clickable |
| `3d/layout.demo.json` | Geometry behind it (floors, units, outline, tower) |
| `3d/preview.html` | Stand-alone 3D preview |
| `README.md` | Background: what is known, the questions for management, the measuring guide, photo rules |
