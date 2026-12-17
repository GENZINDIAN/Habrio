// The Habrio app: the API under /api, photos under /uploads, and (after `npm run build`) the three web apps.
// server/index.js runs it on this computer; on Vercel, api/index.js serves it and the CDN serves the web apps.
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { pool } from './db.js';
import { readPhoto } from './lib/storage.js';
import authRoutes from './routes/auth.js';
import residentRoutes from './routes/resident.js';
import assistantRoutes from './routes/assistant.js';
import adminRoutes from './routes/admin.js';
import sharedRoutes from './routes/shared.js';

const app = express();
app.disable('x-powered-by');
// Behind Vercel's (or any) proxy: read the visitor's address and https from its headers
app.set('trust proxy', true);
app.use(express.json({ limit: '1mb' }));

// ---------------------------------------------------------------------------------------------------
// The access code (SITE_PASSWORD) in front of a hosted test version. Once entered it is remembered in a cookie for
// 30 days; until then the API and the photos answer "site_locked" and the web app asks for the code.
// ---------------------------------------------------------------------------------------------------
const SITE_COOKIE = 'habrio_site';
const siteToken = config.sitePassword ? crypto.createHmac('sha256', config.jwtSecret).update(`site:${config.sitePassword}`).digest('hex') : '';
const digest = (v) => crypto.createHash('sha256').update(String(v)).digest();
const sameText = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));
const cookieOf = (req, name) => {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return '';
};
const unlocked = (req) => !config.sitePassword || sameText(cookieOf(req, SITE_COOKIE), siteToken);

app.get('/api/site', (req, res) => res.json({ locked: !unlocked(req) }));
app.post('/api/site/unlock', async (req, res) => {
  if (!config.sitePassword) return res.json({ ok: true });
  if (!sameText(String(req.body?.code || '').trim(), config.sitePassword)) {
    await new Promise((r) => setTimeout(r, 600)); // slows down guessing
    return res.status(401).json({ error: 'That access code is not right.' });
  }
  res.cookie(SITE_COOKIE, siteToken, { httpOnly: true, secure: config.onVercel || req.secure, sameSite: 'lax', maxAge: 30 * 24 * 3600 * 1000, path: '/' });
  res.json({ ok: true });
});
app.use(['/api', '/uploads'], (req, res, next) => (unlocked(req) ? next() : res.status(401).json({ error: 'site_locked' })));

// ---------------------------------------------------------------------------------------------------
// The API
// ---------------------------------------------------------------------------------------------------
app.get('/api/health', async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ ok: true, ai: config.aiLabel || 'fallback (no AI set up in .env)', photos: config.useStorage ? 'Supabase Storage' : 'uploads folder' });
});
app.use('/api/auth', authRoutes);
app.use('/api/resident', residentRoutes);
app.use('/api/assistant', assistantRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api', sharedRoutes);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// Photos, from Supabase Storage or the uploads/ folder (server/lib/storage.js)
app.get('/uploads/:name', async (req, res) => {
  const photo = await readPhoto(req.params.name);
  if (!photo) return res.status(404).end();
  res.set({ 'Content-Type': photo.contentType, 'Cache-Control': 'private, max-age=604800', 'X-Content-Type-Options': 'nosniff' }).send(photo.data);
});

// The built web apps (resident, assistant, admin share one bundle with different routes), when this server
// serves them itself. On Vercel they are static files on its CDN instead.
if (fs.existsSync(path.join(config.clientDist, 'index.html'))) {
  app.use(express.static(config.clientDist));
  app.get(/^\/(?!api|uploads).*/, (_req, res) => res.sendFile(path.join(config.clientDist, 'index.html')));
} else {
  app.get('/', (_req, res) => res.send('Habrio API is running. Run `npm start` (or `npm run dev`) to also build and serve the web apps.'));
}

// Errors: known ones go back to the app as { error }, others are logged.
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'Photo is too large (max 8 MB)' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request' });
  console.error(err);
  res.status(500).json({ error: config.onVercel ? 'Something went wrong on the server. Please try again.' : 'Something went wrong on the server. Check the terminal for details.' });
});

export default app;
