import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { allow, ROLES, type Role } from '../auth.js';
import { audit, type Db, withTx } from '../db.js';
import { HttpError } from '../errors.js';
import { round2 } from '../lib/money.js';

// Penalty state machine (MASTER_PROMPT_v2 §7)
const TRANSITIONS: Record<string, { from: string[]; to: string; roles: Role[] }> = {
  negotiate: { from: ['generated', 'negotiated'], to: 'negotiated', roles: ['admin', 'manager', 'accountant'] },
  approve: { from: ['generated', 'negotiated'], to: 'approved', roles: ['admin', 'manager'] },
  pay: { from: ['approved'], to: 'paid', roles: ['admin', 'manager', 'accountant', 'collector'] },
  waive: { from: ['generated', 'negotiated'], to: 'waived', roles: ['admin', 'manager'] },
  cancel: { from: ['generated', 'negotiated', 'approved'], to: 'cancelled', roles: ['admin', 'manager'] },
};

export function penaltyRoutes(app: FastifyInstance, db: Db) {
  app.get('/api/v1/penalties', { preHandler: allow(ROLES.read) }, async (req) => {
    const q = z.object({ status: z.string().optional(), search: z.string().optional() }).parse(req.query);
    const { rows } = await db.query(
      `SELECT p.id, p.status, p.amount, p.negotiated_amount AS "negotiatedAmount", p.reason, p.description,
              p.overdue_days AS "overdueDays", p.period_key AS "periodKey", t.full_name AS "tenantName", t.id AS "tenantId",
              u.unit_number AS "unitNumber", r.run_at AS "generatedAt"
         FROM penalty p JOIN lease l ON l.id = p.lease_id JOIN tenant t ON t.id = l.tenant_id JOIN unit u ON u.id = l.unit_id
         LEFT JOIN penalty_run r ON r.id = p.run_id
        WHERE t.company_id = $1 AND ($2::text IS NULL OR p.status = $2) AND ($3::text IS NULL OR t.full_name ILIKE '%'||$3||'%')
        ORDER BY p.id DESC`, [req.user.companyId, q.status ?? null, q.search ?? null]);
    return rows;
  });

  // "Generate Penalty": always reports what it checked, so an empty result is never ambiguous.
  app.post('/api/v1/penalties/generate', { preHandler: allow(ROLES.penaltyRun) }, async (req) => {
    return withTx(db, async (tx) => {
      const rule = (await tx.query('SELECT * FROM penalty_rule WHERE company_id = $1', [req.user.companyId])).rows[0];
      if (!rule) throw new HttpError(409, 'no_rule', 'No penalty rule configured');
      const { rows: leases } = await tx.query(
        `SELECT l.id, l.rent_gross, COALESCE(l.rent_paid_through, l.start_date - 1) AS paid_through,
                CURRENT_DATE - COALESCE(l.rent_paid_through, l.start_date - 1) AS overdue_days, CURRENT_DATE AS as_of
           FROM lease_balance l JOIN tenant t ON t.id = l.tenant_id
          WHERE t.company_id = $1 AND l.status = 'active'`, [req.user.companyId]);
      const asOf = leases[0]?.as_of ?? (await tx.query('SELECT CURRENT_DATE AS d')).rows[0].d;
      const { rows: [run] } = await tx.query(
        `INSERT INTO penalty_run (company_id, run_by, as_of, leases_evaluated, penalties_created) VALUES ($1,$2,$3,$4,0) RETURNING id`,
        [req.user.companyId, req.user.sub, asOf, leases.length]);
      let created = 0;
      for (const l of leases) {
        if (l.overdue_days <= rule.grace_days) continue;
        let amount = rule.kind === 'fixed' ? Number(rule.value) : round2(l.rent_gross * Number(rule.value));
        if (rule.cap_amount !== null) amount = Math.min(amount, Number(rule.cap_amount));
        const ins = await tx.query(
          `INSERT INTO penalty (lease_id, run_id, period_key, reason, overdue_days, amount, description)
           VALUES ($1,$2,$3,'rent_overdue',$4,$5,$6) ON CONFLICT (lease_id, period_key) DO NOTHING`,
          [l.id, run.id, l.paid_through, l.overdue_days, amount, `Rent overdue ${l.overdue_days} days (grace ${rule.grace_days})`]);
        created += ins.rowCount ?? 0;
      }
      await tx.query('UPDATE penalty_run SET penalties_created = $2 WHERE id = $1', [run.id, created]);
      await audit(tx, req.user.sub, 'penalty_run', run.id, 'run', undefined, { evaluated: leases.length, created });
      return {
        runId: run.id, asOf, leasesEvaluated: leases.length, penaltiesCreated: created, graceDays: rule.grace_days,
        message: `Checked ${leases.length} active leases, created ${created} penalt${created === 1 ? 'y' : 'ies'} (grace ${rule.grace_days} days).`,
      };
    });
  });

  app.patch('/api/v1/penalties/:id', { preHandler: allow(ROLES.read) }, async (req) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const b = z.object({
      action: z.enum(['negotiate', 'approve', 'pay', 'waive', 'cancel']),
      negotiatedAmount: z.number().min(0).optional(), reason: z.string().trim().min(3).optional(),
    }).parse(req.body);
    const t = TRANSITIONS[b.action];
    if (!t.roles.includes(req.user.role)) throw new HttpError(403, 'forbidden', `Role ${req.user.role} cannot ${b.action} penalties`);
    if (b.action === 'negotiate' && b.negotiatedAmount === undefined) throw new HttpError(400, 'validation', 'negotiatedAmount is required');
    if ((b.action === 'waive' || b.action === 'cancel') && !b.reason) throw new HttpError(400, 'validation', 'A reason is required');
    return withTx(db, async (tx) => {
      const before = (await tx.query(
        `SELECT p.* FROM penalty p JOIN lease l ON l.id = p.lease_id JOIN tenant tn ON tn.id = l.tenant_id
          WHERE p.id = $1 AND tn.company_id = $2 FOR UPDATE OF p`, [id, req.user.companyId])).rows[0];
      if (!before) throw new HttpError(404, 'not_found', 'Penalty not found');
      if (!t.from.includes(before.status)) throw new HttpError(409, 'bad_transition', `Cannot ${b.action} a ${before.status} penalty`);
      if (b.negotiatedAmount !== undefined && b.negotiatedAmount > Number(before.amount)) {
        throw new HttpError(400, 'validation', 'Negotiated amount cannot exceed the original amount');
      }
      const { rows } = await tx.query(
        `UPDATE penalty SET status = $2, negotiated_amount = COALESCE($3, negotiated_amount),
            description = CASE WHEN $4::text IS NULL THEN description ELSE concat_ws(' | ', description, $4) END,
            decided_by = $5, decided_at = now() WHERE id = $1 RETURNING *`,
        [id, t.to, b.negotiatedAmount ?? null, b.reason ?? null, req.user.sub]);
      await audit(tx, req.user.sub, 'penalty', id, b.action, before, rows[0]);
      return rows[0];
    });
  });
}
