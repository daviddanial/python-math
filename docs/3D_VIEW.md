# The 3D view: how it looks, loads and draws

For whoever uses it (first part) and for whoever changes it (the rest). Walking and the shops have their own page:
`docs/WALK_AND_NIGHT.md`; changing the map: `docs/MAP_EDITING.md`.

## On the screen

- **The 3D takes the full width.** What is chosen (a unit with its tenant, or a floor in numbers) stands on a card on the picture; × closes it.
- **Views** (foot of the picture): Front · Entrance · Corner · Tower · Top.
- **Time**: a slider from 6:00 to 21:00. The sun stands where it really stands over the building on today's date. The front of
  Medhanialem Mall faces east-south-east, so it is sunlit in the morning and has the light behind it in the evening.
  Choosing a Look or Night puts the clock away.
- **Floors** (right): every floor one click away, with the facade on or off. **360°** turns the building slowly.
- **Hide facade, Numbers, Site, Look** stand in the line above the picture. Numbers are off until ticked.
- **Colours** are explained at the foot, with how many units have each, as soon as a floor or the open building is shown.
- **Surroundings**: roads, kerbs, islands, neighbours and trees from OpenStreetMap (credit on the picture). Lane marks, zebra crossings,
  paving and the shape of the trees are decoration, not measured.
- On a phone the same things are there, with bigger buttons and shorter texts.

## How fast (2026-12-23, job 11)

First 3D picture on the screen, empty cache, the same machine for both columns. It has no graphics card (the processor draws),
so a real computer or phone is faster; the columns show what the changes brought.

| | before | now |
|---|---|---|
| Sign-in page, computer | 3.8 s | 1.8 s |
| Dashboard, computer | 3.5 s | 1.7 s |
| Sign-in page, phone, slow line (1.6 Mbit/s, processor slowed 4×) | 14.8 s | 6.9 s |
| Dashboard, phone, slow line | 10.1 s | 6.6 s (its frame comes 0.6 s later than before) |
| Building model, file / over the line | 3.2 MB / 658 KB | 2.2 MB / 433 KB |
| Surroundings, file / over the line | 144 KB / 70 KB | 130 KB / 63 KB |
| Triangles drawn, building | 234,570 | 181,210 |
| Shapes in graphics memory | 9.7 MB | 7.3 MB |

Where it came from:
- the model: unseen backs of the round corner panels left out, tighter packing (`tools/optimize.mjs`), `.br` copies made when it is
  published (`scripts/build_3d.sh`, step 7);
- the page: everything the first picture needs is asked for at once (`web/src/lib/first.ts`), the background clips and the sky
  pictures come after it;
- the graphics: reflections prepared with 40 instead of 256 samples (the same picture; `lighterReflections` in
  `web/vite.config.ts`), shaders made ready before the building is shown, no error check on each shader in the finished build.

## How it draws

- **Only when something changes.** A still picture costs nothing (`frameloop="demand"`; call `invalidate()` after a change).
- **Merged by material.** The file has about 900 pieces; `batch.ts` draws them in about 60 calls. The single pieces stay in the scene
  on layer 1, unseen, for clicks, measuring and the walk.
- **At rest it is refined** (`Picture.tsx`): 16 passes (phone 8), each a fraction of a pixel aside, averaged. While it moves, one pass; if
  the device is too slow, a coarser picture as long as it moves. `canvas.dataset.still === '1'` means finished (tests wait for it).
- **Nothing piles up.** Work that is spread over frames (the refining passes, the 64 directions of the sky light) is handed out only when
  the graphics card has finished the last lot (`Pace` in `gpu.ts`).
- **No graphics card** (`isSoftware` in `gpu.ts`: a remote desktop, a missing driver): the light and shadow maps of a phone. Looking round
  at a shop door there, the longest wait went from 4.7 s to 2.0 s. For the full quality on such a machine (tests, pictures):
  `localStorage.setItem('destabet-3d', 'full')`.
- **Light** (`light.tsx`): one sun with soft shadows, sky light worked out from the building's own shape, reflections of the surroundings;
  rooms are bright inside by day because the eye adjusts (`PUPIL`).
- **Patterns without pictures**: paving, asphalt, leaves are drawn by small additions to three.js's shaders (`addPatch` in `gpu.ts`).

## Files (`web/src/three/`)

| File | What |
|---|---|
| `Stage.tsx` | the canvas: renderer, size, which three.js classes JSX may use (`extend`) |
| `loadModel.ts`, `model.ts` | loading and reading a building: floors, units, shop fronts, stairs, opening in the ground, place on earth |
| `Building.tsx` | the building on the stage: colours by status, choosing, camera, drawn units, the plan to draw on (`PlanSheet`, with `../lib/plan.ts`), surroundings |
| `batch.ts` | merging, what is drawn up to which floor |
| `Picture.tsx`, `light.tsx`, `sun.ts`, `Night.tsx`, `bloom.ts` | picture, light, the sun by day and hour, night |
| `ground.ts`, `town.ts`, `textures.ts` | ground with its hole and paving, trees, patterns of the facade |
| `ViewHud.tsx`, `WalkPanel.tsx`, `labels.ts` | what stands on the picture: views, clock, legend, walk bar, numbers |
| `Walk.tsx`, `walkmap.ts` | walking |
| `rooms.ts`, `indoors.ts`, `shopFloor.ts`, `shops.ts`, `shopKinds.ts`, `kit.ts`, `props.ts` | the open shop and what stands in it |
| `LoginScene.tsx` | the building behind the sign-in form |

The pages that show it: `pages/Building3D.tsx` (Dashboard, 3D Building), `pages/MapEditor.tsx`, `pages/Visitor.tsx` (QR page), `pages/Login.tsx`.

## When you change something

- **Sign boards and numbers are placeholders the owner will fill:** keep them, blank and off.
- **The sun needs to know where the building stands:** `place: { lat, lon, utc_offset, front_bearing_deg }` in the rough spec. Without it
  the sun of Addis Ababa is used and the front is taken to face south.
- **Names in the model matter** (table in `docs/WALK_AND_NIGHT.md`). A new three.js class used in JSX must be added to `extend` in `Stage.tsx`.
- **A new place that moves the camera** first ends the automatic fit (`mine()` in `Building.tsx`), or the two pull at the camera together.
- **The finished build does not report shader errors** (asking for them blocks the first picture). `npm run dev` does.
- **A new surroundings file** is `cad/site_from_map.py` → `cad/site_to_sculta.py --run` → `tools/optimize_site.mjs`. The viewer replaces its
  simple trees by better ones; within 40 m of the building in detail.
