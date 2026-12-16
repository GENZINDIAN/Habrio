// Applies every SQL file in db/migrations that has not run yet, in name order.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, isLocalDb } from '../server/config.js';
import { pool } from '../server/db.js';

const dir = path.join(ROOT, 'db', 'migrations');
await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
  name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
const done = new Set((await pool.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
let applied = 0;
for (const file of files) {
  if (done.has(file)) continue;
  const sql = fs.readFileSync(path.join(dir, file), 'utf8');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(sql);
    await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    await client.query('COMMIT');
    console.log(`✓ Applied ${file}`);
    applied++;
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(`✗ Migration ${file} failed: ${err.message}`);
    process.exit(1);
  } finally {
    client.release();
  }
}
if (!applied) console.log('✓ Database schema is up to date');

// Supabase exposes every table in `public` through its REST API (with the public "anon" key) unless
// Row Level Security is on. Habrio talks to the database only from its own server, as the table owner,
// which RLS does not restrict. So switch RLS on, with no policies: the REST API then sees no rows.
if (!isLocalDb) {
  const { rows } = await pool.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity AND pg_get_userbyid(c.relowner) = current_user`);
  for (const r of rows) await pool.query(`ALTER TABLE public."${r.relname}" ENABLE ROW LEVEL SECURITY`);
  if (rows.length) console.log(`✓ Locked ${rows.length} table(s) against Supabase's public REST API (row level security on)`);
}
await pool.end();
