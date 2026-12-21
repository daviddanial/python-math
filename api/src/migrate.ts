import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Db } from './db.js';

/** Applies db/migrations/*.sql (and db/seed/*.sql when seedTestData) in name order, each once. Files record themselves in schema_migration. */
export async function migrate(db: Db, dir: string, seedTestData: boolean, log: (m: string) => void = console.log) {
  const hasTable = (await db.query(`SELECT to_regclass('public.schema_migration') AS t`)).rows[0].t !== null;
  const done = new Set<string>(hasTable ? (await db.query('SELECT version FROM schema_migration')).rows.map((r) => r.version) : []);
  const groups = ['migrations', ...(seedTestData ? ['seed'] : [])];
  for (const g of groups) {
    const files = (await readdir(path.join(dir, g))).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files) {
      const version = f.replace(/\.sql$/, '');
      if (done.has(version)) continue;
      if (g === 'seed') {
        const has = await db.query(`SELECT 1 FROM company LIMIT 1`);
        if (has.rowCount) { log(`skip seed ${f}: database already has data`); continue; }
      }
      log(`applying ${g}/${f}`);
      await db.query(await readFile(path.join(dir, g, f), 'utf8'));
    }
  }
}
