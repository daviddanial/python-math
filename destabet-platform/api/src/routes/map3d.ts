import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { allow, ROLES } from '../auth.js';
import { audit, type Db } from '../db.js';
import { HttpError } from '../errors.js';
import { buildingId } from './property.js';

/*
 * The 3D map follows the real building without a new Blender model:
 *  - links: a model piece (UNIT_<n> in the GLB) is shown as another unit (merged shops) or hidden (space gone);
 *  - shapes: outlines drawn on a floor in the 3D view and raised to a height (closed alley → shop, corridor shelves, extra area).
 * Coordinates are metres in the floor's own frame (x, z), base_y = height of the drawing above the floor origin.
 */

export interface MapLink { modelUnit: string; unitId: string | null; unitNumber: string | null; hidden: boolean }
export interface MapShape { id: string; unitId: string; unitNumber: string; floorKey: string; kind: 'room' | 'shelf' | 'area'; points: [number, number][]; baseY: number; height: number }

export async function loadMap(db: Db, bid: string): Promise<{ links: MapLink[]; shapes: MapShape[] }> {
  const links = (await db.query(
    `SELECT k.model_unit AS "modelUnit", k.unit_id AS "unitId", u.unit_number AS "unitNumber", k.hidden
       FROM unit_mesh_link k LEFT JOIN unit u ON u.id = k.unit_id AND u.deleted_at IS NULL
      WHERE k.building_id = $1 ORDER BY k.model_unit`, [bid])).rows
    // a link to a unit that was deleted afterwards hides the piece rather than pointing nowhere
    .map((r) => (r.unitId && !r.unitNumber ? { ...r, unitId: null, hidden: true } : r));
  const shapes = (await db.query(
    `SELECT s.id, s.unit_id AS "unitId", u.unit_number AS "unitNumber", s.floor_key AS "floorKey", s.kind, s.points,
            s.base_y::float AS "baseY", s.height::float AS height
       FROM unit_shape s JOIN unit u ON u.id = s.unit_id AND u.deleted_at IS NULL
      WHERE s.building_id = $1 AND s.deleted_at IS NULL ORDER BY s.created_at`, [bid])).rows;
  return { links, shapes };
}

/** Shoelace area in m² (absolute). */
export function polygonArea(p: [number, number][]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const [x1, z1] = p[i], [x2, z2] = p[(i + 1) % p.length]; a += x1 * z2 - x2 * z1; }
  return Math.abs(a) / 2;
}

const coord = z.number().finite().min(-5000).max(5000);
const points = z.array(z.tuple([coord, coord])).min(3).max(200)
  .refine((p) => polygonArea(p) >= 0.05, 'The outline is too small (under 0.05 m²) or its points are on one line');

async function unitOfBuilding(db: Db, bid: string, unitId: string) {
  const u = (await db.query('SELECT id, unit_number FROM unit WHERE id = $1 AND building_id = $2 AND deleted_at IS NULL', [unitId, bid])).rows[0];
  if (!u) throw new HttpError(400, 'bad_unit', 'That unit is not in this building');
  return u;
}

export function map3dRoutes(app: FastifyInstance, db: Db) {
  const params = z.object({ code: z.string() });

  app.get('/api/v1/buildings/:code/map', { preHandler: allow(ROLES.read) }, async (req) => {
    const { code } = params.parse(req.params);
    return loadMap(db, await buildingId(db, req.user.companyId, code));
  });

  // Link a model piece to a unit (merge), hide it, or reset it (unitId null, hidden false → back to its own number)
  app.put('/api/v1/buildings/:code/map/links', { preHandler: allow(ROLES.property) }, async (req) => {
    const { code } = params.parse(req.params);
    const b = z.object({ modelUnit: z.string().min(1).max(40), unitId: z.string().uuid().nullable(), hidden: z.boolean().default(false) }).parse(req.body);
    const bid = await buildingId(db, req.user.companyId, code);
    if (b.unitId) await unitOfBuilding(db, bid, b.unitId);
    if (!b.unitId && !b.hidden) {
      await db.query('DELETE FROM unit_mesh_link WHERE building_id = $1 AND model_unit = $2', [bid, b.modelUnit]);
    } else {
      await db.query(
        `INSERT INTO unit_mesh_link (building_id, model_unit, unit_id, hidden, updated_by) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (building_id, model_unit) DO UPDATE SET unit_id = $3, hidden = $4, updated_by = $5, updated_at = now()`,
        [bid, b.modelUnit, b.unitId, b.unitId ? false : b.hidden, req.user.sub]);
    }
    await audit(db, req.user.sub, 'unit_mesh_link', `${code}:${b.modelUnit}`, 'set', undefined, b);
    return loadMap(db, bid);
  });

  app.post('/api/v1/buildings/:code/map/shapes', { preHandler: allow(ROLES.property) }, async (req, reply) => {
    const { code } = params.parse(req.params);
    const b = z.object({
      unitId: z.string().uuid(), floorKey: z.string().min(1).max(20), kind: z.enum(['room', 'shelf', 'area']).default('room'),
      points, baseY: z.number().finite().min(-100).max(500), height: z.number().positive().max(20),
    }).parse(req.body);
    const bid = await buildingId(db, req.user.companyId, code);
    await unitOfBuilding(db, bid, b.unitId);
    const ver = (await db.query('SELECT version FROM model_asset WHERE building_id = $1 AND is_active', [bid])).rows[0]?.version ?? null;
    const { rows } = await db.query(
      `INSERT INTO unit_shape (building_id, unit_id, floor_key, kind, points, base_y, height, model_version, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [bid, b.unitId, b.floorKey, b.kind, JSON.stringify(b.points), b.baseY, b.height, ver, req.user.sub]);
    await audit(db, req.user.sub, 'unit_shape', rows[0].id, 'create', undefined, { ...b, points: b.points.length });
    return reply.status(201).send({ id: rows[0].id, ...(await loadMap(db, bid)) });
  });

  app.put('/api/v1/buildings/:code/map/shapes/:id', { preHandler: allow(ROLES.property) }, async (req) => {
    const { code, id } = params.extend({ id: z.string().uuid() }).parse(req.params);
    const b = z.object({ unitId: z.string().uuid().optional(), kind: z.enum(['room', 'shelf', 'area']).optional(),
      points: points.optional(), height: z.number().positive().max(20).optional() }).parse(req.body);
    const bid = await buildingId(db, req.user.companyId, code);
    if (b.unitId) await unitOfBuilding(db, bid, b.unitId);
    const r = await db.query(
      `UPDATE unit_shape SET unit_id = COALESCE($3, unit_id), kind = COALESCE($4, kind), points = COALESCE($5::jsonb, points),
              height = COALESCE($6, height)
        WHERE id = $1 AND building_id = $2 AND deleted_at IS NULL`,
      [id, bid, b.unitId ?? null, b.kind ?? null, b.points ? JSON.stringify(b.points) : null, b.height ?? null]);
    if (!r.rowCount) throw new HttpError(404, 'not_found', 'Shape not found');
    await audit(db, req.user.sub, 'unit_shape', id, 'update', undefined, { ...b, points: b.points?.length });
    return loadMap(db, bid);
  });

  app.delete('/api/v1/buildings/:code/map/shapes/:id', { preHandler: allow(ROLES.property) }, async (req) => {
    const { code, id } = params.extend({ id: z.string().uuid() }).parse(req.params);
    const bid = await buildingId(db, req.user.companyId, code);
    const r = await db.query('UPDATE unit_shape SET deleted_at = now() WHERE id = $1 AND building_id = $2 AND deleted_at IS NULL', [id, bid]);
    if (!r.rowCount) throw new HttpError(404, 'not_found', 'Shape not found');
    await audit(db, req.user.sub, 'unit_shape', id, 'delete', undefined, undefined);
    return loadMap(db, bid);
  });
}
