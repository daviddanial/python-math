// Tenant documents: contract, ID, trade licence, TIN certificate … uploaded when renting starts (and later).
// Stored in the database like the login photos, so the nightly backup includes them. PDFs and photos only.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { allow, ROLES } from '../auth.js';
import { audit, type Db, withTx } from '../db.js';
import { HttpError } from '../errors.js';
import { sniffImage } from './public.js';

export const DOC_TYPES = ['contract', 'id_card', 'trade_license', 'tin_certificate', 'vat_certificate', 'handover', 'photo', 'other'] as const;
export const MAX_DOC_BYTES = 10 * 1024 * 1024;

/** PDF or a photo, by the file's first bytes (never by its name). */
export function sniffDocument(b: Buffer): 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (b.length > 5 && b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return sniffImage(b);
}

const safeName = (n: string) => n.replace(/[\\/:*?"<>|\r\n\t]+/g, '_').replace(/^\.+/, '').slice(0, 120) || 'document';

export function documentRoutes(app: FastifyInstance, db: Db) {
  app.get('/api/v1/tenants/:id/documents', { preHandler: allow(ROLES.documents) }, async (req) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const { rows } = await db.query(
      `SELECT d.id, d.doc_type AS "docType", d.file_name AS "fileName", d.content_type AS "contentType", d.bytes, d.note,
              d.expires_on AS "expiresOn", d.lease_id AS "leaseId", u.unit_number AS "unitNumber", d.uploaded_at AS "uploadedAt",
              us.full_name AS "uploadedBy", (d.expires_on IS NOT NULL AND d.expires_on < CURRENT_DATE) AS expired
         FROM document d JOIN tenant t ON t.id = d.tenant_id LEFT JOIN lease l ON l.id = d.lease_id LEFT JOIN unit u ON u.id = l.unit_id
         LEFT JOIN app_user us ON us.id = d.uploaded_by
        WHERE d.tenant_id = $1 AND t.company_id = $2 AND d.deleted_at IS NULL
        ORDER BY d.uploaded_at DESC`, [id, req.user.companyId]);
    return rows;
  });

  // JSON with base64 (same as the login photos): photos are re-encoded in the browser first (no GPS), PDFs go as they are.
  app.post('/api/v1/tenants/:id/documents', { preHandler: allow(ROLES.property), bodyLimit: Math.ceil(MAX_DOC_BYTES * 1.4) + 4096 }, async (req, reply) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const b = z.object({
      docType: z.enum(DOC_TYPES), fileName: z.string().trim().min(1).max(200), dataBase64: z.string().min(8),
      leaseId: z.number().int().nullable().optional(), note: z.string().trim().max(300).nullable().optional(),
      expiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    }).parse(req.body);
    const data = Buffer.from(b.dataBase64, 'base64');
    if (data.length > MAX_DOC_BYTES) throw new HttpError(413, 'too_large', 'File is larger than 10 MB. Scan at a lower resolution or split it.');
    const type = sniffDocument(data);
    if (!type) throw new HttpError(415, 'unsupported_type', 'Only PDF, JPEG, PNG or WebP files');
    const out = await withTx(db, async (tx) => {
      const t = await tx.query('SELECT 1 FROM tenant WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, req.user.companyId]);
      if (!t.rowCount) throw new HttpError(404, 'not_found', 'Tenant not found');
      let unitId: string | null = null;
      if (b.leaseId) {
        const l = (await tx.query('SELECT unit_id FROM lease WHERE id = $1 AND tenant_id = $2', [b.leaseId, id])).rows[0];
        if (!l) throw new HttpError(404, 'not_found', 'Lease not found for this tenant');
        unitId = l.unit_id;
      }
      const { rows } = await tx.query(
        `INSERT INTO document (company_id, tenant_id, lease_id, unit_id, doc_type, file_name, content_type, bytes, data, note, expires_on, uploaded_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id, doc_type AS "docType", file_name AS "fileName", bytes`,
        [req.user.companyId, id, b.leaseId ?? null, unitId, b.docType, safeName(b.fileName), type, data.length, data, b.note ?? null, b.expiresOn ?? null, req.user.sub]);
      await audit(tx, req.user.sub, 'document', rows[0].id, 'upload', undefined, { tenantId: id, docType: b.docType, fileName: rows[0].fileName, bytes: data.length });
      return rows[0];
    });
    return reply.status(201).send(out);
  });

  // The file itself. The web app fetches it with the login token and opens it as a blob (never a public link).
  app.get('/api/v1/documents/:id/file', { preHandler: allow(ROLES.documents) }, async (req, reply) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const { rows } = await db.query(
      `SELECT d.file_name, d.content_type, d.data FROM document d JOIN tenant t ON t.id = d.tenant_id
        WHERE d.id = $1 AND t.company_id = $2 AND d.deleted_at IS NULL AND d.data IS NOT NULL`, [id, req.user.companyId]);
    if (!rows[0]) throw new HttpError(404, 'not_found', 'Document not found');
    await audit(db, req.user.sub, 'document', id, 'open', undefined, undefined);   // who looked at personal papers
    return reply.header('content-type', rows[0].content_type).header('cache-control', 'private, no-store')
      .header('x-content-type-options', 'nosniff')
      .header('content-disposition', `inline; filename="${encodeURIComponent(rows[0].file_name)}"`).send(rows[0].data);
  });

  app.delete('/api/v1/documents/:id', { preHandler: allow(ROLES.property) }, async (req, reply) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const { rowCount } = await db.query(
      `UPDATE document d SET deleted_at = now() FROM tenant t WHERE d.id = $1 AND t.id = d.tenant_id AND t.company_id = $2 AND d.deleted_at IS NULL`,
      [id, req.user.companyId]);
    if (!rowCount) throw new HttpError(404, 'not_found', 'Document not found');
    await audit(db, req.user.sub, 'document', id, 'soft_delete', undefined, undefined);
    return reply.status(204).send();
  });
}
