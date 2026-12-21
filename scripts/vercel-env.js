// Writes .env.vercel: every setting the hosted test version on Vercel needs, ready to paste into
// Vercel → your project → Settings → Environment Variables (paste the whole file into the first "Key" box).
// It holds secrets: it is in .gitignore, and you can delete it once the settings are in Vercel. Running it again
// keeps the login secret and access code it made before, so nobody is logged out.
//   npm run vercel:env                      (uses the service account key .gcloud/habrio-vercel-key.json)
//   npm run vercel:env -- --key path/to/key.json
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { ROOT } from '../server/config.js';

const read = (file) => (fs.existsSync(file) ? dotenv.parse(fs.readFileSync(file)) : {});
// .env points at the local database; the hosted one's settings are in .env.supabase
const local = { ...read(path.join(ROOT, '.env')), ...read(path.join(ROOT, '.env.supabase')) };
const outFile = path.join(ROOT, '.env.vercel');
const before = read(outFile);
const arg = process.argv.indexOf('--key');
const keyFile = path.resolve(ROOT, arg > 0 ? process.argv[arg + 1] : '.gcloud/habrio-vercel-key.json');

const missing = [];
if (!local.DATABASE_URL) missing.push('DATABASE_URL in .env');
if (!local.VERTEX_PROJECT) missing.push('VERTEX_PROJECT in .env');
if (!local.SUPABASE_SECRET_KEY) missing.push('SUPABASE_SECRET_KEY in .env (Supabase → Project Settings → API Keys)');
if (!fs.existsSync(keyFile)) missing.push(`the service account key at ${path.relative(ROOT, keyFile)}`);
if (missing.length) {
  console.error(`✗ Missing: ${missing.join('; ')}`);
  process.exit(1);
}
const key = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
if (key.type !== 'service_account') {
  console.error('✗ That key is not a service account key: never upload your personal Google login');
  process.exit(1);
}

// Supabase's transaction pooler (port 6543) is made for many short-lived connections, as on Vercel; the session
// pooler (5432) that suits a single server allows only a handful
const db = new URL(local.DATABASE_URL);
if (/\.pooler\.supabase\.com$/.test(db.hostname) && (db.port === '5432' || !db.port)) db.port = '6543';
const ref = /^postgres\.([a-z0-9]+)$/.exec(decodeURIComponent(db.username))?.[1];

// An access code people can read out and type: three groups of four, no look-alike letters (0/o, 1/l/i)
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const accessCode = () => Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('')).join('-');

const settings = {
  DATABASE_URL: db.toString(),
  DATABASE_POOL_MAX: '3',
  JWT_SECRET: before.JWT_SECRET || crypto.randomBytes(32).toString('hex'),
  SITE_PASSWORD: before.SITE_PASSWORD || accessCode(),
  OTP_DEV_MODE: local.OTP_DEV_MODE || 'true',
  VERTEX_PROJECT: local.VERTEX_PROJECT,
  VERTEX_LOCATION: local.VERTEX_LOCATION || 'global',
  GEMINI_MODEL: local.GEMINI_MODEL || 'gemini-3.5-flash',
  VERTEX_CREDENTIALS_JSON: Buffer.from(JSON.stringify(key)).toString('base64'),
  SUPABASE_URL: local.SUPABASE_URL || (ref ? `https://${ref}.supabase.co` : ''),
  SUPABASE_SECRET_KEY: local.SUPABASE_SECRET_KEY,
  // Express reads requests itself; Vercel's own request helpers are not needed
  NODEJS_HELPERS: '0',
};
fs.writeFileSync(outFile, `${Object.entries(settings).map(([k, v]) => `${k}=${v}`).join('\n')}\n`, { mode: 0o600 });
console.log(`✓ Wrote ${path.relative(ROOT, outFile)} with ${Object.keys(settings).length} settings for Vercel (secrets: keep it off GitHub; it is in .gitignore)`);
console.log(`  Database: Supabase transaction pooler, ${db.hostname}:${db.port}`);
console.log(`  AI: Vertex AI as ${key.client_email}`);
console.log(`  Access code for your testers: ${settings.SITE_PASSWORD}`);
