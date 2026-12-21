import { DEFAULT_BUILDING } from './lib/defaults.js';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import { z } from 'zod';
import { allow, authRoutes, ROLES } from './auth.js';
import type { Db } from './db.js';
import { errorHandler, HttpError } from './errors.js';
import { ethToIso, isoToEth } from './lib/ethcal.js';
import { building3dRoutes } from './routes/building3d.js';
import { documentRoutes } from './routes/documents.js';
import { opsRoutes } from './routes/ops.js';
import { reportRoutes } from './routes/reports.js';
import { dashboardRoutes } from './routes/dashboard.js';
import { publicRoutes } from './routes/public.js';
import { smsRoutes, type Provider } from './routes/sms.js';
import { map3dRoutes } from './routes/map3d.js';
import { parkingRoutes } from './routes/parking.js';
import { paymentRoutes } from './routes/payments.js';
import { penaltyRoutes } from './routes/penalties.js';
import { propertyRoutes } from './routes/property.js';
import { tenantRoutes } from './routes/tenants.js';

export async function buildApp(opts: { db: Db; jwtSecret: string; companyCode: string; corsOrigin?: string; logger?: boolean; smsProvider?: Provider }) {
  const app = Fastify({ logger: opts.logger ?? false });
  await app.register(cors, { origin: opts.corsOrigin === '*' || !opts.corsOrigin ? true : opts.corsOrigin.split(',') });
  await app.register(jwt, { secret: opts.jwtSecret });
  app.setErrorHandler(errorHandler);

  app.get('/api/v1/health', async () => {
    await opts.db.query('SELECT 1');
    return { ok: true };
  });

  app.get('/api/v1/me', { preHandler: allow(ROLES.read) }, async (req) => {
    const { rows } = await opts.db.query(
      `SELECT c.code, c.name, c.currency, c.display_calendar AS "displayCalendar", CURRENT_DATE AS today FROM company c WHERE c.id = $1`,
      [req.user.companyId]);
    const b = await opts.db.query(
      `SELECT code, name FROM building WHERE company_id = $1 ORDER BY (code = $2) DESC, code LIMIT 1`, [req.user.companyId, DEFAULT_BUILDING]);
    return { user: req.user, company: rows[0], building: b.rows[0] ?? null, todayEth: isoToEth(rows[0].today).label };
  });

  // Calendar helper for clients that cannot convert locally
  app.get('/api/v1/calendar/convert', async (req) => {
    const q = z.object({
      gregorian: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      ey: z.coerce.number().int().optional(), em: z.coerce.number().int().optional(), ed: z.coerce.number().int().optional(),
    }).parse(req.query);
    if (q.gregorian) return { gregorian: q.gregorian, ethiopian: isoToEth(q.gregorian) };
    if (q.ey && q.em && q.ed) {
      try { return { gregorian: ethToIso(q.ey, q.em, q.ed) }; } catch (e) { throw new HttpError(400, 'validation', (e as Error).message); }
    }
    throw new HttpError(400, 'validation', 'Give gregorian=YYYY-MM-DD or ey, em, ed');
  });

  authRoutes(app, opts.db, opts.companyCode);
  propertyRoutes(app, opts.db);
  tenantRoutes(app, opts.db);
  paymentRoutes(app, opts.db);
  penaltyRoutes(app, opts.db);
  parkingRoutes(app, opts.db);
  building3dRoutes(app, opts.db);
  dashboardRoutes(app, opts.db);
  publicRoutes(app, opts.db, opts.companyCode);
  smsRoutes(app, opts.db, opts.smsProvider);
  map3dRoutes(app, opts.db);
  opsRoutes(app, opts.db);
  documentRoutes(app, opts.db);
  reportRoutes(app, opts.db);
  return app;
}
