import { DEFAULT_BUILDING } from '../lib/defaults.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { allow, ROLES } from '../auth.js';
import { audit, type Db, withTx } from '../db.js';
import { HttpError } from '../errors.js';
import { splitVat } from '../lib/money.js';

export const unitNumber = z.string().regex(/^[0-9A-Z]{1,8}$/, 'Unit number: 1–8 digits/capital letters, e.g. 003 or 204');

/** What a unit is shown as in the 3D person view (db/migrations/008 and 009, web/src/three/shopKinds.ts). */
export const SHOP_TYPES = ['barber', 'hair', 'beauty', 'nails', 'menswear', 'womenswear', 'clothing', 'lounge', 'bank', 'fastfood', 'office', 'store', 'empty'] as const;

/** What a unit is shown as in the 3D person view (db/migrations/008_shop_type.sql, web/src/three/shopKinds.ts). */
const SHOP_TYPES = ['barber', 'hair', 'beauty', 'nails', 'menswear', 'womenswear', 'lounge', 'bank', 'fastfood', 'office', 'empty'] as const;

export async function vatRate(db: Db, companyId: string): Promise<number> {
  const { rows } = await db.query(
    `SELECT rate FROM vat_rate WHERE company_id = $1 AND effective_from <= CURRENT_DATE ORDER BY effective_from DESC LIMIT 1`, [companyId]);
  return rows[0]?.rate ?? 0.15;
}

export async function buildingId(db: Db, companyId: string, code: string): Promise<string> {
  const { rows } = await db.query('SELECT id FROM building WHERE company_id = $1 AND code = $2', [companyId, code]);
  if (!rows[0]) throw new HttpError(404, 'not_found', `Building ${code} not found`);
  return rows[0].id;
}

export function propertyRoutes(app: FastifyInstance, db: Db) {
  // Floor List (/app/view-floor): counts derived from unit_status
  app.get('/api/v1/floors', { preHandler: allow(ROLES.read) }, async (req) => {
    const q = z.object({ building: z.string().default(DEFAULT_BUILDING) }).parse(req.query);
    const bid = await buildingId(db, req.user.companyId, q.building);
    const { rows } = await db.query(
      `SELECT f.id, f.floor_key AS "floorKey", f.name, f.sort_order AS "sortOrder",
              count(s.id)::int AS "totalUnits",
              count(s.id) FILTER (WHERE s.status = 'occupied')::int AS "rentedUnits",
              count(s.id) FILTER (WHERE s.status = 'free')::int AS "freeUnits",
              count(s.id) FILTER (WHERE s.status = 'under_maintenance')::int AS "underMaintenance"
         FROM floor f LEFT JOIN unit_status s ON s.floor_id = f.id
        WHERE f.building_id = $1 AND f.deleted_at IS NULL
        GROUP BY f.id ORDER BY f.sort_order`, [bid]);
    return rows;
  });

  app.post('/api/v1/floors', { preHandler: allow(ROLES.property) }, async (req, reply) => {
    const b = z.object({
      building: z.string().default(DEFAULT_BUILDING),
      floorKey: z.string().regex(/^(ground|b?[0-9]{1,2})$/, 'floorKey: ground, 1, 2 … or b1 for basements'),
      name: z.string().trim().min(1), sortOrder: z.number().int(),
    }).parse(req.body);
    const bid = await buildingId(db, req.user.companyId, b.building);
    const { rows } = await db.query(
      `INSERT INTO floor (building_id, floor_key, name, sort_order) VALUES ($1,$2,$3,$4) RETURNING id, floor_key AS "floorKey", name`,
      [bid, b.floorKey, b.name, b.sortOrder]);
    await audit(db, req.user.sub, 'floor', rows[0].id, 'create', undefined, b);
    return reply.status(201).send(rows[0]);
  });

  // Unit List (/app/view-unit)
  app.get('/api/v1/units', { preHandler: allow(ROLES.read) }, async (req) => {
    const q = z.object({
      building: z.string().default(DEFAULT_BUILDING),
      status: z.enum(['occupied', 'free', 'under_maintenance']).optional(),
      search: z.string().optional(),
    }).parse(req.query);
    const bid = await buildingId(db, req.user.companyId, q.building);
    const rate = await vatRate(db, req.user.companyId);
    const { rows } = await db.query(
      `SELECT u.id, u.unit_number AS "unitNumber", u.size_m2 AS "sizeM2", u.rent_gross AS "rentGross", s.status,
              u.equipment_notes AS "equipment", u.problem_notes AS "problems", u.shop_type AS "shopType",
              f.name AS "floorName", f.floor_key AS "floorKey",
              t.id AS "tenantId", t.full_name AS "tenantName", l.id AS "leaseId", l.start_date AS "rentedDate"
         FROM unit u JOIN unit_status s ON s.id = u.id JOIN floor f ON f.id = u.floor_id
         LEFT JOIN lease l ON l.unit_id = u.id AND l.status = 'active'
         LEFT JOIN tenant t ON t.id = l.tenant_id
        WHERE u.building_id = $1 AND ($2::text IS NULL OR s.status = $2)
          AND ($3::text IS NULL OR u.unit_number ILIKE '%'||$3||'%' OR t.full_name ILIKE '%'||$3||'%')
        ORDER BY f.sort_order, u.unit_number`, [bid, q.status ?? null, q.search ?? null]);
    return rows.map((r) => {
      const v = splitVat(r.rentGross, rate);
      return { ...r, baseRent: v.net, rentWithVat: v.gross, vatRate: rate };
    });
  });

  const unitBody = z.object({
    floorId: z.string().uuid(), unitNumber, sizeM2: z.number().min(1).nullable().optional(),
    rentGross: z.number().min(0), equipment: z.string().nullable().optional(), problems: z.string().nullable().optional(),
    underMaintenance: z.boolean().optional(), shopType: z.enum(SHOP_TYPES).nullable().optional(),   // null: not said, the 3D shows an example
  });

  app.post('/api/v1/units', { preHandler: allow(ROLES.property) }, async (req, reply) => {
    const b = unitBody.parse(req.body);
    const out = await withTx(db, async (tx) => {
      const { rows } = await tx.query(
        `INSERT INTO unit (building_id, floor_id, unit_number, size_m2, rent_gross, equipment_notes, problem_notes, under_maintenance, shop_type)
         SELECT f.building_id, f.id, $2, $3, $4, $5, $6, $7, $9 FROM floor f JOIN building bd ON bd.id = f.building_id
          WHERE f.id = $1 AND bd.company_id = $8 RETURNING *`,
        [b.floorId, b.unitNumber, b.sizeM2 ?? null, b.rentGross, b.equipment ?? null, b.problems ?? null, b.underMaintenance ?? false, req.user.companyId, b.shopType ?? null]);
      if (!rows[0]) throw new HttpError(404, 'not_found', 'Floor not found');
      await audit(tx, req.user.sub, 'unit', rows[0].id, 'create', undefined, rows[0]);
      return rows[0];
    });
    return reply.status(201).send(out);
  });

  app.patch('/api/v1/units/:id', { preHandler: allow(ROLES.property) }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const b = unitBody.partial().parse(req.body);
    return withTx(db, async (tx) => {
      const before = (await tx.query('SELECT * FROM unit WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id])).rows[0];
      if (!before) throw new HttpError(404, 'not_found', 'Unit not found');
      const { rows } = await tx.query(
        `UPDATE unit SET floor_id = COALESCE($2, floor_id), unit_number = COALESCE($3, unit_number),
            size_m2 = CASE WHEN $4::boolean THEN $5 ELSE size_m2 END, rent_gross = COALESCE($6, rent_gross),
            equipment_notes = COALESCE($7, equipment_notes), problem_notes = COALESCE($8, problem_notes),
            under_maintenance = COALESCE($9, under_maintenance), shop_type = CASE WHEN $10::boolean THEN $11 ELSE shop_type END
          WHERE id = $1 RETURNING *`,
        [id, b.floorId ?? null, b.unitNumber ?? null, 'sizeM2' in b, b.sizeM2 ?? null, b.rentGross ?? null,
         b.equipment ?? null, b.problems ?? null, b.underMaintenance ?? null, 'shopType' in b, b.shopType ?? null]);
      await audit(tx, req.user.sub, 'unit', id, 'update', before, rows[0]);
      return rows[0];
    });
  });

  app.delete('/api/v1/units/:id', { preHandler: allow(ROLES.property) }, async (req, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    await withTx(db, async (tx) => {
      const busy = await tx.query(`SELECT 1 FROM lease WHERE unit_id = $1 AND status IN ('active','draft')`, [id]);
      if (busy.rowCount) throw new HttpError(409, 'unit_occupied', 'End or transfer the lease before deleting this unit.');
      const { rowCount } = await tx.query('UPDATE unit SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL', [id]);
      if (!rowCount) throw new HttpError(404, 'not_found', 'Unit not found');
      await audit(tx, req.user.sub, 'unit', id, 'soft_delete', undefined, undefined);
    });
    return reply.status(204).send();
  });
}
