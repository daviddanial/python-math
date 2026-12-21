# LLM instructions: make the 3D exterior sharp (Blender + the owner's photos + three.js)

> For a full architectural facade built from geometry (glass panels, bands, shop fronts, galleries), see `FACADE_DETAIL.md`.
> This page covers sharpening the simple massing look and photo textures.

**Who sees it:**
- the admin, on the Dashboard;
- future tenants, on the QR "free shops" page.

So the outside of the building must look **crisp and real**, while every unit stays clickable.
Do the steps in order. Stop at a failed **CHECK**.

## 0. Rules

- **Only the owner's own photos.** No stock photos (Alamy etc.) and no Google Maps contributor photos.
  Blur faces, number plates and phone numbers before use.
- **Never rename, join or re-parent** `BLD_*`, `FLR_*`, `UNIT_*` objects or their `MAT_UNIT_*` materials.
  `tools/validate.mjs` and the click-to-unit logic depend on them.
- An AI image-to-3D mesh may be used as a **reference** only. Its geometry never becomes units.
- Keep the model light: GLB **≤ 8 MB** with photos, so it loads on 4G.

## 1. Photos: two different jobs

| Use | What to shoot | Where it goes |
|---|---|---|
| **Login slideshow** (3 photos) | The nicest views: front, night, entrance. Any angle | Web app → **Settings → Login page photos** (resized and EXIF-stripped in the browser) |
| **Facade texture** | **Straight-on** shots of each face: the podium front, and the tower front separately. Whole face in frame, daylight, no strong sun glare | `projects/<name>/photos/*.jpg` + `facade_photos` in the spec |

For a facade photo, stand far back (across the road), hold the phone level, and use 1× zoom (not wide angle).
Take 3 shots and keep the sharpest.

## 2. Straighten and sharpen the facade photos (automatic)

In `projects/<name>/rough_spec.yaml`:
```yaml
facade_photos:
  - {file: photos/front.jpg, facing: south, corners: [[TLx,TLy],[TRx,TRy],[BRx,BRy],[BLx,BLy]], max_px: 4096, sharpen: 0.7}
  - {file: photos/tower.jpg, facing: south, from_floor: "5", up_to_floor: "10", corners: [...], max_px: 2048, sharpen: 0.7}
```
- `corners`: the 4 building corners in the photo, in pixels: top-left, top-right, bottom-right, bottom-left.
  Read them in any image viewer that shows the cursor position.
- `max_px`: the texture's long side. Use 4096 for the main front if the photo is at least about 3500 px wide; otherwise 2048. Never upscale.
- `sharpen`: unsharp mask after straightening (0 = off, 0.7 = default, 1 = strong). Use 0.4 for noisy night photos.

Run `scripts/project.sh <name> model`, or `scripts/build_3d.sh --rough projects/<name>/rough_spec.yaml`.

**CHECK 1:** open `3d-build/facade_south_<photo>_corners_check.jpg`. The magenta outline sits exactly on the building corners.
Open `3d-build/facade_south_<photo>.jpg`: vertical lines are vertical, and window edges are crisp, not haloed.
If you see white halos, lower `sharpen`.

## 3. Refine in Blender (desktop Blender, by hand or by script)

The build saves `3d-build/<code>.blend`. Open it.

1. **Edges catch light:** add a Bevel modifier (Amount 0.02 m, Segments 2, Limit Method Angle 30°) to `SHELL_Facade*`, `SHELL_Roof*` and `SLAB_*`.
   A small bevel makes silhouettes read sharp in three.js.
2. **Slab lips:** on the podium, extrude each slab's front edge outward by 0.10–0.15 m. Use one shared object per floor, a child of `FLR_<key>` and named `COMMON_SlabLip_<key>`, so the floor lines show on the facade like in the photo.
3. **Mullions (optional, high value):** trace the main vertical window frames from the straightened photo as thin boxes (0.08 × 0.15 m).
   Put them in one object `SHELL_Mullions`. `stamp_and_export.py` marks every `SHELL_*` object as `kind=shell`:
   it is hidden with "Hide facade" and never takes clicks.
4. **Glass:** `MAT_SHELL_GLASS`: Roughness 0.05, Alpha 0.18–0.25, Blend Mode *Alpha Blend*, Show Backface off.
5. **Photo material:** in `MAT_SHELL_PHOTO_*`, set the Image Texture node's Interpolation to *Cubic* (viewport), Roughness 0.8, Specular 0.2.
   Keep the JPEG: **do not** convert the facade to KTX2 ETC1S, which blurs it.
   Use `KTX2=1` only for big models, and prefer `npx --prefix tools gltf-transform uastc` for the facade.
6. **Do not** apply a Decimate modifier to units, and do not join objects.

Export and publish:
```bash
blender -b 3d-build/<code>.blend -P blender/stamp_and_export.py -- 3d-build/<code>_raw.glb --building <code> --fix-materials
node tools/optimize.mjs 3d-build/<code>_raw.glb 3d-build/<code>_opt.glb
ENV_FILE=projects/<name>/.env BUILDING=<code> scripts/build_3d.sh --publish 3d-build/<code>_opt.glb   # validate + publish + register
```
**CHECK 2:** `validate` prints `OK: N units`, and the GLB is ≤ 8 MB (`ls -la 3d-build/published`).

## 4. three.js side (already in the app: verify it)

The web viewer (`web/src/three/Building.tsx`) already does the following:
- draws **dark outlines** on every unit, slab and roof edge (EdgesGeometry, 25°);
- sets **maximum anisotropic filtering** and sRGB on the facade photo, so it stays sharp at an angle;
- renders at up to **2× pixel ratio** with antialiasing;
- uses a hemisphere and sun light.

The visitor page colours free shops green and everything else light grey.

**CHECK 3 (screenshots, deviceScaleFactor 2):**
- **Dashboard** at 1366×768:
  - facade shown: the photo is readable, and window lines are straight and crisp;
  - "Hide facade": unit outlines are visible, and a click opens the unit.
- **QR page** (`/#visit=<token>`) at 390×844 (phone): the green shops are clearly separated by outlines, and tapping one shows its size and rent.
- Rotate the model in both. There is no shimmering on the facade, and no outline flicker (z-fighting) on slab edges.
  If it flickers, raise the outline angle to 30° or move the lip 0.01 m out.

## 5. Report

```
Exterior: photos used <list> (own photos: yes) · max_px <..> · sharpen <..>
Blender refinements: bevel [y/n] · slab lips [y/n] · mullions [y/n] · glass tuned [y/n]
GLB size: <MB> · validate: OK N units · screenshots: dashboard-1366.png, visitor-phone.png
```
