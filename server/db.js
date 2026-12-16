import pg from 'pg';
import { config } from './config.js';

// Return NUMERIC and COUNT(*) values as JavaScript numbers instead of strings.
pg.types.setTypeParser(1700, (v) => (v === null ? null : parseFloat(v)));
pg.types.setTypeParser(20, (v) => (v === null ? null : parseInt(v, 10)));

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  ssl: config.databaseSsl,
  max: config.databasePoolMax,
});
// A hosted database (Supabase) can drop idle connections; log it instead of crashing the server.
pool.on('error', (err) => console.error('Database connection error (will reconnect):', err.message));

/** Run a query and return all rows. `db` can be the pool or a transaction client. */
export async function many(text, params = [], db = pool) {
  const r = await db.query(text, params);
  return r.rows;
}

/** Run a query and return the first row, or null. */
export async function one(text, params = [], db = pool) {
  const r = await db.query(text, params);
  return r.rows[0] || null;
}

/** Run fn(client) inside a transaction. */
export async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
