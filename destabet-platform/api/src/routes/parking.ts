import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { allow, ROLES } from '../auth.js';
import { audit, type Db, withTx } from '../db.js';
import { HttpError } from '../errors.js';

export interface Tariff { freeMinutes: number; firstHour: number | null; perExtraHour: number | null; dailyMax: number | null; customerFree: boolean }

/** Visitor (non-customer) fee: free minutes, then first hour + each started extra hour, capped per started day. null = tariff not set. */
export function parkingFee(minutes: number, kind: 'customer' | 'visitor', t: Tariff | null, customerHasPass: boolean): number | null {
  if (kind === 'customer' && customerHasPass && (t?.customerFree ?? true)) return 0;
  if (!t || t.firstHour === null) return null;
  if (minutes <= t.freeMinutes) return 0;
  const hours = Math.max(1, Math.ceil(minutes / 60));
  let fee = t.firstHour + Math.max(0, hours - 1) * (t.perExtraHour ?? 0);
  if (t.dailyMax !== null) fee = Math.min(fee, t.dailyMax * Math.max(1, Math.ceil(minutes / 1440)));
  return Math.round(fee * 100) / 100;
}

const TARIFF_SQL = `SELECT free_minutes AS "freeMinutes", first_hour AS "firstHour", per_extra_hour AS "perExtraHour", daily_max AS "dailyMax",
  customer_free AS "customerFree", capacity, customer_spaces AS "customerSpaces", telebirr_merchant AS "telebirrMerchant"
  FROM parking_tariff WHERE company_id = $1`;
/** The tenant's rented units, e.g. "G05, 104" (shown at the gate next to the name). */
const TENANT_UNITS_SQL = (alias: string) => `(SELECT string_agg(u.unit_number, ', ' ORDER BY u.unit_number) FROM lease l JOIN unit u ON u.id = l.unit_id
   WHERE l.tenant_id = ${alias}.id AND l.status = 'active')`;
const METHODS = ['cash', 'bank_transfer', 'cheque', 'telebirr', 'cbe_birr', 'other_mobile_money', 'card', 'other'] as const;

/** A registered customer vehicle (tenant's car) with a pass valid today, by plate. */
async function customerVehicle(db: Db, companyId: string, plate: string) {
  const { rows } = await db.query(
    `SELECT v.id, v.tenant_id AS "tenantId", (v.pass_until IS NULL OR v.pass_until >= CURRENT_DATE) AS "passValid",
            v.plate, v.car_name AS "carName", v.color, v.pass_until AS "passUntil", t.full_name AS "tenantName", ${TENANT_UNITS_SQL('t')} AS "tenantUnits"
       FROM vehicle v JOIN tenant t ON t.id = v.tenant_id
      WHERE t.company_id = $1 AND t.deleted_at IS NULL AND v.deleted_at IS NULL AND upper(v.plate) = upper($2)
      ORDER BY "passValid" DESC LIMIT 1`, [companyId, plate]);
  return rows[0] ?? null;
}

/** An open session with the tenant's name and units ($1 = session id, $2 = company id). */
const OPEN_SESSION_SQL = `
  SELECT p.kind, p.plate, p.car_name AS "carName", p.time_in AS "timeIn", extract(epoch FROM (now() - p.time_in)) / 60 AS minutes,
         t.full_name AS "tenantName", ${TENANT_UNITS_SQL('t')} AS "tenantUnits"
    FROM parking_session p LEFT JOIN tenant t ON t.id = p.tenant_id
   WHERE p.id = $1 AND p.company_id = $2 AND p.status = 'on_parking'`;

export function parkingRoutes(app: FastifyInstance, db: Db) {
  app.get('/api/v1/parking/tariff', { preHandler: allow(ROLES.read) }, async (req) =>
    (await db.query(TARIFF_SQL, [req.user.companyId])).rows[0] ??
      { freeMinutes: 0, firstHour: null, perExtraHour: null, dailyMax: null, customerFree: true, capacity: null, customerSpaces: null, telebirrMerchant: null });

  // Admin sets the rules for non-customers (visitors) and customers (tenants)
  app.put('/api/v1/parking/tariff', { preHandler: allow(ROLES.admin) }, async (req) => {
    const money = z.number().min(0).max(100000).nullable();
    const b = z.object({
      freeMinutes: z.number().int().min(0).max(1440), firstHour: money, perExtraHour: money, dailyMax: money,
      customerFree: z.boolean(), capacity: z.number().int().min(0).max(100000).nullable(), customerSpaces: z.number().int().min(0).max(100000).nullable(),
      telebirrMerchant: z.string().trim().regex(/^[0-9A-Za-z -]{3,40}$/).nullable(),
    }).parse(req.body);
    await db.query(
      `INSERT INTO parking_tariff (company_id, free_minutes, first_hour, per_extra_hour, daily_max, customer_free, capacity, customer_spaces, telebirr_merchant)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (company_id) DO UPDATE SET free_minutes=$2, first_hour=$3, per_extra_hour=$4, daily_max=$5, customer_free=$6,
         capacity=$7, customer_spaces=$8, telebirr_merchant=$9, updated_at=now()`,
      [req.user.companyId, b.freeMinutes, b.firstHour, b.perExtraHour, b.dailyMax, b.customerFree, b.capacity, b.customerSpaces, b.telebirrMerchant]);
    await audit(db, req.user.sub, 'parking_tariff', req.user.companyId, 'update', undefined, b);
    return { ok: true };
  });

  // Customer vehicles (tenants' cars with a parking pass)
  app.get('/api/v1/parking/vehicles', { preHandler: allow(ROLES.parking) }, async (req) => {
    const q = z.object({ tenantId: z.coerce.number().int().optional() }).parse(req.query);
    const { rows } = await db.query(
      `SELECT v.id, v.plate, v.car_name AS "carName", v.color, v.pass_until AS "passUntil", t.id AS "tenantId", t.full_name AS "tenantName",
              ${TENANT_UNITS_SQL('t')} AS "tenantUnits", (v.pass_until IS NULL OR v.pass_until >= CURRENT_DATE) AS "passValid"
         FROM vehicle v JOIN tenant t ON t.id = v.tenant_id
        WHERE t.company_id = $1 AND v.deleted_at IS NULL AND t.deleted_at IS NULL AND ($2::bigint IS NULL OR t.id = $2)
        ORDER BY t.full_name, v.plate`, [req.user.companyId, q.tenantId ?? null]);
    return rows;
  });

  // Gate: who owns this plate? Answered while the attendant types, before "Car in".
  app.get('/api/v1/parking/lookup', { preHandler: allow(ROLES.parking) }, async (req) => {
    const q = z.object({ plate: z.string().trim().min(2).max(20) }).parse(req.query);
    const cv = await customerVehicle(db, req.user.companyId, q.plate);
    const open = (await db.query(
      `SELECT id, time_in AS "timeIn" FROM parking_session WHERE company_id = $1 AND upper(plate) = upper($2) AND status = 'on_parking'`,
      [req.user.companyId, q.plate])).rows[0] ?? null;
    if (!cv) return { registered: false, plate: q.plate.toUpperCase(), onParking: open };
    const { id: _id, ...v } = cv;
    return { registered: true, ...v, onParking: open };
  });

  app.post('/api/v1/parking/vehicles', { preHandler: allow(ROLES.property) }, async (req, reply) => {
    const b = z.object({
      tenantId: z.number().int(), plate: z.string().trim().min(2).max(20).transform((x) => x.toUpperCase()),
      carName: z.string().trim().max(60).nullable().optional(), color: z.string().trim().max(30).nullable().optional(),
      passUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    }).parse(req.body);
    const t = await db.query('SELECT 1 FROM tenant WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [b.tenantId, req.user.companyId]);
    if (!t.rowCount) throw new HttpError(404, 'not_found', 'Tenant not found');
    const dup = await customerVehicle(db, req.user.companyId, b.plate);
    if (dup) throw new HttpError(409, 'duplicate_plate', `Plate ${b.plate} is already registered`);
    // One car per tenant unit is registered with a pass; any further car pays the visitor (non-tenant) tariff.
    const cnt = await db.query('SELECT count(*)::int AS n FROM vehicle WHERE tenant_id = $1 AND deleted_at IS NULL', [b.tenantId]);
    const extra = (cnt.rows[0]?.n ?? 0) >= 1;
    const passUntil = extra ? '2000-01-01' : (b.passUntil ?? null);
    const { rows } = await db.query(
      `INSERT INTO vehicle (tenant_id, plate, car_name, color, pass_until) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [b.tenantId, b.plate, b.carName ?? null, b.color ?? null, passUntil]);
    await audit(db, req.user.sub, 'vehicle', rows[0].id, 'create', undefined, { ...b, extra });
    return reply.status(201).send({ ...rows[0], extra });
  });

  app.delete('/api/v1/parking/vehicles/:id', { preHandler: allow(ROLES.property) }, async (req, reply) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const { rowCount } = await db.query(
      `UPDATE vehicle v SET deleted_at = now() FROM tenant t WHERE v.id = $1 AND t.id = v.tenant_id AND t.company_id = $2 AND v.deleted_at IS NULL`,
      [id, req.user.companyId]);
    if (!rowCount) throw new HttpError(404, 'not_found', 'Vehicle not found');
    await audit(db, req.user.sub, 'vehicle', id, 'delete', undefined, undefined);
    return reply.status(204).send();
  });

  app.get('/api/v1/parking', { preHandler: allow(ROLES.read) }, async (req) => {
    const q = z.object({ status: z.enum(['on_parking', 'exited', 'cancelled']).optional() }).parse(req.query);
    const { rows } = await db.query(
      `SELECT p.id, p.plate, p.car_name AS "carName", p.space_id AS "spaceId", p.time_in AS "timeIn", p.time_out AS "timeOut",
              p.status, p.fee, p.kind, p.fee_computed AS "feeComputed", p.payment_method AS "paymentMethod", p.payment_ref AS "paymentRef",
              t.id AS "tenantId", t.full_name AS "tenantName", ${TENANT_UNITS_SQL('t')} AS "tenantUnits"
         FROM parking_session p LEFT JOIN tenant t ON t.id = p.tenant_id
        WHERE p.company_id = $1 AND ($2::text IS NULL OR p.status = $2) ORDER BY p.time_in DESC LIMIT 500`,
      [req.user.companyId, q.status ?? null]);
    return rows;
  });

  // Add Parking: Tenant, Car Plate, Car Name, Time In (date+time), Parking Space ID, Status = On Parking
  app.post('/api/v1/parking', { preHandler: allow(ROLES.parking) }, async (req, reply) => {
    const b = z.object({
      tenantId: z.number().int().nullable().optional(),
      plate: z.string().trim().min(2).max(20).transform((s) => s.toUpperCase()),
      carName: z.string().trim().max(60).nullable().optional(),
      spaceId: z.string().trim().max(20).nullable().optional(),
      timeIn: z.string().datetime({ offset: true }).optional(),
    }).parse(req.body);
    // Customer = a tenant's registered car (or a tenant picked by staff); everyone else is a visitor.
    const cv = await customerVehicle(db, req.user.companyId, b.plate);
    const tenantId = b.tenantId ?? cv?.tenantId ?? null;
    const kind = tenantId ? 'customer' : 'visitor';
    const out = await withTx(db, async (tx) => {
      const { rows } = await tx.query(
        `INSERT INTO parking_session (company_id, tenant_id, plate, car_name, space_id, time_in, created_by, kind)
         VALUES ($1,$2,$3,$4,$5,COALESCE($6::timestamptz, now()),$7,$8) RETURNING id, status, kind, time_in AS "timeIn", car_name AS "carName"`,
        [req.user.companyId, tenantId, b.plate, b.carName ?? cv?.carName ?? null, b.spaceId ?? null, b.timeIn ?? null, req.user.sub, kind]);
      await audit(tx, req.user.sub, 'parking_session', rows[0].id, 'create', undefined, b);
      return { ...rows[0], tenantName: cv && cv.tenantId === tenantId ? cv.tenantName : null, tenantUnits: cv && cv.tenantId === tenantId ? cv.tenantUnits : null };
    });
    return reply.status(201).send(out);
  });

  // What the exit would cost now (shown in the Exit dialog before confirming)
  app.get('/api/v1/parking/:id/fee', { preHandler: allow(ROLES.parking) }, async (req) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const s = (await db.query(OPEN_SESSION_SQL, [id, req.user.companyId])).rows[0];
    if (!s) throw new HttpError(409, 'not_on_parking', 'Session not found or already closed');
    const tariff = (await db.query(TARIFF_SQL, [req.user.companyId])).rows[0] ?? null;
    const pass = s.kind === 'customer' ? ((await customerVehicle(db, req.user.companyId, s.plate))?.passValid ?? false) : false;
    return { kind: s.kind, plate: s.plate, carName: s.carName, timeIn: s.timeIn, tenantName: s.tenantName, tenantUnits: s.tenantUnits, minutes: Math.round(Number(s.minutes)), customerPass: pass, feeComputed: parkingFee(Number(s.minutes), s.kind, tariff, pass),
             telebirrMerchant: tariff?.telebirrMerchant ?? null };
  });

  app.post('/api/v1/parking/:id/exit', { preHandler: allow(ROLES.parking) }, async (req) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    // fee: omit to charge the tariff fee; give a number to override (e.g. a waiver). Visitors may pay by telebirr (paymentRef = its transaction id).
    const b = z.object({
      fee: z.number().min(0).nullable().optional(),
      paymentMethod: z.enum(METHODS).nullable().optional(),
      paymentRef: z.string().trim().max(60).nullable().optional(),
    }).parse(req.body ?? {});
    const s = (await db.query(OPEN_SESSION_SQL, [id, req.user.companyId])).rows[0];
    if (!s) throw new HttpError(409, 'not_on_parking', 'Session not found or already closed');
    const tariff = (await db.query(TARIFF_SQL, [req.user.companyId])).rows[0] ?? null;
    const pass = s.kind === 'customer' ? ((await customerVehicle(db, req.user.companyId, s.plate))?.passValid ?? false) : false;
    const computed = parkingFee(Number(s.minutes), s.kind, tariff, pass);
    const fee = b.fee !== undefined ? b.fee : computed;
    return withTx(db, async (tx) => {
      const { rows } = await tx.query(
        `UPDATE parking_session SET status = 'exited', time_out = now(), fee = $3, fee_computed = $4, payment_method = $5, payment_ref = $6
          WHERE id = $1 AND company_id = $2 AND status = 'on_parking'
          RETURNING id, status, kind, time_in AS "timeIn", time_out AS "timeOut", fee, fee_computed AS "feeComputed",
                    payment_method AS "paymentMethod", payment_ref AS "paymentRef"`,
        [id, req.user.companyId, fee ?? null, computed, b.paymentMethod ?? null, b.paymentRef ?? null]);
      if (!rows[0]) throw new HttpError(409, 'not_on_parking', 'Session not found or already closed');
      await audit(tx, req.user.sub, 'parking_session', id, 'exit', undefined, rows[0]);
      // plate, car and the tenant's name + units go on the receipt
      return { ...rows[0], plate: s.plate, carName: s.carName, tenantName: s.tenantName, tenantUnits: s.tenantUnits };
    });
  });
}
