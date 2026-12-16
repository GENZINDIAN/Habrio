// Reads settings from the .env file in the project folder (see .env.example).
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fromFile = dotenv.config({ path: path.join(ROOT, '.env'), quiet: true }).parsed || {};
// For Gemini settings .env wins, so an old key exported in the shell (e.g. ~/.zshrc) can't replace it.
const gemini = (name) => (fromFile[name] || process.env[name] || '').trim();

// Database: a local Postgres or a hosted one (Supabase). Any database not on this computer is reached over SSL.
const rawDbUrl = (process.env.DATABASE_URL || 'postgres://localhost:5432/habrio_app').trim();
let dbUrl;
try {
  dbUrl = new URL(rawDbUrl);
} catch {
  throw new Error('DATABASE_URL in .env is not a valid address. Paste the Supabase connection string again, and if your '
    + 'database password has special characters (@ : / ? # [ ] %), URL-encode them or pick a password without them.');
}
// SSL is set below, not in the URL: newer `pg` reads sslmode=require as "verify against the system CAs",
// which fails for Supabase (its certificate is signed by Supabase's own CA).
dbUrl.searchParams.delete('sslmode');
export const isLocalDb = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(dbUrl.hostname);

function dbSsl() {
  const mode = (process.env.DATABASE_SSL || (isLocalDb ? 'off' : 'on')).toLowerCase();
  if (mode === 'off' || mode === 'false') return false;
  // Supabase: Database Settings → SSL Configuration → Download certificate, then set DATABASE_SSL_CA to its path
  // to verify the server. Without it the connection is still encrypted, but the server certificate is not checked.
  const caPath = (process.env.DATABASE_SSL_CA || '').trim();
  if (caPath) return { ca: fs.readFileSync(path.resolve(ROOT, caPath), 'utf8'), rejectUnauthorized: true };
  return { rejectUnauthorized: false };
}

export const config = {
  port: Number(process.env.PORT || 3001),
  databaseUrl: dbUrl.toString(),
  databaseSsl: dbSsl(),
  // Supabase's free-tier pooler allows only a few connections per project; keep this small.
  databasePoolMax: Number(process.env.DATABASE_POOL_MAX || (isLocalDb ? 10 : 5)),
  jwtSecret: process.env.JWT_SECRET || 'dev-only-secret-change-me',
  geminiKey: gemini('GEMINI_API_KEY'),
  geminiModel: gemini('GEMINI_MODEL') || 'gemini-3.6-flash',
  // Vertex AI (Gemini billed to a Google Cloud project). Used when VERTEX_PROJECT is set; otherwise GEMINI_API_KEY.
  vertexProject: gemini('VERTEX_PROJECT'),
  vertexLocation: gemini('VERTEX_LOCATION') || 'global',
  // The Google login Habrio uses for Vertex AI. Default: the one `npm run vertex:login` saves in this folder.
  vertexCredentials: path.resolve(ROOT, gemini('VERTEX_CREDENTIALS') || '.gcloud/application_default_credentials.json'),
  // In OTP dev mode no SMS is sent: the code is always 123456 and is shown on screen.
  otpDevMode: (process.env.OTP_DEV_MODE ?? 'true').toLowerCase() === 'true',
  uploadDir: path.join(ROOT, 'uploads'),
  // Description of the AI connection, for logs and the health check.
  get aiProvider() { return this.vertexProject ? 'vertex' : this.geminiKey ? 'gemini-api' : null; },
  get aiLabel() {
    return this.aiProvider === 'vertex' ? `Gemini on Vertex AI (${this.geminiModel}, project ${this.vertexProject})`
      : this.aiProvider === 'gemini-api' ? `Gemini API (${this.geminiModel})` : null;
  },
  clientDist: path.join(ROOT, 'client', 'dist'),
};
