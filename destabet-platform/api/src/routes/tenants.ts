import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { allow, ROLES } from '../auth.js';
import { audit, type Db, type Tx, withTx } from '../db.js';
import { HttpError } from '../errors.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD (Gregorian)');
const phone = z.string().transform((s) => s.replace(/[\s-]/g, '')).pipe(z.string().regex(/^(\+2519|\+2517|09|07)\d{8}$/, 'Ethiopian phone: 09XXXXXXXX, 07XXXXXXXX or +2519XXXXXXXX'));

/** Active-lease rows with the three "remaining days" values shown in the tenant table (negative = passed). */
export const LEASE_VIEW_SQL = `
  SELECT l.id AS "leaseId", l.tenant_id AS "tenantId", u.id AS "unitId", u.unit_number AS "unitNumber", u.size_m2 AS "unitSize",
         f.name AS "floorName", f.floor_key AS "floorKey", l.rent_gross AS "rent", l.bill_amount AS "billAmount",
         l.start_date AS "startDate", l.end_date AS "endDate", l.assignment_type AS "assignmentType",
         l.rent_paid_through AS "rentPaidThrough", l.bill_paid_through AS "billPaidThrough",
         (COALESCE(l.rent_paid_through, l.start_date - 1) - CURRENT_DATE) AS "rentDays",
         (l.bill_paid_through - CURRENT_DATE) AS "billDays",
         (l.end_date - CURRENT_DATE) AS "contractDays",
         (SELECT COALESCE(json_agg(json_build_object('type', b.bill_type, 'monthly', b.monthly, 'note', b.note) ORDER BY b.bill_type), '[]'::json)
            FROM lease_bill_amount b WHERE b.lease_id = l.id) AS "bills",
         (SELECT COALESCE(sum(c.amount), 0) FROM tenant_charge c WHERE c.lease_id = l.id AND c.voided_at IS NULL AND c.paid_on IS NULL) AS "chargesUnpaid"
    FROM lease_balance l JOIN unit u ON u.id = l.unit_id JOIN floor f ON f.id = u.floor_id
   WHERE l.status = 'active'`;

export const BILL_TYPES = ['service', 'water', 'electricity', 'other'] as const;
export const billLines = z.array(z.object({
  type: z.enum(BILL_TYPES), monthly: z.number().min(0).max(10_000_000), note: z.string().trim().max(120).nullable().optional(),
})).max(4).refine((a) => new Set(a.map((x) => x.type)).size === a.length, 'Each bill type only once');
export type BillLine = z.infer<typeof billLines>[number];

/** Replace a lease's monthly bill lines; lease.bill_amount becomes their total (NULL when there are none = "Please Fill"). */
export async function saveBills(tx: Tx, leaseId: number, bills: BillLine[]) {
  await tx.query('DELETE FROM lease_bill_amount WHERE lease_id = $1', [leaseId]);
  for (const b of bills) {
    await tx.query('INSERT INTO lease_bill_amount (lease_id, bill_type, monthly, note) VALUES ($1,$2,$3,$4)', [leaseId, b.type, b.monthly, b.note ?? null]);
  }
  const total = bills.length ? Math.round(bills.reduce((a, b) => a + b.monthly, 0) * 100) / 100 : null;
  await tx.query('UPDATE lease SET bill_amount = $2 WHERE id = $1', [leaseId, total]);
  return total;
}

/** Rent payments made after period start + grace days, per tenant, in the last 12 months ($1 = company id). */
export const LATE_PAYMENTS_SQL = `
  SELECT l.tenant_id AS "tenantId", count(*)::int AS "late12m"
    FROM rent_payment rp JOIN lease l ON l.id = rp.lease_id JOIN tenant t ON t.id = l.tenant_id
    LEFT JOIN penalty_rule pr ON pr.company_id = t.company_id
   WHERE t.company_id = $1 AND rp.voided_at IS NULL AND rp.created_at > now() - interval '12 months'
     AND (rp.created_at AT TIME ZONE 'Africa/Addis_Ababa')::date > rp.period_from + COALESCE(pr.grace_days, 0)
   GROUP BY l.tenant_id`;

/** Late payers are flagged: "overdue" = rent unpaid now; "repeat_late" = paid late this many times in 12 months. */
export const REPEAT_LATE_THRESHOLD = 2;
export type LateFlag = 'overdue' | 'repeat_late' | null;
export function lateInfo(leases: { rentDays: number | null }[], late12m: number): { lateFlag: LateFlag; overdueDays: number; latePayments12m: number } {
  const overdueDays = Math.max(0, ...leases.map((l) => (l.rentDays !== null && l.rentDays < 0 ? -l.rentDays : 0)));
  const lateFlag: LateFlag = overdueDays > 0 ? 'overdue' : late12m >= REPEAT_LATE_THRESHOLD ? 'repeat_late' : null;
  return { lateFlag, overdueDays, latePayments12m: late12m };
}

export function tenantRoutes(app: FastifyInstance, db: Db) {
  // Tenant list with filters: All Tenants / Rent Remaining / Rent Passed / Bill Remaining / Bill Passed
  app.get('/api/v1/tenants', { preHandler: allow(ROLES.read) }, async (req) => {
    const q = z.object({
      filter: z.enum(['all', 'rent_remaining', 'rent_passed', 'bill_remaining', 'bill_passed', 'late']).default('all'),
      search: z.string().optional(),
    }).parse(req.query);
    const { rows: tenants } = await db.query(
      `SELECT t.id, t.full_name AS "fullName", t.phone, t.email, t.national_id AS "nationalId", t.tin, t.status, t.notes,
              (SELECT count(*)::int FROM document d WHERE d.tenant_id = t.id AND d.deleted_at IS NULL) AS "documents",
              (SELECT COALESCE(array_agg(v.plate ORDER BY v.plate), '{}') FROM vehicle v WHERE v.tenant_id = t.id AND v.deleted_at IS NULL) AS "plates"
         FROM tenant t WHERE t.company_id = $1 AND t.deleted_at IS NULL
          AND ($2::text IS NULL OR t.full_name ILIKE '%'||$2||'%' OR t.phone LIKE '%'||$2||'%')
        ORDER BY t.full_name`, [req.user.companyId, q.search ?? null]);
    const { rows: leases } = await db.query(`${LEASE_VIEW_SQL} AND l.tenant_id = ANY($1::bigint[]) ORDER BY u.unit_number`, [tenants.map((t) => t.id)]);
    const byTenant = new Map<number, typeof leases>();
    for (const l of leases) byTenant.set(l.tenantId, [...(byTenant.get(l.tenantId) ?? []), l]);
    const late = new Map<number, number>((await db.query(LATE_PAYMENTS_SQL, [req.user.companyId])).rows.map((r) => [r.tenantId, r.late12m]));
    const keep = (ls: typeof leases, flag: LateFlag) => {
      switch (q.filter) {
        case 'rent_remaining': return ls.some((l) => l.rentDays >= 0);
        case 'rent_passed': return ls.some((l) => l.rentDays < 0);
        case 'bill_remaining': return ls.some((l) => l.billDays !== null && l.billDays >= 0);
        case 'bill_passed': return ls.some((l) => l.billDays !== null && l.billDays < 0);
        case 'late': return flag !== null;
        default: return true;
      }
    };
    return tenants.map((t) => {
      const ls = byTenant.get(t.id) ?? [];
      return { ...t, leases: ls, numberOfUnits: ls.length, ...lateInfo(ls, late.get(t.id) ?? 0) };
    }).filter((t) => keep(t.leases, t.lateFlag));
  });

  app.get('/api/v1/tenants/:id', { preHandler: allow(ROLES.read) }, async (req) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const { rows } = await db.query(
      `SELECT t.id, t.full_name AS "fullName", t.phone, t.email, t.national_id AS "nationalId", t.tin, t.status, t.notes,
              (SELECT count(*)::int FROM document d WHERE d.tenant_id = t.id AND d.deleted_at IS NULL) AS "documents",
              (SELECT COALESCE(array_agg(v.plate ORDER BY v.plate), '{}') FROM vehicle v WHERE v.tenant_id = t.id AND v.deleted_at IS NULL) AS "plates"
         FROM tenant t WHERE t.id = $1 AND t.company_id = $2 AND t.deleted_at IS NULL`, [id, req.user.companyId]);
    if (!rows[0]) throw new HttpError(404, 'not_found', 'Tenant not found');
    const leases = (await db.query(`${LEASE_VIEW_SQL} AND l.tenant_id = $1 ORDER BY u.unit_number`, [id])).rows;
    const late = (await db.query(`SELECT * FROM (${LATE_PAYMENTS_SQL}) x WHERE "tenantId" = $2`, [req.user.companyId, id])).rows[0]?.late12m ?? 0;
    return { ...rows[0], leases, ...lateInfo(leases, late) };
  });

  const leaseFields = {
    unitId: z.string().uuid(), rentGross: z.number().min(0), startDate: isoDate, endDate: isoDate,
    billAmount: z.number().min(0).nullable().optional(),   // older clients: one monthly total (kept as a "service" line)
    bills: billLines.optional(),                             // set at the start: monthly amount per bill type
  };

  // Add Tenant — New (account type New) or Existing (tenantId given)
  app.post('/api/v1/tenants', { preHandler: allow(ROLES.property) }, async (req, reply) => {
    const b = z.union([
      z.object({ accountType: z.literal('existing'), tenantId: z.number().int(), ...leaseFields }),
      z.object({
        accountType: z.literal('new'), fullName: z.string().trim().min(1), phone, email: z.string().email().nullable().optional(),
        nationalId: z.string().nullable().optional(), tin: z.string().regex(/^\d{10}$/, 'TIN must be 10 digits').nullable().optional(),
        status: z.enum(['active', 'inactive']).default('active'), ...leaseFields,
      }),
    ]).parse(req.body);
    if (b.endDate < b.startDate) throw new HttpError(400, 'validation', 'End date is before start date');
    const out = await withTx(db, async (tx) => {
      let tenantId: number;
      if (b.accountType === 'new') {
        const { rows } = await tx.query(
          `INSERT INTO tenant (company_id, full_name, phone, email, national_id, tin, status) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
          [req.user.companyId, b.fullName, b.phone, b.email ?? null, b.nationalId ?? null, b.tin ?? null, b.status]);
        tenantId = rows[0].id;
        await audit(tx, req.user.sub, 'tenant', tenantId, 'create', undefined, b);
      } else {
        const t = await tx.query('SELECT id FROM tenant WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [b.tenantId, req.user.companyId]);
        if (!t.rowCount) throw new HttpError(404, 'not_found', 'Existing tenant not found');
        tenantId = b.tenantId;
      }
      const unit = await tx.query(
        `SELECT u.id, u.under_maintenance FROM unit u JOIN building bd ON bd.id = u.building_id
          WHERE u.id = $1 AND bd.company_id = $2 AND u.deleted_at IS NULL`, [b.unitId, req.user.companyId]);
      if (!unit.rows[0]) throw new HttpError(404, 'not_found', 'Unit not found');
      if (unit.rows[0].under_maintenance) throw new HttpError(409, 'unit_under_maintenance', 'Unit is under maintenance');
      const { rows } = await tx.query(
        `INSERT INTO lease (tenant_id, unit_id, start_date, end_date, rent_gross) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [tenantId, b.unitId, b.startDate, b.endDate, b.rentGross]);
      const bills = b.bills ?? (b.billAmount != null ? [{ type: 'service' as const, monthly: b.billAmount }] : []);
      const billTotal = await saveBills(tx, rows[0].id, bills);
      await audit(tx, req.user.sub, 'lease', rows[0].id, 'create', undefined, { tenantId, ...b });
      return { tenantId, leaseId: rows[0].id, billAmount: billTotal };
    });
    return reply.status(201).send(out);
  });

  // Account modal: Status + (document upload handled by /documents) + reset-password-SMS flag
  app.patch('/api/v1/tenants/:id', { preHandler: allow(ROLES.property) }, async (req) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const b = z.object({
      fullName: z.string().trim().min(1).optional(), phone: phone.optional(), email: z.string().email().nullable().optional(),
      nationalId: z.string().nullable().optional(), tin: z.string().regex(/^\d{10}$/).nullable().optional(),
      status: z.enum(['active', 'inactive']).optional(), notes: z.string().nullable().optional(),
      resetPasswordAndSendSms: z.boolean().optional(),
    }).parse(req.body);
    return withTx(db, async (tx) => {
      const before = (await tx.query('SELECT * FROM tenant WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, req.user.companyId])).rows[0];
      if (!before) throw new HttpError(404, 'not_found', 'Tenant not found');
      const { rows } = await tx.query(
        `UPDATE tenant SET full_name = COALESCE($2, full_name), phone = COALESCE($3, phone), email = COALESCE($4, email),
            national_id = COALESCE($5, national_id), tin = COALESCE($6, tin), status = COALESCE($7, status), notes = COALESCE($8, notes)
          WHERE id = $1 RETURNING id, full_name AS "fullName", phone, email, status`,
        [id, b.fullName ?? null, b.phone ?? null, b.email ?? null, b.nationalId ?? null, b.tin ?? null, b.status ?? null, b.notes ?? null]);
      await audit(tx, req.user.sub, 'tenant', id, 'update', before, rows[0]);
      // SMS gateway is not integrated yet: record the request so it is visible and testable.
      if (b.resetPasswordAndSendSms) await audit(tx, req.user.sub, 'tenant', id, 'sms_reset_requested', undefined, { phone: rows[0].phone });
      return { ...rows[0], smsQueued: !!b.resetPasswordAndSendSms };
    });
  });

  app.delete('/api/v1/tenants/:id', { preHandler: allow(ROLES.property) }, async (req, reply) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    await withTx(db, async (tx) => {
      const busy = await tx.query(`SELECT 1 FROM lease WHERE tenant_id = $1 AND status IN ('active','draft')`, [id]);
      if (busy.rowCount) throw new HttpError(409, 'has_active_lease', 'End the tenant\'s leases before deleting.');
      const { rowCount } = await tx.query('UPDATE tenant SET deleted_at = now() WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, req.user.companyId]);
      if (!rowCount) throw new HttpError(404, 'not_found', 'Tenant not found');
      await audit(tx, req.user.sub, 'tenant', id, 'soft_delete', undefined, undefined);
    });
    return reply.status(204).send();
  });

  // Lease changes: bill amount ("Please Fill"), end / terminate, renew
  app.patch('/api/v1/leases/:id', { preHandler: allow(ROLES.property) }, async (req) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const b = z.object({
      billAmount: z.number().min(0).nullable().optional(),   // one monthly total (older clients)
      bills: billLines.optional(),                             // monthly amount per bill type
      action: z.enum(['terminate', 'expire']).optional(),
    }).parse(req.body);
    return withTx(db, async (tx) => {
      const before = (await tx.query(
        `SELECT l.* FROM lease l JOIN tenant t ON t.id = l.tenant_id WHERE l.id = $1 AND t.company_id = $2 FOR UPDATE OF l`,
        [id, req.user.companyId])).rows[0];
      if (!before) throw new HttpError(404, 'not_found', 'Lease not found');
      const status = b.action === 'terminate' ? 'terminated' : b.action === 'expire' ? 'expired' : before.status;
      if (b.bills) await saveBills(tx, id, b.bills);
      else if ('billAmount' in b) await saveBills(tx, id, b.billAmount == null ? [] : [{ type: 'service', monthly: b.billAmount }]);
      const { rows } = await tx.query(`UPDATE lease SET status = $2 WHERE id = $1 RETURNING *`, [id, status]);
      const bills = (await tx.query(`SELECT bill_type AS type, monthly, note FROM lease_bill_amount WHERE lease_id = $1 ORDER BY bill_type`, [id])).rows;
      await audit(tx, req.user.sub, 'lease', id, 'update', before, { ...rows[0], bills });
      return { ...rows[0], bills };
    });
  });

  app.post('/api/v1/leases/:id/renew', { preHandler: allow(ROLES.property) }, async (req, reply) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const b = z.object({ endDate: isoDate, rentGross: z.number().min(0).optional() }).parse(req.body);
    const out = await withTx(db, async (tx) => {
      const old = (await tx.query(`SELECT * FROM lease WHERE id = $1 AND status = 'active' FOR UPDATE`, [id])).rows[0];
      if (!old) throw new HttpError(404, 'not_found', 'Active lease not found');
      if (b.endDate <= old.end_date) throw new HttpError(400, 'validation', 'New end date must be after the current end date');
      await tx.query(`UPDATE lease SET status = 'renewed' WHERE id = $1`, [id]);
      const { rows } = await tx.query(
        `INSERT INTO lease (tenant_id, unit_id, assignment_type, start_date, end_date, rent_gross, bill_amount)
         VALUES ($1,$2,$3,($4::date + 1),$5,$6,$7) RETURNING id, start_date AS "startDate", end_date AS "endDate"`,
        [old.tenant_id, old.unit_id, old.assignment_type, old.end_date, b.endDate, b.rentGross ?? old.rent_gross, old.bill_amount]);
      await tx.query(`INSERT INTO lease_bill_amount (lease_id, bill_type, monthly, note) SELECT $2, bill_type, monthly, note FROM lease_bill_amount WHERE lease_id = $1`,
        [id, rows[0].id]);
      // payments that already cover days after the old end date move to the new lease, so "paid through" carries forward
      await tx.query(`UPDATE rent_payment SET lease_id = $2 WHERE lease_id = $1 AND period_to > $3`, [id, rows[0].id, old.end_date]);
      await tx.query(`UPDATE bill_payment SET lease_id = $2 WHERE lease_id = $1 AND period_to > $3`, [id, rows[0].id, old.end_date]);
      // charges the tenant still owes (meter top-ups …) follow the tenant to the new lease
      await tx.query(`UPDATE tenant_charge SET lease_id = $2 WHERE lease_id = $1 AND paid_on IS NULL AND voided_at IS NULL`, [id, rows[0].id]);
      await audit(tx, req.user.sub, 'lease', id, 'renew', old, rows[0]);
      return rows[0];
    });
    return reply.status(201).send(out);
  });
}
