-- 003: what future tenants see (login photos, QR "available shops" page, contact), customer vs visitor parking.
-- Additive only: new tables and nullable/defaulted columns.
BEGIN;

-- Public profile, shown on the QR visitor page. Everything here is meant to be public.
CREATE TABLE company_profile (
  company_id    uuid PRIMARY KEY REFERENCES company,
  tagline       text CHECK (tagline IS NULL OR length(tagline) <= 160),
  contact_phone text CHECK (contact_phone IS NULL OR contact_phone ~ '^(\+2519|\+2517|\+2511|09|07|01)[0-9]{8}$'),
  contact_note  text CHECK (contact_note IS NULL OR length(contact_note) <= 300),   -- e.g. leasing office place and hours
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- Up to 3 building photos for the login-page slideshow (public: shown before login). Re-encoded by the browser
-- before upload (max 1920 px, no EXIF/GPS). Stored in the database so backups include them.
CREATE TABLE login_photo (
  company_id   uuid NOT NULL REFERENCES company,
  position     smallint NOT NULL CHECK (position BETWEEN 1 AND 3),
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  data         bytea NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 3145728),
  caption      text CHECK (caption IS NULL OR length(caption) <= 120),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, position)
);

-- QR codes for future tenants: scanning one opens the "available shops" page (3D + free units) WITHOUT a staff account.
-- The token only unlocks public information, so it is stored as-is (the admin can reprint the QR at any time).
CREATE TABLE qr_access (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL REFERENCES company,
  label        text NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 80),   -- "Front door poster", "Flyer Dec 2026"
  token        text NOT NULL UNIQUE CHECK (token ~ '^[A-Za-z0-9_-]{24,64}$'),
  created_by   uuid REFERENCES app_user,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz,
  revoked_at   timestamptz,
  uses         int NOT NULL DEFAULT 0,
  last_used_at timestamptz
);

-- Parking rules set by the admin. Customers = tenants' registered vehicles; visitors = everyone else (hourly tariff).
CREATE TABLE parking_tariff (
  company_id        uuid PRIMARY KEY REFERENCES company,
  free_minutes      int NOT NULL DEFAULT 0 CHECK (free_minutes >= 0),
  first_hour        numeric(10,2) CHECK (first_hour IS NULL OR first_hour >= 0),       -- NULL = not set yet
  per_extra_hour    numeric(10,2) CHECK (per_extra_hour IS NULL OR per_extra_hour >= 0),
  daily_max         numeric(10,2) CHECK (daily_max IS NULL OR daily_max >= 0),
  customer_free     boolean NOT NULL DEFAULT true,                                     -- tenants with a valid pass park free
  capacity          int CHECK (capacity IS NULL OR capacity >= 0),
  customer_spaces   int CHECK (customer_spaces IS NULL OR customer_spaces >= 0),
  telebirr_merchant text CHECK (telebirr_merchant IS NULL OR telebirr_merchant ~ '^[0-9A-Za-z -]{3,40}$'),  -- shown to visitors
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- Customer vehicles: the existing vehicle table gets a pass end date and soft delete.
ALTER TABLE vehicle ADD COLUMN pass_until date;
ALTER TABLE vehicle ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE vehicle ADD COLUMN deleted_at timestamptz;
CREATE INDEX vehicle_plate_idx ON vehicle (upper(plate)) WHERE deleted_at IS NULL;

-- Each parking session is a customer or a visitor; visitors pay by tariff (cash or telebirr reference).
ALTER TABLE parking_session ADD COLUMN kind text NOT NULL DEFAULT 'visitor' CHECK (kind IN ('customer', 'visitor'));
ALTER TABLE parking_session ADD COLUMN fee_computed numeric(14,2);
ALTER TABLE parking_session ADD COLUMN payment_method payment_method;
ALTER TABLE parking_session ADD COLUMN payment_ref text CHECK (payment_ref IS NULL OR length(payment_ref) <= 60);
-- Sessions recorded before this migration with a tenant attached were tenants' cars: count them as customers.
UPDATE parking_session SET kind = 'customer' WHERE tenant_id IS NOT NULL;

INSERT INTO schema_migration (version) VALUES ('003_visitor_branding_parking');
COMMIT;
