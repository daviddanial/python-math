import type { FastifyInstance } from 'fastify';
import { allow, ROLES } from '../auth.js';
import type { Db } from '../db.js';
import { DEFAULT_BUILDING } from '../lib/defaults.js';
import { displayStatus, type DisplayStatus } from './building3d.js';
import { LATE_PAYMENTS_SQL, lateInfo, LEASE_VIEW_SQL } from './tenants.js';

const NAME_ROLES = ['admin', 'manager', 'accountant', 'collector', 'auditor'];
const MONEY_ROLES = ['admin', 'manager', 'accountant', 'collector', 'auditor'];

/** Admin home: unit counts by colour, late payers, parking now, rent collected this month. */
export function dashboardRoutes(app: FastifyInstance, db: Db) {
  app.get('/api/v1/dashboard', { preHandler: allow(ROLES.read) }, async (req) => {
    const cid = req.user.companyId;
    const b = (await db.query(`SELECT id FROM building WHERE company_id = $1 ORDER BY (code = $2) DESC, code LIMIT 1`, [cid, DEFAULT_BUILDING])).rows[0];
    const units = b ? (await db.query(
      `SELECT s.status, s.floor_id, lv."rentDays", lv."contractDays" FROM unit_status s LEFT JOIN (${LEASE_VIEW_SQL}) lv ON lv."unitId" = s.id
        WHERE s.building_id = $1`, [b.id])).rows : [];
    const byStatus: Record<DisplayStatus, number> = { free: 0, occupied: 0, rent_due_soon: 0, rent_overdue: 0, contract_expired: 0, under_maintenance: 0, unknown: 0 };
    // Per floor: the bars of the dashboard's floor list (rented / late / free / maintenance)
    const floorRows = b ? (await db.query(
      `SELECT id, floor_key AS "floorKey", name FROM floor WHERE building_id = $1 AND deleted_at IS NULL ORDER BY sort_order`, [b.id])).rows : [];
    const perFloor = new Map(floorRows.map((f) => [f.id, { floorKey: f.floorKey, name: f.name, total: 0, rented: 0, late: 0, free: 0, maintenance: 0 }]));
    for (const u of units) {
      const d = displayStatus(u.status, u.rentDays, u.contractDays);
      byStatus[d]++;
      const f = perFloor.get(u.floor_id);
      if (!f) continue;
      f.total++;
      if (d === 'free') f.free++; else if (d === 'under_maintenance') f.maintenance++; else if (d === 'rent_overdue') f.late++; else f.rented++;
    }

    const tenants = (await db.query(
      `SELECT id, full_name AS "fullName" FROM tenant WHERE company_id = $1 AND deleted_at IS NULL AND status = 'active'`, [cid])).rows;
    const leases = (await db.query(`${LEASE_VIEW_SQL} AND l.tenant_id = ANY($1::bigint[])`, [tenants.map((t) => t.id)])).rows;
    const late = new Map<number, number>((await db.query(LATE_PAYMENTS_SQL, [cid])).rows.map((r) => [r.tenantId, r.late12m]));
    const showNames = NAME_ROLES.includes(req.user.role);
    const latePayers = tenants.map((t) => {
      const ls = leases.filter((l) => l.tenantId === t.id);
      return { tenantId: t.id, name: showNames ? t.fullName : null, units: ls.map((l) => l.unitNumber), ...lateInfo(ls, late.get(t.id) ?? 0) };
    }).filter((t) => t.lateFlag !== null)
      .sort((a, b) => b.overdueDays - a.overdueDays || b.latePayments12m - a.latePayments12m);

    const p = (await db.query(
      `SELECT count(*) FILTER (WHERE status = 'on_parking')::int AS "onSite",
              count(*) FILTER (WHERE status = 'on_parking' AND kind = 'customer')::int AS customers,
              count(*) FILTER (WHERE status = 'on_parking' AND kind = 'visitor')::int AS visitors
         FROM parking_session WHERE company_id = $1`, [cid])).rows[0];
    const cap = (await db.query('SELECT capacity FROM parking_tariff WHERE company_id = $1', [cid])).rows[0]?.capacity ?? null;

    let collectedThisMonth: number | null = null;
    if (MONEY_ROLES.includes(req.user.role)) {
      collectedThisMonth = (await db.query(
        `SELECT COALESCE(sum(rp.amount_paid), 0) AS s FROM rent_payment rp JOIN lease l ON l.id = rp.lease_id JOIN tenant t ON t.id = l.tenant_id
          WHERE t.company_id = $1 AND rp.voided_at IS NULL
            AND date_trunc('month', rp.created_at AT TIME ZONE 'Africa/Addis_Ababa') = date_trunc('month', now() AT TIME ZONE 'Africa/Addis_Ababa')`,
        [cid])).rows[0].s;
    }
    return {
      units: { total: units.length, byStatus },
      floors: [...perFloor.values()],
      latePayers: latePayers.slice(0, 50),
      lateCounts: { overdue: latePayers.filter((t) => t.lateFlag === 'overdue').length, repeatLate: latePayers.filter((t) => t.lateFlag === 'repeat_late').length },
      parking: { ...p, capacity: cap },
      collectedThisMonth,
    };
  });
}
