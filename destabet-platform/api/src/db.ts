import pg from 'pg';

// Return DATE columns as 'YYYY-MM-DD' strings and NUMERIC as numbers (amounts fit safely in a double).
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(1700, (v) => Number(v));
pg.types.setTypeParser(20, (v) => Number(v)); // bigint ids

export function createPool(connectionString: string) {
  // Every "today" in SQL (CURRENT_DATE) is an Addis Ababa business date.
  return new pg.Pool({ connectionString, options: '-c timezone=Africa/Addis_Ababa', max: 10 });
}

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

export async function withTx<T>(pool: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

export async function audit(tx: Tx | Db, actor: string | null, entity: string, entityId: string | number, action: string, before: unknown, after: unknown) {
  await tx.query(
    'INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES ($1,$2,$3,$4,$5,$6)',
    [actor, entity, String(entityId), action, before === undefined ? null : JSON.stringify(before), after === undefined ? null : JSON.stringify(after)],
  );
}
