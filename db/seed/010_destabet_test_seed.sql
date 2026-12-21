-- TEST SEED for a VPS test environment. NOT for production import.
-- Units, rents, floors and tenant names come from the screenshots (MASTER_PROMPT_v2 §4).
-- Phones: [S] = row verified in screenshot S16; [I] = inferred by unique rent match; 0900000xxx = placeholder.
-- Dates: the real lease dates cannot be reconciled (MASTER_PROMPT_v2 §5.1), so they are set RELATIVE TO TODAY
-- to reproduce the states seen on screen (e.g. unit 204: rent +21 days, contract 68 days passed).
-- Floor 3 shows 3 units in the Floor List but only 301 is visible; the 2 missing units are NOT invented here.
BEGIN;

INSERT INTO company (code, name) VALUES ('DESTABET', 'Desta bet');
INSERT INTO vat_rate SELECT id, DATE '2000-01-01', 0.15 FROM company WHERE code = 'DESTABET';
INSERT INTO penalty_rule (company_id) SELECT id FROM company WHERE code = 'DESTABET';
INSERT INTO building (company_id, code, name) SELECT id, 'destabet', 'Desta bet' FROM company WHERE code = 'DESTABET';

-- System user owning seeded payments (cannot log in: invalid hash, inactive)
INSERT INTO app_user (company_id, username, full_name, password_hash, role, is_active)
SELECT id, 'system', 'Seed import', '!', 'admin', false FROM company WHERE code = 'DESTABET';

INSERT INTO floor (building_id, floor_key, name, sort_order)
SELECT b.id, f.k, f.n, f.o FROM building b,
  (VALUES ('ground','Ground Floor',0), ('1','Floor 1',1), ('2','Floor 2',2), ('3','Floor 3',3), ('4','Floor 4',4)) AS f(k,n,o)
WHERE b.code = 'destabet';

-- Units [S]. Sizes left NULL: screenshot values 0.02 / 0.08 m² (201, 208) fail validation (§5.2).
INSERT INTO unit (building_id, floor_id, unit_number, rent_gross)
SELECT b.id, f.id, u.num, u.rent FROM building b
JOIN (VALUES ('003','ground',8000), ('004','ground',25000), ('005','ground',6000), ('006','ground',13000), ('007','ground',7500),
             ('101','1',4000), ('102','1',4000), ('106','1',11000),
             ('201','2',7000), ('203','2',8000), ('204','2',8000), ('208','2',15000),
             ('301','3',3000)) AS u(num, fk, rent) ON true
JOIN floor f ON f.building_id = b.id AND f.floor_key = u.fk
WHERE b.code = 'destabet';

-- Tenants and leases. Columns: unit, name, phone, lease start offset, lease end offset, rent paid-through offset (days from today)
CREATE TEMP TABLE seed_t (unit text, name text, phone text, s int, e int, paid int);
INSERT INTO seed_t VALUES
  ('003','Tujiba',            '0900000003', -200, 165,   10),
  ('004','Bzto Yeshiwendm',   '0930915358', -200, 165,    5),   -- [I] 25000
  ('005','Tewedros yeshitla', '0900000005', -200, 165,   28),   -- "28 days remaining" fragment in S03
  ('006','Sara',              '0939658530', -255, -75,   14),   -- [S] 14 days remaining, contract 75 days passed
  ('007','Mimi',              '0911880634', -200, 165,   -9),   -- [I] 7500; overdue beyond grace (penalty test)
  ('101','Riyad Aman',        '0968581419', -211, -31,   -2),   -- [S] 2 days passed, contract 31 passed
  ('102','Nahusenay Araya',   '0930625207', -200, 165,   20),   -- [I] 4000
  ('106','Tadesse Mezgebe',   '0930690631', -211, -31,   -2),   -- [S]
  ('201','Mikyas Alemseged',  '0900000201', -200, 165,    3),   -- 7000 is ambiguous between two phones
  ('203','Yoseph Tilahun',    '0900000203', -200, 165,   12),
  ('204','Bereket Dechasa',   '0939633789', -250, -68,   21),   -- [S] tenantId=67 in the live app
  ('208','zara',              '0900000208', -200, 165,   40),
  ('301','Hana Girma',        '0994219522', -200, 165,    7);   -- [I] 3000

INSERT INTO tenant (company_id, full_name, phone)
SELECT c.id, t.name, t.phone FROM seed_t t, company c WHERE c.code = 'DESTABET' ORDER BY t.unit;

INSERT INTO lease (tenant_id, unit_id, start_date, end_date, rent_gross)
SELECT tn.id, u.id, CURRENT_DATE + t.s, CURRENT_DATE + t.e, u.rent_gross
FROM seed_t t JOIN tenant tn ON tn.phone = t.phone JOIN unit u ON u.unit_number = t.unit;

-- One rent payment per lease covering start .. paid-through
INSERT INTO rent_payment (lease_id, period_from, period_to, paid_days, amount_due, amount_paid, vat_rate, method, receipt_taken, created_by, description, created_at)
SELECT l.id, l.start_date, CURRENT_DATE + t.paid, (CURRENT_DATE + t.paid) - l.start_date + 1,
       round(l.rent_gross * ((CURRENT_DATE + t.paid) - l.start_date + 1) / 30.0, 2),
       round(l.rent_gross * ((CURRENT_DATE + t.paid) - l.start_date + 1) / 30.0, 2),
       0.15, 'cash', true, (SELECT id FROM app_user WHERE username = 'system'), 'TEST SEED',
       l.start_date::timestamptz   -- paid on time at the lease start (not a late payment)
FROM lease l JOIN tenant tn ON tn.id = l.tenant_id JOIN seed_t t ON t.phone = tn.phone;

-- Parking example [S]
INSERT INTO parking_session (company_id, tenant_id, plate, car_name, space_id, time_in)
SELECT c.id, tn.id, 'AA-3-B12345', 'Toyota Vitz', 'P-01', now() - interval '2 hours'
FROM company c, tenant tn WHERE c.code = 'DESTABET' AND tn.phone = '0939633789';

INSERT INTO schema_migration (version) VALUES ('010_destabet_test_seed');
COMMIT;
