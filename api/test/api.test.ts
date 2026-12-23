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
    expect(o.company.showRent).toBe(false);
    expect(o.units.every((u: { rentWithVat: number | null }) => u.rentWithVat === null)).toBe(true); // "Call for price" by default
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

  it('3D map: a finished drawing becomes a new unit on that floor, in one step or not at all', async () => {
    type U = { id: string; unitNumber: string; floorKey: string; sizeM2: number | null; status: string; rentWithVat: number; shopType: string | null };
    type S = { id: string; unitId: string; unitNumber: string; drawnOnly: boolean };
    type L = { modelUnit: string; unitId: string | null; unitNumber: string | null; hidden: boolean; shapeId?: string };
    const units = async () => (await get('/api/v1/units')).json() as U[];
    const map = async () => (await get('/api/v1/buildings/destabet/map')).json() as { links: L[]; shapes: S[] };
    const layout = async () => (await get('/api/v1/buildings/destabet/layout')).json().floors as { floorKey: string; units: string[]; drawn: string[] }[];
    const make = (payload: object, h = auth()) => app.inject({ method: 'POST', url: '/api/v1/buildings/destabet/map/units', headers: h, payload });
    const change = (method: 'PUT' | 'DELETE', path: string, payload?: object) => app.inject({ method, url: `/api/v1/buildings/destabet/map/${path}`, headers: auth(), payload });
    const n0 = (await units()).length, before = await map();
    const shape = { floorKey: '2', kind: 'room', points: [[20, 0], [26, 0], [26, 4], [20, 4]], baseY: 0.3, height: 3 };

    const r = await make({ unitNumber: '227', rentGross: 11500, shopType: 'lounge', shape });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().unit).toMatchObject({ unitNumber: '227', floorKey: '2', floorName: 'Floor 2', sizeM2: 24, rentGross: 11500 });
    const u = (await units()).find((x) => x.unitNumber === '227')!;
    expect(u).toMatchObject({ floorKey: '2', sizeM2: 24, status: 'free', rentWithVat: 11500, shopType: 'lounge' });   // a unit like any other: in the list, free
    expect(r.json().shapes.find((x: S) => x.id === r.json().id)).toMatchObject({ unitId: u.id, unitNumber: '227', drawnOnly: true });
    expect((await get('/api/v1/buildings/destabet/unit-status')).json().units['227']).toMatchObject({ status: 'free', shopType: 'lounge' });
    expect((await layout()).find((f) => f.floorKey === '2')).toMatchObject({ units: expect.arrayContaining(['227', '204']), drawn: ['227'] });   // a new model leaves the plan as it is
    expect((await layout()).find((f) => f.floorKey === '3')!.drawn).toEqual([]);

    // in one step or not at all: nothing is left behind when something is wrong
    const n1 = (await units()).length, m1 = await map();
    expect((await make({ unitNumber: '227', shape })).json()).toMatchObject({ error: 'duplicate', message: 'This unit number already exists in the building.' });
    expect((await make({ unitNumber: '900', shape: { ...shape, floorKey: '9' } })).json()).toMatchObject({ error: 'bad_floor' });
    expect((await make({ unitNumber: '22-7', shape })).statusCode).toBe(400);
    expect((await make({ unitNumber: '228' })).statusCode).toBe(400);                       // no drawing
    expect((await make({ unitNumber: '228', shape, shapeId: r.json().id })).statusCode).toBe(400);   // two
    expect((await make({ unitNumber: '228', shapeId: '00000000-0000-0000-0000-000000000000' })).statusCode).toBe(404);
    expect((await make({ unitNumber: '228', shape: { ...shape, points: [[0, 0], [1, 1], [2, 2]] } })).statusCode).toBe(400);
    const gate = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'gate1', password: 'gate-password-1' } });
    expect((await make({ unitNumber: '228', shape }, { authorization: `Bearer ${gate.json().token}` })).statusCode).toBe(403);
    expect((await units()).length).toBe(n1); expect(await map()).toEqual(m1);

    // its size follows the drawing until somebody types another one
    const half = { points: [[20, 0], [23, 0], [23, 4], [20, 4]] }, size = async () => (await units()).find((x) => x.unitNumber === '227')!.sizeM2;
    expect((await change('PUT', `shapes/${r.json().id}`, half)).statusCode).toBe(200); expect(await size()).toBe(12);
    await patch(`/api/v1/units/${u.id}`, { sizeM2: 13.5 });
    await change('PUT', `shapes/${r.json().id}`, { points: shape.points }); expect(await size()).toBe(13.5);

    // in the place of others: their pieces are off the map while it is there; an earlier drawing goes, with what it stood for. A small one has no size.
    const offMap = async () => (await map()).links.filter((l) => l.shapeId).map((l) => [l.modelUnit, l.unitNumber, l.shapeId, l.hidden]);
    const first = await make({ unitNumber: '228', shape: { ...shape, points: [[40, 0], [44, 0], [44, 4], [40, 4]] }, takeOff: ['203'] });
    expect(await offMap()).toEqual([['203', '228', first.json().id, true]]);
    const kiosk = await make({ unitNumber: 'K1', shape: { ...shape, kind: 'shelf', points: [[0, 9], [1, 9], [1, 9.5], [0, 9.5]] }, takeOff: ['205', `shape:${first.json().id}`, `shape:${r.json().id}`] });
    expect(kiosk.statusCode, kiosk.body).toBe(201);
    expect(kiosk.json().unit.sizeM2).toBeNull();
    expect(kiosk.json().shapes.filter((x: S) => ['227', '228'].includes(x.unitNumber))).toEqual([]);
    expect((await units()).filter((x) => ['227', '228'].includes(x.unitNumber)).length).toBe(2);   // off the map, still units
    const both = ['203', '205'].map((n) => [n, 'K1', kiosk.json().id, true]);
    expect(await offMap()).toEqual(both);
    // the drawing goes, or its unit: the shops are back in their place by themselves
    await change('DELETE', `shapes/${kiosk.json().id}`); expect(await offMap()).toEqual([]);
    await app.inject({ method: 'POST', url: `/api/v1/buildings/destabet/map/shapes/${kiosk.json().id}/restore`, headers: auth() }); expect(await offMap()).toEqual(both);
    // undo of "drawn over": the earlier drawing is back with the place it stood in
    expect((await change('PUT', 'links', { modelUnit: '203', shapeId: first.json().id })).json().links.some((l: L) => l.modelUnit === '203')).toBe(false);   // 228 is not on the map now
    await app.inject({ method: 'POST', url: `/api/v1/buildings/destabet/map/shapes/${first.json().id}/restore`, headers: auth() });
    expect(await offMap()).toEqual([['203', '228', first.json().id, true], both[1]]);
    expect((await change('PUT', 'links', { modelUnit: '203', shapeId: '00000000-0000-0000-0000-000000000000' })).statusCode).toBe(404);

    // a drawing made for another unit gets a unit of its own; joined to a unit of the model it is no longer "only drawn"
    const id204 = (await units()).find((x) => x.unitNumber === '204')!.id;
    const alley = (await post('/api/v1/buildings/destabet/map/shapes', { unitId: id204, ...shape, points: [[30, 0], [33, 0], [33, 5], [30, 5]] })).json();
    expect(alley.shapes.find((x: S) => x.id === alley.id)).toMatchObject({ unitNumber: '204', drawnOnly: false });
    const own = await make({ unitNumber: '229', sizeM2: 16.2, shapeId: alley.id });
    expect(own.json()).toMatchObject({ id: alley.id, unit: { unitNumber: '229', floorKey: '2', sizeM2: 16.2, rentGross: 0 } });
    expect((await layout()).find((f) => f.floorKey === '2')!.drawn).toEqual(['227', '228', '229', 'K1']);   // 227 too, which is off the map: it never had a room in the plan
    expect((await change('PUT', `shapes/${alley.id}`, { unitId: id204 })).json().shapes.find((x: S) => x.id === alley.id)).toMatchObject({ unitNumber: '204', drawnOnly: false });

    // a deleted drawing comes back as the same one
    const again = async () => app.inject({ method: 'POST', url: `/api/v1/buildings/destabet/map/shapes/${r.json().id}/restore`, headers: auth() });
    expect((await again()).json().shapes.find((x: S) => x.id === r.json().id)).toMatchObject({ unitNumber: '227', drawnOnly: true });
    expect((await again()).statusCode).toBe(404);   // it is there already

    // a unit that is not rented can go again, from Units too, and what stood there is back
    for (const id of [u.id, own.json().unit.id, first.json().unit.id, kiosk.json().unit.id]) expect((await app.inject({ method: 'DELETE', url: `/api/v1/units/${id}`, headers: auth() })).statusCode).toBe(204);
    expect(await offMap()).toEqual([]);
    expect((await change('DELETE', `shapes/${alley.id}`)).statusCode).toBe(200);
    await change('PUT', 'links', { modelUnit: '205', unitId: id204 });
    expect((await units()).length).toBe(n0); expect(await map()).toEqual(before);
    expect((await layout()).every((f) => !f.drawn.length)).toBe(true);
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

  it('UI picks: login 3D slide, rent on the QR page, dashboard floors', async () => {
    await post('/api/v1/buildings/destabet/model', { url: '/models/destabet_v1.glb', version: 1, sha256: 'a'.repeat(64), bytes: 1000 });
    const br2 = (await app.inject({ method: 'GET', url: '/api/v1/public/branding' })).json();
    expect(br2.model).toMatchObject({ url: '/models/destabet_v1.glb', map: { links: expect.any(Array), shapes: expect.any(Array) } });
    expect(JSON.stringify(br2)).not.toMatch(/Bereket|Mimi|status|rentDays/);
    const prof = { tagline: 'Shops for rent', contactPhone: '0911000000', contactNote: null };
    await app.inject({ method: 'PUT', url: '/api/v1/settings/profile', headers: auth(), payload: { ...prof, loginShow3d: false, visitorShowRent: true } });
    expect((await app.inject({ method: 'GET', url: '/api/v1/public/branding' })).json().model).toBeNull();
    expect((await get('/api/v1/settings/profile')).json()).toMatchObject({ loginShow3d: false, visitorShowRent: true });
    const qr = (await post('/api/v1/qr-access', { label: 'Rent test' })).json();
    const vt = (await app.inject({ method: 'POST', url: '/api/v1/auth/qr', payload: { token: qr.token } })).json().token;
    const o = (await app.inject({ method: 'GET', url: '/api/v1/visitor/overview', headers: { authorization: `Bearer ${vt}` } })).json();
    expect(o.company.showRent).toBe(true);
    for (const u of o.units) expect(u.rentWithVat === null).toBe(!u.available);
    await app.inject({ method: 'PUT', url: '/api/v1/settings/profile', headers: auth(), payload: prof });
    const d = (await get('/api/v1/dashboard')).json();
    expect(d.floors.map((f: { floorKey: string }) => f.floorKey)).toEqual(['ground', '1', '2', '3', '4']);
    const sum = d.floors.reduce((a: number, f: { total: number }) => a + f.total, 0);
    expect(sum).toBe(d.units.total);
    const f = d.floors[0];
    expect(f.rented + f.late + f.free + f.maintenance).toBe(f.total);
  });

  // ---------------- December 2026 list: parking names, bills at the start, documents, old-system modules, reports, look
  const loginAs = async (username: string, role: string) => {
    await post('/api/v1/users', { username, fullName: username, password: `${username}-password-1`, role });
    const r = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username, password: `${username}-password-1` } });
    return { authorization: `Bearer ${r.json().token}` };
  };

  it('parking: the gate sees the tenant name and unit (lookup, pay screen, receipt, lists)', async () => {
    const lk = (await get('/api/v1/parking/lookup?plate=aa-3-c777')).json();   // registered in the parking test above
    expect(lk).toMatchObject({ registered: true, plate: 'AA-3-C777', tenantName: 'Bereket Dechasa', tenantUnits: '204', passValid: true, onParking: null });
    expect((await get('/api/v1/parking/lookup?plate=zz-9-9999')).json()).toMatchObject({ registered: false, plate: 'ZZ-9-9999' });
    const s = (await post('/api/v1/parking', { plate: 'AA-3-C777' })).json();
    expect((await get('/api/v1/parking/lookup?plate=AA-3-C777')).json().onParking.id).toBe(s.id);
    expect((await get(`/api/v1/parking/${s.id}/fee`)).json()).toMatchObject({ plate: 'AA-3-C777', carName: 'Corolla', tenantName: 'Bereket Dechasa', tenantUnits: '204' });
    const open = (await get('/api/v1/parking?status=on_parking')).json();
    expect(open.find((x: { id: number }) => x.id === s.id).tenantUnits).toBe('204');
    expect((await post(`/api/v1/parking/${s.id}/exit`, {})).json()).toMatchObject({ tenantName: 'Bereket Dechasa', tenantUnits: '204', plate: 'AA-3-C777' });
    const t = (await get('/api/v1/tenants?search=Bereket')).json()[0];
    expect(t.plates).toEqual(['AA-3-C777']);
    const vs = (await get(`/api/v1/parking/vehicles?tenantId=${t.id}`)).json();
    expect(vs.map((v: { plate: string; tenantUnits: string }) => [v.plate, v.tenantUnits])).toEqual([['AA-3-C777', '204']]);
  });

  it('bill amounts: set per type when renting starts, quote the next bill, still editable', async () => {
    const f4 = (await get('/api/v1/floors')).json().find((f: { name: string }) => f.name === 'Floor 4');
    const u = (await post('/api/v1/units', { floorId: f4.id, unitNumber: '401', rentGross: 9000 })).json();
    const r = await post('/api/v1/tenants', { accountType: 'new', fullName: 'Selam Bekele', phone: '0911223344', unitId: u.id, rentGross: 9000,
      startDate: '2026-01-01', endDate: '2027-12-31',
      bills: [{ type: 'service', monthly: 500 }, { type: 'electricity', monthly: 1200.5 }, { type: 'other', monthly: 100, note: 'generator' }] });
    expect(r.statusCode).toBe(201);
    expect(r.json().billAmount).toBe(1800.5);
    const { leaseId, tenantId } = r.json();
    const lease = (await get(`/api/v1/tenants/${tenantId}`)).json().leases[0];
    expect(lease.billAmount).toBe(1800.5);
    expect(lease.bills).toEqual([{ type: 'electricity', monthly: 1200.5, note: null }, { type: 'other', monthly: 100, note: 'generator' },
      { type: 'service', monthly: 500, note: null }]);
    const q = (await get(`/api/v1/leases/${leaseId}/bill-quote?type=electricity&months=2`)).json();
    expect(q).toMatchObject({ monthly: 1200.5, from: '2026-01-01', to: '2026-02-28', months: 2, amountDue: 2401, paidThrough: null });
    expect((await post(`/api/v1/leases/${leaseId}/bill-payments`, { billType: 'electricity', periodFrom: q.from, periodTo: q.to, amountPaid: q.amountDue, method: 'cash' })).statusCode).toBe(201);
    expect((await get(`/api/v1/leases/${leaseId}/bill-quote?type=electricity`)).json()).toMatchObject({ from: '2026-03-01', paidThrough: '2026-02-28' });
    expect((await get(`/api/v1/leases/${leaseId}/bill-quote?type=water`)).json()).toMatchObject({ monthly: null, amountDue: null });
    expect((await patch(`/api/v1/leases/${leaseId}`, { bills: [{ type: 'water', monthly: 1 }, { type: 'water', monthly: 2 }] })).statusCode).toBe(400);
    expect((await patch(`/api/v1/leases/${leaseId}`, { bills: [{ type: 'water', monthly: 300 }, { type: 'service', monthly: 500 }] })).json().bill_amount).toBe(800);
    // an older client's single "Bill Amount" still works and becomes one service line
    expect((await patch(`/api/v1/leases/${leaseId}`, { billAmount: 650 })).json().bills).toEqual([{ type: 'service', monthly: 650, note: null }]);
    await patch(`/api/v1/leases/${leaseId}`, { bills: [{ type: 'service', monthly: 500 }, { type: 'electricity', monthly: 1200.5 }] });
  });

  it('documents: uploaded when renting starts, listed, opened with the login, deleted; PDF or photos only', async () => {
    const t = (await get('/api/v1/tenants?search=Selam')).json()[0];
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64');
    const up = await post(`/api/v1/tenants/${t.id}/documents`, { docType: 'contract', fileName: 'contract/401.pdf', dataBase64: pdf,
      leaseId: t.leases[0].leaseId, expiresOn: '2027-12-31' });
    expect(up.statusCode).toBe(201);
    expect(up.json().fileName).toBe('contract_401.pdf');
    expect((await post(`/api/v1/tenants/${t.id}/documents`, { docType: 'id_card', fileName: 'x.exe', dataBase64: Buffer.from('MZ\x90\x00\x03\x00').toString('base64') })).statusCode).toBe(415);
    expect((await post(`/api/v1/tenants/${t.id}/documents`, { docType: 'passport', fileName: 'a.pdf', dataBase64: pdf })).statusCode).toBe(400);
    const list = (await get(`/api/v1/tenants/${t.id}/documents`)).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ docType: 'contract', unitNumber: '401', contentType: 'application/pdf', expired: false });
    expect(JSON.stringify(list)).not.toContain('PDF-1.4');
    const f = await get(`/api/v1/documents/${list[0].id}/file`);
    expect(f.headers['content-type']).toBe('application/pdf');
    expect(f.headers['cache-control']).toBe('private, no-store');
    expect(f.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await get('/api/v1/tenants?search=Selam')).json()[0].documents).toBe(1);
    const gate = { authorization: `Bearer ${(await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'gate1', password: 'gate-password-1' } })).json().token}` };
    expect((await app.inject({ method: 'GET', url: `/api/v1/documents/${list[0].id}/file`, headers: gate })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `/api/v1/tenants/${t.id}/documents`, headers: gate })).statusCode).toBe(403);
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const id2 = (await post(`/api/v1/tenants/${t.id}/documents`, { docType: 'id_card', fileName: 'kebele-id.png', dataBase64: png })).json().id;
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/documents/${id2}`, headers: auth() })).statusCode).toBe(204);
    expect((await get(`/api/v1/tenants/${t.id}/documents`)).json()).toHaveLength(1);
  });

  it('money out: expenses, petty cash, purchases into the item register, government bills, roles', async () => {
    const sup = (await post('/api/v1/suppliers', { name: 'Abebe Hardware', phone: '0911000111' })).json();
    expect((await post('/api/v1/suppliers', { name: 'abebe hardware' })).statusCode).toBe(409);
    expect((await post('/api/v1/petty-cash/topups', { toppedOn: '2026-12-01', amount: 2000, reference: 'CHQ-1' })).statusCode).toBe(201);
    expect((await post('/api/v1/expenses', { spentOn: '2026-12-02', category: 'cleaning', description: 'Detergent', amount: 230, vat: 30, paidFrom: 'petty_cash', reference: 'R-77' })).statusCode).toBe(201);
    expect((await post('/api/v1/expenses', { spentOn: '2026-12-03', category: 'security', description: 'Guard salary', amount: 6000, paidFrom: 'bank' })).statusCode).toBe(201);
    expect((await post('/api/v1/expenses', { spentOn: '2026-12-03', category: 'security', description: 'VAT above amount', amount: 10, vat: 20 })).statusCode).toBe(400);
    const pu = (await post('/api/v1/purchases', { purchasedOn: '2026-12-04', supplierId: sup.id, itemName: 'Fire extinguisher 6kg', category: 'safety',
      quantity: 4, unitPrice: 2500, vat: 1500, paidFrom: 'bank', reference: 'FS-901', addToItems: true, itemCode: 'FE-01' })).json();
    expect(pu.total).toBe(11500);
    expect(pu.itemId).toBeGreaterThan(0);
    expect((await post('/api/v1/purchases', { purchasedOn: '2026-12-05', itemName: 'Bulbs', quantity: 10, unitPrice: 50, paidFrom: 'petty_cash' })).statusCode).toBe(201);
    expect((await get('/api/v1/petty-cash?from=2026-12-01&to=2026-12-31')).json()).toMatchObject({ opening: 0, totalIn: 2000, totalOut: 730, closing: 1270 });
    expect((await get('/api/v1/petty-cash?from=2026-12-03&to=2026-12-31')).json()).toMatchObject({ opening: 1770, closing: 1270 });
    const gb = (await post('/api/v1/govt-bills', { authority: 'electricity', accountNo: 'EEU-55', periodFrom: '2026-11-01', periodTo: '2026-11-30', amount: 15000, dueOn: '2026-12-10' })).json();
    expect((await post(`/api/v1/govt-bills/${gb.id}/pay`, { paidOn: '2026-12-08', method: 'bank_transfer' })).statusCode).toBe(400);
    expect((await post(`/api/v1/govt-bills/${gb.id}/pay`, { paidOn: '2026-12-08', method: 'bank_transfer', reference: 'TT-1' })).statusCode).toBe(200);
    expect((await post(`/api/v1/govt-bills/${gb.id}/pay`, { paidOn: '2026-12-08', method: 'cash' })).statusCode).toBe(409);
    const cash = await loginAs('cash1', 'collector');
    expect((await app.inject({ method: 'POST', url: '/api/v1/expenses', headers: cash,
      payload: { spentOn: '2026-12-03', category: 'fuel', description: 'x', amount: 1 } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/v1/reports/expenses', headers: cash })).statusCode).toBe(403);
    const ex = (await get('/api/v1/expenses?from=2026-12-01&to=2026-12-31')).json();
    const v = await post(`/api/v1/expenses/${ex.find((e: { description: string }) => e.description === 'Guard salary').id}/void`, { reason: 'typed twice' });
    expect(v.json()).toMatchObject({ voided: true });
    await post('/api/v1/expenses', { spentOn: '2026-12-03', category: 'security', description: 'Guard salary', amount: 6000, paidFrom: 'bank' });
  });

  it('charges (meter top-up), items given and returned, maintenance books its cost once', async () => {
    const t = (await get('/api/v1/tenants?search=Selam')).json()[0];
    const leaseId = t.leases[0].leaseId;
    const ch = (await post('/api/v1/charges', { leaseId, chargedOn: '2026-12-05', kind: 'meter_topup', meterNo: 'M-401', kwh: 300, token: '1234-5678', amount: 750 })).json();
    expect((await get('/api/v1/tenants?search=Selam')).json()[0].leases[0].chargesUnpaid).toBe(750);
    expect((await post(`/api/v1/charges/${ch.id}/pay`, { paidOn: '2026-12-06', method: 'telebirr' })).statusCode).toBe(400);
    expect((await post(`/api/v1/charges/${ch.id}/pay`, { paidOn: '2026-12-06', method: 'telebirr', transactionId: 'TBX1' })).statusCode).toBe(200);
    expect((await get('/api/v1/tenants?search=Selam')).json()[0].leases[0].chargesUnpaid).toBe(0);
    const fe = (await get('/api/v1/items?search=FE-01')).json()[0];
    expect(fe).toMatchObject({ name: 'Fire extinguisher 6kg', quantity: 4, available: 4, out: 0, supplier: 'Abebe Hardware' });
    const a = (await post(`/api/v1/items/${fe.id}/assign`, { quantity: 3, tenantId: t.id, assignedOn: '2026-12-06' })).json();
    expect((await post(`/api/v1/items/${fe.id}/assign`, { quantity: 2, staffName: 'Guard Kebede', assignedOn: '2026-12-06' })).statusCode).toBe(409);
    expect((await post(`/api/v1/items/${fe.id}/assign`, { quantity: 1, assignedOn: '2026-12-06' })).statusCode).toBe(400);
    expect((await get('/api/v1/items?search=FE-01')).json()[0]).toMatchObject({ available: 1, out: 3 });
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/items/${fe.id}`, headers: auth() })).statusCode).toBe(409);
    expect((await post(`/api/v1/item-assignments/${a.id}/return`, { returnedOn: '2026-12-01', conditionIn: 'good' })).statusCode).toBe(400);
    expect((await post(`/api/v1/item-assignments/${a.id}/return`, { returnedOn: '2026-12-10', conditionIn: 'good', returnQty: 2, note: 'one lost' })).json().returnQty).toBe(2);
    expect((await get('/api/v1/items?search=FE-01')).json()[0]).toMatchObject({ quantity: 3, available: 3, out: 0 });
    const unit = (await get('/api/v1/units?search=401')).json()[0];
    const gate = { authorization: `Bearer ${(await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'gate1', password: 'gate-password-1' } })).json().token}` };
    const m = await app.inject({ method: 'POST', url: '/api/v1/maintenance', headers: gate, payload: { title: 'Broken socket', unitId: unit.id, priority: 'high', reportedOn: '2026-12-07' } });
    expect(m.statusCode).toBe(201);   // anyone on the staff can report a problem …
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/maintenance/${m.json().id}`, headers: gate, payload: { status: 'done' } })).statusCode).toBe(403);  // … the team fixes it
    const done = (await patch(`/api/v1/maintenance/${m.json().id}`, { status: 'done', cost: 400, doneOn: '2026-12-08', tenantPays: true })).json();
    expect(done.expenseId).toBeGreaterThan(0);
    expect(done.chargeId).toBeGreaterThan(0);
    expect((await patch(`/api/v1/maintenance/${m.json().id}`, { status: 'open' })).statusCode).toBe(409);
    const again = (await patch(`/api/v1/maintenance/${m.json().id}`, { cost: 400 })).json();
    expect(again.expenseId).toBe(done.expenseId);   // the cost is booked once
    const lift = (await post('/api/v1/maintenance', { title: 'Shop door lock', unitId: unit.id, blocksUnit: true })).json();
    expect((await get('/api/v1/units?search=401')).json()[0].status).toBe('under_maintenance');
    await patch(`/api/v1/maintenance/${lift.id}`, { status: 'cancelled' });
    expect((await get('/api/v1/units?search=401')).json()[0].status).not.toBe('under_maintenance');
  });

  it('reports: all 14 run; owners get rent minus the fee; the income statement adds up', async () => {
    const list = (await get('/api/v1/reports')).json();
    expect(list).toHaveLength(14);
    for (const r of list) {
      const res = await get(`/api/v1/reports/${r.key}?from=2026-01-01&to=2026-12-31`);
      expect(res.statusCode, r.key).toBe(200);
      expect(res.json().columns.length, r.key).toBeGreaterThan(1);
      expect(res.json().purpose.length, r.key).toBeGreaterThan(30);
    }
    expect((await get('/api/v1/reports/nope')).statusCode).toBe(404);
    expect((await get('/api/v1/reports/payments?from=2026-12-31&to=2026-12-01')).statusCode).toBe(400);
    const unit = (await get('/api/v1/units?search=401')).json()[0];
    const o = (await post('/api/v1/owners', { fullName: 'Ato Owner', feePercent: 10, tin: '0012345678' })).json();
    expect((await app.inject({ method: 'PUT', url: `/api/v1/owners/${o.id}/units`, headers: auth(), payload: { unitIds: [unit.id] } })).statusCode).toBe(200);
    expect((await get('/api/v1/owners')).json().find((x: { id: number }) => x.id === o.id).units).toEqual([{ id: unit.id, unitNumber: '401' }]);
    const t = (await get('/api/v1/tenants?search=Selam')).json()[0];
    const q = (await get(`/api/v1/leases/${t.leases[0].leaseId}/rent-quote?months=1`)).json();
    expect((await post(`/api/v1/leases/${t.leases[0].leaseId}/rent-payments`, { periodFrom: q.from, periodTo: q.to, amountPaid: q.amountDue, method: 'cash' })).statusCode).toBe(201);
    const by = (await get(`/api/v1/reports/tenants-by-owner?ownerId=${o.id}&from=2026-01-01&to=2099-12-31`)).json();
    expect(by.rows).toEqual([expect.objectContaining({ owner: 'Ato Owner', unit: '401', tenant: 'Selam Bekele', collected: 9000, fee: 900, toOwner: 8100 })]);
    const is = (await get('/api/v1/reports/income-statement?from=2026-12-01&to=2026-12-31')).json();
    const line = (n: string) => is.rows.find((r: { line: string }) => r.line === n)?.amount;
    expect(line('Expenses: cleaning')).toBe(200);              // 230 paid − 30 VAT
    expect(line('Expenses: security')).toBe(6000);             // the voided duplicate is not counted
    expect(line('Government bill: Electricity (EEU)')).toBe(15000);
    expect(line('Purchases (without VAT)')).toBe(10500);       // 10 000 + 500
    expect(line('Prepaid meter top-ups bought for tenants')).toBe(750);
    expect(line('Charges paid back by tenants')).toBe(750);
    expect(line('Total income') - line('Total expenses')).toBeCloseTo(is.rows.at(-1).amount, 2);
    const pay = (await get('/api/v1/reports/payments?from=2026-12-01&to=2026-12-31')).json();
    expect(pay.rows.some((r: { what: string; transactionId: string }) => r.what === 'Charge: meter topup' && r.transactionId === 'TBX1')).toBe(true);
    const ret = (await get('/api/v1/reports/returns?from=2026-12-01&to=2026-12-31')).json();
    expect(ret.rows[0]).toMatchObject({ item: 'Fire extinguisher 6kg', given: 3, returned: 2, missing: 1 });
    const gov = (await get('/api/v1/reports/govt-bills?from=2026-11-01&to=2026-11-30')).json();
    expect(gov.summary.find((s: { label: string }) => s.label === 'Still to pay').value).toBe(0);
  });

  it('look: the admin picks the theme; every screen gets it with the branding', async () => {
    const look = async () => (await app.inject({ method: 'GET', url: '/api/v1/public/branding' })).json().look;
    // the owner's picks are the defaults: dash tags, compact tables
    expect(await look()).toEqual({ theme: 'glass', buttonStyle: 'tonal', tagStyle: 'dash', density: 'compact' });
    const put = (payload: object, headers = auth()) => app.inject({ method: 'PUT', url: '/api/v1/settings/look', headers, payload });
    expect((await put({ theme: 'copper_night', buttonStyle: 'ghost', tagStyle: 'pill', density: 'comfy' })).statusCode).toBe(200);
    expect(await look()).toEqual({ theme: 'copper_night', buttonStyle: 'ghost', tagStyle: 'pill', density: 'comfy' });
    // an older app that sends only theme + buttons keeps the tag style and density
    expect((await put({ theme: 'glass', buttonStyle: 'tonal' })).json()).toMatchObject({ tagStyle: 'pill', density: 'comfy' });
    expect(await look()).toEqual({ theme: 'glass', buttonStyle: 'tonal', tagStyle: 'pill', density: 'comfy' });
    expect((await put({ theme: 'pink', buttonStyle: 'ghost' })).statusCode).toBe(400);
    expect((await put({ theme: 'glass', buttonStyle: 'ghost', tagStyle: 'neon' })).statusCode).toBe(400);
    const cash = { authorization: `Bearer ${(await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'cash1', password: 'cash1-password-1' } })).json().token}` };
    expect((await put({ theme: 'classic', buttonStyle: 'solid' }, cash)).statusCode).toBe(403);
  });

  it('what a unit is shown as in the 3D: empty until somebody says it, then everywhere, only known kinds', async () => {
    type U = { id: string; unitNumber: string; shopType: string | null; equipment: string | null };
    const unit = async (no: string) => ((await get('/api/v1/units')).json() as U[]).find((u) => u.unitNumber === no)!;
    const visitor = async () => {
      const qr = (await post('/api/v1/qr-access', { label: 'Shop kinds' })).json();
      const h = { authorization: `Bearer ${(await app.inject({ method: 'POST', url: '/api/v1/auth/qr', payload: { token: qr.token } })).json().token}` };
      return ((await app.inject({ method: 'GET', url: '/api/v1/visitor/overview', headers: h })).json().units as { unitNumber: string; shopType: string | null }[]).find((u) => u.unitNumber === '204')!.shopType;
    };
    const inStatus = async () => (await get('/api/v1/buildings/destabet/unit-status')).json().units['204'].shopType;
    const u = await unit('204');
    expect([u.shopType, await inStatus(), await visitor()]).toEqual([null, null, null]);   // the 3D shows an example, and says so
    expect((await patch(`/api/v1/units/${u.id}`, { shopType: 'barber' })).statusCode).toBe(200);
    expect([(await unit('204')).shopType, await inStatus(), await visitor()]).toEqual(['barber', 'barber', 'barber']);
    expect((await patch(`/api/v1/units/${u.id}`, { equipment: 'Two mirrors' })).statusCode).toBe(200);
    expect(await unit('204')).toMatchObject({ shopType: 'barber', equipment: 'Two mirrors' });   // another change leaves it alone
    expect((await patch(`/api/v1/units/${u.id}`, { shopType: 'casino' })).statusCode).toBe(400);
    expect((await patch(`/api/v1/units/${u.id}`, { shopType: null })).statusCode).toBe(200);
    expect((await unit('204')).shopType).toBeNull();
    const floor = ((await get('/api/v1/floors')).json() as { id: string; name: string }[]).find((f) => f.name === 'Ground Floor')!;
    const made = await post('/api/v1/units', { floorId: floor.id, unitNumber: 'G77', rentGross: 5000, shopType: 'bank' });
    expect(made.statusCode, made.body).toBe(201);
    expect((await unit('G77')).shopType).toBe('bank');
    for (const kind of ['clothing', 'store']) {   // migration 009: men's and women's clothing together, and a store room
      expect((await patch(`/api/v1/units/${u.id}`, { shopType: kind })).statusCode).toBe(200);
      expect([(await unit('204')).shopType, await inStatus()]).toEqual([kind, kind]);
    }
    expect((await patch(`/api/v1/units/${u.id}`, { shopType: null })).statusCode).toBe(200);
    const gate = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'gate1', password: 'gate-password-1' } });
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/units/${u.id}`, headers: { authorization: `Bearer ${gate.json().token}` }, payload: { shopType: 'bank' } })).statusCode).toBe(403);
  });

  it('an underground floor: listed below the ground floor, its units like any other; a floor without units of its own', async () => {
    const floor = await post('/api/v1/floors', { floorKey: 'b1', name: 'Underground', sortOrder: -1 });
    expect(floor.statusCode, floor.body).toBe(201);
    const made = await post('/api/v1/units', { floorId: floor.json().id, unitNumber: 'U01', sizeM2: 24, rentGross: 0 });
    expect(made.statusCode, made.body).toBe(201);
    const list = (await get('/api/v1/floors')).json() as { floorKey: string; totalUnits: number }[];
    expect(list[0]).toMatchObject({ floorKey: 'b1', totalUnits: 1 });
    expect(list[1].floorKey).toBe('ground');
    const layout = (await get('/api/v1/buildings/destabet/layout')).json() as { floors: { floorKey: string; units: string[] }[] };
    expect(layout.floors[0]).toMatchObject({ floorKey: 'b1', units: ['U01'] });
    // units joined into a bigger shop go; the floor stays, empty (the upper floor of the big shops)
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/units/${made.json().id}`, headers: auth() })).statusCode).toBe(204);
    expect(((await get('/api/v1/buildings/destabet/layout')).json() as typeof layout).floors[0]).toMatchObject({ floorKey: 'b1', units: [] });
  });

  it('calendar endpoint', async () => {
    const r = (await app.inject({ method: 'GET', url: '/api/v1/calendar/convert?ey=2019&em=4&ed=7' })).json();
    expect(r.gregorian).toBe('2026-12-16');
  });
});
