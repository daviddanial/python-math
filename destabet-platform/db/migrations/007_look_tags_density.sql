-- 007: the owner's second round of UI picks (design/ui-ux-choices, December 2026).
--   * Status tags drawn as a short coloured dash before the word (was: soft pill). Pill, dot and solid stay selectable.
--   * Compact tables (about 18 rows on a laptop). Comfortable stays selectable.
-- Both are part of Settings → Look, chosen by the admin for everyone, like the theme and the button style.
BEGIN;
ALTER TABLE company_profile ADD COLUMN IF NOT EXISTS tag_style text NOT NULL DEFAULT 'dash'
  CHECK (tag_style IN ('dash','pill','dot','solid'));
ALTER TABLE company_profile ADD COLUMN IF NOT EXISTS density text NOT NULL DEFAULT 'compact'
  CHECK (density IN ('compact','comfy'));
COMMIT;
