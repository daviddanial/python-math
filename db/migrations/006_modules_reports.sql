-- 006: the owner's December 2026 list.
--   * Bill amounts are set when renting starts, one monthly amount per bill type (service / water / electricity / other).
--   * Documents (contract, ID, trade licence, TIN …) are uploaded when renting starts; stored in the database (backups include them).
--   * The old system's modules and their 14 reports: unit owners, suppliers, expenses, petty cash, purchases,
--     government bills, charges to tenants (prepaid meter top-ups and other one-off charges), items with
--     assignment and return, maintenance.
--   * Theme and button style chosen by the admin (design/theme-picker.html).
-- Report meanings, with how sure we are: docs/REPORTS.md.
BEGIN;

-- ---------- bill amounts set at the start ------------------------------------------------------------------
CREATE TABLE lease_bill_amount (
  lease_id  bigint NOT NULL REFERENCES lease ON DELETE CASCADE,
  bill_type text NOT NULL CHECK (bill_type IN ('service','water','electricity','other')),
  monthly   numeric(14,2) NOT NULL CHECK (monthly >= 0),
  note      text CHECK (note IS NULL OR length(note) <= 120),          -- e.g. "generator share" for "other"
  PRIMARY KEY (lease_id, bill_type)
);
-- lease.bill_amount stays: it is the monthly TOTAL of the lines above (NULL = "Please Fill"). The API keeps it in step.
-- The old single amounts become "service" lines so nothing is lost.
INSERT INTO lease_bill_amount (lease_id, bill_type, monthly) SELECT id, 'service', bill_amount FROM lease WHERE bill_amount IS NOT NULL;

-- ---------- documents ---------------------------------------------------------------------------------------
-- The 001 table had only a storage_key; files now live in the row itself, like the login photos.
ALTER TABLE document ADD COLUMN company_id   uuid REFERENCES company;
ALTER TABLE document ADD COLUMN lease_id     bigint REFERENCES lease;
ALTER TABLE document ADD COLUMN content_type text CHECK (content_type IS NULL OR content_type IN ('application/pdf','image/jpeg','image/png','image/webp'));
ALTER TABLE document ADD COLUMN bytes        int CHECK (bytes IS NULL OR bytes BETWEEN 1 AND 10485760);
ALTER TABLE document ADD COLUMN data         bytea;
ALTER TABLE document ADD COLUMN note         text CHECK (note IS NULL OR length(note) <= 300);
ALTER TABLE document ADD COLUMN expires_on   date;                     -- trade licence / ID expiry, shown as a reminder
ALTER TABLE document ADD COLUMN deleted_at   timestamptz;
ALTER TABLE document ALTER COLUMN storage_key DROP NOT NULL;
ALTER TABLE document ADD CONSTRAINT document_type_ck
  CHECK (doc_type IN ('contract','id_card','trade_license','tin_certificate','vat_certificate','handover','photo','other'));
CREATE INDEX document_tenant_ix ON document (tenant_id) WHERE deleted_at IS NULL;

-- ---------- unit owners ("Tenant Report By Owner") ---------------------------------------------------------
-- Many Addis malls sell shops to separate owners; the management company collects the rent for them and keeps a fee.
CREATE TABLE owner (
  id           bigserial PRIMARY KEY,
  company_id   uuid NOT NULL REFERENCES company,
  full_name    text NOT NULL CHECK (length(trim(full_name)) > 0),
  phone        text CHECK (phone IS NULL OR phone ~ '^(\+2519|\+2517|09|07)[0-9]{8}$'),
  tin          text CHECK (tin IS NULL OR tin ~ '^[0-9]{10}$'),
  bank_account text CHECK (bank_account IS NULL OR length(bank_account) <= 60),
  fee_percent  numeric(5,2) NOT NULL DEFAULT 0 CHECK (fee_percent BETWEEN 0 AND 100),   -- management fee kept from the rent
  notes        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz
);
ALTER TABLE unit ADD COLUMN owner_id bigint REFERENCES owner;          -- NULL = the building company itself

-- ---------- suppliers, expenses, petty cash, purchases ------------------------------------------------------
CREATE TABLE supplier (
  id         bigserial PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES company,
  name       text NOT NULL CHECK (length(trim(name)) > 0),
  phone      text CHECK (phone IS NULL OR phone ~ '^(\+2519|\+2517|\+2511|09|07|01)[0-9]{8}$'),
  tin        text CHECK (tin IS NULL OR tin ~ '^[0-9]{10}$'),
  notes      text,
  deleted_at timestamptz
);
CREATE UNIQUE INDEX supplier_name_uq ON supplier (company_id, lower(name)) WHERE deleted_at IS NULL;

CREATE TABLE expense (
  id          bigserial PRIMARY KEY,
  company_id  uuid NOT NULL REFERENCES company,
  spent_on    date NOT NULL,
  category    text NOT NULL CHECK (category IN ('cleaning','security','repairs','utilities','salaries','fuel','supplies','fees_taxes','transport','other')),
  description text NOT NULL CHECK (length(trim(description)) > 0),
  amount      numeric(14,2) NOT NULL CHECK (amount > 0),                -- what was paid, VAT included
  vat         numeric(14,2) NOT NULL DEFAULT 0 CHECK (vat >= 0),        -- input VAT inside amount (left out of the income statement)
  paid_from   text NOT NULL DEFAULT 'bank' CHECK (paid_from IN ('bank','cash','petty_cash')),
  method      payment_method,
  reference   text,                                                     -- cheque / transfer / receipt number
  supplier_id bigint REFERENCES supplier,
  unit_id     uuid REFERENCES unit,
  maintenance_id bigint,                                                -- set when a finished repair created this expense
  created_by  uuid NOT NULL REFERENCES app_user,
  created_at  timestamptz NOT NULL DEFAULT now(),
  voided_at   timestamptz,
  void_reason text,
  CHECK (vat <= amount)
);
CREATE INDEX expense_on_ix ON expense (company_id, spent_on) WHERE voided_at IS NULL;

-- Money put INTO the petty cash box. Money taken out is an expense or purchase with paid_from = 'petty_cash'.
CREATE TABLE petty_cash_topup (
  id          bigserial PRIMARY KEY,
  company_id  uuid NOT NULL REFERENCES company,
  topped_on   date NOT NULL,
  amount      numeric(14,2) NOT NULL CHECK (amount > 0),
  reference   text,
  note        text,
  created_by  uuid NOT NULL REFERENCES app_user,
  created_at  timestamptz NOT NULL DEFAULT now(),
  voided_at   timestamptz,
  void_reason text
);

CREATE TABLE purchase (
  id           bigserial PRIMARY KEY,
  company_id   uuid NOT NULL REFERENCES company,
  purchased_on date NOT NULL,
  supplier_id  bigint REFERENCES supplier,
  item_name    text NOT NULL CHECK (length(trim(item_name)) > 0),
  category     text NOT NULL DEFAULT 'supplies' CHECK (category IN ('furniture','equipment','electrical','plumbing','cleaning','office','safety','supplies','other')),
  quantity     numeric(12,2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price   numeric(14,2) NOT NULL CHECK (unit_price >= 0),          -- before VAT
  vat          numeric(14,2) NOT NULL DEFAULT 0 CHECK (vat >= 0),
  total        numeric(14,2) GENERATED ALWAYS AS (round(quantity * unit_price, 2) + vat) STORED,
  paid_from    text NOT NULL DEFAULT 'bank' CHECK (paid_from IN ('bank','cash','petty_cash')),
  method       payment_method,
  reference    text,                                                    -- receipt / FS number
  item_id      bigint REFERENCES item,                                  -- the register line it was added to, if any
  note         text,
  created_by   uuid NOT NULL REFERENCES app_user,
  created_at   timestamptz NOT NULL DEFAULT now(),
  voided_at    timestamptz,
  void_reason  text
);
CREATE INDEX purchase_on_ix ON purchase (company_id, purchased_on) WHERE voided_at IS NULL;

-- ---------- government bills (the building's own bills) -----------------------------------------------------
CREATE TABLE govt_bill (
  id          bigserial PRIMARY KEY,
  company_id  uuid NOT NULL REFERENCES company,
  authority   text NOT NULL CHECK (authority IN ('electricity','water','land_lease','property_tax','telecom','waste','other')),
  account_no  text,                                                     -- meter / customer / parcel number
  period_from date NOT NULL,
  period_to   date NOT NULL CHECK (period_to >= period_from),
  amount      numeric(14,2) NOT NULL CHECK (amount > 0),
  due_on      date,
  paid_on     date,
  method      payment_method,
  reference   text,
  note        text,
  created_by  uuid NOT NULL REFERENCES app_user,
  created_at  timestamptz NOT NULL DEFAULT now(),
  voided_at   timestamptz,
  void_reason text
);
CREATE INDEX govt_bill_period_ix ON govt_bill (company_id, period_to) WHERE voided_at IS NULL;

-- ---------- charges to tenants ("Charging Report") ----------------------------------------------------------
-- Most often: the office tops up a shop's prepaid electricity meter and the tenant pays it back.
CREATE TABLE tenant_charge (
  id             bigserial PRIMARY KEY,
  company_id     uuid NOT NULL REFERENCES company,
  lease_id       bigint NOT NULL REFERENCES lease,
  charged_on     date NOT NULL,
  kind           text NOT NULL DEFAULT 'meter_topup' CHECK (kind IN ('meter_topup','generator','repair','key_card','cleaning','other')),
  meter_no       text,
  kwh            numeric(10,2) CHECK (kwh IS NULL OR kwh > 0),
  token          text,                                                  -- the prepaid token / reference from EEU
  amount         numeric(14,2) NOT NULL CHECK (amount > 0),
  description    text,
  paid_on        date,
  method         payment_method,
  transaction_id text,
  created_by     uuid NOT NULL REFERENCES app_user,
  created_at     timestamptz NOT NULL DEFAULT now(),
  voided_at      timestamptz,
  void_reason    text,
  CHECK (paid_on IS NULL OR method IS NOT NULL)
);
CREATE INDEX tenant_charge_lease_ix ON tenant_charge (lease_id) WHERE voided_at IS NULL;

-- ---------- items (asset register), assignment and return --------------------------------------------------
ALTER TABLE item ADD COLUMN code        text;                         -- tag / asset number painted or stuck on it
ALTER TABLE item ADD COLUMN purchased_on date;
ALTER TABLE item ADD COLUMN supplier_id bigint REFERENCES supplier;
ALTER TABLE item ADD COLUMN notes       text;
ALTER TABLE item ADD COLUMN created_at  timestamptz NOT NULL DEFAULT now();
ALTER TABLE item ADD CONSTRAINT item_name_ck CHECK (length(trim(name)) > 0);
CREATE UNIQUE INDEX item_code_uq ON item (company_id, code) WHERE code IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE item_assignment (
  id            bigserial PRIMARY KEY,
  item_id       bigint NOT NULL REFERENCES item,
  quantity      int NOT NULL DEFAULT 1 CHECK (quantity > 0),
  tenant_id     bigint REFERENCES tenant,
  unit_id       uuid REFERENCES unit,
  staff_name    text,                                                   -- a guard, cleaner, technician …
  assigned_on   date NOT NULL,
  condition_out text NOT NULL DEFAULT 'good' CHECK (condition_out IN ('new','good','fair','poor')),
  note          text,
  assigned_by   uuid REFERENCES app_user,
  returned_on   date,
  condition_in  text CHECK (condition_in IS NULL OR condition_in IN ('good','fair','poor','damaged','missing')),
  return_qty    int CHECK (return_qty IS NULL OR return_qty >= 0),
  return_note   text,
  returned_by   uuid REFERENCES app_user,
  CHECK (tenant_id IS NOT NULL OR unit_id IS NOT NULL OR staff_name IS NOT NULL),
  CHECK (returned_on IS NULL OR returned_on >= assigned_on),
  CHECK (returned_on IS NULL OR (condition_in IS NOT NULL AND return_qty IS NOT NULL AND return_qty <= quantity))
);
CREATE INDEX item_assignment_open_ix ON item_assignment (item_id) WHERE returned_on IS NULL;

-- ---------- maintenance ------------------------------------------------------------------------------------
CREATE TABLE maintenance (
  id            bigserial PRIMARY KEY,
  company_id    uuid NOT NULL REFERENCES company,
  unit_id       uuid REFERENCES unit,
  area          text,                                                   -- when it is not a shop: "Lift", "Toilets floor 2"
  tenant_id     bigint REFERENCES tenant,                               -- who reported it, if a tenant
  item_id       bigint REFERENCES item,
  title         text NOT NULL CHECK (length(trim(title)) > 0),
  description   text,
  priority      text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','done','cancelled')),
  assigned_to   text,
  reported_on   date NOT NULL,
  done_on       date CHECK (done_on IS NULL OR done_on >= reported_on),
  cost          numeric(14,2) CHECK (cost IS NULL OR cost >= 0),
  blocks_unit   boolean NOT NULL DEFAULT false,                         -- shop cannot be rented until done
  expense_id    bigint REFERENCES expense,
  charge_id     bigint REFERENCES tenant_charge,                        -- when the tenant pays for the repair
  created_by    uuid NOT NULL REFERENCES app_user,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (unit_id IS NOT NULL OR area IS NOT NULL)
);
ALTER TABLE expense ADD CONSTRAINT expense_maintenance_fk FOREIGN KEY (maintenance_id) REFERENCES maintenance;

-- ---------- look ---------------------------------------------------------------------------------------------
ALTER TABLE company_profile ADD COLUMN theme text NOT NULL DEFAULT 'glass'
  CHECK (theme IN ('classic','glass','copper_night','aluminium','green_band'));
ALTER TABLE company_profile ADD COLUMN button_style text NOT NULL DEFAULT 'tonal'
  CHECK (button_style IN ('solid','tonal','ghost'));

INSERT INTO schema_migration (version) VALUES ('006_modules_reports');
COMMIT;
