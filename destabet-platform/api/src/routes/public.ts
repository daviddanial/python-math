import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { allow, ROLES } from '../auth.js';
import { audit, type Db } from '../db.js';
import { HttpError } from '../errors.js';
import { loadMap } from './map3d.js';
import { DEFAULT_BUILDING } from '../lib/defaults.js';

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;

/** Checks the file really is the image type it claims (magic bytes), so nothing else can be served from the login page. */
export function sniffImage(b: Buffer): (typeof PHOTO_TYPES)[number] | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

async function companyIdByCode(db: Db, code: string): Promise<string> {
  const { rows } = await db.query('SELECT id FROM company WHERE code = $1', [code]);
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Company not set up yet');
  return rows[0].id;
}

/**
 * Public (no login): login-page branding and photos.
 * Admin: login photos, public profile, QR codes for future tenants.
 * Visitor (QR) and staff: the "available shops" overview — public information only, never tenant names, phones or balances.
 */
export function publicRoutes(app: FastifyInstance, db: Db, companyCode: string) {
  app.get('/api/v1/public/branding', async () => {
    const cid = await companyIdByCode(db, companyCode);
    const c = (await db.query(
      `SELECT c.name, p.tagline, COALESCE(p.login_show_3d, true) AS "show3d", COALESCE(p.theme, 'glass') AS theme,
              COALESCE(p.button_style, 'tonal') AS "buttonStyle",
              COALESCE(p.tag_style, 'dash') AS "tagStyle", COALESCE(p.density, 'compact') AS density
         FROM company c LEFT JOIN company_profile p ON p.company_id = c.id WHERE c.id = $1`, [cid])).rows[0];
    const b = (await db.query(`SELECT id, code, name FROM building WHERE company_id = $1 ORDER BY (code = $2) DESC, code LIMIT 1`, [cid, DEFAULT_BUILDING])).rows[0];
    // One login slide is the 3D building: shape only (merged/hidden pieces, drawn shapes), no status colours, nothing personal.
    const m = b && c.show3d ? (await db.query(
      `SELECT url, geometry_source AS "geometrySource" FROM model_asset WHERE building_id = $1 AND is_active`, [b.id])).rows[0] : null;
    const photos = (await db.query(
      `SELECT position, caption, extract(epoch FROM updated_at)::bigint AS v FROM login_photo WHERE company_id = $1 ORDER BY position`, [cid])).rows;
    return {
      company: { name: c.name, tagline: c.tagline ?? null },
      look: { theme: c.theme, buttonStyle: c.buttonStyle, tagStyle: c.tagStyle, density: c.density },   // Settings → Look
      building: b ? { code: b.code, name: b.name } : null,
      model: m ? { ...m, map: await loadMap(db, b.id) } : null,
      photos: photos.map((p) => ({ position: p.position, caption: p.caption, url: `/api/v1/public/photos/${p.position}?v=${p.v}` })),
    };
  });

  app.get('/api/v1/public/photos/:position', async (req, reply) => {
    const { position } = z.object({ position: z.coerce.number().int().min(1).max(3) }).parse(req.params);
    const cid = await companyIdByCode(db, companyCode);
    const { rows } = await db.query('SELECT content_type, data FROM login_photo WHERE company_id = $1 AND position = $2', [cid, position]);
    if (!rows[0]) throw new HttpError(404, 'not_found', 'No photo');
    return reply.header('content-type', rows[0].content_type).header('cache-control', 'public, max-age=300')
      .header('x-content-type-options', 'nosniff').send(rows[0].data);
  });

  // ---- admin settings -------------------------------------------------------------------------------------------
  app.put('/api/v1/settings/login-photos/:position', { preHandler: allow(ROLES.admin), bodyLimit: 5 * 1024 * 1024 }, async (req) => {
    const { position } = z.object({ position: z.coerce.number().int().min(1).max(3) }).parse(req.params);
    const b = z.object({ dataBase64: z.string().min(16), caption: z.string().trim().max(120).nullable().optional() }).parse(req.body);
    const data = Buffer.from(b.dataBase64, 'base64');
    if (data.length > MAX_PHOTO_BYTES) throw new HttpError(400, 'validation', 'Photo is larger than 3 MB — resize it first');
    const type = sniffImage(data);
    if (!type) throw new HttpError(400, 'validation', 'Only JPEG, PNG or WebP photos');
    await db.query(
      `INSERT INTO login_photo (company_id, position, content_type, data, caption) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (company_id, position) DO UPDATE SET content_type = EXCLUDED.content_type, data = EXCLUDED.data,
         caption = EXCLUDED.caption, updated_at = now()`, [req.user.companyId, position, type, data, b.caption ?? null]);
    await audit(db, req.user.sub, 'login_photo', position, 'upload', undefined, { bytes: data.length, type, caption: b.caption ?? null });
    return { ok: true, position, bytes: data.length, contentType: type };
  });

  app.delete('/api/v1/settings/login-photos/:position', { preHandler: allow(ROLES.admin) }, async (req, reply) => {
    const { position } = z.object({ position: z.coerce.number().int().min(1).max(3) }).parse(req.params);
    await db.query('DELETE FROM login_photo WHERE company_id = $1 AND position = $2', [req.user.companyId, position]);
    await audit(db, req.user.sub, 'login_photo', position, 'delete', undefined, undefined);
    return reply.status(204).send();
  });

  app.get('/api/v1/settings/profile', { preHandler: allow(ROLES.admin) }, async (req) => {
    const { rows } = await db.query(
      `SELECT tagline, contact_phone AS "contactPhone", contact_note AS "contactNote", login_show_3d AS "loginShow3d",
              visitor_show_rent AS "visitorShowRent" FROM company_profile WHERE company_id = $1`, [req.user.companyId]);
    return rows[0] ?? { tagline: null, contactPhone: null, contactNote: null, loginShow3d: true, visitorShowRent: false };
  });

  app.put('/api/v1/settings/profile', { preHandler: allow(ROLES.admin) }, async (req) => {
    const b = z.object({
      tagline: z.string().trim().max(160).nullable(),
      contactPhone: z.string().trim().regex(/^(\+2519|\+2517|\+2511|09|07|01)[0-9]{8}$/, 'Phone like 0911234567 or +251911234567').nullable(),
      contactNote: z.string().trim().max(300).nullable(),
      loginShow3d: z.boolean().default(true),        // a 3D slide on the login page
      visitorShowRent: z.boolean().default(false),   // rent on the QR page (default: "Call for price")
    }).parse(req.body);
    const blank = (s: string | null) => (s === '' ? null : s);
    await db.query(
      `INSERT INTO company_profile (company_id, tagline, contact_phone, contact_note, login_show_3d, visitor_show_rent) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (company_id) DO UPDATE SET tagline = $2, contact_phone = $3, contact_note = $4, login_show_3d = $5,
         visitor_show_rent = $6, updated_at = now()`,
      [req.user.companyId, blank(b.tagline), blank(b.contactPhone), blank(b.contactNote), b.loginShow3d, b.visitorShowRent]);
    await audit(db, req.user.sub, 'company_profile', req.user.companyId, 'update', undefined, b);
    return { ok: true };
  });

  // Look of the app for everyone: building-coloured themes and button style (design/theme-picker.html).
  app.put('/api/v1/settings/look', { preHandler: allow(ROLES.admin) }, async (req) => {
    const b = z.object({
      theme: z.enum(['classic', 'glass', 'copper_night', 'aluminium', 'green_band']),
      buttonStyle: z.enum(['solid', 'tonal', 'ghost']),
      tagStyle: z.enum(['dash', 'pill', 'dot', 'solid']).optional(),   // optional: older app versions send only the two above
      density: z.enum(['compact', 'comfy']).optional(),
    }).parse(req.body);
    const { rows } = await db.query(
      `INSERT INTO company_profile (company_id, theme, button_style, tag_style, density)
       VALUES ($1, $2, $3, COALESCE($4, 'dash'), COALESCE($5, 'compact'))
       ON CONFLICT (company_id) DO UPDATE SET theme = $2, button_style = $3, tag_style = COALESCE($4, company_profile.tag_style),
              density = COALESCE($5, company_profile.density), updated_at = now()
       RETURNING tag_style AS "tagStyle", density`, [req.user.companyId, b.theme, b.buttonStyle, b.tagStyle ?? null, b.density ?? null]);
    await audit(db, req.user.sub, 'company_profile', req.user.companyId, 'look', undefined, b);
    return { ok: true, theme: b.theme, buttonStyle: b.buttonStyle, ...rows[0] };
  });

  app.get('/api/v1/qr-access', { preHandler: allow(ROLES.admin) }, async (req) => {
    const { rows } = await db.query(
      `SELECT id, label, token, created_at AS "createdAt", expires_at AS "expiresAt", revoked_at AS "revokedAt", uses, last_used_at AS "lastUsedAt"
         FROM qr_access WHERE company_id = $1 ORDER BY created_at DESC`, [req.user.companyId]);
    return rows;
  });

  app.post('/api/v1/qr-access', { preHandler: allow(ROLES.admin) }, async (req, reply) => {
    const b = z.object({ label: z.string().trim().min(1).max(80), expiresAt: z.string().datetime({ offset: true }).nullable().optional() }).parse(req.body);
    const token = randomBytes(24).toString('base64url');   // 32 chars, unguessable
    const { rows } = await db.query(
      `INSERT INTO qr_access (company_id, label, token, created_by, expires_at) VALUES ($1,$2,$3,$4,$5)
       RETURNING id, label, token, created_at AS "createdAt", expires_at AS "expiresAt", uses`,
      [req.user.companyId, b.label, token, req.user.sub, b.expiresAt ?? null]);
    await audit(db, req.user.sub, 'qr_access', rows[0].id, 'create', undefined, { label: b.label, expiresAt: b.expiresAt ?? null });
    return reply.status(201).send(rows[0]);
  });

  app.post('/api/v1/qr-access/:id/revoke', { preHandler: allow(ROLES.admin) }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { rows } = await db.query(
      `UPDATE qr_access SET revoked_at = now() WHERE id = $1 AND company_id = $2 AND revoked_at IS NULL RETURNING id`, [id, req.user.companyId]);
    if (!rows[0]) throw new HttpError(404, 'not_found', 'QR code not found or already revoked');
    await audit(db, req.user.sub, 'qr_access', id, 'revoke', undefined, undefined);
    return { ok: true };
  });

  // ---- visitor (QR) + staff: "available shops" ---------------------------------------------------------------------
  app.get('/api/v1/visitor/overview', { preHandler: allow(ROLES.visitorView) }, async (req) => {
    const cid = req.user.companyId;
    const c = (await db.query(
      `SELECT c.name, p.tagline, p.contact_phone AS "contactPhone", p.contact_note AS "contactNote",
              COALESCE(p.visitor_show_rent, false) AS "showRent"
         FROM company c LEFT JOIN company_profile p ON p.company_id = c.id WHERE c.id = $1`, [cid])).rows[0];
    const b = (await db.query(`SELECT id, code, name FROM building WHERE company_id = $1 ORDER BY (code = $2) DESC, code LIMIT 1`, [cid, DEFAULT_BUILDING])).rows[0];
    if (!b) throw new HttpError(404, 'not_found', 'No building yet');
    const model = (await db.query(
      `SELECT url, version, geometry_source AS "geometrySource" FROM model_asset WHERE building_id = $1 AND is_active`, [b.id])).rows[0] ?? null;
    // Only free units carry size and rent; everything else is just "not available". No tenant data at all (the kind of shop is what anybody passing by sees).
    const units = (await db.query(
      `SELECT s.unit_number AS "unitNumber", f.floor_key AS "floorKey", f.name AS "floorName", (s.status = 'free') AS available,
              CASE WHEN s.status = 'free' THEN u.size_m2 END AS "sizeM2",
              CASE WHEN s.status = 'free' AND $2 THEN u.rent_gross END AS "rentWithVat", u.shop_type AS "shopType"
         FROM unit_status s JOIN unit u ON u.id = s.id JOIN floor f ON f.id = s.floor_id
        WHERE s.building_id = $1 AND f.deleted_at IS NULL ORDER BY f.sort_order, s.unit_number`, [b.id, c.showRent])).rows;
    const floors = (await db.query(
      `SELECT f.floor_key AS "floorKey", f.name, count(s.id)::int AS total, count(s.id) FILTER (WHERE s.status = 'free')::int AS free
         FROM floor f LEFT JOIN unit_status s ON s.floor_id = f.id
        WHERE f.building_id = $1 AND f.deleted_at IS NULL GROUP BY f.id ORDER BY f.sort_order`, [b.id])).rows;
    const t = (await db.query(
      `SELECT free_minutes AS "freeMinutes", first_hour AS "firstHour", per_extra_hour AS "perExtraHour", daily_max AS "dailyMax",
              capacity, telebirr_merchant AS "telebirrMerchant" FROM parking_tariff WHERE company_id = $1`, [cid])).rows[0] ?? null;
    return {
      company: { name: c.name, tagline: c.tagline ?? null, contactPhone: c.contactPhone ?? null, contactNote: c.contactNote ?? null, showRent: c.showRent },
      building: { code: b.code, name: b.name }, model, floors, units,
      map: await loadMap(db, b.id), // merged / hidden pieces and drawn shapes: unit numbers only
      parking: t && t.firstHour !== null ? t : null,
    };
  });
}
