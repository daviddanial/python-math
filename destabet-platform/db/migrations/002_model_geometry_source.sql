-- Where the 3D geometry came from: 'cad' = AutoCAD/DXF plans (measured), 'rough' = photo + rough sizes
-- (cad/rough_to_layout.py, approximate), 'manual' = hand-modelled in Blender (blender/stamp_and_export.py).
-- The apps show "Approximate layout" for 'rough'.
BEGIN;
ALTER TABLE model_asset ADD COLUMN geometry_source text NOT NULL DEFAULT 'cad'
  CHECK (geometry_source IN ('cad', 'rough', 'manual'));
INSERT INTO schema_migration (version) VALUES ('002_model_geometry_source');
COMMIT;
