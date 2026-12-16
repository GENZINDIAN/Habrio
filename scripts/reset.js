// DANGER: deletes ALL Habrio data in the database (testing only).
// A hosted database (Supabase) is only wiped with FORCE_RESET=yes, e.g. `FORCE_RESET=yes npm run db:reset`.
import { pool } from '../server/db.js';
import { isLocalDb } from '../server/config.js';

if (!isLocalDb && process.env.FORCE_RESET !== 'yes') {
  console.error('Refusing to reset a database that is not on this computer. Set FORCE_RESET=yes to override.');
  process.exit(1);
}
if (isLocalDb) {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
} else {
  // Supabase: keep the public schema (and the access rules Supabase set on it); drop only the tables in it.
  const { rows } = await pool.query(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tableowner = current_user");
  if (rows.length) {
    await pool.query(`DROP TABLE ${rows.map((r) => `public."${r.tablename}"`).join(', ')} CASCADE`);
  }
}
console.log('✓ Wiped the database (all tables dropped)');
await pool.end();
