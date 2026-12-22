-- 005: settings that came with the owner's UI picks (design/ui-picker.html, December 2026).
BEGIN;
-- Login page: one slide of the slideshow is the 3D building (no status colours, nothing personal).
ALTER TABLE company_profile ADD COLUMN login_show_3d boolean NOT NULL DEFAULT true;
-- QR page for future tenants: rent hidden by default ("Call for price").
ALTER TABLE company_profile ADD COLUMN visitor_show_rent boolean NOT NULL DEFAULT false;
-- SMS: repeat late payers get the same friendly reminder unless the owner turns the warning on.
ALTER TABLE sms_settings ADD COLUMN warn_repeat boolean NOT NULL DEFAULT false;
INSERT INTO schema_migration (version) VALUES ('005_ui_picks');
COMMIT;
