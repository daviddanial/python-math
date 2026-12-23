-- 010: a finished drawing can be a unit of its own (POST /buildings/<code>/map/units, docs/MAP_EDITING.md).
--   unit.from_drawing: made from a drawing, so it has no room in the building plan. The next 3D model leaves the plan as it is
--   instead of moving walls to make room for it (cad/rough_to_layout.py), also when the drawing is off the map by then.
--   unit_shape.drawn_only: the same for a unit of the list that has no room in the model, as long as this drawing is there.
--   unit_mesh_link.shape_id: the piece is off the map because this drawing stands in its place. It has the piece's shop front
--   and street door, and the piece comes back by itself when the drawing, or the unit it was made for, goes.
BEGIN;
ALTER TABLE unit ADD COLUMN IF NOT EXISTS from_drawing boolean NOT NULL DEFAULT false;
ALTER TABLE unit_shape ADD COLUMN IF NOT EXISTS drawn_only boolean NOT NULL DEFAULT false;
ALTER TABLE unit_mesh_link ADD COLUMN IF NOT EXISTS shape_id uuid REFERENCES unit_shape;
CREATE INDEX IF NOT EXISTS unit_mesh_link_shape ON unit_mesh_link (shape_id) WHERE shape_id IS NOT NULL;
INSERT INTO schema_migration (version) VALUES ('010_drawn_units') ON CONFLICT DO NOTHING;
COMMIT;
