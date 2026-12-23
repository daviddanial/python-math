import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { allow, ROLES } from '../auth.js';
import { audit, type Db, type Tx, withTx } from '../db.js';
import { HttpError } from '../errors.js';
import { buildingId, SHOP_TYPES, unitNumber } from './property.js';

/*
 * The 3D map follows the real building without a new Blender model:
 *  - links: a model piece (UNIT_<n> in the GLB) is shown as another unit (merged shops) or hidden (space gone);
 *  - shapes: outlines drawn on a floor in the 3D view and raised to a height (closed alley → shop, corridor shelves, extra area).
 *    A finished drawing can become a unit of its own in one step (POST …/map/units).
 * Coordinates are metres in the floor's own frame (x, z), base_y = height of the drawing above the floor origin.
 */

/** shapeId: that drawing stands in the piece's place and has its shop front now; the unit is the one the drawing belongs to. */
export interface MapLink { modelUnit: string; unitId: string | null; unitNumber: string | null; hidden: boolean; shapeId?: string }
export interface MapShape { id: string; unitId: string; unitNumber: string; floorKey: string; kind: 'room' | 'shelf' | 'area'; points: [number, number][]; baseY: number; height: number; drawnOnly: boolean }

export async function loadMap(db: Db, bid: string): Promise<{ links: MapLink[]; shapes: MapShape[] }> {
  const links = (await db.query(
    `SELECT k.model_unit AS "modelUnit", COALESCE(s.unit_id, k.unit_id) AS "unitId", u.unit_number AS "unitNumber", k.hidden, k.shape_id AS "shapeId"
       FROM unit_mesh_link k LEFT JOIN unit_shape s ON s.id = k.shape_id AND s.deleted_at IS NULL
       LEFT JOIN unit u ON u.id = COALESCE(s.unit_id, k.unit_id) AND u.deleted_at IS NULL
      WHERE k.building_id = $1 AND (k.shape_id IS NULL OR u.id IS NOT NULL)   -- the drawing is gone, or its unit: the piece is back
      ORDER BY k.model_unit`, [bid])).rows
    // a link to a unit that was deleted afterwards hides the piece rather than pointing nowhere
    .map(({ shapeId, ...r }) => (shapeId ? { ...r, shapeId } : r.unitId && !r.unitNumber ? { ...r, unitId: null, hidden: true } : r));
  const shapes = (await db.query(
    `SELECT s.id, s.unit_id AS "unitId", u.unit_number AS "unitNumber", s.floor_key AS "floorKey", s.kind, s.points,
            s.base_y::float AS "baseY", s.height::float AS height, s.drawn_only AS "drawnOnly"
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
const kindOf = z.enum(['room', 'shelf', 'area']);
const drawing = z.object({ floorKey: z.string().min(1).max(20), kind: kindOf.default('room'), points,
  baseY: z.number().finite().min(-100).max(500), height: z.number().positive().max(20) });
/** What a drawing takes the place of: model pieces ("205") and earlier drawings ("shape:<id>"). They go off the map; units and tenants stay. */
const takeOff = z.array(z.string().regex(/^(shape:[0-9a-f-]{36}|(?!shape:).{1,40})$/, 'takeOff: names of pieces, or shape:<id>')).max(200).default([]);

/** The size of a unit as drawn. The app keeps no size under 1 m² (or beyond what the column holds). */
export function sizeOf(p: [number, number][]): number | null {
  const a = Math.round(polygonArea(p) * 100) / 100;
  return a >= 1 && a < 1e6 ? a : null;
}

async function unitOfBuilding(db: Db | Tx, bid: string, unitId: string) {
  const u = (await db.query('SELECT id, unit_number FROM unit WHERE id = $1 AND building_id = $2 AND deleted_at IS NULL', [unitId, bid])).rows[0];
  if (!u) throw new HttpError(400, 'bad_unit', 'That unit is not in this building');
  return u;
}

async function drawShape(tx: Tx, bid: string, unitId: string, s: z.infer<typeof drawing>, drawnOnly: boolean, by: string): Promise<string> {
  const ver = (await tx.query('SELECT version FROM model_asset WHERE building_id = $1 AND is_active', [bid])).rows[0]?.version ?? null;
  const { rows } = await tx.query(
    `INSERT INTO unit_shape (building_id, unit_id, floor_key, kind, points, base_y, height, model_version, created_by, drawn_only)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [bid, unitId, s.floorKey, s.kind, JSON.stringify(s.points), s.baseY, s.height, ver, by, drawnOnly]);
  await audit(tx, by, 'unit_shape', rows[0].id, 'create', undefined, { ...s, unitId, drawnOnly, points: s.points.length });
  return rows[0].id;
}

async function setLink(tx: Db | Tx, bid: string, code: string, l: { modelUnit: string; unitId: string | null; hidden: boolean; shapeId?: string | null }, by: string) {
  await tx.query(
    `INSERT INTO unit_mesh_link (building_id, model_unit, unit_id, hidden, shape_id, updated_by) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (building_id, model_unit) DO UPDATE SET unit_id = $3, hidden = $4, shape_id = $5, updated_by = $6, updated_at = now()`,
    [bid, l.modelUnit, l.unitId, l.hidden, l.shapeId ?? null, by]);
  await audit(tx, by, 'unit_mesh_link', `${code}:${l.modelUnit}`, 'set', undefined, l);
}

/** The drawing stands where these were: pieces go off the map while it is there, earlier drawings go (with the pieces they stood for). */
async function takeTheirPlace(tx: Tx, bid: string, code: string, shapeId: string, keys: string[], by: string) {
  for (const k of new Set(keys)) {
    if (!k.startsWith('shape:')) { await setLink(tx, bid, code, { modelUnit: k, unitId: null, hidden: true, shapeId }, by); continue; }
    const old = k.slice(6);
    if (old === shapeId) continue;
    const r = await tx.query('UPDATE unit_shape SET deleted_at = now() WHERE id = $1 AND building_id = $2 AND deleted_at IS NULL', [old, bid]);
    if (!r.rowCount) continue;
    await tx.query('UPDATE unit_mesh_link SET shape_id = $1 WHERE shape_id = $2', [shapeId, old]);
    await audit(tx, by, 'unit_shape', old, 'delete', undefined, { drawnOver: shapeId });
  }
}

export function map3dRoutes(app: FastifyInstance, db: Db) {
  const params = z.object({ code: z.string() });

  app.get('/api/v1/buildings/:code/map', { preHandler: allow(ROLES.read) }, async (req) => {
    const { code } = params.parse(req.params);
    return loadMap(db, await buildingId(db, req.user.companyId, code));
  });

  // Link a model piece to a unit (merge), hide it (shapeId: while that drawing stands in its place), or reset it (unitId null, hidden false → back to its own number)
  app.put('/api/v1/buildings/:code/map/links', { preHandler: allow(ROLES.property) }, async (req) => {
    const { code } = params.parse(req.params);
    const b = z.object({ modelUnit: z.string().min(1).max(40), unitId: z.string().uuid().nullable().default(null), hidden: z.boolean().default(false),
      shapeId: z.string().uuid().nullable().optional() }).parse(req.body);
    const bid = await buildingId(db, req.user.companyId, code), by = req.user.sub;
    if (b.shapeId) {
      if (!(await db.query('SELECT 1 FROM unit_shape WHERE id = $1 AND building_id = $2', [b.shapeId, bid])).rowCount) throw new HttpError(404, 'not_found', 'Drawing not found');
      await setLink(db, bid, code, { modelUnit: b.modelUnit, unitId: null, hidden: true, shapeId: b.shapeId }, by);
    } else if (b.unitId || b.hidden) {
      if (b.unitId) await unitOfBuilding(db, bid, b.unitId);
      await setLink(db, bid, code, { modelUnit: b.modelUnit, unitId: b.unitId, hidden: b.unitId ? false : b.hidden }, by);
    } else {
      await db.query('DELETE FROM unit_mesh_link WHERE building_id = $1 AND model_unit = $2', [bid, b.modelUnit]);
      await audit(db, by, 'unit_mesh_link', `${code}:${b.modelUnit}`, 'set', undefined, b);
    }
    return loadMap(db, bid);
  });

  app.post('/api/v1/buildings/:code/map/shapes', { preHandler: allow(ROLES.property) }, async (req, reply) => {
    const { code } = params.parse(req.params);
    const { unitId, drawnOnly, takeOff: gone, ...s } = drawing.extend({ unitId: z.string().uuid(), drawnOnly: z.boolean().default(false), takeOff }).parse(req.body);
    const bid = await buildingId(db, req.user.companyId, code);
    const id = await withTx(db, async (tx) => {
      await unitOfBuilding(tx, bid, unitId);
      const made = await drawShape(tx, bid, unitId, s, drawnOnly, req.user.sub);
      await takeTheirPlace(tx, bid, code, made, gone, req.user.sub);
      return made;
    });
    return reply.status(201).send({ id, ...(await loadMap(db, bid)) });
  });

  // A finished drawing becomes a unit of its own on that floor: the unit and its outline in one step, or neither.
  // shape = a new drawing; shapeId = one that is on the map already, drawn for another unit until now.
  app.post('/api/v1/buildings/:code/map/units', { preHandler: allow(ROLES.property) }, async (req, reply) => {
    const { code } = params.parse(req.params);
    const b = z.object({
      unitNumber, sizeM2: z.number().min(1).nullable().optional(),   // not said: as drawn
      rentGross: z.number().min(0).default(0), shopType: z.enum(SHOP_TYPES).nullable().optional(),
      shape: drawing.optional(), shapeId: z.string().uuid().optional(), takeOff,
    }).refine((x) => !x.shape !== !x.shapeId, 'Send a new drawing (shape) or one that is on the map (shapeId)').parse(req.body);
    const bid = await buildingId(db, req.user.companyId, code), by = req.user.sub;
    const made = await withTx(db, async (tx) => {
      const old = b.shapeId ? (await tx.query('SELECT floor_key, points FROM unit_shape WHERE id = $1 AND building_id = $2 AND deleted_at IS NULL FOR UPDATE', [b.shapeId, bid])).rows[0] : null;
      if (b.shapeId && !old) throw new HttpError(404, 'not_found', 'Drawing not found');
      const floorKey: string = b.shape?.floorKey ?? old.floor_key;
      const floor = (await tx.query('SELECT id, name FROM floor WHERE building_id = $1 AND floor_key = $2 AND deleted_at IS NULL', [bid, floorKey])).rows[0];
      if (!floor) throw new HttpError(400, 'bad_floor', `Floor ${floorKey} is not in the app. Add it under Floors first.`);
      const unit = (await tx.query(
        `INSERT INTO unit (building_id, floor_id, unit_number, size_m2, rent_gross, shop_type, from_drawing) VALUES ($1,$2,$3,$4,$5,$6,true) RETURNING *`,
        [bid, floor.id, b.unitNumber, b.sizeM2 === undefined ? sizeOf(b.shape?.points ?? old.points) : b.sizeM2, b.rentGross, b.shopType ?? null])).rows[0];
      await audit(tx, by, 'unit', unit.id, 'create', undefined, unit);
      const id = b.shapeId ?? await drawShape(tx, bid, unit.id, b.shape!, true, by);
      if (b.shapeId) {
        await tx.query('UPDATE unit_shape SET unit_id = $2, drawn_only = true WHERE id = $1', [id, unit.id]);
        await audit(tx, by, 'unit_shape', id, 'update', undefined, { unitId: unit.id, drawnOnly: true });
      }
      await takeTheirPlace(tx, bid, code, id, b.takeOff, by);
      return { id, unit: { id: unit.id, unitNumber: unit.unit_number, floorKey, floorName: floor.name, sizeM2: unit.size_m2, rentGross: unit.rent_gross } };
    });
    return reply.status(201).send({ ...made, ...(await loadMap(db, bid)) });
  });

  app.put('/api/v1/buildings/:code/map/shapes/:id', { preHandler: allow(ROLES.property) }, async (req) => {
    const { code, id } = params.extend({ id: z.string().uuid() }).parse(req.params);
    const b = z.object({ unitId: z.string().uuid().optional(), kind: kindOf.optional(), points: points.optional(),
      height: z.number().positive().max(20).optional(), drawnOnly: z.boolean().optional() }).parse(req.body);
    const bid = await buildingId(db, req.user.companyId, code);
    await withTx(db, async (tx) => {
      if (b.unitId) await unitOfBuilding(tx, bid, b.unitId);
      const was = (await tx.query('SELECT unit_id, points, drawn_only FROM unit_shape WHERE id = $1 AND building_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, bid])).rows[0];
      if (!was) throw new HttpError(404, 'not_found', 'Shape not found');
      const moved = !!b.unitId && b.unitId !== was.unit_id;
      await tx.query(
        `UPDATE unit_shape SET unit_id = COALESCE($2, unit_id), kind = COALESCE($3, kind), points = COALESCE($4::jsonb, points),
                height = COALESCE($5, height), drawn_only = $6 WHERE id = $1`,
        [id, b.unitId ?? null, b.kind ?? null, b.points ? JSON.stringify(b.points) : null, b.height ?? null, b.drawnOnly ?? (was.drawn_only && !moved)]);
      // a unit made from this drawing keeps the size of the drawing, unless somebody typed another one
      if (b.points && was.drawn_only && !moved)
        await tx.query('UPDATE unit SET size_m2 = $2 WHERE id = $1 AND size_m2 IS NOT DISTINCT FROM $3::numeric', [was.unit_id, sizeOf(b.points), sizeOf(was.points)]);
      await audit(tx, req.user.sub, 'unit_shape', id, 'update', undefined, { ...b, points: b.points?.length });
    });
    return loadMap(db, bid);
  });

  // Undo of a deletion: the same drawing again, with its id
  app.post('/api/v1/buildings/:code/map/shapes/:id/restore', { preHandler: allow(ROLES.property) }, async (req) => {
    const { code, id } = params.extend({ id: z.string().uuid() }).parse(req.params);
    const bid = await buildingId(db, req.user.companyId, code);
    const r = await db.query('UPDATE unit_shape SET deleted_at = NULL WHERE id = $1 AND building_id = $2 AND deleted_at IS NOT NULL', [id, bid]);
    if (!r.rowCount) throw new HttpError(404, 'not_found', 'Shape not found');
    await audit(db, req.user.sub, 'unit_shape', id, 'restore', undefined, undefined);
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
