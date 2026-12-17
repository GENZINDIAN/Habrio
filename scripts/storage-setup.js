// Creates the private bucket where photos are kept in Supabase Storage. Needs SUPABASE_SECRET_KEY in .env
// (Supabase → Project Settings → API Keys → secret key). Safe to run again.   npm run storage:setup
import { ensureBucket } from '../server/lib/storage.js';

try {
  console.log(`✓ Photo storage: ${await ensureBucket()}`);
} catch (err) {
  console.error(`✗ ${err.message}`);
  process.exit(1);
}
