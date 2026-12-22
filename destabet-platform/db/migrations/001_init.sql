-- DESTABET platform — initial schema (PostgreSQL 16)
-- Source of truth: MASTER_PROMPT_v2.md §6. All dates are Gregorian DATE; Ethiopian dates are display-only.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE schema_migration (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE company (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code             text UNIQUE NOT NULL,
  name             text NOT NULL,
  currency         char(3) NOT NULL DEFAULT 'ETB',
  timezone         text NOT NULL DEFAULT 'Africa/Addis_Ababa',
  display_calendar text NOT NULL DEFAULT 'ethiopian' CHECK (display_calendar IN ('ethiopian','gregorian'))
);

CREATE TABLE vat_rate (
  company_id     uuid NOT NULL REFERENCES company,
  effective_from date NOT NULL,
  rate           numeric(5,4) NOT NULL CHECK (rate BETWEEN 0 AND 1),
  PRIMARY KEY (company_id, effective_from)
);

CREATE TABLE app_user (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES company,
  username      text NOT NULL,
  full_name     text NOT NULL,
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('admin','manager','accountant','collector','maintenance','parking','auditor')),
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, username)
);

CREATE TABLE building (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company,
  code       text NOT NULL,                     -- 'destabet' (also used in 3D extras.building_id)
  name       text NOT NULL,
  UNIQUE (company_id, code)
);

CREATE TABLE floor (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  building_id uuid NOT NULL REFERENCES building,
  floor_key   text NOT NULL CHECK (floor_key ~ '^(ground|b?[0-9]{1,2})$'),   -- matches FLR_<key> in Blender
  name        text NOT NULL,
  sort_order  int NOT NULL,
  deleted_at  timestamptz,
  UNIQUE (building_id, floor_key)
);

CREATE TABLE unit (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  building_id       uuid NOT NULL REFERENCES building,
  floor_id          uuid NOT NULL REFERENCES floor,
  unit_number       text NOT NULL CHECK (unit_number ~ '^[0-9A-Z]{1,8}$'),     -- string: keeps "003"
  size_m2           numeric(8,2) CHECK (size_m2 IS NULL OR size_m2 >= 1),     -- rejects 0.02 / 0.08
  rent_gross        numeric(14,2) NOT NULL CHECK (rent_gross >= 0),           -- VAT-inclusive, as entered
  under_maintenance boolean NOT NULL DEFAULT false,
  equipment_notes   text,
  problem_notes     text,
  deleted_at        timestamptz
);
CREATE UNIQUE INDEX unit_number_uq ON unit (building_id, unit_number) WHERE deleted_at IS NULL;

CREATE TABLE tenant (
  id          bigserial PRIMARY KEY,
  company_id  uuid NOT NULL REFERENCES company,
  full_name   text NOT NULL CHECK (length(trim(full_name)) > 0),
  phone       text NOT NULL CHECK (phone ~ '^(\+2519|\+2517|09|07)[0-9]{8}$'),
  email       text CHECK (email IS NULL OR email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  national_id text,
  tin         text CHECK (tin IS NULL OR tin ~ '^[0-9]{10}$'),
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  notes       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE UNIQUE INDEX tenant_phone_uq ON tenant (company_id, phone) WHERE deleted_at IS NULL;

CREATE TABLE lease (
  id              bigserial PRIMARY KEY,
  tenant_id       bigint NOT NULL REFERENCES tenant,
  unit_id         uuid NOT NULL REFERENCES unit,
  assignment_type text NOT NULL DEFAULT 'direct',
  start_date      date NOT NULL,
  end_date        date NOT NULL CHECK (end_date >= start_date),
  rent_gross      numeric(14,2) NOT NULL CHECK (rent_gross >= 0),
  bill_amount     numeric(14,2) CHECK (bill_amount IS NULL OR bill_amount >= 0),   -- NULL = "Please Fill"
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','expired','renewed','terminated')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  EXCLUDE USING gist (unit_id WITH =, daterange(start_date, end_date, '[]') WITH &&)
    WHERE (status IN ('active','draft'))
);

CREATE TYPE payment_method AS ENUM ('cash','bank_transfer','cheque','telebirr','cbe_birr','other_mobile_money','card','other');

CREATE TABLE rent_payment (
  id             bigserial PRIMARY KEY,
  lease_id       bigint NOT NULL REFERENCES lease,
  period_from    date NOT NULL,
  period_to      date NOT NULL CHECK (period_to >= period_from),
  months         int,
  days           int,
  paid_days      int NOT NULL CHECK (paid_days > 0),
  amount_due     numeric(14,2) NOT NULL CHECK (amount_due >= 0),
  amount_paid    numeric(14,2) NOT NULL CHECK (amount_paid > 0),
  vat_rate       numeric(5,4) NOT NULL,
  method         payment_method NOT NULL,
  transaction_id text,
  fs_number      text,
  receipt_taken  boolean NOT NULL DEFAULT false,
  receipt_no     text,
  description    text,
  idempotency_key text UNIQUE,
  created_by     uuid NOT NULL REFERENCES app_user,
  created_at     timestamptz NOT NULL DEFAULT now(),
  voided_at      timestamptz,
  void_reason    text
);
CREATE UNIQUE INDEX rent_txn_uq ON rent_payment (method, transaction_id) WHERE transaction_id IS NOT NULL AND voided_at IS NULL;
CREATE UNIQUE INDEX rent_fs_uq  ON rent_payment (fs_number) WHERE fs_number IS NOT NULL AND voided_at IS NULL;

CREATE TABLE bill_payment (
  id             bigserial PRIMARY KEY,
  lease_id       bigint NOT NULL REFERENCES lease,
  bill_type      text NOT NULL DEFAULT 'service' CHECK (bill_type IN ('service','water','electricity','other')),
  period_from    date NOT NULL,
  period_to      date NOT NULL CHECK (period_to >= period_from),
  months         int,
  paid_days      int NOT NULL CHECK (paid_days > 0),
  amount_paid    numeric(14,2) NOT NULL CHECK (amount_paid > 0),
  method         payment_method NOT NULL,
  transaction_id text,
  fs_number      text,
  receipt_taken  boolean NOT NULL DEFAULT false,
  description    text,
  idempotency_key text UNIQUE,
  created_by     uuid NOT NULL REFERENCES app_user,
  created_at     timestamptz NOT NULL DEFAULT now(),
  voided_at      timestamptz,
  void_reason    text
);
CREATE UNIQUE INDEX bill_txn_uq ON bill_payment (method, transaction_id) WHERE transaction_id IS NOT NULL AND voided_at IS NULL;
CREATE UNIQUE INDEX bill_fs_uq  ON bill_payment (fs_number) WHERE fs_number IS NOT NULL AND voided_at IS NULL;

CREATE TABLE penalty_rule (
  company_id  uuid PRIMARY KEY REFERENCES company,
  grace_days  int NOT NULL DEFAULT 5 CHECK (grace_days >= 0),
  kind        text NOT NULL DEFAULT 'percent' CHECK (kind IN ('percent','fixed')),
  value       numeric(14,4) NOT NULL DEFAULT 0.02,       -- 2% of monthly gross rent [R] — confirm with owner
  cap_amount  numeric(14,2)
);

CREATE TABLE penalty_run (
  id                bigserial PRIMARY KEY,
  company_id        uuid NOT NULL REFERENCES company,
  run_at            timestamptz NOT NULL DEFAULT now(),
  run_by            uuid NOT NULL REFERENCES app_user,
  as_of             date NOT NULL,
  leases_evaluated  int NOT NULL,
  penalties_created int NOT NULL,
  errors            jsonb NOT NULL DEFAULT '[]'
);

CREATE TABLE penalty (                     -- UI label: "Punishment"
  id                bigserial PRIMARY KEY,
  lease_id          bigint NOT NULL REFERENCES lease,
  run_id            bigint REFERENCES penalty_run,
  period_key        date NOT NULL,         -- the paid-through date that was overdue; one penalty per lease per period
  reason            text NOT NULL,
  overdue_days      int NOT NULL,
  amount            numeric(14,2) NOT NULL CHECK (amount >= 0),
  negotiated_amount numeric(14,2) CHECK (negotiated_amount IS NULL OR negotiated_amount >= 0),
  status            text NOT NULL DEFAULT 'generated' CHECK (status IN ('generated','negotiated','approved','paid','waived','cancelled')),
  description       text,
  decided_by        uuid REFERENCES app_user,
  decided_at        timestamptz,
  UNIQUE (lease_id, period_key)
);

CREATE TABLE vehicle (
  id        bigserial PRIMARY KEY,
  tenant_id bigint REFERENCES tenant,
  plate     text NOT NULL,
  car_name  text,
  color     text
);

CREATE TABLE parking_session (
  id         bigserial PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES company,
  tenant_id  bigint REFERENCES tenant,
  plate      text NOT NULL CHECK (length(trim(plate)) > 0),
  car_name   text,
  space_id   text,
  time_in    timestamptz NOT NULL,
  time_out   timestamptz CHECK (time_out IS NULL OR time_out > time_in),
  status     text NOT NULL DEFAULT 'on_parking' CHECK (status IN ('on_parking','exited','cancelled')),
  fee        numeric(14,2),
  created_by uuid REFERENCES app_user
);
CREATE UNIQUE INDEX parking_one_open ON parking_session (company_id, upper(plate)) WHERE status = 'on_parking';

CREATE TABLE item (
  id         bigserial PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES company,
  name       text NOT NULL,
  category   text,
  quantity   int NOT NULL DEFAULT 1 CHECK (quantity >= 0),
  unit_id    uuid REFERENCES unit,
  tenant_id  bigint REFERENCES tenant,
  condition  text,
  problem    text,
  cost       numeric(14,2),
  deleted_at timestamptz
);

CREATE TABLE document (
  id          bigserial PRIMARY KEY,
  tenant_id   bigint REFERENCES tenant,
  unit_id     uuid REFERENCES unit,
  doc_type    text NOT NULL,
  file_name   text NOT NULL,
  storage_key text NOT NULL,
  uploaded_by uuid REFERENCES app_user,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE model_asset (
  id             bigserial PRIMARY KEY,
  building_id    uuid NOT NULL REFERENCES building,
  version        int NOT NULL,
  url            text NOT NULL,
  sha256         char(64) NOT NULL,
  bytes          int NOT NULL,
  schema_version int NOT NULL DEFAULT 1,
  is_active      boolean NOT NULL DEFAULT false,
  uploaded_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (building_id, version)
);
CREATE UNIQUE INDEX model_one_active ON model_asset (building_id) WHERE is_active;

CREATE TABLE audit_log (
  id        bigserial PRIMARY KEY,
  at        timestamptz NOT NULL DEFAULT now(),
  actor     uuid,
  entity    text NOT NULL,
  entity_id text NOT NULL,
  action    text NOT NULL,
  before    jsonb,
  after     jsonb
);

-- Derived views ---------------------------------------------------------------
CREATE VIEW unit_status AS
SELECT u.id, u.building_id, u.floor_id, u.unit_number,
  CASE WHEN u.under_maintenance THEN 'under_maintenance'
       WHEN EXISTS (SELECT 1 FROM lease l WHERE l.unit_id = u.id AND l.status = 'active') THEN 'occupied'
       ELSE 'free' END AS status
FROM unit u WHERE u.deleted_at IS NULL;

CREATE VIEW lease_balance AS
SELECT l.*,
  (SELECT max(r.period_to) FROM rent_payment r WHERE r.lease_id = l.id AND r.voided_at IS NULL) AS rent_paid_through,
  (SELECT max(b.period_to) FROM bill_payment b WHERE b.lease_id = l.id AND b.voided_at IS NULL) AS bill_paid_through
FROM lease l;

INSERT INTO schema_migration (version) VALUES ('001_init');
COMMIT;
