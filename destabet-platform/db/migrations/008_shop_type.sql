-- 008: what kind of business is in a unit, for the 3D person view.
--   Somebody who stands in front of a shop (or in it) sees it as that business: a hair salon, a bank, a fast food place …
--   (web/src/three/shops.ts). Empty (NULL) = nobody has said it yet: the 3D shows an example and marks it as one.
--   Set on the Units page, or right in the walk ("Save for this unit"). The names are those of web/src/three/shopKinds.ts.
BEGIN;
ALTER TABLE unit ADD COLUMN IF NOT EXISTS shop_type text
  CHECK (shop_type IN ('barber','hair','beauty','nails','menswear','womenswear','lounge','bank','fastfood','office','empty'));
COMMIT;
