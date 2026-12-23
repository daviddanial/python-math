-- 009: two more kinds of business for the 3D person view (see 008): clothing for men and women together, and a store room.
--   The big shops of the two lower floors and the stores of the underground (projects/medhanialem/lower_floors.csv) use them.
--   Also writes down 007 and 008, which did not record themselves and so were run again at every start (harmless).
BEGIN;
ALTER TABLE unit DROP CONSTRAINT IF EXISTS unit_shop_type_check;
ALTER TABLE unit ADD CONSTRAINT unit_shop_type_check
  CHECK (shop_type IN ('barber','hair','beauty','nails','menswear','womenswear','clothing','lounge','bank','fastfood','office','store','empty'));
INSERT INTO schema_migration (version) VALUES ('007_look_tags_density'), ('008_shop_type'), ('009_shop_type_clothing_store') ON CONFLICT DO NOTHING;
COMMIT;
