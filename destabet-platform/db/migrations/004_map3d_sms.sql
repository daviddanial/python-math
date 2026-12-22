-- 004: the 3D map follows changes to the units (merge, closed alleys, corridor shelves) + SMS rent reminders.
BEGIN;

-- A piece of the published 3D model (named UNIT_<number> in the GLB) can be re-linked to another unit
-- (two shops merged and rented together) or hidden (the space is gone). No row = the piece belongs to the unit with its own number.
CREATE TABLE unit_mesh_link (
  building_id uuid NOT NULL REFERENCES building,
  model_unit  text NOT NULL CHECK (length(model_unit) BETWEEN 1 AND 40),
  unit_id     uuid REFERENCES unit,                       -- NULL + hidden = not shown any more
  hidden      boolean NOT NULL DEFAULT false,
  updated_by  uuid,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (building_id, model_unit),
  CHECK (hidden OR unit_id IS NOT NULL)
);

-- Shapes drawn on a floor in the 3D view: an irregular outline (floor-local metres, x/z), raised to a height.
-- Used for a closed alley turned into a shop, shelves in a corridor, or extra area added to a merged unit.
CREATE TABLE unit_shape (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  building_id uuid NOT NULL REFERENCES building,
  unit_id     uuid NOT NULL REFERENCES unit,
  floor_key   text NOT NULL CHECK (length(floor_key) BETWEEN 1 AND 20),
  kind        text NOT NULL DEFAULT 'room' CHECK (kind IN ('room', 'shelf', 'area')),
  points      jsonb NOT NULL CHECK (jsonb_typeof(points) = 'array' AND jsonb_array_length(points) BETWEEN 3 AND 200),
  base_y      numeric(8,3) NOT NULL DEFAULT 0,
  height      numeric(6,3) NOT NULL CHECK (height > 0 AND height <= 20),
  model_version int,                                       -- model version it was drawn on (for the record)
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE INDEX unit_shape_building_idx ON unit_shape (building_id) WHERE deleted_at IS NULL;

-- SMS reminders: one settings row per company. Gateway keys are NEVER stored here (env vars only).
CREATE TABLE sms_settings (
  company_id    uuid PRIMARY KEY REFERENCES company,
  enabled       boolean NOT NULL DEFAULT false,
  days_before   int NOT NULL DEFAULT 3 CHECK (days_before BETWEEN 1 AND 30),
  send_hour     int NOT NULL DEFAULT 9 CHECK (send_hour BETWEEN 6 AND 20),          -- Addis Ababa time
  overdue_every int NOT NULL DEFAULT 7 CHECK (overdue_every BETWEEN 1 AND 30),      -- remind again every N days while unpaid
  tpl_before    text NOT NULL CHECK (length(tpl_before) BETWEEN 10 AND 480),
  tpl_due       text NOT NULL CHECK (length(tpl_due) BETWEEN 10 AND 480),
  tpl_overdue   text NOT NULL CHECK (length(tpl_overdue) BETWEEN 10 AND 480),
  tpl_repeat    text NOT NULL CHECK (length(tpl_repeat) BETWEEN 10 AND 480),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sms_message (
  id           bigserial PRIMARY KEY,
  company_id   uuid NOT NULL REFERENCES company,
  tenant_id    bigint REFERENCES tenant,
  lease_id     bigint,
  kind         text NOT NULL CHECK (kind IN ('before', 'due', 'overdue', 'repeat', 'test')),
  phone        text NOT NULL CHECK (phone ~ '^\+251[79][0-9]{8}$'),
  body         text NOT NULL CHECK (length(body) BETWEEN 1 AND 480),
  dedupe_key   text UNIQUE,                                -- one reminder per lease, kind and due date
  status       text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'exported', 'cancelled')),
  provider     text,
  provider_ref text CHECK (provider_ref IS NULL OR length(provider_ref) <= 120),
  error        text CHECK (error IS NULL OR length(error) <= 300),
  attempts     int NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  sent_at      timestamptz
);
CREATE INDEX sms_message_queue_idx ON sms_message (company_id, status, created_at);

INSERT INTO schema_migration (version) VALUES ('004_map3d_sms');
COMMIT;
