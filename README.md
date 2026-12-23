# DESTABET: mall property management + clickable 3D building

Property, rent, bill, penalty and parking management for **Desta bet**, an Ethiopian mall. It works in ETB with 15% VAT and shows Ethiopian calendar dates. Each shop can be clicked in a 3D model of the building, on the web and in the mobile app.

| Part | Stack |
|---|---|
| Database | PostgreSQL 16 (`db/`) |
| API | Node 22, TypeScript, Fastify (`api/`) |
| Web | React, TypeScript, Vite, React Three Fiber (`web/`) |
| Mobile | Flutter + model_viewer_plus (`mobile/`) |
| 3D | AutoCAD DXF → Python (ezdxf) → Blender → glTF-Transform → GLB (`cad/`, `blender/`, `tools/`). **No AutoCAD?** Photo + rough sizes + room list → same pipeline (`cad/ROUGH_MODE.md`) · detailed facade from reference photos: parametric glass, bands, clickable shop fronts, galleries, main entrance, and the interior seen floor by floor (atrium, entrance alley) (`blender/FACADE_DETAIL.md`) |

**Features:** admin dashboard with the 3D building · tenants, units, floors on phones as cards · late payers flagged (⚑ late now / paid late 2+ times) ·
login page slideshow of 3 building photos · 3D with views, a clock with the true sun, streets and trees (`docs/3D_VIEW.md`) · QR code for future tenants (free shops in 3D) · parking for tenants' cars (passes) and visitors (tariff, cash/telebirr) ·
3D map editing in three jobs (merge shops, draw a new unit, remove from the map) with undo; a finished drawing is a new unit on that floor in one step (`docs/MAP_EDITING.md`) · SMS rent reminders (`docs/SMS.md`) ·
**Walk inside** the building at eye level from the main door, with a lift, on the dashboard and the QR page, and a **Night** look; stand at any unit's door or inside it, and the shop in front of you shows an interior for its kind of business (`docs/WALK_AND_NIGHT.md`) ·
design picker for the next UI round (`design/ui-picker.html`).

**Start here:**
- `AGENT_RUNBOOK.md`: step-by-step build and test on a VPS, with pass/fail gates.
- `MASTER_PROMPT_v2.md`: domain rules and known data issues.
- **Bole Medhanialem Mall (first real property): `projects/medhanialem/LLM_INSTRUCTIONS.md`**.
  It runs as its own app on port 8089, next to the DESTABET test app: `scripts/project.sh medhanialem all --demo`.

Quick start on Ubuntu with Docker:
```bash
sudo scripts/vps_bootstrap.sh        # once
scripts/gen_env.sh && docker compose up -d --build
scripts/smoke_test.sh && scripts/test_api.sh
scripts/build_3d.sh --sample         # sample 3D model; real one from AutoCAD plans: see cad/CAD_STANDARD.md
scripts/build_3d.sh --rough-init 40 20 && scripts/build_3d.sh --rough   # no AutoCAD: photo + rough sizes (cad/ROUGH_MODE.md)
```

**First real property:** Bole Medhanialem Mall. See `projects/medhanialem/README.md` (one deployment per property: set
`COMPANY_*`/`BUILDING_CODE` in `.env`, then import units with `scripts/import_units.sh`).

Open `http://<server>:8088`. The admin password is in `.env`.
