// The old system's back-office modules (owner's December 2026 list; meanings in docs/REPORTS.md):
// unit owners, suppliers, expenses, petty cash, purchases, government bills, charges to tenants,
// items with assignment and return, maintenance.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { allow, ROLES } from '../auth.js';
import { audit, type Db, type Tx, withTx } from '../db.js';
import { HttpError } from '../errors.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD (Gregorian)');
const method = z.enum(['cash', 'bank_transfer', 'cheque', 'telebirr', 'cbe_birr', 'other_mobile_money', 'card', 'other']);
const money = z.number().min(0).max(1_000_000_000);
const txt = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => (v ? v : null));
const phone = z.string().transform((s) => s.replace(/[\s-]/g, '')).pipe(z.string().regex(/^(\+2519|\+2517|\+2511|09|07|01)\d{8}$/, 'Ethiopian phone: 09XXXXXXXX, 07XXXXXXXX, 011XXXXXXX or +2519XXXXXXXX'));
const tin = z.string().regex(/^\d{10}$/, 'TIN must be 10 digits');
const idParam = z.object({ id: z.coerce.number().int().positive() });
const range = z.object({ from: isoDate.optional(), to: isoDate.optional() });
const PAID_FROM = ['bank', 'cash', 'petty_cash'] as const;
export const EXPENSE_CATEGORIES = ['cleaning', 'security', 'repairs', 'utilities', 'salaries', 'fuel', 'supplies', 'fees_taxes', 'transport', 'other'] as const;
export const PURCHASE_CATEGORIES = ['furniture', 'equipment', 'electrical', 'plumbing', 'cleaning', 'office', 'safety', 'supplies', 'other'] as const;
export const AUTHORITIES = ['electricity', 'water', 'land_lease', 'property_tax', 'telecom', 'waste', 'other'] as const;
export const CHARGE_KINDS = ['meter_topup', 'generator', 'repair', 'key_card', 'cleaning', 'other'] as const;

async function ownedSupplier(db: Db | Tx, companyId: string, id: number | null | undefined) {
  if (!id) return;
  const r = await db.query('SELECT 1 FROM supplier WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, companyId]);
  if (!r.rowCount) throw new HttpError(404, 'not_found', 'Supplier not found');
}
async function ownedUnit(db: Db | Tx, companyId: string, id: string | null | undefined) {
  if (!id) return;
  const r = await db.query('SELECT 1 FROM unit u JOIN building b ON b.id = u.building_id WHERE u.id = $1 AND b.company_id = $2 AND u.deleted_at IS NULL', [id, companyId]);
  if (!r.rowCount) throw new HttpError(404, 'not_found', 'Unit not found');
}
async function ownedTenant(db: Db | Tx, companyId: string, id: number | null | undefined) {
  if (!id) return;
  const r = await db.query('SELECT 1 FROM tenant WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, companyId]);
  if (!r.rowCount) throw new HttpError(404, 'not_found', 'Tenant not found');
}
const voidBody = z.object({ reason: z.string().trim().min(5, 'Give a reason (5+ letters)').max(300) });

/** Void a money row of `table` (expense, purchase, petty_cash_topup, govt_bill, tenant_charge). Admin / manager only. */
function voidRoute(app: FastifyInstance, db: Db, url: string, table: string) {
  app.post(url, { preHandler: allow(ROLES.penaltyDecide) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const { reason } = voidBody.parse(req.body);
    return withTx(db, async (tx) => {
      const { rows } = await tx.query(
        `UPDATE ${table} SET voided_at = now(), void_reason = $3 WHERE id = $1 AND company_id = $2 AND voided_at IS NULL RETURNING id`,
        [id, req.user.companyId, reason]);
      if (!rows[0]) throw new HttpError(404, 'not_found', 'Not found or already voided');
      await audit(tx, req.user.sub, table, id, 'void', undefined, { reason });
      return { id, voided: true };
    });
  });
}

export function opsRoutes(app: FastifyInstance, db: Db) {
  // ---------------------------------------------------------------- unit owners
  app.get('/api/v1/owners', { preHandler: allow([...new Set([...ROLES.moneyView, ...ROLES.property])]) }, async (req) => {
    const { rows } = await db.query(
      `SELECT o.id, o.full_name AS "fullName", o.phone, o.tin, o.bank_account AS "bankAccount", o.fee_percent AS "feePercent", o.notes,
              COALESCE((SELECT json_agg(json_build_object('id', u.id, 'unitNumber', u.unit_number) ORDER BY u.unit_number)
                          FROM unit u WHERE u.owner_id = o.id AND u.deleted_at IS NULL), '[]'::json) AS units
         FROM owner o WHERE o.company_id = $1 AND o.deleted_at IS NULL ORDER BY o.full_name`, [req.user.companyId]);
    return rows;
  });
  const ownerBody = z.object({
    fullName: z.string().trim().min(1).max(120), phone: phone.nullable().optional(), tin: tin.nullable().optional(),
    bankAccount: txt(60), feePercent: z.number().min(0).max(100).default(0), notes: txt(500),
  });
  app.post('/api/v1/owners', { preHandler: allow(ROLES.property) }, async (req, reply) => {
    const b = ownerBody.parse(req.body);
    const { rows } = await db.query(
      `INSERT INTO owner (company_id, full_name, phone, tin, bank_account, fee_percent, notes) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [req.user.companyId, b.fullName, b.phone ?? null, b.tin ?? null, b.bankAccount, b.feePercent, b.notes]);
    await audit(db, req.user.sub, 'owner', rows[0].id, 'create', undefined, b);
    return reply.status(201).send(rows[0]);
  });
  app.patch('/api/v1/owners/:id', { preHandler: allow(ROLES.property) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = ownerBody.partial().parse(req.body);
    return withTx(db, async (tx) => {
      const before = (await tx.query('SELECT * FROM owner WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, req.user.companyId])).rows[0];
      if (!before) throw new HttpError(404, 'not_found', 'Owner not found');
      const has = (k: string) => k in b;
      const { rows } = await tx.query(
        `UPDATE owner SET full_name = $2, phone = $3, tin = $4, bank_account = $5, fee_percent = $6, notes = $7 WHERE id = $1 RETURNING id`,
        [id, b.fullName ?? before.full_name, has('phone') ? b.phone ?? null : before.phone, has('tin') ? b.tin ?? null : before.tin,
         has('bankAccount') ? b.bankAccount : before.bank_account, b.feePercent ?? before.fee_percent, has('notes') ? b.notes : before.notes]);
      await audit(tx, req.user.sub, 'owner', id, 'update', before, b);
      return rows[0];
    });
  });
  // Which units this owner owns (replaces the list; units of other owners move to this one).
  app.put('/api/v1/owners/:id/units', { preHandler: allow(ROLES.property) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const { unitIds } = z.object({ unitIds: z.array(z.string().uuid()).max(2000) }).parse(req.body);
    return withTx(db, async (tx) => {
      const o = await tx.query('SELECT 1 FROM owner WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, req.user.companyId]);
      if (!o.rowCount) throw new HttpError(404, 'not_found', 'Owner not found');
      await tx.query(`UPDATE unit u SET owner_id = NULL FROM building b WHERE b.id = u.building_id AND b.company_id = $2 AND u.owner_id = $1`, [id, req.user.companyId]);
      const { rowCount } = await tx.query(
        `UPDATE unit u SET owner_id = $1 FROM building b WHERE b.id = u.building_id AND b.company_id = $2 AND u.id = ANY($3::uuid[]) AND u.deleted_at IS NULL`,
        [id, req.user.companyId, unitIds]);
      if (rowCount !== unitIds.length) throw new HttpError(404, 'not_found', 'Some units were not found');
      await audit(tx, req.user.sub, 'owner', id, 'set_units', undefined, { unitIds });
      return { id, units: rowCount };
    });
  });
  app.delete('/api/v1/owners/:id', { preHandler: allow(ROLES.property) }, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    await withTx(db, async (tx) => {
      const { rowCount } = await tx.query('UPDATE owner SET deleted_at = now() WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, req.user.companyId]);
      if (!rowCount) throw new HttpError(404, 'not_found', 'Owner not found');
      await tx.query('UPDATE unit SET owner_id = NULL WHERE owner_id = $1', [id]);
      await audit(tx, req.user.sub, 'owner', id, 'soft_delete', undefined, undefined);
    });
    return reply.status(204).send();
  });

  // ---------------------------------------------------------------- suppliers
  app.get('/api/v1/suppliers', { preHandler: allow(ROLES.read) }, async (req) =>
    (await db.query(`SELECT id, name, phone, tin, notes FROM supplier WHERE company_id = $1 AND deleted_at IS NULL ORDER BY name`, [req.user.companyId])).rows);
  const supplierBody = z.object({ name: z.string().trim().min(1).max(120), phone: phone.nullable().optional(), tin: tin.nullable().optional(), notes: txt(500) });
  app.post('/api/v1/suppliers', { preHandler: allow([...new Set([...ROLES.expense, ...ROLES.assets])]) }, async (req, reply) => {
    const b = supplierBody.parse(req.body);
    const { rows } = await db.query(`INSERT INTO supplier (company_id, name, phone, tin, notes) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [req.user.companyId, b.name, b.phone ?? null, b.tin ?? null, b.notes]);
    await audit(db, req.user.sub, 'supplier', rows[0].id, 'create', undefined, b);
    return reply.status(201).send(rows[0]);
  });
  app.delete('/api/v1/suppliers/:id', { preHandler: allow(ROLES.expense) }, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const { rowCount } = await db.query('UPDATE supplier SET deleted_at = now() WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, req.user.companyId]);
    if (!rowCount) throw new HttpError(404, 'not_found', 'Supplier not found');
    await audit(db, req.user.sub, 'supplier', id, 'soft_delete', undefined, undefined);
    return reply.status(204).send();
  });

  // ---------------------------------------------------------------- expenses
  app.get('/api/v1/expenses', { preHandler: allow(ROLES.moneyView) }, async (req) => {
    const q = range.extend({ category: z.enum(EXPENSE_CATEGORIES).optional(), paidFrom: z.enum(PAID_FROM).optional() }).parse(req.query);
    const { rows } = await db.query(
      `SELECT e.id, e.spent_on AS "spentOn", e.category, e.description, e.amount, e.vat, e.paid_from AS "paidFrom", e.method, e.reference,
              s.name AS supplier, u.unit_number AS "unitNumber", e.maintenance_id AS "maintenanceId", us.full_name AS "createdBy"
         FROM expense e LEFT JOIN supplier s ON s.id = e.supplier_id LEFT JOIN unit u ON u.id = e.unit_id LEFT JOIN app_user us ON us.id = e.created_by
        WHERE e.company_id = $1 AND e.voided_at IS NULL AND ($2::date IS NULL OR e.spent_on >= $2) AND ($3::date IS NULL OR e.spent_on <= $3)
          AND ($4::text IS NULL OR e.category = $4) AND ($5::text IS NULL OR e.paid_from = $5)
        ORDER BY e.spent_on DESC, e.id DESC LIMIT 2000`,
      [req.user.companyId, q.from ?? null, q.to ?? null, q.category ?? null, q.paidFrom ?? null]);
    return rows;
  });
  const expenseBody = z.object({
    spentOn: isoDate, category: z.enum(EXPENSE_CATEGORIES), description: z.string().trim().min(1).max(300),
    amount: money.positive(), vat: money.default(0), paidFrom: z.enum(PAID_FROM).default('cash'), method: method.nullable().optional(),
    reference: txt(80), supplierId: z.number().int().nullable().optional(), unitId: z.string().uuid().nullable().optional(),
  }).refine((b) => b.vat <= b.amount, { message: 'VAT cannot be more than the amount', path: ['vat'] });
  async function insertExpense(tx: Tx, companyId: string, actor: string, b: z.infer<typeof expenseBody>, maintenanceId: number | null = null) {
    await ownedSupplier(tx, companyId, b.supplierId);
    await ownedUnit(tx, companyId, b.unitId);
    const { rows } = await tx.query(
      `INSERT INTO expense (company_id, spent_on, category, description, amount, vat, paid_from, method, reference, supplier_id, unit_id, maintenance_id, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [companyId, b.spentOn, b.category, b.description, b.amount, b.vat, b.paidFrom, b.method ?? (b.paidFrom === 'bank' ? 'bank_transfer' : 'cash'),
       b.reference, b.supplierId ?? null, b.unitId ?? null, maintenanceId, actor]);
    await audit(tx, actor, 'expense', rows[0].id, 'create', undefined, b);
    return rows[0].id as number;
  }
  app.post('/api/v1/expenses', { preHandler: allow(ROLES.expense) }, async (req, reply) => {
    const b = expenseBody.parse(req.body);
    const id = await withTx(db, (tx) => insertExpense(tx, req.user.companyId, req.user.sub, b));
    return reply.status(201).send({ id });
  });
  voidRoute(app, db, '/api/v1/expenses/:id/void', 'expense');

  // ---------------------------------------------------------------- petty cash
  // In = top-ups; out = expenses and purchases paid from petty cash. The balance is what should be in the box.
  app.get('/api/v1/petty-cash', { preHandler: allow(ROLES.moneyView) }, async (req) => {
    const q = range.parse(req.query);
    return pettyCash(db, req.user.companyId, q.from ?? '2000-01-01', q.to ?? '2999-12-31');
  });
  app.post('/api/v1/petty-cash/topups', { preHandler: allow(ROLES.expense) }, async (req, reply) => {
    const b = z.object({ toppedOn: isoDate, amount: money.positive(), reference: txt(80), note: txt(300) }).parse(req.body);
    const { rows } = await db.query(
      `INSERT INTO petty_cash_topup (company_id, topped_on, amount, reference, note, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [req.user.companyId, b.toppedOn, b.amount, b.reference, b.note, req.user.sub]);
    await audit(db, req.user.sub, 'petty_cash_topup', rows[0].id, 'create', undefined, b);
    return reply.status(201).send(rows[0]);
  });
  voidRoute(app, db, '/api/v1/petty-cash/topups/:id/void', 'petty_cash_topup');

  // ---------------------------------------------------------------- purchases
  app.get('/api/v1/purchases', { preHandler: allow([...new Set([...ROLES.moneyView, ...ROLES.assets])]) }, async (req) => {
    const q = range.parse(req.query);
    const { rows } = await db.query(
      `SELECT p.id, p.purchased_on AS "purchasedOn", s.name AS supplier, p.item_name AS "itemName", p.category, p.quantity, p.unit_price AS "unitPrice",
              p.vat, p.total, p.paid_from AS "paidFrom", p.method, p.reference, p.item_id AS "itemId", p.note
         FROM purchase p LEFT JOIN supplier s ON s.id = p.supplier_id
        WHERE p.company_id = $1 AND p.voided_at IS NULL AND ($2::date IS NULL OR p.purchased_on >= $2) AND ($3::date IS NULL OR p.purchased_on <= $3)
        ORDER BY p.purchased_on DESC, p.id DESC LIMIT 2000`, [req.user.companyId, q.from ?? null, q.to ?? null]);
    return rows;
  });
  app.post('/api/v1/purchases', { preHandler: allow(ROLES.expense) }, async (req, reply) => {
    const b = z.object({
      purchasedOn: isoDate, supplierId: z.number().int().nullable().optional(), itemName: z.string().trim().min(1).max(120),
      category: z.enum(PURCHASE_CATEGORIES).default('supplies'), quantity: z.number().positive().max(1_000_000), unitPrice: money,
      vat: money.default(0), paidFrom: z.enum(PAID_FROM).default('bank'), method: method.nullable().optional(), reference: txt(80), note: txt(300),
      addToItems: z.boolean().default(false), itemCode: txt(40),    // also put it in the item register (furniture, tools …)
    }).parse(req.body);
    const out = await withTx(db, async (tx) => {
      await ownedSupplier(tx, req.user.companyId, b.supplierId);
      let itemId: number | null = null;
      if (b.addToItems) {
        const it = await tx.query(
          `INSERT INTO item (company_id, name, category, quantity, cost, code, purchased_on, supplier_id, condition) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'new') RETURNING id`,
          [req.user.companyId, b.itemName, b.category, Math.max(1, Math.round(b.quantity)), b.unitPrice, b.itemCode, b.purchasedOn, b.supplierId ?? null]);
        itemId = it.rows[0].id;
      }
      const { rows } = await tx.query(
        `INSERT INTO purchase (company_id, purchased_on, supplier_id, item_name, category, quantity, unit_price, vat, paid_from, method, reference, item_id, note, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id, total`,
        [req.user.companyId, b.purchasedOn, b.supplierId ?? null, b.itemName, b.category, b.quantity, b.unitPrice, b.vat, b.paidFrom,
         b.method ?? (b.paidFrom === 'bank' ? 'bank_transfer' : 'cash'), b.reference, itemId, b.note, req.user.sub]);
      await audit(tx, req.user.sub, 'purchase', rows[0].id, 'create', undefined, b);
      return { ...rows[0], itemId };
    });
    return reply.status(201).send(out);
  });
  voidRoute(app, db, '/api/v1/purchases/:id/void', 'purchase');

  // ---------------------------------------------------------------- government bills (the building's own)
  app.get('/api/v1/govt-bills', { preHandler: allow(ROLES.moneyView) }, async (req) => {
    const q = range.extend({ status: z.enum(['unpaid', 'paid', 'all']).default('all') }).parse(req.query);
    const { rows } = await db.query(
      `SELECT g.id, g.authority, g.account_no AS "accountNo", g.period_from AS "periodFrom", g.period_to AS "periodTo", g.amount, g.due_on AS "dueOn",
              g.paid_on AS "paidOn", g.method, g.reference, g.note,
              CASE WHEN g.paid_on IS NOT NULL THEN 'paid' WHEN g.due_on < CURRENT_DATE THEN 'overdue' ELSE 'unpaid' END AS status
         FROM govt_bill g
        WHERE g.company_id = $1 AND g.voided_at IS NULL AND ($2::date IS NULL OR g.period_to >= $2) AND ($3::date IS NULL OR g.period_from <= $3)
          AND ($4 = 'all' OR ($4 = 'paid') = (g.paid_on IS NOT NULL))
        ORDER BY (g.paid_on IS NULL) DESC, g.due_on NULLS LAST, g.period_from DESC LIMIT 2000`,
      [req.user.companyId, q.from ?? null, q.to ?? null, q.status]);
    return rows;
  });
  app.post('/api/v1/govt-bills', { preHandler: allow(ROLES.expense) }, async (req, reply) => {
    const b = z.object({
      authority: z.enum(AUTHORITIES), accountNo: txt(60), periodFrom: isoDate, periodTo: isoDate, amount: money.positive(),
      dueOn: isoDate.nullable().optional(), paidOn: isoDate.nullable().optional(), method: method.nullable().optional(), reference: txt(80), note: txt(300),
    }).parse(req.body);
    if (b.periodTo < b.periodFrom) throw new HttpError(400, 'validation', 'Period end is before period start');
    if (b.paidOn && b.method && b.method !== 'cash' && !b.reference) throw new HttpError(400, 'validation', 'Give the bank / transaction reference for non-cash payments');
    const { rows } = await db.query(
      `INSERT INTO govt_bill (company_id, authority, account_no, period_from, period_to, amount, due_on, paid_on, method, reference, note, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [req.user.companyId, b.authority, b.accountNo, b.periodFrom, b.periodTo, b.amount, b.dueOn ?? null, b.paidOn ?? null,
       b.paidOn ? b.method ?? 'bank_transfer' : null, b.reference, b.note, req.user.sub]);
    await audit(db, req.user.sub, 'govt_bill', rows[0].id, 'create', undefined, b);
    return reply.status(201).send(rows[0]);
  });
  app.post('/api/v1/govt-bills/:id/pay', { preHandler: allow(ROLES.expense) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ paidOn: isoDate, method, reference: txt(80) }).parse(req.body);
    if (b.method !== 'cash' && !b.reference) throw new HttpError(400, 'validation', 'Give the bank / transaction reference for non-cash payments');
    return withTx(db, async (tx) => {
      const { rows } = await tx.query(
        `UPDATE govt_bill SET paid_on = $3, method = $4, reference = COALESCE($5, reference)
          WHERE id = $1 AND company_id = $2 AND voided_at IS NULL AND paid_on IS NULL RETURNING id, paid_on AS "paidOn"`,
        [id, req.user.companyId, b.paidOn, b.method, b.reference]);
      if (!rows[0]) throw new HttpError(409, 'not_unpaid', 'Bill not found or already paid');
      await audit(tx, req.user.sub, 'govt_bill', id, 'pay', undefined, b);
      return rows[0];
    });
  });
  voidRoute(app, db, '/api/v1/govt-bills/:id/void', 'govt_bill');

  // ---------------------------------------------------------------- charges to tenants (meter top-ups …)
  app.get('/api/v1/charges', { preHandler: allow(ROLES.read) }, async (req) => {
    const q = range.extend({ tenantId: z.coerce.number().int().optional(), unpaid: z.enum(['1', '0']).optional() }).parse(req.query);
    const { rows } = await db.query(
      `SELECT c.id, c.lease_id AS "leaseId", t.id AS "tenantId", t.full_name AS "tenantName", u.unit_number AS "unitNumber", c.charged_on AS "chargedOn",
              c.kind, c.meter_no AS "meterNo", c.kwh, c.token, c.amount, c.description, c.paid_on AS "paidOn", c.method, c.transaction_id AS "transactionId"
         FROM tenant_charge c JOIN lease l ON l.id = c.lease_id JOIN tenant t ON t.id = l.tenant_id JOIN unit u ON u.id = l.unit_id
        WHERE c.company_id = $1 AND c.voided_at IS NULL AND ($2::date IS NULL OR c.charged_on >= $2) AND ($3::date IS NULL OR c.charged_on <= $3)
          AND ($4::bigint IS NULL OR t.id = $4) AND ($5::text IS NULL OR ($5 = '1') = (c.paid_on IS NULL))
        ORDER BY (c.paid_on IS NULL) DESC, c.charged_on DESC, c.id DESC LIMIT 2000`,
      [req.user.companyId, q.from ?? null, q.to ?? null, q.tenantId ?? null, q.unpaid ?? null]);
    return rows;
  });
  async function insertCharge(tx: Tx, companyId: string, actor: string, b: {
    leaseId: number; chargedOn: string; kind: (typeof CHARGE_KINDS)[number]; meterNo?: string | null; kwh?: number | null; token?: string | null;
    amount: number; description?: string | null; paidOn?: string | null; method?: string | null; transactionId?: string | null }) {
    const l = await tx.query(`SELECT 1 FROM lease l JOIN tenant t ON t.id = l.tenant_id WHERE l.id = $1 AND t.company_id = $2`, [b.leaseId, companyId]);
    if (!l.rowCount) throw new HttpError(404, 'not_found', 'Lease not found');
    const { rows } = await tx.query(
      `INSERT INTO tenant_charge (company_id, lease_id, charged_on, kind, meter_no, kwh, token, amount, description, paid_on, method, transaction_id, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [companyId, b.leaseId, b.chargedOn, b.kind, b.meterNo ?? null, b.kwh ?? null, b.token ?? null, b.amount, b.description ?? null,
       b.paidOn ?? null, b.paidOn ? b.method ?? 'cash' : null, b.transactionId ?? null, actor]);
    await audit(tx, actor, 'tenant_charge', rows[0].id, 'create', undefined, b);
    return rows[0].id as number;
  }
  app.post('/api/v1/charges', { preHandler: allow(ROLES.money) }, async (req, reply) => {
    const b = z.object({
      leaseId: z.number().int(), chargedOn: isoDate, kind: z.enum(CHARGE_KINDS).default('meter_topup'), meterNo: txt(40),
      kwh: z.number().positive().max(1_000_000).nullable().optional(), token: txt(60), amount: money.positive(), description: txt(300),
      paidOn: isoDate.nullable().optional(), method: method.nullable().optional(), transactionId: txt(100),
    }).parse(req.body);
    if (b.paidOn && b.method && b.method !== 'cash' && !b.transactionId) throw new HttpError(400, 'validation', 'Transaction ID is required for non-cash payments');
    const id = await withTx(db, (tx) => insertCharge(tx, req.user.companyId, req.user.sub, b));
    return reply.status(201).send({ id });
  });
  app.post('/api/v1/charges/:id/pay', { preHandler: allow(ROLES.money) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ paidOn: isoDate, method, transactionId: txt(100) }).parse(req.body);
    if (b.method !== 'cash' && !b.transactionId) throw new HttpError(400, 'validation', 'Transaction ID is required for non-cash payments');
    return withTx(db, async (tx) => {
      const { rows } = await tx.query(
        `UPDATE tenant_charge SET paid_on = $3, method = $4, transaction_id = $5
          WHERE id = $1 AND company_id = $2 AND voided_at IS NULL AND paid_on IS NULL RETURNING id, paid_on AS "paidOn"`,
        [id, req.user.companyId, b.paidOn, b.method, b.transactionId]);
      if (!rows[0]) throw new HttpError(409, 'not_unpaid', 'Charge not found or already paid');
      await audit(tx, req.user.sub, 'tenant_charge', id, 'pay', undefined, b);
      return rows[0];
    });
  });
  voidRoute(app, db, '/api/v1/charges/:id/void', 'tenant_charge');

  // ---------------------------------------------------------------- items (asset register), assignment, return
  const ITEM_SQL = `
    SELECT i.id, i.name, i.code, i.category, i.quantity, i.cost, i.condition, i.problem, i.notes, i.purchased_on AS "purchasedOn",
           s.name AS supplier, u.unit_number AS "unitNumber",
           COALESCE((SELECT sum(a.quantity) FROM item_assignment a WHERE a.item_id = i.id AND a.returned_on IS NULL), 0)::int AS "out",
           i.quantity - COALESCE((SELECT sum(a.quantity) FROM item_assignment a WHERE a.item_id = i.id AND a.returned_on IS NULL), 0)::int AS "available"
      FROM item i LEFT JOIN supplier s ON s.id = i.supplier_id LEFT JOIN unit u ON u.id = i.unit_id
     WHERE i.company_id = $1 AND i.deleted_at IS NULL`;
  app.get('/api/v1/items', { preHandler: allow(ROLES.read) }, async (req) => {
    const q = z.object({ search: z.string().trim().max(60).optional() }).parse(req.query);
    return (await db.query(`${ITEM_SQL} AND ($2::text IS NULL OR i.name ILIKE '%'||$2||'%' OR i.code ILIKE '%'||$2||'%') ORDER BY i.name`,
      [req.user.companyId, q.search || null])).rows;
  });
  const itemBody = z.object({
    name: z.string().trim().min(1).max(120), code: txt(40), category: txt(40), quantity: z.number().int().min(0).max(1_000_000).default(1),
    cost: money.nullable().optional(), condition: z.enum(['new', 'good', 'fair', 'poor', 'broken']).nullable().optional(), problem: txt(300),
    notes: txt(500), unitId: z.string().uuid().nullable().optional(), purchasedOn: isoDate.nullable().optional(), supplierId: z.number().int().nullable().optional(),
  });
  app.post('/api/v1/items', { preHandler: allow(ROLES.assets) }, async (req, reply) => {
    const b = itemBody.parse(req.body);
    const out = await withTx(db, async (tx) => {
      await ownedUnit(tx, req.user.companyId, b.unitId);
      await ownedSupplier(tx, req.user.companyId, b.supplierId);
      const { rows } = await tx.query(
        `INSERT INTO item (company_id, name, code, category, quantity, cost, condition, problem, notes, unit_id, purchased_on, supplier_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
        [req.user.companyId, b.name, b.code, b.category, b.quantity, b.cost ?? null, b.condition ?? 'good', b.problem, b.notes, b.unitId ?? null,
         b.purchasedOn ?? null, b.supplierId ?? null]);
      await audit(tx, req.user.sub, 'item', rows[0].id, 'create', undefined, b);
      return rows[0];
    });
    return reply.status(201).send(out);
  });
  app.patch('/api/v1/items/:id', { preHandler: allow(ROLES.assets) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = itemBody.partial().parse(req.body);
    return withTx(db, async (tx) => {
      const before = (await tx.query('SELECT * FROM item WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, req.user.companyId])).rows[0];
      if (!before) throw new HttpError(404, 'not_found', 'Item not found');
      await ownedUnit(tx, req.user.companyId, b.unitId);
      const out = Number((await tx.query(`SELECT COALESCE(sum(quantity), 0) AS n FROM item_assignment WHERE item_id = $1 AND returned_on IS NULL`, [id])).rows[0].n);
      if (b.quantity !== undefined && b.quantity < out) throw new HttpError(409, 'items_out', `${out} of these are given out; take them back first`);
      const pick = <K extends keyof typeof b>(k: K, col: string) => (k in b ? b[k] ?? null : before[col]);
      await tx.query(
        `UPDATE item SET name = $2, code = $3, category = $4, quantity = $5, cost = $6, condition = $7, problem = $8, notes = $9, unit_id = $10 WHERE id = $1`,
        [id, b.name ?? before.name, pick('code', 'code'), pick('category', 'category'), b.quantity ?? before.quantity, pick('cost', 'cost'),
         pick('condition', 'condition'), pick('problem', 'problem'), pick('notes', 'notes'), pick('unitId', 'unit_id')]);
      await audit(tx, req.user.sub, 'item', id, 'update', before, b);
      return { id };
    });
  });
  app.delete('/api/v1/items/:id', { preHandler: allow(ROLES.assets) }, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    await withTx(db, async (tx) => {
      const out = await tx.query('SELECT 1 FROM item_assignment WHERE item_id = $1 AND returned_on IS NULL', [id]);
      if (out.rowCount) throw new HttpError(409, 'items_out', 'Some of these are given out; take them back first');
      const { rowCount } = await tx.query('UPDATE item SET deleted_at = now() WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, req.user.companyId]);
      if (!rowCount) throw new HttpError(404, 'not_found', 'Item not found');
      await audit(tx, req.user.sub, 'item', id, 'soft_delete', undefined, undefined);
    });
    return reply.status(204).send();
  });

  app.get('/api/v1/item-assignments', { preHandler: allow(ROLES.read) }, async (req) => {
    const q = z.object({ open: z.enum(['1', '0']).optional(), tenantId: z.coerce.number().int().optional(), itemId: z.coerce.number().int().optional() }).parse(req.query);
    const { rows } = await db.query(
      `SELECT a.id, a.item_id AS "itemId", i.name AS "itemName", i.code AS "itemCode", a.quantity, a.tenant_id AS "tenantId", t.full_name AS "tenantName",
              u.unit_number AS "unitNumber", a.staff_name AS "staffName", a.assigned_on AS "assignedOn", a.condition_out AS "conditionOut", a.note,
              a.returned_on AS "returnedOn", a.condition_in AS "conditionIn", a.return_qty AS "returnQty", a.return_note AS "returnNote"
         FROM item_assignment a JOIN item i ON i.id = a.item_id LEFT JOIN tenant t ON t.id = a.tenant_id LEFT JOIN unit u ON u.id = a.unit_id
        WHERE i.company_id = $1 AND ($2::text IS NULL OR ($2 = '1') = (a.returned_on IS NULL)) AND ($3::bigint IS NULL OR a.tenant_id = $3)
          AND ($4::bigint IS NULL OR a.item_id = $4)
        ORDER BY (a.returned_on IS NULL) DESC, a.assigned_on DESC, a.id DESC LIMIT 2000`,
      [req.user.companyId, q.open ?? null, q.tenantId ?? null, q.itemId ?? null]);
    return rows;
  });
  app.post('/api/v1/items/:id/assign', { preHandler: allow(ROLES.assets) }, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({
      quantity: z.number().int().positive().max(1_000_000).default(1), tenantId: z.number().int().nullable().optional(),
      unitId: z.string().uuid().nullable().optional(), staffName: txt(80), assignedOn: isoDate,
      conditionOut: z.enum(['new', 'good', 'fair', 'poor']).default('good'), note: txt(300),
    }).refine((x) => x.tenantId || x.unitId || x.staffName, 'Give it to a tenant, a unit or a staff member').parse(req.body);
    const out = await withTx(db, async (tx) => {
      const item = (await tx.query('SELECT id, quantity FROM item WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, req.user.companyId])).rows[0];
      if (!item) throw new HttpError(404, 'not_found', 'Item not found');
      await ownedTenant(tx, req.user.companyId, b.tenantId);
      await ownedUnit(tx, req.user.companyId, b.unitId);
      const outNow = Number((await tx.query('SELECT COALESCE(sum(quantity), 0) AS n FROM item_assignment WHERE item_id = $1 AND returned_on IS NULL', [id])).rows[0].n);
      if (outNow + b.quantity > item.quantity) throw new HttpError(409, 'not_enough', `Only ${item.quantity - outNow} available`);
      const { rows } = await tx.query(
        `INSERT INTO item_assignment (item_id, quantity, tenant_id, unit_id, staff_name, assigned_on, condition_out, note, assigned_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [id, b.quantity, b.tenantId ?? null, b.unitId ?? null, b.staffName, b.assignedOn, b.conditionOut, b.note, req.user.sub]);
      await audit(tx, req.user.sub, 'item_assignment', rows[0].id, 'create', undefined, { itemId: id, ...b });
      return rows[0];
    });
    return reply.status(201).send(out);
  });
  app.post('/api/v1/item-assignments/:id/return', { preHandler: allow(ROLES.assets) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({
      returnedOn: isoDate, conditionIn: z.enum(['good', 'fair', 'poor', 'damaged', 'missing']), returnQty: z.number().int().min(0).optional(), note: txt(300),
    }).parse(req.body);
    return withTx(db, async (tx) => {
      const a = (await tx.query(
        `SELECT a.* FROM item_assignment a JOIN item i ON i.id = a.item_id WHERE a.id = $1 AND i.company_id = $2 AND a.returned_on IS NULL FOR UPDATE OF a`,
        [id, req.user.companyId])).rows[0];
      if (!a) throw new HttpError(409, 'not_out', 'Not found or already returned');
      if (b.returnedOn < a.assigned_on) throw new HttpError(400, 'validation', 'Return date is before the date it was given');
      const qty = b.conditionIn === 'missing' ? 0 : b.returnQty ?? a.quantity;
      if (qty > a.quantity) throw new HttpError(400, 'validation', `Only ${a.quantity} were given`);
      await tx.query(
        `UPDATE item_assignment SET returned_on = $2, condition_in = $3, return_qty = $4, return_note = $5, returned_by = $6 WHERE id = $1`,
        [id, b.returnedOn, b.conditionIn, qty, b.note, req.user.sub]);
      // items that did not come back leave the register count
      if (qty < a.quantity) await tx.query('UPDATE item SET quantity = GREATEST(0, quantity - $2) WHERE id = $1', [a.item_id, a.quantity - qty]);
      if (b.conditionIn === 'damaged') await tx.query(`UPDATE item SET condition = 'broken', problem = COALESCE($2, problem) WHERE id = $1 AND quantity <= 1`, [a.item_id, b.note]);
      await audit(tx, req.user.sub, 'item_assignment', id, 'return', a, b);
      return { id, returnedOn: b.returnedOn, returnQty: qty };
    });
  });

  // ---------------------------------------------------------------- maintenance
  app.get('/api/v1/maintenance', { preHandler: allow(ROLES.read) }, async (req) => {
    const q = z.object({ status: z.enum(['open', 'in_progress', 'done', 'cancelled', 'active']).optional() }).parse(req.query);
    const { rows } = await db.query(
      `SELECT m.id, m.title, m.description, m.priority, m.status, m.assigned_to AS "assignedTo", m.reported_on AS "reportedOn", m.done_on AS "doneOn",
              m.cost, m.blocks_unit AS "blocksUnit", m.area, u.id AS "unitId", u.unit_number AS "unitNumber", t.full_name AS "tenantName",
              i.name AS "itemName", m.expense_id AS "expenseId", m.charge_id AS "chargeId",
              (COALESCE(m.done_on, CURRENT_DATE) - m.reported_on) AS "daysOpen"
         FROM maintenance m LEFT JOIN unit u ON u.id = m.unit_id LEFT JOIN tenant t ON t.id = m.tenant_id LEFT JOIN item i ON i.id = m.item_id
        WHERE m.company_id = $1 AND ($2::text IS NULL OR m.status = $2 OR ($2 = 'active' AND m.status IN ('open','in_progress')))
        ORDER BY (m.status IN ('open','in_progress')) DESC, CASE m.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                 m.reported_on, m.id LIMIT 2000`, [req.user.companyId, q.status ?? null]);
    return rows;
  });
  // Anyone on the staff can report a problem (a guard sees a broken light, the parking attendant a broken gate).
  app.post('/api/v1/maintenance', { preHandler: allow(ROLES.read) }, async (req, reply) => {
    const b = z.object({
      title: z.string().trim().min(1).max(120), description: txt(1000), unitId: z.string().uuid().nullable().optional(), area: txt(80),
      tenantId: z.number().int().nullable().optional(), itemId: z.number().int().nullable().optional(),
      priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'), assignedTo: txt(80), reportedOn: isoDate.optional(),
      blocksUnit: z.boolean().default(false),
    }).refine((x) => x.unitId || x.area, 'Say where: a unit or an area').parse(req.body);
    const out = await withTx(db, async (tx) => {
      await ownedUnit(tx, req.user.companyId, b.unitId);
      await ownedTenant(tx, req.user.companyId, b.tenantId);
      if (b.itemId) {
        const it = await tx.query('SELECT 1 FROM item WHERE id = $1 AND company_id = $2', [b.itemId, req.user.companyId]);
        if (!it.rowCount) throw new HttpError(404, 'not_found', 'Item not found');
      }
      const { rows } = await tx.query(
        `INSERT INTO maintenance (company_id, unit_id, area, tenant_id, item_id, title, description, priority, assigned_to, reported_on, blocks_unit, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,COALESCE($10::date, CURRENT_DATE),$11,$12) RETURNING id`,
        [req.user.companyId, b.unitId ?? null, b.area, b.tenantId ?? null, b.itemId ?? null, b.title, b.description, b.priority, b.assignedTo,
         b.reportedOn ?? null, b.blocksUnit && !!b.unitId, req.user.sub]);
      if (b.blocksUnit && b.unitId) await tx.query('UPDATE unit SET under_maintenance = true WHERE id = $1', [b.unitId]);
      await audit(tx, req.user.sub, 'maintenance', rows[0].id, 'create', undefined, b);
      return rows[0];
    });
    return reply.status(201).send(out);
  });
  // Progress a ticket. Finishing it with a cost books the expense once; "tenant pays" adds a charge to the tenant's lease.
  app.patch('/api/v1/maintenance/:id', { preHandler: allow(ROLES.assets) }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({
      status: z.enum(['open', 'in_progress', 'done', 'cancelled']).optional(), assignedTo: z.string().trim().max(80).nullable().optional(),
      priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(), cost: money.nullable().optional(), doneOn: isoDate.optional(),
      paidFrom: z.enum(PAID_FROM).default('cash'), tenantPays: z.boolean().default(false), note: z.string().trim().max(500).optional(),
    }).parse(req.body);
    return withTx(db, async (tx) => {
      const m = (await tx.query('SELECT * FROM maintenance WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, req.user.companyId])).rows[0];
      if (!m) throw new HttpError(404, 'not_found', 'Ticket not found');
      if (['done', 'cancelled'].includes(m.status) && b.status && b.status !== m.status) throw new HttpError(409, 'closed', `Ticket is already ${m.status}`);
      const status = b.status ?? m.status;
      const cost = 'cost' in b ? b.cost ?? null : m.cost;
      const doneOn = status === 'done' ? b.doneOn ?? m.done_on ?? new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10) : null;
      if (doneOn && doneOn < m.reported_on) throw new HttpError(400, 'validation', 'Done date is before the reported date');
      let expenseId = m.expense_id as number | null;
      let chargeId = m.charge_id as number | null;
      if (status === 'done' && cost && cost > 0 && !expenseId) {
        expenseId = await insertExpense(tx, req.user.companyId, req.user.sub, {
          spentOn: doneOn!, category: 'repairs', description: `Repair: ${m.title}`, amount: cost, vat: 0, paidFrom: b.paidFrom,
          reference: null, unitId: m.unit_id, supplierId: null, method: null }, id);
      }
      if (status === 'done' && cost && cost > 0 && b.tenantPays && !chargeId) {
        const lease = (await tx.query(
          `SELECT l.id FROM lease l WHERE l.status = 'active' AND (l.unit_id = $1 OR ($1 IS NULL AND l.tenant_id = $2)) ORDER BY l.start_date DESC LIMIT 1`,
          [m.unit_id, m.tenant_id])).rows[0];
        if (!lease) throw new HttpError(409, 'no_lease', 'No active lease to charge for this repair');
        chargeId = await insertCharge(tx, req.user.companyId, req.user.sub, {
          leaseId: lease.id, chargedOn: doneOn!, kind: 'repair', amount: cost, description: `Repair: ${m.title}` });
      }
      const desc = b.note ? `${m.description ?? ''}${m.description ? '\n' : ''}${doneOn ?? ''} ${b.note}`.trim() : m.description;
      await tx.query(
        `UPDATE maintenance SET status = $2, assigned_to = $3, priority = $4, cost = $5, done_on = $6, expense_id = $7, charge_id = $8, description = $9 WHERE id = $1`,
        [id, status, b.assignedTo !== undefined ? b.assignedTo || null : m.assigned_to, b.priority ?? m.priority, cost, doneOn, expenseId, chargeId, desc]);
      if (m.blocks_unit && m.unit_id && ['done', 'cancelled'].includes(status)) {
        await tx.query(
          `UPDATE unit SET under_maintenance = false WHERE id = $1
             AND NOT EXISTS (SELECT 1 FROM maintenance x WHERE x.unit_id = $1 AND x.id <> $2 AND x.blocks_unit AND x.status IN ('open','in_progress'))`,
          [m.unit_id, id]);
      }
      await audit(tx, req.user.sub, 'maintenance', id, 'update', m, b);
      return { id, status, expenseId, chargeId };
    });
  });
}

/** Petty cash ledger between two dates: opening balance, movements with running balance, closing balance. */
export async function pettyCash(db: Db, companyId: string, from: string, to: string) {
  const MOVES = `
    SELECT id, topped_on AS "on", 'top_up' AS kind, COALESCE(note, 'Top-up') AS description, reference, amount AS "in", 0::numeric AS "out", created_at
      FROM petty_cash_topup WHERE company_id = $1 AND voided_at IS NULL
    UNION ALL
    SELECT id, spent_on, 'expense', category || ': ' || description, reference, 0, amount, created_at
      FROM expense WHERE company_id = $1 AND voided_at IS NULL AND paid_from = 'petty_cash'
    UNION ALL
    SELECT id, purchased_on, 'purchase', item_name, reference, 0, total, created_at
      FROM purchase WHERE company_id = $1 AND voided_at IS NULL AND paid_from = 'petty_cash'`;
  const opening = Number((await db.query(`SELECT COALESCE(sum("in" - "out"), 0) AS b FROM (${MOVES}) m WHERE m."on" < $2`, [companyId, from])).rows[0].b);
  const { rows } = await db.query(`SELECT id, "on", kind, description, reference, "in", "out" FROM (${MOVES}) m WHERE m."on" BETWEEN $2 AND $3 ORDER BY "on", created_at, id`,
    [companyId, from, to]);
  let bal = opening;
  const entries = rows.map((r) => { bal = Math.round((bal + Number(r.in) - Number(r.out)) * 100) / 100; return { ...r, balance: bal }; });
  const sum = (k: 'in' | 'out') => Math.round(rows.reduce((a, r) => a + Number(r[k]), 0) * 100) / 100;
  return { from, to, opening, totalIn: sum('in'), totalOut: sum('out'), closing: bal, entries };
}
