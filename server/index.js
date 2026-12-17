// Habrio on this computer: the app (server/app.js) listening on PORT, 3001 by default.
// The hosted version on Vercel serves the same app through api/index.js instead.
import app from './app.js';
import { config } from './config.js';
import { pool } from './db.js';

const server = app.listen(config.port, async () => {
  try {
    await pool.query('SELECT 1 FROM users LIMIT 1');
  } catch (err) {
    console.error('\n✗ Database problem:', err.message);
    console.error('  Did you run `npm run setup`? Is Postgres running?\n');
  }
  console.log(`\n  Habrio is running →  http://localhost:${config.port}`);
  console.log(`  AI: ${config.aiLabel || 'no VERTEX_PROJECT or GEMINI_API_KEY in .env, using simple keyword matching'}`);
  console.log(`  OTP: ${config.otpDevMode ? 'dev mode, code is always 123456' : 'live'}`);
  console.log(`  Photos: ${config.useStorage ? `Supabase Storage (bucket "${config.storageBucket}")` : 'the uploads/ folder'}${config.sitePassword ? '\n  Access code: on (SITE_PASSWORD)' : ''}\n`);
});
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n✗ Port ${config.port} is already in use. Close the other Habrio window, or set PORT=3002 in .env.\n`);
    process.exit(1);
  }
  throw err;
});
