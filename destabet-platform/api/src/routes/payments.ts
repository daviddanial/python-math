import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { allow, ROLES } from '../auth.js';
import { audit, type Db, withTx } from '../db.js';
import { HttpError } from '../errors.js';
import { addDays, monthsAndDays, rentDue, splitVat } from '../lib/money.js';
import { isoToEth } from '../lib/ethcal.js';
import { vatRate } from './property.js';
import { BILL_TYPES } from './tenants.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD (Gregorian)');
const method = z.enum(['cash', 'bank_transfer', 'cheque', 'telebirr', 'cbe_birr', 'other_mobile_money', 'card', 'other']);
const optText = z.string().trim().min(1).max(100).nullable().optional();

async function loadLease(db: Db, leaseId: number, companyId: string) {
  const { rows } = await db.query(
    `SELECT l.*, u.unit_number FROM lease_balance l JOIN tenant t ON t.id = l.tenant_id JOIN unit u ON u.id = l.unit_id
      WHERE l.id = $1 AND t.company_id = $2`, [leaseId, companyId]);
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Lease not found');
  return rows[0];
}

function checkPeriod(lease: { status: string; start_date: string; end_date: string }, from: string, to: string) {
  if (lease.status !== 'active') throw new HttpError(409, 'lease_not_active', `Lease is ${lease.status}`);
  if (to < from) throw new HttpError(400, 'validation', 'Period end is before period start');
  if (from < lease.start_date) throw new HttpError(400, 'validation', 'Period starts before the lease start date');
  if (to > lease.end_date) throw new HttpError(409, 'lease_ended', `Lease ends ${lease.end_date} — renew the lease before collecting for later dates.`);
}

export function paymentRoutes(app: FastifyInstance, db: Db) {
  // Pre-fills the Collect Rent form: next period start, months/days, paid days, amount due, VAT split, Ethiopian labels.
  app.get('/api/v1/leases/:id/rent-quote', { preHandler: allow(ROLES.read) }, async (req) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const q = z.object({ to: isoDate.optional(), months: z.coerce.number().int().min(1).max(24).optional() }).parse(req.query);
    const lease = await loadLease(db, id, req.user.companyId);
    const from = lease.rent_paid_through ? addDays(lease.rent_paid_through, 1) : lease.start_date;
    let to = q.to;
    if (!to) {
      const d = new Date(from + 'T00:00:00Z');
      d.setUTCMonth(d.getUTCMonth() + (q.months ?? 1));
      to = addDays(d.toISOString().slice(0, 10), -1);
    }
    const rate = await vatRate(db, req.user.companyId);
    const due = rentDue(lease.rent_gross, from, to);
    return {
      leaseId: id, unitNumber: lease.unit_number, monthlyRent: lease.rent_gross, from, to,
      fromEth: isoToEth(from).label, toEth: isoToEth(to).label, ...due, vat: splitVat(due.amountDue, rate),
      leaseEnd: lease.end_date, exceedsLease: to > lease.end_date,
    };
  });

  app.post('/api/v1/leases/:id/rent-payments', { preHandler: allow(ROLES.money) }, async (req, reply) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const b = z.object({
      periodFrom: isoDate, periodTo: isoDate, amountPaid: z.number().positive(), method,
      transactionId: optText, fsNumber: optText, receiptTaken: z.boolean().default(false),
      receiptNo: optText, description: z.string().max(1000).nullable().optional(),
      idempotencyKey: z.string().min(8).max(100).optional(),
    }).parse(req.body);
    if (b.idempotencyKey) {
      const prev = await db.query('SELECT id FROM rent_payment WHERE idempotency_key = $1', [b.idempotencyKey]);
      if (prev.rows[0]) return reply.status(200).send({ id: prev.rows[0].id, duplicate: true });
    }
    if (b.method !== 'cash' && !b.transactionId) throw new HttpError(400, 'validation', 'Transaction ID is required for non-cash payments');
    const lease = await loadLease(db, id, req.user.companyId);
    checkPeriod(lease, b.periodFrom, b.periodTo);
    if (lease.rent_paid_through && b.periodFrom <= lease.rent_paid_through) {
      throw new HttpError(409, 'period_overlap', `Rent is already paid through ${lease.rent_paid_through}`);
    }
    const due = rentDue(lease.rent_gross, b.periodFrom, b.periodTo);
    const rate = await vatRate(db, req.user.companyId);
    const out = await withTx(db, async (tx) => {
      const { rows } = await tx.query(
        `INSERT INTO rent_payment (lease_id, period_from, period_to, months, days, paid_days, amount_due, amount_paid, vat_rate, method,
                                   transaction_id, fs_number, receipt_taken, receipt_no, description, idempotency_key, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
        [id, b.periodFrom, b.periodTo, due.months, due.days, due.paidDays, due.amountDue, b.amountPaid, rate, b.method,
         b.transactionId ?? null, b.fsNumber ?? null, b.receiptTaken, b.receiptNo ?? null, b.description ?? null, b.idempotencyKey ?? null, req.user.sub]);
      await audit(tx, req.user.sub, 'rent_payment', rows[0].id, 'create', undefined, b);
      return rows[0];
    });
    return reply.status(201).send({ id: out.id, ...due, amountPaid: b.amountPaid, balance: Math.round((due.amountDue - b.amountPaid) * 100) / 100 });
  });

  app.get('/api/v1/leases/:id/rent-payments', { preHandler: allow(ROLES.read) }, async (req) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    await loadLease(db, id, req.user.companyId);
    const { rows } = await db.query(
      `SELECT id, period_from AS "periodFrom", period_to AS "periodTo", months, days, paid_days AS "paidDays",
              amount_due AS "amountDue", amount_paid AS "amountPaid", method, transaction_id AS "transactionId",
              fs_number AS "fsNumber", receipt_taken AS "receiptTaken", description, created_at AS "createdAt", voided_at AS "voidedAt"
         FROM rent_payment WHERE lease_id = $1 ORDER BY period_from DESC`, [id]);
    return rows;
  });

  app.post('/api/v1/rent-payments/:id/void', { preHandler: allow(ROLES.penaltyDecide) }, async (req) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const { reason } = z.object({ reason: z.string().trim().min(5) }).parse(req.body);
    return withTx(db, async (tx) => {
      const { rows } = await tx.query(
        `UPDATE rent_payment SET voided_at = now(), void_reason = $2 WHERE id = $1 AND voided_at IS NULL RETURNING id`, [id, reason]);
      if (!rows[0]) throw new HttpError(404, 'not_found', 'Payment not found or already voided');
      await audit(tx, req.user.sub, 'rent_payment', id, 'void', undefined, { reason });
      return { id, voided: true };
    });
  });

  // Pre-fills the Bill form from the monthly amounts set at the start: next period of this bill type and the amount due.
  app.get('/api/v1/leases/:id/bill-quote', { preHandler: allow(ROLES.read) }, async (req) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const q = z.object({ type: z.enum(BILL_TYPES).default('service'), months: z.coerce.number().int().min(1).max(24).default(1), to: isoDate.optional() }).parse(req.query);
    const lease = await loadLease(db, id, req.user.companyId);
    const line = (await db.query(`SELECT monthly, note FROM lease_bill_amount WHERE lease_id = $1 AND bill_type = $2`, [id, q.type])).rows[0] ?? null;
    const paid: string | null = (await db.query(
      `SELECT max(period_to) AS t FROM bill_payment WHERE lease_id = $1 AND bill_type = $2 AND voided_at IS NULL`, [id, q.type])).rows[0].t;
    const from = paid ? addDays(paid, 1) : lease.start_date;
    let to = q.to;
    if (!to) {
      const d = new Date(from + 'T00:00:00Z');
      d.setUTCMonth(d.getUTCMonth() + q.months);
      to = addDays(d.toISOString().slice(0, 10), -1);
    }
    if (to < from) throw new HttpError(400, 'validation', 'End date is before the next unpaid day');
    const due = line ? rentDue(Number(line.monthly), from, to) : { ...monthsAndDays(from, to), amountDue: null };
    return { type: q.type, monthly: line ? Number(line.monthly) : null, note: line?.note ?? null, paidThrough: paid, from, to,
             months: due.months, days: due.days, paidDays: due.paidDays, amountDue: due.amountDue,
             leaseEnd: lease.end_date, exceedsLease: to > lease.end_date };
  });

  // Add Tenant Payments (bills)
  app.post('/api/v1/leases/:id/bill-payments', { preHandler: allow(ROLES.money) }, async (req, reply) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const b = z.object({
      billType: z.enum(['service', 'water', 'electricity', 'other']).default('service'),
      periodFrom: isoDate, periodTo: isoDate, months: z.number().int().min(1).nullable().optional(),
      amountPaid: z.number().positive(), method, transactionId: optText, fsNumber: optText,
      receiptTaken: z.boolean().default(false), description: z.string().max(1000).nullable().optional(),
      idempotencyKey: z.string().min(8).max(100).optional(),
    }).parse(req.body);
    if (b.idempotencyKey) {
      const prev = await db.query('SELECT id FROM bill_payment WHERE idempotency_key = $1', [b.idempotencyKey]);
      if (prev.rows[0]) return reply.status(200).send({ id: prev.rows[0].id, duplicate: true });
    }
    if (b.method !== 'cash' && !b.transactionId) throw new HttpError(400, 'validation', 'Transaction ID is required for non-cash payments');
    const lease = await loadLease(db, id, req.user.companyId);
    checkPeriod(lease, b.periodFrom, b.periodTo);
    const md = monthsAndDays(b.periodFrom, b.periodTo);
    const out = await withTx(db, async (tx) => {
      const { rows } = await tx.query(
        `INSERT INTO bill_payment (lease_id, bill_type, period_from, period_to, months, paid_days, amount_paid, method,
                                   transaction_id, fs_number, receipt_taken, description, idempotency_key, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
        [id, b.billType, b.periodFrom, b.periodTo, b.months ?? md.months, md.paidDays, b.amountPaid, b.method,
         b.transactionId ?? null, b.fsNumber ?? null, b.receiptTaken, b.description ?? null, b.idempotencyKey ?? null, req.user.sub]);
      await audit(tx, req.user.sub, 'bill_payment', rows[0].id, 'create', undefined, b);
      return rows[0];
    });
    return reply.status(201).send({ id: out.id, paidDays: md.paidDays });
  });
}
