import { buildApp } from './app.js';
import { ensureAdmin, ensureCompany } from './auth.js';
import { config } from './config.js';
import { createPool } from './db.js';
import { migrate } from './migrate.js';
import { startSmsScheduler } from './routes/sms.js';

const db = createPool(config.databaseUrl);

// Wait for Postgres (docker compose may start us first)
for (let i = 0; ; i++) {
  try { await db.query('SELECT 1'); break; } catch (e) {
    if (i >= 30) throw e;
    await new Promise((r) => setTimeout(r, 2000));
  }
}
await migrate(db, config.migrationsDir, config.seedTestData);
await ensureCompany(db, config.companyCode, config.companyName, config.buildingCode);
await ensureAdmin(db, config.companyCode, config.adminUsername, config.adminPassword);

const app = await buildApp({ db, jwtSecret: config.jwtSecret, companyCode: config.companyCode, corsOrigin: config.corsOrigin, logger: true });
await app.listen({ host: '0.0.0.0', port: config.port });
const stopSms = startSmsScheduler(db, app.log); // daily rent reminders (Settings → SMS reminders)

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => { stopSms(); await app.close(); await db.end(); process.exit(0); });
}
