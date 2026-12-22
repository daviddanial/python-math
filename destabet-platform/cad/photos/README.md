# Facade photos (no-AutoCAD rough mode)

Put photos of the building here (e.g. `front.jpg`) and reference them from `cad/rough_spec.yaml`:

```yaml
facade_photos:
  - {file: photos/front.jpg, facing: south, corners: [[412, 180], [3610, 95], [3700, 2890], [380, 2950]]}
```

- Shoot each face as straight-on as you can, whole face in frame, daylight, no people's faces close up.
- `corners` = pixel positions of the building face's top-left, top-right, bottom-right, bottom-left corners
  in the photo. The script straightens the photo to the real facade proportions (width × total height).
- Photos are embedded in the published GLB: check there are no readable car plates / faces / phone numbers on signs
  you don't want public. Photos here are git-ignored by default (`cad/photos/*.jpg|png`).
