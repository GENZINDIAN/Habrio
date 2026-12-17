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

// Supabase project address, for photo storage: set it, or it is worked out from a Supabase DATABASE_URL
// (user "postgres.<project-ref>").
const supabaseRef = /^postgres\.([a-z0-9]+)$/.exec(decodeURIComponent(dbUrl.username || ''))?.[1];
const onVercel = Boolean(process.env.VERCEL);
const DEV_JWT_SECRET = 'dev-only-secret-change-me';

export const config = {
  port: Number(process.env.PORT || 3001),
  // Running as a hosted test version on Vercel (set by Vercel itself)
  onVercel,
  databaseUrl: dbUrl.toString(),
  databaseSsl: dbSsl(),
  // Supabase's free-tier pooler allows only a few connections per project; keep this small.
  databasePoolMax: Number(process.env.DATABASE_POOL_MAX || (isLocalDb ? 10 : 5)),
  jwtSecret: process.env.JWT_SECRET || DEV_JWT_SECRET,
  geminiKey: gemini('GEMINI_API_KEY'),
  geminiModel: gemini('GEMINI_MODEL') || 'gemini-3.6-flash',
  // Vertex AI (Gemini billed to a Google Cloud project). Used when VERTEX_PROJECT is set; otherwise GEMINI_API_KEY.
  vertexProject: gemini('VERTEX_PROJECT'),
  vertexLocation: gemini('VERTEX_LOCATION') || 'global',
  // The Google login Habrio uses for Vertex AI. Default: the one `npm run vertex:login` saves in this folder.
  vertexCredentials: path.resolve(ROOT, gemini('VERTEX_CREDENTIALS') || '.gcloud/application_default_credentials.json'),
  // Or the login itself, as text: a service account key (JSON, or the JSON in base64). Used on Vercel, where
  // there is no key file. It wins over VERTEX_CREDENTIALS when both are set.
  vertexCredentialsJson: gemini('VERTEX_CREDENTIALS_JSON'),
  // In OTP dev mode no SMS is sent: the code is always 123456 and is shown on screen.
  otpDevMode: (process.env.OTP_DEV_MODE ?? 'true').toLowerCase() === 'true',
  uploadDir: path.join(ROOT, 'uploads'),
  // Photos go to Supabase Storage when its secret key is set (needed on Vercel, whose disk is temporary);
  // otherwise to the uploads/ folder on this computer.
  supabaseUrl: (process.env.SUPABASE_URL || (supabaseRef ? `https://${supabaseRef}.supabase.co` : '')).trim().replace(/\/+$/, ''),
  supabaseSecretKey: (process.env.SUPABASE_SECRET_KEY || '').trim(),
  storageBucket: (process.env.STORAGE_BUCKET || 'uploads').trim(),
  get useStorage() { return Boolean(this.supabaseUrl && this.supabaseSecretKey); },
  // An access code in front of a hosted test version: nothing works until it is entered. Empty = no code.
  sitePassword: (process.env.SITE_PASSWORD || '').trim(),
  // Description of the AI connection, for logs and the health check.
  get aiProvider() { return this.vertexProject ? 'vertex' : this.geminiKey ? 'gemini-api' : null; },
  get aiLabel() {
    return this.aiProvider === 'vertex' ? `Gemini on Vertex AI (${this.geminiModel}, project ${this.vertexProject})`
      : this.aiProvider === 'gemini-api' ? `Gemini API (${this.geminiModel})` : null;
  },
  clientDist: path.join(ROOT, 'client', 'dist'),
};

// A hosted version must not run with the login secret everyone can read in this file: anyone could sign in as anyone.
if (onVercel && config.jwtSecret === DEV_JWT_SECRET) {
  throw new Error('JWT_SECRET is not set: add a long random value in Vercel → Settings → Environment Variables.');
}
