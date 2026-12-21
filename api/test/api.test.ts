// Integration tests against a throwaway database.
// Requires TEST_DATABASE_URL pointing at a Postgres server (any existing DB; a fresh one is created and dropped).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { ensureAdmin } from '../src/auth.js';
import { createPool, type Db } from '../src/db.js';
import { migrate } from '../src/migrate.js';

const base = process.env.TEST_DATABASE_URL;
const dbName = `destabet_test_${process.pid}`;
const run = base ? describe : describe.skip;

run('API against seeded database', () => {
  let admin: pg.Client, db: Db, app: FastifyInstance, token = '';
  const auth = () => ({ authorization: `Bearer ${token}` });
  const get = async (url: string) => app.inject({ method: 'GET', url, headers: auth() });
  const post = async (url: string, payload: object) => app.inject({ method: 'POST', url, headers: auth(), payload });
  const patch = async (url: string, payload: object) => app.inject({ method: 'PATCH', url, headers: auth(), payload });

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: base });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(base!); url.pathname = `/${dbName}`;
    db = createPool(url.toString());
    await migrate(db, path.resolve(__dirname, '../../db'), true, () => {});
    await ensureAdmin(db, 'DESTABET', 'admin', 'test-password-123');
    app = await buildApp({ db, jwtSecret: 'test-secret-test-secret', companyCode: 'DESTABET' });
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'admin', password: 'test-password-123' } });
    token = res.json().token;
  });

  afterAll(async () => {
    await app?.close(); await db?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${dbName}`); await admin.end();
  });

  it('rejects requests without a token', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/floors' })).statusCode).toBe(401);
  });

  it('rejects a wrong password', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'admin', password: 'nope' } });
    expect(r.statusCode).toBe(401);
  });

  it('Floor List counts (Floor 3 has only the 1 visible unit in the seed)', async () => {
    const floors = (await get('/api/v1/floors')).json();
    const by = Object.fromEntries(floors.map((f: { name: string; totalUnits: number; rentedUnits: number }) => [f.name, [f.totalUnits, f.rentedUnits]]));
    expect(by).toEqual({ 'Ground Floor': [5, 5], 'Floor 1': [3, 3], 'Floor 2': [4, 4], 'Floor 3': [1, 1], 'Floor 4': [0, 0] });
  });

  it('Unit List derives Base Rent from Rent with VAT', async () => {
    const units = (await get('/api/v1/units')).json();
    const u204 = units.find((u: { unitNumber: string }) => u.unitNumber === '204');
    expect(u204).toMatchObject({ rentWithVat: 8000, baseRent: 6956.52, status: 'occupied', tenantName: 'Bereket Dechasa' });
  });

  it('tenant filter Rent Passed returns the overdue tenants', async () => {
    const names = (await get('/api/v1/tenants?filter=rent_passed')).json().map((t: { fullName: string }) => t.fullName).sort();
    expect(names).toEqual(['Mimi', 'Riyad Aman', 'Tadesse Mezgebe']);
  });

  it('blocks rent collection past lease end (unit 204)', async () => {
    const t = (await get('/api/v1/tenants?search=Bereket')).json()[0];
    const quote = (await get(`/api/v1/leases/${t.leases[0].leaseId}/rent-quote`)).json();
    expect(quote.exceedsLease).toBe(true);
    const r = await post(`/api/v1/leases/${t.leases[0].leaseId}/rent-payments`, {
      periodFrom: quote.from, periodTo: quote.to, amountPaid: 8000, method: 'cash' });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe('lease_ended');
  });

  it('collects rent, rejects duplicate Transaction ID, honours idempotency', async () => {
    const t = (await get('/api/v1/tenants?search=Hana')).json()[0];
    const leaseId = t.leases[0].leaseId;
    const q = (await get(`/api/v1/leases/${leaseId}/rent-quote?months=1`)).json();
    const body = { periodFrom: q.from, periodTo: q.to, amountPaid: q.amountDue, method: 'telebirr', transactionId: 'TX-1001', idempotencyKey: 'key-hana-0001' };
    const r1 = await post(`/api/v1/leases/${leaseId}/rent-payments`, body);
    expect(r1.statusCode).toBe(201);
    expect((await post(`/api/v1/leases/${leaseId}/rent-payments`, body)).statusCode).toBe(200); // same idempotency key
    const t2 = (await get('/api/v1/tenants?search=Mimi')).json()[0];
    const q2 = (await get(`/api/v1/leases/${t2.leases[0].leaseId}/rent-quote`)).json();
    const r3 = await post(`/api/v1/leases/${t2.leases[0].leaseId}/rent-payments`,
      { periodFrom: q2.from, periodTo: q2.to, amountPaid: 7500, method: 'telebirr', transactionId: 'TX-1001' });
    expect(r3.statusCode).toBe(409);
    expect(r3.json().error).toBe('duplicate');
  });

  it('requires a Transaction ID for non-cash payments', async () => {
    const t = (await get('/api/v1/tenants?search=zara')).json()[0];
    const q = (await get(`/api/v1/leases/${t.leases[0].leaseId}/rent-quote`)).json();
    const r = await post(`/api/v1/leases/${t.leases[0].leaseId}/rent-payments`, { periodFrom: q.from, periodTo: q.to, amountPaid: 1, method: 'bank_transfer' });
    expect(r.statusCode).toBe(400);
  });

  it('Generate Penalty reports counts and is idempotent per period', async () => {
    const r1 = (await post('/api/v1/penalties/generate', {})).json();
    expect(r1.leasesEvaluated).toBe(13);
    expect(r1.penaltiesCreated).toBe(1); // Mimi (9 days overdue > 5 grace); 101/106 are 2 days overdue → within grace
    const r2 = (await post('/api/v1/penalties/generate', {})).json();
    expect(r2.penaltiesCreated).toBe(0);
    const list = (await get('/api/v1/penalties')).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ tenantName: 'Mimi', amount: 150, status: 'generated' });
  });

  it('penalty state machine', async () => {
    const p = (await get('/api/v1/penalties')).json()[0];
    expect((await patch(`/api/v1/penalties/${p.id}`, { action: 'pay' })).statusCode).toBe(409);
    expect((await patch(`/api/v1/penalties/${p.id}`, { action: 'negotiate', negotiatedAmount: 999 })).statusCode).toBe(400);
    expect((await patch(`/api/v1/penalties/${p.id}`, { action: 'negotiate', negotiatedAmount: 100 })).json().status).toBe('negotiated');
    expect((await patch(`/api/v1/penalties/${p.id}`, { action: 'approve' })).json().status).toBe('approved');
    expect((await patch(`/api/v1/penalties/${p.id}`, { action: 'pay' })).json().status).toBe('paid');
  });

  it('prevents double occupancy', async () => {
    const unit = (await get('/api/v1/units?search=204')).json()[0];
    const r = await post('/api/v1/tenants', {
      accountType: 'new', fullName: 'Test Person', phone: '0911000000', unitId: unit.id, rentGross: 8000,
      startDate: '2026-01-01', endDate: '2027-12-31' });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe('unit_occupied');
    // and the tenant row was rolled back with the failed lease
    expect((await get('/api/v1/tenants?search=Test Person')).json()).toHaveLength(0);
  });

  it('validates Ethiopian phone numbers', async () => {
    const unit = (await get('/api/v1/units?search=204')).json()[0];
    const r = await post('/api/v1/tenants', { accountType: 'new', fullName: 'X', phone: '12345', unitId: unit.id, rentGross: 1, startDate: '2026-01-01', endDate: '2026-02-01' });
    expect(r.statusCode).toBe(400);
  });

  it('rejects an impossible unit size', async () => {
    const unit = (await get('/api/v1/units?search=201')).json()[0];
    expect((await patch(`/api/v1/units/${unit.id}`, { sizeM2: 0.02 })).statusCode).toBe(400);
  });

  it('parking: one open session per plate, then exit', async () => {
    const r1 = await post('/api/v1/parking', { plate: 'aa-2-x1', carName: 'Vitz', spaceId: 'P-02' });
    expect(r1.statusCode).toBe(201);
    expect((await post('/api/v1/parking', { plate: 'AA-2-X1' })).statusCode).toBe(409);
    expect((await post(`/api/v1/parking/${r1.json().id}/exit`, { fee: 20 })).json().status).toBe('exited');
  });

  it('3D: layout, unit-status and summary', async () => {
    const layout = (await get('/api/v1/buildings/destabet/layout')).json();
    expect(layout.floors.find((f: { floorKey: string }) => f.floorKey === '2').units).toEqual(['201', '203', '204', '208']);
    expect(layout.floors[0].unitSizes).toEqual({}); // seed sizes are unknown (NULL)
    expect((await get('/api/v1/me')).json().building).toEqual({ code: 'destabet', name: expect.any(String) });
    const st = (await get('/api/v1/buildings/destabet/unit-status')).json();
    expect(st.units['204']).toMatchObject({ status: 'contract_expired', rentDays: 21, contractDays: -68 });
    expect(st.units['101'].status).toBe('rent_overdue');
    expect(JSON.stringify(st)).not.toContain('Bereket'); // no personal data in the status map
    const sum = (await get('/api/v1/buildings/destabet/units/204/summary')).json();
    expect(sum.tenant.fullName).toBe('Bereket Dechasa');
    expect(sum.parking).toHaveLength(1);
    expect((await get('/api/v1/buildings/destabet/model')).statusCode).toBe(404);
    const reg = await post('/api/v1/buildings/destabet/model', { url: '/models/destabet_v1.glb', version: 1, sha256: 'a'.repeat(64), bytes: 1000, geometrySource: 'rough' });
    expect(reg.statusCode).toBe(201);
    expect((await get('/api/v1/buildings/destabet/model')).json()).toMatchObject({ version: 1, geometrySource: 'rough' });
    expect((await post('/api/v1/buildings/destabet/model', { url: '/m.glb', version: 2, sha256: 'a'.repeat(64), bytes: 1, geometrySource: 'guess' })).statusCode).toBe(400);
  });

  it('role limits: a parking attendant cannot collect rent or see phones', async () => {
    await post('/api/v1/users', { username: 'gate1', fullName: 'Gate', password: 'gate-password-1', role: 'parking' });
    const login = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'gate1', password: 'gate-password-1' } });
    const h = { authorization: `Bearer ${login.json().token}` };
    const sum = (await app.inject({ method: 'GET', url: '/api/v1/buildings/destabet/units/204/summary', headers: h })).json();
    expect(sum.tenant.phone).toBeUndefined();
    const r = await app.inject({ method: 'POST', url: `/api/v1/leases/${sum.lease.leaseId}/rent-payments`, headers: h,
      payload: { periodFrom: '2030-01-01', periodTo: '2030-01-31', amountPaid: 1, method: 'cash' } });
    expect(r.statusCode).toBe(403);
  });

  it('late payers: overdue now, repeat late in 12 months, filter and dashboard', async () => {
    const all = (await get('/api/v1/tenants')).json() as { id: number; fullName: string; lateFlag: string | null; overdueDays: number; latePayments12m: number; leases: { leaseId: number; rentDays: number }[] }[];
    const by = Object.fromEntries(all.map((t) => [t.fullName, t]));
    expect(by['Mimi'].lateFlag).toBe('overdue');
    expect(by['Mimi'].overdueDays).toBeGreaterThan(0);
    expect(by['Bereket Dechasa']).toMatchObject({ lateFlag: null, latePayments12m: 0 });   // seed payments were on time
    // two payments made 30+ days after their period start -> repeat late payer
    const t = all.find((x) => x.lateFlag === null && x.leases.length > 0 && x.fullName !== 'Bereket Dechasa')!;
    for (const k of [1, 2]) {
      await db.query(
        `INSERT INTO rent_payment (lease_id, period_from, period_to, paid_days, amount_due, amount_paid, vat_rate, method, created_by, description)
         SELECT $1, CURRENT_DATE - 60 + $2::int, CURRENT_DATE - 50 + $2::int, 10, 100, 100, 0.15, 'cash', id, 'late test' FROM app_user WHERE username = 'admin'`,
        [t.leases[0].leaseId, k]);
    }
    const again = (await get(`/api/v1/tenants/${t.id}`)).json();
    expect(again).toMatchObject({ lateFlag: 'repeat_late', latePayments12m: 2, overdueDays: 0 });
    const late = (await get('/api/v1/tenants?filter=late')).json().map((x: { fullName: string }) => x.fullName);
    expect(late).toEqual(expect.arrayContaining(['Mimi', 'Riyad Aman', 'Tadesse Mezgebe', t.fullName]));
    expect(late).not.toContain('Bereket Dechasa');
    const d = (await get('/api/v1/dashboard')).json();
    expect(d.units.total).toBe(13);
    expect(Object.values(d.units.byStatus as Record<string, number>).reduce((a, b) => a + b, 0)).toBe(13);
    expect(d.lateCounts).toEqual({ overdue: 3, repeatLate: 1 });
    expect(d.latePayers[0].name).toBeTruthy();
    expect(typeof d.collectedThisMonth).toBe('number');
  });

  it('login photos: admin uploads, public branding shows them, only real images accepted', async () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const put = (pos: number, payload: object, headers = auth()) => app.inject({ method: 'PUT', url: `/api/v1/settings/login-photos/${pos}`, headers, payload });
    expect((await put(1, { dataBase64: png, caption: 'Front' })).json()).toMatchObject({ ok: true, contentType: 'image/png' });
    expect((await put(2, { dataBase64: Buffer.from('<script>alert(1)</script>').toString('base64') })).statusCode).toBe(400);
    expect((await put(4, { dataBase64: png })).statusCode).toBe(400);
    const b = (await app.inject({ method: 'GET', url: '/api/v1/public/branding' })).json();   // no login needed
    expect(b.company.name).toBe('Desta bet');
    expect(b.photos).toHaveLength(1);
    const img = await app.inject({ method: 'GET', url: b.photos[0].url });
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.rawPayload.length).toBeGreaterThan(50);
    const gate = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'gate1', password: 'gate-password-1' } });
    expect((await put(1, { dataBase64: png }, { authorization: `Bearer ${gate.json().token}` })).statusCode).toBe(403);
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/settings/login-photos/1', headers: auth() })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: '/api/v1/public/branding' })).json().photos).toHaveLength(0);
  });

  it('QR visitor: sees available shops only, nothing personal, and nothing else', async () => {
    expect((await app.inject({ method: 'PUT', url: '/api/v1/settings/profile', headers: auth(), payload: { tagline: 'x', contactPhone: '123', contactNote: null } })).statusCode).toBe(400);
    await app.inject({ method: 'PUT', url: '/api/v1/settings/profile', headers: auth(), payload: { tagline: 'Shops for rent', contactPhone: '0911000000', contactNote: 'Leasing office, ground floor' } });
    const qr = (await post('/api/v1/qr-access', { label: 'Front door poster' })).json();
    expect(qr.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/qr', payload: { token: 'x'.repeat(32) } })).statusCode).toBe(401);
    const v = await app.inject({ method: 'POST', url: '/api/v1/auth/qr', payload: { token: qr.token } });
    expect(v.json().role).toBe('visitor');
    const vh = { authorization: `Bearer ${v.json().token}` };
    const o = (await app.inject({ method: 'GET', url: '/api/v1/visitor/overview', headers: vh })).json();
    expect(o.company).toMatchObject({ name: 'Desta bet', contactPhone: '0911000000' });
    expect(o.units).toHaveLength(13);
    for (const u of o.units) if (!u.available) expect(u.rentWithVat).toBeNull();
    const text = JSON.stringify(o);
    for (const secret of ['Bereket', '0939633789', 'Mimi', 'tenant']) expect(text).not.toContain(secret);
    for (const url of ['/api/v1/tenants', '/api/v1/me', '/api/v1/units', '/api/v1/dashboard', '/api/v1/buildings/destabet/units/204/summary', '/api/v1/qr-access'])
      expect((await app.inject({ method: 'GET', url, headers: vh })).statusCode, url).toBe(403);
    expect((await get('/api/v1/qr-access')).json()[0]).toMatchObject({ label: 'Front door poster', uses: 1 });
    expect((await post(`/api/v1/qr-access/${qr.id}/revoke`, {})).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/qr', payload: { token: qr.token } })).statusCode).toBe(401);
  });

  it('parking: customer pass vs visitor tariff, telebirr reference', async () => {
    const tariff = { freeMinutes: 0, firstHour: 20, perExtraHour: 10, dailyMax: 150, customerFree: true, capacity: 120, customerSpaces: 100, telebirrMerchant: '123456' };
    expect((await app.inject({ method: 'PUT', url: '/api/v1/parking/tariff', headers: auth(), payload: tariff })).statusCode).toBe(200);
    const tenant = (await get('/api/v1/tenants')).json().find((x: { fullName: string }) => x.fullName === 'Bereket Dechasa');
    expect((await post('/api/v1/parking/vehicles', { tenantId: tenant.id, plate: 'aa-3-c777', carName: 'Corolla' })).statusCode).toBe(201);
    expect((await post('/api/v1/parking/vehicles', { tenantId: tenant.id, plate: 'AA-3-C777' })).statusCode).toBe(409);
    const c = (await post('/api/v1/parking', { plate: 'AA-3-C777' })).json();
    expect(c.kind).toBe('customer');
    const v = (await post('/api/v1/parking', { plate: 'AA-1-V001' })).json();
    expect(v.kind).toBe('visitor');
    expect((await get(`/api/v1/parking/${v.id}/fee`)).json()).toMatchObject({ kind: 'visitor', feeComputed: 20, telebirrMerchant: '123456' });
    const ex = (await post(`/api/v1/parking/${v.id}/exit`, { paymentMethod: 'telebirr', paymentRef: 'TB123ABC' })).json();
    expect(ex).toMatchObject({ fee: 20, feeComputed: 20, paymentMethod: 'telebirr', paymentRef: 'TB123ABC' });
    expect((await post(`/api/v1/parking/${c.id}/exit`, {})).json()).toMatchObject({ fee: 0, feeComputed: 0 });
    const d = (await get('/api/v1/dashboard')).json();
    expect(d.parking.capacity).toBe(120);
  });

  it('3D map: merge pieces, hide a piece, draw a shop / shelf on a floor', async () => {
    const units = (await get('/api/v1/units')).json() as { id: string; unitNumber: string; floorKey: string }[];
    const u204 = units.find((u) => u.unitNumber === '204')!;
    const put = (payload: object, h = auth()) => app.inject({ method: 'PUT', url: '/api/v1/buildings/destabet/map/links', headers: h, payload });
    expect((await get('/api/v1/buildings/destabet/map')).json()).toEqual({ links: [], shapes: [] });
    // merge: model piece 205 now belongs to unit 204
    const first = await put({ modelUnit: '205', unitId: u204.id });
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json().links).toEqual([{ modelUnit: '205', unitId: u204.id, unitNumber: '204', hidden: false }]);
    expect((await put({ modelUnit: '999', unitId: null, hidden: true })).json().links).toHaveLength(2);
    expect((await put({ modelUnit: '999', unitId: null, hidden: false })).json().links).toHaveLength(1); // reset
    expect((await put({ modelUnit: '205', unitId: '00000000-0000-0000-0000-000000000000' })).statusCode).toBe(400);
    const gate = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'gate1', password: 'gate-password-1' } });
    expect((await put({ modelUnit: '205', unitId: null, hidden: true }, { authorization: `Bearer ${gate.json().token}` })).statusCode).toBe(403);
    // a closed alley drawn as a new shop on floor 2
    const shop = { unitId: u204.id, floorKey: '2', kind: 'room', points: [[0, 0], [4, 0], [4.5, 3], [0, 3]], baseY: 0.3, height: 3 };
    expect((await post('/api/v1/buildings/destabet/map/shapes', { ...shop, points: [[0, 0], [1, 1], [2, 2]] })).statusCode).toBe(400); // a line, no area
    const created = await post('/api/v1/buildings/destabet/map/shapes', shop);
    expect(created.statusCode).toBe(201);
    const sid = created.json().id;
    expect(created.json().shapes[0]).toMatchObject({ id: sid, unitNumber: '204', floorKey: '2', kind: 'room', baseY: 0.3, height: 3 });
    const shelf = await post('/api/v1/buildings/destabet/map/shapes', { ...shop, kind: 'shelf', height: 1.8, points: [[10, 0], [12, 0], [12, 0.6], [10, 0.6]] });
    expect(shelf.json().shapes).toHaveLength(2);
    const upd = await app.inject({ method: 'PUT', url: `/api/v1/buildings/destabet/map/shapes/${sid}`, headers: auth(), payload: { height: 3.5, points: [[0, 0], [8, 0], [9, 6], [0, 6]] } });
    expect(upd.json().shapes.find((x: { id: string }) => x.id === sid)).toMatchObject({ height: 3.5, points: [[0, 0], [8, 0], [9, 6], [0, 6]] });
    // the visitor (QR) page gets the map too
    const qr = (await post('/api/v1/qr-access', { label: 'Map test' })).json();
    const vt = (await app.inject({ method: 'POST', url: '/api/v1/auth/qr', payload: { token: qr.token } })).json().token;
    const o = (await app.inject({ method: 'GET', url: '/api/v1/visitor/overview', headers: { authorization: `Bearer ${vt}` } })).json();
    expect(o.map.shapes).toHaveLength(2);
    expect(o.map.links[0]).toMatchObject({ modelUnit: '205', unitNumber: '204' });
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/buildings/destabet/map/shapes/${sid}`, headers: auth() })).json().shapes).toHaveLength(1);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/buildings/destabet/map/shapes/${sid}`, headers: auth() })).statusCode).toBe(404);
  });

  it('SMS reminders: plan, queue once, send through a gateway, export CSV for Ethio Telecom group SMS', async () => {
    const s = (await get('/api/v1/sms/settings')).json();
    expect(s).toMatchObject({ enabled: false, daysBefore: 3, gateway: { provider: 'none', ready: false } });
    const tenants = (await get('/api/v1/tenants')).json() as { id: number; fullName: string; leases: { rentDays: number }[]; lateFlag: string | null }[];
    const ahead = tenants.find((t) => t.leases.some((l) => l.rentDays > 0 && l.rentDays <= 30))!;
    const days = ahead.leases.find((l) => l.rentDays > 0)!.rentDays;
    const overdue = tenants.filter((t) => t.lateFlag === 'overdue').length;
    const settings = { enabled: true, daysBefore: days, sendHour: 9, overdueEvery: 1,
      tplBefore: 'Hi {name}, unit {unit} ETB {amount} due {due}. {company}', tplDue: 'Hi {name}, rent due today {due}. {company}',
      tplOverdue: 'Hi {name}, {days} days late for unit {unit}. {company}', tplRepeat: 'WARNING {name}: paid late {late} times. Due {due}. {company}' };
    expect((await app.inject({ method: 'PUT', url: '/api/v1/sms/settings', headers: auth(), payload: { ...settings, tplDue: 'short' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url: '/api/v1/sms/settings', headers: auth(), payload: settings })).statusCode).toBe(200);
    const preview = (await get('/api/v1/sms/preview')).json() as { kind: string; phone: string; body: string }[];
    expect(preview.filter((p) => p.kind === 'overdue')).toHaveLength(overdue);       // every overdue tenant, every day (overdueEvery 1)
    expect(preview.some((p) => (p.kind === 'before' || p.kind === 'repeat') && p.body.includes(ahead.fullName.split(' ')[0]))).toBe(true);
    for (const p of preview) { expect(p.phone).toMatch(/^\+251[79]\d{8}$/); expect(p.body).not.toMatch(/\{\w+\}/); }
    // gateway "none": messages wait in the queue → CSV for the Ethio Telecom bulk SMS upload
    const run1 = (await post('/api/v1/sms/run', {})).json();
    expect(run1).toMatchObject({ planned: preview.length, queued: preview.length, sent: 0, failed: 0 });
    expect((await post('/api/v1/sms/run', {})).json().queued).toBe(0); // never twice the same day
    const csv = await post('/api/v1/sms/export', {});
    expect(csv.headers['content-type']).toContain('text/csv');
    const lines = csv.body.replace(/^\ufeff/, '').trim().split('\r\n');
    expect(lines[0]).toBe('phone,message,kind');
    expect(lines).toHaveLength(preview.length + 1);
    expect(lines[1]).toMatch(/^251[79]\d{8},"/);
    expect((await post('/api/v1/sms/export', {})).body.trim().split('\r\n')).toHaveLength(1);
    expect((await get('/api/v1/sms/messages?status=exported')).json()).toHaveLength(preview.length);
    // a real gateway: the test message is sent; a failing gateway marks the message failed with the reason
    const { dispatch } = await import('../src/routes/sms.js');
    const sent: string[] = [];
    const cid = (await db.query("SELECT id FROM company WHERE code = 'DESTABET'")).rows[0].id;
    expect((await post('/api/v1/sms/test', { phone: '12345' })).statusCode).toBe(400);
    expect((await post('/api/v1/sms/test', { phone: '0911 223 344' })).json()).toMatchObject({ sent: 0, gateway: 'none' });
    expect(await dispatch(db, cid, { name: 'fake', ready: true, send: async (to: string) => { sent.push(to); return { ref: 'm-1' }; } })).toEqual({ sent: 1, failed: 0 });
    expect(sent).toEqual(['+251911223344']);
    await post('/api/v1/sms/test', { phone: '+251711223344' });
    expect(await dispatch(db, cid, { name: 'fake', ready: true, send: async () => { throw new Error('gateway 401: bad token'); } })).toEqual({ sent: 0, failed: 1 });
    const msgs = (await get('/api/v1/sms/messages')).json();
    expect(msgs[0]).toMatchObject({ kind: 'test', status: 'failed', error: 'gateway 401: bad token' });
    expect(msgs[1]).toMatchObject({ kind: 'test', status: 'sent', providerRef: 'm-1', phone: '+251911223344' });
    expect((await post(`/api/v1/sms/${msgs[0].id}/cancel`, {})).statusCode).toBe(200);
    const gate = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'gate1', password: 'gate-password-1' } });
    expect((await app.inject({ method: 'GET', url: '/api/v1/sms/messages', headers: { authorization: `Bearer ${gate.json().token}` } })).statusCode).toBe(403);
  });

  it('calendar endpoint', async () => {
    const r = (await app.inject({ method: 'GET', url: '/api/v1/calendar/convert?ey=2019&em=4&ed=7' })).json();
    expect(r.gregorian).toBe('2026-12-16');
  });
});
