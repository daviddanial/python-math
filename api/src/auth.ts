import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import type { Db } from './db.js';
import { HttpError } from './errors.js';

// 'visitor' = a future tenant who scanned a QR code (scripts: qr_access). It is NOT in any staff role list,
// so every staff endpoint answers 403; it can only use /api/v1/visitor/* (public, no personal data).
export type Role = 'admin' | 'manager' | 'accountant' | 'collector' | 'maintenance' | 'parking' | 'auditor' | 'visitor';
export interface AuthUser { sub: string; username: string; role: Role; companyId: string }

declare module '@fastify/jwt' {
  interface FastifyJWT { payload: AuthUser; user: AuthUser }
}

export const ROLES = {
  read: ['admin', 'manager', 'accountant', 'collector', 'maintenance', 'parking', 'auditor'],
  property: ['admin', 'manager'],
  money: ['admin', 'manager', 'accountant', 'collector'],
  penaltyRun: ['admin', 'manager', 'accountant'],
  penaltyDecide: ['admin', 'manager'],
  parking: ['admin', 'manager', 'parking'],
  admin: ['admin'],
  expense: ['admin', 'manager', 'accountant'],                 // record expenses, petty cash, purchases, government bills
  moneyView: ['admin', 'manager', 'accountant', 'auditor'],    // see those, the owners and the reports
  assets: ['admin', 'manager', 'maintenance'],                 // items, assignment / return, repairs
  documents: ['admin', 'manager', 'accountant', 'auditor'],    // open tenant documents (IDs, contracts: personal)
  visitorView: ['admin', 'manager', 'accountant', 'collector', 'maintenance', 'parking', 'auditor', 'visitor'],
} satisfies Record<string, Role[]>;

/** preHandler factory: verifies the JWT and the caller's role. */
export function allow(roles: readonly Role[]) {
  return async (req: FastifyRequest, _reply: FastifyReply) => {
    try { await req.jwtVerify(); } catch { throw new HttpError(401, 'unauthorized', 'Login required'); }
    if (!roles.includes(req.user.role)) throw new HttpError(403, 'forbidden', `Role ${req.user.role} cannot do this`);
  };
}

/** Production bootstrap: company, VAT 15%, default penalty rule and the building exist (no-op when seeded). */
export async function ensureCompany(db: Db, companyCode: string, companyName: string, buildingCode: string) {
  await db.query(`INSERT INTO company (code, name) VALUES ($1, $2) ON CONFLICT (code) DO NOTHING`, [companyCode, companyName]);
  await db.query(`INSERT INTO vat_rate SELECT id, DATE '2000-01-01', 0.15 FROM company WHERE code = $1 ON CONFLICT DO NOTHING`, [companyCode]);
  await db.query(`INSERT INTO penalty_rule (company_id) SELECT id FROM company WHERE code = $1 ON CONFLICT DO NOTHING`, [companyCode]);
  await db.query(`INSERT INTO building (company_id, code, name) SELECT id, $2, name FROM company WHERE code = $1 ON CONFLICT DO NOTHING`, [companyCode, buildingCode]);
}

export async function ensureAdmin(db: Db, companyCode: string, username: string, password: string) {
  if (!password) return;
  if (password.length < 10) throw new Error('ADMIN_PASSWORD must be at least 10 characters');
  const hash = await bcrypt.hash(password, 10);
  await db.query(
    `INSERT INTO app_user (company_id, username, full_name, password_hash, role)
     SELECT id, $2, 'Administrator', $3, 'admin' FROM company WHERE code = $1
     ON CONFLICT (company_id, username) DO NOTHING`,
    [companyCode, username, hash],
  );
}

export function authRoutes(app: FastifyInstance, db: Db, companyCode: string) {
  app.post('/api/v1/auth/login', async (req) => {
    const body = z.object({ username: z.string().min(1), password: z.string().min(1) }).parse(req.body);
    const { rows } = await db.query(
      `SELECT u.id, u.username, u.role, u.password_hash, u.company_id, u.full_name
         FROM app_user u JOIN company c ON c.id = u.company_id
        WHERE c.code = $2 AND u.username = $1 AND u.is_active`, [body.username, companyCode]);
    const u = rows[0];
    if (!u || !(await bcrypt.compare(body.password, u.password_hash))) throw new HttpError(401, 'bad_credentials', 'Wrong username or password');
    const token = app.jwt.sign({ sub: u.id, username: u.username, role: u.role, companyId: u.company_id }, { expiresIn: '12h' });
    return { token, user: { id: u.id, username: u.username, fullName: u.full_name, role: u.role } };
  });

  // QR code login for future tenants: exchanges a qr_access token for a short read-only "visitor" session.
  app.post('/api/v1/auth/qr', async (req) => {
    const { token } = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{24,64}$/) }).parse(req.body);
    const { rows } = await db.query(
      `UPDATE qr_access q SET uses = uses + 1, last_used_at = now()
         FROM company c
        WHERE q.token = $1 AND c.id = q.company_id AND c.code = $2 AND q.revoked_at IS NULL AND (q.expires_at IS NULL OR q.expires_at > now())
        RETURNING q.id, q.company_id, c.name`, [token, companyCode]);
    if (!rows[0]) throw new HttpError(401, 'bad_qr', 'This QR code is not valid any more. Ask the mall office for a new one.');
    const jwtToken = app.jwt.sign({ sub: rows[0].id, username: 'visitor', role: 'visitor', companyId: rows[0].company_id }, { expiresIn: '4h' });
    return { token: jwtToken, role: 'visitor', company: { name: rows[0].name } };
  });

  app.post('/api/v1/users', { preHandler: allow(ROLES.admin) }, async (req, reply) => {
    const body = z.object({
      username: z.string().regex(/^[a-z0-9._-]{3,32}$/), fullName: z.string().min(1),
      password: z.string().min(10), role: z.enum(['admin', 'manager', 'accountant', 'collector', 'maintenance', 'parking', 'auditor']),
    }).parse(req.body);
    const { rows } = await db.query(
      `INSERT INTO app_user (company_id, username, full_name, password_hash, role) VALUES ($1,$2,$3,$4,$5) RETURNING id, username, role`,
      [req.user.companyId, body.username, body.fullName, await bcrypt.hash(body.password, 10), body.role]);
    return reply.status(201).send(rows[0]);
  });
}
