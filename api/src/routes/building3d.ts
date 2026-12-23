import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { allow, ROLES } from '../auth.js';
import { audit, type Db, withTx } from '../db.js';
import { HttpError } from '../errors.js';
import { buildingId } from './property.js';
import { LATE_PAYMENTS_SQL, lateInfo, LEASE_VIEW_SQL } from './tenants.js';

export type DisplayStatus = 'free' | 'occupied' | 'rent_due_soon' | 'rent_overdue' | 'contract_expired' | 'under_maintenance' | 'unknown';

export function displayStatus(unitStatus: string, rentDays: number | null, contractDays: number | null): DisplayStatus {
  if (unitStatus === 'under_maintenance') return 'under_maintenance';
  if (unitStatus === 'free') return 'free';
  if (rentDays === null || contractDays === null) return 'unknown';
  if (rentDays < 0) return 'rent_overdue';
  if (contractDays < 0) return 'contract_expired';
  if (rentDays <= 7) return 'rent_due_soon';
  return 'occupied';
}

const PERSONAL_DATA_ROLES = ['admin', 'manager', 'accountant', 'collector', 'auditor'];

export function building3dRoutes(app: FastifyInstance, db: Db) {
  app.get('/api/v1/buildings/:code/model', { preHandler: allow(ROLES.read) }, async (req) => {
    const { code } = z.object({ code: z.string() }).parse(req.params);
    const bid = await buildingId(db, req.user.companyId, code);
    const { rows } = await db.query(
      `SELECT url, version, sha256, bytes, schema_version AS "schemaVersion",
              geometry_source AS "geometrySource" FROM model_asset WHERE building_id = $1 AND is_active`, [bid]);
    if (!rows[0]) throw new HttpError(404, 'no_model', 'No 3D model registered for this building yet');
    return rows[0];
  });

  // Called by scripts/build_3d.sh after validate.mjs passes
  app.post('/api/v1/buildings/:code/model', { preHandler: allow(ROLES.admin) }, async (req, reply) => {
    const { code } = z.object({ code: z.string() }).parse(req.params);
    const b = z.object({
      url: z.string().min(1), version: z.number().int().min(1), sha256: z.string().regex(/^[0-9a-f]{64}$/),
      bytes: z.number().int().positive(), schemaVersion: z.number().int().default(1),
      geometrySource: z.enum(['cad', 'rough', 'manual']).default('cad'),
    }).parse(req.body);
    const bid = await buildingId(db, req.user.companyId, code);
    await withTx(db, async (tx) => {
      await tx.query('UPDATE model_asset SET is_active = false WHERE building_id = $1', [bid]);
      await tx.query(
        `INSERT INTO model_asset (building_id, version, url, sha256, bytes, schema_version, geometry_source, is_active)
         VALUES ($1,$2,$3,$4,$5,$6,$7,true)
         ON CONFLICT (building_id, version) DO UPDATE SET url = EXCLUDED.url, sha256 = EXCLUDED.sha256, bytes = EXCLUDED.bytes,
           geometry_source = EXCLUDED.geometry_source, is_active = true`,
        [bid, b.version, b.url, b.sha256, b.bytes, b.schemaVersion, b.geometrySource]);
      await audit(tx, req.user.sub, 'model_asset', `${code}:${b.version}`, 'activate', undefined, b);
    });
    return reply.status(201).send({ ok: true });
  });

  // Unit numbers + floor keys: the list validate.mjs compares the GLB against. drawn = made from a drawing in the map editor
  // (map3d.ts): they have no room in the building plan and are not expected in the GLB
  app.get('/api/v1/buildings/:code/layout', { preHandler: allow(ROLES.read) }, async (req) => {
    const { code } = z.object({ code: z.string() }).parse(req.params);
    const bid = await buildingId(db, req.user.companyId, code);
    const { rows } = await db.query(
      `SELECT f.floor_key AS "floorKey", f.name, COALESCE(json_agg(u.unit_number ORDER BY u.unit_number) FILTER (WHERE u.id IS NOT NULL), '[]') AS units,
              COALESCE(json_object_agg(u.unit_number, u.size_m2) FILTER (WHERE u.size_m2 IS NOT NULL), '{}') AS "unitSizes",
              COALESCE(json_agg(u.unit_number ORDER BY u.unit_number) FILTER (WHERE u.from_drawing OR EXISTS (
                SELECT 1 FROM unit_shape s WHERE s.unit_id = u.id AND s.drawn_only AND s.deleted_at IS NULL)), '[]') AS drawn
         FROM floor f LEFT JOIN unit u ON u.floor_id = f.id AND u.deleted_at IS NULL
        WHERE f.building_id = $1 AND f.deleted_at IS NULL GROUP BY f.id ORDER BY f.sort_order`, [bid]);
    return { building: code, floors: rows };
  });

  // Status map for colouring — no names or phones, safe for every staff role
  app.get('/api/v1/buildings/:code/unit-status', { preHandler: allow(ROLES.read) }, async (req) => {
    const { code } = z.object({ code: z.string() }).parse(req.params);
    const bid = await buildingId(db, req.user.companyId, code);
    const { rows } = await db.query(
      `SELECT s.unit_number, s.status, u.shop_type, lv."rentDays", lv."billDays", lv."contractDays", CURRENT_DATE AS as_of
         FROM unit_status s JOIN unit u ON u.id = s.id LEFT JOIN (${LEASE_VIEW_SQL}) lv ON lv."unitId" = s.id WHERE s.building_id = $1`, [bid]);
    const units: Record<string, unknown> = {};
    for (const r of rows) {
      units[r.unit_number] = {
        status: displayStatus(r.status, r.rentDays, r.contractDays),
        rentDays: r.rentDays, billDays: r.billDays, contractDays: r.contractDays,
        shopType: r.shop_type,   // what the unit is shown as in the 3D person view
      };
    }
    return { asOf: rows[0]?.as_of ?? null, units };
  });

  app.get('/api/v1/buildings/:code/units/:unitNumber/summary', { preHandler: allow(ROLES.read) }, async (req) => {
    const { code, unitNumber } = z.object({ code: z.string(), unitNumber: z.string() }).parse(req.params);
    const bid = await buildingId(db, req.user.companyId, code);
    const { rows } = await db.query(
      `SELECT u.id, u.unit_number AS "unitNumber", u.size_m2 AS "sizeM2", u.rent_gross AS "rentGross", s.status,
              u.equipment_notes AS equipment, u.problem_notes AS problems, f.name AS "floorName", f.floor_key AS "floorKey"
         FROM unit u JOIN unit_status s ON s.id = u.id JOIN floor f ON f.id = u.floor_id
        WHERE u.building_id = $1 AND u.unit_number = $2 AND u.deleted_at IS NULL`, [bid, unitNumber]);
    if (!rows[0]) throw new HttpError(404, 'not_found', `Unit ${unitNumber} not found`);
    const unit = rows[0];
    const lease = (await db.query(`${LEASE_VIEW_SQL} AND l.unit_id = $1`, [unit.id])).rows[0] ?? null;
    let tenant = null;
    if (lease) {
      const t = (await db.query('SELECT id, full_name AS "fullName", phone FROM tenant WHERE id = $1', [lease.tenantId])).rows[0];
      tenant = PERSONAL_DATA_ROLES.includes(req.user.role) ? t : { id: t.id, fullName: t.fullName };
    }
    const penalties = lease ? (await db.query(
      `SELECT id, status, amount, negotiated_amount AS "negotiatedAmount" FROM penalty WHERE lease_id = $1 AND status NOT IN ('paid','waived','cancelled')`,
      [lease.leaseId])).rows : [];
    const parking = tenant ? (await db.query(
      `SELECT id, plate, space_id AS "spaceId", time_in AS "timeIn" FROM parking_session WHERE tenant_id = $1 AND status = 'on_parking'`,
      [tenant.id])).rows : [];
    const items = (await db.query(`SELECT id, name, quantity, condition, problem FROM item WHERE unit_id = $1 AND deleted_at IS NULL`, [unit.id])).rows;
    let late = null;
    if (lease) {
      const all = (await db.query(`${LEASE_VIEW_SQL} AND l.tenant_id = $1`, [lease.tenantId])).rows;
      const n = (await db.query(`SELECT * FROM (${LATE_PAYMENTS_SQL}) x WHERE "tenantId" = $2`, [req.user.companyId, lease.tenantId])).rows[0]?.late12m ?? 0;
      late = lateInfo(all, n);
    }
    return {
      unit, lease, tenant, openPenalties: penalties, parking, items, late,
      displayStatus: displayStatus(unit.status, lease?.rentDays ?? null, lease?.contractDays ?? null),
    };
  });
}
