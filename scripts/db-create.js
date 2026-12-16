// Creates the Habrio database named in DATABASE_URL if it does not exist yet.
// For a hosted database (Supabase) the database already exists: this only checks that it can be reached.
import pg from 'pg';
import { config, isLocalDb } from '../server/config.js';

const target = new URL(config.databaseUrl);

if (!isLocalDb) {
  const client = new pg.Client({ connectionString: config.databaseUrl, ssl: config.databaseSsl });
  try {
    await client.connect();
    const r = await client.query('SELECT current_database() AS db, version() AS v');
    console.log(`✓ Connected to hosted database "${r.rows[0].db}" at ${target.hostname}`);
  } catch (err) {
    console.error('\n✗ Could not connect to the hosted database at', target.host);
    console.error('  ', err.message);
    console.error('  Check DATABASE_URL in .env: the Supabase "Session pooler" connection string, with your');
    console.error('  database password in place of [YOUR-PASSWORD] (special characters must be URL-encoded).\n');
    process.exit(1);
  } finally {
    await client.end().catch(() => {});
  }
  process.exit(0);
}

const dbName = decodeURIComponent(target.pathname.replace(/^\//, '')) || 'habrio';
const adminUrl = new URL(config.databaseUrl);
adminUrl.pathname = '/postgres';

const client = new pg.Client({ connectionString: adminUrl.toString(), ssl: config.databaseSsl });
try {
  await client.connect();
} catch (err) {
  console.error('\n✗ Could not connect to Postgres at', adminUrl.host);
  console.error('  ', err.message);
  console.error('  Is Postgres running? (Postgres.app: open it and press Start.) Is DATABASE_URL in .env correct?\n');
  process.exit(1);
}
const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
if (exists.rowCount) {
  console.log(`✓ Database "${dbName}" already exists`);
} else {
  await client.query(`CREATE DATABASE "${dbName.replace(/"/g, '')}"`);
  console.log(`✓ Created database "${dbName}"`);
}
await client.end();
